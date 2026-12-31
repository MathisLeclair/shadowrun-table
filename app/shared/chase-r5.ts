// Rigger 5.0's optional « Advanced Driving Rules » for Chase Combat (R5 p. 173-182), switched on per table (house-rules.ts
// OR_ADVANCED_DRIVING) and fixed when a chase starts (`chase.rules`). Pure: who may do what, at which threshold, the range ladder.
// Used by the server (38-chase-r5.ts) and by the action cards. What the book leaves open is marked [open] and listed in
// docs/modules/chase.md.
import { chaseMeters, movedBy, rangeBetween, slowedBy } from './chase.ts';
import { controlOf, isDrone, vehicleDamageMod, vehicleSkillId, vehicleStats, type PlanLine } from './vehicles.ts';
import type { ChaseRange, ChaseState, ChaseVehicle, I18nMessage, SpeedClass, Vehicle } from './types.ts';

const tk = (s: string): string => s;

export const isR5 = (c: Pick<ChaseState, 'rules'> | null | undefined): boolean => c?.rules === 'r5';

// ---------------------------------------------------------------------------------------------------------------------
// Terrain, Speed
// ---------------------------------------------------------------------------------------------------------------------

/** Terrain Modifier, expanded (R5 p. 173). */
export const R5_TERRAINS: Array<{ value: number; label: string; hint: string }> = [
  { value: 0, label: tk('terrain::Open'), hint: tk('Highways, flat plains, open sea, clear sky') },
  { value: 1, label: tk('terrain::Light'), hint: tk('Main streets, rolling hills, docks, intra-city air traffic') },
  { value: 2, label: tk('terrain::Restricted'), hint: tk('Side streets, light woods, light traffic, shallow water, heavy air traffic') },
  { value: 3, label: tk('terrain::Obstructed'), hint: tk('High traffic, low flight over heavy terrain, riptides') },
  { value: 4, label: tk('terrain::Tight'), hint: tk('Back alleys, heavy woods, steep slopes, against the traffic, canyons') },
  { value: 6, label: tk('terrain::Impossible'), hint: tk('Street-level flight through a city, hurricane, inside an office building') },
];

/** Current Speed a vehicle starts a chase with [open: the book gives none, its examples drive at 2]; the GM changes it. */
export const START_SPEED = 2;
export const startSpeed = (v: Partial<Vehicle>): number => Math.min(START_SPEED, Math.max(0, vehicleStats(v).speed));
/** Current Speed, with what others took from it this turn. */
export const speedOf = (cv: ChaseVehicle): number => Math.max(0, (cv.speed ?? START_SPEED) - (cv.turn?.speed || 0) + movedBy(cv));
/** Speed attribute left by the Slow Vehicle spell: the most it can drive at. */
export const topSpeed = (cv: ChaseVehicle, v: Partial<Vehicle>): number => Math.max(0, vehicleStats(v).speed - slowedBy(cv));

/** Speed multiplier by mode of movement (R5 p. 181), when vehicles of different kinds are in the chase. */
export const SPEED_CLASS: Record<SpeedClass, number> = { water: 0.8, ground: 1, rotor: 3, jet: 4 };
/** Rotor and jet are the book's only two kinds of aircraft: rotorcraft, VTOL, airships and flying drones count as rotors, the others as jets. */
export function speedClass(v: Partial<Vehicle>): SpeedClass {
  const skill = vehicleSkillId(v);
  if (skill === 'pilot_watercraft') return 'water';
  if (skill !== 'pilot_aircraft' && skill !== 'pilot_aerospace') return 'ground';
  const s = `${v.categoryEn || ''} ${v.name || ''} ${v.nameEn || ''}`;
  return !isDrone(v) && /fixed|wing|aerospace|suborbital|semiballistic|ltav|lav\b/i.test(s) && !/rotor|copter|vtol|vstol/i.test(s) ? 'jet' : 'rotor';
}
export const isAircraft = (k: SpeedClass): boolean => k === 'rotor' || k === 'jet';

// ---------------------------------------------------------------------------------------------------------------------
// Ranges: one ladder, the quarry at 0, behind it positive, in front of it negative
// ---------------------------------------------------------------------------------------------------------------------

