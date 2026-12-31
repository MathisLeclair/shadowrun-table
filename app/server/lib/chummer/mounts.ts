// Weapon mounts of vehicles in .chum5 files (<vehicle><weaponmounts><weaponmount>, SR5 p. 461, R5 p. 124 and 163;
// shared/mounts.ts). Their options are <weaponmountoption> nodes; ammo bins and what is added to a drone's mount are <mod>
// nodes of the mount. Chummer's « Micro (Drone) » mount stays in the file untouched: the sheet has no weapon for it.
import crypto from 'node:crypto';
import { el, parseXml, type Element } from './xml.ts';
import { appCatalog } from './data.ts';
import { AMMO_BIN, MOUNTS, MOUNT_SIZES, mountCode, mountFrom, mountOptionsOf, newMount, vehicleMounts } from '../../../shared/mounts.ts';
import type { Actor, MountSize, Vehicle, VehicleMod, VehicleMount, VehicleStats, Weapon } from '../../../shared/types.ts';

const lower = (s: unknown): string => String(s ?? '').trim().toLowerCase();
const mountNodes = (vehicle: Element): Element[] => vehicle.get('weaponmounts')?.all('weaponmount') || [];
const isIncluded = (n: Element): boolean => n.val('included') === 'True';
const optionsOf = (n: Element): Element[] => n.get('weaponmountoptions')?.all('weaponmountoption') || [];
const modsOf = (n: Element): Element[] => n.get('mods')?.all('mod') || [];

/** Which mounts an import reads: the core ones only (imports before 2027-01), or all of them. */
export type MountLevel = 'core' | 'all';

/** App option (mountCode) → its <weaponmountoption>: sourceid, name, category, slots, avail, cost. */
type OptionSpec = readonly [id: string, name: string, category: 'Control' | 'Flexibility' | 'Visibility', slots: number, avail: number, cost: number];
const CORE_OPTIONS: Record<string, OptionSpec> = {
  remote: ['70f99fae-470f-442c-a607-ef3465e27f37', 'Remote [SR5]', 'Control', 0, 0, 0],
  manual: ['741bb6e2-0c6b-4af2-82b0-0c4b14c60367', 'Manual [SR5]', 'Control', 0, 1, 500],
};
const CORE_FIXED: OptionSpec[] = [
  ['4a020775-9258-486a-a03f-7a48dd5c3bf9', 'Flexible [SR5]', 'Flexibility', 0, 0, 0],
  ['582c31e0-1374-4ebb-b201-a20cb815d6dd', 'External [SR5]', 'Visibility', 0, 0, 0],
];
const R5_OPTIONS: Record<string, OptionSpec> = {
  external: ['20e7d5d5-da20-4466-99b7-977a578155e4', 'External', 'Visibility', 0, 0, 0],
  internal: ['4d90a1e3-8602-488e-b837-f155b4549084', 'Internal', 'Visibility', 2, 2, 1500],
  concealed: ['ad732625-c8bc-4e24-bc84-90c8449e82d5', 'Concealed', 'Visibility', 4, 4, 4000],
  fixed: ['5d53c232-c18d-4546-bb50-5325f57eb422', 'Fixed', 'Flexibility', 0, 0, 0],
  flexible: ['8a0be4c4-5717-4a82-a1cd-35cd0315d180', 'Flexible', 'Flexibility', 1, 2, 2000],
  turret: ['12342330-446f-4e2f-ad9b-6ccdc4d89a9b', 'Turret', 'Flexibility', 2, 6, 5000],
  remote: ['df720a43-31aa-4053-9f2e-30ec4923cfe8', 'Remote', 'Control', 0, 0, 0],
  manual: ['0c05f936-4826-418f-b798-848dafa4b4a0', 'Manual', 'Control', 1, 1, 500],
  armored: ['05995261-b645-48b5-9a54-9f26becc9d5d', 'Armored Manual', 'Control', 2, 4, 1500],
};
const DRONE_FIXED: OptionSpec[] = [
  ['be56fb91-88d3-4bfb-8e42-d12929b44fe5', 'None', 'Control', 0, 0, 0],
  ['c6939caa-e94d-4db3-94f6-a46fbcc4df07', 'None', 'Flexibility', 0, 0, 0],
  ['b7333366-24bf-4f47-bb68-b1cfe8f450fd', 'None', 'Visibility', 0, 0, 0],
];
/** App option of a drone's mount → its <mod>: sourceid, name, slots, cost, ammo bonus (%), ammo replaced. */
const DRONE_MODS: Record<string, { id: string; name: string; slots: number; cost: string; percent?: string; replace?: string }> = {
  panel: { id: '45d84d77-5461-4441-a529-527aba347334', name: 'Blow-Away Panel Weapon Mount Add-on (Drone)', slots: 0, cost: '25' },
  popout: { id: 'dd03dc64-64e1-49a7-8836-d932cd4cb95b', name: 'Pop-Out Weapon Mount Add-on (Drone)', slots: 1, cost: 'Slots * 100' },
  bin: { id: 'c3f9f5a4-b8d4-11e6-80f5-76304dec7eb7', name: 'Expanded Ammunition Bay (Second Bin) Weapon Mount Add-on (Drone)', slots: 1, cost: '50', percent: '100' },
  belt: { id: 'c3f9fa86-b8d4-11e6-80f5-76304dec7eb7', name: 'Expanded Ammunition Bay (Belt-Feed) Weapon Mount Add-on (Drone)', slots: 2, cost: '500', replace: '100(belt)' },
};

