// Build the gear catalog (data/catalog/*.json) from Chummer5 SR5 data files.
//   npm run build:catalog            (or: node tools/build-catalog.ts [path/to/Chummer5/data])
// Output item format (see ARCHITECTURE.md > Shop):
//   { id, name, nameFr?, category, categoryFr?, cost, costFormula?, costRange?, avail, availValue, legality,
//     availFormula?, rating?: {min,max}, essence?, grades?, source, page, stats: {...} }
// Null/empty fields are omitted to keep the files lean.
// Upgrade catalogs (installed on something the character owns, see ARCHITECTURE.md > Upgrades): lifestylequalities,
// accessories (weapon accessories), armormods, vehiclemods; martialarts (karma, styles with their techniques).
// Also writes data/catalog/coverage.md: items per source book, Chummer XML vs catalog.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import { evalFormula } from '../client/modules/shop/rules.ts';
import { entryEffects, conditionKey } from './lib/bonus-effects.ts';
import { effectOverride, EFFECT_OVERRIDES } from './lib/effect-overrides.ts';
import { qualityTags, QUALITY_TAGS } from './lib/quality-tags.ts';
import { CONDITIONS, conditionToggle } from '../shared/modifiers.ts';
import { stripContext } from '../client/i18n/format.ts';
import { AMMO_BIN, MOUNTS, MOUNT_SIZES } from '../shared/mounts.ts';
import type { CatalogItem, Effect, Formula, Legality } from '../shared/types.ts';

/** A fast-xml-parser node of Chummer data: dynamic shape (attributes '@x', text '#text'). */
type XmlNode = any;
/**
 * `stats` while an item is built: assembled field by field from the XML, with undefined fields that lean() drops. After
 * lean() each file matches CatalogStatsByFile (shared/types.ts); during the build the shape is per file, hence `any`.
 */