const LADDER: ChaseRange[] = ['close', 'short', 'medium', 'long', 'extreme', 'spotter'];
/** Categories between a pursuer and the quarry; negative: it is in front. Close has no side. */
export const placeOf = (cv: Pick<ChaseVehicle, 'range' | 'front'>): number => {
  const i = Math.max(0, LADDER.indexOf(cv.range || 'medium'));
  return cv.front ? -i : i;
};
export const rangeAt = (place: number): { range: ChaseRange; front: boolean } => ({ range: LADDER[Math.min(LADDER.length - 1, Math.abs(place))], front: place < 0 });
/** Farthest category before the quarry is lost: Spotter for a pursuing aircraft (R5 p. 174). */
export const lastPlace = (k: SpeedClass): number => (isAircraft(k) ? 5 : 4);
/**
 * Where a pursuer ends after `n` categories. Closer: past Close it comes out in front at Short (the example of R5 p. 182), unless
 * `pass` is false; from in front it falls back towards the quarry.
 */
export function movePlace(place: number, n: number, dir: 'closer' | 'farther', pass = false): number {
  if (dir === 'farther') return place < 0 ? place - n : place + n;
  if (place < 0) return pass ? place + n : Math.min(0, place + n);
  return pass ? place - n : Math.max(0, place - n);
}
/** Is `a` ahead of `b` on the road? Only between a pursuer and the quarry. */
export function isAhead(a: ChaseVehicle, b: ChaseVehicle): boolean {
  if (a.role === 'pursuer' && b.role === 'quarry') return !!a.front;
  return a.role === 'quarry' && b.role === 'pursuer' && !b.front;
}
/** Metres along the road, the quarry at 0. */
const roadMeters = (c: ChaseState, cv: ChaseVehicle): number => {
  if (cv.role === 'quarry') return 0;
  const m = chaseMeters(c, cv, { ...cv, id: '', role: 'quarry' }) ?? 0;
  return cv.front ? m : -m;
};
const outOf = (x: ChaseVehicle): boolean => !!(x.crashed || x.lost || x.wrecked);
/** Vehicles that follow `cv` within `max` metres. */
export const followers = (c: ChaseState, cv: ChaseVehicle, max: number): ChaseVehicle[] =>
  c.vehicles.filter((x) => {
    if (x.id === cv.id || outOf(x) || x.opposite) return false;
    const gap = roadMeters(c, cv) - roadMeters(c, x);
    return gap > 0 && gap <= max;
  });

// ---------------------------------------------------------------------------------------------------------------------
// Ramming Damage Table (R5 p. 177)
// ---------------------------------------------------------------------------------------------------------------------

/** `plate`: one row higher (ram plate, R5 p. 161). */
export function r5RamDamage(body: number, speed: number, plate = false): number {
  // No row for 0: only the net hits [open].
  const row = (speed <= 0 ? 0 : speed <= 2 ? 1 : speed <= 4 ? 2 : speed <= 6 ? 3 : speed <= 8 ? 4 : speed <= 10 ? 5 : 6) + (plate ? 1 : 0);
  return Math.ceil(body * RAM_ROWS[Math.min(row, RAM_ROWS.length - 1)]);
}
const RAM_ROWS = [0, 0.5, 1, 2, 3, 5, 10];
export type RamSide = 'behind' | 'side' | 'front';
export const RAM_SIDES: Record<RamSide, string> = { behind: tk('from behind'), side: tk('from the side'), front: tk('head-on') };
/** Speed the ram counts: the difference from behind, the rammer's from the side, the sum head-on; an aircraft's counts three times. */
export function ramSpeed(w: R5World, cv: ChaseVehicle, target: ChaseVehicle, side: RamSide): number {
  const of = (x: ChaseVehicle) => speedOf(x) * (isAircraft(w.cls(x)) ? 3 : 1);
  return side === 'side' ? of(cv) : side === 'front' ? of(cv) + of(target) : Math.abs(of(cv) - of(target));
}

// ---------------------------------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------------------------------

