// Vehicle interiors (maps with `interior`, shared/interiors.ts) drawn as a vehicle seen from above instead of a building:
// a painted body with a rounded nose (the front is the top row), wheels, tinted glass, a dashboard and a steering wheel in
// front of the driver's seat, bucket seats, rubber mats (cars) or diamond plate (cabins), luggage in the trunk; a bike is a
// frame with a saddle. drawDetailedMap (tileart.ts) calls these at its passes; ctx is already scaled to cells. The tiles
// keep their rules (vision.ts): `#` body, `W` glass, `h` seat, `c` cargo, `D` door; furniture the GM adds stays as drawn
// by tileart.
import type { ThemeColors, TileMap } from './renderer.ts';

const PAINTS = ['#5a6b82', '#8a3442', '#3a6a52', '#6a6e74', '#8a7238', '#2c4170', '#9aa0aa', '#4a3f5c'];
const BAGS = ['#3a4a5a', '#5a3a2a', '#2f4a3a', '#4a4440', '#6a5530'];

function hash(x: number, y: number, s = 0): number {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function hexToRgb(hex: string): number[] {
  const n = parseInt(String(hex).replace('#', '').slice(0, 6), 16);
  return Number.isNaN(n) ? [255, 255, 255] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
function tone(hex: string, f: number): string {
  const t = f > 0 ? 255 : 0, k = Math.min(1, Math.abs(f));
  return '#' + hexToRgb(hex).map((v) => Math.round(v + (t - v) * k).toString(16).padStart(2, '0')).join('');
}
function rrect(p: CanvasRenderingContext2D | Path2D, x: number, y: number, w: number, h: number, r: number | number[]): void {
  const [tl, tr, br, bl] = (Array.isArray(r) ? r : [r, r, r, r]).map((v) => Math.max(0, Math.min(v, w / 2, h / 2)));
  p.moveTo(x + tl, y);
  p.lineTo(x + w - tr, y);
  p.arcTo(x + w, y, x + w, y + tr, tr);
  p.lineTo(x + w, y + h - br);
  p.arcTo(x + w, y + h, x + w - br, y + h, br);
  p.lineTo(x + bl, y + h);
  p.arcTo(x, y + h, x, y + h - bl, bl);
  p.lineTo(x, y + tl);
  p.arcTo(x, y, x + tl, y, tl);
  p.closePath();
}
const strHash = (s: string): number => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};

/** What tileart needs to hand over to the vehicle painter at each pass. */
export interface VehicleArt {
  /** Bikes have no body cells: the whole frame is drawn here. */
  bike: boolean;
  /** Before the floors: road under a bike, wheels, the painted body. */
  body(): void;
  /** Should the ground pass paint this cell (cabin floor), or leave the body showing? */
  hasFloor(x: number, y: number): boolean;
  floorCell(x: number, y: number): void;
  /** Should the grid be drawn on this cell? */
  gridCell(x: number, y: number): boolean;
  seats(): void;
  cargo(x: number, y: number): void;
  /** After the furniture, instead of the building walls and windows: glass, trim, bulkheads, dashboard, lights. */
  shell(): void;
}

export function vehicleArt(ctx: CanvasRenderingContext2D, map: TileMap, S: number, th: ThemeColors): VehicleArt {
  const w = map.width, h = map.height;
  const T = (x: number, y: number): string => (x < 0 || y < 0 || x >= w || y >= h ? ' ' : (map.tiles[y] || '')[x] ?? ' ');
  const px = 1 / S;
  let minx = w, miny = h, maxx = -1, maxy = -1, walls = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = T(x, y);
      if (c === ' ') continue;
      if (c === '#') walls++;
      minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y);
    }
  if (maxx < 0) { minx = 0; miny = 0; maxx = w - 1; maxy = h - 1; }
  const bike = walls === 0;
  const bw = maxx - minx + 1, bh = maxy - miny + 1;
  const cabin = bw >= 6;
  const paint = PAINTS[strHash(map.interior?.vehicleId || map.tiles.join('')) % PAINTS.length];
  const leather = th.fabric;
  const hull = (c: string) => c === '#' || c === 'W' || c === 'D';
  /** A body cell on the outside (a void or the map edge next to it). */
  const outer = (x: number, y: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => T(x + dx, y + dy) === ' ');
  /** The cabin: anything that is not body, glass or a door. */
  const inside = (x: number, y: number) => {
    const c = T(x, y);
    return c !== ' ' && !hull(c);
  };
  /** Where the cabin is from a glass / body cell: 0 below (windshield), 1 left, 2 above (rear window), 3 right; -1 none. */
  const cabinSide = (x: number, y: number): number => (inside(x, y + 1) ? 0 : inside(x - 1, y) ? 1 : inside(x, y - 1) ? 2 : inside(x + 1, y) ? 3 : -1);

  // Body outline: inset on the sides so the wheels show; nose (top) rounder than the tail.
  const sideInset = 0.16, endInset = 0.05;
  const bx = minx + sideInset, by = miny + endInset, bW = bw - sideInset * 2, bH = bh - endInset * 2;
  const nose = cabin ? 0.75 : 1.15, tail = cabin ? 0.3 : 0.65;
  const outline = new Path2D();
  rrect(outline, bx, by, bW, bH, [nose, nose, tail, tail]);

  const shadow = (blur: number, off: number, a: number) => {
    ctx.shadowColor = `rgba(0,0,0,${a})`;
    ctx.shadowBlur = Math.max(1, S * blur);
    ctx.shadowOffsetX = S * off * 0.5;
    ctx.shadowOffsetY = S * off;
  };
  const noShadow = () => {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  };
  const fillRR = (x: number, y: number, ww: number, hh: number, r: number | number[], color: string | CanvasGradient) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    rrect(ctx, x, y, ww, hh, r);
    ctx.fill();
  };
  const line = (x1: number, y1: number, x2: number, y2: number, color: string, lw: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const glow = (x: number, y: number, r: number, color: string, blur: number) => {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = S * blur;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  const tire = (x: number, y: number, tw: number, thh: number) => {
    fillRR(x, y, tw, thh, Math.min(tw, thh) * 0.35, '#1e2126');
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    for (let k = 1; k < 6; k++) ctx.fillRect(x, y + (thh * k) / 6, tw, Math.max(px, 0.02));
  };

  // ---------------------------------------------------------------------------------------------------------------------
  // Bike: road under it, tires, the frame and tank (the saddle comes with the seats, the panniers with the cargo)
  // ---------------------------------------------------------------------------------------------------------------------
  const cx = minx + bw / 2;
  const bikeBody = () => {
    ctx.fillStyle = '#101216';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(224,166,63,0.18)';
    for (let y = 0; y < h; y += 1) ctx.fillRect(cx - 1.35, y + 0.1, 0.05, 0.5);
    shadow(0.25, 0.1, 0.6);
    tire(cx - 0.11, miny + 0.02, 0.22, 0.62);
    tire(cx - 0.13, maxy + 0.3, 0.26, 0.66);
    fillRR(cx - 0.2, miny + 0.55, 0.4, bh - 0.75, 0.2, tone(paint, -0.25));
    noShadow();
    const g = ctx.createLinearGradient(cx - 0.2, 0, cx + 0.2, 0);
    g.addColorStop(0, tone(paint, -0.3)); g.addColorStop(0.5, tone(paint, 0.25)); g.addColorStop(1, tone(paint, -0.3));
    fillRR(cx - 0.17, miny + 0.62, 0.34, 0.5, 0.16, g);
    line(cx, miny + 0.66, cx, miny + 1.06, 'rgba(255,255,255,0.25)', 0.025);
  };
  const bikeShell = () => {
    // fairing and windscreen, handlebars with grips and mirrors, headlight and tail light
    shadow(0.12, 0.05, 0.5);
    ctx.fillStyle = tone(paint, -0.1);
    ctx.beginPath();
    ctx.moveTo(cx - 0.34, miny + 0.62);
    ctx.quadraticCurveTo(cx, miny - 0.05, cx + 0.34, miny + 0.62);
    ctx.closePath();
    ctx.fill();
    noShadow();
    ctx.fillStyle = 'rgba(92,200,255,0.35)';
    ctx.beginPath();
    ctx.moveTo(cx - 0.22, miny + 0.58);
    ctx.quadraticCurveTo(cx, miny + 0.14, cx + 0.22, miny + 0.58);
    ctx.closePath();
    ctx.fill();
    line(cx - 0.46, miny + 0.78, cx + 0.46, miny + 0.78, '#16181c', 0.07);
    line(cx - 0.46, miny + 0.78, cx - 0.34, miny + 0.78, '#2a2d33', 0.1);
    line(cx + 0.34, miny + 0.78, cx + 0.46, miny + 0.78, '#2a2d33', 0.1);
    glow(cx - 0.42, miny + 0.66, 0.05, '#9aa6b6', 0);
    glow(cx + 0.42, miny + 0.66, 0.05, '#9aa6b6', 0);
    glow(cx, miny + 0.12, 0.07, '#fff1c8', 0.5);
    glow(cx, maxy + 0.96, 0.05, '#ff3b4a', 0.4);
  };

  // ---------------------------------------------------------------------------------------------------------------------
  // Car / cabin
  // ---------------------------------------------------------------------------------------------------------------------
  const body = () => {
    if (bike) return bikeBody();
    // wheels at the corners (a second rear axle on long trucks), half hidden under the body
    const tw = 0.27, tl = Math.min(1.1, Math.max(0.7, bh * 0.13));
    const axles = [miny + Math.min(1.1, bh * 0.12), maxy + 1 - Math.min(1.3, bh * 0.16) - tl];
    if (bh >= 11) axles.push(axles[1] - tl - 0.15);
    shadow(0.2, 0.08, 0.55);
    for (const ay of axles) {
      tire(minx + 0.01, ay, tw, tl);
      tire(maxx + 1 - tw - 0.01, ay, tw, tl);
    }
    // painted body, side-lit
    ctx.fillStyle = paint;
    ctx.fill(outline);
    noShadow();
    const g = ctx.createLinearGradient(bx, 0, bx + bW, 0);
    g.addColorStop(0, tone(paint, -0.45));
    g.addColorStop(0.18, tone(paint, 0.08));
    g.addColorStop(0.5, paint);
    g.addColorStop(0.82, tone(paint, 0.04));
    g.addColorStop(1, tone(paint, -0.5));
    ctx.fillStyle = g;
    ctx.fill(outline);
    ctx.save();
    ctx.clip(outline);
    // panel lines: the hood and trunk seams, a sheen along the flanks
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 0.03;
    ctx.beginPath();
    ctx.moveTo(bx + 0.2, miny + 0.08); ctx.lineTo(bx + bW - 0.2, miny + 0.08);
    ctx.moveTo(bx + 0.2, maxy + 0.92); ctx.lineTo(bx + bW - 0.2, maxy + 0.92);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(bx + 0.06, by + nose * 0.6, 0.05, bH - nose * 0.6 - tail * 0.6);
    // hood creases from the nose to the windshield, a grille at the front
    let hoodEnd = miny;
    while (hoodEnd <= maxy && [...Array(bw).keys()].every((i) => T(minx + i, hoodEnd) === '#')) hoodEnd++;
    if (hoodEnd - miny >= 1) {
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 0.03;
      ctx.beginPath();
      ctx.moveTo(bx + bW * 0.3, by + 0.3); ctx.lineTo(bx + bW * 0.33, hoodEnd - 0.05);
      ctx.moveTo(bx + bW * 0.7, by + 0.3); ctx.lineTo(bx + bW * 0.67, hoodEnd - 0.05);
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(bx + bW * 0.3, by + 0.02, bW * 0.4, 0.09);
      ctx.fillStyle = rgba(th.accent, 0.5);
      ctx.fillRect(bx + bW * 0.48, by + 0.13, bW * 0.04, hoodEnd - by - 0.25);
    }
    ctx.restore();
    ctx.strokeStyle = tone(paint, 0.3);
    ctx.lineWidth = Math.max(px, 0.03);
    ctx.stroke(outline);
  };

  const hasFloor = (x: number, y: number): boolean => !bike && (inside(x, y) || (T(x, y) === 'D' && !outer(x, y)));
  const floorCell = (x: number, y: number) => {
    ctx.save();
    ctx.clip(outline);
    if (cabin) {
      // diamond plate
      ctx.fillStyle = '#23272d';
      ctx.fillRect(x, y, 1 + px, 1 + px);
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      for (let j = 0; j < 4; j++)
        for (let i = 0; i < 4; i++) {
          const ox = x + (i + 0.5) / 4, oy = y + (j + 0.5) / 4, d = (i + j) % 2 ? 0.05 : -0.05;
          ctx.save();
          ctx.translate(ox, oy);
          ctx.rotate(d > 0 ? 0.8 : -0.8);
          ctx.fillRect(-0.07, -0.018, 0.14, 0.036);
          ctx.restore();
        }
    } else {
      // ribbed rubber mat
      ctx.fillStyle = '#17191d';
      ctx.fillRect(x, y, 1 + px, 1 + px);
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      for (let k = 0; k < 8; k++) ctx.fillRect(x + 0.04, y + k * 0.125 + 0.04, 0.92, 0.04);
    }
    ctx.restore();
  };
  const gridCell = (x: number, y: number): boolean => !bike && inside(x, y);

  const seats = () => {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (T(x, y) !== 'h') continue;
        if (bike) {
          shadow(0.1, 0.04, 0.5);
          fillRR(cx - 0.16, y + 0.06, 0.32, 0.88, [0.12, 0.12, 0.16, 0.16], tone(leather, -0.25));
          noShadow();
          fillRR(cx - 0.12, y + 0.12, 0.24, 0.76, 0.1, tone(leather, 0.05));
          line(cx, y + 0.2, cx, y + 0.8, 'rgba(0,0,0,0.3)', 0.015);
          continue;
        }
        // bucket seat facing the front: shell, side bolsters, cushion with stitching, backrest, headrest, belt
        shadow(0.12, 0.05, 0.5);
        fillRR(x + 0.13, y + 0.1, 0.74, 0.82, [0.22, 0.22, 0.14, 0.14], tone(leather, -0.38));
        noShadow();
        fillRR(x + 0.16, y + 0.14, 0.13, 0.5, 0.06, tone(leather, -0.08));
        fillRR(x + 0.71, y + 0.14, 0.13, 0.5, 0.06, tone(leather, -0.08));
        fillRR(x + 0.3, y + 0.15, 0.4, 0.42, 0.08, tone(leather, 0.08));
        ctx.strokeStyle = 'rgba(0,0,0,0.28)';
        ctx.lineWidth = 0.014;
        ctx.beginPath();
        ctx.moveTo(x + 0.43, y + 0.18); ctx.lineTo(x + 0.43, y + 0.54);
        ctx.moveTo(x + 0.57, y + 0.18); ctx.lineTo(x + 0.57, y + 0.54);
        ctx.stroke();
        fillRR(x + 0.18, y + 0.6, 0.64, 0.2, 0.08, tone(leather, -0.18));
        fillRR(x + 0.35, y + 0.78, 0.3, 0.1, 0.05, tone(leather, -0.02));
        line(x + 0.78, y + 0.66, x + 0.32, y + 0.24, 'rgba(10,10,12,0.55)', 0.035);
      }
  };

  const cargo = (x: number, y: number) => {
    if (bike) {
      // rack and two panniers hanging on the sides
      shadow(0.1, 0.05, 0.5);
      fillRR(cx - 0.48, y + 0.1, 0.26, 0.62, 0.08, '#24272c');
      fillRR(cx + 0.22, y + 0.1, 0.26, 0.62, 0.08, '#24272c');
      noShadow();
      fillRR(cx - 0.16, y + 0.12, 0.32, 0.5, 0.05, '#1a1c20');
      line(cx - 0.12, y + 0.24, cx + 0.12, y + 0.24, 'rgba(255,255,255,0.12)', 0.02);
      line(cx - 0.12, y + 0.42, cx + 0.12, y + 0.42, 'rgba(255,255,255,0.12)', 0.02);
      return;
    }
    ctx.save();
    ctx.clip(outline);
    // trunk liner, then a bag or a case now and then
    fillRR(x + 0.03, y + 0.03, 0.94, 0.94, 0.06, '#121418');
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let k = 0; k < 6; k++) ctx.fillRect(x + 0.06, y + 0.1 + k * 0.15, 0.88, 0.03);
    ctx.restore();
    const k = hash(x, y, 4);
    if (k < 0.45) {
      const col = BAGS[Math.floor(hash(x, y, 5) * BAGS.length)];
      shadow(0.1, 0.04, 0.5);
      fillRR(x + 0.14, y + 0.24, 0.72, 0.46, 0.2, col);
      noShadow();
      line(x + 0.2, y + 0.38, x + 0.8, y + 0.38, 'rgba(255,255,255,0.2)', 0.02);
      fillRR(x + 0.42, y + 0.18, 0.16, 0.1, 0.04, tone(col, -0.4));
    } else if (k < 0.75) {
      shadow(0.1, 0.04, 0.5);
      fillRR(x + 0.18, y + 0.16, 0.64, 0.66, 0.05, '#3a3f47');
      noShadow();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 0.02;
      ctx.strokeRect(x + 0.24, y + 0.22, 0.52, 0.54);
      fillRR(x + 0.42, y + 0.14, 0.16, 0.06, 0.02, '#16181c');
    }
  };

  const shell = () => {
    if (bike) return bikeShell();
    ctx.save();
    ctx.clip(outline);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const c = T(x, y);
        const side = c === 'W' ? cabinSide(x, y) : -1;
        if (side >= 0) {
          // tinted glass on the half toward the cabin, a reflection streak
          ctx.save();
          ctx.translate(x + 0.5, y + 0.5);
          ctx.rotate([0, Math.PI / 2, Math.PI, -Math.PI / 2][side]);
          const front = side === 0 || side === 2;
          const y0 = front ? -0.28 : 0.16, y1 = 0.42;
          const g = ctx.createLinearGradient(0, y0, 0, y1);
          g.addColorStop(0, '#0c1f2b');
          g.addColorStop(1, '#1f4d63');
          ctx.fillStyle = g;
          ctx.fillRect(-0.5, y0, 1 + px, y1 - y0);
          ctx.strokeStyle = 'rgba(200,240,255,0.16)';
          ctx.lineWidth = 0.05;
          ctx.beginPath();
          ctx.moveTo(-0.3 + hash(x, y, 1) * 0.3, y1 - 0.05); ctx.lineTo(-0.1 + hash(x, y, 1) * 0.3, y0 + 0.05);
          ctx.stroke();
          ctx.restore();
        } else if (c === '#' && ((inside(x, y - 1) && inside(x, y + 1)) || (inside(x - 1, y) && inside(x + 1, y)))) {
          // bulkhead between two compartments: a thick panel along the run
          const hz = inside(x, y - 1) && inside(x, y + 1);
          ctx.save();
          ctx.translate(x + 0.5, y + 0.5);
          if (!hz) ctx.rotate(Math.PI / 2);
          ctx.fillStyle = tone(paint, -0.55);
          ctx.fillRect(-0.5, -0.17, 1 + px, 0.34);
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.fillRect(-0.5, -0.17, 1 + px, 0.04);
          ctx.restore();
        }
      }
    // trim and a soft LED strip where the body meets the inside
    const trim = new Path2D();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!hull(T(x, y)) || (T(x, y) === 'D' && !outer(x, y))) continue;
        if (inside(x, y - 1)) { trim.moveTo(x, y); trim.lineTo(x + 1, y); }
        if (inside(x, y + 1)) { trim.moveTo(x, y + 1); trim.lineTo(x + 1, y + 1); }
        if (inside(x - 1, y)) { trim.moveTo(x, y); trim.lineTo(x, y + 1); }
        if (inside(x + 1, y)) { trim.moveTo(x + 1, y); trim.lineTo(x + 1, y + 1); }
      }
    ctx.strokeStyle = tone(paint, -0.6);
    ctx.lineWidth = 0.1;
    ctx.stroke(trim);
    ctx.shadowColor = th.glow;
    ctx.shadowBlur = Math.max(1, S * 0.15);
    ctx.strokeStyle = rgba(th.glow, 0.35);
    ctx.lineWidth = Math.max(px, 0.025);
    ctx.stroke(trim);
    noShadow();
    // dashboard along the windshield, gauges and the centre screen
    let wy = -1;
    for (let y = miny; y <= maxy && wy < 0; y++) for (let x = minx; x <= maxx; x++) if (T(x, y) === 'W' && cabinSide(x, y) === 0) wy = y;
    const dashY = wy + 0.74;
    let d0 = -1, d1 = -1;
    if (wy >= 0) for (let x = minx; x <= maxx; x++) if (T(x, wy) === 'W' && cabinSide(x, wy) === 0) { if (d0 < 0) d0 = x; d1 = x + 1; }
    if (d0 >= 0) {
      fillRR(d0 - 0.1, dashY, d1 - d0 + 0.2, 0.3, 0.08, '#111317');
      ctx.fillStyle = rgba(th.glow, 0.55);
      ctx.fillRect((d0 + d1) / 2 - 0.16, dashY + 0.08, 0.32, 0.12);
    }
    ctx.restore();
    // steering wheel in front of the driver's seat
    const ds = map.interior?.driverSeat || (T(minx + 1, miny + 1) === 'h' ? { x: minx + 1, y: miny + 1 } : null);
    if (ds && T(ds.x, ds.y) === 'h') {
      const sx = ds.x + 0.5, sy = ds.y + 0.02;
      glow(sx - 0.12, ds.y - 0.16, 0.03, '#e0a63f', 0.3);
      glow(sx + 0.12, ds.y - 0.16, 0.03, '#3fd6d0', 0.3);
      shadow(0.08, 0.04, 0.6);
      ctx.strokeStyle = '#0b0c0e';
      ctx.lineWidth = 0.07;
      ctx.beginPath();
      ctx.ellipse(sx, sy, 0.24, 0.1, 0, 0, Math.PI * 2);
      ctx.stroke();
      noShadow();
      line(sx - 0.22, sy, sx + 0.22, sy, '#1a1c20', 0.04);
      ctx.fillStyle = '#26292f';
      ctx.beginPath();
      ctx.ellipse(sx, sy, 0.07, 0.045, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // headlights and tail lights
    for (const fx of [bx + Math.max(0.42, nose * 0.5), bx + bW - Math.max(0.42, nose * 0.5)]) {
      glow(fx, by + 0.22, 0.08, '#fff1c8', 0.6);
    }
    for (const fx of [bx + Math.max(0.3, tail * 0.5), bx + bW - Math.max(0.3, tail * 0.5)]) {
      ctx.save();
      ctx.shadowColor = '#ff3b4a';
      ctx.shadowBlur = S * 0.4;
      fillRR(fx - 0.14, by + bH - 0.1, 0.28, 0.06, 0.03, '#ff3b4a');
      ctx.restore();
    }
  };

  return { bike, body, hasFloor, floorCell, gridCell, seats, cargo, shell };
}
