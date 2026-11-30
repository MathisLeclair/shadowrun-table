// Map drawings (pen strokes, arrows, lines, areas, labels) and the laser pointer: palette, caps, payload validation,
// stroke simplification and hit testing. Pure (no Node or DOM): the maps module (server/modules/20-maps.ts) validates
// with it, the map renderer and MapView draw and erase with it. See docs/modules/maps.md « Drawings ».
import { pointSegmentDistance } from './vision.ts';
import type { DrawingKind, DrawingLayer, MapDrawing } from './types.ts';

/** Marker for the i18n checker: error keys returned here, thrown by the server with ctx.fail(). */
const tk = (s: string): string => s;

/** Neon colours that read well on the dark map (the app's palette): cyan, magenta, amber, green, red, violet, white. */
export const DRAW_COLORS = ['#3fd6d0', '#e0468f', '#e0a63f', '#4fd17a', '#e05c5c', '#9d7ce0', '#e8eef2'] as const;
/** Line widths in screen px at the reference zoom (REF_SCALE px per cell): thin, medium, thick. */
export const DRAW_WIDTHS = [2, 4, 7] as const;
export const DRAW_KINDS: readonly DrawingKind[] = ['pen', 'arrow', 'line', 'rect', 'circle', 'text'];
export const DRAW_LAYERS: readonly DrawingLayer[] = ['party', 'gm'];
/** Kinds that may carry a light fill. */
export const FILLABLE: readonly DrawingKind[] = ['rect', 'circle'];

/** Points of one stroke as sent (before simplification). */
export const MAX_RAW_POINTS = 4000;
/** Points of one stored stroke (after simplification). */
export const MAX_STROKE_POINTS = 400;
/** Drawings on one map, all authors and layers. */
export const MAX_MAP_DRAWINGS = 400;
/** Drawings of one player on one map. */
export const MAX_USER_DRAWINGS = 100;
/** Characters of a label. */
export const MAX_TEXT = 120;
/** Points of one laser chunk. */
export const MAX_LASER_POINTS = 300;
/** A laser stroke stays this long after its last point, then fades over LASER_FADE_MS. */
export const LASER_HOLD_MS = 1600;
export const LASER_FADE_MS = 1400;
/** Ramer–Douglas–Peucker tolerance of a pen stroke, in cells. */
export const SIMPLIFY_TOLERANCE = 0.04;
/** Zoom (px per cell) at which a width is drawn at its nominal size. */
export const REF_SCALE = 32;
/** Points may sit slightly outside the grid (an arrow pointing off the edge). */
const MARGIN = 2;

export type DrawPoint = [number, number];
/** What a client sends to draw (the server adds id, author, layer and time). */
export type DrawingShape = Pick<MapDrawing, 'kind' | 'points' | 'color' | 'width'> & { fill?: boolean; text?: string };

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** A palette colour (case-insensitive), or null. */
export function paletteColor(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return (DRAW_COLORS as readonly string[]).includes(s) ? s : null;
}

/** The nearest allowed width (medium when not a number). */
export function drawWidth(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return DRAW_WIDTHS[1];
  return DRAW_WIDTHS.reduce((best, w) => (Math.abs(w - n) < Math.abs(best - n) ? w : best), DRAW_WIDTHS[1] as number);
}

