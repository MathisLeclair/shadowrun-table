// Upgrade previews (client mirror of the server checks in server/modules/40-shop.js — the server stays the authority):
// weapon accessories (mounts), armor modifications (capacity), vehicle modifications (slots), lifestyle options (monthly cost).
import { UPGRADE_FILES, quote, accessoryFit, armorCapacity, armorCapacityUsed, armorModFit, vehicleVars, vehicleModFit, vehicleModStats, installMount, manualChoices, binChoices, mountQuote, optionsQuote, changePart, putChange, vehicleModMaxRating, vehicleSlots, vehicleSlotsUsed, freeMounts, fold, upgradeAvail, evalFormula } from './rules.ts';
import { monthlyCost, qualityFromCatalog, qualityProblem } from '../../../shared/lifestyle.ts';
import { t, tk, tn } from '../../lib/i18n.ts';
import { hostProblem, lacksIncluded, canHoldGear, isDeviceGear, wareCapacity, oncePerHost, customizes, capacityHost, ownedCapacityUsed, addsToParentEssence } from '../../../shared/implants.ts';
import { biName } from '../../../shared/names.ts';
import { mountTraits, weaponOnMount } from '../../../shared/mounts.ts';
import type { Actor, GameView, ShopSettings, VehicleMount } from '../../../shared/types.ts';
import type { ImplantPreview, OwnedItem, PriceQuote, RulesMessage, ShopCatalog, ShopEntry, ShopItem, UpgradePreview } from './types.ts';

/** UPGRADE_FILES entry: the actor list it goes on and the sub-list of the target item. */
type UpgradeSpec = { list: string; sub: string };
const UPGRADES = UPGRADE_FILES as Record<string, UpgradeSpec | undefined>;

/** A rules message (UI key string or { key, params }) translated. */
export function msgText(m: RulesMessage): string {
  if (!m) return '';
  return typeof m === 'string' ? t(m) : t(m.key, m.params);
}

/** Does this table use Rigger 5.0 for its vehicles? */
export const usesR5 = (game: Pick<GameView, 'shop'>): boolean => !!game.shop?.booksOn?.includes('R5');
/** The options of a weapon mount in words; '' for a plain one. */
export const mountText = (m: VehicleMount): string => [...mountTraits(m).map((x) => t(x)), ...(m.bins ? [tn(m.bins, '{n} ammo bin', '{n} ammo bins')] : [])].join(', ');

/** Items of the actor an upgrade file can be installed on. */
export function targetsFor(file: string, actor: Actor | null | undefined): OwnedItem[] {
  const spec = UPGRADES[file];
  if (!spec || !actor) return [];
  const raw = (actor as unknown as Record<string, unknown>)[spec.list];
  const list = (Array.isArray(raw) ? raw : []) as OwnedItem[];
  if (spec.list === 'weapons') return list.filter((w) => !w.augId);
  return list;
}

/** Catalog item of an owned item (by catalogId, else by name), or null. */
export function catalogItemOf(catalog: ShopCatalog | null | undefined, it: OwnedItem | null | undefined): ShopItem | null {
  if (!catalog || !it) return null;
  if (it.catalogId && catalog.byId.get(it.catalogId)) return catalog.byId.get(it.catalogId)!.item;
  const k = fold(it.name);
  if (!k) return null;
  const e = catalog.entries.find((x) => !UPGRADES[x.file] && x.file !== 'lifestyles' && (fold(x.item?.name) === k || fold(x.item?.nameFr) === k));
  return e ? e.item : null;
}

function baseValue(catalog: ShopCatalog | null | undefined, it: OwnedItem): number | null {
  if (it?.paid !== undefined && it.paid !== null && it.paid !== '' && Number.isFinite(Number(it.paid))) return Number(it.paid);
  const c = catalogItemOf(catalog, it);
  if (!c) return null;
  try {
    return quote(c, { rating: it.rating }).unitCost;
  } catch {
    return null;
  }
}

