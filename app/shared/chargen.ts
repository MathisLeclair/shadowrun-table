// SR5 character creation — Priority system (core rulebook p.62-107).
// Pure ES module shared by the server (15-chargen.js: re-validation, actor creation) and the browser (wizard live feedback).
// No Node / DOM APIs. Catalog access and pricing are injected through `ctx` so this file stays free of client paths:
//   ctx = {
//     lookup(id) -> { item, file } | null       catalog entry by id (data/catalog/*.json)
//     rules: { quote, evalFormula, targetList, DEVICE_GEAR }   from client/modules/shop/rules.js (pure)
//     settings: { startingKarmaBonus }           state.chargen.settings
//   }
//
// Draft data (state.chargen.drafts[].data), normalized by normalizeDraft():
//   { v, concept: { name, alias, concept, gender, age, portrait, background, player, color },
//     priorities: { metatype, attributes, magic, skills, resources }   // 'A'..'E' or ''
//     metatype: 'Humain'|'Elfe'|'Nain'|'Ork'|'Troll',
//     attributes: { BOD..EDG, MAG, RES } points spent above the metatype minimum (EDG/MAG/RES: special points),
//     attrKarma: { ... } extra ratings bought with karma (after the points),
//     magic: { type, tradition, aspect, freeSkills: [skillId], freeGroup, mentor, ppKarma },
//     skills: [{ id, points, karma, spec, specKarma }], groups: [{ id, points, karma }],
//     knowledge: [{ id, name, type, points, karma, spec, native }],
//     qualities: [{ id, catalogId, name, level, choice, notes }],
//     spells: [{ id, catalogId, name }], powers: [{ id, catalogId, name, level, choice }], complexForms: [{ id, name }],
//     gear: [{ id, ref, file, name, qty, rating, grade }],
//     lifestyle: { catalogId, months }, rollStartingNuyen, karmaToNuyen,
//     contacts: [{ id, name, connection, loyalty, notes }], notes }
import { METATYPES, SKILLS, SKILL_BY_ID, SKILL_GROUPS, ATTR_LABELS, skillKey, isMagicSkill } from './sr5.ts';
import { spellInfo, powerInfo } from './advancement.ts';
import { bonusFromEffects } from './modifiers.ts';
import { softKind } from './skillsofts.ts';
import { hostProblem, wareCapacity, canHoldGear, holdsDevice, isDeviceGear, hasOwnCapacity, needsParent, implantOnlyGear, oncePerHost, addsToParentCapacity, addsToParentEssence, customizes, builtInSubsystems } from './implants.ts';
import { addFactoryMounts } from './mounts.ts';
import { storeEnglish } from './names.ts';
import { metavariantOf } from './metavariants.ts';
import type { MetavariantDef } from './metavariants.ts';
import type { AttrKeyish, MetatypeDef, SkillDef } from './sr5.ts';
import type {
  Accessory, Actor, AdeptPower, Armor, ArmorMod, ArmorModBonusKey, AttrKey, Augmentation, BiName, CatalogBonus, CatalogFile, CatalogItem,
  CatalogWeaponProfile, ChargenGearFile, ComplexForm, Contact, DraftData, Formula, Gear, I18nMessage, I18nParams, ItemBase, ItemBonus,
  KnowledgeSkill, KnowledgeType, Legality, Lifestyle, MagicType, MartialArt, MartialArtCatalogTechnique, MartialArtStats, MountPoint, PriorityColumn, PriorityLetter, Quality, Skill,
  Weapon, WareGrade, WareKind, Vehicle, VehicleMod
} from './types.ts';

// ---------------------------------------------------------------------------
// Types of the injected context and of the results
// ---------------------------------------------------------------------------
/** A priority letter that is set. */
export type Letter = Exclude<PriorityLetter, ''>;
export type MetatypeId = DraftData['metatype'];
export type Aspect = DraftData['magic']['aspect'];
/** Attributes with a metatype minimum / maximum (core + Edge). */
export type MetaAttrKey = keyof MetatypeDef['max'];
/** One gear row of a draft. */
export type DraftGearRow = DraftData['gear'][number];
/** Untrusted client payload (draft data): every field is validated by normalizeDraft(). */
type Loose = Record<string, any>;

/** ctx.lookup(id): catalog entry by id with its file. */
/** Styles Chummer reserves to adepts and mystic adepts (martialarts.xml <required>). */
const ADEPT_STYLES = new Set(['Way of Unified Mana (Hapsum-Do)']);
/** Martial art style bought at creation (compute() result). */
export interface MartialChoice {
  item: CatalogItem;
  name: string;
  techniques: MartialArtCatalogTechnique[];
  karma: number;
}
export type ChargenLookup = (id: string) => { item: CatalogItem; file: CatalogFile } | null;
/** Price sheet of one unit (client/modules/shop/rules.js quote()). */
export interface Quote {
  rating: number | null;
  grade: WareGrade | null;
  base: number;
  unitCost: number;
  availValue: number;
  legality: Legality;
  avail: string;
  essence?: number;
}
/** Fit check problem of the shop rules: UI key + params. */
export interface FitProblem {
  key: string;
  params: I18nParams;
}
/** Weapon / armor being fitted at creation (what the shop fit checks read). */
export interface UpgradeSim {
  name: string;
  category?: string;
  mounts?: MountPoint[];
  accessories?: Array<{ catalogId?: string; name?: string; mount: string | null; included?: boolean }>;
  rating?: number;
  capacity?: Formula;
  mods?: Array<{ catalogId?: string; capacity?: number; slots?: number; category?: string; id?: string; mount?: unknown; included?: boolean }>;
  /** Vehicles: id (factory mounts point at it). */
  id?: string;
}
/** vehicleModFit() result (client/modules/shop/rules.ts VehicleFit). */
export interface VehicleFitLike {
  need: number;
  used: number;
  cap: number | null;
  pool: string | null;
  problem: { key: string; params: Record<string, string | number | BiName> } | null;
  mountId?: string;
}
/** The pure shop rules (client/modules/shop/rules.js) this file uses; every one is optional. */
export interface ChargenRules {
  quote?: (item: CatalogItem, opts: { rating?: number | null; grade?: WareGrade | null; vars?: Record<string, number> }) => Quote;
  evalFormula?: (src: string, vars: Record<string, number>) => number;
  targetList?: (file: CatalogFile, item: CatalogItem) => string;
  armorCapacity?: (armor: UpgradeSim, armorCat: CatalogItem) => number;
  upgradeAvail?: (q: Quote, item: CatalogItem, targetQuote: Quote | null) => Quote;
  accessoryFit?: (weapon: UpgradeSim, weaponCat: CatalogItem, accItem: CatalogItem, opts: { mount?: string }) => { mount: string | null; problem: FitProblem | null };
  armorModFit?: (armor: UpgradeSim, armorCat: CatalogItem, modItem: CatalogItem, rating: number | null) => { need: number; problem: FitProblem | null };
  accessoryEffects?: (accItem: CatalogItem) => NonNullable<Accessory['effects']>;
  // Vehicle modifications (same rules as the shop: client/modules/shop/rules.ts).
  vehicleVars?: (vehicle: UpgradeSim, vehicleCat: CatalogItem, vehicleCost?: number) => Record<string, number>;
  vehicleModFit?: (vehicle: UpgradeSim, vehicleCat: CatalogItem, modItem: CatalogItem, rating: number | null | undefined, vars: Record<string, number>, opts?: { mount?: string | null }) => VehicleFitLike;
  vehicleModMaxRating?: (modItem: CatalogItem, vars: Record<string, number>) => number | null;
  vehicleModEffects?: (modItem: CatalogItem, rating: number | null | undefined, vars: Record<string, number>) => Record<string, number>;
  mountQuote?: (vehicle: UpgradeSim, modItem: CatalogItem, fit: VehicleFitLike) => { availValue: number; legality: string } | null;
  installMount?: (vehicle: UpgradeSim, modItem: CatalogItem, fit: VehicleFitLike, opts: { id: string; cost?: number; paid?: number }) => boolean;
  DEVICE_GEAR?: Set<string>;
}
/** Context of compute() / buildActor(). */
export interface ChargenCtx {
  lookup?: ChargenLookup;
  rules?: ChargenRules;
  settings?: { startingKarmaBonus?: number };
}
/** Translator of the display helpers: fill() (source text) by default, the client passes its own. */
export interface ChargenI18n {
  t: (key: string, params?: I18nParams) => string;
  fmtNumber: (n: number) => string;
}
/** Validation issue of compute(): source text + key/params (and English values of item names in `en`). */
export interface ChargenIssue {
  step: string;
  text: string;
  key: string;
  params?: I18nParams;
  en?: I18nParams;
}
/** What a Magic priority row gives one magic type. */
export interface MagicRow {
  MAG?: number;
  RES?: number;
  skills?: { n: number; rating: number; cat: 'magic' | 'resonance' | 'active' };
  group?: { rating: number };
  spells?: number;
  forms?: number;
}
export type MagicOption = MagicRow & { type: MagicType };
/** SR5 core complex form. */
export interface ComplexFormDef {
  id: string;
  name: string;
  en: string;
  target: string;
  duration: string;
  fading: string;
}
/** Union view of the catalog stats read here (weapons, armor, gear, 'ware, vehicles, lifestyles, qualities, armor mods, accessories). */
interface CatStats {
  type?: 'melee' | 'ranged';
  skill?: string;
  accuracy?: Formula;
  damage?: string;
  ap?: Formula;
  mode?: string;
  rc?: number;
  ammo?: string;
  reach?: number;
  mounts?: MountPoint[];
  included?: Array<{ id?: string; name: string }>;
  extraMount?: MountPoint[];
  armor?: Formula;
  capacity?: Formula;
  stack?: boolean;
  costFor?: number;
  weapon?: CatalogWeaponProfile;
  deviceRating?: Formula;
  attributeArray?: number[];
  attack?: number;
  sleaze?: number;
  dataProcessing?: number;
  firewall?: number;
  kind?: WareKind;
  bonus?: CatalogBonus & Partial<Record<ArmorModBonusKey, Formula>>;
  handling?: Formula;
  speed?: Formula;
  accel?: Formula;
  body?: number;
  pilot?: number;
  sensor?: number;
  seats?: number;
  startingDice?: string;
  startingMultiplier?: number;
  karma?: number;
  positive?: boolean;
  maxLevels?: number;
}
const stats = (item: CatalogItem | null | undefined): CatStats => (item?.stats || {}) as CatStats;
/** One attribute of compute().attrs. */
export interface AttrRow {
  min: number;
  max: number;
  points: number;
  karma: number;
  value: number;
  inactive?: boolean;
}
/** One rated skill of compute().skills. */
export interface SkillRow {
  id: string;
  name: string;
  attr: AttrKey;
  group: string;
  rating: number;
  spec: string;
  free: number;
  fromGroup: number;
}
/** One gear row of compute().gearLines. */
export interface GearLine {
  row: DraftGearRow;
  item?: CatalogItem;
  file?: CatalogFile;
  name: string;
  missing?: boolean;
  upgrade?: boolean;
  quote?: Quote;
  qty?: number;
  total?: number;
  essence?: number;
  /** Upgrade rows: the weapon / armor row it is installed on. */
  target?: { rowId: string; name: string };
  /** Weapon / armor rows: the simulated item the upgrades are fitted on. */
  sim?: UpgradeSim;
  misfit?: boolean;
  mount?: string | null;
  capacity?: number;
  /** Vehicle modification rows: modification slots it takes (Rigger 5.0 p. 151). */
  slots?: number;
}
/** A gear line with a price. */
type PricedLine = GearLine & { item: CatalogItem; file: CatalogFile; quote: Quote; qty: number };
/** The starting lifestyle of compute(). */
export interface ChargenLifestyle {
  item: CatalogItem;
  name: string;
  monthly: number;
  months: number;
  dice: number;
  multiplier: number;
}
/** The actor built by buildActor() (no id yet; lifestyles and martial arts only when chosen). */
export type ChargenActor = Omit<Actor, 'id' | 'lifestyles' | 'martialArts'> & { lifestyles?: Lifestyle[]; martialArts?: MartialArt[]; _programs?: string[] };
export interface BuildActorOptions {
  makeId?: (prefix: string) => string;
  type?: 'pc' | 'npc';
  now?: number;
  player?: string;
  /**
   * Translator for the texts written into the actor (default name, quality notes): pass the table language's t() so
   * they are stored in that language. Default: English source text (fill()).
   */
  t?: (key: string, params?: I18nParams | null) => string;
}

// ---------------------------------------------------------------------------
// i18n (see docs/i18n.md). Labels are English dictionary keys (French in client/i18n/fr/chargen.json): tk() marks
// them for tools/i18n-check.ts and the UI renders t(label). Validation issues carry { text (English), key, params,
// en? (English values of item names) } so the wizard shows them translated.
// ---------------------------------------------------------------------------
const tk = (s: string): string => s;
/** Thousands with a space (12 000) for `nuyen` params of fill(). */
const frNum = (n: unknown): string => Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/[  ]/g, ' ');
/** Params whose value is a nuyen amount: formatted per language when rendered. */
export const NUYEN_PARAMS: string[] = ['nuyen'];
/** Source-text (English) rendering of a key + params: context prefix (`ctx::`) dropped, nested { t, params } values filled recursively, nuyen params formatted. */
export function fill(key: unknown, params?: I18nParams | null): string {
  const s = String(key ?? '');
  const k = s.includes('::') ? s.slice(s.indexOf('::') + 2) : s;
  if (!params) return k;
  return k.replace(/\{(\w+)\}/g, (m, name) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return m;
    const v = params[name];
    if (v === null || v === undefined) return '';
    if (NUYEN_PARAMS.includes(name) && typeof v === 'number') return frNum(v);
    if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' ? fill((x as I18nMessage).t, (x as I18nMessage).params) : String(x))).join(', ');
    if (typeof v === 'object') return typeof (v as I18nMessage).t === 'string' ? fill((v as I18nMessage).t, (v as I18nMessage).params) : '';
    return String(v);
  });
}
/** Translator used by the display helpers below: source text by default, the client passes { t, fmtNumber }. */
const frI18n: ChargenI18n = { t: fill, fmtNumber: frNum };

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------
export const LETTERS: Letter[] = ['A', 'B', 'C', 'D', 'E'];
export const COLUMNS: PriorityColumn[] = ['metatype', 'attributes', 'magic', 'skills', 'resources'];
export const COLUMN_LABELS: Record<PriorityColumn, string> = { metatype: tk('Metatype'), attributes: tk('Attributes'), magic: tk('Magic / Resonance'), skills: tk('Skills'), resources: tk('Resources') };

export const PHYSICAL: AttrKey[] = ['BOD', 'AGI', 'REA', 'STR'];
export const MENTAL: AttrKey[] = ['WIL', 'LOG', 'INT', 'CHA'];
export const CORE_ATTRS: AttrKey[] = [...PHYSICAL, ...MENTAL];
export const SPECIAL_ATTRS: AttrKey[] = ['EDG', 'MAG', 'RES'];

