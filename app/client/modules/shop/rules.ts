// Shop rules shared by the server (price authority, server/modules/40-shop.js) and the browser (previews).
// Pure ES module: no DOM, no Node APIs, imports from shared/ only — keep it that way so both sides can load it.
//
// i18n: labels below are French dictionary keys (marked with tk() for tools/i18n-check.ts, English in
// French in client/i18n/fr/shop.json). Render them with t(label) on the client; never translate at module level.
const tk = (s: string): string => s;
import { AMMO_BIN, MAX_BINS, MOUNTS, mountCode, mountFrom, mountLimit, mountMisfit, mountTotals, mountsUsed, newMount, vehicleMounts } from '../../../shared/mounts.ts';
import { biName } from '../../../shared/names.ts';
import type { BiName, Legality, MountSize, VehicleMod, WareGrade, Weapon } from '../../../shared/types.ts';

/**
 * Catalog items (data/catalog/*.json: stats vary by catalog file) and owned items / stubs (weapon, armor, vehicle: stored items,
 * raw server payloads, chargen stand-ins) as these rules read them: loosely, every field optional.
 */
export type Loose = any;
/** Formula variables (Rating, MinRating, Body, WeaponCost…). */
export type FormulaVars = Record<string, unknown>;
/** A fit problem: UI key + params (render with t(problem.key, problem.params)). */
export interface FitProblem {
  key: string;
  params: Record<string, string | number | BiName>;
}
/** quote(): price sheet of one unit. */
export interface Quote {
  rating: number | null;
  grade: WareGrade | null;
  base: number;
  unitCost: number;
  availValue: number;
  legality: Legality;
  avail: string;
  essence: number | undefined;
}
export interface QuoteOptions {
  rating?: unknown;
  grade?: string | null;
  markup?: unknown;
  price?: unknown;
  vars?: FormulaVars;
}
/** A storefront section: `match(file, item)` says which catalog entries it shows; `label` = UI key. */
export interface StoreSection {
  id: string;
  label: string;
  icon: string;
  files: string[];
  match: (file: string, item: Loose) => boolean;
  after?: string;
  karma?: boolean;
}
export interface Grade {
  label: string;
  ess: number;
  cost: number;
  avail: number;
}
/** A translatable value { t, params } (render with t(v.t, v.params)). */
export interface DurationText {
  t: string;
  params?: Record<string, string | number>;
}

/** SR5 'ware grades (core rulebook p.451). */
export const GRADES: Record<string, Grade> = {
  standard: { label: tk('Standard'), ess: 1, cost: 1, avail: 0 },
  alpha: { label: tk('long::Alphaware'), ess: 0.8, cost: 1.2, avail: 2 },
  beta: { label: tk('long::Betaware'), ess: 0.7, cost: 1.5, avail: 4 },
  delta: { label: tk('long::Deltaware'), ess: 0.5, cost: 2.5, avail: 8 },
  used: { label: tk("Used"), ess: 1.25, cost: 0.75, avail: -4 },
};
export const GRADE_IDS: string[] = Object.keys(GRADES);

/** Catalog files that can be sold in the shop (state.shop.categories keys). */
export const SHOP_FILES: string[] = [
  'weapons', 'armor', 'gear', 'cyberware', 'bioware', 'vehicles', 'programs', 'lifestyles',
  'accessories', 'armormods', 'vehiclemods', 'lifestylequalities',
];
export const FILE_LABELS: Record<string, string> = {
  weapons: tk('Weapons'), armor: tk('pl::Armor'), gear: tk('Gear'), cyberware: tk('Cyberware'), bioware: tk('Bioware'),
  vehicles: tk('Vehicles & drones'), programs: tk('Programs'), lifestyles: tk('Lifestyle'),
  accessories: tk('pl::Weapon accessories'), armormods: tk('Armor modifications'), vehiclemods: tk('Vehicle modifications'),
  lifestylequalities: tk('Lifestyle options'), martialarts: tk('Martial arts'),
  qualities: tk('Traits'), spells: tk('Spells'), powers: tk('Adept Powers'),
};

/**
 * Upgrade catalogs: installed on something the character already owns (ARCHITECTURE.md « Upgrades »).
 * file → { list: actor list of the target, sub: nested list on the target item }.
 */
export const UPGRADE_FILES: Record<string, { list: string; sub: string }> = {
  accessories: { list: 'weapons', sub: 'accessories' },
  armormods: { list: 'armor', sub: 'mods' },
  vehiclemods: { list: 'vehicles', sub: 'mods' },
  lifestylequalities: { list: 'lifestyles', sub: 'qualities' },
};
/** Martial arts: karma, not nuyen (catalog martialarts.json, not in SHOP_FILES). RG p.128: a style includes its first technique. */
export const MARTIAL_KARMA = { style: 7, technique: 5 };

/**
 * Karma for learning `newTechniques` techniques of a martial art style (catalog item; stats.karma = style cost, e.g. 15 for
 * Way of Unified Mana). known = the actor's martialArts entry of that style, or null. RG p.128: the style price includes
 * its first technique — also when the style is known but has no technique yet (bought without, imported).
 */
export function martialKarma(style: Loose, known: { techniques?: unknown[] } | null | undefined, newTechniques: unknown): number {
  const tech = Number(style?.stats?.techniqueKarma) || MARTIAL_KARMA.technique;
  const n = Math.max(0, Math.round(Number(newTechniques) || 0));
  if (!known) return (Number(style?.stats?.karma) || MARTIAL_KARMA.style) + Math.max(0, n - 1) * tech;
  const hasTech = Array.isArray(known.techniques) && known.techniques.length > 0;
  return (hasTech ? n : Math.max(0, n - 1)) * tech;
}

/** A lifestyle option (catalog item or lifestyle quality) that lowers the rent: players need the GM's approval. */
export function lowersRent(q: Loose): boolean {
  if (!q) return false;
  const mult = q.stats ? q.stats.multiplier : q.multiplier;
  return q.category === 'Negative' || Number(mult) < 0 || Number(q.cost) < 0;
}

/** Gear categories that belong to the « Matrice » and « Magie » storefront sections. */
export const MATRIX_GEAR = new Set([
  'Commlinks', 'Cyberdecks', 'Rigger Command Consoles', 'Cyberterminals', 'Commlink Accessories', 'Commlink Apps',
  'Cyberdeck Modules', 'Matrix Accessories', 'Commlink/Cyberdeck Form Factors', 'Software Tweaks', 'Booster Chips',
  'Hacking Programs', 'Common Programs', 'Software', 'Autosofts', 'PI-Tac Programs',
]);
export const MAGIC_GEAR = new Set([
  'Foci', 'Magical Supplies', 'Magical Compounds', 'Formulae', 'Alchemical Preperations', 'Magical Plants', 'Alchemical Tools',
]);
/** Gear categories whose items can become the actor's Matrix device (actor.matrix). */
export const DEVICE_GEAR = new Set(['Commlinks', 'Cyberdecks', 'Rigger Command Consoles', 'Cyberterminals']);

/** Storefront sections (sidebar). `match(file, item)` says which catalog entries a section shows. `label` = UI key: render t(label). */
export const SECTIONS: StoreSection[] = [
  { id: 'weapons', label: tk('Weapons'), icon: '⚔', files: ['weapons'], match: (f) => f === 'weapons' },
  { id: 'armor', label: tk('pl::Armor'), icon: '⛨', files: ['armor'], match: (f) => f === 'armor' },
  { id: 'gear', label: tk('Gear'), icon: '⚙', files: ['gear'], match: (f, it) => f === 'gear' && !MATRIX_GEAR.has(it.category) && !MAGIC_GEAR.has(it.category) },
  { id: 'cyberware', label: tk('Cyberware'), icon: '⌬', files: ['cyberware'], match: (f) => f === 'cyberware' },
  { id: 'bioware', label: tk('Bioware'), icon: '❦', files: ['bioware'], match: (f) => f === 'bioware' },
  { id: 'vehicles', label: tk('Vehicles & drones'), icon: '⛟', files: ['vehicles'], match: (f) => f === 'vehicles' },
  { id: 'matrix', label: tk('Matrix'), icon: '⌨', files: ['gear', 'programs'], match: (f, it) => f === 'programs' || (f === 'gear' && MATRIX_GEAR.has(it.category)) },
  { id: 'magic', label: tk('Magic'), icon: '✶', files: ['gear'], match: (f, it) => f === 'gear' && MAGIC_GEAR.has(it.category) },
  { id: 'lifestyles', label: tk('Lifestyle'), icon: '⌂', files: ['lifestyles', 'lifestylequalities'], match: (f) => f === 'lifestyles' || f === 'lifestylequalities' },
];

