// Vehicle interiors: the starting layout of a vehicle's inside map (server/lib/interiors.ts makes the map, 34-vehicles
// boards people). Pure: no Node or DOM. The GM then edits the map like any other (workshop, bunks, gun ports…).
// Front of the vehicle at the top. Tiles: '#' wall, 'W' window, 'h' seat, '.' floor, 'c' cargo, 'D' door, ' ' outside.

/** Layout family of a vehicle's inside. */
export type InteriorKind = 'bike' | 'car' | 'cabin';

export interface InteriorLike {
  name?: string;
  nameEn?: string;
  category?: string;
  categoryEn?: string;
  seats?: number;
  body?: number;
  drone?: boolean;
}

export interface InteriorLayout {
  kind: InteriorKind;
  width: number;
  height: number;
  tiles: string[];
  /** The driver's seat (whoever sits there drives). */
  driverSeat: { x: number; y: number };
  /** Door cells (closed doors of the map). */
  doors: Array<{ x: number; y: number }>;
  seats: number;
}

/** Seats of a vehicle for its interior: the sheet's, else 2 (a car), at most 40. */
export const interiorSeats = (v: InteriorLike): number => Math.max(0, Math.min(40, Math.round(Number(v.seats ?? 2) || 0)));

/** Which layout a vehicle gets: none for drones or a vehicle without seats. */
export function interiorKind(v: InteriorLike): InteriorKind | null {
  const seats = interiorSeats(v);
  if (v.drone || seats <= 0) return null;
  const s = `${v.categoryEn || ''} ${v.category || ''} ${v.name || ''} ${v.nameEn || ''}`.toLowerCase();
  if (/\bbikes?\b|motorcycle|\bmoto|scooter|chopper/.test(s)) return 'bike';
  if (/\bcars?\b|voiture|sedan|coupe|roadster/.test(s) && seats <= 6 && (Number(v.body) || 0) < 14) return 'car';
  return 'cabin';
}

const fill = (n: number, ch: string): string => ch.repeat(Math.max(0, n));
/** A row of `cols` cells holding `n` seats from the left, floor after. */
const seatRow = (cols: number, n: number): string => fill(Math.min(n, cols), 'h') + fill(cols - Math.min(n, cols), '.');

/** Starting layout of a vehicle's inside, or null (drone, no seats). */
export function interiorLayout(v: InteriorLike): InteriorLayout | null {
  const kind = interiorKind(v);
  if (!kind) return null;
  const seats = interiorSeats(v);
  const rows: string[] = [];
  const doors: Array<{ x: number; y: number }> = [];
  if (kind === 'bike') {
    // Fairing, the riders one behind the other, saddlebags.
    rows.push(' W ');
    for (let i = 0; i < Math.min(seats, 3); i++) rows.push(' h ');
    rows.push(' c ');
    return { kind, width: 3, height: rows.length, tiles: rows, driverSeat: { x: 1, y: 1 }, doors, seats: Math.min(seats, 3) };
  }
  if (kind === 'car') {
    // Car proportions: the hood, the windshield, the front pair (console between them on a wide car), rear benches, the
    // rear window, the trunk, the tail.
    const cols = seats >= 5 ? 3 : 2;
    const width = cols + 2;
    rows.push(fill(width, '#'), fill(width, '#'));
    rows.push('#' + fill(cols, 'W') + '#');
    const driverY = rows.length;
    const front = Math.min(2, seats);
    rows.push('W' + (cols === 3 ? (front === 2 ? 'h.h' : 'h..') : seatRow(2, front)) + 'W');
    let left = seats - front;
    while (left > 0) {
      rows.push('W' + seatRow(cols, left) + 'W');
      left -= cols;
    }
    rows.push('#' + fill(cols, 'W') + '#');
    rows.push('#' + fill(cols, 'c') + '#');
    rows.push(fill(width, '#'));
    return { kind, width, height: rows.length, tiles: rows, driverSeat: { x: 1, y: driverY }, doors, seats };
  }
  // Cabin (vans, trucks, boats, aircraft): a short nose, the cab with the driver, a partition door, benches along both
  // sides of the rear, free floor that grows with Body (room for the GM's workshop, bunks, racks), rear doors.
  const width = 6;
  rows.push('######', '#WWWW#');
  const cab = Math.min(2, seats);
  rows.push('#' + (cab === 2 ? 'h..h' : 'h...') + '#');
  rows.push('###D##');
  doors.push({ x: 3, y: 3 });
  let left = seats - cab;
  while (left > 0) {
    rows.push('#' + (left >= 2 ? 'h..h' : 'h...') + '#');
    left -= 2;
  }
  const extra = Math.max(1, Math.min(6, Math.round((Number(v.body) || 0) / 4) - 1));
  for (let i = 0; i < extra; i++) rows.push('#....#');
  rows.push('##DD##');
  doors.push({ x: 2, y: rows.length - 1 }, { x: 3, y: rows.length - 1 });
  return { kind, width, height: rows.length, tiles: rows, driverSeat: { x: 1, y: 2 }, doors, seats };
}

