// Data model of Shadowrun Table: the table state the server keeps (`ctx.state`), the per-user view a client receives
// (`game`), the catalog files and the server module contract. Type-only: no runtime code, no enums, no namespaces
// (the server runs .ts files with Node's type stripping).
//
// Conventions in this file:
// - Text vs i18n key: fields named `text`, `label`, `name`… hold untranslated text (English source keys; older saves:
//   French text, translated through the legacy key map). `i18n` / `*I18n`
//   fields hold `{ key, params }` (log, history) or `{ t, params }` (messages) that the client translates.
// - Map coordinates are CELLS unless stated otherwise (`metersPerCell` converts); segment walls use fractional cells.
// - Timestamps are milliseconds since the epoch (Date.now()).
// - Shapes come from the module init()/sanitizers in server/modules/*.js and from ARCHITECTURE.md « State shape ».

import type { TableApi } from '../server/lib/tables.ts';
import type { FittingInfo } from './interiors.ts';

// =====================================================================================================================
// Common primitives
// =====================================================================================================================

/** Milliseconds since the epoch (Date.now()). */
export type Timestamp = number;
export type Lang = 'fr' | 'en';
/** 'display': a read-only table display link (shared screen / projector), see « Table displays » below. */
export type Role = 'gm' | 'player' | 'display';
/** A user id: 'gm' for the GM, `usr_…` for players, `display:<id>` for a table display. */
export type UserId = string;
export type ActorId = string;
export type MapId = string;

/** A name in both languages (item names in log / error params, weapon names on attacks). */
export interface BiName {
  fr?: string;
  en?: string;
}

/** A translatable message: English key + params (nested messages allowed). Used by results, `nameI18n`, Matrix `msgs`. */
export interface I18nMessage {
  t: string;
  params?: I18nParams;
}

/** Value of an i18n param (client/i18n/format.js cleanParams): primitives, bilingual names, nested messages, arrays of those. */
export type I18nParamValue = string | number | boolean | null | BiName | I18nMessage | Array<string | number | boolean | null | BiName | I18nMessage>;
export type I18nParams = Record<string, I18nParamValue>;

/** A translatable stored text: English key + params (log entries, actor history, training labels). */
export interface I18nEntry {
  key: string;
  params?: I18nParams;
}

/** Rulebook reference (📖 chip): Chummer book code + PRINTED page. Present on every catalog-backed item and sub-item. */
export interface BookRefFields {
  /** Chummer book code: 'SR5', 'RG', 'CF'… */
  source?: string | null;
  /** Printed page number (not the PDF page). */
  page?: number | null;
}

/** A point in cells (may be fractional). */
export interface Point {
  x: number;
  y: number;
}

// =====================================================================================================================
// Users, config, tables
// =====================================================================================================================

/** A player account of one table (`state.users[id]`). The GM is not stored here (id 'gm'). */
export interface User {
  id: UserId;
  name: string;
  /** sha256 hash of the PIN, or null (no PIN / demo table). Never sent to clients. */
  pin: string | null;
  /** Actors this player controls. */
  characterIds: ActorId[];
  /** The player's own UI language; null/absent = follow the table's. */
  lang?: Lang | null;
  /** Onboarding steps this player finished or closed (welcome tour). */
  onboarding?: OnboardingFlags;
}

/** Onboarding (#206): the GM's getting-started checklist, the players' welcome tour, the tab hints ('hints' set = turned off). */
export type OnboardingKey = 'checklist' | 'tour' | 'hints';
export const ONBOARDING_KEYS: readonly OnboardingKey[] = ['checklist', 'tour', 'hints'];
/** Max tab ids kept in `OnboardingFlags.seen`. */
export const ONBOARDING_SEEN_MAX = 60;
/** Key → when the user finished or closed it (absent = not yet: it may show itself); `seen`: tabs whose hint was shown. */
export type OnboardingFlags = Partial<Record<OnboardingKey, Timestamp>> & { seen?: string[] };

/** The user an action runs for (`ctx.user`), resolved from the session token. */
export interface SessionUser {
  id: UserId;
  role: Role;
  name: string;
  characterIds: ActorId[];
  /** Role 'display' only: id of the display link (`state.displays[id]`). */
  display?: string;
}

/** `view.users[id]`: what every client knows about the players. */
export interface ViewUser {
  id: UserId;
  name: string;
  characterIds: ActorId[];
}

/** `view.me`: the connected user. */
export interface ViewMe {
  id: UserId;
  role: Role;
  name: string;
  characterIds: ActorId[];
  /** Own language choice, null = follow the table (GM: config.gmLang). */
  lang: Lang | null;
  /** Own onboarding flags (GM: config.gmOnboarding). */
  onboarding: OnboardingFlags;
}

/** `state.config` (never sent as is). */
export interface TableConfig {
  gmPassword: string;
  /** Display name of the table (the registry name follows it). */
  campaignName: string;
  /** Table language: default for everyone who did not choose. */
  lang: Lang;
  /** The GM's own UI language (null = the table's). */
  gmLang?: Lang | null;
  /** The GM's onboarding flags (getting-started checklist). */
  gmOnboarding?: OnboardingFlags;
}

/** What the client may know about the table (`Table.info()`). */
export interface TableInfo {
  id: string;
  slug: string;
  name: string;
  lang: Lang;
  /** Public demo table (no passwords, abuse limits, automatic reset). */
  demo?: boolean;
}

/** `view.config`. */
export interface ViewConfig {
  campaignName: string;
  lang: Lang;
  table: TableInfo;
}

export type PackId = 'project-lazarus' | 'blank' | 'demo';

/** Entry of the server registry `<runtime>/server.json` (multi-table hosting). */
export interface TableMeta {
  id: string;
  /** Equal to id, immutable. */
  slug: string;
  name: string;
  createdAt: Timestamp;
  archived: boolean;
  /** Not listed on the table picker. */
  hidden: boolean;
  pack: PackId;
  lang: Lang;
  /** Migrated single-table install (old URLs /uploads/…, docs in ../Shadowrun). */
  legacy?: boolean;
  docsDir?: string;
  demo?: boolean;
  /** When a single-table install was migrated into the multi-table layout. */
  migratedAt?: Timestamp;
}

// =====================================================================================================================
// Log, rolls
// =====================================================================================================================

export type LogKind = 'chat' | 'whisper' | 'roll' | 'system' | 'combat' | 'shop' | 'training' | 'matrix' | 'magic';
/**
 * Log categories across kinds. 'player': a character's own state switches (wireless, PAN mode, Matrix connection, gear
 * on / off), GM only and out of « All », so a player cannot switch and claim it was so all along (server/lib/player-log.ts).
 */
export type LogCategory = 'player';

/** One line of `state.log` (max 600). Display with `logText(entry)`. */
export interface LogEntry {
  id: string;
  ts: Timestamp;
  kind: LogKind;
  userId?: UserId;
  /** Displayed author (character name, 'MJ', 'Combat', 'Progression'…). */
  author: string;
  /** French rendering (filled from `i18n` when omitted on creation). */
  text: string;
  i18n?: I18nEntry;
  /** Translatable author (Matrix: IC / agent names). */
  authorI18n?: I18nEntry;
  /** Recipients of a whisper / private entry ('gm' always included). */
  to?: UserId[];
  /** Hidden from players. */
  gmOnly?: boolean;
  /** GM « Player » filter of Log & dice (always gmOnly). */
  category?: LogCategory;
  roll?: RollRecord;
  /** Matrix entries (kind 'matrix'). */
  matrix?: MatrixLogInfo;
  /** Magic entries (kind 'magic'). */
  magic?: MagicLogInfo;
  /** Healing entries (34-heal: natural recovery rolls). */
  heal?: HealLogInfo;
  /** A system entry of `edge/spend` (client roll drama plays the Edge sting). */
  edgeSpend?: { actorId: ActorId };
}

/** Result of `rollDice()` (shared/sr5.js). */
export interface RollResult {
  pool: number;
  /** Faces of the base dice (1–6). */
  dice: number[];
  /** Rule of Six re-rolls (Push the Limit). */
  extra: number[];
  hits: number;
  rawHits: number;
  ones: number;
  glitch: boolean;
  critGlitch: boolean;
  limit: number | null;
  limited: boolean;
}

/** One applied modifier line of a roll (pool or limit). */
export interface RollModLine {
  /** Modifier id 'list:itemId[:subId]:i'. */
  id: string;
  kind: 'pool' | 'limit';
  type: ModifierType;
  name: string;
  nameFr?: string;
  value: number;
  state: ConditionState;
  condition?: string;
  wireless?: boolean;
  book?: string;
  page?: number;
}

/** Ammunition use of a firing roll (`roll.fire`). */
export interface FireInfo {
  /** Fire option id: 'SS' | 'SA' | 'SB' | 'BF' | 'LB' | 'FA' | 'FAC' | 'SUP' (absent for a thrown item). */
  mode?: string;
  rounds?: number;
  left: number;
  max?: number;
  /** Missing rounds (fewer than the mode needs). */
  short?: number;
  /** Defense modifier after missing rounds. */
  defense?: number;
  /** Suppressive fire: metres narrower. */
  narrower?: number;
  /** A thrown item (grenade, throwing weapon): true, or the weapon item that was used up. */
  item?: string | boolean;
  /** Thrown item: the last one was used up and removed from the inventory. */
  removed?: boolean;
  /**
   * Recoil of a firearm attack (SR5 p. 175, shared/recoil.ts): compensation, rounds counted (this attack + the progressive
   * count), the dice penalty (≤ 0) and the compensation's parts ([label, value]).
   */
  recoil?: { comp: number; fired: number; penalty: number; parts: Array<[string, number]> };
  /** The weapon's bipod / tripod was deployed with this roll (its action counted in combat). */
  deployed?: 'bipod' | 'tripod';
}

/** `roll.sinCheck` of an 'actor/sinCheck' roll. */
export interface SinCheckInfo {
  sinId: string;
  sin: string;
  device: number;
  threshold: number;
  license?: string;
  licenseIndex?: number;
  outcome: 'pass' | 'odd' | 'burned' | 'auto';
  burnedNow?: boolean;
}

/** `roll.contactRoll` of an 'actor/contactRoll' roll. */
export interface ContactRollInfo {
  kind: 'reach' | 'negotiate' | 'legwork' | 'network';
  contactId: string;
  contact: string;
  connection: number;
  loyalty: number;
  total?: number;
  available?: boolean;
  bribe?: number;
  bribeCost?: number;
  threshold?: number;
  success?: boolean;
  via?: string;
}

/** `roll.avail` of a shop availability test. */
export interface AvailRollInfo {
  testId: string;
  value: number;
  legality: Legality;
  /** Availability dice (one face per die). */
  dice: number[];
  hits: number;
  baseHours: number;
  tries: number;
  contact?: string;
  /** Extra dice bought by overpaying (shop « surenchère »). */
  overpay?: number;
}

/** `entry.roll`: the dice result plus what the server adds (performRoll and module `logExtra`). */
export interface RollRecord extends RollResult {
  /** Label shown in the log (UI key or stored text). */
  label: string;
  labelI18n?: I18nEntry;
  explode?: boolean;
  /** Edge was used (Push the Limit or Second Chance). */
  edge?: boolean;
  actorId?: ActorId | null;
  /** French breakdown « AGI 5 + Pistolets 4 + … ». */
  breakdown?: string;
  fire?: FireInfo;
  limitLabel?: string;
  limitBreakdown?: string;
  secret?: boolean;
  mods?: RollModLine[];
  /** Condition switch keys that were on. */
  conditions?: string[];
  secondChance?: { before: number[] };
  /** Made with a skillsoft (shared/skillsofts.ts): no Edge, Second Chance included (SR5 p. 442). */
  soft?: boolean;
  sinCheck?: SinCheckInfo;
  contactRoll?: ContactRollInfo;
  /** Social test rolls (37-social). */
  social?: SocialLogInfo;
  /** Sneaking / Perception rolls of a stealth check (26-stealth). */
  stealth?: StealthLogInfo;
  avail?: AvailRollInfo;
  /** Attack rolls (33-attacks). */
  attackId?: string;
  defense?: boolean;
  soak?: boolean;
  targetName?: string;
  actionName?: string;
  range?: { band: string; meters: number };
  /** Vehicle tests (34-vehicles): the vehicle, the test, its threshold and outcome. */
  vehicle?: VehicleRollInfo;
  /** Fencing rolls (40-shop): the deal and the step. */
  fence?: FenceRollInfo;
}

/** `roll.fence` of a fencing roll (40-shop, SR5 p. 418-419). */
export interface FenceRollInfo {
  dealId: string;
  step: 'search' | 'haggle';
  /** Search: interval number (1, 2…). */
  interval?: number;
  /** Search: Availability teamwork dice and their hits. */
  helpDice?: number[];
  helpHits?: number;
  /** Haggle: the buyer's dice, hits, name ('' = the default buyer of Professional Rating `buyerRating`). */
  buyerDice?: number[];
  buyerHits?: number;
  buyer?: string;
  buyerRating?: number;
}

/** `roll.vehicle` of a vehicle test. */
export interface VehicleRollInfo {
  vehicleId: string;
  name: string;
  /** 'control' | 'perception' | 'stealth' | 'pilot' | 'catchUp' | 'breakAway' | 'cutOff' | 'ram' | 'stunt' | 'follow' … */
  test: string;
  threshold?: number;
  success?: boolean;
  /** Hits over the threshold (or net hits of an opposed test). */
  net?: number;
  /** Opposed test: the other side's hits. */
  opposed?: number;
}

/** `entry.matrix` of a Matrix log entry. `gm` is stripped from players' views. */
export interface MatrixLogInfo {
  event?: 'alert' | 'connect' | 'convergence' | 'disconnect' | 'icIdle' | 'icLaunch' | 'osTick' | 'pan' | 'reveal';
  actorId?: ActorId;
  hostId?: string;
  icType?: IcType;
  mode?: MatrixMode;
  actionId?: string;
  agent?: boolean;
  assist?: boolean;
  success?: boolean;
  net?: number;
  defenseHits?: number;
  defenseDice?: number[];
  /** French outcome sentences. */
  outcomes?: string[];
  /** GM-only details (defense pools). */
  gm?: { defensePool?: number };
}

// =====================================================================================================================
// Actor (PC / NPC sheet) — `state.actors[id]`, owner: 10-characters.js
// =====================================================================================================================

export type AttrKey = 'BOD' | 'AGI' | 'REA' | 'STR' | 'WIL' | 'LOG' | 'INT' | 'CHA' | 'EDG' | 'MAG' | 'RES' | 'ESS';
/** Stored French metatype ('Humain'…); critters and imports may hold other strings. */
export type Metatype = 'Humain' | 'Elfe' | 'Nain' | 'Ork' | 'Troll' | (string & {});
export type ActorType = 'pc' | 'npc';
export type Disposition = 'pc' | 'ally' | 'neutral' | 'hostile';
export type NpcKind = 'metahuman' | 'critter' | 'drone' | 'ic' | 'host' | 'spirit' | 'other';
export type InitMode = 'physical' | 'astral' | 'ar' | 'cold' | 'hot';
/** Health status shown to players for NPCs (stored French values). */
export type HealthStatus = 'indemne' | 'blessé' | 'grièvement blessé' | 'hors de combat' | 'mort';

export interface Attributes {
  BOD: number;
  AGI: number;
  REA: number;
  STR: number;
  WIL: number;
  LOG: number;
  INT: number;
  CHA: number;
  EDG: number;
  MAG?: number;
  RES?: number;
  /** Essence (decimal, 6 = none lost). */
  ESS: number;
}

/** Attribute / initiative bonus actually stored on the actor by an item (`augmentations[].bonus`, `powers[].bonus`, `qualities[].bonus`). */
export interface ItemBonus {
  attributes?: Partial<Record<AttrKey, number>>;
  initiativeDice?: number;
  initiative?: number;
}

/** Fields shared by the items of the actor lists. */
export interface ItemBase extends BookRefFields {
  id: string;
  name: string;
  notes?: string;
  /** Catalog id (Chummer GUID) of data/catalog/*.json. */
  catalogId?: string;
  /** Chummer GUID once synced with a .chum5 file. */
  chummerGuid?: string;
  /** Catalog names in both languages, filled by fillItemNames (display: itemLabel). The stored `name` is the English one, or what someone typed (shared/names.ts). */
  nameFr?: string;
  nameEn?: string;
  categoryFr?: string;
  categoryEn?: string;
  /** Chummer <extra> / GM pick of a « select… » effect (skill, attribute, text…). */
  choice?: string | null;
  /** Taken from a loot pool (41-loot): where it came from, and whether it is hot. */
  loot?: LootOrigin;
}

/** Origin of a looted item (`item.loot`, written by 41-loot `loot/give`). */
export interface LootOrigin {
  /** Name of the NPC it was taken from (or of the pool: « Safe », « Car trunk »). */
  from: string;
  ts: Timestamp;
  poolId?: string;
  /** Hot goods (corp-issued, serial-tagged…): fenced only, never resold to the shop (40-shop). */
  hot?: boolean;
}

/** Inventory location: 'on' (« Sur soi », implicit) or a container id. */
export type ItemLocation = 'on' | (string & {});

export interface Skill {
  /** sr5.SKILLS id ('pistols') or a custom slug. */
  id: string;
  /** French name. */
  name: string;
  attr: AttrKey;
  rating: number;
  spec?: string;
  /** Skill group id ('firearms'). */
  group?: string;
  source?: string | null;
  page?: number | null;
  /** Chummer / Foundry import note. */
  notes?: string;
}

export interface SkillGroupRating {
  id: string;
  rating: number;
}

export type KnowledgeType = 'street' | 'academic' | 'professional' | 'interest' | 'language';

export interface KnowledgeSkill {
  id: string;
  name: string;
  rating: number;
  type: KnowledgeType;
  native?: boolean;
  spec?: string;
  /** Chummer / Foundry import note. */
  notes?: string;
  /** Chummer GUID once synced with a .chum5 file. */
  chummerGuid?: string;
}

export interface Quality extends ItemBase {
  /** Karma value (negative for negative qualities). */
  karma: number;
  positive: boolean;
  bonus?: ItemBonus;
}

export interface AdeptPower extends ItemBase {
  level?: number;
  /** Power points (absent on critter powers). */
  pp?: number;
  bonus?: ItemBonus;
}

export interface Spell extends ItemBase {
  /** 'Combat' | 'Detection' | 'Health' | 'Illusion' | 'Manipulation'. */
  category: string;
  /** 'M' (mana) | 'P' (physical). */
  type: string;
  /** 'LOS', 'LOS (A)', 'T'… */
  range: string;
  /** 'I' | 'S' | 'P'. */
  duration: string;
  /** Drain formula 'F-3'. */
  drain: string;
}

export interface ComplexForm extends ItemBase {
  /** Target (Chummer import: 'Device', 'Persona'…). */
  target?: string;
  duration?: string;
  fading?: string;
}

export type MountPoint = 'Top' | 'Under' | 'Barrel' | 'Stock' | 'Side' | 'Internal' | '';

/** Weapon accessory (weapons[].accessories). */
export interface Accessory extends ItemBase {
  mount: MountPoint;
  rating?: number | null;
  cost: number;
  avail: string;
  /** Delivered with the weapon (worth 0, never sold alone). */
  included?: boolean;
  /** false = switched off. */
  equipped?: boolean;
  /** Mount points it adds (slide mount). */
  extraMount?: MountPoint[];
  effects?: { accuracy?: number; rc?: number; rcGroup?: number; dicePool?: number; smartgun?: boolean };
  /** Price paid in the shop (resale value). */
  paid?: number | null;
}

export type ArmorModBonusKey = 'fire' | 'cold' | 'electricity' | 'acid' | 'falling' | 'toxin' | 'pathogen' | 'radiation';

/** Armor modification (armor[].mods). */
export interface ArmorMod extends ItemBase {
  rating?: number | null;
  /** Capacity used (may be < 0: YNT Softweave adds room). */
  capacity: number;
  cost: number;
  avail: string;
  included?: boolean;
  effects?: { armor?: number };
  bonus?: Partial<Record<ArmorModBonusKey, number | boolean>> | null;
  /** false = switched off (its armor bonus no longer counts). */
  equipped?: boolean;
  paid?: number | null;
}

export type VehicleStatKey = 'handling' | 'speed' | 'accel' | 'armor' | 'body' | 'sensor' | 'pilot' | 'seats';

/** Vehicle modification (vehicles[].mods). */
/** Weapon mount sizes: core (SR5 p. 461), Rigger 5.0 vehicles (p. 163), Rigger 5.0 drones (p. 124). */
export type MountSize =
  | 'standard' | 'heavy'
  | 'r5-light' | 'r5-standard' | 'r5-heavy'
  | 'drone-mini' | 'drone-small' | 'drone-standard' | 'drone-large' | 'drone-huge' | 'drone-heavy';
/** A weapon mount (shared/mounts.ts). The options left out are the plain ones: in plain sight, fixed, fired remotely. */
export interface VehicleMount {
  size: MountSize;
  /** Can be fired by hand (core), or is only fired by hand (Rigger 5.0). */
  manual?: boolean;
  /** Its gunner is behind armor plates (Rigger 5.0). */
  armored?: boolean;
  /** The one weapon a model's special mount holds. */
  only?: string;
  /** Hidden until used: Rigger 5.0 vehicles « internal » / « concealed », drones « panel » / « popout ». */
  hide?: 'internal' | 'concealed' | 'panel' | 'popout';
  /** Rigger 5.0: how far it turns (left out: fixed). */
  turn?: 'flexible' | 'turret';
  /** Drones: second ammunition bin, belt feed. */
  ammo?: 'bin' | 'belt';
  /** Ammo bins added to it, 250 rounds each (Rigger 5.0 p. 159). */
  bins?: number;
}

export interface VehicleMod extends ItemBase {
  rating?: number | null;
  slots: number;
  /** Chummer category: 'Powertrain' | 'Protection' | 'Weapons' | 'Body' | 'Electromagnetic' | 'Cosmetic' | 'All'… */
  category: string;
  cost: number;
  avail: string;
  included?: boolean;
  /** Added to the vehicle's stats. Evaluated at the rating; never applied to the stored ones. */
  effects?: Partial<Record<VehicleStatKey, number>>;
  /** Added off road instead of `effects` (racing tires +1 on road, −1 off road). */
  effectsOff?: Partial<Record<'handling' | 'speed', number>>;
  /** Replaces the stat instead of adding to it (Pilot and Sensor enhancement, Rigger 5.0 p. 167-168). */
  sets?: Partial<Record<VehicleStatKey, number>>;
  mount?: VehicleMount;
  /** Where its owner put it on the 3D model: a place of the vehicle pack (shared/mount-places.ts). Unset = the first free one. */
  place?: string;
  paid?: number | null;
  /** Uses spent of an oil slick sprayer or a road strip ejector (39-chase-gear), and what the ejector holds. */
  used?: number;
  strip?: RoadStripKind;
}
/** Road strips (Rigger 5.0 p. 152-153). */
export type RoadStripKind = 'spike' | 'zapper' | 'tracking';

export interface AmmoKind {
  name: string;
  nameFr?: string;
  catalogId?: string;
}

/** One magazine of a weapon with several (Additional Clip/Magazine, SL p. 45; Chummer « ammo slots »). */
export interface AmmoSlot {
  /** Rounds in this magazine (0..ammoMax). */
  loaded: number;
  /** Ammunition loaded in this magazine. */
  ammoKind: AmmoKind | null;
}

export interface Weapon extends ItemBase {
  /** Wireless switched off (GM): a smart weapon left out of its owner's PAN (SR5 p. 233; shared/matrix.ts isSmartWeapon). */
  wirelessOff?: boolean;
  /** Category (French or English, as stored). */
  category: string;
  kind: 'melee' | 'ranged';
  /** Skill id ('pistols', 'blades'…). */
  skill: string;
  /** BASE accuracy (accessories add). A number, or 'Physical' / formula text, '' when unknown. */
  accuracy: number | string | null;
  /** Damage code '7P', '(STR+2)P', '10S(e)'. */
  damage: string;
  /** Armor Penetration (number, or text like '-half'). */
  ap: number | string;
  /** Fire modes 'SA/BF/FA' (French or English letters). */
  mode: string;
  /** BASE recoil compensation. */
  rc: number;
  /** Its bipod / tripod is deployed (shared/recoil.ts): counts in its RC until the character's token moves. */
  deployed?: boolean;
  /** Magazine '15(c)'. */
  ammo: string;
  reach: number;
  mounts?: MountPoint[];
  accessories?: Accessory[];
  /** Ready (true) or stowed. */
  equipped?: boolean;
  location?: ItemLocation;
  /** Derived from `ammo` by normalizeActor. */
  ammoMax?: number;
  /** Reload type: 'c' clip, 'm' internal magazine, 'b' break action, 'd' drum, 'cy' cylinder, 'belt', 'ml' muzzle loader. */
  ammoType?: string;
  ammoLoaded?: number;
  /** Legacy name of ammoLoaded (migrated). */
  ammoLeft?: number;
  ammoKind?: AmmoKind | null;
  /**
   * Weapons with an Additional Clip/Magazine (Beretta Northstar, PSG Enforcer…): one entry per magazine, derived count
   * (1 + Additional Clip accessories, inventory.ts ammoSlotCount). The ACTIVE magazine lives in ammoLoaded / ammoKind (what fire
   * and reload use); its entry here is only a copy refreshed by normalizeInventory and switchMagazine. Absent for one magazine.
   */
  ammoSlots?: AmmoSlot[];
  /**
   * Unloaded (weapon/unload): the clip is out (a spare clip in the gear), nothing loaded. Removable clips only (inventory.ts
   * hasRemovableClip); weapon/load or weapon/reload puts one back. Absent when a clip is in.
   */
  noClip?: boolean;
  /** Index (0-based) of the active magazine in ammoSlots. */
  activeSlot?: number;
  /** Grenades / throwing weapons: how many. */
  qty?: number;
  /** Gas grenade: the toxin loaded in it (shared/combat.ts TOXINS id; weapon/loadGas). Unset: the one its name gives, else CS. */
  toxinId?: string;
  /** Implant weapon of that augmentation (removed with it, never sold separately). */
  augId?: string;
  paid?: number;
  /** Natural attack of a critter power (spirits, 47-magic `syncSpiritWeapons`): derived from the powers and Force, rebuilt at boot. */
  natural?: NaturalAttack;
  /** Mounted on that vehicle of the same actor (`actor.vehicles[].id`): fired with Gunnery (SR5 p. 183), see shared/vehicles.ts. */
  vehicleId?: string;
  /** The weapon mount it sits on (`vehicles[].mods[].id`). Absent on a mounted weapon: put there before the app had mounts, or by the GM. */
  mountId?: string;
  /** Delivered with its vehicle (the Ares Duelist's swords): never taken off nor sold apart. */
  factory?: boolean;
}