type Stats = Record<string, any>;
/** A catalog item while it is built (page may still be Chummer's text, e.g. « ? »). */
type BuiltItem = Omit<CatalogItem, 'stats' | 'page' | 'effects'> & { page: number | string; stats?: Stats; effects?: Effect[] };
type Rating = { min: number; max: number };
/** A martial-art technique entry (stats.techniques). */
type Technique = { id?: string; name: string; nameFr?: string; source?: string; page?: number | string; effects?: Effect[] };
type DetailKey = 'names' | 'namesContains' | 'categories' | 'categoriesContains' | 'types';
interface BaseOptions {
  ratingRaw?: XmlNode;
  minRaw?: XmlNode;
  /** null: the item has no cost / availability. */
  costRaw?: XmlNode | null;
  availRaw?: XmlNode | null;
  frFile?: string;
  catOverride?: string;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHUMMER = path.resolve(process.argv[2] || path.join(ROOT, '..', 'Chummer5.226.0', 'data'));
const LANG = path.join(CHUMMER, '..', 'lang', 'fr-fr_data.xml');
const OUT = path.join(ROOT, 'data', 'catalog');

if (!fs.existsSync(CHUMMER)) {
  console.error(`Chummer data folder not found: ${CHUMMER}`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, trimValues: true });
const readXml = (file: string): XmlNode => parser.parse(fs.readFileSync(file, 'utf8')).chummer;
const arr = (v: XmlNode): XmlNode[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const txt = (v: XmlNode): string => (v === undefined || v === null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v)).trim();
const clean = (s: unknown): string => String(s || '').replace(/[​­]/g, '').replace(/\s+/g, ' ').trim();
const isNum = (s: unknown) => /^-?\d+(\.\d+)?$/.test(String(s).trim());
const num = (s: unknown): number | undefined => (isNum(s) ? Number(s) : undefined);

// Sourcebooks we never sell (Shadowrun 2050 era conversions).
const SKIP_SOURCES = new Set(['2050']);
const stats: { dropped: Record<string, number>; droppedItems: Array<{ file: string; why: string; name: string; source: string }> } = { dropped: {}, droppedItems: [] };
/** Record a dropped XML entry (x = the XML node when known, for the coverage report). */
const drop = (file: string, why: string, x?: XmlNode): null => {
  const k = `${file}: ${why}`;
  stats.dropped[k] = (stats.dropped[k] || 0) + 1;
  if (x && typeof x === 'object') stats.droppedItems.push({ file, why, name: clean(txt(x.name)), source: txt(x.source) || '?' });
  return null;
};

// ---------------------------------------------------------------------------
// French translations: per file, id -> name, English name -> name, category -> category.
// ---------------------------------------------------------------------------
const FR: Record<string, { byId: Record<string, string>; byName: Record<string, string>; cats: Record<string, string> }> = {};
function loadFrench() {
  if (!fs.existsSync(LANG)) {
    console.warn('French translation file not found, names stay in English:', LANG);
    return;
  }
  const doc = parser.parse(fs.readFileSync(LANG, 'utf8')).chummer;
  for (const sec of arr(doc.chummer)) {
    const file = String(sec['@file'] || '').replace(/\.xml$/, '');
    if (!file) continue;
    const t: (typeof FR)[string] = (FR[file] = { byId: {}, byName: {}, cats: {} });
    const walk = (node: XmlNode, key: string): void => {
      if (Array.isArray(node)) return node.forEach((n: XmlNode) => walk(n, key));
      if (!node || typeof node !== 'object') return;
      if (/categor/i.test(key || '') && node['@translate'] && node['#text']) {
        t.cats[clean(node['#text'])] = clean(node['@translate']);
        return;
      }
      if (node.translate !== undefined && node.name !== undefined) {
        const fr = clean(txt(node.translate));
        if (fr) {
          if (node.id) t.byId[txt(node.id)] = fr;
          t.byName[clean(txt(node.name))] = fr;
        }
      }
      for (const [k, v] of Object.entries(node)) if (!k.startsWith('@') && k !== '#text') walk(v, k);
    };
    walk(sec, '');
  }
}

function french(file: string, id: string, name: string): string | undefined {
  const t = FR[file];
  if (!t) return undefined;
  const fr = t.byId[id] || t.byName[name];
  return fr && fr !== name ? fr : undefined;
}
function frenchCat(file: string, cat: string): string | undefined {
  const fr = FR[file]?.cats[cat];
  return fr && fr !== cat ? fr : undefined;
}

// ---------------------------------------------------------------------------
// Field parsing
// ---------------------------------------------------------------------------
// Formula variables: Rating/MinRating everywhere; upgrade catalogs also use their target's values (resolved when
// the upgrade is installed: rules.ts quote(item, { vars })). Sample values below only validate/preview the formula.
const BASE_VARS = new Set(['Rating', 'MinRating', 'number', 'FixedValues', 'div', 'mod']);
const SAMPLE_VARS: Record<string, number> = {
  WeaponCost: 1000, ArmorCost: 1000, VehicleCost: 20000,
  Body: 10, Speed: 4, Handling: 4, Acceleration: 2, Pilot: 3, Sensor: 3, Seats: 4, Armor: 6, Capacity: 12,
};
/** Extra variables allowed per output file. */
const FILE_VARS: Record<string, string[]> = {
  accessories: ['WeaponCost'],
  armormods: ['ArmorCost', 'Capacity'],
  vehiclemods: ['VehicleCost', 'Body', 'Speed', 'Handling', 'Acceleration', 'Pilot', 'Sensor', 'Seats', 'Armor'],
};
let currentVars: string[] = [];

function normFormula(s: unknown): string {
  return String(s)
    .replace(/\{([A-Za-z ]+)\}/g, '$1')
    .replace(/\b(Weapon|Armor|Vehicle|Gear) Cost\b/g, '$1Cost')
    .replace(/\[(-?\d+(?:\.\d+)?)\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Validate a formula over the rating range; returns false if it can't be evaluated. */
function formulaOk(f: string, rating: Rating | undefined): boolean {
  const ids = String(f).match(/[A-Za-z_][A-Za-z_0-9]*/g) || [];
  if (ids.some((id) => !BASE_VARS.has(id) && !currentVars.includes(id))) return false;
  try {
    const lo = rating?.min ?? 1;
    const hi = rating?.max ?? lo;
    for (const r of new Set([lo, hi, Math.round((lo + hi) / 2)])) evalFormula(f, { ...SAMPLE_VARS, Rating: r, MinRating: lo });
    return true;
  } catch {
    return false;
  }
}
const evalSample = (f: string, rating: Rating | undefined) => evalFormula(f, { ...SAMPLE_VARS, Rating: rating?.min ?? 1, MinRating: rating?.min ?? 1 });
/** Formula string uses a target variable (price depends on the weapon/armor/vehicle it is installed on). */
const usesTargetVars = (f: unknown) => currentVars.some((v) => new RegExp(`\\b${v}\\b`).test(String(f || '')));

/** Parse <rating>/<minrating> into { min, max } (undefined when the item has no rating). */
function parseRating(maxRaw: XmlNode, minRaw: XmlNode): { ok: boolean; rating: Rating | undefined } {
  const max = num(txt(maxRaw));
  if (!max || max <= 0) return { ok: !txt(maxRaw) || isNum(txt(maxRaw)), rating: undefined };
  const min = num(txt(minRaw)) ?? 1;
  return { ok: true, rating: { min: Math.max(0, Math.min(min, max)), max } };
}

let doseCost = 0;
/** Price of the dearest drug / toxin / chemical (one dose): what a chemical gland can produce. */
function maxDoseCost(): number {
  if (!doseCost) {
    for (const g of arr(readXml(path.join(CHUMMER, 'gear.xml')).gears?.gear)) {
      if (['Chemicals', 'Drugs', 'Toxins'].includes(txt(g.category)) && !SKIP_SOURCES.has(txt(g.source))) doseCost = Math.max(doseCost, num(txt(g.cost)) || 0);
    }
  }
  return doseCost;
}

/** cost → { cost, costFormula?, costRange? } or null when unusable. */
function parseCost(raw: XmlNode, rating: Rating | undefined): Pick<BuiltItem, 'cost' | 'costFormula' | 'costRange'> | null {
  let s = normFormula(txt(raw) || '0');
  if (isNum(s)) return { cost: Number(s) };
  const v = s.match(/^Variable\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)$/i);
  if (v) {
    const lo = Number(v[1]);
    const hi = Number(v[2]);
    if (lo <= 0 && currentFile !== 'cyberware') return null; // placeholder / free-form custom item (Casemod: 0-10,000¥, kept)
    return { cost: lo, costRange: [lo, hi] };
  }
  // Chemical glands (Chrome Flesh p. 112, 117: base price + 100 doses of the compound; Chummer « 20000 + (99 * Gear Cost) »):
  // the compound is chosen at purchase, so the price is negotiated from the base up to 100 doses of the dearest one.
  const doses = s.match(/^(\d+)\s*\+\s*\(99\s*\*\s*Gear ?Cost\)$/i);
  if (doses) return { cost: Number(doses[1]), costRange: [Number(doses[1]), Number(doses[1]) + 100 * maxDoseCost()] };
  if (s.startsWith('+')) s = s.slice(1);
  if (!formulaOk(s, rating)) return null;
  if (!rating && /Rating/.test(s)) return null;
  return { cost: Math.round(evalSample(s, rating)), costFormula: s };
}

/** Upgrade catalogs whose « +N » availability is relative to the item they are installed on (availRelative). */
const UPGRADE_CATALOGS = new Set(['accessories', 'armormods', 'vehiclemods']);
let currentFile = '';

/** avail → { avail, availValue, legality, availFormula?, availRelative? } or null. */
function parseAvail(raw: XmlNode, rating: Rating | undefined): Pick<BuiltItem, 'avail' | 'availValue' | 'legality' | 'availFormula' | 'availRelative'> | null {
  let s = normFormula(txt(raw) || '0').replace(/\s+or\s+Gear$/i, '');
  // « +2R » (Smartgun System, Internal; YNT Softweave…): added to the target's availability (rules.ts upgradeAvail).
  const relative = s.startsWith('+');
  if (relative) s = s.slice(1).trim();
  let legality: '' | 'R' | 'F' = '';
  let legalities: { legalities?: Legality[] } = {};
  const fixed = s.match(/^FixedValues\((.*)\)$/i);
  if (fixed) {
    const parts = fixed[1].split(',').map((x) => x.trim());
    if (parts.some((x) => /F$/i.test(x))) legality = 'F';
    else if (parts.some((x) => /R$/i.test(x))) legality = 'R';
    // An anti-theft system is legal at rating 1-2, restricted at 3, forbidden at 4.
    const each = parts.map((x) => (/[RF]$/i.exec(x)?.[0].toUpperCase() || '') as Legality);
    if (currentFile === 'vehiclemods' && each.some((x) => x !== legality)) legalities = { legalities: each };
    s = `FixedValues(${parts.map((x) => x.replace(/[RF]$/i, '')).join(',')})`;
  } else {
    const m = s.match(/^(.*?)\s*([RF])$/);
    if (m && m[1] !== '') {
      legality = m[2] as 'R' | 'F';
      s = m[1].trim();
    }
  }
  if (s === '' || s === '-') s = '0';
  // Cyberware « +4 » (Digigrade Legs, Bulk Modification, customization…): added to the implant it goes in (Chrome Flesh p. 86-89).
  const rel: { availRelative?: boolean } = relative && (UPGRADE_CATALOGS.has(currentFile) || currentFile === 'cyberware') ? { availRelative: true } : {};
  const sign = rel.availRelative ? '+' : '';
  if (isNum(s)) {
    const v = Number(s);
    return { avail: `${sign}${v}${legality}`, availValue: v, legality, ...rel };
  }
  if (!formulaOk(s, rating) || (!rating && /Rating/.test(s))) return null;
  const v = Math.round(evalSample(s, rating));
  const at1 = legalities.legalities ? legalities.legalities[0] : legality;
  return { avail: `${sign}${v}${at1}`, availValue: v, legality: at1, availFormula: s, ...legalities, ...rel };
}

function parseEssence(raw: XmlNode, rating: Rating | undefined): Formula | undefined {
  const s = normFormula(txt(raw) || '0');
  if (isNum(s)) return Number(s);
  if (!formulaOk(s, rating) || (!rating && /Rating/.test(s))) return undefined;
  return s;
}

/** Remove undefined / null / '' / empty arrays & objects (recursively for stats). */
function lean<T>(o: T): T;
function lean(o: any): any {
  // Walks any JSON value.
  if (Array.isArray(o)) return o.map(lean);
  if (!o || typeof o !== 'object') return o;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null || v === '') continue;
    const lv = lean(v);
    if (lv && typeof lv === 'object' && !Array.isArray(lv) && !Object.keys(lv).length) continue;
    if (Array.isArray(lv) && !lv.length) continue;
    out[k] = lv;
  }
  return out;
}

const hidden = (x: XmlNode) => x.hide !== undefined;

/** Normalized Chummer <bonus>/<wirelessbonus> effects (tools/lib/bonus-effects.ts) attached to a catalog entry as `effects`. */
/** Hand-written effects (tools/lib/effect-overrides.ts) are added with tag 'hand' (or replace Chummer's: `replace`). */
function withEffects<T extends { name?: string; effects?: Effect[] }>(file: string, it: T, x: XmlNode): T {
  let eff = entryEffects(x);
  const o = effectOverride(file, String(it.name || ''));
  if (o) {
    usedOverrides.add(`${file}/${it.name}`);
    if (o.replace) eff = [];
    eff = [...eff, ...(o.effects || []).map((e) => ({ ...e, tag: 'hand' }) as Effect)];
  }
  if (eff.length) it.effects = eff;
  return it;
}
const usedOverrides = new Set<string>();

/** Common fields; returns null if the entry must be dropped. */
function base(file: string, x: XmlNode, { ratingRaw, minRaw, costRaw, availRaw, frFile = file, catOverride }: BaseOptions = {}): BuiltItem | null {
  const name = clean(txt(x.name));
  const id = txt(x.id);
  if (!id || !name) return drop(file, 'no id/name', x);
  if (hidden(x)) return drop(file, 'hidden', x);
  if (SKIP_SOURCES.has(txt(x.source))) return drop(file, 'source 2050', x);
  if (/^\[?custom\b|\(custom\)|\[custom/i.test(name) || /^Custom Item$/i.test(name)) return drop(file, 'custom placeholder', x);
  const category = catOverride || clean(txt(x.category));
  if (/^Custom( |$)/i.test(category)) return drop(file, 'custom category', x);
  const { ok, rating } = parseRating(ratingRaw === undefined ? x.rating : ratingRaw, minRaw === undefined ? x.minrating : minRaw);
  if (!ok) return drop(file, 'rating formula', x);
  // source / page are filled last (key order of the generated JSON).
  const out = { id, name, nameFr: french(frFile, id, name), category, categoryFr: frenchCat(frFile, category) } as BuiltItem;
  if (costRaw !== null) {
    const c = parseCost(costRaw === undefined ? x.cost : costRaw, rating);
    if (!c) return drop(file, 'cost formula', x);
    Object.assign(out, c);
  }
  if (availRaw !== null) {
    currentFile = file;
    const a = parseAvail(availRaw === undefined ? x.avail : availRaw, rating);
    if (!a) return drop(file, 'avail formula', x);
    Object.assign(out, a);
  }
  if (rating) out.rating = rating;
  out.source = txt(x.source);
  out.page = num(txt(x.page)) ?? txt(x.page);
  return out;
}

// ---------------------------------------------------------------------------
// Weapons
// ---------------------------------------------------------------------------
const SKILL_BY_CATEGORY: Record<string, string> = {
  Blades: 'blades', Clubs: 'clubs', 'Improvised Weapons': 'clubs', 'Exotic Melee Weapons': 'exotic_weapon',
  'Exotic Ranged Weapons': 'exotic_weapon', 'Bio-Weapon': 'unarmed_combat', Cyberweapon: 'blades', Unarmed: 'unarmed_combat',
  Bows: 'archery', Crossbows: 'archery', Tasers: 'pistols', Holdouts: 'pistols', 'Light Pistols': 'pistols',
  'Heavy Pistols': 'pistols', 'Machine Pistols': 'automatics', 'Submachine Guns': 'automatics', 'Assault Rifles': 'automatics',
  Carbines: 'automatics', 'Sporting Rifles': 'longarms', 'Sniper Rifles': 'longarms', Shotguns: 'longarms',
  'Light Machine Guns': 'heavy_weapons', 'Medium Machine Guns': 'heavy_weapons', 'Heavy Machine Guns': 'heavy_weapons',
  'Assault Cannons': 'heavy_weapons', 'Grenade Launchers': 'heavy_weapons', 'Missile Launchers': 'heavy_weapons',
  'Laser Weapons': 'exotic_weapon', Flamethrowers: 'exotic_weapon', 'Underbarrel Weapons': 'heavy_weapons',
  Gear: 'throwing_weapons', Quality: 'unarmed_combat',
};
const SKILL_BY_NAME: Record<string, string> = {
  'Throwing Weapons': 'throwing_weapons', 'Unarmed Combat': 'unarmed_combat', 'Exotic Ranged Weapon': 'exotic_weapon',
  'Exotic Melee Weapon': 'exotic_weapon', 'Heavy Weapons': 'heavy_weapons', Longarms: 'longarms', Archery: 'archery',
  Clubs: 'clubs', Blades: 'blades', Automatics: 'automatics', Pistols: 'pistols', Gunnery: 'gunnery',
};

function weaponStats(x: XmlNode): Stats {
  const type = txt(x.type) === 'Melee' ? 'melee' : 'ranged';
  const fix = (s: XmlNode) => clean(txt(s)).replace(/\{STR\}/g, 'STR').replace(/\{MAG\}/g, 'MAG').replace(/\{Rating\}/g, 'Rating');
  const ap = fix(x.ap);
  const rc = fix(x.rc);
  const acc = fix(x.accuracy);
  return {
    type,
    skill: SKILL_BY_NAME[txt(x.useskill)] || SKILL_BY_CATEGORY[clean(txt(x.category))] || (type === 'melee' ? 'clubs' : 'exotic_weapon'),
    accuracy: isNum(acc) ? Number(acc) : acc.replace(/^3\+number.*$/, '3'),
    reach: num(txt(x.reach)) || undefined,
    damage: fix(x.damage),
    ap: ap === '-' || ap === '' ? 0 : isNum(ap) ? Number(ap) : ap,
    mode: ['-', '0', ''].includes(fix(x.mode)) ? undefined : fix(x.mode),
    rc: rc === '-' || rc === '' ? 0 : isNum(rc) ? Number(rc) : rc,
    ammo: fix(x.ammo) === '-' || fix(x.ammo) === '0' ? undefined : fix(x.ammo),
    conceal: num(txt(x.conceal)),
  };
}

const hiddenWeapons = new Map<string, Stats>(); // name -> weapon stats (used by grenades & cyber implant weapons)

function buildWeapons(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'weapons.xml'));
  const out: BuiltItem[] = [];
  for (const w of arr(x.weapons?.weapon)) {
    const name = clean(txt(w.name));
    hiddenWeapons.set(name, { name, ...weaponStats(w) });
    if (['Gear', 'Quality', 'Cyberweapon', 'Bio-Weapon'].includes(clean(txt(w.category)))) {
      drop('weapons', 'granted by other item', w);
      continue;
    }
    const it = base('weapons', w);
    if (!it) continue;
    it.stats = weaponStats(w);
    // Accessory mount points (weapon.mounts) and accessories delivered with the weapon (installed as included).
    const mounts = arr(w.accessorymounts?.mount).map((m) => clean(txt(m))).filter(Boolean);
    if (mounts.length) it.stats!.mounts = mounts;
    const included = arr(w.accessories?.accessory).map((a) => clean(txt(a.name))).filter(Boolean);
    if (included.length) it.stats!.included = included;
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Weapon accessories (installed on a weapon: weapon.accessories)
// ---------------------------------------------------------------------------
const MOUNT_FR: Record<string, string> = { Top: 'Dessus', Under: 'Dessous', Barrel: 'Canon', Stock: 'Crosse', Side: 'Flanc', Internal: 'Interne' };

/**
 * <required>/<forbidden> weapondetails / vehicledetails → { names?, namesContains?, categories?, categoriesContains?, types? }
 * (any listed value matches; values with operation="contains" match a substring). Only name / category / type are
 * understood. mode 'required': an OR group that also holds something else (conceal, ammo, useskill, NOT…) is dropped
 * — the requirement passes instead of refusing every weapon; top-level conditions not understood pass. mode
 * 'forbidden': conditions not understood never forbid.
 */
function detailsOf(wd: XmlNode, mode: 'required' | 'forbidden'): Partial<Record<DetailKey, string[]>> | undefined {
  if (!wd || typeof wd !== 'object') return undefined;
  const KEYS: Record<string, 'names' | 'categories' | 'types'> = { name: 'names', category: 'categories', type: 'types' };
  const lists: Record<DetailKey, string[]> = { names: [], namesContains: [], categories: [], categoriesContains: [], types: [] };
  let unparsed = false;
  const read = (node: XmlNode) => {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('@')) {
        if (k === '@NOT') unparsed = true;
        continue;
      }
      if (!KEYS[k]) {
        unparsed = true;
        continue;
      }
      for (const e of arr(v)) {
        const val = clean(txt(e));
        const obj = e && typeof e === 'object';
        const op = obj ? e['@operation'] : undefined;
        if (!val || (obj && e['@NOT'] !== undefined) || (op && op !== 'contains' && op !== 'equals')) {
          unparsed = true;
          continue;
        }
        lists[op === 'contains' && k !== 'type' ? (`${KEYS[k]}Contains` as DetailKey) : KEYS[k]].push(val);
      }
    }
  };
  if (wd.OR !== undefined) {
    if (Array.isArray(wd.OR) || !wd.OR || typeof wd.OR !== 'object') unparsed = true;
    else read(wd.OR);
    if (mode === 'required' && unparsed) return undefined;
  } else read(wd);
  const out = lean(lists);
  return Object.keys(out).length ? out : undefined;
}
const weaponDetails = (node: XmlNode, mode: 'required' | 'forbidden') => detailsOf(node?.weapondetails, mode);

function buildAccessories(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'weapons.xml'));
  const out: BuiltItem[] = [];
  currentVars = FILE_VARS.accessories;
  for (const a of arr(x.accessories?.accessory)) {
    const max = num(txt(a.rating)) || 0;
    const mounts = clean(txt(a.mount)).split('/').map((m) => m.trim()).filter(Boolean);
    const requires = weaponDetails(a.required, 'required');
    const forbids = weaponDetails(a.forbidden, 'forbidden');
    const modelSpecific = !!requires?.names?.length;
    const category = modelSpecific ? 'Model-Specific' : mounts.length ? mounts.join(' / ') : 'No Mount';
    const it = base('accessories', a, { catOverride: category, ratingRaw: max > 0 ? String(max) : '0', minRaw: '1', frFile: 'weapons' });
    if (!it) continue;
    it.categoryFr = modelSpecific ? 'Spécifique à un modèle' : mounts.length ? mounts.map((m) => MOUNT_FR[m] || m).join(' / ') : 'Sans montage';
    const smartgun = /^Smartgun System/i.test(it.name) || undefined;
    it.stats = {
      mount: mounts.length ? mounts : undefined,
      extraMount: arr(a.extramount).flatMap((m) => clean(txt(m)).split('/')).map((m) => m.trim()).filter(Boolean),
      // SR5 p.433: a smartgun gives dice (+1 wired / +2 wireless with a smartlink), not Accuracy: kept as a flag.
      accuracy: smartgun ? undefined : num(txt(a.accuracy)) || undefined,
      rc: num(txt(a.rc)) || undefined,
      rcGroup: num(txt(a.rcgroup)) || undefined,
      conceal: num(txt(a.conceal)) || undefined,
      smartgun,
      requires,
      forbids,
      targetCost: usesTargetVars(it.costFormula) || undefined,
    };
    withEffects('accessories', it, a);
    out.push(it);
  }
  currentVars = [];
  return out;
}

