// Vehicle interiors (maps with `interior`, shared/interiors.ts) drawn as a vehicle seen from above instead of a building:
// a painted body with a rounded nose (the front is the top row), wheels, tinted glass, a dashboard and a steering wheel in
// front of the driver's seat, bucket seats, rubber mats (cars) or diamond plate (cabins), luggage in the trunk; a bike is a
// frame with a saddle. drawDetailedMap (tileart.ts) calls these at its passes; ctx is already scaled to cells. The tiles
// keep their rules (vision.ts): `#` body, `W` glass, `h` seat, `c` cargo, `D` door; furniture the GM adds stays as drawn
// by tileart. The vehicle's upgrades (`map.interior.fittings`, shared/interiors.ts vehicleFittings) are drawn too: equipment
// on free floor along the walls (from the back; a car without free floor uses its trunk), harnesses on the seats, hardware
// on the body.
import type { ThemeColors, TileMap } from './renderer.ts';
import type { VehicleFitting } from '/shared/interiors.ts';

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
  const ds = map.interior?.driverSeat || (T(minx + 1, miny + 1) === 'h' ? { x: minx + 1, y: miny + 1 } : null);

  // Upgrades: which ones, and the floor cells the equipment takes (against a side wall, not in front of a door).
  const fit = new Map((bike ? [] : map.interior?.fittings || []).map((f) => [f.kind, f]));
  const has = (k: VehicleFitting) => fit.has(k);
  const nextToDoor = (x: number, y: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => T(x + dx, y + dy) === 'D');
  /** -1 a side wall on the left, 1 on the right, 0 none. */
  const wallSide = (x: number, y: number) => (['#', 'W'].includes(T(x - 1, y)) ? -1 : ['#', 'W'].includes(T(x + 1, y)) ? 1 : 0);
  const slots: Array<{ x: number; y: number }> = [];
  for (const want of ['.', 'c']) {
    if (slots.length || !fit.size) break;
    for (let y = maxy; y >= miny; y--) for (let x = minx; x <= maxx; x++) if (T(x, y) === want && wallSide(x, y) && !nextToDoor(x, y)) slots.push({ x, y });
  }
  const taken = new Set<string>();
  const props: Array<{ kind: VehicleFitting; x: number; y: number; len: number; side: number }> = [];
  for (const [kind, size] of [['medical', 2], ['workshop', 2], ['lifeSupport', 1], ['amenities', 1], ['droneRack', 1]] as const) {
    if (!has(kind)) continue;
    const free = slots.filter((c) => !taken.has(`${c.x},${c.y}`));
    const pair = size === 2 ? free.find((c) => free.some((o) => o.x === c.x && o.y === c.y - 1)) : null;
    const at = pair || free[0];
    if (!at) continue;
    const len = pair ? 2 : 1;
    for (let i = 0; i < len; i++) taken.add(`${at.x},${at.y - i}`);
    props.push({ kind, x: at.x, y: at.y - len + 1, len, side: wallSide(at.x, at.y) });
  }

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
    if (has('tires')) {
      ctx.fillStyle = 'rgba(224,166,63,0.6)';
      ctx.fillRect(x + tw * 0.42, y + 0.06, tw * 0.16, thh - 0.12);
    }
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
    if (has('chameleon')) {
      // chameleon coating: a shifting tint and a hex weave over the paint
      const cg = ctx.createLinearGradient(bx, by, bx + bW, by + bH);
      ['rgba(80,220,200,0.22)', 'rgba(150,90,230,0.18)', 'rgba(90,200,120,0.2)', 'rgba(220,120,200,0.16)'].forEach((c, i, a) => cg.addColorStop(i / (a.length - 1), c));
      ctx.fillStyle = cg;
      ctx.fill(outline);
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 0.015;
      ctx.beginPath();
      for (let j = 0; j * 0.33 < bh + 1; j++)
        for (let i = 0; i * 0.38 < bw + 1; i++) {
          const hx = minx + i * 0.38 + (j % 2) * 0.19, hy = miny + j * 0.33;
          for (let k = 0; k <= 6; k++) {
            const a = (Math.PI / 3) * k + Math.PI / 6;
            const vx = hx + Math.cos(a) * 0.19, vy = hy + Math.sin(a) * 0.19;
            if (k) ctx.lineTo(vx, vy); else ctx.moveTo(vx, vy);
          }
        }
      ctx.stroke();
    }
    if (has('armor')) {
      // bolted armor plates along both flanks
      for (const ax of [bx + 0.02, bx + bW - 0.17]) {
        for (let yy = by + nose * 0.7; yy < by + bH - tail * 0.7 - 0.3; yy += 1) {
          const hh = Math.min(0.92, by + bH - tail * 0.7 - yy);
          fillRR(ax, yy, 0.15, hh, 0.03, tone(paint, -0.35));
          ctx.fillStyle = 'rgba(255,255,255,0.12)';
          ctx.fillRect(ax, yy, 0.15, 0.02);
          ctx.fillStyle = tone(paint, 0.25);
          for (const ry of [yy + 0.1, yy + hh - 0.1]) {
            ctx.beginPath();
            ctx.arc(ax + 0.075, ry, 0.025, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
    if (has('engine') && !cabin && hoodEnd - miny >= 2) {
      // hood scoop over the tuned engine
      const sx0 = bx + bW / 2;
      fillRR(sx0 - 0.3, by + 0.5, 0.6, 0.62, [0.08, 0.08, 0.2, 0.2], tone(paint, -0.5));
      for (let k = 0; k < 4; k++) line(sx0 - 0.2, by + 0.62 + k * 0.12, sx0 + 0.2, by + 0.62 + k * 0.12, 'rgba(0,0,0,0.6)', 0.04);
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
        if (has('crashWeb')) {
          // passenger protection: a padded four-point harness
          ctx.fillStyle = '#b8322f';
          ctx.fillRect(x + 0.37, y + 0.36, 0.07, 0.3);
          ctx.fillRect(x + 0.56, y + 0.36, 0.07, 0.3);
          ctx.fillRect(x + 0.3, y + 0.36, 0.4, 0.07);
          ctx.fillStyle = '#c9ced6';
          ctx.beginPath(); ctx.arc(x + 0.5, y + 0.395, 0.055, 0, Math.PI * 2); ctx.fill();
        } else line(x + 0.78, y + 0.66, x + 0.32, y + 0.24, 'rgba(10,10,12,0.55)', 0.035);
        if (has('screens') && !cabin && ds && y === ds.y) {
          // a screen in the back of each front seat
          ctx.save();
          ctx.shadowColor = th.glow;
          ctx.shadowBlur = S * 0.2;
          fillRR(x + 0.32, y + 0.86, 0.36, 0.07, 0.02, rgba(th.glow, 0.8));
          ctx.restore();
        }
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
    const k = taken.has(`${x},${y}`) ? 1 : hash(x, y, 4);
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

  // ---------------------------------------------------------------------------------------------------------------------
  // Equipment from the upgrades, on the floor cells picked above (`side`: the wall it stands against)
  // ---------------------------------------------------------------------------------------------------------------------
  const cross = (x: number, y: number, r: number) => {
    ctx.fillStyle = '#d23a3a';
    ctx.fillRect(x - r * 0.33, y - r, r * 0.66, r * 2);
    ctx.fillRect(x - r, y - r * 0.33, r * 2, r * 0.66);
  };
  const ledGlow = (color: string, blur: number, draw: () => void) => {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = S * blur;
    draw();
    ctx.restore();
  };
  const drawProp = ({ kind, x, y, len, side }: { kind: VehicleFitting; x: number; y: number; len: number; side: number }) => {
    const wx = side < 0 ? x : x + 1; // the wall edge
    const inward = side < 0 ? 1 : -1;
    if (kind === 'medical') {
      if (len < 2) {
        // trauma kit
        shadow(0.1, 0.04, 0.5);
        fillRR(x + 0.2, y + 0.24, 0.6, 0.5, 0.06, '#e8ebef');
        noShadow();
        fillRR(x + 0.4, y + 0.18, 0.2, 0.08, 0.03, '#8a9099');
        cross(x + 0.5, y + 0.49, 0.13);
        return;
      }
      // stretcher with a blanket, the monitor on the wall
      shadow(0.12, 0.05, 0.5);
      fillRR(x + 0.16, y + 0.08, 0.68, len - 0.16, 0.08, '#596270');
      noShadow();
      fillRR(x + 0.2, y + 0.12, 0.6, len - 0.24, 0.07, '#d9dee5');
      fillRR(x + 0.26, y + 0.16, 0.48, 0.24, 0.09, '#f4f6f8');
      fillRR(x + 0.2, y + 0.88, 0.6, len - 1, 0.06, '#5f8fb8');
      line(x + 0.2, y + 0.98, x + 0.8, y + 0.98, 'rgba(255,255,255,0.35)', 0.03);
      cross(x + 0.5, y + 1.4, 0.14);
      const mx = wx + inward * 0.04 - (side < 0 ? 0 : 0.14);
      fillRR(mx, y + 0.3, 0.14, 0.4, 0.03, '#0d1114');
      ledGlow('#4ef08a', 0.2, () => {
        ctx.strokeStyle = '#4ef08a';
        ctx.lineWidth = 0.02;
        ctx.beginPath();
        const lx = mx + 0.07;
        ctx.moveTo(lx, y + 0.34);
        ctx.lineTo(lx, y + 0.44); ctx.lineTo(lx - 0.04, y + 0.48); ctx.lineTo(lx + 0.04, y + 0.53); ctx.lineTo(lx, y + 0.57); ctx.lineTo(lx, y + 0.66);
        ctx.stroke();
      });
    } else if (kind === 'lifeSupport') {
      // two oxygen bottles strapped to the wall, a hose and a mask
      const tx = wx + inward * 0.27;
      for (const ty of [y + 0.3, y + 0.7]) {
        shadow(0.1, 0.04, 0.5);
        const g = ctx.createRadialGradient(tx - 0.05, ty - 0.05, 0.02, tx, ty, 0.19);
        g.addColorStop(0, '#7fd09a'); g.addColorStop(1, '#2e6e45');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(tx, ty, 0.17, 0, Math.PI * 2); ctx.fill();
        noShadow();
        ctx.fillStyle = '#e8ebef';
        ctx.beginPath(); ctx.arc(tx, ty, 0.07, 0, Math.PI * 2); ctx.fill();
      }
      line(wx, y + 0.5, wx + inward * 0.45, y + 0.5, '#3a3f47', 0.05);
      ctx.strokeStyle = '#9aa0a8';
      ctx.lineWidth = 0.025;
      ctx.beginPath();
      ctx.moveTo(tx, y + 0.37);
      ctx.quadraticCurveTo(tx + inward * 0.45, y + 0.5, tx + inward * 0.42, y + 0.78);
      ctx.stroke();
      ctx.fillStyle = '#e0a63f';
      ctx.beginPath(); ctx.ellipse(tx + inward * 0.42, y + 0.82, 0.09, 0.07, 0, 0, Math.PI * 2); ctx.fill();
    } else if (kind === 'amenities') {
      const level = fit.get('amenities')?.level || 3;
      const x0 = side < 0 ? wx + 0.04 : wx - 0.58;
      if (level <= 2) {
        // a cooler
        shadow(0.1, 0.04, 0.5);
        fillRR(x0 + 0.04, y + 0.2, 0.5, 0.6, 0.08, '#2f6f9a');
        noShadow();
        fillRR(x0 + 0.08, y + 0.26, 0.42, 0.16, 0.05, '#e8ebef');
        return;
      }
      // minibar: cabinet with a wood top, glowing edge, bottles and glasses
      shadow(0.12, 0.05, 0.5);
      fillRR(x0, y + 0.08, 0.54, 0.84, 0.05, '#1b1d22');
      noShadow();
      fillRR(x0 + 0.03, y + 0.11, 0.48, 0.78, 0.04, level >= 5 ? tone(th.wood, 0.25) : th.wood);
      ledGlow('#e0a63f', 0.25, () => {
        ctx.fillStyle = 'rgba(224,166,63,0.8)';
        ctx.fillRect(side < 0 ? x0 + 0.5 : x0, y + 0.12, 0.025, 0.76);
      });
      [['#7a2f3a', 0.25], ['#3f7a4a', 0.42], ['#c9a24a', 0.59]].forEach(([c, oy]) => {
        ctx.fillStyle = c as string;
        ctx.beginPath(); ctx.arc(x0 + 0.17, y + (oy as number), 0.07, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.beginPath(); ctx.arc(x0 + 0.15, y + (oy as number) - 0.02, 0.02, 0, Math.PI * 2); ctx.fill();
      });
      for (const oy of [0.3, 0.6]) {
        ctx.strokeStyle = 'rgba(220,240,255,0.6)';
        ctx.lineWidth = 0.02;
        ctx.beginPath(); ctx.arc(x0 + 0.37, y + oy, 0.06, 0, Math.PI * 2); ctx.stroke();
      }
    } else if (kind === 'workshop') {
      // workbench along the wall: steel top, vise, tools, a red toolbox
      const x0 = side < 0 ? wx + 0.04 : wx - 0.6;
      shadow(0.12, 0.05, 0.5);
      fillRR(x0, y + 0.08, 0.56, len - 0.16, 0.04, '#3a3f47');
      noShadow();
      fillRR(x0 + 0.03, y + 0.11, 0.5, len - 0.22, 0.03, '#5a616b');
      fillRR(x0 + 0.12, y + 0.14, 0.3, 0.18, 0.03, '#202328');
      line(x0 + 0.27, y + 0.32, x0 + 0.27, y + 0.42, '#9aa0a8', 0.03);
      line(x0 + 0.12, y + 0.55, x0 + 0.4, y + 0.75, '#b9bec6', 0.035);
      ctx.strokeStyle = '#b9bec6'; ctx.lineWidth = 0.03;
      ctx.beginPath(); ctx.arc(x0 + 0.42, y + 0.77, 0.05, 0, Math.PI * 2); ctx.stroke();
      line(x0 + 0.38, y + 0.5, x0 + 0.2, y + 0.72, '#e0a63f', 0.03);
      if (len > 1) {
        fillRR(x0 + 0.08, y + 1.15, 0.4, 0.55, 0.04, '#9a2f2f');
        line(x0 + 0.08, y + 1.35, x0 + 0.48, y + 1.35, 'rgba(0,0,0,0.4)', 0.02);
        fillRR(x0 + 0.2, y + 1.2, 0.16, 0.05, 0.02, '#202328');
      }
    } else if (kind === 'droneRack') {
      // rack with a quadcopter on it
      fillRR(x + 0.1, y + 0.1, 0.8, 0.8, 0.06, '#202328');
      line(x + 0.14, y + 0.2, x + 0.86, y + 0.2, '#4a525c', 0.04);
      line(x + 0.14, y + 0.8, x + 0.86, y + 0.8, '#4a525c', 0.04);
      const qx = x + 0.5, qy = y + 0.5;
      line(qx - 0.24, qy - 0.24, qx + 0.24, qy + 0.24, '#5a616b', 0.05);
      line(qx + 0.24, qy - 0.24, qx - 0.24, qy + 0.24, '#5a616b', 0.05);
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        ctx.fillStyle = 'rgba(200,210,220,0.18)';
        ctx.beginPath(); ctx.arc(qx + dx * 0.24, qy + dy * 0.24, 0.13, 0, Math.PI * 2); ctx.fill();
      }
      fillRR(qx - 0.1, qy - 0.1, 0.2, 0.2, 0.04, '#2b2f35');
      glow(qx, qy, 0.03, th.glow, 0.3);
    }
  };

  // ---------------------------------------------------------------------------------------------------------------------
  // Hardware on the body from the upgrades (after the lights): ram plate, launchers, lights, dish, antennas, turret…
  // ---------------------------------------------------------------------------------------------------------------------
  const exterior = (wy: number, d0: number, d1: number) => {
    const mid = bx + bW / 2;
    const frontY = wy >= 0 ? wy : miny + 1;
    if (has('ram')) {
      shadow(0.1, 0.04, 0.5);
      fillRR(bx + 0.14, by, bW - 0.28, 0.2, 0.06, '#2a2d32');
      noShadow();
      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      ctx.fillRect(bx + 0.2, by + 0.02, bW - 0.4, 0.025);
      for (let k = 1; k < 6; k++) line(bx + 0.14 + ((bW - 0.28) * k) / 6, by + 0.05, bx + 0.14 + ((bW - 0.28) * k) / 6, by + 0.17, '#16181b', 0.03);
    }
    if (has('spikes')) {
      const sw = Math.min(0.9, bW * 0.22), sy = by + bH - 0.2;
      fillRR(mid - sw / 2, sy, sw, 0.14, 0.03, '#1b1d21');
      ctx.save();
      ctx.beginPath(); rrect(ctx, mid - sw / 2, sy, sw, 0.14, 0.03); ctx.clip();
      ctx.fillStyle = '#e0a63f';
      for (let k = -1; k < sw / 0.12 + 1; k++) {
        ctx.beginPath();
        ctx.moveTo(mid - sw / 2 + k * 0.12, sy + 0.14);
        ctx.lineTo(mid - sw / 2 + k * 0.12 + 0.06, sy + 0.14);
        ctx.lineTo(mid - sw / 2 + k * 0.12 + 0.2, sy);
        ctx.lineTo(mid - sw / 2 + k * 0.12 + 0.14, sy);
        ctx.fill();
      }
      ctx.restore();
    }
    if (has('smoke')) {
      // three launcher tubes on each front flank
      for (const lx of [bx + 0.24, bx + bW - 0.24])
        for (let k = 0; k < 3; k++) {
          const ly = frontY + 0.25 + k * 0.2;
          ctx.fillStyle = '#2b2f35';
          ctx.beginPath(); ctx.arc(lx, ly, 0.08, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#0b0c0e';
          ctx.beginPath(); ctx.arc(lx, ly, 0.045, 0, Math.PI * 2); ctx.fill();
        }
    }
    if (has('searchlight')) {
      const lx = bx + 0.3, ly = frontY + (has('smoke') ? 0.95 : 0.3);
      const cone = ctx.createLinearGradient(0, ly, 0, by);
      cone.addColorStop(0, 'rgba(255,241,200,0.22)'); cone.addColorStop(1, 'rgba(255,241,200,0)');
      ctx.fillStyle = cone;
      ctx.beginPath(); ctx.moveTo(lx - 0.06, ly); ctx.lineTo(lx - 0.4, by); ctx.lineTo(lx + 0.3, by); ctx.lineTo(lx + 0.06, ly); ctx.fill();
      ctx.fillStyle = '#2a2d32';
      ctx.beginPath(); ctx.arc(lx, ly, 0.12, 0, Math.PI * 2); ctx.fill();
      glow(lx, ly - 0.02, 0.07, '#fff6d8', 0.4);
    }
    if (has('lightbar') && d0 >= 0) {
      fillRR(d0 + 0.1, wy + 0.06, d1 - d0 - 0.2, 0.13, 0.05, '#16181b');
      ledGlow('#ff3b4a', 0.4, () => fillRR(d0 + 0.16, wy + 0.09, (d1 - d0) / 2 - 0.2, 0.07, 0.03, '#ff3b4a'));
      ledGlow('#3b7bff', 0.4, () => fillRR((d0 + d1) / 2 + 0.04, wy + 0.09, (d1 - d0) / 2 - 0.2, 0.07, 0.03, '#3b7bff'));
    }
    if (has('sensor')) {
      const sx = bx + bW - 0.3, sy = frontY + (has('smoke') ? 0.95 : 0.3);
      const g = ctx.createRadialGradient(sx - 0.03, sy - 0.03, 0.01, sx, sy, 0.12);
      g.addColorStop(0, '#4a5866'); g.addColorStop(1, '#101418');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(sx, sy, 0.12, 0, Math.PI * 2); ctx.fill();
      glow(sx + 0.03, sy + 0.03, 0.02, '#ff3b4a', 0.2);
    }
    if (has('satellite')) {
      // a dish on the rear right flank
      const sx = bx + bW - 0.4, sy = by + bH - (cabin ? 1.3 : 1.0), r = 0.27;
      shadow(0.1, 0.05, 0.5);
      const g = ctx.createRadialGradient(sx - r * 0.3, sy - r * 0.3, 0.02, sx, sy, r);
      g.addColorStop(0, '#f2f4f7'); g.addColorStop(1, '#8a939e');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
      noShadow();
      for (const a of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) line(sx + Math.cos(a) * r * 0.9, sy + Math.sin(a) * r * 0.9, sx, sy, 'rgba(40,44,50,0.7)', 0.02);
      ctx.fillStyle = '#2a2d32';
      ctx.beginPath(); ctx.arc(sx, sy, 0.05, 0, Math.PI * 2); ctx.fill();
    }
    if (has('antenna')) {
      const ax = bx + 0.3, ay = by + bH - 0.7;
      line(ax, ay, ax - 0.05, ay - 0.9, 'rgba(20,22,26,0.85)', 0.025);
      ctx.fillStyle = '#16181b';
      ctx.beginPath(); ctx.arc(ax, ay, 0.07, 0, Math.PI * 2); ctx.fill();
      glow(ax - 0.05, ay - 0.9, 0.025, th.glow, 0.2);
    }
    if (has('engine') && cabin) {
      // twin exhaust stacks at the back
      for (const ex of [bx + 0.32, bx + bW - 0.32]) {
        const ey = by + bH - 0.42;
        ctx.fillStyle = '#9aa0a8';
        ctx.beginPath(); ctx.arc(ex, ey, 0.11, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#0b0c0e';
        ctx.beginPath(); ctx.arc(ex, ey, 0.065, 0, Math.PI * 2); ctx.fill();
        glow(ex, ey, 0.03, '#ff8a3b', 0.4);
      }
    }
    if (has('gunPort')) {
      // firing ports in the side walls behind the driver, every other row
      for (let y = (ds?.y ?? miny) + 1; y <= maxy; y += 2)
        for (const x of [minx, maxx]) {
          const side = cabinSide(x, y);
          if (side !== 1 && side !== 3) continue;
          const gx = x + 0.5 + (side === 1 ? 0.15 : -0.15);
          ctx.fillStyle = '#4a525c';
          ctx.beginPath(); ctx.arc(gx, y + 0.5, 0.1, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#0b0c0e';
          ctx.beginPath(); ctx.arc(gx, y + 0.5, 0.055, 0, Math.PI * 2); ctx.fill();
        }
    }
    if (has('turret')) {
      // weapon mount: on the hood of a car, overhead in the middle of a cabin's bay
      let ty = miny + 1;
      if (cabin) {
        const rows: number[] = [];
        for (let y = miny; y <= maxy; y++) if ([...Array(bw - 2).keys()].every((i) => T(minx + 1 + i, y) === '.')) rows.push(y);
        if (rows.length) ty = rows[Math.floor(rows.length / 2)] + (rows.length % 2 ? 0.5 : 0);
      }
      ctx.save();
      if (cabin) {
        ctx.strokeStyle = 'rgba(200,210,220,0.35)';
        ctx.lineWidth = 0.03;
        ctx.setLineDash([0.08, 0.06]);
        ctx.beginPath(); ctx.arc(mid, ty, 0.5, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.85;
      }
      shadow(0.12, 0.05, 0.5);
      line(mid, ty, mid, ty - 0.85, '#16181b', 0.08);
      ctx.fillStyle = '#2b2f35';
      ctx.beginPath(); ctx.arc(mid, ty, 0.32, 0, Math.PI * 2); ctx.fill();
      noShadow();
      fillRR(mid - 0.16, ty - 0.2, 0.32, 0.34, 0.08, '#3a4048');
      glow(mid, ty + 0.08, 0.03, '#ff3b4a', 0.2);
      ctx.restore();
    }
  };

  const shell = () => {
    if (bike) return bikeShell();
    for (const p of props) drawProp(p);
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
          if (has('screens')) {
            ctx.shadowColor = th.glow;
            ctx.shadowBlur = S * 0.25;
            ctx.fillStyle = rgba(th.glow, 0.75);
            ctx.fillRect(-0.36, 0.12, 0.72, 0.06);
          }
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
    if (has('shielding')) {
      // copper mesh lining the inside of the body
      ctx.setLineDash([0.05, 0.05]);
      ctx.strokeStyle = 'rgba(200,131,74,0.75)';
      ctx.lineWidth = 0.05;
      ctx.stroke(trim);
      ctx.setLineDash([]);
    }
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
      if (has('rigger') || has('cocoon')) {
        // rigger interface: a data cable from the dash to the jack behind the driver's head
        ledGlow(th.glow, 0.25, () => {
          ctx.strokeStyle = rgba(th.glow, 0.75);
          ctx.lineWidth = 0.025;
          ctx.beginPath();
          ctx.moveTo(sx + 0.2, ds.y - 0.12);
          ctx.quadraticCurveTo(ds.x + 0.95, ds.y + 0.4, ds.x + 0.58, ds.y + 0.8);
          ctx.stroke();
        });
        glow(ds.x + 0.58, ds.y + 0.8, 0.035, th.glow, 0.3);
      }
      if (has('cocoon')) {
        // rigger cocoon closed around the driver's seat
        ctx.save();
        ctx.fillStyle = rgba(th.glow, 0.08);
        ctx.shadowColor = th.glow;
        ctx.shadowBlur = S * 0.3;
        ctx.strokeStyle = rgba(th.glow, 0.7);
        ctx.lineWidth = 0.04;
        ctx.beginPath();
        rrect(ctx, ds.x + 0.06, ds.y + 0.04, 0.88, 0.92, 0.36);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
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
    if (fit.size) {
      ctx.save();
      ctx.clip(outline);
      exterior(wy, d0, d1);
      ctx.restore();
    }
  };

  return { bike, body, hasFloor, floorCell, gridCell, seats, cargo, shell };
}