/** The app mount of a node of this size. */
function readMount(node: Element, size: MountSize, level: MountLevel): VehicleMount {
  const family = MOUNTS[size].family;
  const has = (list: Element[], id: string): boolean => list.some((n) => lower(n.val('sourceid')) === id);
  const bins = level === 'all' ? modsOf(node).filter((n) => lower(n.val('sourceid')) === AMMO_BIN.id).length : 0;
  if (family === 'core') return { size, ...(optionsOf(node).some((o) => o.val('category') === 'Control' && /manual/i.test(o.val('name'))) ? { manual: true } : {}), ...(bins ? { bins } : {}) };
  const ids = family === 'r5'
    ? Object.keys(R5_OPTIONS).filter((k) => has(optionsOf(node), R5_OPTIONS[k][0]))
    : Object.keys(DRONE_MODS).filter((k) => has(modsOf(node), DRONE_MODS[k].id));
  return mountFrom(size, [...ids, ...(bins ? [`bins${bins}`] : [])].join('.'));
}

/** The mounts of a <vehicle>: each node with its app mount (no weapon yet). */
export function readMounts(vehicle: Element, makeId: (prefix: string) => string, level: MountLevel = 'all'): Array<{ node: Element; mod: VehicleMod }> {
  const out: Array<{ node: Element; mod: VehicleMod }> = [];
  const sid = lower(vehicle.val('sourceid'));
  const stats = sid ? (appCatalog('vehicles').list.find((x) => lower(x.id) === sid) as { stats?: VehicleStats } | undefined)?.stats : undefined;
  let built = 0;
  for (const node of mountNodes(vehicle)) {
    // A core model's own mounts carry Rigger 5.0 ids in the file: they are the catalog's, in the same order.
    const factory = isIncluded(node) ? stats?.mounts?.[built++] : undefined;
    const size: MountSize | undefined = factory?.size || MOUNT_SIZES.find((s) => (level === 'all' || MOUNTS[s].family === 'core') && MOUNTS[s].id === lower(node.val('sourceid')));
    if (!size) continue;
    const { only, ...own } = factory || { only: undefined };
    const read = readMount(node, size, level);
    const mod = newMount(makeId('sub'), only ? { ...own, size, only } : { ...own, ...read }, isIncluded(node));
    if (node.val('guid')) mod.chummerGuid = lower(node.val('guid'));
    const cost = Number(node.val('cost'));
    if (!mod.included && MOUNTS[size].family === 'core' && Number.isFinite(cost)) {
      mod.cost = cost + (read.manual ? Number(optionsOf(node).find((o) => o.val('category') === 'Control')?.val('cost')) || 0 : 0) + (read.bins || 0) * AMMO_BIN.cost;
    }
    out.push({ node, mod });
  }
  return out;
}
/** Did an import that read the core mounts only miss some of this file? */
export function missedMounts(xml: string): boolean {
  if (!xml.includes('<weaponmount>')) return false;
  const id = (): string => '';
  return (parseXml(xml).root.get('vehicles')?.all('vehicle') || []).some((v) => {
    const all = readMounts(v, id, 'all');
    const core = readMounts(v, id, 'core');
    return all.length !== core.length || all.some((m, i) => mountCode(m.mod.mount!) !== mountCode(core[i].mod.mount!));
  });
}

