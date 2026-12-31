// Chase Combat with Rigger 5.0's Advanced Driving Rules (p. 173-182): the maneuvers of the drivers, current Speed, the GM's yes to a
// change of terrain. What a chase has whatever its rules (road, vehicles, turns, owed tests, control) is in 34-vehicles.
// Rules: shared/chase-r5.ts. State: the Rigger 5.0 fields of ChaseVehicle, ChaseState.approvals (types.ts).
import { biName } from '../../shared/names.ts';
import {
  activeChase, boardPerson, chaseExt, chaseLines, checkGlitch, crash, disembark, loseControl, nobodyDrives, getChaseVehicle, held, int, keepControl, note, pruneChase, rangeKey, rollOpposed, rollPlan, setRange, setTerrain,
  spendComplex, spendSimple, str, type ChaseUnit,
} from './34-vehicles.ts';
import { addPassengerSoaks, addVehicleSoak, pushAttack } from './33-attacks.ts';
import { performRoll } from './10-characters.ts';
import { hasRamPlate } from '../../shared/chase-gear.ts';
import { controllerInfo, driverOf, effectiveVehicle, mayControl } from '../lib/vehicles.ts';
import { aboardOf, occupantsOf } from '../lib/interiors.ts';
import { DEFAULT_MANEUVER, rangeBetween, rangesLeft, rideInChase } from '../../shared/chase.ts';
import { attr } from '../../shared/sr5.ts';
import { skillRating } from '../../shared/advancement.ts';
import {
  R5_ACTION, R5_TERRAINS, RAM_SIDES, STUNT_BENEFITS, STUNT_MAX, accelOf, baseTotal, handlingLeft, followers, isAhead, isR5, lastPlace, moveLines, movePlace, opponents, opposedNet, placeOf, r5Check,
  r5RamDamage, ramSpeed, rangeAt, speedClass, speedOf, swarmOf, terrainOf, topSpeed, type StuntBenefit, type R5ActionId, type R5World, type RamSide,
} from '../../shared/chase-r5.ts';
import { controlOf, isDrone, vehicleDamageMod, vehicleDestroyed, vehicleDisabled, vehicleSkillId, vehicleStats, vehicleTestPlan, type PlanLine } from '../../shared/vehicles.ts';
import { vehicleOf } from '../lib/vehicles.ts';
import { uid } from '../../shared/util.ts';
import type { PerformedRoll } from './10-characters.ts';
import type { ActionContext, Actor, ActorId, BiName, ChaseApproval, ChasePending, ChaseState, ChaseTurn, ChaseVehicle, ServerModule, TableState, Vehicle, VehicleRollInfo } from '../../shared/types.ts';

const tk = (s: string): string => s;

export type ManeuverPayload = {
  id?: unknown; action?: unknown; targetId?: unknown; terrain?: unknown; endRun?: unknown; side?: unknown; pass?: unknown; personId?: unknown; stunt?: { rating?: unknown; benefit?: unknown; targetId?: unknown } | null; modifier?: unknown; explode?: unknown;
};

const turnOf = (cv: ChaseVehicle): ChaseTurn => (cv.turn ||= {});
export const worldOf = (state: TableState, c: ChaseState): R5World => ({ c, cls: (cv) => speedClass(vehicleOf(state.actors?.[cv.actorId], cv.vehicleId) || {}), drone: (cv) => isDrone(vehicleOf(state.actors?.[cv.actorId], cv.vehicleId)) });

function r5Chase(ctx: ActionContext): ChaseState {
  const c = activeChase(ctx);
  if (!isR5(c)) ctx.fail('This chase follows the core rules');
  pruneChase(ctx.state);
  return c;
}
/** The vehicle of a driver's maneuver, able to move. */
function driven(ctx: ActionContext, c: ChaseState, id: unknown, dead = false): ChaseUnit {
  const x = getChaseVehicle(ctx, c, id);
  const vehicle = biName(x.vehicle);
  if (!mayControl(ctx, x.owner, x.vehicle)) ctx.fail('That is not your vehicle');
  if (x.cv.crashed) ctx.fail('{vehicle} has crashed', { vehicle });
  if (!dead && vehicleDestroyed(x.vehicle) && !held(ctx.state, x.owner, x.vehicle)) ctx.fail('{vehicle} is destroyed', { vehicle });
  if (vehicleDisabled(x.vehicle)) ctx.fail('{vehicle} is disabled', { vehicle });
  if (x.cv.stuck) ctx.fail('{vehicle} is stuck', { vehicle });
  if (nobodyDrives(ctx.state, x.cv, x.owner, x.vehicle)) ctx.fail('{vehicle}: nobody at the wheel', { vehicle });
  if (x.cv.lost && !ctx.isGM) ctx.fail('{vehicle} has lost the quarry', { vehicle });
  return x;
}
function spendEdge(ctx: ActionContext, a: Actor | null): void {
  if (!a?.edge || (a.edge.current ?? 0) < 1) ctx.fail('{name} doesn\'t have enough Edge left', { name: a?.name || '?' });
  a.edge.current -= 1;
}
const RAM: BiName = { fr: 'Éperonnage', en: 'Ram' };

/** Damage of a collision on a vehicle and on everyone aboard (AP −6 against characters, SR5 p. 203, 205). */
function collide(ctx: ActionContext, x: ChaseUnit, dv: number, by: ChaseUnit, weaponName: BiName, gmOnly: boolean): void {
  const o = { owner: x.owner, vehicle: x.vehicle, dv, attacker: by.owner, attackerName: by.vehicle.name, weaponName, gmOnly };
  if (dv <= 0) return;
  addVehicleSoak(ctx, o);
  addPassengerSoaks(ctx, { ...o, ap: -6, crash: true });
}

/** Damage of the road on somebody: their Damage Resistance waits in the fight's list. */
function hurt(ctx: ActionContext, who: Actor, dv: number, type: 'P' | 'S', by: ChaseUnit, weaponName: BiName, ap = 0): void {
  if (dv <= 0) return;
  pushAttack(ctx, {
    mapId: null, kind: 'blast', attackerId: null, attackerName: by.vehicle.name, targetId: who.id, targetTokenId: null, targetName: who.name, weaponName, hits: 0, dv, modifiedDv: dv, type, ap, status: 'soak',
    ...(by.cv.hidden || (who.type === 'npc' && who.hidden) ? { gmOnly: true } : {}),
  });
}
const ROAD: BiName = { fr: 'Chute sur la route', en: 'Road rash' };

