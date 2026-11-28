// Gear module: what inventory items DO (shared/gear-actions.ts). gear/use runs one action of an item (reach, charges, target,
// combat cost, then the handler of its kind); gear/restock refills an item's uses from supplies within reach (medkits, SR5 p. 450).
// It changes the actor's gear (qty, uses, location, active) and records the action on the tracker. Its slice, state.gear.zones,
// holds the switched-on devices that act on the map (#61: jammers, white noise generators); the biomonitor alert is a health hook.
// The healing kinds are registered by 34-heal (registerGearHandler), patches / drugs come with #60.
// gear/lock bypasses the lock of a map door (SR5 p. 359-360, shared/locks.ts): pick, case, rewire, sequencer, passkey / forged
// keycard. The Keycard Copier forges keycards through gear/use (SR5 p. 447).
import { ON_BODY, isCarried } from '../../client/modules/sheet/inventory.ts';
import { isAdjacent } from '../../shared/combat.ts';
import { deviceOn, docWagonContract, gearActions, gearRating, gearUseDef, isSupplyFor, maxUsesOf, qtyOfGear, usesLeft, whiteNoiseRadius, zoneToken } from '../../shared/gear-actions.ts';
import { forgedKeycardItem, isHardwareKit, lockToolOf, stepBlocker, stepThreshold, toolRating, LOCK_STEPS } from '../../shared/locks.ts';
import { limitFor, rollContext } from '../../shared/modifiers.ts';
import { rollDice } from '../../shared/sr5.ts';
import { recordAction } from '../lib/combat-actions.ts';
import { onHealthChange, type HealthHook } from '../lib/health-hooks.ts';
import { actorModifiers, deriveFull } from '../lib/modifiers.ts';
import { biName, getActor, performRoll, placeName, reachOf, requireOwn, requireReach } from './10-characters.ts';
import { findAnyDoor, setDoorState, tokenNearDoor } from './20-maps.ts';
import type { LockTool } from '../../shared/locks.ts';
import type { PerformedRoll } from './10-characters.ts';
import type { GearActionDef, GearActionKind, GearUseDef } from '../../shared/gear-actions.ts';
import type {
  ActionContext, ActionDef, Actor, DoorLock, GameMap, GameView, Gear, GearState, GearZone, I18nMessage, I18nParams, LockStep, LogEntry, PhaseActionType,
  RollResult, ServerModule, TableState, Token,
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
export function mapOf(ctx: ActionContext, mapId: unknown): GameMap | null {
  const maps = ctx.state.maps || {};
  const id = str(mapId) || ctx.state.combat?.mapId || ctx.state.scene?.activeMapId || '';
  return (id && maps[id]) || null;
}
export const tokenOf = (map: GameMap | null, actorId: string): Token | null => (map?.tokens || []).find((t) => t.actorId === actorId && !t.vehicleId) || null;

/** The actor has an entry in the running fight. */
export function inRunningFight(ctx: ActionContext, a: Actor): boolean {
  const c = ctx.state.combat;
  return !!c?.active && (c.entries || []).some((e) => e.actorId === a.id && !e.out);
}

/** An NPC the players do not see (hidden sheet, hidden token, hidden tracker entry): its gear use is logged for the GM only. */
export function hiddenNpc(ctx: ActionContext, a: Actor, map: GameMap | null): boolean {
  if (a.type !== 'npc') return false;
  if (a.hidden || tokenOf(map, a.id)?.hidden) return true;
  return !!ctx.state.combat?.active && (ctx.state.combat.entries || []).some((e) => e.actorId === a.id && e.hidden);
}

/** Who the action is used on (null for 'none' / 'door'). Players: adjacent tokens, never a hidden NPC nor a hostile one. */
export function resolveTarget(ctx: ActionContext, a: Actor, action: GearActionDef, targetActorId: unknown, map: GameMap | null): Actor | null {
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
/** A handler's rule check, run before anything changes (no charge taken, no action recorded): throws with ctx.fail to refuse. */
export type GearCheck = (u: GearUseContext) => void;
const CHECKS: Partial<Record<GearActionKind, GearCheck>> = { device: checkDevice };
/**
 * Register the handler of an action kind (34-heal: firstAid, stabilize, medicine) and its optional rule check. Modules call it at
 * load time. The core does not roll the state back on a refusal, so every refusal belongs in `check`.
 */
export function registerGearHandler(kind: GearActionKind, fn: GearHandler, check?: GearCheck): void {
  HANDLERS[kind] = fn;
  if (check) CHECKS[kind] = check;
}

const HANDLERS: Partial<Record<GearActionKind, GearHandler>> = {
  consume: consumeHandler,
  device: deviceHandler,
  lock: (u) => forgeKeycard(u),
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
  const u: GearUseContext = {
    ctx, actor: a, item, def, action, target, map, inFight,
    options: isObj(p.options) ? p.options : {},
    roll: { modifier: Math.max(-30, Math.min(30, Math.round(Number(p.modifier) || 0))), explode: !!p.explode, conditions: p.conditions, ignore: p.ignore },
  };
  CHECKS[action.kind]?.(u);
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
  const res = handler(u);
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

// ---------------------------------------------------------------------------------------------------------------------
// Locks (SR5 p. 359-360; gear p. 447-448). See docs/modules/gear-actions.md « Locks » and docs/rules/locks.md.
// ---------------------------------------------------------------------------------------------------------------------

// Test hook: SR_GEAR_TEST=1 enables 'gear/testDice' to load the dice: one list of faces per roll (cycled within the roll), the
// last list is kept for the following rolls; [] = random again.
let testRolls: number[][] = [];
function loadedRng(): (() => number) | undefined {
  if (!testRolls.length) return undefined;
  const faces = testRolls.length > 1 ? testRolls.shift()! : testRolls[0];
  let i = 0;
  return () => (faces[i++ % faces.length] - 0.5) / 6;
}
const d6 = (): number => Math.floor(Math.random() * 6) + 1;

export interface GearLockPayload {
  actorId?: unknown;
  mapId?: unknown;
  doorId?: unknown;
  wallId?: unknown;
  step?: unknown;
  gearId?: unknown;
  modifier?: unknown;
  explode?: unknown;
  /** Wireless bonuses (the roll dialog's switch): autopicker dice, sequencer / passkey +1 Rating, when the item's wireless is on. Default on. */
  wireless?: unknown;
}

const STEP_LABELS: Record<LockStep, string> = {
  pick: tk('Pick the lock'), case: tk('Remove the case'), rewire: tk('Rewire the keypad'), sequence: tk('Use a sequencer'), passkey: tk('Use a passkey or forged keycard'),
};
const STEP_ROLL_LABELS: Record<LockStep, string> = {
  pick: tk('Lockpicking — {door}'), case: tk('Maglock case — {door}'), rewire: tk('Rewiring — {door}'), sequence: tk('Sequencer — {door}'), passkey: tk('Passkey — {door}'),
};

/** The door's display name for the log (its name, else « the door »). */
const doorName = (d: { name?: string }): string | I18nMessage => (d.name ? d.name : { t: tk('the door') });

/** The lock tools of an actor within reach (carried or in a bag; GM: anywhere). */
function lockTools(ctx: ActionContext, a: Actor): Array<{ item: Gear; tool: LockTool }> {
  const out: Array<{ item: Gear; tool: LockTool }> = [];
  for (const g of a.gear || []) {
    const tool = g ? lockToolOf(g) : null;
    if (tool && (ctx.isGM || reachOf(a, g.location) < 2)) out.push({ item: g, tool });
  }
  return out;
}

/** Physical limit of a Locksmith test, with the autopicker's Rating when its switch is on (catalog effect, SR5 p. 447). */
function locksmithLimit(ctx: ActionContext, a: Actor, autopicker: boolean): number {
  const lim = limitFor(a, 'physical', actorModifiers(a), rollContext(a, { skillId: 'locksmith' }), { conditions: autopicker ? ['gear-autopicker'] : [], isGM: ctx.isGM });
  return Math.max(1, Number(lim.total) || 1);
}

/**
 * One Locksmith + AGI [Physical] roll. Untrained with an autopicker: its Rating replaces the skill (SR5 p. 359), the limit stays
 * Physical + the autopicker. `penalty` = dice lost by the rolls already made (extended test, SR5 p. 48).
 */
function locksmithRoll(ctx: ActionContext, a: Actor, o: LocksmithOpts & { sink?: PerformedRoll[] }): PerformedRoll {
  const r = locksmithRoll0(ctx, a, o);
  o.sink?.push(r);
  return r;
}
type LocksmithOpts = { label: I18nMessage; autopicker: Gear | null; modifier: number; explode: boolean; penalty: number; wireless: boolean };
function locksmithRoll0(ctx: ActionContext, a: Actor, o: LocksmithOpts): PerformedRoll {
  const sk = (a.skills || []).find((s) => s.id === 'locksmith');
  const trained = (Number(sk?.rating) || 0) > 0;
  const logExtra = { labelI18n: { key: o.label.t, ...(o.label.params ? { params: o.label.params } : {}) } };
  const label = o.label.t;
  if (trained || !o.autopicker) {
    return performRoll(ctx, {
      actorId: a.id, skillId: 'locksmith', label, modifier: o.modifier - o.penalty, explode: o.explode,
      // The autopicker's switch (limit + wireless dice) and the wireless bonuses switch of the roll dialog.
      conditions: [...(o.autopicker ? ['gear-autopicker'] : []), ...(o.wireless ? ['wireless'] : [])],
    }, { rng: loadedRng(), logExtra });
  }
  return performRoll(ctx, { actorId: a.id, attr: 'AGI', label, modifier: o.modifier - o.penalty, explode: o.explode, conditions: o.wireless ? ['wireless'] : [] }, {
    rng: loadedRng(), logExtra,
    bonus: [{ label: 'Autopicker', value: toolRating(o.autopicker) }],
    limitAdjust: { replace: locksmithLimit(ctx, a, true), label: 'physical' },
  });
}

/** Result of one lock step. */
export interface LockResult {
  step: LockStep;
  success: boolean;
  /** Extended steps: hits so far / threshold, rolls made (1 Combat Turn each). `turns`: the whole test rolled at once (out of combat). */
  hits?: number;
  threshold?: number;
  rolls?: number;
  turns?: number;
  /** Hits lost to glitches (1D6 each). */
  lost?: number;
  critGlitch?: boolean;
  /** Opposed steps: the user's net hits (GM only: the lock's roll is secret). */
  netHits?: number;
  caseOpen?: boolean;
  /** Anti-tamper roll after the case came off (GM only when tripped: players only see « bypassed » or nothing). */
  antiTamper?: 'bypassed' | 'tripped';
  /** The anti-tamper alarm is on (GM only). */
  alarm?: boolean;
  opened?: boolean;
  message?: I18nMessage;
}
type Spent = { type: PhaseActionType; over: boolean; reason: string | null };

/** Run one step of bypassing a door lock. See the module header. */
export function bypassLock(ctx: ActionContext, p: GearLockPayload): { result: LockResult; roll?: LogEntry['roll']; spent?: Spent } {
  const a = getActor(ctx, p.actorId);
  requireOwn(ctx, p.actorId);
  const map = (ctx.state.maps || {})[str(p.mapId)];
  if (!map) ctx.fail('Map not found');
  const ref = str(p.doorId) || str(p.wallId);
  const found = findAnyDoor(map, ref);
  if (!found) ctx.fail('Door not found');
  const door = found.door;
  const step = str(p.step) as LockStep;
  if (!LOCK_STEPS.includes(step)) ctx.fail('Unknown step');
  // Reach: the actor's token within 1 cell of the door (the rule of maps/toggleDoor). The GM acts from anywhere.
  if (!ctx.isGM) {
    if (ctx.state.scene?.activeMapId !== map.id) ctx.fail('The GM isn\'t showing this map');
    if (door.kind === 'secret' && door.state !== 'open') ctx.fail('Door not found');
    const tok = tokenOf(map, a.id);
    if (!tok) ctx.fail('{name} has no token on this map', { name: a.name });
    if (!tokenNearDoor(tok, found)) ctx.fail('Get closer to the door to open it');
  }
  if (door.state !== 'locked') ctx.fail('It isn\'t locked');
  const lock = door.lock;
  if (!lock) ctx.fail('Only the GM can open this lock');
  const tools = lockTools(ctx, a);
  const blocker = stepBlocker(lock, step, tools.map((x) => x.tool));
  if (blocker) ctx.fail(blocker);
  // The tool used: the payload's, else the best within reach.
  const wanted = str(p.gearId);
  const pickTool = (kinds: LockTool[], score: (g: Gear, t: LockTool) => number): { item: Gear; tool: LockTool } | null => {
    const ok = tools.filter((x) => kinds.includes(x.tool));
    if (wanted) {
      const w = ok.find((x) => x.item.id === wanted);
      if (!w) ctx.fail('{action} cannot use that item', { action: { t: STEP_LABELS[step] } });
      return w;
    }
    return ok.sort((x, y) => score(y.item, y.tool) - score(x.item, x.tool))[0] || null;
  };
  const tool = step === 'pick' ? pickTool(['autopicker', 'lockpick'], (g, t) => (t === 'autopicker' ? 10 + toolRating(g) : 0))
    : step === 'sequence' ? pickTool(['sequencer'], (g) => toolRating(g))
      : step === 'passkey' ? pickTool(['passkey', 'forgedKeycard'], (g, t) => (t === 'forgedKeycard' ? toolRating(g) * 2 : toolRating(g) + 1))
        : null;
  const inFight = inRunningFight(ctx, a);
  const modifier = Math.max(-30, Math.min(30, Math.round(Number(p.modifier) || 0)));
  const explode = !!p.explode;
  const wireless = p.wireless !== false;
  const gmOnly = hiddenNpc(ctx, a, map) || undefined;
  // The tool comes out of the bag.
  if (tool && !isCarried(a, tool.item.location) && reachOf(a, tool.item.location) === 1) tool.item.location = ON_BODY;
  // Cost in combat: a Complex Action per roll of an extended test (Use Skill), a Simple one to apply a sequencer / passkey (Use Simple Device, SR5 p. 166).
  let spent: Spent | undefined;
  if (inFight) {
    const type: PhaseActionType = step === 'sequence' || step === 'passkey' ? 'simple' : 'complex';
    const rec = recordAction(ctx, { actorId: a.id }, { type, label: { t: tk('{action} ({door})'), params: { action: { t: STEP_LABELS[step] }, door: doorName(door) } }, auto: true });
    if (rec) spent = { type: rec.action.type, over: !!rec.action.over, reason: rec.reason };
  }
  const label: I18nMessage = { t: STEP_ROLL_LABELS[step], params: { door: doorName(door) } };
  const sink: PerformedRoll[] = [];
  let result: LockResult;
  if (step === 'pick' || step === 'case' || step === 'rewire') {
    const autopicker = step === 'pick' && tool?.tool === 'autopicker' ? tool.item : null;
    if (autopicker) autopicker.active = true; // the action switches it on (its catalog effect needs it)
    result = extendedStep(ctx, a, lock, step, { label, autopicker, modifier, explode, inFight, sink, wireless });
    if (result.success && step === 'case') {
      lock.caseOpen = true;
      result.caseOpen = true;
      if (lock.antiTamper) {
        // SR5 p. 359: an additional Locksmith + AGI [Physical] (anti-tamper rating) test; a failure triggers the alarm.
        const r = locksmithRoll(ctx, a, { label: { t: tk('Anti-tamper — {door}'), params: { door: doorName(door) } }, autopicker: null, modifier, explode: false, penalty: 0, wireless });
        if (r.hits >= lock.antiTamper) result.antiTamper = 'bypassed';
        else {
          result.antiTamper = 'tripped';
          lock.alarm = true;
          ctx.log({ kind: 'system', userId: ctx.user.id, author: a.name, gmOnly: true, i18n: { key: tk('🚨 {actor} trips the anti-tamper alarm of {door}'), params: { actor: a.name, door: doorName(door) } } });
          ctx.emitTo('gm', 'sfx', { id: 'alarm' });
        }
      }
    }
  } else {
    // Opposed: the device's Rating (+1 wireless) or the forged keycard's Rating × 2 against the maglock's Rating (× 2 against a
    // forged keycard, SR5 p. 448). Ties go to the maglock.
    const it = tool!.item;
    const forged = tool!.tool === 'forgedKeycard';
    const plus = !forged && wireless && !it.wirelessOff;
    const dice = forged ? toolRating(it) * 2 : toolRating(it) + (plus ? 1 : 0);
    const lockDice = forged ? lock.rating * 2 : lock.rating;
    const what = forged ? 'Forged keycard' : step === 'sequence' ? 'Sequencer' : 'Maglock Passkey';
    const r = performRoll(ctx, { actorId: a.id, label: label.t, modifier, explode }, {
      rng: loadedRng(),
      basePool: { pool: dice, parts: [`${what} ${toolRating(it)}${forged ? ' × 2' : ''}`, ...(plus ? ['wireless +1'] : [])] },
      logExtra: { labelI18n: { key: label.t, params: label.params } },
    });
    sink.push(r);
    const lr: RollResult = rollDice(lockDice, { rng: loadedRng() });
    ctx.log({
      kind: 'roll', userId: ctx.user.id, author: 'Maglock', text: `${lockDice}`, gmOnly: true,
      roll: { ...lr, label: `${lockDice}`, labelI18n: { key: tk('Maglock (Rating {n})'), params: { n: lock.rating } }, actorId: null },
    });
    const net = r.hits - lr.hits;
    result = { step, success: net > 0, ...(ctx.isGM ? { netHits: net } : {}) };
  }
  if (result.success && step !== 'case') {
    delete lock.progress;
    setDoorState(ctx, map.id, ref, 'closed');
    result.opened = true;
    result.message = { t: tk('the lock is open') };
    ctx.log({ kind: inFight ? 'combat' : 'system', userId: ctx.user.id, author: a.name, gmOnly, i18n: { key: tk('🔓 {actor} opens the lock of {door}'), params: { actor: a.name, door: doorName(door) } } });
  } else {
    result.message = resultMessage(result);
    ctx.log({
      kind: inFight ? 'combat' : 'system', userId: ctx.user.id, author: a.name, gmOnly,
      i18n: { key: tk('{actor} — {step} ({door}): {result}'), params: { actor: a.name, step: { t: STEP_LABELS[step] }, door: doorName(door), result: result.message } },
    });
  }
  if (ctx.isGM) {
    if (lock.alarm) result.alarm = true;
  } else if (result.antiTamper === 'tripped') delete result.antiTamper;
  const roll = sink[0]?.entry.roll;
  return { result, ...(roll ? { roll } : {}), ...(spent ? { spent } : {}) };
}

/** The translatable outcome of a step that did not open the door. */
function resultMessage(r: LockResult): I18nMessage {
  if (r.critGlitch) return { t: tk('critical glitch: the attempt is ruined, start over') };
  if (r.step === 'case' && r.success) return r.antiTamper === 'bypassed' ? { t: tk('case open, anti-tamper bypassed') } : { t: tk('case open') };
  if (r.threshold) {
    if (r.turns !== undefined && !r.success) return { t: tk('failed: {hits}/{threshold} hits, no dice left'), params: { hits: r.hits ?? 0, threshold: r.threshold } };
    return { t: tk('{hits}/{threshold} hits'), params: { hits: r.hits ?? 0, threshold: r.threshold } };
  }
  return { t: tk('failed') };
}

/**
 * An extended Locksmith test (SR5 p. 48): threshold from shared/locks.ts, 1 Combat Turn per roll, −1 die per roll after the first.
 * A glitch takes 1D6 hits off, a critical glitch fails the test and loses the progress. In combat: one roll per use, the hits are kept
 * in lock.progress (another actor or step starts over). Out of combat: rolled at once until done (or no dice left).
 */
function extendedStep(
  ctx: ActionContext, a: Actor, lock: DoorLock, step: 'pick' | 'case' | 'rewire',
  o: { label: I18nMessage; autopicker: Gear | null; modifier: number; explode: boolean; inFight: boolean; sink: PerformedRoll[]; wireless: boolean },
): LockResult {
  const threshold = stepThreshold(lock, step)!;
  if (o.inFight) {
    const prev = lock.progress && lock.progress.actorId === a.id && lock.progress.step === step ? lock.progress : null;
    const r = locksmithRoll(ctx, a, { ...o, penalty: prev?.rolls || 0 });
    const rolls = (prev?.rolls || 0) + 1;
    if (r.critGlitch) {
      delete lock.progress;
      return { step, success: false, hits: 0, threshold, rolls, critGlitch: true };
    }
    let hits = (prev?.hits || 0) + r.hits;
    let lost = 0;
    if (r.glitch) {
      lost = Math.min(hits, d6());
      hits -= lost;
    }
    const success = hits >= threshold;
    if (success) delete lock.progress;
    else lock.progress = { actorId: a.id, step, hits, rolls };
    return { step, success, hits, threshold, rolls, ...(lost ? { lost } : {}) };
  }
  // Out of combat: the first roll is logged with its dice (and Edge, if used); each following one loses a die.
  delete lock.progress;
  const first = locksmithRoll(ctx, a, { ...o, penalty: 0 });
  const edge = o.explode ? Math.max(0, Number(a.attributes?.EDG) || 0) : 0;
  const basePool = first.pool - edge;
  const limit = o.explode ? locksmithLimit(ctx, a, !!o.autopicker) : first.limit;
  let hits = 0, lost = 0, rolls = 0;
  let r: RollResult = first;
  for (;;) {
    rolls++;
    if (r.critGlitch) return { step, success: false, hits: 0, threshold, rolls, turns: rolls, critGlitch: true };
    hits += r.hits;
    if (r.glitch) {
      const l = Math.min(hits, d6());
      hits -= l;
      lost += l;
    }
    if (hits >= threshold) return { step, success: true, hits, threshold, rolls, turns: rolls, ...(lost ? { lost } : {}) };
    const pool = basePool - rolls;
    if (pool <= 0 || rolls >= 60) return { step, success: false, hits, threshold, rolls, turns: rolls, ...(lost ? { lost } : {}) };
    r = rollDice(pool, { limit, rng: loadedRng() });
  }
}

/** Keycard Copier « Forge a keycard » (SR5 p. 447): a Hardware Tool Kit, Hardware + LOG [Mental] (2), about ten minutes. */
function forgeKeycard({ ctx, actor: a, item, action }: GearUseContext): GearUseResult {
  if (action.id !== 'forgeKeycard') ctx.fail('{item} cannot do that', { item: biName(item) });
  const kit = (a.gear || []).find((g) => g && isHardwareKit(g) && (ctx.isGM || reachOf(a, g.location) < 2));
  if (!kit) ctx.fail('Needs a Tool Kit (Hardware) within reach');
  const roll = performRoll(ctx, { actorId: a.id, skillId: 'hardware', label: tk('Forge a keycard') }, { rng: loadedRng(), logExtra: { labelI18n: { key: tk('Forge a keycard') } } });
  if (roll.hits < 2) return { forged: false, roll: roll.entry.roll, message: { t: tk('the copy does not work ({hits}/2 hits)'), params: { hits: roll.hits } } };
  const rating = toolRating(item);
  const card = { id: ctx.uid('itm'), ...forgedKeycardItem(rating), location: ON_BODY } as Gear;
  a.gear.push(card);
  return { forged: true, gearId: card.id, rating, roll: roll.entry.roll, message: { t: tk('a forged keycard (Rating {n})'), params: { n: rating } } };
}

const actions: Record<string, ActionDef> = {};
if (process.env.SR_GEAR_TEST === '1') {
  /** Test hook only: { rolls: faces[][] } loads the dice of the next rolls (see loadedRng). */
  actions['gear/testDice'] = {
    role: 'gm',
    handler(_ctx: ActionContext, p: { rolls?: unknown } = {}) {
      testRolls = (Array.isArray(p.rolls) ? p.rolls : []).slice(0, 60).map((r: unknown) => (Array.isArray(r) ? r : [r]).slice(0, 60).map((x) => Math.max(1, Math.min(6, Math.round(Number(x)) || 1))));
      return testRolls.length;
    },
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
    ...actions,
    // Owner or GM. { actorId, mapId, doorId | wallId, step, gearId?, modifier?, explode?, wireless? } → { result, spent? }
    'gear/lock': {
      role: 'any',
      handler(ctx: ActionContext, p: GearLockPayload) {
        return bypassLock(ctx, p);
      },
    },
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
