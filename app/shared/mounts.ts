// Weapon mounts of vehicles and drones (SR5 p. 461, Rigger 5.0 p. 124 and 163), pure rules used by the server, the shop
// and the sheet.
// A mount is a vehicle modification with a `mount` field (vehicle.mods[]); a mounted weapon points to it with `mountId`
// (and to its vehicle with `vehicleId`). A weapon with a `vehicleId` alone was mounted before the app had mounts, or by
// the GM without one: it keeps firing as before.
import type { Actor, Autosoft, CatalogItem, Legality, MountSize, Vehicle, VehicleMod, VehicleMount, Weapon } from './types.ts';

const tk = (s: string): string => s;

/** Kinds of weapons, for what a mount holds. */
export type WeaponClass =
  | 'melee' | 'smallPistol' | 'heavyPistol' | 'machinePistol' | 'smg' | 'rifle' | 'shotgun' | 'sniper' | 'exotic'
  | 'grenadeLauncher' | 'machineGun' | 'heavyMachineGun' | 'laser' | 'missileLauncher' | 'cannon' | 'never';
/** Which rules a mount comes from: core, Rigger 5.0 vehicles, Rigger 5.0 drones. */
export type MountFamily = 'core' | 'r5' | 'drone';
export interface MountDef {
  /** Catalog id (Chummer's). */
  id: string;
  name: string;
  nameFr: string;
  family: MountFamily;
  cost: number;
  avail: number;
  legality: Legality;
  /** Modification slots (drones: Mod Points). */
  slots: number;
  /** Mounts it counts for with the core rule (Body ÷ 3). */
  units: number;
  page: number;
  /** Needs the big bracket of the 3D packs. */
  heavy?: boolean;
  /** Rigger 5.0 lists what each size holds; the core sizes: needsHeavyMount. */
  holds?: WeaponClass[];
}
const LIGHT: WeaponClass[] = ['melee', 'smallPistol', 'heavyPistol', 'machinePistol', 'smg'];
// (By the book and in Chummer, submachine guns and machine pistols are only listed for the light one.)
const STANDARD: WeaponClass[] = ['smallPistol', 'heavyPistol', 'rifle', 'shotgun', 'sniper', 'exotic'];
const HEAVY: WeaponClass[] = [...LIGHT, ...STANDARD, 'grenadeLauncher', 'machineGun', 'heavyMachineGun', 'laser', 'missileLauncher', 'cannon'];
const DRONE_SMALL: WeaponClass[] = ['melee', 'smallPistol', 'heavyPistol', 'machinePistol'];
const DRONE_STANDARD: WeaponClass[] = [...DRONE_SMALL, 'smg', 'grenadeLauncher'];
const DRONE_LARGE: WeaponClass[] = [...DRONE_STANDARD, 'rifle', 'shotgun'];
const DRONE_HUGE: WeaponClass[] = [...DRONE_LARGE, 'sniper', 'machineGun', 'laser'];
const r5 = (id: string, name: string, nameFr: string, slots: number, cost: number, avail: number, holds: WeaponClass[], heavy = false): MountDef =>
  ({ id, name: `Weapon Mount (${name}, Rigger 5.0)`, nameFr: `Monture d'arme (${nameFr}, Rigger 5.0)`, family: 'r5', slots, cost, avail, legality: 'F', units: heavy ? 2 : 1, page: 163, heavy, holds });
const drone = (id: string, name: string, nameFr: string, slots: number, cost: number, avail: number, legality: Legality, holds: WeaponClass[], heavy = false): MountDef =>
  ({ id, name: `Drone Weapon Mount (${name})`, nameFr: `Monture d'arme de drone (${nameFr})`, family: 'drone', slots, cost, avail, legality, units: heavy ? 2 : 1, page: 124, heavy, holds });

/**
 * Every mount size. Core: 90° arc, remotely operated. Rigger 5.0: the plain version, its options are in MOUNT_ROWS. (The
 * drones' « Micro » mount is left out: it holds a single bullet or dart, no weapon of the catalog.)
 */