/** Somebody leaves a moving vehicle; its driver leaves nobody at the wheel. */
function getOut(ctx: ActionContext, c: ChaseState, x: ChaseUnit, who: Actor): void {
  const ab = aboardOf(ctx.state, who.id);
  const drove = controlOf(x.vehicle) === 'manual' && driverOf(ctx.state, x.owner, x.vehicle)?.id === who.id;
  if (ab) disembark(ctx, ab.map, ab.token, ab.owner, ab.vehicle);
  if (!drove || x.cv.outside?.includes(who.id)) return;
  x.cv.leftBy = who.id;
  loseControl(c, x.cv);
  note(ctx, tk('{vehicle}: nobody at the wheel.'), { vehicle: biName(x.vehicle) }, !!x.cv.hidden);
}
/** The chase vehicle somebody is in (or hangs on). */
function rideUnit(ctx: ActionContext, c: ChaseState, who: Actor): ChaseUnit | null {
  const cv = rideInChase(ctx.state, who.id);
  return cv ? getChaseVehicle(ctx, c, cv.id) : null;
}

/** Put a pursuer at a place on the road; past the last range it must win back what is missing, or it has lost the quarry (R5 p. 175). */
function putAt(ctx: ActionContext, w: R5World, m: ChaseVehicle, place: number, by: ChaseVehicle | null): void {
  const last = lastPlace(w.cls(m));
  const over = Math.abs(place) - last;
  const at = rangeAt(over > 0 ? Math.sign(place) * last : place);
  setRange(m, at.range);
  if (at.front) m.front = true;
  else delete m.front;
  if (over <= 0) return;
  if (!by) { // it left by itself
    m.lost = true;
    note(ctx, tk('{vehicle} leaves the pursuit.'), { vehicle: m.name }, !!m.hidden);
    return;
  }
  const chk = r5Check(w, m, vehicleOf(ctx.state.actors[m.actorId], m.vehicleId) || {}, 'catchUp', { target: by.role === 'quarry' ? by : null });
  w.c.pending.push({ id: uid('chp'), chaseVehicleId: m.id, threshold: baseTotal(chk), terrain: chk.terrain, onFail: 'lost', over, reason: { t: tk('Keep {vehicle} in sight: {n} net hit(s)'), params: { vehicle: by.name, n: over } } });
  note(ctx, tk('{vehicle} gets beyond the last range: {other} needs {n} net hit(s) to keep it in sight.'), { vehicle: by.name, other: m.name, n: over }, !!m.hidden || !!by.hidden);
}

/** Pursuers a Catch Up / Break Away moves: the acting one, or those the quarry deals with. */
const movedBy = (c: ChaseState, cv: ChaseVehicle, target: ChaseVehicle | null): ChaseVehicle[] => (cv.role === 'pursuer' ? [cv] : target ? [target] : opponents(c, cv)).filter((m) => !m.opposite);

function shiftAll(ctx: ActionContext, w: R5World, x: ChaseUnit, target: ChaseVehicle | null, dir: 'closer' | 'farther', n: number, pass: boolean): void {
  const { cv, vehicle } = x;
  for (const m of movedBy(w.c, cv, target)) {
    if (n) putAt(ctx, w, m, movePlace(placeOf(m), n, dir, pass && cv.role === 'pursuer'), cv.role === 'quarry' ? cv : null);
    if (m.lost) continue;
    note(ctx, !n ? tk('{vehicle}: no ground gained ({other} at {range} range).') : m.front ? tk('{vehicle}: {n} range(s) — {other} is now in front, at {range} range.') : tk('{vehicle}: {n} range(s) — {other} now at {range} range.'),
      { vehicle: biName(vehicle), n, other: m.name, range: { t: rangeKey(m.range) } }, !!cv.hidden || !!m.hidden);
  }
}

/** PIT: Handling at 0, the vehicle has no room left (R5 p. 173, 177). */
function cutHandling(ctx: ActionContext, x: ChaseUnit, n: number, by: ChaseVehicle, c: ChaseState, gm: boolean): void {
  turnOf(x.cv).handling = (x.cv.turn?.handling || 0) - n;
  if (handlingLeft(x.cv, x.vehicle) > 0) {
    note(ctx, tk('{vehicle}: Handling −{n} until the end of the turn.'), { vehicle: biName(x.vehicle), n }, gm);
    return;
  }
  x.cv.stuck = { how: 'pinned', by: by.id, round: c.round };
  note(ctx, tk('{vehicle} is pinned: it has no room to escape.'), { vehicle: biName(x.vehicle) }, gm);
}

/** The GM's yes to a player's change of terrain (R5 p. 174): asked by the first call, used by the next one. */
function approved(ctx: ActionContext, c: ChaseState, cv: ChaseVehicle, want: Pick<ChaseApproval, 'action' | 'terrain' | 'endRun'>): ChaseApproval | 'asked' | null {
  if (ctx.isGM) return null;
  const list = (c.approvals ||= []);
  const same = (a: ChaseApproval) => a.chaseVehicleId === cv.id && a.action === want.action && a.terrain === want.terrain && !!a.endRun === !!want.endRun;
  const got = list.find((a) => same(a) && a.ok);
  if (got) return got;
  if (!list.some(same)) {
    c.approvals = [...list.filter((a) => a.chaseVehicleId !== cv.id || a.action !== want.action), { id: uid('cha'), chaseVehicleId: cv.id, ...want }];
    ctx.emitTo('gm', 'sfx', { id: 'notify' });
  }
  return 'asked';
}

