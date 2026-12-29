// Weapon mounts of vehicles and drones (SR5 p. 461), pure rules used by the server, the shop and the sheet.
// A mount is a vehicle modification with a `mount` field (vehicle.mods[]); a mounted weapon points to it with `mountId`
// (and to its vehicle with `vehicleId`). A weapon with a `vehicleId` alone was mounted before the app had mounts, or by
// the GM without one: it keeps firing as before.
import type { Actor, Autosoft, CatalogItem, MountSize, Vehicle, VehicleMod, Weapon } from './types.ts';

const tk = (s: string): string => s;

/** Catalog ids (Chummer's) and values of the two core mounts: 90° arc, remotely operated. */
export const CORE_MOUNTS: Record<MountSize, { id: string; name: string; nameFr: string; cost: number; avail: string; slots: number; units: number; rounds: number }> = {
  standard: { id: '079a5c61-aee6-4383-81b7-32540f7a0a0b', name: 'Weapon Mount (Standard)', nameFr: "Monture d'arme (standard)", cost: 2500, avail: '8F', slots: 3, units: 1, rounds: 250 },
  heavy: { id: 'a567c5d3-38b8-496a-add8-1e176384e935', name: 'Weapon Mount (Heavy)', nameFr: "Monture d'arme (lourde)", cost: 5000, avail: '14F', slots: 6, units: 2, rounds: 500 },
};
export const MOUNT_SIZES: MountSize[] = ['standard', 'heavy'];
/** Labels of a mount row (sheet, shop). */
export const MOUNT_SIZE_LABELS: Record<MountSize, string> = { standard: tk('Standard mount'), heavy: tk('Heavy mount') };
export const MOUNT_HOLDS: Record<MountSize, string> = {
  standard: tk('Assault rifle or smaller, 250 rounds'),
  heavy: tk('Any weapon, 500 belted rounds or Body rockets / missiles'),
};

type VehicleLike = Pick<Vehicle, 'body' | 'mods'>;
type CatalogVehicle = { stats?: { slotBonus?: Record<string, number>; mounts?: FactoryMount[]; weapons?: Array<{ id: string; name: string }>; autosofts?: Array<Omit<Autosoft, 'id'>> } } | null | undefined;
/** A mount a model is sold with (catalog stats.mounts). */
export interface FactoryMount {
  size: MountSize;
  manual?: boolean;
  only?: string;
}

/** The installed mounts of a vehicle. */
export const vehicleMounts = (v: Pick<Vehicle, 'mods'> | null | undefined): VehicleMod[] => (v?.mods || []).filter((m) => m?.mount);

/**
 * How many standard mounts a vehicle takes: unaugmented Body / 3, rounded down (SR5 p. 461). The mount bonus of a model
 * (catalog slotBonus.Weapons) raises that Body: the Roto-Drone counts as Body + 3 (SR5 p. 466).
 */
export function mountLimit(v: Pick<Vehicle, 'body'>, cat?: CatalogVehicle): number {
  return Math.max(0, Math.floor(((Number(v?.body) || 0) + (Number(cat?.stats?.slotBonus?.Weapons) || 0)) / 3));
}
/** Mounts used: a heavy one counts as two; the special mounts of a model (`only`: the Duelist's swords) are on top of the rule. */
export const mountsUsed = (v: Pick<Vehicle, 'mods'>): number => vehicleMounts(v).reduce((n, m) => n + (m.mount!.only ? 0 : CORE_MOUNTS[m.mount!.size].units), 0);

const HEAVY_CATEGORY = /sniper|laser|machine gun|cannon|launcher|mitrailleuses? (l[ée]g[èe]res?|moyennes?|lourdes?)|canon|lance-(grenades?|missiles?)|fusils? de pr[ée]cision/i;
/** Bigger than an assault rifle: only a heavy mount holds it (Chummer's category lists of the two core mounts). */
export const needsHeavyMount = (w: Pick<Weapon, 'skill' | 'category'>): boolean => w.skill === 'heavy_weapons' || HEAVY_CATEGORY.test(String(w.category || ''));

type NamedWeapon = Pick<Weapon, 'kind' | 'skill' | 'category' | 'name'> & { nameFr?: string; nameEn?: string };
/** Why a weapon cannot go on this mount (null = it fits; whether the mount is free is checked apart). */
export function mountMisfit(m: Pick<VehicleMod, 'mount'>, w: NamedWeapon): string | null {
  const mt = m.mount!;
  if (mt.only) {
    const want = mt.only.toLowerCase();
    return [w.name, w.nameEn].some((n) => String(n || '').toLowerCase() === want) ? null : tk('This mount only holds: {weapon}');
  }
  if (w.kind === 'melee') return tk('Only a ranged weapon can be mounted');
  if (w.skill === 'throwing_weapons' || /^(bows|arcs)$/i.test(String(w.category || '').trim())) return tk('{weapon} cannot be mounted on a vehicle');
  if (mt.size === 'standard' && needsHeavyMount(w)) return tk('{weapon} is too big for a standard mount: it needs a heavy one');
  return null;
}

/** The weapon on a mount. */
export const weaponOnMount = (weapons: Weapon[] | null | undefined, mountId: string): Weapon | null => (weapons || []).find((w) => w?.mountId === mountId) || null;
/** The mount a weapon sits on (null: mounted without one). */
export const mountOf = (v: Pick<Vehicle, 'mods'> | null | undefined, w: Pick<Weapon, 'mountId'> | null | undefined): VehicleMod | null =>
  (w?.mountId && vehicleMounts(v).find((m) => m.id === w.mountId)) || null;