/** Storefront-only sections (upgrades installed on owned items, martial arts). Not offered by the character creator. */
export const UPGRADE_SECTIONS: StoreSection[] = [
  { id: 'accessories', label: tk('pl::Weapon accessories'), icon: '⌖', files: ['accessories'], match: (f) => f === 'accessories', after: 'weapons' },
  { id: 'armormods', label: tk('Armor modifications'), icon: '⛉', files: ['armormods'], match: (f) => f === 'armormods', after: 'armor' },
  { id: 'vehiclemods', label: tk('Vehicle modifications'), icon: '⚒', files: ['vehiclemods'], match: (f) => f === 'vehiclemods', after: 'vehicles' },
  { id: 'martialarts', label: tk('Martial arts'), icon: '☯', files: [], karma: true, match: () => false, after: 'lifestyles' },
];
/** Every storefront section in display order. */
export const STORE_SECTIONS: StoreSection[] = SECTIONS.flatMap((s) => [s, ...UPGRADE_SECTIONS.filter((u) => u.after === s.id)]);

/** Which actor list a purchase lands in. */
export function targetList(file: string | null | undefined, item: Loose): string {
  const st = item?.stats || {};
  if (file === 'weapons') return st.accessory ? 'gear' : 'weapons';
  if (file === 'armor') return st.mod ? 'gear' : 'armor';
  if (file === 'cyberware' || file === 'bioware') return 'augmentations';
  if (file === 'vehicles') return 'vehicles';
  if (file === 'lifestyles') return 'lifestyles';
  if (file && UPGRADE_FILES[file]) return 'upgrade';
  return 'gear';
}

// ---------------------------------------------------------------------------
// Formula evaluation (Chummer expressions: "Rating * 500", "(Rating*Rating)*500",
// "FixedValues(2,3,5)", "4000 * Rating - 2000 * number(Rating > 1)", "Variable(20-100)")
// Safe recursive-descent parser: numbers, Rating, MinRating, + - * / ( ), comparisons, number(), FixedValues().
// ---------------------------------------------------------------------------
function tokenize(src: unknown): string[] {
  const toks: string[] = [];
  const re = /\s*(\d+(?:\.\d+)?|[A-Za-z_][A-Za-z_0-9]*|>=|<=|==|[-+*/(),<>=\[\]])/y;
  let i = 0;
  const s = String(src);
  while (i < s.length) {
    if (/\s/.test(s[i])) { i++; continue; }
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) throw new Error(`Invalid formula: ${s}`); // catalog formula error, developer-facing
    toks.push(m[1]);
    i = re.lastIndex;
  }
  return toks;
}

/**
 * Evaluate a Chummer-style formula. vars: { Rating, MinRating, ...extra numeric variables (Body, Speed, Handling,
 * Acceleration, Seats, VehicleCost, WeaponCost, ArmorCost…) }. Returns a number (throws on bad input).
 * FixedValues(a,b,c) picks the entry for Rating (1-based, clamped). `a div b` = a / b, `a mod b` = remainder.
 */
export function evalFormula(src: unknown, vars: FormulaVars = {}): number {
  if (typeof src === 'number') return src;
  const text = String(src).replace(/\{([A-Za-z]+)\}/g, '$1').trim();
  const v = text.match(/^Variable\(\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*\)$/i);
  if (v) return Number(v[1]);
  const toks = tokenize(text);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const expect = (t: string) => {
    if (toks[p] !== t) throw new Error(`Invalid formula: ${text}`); // catalog formula error, developer-facing
    p++;
  };
  const env: Record<string, number> = { Rating: Number(vars.Rating ?? 1), MinRating: Number(vars.MinRating ?? 1) };
  for (const [k, v] of Object.entries(vars)) if (/^[A-Za-z][A-Za-z0-9]*$/.test(k) && k !== 'number' && Number.isFinite(Number(v)) && v !== null && v !== '') env[k] = Number(v);

  function primary(): number {
    const t = next();
    if (t === undefined) throw new Error(`Incomplete formula: ${text}`); // catalog formula error, developer-facing
    if (t === '(') { const x = cmp(); expect(')'); return x; }
    if (t === '[') { const x = cmp(); expect(']'); return x; }
    if (/^\d/.test(t)) return Number(t);
    if (t === 'number') { expect('('); const x = cmp(); expect(')'); return x ? 1 : 0; }
    if (t === 'FixedValues') {
      expect('(');
      const args = [cmp()];
      while (peek() === ',') { next(); args.push(cmp()); }
      expect(')');
      const idx = Math.max(0, Math.min(args.length - 1, Math.round(env.Rating) - 1));
      return args[idx];
    }
    if (Object.prototype.hasOwnProperty.call(env, t)) return env[t];
    throw new Error(`Unknown variable "${t}" in ${text}`); // catalog formula error, developer-facing
  }
  function unary(): number {
    if (peek() === '-') { next(); return -unary(); }
    if (peek() === '+') { next(); return unary(); }
    return primary();
  }
  function mul(): number {
    let x = unary();
    while (peek() === '*' || peek() === '/' || peek() === 'div' || peek() === 'mod') {
      const op = next();
      const y = unary();
      if (op === '*') x = x * y;
      else if (op === 'mod') x = y === 0 ? 0 : x % y;
      else x = y === 0 ? 0 : x / y;
    }
    return x;
  }
  function add(): number {
    let x = mul();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const y = mul();
      x = op === '+' ? x + y : x - y;
    }
    return x;
  }
  function cmp(): number {
    const x = add();
    const op = peek();
    if (['>', '<', '>=', '<=', '=', '=='].includes(op)) {
      next();
      const y = add();
      if (op === '>') return x > y ? 1 : 0;
      if (op === '<') return x < y ? 1 : 0;
      if (op === '>=') return x >= y ? 1 : 0;
      if (op === '<=') return x <= y ? 1 : 0;
      return x === y ? 1 : 0;
    }
    return x;
  }
  const out = cmp();
  if (p !== toks.length) throw new Error(`Invalid formula: ${text}`); // catalog formula error, developer-facing
  if (!Number.isFinite(out)) throw new Error(`Invalid result: ${text}`); // catalog formula error, developer-facing
  return out;
}

/** Clamp a requested rating to the item's range (null when the item has no rating). */
export function clampRating(item: Loose, rating: unknown): number | null {
  if (!item?.rating) return null;
  const { min = 1, max = min } = item.rating;
  const r = Math.round(Number(rating));
  if (!Number.isFinite(r)) return min;
  return Math.max(min, Math.min(max, r));
}

/** Grades allowed for a cyberware/bioware catalog item ([] = grade does not apply). */
export function allowedGrades(item: Loose): string[] {
  if (Array.isArray(item?.grades)) return item.grades;
  return GRADE_IDS;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 10000) / 10000;

/**
 * Full price sheet of one unit of a catalog item.
 * opts: { rating, grade, markup (percent), price (for Variable-cost items: wanted price, clamped to the range), vars (extra formula variables) }
 * → { rating, grade, base, unitCost, availValue, legality, avail: '8R', essence }
 */