export const MOUNTS: Record<MountSize, MountDef> = {
  standard: { id: '079a5c61-aee6-4383-81b7-32540f7a0a0b', name: 'Weapon Mount (Standard)', nameFr: "Monture d'arme (standard)", family: 'core', cost: 2500, avail: 8, legality: 'F', slots: 3, units: 1, page: 461 },
  heavy: { id: 'a567c5d3-38b8-496a-add8-1e176384e935', name: 'Weapon Mount (Heavy)', nameFr: "Monture d'arme (lourde)", family: 'core', cost: 5000, avail: 14, legality: 'F', slots: 6, units: 2, page: 461, heavy: true },
  'r5-light': r5('1b44540c-b463-47ed-b288-cf4a8e130eab', 'Light', 'légère', 1, 750, 6, LIGHT),
  'r5-standard': r5('4e9da56b-622c-439f-9718-98ac3a792351', 'Standard', 'standard', 2, 1500, 8, STANDARD),
  'r5-heavy': r5('73f6f721-9732-4773-8ce6-0e3f5222a49f', 'Heavy', 'lourde', 4, 4000, 12, HEAVY, true),
  'drone-mini': drone('94d06312-0487-4f3c-a8e9-e02ac2d04a2e', 'Mini', 'mini', 1, 800, 4, 'R', ['smallPistol', 'melee']),
  'drone-small': drone('9ee5e112-8ced-4266-9141-02ef18e33f43', 'Small', 'petite', 2, 1600, 8, 'R', DRONE_SMALL),
  'drone-standard': drone('0ec991be-a888-4547-8ca2-ad43d7c7399e', 'Standard', 'standard', 3, 2400, 10, 'F', DRONE_STANDARD),
  'drone-large': drone('2ab20ea4-441c-482d-977e-a5e90f37cb51', 'Large', 'grande', 4, 3200, 12, 'F', DRONE_LARGE),
  'drone-huge': drone('30099989-d8ca-4f9c-adf0-1de36b6f8ab6', 'Huge', 'énorme', 5, 4000, 16, 'F', DRONE_HUGE, true),
  'drone-heavy': drone('52973ba7-3dbb-49fe-9a4c-8105eb6ab4bc', 'Heavy', 'lourde', 6, 4800, 20, 'F', [...DRONE_HUGE, 'heavyMachineGun', 'cannon', 'missileLauncher'], true),
};
export const MOUNT_SIZES = Object.keys(MOUNTS) as MountSize[];
export const mountSizesOf = (family: MountFamily): MountSize[] => MOUNT_SIZES.filter((s) => MOUNTS[s].family === family);
/** Labels of a mount row (sheet, shop). */
export const MOUNT_SIZE_LABELS: Record<MountSize, string> = {
  standard: tk('Standard mount'), heavy: tk('Heavy mount'), 'r5-light': tk('Light mount'), 'r5-standard': tk('Standard mount'), 'r5-heavy': tk('Heavy mount'),
  'drone-mini': tk('Mini mount'), 'drone-small': tk('Small mount'), 'drone-standard': tk('Standard mount'), 'drone-large': tk('Large mount'), 'drone-huge': tk('Huge mount'), 'drone-heavy': tk('Heavy mount'),
};
export const MOUNT_HOLDS: Record<MountSize, string> = {
  standard: tk('Assault rifle or smaller, 250 rounds'),
  heavy: tk('Any weapon, 500 belted rounds or Body rockets / missiles'),
  'r5-light': tk('Melee weapons, pistols and submachine guns'),
  'r5-standard': tk('Pistols, rifles, shotguns, exotic weapons'),
  'r5-heavy': tk('Any weapon'),
  'drone-mini': tk('Hold-out or light pistol, blade or club without reach'),
  'drone-small': tk('Pistols, melee weapons'),
  'drone-standard': tk('Submachine gun, grenade launcher or smaller'),
  'drone-large': tk('Assault rifle, shotgun or smaller'),
  'drone-huge': tk('Sniper rifle, light or medium machine gun, or smaller'),
  'drone-heavy': tk('Any weapon'),
};