/** Which critter power a natural attack comes from (SR5 pp. 187, 396-397). */
export type NaturalAttackPower = 'unarmed' | 'elementalAttack' | 'engulf' | 'naturalWeapon';
export interface NaturalAttack {
  power: NaturalAttackPower;
  /** Element of the power, lower-case English ('fire', 'water'…), null when it has none. */
  element?: string | null;
  /** Elemental Attack: range increments of (Magic) meters (SR5 p. 396). */
  rangeStep?: number;
  /** The unarmed attack carries the critter's Energy Aura (+Magic DV, AP −Magic, SR5 p. 396). */
  aura?: boolean;
}

export interface Armor extends ItemBase {
  /** BASE armor value (mods add). */
  rating: number;
  equipped: boolean;
  /** Helmet / shield: adds to the best armor. */
  stack?: boolean;
  /**
   * Custom Fit (Stack) (Run & Gun p. 59; Chummer <armoroverride> « +4 »): worn alone the piece gives `rating`; worn with another
   * armor it adds this instead (shared/sr5.ts armorWorn).
   */
  stackRating?: number;
  /** Implanted / natural armor stored as a stacking piece (NPC templates): no STR cap, no encumbrance. */
  natural?: boolean;
  capacity?: number;
  mods?: ArmorMod[];
  location?: ItemLocation;
  /** Chummer item rating (≠ armor value), used by « Rating » formulas. */
  itemRating?: number | null;
  paid?: number;
}

export type WareKind = 'cyberware' | 'bioware';
/** 'gamma' / 'omega' only come from Foundry imports (kept as Foundry stores them). */
export type WareGrade = 'standard' | 'alpha' | 'beta' | 'delta' | 'used' | 'gamma' | 'omega';

export interface Augmentation extends ItemBase {
  kind: WareKind;
  grade: WareGrade;
  rating?: number;
  /** Essence cost (decimal). */
  essence: number;
  bonus?: ItemBonus;
  /** Not counted by the modifiers. */
  disabled?: boolean;
  /** Wireless switched off (GM): the implant is not on the Matrix nor in its owner's PAN (SR5 p. 233-235). */
  wirelessOff?: boolean;
  paid?: number;
  /**
   * Id of the implant this one is a subsystem of (cybereye enhancement in its cybereyes, cyberlimb part…: Chummer
   * <children>). Set by the Chummer import; older imports are linked from their « Subsystem of X » note (normalizeActor).
   */
  parentId?: string;
  /** Comes with its parent (the image link of cybereyes, the sound link of cyberears: shared/implants.ts builtInSubsystems). */
  included?: boolean;
}

/**
 * Option fitted inside a gear item (gear[].options): vision enhancements of glasses, audio enhancements of a microphone…
 * Catalog: data/catalog/gearoptions.json (Chummer gear with <requireparent />). Its effects count while the gear is active.
 */
export interface GearOption extends ItemBase {
  rating?: number | null;
  /** Capacity used in the parent (Chummer « [1] », « [Rating] »). */
  capacity?: number;
  cost?: number;
  avail?: string;
  included?: boolean;
  paid?: number | null;
}

export interface Gear extends ItemBase {
  category: string;
  rating?: number;
  qty: number;
  /** Options fitted inside (glasses' vision enhancements…): their effects count while the item is active. */
  options?: GearOption[];
  /** Worn / switched on: its catalog effects (and its options') count (shared/modifiers.js). */
  active?: boolean;
  /** Focus (category Foci): bonded to its owner (SR5 p. 318). false = bought, not bonded yet; absent = older sheets (counted as bonded). */
  bonded?: boolean;
  location?: ItemLocation;
  /** Chummer <ammoforweapontype>. */
  ammoFor?: string;
  /** Unit price paid in the shop. */
  paid?: number;
  /** Carry bag (inventory.ts CARRY_BAGS) whose container was opened once (inventory.ts linkCarryBags). */
  bagMade?: boolean;
  /** Wireless switched off (GM): electronics left out of their owner's PAN (SR5 p. 233; shared/matrix.ts isDigitalGear). */
  wirelessOff?: boolean;
  /** Uses left before a restock (medkits, shared/gear-actions.ts maxUsesOf). Absent = full. Players lower it only through gear/use; the GM edits it. */
  uses?: number;
  /** Chem patch / disposable syringe: the dose loaded into it (35-gear « Load », SR5 pp. 450-451). Written only by 35-gear. */
  loaded?: GearLoad;
  /** Implant holding it (augmentation id): the cyberdeck in a cyberdeck implant, a commlink in a commlink implant, drugs in an auto-injector (SR5 p. 451-452). */
  implantId?: string;
  /** Certified credstick: nuyen loaded on it (part of `actor.nuyen`, shared/credsticks.ts). Written only by server/lib/wallet.ts and 42-trade. */
  credit?: number;
}

/** One dose of a Toxins or Drugs item loaded into a chem patch or a syringe. */
export interface GearLoad {
  catalogId?: string;
  name: string;
  nameEn?: string;
  nameFr?: string;
}

export type ContainerKind = 'body' | 'bag' | 'vehicle' | 'safehouse' | 'other';

/** Place of the inventory (holster, backpack, car, safehouse…). « Sur soi » is implicit ('on'). */
export interface Container {
  id: string;
  name: string;
  kind: ContainerKind;
  notes?: string;
  /** Gear item this container is (a Chummer bag with contents, a carry bag of the catalog: the item keeps its cost, the container holds the contents). */
  itemId?: string;
}

/** How a vehicle is controlled (SR5 p. 265): manual (physical / AR controls), remote (Control Device), rigged (jumped in), autopilot. */
export type VehicleControl = 'manual' | 'remote' | 'rigged' | 'auto';
/** Autosoft kinds (SR5 p. 269-270): a drone's skills. */
export type AutosoftKind = 'maneuvering' | 'targeting' | 'clearsight' | 'evasion' | 'stealth' | 'electronicWarfare';
/** An autosoft running on a vehicle / drone (`vehicles[].autosofts`). */
export interface Autosoft {
  id: string;
  kind: AutosoftKind;
  rating: number;
  /** [Weapon] Targeting: the weapon it is for (free text; empty = any mounted weapon). [Model] autosofts: the model. */
  target?: string;
}

export interface Vehicle extends ItemBase {
  /** '4' or on/off-road '4/3'. */
  handling: number | string;
  speed: number | string;
  accel: number | string;
  body: number;
  armor: number;
  pilot: number;
  sensor: number;
  seats?: number;
  /** Slot override (rules.js vehicleSlots). */
  slots?: number;
  img?: string;
  mods?: VehicleMod[];
  paid?: number;
  /** Drone (condition monitor 6 + Body/2, SR5 p. 199). Filled from the catalog category when absent (34-vehicles init). */
  drone?: boolean;
  /** Vehicle skill id ('pilot_ground_craft'…); absent = guessed from the vehicle (shared/vehicles.ts vehicleSkillId). */
  skill?: string;
  /** Boxes of damage (vehicles ignore Stun, SR5 p. 199). */
  damage?: number;
  /** Current control mode (absent = manual). */
  control?: VehicleControl;
  /** Actor driving / rigging / remote-controlling it (absent = the owner). */
  driverId?: ActorId | null;
  /** Manual control through an AR interface: +1 to the limits (SR5 p. 201). */
  ar?: boolean;
  /** Rigger interface installed (drones always have one, SR5 p. 265). */
  riggerInterface?: boolean;
  autosofts?: Autosoft[];
  /** Swarm name (Rigger 5.0 p. 31): drones of the same owner with the same swarm act as one. */
  swarm?: string;
  /** Components knocked out by called shots (Run & Gun p. 115; tires SR5 p. 205): cleared by a repair or the GM. */
  breakdowns?: VehicleBreakdowns;
  /** Its interior map (`state.maps[id].interior` points back; server/lib/interiors.ts). Absent = not made yet. */
  interiorMapId?: MapId;
  /** Paint of its 3D model, '#rrggbb' (absent = the model's own). Set by its owner or the GM. */
  paint?: string;
  /** Moving: people aboard get +3 on defense (SR5 p. 189). Set when its token moves, cleared by « Parked »; always moving in a chase. */
  moving?: boolean;
}

/** Vehicle called-shot effects in place (`vehicles[].breakdowns`). */
export interface VehicleBreakdowns {
  /** Engine block / fuel tank / battery: the vehicle cannot move. */
  disabled?: boolean;
  /** Fuel tank / battery hit: leaking. */
  leak?: boolean;
  /** Axle: Speed 1. */
  axle?: boolean;
  /** Antenna: no communications, no wireless (no remote control). */
  antenna?: boolean;
  door?: boolean;
  window?: boolean;
  /** Flat tires: −2 dice each on Vehicle Tests. */
  tires?: number;
}

/** A sensor target lock (SR5 p. 184): the vehicle's net hits lower the target's defense against its weapons. */
export interface TargetLock {
  id: string;
  actorId: ActorId;
  vehicleId: string;
  vehicleName: string;
  targetTokenId: string;
  targetName: string;
  net: number;
  ts: Timestamp;
}
/** Target Device (Rigger 5.0 p. 30): the rigger's slaved drones / vehicles get +net dice against that token this Combat Turn. */
export interface TargetDesignation {
  id: string;
  riggerId: ActorId;
  targetTokenId: string;
  targetName: string;
  net: number;
  /** combatTurnKey when set (null outside combat: until replaced). */
  turn: string | null;
}
/** `state.rigging` (34-vehicles): locks and designations. Players see only their own. */
export interface RiggingState {
  locks: TargetLock[];
  designations: TargetDesignation[];
}

/** The actor's Matrix device (`actor.matrix`). */
export interface ActorMatrix {
  device: string;
  rating: number;
  attack: number;
  sleaze: number;
  dataProcessing: number;
  firewall: number;
  /** Program names ('Stealth', 'Agent (5)'). */
  programs: string[];
  /** Gear item that is the device. */
  gearId?: string;
}

export interface Contact extends ItemBase {
  /** What the contact does (« Fixer », « Barman »…). */
  role?: string;
  /** 1–12. */
  connection: number;
  /** 1–6. */
  loyalty: number;
}

export interface Sin extends ItemBase {
  rating: number;
  /** « Driver's License (4) »: a « (n) » is that license's rating, else the SIN's. */
  licenses: string[];
  /** Legal SIN: never checked. */
  real?: boolean;
  burned?: boolean;
  burnedAt?: Timestamp;
  /** Bank name override (GM, ≤ 60), app-only (`shared/bank.ts bankName`). */
  bank?: string;
}

export type LifestyleBase =
  | 'Street' | 'Squatter' | 'Low' | 'Medium' | 'High' | 'Luxury' | 'Bolt Hole' | 'Traveler' | 'Commercial' | 'Hospitalized' | (string & {});

/** Lifestyle option (lifestyles[].qualities). */
export interface LifestyleQuality extends ItemBase {
  /** 'Positive' | 'Negative' | 'Contracts' | 'Entertainment - Asset'… */
  category: string;
  /** Flat ¥/month (may be < 0). */
  cost: number;
  /** Percent (e.g. −20 = Dangerous Area). */
  multiplier: number;
  /** The % applies to baseCost only (Extra Secure). */
  baseOnly?: boolean;
  lp?: number | null;
  paid?: number | null;
}

/** The apartment drawn for a lifestyle (shared/home.js; rebuilt on the fly, only the choice is stored). */
export interface LifestyleHome {
  /** HOME_LAYOUTS key. */
  layout: string;
  since: Timestamp;
  moves: number;
  /** Table map of this flat (server/lib/home-map.ts), created when the flat is picked. Missing = none yet. */
  mapId?: MapId;
  /** Add-ons the map was built with (homeAddons keys): differs from the current ones → the map is out of date. */
  addons?: string;
}

export interface Lifestyle extends ItemBase {
  base: LifestyleBase;
  /** ¥/month of the level (pinned to the level's fixed cost). */
  baseCost: number;
  monthsPaid: number;
  /** Exactly one lifestyle is primary. */
  primary: boolean;
  /** Run Faster points. */
  points?: { comforts?: number; security?: number; neighborhood?: number; entertainment?: number } | null;
  /** ¥ per Run Faster point of each category (from the catalog lifestyle). */
  pointCost?: { comforts?: number; security?: number; neighborhood?: number; entertainment?: number } | null;
  /** Metatype surcharge in % (dwarf / troll). */
  metatypePct?: number;
  extraCost?: number;
  qualities: LifestyleQuality[];
  /** Derived and stored (shared/lifestyle.js monthlyCost). */
  monthlyCost: number;
  home?: LifestyleHome | null;
  /** Where the home is on the city map (« Seattle » tab, shared/city.ts). Set by shop/move only. */
  place?: LifestylePlace | null;
}

// ---- City map (« Seattle » tab, shared/city.ts, server/modules/72-city.ts) ----

/** HTR response ratings (SR5 p. 352). */
export type SecurityRating = 'AAA' | 'AA' | 'A' | 'B' | 'C' | 'Z';

/** A security rating the source gives for a named area of a district. */
export interface CitySecurity {
  /** Area as the book names it (« Downtown Seattle », « Redmond Barrens »). */
  area: string;
  rating: SecurityRating;
  source: string;
  page: number;
}

/** A district of the city map: even-odd rings in cells (several rings = islands; a ring inside another = a hole). */
export interface CityDistrict {
  id: string;
  name: string;
  /** Fill colour of the district on the image (#rrggbb). */
  color: string;
  rings: Array<Array<[number, number]>>;
  /** Only when the source rates it (SR5 p. 352). */
  security?: CitySecurity[];
}

/** District shapes traced from one city image (data/city/<id>.json, tools/city-districts.ts). */
export interface CityShapes {
  id: string;
  name: string;
  /** Background URL of the map image the shapes match. */
  background: string;
  width: number;
  height: number;
  traced?: string;
  districts: CityDistrict[];
}

/** `state.city`. */
export interface CityState {
  /** Table map used as the city (its background image is drawn); null = no city tab. */
  mapId: MapId | null;
  /** id of the CityShapes the districts come from. */
  shapes: string | null;
  districts: CityDistrict[];
  /** GM places pinned on the city map (meets, run targets, contacts…). Absent in tables saved before them. */
  places?: CityPlace[];
}

/** Kind of a GM place on the city map (shared/city.ts `PLACE_KINDS`: icon, colour, label). */
export type CityPlaceKind = 'meet' | 'target' | 'contact' | 'safehouse' | 'danger' | 'other';

/** A place the GM pins on the city map (`state.city.places`). Hidden until revealed, like a handout. */
export interface CityPlace {
  id: string;
  /** GM name (≤ 80). */
  name: string;
  kind: CityPlaceKind;
  /** Cells of the city map (floats). */
  x: number;
  y: number;
  /** District id at (x, y), computed by the server. */
  district: string | null;
  /** GM notes, markdown (≤ 5000). */
  body: string;
  /** What players call it ('' = the name; ≤ 80): « 14th St office tower » for « The meet — Mr. Johnson ». */
  playerLabel: string;
  /** What players know, markdown (≤ 2000). */
  playerBody: string;
  /** Table maps of the place (the GM opens them from the pin; ≤ 12). */
  mapIds: MapId[];
  /** Campaign quests set there (≤ 12). */
  questIds: string[];
  /** Players who see it: 'all' or user ids ([] = hidden). */
  revealedTo: 'all' | UserId[];
  revealedAt?: Timestamp;
  ts: Timestamp;
}

/** A place as a player receives it: name = playerLabel or the name, body = playerBody; no GM fields. */
export interface PlayerCityPlace {
  id: string;
  name: string;
  kind: CityPlaceKind;
  x: number;
  y: number;
  district: string | null;
  body: string;
  revealedAt?: Timestamp;
}

/** Where a lifestyle's home is on the city map. */
export interface LifestylePlace {
  /** Cells of the city map (floats). */
  x: number;
  y: number;
  /** District id at (x, y), computed by the server. */
  district: string | null;
  at: Timestamp;
  /** Runners the GM « invited »: their players see this home too. GM only. */
  guests?: ActorId[];
}

/** A home on the city map as a user receives it. */
export interface CityPin {
  actorId: ActorId;
  lifestyleId: string;
  /** Runner name. */
  actor: string;
  lifestyle: string;
  /** Catalog name in English, when the lifestyle has one. */
  lifestyleEn?: string;
  base: LifestyleBase;
  x: number;
  y: number;
  district: string | null;
  layout: string | null;
  /** One of the user's own runners (GM: always true). */
  own: boolean;
  guests: ActorId[];
}

/** `game.city`: the city map image and shapes, plus the homes this user may see. */
export interface CityView {
  map: { id: MapId; name: string; width: number; height: number; background: MapBackground } | null;
  districts: CityDistrict[];
  pins: CityPin[];
  /** GM: every place (full); player: the places revealed to them. */
  places: Array<CityPlace | PlayerCityPlace>;
}

export interface MartialArtTechnique extends ItemBase {}

export interface MartialArt extends ItemBase {
  rating: number;
  techniques: MartialArtTechnique[];
}

export interface ActorVision {
  lowLight?: boolean;
  thermo?: boolean;
  /** Dark vision range in cells (thermographic = 10). */
  darkRange?: number;
}

export interface NpcInfo {
  professionalRating?: number;
  grunt?: boolean;
  kind?: NpcKind;
  initMode?: InitMode;
  /** Markdown, GM only (stripped for players). */
  tactics?: string;
  /** Markdown, GM only (stripped for players). */
  loot?: string;
  /** Their PAN on the Matrix (GM only): absent / 'online' (not stored), 'silent' = running silent, 'offline' = wireless off. */
  pan?: 'online' | 'silent' | 'offline';
  /** Searched by the runners: time of the last loot hand-out from this NPC (41-loot). */
  looted?: Timestamp;
}

/** Downtime training in progress (`actor.training`, owner: 50-training.js). */
export interface TrainingJob {
  id: string;
  requestId: string;
  kind: TrainingKind;
  /** French label. */
  label: string;
  labelI18n?: I18nEntry;
  daysTotal: number;
  daysDone: number;
  startedTs: Timestamp;
  request: AdvancementRequest;
}

/** Spell categories of a tradition's spirits (SR5 p. 279). */
export type SpellCategoryKey = 'combat' | 'detection' | 'health' | 'illusion' | 'manipulation';

/**
 * Magical tradition of an awakened actor (`actor.magic.tradition`, owner: 47-magic.ts). Copied from
 * data/catalog/traditions.json (Chummer traditions.xml) when it is set, so a custom tradition keeps its own values.
 */
export interface ActorTradition extends BookRefFields {
  /** Chummer tradition GUID (absent for a hand-made tradition). */
  id?: string;
  /** English (Chummer) name. */
  name: string;
  nameFr?: string;
  /** Second drain attribute: drain is resisted with WIL + this (null: not chosen yet, e.g. Custom). */
  drain: AttrKey | null;
  /** English spirit type per spell category. */
  spirits?: Partial<Record<SpellCategoryKey, string>>;
}

/** A spell the actor sustains (mirror of state.magic.sustained written by 47-magic): −2 dice on every test (SR5 p. 282). */
export interface SustainingEntry {
  id: string;
  name: BiName;
  force: number;
  /** Sustained by this sustaining focus (gear id): no −2 while the focus is bonded and active (SR5 p. 320). */
  focusId?: string;
}

/** A sustained spell acting on the actor (mirror of state.magic.sustained written by 47-magic), with its numeric effects. */
export interface SpellEffectEntry {
  id: string;
  name: BiName;
  force: number;
  hits: number;
  casterId: ActorId;
  casterName: string;
  /** Effects applied as modifiers (shared/magic.ts SPELL_EFFECTS): armor, defense… */
  effects: Array<{ type: 'armor' | 'stat'; target?: string; value: number }>;
}

/** Written by training (initiation, metamagics…) and the magic module (tradition, sustained spells). */
export interface ActorMagic {
  tradition?: ActorTradition;
  /** Spells this actor sustains (47-magic, never edited by hand). */
  sustaining?: SustainingEntry[];
  /** Sustained spells on this actor (47-magic, never edited by hand). */
  spellEffects?: SpellEffectEntry[];
  initiation?: number;
  submersion?: number;
  metamagics?: string[];
  echoes?: string[];
  extraPP?: number;
}

export type AfflictionKind =
  | 'disoriented' | 'nauseous' | 'incapacitated' | 'paralyzed' | 'dirtyTrick'
  // Called shots (Run & Gun p. 111-115, shared/combat.ts HIT_EFFECTS): hit locations, Disarm, Entanglement.
  | 'slowed' | 'winded' | 'deafened' | 'blinded' | 'brokenGrip' | 'weakSide' | 'vomiting' | 'buckled' | 'slowDeath' | 'bleedout'
  | 'mute' | 'oneArm' | 'looseGrip' | 'entangled' | 'shaken';

/** Expiry of a lasting effect: end of a Combat Turn ('startedAt:round'), end of a fight (startedAt), or a time. */
export type EffectUntil = { round: string } | { combat: number } | { ts: Timestamp };

/** Toxin effect on an actor (`actor.afflictions`). */
export interface Affliction {
  id: string;
  kind: AfflictionKind;
  /** French toxin name. */
  source: string;
  sourceEn?: string;
  ts: Timestamp;
  until: EffectUntil;
  /** Paralyzed: the Power left beat Reaction — no physical action at all for the hour (SR5 p. 409); otherwise only −2 dice. */
  full?: boolean;
  /** Ends after the actor's next roll (Dirty Trick, SR5 p. 195: −4 on the target's next action). */
  nextAction?: boolean;
  /** Dice of this instance when they vary (Disarm: −net hits, Entanglement: −net hits to Agility, Weak Side −1 / −2). */
  value?: number;
  /** Paired organs or limbs hit (eyes, ears, arms: 1 or 2, Run & Gun p. 113-114). */
  count?: number;
  /** The weapon the dice apply to (Disarm: only attacks with that weapon). */
  weaponId?: string;
  /** The grapple it belongs to (Entanglement): ends with it. */
  holdId?: string;
}

/** Timed effect (`actor.effects`, written only by 35-gear): a drug, a slap patch, a crash, or a GM custom effect. */
export type ActiveEffectKind = 'drug' | 'patch' | 'crash' | 'custom';
/** Modifier of a timed effect, read by collectModifiers (source list `effects`); attribute / initiativeDice are baked. */
export interface ActiveEffectMod {
  type: 'limit' | 'allTests' | 'skill' | 'skillCategory' | 'monitor' | 'stat' | 'attribute' | 'initiativeDice' | 'info';
  target?: string;
  value: number;
}
/** When a timed effect ends: real time (out of combat), ms left frozen while a fight runs (3 s per Combat Turn), or a campaign day. */
export type ActiveEffectUntil = { ts: Timestamp } | { paused: number } | { day: number };
export interface ActiveEffect {
  id: string;
  kind: ActiveEffectKind;
  /** shared/drugs.ts key: 'jazz', 'jazz:crash', 'stimPatch', 'custom'. */
  defId: string;
  name: BiName;
  source: string;
  page: number;
  effects: ActiveEffectMod[];
  /** Attribute / initiative dice baked while it runs (actor.augmented / actor.initiative), taken off at the end. */
  bonus?: ItemBonus;
  /** onset = waiting for the drug's Speed; active = its effects count. */
  phase: 'onset' | 'active';
  until: ActiveEffectUntil;
  /** How long it lasts once active (during the onset, `until` is the end of the Speed). */
  duration: { ms?: number; days?: number };
  /** Crash defId started at the end, for the same duration. */
  then?: string;
  /** Unresisted Stun at the end. */
  onEnd?: { stun?: number };
  /** Stim patch: no natural recovery while it runs (SR5 p. 451). */
  noRest?: boolean;
  /** Deepweed: the effect forced astral perception (back to the physical plane at the end). */
  astral?: boolean;
  /** Text shown on the card (English keys): roleplay, rules the app leaves to the GM. */
  notes?: string[];
  byActorId?: ActorId;
  ts: Timestamp;
}
/** Doses taken of a substance (`actor.substanceUse[defId]`, 35-gear): the GM's addiction reminder (SR5 p. 414). */
export interface SubstanceUse {
  doses: number;
  /** training.daysElapsed of the last dose. */
  lastDay: number;
}

/** Money / karma ledger line (`actor.history`). */
export interface HistoryEntry {
  /** Stable id (`server/lib/history.ts addHistory`; old entries get one in `normalizeActor`). */
  id?: string;
  ts: Timestamp;
  /** Text (a UI key when `i18n` is absent and the text is a known key). */
  text: string;
  i18n?: I18nEntry;
  /** Karma delta. */
  karma?: number;
  /** Nuyen delta. */
  nuyen?: number;
  chummer?: boolean;
  /** Account the nuyen went through: a SIN id of that actor or `'cash'` (certified credsticks). App-only (`shared/bank.ts`). */
  account?: string;
  /** One side of a move between the runner's own accounts (a credstick loaded / unloaded, 42-trade): the pair nets 0, never exported to Chummer. */
  internal?: boolean;
}

/** How a run ended (ink colour of the stamp). */
export type RunOutcome = 'clean' | 'messy' | 'hot';
/** A notable moment written on a run stamp (≤ 200 characters). */
export interface RunMoment { id: string; text: string; by: UserId }
/** A completed run on a runner's « passport » (`actor.runs`, app-only, owner: 10-characters). */
export interface RunStamp {
  id: string;
  /** Shared by every runner stamped by the same reward call. */
  runId: string;
  title: string;
  /** Campaign quest or '' (players don't receive it). */
  questId: string;
  /** Campaign session or '' (players don't receive it). */
  sessionId: string;
  /** In-world date text (≤ 40). */
  dateLabel: string;
  /** state.training.daysElapsed when stamped. */
  day: number;
  ts: Timestamp;
  outcome: RunOutcome;
  /** The other runners stamped with the same runId. */
  team: ActorId[];
  /** Linked actor.history entries: payout and karma are read from them, never stored twice. */
  historyIds: string[];
  /** Max 10. */
  moments: RunMoment[];
}