function maneuver(ctx: ActionContext, p: ManeuverPayload): Record<string, unknown> {
  const c = r5Chase(ctx);
  const id = str(p.action, 30) as R5ActionId;
  const def = Object.hasOwn(R5_ACTION, id) ? R5_ACTION[id] : null;
  if (!def) return ctx.fail('Unknown action');
  const x = driven(ctx, c, p.id, id === 'holdTogether' || id === 'leaf');
  const { cv, owner, vehicle } = x;
  const w = worldOf(ctx.state, c);
  const target = p.targetId ? getChaseVehicle(ctx, c, p.targetId) : null;
  if (target && (target.cv.crashed || (!ctx.isGM && target.cv.hidden))) ctx.fail('Target not found');
  if (def.target && !target) ctx.fail('Choose the target vehicle');
  const terrain = p.terrain === undefined ? undefined : int(p.terrain, 0, 6);
  if (id === 'likeAGlove' && !R5_TERRAINS.some((r) => r.value === terrain)) ctx.fail('Choose the new terrain');
  const stunt = stuntOf(ctx, c, p, id, target);
  const input = { target: target?.cv || null, ...(id === 'likeAGlove' ? { terrain } : {}), ...(stunt ? { stunt: stunt.rating } : {}) };
  const person = id === 'pickup' ? ctx.state.actors[str(p.personId, 60)] || null : null;
  if (id === 'pickup') {
    if (!person || (!ctx.isGM && person.type === 'npc' && person.hidden)) return ctx.fail('Choose who to pick up');
    if (rideInChase(ctx.state, person.id)) ctx.fail('{name} is already in a vehicle of the chase', { name: person.name });
  }
  if (id === 'capsize' && target && !ctx.isGM && speedClass(target.vehicle) !== 'water') ctx.fail('Only a vessel, or the GM says so (deep water close by)');
  let chk = r5Check(w, cv, vehicle, id, input);
  if (chk.off) ctx.fail(chk.off.t, chk.off.params);
  const driver = driverOf(ctx.state, owner, vehicle);
  const gm = !!cv.hidden;
  const name = biName(vehicle);
  const action = { t: def.label };

  // No roll.
  if (id === 'zen') {
    spendEdge(ctx, driver);
    keepControl(ctx, c, x);
    note(ctx, tk('{vehicle}: Zen control, the vehicle stays under control (1 Edge).'), { vehicle: name }, gm);
    return {};
  }
  if (id === 'holdTogether') {
    if (!vehicleDestroyed(vehicle)) ctx.fail('Its monitor is not full');
    if (cv.turn?.hold) ctx.fail('Already done this turn');
    spendEdge(ctx, driver);
    turnOf(cv).hold = true;
    note(ctx, tk('{vehicle} should be dead, and keeps going this turn (1 Edge).'), { vehicle: name }, gm);
    return {};
  }
  if (id === 'clearExit' && driver && rideInChase(ctx.state, driver.id)?.id !== cv.id) ctx.fail('Only for the one at the wheel');
  if (id === 'leaf') {
    if (!vehicleDestroyed(vehicle) && speedOf(cv) > 0) ctx.fail('Only for an aircraft that falls: monitor full, or Speed 0');
    spendEdge(ctx, driver);
  }
  const spend = () => def.cost === 'complex' && spendComplex(ctx, owner, vehicle, { t: tk('{action} — {vehicle}'), params: { action, vehicle: name } });
  if (id === 'keepPinned') {
    const pinned = c.vehicles.filter((o) => o.stuck?.by === cv.id);
    for (const o of pinned) o.stuck!.round = c.round;
    spend();
    note(ctx, tk('{vehicle} keeps {target} pinned.'), { vehicle: name, target: pinned.map((o) => o.name).join(', ') }, gm);
    return {};
  }
  const moving = id === 'catchUp' || id === 'breakAway';
  const left = rangesLeft(cv, accelOf(cv, vehicle));
  if (moving && !left && stunt?.benefit !== 'range') ctx.fail('No range left this turn (Acceleration)');
  let yes: ChaseApproval | null = null;
  if (def.approval) {
    const answer = approved(ctx, c, cv, { action: id, ...(id === 'likeAGlove' ? { terrain, endRun: !!p.endRun } : {}) });
    if (answer === 'asked') return { waiting: true };
    yes = answer;
    if (yes?.extra) chk = r5Check(w, cv, vehicle, id, { ...input, endRun: yes.extra });
  }

  const ctrl = controllerInfo(ctx.state, driver);
  const info: VehicleRollInfo = { vehicleId: vehicle.id, name: vehicle.name, test: id };
  const extra: PlanLine[] = [...chaseLines(ctx.state, owner, vehicle), ...(moving ? moveLines(cv) : [])];
  const plan = vehicleTestPlan(effectiveVehicle(ctx.state, owner, vehicle), 'control', ctrl, driver, { env: 'handling', threshold: def.opposed === 'plain' && !stunt ? null : baseTotal(chk), terrain: chk.terrain });
  if (stunt && plan.roller.kind === 'pilot') ctx.fail('The Pilot makes no stunts');
  // Something crazy: the Edge is spent, with its dice (R5 p. 180).
  const roll = rollPlan(ctx, owner, vehicle, plan, { label: def.label, info, modifier: p.modifier, explode: stunt?.benefit === 'crazy' || p.explode, extra, quality: { chaseAction: stunt ? 'stunt' : id, atSpeed: true } });
  spend();
  if (yes) c.approvals = c.approvals!.filter((a) => a !== yes);
  checkGlitch(ctx, cv, vehicle, roll);
  const { entry, ...out } = roll;

  if (def.opposed && target) {
    const t = target;
    const hidden = gm || !!t.cv.hidden;
    const tDriver = driverOf(ctx.state, t.owner, t.vehicle);
    const tPlan = vehicleTestPlan(effectiveVehicle(ctx.state, t.owner, t.vehicle), 'control', controllerInfo(ctx.state, tDriver), tDriver, { env: 'handling', threshold: def.opposed === 'plain' ? null : 0, terrain: def.opposed === 'plain' ? 0 : terrainOf(c, t.cv) });
    const plus: PlanLine[] = [];
    if (id === 'switchSix' && placeOf(t.cv.role === 'pursuer' ? t.cv : cv)) plus.push({ label: 'range', value: Math.abs(placeOf(t.cv.role === 'pursuer' ? t.cv : cv)) });
    if (id === 'capsize' && speedClass(t.vehicle) !== 'water') plus.push({ label: tk('Not a vessel'), value: 2 });
    const opp = rollOpposed(ctx, t.owner, t.vehicle, tPlan, def.label, { vehicleId: t.vehicle.id, name: t.vehicle.name, test: id }, plus);
    checkGlitch(ctx, t.cv, t.vehicle, opp);
    const { net, short } = opposedNet(roll.hits, plan.threshold ?? 0, opp.hits, tPlan.threshold ?? 0);
    const vinfo: VehicleRollInfo = { ...info, ...(plan.threshold !== null ? { threshold: plan.threshold } : {}), opposed: opp.hits, net, success: net > 0 };
    if (entry.roll) entry.roll.vehicle = vinfo;
    if (stunt) stuntEnds(ctx, c, x, stunt, net > 0);
    if (net > 0) wins(ctx, w, x, t, id, net, p, hidden);
    else {
      note(ctx, tk('{vehicle} fails: {action}, against {target}.'), { vehicle: name, action, target: biName(t.vehicle) }, hidden);
      if (id === 'pit' && short) slow(ctx, x, short, hidden);
    }
    return { ...out, vehicle: vinfo };
  }

  const net = roll.vehicle?.net ?? 0;
  if (stunt) stuntEnds(ctx, c, x, stunt, net >= 0);
  if (id === 'strafe') turnOf(cv).strafed = true;
  if (id === 'fallingLeaf' && (roll.glitch || roll.critGlitch)) {
    loseControl(c, cv);
    c.pending.push({ id: uid('chp'), chaseVehicleId: cv.id, threshold: vehicleStats(vehicle).handling, terrain: 0, onFail: 'stall', ...(roll.critGlitch ? { dice: -4 } : {}), reason: { t: tk('Get out of the stall') } });
  }
  if (net < 0) {
    fails(ctx, c, x, id, -net, person, driver);
    if (id === 'likeAGlove') {
      const dv = r5RamDamage(vehicleStats(vehicle).body, speedOf(cv) + terrain!);
      note(ctx, tk('{vehicle} does not fit: it hits something ({dv} DV). The terrain stays the same.'), { vehicle: name, dv }, gm);
      collide(ctx, x, dv, x, { fr: 'Collision', en: 'Collision' }, gm);
    } else note(ctx, tk('{vehicle} fails: {action}.'), { vehicle: name, action }, gm);
  } else succeeds(ctx, w, x, target, id, net, left, p, { terrain, person, driver, more: stunt?.benefit === 'range' ? stunt.rating : 0 });
  return out;
}