/** One choice of a Rigger 5.0 mount: what it adds, and the fields it sets on the mount. */
export interface MountOption {
  id: string;
  label: string;
  slots: number;
  cost: number;
  /** Cost per slot of the mount, this option's included (drones). */
  perSlot?: number;
  avail: number;
  set: Partial<Omit<VehicleMount, 'size'>>;
}
export interface MountRow {
  id: string;
  label: string;
  /** The first one is the plain mount. */
  options: MountOption[];
}
const PLAIN = { slots: 0, cost: 0, avail: 0, set: {} };
export const MOUNT_ROWS: Record<MountFamily, MountRow[]> = {
  // Manual operation, SR5 p. 461 (vehicles only).
  core: [
    { id: 'fired', label: tk('mount::Fired'), options: [
      { id: 'remote', label: tk('mount::Remotely'), ...PLAIN },
      { id: 'manual', label: tk('mount::By hand'), slots: 0, cost: 500, avail: 1, set: { manual: true } },
    ] },
  ],
  // Rigger 5.0 p. 162-163.
  r5: [
    { id: 'seen', label: tk('mount::Seen'), options: [
      { id: 'external', label: tk('mount::External'), ...PLAIN },
      { id: 'internal', label: tk('mount::Internal'), slots: 2, cost: 1500, avail: 2, set: { hide: 'internal' } },
      { id: 'concealed', label: tk('mount::Concealed'), slots: 4, cost: 4000, avail: 4, set: { hide: 'concealed' } },
    ] },
    { id: 'turns', label: tk('mount::Turns'), options: [
      { id: 'fixed', label: tk('mount::Fixed'), ...PLAIN },
      { id: 'flexible', label: tk('mount::90°'), slots: 1, cost: 2000, avail: 2, set: { turn: 'flexible' } },
      { id: 'turret', label: tk('mount::Turret'), slots: 2, cost: 5000, avail: 6, set: { turn: 'turret' } },
    ] },
    { id: 'fired', label: tk('mount::Fired'), options: [
      { id: 'remote', label: tk('mount::Remotely'), ...PLAIN },
      { id: 'manual', label: tk('mount::By hand'), slots: 1, cost: 500, avail: 1, set: { manual: true } },
      { id: 'armored', label: tk('mount::By hand, armored'), slots: 2, cost: 1500, avail: 4, set: { manual: true, armored: true } },
    ] },
  ],
  // Rigger 5.0 p. 124-125.
  drone: [
    { id: 'seen', label: tk('mount::Seen'), options: [
      { id: 'visible', label: tk('mount::In plain sight'), ...PLAIN },
      { id: 'panel', label: tk('mount::Blow-away panel'), slots: 0, cost: 0, perSlot: 25, avail: 0, set: { hide: 'panel' } },
      { id: 'popout', label: tk('mount::Pop-out'), slots: 1, cost: 0, perSlot: 100, avail: 0, set: { hide: 'popout' } },
    ] },
    { id: 'ammo', label: tk('mount::Ammo'), options: [
      { id: 'magazine', label: tk('mount::Its own'), ...PLAIN },
      { id: 'bin', label: tk('mount::Second bin'), slots: 1, cost: 50, avail: 0, set: { ammo: 'bin' } },
      { id: 'belt', label: tk('mount::Belt, 100'), slots: 2, cost: 500, avail: 0, set: { ammo: 'belt' } },
    ] },
  ],
};
/** One ammo bin (Rigger 5.0 p. 159-161). */
export const AMMO_BIN = { id: '6741d080-0e40-4941-a7b5-85ab3e1a9cb2', slots: 1, cost: 200, rounds: 250 };

const sets = (m: VehicleMount, o: MountOption): boolean => Object.entries(o.set).every(([k, v]) => m[k as keyof VehicleMount] === v);
/** The chosen option of each row of a mount. */
export const mountOptionsOf = (m: VehicleMount): Array<{ row: MountRow; option: MountOption }> =>
  MOUNT_ROWS[MOUNTS[m.size].family].map((row) => ({ row, option: [...row.options].reverse().find((o) => sets(m, o)) || row.options[0] }));
/** Slots, price and availability of a mount with its options and ammo bins. */
export function mountTotals(m: VehicleMount): { slots: number; cost: number; avail: number; legality: Legality } {
  const def = MOUNTS[m.size];
  const out = { slots: def.slots, cost: def.cost, avail: def.avail, legality: def.legality };
  for (const { option: o } of mountOptionsOf(m)) {
    out.slots += o.slots;
    out.cost += o.cost + (o.perSlot || 0) * (def.slots + o.slots);
    out.avail += o.avail;
  }
  const bins = Number(m.bins) || 0;
  return { ...out, slots: out.slots + bins * AMMO_BIN.slots, cost: out.cost + bins * AMMO_BIN.cost };
}
/** The most ammo bins a mount takes here (the book has no limit but the slots). */
export const MAX_BINS = 20;
const binsOf = (v: unknown): number => Math.max(0, Math.min(MAX_BINS, Math.round(Number(v) || 0)));
/** The options of a mount as text, the plain ones left out: 'concealed.turret.bins2'. It is the `mount` of a cart line. */
export const mountCode = (m: VehicleMount): string =>
  [...mountOptionsOf(m).filter(({ row, option }) => option !== row.options[0]).map(({ option }) => option.id), ...(binsOf(m.bins) ? [`bins${binsOf(m.bins)}`] : [])].join('.');