/** Foundry VTT import metadata. */
export interface FoundryLink {
  id: string;
  world: string;
  importedAt: Timestamp;
  hash?: string;
  /** Item hashes of the last import (merge base). */
  snapshot?: unknown;
  snapshotVersion?: number;
  /** Foundry owner name. */
  user?: string;
  /** The seed pack's Foundry containers were adopted once (lib/foundry/containers.ts adoptSeedContainers). */
  containers?: boolean;
}

/**
 * Chummer5a link (`actor.chummer`). In the state it holds the raw .chum5 `xml`; every VIEW (GM included) replaces it
 * with `hasFile` (85-chummer stripChummer).
 */
export interface ChummerLink {
  /** Raw .chum5 XML — server state only. */
  xml?: string;
  /** View only: an XML file is stored. */
  hasFile?: boolean;
  fileName: string;
  importedAt?: Timestamp;
  syncedAt?: Timestamp;
  exportedAt?: Timestamp;
  updatedAt?: Timestamp;
  sourceHash?: string;
  created?: boolean;
  appVersion?: string;
  /** Language of the texts the import wrote (notes, bio headings); absent = French (imports before 2026-11). */
  lang?: Lang;
  /** Gear with contents is a bag container (imports since 2026-11-28; older ones are migrated once at boot). */
  bags?: boolean;
  /** Weapon mounts the import read, with the weapons on them: 'all'; true: the core ones only (before 2027-01). Absent on older imports. What was not read stays in the file untouched. */
  mounts?: true | 'all';
  /** Upload URLs of the portraits. */
  mugshots?: string[];
}

/** A summoned spirit (`actor.spirit`, owner: 47-magic; SR5 pp. 300-302). */
export interface ActorSpirit {
  /** English spirit type of data/catalog/spirits.json ('Spirit of Fire'). */
  type: string;
  typeFr?: string;
  force: number;
  /** The magician who summoned it; their player controls it. */
  summonerId: ActorId;
  /** Services still owed (SR5 p. 302). */
  services: number;
  /** Bound spirit (SR5 p. 300): does not leave at sunrise / sunset. */
  bound: boolean;
  /** On the physical plane (token on the map), else astral. */
  materialized: boolean;
  /** Bound spirit at rest on its metaplane (false) or called to the summoner (true / absent). */
  present?: boolean;
  /** Chosen optional powers (English names). */
  optionalPowers: string[];
  ts: Timestamp;
}

/** PC or spawned NPC (`state.actors[id]`). Derived numbers are never stored: use derive()/deriveFull(). */
/** A roll pinned on the phone « My turn » screen (shared/pinned-rolls.ts): a roll preset, recomputed at roll time. */
export interface PinnedRoll {
  id: string;
  /** Name shown on the button (« Predator burst »). */
  name: string;
  skillId?: string;
  attr?: string;
  attr2?: string;
  /** Attribute-only test key (ROLL_TESTS: composure, defense…). */
  test?: string;
  /** Weapon attack: opens the roll dialog on that weapon (target, fire mode). */
  weaponId?: string;
  useSpec?: boolean;
  matrixLimit?: string;
  /** Label sent with the roll (English key or a name), as the roll dialog does. */
  label?: string;
}

export interface Actor {
  id: ActorId;
  type: ActorType;
  name: string;
  /** Real player's name (PC). */
  player?: string;
  /** Bestiary template of a spawned NPC. */
  templateId?: string;
  metatype: Metatype;
  /** Chummer metavariant (English). */
  metavariant?: string;
  /** Real name behind the street name. */
  realName?: string;
  age?: number | string;
  gender?: string;
  concept?: string;
  /** Image URL (/uploads/…, /assets/…, https://…). */
  portrait?: string;
  /** Rolls pinned by the player for the phone « My turn » screen. */
  pinnedRolls?: PinnedRoll[];
  /** Token color '#rrggbb'. */
  color?: string;
  /** Markdown. */
  bio?: string;
  /** Markdown, owner + GM (stripped from other players' views). */
  notes?: string;
  /** Markdown, GM only. */
  gmNotes?: string;
  /** NPC token disposition (templates, spawned NPCs). */
  disposition?: Disposition;
  attributes: Attributes;
  /** Bonuses from 'ware / powers (cap +4 applied by sr5.attr). */
  augmented?: Partial<Record<AttrKey, number>>;
  /** Extra initiative dice and flat bonus. */
  initiative?: { dice: number; bonus: number };
  /** Condition monitor overrides (grunts / critters). */
  monitors?: { physical?: number; stun?: number };
  /** Damage boxes filled. */
  condition: { physical: number; stun: number; overflow: number };
  /** max = attributes.EDG. */
  edge: { current: number };
  skills: Skill[];
  skillGroups?: SkillGroupRating[];
  knowledge: KnowledgeSkill[];
  qualities: Quality[];
  powers: AdeptPower[];
  spells: Spell[];
  complexForms?: ComplexForm[];
  weapons: Weapon[];
  armor: Armor[];
  augmentations: Augmentation[];
  gear: Gear[];
  containers?: Container[];
  vehicles: Vehicle[];
  matrix?: ActorMatrix;
  contacts: Contact[];
  sins: Sin[];
  lifestyles: Lifestyle[];
  martialArts: MartialArt[];
  /** Available karma. */
  karma: number;
  /** Career karma. */
  karmaTotal: number;
  nuyen: number;
  streetCred: number;
  notoriety: number;
  publicAwareness: number;
  vision?: ActorVision;
  npc?: NpcInfo;
  /** NPC: players don't see it at all. */
  hidden?: boolean;
  /** PC no longer played. */
  retired?: boolean;
  training?: TrainingJob[];
  magic?: ActorMagic;
  /** Summoned spirit (47-magic). */
  spirit?: ActorSpirit;
  afflictions?: Affliction[];
  /** Drugs, slap patches, crashes and custom effects running on the actor (35-gear). */
  effects?: ActiveEffect[];
  /** Doses taken per substance (35-gear; the GM's view only). */
  substanceUse?: Record<string, SubstanceUse>;
  /** Medical care of the current wound set (34-heal, SR5 pp. 205-209). Players see their own record only. */
  treatment?: Treatment;
  history: HistoryEntry[];
  /** Default account for payments: a SIN id or `'cash'` (`shared/bank.ts defaultAccount`). App-only. */
  bankPrimary?: string;
  /** Completed runs (stamps), app-only: never written to the .chum5. */
  runs?: RunStamp[];
  foundry?: FoundryLink;
  chummer?: ChummerLink;
  /**
   * Permanent id of the runner across tables (runner files: kept by every export and import; a duplicate gets none). A
   * file with the same id updates this runner instead of making a new one.
   */
  runnerId?: string;
  /** The runner's last export / import on this table: what it held then (shared/runner-sync.ts). */
  runnerSync?: RunnerSync;
  /** Linked copy of a shared runner (11-shared-runners): the hub version this sheet last synced with; 0 = never. */
  runnerLink?: { version: number };
  /** Legacy Foundry fields on old imports. */
  foundryWorld?: string;
  foundryImportedAt?: Timestamp;
  foundryHash?: string;
}

/** What a player sees of an NPC they do not control (10-characters filter). */
export interface NpcStub {
  id: ActorId;
  type: 'npc';
  name: string;
  portrait: string;
  color: string;
  metatype: Metatype;
  templateId: string | null;
  status: HealthStatus;
}

/** An actor in a client view: full sheet (GM; own and other PCs for players), or an NPC stub for players. */
export type ViewActor = Actor | NpcStub;

/**
 * Actor-shaped input of the shared rules functions (shared/*.ts): a full Actor, a bestiary Template, an NPC stub, a
 * chargen / enemy generator preview… Every field is optional and may be null: the rules read defensively.
 */
export type ActorLike = { [K in keyof Actor]?: Actor[K] | null };

/** The actor item lists (`ITEM_LISTS` of sheet-data.js) and their item types. */
export interface ActorItemLists {
  weapons: Weapon;
  armor: Armor;
  augmentations: Augmentation;
  gear: Gear;
  vehicles: Vehicle;
  contacts: Contact;
  sins: Sin;
  qualities: Quality;
  powers: AdeptPower;
  spells: Spell;
  knowledge: KnowledgeSkill;
  skills: Skill;
  complexForms: ComplexForm;
  skillGroups: SkillGroupRating;
  lifestyles: Lifestyle;
  martialArts: MartialArt;
}
export type ItemListName = keyof ActorItemLists;
/** Nested lists (`SUB_LISTS`): weapons → accessories, armor/vehicles → mods, gear → options, lifestyles → qualities, martialArts → techniques. */
export type SubListName = 'accessories' | 'mods' | 'options' | 'qualities' | 'techniques';

// =====================================================================================================================
// Bestiary & combat — owner: 30-combat.js
// =====================================================================================================================

/** NPC template (`state.bestiary[id]`): the Actor schema without runtime fields, plus a folder. GM only. */
export interface Template
  extends Omit<Actor, 'type' | 'templateId' | 'condition' | 'edge' | 'lifestyles' | 'martialArts' | 'contacts' | 'sins' | 'history' | 'runs' | 'karma' | 'karmaTotal' | 'nuyen' | 'streetCred' | 'notoriety' | 'publicAwareness'> {
  type: 'npc';
  /** 'Project Lazarus' | 'Gangs' | 'Sécurité corpo' | 'Générés'… */
  folder: string;
  /** Markdown. */
  description: string;
  tags?: string[];
  disposition: Exclude<Disposition, 'pc'>;
  initiative: { dice: number; bonus: number };
  vision: ActorVision;
  npc: NpcInfo;
  contacts?: Contact[];
  sins?: Sin[];
  lifestyles?: Lifestyle[];
  martialArts?: MartialArt[];
  /** Enemy generator preview only. */
  unitName?: string;
  /** Foundry VTT actor id (Foundry imports). */
  foundryId?: string;
}

export type CombatEntryKind = 'pc' | 'npc' | 'ic' | 'agent' | 'drone';

/** Action categories (SR5 p. 163): an Action Phase allows 1 Free + 2 Simple or 1 Complex; Interrupts cost initiative. */
/** Cover of an attack's target read from the map (SR5 p. 189-190; shared/vision.ts coverBetween). A suggestion: the defender ticks the chips. */
export interface AttackCover {
  level: 'none' | 'partial' | 'good';
  /** false: the shooter has no line of sight (Blind Fire, SR5 p. 178). */
  los: boolean;
  /** Rays (of 5) obscured. */
  obscured: number;
  /** Why: 'clear' | 'obstacle' | 'wall' | 'prone' (prone target at 20 m or more, no Take Cover needed) | 'noLos'. */
  reason?: 'clear' | 'obstacle' | 'wall' | 'prone' | 'noLos';
}

export type PhaseActionType = 'free' | 'simple' | 'complex' | 'interrupt';

/** An action taken in the current Initiative Pass (the action counter of the tracker, see shared/combat.ts). */
export interface SpentAction {
  id: string;
  type: PhaseActionType;
  /** Translatable label ({ t, params }) or a text typed by the user. */
  label: string | I18nMessage;
  /** Attack action: only one per Action Phase (SR5 p. 164). */
  attack?: boolean;
  /** Recorded by the app (attack roll, reload, Matrix action), not added by hand. */
  auto?: boolean;
  /** Interrupt actions: initiative paid. */
  cost?: number;
  /** PHASE_ACTIONS id when counted from the menu ('take-cover': the token's « à couvert » status follows it). */
  actionId?: string;
  /** It went over what the Action Phase allows (kept, shown as a warning). */
  over?: boolean;
  /** Drop Prone / Stand Up changed the token's status: taking the action back undoes it. */
  applied?: boolean;
  /** Full Defense: defense tests already made this turn when it was paid (no refund once one used it). */
  prior?: number;
}

/** One line of the initiative tracker. Players lose the roll details of entries they do not own. */
export interface CombatEntry {
  id: string;
  /** null for Matrix entries (IC, agent). */
  actorId: ActorId | null;
  tokenId: string | null;
  name: string;
  /** Matrix entries: translatable name. */
  nameI18n?: I18nMessage;
  kind: CombatEntryKind;
  disposition: Disposition;
  /** Initiative base (stripped for players on entries they do not own). */
  base?: number;
  dice?: number;
  rolls?: number[];
  /** Initiative total of the turn. */
  total?: number;
  /** Current initiative score (passes subtract 10). */
  score: number;
  wound?: number;
  /** Interrupt actions spent (dodge, full defense…). */
  adjust?: number;
  /** Actions taken in the current Initiative Pass (emptied at every pass and Combat Turn). */
  spent?: SpentAction[];
  /**
   * Progressive recoil (SR5 p. 175, shared/recoil.ts): rounds fired since the last Simple / Complex Action other than shooting,
   * across passes and Combat Turns.
   */
  recoil?: number;
  /**
   * Take Aim actions in a row (SR5 p. 166): +1 die or +1 Accuracy each on the next weapon attack, at most WIL/2 (rounded up).
   * Any other action (a Free one too) loses them; the attack uses them up (shared/recoil.ts aimBonus).
   */
  aim?: number;
  /** Pass in which the « Run » action was first counted this Combat Turn: running until its end (shared/running.ts). */
  ranPass?: number;
  /** Sprint actions of this Combat Turn (SR5 p. 162): tests made, metres added to the Run rate. */
  sprint?: { tests: number; meters: number };
  acted: boolean;
  delayed: boolean;
  /** GM only until revealed. */
  hidden: boolean;
  out: boolean;
  /** Unconscious / dead (condition monitors). */
  down: boolean;
  /** Initiative not rolled yet. */
  toRoll: boolean;
  seized: boolean;
  blitz?: boolean;
  mode?: InitMode;
  /** Matrix entries: `ic:<hostId>:<icId>` / `agent:<actorId>`. */
  matrixKey?: string;
  hostId?: string;
  icId?: string;
  /** Agent entries: the decker's actor id. Drone entries: the vehicle's owner. */
  ownerId?: ActorId;
  /** Drone entries (a vehicle on autopilot, Pilot × 2 + 4D6, SR5 p. 270): the owner's vehicle id. */
  vehicleId?: string;
}

/** `state.combat`. */
export interface CombatState {
  active: boolean;
  mapId: MapId | null;
  round: number;
  pass: number;
  /** Index of the current entry (recomputed in players' views). */
  turn: number;
  currentId: string | null;
  entries: CombatEntry[];
  startedAt?: Timestamp;
}

// =====================================================================================================================
// Attacks — owner: 33-attacks.js
// =====================================================================================================================

export type AttackKind = 'ranged' | 'melee' | 'blast' | 'toxin' | 'spell';
export type AttackStatus = 'defense' | 'soak' | 'missed' | 'done' | 'cancelled';
export type DamageType = 'P' | 'S';
export type BlastEffect = 'explosion' | 'smoke' | 'thermalSmoke' | 'gas' | 'flashpak';

export interface Attack {
  id: string;
  ts: Timestamp;
  mapId: MapId | null;
  kind: AttackKind;
  /** null in players' views when the attacker is hidden. */
  attackerId: ActorId | null;
  /** '?' in players' views when the attacker is hidden. */
  attackerName: string;
  attackLogId?: string;
  targetId: ActorId;
  targetTokenId: string | null;
  targetName: string;
  weaponName: BiName | null;
  actionId?: string;
  actionName?: string;
  hits: number;
  /** null = no damage code. */
  dv: number | null;
  type: DamageType;
  ap: number;
  reach?: number;
  /** Fire mode defense modifier. */
  defenseMod?: number;
  defenseLabel?: string;
  actionDefense?: number;
  noDamage?: boolean;
  range?: { band: string; meters: number };
  /** Ranged attack with both tokens on the map: line of sight and cover of the target read from the map (shared/vision.ts coverBetween). */
  cover?: AttackCover;
  /** Blast / gas: distance to the landing point in metres. */
  meters?: number;
  toxinId?: string;
  toxinName?: BiName;
  status: AttackStatus;
  defenseHits?: number;
  defenseLogId?: string;
  net?: number;
  modifiedDv?: number;
  soakHits?: number;
  soakLogId?: string;
  damage?: number;
  /** null when a toxin does no damage. */
  damageType?: DamageType | null;
  /** Toxin: Power − hits left. */
  left?: number;
  /** Toxin afflictions inflicted. */
  effects?: AfflictionKind[];
  manual?: boolean;
  resolvedTs?: Timestamp;
  gmOnly?: boolean;
  /** Astral combat (47-magic, SR5 p. 315): defense INT + LOG, soak with `soak` and no armor. */
  astral?: { soak: AttrKey };
  /** Natural attack of a critter (the weapon's `natural`): elemental effects, Engulf, Energy Aura backlash. */
  natural?: { power: NaturalAttackPower; element?: string | null };
  /**
   * The target is a vehicle of `targetId` (its owner): defense by the driver (REA + INT) or the drone (Pilot + Maneuvering
   * [Handling]), soak Body + Armor, no damage under the Armor (SR5 p. 199, 205).
   */
  vehicle?: { vehicleId: string; name: string };
  /**
   * The target is aboard a vehicle and the attacker outside it (Damage and Passengers, SR5 p. 205): Good Cover +4, moving
   * vehicle +3, −2 cramped, and the vehicle's Armor added to theirs on the soak. `manual`: ticked by the defender (no interior).
   */
  passenger?: { ownerId: ActorId | null; vehicleId: string | null; name: string; armor: number; moving: boolean; manual?: boolean };
  /** Electrical damage: a vehicle takes it as Physical (SR5 p. 199). */
  electric?: boolean;
  /**
   * Called shot: at a vehicle component (Run & Gun p. 115, `vehicle` set): its id in shared/vehicles.ts VEHICLE_CALLED_SHOTS;
   * at a character (SR5 p. 195-196): its id in shared/combat.ts CALLED_SHOTS.
   */
  calledShot?: string;
  /** The attack roll glitched ('glitch') or critically glitched ('critical'): Knock Down makes the attacker fall (SR5 p. 195). */
  glitch?: 'glitch' | 'critical';
  /** Gel rounds: the target's Physical limit is 2 lower for knockdown (SR5 p. 434). */
  gel?: boolean;
  /** Splitting the Damage (SR5 p. 196): the boxes that went to each track. */
  split?: { P: number; S: number };
  /** The attack knocked the target down (prone, SR5 p. 194-195). */
  knockdown?: boolean;
  /** Superior Position (Run & Gun p. 119): the attacker holds / clinches the target, +2 dice. */
  superior?: boolean;
  /** Specific Target (Run & Gun p. 112-115): the location aimed at (shared/combat.ts HIT_LOCATIONS). */
  location?: string;
  /** Specific Target: the effects the attacker wants, in order; one per net hit after the first applies if the target is damaged. */
  wantEffects?: string[];
  /** Specific Target: the effects applied after the soak. */
  hitEffects?: string[];
  /** A piercing weapon (firearm, bow, thrown, blade): a gut hit can cause Slow Death (Run & Gun p. 113). */
  piercing?: boolean;
  /** An ammo shot's damage resisted with Body alone, no armor (Run & Gun p. 116-118). */
  bodyOnly?: boolean;
  /** Specific Target with AV / assault cannon rounds: the location's DV limit doubles (Up the Ante, Run & Gun p. 118). */
  upTheAnte?: boolean;
  /** Specific Target with stun / AV rounds: a localized effect on top (That Hit the Spot!, Run & Gun p. 117). */
  hitTheSpot?: boolean;
  /** Multiple Attacks (SR5 p. 196): this attack's place among them, `index` of `of` (0-based). */
  multi?: { index: number; of: number };
  /** Break Weapon (Run & Gun p. 111): what the attacker damages, the weapon's Accuracy or its Reach. */
  breakWhat?: 'accuracy' | 'reach';
  /** A Feint of the attacker (Run & Gun p. 111-112) used up by this attack: the defender's dice penalty. */
  feint?: number;
  /** Technique / quality that lowered the called shot penalty (Run & Gun p. 135-141), for the log. */
  shotEase?: number;
  /** The attacker rams with this vehicle of `attackerId` (SR5 p. 203): melee, DV from the Ramming Damage Table, AP −6. */
  /** `self`: what the rammer takes when it is not half of the DV (ram plate, Rigger 5.0 p. 161). */
  ram?: { vehicleId: string; name: string; metersPerTurn: number; self?: number };
  /** Dice of the vehicle's safety systems on the soak of somebody aboard: a crash or a ram (Rigger 5.0 p. 156, 159). */
  safety?: number;
  /** Biofeedback of a jumped-in rigger (half the vehicle's boxes, dumpshock): resisted with WIL + Firewall, no armor (SR5 p. 229, 266). */
  feedback?: boolean;
  /** Combat spell (kind 'spell', 47-magic): direct = resisted with `resist`, no soak; indirect = dodge then soak. */
  spell?: { mode: 'direct' | 'indirect'; resist: AttrKey; resist2?: AttrKey | null; force: number; element?: string | null; castLogId?: string };
  /** Explosive charge (36-demolitions): the damage stays Physical whatever the armor (Run & Gun p. 187). */
  physical?: boolean;
  /** Explosive charge that caused it (36-demolitions charge id). */
  chargeId?: string;
  /** What happens on a hit (a slap patch or a syringe on an unwilling target, SR5 p. 451): 33-attacks runs attackHitHooks. */
  onHit?: { kind: 'gear'; actorId: ActorId; gearId: string; actionId: string; options?: Record<string, unknown> };
}

/** An actor caught in a blast. */
export interface BlastHit {
  actorId: ActorId;
  tokenId: string;
  name: string;
  dv: number;
  meters: number;
  attackId: string;
}

/** Area weapon landing (`attacks.blasts`, max 12). */
export interface Blast {
  id: string;
  ts: Timestamp;
  mapId: MapId;
  attackerId: ActorId;
  attackerName: string;
  weaponName: BiName;
  /** Thrower's cell (null without a token). */
  from: Point | null;
  aim: Point;
  /** Landing cell (may be fractional). */
  x: number;
  y: number;
  /** Scatter distance in metres. */
  meters: number;
  scattered: boolean;
  /** Scatter direction dice. */
  dir: number[] | null;
  dist: number[] | null;
  fumble?: boolean;
  glitch?: boolean;
  hitsRolled: number;
  dv: number | null;
  type: DamageType;
  ap: number;
  /** DV lost per metre (null: no blast profile). */
  falloff?: number | null;
  /** Radius in metres (null: no blast profile). */
  radius?: number | null;
  /** Reach in metres. */
  reach: number;
  hits: BlastHit[];
  gmOnly?: boolean;
  effect?: BlastEffect | null;
  until?: EffectUntil;
  toxinId?: string;
  toxinName?: BiName;
}

/** Per-actor Combat Turn record (GM view). */
export interface AttackTurnRecord {
  /** combatTurnKey 'startedAt:round'. */
  key: string;
  defended: number;
  /** Defense option ids paid for the turn. */
  boosts: string[];
  /** Once-per-turn action ids used. */
  once: string[];
  /** Dodge / Parry / Block paid in advance from the tracker: the next ones cost nothing. */
  prepaid?: number;
}

/** `state.attacks`. */
export interface AttacksState {
  /** Newest first, max 60. */
  list: Attack[];
  blasts: Blast[];
  /** GM only. */
  turn: Record<ActorId, AttackTurnRecord>;
  /** Grapples in progress: subdued / clinched characters (SR5 p. 195, Run & Gun p. 119-120). */
  holds?: Hold[];
  /** Called shots at characters the table allows (shared/combat.ts CALLED_SHOTS ids); absent = all. GM setting. */
  calledShots?: string[];
  /** Openings left by a Feint or a failed Disarm (Run & Gun p. 111), used up by the next attack between the two. */
  openings?: Opening[];
}

/**
 * An opening (`attacks.openings`): `attackerId`'s next attack against `defenderId` gets `value` — a Feint: the defender's dice
 * (negative, Run & Gun p. 111-112); a failed Disarm: the attack dice with `weaponId` (+2, Run & Gun p. 111).
 */
export interface Opening {
  id: string;
  kind: 'feint' | 'counter';
  attackerId: ActorId;
  defenderId: ActorId;
  value: number;
  weaponId?: string;
  until: EffectUntil;
  ts: Timestamp;
}

/**
 * A grapple (`attacks.holds`): `holderId` subdues (Subduing, SR5 p. 195), clinches (Run & Gun p. 119), entangles (Called Shot:
 * Entanglement, p. 111) or pins (Called Shot: Pin, p. 112) `heldId`. `net`: the hold's net hits, the threshold of an Escape test
 * (Run & Gun p. 120). Subdue / clinch: the holder has Superior Position (+2 dice against the held).
 */
export interface Hold {
  id: string;
  kind: 'subdue' | 'clinch' | 'entangle' | 'pin';
  /** Pin: the boxes the held still owes for a failed Break Free this Action Phase when ripping free (Run & Gun p. 112). */
  shortfall?: number;
  holderId: ActorId;
  holderName: string;
  heldId: ActorId;
  heldName: string;
  net: number;
  mapId: MapId | null;
  ts: Timestamp;
  gmOnly?: boolean;
}

/** `view.attacks` of a player: no `turn`, plus their own characters' turn records. */
export interface AttacksView {
  list: Attack[];
  blasts: Blast[];
  holds?: Hold[];
  calledShots?: string[];
  openings?: Opening[];
  turn?: Record<ActorId, AttackTurnRecord>;
  myTurn?: Record<ActorId, Omit<AttackTurnRecord, 'key'>>;
}

// =====================================================================================================================
// Maps — owner: 20-maps.js (library links: 22-maplib.js)
// =====================================================================================================================

export type DoorState = 'open' | 'closed' | 'locked';
export type DoorKind = 'door' | 'gate' | 'shutter' | 'secret';
export type Lighting = 'bright' | 'dim' | 'dark';
export type MapTheme = 'street' | 'bar' | 'corp' | 'lab' | 'industrial' | 'residential' | 'matrix' | 'club';