export function quote(item: Loose, opts: QuoteOptions = {}): Quote {
  const rating = clampRating(item, opts.rating);
  // opts.vars: extra formula variables of the target (vehicle Body/Speed…, WeaponCost, ArmorCost, VehicleCost).
  const vars = { ...(opts.vars || {}), Rating: rating ?? 1, MinRating: item?.rating?.min ?? 1 };
  const grades = allowedGrades(item);
  const isWare = item?.essence !== undefined || Array.isArray(item?.grades);
  let grade: WareGrade | null = null;
  if (isWare) grade = (grades.includes(opts.grade as string) ? (opts.grade as string) : grades.includes('standard') ? 'standard' : grades[0] || null) as WareGrade | null;
  const g = (grade !== null && GRADES[grade]) || GRADES.standard;

  let base: number;
  if (item.costRange) {
    const [lo, hi] = item.costRange;
    const want = Number(opts.price);
    base = Number.isFinite(want) && opts.price !== undefined && opts.price !== null && opts.price !== '' ? Math.max(lo, Math.min(hi, want)) : lo;
  } else if (item.costFormula) base = evalFormula(item.costFormula, vars);
  else base = Number(item.cost) || 0;
  const markup = Number(opts.markup) || 0;
  const unitCost = Math.max(0, Math.round(base * g.cost * (1 + markup / 100)));

  let availValue = item.availFormula ? evalFormula(item.availFormula, vars) : Number(item.availValue) || 0;
  availValue = Math.max(0, Math.round(availValue + (grade ? g.avail : 0)));
  const legality: Legality = item.legalities?.[(rating ?? 1) - 1] ?? item.legality ?? '';

  let essence: number | undefined;
  if (item.essence !== undefined) {
    const e = typeof item.essence === 'number' ? item.essence : evalFormula(item.essence, vars);
    essence = round4(Math.max(0, e) * g.ess);
  }
  return { rating, grade, base: round2(base), unitCost, availValue, legality, avail: `${availValue}${legality}`, essence };
}

/** "8R" → { value: 8, legality: 'R' } */
export function parseAvailString(avail: unknown): { value: number; legality: string } {
  const m = String(avail ?? '').match(/(\d+)\s*([RF])?/i);
  return { value: m ? Number(m[1]) : 0, legality: m && m[2] ? m[2].toUpperCase() : '' };
}

/** English name of a catalog item: the one stored on the actor (shared/names.ts). The client shows items with itemName() of lib/i18n.ts. */
export function itemName(item: { nameFr?: string; name?: string } | null | undefined): string {
  return item?.name || item?.nameFr || '?';
}

/** Lowercase, accent-free text for searching. */
export function fold(s: unknown): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

export const LEGALITY_LABEL: Record<string, string> = { '': tk('Legal'), R: tk('Restricted'), F: tk('Forbidden') };

/** Magic/Resonance points lost when Essence drops from `before` to `after` (SR5: 1 per started point lost). */
export function magicLoss(before: number, after: number): number {
  const lost = (e: number): number => Math.ceil(Math.max(0, 6 - e) - 1e-9);
  return Math.max(0, lost(after) - lost(before));
}

// ---------------------------------------------------------------------------
// Upgrades: weapon accessories (mounts), armor modifications (capacity), vehicle modifications (slots).
// Fit checks return { problem: null } when OK, else a message: UI key string (static) or { key, params } (dynamic).
// Target items keep the schema of ARCHITECTURE.md « Upgrades »: weapon.mounts/accessories, armor.capacity/mods, vehicle.mods.
// ---------------------------------------------------------------------------
const n0 = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};
/** Standard SR5 mount points, used for ranged weapons that predate weapon.mounts and have no catalog entry. */
export const STANDARD_MOUNTS: string[] = ['Top', 'Under', 'Barrel', 'Stock', 'Side'];
export const MOUNT_LABELS: Record<string, string> = { Top: tk('Top'), Under: tk('Under'), Barrel: tk('Barrel'), Stock: tk('inventory::Stock'), Side: tk('Side'), Internal: tk('Internal'), '': tk('No mount') };

/**
 * Mount points of a weapon: its own list, else its catalog item's (none when the catalog lists no <accessorymounts>:
 * bows, holdouts, crossbows…), else standard ones for ranged weapons without a catalog entry.
 */
export function weaponMounts(weapon: Loose, catItem: Loose): string[] {
  let base: string[];
  if (Array.isArray(weapon?.mounts)) base = weapon.mounts;
  else if (catItem) base = Array.isArray(catItem.stats?.mounts) ? catItem.stats.mounts : [];
  else base = weapon?.kind === 'melee' ? [] : STANDARD_MOUNTS;
  // Accessories like a slide mount add mount points (catalog stats.extraMount, copied on the accessory as extraMount).
  const extra: string[] = (weapon?.accessories || []).flatMap((a: Loose) => (Array.isArray(a?.extraMount) ? a.extraMount : []));
  return [...new Set([...base, ...extra])];
}

/** Mount points already taken by installed accessories (included ones sit on « Internal »). */
export function usedMounts(weapon: Loose): string[] {
  return (weapon?.accessories || []).filter((a: Loose) => a && a.mount && a.mount !== 'Internal' && !a.included).map((a: Loose) => a.mount);
}

/** Free mount points of the weapon accepted by this accessory (catalog item). [''] = needs no mount. */
export function freeMounts(weapon: Loose, weaponCat: Loose, accItem: Loose): string[] {
  const wants: string[] = Array.isArray(accItem?.stats?.mount) ? accItem.stats.mount : [];
  if (!wants.length) return [''];
  const have = weaponMounts(weapon, weaponCat);
  const used = usedMounts(weapon);
  return wants.filter((m) => have.includes(m) && !used.includes(m));
}

const lowerList = (l: unknown): string[] => (Array.isArray(l) ? l.map((x) => String(x).toLowerCase()) : []);
/** Does a catalog requirement (build-catalog detailsOf: names / namesContains / categories / categoriesContains / types) list anything? */
const hasDetails = (det: Loose): boolean => !!det && ['names', 'namesContains', 'categories', 'categoriesContains', 'types'].some((k) => Array.isArray(det[k]) && det[k].length);
/** Any listed value matches (exact, or substring for the *Contains lists). names / cat / type: the item's lower-cased values. */
function detailsMatch(det: Loose, names: string[], cat: string, type: string): boolean {
  if (!hasDetails(det)) return false;
  const eqNames = lowerList(det.names);
  const inNames = lowerList(det.namesContains);
  const eqCats = lowerList(det.categories);
  const inCats = lowerList(det.categoriesContains);
  const types = lowerList(det.types);
  return (
    names.some((x) => eqNames.includes(x) || inNames.some((p) => x.includes(p))) ||
    (!!cat && (eqCats.includes(cat) || inCats.some((p) => cat.includes(p)))) ||
    (!!type && types.includes(type))
  );
}
function matchDetails(det: Loose, weapon: Loose, weaponCat: Loose): boolean {
  const wNames = [weapon?.name, weaponCat?.name, weaponCat?.nameFr].filter(Boolean).map((x) => String(x).toLowerCase());
  const wCat = String(weaponCat?.category || weapon?.category || '').toLowerCase();
  const wType = weapon?.kind === 'melee' || weaponCat?.stats?.type === 'melee' ? 'melee' : 'ranged';
  return detailsMatch(det, wNames, wCat, wType);
}

/**
 * Can this accessory (catalog item) go on this weapon? opts: { mount } (wanted mount point).
 * → { mount, problem } — mount = the mount point it will use ('' = none), problem = null or a message.
 */
export function accessoryFit(weapon: Loose, weaponCat: Loose, accItem: Loose, opts: { mount?: string | null } = {}): { mount: string | null; problem: FitProblem | null } {
  const st = accItem?.stats || {};
  const params = { item: biName(accItem) || '?', weapon: biName(weapon) || '?' };
  if (hasDetails(st.requires) && !matchDetails(st.requires, weapon, weaponCat)) return { mount: null, problem: { key: tk('{item} does not fit on {weapon}'), params } };
  if (hasDetails(st.forbids) && matchDetails(st.forbids, weapon, weaponCat)) return { mount: null, problem: { key: tk('{item} does not fit on {weapon}'), params } };
  if ((weapon?.accessories || []).some((a: Loose) => a.catalogId && a.catalogId === accItem?.id)) return { mount: null, problem: { key: tk('{item} is already installed on {weapon}'), params } };
  const free = freeMounts(weapon, weaponCat, accItem);
  if (!free.length) return { mount: null, problem: { key: tk('No free mount ({mounts}) on {weapon}'), params: { mounts: (st.mount || []).join(' / '), weapon: params.weapon } } };
  const mount = opts.mount !== undefined && opts.mount !== null && free.includes(opts.mount) ? opts.mount : free[0];
  return { mount, problem: null };
}