interface Stunt { rating: number; benefit: StuntBenefit; target: ChaseUnit | null }
/** The stunt added to a maneuver, or done alone (R5 p. 180). */
function stuntOf(ctx: ActionContext, c: ChaseState, p: ManeuverPayload, id: R5ActionId, target: ChaseUnit | null): Stunt | null {
  const rating = int(p.stunt?.rating, 0, 12);
  if (!rating) {
    if (id === 'stunt') ctx.fail('Choose the rating and the benefit of the stunt');
    return null;
  }
  if (!R5_ACTION[id].test) ctx.fail('A stunt goes with a test');
  const def = STUNT_BENEFITS.find((b) => b.id === p.stunt?.benefit);
  if (!def) return ctx.fail('Choose the rating and the benefit of the stunt');
  if (def.id === 'range' && id !== 'catchUp' && id !== 'breakAway') ctx.fail('Ranges: with a Catch-up or a Break away');
  const at = !def.target ? null : p.stunt?.targetId ? getChaseVehicle(ctx, c, p.stunt.targetId) : target;
  if (def.target && (!at || at.cv.crashed || (!ctx.isGM && at.cv.hidden))) ctx.fail('Choose the target vehicle');
  return { rating, benefit: def.id, target: at };
}
function stuntEnds(ctx: ActionContext, c: ChaseState, x: ChaseUnit, s: Stunt, ok: boolean): void {
  const { cv, vehicle } = x;
  const gm = !!cv.hidden;
  const name = biName(vehicle);
  if (!ok) {
    c.pending.push({ id: uid('chp'), chaseVehicleId: cv.id, threshold: c.maneuver ?? DEFAULT_MANEUVER, terrain: terrainOf(c, cv), dice: -s.rating, onFail: 'crash', reason: { t: tk('Stunt gone wrong (−{n} dice)'), params: { n: s.rating } } });
    note(ctx, tk('{vehicle} misses its stunt: Vehicle Test at −{n} dice, or a crash.'), { vehicle: name, n: s.rating }, gm);
    return;
  }
  const turn = turnOf(cv);
  const label = STUNT_BENEFITS.find((b) => b.id === s.benefit)!.label;
  note(ctx, s.target ? tk('{vehicle} makes a stunt ({n}): {benefit} — {target}.') : tk('{vehicle} makes a stunt ({n}): {benefit}.'), { vehicle: name, n: s.rating, benefit: { t: label }, ...(s.target ? { target: biName(s.target.vehicle) } : {}) }, gm);
  if (s.benefit === 'soak' || s.benefit === 'dodge' || s.benefit === 'social') turn[s.benefit] = Math.min(STUNT_MAX, (turn[s.benefit] || 0) + s.rating);
  // Not more than twice the Handling (R5 p. 180).
  else if (s.benefit === 'handling') turn.handling = Math.min(vehicleStats(vehicle).handling, (turn.handling || 0) + s.rating);
  else if (s.benefit === 'slow') turnOf(s.target!.cv).speed = (s.target!.cv.turn?.speed || 0) + s.rating;
  else if (s.benefit === 'loosen') cutHandling(ctx, s.target!, s.rating, cv, c, gm || !!s.target!.cv.hidden);
}
/** What a failed maneuver costs, besides itself. */
function fails(ctx: ActionContext, c: ChaseState, x: ChaseUnit, id: R5ActionId, short: number, person: Actor | null, driver: Actor | null): void {
  const { cv, vehicle } = x;
  if (id === 'clearExit' && driver) {
    getOut(ctx, c, x, driver);
    hurt(ctx, driver, speedOf(cv) * 3, 'S', x, ROAD);
  } else if (id === 'pickup' && person) {
    // Run over: ramming (R5 p. 179; SR5 p. 203: AP −6, the vehicle takes half).
    const dv = r5RamDamage(vehicleStats(vehicle).body, speedOf(cv));
    hurt(ctx, person, dv, 'P', x, RAM, -6);
    collide(ctx, x, Math.ceil(dv / 2), x, RAM, !!cv.hidden);
  } else if (id === 'swarm') {
    for (const o of swarmOf(worldOf(ctx.state, c), cv)) turnOf(o).dice = (o.turn?.dice || 0) - short;
  } else if (id === 'leaf') land(ctx, c, x, 0);
}
/** The landing of an aircraft that falls: a Vehicle Test or a crash (R5 p. 178). */
function land(ctx: ActionContext, c: ChaseState, { cv, vehicle }: ChaseUnit, back: number): void {
  c.pending.push({ id: uid('chp'), chaseVehicleId: cv.id, threshold: c.maneuver ?? DEFAULT_MANEUVER, terrain: terrainOf(c, cv), onFail: 'land', ...(back ? { handling: back } : {}), reason: { t: tk('Land in one piece') } });
  note(ctx, tk('{vehicle} comes down: Vehicle Test, or a crash.'), { vehicle: biName(vehicle) }, !!cv.hidden);
}