/** Free mounts of a vehicle this weapon fits on, the smallest first. */
export function freeMountsFor(v: Pick<Vehicle, 'mods'>, weapons: Weapon[] | null | undefined, w: Weapon): VehicleMod[] {
  return vehicleMounts(v).filter((m) => !weaponOnMount(weapons, m.id) && !mountMisfit(m, w)).sort((a, b) => CORE_MOUNTS[a.mount!.size].units - CORE_MOUNTS[b.mount!.size].units);
}
/**
 * Fired by a remote system although the vehicle is driven by hand: a mount without manual operation (SR5 p. 461, « All
 * weapon mounts are operated remotely »), so Gunnery + LOG (p. 183). A weapon without a mount keeps the control mode's rule.
 */
export const remoteMount = (v: Pick<Vehicle, 'mods'> | null | undefined, w: Pick<Weapon, 'mountId'> | null | undefined): boolean => {
  const m = mountOf(v, w);
  return !!m && !m.mount!.manual;
};

/** A new mount for vehicle.mods. */
export function newMount(id: string, mount: NonNullable<VehicleMod['mount']>, included = false): VehicleMod {
  const c = CORE_MOUNTS[mount.size];
  return {
    id, catalogId: c.id, name: c.name, nameFr: c.nameFr, category: 'Weapons', slots: included ? 0 : c.slots, cost: included ? 0 : c.cost, avail: c.avail, source: 'SR5', page: 461,
    ...(included ? { included: true } : {}), mount: { size: mount.size, ...(mount.manual ? { manual: true } : {}), ...(mount.only ? { only: mount.only } : {}) },
  };
}

type WeaponEntry = Pick<CatalogItem, 'id' | 'name' | 'nameFr' | 'category' | 'source' | 'page'> & { stats?: unknown };
/**
 * Give a vehicle what its model is sold with (SR5 pp. 464-466): its mounts, and for the Duelist its two swords and their
 * Targeting autosoft. Only what is missing is added, so it can run again on a vehicle bought before the app had mounts.
 * → how many things were added. `findWeapon` gives the catalog weapon.
 */
export function addFactoryMounts(
  actor: { weapons?: Weapon[] },
  v: Vehicle,
  cat: CatalogVehicle,
  makeId: (prefix: string) => string,
  findWeapon: (ref: { id: string; name: string }) => WeaponEntry | null | undefined = () => null,
): number {
  const st = cat?.stats;
  if (!st?.mounts?.length) return 0;
  let added = 0;
  const have = vehicleMounts(v).filter((m) => m.included);
  for (const f of st.mounts) {
    const i = have.findIndex((m) => m.mount!.size === f.size && (m.mount!.only || '') === (f.only || ''));
    if (i >= 0) have.splice(i, 1);
    else {
      (v.mods ||= []).push(newMount(makeId('mod'), f, true));
      added++;
    }
  }
  for (const ref of st.weapons || []) {
    const free = vehicleMounts(v).find((m) => m.included && m.mount!.only === ref.name && !weaponOnMount(actor.weapons, m.id));
    const w = free && findWeapon(ref);
    if (!free || !w) continue;
    const s = (w.stats || {}) as Record<string, unknown>;
    (actor.weapons ||= []).push({
      id: makeId('wpn'), name: w.name, ...(w.nameFr ? { nameFr: w.nameFr } : {}), catalogId: w.id, category: w.category || '', kind: s.type === 'melee' ? 'melee' : 'ranged', skill: String(s.skill || 'exotic_weapon'),
      accuracy: s.accuracy ?? 0, damage: String(s.damage ?? ''), ap: s.ap ?? 0, mode: String(s.mode || ''), rc: Number(s.rc) || 0, ammo: String(s.ammo || ''), reach: Number(s.reach) || 0,
      ...(w.source ? { source: w.source, page: w.page } : {}), vehicleId: v.id, mountId: free.id, factory: true,
    } as Weapon);
    added++;
  }
  for (const a of st.autosofts || []) {
    if ((v.autosofts || []).some((x) => x.kind === a.kind && (x.target || '') === (a.target || ''))) continue;
    (v.autosofts ||= []).push({ id: makeId('soft'), ...a });
    added++;
  }
  return added;
}

/**
 * After a vehicle or a mount left the sheet: its weapons come off (back in the owner's hands), those delivered with the
 * vehicle go with it. Weapons mounted without a mount stay on a vehicle that is still there.
 */
export function releaseWeapons(actor: Pick<Actor, 'vehicles' | 'weapons'>): void {
  if (!Array.isArray(actor.weapons)) return;
  actor.weapons = actor.weapons.filter((w) => {
    if (!w?.vehicleId) return true;
    const v = (actor.vehicles || []).find((x) => x?.id === w.vehicleId);
    if (v && (!w.mountId || mountOf(v, w))) return true;
    if (w.factory) return false;
    delete w.vehicleId;
    delete w.mountId;
    return true;
  });
}

/** Damage Strength of a melee weapon on a vehicle: its Body, as Chummer5a counts it. */
export const vehicleStrength = (v: VehicleLike): number => Number(v.body) || 0;
