// Gear module: what inventory items DO (shared/gear-actions.ts). gear/use runs one action of an item (reach, charges, target,
// combat cost, then the handler of its kind); gear/restock refills an item's uses from supplies within reach (medkits, SR5 p. 450).
// It changes the actor's gear (qty, uses, location, active) and records the action on the tracker. Its slice, state.gear.zones,
// holds the switched-on devices that act on the map (#61: jammers, white noise generators); the biomonitor alert is a health hook.
// The healing kinds come with 34-heal (#59), patches / drugs with #60, locks with #62.
import { ON_BODY, isCarried } from '../../client/modules/sheet/inventory.ts';
import { isAdjacent } from '../../shared/combat.ts';
import { deviceOn, docWagonContract, gearActions, gearRating, gearUseDef, isSupplyFor, maxUsesOf, qtyOfGear, usesLeft, whiteNoiseRadius, zoneToken } from '../../shared/gear-actions.ts';
import { recordAction } from '../lib/combat-actions.ts';
import { onHealthChange, type HealthHook } from '../lib/health-hooks.ts';
import { deriveFull } from '../lib/modifiers.ts';
import { biName, getActor, placeName, reachOf, requireOwn, requireReach } from './10-characters.ts';
import type { GearActionDef, GearActionKind, GearUseDef } from '../../shared/gear-actions.ts';
import type {
  ActionContext, Actor, GameMap, GameView, Gear, GearState, GearZone, I18nMessage, I18nParams, LogEntry, PhaseActionType, ServerModule, TableState, Token,
} from '../../shared/types.ts';

/** Marker for the i18n checker: English keys stored as data, translated by the client. */
const tk = (s: string): string => s;

type Loose = Record<string, any>;
const isObj = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = 80): string => (v === undefined || v === null ? '' : String(v).slice(0, max));

export interface GearUsePayload {
  actorId?: unknown;
  gearId?: unknown;
  actionId?: unknown;
  targetActorId?: unknown;
  mapId?: unknown;
  options?: unknown;
  modifier?: unknown;
  explode?: unknown;
  conditions?: unknown;
  ignore?: unknown;
}
export interface GearRestockPayload {
  actorId?: unknown;
  gearId?: unknown;
  supplyId?: unknown;
  free?: unknown;
}

/** What a handler gets: the validated use (charges already taken, cost recorded). */
export interface GearUseContext {
  ctx: ActionContext;
  actor: Actor;
  item: Gear;
  def: GearUseDef;
  action: GearActionDef;
  /** null for 'none' / 'door' actions. */
  target: Actor | null;
  map: GameMap | null;
  inFight: boolean;
  /** Free options of the action (validated by its handler). */
  options: Loose;
  /** Roll switches for the handlers that roll (performRoll validates them). */
  roll: { modifier: number; explode: boolean; conditions: unknown; ignore: unknown };
}
/** What a handler returns: a translatable result for the log and the dialog, data for the client, the roll's log entry. */
export interface GearUseResult {
  message?: I18nMessage | null;
  roll?: LogEntry['roll'] | null;
  [k: string]: unknown;
}
export type GearHandler = (u: GearUseContext) => GearUseResult;

/** The tokens a gear action looks at: the payload's map, else the fight's, else the shown one. */
function mapOf(ctx: ActionContext, mapId: unknown): GameMap | null {
  const maps = ctx.state.maps || {};
  const id = str(mapId) || ctx.state.combat?.mapId || ctx.state.scene?.activeMapId || '';
  return (id && maps[id]) || null;
}
const tokenOf = (map: GameMap | null, actorId: string): Token | null => (map?.tokens || []).find((t) => t.actorId === actorId && !t.vehicleId) || null;

/** The actor has an entry in the running fight. */
function inRunningFight(ctx: ActionContext, a: Actor): boolean {
  const c = ctx.state.combat;
  return !!c?.active && (c.entries || []).some((e) => e.actorId === a.id && !e.out);
}