/** A mount from its size and the text of mountCode() (unknown options are ignored). */
export function mountFrom(size: MountSize, code?: string | null): VehicleMount {
  const ids = String(code || '').split('.');
  const bins = MOUNTS[size].family === 'r5' ? binsOf(ids.map((x) => /^bins(\d+)$/.exec(x)?.[1]).find(Boolean)) : 0;
  return Object.assign({ size }, ...MOUNT_ROWS[MOUNTS[size].family].map((row) => row.options.find((o) => ids.includes(o.id))?.set || {}), bins ? { bins } : {});
}
/** A mount from an untrusted payload, null when it is not one. */
export function cleanMount(raw: unknown): VehicleMount | null {
  const x = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const size = x.size as MountSize;
  if (!MOUNT_SIZES.includes(size)) return null;
  const only = String(x.only || '').slice(0, 60);
  const bins = binsOf(x.bins);
  if (MOUNTS[size].family === 'core') return { size, ...(x.manual ? { manual: true } : {}), ...(only ? { only } : {}), ...(bins ? { bins } : {}) };
  return { ...mountFrom(size, mountCode({ ...(x as object), size, manual: x.manual ? true : undefined, bins: 0 })), ...(only ? { only } : {}), ...(bins ? { bins } : {}) };
}
/** What sets a mount apart, as UI keys: ['mount::Concealed', 'mount::Turret']. */
export const mountTraits = (m: VehicleMount): string[] => mountOptionsOf(m).filter(({ row, option }) => option !== row.options[0]).map(({ option }) => option.label);

type VehicleLike = Pick<Vehicle, 'body' | 'mods'>;
type CatalogVehicle = { stats?: { slotBonus?: Record<string, number>; mounts?: FactoryMount[]; weapons?: Array<{ id: string; name: string }>; autosofts?: Array<Omit<Autosoft, 'id'>> } } | null | undefined;
/** A mount a model is sold with (catalog stats.mounts). */
export type FactoryMount = VehicleMount;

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
export const mountsUsed = (v: Pick<Vehicle, 'mods'>): number => vehicleMounts(v).reduce((n, m) => n + (m.mount!.only ? 0 : MOUNTS[m.mount!.size].units), 0);

const HEAVY_CATEGORY = /sniper|laser|machine gun|cannon|launcher|mitrailleuses? (l[ée]g[èe]res?|moyennes?|lourdes?)|canon|lance-(grenades?|missiles?)|fusils? de pr[ée]cision/i;
/** Bigger than an assault rifle: only a heavy mount holds it (Chummer's category lists of the two core mounts). */
export const needsHeavyMount = (w: Pick<Weapon, 'skill' | 'category'>): boolean => w.skill === 'heavy_weapons' || HEAVY_CATEGORY.test(String(w.category || ''));

/** Weapon categories (English or French, as stored) → class. The first match wins. */
const CLASSES: Array<[RegExp, WeaponClass]> = [
  [/^(bows|arcs)$|grenades?$|throwing/i, 'never'],
  [/taser|[ée]lectrique|hold-?outs?|de poche|light pistols?|pistolets? l[ée]gers?/i, 'smallPistol'],
  [/machine pistols?|pistolets?-mitrailleurs?/i, 'machinePistol'],
  [/submachine|mitraillettes?/i, 'smg'],
  [/heavy pistols?|pistolets? lourds?/i, 'heavyPistol'],
  [/heavy machine gun|mitrailleuses? lourdes?/i, 'heavyMachineGun'],
  [/machine gun|mitrailleuses?/i, 'machineGun'],
  [/cannon|canon/i, 'cannon'],
  [/grenade launcher|lance-grenades?/i, 'grenadeLauncher'],
  [/missile|rocket|roquette/i, 'missileLauncher'],
  [/laser/i, 'laser'],
  [/sniper|pr[ée]cision/i, 'sniper'],
  [/shotgun|[àa] pompe/i, 'shotgun'],
  [/rifle|carbine|carabine|fusils?/i, 'rifle'],
  [/exotic|exotique|flame|flamme|special|sp[ée]cial|crossbow|arbal[èe]te|underbarrel|mont[ée]es?/i, 'exotic'],
];
const SKILL_CLASS: Record<string, WeaponClass> = { pistols: 'heavyPistol', automatics: 'rifle', longarms: 'sniper', heavy_weapons: 'cannon', throwing_weapons: 'never' };
/** What kind of weapon it is, from its category, else from its skill. */
export function weaponClass(w: Pick<Weapon, 'kind' | 'skill' | 'category'>): WeaponClass {
  if (w.skill === 'unarmed_combat') return 'never'; // fists, and what is worn on them
  if (w.kind === 'melee') return 'melee';
  if (w.skill === 'throwing_weapons') return 'never';
  const c = String(w.category || '').trim();
  return CLASSES.find(([re]) => re.test(c))?.[1] || SKILL_CLASS[w.skill] || 'exotic';
}