/** Tile door (the cell holds 'D'). Players: locked shows as closed, closed secret doors are absent (rendered as walls). */
export interface MapDoor {
  id: string;
  /** Cell. */
  x: number;
  y: number;
  state: DoorState;
  kind: DoorKind;
  name?: string;
  /** Lock bypassed with `gear/lock` (shared/locks.ts). A locked door without one opens only by the GM. Players: kind and caseOpen. */
  lock?: DoorLock;
}

/** Kind of door lock (SR5 p. 359-360): mechanical key lock or maglock with a keypad, a cardreader, a biometric scanner. */
export type DoorLockKind = 'key' | 'keypad' | 'cardreader' | 'biometric';
/** A step of bypassing a lock (`gear/lock`): extended pick / case / rewire, opposed sequence / passkey. */
export type LockStep = 'pick' | 'case' | 'rewire' | 'sequence' | 'passkey';
/** Lock of a door (tile or segment). The view filter sends players only `kind` and `caseOpen`. */
export interface DoorLock {
  kind: DoorLockKind;
  /** Lock / maglock rating 1-6 (GM only). */
  rating: number;
  /** Anti-tamper system 1-4 (GM only; maglocks). */
  antiTamper?: number;
  /** Maglock case removed (SR5 p. 359). */
  caseOpen?: boolean;
  /** Extended test under way in combat (GM only): another actor starting resets it. */
  progress?: { actorId: ActorId; step: 'pick' | 'case' | 'rewire'; hits: number; rolls: number };
  /** Anti-tamper tripped (GM only). */
  alarm?: boolean;
}

export interface MapLight {
  id: string;
  /** Cell. */
  x: number;
  y: number;
  /** Radius in cells. */
  radius: number;
  color: string;
  on: boolean;
  /** GM label (stripped for players). */
  name?: string;
}

/** Labelled room / zone. */
export interface MapRegion {
  id: string;
  name: string;
  /** Top-left cell and size in cells. */
  x: number;
  y: number;
  w: number;
  h: number;
  color?: string;
  gmOnly: boolean;
  /** Camera zone driven by a Matrix host device: 'on' filmed, 'off' feed cut. Absent = no camera. */
  cams?: 'on' | 'off';
}

/** GM pin. Never sent to players. */
export interface MapNote {
  id: string;
  x: number;
  y: number;
  text: string;
  gmOnly: true;
}

/** What a drawing is (rules and caps in shared/drawings.ts). */
export type DrawingKind = 'pen' | 'arrow' | 'line' | 'rect' | 'circle' | 'text';
/** 'party': everyone sees it (table displays too); 'gm': the GM's prep notes, never sent to players. */
export type DrawingLayer = 'party' | 'gm';

/** A drawing on a map (pen stroke, arrow, line, area, label). Points in cell units (floats, origin = grid top-left). */
export interface MapDrawing {
  id: string;
  /** Author's user id ('gm' for the GM). */
  by: UserId;
  layer: DrawingLayer;
  kind: DrawingKind;
  /** pen: the stroke (simplified); arrow / line: from, to; rect: two corners; circle: centre, a point on the edge; text: anchor. */
  points: Array<[number, number]>;
  /** One of DRAW_COLORS. */
  color: string;
  /** One of DRAW_WIDTHS (screen px at the reference zoom). */
  width: number;
  /** rect / circle: light fill. */
  fill?: boolean;
  /** text: the label. */
  text?: string;
  ts: Timestamp;
}

/** Door carried by a segment wall. */
export interface WallDoor {
  state: DoorState;
  kind: 'door' | 'secret';
  name?: string;
  /** See MapDoor.lock. */
  lock?: DoorLock;
}

/** Thin wall between / through cells (Foundry imports, library maps). Coordinates in CELL units (floats), origin = grid top-left. */
export interface MapWall {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Blocks movement. */
  move: boolean;
  /** Blocks sight (a window: move true, sight false). */
  sight: boolean;
  door: WallDoor | null;
  /** One-way wall in Foundry. */
  foundry?: { dir: number };
}