export type R5ActionId =
  | 'catchUp' | 'breakAway' | 'bootleg' | 'cutOff' | 'pit' | 'keepPinned' | 'ram' | 'switchSix' | 'likeAGlove' | 'shakeUp'
  | 'driveby' | 'discreet' | 'crazyIvan' | 'zen' | 'holdTogether'
  | 'drift' | 'makeHole' | 'clearExit' | 'pickup' | 'leaf' | 'fallingLeaf' | 'strafe' | 'swarm' | 'capsize' | 'stunt';

export interface R5ActionDef {
  id: R5ActionId;
  label: string;
  /** What it does, with {n} the hits needed where it says so. */
  text: string;
  page: number;
  cost: 'complex' | 'edge';
  ranges?: ChaseRange[];
  /** Best Speed: the difference is added to the threshold (R5 p. 174). */
  best?: number;
  /** Rolled against the target's driver; `terrain`: both need the terrain first. */
  opposed?: 'terrain' | 'plain';
  target?: boolean;
  /** Changes the terrain: a player asks the GM first (R5 p. 174). */
  approval?: boolean;
  /** Vehicle Test (else: no roll). */
  test?: boolean;
  /** For these vehicles only (default: all). */
  kinds?: SpeedClass[];
  drone?: boolean;
}
const ANY_SIDE: ChaseRange[] = ['short', 'medium'];
export const R5_ACTIONS: R5ActionDef[] = [
  { id: 'catchUp', label: tk('Catch-up'), text: tk('One range closer for each hit over {n}.'), page: 174, cost: 'complex', test: true },
  { id: 'breakAway', label: tk('Break away'), text: tk('One range farther for each hit over {n}.'), page: 174, cost: 'complex', test: true },
  { id: 'cutOff', label: tk('Cut-off'), text: tk('A target behind you. If you win, it passes a Vehicle Test (terrain + net hits) or crashes.'), page: 175, cost: 'complex', ranges: ['short'], opposed: 'terrain', target: true, test: true },
  { id: 'pit', label: tk('PIT'), text: tk('A target in front. Its Handling drops by your net hits this turn: at 0 it is pinned. If you lose, your Speed drops.'), page: 176, cost: 'complex', ranges: ['short'], opposed: 'terrain', target: true, test: true },
  { id: 'ram', label: tk('Ram'), text: tk('It takes the damage of your Body and Speed + net hits; you take half of it, all of it head-on.'), page: 177, cost: 'complex', ranges: ['short'], opposed: 'terrain', target: true, test: true },
  { id: 'keepPinned', label: tk('Keep it pinned'), text: tk('The vehicle you pinned stays pinned next turn.'), page: 177, cost: 'complex' },
  { id: 'switchSix', label: tk('Switch the six'), text: tk('Trade places with a target behind you: you come out behind it, closer for each net hit.'), page: 177, cost: 'complex', opposed: 'plain', target: true, test: true },
  { id: 'likeAGlove', label: tk('Like a glove'), text: tk('Take a harder road. The others pass a Vehicle Test or fall back 2 ranges; if you fail, you hit something.'), page: 176, cost: 'complex', approval: true, test: true },
  { id: 'shakeUp', label: tk('Shake things up'), text: tk('Terrain +1 for everyone following within 100 m, until the end of the turn.'), page: 177, cost: 'complex', approval: true, test: true },
  { id: 'driveby', label: tk('Driveby'), text: tk('Your hits over {n} are dice for the passengers who spray several targets this turn.'), page: 176, cost: 'complex', ranges: ANY_SIDE, best: 2, test: true },
  { id: 'bootleg', label: tk('Bootleg turn'), text: tk('Turn around behind a vehicle going the other way: Extreme range, one closer for each more hit.'), page: 174, cost: 'complex', test: true },
  { id: 'discreet', label: tk('Discreet pursuit'), text: tk('Hits over {n} make you harder to notice.'), page: 176, cost: 'complex', test: true },
  { id: 'crazyIvan', label: tk('Crazy Ivan'), text: tk('Hits over {n} make followers easier to notice.'), page: 175, cost: 'complex', test: true },
  { id: 'drift', label: tk('Drift'), text: tk('+1 die to your Catch-up and Break away tests this turn.'), page: 178, cost: 'complex', best: 2, test: true, kinds: ['ground'] },
  { id: 'makeHole', label: tk('Make a hole'), text: tk('Terrain −1 this turn per hit over {n} for those who follow within 50 m. Your vehicle takes half its Body + the terrain.'), page: 178, cost: 'complex', best: 4, approval: true, test: true, kinds: ['ground'] },
  { id: 'clearExit', label: tk('Clear exit'), text: tk('The driver jumps out on their feet, with one Simple Combat Action. A failure is a bailout.'), page: 178, cost: 'complex', best: 1, test: true, kinds: ['ground'] },
  { id: 'pickup', label: tk('Pickup'), text: tk('Someone on the road gets in without a stop. A failure runs them over.'), page: 179, cost: 'complex', best: 2, test: true },
  { id: 'fallingLeaf', label: tk('Falling leaf'), text: tk('One range farther for each hit over {n}; your Speed falls to 0.'), page: 178, cost: 'complex', best: 2, test: true, kinds: ['jet'] },
  { id: 'strafe', label: tk('Strafe'), text: tk('Hits over {n} are dice for the vehicle\'s weapons this turn. No Catch-up or Break away this turn.'), page: 179, cost: 'complex', ranges: ANY_SIDE, best: 2, test: true, kinds: ['rotor', 'jet'] },
  { id: 'swarm', label: tk('Swarm'), text: tk('Hits over {n} are dice for the weapons of your drones this turn. A failure takes dice from them.'), page: 179, cost: 'complex', ranges: ['close', 'short'], test: true, drone: true },
  { id: 'capsize', label: tk('Capsize'), text: tk('Its Speed and Acceleration drop by your net hits: both at 0, it is swamped.'), page: 179, cost: 'complex', ranges: ['close', 'short'], opposed: 'plain', target: true, test: true, kinds: ['water'] },
  { id: 'stunt', label: tk('Stunt'), text: tk('Its benefit if you make it. If you fail: a Vehicle Test with as many dice less, or a crash.'), page: 180, cost: 'complex', test: true },
  { id: 'leaf', label: tk('Leaf on the wind'), text: tk('An aircraft that falls: hits over {n} give Handling back for the landing.'), page: 178, cost: 'edge', test: true, kinds: ['rotor', 'jet'] },
  { id: 'zen', label: tk('Zen control'), text: tk('Jumped in: the vehicle stays under control this turn, no action.'), page: 177, cost: 'edge' },
  { id: 'holdTogether', label: tk('Hold it together, baby'), text: tk('Jumped in: a vehicle with a full monitor keeps going this turn.'), page: 176, cost: 'edge' },
];
export const R5_ACTION: Record<R5ActionId, R5ActionDef> = Object.fromEntries(R5_ACTIONS.map((a) => [a.id, a])) as Record<R5ActionId, R5ActionDef>;
/** Discreet Pursuit: the closer, the harder (R5 p. 176). */
export const DISCREET_RANGE: Record<ChaseRange, number> = { close: 5, short: 3, medium: 2, long: 1, extreme: 0, spotter: 0 };