// ---------------------------------------------------------------------------
// Armor
// ---------------------------------------------------------------------------
function buildArmor(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'armor.xml'));
  const out: BuiltItem[] = [];
  for (const a of arr(x.armors?.armor)) {
    const it = base('armor', a);
    if (!it) continue;
    const raw = txt(a.armor);
    const stack = raw.startsWith('+');
    const val = raw.replace(/^\+/, '');
    it.stats = {
      armor: isNum(val) ? Number(val) : normFormula(val),
      stack: stack || undefined,
      // Custom Fit (Stack) (Run & Gun p. 59): <armoroverride> « +4 » = what the piece adds over another armor (shared/sr5.ts armorWorn).
      stackArmor: /^\+\d+$/.test(txt(a.armoroverride)) ? Number(txt(a.armoroverride).slice(1)) : undefined,
      capacity: isNum(txt(a.armorcapacity)) ? Number(txt(a.armorcapacity)) : undefined,
    };
    if (typeof it.stats.armor === 'string' && !it.rating) {
      drop('armor', 'armor formula without rating', a);
      continue;
    }
    withEffects('armor', it, a);
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Armor modifications (installed on an armor: armor.mods, uses its capacity)
// ---------------------------------------------------------------------------
const ARMOR_BONUS: Record<string, string> = {
  firearmor: 'fire', coldarmor: 'cold', electricityarmor: 'electricity', acidarmor: 'acid', fallingarmor: 'falling',
  toxincontactresist: 'toxin', pathogencontactresist: 'pathogen', radiationresist: 'radiation',
};

function buildArmorMods(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'armor.xml'));
  const out: BuiltItem[] = [];
  currentVars = FILE_VARS.armormods;
  for (const m of arr(x.mods?.mod)) {
    const max = num(txt(m.maxrating)) || 0;
    // « Custom Liners (Rating N) » (SR5 armor liners) are real items: renamed so the generic « Custom … » placeholder filter keeps them.
    const cat = clean(txt(m.category)).replace(/^Custom Liners/, 'Armor Liners');
    const it = base('armormods', m, { ratingRaw: String(max > 1 ? max : 0), minRaw: '1', frFile: 'armor', catOverride: cat });
    if (!it) continue;
    const capRaw = normFormula(txt(m.armorcapacity) || '0');
    let capacity: Formula;
    if (isNum(capRaw)) capacity = Number(capRaw);
    else if (formulaOk(capRaw, it.rating)) capacity = capRaw;
    else {
      drop('armormods', 'capacity formula', m);
      continue;
    }
    const rawArmor = txt(m.armor).replace(/^\+/, '');
    const bonus: Record<string, Formula | true> = {};
    for (const [k, v] of Object.entries(m.bonus || {})) {
      if (!ARMOR_BONUS[k]) continue;
      const s = normFormula(txt(v));
      bonus[ARMOR_BONUS[k]] = isNum(s) ? Number(s) : s || true;
    }
    it.stats = {
      capacity,
      armor: isNum(rawArmor) && Number(rawArmor) ? Number(rawArmor) : undefined,
      bonus,
      targetCost: usesTargetVars(it.costFormula) || usesTargetVars(capacity) || undefined,
    };
    withEffects('armormods', it, m);
    out.push(it);
  }
  currentVars = [];
  return out;
}

// ---------------------------------------------------------------------------
// Gear (+ commlinks, cyberdecks, foci…)
// ---------------------------------------------------------------------------
const GEAR_SKIP_CATEGORIES = new Set(['Currency', 'Paydata', 'Custom', 'Custom Cyberdeck Attributes', 'Custom Drug']);

/**
 * Gear options (data/catalog/gearoptions.json): the Chummer gear that only exists inside another gear item
 * (<requireparent />: vision / audio enhancements, sensor functions, commlink functions…). They go in gear[].options;
 * a gear item's `stats.addons` lists the option categories it takes (Chummer <addoncategory>).
 */
function buildGearOption(g: XmlNode): BuiltItem | null {
  const it = base('gearoptions', g, { frFile: 'gear' });
  if (!it) return null;
  const s: Stats = {};
  const cap = txt(g.capacity);
  if (cap && cap !== '0') s.capacity = cap;
  if (Object.keys(s).length) it.stats = s;
  withEffects('gear', it, g);
  return it;
}
const gearOptions: BuiltItem[] = [];