/** Speed lost to a failed PIT. */
function slow(ctx: ActionContext, { cv, vehicle }: ChaseUnit, n: number, gm: boolean): void {
  const was = cv.speed ?? 0;
  cv.speed = Math.max(0, was - n);
  if (cv.speed !== was) note(ctx, tk('{vehicle} slows down to Speed {n}.'), { vehicle: biName(vehicle), n: cv.speed }, gm);
}

/** A won opposed maneuver. */
function wins(ctx: ActionContext, w: R5World, x: ChaseUnit, t: ChaseUnit, id: R5ActionId, net: number, p: ManeuverPayload, gm: boolean): void {
  const { c } = w;
  const vehicle = biName(x.vehicle);
  const target = biName(t.vehicle);
  if (id === 'cutOff') {
    c.pending.push({ id: uid('chp'), chaseVehicleId: t.cv.id, threshold: net, terrain: terrainOf(c, t.cv), onFail: 'crash', reason: { t: tk('Cut off by {vehicle}'), params: { vehicle } } });
    note(ctx, tk('{vehicle} cuts off {target}: Vehicle Test ({n}) or crash.'), { vehicle, target, n: net + terrainOf(c, t.cv) }, gm);
  } else if (id === 'pit') {
    note(ctx, tk('{vehicle} pushes {target} round.'), { vehicle, target }, gm);
    cutHandling(ctx, t, net, x.cv, c, gm);
  } else if (id === 'ram') {
    // Vehicles of a chase go the same way: head-on is for the GM.
    const side: RamSide = p.side === 'side' || (p.side === 'front' && ctx.isGM) ? p.side : 'behind';
    const { body } = vehicleStats(x.vehicle);
    const speed = ramSpeed(w, x.cv, t.cv, side);
    const own = r5RamDamage(body, speed) + net;
    // Ram plate: one row higher for the other one only (R5 p. 161).
    const dv = r5RamDamage(body, speed, hasRamPlate(x.vehicle)) + net;
    const self = side === 'front' ? own : Math.ceil(own / 2);
    note(ctx, tk('{vehicle} rams {target} {side}: {dv} DV to {target}, {self} DV to itself.'), { vehicle, target, side: { t: RAM_SIDES[side] }, dv, self }, gm);
    collide(ctx, t, dv, x, RAM, gm);
    collide(ctx, x, self, x, RAM, gm);
  } else if (id === 'capsize') {
    t.cv.speed = Math.max(0, (t.cv.speed ?? 0) - net);
    t.cv.accelLoss = (t.cv.accelLoss || 0) + net;
    const vessel = speedClass(t.vehicle) === 'water';
    if (!vessel) {
      t.cv.stuck = { how: 'stalled', round: c.round };
      note(ctx, tk('{vehicle}: the engine of {target} takes in water and stalls.'), { vehicle, target }, gm);
    } else if (t.cv.speed <= 0 && accelOf(t.cv, t.vehicle) <= 0) {
      t.cv.stuck = { how: 'swamped', round: c.round };
      note(ctx, tk('{vehicle} swamps {target}: it is adrift.'), { vehicle, target }, gm);
    } else note(ctx, tk('{vehicle} rocks {target}: Speed and Acceleration −{n}.'), { vehicle, target, n: net }, gm);
  } else if (id === 'switchSix') {
    // The acting vehicle comes out behind its target: at Extreme range, one closer for each net hit.
    const at = Math.max(0, 4 - net);
    const m = x.cv.role === 'pursuer' ? x.cv : t.cv;
    putAt(ctx, w, m, x.cv.role === 'pursuer' ? at : -at, null);
    note(ctx, tk('{vehicle} switches the six: it is now behind {target}, at {range} range.'), { vehicle, target, range: { t: rangeKey(m.range) } }, gm);
  }
}