/** Options of upgradePreview(). */
export interface UpgradeOpts {
  targetId?: string;
  /** Accessory: its mount point; vehicle mod: the options of a new weapon mount, or the mount it goes on (CartLine.mount). */
  mount?: string | null;
  rating?: number | null;
  /** Place of a new weapon mount on the 3D model. */
  place?: string;
  /** The table uses Rigger 5.0 (game.shop.booksOn): the slots limit weapon mounts, not the vehicle's Body. */
  r5?: boolean;
  /** Id of a fitted vehicle part to change instead of adding one (rules.ts changePart); gun: a weapon goes on that mount. */
  change?: string;
  gun?: string;
}

/**
 * Price & fit of an upgrade entry on one of the actor's items.
 * opts: { targetId, mount, rating }; sim: Map of simulated targets (cart: several lines on the same item).
 * → { target, targetCat, q, unitCost, problem, mount, mounts (free mount points), need, used, cap, maxRating, monthlyDelta, monthlyCost }
 */
export function upgradePreview(
  entry: ShopEntry,
  actor: Actor | null | undefined,
  catalog: ShopCatalog | null | undefined,
  shop: Partial<ShopSettings> | null | undefined,
  opts: UpgradeOpts = {},
  sim: Map<string, OwnedItem> = new Map()
): UpgradePreview {
  const item = entry.item as ShopItem;
  const spec = UPGRADES[entry.file] as UpgradeSpec;
  const markup = entry.file === 'lifestylequalities' ? 0 : shop?.markup || 0;
  const safeQ = (o: Record<string, unknown>): PriceQuote => {
    try {
      return quote(item, { markup, ...o });
    } catch {
      return { unitCost: Number(item.cost) || 0, availValue: Number(item.availValue) || 0, legality: item.legality || '', avail: item.avail || '0', rating: null, base: Number(item.cost) || 0 };
    }
  };
  const real = targetsFor(entry.file, actor).find((x) => x.id === opts.targetId);
  if (!real) {
    const q = safeQ({ rating: opts.rating });
    return { q, unitCost: q.unitCost, problem: tk('Choose what to install this item on'), missingTarget: true };
  }
  const key = `${spec.list}:${real.id}`;
  if (!sim.has(key)) sim.set(key, JSON.parse(JSON.stringify(real)));
  const target = sim.get(key)!;
  if (!Array.isArray(target[spec.sub])) target[spec.sub] = [];
  const targetCat = spec.list === 'lifestyles' ? null : catalogItemOf(catalog, real);
  const out = { target: real, targetCat };

  if (entry.file === 'lifestylequalities') {
    const q = safeQ({});
    const problem: RulesMessage = qualityProblem(target, item, (id: string) => catalog?.byId?.get(id)?.item);
    const before: number = monthlyCost(target);
    if (!problem) target.qualities.push(qualityFromCatalog(item, { cost: q.base }));
    const after: number = problem ? before + Math.round(Number(q.base) || 0) : monthlyCost(target);
    const delta = after - before;
    return { ...out, q, problem, unitCost: Math.max(0, delta) * Math.max(0, Math.round(Number(real.monthsPaid) || 0)), monthlyDelta: delta, monthlyCost: after };
  }
  const value = baseValue(catalog, real);
  // « +2R » items (availRelative) add the target's availability.
  let targetQ: PriceQuote | null = null;
  try {
    targetQ = targetCat ? quote(targetCat, { rating: real.rating }) : null;
  } catch {}
  const relQ = (o: Record<string, unknown>): PriceQuote => upgradeAvail(safeQ(o), item, targetQ);
  if (entry.file === 'accessories') {
    const q = relQ({ rating: opts.rating, vars: { WeaponCost: value ?? 0 } });
    const mounts: string[] = freeMounts(target, targetCat, item);
    const fit = accessoryFit(target, targetCat, item, { mount: opts.mount });
    let problem: RulesMessage = fit.problem;
    if (!problem && item.stats?.targetCost && value === null) problem = { key: tk('Unknown price for {weapon}: cannot price {item}'), params: { weapon: biName(real), item: biName(item) } };
    if (!problem) target.accessories.push({ catalogId: item.id, mount: fit.mount });
    return { ...out, q, unitCost: q.unitCost, problem, mount: fit.mount, mounts };
  }
  if (entry.file === 'armormods') {
    const cap: number = armorCapacity(target, targetCat);
    const q = relQ({ rating: opts.rating, vars: { ArmorCost: value ?? 0, Capacity: cap } });
    const fit = armorModFit(target, targetCat, item, q.rating);
    if (!fit.problem) target.mods.push({ catalogId: item.id, capacity: fit.need });
    return { ...out, q, unitCost: q.unitCost, problem: fit.problem, need: fit.need, used: armorCapacityUsed(real), cap };
  }
  // vehiclemods
  if (opts.change) {
    const c = changePart(target, targetCat, item, opts.change, {
      rating: opts.rating, code: opts.mount, place: opts.place, r5: !!opts.r5, markup, value, weapon: weaponOnMount(actor?.weapons, opts.change), armed: !!opts.gun, quoteOf: relQ,
    });
    if (c.next) putChange(target, c);
    return {
      ...out, q: c.q, unitCost: c.q.unitCost, problem: c.problem, need: c.need, pool: c.pool, maxRating: c.maxRating,
      used: c.pool ? vehicleSlotsUsed(real, c.pool) : null, cap: c.pool ? vehicleSlots(real, targetCat, c.pool) : null,
    };
  }
  const vars = vehicleVars(target, targetCat, value ?? 0);
  const maxRating: number | null = vehicleModMaxRating(item, vars);
  const wanted = opts.rating === undefined || opts.rating === null ? item.rating?.min : Math.min(Number(opts.rating) || 1, maxRating ?? (Number(opts.rating) || 1));
  const raw = optionsQuote(safeQ({ rating: wanted, vars }), item, opts.mount, markup);
  const fit = vehicleModFit(target, targetCat, item, raw.rating, vars, { mount: opts.mount, r5: !!opts.r5 });
  const q = upgradeAvail(raw, item, mountQuote(target, item, fit) || targetQ);
  const mountChoices: OwnedItem[] | undefined = item.stats?.manualMount ? manualChoices(target) : item.stats?.ammoBin ? binChoices(target) : undefined;
  let problem: RulesMessage = fit.problem;
  if (!problem && /VehicleCost/.test(item.costFormula || '') && value === null) problem = { key: tk('Unknown price for {weapon}: cannot price {item}'), params: { weapon: biName(real), item: biName(item) } };
  if (!problem && !installMount(target, item, fit, { id: `sim${target.mods.length}`, code: opts.mount, place: opts.place })) {
    target.mods.push({ id: `sim${target.mods.length}`, catalogId: item.id, name: item.name, nameFr: item.nameFr, slots: fit.need, category: item.category || '', ...(raw.rating ? { rating: raw.rating } : {}), ...vehicleModStats(item, raw.rating, vars) });
  }
  // used / cap of the mod's slot pool (R5: per category on vehicles, one pool on drones; null = not limited).
  return {
    ...out,
    q,
    unitCost: q.unitCost,
    problem,
    need: fit.need,
    pool: fit.pool,
    used: fit.pool ? vehicleSlotsUsed(real, fit.pool) : null,
    cap: fit.pool ? vehicleSlots(real, targetCat, fit.pool) : null,
    maxRating,
    ...(fit.mounts ? { vehicleMounts: fit.mounts } : {}),
    ...(mountChoices ? { mountId: fit.mountId, mountChoices } : {}),
  };
}