function buildGear(programNames: Set<string>): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'gear.xml'));
  const out: BuiltItem[] = [];
  for (const g of arr(x.gears?.gear)) {
    const cat = clean(txt(g.category));
    if (GEAR_SKIP_CATEGORIES.has(cat)) {
      drop('gear', `category ${cat}`);
      continue;
    }
    // Implant-only decks (Evo Sublime, Kill Code p. 62) also carry <requireparent /> in Chummer (they only go inside the
    // Cyberdeck headware, SR5 p. 452), but they are full decks: kept in gear.json, flagged `implant` (shared/implants.ts).
    const implantDeck = g.requireparent !== undefined && cat === 'Cyberdecks';
    if (g.requireparent !== undefined && !implantDeck) {
      const opt = buildGearOption(g);
      if (opt) gearOptions.push(opt);
      continue;
    }
    if (['Common Programs', 'Hacking Programs', 'Software', 'Autosofts'].includes(cat) && programNames.has(clean(txt(g.name)))) {
      drop('gear', 'duplicate of programs.json');
      continue;
    }
    const it = base('gear', g);
    if (!it) continue;
    const s: Stats = {};
    const costFor = num(txt(g.costfor));
    if (costFor && costFor > 1) s.costFor = costFor;
    const dr = txt(g.devicerating);
    if (dr) s.deviceRating = isNum(dr) ? Number(dr) : normFormula(dr);
    if (txt(g.attributearray)) s.attributeArray = txt(g.attributearray).split(',').map((n) => Number(n.trim()));
    for (const [k, key] of [['attack', 'attack'], ['sleaze', 'sleaze'], ['dataprocessing', 'dataProcessing'], ['firewall', 'firewall']]) {
      const v = txt(g[k]);
      if (v && isNum(v)) s[key] = Number(v);
    }
    const progs = num(txt(g.programs));
    if (progs) s.programs = progs;
    const cap = txt(g.capacity);
    if (cap && cap !== '0') s.capacity = cap;
    const addons = arr(g.addoncategory).map((c) => clean(txt(c))).filter(Boolean);
    if (addons.length) s.addons = addons;
    const addw = clean(txt(g.addweapon));
    if (addw && hiddenWeapons.has(addw)) {
      const { name, ...w } = hiddenWeapons.get(addw)!;
      s.weapon = w;
    }
    if (s.deviceRating !== undefined && typeof s.deviceRating === 'string' && !it.rating) delete s.deviceRating;
    if (implantDeck) s.implant = true;
    it.stats = s;
    withEffects('gear', it, g);
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cyberware / Bioware
// ---------------------------------------------------------------------------
const GRADE_KEY: Record<string, string> = { Standard: 'standard', Alphaware: 'alpha', Betaware: 'beta', Deltaware: 'delta', Used: 'used' };

function wareBonus(bonus: XmlNode): Stats | undefined {
  if (!bonus || typeof bonus !== 'object') return undefined;
  const out: Stats = {};
  for (const sa of arr(bonus.specificattribute)) {
    const name = txt(sa.name);
    const val = normFormula(txt(sa.val));
    if (['BOD', 'AGI', 'REA', 'STR', 'WIL', 'LOG', 'INT', 'CHA', 'EDG'].includes(name) && val) {
      out.attributes = out.attributes || {};
      out.attributes[name] = isNum(val) ? Number(val) : val;
    }
  }
  const ip = normFormula(txt(bonus.initiativepass));
  if (ip) out.initiativeDice = isNum(ip) ? Number(ip) : ip;
  const armor = normFormula(txt(bonus.armor));
  if (armor && isNum(armor)) out.armor = Number(armor);
  return Object.keys(out).length ? out : undefined;
}

function buildWare(file: string, tag: string, kind: 'cyberware' | 'bioware'): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, `${file}.xml`));
  const out: BuiltItem[] = [];
  for (const c of arr(x[`${tag}s`]?.[tag])) {
    // Only inside another implant (<requireparent />): kept, flagged (stats.requireParent), never sold alone.
    const needsParent = c.requireparent !== undefined;
    if (needsParent && kind !== 'cyberware') {
      drop(file, 'requires parent');
      continue;
    }
    // Cyberlimb customization (SR5 p. 456): rating = the attribute, from the limb's base 3 + 1 to the metatype maximum
    // (checked by the creator); « MinRating » in the formulas is that 4.
    const custom = /^\{(STR|AGI)Minimum\}/.exec(txt(c.minrating));
    const opts = custom
      ? { minRaw: '4', ratingRaw: custom[1] === 'STR' ? '10' : '7', costRaw: txt(c.cost).replace(/MinRating/g, '4'), availRaw: txt(c.avail).replace(/MinRating/g, '4') }
      : {};
    const it = base(file, c, opts);
    if (!it) continue;
    const ess = parseEssence(c.ess, it.rating);
    if (ess === undefined) {
      drop(file, 'essence formula');
      continue;
    }
    it.essence = ess;
    const force = txt(c.forcegrade);
    const banned = new Set(arr(c.bannedgrades?.grade).map((g) => GRADE_KEY[txt(g)]).filter(Boolean));
    if (force) it.grades = (GRADE_KEY[force] ? [GRADE_KEY[force]] : []) as BuiltItem['grades'];
    else if (banned.size) it.grades = Object.values(GRADE_KEY).filter((g) => !banned.has(g)) as BuiltItem['grades'];
    const capacity = txt(c.capacity);
    const s: Stats = { kind, capacity: capacity && capacity !== '0' ? capacity : undefined, bonus: wareBonus(c.bonus) };
    const addw = clean(txt(c.addweapon));
    if (addw && hiddenWeapons.has(addw)) {
      const { name, ...w } = hiddenWeapons.get(addw)!;
      s.weapon = { name, ...w };
    }
    if (c.isgeneware !== undefined) s.geneware = true;
    // Gear it holds (Chummer <allowgear>; « Custom » is Chummer's free-text gear, « Sensors » has no catalog items).
    const gearCats = arr(c.allowgear?.gearcategory).map((g) => clean(txt(g))).filter((g) => g && g !== 'Custom');
    const gearNames = arr(c.allowgear?.gearname).map((g) => clean(txt(g))).filter(Boolean);
    if (gearCats.length || gearNames.length) s.allowGear = { ...(gearCats.length ? { categories: gearCats } : {}), ...(gearNames.length ? { names: gearNames } : {}) };
    // Implant hosts and subsystems (shared/implants.ts).
    const subCats = arr(c.allowsubsystems?.category).map((g) => clean(txt(g))).filter(Boolean);
    if (subCats.length) s.subsystems = subCats;
    if (needsParent) s.requireParent = true;
    const pd = c.required?.parentdetails;
    if (pd) {
      const nodes = [...arr(pd.name), ...arr(pd.OR?.name)];
      const names = nodes.filter((n) => (n?.['@operation'] || '') !== 'contains').map((n) => clean(txt(n))).filter(Boolean);
      const contains = nodes.filter((n) => n?.['@operation'] === 'contains').map((n) => clean(txt(n))).filter(Boolean);
      const categories = [...arr(pd.category), ...arr(pd.OR?.category)].map((n) => clean(txt(n))).filter(Boolean);
      // <NONE /> in the list: no parent is fine too (hand razors in a natural hand, SR5 p. 458).
      const optional = pd.OR?.NONE !== undefined || pd.NONE !== undefined;
      if (names.length || contains.length || categories.length) s.parent = lean({ names: names.length ? names : undefined, contains: contains.length ? contains : undefined, categories: categories.length ? categories : undefined, optional: optional || undefined });
    }
    const included = arr(c.subsystems?.cyberware).map((x) => lean({ name: clean(txt(x.name)), rating: num(txt(x.rating)) || undefined })).filter((x) => x.name);
    if (included.length) s.includes = included as Array<{ id?: string; name: string; rating?: number }>;
    if (c.addtoparentcapacity !== undefined) s.addToParentCapacity = true;
    if (c.addtoparentess !== undefined) s.addToParentEssence = true;
    if (custom) s.customizes = custom[1] as 'STR' | 'AGI';
    it.stats = s;
    withEffects(file, it, c);
    out.push(it);
  }
  // Included subsystems: their catalog id (the creator and the shop build them under the host).
  const idOf = new Map(out.map((x) => [x.name, x.id]));
  for (const x of out) {
    const inc = (x.stats as Stats | undefined)?.includes as Array<{ id?: string; name: string }> | undefined;
    if (inc) for (const i of inc) if (idOf.has(i.name)) i.id = idOf.get(i.name);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Vehicles & drones
// ---------------------------------------------------------------------------
const VEHICLE_SLOT_FIELDS: Array<[string, string]> = [
  ['powertrainmodslots', 'Powertrain'], ['protectionmodslots', 'Protection'], ['weaponmodslots', 'Weapons'], ['bodymodslots', 'Body'],
  ['electromagneticmodslots', 'Electromagnetic'], ['cosmeticmodslots', 'Cosmetic'],
];

/**
 * Weapon mounts a core-book model is sold with (SR5 pp. 464-466): the two core sizes, « hand-fired » for a manual control,
 * `only` = the one weapon it takes (Ares Duelist), with the weapons and Targeting autosofts delivered on them.
 * The models of other books are sold with Rigger 5.0 mounts (shared/mounts.ts), not read here yet.
 */
function factoryMounts(v: XmlNode, weaponIds: Map<string, string>): { mounts?: object[]; weapons?: object[]; autosofts?: object[] } {
  const mounts = arr(v.weaponmounts?.weaponmount).map((m) => lean({
    size: txt(m.size) === 'Heavy' ? 'heavy' : 'standard', manual: /Manual/.test(txt(m.control)) || undefined, only: txt(m.allowedweapons) || undefined,
  }));
  if (!mounts.length) return {};
  const weapons = arr(v.weapons?.weapon).map((w) => txt(w.name)).filter((n) => weaponIds.has(n)).map((name) => ({ id: weaponIds.get(name), name }));
  const autosofts = weapons.length
    ? arr(v.gears?.gear).filter((g) => /Targeting Autosoft/.test(txt(g)) && g['@select']).map((g) => ({ kind: 'targeting', rating: num(txt(g['@rating'])) || 1, target: txt(g['@select']) }))
    : [];
  return { mounts, weapons: weapons.length ? weapons : undefined, autosofts: autosofts.length ? autosofts : undefined };
}

function buildVehicles(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'vehicles.xml'));
  const weaponIds = new Map<string, string>(arr(readXml(path.join(CHUMMER, 'weapons.xml')).weapons?.weapon).map((w) => [txt(w.name), txt(w.id)]));
  const out: BuiltItem[] = [];
  const n = (v: XmlNode) => {
    const s = txt(v);
    return isNum(s) ? Number(s) : s || undefined;
  };
  for (const v of arr(x.vehicles?.vehicle)) {
    const it = base('vehicles', v);
    if (!it) continue;
    it.stats = {
      handling: n(v.handling), speed: n(v.speed), accel: n(v.accel), body: n(v.body), armor: n(v.armor),
      pilot: n(v.pilot), sensor: n(v.sensor), seats: n(v.seats),
      drone: /^Drones/.test(it.category) || undefined,
      modSlots: num(txt(v.modslots)), // drones: Mod Points instead of Body (R5 p. 122); 0 = none left
      // Other vehicles (R5): one slot pool per mod category = Body + <xxxmodslots> (Krime Euskaldunak Tankette: −7).
      slotBonus: lean(Object.fromEntries(VEHICLE_SLOT_FIELDS.map(([k, c]) => [c, num(txt(v[k])) || undefined]))),
      ...(it.source === 'SR5' ? factoryMounts(v, weaponIds) : {}),
    };
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Vehicle modifications (installed on a vehicle: vehicle.mods, uses slots, R5)
// ---------------------------------------------------------------------------
const VEHICLE_BONUS: Record<string, string> = { handling: 'handling', speed: 'speed', accel: 'accel', armor: 'armor', body: 'body', sensor: 'sensor', pilot: 'pilot', seats: 'seats' };
/** Chummer's tags of the off-road values (<handling>-1</handling> <offroadhandling>+1</offroadhandling>). */
const OFFROAD_BONUS: Record<string, string> = { offroadhandling: 'handling', offroadspeed: 'speed' };
const RATING_VARS: Record<string, string> = { qty: 'qty', body: 'Body', seats: 'Seats' };
/** Printed values Chummer has wrong (Life Support, R5 p. 164 and table p. 169: rating 2 takes 4 slots, availability 12). */
const MOD_FIXES: Record<string, { slots?: string; avail?: string }> = {
  'Life Support': { slots: 'FixedValues(2,4)', avail: 'FixedValues(8,12)' },
};
/** Mods that cannot be on the same vehicle (R5 p. 159 armor, p. 152-153 tires). */
const EXCLUSIVE: string[][] = [['Armor (Standard)', 'Armor (Concealed)'], ['Racing Tires', 'Off-Road Tires']];
/** Mods a vehicle can have several of (R5 p. 125, 160, 165; SS p. 177). */
const MULTIPLE = /^(Gun Port|(Standard|Landing) Drone Rack \(|Smuggling Compartment (Shielding|\()|Special Equipment|Mechanical Arm|(Synthetic |Primitive )?Drone (Arm|Leg)$)/;

function buildVehicleMods(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'vehicles.xml'));
  const out: BuiltItem[] = [];
  currentVars = FILE_VARS.vehiclemods;
  for (const m of arr(x.mods?.mod)) {
    const rRaw = txt(m.rating);
    const ratingVar = RATING_VARS[rRaw.toLowerCase()];
    const max = ratingVar ? (ratingVar === 'qty' ? 99 : 30) : num(rRaw) || 0;
    const fix = MOD_FIXES[txt(m.name)] || {};
    const it = base('vehiclemods', m, { ratingRaw: String(max), minRaw: txt(m.minrating) || '1', frFile: 'vehicles', availRaw: fix.avail });
    if (!it) continue;
    const slotsRaw = normFormula(fix.slots || txt(m.slots) || '0');
    let slots: Formula;
    if (isNum(slotsRaw)) slots = Number(slotsRaw);
    else if (formulaOk(slotsRaw, it.rating)) slots = slotsRaw;
    else {
      drop('vehiclemods', 'slots formula', m);
      continue;
    }
    // « +1 » and « -1 » add to the stat; a bare value (« Rating ») replaces it.
    const bonus: Record<string, Formula> = {};
    const bonusOff: Record<string, Formula> = {};
    const sets: Record<string, Formula> = {};
    for (const [k, v] of Object.entries(m.bonus || {})) {
      const key = VEHICLE_BONUS[k];
      const off = OFFROAD_BONUS[k];
      const raw = txt(v);
      const s = normFormula(raw).replace(/^\+/, '');
      if (!s || (!key && !off)) continue;
      const f: Formula = isNum(s) ? Number(s) : s;
      if (!/^[+-]/.test(raw)) {
        if (key) sets[key] = f;
      } else if (key) bonus[key] = f;
      else bonusOff[off] = f;
    }
    for (const [k, f] of Object.entries(bonusOff)) if (bonus[k] === f) delete bonusOff[k];
    const needs = m.required?.vehicledetails;
    const op = (n: XmlNode) => (n && typeof n === 'object' ? n['@operation'] : undefined);
    it.stats = {
      slots,
      ratingVar: /^Special Armor Modification/.test(it.name) ? 'ArmorNow' : ratingVar, // R5 p. 159: up to the vehicle's armor
      bonus,
      bonusOff,
      sets,
      maxBody: op(needs?.body) === 'lessthanequals' ? num(txt(needs.body)) : undefined,
      needsSeats: op(needs?.seats) === 'greaterthanequals' || undefined,
      multiple: MULTIPLE.test(it.name) || undefined,
      // Attribute of a drone (« Handling (Drone) »): at most twice the model's (R5 p. 123).
      twice: /^(Handling|Speed|Acceleration|Armor|Sensor)$/.test(it.category) && it.rating ? Object.keys(sets)[0] : undefined,
      requires: detailsOf(m.required?.vehicledetails, 'required'),
      forbids: detailsOf(m.forbidden?.vehicledetails, 'forbidden'),
      targetCost: usesTargetVars(it.costFormula) || usesTargetVars(it.availFormula) || usesTargetVars(slots) || undefined,
    };
    if (it.source === 'SR5' && it.name === 'Manual Operation') it.stats.manualMount = true; // hand-fires one mount (shared/mounts.ts)
    out.push(it);
  }
  for (const group of EXCLUSIVE) {
    const mods = group.map((n) => out.find((o) => o.name === n)!);
    for (const it of mods) it.stats!.excludes = mods.filter((o) => o !== it).map((o) => o.id);
  }
  // Weapon mounts: the sizes of Chummer's composite mounts (SR5 p. 461, R5 p. 124 and 163). Their options are not items:
  // they are in shared/mounts.ts, chosen with the mount.
  const categoryFr = out.find((o) => o.category === 'Weapons')?.categoryFr;
  const nodes = new Map(arr(x.weaponmounts?.weaponmount).map((m) => [txt(m.id), m]));
  for (const size of MOUNT_SIZES) {
    const known = MOUNTS[size];
    const it = base('vehiclemods', nodes.get(known.id), { ratingRaw: '0', minRaw: '1', frFile: 'vehicles' });
    if (!it || it.cost !== known.cost || it.avail !== `${known.avail}${known.legality}` || num(txt(nodes.get(known.id).slots)) !== known.slots) throw new Error(`shared/mounts.ts and Chummer differ on ${known.name}`);
    out.push({ ...it, name: known.name, nameFr: known.nameFr, category: 'Weapons', categoryFr, stats: { slots: known.slots, mount: { size } } });
  }
  const bin = base('vehiclemods', arr(x.weaponmountmods?.mod).find((m) => txt(m.id) === AMMO_BIN.id), { ratingRaw: '0', minRaw: '1', frFile: 'vehicles' });
  if (bin) out.push({ ...bin, category: 'Weapons', categoryFr, stats: { slots: AMMO_BIN.slots, ammoBin: true, multiple: true } });
  currentVars = [];
  return out;
}

// ---------------------------------------------------------------------------
// Programs
// ---------------------------------------------------------------------------
function buildPrograms(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'programs.xml'));
  const out: BuiltItem[] = [];
  for (const p of arr(x.programs?.program)) {
    const it = base('programs', p);
    if (!it) continue;
    it.stats = { program: true };
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lifestyles (monthly cost)
// ---------------------------------------------------------------------------
function buildLifestyles(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'lifestyles.xml'));
  const out: BuiltItem[] = [];
  // RF point grids: { [lifestyle name]: { comforts|neighborhood|security: [minimum, limit] } }
  const grid: Record<string, Record<string, [number, number]>> = {};
  for (const [key, list, tag] of [['comforts', 'comforts', 'comfort'], ['neighborhood', 'neighborhoods', 'neighborhood'], ['security', 'securities', 'security']]) {
    for (const g of arr(x[list]?.[tag])) (grid[clean(txt(g.name))] ||= {})[key] = [num(txt(g.minimum)) ?? 0, num(txt(g.limit)) ?? 0];
  }
  for (const l of arr(x.lifestyles?.lifestyle)) {
    if (/ERROR/i.test(txt(l.name))) {
      drop('lifestyles', 'placeholder', l);
      continue;
    }
    const it = base('lifestyles', l, { availRaw: null, catOverride: 'Lifestyles' });
    if (!it) continue;
    it.categoryFr = 'Train de vie';
    it.avail = '0';
    it.availValue = 0;
    it.legality = '';
    const name = clean(txt(l.name));
    it.stats = {
      monthly: true,
      startingDice: txt(l.dice) || undefined,
      startingMultiplier: num(txt(l.multiplier)),
      lp: num(txt(l.lp)),
      points: grid[name],
      pointCost: lean({ comforts: num(txt(l.costforcomforts)), neighborhood: num(txt(l.costforarea)), security: num(txt(l.costforsecurity)) }),
    };
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lifestyle qualities / upgrades (SR5 p.370 + Run Faster p.220: Garage, Workshop, DocWagon, Extra Secure…)
// Monthly: flat cost (¥/month, may be negative) and/or a multiplier (% of the lifestyle base cost).
// ---------------------------------------------------------------------------
function buildLifestyleQualities(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'lifestyles.xml'));
  const out: BuiltItem[] = [];
  for (const q of arr(x.qualities?.quality)) {
    const it = base('lifestylequalities', q, { availRaw: null, ratingRaw: '0', frFile: 'lifestyles' });
    if (!it) continue;
    it.avail = '0';
    it.availValue = 0;
    it.legality = '';
    const mult = num(txt(q.multiplier));
    const baseOnly = num(txt(q.multiplierbaseonly));
    it.stats = {
      monthly: true,
      multiplier: mult || baseOnly || undefined,
      baseOnly: baseOnly ? true : undefined, // Chummer <multiplierbaseonly> (Extra Secure): % of the base cost only
      lp: num(txt(q.lp)),
      allowed: txt(q.allowed) ? txt(q.allowed).split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      multiple: q.allowmultiple !== undefined || undefined,
      selectText: q.bonus?.selecttext !== undefined || undefined,
      comforts: num(txt(q.comforts)) || undefined,
      security: num(txt(q.security)) || undefined,
      neighborhood: num(txt(q.area)) || undefined,
      // Other options of the same lifestyle (<forbidden>/<required> <oneof><lifestylequality>) and required base lifestyles.
      forbids: arr(q.forbidden?.oneof?.lifestylequality).map((n) => clean(txt(n))).filter(Boolean),
      requiresOneOf: arr(q.required?.oneof?.lifestylequality).map((n) => clean(txt(n))).filter(Boolean),
      requiresLifestyle: arr(q.required?.lifestyle).map((n) => clean(txt(n))).filter(Boolean),
    };
    withEffects('lifestylequalities', it, q);
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Martial arts (Run & Gun): styles (karma 7) with their techniques (karma 5 each) — karma, not nuyen.
// ---------------------------------------------------------------------------
function buildMartialArts(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'martialarts.xml'));
  const tech = new Map<string, Technique>();
  for (const t of arr(x.techniques?.technique)) {
    if (hidden(t) || SKIP_SOURCES.has(txt(t.source))) continue;
    const name = clean(txt(t.name));
    const te: Technique = lean({ id: txt(t.id), name, nameFr: french('martialarts', txt(t.id), name), source: txt(t.source), page: num(txt(t.page)) ?? txt(t.page) });
    withEffects('techniques', te, t);
    tech.set(name, te);
  }
  const out: BuiltItem[] = [];
  for (const m of arr(x.martialarts?.martialart)) {
    const it = base('martialarts', m, { costRaw: null, availRaw: null, ratingRaw: '0', catOverride: 'Martial Arts' });
    if (!it) continue;
    it.categoryFr = 'Arts martiaux';
    const techniques = arr(m.techniques?.technique)
      .map((t) => tech.get(clean(txt(t.name))) || (clean(txt(t.name)) ? { name: clean(txt(t.name)) } : null))
      .filter((t): t is Technique => !!t);
    it.stats = { karma: num(txt(m.cost)) || 7, techniqueKarma: 5, techniques };
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Qualities, spells, adept powers (karma-based, used by the training module)
// ---------------------------------------------------------------------------
/**
 * Metatype senses (SR5 p. 66): Chummer hides them from its quality list (the metatype grants them), so they are not in
 * qualities.json, but actors carry them (Foundry / Chummer imports): they get an effects index entry only, with their vision
 * flag (tools/lib/effect-overrides.ts). Extra names: the app's French for them (« Nyctalopie » is also Night Vision, RF 148).
 */
const METATYPE_SENSES: Record<string, string[]> = { 'Low-Light Vision': ['Vision nocturne'], 'Thermographic Vision': [] };
const indexOnlyQualities: BuiltItem[] = [];
const untaggedQualities: string[] = [];
function buildQualities(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'qualities.xml'));
  const out: BuiltItem[] = [];
  for (const q of arr(x.qualities?.quality)) {
    if (hidden(q) && METATYPE_SENSES[clean(txt(q.name))]) {
      const { hide: _hide, ...shown } = q;
      const it = base('qualities', shown, { costRaw: null, availRaw: null, ratingRaw: '0' });
      if (it) indexOnlyQualities.push(withEffects('qualities', it, q));
      continue;
    }
    const it = base('qualities', q, { costRaw: null, availRaw: null, ratingRaw: '0' });
    if (!it) continue;
    const karma = num(txt(q.karma)) ?? 0;
    const limit = num(txt(q.limit));
    it.stats = {
      karma,
      positive: txt(q.category) === 'Positive',
      maxLevels: limit && limit > 1 ? limit : undefined,
      chargenOnly: q.chargenonly !== undefined || undefined,
      metagenic: q.metagenic !== undefined || undefined,
    };
    withEffects('qualities', it, q);
    const tags = qualityTags(it.name as string, q, it.effects);
    if (tags.length) it.stats.tags = tags;
    else untaggedQualities.push(it.name as string);
    out.push(it);
  }
  for (const n of Object.keys(QUALITY_TAGS)) if (!out.some((it) => it.name === n)) console.warn(`quality-tags: no quality named « ${n} »`);
  if (untaggedQualities.length) console.warn(`quality-tags: ${untaggedQualities.length} qualities without tag: ${untaggedQualities.join(', ')}`);
  return out;
}

