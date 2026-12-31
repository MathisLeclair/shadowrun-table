// Where the weapon mounts of a vehicle sit on its 3D model (`mounts` and `parts` of a vehicle pack,
// docs/modules/vehicle-packs.md). The pack holds the positions, worked out when it was made: nothing is fitted here. Pure:
// the server checks a chosen place with the same code the 3D window shows it with. Packs may come from strangers: whatever
// is malformed is left out.
import { MOUNTS } from './mounts.ts';
import type { VehicleMod } from './types.ts';

export type Point = [number, number, number];
/** The side of the vehicle a place is on: `down` hangs underneath. */
export type PlaceDir = 'up' | 'down' | 'left' | 'right' | 'front' | 'back';
/** Someone stands behind the gun: in a roof hatch, or on a floor behind a post. Metres from the place. */
export type Gunner = { kind: 'hatch'; free: number } | { kind: 'stand'; floor: number; post: number; step?: number; back?: number };
/** Lowest or highest elevation of a gun, one number per 5° of heading from -45° to 45°; null = never in that direction. */
export type Arc = Array<number | null>;

/** A part standing on a place (metres, the model's axes: x left, y up, z forward; `down`: turned half a turn about z). */
export interface MountFit {
  pos: Point;
  /** Legs down to the bodywork: from the part, to the surface, and which way the surface faces. */
  feet: Array<{ from: Point; to: Point; n: Point }>;
  gunner?: Gunner;
  /** Height of the raised edge that closes the gap under a hatch on a curved roof. */
  skirt?: number;
  arc?: Arc;
  max?: Arc;
  /** Same as `arc` once the wheels are up (animation `gear`). */
  air?: Arc;
  /** Height above the ground of a gun hung underneath, while the wheels are down. */
  under?: number;
  /** `<place>/<part>` → lowest elevations while that one is there. */
  near?: Record<string, Arc>;
  /** `<place>/<part>` that would touch it. */
  clash?: string[];
  /** How far moving parts still open with this on them (0…1). */
  stops?: Record<string, number>;
}
export interface MountPlace {
  id: string;
  /** English; the usual ones are in the dictionaries (`place::…`). */
  name: string;
  dir: PlaceDir;
  /** Moving piece of the model it rides on. */
  node?: string;
  /** Carried above the shoulder: from the place to the middle of the back plate. */
  boom?: Point;
  out?: number;
  /** A gun that is part of the model: its nodes. `mounts`: how many mounts it counts for, when it is not sold with the vehicle. */
  own?: { nodes: string[]; mounts: number };
  fits: Record<string, MountFit>;
  /** Why the other parts do not fit (English, `why::…` in the dictionaries). */
  refused: Record<string, string>;
}

/** Shape of an add-on part (parts.json). Metres, from its position. */
export interface MountPart {
  /** Scale of its feet. */
  foot: number;
  gun?: { pivot: Point; axis: Point; muzzle: Point; yaw: [number, number]; pitch: [number, number] };
  manual: boolean;
}

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const isNum = (v: unknown, max = 100): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
const point = (v: unknown): Point | null => (Array.isArray(v) && v.length === 3 && v.every((x) => isNum(x)) ? [v[0], v[1], v[2]] : null);
const text = (v: unknown, max = 80): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const PLACE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const PART_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DIRS: PlaceDir[] = ['up', 'down', 'left', 'right', 'front', 'back'];
/** Headings of the arcs: -45°, -40°… 45°. */
export const ARC_STEPS = 19;
const arcOf = (v: unknown): Arc | undefined => (Array.isArray(v) && v.length === ARC_STEPS && v.every((x) => x === null || isNum(x, 90)) ? (v as Arc) : undefined);

function readGunner(raw: unknown): Gunner | undefined {
  const g = obj(raw);
  if (g.kind === 'hatch') return { kind: 'hatch', free: isNum(g.free, 20) ? Math.max(0, g.free) : 0 };
  if (g.kind !== 'stand' || !isNum(g.floor) || !isNum(g.post, 5)) return undefined;
  return { kind: 'stand', floor: g.floor, post: g.post, ...(isNum(g.step, 5) ? { step: g.step } : {}), ...(isNum(g.back, 5) ? { back: g.back } : {}) };
}