/** Chummer's <weaponmountcategories> of each size. */
const MELEE = 'Blades,Clubs,Improvised Weapons,Exotic Melee Weapons,Cyberweapon,Bio-Weapon,Unarmed';
const PISTOLS = 'Tasers,Holdouts,Light Pistols,Heavy Pistols';
const CORE_STANDARD = 'Blades,Clubs,Exotic Melee Weapons,Crossbows,Tasers,Holdouts,Light Pistols,Heavy Pistols,Machine Pistols,Submachine Guns,Assault Rifles,Shotguns,Exotic Ranged Weapons,Flamethrowers,Special Weapons,Sporting Rifles';
const BIG = 'Light Machine Guns,Medium Machine Guns,Heavy Machine Guns,Assault Cannons,Grenade Launchers,Missile Launchers,Laser Weapons';
const R5_STANDARD = `${PISTOLS},Assault Rifles,Sniper Rifles,Shotguns,Exotic Ranged Weapons,Flamethrowers,Special Weapons`;
const DRONE_SMALL = `${MELEE},${PISTOLS},Machine Pistols`;
const DRONE_LARGE = `${DRONE_SMALL},Submachine Guns,Assault Rifles,Shotguns,Grenade Launchers,Sporting Rifles`;
const DRONE_HUGE = `${DRONE_LARGE},Machine Guns,Laser Weapons,Light Machine Guns,Medium Machine Guns,Sniper Rifles`;
const CATEGORIES: Record<MountSize, string> = {
  standard: CORE_STANDARD,
  heavy: `${CORE_STANDARD},Sniper Rifles,${BIG}`,
  'r5-light': `${MELEE},${PISTOLS},Machine Pistols,Submachine Guns`,
  'r5-standard': R5_STANDARD,
  'r5-heavy': `${R5_STANDARD},${BIG}`,
  'drone-mini': 'Tasers,Holdouts,Light Pistols,Grenades,Blades,Clubs',
  'drone-small': DRONE_SMALL,
  'drone-standard': `${DRONE_SMALL},Submachine Guns,Grenade Launchers`,
  'drone-large': DRONE_LARGE,
  'drone-huge': DRONE_HUGE,
  'drone-heavy': `${DRONE_HUGE},Assault Cannons,Missile Launchers,Heavy Machine Guns`,
};
/** Chummer's names of the sizes. */
const SIZE_NAMES: Record<MountSize, string> = {
  standard: 'Standard [SR5]', heavy: 'Heavy [SR5]', 'r5-light': 'Light', 'r5-standard': 'Standard', 'r5-heavy': 'Heavy', 'drone-mini': 'Mini (Drone)', 'drone-small': 'Small (Drone)',
  'drone-standard': 'Standard (Drone)', 'drone-large': 'Large (Drone)', 'drone-huge': 'Huge (Drone)', 'drone-heavy': 'Heavy (Drone)',
};

const optionNode = ([sourceid, name, category, slots, avail, cost]: OptionSpec): Element =>
  el('weaponmountoption', [el('sourceid', sourceid), el('guid', crypto.randomUUID()), el('name', name), el('category', category), el('slots', String(slots)), el('avail', String(avail)), el('cost', String(cost))]);
