// The Garage tab without its screens (Garage.tsx): the parts planned for each vehicle, the vehicle as it would be with them
// and what is in the cart, and what each system still takes. The prices and checks are the cart's (upgrades.ts).
import { useEffect, useState } from 'react';
import { mountLimit, mountsUsed, mountFrom, mountMisfit, mountTotals, weaponClass, MOUNTS, type MountFamily } from '../../../shared/mounts.ts';
import { systemOf, type SystemId } from '../../../shared/garage.ts';
import { isDrone } from '../../../shared/vehicles.ts';
import { quote, singleSlotPool, vehicleSlots, vehicleSlotsUsed } from './rules.ts';
import { upgradePreview } from './upgrades.ts';
import type { Actor, ShopSettings, MountSize, Vehicle, VehicleBook, VehicleMod, VehicleMount, Weapon } from '../../../shared/types.ts';
import type { CartLine, OwnedItem, PriceQuote, ShopCatalog, ShopEntry, ShopItem, UpgradePreview } from './types.ts';

/** A part to fit: a line of the cart it is not in yet (same fields as CartLine). */
export interface PlanLine {
  uid: string;
  ref: string;
  rating?: number;
  mount?: string;
  place?: string;
  /** Weapon for the mount: one of the runner's (its id), or one to buy (its catalog id). */
  gun?: string;
  /** Id of the fitted part it changes (none: a new part). */
  change?: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// The plans (per runner and vehicle, kept in localStorage like the carts)
// ---------------------------------------------------------------------------------------------------------------------
const KEY = 'sr.shop.garage';
let plans: Record<string, PlanLine[]> = {};
try {
  plans = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
} catch {
  plans = {};
}
const listeners = new Set<() => void>();
const NONE: PlanLine[] = [];
const planKey = (actorId: string, vehicleId: string): string => `${actorId}/${vehicleId}`;

export function setPlan(actorId: string, vehicleId: string, lines: PlanLine[]): void {
  const k = planKey(actorId, vehicleId);
  plans = { ...plans, [k]: lines };
  if (!lines.length) delete plans[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(plans));
  } catch {}
  for (const l of listeners) l();
}
/** Hook: what is planned for a vehicle. */
export function usePlan(actorId: string | undefined, vehicleId: string | undefined): PlanLine[] {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return (actorId && vehicleId && plans[planKey(actorId, vehicleId)]) || NONE;
}

// ---------------------------------------------------------------------------------------------------------------------
// The vehicle with its new parts
// ---------------------------------------------------------------------------------------------------------------------
export interface GarageCtx {
  /** Settings of the shop it buys from (common.tsx currentStore). */
  shop: Partial<ShopSettings> | null;
  /** The table uses Rigger 5.0 (upgrades.ts usesR5). */
  r5: boolean;
  actor: Actor;
  catalog: ShopCatalog;
  vehicle: Vehicle;
}
type FitLine = Pick<CartLine, 'ref' | 'rating' | 'mount' | 'place' | 'change' | 'gun'>;

/** One upgrade tried on `sim`, a vehicle as it stands (changed when it fits). */
function fit({ shop, r5, actor, catalog, vehicle }: GarageCtx, line: FitLine, sim: Map<string, OwnedItem>): UpgradePreview | null {
  const entry = catalog.byId.get(line.ref);
  return entry?.file === 'vehiclemods'
    ? upgradePreview(entry, actor, catalog, shop, { targetId: vehicle.id, mount: line.mount, rating: line.rating, place: line.place, change: line.change, gun: line.gun, r5 }, sim)
    : null;
}
const simOf = (v: Vehicle): Map<string, OwnedItem> => new Map([[`vehicles:${v.id}`, JSON.parse(JSON.stringify(v)) as OwnedItem]]);

