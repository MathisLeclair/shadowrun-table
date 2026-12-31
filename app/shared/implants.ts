// Implant hosts (SR5 p. 451-456; Chummer cyberware.xml <allowsubsystems>, <allowgear>), shared by the character creator
// (shared/chargen.ts) and the shop (server/modules/40-shop.ts, client/modules/shop):
// - subsystems (catalog stats.subsystems / requireParent / parent / includes, from Chummer): cyberware with a bracketed capacity (« [2] », « [Rating] »: cybereye enhancements, a cyberdeck implant,
//   cyberlimb accessories…) installed in a host (cybereyes, cyberears, cyberlimbs) use its capacity and no Essence, and
//   take its grade;
// - gear in an implant: the cyberdeck in a cyberdeck implant, a commlink in a commlink implant, drugs in an auto-injector…
//   (normal price, no capacity, no Essence).
import type { CatalogItem, Formula } from './types.ts';

/** Gear categories that make a matrix device (one per implant). */
export const DEVICE_GEAR_CATEGORIES = new Set(['Commlinks', 'Cyberdecks', 'Rigger Command Consoles', 'Cyberterminals']);

/** Marks a message key for the i18n check (shared code has no t()). */
const tk = (s: string): string => s;

type Eval = ((src: string, vars: Record<string, number>) => number) | undefined;
type AllowGear = { categories?: string[]; names?: string[] };
type ImplantStats = {
  capacity?: Formula;
  allowGear?: AllowGear;
  subsystems?: string[];
  requireParent?: boolean;
  parent?: { names?: string[]; contains?: string[]; categories?: string[]; optional?: boolean };
  includes?: Array<{ id?: string; name: string; rating?: number }>;
  addToParentCapacity?: boolean;
  addToParentEssence?: boolean;
  customizes?: 'STR' | 'AGI';
};

const st = (item: CatalogItem | null | undefined): ImplantStats => ((item?.stats as ImplantStats | undefined) || {});
const capOf = (item: CatalogItem | null | undefined): string => String(st(item).capacity ?? '').trim();
const allowGearOf = (item: CatalogItem | null | undefined): AllowGear | null => st(item).allowGear || null;

/** Cyberware holding subsystems (Chummer <allowsubsystems>: cybereyes, cyberears, cyberlimbs, cyberguns, auto-injector). */
export const isWareHost = (item: CatalogItem | null | undefined): boolean => !!st(item).subsystems?.length;
/** A host with capacity of its own (cybereyes, cyberlimbs: « 15 », « Rating * 4 »); a cybergun (« [6] ») has none. */
export const hasOwnCapacity = (item: CatalogItem | null | undefined): boolean => capOf(item) !== '' && !capOf(item).startsWith('[');
/** Cyberware that can go into a host (« [2] », « [Rating] », or only inside an implant). */
export const isWareSubsystem = (item: CatalogItem | null | undefined): boolean => capOf(item).startsWith('[') || needsParent(item);
/**
 * Only exists inside another implant (<requireparent />: cyberlimb enhancements and accessories, ocular drone…) or
 * names its parents (<required><parentdetails>: cybergun accessories, Digigrade Legs…): never bought alone. Parents with
 * <NONE /> are optional: hand razors, cyberfins… also go straight into the body, for Essence (SR5 p. 458).
 */
export function needsParent(item: CatalogItem | null | undefined): boolean {
  const { requireParent, parent } = st(item);
  return !!requireParent || (!!parent && !parent.optional);
}
/**
 * Gear that only exists inside an implant (catalog stats.implant: the Evo Sublime deck, Kill Code p. 62, goes into the
 * Cyberdeck headware, SR5 p. 452): never bought or carried alone.
 */
export const implantOnlyGear = (item: CatalogItem | null | undefined): boolean => !!(item?.stats as { implant?: boolean } | undefined)?.implant;
/** Attribute a cyberlimb customization raises (SR5 p. 456). */
export const customizes = (item: CatalogItem | null | undefined): 'STR' | 'AGI' | undefined => st(item).customizes;
export const addsToParentCapacity = (item: CatalogItem | null | undefined): boolean => !!st(item).addToParentCapacity;
export const addsToParentEssence = (item: CatalogItem | null | undefined): boolean => !!st(item).addToParentEssence;
/** Cyberlimb enhancements go once per limb (one Agility, one Strength, one Armor…: SR5 p. 456). */
export const oncePerHost = (item: CatalogItem | null | undefined): boolean => item?.category === 'Cyberlimb Enhancement';
/** Subsystems a host comes with (the image link of cybereyes, the sound link of cyberears), by name. */
export const includedSubsystems = (host: CatalogItem | null | undefined): Array<{ id?: string; name: string; rating?: number }> => st(host).includes || [];
/** Included subsystems built with the host (catalog ones that go into it: image link, sound link, a control rig's datajack). */
export const builtInSubsystems = (host: CatalogItem | null | undefined, lookup: (id: string) => CatalogItem | null | undefined): Array<{ item: CatalogItem; rating?: number }> =>
  includedSubsystems(host).flatMap((i) => {
    const item = i.id ? lookup(i.id) : null;
    return item && isWareSubsystem(item) ? [{ item, ...(i.rating ? { rating: i.rating } : {}) }] : [];
  });