function readFit(raw: Loose, place: Loose, part: string): MountFit | null {
  const pos = point(raw.pos);
  if (!pos) return null;
  const gunner = readGunner(raw.crew ?? place.gunner);
  if (part.endsWith('-manual') && !gunner) return null;
  const arcs = (k: string) => (arcOf(raw[k]) ? { [k]: arcOf(raw[k]) } : {});
  const near = Object.fromEntries(Object.entries(obj(raw.near)).slice(0, 60).flatMap(([k, v]) => (arcOf(v) ? [[k, arcOf(v)!]] : [])));
  const stops = Object.fromEntries(Object.entries(obj(raw.stops)).slice(0, 20).flatMap(([k, v]) => (isNum(v, 1) && v >= 0 ? [[k, v]] : [])));
  const clash = list(raw.clash, 60).map((x) => text(x)).filter(Boolean);
  return {
    pos,
    feet: list(raw.feet, 12).flatMap((f) => {
      const [from, to, n] = [point(obj(f).from), point(obj(f).to), point(obj(f).n)];
      return from && to && n && Math.hypot(...n) > 0.5 ? [{ from, to, n }] : [];
    }),
    ...(part.endsWith('-manual') ? { gunner } : {}), ...(isNum(raw.skirt, 5) && raw.skirt > 0 ? { skirt: raw.skirt } : {}),
    ...arcs('arc'), ...arcs('max'), ...arcs('air'), ...(isNum(raw.under) ? { under: raw.under } : {}),
    ...(Object.keys(near).length ? { near } : {}), ...(clash.length ? { clash } : {}), ...(Object.keys(stops).length ? { stops } : {}),
  };
}

/** Places of a model (its `mounts` file); null when the file is not one. */
export function readPlaces(raw: unknown): MountPlace[] | null {
  const o = obj(raw);
  if (!Array.isArray(o.slots)) return null;
  const out: MountPlace[] = [];
  for (const x of list(o.slots, 60)) {
    const s = obj(x);
    const [id, name, dir] = [text(s.id), text(s.name), s.dir as PlaceDir];
    if (!PLACE_ID_RE.test(id) || !name || !DIRS.includes(dir) || out.some((p) => p.id === id)) continue;
    const node = text(s.node) || text(o.on);
    const boom = point(s.boom);
    const own = obj(s.own);
    const nodes = list(own.node, 20).map((n) => text(n)).filter(Boolean);
    const p: MountPlace = {
      id, name, dir, ...(node ? { node } : {}), ...(boom ? { boom } : {}), ...(isNum(s.out, 5) ? { out: s.out } : {}),
      ...(nodes.length ? { own: { nodes, mounts: isNum(own.mounts, 10) ? own.mounts : 0 } } : {}), fits: {}, refused: {},
    };
    for (const [part, f] of Object.entries(obj(s.fits)).slice(0, 60)) {
      if (!PART_ID_RE.test(part)) continue;
      const fit = readFit(obj(f), s, part);
      if (fit) p.fits[part] = fit;
      else p.refused[part] = text(obj(f).error, 120) || WHY_NOT;
    }
    out.push(p);
  }
  return out;
}