export interface Fitted {
  /** The vehicle with every line that fits. */
  vehicle: Vehicle;
  /** Per line; `id`: the mod it became (none: it does not fit, or it went into a mount already there). */
  lines: Array<{ pv: UpgradePreview | null; id?: string }>;
}
/** Fit lines one after the other. */
export function fitAll(ctx: GarageCtx, start: Vehicle, lines: FitLine[]): Fitted {
  const sim = simOf(start);
  const now = () => sim.get(`vehicles:${start.id}`) as unknown as Vehicle;
  const out = lines.map((l) => {
    const had = (now().mods || []).length;
    const pv = fit(ctx, l, sim);
    return { pv, id: l.change || (now().mods || [])[had]?.id };
  });
  return { vehicle: now(), lines: out };
}
/** One more part on a vehicle, without keeping it. */
export const tryPart = (ctx: GarageCtx, on: Vehicle, line: FitLine): UpgradePreview | null => fit(ctx, line, simOf(on));

// ---------------------------------------------------------------------------------------------------------------------
// Systems
// ---------------------------------------------------------------------------------------------------------------------
export interface Gauge {
  cap: number;
  /** On the vehicle, and with what is planned or in the cart. */
  fitted: number;
  used: number;
}
/** Everything a drone takes shares one pool; `mounts`: without Rigger 5.0 only weapon mounts are counted (Body ÷ 3). */
export function gaugeOf(system: SystemId, real: Vehicle, planned: Vehicle, cat: ShopItem | null, r5: boolean): Gauge | null {
  if (!r5) return system === 'Weapons' ? { cap: mountLimit(real, cat), fitted: mountsUsed(real), used: mountsUsed(planned) } : null;
  const one = singleSlotPool(real, cat);
  if (!one && (system === 'Gear' || system === 'Cosmetic')) return null; // (cosmetic work takes no slots, R5 p. 171)
  const pool = one ? 'all' : system;
  return { cap: vehicleSlots(real, cat, pool), fitted: Math.max(0, vehicleSlotsUsed(real, pool)), used: Math.max(0, vehicleSlotsUsed(planned, pool)) };
}
/** Drones have two systems: their weapons, and everything else. */
export const systemFor = (item: { category?: string }, drone: boolean): SystemId => (drone && item.category !== 'Weapons' ? 'Gear' : systemOf(item.category));