/** The chase, with the kind of movement of each vehicle (`cv.pace` in the views: an NPC's sheet is unknown to the players). */
export interface R5World {
  c: ChaseState;
  cls: (cv: ChaseVehicle) => SpeedClass;
  drone?: (cv: ChaseVehicle) => boolean;
}
export interface R5Input {
  target?: ChaseVehicle | null;
  /** Like a Glove: the new terrain. */
  terrain?: number;
  /** Like a Glove as an End Run: what the GM adds (R5 p. 176). */
  endRun?: number;
  /** Rating of the stunt added to it (R5 p. 180). */
  stunt?: number;
}
export type StuntBenefit = 'range' | 'soak' | 'dodge' | 'handling' | 'slow' | 'loosen' | 'social' | 'crazy';
/** Stunt benefits (R5 p. 180). */
export const STUNT_BENEFITS: Array<{ id: StuntBenefit; label: string; target?: boolean }> = [
  { id: 'range', label: tk('ranges gained or lost, beyond the Acceleration') },
  { id: 'soak', label: tk('dice to resist damage to the vehicle') },
  { id: 'dodge', label: tk('hits to avoid an attack') },
  { id: 'handling', label: tk('Handling this turn') },
  { id: 'slow', label: tk('less Speed for another vehicle this turn'), target: true },
  { id: 'loosen', label: tk('less Handling for another vehicle this turn'), target: true },
  { id: 'social', label: tk('dice on one Social Test in front of those who saw it') },
  { id: 'crazy', label: tk('something crazy, with the GM (1 Edge)') },
];
/** No more than this from stunts on one test (R5 p. 180). */
export const STUNT_MAX = 4;
export interface R5Check {
  /** Why it is not possible now. */
  off: I18nMessage | null;
  /** Threshold on top of the terrain. */
  base: PlanLine[];
  terrain: number;
}