type NamedWeapon = Pick<Weapon, 'kind' | 'skill' | 'category' | 'name'> & { nameFr?: string; nameEn?: string; reach?: number };
/** Why a weapon cannot go on this mount (null = it fits; whether the mount is free is checked apart). */
export function mountMisfit(m: Pick<VehicleMod, 'mount'>, w: NamedWeapon): string | null {
  const mt = m.mount!;
  if (mt.only) {
    const want = mt.only.toLowerCase();
    return [w.name, w.nameEn].some((n) => String(n || '').toLowerCase() === want) ? null : tk('This mount only holds: {weapon}');
  }
  const holds = MOUNTS[mt.size].holds;
  if (holds) {
    const c = weaponClass(w);
    if (c === 'never') return tk('{weapon} cannot be mounted on a vehicle');
    return holds.includes(c) && !(mt.size === 'drone-mini' && c === 'melee' && Number(w.reach) > 0) ? null : tk('{weapon} does not fit on this kind of mount');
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
const sizeRank = (m: VehicleMod): number => MOUNT_SIZES.indexOf(m.mount!.size);
/** Free mounts of a vehicle this weapon fits on, the smallest first. */
export function freeMountsFor(v: Pick<Vehicle, 'mods'>, weapons: Weapon[] | null | undefined, w: Weapon): VehicleMod[] {
  return vehicleMounts(v).filter((m) => !weaponOnMount(weapons, m.id) && !mountMisfit(m, w)).sort((a, b) => sizeRank(a) - sizeRank(b));
}
/**
 * Fired by a remote system although the vehicle is driven by hand: a mount without manual operation (SR5 p. 461, « All
 * weapon mounts are operated remotely »), so Gunnery + LOG (p. 183). A weapon without a mount keeps the control mode's rule.
 */
export const remoteMount = (v: Pick<Vehicle, 'mods'> | null | undefined, w: Pick<Weapon, 'mountId'> | null | undefined): boolean => {
  const m = mountOf(v, w);
  return !!m && !m.mount!.manual;
};

/** Rigger 5.0 p. 163: fired by hand means only by hand (no remote control, no jumped-in rigger, no autopilot). */
export const handOnlyMount = (v: Pick<Vehicle, 'mods'> | null | undefined, w: Pick<Weapon, 'mountId'> | null | undefined): boolean => {
  const m = mountOf(v, w)?.mount;
  return !!m?.manual && MOUNTS[m.size].family === 'r5';
};

/** A new mount for vehicle.mods. */
export function newMount(id: string, mount: VehicleMount, included = false): VehicleMod {
  const c = MOUNTS[mount.size];
  const total = mountTotals(mount);
  return {
    id, catalogId: c.id, name: c.name, nameFr: c.nameFr, category: 'Weapons', slots: included ? 0 : total.slots, cost: included ? 0 : total.cost, avail: `${total.avail}${total.legality}`,
    source: c.family === 'core' ? 'SR5' : 'R5', page: c.page, ...(included ? { included: true } : {}), mount: cleanMount(mount)!,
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
  const take = (test: (m: VehicleMod) => boolean): boolean => {
    const i = have.findIndex(test);
    if (i >= 0) have.splice(i, 1);
    return i >= 0;
  };
  const missing = st.mounts.filter((f) => !take((m) => m.mount!.size === f.size && (m.mount!.only || '') === (f.only || '')));
  for (const f of missing) {
    // (One the runner had changed for another size still counts.)
    if (f.only || !take((m) => !m.mount!.only)) {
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