/** An NPC the players do not see (hidden sheet, hidden token, hidden tracker entry): its gear use is logged for the GM only. */
function hiddenNpc(ctx: ActionContext, a: Actor, map: GameMap | null): boolean {
  if (a.type !== 'npc') return false;
  if (a.hidden || tokenOf(map, a.id)?.hidden) return true;
  return !!ctx.state.combat?.active && (ctx.state.combat.entries || []).some((e) => e.actorId === a.id && e.hidden);
}

/** Who the action is used on (null for 'none' / 'door'). Players: adjacent tokens, never a hidden NPC nor a hostile one. */
function resolveTarget(ctx: ActionContext, a: Actor, action: GearActionDef, targetActorId: unknown, map: GameMap | null): Actor | null {
  if (action.target === 'none' || action.target === 'door') return null;
  const id = str(targetActorId);
  if (action.target === 'self' || (action.target === 'selfOrTouch' && (!id || id === a.id))) return a;
  if (!id) ctx.fail('Choose who to use it on');
  if (id === a.id) return a; // touch: yourself is always within reach
  const t = ctx.state.actors[id];
  if (!t) ctx.fail('Character not found');
  if (ctx.isGM) return t;
  const tok = tokenOf(map, t.id);
  if (t.hidden || tok?.hidden) ctx.fail('Character not found');
  if ((tok?.disposition ?? (t.type === 'npc' ? t.disposition : null)) === 'hostile') ctx.fail('{name} won’t let you: it takes a melee attack', { name: t.name });
  const me = tokenOf(map, a.id);
  // Off the map (downtime, a scene played without tokens): allowed.
  if (me && tok && !isAdjacent(me, tok)) ctx.fail('{name} is out of reach: you must touch them', { name: t.name });
  return t;
}

/** The item's 📖 reference (« CF p. 181 »), or ''. */
const refOf = (it: Loose): string => (it.source ? `${String(it.source)}${it.page ? ` p. ${it.page}` : ''}` : '');

/** « Use one »: the unit is already taken (charges), the effects are the GM's for now (#60 adds effect data). */
const consumeHandler: GearHandler = ({ item }) => {
  const left = qtyOfGear(item);
  const ref = refOf(item);
  const message: I18nMessage = ref ? { t: tk('{n} left — 📖 {ref}'), params: { n: left, ref } } : { t: tk('{n} left'), params: { n: left } };
  return { qty: left, message };
};

/**
 * Restock an item's uses from a supply within reach (carried or in a bag; GM: anywhere), one unit of the supply's qty (kept at 0, like
 * ammunition boxes). GM `free`: refill without a supply. Returns the new uses and the supply used.
 */
function restock(ctx: ActionContext, a: Actor, item: Gear, def: GearUseDef, { supplyId, free }: { supplyId?: unknown; free?: unknown } = {}) {
  const max = maxUsesOf(item, def);
  if (max === null) ctx.fail('{item} has nothing to restock', { item: biName(item) });
  requireReach(ctx, a, item);
  if ((usesLeft(item, def) ?? max) >= max) ctx.fail('{item} is already full', { item: biName(item) });
  let supply: Gear | null = null;
  if (!(ctx.isGM && free)) {
    const near = (g: Gear) => ctx.isGM || reachOf(a, g.location) < 2;
    if (supplyId) {
      supply = (a.gear || []).find((g) => g && g.id === str(supplyId)) || null;
      if (!supply || supply === item || !isSupplyFor(supply, def)) ctx.fail('These are not supplies for {item}', { item: biName(item) });
      if (!near(supply)) ctx.fail('{item} is out of reach ({place})', { item: biName(supply), place: placeName(a, supply.location) });
      if (qtyOfGear(supply) < 1) ctx.fail('{item} is empty', { item: biName(supply) });
    } else {
      supply = (a.gear || [])
        .filter((g) => g && g !== item && isSupplyFor(g, def) && qtyOfGear(g) > 0 && near(g))
        .sort((x, y) => reachOf(a, x.location) - reachOf(a, y.location))[0] || null;
    }
    if (!supply) ctx.fail('No {supply} within reach', { supply: { t: def.supplyLabel || tk('supplies') } });
    supply.qty = qtyOfGear(supply) - 1;
  }
  item.uses = max;
  return { uses: max, max, supplyId: supply?.id || null, supplyLeft: supply ? supply.qty : null, supply };
}