/**
 * The real cabin of one model, from a 3D vehicle pack (`cabin` file): a grid laid over a picture of the vehicle seen from
 * above without its roof, front at the top. Everything is counted in squares from the top left corner.
 */
export interface Cabin {
  /** Size of a square in metres: seats are closer together than 1 m. */
  cell: number;
  /** Same tiles as InteriorLayout. */
  tiles: string[];
  driver: { x: number; y: number };
  doors: Array<{ x: number; y: number }>;
  /** Where the picture goes. */
  picture: { x: number; y: number; w: number; h: number };
  /** [column, row, centre x, centre y] of the seats: the real ones are rarely in the middle of a square. */
  seats: Array<[number, number, number, number]>;
}
const CABIN_ROW = /^[#Wh.cDT= ]+$/;
export const MAX_CABIN = 60;

/** A `cabin` file, or null when anything in it is wrong. */
export function readCabin(raw: unknown): Cabin | null {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const nums = (v: unknown, n: number): number[] | null => (Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? (v as number[]) : null);
  const tiles = o.tiles as string[];
  const cell = Number(o.cell);
  if (!(cell >= 0.25 && cell <= 3) || !Array.isArray(tiles) || !tiles.length || tiles.length > MAX_CABIN) return null;
  if (!tiles.every((r) => typeof r === 'string' && r.length <= MAX_CABIN && r.length === tiles[0].length && CABIN_ROW.test(r))) return null;
  const at = (p: number[]) => tiles[p[1]]?.[p[0]];
  const driver = nums(o.driver, 2);
  const doors = (Array.isArray(o.doors) ? o.doors : []).map((d) => nums(d, 2));
  const pic = nums(o.picture, 4);
  const seats = (Array.isArray(o.seats) ? o.seats : []).map((s) => nums(s, 4));
  if (!driver || at(driver) !== 'h' || !pic || !(pic[2] > 0 && pic[3] > 0) || pic.some((v) => Math.abs(v) > 4 * MAX_CABIN)) return null;
  if (doors.some((d) => !d || at(d) !== 'D')) return null;
  // A centre may be next to its square, never further.
  if (seats.some((s) => !s || at(s) !== 'h' || Math.abs(s[2] - s[0] - 0.5) > 1 || Math.abs(s[3] - s[1] - 0.5) > 1)) return null;
  return {
    cell, tiles: [...tiles], driver: { x: driver[0], y: driver[1] }, doors: doors.map((d) => ({ x: d![0], y: d![1] })),
    picture: { x: pic[0], y: pic[1], w: pic[2], h: pic[3] }, seats: seats as Array<[number, number, number, number]>,
  };
}

/** The seat square under a point: the seat whose real centre is close, else null. */
export function seatAt(seats: Cabin['seats'] | undefined, fx: number, fy: number): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null;
  let near = 0.5;
  for (const [x, y, cx, cy] of seats || []) {
    const d = Math.hypot(fx - cx, fy - cy);
    if (d < near) {
      near = d;
      best = { x, y };
    }
  }
  return best;
}

/**
 * What a vehicle's upgrades look like on its interior map (`MapInterior.fittings`, filled in each view by 34-vehicles):
 * equipment inside (stretcher, tanks, minibar, workbench, drone rack, rigger cocoon, harnesses, screens) and hardware on the
 * body (armor plates, ram plate, launchers, dish, lights, turret…). Mods that are hidden by design (concealed armor,
 * smuggling compartments) or that show nowhere (tracking strip, license plate) get none.
 */