/**
 * Mount points an installed accessory can be moved to (players move them after purchase): the mounts its catalog entry
 * accepts (standard ones for a hand-made accessory without catalog entry) that the weapon has and no other accessory
 * uses, minus its current one. Built-in parts, accessories that need no mount and « Internal » ones never move.
 * A switched-off accessory (equipped: false) stays on its mount: it still takes it.
 */
export function accessoryMoves(weapon: Loose, weaponCat: Loose, acc: Loose, accCat: Loose): string[] {
  if (!acc || acc.included || !acc.mount || acc.mount === 'Internal') return [];
  const wants: string[] = Array.isArray(accCat?.stats?.mount) ? accCat.stats.mount : STANDARD_MOUNTS;
  const others = { ...weapon, accessories: (weapon?.accessories || []).filter((a: Loose) => a && a !== acc && a.id !== acc.id) };
  const have = weaponMounts(others, weaponCat);
  const used = usedMounts(others);
  return wants.filter((m) => m && m !== 'Internal' && m !== acc.mount && have.includes(m) && !used.includes(m));
}

/** Can this installed accessory move to `mount`? → null when OK, else a message. */
export function accessoryMoveProblem(weapon: Loose, weaponCat: Loose, acc: Loose, accCat: Loose, mount: string): FitProblem | null {
  const params = { item: biName(acc) || '?', weapon: biName(weapon) || '?' };
  if (acc?.included) return { key: tk('Built-in part of {weapon}: it cannot be moved'), params };
  if (mount === acc?.mount) return null;
  if (!accessoryMoves(weapon, weaponCat, acc, accCat).includes(mount)) return { key: tk('{item} cannot go on that mount of {weapon}'), params };
  return null;
}

/**
 * Slot board of a weapon (shop « Customize », sheet): one row per mount point among STANDARD_MOUNTS + Internal.
 * state: 'used' (an accessory sits there), 'free', 'none' (the weapon has no such mount). Internal lists the built-in
 * parts and internal accessories (never limited). `items` = the accessories on that mount (several only on Internal).
 */
export function weaponSlots(weapon: Loose, weaponCat: Loose): { mount: string; state: 'used' | 'free' | 'none'; items: Loose[] }[] {
  const have = weaponMounts(weapon, weaponCat);
  const accs: Loose[] = (weapon?.accessories || []).filter((a: Loose) => a && typeof a === 'object');
  const rows = STANDARD_MOUNTS.map((mount) => {
    const items = accs.filter((a) => !a.included && a.mount === mount);
    return { mount, state: (items.length ? 'used' : have.includes(mount) ? 'free' : 'none') as 'used' | 'free' | 'none', items };
  });
  const internal = accs.filter((a) => a.included || a.mount === 'Internal');
  rows.push({ mount: 'Internal', state: internal.length ? 'used' : 'free', items: internal });
  const loose = accs.filter((a) => !a.included && !a.mount);
  if (loose.length) rows.push({ mount: '', state: 'used', items: loose });
  return rows;
}

/** Accessory effects stored on weapon.accessories[].effects (sheet: weaponMods()). */
export function accessoryEffects(accItem: Loose): { accuracy?: number; rc?: number; rcGroup?: number; smartgun?: boolean } {
  const st = accItem?.stats || {};
  const e: { accuracy?: number; rc?: number; rcGroup?: number; smartgun?: boolean } = {};
  if (st.accuracy) e.accuracy = n0(st.accuracy);
  if (st.rc) e.rc = n0(st.rc);
  if (st.rcGroup) e.rcGroup = n0(st.rcGroup);
  if (st.smartgun) e.smartgun = true;
  return e;
}

const LEGALITY_RANK: Record<string, number> = { '': 0, R: 1, F: 2 };
/**
 * Availability of an upgrade on its target: catalog items flagged `availRelative` (Chummer « +2R »: Smartgun System,
 * Internal; YNT Softweave…) add the target's availability (targetQuote = quote() of the target's catalog item, or null)
 * and keep the stricter legality. Returns a new quote-like object.
 */
export function upgradeAvail<Q extends { availValue: number; legality: string; avail: string }>(
  q: Q,
  item: Loose,
  targetQuote: { availValue: number; legality: string } | null | undefined
): Q {
  if (!item?.availRelative || !targetQuote) return q;
  const availValue = Math.max(0, Math.round(n0(q.availValue) + n0(targetQuote.availValue)));
  const a = q.legality || '';
  const b = targetQuote.legality || '';
  const legality = (LEGALITY_RANK[b] || 0) > (LEGALITY_RANK[a] || 0) ? b : a;
  return { ...q, availValue, legality, avail: `${availValue}${legality}` };
}

/** Armor capacity: armor.capacity, else the catalog's, else the armor rating (SR5 p.436: capacity = armor rating). */
export function armorCapacity(armor: Loose, armorCat: Loose): number {
  if (armor?.capacity !== undefined && armor.capacity !== null && armor.capacity !== '') return n0(armor.capacity);
  if (armorCat?.stats?.capacity !== undefined) return n0(armorCat.stats.capacity);
  return n0(armor?.rating);
}
/** Capacity used by installed mods (negative capacity, e.g. YNT Softweave, adds space). */
export function armorCapacityUsed(armor: Loose): number {
  return Math.round((armor?.mods || []).reduce((s: number, m: Loose) => s + (m && m.equipped !== false ? n0(m.capacity) : 0), 0) * 100) / 100;
}
/** Capacity an armor mod (catalog item) takes at this rating on an armor of this capacity. */
export function armorModCapacity(modItem: Loose, rating: number | null | undefined, capacity: number): number {
  const c = modItem?.stats?.capacity ?? 0;
  if (typeof c === 'number') return c;
  try {
    return Math.round(evalFormula(c, { Rating: rating ?? 1, Capacity: capacity }) * 100) / 100;
  } catch {
    return 0;
  }
}
export function armorModFit(armor: Loose, armorCat: Loose, modItem: Loose, rating: number | null | undefined): { need: number; used: number; cap: number; problem: FitProblem | null } {
  const cap = armorCapacity(armor, armorCat);
  const need = armorModCapacity(modItem, rating, cap);
  const used = armorCapacityUsed(armor);
  const params = { item: biName(modItem) || '?', armor: biName(armor) || '?' };
  if ((armor?.mods || []).some((m: Loose) => m.catalogId && m.catalogId === modItem?.id)) return { need, used, cap, problem: { key: tk('{item} is already installed on {armor}'), params } };
  if (need > 0 && used + need > cap) {
    return { need, used, cap, problem: { key: tk('Not enough capacity on {armor}: {need} needed, {free} free'), params: { armor: params.armor, need, free: Math.max(0, Math.round((cap - used) * 100) / 100) } } };
  }
  return { need, used, cap, problem: null };
}

/** First number of a vehicle stat ('5/3' → 5). */
const statNum = (v: unknown): number => n0(String(v ?? '').split('/')[0]);
export type VehicleVars = Record<'Body' | 'Speed' | 'Handling' | 'Acceleration' | 'Pilot' | 'Sensor' | 'Seats' | 'Armor' | 'ArmorNow' | 'VehicleCost', number>;

/** Formula variables of a vehicle for mod prices/slots (R5): its own stats, without the mods. ArmorNow: with the mods. */
export function vehicleVars(vehicle: Loose, vehicleCat: Loose, vehicleCost?: unknown): VehicleVars {
  const st = vehicleCat?.stats || {};
  const pick = (k: string): number => (vehicle?.[k] !== undefined && vehicle[k] !== null && vehicle[k] !== '' ? statNum(vehicle[k]) : statNum(st[k]));
  return {
    Body: pick('body'), Speed: pick('speed'), Handling: pick('handling'), Acceleration: pick('accel'), Pilot: pick('pilot'),
    Sensor: pick('sensor'), Seats: pick('seats'), Armor: pick('armor'), VehicleCost: n0(vehicleCost),
    ArmorNow: pick('armor') + (vehicle?.mods || []).reduce((s: number, m: Loose) => s + n0(m?.effects?.armor), 0),
  };
}
/** R5 modification categories with their own slot pool on (non-drone) vehicles. */
export const VEHICLE_SLOT_CATEGORIES: string[] = ['Powertrain', 'Protection', 'Weapons', 'Body', 'Electromagnetic', 'Cosmetic'];
/** One slot pool for every mod: drones, and vehicles without a catalog entry (their type is unknown). */
export function singleSlotPool(vehicle: Loose, vehicleCat: Loose): boolean {
  return !vehicleCat || !!vehicleCat.stats?.drone || /^Drones/i.test(vehicleCat.category || '');
}
/**
 * Slot pool a mod category uses on this vehicle: 'all' (drones: single « Mod Slots » pool), a VEHICLE_SLOT_CATEGORIES
 * entry, or null (« All », « Model-Specific », drone-attribute categories: no category pool on a vehicle).
 */