/**
 * Why `sub` cannot go into `host` (a message key, params: { item, host }), or null when it fits:
 * the host's subsystem categories (Chummer <allowsubsystems>), the parents `sub` names (<required><parentdetails>),
 * what the host already includes (`missing`: an owned host without it, see lacksIncluded).
 */
export function hostProblem(host: CatalogItem | null | undefined, sub: CatalogItem | null | undefined, missing = false): string | null {
  if (!host || !sub || !isWareHost(host) || !isWareSubsystem(sub) || !st(host).subsystems!.includes(sub.category || '')) return tk('{item} cannot go into {host}');
  const p = st(sub).parent;
  if (p && !(p.names?.includes(host.name) || p.contains?.some((c) => host.name.includes(c)) || p.categories?.includes(host.category || ''))) return tk('{item} cannot go into {host}');
  if (!missing && includedSubsystems(host).some((x) => x.name === sub.name)) return tk('{item} is already included in {host}.');
  return null;
}
export const canHostWare = (host: CatalogItem | null | undefined, sub: CatalogItem | null | undefined): boolean => !hostProblem(host, sub);

/**
 * An implant the character has that should have come with `sub` but does not have it (cybereyes from before included
 * subsystems were delivered, or imported without them): it can still get it, for free.
 */
export function lacksIncluded<T extends OwnedWare>(host: T, hostCat: CatalogItem | null | undefined, sub: CatalogItem | null | undefined, augs: T[], catOf: (a: T) => CatalogItem | null | undefined): boolean {
  return !!sub && includedSubsystems(hostCat).some((x) => x.name === sub.name) && !augs.some((a) => a.parentId === host.id && catOf(a)?.id === sub.id);
}

/** Capacity of a host at its rating, or used by a subsystem at its rating (« [Rating] »; « [*] » = 0; « [-Rating] » gives capacity back). */
export function wareCapacity(evalFormula: Eval, item: CatalogItem | null | undefined, rating?: number | null): number {
  const raw = capOf(item);
  const bracket = raw.startsWith('[');
  const c = raw.replace(/^\[|\]$/g, '');
  if (!c || c === '*') return 0;
  let v: number;
  if (/^-?\d+(\.\d+)?$/.test(c)) v = Number(c);
  else {
    try {
      v = Math.round((evalFormula?.(c, { Rating: rating ?? 1 }) ?? 0) * 100) / 100;
    } catch {
      v = 0;
    }
  }
  return bracket ? v : Math.max(0, v);
}

/** Implant that holds gear (Chummer <allowgear>), sensors aside (no catalog items). */
export const holdsGear = (host: CatalogItem | null | undefined): boolean => {
  const a = allowGearOf(host);
  return !!a && (!!a.names?.length || !!a.categories?.some((c) => c !== 'Sensors'));
};
/** Gear item that goes into this implant (by category or name). */
export function canHoldGear(host: CatalogItem | null | undefined, gear: CatalogItem | null | undefined): boolean {
  const a = allowGearOf(host);
  if (!a || !gear) return false;
  return !!a.categories?.includes(gear.category || '') || !!a.names?.includes(gear.name);
}
/** Implant made to hold a matrix device (cyberdeck / commlink implant): it holds one, and is empty without it. */
export const holdsDevice = (host: CatalogItem | null | undefined): boolean => !!allowGearOf(host)?.categories?.some((c) => DEVICE_GEAR_CATEGORIES.has(c));
export const isDeviceGear = (gear: CatalogItem | null | undefined): boolean => DEVICE_GEAR_CATEGORIES.has(gear?.category || '');

/** An implant the character has (augmentation): enough for the capacity of owned hosts. */
type OwnedWare = { id: string; parentId?: string; rating?: number | null };
/**
 * Capacity used in an implant the character has: its subsystems, plus what adds to theirs (a laser sight on the cybergun
 * in a cyberarm). `catOf` = the catalog item of an augmentation.
 */
export function ownedCapacityUsed<T extends OwnedWare>(evalFormula: Eval, hostId: string, augs: T[], catOf: (a: T) => CatalogItem | null | undefined): number {
  let used = 0;
  for (const a of augs) {
    if (a.parentId !== hostId) continue;
    used += wareCapacity(evalFormula, catOf(a), a.rating);
    for (const b of augs) if (b.parentId === a.id && addsToParentCapacity(catOf(b))) used += wareCapacity(evalFormula, catOf(b), b.rating);
  }
  return used;
}

/**
 * The implant whose capacity a new subsystem uses: its host when it has capacity of its own (cybereyes, cyberlimb), or —
 * cybergun accessories — the host of the cybergun. null: no capacity to check (accessory on a lone cybergun).
 */
export function capacityHost<T extends OwnedWare>(host: T, hostCat: CatalogItem | null | undefined, sub: CatalogItem | null | undefined, augs: T[], catOf: (a: T) => CatalogItem | null | undefined): T | null {
  if (hasOwnCapacity(hostCat)) return host;
  if (!addsToParentCapacity(sub) || !host.parentId) return null;
  const grand = augs.find((a) => a.id === host.parentId);
  return grand && hasOwnCapacity(catOf(grand)) ? grand : null;
}
