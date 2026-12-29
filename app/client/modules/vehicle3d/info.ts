// Description file of a 3D model (`info` in a vehicle pack, docs/modules/vehicle-packs.md): seats, lights, moving parts.
// Packs may come from strangers and every field is optional: whatever is missing or malformed is left out. Pure (tested
// by tools/test-vehicle-packs.ts).

export type Vec3 = [number, number, number];
export interface VehicleInfo {
  /** Where to look from: name, eye, point looked at (metres, the model's axes: x left, y up, z forward). */
  seats: Array<{ label: string; eye: Vec3; at: Vec3 }>;
  /** Lamps inside: position and strength. */
  lights: Array<{ pos: Vec3; power: number }>;
  /** Moving parts: animation of the model, label to start it and label to go back. */
  acts: Array<{ id: string; on: string; off: string }>;
  /** Pairs of moving parts that cannot both be on. */
  clash: Array<[string, string]>;
  /** Parts that turn with the engines: start of the node's name, its axis in the model, turns per second. */
  spin: Array<{ node: string; axis: 'X' | 'Y' | 'Z'; rate: number }>;
  spinLabel: [string, string] | null;
  /** A part aimed by hand (turret, sensor head). `clip`: only once this moving part is on. */
  aim: { node: string; label: string; min: number; max: number; clip?: string } | null;
  /** Real size of 1 unit of the model, for small drones modelled larger. */
  scale: number;
  /** Flies: the ground is far below. */
  sky: boolean;
  /** Boats: height of the water. */
  water: number | null;
  /** Node → catalogue ids of the vehicles that have it (one model for two vehicles). */
  show: Record<string, string[]>;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown, max = 60): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const num = (v: unknown, max = 1000): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
const text = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 60) : '');
const vec = (v: unknown): Vec3 | null => (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((x) => num(x)) ? [v[0], v[1], v[2]] : null);

export function readInfo(raw: unknown): VehicleInfo {
  const o = obj(raw);
  const out: VehicleInfo = { seats: [], lights: [], acts: [], clash: [], spin: [], spinLabel: null, aim: null, scale: 1, sky: o.sky === true, water: num(o.water) ? o.water : null, show: {} };
  for (const [k, v] of Object.entries(obj(o.seats)).slice(0, 60)) {
    const [eye, at] = [vec(list(v)[0]), vec(list(v)[1])];
    if (text(k) && eye && at && Math.hypot(at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]) > 1e-4) out.seats.push({ label: text(k), eye, at });
  }
  for (const l of list(o.lights, 12)) {
    const pos = vec(l);
    const power = Array.isArray(l) ? l[3] : null;
    if (pos && num(power, 100) && power > 0) out.lights.push({ pos, power });
  }
  for (const a of list(o.acts)) {
    const [id, on, off] = list(a).map(text);
    if (id && on && !out.acts.some((x) => x.id === id)) out.acts.push({ id, on, off: off || on });
  }
  for (const c of list(o.clash)) {
    const [a, b] = list(c).map(text);
    if (a && b && a !== b) out.clash.push([a, b]);
  }
  for (const s of list(o.spin)) {
    const [node, axis, rate] = list(s);
    // The files name Blender's axes, where up is z; in the model up is y.
    const ax = ({ x: 'Z', y: 'X', z: 'Y' } as const)[String(axis) as 'x'];
    if (text(node) && ax && num(rate, 100)) out.spin.push({ node: text(node), axis: ax, rate });
  }
  const [s0, s1] = list(o.spinLabel).map(text);
  if (s0 && s1) out.spinLabel = [s0, s1];
  const aim = obj(o.aim);
  if (text(aim.node) && text(aim.label)) {
    const [a, b] = list(aim.range);
    const ok = num(a, 360) && num(b, 360) && a < b;
    out.aim = { node: text(aim.node), label: text(aim.label), min: ok ? (a as number) : -180, max: ok ? (b as number) : 180, ...(text(aim.clip) ? { clip: text(aim.clip) } : {}) };
  }
  if (num(o.scale, 100) && o.scale > 0) out.scale = o.scale;
  for (const [k, v] of Object.entries(obj(o.show)).slice(0, 60)) out.show[k] = list(v).map((x) => String(x).toLowerCase());
  return out;
}

/** 4.5 → '4.5 m', 0.32 → '32 cm', 0.012 → '12 mm'. */
export function metres(m: number): string {
  if (m < 0.1) return `${Number((m * 1000).toPrecision(2))} mm`;
  if (m < 1) return `${Number((m * 100).toPrecision(2))} cm`;
  return `${m.toFixed(1)} m`;
}
