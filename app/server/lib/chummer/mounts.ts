// Weapon mounts of vehicles in .chum5 files (<vehicle><weaponmounts><weaponmount>, SR5 p. 461; shared/mounts.ts).
// Only the core mounts are mapped: the two sizes of SR5 and what a core-book model is sold with. Rigger 5.0 mounts (other
// sizes, turrets, concealed…) stay in the file untouched; the import lists their weapons in the vehicle's notes.
import crypto from 'node:crypto';
import { el, type Element } from './xml.ts';
import { appCatalog } from './data.ts';
import { CORE_MOUNTS, MOUNT_SIZES, newMount, vehicleMounts } from '../../../shared/mounts.ts';
import type { Actor, MountSize, Vehicle, VehicleMod, VehicleStats, Weapon } from '../../../shared/types.ts';

const lower = (s: unknown): string => String(s ?? '').trim().toLowerCase();
const mountNodes = (vehicle: Element): Element[] => vehicle.get('weaponmounts')?.all('weaponmount') || [];
const isIncluded = (n: Element): boolean => n.val('included') === 'True';
const controlOf = (n: Element): Element | undefined => n.get('weaponmountoptions')?.all('weaponmountoption').find((o) => o.val('category') === 'Control');

/** The core mounts of a <vehicle>: each node with its app mount (no id nor weapon yet). */
export function coreMounts(vehicle: Element, makeId: (prefix: string) => string): Array<{ node: Element; mod: VehicleMod }> {
  const out: Array<{ node: Element; mod: VehicleMod }> = [];
  const sid = lower(vehicle.val('sourceid'));
  const stats = sid ? (appCatalog('vehicles').list.find((x) => lower(x.id) === sid) as { stats?: VehicleStats } | undefined)?.stats : undefined;
  let built = 0;
  for (const node of mountNodes(vehicle)) {
    const manual = /manual/i.test(controlOf(node)?.val('name') || '');
    // A model's own mounts carry Rigger 5.0 ids in the file: they are the catalog's, in the same order.
    const factory = isIncluded(node) ? stats?.mounts?.[built++] : undefined;
    const size: MountSize | undefined = factory?.size || MOUNT_SIZES.find((s) => CORE_MOUNTS[s].id === lower(node.val('sourceid')));
    if (!size) continue;
    const mod = newMount(makeId('sub'), { size, manual: manual && !factory?.only, ...(factory?.only ? { only: factory.only } : {}) }, isIncluded(node));
    if (node.val('guid')) mod.chummerGuid = lower(node.val('guid'));
    const cost = Number(node.val('cost'));
    if (!mod.included && Number.isFinite(cost)) mod.cost = cost + (manual ? Number(controlOf(node)?.val('cost')) || 0 : 0);
    out.push({ node, mod });
  }
  return out;
}

/** Chummer's <weaponmountcategories> of the two sizes. */
const STANDARD_CATEGORIES = 'Blades,Clubs,Exotic Melee Weapons,Crossbows,Tasers,Holdouts,Light Pistols,Heavy Pistols,Machine Pistols,Submachine Guns,Assault Rifles,Shotguns,Exotic Ranged Weapons,Flamethrowers,Special Weapons,Sporting Rifles';
const CATEGORIES: Record<MountSize, string> = {
  standard: STANDARD_CATEGORIES,
  heavy: `${STANDARD_CATEGORIES},Sniper Rifles,Grenade Launchers,Missile Launchers,Laser Weapons,Light Machine Guns,Medium Machine Guns,Heavy Machine Guns,Assault Cannons`,
};
const CONTROL = {
  remote: ['70f99fae-470f-442c-a607-ef3465e27f37', 'Remote [SR5]', '0', '0'],
  manual: ['741bb6e2-0c6b-4af2-82b0-0c4b14c60367', 'Manual [SR5]', '1', '500'],
} as const;
const option = ([sourceid, name, avail, cost]: readonly [string, string, string, string], category: string): Element =>
  el('weaponmountoption', [el('sourceid', sourceid), el('guid', crypto.randomUUID()), el('name', name), el('category', category), el('slots', '0'), el('avail', avail), el('cost', cost)]);

/** A new <weaponmount> node. */
export function buildMount(m: VehicleMod, guid: string): Element {
  const { size, manual, only } = m.mount!;
  const core = CORE_MOUNTS[size];
  return el('weaponmount', [
    el('sourceid', core.id), el('guid', guid), el('name', size === 'heavy' ? 'Heavy [SR5]' : 'Standard [SR5]'), el('category', 'Size'), el('limit', ''), el('slots', m.included ? '0' : String(core.slots)),
    el('avail', core.avail), el('cost', m.included ? '0' : String(core.cost)), el('markup', '0'), el('extra', ''), el('source', 'SR5'), el('page', '461'), el('included', m.included ? 'True' : 'False'),
    el('equipped', 'True'), el('weaponmountcategories', CATEGORIES[size]), ...(only ? [el('allowedweapons', only)] : []), el('weapons', ''),
    el('weaponmountoptions', [
      option(manual ? CONTROL.manual : CONTROL.remote, 'Control'),
      option(['4a020775-9258-486a-a03f-7a48dd5c3bf9', 'Flexible [SR5]', '0', '0'], 'Flexibility'),
      option(['582c31e0-1374-4ebb-b201-a20cb815d6dd', 'External [SR5]', '0', '0'], 'Visibility'),
    ]),
    el('mods', ''), el('notes', m.notes || ''), el('discountedcost', 'False'), el('sortorder', '0'), el('stolen', 'False'),
  ]);
}

/**
 * Bring the mounts of a <vehicle> node in line with the app vehicle: removed ones (known at the last sync: `was`) are
 * deleted, new ones built, manual operation switched on or off. Weapons are moved apart (freeMovedWeapons, placeMountedWeapons).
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
    const before = had.find((h) => h.chummerGuid === m.chummerGuid);
    if (!before || !!before.mount!.manual === !!m.mount!.manual) continue;
    const opts = node.child('weaponmountoptions') || node.append(el('weaponmountoptions')).child('weaponmountoptions')!;
    const control = controlOf(node);
    if (control) opts.remove(control);
    opts.children.unshift(option(m.mount!.manual ? CONTROL.manual : CONTROL.remote, 'Control'));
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