function buildSpells(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'spells.xml'));
  const out: BuiltItem[] = [];
  for (const s of arr(x.spells?.spell)) {
    const it = base('spells', s, { costRaw: null, availRaw: null, ratingRaw: '0' });
    if (!it) continue;
    it.stats = {
      type: txt(s.type), range: txt(s.range), damage: txt(s.damage) === '0' ? undefined : txt(s.damage),
      duration: txt(s.duration), dv: txt(s.dv), descriptor: clean(txt(s.descriptor)) || undefined,
    };
    withEffects('spells', it, s);
    out.push(it);
  }
  return out;
}

function buildPowers(): BuiltItem[] {
  const x = readXml(path.join(CHUMMER, 'powers.xml'));
  const out: BuiltItem[] = [];
  for (const p of arr(x.powers?.power)) {
    const it = base('powers', p, { costRaw: null, availRaw: null, ratingRaw: '0', catOverride: 'Adept Powers' });
    if (!it) continue;
    it.categoryFr = 'Pouvoirs d’adepte';
    it.stats = {
      points: num(txt(p.points)) ?? 0,
      levels: txt(p.levels) === 'True' || undefined,
      maxLevels: num(txt(p.maxlevels)),
      action: txt(p.action) || undefined,
      extrapointcost: num(txt(p.extrapointcost)) || undefined, // Improved Reflexes: +0.5 PP once (1.5/2.5/3.5)
      bonus: wareBonus(p.bonus), // applied by the training module per level (REA, initiative dice…)
    };
    withEffects('powers', it, p);
    out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Bioware of the books that Chummer does not have
// ---------------------------------------------------------------------------
/** Type-O replacement limbs (Chrome Flesh p. 113-114, table p. 117); Chummer only has the cultured ones (p. 118). */
const TYPE_O_LIMBS: BuiltItem[] = ([
  ['7d0f5b0e-3c52-4c0b-9a55-1f6c2f1b7a01', 'Finger/Toe', 'doigt/orteil', 0, 2, 1000],
  ['7d0f5b0e-3c52-4c0b-9a55-1f6c2f1b7a02', 'Hand/Foot', 'main/pied', 0.1, 4, 10000],
  ['7d0f5b0e-3c52-4c0b-9a55-1f6c2f1b7a03', 'Partial Arm/Leg', 'bras/jambe partiel', 0.2, 6, 20000],
  ['7d0f5b0e-3c52-4c0b-9a55-1f6c2f1b7a04', 'Full Arm/Leg', 'bras/jambe complet', 0.4, 8, 40000],
] as Array<[string, string, string, number, number, number]>).map(([id, part, partFr, essence, avail, cost]) => ({
  id, name: `Replacement Limb, Type O (${part})`, nameFr: `Membre de remplacement, type O (${partFr})`, category: 'Basic', categoryFr: 'Standard',
  cost, avail: String(avail), availValue: avail, legality: '', source: 'CF', page: 113, essence, stats: { kind: 'bioware' },
}) as BuiltItem);

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
loadFrench();
const programs = buildPrograms();
const programNames = new Set(programs.map((p) => p.name));
const weapons = buildWeapons(); // first: fills hiddenWeapons
const files: Record<string, BuiltItem[]> & Record<'weapons' | 'accessories' | 'vehiclemods', BuiltItem[]> = {
  weapons,
  accessories: buildAccessories(),
  armor: buildArmor(),
  armormods: buildArmorMods(),
  gear: buildGear(programNames),
  gearoptions: gearOptions, // filled by buildGear
  cyberware: buildWare('cyberware', 'cyberware', 'cyberware'),
  bioware: [...buildWare('bioware', 'bioware', 'bioware'), ...TYPE_O_LIMBS],
  vehicles: buildVehicles(),
  vehiclemods: buildVehicleMods(),
  qualities: buildQualities(),
  spells: buildSpells(),
  powers: buildPowers(),
  programs,
  lifestyles: buildLifestyles(),
  lifestylequalities: buildLifestyleQualities(),
  martialarts: buildMartialArts(),
};

// Rulebook references: model-specific vehicle mods have no page in Chummer (« ? »: Enviroseal, Smart Tires, Drone Rail…).
// They are described with the vehicle that ships them as standard equipment: take that vehicle's page (same book).
{
  const vx = readXml(path.join(CHUMMER, 'vehicles.xml'));
  const pageOfMod = new Map<string, { page: number; source: string }>();
  for (const v of arr(vx.vehicles?.vehicle)) {
    const page = num(txt(v.page)) as number;
    if (!(page > 0)) continue;
    for (const m of arr(v.mods?.name)) if (txt(m) && !pageOfMod.has(txt(m))) pageOfMod.set(txt(m), { page, source: txt(v.source) });
    for (const m of arr(v.mods?.mod)) if (txt(m?.name) && !pageOfMod.has(txt(m.name))) pageOfMod.set(txt(m.name), { page, source: txt(v.source) });
  }
  for (const m of files.vehiclemods) {
    if (Number(m.page) > 0) continue;
    const hit = pageOfMod.get(m.name);
    if (hit && (!m.source || hit.source === m.source)) m.page = hit.page;
  }
}

// Weapon accessories delivered with a weapon: resolve their names to accessory catalog ids (installed as « included »).
const accByName = new Map(files.accessories.map((a) => [a.name, a.id]));
for (const w of files.weapons) {
  if (!w.stats?.included) continue;
  w.stats.included = w.stats.included.map((name: string) => (accByName.has(name) ? { id: accByName.get(name), name } : { name }));
}

const index: { generated: string; source: string; files: Array<{ name: string; count: number; bytes: number; categories: Array<{ name: string; nameFr?: string; count: number }> }> } = { generated: new Date().toISOString(), source: path.basename(path.dirname(CHUMMER)), files: [] };
const seen = new Set<string>();
const written: Record<string, BuiltItem[]> = {};
for (const [name, list] of Object.entries(files)) {
  // Drop duplicate ids (and exact name duplicates inside a file).
  const names = new Set<string>();
  const items: BuiltItem[] = [];
  for (const it of list) {
    const key = `${it.name}|${it.category}`;
    if (seen.has(it.id) || names.has(key)) {
      drop(name, 'duplicate', it);
      continue;
    }
    seen.add(it.id);
    names.add(key);
    items.push(lean(it));
  }
  items.sort((a, b) => a.category.localeCompare(b.category) || (a.nameFr || a.name).localeCompare(b.nameFr || b.name, 'fr'));
  written[name] = items;
  const json = JSON.stringify(items);
  fs.writeFileSync(path.join(OUT, `${name}.json`), json);
  const cats: Record<string, { name: string; nameFr?: string; count: number }> = {};
  for (const it of items) {
    cats[it.category] = cats[it.category] || { name: it.category, nameFr: it.categoryFr, count: 0 };
    cats[it.category].count++;
  }
  index.files.push({ name, count: items.length, bytes: Buffer.byteLength(json), categories: Object.values(cats).map(lean) });
  console.log(`${name.padEnd(18)} ${String(items.length).padStart(5)} items  ${(Buffer.byteLength(json) / 1024).toFixed(0).padStart(5)} KB`);
}
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));