/**
 * Cyberware / gear going into one of the actor's implants (client mirror of 40-shop implantTarget): a subsystem in its
 * host (its capacity and grade, no Essence), a device in its housing (the cyberdeck in a cyberdeck implant, one each).
 * sim: capacity / devices already taken by earlier cart lines (key `cap:<id>` / `dev:<id>`).
 */
export function implantPreview(
  entry: ShopEntry,
  actor: Actor | null | undefined,
  catalog: ShopCatalog | null | undefined,
  opts: { targetId?: string; rating?: number | null; isGM?: boolean } = {},
  sim: Map<string, OwnedItem> = new Map()
): ImplantPreview {
  const item = entry.item as ShopItem | undefined;
  const augs = ((actor?.augmentations || []) as OwnedItem[]).filter(Boolean);
  const ware = entry.file === 'cyberware';
  if (entry.special || !item || (!ware && entry.file !== 'gear')) return { hosts: [] };
  const catOf = (a: OwnedItem) => catalogItemOf(catalog, a);
  const missing = (a: OwnedItem) => lacksIncluded(a, catOf(a), item, augs, catOf);
  const hosts = augs.filter((a) => (ware ? !hostProblem(catOf(a), item, missing(a)) : canHoldGear(catOf(a), item)));
  const host = hosts.find((a) => a.id === opts.targetId);
  if (!host) return { hosts, ...(opts.targetId ? { problem: tk('Target item not found') } : {}) };
  if (ware) {
    // What the host should have come with: free, once (40-shop resolveLine).
    if (missing(host)) {
      const key = `inc:${host.id}:${item.id}`;
      const twice = sim.has(key);
      sim.set(key, { id: key, name: '' } as OwnedItem);
      return { hosts, host, included: true, ...(twice ? { problem: { key: tk('{item} is already included in {host}.'), params: { item: biName(item), host: biName(host) } } } : {}) };
    }
    // Same checks as 40-shop resolveLine: customization at purchase only, one enhancement per limb, capacity.
    if (customizes(item) && !opts.isGM) return { hosts, host, problem: tk('Customization is chosen when the limb is bought: ask the GM.') };
    if (oncePerHost(item)) {
      const key = `one:${host.id}:${item.id}`;
      const twice = sim.has(key) || augs.some((a) => a.parentId === host.id && catOf(a)?.id === item.id);
      sim.set(key, { id: key, name: '' } as OwnedItem);
      if (twice) return { hosts, host, problem: { key: tk('{host} already has {item} (one per limb).'), params: { host: biName(host), item: biName(item) } } };
    }
    const need = wareCapacity(evalFormula, item, opts.rating ?? item.rating?.min);
    const capHost = capacityHost(host, catOf(host), item, augs, catOf);
    if (!capHost) return { hosts, host };
    const key = `cap:${capHost.id}`;
    const used = sim.has(key) ? Number(sim.get(key)!.used) || 0 : ownedCapacityUsed(evalFormula, capHost.id, augs, catOf);
    const cap = wareCapacity(evalFormula, catOf(capHost), capHost.rating);
    const free = Math.max(0, cap - used);
    sim.set(key, { id: key, name: '', used: used + need } as OwnedItem);
    return { hosts, host, need, free, ...(need > 0 && need > free ? { problem: { key: tk('Not enough capacity in {host}: {need} needed, {free} free.'), params: { host: capHost.name, need, free } } } : {}) };
  }
  if (isDeviceGear(item)) {
    const key = `dev:${host.id}`;
    const held = sim.has(key) || ((actor?.gear || []) as OwnedItem[]).some((g) => g?.implantId === host.id && isDeviceGear(catalogItemOf(catalog, g)));
    sim.set(key, { id: key, name: '' } as OwnedItem);
    if (held) return { hosts, host, problem: { key: tk('{host} already holds a device.'), params: { host: biName(host) } } };
  }
  return { hosts, host };
}

/**
 * Price quote of cyberware going into one of the actor's implants (as 40-shop resolveLine): no Essence but what adds to
 * the parent's when the parent pays Essence; « +N » availability added to the implant's (Chrome Flesh p. 86-89).
 */
export function implantQuote(q: PriceQuote, entry: ShopEntry, ip: ImplantPreview | null | undefined, catalog: ShopCatalog | null | undefined): PriceQuote {
  const item = entry.item as ShopItem | undefined;
  if (!ip?.host || entry.file !== 'cyberware' || !item) return q;
  if (ip.included) return { ...q, essence: 0, unitCost: 0, availValue: 0, legality: '', avail: '0' };
  const essence = addsToParentEssence(item) && Number(ip.host.essence) > 0 ? Number(q.essence) || 0 : 0;
  let out: PriceQuote = { ...q, essence };
  const hostCat = catalogItemOf(catalog, ip.host);
  if (item.availRelative && hostCat) out = upgradeAvail(out, item, quote(hostCat, { rating: ip.host.rating ?? undefined, grade: String(ip.host.grade || 'standard') }));
  return out;
}