const modNode = (m: { id: string; name: string; category: string; slots: number; cost: string; avail: string; page: number; bonus?: string; percent?: string; replace?: string }): Element =>
  el('mod', [
    el('sourceid', m.id), el('guid', crypto.randomUUID()), el('name', m.name), el('category', m.category), el('limit', ''), el('slots', String(m.slots)), el('capacity', ''), el('rating', '0'), el('maxrating', '0'),
    el('ratinglabel', 'String_Rating'), el('conditionmonitor', '0'), el('avail', m.avail), el('cost', m.cost), el('markup', '0'), el('extra', ''), el('source', 'R5'), el('page', String(m.page)), el('included', 'False'),
    el('equipped', 'True'), el('wirelesson', 'False'), el('subsystems', ''), el('weaponmountcategories', ''), el('ammobonus', m.bonus || '0'), el('ammobonuspercent', m.percent || '0'), el('ammoreplace', m.replace || ''),
    el('weapons', ''), el('bonus'), el('notes', ''), el('discountedcost', 'False'), el('sortorder', '0'), el('stolen', 'False'),
  ]);
/** What the options of a mount are in the file. */
function specsOf(m: VehicleMount): { options: OptionSpec[]; mods: string[] } {
  const family = MOUNTS[m.size].family;
  const ids = mountOptionsOf(m).map(({ option }) => option.id);
  if (family === 'core') return { options: [...ids.map((id) => CORE_OPTIONS[id]), ...CORE_FIXED], mods: [] };
  if (family === 'r5') return { options: ids.map((id) => R5_OPTIONS[id]), mods: [] };
  return { options: DRONE_FIXED, mods: ids.filter((id) => DRONE_MODS[id]) };
}
const droneMod = (id: string): Element => modNode({ ...DRONE_MODS[id], category: 'All', avail: '0', page: 124 });
const binMod = (): Element => modNode({ id: AMMO_BIN.id, name: 'Ammo Bin', category: 'Weapons', slots: AMMO_BIN.slots, cost: String(AMMO_BIN.cost), avail: '6R', page: 159, bonus: String(AMMO_BIN.rounds) });

/** A new <weaponmount> node. */
export function buildMount(m: VehicleMod, guid: string): Element {
  const { size, only, bins } = m.mount!;
  const def = MOUNTS[size];
  const { options, mods } = specsOf(m.mount!);
  return el('weaponmount', [
    el('sourceid', def.id), el('guid', guid), el('name', SIZE_NAMES[size]), el('category', 'Size'), el('limit', ''), el('slots', m.included ? '0' : String(def.slots)),
    el('avail', `${def.avail}${def.legality}`), el('cost', m.included ? '0' : String(def.cost)), el('markup', '0'), el('extra', ''), el('source', def.family === 'core' ? 'SR5' : 'R5'), el('page', String(def.page)),
    el('included', m.included ? 'True' : 'False'), el('equipped', 'True'), el('weaponmountcategories', CATEGORIES[size]), ...(only ? [el('allowedweapons', only)] : []), el('weapons', ''),
    el('weaponmountoptions', options.map(optionNode)), el('mods', [...mods.map(droneMod), ...Array.from({ length: bins || 0 }, binMod)]),
    el('notes', m.notes || ''), el('discountedcost', 'False'), el('sortorder', '0'), el('stolen', 'False'),
  ]);
}

/** Change the options and ammo bins of a <weaponmount> from what they were at the last sync. */
function patchMount(node: Element, was: VehicleMount, now: VehicleMount): void {
  const child = (name: string): Element => node.child(name) || node.append(el(name)).child(name)!;
  const [a, b] = [specsOf(was), specsOf(now)];
  for (const spec of b.options) {
    if (a.options.some((o) => o[0] === spec[0])) continue;
    const old = optionsOf(node).find((o) => o.val('category') === spec[2]);
    if (old) child('weaponmountoptions').remove(old);
    child('weaponmountoptions').children.unshift(optionNode(spec));
  }
  const drop = (id: string): void => {
    const n = modsOf(node).find((x) => lower(x.val('sourceid')) === id);
    if (n) child('mods').remove(n);
  };
  for (const id of a.mods) if (!b.mods.includes(id)) drop(DRONE_MODS[id].id);
  for (const id of b.mods) if (!a.mods.includes(id)) child('mods').children.push(droneMod(id));
  for (let n = was.bins || 0; n < (now.bins || 0); n++) child('mods').children.push(binMod());
  for (let n = was.bins || 0; n > (now.bins || 0); n--) drop(AMMO_BIN.id);
}