// ---------------------------------------------------------------------------
// Device zones (#61): state.gear.zones
// ---------------------------------------------------------------------------
/** The zones slice (created when missing). */
export function gearSlice(state: TableState): GearState {
  if (!isObj(state.gear)) state.gear = { zones: [] };
  if (!Array.isArray(state.gear.zones)) state.gear.zones = [];
  return state.gear;
}

/**
 * Is a zone still live? Its item exists on its owner, is switched on and carried (stowing clears `active`: 10-characters
 * settleItem), its carrier exists and, for a spatial zone, has a token on its map. Refreshes the token, rating and radius.
 */
function zoneAlive(state: TableState, z: GearZone): boolean {
  if (!isObj(z) || !z.id) return false;
  const owner = state.actors?.[z.ownerId];
  const item = owner && (owner.gear || []).find((g) => g && g.id === z.gearId);
  const def = item ? gearUseDef(item) : null;
  if (!owner || !item || !def?.device || def.device.kind === 'biomonitor' || !item.active || !isCarried(owner, item.location)) return false;
  if (!state.actors?.[z.actorId]) return false;
  z.rating = gearRating(item, def);
  if (z.kind === 'whiteNoise') z.radiusM = whiteNoiseRadius(z.rating, !item.wirelessOff);
  if (z.shape === 'self') return true;
  const map = state.maps?.[z.mapId];
  const tok = map ? zoneToken({ tokenId: null, actorId: z.actorId }, map) : null;
  if (!tok) return false;
  z.tokenId = tok.id;
  return true;
}

/** Drop the orphan zones (item stowed, sold or removed, switched off, actor removed, token off the map). Returns the live ones. */
export function pruneZones(state: TableState): GearZone[] {
  const g = gearSlice(state);
  g.zones = g.zones.filter((z) => zoneAlive(state, z));
  return g.zones;
}

const zoneOf = (state: TableState, ownerId: string, gearId: string): GearZone | null =>
  gearSlice(state).zones.find((z) => z.ownerId === ownerId && z.gearId === gearId) || null;

/** A cell { x, y } within the map, or null. */
function cleanCell(v: unknown, map: GameMap | null): { x: number; y: number } | null {
  if (!isObj(v)) return null;
  const x = Math.round(Number(v.x));
  const y = Math.round(Number(v.y));
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (map && (x < 0 || y < 0 || x >= (Number(map.width) || 1e4) || y >= (Number(map.height) || 1e4))) return null;
  return { x, y };
}

/** What a « Switch on / off » asks for: on / off / re-aim, with the aimed cell of a directional jammer. */
function devicePlan(u: Pick<GearUseContext, 'ctx' | 'actor' | 'item' | 'def' | 'map' | 'options'>) {
  const dev = u.def.device!;
  const on = deviceOn(u.item, u.def);
  const aim = dev.aim ? cleanCell(u.options.aim, u.map) : null;
  // Re-aim: a directional jammer already on, given a new point.
  const wantOn = typeof u.options.on === 'boolean' ? u.options.on : dev.aim && on && aim ? true : !on;
  return { dev, on, aim, wantOn };
}

/** Checked before anything changes (no action spent on a refused switch). */
function checkDevice(u: Pick<GearUseContext, 'ctx' | 'actor' | 'item' | 'def' | 'map' | 'options' | 'target'>): void {
  const { dev, wantOn, aim } = devicePlan(u);
  if (!wantOn || dev.kind === 'biomonitor' || dev.shape === 'self') return;
  if (!u.map) u.ctx.fail('No map shown: the device needs its carrier on a map');
  if (!tokenOf(u.map, u.actor.id)) u.ctx.fail('{name} has no token on this map', { name: u.actor.name });
  if (dev.aim && !aim && !zoneOf(u.ctx.state, u.actor.id, u.item.id)?.aim) u.ctx.fail('Pick the point to aim at on the map (right-click → Aim at this point)');
}

