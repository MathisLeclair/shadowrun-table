// Which way a vehicle token faces after a move. Pure: the server stores it (`token.facing`, 20-maps), the map turns the
// token along its path with the same rule (client/modules/map/renderer.ts), so it ends exactly on the stored angle.

/** Cells looked at on each side of the point: evens out the zigzag of a grid path. */
const REACH = 1.5;

/** Heading at `at` cells along a path (default: its end), in degrees clockwise, 0 = right. null when the path goes nowhere. */
export function pathHeading(path: ReadonlyArray<readonly number[]>, at = Infinity): number | null {
  const steps: number[] = [];
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const s = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    steps.push(s);
    total += s;
  }
  if (!(total > 0)) return null;
  const point = (d: number): [number, number] => {
    let left = Math.max(0, Math.min(total, d));
    for (let i = 0; i < steps.length; i++) {
      if (steps[i] > 0 && left <= steps[i]) {
        const f = left / steps[i];
        return [path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f];
      }
      left -= steps[i];
    }
    const end = path[path.length - 1];
    return [end[0], end[1]];
  };
  const mid = Math.max(0, Math.min(total, at));
  const [x0, y0] = point(mid - REACH), [x1, y1] = point(mid + REACH);
  if (Math.hypot(x1 - x0, y1 - y0) < 1e-6) return null; // half-way through a U-turn
  return (Math.round((Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI) + 360) % 360;
}

/** From one angle to another by the shorter side (k = 0…1). */
export function turnTowards(from: number, to: number, k: number): number {
  const d = ((((to - from) % 360) + 540) % 360) - 180;
  return from + d * k;
}