/**
 * Bring the mounts of a <vehicle> node in line with the app vehicle: removed ones (known at the last sync: `was`) are
 * deleted, new ones built, changed options and ammo bins written. Weapons are moved apart (freeMovedWeapons, placeMountedWeapons).
 */
export function syncMounts(vehicle: Element, it: Pick<Vehicle, 'mods'>, was: Pick<Vehicle, 'mods'> | null, assignSub: (x: VehicleMod, guid: string) => void): void {
  const want = vehicleMounts(it);
  const had = vehicleMounts(was);
  if (!want.length && !had.length) return;
  let cont = vehicle.child('weaponmounts');
  if (!cont) {
    if (!want.length) return;
    cont = el('weaponmounts');
    const mods = vehicle.child('mods');
    if (mods) vehicle.insertAfter(cont, mods);
    else vehicle.children.push(cont);
  }
  const nodes = new Map(cont.all('weaponmount').map((n) => [lower(n.val('guid')), n]));
  const keep = new Set(want.map((m) => m.chummerGuid).filter(Boolean));
  for (const h of had) if (h.chummerGuid && !keep.has(h.chummerGuid) && nodes.has(h.chummerGuid)) cont.remove(nodes.get(h.chummerGuid)!);
  for (const m of want) {
    const node = m.chummerGuid ? nodes.get(m.chummerGuid) : undefined;
    if (!node) {
      const guid = m.chummerGuid || crypto.randomUUID();
      cont.children.push(buildMount(m, guid));
      if (!m.chummerGuid) assignSub(m, guid);
      continue;
    }
    const before = had.find((h) => h.chummerGuid === m.chummerGuid)?.mount;
    if (before && before.size === m.mount!.size && mountCode(before) !== mountCode(m.mount!)) patchMount(node, before, m.mount!);
  }
}

type GuidIndex = Map<string, { node: Element; parent: Element }>;
const guidOfMount = (actor: Pick<Actor, 'vehicles'>, w: Weapon, assignedSub: Record<string, string> = {}): string => {
  const m = w.mountId ? vehicleMounts((actor.vehicles || []).find((v) => v.id === w.vehicleId)).find((x) => x.id === w.mountId) : null;
  return m ? lower(m.chummerGuid || assignedSub[m.id]) : '';
};

/**
 * Weapons of the sheet that left the mount they are on in the file go back to the character's <weapons>, before the lists
 * are written: deleting their vehicle or mount must not take them away.
 */
export function freeMovedWeapons(root: Element, weapons: Element, actor: Pick<Actor, 'vehicles' | 'weapons'>, idx: GuidIndex): void {
  const mountOfNode = new Map<Element, string>(); // a mount's <weapons> → its guid
  for (const v of root.get('vehicles')?.all('vehicle') || []) for (const m of mountNodes(v)) if (m.child('weapons')) mountOfNode.set(m.child('weapons')!, lower(m.val('guid')));
  for (const w of actor.weapons || []) {
    const hit = w.chummerGuid ? idx.get(w.chummerGuid) : undefined;
    const on = hit && mountOfNode.get(hit.parent);
    if (!hit || on === undefined || on === guidOfMount(actor, w)) continue;
    hit.parent.remove(hit.node);
    weapons.children.push(hit.node);
    hit.parent = weapons;
  }
}

/** Nest every mounted weapon in its <weaponmount>, once the weapons and vehicles are written. */
export function placeMountedWeapons(actor: Pick<Actor, 'vehicles' | 'weapons'>, idx: GuidIndex, assigned: Record<string, Record<string, string>>): void {
  for (const w of actor.weapons || []) {
    const mount = idx.get(guidOfMount(actor, w, assigned.sub))?.node;
    const hit = idx.get(lower(w.chummerGuid || assigned.weapons?.[w.id]));
    if (!mount || mount.name !== 'weaponmount' || !hit) continue;
    const target = mount.child('weapons') || mount.append(el('weapons')).child('weapons')!;
    if (hit.parent === target) continue;
    hit.parent.remove(hit.node);
    target.children.push(hit.node);
    hit.parent = target;
  }
}
