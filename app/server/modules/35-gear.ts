// Gear module: what inventory items DO (shared/gear-actions.ts). gear/use runs one action of an item (reach, charges, target,
// combat cost, then the handler of its kind); gear/restock refills an item's uses from supplies within reach (medkits, SR5 p. 450).
// No state slice of its own: it changes the actor's gear (qty, uses, location) and records the action on the tracker.
// The healing kinds are registered by 34-heal (registerGearHandler), patches / drugs come with #60, devices and locks with #61-#62.
import { ON_BODY, isCarried } from '../../client/modules/sheet/inventory.ts';
import { isAdjacent } from '../../shared/combat.ts';
import { gearActions, gearUseDef, isSupplyFor, maxUsesOf, qtyOfGear, usesLeft } from '../../shared/gear-actions.ts';
import { recordAction } from '../lib/combat-actions.ts';
import { biName, getActor, placeName, reachOf, requireOwn, requireReach } from './10-characters.ts';
import type { GearActionDef, GearActionKind, GearUseDef } from '../../shared/gear-actions.ts';
import type { ActionContext, Actor, GameMap, Gear, I18nMessage, I18nParams, LogEntry, PhaseActionType, ServerModule, Token } from '../../shared/types.ts';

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

/** A handler's rule check, run before anything changes (no charge taken, no action recorded): throws with ctx.fail to refuse. */
export type GearCheck = (u: GearUseContext) => void;
const CHECKS: Partial<Record<GearActionKind, GearCheck>> = {};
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
  restock: ({ ctx, actor, item, def }) => {
    const r = restock(ctx, actor, item, def);
    return { uses: r.uses, max: r.max, supplyId: r.supplyId, message: { t: tk('{uses}/{max} uses'), params: { uses: r.uses, max: r.max } } };
  },
};

/** Run one action of an item. See the module header and docs/modules/gear-actions.md. */
export function useGear(ctx: ActionContext, p: GearUsePayload) {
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

const mod: ServerModule = {
  name: 'gear',
  init() {},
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
};
export default mod;