/** Image under / instead of the tiles. x/y/w/h in cells. */
export interface MapBackground {
  url: string;
  opacity: number;
  /** 'image': the image IS the floor (no tile art); 'underlay': tiles drawn over it. */
  mode: 'image' | 'underlay';
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Link of a table map to a server-wide library map (GM only, stripped for players). */
export interface MapLibraryLink {
  slug: string;
  version: number;
  linkedAt?: Timestamp;
  syncedAt?: Timestamp;
  /** Linked automatically from a Foundry fragmaps-free scene. */
  migrated?: boolean;
}

export interface TokenVision {
  lowLight?: boolean;
  thermo?: boolean;
  /** Cells. */
  darkRange?: number;
}

export interface Token {
  id: string;
  actorId: ActorId | null;
  name: string;
  /** Integer cells. */
  x: number;
  y: number;
  /** Cells per side (1–4). */
  size: number;
  color?: string;
  img?: string;
  disposition: Disposition;
  /** GM only. */
  hidden: boolean;
  /** Stripped for players on tokens they do not own. */
  vision?: TokenVision;
  /** Torch / flashlight: radius in cells. */
  light?: { radius: number; color: string };
  /** Markers: 'à terre', 'inconscient', 'mort'… (French). */
  status?: string[];
  /** Last move path as [x, y] cells (players see only its visible tail). */
  lastMove?: { path: Array<[number, number]>; ts: Timestamp };
  /** Combat movement used this Combat Turn, in metres. `running`: over the Walk rate, until the end of the turn (shared/running.ts). */
  moveBudget?: { key: string; meters: number; running?: boolean };
  /** Astral form (projecting magician, spirit on the astral plane): seen only by astral viewers (47-magic filter). */
  astral?: boolean;
  /** A vehicle / drone of `actorId` (its owner): `actor.vehicles[].id` (34-vehicles). */
  vehicleId?: string;
  /** Vehicle tokens: where its last move turned it, in degrees clockwise, 0 = right (shared/heading.ts). Absent = right. */
  facing?: number;
}

/**
 * A table map (`state.maps[id]`). Players only receive the shown map, masked to what they know: unknown tiles become ' ',
 * no notes / description / GM regions / library link, and `explored` holds only their own key plus `visible`.
 */
export interface GameMap {
  id: MapId;
  name: string;
  folder?: string;
  /** Markdown, GM only. */
  description?: string;
  /** Size in cells. */
  width: number;
  height: number;
  metersPerCell: number;
  /** `height` rows of `width` chars (tile legend in ARCHITECTURE.md « Maps »). */
  tiles: string[];
  doors: MapDoor[];
  lights: MapLight[];
  /** Ambient light. */
  lighting: Lighting;
  /** Environmental modifier levels 0–3 (absent = clear, no wind). */
  weather?: { visibility: number; wind: number };
  regions: MapRegion[];
  notes: MapNote[];
  /** Pen strokes, arrows, areas and labels (players only get the 'party' layer). */
  drawings: MapDrawing[];
  /** Players may draw on the party layer (default true; the GM always may). */
  playersDraw: boolean;
  tokens: Token[];
  walls: MapWall[];
  /** Fog-of-war memory per user (bit field encoded by the maps module). */
  explored: Record<UserId, string>;
  /** Player view only: cells visible right now (same encoding as `explored`). */
  visible?: string;
  /** false = players see the whole map. */
  fog: boolean;
  /** The party shares what any PC sees. */
  sharedVision: boolean;
  /** GM freeze: players can't move tokens. */
  movementLocked: boolean;
  background?: MapBackground;
  theme: MapTheme;
  library?: MapLibraryLink;
  /** Foundry scene thumbnail URL. */
  thumb?: string;
  foundry?: { id: string; world: string; importedAt: Timestamp; hash?: string };
  /** A runner's home map (lifestyle.home.mapId points back here). */
  home?: { actorId: ActorId; lifestyleId: string };
  /** Inside of a vehicle (34-vehicles): `actor.vehicles[].interiorMapId` points back. */
  interior?: MapInterior;
}

/** `GameMap.interior`: the vehicle whose inside the map is. */
export interface MapInterior {
  actorId: ActorId;
  vehicleId: string;
  /** Driver's seat: whoever sits there drives (`vehicle.driverId`). */
  driverSeat: { x: number; y: number } | null;
  /** The actor the driver's seat put at the controls (cleared when they leave it). */
  seated?: ActorId;
  /** Players see inside (a runner's vehicle always; an NPC's when the GM opens it). */
  shown?: boolean;
  /** Made from the real cabin of the vehicle's 3D pack. */
  cabin?: boolean;
  /** View only, never stored: the real centre of the seats of that cabin, [column, row, x, y] (shared/interiors.ts Cabin). */
  seats?: Array<[number, number, number, number]>;
  /** View only, never stored: what the vehicle's upgrades and mounted weapons look like (34-vehicles, shared/interiors.ts). */
  fittings?: FittingInfo[];
}

/** `state.scene`. */
export interface SceneState {
  /** The map players currently see. */
  activeMapId: MapId | null;
}

// =====================================================================================================================
// Shop — owner: 40-shop.js
// =====================================================================================================================

export type Legality = '' | 'R' | 'F';
export type ShopApproval = 'never' | 'restricted' | 'always';
export type AvailTestMode = 'required' | 'helper' | 'off';
export type OrderKind = 'buy' | 'sell' | 'give' | 'karma' | 'fence' | 'expense' | 'trade';
/** When a resale (`shop/sell`) waits for the GM: never (shop approval rules only), looted items only, always. */
export type SaleApproval = 'never' | 'loot' | 'always';
export type OrderStatus = 'pending' | 'approved' | 'denied' | 'done' | 'cancelled';

/** GM-curated item / fixer deal. */
export interface ShopSpecial {
  id: string;
  name: string;
  category?: string;
  /** Catalog file it is sold as. */
  file: CatalogFile;
  cost: number;
  originalCost?: number | null;
  avail: string;
  /** null = unlimited. */
  stock: number | null;
  notes?: string;
  /** GM only (stripped for players). */
  gmNotes?: string;
  /** Hidden from players. */
  hidden?: boolean;
  /** Reserved for these runners. */
  forActorIds?: ActorId[];
  rating?: number | null;
  grade?: WareGrade;
  /** Number, or the GM's raw text ('' = none). */
  essence?: number | string | null;
  catalogRef?: string | null;
  stats?: CatalogStats;
}

/** One item of a bundle: a catalog ref (or 'special:<id>') like a cart line, without upgrade targets. */
export interface ShopBundleItem {
  ref: string;
  qty: number;
  rating?: number | null;
  grade?: WareGrade;
  /** Name when saved (display; the server prices from the ref). */
  name?: string;
}

/**
 * A GM bundle in a shop (`shop.stores[].bundles`): several items sold together, at a fixed price or a % off their sum.
 * Bought at once (no availability test, no approval: the GM made it available), stock optional.
 */
export interface ShopBundle {
  id: string;
  name: string;
  notes?: string;
  items: ShopBundleItem[];
  price: { kind: 'fixed' | 'percent'; value: number };
  /** null = unlimited. */
  stock: number | null;
  hidden?: boolean;
  /** Reserved for these runners. */
  forActorIds?: ActorId[];
}

/** Availability test claimed by an order line. */
export interface OrderLineAvailTest {
  id: string;
  hits: number;
  availHits: number;
  net: number;
  avail: number;
  baseHours: number;
  delayHours: number | null;
  tries: number;
  tie?: boolean;
  glitch?: boolean;
  contact?: string;
  overpay?: number;
}

/** One line of a shop order (priced and validated by the server). */
export interface OrderLine {
  /** Catalog id or 'special:<id>'. */
  ref: string;
  specialId?: string;
  catalogId?: string;
  file?: CatalogFile;
  /** English for a catalog item, with both languages beside it (itemLabel). */
  name: string;
  nameEn?: string;
  nameFr?: string;
  category?: string;
  categoryEn?: string;
  categoryFr?: string;
  qty: number;
  rating?: number | null;
  grade?: WareGrade | null;
  /** null on sell lines the GM prices. */
  unitCost: number | null;
  availValue?: number;
  legality?: Legality;
  essence?: number;
  stats?: CatalogStats;
  variablePrice?: boolean;
  /** Upgrade target (weapon / armor / vehicle / lifestyle). */
  target?: { list: string; itemId: string; name: string; nameEn?: string; nameFr?: string };
  /** Accessory: its mount point. Vehicle mod: the options of a new weapon mount (shared/mounts.ts mountCode), or the id of the mount it goes on. */
  mount?: MountPoint | (string & {});
  /** A new weapon mount: what sets it apart (UI keys), its place on the 3D model, and the weapon to put on it: an owned one (its id) or a bought one (its catalog id). */
  traits?: string[];
  place?: string;
  gun?: string;
  /** Vehicle part: the fitted one (its mod id) this line changes, instead of adding one. */
  change?: string;
  capacity?: number;
  slots?: number;
  effects?: Partial<Record<VehicleStatKey, number>>;
  effectsOff?: Partial<Record<'handling' | 'speed', number>>;
  sets?: Partial<Record<VehicleStatKey, number>>;
  /** Lifestyle options: rent change. */
  monthlyDelta?: number;
  monthlyCost?: number;
  lowersRent?: boolean;
  /** Part its host should have come with (image link of cybereyes): free, delivered as included. */
  included?: boolean;
  /** Value of the installed part (resale). */
  price?: number;
  lifestyleName?: string;
  primary?: boolean;
  setMatrix?: boolean;
  /** Skillsoft: its skill, picked at purchase (shared/skillsofts.ts). */
  choice?: string;
  /** Sell lines: list and id of the sold item, and the sold sub-item. */
  list?: string;
  itemId?: string;
  subId?: string;
  /** Karma orders (martial arts). */
  karma?: number;
  techniqueIds?: string[];
  /** Karma orders: names of the techniques learnt. */
  techniques?: string[];
  availTest?: OrderLineAvailTest;
  /** Overpay surcharge per unit (included in the total). */
  surcharge?: number;
  /** Sell / fence lines: the item is hot loot, and where it was looted. */
  hot?: boolean;
  lootFrom?: string;
}

export interface ShopOrder {
  id: string;
  ts: Timestamp;
  /** Shop of a buy / sell (absent: older orders, the first shop). */
  storeId?: string;
  actorId: ActorId;
  userId: UserId;
  /** 'MJ' or the player's name. */
  by?: string;
  kind: OrderKind;
  items: OrderLine[];
  /** null = sell price to be set by the GM. */
  total: number | null;
  /** Karma orders. */
  karma?: number;
  status: OrderStatus;
  /** 'restricted', 'price', 'rent'… why it waits for the GM. */
  flags?: string[];
  gmNote?: string;
  resolvedTs?: Timestamp;
  /** Account paid with / credited (a SIN id or `'cash'`; `shared/bank.ts`). */
  account?: string;
  /** Fence orders: the deal (`shop.fences`) with the rolls and the computed price. */
  fenceId?: string;
  /** Barter (fence orders): the service the runner wants in exchange. */
  barter?: string;
  /** Buy orders: GM deals applied (`shop.discounts`), nuyen off each; `total` is already net of them. */
  discounts?: { id: string; label?: string; amount: number }[];
  /** Bundle purchases (`shop/buyBundle`): the bundle's name. */
  bundle?: string;
  /** Bundle purchases: the bundle's id (a denied / cancelled order gives its stock back). */
  bundleId?: string;
  /** Expense orders (`shop/requestExpense`): what the nuyen pay for (a bribe, a cab…). */
  reason?: string;
  /** Trade orders (`shop.trades`, accepted): the runner's items that went to the shop; `items` = what they received,
   * `total` = nuyen the runner paid (negative: received). */
  taken?: OrderLine[];
}

/**
 * A GM's trade offer to one runner (`shop.trades`): items the runner gets (`give`, priced like cart lines) and items
 * they hand over (`take`: list / itemId / qty, like a resale), for a fixed amount of nuyen (`nuyen` > 0: the runner
 * pays; < 0: the runner is paid; 0: a straight swap). The runner accepts or declines; the GM can withdraw it.
 */
export interface ShopTrade {
  id: string;
  ts: Timestamp;
  actorId: ActorId;
  label?: string;
  note?: string;
  give: OrderLine[];
  take: OrderLine[];
  nuyen: number;
  status: 'offered' | 'accepted' | 'declined' | 'cancelled';
  resolvedTs?: Timestamp;
  /** Accepted: the order recorded in the history (`kind: 'trade'`). */
  orderId?: string;
  /** Account the runner paid with / was paid on. */
  account?: string;
}

/**
 * A GM deal on one runner's cart (`shop.discounts`): a % or a fixed nuyen reduction on the whole cart or on one item
 * (`ref`, a catalog id or 'special:<id>'). One-time: the next purchase it applies to uses it (`status: 'used'`,
 * `orderId`); a denied / cancelled order gives it back. Pure rule `applyDiscounts` in client/modules/shop/rules.ts.
 */
export interface ShopDiscount {
  id: string;
  ts: Timestamp;
  actorId: ActorId;
  scope: 'cart' | 'item';
  /** scope 'item': the item it applies to (every cart line with this ref). */
  ref?: string;
  /** scope 'item': the item's name, for display. */
  itemName?: string;
  kind: 'percent' | 'amount';
  /** Percent (1-100) or nuyen. */
  value: number;
  /** Shown to the player (« Fixer's favour »). */
  label?: string;
  status: 'open' | 'used';
  orderId?: string;
}

/** How a runner gets rid of goods (SR5 p. 418-419, Run Faster p. 148, 174, 222). */
export type FenceMethod = 'fence' | 'contact' | 'madeMan' | 'pawn' | 'barter';
/** searching → found → offer (fence); offer at once (contact, Made Man, pawn, barter); → pending (order) → done / denied. */
export type FenceStatus = 'searching' | 'found' | 'offer' | 'pending' | 'done' | 'denied' | 'cancelled' | 'failed';

/** One item of a fence deal. */
export interface FenceItem {
  list: 'weapons' | 'armor' | 'augmentations' | 'gear' | 'vehicles';
  itemId: string;
  name: string;
  qty: number;
  /** Listed value per unit (100 %, installed parts included); null = unknown (barter only). */
  value: number | null;
  avail: number;
  legality: Legality;
  hot?: boolean;
  /** Legal goods without an Availability (SR5 p. 418): a fence pays a couple of nuyen at most. */
  standard?: boolean;
  lootFrom?: string;
}

/** One interval of the Extended Etiquette test (live hits read from the log entry). */
export interface FenceSearchRoll {
  logId: string;
  hits: number;
  glitch?: boolean;
  critGlitch?: boolean;
  helpHits?: number;
}

/** A fencing deal (`shop.fences`, max 200; players see their own actors' only). */
export interface FenceDeal {
  id: string;
  ts: Timestamp;
  actorId: ActorId;
  userId: UserId;
  method: FenceMethod;
  items: FenceItem[];
  /** Total listed value (standard goods at their couple of nuyen). */
  value: number;
  status: FenceStatus;
  contactId?: string;
  contactName?: string;
  loyalty?: number;
  /** Step 1, find a buyer: Extended Etiquette + CHA [Social] (10, interval = Delivery Times by value). */
  search?: {
    threshold: number;
    intervalHours: number;
    /** Highest Availability of the bundle: Teamwork dice. */
    avail: number;
    rolls: FenceSearchRoll[];
    /** In-game time when the buyer was found (intervals × interval). */
    foundHours?: number;
  };
  /** Step 2, haggle: Opposed Negotiation + CHA [Social]. */
  haggle?: {
    logId: string;
    hits: number;
    /** '' = the default buyer of Professional Rating `buyerRating`. */
    buyer: string;
    buyerRating?: number;
    buyerPool: number;
    buyerLimit: number;
    buyerHits: number;
    net: number;
    glitch?: boolean;
    critGlitch?: boolean;
  };
  /** The GM's pick for the haggle: an NPC actor / bestiary template by name, or a Professional Rating (default: `shop.fenceRating`). */
  buyerName?: string;
  buyerRating?: number;
  /** Buyers tried (walking away from an offer starts a new search). */
  buyers: number;
  /** Percent of the listed value offered; null = the GM sets the value (barter). */
  pct?: number | null;
  offer?: number | null;
  orderId?: string;
  /** 'glitch' (search: unwanted attention), 'insult' (haggle glitch), 'critGlitch', 'hot', 'standard'. */
  flags?: string[];
}

/** The buyer of the haggle (GM's pick): an NPC actor or a bestiary template, else the default buyer of `shop.fenceRating`. */
export interface FenceBuyer {
  name: string;
  pool: number;
  limit: number;
}

// =====================================================================================================================
// Loot — owner: 41-loot.ts
// =====================================================================================================================

/** An actor list loot items go to. */
export type LootList = 'weapons' | 'armor' | 'gear' | 'vehicles';

/** One line of a loot pool: an item (snapshot taken from an NPC, a catalog item or a custom one) or nuyen. */
export interface LootLine {
  id: string;
  kind: 'item' | 'nuyen';
  list?: LootList;
  /** Item snapshot (fresh ids when handed out). */
  item?: Weapon | Armor | Gear | Vehicle;
  /** Units (gear stacks, grenades) or nuyen. */
  qty: number;
  hot?: boolean;
  /** NPC name (or pool name) shown as « taken from ». */
  from: string;
  /** The NPC and its item: removed from the NPC when handed out. */
  sourceActorId?: ActorId;
  sourceItemId?: string;
  /** A player claimed this line of a shared pool; the GM confirms. */
  claim?: { actorId: ActorId; userId: UserId; ts: Timestamp };
}

/** A loot pool (`state.loot.pools`): opened and edited by the GM, handed out by the GM or claimed by the players. */
export interface LootPool {
  id: string;
  ts: Timestamp;
  name: string;
  /** NPCs it was opened from. */
  sourceActorIds: ActorId[];
  /** GM note (the templates' « Loot » text). Stripped for players. */
  note?: string;
  lines: LootLine[];
  /** On the party table: players see it and claim lines. */
  shared?: boolean;
}

export interface LootState {
  pools: LootPool[];
}

// Trade between characters — owner: 42-trade.ts, credstick rules in shared/credsticks.ts

/** Lists whose items can be handed over. */
export type TradeList = 'weapons' | 'armor' | 'gear';

/** One item of an offer. Name / balance / contents are as they were when it was offered (display only). */
export interface TradeItem {
  list: TradeList;
  itemId: string;
  /** Units handed over (part of a stack). */
  qty: number;
  name: string | BiName;
  /** Credstick: its balance when offered (the balance at acceptance is what moves). */
  credit?: number;
  /** Bag: how many items it holds (they go with it). */
  contents?: number;
}

/** Items offered by one character to another (`state.trade.offers`): nothing moves until the receiver accepts. */
export interface TradeOffer {
  id: string;
  ts: Timestamp;
  fromActorId: ActorId;
  toActorId: ActorId;
  /** Who made the offer. */
  userId: UserId;
  items: TradeItem[];
  /** ≤ 200 characters. */
  note?: string;
}

export interface TradeState {
  offers: TradeOffer[];
}

/** Stored availability test (max 300; players see their own actors' only). */
export interface AvailTest {
  id: string;
  ts: Timestamp;
  actorId: ActorId;
  userId: UserId;
  /** Catalog ref searched. */
  ref: string;
  targetId?: string;
  name: string;
  avail: number;
  legality: Legality;
  availHits: number;
  hits: number;
  glitch: boolean;
  critGlitch: boolean;
  overpay?: number;
  /** Log entry of the roll (live hits are read from it). */
  logId: string;
  baseHours: number;
  tries: number;
  status: 'open' | 'used';
  orderId?: string;
  contactId?: string;
  contactName?: string;
}

/** A contact's stats from an NPC actor / bestiary template of the same name (shared/contacts.js contactSheet). */
export interface ContactSheet {
  id: string;
  name: string;
  connection: number;
  /** A sheet was found. */
  known: boolean;
  /** Name of the NPC / template the stats come from. */
  source?: string;
  portrait?: string;
  color?: string;
  cha?: number;
  negotiation?: number;
  pool?: number;
  defaulting?: boolean;
  etiquette?: number;
  etiquetteDefaulting?: boolean;
  social?: number;
  limit?: number;
}

/** Settings and goods of one shop (each `state.shop.stores` entry). */
export interface ShopSettings {
  open: boolean;
  /** Percent. */
  markup: number;
  /** Percent of the price paid back. */
  sellRate: number;
  maxAvail: number;
  allowRestricted: boolean;
  allowForbidden: boolean;
  approval: ShopApproval;
  availTest: AvailTestMode;
  /** Items with Availability ≤ availFree need no test. */
  availFree: number;
  /** When a resale needs the GM (fence deals always do). */
  saleApproval: SaleApproval;
  /** Catalog files on sale. */
  categories: Partial<Record<CatalogFile, boolean>>;
  specials: ShopSpecial[];
  /** GM bundles (players see the visible ones meant for them). */
  bundles: ShopBundle[];
  /** Seed specials the GM deleted (GM only; the 'cabana' shop holds the seed deals). */
  removedSeedIds?: string[];
}

/** A shop of the table: the GM creates, renames and removes them. Cabana is the first one of older tables. */
export interface ShopStore extends ShopSettings {
  id: string;
  name: string;
  /** Line players see under the name (the fixer's words). Seed text is an English key, translated. */
  tagline?: string;
  /** Runners who see this shop (absent / empty: every runner). Stripped from players' views. */
  forActorIds?: ActorId[];
}

/** `state.shop`. */
export interface ShopState {
  /**
   * The street: shopping with no shop — unknown sources and the runner's contacts (id 'street', name 'Street'). Its own
   * settings; never deals, bundles, tagline or visibility. What players use unless they open a shop.
   */
  street: ShopStore;
  /** The shops (players see the ones meant for their runners); there may be none. */
  stores: ShopStore[];
  orders: ShopOrder[];
  availTests: AvailTest[];
  /** Actors whose historic Chummer upgrades were restored (GM only). */
  restored?: ActorId[];
  /** Player view only: who can run an availability search for each of their runners. */
  contactSearch?: Record<ActorId, ContactSheet[]>;
  /** Professional Rating of the default fence buyer (haggle). */
  fenceRating: number;
  fences: FenceDeal[];
  /** GM deals on runners' carts (players see their own runners' ones). */
  discounts: ShopDiscount[];
  /** GM trade offers (players see their own runners' ones). */
  trades: ShopTrade[];
  /** Vehicle books switched by the GM (shared/garage.ts); a book left out follows the table's rulebook library. */
  books?: Partial<Record<VehicleBook, boolean>>;
  /** Views only: the vehicle books that are on. */
  booksOn?: VehicleBook[];
}

/** Books the garage can use besides the core rules: Rigger 5.0, Run & Gun, Stolen Souls. */
export type VehicleBook = 'R5' | 'RG' | 'SS';

// =====================================================================================================================
// Training — owner: 50-training.js, rules shared/advancement.js
// =====================================================================================================================

export type TrainingKind =
  | 'attribute' | 'skill' | 'skillGroup' | 'specialization' | 'knowledge' | 'quality' | 'removeQuality'
  | 'spell' | 'complexForm' | 'power' | 'powerPoint' | 'initiation' | 'martialArt' | 'focus' | 'other';

/** A martial art technique carried by a 'martialArt' request (catalog martialarts.json, Run & Gun). */
export interface AdvancementTechnique {
  /** Catalog technique id. */
  id: string;
  name: string;
  nameFr?: string;
}

/** Normalized advancement request (shared/advancement.js normalizeRequest). */
export interface AdvancementRequest {
  kind: TrainingKind | null;
  target: string;
  to: number | null;
  name: string;
  altName: string;
  spec: string;
  attr: AttrKey | '';
  ktype: KnowledgeType | '';
  karma: number;
  pp: number;
  extraPP: number;
  levels: boolean;
  maxLevel: number | null;
  days: number;
  instructor: boolean;
  note: string;
  catalogId: string;
  positive: boolean;
  data: { category: string; type: string; range: string; duration: string; drain: string };
  options: { group: boolean; ordeal: boolean; schooling: boolean; metamagic: string; powerPoint: boolean };
  /** 'martialArt': techniques to learn (catalogId = style id, karma = style cost). */
  techniques: AdvancementTechnique[];
  free: boolean;
}

export interface TrainingSettings {
  /** 'always' = every request waits for the GM; 'never' = auto-approved (manual entries still wait). */
  approval: 'always' | 'never';
  /** false = advances apply immediately on approval. */
  useTime: boolean;
  /** Percent. */
  instructorTimeReduction: number;
  /** ¥ per week. */
  instructorCostPerWeek: { attribute: number; skill: number; knowledge: number; other: number };
}

export interface TrainingRequest {
  id: string;
  ts: Timestamp;
  actorId: ActorId;
  userId: UserId;
  kind: TrainingKind;
  target: string;
  from: number | null;
  to: number | null;
  /** French label. */
  label: string;
  labelI18n?: I18nEntry;
  karmaCost: number;
  nuyenCost: number;
  days: number;
  daysBase: number;
  instructor: boolean;
  ppCost?: number;
  /** Not verified against the catalog: always needs the GM. */
  manual?: boolean;
  request: AdvancementRequest;
  status: OrderStatus;
  note?: string;
  gmNote?: string;
  resolvedTs?: Timestamp;
  doneTs?: Timestamp;
  jobId?: string;
  /** Account of the instructor fee (asked, then the one charged; the refund goes back to it). `shared/bank.ts`. */
  account?: string;
}

/**
 * `state.clock` (51-clock, #203): the campaign clock. The day is `state.training.daysElapsed` (kept so saved tables work); this
 * holds the time of day and the sun. Everyone receives it.
 */
export interface ClockState {
  /** Time of day, seconds since midnight (0 … 86 399). */
  time: number;
  /** In-world date of day 0 (ISO `YYYY-MM-DD`); missing = no calendar date, the clock shows « Day N ». */
  epoch?: string;
  /** Sunrise and sunset, seconds since midnight (06:00 and 18:00 by default; unbound spirits leave, SR5 p. 300). */
  sunrise: number;
  sunset: number;
}

/** `state.training`. */
export interface TrainingState {
  settings: TrainingSettings;
  /** Downtime days advanced by the GM. */
  daysElapsed: number;
  requests: TrainingRequest[];
}

// =====================================================================================================================
// Audio — owner: 60-audio.js
// =====================================================================================================================

export type TrackKind = 'ambient' | 'music' | 'sfx';

export interface AudioTrack {
  id: string;
  name: string;
  kind: TrackKind;
  /** 'synth' = procedurally generated in the browser; 'url' = a file. */
  source: 'synth' | 'url';
  /** Synth preset id ('rain'…). */
  preset?: string;
  url?: string;
  tags?: string[];
  credit?: string;
  /** 0–2. */
  volume?: number;
  loop?: boolean;
  foundry?: unknown;
}

export interface AudioChannel {
  trackId: string | null;
  /** 0–1. */
  volume: number;
  startedAt: Timestamp;
  /** Music only: the playlist feeding this channel (custom id or 'tag:<tag>'); tracks then play once, not loop. */
  playlistId?: string | null;
  /** Music only, GM only: track ids still to play in this round of the playlist. */
  queue?: string[];
  /** Music only, GM only: track ids already played (latest last), for « previous ». */
  history?: string[];
}

/**
 * GM music playlist: the listed tracks (in order) plus every music track carrying one of `tags`.
 * Every tag found on music tracks is also an automatic playlist, id 'tag:<tag>' (not stored).
 */
export interface AudioPlaylist {
  id: string;
  name: string;
  trackIds: string[];
  tags: string[];
  shuffle: boolean;
}

/** One-click preset: track ids (music: or a playlist id), null = silence, 'keep' = leave the channel as is. */
export interface AudioScene {
  id: string;
  name: string;
  ambient?: string | null;
  music?: string | null;
  mapId?: MapId;
  ambientVolume?: number;
  musicVolume?: number;
}

/** `state.audio`. Players get master/ambient/music and only the playing tracks + uploaded sfx. */
export interface AudioState {
  /** 0–1. */
  master: number;
  ambient: AudioChannel;
  music: AudioChannel;
  tracks: AudioTrack[];
  /** GM only. */
  scenes?: AudioScene[];
  /** GM only: apply a scene when its map is shown. */
  autoScenes?: boolean;
  /** GM only. */
  playlists?: AudioPlaylist[];
  /** GM only: music source (track or playlist id) started when a combat starts; null = off. */
  combatMusic?: string | null;
  /** GM only: music source to restore when the combat ends (null = silence). */
  resumeMusic?: string | null;
}

// =====================================================================================================================
// Campaign — owner: 70-campaign.js
// =====================================================================================================================

export type QuestStatus = 'upcoming' | 'active' | 'done' | 'skipped';
export type ThreadState = 'open' | 'dormant' | 'resolved' | 'dead';

export interface CampaignAct {
  id: string;
  title: string;
  /** Markdown. */
  summary: string;
}

export interface QuestPhase {
  id: string;
  title: string;
  /** Markdown. */
  text: string;
  done: boolean;
}

export interface Quest {
  id: string;
  actId: string;
  title: string;
  status: QuestStatus;
  summary: string;
  phases: QuestPhase[];
  /** Template or actor ids. */
  npcs: string[];
  maps: MapId[];
  rewards: string;
  gmNotes: string;
  /** Campaign doc 'file.md' or 'file.md#Heading' ('' = none). */
  doc: string;
}

export interface CampaignSession {
  id: string;
  number: number;
  title: string;
  date: string;
  /** Markdown. */
  plan: string;
  /** Markdown. */
  recap: string;
  played: boolean;
  doc: string;
}

export interface CampaignThread {
  id: string;
  label: string;
  state: ThreadState;
  notes: string;
}

export interface Handout {
  id: string;
  title: string;
  /** Markdown. */
  body: string;
  /** Image URL ('' = none). */
  image: string;
  /** 'all' or the user ids it is revealed to ([] = hidden). */
  revealedTo: 'all' | UserId[];
  ts: Timestamp;
  revealedAt?: Timestamp;
  gmNotes: string;
}

/** Kind of in-world outlet a news item comes from (shared/news.ts: labels, default outlet names). */
export type NewsStyle = 'trid' | 'bbs' | 'corp' | 'tabloid';

/** An in-world news item the GM publishes after a run (hidden until revealed, like a handout). */
export interface NewsItem {
  id: string;
  /** ≤ 160 chars, never empty. */
  headline: string;
  /** Markdown, ≤ 20 000 ('' = headline only). */
  body: string;
  style: NewsStyle;
  /** Display name, ≤ 60 ('' = the style's default name). */
  outlet: string;
  /** `state.city.districts[].id`, or ''. */
  district: string;
  /** Campaign quest, or ''. */
  questId: string;
  /** Campaign session, or ''. */
  sessionId: string;
  /** Downtime calendar day (`state.training.daysElapsed` when created; the GM may edit). */
  day: number;
  /** In-world date written by the GM (« 14 March 2080 »), ≤ 40. */
  dateLabel: string;
  /** Runners the story is about (PCs only, ≤ 12). */
  actorIds: ActorId[];
  /** Same meaning as Handout.revealedTo ([] = hidden). */
  revealedTo: 'all' | UserId[];
  ts: Timestamp;
  revealedAt?: Timestamp;
  gmNotes: string;
}

/** `state.campaign` (GM view). */
export interface Campaign {
  acts: CampaignAct[];
  quests: Quest[];
  sessions: CampaignSession[];
  threads: CampaignThread[];
  handouts: Handout[];
  /** In-world news items (≤ 300). */
  news: NewsItem[];
  /** « L'histoire jusqu'ici », markdown shown to players. */
  playerRecap: string;
  /** GM scratchpad, markdown. */
  notes: string;
  /** null = automatic (act of the first active quest). */
  currentActId: string | null;
  /** Seed bookkeeping (hashes of untouched seed items, deleted seed keys). */
  _seed?: { hashes: Record<string, string>; deleted: string[] };
}

// ----- Quest packs (server/modules/71-questpacks.ts, docs/modules/quest-packs.md) -----

/** Who wrote a quest pack and what it holds (shown in the library and on import). */
export interface QuestPackMeta {
  /** 'campaign': a whole campaign or several acts, imported with its own acts; 'run': one act or some quests. */
  kind: 'run' | 'campaign';
  /** ≤ 120, never empty. */
  title: string;
  /** Markdown, ≤ 4 000. */
  summary: string;
  author: string;
  /** « CC-BY 4.0 », « Free to share »… ('' = unknown: keep the pack to yourself). */
  license: string;
  /** Where it comes from (a URL or a book reference), ''. */
  source: string;
  lang: Lang;
  tags: string[];
  /** Free text: « 3–5 runners », « 8 Karma », « 12,000 ¥ each »… */
  players: string;
  rewards: string;
}

/**
 * A quest pack: quests with everything they need, in one JSON file (`<name>.quest.json`), to move between tables and
 * servers or to ship ready-made runs. Ids are the exporting table's: the import gives everything fresh ids.
 * Uploaded files are embedded (`files`, base64) by the URL written in the pack.
 */
export interface QuestPack {
  format: 'shadowrun-table/quest';
  version: number;
  exportedAt: Timestamp;
  meta: QuestPackMeta;
  acts: CampaignAct[];
  quests: Quest[];
  handouts: Handout[];
  threads: CampaignThread[];
  news: NewsItem[];
  /** Bestiary templates (quest NPCs). */
  templates: Template[];
  /** NPC actors (quest NPCs, tokens of the maps). Never PCs. */
  actors: Actor[];
  maps: GameMap[];
  /** Matrix hosts: those whose devices are linked to the maps, and the ones the GM ticked. Missing in older packs. */
  hosts?: Host[];
  /** Campaign docs (`quest.doc`): file name + markdown. */
  docs: Array<{ name: string; text: string }>;
  files: Record<string, { name: string; data: string }>;
}

/** A pack of the library: built-in (`data/quests/`) or your own folder (`quests/`, `local`). */
export interface QuestPackListing {
  id: string;
  meta: QuestPackMeta;
  counts: QuestPackCounts;
  /** From your own folder (never in git; packs made from your books are for your table only). */
  local: boolean;
  /** Subfolder of your folder ('' = top level), e.g. one per book. */
  folder: string;
  /**
   * The same scenario in other languages (`<name>-<lang>.quest.json` beside each other, each `meta.lang` matching):
   * one listing, its own fields those of the table's language, every version here (this one included). Absent: one language.
   */
  variants?: Array<{ id: string; meta: QuestPackMeta; counts: QuestPackCounts }>;
}
export interface QuestPackCounts {
  acts: number;
  quests: number;
  handouts: number;
  npcs: number;
  maps: number;
  hosts: number;
  docs: number;
  files: number;
}

/** A handout as a player receives it. */
export interface PlayerHandout {
  id: string;
  title: string;
  body: string;
  image: string;
  ts: Timestamp;
  revealedAt: Timestamp;
  toAll: boolean;
}

/** A news item as a player receives it (revealed only; no gmNotes, questId or sessionId). */
export interface PlayerNewsItem {
  id: string;
  headline: string;
  body: string;
  style: NewsStyle;
  outlet: string;
  district: string;
  day: number;
  dateLabel: string;
  actorIds: ActorId[];
  ts: Timestamp;
  revealedAt: Timestamp;
  toAll: boolean;
}

/** `view.campaign` of a player. */
export interface PlayerCampaignView {
  handouts: PlayerHandout[];
  news: PlayerNewsItem[];
  playerRecap: string;
}

// ----- Storylines (70-campaign, server/lib/storylines.ts, docs/modules/storylines.md) -----
// A table plays one storyline at a time (Project Lazarus, then a run from a quest pack…): its campaign (acts, quests,
// sessions, threads, handouts, news, recap, GM notes) and its relationship board. The active one IS `state.campaign` and
// `state.relations`, so every module works on it unchanged; the others wait whole in `stored`. Characters, the bestiary,
// maps, the shop and the city belong to the table and carry over.

export type StorylineStatus = 'ongoing' | 'finished';
export interface StorylineMeta {
  id: string;
  /** ≤ 80, never empty. */
  title: string;
  /** Markdown, ≤ 2 000. */
  summary: string;
  status: StorylineStatus;
  createdAt: Timestamp;
}
/** A storyline that is not being played: its whole campaign and board, as they were. */
export interface StoredStoryline {
  campaign: Campaign;
  relations: RelationsState;
}
/** `state.storylines`. */
export interface StorylinesState {
  activeId: string;
  /** In the GM's order. */
  list: StorylineMeta[];
  /** Every storyline but the active one. */
  stored: Record<string, StoredStoryline>;
  /** The storyline the content pack's campaign seed refreshes (null: deleted, the seed is no longer applied). */
  seededId: string | null;
}
/** `view.storylines` of the GM: no stored data, sizes instead. */
export interface GmStorylinesView {
  activeId: string;
  seededId: string | null;
  list: Array<StorylineMeta & { counts: { acts: number; quests: number; sessions: number; handouts: number } }>;
}
/** What a player keeps of a storyline that is not being played: what was revealed to them. */
export interface PlayerPastStoryline {
  id: string;
  title: string;
  status: StorylineStatus;
  handouts: PlayerHandout[];
  news: PlayerNewsItem[];
  playerRecap: string;
}
/** `view.storylines` of a player. */
export interface PlayerStorylinesView {
  activeId: string;
  title: string;
  /** Other storylines where they received something, newest first. */
  past: PlayerPastStoryline[];
}

// =====================================================================================================================
// Relationship board — owner: 74-relations.ts (docs/modules/relations.md)
// =====================================================================================================================

export type RelNodeKind = 'person' | 'org' | 'place' | 'thing' | 'event' | 'quest' | 'thread';
/** gone = destroyed, left town, burned… */
export type RelStatus = 'active' | 'unknown' | 'gone' | 'dead';
export type RelLinkKind =
  | 'knows' | 'ally' | 'hostile' | 'works-for' | 'member-of' | 'business' | 'personal' | 'owns' | 'located-at' | 'secret' | 'other';
export type RelRefType = 'actor' | 'template' | 'map' | 'district' | 'place' | 'quest' | 'thread' | 'handout' | 'news';

/** Existing data a node stands for. */
export interface RelRef {
  type: RelRefType;
  id: string;
}

/** A card of the board. */
export interface RelNode {
  id: string;
  kind: RelNodeKind;
  ref?: RelRef;
  /** Last known name of the ref (kept when the target is deleted). */
  refName?: string;
  /** ≤ 80 ('' = the ref's name). */
  label: string;
  /** ≤ 80 (« Fixer », « AG Chemie front »). */
  subtitle: string;
  /** GM notes, markdown ≤ 20 000. */
  body: string;
  /** Image URL ('' = the ref's portrait). */
  image: string;
  status: RelStatus;
  /** ≤ 12 × 30 chars. */
  tags: string[];
  /** Campaign acts it belongs to. */
  actIds: string[];
  /** GM layout (board coordinates of the card's top-left corner). */
  x: number;
  y: number;
  ts: Timestamp;
  /** Players who see it: 'all' or user ids ([] = hidden). */
  revealedTo: 'all' | UserId[];
  revealedAt?: Timestamp;
  /** What players call it ('' = the card's name): « Mr. Johnson » for « Dorian Ashe ». ≤ 80. */
  playerLabel: string;
  /** What players know, markdown ≤ 5000 (the GM notes are never sent). */
  playerBody: string;
  /** Players see the card's image. */
  revealImage: boolean;
}

/** A connection between two cards. */
export interface RelLink {
  id: string;
  from: string;
  to: string;
  kind: RelLinkKind;
  /** ≤ 80 ('' = the kind's label). */
  label: string;
  /** Arrow from → to. */
  directed: boolean;
  /** GM notes, markdown ≤ 5000. */
  notes: string;
  ts: Timestamp;
  /** Players who see it (and only when they see both ends). */
  revealedTo: 'all' | UserId[];
  revealedAt?: Timestamp;
  /** What players read on it ('' = the label, else the kind's name). ≤ 80. */
  playerLabel: string;
}

/** Colour of a party pin (a sticky note). */
export type PartyPinColor = 'amber' | 'cyan' | 'magenta' | 'green' | 'violet';

/** A lead the players pinned on their investigation board. */
export interface PartyNode {
  id: string;
  /** ≤ 80, never empty. */
  label: string;
  /** Markdown ≤ 2000. */
  note: string;
  color: PartyPinColor;
  /** Card type the party gave it (unset = a plain lead). */
  kind?: RelNodeKind;
  /** What the party believes ('active' when unset). */
  status?: RelStatus;
  /**
   * A handout or news item the party pinned (revealed to its author when pinned). The card shows it from the player's
   * own view of the campaign (title, image, text); `label` is its title at pin time.
   */
  file?: PartyFileRef;
  x: number;
  y: number;
  createdBy: UserId;
  ts: Timestamp;
}

/** What a party pin stands for: a handout or a news item (`campaign.handouts` / `campaign.news`). */
export interface PartyFileRef {
  type: 'handout' | 'news';
  id: string;
}

/**
 * A runner of the team on the investigation board (every PC not retired; not stored: built by `playerRelations`). Id
 * `team:<actorId>`; the party moves it (`party.positions`) and links things to it (party links).
 */
export interface PlayerTeamNode {
  id: string;
  actorId: ActorId;
  name: string;
  image: string;
  color: string;
  x: number;
  y: number;
}

/** A link the players drew (between their pins and / or revealed cards). */
export interface PartyLink {
  id: string;
  from: string;
  to: string;
  /** ≤ 80 ('' = the kind's label, else a plain line). */
  label: string;
  /** Kind the party gave it (unset = a plain amber line). */
  kind?: RelLinkKind;
  /** Arrow from → to. */
  directed?: boolean;
  createdBy: UserId;
  ts: Timestamp;
}

/** The party's shared notes on a revealed card. */
export interface PartyNote {
  /** Markdown ≤ 2000. */
  text: string;
  /** Last player who edited it. */
  by: UserId;
  ts: Timestamp;
}

/** The players' own layer of the investigation board, shared by the party. */
export interface PartyBoard {
  nodes: Record<string, PartyNode>;
  links: Record<string, PartyLink>;
  /** Where the party moved revealed cards and runners (`team:<actorId>`) (default: the GM's position / a row above). */
  positions: Record<string, { x: number; y: number }>;
  /** The party's notes on revealed cards, by card id. */
  teamNotes: Record<string, PartyNote>;
}

/** `state.relations`. */
export interface RelationsState {
  nodes: Record<string, RelNode>;
  links: Record<string, RelLink>;
  party: PartyBoard;
  /** partyBoard: players may pin leads, draw links and move cards on their board. */
  settings: { autoLinks: boolean; partyBoard: boolean };
}

/** A card as a player receives it (revealed to them only). */
export interface PlayerRelNode {
  id: string;
  kind: RelNodeKind;
  /** playerLabel, else the card's name. */
  label: string;
  /** playerBody. */
  body: string;
  /** Only when the GM reveals the image. */
  image: string;
  status: RelStatus;
  x: number;
  y: number;
  revealedAt: Timestamp;
}

/** A link as a player receives it (revealed to them, both ends visible). */
export interface PlayerRelLink {
  id: string;
  from: string;
  to: string;
  kind: RelLinkKind;
  /** playerLabel, else the GM label ('' = the kind's name). */
  label: string;
  directed: boolean;
  revealedAt: Timestamp;
}

/** `view.relations` of a player: their investigation board. */
export interface PlayerRelationsView {
  player: true;
  /** Revealed cards, at the party's positions. */
  nodes: Record<string, PlayerRelNode>;
  links: Record<string, PlayerRelLink>;
  /** The party's own pins and links (links only when this player sees both ends). */
  party: { nodes: Record<string, PartyNode>; links: Record<string, PartyLink>; teamNotes: Record<string, PartyNote> };
  /** The runners of the team, by `team:<actorId>`. */
  team: Record<string, PlayerTeamNode>;
  /** Players may edit the party layer. */
  partyBoard: boolean;
}

// =====================================================================================================================
// Notes — owner: 75-notes.js
// =====================================================================================================================

export interface NotePage {
  id: string;
  scope: 'private' | 'party';
  /** Private pages only. */
  ownerId?: UserId;
  title: string;
  /** Markdown (≤ 100 000 chars). */
  body: string;
  /** Private pages only: the GM may read it. */
  shareWithGM?: boolean;
  /** '' = none. */
  folder: string;
  pinned: boolean;
  createdBy: UserId;
  updatedBy: UserId;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /** Counts BODY changes (conflict detection). */
  version: number;
  /** Party pages: soft edit lock (60 s). */
  lock?: { userId: UserId; name: string; until: Timestamp };
  /** In the trash (purged after 7 days). */
  deleted?: { at: Timestamp; by: UserId };
}

export interface NoteComment {
  id: string;
  userId: UserId;
  author: string;
  text: string;
  ts: Timestamp;
}

export interface NotesSettings {
  gmCanEditParty: boolean;
}

/** `state.notes`. */
export interface NotesState {
  pages: Record<string, NotePage>;
  comments: Record<string, NoteComment[]>;
  settings: NotesSettings;
}

/** `view.notes`: the pages this user may read (GM view filtered too) and the server clock. */
export interface NotesView extends NotesState {
  /** Server time (clients estimate the clock skew for lock expiry). */
  now: Timestamp;
}

// =====================================================================================================================
// Matrix — owner: 45-matrix.js, rules shared/matrix.js
// =====================================================================================================================

/** Connection ladder (Off → On → AR → VR): 'on' = online, legal actions only, no wireless bonuses; AR; cold / hot-sim VR. */
export type MatrixMode = 'on' | 'ar' | 'cold' | 'hot';
export type AsdfKey = 'attack' | 'sleaze' | 'dataProcessing' | 'firewall';
export type IcType =
  | 'patrol' | 'probe' | 'killer' | 'acid' | 'binder' | 'jammer' | 'marker' | 'crash' | 'tarbaby' | 'scramble' | 'track' | 'blaster' | 'black' | 'sparky';
export type DeviceLinkKind = 'door' | 'light' | 'camera';

export interface MatrixSettings {
  /** Players only see their OS with Baby Monitor loaded. */
  hideOverwatch: boolean;
  /** +2D6 OS per 15 real minutes online, applied at the next Matrix action. */
  osTimer: boolean;
  /** New Combat Turn: an alerted host with an intruder in the fight launches its next IC. */
  autoLaunchIc: boolean;
  /** Icons within 100 m that are not running silent are spotted without a roll (SR5 p. 235); off: PANs need Matrix Perception. */
  autoSpot?: boolean;
}

/** Marks the persona holds on a target. */
export interface MatrixMark {
  /** 'host:<id>', 'ic:<hostId>:<icId>', 'dev:…', persona key… */
  targetId: string;
  name: string;
  /** Generated name as a message (« Fichier {n} »…). */
  nameI18n?: I18nMessage;
  count: number;
}

/** Marks placed on the persona. */
export interface MatrixMarkOnMe {
  sourceId: string;
  name: string;
  nameI18n?: I18nMessage;
  count: number;
}

export interface MatrixAgent {
  rating: number;
  name: string;
  loaded: boolean;
  damage: number;
  /** Where the agent comes from (program name / gear). */
  source?: string;
}

/** Agent teamwork hits waiting for the decker's next action of that skill. */
export interface PendingAssist {
  actionId: string;
  skill: string;
  dice: number;
  limitBonus: number;
  hits: number;
  glitch?: boolean;
  ts?: Timestamp;
}

export interface LinkLock {
  /** 'host:<id>'. */
  source: string;
  name: string;
  icType: IcType;
  hostName: string;
  pool: number;
}

/** Paydata copied / read by the decker. */
export interface PersonaFile {
  id: string;
  sourceId: string;
  name: string;
  hostName: string;
  value: number | null;
  content: string;
  ts: Timestamp;
  readOnly?: boolean;
  shared?: boolean;
}

/** A decker's persona (`matrix.personas[actorId]`). */
export interface Persona {
  actorId: ActorId;
  online: boolean;
  mode: MatrixMode;
  /** Permutation of the deck's base values: slot → attribute it takes its value from. */
  asdf: Record<AsdfKey, AsdfKey>;
  loadedPrograms: string[];
  programSlots: number;
  slotsOverride: boolean;
  deviceName: string;
  marks: MatrixMark[];
  marksOnMe: MatrixMarkOnMe[];
  /** Overwatch Score 0–40 (players: osKnown when hidden). */
  overwatch: number | null;
  /** Player view: the real OS is hidden (no Baby Monitor). */
  overwatchHidden?: boolean;
  osKnown: number | null;
  /** When osKnown was last checked (player view, hidden OS). */
  osKnownAt?: Timestamp | null;
  /** When the persona was last converged on. */
  convergedAt?: Timestamp;
  matrixDamage: number;
  noise: number;
  hostId: string | null;
  /** ASDF penalties until reboot (Acid / Binder / Jammer IC). */
  penalties: Partial<Record<AsdfKey, number>>;
  linkLocked: LinkLock | null;
  fullDefense: boolean;
  bricked: boolean;
  traced: boolean;
  files: PersonaFile[];
  agent: MatrixAgent | null;
  pendingAssist: PendingAssist | null;
  /** Start of the current 15-minute OS period. */
  osClock: Timestamp | null;
  /** Converged inside that host (leaving it brings the grid's convergence). */
  hostConverged: string | null;
  /** What Matrix Perception revealed on other characters' icons, by target actor id. */
  scans?: Record<ActorId, MatrixScan>;
  /** Characters running silent this decker spotted (lost when jacking out). */
  silentSpotted?: ActorId[];
  /**
   * A character's PAN on the Matrix (SR5 p. 235; NPCs use npc.pan): online (default); silent, −2 dice on their Matrix
   * actions and other deckers must spot them first (opposed Matrix Perception v. Logic + Sleaze); offline, wireless off.
   */
  pan?: 'online' | 'silent' | 'offline';
  /** Grid devices (no host) the decker spotted, by id: when. */
  gridSpotted?: Record<string, Timestamp>;
  /** Player view: icons within 100 m of the character's token (table setting autoSpot, on the grid). */
  nearby?: NearbyIconView[];
  /** Player view: the character has no token on a map (nearby icons cannot be measured). */
  nearbyOffMap?: boolean;
}

/** An icon within 100 m as a player sees it (Persona.nearby). */
export interface NearbyIconView {
  kind: 'persona' | 'grid';
  /** Actor id (persona) or grid device id. */
  id: string;
  name: string;
  /** Metres from the character's token. */
  distance: number;
  /** Persona: name of its commlink / deck. */
  masterName?: string;
  /** Persona: devices of its PAN, with their Matrix state. */
  devices?: ScannedDevice[];
}

/** Device of a character's PAN revealed by Matrix Perception (a copy of its names: the decker keeps what was seen). */
export interface ScannedDevice {
  /** Item id on the owner's sheet (augmentation, weapon or gear). */
  id: string;
  kind: 'cyberware' | 'weapon' | 'gear';
  name: string;
  nameFr?: string;
  nameEn?: string;
  /** Item rating (cyberware rating), shown with the name. */
  rating?: number;
  deviceRating: number;
  /** Player view: the device's Matrix state (damage / bricked…), from `matrix.pans`. */
  state?: PanDeviceView;
}

/** Matrix state of a PAN device as players see it. */
export interface PanDeviceView {
  damage: number;
  monitor: number;
  bricked: boolean;
  formatted: boolean;
  offline: boolean;
}

/** Matrix Perception results on one character (Persona.scans). */
export interface MatrixScan {
  name: string;
  devices: ScannedDevice[];
  /** The owner's commlink, once revealed. */
  master?: { name: string; deviceRating: number; dataProcessing: number; firewall: number };
  at: Timestamp;
}

export interface HostIc {
  id: string;
  type: IcType;
  rating: number;
  active: boolean;
  damage: number;
  detected: boolean;
  crashed: boolean;
}

export interface HostFile {
  id: string;
  name: string;
  protected: boolean;
  protection: number;
  /** Data bomb rating (0 = none). */
  bomb: number;
  /** Persona key of the decker who set the bomb. */
  bombBy: string | null;
  /** ¥ value (null = unknown). */
  value: number | null;
  /** French text (GM only). */
  content: string;
  edited: boolean;
}

/** Host device link to a map object: a tile / segment-wall door, a light, or a region (camera zone). */
export interface DeviceLink {
  mapId: MapId;
  kind: DeviceLinkKind;
  targetId: string;
}

export interface HostDevice {
  id: string;
  name: string;
  rating: number;
  damage: number;
  offline: boolean;
  formatted: boolean;
  bricked: boolean;
  controlledBy: string | null;
  notes: string;
  link: DeviceLink | null;
  /** Lights / cameras switched on. */
  on: boolean;
}

/** A device on the grid, outside any host (`matrix.gridDevices[id]`), placed on a map cell. */
export interface GridDevice extends HostDevice {
  mapId: MapId;
  /** Map cell. */
  x: number;
  y: number;
  /** Owner (an NPC): it is slaved to their PAN (their attributes, their commlink as master). null: Device Rating only. */
  ownerId: ActorId | null;
  /** Running silent: only an opposed Matrix Perception finds it. */
  silent: boolean;
}

/** A grid device as players see it: the spotted ones, never their position. */
export interface GridDeviceView {
  id: string;
  name: string;
  rating: number;
  offline: boolean;
  formatted: boolean;
  bricked: boolean;
  damage: number;
  link?: { kind: DeviceLinkKind; state: string };
}

/** `matrix.hosts[id]` (GM view). */
export interface Host {
  id: string;
  name: string;
  rating: number;
  attack: number;
  sleaze: number;
  dataProcessing: number;
  firewall: number;
  alert: 'none' | 'active';
  /** Players can target it. */
  visible: boolean;
  ic: HostIc[];
  files: HostFile[];
  devices: HostDevice[];
  /** User ids who perceived it (Matrix Perception). */
  perceivedBy: UserId[];
  /** What each decker learned item by item (Matrix Perception, revealed by the GM). `perceivedBy` = all of it. */
  known?: Record<ActorId, HostKnowledge>;
  /** Actor / persona ids the host spotted. */
  spotted: string[];
  /** Bestiary template id of the host's spider. */
  spider: string | null;
  spiderAlert: string | null;
  /** GM notes. */
  notes: string;
  description: string;
  folder: string;
}

/** A host as a player sees it (rating / files / devices only after Matrix Perception). */
/** What a decker knows of a host: its rating and attributes, and which IC / files / devices. */
export interface HostKnowledge {
  stats?: boolean;
  ic?: string[];
  files?: string[];
  devices?: string[];
}

/** A Matrix Perception / Matrix Search with hits, waiting for the GM to pick what the decker learns (one item per hit). */
export interface MatrixReveal {
  id: string;
  /** The decker. */
  actorId: ActorId;
  actionId: 'matrixPerception' | 'matrixSearch';
  /** What was looked at (name or message), '' for a search / no target. */
  target: string | I18nMessage;
  hits: number;
  /** Matrix Search: what the decker looks for, the threshold reached and the time it took (minutes). */
  topic?: string;
  threshold?: number;
  minutes?: number;
  /** What the app can reveal (GM only: players get none). */
  options: RevealOption[];
  at: Timestamp;
}

/**
 * One thing the GM can reveal. Perception (icons): host-stats:<host> · ic:<host>:<ic> · file:<host>:<file> ·
 * device:<host>:<device> · pan:<owner>:<item> · pan-master:<owner> · silent-icon:<owner>. Search (information): host-visible:<host> ·
 * answer-file:<host>:<file>.
 */
export interface RevealOption {
  id: string;
  /** Group heading (host / character name). */
  group: string | I18nMessage;
  label: string | I18nMessage | BiName;
  /** What the GM sees about it (rating, protection…). */
  detail?: string | I18nMessage;
}

export interface PlayerHostView {
  id: string;
  name: string;
  alert: 'none' | 'active';
  visible: boolean;
  /** One of the player's personas is inside. */
  inside: boolean;
  perceived: boolean;
  description: string;
  /** The host spotted one of the player's characters. */
  spotted: boolean;
  rating?: number;
  attack?: number;
  sleaze?: number;
  dataProcessing?: number;
  firewall?: number;
  ic: Array<{ id: string; type: IcType; rating?: number; damage?: number; detected: boolean }>;
  files: Array<{ id: string; name: string; protected: boolean; bomb: number; mine: boolean; value?: number }>;
  devices: Array<{
    id: string;
    name: string;
    rating: number;
    offline: boolean;
    formatted: boolean;
    bricked: boolean;
    damage: number;
    link?: { kind: DeviceLinkKind; state: string };
  }>;
}

/** `state.matrix`. */
export interface MatrixState {
  settings: MatrixSettings;
  personas: Record<ActorId, Persona>;
  hosts: Record<string, Host>;
  /** Matrix state of characters' PAN devices that were hacked (owner actor id → item id → device). */
  pans?: Record<ActorId, Record<string, HostDevice>>;
  /** Matrix Perception / Search results waiting for the GM. Players get their own, without options. */
  reveals?: Record<string, MatrixReveal>;
  /** Devices on the grid, outside any host. */
  gridDevices?: Record<string, GridDevice>;
}

/** `view.matrix`: players get only their own personas and the hosts they may see. */
export interface MatrixView {
  settings: MatrixSettings;
  personas: Record<ActorId, Persona>;
  hosts: Record<string, Host | PlayerHostView>;
  /** GM: everyone's. Players: their own characters' only, without who controls them (others' spotted devices: `Persona.scans`). */
  pans?: Record<ActorId, Record<string, HostDevice>>;
  reveals?: Record<string, MatrixReveal>;
  /** GM: every grid device; players: the ones their characters spotted or see nearby. */
  gridDevices?: Record<string, GridDevice | GridDeviceView>;
  /** Players: what their characters see of the other characters' PANs (sheet summary « Wireless icons »). */
  panStatus?: Record<ActorId, PanVisibility>;
}

/**
 * Another character's PAN seen from a player's characters: online (spotted within 100 m, SR5 p. 235), running silent and
 * spotted by one of them (Matrix Perception, a scan or a mark), running silent and not spotted, or offline (no icon).
 */
export type PanVisibility = 'online' | 'silent' | 'unspotted' | 'offline';

// =====================================================================================================================
// Magic — owner: 47-magic.ts, rules shared/magic.ts (design: docs/design/magic.md)
// =====================================================================================================================

export interface MagicSettings {
  /** Drain resisted right after a cast / summoning (false: a « Resist drain » button is left instead). */
  autoDrain: boolean;
  /** Players see every astral presence (false: only when they perceive or project themselves). */
  showAstralToPlayers: boolean;
}

/** `state.magic`. `sustained` and `astral` are filled by the sustained-spell and astral features. */
export interface MagicState {
  settings: MagicSettings;
  sustained: Record<string, SustainedSpell>;
  astral: Record<ActorId, AstralPresence>;
  /** Drain left to resist (settings.autoDrain off), by id. */
  pendingDrain: Record<string, PendingDrain>;
  /** Background counts on the table (Street Grimoire p. 31-32), by id; GM only. Temporary ones fade with the campaign clock. */
  backgroundCounts?: Record<string, BackgroundCount>;
}

/**
 * A background count the GM tracks (Street Grimoire p. 31-32): an explosion (Run & Gun p. 177-178) or one the GM placed. A
 * temporary one loses 1 point per hour of campaign clock (`carry`: seconds already counted toward the next point) and goes
 * away at 0; a permanent one stays.
 */
export interface BackgroundCount {
  id: string;
  /** 1 … 12. */
  rating: number;
  /** What made it (charge name, « Massacre at the docks »…). */
  label: string;
  permanent?: boolean;
  /** Where (a map), with the center cell and the radius in meters (R&G p. 177: the blast's base DV in meters). */
  mapId?: MapId | null;
  x?: number;
  y?: number;
  radius?: number;
  /** Seconds of clock already counted toward the next point lost (temporary only). */
  carry?: number;
  /** Rating when it appeared. */
  start: number;
  /** Clock day and time when it appeared. */
  day: number;
  time: number;
  ts: Timestamp;
}

/** Drain a caster still has to resist (SR5 p. 282). */
export interface PendingDrain {
  id: string;
  actorId: ActorId;
  /** Drain Value. */
  dv: number;
  type: 'P' | 'S';
  /** What caused it (spell name). */
  source: BiName;
  ts: Timestamp;
}

/** `entry.magic` of a magic log entry. */
export interface MagicLogInfo {
  event: 'cast' | 'drain' | 'drop' | 'summon' | 'spirit' | 'bind' | 'banish' | 'astral' | 'ritual' | 'quicken';
  actorId: ActorId;
  spellId?: string;
  force?: number;
  hits?: number;
  reckless?: boolean;
  dv?: number;
  drainType?: 'P' | 'S';
  /** Drain boxes taken after resistance. */
  damage?: number;
  targetIds?: ActorId[];
}

/** Who carries a sustained spell's −2: its caster, a bound spirit for some Combat Turns (SR5 p. 302), or a sustaining focus (p. 320). */
export type SustainCarrier = { kind: 'caster' } | { kind: 'spirit'; actorId: ActorId; turnsLeft: number } | { kind: 'focus'; gearId: string }
  /** Quickened (SR5 p. 326): permanent, karma spent = its bonus against dispelling; nobody sustains it. */
  | { kind: 'quickened'; karma: number };

/** A spell being sustained (by its caster, a bound spirit or a sustaining focus). */
export interface SustainedSpell {
  id: string;
  casterId: ActorId;
  /** Id of the spell in the caster's `spells`. */
  spellId: string;
  name: BiName;
  force: number;
  hits: number;
  targetIds: ActorId[];
  ts: Timestamp;
  /** Absent = the caster. */
  by?: SustainCarrier;
  /** Permanent (P) spell: Combat Turns left before its effect becomes permanent and the spell ends (SR5 p. 283). */
  turnsLeft?: number;
  /** Area of the spell (cells, radius in metres). */
  area?: { mapId: MapId; x: number; y: number; radius: number };
}

/** Astral state of an actor (absent: physical only). */
export interface AstralPresence {
  mode: 'perceiving' | 'projecting';
  since: Timestamp;
  /** Projecting: the map of the astral form. */
  mapId?: MapId;
}

/** `view.magic`: players only get the entries of their own characters (astral: all when the GM shows them). */
export type MagicView = MagicState;

// =====================================================================================================================
// Character creation — owner: 15-chargen.js, rules shared/chargen.js
// =====================================================================================================================

export type PriorityLetter = 'A' | 'B' | 'C' | 'D' | 'E' | '';
export type PriorityColumn = 'metatype' | 'attributes' | 'magic' | 'skills' | 'resources';
export type MagicType = 'none' | 'magician' | 'mystic' | 'adept' | 'aspected' | 'technomancer';
export type DraftStatus = 'draft' | 'pending' | 'approved' | 'rejected';
/** Catalog files usable in the creator's gear step. */
export type ChargenGearFile = 'weapons' | 'armor' | 'gear' | 'cyberware' | 'bioware' | 'vehicles' | 'programs' | 'accessories' | 'armormods' | 'vehiclemods';

/** Normalized draft data (shared/chargen.js normalizeDraft). */
export interface DraftData {
  v: 1;
  concept: { name: string; alias: string; concept: string; gender: string; age: string; portrait: string; background: string; player: string; color: string };
  priorities: Record<PriorityColumn, PriorityLetter>;
  metatype: 'Humain' | 'Elfe' | 'Nain' | 'Ork' | 'Troll';
  /** Run Faster metavariant of the metatype (English id, shared/metavariants.ts); '' = none. */
  metavariant: string;
  /** Points spent above the metatype minimum (EDG / MAG / RES: special points). */
  attributes: Partial<Record<AttrKey, number>>;
  /** Extra ratings bought with karma. */
  attrKarma: Partial<Record<AttrKey, number>>;
  magic: { type: MagicType; tradition: string; aspect: 'sorcery' | 'conjuring' | 'enchanting'; freeSkills: string[]; freeGroup: string; mentor: string; ppKarma: number };
  skills: Array<{ id: string; points: number; karma: number; spec: string; specKarma: boolean }>;
  groups: Array<{ id: string; points: number; karma: number }>;
  knowledge: Array<{ id: string; name: string; type: KnowledgeType; points: number; karma: number; spec: string; native: boolean }>;
  qualities: Array<{ id: string; catalogId: string; name: string; level: number; choice: string; notes: string }>;
  spells: Array<{ id: string; catalogId: string; name: string }>;
  powers: Array<{ id: string; catalogId: string; name: string; level: number; choice: string }>;
  complexForms: Array<{ id: string; formId: string }>;
  gear: Array<{
    id: string;
    ref: string;
    file: ChargenGearFile;
    name: string;
    qty: number;
    rating: number | null;
    grade: WareGrade | null;
    /** Weapon accessory / armor mod: the draft row it is installed on. */
    target?: string;
    mount?: string;
    /** GM exception: availability above 12 and beta / delta grade allowed for this row (only the GM sets it: chargen/saveDraft). */
    gmAllowed?: boolean;
    /** Skillsoft: its skill (active skill id, knowledge / language skill name: shared/skillsofts.ts). */
    choice?: string;
  }>;
  /** Martial art style bought at creation (Run & Gun p. 128: one style), with its technique catalog ids. */
  martialArt: { catalogId: string; techniques: string[] } | null;
  lifestyle: { catalogId: string; months: number } | null;
  rollStartingNuyen: boolean;
  karmaToNuyen: number;
  contacts: Array<{ id: string; name: string; connection: number; loyalty: number; notes: string }>;
  notes: string;
}

export interface ChargenDraft {
  id: string;
  userId: UserId;
  userName: string;
  status: DraftStatus;
  data: DraftData;
  gmNote: string;
  ts: Timestamp;
  createdTs: Timestamp;
  submittedTs?: Timestamp;
  resolvedTs?: Timestamp;
  /** The PC built on approval. */
  actorId?: ActorId;
  /** Validation summary (counts). */
  check?: { errors: number; warnings: number };
}

export interface ChargenSettings {
  method: 'priority';
  allowPlayers: boolean;
  startingKarmaBonus: number;
}

/** `state.chargen`. Players only receive their own drafts. */
export interface ChargenState {
  settings: ChargenSettings;
  drafts: ChargenDraft[];
}

// =====================================================================================================================
// Foundry & Chummer import bookkeeping — owners: 80-foundry.js, 85-chummer.js
// =====================================================================================================================

/** `state.foundry` (GM only). */
export interface FoundryState {
  worldPath: string;
  lastScan?: { ts: Timestamp; worldId: string; fingerprint: string };
  lastImport?: {
    ts: Timestamp;
    worldId: string;
    worldTitle: string;
    fingerprint: string;
    pcMode: 'replace' | 'merge';
    counts: { pcs: number; npcs: number; maps: number; journals: number; tracks: number };
  };
}

/** A player's Chummer re-import waiting for the GM. */
export interface ChummerRequest {
  id: string;
  ts: Timestamp;
  actorId: ActorId;
  actorName: string;
  userId: UserId;
  userName: string;
  fileName: string;
  /** Raw .chum5 — server state only (stripped from every view). */
  xml?: string;
  /** Chummer portraits detached from the file (upload URLs). */
  mugshots?: string[];
  /** Merge diff (server/lib/chummer/merge.js). */
  diff: unknown;
  /** French summary. */
  summary: string;
  summaryI18n?: I18nMessage[];
  warnings?: string[];
  warningsI18n?: I18nMessage[];
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  resolvedAt?: Timestamp;
  /** GM's note when resolving. */
  gmNote?: string;
}

/** `state.chummer`. Players see their own requests only. */
export interface ChummerState {
  allowPlayerImport: boolean;
  pending: ChummerRequest[];
}

// =====================================================================================================================
// Catalog (data/catalog/<file>.json, generated from Chummer data by tools/build-catalog.ts)
// =====================================================================================================================

export type CatalogFile =
  | 'weapons' | 'armor' | 'gear' | 'cyberware' | 'bioware' | 'vehicles' | 'qualities' | 'spells' | 'powers' | 'programs'
  | 'lifestyles' | 'accessories' | 'armormods' | 'vehiclemods' | 'lifestylequalities' | 'martialarts' | 'gearoptions';

/** Value that may be a Chummer formula string ('Rating * 2', 'FixedValues(1,2,3)'). */
export type Formula = number | string;

/** Attribute / initiative bonus of a catalog entry (formulas in Rating). */
export interface CatalogBonus {
  attributes?: Partial<Record<AttrKey, Formula>>;
  /** Armor of an implant (Dermal Plating). */
  armor?: Formula;
  initiativeDice?: Formula;
  initiative?: Formula;
}

/** Weapon profile embedded in gear / 'ware (implant weapons, grenades). */
export interface CatalogWeaponProfile {
  name?: string;
  type: 'melee' | 'ranged';
  skill: string;
  accuracy: Formula;
  damage: string;
  ap: Formula;
  rc?: number;
  mode?: string;
  ammo?: string;
  reach?: number;
  conceal?: number;
}

/** Requirements / exclusions of an upgrade (any listed value matches; `*Contains` = substring). */
export interface CatalogFitRule {
  names?: string[];
  namesContains?: string[];
  categories?: string[];
  categoriesContains?: string[];
  types?: string[];
}

export interface WeaponStats {
  type: 'melee' | 'ranged';
  skill: string;
  accuracy: Formula;
  damage: string;
  ap: Formula;
  mode?: string;
  rc?: number;
  ammo?: string;
  conceal?: number;
  reach?: number;
  mounts?: MountPoint[];
  /** Accessories delivered with the weapon. */
  included?: Array<{ id?: string; name: string }>;
}

export interface ArmorStats {
  armor: Formula;
  capacity?: number;
  stack?: boolean;
}

export interface GearStats {
  /** Sold per pack of N units (ammunition). */
  costFor?: number;
  weapon?: CatalogWeaponProfile;
  capacity?: string;
  deviceRating?: Formula;
  /** Cyberdecks: [attack, sleaze, dataProcessing, firewall]. */
  attributeArray?: number[];
  attack?: number;
  sleaze?: number;
  dataProcessing?: number;
  firewall?: number;
  programs?: number;
  /** Implant-only deck (Evo Sublime, KC p. 62): it goes inside the Cyberdeck headware (SR5 p. 452), never alone. */
  implant?: boolean;
  /** Option categories it takes (Chummer <addoncategory>): 'Vision Enhancements', 'Audio Enhancements'… */
  addons?: string[];
}

/** gearoptions.json: capacity used in the parent ('[1]', '[Rating]'). */
export interface GearOptionStats {
  capacity?: string;
}

export interface WareStats {
  kind: WareKind;
  bonus?: CatalogBonus;
  /** Capacity cost '[3]'. */
  capacity?: string;
  weapon?: CatalogWeaponProfile;
  geneware?: boolean;
  /** Gear it holds (Chummer <allowgear>): the cyberdeck in a cyberdeck implant, a commlink in a commlink implant… */
  allowGear?: { categories?: string[]; names?: string[] };
  /** Categories of the subsystems it holds (Chummer <allowsubsystems>): cybereyes, cyberears, cyberlimbs, cyberguns… */
  subsystems?: string[];
  /** Only exists inside another implant (Chummer <requireparent />: cyberlimb enhancements, ocular drone…): never alone. */
  requireParent?: boolean;
  /**
   * The implants it fits in (Chummer <required><parentdetails>): exact names, name parts, categories.
   * optional: it can also go straight into the body (<NONE />: hand razors, cyberfins…).
   */
  parent?: { names?: string[]; contains?: string[]; categories?: string[]; optional?: boolean };
  /** Subsystems it comes with (Chummer <subsystems>: the image link of cybereyes, the sound link of cyberears…). */
  includes?: Array<{ id?: string; name: string; rating?: number }>;
  /** Its capacity adds to its parent's in the host (cybergun accessories, Chummer <addtoparentcapacity />). */
  addToParentCapacity?: boolean;
  /** Its Essence adds to its parent's (Chummer <addtoparentess />): none when the parent is in a host. */
  addToParentEssence?: boolean;
  /** Cyberlimb customization: the attribute it raises above the limb's base 3 (SR5 p. 456). */
  customizes?: 'STR' | 'AGI';
}

export interface VehicleStats {
  handling: Formula;
  speed: Formula;
  accel: Formula;
  body: number;
  armor: number;
  pilot: number;
  sensor: number;
  seats?: number;
  drone?: boolean;
  /** Drones: extra slots (one pool = Body + modSlots). */
  modSlots?: number;
  /** Other vehicles: extra slots per category pool. */
  slotBonus?: Partial<Record<'Powertrain' | 'Protection' | 'Weapons' | 'Body' | 'Electromagnetic' | 'Cosmetic', number>>;
  /** What a core-book model is sold with: weapon mounts, the weapons on them, their autosofts (shared/mounts.ts). */
  mounts?: VehicleMount[];
  weapons?: Array<{ id: string; name: string }>;
  autosofts?: Array<Omit<Autosoft, 'id'>>;
}

export interface QualityStats {
  karma: number;
  positive: boolean;
  maxLevels?: number;
  metagenic?: boolean;
  chargenOnly?: boolean;
  /** What the quality is about (tools/lib/quality-tags.ts QUALITY_TAG_IDS): the creator's tag filter. */
  tags?: string[];
}

export interface SpellStats {
  /** 'M' | 'P'. */
  type: string;
  range: string;
  duration: string;
  /** Drain value 'F-3'. */
  dv: string;
  descriptor?: string;
  damage?: string;
}

export interface PowerStats {
  /** Power points (per level). */
  points: number;
  levels?: boolean;
  maxLevels?: number;
  action?: string;
  /** Extra PP on the first level. */
  extrapointcost?: number;
  bonus?: CatalogBonus;
}

export interface ProgramStats {
  program?: boolean;
}

export interface LifestyleStats {
  monthly?: boolean;
  /** Starting nuyen dice. */
  startingDice?: string;
  startingMultiplier?: number;
  lp?: number;
  /** Run Faster points [min, max]. */
  points?: Partial<Record<'comforts' | 'neighborhood' | 'security', [number, number]>>;
  pointCost?: Partial<Record<'comforts' | 'neighborhood' | 'security', number>>;
}

export interface AccessoryStats {
  /** Mount points it can use ([] = no mount needed). */
  mount: MountPoint[];
  extraMount?: MountPoint[];
  accuracy?: number;
  rc?: number;
  rcGroup?: number;
  conceal?: number;
  smartgun?: boolean;
  targetCost?: boolean;
  requires?: CatalogFitRule;
  forbids?: CatalogFitRule;
}

export interface ArmorModStats {
  capacity: Formula;
  armor?: number;
  bonus?: Partial<Record<ArmorModBonusKey, Formula>>;
  targetCost?: boolean;
}

export interface VehicleModStats {
  slots: Formula;
  /** Max rating from the vehicle. */
  ratingVar?: 'Body' | 'Seats' | 'ArmorNow' | 'qty';
  /** Added to the stat (off road: `bonusOff` where it differs). */
  bonus?: Partial<Record<VehicleStatKey, Formula>>;
  bonusOff?: Partial<Record<'handling' | 'speed', Formula>>;
  /** Replaces the stat. */
  sets?: Partial<Record<VehicleStatKey, Formula>>;
  requires?: CatalogFitRule;
  forbids?: CatalogFitRule;
  /** Only on vehicles of this Body or less. */
  maxBody?: number;
  /** Only on vehicles with seats. */
  needsSeats?: boolean;
  /** Ids of the mods it cannot be combined with (bolted-on and concealed armor). */
  excludes?: string[];
  /** Can be fitted more than once. */
  multiple?: boolean;
  /** Drone upgrade: at most twice this stat of the model (Rigger 5.0 p. 123). */
  twice?: VehicleStatKey;
  targetCost?: boolean;
  /** A weapon mount (SR5 p. 461, Rigger 5.0 p. 124 and 163), the manual operation of one, or an ammo bin for one. */
  mount?: { size: MountSize };
  manualMount?: boolean;
  ammoBin?: boolean;
}

export interface LifestyleQualityStats {
  monthly?: boolean;
  /** Percent. */
  multiplier?: number;
  baseOnly?: boolean;
  lp?: number;
  /** Base lifestyles it is allowed on. */
  allowed?: string[];
  multiple?: boolean;
  selectText?: boolean;
  comforts?: number;
  security?: number;
  neighborhood?: number;
  forbids?: string[];
  requiresOneOf?: string[];
  requiresLifestyle?: string[];
}

export interface MartialArtCatalogTechnique {
  id: string;
  name: string;
  nameFr?: string;
  source: string;
  page: number;
  effects?: Effect[];
}

export interface MartialArtStats {
  karma: number;
  techniqueKarma: number;
  techniques: MartialArtCatalogTechnique[];
}

/** `stats` of each catalog file. */
export interface CatalogStatsByFile {
  weapons: WeaponStats;
  armor: ArmorStats;
  gear: GearStats;
  cyberware: WareStats;
  bioware: WareStats;
  vehicles: VehicleStats;
  qualities: QualityStats;
  spells: SpellStats;
  powers: PowerStats;
  programs: ProgramStats;
  lifestyles: LifestyleStats;
  accessories: AccessoryStats;
  armormods: ArmorModStats;
  vehiclemods: VehicleModStats;
  lifestylequalities: LifestyleQualityStats;
  martialarts: MartialArtStats;
  gearoptions: GearOptionStats;
}
export type CatalogStats = CatalogStatsByFile[CatalogFile];

/** One catalog entry. `S` = the file's stats type (CatalogItem<WeaponStats>, or CatalogEntry<'weapons'>). */
export interface CatalogItem<S = CatalogStats> {
  /** Chummer GUID. */
  id: string;
  /** English name. */
  name: string;
  nameFr?: string;
  category: string;
  categoryFr?: string;
  /** ¥ (absent for qualities, spells, powers, martial arts). */
  cost?: number | null;
  costFormula?: string;
  /** Variable cost range [min, max]. */
  costRange?: [number, number];
  /** Legality of each rating, where it changes with it (vehicle mods). */
  legalities?: Legality[];
  /** '8R' (upgrade catalogs: '+2R' when availRelative). */
  avail?: string;
  availValue?: number;
  availFormula?: string;
  legality?: Legality;
  /** Added to the target's availability (upgrade catalogs). */
  availRelative?: boolean;
  rating?: { min: number; max: number };
  /** 'ware: essence cost (number or formula). */
  essence?: Formula;
  /** 'ware: grades allowed besides the defaults. */
  grades?: WareGrade[];
  source: string;
  page: number;
  /** Absent on many gear entries. */
  stats?: S;
  effects?: Effect[];
}
export type CatalogEntry<F extends CatalogFile> = CatalogItem<CatalogStatsByFile[F]>;

/** data/catalog/index.json. */
export interface CatalogIndex {
  generated: string;
  source: string;
  files: Array<{ name: CatalogFile; count: number; bytes: number; categories: Array<{ name: string; nameFr?: string; count: number }> }>;
}

// =====================================================================================================================
// Modifiers (catalog effects → rolls, limits, derived values) — shared/modifiers.js
// =====================================================================================================================

export type EffectType =
  | 'limit' | 'skill' | 'skillCategory' | 'skillGroup' | 'skillAttribute' | 'attribute' | 'attributeMax' | 'initiativeDice' | 'initiative'
  | 'matrixInitiativeDice' | 'armor' | 'monitor' | 'stat' | 'resist' | 'accuracy' | 'matrixAction' | 'flag' | 'choice' | 'info'
  | 'unsupported' | 'allTests' | 'chargen' | 'personaAttribute';

/** Normalized Chummer <bonus> effect of a catalog entry (data/catalog/effects.json, tools/lib/bonus-effects.ts). */
export interface Effect {
  type: EffectType;
  target?: string;
  /** Number or formula with Rating ('immune' on resist effects). */
  value?: Formula | null;
  /** Condition key ('visible', 't-urban', 'spell-combat'…). */
  condition?: string;
  choice?: { kind: 'skill' | 'text' | 'matrixAction' | 'attribute' | 'limit'; limitTo?: string[]; categories?: string[] };
  /** From <wirelessbonus>. */
  wireless?: boolean;
  /** Chummer tag (absent from effects.json entries). */
  tag?: string;
  note?: string;
  /** Skills / tests the effect does not apply to. */
  exclude?: string[];
}

/** Modifier types: catalog effect types plus the ones shared/modifiers.ts makes (weapon accessories, afflictions). */
export type ModifierType = EffectType | 'weaponPool' | 'woundFactor' | 'actionTests' | 'runningTests';

/** A modifier collected from an actor's items (collectModifiers). */
export interface Modifier {
  /** 'list:itemId[:subId]:i'. */
  id: string;
  source: {
    list: string;
    itemId: string;
    subId?: string;
    name: string;
    nameFr?: string;
    /** English name when the stored one is not (shared/modifiers.ts sourceOf); the UI picks its language's. */
    nameEn?: string;
    parentName?: string;
    parentNameEn?: string;
    parentNameFr?: string;
    catalogId?: string;
    book?: string;
    page?: number | string;
  };
  type: ModifierType;
  target: string | null;
  /** Rating resolved; null = could not be evaluated (shown only). */
  value: number | null;
  condition: string | null;
  wireless?: boolean;
  /** The effect's « select… » definition (the pick is the item's `choice`). */
  choice?: Effect['choice'];
  note?: string;
  immune?: boolean;
  /** Already counted in actor.augmented / actor.initiative. */
  baked?: boolean;
  /** An attribute / initiative bonus the stored values do not contain (« non compté »). */
  unbaked?: boolean;
  /** Shown, not applied. */
  info?: boolean;
  needsChoice?: boolean;
  exclude?: string[];
}

/** conditionState(): 'na' not relevant to this test, 'auto' always on, 'on' / 'off' by its switch. */
export type ConditionState = 'na' | 'auto' | 'on' | 'off';

// =====================================================================================================================
// Rulebooks (GET /api/books) — owner: 90-books.js
// =====================================================================================================================

export interface BookOffset {
  fromPrinted: number;
  offset: number;
}

export interface BookListEntry {
  code: string;
  name: string;
  nameFr?: string;
  /** PDF page count. */
  pages: number;
  /** PDF page = printed page + offset. */
  offset: number;
  offsets?: BookOffset[];
  indexed: boolean;
  /** Not a Chummer book. */
  extra?: boolean;
  /** Signed PDF link. */
  url: string;
  exp: Timestamp;
  /** Cache key / ETag of the PDF. */
  version: string;
  /** Bytes. */
  size: number;
}

/** A Shadowrun 5 book Chummer knows that the table cannot read (not on the server, or restricted to other tables). */
export interface MissingBookEntry {
  code: string;
  name: string;
  nameFr: string;
  /** German-only book. */
  de?: boolean;
}

export interface BooksResponse {
  books: BookListEntry[];
  /** Known SR5 books not readable here: core rules first, German-only last, the rest by name. Empty on a demo table. */
  missing: MissingBookEntry[];
  ttl: number;
  /** Server clock (ms). */
  now: Timestamp;
  /** '/vendor/pdfjs/<version>'. */
  pdfjs: string;
}

// =====================================================================================================================
// Table state & client view
// =====================================================================================================================

/**
 * One table's full state (`ctx.state`, `state.json`). `emptyState()` only holds version/config/users/actors/log; every
 * other slice is created by its module's init() at boot, so after boot all of them exist.
 */
// =====================================================================================================================
// Chase combat — owner: 34-vehicles.ts (SR5 p. 203-205)
// =====================================================================================================================

export type ChaseEnvironment = 'speed' | 'handling';
/** Close and Spotter (aircraft): Rigger 5.0 chases only (p. 174). */
export type ChaseRange = 'close' | 'short' | 'medium' | 'long' | 'extreme' | 'spotter';
/** Mode of movement, for the Speed of different vehicles (Rigger 5.0 p. 181). */
export type SpeedClass = 'water' | 'ground' | 'rotor' | 'jet';
export type ChaseRole = 'quarry' | 'pursuer';
/** A vehicle in the chase. Ranges are measured from each pursuer to the quarry. */
export interface ChaseVehicle {
  id: string;
  actorId: ActorId;
  vehicleId: string;
  name: string;
  role: ChaseRole;
  /** Pursuers: range to the quarry. */
  range?: ChaseRange;
  /** Pursuers: exact distance to the quarry in metres, set by the GM (else the middle of the range). Dropped when the range changes. */
  meters?: number;
  /** Pursuer that lost the quarry (it broke away beyond Extreme range). */
  lost?: boolean;
  /** Out of control (failed test, rammed): −2 to everyone aboard until a Vehicle Test regains control (SR5 p. 202). */
  uncontrolled?: boolean;
  /** Combat Turn it went out of control: not regained by the end of the next one, its autopilot takes over (SR5 p. 202). */
  uncontrolledSince?: number;
  /** Last Combat Turn somebody spent a Complex Action driving it (SR5 p. 202). */
  droveRound?: number;
  /** Range Categories it moved this Combat Turn, at most its Acceleration (SR5 p. 199). */
  movedThisTurn?: number;
  /** Its driver glitched: a crash, for the GM to confirm (critical: always, SR5 p. 203). */
  glitch?: 'glitch' | 'critical';
  /** Crashed: out of the chase until the GM puts it back. */
  crashed?: boolean;
  /** GM only (an NPC vehicle the players have not seen yet). */
  hidden?: boolean;
  /** Views only: what it looks like on the road without a picture, and whether it is destroyed (an NPC's vehicle is on no sheet a player has). */
  shape?: ChaseShape;
  wrecked?: boolean;
  pace?: SpeedClass;
  /** Rigger 5.0 chase (38-chase-r5): current Speed (p. 173). */
  speed?: number;
  /** Pursuer in front of the quarry. */
  front?: boolean;
  /** Pursuer going the other way: a Bootleg Turn first (p. 174). */
  opposite?: boolean;
  /** Terrain for its size, set by the GM (p. 181). */
  sizeTerrain?: number;
  /** It could not follow a Like a Glove: −2 on Catch Up / Break Away until the terrain changes (p. 176). */
  gloved?: boolean;
  /** Discreet Pursuit: more hits needed to notice it (p. 176). */
  notice?: number;
  /** Out of the pursuit without a crash (p. 173): pinned by a PIT until its author stops holding it. */
  stuck?: { how: ChaseStuck; by?: string; round: number };
  /** Acceleration lost to a Capsize (p. 179). */
  accelLoss?: number;
  /** Hanging on its outside, after a jump from another vehicle (p. 179). */
  outside?: ActorId[];
  /** The driver who jumped out: nobody at the wheel until somebody else takes it. */
  leftBy?: ActorId;
  /** Target size for an attack (p. 181): views only, a player has no NPC's vehicle. */
  size?: number;
  magic?: ChaseMagic[];
  turn?: ChaseTurn;
}
/** Why a vehicle is out of the pursuit without a crash (R5 p. 173, 178-179). */
/** 'offline': rebooted by a decker (39-chase-gear, core chases too). */
export type ChaseStuck = 'pinned' | 'swamped' | 'stalled' | 'landed' | 'offline';
/** Speed given or taken by magic: the Movement power on the current Speed from the next turn, Slow Vehicle on the attribute. */
export interface ChaseMagic {
  id: string;
  kind: 'movement' | 'slow';
  by: ActorId;
  name: string;
  speed: number;
  /** Not before the next Combat Turn (Movement, SR5 p. 399). */
  next?: number;
  /** Slow Vehicle: the sustained spell; both end together. */
  sustainedId?: string;
}
/** What Rigger 5.0 maneuvers change for the rest of the Combat Turn. */
export interface ChaseTurn {
  /** Speed gained this turn (at most the Acceleration), and whether it braked (−1 at most). */
  up?: number;
  braked?: boolean;
  /** Terrain, Handling; Speed taken away by others. */
  terrain?: number;
  handling?: number;
  speed?: number;
  shaken?: boolean;
  /** Hold It Together Baby. */
  hold?: boolean;
  /** Crazy Ivan: hits that make its followers easier to notice. */
  ivan?: number;
  /** Driveby: dice of the passengers who fire at several targets. */
  aid?: { total: number; to: Record<ActorId, number> };
  /** Dice on Catch Up / Break Away (Drift). */
  move?: number;
  /** Strafe: no Catch Up / Break Away this turn. */
  strafed?: boolean;
  /** Driving in the smoke of a vehicle ahead (Rigger 5.0 p. 163). */
  smoke?: 'smoke' | 'thermalSmoke';
  /** Dice of the mounted weapons (Strafe, Swarm); of every action of the vehicle (a failed Swarm). */
  gun?: number;
  dice?: number;
  /** Stunts (p. 180): dice to resist damage, hits to dodge, dice on one Social Test. */
  soak?: number;
  dodge?: number;
  social?: number;
}
/** A player's maneuver that changes the terrain, waiting for the GM (R5 p. 174). */
export interface ChaseApproval {
  id: string;
  chaseVehicleId: string;
  action: string;
  /** Like a Glove: the new terrain; as an End Run, and what the GM adds to its threshold (0 or 2). */
  terrain?: number;
  endRun?: boolean;
  extra?: number;
  ok?: boolean;
}
export type ChaseShape = 'bike' | 'car' | 'truck' | 'drone' | 'air' | 'boat';
/** A Vehicle Test a driver owes (a stunt to follow, a cut-off, a ram, regaining control). */
export interface ChasePending {
  id: string;
  chaseVehicleId: string;
  threshold: number;
  /** Terrain modifier on top of the threshold (absent: none, or already counted in an older save). */
  terrain?: number;
  /** What a failure does. */
  onFail: 'fallBack' | 'crash' | 'uncontrolled' | 'lost' | 'gloved' | 'land' | 'stall' | 'fall' | 'drop';
  /** Dice added to or taken from the test; Handling given back (Leaf on the Wind). */
  dice?: number;
  handling?: number;
  /** Limit of the test when the rule names it (default: the road's). */
  env?: ChaseEnvironment;
  /** Test of a person: Strength to hang on ('fall'), or to keep a weapon ('drop'). */
  personId?: ActorId;
  weaponId?: string;
  /** Rigger 5.0: ranges beyond the last one it has to win back (onFail 'lost'). */
  over?: number;
  reason: I18nMessage;
}
/** One line of the chase history (newest first, max 30). */
export interface ChaseEvent {
  id: string;
  ts: Timestamp;
  text: I18nMessage;
  gmOnly?: boolean;
}
/** `state.chase`. */
/** A road of a chase: what the GM sets for a Combat Turn (SR5 p. 199-204). Prepared ones: `state.chaseRoads`; ready-made ones: shared/chase.ts STARTER_ROADS. */
export interface ChaseRoad {
  id: string;
  name: string;
  environment: ChaseEnvironment;
  terrain: number;
  maneuver: number;
  stunt: number;
  light: number;
  visibility: number;
  wind: number;
}
/** A road lined up for a coming turn; players only have it once `shown`. */
export type ChaseRoadAhead = ChaseRoad & { shown?: boolean };

export interface ChaseState {
  active: boolean;
  /** 'r5': Rigger 5.0's Advanced Driving Rules, fixed when the chase starts (absent: the core rules). */
  rules?: 'r5';
  approvals?: ChaseApproval[];
  environment: ChaseEnvironment;
  /** Terrain threshold modifier (Terrain Modifiers Table, SR5 p. 201): 0 open, 1 light, 2 restricted, 4 tight. */
  terrain: number;
  /** Thresholds before the terrain, set by the GM (SR5 p. 199, 204): gaining or losing ground and regaining control; a stunt. */
  maneuver?: number;
  stunt?: number;
  /** Light and visibility of the road, levels 0-3 of the Environmental Modifiers Table (SR5 p. 175, 201). */
  light?: number;
  visibility?: number;
  /** Wind, same table: ranged attacks only. */
  wind?: number;
  /** The prepared or ready-made road this turn's settings came from. */
  road?: { id: string; name: string } | null;
  /** Roads of the next turn and of the one after (null: nothing planned; for players also: not shown yet). */
  ahead?: (ChaseRoadAhead | null)[];
  /** Player views only: the NPCs' vehicles this user's characters drive, by chase vehicle id (nothing else of the NPC's sheet). */
  driven?: Record<string, Vehicle>;
  /** NPCs created for this chase (GM only): the GM may delete them when it ends. */
  made?: ActorId[];
  round: number;
  vehicles: ChaseVehicle[];
  pending: ChasePending[];
  events: ChaseEvent[];
  startedAt?: Timestamp;
}

/** `actor.runnerSync`. */
export interface RunnerSync {
  at: Timestamp;
  /** 'export', or the table the imported file came from. */
  from: string;
  summary: import('./runner-sync.ts').RunnerSummary;
}

/** What a view knows of a linked runner (`view.sharedRunners[actorId]`: the GM, and the player who owns it). */
export interface SharedRunnerView {
  /** Hub version of this copy, and the latest one: lower = another table synced something since. */
  version: number;
  latest: number;
  /** Names of the other tables it is linked to. */
  tables: string[];
  /** The last sync made here can still be undone. */
  canUndo: boolean;
}

/** A player brings a runner from another table with a link code: waits for the GM (`state.sharedRequests`). */
export interface SharedRunnerRequest {
  id: string;
  runnerId: string;
  /** Runner and table names, as shown to the GM. */
  name: string;
  from: string;
  userId: UserId;
  userName: string;
  ts: Timestamp;
}

/** `shared/preview`: what a sync would do. */
export interface SharedSyncPreview {
  /** Hub version it was computed for: sent back with `shared/sync`. */
  version: number;
  /** What the other tables bring, what this one sends, what somebody must settle. */
  taken: import('./runner-merge.ts').MergeEntry[];
  sent: import('./runner-merge.ts').MergeEntry[];
  conflicts: import('./runner-merge.ts').MergeConflict[];
  /** New history lines each way. */
  history: { taken: number; sent: number };
  /** Karma and nuyen after the sync (nuyen may be below 0: both tables spent it). */
  after: { karma: number; karmaTotal: number; nuyen: number };
  /** Ratings raised to the same value here and there: kept once, while the karma of both raises is spent. */
  twice: string[][];
  /** No common version to compare with (first link, table restored from a backup): every difference is a conflict. */
  noBase: boolean;
}

/** A player's runner file waiting for the GM (`state.runnerRequests`, 10-characters). */
export interface RunnerRequest {
  id: string;
  actorId: ActorId;
  userId: UserId;
  userName: string;
  ts: Timestamp;
  /** Table the file comes from. */
  from: string;
  /** Server only: the file (its images already uploaded). */
  file?: unknown;
  /** What the file brings, and what changed here since the last sync (the update would undo it). */
  changes: { file: import('./runner-sync.ts').RunnerDiff; local: import('./runner-sync.ts').RunnerDiff | null };
  status: 'pending' | 'approved' | 'denied';
  resolvedAt?: Timestamp;
}

export interface TableState {
  version: number;
  config: TableConfig;
  users: Record<UserId, User>;
  /** Session token → user id ('gm' for the GM). Never sent. */
  sessions: Record<string, UserId>;
  actors: Record<ActorId, Actor>;
  /** Max 600 entries. */
  log: LogEntry[];
  ui: { announcement: string | null };
  scene: SceneState;
  maps: Record<MapId, GameMap>;
  bestiary: Record<string, Template>;
  /** Seed template ids the GM deleted (never re-seeded). */
  bestiaryRemoved: string[];
  combat: CombatState;
  attacks: AttacksState;
  shop: ShopState;
  training: TrainingState;
  /** Campaign clock (51-clock). */
  clock: ClockState;
  audio: AudioState;
  campaign: Campaign;
  relations: RelationsState;
  /** Storylines of the table (the active one is `campaign` + `relations`). */
  storylines: StorylinesState;
  notes: NotesState;
  matrix: MatrixState;
  magic: MagicState;
  /** Social tests, NPC attitudes (37-social). */
  social: SocialState;
  /** Sneaking checks on the map (26-stealth). */
  stealth?: StealthState;
  chargen: ChargenState;
  foundry: FoundryState;
  chummer: ChummerState;
  /** Players' runner files waiting for the GM (10-characters). */
  runnerRequests?: RunnerRequest[];
  /** Shared runners players bring from another table, waiting for the GM (11-shared-runners). */
  sharedRequests?: SharedRunnerRequest[];
  city: CityState;
  /** Chase combat (34-vehicles). */
  chase?: ChaseState;
  /** The table's prepared roads (34-vehicles). */
  chaseRoads?: ChaseRoad[];
  /** Explosive charges (36-demolitions). */
  demolitions?: DemolitionsState;
  /** Target locks and designations (34-vehicles). */
  rigging?: RiggingState;
  /** Healing settings (34-heal). */
  heal?: HealState;
  /** Table display links (96-display). */
  displays?: Record<string, DisplayLink>;
  /** Player invitations (97-invites); secrets, GM only. */
  invites?: Record<string, PlayerInvite>;
  /** Switched-on devices that act on the map: jammers, white noise generators (35-gear). */
  gear?: GearState;
  /** Loot pools (41-loot). */
  loot?: LootState;
  /** Items offered between characters, waiting for the receiver (42-trade). */
  trade?: TradeState;
  /** Table house rules the GM turned on (08-houserules; registry in shared/house-rules.ts). Missing id = rules as written. */
  houseRules?: HouseRules;
}

/**
 * The state as one user receives it (`game` in client components, built by buildView + module filters). The GM view is
 * the full state minus sessions/config (plus a few trims); a player view drops GM data and filters each slice — the
 * unions below cover both. Slices a player never receives are optional.
 */
/** The 3D model a vehicle uses (3D vehicle packs, 92-vehicle-packs). Addresses are ready to use. */
export interface VehicleLook {
  name: string;
  /** .glb */
  model: string;
  /** .json: size, seats, lights, moving parts. */
  info?: string;
  /** Picture for the vehicle card. */
  thumb?: string;
  /** Places of its weapon mounts (.json), and the pack's add-on parts (.json, their models beside it). Both or none. */
  mounts?: string;
  parts?: string;
  /** Catalogue id of the vehicle: some models serve two of them. */
  entry?: string;
  /** Its inside can be the interior map (`vehicle/interior`). */
  cabin?: true;
  /** Name and author of the pack. */
  pack: string;
  author?: string;
}
/** Models and pictures of the vehicles in a view. Absent without a pack. */
export interface VehicleLooks {
  models: Record<string, VehicleLook>;
  /** `<actorId>/<vehicleId>` → key in `models`. */
  vehicles: Record<string, string>;
  /** Token id, or `chase:<id>` of a vehicle in the chase → its top-down picture, facing right. Not given for tokens with a picture of their own. */
  tokens: Record<string, string>;
}

export interface GameView {
  version: number;
  config: ViewConfig;
  me: ViewMe;
  users: Record<UserId, ViewUser>;
  /** Connected user ids. */
  online: UserId[];
  /** Players: own and other PCs (without gmNotes; other PCs without notes), visible NPCs as stubs. */
  actors: Record<ActorId, ViewActor>;
  /** Players: no gmOnly entries, whispers only when addressed to them. */
  log: LogEntry[];
  ui: { announcement: string | null };
  scene: SceneState;
  /** Players: only the shown map, masked. */
  maps: Record<MapId, GameMap>;
  /** Pictures and 3D models of the vehicles in this view (added by its filter, never stored). */
  vehicleLooks?: VehicleLooks;
  /** GM only. */
  bestiary?: Record<string, Template>;
  /** GM only. */
  bestiaryRemoved?: string[];
  combat: CombatState;
  attacks: AttacksView;
  shop: ShopState;
  training: TrainingState;
  /** Campaign clock (51-clock): everyone. */
  clock: ClockState;
  audio: AudioState;
  campaign: Campaign | PlayerCampaignView;
  storylines?: GmStorylinesView | PlayerStorylinesView;
  /** GM: the whole board; players: what was revealed to them. */
  relations?: RelationsState | PlayerRelationsView;
  notes: NotesView;
  matrix: MatrixView;
  magic: MagicView;
  social: SocialView;
  /** Players: checks of their own tokens, without candidates, results or spotters. */
  stealth?: StealthState;
  chargen: ChargenState;
  /** GM only. */
  foundry?: FoundryState;
  chummer: ChummerState;
  /** Built by the city module for everyone (state.city is never sent as is). */
  city: CityView;
  /** Players: maps of their runners' homes and of the homes they were invited to (GM: in `maps`). */
  homeMaps?: Record<MapId, GameMap>;
  /** Players: the vehicle interiors they may open (runners' vehicles, the ones the GM shows, the ones they are aboard); the GM has them in `maps`. */
  interiors?: Record<MapId, GameMap>;
  /** Chase combat (34-vehicles); players: without hidden vehicles. */
  chase?: ChaseState;
  /** GM only: the table's prepared roads. */
  chaseRoads?: ChaseRoad[];
  /** Players: the charges of their own characters, without the GM's secret shift. */
  demolitions?: DemolitionsState;
  /** Players: their own locks and designations only. */
  rigging?: RiggingState;
  /** Healing settings (34-heal). */
  heal?: HealState;
  /** GM only: the table display links (with their tokens). */
  displays?: Record<string, DisplayLink>;
  /** GM only: ids of the display links connected right now. */
  displaysOnline?: string[];
  /** GM only: the player invitations (with their tokens). */
  invites?: Record<string, PlayerInvite>;
  /** A table display only: its settings, as the GM set them (no token). */
  display?: DisplayView;
  /** Device zones (35-gear); players: zones whose carrier token they see, plus their own. */
  gear?: GearState;
  /** Loot pools (41-loot); players: the pools shared with the party, without the GM note. */
  loot?: LootState;
  /** Trade offers (42-trade); players: the offers made by or to their characters. */
  trade?: TradeState;
  /** Runner files waiting for the GM (players: their own; never the file itself). */
  runnerRequests?: RunnerRequest[];
  /** Shared runners waiting for the GM (players: their own requests). */
  sharedRequests?: SharedRunnerRequest[];
  /** Linked runners of this table, by actor id (players: their own). */
  sharedRunners?: Record<ActorId, SharedRunnerView>;
  /** Table house rules (everyone: the client computes plans with them, e.g. reloadPlan). */
  houseRules?: HouseRules;
}

// =====================================================================================================================
// House rules — owner: 08-houserules.ts, registry and readers in shared/house-rules.ts (docs/modules/house-rules.md)
// =====================================================================================================================

/** Value of one house rule: a switch for now (the registry entry's `default` gives its type). */
export type HouseRuleValue = boolean;
/** state.houseRules: rule id → value. Only ids of the registry with a valid value are kept; a missing id = its default. */
export type HouseRules = Record<string, HouseRuleValue>;
/** One known house rule (HOUSE_RULES in shared/house-rules.ts). */
export interface HouseRuleDef {
  id: string;
  /** English label and description (translated by the client, client/i18n/fr/core.json). */
  label: string;
  description: string;
  /** Default value: off = the rule as written. */
  default: HouseRuleValue;
  /** 'optional': a rule a book offers as optional (absent: a house rule). */
  kind?: 'optional';
  /** The book rule it overrides (book code as in the catalogue: 'SR5', 'SL', 'RG'…, and page). */
  source: string;
  page: number;
}

// =====================================================================================================================
// Device zones — owner: 35-gear.ts, pure rules in shared/gear-actions.ts (zones) and shared/matrix.ts (jamNoise)
// =====================================================================================================================

/**
 * A switched-on device that acts around its carrier (SR5 p. 441): a jammer (Matrix noise) or a white noise generator (−Rating
 * on Perception tests to overhear a conversation). It follows the carrier's token: the client draws it from the token's cell.
 */
export interface GearZone {
  id: string;
  kind: 'jam' | 'whiteNoise';
  /** The carrier: the actor whose token the zone follows (a headjammer: its wearer). */
  actorId: ActorId;
  /** The actor whose gear holds the item (a headjammer put on a prisoner: its owner). */
  ownerId: ActorId;
  gearId: string;
  tokenId: string | null;
  mapId: MapId;
  /** sphere: area jammer, white noise; cone: directional jammer (30°, toward `aim`); self: headjammer (the wearer only). */
  shape: 'sphere' | 'cone' | 'self';
  rating: number;
  /** Metres per point of noise lost (5 area, 20 directional). */
  falloffM?: number;
  /** Radius in metres (white noise generator). */
  radiusM?: number;
  /** Cell the directional jammer points at. */
  aim?: { x: number; y: number };
}
export interface GearState {
  zones: GearZone[];
}

// =====================================================================================================================
// Social tests — owner: 37-social.ts, pure rules in shared/social.ts
// =====================================================================================================================

/** NPC attitude toward a character (Social Modifiers table, SR5 p. 140), best to worst. */
export type Attitude = 'friendly' | 'neutral' | 'suspicious' | 'prejudiced' | 'hostile' | 'enemy';
/** The eight opposed tests of the social flow (Social Skill Tests table, SR5 p. 141; Judge Intentions p. 152). */
export type SocialSkillId = 'con' | 'etiquette' | 'impersonation' | 'intimidation' | 'leadership' | 'negotiation' | 'performance' | 'judgeIntentions';
/** Desired result row of the Social Modifiers table. */
export type DesiredId = 'advantageous' | 'noValue' | 'annoying' | 'harmful' | 'disastrous';

/** An NPC's attitude: toward everyone (`base`) and per speaking character. Missing entry = neutral. */
export interface SocialAttitudeEntry {
  base: Attitude;
  byActor?: Record<ActorId, Attitude>;
}

/** A claimed row of SOCIAL_MODIFIERS. `side` only for rows that apply to either side (§), default 'speaker'. */
export interface SocialModClaim {
  id: string;
  value: number;
  side?: 'speaker' | 'target';
}

/** Who the speaker talks to: an actor, or (GM only) a manual pool. */
export type SocialTarget = { actorId: ActorId } | { name: string; pool?: number; limit?: number | null };

/** Outcome of a resolved social test. */
export interface SocialResult {
  speakerHits: number;
  targetHits: number;
  /** Speaker hits − target hits (≤ 0: the speaker fails). */
  net: number;
  glitch: boolean;
  critGlitch: boolean;
  speakerLogId: string;
  /** GM only (stripped from players' views). */
  targetLogId?: string;
  /** Etiquette: attitude before / after (GM only). */
  attitudeBefore?: Attitude;
  attitudeAfter?: Attitude;
  /** The speaker glitched on Etiquette: −2 dice on their next social test. */
  blunder?: boolean;
}

/** One social test, from the player's request to the GM's roll. */
export interface SocialTest {
  id: string;
  ts: Timestamp;
  userId: UserId;
  status: 'gm' | 'done' | 'dropped';
  speakerId: ActorId;
  target: SocialTarget;
  skill: SocialSkillId;
  /** What the speaker wants (≤ 200 characters). */
  intent: string;
  desired: DesiredId;
  /** Stripped from players' views. */
  attitude?: Attitude;
  /** SOCIAL_MODIFIERS rows, both sides (players: speaker-side rows only). */
  mods: SocialModClaim[];
  /** People backing the target (crowd's leader, SR5 p. 139). Stripped from players' views. */
  crowd?: number;
  /** The speaker's own free modifier. */
  modifier: number;
  /** GM's free modifier on the target's pool. Stripped from players' views. */
  targetModifier?: number;
  useSpec?: boolean;
  explode?: boolean;
  conditions?: string[];
  ignore?: string[];
  result?: SocialResult;
}

/** state.social (37-social). */
export interface SocialState {
  attitudes: Record<ActorId, SocialAttitudeEntry>;
  /** Etiquette glitch: −2 dice on the actor's next social test, then cleared. */
  blunders: Record<ActorId, Timestamp>;
  /** Newest first, max 40. */
  tests: SocialTest[];
}

/** Players: tests of their characters (stripped), their own blunders, no attitudes. */
export interface SocialView {
  attitudes?: Record<ActorId, SocialAttitudeEntry>;
  blunders: Record<ActorId, Timestamp>;
  tests: SocialTest[];
}

/** `roll.social` of a social test roll. */
export interface SocialLogInfo {
  testId: string;
  side: 'speaker' | 'target';
}

// =====================================================================================================================
// Sneaking vs Perception on the map — owner: 26-stealth.ts, pure rules in shared/perception.ts
// =====================================================================================================================

export type StealthStatus = 'gm' | 'rolled' | 'done' | 'dropped';
/** An NPC token that could notice the sneaker (GM only). */
export interface StealthCandidate {
  tokenId: string;
  actorId: ActorId | null;
  name: string;
  meters: number;
  /** The sneaker's cell is in this token's line of sight and light (shared/vision.ts computeVisibility). */
  sees: boolean;
  /** Visual environment modifier (Visibility and Light, SR5 p. 175) after the token's vision. */
  env: number;
}
/** One observer's Perception roll (GM only). */
export interface StealthResult {
  tokenId: string;
  name: string;
  hits: number;
  spotted: boolean;
  sense: 'visual' | 'hearing';
  leader?: boolean;
  /** Teamwork assistant: its hits went to the leader. */
  assist?: boolean;
  glitch?: boolean;
  critGlitch?: boolean;
  logId: string;
}
/** One Sneaking check, from the sneaker's roll to the GM's decision. */
export interface StealthCheck {
  id: string;
  ts: Timestamp;
  userId: UserId;
  mapId: MapId;
  tokenId: string;
  actorId: ActorId;
  status: StealthStatus;
  /** The Sneaking roll. */
  hits: number;
  glitch: boolean;
  critGlitch: boolean;
  logId: string;
  candidates?: StealthCandidate[];
  results?: StealthResult[];
  outcome?: 'hidden' | 'spotted';
  /** Token ids of the observers who spotted the sneaker. */
  spottedBy?: string[];
}
/** state.stealth (26-stealth). */
export interface StealthState {
  /** Newest first, at most 30. */
  checks: StealthCheck[];
}
/** `roll.stealth` of a Sneaking or Perception roll. */
export interface StealthLogInfo {
  checkId: string;
  side?: 'sneaker' | 'observer';
}

// =====================================================================================================================
// Table displays — owner: 96-display.ts (auth in server/index.ts), pure rules in shared/display.ts
// =====================================================================================================================

/** What a display pane can show: only player-safe content. */
export type DisplayPane = 'map' | 'initiative' | 'handout' | 'rolls';
export type DisplayRotation = 0 | 90 | 180 | 270;

/** Panes of a display (the split view of the workspace, set by the GM: the display has no input). */
export interface DisplayLayout {
  main: DisplayPane;
  split: DisplayPane | null;
  splitDir: 'row' | 'col';
  /** Share of the main pane, 0.15..0.85. */
  splitRatio: number;
}

/** What the GM sets on a display link. */
export interface DisplaySettings {
  name: string;
  /** 'party' = what the whole party sees (and explored), else a PC actor id: that character's point of view. */
  vision: string;
  /** Map rotation for a screen laid flat in the table. */
  rotation: DisplayRotation;
  /** Black screen (during a reveal). */
  blank: boolean;
  /** Initiative strip under the panes while a combat runs. */
  initiative: boolean;
  /** The chase takes the place of the map while it runs. */
  chase: boolean;
  /** Plays the table's ambience and sound effects. */
  audio: boolean;
  /** Handout shown full screen over the panes (only one revealed to every player). */
  handoutId: string | null;
  layout: DisplayLayout;
}

/** `state.displays[id]`: a read-only link to the table for a shared screen; revoked by deleting it. */
export interface DisplayLink extends DisplaySettings {
  id: string;
  /** Secret of the link (/t/<slug>/?display=<token>). */
  token: string;
  createdAt: Timestamp;
}

/** `view.display` of a display connection. */
export interface DisplayView extends DisplaySettings {
  id: string;
}

// Player invitations — owner: 97-invites.ts (redeemed by POST /api/login in server/index.ts), rules in shared/invites.ts

/** `state.invites[id]`: a link (/t/<slug>/?invite=<token>) that pre-fills the player login; not a session. */
export interface PlayerInvite {
  id: string;
  /** Secret of the link. */
  token: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  /** Name filled in for the player ('' = they type it). */
  name: string;
  /** Character the invite gives (null = the player picks a free one). */
  characterId: ActorId | null;
  /** Logins it allows. */
  uses: number;
  /** Logins made with it. */
  used: number;
  /** Players who came in with it. */
  usedBy: UserId[];
}

/** GET /api/invite: what the login screen shows for a valid invite. */
export interface InviteInfo {
  name: string;
  characterId: ActorId | null;
  characterName: string | null;
  campaignName: string;
  expiresAt: Timestamp;
}

/** GET /api/invite-hosts (GM): addresses a phone could reach this server at. */
export interface InviteHosts {
  /** SR_PUBLIC_URL, when set (no trailing slash). */
  publicUrl: string | null;
  /** http://<LAN IPv4>:<port> of this machine. */
  lan: string[];
}

/** Transient 'display/focus' event: the GM's « look here » on the displays' map. */
export interface DisplayFocus {
  mapId: MapId;
  x: number;
  y: number;
  /** Cell size in pixels to zoom to at least (0 = keep the zoom). */
  zoom: number;
}

// =====================================================================================================================
// Server: action context and module contract (ARCHITECTURE.md « Server module contract »)
// =====================================================================================================================

/** Target of a transient event. */
export type EmitTarget = 'all' | 'gm' | 'players' | UserId | UserId[];

/** A log entry as passed to ctx.log(): id/ts are added, kind defaults to 'system', `text` is filled from `i18n` when omitted. */
export type NewLogEntry = Omit<LogEntry, 'id' | 'ts' | 'kind' | 'text' | 'author'> & {
  kind?: LogKind;
  author?: string;
  text?: string;
  id?: string;
  ts?: Timestamp;
};

/** `ctx`: what an action handler receives. Handlers are synchronous and mutate `ctx.state`; the core saves and broadcasts. */
export interface ActionContext {
  state: TableState;
  user: SessionUser;
  isGM: boolean;
  tableId: string;
  table: TableInfo;
  /** GM, or the player controls that actor. */
  owns(actorId: ActorId): boolean;
  /** Throws: the client gets the text plus `errorKey` / `params` and shows it translated. */
  fail(msg: string, params?: I18nParams): never;
  /** Appends to state.log (max 600) and returns the stored entry. */
  log(entry: NewLogEntry): LogEntry;
  /** Transient event (not stored). */
  emitTo<E extends keyof ServerEvents>(target: EmitTarget, event: E, data: ServerEvents[E]): void;
  /** New id `<prefix>_…`. */
  uid(prefix?: string): string;
  /** Time the action started. */
  now: Timestamp;
  /** Name of the user's main character (or their name; 'MJ' for the GM). */
  displayName(): string;
  /** Table language, only for texts that must be stored pre-rendered (rare). */
  lang: Lang;
  t(key: string, params?: I18nParams): string;
}

/** Action payload: a plain object sent by the client (validate everything coming from players). */
export type ActionPayload = Record<string, unknown>;

/**
 * One action of a module (`'<module>/<verb>'`). Declared with method syntax so a module may type its payload more
 * narrowly than ActionPayload.
 */
export interface ActionDef {
  /** 'gm' (default) or 'any'. */
  role?: 'gm' | 'any';
  /** The handler changes no state (pings, laser pointer): nothing is saved or broadcast after it. */
  transient?: boolean;
  /** Return value is sent back to the caller (send() resolves with it). */
  handler(ctx: ActionContext, payload: ActionPayload): unknown;
}

/** Second argument of init(). */
export interface InitOptions {
  /** Read a JSON file of the table's content pack (relative to seedDir). */
  readSeed<T = unknown>(name: string, fallback: T): T;
  /** Folder of the content pack (a pack built on a base pack runs every init once per folder, base first). */
  seedDir: string;
  tableId: string;
  table: TableInfo;
}

/** A player's / GM's request as resolved by requireUser / requireGM (req.user). */
export type RequestUser = SessionUser;

/** Result of runAction()/simulateAction() and the socket 'action' ack. */
export type ActionResponse =
  | { ok: true; result: unknown }
  | { ok: false; error: string; errorKey?: string; params?: I18nParams; code?: string };

/**
 * Helpers passed to routes(). Generic in the HTTP middleware type: the app has no Express types yet, so the server can
 * instantiate it once it does (`RouteHelpers<RequestHandler>`).
 */
export interface RouteHelpers<Middleware = unknown> {
  requireGM: Middleware;
  requireUser: Middleware;
  /** State of the request's table (or of the running action's table). */
  getState(req?: unknown): TableState | null;
  scheduleBroadcast(req?: unknown): void;
  emitTo<E extends keyof ServerEvents>(target: EmitTarget, event: E, data: ServerEvents[E]): void;
  addLog(entry: NewLogEntry): LogEntry | null;
  saveSoon(): void;
  /** Multi-table internals (tables registry, openTable, initModules…), used by admin-like routes. */
  tableApi: TableApi;
  runAction(table: unknown, user: SessionUser, type: string, payload: ActionPayload): ActionResponse;
  simulateAction(table: unknown, user: SessionUser, type: string, payload: ActionPayload, state?: TableState): ActionResponse & { state: TableState };
  actions: Record<string, ActionDef>;
}

/** A server module `server/modules/NN-name.(js|ts)`, auto-loaded in filename order. `App` = the HTTP app type. */
export interface ServerModule<App = unknown, Middleware = unknown> {
  name: string;
  /** Every boot (and after reset/import): create missing slices, merge seeds by id (add missing only). */
  init?(state: TableState, opts: InitOptions): void;
  actions?: Record<string, ActionDef>;
  /** Players: mutate the view (a deep clone, already without sessions/config/gm-only log). Runs in module order. */
  filter?(view: GameView, user: SessionUser, fullState: TableState): void;
  /** GM: trim heavy or useless data. */
  gmFilter?(view: GameView, user: SessionUser, fullState: TableState): void;
  routes?(app: App, helpers: RouteHelpers<Middleware>): void;
}

// =====================================================================================================================
// Transient socket events (server → client; never stored)
// =====================================================================================================================

/** Standard sfx ids (any module may emit them; synth presets add more). */
export type SfxId =
  | 'dice' | 'door-open' | 'door-close' | 'door-locked' | 'gunshot-pistol' | 'gunshot-rifle' | 'gunshot-auto' | 'explosion' | 'hit-melee'
  | 'glass-break' | 'alarm' | 'footsteps' | 'notify' | 'matrix-glitch' | 'spell-cast' | 'heal' | 'death' | 'cash' | 'level-up' | 'ping'
  | 'glitch' | 'crit-glitch' | 'edge'
  | (string & {});

export interface ServerEvents {
  /** Fresh view after every action (debounced 30 ms). */
  state: GameView;
  sfx: { id: SfxId; volume?: number };
  ping: { mapId: MapId; x: number; y: number; userId: UserId; name: string };
  /** Laser pointer stroke (20-maps `maps/laser`): sent in chunks while drawn (`done` on the last one), fades on the screens. */
  'maps/laser': { mapId: MapId; id: string; userId: UserId; name: string; color: string; points: Array<[number, number]>; done: boolean };
  'audio-stop': Record<string, never>;
  'shop:resolved': { orderId: string; status: OrderStatus; note: string };
  'chargen:resolved': { draftId: string; status: DraftStatus; note: string; actorId?: ActorId };
  'notes:comment': { pageId: string; title: string; author: string };
  /** Session rejected; reason 'demo-reset' after a demo table reset. */
  unauthorized: { reason?: string } | undefined;
  'assistant:step': { conversationId: string; phase: 'thinking' | 'message' | 'tools' };
  'assistant:delta': { conversationId: string; text: string };
  'assistant:done': { conversationId: string };
  /** Biomonitor alert for the wearer's players (35-gear): shown as a toast. */
  'gear/alert': { message: I18nMessage };
  /** A handout was revealed to the player. */
  'campaign/handout': { id: string; title: string };
  /** A news item was revealed to the player. */
  'campaign/news': { id: string; headline: string };
  /** The GM asked the table displays to look at a spot of the map. */
  'display/focus': DisplayFocus;
  /** Foundry import: audio copy progress (GM). */
  'foundry/audio': { total?: number; done?: number; bytes?: number; running: boolean; errors?: unknown[]; error?: string };
}

// =====================================================================================================================
// Healing and recovery — owner: 34-heal.ts, pure rules in shared/healing.ts
// =====================================================================================================================

/**
 * `actor.treatment`: the care given to the current wound set (SR5 pp. 205-209), written only by 34-heal. A new set starts when
 * damage is added after a treatment; the record is deleted when every track is back at 0.
 */
export interface Treatment {
  /** Wound set number: a new one starts when applyDamage adds boxes after a treatment. */
  set: number;
  /** training.daysElapsed when this set started (First Aid window, SR5 p. 205). */
  day: number;
  /** First Aid done on this set (SR5 p. 206: once per set). */
  firstAid?: boolean;
  /** Healed by a Heal spell (SR5 p. 206 box: First Aid refused afterwards). */
  magicHeal?: boolean;
  /** Medicine test (SR5 pp. 207-208): its hits add dice to the healing tests of this set. */
  medicine?: { dice: number; byName: string; byActorId?: ActorId; unattended?: boolean };
  /** Stabilized (SR5 p. 209): no more bleeding boxes. */
  stabilized?: boolean;
  /** Stabilization attempts so far (−2 per earlier attempt). */
  stabilizeTries?: number;
  /** Combat Turns since the last bleeding box (BOD × 20 per box, SR5 pp. 49, 209). */
  bleedTurns?: number;
  /** Rest days lost to recovery glitches (SR5 p. 207). */
  skipDays?: number;
  /** Savior Medkit nanites (CF p. 154): Combat Turns left of their 5 minutes (a stabilization test every minute). */
  saviorTurns?: number;
}

/** state.heal (34-heal). */
export interface HealState {
  settings: {
    /** NPCs recover when days pass, too (default: PCs only). */
    npcRecovery?: boolean;
  };
}

/** One natural recovery roll (34-heal, `entry.heal.rolls`). */
export interface RecoveryRoll {
  day: number;
  track: 'S' | 'P';
  pool: number;
  hits: number;
  glitch?: boolean;
  critGlitch?: boolean;
  /** Boxes added by a critical glitch (1D3). */
  damage?: number;
}

/** `entry.heal` of a recovery log entry. */
export interface HealLogInfo {
  event: 'recovery';
  actorId: ActorId;
  days: number;
  stun: number;
  physical: number;
  /** Boxes added by critical glitches. */
  damage?: number;
  /** Days lost to glitches (no roll). */
  skipped?: number;
  /** The rolls (at most 60 kept). */
  rolls: RecoveryRoll[];
}

// =====================================================================================================================
// Demolitions — owner: 36-demolitions.ts, pure rules in shared/demolitions.ts (Run & Gun p. 175-191)
// =====================================================================================================================

/** Complexity of a charge (Time Frame for Building Charges, Run & Gun p. 178). */
export type ChargeComplexity = 'simple' | 'average' | 'complex';
/** How a charge goes off (Run & Gun p. 183, 187, 190). The detonation itself is triggered by the owner or the GM. */
export type DetonatorKind = 'radio' | 'timer' | 'wire' | 'ignition' | 'pressure' | 'optical';
/** Barrier material row (Material Damage Value Threshold, Run & Gun p. 179). */
export type BarrierMaterialId = 'fragile' | 'cheap' | 'average' | 'heavy' | 'reinforced' | 'structural' | 'heavyStructural' | 'armored' | 'hardened';
/** Vehicle Damage Thresholds row (Run & Gun p. 179). */
export type VehicleClassId = 'bike' | 'car' | 'boat' | 'limousine' | 'truck';
export type ChargeStatus = 'building' | 'ready' | 'placed' | 'detonated';

/** What a placed charge is set against. */
export type ChargeTarget =
  /** On the ground / in a room: a blast around the point. */
  | { kind: 'ground' }
  /** On a barrier: breach / cut through `thickness` meters of `material` (Run & Gun p. 179, 191). */
  | { kind: 'barrier'; material: BarrierMaterialId; thickness: number }
  /**
   * In / on a vehicle of `actorId`: a car bomb (`bomb`, p. 186), an axle charge (`axle`, p. 189) or a passenger-compartment
   * bomb (`passengers`, p. 187: `victims` with their distance to the charge).
   */
  | {
    kind: 'vehicle'; actorId: ActorId; vehicleId: string; tokenId: string | null; mode: 'bomb' | 'axle' | 'passengers'; fuel: boolean;
    /** Armor a rigger took off the chassis (p. 186). */
    armorReduced: number;
    /** GM raise of the destruction threshold for heavier armor (p. 179). */
    thresholdBonus?: number;
    /** Axle diameter in meters (p. 189). */
    thickness?: number;
    victims?: Array<{ actorId: ActorId; meters: number }>;
  }
  /** On a building's structural points: the total DV against its threshold (p. 179-183). */
  | { kind: 'building'; structure: string; threshold: number; gasLeak?: boolean };

/** An explosive charge: one or several identical devices detonated at the same time (Run & Gun p. 178). */
export interface Charge {
  id: string;
  ts: Timestamp;
  /** Character who built it (their player and the GM manage it). */
  ownerId: ActorId;
  name: string;
  /** Explosive material name (catalog item or free text). */
  explosive: string;
  /** Base rating of the explosive (as bought / believed). */
  rating: number;
  /** Total kilograms. */
  kilos: number;
  /** Number of devices (≥ 1); each gets kilos ÷ devices. */
  devices: number;
  homemade: boolean;
  /** GM only: secret change of a homemade explosive's rating (± 0-15, Run & Gun p. 175, 177). Never in a player's view. */
  shift?: number;
  /** Shaping hits applied (each ± 1 rating, Run & Gun p. 177, 182). */
  shape?: number;
  /** The shaping Demolitions Test was made: directional blast. */
  shaped?: boolean;
  tamped: boolean;
  detonator: DetonatorKind;
  antiRemoval: number;
  complexity: ChargeComplexity;
  /** Building Extended Test (Run & Gun p. 178). */
  build: { hits: number; threshold: number; minutes: number; rolls: number[]; elapsed: number; forged?: boolean };
  /** Devices that will not go off (a glitch while building, Run & Gun p. 178). */
  duds: number;
  status: ChargeStatus;
  placed?: {
    mapId: MapId | null; x: number; y: number; target: ChargeTarget;
    /** Placement test hits (axle (3), structural points (6 / 4)), when rolled. */
    placeHits?: number;
    /** Axle placement glitch: the blast hits the gas tank, +20 DV (p. 189). */
    gasTank?: boolean;
    /** Structural point missed: that charge's DV is not doubled (p. 182). */
    misplaced?: boolean;
    /** Planted by a drone (−3 dice, p. 189). */
    drone?: boolean;
  };
  /** Outcome summary after detonation. */
  result?: { ts: Timestamp; dv: number; summary: I18nEntry; background?: number };
  /** The owner is a hidden NPC: GM only. */
  gmOnly?: boolean;
  notes?: string;
}

/** `state.demolitions`. */
export interface DemolitionsState {
  /** Newest first, max 60 (detonated ones dropped first). */
  charges: Charge[];
}
