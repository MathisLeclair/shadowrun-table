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
