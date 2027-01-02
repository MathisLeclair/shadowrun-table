// Vehicles module: control modes (manual / remote / jumped in / autopilot), Vehicle Tests, sensors, stealth, vehicle damage,
// vehicle tokens on the map, ramming, crashes, mounted weapons, and Chase Combat (SR5 p. 199-205, 264-270).
// Rules: shared/vehicles.ts. Rolls: the characters module's performRoll. Attacks against vehicles: 33-attacks.
// State: chase: ChaseState (types.ts). Vehicles live on their owner's sheet (actor.vehicles), their tokens carry vehicleId.
import { biName } from '../../shared/names.ts';
import { completeItemNames, performRoll, removeActor } from './10-characters.ts';
import chargen from './15-chargen.ts';
import { catalogLootItems } from './40-shop.ts';
import combat, { addEntries, combatHooks, combatTurnKey } from './30-combat.ts';
import { pushAttack, addPassengerSoaks, addVehicleSoak, damageVehicle, logAttack, safetyOf } from './33-attacks.ts';
import { normalizeMap, placeActorToken, putTokenNear, refreshFog } from './20-maps.ts';
import { aboardOf, interiorInput, interiorMapOf, interiorMaps, interiorShownTo, interiorsFor, occupantsOf, syncDriverSeat, vehicleOfInterior } from '../lib/interiors.ts';
import { t as tr } from '../lib/i18n.ts';
import { cabinOf, placesOf } from '../lib/vehicle-packs/looks.ts';
import type { Cabin } from '../../shared/interiors.ts';
import { interiorLayout, seatCells, vehicleFittings } from '../../shared/interiors.ts';
import { recordAction } from '../lib/combat-actions.ts';
import { chaseVehicleOf, dropChaseLocks, targetOwner, targetTokenFor } from '../lib/chase-targets.ts';
import { effectsLookup } from '../lib/modifiers.ts';
import { catalogDrone, catalogVehicle, catalogWeapon, controllerInfo, driverOf, effectiveVehicle, getVehicle, mayControl, plainPool, vehicleModItem, vehicleOf } from '../lib/vehicles.ts';
import { appCatalog } from '../lib/chummer/data.ts';
import {
  CHASE_ACTIONS, CHASE_RANGES, CHASE_RANGE_LABELS, VEHICLE_CONTROLS, AUTOSOFT_KINDS, VEHICLE_SKILLS, chaseActionNeedsShort, controlLimit, controlOf, controlRigRating,
  crashDamage, hasRiggerInterface, isDrone, movementRate, ramDamage, shiftRange, vehicleDestroyed, vehicleMonitor, vehicleStats, vehicleTestPlan,
  autosoftRating, signatureMod, subtlePilotPenalty, EW_ACTION_DEFS, rccRating, mechanicSkillFor, extendedTest, repairPartsCost, riggerQualities,
  NO_CONTROLLER, qualityLines, vehicleDisabled, vehicleSkillId,
  type ChaseActionId, type EwActionId, type PlanLine, type VehicleTestKind, type VehicleTestPlan,
} from '../../shared/vehicles.ts';
import { MOUNTS, addFactoryMounts, freeMountsFor, mountMisfit, vehicleMounts, weaponOnMount } from '../../shared/mounts.ts';
import { settleModStats } from '../../client/modules/shop/rules.ts';
import { placeChoices } from '../../shared/mount-places.ts';
import { attackSenses } from '../../shared/combat.ts';
import { tokenVision } from '../../shared/vision.ts';
import { DEFAULT_MANEUVER, DEFAULT_STUNT, STARTER_ROADS, isStarterRoad, chaseRanges, chaseThreshold, drivenThisTurn, endOfTurn, rangeBetween, rangesLeft, roadLines, vehicleShape, unstableVehicle } from '../../shared/chase.ts';
import { OR_ADVANCED_DRIVING, houseRule } from '../../shared/house-rules.ts';
import { hasRamPlate } from '../../shared/chase-gear.ts';
import { isR5, sizeModifier, speedClass, speedOf, startSpeed } from '../../shared/chase-r5.ts';
import { SKILL_BY_ID, armorTotal, attr, derive, rollDice, skillKey, skillPool } from '../../shared/sr5.ts';
import { uid } from '../../shared/util.ts';
import type { PerformedRoll, RollBonusLine, RollInternal } from './10-characters.ts';
import type {
  ActionContext, Actor, ActorId, Autosoft, ChaseEnvironment, ChasePending, ChaseRange, ChaseRoad, ChaseRoadAhead, ChaseState, ChaseVehicle, GameMap, GameView, I18nMessage, I18nParams,
  ItemBase, MapDoor, RiggingState, ServerModule, SessionUser, TableState, Token, Vehicle, VehicleBreakdowns, VehicleControl, VehicleMod, VehicleRollInfo, Spell,
} from '../../shared/types.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;
const tk = (s: string): string => s;
export const isObj = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
export const str = (v: unknown, max = 200): string => (v === undefined || v === null ? '' : String(v).slice(0, max));
export const int = (v: unknown, lo: number, hi: number, d = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const MAX_EVENTS = 30;
const MAX_CHASE_VEHICLES = 20;
const MAX_ROADS = 40;
/** People in one vehicle made for the chase. */
const MAX_CREW = 8;
/** Every terrain of both tables (SR5 p. 201, Rigger 5.0 p. 173). */
const TERRAIN_VALUES = [0, 1, 2, 3, 4, 6];
/** Core has no +3 and +6: high traffic and street-level flight are Tight there (SR5 p. 201). */
const terrainIn = (c: ChaseState, n: number): number => (isR5(c) || n < 3 ? n : 4);

/** What the Rigger 5.0 module (38-chase-r5.ts) and the gear (39-chase-gear.ts) add to the turn and to the owed tests. */
export const chaseExt: {
  /** The turn that ends, before the counters start over. */
  endTurn: Array<(ctx: ActionContext, c: ChaseState) => void>;
  /** An owed test was rolled: true when it was one of its own. */
  resolved?: (ctx: ActionContext, c: ChaseState, p: ChasePending, x: ChaseUnit, roll: PerformedRoll) => boolean;
  /** An owed test of a person (hanging outside, keeping a weapon). */
  person?: (ctx: ActionContext, c: ChaseState, p: ChasePending, opts: ChaseResolvePayload) => unknown;
} = { endTurn: [] };
/** What 39-chase-gear.ts does with a spell cast at a chase vehicle (47-magic 'magic/cast' { chaseVehicleId }). */
export const chaseSpells: {
  check?: (ctx: ActionContext, id: unknown, spell: Spell) => void;
  done?: (ctx: ActionContext, id: unknown, o: { caster: Actor; spell: Spell; hits: number; net: number | null; sustainedId: string | null }) => void;
} = {};
export interface ChaseUnit { cv: ChaseVehicle; owner: Actor; vehicle: Vehicle }

// ---------------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------------

function emptyChase(): ChaseState {
  return { active: false, environment: 'handling', terrain: 0, maneuver: DEFAULT_MANEUVER, stunt: DEFAULT_STUNT, round: 1, vehicles: [], pending: [], events: [] };
}
function chaseOf(state: TableState): ChaseState {
  if (!isObj(state.chase)) state.chase = emptyChase();
  const c = state.chase;
  if (!Array.isArray(c.vehicles)) c.vehicles = [];
  if (!Array.isArray(c.pending)) c.pending = [];
  if (!Array.isArray(c.events)) c.events = [];
  return c;
}
function riggingOf(state: TableState): RiggingState {
  if (!isObj(state.rigging)) state.rigging = { locks: [], designations: [] };
  const r = state.rigging;
  if (!Array.isArray(r.locks)) r.locks = [];
  if (!Array.isArray(r.designations)) r.designations = [];
  return r;
}
/** Catalog price of a vehicle (spare parts: 5 % per box), 0 when unknown. */
function catalogCost(v: Vehicle): number {
  try {
    const hit = (appCatalog('vehicles').list as Array<{ id?: string; cost?: number }>).find((x) => x.id === v.catalogId);
    return Number(hit?.cost) || 0;
  } catch {
    return 0;
  }
}
export function activeChase(ctx: ActionContext): ChaseState {
  const c = chaseOf(ctx.state);
  if (!c.active) ctx.fail('No chase in progress');
  return c;
}

/** Drone flag from the catalog when the sheet has none (a vehicle bought / imported before this module). */
function settleDrone(v: Vehicle): void {
  if (typeof v.drone === 'boolean') return;
  const d = catalogDrone(v);
  if (d !== null) v.drone = d;
}

/** Chase history line (and combat log line). */
export function note(ctx: ActionContext, key: string, params: I18nParams, gmOnly = false): void {
  const c = chaseOf(ctx.state);
  c.events.unshift({ id: uid('chev'), ts: ctx.now, text: { t: key, params }, ...(gmOnly ? { gmOnly: true } : {}) });
  if (c.events.length > MAX_EVENTS) c.events.length = MAX_EVENTS;
  logAttack(ctx, key, params, gmOnly);
}

const bonusOf = (lines: PlanLine[]): RollBonusLine[] => lines.filter((l) => l.value).map((l) => ({ label: l.label, value: l.value }));
const breakdown = (lines: PlanLine[]): string => lines.map((l, i) => (i ? `${l.label} ${l.value >= 0 ? '+' : '−'}${Math.abs(l.value)}` : `${l.label} ${l.value}`)).join(' + ');

/** The chase vehicle of an owner's vehicle (null when not in the chase). */
/**
 * What the chase adds to a Vehicle Test: −2 out of control (SR5 p. 202), light and visibility of the road (p. 201). A driver
 * aboard already has the −2 with their own modifiers (shared/chase.ts unstableModifiers); `plain`: a roll made without them.
 */
export function chaseLines(state: TableState, owner: Actor, v: Vehicle, plain = false): PlanLine[] {
  const cv = chaseVehicleOf(state, owner.id, v.id);
  if (!cv) return [];
  const driver = driverOf(state, owner, v);
  const counted = !plain && !!driver && !!unstableVehicle(state, driver.id);
  return [
    ...(cv.uncontrolled && !counted ? [{ label: 'uncontrolled', value: -2 }] : []),
    ...roadLines(state.chase!, driver ? attackSenses(driver, tokenVision(null, driver, effectsLookup())) : {}, cv),
    ...(cv.turn?.dice ? [{ label: tk('Failed swarm'), value: cv.turn.dice }] : []),
  ];
}

/** Out of control, from this Combat Turn on. */
export function loseControl(c: ChaseState, cv: ChaseVehicle): void {
  if (!cv.uncontrolled) cv.uncontrolledSince = c.round;
  cv.uncontrolled = true;
}
export function regainControl(cv: ChaseVehicle): void {
  delete cv.uncontrolled;
  delete cv.uncontrolledSince;
}

/** Its driver jumped out (Rigger 5.0 p. 178) and nobody took the wheel. */
const wheelEmpty = (state: TableState, cv: ChaseVehicle, owner: Actor, v: Vehicle): boolean =>
  !!cv.leftBy && controlOf(v) === 'manual' && driverOf(state, owner, v)?.id === cv.leftBy && !occupantsOf(state, owner, v).some((a) => a.id === cv.leftBy);
export function nobodyDrives(state: TableState, cv: ChaseVehicle, owner: Actor, v: Vehicle): boolean {
  if (wheelEmpty(state, cv, owner, v)) return true;
  delete cv.leftBy;
  return false;
}
/** Rigger 5.0: a Control Vehicle action, or Zen Control, keeps the vehicle under control this turn and ends a loss of control (p. 174). */
export function keepControl(ctx: ActionContext, c: ChaseState, { cv, vehicle }: ChaseUnit): void {
  if (!isR5(c)) return;
  cv.droveRound = c.round;
  if (!cv.uncontrolled) return;
  regainControl(cv);
  note(ctx, tk('{vehicle} is back under control.'), { vehicle: biName(vehicle) }, !!cv.hidden);
}
/** A glitch at the wheel is nearly always a crash, a critical glitch always (SR5 p. 203): the GM confirms it on the chase panel. */
export function checkGlitch(ctx: ActionContext, cv: ChaseVehicle | null, v: Vehicle, roll: Pick<PerformedRoll, 'glitch' | 'critGlitch'>): void {
  if (!cv || cv.crashed || !roll.glitch) return;
  cv.glitch = roll.critGlitch ? 'critical' : 'glitch';
  note(ctx, roll.critGlitch ? tk('{vehicle}: critical glitch at the wheel, a crash (the GM confirms).') : tk('{vehicle}: glitch at the wheel, nearly always a crash (GM\'s call).'), { vehicle: biName(v) }, !!cv.hidden);
}

type RollOpts = { label: string; info: VehicleRollInfo; modifier?: unknown; explode?: unknown; secret?: unknown; extra?: PlanLine[]; quality?: { chaseAction?: string | null; atSpeed?: boolean } };
/**
 * Roll a vehicle plan: the driver's skill + attribute through performRoll (their modifiers, wounds, Edge), or the vehicle's
 * Pilot + autosoft. The threshold, when there is one, is checked here and written on the log entry (`roll.vehicle`).
 */
export function rollPlan(ctx: ActionContext, owner: Actor, v: Vehicle, plan: VehicleTestPlan, o: RollOpts): PerformedRoll {
  const driver = driverOf(ctx.state, owner, v);
  const qcv = chaseVehicleOf(ctx.state, owner.id, v.id);
  // Rigger 5.0 qualities of the driver (Chaser, Stunt Driver, Speed Demon, Too Much Data).
  const qual = o.quality && plan.roller.kind === 'driver' ? qualityLines(driver, v, { ...o.quality, directing: directing(ctx.state, driver?.id), ...(isR5(ctx.state.chase) && qcv ? { speed: speedOf(qcv) } : {}) }) : [];
  const extra = [...plan.bonus, ...(o.extra || []), ...qual];
  const limitAdjust = plan.limit !== null ? { replace: plan.limit, label: plan.limitLabel, breakdown: breakdown(plan.limitLines) } : undefined;
  const info: VehicleRollInfo = { ...o.info, ...(plan.threshold !== null ? { threshold: plan.threshold } : {}) };
  let roll: PerformedRoll;
  if (plan.roller.kind === 'driver' && driver) {
    const r = plan.roller;
    // Infiltration from a vehicle: the Sneaking dice never exceed the driver's vehicle skill (SR5 p. 184).
    if (r.capSkillAt !== undefined) {
      const sk = (driver.skills || []).find((s) => s.id === r.skillId);
      const over = (Number(sk?.rating) || 0) - r.capSkillAt;
      if (over > 0) extra.push({ label: 'vehicle skill cap', value: -over });
    }
    roll = performRoll(ctx, {
      actorId: driver.id, skillId: r.skillId || null, attr: r.attr, label: o.label, modifier: int(o.modifier, -30, 30), explode: !!o.explode, secret: !!o.secret && ctx.isGM,
    }, { bonus: bonusOf(extra), ...(limitAdjust ? { limitAdjust } : {}), logExtra: { vehicle: info } });
  } else {
    const r = plan.roller.kind === 'pilot' ? plan.roller : { pool: vehicleStats(v).pilot, lines: [{ label: 'Pilot', value: vehicleStats(v).pilot }] };
    roll = performRoll(ctx, { label: o.label, modifier: int(o.modifier, -30, 30), secret: !!o.secret && ctx.isGM }, {
      bonus: bonusOf(extra), basePool: { pool: r.pool, parts: r.lines.map((l) => `${l.label} ${l.value}`) }, author: v.name,
      ...(limitAdjust ? { limitAdjust } : {}), logExtra: { actorId: owner.id, vehicle: info },
    });
  }
  if (plan.threshold !== null) {
    info.success = roll.hits >= plan.threshold;
    info.net = roll.hits - plan.threshold;
    if (roll.entry.roll) roll.entry.roll.vehicle = info;
    roll.vehicle = info;
  }
  return roll;
}

/**
 * The other side of an opposed vehicle test, rolled for the acting player (no Edge, no sheet modifiers): the driver's skill +
 * attribute + wounds, or the drone's Pilot + autosoft, with the vehicle's limit.
 */
export function rollOpposed(ctx: ActionContext, owner: Actor, v: Vehicle, plan: VehicleTestPlan, label: string, info: VehicleRollInfo, extra: PlanLine[] = []): PerformedRoll {
  const driver = driverOf(ctx.state, owner, v);
  const base = plainPool(driver, plan.roller, [...plan.bonus, ...extra, ...chaseLines(ctx.state, owner, v, true)]);
  return performRoll(ctx, { label, ...(base.pool <= 0 ? { modifier: 0 } : {}) }, {
    basePool: base.pool > 0 ? base : { pool: 1, parts: ['1 die'] }, author: driver && plan.roller.kind === 'driver' ? `${driver.name} (${v.name})` : v.name,
    ...(plan.limit !== null ? { limitAdjust: { replace: plan.limit, label: plan.limitLabel, breakdown: breakdown(plan.limitLines) } } : {}),
    logExtra: { actorId: owner.id, vehicle: info },
  });
}

/** Record a Complex Action on the tracker: the driver's entry, or the drone's own entry on autopilot. */
export function spendComplex(ctx: ActionContext, owner: Actor, v: Vehicle, label: I18nMessage): void {
  const driver = driverOf(ctx.state, owner, v);
  if (driver) recordAction(ctx, { actorId: driver.id }, { type: 'complex', label, auto: true });
  else {
    const e = ctx.state.combat?.entries.find((x) => x.kind === 'drone' && x.vehicleId === v.id && !x.out);
    if (e) recordAction(ctx, { entryId: e.id }, { type: 'complex', label, auto: true });
  }
}

/** A Complex Action spent driving: on the tracker, and for the control of the vehicle in a chase (SR5 p. 202). */
function drive(ctx: ActionContext, owner: Actor, v: Vehicle, label: I18nMessage): void {
  spendComplex(ctx, owner, v, label);
  const cv = chaseVehicleOf(ctx.state, owner.id, v.id);
  // Rigger 5.0: only Control Vehicle (or Zen Control) keeps the vehicle under control (p. 174).
  if (cv && !isR5(ctx.state.chase)) cv.droveRound = ctx.state.chase!.round;
}

/** Record a Simple Action (target lock) like spendComplex. */
export function spendSimple(ctx: ActionContext, owner: Actor, v: Vehicle, label: I18nMessage): void {
  const driver = driverOf(ctx.state, owner, v);
  if (driver) recordAction(ctx, { actorId: driver.id }, { type: 'simple', label, auto: true });
  else {
    const e = ctx.state.combat?.entries.find((x) => x.kind === 'drone' && x.vehicleId === v.id && !x.out);
    if (e) recordAction(ctx, { entryId: e.id }, { type: 'simple', label, auto: true });
  }
}

/** Vehicles in the chase directed by this driver (Too Much Data, Rigger 5.0 p. 34). */
function directing(state: TableState, driverId: string | null | undefined): number {
  if (!driverId || !state.chase?.active) return 0;
  return state.chase.vehicles.filter((cv) => {
    if (cv.crashed) return false;
    const o = state.actors?.[cv.actorId];
    const v = vehicleOf(o, cv.vehicleId);
    return !!o && !!v && (v.driverId === driverId || (!v.driverId && o.id === driverId));
  }).length;
}

/** Put a vehicle on autopilot in / out of the running fight when its control mode changes. */
function syncDroneEntry(ctx: ActionContext, owner: Actor, v: Vehicle): void {
  const c = ctx.state.combat;
  if (!c?.active) return;
  const existing = c.entries.find((e) => e.kind === 'drone' && e.vehicleId === v.id);
  if (controlOf(v) === 'auto') {
    if (existing && !existing.out) return;
    if (existing) existing.out = false;
    if (existing) return;
    const map = c.mapId ? ctx.state.maps?.[c.mapId] : null;
    const tok = (map?.tokens || []).find((t) => t.actorId === owner.id && t.vehicleId === v.id);
    const cv = chaseVehicleOf(ctx.state, owner.id, v.id);
    if (cv) addEntries(ctx, c, { vehicles: [cv] });
    else if (tok) addEntries(ctx, c, { tokenIds: [tok.id] });
  } else if (existing && !existing.out) existing.out = true;
}

/**
 * Next Combat Turn of the chase: control is settled for the turn that ends (SR5 p. 202), then the counters of the turn start
 * over. Run by the initiative tracker's new turn, or by the GM when no fight runs.
 */
function nextChaseTurn(ctx: ActionContext, c: ChaseState): void {
  pruneChase(ctx.state);
  for (const fn of chaseExt.endTurn) fn(ctx, c);
  const round = c.round || 1;
  for (const cv of c.vehicles) {
    const { owner, vehicle } = getVehicle(ctx, cv.actorId, cv.vehicleId);
    const st = vehicleStats(vehicle);
    const end = endOfTurn(cv, round, { vehicle, pilot: st.pilot, still: (vehicleDestroyed(vehicle) && !cv.turn?.hold) || vehicleDisabled(vehicle) });
    if (end === 'loses') {
      loseControl(c, cv);
      note(ctx, tk('Nobody drove {vehicle} this turn: out of control, −2 to every action aboard.'), { vehicle: biName(vehicle) }, !!cv.hidden);
    } else if (end === 'autopilot') {
      regainControl(cv);
      vehicle.control = 'auto';
      syncDroneEntry(ctx, owner, vehicle);
      note(ctx, tk('{vehicle}: control not regained, the autopilot takes over and follows the traffic.'), { vehicle: biName(vehicle) }, !!cv.hidden);
    } else if (end === 'adrift') {
      note(ctx, tk('{vehicle} has no autopilot: it goes straight on, slows down or crashes (GM\'s call).'), { vehicle: biName(vehicle) }, !!cv.hidden);
    } else if (cv.uncontrolled) cv.uncontrolledSince ??= round; // out of control in a save from before this counter
    delete cv.movedThisTurn;
    delete cv.turn;
  }
  c.round = round + 1;
  note(ctx, tk('Chase — Combat Turn {n}.'), { n: c.round });
  const next = c.ahead?.[0];
  if (c.ahead) c.ahead = [c.ahead[1] || null, null];
  if (next) takeRoad(ctx, c, next);
}
/** The chase vehicles on autopilot join the running fight (Pilot × 2 + 4D6, SR5 p. 270): no token needed. */
function chaseInitiative(ctx: ActionContext, list: ChaseVehicle[]): void {
  if (ctx.state.combat?.active) addEntries(ctx, ctx.state.combat, { vehicles: list });
}
combatHooks.push((ctx, _combat, event) => {
  if (!ctx.state.chase?.active) return;
  if (event === 'newTurn') nextChaseTurn(ctx, chaseOf(ctx.state));
  else if (event === 'start') chaseInitiative(ctx, ctx.state.chase.vehicles);
});

/** Remove what a sheet no longer has (sold vehicle, deleted actor) from the chase. */
export function pruneChase(state: TableState): void {
  const c = state.chase;
  if (!c?.vehicles) return;
  c.vehicles = c.vehicles.filter((x) => vehicleOf(state.actors?.[x.actorId], x.vehicleId));
  const ids = new Set(c.vehicles.map((x) => x.id));
  c.pending = (c.pending || []).filter((p) => ids.has(p.chaseVehicleId));
}

export function getChaseVehicle(ctx: ActionContext, c: ChaseState, id: unknown): { cv: ChaseVehicle; owner: Actor; vehicle: Vehicle } {
  const cv = c.vehicles.find((x) => x.id === str(id, 60));
  if (!cv) ctx.fail('Vehicle not in the chase');
  const { owner, vehicle } = getVehicle(ctx, cv.actorId, cv.vehicleId);
  return { cv, owner, vehicle };
}

/** Move a pursuer to a range: the GM's exact distance no longer holds. */
export function setRange(cv: ChaseVehicle, range: ChaseRange): void {
  if (cv.range !== range) delete cv.meters;
  cv.range = range;
}
/** A vehicle keeps moving after its monitor is full: Hold It Together Baby (Rigger 5.0 p. 176). */
export const held = (state: TableState, owner: Actor, v: Vehicle): boolean => !!chaseVehicleOf(state, owner.id, v.id)?.turn?.hold;

/** Apply a failed pending test. */
export function failPending(ctx: ActionContext, c: ChaseState, p: ChasePending, cv: ChaseVehicle, owner: Actor, v: Vehicle): void {
  const gm = !!cv.hidden;
  if (p.onFail === 'fallBack') {
    if (cv.range === 'extreme' || cv.lost) {
      cv.lost = true;
      note(ctx, tk('{vehicle} loses the quarry: escaped!'), { vehicle: biName(v) }, gm);
    } else {
      const next = shiftRange(cv.range, 1);
      setRange(cv, next === 'lost' ? 'extreme' : next);
      note(ctx, tk('{vehicle} falls back to {range} range.'), { vehicle: biName(v), range: { t: rangeKey(cv.range) } }, gm);
    }
  } else if (p.onFail === 'crash') crash(ctx, c, cv, owner, v);
  else {
    loseControl(c, cv);
    note(ctx, tk('{vehicle} is out of control.'), { vehicle: biName(v) }, gm);
  }
}

export const rangeKey = (r: ChaseRange | undefined): string => CHASE_RANGE_LABELS[r || 'medium'];

/**
 * A crash (SR5 p. 201-202): the vehicle resists its own Body (AP −6); it leaves the chase. Everyone aboard (its interior) and
 * the extra people named resist the same Body, AP −6, Stun when it is below their armor.
 */
export function crash(ctx: ActionContext, c: ChaseState | null, cv: ChaseVehicle | null, owner: Actor, v: Vehicle, extraIds: string[] = []): number {
  if (cv) {
    cv.crashed = true;
    delete cv.glitch;
    regainControl(cv);
  }
  const { dv, ap } = crashDamage(v);
  addVehicleSoak(ctx, { owner, vehicle: v, dv, ap, weaponName: { fr: 'Accident', en: 'Crash' }, gmOnly: !!cv?.hidden });
  note(ctx, tk('{vehicle} crashes! Vehicle and passengers resist {dv}P, AP −6; Composure (4) for everyone aboard.'), { vehicle: biName(v), dv }, !!cv?.hidden);
  if (c) c.pending = c.pending.filter((p) => p.chaseVehicleId !== cv?.id);
  const ids = [...new Set([...occupantsOf(ctx.state, owner, v).map((a) => a.id), ...extraIds])];
  for (const id of ids) {
    const a = ctx.state.actors[id];
    if (!a) continue;
    pushAttack(ctx, {
      mapId: null, kind: 'blast', attackerId: null, attackerName: v.name, targetId: a.id, targetTokenId: null, targetName: a.name,
      weaponName: { fr: `Accident (${v.name})`, en: `Crash (${v.name})` }, hits: 0, dv, modifiedDv: dv, type: dv < armorTotal(a) ? 'S' : 'P', ap: -6,
      status: 'soak', ...safetyOf(ctx.state, owner, v, a.id), ...((a.type === 'npc' && a.hidden) || cv?.hidden ? { gmOnly: true } : {}),
    });
  }
  return ids.length;
}

// ---------------------------------------------------------------------------------------------------------------------
// Interiors (server/lib/interiors.ts): the inside map of a vehicle, boarding, the driver's seat
// ---------------------------------------------------------------------------------------------------------------------

interface InteriorPlan {
  width: number;
  height: number;
  tiles: string[];
  cell: number;
  driverSeat: { x: number; y: number };
  doors: Array<{ x: number; y: number }>;
  cabin: boolean;
}
/** The real cabin of its 3D model when a pack has it, else the layout of its kind. Fails without seats. */
function interiorPlan(ctx: ActionContext, v: Vehicle, cab: Cabin | null): InteriorPlan {
  if (cab && !isDrone(v)) return { width: cab.tiles[0].length, height: cab.tiles.length, tiles: [...cab.tiles], cell: cab.cell, driverSeat: { ...cab.driver }, doors: cab.doors, cabin: true };
  const lay = interiorLayout(interiorInput(v));
  if (!lay) ctx.fail('{vehicle} has no seats', { vehicle: biName(v) });
  return { width: lay.width, height: lay.height, tiles: lay.tiles, cell: 1, driverSeat: lay.driverSeat, doors: lay.doors, cabin: false };
}
const planDoors = (p: InteriorPlan): MapDoor[] => p.doors.map((d) => ({ id: uid('door'), x: d.x, y: d.y, state: 'closed', kind: 'door' }));

/** Makes an interior again, with or without the real cabin: what the GM added to it goes, the people aboard are seated again. */
function remakeInterior(ctx: ActionContext, map: GameMap, v: Vehicle, real: boolean): void {
  const cab = real ? cabinOf(ctx.table, v) : null;
  if (real && !cab) ctx.fail('No 3D pack has the inside of {vehicle}', { vehicle: biName(v) });
  const p = interiorPlan(ctx, v, cab);
  const room = p.tiles.join('').replace(/[^h.]/g, '').length;
  if (map.tokens.length > room) ctx.fail('{vehicle} is full', { vehicle: map.name });
  const tokens = map.tokens;
  const seat = map.interior?.driverSeat;
  const drives = (t: Token) => !!seat && t.x === seat.x && t.y === seat.y;
  Object.assign(map, { width: p.width, height: p.height, tiles: p.tiles, metersPerCell: p.cell, doors: planDoors(p), walls: [], lights: [], regions: [], notes: [], drawings: [], explored: {}, tokens: [] });
  delete map.background;
  map.interior = { ...map.interior!, driverSeat: p.driverSeat };
  if (p.cabin) map.interior.cabin = true;
  else delete map.interior.cabin;
  for (const t of [...tokens].sort((a, b) => Number(drives(b)) - Number(drives(a)))) {
    const c = boardingCell(ctx, map, drives(t), undefined, undefined);
    delete t.lastMove;
    map.tokens.push(Object.assign(t, c));
  }
  syncDriverSeat(ctx.state, map);
}

/** The vehicle's interior map, made from its layout (shared/interiors.ts) the first time. Fails for a drone or no seats. */
function ensureInterior(ctx: ActionContext, owner: Actor, v: Vehicle): GameMap {
  const have = interiorMapOf(ctx.state, owner, v);
  if (have) return have;
  settleDrone(v);
  const lay = interiorPlan(ctx, v, cabinOf(ctx.table, v));
  const lang = ctx.state.config?.lang;
  const map = normalizeMap({
    id: uid('map'), name: tr(lang, '{vehicle} — interior', { vehicle: biName(v) }), folder: tr(lang, 'Vehicles'),
    width: lay.width, height: lay.height, tiles: lay.tiles, metersPerCell: lay.cell, lighting: 'bright', theme: 'vehicle', fog: false,
    doors: planDoors(lay),
    lights: [], regions: [], notes: [], tokens: [], walls: [], explored: {},
    interior: { actorId: owner.id, vehicleId: v.id, driverSeat: lay.driverSeat, ...(lay.cabin ? { cabin: true } : {}), ...(owner.type === 'pc' ? {} : { shown: false }) },
  });
  ctx.state.maps[map.id] = map;
  v.interiorMapId = map.id;
  return map;
}

/** The shown map, when it is a street map (not an interior). */
function activeStreet(state: TableState): GameMap | null {
  const m = state.scene?.activeMapId ? state.maps?.[state.scene.activeMapId] : null;
  return m && !m.interior ? m : null;
}

/** Every street map (not an interior) holding the vehicle's token, the shown map first: a vehicle may be on several maps. */
function vehicleTokenMaps(state: TableState, owner: Actor, v: Vehicle): { map: GameMap; token: Token }[] {
  const active = activeStreet(state);
  const maps = Object.values<GameMap>(state.maps || {}).filter((m) => m && !m.interior);
  if (active) maps.sort((a, b) => Number(b.id === active.id) - Number(a.id === active.id));
  const out: { map: GameMap; token: Token }[] = [];
  for (const map of maps) {
    const token = (map.tokens || []).find((t) => t.actorId === owner.id && t.vehicleId === v.id);
    if (token) out.push({ map, token });
  }
  return out;
}

/** The map where a vehicle's token is (not an interior; the shown map when it is there), or null. */
function vehicleTokenMap(state: TableState, owner: Actor, v: Vehicle): { map: GameMap; token: Token } | null {
  return vehicleTokenMaps(state, owner, v)[0] || null;
}

/**
 * Someone boards a vehicle: their own tokens come off the street — every map holding the vehicle's token and the shown map
 * (a runner may have a token on several maps; astral forms stay). Returns the token to move aboard: the one in the
 * initiative order, else the shown map's, else any; combat entries on the others now point at it. Null when none.
 */
function takeOffStreet(ctx: ActionContext, owner: Actor, v: Vehicle, who: Actor): Token | null {
  const active = activeStreet(ctx.state);
  const maps = [...new Set([...(active ? [active] : []), ...vehicleTokenMaps(ctx.state, owner, v).map((s) => s.map)])];
  const found = maps.flatMap((map) => map.tokens.filter((t) => t.actorId === who.id && !t.vehicleId && !t.astral).map((token) => ({ map, token })));
  if (!found.length) return null;
  const entries = ctx.state.combat?.entries || [];
  const keep = found.find((f) => entries.some((e) => e.tokenId === f.token.id)) || found.find((f) => f.map.id === active?.id) || found[0];
  const gone = new Set(found.map((f) => f.token.id));
  for (const map of new Set(found.map((f) => f.map))) {
    map.tokens = map.tokens.filter((t) => !gone.has(t.id));
    refreshFog(ctx.state, map);
  }
  for (const e of entries) if (e.tokenId && gone.has(e.tokenId)) e.tokenId = keep.token.id;
  return keep.token;
}

/** Free walkable cell of an interior for someone boarding: the asked cell, else a free seat (the driver's last), else floor. */
function boardingCell(ctx: ActionContext, map: GameMap, wantDriver: boolean, x: unknown, y: unknown): { x: number; y: number } {
  const taken = new Set(map.tokens.map((t) => t.y * map.width + t.x));
  const free = (c: { x: number; y: number }) => !taken.has(c.y * map.width + c.x);
  if (x !== undefined && y !== undefined && x !== null && y !== null) {
    const c = { x: int(x, 0, map.width - 1), y: int(y, 0, map.height - 1) };
    const ch = map.tiles[c.y]?.[c.x];
    if (!free(c) || !ch || !'h.,_'.includes(ch)) ctx.fail('That seat is taken');
    return c;
  }
  const seat = map.interior?.driverSeat;
  const isDriver = (c: { x: number; y: number }) => !!seat && c.x === seat.x && c.y === seat.y;
  const seats = seatCells(map.tiles).filter(free);
  const pick = (wantDriver ? seats.find(isDriver) : null) || seats.find((c) => !isDriver(c)) || seats.find(isDriver);
  if (pick) return pick;
  for (let yy = 0; yy < map.height; yy++) for (let xx = 0; xx < map.width; xx++) {
    const c = { x: xx, y: yy };
    if (map.tiles[yy][xx] === '.' && free(c)) return c;
  }
  ctx.fail('{vehicle} is full', { vehicle: map.name });
}

/** Put somebody inside: the token comes from another vehicle, else off the street, or it is a new one. */
export function boardPerson(ctx: ActionContext, owner: Actor, vehicle: Vehicle, who: Actor, x?: unknown, y?: unknown): { map: GameMap; token: Token } {
  const map = ensureInterior(ctx, owner, vehicle);
  const was = aboardOf(ctx.state, who.id);
  if (was?.map.id === map.id) ctx.fail('{name} is already aboard', { name: who.name });
  const wantDriver = (vehicle.driverId || owner.id) === who.id;
  const cell = boardingCell(ctx, map, wantDriver, x, y);
  // The token: from another vehicle, else off the street (the vehicle's maps and the shown map) — or a new one.
  let token: Token | null = null;
  if (was) {
    was.map.tokens = was.map.tokens.filter((t) => t.id !== was.token.id);
    syncDriverSeat(ctx.state, was.map);
    token = was.token;
  } else token = takeOffStreet(ctx, owner, vehicle, who);
  if (token) putTokenNear(ctx.state, map, token, cell.x, cell.y);
  else token = placeActorToken(ctx.state, map, who, cell.x, cell.y);
  syncDriverSeat(ctx.state, map);
  for (const cv of ctx.state.chase?.vehicles || []) if (cv.outside?.includes(who.id)) cv.outside = cv.outside.filter((id) => id !== who.id);
  return { map, token };
}

/** Leave an interior: the token goes next to the vehicle's token on its map, or nowhere when it is not on a map. */
export function disembark(ctx: ActionContext, map: GameMap, token: Token, owner: Actor, v: Vehicle): GameMap | null {
  map.tokens = map.tokens.filter((t) => t.id !== token.id);
  syncDriverSeat(ctx.state, map);
  const outside = vehicleTokenMap(ctx.state, owner, v);
  if (!outside) return null;
  const size = Math.max(1, outside.token.size || 1);
  putTokenNear(ctx.state, outside.map, token, outside.token.x + size, outside.token.y);
  return outside.map;
}

/** Boot / after a sale: an interior whose vehicle is gone loses its link (the map stays, filed as a former interior). */
function pruneInteriors(state: TableState): void {
  const lang = state.config?.lang;
  for (const map of interiorMaps(state)) {
    const ov = vehicleOfInterior(state, map);
    if (ov && ov.vehicle.interiorMapId === map.id) continue;
    delete map.interior;
    map.folder = tr(lang, 'Former vehicles');
  }
}

function cleanAutosofts(v: unknown): Autosoft[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 12).filter(isObj).map((a) => ({
    id: str(a.id, 60) || uid('soft'),
    kind: AUTOSOFT_KINDS.includes(a.kind) ? a.kind : 'maneuvering',
    rating: int(a.rating, 1, 12, 1),
    ...(str(a.target, 80).trim() ? { target: str(a.target, 80).trim() } : {}),
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Player view
// ---------------------------------------------------------------------------------------------------------------------

/** Each interior map of the view gets the look of its vehicle's upgrades (`interior.fittings`; the view is a copy). */
function addFittings(view: GameView, state: TableState): void {
  for (const map of [...Object.values(view.maps || {}), ...Object.values(view.interiors || {})]) {
    if (!map?.interior) continue;
    const ov = vehicleOfInterior(state, map);
    if (!ov) continue;
    map.interior.fittings = vehicleFittings(ov.vehicle.mods, (ov.owner.weapons || []).filter((w) => w?.vehicleId === ov.vehicle.id));
  }
}

/** What the road shows of each vehicle (views only). */
const onTheRoad = (state: TableState, list: ChaseVehicle[]): ChaseVehicle[] => list.map((cv) => {
  const owner = state.actors?.[cv.actorId];
  const v = vehicleOf(owner, cv.vehicleId);
  return v ? { ...cv, ...(cv.leftBy && !wheelEmpty(state, cv, owner!, v) ? { leftBy: undefined } : {}), shape: vehicleShape(v), ...(isR5(state.chase) ? { pace: speedClass(v), size: sizeModifier(v) } : {}), ...(vehicleDestroyed(v) && !cv.turn?.hold ? { wrecked: true } : {}) } : cv;
});

function filterView(view: GameView, user: SessionUser, state: TableState): void {
  filterRigging(view, user);
  view.interiors = interiorsFor(state, user);
  addFittings(view, state);
  const c = state.chase;
  delete view.chaseRoads;
  if (!c) return;
  const { made: _made, ...open } = c;
  const ahead = c.ahead?.map((r) => (r?.shown ? r : null));
  const shown = (c.vehicles || []).filter((x) => !x.hidden);
  const driven = drivenBy(user, state, shown);
  const secret = (x: ChaseVehicle) => state.actors?.[x.actorId]?.type === 'npc' && !driven[x.id];
  const vehicles = onTheRoad(state, shown).map((x) => (secret(x) ? withoutSecrets(x) : x));
  const ids = new Set(vehicles.map((x) => x.id));
  const mine = new Set((c.approvals || []).filter((a) => vehicles.some((x) => x.id === a.chaseVehicleId && !secret(x))));
  view.chase = { ...open, ...(Object.keys(driven).length ? { driven } : {}), ...(c.approvals ? { approvals: [...mine] } : {}), ...(ahead ? { ahead } : {}), vehicles, pending: (c.pending || []).filter((p) => ids.has(p.chaseVehicleId)), events: (c.events || []).filter((e) => !e.gmOnly) };
}
/** The NPCs' vehicles a user's characters drive: what the driving actions need, without what the GM or the shop wrote on them. */
function drivenBy(user: SessionUser, state: TableState, list: ChaseVehicle[]): Record<string, Vehicle> {
  const out: Record<string, Vehicle> = {};
  for (const cv of list) {
    const owner = state.actors?.[cv.actorId];
    const v = vehicleOf(owner, cv.vehicleId);
    if (owner?.type !== 'npc' || !v?.driverId || !(user.characterIds || []).includes(v.driverId)) continue;
    const bare = <T extends ItemBase & { paid?: number | null }>({ notes: _notes, loot: _loot, paid: _paid, ...x }: T) => x;
    out[cv.id] = { ...bare(v), ...(v.mods ? { mods: v.mods.map(bare) } : {}) } as Vehicle;
  }
  return out;
}
/** What an NPC driver gained this turn is the GM's business; Speed, terrain and Handling show on the road. */
function withoutSecrets(cv: ChaseVehicle): ChaseVehicle {
  const { notice: _notice, turn, sizeTerrain: _size, ...open } = cv;
  const x: ChaseVehicle = open;
  if (turn) {
    const { terrain, handling, speed, hold, smoke } = turn; // the rest: its dice
    x.turn = { ...(terrain ? { terrain } : {}), ...(handling ? { handling } : {}), ...(speed ? { speed } : {}), ...(hold ? { hold } : {}), ...(smoke ? { smoke } : {}) };
  }
  return x;
}
/** Locks and designations are secret: a player sees only those of their own characters (Detect Target Lock tells the rest). */
function filterRigging(view: GameView, user: SessionUser): void {
  const own = new Set(user.characterIds || []);
  const r = view.rigging;
  if (!r) return;
  view.rigging = { locks: (r.locks || []).filter((l) => own.has(l.actorId)), designations: (r.designations || []).filter((d) => own.has(d.riggerId)) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------------------------------------------------

type VehicleRef = { actorId?: unknown; vehicleId?: unknown };
type ControlPayload = VehicleRef & { control?: unknown; driverId?: unknown; ar?: unknown; moving?: unknown };
type DamagePayload = VehicleRef & { damage?: unknown };
type RollPayload = VehicleRef & { test?: unknown; threshold?: unknown; terrain?: unknown; env?: unknown; offRoad?: unknown; modifier?: unknown; explode?: unknown; secret?: unknown; atSpeed?: unknown };
type MountPayload = { actorId?: unknown; weaponId?: unknown; vehicleId?: unknown; mountId?: unknown };
type ConfigurePayload = VehicleRef & { patch?: unknown };
type PlacePayload = VehicleRef & { mapId?: unknown; x?: unknown; y?: unknown };
type RamPayload = VehicleRef & { targetTokenId?: unknown; metersPerTurn?: unknown; running?: unknown; modifier?: unknown; explode?: unknown; mapId?: unknown };
type CrashPayload = VehicleRef & { passengerIds?: unknown };
type InteriorPayload = VehicleRef & { shown?: unknown; cabin?: unknown };
type BoardPayload = VehicleRef & { passengerId?: unknown; x?: unknown; y?: unknown };
type ChaseVehicleIn = VehicleRef & { role?: unknown; range?: unknown; hidden?: unknown; speed?: unknown };
type QuickIn = { driver?: unknown; vehicle?: unknown; count?: unknown; crew?: unknown; skill?: unknown; name?: unknown; role?: unknown; range?: unknown; hidden?: unknown };
type ChaseUpdatePayload = { environment?: unknown; terrain?: unknown; maneuver?: unknown; stunt?: unknown; light?: unknown; visibility?: unknown; wind?: unknown };
type ChaseStartPayload = ChaseUpdatePayload & { vehicles?: unknown; roadId?: unknown; quick?: unknown };
type ChaseSetPayload = { id?: unknown; patch?: unknown };
type ChaseActionPayload = { id?: unknown; action?: unknown; targetId?: unknown; modifier?: unknown; explode?: unknown };
type ChaseResolvePayload = { pendingId?: unknown; modifier?: unknown; explode?: unknown };
type LockPayload = VehicleRef & { targetTokenId?: unknown; modifier?: unknown };
type EwPayload = { actorId?: unknown; action?: unknown; lockId?: unknown; targetTokenId?: unknown; noiseReduction?: unknown; modifier?: unknown; explode?: unknown };
type RepairPayload = VehicleRef & { mechanicId?: unknown; boxes?: unknown; conditions?: unknown; tools?: unknown; partsShort?: unknown; skillId?: unknown };
type SwarmPayload = VehicleRef & { swarm?: unknown };

const envOf = (v: unknown, d: ChaseEnvironment = 'handling'): ChaseEnvironment => (v === 'speed' || v === 'handling' ? v : d);
const rangeOf = (c: ChaseState, v: unknown, d: ChaseRange = 'medium'): ChaseRange => ((isR5(c) && v === 'spotter') || chaseRanges(c).includes(v as ChaseRange) ? (v as ChaseRange) : d);

function newChaseVehicle(ctx: ActionContext, c: ChaseState, x: ChaseVehicleIn): ChaseVehicle {
  const { owner, vehicle } = getVehicle(ctx, x.actorId, x.vehicleId);
  if (c.vehicles.some((cv) => cv.actorId === owner.id && cv.vehicleId === vehicle.id)) ctx.fail('{vehicle} is already in the chase', { vehicle: biName(vehicle) });
  settleDrone(vehicle);
  const role = x.role === 'quarry' ? 'quarry' : 'pursuer';
  // Joining in the middle of a Combat Turn: the driver may have acted already, the turn counts as driven.
  const midTurn = !!ctx.state.combat?.active && !!ctx.state.combat.currentId;
  return {
    id: uid('chv'), actorId: owner.id, vehicleId: vehicle.id, name: vehicle.name, role,
    ...(role === 'pursuer' ? { range: rangeOf(c, x.range) } : {}), ...(isR5(c) ? { speed: x.speed === undefined ? startSpeed(vehicle) : int(x.speed, 0, vehicleStats(vehicle).speed, startSpeed(vehicle)) } : {}), ...(x.hidden ? { hidden: true } : {}), ...(midTurn ? { droveRound: c.round } : {}),
  };
}

/** A new terrain: whoever could not follow a Like a Glove is on equal terms again (Rigger 5.0 p. 176). */
export function setTerrain(c: ChaseState, terrain: number): void {
  if (terrain !== c.terrain) for (const cv of c.vehicles) delete cv.gloved;
  c.terrain = terrain;
}
/** The GM's settings of the road, from a payload: environment, terrain, difficulties, light, visibility. */
function setRoad(c: ChaseState, p: ChaseUpdatePayload): void {
  // Rigger 5.0: Handling is always the limit (p. 174), the environment has no use.
  if (p.environment !== undefined) c.environment = isR5(c) ? 'handling' : envOf(p.environment, c.environment);
  if (p.terrain !== undefined && TERRAIN_VALUES.includes(Number(p.terrain))) setTerrain(c, terrainIn(c, Number(p.terrain)));
  if (p.maneuver !== undefined) c.maneuver = int(p.maneuver, 0, 12, DEFAULT_MANEUVER);
  if (p.stunt !== undefined) c.stunt = int(p.stunt, 0, 12, DEFAULT_STUNT);
  if (p.light !== undefined) c.light = int(p.light, 0, 3);
  if (p.visibility !== undefined) c.visibility = int(p.visibility, 0, 3);
  if (p.wind !== undefined) c.wind = int(p.wind, 0, 3);
}

/** A road from a payload, every value checked. */
const cleanRoad = (p: Loose, id: string, name: string): ChaseRoad => ({
  id, name, environment: envOf(p.environment), terrain: TERRAIN_VALUES.includes(Number(p.terrain)) ? Number(p.terrain) : 0,
  maneuver: int(p.maneuver ?? DEFAULT_MANEUVER, 0, 12, DEFAULT_MANEUVER), stunt: int(p.stunt ?? DEFAULT_STUNT, 0, 12, DEFAULT_STUNT),
  light: int(p.light, 0, 3), visibility: int(p.visibility, 0, 3), wind: int(p.wind, 0, 3),
});
/** A prepared road of the table, else a ready-made one. */
function roadOf(ctx: ActionContext, id: unknown): ChaseRoad {
  const r = [...(ctx.state.chaseRoads || []), ...STARTER_ROADS].find((x) => x.id === str(id, 60));
  if (!r) ctx.fail('Road not found');
  return r;
}
/** This road is the one of the turn from now on. */
function takeRoad(ctx: ActionContext, c: ChaseState, r: ChaseRoad): void {
  setRoad(c, r);
  c.road = { id: r.id, name: r.name };
  note(ctx, tk('The chase takes this road: {road}.'), { road: isStarterRoad(r) ? { t: r.name } : r.name });
}

/** What a request for NPCs with a vehicle asks for, checked before anything is made. */
function quickPlan(ctx: ActionContext, q: QuickIn) {
  const entry = (appCatalog('vehicles').list as Array<{ id?: string; name: string; category?: string; stats?: { drone?: boolean; seats?: number } }>).find((x) => x.id === str(q.vehicle, 80));
  if (!entry) ctx.fail('Vehicle not in the catalogue');
  if (entry.stats?.drone || /^Drones/i.test(entry.category || '')) ctx.fail('Pick a vehicle with a driver, not a drone');
  const count = int(q.count, 1, 10, 1);
  const crew = int(q.crew, 1, Math.max(1, Math.min(MAX_CREW, Number(entry.stats?.seats) || MAX_CREW)), 1);
  if (count * crew > 30) ctx.fail('Too many people at once: 30 at most');
  if (isObj(q.driver) && q.driver.templateId && !ctx.state.bestiary[str(q.driver.templateId, 80)]) ctx.fail('Template not found');
  return { entry, count, crew };
}

/**
 * NPCs created for the chase with a catalogue vehicle each (GM): from a bestiary template or the enemy generator, the same code as
 * their own pages, without a map. The first one of each vehicle owns it and drives; the others sit inside.
 * `skill`: at least this rating in the vehicle's skill for the driver (a generated ganger has none).
 */
function quickVehicles(ctx: ActionContext, c: ChaseState, q: QuickIn): { added: ChaseVehicle[]; crew: ActorId[] } {
  const { entry, count, crew } = quickPlan(ctx, q);
  const n = count * crew;
  const hidden = !!q.hidden;
  const d = isObj(q.driver) ? q.driver : {};
  const spawn = { mapId: null, count: n, hidden, addToCombat: false };
  const made = (d.templateId
    ? combat.actions!['bestiary/spawn'].handler(ctx, { ...spawn, templateId: str(d.templateId, 80), name: str(q.name, 120) })
    : chargen.actions!['npcgen/create'].handler(ctx, { archetype: d.archetype, tier: d.tier, seed: d.seed, name: str(q.name, 120), grunt: false, saveToBestiary: false, spawn })) as { actorIds: ActorId[] };
  const ids = made.actorIds;
  const added: ChaseVehicle[] = [];
  for (let i = 0; i < count; i++) {
    const [driverId, ...others] = ids.slice(i * crew, (i + 1) * crew);
    const driver = ctx.state.actors[driverId];
    let vehicle: Vehicle | null = null;
    for (const { list, item } of catalogLootItems(ctx, { ref: entry.id })) {
      if (list === 'vehicles') vehicle = item as Vehicle;
      ((driver as Loose)[list] ||= []).push(item);
    }
    completeItemNames(driver);
    if (!vehicle) ctx.fail('Vehicle not in the catalogue');
    // Several of the same model: numbered, in both languages.
    const base = vehicle.name;
    const same = c.vehicles.filter((x) => x.name === base || (x.name.startsWith(`${base} `) && /^\d+$/.test(x.name.slice(base.length + 1)))).length;
    if (count > 1 || same) for (const k of ['name', 'nameEn', 'nameFr'] as const) if ((vehicle as Loose)[k]) (vehicle as Loose)[k] += ` ${same + 1}`;
    const skillId = vehicleSkillId(vehicle);
    const rating = int(q.skill, 0, 12);
    const have = driver.skills.find((s) => s.id === skillId);
    if (have) have.rating = Math.max(Number(have.rating) || 0, rating);
    else if (rating) driver.skills.push({ id: skillId, name: SKILL_BY_ID[skillId]?.fr || skillId, attr: SKILL_BY_ID[skillId]?.attr || 'REA', rating });
    const cv = newChaseVehicle(ctx, c, { actorId: driver.id, vehicleId: vehicle.id, role: q.role, range: q.range, hidden });
    c.vehicles.push(cv);
    added.push(cv);
    if (others.length) {
      const map = ensureInterior(ctx, driver, vehicle);
      for (const id of [driverId, ...others]) {
        const cell = boardingCell(ctx, map, id === driverId, undefined, undefined);
        placeActorToken(ctx.state, map, ctx.state.actors[id], cell.x, cell.y);
      }
      syncDriverSeat(ctx.state, map);
    }
  }
  c.made = [...(c.made || []), ...ids];
  return { added, crew: ids };
}

/** The GM shows a vehicle: the NPCs made for the chase that ride in it show too, and join the running fight. */
function revealCrew(ctx: ActionContext, c: ChaseState, cv: ChaseVehicle): void {
  const { owner, vehicle } = getVehicle(ctx, cv.actorId, cv.vehicleId);
  const map = interiorMapOf(ctx.state, owner, vehicle);
  const ids = [...new Set([owner.id, ...(map?.tokens || []).map((x) => x.actorId || '')])].filter((id) => c.made?.includes(id) && ctx.state.actors[id]);
  for (const id of ids) ctx.state.actors[id].hidden = false;
  for (const tok of map?.tokens || []) if (tok.actorId && ids.includes(tok.actorId)) tok.hidden = false;
  if (ctx.state.combat?.active) addEntries(ctx, ctx.state.combat, { actorIds: controlOf(vehicle) === 'auto' ? ids.filter((id) => id !== owner.id) : ids });
}

/** Delete the NPCs made for the chase, and the inside of their vehicles unless a runner is still in it. → how many */
function deleteMade(ctx: ActionContext, c: ChaseState): number {
  const ids = (c.made || []).filter((id) => ctx.state.actors[id]?.type === 'npc');
  for (const map of interiorMaps(ctx.state)) {
    if (ids.includes(map.interior?.actorId || '') && map.tokens.every((x) => x.actorId && ids.includes(x.actorId))) delete ctx.state.maps[map.id];
  }
  for (const id of ids) removeActor(ctx.state, id);
  pruneInteriors(ctx.state);
  return ids.length;
}

// ---------------------------------------------------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------------------------------------------------

const mod: ServerModule = {
  name: 'vehicles',

  init(state: TableState) {
    chaseOf(state);
    riggingOf(state);
    for (const a of Object.values(state.actors || {})) {
      for (const v of a?.vehicles || []) {
        if (!v) continue;
        settleDrone(v);
        for (const m of v.mods || []) if (m?.effects && m.catalogId) settleModStats(m, vehicleModItem(m.catalogId));
      }
    }
    pruneInteriors(state);
  },

  actions: {
    // Control mode and who is at the controls. { actorId, vehicleId, control?: 'manual'|'remote'|'rigged'|'auto', driverId?: actorId|null, ar?: bool }
    // Owner's player, driver's player, or GM. Jumping in needs a control rig and a rigger interface (SR5 p. 266); autopilot a Pilot rating.
    'vehicle/control': {
      role: 'any',
      handler(ctx: ActionContext, p: ControlPayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        settleDrone(vehicle);
        if (p.driverId !== undefined) {
          const id = p.driverId ? str(p.driverId, 60) : null;
          if (id && !ctx.state.actors[id]) ctx.fail('Character not found');
          // A player puts their own runners at the controls (the GM anyone).
          if (id && !ctx.isGM && !ctx.owns(id) && id !== owner.id) ctx.fail('That is not your character');
          vehicle.driverId = id && id !== owner.id ? id : null;
          if (!vehicle.driverId) delete vehicle.driverId;
        }
        if (p.ar !== undefined) vehicle.ar = !!p.ar || undefined;
        // Moving or parked (people aboard: +3 on defense when it moves, SR5 p. 189).
        if (p.moving !== undefined) {
          if (p.moving) vehicle.moving = true;
          else delete vehicle.moving;
        }
        if (p.control !== undefined) {
          const control = VEHICLE_CONTROLS.includes(p.control as VehicleControl) ? (p.control as VehicleControl) : 'manual';
          const driver = ctx.state.actors[vehicle.driverId || ''] || owner;
          if (control === 'rigged' && !ctx.isGM) {
            if (!controlRigRating(driver)) ctx.fail('{name} has no control rig', { name: driver.name });
            if (!hasRiggerInterface(vehicle)) ctx.fail('{vehicle} has no rigger interface', { vehicle: biName(vehicle) });
          }
          if (control === 'auto' && !vehicleStats(vehicle).pilot && !ctx.isGM) ctx.fail('{vehicle} has no Pilot program', { vehicle: biName(vehicle) });
          if (control === 'remote' && vehicle.breakdowns?.antenna && !ctx.isGM) ctx.fail('{vehicle} has lost its antenna: no wireless link', { vehicle: biName(vehicle) });
          // Jumping in is a Complex Action (SR5 p. 167).
          if (control === 'rigged' && controlOf(vehicle) !== 'rigged') {
            recordAction(ctx, { actorId: driver.id }, { type: 'complex', label: { t: tk('Jump in — {vehicle}'), params: { vehicle: biName(vehicle) } }, actionId: 'jump-in', auto: true });
          }
          vehicle.control = control;
          if (control === 'manual') delete vehicle.control;
          syncDroneEntry(ctx, owner, vehicle);
          const hidden = owner.type === 'npc' && !!owner.hidden;
          ctx.log({
            kind: 'combat', userId: ctx.user.id, author: vehicle.name, ...(hidden ? { gmOnly: true } : {}),
            i18n: control === 'auto'
              ? { key: tk('{vehicle} switches to autopilot.'), params: { vehicle: biName(vehicle) } }
              : { key: tk('{driver} takes {vehicle}: {mode}.'), params: { driver: driver.name, vehicle: biName(vehicle), mode: { t: { manual: 'Manual', remote: 'Remote control', rigged: 'Jumped in', auto: 'Autopilot' }[control] } } },
          });
        }
        return { control: controlOf(vehicle), driverId: vehicle.driverId || null };
      },
    },

    // Boxes of damage, set by hand (owner's player or GM). { actorId, vehicleId, damage }
    'vehicle/damage': {
      role: 'any',
      handler(ctx: ActionContext, p: DamagePayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!ctx.isGM && !ctx.owns(owner.id)) ctx.fail('That is not your vehicle');
        settleDrone(vehicle);
        const max = vehicleMonitor(vehicle);
        const was = vehicleDestroyed(vehicle);
        const next = int(p.damage, 0, max);
        if (next > (Number(vehicle.damage) || 0) && ctx.isGM) {
          damageVehicle(ctx, owner, vehicle, next - (Number(vehicle.damage) || 0));
          return { damage: vehicle.damage, max };
        }
        vehicle.damage = next;
        if (!next) delete vehicle.damage;
        const now = vehicleDestroyed(vehicle);
        if (now !== was) {
          for (const m of Object.values<GameMap>(ctx.state.maps || {})) {
            for (const t of m?.tokens || []) {
              if (t.actorId !== owner.id || t.vehicleId !== vehicle.id) continue;
              const kept = (t.status || []).filter((s) => s !== 'détruit');
              t.status = now ? [...kept, 'détruit'] : kept;
            }
          }
          for (const e of ctx.state.combat?.entries || []) if (e.kind === 'drone' && e.vehicleId === vehicle.id) e.down = now;
        }
        return { damage: vehicle.damage || 0, max };
      },
    },

    // A test of the vehicle: { actorId, vehicleId, test: 'control'|'perception'|'stealth'|'pilot', threshold?, terrain?, env?, offRoad?, modifier?, explode?, secret? }
    'vehicle/roll': {
      role: 'any',
      handler(ctx: ActionContext, p: RollPayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        if (vehicleDestroyed(vehicle)) ctx.fail('{vehicle} is destroyed', { vehicle: biName(vehicle) });
        settleDrone(vehicle);
        const test: VehicleTestKind = (['control', 'perception', 'stealth', 'pilot'] as const).find((x) => x === p.test) || 'control';
        if (test === 'control' && vehicleDisabled(vehicle)) ctx.fail('{vehicle} is disabled', { vehicle: biName(vehicle) });
        const driver = driverOf(ctx.state, owner, vehicle);
        const c = controllerInfo(ctx.state, driver);
        const chase = ctx.state.chase?.active ? ctx.state.chase : null;
        const cv = chaseVehicleOf(ctx.state, owner.id, vehicle.id);
        // In a chase the GM sets the difficulty, the terrain and the environment, not the driver (SR5 p. 201-204).
        const ruled = !!chase && !!cv && test === 'control' && !ctx.isGM;
        const plan = vehicleTestPlan(effectiveVehicle(ctx.state, owner, vehicle), test, c, driver, {
          env: ruled ? chase.environment : envOf(p.env, chase?.environment || 'handling'), offRoad: !!p.offRoad,
          threshold: ruled ? chaseThreshold(chase, 'catchUp') : p.threshold === undefined || p.threshold === null || p.threshold === '' ? null : int(p.threshold, 0, 12),
          terrain: ruled ? chase.terrain : TERRAIN_VALUES.includes(Number(p.terrain)) ? Number(p.terrain) : 0,
        });
        const labels: Record<VehicleTestKind, string> = { control: tk('Vehicle Test'), perception: tk('Sensor Test'), stealth: tk('Vehicle stealth'), pilot: tk('Pilot program') };
        const roll = rollPlan(ctx, owner, vehicle, plan, {
          label: labels[test], info: { vehicleId: vehicle.id, name: vehicle.name, test }, modifier: p.modifier, explode: p.explode, secret: p.secret,
          extra: chaseLines(ctx.state, owner, vehicle).filter((l) => test === 'control' || l.label === 'uncontrolled'),
          quality: test === 'control' ? { atSpeed: !!p.atSpeed || !!chaseVehicleOf(ctx.state, owner.id, vehicle.id) } : undefined,
        });
        if (test === 'control') drive(ctx, owner, vehicle, { t: tk('Vehicle Test — {vehicle}'), params: { vehicle: biName(vehicle) } });
        // Regaining control of an uncontrolled vehicle in a chase.
        if (cv?.uncontrolled && test === 'control' && roll.vehicle?.success !== false && roll.hits > 0) {
          regainControl(cv);
          note(ctx, tk('{vehicle} is back under control.'), { vehicle: biName(vehicle) }, !!cv.hidden);
        }
        if (test === 'control') checkGlitch(ctx, cv, vehicle, roll);
        const { entry, ...out } = roll;
        return out;
      },
    },

    // Mount a weapon of the sheet on a mount of one of its vehicles (mountId; without it the first free mount that fits), or
    // take it off (vehicleId null). Owner's player or GM; the GM can also put a weapon on a vehicle without a mount.
    'vehicle/mount': {
      role: 'any',
      handler(ctx: ActionContext, p: MountPayload = {}) {
        const owner = ctx.state.actors[str(p.actorId, 60)];
        if (!owner) ctx.fail('Character not found');
        if (!ctx.isGM && !ctx.owns(owner.id)) ctx.fail('That is not your character');
        const w = (owner.weapons || []).find((x) => x?.id === str(p.weaponId, 60));
        if (!w) ctx.fail('Weapon not found');
        if (w.factory) ctx.fail('{weapon} is part of {vehicle}', { weapon: biName(w), vehicle: biName(vehicleOf(owner, w.vehicleId)) || '?' });
        if (p.vehicleId) {
          const v = vehicleOf(owner, p.vehicleId);
          if (!v) ctx.fail('Vehicle not found');
          let mount: VehicleMod | null = null;
          if (p.mountId) {
            mount = vehicleMounts(v).find((m) => m.id === str(p.mountId, 60)) || null;
            if (!mount) ctx.fail('Weapon mount not found');
            const on = weaponOnMount(owner.weapons, mount.id);
            if (on && on.id !== w.id) ctx.fail('{weapon} is already on that mount', { weapon: on.name });
            const why = mountMisfit(mount, w);
            if (why) ctx.fail(why, { weapon: mount.mount!.only || w.name });
          } else {
            mount = freeMountsFor(v, owner.weapons, w)[0] || null;
            // Without a mount: the GM's call (a homebrew vehicle, an NPC's truck).
            if (!mount && (!ctx.isGM || w.kind === 'melee')) {
              if (w.kind === 'melee') ctx.fail('Only a ranged weapon can be mounted');
              ctx.fail(vehicleMounts(v).length ? '{vehicle} has no free weapon mount for {weapon}' : '{vehicle} has no weapon mount', { vehicle: biName(v), weapon: biName(w) });
            }
          }
          w.vehicleId = v.id;
          if (mount) w.mountId = mount.id;
          else delete w.mountId;
        } else {
          delete w.vehicleId;
          delete w.mountId;
        }
        return { vehicleId: w.vehicleId || null, mountId: w.mountId || null };
      },
    },

    // GM: what the model is sold with (SR5 pp. 464-466: its mounts, the Duelist's swords and autosoft), on a vehicle that
    // was on the sheet before the app had mounts. Adds only what is missing. { actorId, vehicleId } → { added }
    'vehicle/factoryMounts': {
      role: 'gm',
      handler(ctx: ActionContext, p: { actorId?: unknown; vehicleId?: unknown } = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        const added = addFactoryMounts(owner, vehicle, catalogVehicle(vehicle), ctx.uid, catalogWeapon);
        if (!added) ctx.fail('{vehicle} has no factory mount missing', { vehicle: biName(vehicle) });
        return { added };
      },
    },

    // Paint of the 3D model, seen by everyone who sees the vehicle (owner's player or GM). { actorId, vehicleId, paint: '#rrggbb' | null }
    'vehicle/paint': {
      role: 'any',
      handler(ctx: ActionContext, p: { actorId?: unknown; vehicleId?: unknown; paint?: unknown } = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!ctx.isGM && !ctx.owns(owner.id)) ctx.fail('That is not your vehicle');
        if (p.paint === null || p.paint === '') delete vehicle.paint;
        else if (typeof p.paint === 'string' && /^#[0-9a-f]{6}$/i.test(p.paint)) vehicle.paint = p.paint.toLowerCase();
        else ctx.fail('Invalid color (format #rrggbb)');
        return { paint: vehicle.paint || null };
      },
    },

    // Where a weapon mount sits on the 3D model: a place of the vehicle pack, null = the first free one (owner's player or GM).
    // Only the look changes. { actorId, vehicleId, mountId, place: string | null }
    'vehicle/mountPlace': {
      role: 'any',
      handler(ctx: ActionContext, p: { actorId?: unknown; vehicleId?: unknown; mountId?: unknown; place?: unknown } = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!ctx.isGM && !ctx.owns(owner.id)) ctx.fail('That is not your vehicle');
        const m = vehicleMounts(vehicle).find((x) => x.id === str(p.mountId, 60));
        if (!m) ctx.fail('Weapon mount not found');
        if (p.place === null || p.place === '') delete m.place;
        else {
          const places = placesOf(ctx.table, vehicle);
          if (!places) ctx.fail('No 3D pack has places for the weapon mounts of {vehicle}', { vehicle: biName(vehicle) });
          const to = placeChoices(vehicle.mods || [], places, m.id).find((x) => x.place.id === p.place);
          if (!to?.part) ctx.fail('This weapon mount cannot go there');
          m.place = to.place.id;
        }
        return { place: m.place || null };
      },
    },

    // GM: drone flag, vehicle skill, rigger interface, autosofts. { actorId, vehicleId, patch: { drone?, skill?, riggerInterface?, autosofts? } }
    'vehicle/configure': {
      handler(ctx: ActionContext, p: ConfigurePayload = {}) {
        const { vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!isObj(p.patch)) ctx.fail('Invalid change');
        const x = p.patch;
        if (x.drone !== undefined) vehicle.drone = !!x.drone;
        // Manual operation of one mount: { mountId, manual }.
        if (isObj(x.mount)) {
          const m = vehicleMounts(vehicle).find((y) => y.id === str(x.mount.id, 60));
          if (!m) ctx.fail('Weapon mount not found');
          // (An option of the core mounts; on a Rigger 5.0 one it is chosen with the mount, and takes slots.)
          if (MOUNTS[m.mount!.size].family !== 'core') ctx.fail('This mount was built that way: change it in the shop’s Garage');
          m.mount = { ...m.mount!, manual: !!x.mount.manual };
          if (!m.mount.manual) delete m.mount.manual;
        }
        if (x.skill !== undefined) {
          if (x.skill && (VEHICLE_SKILLS as readonly string[]).includes(x.skill)) vehicle.skill = x.skill;
          else delete vehicle.skill;
        }
        if (x.riggerInterface !== undefined) vehicle.riggerInterface = !!x.riggerInterface || undefined;
        if (x.autosofts !== undefined) vehicle.autosofts = cleanAutosofts(x.autosofts);
        return { ok: true };
      },
    },

    // Put a vehicle token on the map, next to its owner's token (players: their own vehicle on the shown map). { actorId, vehicleId, mapId?, x?, y? }
    'vehicle/place': {
      role: 'any',
      handler(ctx: ActionContext, p: PlacePayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        const mapId = ctx.isGM && p.mapId ? str(p.mapId, 60) : ctx.state.scene?.activeMapId;
        const map = mapId ? ctx.state.maps?.[mapId] : null;
        if (!map) ctx.fail('Map not found');
        if (map.tokens.some((t) => t.actorId === owner.id && t.vehicleId === vehicle.id)) ctx.fail('{vehicle} is already on the map', { vehicle: biName(vehicle) });
        settleDrone(vehicle);
        const near = map.tokens.find((t) => t.actorId === (vehicle.driverId || owner.id) && !t.vehicleId) || map.tokens.find((t) => t.actorId === owner.id && !t.vehicleId);
        if (!near && !ctx.isGM) ctx.fail('Your character must be on the map');
        const x = ctx.isGM && p.x !== undefined ? int(p.x, 0, map.width - 1) : near ? near.x : Math.floor(map.width / 2);
        const y = ctx.isGM && p.y !== undefined ? int(p.y, 0, map.height - 1) : near ? near.y : Math.floor(map.height / 2);
        // Size on the grid: drones 1 cell, other vehicles 2 (big ones 3).
        const body = vehicleStats(vehicle).body;
        const size = isDrone(vehicle) ? 1 : body >= 16 ? 3 : 2;
        const tok = placeActorToken(ctx.state, map, owner, x, y, {
          vehicleId: vehicle.id, name: vehicle.name, size, ...(vehicle.img ? { img: vehicle.img } : {}), ...(near ? { disposition: near.disposition, hidden: near.hidden } : {}),
          ...(vehicleDestroyed(vehicle) ? { status: ['détruit'] } : {}),
        });
        if (ctx.state.combat?.active && ctx.state.combat.mapId === map.id) syncDroneEntry(ctx, owner, vehicle);
        return { tokenId: tok.id };
      },
    },

    // Take a vehicle token off a map. { actorId, vehicleId, mapId? }
    'vehicle/unplace': {
      role: 'any',
      handler(ctx: ActionContext, p: PlacePayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        const mapId = ctx.isGM && p.mapId ? str(p.mapId, 60) : ctx.state.scene?.activeMapId;
        const map = mapId ? ctx.state.maps?.[mapId] : null;
        if (!map) ctx.fail('Map not found');
        const before = map.tokens.length;
        const gone = new Set(map.tokens.filter((t) => t.actorId === owner.id && t.vehicleId === vehicle.id).map((t) => t.id));
        map.tokens = map.tokens.filter((t) => !gone.has(t.id));
        if (map.tokens.length === before) ctx.fail('Token not found');
        for (const e of ctx.state.combat?.entries || []) if (e.tokenId && gone.has(e.tokenId)) e.out = true;
        refreshFog(ctx.state, map);
        return { removed: before - map.tokens.length };
      },
    },

    // Ram a token with a vehicle (SR5 p. 203): Vehicle skill + REA [Handling] (−3 at running rate) vs the target's defense;
    // DV from the Ramming Damage Table (Body, m / turn), AP −6 against characters. { actorId, vehicleId, targetTokenId, metersPerTurn, running?, modifier?, explode? }
    'vehicle/ram': {
      role: 'any',
      handler(ctx: ActionContext, p: RamPayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        if (vehicleDestroyed(vehicle)) ctx.fail('{vehicle} is destroyed', { vehicle: biName(vehicle) });
        if (vehicleDisabled(vehicle)) ctx.fail('{vehicle} is disabled', { vehicle: biName(vehicle) });
        const mapId = ctx.isGM && p.mapId ? str(p.mapId, 60) : ctx.state.scene?.activeMapId;
        const map = mapId ? ctx.state.maps?.[mapId] || null : null;
        const tok = (map?.tokens || []).find((t) => t.id === str(p.targetTokenId, 60));
        if (!tok || (!ctx.isGM && tok.hidden) || !tok.actorId) ctx.fail('Target not found on the map');
        const target = ctx.state.actors[tok.actorId];
        if (!target) ctx.fail('Target not found on the map');
        const targetVehicle = tok.vehicleId ? vehicleOf(target, tok.vehicleId) : null;
        if (targetVehicle && targetVehicle.id === vehicle.id) ctx.fail('You can\'t target yourself');
        const st = vehicleStats(vehicle);
        const [walk, run] = movementRate(st.speed);
        const meters = int(p.metersPerTurn, 1, Math.max(1, run), Math.max(1, walk));
        const running = !!p.running || meters > walk;
        const driver = driverOf(ctx.state, owner, vehicle);
        const c = controllerInfo(ctx.state, driver);
        const plan = vehicleTestPlan(effectiveVehicle(ctx.state, owner, vehicle), 'control', c, driver, {});
        const roll = rollPlan(ctx, owner, vehicle, plan, {
          quality: { atSpeed: true },
          label: tk('Ram'), info: { vehicleId: vehicle.id, name: vehicle.name, test: 'ram' }, modifier: p.modifier, explode: p.explode,
          extra: [...(running ? [{ label: 'running rate', value: -3 }] : []), ...chaseLines(ctx.state, owner, vehicle)],
        });
        drive(ctx, owner, vehicle, { t: tk('Ram — {vehicle}'), params: { vehicle: biName(vehicle) } });
        checkGlitch(ctx, chaseVehicleOf(ctx.state, owner.id, vehicle.id), vehicle, roll);
        const dv = ramDamage(st.body, meters, hasRamPlate(vehicle));
        const gmOnly = (owner.type === 'npc' && !!owner.hidden) || (target.type === 'npc' && !!target.hidden) || !!roll.secret;
        const atk = pushAttack(ctx, {
          mapId: map?.id || null, kind: 'melee', attackerId: owner.id, attackerName: vehicle.name, attackLogId: roll.logId, targetId: target.id, targetTokenId: tok.id,
          targetName: targetVehicle?.name || target.name, weaponName: { fr: `Éperonnage (${vehicle.name})`, en: `Ram (${vehicle.name})` }, hits: roll.hits,
          dv, type: 'P', ap: targetVehicle ? 0 : -6, ram: { vehicleId: vehicle.id, name: vehicle.name, metersPerTurn: meters, self: Math.ceil(ramDamage(st.body, meters) / 2) },
          ...(targetVehicle ? { vehicle: { vehicleId: targetVehicle.id, name: targetVehicle.name } } : {}),
          status: roll.hits > 0 ? 'defense' : 'missed', ...(roll.hits > 0 ? {} : { resolvedTs: ctx.now }), ...(gmOnly ? { gmOnly: true } : {}),
        });
        if (atk.status === 'missed') logAttack(ctx, tk('{attacker} misses {target}.'), { attacker: atk.attackerName, target: atk.targetName }, gmOnly);
        if (roll.entry.roll) roll.entry.roll.attackId = atk.id;
        const { entry, ...out } = roll;
        return { ...out, attackId: atk.id, dv };
      },
    },

    // The vehicle's interior map, made the first time (GM, its owner's / driver's player, any player for a runner's vehicle).
    // GM: `shown` lets the players see inside an NPC's vehicle; `cabin` makes it again with (true) or without (false) the real
    // cabin of its 3D pack. { actorId, vehicleId, shown?, cabin? } → { mapId }
    'vehicle/interior': {
      role: 'any',
      handler(ctx: ActionContext, p: InteriorPayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        const existing = interiorMapOf(ctx.state, owner, vehicle);
        if (!ctx.isGM && !mayControl(ctx, owner, vehicle) && !(existing ? interiorShownTo(ctx.state, existing, ctx.user) : owner.type === 'pc')) ctx.fail('That is not your vehicle');
        const map = ensureInterior(ctx, owner, vehicle);
        if (p.shown !== undefined && ctx.isGM && map.interior) map.interior.shown = !!p.shown;
        if (typeof p.cabin === 'boolean' && ctx.isGM && p.cabin !== !!map.interior?.cabin) remakeInterior(ctx, map, vehicle, p.cabin);
        return { mapId: map.id };
      },
    },

    // Get in (SR5 p. 205: aboard = in its interior). { actorId, vehicleId (the vehicle), passengerId (who), x?, y? (a seat) }
    // Players: their own runners, into a vehicle they may see inside. The token moves from the street (the vehicle's map, else
    // the shown map) onto the interior, keeping its id (initiative). The driver's seat puts its sitter at the controls.
    'vehicle/board': {
      role: 'any',
      handler(ctx: ActionContext, p: BoardPayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        const who = ctx.state.actors[str(p.passengerId, 60)];
        if (!who) ctx.fail('Character not found');
        if (!ctx.isGM && !ctx.owns(who.id)) ctx.fail('That is not your character');
        const existing = interiorMapOf(ctx.state, owner, vehicle);
        if (!ctx.isGM && !mayControl(ctx, owner, vehicle) && !(existing ? interiorShownTo(ctx.state, existing, ctx.user) : owner.type === 'pc')) ctx.fail('You can\'t board {vehicle}', { vehicle: biName(vehicle) });
        if (vehicleDestroyed(vehicle) && !ctx.isGM) ctx.fail('{vehicle} is destroyed', { vehicle: biName(vehicle) });
        const { map, token } = boardPerson(ctx, owner, vehicle, who, p.x, p.y);
        const hidden = (who.type === 'npc' && !!who.hidden) || (owner.type === 'npc' && !!owner.hidden);
        ctx.log({ kind: 'combat', userId: ctx.user.id, author: who.name, ...(hidden ? { gmOnly: true } : {}), i18n: { key: tk('{name} gets into {vehicle}.'), params: { name: who.name, vehicle: biName(vehicle) } } });
        return { mapId: map.id, tokenId: token.id, driverId: vehicle.driverId || owner.id };
      },
    },

    // Get out: { passengerId }. The token goes next to the vehicle's token (no token when the vehicle is not on a map).
    'vehicle/leave': {
      role: 'any',
      handler(ctx: ActionContext, p: BoardPayload = {}) {
        const who = ctx.state.actors[str(p.passengerId, 60)];
        if (!who) ctx.fail('Character not found');
        if (!ctx.isGM && !ctx.owns(who.id)) ctx.fail('That is not your character');
        const ab = aboardOf(ctx.state, who.id);
        if (!ab) ctx.fail('{name} is not aboard a vehicle', { name: who.name });
        const street = disembark(ctx, ab.map, ab.token, ab.owner, ab.vehicle);
        const hidden = (who.type === 'npc' && !!who.hidden) || (ab.owner.type === 'npc' && !!ab.owner.hidden);
        ctx.log({ kind: 'combat', userId: ctx.user.id, author: who.name, ...(hidden ? { gmOnly: true } : {}), i18n: { key: tk('{name} gets out of {vehicle}.'), params: { name: who.name, vehicle: ab.vehicle.name } } });
        return { mapId: street?.id || null, tokenId: street ? ab.token.id : null };
      },
    },

    // GM: a vehicle crashes (SR5 p. 201-202): it resists its Body (AP −6), so do the passengers chosen (Stun when the Body is
    // below their armor). { actorId, vehicleId, passengerIds? }
    'vehicle/crash': {
      handler(ctx: ActionContext, p: CrashPayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        const cv = chaseVehicleOf(ctx.state, owner.id, vehicle.id);
        const ids = Array.isArray(p.passengerIds) ? [...new Set(p.passengerIds.slice(0, 20).map((x) => str(x, 60)))].filter((id) => ctx.state.actors[id]) : [];
        const n = crash(ctx, ctx.state.chase?.active ? ctx.state.chase : null, cv, owner, vehicle, ids);
        return { passengers: n };
      },
    },

    // ---------------------------------------------------------------------------------------------------------------
    // Sensors, electronic warfare, repair, swarms, breakdowns (SR5 p. 184; Rigger 5.0 p. 29-31; Run & Gun p. 115)
    // ---------------------------------------------------------------------------------------------------------------

    // Lock a token with the vehicle's sensors (Simple Action, SR5 p. 184): Sensor Test vs the target's sensor defense;
    // the net hits become the lock (a defense penalty against this vehicle's weapons). { actorId, vehicleId, targetTokenId, modifier? }
    'vehicle/lock': {
      role: 'any',
      handler(ctx: ActionContext, p: LockPayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        if (vehicleDestroyed(vehicle)) ctx.fail('{vehicle} is destroyed', { vehicle: biName(vehicle) });
        const map = ctx.state.scene?.activeMapId ? ctx.state.maps?.[ctx.state.scene.activeMapId] : null;
        const tok = targetTokenFor(ctx.state, map, str(p.targetTokenId, 60), ctx.isGM);
        if (!tok?.actorId) ctx.fail('Target not found');
        if (tok.actorId === owner.id && tok.vehicleId === vehicle.id) ctx.fail('You can\'t target yourself');
        const target = ctx.state.actors[tok.actorId];
        const tv = tok.vehicleId ? vehicleOf(target, tok.vehicleId) : null;
        const driver = driverOf(ctx.state, owner, vehicle);
        const eff = effectiveVehicle(ctx.state, owner, vehicle);
        const plan = vehicleTestPlan(eff, 'perception', controllerInfo(ctx.state, driver), driver, {});
        // Signature of what is detected (SR5 p. 184) and Subtle Pilot of its driver (Rigger 5.0 p. 33).
        const tDriver = tv ? driverOf(ctx.state, target, tv) : null;
        const extra: PlanLine[] = [{ label: tk('signature'), value: signatureMod(tv ? { vehicle: tv } : null) }];
        const subtle = tv ? subtlePilotPenalty(tDriver, tv) : 0;
        if (subtle) extra.push({ label: tk('Subtle Pilot'), value: subtle });
        const roll = rollPlan(ctx, owner, vehicle, plan, { label: tk('Target lock'), info: { vehicleId: vehicle.id, name: vehicle.name, test: 'lock' }, modifier: p.modifier, extra });
        // Sensor defense (SR5 p. 184): Sneaking + AGI [Physical], a driven vehicle Sneaking (max its vehicle skill) + REA
        // [Handling], a drone Pilot + Evasion [Handling].
        let defPlan: VehicleTestPlan;
        if (tv) {
          const auto = controlOf(tv) === 'auto' || !tDriver;
          defPlan = auto
            ? { ...vehicleTestPlan(tv, 'stealth', NO_CONTROLLER, null, {}), roller: { kind: 'pilot', pool: vehicleStats(tv).pilot + autosoftRating(tv, 'evasion'), lines: [{ label: tk('Pilot'), value: vehicleStats(tv).pilot }, { label: tk('Evasion'), value: autosoftRating(tv, 'evasion') }] } }
            : vehicleTestPlan(tv, 'stealth', controllerInfo(ctx.state, tDriver), tDriver, {});
        } else {
          defPlan = { roller: { kind: 'driver', skillId: 'sneaking', attr: 'AGI' }, bonus: [], limit: derive(target).limits.physical, limitLabel: 'physical', limitLines: [], threshold: null, thresholdLines: [] };
        }
        const opp = tv
          ? rollOpposed(ctx, target, tv, defPlan, tk('Sensor defense'), { vehicleId: tv.id, name: tv.name, test: 'sensorDefense' })
          : performRoll(ctx, { label: tk('Sensor defense') }, {
            basePool: plainPool(target, defPlan.roller), author: target.name, limitAdjust: { replace: defPlan.limit, label: 'physical' }, logExtra: { actorId: target.id },
            ...(target.type === 'npc' && target.hidden ? {} : {}),
          });
        const net = roll.hits - opp.hits;
        const info = { vehicleId: vehicle.id, name: vehicle.name, test: 'lock', opposed: opp.hits, net, success: net > 0 };
        if (roll.entry.roll) roll.entry.roll.vehicle = info;
        spendSimple(ctx, owner, vehicle, { t: tk('Target lock — {vehicle}'), params: { vehicle: biName(vehicle) } });
        const rig = riggingOf(ctx.state);
        rig.locks = rig.locks.filter((l) => !(l.actorId === owner.id && l.vehicleId === vehicle.id));
        const hidden = (owner.type === 'npc' && !!owner.hidden);
        if (net > 0) {
          rig.locks.push({ id: uid('lock'), actorId: owner.id, vehicleId: vehicle.id, vehicleName: vehicle.name, targetTokenId: tok.id, targetName: tv?.name || tok.name || target.name, net, ts: ctx.now });
          ctx.log({ kind: 'combat', userId: ctx.user.id, author: vehicle.name, ...(hidden ? { gmOnly: true } : {}), i18n: { key: tk('{vehicle} locks on {target} ({n} net hit(s)).'), params: { vehicle: biName(vehicle), target: tv?.name || tok.name, n: net } } });
        } else ctx.log({ kind: 'combat', userId: ctx.user.id, author: vehicle.name, ...(hidden ? { gmOnly: true } : {}), i18n: { key: tk('{vehicle} fails to lock on {target}.'), params: { vehicle: biName(vehicle), target: tv?.name || tok.name } } });
        const { entry, ...out } = roll;
        return { ...out, vehicle: info };
      },
    },
    // Drop a lock (its vehicle's controller or the GM). { lockId }
    'vehicle/unlock': {
      role: 'any',
      handler(ctx: ActionContext, p: { lockId?: unknown } = {}) {
        const rig = riggingOf(ctx.state);
        const l = rig.locks.find((x) => x.id === str(p.lockId, 60));
        if (!l) ctx.fail('Nothing to resolve');
        const { owner, vehicle } = getVehicle(ctx, l.actorId, l.vehicleId);
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        rig.locks = rig.locks.filter((x) => x.id !== l.id);
        return {};
      },
    },

    // Electronic warfare (Rigger 5.0 p. 30, Matrix actions): { actorId (the rigger), action, lockId?, targetTokenId?, noiseReduction?, modifier?, explode? }
    // Pool: the action's skill + attribute [Data Processing] + the RCC's Noise Reduction (at most its Device Rating).
    'vehicle/ew': {
      role: 'any',
      handler(ctx: ActionContext, p: EwPayload = {}) {
        const rigger = ctx.state.actors[str(p.actorId, 60)];
        if (!rigger) ctx.fail('Character not found');
        if (!ctx.owns(rigger.id)) ctx.fail('That is not your character');
        const def = EW_ACTION_DEFS[str(p.action, 20) as EwActionId];
        if (!def) ctx.fail('Unknown action');
        const dp = Number(rigger.matrix?.dataProcessing) || 0;
        if (!dp) ctx.fail('{name} has no commlink, deck or RCC', { name: rigger.name });
        const nr = Math.max(0, Math.min(rccRating(rigger), int(p.noiseReduction, 0, 12)));
        const map = ctx.state.scene?.activeMapId ? ctx.state.maps?.[ctx.state.scene.activeMapId] : null;
        const rig = riggingOf(ctx.state);
        // Target first (fail before rolling).
        const lock = def.needsTarget === 'lock' ? rig.locks.find((l) => l.id === str(p.lockId, 60)) || null : null;
        if (def.needsTarget === 'lock') {
          if (!lock) ctx.fail('Nothing to resolve');
          if (!ctx.isGM && targetOwner(ctx.state, lock.targetTokenId) !== rigger.id) ctx.fail('That lock is not on you');
        }
        const tok = def.needsTarget === 'pilot' || def.needsTarget === 'token' ? targetTokenFor(ctx.state, map, str(p.targetTokenId, 60), ctx.isGM) : null;
        if ((def.needsTarget === 'pilot' || def.needsTarget === 'token') && !tok) ctx.fail('Target not found');
        const tActor = tok?.actorId ? ctx.state.actors[tok.actorId] : null;
        const tVehicle = tok?.vehicleId ? vehicleOf(tActor, tok.vehicleId) : null;
        if (def.needsTarget === 'pilot' && (!tVehicle || controlOf(tVehicle) === 'manual' || controlOf(tVehicle) === 'rigged')) ctx.fail('Only a vehicle driven by its Pilot program can be confused');
        const roll = performRoll(ctx, {
          actorId: rigger.id, skillId: def.skillId, attr: def.attr, label: def.label, modifier: int(p.modifier, -30, 30), explode: !!p.explode,
        }, { bonus: nr ? [{ label: tk('noise reduction'), value: nr }] : [], limitAdjust: { replace: dp, label: 'Data Processing' } });
        recordAction(ctx, { actorId: rigger.id }, { type: def.type, label: { t: def.label }, auto: true });
        const hidden = rigger.type === 'npc' && !!rigger.hidden;
        const say = (key: string, params: I18nParams, gm = hidden) => ctx.log({ kind: 'matrix', userId: ctx.user.id, author: rigger.name, i18n: { key, params }, ...(gm ? { gmOnly: true } : {}) });
        const out: Loose = {};
        if (def.id === 'breakLock' && lock) {
          // vs LOG + Sensor of the locking vehicle (Pilot for a drone).
          const lo = getVehicle(ctx, lock.actorId, lock.vehicleId);
          const ld = driverOf(ctx.state, lo.owner, lo.vehicle);
          const st = vehicleStats(lo.vehicle);
          const pool = (ld ? attr(ld, 'LOG') : st.pilot) + st.sensor;
          const opp = performRoll(ctx, { label: tk('Lock defense') }, { basePool: { pool: Math.max(1, pool), parts: [ld ? `LOG ${attr(ld, 'LOG')}` : `Pilot ${st.pilot}`, `Sensor ${st.sensor}`] }, author: lo.vehicle.name, logExtra: { actorId: lo.owner.id } });
          const net = roll.hits - opp.hits;
          if (net > 0) {
            lock.net -= net;
            if (lock.net <= 0) rig.locks = rig.locks.filter((l) => l.id !== lock.id);
            say(lock.net <= 0 ? tk('{name} breaks the target lock of {vehicle}.') : tk('{name} weakens the target lock of {vehicle} ({n} left).'), { name: rigger.name, vehicle: lo.vehicle.name, n: Math.max(0, lock.net) });
          } else say(tk('{name} fails to break the target lock of {vehicle}.'), { name: rigger.name, vehicle: lo.vehicle.name });
          out.net = net;
        } else if (def.id === 'confusePilot' && tVehicle && tActor) {
          // vs Pilot + Firewall (a drone's Matrix attributes = its Pilot / Device Rating, SR5 p. 269).
          const pilot = vehicleStats(tVehicle).pilot;
          const opp = performRoll(ctx, { label: tk('Pilot + Firewall') }, { basePool: { pool: Math.max(1, pilot * 2), parts: [`Pilot ${pilot}`, `Firewall ${pilot}`] }, author: tVehicle.name, logExtra: { actorId: tActor.id } });
          const net = roll.hits - opp.hits;
          out.net = net;
          if (net > 0) {
            const threshold = Math.max(1, Math.ceil(net / 2));
            const test = performRoll(ctx, { label: tk('Pilot program') }, { basePool: { pool: Math.max(1, pilot * 2), parts: [`Pilot × 2 ${pilot * 2}`] }, author: tVehicle.name, logExtra: { actorId: tActor.id, vehicle: { vehicleId: tVehicle.id, name: tVehicle.name, test: 'pilot', threshold, success: false } } });
            const ok = test.hits >= threshold;
            if (test.entry.roll?.vehicle) Object.assign(test.entry.roll.vehicle, { success: ok, net: test.hits - threshold });
            say(ok ? tk('{vehicle} shrugs off the garbage code ({hits} vs {n}).') : tk('{vehicle} is confused: it keeps doing what it was doing, or stops and waits for orders.'), { vehicle: tVehicle.name, hits: test.hits, n: threshold }, hidden || (tActor.type === 'npc' && !!tActor.hidden));
          } else say(tk('{vehicle} ignores the garbage code.'), { vehicle: tVehicle.name });
        } else if (def.id === 'detectLock') {
          // Threshold 2: who has a lock on the rigger or their vehicles (tokens, or vehicles of the chase)?
          const found = roll.hits >= 2 ? rig.locks.filter((l) => targetOwner(ctx.state, l.targetTokenId) === rigger.id) : [];
          out.success = roll.hits >= 2;
          out.locks = found.map((l) => ({ id: l.id, vehicle: l.vehicleName, target: l.targetName, net: l.net }));
          if (roll.entry.roll) roll.entry.roll.vehicle = { vehicleId: '', name: rigger.name, test: 'detectLock', threshold: 2, success: out.success, net: roll.hits - 2 };
          // The answer goes to the player only (a whisper with the GM).
          ctx.log({
            kind: 'matrix', userId: ctx.user.id, author: rigger.name, to: [ctx.user.id],
            i18n: !out.success ? { key: tk('{name} detects nothing.'), params: { name: rigger.name } }
              : found.length ? { key: tk('{name} detects a target lock: {list}.'), params: { name: rigger.name, list: found.map((l) => `${l.vehicleName} → ${l.targetName} (${l.net})`).join(', ') } }
              : { key: tk('{name}: no target lock on you.'), params: { name: rigger.name } },
          });
        } else if (def.id === 'suppressNoise') {
          say(tk('{name} suppresses noise: −{n} to the noise between them and their vehicles this Combat Turn.'), { name: rigger.name, n: roll.hits });
          out.reduction = roll.hits;
        } else if (def.id === 'targetDevice' && tok && tActor) {
          // vs WIL + Firewall (a vehicle: Pilot + Pilot).
          const pilot = tVehicle ? vehicleStats(tVehicle).pilot : 0;
          const pool = tVehicle ? pilot * 2 : attr(tActor, 'WIL') + (Number(tActor.matrix?.firewall) || 0);
          const opp = performRoll(ctx, { label: tk('WIL + Firewall') }, { basePool: { pool: Math.max(1, pool), parts: tVehicle ? [`Pilot ${pilot}`, `Firewall ${pilot}`] : [`WIL ${attr(tActor, 'WIL')}`, `Firewall ${Number(tActor.matrix?.firewall) || 0}`] }, author: tVehicle?.name || tActor.name, logExtra: { actorId: tActor.id } });
          const net = roll.hits - opp.hits;
          out.net = net;
          rig.designations = rig.designations.filter((d) => d.riggerId !== rigger.id);
          const name = tVehicle?.name || tok.name || tActor.name;
          if (net > 0) {
            rig.designations.push({ id: uid('desig'), riggerId: rigger.id, targetTokenId: tok.id, targetName: name, net, turn: combatTurnKey(ctx.state) });
            say(tk('{name} targets {target}: +{n} dice for their drones against it this Combat Turn.'), { name: rigger.name, target: name, n: net });
          } else say(tk('{name} fails to target {target}.'), { name: rigger.name, target: name });
        }
        const { entry, ...r } = roll;
        return { ...r, ...out };
      },
    },

    // Repair (Rigger 5.0 p. 29-30): Extended Mechanic + LOG [Mental] (boxes to repair), 4-hour intervals (a day when parts are
    // short: −4 per box lacking), Repair Table modifiers. Success removes the boxes and the called-shot breakdowns.
    // { actorId, vehicleId, mechanicId, boxes, conditions (−4..+1), tools: 'ok'|'none'|'superior', partsShort, skillId? }
    'vehicle/repair': {
      role: 'any',
      handler(ctx: ActionContext, p: RepairPayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!ctx.isGM && !ctx.owns(owner.id)) ctx.fail('That is not your vehicle');
        if (vehicleDestroyed(vehicle)) ctx.fail('{vehicle} is totaled: it cannot be repaired', { vehicle: biName(vehicle) });
        const mech = ctx.state.actors[str(p.mechanicId, 60) || owner.id];
        if (!mech) ctx.fail('Character not found');
        if (!ctx.owns(mech.id)) ctx.fail('That is not your character');
        const dmg = Number(vehicle.damage) || 0;
        const hasBreakdowns = !!vehicle.breakdowns && Object.values(vehicle.breakdowns).some(Boolean);
        const boxes = int(p.boxes, 0, dmg, dmg);
        if (!boxes && !hasBreakdowns) ctx.fail('Nothing to repair');
        const MECH = ['automotive_mechanic', 'aeronautics_mechanic', 'nautical_mechanic', 'industrial_mechanic'];
        const skillId = MECH.includes(str(p.skillId, 40)) ? str(p.skillId, 40) : mechanicSkillFor(vehicle);
        const base = skillPool(mech, skillId);
        if (base.impossible) ctx.fail('{skill} cannot be used untrained', { skill: { t: skillKey(skillId) } });
        const short = int(p.partsShort, 0, 99);
        const conditions = int(p.conditions, -4, 1);
        const tools = p.tools === 'none' ? -4 : p.tools === 'superior' ? 1 : 0;
        const grease = riggerQualities(mech).has('greaseMonkey') ? 1 : 0;
        const wounds = derive(mech).woundModifier;
        const pool = base.pool + conditions + tools - 4 * short + grease + wounds;
        if (pool <= 0) ctx.fail('Dice pool of zero: automatic failure');
        const threshold = Math.max(1, boxes);
        const limit = derive(mech).limits.mental;
        const res = extendedTest(pool, threshold, limit, (n) => rollDice(n));
        const hours = res.intervals * (short ? 24 : 4);
        const cost = repairPartsCost(Number(vehicle.paid) || catalogCost(vehicle), boxes);
        const hidden = owner.type === 'npc' && !!owner.hidden;
        if (res.success) {
          vehicle.damage = Math.max(0, dmg - boxes);
          if (!vehicle.damage) delete vehicle.damage;
          delete vehicle.breakdowns;
          for (const m of Object.values<GameMap>(ctx.state.maps || {})) for (const t of m?.tokens || []) if (t.actorId === owner.id && t.vehicleId === vehicle.id && t.status) t.status = t.status.filter((x) => x !== 'détruit');
        }
        ctx.log({
          kind: 'roll', userId: ctx.user.id, author: mech.name, ...(hidden ? { gmOnly: true } : {}),
          i18n: res.success
            ? { key: tk('{name} repairs {vehicle}: {n} box(es) in {h} h (hits {rolls}); parts {cost}¥.'), params: { name: mech.name, vehicle: biName(vehicle), n: boxes, h: hours, rolls: res.rolls.join(' + '), cost } }
            : { key: tk('{name} cannot repair {vehicle}: {total}/{n} hits after {h} h ({rolls}).'), params: { name: mech.name, vehicle: biName(vehicle), n: threshold, total: res.rolls.reduce((a, b) => a + b, 0), h: hours, rolls: res.rolls.join(' + ') } },
        });
        return { success: res.success, rolls: res.rolls, hours, pool, threshold, cost };
      },
    },

    // Put a drone in a swarm (Rigger 5.0 p. 31), or take it out (swarm ''). Owner's player or GM. { actorId, vehicleId, swarm }
    'vehicle/swarm': {
      role: 'any',
      handler(ctx: ActionContext, p: SwarmPayload = {}) {
        const { owner, vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!ctx.isGM && !ctx.owns(owner.id)) ctx.fail('That is not your vehicle');
        settleDrone(vehicle);
        const name = str(p.swarm, 40).trim();
        if (name && !isDrone(vehicle) && !ctx.isGM) ctx.fail('Only drones join a swarm');
        if (name) vehicle.swarm = name;
        else delete vehicle.swarm;
        return { swarm: vehicle.swarm || null };
      },
    },

    // GM: set / clear called-shot breakdowns. { actorId, vehicleId, patch: { disabled?, leak?, axle?, antenna?, door?, window?, tires? } }
    'vehicle/breakdown': {
      handler(ctx: ActionContext, p: ConfigurePayload = {}) {
        const { vehicle } = getVehicle(ctx, p.actorId, p.vehicleId);
        if (!isObj(p.patch)) ctx.fail('Invalid change');
        const b: VehicleBreakdowns = { ...(vehicle.breakdowns || {}) };
        for (const k of ['disabled', 'leak', 'axle', 'antenna', 'door', 'window'] as const) if (p.patch[k] !== undefined) {
          if (p.patch[k]) b[k] = true;
          else delete b[k];
        }
        if (p.patch.tires !== undefined) {
          const n = int(p.patch.tires, 0, 8);
          if (n) b.tires = n;
          else delete b.tires;
        }
        if (Object.keys(b).length) vehicle.breakdowns = b;
        else delete vehicle.breakdowns;
        return { breakdowns: vehicle.breakdowns || null };
      },
    },

    // ---------------------------------------------------------------------------------------------------------------
    // Chase Combat (SR5 p. 203-205)
    // ---------------------------------------------------------------------------------------------------------------

    // GM: { environment: 'speed'|'handling', terrain: 0|1|2|4, maneuver?, stunt?, light?, visibility?, wind?, vehicles: [{ actorId, vehicleId, role: 'quarry'|'pursuer', range?, hidden? }] }
    'chase/start': {
      handler(ctx: ActionContext, p: ChaseStartPayload = {}) {
        const quick = (Array.isArray(p.quick) ? p.quick.slice(0, MAX_CHASE_VEHICLES) : []).filter(isObj);
        const coming = quick.reduce((sum, q) => sum + quickPlan(ctx, q).count, Array.isArray(p.vehicles) ? p.vehicles.length : 0);
        if (quick.length && coming > MAX_CHASE_VEHICLES) ctx.fail('Too many vehicles');
        const c: ChaseState = (ctx.state.chase = { ...emptyChase(), active: true, startedAt: ctx.now, ...(houseRule(ctx.state.houseRules, OR_ADVANCED_DRIVING) ? { rules: 'r5' as const } : {}) });
        if (p.roadId) takeRoad(ctx, c, roadOf(ctx, p.roadId));
        setRoad(c, p);
        for (const x of Array.isArray(p.vehicles) ? p.vehicles.slice(0, MAX_CHASE_VEHICLES) : []) if (isObj(x)) c.vehicles.push(newChaseVehicle(ctx, c, x));
        const crew = quick.flatMap((q) => {
          const made = quickVehicles(ctx, c, q);
          return q.hidden ? [] : made.crew;
        });
        chaseInitiative(ctx, c.vehicles);
        if (isR5(c)) note(ctx, tk('🏁 A chase begins (Rigger 5.0 rules).'), {});
        else note(ctx, tk('🏁 A chase begins ({env} environment).'), { env: { t: c.environment === 'speed' ? 'Speed' : 'Handling' } });
        ctx.emitTo('players', 'sfx', { id: 'notify' });
        return { vehicles: c.vehicles.length, crew };
      },
    },
    // GM: the road of this Combat Turn (SR5 p. 201-204). { environment?, terrain?, maneuver?, stunt?, light?, visibility?, wind? }
    'chase/update': {
      handler(ctx: ActionContext, p: ChaseUpdatePayload = {}) {
        const c = activeChase(ctx);
        if (p.environment !== undefined) {
          const env = envOf(p.environment, c.environment);
          if (env !== c.environment && !isR5(c)) note(ctx, tk('The chase enters a {env} environment.'), { env: { t: env === 'speed' ? 'Speed' : 'Handling' } });
        }
        setRoad(c, p);
        return {};
      },
    },
    // GM: the roads of the chase. { op: 'now', road: id } · { op: 'ahead', slot: 0 (next turn) | 1 (the one after), road: id | null }
    // · { op: 'show', slot, shown }. A new Combat Turn takes the next one by itself; with nothing planned the road stays.
    'chase/road': {
      handler(ctx: ActionContext, p: { op?: unknown; road?: unknown; slot?: unknown; shown?: unknown } = {}) {
        const c = activeChase(ctx);
        if (p.op === 'now') {
          takeRoad(ctx, c, roadOf(ctx, p.road));
          return {};
        }
        const slot = Number(p.slot) === 1 ? 1 : 0;
        const ahead = (c.ahead = [c.ahead?.[0] || null, c.ahead?.[1] || null]);
        if (p.op === 'ahead') ahead[slot] = p.road ? { ...roadOf(ctx, p.road), ...(ahead[slot]?.shown ? { shown: true } : {}) } : null;
        else if (p.op === 'show') {
          const r = ahead[slot];
          if (!r) return ctx.fail('Road not found');
          r.shown = !!p.shown;
        } else ctx.fail('Invalid change');
        return {};
      },
    },
    // GM: the table's prepared roads. { op: 'save', road: { id?, name, … } } → { id } · { op: 'delete', id }
    'chase/roads': {
      handler(ctx: ActionContext, p: { op?: unknown; road?: unknown; id?: unknown } = {}) {
        const list = (ctx.state.chaseRoads ||= []);
        if (p.op === 'delete') {
          ctx.state.chaseRoads = list.filter((x) => x.id !== str(p.id, 60));
          return {};
        }
        if (p.op !== 'save' || !isObj(p.road)) return ctx.fail('Invalid change');
        const at = list.findIndex((x) => x.id === str((p.road as Loose).id, 60));
        const name = str((p.road as Loose).name, 60).trim() || (at >= 0 ? list[at].name : ctx.t('New road'));
        const road = cleanRoad(p.road, at >= 0 ? list[at].id : uid('road'), name);
        if (at >= 0) list[at] = road;
        else {
          if (list.length >= MAX_ROADS) ctx.fail('Too many roads: {n} at most', { n: MAX_ROADS });
          list.push(road);
        }
        // Where it is already lined up, it follows.
        const ahead: (ChaseRoadAhead | null)[] = ctx.state.chase?.ahead || [];
        ahead.forEach((x, i) => { if (x?.id === road.id) ahead[i] = { ...road, ...(x.shown ? { shown: true } : {}) }; });
        return { id: road.id };
      },
    },
    // GM: NPCs with their vehicle, made for this chase (quickVehicles). { driver: { templateId } | { archetype, tier, seed? }, vehicle (catalogue id),
    // count?, crew? (people per vehicle), skill?, name?, role?, range?, hidden? } → { ids, crew }
    'chase/quick': {
      handler(ctx: ActionContext, p: QuickIn = {}) {
        const c = activeChase(ctx);
        if (c.vehicles.length + quickPlan(ctx, p).count > MAX_CHASE_VEHICLES) ctx.fail('Too many vehicles');
        const { added, crew } = quickVehicles(ctx, c, p);
        chaseInitiative(ctx, added);
        for (const cv of added) note(ctx, tk('{vehicle} joins the chase.'), { vehicle: cv.name }, !!cv.hidden);
        return { ids: added.map((x) => x.id), crew: p.hidden ? [] : crew };
      },
    },
    // GM: add a vehicle. { actorId, vehicleId, role, range?, hidden? }
    'chase/add': {
      handler(ctx: ActionContext, p: ChaseVehicleIn = {}) {
        const c = activeChase(ctx);
        if (c.vehicles.length >= MAX_CHASE_VEHICLES) ctx.fail('Too many vehicles');
        const cv = newChaseVehicle(ctx, c, p);
        c.vehicles.push(cv);
        chaseInitiative(ctx, [cv]);
        note(ctx, tk('{vehicle} joins the chase.'), { vehicle: cv.name }, !!cv.hidden);
        return { id: cv.id };
      },
    },
    // GM: change a chase vehicle. { id, patch: { role?, range?, lost?, uncontrolled?, crashed?, hidden?, glitch?: false, meters?: number|null } }
    'chase/set': {
      handler(ctx: ActionContext, p: ChaseSetPayload = {}) {
        const c = activeChase(ctx);
        const { cv } = getChaseVehicle(ctx, c, p.id);
        if (!isObj(p.patch)) ctx.fail('Invalid change');
        const x = p.patch;
        if (x.role !== undefined) cv.role = x.role === 'quarry' ? 'quarry' : 'pursuer';
        if (cv.role === 'pursuer' && !cv.range) cv.range = 'medium';
        if (cv.role === 'quarry') {
          delete cv.range;
          delete cv.lost;
          delete cv.front;
          delete cv.opposite;
        }
        if (x.range !== undefined && cv.role === 'pursuer') setRange(cv, rangeOf(c, x.range, cv.range));
        if (isR5(c)) {
          if (x.speed !== undefined) cv.speed = int(x.speed, 0, 20, cv.speed);
          if (x.sizeTerrain !== undefined) cv.sizeTerrain = int(x.sizeTerrain, -6, 6);
          for (const k of ['front', 'opposite'] as const) if (x[k] !== undefined && cv.role === 'pursuer') {
            if (x[k]) cv[k] = true;
            else delete cv[k];
          }
          if (x.accelLoss === 0) delete cv.accelLoss;
          if (x.notice === null) delete cv.notice;
        }
        if (x.meters !== undefined && cv.role === 'pursuer') {
          if (x.meters === null || x.meters === '') delete cv.meters;
          else cv.meters = int(x.meters, 0, 2000);
        }
        if (x.uncontrolled !== undefined) {
          if (x.uncontrolled) loseControl(c, cv);
          else regainControl(cv);
        }
        if (x.glitch === false) delete cv.glitch;
        if (x.stuck === false) delete cv.stuck;
        for (const k of ['lost', 'crashed', 'hidden'] as const) if (x[k] !== undefined) {
          if (x[k]) cv[k] = true;
          else delete cv[k];
        }
        if (x.hidden === false) revealCrew(ctx, c, cv);
        // Its own initiative entry (autopilot, no token) follows.
        if (x.hidden !== undefined) for (const e of ctx.state.combat?.entries || []) if (e.kind === 'drone' && !e.tokenId && e.vehicleId === cv.vehicleId) e.hidden = !!cv.hidden;
        return {};
      },
    },
    // GM: { id }
    'chase/remove': {
      handler(ctx: ActionContext, p: { id?: unknown } = {}) {
        const c = activeChase(ctx);
        const id = str(p.id, 60);
        c.vehicles = c.vehicles.filter((x) => x.id !== id);
        c.pending = c.pending.filter((x) => x.chaseVehicleId !== id);
        dropChaseLocks(ctx.state);
        return {};
      },
    },
    // GM: next Combat Turn of a chase played without the initiative tracker (a running fight turns the chase with it).
    'chase/round': {
      handler(ctx: ActionContext) {
        const c = activeChase(ctx);
        if (ctx.state.combat?.active) ctx.fail('The initiative tracker runs the turns of the chase');
        nextChaseTurn(ctx, c);
        return { round: c.round };
      },
    },
    // Control Vehicle (Complex, no test, SR5 p. 203): keeps the vehicle under control this turn. { ids: [chase vehicle] } — the
    // driver's player, or the GM for several vehicles at once. Out of control: a Vehicle Test instead (vehicle/roll).
    'chase/drive': {
      role: 'any',
      handler(ctx: ActionContext, p: { ids?: unknown } = {}) {
        const c = activeChase(ctx);
        pruneChase(ctx.state);
        const ids = Array.isArray(p.ids) ? [...new Set(p.ids.slice(0, MAX_CHASE_VEHICLES).map((x) => str(x, 60)))] : [];
        const list = ids.map((id) => getChaseVehicle(ctx, c, id));
        for (const { cv, owner, vehicle } of list) {
          if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
          if (nobodyDrives(ctx.state, cv, owner, vehicle)) ctx.fail('{vehicle}: nobody at the wheel', { vehicle: biName(vehicle) });
          if (cv.uncontrolled && !isR5(c)) ctx.fail('{vehicle} is out of control: a Vehicle Test regains it', { vehicle: biName(vehicle) });
        }
        let driven = 0;
        for (const { cv, owner, vehicle } of list) {
          if (drivenThisTurn(cv, c.round, vehicle)) continue;
          keepControl(ctx, c, { cv, owner, vehicle });
          drive(ctx, owner, vehicle, { t: tk('Control vehicle — {vehicle}'), params: { vehicle: biName(vehicle) } });
          driven++;
        }
        return { driven };
      },
    },
    // GM: { deleteNpcs? } — with the NPCs made for this chase (`made`)
    'chase/end': {
      handler(ctx: ActionContext, p: { deleteNpcs?: unknown } = {}) {
        const c = chaseOf(ctx.state);
        if (c.active) note(ctx, tk('The chase is over.'), {});
        ctx.state.chase = { ...emptyChase(), events: c.events.slice(0, 10) };
        dropChaseLocks(ctx.state);
        return { deleted: p.deleteNpcs === true ? deleteMade(ctx, c) : 0 };
      },
    },
    // GM: drop a pending test. { pendingId }
    'chase/dismiss': {
      handler(ctx: ActionContext, p: ChaseResolvePayload = {}) {
        const c = activeChase(ctx);
        c.pending = c.pending.filter((x) => x.id !== str(p.pendingId, 60));
        return {};
      },
    },

    // A driver's Chase Action (Complex): { id (chase vehicle), action: 'catchUp'|'breakAway'|'cutOff'|'ram'|'stunt', targetId?, modifier?, explode? }
    'chase/action': {
      role: 'any',
      handler(ctx: ActionContext, p: ChaseActionPayload = {}) {
        const c = activeChase(ctx);
        if (isR5(c)) ctx.fail('This chase follows Rigger 5.0: use its maneuvers');
        pruneChase(ctx.state);
        const { cv, owner, vehicle } = getChaseVehicle(ctx, c, p.id);
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        if (cv.crashed) ctx.fail('{vehicle} has crashed', { vehicle: biName(vehicle) });
        if (vehicleDestroyed(vehicle)) ctx.fail('{vehicle} is destroyed', { vehicle: biName(vehicle) });
        if (vehicleDisabled(vehicle)) ctx.fail('{vehicle} is disabled', { vehicle: biName(vehicle) });
        if (cv.lost && !ctx.isGM) ctx.fail('{vehicle} has lost the quarry', { vehicle: biName(vehicle) });
        if (cv.stuck) ctx.fail('{vehicle} is stuck', { vehicle: biName(vehicle) });
        const action = (CHASE_ACTIONS as readonly string[]).includes(str(p.action, 20)) ? (p.action as ChaseActionId) : null;
        if (!action) ctx.fail('Unknown action');
        if (action === 'stunt' && cv.role !== 'quarry') ctx.fail('Only the quarry can attempt a stunt');
        const env = c.environment;
        const driver = driverOf(ctx.state, owner, vehicle);
        const ctrl = controllerInfo(ctx.state, driver);
        const gm = !!cv.hidden;
        const label = { catchUp: tk('Catch-up'), breakAway: tk('Break away'), cutOff: tk('Cut-off'), ram: tk('Ram'), stunt: tk('Stunt') }[action];
        const info = { vehicleId: vehicle.id, name: vehicle.name, test: action };
        const extra = chaseLines(ctx.state, owner, vehicle);
        // Counted once the test is rolled: a refused action (wrong range, no dice) costs nothing.
        const spend = () => drive(ctx, owner, vehicle, { t: tk('{action} — {vehicle}'), params: { action: { t: label }, vehicle: biName(vehicle) } });
        // Opposed actions at Short range: Cut-off, Ram.
        let target: { cv: ChaseVehicle; owner: Actor; vehicle: Vehicle } | null = null;
        if (p.targetId) target = getChaseVehicle(ctx, c, p.targetId);
        if (chaseActionNeedsShort(action)) {
          if (!target) ctx.fail('Choose the target vehicle');
          if (rangeBetween(cv, target.cv) !== 'short') ctx.fail('{action}: Short range only', { action: { t: label } });
          if (target.cv.crashed) ctx.fail('{vehicle} has crashed', { vehicle: biName(target.vehicle) });
          const tDriver = driverOf(ctx.state, target.owner, target.vehicle);
          const tCtrl = controllerInfo(ctx.state, tDriver);
          const limitEnv = action === 'ram' ? env : 'handling';
          const plan = vehicleTestPlan(effectiveVehicle(ctx.state, owner, vehicle), 'control', ctrl, driver, { env: limitEnv });
          const tPlan = vehicleTestPlan(effectiveVehicle(ctx.state, target.owner, target.vehicle), 'control', tCtrl, tDriver, { env: limitEnv });
          const roll = rollPlan(ctx, owner, vehicle, plan, { label, info, modifier: p.modifier, explode: p.explode, extra, quality: { chaseAction: action, atSpeed: true } });
          const opp = rollOpposed(ctx, target.owner, target.vehicle, tPlan, label, { vehicleId: target.vehicle.id, name: target.vehicle.name, test: action });
          spend();
          checkGlitch(ctx, cv, vehicle, roll);
          checkGlitch(ctx, target.cv, target.vehicle, opp);
          const net = roll.hits - opp.hits;
          const vinfo = { ...info, opposed: opp.hits, net, success: net > 0 };
          if (roll.entry.roll) roll.entry.roll.vehicle = vinfo;
          const hidden = gm || !!target.cv.hidden;
          if (net <= 0) {
            note(ctx, tk('{vehicle} fails to {action} {target}.'), { vehicle: biName(vehicle), action: { t: label }, target: biName(target.vehicle) }, hidden);
          } else if (action === 'cutOff') {
            const pend: ChasePending = { id: uid('chp'), chaseVehicleId: target.cv.id, threshold: net, onFail: 'crash', reason: { t: tk('Cut off by {vehicle}'), params: { vehicle: biName(vehicle) } } };
            c.pending.push(pend);
            note(ctx, tk('{vehicle} cuts off {target}: Vehicle Test ({n}) or crash.'), { vehicle: biName(vehicle), target: biName(target.vehicle), n: net }, hidden);
          } else {
            // Ram: the target takes the rammer's Body + net hits, the rammer half its Body (SR5 p. 204).
            const body = vehicleStats(vehicle).body;
            // Ram plate: one row higher on the table (Rigger 5.0 p. 161); a core chase has no Speed, the Body is its row [open].
            const dv = (hasRamPlate(vehicle) ? body * 2 : body) + net;
            addVehicleSoak(ctx, { owner: target.owner, vehicle: target.vehicle, dv, attacker: owner, attackerName: vehicle.name, weaponName: { fr: 'Éperonnage', en: 'Ram' }, gmOnly: hidden });
            addVehicleSoak(ctx, { owner, vehicle, dv: Math.ceil(body / 2), attacker: owner, attackerName: vehicle.name, weaponName: { fr: 'Éperonnage', en: 'Ram' }, gmOnly: hidden });
            // Everyone aboard both vehicles takes it too (SR5 p. 205), AP −6 against characters (p. 203).
            addPassengerSoaks(ctx, { owner: target.owner, vehicle: target.vehicle, dv, ap: -6, crash: true, attacker: owner, attackerName: vehicle.name, weaponName: { fr: 'Éperonnage', en: 'Ram' }, gmOnly: hidden });
            addPassengerSoaks(ctx, { owner, vehicle, dv: Math.ceil(body / 2), ap: -6, crash: true, attacker: owner, attackerName: vehicle.name, weaponName: { fr: 'Éperonnage', en: 'Ram' }, gmOnly: hidden });
            note(ctx, tk('{vehicle} rams {target}: {dv} DV to {target}, {self} DV to itself.'), { vehicle: biName(vehicle), target: biName(target.vehicle), dv, self: Math.ceil(body / 2) }, hidden);
          }
          const { entry, ...out } = roll;
          return { ...out, vehicle: vinfo };
        }
        // Catch-up / Break away (any range) and Stunt (quarry): Vehicle Test against the GM's threshold + terrain (SR5 p. 204).
        const base = chaseThreshold(c, action);
        const plan = vehicleTestPlan(effectiveVehicle(ctx.state, owner, vehicle), 'control', ctrl, driver, { env, threshold: base, terrain: c.terrain });
        const roll = rollPlan(ctx, owner, vehicle, plan, { label, info, modifier: p.modifier, explode: p.explode, extra, quality: { chaseAction: action, atSpeed: true } });
        spend();
        checkGlitch(ctx, cv, vehicle, roll);
        const net = roll.vehicle?.net ?? 0;
        if (action === 'stunt') {
          if (net < 0) {
            loseControl(c, cv);
            note(ctx, tk('{vehicle} botches the stunt and goes out of control (crash, or the pursuers gain a range: GM\'s call).'), { vehicle: biName(vehicle) }, gm);
          } else {
            const followers = c.vehicles.filter((x) => x.role === 'pursuer' && !x.lost && !x.crashed);
            for (const f of followers) c.pending.push({ id: uid('chp'), chaseVehicleId: f.id, threshold: base, terrain: c.terrain, onFail: 'fallBack', reason: { t: tk('Follow the stunt of {vehicle}'), params: { vehicle: biName(vehicle) } } });
            note(ctx, tk('{vehicle} pulls off a stunt: the pursuers must pass a Vehicle Test ({n}) or fall back.'), { vehicle: biName(vehicle), n: base + c.terrain }, gm);
          }
        } else if (net < 0) {
          note(ctx, tk('{vehicle} fails to {action}.'), { vehicle: biName(vehicle), action: { t: label } }, gm);
        } else {
          const shift = Math.min(net, rangesLeft(cv, vehicleStats(vehicle).accel));
          if (shift) cv.movedThisTurn = (cv.movedThisTurn || 0) + shift;
          const dir = action === 'catchUp' ? -1 : 1;
          const moved: ChaseVehicle[] = cv.role === 'pursuer'
            ? [cv]
            : target ? [target.cv] : c.vehicles.filter((x) => x.role === 'pursuer' && !x.lost && !x.crashed);
          for (const m of moved) {
            if (m.role !== 'pursuer' || m.lost) continue;
            const next = shiftRange(m.range, dir * shift);
            if (next === 'lost') {
              // Out of Extreme range: the pursuer gets a test to keep the quarry in sight (SR5 p. 204).
              setRange(m, 'extreme');
              c.pending.push({ id: uid('chp'), chaseVehicleId: m.id, threshold: base, terrain: c.terrain, onFail: 'fallBack', reason: { t: tk('Keep {vehicle} in sight'), params: { vehicle: cv.role === 'quarry' ? vehicle.name : '—' } } });
              note(ctx, tk('{vehicle} breaks away beyond Extreme range: {other} must keep it in sight (Vehicle Test {n}).'), { vehicle: biName(vehicle), other: m.name, n: base + c.terrain }, gm || !!m.hidden);
            } else {
              setRange(m, next);
              note(ctx, shift
                ? tk('{vehicle}: {action} ({n} range(s)) — {other} now at {range} range.')
                : tk('{vehicle}: {action} — no ground gained ({other} at {range} range).'), { vehicle: biName(vehicle), action: { t: label }, n: shift, other: m.name, range: { t: rangeKey(m.range) } }, gm || !!m.hidden);
            }
          }
        }
        const { entry, ...out } = roll;
        return out;
      },
    },

    // A driver passes (or fails) a test the chase gave them: { pendingId, modifier?, explode? }
    'chase/resolve': {
      role: 'any',
      handler(ctx: ActionContext, p: ChaseResolvePayload = {}) {
        const c = activeChase(ctx);
        const pend = c.pending.find((x) => x.id === str(p.pendingId, 60));
        if (!pend) ctx.fail('Nothing to resolve');
        if (pend.personId) return chaseExt.person?.(ctx, c, pend, p) ?? {};
        const { cv, owner, vehicle } = getChaseVehicle(ctx, c, pend.chaseVehicleId);
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        const driver = driverOf(ctx.state, owner, vehicle);
        const ev = effectiveVehicle(ctx.state, owner, vehicle) as Vehicle & { chaseHandling?: number };
        const plan = vehicleTestPlan(pend.handling ? { ...ev, chaseHandling: (ev.chaseHandling || 0) + pend.handling } : ev, 'control', controllerInfo(ctx.state, driver), driver, { env: pend.env || c.environment, threshold: pend.threshold, terrain: pend.terrain || 0 });
        const roll = rollPlan(ctx, owner, vehicle, plan, {
          label: tk('Vehicle Test'), info: { vehicleId: vehicle.id, name: vehicle.name, test: 'follow' }, modifier: p.modifier, explode: p.explode,
          extra: [...chaseLines(ctx.state, owner, vehicle), ...(pend.dice ? [{ label: 'maneuver', value: pend.dice }] : [])], quality: { atSpeed: true },
        });
        checkGlitch(ctx, cv, vehicle, roll);
        c.pending = c.pending.filter((x) => x.id !== pend.id);
        if (chaseExt.resolved?.(ctx, c, pend, { cv, owner, vehicle }, roll)) {
          const { entry: _entry, ...res } = roll;
          return res;
        }
        if (roll.vehicle?.success) {
          note(ctx, tk('{vehicle} keeps control ({hits} hit(s) vs {n}).'), { vehicle: biName(vehicle), hits: roll.hits, n: plan.threshold ?? pend.threshold }, !!cv.hidden);
        } else failPending(ctx, c, pend, cv, owner, vehicle);
        const { entry, ...out } = roll;
        return out;
      },
    },
  },

  filter: filterView,
  gmFilter(view: GameView, _user: SessionUser, state: TableState) {
    addFittings(view, state);
    if (state.chase) view.chase = { ...state.chase, vehicles: onTheRoad(state, state.chase.vehicles || []) };
  },
};

export default mod;