/** « Switch on / off » (Use Simple Device, SR5 p. 166): sets `active` and adds / moves / removes the item's zone. */
const deviceHandler: GearHandler = (u) => {
  const { ctx, actor, item, def, map, target } = u;
  const { dev, aim, wantOn } = devicePlan(u);
  const zones = gearSlice(ctx.state).zones;
  const existing = zoneOf(ctx.state, actor.id, item.id);
  const wireless = dev.kind === 'biomonitor';
  if (!wantOn) {
    item.active = false;
    if (existing) zones.splice(zones.indexOf(existing), 1);
    return { on: false, message: { t: wireless ? tk('wireless off') : tk('switched off') } };
  }
  const reaim = !!existing && existing.shape === 'cone' && !!aim && !!item.active;
  item.active = true;
  if (wireless) return { on: true, message: { t: tk('wireless on: alerts when life signs drop') } };
  const rating = gearRating(item, def);
  const base = { kind: dev.kind as GearZone['kind'], ownerId: actor.id, gearId: item.id, shape: dev.shape || 'sphere', rating };
  let zone: GearZone;
  if (dev.shape === 'self') {
    // Headjammer: the wearer (the target, usually a prisoner) and their implants only.
    const wearer = target || actor;
    const tok = tokenOf(map, wearer.id);
    zone = { id: existing?.id || ctx.uid('zone'), ...base, actorId: wearer.id, tokenId: tok?.id || null, mapId: tok && map ? map.id : '' };
  } else {
    const tok = tokenOf(map, actor.id)!;
    zone = {
      id: existing?.id || ctx.uid('zone'), ...base, actorId: actor.id, tokenId: tok.id, mapId: map!.id,
      ...(dev.falloffM ? { falloffM: dev.falloffM } : {}),
      ...(dev.kind === 'whiteNoise' ? { radiusM: whiteNoiseRadius(rating, !item.wirelessOff) } : {}),
      ...(dev.aim ? { aim: aim || existing?.aim } : {}),
    };
  }
  if (existing) zones.splice(zones.indexOf(existing), 1, zone);
  else zones.push(zone);
  const params: I18nParams = { r: rating };
  const message: I18nMessage = reaim
    ? { t: tk('re-aimed at ({x}, {y})'), params: { x: zone.aim!.x, y: zone.aim!.y } }
    : dev.kind === 'whiteNoise'
      ? { t: tk('switched on: white noise {r} within {m} m'), params: { ...params, m: zone.radiusM! } }
      : dev.shape === 'self' ? { t: tk('switched on: noise {r} on the wearer and their implants'), params } : { t: tk('switched on: jamming noise {r}'), params };
  return { on: true, zoneId: zone.id, message };
};

/** Prechecks by kind: run before the item, the charges or the action counter change. */
const PRECHECKS: Partial<Record<GearActionKind, (u: Pick<GearUseContext, 'ctx' | 'actor' | 'item' | 'def' | 'map' | 'options' | 'target'>) => void>> = {
  device: checkDevice,
};

// ---------------------------------------------------------------------------
// Biomonitor alert (SR5 p. 450): a health hook of 10-characters syncHealth
// ---------------------------------------------------------------------------
const isDown = (s: string | null): boolean => s === 'hors de combat' || s === 'mort';