const live = (w: R5World): ChaseVehicle[] => w.c.vehicles.filter((x) => !outOf(x));
const mixed = (w: R5World): boolean => new Set(live(w).map((x) => w.cls(x))).size > 1;
/** Speed as others see it: by kind of movement once several kinds are in the chase. */
export const paceOf = (w: R5World, cv: ChaseVehicle): number => speedOf(cv) * (mixed(w) ? SPEED_CLASS[w.cls(cv)] : 1);
/** The Speed term of Catch Up / Break Away: the difference with the other vehicle, nothing for the fastest of all (R5 p. 175). */
export function speedGap(w: R5World, cv: ChaseVehicle, others: ChaseVehicle[]): number {
  const mine = paceOf(w, cv);
  if (live(w).every((x) => x.id === cv.id || paceOf(w, x) <= mine)) return 0;
  // From several at once: the fastest of them [open].
  return Math.round(Math.abs(Math.max(0, ...others.map((x) => paceOf(w, x))) - mine));
}
/** Terrain for one vehicle: the road, what others threw on it this turn, its size (GM, R5 p. 181). */
export const terrainOf = (c: ChaseState, cv: ChaseVehicle): number => Math.max(0, c.terrain + (cv.sizeTerrain || 0) + (cv.turn?.terrain || 0));
/** Vehicles on the other side of the chase that this one can act on. */
export const opponents = (c: ChaseState, cv: ChaseVehicle): ChaseVehicle[] => c.vehicles.filter((x) => x.role !== cv.role && !outOf(x));

/** Handling left this turn, for « pinned » (R5 p. 173): the vehicle's, damage and maneuvers counted. */
export const handlingLeft = (cv: ChaseVehicle, v: Partial<Vehicle>): number => vehicleStats(v).handling + vehicleDamageMod(v) + (cv.turn?.handling || 0);

/** Acceleration left after a Capsize. */
export const accelOf = (cv: ChaseVehicle, v: Partial<Vehicle>): number => Math.max(0, vehicleStats(v).accel - (cv.accelLoss || 0));
/** Drones of the same owner on the same side: a swarm. */
export const swarmOf = (w: R5World, cv: ChaseVehicle): ChaseVehicle[] => w.c.vehicles.filter((x) => x.actorId === cv.actorId && x.role === cv.role && !outOf(x) && !!w.drone?.(x));
/** Is it an action of this kind of vehicle at all? */
export const suits = (w: R5World, cv: ChaseVehicle, def: R5ActionDef): boolean => (!def.kinds || def.kinds.includes(w.cls(cv))) && (!def.drone || !!w.drone?.(cv));