/** A maneuver that met its threshold. */
function succeeds(ctx: ActionContext, w: R5World, x: ChaseUnit, target: ChaseUnit | null, id: R5ActionId, net: number, left: number, p: ManeuverPayload, o: { terrain?: number; person: Actor | null; driver: Actor | null; more: number }): void {
  const { terrain, person, driver } = o;
  const { c } = w;
  const { cv, vehicle } = x;
  const gm = !!cv.hidden;
  const name = biName(vehicle);
  switch (id) {
    case 'catchUp': case 'breakAway': {
      const n = Math.min(net, left);
      if (n) cv.movedThisTurn = (cv.movedThisTurn || 0) + n;
      // A stunt goes beyond the Acceleration (R5 p. 180).
      shiftAll(ctx, w, x, target?.cv || null, id === 'catchUp' ? 'closer' : 'farther', n + o.more, !!p.pass);
      // Somebody hanging outside holds on against the net hits (R5 p. 179).
      if (id === 'breakAway' && net) for (const who of cv.outside || []) hold(ctx, c, cv, who, net);
      break;
    }
    case 'drift':
      turnOf(cv).move = 1;
      note(ctx, tk('{vehicle} drifts: +1 die to catch up or break away this turn.'), { vehicle: name }, gm);
      break;
    case 'makeHole': {
      const list = followers(c, cv, 50);
      for (const f of list) turnOf(f).terrain = (f.turn?.terrain || 0) - net;
      note(ctx, tk('{vehicle} makes a hole: terrain −{n} this turn for {list}.'), { vehicle: name, n: net, list: list.filter((f) => !f.hidden).map((f) => f.name).join(', ') || '—' }, gm);
      collide(ctx, x, Math.ceil(vehicleStats(vehicle).body / 2) + terrainOf(c, cv), x, { fr: 'Collision', en: 'Collision' }, gm);
      break;
    }
    case 'clearExit':
      if (!driver) break;
      note(ctx, tk('{name} jumps out of {vehicle}, on their feet: one Simple Combat Action this turn.'), { name: driver.name, vehicle: name }, gm);
      getOut(ctx, c, x, driver);
      break;
    case 'pickup':
      if (!person) break;
      boardPerson(ctx, x.owner, vehicle, person);
      note(ctx, tk('{vehicle} picks up {name} without stopping.'), { vehicle: name, name: person.name }, gm);
      break;
    case 'fallingLeaf':
      shiftAll(ctx, w, x, null, 'farther', net, false);
      cv.speed = 0;
      note(ctx, tk('{vehicle} drops out of the sky: Speed 0.'), { vehicle: name }, gm);
      break;
    case 'strafe':
      if (net) turnOf(cv).gun = (cv.turn?.gun || 0) + net;
      note(ctx, tk('{vehicle} lines up its weapons: +{n} dice this turn.'), { vehicle: name, n: net }, gm);
      break;
    case 'swarm': {
      // Teamwork (SR5 p. 49): at most the skill of the one who leads.
      const dice = Math.min(net, driver ? skillRating(driver, vehicleSkillId(vehicle)) : net);
      const list = swarmOf(w, cv);
      if (dice) for (const d of list) turnOf(d).gun = (d.turn?.gun || 0) + dice;
      note(ctx, tk('{vehicle} leads the swarm: +{n} dice to the attacks of {list} this turn.'), { vehicle: name, n: dice, list: list.map((d) => d.name).join(', ') }, gm);
      break;
    }
    case 'leaf':
      land(ctx, c, x, Math.min(net, -vehicleDamageMod(vehicle)));
      break;
    case 'bootleg': {
      if (!net) {
        note(ctx, tk('{vehicle} turns around, but too late to follow.'), { vehicle: name }, gm);
        break;
      }
      delete cv.opposite;
      delete cv.lost;
      putAt(ctx, w, cv, Math.max(0, 5 - net), null);
      note(ctx, tk('{vehicle} turns around and follows, at {range} range.'), { vehicle: name, range: { t: rangeKey(cv.range) } }, gm);
      break;
    }
    case 'likeAGlove': {
      if (p.endRun) {
        for (const o of opponents(c, cv)) if (o.role === 'pursuer') o.lost = true;
        note(ctx, tk('{vehicle} takes a way nobody can follow: the pursuit is over.'), { vehicle: name }, gm);
        break;
      }
      setTerrain(c, terrain!);
      c.road = null;
      note(ctx, tk('{vehicle} goes where it barely fits: terrain +{n}. The others pass a Vehicle Test or fall back 2 ranges.'), { vehicle: name, n: terrain! }, gm);
      for (const o of opponents(c, cv)) c.pending.push({ id: uid('chp'), chaseVehicleId: o.id, threshold: 0, terrain: terrainOf(c, o), onFail: 'gloved', reason: { t: tk('Follow {vehicle} on the new terrain'), params: { vehicle: name } } });
      break;
    }
    case 'shakeUp': {
      turnOf(cv).shaken = true;
      const list = followers(c, cv, 100);
      for (const o of list) turnOf(o).terrain = (o.turn?.terrain || 0) + 1;
      note(ctx, tk('{vehicle} shakes things up: terrain +1 this turn for {list}.'), { vehicle: name, list: list.filter((o) => !o.hidden).map((o) => o.name).join(', ') || '—' }, gm);
      break;
    }
    case 'driveby': {
      const crew = occupantsOf(ctx.state, x.owner, vehicle).filter((a) => a.id !== driverOf(ctx.state, x.owner, vehicle)?.id);
      const to: Record<ActorId, number> = {};
      crew.forEach((a, i) => { to[a.id] = Math.floor(net / crew.length) + (i < net % crew.length ? 1 : 0); });
      turnOf(cv).aid = { total: net, to };
      note(ctx, tk('{vehicle}: driveby, {n} dice for the passengers firing at several targets this turn.'), { vehicle: name, n: net }, gm);
      break;
    }
    case 'discreet': {
      const max = 1 + terrainOf(c, cv);
      cv.notice = Math.min(net, max);
      note(ctx, tk('{vehicle} follows discreetly: threshold +{n} to notice it.'), { vehicle: name, n: cv.notice }, true);
      break;
    }
    case 'crazyIvan':
      turnOf(cv).ivan = net;
      note(ctx, tk('{vehicle} makes sudden turns: threshold −{n} to notice who follows it this turn.'), { vehicle: name, n: net }, gm);
      break;
  }
}

