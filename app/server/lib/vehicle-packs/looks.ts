// What a view shows of the 3D vehicle packs (module 92-vehicle-packs): the top-down picture of each vehicle token and
// the model of each vehicle on a sheet. Worked out here, not in the browser: a player's view holds no sheet for an
// NPC's vehicle, only its token, and a table display has no login to ask for the list of packs.
import { chaseTargetId } from '../../../shared/chase.ts';
import { appCatalog } from '../chummer/data.ts';
import { matchVehicle } from '../../../shared/vehicle-match.ts';
import type { VehicleEntry } from '../../../shared/vehicle-match.ts';
import { modelOf } from '../../../shared/vehicle-packs.ts';
import type { TablePacks } from '../../../shared/vehicle-packs.ts';
import { readCabin } from '../../../shared/interiors.ts';
import type { Cabin } from '../../../shared/interiors.ts';
import { readPlaces } from '../../../shared/mount-places.ts';
import type { MountPlace } from '../../../shared/mount-places.ts';
import { vehicleOfInterior } from '../interiors.ts';
import { onPacksChange, packJson, tablePacks } from './store.ts';
import type { GameMap, GameView, TableState, Vehicle, VehicleLook, VehicleLooks } from '../../../shared/types.ts';

interface Found {
  key: string;
  look: VehicleLook;
  /** Address of the top-down picture. */
  token?: string;
  /** Its inside as a map, and the address of the picture. */
  cabin?: Cabin & { url: string };
  /** Pack and path of its places for weapon mounts. */
  mounts?: [string, string];
}
interface TableCache {
  packs: TablePacks;
  /** Vehicle (catalogue id and names) → its model. */
  found: Map<string, Found | null>;
}
const caches = new Map<string, TableCache>(); // table id → what it may use, until a pack changes
onPacksChange(() => caches.clear());

function cacheOf(table: { id: string; demo?: boolean }): TableCache {
  const key = `${table.id}|${table.demo ? 1 : 0}`;
  let c = caches.get(key);
  if (!c) caches.set(key, (c = { packs: tablePacks({ id: table.id, demo: !!table.demo }), found: new Map() }));
  return c;
}

function find(c: TableCache, v: Vehicle): Found | null {
  const key = JSON.stringify([v.catalogId, v.name, v.nameEn, v.nameFr]);
  const known = c.found.get(key);
  if (known !== undefined) return known;
  const catalog = appCatalog('vehicles').list as VehicleEntry[];
  const m = modelOf(v, c.packs.models, catalog);
  const pack = m && c.packs.packs.find((p) => p.id === m.pack);
  let out: Found | null = null;
  if (m && pack) {
    const entry = String(matchVehicle(v, catalog)?.entry.id ?? '').toLowerCase();
    const cabin = m.cabin && m.cabinPicture ? readCabin(packJson(m.pack, m.cabin)) : null;
    out = {
      key: `${m.pack}/${m.id}${entry ? `/${entry}` : ''}`,
      look: {
        name: m.name, model: pack.base + m.model, ...(m.info ? { info: pack.base + m.info } : {}), ...(m.thumb ? { thumb: pack.base + m.thumb } : {}),
        ...(m.mounts && pack.parts ? { mounts: pack.base + m.mounts, parts: pack.base + pack.parts } : {}), ...(entry ? { entry } : {}), ...(cabin ? { cabin: true as const } : {}), pack: pack.name, ...(pack.author ? { author: pack.author } : {}),
      },
      ...(m.token ? { token: pack.base + m.token } : {}), ...(m.mounts && pack.parts ? { mounts: [m.pack, m.mounts] as [string, string] } : {}), ...(cabin ? { cabin: { ...cabin, url: pack.base + m.cabinPicture } } : {}),
    };
  }
  if (c.found.size > 5000) c.found.clear(); // renamed over and over: never grow for good
  c.found.set(key, out);
  return out;
}

/** The real cabin of a vehicle, when a pack this table may use has one. */
export const cabinOf = (table: { id: string; demo?: boolean }, v: Vehicle): Cabin | null => find(cacheOf(table), v)?.cabin || null;

/** Where the weapon mounts of a vehicle can sit on its 3D model; null when the pack that wins does not say. */
export function placesOf(table: { id: string; demo?: boolean }, v: Vehicle): MountPlace[] | null {
  const file = find(cacheOf(table), v)?.mounts;
  return file ? readPlaces(packJson(...file)) : null;
}

/** Interiors made from a pack's cabin get its picture as their floor (no pack any more: drawn from their tiles). */
function addCabins(c: TableCache, view: GameView, state: TableState): void {
  for (const map of [...Object.values<GameMap>(view.maps || {}), ...Object.values<GameMap>(view.interiors || {})]) {
    if (!map?.interior?.cabin) continue;
    const v = vehicleOfInterior(state, map)?.vehicle;
    const cab = v && find(c, v)?.cabin;
    if (!cab || cab.tiles.length !== map.height || cab.tiles[0].length !== map.width || cab.cell !== map.metersPerCell) continue;
    map.background = { url: cab.url, opacity: 1, mode: 'image', ...cab.picture };
    map.interior = { ...map.interior, seats: cab.seats }; // (a player's copy shares it with the state)
  }
}

/** Last step of the filters: looks at what is left in the view, and adds nothing about vehicles that are not in it. */
export function addVehicleLooks(view: GameView, state: TableState): void {
  const c = cacheOf(view.config.table);
  if (!c.packs.models.length) return;
  addCabins(c, view, state);
  const out: VehicleLooks = { models: {}, vehicles: {}, tokens: {} };
  // A table display shows maps, never sheets.
  for (const a of view.me.role === 'display' ? [] : Object.values(view.actors || {})) {
    for (const v of (a && 'vehicles' in a && a.vehicles) || []) {
      const f = v && find(c, v);
      if (!f) continue;
      out.models[f.key] = f.look;
      out.vehicles[`${a.id}/${v.id}`] = f.key;
    }
  }
  for (const map of Object.values<GameMap>(view.maps || {})) {
    for (const t of map?.tokens || []) {
      const owner = t.vehicleId && t.actorId ? state.actors?.[t.actorId] : null;
      // A picture chosen by hand wins. The owner's portrait is not one: vehicle tokens used to get it when placed.
      if (!owner || (t.img && t.img !== owner.portrait)) continue;
      const v = owner.vehicles?.find((x) => x?.id === t.vehicleId);
      const url = v && find(c, v)?.token;
      if (url) out.tokens[t.id] = url;
    }
  }
  // The vehicles of the chase this user sees: on the road without a token, an NPC's too.
  for (const cv of view.chase?.active ? view.chase.vehicles : []) {
    const v = state.actors?.[cv.actorId]?.vehicles?.find((x) => x?.id === cv.vehicleId);
    const url = v && find(c, v)?.token;
    if (url) out.tokens[chaseTargetId(cv)] = url;
  }
  if (Object.keys(out.vehicles).length || Object.keys(out.tokens).length) view.vehicleLooks = out;
}