export function vehicleSlotPool(vehicle: Loose, vehicleCat: Loose, category: string | null | undefined): string | null {
  if (singleSlotPool(vehicle, vehicleCat)) return 'all';
  return VEHICLE_SLOT_CATEGORIES.includes(category as string) ? (category as string) : null;
}
/**
 * Modification slots of a vehicle (R5). Drones: their Mod Points = Body, or the number the model gives instead (R5 p. 122:
 * Roto-Drone, Body 4: 7; the drones sold already modified: 0). Other vehicles: one pool per category = Body +
 * <xxxmodslots> of the model (catalog stats.slotBonus[pool]). vehicle.slots overrides.
 */
export function vehicleSlots(vehicle: Loose, vehicleCat: Loose, pool?: string | null): number {
  if (vehicle?.slots !== undefined && vehicle.slots !== null && vehicle.slots !== '') return n0(vehicle.slots);
  const body = vehicleVars(vehicle, vehicleCat).Body;
  if (singleSlotPool(vehicle, vehicleCat)) return Math.max(0, n0(vehicleCat?.stats?.modSlots ?? body));
  return Math.max(0, body + n0(vehicleCat?.stats?.slotBonus?.[pool as string]));
}
/** The drone downgrades (R5 p. 123): however many there are, they give back one Mod Point in all. */
const DOWNGRADES = new Set([
  'f56c3103-e5e7-4b7c-8cdf-7d74d7196f35', '16aed61a-a163-4927-9b5d-7949c763abe3', '57a3c9c6-76ec-4f65-9747-001ca3f7515b', 'e6de30bf-310e-4a3d-b44a-9d98f4618964', '616bad95-cc17-47b2-b85b-14fdd0bcb27f', 'df14f2ec-c85c-4b5f-9765-98bbc7c8b7d5',
]);
/** Slots used by installed (non built-in) mods of one pool ('all' / undefined = every mod). */
export function vehicleSlotsUsed(vehicle: Loose, pool?: string | null): number {
  const on = (vehicle?.mods || []).filter((m: Loose) => m && !m.included && (!pool || pool === 'all' || m.category === pool));
  const down = on.filter((m: Loose) => DOWNGRADES.has(m.catalogId));
  return on.reduce((s: number, m: Loose) => s + (down.includes(m) ? 0 : n0(m.slots)), 0) - (down.length ? 1 : 0);
}
/** Slots a vehicle mod (catalog item) takes at this rating on this vehicle (vars = vehicleVars()). */
export function vehicleModSlots(modItem: Loose, rating: number | null | undefined, vars?: FormulaVars | null): number {
  const s = modItem?.stats?.slots ?? 0;
  if (typeof s === 'number') return s;
  try {
    return Math.round(evalFormula(s, { ...(vars || {}), Rating: rating ?? 1 }));
  } catch {
    return 0;
  }
}
/** Formula variable of a stat (`twice`). */
const STAT_VARS: Record<string, string> = { handling: 'Handling', speed: 'Speed', accel: 'Acceleration', armor: 'Armor', sensor: 'Sensor', body: 'Body' };
/** Max rating of a vehicle mod on this vehicle (stats.ratingVar: Body / Seats / ArmorNow; stats.twice: 2 × that stat), or the catalog max. */
export function vehicleModMaxRating(modItem: Loose, vars?: FormulaVars | null): number | null {
  const v = modItem?.stats?.ratingVar;
  if (v === 'Body' || v === 'Seats' || v === 'ArmorNow') return Math.max(1, n0(vars?.[v]));
  // A drone's attribute: at most twice its starting value, a 0 counting as 0.5 (R5 p. 123).
  const twice = STAT_VARS[modItem?.stats?.twice];
  if (twice) return Math.min(modItem?.rating?.max ?? 99, Math.max(1, 2 * n0(vars?.[twice])));
  return modItem?.rating?.max ?? null;
}
/** vehicleModFit(): mounts = weapon mounts of the rule « Body ÷ 3 »; mountId = the mount a manual operation or an ammo bin goes on. */
export interface VehicleFit {
  need: number;
  used: number;
  cap: number | null;
  pool: string | null;
  problem: FitProblem | null;
  mounts?: { need: number; used: number; cap: number };
  mountId?: string;
}
/** Mounts a manual operation can go on: core ones, not hand-fired yet, not a model's special mount. */
export const manualChoices = (vehicle: Loose): Loose[] => vehicleMounts(vehicle).filter((m) => MOUNTS[m.mount!.size].family === 'core' && !m.mount!.manual && !m.mount!.only);
/** Mounts an ammo bin can feed. */
export const binChoices = (vehicle: Loose): Loose[] => vehicleMounts(vehicle).filter((m) => !m.mount!.only && (m.mount!.bins || 0) < MAX_BINS);

/**
 * Put a mount, a manual operation or an ammo bin (catalog item, checked by vehicleModFit) on a vehicle → true when it was
 * one of them. The last two are part of their mount: their price adds to the mount's (resale), and they come off together.
 * code: the options of a new mount (shared/mounts.ts mountCode); place: its place on the 3D model.
 */
export function installMount(vehicle: Loose, modItem: Loose, fit: VehicleFit, { id, cost, paid, code, place }: { id: string; cost?: number; paid?: number; code?: string | null; place?: string }): boolean {
  const st = modItem?.stats || {};
  if (st.mount) {
    vehicle.mods.push({ ...newMount(id, mountFrom(st.mount.size, code)), ...(cost !== undefined ? { cost } : {}), ...(paid !== undefined ? { paid } : {}), ...(place ? { place } : {}) });
    return true;
  }
  if (!st.manualMount && !st.ammoBin) return false;
  const m = vehicle.mods.find((x: Loose) => x.id === fit.mountId);
  if (!m) return true;
  if (st.ammoBin) {
    m.mount = { ...m.mount, bins: (m.mount.bins || 0) + 1 };
    m.slots = n0(m.slots) + AMMO_BIN.slots;
  } else m.mount = { ...m.mount, manual: true };
  if (cost !== undefined && !m.included) m.cost = n0(m.cost) + cost;
  if (paid !== undefined && m.paid !== undefined && m.paid !== null) m.paid = n0(m.paid) + paid;
  return true;
}
/** The mounts have an availability of their own; « +1 » of the manual operation adds to it (null: another mod). */
export function mountQuote(vehicle: Loose, modItem: Loose, fit: VehicleFit): { availValue: number; legality: string } | null {
  if (!modItem?.stats?.manualMount) return null;
  const size = (vehicle?.mods || []).find((x: Loose) => x.id === fit.mountId)?.mount?.size as MountSize | undefined;
  const def = MOUNTS[size || 'standard'];
  return { availValue: def.avail, legality: def.legality };
}
/** Price and availability of a mount with its options (code: mountCode()); any other mod keeps its quote. */
export function optionsQuote<Q extends { base?: number; unitCost: number; availValue: number; legality: string; avail: string }>(q: Q, modItem: Loose, code: string | null | undefined, markup: unknown = 0): Q {
  if (!modItem?.stats?.mount) return q;
  const x = mountTotals(mountFrom(modItem.stats.mount.size, code));
  return { ...q, base: x.cost, unitCost: Math.max(0, Math.round(x.cost * (1 + n0(markup) / 100))), availValue: x.avail, legality: x.legality, avail: `${x.avail}${x.legality}` };
}