/** The wearer drops (hors de combat / dead) or their overflow starts: their players and the GM get a line, DocWagon a GM line. */
export const biomonitorAlert: HealthHook = (ctx, a, ch) => {
  const dropped = isDown(ch.status) && !isDown(ch.was);
  const overflowStarts = ch.overflow > 0 && ch.wasOverflow <= 0;
  if (!dropped && !overflowStarts) return;
  const bio = (a.gear || []).find((g) => g && gearUseDef(g)?.device?.kind === 'biomonitor' && deviceOn(g) && isCarried(a, g.location));
  if (!bio) return;
  const om = deriveFull(a).overflowMax;
  const players = Object.values(ctx.state.users || {}).filter((u) => (u.characterIds || []).includes(a.id)).map((u) => u.id);
  const message: I18nMessage = { t: tk('🫀 Biomonitor: {name} is down (overflow {o}/{om})'), params: { name: a.name, o: ch.overflow, om } };
  ctx.log({ kind: 'system', userId: 'gm', author: biName(bio) as string, i18n: { key: message.t, params: message.params }, to: players });
  if (players.length) ctx.emitTo(players, 'gear/alert', { message });
  const dw = docWagonContract(a.gear || []);
  if (dw) {
    ctx.log({
      kind: 'system', userId: 'gm', author: 'DocWagon', gmOnly: true,
      i18n: { key: tk('DocWagon {tier} alerted for {name}: trauma team in < 10 min ({terms})'), params: { tier: { t: dw.tier }, name: a.name, terms: { t: dw.terms } } },
    });
  }
};

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------
const HANDLERS: Partial<Record<GearActionKind, GearHandler>> = {
  consume: consumeHandler,
  device: deviceHandler,
  restock: ({ ctx, actor, item, def }) => {
    const r = restock(ctx, actor, item, def);
    return { uses: r.uses, max: r.max, supplyId: r.supplyId, message: { t: tk('{uses}/{max} uses'), params: { uses: r.uses, max: r.max } } };
  },
};

/** Run one action of an item. See the module header and docs/modules/gear-actions.md. */
export function useGear(ctx: ActionContext, p: GearUsePayload) {
  pruneZones(ctx.state);
  const a = getActor(ctx, p.actorId);
  requireOwn(ctx, p.actorId);
  const item = (a.gear || []).find((g) => g && g.id === str(p.gearId));
  if (!item) ctx.fail('Item not found');
  const action = gearActions(item)?.actions.find((x) => x.id === str(p.actionId));
  if (!action) ctx.fail('{item} cannot do that', { item: biName(item) });
  const def = gearUseDef(item) as GearUseDef;
  // 1. Reach: carried or in a bag (players), like firing a weapon.
  requireReach(ctx, a, item);
  // 2. Charges, checked before anything changes.
  if (action.consume === 'qty' && qtyOfGear(item) < 1) ctx.fail('No {item} left', { item: biName(item) });
  if (action.consume === 'uses' && !action.allowEmpty && (usesLeft(item, def) ?? 0) < 1) ctx.fail('{item} is empty: restock it', { item: biName(item) });
  // 3. Target.
  const map = mapOf(ctx, p.mapId);
  const target = resolveTarget(ctx, a, action, p.targetActorId, map);
  // 4. Not in the middle of a fight.
  const inFight = inRunningFight(ctx, a);
  if (action.inCombat === false && inFight) ctx.fail('{action} cannot be done in combat', { action: { t: action.label } });
  const handler = HANDLERS[action.kind];
  if (!handler) ctx.fail('{item} cannot do that', { item: biName(item) });
  const options = isObj(p.options) ? p.options : {};
  PRECHECKS[action.kind]?.({ ctx, actor: a, item, def, map, options, target });
  // Validated: the item comes out of the bag, the charge is taken (a failed test still uses it, like a thrown grenade).
  if (!isCarried(a, item.location) && reachOf(a, item.location) === 1) item.location = ON_BODY;
  if (action.consume === 'qty') item.qty = qtyOfGear(item) - 1;
  if (action.consume === 'uses') {
    const left = usesLeft(item, def) ?? 0;
    if (left > 0) item.uses = left - 1;
  }
  // 5. Cost (in combat): kept and flagged when over budget, like reloads.
  let spent: { type: PhaseActionType; over: boolean; reason: string | null } | undefined;
  if (inFight) {
    const rec = recordAction(ctx, { actorId: a.id }, { type: action.cost, label: { t: tk('{action} ({item})'), params: { action: { t: action.label }, item: biName(item) } }, auto: true });
    if (rec) spent = { type: rec.action.type, over: !!rec.action.over, reason: rec.reason };
  }
  // 6. Handler.
  const res = handler({
    ctx, actor: a, item, def, action, target, map, inFight, options,
    roll: { modifier: Math.max(-30, Math.min(30, Math.round(Number(p.modifier) || 0))), explode: !!p.explode, conditions: p.conditions, ignore: p.ignore },
  });
  // 7. Log (a roll keeps its own 'roll' entry).
  const other = target && target.id !== a.id;
  const params: I18nParams = { actor: a.name, item: biName(item), ...(other ? { target: target.name } : {}) };
  if (res.message) params.result = res.message;
  const key = other
    ? res.message ? tk('{actor} uses {item} on {target}: {result}') : tk('{actor} uses {item} on {target}')
    : res.message ? tk('{actor} uses {item}: {result}') : tk('{actor} uses {item}');
  ctx.log({ kind: inFight ? 'combat' : 'system', userId: ctx.user.id, author: a.name, i18n: { key, params }, gmOnly: hiddenNpc(ctx, a, map) || undefined });
  const { message, roll, ...data } = res;
  return { actionId: action.id, ...(roll ? { roll } : {}), result: { ...data, ...(message ? { message } : {}) }, ...(spent ? { spent } : {}) };
}

