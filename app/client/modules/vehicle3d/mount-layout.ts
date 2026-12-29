// How a weapon mount is put together from the pieces of a pack's parts, and how far its gun may turn before it would hit its
// own vehicle. Pure numbers (metres; x left, y up, z forward, from the part's position), drawn by mount-view.ts and tested by
// tools/test-vehicle-packs.ts.
import { ARC_STEPS } from '../../../shared/mount-places.ts';
import type { MountFit, MountPart, MountPlace, Point } from '../../../shared/mount-places.ts';

/** A piece of a part's model. `to`: a tube one metre long, stretched from `pos` to there. `turn`: half turns about y. */
export interface Piece {
  /** Part file it comes from. */
  lib: string;
  piece: string;
  pos: Point;
  to?: Point;
  turn?: number;
  /** Turns with the gun. */
  gun?: boolean;
  /** Leaf of an open hatch. */
  lid?: boolean;
  /** Painted like the roof around it. */
  roof?: boolean;
}

/** Roof hatch: depth of the step below the roof, where the gun's shelf is, half its opening, opening of its leaves in degrees. */
export const HATCH = { deep: 0.88, shelf: [0, 0.131, 0.47] as Point, open: 0.32, half: 0.404, lid: 130, frame: 0.046 };
const H = 'gunner-hatch';
const P = 'gunner-post';
const B = 'drone-pack';

export function pieces(partId: string, part: MountPart, place: MountPlace, fit: MountFit): Piece[] {
  const gun = (at: Point): Piece[] => {
    const v = part.gun?.pivot ?? [0, 0, 0];
    return [{ lib: partId, piece: 'base', pos: at }, ...(part.gun ? [{ lib: partId, piece: 'yaw', pos: [at[0] + v[0], at[1] + v[1], at[2] + v[2]] as Point, gun: true }] : [])];
  };
  const g = part.manual ? fit.gunner : undefined;
  if (g) {
    const z = g.kind === 'hatch' ? 0 : -(g.back ?? 0.42);
    /** What the gunner stands on, with its foot when it is off the floor. */
    const stand = (y: number, floor: number): Piece[] => [
      { lib: H, piece: 'hatch_step', pos: [0, y, z] },
      ...(y - floor > 0.05 ? [{ lib: H, piece: 'hatch_post', pos: [0, floor, z] as Point, to: [0, y - 0.02, z] as Point }] : []),
    ];
    if (g.kind === 'hatch') {
      return [
        { lib: H, piece: 'hatch_frame', pos: [0, 0, 0], roof: true }, { lib: H, piece: 'hatch_shelf', pos: [0, 0, 0], roof: true }, { lib: H, piece: 'hatch_sleeve', pos: [0, 0, 0], roof: true },
        ...[1, -1].map((s): Piece => ({ lib: H, piece: 'hatch_leaf', pos: [s * HATCH.open, HATCH.frame, 0], turn: s > 0 ? 0 : 1, lid: true, roof: true })),
        ...stand(-HATCH.deep, -g.free), ...gun(HATCH.shelf),
      ];
    }
    return [
      { lib: P, piece: 'post_base', pos: [0, 0, 0] }, { lib: P, piece: 'post_tube', pos: [0, 0.06, 0], to: [0, g.post - 0.02, 0] }, { lib: P, piece: 'post_top', pos: [0, g.post, 0] },
      ...(g.step ? stand(g.floor + g.step, g.floor) : []), ...gun([0, g.post, 0]),
    ];
  }
  if (place.boom) {
    // Above the shoulder: a plate on the back, then a tube up, across and forward.
    const [x, y, z] = place.boom;
    const o = -z - (place.out ?? 0.1);
    const a: Point = [-x, -y - 0.02, o], b: Point = [0, -y - 0.02, o], c: Point = [0, -0.026, o];
    const tube = (pos: Point, to: Point): Piece => ({ lib: B, piece: 'pack_tube', pos, to });
    const joint = (pos: Point): Piece => ({ lib: B, piece: 'pack_joint', pos });
    return [
      { lib: B, piece: 'pack_plate', pos: [-x, -y, -z] }, tube([-x, -y - 0.02, -z - 0.03], a), tube(a, b), tube(b, c), tube(c, [0, -0.026, 0]), joint(a), joint(b), joint(c),
      { lib: B, piece: 'pack_seat', pos: [0, 0, 0] }, ...gun([0, 0, 0]),
    ];
  }
  return gun([0, 0, 0]);
}

/** One gun as it stands: what else is on the vehicle (`<place>/<part>`), and whether the wheels are up. */
export interface GunSpot {
  part: MountPart;
  fit: MountFit;
  down: boolean;
}
/** Lowest and highest safe elevation at a heading (degrees, in the gun's own frame); null when it cannot point there. */
export function limits({ part, fit, down }: GunSpot, yaw: number, others: ReadonlySet<string>, wheelsUp: boolean): [number, number] | null {
  const g = part.gun!;
  if (yaw < g.yaw[0] || yaw > g.yaw[1]) return null;
  const i = Math.min(ARC_STEPS - 1, Math.max(0, (yaw + 45) / 5));
  const lows = [(wheelsUp && fit.air) || fit.arc, ...Object.entries(fit.near ?? {}).filter(([k]) => others.has(k)).map(([, a]) => a)].filter((a) => !!a);
  let [lo, hi] = g.pitch;
  for (const k of new Set([Math.floor(i), Math.ceil(i)])) {
    for (const a of lows) {
      const v = a[k];
      if (v === null) return null;
      lo = Math.max(lo, v);
    }
    hi = Math.min(hi, fit.max?.[k] ?? 90);
  }
  // Hung underneath, « up » is towards the ground: the barrel stops above it.
  if (down && fit.under !== undefined && !(wheelsUp && fit.air)) hi = Math.min(hi, Math.max(lo, (Math.asin(Math.min(1, Math.max(0, (fit.under - 0.02) / 0.75))) * 180) / Math.PI));
  return lo <= hi ? [lo, hi] : null;
}
/** The nearest safe direction to the wanted one. In and out: degrees seen from outside (heading to the left, elevation up). */
export function aimGun(s: GunSpot, yaw: number, pitch: number, others: ReadonlySet<string>, wheelsUp: boolean): { yaw: number; pitch: number } {
  const k = s.down ? -1 : 1;
  const [y0, y1] = s.part.gun!.yaw;
  const want = Math.min(y1, Math.max(y0, yaw * k));
  for (let d = 0; d <= y1 - y0; d++) {
    for (const y of d ? [want - d, want + d] : [want]) {
      const m = limits(s, y, others, wheelsUp);
      if (m) return { yaw: y * k || 0, pitch: Math.min(m[1], Math.max(m[0], pitch * k)) * k || 0 };
    }
  }
  return { yaw: 0, pitch: 0 };
}