/**
 * Can this vehicle mod (catalog item) go on this vehicle? → { need, used, cap, pool, problem }: cap / used of the mod's
 * slot pool (vehicleSlotPool); a mod without a pool (null: « All », « Model-Specific »… on a vehicle) is not limited.
 * mount: the options of a new mount (mountCode), or the id of the mount a manual operation / an ammo bin goes on.
 * r5: does the table use Rigger 5.0? The core mounts then only count in slots, else only by « Body ÷ 3 » (SR5 p. 461);
 * left out (character creation): both.
 * free: slots a mount does not count (changePart: those of a mount the vehicle was sold with).
 */
export function vehicleModFit(
  vehicle: Loose,
  vehicleCat: Loose,
  modItem: Loose,
  rating: number | null | undefined,
  vars?: FormulaVars | null,
  { mount, r5, free: spared = 0 }: { mount?: string | null; r5?: boolean; free?: number } = {}
): VehicleFit {
  const pool = vehicleSlotPool(vehicle, vehicleCat, modItem?.category);
  const cap = pool ? vehicleSlots(vehicle, vehicleCat, pool) : null;
  const used = pool ? vehicleSlotsUsed(vehicle, pool) : 0;
  const st = modItem?.stats || {};
  const planned = st.mount ? mountFrom(st.mount.size as MountSize, mount) : null;
  const need = planned ? Math.max(0, mountTotals(planned).slots - spared) : vehicleModSlots(modItem, rating, vars);
  const params = { item: biName(modItem) || '?', vehicle: biName(vehicle) || '?' };
  const vNames = [vehicle?.name, vehicleCat?.name, vehicleCat?.nameFr].filter(Boolean).map((x) => String(x).toLowerCase());
  const vCat = String(vehicleCat?.category || '').toLowerCase();
  if ((hasDetails(st.requires) && !detailsMatch(st.requires, vNames, vCat, '')) || (hasDetails(st.forbids) && detailsMatch(st.forbids, vNames, vCat, ''))) {
    return { need, used, cap, pool, problem: { key: tk('{item} does not fit on {vehicle}'), params } };
  }
  const fail = (key: string, more: FitProblem['params'] = {}): VehicleFit => ({ need, used, cap, pool, problem: { key, params: { ...params, ...more } } });
  const isDrone = vehicleCat ? singleSlotPool(vehicle, vehicleCat) : !!vehicle?.drone;
  const v = vars || vehicleVars(vehicle, vehicleCat);
  if (st.maxBody !== undefined && n0(v.Body) > st.maxBody) return fail(tk('{item} is only for vehicles of Body {max} or less'), { max: st.maxBody });
  if (st.needsSeats && n0(v.Seats) < 1) return fail(tk('{vehicle} has no seats'));
  const against = (st.excludes || []) as string[];
  const clash = against.length ? (vehicle?.mods || []).find((m: Loose) => against.includes(m?.catalogId)) : null;
  if (clash) return fail(tk('{item} cannot be combined with {other}'), { other: biName(clash) || '?' });
  // An ammo bin feeds one mount (R5 p. 159).
  if (st.ammoBin) {
    if (isDrone) return fail(tk('Ammo bins are for vehicles: a drone has the ammo options of its mount ({vehicle})'));
    const pick = binChoices(vehicle).find((m) => m.id === mount) || binChoices(vehicle)[0];
    if (!pick) return fail(tk('{vehicle} has no weapon mount'));
    if (pool && used + need > (cap as number)) return fail(tk('Not enough slots on {vehicle}: {need} needed, {free} free'), { need, free: Math.max(0, (cap as number) - used) });
    return { need, used, cap, pool, problem: null, mountId: pick.id };
  }
  // Manual operation (SR5 p. 461): an option of one mount, on vehicles only.
  if (st.manualMount) {
    const free = manualChoices(vehicle);
    const pick = free.find((m) => m.id === mount) || free[0];
    if (isDrone) return fail(tk('Manual operation is for vehicles, not drones ({vehicle})'));
    if (!pick) return fail(vehicleMounts(vehicle).length ? tk('Every weapon mount of {vehicle} already has manual operation') : tk('{vehicle} has no weapon mount'));
    return { need, used, cap, pool, problem: null, mountId: pick.id };
  }
  if (planned) {
    const def = MOUNTS[planned.size];
    const full = pool && need > 0 && used + need > (cap as number);
    const noSlots = full ? { key: tk('Not enough slots on {vehicle}: {need} needed, {free} free'), params: { vehicle: params.vehicle, need, free: Math.max(0, (cap as number) - used) } } : null;
    if (def.family === 'drone' && !isDrone) return fail(tk('{item} is for drones, not {vehicle}'));
    if (def.family === 'r5' && isDrone) return fail(tk('{item} is for vehicles: drones have mounts of their own ({vehicle})'));
    if (planned.manual && isDrone) return fail(tk('Manual operation is for vehicles, not drones ({vehicle})'));
    if (def.family !== 'core' || r5) return { need, used, cap, pool, problem: noSlots };
    // Core weapon mounts: as many as wanted up to Body / 3, a heavy one counting as two.
    const units = def.units;
    const max = mountLimit(vehicle, vehicleCat);
    const taken = mountsUsed(vehicle);
    if (taken + units > max) {
      return { need, used, cap, pool, mounts: { need: units, used: taken, cap: max }, problem: { key: tk('No room for {item} on {vehicle}: {used} of {max} weapon mounts used (Body ÷ 3, a heavy one counts as two)'), params: { ...params, used: taken, max } } };
    }
    return { need, used, cap, pool, mounts: { need: units, used: taken, cap: max }, problem: r5 === undefined ? noSlots : null };
  }
  if (!st.multiple && (vehicle?.mods || []).some((m: Loose) => m.catalogId && m.catalogId === modItem?.id)) return { need, used, cap, pool, problem: { key: tk('{item} is already installed on {vehicle}'), params } };
  if (pool && need > 0 && used + need > (cap as number)) {
    return { need, used, cap, pool, problem: { key: tk('Not enough slots on {vehicle}: {need} needed, {free} free'), params: { vehicle: params.vehicle, need, free: Math.max(0, (cap as number) - used) } } };
  }
  return { need, used, cap, pool, problem: null };
}
type PartQuote = { base?: number; unitCost: number; availValue: number; legality: string; avail: string };
/** changePart(): the fit of the new version (need: slots more than now, may be negative) and what it becomes. */
export interface PartChange<Q> extends VehicleFit {
  q: Q;
  /** The part once changed; null when it cannot be. */
  next: VehicleMod | null;
  /** List price of the new version minus that of the old one. */
  delta: number;
  maxRating: number | null;
}
/** changePart() was asked for what is already there. */
export const NO_CHANGE = tk('Nothing changes on {item}');
/**
 * Change a fitted part in place: another rating, or another size / other options for a weapon mount (modItem: the size it
 * becomes, code: mountCode()). The price is the difference between both versions, as in Chummer5a (« Edit Weapon Mount »),
 * and nothing is given back when the new one is cheaper. Nothing is modified: putChange() does it.
 * quoteOf: prices modItem; weapon: what is on the mount, armed: another one will take its place.
 */