/** A Strength test to stay on the outside of a vehicle. */
function hold(ctx: ActionContext, c: ChaseState, cv: ChaseVehicle, who: ActorId, threshold: number): void {
  const a = ctx.state.actors[who];
  if (!a || c.pending.some((p) => p.personId === who && p.onFail === 'fall' && p.threshold >= threshold)) return;
  c.pending.push({ id: uid('chp'), chaseVehicleId: cv.id, personId: who, threshold, onFail: 'fall', reason: { t: tk('{name}: Strength to hang on'), params: { name: a.name } } });
}
chaseExt.person = (ctx, c, p, opts) => {
  const who = ctx.state.actors[p.personId!];
  const done = () => {
    c.pending = c.pending.filter((x) => x !== p);
  };
  if (!who) {
    done();
    return {};
  }
  if (!ctx.owns(who.id)) ctx.fail('That is not your character');
  const roll = performRoll(ctx, { actorId: who.id, attr: 'STR', label: tk('Strength'), limit: null, modifier: int(opts.modifier, -30, 30), explode: !!opts.explode });
  done();
  const ok = roll.hits >= p.threshold;
  const { cv, owner, vehicle } = getChaseVehicle(ctx, c, p.chaseVehicleId);
  const gm = !!cv.hidden;
  if (p.onFail === 'drop') {
    const w = who.weapons?.find((x) => x.id === p.weaponId);
    if (!ok && w) w.equipped = false;
    note(ctx, ok ? tk('{name} keeps {weapon} in hand.') : tk('{name} loses {weapon} in the impact.'), { name: who.name, weapon: w ? biName(w) : '?' }, gm);
  } else if (ok) note(ctx, tk('{name} hangs on to {vehicle}.'), { name: who.name, vehicle: biName(vehicle) }, gm);
  else {
    cv.outside = (cv.outside || []).filter((id) => id !== who.id);
    note(ctx, tk('{name} falls off {vehicle}!'), { name: who.name, vehicle: biName(vehicle) }, gm);
    hurt(ctx, who, speedOf(cv) * 3, 'P', { cv, owner, vehicle }, ROAD);
  }
  const { entry: _entry, ...out } = roll;
  return { ...out, success: ok };
};

chaseExt.endTurn.push((ctx, c) => {
  if (!isR5(c)) return;
  c.approvals = [];
  for (const cv of c.vehicles) {
    // At the end of every Combat Turn while it moves (R5 p. 179).
    if (!cv.crashed && speedOf(cv) > 0) for (const who of cv.outside || []) hold(ctx, c, cv, who, 1);
    if (cv.stuck?.how === 'pinned' && cv.stuck.round < c.round) {
      delete cv.stuck;
      note(ctx, tk('{vehicle} is no longer pinned.'), { vehicle: cv.name }, !!cv.hidden);
    }
  }
});
chaseExt.resolved = (ctx, c, p, { cv, vehicle }, roll) => {
  const gm = !!cv.hidden;
  const net = roll.vehicle?.net ?? 0;
  const name = biName(vehicle);
  if (p.onFail === 'lost') {
    // Each net hit takes back one range (R5 p. 175).
    if (net >= (p.over || 1)) {
      const back = net - (p.over || 1);
      if (back) putAt(ctx, worldOf(ctx.state, c), cv, movePlace(placeOf(cv), back, 'closer'), null);
      note(ctx, tk('{vehicle} keeps the quarry in sight, at {range} range.'), { vehicle: name, range: { t: rangeKey(cv.range) } }, gm);
    } else {
      cv.lost = true;
      note(ctx, tk('{vehicle} loses the quarry: escaped!'), { vehicle: name }, gm);
    }
    return true;
  }
  if (p.onFail === 'land') {
    if (net >= 0) {
      cv.stuck = { how: 'landed', round: c.round };
      note(ctx, tk('{vehicle} lands in one piece.'), { vehicle: name }, gm);
    } else crash(ctx, c, cv, ctx.state.actors[cv.actorId], vehicle);
    return true;
  }
  if (p.onFail === 'stall') {
    if (net < 0) turnOf(cv).handling = (cv.turn?.handling || 0) + net;
    note(ctx, net < 0 ? tk('{vehicle}: Handling −{n} until the end of the turn.') : tk('{vehicle} comes out of the stall.'), { vehicle: name, n: -net }, gm);
    return true;
  }
  if (p.onFail === 'gloved') {
    if (net >= 0) note(ctx, tk('{vehicle} follows on the new terrain.'), { vehicle: name }, gm);
    else {
      cv.gloved = true;
      const mine = cv.role === 'pursuer' ? [cv] : opponents(c, cv);
      note(ctx, tk('{vehicle} does not follow: 2 ranges lost, −2 dice to catch up or break away until the terrain changes.'), { vehicle: name }, gm);
      for (const m of mine) {
        const place = movePlace(placeOf(m), 2, 'farther');
        const last = lastPlace(worldOf(ctx.state, c).cls(m));
        if (Math.abs(place) > last) {
          m.lost = true;
          note(ctx, tk('{vehicle} loses the quarry: escaped!'), { vehicle: m.name }, !!m.hidden);
        } else putAt(ctx, worldOf(ctx.state, c), m, place, null);
      }
    }
    return true;
  }
  return false;
};