/** [x, y] in cells, rounded to 0.01 and kept within the map (plus a small margin); null when not two finite numbers. */
export function cleanPoint(p: unknown, map: { width: number; height: number }): DrawPoint | null {
  if (!Array.isArray(p) || p.length < 2) return null;
  const x = Number(p[0]), y = Number(p[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const cx = Math.max(-MARGIN, Math.min(map.width + MARGIN, x));
  const cy = Math.max(-MARGIN, Math.min(map.height + MARGIN, y));
  return [round2(cx), round2(cy)];
}

/** Ramer–Douglas–Peucker: the stroke with the points that change its shape by more than `tol` (cells). */
export function simplifyStroke(points: DrawPoint[], tol = SIMPLIFY_TOLERANCE): DrawPoint[] {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1, far = 0;
    const [ax, ay] = points[a], [bx, by] = points[b];
    for (let i = a + 1; i < b; i++) {
      const d = pointSegmentDistance(points[i][0], points[i][1], ax, ay, bx, by);
      if (d > far) {
        far = d;
        worst = i;
      }
    }
    if (worst > 0 && far > tol) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** A simplified stroke of at most `max` points: the tolerance grows until it fits, then every k-th point is kept. */
export function fitStroke(points: DrawPoint[], max = MAX_STROKE_POINTS): DrawPoint[] {
  let tol = SIMPLIFY_TOLERANCE;
  let out = simplifyStroke(points, tol);
  for (let i = 0; i < 6 && out.length > max; i++) out = simplifyStroke(points, (tol *= 2));
  if (out.length <= max) return out;
  const step = (out.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => out[Math.round(i * step)]);
}

/**
 * Validate a drawing sent by a client: known tool, palette colour, allowed width, points in the map, label length.
 * Pen strokes are simplified. Returns the clean shape, or an error key (English, for ctx.fail()).
 */
export function cleanDrawingShape(raw: unknown, map: { width: number; height: number }): DrawingShape | string {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const kind = DRAW_KINDS.includes(r.kind as DrawingKind) ? (r.kind as DrawingKind) : null;
  if (!kind) return tk('Unknown drawing tool');
  const color = paletteColor(r.color);
  if (!color) return tk('This colour is not in the palette');
  if (!Array.isArray(r.points) || !r.points.length) return tk('Invalid drawing');
  if (r.points.length > MAX_RAW_POINTS) return tk('Too many points in this stroke');
  const pts: DrawPoint[] = [];
  for (const p of r.points) {
    const c = cleanPoint(p, map);
    if (!c) return tk('Invalid drawing');
    pts.push(c);
  }
  const shape: DrawingShape = { kind, color, width: drawWidth(r.width), points: [] };
  if (kind === 'text') {
    const text = typeof r.text === 'string' ? r.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) : '';
    if (!text) return tk('Type a label');
    shape.points = [pts[0]];
    shape.text = text;
    return shape;
  }
  if (kind === 'pen') {
    shape.points = fitStroke(pts.length === 1 ? [pts[0], pts[0]] : pts);
    return shape;
  }
  const a = pts[0], b = pts[pts.length - 1];
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05) return tk('This drawing is too small');
  shape.points = [a, b];
  if (FILLABLE.includes(kind) && r.fill === true) shape.fill = true;
  return shape;
}

/** A stored drawing (saves, imports, duplicated maps) brought to the canonical shape; null when unusable. */
export function normalizeDrawing(raw: unknown, map: { width: number; height: number }, newId: () => string): MapDrawing | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const shape = cleanDrawingShape(r, map);
  if (typeof shape === 'string') return null;
  return {
    id: typeof r.id === 'string' && r.id ? r.id.slice(0, 60) : newId(),
    by: typeof r.by === 'string' && r.by ? r.by.slice(0, 80) : 'gm',
    layer: r.layer === 'gm' ? 'gm' : 'party',
    ...shape,
    ts: Number.isFinite(Number(r.ts)) ? Number(r.ts) : 0,
  };
}

/** Laser chunk points (no simplification: they are never stored), or an error key. */
export function cleanLaserPoints(raw: unknown, map: { width: number; height: number }): DrawPoint[] | string {
  if (!Array.isArray(raw) || !raw.length) return tk('Invalid drawing');
  if (raw.length > MAX_LASER_POINTS) return tk('Too many points in this stroke');
  const out: DrawPoint[] = [];
  for (const p of raw) {
    const c = cleanPoint(p, map);
    if (!c) return tk('Invalid drawing');
    out.push(c);
  }
  return out;
}

/** Circle radius (cells) of a circle drawing: centre to the edge point. */
export const circleRadius = (d: Pick<MapDrawing, 'points'>): number => {
  const [c, e] = d.points;
  return e ? Math.hypot(e[0] - c[0], e[1] - c[1]) : 0;
};

/**
 * Distance (cells) from (x, y) to a drawing's ink: 0 inside a filled area. Labels have no geometry here (their box
 * depends on the font): Infinity, the renderer tests them against the box it drew.
 */
export function drawingDistance(d: Pick<MapDrawing, 'kind' | 'points' | 'fill'>, x: number, y: number): number {
  const p = d.points;
  if (!p.length || d.kind === 'text') return Infinity;
  if (d.kind === 'pen') {
    if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]);
    let best = Infinity;
    for (let i = 1; i < p.length; i++) best = Math.min(best, pointSegmentDistance(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]));
    return best;
  }
  const [a, b] = [p[0], p[p.length - 1]];
  if (d.kind === 'arrow' || d.kind === 'line') return pointSegmentDistance(x, y, a[0], a[1], b[0], b[1]);
  if (d.kind === 'rect') {
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    if (d.fill && x >= x0 && x <= x1 && y >= y0 && y <= y1) return 0;
    return Math.min(
      pointSegmentDistance(x, y, x0, y0, x1, y0), pointSegmentDistance(x, y, x1, y0, x1, y1),
      pointSegmentDistance(x, y, x1, y1, x0, y1), pointSegmentDistance(x, y, x0, y1, x0, y0),
    );
  }
  // circle
  const r = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const dc = Math.hypot(x - a[0], y - a[1]);
  return d.fill && dc <= r ? 0 : Math.abs(dc - r);
}

/** May this user erase this drawing? The GM erases anything; a player only their own (on the party layer). */
export function canErase(d: Pick<MapDrawing, 'by' | 'layer'>, user: { id: string; role: string }): boolean {
  return user.role === 'gm' || (d.by === user.id && d.layer === 'party');
}