export function changePart<Q extends PartQuote>(
  vehicle: Loose,
  vehicleCat: Loose,
  modItem: Loose,
  id: string,
  { rating, code, place, r5, markup = 0, value, weapon, armed, quoteOf }: {
    rating?: number | null; code?: string | null; place?: string; r5?: boolean; markup?: unknown; value: number | null; weapon?: Weapon | null; armed?: boolean;
    quoteOf: (o: { rating?: number | null; vars: FormulaVars }) => Q;
  }
): PartChange<Q> {
  const mods: Loose[] = vehicle?.mods || [];
  const old = mods.find((m) => m?.id === id);
  const rest = { ...vehicle, mods: mods.filter((m) => m !== old) };
  const vars = vehicleVars(rest, vehicleCat, value ?? 0);
  const maxRating = vehicleModMaxRating(modItem, vars);
  const params = { item: biName(old || modItem) || '?', vehicle: biName(vehicle) || '?' };
  const wanted = modItem?.rating ? Math.max(modItem.rating.min || 1, Math.min(Math.round(n0(rating)) || 1, maxRating ?? Infinity)) : null;
  const raw = quoteOf({ rating: wanted, vars });
  const no = (key: string, more: FitProblem['params'] = {}, fit?: VehicleFit): PartChange<Q> =>
    ({ need: 0, used: 0, cap: null, pool: null, ...fit, q: { ...raw, base: 0, unitCost: 0, availValue: 0, legality: '', avail: '0' }, next: null, delta: 0, maxRating, problem: { key, params: { ...params, ...more } } });
  if (!old) return no(tk('This part is no longer on {vehicle}'));
  const size = modItem?.stats?.mount?.size as MountSize | undefined;
  if (old.mount?.only || (old.included && !old.mount)) return no(tk('{item} came with {vehicle}: it cannot be changed'));
  if (!!size !== !!old.mount || (!size && (!modItem?.rating || (old.catalogId ? old.catalogId !== modItem.id : old.name !== modItem.name)))) return no(tk('{item} cannot be changed into that'));

  let q = raw, was: number, wasCost: number, next: Loose, spared = 0, bad: string | null = null;
  if (size) {
    const mount = mountFrom(size, code);
    // The bins of a core mount are parts added to it, not one of its options.
    if (MOUNTS[size].family === 'core' && MOUNTS[old.mount.size as MountSize].family === 'core' && old.mount.bins) mount.bins = old.mount.bins;
    if (size === old.mount.size && mountCode(mount) === mountCode(old.mount) && !armed && (!place || place === old.place)) return no(NO_CHANGE);
    const [a, b] = [mountTotals(old.mount), mountTotals(mount)];
    q = { ...raw, base: b.cost, unitCost: Math.max(0, Math.round(b.cost * (1 + n0(markup) / 100))), availValue: b.avail, legality: b.legality, avail: `${b.avail}${b.legality}` };
    was = a.cost;
    wasCost = Math.max(0, Math.round(a.cost * (1 + n0(markup) / 100)));
    bad = weapon && !armed ? mountMisfit({ mount }, weapon) : null;
    if (old.included) spared = Math.max(0, a.slots - n0(old.slots));
    next = { ...old, ...newMount(id, mount), ...(place ? { place } : {}) };
  } else {
    if (/VehicleCost/.test(modItem.costFormula || '') && value === null) return no(tk('Unknown price for {weapon}: cannot price {item}'), { weapon: params.vehicle });
    if (wanted === n0(old.rating)) return no(NO_CHANGE);
    const before = quoteOf({ rating: n0(old.rating) || modItem.rating.min, vars });
    was = n0(before.base);
    wasCost = before.unitCost;
    const { effects, effectsOff, sets, ...kept } = old;
    next = { ...kept, rating: wanted, ...vehicleModStats(modItem, wanted, vars) };
  }
  const fit = vehicleModFit(rest, vehicleCat, modItem, wanted, vars, { mount: code, r5, free: spared });
  if (bad && !fit.problem) fit.problem = { key: bad, params: { ...params, weapon: biName(weapon) || '?' } };
  const cost = Math.max(0, q.unitCost - wasCost);
  const delta = n0(q.base) - was;
  const out = { ...fit, need: fit.need - n0(old.slots), delta, maxRating };
  if (fit.problem) return { ...out, q: { ...q, unitCost: cost }, next: null };
  next.slots = fit.need;
  if (old.cost === undefined) delete next.cost;
  else next.cost = old.cost;
  // (Nothing to find on the market when parts only come off.)
  return { ...out, q: { ...q, base: Math.max(0, delta), unitCost: cost, ...(cost ? {} : { availValue: 0, legality: '', avail: '0' }) }, next: next as VehicleMod };
}
/** Carry out a changePart(): price is added to the part's value (resale), a cheaper version lowers it. */
export function putChange(vehicle: Loose, { next, delta }: Pick<PartChange<unknown>, 'next' | 'delta'>, price?: number): void {
  const i = (vehicle.mods || []).findIndex((m: Loose) => m?.id === next?.id);
  if (i < 0) return;
  const old = vehicle.mods[i];
  const value = (had: unknown): number => Math.max(0, n0(had) + (delta < 0 ? delta : n0(price)));
  const has = (v: unknown): boolean => v !== undefined && v !== null && v !== '';
  vehicle.mods[i] = { ...next, ...(!old.included && has(old.cost) ? { cost: value(old.cost) } : {}), ...(!old.included && has(old.paid) ? { paid: value(old.paid) } : {}) };
}

/**
 * What a vehicle mod does to the stats at a rating, stored on vehicle.mods[]: `effects` add ({ handling: 1 }), `effectsOff`
 * are those off road where they differ, `sets` replace the stat ({ sensor: 4 }). Empty ones are left out.
 */
export function vehicleModStats(modItem: Loose, rating: number | null | undefined, vars?: FormulaVars | null): Pick<VehicleMod, 'effects' | 'effectsOff' | 'sets'> {
  const read = (list: unknown, zero: boolean): Record<string, number> | null => {
    const out: Record<string, number> = {};
    for (const [k, f] of Object.entries(list || {})) {
      try {
        const v = Math.round(evalFormula(f, { ...(vars || {}), Rating: rating ?? 1 }));
        if (v || zero) out[k] = v;
      } catch {}
    }
    return Object.keys(out).length ? out : null;
  };
  const st = modItem?.stats || {};
  const effects = read(st.bonus, false);
  const effectsOff = read(st.bonusOff, true);
  const sets = read(st.sets, true);
  return { ...(effects ? { effects } : {}), ...(effectsOff ? { effectsOff } : {}), ...(sets ? { sets } : {}) };
}
/**
 * Mods fitted before `sets` and `effectsOff` existed hold everything in `effects`, as if it all added up on every ground
 * (a Sensor 4 upgrade gave Sensor + 4). Put right what their catalog item says → true when something changed.
 */
export function settleModStats(mod: Loose, modItem: Loose): boolean {
  const st = modItem?.stats;
  if (!mod?.effects || !st || (!st.sets && !st.bonusOff)) return false;
  let changed = false;
  for (const k of Object.keys(st.sets || {})) {
    if (mod.effects[k] === undefined || st.bonus?.[k] !== undefined) continue;
    mod.sets = { ...mod.sets, [k]: mod.effects[k] };
    delete mod.effects[k];
    changed = true;
  }
  if (st.bonusOff && !mod.effectsOff) {
    mod.effectsOff = vehicleModStats(modItem, mod.rating).effectsOff;
    changed = true;
  }
  if (!Object.keys(mod.effects).length) delete mod.effects;
  return changed;
}

/**
 * Target-dependent fields of an upgrade picked from a catalog for one owned item (sheet nested editor; the shop prices
 * with the same rules). parent = the weapon / armor / vehicle, parentCat = its catalog item (or null), parentValue = its
 * price (« Weapon Cost »…, or null when unknown). → { cost?, capacity?, slots? } (cost left out when it cannot be priced).
 */
export function upgradeFields(
  file: string,
  entry: Loose,
  parent: Loose,
  { rating, parentCat = null, parentValue = null }: { rating?: number | null; parentCat?: Loose; parentValue?: number | null } = {}
): { cost?: number; capacity?: number; slots?: number } {
  const out: { cost?: number; capacity?: number; slots?: number } = {};
  const price = (vars: FormulaVars) => {
    if (!entry?.costFormula) return;
    if (parentValue === null && /(Weapon|Armor|Vehicle)Cost/.test(entry.costFormula)) return;
    try {
      out.cost = quote(entry, { rating, vars }).unitCost;
    } catch {}
  };
  if (file === 'armormods') {
    const cap = armorCapacity(parent, parentCat);
    out.capacity = armorModCapacity(entry, rating, cap);
    price({ ArmorCost: parentValue ?? 0, Capacity: cap });
  } else if (file === 'vehiclemods') {
    const vars = vehicleVars(parent, parentCat, parentValue ?? 0);
    out.slots = vehicleModSlots(entry, rating, vars);
    price(vars);
  } else if (file === 'accessories') price({ WeaponCost: parentValue ?? 0 });
  else if (file === 'gearoptions') {
    // Gear options (glasses' Vision Enhancement « [Rating] »…): same capacity formulas as armor mods, no parent variable.
    out.capacity = armorModCapacity(entry, rating, 0);
    price({});
  }
  return out;
}

