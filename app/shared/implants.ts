// Implant hosts (SR5 p. 451-456; Chummer cyberware.xml <allowsubsystems>, <allowgear>), shared by the character creator
// (shared/chargen.ts) and the shop (server/modules/40-shop.ts, client/modules/shop):
// - subsystems: cyberware with a bracketed capacity (« [2] », « [Rating] »: cybereye enhancements, a cyberdeck implant,
//   cyberlimb accessories…) installed in a host (cybereyes, cyberears, cyberlimbs) use its capacity and no Essence, and
//   take its grade;
// - gear in an implant: the cyberdeck in a cyberdeck implant, a commlink in a commlink implant, drugs in an auto-injector…
//   (normal price, no capacity, no Essence).
import type { CatalogItem, Formula } from './types.ts';

/** Host category → categories of the subsystems it holds (Chummer <allowsubsystems>). */
export const WARE_SUBSYSTEMS: Record<string, string[]> = {
  Eyeware: ['Eyeware'],
  Earware: ['Earware'],
  Cyberlimb: ['Bodyware', 'Cosmetic Enhancement', 'Cyber Implant Weapon', 'Cyberlimb', 'Cyberlimb Accessory', 'Cyberlimb Enhancement', 'Headware', 'Nanocybernetics'],
};
/** Gear categories that make a matrix device (one per implant). */
export const DEVICE_GEAR_CATEGORIES = new Set(['Commlinks', 'Cyberdecks', 'Rigger Command Consoles', 'Cyberterminals']);

type Eval = ((src: string, vars: Record<string, number>) => number) | undefined;
type AllowGear = { categories?: string[]; names?: string[] };

const capOf = (item: CatalogItem | null | undefined): string => String((item?.stats as { capacity?: Formula } | undefined)?.capacity ?? '').trim();
const allowGearOf = (item: CatalogItem | null | undefined): AllowGear | null => ((item?.stats as { allowGear?: AllowGear } | undefined)?.allowGear) || null;

/** Cyberware holding subsystems (cybereyes, cyberears, cyberlimbs: a capacity without brackets). */
export const isWareHost = (item: CatalogItem | null | undefined): boolean => !!item && !!WARE_SUBSYSTEMS[item.category || ''] && capOf(item) !== '' && !capOf(item).startsWith('[');
/** Cyberware that can go into a host's capacity (« [2] », « [Rating] »). */
export const isWareSubsystem = (item: CatalogItem | null | undefined): boolean => capOf(item).startsWith('[');
export const canHostWare = (host: CatalogItem | null | undefined, sub: CatalogItem | null | undefined): boolean =>
  isWareHost(host) && isWareSubsystem(sub) && (WARE_SUBSYSTEMS[host!.category || ''] || []).includes(sub!.category || '');

/** Capacity of a host at its rating, or used by a subsystem at its rating (« [Rating] »; « [*] » = 0). */
export function wareCapacity(evalFormula: Eval, item: CatalogItem | null | undefined, rating?: number | null): number {
  const c = capOf(item).replace(/^\[|\]$/g, '');
  if (!c || c === '*') return 0;
  if (/^-?\d+(\.\d+)?$/.test(c)) return Number(c);
  try {
    return Math.max(0, Math.round((evalFormula?.(c, { Rating: rating ?? 1 }) ?? 0) * 100) / 100);
  } catch {
    return 0;
  }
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