/** Special attribute points per metatype at each Metatype priority (metatypes missing = not available). */
export const METATYPE_PRIORITY: Record<string, Partial<Record<string, number>>> = {
  A: { Humain: 9, Elfe: 8, Nain: 7, Ork: 7, Troll: 5 },
  B: { Humain: 7, Elfe: 6, Nain: 4, Ork: 4, Troll: 0 },
  C: { Humain: 5, Elfe: 3, Nain: 1, Ork: 0 },
  D: { Humain: 3, Elfe: 0 },
  E: { Humain: 1 },
};
/** Stored metatype values (French, kept for save compatibility); shown with metatypeLabel() / t(). */
export const METATYPE_IDS: MetatypeId[] = ['Humain', 'Elfe', 'Nain', 'Ork', 'Troll'];

/** Metatype minimums (maximums come from shared/sr5.js METATYPES). */
export const METATYPE_MIN: Record<string, Record<MetaAttrKey, number>> = {
  Humain: { BOD: 1, AGI: 1, REA: 1, STR: 1, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 2 },
  Elfe: { BOD: 1, AGI: 2, REA: 1, STR: 1, WIL: 1, LOG: 1, INT: 1, CHA: 3, EDG: 1 },
  Nain: { BOD: 3, AGI: 1, REA: 1, STR: 3, WIL: 2, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
  Ork: { BOD: 4, AGI: 1, REA: 1, STR: 3, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
  Troll: { BOD: 5, AGI: 1, REA: 1, STR: 5, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
};

/** Racial traits (shown in the wizard, written as 0-karma qualities on the actor). */
export const METATYPE_TRAITS: Record<string, string[]> = {
  Humain: [],
  Elfe: [tk('Low-Light Vision')],
  Nain: [tk('Thermographic Vision'), tk('Toxin and pathogen resistance (+2 dice)'), tk('Lifestyle +20%')],
  Ork: [tk('Low-Light Vision')],
  Troll: [tk('Thermographic Vision'), tk('Reach +1'), tk('Dermal armor +1'), tk('Lifestyle +100%')],
};
const LIFESTYLE_MULT: Record<string, number> = { Nain: 1.2, Troll: 2 };

/**
 * Racial traits written as text qualities for this draft: the metatype's, or for a metavariant its vision, toxin
 * resistance and the parent's reach / lifestyle traits (its other qualities come from the catalog: see toActor).
 * Metavariants keep the parent's lifestyle cost and troll reach (Chummer bonus lifestylecost / reach).
 */
export function metaTraits(data: Pick<DraftData, 'metatype' | 'metavariant'>): string[] {
  const mv = draftMetavariant(data);
  if (!mv) return METATYPE_TRAITS[data.metatype] || [];
  const out: string[] = [];
  if (mv.vision.lowLight) out.push(tk('Low-Light Vision'));
  if (mv.vision.thermo) out.push(tk('Thermographic Vision'));
  if (mv.toxinResist) out.push(tk('Toxin and pathogen resistance (+2 dice)'));
  if (mv.metatype === 'Troll') out.push(tk('Reach +1'));
  if (mv.metatype === 'Nain') out.push(tk('Lifestyle +20%'));
  if (mv.metatype === 'Troll') out.push(tk('Lifestyle +100%'));
  return out;
}

export const ATTRIBUTE_POINTS: Record<string, number> = { A: 24, B: 20, C: 16, D: 14, E: 12 };
export const SKILL_POINTS: Record<string, [number, number]> = { A: [46, 10], B: [36, 5], C: [28, 2], D: [22, 0], E: [18, 0] };
export const RESOURCES: Record<string, number> = { A: 450000, B: 275000, C: 140000, D: 50000, E: 6000 };

export const MAGIC_TYPES: Record<MagicType, { label: string; short: string; quality: string | null }> = {
  none: { label: tk('Mundane'), short: tk('Mundane'), quality: null },
  magician: { label: tk('Magician'), short: tk('Magician'), quality: tk('Magician') },
  mystic: { label: tk('Mystic Adept'), short: tk('Myst. adept'), quality: tk('Mystic Adept') },
  adept: { label: tk('Adept'), short: tk('Adept'), quality: tk('Adept') },
  aspected: { label: tk('Aspected Magician'), short: tk('Aspected'), quality: tk('Aspected Magician') },
  technomancer: { label: tk('Technomancer'), short: tk('Technomancer'), quality: tk('Technomancer') },
};
/** Lower-case magic type for sentences (« inaccessible pour un adepte »). */
const MAGIC_TYPE_LC: Record<MagicType, string> = { none: tk('mundane'), magician: tk('magician'), mystic: tk('mystic adept'), adept: tk('adept'), aspected: tk('aspected magician'), technomancer: tk('technomancer') };
export const MAGIC_TYPE_IDS = Object.keys(MAGIC_TYPES) as MagicType[];

/**
 * Magic / Resonance column (SR5 core p.65). skills: free active skills { n, rating, cat: 'magic'|'resonance'|'active' };
 * group: one free magical skill group at that rating (aspected magicians); spells / forms: free spells / complex forms.
 */
export const MAGIC_TABLE: Record<string, Partial<Record<MagicType, MagicRow>>> = {
  A: {
    magician: { MAG: 6, skills: { n: 2, rating: 5, cat: 'magic' }, spells: 10 },
    mystic: { MAG: 6, skills: { n: 2, rating: 5, cat: 'magic' }, spells: 10 },
    technomancer: { RES: 6, skills: { n: 2, rating: 5, cat: 'resonance' }, forms: 5 },
  },
  B: {
    magician: { MAG: 4, skills: { n: 2, rating: 4, cat: 'magic' }, spells: 7 },
    mystic: { MAG: 4, skills: { n: 2, rating: 4, cat: 'magic' }, spells: 7 },
    technomancer: { RES: 4, skills: { n: 2, rating: 4, cat: 'resonance' }, forms: 2 },
    adept: { MAG: 6, skills: { n: 1, rating: 4, cat: 'active' } },
    aspected: { MAG: 5, group: { rating: 4 } },
  },
  C: {
    magician: { MAG: 3, spells: 5 },
    mystic: { MAG: 3, spells: 5 },
    technomancer: { RES: 3, forms: 1 },
    adept: { MAG: 4, skills: { n: 1, rating: 2, cat: 'active' } },
    aspected: { MAG: 3, group: { rating: 2 } },
  },
  D: { adept: { MAG: 2 }, aspected: { MAG: 2 } },
  E: {},
};
export const ASPECTS: Record<Aspect, string> = { sorcery: tk('Sorcery'), conjuring: tk('Conjuring'), enchanting: tk('Enchanting') };
/** Stored as the English key (older data: the French name), shown with t(). */
/** Values of the creator's former short tradition list: older drafts still hold them (mapped by shared/magic.ts LEGACY_CHARGEN_TRADITIONS). */
export const TRADITIONS: string[] = [tk('Hermetic'), tk('Shamanic'), tk('Chaos'), tk('Druid'), tk('Buddhist'), tk('Shinto'), tk('Wicca'), tk('Voodoo'), tk('Other')];
/** Complex form targets (COMPLEX_FORMS[].target): UI keys, shown with t(). */
export const FORM_TARGETS: string[] = [tk('Persona'), tk('Device'), tk('File'), tk('Self'), tk('Sprite')];

/** SR5 core complex forms (p.256). fading = Fading Value (L = level). */
export const COMPLEX_FORMS: ComplexFormDef[] = [
  { id: 'cleaner', name: 'Nettoyeur', en: 'Cleaner', target: 'Persona', duration: 'P', fading: 'L+1' },
  { id: 'diffusion', name: 'Diffusion de [attribut]', en: 'Diffusion of [Matrix Attribute]', target: 'Device', duration: 'S', fading: 'L+1' },
  { id: 'editor', name: 'Éditeur', en: 'Editor', target: 'File', duration: 'P', fading: 'L+2' },
  { id: 'infusion', name: 'Infusion de [attribut]', en: 'Infusion of [Matrix Attribute]', target: 'Persona', duration: 'S', fading: 'L+1' },
  { id: 'pulse_storm', name: 'Tempête d’impulsions', en: 'Pulse Storm', target: 'Persona', duration: 'I', fading: 'L+1' },
  { id: 'puppeteer', name: 'Marionnettiste', en: 'Puppeteer', target: 'Device', duration: 'I', fading: 'L+4' },
  { id: 'resonance_channel', name: 'Canal de résonance', en: 'Resonance Channel', target: 'Device', duration: 'S', fading: 'L-1' },
  { id: 'resonance_spike', name: 'Pic de résonance', en: 'Resonance Spike', target: 'Device', duration: 'I', fading: 'L' },
  { id: 'resonance_veil', name: 'Voile de résonance', en: 'Resonance Veil', target: 'Device', duration: 'S', fading: 'L+1' },
  { id: 'static_bomb', name: 'Bombe statique', en: 'Static Bomb', target: 'Self', duration: 'I', fading: 'L+2' },
  { id: 'static_veil', name: 'Voile statique', en: 'Static Veil', target: 'Persona', duration: 'S', fading: 'L-1' },
  { id: 'stitches', name: 'Points de suture', en: 'Stitches', target: 'Sprite', duration: 'P', fading: 'L+1' },
  { id: 'tattletale', name: 'Mouchard', en: 'Tattletale', target: 'Persona', duration: 'P', fading: 'L-2' },
  { id: 'transcendent_grid', name: 'Grille transcendante', en: 'Transcendent Grid', target: 'Self', duration: 'I', fading: 'L+3' },
];
export const COMPLEX_FORM_BY_ID: Record<string, ComplexFormDef> = Object.fromEntries(COMPLEX_FORMS.map((f) => [f.id, f]));

export const KNOWLEDGE_TYPES: Record<KnowledgeType, string> = { street: tk('Street'), academic: tk('Academic'), professional: tk('Professional'), interest: tk('Interest'), language: tk('Language') };
/** Qualities that come from the Magic priority (never bought separately at creation). */
export const MAGIC_QUALITY_NAMES: Set<string> = new Set(['Magician', 'Adept', 'Mystic Adept', 'Aspected Magician', 'Technomancer']);
export const CREATION_GRADES: WareGrade[] = ['standard', 'alpha', 'used'];
export const GEAR_FILES: ChargenGearFile[] = ['weapons', 'armor', 'gear', 'cyberware', 'bioware', 'vehicles', 'programs', 'accessories', 'armormods', 'vehiclemods'];
/** Upgrade catalogs offered at creation: installed on a weapon / armor row of the same draft (gear row `target` = that row's id). */
export const CREATION_UPGRADES: Record<string, { file: 'weapons' | 'armor' | 'vehicles'; list: 'weapons' | 'armor' | 'vehicles'; sub: 'accessories' | 'mods' }> = {
  accessories: { file: 'weapons', list: 'weapons', sub: 'accessories' },
  armormods: { file: 'armor', list: 'armor', sub: 'mods' },
  // Vehicle modifications (Rigger 5.0 p. 151-152: slots per category; SR5 p. 94: availability 12 at creation like any gear).
  vehiclemods: { file: 'vehicles', list: 'vehicles', sub: 'mods' },
};

// Implant subsystems and gear held by implants: shared/implants.ts (also used by the shop).
export { isWareHost, isWareSubsystem, canHostWare, wareCapacity } from './implants.ts';

export const LIMITS = {
  karma: 25, // starting karma
  positiveQualities: 25,
  negativeQualities: 25,
  karmaToNuyenMax: 10,
  nuyenPerKarma: 2000,
  keptKarma: 7,
  keptNuyen: 5000,
  maxAvail: 12,
  skillMax: 6,
  knowledgeMax: 6,
  groupMax: 6,
  contactConnectionMax: 12,
  contactLoyaltyMax: 6,
  gearLines: 200,
  // Run & Gun p. 128: one style at creation, 5 techniques at most; style 7 karma (first technique included), technique 5.
  martialTechniques: 5,
  martialStyleKarma: 7,
  martialTechniqueKarma: 5,
};

export const STEPS: Array<{ id: string; label: string }> = [
  { id: 'concept', label: tk('Concept') },
  { id: 'priorities', label: tk('Priorities') },
  { id: 'metatype', label: tk('Metatype') },
  { id: 'attributes', label: tk('Attributes') },
  { id: 'magic', label: tk('Magic / Resonance') },
  { id: 'skills', label: tk('Skills') },
  { id: 'qualities', label: tk('Qualities') },
  { id: 'martial', label: tk('Martial arts') },
  { id: 'gear', label: tk('Gear') },
  { id: 'contacts', label: tk('Contacts & knowledge') },
  { id: 'summary', label: tk('Summary') },
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const isObj = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown, d = 0, lo = -1e9, hi = 1e9): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const str = (v: unknown, max = 200): string => (v === undefined || v === null ? '' : String(v).slice(0, max));
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
let rowCounter = 0;
/** Short row id for draft list items (not a game id). */
export function rowId(prefix = 'r'): string {
  rowCounter = (rowCounter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${rowCounter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}
/** Karma for raising a rating from `from` to `to`, `mult` karma per new rating (SR5: attribute ×5, skill ×2, group ×5, knowledge ×1). */
export function karmaSteps(from: number, to: number, mult: number): number {
  let s = 0;
  for (let r = Math.max(0, from) + 1; r <= to; r++) s += r * mult;
  return s;
}
/** Plural key: `many` above 1 (the French rule these messages always used). */
const fr = (n: number, one: string, many: string): string => (n > 1 ? many : one);

// ---------------------------------------------------------------------------
// Draft normalization (everything coming from a client goes through here)
// ---------------------------------------------------------------------------
export function emptyDraft(): DraftData {
  return normalizeDraft({});
}

function list<T extends { id: string }>(v: unknown, max: number, fix: (raw: Loose) => T | null): T[] {
  if (!Array.isArray(v)) return [];
  const out: T[] = [];
  const seen = new Set();
  for (const raw of v.slice(0, max)) {
    if (!isObj(raw)) continue;
    const it = fix(raw);
    if (!it) continue;
    if (!it.id || seen.has(it.id)) it.id = rowId();
    seen.add(it.id);
    out.push(it);
  }
  return out;
}
const letter = (v: unknown): PriorityLetter => (LETTERS.includes(v as Letter) ? (v as Letter) : '');

export function normalizeDraft(raw: unknown): DraftData {
  const d: Loose = isObj(raw) ? raw : {};
  const c: Loose = isObj(d.concept) ? d.concept : {};
  const p: Loose = isObj(d.priorities) ? d.priorities : {};
  const m: Loose = isObj(d.magic) ? d.magic : {};
  const out: DraftData = {
    v: 1,
    concept: {
      name: str(c.name, 80).trim() ? str(c.name, 80) : '',
      alias: str(c.alias, 80),
      concept: str(c.concept, 160),
      gender: str(c.gender, 40),
      age: str(c.age, 20),
      portrait: /^(\/uploads\/|\/assets\/|https?:\/\/)/.test(str(c.portrait, 500)) ? str(c.portrait, 500) : '',
      background: str(c.background, 20000),
      player: str(c.player, 80),
      color: /^#[0-9a-fA-F]{3,8}$/.test(str(c.color, 9)) ? str(c.color, 9) : '#3fd6d0',
    },
    priorities: Object.fromEntries(COLUMNS.map((k) => [k, letter(p[k])])) as Record<PriorityColumn, PriorityLetter>,
    metatype: METATYPE_IDS.includes(d.metatype) ? d.metatype : 'Humain', // stored value, French for save compatibility
    // Run Faster metavariant of that metatype (English id, shared/metavariants.ts), '' = none.
    metavariant: metavariantOf(METATYPE_IDS.includes(d.metatype) ? d.metatype : 'Humain', d.metavariant)?.id || '',
    attributes: {},
    attrKarma: {},
    magic: {
      type: MAGIC_TYPE_IDS.includes(m.type) ? m.type : 'none',
      tradition: str(m.tradition, 60),
      aspect: ASPECTS[m.aspect as Aspect] ? m.aspect : 'sorcery',
      freeSkills: (Array.isArray(m.freeSkills) ? m.freeSkills : []).map((x: unknown) => str(x, 60)).filter((x) => SKILL_BY_ID[x]).slice(0, 2),
      freeGroup: SKILL_GROUPS[m.freeGroup] ? m.freeGroup : '',
      mentor: str(m.mentor, 80),
      ppKarma: int(m.ppKarma, 0, 0, 12),
    },
    skills: list(d.skills, 120, (s) => {
      const id = str(s.id, 60);
      if (!SKILL_BY_ID[id]) return null;
      return { id, points: int(s.points, 0, 0, 12), karma: int(s.karma, 0, 0, 12), spec: str(s.spec, 60).trim(), specKarma: !!s.specKarma };
    }).filter((s) => SKILL_BY_ID[s.id]), // list() renames duplicate ids: a skill listed twice is dropped
    groups: list(d.groups, 20, (g) => (SKILL_GROUPS[g.id] ? { id: g.id, points: int(g.points, 0, 0, 12), karma: int(g.karma, 0, 0, 12) } : null)).filter((g) => SKILL_GROUPS[g.id]),
    knowledge: list(d.knowledge, 60, (k) => ({
      id: str(k.id, 40),
      name: str(k.name, 80),
      type: KNOWLEDGE_TYPES[k.type as KnowledgeType] ? k.type : 'street',
      points: int(k.points, 0, 0, 12),
      karma: int(k.karma, 0, 0, 12),
      spec: str(k.spec, 60).trim(),
      native: !!k.native,
    })),
    qualities: list(d.qualities, 40, (q) => ({
      id: str(q.id, 40),
      catalogId: str(q.catalogId, 80),
      name: str(q.name, 120),
      level: int(q.level, 1, 1, 30),
      choice: str(q.choice, 60),
      notes: str(q.notes, 300),
    })),
    spells: list(d.spells, 60, (s) => (str(s.catalogId, 80) ? { id: str(s.id, 40), catalogId: str(s.catalogId, 80), name: str(s.name, 120) } : null)),
    powers: list(d.powers, 40, (s) =>
      str(s.catalogId, 80) ? { id: str(s.id, 40), catalogId: str(s.catalogId, 80), name: str(s.name, 120), level: int(s.level, 1, 1, 12), choice: str(s.choice, 60) } : null
    ),
    complexForms: list(d.complexForms, 30, (f) => (COMPLEX_FORM_BY_ID[f.formId] ? { id: str(f.id, 40), formId: f.formId } : null)),
    gear: list(d.gear, LIMITS.gearLines, (g) => {
      const ref = str(g.ref, 80);
      if (!ref) return null;
      return {
        id: str(g.id, 40),
        ref,
        file: GEAR_FILES.includes(g.file) ? g.file : 'gear',
        name: str(g.name, 120),
        qty: int(g.qty, 1, 1, 999),
        rating: g.rating === null || g.rating === undefined || g.rating === '' ? null : int(g.rating, 1, 0, 100),
        grade: CREATION_GRADES.includes(g.grade) || ['beta', 'delta'].includes(g.grade) ? g.grade : null,
        // Weapon accessory / armor mod: draft row it is installed on (+ accessory mount point).
        ...(str(g.target, 40) ? { target: str(g.target, 40) } : {}),
        ...(str(g.mount, 20) ? { mount: str(g.mount, 20) } : {}),
        // GM exception (availability, grade): kept here, checked against the stored draft for players (15-chargen).
        ...(g.gmAllowed === true ? { gmAllowed: true } : {}),
        ...(str(g.choice, 60).trim() ? { choice: str(g.choice, 60).trim() } : {}),
      };
    }),
    martialArt:
      isObj(d.martialArt) && str(d.martialArt.catalogId, 80)
        ? {
            catalogId: str(d.martialArt.catalogId, 80),
            techniques: [...new Set((Array.isArray(d.martialArt.techniques) ? d.martialArt.techniques : []).filter((x: unknown) => typeof x === 'string').map((x: string) => str(x, 80)).filter(Boolean))].slice(0, 12) as string[],
          }
        : null,
    lifestyle: isObj(d.lifestyle) && str(d.lifestyle.catalogId, 80) ? { catalogId: str(d.lifestyle.catalogId, 80), months: int(d.lifestyle.months, 1, 1, 12) } : null,
    rollStartingNuyen: d.rollStartingNuyen !== false,
    karmaToNuyen: int(d.karmaToNuyen, 0, 0, LIMITS.karmaToNuyenMax),
    contacts: list(d.contacts, 30, (k) => ({
      id: str(k.id, 40),
      name: str(k.name, 80),
      connection: int(k.connection, 1, 1, LIMITS.contactConnectionMax),
      loyalty: int(k.loyalty, 1, 1, LIMITS.contactLoyaltyMax),
      notes: str(k.notes, 500),
    })),
    notes: str(d.notes, 4000),
  };
  const a: Loose = isObj(d.attributes) ? d.attributes : {};
  const ak: Loose = isObj(d.attrKarma) ? d.attrKarma : {};
  for (const k of [...CORE_ATTRS, ...SPECIAL_ATTRS]) {
    out.attributes[k] = int(a[k], 0, 0, 12);
    out.attrKarma[k] = int(ak[k], 0, 0, 12);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Budget helpers
// ---------------------------------------------------------------------------
/** Magic options available at a Magic priority letter: [{ type, ...row }] (always includes 'none'). */
export function magicOptions(letterValue: string): MagicOption[] {
  const row = MAGIC_TABLE[letterValue] || {};
  return [{ type: 'none' }, ...Object.entries(row).map(([type, v]) => ({ type: type as MagicType, ...v }))];
}
export function magicRow(data: Partial<DraftData> | null | undefined): MagicRow | null {
  const t = data?.magic?.type || 'none';
  if (t === 'none') return null;
  return MAGIC_TABLE[data?.priorities?.magic as string]?.[t] || null;
}
/**
 * Short explanation of what a priority letter gives in a column. Source text by default; the client passes
 * i18n = { t, fmtNumber } to get it in the UI language.
 */
export function priorityText(column: string, l: string, i18n: ChargenI18n = frI18n): string {
  const tr = i18n.t;
  if (!LETTERS.includes(l as Letter)) return '';
  if (column === 'metatype') {
    return Object.entries(METATYPE_PRIORITY[l]).map(([m, n]) => tr(tk('{meta} ({n})'), { meta: { t: m }, n: n as number })).join(', ');
  }
  if (column === 'attributes') return tr(tk('{n} points'), { n: ATTRIBUTE_POINTS[l] });
  if (column === 'skills') return `${SKILL_POINTS[l][0]} / ${SKILL_POINTS[l][1]}`;
  if (column === 'resources') return `${i18n.fmtNumber(RESOURCES[l])}¥`;
  const opts = magicOptions(l).filter((o) => o.type !== 'none');
  if (!opts.length) return tr(tk('Mundane'));
  return opts.map((o) => magicOptionText(o, i18n)).join(' · ');
}
/** What a magic option gives, without the type name: « Magie 6, 2 compétences magiques à 5, 10 sorts ». */
export function magicOptionParts(o: MagicOption | null | undefined, i18n: ChargenI18n = frI18n): string {
  const tr = i18n.t;
  const parts: string[] = [];
  if (!o || o.type === 'none') return '';
  if (o.MAG) parts.push(tr(tk('Magic {n}'), { n: o.MAG }));
  if (o.RES) parts.push(tr(tk('Resonance {n}'), { n: o.RES }));
  if (o.skills) {
    const p = { n: o.skills.n, r: o.skills.rating };
    if (o.skills.cat === 'magic') parts.push(tr(tk('{n} magical skills at {r}'), p));
    else if (o.skills.cat === 'resonance') parts.push(tr(tk('{n} resonance skills at {r}'), p));
    else parts.push(tr(fr(o.skills.n, tk('{n} active skill at {r}'), tk('{n} active skills at {r}')), p));
  }
  if (o.group) parts.push(tr(tk('1 magical skill group at {r}'), { r: o.group.rating }));
  if (o.spells) parts.push(tr(tk('{n} spells'), { n: o.spells }));
  if (o.forms) parts.push(tr(fr(o.forms, tk('{n} complex form'), tk('{n} complex forms')), { n: o.forms }));
  return parts.join(', ');
}
export function magicOptionText(o: MagicOption | null | undefined, i18n: ChargenI18n = frI18n): string {
  if (!o || o.type === 'none') return i18n.t(tk('Mundane: no magic'));
  return i18n.t(tk('{type}: {parts}'), { type: { t: MAGIC_TYPES[o.type].label }, parts: magicOptionParts(o, i18n) });
}

/** Skill groups an aspected magician may take for a given aspect. */
export function aspectGroup(aspect: unknown): Aspect {
  return ASPECTS[aspect as Aspect] ? (aspect as Aspect) : 'sorcery';
}

/** Can this magic type use that (magical / resonance) skill at all? */
export function skillAllowed(data: DraftData, id: string): boolean {
  const def = SKILL_BY_ID[id];
  if (!def) return false;
  const t = data?.magic?.type || 'none';
  if (def.cat === 'resonance') return t === 'technomancer';
  if (def.cat !== 'magic') return true;
  if (t === 'magician' || t === 'mystic') return true;
  if (t === 'aspected') return !def.group || def.group === aspectGroup(data.magic.aspect) || ['arcana', 'assensing', 'astral_combat'].includes(id);
  if (t === 'adept') return ['arcana', 'assensing', 'astral_combat'].includes(id);
  return false;
}

/** Quality info from the catalog: { name, karma (abs, per level), positive, maxLevels, chargenOnly }. */
export function qualityData(ctx: ChargenCtx | null | undefined, q: { catalogId?: string } | null | undefined) {
  const e = q?.catalogId ? ctx?.lookup?.(q.catalogId) : null;
  if (!e || e.file !== 'qualities') return null;
  const st = stats(e.item);
  return {
    item: e.item,
    name: e.item.nameFr || e.item.name,
    en: e.item.name,
    karma: Math.abs(Number(st.karma) || 0),
    positive: st.positive !== false,
    maxLevels: Number(st.maxLevels) || 1,
  };
}

function hasQualityEn(data: DraftData, ctx: ChargenCtx, re: RegExp): boolean {
  return (data.qualities || []).some((q) => {
    const info = qualityData(ctx, q);
    return info ? re.test(info.en) : re.test(q.name || '');
  });
}
function qualityChoice(data: DraftData, ctx: ChargenCtx, re: RegExp): string | null {
  const q = (data.qualities || []).find((x) => {
    const info = qualityData(ctx, x);
    return info ? re.test(info.en) : re.test(x.name || '');
  });
  return q ? q.choice || '' : null;
}

/** The draft's metavariant (Run Faster), or null. */
export const draftMetavariant = (data: Pick<DraftData, 'metatype' | 'metavariant'>): MetavariantDef | null => metavariantOf(data.metatype, data.metavariant);
/** Metatype (or metavariant) minimum / natural maximum of a core attribute or Edge. */
export function metaMin(data: Pick<DraftData, 'metatype' | 'metavariant'>, key: MetaAttrKey): number {
  return draftMetavariant(data)?.min[key] ?? METATYPE_MIN[data.metatype || 'Humain']?.[key] ?? 1;
}
export function metaMax(data: Pick<DraftData, 'metatype' | 'metavariant'>, key: MetaAttrKey): number {
  return draftMetavariant(data)?.max[key] ?? METATYPES[data.metatype || 'Humain']?.max?.[key] ?? 6;
}
/**
 * Special attribute points of the draft's metatype / metavariant at its Metatype priority, and the metavariant's extra
 * karma (Chummer priorities.xml). points undefined = not available at that priority.
 */
export function metaPriority(data: Pick<DraftData, 'metatype' | 'metavariant'>, letter: string): { points: number | undefined; karma: number } {
  const mv = draftMetavariant(data);
  if (mv) {
    const row = mv.priority[letter as Letter];
    return { points: row?.[0], karma: row?.[1] ?? 0 };
  }
  return { points: METATYPE_PRIORITY[letter]?.[data.metatype], karma: 0 };
}

/** Natural limits of an attribute for this draft: { min, max }. */
export function attrLimits(data: DraftData, ctx: ChargenCtx, key: AttrKeyish): { min: number; max: number } {
  if (key === 'MAG' || key === 'RES') return { min: 0, max: 6 + (qualityChoice(data, ctx, /^Exceptional Attribute$/) === key ? 1 : 0) };
  const min = metaMin(data, key as MetaAttrKey);
  let max = metaMax(data, key as MetaAttrKey);

  if (key === 'EDG' && hasQualityEn(data, ctx, /^Lucky$/)) max += 1;
  const exc = qualityChoice(data, ctx, /^Exceptional Attribute$/);
  if (exc === key) max += 1;
  return { min, max };
}

// ---------------------------------------------------------------------------
// Full computation + validation
// ---------------------------------------------------------------------------
/**
 * Compute budgets, spending, final values and validation for a draft.
 * Returns { budgets, attrs, final, skills, karma, nuyen, gearLines, essence, magic, errors, warnings, ok }.
 * errors/warnings: [{ step, text (source text), key, params?, en? }] — render with issueText() client-side. `ok` = no errors.
 */
export function compute(rawData: unknown, ctx: ChargenCtx = {}) {
  const data = normalizeDraft(rawData);
  const errors: ChargenIssue[] = [];
  const warnings: ChargenIssue[] = [];
  // en = English values of params that hold catalog names ({ name: item.name }); nested { t } params are translated.
  const issue = (step: string, key: string, params?: I18nParams, en?: I18nParams): ChargenIssue => ({ step, text: fill(key, params), key, ...(params ? { params } : {}), ...(en ? { en } : {}) });
  const err = (step: string, key: string, params?: I18nParams, en?: I18nParams) => errors.push(issue(step, key, params, en));
  const warn = (step: string, key: string, params?: I18nParams, en?: I18nParams) => warnings.push(issue(step, key, params, en));
  const A = (k: AttrKey): I18nMessage => ({ t: ATTR_LABELS[k] || k });
  const SK = (def: SkillDef): I18nMessage => ({ t: skillKey(def) });
  const GRP = (id: string): I18nMessage => ({ t: SKILL_GROUPS[id] || id });
  const MT = (type: MagicType): I18nMessage => ({ t: MAGIC_TYPE_LC[type] || type });
  /** Catalog item name: French in params, English in `en`. */
  const itemNames = (item: CatalogItem): [string, string] => [item.nameFr || item.name, item.name];
  const P = data.priorities;
  const lookup: ChargenLookup = ctx.lookup || (() => null);
  const rules: ChargenRules = ctx.rules || {};
  const settings = ctx.settings || {};

  // ---- Concept
  if (!data.concept.name.trim() && !data.concept.alias.trim()) err('concept', tk('Give the character a name or a street name.'));
  if (!data.concept.concept.trim()) warn('concept', tk('Describe the character concept in one sentence (helps the GM approve it).'));

  // ---- Priorities
  const used: Record<string, PriorityColumn[]> = {};
  for (const col of COLUMNS) {
    const l = P[col];
    if (!l) err('priorities', tk('Priority “{column}” not assigned.'), { column: { t: COLUMN_LABELS[col] } });
    else (used[l] = used[l] || []).push(col);
  }
  for (const [l, cols] of Object.entries(used)) {
    if (cols.length > 1) err('priorities', tk('Priority {letter} is used more than once ({columns}).'), { letter: l, columns: cols.map((c) => ({ t: COLUMN_LABELS[c] })) });
  }

  // ---- Metatype
  const metaRow = METATYPE_PRIORITY[P.metatype] || null;
  const variant = draftMetavariant(data);
  const metaPick = metaRow ? metaPriority(data, P.metatype) : { points: 0, karma: 0 };
  // undefined when the metatype is not available at that priority (an error below; the point checks then pass)
  const specialPoints = metaPick.points as number;
  // Extra karma of a metavariant at that priority (Run Faster; Chummer: negative = karma gained).
  const metavariantKarma = metaRow && metaPick.points !== undefined ? metaPick.karma : 0;
  if (metaRow && metaPick.points === undefined) {
    err('metatype', tk('{meta} is not available at Metatype priority {letter}.'), { meta: { t: variant ? variant.label : data.metatype }, letter: P.metatype });
  }

  // ---- Magic
  const mtype = data.magic.type;
  const mrow = magicRow(data);
  if (mtype !== 'none' && !mrow) err('magic', tk('{type} is not available at Magic priority {letter}.'), { type: { t: MAGIC_TYPES[mtype].label }, letter: P.magic || '?' });
  const awakened = ['magician', 'mystic', 'adept', 'aspected'].includes(mtype);
  const emerged = mtype === 'technomancer';
  const baseMAG = awakened ? mrow?.MAG || 0 : 0;
  const baseRES = emerged ? mrow?.RES || 0 : 0;

  // ---- Attributes
  const attrs: Record<string, AttrRow> = {};
  const final: Record<string, number> = {};
  let attrPointsSpent = 0;
  let specialSpent = 0;
  let attrKarma = 0;
  for (const k of [...CORE_ATTRS, 'EDG' as const]) {
    const { min, max } = attrLimits(data, ctx, k);
    const points = data.attributes[k] || 0;
    const kk = data.attrKarma[k] || 0;
    const value = min + points + kk;
    attrs[k] = { min, max, points, karma: kk, value };
    final[k] = value;
    if (k === 'EDG') specialSpent += points;
    else attrPointsSpent += points;
    attrKarma += karmaSteps(min + points, value, 5);
    if (value > max) err('attributes', tk('{attr} {value} exceeds the maximum ({max}).'), { attr: A(k), value, max });
  }
  for (const k of ['MAG', 'RES'] as const) {
    const active = k === 'MAG' ? awakened : emerged;
    const base = k === 'MAG' ? baseMAG : baseRES;
    const points = data.attributes[k] || 0;
    const kk = data.attrKarma[k] || 0;
    if (!active) {
      if (points || kk) err('attributes', k === 'MAG' ? tk('{attr}: Awakened characters only.') : tk('{attr}: technomancers only.'), { attr: A(k) });
      attrs[k] = { min: 0, max: 0, points: 0, karma: 0, value: 0, inactive: true };
      continue;
    }
    const value = base + points + kk;
    const { max } = attrLimits(data, ctx, k);
    attrs[k] = { min: base, max, points, karma: kk, value };
    final[k] = value;
    specialSpent += points;
    attrKarma += karmaSteps(base + points, value, 5);
    if (value > max) err('attributes', tk('{attr} {value} exceeds the creation maximum ({max}).'), { attr: A(k), value, max });
  }
  const attrPoints = ATTRIBUTE_POINTS[P.attributes] || 0;
  if (attrPointsSpent > attrPoints) err('attributes', tk('Attribute points: {spent} spent out of {total} available.'), { spent: attrPointsSpent, total: attrPoints });
  if (specialSpent > specialPoints) err('attributes', tk('Special attribute points: {spent} spent out of {total} available.'), { spent: specialSpent, total: specialPoints });
  const atMax = CORE_ATTRS.filter((k) => attrs[k].value >= metaMax(data, k as MetaAttrKey) && attrs[k].value >= attrs[k].max);
  if (atMax.length > 1) err('attributes', tk('Only one physical or mental attribute may be at its natural maximum ({attrs}).'), { attrs: atMax.map(A) });
  if (P.attributes && attrPointsSpent < attrPoints) {
    const n = attrPoints - attrPointsSpent;
    warn('attributes', fr(n, tk('{n} attribute point unspent (lost on approval).'), tk('{n} attribute points unspent (lost on approval).')), { n });
  }
  if (P.metatype && specialSpent < specialPoints) {
    const n = specialPoints - specialSpent;
    warn('attributes', fr(n, tk('{n} special point unspent.'), tk('{n} special points unspent.')), { n });
  }

  // ---- Gear (needed early: essence affects Magic)
  const gearLines: GearLine[] = [];
  /**
   * Weapon accessory / armor mod row: target = a weapon / armor row of the draft; price with the target's value (WeaponCost,
   * ArmorCost, Capacity), availability relative to the target (« +2R »), fit checked with the shop rules (mount points, capacity).
   */
  // A creation limit on a gear row (availability, grade): an error, or a warning when the GM made an exception for it.
  const gmLimit = (g: DraftGearRow, key: string, gmKey: string, params: I18nParams, en: I18nParams) => {
    if (g.gmAllowed) warn('gear', gmKey, params, en);
    else err('gear', key, params, en);
  };
  /**
   * Vehicle modification row: fitted with the shop rules (slots per category, weapon mounts, rating limited by Body /
   * Seats), priced with the vehicle's values (VehicleCost, Body…), availability relative to the vehicle (« +1 »).
   */
  let simIds = 0;
  const vehicleModLine = (g: DraftGearRow, e: { item: CatalogItem; file: CatalogFile }, tl: PricedLine & { sim?: UpgradeSim }, base: GearLine, nen: string): GearLine => {
    if (!rules.vehicleVars || !rules.vehicleModFit || !rules.quote) return { ...base, missing: true };
    if (!tl.sim) {
      // The vehicle as delivered: its factory weapon mounts (SR5 p. 461-466) count for the mount mods.
      const vst = stats(tl.item);
      const v = {
        id: 'sim-vehicle', name: tl.name, handling: vst.handling ?? 0, speed: vst.speed ?? 0, accel: vst.accel ?? 0, body: vst.body ?? 0,
        armor: vst.armor ?? 0, pilot: vst.pilot ?? 0, sensor: vst.sensor ?? 0, seats: vst.seats ?? undefined, mods: [],
      } as unknown as Vehicle;
      addFactoryMounts({ weapons: [] }, v, tl.item as never, (p) => `sim-${p}-${++simIds}`);
      tl.sim = v as unknown as UpgradeSim;
    }
    const sim = tl.sim;
    const vars = rules.vehicleVars(sim, tl.item, tl.quote.unitCost || 0);
    const max = rules.vehicleModMaxRating ? rules.vehicleModMaxRating(e.item, vars) : null;
    const rating = g.rating === null || g.rating === undefined ? e.item.rating?.min ?? null : max !== null ? Math.min(g.rating, max) : g.rating;
    let q: Quote | null = null;
    try {
      q = rules.quote(e.item, { rating, vars });
    } catch {
      q = null;
    }
    if (!q) return { ...base, missing: true };
    const fit = rules.vehicleModFit(sim, tl.item, e.item, q.rating, vars, {});
    if (rules.upgradeAvail) q = rules.upgradeAvail(q, e.item, (rules.mountQuote && rules.mountQuote(sim, e.item, fit)) as Quote | null || tl.quote);
    const line: GearLine = { ...base, quote: q, qty: 1, total: q.unitCost, essence: 0, target: { rowId: tl.row.id, name: tl.name }, slots: fit.need };
    if (fit.problem) {
      const params = fit.problem.params || {};
      err('gear', fit.problem.key, params, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, k === 'item' ? nen : k === 'vehicle' ? tl.item.name : v])));
      line.misfit = true;
    } else if (!(rules.installMount && rules.installMount(sim, e.item, fit, { id: `sim-mod-${++simIds}` }))) {
      sim.mods!.push({ catalogId: e.item.id, slots: fit.need, category: e.item.category || '' });
    }
    return line;
  };
  const upgradeLine = (g: DraftGearRow, e: { item: CatalogItem; file: CatalogFile }): GearLine => {
    const u = CREATION_UPGRADES[e.file];
    const [nfr, nen] = itemNames(e.item);
    const base = { row: g, item: e.item, file: e.file, name: nfr, upgrade: true };
    const tl = gearLines.find((l) => l.row.id === g.target && l.file === u.file && l.item && l.quote && (!rules.targetList || rules.targetList(l.file, l.item) === u.list)) as (PricedLine & { sim?: UpgradeSim }) | undefined;
    if (!tl) {
      err('gear', u.file === 'weapons' ? tk('{name}: choose the weapon to install it on.') : u.file === 'vehicles' ? tk('{name}: choose the vehicle to install it on.') : tk('{name}: choose the armor to install it on.'), { name: nfr }, { name: nen });
      return base;
    }
    if (u.file === 'vehicles') return vehicleModLine(g, e, tl, base, nen);
    const tst = stats(tl.item);
    if (!tl.sim) {
      tl.sim = u.file === 'weapons'
        ? { name: tl.name, category: tl.item.category, ...(Array.isArray(tst.mounts) ? { mounts: [...tst.mounts] } : {}),
          accessories: (tst.included || []).map((inc) => ({ catalogId: inc.id, name: inc.name, mount: 'Internal', included: true })) }
        : { name: tl.name, rating: evalAt(rules, tst.armor ?? 0, tl.quote.rating), ...(tst.capacity !== undefined ? { capacity: tst.capacity } : {}), mods: [] };
    }
    const cap = u.file === 'armor' && rules.armorCapacity ? rules.armorCapacity(tl.sim, tl.item) : 0;
    const vars: Record<string, number> = u.file === 'weapons' ? { WeaponCost: tl.quote.unitCost || 0 } : { ArmorCost: tl.quote.unitCost || 0, Capacity: cap };
    let q: Quote | null = null;
    try {
      q = rules.quote ? rules.quote(e.item, { rating: g.rating, vars }) : null;
      if (q && rules.upgradeAvail) q = rules.upgradeAvail(q, e.item, tl.quote);
    } catch {
      q = null;
    }
    if (!q) return { ...base, missing: !rules.quote };
    const line: GearLine = { ...base, quote: q, qty: 1, total: q.unitCost, essence: 0, target: { rowId: tl.row.id, name: tl.name } };
    const en = (params: I18nParams): I18nParams => Object.fromEntries(Object.entries(params || {}).map(([k, v]) => [k, k === 'item' ? nen : k === 'weapon' || k === 'armor' ? tl.item.name : v]));
    if (u.file === 'weapons' && rules.accessoryFit) {
      const fit = rules.accessoryFit(tl.sim, tl.item, e.item, { mount: g.mount });
      if (fit.problem) {
        err('gear', fit.problem.key, fit.problem.params, en(fit.problem.params));
        line.misfit = true;
      }
      else {
        tl.sim.accessories!.push({ catalogId: e.item.id, mount: fit.mount });
        line.mount = fit.mount;
      }
    } else if (u.file === 'armor' && rules.armorModFit) {
      const fit = rules.armorModFit(tl.sim, tl.item, e.item, q.rating);
      if (fit.problem) {
        err('gear', fit.problem.key, fit.problem.params, en(fit.problem.params));
        line.misfit = true;
      }
      else {
        tl.sim.mods!.push({ catalogId: e.item.id, capacity: fit.need });
        line.capacity = fit.need;
      }
    }
    return line;
  };
  let gearCost = 0;
  let essenceCost = 0;
  // Upgrade rows (accessories, armor mods) are priced and fitted after the weapons / armors they are installed on, and
  // implant subsystems after their host (cybereyes…).
  const isUpgradeRow = (g: DraftGearRow) => !!CREATION_UPGRADES[lookup(g.ref)?.file as string];
  const isSubRow = (g: DraftGearRow) => !!g.target && lookup(g.ref)?.file === 'cyberware';
  // Gear held by an implant of the draft (the cyberdeck in a cyberdeck implant…), after the implants (subsystems included).
  const isInImplantRow = (g: DraftGearRow) => !!g.target && lookup(g.ref)?.file === 'gear';
  const hostUsed = new Map<string, number>(); // host row id → capacity used
  const heldDevice = new Set<string>(); // implant row ids holding a matrix device
  const plain = (x: DraftGearRow) => !isUpgradeRow(x) && !isSubRow(x) && !isInImplantRow(x);
  // Subsystems after their host, at any depth (a laser sight on a cybergun in a cyberarm).
  const depth = (g: DraftGearRow, n = 0): number => {
    const up = n < 5 && g.target ? data.gear.find((x) => x.id === g.target && isSubRow(x)) : undefined;
    return up ? depth(up, n + 1) + 1 : 0;
  };
  const subRows = data.gear.filter(isSubRow).sort((a, b) => depth(a) - depth(b));
  for (const g of [...data.gear.filter(plain), ...subRows, ...data.gear.filter(isInImplantRow), ...data.gear.filter(isUpgradeRow)]) {
    const e = lookup(g.ref);
    if (!e) {
      gearLines.push({ row: g, missing: true, name: g.name || g.ref });
      if (ctx.lookup) err('gear', g.name ? tk('{name}: not found in the catalog.') : tk('Item: not found in the catalog.'), g.name ? { name: g.name } : undefined);
      continue;
    }
    if (!(GEAR_FILES as string[]).includes(e.file)) {
      const [nfr, nen] = itemNames(e.item);
      err('gear', tk('{name}: cannot be bought here.'), { name: nfr }, { name: nen });
      continue;
    }
    if (CREATION_UPGRADES[e.file]) {
      const line = upgradeLine(g, e);
      gearLines.push(line);
      if (line.quote) {
        gearCost += line.total!;
        if (line.quote.availValue > LIMITS.maxAvail) gmLimit(g, tk('{name}: availability {avail} above {max} (creation).'), tk('{name}: availability {avail}, GM exception.'), { name: line.name, avail: line.quote.avail, max: LIMITS.maxAvail }, { name: e.item.name });
      }
      continue;
    }
    const ware = e.file === 'cyberware' || e.file === 'bioware';
    // Implant subsystem in a host of the draft (cybereye enhancement in cybereyes…): the host's grade, its capacity, no Essence.
    const host = isSubRow(g) ? (gearLines.find((l) => l.row.id === g.target && l.file === 'cyberware' && l.quote && !l.misfit) as PricedLine | undefined) : undefined;
    if (isSubRow(g)) {
      const [nfr, nen] = itemNames(e.item);
      const problem = host ? hostProblem(host.item, e.item) : null;
      const twice = host && !problem && oncePerHost(e.item) && gearLines.some((l) => l.target?.rowId === host.row.id && l.item?.id === e.item.id && !l.misfit);
      if (!host || problem || twice) {
        if (!host) err('gear', tk('{name}: its implant is no longer in the purchases (or cannot hold it).'), { name: nfr }, { name: nen });
        else if (twice) err('gear', tk('{host} already has {item} (one per limb).'), { host: host.name, item: nfr }, { host: host.item.name, item: nen });
        else err('gear', problem!, { item: nfr, host: host.name }, { item: nen, host: host.item.name });
        gearLines.push({ row: g, item: e.item, file: e.file, name: nfr, misfit: true });
        continue;
      }
    } else if ((e.file === 'cyberware' && needsParent(e.item)) || (e.file === 'gear' && implantOnlyGear(e.item) && !isInImplantRow(g))) {
      // Only exists inside another implant (cyberlimb enhancements and accessories, ocular drone, the Evo Sublime deck…).
      const [nfr, nen] = itemNames(e.item);
      err('gear', tk('{name} only goes into an implant: pick it in « Installed in ».'), { name: nfr }, { name: nen });
      gearLines.push({ row: g, item: e.item, file: e.file, name: nfr, misfit: true });
      continue;
    }
    // Gear in an implant (Chummer <allowgear>): its own price, one matrix device per implant.
    const holder = isInImplantRow(g) ? (gearLines.find((l) => l.row.id === g.target && l.file === 'cyberware' && l.quote) as PricedLine | undefined) : undefined;
    if (isInImplantRow(g) && (!holder || !canHoldGear(holder.item, e.item) || (isDeviceGear(e.item) && heldDevice.has(holder.row.id)))) {
      const [nfr, nen] = itemNames(e.item);
      if (holder && canHoldGear(holder.item, e.item)) err('gear', tk('{host} already holds a device.'), { host: holder.name }, { host: holder.item.name });
      else err('gear', tk('{name}: its implant is no longer in the purchases (or cannot hold it).'), { name: nfr }, { name: nen });
      gearLines.push({ row: g, item: e.item, file: e.file, name: nfr, misfit: true });
      continue;
    }
    if (holder && isDeviceGear(e.item)) heldDevice.add(holder.row.id);
    let q: Quote | null = null;
    try {
      q = rules.quote ? rules.quote(e.item, { rating: g.rating, grade: ware ? (host ? host.quote.grade : g.grade) || 'standard' : undefined }) : null;
    } catch {
      q = null;
    }
    if (!q) {
      gearLines.push({ row: g, item: e.item, file: e.file, name: e.item.nameFr || e.item.name, missing: !rules.quote });
      continue;
    }
    const name = e.item.nameFr || e.item.name;
    // A skillsoft is one chip for one skill, picked with it (SR5 p. 442).
    const softK = e.file === 'gear' ? softKind(e.item) : null;
    if (softK) {
      if (!g.choice) err('gear', tk('{name}: choose its skill.'), { name }, { name: e.item.name });
      else if (softK === 'active' && (!(SKILL_BY_ID as Record<string, unknown>)[g.choice] || isMagicSkill(g.choice))) err('gear', tk('{name}: an activesoft is an active skill, not a Magic or Resonance one.'), { name }, { name: e.item.name });
    }
    const one = !!host || (!!holder && isDeviceGear(e.item)) || !!softK;
    // In a host: no Essence, except what adds to the parent's when the parent pays Essence (a clip port on a lone cybergun).
    const subEss = host ? (addsToParentEssence(e.item) && (host.essence || 0) > 0 ? round3(q.essence || 0) : 0) : null;
    const line: PricedLine = { row: g, item: e.item, file: e.file, name, quote: q, qty: one ? 1 : g.qty, total: q.unitCost * (one ? 1 : g.qty), essence: ware ? (subEss ?? round3((q.essence || 0) * g.qty)) : 0 };
    if (holder) line.target = { rowId: holder.row.id, name: holder.name };
    let relative = false;
    if (host) {
      const need = wareCapacity(rules.evalFormula, e.item, q.rating);
      line.target = { rowId: host.row.id, name: host.name };
      line.capacity = need;
      // Capacity: the host's own (cybereyes, cyberlimb), or — cybergun accessories — the capacity host of the cybergun.
      const grand = !hasOwnCapacity(host.item) && addsToParentCapacity(e.item) && host.target ? (gearLines.find((l) => l.row.id === host.target!.rowId) as PricedLine | undefined) : undefined;
      const capHost = hasOwnCapacity(host.item) ? host : grand && hasOwnCapacity(grand.item) ? grand : undefined;
      if (capHost) {
        const cap = wareCapacity(rules.evalFormula, capHost.item, capHost.quote.rating);
        const used = hostUsed.get(capHost.row.id) || 0;
        if (need > 0 && used + need > cap) {
          err('gear', tk('Not enough capacity in {host}: {need} needed, {free} free.'), { host: capHost.name, need, free: Math.max(0, cap - used) }, { host: capHost.item.name, need, free: Math.max(0, cap - used) });
          line.misfit = true;
        } else {
          hostUsed.set(capHost.row.id, used + need);
          if (capHost !== host) host.capacity = (host.capacity || 0) + need;
        }
      }
      // Cyberlimb customization: up to the metatype's natural maximum (SR5 p. 456).
      const attr = customizes(e.item);
      if (attr && (q.rating || 0) > metaMax(data, attr as MetaAttrKey)) {
        err('gear', tk('{name}: rating {rating} above the natural maximum ({max}).'), { name, rating: q.rating, max: metaMax(data, attr as MetaAttrKey) }, { name: e.item.name });
        line.misfit = true;
      }
      // « +N » availability (Chrome Flesh p. 86-89, customization): added to the host's, which is checked again.
      if (e.item.availRelative && !line.misfit) {
        relative = true;
        const before = host.quote.availValue;
        const legality = [host.quote.legality, q.legality].includes('F') ? 'F' : [host.quote.legality, q.legality].includes('R') ? 'R' : '';
        const value = before + q.availValue;
        host.quote = { ...host.quote, availValue: value, avail: `${value}${legality}`, legality };
        if (before <= LIMITS.maxAvail && value > LIMITS.maxAvail) gmLimit(host.row, tk('{name}: availability {avail} above {max} (creation).'), tk('{name}: availability {avail}, GM exception.'), { name: host.name, avail: host.quote.avail, max: LIMITS.maxAvail }, { name: host.item.name });
      }
    }
    gearLines.push(line);
    gearCost += line.total!;
    essenceCost += line.essence!;
    const en = { name: e.item.name };
    // In a host: the grade is the host's, checked on its own row.
    if (!relative && q.availValue > LIMITS.maxAvail) gmLimit(g, tk('{name}: availability {avail} above {max} (creation).'), tk('{name}: availability {avail}, GM exception.'), { name, avail: q.avail, max: LIMITS.maxAvail }, en);
    if (ware && !host && q.grade && !CREATION_GRADES.includes(q.grade)) gmLimit(g, tk('{name}: grade {grade} is not allowed at creation (standard, alpha or used).'), tk('{name}: grade {grade}, GM exception.'), { name, grade: q.grade }, en);
    if (e.item.costRange) warn('gear', tk('{name}: variable price, the GM will set the amount.'), { name }, en);
  }
  // A cyberdeck / commlink implant is only the housing: the device goes in it (SR5 p. 451-452).
  for (const l of gearLines) {
    if (l.file === 'cyberware' && l.quote && !l.misfit && holdsDevice(l.item) && !heldDevice.has(l.row.id)) {
      warn('gear', tk('{name}: no device inside yet (buy a cyberdeck or commlink and install it in it).'), { name: l.name }, { name: l.item!.name });
    }
  }
  essenceCost = round3(essenceCost);
  const essence = round3(6 - essenceCost);
  if (essence <= 0) err('gear', tk('Essence {ess}: this character would not survive their implants.'), { ess: essence });
  const lossFromEss = Math.max(0, Math.ceil(6 - essence - 1e-9));
  final.ESS = essence;
  if (awakened || emerged) {
    const k = awakened ? 'MAG' : 'RES';
    if (lossFromEss > 0) {
      final[k] = Math.max(0, final[k] - lossFromEss);
      if (final[k] <= 0) err('gear', tk('{attr} reduced to 0 by Essence loss: the character loses their abilities.'), { attr: A(k) });
      else warn('gear', k === 'MAG' ? tk('Essence loss reduces Magic by {n} ({value} effective).') : tk('Essence loss reduces Resonance by {n} ({value} effective).'), { n: lossFromEss, value: final[k] });
    }
  }

  // ---- Skills
  const [skillPoints, groupPoints] = SKILL_POINTS[P.skills] || [0, 0];
  const freeCfg = mrow?.skills || null;
  const freeGroupCfg = mrow?.group || null;
  const freeSkillIds = freeCfg ? data.magic.freeSkills.slice(0, freeCfg.n) : [];
  const freeGroupId = freeGroupCfg ? data.magic.freeGroup || '' : '';
  if (freeCfg) {
    if (freeSkillIds.length < freeCfg.n) warn('magic', fr(freeCfg.n, tk('Pick your free skill (rating {r}).'), tk('Pick your {n} free skills (rating {r}).')), { n: freeCfg.n, r: freeCfg.rating });
    for (const id of freeSkillIds) {
      const def = SKILL_BY_ID[id];
      const okCat = freeCfg.cat === 'active' ? def.cat !== 'magic' && def.cat !== 'resonance' : def.cat === freeCfg.cat;
      if (!okCat) err('magic', tk('{skill} cannot be a free skill of this type.'), { skill: SK(def) });
    }
    if (new Set(freeSkillIds).size !== freeSkillIds.length) err('magic', tk('Free skills must be different.'));
  }
  if (freeGroupCfg) {
    if (!freeGroupId) warn('magic', tk('Pick your free magical skill group (rating {r}).'), { r: freeGroupCfg.rating });
    else if (freeGroupId !== aspectGroup(data.magic.aspect)) err('magic', tk('The free group must be your aspect’s ({aspect}).'), { aspect: { t: ASPECTS[aspectGroup(data.magic.aspect)] } });
  }

  let skillSpent = 0;
  let groupSpent = 0;
  let skillKarma = 0;
  let specKarma = 0;
  let groupKarma = 0;
  const groupRating: Record<string, number> = {};
  for (const g of data.groups) {
    const free = g.id === freeGroupId ? freeGroupCfg!.rating : 0;
    const rating = free + g.points + g.karma;
    groupSpent += g.points;
    groupKarma += karmaSteps(free + g.points, rating, 5);
    groupRating[g.id] = rating;
    if (rating > LIMITS.groupMax) err('skills', tk('{group} group {rating}: maximum {max} at creation.'), { group: GRP(g.id), rating, max: LIMITS.groupMax });
    const members = SKILLS.filter((s) => s.group === g.id);
    if (members.some((s) => !skillAllowed(data, s.id))) err('skills', tk('{group} group: not available to {type} characters.'), { group: GRP(g.id), type: MT(mtype) });
  }
  if (freeGroupId && !groupRating[freeGroupId]) groupRating[freeGroupId] = freeGroupCfg!.rating;
  const aptitude = qualityChoice(data, ctx, /^Aptitude$/);
  const skillRows: SkillRow[] = [];
  /** Groups bought at creation that a member's karma or specialization broke (not listed on the character). */
  const brokenGroups = new Set<string>();
  const seenSkills = new Set();
  const allSkillIds = new Set([...data.skills.map((s) => s.id), ...freeSkillIds]);
  for (const id of allSkillIds) {
    const s = data.skills.find((x) => x.id === id) || { id, points: 0, karma: 0, spec: '', specKarma: false };
    if (seenSkills.has(id)) continue;
    seenSkills.add(id);
    const def = SKILL_BY_ID[id];
    const free = freeSkillIds.includes(id) ? freeCfg!.rating : 0;
    const grp = def.group && groupRating[def.group] ? groupRating[def.group] : 0;
    const base = Math.max(free, grp);
    const rating = base + s.points + s.karma;
    skillSpent += s.points;
    skillKarma += karmaSteps(base + s.points, rating, 2);
    if (s.spec) {
      if (s.specKarma) specKarma += 7;
      else skillSpent += 1;
    }
    const max = aptitude === id ? 7 : LIMITS.skillMax;
    if (rating > max) err('skills', aptitude === id ? tk('{skill} {rating}: maximum {max} at creation.') : tk('{skill} {rating}: maximum {max} at creation (7 with the Aptitude quality).'), { skill: SK(def), rating, max });
    // A skill of a group bought at creation (SR5 p. 89): skill points can't raise it (the group can't be broken in step 5);
    // karma can (step 7), and so can a specialization paid with karma: either breaks the group. Chummer's defaults agree
    // (data/settings.xml: usepointsonbrokengroups False, strict skill groups off).
    if (grp && s.points) err('skills', tk('{skill} belongs to the {group} group: skill points cannot raise it at creation, karma can (it breaks the group).'), { skill: SK(def), group: GRP(def.group as string) });
    if (grp && s.spec && !s.specKarma) err('skills', tk('{skill} belongs to the {group} group: its specialization costs 7 karma (it breaks the group).'), { skill: SK(def), group: GRP(def.group as string) });
    if (grp && (s.karma || s.spec)) brokenGroups.add(def.group as string);
    if (!skillAllowed(data, id)) err('skills', tk('{skill}: not available to {type} characters.'), { skill: SK(def), type: MT(mtype) });
    if (s.spec && rating < 1) err('skills', tk('{skill}: a specialization needs at least 1 point in the skill.'), { skill: SK(def) });
    if (rating > 0) skillRows.push({ id, name: def.fr, attr: def.attr, group: def.group || '', rating, spec: s.spec, free, fromGroup: grp });
  }
  // Group-only skills (bought through the group)
  for (const [gid, r] of Object.entries(groupRating)) {
    if (!(r > 0)) continue;
    for (const def of SKILLS.filter((x) => x.group === gid)) {
      if (seenSkills.has(def.id)) continue;
      skillRows.push({ id: def.id, name: def.fr, attr: def.attr, group: gid, rating: r, spec: '', free: 0, fromGroup: r });
    }
  }
  if (skillSpent > skillPoints) err('skills', tk('Skill points: {spent} spent out of {total} available.'), { spent: skillSpent, total: skillPoints });
  if (groupSpent > groupPoints) err('skills', tk('Skill group points: {spent} spent out of {total} available.'), { spent: groupSpent, total: groupPoints });
  if (P.skills && skillSpent < skillPoints) {
    const n = skillPoints - skillSpent;
    warn('skills', fr(n, tk('{n} skill point unspent.'), tk('{n} skill points unspent.')), { n });
  }
  if (P.skills && groupSpent < groupPoints) {
    const n = groupPoints - groupSpent;
    warn('skills', fr(n, tk('{n} skill group point unspent.'), tk('{n} skill group points unspent.')), { n });
  }
  if (aptitude && !SKILL_BY_ID[aptitude]) warn('qualities', tk('Aptitude: pick the skill it applies to.'));
  const topSkills = skillRows.filter((s) => s.rating >= 7);
  if (topSkills.length > 1) err('skills', tk('Only one skill can reach 7 (Aptitude).'));

  // ---- Knowledge (free points = (INT + LOG) × 2, natural values)
  const knowledgePoints = (final.INT + final.LOG) * 2;
  let knowledgeSpent = 0;
  let knowledgeKarma = 0;
  let natives = 0;
  for (const k of data.knowledge) {
    if (!k.name.trim()) warn('contacts', tk('A knowledge skill has no name.'));
    if (k.native) {
      natives++;
      continue;
    }
    const r = k.points + k.karma;
    knowledgeSpent += k.points + (k.spec ? 1 : 0);
    knowledgeKarma += karmaSteps(k.points, r, 1);
    const kname = k.name || { t: tk('Knowledge') };
    if (r > LIMITS.knowledgeMax) err('contacts', tk('{name} {rating}: maximum {max} at creation.'), { name: kname, rating: r, max: LIMITS.knowledgeMax });
    if (r < 1) warn('contacts', tk('{name}: rating 0, it will be ignored.'), { name: kname });
  }
  const maxNatives = hasQualityEn(data, ctx, /^Bilingual$/) ? 2 : 1;
  if (!natives) warn('contacts', tk('Set the character’s native language (free).'));
  if (natives > maxNatives) err('contacts', maxNatives === 2 ? tk('{n} native languages: two maximum with Bilingual.') : tk('{n} native languages: only one (two with the Bilingual quality).'), { n: natives });
  if (knowledgeSpent > knowledgePoints) err('contacts', tk('Knowledge points: {spent} spent out of {total} available (INT + LOG) × 2.'), { spent: knowledgeSpent, total: knowledgePoints });

  // ---- Qualities
  let positive = 0;
  let negative = 0;
  const qualityRows: Array<NonNullable<ReturnType<typeof qualityData>> & { level: number; cost: number; choice: string; notes: string; catalogId: string }> = [];
  const seenQ = new Set();
  for (const q of data.qualities) {
    const info = qualityData(ctx, q);
    if (!info) {
      if (ctx.lookup) err('qualities', tk('{name}: not found in the catalog.'), { name: q.name || { t: tk('Quality') } });
      continue;
    }
    const qen = { name: info.en };
    if (MAGIC_QUALITY_NAMES.has(info.en)) {
      err('qualities', tk('{name} comes from the Magic priority: do not buy it as a quality.'), { name: info.name }, qen);
      continue;
    }
    if (seenQ.has(q.catalogId)) err('qualities', tk('{name} is taken twice.'), { name: info.name }, qen);
    seenQ.add(q.catalogId);
    const level = Math.min(q.level, info.maxLevels);
    if (q.level > info.maxLevels) warn('qualities', tk('{name}: level lowered to {max}.'), { name: info.name, max: info.maxLevels }, qen);
    const cost = info.karma * level;
    if (info.positive) positive += cost;
    else negative += cost;
    qualityRows.push({ ...info, level, cost, choice: q.choice, notes: q.notes, catalogId: q.catalogId });
  }
  if (positive > LIMITS.positiveQualities) err('qualities', tk('Positive qualities: {n} karma (maximum {max}).'), { n: positive, max: LIMITS.positiveQualities });
  if (negative > LIMITS.negativeQualities) err('qualities', tk('Negative qualities: {n} karma (maximum {max}).'), { n: negative, max: LIMITS.negativeQualities });
  if (qualityRows.some((q) => q.en === 'Exceptional Attribute' && !(CORE_ATTRS as string[]).concat(['MAG', 'RES']).includes(q.choice))) warn('qualities', tk('Exceptional Attribute: pick the attribute it applies to.'));

  // ---- Martial arts (Run & Gun p. 128): one style at creation, its first technique included in the style's karma,
  // each further technique 5 karma, 5 techniques at most (27 karma for a 7-karma style).
  let martialKarma = 0;
  let martial: MartialChoice | null = null;
  if (data.martialArt) {
    const e = ctx.lookup ? ctx.lookup(data.martialArt.catalogId) : null;
    if (!e || e.file !== 'martialarts') {
      if (ctx.lookup) err('martial', tk('Martial art style not found in the catalog.'));
    } else {
      const st = (e.item.stats || {}) as Partial<MartialArtStats>;
      const all: MartialChoice['techniques'] = Array.isArray(st.techniques) ? st.techniques : [];
      if (ADEPT_STYLES.has(e.item.name) && mtype !== 'adept' && mtype !== 'mystic') err('martial', tk('{name} is for adepts and mystic adepts.'), { name: e.item.nameFr || e.item.name }, { name: e.item.name });
      const techniques = data.martialArt.techniques.map((id) => all.find((x) => x.id === id)).filter((x): x is MartialArtCatalogTechnique => !!x);
      if (techniques.length < data.martialArt.techniques.length) err('martial', tk('{name}: a technique is not part of this style.'), { name: e.item.nameFr || e.item.name }, { name: e.item.name });
      if (!techniques.length) warn('martial', tk('{name}: pick the technique that comes with the style.'), { name: e.item.nameFr || e.item.name }, { name: e.item.name });
      if (techniques.length > LIMITS.martialTechniques) err('martial', tk('{n} techniques: {max} at most at creation.'), { n: techniques.length, max: LIMITS.martialTechniques });
      const styleKarma = Number(st.karma) || LIMITS.martialStyleKarma;
      const techKarma = Number(st.techniqueKarma) || LIMITS.martialTechniqueKarma;
      martialKarma = styleKarma + Math.max(0, techniques.length - 1) * techKarma;
      martial = { item: e.item, name: e.item.nameFr || e.item.name, techniques, karma: martialKarma };
    }
  }

  // ---- Spells / powers / complex forms
  const effMAG = awakened ? final.MAG : 0;
  const canCast = mtype === 'magician' || mtype === 'mystic' || (mtype === 'aspected' && aspectGroup(data.magic.aspect) === 'sorcery');
  const freeSpells = mrow?.spells || 0;
  const spellRows: Array<{ catalogId: string; item: CatalogItem; name: string } & ReturnType<typeof spellInfo>> = [];
  for (const s of data.spells) {
    const e = lookup(s.catalogId);
    if (!e || e.file !== 'spells') {
      if (ctx.lookup) err('magic', tk('Spell “{name}” not found in the catalog.'), { name: s.name || '?' });
      continue;
    }
    spellRows.push({ catalogId: s.catalogId, item: e.item, name: e.item.nameFr || e.item.name, ...spellInfo(e.item) });
  }
  if (spellRows.length && !canCast) err('magic', tk('Spells are not available to {type} characters.'), { type: MT(mtype) });
  if (new Set(spellRows.map((s) => s.catalogId)).size !== spellRows.length) err('magic', tk('The same spell is taken twice.'));
  const extraSpells = Math.max(0, spellRows.length - freeSpells);
  if (canCast && spellRows.length > effMAG * 2) err('magic', tk('{n} spells: maximum Magic × 2 = {max} at creation.'), { n: spellRows.length, max: effMAG * 2 });
  if (canCast && spellRows.length < freeSpells) {
    const n = freeSpells - spellRows.length;
    warn('magic', fr(n, tk('{n} free spell not chosen.'), tk('{n} free spells not chosen.')), { n });
  }

  const hasPowers = mtype === 'adept' || mtype === 'mystic';
  const ppTotal = mtype === 'adept' ? effMAG : mtype === 'mystic' ? data.magic.ppKarma : 0;
  if (mtype === 'mystic' && data.magic.ppKarma > effMAG) err('magic', tk('Power points bought ({n}): Magic maximum ({max}).'), { n: data.magic.ppKarma, max: effMAG });
  if (mtype !== 'mystic' && data.magic.ppKarma) warn('magic', tk('Only mystic adepts buy power points.'));
  let ppSpent = 0;
  const powerRows: Array<{ catalogId: string; item: CatalogItem; name: string; level: number | undefined; pp: number; choice: string }> = [];
  for (const p of data.powers) {
    const e = lookup(p.catalogId);
    if (!e || e.file !== 'powers') {
      if (ctx.lookup) err('magic', tk('Power “{name}” not found in the catalog.'), { name: p.name || '?' });
      continue;
    }
    const info = powerInfo(e.item);
    const maxLevel = info.levels ? Math.min(info.maxLevel || 99, Math.max(1, effMAG)) : 1;
    const level = info.levels ? Math.max(1, p.level) : 1;
    if (info.levels && level > maxLevel) err('magic', tk('{name} level {level}: maximum {max}.'), { name: e.item.nameFr || e.item.name, level, max: maxLevel }, { name: e.item.name });
    const pp = round2(info.pp * level + info.extraPP);
    ppSpent += pp;
    powerRows.push({ catalogId: p.catalogId, item: e.item, name: e.item.nameFr || e.item.name, level: info.levels ? level : undefined, pp, choice: p.choice });
  }
  ppSpent = round2(ppSpent);
  if (powerRows.length && !hasPowers) err('magic', tk('Adept powers are not available to {type} characters.'), { type: MT(mtype) });
  if (hasPowers && ppSpent > ppTotal) err('magic', tk('Powers: {spent} PP spent out of {total} available.'), { spent: ppSpent, total: ppTotal });

  const freeForms = mrow?.forms || 0;
  const formRows = data.complexForms.map((f) => COMPLEX_FORM_BY_ID[f.formId]).filter(Boolean);
  if (formRows.length && !emerged) err('magic', tk('Only technomancers know complex forms.'));
  if (new Set(formRows.map((f) => f.id)).size !== formRows.length) err('magic', tk('The same complex form is taken twice.'));
  const extraForms = emerged ? Math.max(0, formRows.length - freeForms) : 0;
  if (emerged && formRows.length > final.LOG) err('magic', tk('{n} complex forms: Logic maximum ({max}).'), { n: formRows.length, max: final.LOG });
  if (awakened && !data.magic.tradition && mtype !== 'adept') warn('magic', tk('Pick a magical tradition.'));

  // ---- Contacts
  const contactKarmaFree = final.CHA * 3;
  const contactKarmaUsed = data.contacts.reduce((s, c) => s + c.connection + c.loyalty, 0);
  const contactOverflow = Math.max(0, contactKarmaUsed - contactKarmaFree);
  for (const c of data.contacts) if (!c.name.trim()) warn('contacts', tk('A contact has no name.'));

  // ---- Nuyen
  const resources = RESOURCES[P.resources] || 0;
  const fromKarma = data.karmaToNuyen * LIMITS.nuyenPerKarma;
  let lifestyleCost = 0;
  let lifestyle: ChargenLifestyle | null = null;
  if (data.lifestyle) {
    const e = lookup(data.lifestyle.catalogId);
    if (!e || e.file !== 'lifestyles') {
      if (ctx.lookup) err('gear', tk('Lifestyle not found in the catalog.'));
    } else {
      const mult = LIFESTYLE_MULT[data.metatype] || 1;
      const monthly = Math.round((Number(e.item.cost) || 0) * mult);
      lifestyleCost = monthly * data.lifestyle.months;
      const st = stats(e.item);
      lifestyle = { item: e.item, name: e.item.nameFr || e.item.name, monthly, months: data.lifestyle.months, dice: Number(st.startingDice) || 0, multiplier: Number(st.startingMultiplier) || 0 };
    }
  } else warn('gear', tk('Pick a lifestyle (at least one month paid).'));
  const nuyenTotal = resources + fromKarma;
  const nuyenSpent = gearCost + lifestyleCost;
  const nuyenLeft = nuyenTotal - nuyenSpent;
  if (nuyenLeft < 0) err('gear', tk('Budget exceeded by {nuyen}¥.'), { nuyen: Math.abs(nuyenLeft) });
  const nuyenKept = Math.max(0, Math.min(LIMITS.keptNuyen, nuyenLeft));
  if (nuyenLeft > LIMITS.keptNuyen) warn('gear', tk('{nuyen}¥ will be lost (5,000¥ kept at most).'), { nuyen: nuyenLeft - LIMITS.keptNuyen });

  // ---- Karma
  const karmaBase = LIMITS.karma + int(settings.startingKarmaBonus, 0, -100, 1000);
  const karmaTotal = karmaBase + negative;
  const karmaParts = {
    qualities: positive,
    martialArts: martialKarma,
    attributes: attrKarma,
    skills: skillKarma,
    specializations: specKarma,
    groups: groupKarma,
    knowledge: knowledgeKarma,
    spells: extraSpells * 5,
    forms: extraForms * 4,
    powerPoints: mtype === 'mystic' ? data.magic.ppKarma * 5 : 0,
    contacts: contactOverflow,
    nuyen: data.karmaToNuyen,
    metavariant: metavariantKarma,
  };
  const karmaSpent = Object.values(karmaParts).reduce((a, b) => a + b, 0);
  const karmaLeft = karmaTotal - karmaSpent;
  if (karmaLeft < 0) err('qualities', tk('Karma exceeded: {spent} spent out of {total} available.'), { spent: karmaSpent, total: karmaTotal });
  if (karmaLeft > LIMITS.keptKarma) warn('summary', tk('{n} karma left: only {kept} will be kept.'), { n: karmaLeft, kept: LIMITS.keptKarma });
  if (data.karmaToNuyen > LIMITS.karmaToNuyenMax) err('gear', tk('Karma → nuyen conversion: {max} karma maximum.'), { max: LIMITS.karmaToNuyenMax });

  return {
    data,
    budgets: { attrPoints, specialPoints, skillPoints, groupPoints, knowledgePoints, contactKarma: contactKarmaFree, freeSpells, freeForms, powerPoints: ppTotal },
    spent: { attrPoints: attrPointsSpent, specialPoints: specialSpent, skillPoints: skillSpent, groupPoints: groupSpent, knowledgePoints: knowledgeSpent, contactKarma: contactKarmaUsed, spells: spellRows.length, forms: formRows.length, powerPoints: ppSpent },
    attrs,
    final,
    essence,
    essenceCost,
    magic: { type: mtype, row: mrow, awakened, emerged, canCast, hasPowers, freeSkillIds, freeGroupId, effMAG, lossFromEss },
    skills: skillRows.sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name, 'fr')),
    groups: groupRating,
    brokenGroups: [...brokenGroups],
    qualities: qualityRows,
    martial,
    spells: spellRows,
    powers: powerRows,
    forms: formRows,
    gearLines,
    lifestyle,
    karma: { base: karmaBase, negative, total: karmaTotal, parts: karmaParts, spent: karmaSpent, left: karmaLeft, kept: Math.max(0, Math.min(LIMITS.keptKarma, karmaLeft)) },
    nuyen: { resources, fromKarma, gear: gearCost, lifestyle: lifestyleCost, total: nuyenTotal, spent: nuyenSpent, left: nuyenLeft, kept: nuyenKept },
    errors,
    warnings,
    ok: errors.length === 0,
  };
}

/** Errors / warnings grouped by step id (issue objects { text, key, params, en }). */
export function issuesByStep(result: { errors?: ChargenIssue[]; warnings?: ChargenIssue[] } | null | undefined): Record<string, { errors: ChargenIssue[]; warnings: ChargenIssue[] }> {
  const out: Record<string, { errors: ChargenIssue[]; warnings: ChargenIssue[] }> = {};
  for (const s of STEPS) out[s.id] = { errors: [], warnings: [] };
  for (const e of result?.errors || []) (out[e.step] || out.summary).errors.push(e);
  for (const w of result?.warnings || []) (out[w.step] || out.summary).warnings.push(w);
  return out;
}

/**
 * Text of a validation issue in a language. tr = the client's t() (fill() by default), lang = 'fr'|'en',
 * fmtNumber formats nuyen params. A plain string (older data) is returned as-is.
 */
export function issueText(
  issue: ChargenIssue | string | null | undefined,
  i18n: { t?: (key: string, params?: I18nParams) => string; lang?: string; fmtNumber?: (n: number) => string } = {},
): string {
  if (!issue) return '';
  if (typeof issue === 'string') return issue;
  if (!issue.key) return issue.text || '';
  const tr = i18n.t || fill;
  const params: I18nParams = { ...(issue.params || {}), ...(i18n.lang === 'en' && issue.en ? issue.en : {}) };
  if (i18n.fmtNumber) for (const k of NUYEN_PARAMS) if (typeof params[k] === 'number') params[k] = i18n.fmtNumber(params[k] as number);
  return tr(issue.key, params);
}

// ---------------------------------------------------------------------------
// Actor building
// ---------------------------------------------------------------------------
function evalAt(rules: ChargenRules, f: Formula | null | undefined, rating?: number | null): number {
  if (typeof f === 'number') return f;
  try {
    // A missing evalFormula throws here: 0, like an unparsable formula.
    return Math.round(rules.evalFormula!(f as string, { Rating: rating ?? 1 }));
  } catch {
    return 0;
  }
}

/** Same recording format as server/lib/augment.js applyBonus: returns what was applied ({ attributes, initiativeDice, initiative }). */
function applyBonusPure(actor: ChargenActor, bonus: CatalogBonus | null | undefined, rating: number | null | undefined, rules: ChargenRules): ItemBonus | undefined {
  if (!bonus || !rules.evalFormula) return undefined;
  const applied: ItemBonus = {};
  for (const [key, f] of Object.entries(bonus.attributes || {})) {
    const k = key as AttrKey;
    const v = evalAt(rules, f, rating);
    if (!v) continue;
    actor.augmented = actor.augmented || {};
    actor.augmented[k] = (Number(actor.augmented[k]) || 0) + v;
    if (!actor.augmented[k]) delete actor.augmented[k];
    (applied.attributes = applied.attributes || {})[k] = v;
  }
  if (bonus.initiativeDice) {
    const v = evalAt(rules, bonus.initiativeDice, rating);
    if (v) {
      actor.initiative = actor.initiative || { dice: 1, bonus: 0 };
      actor.initiative.dice = Math.max(1, Math.min(5, (Number(actor.initiative.dice) || 1) + v));
      applied.initiativeDice = v;
    }
  }
  if (bonus.initiative) {
    const v = evalAt(rules, bonus.initiative, rating);
    if (v) {
      actor.initiative = actor.initiative || { dice: 1, bonus: 0 };
      actor.initiative.bonus = (Number(actor.initiative.bonus) || 0) + v;
      applied.initiative = v;
    }
  }
  return Object.keys(applied).length ? applied : undefined;
}

/** Weapon accessory sub-item (same shape as the shop's): catalog entry from ctx.lookup(inc.id) when known. */
function accessoryFrom(
  makeId: (prefix: string) => string,
  ctx: ChargenCtx,
  inc: { id?: string; name: string },
  extra: Partial<Accessory> = {},
  known: CatalogItem | null = null,
): Accessory {
  const accItem = known || (inc.id && ctx.lookup ? ctx.lookup(inc.id)?.item : null);
  const a: Accessory = { id: makeId('acc'), ...(accItem || inc.id ? { catalogId: accItem?.id || inc.id } : {}), name: accItem?.name || inc.name, mount: '', cost: 0, avail: accItem?.avail || '' };
  if (accItem?.nameFr) a.nameFr = accItem.nameFr;
  const effects = accItem && ctx.rules?.accessoryEffects ? ctx.rules.accessoryEffects(accItem) : {};
  if (Object.keys(effects).length) a.effects = effects;
  const accStats = stats(accItem);
  if (Array.isArray(accStats.extraMount) && accStats.extraMount.length) a.extraMount = [...accStats.extraMount];
  return Object.assign(a, extra);
}

function weaponFrom(makeId: (prefix: string) => string, name: string, category: string, st: CatStats | CatalogWeaponProfile, extra: Partial<Weapon> = {}): Weapon {
  return {
    id: makeId('wpn'),
    name,
    category: category || '',
    kind: st.type === 'melee' ? 'melee' : 'ranged',
    skill: st.skill || (st.type === 'melee' ? 'clubs' : 'pistols'),
    accuracy: st.accuracy ?? '',
    damage: st.damage || '',
    ap: st.ap ?? 0,
    mode: st.mode || '',
    rc: st.rc ?? 0,
    ammo: st.ammo || '',
    reach: st.reach || 0,
    ...extra,
  };
}

/**
 * Build an Actor (ARCHITECTURE.md schema, without `id`) from a draft. ctx as for compute(), plus:
 *   opts: { makeId(prefix), type: 'pc'|'npc', now, player }
 * Returns { actor, result } (result = compute()).
 */
export function buildActor(rawData: unknown, ctx: ChargenCtx = {}, opts: BuildActorOptions = {}): { actor: ChargenActor; result: ChargenResult } {
  const result = compute(rawData, ctx);
  const data = result.data;
  const rules: ChargenRules = ctx.rules || {};
  let n = 0;
  const makeId = opts.makeId || ((p: string) => `${p}_${Date.now().toString(36)}${(n++).toString(36)}`);
  const type = opts.type === 'npc' ? 'npc' : 'pc';
  const tr = opts.t || fill;
  const c = data.concept;
  const name = (c.alias || c.name || tr(tk('New runner'))).trim().slice(0, 80);
  const f = result.final;
  const actor: ChargenActor = {
    type,
    name,
    metatype: data.metatype,
    ...(data.metavariant ? { metavariant: data.metavariant } : {}),
    concept: c.concept,
    color: c.color || (type === 'pc' ? '#3fd6d0' : '#e05c5c'),
    attributes: { BOD: f.BOD, AGI: f.AGI, REA: f.REA, STR: f.STR, WIL: f.WIL, LOG: f.LOG, INT: f.INT, CHA: f.CHA, EDG: f.EDG, ESS: 6 },
    condition: { physical: 0, stun: 0, overflow: 0 },
    edge: { current: f.EDG },
    initiative: { dice: 1, bonus: 0 },
    skills: [],
    skillGroups: [],
    knowledge: [],
    qualities: [],
    powers: [],
    spells: [],
    weapons: [],
    armor: [],
    augmentations: [],
    gear: [],
    vehicles: [],
    contacts: [],
    sins: [],
    karma: result.karma.kept,
    karmaTotal: result.karma.kept,
    nuyen: result.nuyen.kept,
    streetCred: 0,
    notoriety: 0,
    publicAwareness: 0,
    history: [],
  };
  if (c.alias && c.name && c.alias !== c.name) actor.realName = c.name.slice(0, 80);
  if (c.gender) actor.gender = c.gender;
  if (c.age) actor.age = /^\d+$/.test(c.age) ? Number(c.age) : c.age;
  if (c.portrait) actor.portrait = c.portrait;
  if (c.background) actor.bio = c.background;
  if (opts.player || c.player) actor.player = (opts.player || c.player).slice(0, 80);
  if (type === 'npc') actor.npc = { professionalRating: 0, grunt: false, tactics: '', loot: '' };
  const variant = draftMetavariant(data);
  const vis = variant ? variant.vision : METATYPES[data.metatype]?.vision || {};
  actor.vision = {};
  if (vis.lowLight) actor.vision.lowLight = true;
  if (vis.thermo) actor.vision.thermo = true;

  // Magic / resonance (natural value; essence loss applied below with the 'ware)
  const m = result.magic;
  if (m.awakened) actor.attributes.MAG = result.attrs.MAG.value;
  if (m.emerged) actor.attributes.RES = result.attrs.RES.value;

  // Skills: every rated skill materialized (group members too, so skillPool() works); intact groups listed.
  for (const s of result.skills) {
    const sk: Skill = { id: s.id, name: s.name, attr: s.attr, rating: s.rating };
    if (s.group) sk.group = s.group;
    if (s.spec) sk.spec = s.spec;
    actor.skills.push(sk);
  }
  for (const [gid, r] of Object.entries(result.groups)) if (r > 0 && !result.brokenGroups.includes(gid)) actor.skillGroups!.push({ id: gid, rating: r });
  if (!actor.skillGroups!.length) delete actor.skillGroups;

  for (const k of data.knowledge) {
    if (!k.name.trim()) continue;
    if (k.native) {
      actor.knowledge.push({ id: makeId('kn'), name: k.name.trim(), rating: 0, type: 'language', native: true });
      continue;
    }
    const r = k.points + k.karma;
    if (r < 1) continue;
    const kn: KnowledgeSkill = { id: makeId('kn'), name: k.name.trim(), rating: r, type: k.type };
    if (k.spec) kn.spec = k.spec;
    actor.knowledge.push(kn);
  }

  // Qualities: magic type + racial traits (0 karma), then the bought ones.
  const mq = MAGIC_TYPES[m.type]?.quality;
  if (mq) {
    const bits: string[] = [];
    if (data.magic.tradition && m.type !== 'adept') bits.push(fill(tk('Tradition: {name}'), { name: { t: data.magic.tradition } }));
    if (m.type === 'aspected') bits.push(fill(tk('Aspect: {name}'), { name: { t: ASPECTS[aspectGroup(data.magic.aspect)] } }));
    if (data.magic.mentor) bits.push(fill(tk('Mentor: {name}'), { name: data.magic.mentor }));
    actor.qualities.push({ id: makeId('q'), name: mq, karma: 0, positive: true, notes: [fill(tk('Magic/Resonance priority')), ...bits].join(' — ') });
  }
  const racial = fill(tk('Racial trait ({meta})'), { meta: { t: variant ? variant.label : data.metatype } });
  for (const t of metaTraits(data)) actor.qualities.push({ id: makeId('q'), name: t, karma: 0, positive: true, notes: racial });
  // Metavariant qualities (Run Faster): catalog qualities at 0 karma, with their effects.
  for (const vq of variant?.qualities || []) {
    const info = qualityData(ctx, { catalogId: vq.catalogId });
    const level = vq.level || 1;
    const row: Quality = { id: makeId('q'), name: (info?.en || vq.name) + (level > 1 ? ` (${level})` : ''), karma: 0, positive: vq.positive, catalogId: vq.catalogId, notes: [vq.choice ? tr(vq.choice) : '', racial].filter(Boolean).join(' — ') };
    const qb = applyBonusPure(actor, bonusFromEffects(info?.item?.effects, row), level, rules);
    if (qb) row.bonus = qb;
    actor.qualities.push(row);
  }
  for (const q of result.qualities) {
    const notes: string[] = [];
    if (q.choice) {
      const label = ATTR_LABELS[q.choice as AttrKey] ? tr(ATTR_LABELS[q.choice as AttrKey]) : SKILL_BY_ID[q.choice] ? tr(skillKey(q.choice)) : q.choice;
      notes.push(label);
    }
    if (q.notes) notes.push(q.notes);
    const row: Quality = { id: makeId('q'), name: q.name + (q.maxLevels > 1 && q.level > 1 ? ` (${q.level})` : ''), karma: q.positive ? q.cost : -q.cost, positive: q.positive, catalogId: q.catalogId };
    if (notes.length) row.notes = notes.join(' — ');
    // Attribute / initiative bonus of the quality's catalog effects (Lightning Reflexes…), stored like server/lib/augment.js does.
    const qb = applyBonusPure(actor, bonusFromEffects(q.item?.effects, row), 1, rules);
    if (qb) row.bonus = qb;
    actor.qualities.push(row);
  }
  if (data.metatype === 'Troll' && !variant) actor.armor.push({ id: makeId('arm'), name: tk('Dermal armor (troll)'), rating: 1, equipped: true, stack: true, notes: fill(tk('Racial trait')) });

  for (const s of result.spells) {
    const { item, catalogId, name: sname, ...rest } = s;
    actor.spells.push({ id: makeId('sp'), name: sname, ...rest, catalogId });
  }
  for (const p of result.powers) {
    const pw: AdeptPower = { id: makeId('pw'), name: p.name, pp: p.pp, catalogId: p.catalogId };
    if (p.level) pw.level = p.level;
    if (p.choice) {
      pw.notes = p.choice;
      pw.choice = p.choice; // « select… » effects (Improved Physical Attribute, Improved Ability) — shared/modifiers.js
    }
    const bonus = (Array.isArray(p.item?.effects) ? bonusFromEffects(p.item.effects, pw) : null) || stats(p.item).bonus;
    if (bonus) {
      const applied = applyBonusPure(actor, bonus, p.level || 1, rules);
      if (applied) pw.bonus = applied;
    }
    actor.powers.push(pw);
  }
  if (m.type === 'mystic' && data.magic.ppKarma) actor.magic = { initiation: 0, submersion: 0, metamagics: [], echoes: [], extraPP: data.magic.ppKarma };
  if (result.forms.length) {
    actor.complexForms = result.forms.map((fm): ComplexForm => ({ id: makeId('cf'), name: fm.en, duration: fm.duration, fading: fm.fading, target: fm.target, nameEn: fm.en, nameFr: fm.name }));
  }

  // Gear (same item → actor mapping as the shop, server/modules/40-shop.js addLine)
  let device: { rank: number; gear: Gear; st: CatStats; q: Quote } | null = null;
  const built = new Map<string, Weapon | Armor>(); // draft row id → first weapon / armor built from it (upgrade target)
  const builtAug = new Map<string, Augmentation>(); // draft row id → implant built from it (subsystem host)
  const builtVehicle = new Map<string, { v: Vehicle; item: CatalogItem; cost: number }>(); // draft row id → first vehicle built from it
  const DEVICE = rules.DEVICE_GEAR || new Set(['Commlinks', 'Cyberdecks', 'Rigger Command Consoles', 'Cyberterminals']);
  for (const line of result.gearLines) {
    if (!line.quote) continue;
    const { item, file, quote: q, qty } = line as PricedLine;
    const st = stats(item);
    const lname = item.name; // English stored (nameInBothLanguages adds the French)
    const category = item.category || '';
    const listName = rules.targetList ? rules.targetList(file, item) : file === 'weapons' ? 'weapons' : 'gear';
    const base = { catalogId: item.id, paid: q.unitCost };
    if (listName === 'upgrade') continue; // installed below, once every weapon / armor exists
    if (listName === 'weapons') {
      for (let i = 0; i < qty; i++) {
        // Same as a shop purchase: mount points and the accessories delivered with the weapon.
        const w = weaponFrom(makeId, lname, category, st, base);
        if (Array.isArray(st.mounts)) w.mounts = [...st.mounts];
        const included = (st.included || []).map((inc: { id?: string; name: string }) => accessoryFrom(makeId, ctx, inc, { mount: 'Internal', included: true, cost: 0 }));
        if (included.length) w.accessories = included;
        actor.weapons.push(w);
        if (!built.has(line.row.id)) built.set(line.row.id, w);
      }
    } else if (listName === 'armor') {
      for (let i = 0; i < qty; i++) {
        const ar: Armor = { id: makeId('arm'), name: lname, rating: evalAt(rules, st.armor ?? 0, q.rating), equipped: false, ...(st.stack ? { stack: true } : {}), ...(st.capacity !== undefined ? { capacity: evalAt(rules, st.capacity, q.rating) } : {}), ...base };
        actor.armor.push(ar);
        if (!built.has(line.row.id)) built.set(line.row.id, ar);
      }
    } else if (listName === 'augmentations') {
      for (let i = 0; i < qty; i++) {
        const host = line.target ? builtAug.get(line.target.rowId) : undefined;
        // A subsystem (cybereye enhancement…) sits in its host's capacity: no Essence (compute() checked the fit).
        const aug: Augmentation = { id: makeId('aug'), name: lname, kind: st.kind || (file === 'bioware' ? 'bioware' : 'cyberware'), grade: q.grade || 'standard', essence: host ? line.essence || 0 : q.essence || 0, ...base };
        if (host) aug.parentId = host.id;
        if (q.rating) aug.rating = q.rating;
        if (!builtAug.has(line.row.id)) builtAug.set(line.row.id, aug);
        actor.attributes.ESS = round3(actor.attributes.ESS - aug.essence);
        const applied = applyBonusPure(actor, (Array.isArray(item.effects) ? bonusFromEffects(item.effects, aug) : null) || st.bonus, q.rating, rules);
        if (applied) aug.bonus = applied;
        if (st.weapon) actor.weapons.push(weaponFrom(makeId, lname, category, st.weapon, { augId: aug.id, catalogId: item.id }));
        actor.augmentations.push(aug);
        // What the implant comes with (the image link of cybereyes…): under it, free, no Essence.
        for (const inc of builtInSubsystems(item, (id) => ctx.lookup?.(id)?.item)) {
          actor.augmentations.push({ id: makeId('aug'), name: inc.item.name, kind: 'cyberware', grade: aug.grade, essence: 0, catalogId: inc.item.id, paid: 0, parentId: aug.id, included: true, ...(inc.rating ? { rating: inc.rating } : {}) });
        }
      }
    } else if (listName === 'vehicles') {
      for (let i = 0; i < qty; i++) {
        const v: Vehicle = {
          id: makeId('veh'), name: lname, handling: st.handling ?? 0, speed: st.speed ?? 0, accel: st.accel ?? 0, body: st.body ?? 0,
          // Vehicle armor is a number in the catalog (VehicleStats); CatStats also covers armor formulas.
          armor: (st.armor ?? 0) as number, pilot: st.pilot ?? 0, sensor: st.sensor ?? 0, seats: st.seats ?? undefined, notes: category || undefined, ...base,
        };
        actor.vehicles.push(v);
        addFactoryMounts(actor, v, item as never, makeId, ({ id }) => ctx.lookup?.(id)?.item as never);
        if (!builtVehicle.has(line.row.id)) builtVehicle.set(line.row.id, { v, item, cost: q.unitCost });
      }
    } else {
      const per = Number(st.costFor) || 1;
      const isDevice = DEVICE.has(item.category);
      const g: Gear = { id: makeId('gear'), name: lname, category, qty: qty * per, catalogId: item.id, paid: Math.round((q.unitCost / per) * 100) / 100 };
      if (q.rating) g.rating = q.rating;
      // Held by an implant (the cyberdeck in its cyberdeck implant…).
      const holder = line.target ? builtAug.get(line.target.rowId) : undefined;
      if (holder) g.implantId = holder.id;
      // A skillsoft: its skill, slotted (running) from the start (shared/skillsofts.ts).
      const soft = softKind(item);
      if (soft && line.row.choice) {
        g.choice = line.row.choice;
        g.active = true;
      }
      const same = !isDevice && !holder && !soft && actor.gear.find((x) => x.catalogId === item.id && !x.implantId && (x.rating ?? null) === (g.rating ?? null));
      if (same) same.qty += g.qty;
      else actor.gear.push(g);
      if (isDevice && (st.deviceRating !== undefined || st.attributeArray)) {
        const rank = (item.category === 'Cyberdecks' ? 30 : item.category === 'Rigger Command Consoles' ? 20 : 10) + (Number(evalAt(rules, st.deviceRating ?? 0, q.rating)) || 0);
        if (!device || rank > device.rank) device = { rank, gear: g, st, q };
      }
      if (file === 'programs') (actor._programs = actor._programs || []).push(item.name);
    }
  }
  // Weapon accessories / armor mods on their weapon / armor (fit already checked by compute())
  for (const line of result.gearLines) {
    if (!line.upgrade || !line.quote || !line.target || line.misfit) continue;
    const { item, quote: q } = line as PricedLine;
    if (line.file === 'vehiclemods') {
      // Same install as a shop delivery (40-shop installUpgrade): weapon mounts, or a mod with its slots and effects.
      const bv = builtVehicle.get(line.target.rowId);
      if (!bv || !rules.vehicleVars || !rules.vehicleModFit) continue;
      const vehicle = bv.v as unknown as UpgradeSim;
      const vars = rules.vehicleVars(vehicle, bv.item, bv.cost);
      const fit = rules.vehicleModFit(vehicle, bv.item, item, q.rating, vars, {});
      if (fit.problem) continue;
      if (rules.installMount && rules.installMount(vehicle, item, fit, { id: makeId('mod'), cost: q.unitCost, paid: q.unitCost })) continue;
      const m: VehicleMod = { id: makeId('mod'), catalogId: item.id, name: item.name, slots: fit.need, category: item.category || '', cost: q.unitCost, paid: q.unitCost, avail: item.avail || '' };
      if (item.nameFr) m.nameFr = item.nameFr;
      if (q.rating) m.rating = q.rating;
      const effects = rules.vehicleModEffects ? rules.vehicleModEffects(item, q.rating, vars) : {};
      if (Object.keys(effects).length) m.effects = effects as VehicleMod['effects'];
      (bv.v.mods ||= []).push(m);
      continue;
    }
    const parent = built.get(line.target.rowId) as { accessories?: Accessory[]; mods?: ArmorMod[] } | undefined;
    const u = CREATION_UPGRADES[line.file as string];
    if (!parent || !u) continue;
    if (!Array.isArray(parent[u.sub])) parent[u.sub] = [];
    if (line.file === 'accessories') {
      parent.accessories!.push(accessoryFrom(makeId, ctx, { id: item.id, name: item.name }, { mount: (line.mount ?? '') as MountPoint, cost: q.unitCost, paid: q.unitCost, ...(q.rating ? { rating: q.rating } : {}) }, item));
    } else {
      const m: ArmorMod = { id: makeId('mod'), catalogId: item.id, name: item.name, capacity: line.capacity ?? 0, cost: q.unitCost, paid: q.unitCost, avail: item.avail || '' };
      if (item.nameFr) m.nameFr = item.nameFr;
      if (q.rating) m.rating = q.rating;
      const ist = stats(item);
      if (ist.armor) m.effects = { armor: Number(ist.armor) || 0 };
      if (ist.bonus && Object.keys(ist.bonus).length) {
        m.bonus = {};
        for (const [k, v] of Object.entries(ist.bonus)) m.bonus[k as ArmorModBonusKey] = typeof v === 'string' ? evalAt(rules, v, q.rating) : (v as number);
      }
      parent.mods!.push(m);
    }
  }
  // Essence loss → Magic / Resonance loss (1 per started point lost)
  const loss = Math.max(0, Math.ceil(6 - actor.attributes.ESS - 1e-9));
  if (loss) for (const k of ['MAG', 'RES'] as const) if ((actor.attributes[k] as number) > 0) actor.attributes[k] = Math.max(0, (actor.attributes[k] as number) - loss);
  if (device) {
    const st = device.st;
    const arr = Array.isArray(st.attributeArray) ? st.attributeArray : null;
    const dr = evalAt(rules, st.deviceRating ?? 0, device.q.rating);
    actor.matrix = {
      device: device.gear.name,
      rating: dr,
      attack: arr ? arr[0] : st.attack ?? 0,
      sleaze: arr ? arr[1] : st.sleaze ?? 0,
      dataProcessing: arr ? arr[2] : st.dataProcessing ?? dr,
      firewall: arr ? arr[3] : st.firewall ?? dr,
      programs: actor._programs || [],
      gearId: device.gear.id,
    };
  }
  delete actor._programs;
  // Equip the best body armor and every stacking piece.
  const bodies = actor.armor.filter((a) => !a.stack);
  const best = bodies.reduce<Armor | null>((b, a) => (!b || (Number(a.rating) || 0) > (Number(b.rating) || 0) ? a : b), null);
  for (const a of actor.armor) if (a.stack || a === best) a.equipped = true;

  if (result.lifestyle) {
    // Starting lifestyle → lifestyles[0] (see shared/lifestyle.js); the dwarf/troll surcharge is metatypePct (% of the base).
    const it: Partial<CatalogItem> = result.lifestyle.item || {};
    const base = /^Hospitalized/i.test(it.name || '') ? 'Hospitalized' : it.name || 'Medium';
    actor.lifestyles = [{
      id: makeId('ls'), name: result.lifestyle.name, base, ...(it.id ? { catalogId: it.id } : {}), baseCost: Math.round(Number(it.cost) || 0),
      ...(LIFESTYLE_MULT[data.metatype] ? { metatypePct: Math.round((LIFESTYLE_MULT[data.metatype] - 1) * 100) } : {}), monthsPaid: result.lifestyle.months,
      primary: true, qualities: [], monthlyCost: result.lifestyle.monthly, notes: '',
    }];
  }
  if (result.martial) {
    // Same shape as a style learned in play (shared/advancement.ts applyTraining 'martialArt', server/modules/40-shop.ts).
    const it = result.martial.item;
    actor.martialArts = [{
      id: makeId('ma'), catalogId: it.id, name: it.name, ...(it.nameFr ? { nameFr: it.nameFr } : {}), source: it.source, page: it.page, rating: 1,
      techniques: result.martial.techniques.map((x) => ({ id: makeId('tec'), catalogId: x.id, name: x.name, ...(x.nameFr ? { nameFr: x.nameFr } : {}), source: x.source, page: x.page })),
    }];
  }
  for (const k of data.contacts) {
    if (!k.name.trim()) continue;
    const row: Contact = { id: makeId('ct'), name: k.name.trim(), connection: k.connection, loyalty: k.loyalty };
    if (k.notes) row.notes = k.notes;
    actor.contacts.push(row);
  }
  nameInBothLanguages(actor, ctx);
  return { actor, result };
}

/**
 * Catalog names and categories in both languages (itemLabel / categoryLabel): the creator's summary shows this actor without
 * the server's fillItemNames. English is the stored text (shared/names.ts). The stored name may carry a level: « High Pain Tolerance (2) ».
 */
function nameInBothLanguages(actor: ChargenActor, ctx: ChargenCtx): void {
  const lists = [actor.weapons, actor.armor, actor.augmentations, actor.gear, actor.vehicles, actor.qualities, actor.spells, actor.powers, actor.lifestyles, actor.martialArts];
  for (const row of lists.flatMap((l) => (l || []) as ItemBase[])) {
    const item = row.catalogId ? ctx.lookup?.(row.catalogId)?.item : null;
    if (!item) continue;
    const fr = item.nameFr || item.name;
    const suffix = [fr, item.name].map((n) => (row.name.startsWith(n) ? row.name.slice(n.length) : null)).find((s) => s === '' || /^ \(\d+\)$/.test(s || ''));
    if (suffix === undefined || suffix === null) continue;
    row.nameEn ||= item.name + suffix;
    row.nameFr ||= fr + suffix;
    if (item.category) {
      row.categoryEn ||= item.category;
      row.categoryFr ||= item.categoryFr || item.category;
    }
    storeEnglish(row);
  }
  const deck = actor.matrix?.gearId && actor.gear.find((g) => g.id === actor.matrix!.gearId);
  if (deck) actor.matrix!.device = deck.name;
}

/**
 * Short one-line summary for lists: « Ork · Adept · A/B/C/D/E ». Untranslated `name`/`text`; the UI rebuilds them
 * translated from `unnamed`, `metatype`, `magicType`, `concept` (headlineText() client-side).
 */
/** Result of compute(). */
export type ChargenResult = ReturnType<typeof compute>;

export function draftHeadline(data: unknown) {

  const d = normalizeDraft(data);
  const p = d.priorities;
  const letters = COLUMNS.map((k) => p[k] || '·').join('');
  const bits: string[] = [d.metavariant || d.metatype];
  if (d.magic.type !== 'none') bits.push(MAGIC_TYPES[d.magic.type].label);
  if (d.concept.concept) bits.push(d.concept.concept);
  const own = (d.concept.alias || d.concept.name || '').trim();
  return {
    name: own || tk('Unnamed'), unnamed: !own, letters, text: bits.join(' · '),
    metatype: d.metatype, metavariant: d.metavariant, magicType: d.magic.type, concept: d.concept.concept,
  };
}