/** The parts of a pack (parts.json). */
export function readParts(raw: unknown): Record<string, MountPart> {
  const out: Record<string, MountPart> = {};
  for (const [id, v] of Object.entries(obj(raw)).slice(0, 200)) {
    if (!PART_ID_RE.test(id)) continue;
    const g = obj(obj(v).gun);
    const [pivot, axis] = [point(g.pivot), point(g.axis)];
    const range = (r: unknown, lo: number, hi: number): [number, number] => {
      const [a, b] = list(r, 2);
      return isNum(a, 180) && isNum(b, 180) && a <= b ? [Math.max(lo, a), Math.min(hi, b)] : [lo, hi];
    };
    const foot = obj(v).foot;
    // Core mounts cover 90° (SR5 p. 461), whatever the part could do.
    out[id] = { foot: isNum(foot, 10) && foot > 0 ? foot : 1, manual: id.endsWith('-manual'), ...(pivot && axis ? { gun: { pivot, axis, muzzle: point(g.muzzle) ?? [0, 0, 0.6], yaw: range(g.yaw, -45, 45), pitch: range(g.pitch, -90, 90) } } : {}) };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Which mount goes where
// ---------------------------------------------------------------------------------------------------------------------

/** The gun that is part of the model stands in for the mount. */
export const OWN_PART = 'own';
/** When the pack gives no reason (the reasons are in its files, in English; the usual ones are in the dictionaries, `why::…`). */
export const WHY_NOT = 'Wrong kind of attachment point';

/** Where a mount is shown. `built`: it is part of the model (sold with the vehicle); its place is then only known when the pack says so. */
export type Placed = { place: MountPlace; part: string; built?: false } | { place: MountPlace | null; part: typeof OWN_PART; built: true };
type Mod = Pick<VehicleMod, 'id' | 'mount' | 'included' | 'place'>;

/**
 * Parts that can stand for a mount, the best first: its own size; for a standard one the small version drones take; a
 * hand-fired mount without room for a gunner anywhere is shown like a remote one.
 */
function partsOf(m: Mod): string[] {
  const { size, manual } = m.mount!;
  const heavy = !!MOUNTS[size].heavy;
  const remote = heavy ? ['mount-heavy'] : ['mount-standard', 'mount-compact'];
  return manual ? [`mount-${heavy ? 'heavy' : 'standard'}-manual`, ...remote] : remote;
}
/** How a mount fits on a place: the part, or why not. */
function fitOn(m: Mod, p: MountPlace, others: Placed[]): { part: string } | { why: string } | { by: MountPlace } {
  // (Too small matters more than taken: freeing the place would not help.)
  const own = p.own?.mounts === MOUNTS[m.mount!.size].units;
  if (others.some((o) => o.place === p) && (own || partsOf(m).some((x) => p.fits[x]))) return { by: p };
  if (own) return { part: OWN_PART };
  let why = '';
  let by: MountPlace | null = null;
  for (const part of partsOf(m)) {
    const f = p.fits[part];
    if (!f) {
      why ||= p.refused[part] || '';
      continue;
    }
    const hit = others.find((o) => o.place && (f.clash?.includes(`${o.place.id}/${o.part}`) || o.place.fits[o.part]?.clash?.includes(`${p.id}/${part}`)));
    if (!hit) return { part };
    by ||= hit.place;
  }
  return by ? { by } : { why: why || WHY_NOT };
}

/** Mounts that are part of the model: those the vehicle is sold with (the pack may say where: `own`). */
function builtIn(mods: Mod[], places: MountPlace[]): Map<string, Placed> {
  const out = new Map<string, Placed>();
  const free = places.filter((p) => p.own && !p.own.mounts);
  for (const m of mods) if (m.included || m.mount!.only) out.set(m.id, { place: (!m.mount!.only && free.shift()) || null, part: OWN_PART, built: true });
  return out;
}
/** …and those whose saved place still works on this model. */
function fixed(mods: Mod[], places: MountPlace[], skip?: string): Map<string, Placed> {
  const out = builtIn(mods, places);
  for (const m of mods) {
    const p = m.place && m.id !== skip && !out.has(m.id) && places.find((x) => x.id === m.place);
    const f = p && fitOn(m, p, [...out.values()]);
    if (p && f && 'part' in f) out.set(m.id, { place: p, part: f.part });
  }
  return out;
}

/**
 * Give each mount its place: the saved one when this model has it, else the first free one that fits, chosen so that as many
 * mounts as possible are shown. A mount that is not in the answer has no place left.
 */
export function placeMounts(mods: VehicleMod[], places: MountPlace[]): Map<string, Placed> {
  const mounts: Mod[] = mods.filter((m) => m.mount);
  const start = fixed(mounts, places);
  const todo = mounts.filter((m) => !start.has(m.id));
  let best: Placed[] | null = null;
  let bestAt: Array<Placed | null> = [];
  let budget = 4000; // more mounts than places: every order would be tried
  const go = (i: number, picked: Array<Placed | null>, on: Placed[]): boolean => {
    if (!best || on.length > best.length) [best, bestAt] = [on, picked];
    if (i === todo.length) return on.length === start.size + todo.length;
    if (on.length + todo.length - i <= best!.length || budget-- <= 0) return false;
    const m = todo[i];
    const ways = places.flatMap((p) => {
      const f = fitOn(m, p, on);
      return 'part' in f ? [{ place: p, part: f.part }] : [];
    });
    const rank = (part: string) => (part === OWN_PART ? -1 : partsOf(m).indexOf(part));
    ways.sort((a, b) => rank(a.part) - rank(b.part)); // (stable: the pack's order of places is kept)
    for (const w of ways) if (go(i + 1, [...picked, w], [...on, w])) return true;
    return go(i + 1, [...picked, null], on);
  };
  go(0, [], [...start.values()]);
  const out = new Map(start);
  todo.forEach((m, i) => bestAt[i] && out.set(m.id, bestAt[i]!));
  return out;
}

export interface PlaceChoice {
  place: MountPlace;
  /** Part shown there, null when it cannot go there. */
  part: string | null;
  /** Why not (English). */
  why?: string;
  /** …or the place of the mount in the way: this one, or one it would touch. */
  by?: MountPlace;
}
/** Every place of the model for one mount. Mounts placed automatically make room; those placed by hand do not. */
export function placeChoices(mods: VehicleMod[], places: MountPlace[], mountId: string): PlaceChoice[] {
  const mounts: Mod[] = mods.filter((m) => m.mount);
  const m = mounts.find((x) => x.id === mountId);
  if (!m || m.included || m.mount!.only) return [];
  const others = [...fixed(mounts, places, m.id).values()];
  return places.map((place) => {
    const f = fitOn(m, place, others);
    return 'part' in f ? { place, part: f.part } : { place, part: null, ...f };
  });
}
/** Nodes of the model's own guns to hide: another mount took their place, or the gun is an option this vehicle does not have. */
export function hiddenGuns(places: MountPlace[], placed: Iterable<Placed>): Map<string, boolean> {
  const all = [...placed];
  const out = new Map<string, boolean>();
  for (const p of places) {
    const on = all.find((x) => x.place === p);
    if (p.own) for (const n of p.own.nodes) out.set(n, on ? on.part !== OWN_PART : p.own.mounts > 0);
  }
  return out;
}