export type VehicleFitting =
  | 'medical' | 'lifeSupport' | 'amenities' | 'workshop' | 'droneRack' | 'cocoon' | 'rigger' | 'crashWeb' | 'screens'
  | 'armor' | 'ram' | 'spikes' | 'smoke' | 'searchlight' | 'lightbar' | 'satellite' | 'sensor' | 'antenna' | 'shielding'
  | 'chameleon' | 'engine' | 'tires' | 'gunPort' | 'turret';

/** One drawn upgrade: its kind, the mod (or weapon) it comes from, and a level (amenities 1 squatter … 5 luxury). */
export interface FittingInfo {
  kind: VehicleFitting;
  name: string;
  level?: number;
}

/** Mod name (English, Chummer) → fitting. First match wins; concealed and hidden mods are listed first to get none. */
const FITTING_RULES: Array<[RegExp, VehicleFitting | null]> = [
  [/concealed|smuggling|anti-theft|tracking strip|license plate|tag eraser|spoof/i, null],
  [/valkyrie|medical|medkit/i, 'medical'],
  [/life support|extreme environment|enviroseal/i, 'lifeSupport'],
  [/amenities|yerz|m[aá]quina/i, 'amenities'],
  [/workshop|assembly/i, 'workshop'],
  [/drone (rack|pod|rail)/i, 'droneRack'],
  [/cocoon/i, 'cocoon'],
  [/rigger interface|manual control override|secondary manual/i, 'rigger'],
  [/passenger protection/i, 'crashWeb'],
  [/image screens|interior cameras/i, 'screens'],
  [/^armor|special armor|personal armor/i, 'armor'],
  [/ram plate/i, 'ram'],
  [/spike strip|road strip|zapper strip|oil slick/i, 'spikes'],
  [/smoke projector|missile defense/i, 'smoke'],
  [/searchlight|spotlight/i, 'searchlight'],
  [/light bar|siren/i, 'lightbar'],
  [/satellite/i, 'satellite'],
  [/sensor enhancement|touch sensors/i, 'sensor'],
  [/ecm|signature|retrans|gridlink/i, 'antenna'],
  [/electromagnetic shielding/i, 'shielding'],
  [/chameleon|color change/i, 'chameleon'],
  [/acceleration enhancement|speed enhancement|rocket booster|multifuel|handling enhancement/i, 'engine'],
  [/tires|off-road suspension/i, 'tires'],
  [/gun port/i, 'gunPort'],
];

const AMENITY_LEVELS = ['squatter', 'low', 'middle', 'high', 'luxury'];

/** The fittings of a vehicle's mods and mounted weapons (one per kind, the highest amenities level). */
export function vehicleFittings(mods: ReadonlyArray<{ name?: string; nameEn?: string }> | null | undefined, weapons: ReadonlyArray<{ name?: string }> = []): FittingInfo[] {
  const out = new Map<VehicleFitting, FittingInfo>();
  for (const m of mods || []) {
    const name = String(m?.nameEn || m?.name || '');
    const rule = FITTING_RULES.find(([re]) => re.test(name));
    const kind = rule?.[1];
    if (!kind) continue;
    const level = kind === 'amenities' ? AMENITY_LEVELS.findIndex((l) => name.toLowerCase().includes(l)) + 1 || 3 : undefined;
    const had = out.get(kind);
    if (!had || (level || 0) > (had.level || 0)) out.set(kind, { kind, name: String(m.name || name), ...(level ? { level } : {}) });
  }
  if (weapons.length) out.set('turret', { kind: 'turret', name: weapons.map((w) => w.name || '').filter(Boolean).join(', ') });
  return [...out.values()];
}

/** Seat cells of a map, front to back, left to right. */
export function seatCells(tiles: readonly string[]): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  tiles.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === 'h') out.push({ x, y });
  });
  return out;
}

/**
 * Defense lines of someone aboard a vehicle shot at from outside (Damage and Passengers, SR5 p. 205): always Good Cover
 * (+4), +3 when the vehicle moves (p. 189), −2 for the cramped space. Labels are dictionary keys.
 */
export function passengerDefenseLines(moving: boolean): Array<{ label: string; value: number }> {
  return [
    { label: 'Good cover (vehicle)', value: 4 },
    ...(moving ? [{ label: 'Inside a moving vehicle', value: 3 }] : []),
    { label: 'Cramped in a vehicle', value: -2 },
  ];
}