/** Players: the zones whose carrier token they see (the maps module already filtered the tokens), plus their own. */
function filterZones(view: GameView, own: Set<string>): void {
  const zones = view.gear?.zones || [];
  view.gear = {
    zones: zones.filter((z) => {
      if (own.has(z.ownerId) || own.has(z.actorId)) return true;
      const carrier = view.actors?.[z.actorId] as { hidden?: boolean } | undefined;
      if (!carrier || carrier.hidden) return false;
      if (z.shape === 'self') return false;
      const tok = (view.maps?.[z.mapId]?.tokens || []).find((t) => t.id === z.tokenId);
      return !!tok && !tok.hidden;
    }),
  };
}

const mod: ServerModule = {
  name: 'gear',
  init(state) {
    gearSlice(state);
    pruneZones(state);
    onHealthChange(biomonitorAlert);
  },
  actions: {
    // Owner or GM. { actorId, gearId, actionId, targetActorId?, mapId?, options?, modifier?, explode?, conditions?, ignore? }
    //   → { actionId, roll?, result, spent? }
    'gear/use': {
      role: 'any',
      handler(ctx: ActionContext, p: GearUsePayload) {
        return useGear(ctx, p);
      },
    },
    // Owner or GM. { actorId, gearId, supplyId?, free? (GM: without supplies) } → { uses, max, supplyId, supplyLeft }
    'gear/restock': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, gearId, supplyId, free }: GearRestockPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const item = (a.gear || []).find((g) => g && g.id === str(gearId));
        if (!item) ctx.fail('Item not found');
        const def = gearUseDef(item);
        if (!def) ctx.fail('{item} has nothing to restock', { item: biName(item) });
        const r = restock(ctx, a, item, def, { supplyId, free });
        const params: I18nParams = { actor: a.name, item: biName(item), uses: r.uses, max: r.max };
        const key = r.supply ? tk('{actor} restocks {item} with {supply}: {uses}/{max} uses') : tk('{actor} restocks {item} (GM): {uses}/{max} uses');
        if (r.supply) params.supply = biName(r.supply);
        const map = mapOf(ctx, null);
        ctx.log({ kind: inRunningFight(ctx, a) ? 'combat' : 'system', userId: ctx.user.id, author: a.name, i18n: { key, params }, gmOnly: hiddenNpc(ctx, a, map) || undefined });
        return { uses: r.uses, max: r.max, supplyId: r.supplyId, supplyLeft: r.supplyLeft };
      },
    },
  },
  // Zones are pruned whenever a view is built (stowed / sold / removed items, removed actors, tokens off the map).
  filter(view, user, fullState) {
    const live = pruneZones(fullState);
    view.gear = { zones: live.map((z) => ({ ...z })) };
    filterZones(view, new Set(user.characterIds || []));
  },
  gmFilter(view, _user, fullState) {
    view.gear = { zones: pruneZones(fullState).map((z) => ({ ...z })) };
  },
};
export default mod;