// ---------------------------------------------------------------------------
// Availability test (SR5 p. 418 « Black Market Goods »): Negotiation + Charisma [Social] opposed by dice equal to the Availability.
// Win: delivered in the Delivery Times table time (by price) ÷ net hits; tie: found, twice the table time; loss: retry after twice the
// table time. Glitch: unwanted attention (GM); critical glitch: no chance of acquiring the item. A contact can test instead (their
// Negotiation + Charisma, Connection added to their Social limit). shop.availTest: 'off' | 'helper' (optional, recorded on the order) |
// 'required' (players cannot buy without a success); items at or under shop.availFree need none.
// ---------------------------------------------------------------------------
export const AVAIL_TEST_MODES: string[] = ['off', 'helper', 'required'];
const NO_AVAIL_TEST_FILES = new Set(['lifestyles', 'lifestylequalities']);

/** Can this line be searched for at all? (fixer specials are already found; lifestyles have no Availability) */
export const availTestable = ({ file, special, availValue }: { file?: string; special?: unknown; availValue?: unknown }): boolean => !special && !NO_AVAIL_TEST_FILES.has(file as string) && Number(availValue) > 0;

/** Does a player need an availability test for this line under the shop settings? */
export function needsAvailTest(
  shop: { availTest?: string; availFree?: unknown } | null | undefined,
  line: { file?: string; special?: unknown; availValue?: unknown }
): boolean {
  if (!shop || shop.availTest === 'off' || !AVAIL_TEST_MODES.includes(shop.availTest as string)) return false;
  return availTestable(line) && Number(line.availValue) > Math.max(0, Number(shop.availFree) || 0);
}

/** SR5 p. 418: +1 die on the Availability Test per extra 25 % of the item's value offered, up to 12 dice (400 % of the value). */
export const MAX_OVERPAY_DICE = 12;
export const clampOverpay = (n: unknown): number => Math.max(0, Math.min(MAX_OVERPAY_DICE, Math.round(Number(n) || 0)));
/** Extra price per unit for `dice` bought dice (25 % of the unit price each). */
export const overpaySurcharge = (unitCost: unknown, dice: unknown): number => Math.round((Number(unitCost) || 0) * 0.25 * clampOverpay(dice));

/** Delivery Times table (SR5 p. 418), in hours: ≤ 100 ¥ 6 h, ≤ 1 000 ¥ 1 day, ≤ 10 000 ¥ 2 days, ≤ 100 000 ¥ 1 week, more: 1 month. */
export function availBaseHours(cost: unknown): number {
  const c = Number(cost) || 0;
  return c <= 100 ? 6 : c <= 1000 ? 24 : c <= 10000 ? 48 : c <= 100000 ? 168 : 720;
}

/**
 * Outcome of a test { hits, availHits, baseHours, glitch?, critGlitch? }: net hits, found, delivery time (base ÷ net; tie = base × 2),
 * retry time after a failure (base × 2). A critical glitch never finds the item.
 */
export interface AvailOutcome {
  net: number;
  found: boolean;
  tie: boolean;
  delayHours: number | null;
  retryHours: number | null;
  glitch: boolean;
  critGlitch: boolean;
}

export function availOutcome(test: { hits?: unknown; availHits?: unknown; baseHours?: unknown; glitch?: unknown; critGlitch?: unknown } | null | undefined): AvailOutcome {
  const net = (Number(test?.hits) || 0) - (Number(test?.availHits) || 0);
  const base = Number(test?.baseHours) || 0;
  const critGlitch = !!test?.critGlitch;
  const found = !critGlitch && net >= 0;
  const delayHours = !found ? null : net > 0 ? Math.round((base / net) * 100) / 100 : base * 2;
  return { net, found, tie: found && net === 0, delayHours, retryHours: found ? null : base * 2, glitch: !!test?.glitch, critGlitch };
}

/** A duration in hours as a translatable value { t, params } (render with t(v.t, v.params)). */
export function durationText(hours: unknown): DurationText {
  const h = Math.max(0, Number(hours) || 0);
  if (h === 168) return { t: tk('1 week') };
  if (h === 720) return { t: tk('1 month') };
  if (h < 1) return { t: tk('{n} min'), params: { n: Math.max(1, Math.round(h * 60)) } };
  if (h < 24) {
    let H = Math.floor(h);
    let M = Math.round((h - H) * 60);
    if (M === 60) (H += 1), (M = 0);
    return M ? { t: tk('{h} h {m}'), params: { h: H, m: String(M).padStart(2, '0') } } : { t: tk('{n} h'), params: { n: H } };
  }
  let D = Math.floor(h / 24);
  let H = Math.round(h - D * 24);
  if (H === 24) (D += 1), (H = 0);
  if (H) return { t: tk('{d} d {h} h'), params: { d: D, h: H } };
  return D === 1 ? { t: tk('{n} day'), params: { n: D } } : { t: tk('{n} days'), params: { n: D } };
}

/**
 * Successful availability tests matched to the lines that need one: same item and target, tested Availability ≥ the line's
 * (a higher rating / grade needs a new search), each test covers one line; the cheapest first (fewest bought dice). lines = [{ ref, targetId?, availValue, needsTest }],
 * tests = the actor's unused tests with their outcome ({ id, ref, targetId?, avail, net, ts }). → test (or null) per line.
 */
export function matchAvailTests<T extends { id: string; ref: string; targetId?: string | null; avail: number; found?: boolean; overpay?: number; ts: number }>(
  lines: { ref: string; targetId?: string | null; availValue: unknown; needsTest?: boolean }[],
  tests: T[] | null | undefined
): (T | null)[] {
  const used = new Set<string>();
  return lines.map((l) => {
    if (!l.needsTest) return null;
    const m = (tests || [])
      .filter((x) => x.found && !used.has(x.id) && x.ref === l.ref && (x.targetId || '') === (l.targetId || '') && Number(x.avail) >= Number(l.availValue))
      .sort((a, b) => (a.overpay || 0) - (b.overpay || 0) || a.avail - b.avail || b.ts - a.ts)[0];
    if (!m) return null;
    used.add(m.id);
    return m;
  });
}

// ---------------------------------------------------------------------------
// GM deals on a runner's cart (shop.discounts)
// ---------------------------------------------------------------------------
/** A cart deal as applyDiscounts reads it (ShopDiscount in shared/types.ts). */
export interface DiscountLike {
  id: string;
  scope: 'cart' | 'item';
  ref?: string;
  kind: 'percent' | 'amount';
  value: number;
  label?: string;
}

/**
 * Apply GM deals to cart lines (`total` = item price × quantity, overpay excluded). Item deals first, on the lines with
 * their `ref`, then cart deals on what is left; several deals stack one after the other (two 10 % deals = 19 %). A %
 * deal takes the rounded % of each line, a fixed one takes its nuyen from the lines in order, never below 0. A deal
 * whose item is not in the cart (or leaves nothing to take) is not applied: it stays for a later purchase.
 * Same function in the cart preview and in 'shop/buy'.
 */
export function applyDiscounts(lines: { ref: string; total: number }[], deals: DiscountLike[] | null | undefined) {
  const left = lines.map((l) => Math.max(0, Math.round(Number(l.total) || 0)));
  const lineOff = lines.map(() => 0);
  const applied: { id: string; label?: string; amount: number }[] = [];
  const list = deals || [];
  const ordered = [...list.filter((d) => d.scope === 'item'), ...list.filter((d) => d.scope === 'cart')];
  for (const d of ordered) {
    const idx = lines.map((l, i) => (d.scope === 'cart' || (d.ref && l.ref === d.ref) ? i : -1)).filter((i) => i >= 0);
    const value = Math.max(0, Number(d.value) || 0);
    let rest = d.kind === 'amount' ? Math.round(value) : 0;
    let amount = 0;
    for (const i of idx) {
      const take = d.kind === 'percent' ? Math.round((left[i] * Math.min(100, value)) / 100) : Math.min(left[i], rest);
      left[i] -= take;
      lineOff[i] += take;
      amount += take;
      if (d.kind === 'amount') rest -= take;
    }
    if (amount > 0) applied.push({ id: d.id, ...(d.label ? { label: d.label } : {}), amount });
  }
  return { lineOff, applied, off: applied.reduce((s, a) => s + a.amount, 0) };
}