const mod: ServerModule = {
  name: 'chase5',
  actions: {
    // A driver's maneuver. { id (chase vehicle), action: R5ActionId, targetId?, terrain? + endRun? (likeAGlove), side? (ram: 'behind' | 'side',
    // GM 'front'), pass? (catch up past the quarry), modifier?, explode? } → the roll, or { waiting: true } when the GM must say yes first.
    'chase/maneuver': {
      role: 'any',
      handler: (ctx: ActionContext, p: ManeuverPayload = {}) => maneuver(ctx, p),
    },
    // Change Speed (Simple Action, R5 p. 174): up to + Acceleration, or −1, over the Combat Turn. { id, speed }
    'chase/speed': {
      role: 'any',
      handler(ctx: ActionContext, p: { id?: unknown; speed?: unknown } = {}) {
        const c = r5Chase(ctx);
        const x = driven(ctx, c, p.id);
        const st = vehicleStats(x.vehicle);
        const was = x.cv.speed ?? 0;
        const to = int(p.speed, 0, topSpeed(x.cv, x.vehicle), was);
        if (to === was) return { speed: was };
        const turn = turnOf(x.cv);
        if (to > was) {
          const room = accelOf(x.cv, x.vehicle) - (turn.up || 0);
          if (to - was > room) ctx.fail('Speed +{n} at most this turn (Acceleration)', { n: Math.max(0, room) });
          turn.up = (turn.up || 0) + to - was;
        } else {
          if (turn.braked || was - to > 1) ctx.fail('Speed −1 at most per turn');
          turn.braked = true;
        }
        x.cv.speed = to;
        spendSimple(ctx, x.owner, x.vehicle, { t: tk('Change speed — {vehicle}'), params: { vehicle: biName(x.vehicle) } });
        note(ctx, tk('{vehicle} goes to Speed {n}.'), { vehicle: biName(x.vehicle), n: to }, !!x.cv.hidden);
        return { speed: to };
      },
    },
    // GM: yes or no to a change of terrain a driver asks for. { id (approval), ok, extra? (End Run: 0 | 2) }
    'chase/approve': {
      handler(ctx: ActionContext, p: { id?: unknown; ok?: unknown; extra?: unknown } = {}) {
        const c = r5Chase(ctx);
        const a = c.approvals?.find((x) => x.id === str(p.id, 60));
        if (!a) return ctx.fail('Nothing to resolve');
        if (p.ok) {
          a.ok = true;
          if (a.endRun) a.extra = int(p.extra, 0, 2);
        } else c.approvals = c.approvals!.filter((x) => x !== a);
        return {};
      },
    },
    // Somebody in the chase (R5 p. 179). { op, actorId, … }: 'bailout' { withId? } jumps out; 'board' { id (vehicle at Close range) } jumps
    // onto another vehicle; 'in' gets inside from the outside (an opening: the GM or whoever drives it).
    'chase/person': {
      role: 'any',
      handler(ctx: ActionContext, p: { op?: unknown; actorId?: unknown; withId?: unknown; id?: unknown; modifier?: unknown; explode?: unknown } = {}) {
        const c = r5Chase(ctx);
        const who = ctx.state.actors[str(p.actorId, 60)];
        if (!who) return ctx.fail('Character not found');
        const x = rideUnit(ctx, c, who);
        if (!x) return ctx.fail('{name} is in no vehicle of the chase', { name: who.name });
        const vehicle = biName(x.vehicle);
        const gm = !!x.cv.hidden;
        if (p.op === 'in') {
          if (!x.cv.outside?.includes(who.id)) ctx.fail('{name} is not outside a vehicle', { name: who.name });
          if (!mayControl(ctx, x.owner, x.vehicle)) ctx.fail('Someone inside, or the GM, opens the way');
          boardPerson(ctx, x.owner, x.vehicle, who);
          c.pending = c.pending.filter((q) => q.personId !== who.id || q.onFail !== 'fall');
          note(ctx, tk('{name} gets into {vehicle}.'), { name: who.name, vehicle }, gm);
          return {};
        }
        if (!ctx.owns(who.id)) ctx.fail('That is not your character');
        if (controlOf(x.vehicle) === 'rigged' && driverOf(ctx.state, x.owner, x.vehicle)?.id === who.id) ctx.fail('Jumped in: leave the vehicle\'s mind first');
        const leave = (a: Actor) => {
          getOut(ctx, c, x, a);
          x.cv.outside = x.cv.outside?.filter((id) => id !== a.id);
          c.pending = c.pending.filter((q) => q.personId !== a.id || q.onFail !== 'fall');
        };
        if (p.op === 'bailout') {
          const other = p.withId ? ctx.state.actors[str(p.withId, 60)] : null;
          if (p.withId && (!other || rideInChase(ctx.state, other.id)?.id !== x.cv.id)) ctx.fail('{name} is not aboard {vehicle}', { name: other?.name || '?', vehicle });
          const dv = speedOf(x.cv) * 3;
          for (const a of other ? [who, other] : [who]) {
            note(ctx, tk('{name} bails out of {vehicle}: {dv} Stun damage to resist.'), { name: a.name, vehicle, dv }, gm);
            leave(a);
            hurt(ctx, a, dv, 'S', x, ROAD);
          }
          return { damage: dv };
        }
        if (p.op !== 'board') return ctx.fail('Unknown action');
        const to = getChaseVehicle(ctx, c, p.id);
        if (!ctx.isGM && to.cv.hidden) ctx.fail('Target not found');
        if (to.cv.id === x.cv.id || to.cv.crashed || rangeBetween(x.cv, to.cv) !== 'close') ctx.fail('Close range only');
        const threshold = terrainOf(c, to.cv);
        const roll = performRoll(ctx, { actorId: who.id, skillId: 'gymnastics', attr: 'STR', label: tk('Jump onto another vehicle'), modifier: int(p.modifier, -30, 30), explode: !!p.explode });
        const target = biName(to.vehicle);
        leave(who);
        const hidden = gm || !!to.cv.hidden;
        if (roll.hits >= threshold) {
          to.cv.outside = [...(to.cv.outside || []), who.id];
          note(ctx, tk('{name} jumps onto {vehicle} and hangs on.'), { name: who.name, vehicle: target }, hidden);
        } else {
          note(ctx, tk('{name} misses the jump to {vehicle} ({hits} of {n})!'), { name: who.name, vehicle: target, hits: roll.hits, n: threshold }, hidden);
          hurt(ctx, who, speedOf(x.cv) * 3, 'P', x, ROAD);
        }
        const { entry: _entry, ...out } = roll;
        return { ...out, success: roll.hits >= threshold };
      },
    },
    // The driver shares the dice of a Driveby between the passengers. { id, to: { [actorId]: dice } }
    'chase/aid': {
      role: 'any',
      handler(ctx: ActionContext, p: { id?: unknown; to?: unknown } = {}) {
        const c = r5Chase(ctx);
        const x = driven(ctx, c, p.id);
        const aid = x.cv.turn?.aid;
        if (!aid) return ctx.fail('No driveby this turn');
        const crew = occupantsOf(ctx.state, x.owner, x.vehicle).map((a) => a.id);
        const want = (p.to && typeof p.to === 'object' ? p.to : {}) as Record<string, unknown>;
        const to: Record<ActorId, number> = {};
        for (const id of crew) if (want[id]) to[id] = int(want[id], 0, aid.total);
        if (Object.values(to).reduce((n, v) => n + v, 0) > aid.total) ctx.fail('Only {n} dice to share', { n: aid.total });
        aid.to = to;
        return {};
      },
    },
  },
};
export default mod;