// Magical traditions (not a shop catalog, so not in index.json): drain attribute and the spirit of each spell category.
// Read by server/lib/traditions.ts and the client (/catalog/traditions.json). Shape: shared/magic.ts TraditionDef.
{
  const x = readXml(path.join(CHUMMER, 'traditions.xml'));
  const out: Array<{ name: string } & Record<string, unknown>> = [];
  for (const t of arr(x.traditions?.tradition)) {
    if (hidden(t)) continue;
    const name = clean(txt(t.name));
    // '{WIL} + {LOG}' → 'LOG' (the second attribute; WIL is always the first). Custom / Toxic have none.
    const drain = (txt(t.drain).match(/\{WIL\}\s*\+\s*\{([A-Z]{3})\}/) || [])[1];
    const s = t.spirits || {};
    const spirits = lean({
      combat: txt(s.spiritcombat) || undefined, detection: txt(s.spiritdetection) || undefined, health: txt(s.spirithealth) || undefined,
      illusion: txt(s.spiritillusion) || undefined, manipulation: txt(s.spiritmanipulation) || undefined,
    });
    out.push(lean({
      id: txt(t.id), name, nameFr: french('traditions', txt(t.id), name), drain,
      spirits: Object.keys(spirits).length ? spirits : undefined, source: txt(t.source), page: num(txt(t.page)),
    }));
  }
  out.sort((a, b) => (a.name === 'Custom' ? -1 : b.name === 'Custom' ? 1 : a.name.localeCompare(b.name)));
  fs.writeFileSync(path.join(OUT, 'traditions.json'), JSON.stringify(out));
  console.log(`${'traditions'.padEnd(18)} ${String(out.length).padStart(5)} items`);
}

