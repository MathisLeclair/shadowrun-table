// Vehicle interiors (34-vehicles, 20-maps, 33-attacks): the inside map of a vehicle (`map.interior`, `vehicle.interiorMapId`),
// who is aboard (a character token on it), the driver's seat, and which interiors a player receives. State only: the map is
// created by 34-vehicles (normalizeMap), its starting layout comes from shared/interiors.ts.
import { appCatalog } from './chummer/data.ts';
import { vehicleOf } from './vehicles.ts';
import { controlOf, isDrone, vehicleDestroyed, vehicleStats } from '../../shared/vehicles.ts';
import { rideInChase } from '../../shared/chase.ts';
import type { Actor, ActorId, GameMap, SessionUser, TableState, Token, Vehicle } from '../../shared/types.ts';

/** Catalog category and seats of a vehicle the sheet lacks (Chummer imports keep only the catalog id). */
export function catalogInteriorInfo(v: Vehicle): { category?: string; seats?: number } {
  try {
    type Entry = { id?: string; name?: string; category?: string; stats?: { seats?: number } };
    const list = appCatalog('vehicles').list as Entry[];
    const hit = (v.catalogId ? list.find((x) => x.id === v.catalogId) : null) || list.find((x) => x.name === v.name);
    return hit ? { category: hit.category, seats: Number(hit.stats?.seats) || undefined } : {};
  } catch {
    return {};
  }
}

/** The vehicle as the interior layout sees it: the sheet's seats (mods included), else the catalog's. */
export function interiorInput(v: Vehicle) {
  const cat = catalogInteriorInfo(v);
  const own = vehicleStats(v).seats;
  return {
    name: v.name, nameEn: v.nameEn, category: v.categoryEn || cat.category || '', categoryEn: v.categoryEn,
    seats: own > 0 ? own : cat.seats ?? 2, body: vehicleStats(v).body, drone: isDrone(v),
  };
}

/** What a vehicle's token carries besides its owner. Size on the grid: drones 1 cell, other vehicles 2 (big ones 3). */
export function vehicleTokenFields(v: Vehicle): Partial<Token> {
  return {
    vehicleId: v.id, name: v.name, size: isDrone(v) ? 1 : vehicleStats(v).body >= 16 ? 3 : 2,
    ...(v.img ? { img: v.img } : {}), ...(vehicleDestroyed(v) ? { status: ['détruit'] } : {}),
  };
}

/** The interior map of a vehicle, when it exists and still points back to it. */
export function interiorMapOf(state: TableState, owner: Actor, v: Vehicle): GameMap | null {
  const m = v.interiorMapId ? state.maps?.[v.interiorMapId] : null;
  return m && m.interior?.actorId === owner.id && m.interior.vehicleId === v.id ? m : null;
}

/** Every interior map. */
export const interiorMaps = (state: TableState): GameMap[] => Object.values(state.maps || {}).filter((m) => !!m?.interior);

/** Owner and vehicle of an interior map (null when the vehicle is gone). */
export function vehicleOfInterior(state: TableState, map: GameMap | null | undefined): { owner: Actor; vehicle: Vehicle } | null {
  if (!map?.interior) return null;
  const owner = state.actors?.[map.interior.actorId];
  const vehicle = vehicleOf(owner, map.interior.vehicleId);
  return owner && vehicle ? { owner, vehicle } : null;
}

/** Character tokens on an interior (the people aboard). */
export const occupantTokens = (map: GameMap): Token[] => (map.tokens || []).filter((t) => !!t.actorId && !t.vehicleId);

export interface Aboard {
  map: GameMap;
  token: Token;
  owner: Actor;
  vehicle: Vehicle;
}

/** The vehicle an actor is aboard (their token on an interior map), or null. */
export function aboardOf(state: TableState, actorId: ActorId | null | undefined): Aboard | null {
  if (!actorId) return null;
  for (const map of interiorMaps(state)) {
    const token = occupantTokens(map).find((t) => t.actorId === actorId);
    if (!token) continue;
    const ov = vehicleOfInterior(state, map);
    if (ov) return { map, token, ...ov };
  }
  return null;
}

/** People aboard a vehicle: a token on its interior, and in a chase the one driving it by hand (no token needed). */
export function occupantsOf(state: TableState, owner: Actor, v: Vehicle): Actor[] {
  const map = interiorMapOf(state, owner, v);
  const ids = new Set<ActorId>(map ? occupantTokens(map).map((t) => t.actorId as ActorId) : []);
  const driver = controlOf(v) === 'manual' ? v.driverId || owner.id : null;
  const ride = driver ? rideInChase(state, driver) : null;
  if (driver && ride?.actorId === owner.id && ride.vehicleId === v.id) ids.add(driver);
  return [...ids].map((id) => state.actors?.[id]).filter((a): a is Actor => !!a);
}

/** Is the vehicle moving (passengers +3 defense, SR5 p. 189)? Always in a running chase (not crashed), else its flag. */
export function vehicleMoving(state: TableState, owner: Actor, v: Vehicle): boolean {
  const cv = state.chase?.active ? state.chase.vehicles.find((x) => x.actorId === owner.id && x.vehicleId === v.id) : null;
  if (cv) return !cv.crashed;
  return !!v.moving;
}

/**
 * The driver's seat decides who drives: someone sitting there takes the controls (`driverId`; the owner = no driverId). When
 * the one the seat put there leaves it, the controls go back to the owner. A remote rigger set by hand is left alone.
 */
export function syncDriverSeat(state: TableState, map: GameMap): void {
  const ov = vehicleOfInterior(state, map);
  const seat = map.interior?.driverSeat;
  if (!ov || !seat || !map.interior) return;
  const { owner, vehicle } = ov;
  const sitter = occupantTokens(map).find((t) => t.x === seat.x && t.y === seat.y);
  if (sitter?.actorId) {
    if (sitter.actorId === owner.id) delete vehicle.driverId;
    else vehicle.driverId = sitter.actorId;
    map.interior.seated = sitter.actorId;
  } else if (map.interior.seated) {
    if (vehicle.driverId === map.interior.seated) delete vehicle.driverId;
    delete map.interior.seated;
  }
}

/** May this player see inside: a runner's vehicle, one the GM shows, or one their character is aboard. */
export function interiorShownTo(state: TableState, map: GameMap, user: Pick<SessionUser, 'characterIds'>): boolean {
  if (!map.interior) return false;
  const ov = vehicleOfInterior(state, map);
  if (!ov) return false;
  if (map.interior.shown || ov.owner.type === 'pc') return true;
  const mine = new Set(user.characterIds || []);
  return occupantTokens(map).some((t) => mine.has(t.actorId as ActorId));
}

/** A player's copy of an interior: no GM notes, GM regions, hidden tokens or description; locked doors show as closed. */
export function playerInterior(map: GameMap): GameMap {
  const m: GameMap = {
    ...map, notes: [], explored: {}, regions: map.regions.filter((r) => !r.gmOnly), tokens: map.tokens.filter((t) => !t.hidden),
    doors: map.doors.map((d) => (d.state === 'locked' ? { ...d, state: 'closed' } : d)),
    drawings: (map.drawings || []).filter((d) => d.layer === 'party'),
  };
  delete m.description;
  delete m.library;
  return m;
}

/** The interiors a player receives (`view.interiors`). */
export function interiorsFor(state: TableState, user: SessionUser): Record<string, GameMap> {
  const out: Record<string, GameMap> = {};
  for (const map of interiorMaps(state)) if (interiorShownTo(state, map, user)) out[map.id] = playerInterior(map);
  return out;
}