/** Target Size Modifiers (R5 p. 181): dice to hit a vehicle; every 10 seats count as 2 Body. */
export function sizeModifier(v: Partial<Vehicle>): number {
  const { body, seats } = vehicleStats(v);
  if (isDrone(v)) {
    // By the drone's size, in its name or category, else by the Body drones of that size have in the catalogue.
    const s = `${v.categoryEn || ''} ${v.name || ''} ${v.nameEn || ''}`.toLowerCase();
    if (/micro/.test(s)) return -3;
    if (/\bmini|minidrone/.test(s)) return -2;
    if (/small/.test(s)) return -1;
    if (!/medium|large|huge|anthro|missile/.test(s)) {
      if (body <= 0) return -3;
      if (body <= 1) return -2;
      if (body <= 3) return -1;
    }
  }
  const b = body + 2 * Math.floor(seats / 10);
  return b <= 8 ? 0 : b <= 14 ? 1 : b <= 20 ? 2 : 3;
}
/** Lines these rules add to an attack roll: size and Speed of the target, dice of the maneuvers of this turn. */
export function attackLines(c: Pick<ChaseState, 'rules'> | null | undefined, o: {
  /** Vehicle the shooter is in (or whose weapon it is), and the vehicle aimed at. */
  ride: ChaseVehicle | null; target: ChaseVehicle | null; size?: number; mounted?: boolean; multi?: boolean; ranged?: boolean; actorId: string; skill: number;
}): PlanLine[] {
  if (!isR5(c)) return [];
  const out: PlanLine[] = [];
  if (o.target && o.size) out.push({ label: tk('Size of the target'), value: o.size });
  // On foot or from a fixed gun: the vehicle's Speed (R5 p. 181).
  if (o.target && !o.ride && speedOf(o.target)) out.push({ label: tk('Speed of the target'), value: -speedOf(o.target) });
  const turn = o.ride?.turn;
  if (o.mounted && turn?.gun) out.push({ label: tk('Strafe or swarm'), value: turn.gun });
  if (o.mounted && turn?.dice) out.push({ label: tk('Failed swarm'), value: turn.dice });
  const aid = o.multi && o.ranged && !o.mounted ? drivebyDice(o.ride, o.actorId, o.skill) : 0;
  if (aid) out.push({ label: tk('Driveby'), value: aid });
  return out;
}
/** Melee from a moving vehicle (R5 p. 179): its Speed adds to the damage; a weapon mounted on it hits with half its Body for Strength. */
export const meleeSpeed = (c: Pick<ChaseState, 'rules'> | null | undefined, ride: ChaseVehicle | null): number => (isR5(c) && ride && !ride.crashed ? speedOf(ride) : 0);