// Spirits (critters.xml, category Spirits; not a shop catalog): attributes as Force formulas (« F+1 »), initiative, powers,
// optional powers, skills (rating « F »), movement. Turned into an actor by shared/magic.ts spiritStats(). Shape: SpiritDef.
{
  const x = readXml(path.join(CHUMMER, 'critters.xml'));
  const ATTRS: Record<string, string> = { bod: 'BOD', agi: 'AGI', rea: 'REA', str: 'STR', wil: 'WIL', log: 'LOG', int: 'INT', cha: 'CHA', edg: 'EDG', mag: 'MAG', ess: 'ESS' };
  const out: Array<{ name: string } & Record<string, unknown>> = [];
  for (const c of arr(x.metatypes?.metatype)) {
    if (hidden(c) || txt(c.category) !== 'Spirits') continue;
    const name = clean(txt(c.name));
    const attrs: Record<string, string> = {};
    for (const [k, key] of Object.entries(ATTRS)) attrs[key] = txt(c[`${k}aug`]) || txt(c[`${k}max`]) || '0';
    const power = (p: XmlNode) => lean({ name: clean(txt(p)), nameFr: french('critterpowers', '', clean(txt(p))), select: (p && p['@select']) || undefined });
    const opt = c.bonus?.optionalpowers;
    out.push(lean({
      id: txt(c.id), name, nameFr: french('critters', txt(c.id), name), attrs,
      initiative: txt(c.iniaug) || txt(c.inimax) || undefined,
      // Initiative dice: 1D6 + the « initiativepass » bonus (SR5 spirits: 2D6 physical).
      initiativeDice: 1 + (num(txt(c.bonus?.initiativepass)) || 0),
      powers: arr(c.powers?.power).map(power),
      optionalPowers: arr(opt?.optionalpower).map(power),
      skills: arr(c.skills?.skill).map((s: XmlNode) => lean({ name: clean(txt(s)), rating: (s && s['@rating']) || 'F', spec: (s && s['@spec']) || undefined })),
      movement: lean({ walk: txt(c.walk) || undefined, run: txt(c.run) || undefined, sprint: txt(c.sprint) || undefined }),
      source: txt(c.source), page: num(txt(c.page)),
    }));
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  fs.writeFileSync(path.join(OUT, 'spirits.json'), JSON.stringify(out));
  console.log(`${'spirits'.padEnd(18)} ${String(out.length).padStart(5)} items`);
}
console.log('\nDropped:');
for (const [k, v] of Object.entries(stats.dropped).sort()) console.log(`  ${k}: ${v}`);

// ---------------------------------------------------------------------------
// Coverage report (data/catalog/coverage.md): XML entries per source book vs catalog items.
// ---------------------------------------------------------------------------
const XML_SECTIONS: Array<[string, string, (x: XmlNode) => XmlNode]> = [
  ['weapons', 'weapons.xml', (x) => x.weapons?.weapon],
  ['accessories', 'weapons.xml', (x) => x.accessories?.accessory],
  ['armor', 'armor.xml', (x) => x.armors?.armor],
  ['armormods', 'armor.xml', (x) => x.mods?.mod],
  ['gear', 'gear.xml', (x) => x.gears?.gear],
  ['cyberware', 'cyberware.xml', (x) => x.cyberwares?.cyberware],
  ['bioware', 'bioware.xml', (x) => x.biowares?.bioware],
  ['vehicles', 'vehicles.xml', (x) => x.vehicles?.vehicle],
  ['vehiclemods', 'vehicles.xml', (x) => x.mods?.mod],
  ['qualities', 'qualities.xml', (x) => x.qualities?.quality],
  ['spells', 'spells.xml', (x) => x.spells?.spell],
  ['powers', 'powers.xml', (x) => x.powers?.power],
  ['programs', 'programs.xml', (x) => x.programs?.program],
  ['lifestyles', 'lifestyles.xml', (x) => x.lifestyles?.lifestyle],
  ['lifestylequalities', 'lifestyles.xml', (x) => x.qualities?.quality],
  ['martialarts', 'martialarts.xml', (x) => x.martialarts?.martialart],
];
const books: Record<string, string> = {};
try {
  for (const b of arr(readXml(path.join(CHUMMER, 'books.xml')).books?.book)) books[txt(b.code)] = clean(txt(b.name));
} catch {}
// Books the table actually used: <source> codes found in the old Chummer characters (historic view), if present.
const CHUM_DIR = path.join(ROOT, '..', 'Shadowrun_chum5_files');
const used: Record<string, number> = {};
if (fs.existsSync(CHUM_DIR)) {
  for (const f of fs.readdirSync(CHUM_DIR).filter((n) => n.endsWith('.chum5'))) {
    const s = fs.readFileSync(path.join(CHUM_DIR, f), 'utf8');
    for (const m of s.matchAll(/<source>([A-Za-z0-9]+)<\/source>/g)) used[m[1]] = (used[m[1]] || 0) + 1;
  }
}
type CoverageRow = { xml: number; hidden: number; catalog: number; dropped: number; sections: Record<string, [number, number]> };
const cov: Record<string, CoverageRow> = {}; // book -> { xml, hidden, catalog, dropped, sections: { name: [xml, catalog] } }
const row = (b: string) => (cov[b] ||= { xml: 0, hidden: 0, catalog: 0, dropped: 0, sections: {} });
const xmlCache: Record<string, XmlNode> = {};
for (const [name, file, pick] of XML_SECTIONS) {
  const doc = (xmlCache[file] ||= readXml(path.join(CHUMMER, file)));
  for (const x of arr(pick(doc))) {
    const r = row(txt(x.source) || '?');
    r.xml++;
    if (hidden(x)) r.hidden++;
    (r.sections[name] ||= [0, 0])[0]++;
  }
  for (const it of written[name] || []) {
    const r = row(it.source || '?');
    r.catalog++;
    (r.sections[name] ||= [0, 0])[1]++;
  }
}
for (const d of stats.droppedItems) if (d.why !== 'hidden') row(d.source).dropped++;
const order = Object.keys(cov).sort((a, b) => cov[b].xml - cov[a].xml || a.localeCompare(b));
const lines = [
  '# Catalog coverage',
  '',
  `Generated by \`node tools/build-catalog.ts\` from ${path.basename(path.dirname(CHUMMER))}. « XML » = entries of the Chummer data files`,
  'for the sections the app uses; « hidden » = entries Chummer itself hides (sub-items granted by another item: underbarrel',
  'weapons, implant weapons, shields, quality weapons…); « catalog » = items in data/catalog; « dropped » = other entries left',
  'out (2050 books, placeholders, items only granted by a parent, duplicates, formulas the app cannot price — see the end).',
  '« used » = occurrences of the book in the old Chummer characters (Shadowrun_chum5_files, historic).',
  '',
  '| Book | Code | used | XML | hidden | catalog | dropped | coverage | sections (catalog/XML) |',
  '|---|---|---:|---:|---:|---:|---:|---:|---|',
];
for (const b of order) {
  const r = cov[b];
  const visible = r.xml - r.hidden;
  const pct = visible > 0 ? `${Math.round((r.catalog / visible) * 100)} %` : '—';
  const secs = Object.entries(r.sections)
    .filter(([, [x, c]]) => x || c)
    .map(([n, [x, c]]) => `${n} ${c}/${x}`)
    .join(', ');
  lines.push(`| ${books[b] || b} | ${b} | ${used[b] || ''} | ${r.xml} | ${r.hidden} | ${r.catalog} | ${r.dropped} | ${pct} | ${secs} |`);
}
const tot = Object.values(cov).reduce((s, r) => ({ xml: s.xml + r.xml, hidden: s.hidden + r.hidden, catalog: s.catalog + r.catalog, dropped: s.dropped + r.dropped }), { xml: 0, hidden: 0, catalog: 0, dropped: 0 });
lines.push(`| **Total** | | | ${tot.xml} | ${tot.hidden} | ${tot.catalog} | ${tot.dropped} | ${Math.round((tot.catalog / Math.max(1, tot.xml - tot.hidden)) * 100)} % | |`);
lines.push('', '## Per catalog file', '', '| file | items | KB |', '|---|---:|---:|');
for (const f of index.files) lines.push(`| ${f.name} | ${f.count} | ${Math.round(f.bytes / 1024)} |`);
lines.push('', '## Dropped entries (excluding Chummer-hidden ones)', '');
const byReason: Record<string, string[]> = {};
for (const d of stats.droppedItems) if (d.why !== 'hidden') (byReason[`${d.file}: ${d.why}`] ||= []).push(`${d.name} (${d.source})`);
for (const [k, list] of Object.entries(byReason).sort()) {
  const shown = /source 2050/.test(k) ? `${list.length} items (Shadowrun 2050 conversions, never sold)` : list.slice(0, 40).join(', ') + (list.length > 40 ? `, … (+${list.length - 40})` : '');
  lines.push(`- **${k}** (${list.length}): ${shown}`);
}
lines.push('', 'Not imported on purpose: the options of the Rigger 5.0 weapon mounts (vehicles.xml <weaponmounts>: visibility, flexibility, control; they are in shared/mounts.ts, the sizes are in vehiclemods), the « Micro » drone mount (it holds one bullet or dart) and drug components.', '');
fs.writeFileSync(path.join(OUT, 'coverage.md'), lines.join('\n'));
console.log(`\nCoverage report: ${path.relative(ROOT, path.join(OUT, 'coverage.md'))}`);

// ---------------------------------------------------------------------------
// Effects index (data/catalog/effects.json, read by shared/modifiers.ts through server/lib/modifiers.ts and the sheet)
// and effects coverage report (data/catalog/effects-coverage.md): Chummer bonus tag → effects supported / unsupported.
// ---------------------------------------------------------------------------
const EFFECT_FILES = ['armor', 'armormods', 'gear', 'gearoptions', 'cyberware', 'bioware', 'qualities', 'powers', 'accessories', 'lifestylequalities', 'spells'];
const effIndex: { generated: string; files: Record<string, Record<string, unknown>>; names: Record<string, Record<string, string>> } = { generated: index.generated, files: {}, names: {} };
// Runtime index: only the effects the app uses (no unsupported tags, no free-text choices, no Chummer tag names).
const RUNTIME_SKIP = new Set(['unsupported', 'info', 'chargen']);
const runtimeEffect = (e: Effect) => !RUNTIME_SKIP.has(e.type) && !(e.type === 'choice' && e.choice?.kind === 'text');
const allEff: Array<[string, { id?: string; effects: Effect[] }]> = []; // [file, item] of every catalog entry with effects (coverage)
/**
 * Automation of an entry at the table (qualities: index `manual`, sheet marker, qualities-coverage.md):
 * 'auto' = every play effect is applied or shown; 'some' = some effects applied, others left to the GM (unsupported tags,
 * override `partial`); 'all' = nothing applied (no effect data, only unsupported tags, override `gm`); 'chargen' = only
 * creation / structural tags (nothing to do at the table).
 */
type Automation = 'auto' | 'some' | 'all' | 'chargen';
const BOOKKEEPING = new Set(['notoriety', 'publicAwareness', 'streetCred', 'lifestyleCost']);
function automationOf(file: string, it: { name?: string; effects?: Effect[] }): Automation {
  const eff = it.effects || [];
  const o = effectOverride(file, String(it.name || ''));
  // Reputation / lifestyle cost lines are bookkeeping shown on the item, not a game effect: they never make it « automated ».
  const bookkeeping = (e: Effect) => e.type === 'stat' && BOOKKEEPING.has(String(e.target));
  const play = eff.filter((e) => runtimeEffect(e) && !bookkeeping(e)).length;
  const unsupported = eff.some((e) => e.type === 'unsupported');
  if (o?.handled) return o.partial ? 'some' : 'auto';
  if (o?.gm && !play) return 'all';
  if (play) return unsupported || o?.partial || o?.gm ? 'some' : 'auto';
  // Creation only: creation / structural tags (a free-text pick or reputation may come with them); anything else is left to the GM.
  if (!unsupported && eff.some((e) => e.type === 'chargen') && eff.every((e) => e.type === 'chargen' || e.type === 'choice' || bookkeeping(e))) return 'chargen';
  return 'all';
}
// Qualities get an index entry even without runtime effect: the sheet tells « not automated » from « nothing to automate ».
const INDEX_ALL = new Set(['qualities']);
const addEff = (file: string, it: BuiltItem | Technique) => {
  if (!it?.id) return;
  if (it.effects?.length) allEff.push([file, it as { id?: string; effects: Effect[] }]);
  const eff = (it.effects || []).filter(runtimeEffect).map(({ tag, ...e }) => e);
  const auto = INDEX_ALL.has(file) ? automationOf(file, it) : 'auto';
  if (!eff.length && !INDEX_ALL.has(file)) return;
  const f = (effIndex.files[file] ||= {});
  const n = (effIndex.names[file] ||= {});
  f[it.id] = lean({ name: it.name, nameFr: it.nameFr, source: it.source, page: it.page, effects: eff, manual: auto === 'all' || auto === 'some' ? auto : undefined });
  for (const nm of [it.name, it.nameFr]) if (nm && !n[nm.toLowerCase()]) n[nm.toLowerCase()] = it.id;
};
for (const file of EFFECT_FILES) for (const it of written[file] || []) addEff(file, it);
for (const it of indexOnlyQualities) {
  addEff('qualities', it);
  for (const nm of METATYPE_SENSES[it.name] || []) effIndex.names.qualities[nm.toLowerCase()] ||= it.id;
}
for (const style of written.martialarts || []) for (const tq of style.stats?.techniques || []) addEff('techniques', tq);
fs.writeFileSync(path.join(OUT, 'effects.json'), JSON.stringify(effIndex));

const tagCov: Record<string, { supported: number; unsupported: number; files: Set<string>; types: Set<string> }> = {}; // tag -> { supported, unsupported, files: Set, types: Set }
const typeCov: Record<string, number> = {};
let withEff = 0;
let withUnsupported = 0;
{
  for (const [file, it] of allEff) {
    withEff++;
    if (it.effects.some((e) => e.type === 'unsupported')) withUnsupported++;
    for (const e of it.effects) {
      const r = (tagCov[e.tag!] ||= { supported: 0, unsupported: 0, files: new Set(), types: new Set() });
      r[e.type === 'unsupported' ? 'unsupported' : 'supported']++;
      r.files.add(file);
      if (e.type !== 'unsupported') {
        r.types.add(e.type);
        typeCov[e.type] = (typeCov[e.type] || 0) + 1;
      }
    }
  }
}
const totS = Object.values(tagCov).reduce((s, r) => s + r.supported, 0);
const totU = Object.values(tagCov).reduce((s, r) => s + r.unsupported, 0);
const eLines = [
  '# Effects coverage',
  '',
  `Generated by \`node tools/build-catalog.ts\` from ${path.basename(path.dirname(CHUMMER))}. Chummer \`<bonus>\` / \`<wirelessbonus>\` tags of the catalog entries`,
  '(armor, armor mods, gear, cyberware, bioware, qualities, adept powers, weapon accessories, lifestyle options, spells, martial art techniques),',
  'normalized by `tools/lib/bonus-effects.ts` into `effects` (see ARCHITECTURE.md « Modifiers »). « supported » = normalized into an effect',
  '(applied to rolls / limits / derived values, or shown as information: resistances, attribute maximums, `baked` attribute / initiative bonuses);',
  '« unsupported » = kept as `{ type: \'unsupported\', tag }` on the entry (chargen, karma costs, critter powers… — nothing is silently dropped).',
  '',
  `Entries with effects: ${withEff} (${withUnsupported} with at least one unsupported tag). Effects: ${totS} supported, ${totU} unsupported.`,
  '',
  '| tag | supported | unsupported | effect types | files |',
  '|---|---:|---:|---|---|',
];
for (const [tag, r] of Object.entries(tagCov).sort((a, b) => b[1].supported + b[1].unsupported - (a[1].supported + a[1].unsupported) || a[0].localeCompare(b[0]))) {
  eLines.push(`| ${tag} | ${r.supported} | ${r.unsupported} | ${[...r.types].join(', ')} | ${[...r.files].join(', ')} |`);
}
eLines.push('', '## Effect types', '', '| type | count |', '|---|---:|');
for (const [ty, n] of Object.entries(typeCov).sort((a, b) => b[1] - a[1])) eLines.push(`| ${ty} | ${n} |`);

// Conditions: every condition key the effects use, with Chummer's own strings (lang/fr-fr.xml, lang/en-us.xml: LimitCondition_*)
// and the app label (shared/modifiers.ts CONDITIONS: English key, French in client/i18n/fr/*.json). « switch » = roll-dialog toggle key.
const langStrings = (file: string) => {
  const out: Record<string, { code: string; text: string }> = {};
  try {
    const doc: XmlNode = parser.parse(fs.readFileSync(path.join(CHUMMER, '..', 'lang', file), 'utf8')).chummer;
    for (const st of ([] as XmlNode[]).concat(doc?.strings?.string || [])) {
      const k = String(st?.key ?? '');
      if (k.startsWith('LimitCondition_')) out[conditionKey(k) as string] = { code: k, text: String(st.text ?? '').trim() };
    }
  } catch {
    /* no language file: Chummer columns stay empty */
  }
  return out;
};
const condFr = langStrings('fr-fr.xml');
const condEn = langStrings('en-us.xml');
const frDict: Record<string, string> = {};
try {
  const dir = path.join(ROOT, 'client', 'i18n', 'fr');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort((a, b) => (a === 'glossary.json' ? -1 : b === 'glossary.json' ? 1 : a.localeCompare(b)))) Object.assign(frDict, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
} catch {
  /* dictionaries missing */
}
const condCount: Record<string, number> = {};
for (const [, it] of allEff) for (const e of it.effects) if (e.condition) condCount[e.condition] = (condCount[e.condition] || 0) + 1;
const cell = (x: unknown) => String(x ?? '').trim().replace(/\|/g, '\\|');
eLines.push('', '## Conditions', '', 'Condition keys of the effects (`effects[].condition`). Unknown keys become their own switch (never applied silently).', '',
  '| key | effects | Chummer code | Chummer FR | Chummer EN | app label (FR) | app label (EN) | switch |', '|---|---:|---|---|---|---|---|---|');
for (const [k, n] of Object.entries(condCount).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
  const label = CONDITIONS[k]?.label || '';
  const tg = conditionToggle(k);
  eLines.push(`| ${k} | ${n} | ${condFr[k]?.code || condEn[k]?.code || '(free text)'} | ${cell(condFr[k]?.text)} | ${cell(condEn[k]?.text)} | ${cell(label ? frDict[label] || '⚠ missing' : '⚠ none')} | ${cell(label ? stripContext(label) : '')} | ${tg === null ? 'automatic' : tg} |`);
}
eLines.push('');
fs.writeFileSync(path.join(OUT, 'effects-coverage.md'), eLines.join('\n'));
console.log(`Effects: ${withEff} entries, ${totS} supported / ${totU} unsupported → ${path.relative(ROOT, path.join(OUT, 'effects-coverage.md'))}`);

// ---------------------------------------------------------------------------
// Per-quality coverage (data/catalog/qualities-coverage.md): what each quality does at the table, by automation status.
// ---------------------------------------------------------------------------
for (const [file, names] of Object.entries(EFFECT_OVERRIDES)) for (const nm of Object.keys(names)) if (!usedOverrides.has(`${file}/${nm}`)) console.warn(`effect override not matched: ${file}/${nm}`);
{
  const STATUS_LABEL: Record<Automation, string> = { auto: 'Automated', some: 'Partly automated', all: 'Not automated', chargen: 'Creation only' };
  const effText = (e: Effect) => {
    const val = e.value === undefined || e.value === null ? '' : typeof e.value === 'number' && e.value > 0 ? `+${e.value}` : String(e.value);
    return `${e.type}${e.target ? `:${e.target}` : ''}${val ? ` ${val}` : ''}${e.condition ? ` (if ${e.condition})` : ''}${e.wireless ? ' (wireless)' : ''}${e.tag === 'hand' ? ' ✍' : ''}`;
  };
  const rows = (written.qualities || []).map((q) => ({ q, auto: automationOf('qualities', q) }));
  const count = (a: Automation) => rows.filter((r) => r.auto === a).length;
  const books: Record<string, Record<Automation, number>> = {};
  for (const r of rows) (books[r.q.source || '?'] ||= { auto: 0, some: 0, all: 0, chargen: 0 })[r.auto]++;
  const hand = rows.filter((r) => effectOverride('qualities', r.q.name)).length;
  const qLines = [
    '# Qualities coverage',
    '',
    `Generated by \`node tools/build-catalog.ts\` from ${path.basename(path.dirname(CHUMMER))}. One line per quality of \`qualities.json\`: what the app`,
    'applies at the table. Status: **automated** (every effect applied to rolls, limits and derived values, or shown: resistances,',
    'reputation…), **partly automated** (some effects applied, the GM handles the rest), **not automated** (the GM handles it by hand:',
    'no effect data, only unsupported Chummer tags, or a narrative effect), **creation only** (karma / point costs, unlocked tabs:',
    'nothing to do at the table). The sheet shows a marker on « partly » and « not automated » qualities. ✍ = hand-written effect',
    '(`tools/lib/effect-overrides.ts`). Unsupported tags: see [effects-coverage.md](effects-coverage.md).',
    '',
    `Qualities: ${rows.length} — automated ${count('auto')}, partly ${count('some')}, not automated ${count('all')}, creation only ${count('chargen')}; with hand-written data: ${hand}.`,
    '',
    '## By book',
    '',
    '| book | automated | partly | not automated | creation only |',
    '|---|---:|---:|---:|---:|',
    ...Object.entries(books).sort((a, b) => a[0].localeCompare(b[0])).map(([b, c]) => `| ${b} | ${c.auto} | ${c.some} | ${c.all} | ${c.chargen} |`),
  ];
  for (const a of ['all', 'some', 'auto', 'chargen'] as Automation[]) {
    const list = rows.filter((r) => r.auto === a).sort((x, y) => String(x.q.source).localeCompare(String(y.q.source)) || x.q.name.localeCompare(y.q.name));
    qLines.push('', `## ${STATUS_LABEL[a]} (${list.length})`, '', '| quality | book | karma | applied | not handled |', '|---|---|---:|---|---|');
    for (const { q } of list) {
      const eff = q.effects || [];
      const o = effectOverride('qualities', q.name);
      const applied = eff.filter(runtimeEffect).map(effText).join('; ');
      const missing = [...new Set(eff.filter((e) => e.type === 'unsupported').map((e) => `\`${e.tag}\``))].join(', ');
      const why = o?.gm ? `GM: ${o.gm}` : o?.partial ? `GM: ${o.partial}` : o?.handled ? `elsewhere: ${o.handled}` : !eff.length ? 'no effect data' : '';
      qLines.push(`| ${cell(q.name)} | ${q.source} ${q.page} | ${q.stats?.karma ?? ''} | ${cell(applied)} | ${cell([missing, why].filter(Boolean).join(' — '))} |`);
    }
  }
  qLines.push('');
  fs.writeFileSync(path.join(OUT, 'qualities-coverage.md'), qLines.join('\n'));
  console.log(`Qualities: automated ${count('auto')}, partly ${count('some')}, not automated ${count('all')}, creation only ${count('chargen')} → ${path.relative(ROOT, path.join(OUT, 'qualities-coverage.md'))}`);
}