/** Parts of the catalog this table can fit on this kind of vehicle (weapon mounts apart: they are built). */
export function partsFor(catalog: ShopCatalog, v: Vehicle, cat: ShopItem | null, books: VehicleBook[]): ShopEntry[] {
  const drone = isDrone(v) || !!cat?.stats?.drone;
  const names = [v.name, cat?.name, cat?.nameFr].filter(Boolean).map((n) => String(n).toLowerCase());
  return catalog.entries.filter(({ file, item }) => {
    if (file !== 'vehiclemods' || !item || item.stats?.mount) return false;
    if (item.source !== 'SR5' && !books.includes(item.source as VehicleBook)) return false;
    const need = item.stats?.requires;
    if (need?.names) return (need.names as string[]).some((n) => names.includes(n.toLowerCase()));
    if (need?.namesContains) return (need.namesContains as string[]).some((n) => names.some((x) => x.includes(n.toLowerCase())));
    // (Drones have a list of their own, Rigger 5.0 p. 122-126.)
    return drone === !!need?.categoriesContains;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Weapons for a mount
// ---------------------------------------------------------------------------------------------------------------------
export interface GunChoice {
  /** PlanLine.gun */
  id: string;
  name: string;
  damage: string;
  ap: string;
  /** A weapon to buy. */
  entry?: ShopEntry;
  q?: PriceQuote;
  own?: Weapon;
}
type WeaponStats = { type?: string; skill?: string; damage?: string; ap?: number | string; reach?: number; accessory?: boolean };
/** A catalog weapon as the mount rules read it. */
const asWeapon = (item: ShopItem) => {
  const s = (item.stats || {}) as WeaponStats;
  return { name: item.name, nameFr: item.nameFr, category: item.category, kind: s.type === 'melee' ? 'melee' as const : 'ranged' as const, skill: s.skill || '', reach: Number(s.reach) || 0 };
};
/** The runner's weapons in hand that fit on this mount, then those of the catalog. `taken`: already planned for another one. */
export function gunsFor({ shop, actor, catalog }: GarageCtx, size: MountSize, taken: Set<string>, books: VehicleBook[], label: (w: Weapon) => string): GunChoice[] {
  const mount = { mount: { size } };
  const own = (actor.weapons || []).filter((w) => w && !w.vehicleId && !w.augId && !w.natural && !w.factory && !taken.has(w.id) && !mountMisfit(mount, w))
    .map((w) => ({ id: w.id, name: label(w), damage: String(w.damage || ''), ap: String(w.ap ?? 0), own: w }));
  const store = catalog.entries.filter(({ file, item }) => {
    if (file !== 'weapons' || !item || (item.stats as WeaponStats)?.accessory || (item.source !== 'SR5' && !books.includes(item.source as VehicleBook))) return false;
    const w = asWeapon(item);
    return w.kind === 'ranged' && weaponClass(w) !== 'never' && !mountMisfit(mount, w);
  }).map((entry) => {
    const s = (entry.item!.stats || {}) as WeaponStats;
    return { id: entry.ref, name: entry.name, damage: String(s.damage || ''), ap: String(s.ap ?? 0), entry, q: quote(entry.item!, { rating: entry.item!.rating?.min, markup: shop?.markup || 0 }) };
  });
  return [...own, ...store.sort((a, b) => a.name.localeCompare(b.name))];
}

/** Cart lines of a planned part: a bought weapon is a line of its own, the mount points to it. */
export function cartLines(l: PlanLine, vehicleId: string, catalog: ShopCatalog): CartLine[] {
  const gun = l.gun ? catalog.byId.get(l.gun) : undefined;
  return [
    ...(gun ? [{ ref: gun.ref, qty: 1, name: gun.name, uid: `${l.uid}-gun`, ...(gun.item?.rating ? { rating: gun.item.rating.min } : {}) }] : []),
    {
      ref: l.ref, qty: 1, name: catalog.byId.get(l.ref)?.name, uid: l.uid, target: { itemId: vehicleId }, ...(l.rating ? { rating: l.rating } : {}), ...(l.mount ? { mount: l.mount } : {}),
      ...(l.place ? { place: l.place } : {}), ...(l.gun ? { gun: l.gun } : {}), ...(l.change ? { change: l.change } : {}),
    },
  ];
}

/**
 * What a fitted mount can be changed into in the builder: itself, or for a core mount at a Rigger 5.0 table the closest one
 * (a core mount covers a 90° arc). Null: it stays as it is (a model's special mount, a mount of a book not in use).
 */
export function editable(m: VehicleMod, family: MountFamily): VehicleMount | null {
  const mt = m.mount;
  if (!mt || mt.only) return null;
  const { only, ...now } = mt;
  if (MOUNTS[mt.size].family === family) return now;
  if (MOUNTS[mt.size].family !== 'core') return null;
  const heavy = mt.size === 'heavy';
  if (family === 'drone') return { size: heavy ? 'drone-heavy' : 'drone-large' };
  return { size: heavy ? 'r5-heavy' : 'r5-standard', turn: 'flexible', ...(mt.manual ? { manual: true } : {}), ...(mt.bins ? { bins: mt.bins } : {}) };
}

/** A mount being built, placed on the vehicle although there may be no room for it. */
export const draftMount = (size: MountSize, code: string, place: string | null): VehicleMod =>
  ({ id: 'draft', name: MOUNTS[size].name, slots: mountTotals(mountFrom(size, code)).slots, category: 'Weapons', mount: mountFrom(size, code), ...(place ? { place } : {}) }) as VehicleMod;