/** Can this vehicle do it now, and at which threshold? */
export function r5Check(w: R5World, cv: ChaseVehicle, v: Partial<Vehicle>, id: R5ActionId, input: R5Input = {}): R5Check {
  const { c } = w;
  const def = R5_ACTION[id];
  const out: R5Check = { off: null, base: [], terrain: def.opposed === 'plain' ? 0 : terrainOf(c, cv) };
  const no = (t: string, params?: I18nMessage['params']): R5Check => ({ ...out, off: { t, ...(params ? { params } : {}) } });
  const rigged = controlOf(v) === 'rigged';
  const foes = opponents(c, cv);
  const target = input.target || null;
  if (def.best !== undefined) {
    const gap = Math.abs(speedOf(cv) - def.best);
    if (gap) out.base.push({ label: tk('Speed'), value: gap });
  }
  if (input.stunt) out.base.push({ label: tk('Stunt'), value: input.stunt });
  if (!suits(w, cv, def)) return no(tk('Not with this kind of vehicle'));
  if (input.stunt && controlOf(v) === 'auto') return no(tk('The Pilot makes no stunts'));
  if ((id === 'zen' || id === 'holdTogether' || id === 'swarm') && !rigged) return no(tk('Only for a rigger jumped into the vehicle'));
  if (id === 'keepPinned') return c.vehicles.some((x) => x.stuck?.by === cv.id && x.stuck.round < c.round) ? out : no(tk('Nothing to keep pinned'));
  if (cv.opposite && id !== 'bootleg' && id !== 'zen' && id !== 'holdTogether') return no(tk('Going the other way: a bootleg turn first'));
  if (def.ranges || def.target) {
    const fits = (x: ChaseVehicle) => {
      const r = rangeBetween(cv, x);
      return !!r && !x.opposite && (!def.ranges || def.ranges.includes(r));
    };
    const near = target ? foes.filter((x) => x.id === target.id && fits(x)) : foes.filter(fits);
    if (!near.length) return no(def.ranges?.length === 1 ? tk('Short range only') : def.ranges?.includes('close') ? tk('Close or Short range only') : def.ranges ? tk('Short or Medium range only') : tk('Nobody to do it to'));
    if ((id === 'cutOff' || id === 'switchSix') && !near.some((x) => isAhead(cv, x))) return no(tk('The target must be behind you'));
    if (id === 'pit' && !near.some((x) => isAhead(x, cv))) return no(tk('The target must be in front of you'));
  }
  switch (id) {
    case 'drift':
      if (cv.turn?.move) return no(tk('Already done this turn'));
      break;
    case 'makeHole':
      if (!followers(c, cv, 50).length) return no(tk('Nobody follows within 50 m'));
      break;
    case 'clearExit':
      if (controlOf(v) !== 'manual') return no(tk('Only for the one at the wheel'));
      break;
    case 'swarm': {
      // Those with it: the example of R5 p. 180 counts three for four drones.
      const n = swarmOf(w, cv).length - 1;
      if (n < 1) return no(tk('Two of your drones at least'));
      out.base.push({ label: tk('Drones'), value: n });
      break;
    }
    case 'leaf': {
      const down = -vehicleDamageMod(v);
      if (down) out.base.push({ label: tk('damage'), value: down });
      break;
    }
    case 'catchUp': case 'breakAway': {
      if (cv.turn?.strafed) return no(tk('Not after a strafe, this turn'));
      const others = target ? [target] : foes;
      if (!others.length) return no(cv.role === 'quarry' ? tk('Nobody is following') : tk('Nobody to follow'));
      const gap = speedGap(w, cv, others);
      if (gap) out.base.push({ label: tk('Speed'), value: gap });
      break;
    }
    case 'bootleg': {
      if (!cv.opposite || cv.role !== 'pursuer') return no(tk('Only when the target goes the other way'));
      const prey = target || foes[0];
      if (!prey) return no(tk('Nobody to follow'));
      const s = Math.round(paceOf(w, prey));
      if (s) out.base.push({ label: tk('Speed'), value: s });
      break;
    }
    case 'likeAGlove': {
      if (input.terrain !== undefined) {
        if (input.terrain <= c.terrain) return no(tk('Choose a harder terrain than this one'));
        out.terrain = Math.max(0, input.terrain + (cv.sizeTerrain || 0));
        if (input.endRun) out.base.push({ label: tk('End run'), value: input.endRun });
      } else if (c.terrain >= 6) return no(tk('No harder terrain'));
      break;
    }
    case 'shakeUp':
      if (cv.turn?.shaken) return no(tk('Once per Combat Turn'));
      if (!followers(c, cv, 100).length) return no(tk('Nobody follows within 100 m'));
      break;
    case 'discreet':
      if (cv.role !== 'pursuer') return no(tk('For the one who follows'));
      out.base.push(...(DISCREET_RANGE[cv.range || 'medium'] ? [{ label: tk('range'), value: DISCREET_RANGE[cv.range || 'medium'] }] : []));
      break;
    case 'crazyIvan':
      if (cv.role !== 'quarry') return no(tk('For the one who is followed'));
      break;
  }
  return out;
}
export const baseTotal = (x: R5Check): number => x.base.reduce((n, l) => n + l.value, 0);

/**
 * Opposed test with a threshold (R5 p. 182, the cut-off of the example): each side counts its hits over its own threshold, and the
 * acting one must have more. `short`: by how much it fell behind.
 */
export function opposedNet(hits: number, need: number, theirHits: number, theirNeed: number): { net: number; short: number } {
  const mine = hits - need;
  const theirs = Math.max(0, theirHits - theirNeed);
  const net = Math.max(0, mine) - theirs;
  return { net, short: Math.max(0, theirs - mine) };
}
/** Driveby (R5 p. 176): dice for a passenger who fires at several targets, at most their skill (teamwork, SR5 p. 49). */
export const drivebyDice = (cv: ChaseVehicle | null | undefined, actorId: string, skill: number): number => Math.min(Math.max(0, skill), cv?.turn?.aid?.to[actorId] || 0);
/** Dice of a turn on Catch Up / Break Away: −2 after a Like a Glove it could not follow. */
export const moveLines = (cv: ChaseVehicle): PlanLine[] => [
  ...(cv.gloved ? [{ label: tk('Like a glove'), value: -2 }] : []),
  ...(cv.turn?.move ? [{ label: tk('Drift'), value: cv.turn.move }] : []),
];
