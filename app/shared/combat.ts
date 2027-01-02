// Combat helpers shared by the server (attacks module) and the browser (roll / defense dialogs, map overlays). Pure: no Node / DOM.
// - weapon range bands and the range modifier (SR5 p. 185) from the distance between two tokens,
// - grenade / launcher scatter (SR5 p. 182: 2D6 direction on the scatter diagram, (N D6 − hits) meters) and blast falloff (p. 435),
// - the special combat actions (SR5 core + Run & Gun, from Chummer's data/actions.xml: dice, DV, AP, reach, initiative / Edge cost,
//   unlocked by the martial art technique / quality of the same name — `requireunlock`),
// - the defense options (Dodge / Parry / Block / Full Defense / R&G « Defender » qualities) and the situational defense modifiers (p. 189).
// Labels are English source keys (tk); the UI renders them with t(), the server stores them as i18n params.
import { attr } from './sr5.ts';
import { buildGrid, canStep } from './vision.ts';
import { passengerDefenseLines } from './interiors.ts';
import type { LimitKey } from './sr5.ts';
import type { ActorLike, AfflictionKind, AttackCover, AttrKey, Blast, BlastEffect, CombatState, DamageType, EffectUntil, GameMap, PhaseActionType, Point, SpentAction, Weapon } from './types.ts';

/** Weapon-shaped input: an actor weapon, an attack's weapon snapshot, a catalog profile mapped to the sheet fields. */
export type WeaponLike = Partial<Weapon>;
export type RangeClass =
  | 'taser' | 'holdout' | 'lightPistol' | 'heavyPistol' | 'machinePistol' | 'smg' | 'assaultRifle' | 'shotgunFlechette' | 'shotgun'
  | 'sniper' | 'lmg' | 'hmg' | 'assaultCannon' | 'grenadeLauncher' | 'missileLauncher' | 'bow' | 'lightCrossbow' | 'mediumCrossbow'
  | 'heavyCrossbow' | 'thrownKnife' | 'shuriken' | 'grenade' | 'grenadeAero'
  /** Critter power with range increments (Elemental Attack: Magic meters, SR5 p. 396): Weapon.natural.rangeStep. */
  | 'natural';
export type RangeBandId = 'short' | 'medium' | 'long' | 'extreme';
export interface RangeBandDef {
  id: RangeBandId;
  mod: number;
  label: string;
}
/** rangeFor(): the band of a distance. */
export interface RangeInfo extends RangeBandDef {
  meters: number;
  /** Past the extreme range (max = its upper bound). */
  beyond?: boolean;
  max?: number;
  /** Under the launcher's minimum range. */
  tooClose?: boolean;
  min?: number;
}
export interface WeaponRanges {
  cls: RangeClass;
  /** [short, medium, long, extreme] upper bounds in meters. */
  bands: number[];
  min: number;
}
export interface ScatterInput {
  from?: Point | null;
  to: Point;
  hits?: number;
  dice?: number;
  threshold?: number | null;
  metersPerCell?: number;
  rng?: () => number;
  width?: number;
  height?: number;
}
export interface ScatterResult {
  x: number;
  y: number;
  meters: number;
  /** Direction dice (2D6). */
  dir?: number[];
  /** Distance dice. */
  dist?: number[];
  scattered: boolean;
}
/** blastOf(): damage of an area weapon. */
export interface BlastInfo {
  dv: number | null;
  type: DamageType;
  ap: number;
  /** DV lost per meter. */
  falloff: number | null;
  /** Meters, full DV. */
  radius: number | null;
  damaging: boolean;
}
/** What blastDvAt / blastReach read: a BlastInfo or a stored Blast marker. */
export interface BlastLike {
  damaging?: boolean;
  dv?: number | null;
  radius?: number | null;
  falloff?: number | null;
}
export type ToxinEffect = 'disorientation' | 'nausea' | 'stun' | 'physical' | 'paralysis';
export interface ToxinDef {
  id: string;
  name: string;
  en: string;
  vector: Array<'contact' | 'inhalation' | 'injection'>;
  speed: number;
  penetration: number;
  power: number;
  effects: ToxinEffect[];
  page: number;
  /** Catalog item (data/catalog/gear.json « Toxins »): doses loaded into a syringe or a chem patch (35-gear), or into gas grenades. */
  catalogId?: string;
  /** Text shown with the result (English key): Gamma-Scopolamine's truth serum. */
  note?: string;
}
export interface ToxinOutcome {
  damage: number;
  damageType: DamageType | null;
  afflictions: AfflictionKind[];
  /** Paralysis: the Power left beat Reaction — no physical action for an hour (SR5 p. 409). */
  paralyzed?: boolean;
}
export interface AfflictionDef {
  name: string;
  en: string;
  /** Dice on every test but resistance tests. */
  dice?: number;
  /** Wound modifier multiplier. */
  woundFactor?: number;
  /** Combat Turns it lasts. */
  turns?: number;
  /** Hours it lasts (paralysis: rest of the fight in combat, an hour outside). */
  hours?: number;
  /** The dice count on action tests only (not defense / resistance tests). */
  actionOnly?: boolean;
  /** Ends after the actor's next action test (Dirty Trick). */
  nextAction?: boolean;
  /** What it does (UI key), shown on the sheet. */
  note?: string;
  /** Eyes, ears, arms: a second hit raises the instance's `count` to 2 (Run & Gun p. 113-114). */
  paired?: boolean;
  source?: string;
  page?: number;
}
/** The combat fields the expiry rules read. */
export type CombatLike = Partial<Pick<CombatState, 'active' | 'startedAt' | 'round'>>;
export type EnvColumn = 'visibility' | 'light' | 'wind' | 'range';
export type EnvLevels = Record<EnvColumn, number>;
export interface AttackSenses {
  lowLight: boolean;
  thermo: boolean;
  ultrasound: boolean;
  flare: boolean;
  smartlink: boolean;
}
export interface EnvironmentInput {
  map?: Partial<Pick<GameMap, 'weather' | 'metersPerCell' | 'lighting' | 'width'>> | null;
  from?: Point | null;
  to?: Point | null;
  /** Light level 0-3 when there is no map to read it from (a chase). */
  light?: number | null;
  meters?: number | null;
  rangeIndex?: number | null;
  litRatio?: ArrayLike<number> | null;
  blasts?: Array<Pick<Blast, 'x' | 'y'> & Partial<Pick<Blast, 'radius' | 'reach' | 'effect'>>> | null;
  senses?: Partial<AttackSenses>;
  /** Blind Fire (SR5 p. 178): the shooter can't see the target (no line of sight). The light column is at 3 (−6, the Total Darkness
   * modifier, not cumulative with it), whatever the shooter's vision. */
  blind?: boolean;
}
export interface EnvironmentResult {
  value: number;
  /** After compensation. */
  levels: EnvLevels;
  /** Before compensation. */
  raw: EnvLevels & { glare: number };
  /** Labels (UI keys) of what lowered a column. */
  notes: string[];
  parts: string[];
  rangeOnly: boolean;
  /** Blind Fire (no line of sight): the light column is at 3. */
  blind?: boolean;
}
export interface CombatActionDef {
  id: string;
  name: string;
  en: string;
  kind: 'melee' | 'ranged' | 'any' | 'test';
  type?: 'simple' | 'complex' | 'interrupt';
  unlock?: string[];
  /** Needs martial art training (any style), Run & Gun p. 124. */
  martialArt?: boolean;
  /** Unarmed Combat only (Push, Shove, Sacrifice Move, throws: Run & Gun p. 123-125). */
  unarmed?: boolean;
  /** Needs a Clinch or Subduing hold on the target (Throw Person, Sacrifice Throw). */
  needsHold?: boolean;
  /** Not while in a grapple or a clinch (Push). */
  noGrapple?: boolean;
  /** What the action does to positions after the defense (Run & Gun p. 123-125). */
  move?: 'push' | 'shove' | 'sacrifice-move' | 'throw' | 'sacrifice-throw';
  dice?: number;
  defense?: number;
  dv?: number;
  ap?: number;
  reach?: number;
  ini?: number;
  edge?: number;
  fire?: string;
  rounds?: number;
  noDamage?: boolean;
  once?: boolean;
  attr?: AttrKey;
  skillId?: string;
  weaponSkill?: boolean;
  limit?: LimitKey;
  threshold?: number;
  note: string;
  source: string;
  page: number;
}
export interface DefenseOptionDef {
  id: string;
  name: string;
  en: string;
  ini: number;
  /** Skill id, or 'weapon' (the best ready melee weapon's skill). */
  skill?: string;
  attr?: AttrKey;
  melee?: boolean;
  turn?: boolean;
  unlock?: string[];
  /** Catalog ids (qualities) that unlock it too, whatever the item is called. */
  unlockIds?: string[];
  source: string;
  page: number;
}
export interface DefenseSituationDef {
  id: string;
  name: string;
  value: number;
  ranged?: boolean;
}
/** The attack fields defenseLines() reads (an Attack, or the preview of one). */
export interface DefenseAttack {
  kind?: string;
  defenseMod?: number;
  defenseLabel?: string;
  actionDefense?: number;
  actionName?: string;
  reach?: number;
  /** A Feint of the attacker used up by this attack (Run & Gun p. 111-112): the defender's dice penalty. */
  feint?: number;
  /** Aboard a vehicle, shot at from outside (SR5 p. 205): the passenger lines replace the cover / vehicle situations. */
  passenger?: { moving: boolean; manual?: boolean } | null;
}
export interface DefenseLineOptions {
  options?: string[];
  situations?: string[];
  prior?: number;
  turnBoosts?: string[];
  /** Dodge / Parry / Block already paid from the tracker (AttackTurnRecord.prepaid). */
  prepaid?: number;
  /** The defender is pinned (Called Shot: Pin, Run & Gun p. 112): −2 on every defense test. */
  pinned?: boolean;
}
export interface DefenseLine {
  label: string;
  value: number;
  key: string;
}
/** The state slices pruneExpired() reads and trims (a TableState fits). */
export interface PrunableState {
  attacks?: { blasts?: Array<{ until?: EffectUntil | null; ts?: number }> } | null;
  combat?: CombatLike | null;
  actors?: Record<string, { afflictions?: Array<{ until: EffectUntil } | null> | null } | null>;
}

const tk = (s: string): string => s;
const num = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
/** Lower-case, no accents, single spaces. */
export const norm = (s: unknown): string =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9']+/g, ' ')
    .trim();
const textOf = (w: WeaponLike | null | undefined) => norm([w?.name, w?.nameEn, w?.nameFr, w?.category, w?.categoryEn, w?.categoryFr].filter(Boolean).join(' '));

// ---------------------------------------------------------------------------
// Ranges (SR5 p. 185)
// ---------------------------------------------------------------------------
export const RANGE_BANDS: RangeBandDef[] = [
  { id: 'short', mod: 0, label: tk('short range') },
  { id: 'medium', mod: -1, label: tk('medium range') },
  { id: 'long', mod: -3, label: tk('long range') },
  { id: 'extreme', mod: -6, label: tk('extreme range') },
];
/** Upper bound (meters) of each band; a function of STR for bows / thrown weapons. `min` = launcher minimum range. */
const RANGE_TABLE: Record<Exclude<RangeClass, 'natural'>, number[] | { bands: number[]; min: number } | ((s: number) => number[])> = {
  taser: [5, 10, 15, 20],
  holdout: [5, 15, 30, 50],
  lightPistol: [5, 15, 30, 50],
  heavyPistol: [5, 20, 40, 60],
  machinePistol: [5, 15, 30, 50],
  smg: [10, 40, 80, 150],
  assaultRifle: [25, 150, 350, 550],
  shotgunFlechette: [15, 30, 45, 60],
  shotgun: [10, 40, 80, 150],
  sniper: [50, 350, 800, 1500],
  lmg: [25, 200, 400, 800],
  hmg: [40, 250, 750, 1200],
  assaultCannon: [50, 300, 750, 1500],
  grenadeLauncher: { bands: [50, 100, 150, 500], min: 5 },
  missileLauncher: { bands: [70, 150, 450, 1500], min: 20 },
  bow: (s) => [s, s * 10, s * 30, s * 60],
  lightCrossbow: [6, 24, 60, 120],
  mediumCrossbow: [9, 36, 90, 150],
  heavyCrossbow: [15, 45, 120, 180],
  thrownKnife: (s) => [s, s * 2, s * 3, s * 5],
  shuriken: (s) => [s, s * 2, s * 5, s * 7],
  grenade: (s) => [s * 2, s * 4, s * 6, s * 10],
  grenadeAero: (s) => [s * 2, s * 4, s * 8, s * 15],
};

/** Range class of a weapon (key of RANGE_TABLE) or null (melee, unknown). French and English names / categories. */
export function rangeClass(w: WeaponLike | null | undefined): RangeClass | null {
  if (!w || w.kind === 'melee') return null;
  if (Number(w.natural?.rangeStep) > 0) return 'natural';
  const s = textOf(w);
  const thrownGrenade = (!w.skill || w.skill === 'throwing_weapons') && /grenade|explosi/.test(s);
  if (thrownGrenade) return /aerodynami/.test(s) ? 'grenadeAero' : 'grenade';
  if (/grenade launcher|lance grenades?|minigrenade/.test(s)) return 'grenadeLauncher';
  if (/missile|rocket|roquette/.test(s)) return 'missileLauncher';
  if (/taser|impulsion electrique|shocker/.test(s)) return 'taser';
  if (/hold ?outs?|pistolets? de poche/.test(s)) return 'holdout';
  if (/machine pistols?|pistolets? mitrailleurs?/.test(s)) return 'machinePistol';
  if (/light pistols?|pistolets? legers?/.test(s)) return 'lightPistol';
  if (/heavy pistols?|pistolets? lourds?/.test(s)) return 'heavyPistol';
  if (/submachine|\bsmgs?\b|mitraillettes?/.test(s)) return 'smg';
  if (/assault rifles?|fusils? d'assaut/.test(s)) return 'assaultRifle';
  if (/assault cannons?|canons? d'assaut/.test(s)) return 'assaultCannon';
  if (/light machine ?guns?|mitrailleuses? legeres?/.test(s)) return 'lmg';
  if (/(medium|heavy) machine ?guns?|mitrailleuses? (moyennes?|lourdes?)/.test(s)) return 'hmg';
  if (/sniper|precision/.test(s)) return 'sniper';
  if (/shotguns?|fusils? a pompe/.test(s)) return /flechette/.test(norm(w.ammoKind?.name || '')) ? 'shotgunFlechette' : 'shotgun';
  if (/crossbows?|arbaletes?/.test(s)) return /heavy|lourde/.test(s) ? 'heavyCrossbow' : /medium|moyenne/.test(s) ? 'mediumCrossbow' : 'lightCrossbow';
  if (/\bbows?\b|\barcs?\b/.test(s) || w.skill === 'archery') return 'bow';
  if (/shuriken/.test(s)) return 'shuriken';
  if (w.skill === 'throwing_weapons') return 'thrownKnife';
  if (w.skill === 'pistols') return 'heavyPistol';
  if (w.skill === 'automatics') return 'smg';
  return null;
}

/** [short, medium, long, extreme] upper bounds in meters (+ min) for this weapon and actor, or null. */
export function weaponRanges(w: WeaponLike | null | undefined, actor?: ActorLike | null): WeaponRanges | null {
  const cls = rangeClass(w);
  if (!cls) return null;
  // Range increments of N meters (SR5 p. 396): short up to N, medium 2N, long 3N, extreme 4N.
  if (cls === 'natural') {
    const n = Number(w?.natural?.rangeStep) || 1;
    return { cls, bands: [n, n * 2, n * 3, n * 4], min: 0 };
  }
  const e = RANGE_TABLE[cls];
  const str = Math.max(1, actor && actor.attributes ? attr(actor, 'STR') : 3);
  if (typeof e === 'function') return { cls, bands: e(str), min: 0 };
  if (Array.isArray(e)) return { cls, bands: e, min: 0 };
  return { cls, bands: e.bands, min: e.min };
}

/** Range band of a distance: { band, mod, label, meters, beyond?, tooClose? } — null for melee / unknown weapons. */
export function rangeFor(w: WeaponLike | null | undefined, actor: ActorLike | null | undefined, meters: number | null | undefined): RangeInfo | null {
  const r = weaponRanges(w, actor);
  if (!r || meters == null || !Number.isFinite(meters)) return null;
  const m = Math.max(0, Math.round(meters));
  const i = r.bands.findIndex((b) => m <= b);
  if (i < 0) return { ...RANGE_BANDS[3], meters: m, beyond: true, max: r.bands[3] };
  return { ...RANGE_BANDS[i], meters: m, ...(r.min && m < r.min ? { tooClose: true, min: r.min } : {}) };
}

/** One line of rangeReport(): a ready ranged weapon and its band at a distance. */
export interface RangeReportLine {
  weaponId: string;
  /** Stored name (the client shows its label in the UI language by weaponId). */
  name: string;
  /** null only when the distance is unknown. */
  band: RangeBandId | null;
  /** Dice pool modifier of the band (SR5 p. 185). */
  mod: number;
  /** Band label (dictionary key): « medium range »… */
  label: string;
  /** Past the extreme range (max = its upper bound): out of range. */
  beyond?: boolean;
  /** Under the launcher's minimum range (SR5 p. 182). */
  tooClose?: boolean;
  min?: number;
  max?: number;
}

/**
 * Range bands of an actor's ready ranged weapons at a distance in meters (the map ruler). Ready = `equipped !== false` (the rule of
 * isReady in the sheet's combat tab, repeated here: a shared file can't import it); melee, unknown range classes and vehicle-mounted
 * weapons are skipped. At
 * most `limit` lines, the longest-range weapon first (extreme bound, then long…).
 */
export function rangeReport(weapons: WeaponLike[] | null | undefined, actor: ActorLike | null | undefined, meters: number, limit = 4): RangeReportLine[] {
  const rows: Array<{ line: RangeReportLine; bands: number[] }> = [];
  for (const w of weapons || []) {
    // Vehicle-mounted weapons fire from the vehicle (its own token), not from the character.
    if (!w || w.equipped === false || w.vehicleId || !rangeClass(w)) continue;
    const r = weaponRanges(w, actor);
    const info = rangeFor(w, actor, meters);
    if (!r || !info) continue;
    const line: RangeReportLine = { weaponId: String(w.id || ''), name: String(w.name || ''), band: info.id, mod: info.mod, label: info.label };
    if (info.beyond) Object.assign(line, { beyond: true, max: info.max });
    if (info.tooClose) Object.assign(line, { tooClose: true, min: info.min });
    rows.push({ line, bands: r.bands });
  }
  rows.sort((a, b) => {
    for (let i = 3; i >= 0; i--) if (b.bands[i] !== a.bands[i]) return b.bands[i] - a.bands[i];
    return 0;
  });
  return rows.slice(0, Math.max(0, limit)).map((x) => x.line);
}

/** Meters between two cells (token top-left cells; centre to centre), map scale = metersPerCell. */
export function cellDistance(a: Partial<Point>, b: Partial<Point>, metersPerCell?: unknown): number;
export function cellDistance(a: Partial<Point> | null | undefined, b: Partial<Point> | null | undefined, metersPerCell?: unknown): number | null;
export function cellDistance(a: Partial<Point> | null | undefined, b: Partial<Point> | null | undefined, metersPerCell: unknown = 1): number | null {
  if (!a || !b) return null;
  const dx = num(a.x) - num(b.x);
  const dy = num(a.y) - num(b.y);
  return Math.round(Math.hypot(dx, dy) * (num(metersPerCell, 1) || 1) * 10) / 10;
}

/**
 * Within touch reach (Touch spells, gear used on someone): Chebyshev distance in cells ≤ max(1, sizes) — big tokens reach further.
 * Tokens: integer cells and a size (cells per side, 1-4).
 */
export function isAdjacent(a: { x: number; y: number; size?: number } | null | undefined, b: { x: number; y: number; size?: number } | null | undefined): boolean {
  if (!a || !b) return false;
  return Math.max(Math.abs(num(a.x) - num(b.x)), Math.abs(num(a.y) - num(b.y))) <= Math.max(1, num(a.size, 1) || 1, num(b.size, 1) || 1);
}

// ---------------------------------------------------------------------------
// Grenades, launchers: scatter and blast (SR5 p. 182 and 435)
// ---------------------------------------------------------------------------
/** Area-effect weapon: thrown grenade, grenade launcher (or its minigrenade profile), rocket / missile launcher. */
export function isAreaWeapon(w: WeaponLike | null | undefined): boolean {
  const c = rangeClass(w);
  return c === 'grenade' || c === 'grenadeAero' || c === 'grenadeLauncher' || c === 'missileLauncher';
}

/** Scatter dice (SR5 Scatter Table): standard grenade 1D6, aerodynamic 2D6, grenade launcher 3D6, missile 4D6, rocket 5D6. */
export function scatterDice(w: WeaponLike | null | undefined): number {
  const c = rangeClass(w);
  if (c === 'grenade') return 1;
  if (c === 'grenadeAero') return 2;
  if (c === 'grenadeLauncher') return 3;
  if (c === 'missileLauncher') return /rocket|roquette/.test(textOf(w)) ? 5 : 4;
  return 0;
}

/** Scatter diagram (2D6): 7 = straight on past the target, 2 / 12 = back toward the attacker; angle in degrees from the launch direction. */
export const SCATTER_ANGLE: Record<number, number> = { 2: -150, 3: -120, 4: -90, 5: -60, 6: -30, 7: 0, 8: 30, 9: 60, 10: 90, 11: 120, 12: 150 };

/**
 * Landing point of a grenade / projectile. from, to = cells; hits = attack hits; dice = scatter dice; rng() in [0, 1).
 * Thrown grenades: 3 hits (threshold) = no scatter. Returns { x, y, meters, dir: [d1, d2], dist: [dice…], scattered }.
 */
export function rollScatter({ from, to, hits = 0, dice = 1, threshold = null, metersPerCell = 1, rng = Math.random, width = Infinity, height = Infinity }: ScatterInput): ScatterResult {
  const d6 = () => 1 + Math.floor(rng() * 6);
  if (threshold && hits >= threshold) return { x: to.x, y: to.y, meters: 0, scattered: false };
  const dir = [d6(), d6()];
  const dist = Array.from({ length: Math.max(1, dice) }, d6);
  const meters = Math.max(0, dist.reduce((s, v) => s + v, 0) - Math.max(0, hits));
  if (!meters) return { x: to.x, y: to.y, meters: 0, dir, dist, scattered: false };
  const base = from && (from.x !== to.x || from.y !== to.y) ? Math.atan2(to.y - from.y, to.x - from.x) : -Math.PI / 2;
  const ang = base + ((SCATTER_ANGLE[dir[0] + dir[1]] || 0) * Math.PI) / 180;
  const cells = meters / (num(metersPerCell, 1) || 1);
  const clampTo = (v: number, max: number) => Math.max(0, Math.min(max - 1, v));
  const x = clampTo(Math.round((to.x + Math.cos(ang) * cells) * 10) / 10, width);
  const y = clampTo(Math.round((to.y + Math.sin(ang) * cells) * 10) / 10, height);
  return { x, y, meters, dir, dist, scattered: true };
}

/**
 * Blast of an area weapon: { dv, type, ap, falloff (DV lost per meter) | radius (meters, full DV), damaging }.
 * Reads « 9P (-3/m) », « (3m Radius) », « 10m Radius » in the damage text, else the SR5 table by name (p. 435).
 */
export function blastOf(w: WeaponLike | null | undefined, actor?: ActorLike | null): BlastInfo | null {
  if (!w) return null;
  const raw = String(w.damage ?? '');
  const s = textOf(w);
  const dvM = raw.replace(/\(.*?\)/g, '').match(/(\d+)\s*([PS])/i);
  let dv: number | null = dvM ? Number(dvM[1]) : null;
  let type = (dvM ? dvM[2].toUpperCase() : 'P') as DamageType;
  const ap = num(String(w.ap ?? '0').replace(/[^-+\d]/g, ''), 0);
  let falloff: number | null = null;
  let radius: number | null = null;
  const fm = raw.match(/-\s*(\d+)\s*\/\s*m/i);
  if (fm) falloff = Number(fm[1]);
  const rm = raw.match(/(\d+)\s*m\s*(radius|rayon)/i);
  if (rm) radius = Number(rm[1]);
  if (falloff === null && radius === null) {
    if (/flash ?bang|aveuglante|incapacitante/.test(s)) radius = 10;
    else if (/\bgas\b|\bgaz\b|smoke|fumee|fumigene|thermal/.test(s)) radius = 10;
    else if (/anti ?vehicle|antivehicule/.test(s)) falloff = 4;
    else if (/high explosive|explosifs?\b|\bhe\b|explosive/.test(s)) falloff = 2;
    else if (/frag/.test(s)) falloff = 1;
    else if (dv !== null) falloff = 1;
  }
  if (/flash ?bang/.test(s) && dv === null) {
    dv = 10;
    type = 'S';
  }
  return { dv, type, ap, falloff, radius, damaging: dv !== null && dv > 0 };
}

/** Damage Value of a blast at a distance in meters (0 = out of the blast). */
export function blastDvAt(blast: BlastLike | null | undefined, meters: number): number {
  if (!blast?.damaging) return 0;
  // damaging => dv is a number
  if (blast.radius !== null && blast.radius !== undefined) return meters <= blast.radius ? (blast.dv as number) : 0;
  return Math.max(0, Math.floor((blast.dv as number) - (blast.falloff || 0) * Math.max(0, Math.round(meters))));
}

/** Radius (meters) a blast reaches: its radius, or where the falloff brings the DV to 0. */
export function blastReach(blast: BlastLike | null | undefined): number {
  if (!blast) return 0;
  if (blast.radius !== null && blast.radius !== undefined) return blast.radius;
  if (!blast.damaging || !blast.falloff) return 0;
  return Math.max(0, Math.ceil((blast.dv as number) / blast.falloff) - 1);
}

// ---------------------------------------------------------------------------
// Area effects of grenades: what the blast leaves on the map (SR5 p. 435) and the toxins of gas grenades (p. 409-410)
// ---------------------------------------------------------------------------
/**
 * Kind of area effect of a grenade / launcher round: 'explosion' (frag, HE, flash-bang: damage once), 'smoke' / 'thermalSmoke'
 * (a cloud: heavy visibility modifier through it; thermographic vision sees through plain smoke only), 'gas' (a cloud: the
 * toxin chosen at the throw, a resistance test for each token caught), 'flashpak' (blinding glare in its radius).
 */
export function areaEffectOf(w: WeaponLike | null | undefined): BlastEffect {
  const s = textOf(w);
  if (/flash ?pak/.test(s)) return 'flashpak';
  if (/thermal smoke|fumigene infrarouge|fumee thermique|thermal/.test(s)) return 'thermalSmoke';
  if (/smoke|fumigene|fumee/.test(s)) return 'smoke';
  if (/\bgas\b|\bgaz\b|chemical|chimique|lacrymo|neuro ?stun|pepper punch|nausea|seven ?7|\bcs\b/.test(s)) return 'gas';
  return 'explosion';
}
/** Cloud-like effects stay on the map until the end of the fight (explosions: until the end of the Combat Turn). */
export const LASTING_EFFECTS: BlastEffect[] = ['smoke', 'thermalSmoke', 'gas', 'flashpak'];

/**
 * Toxins a gas grenade can hold (SR5 p. 409-410): vector, speed, penetration, power, effects
 * ('disorientation' | 'nausea' | 'stun' | 'physical'). Speed is not delayed here: the resistance test is rolled at once.
 */
export const TOXINS: ToxinDef[] = [
  { id: 'cs', name: tk('CS/Tear Gas'), en: 'CS/Tear Gas', vector: ['contact', 'inhalation'], speed: 1, penetration: 0, power: 8, effects: ['disorientation', 'nausea', 'stun'], page: 409, catalogId: '1445f60b-49e1-45c9-98e4-054a79ca80f8' },
  { id: 'pepper', name: tk('Pepper Punch'), en: 'Pepper Punch', vector: ['contact', 'inhalation'], speed: 1, penetration: 0, power: 11, effects: ['nausea', 'stun'], page: 410, catalogId: 'a79225da-7507-4b40-8cc1-867213a3c7d8' },
  { id: 'nausea', name: tk('Nausea Gas'), en: 'Nausea Gas', vector: ['inhalation'], speed: 3, penetration: 0, power: 9, effects: ['disorientation', 'nausea'], page: 410, catalogId: 'ee90d254-cb65-4a03-92e5-abe7037ff5e3' },
  { id: 'neurostun8', name: tk('Neuro-Stun VIII'), en: 'Neuro-Stun VIII', vector: ['contact', 'inhalation'], speed: 1, penetration: 0, power: 15, effects: ['disorientation', 'stun'], page: 410, catalogId: '24e87c73-22be-480d-bb79-978277672a1d' },
  { id: 'neurostun9', name: tk('Neuro-Stun IX'), en: 'Neuro-Stun IX', vector: ['contact', 'inhalation'], speed: 1, penetration: 0, power: 15, effects: ['disorientation', 'stun'], page: 410, catalogId: 'f81d9a2e-5c2d-49ad-93b4-1a7a71439bf3' },
  { id: 'neurostun10', name: tk('Neuro-Stun X'), en: 'Neuro-Stun X', vector: ['contact', 'inhalation'], speed: 1, penetration: -2, power: 15, effects: ['disorientation', 'stun'], page: 410, catalogId: '4ad3f9ea-4ee0-45f8-a57b-ed40c660d0b0' },
  { id: 'seven7', name: tk('Seven-7'), en: 'Seven-7', vector: ['contact', 'inhalation'], speed: 1, penetration: -2, power: 12, effects: ['disorientation', 'nausea', 'physical'], page: 410, catalogId: '189c3bb8-357b-412a-afc4-ce931ea8871d' },
  // Injection toxins (syringe, chem patch, dart: 35-gear), speed Immediate.
  { id: 'narcoject', name: tk('Narcoject'), en: 'Narcoject', vector: ['injection'], speed: 0, penetration: 0, power: 15, effects: ['stun'], page: 410, catalogId: '875bf273-1a0d-4a42-80ab-6547d7a1235a' },
  {
    id: 'gammaScopolamine', name: tk('Gamma-Scopolamine'), en: 'Gamma-Scopolamine', vector: ['injection'], speed: 0, penetration: 0, power: 12, effects: ['paralysis'], page: 410,
    catalogId: 'e90016cf-cf44-4cd2-9343-c0f2a58e1aa2', note: tk('Truth serum for another hour once the paralysis wears off: Willpower −3 (minimum 1), GM’s call (SR5 p. 410).'),
  },
];
/** The toxin of a catalog item (syringe / chem patch dose), or null. */
export const toxinByCatalogId = (catalogId: string | null | undefined): ToxinDef | null => (catalogId ? TOXINS.find((x) => x.catalogId === catalogId) || null : null);
export const TOXIN_BY_ID: Record<string, ToxinDef> = Object.fromEntries(TOXINS.map((x) => [x.id, x]));

/** Toxin named by a gas grenade (« Grenade: Gas (Neuro-Stun VIII) »), else null (the thrower picks; CS by default). */
export function toxinFromText(w: WeaponLike | null | undefined): string | null {
  const s = textOf(w) + ' ' + norm(w?.notes || '') + ' ' + norm(w?.choice || '');
  if (/neuro ?stun (x|10)\b/.test(s)) return 'neurostun10';
  if (/neuro ?stun (ix|9)\b/.test(s)) return 'neurostun9';
  if (/neuro ?stun/.test(s)) return 'neurostun8';
  if (/seven ?7/.test(s)) return 'seven7';
  if (/pepper|poivre/.test(s)) return 'pepper';
  if (/nausea|vomitif/.test(s)) return 'nausea';
  if (/\bcs\b|tear|lacrymo/.test(s)) return 'cs';
  return null;
}

/**
 * Toxin a gas grenade holds (SR5 p. 435: the chemical is bought separately and loaded): the gas loaded in it (weapon.toxinId),
 * else the one its name / notes name, else null (a thrown gas grenade then holds CS).
 */
export function heldToxin(w: WeaponLike | null | undefined): string | null {
  const id = w?.toxinId;
  if (id && TOXIN_BY_ID[id] && !TOXIN_BY_ID[id].vector.includes('injection')) return id;
  return toxinFromText(w);
}

/** Gas a gear item holds doses of (its Toxins catalog entry, else its name), else null. Injection toxins never fill a grenade. */
export function toxinOfGear(g: { catalogId?: string | null; name?: string; nameEn?: string; nameFr?: string; category?: string } | null | undefined): string | null {
  if (!g) return null;
  const gasOnly = (x: ToxinDef | null | undefined) => (x && !x.vector.includes('injection') ? x.id : null);
  const byId = gasOnly(toxinByCatalogId(String(g.catalogId || '').toLowerCase()));
  if (byId) return byId;
  const names = [g.name, g.nameEn, g.nameFr].filter(Boolean).map((n) => norm(n as string));
  const byName = gasOnly(TOXINS.find((x) => names.includes(norm(x.en))));
  if (byName) return byName;
  // « Gaz lacrymogène », « Neuro-Stun VIII (dose) »…: only items filed as toxins / chemicals (never a gas grenade).
  if (!/toxin|chemical|chimique/.test(norm(g.category || ''))) return null;
  return toxinFromText({ name: g.name, nameEn: g.nameEn, nameFr: g.nameFr });
}

/**
 * Toxin effects once resisted (SR5 p. 408-409). left = Power − resistance hits (nothing when ≤ 0).
 * disorientation: −2 dice for 10 minutes; nausea: wound modifiers doubled for 10 minutes, and incapacitated for 3 Combat Turns
 * when left > Willpower; stun / physical: left boxes of that damage (no armor).
 */
export function toxinOutcome(toxin: ToxinDef | null | undefined, left: number, wil: unknown, rea?: unknown): ToxinOutcome {
  const out: ToxinOutcome = { damage: 0, damageType: null, afflictions: [] };
  if (!toxin || left <= 0) return out;
  if (toxin.effects.includes('stun')) { out.damage = left; out.damageType = 'S'; }
  if (toxin.effects.includes('physical')) { out.damage = left; out.damageType = 'P'; }
  if (toxin.effects.includes('disorientation')) out.afflictions.push('disoriented');
  if (toxin.effects.includes('nausea')) {
    out.afflictions.push('nauseous');
    if (left > (Number(wil) || 0)) out.afflictions.push('incapacitated');
  }
  // Paralysis (SR5 p. 409): −2 dice for an hour; Power left > Reaction = no physical action at all for that hour.
  if (toxin.effects.includes('paralysis')) {
    out.afflictions.push('paralyzed');
    if (left > (Number(rea) || 0)) out.paralyzed = true;
  }
  return out;
}

/**
 * Afflictions a character can carry (actor.afflictions: [{ id, kind, source, ts, until }]), with their modifiers:
 * dice = on every skill / attribute test but resistance tests, woundFactor = wound modifier multiplier.
 * until: { round: 'startedAt:round' } (Combat Turns) | { combat: startedAt } (rest of the fight) | { ts } (out of combat).
 */
export const AFFLICTIONS: Record<AfflictionKind, AfflictionDef> = {
  disoriented: { name: tk('Disoriented'), en: 'Disoriented', dice: -2 },
  nauseous: { name: tk('Nauseous'), en: 'Nauseous', woundFactor: 2 },
  incapacitated: { name: tk('Incapacitated (nausea)'), en: 'Incapacitated (nausea)', turns: 3 },
  paralyzed: { name: tk('Paralyzed'), en: 'Paralyzed', dice: -2, hours: 1 },
  // Dirty Trick (SR5 p. 195): −4 on the target's next action; dropped after its next action test, else at the end of the next Combat Turn.
  dirtyTrick: { name: tk('Dirty Trick'), en: 'Dirty Trick', dice: -4, turns: 2, actionOnly: true, nextAction: true },
  // Specific Target effects (Run & Gun p. 112-115): durations come from the hit (the attack's DV in Combat Turns, mostly).
  slowed: { name: tk('Slowed'), en: 'Slowed', note: tk('Walk and Run rates halved, no Sprint.'), source: 'RG', page: 112 },
  winded: { name: tk('Winded'), en: 'Winded', note: tk('No Complex Action.'), source: 'RG', page: 112 },
  deafened: { name: tk('Deafened'), en: 'Deafened', paired: true, note: tk('One ear: −2 on hearing tests; both ears: −4 on all actions, no hearing Perception.'), source: 'RG', page: 113 },
  blinded: { name: tk('Blinded'), en: 'Blinded', paired: true, note: tk('One eye: −4 on actions that need sight; both eyes: −8 on all actions, no visual Perception.'), source: 'RG', page: 113 },
  brokenGrip: { name: tk('Broken Grip'), en: 'Broken Grip', paired: true, note: tk('Cannot hold anything in that hand; −1 per injured arm on Subduing and Clinch.'), source: 'RG', page: 113 },
  weakSide: { name: tk('Weak Side'), en: 'Weak Side', note: tk('Penalty on melee defense tests.'), source: 'RG', page: 113 },
  vomiting: { name: tk('Vomiting'), en: 'Vomiting', dice: -4, actionOnly: true, note: tk('−4 on all actions.'), source: 'RG', page: 113 },
  buckled: { name: tk('Buckled'), en: 'Buckled', note: tk('Down on the ground: cannot stand up.'), source: 'RG', page: 113 },
  slowDeath: { name: tk('Slow Death'), en: 'Slow Death', note: tk('Internal bleeding: 2S unresisted every minute until Medicine or First Aid + Logic [Mental] (16, 1 minute), or a Heal spell.'), source: 'RG', page: 113 },
  bleedout: { name: tk('Bleedout'), en: 'Bleedout', note: tk('1P unresisted for every action but First Aid, until First Aid + Logic [Mental] (4) or a Heal spell.'), source: 'RG', page: 114 },
  mute: { name: tk('Unable to Speak'), en: 'Unable to Speak', note: tk('Speech comes out as gibberish.'), source: 'RG', page: 114 },
  oneArm: { name: tk('One-Armed Bandit'), en: 'One-Armed Bandit', note: tk('The arm is useless; −6 dice until it is healed (GM’s call on which actions).'), source: 'RG', page: 114 },
  // Disarm that did not beat the Physical limit (Run & Gun p. 111): −net hits on the next attack with that weapon.
  looseGrip: { name: tk('Shaken grip'), en: 'Shaken grip', turns: 2, nextAction: true, note: tk('Dice penalty on the next attack with that weapon.'), source: 'RG', page: 111 },
  // Entanglement (Run & Gun p. 111): Agility lowered by the net hits until free.
  entangled: { name: tk('Entangled'), en: 'Entangled', note: tk('Agility lowered until free (Escape Artist + Agility).'), source: 'RG', page: 111 },
  // Ricochet Shot failed Composure (Run & Gun p. 117): −1 for being shaken (the book gives no duration: to the end of the Combat Turn).
  shaken: { name: tk('Shaken'), en: 'Shaken', dice: -1, actionOnly: true, turns: 1, note: tk('−1 on actions.'), source: 'RG', page: 117 },
};

/** A dice modifier an affliction gives (shared/modifiers.ts reads them). */
export interface AfflictionDice {
  type: 'allTests' | 'actionTests' | 'skill' | 'skillAttribute' | 'weaponPool';
  target?: string;
  value: number;
  condition?: string;
}
/** The dice modifiers of one affliction (its kind, with the instance's count / value / weapon). */
export function afflictionDice(a: { kind: string; value?: number; count?: number; weaponId?: string } | null | undefined): AfflictionDice[] {
  const def = a ? (AFFLICTIONS as Record<string, AfflictionDef | undefined>)[a.kind] : undefined;
  if (!a || !def) return [];
  const v = num(a.value);
  switch (a.kind) {
    // One ear: −2 on hearing tests (the « Auditory Perception » switch); both: −4 on every action (Run & Gun p. 113).
    case 'deafened':
      return num(a.count) >= 2 ? [{ type: 'actionTests', value: -4 }] : [{ type: 'skill', target: 'perception', value: -2, condition: 'skills-active-perception-hearing' }];
    // One eye: −4 on actions that need sight (most of them); both: −8 on every action (Run & Gun p. 113).
    case 'blinded':
      return [{ type: 'actionTests', value: num(a.count) >= 2 ? -8 : -4 }];
    case 'entangled':
      return v ? [{ type: 'skillAttribute', target: 'AGI', value: v }] : [];
    case 'looseGrip':
      return v && a.weaponId ? [{ type: 'weaponPool', target: a.weaponId, value: v }] : [];
    // Dirty Trick, or an ammo shot's enhanced one (Run & Gun p. 116-117: −5, −6).
    case 'dirtyTrick':
      return [{ type: 'actionTests', value: v || def.dice || -4 }];
  }
  return def.dice ? [{ type: def.actionOnly ? 'actionTests' : 'allTests', value: def.dice }] : [];
}

/**
 * A lasting effect hit again (Run & Gun p. 112: « durations can be extended with multiple hits »): the new duration runs from
 * the end of the old one. Rest of the fight wins; out of combat, the times add up.
 */
export function extendUntil(old: EffectUntil | null | undefined, fresh: EffectUntil, combat: CombatLike | null | undefined, now: number): EffectUntil {
  if (!old) return fresh;
  const o = old as { round?: string; combat?: number; ts?: number };
  const f = fresh as { round?: string; combat?: number; ts?: number };
  if (o.combat !== undefined || f.combat !== undefined) return o.combat !== undefined ? old : fresh;
  if (o.round && f.round) {
    const [os, or] = o.round.split(':').map(Number);
    const [fs, fr] = f.round.split(':').map(Number);
    if (os !== fs) return fresh;
    const cur = combat?.round || 1;
    const turns = fr - cur + 1;
    return { round: `${fs}:${Math.max(or, cur - 1) + turns}` };
  }
  if (o.ts !== undefined && f.ts !== undefined) return { ts: Math.max(o.ts, now) + Math.max(0, f.ts - now) };
  return fresh;
}

/**
 * Add an affliction to a list (actor.afflictions) without doubling it (Run & Gun p. 112: the same effect does not stack): an
 * effect already there is extended, a paired one (eyes, ears, arms) counts its second side, the worse dice stay. Returns the entry.
 */
export function addAffliction<A extends { kind: string; until: EffectUntil; count?: number; value?: number; weaponId?: string; ts: number }>(
  list: A[], entry: A, combat: CombatLike | null | undefined, now: number,
): A {
  const def = (AFFLICTIONS as Record<string, AfflictionDef | undefined>)[entry.kind];
  const old = list.find((a) => a.kind === entry.kind && (a.weaponId || '') === (entry.weaponId || '') && stillActive(a.until, combat, now));
  if (!old) {
    list.push(def?.paired ? { ...entry, count: entry.count || 1 } : entry);
    return list[list.length - 1];
  }
  old.until = extendUntil(old.until, entry.until, combat, now);
  if (def?.paired) old.count = Math.min(2, (old.count || 1) + (entry.count || 1));
  if (entry.value !== undefined) old.value = Math.min(num(old.value), num(entry.value));
  old.ts = entry.ts;
  return old;
}
const LONG_MS = 10 * 60 * 1000; // 10 minutes (outside combat)
const TURN_MS = 60 * 1000; // a few Combat Turns outside combat

/** Expiry of an affliction / area effect created now: { round } | { combat } | { ts }. */
export function untilFor(combat: CombatLike | null | undefined, now: number, { turns = 0, long = false, hours = 0 }: { turns?: number; long?: boolean; hours?: number } = {}): EffectUntil {
  if (hours && !combat?.active) return { ts: now + hours * 3600 * 1000 };
  if (combat?.active) {
    if (turns) return { round: `${combat.startedAt || 0}:${(combat.round || 1) + turns - 1}` };
    return { combat: combat.startedAt || 0 };
  }
  return { ts: now + (turns ? TURN_MS : long ? LONG_MS : TURN_MS) };
}
/** Is something with this `until` still running? */
export function stillActive(untilIn: EffectUntil | null | undefined, combat: CombatLike | null | undefined, now: number): boolean {
  if (!untilIn) return true;
  const until = untilIn as { round?: string; combat?: number; ts?: number };
  if (until.ts !== undefined) return now <= until.ts;
  if (!combat?.active) return false;
  const started = combat.startedAt || 0;
  if (until.combat !== undefined) return until.combat === started;
  const [s, r] = String(until.round || '').split(':').map(Number);
  return s === started && (combat.round || 1) <= r;
}

/** Blast markers still shown: explosions until the end of their Combat Turn (1 min outside combat), clouds until the end of the fight. */
export function activeBlasts<T extends { until?: EffectUntil | null; ts?: number }>(blasts: T[] | null | undefined, combat: CombatLike | null | undefined, now: number): T[] {
  // Markers made before expiry existed (no `until`) last one minute from their throw.
  return (blasts || []).filter((b) => (b.until ? stillActive(b.until, combat, now) : now - (Number(b.ts) || 0) <= 60 * 1000));
}

/** Drop the blast markers and afflictions that ran out (state.attacks.blasts, actor.afflictions). Returns true when something changed. */
export function pruneExpired(state: PrunableState | null | undefined, now: number): boolean {
  let changed = false;
  const s = state?.attacks;
  if (s && Array.isArray(s.blasts)) {
    const kept = activeBlasts(s.blasts, state.combat, now);
    if (kept.length !== s.blasts.length) {
      s.blasts = kept;
      changed = true;
    }
  }
  for (const a of Object.values(state?.actors || {})) {
    if (!Array.isArray(a?.afflictions) || !a.afflictions.length) continue;
    const kept = a.afflictions.filter((x) => x && stillActive(x.until, state!.combat, now));
    if (kept.length !== a.afflictions.length) {
      a.afflictions = kept;
      changed = true;
    }
  }
  return changed;
}

/** Protection of an actor against a toxin: 'immune' (chemical seal, or a gas mask against an inhalation-only toxin) or null. */
export function toxinProtection(actor: ActorLike | null | undefined, toxin: ToxinDef | null | undefined): 'immune' | null {
  const names = [...(actor?.gear || []), ...(actor?.armor || []).filter((a) => a?.equipped).flatMap((a) => [a, ...(a.mods || [])]), ...(actor?.augmentations || [])]
    .filter(Boolean).flatMap((x) => [x.name, x.nameEn, x.nameFr, x.notes]).filter(Boolean).map(norm).join(' | ');
  if (/chemical seal|joint chimique|etancheite chimique|scelle chimique/.test(names)) return 'immune';
  const inhalationOnly = toxin && toxin.vector.length === 1 && toxin.vector[0] === 'inhalation';
  if (inhalationOnly && /gas mask|masque a gaz|internal air tank|reservoir d'air|reserve d'air/.test(names)) return 'immune';
  return null;
}

// ---------------------------------------------------------------------------
// Environmental modifiers of ranged attacks (SR5 p. 175): visibility, light / glare, wind, range — vision compensation
// ---------------------------------------------------------------------------
export const ENV_LEVEL_MODS: number[] = [0, -1, -3, -6];
export const ENV_COLUMNS: EnvColumn[] = ['visibility', 'light', 'wind', 'range'];
export const ENV_LEVEL_LABELS: Record<'visibility' | 'light' | 'glare' | 'wind', string[]> = {
  visibility: [tk('clear'), tk('light rain / fog / smoke'), tk('moderate rain / fog / smoke'), tk('heavy rain / fog / smoke')],
  light: [tk('full light'), tk('partial light'), tk('dim light'), tk('total darkness')],
  glare: [tk('no glare'), tk('weak glare'), tk('moderate glare'), tk('blinding glare')],
  wind: [tk('no wind'), tk('light wind'), tk('moderate wind'), tk('strong wind')],
};

/** SR5: the worst column gives the modifier; two columns at that worst level → one level worse (two Heavy → −10). */
export function combineEnv(levels: Partial<EnvLevels> | null | undefined): number {
  const vals = ENV_COLUMNS.map((k) => Math.max(0, Math.min(3, Math.round(Number(levels?.[k]) || 0)))).filter((v) => v > 0);
  if (!vals.length) return 0;
  const top = Math.max(...vals);
  const ties = vals.filter((v) => v === top).length;
  if (ties < 2) return ENV_LEVEL_MODS[top];
  return top >= 3 ? -10 : ENV_LEVEL_MODS[top + 1];
}

const ULTRASOUND_RE = /ultrasound|ultrason/;
const SMARTLINK_RE = /smart ?link|smartgun|smart ?gun/;
const FLARE_RE = /flare comp|compensation (anti ?)?flash|anti ?eblouissement|compensation d'eblouissement/;
/** Senses of an attacker for the compensation rules: low-light / thermographic (token vision rules), ultrasound, flare compensation, smartlink. */
export function attackSenses(
  actor: ActorLike | null | undefined,
  tokenVisionInfo: { lowLight?: boolean; thermo?: boolean } = {},
  weapon: WeaponLike | null = null,
): AttackSenses {
  type NamedItem = { name?: string; nameEn?: string; nameFr?: string; notes?: string; mods?: Array<{ name?: string } | null>; options?: Array<{ name?: string; nameFr?: string } | null> };
  const items: NamedItem[] = [
    ...(actor?.augmentations || []), ...(actor?.gear || []), ...(actor?.qualities || []), ...(actor?.powers || []),
    ...(actor?.armor || []).flatMap((a) => [a, ...(a?.mods || [])]),
  ].filter(Boolean) as NamedItem[];
  const names = items.flatMap((x) => [x.name, x.nameEn, x.nameFr, x.notes, ...(x.mods || []).map((m) => m?.name), ...(x.options || []).flatMap((o) => [o?.name, o?.nameFr])]).filter(Boolean).map(norm).join(' | ');
  const wNames = weapon ? [weapon.name, ...(weapon.accessories || []).flatMap((a) => [a?.name, a?.nameFr])].filter(Boolean).map(norm).join(' | ') : '';
  return {
    lowLight: !!tokenVisionInfo.lowLight,
    thermo: !!tokenVisionInfo.thermo,
    ultrasound: ULTRASOUND_RE.test(names),
    flare: FLARE_RE.test(names),
    smartlink: SMARTLINK_RE.test(names) && SMARTLINK_RE.test(wNames),
  };
}

/** Light level of a cell from the map lighting (createVisionContext litRatio): lit 0, edge of a light 1, dim 2, dark 3. */
export function lightLevelAt(
  map: Partial<Pick<GameMap, 'lighting' | 'width'>> | null | undefined,
  litRatio: ArrayLike<number> | null | undefined,
  x: number,
  y: number,
): number {
  const lighting = map?.lighting || 'bright';
  if (lighting === 'bright') return 0;
  const i = (y | 0) * (map!.width! | 0) + (x | 0);
  const r = litRatio ? litRatio[i] : Infinity;
  if (r <= 1) return 0;
  if (r <= 2) return 1;
  return lighting === 'dim' ? 2 : 3;
}

/** Shortest distance (cells) from point p to segment a–b. */
function segDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

/**
 * Environmental modifier of a ranged attack. from / to = cells, meters = distance, rangeIndex = 0..3 (short … extreme, null = none),
 * litRatio from createVisionContext (null = bright map), blasts = active blast markers of the map, senses = attackSenses().
 * Returns { value, levels (after compensation), raw (before), notes: [labels (UI keys) of what lowered a column], parts: [labels] }.
 */
export function environmentFor({ map, from, to, light = null, meters = 0, rangeIndex = null, litRatio = null, blasts = [], senses = {}, blind = false }: EnvironmentInput): EnvironmentResult {
  const weather: Partial<NonNullable<GameMap['weather']>> = map?.weather || {};
  const mpc = Number(map?.metersPerCell) || 1;
  const raw = { visibility: Math.max(0, Math.min(3, Number(weather.visibility) || 0)), light: 0, glare: 0, wind: Math.max(0, Math.min(3, Number(weather.wind) || 0)), range: rangeIndex ?? 0 };
  let thermalSmoke = !!(weather as { thermal?: boolean }).thermal; // thermal smoke over the road (shared/chase.ts)
  if (light !== null) raw.light = Math.max(0, Math.min(3, light));
  else if (to) raw.light = lightLevelAt(map, litRatio, to.x, to.y);
  for (const b of blasts || []) {
    const r = (Number(b.radius ?? b.reach) || 10) / mpc;
    const c = { x: b.x, y: b.y };
    if (b.effect === 'smoke' || b.effect === 'thermalSmoke') {
      const through = from && to ? segDist(c, from, to) <= r : to ? Math.hypot(to.x - c.x, to.y - c.y) <= r : false;
      if (through) {
        raw.visibility = 3;
        if (b.effect === 'thermalSmoke') thermalSmoke = true;
      }
    } else if (b.effect === 'flashpak') {
      const near = (p: Point | null | undefined) => p && Math.hypot(p.x - c.x, p.y - c.y) <= r;
      if (near(from) || near(to)) raw.glare = 3;
    }
  }
  const lv = { ...raw };
  const notes: string[] = [];
  const lower = (k: keyof typeof lv, n: number, why: string) => {
    const before = lv[k];
    lv[k] = Math.max(0, lv[k] - n);
    if (lv[k] < before && !notes.includes(why)) notes.push(why);
  };
  if (senses.lowLight && (lv.light === 1 || lv.light === 2)) lower('light', lv.light, tk('low-light vision'));
  if (senses.thermo) {
    lower('light', 1, tk('thermographic vision'));
    if (!thermalSmoke) lower('visibility', 1, tk('thermographic vision'));
  }
  if (senses.ultrasound) {
    lower('visibility', 1, tk('ultrasound'));
    if ((meters ?? 0) <= 50) lower('light', 3, tk('ultrasound'));
  }
  if (senses.flare) lower('glare', 3, tk('flare compensation'));
  if (senses.smartlink) lower('wind', 1, tk('smartlink'));
  // Blind Fire after the vision compensations: seeing in the dark doesn't help through a wall.
  if (blind) lv.light = raw.light = 3;
  const levels = { visibility: lv.visibility, light: Math.max(lv.light, lv.glare), wind: lv.wind, range: lv.range };
  const parts: string[] = [];
  if (lv.visibility) parts.push(ENV_LEVEL_LABELS.visibility[lv.visibility]);
  if (blind) parts.push(tk('blind fire'));
  else if (lv.light) parts.push(ENV_LEVEL_LABELS.light[lv.light]);
  if (lv.glare) parts.push(ENV_LEVEL_LABELS.glare[lv.glare]);
  if (lv.wind) parts.push(ENV_LEVEL_LABELS.wind[lv.wind]);
  return { value: combineEnv(levels), levels, raw, notes, parts, rangeOnly: !lv.visibility && !lv.light && !lv.glare && !lv.wind, ...(blind ? { blind: true } : {}) };
}

// ---------------------------------------------------------------------------
// Special combat actions (SR5 core + Run & Gun — Chummer data/actions.xml)
// ---------------------------------------------------------------------------
/**
 * id, name (UI key, shown with t()) / en (official English name), kind: 'melee' | 'ranged' | 'any' (weapon attack), or 'test' (own pool, no weapon: Clinch…),
 * type: 'simple' | 'complex', unlock: names of the technique / quality that unlocks it (Chummer `requireunlock`), in English
 * and French: they are matched against the quality / technique names stored on the actor, so the French names stay,
 * dice (attack pool), defense (target's defense pool), dv, ap, reach, ini (initiative cost), edge (Edge cost),
 * fire: fire option required (rounds override `rounds`), noDamage (opposed test only), once: once per Combat Turn,
 * note: summary of the rule (UI key), source / page.
 */
export const COMBAT_ACTIONS: CombatActionDef[] = [
  { id: 'called-shot', name: tk('Called Shot (damage)'), en: 'Called Shot (Increase Damage)', kind: 'any', dice: -4, dv: 2, source: 'SR5', page: 195,
    note: tk('Aim at a vulnerable spot: −4 dice, +2 DV (or another called shot effect at the GM\'s call).') },
  { id: 'charge', name: tk('Charging Attack'), en: 'Charging Attack', kind: 'melee', dice: 2, source: 'SR5', page: 187,
    note: tk('Run at least a few meters toward the target before striking: +2 dice.') },
  { id: 'double-tap', name: tk('Double Tap'), en: 'Double Tap', kind: 'ranged', fire: 'SB', rounds: 2, dv: 1, source: 'RG', page: 120,
    note: tk('Semi-auto burst of 2 rounds instead of 3: +1 DV.') },
  { id: 'aimed-burst', name: tk('Aimed Burst'), en: 'Aimed Burst', kind: 'ranged', fire: 'LB', rounds: 3, dv: 1, source: 'RG', page: 119,
    note: tk('Long burst of 3 rounds instead of 6: +1 DV.') },
  { id: 'brain-blaster', name: tk('Brain Blaster'), en: 'Brain Blaster', kind: 'ranged', fire: 'FAC', rounds: 6, dv: 2, source: 'RG', page: 119,
    note: tk('Full-auto (complex) of 6 rounds instead of 10: +2 DV.') },
  { id: 'finishing-move', name: tk('Finishing Move'), en: 'Finishing Move', kind: 'melee', type: 'complex', unlock: ['Finishing Move', 'Prise de finition'],
    dice: 2, ini: 10, edge: 1, once: true, source: 'RG', page: 120, note: tk('+2 dice, costs 1 Edge and 10 initiative. Once per Combat Turn.') },
  { id: 'flying-kick', name: tk('Flying Kick'), en: 'Flying Kick', kind: 'melee', type: 'complex', unlock: ['Flying Kick', 'Coup de pied sauté'], dice: 1, reach: 1,
    source: 'RG', page: 121, note: tk('+1 die, +1 Reach. On a failure: −1 to defense tests until your next action.') },
  { id: 'full-offense', name: tk('Full Offense'), en: 'Full Offense', kind: 'melee', type: 'complex', unlock: ['Full Offense', 'Attaque pure'], dice: 2, ini: 5,
    source: 'RG', page: 121, note: tk('+2 dice, costs 5 initiative. Afterwards, no defensive interrupt action until your next action.') },
  { id: 'ballestra', name: tk('Ballestra'), en: 'Ballestra', kind: 'melee', type: 'complex', unlock: ['Ballestra'], reach: 1, source: 'RG', page: 119,
    note: tk('+1 Reach. Afterwards −1 to defense tests and no active defense until your next action.') },
  { id: 'half-sword', name: tk('Half Sword'), en: 'Half Sword', kind: 'melee', type: 'complex', unlock: ['Half Sword', 'Demi-épée'], ap: -2, source: 'RG', page: 121,
    note: tk('Extra AP −2, two-handed. On a failure: −2 to the next action, no parry or block.') },
  { id: 'haymaker', name: tk('Haymaker'), en: 'Haymaker', kind: 'melee', type: 'complex', unlock: ['Haymaker', 'Coup décisif'], defense: 2, dv: 1, source: 'RG', page: 121,
    note: tk('+1 DV, but the defender gets +2 dice.') },
  { id: 'pouncing-dragon', name: tk('Pouncing Dragon'), en: 'Pouncing Dragon', kind: 'melee', type: 'complex', unlock: ['Pouncing Dragon', 'Poing du dragon'], dv: 2,
    source: 'RG', page: 122, note: tk('+2 DV. Requires Superior Position, lost after the action.') },
  { id: 'herding', name: tk('Herding'), en: 'Herding', kind: 'melee', type: 'complex', unlock: ['Herding', 'Ruse du Berger'], defense: 2, noDamage: true,
    source: 'RG', page: 121, note: tk('No damage: moves the opponent 1 m per net hit (the defender gets +2 dice).') },
  { id: 'subduing', name: tk('Subduing'), en: 'Subduing', kind: 'melee', type: 'complex', noDamage: true, source: 'SR5', page: 195,
    note: tk('No damage: if STR + net hits exceeds the target\'s Physical limit, they are subdued (held). Against a target you hold: +2 dice, the net hits tighten the hold.') },
  { id: 'push', name: tk('Push'), en: 'Push', kind: 'melee', type: 'simple', unarmed: true, noGrapple: true, move: 'push', noDamage: true, source: 'RG', page: 123,
    note: tk('Unarmed, Simple Action, no damage, not in a grapple: on a hit the target is pushed out of your reach (1 m at least).') },
  { id: 'shove', name: tk('Shove'), en: 'Shove', kind: 'melee', type: 'simple', unarmed: true, move: 'shove', noDamage: true, source: 'RG', page: 123,
    note: tk('Unarmed, Simple Action, running at the target, no damage: STR + net hits above its Physical limit push it net hits meters away; a miss and you fall prone.') },
  { id: 'sacrifice-move', name: tk('Sacrifice Move'), en: 'Sacrifice Move', kind: 'melee', type: 'complex', unarmed: true, move: 'sacrifice-move', noDamage: true, source: 'RG', page: 123,
    note: tk('Unarmed, Complex Action, running at the target, no damage: STR + BOD + net hits above its Physical limit push it net hits meters away, and both of you are prone; a miss and you fall prone.') },
  { id: 'throw-person', name: tk('Throw Person'), en: 'Throw Person', kind: 'melee', type: 'simple', unarmed: true, needsHold: true, move: 'throw', noDamage: true,
    unlock: ['Throw Person', 'Projection'], source: 'RG', page: 123,
    note: tk('Unarmed, from a Clinch or Subduing: STR + net hits above its Physical limit throw the target net hits meters (at most STR − its BOD), damage = net hits, prone. A miss: it escapes the hold.') },
  { id: 'throw-person-interrupt', name: tk('Throw Person (interrupt)'), en: 'Throw Person (Interrupt)', kind: 'melee', type: 'interrupt', ini: 10, unarmed: true, needsHold: true,
    move: 'throw', noDamage: true, unlock: ['Throw Person', 'Projection'], source: 'RG', page: 123,
    note: tk('Interrupt (−10 init.) after a successful block: a Throw Person.') },
  { id: 'sacrifice-throw', name: tk('Sacrifice Throw'), en: 'Sacrifice Throw', kind: 'melee', type: 'interrupt', ini: 10, unarmed: true, needsHold: true, move: 'sacrifice-throw',
    noDamage: true, unlock: ['Sacrifice Throw', 'Sacrificial Throw', 'Bélier'], source: 'RG', page: 125,
    note: tk('Interrupt (−10 init.), from a Clinch or Subduing: STR + BOD + net hits above its Physical limit throw the target 1 + net hits meters (at most STR − its BOD), damage = net hits; both prone. A miss: you fall, hurt by its net hits over your Physical limit.') },
  { id: 'clinch', name: tk('Clinch'), en: 'Clinch', kind: 'test', type: 'simple', unlock: ['Clinch', 'Accrochage'], attr: 'AGI', skillId: 'gymnastics', limit: 'physical',
    noDamage: true, source: 'RG', page: 119, note: tk('AGI + Gymnastics vs REA + INT: Superior Position (+2 dice against the target), the target cannot move away.') },
  { id: 'escape', name: tk('Escape'), en: 'Escape', kind: 'test', type: 'complex', attr: 'STR', skillId: 'unarmed_combat', limit: 'physical', source: 'RG', page: 120,
    note: tk('Unarmed Combat + STR [Physical], threshold = the hold\'s net hits: free of the hold.') },
  { id: 'reversal', name: tk('Reversal'), en: 'Reversal', kind: 'test', type: 'interrupt', martialArt: true, attr: 'AGI', skillId: 'unarmed_combat', limit: 'physical', ini: 7,
    source: 'RG', page: 124, note: tk('Interrupt (−7 init.), held without Superior Position: Unarmed Combat + AGI, threshold = the hold\'s net hits: the roles are reversed.') },
  { id: 'kip-up', name: tk('Kip-Up'), en: 'Kip-Up', kind: 'test', type: 'simple', unlock: ['Kip-Up'], attr: 'AGI', skillId: 'gymnastics', limit: 'physical', threshold: 3,
    source: 'RG', page: 122, note: tk('AGI + Gymnastics (3): get up and immediately attack a nearby target.') },
  { id: 'reading-defense', name: tk('Reading the Defense'), en: 'Reading the Defense', kind: 'test', type: 'complex', attr: 'INT', weaponSkill: true, limit: 'mental', threshold: 3,
    source: 'RG', page: 123, note: tk('INT + weapon skill (3): +3 dice on the next melee attack against the target (−1 on a failure).') },
];
export const ACTION_BY_ID: Record<string, CombatActionDef> = Object.fromEntries(COMBAT_ACTIONS.map((a) => [a.id, a]));

// ---------------------------------------------------------------------------------------------------------------------
// Called shots at characters (SR5 p. 195-196): −4 dice and a Free Action (Call a Shot, p. 163) on top of the attack. One per
// attack. Knockdown (p. 194), Subduing (p. 195) and the grapple holds (Run & Gun p. 119-120) follow.
// ---------------------------------------------------------------------------------------------------------------------
export type CalledShotId = 'vitals' | 'blast-out' | 'dirty-trick' | 'harder-knock' | 'knock-down' | 'shake-up' | 'split-damage' | 'trick-shot'
  | 'break-weapon' | 'disarm' | 'entanglement' | 'feint' | 'pin' | 'reversal' | 'specific' | AmmoShotId;
/** Ammo-specific called shots (Run & Gun p. 116-118). */
export type AmmoShotId = 'bellringer' | 'bulls-eye' | 'down-the-gullet' | 'extreme-intimidation' | 'finger-popper' | 'flame-on' | 'flash-blind'
  | 'muck-in-eye' | 'hit-em' | 'light-em-up' | 'more-muck' | 'nasty-finger-prick' | 'pins-and-needles' | 'ricochet' | 'shake-boom' | 'shake-pop'
  | 'shredded-flesh' | 'spinner' | 'tag' | 'troll-finger-popper' | 'warning-shot';
/** Ammunition kinds the ammo-specific called shots name (Run & Gun p. 118, « Called Shots by Ammo Type »). */
export type AmmoType = 'apds' | 'assault-cannon' | 'av' | 'capsule' | 'ex-explosive' | 'explosive' | 'flare' | 'flechette' | 'frangible' | 'gauss' | 'gel'
  | 'gyrojet' | 'gyrojet-plus' | 'gyrojet-taser' | 'gyrojet-tracker' | 'hi-c' | 'hollow' | 'injection' | 'stick-n-shock' | 'taser' | 'tracer' | 'tracker';
/** What an ammo-specific called shot does on a hit (Run & Gun p. 116-118). */
export interface AmmoShotFx {
  /** Initiative Score lost (Bellringer, Shake Rattle and…). */
  ini?: number;
  /** An enhanced Dirty Trick: dice on the target's next action. */
  dirty?: number;
  /** An enhanced Blast Out of Hands: the item flies this many meters further. */
  blastOut?: number;
  /** The damage is resisted with Body alone (armor does not count). */
  bodyOnly?: boolean;
  /** A Composure test (threshold, or the attack's net hits) or: −10 Initiative / −1 shaken / an attitude shift (the GM). */
  fear?: { threshold: number | 'net'; fail: 'ini' | 'shaken' | 'attitude' };
  /** Flash Blind: blinded (both eyes) for a Combat Turn. */
  flash?: boolean;
  /** Bleedout when the target took damage. */
  bleed?: boolean;
  /** Bulls-Eye: AP × the rounds of the burst (×3 at most); a burst only. */
  apBurst?: boolean;
  /** The rest is the GM's (a log line). */
  gm?: boolean;
}
export interface CalledShotDef {
  id: CalledShotId;
  name: string;
  en: string;
  /** Attack dice modifier (Specific Target: the location's). */
  mod: number;
  /** Extra DV (Vitals). */
  dv?: number;
  /** No damage: the effect alone. */
  noDamage?: boolean;
  /** Melee attacks only. */
  melee?: boolean;
  /** Unarmed Combat attacks only (Disarm, Reversal). */
  unarmed?: boolean;
  /** A whip, chain or rope (Exotic Weapon, Entanglement). */
  entangle?: boolean;
  /** A bow or a throwing weapon (Pin). */
  thrown?: boolean;
  /** A Stun weapon only (Harder Knock). */
  stunOnly?: boolean;
  /** Out of combat, no target needed (Trick Shot). */
  outOfCombat?: boolean;
  /** Only against the opponent who holds you, without Superior Position (Reversal). */
  held?: boolean;
  /** Specific Target: a location of HIT_LOCATIONS gives the modifier, the DV limit and the effects. */
  location?: boolean;
  /**
   * Needs martial art training (Run & Gun p. 111-112): the techniques that unlock it (English and French names, Chummer
   * martialarts.xml), or true for any martial art style.
   */
  martialArt?: string[] | true;
  /** Ammo-specific (Run & Gun p. 116-118): offered only with one of these loaded. */
  ammo?: AmmoType[];
  /** The most damage it can do (Run & Gun p. 116-118); 0 = no damage. */
  dvLimit?: number;
  /** Its effect on a hit (ammo-specific shots). */
  fx?: AmmoShotFx;
  note: string;
  source: string;
  page: number;
}
export const CALLED_SHOT_MOD = -4;
export const CALLED_SHOTS: CalledShotDef[] = [
  { id: 'vitals', name: tk('Vitals'), en: 'Vitals (Increase Damage)', mod: CALLED_SHOT_MOD, dv: 2, source: 'SR5', page: 196,
    note: tk('Aim at a vulnerable spot: +2 DV.') },
  { id: 'blast-out', name: tk('Blast Out of Hands'), en: 'Blast Out of Hands', mod: CALLED_SHOT_MOD, noDamage: true, source: 'SR5', page: 195,
    note: tk('No damage: the target\'s weapon flies (net hits − 1) m away and is no longer ready.') },
  { id: 'dirty-trick', name: tk('Dirty Trick'), en: 'Dirty Trick', mod: CALLED_SHOT_MOD, noDamage: true, source: 'SR5', page: 195,
    note: tk('No damage: with 1+ net hit, the target gets −4 dice on its next action.') },
  { id: 'harder-knock', name: tk('Harder Knock'), en: 'Harder Knock', mod: CALLED_SHOT_MOD, stunOnly: true, source: 'SR5', page: 195,
    note: tk('A Stun weapon deals Physical damage, same DV.') },
  { id: 'knock-down', name: tk('Knock Down'), en: 'Knock Down', mod: CALLED_SHOT_MOD, noDamage: true, melee: true, source: 'SR5', page: 195,
    note: tk('Melee, no damage: STR + net hits above the target\'s Physical limit knocks it down. A glitch: both fall; a critical glitch: only the attacker.') },
  { id: 'shake-up', name: tk('Shake Up'), en: 'Shake Up', mod: CALLED_SHOT_MOD, source: 'SR5', page: 196,
    note: tk('On a hit, the target loses 5 Initiative, even if it resists all the damage.') },
  { id: 'split-damage', name: tk('Splitting the Damage'), en: 'Splitting the Damage', mod: CALLED_SHOT_MOD, source: 'SR5', page: 196,
    note: tk('Target armor above the AP: the damage is split between Physical and Stun (odd box to Stun); a DV under the armor: half damage, all Stun.') },
  { id: 'trick-shot', name: tk('Trick Shot'), en: 'Trick Shot', mod: CALLED_SHOT_MOD, outOfCombat: true, source: 'SR5', page: 196,
    note: tk('Out of combat: the hits become bonus dice on the next Intimidation test.') },
  // Run & Gun p. 111-112: the « More Called Shots ». Those that need martial art training keep the standard −4 (p. 135).
  { id: 'break-weapon', name: tk('Break Weapon'), en: 'Break Weapon', mod: CALLED_SHOT_MOD, melee: true, noDamage: true, source: 'RG', page: 111,
    martialArt: ['Called Shot (Break Weapon)', 'Coup ciblé (Briser l\'arme)'],
    note: tk('Close combat: the target\'s weapon resists as a barrier (Structure 6, Armor 8); damaged, it loses 1 Accuracy (down to 3) or 1 Reach.') },
  { id: 'disarm', name: tk('Disarm'), en: 'Disarm', mod: CALLED_SHOT_MOD, unarmed: true, melee: true, noDamage: true, source: 'RG', page: 111,
    martialArt: ['Called Shot (Disarm)', 'Coup ciblé (Désarmer)'],
    note: tk('Unarmed: STR + net hits above the target\'s Physical limit snatch its weapon (Ready Weapon to use it); otherwise −net hits on its next attack with it. A miss: +2 to its next attack at you with it.') },
  { id: 'entanglement', name: tk('Entanglement'), en: 'Entanglement', mod: CALLED_SHOT_MOD, entangle: true, melee: true, noDamage: true, source: 'RG', page: 111,
    martialArt: ['Called Shot (Entanglement)', 'Coup ciblé (Ligotage)'],
    note: tk('Whip, chain or rope: no damage, the net hits lower the target\'s Agility until it breaks free (Escape Artist + AGI [Physical], Complex); it cannot move away.') },
  { id: 'feint', name: tk('Feint'), en: 'Feint', mod: CALLED_SHOT_MOD, melee: true, noDamage: true, source: 'RG', page: 111,
    martialArt: ['Called Shot (Feint)', 'Coup ciblé (Feinte)'],
    note: tk('Close combat, no damage: your next attack at the target gives it −net hits on its defense (the latest Feint only).') },
  { id: 'pin', name: tk('Pin'), en: 'Pin', mod: CALLED_SHOT_MOD, thrown: true, source: 'RG', page: 112,
    martialArt: ['Called Shot (Pin)', 'Coup ciblé (Épinglage)'],
    note: tk('Bow or throwing weapon: a DV above the target\'s worn armor pins it (−2 on defense tests). Break free: BOD + STR [Physical] (net hits), Simple; or rip free, 1 box per net hit.') },
  { id: 'reversal', name: tk('Reversal'), en: 'Reversal', mod: CALLED_SHOT_MOD, unarmed: true, melee: true, held: true, noDamage: true, source: 'RG', page: 112,
    martialArt: true, note: tk('Unarmed, against the opponent who holds or clinches you: on a hit the roles are reversed, you get Superior Position.') },
  { id: 'specific', name: tk('Specific Target'), en: 'Specific Target', mod: CALLED_SHOT_MOD, location: true, source: 'RG', page: 112,
    note: tk('Aim at a body part: its own modifier and DV limit, net hits do not add DV; each net hit after the first adds one of its effects if the target is damaged.') },
  // Ammo-specific called shots (Run & Gun p. 116-118, table p. 118): offered with that ammunition loaded. « DV limit » caps the
  // damage (0 = none). Through and Through (a second target behind the first) stays the GM's; Up the Ante and That Hit the Spot!
  // come with Specific Target (UP_THE_ANTE_AMMO, HIT_THE_SPOT_AMMO).
  ...([
    ['bellringer', tk('Bellringer'), 'Bellringer', ['gel'], -8, 4, { ini: 10 }, 116, tk('A gel round to the head: Stunned, −10 Initiative Score.')],
    ['bulls-eye', tk('Bulls-Eye Double-Tap/Burst'), 'Bulls-Eye Double-Tap/Burst', ['apds'], -4, undefined, { apBurst: true }, 116, tk('A burst whose rounds follow the first: AP × the rounds of the burst (×3 at most).')],
    ['down-the-gullet', tk('Down the Gullet'), 'Down the Gullet', ['capsule'], -8, 2, { gm: true }, 116, tk('A capsule round into the open mouth: the toxin\'s Power +2 (the GM applies the toxin).')],
    ['extreme-intimidation', tk('Extreme Intimidation!'), 'Extreme Intimidation!', ['assault-cannon'], -4, 0, { fear: { threshold: 'net', fail: 'ini' } }, 116, tk('No damage: Composure (net hits) or −10 Initiative Score.')],
    ['finger-popper', tk('Finger Popper'), 'Finger Popper', ['explosive', 'gel', 'gyrojet-plus', 'hollow'], -4, 2, { blastOut: 1, bodyOnly: true }, 116, tk('Blast Out of Hands that hurts: base damage resisted with Body alone, 2 at most; the item flies 1 m further.')],
    ['flame-on', tk('Flame On!'), 'Flame On!', ['tracer'], -6, 1, { gm: true }, 116, tk('Ignites flammable materials (the GM).')],
    ['flash-blind', tk('Flash Blind'), 'Flash Blind', ['flare'], -6, 2, { flash: true }, 116, tk('Blinded: −8 on the next actions, no visual Perception for ten Combat Turns.')],
    ['muck-in-eye', tk('Here\'s Muck in Your Eye!'), 'Here\'s Muck in Your Eye!', ['explosive', 'frangible', 'gyrojet-plus', 'hollow'], -4, 0, { dirty: -5 }, 116, tk('No damage, enhanced Dirty Trick: −5 on the next action.')],
    ['hit-em', tk('Hit \'em Where It Counts'), 'Hit \'em Where It Counts', ['injection'], -6, 1, { gm: true }, 116, tk('The toxin\'s Power +2 and its Speed one step faster (the GM applies the toxin).')],
    ['light-em-up', tk('Light \'em Up'), 'Light \'em Up', ['flare', 'gyrojet'], -10, 1, { gm: true }, 116, tk('Ignites flammable materials (the GM).')],
    ['more-muck', tk('More Muck, Better Duck!'), 'More Muck, Better Duck!', ['ex-explosive'], -4, 0, { dirty: -6 }, 117, tk('No damage, enhanced Dirty Trick: −6 on the next action.')],
    ['nasty-finger-prick', tk('Nasty Finger Prick'), 'Nasty Finger Prick', ['flechette'], -4, 2, { blastOut: 0, bodyOnly: true }, 117, tk('Blast Out of Hands that hurts: base damage resisted with Body alone, 2 at most.')],
    ['pins-and-needles', tk('On Pins and Needles'), 'On Pins and Needles', ['flechette'], -4, 0, { gm: true }, 117, tk('Needles in the ground around the target: rough terrain, half Movement, one shot per square meter; barefoot: 3P resisted with Body (the GM).')],
    ['ricochet', tk('Ricochet Shot'), 'Ricochet Shot', ['hi-c', 'gyrojet'], -6, undefined, { fear: { threshold: 2, fail: 'shaken' } }, 117, tk('Bounced off something with Armor above 6: Composure (2) or −1 for being shaken.')],
    ['shake-boom', tk('Shake, Rattle, and BOOM!'), 'Shake, Rattle, and BOOM!', ['ex-explosive'], -4, 0, { ini: 8 }, 117, tk('No damage, enhanced Shake Up: −8 Initiative Score.')],
    ['shake-pop', tk('Shake, Rattle, and Pop!'), 'Shake, Rattle, and Pop!', ['explosive', 'gyrojet-plus'], -4, 0, { ini: 6 }, 117, tk('No damage, enhanced Shake Up: −6 Initiative Score.')],
    ['shredded-flesh', tk('Shredded Flesh'), 'Shredded Flesh', ['flechette'], -4, 10, { bleed: true }, 117, tk('Bleedout if the target is damaged.')],
    ['spinner', tk('Spinner'), 'Spinner', ['gel', 'gyrojet'], -4, 2, { dirty: -4 }, 117, tk('A gel round to the shoulder: Dirty Trick, −4 on the next action.')],
    ['tag', tk('Tag!'), 'Tag!', ['tracker', 'gyrojet-tracker'], -4, 0, { gm: true }, 117, tk('No damage: the tracker round sticks in the target\'s armor.')],
    ['troll-finger-popper', tk('Troll Finger Popper'), 'Troll Finger Popper', ['ex-explosive'], -4, 3, { blastOut: 2, bodyOnly: true }, 118, tk('Blast Out of Hands that hurts: base damage resisted with Body alone, 3 at most; the item flies 2 m further.')],
    ['warning-shot', tk('Warning Shot'), 'Warning Shot', ['injection'], -6, 1, { fear: { threshold: 4, fail: 'attitude' } }, 118, tk('Composure (4) or the target shifts its attitude in the attacker\'s favor (the GM).')],
  ] as Array<[AmmoShotId, string, string, AmmoType[], number, number | undefined, AmmoShotFx, number, string]>).map(([id, name, en, ammo, mod, dvLimit, fx, page, note]): CalledShotDef => ({
    id, name, en, mod, ammo, ...(dvLimit !== undefined ? { dvLimit } : {}), ...(dvLimit === 0 ? { noDamage: true } : {}), fx, note, source: 'RG', page,
  })),
];
/** Specific Target with this ammunition: the location's DV limit doubles (« Up the Ante », Run & Gun p. 118). */
export const UP_THE_ANTE_AMMO: AmmoType[] = ['assault-cannon', 'av'];
/** Specific Target with this ammunition: a localized effect on top (« That Hit the Spot! », Run & Gun p. 117). */
export const HIT_THE_SPOT_AMMO: AmmoType[] = ['av', 'gyrojet-taser', 'stick-n-shock', 'taser'];

/** Ammunition names → kinds (catalog English names first, then French; EX-Explosive is not Explosive, a Gyrojet variant not plain Gyrojet). */
const AMMO_RX: Array<[AmmoType, RegExp]> = [
  ['ex-explosive', /\bex[- ]?explosive|super-?explosi/], ['explosive', /explosi/], ['gyrojet-plus', /gyrojet plus/], ['gyrojet-taser', /gyrojet taser/],
  ['gyrojet-tracker', /gyrojet tracker/], ['gyrojet', /gyrojet/], ['stick-n-shock', /stick[- ]?n[- ]?shock/], ['assault-cannon', /assault cannon|canon d'assaut/],
  ['av', /\bav\b|anti-?char/], ['apds', /\bapds\b|\badps\b/], ['capsule', /capsule/], ['flare', /\bflare|detresse/], ['flechette', /flechette/],
  ['frangible', /frangible|cartouches frag\b/], ['gauss', /gauss/], ['gel', /\bgel\b/], ['hi-c', /\bhi-c\b/], ['hollow', /hollow|pointe creuse/],
  ['injection', /injection/], ['taser', /taser/], ['tracer', /tracer|tracante/], ['tracker', /tracker|traceur/],
];
/** The kinds of ammunition loaded (weapon.ammoKind), for the ammo-specific called shots. */
export function ammoTypesOf(ammo: { name?: string; nameFr?: string } | string | null | undefined): AmmoType[] {
  // The first name only: a catalog item's English one (a French name could match another kind: « Capsules de gaz »).
  for (const raw of [typeof ammo === 'string' ? ammo : ammo?.name || ammo?.nameFr]) {
    const n = norm(raw);
    if (!n) continue;
    const got = new Set(AMMO_RX.filter(([, rx]) => rx.test(n)).map(([t]) => t));
    if (got.has('ex-explosive')) got.delete('explosive');
    if (got.has('gyrojet-plus') || got.has('gyrojet-taser') || got.has('gyrojet-tracker')) got.delete('gyrojet');
    if (got.has('stick-n-shock')) {
      got.delete('flechette');
      got.delete('taser');
    }
    if (got.size) return [...got];
  }
  return [];
}
export const CALLED_SHOT_DEF_BY_ID: Record<string, CalledShotDef> = Object.fromEntries(CALLED_SHOTS.map((c) => [c.id, c]));

/** The weapons of Entanglement (Run & Gun p. 111): chain whip, leather whip, manriki, kusarigama, rope dart, lariat. */
const ENTANGLE_RX = /whip|fouet|manri|kusari|rope|corde|lariat|lasso|cha[iî]ne?/i;
/** The weapon traits a called shot asks for. */
export function calledShotWeapon(w: { kind?: string; skill?: string; name?: string; nameEn?: string; nameFr?: string; ammoKind?: { name?: string; nameFr?: string } | null } | null | undefined) {
  const names = [w?.name, w?.nameEn, w?.nameFr].filter(Boolean).join(' ');
  return {
    melee: w?.kind === 'melee',
    unarmed: w?.kind === 'melee' && w.skill === 'unarmed_combat',
    entangle: w?.kind === 'melee' && w.skill === 'exotic_weapon' && ENTANGLE_RX.test(names),
    thrown: w?.skill === 'archery' || w?.skill === 'throwing_weapons',
    ammo: w?.kind === 'melee' ? [] : ammoTypesOf(w?.ammoKind),
  };
}

/** Does the actor know a martial art style (Run & Gun p. 111: « requires Martial Art training »)? */
export const knowsMartialArt = (actor: ActorLike | null | undefined): boolean => (actor?.martialArts || []).some((m) => m && (m.name || m.nameFr || m.nameEn));
/** Has the actor the training a called shot needs (a technique, or any style)? */
export function calledShotUnlocked(def: CalledShotDef | null | undefined, actor: ActorLike | null | undefined, names: Set<string> | null = null): boolean {
  if (!def?.martialArt) return true;
  if (def.martialArt === true) return knowsMartialArt(actor);
  return isUnlocked({ unlock: def.martialArt }, actor, names);
}

export interface CalledShotContext {
  melee?: boolean;
  damageType?: string | null;
  combat?: boolean;
  target?: boolean;
  allowed?: string[] | null;
  /** The attacking weapon (Disarm, Entanglement, Pin need a kind of weapon). */
  weapon?: Parameters<typeof calledShotWeapon>[0];
  /** false: the attacker lacks the martial art training (the GM may still roll it). */
  unlocked?: boolean;
  /** Reversal: the target holds / clinches the attacker. */
  heldByTarget?: boolean;
}
/**
 * Why this called shot can't be made (a UI key), or null. melee: a melee weapon; damageType: the weapon's; combat: a fight is
 * running; target: a character is targeted; allowed: the table's list (undefined = all); weapon / unlocked / heldByTarget: the
 * Run & Gun shots' needs.
 */
export function calledShotBlock(def: CalledShotDef | null | undefined, o: CalledShotContext): string | null {
  if (!def) return tk('Unknown called shot');
  if (o.allowed && !o.allowed.includes(def.id)) return tk('The GM does not allow this called shot');
  const w = o.weapon ? calledShotWeapon(o.weapon) : null;
  if (def.melee && !(w ? w.melee : o.melee)) return tk('This called shot needs a melee attack');
  if (def.unarmed && w && !w.unarmed) return tk('This called shot needs an Unarmed Combat attack');
  if (def.entangle && w && !w.entangle) return tk('Entanglement needs a whip, a chain or a rope');
  if (def.thrown && w && !w.thrown) return tk('Pin needs a bow or a throwing weapon');
  if (def.ammo && !(w && def.ammo.some((a) => w.ammo.includes(a)))) return tk('This called shot needs its ammunition loaded');
  if (def.stunOnly && o.damageType !== 'S') return tk('This called shot needs a Stun weapon');
  if (o.unlocked === false) return tk('This called shot needs martial art training');
  if (def.outOfCombat) return o.combat ? tk('Trick Shot: out of combat only') : null;
  if (!o.target) return tk('Choose a target for this called shot');
  if (def.held && o.heldByTarget === false) return tk('Reversal: only against the opponent who holds you');
  return null;
}

// Specific Target (Run & Gun p. 112-115, table p. 115): each location replaces the −4 with its own modifier, caps the damage
// (DV limit, net hits add no DV) and lists the effects one net hit after the first buys each, when the target is damaged.
export type HitEffectId = 'stunned' | 'slowed' | 'winded' | 'deafened' | 'blinded' | 'brokenGrip' | 'weakSide' | 'nauseous' | 'buckled'
  | 'slowDeath' | 'knockdown' | 'mute' | 'bleedout' | 'oneArm' | 'fatigued';
export interface HitLocationDef {
  id: string;
  name: string;
  en: string;
  mod: number;
  dvLimit: number;
  effects: HitEffectId[];
  /** Stunned: the resistance test (BOD + WIL, or Composure for the knee) and threshold, and the Initiative lost on a failure. */
  stun?: { test: 'bodwil' | 'composure'; threshold: number; ini: number };
  /** Weak Side's penalty on melee defense (forearm / hand −1, shoulder −2). */
  weakSide?: number;
  /** An arm or a leg (Dim Mak, Run & Gun p. 137). */
  limb?: 'arm' | 'leg';
  /** Eyes, ears: two of them (a third hit no longer blinds / deafens / stuns). */
  paired?: 'blinded' | 'deafened';
  page: number;
}
const loc = (id: string, name: string, en: string, mod: number, dvLimit: number, effects: HitEffectId[], page: number, more: Partial<HitLocationDef> = {}): HitLocationDef =>
  ({ id, name, en, mod, dvLimit, effects, page, ...more });
const bw = (threshold: number, ini: number) => ({ stun: { test: 'bodwil' as const, threshold, ini } });
export const HIT_LOCATIONS: HitLocationDef[] = [
  loc('ankle', tk('Ankle'), 'Ankle', -8, 1, ['slowed', 'winded'], 112, { limb: 'leg' }),
  loc('ear', tk('Ear'), 'Ear', -10, 1, ['deafened', 'stunned'], 112, { ...bw(2, 10), paired: 'deafened' }),
  loc('eye', tk('Eye'), 'Eye', -10, 1, ['blinded', 'stunned'], 113, { ...bw(3, 10), paired: 'blinded' }),
  loc('foot', tk('Foot'), 'Foot', -8, 1, ['stunned', 'slowed', 'winded'], 113, { ...bw(3, 5), limb: 'leg' }),
  loc('forearm', tk('Forearm'), 'Forearm', -6, 2, ['brokenGrip', 'weakSide'], 113, { weakSide: 1, limb: 'arm' }),
  loc('genitals', tk('Genitals'), 'Genitals', -10, 4, ['stunned', 'nauseous', 'buckled'], 113, bw(4, 10)),
  loc('gut', tk('Gut'), 'Gut', -6, 8, ['stunned', 'nauseous', 'slowDeath'], 113, bw(2, 5)),
  loc('hand', tk('Hand'), 'Hand', -8, 1, ['stunned', 'brokenGrip', 'weakSide'], 113, { ...bw(2, 5), weakSide: 1, limb: 'arm' }),
  loc('hip', tk('Hip'), 'Hip', -6, 3, ['knockdown', 'slowed'], 114),
  loc('jaw', tk('Jaw'), 'Jaw', -8, 2, ['stunned', 'mute'], 114, bw(2, 5)),
  loc('knee', tk('Knee'), 'Knee', -8, 1, ['stunned', 'knockdown', 'slowed', 'winded'], 114, { stun: { test: 'composure', threshold: 2, ini: 10 }, limb: 'leg' }),
  loc('neck', tk('Neck'), 'Neck', -8, 10, ['stunned', 'bleedout'], 114, bw(3, 10)),
  loc('shin', tk('Shin'), 'Shin', -6, 2, ['knockdown', 'slowed', 'winded'], 114, { limb: 'leg' }),
  loc('shoulder', tk('Shoulder / Upper Arm'), 'Shoulder / Upper Arm', -6, 3, ['stunned', 'oneArm', 'weakSide'], 114, { ...bw(1, 5), weakSide: 2, limb: 'arm' }),
  loc('sternum', tk('Sternum'), 'Sternum', -10, 10, ['stunned', 'fatigued', 'winded'], 114, bw(3, 10)),
  loc('thigh', tk('Thigh'), 'Thigh', -6, 3, ['slowed', 'winded'], 115, { limb: 'leg' }),
];
export const HIT_LOCATION_BY_ID: Record<string, HitLocationDef> = Object.fromEntries(HIT_LOCATIONS.map((l) => [l.id, l]));
/** Names (UI keys) and rules of the location effects (Run & Gun p. 112-115). */
export const HIT_EFFECTS: Record<HitEffectId, { name: string; note: string }> = {
  stunned: { name: tk('Stunned'), note: tk('Resistance test, or lose Initiative.') },
  slowed: { name: tk('Slowed'), note: tk('Walk and Run rates halved, no Sprint.') },
  winded: { name: tk('Winded'), note: tk('No Complex Action for DV Combat Turns.') },
  deafened: { name: tk('Deafened'), note: tk('One ear: −2 on hearing tests; both ears: −4 on all actions, DV Combat Turns.') },
  blinded: { name: tk('Blinded'), note: tk('One eye: −4 on actions that need sight; both eyes: −8 on all actions, DV Combat Turns.') },
  brokenGrip: { name: tk('Broken Grip'), note: tk('Drops what it holds in that hand, −1 on Subduing and Clinch, DV Combat Turns.') },
  weakSide: { name: tk('Weak Side'), note: tk('Penalty on melee defense tests while the arm is hurt.') },
  nauseous: { name: tk('Nauseous'), note: tk('BOD + WIL (4): a Combat Turn of vomiting (−4 on all actions) per missing hit.') },
  buckled: { name: tk('Buckled'), note: tk('BOD (DV) test or down for DV − hits Combat Turns.') },
  slowDeath: { name: tk('Slow Death'), note: tk('Physical damage from a piercing weapon: internal bleeding, 2S every minute until treated.') },
  knockdown: { name: tk('Knockdown'), note: tk('STR + AGI (DV + 3) test or prone.') },
  mute: { name: tk('Unable to Speak'), note: tk('Gibberish for DV hours.') },
  bleedout: { name: tk('Bleedout'), note: tk('1P for every action but First Aid until treated.') },
  oneArm: { name: tk('One-Armed Bandit'), note: tk('The arm is useless for DV Combat Turns, −6 dice until healed.') },
  fatigued: { name: tk('Fatigued'), note: tk('Body alone resists Stun damage equal to half the DV.') },
};
/** The effects a Specific Target hit buys: one per net hit after the first, in the attacker's order (unknown / repeated ones dropped). */
export function hitEffectsFor(location: HitLocationDef | null | undefined, wanted: readonly string[] | null | undefined, net: number): HitEffectId[] {
  if (!location) return [];
  const order = [...new Set([...(wanted || []).filter((e) => (location.effects as string[]).includes(e)), ...location.effects])] as HitEffectId[];
  return order.slice(0, Math.max(0, num(net) - 1));
}
/** The DV of a Specific Target hit: the base DV, capped by the location (Run & Gun p. 112: net hits do not add DV). */
export const locationDv = (dv: number, location: HitLocationDef): number => Math.max(0, Math.min(num(dv), location.dvLimit));

/**
 * Techniques that lower one called shot's penalty by 1 (Run & Gun p. 135-141, Chummer martialarts.xml names, English and
 * French). locations: Specific Target only at those; hold: Reversal only against that hold.
 */
export const CALLED_SHOT_EASE: Array<{ shot: CalledShotId; techniques: string[]; locations?: string[] | 'limbs'; hold?: 'subdue'; page: number }> = [
  { shot: 'break-weapon', techniques: ['Broken Fang', 'Croc Brisé'], page: 135 },
  { shot: 'specific', techniques: ['Dim Mak'], locations: 'limbs', page: 137 },
  { shot: 'reversal', techniques: ['Defiant Dance', 'Dance provocante'], hold: 'subdue', page: 137 },
  { shot: 'entanglement', techniques: ['Grasping Vines'], page: 137 },
  { shot: 'blast-out', techniques: ['Hammerfist', 'Marteau-poing'], page: 138 },
  { shot: 'knock-down', techniques: ['Jiao Di (Knock Down)', 'Jiao Di (Étourdissement)'], page: 138 },
  { shot: 'disarm', techniques: ['Releasing Talons', 'Serres d\'enlèvement'], page: 139 },
  { shot: 'dirty-trick', techniques: ['Randori (Dirty Trick)', 'Randori (Coup bas)'], page: 140 },
  { shot: 'vitals', techniques: ['Randori (Vitals)', 'Randori (Organes vitaux)'], page: 140 },
  { shot: 'specific', techniques: ['Randori (Specific Location)'], locations: ['eye'], page: 140 },
  { shot: 'harder-knock', techniques: ['Thunder Strike', 'Frappe éclair'], page: 141 },
  { shot: 'split-damage', techniques: ['Silken Storm', 'Tempête soyeuse'], page: 140 },
  { shot: 'pin', techniques: ['Soaring Shackles', 'Entraves étincelantes'], page: 141 },
  { shot: 'trick-shot', techniques: ['Tricking', 'Triche'], page: 141 },
  { shot: 'feint', techniques: ['Two-Headed Snake', 'Serpent à deux mains'], page: 141 },
];
/**
 * Dice lines of a called shot for this attacker: the shot's (or the location's) modifier, then each technique that lowers it
 * (+1, never above 0). location: Specific Target's; holdKind: the hold a Reversal breaks.
 */
/**
 * Qualities that lower the penalty of called shots with a ranged weapon: Sharpshooter (Run & Gun p. 127: −2) and Strive For
 * Perfection (Assassin's Primer p. 17: −2 instead of −4). One applies (the better), never past the shot's penalty.
 */
export const CALLED_SHOT_QUALITIES: Array<{ label: string; ease: number; unlock: string[]; unlockIds: string[] }> = [
  { label: tk('Sharpshooter'), ease: 2, unlock: ['Sharpshooter', 'Tireur d’élite', "Tireur d'élite"], unlockIds: ['1675810d-0f77-42f9-848a-eaa929cb3a20'] },
  { label: tk('Strive For Perfection'), ease: 2, unlock: ['Strive For Perfection', 'Recherche de la perfection'], unlockIds: ['03d5c621-7883-492e-988b-5aafdebc855d'] },
];
/** Sharpshooter (Run & Gun p. 127): −1 die on every other ranged attack (one without a called shot). null when it does not apply. */
export function sharpshooterLine(actor: ActorLike | null | undefined, o: { ranged: boolean; called: boolean }): { label: string; value: number } | null {
  if (!o.ranged || o.called || !isUnlocked(CALLED_SHOT_QUALITIES[0], actor)) return null;
  return { label: CALLED_SHOT_QUALITIES[0].label, value: -1 };
}

export function calledShotLines(def: CalledShotDef, actor: ActorLike | null | undefined, o: { location?: HitLocationDef | null; holdKind?: string | null; ranged?: boolean } = {}): Array<{ label: string; value: number; technique?: boolean; quality?: boolean }> {
  const base = def.location && o.location ? o.location.mod : def.mod;
  // One dictionary key per roll line (sheet/common.tsx rollBreakdown translates it): the location's name for a Specific Target.
  const lines: Array<{ label: string; value: number; technique?: boolean; quality?: boolean }> = [{ label: def.location && o.location ? o.location.name : def.name, value: base }];
  const names = unlockNames(actor);
  let ease = 0;
  for (const e of CALLED_SHOT_EASE) {
    if (e.shot !== def.id || ease >= -base) continue;
    if (e.locations && !(o.location && (e.locations === 'limbs' ? !!o.location.limb : e.locations.includes(o.location.id)))) continue;
    if (e.hold && o.holdKind !== e.hold) continue;
    const known = e.techniques.find((t) => names.has(norm(t)));
    if (!known) continue;
    ease += 1;
    lines.push({ label: e.techniques[0], value: 1, technique: true });
  }
  if (o.ranged && base < 0) {
    const q = CALLED_SHOT_QUALITIES.filter((x) => isUnlocked(x, actor, names)).sort((a, b) => b.ease - a.ease)[0];
    const v = q ? Math.min(q.ease, -base - ease) : 0;
    if (q && v > 0) lines.push({ label: q.label, value: v, quality: true });
  }
  return lines;
}

/** Break Weapon (Run & Gun p. 111): the weapon is Heavy Material (SR5 p. 197) and the Accuracy floor. */
export const WEAPON_BARRIER = { structure: 6, armor: 8 } as const;
export const BREAK_ACCURACY_FLOOR = 3;
/** What a Break Weapon can still damage on this weapon: its Accuracy (above 3), its Reach (above 0). */
export function breakableStats(w: { accuracy?: number | string | null; reach?: number | null } | null | undefined): { accuracy: boolean; reach: boolean } {
  const acc = weaponBaseAccuracy(w);
  return { accuracy: acc !== null && acc > BREAK_ACCURACY_FLOOR, reach: num(w?.reach) > 0 };
}
/** A weapon's base Accuracy as a number (« 6 », « 6(7) »), null when it has none (« Physical »). */
export function weaponBaseAccuracy(w: { accuracy?: number | string | null } | null | undefined): number | null {
  const n = parseInt(String(w?.accuracy ?? ''), 10);
  return Number.isFinite(n) ? n : null;
}

/** Escape test of a hold (Run & Gun p. 111-120): Unarmed Combat + STR (Complex) — Entanglement: Escape Artist + AGI (Complex); Pin: BOD + STR (Simple). */
// ---------------------------------------------------------------------------------------------------------------------
// Multiple Attacks (SR5 p. 196, Run & Gun p. 139): a Free Action; the pool, every modifier and Edge counted, is split as evenly
// as possible between the attacks, at most half the combat skill (rounded down). Multiple Opponent Combat adds 1 die against
// 2-3 opponents, 2 against 4+, before the split.
// ---------------------------------------------------------------------------------------------------------------------
/** The most attacks in one Action Phase: half the combat skill. */
export const maxMultipleAttacks = (skillRating: number): number => Math.floor(Math.max(0, num(skillRating)) / 2);
/** Dice of attack `index` (0-based) out of `of` from a pool of `total`: as even as possible, the first ones get the odd dice. */
export const splitPool = (total: number, of: number, index: number): number => {
  const n = Math.max(1, Math.round(num(of)));
  const t = Math.max(0, Math.round(num(total)));
  return Math.floor(t / n) + (index < t % n ? 1 : 0);
};
/** Special actions that can be split between targets (others take their own action: Run & Gun p. 139). */
export const MULTI_ATTACK_ACTIONS = ['charge', 'herding'];
/** Multiple Opponent Combat (Run & Gun p. 139): +1 die against 2-3 opponents, +2 against 4 or more. */
export function multipleOpponentBonus(actor: ActorLike | null | undefined, opponents: number): number {
  if (opponents < 2 || !unlockNames(actor).has(norm('Multiple Opponent Combat')) && !unlockNames(actor).has(norm('Attaque de plusieurs opposants'))) return 0;
  return opponents >= 4 ? 2 : 1;
}

// ---------------------------------------------------------------------------------------------------------------------
// Push, Shove, Sacrifice Move, Throw Person, Sacrifice Throw (Run & Gun p. 123-125)
// ---------------------------------------------------------------------------------------------------------------------
/** How far a thrown character flies: the net hits (Sacrifice Throw: 1 + net hits), at most STR − its BOD meters (0: less than a meter). */
export const throwDistance = (net: number, str: number, bod: number, sacrifice = false): number =>
  Math.max(0, Math.min(num(net) + (sacrifice ? 1 : 0), num(str) - num(bod)));
/** Rooted Tree (Run & Gun p. 140): +1 to the Physical limit against Push, Shove and Sacrifice Move. */
export const rootedTree = (actor: ActorLike | null | undefined): number => (['Rooted Tree', 'Enracinement'].some((n) => unlockNames(actor).has(norm(n))) ? 1 : 0);
/** Yielding Force (Throw) (Run & Gun p. 141): +1 die to Throw Person and Sacrifice Throw. */
export const yieldingForceThrow = (actor: ActorLike | null | undefined): number =>
  (['Yielding Force (Throw)', 'Force de rupture (Projection)'].some((n) => unlockNames(actor).has(norm(n))) ? 1 : 0);

/**
 * Where a character pushed or thrown `cells` away from `from` stops: cell by cell along the line from `from` through `at`,
 * before a wall (tiles and segment walls, `canStep`) or an occupied cell. Same cell: pushed east.
 */
export function pushLanding(map: Parameters<typeof canStep>[0], from: Point, at: Point, cells: number, occupied: (p: Point) => boolean = () => false): Point {
  let dx = at.x - from.x, dy = at.y - from.y;
  if (!dx && !dy) dx = 1;
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  const ux = dx / m, uy = dy / m;
  const grid = buildGrid(map);
  let cur = { x: Math.round(at.x), y: Math.round(at.y) };
  for (let k = 1; k <= Math.max(0, Math.round(cells)); k++) {
    const next = { x: Math.round(at.x + ux * k), y: Math.round(at.y + uy * k) };
    if ((next.x === cur.x && next.y === cur.y)) continue;
    if (!canStep(map, cur, next, grid) || occupied(next)) break;
    cur = next;
  }
  return cur;
}

export function escapeTestOf(kind: string | null | undefined): { attr: AttrKey; attr2?: AttrKey; skillId?: string; type: 'simple' | 'complex'; source: string; page: number } {
  if (kind === 'entangle') return { attr: 'AGI', skillId: 'escape_artist', type: 'complex', source: 'RG', page: 111 };
  if (kind === 'pin') return { attr: 'BOD', attr2: 'STR', type: 'simple', source: 'RG', page: 112 };
  return { attr: 'STR', skillId: 'unarmed_combat', type: 'complex', source: 'RG', page: 120 };
}

/** Knock Down / Subduing (SR5 p. 195): STR + net hits must exceed the defender's Physical limit. */
export const beatsPhysicalLimit = (str: number, net: number, physicalLimit: number): boolean => num(str) + num(net) > num(physicalLimit);

/**
 * Knockdown after damage (SR5 p. 194): more boxes (Stun or Physical) from one attack than the Physical limit, or 10+ boxes,
 * knock the target down. Gel rounds lower the Physical limit by 2 for this check (SR5 p. 434).
 */
export function knockedDown(boxes: number, physicalLimit: number, { gel = false }: { gel?: boolean } = {}): boolean {
  const n = num(boxes);
  if (n <= 0) return false;
  return n >= 10 || n > num(physicalLimit) - (gel ? 2 : 0);
}

/** Gel rounds loaded (SR5 p. 434, « Gel Rounds »): the ammunition's name. */
export const isGelAmmo = (ammo: { name?: string; nameFr?: string } | string | null | undefined): boolean =>
  /\bgel\b/.test(norm(typeof ammo === 'string' ? ammo : [ammo?.name, ammo?.nameFr].filter(Boolean).join(' ')));

/** Splitting the Damage (SR5 p. 196): needs armor above the attack's AP (as a positive number). */
export const canSplitDamage = (armor: number, ap: number): boolean => num(armor) > Math.abs(Math.min(0, num(ap)));
/**
 * Boxes per track after Splitting the Damage (SR5 p. 196): half Physical, half Stun, the odd box to Stun; a modified DV under the
 * modified armor: half the damage (rounded up), all Stun.
 */
export function splitDamage(boxes: number, modifiedDv: number, modifiedArmor: number): { P: number; S: number } {
  const n = Math.max(0, num(boxes));
  if (num(modifiedDv) < num(modifiedArmor)) return { P: 0, S: Math.ceil(n / 2) };
  const P = Math.floor(n / 2);
  return { P, S: n - P };
}

/** Grapple helpers (attacks.holds, Run & Gun p. 119-120). */
type HoldLike = { holderId: string; heldId: string; kind: string; net: number; id: string };
/** A grapple between two people (Subduing, Clinch): one per held character; Entanglement and Pin are restraints beside it. */
export const isGrapple = (h: { kind: string } | null | undefined): boolean => h?.kind === 'subdue' || h?.kind === 'clinch';
/** The hold on this character (subdued / clinched first, else entangled / pinned), if any. */
export const holdOn = <H extends HoldLike>(holds: H[] | null | undefined, heldId: string | null | undefined): H | null =>
  (holds || []).find((h) => h.heldId === heldId && isGrapple(h)) || (holds || []).find((h) => h.heldId === heldId) || null;
/** Every hold on this character. */
export const holdsOn = <H extends HoldLike>(holds: H[] | null | undefined, heldId: string | null | undefined): H[] => (holds || []).filter((h) => h.heldId === heldId);
/** The grapple of `holderId` on `heldId`, if any: Superior Position (+2 dice, Run & Gun p. 119). */
export const holdBy = <H extends HoldLike>(holds: H[] | null | undefined, holderId: string | null | undefined, heldId: string | null | undefined): H | null =>
  (holds || []).find((h) => h.holderId === holderId && h.heldId === heldId && isGrapple(h)) || null;
export const SUPERIOR_POSITION = 2;
/** Token status of a subdued character (stored French value, « restrained »). */
export const SUBDUED_STATUS = 'entravé';

// ---------------------------------------------------------------------------------------------------------------------
// Action economy (SR5 p. 163-167): in their Action Phase a character takes 2 Simple Actions or 1 Complex Action, and
// one Free Action at any point of the Initiative Pass; only one attack action per Action Phase. Interrupt actions cost
// initiative instead (spendInitiative). The tracker counts what each participant used this pass.
// ---------------------------------------------------------------------------------------------------------------------
/** A common action of the Combat Actions list, offered by the tracker's « + Action » menu. */
export interface PhaseActionDef {
  id: string;
  name: string;
  type: 'free' | 'simple' | 'complex';
  attack?: boolean;
  source: string;
  page: number;
}
const pa = (id: string, name: string, type: PhaseActionDef['type'], page: number, attack = false): PhaseActionDef => ({ id, name, type, page, source: 'SR5', ...(attack ? { attack } : {}) });
export const PHASE_ACTIONS: PhaseActionDef[] = [
  pa('call-shot', tk('Call a shot'), 'free', 163),
  pa('linked-mode', tk('Change linked device mode'), 'free', 163),
  pa('drop-object', tk('Drop object'), 'free', 163),
  pa('drop-prone', tk('Drop prone'), 'free', 164),
  pa('eject-clip', tk('Eject smartgun clip'), 'free', 164),
  pa('gesture', tk('Gesture'), 'free', 164),
  pa('multiple-attacks', tk('Multiple attacks'), 'free', 164),
  pa('run', tk('move::Run'), 'free', 164),
  pa('speak', tk('Speak / text a phrase'), 'free', 164),
  pa('activate-focus', tk('Activate focus'), 'simple', 164),
  pa('call-spirit', tk('Call spirit'), 'simple', 164),
  pa('device-mode', tk('Change device mode'), 'simple', 164),
  pa('gun-mode', tk('Change gun mode'), 'simple', 165),
  pa('command-spirit', tk('Command spirit'), 'simple', 165),
  pa('dismiss-spirit', tk('Dismiss spirit'), 'simple', 165),
  pa('fire-simple', tk('Fire weapon (SS, SA, BF, FA)'), 'simple', 165, true),
  pa('insert-clip', tk('Insert clip'), 'simple', 165),
  pa('observe', tk('Observe in detail'), 'simple', 165),
  pa('pick-up', tk('Pick up / put down object'), 'simple', 165),
  pa('quick-draw', tk('Quick draw'), 'simple', 165, true),
  pa('ready-weapon', tk('Ready weapon'), 'simple', 165),
  pa('reckless-spell', tk('Reckless spellcasting'), 'simple', 165, true),
  pa('remove-clip', tk('Remove clip'), 'simple', 166),
  pa('shift-perception', tk('Shift perception'), 'simple', 166),
  pa('stand-up', tk('Stand up'), 'simple', 166),
  pa('take-aim', tk('Take aim'), 'simple', 166),
  pa('take-cover', tk('Take cover'), 'simple', 166),
  pa('throw', tk('Throw weapon'), 'simple', 166, true),
  pa('simple-device', tk('Use simple device'), 'simple', 166),
  pa('astral-projection', tk('Astral projection'), 'complex', 167),
  pa('banish', tk('Banish spirit'), 'complex', 167),
  pa('cast-spell', tk('Cast spell'), 'complex', 167, true),
  pa('fire-complex', tk('Fire weapon (LB, SA burst, FA)'), 'complex', 167, true),
  pa('fire-mounted', tk('Fire mounted or vehicle weapon'), 'complex', 167, true),
  pa('melee', tk('Melee attack'), 'complex', 167, true),
  pa('matrix-action', tk('Matrix action'), 'complex', 167),
  pa('reload', tk('Reload firearm'), 'complex', 167),
  pa('jump-in', tk('Rigger jump in'), 'complex', 167),
  pa('sprint', tk('Sprint'), 'complex', 167),
  pa('summon', tk('Summon spirit'), 'complex', 167),
  pa('use-skill', tk('Use skill'), 'complex', 167),
];
export const PHASE_ACTION_BY_ID: Record<string, PhaseActionDef> = Object.fromEntries(PHASE_ACTIONS.map((a) => [a.id, a]));
/** Category labels (short, for the counter and the menu). */
export const PHASE_ACTION_TYPES: Record<PhaseActionType, string> = { free: tk('action::Free'), simple: tk('action::Simple'), complex: tk('action::Complex'), interrupt: tk('action::Interrupt') };
/** Interrupt actions paid from the tracker (SR5 p. 190-194): the initiative goes down at once, the defense tests then count them. */
export interface InterruptDef {
  id: 'active-defense' | 'full-defense' | 'intercept';
  name: string;
  ini: number;
  source: string;
  page: number;
}
export const INTERRUPT_ACTIONS: InterruptDef[] = [
  // One Dodge, Parry or Block: the defender picks which on the next defense test.
  { id: 'active-defense', name: tk('Dodge / parry'), ini: 5, source: 'SR5', page: 191 },
  // Or the quality that replaces its Willpower, when better (fullDefenseChoices).
  { id: 'full-defense', name: tk('Full defense'), ini: 10, source: 'SR5', page: 191 },
  { id: 'intercept', name: tk('Intercept'), ini: 5, source: 'SR5', page: 194 },
];
export const INTERRUPT_BY_ID: Record<string, InterruptDef> = Object.fromEntries(INTERRUPT_ACTIONS.map((a) => [a.id, a]));
/** What an Action Phase allows: 1 Free, 2 « slots » (Simple = 1, Complex = 2), 1 attack. */
export const PHASE_LIMITS = { free: 1, slots: 2, attacks: 1 } as const;

export interface PhaseUsage {
  free: number;
  /** Simple = 1, Complex = 2 (out of PHASE_LIMITS.slots). */
  slots: number;
  attacks: number;
}
/** What the actions taken so far in this pass use. */
export function phaseUsage(spent: ReadonlyArray<Pick<SpentAction, 'type' | 'attack'>> | null | undefined): PhaseUsage {
  const u: PhaseUsage = { free: 0, slots: 0, attacks: 0 };
  for (const a of spent || []) {
    if (a.type === 'free') u.free += 1;
    else if (a.type === 'simple') u.slots += 1;
    else if (a.type === 'complex') u.slots += 2;
    if (a.attack) u.attacks += 1;
  }
  return u;
}
/** Would one more action of this type go over the Action Phase? (`null` = it fits.) Returns the reason as a key. */
export function overPhase(usage: PhaseUsage, type: PhaseActionType, attack = false): string | null {
  if (type === 'free' && usage.free >= PHASE_LIMITS.free) return tk('only one Free Action per pass');
  if (type === 'simple' && usage.slots + 1 > PHASE_LIMITS.slots) return tk('no Simple Action left this pass');
  if (type === 'complex' && usage.slots + 2 > PHASE_LIMITS.slots) return tk('a Complex Action needs the whole Action Phase');
  if (attack && usage.attacks >= PHASE_LIMITS.attacks) return tk('only one attack per Action Phase');
  return null;
}
/** Simple / Complex actions still possible this pass, and whether the Free Action is left. */
export function phaseLeft(usage: PhaseUsage): { simple: number; complex: number; free: number } {
  const slots = Math.max(0, PHASE_LIMITS.slots - usage.slots);
  return { simple: slots, complex: Math.floor(slots / 2), free: Math.max(0, PHASE_LIMITS.free - usage.free) };
}
/**
 * Action category of a weapon attack: the fire option's own (SS/SA/BF/FA Simple, SA burst/LB/FA 10/suppressive Complex),
 * a melee attack is Complex, anything else (thrown weapon, grenade, bow shot) Simple.
 */
export function attackActionType({ fireAction, melee }: { fireAction?: string | null; melee?: boolean }): 'simple' | 'complex' {
  if (fireAction === 'simple' || fireAction === 'complex') return fireAction;
  return melee ? 'complex' : 'simple';
}

/**
 * Defense options (interrupts and R&G « Defender » qualities), SR5 p. 190-191 / RG 127. `bonus(actor, ctx)` = dice added;
 * melee: melee attacks only; turn: lasts the rest of the Combat Turn (paid once).
 */
export const DEFENSE_OPTIONS: DefenseOptionDef[] = [
  { id: 'dodge', name: tk('Dodge'), en: 'Dodge', ini: 5, skill: 'gymnastics', source: 'SR5', page: 191 },
  { id: 'parry', name: tk('Parry'), en: 'Parry', ini: 5, melee: true, skill: 'weapon', source: 'SR5', page: 191 },
  { id: 'block', name: tk('Block'), en: 'Block', ini: 5, melee: true, skill: 'unarmed_combat', source: 'SR5', page: 191 },
  { id: 'full', name: tk('Full defense'), en: 'Full Defense', ini: 10, turn: true, attr: 'WIL', source: 'SR5', page: 191 },
  { id: 'agile', name: tk('Agile Defender'), en: 'Agile Defender', ini: 10, turn: true, attr: 'AGI', unlock: ['Agile Defender', 'Défenseur agile'], unlockIds: ['1d0c4278-501d-456f-ab63-69afee6fbf95'], source: 'RG', page: 127 },
  { id: 'acrobatic', name: tk('Acrobatic Defender'), en: 'Acrobatic Defender', ini: 10, turn: true, skill: 'gymnastics', unlock: ['Acrobatic Defender', 'Défenseur acrobatique'], unlockIds: ['5150f4f0-5193-4f02-8914-d70e831e3567'], source: 'RG', page: 127 },
  { id: 'perceptive', name: tk('Perceptive Defender'), en: 'Perceptive Defender', ini: 10, turn: true, skill: 'perception', unlock: ['Perceptive Defender', 'Défenseur perspicace'], unlockIds: ['b5f6d958-2563-431b-a7a4-a9028a9f0277'], source: 'RG', page: 127 },
  // Chummer's French name is « Époustouflant ».
  { id: 'pretty', name: tk('Too Pretty to Hit'), en: 'Too Pretty to Hit', ini: 10, turn: true, attr: 'CHA', unlock: ['Too Pretty to Hit', 'Trop beau pour être touché', 'Époustouflant'], unlockIds: ['0c23861e-36d1-4454-b327-0d8118d02d60'], source: 'RG', page: 127 },
];
/**
 * Full Defense and the Run & Gun qualities that use something else in place of its Willpower (RG 127): one Full Defense
 * per Combat Turn, so these never add up.
 */
export const FULL_DEFENSE_IDS: readonly string[] = ['full', 'agile', 'acrobatic', 'perceptive', 'pretty'];
export const isFullDefense = (id: string | null | undefined): boolean => !!id && FULL_DEFENSE_IDS.includes(id);
export const DEFENSE_BY_ID: Record<string, DefenseOptionDef> = Object.fromEntries(DEFENSE_OPTIONS.map((o) => [o.id, o]));

/** Situational defense modifiers the defender chooses (SR5 p. 189). */
export const DEFENSE_SITUATIONS: DefenseSituationDef[] = [
  { id: 'cover-partial', name: tk('Partial cover'), value: 2 },
  { id: 'cover-good', name: tk('Good cover'), value: 4 },
  { id: 'running', name: tk('Defender running'), value: 2 },
  { id: 'sprinting', name: tk('Defender sprinting'), value: 4 }, // replaces « running » (SR5 p. 162)
  { id: 'prone', name: tk('Defender prone'), value: -2 },
  { id: 'in-melee', name: tk('In melee, targeted at range'), value: -3, ranged: true },
  { id: 'vehicle', name: tk('Inside a moving vehicle'), value: 3 },
  // Shot at from outside while aboard (SR5 p. 205): Good Cover +4 and −2 cramped; the vehicle's Armor adds to the soak.
  { id: 'passenger', name: tk('Passenger in a vehicle'), value: 2 },
];
/** Situations a known passenger's own lines replace (no double cover). */
export const PASSENGER_REPLACES = new Set(['cover-partial', 'cover-good', 'vehicle', 'passenger']);
export const SITUATION_BY_ID: Record<string, DefenseSituationDef> = Object.fromEntries(DEFENSE_SITUATIONS.map((o) => [o.id, o]));

/** Token status set by a Take Cover action (SR5 p. 166), cleared when the token moves. */
export const IN_COVER_STATUS = 'à couvert';
/** Token status of a prone character. */
export const PRONE_STATUS = 'à terre';
/**
 * Default cover situation of a defense (SR5 p. 189-190), from the cover the map gives (`atk.cover`, shared/vision.ts coverBetween):
 * partial / good cover counts when the defender took cover (token status « à couvert », Take Cover action); a prone target at
 * 20 m or more needs no Take Cover. null: no cover situation by default (the defender may still tick one).
 */
export function coverSituation(cover: Pick<AttackCover, 'level' | 'reason'> | null | undefined, tokenStatus: readonly string[] | null | undefined): 'cover-partial' | 'cover-good' | null {
  if (!cover || cover.level === 'none') return null;
  if (cover.reason !== 'prone' && !(tokenStatus || []).includes(IN_COVER_STATUS)) return null;
  return cover.level === 'good' ? 'cover-good' : 'cover-partial';
}

/**
 * Is the defender's « prone » situation ticked by default (SR5 p. 190)? −2 against melee attacks, and ranged ones from 5 m or less.
 */
export function proneSituation(kind: string | null | undefined, tokenStatus: readonly string[] | null | undefined, meters: number | null | undefined): boolean {
  if (!(tokenStatus || []).includes(PRONE_STATUS)) return false;
  return kind === 'melee' || (kind === 'ranged' && typeof meters === 'number' && meters <= 5);
}

/** Names an actor has that may unlock an action: qualities, adept powers, martial arts and their techniques (French, English, notes « Agile Defender · RG 127 »). */
export function unlockNames(actor: ActorLike | null | undefined): Set<string> {
  const out = new Set<string>();
  const add = (v: unknown) => {
    const n = norm(v);
    if (n) out.add(n);
  };
  const addItem = (it: { name?: string; nameFr?: string; nameEn?: string; notes?: string; catalogId?: string } | null | undefined) => {
    if (!it) return;
    if (it.catalogId) out.add(`id:${it.catalogId}`);
    add(it.name);
    add(it.nameFr);
    add(it.nameEn);
    if (it.notes) add(String(it.notes).split(/\s+[·|]\s+/)[0]);
  };
  for (const q of actor?.qualities || []) addItem(q);
  for (const p of actor?.powers || []) addItem(p);
  for (const m of actor?.martialArts || []) {
    addItem(m);
    for (const tq of m.techniques || []) addItem(tq);
  }
  return out;
}

/** Is this action / defense option available to the actor (no unlock needed, or a matching technique / quality)? */
export function isUnlocked(
  def: { unlock?: string[]; unlockIds?: string[]; martialArt?: boolean } | null | undefined,
  actor: ActorLike | null | undefined,
  names: Set<string> | null = null,
): boolean {
  if (def?.martialArt && !knowsMartialArt(actor)) return false;
  if (!def?.unlock?.length && !def?.unlockIds?.length) return true;
  const have = names || unlockNames(actor);
  return (def.unlock || []).some((u) => have.has(norm(u))) || (def.unlockIds || []).some((id) => have.has(`id:${id}`));
}

/** Actions usable with this weapon (kind / fire mode), unlocked ones first. allowLocked: the GM sees every action. */
export function actionsForWeapon(
  actor: ActorLike | null | undefined,
  w: WeaponLike | null | undefined,
  { allowLocked = false, fireIds = null }: { allowLocked?: boolean; fireIds?: string[] | null } = {},
): Array<CombatActionDef & { locked: boolean }> {
  const names = unlockNames(actor);
  const melee = w?.kind === 'melee';
  return COMBAT_ACTIONS.filter((a) => {
    if (a.kind === 'test') return false;
    if (a.kind === 'melee' && !melee) return false;
    if (a.kind === 'ranged' && melee) return false;
    if (a.fire && fireIds && !fireIds.includes(a.fire)) return false;
    if (a.unarmed && w?.skill !== 'unarmed_combat') return false; // Push, Shove, throws (Run & Gun p. 123-125)
    return allowLocked || isUnlocked(a, actor, names);
  }).map((a) => ({ ...a, locked: !isUnlocked(a, actor, names) }));
}

/** Special actions an actor has unlocked (techniques / qualities): shown on the sheet's Combat tab. */
export function unlockedActions(actor: ActorLike | null | undefined): { actions: CombatActionDef[]; defenses: DefenseOptionDef[] } {
  const names = unlockNames(actor);
  return {
    actions: COMBAT_ACTIONS.filter((a) => a.unlock?.length && isUnlocked(a, actor, names)),
    defenses: DEFENSE_OPTIONS.filter((o) => o.unlock?.length && isUnlocked(o, actor, names)),
  };
}

// ---------------------------------------------------------------------------
// Defense pool (shared preview / server)
// ---------------------------------------------------------------------------
const skillRating = (actor: ActorLike | null | undefined, id: string | undefined): number => num((actor?.skills || []).find((s) => s && s.id === id)?.rating, 0);
/** Best ready melee weapon of the defender (parry skill, reach). */
export function bestMeleeWeapon(actor: ActorLike | null | undefined): Weapon | null {
  let best: { w: Weapon; rating: number } | null = null;
  for (const w of actor?.weapons || []) {
    if (!w || w.kind !== 'melee' || w.equipped === false) continue;
    const r = skillRating(actor, w.skill);
    if (!best || r > best.rating || (r === best.rating && num(w.reach) > num(best.w.reach))) best = { w, rating: r };
  }
  return best?.w || null;
}
/** Natural reach: trolls +1 (SR5 p. 184). */
export const metatypeReach = (actor: ActorLike | null | undefined): number => (/troll/i.test(String(actor?.metatype || '')) ? 1 : 0);

/** Dice a defense option adds for this actor (attribute, skill, or the best ready melee weapon's skill for Parry). */
export function defenseOptionValue(actor: ActorLike | null | undefined, o: DefenseOptionDef): number {
  if (o.attr) return attr(actor, o.attr);
  if (o.skill === 'weapon') {
    const w = bestMeleeWeapon(actor);
    return w ? skillRating(actor, w.skill) : 0;
  }
  return skillRating(actor, o.skill);
}
/** The active defense (Dodge, or Parry / Block against melee) that adds the most dice. */
export function bestActiveDefense(actor: ActorLike | null | undefined, melee: boolean): DefenseOptionDef {
  return DEFENSE_OPTIONS.filter((o) => !o.turn && (melee || !o.melee)).sort((a, b) => defenseOptionValue(actor, b) - defenseOptionValue(actor, a))[0];
}
/** Pool line label of a Full Defense variant the sheet sends (the server recomputes it, `playerBonus`): « WIL » or the quality's English name. */
export const fullDefenseLabel = (o: DefenseOptionDef): string => (o.id === 'full' ? 'WIL' : o.en);
/**
 * Full Defense variants this actor can use (Willpower, plus Agile Defender, Too Pretty to Hit… when the quality is there),
 * best first; on a tie plain Full Defense comes first.
 */
export function fullDefenseChoices(actor: ActorLike | null | undefined): Array<{ def: DefenseOptionDef; value: number }> {
  const names = unlockNames(actor);
  return DEFENSE_OPTIONS.filter((o) => isFullDefense(o.id) && isUnlocked(o, actor, names))
    .map((def) => ({ def, value: defenseOptionValue(actor, def) }))
    .sort((a, b) => b.value - a.value || FULL_DEFENSE_IDS.indexOf(a.def.id) - FULL_DEFENSE_IDS.indexOf(b.def.id));
}

/**
 * Dice lines of a defense test besides REA + INT (the roll adds wounds and gear modifiers itself).
 * attack: { kind: 'melee'|'ranged'|'blast', defenseMod, actionDefense, reach }; opts: { options: [ids], situations: [ids], prior: n,
 * turnBoosts: [ids already paid this turn], prepaid: n (Dodge / Parry / Block paid from the tracker) }. Returns { lines: [{ label,
 * value, key }], ini, paid: [ids paying initiative], usedPrepaid }.
 */
export function defenseLines(
  actor: ActorLike | null | undefined,
  attack: DefenseAttack | null | undefined,
  opts: DefenseLineOptions = {},
): { lines: DefenseLine[]; ini: number; paid: string[]; usedPrepaid: boolean } {
  const lines: DefenseLine[] = [];
  let usedPrepaid = false;
  let ini = 0;
  const paid: string[] = [];
  const melee = attack?.kind === 'melee';
  const names = unlockNames(actor);
  const chosen = new Set([...(opts.options || []), ...(opts.turnBoosts || [])]);
  const boosts = new Set(opts.turnBoosts || []);
  // One Full Defense per turn: the variant already paid this turn, else the best one ticked (Agile Defender… replace
  // Willpower, they never add to it).
  const fullPaid = DEFENSE_OPTIONS.find((o) => isFullDefense(o.id) && boosts.has(o.id) && isUnlocked(o, actor, names));
  const fullTicked = DEFENSE_OPTIONS.filter((o) => isFullDefense(o.id) && chosen.has(o.id) && isUnlocked(o, actor, names))
    .sort((a, b) => defenseOptionValue(actor, b) - defenseOptionValue(actor, a))[0];
  const fullId = (fullPaid || fullTicked)?.id;
  // Only one active defense (dodge / parry / block) per attack.
  let active = false;
  for (const o of DEFENSE_OPTIONS) {
    if (!chosen.has(o.id)) continue;
    if (o.melee && !melee) continue;
    if (!isUnlocked(o, actor, names)) continue;
    if (isFullDefense(o.id) && o.id !== fullId) continue;
    if (!o.turn) {
      if (active) continue;
      active = true;
    }
    const v = defenseOptionValue(actor, o);
    lines.push({ label: o.name, value: v, key: o.id });
    if (!o.turn && num(opts.prepaid) > 0) usedPrepaid = true;
    else if (!boosts.has(o.id)) {
      ini += o.ini;
      paid.push(o.id);
    }
  }
  if (num(attack?.defenseMod)) lines.push({ label: attack!.defenseLabel || tk('fire mode'), value: num(attack!.defenseMod), key: 'fire' });
  if (num(attack?.actionDefense)) lines.push({ label: attack!.actionName || tk('action'), value: num(attack!.actionDefense), key: 'action' });
  // A Feint the attacker landed before (Run & Gun p. 111-112), a pinned defender (p. 112), a Weak Side against melee (p. 113-114).
  if (num(attack?.feint)) lines.push({ label: tk('Feint'), value: -Math.abs(num(attack!.feint)), key: 'feint' });
  if (opts.pinned) lines.push({ label: tk('Pinned'), value: -2, key: 'pinned' });
  if (melee) {
    const weak = Math.min(0, ...(actor?.afflictions || []).filter((a) => a?.kind === 'weakSide').map((a) => num(a.value)));
    if (weak) lines.push({ label: tk('Weak Side'), value: weak, key: 'weakSide' });
  }
  if (attack?.kind === 'blast') lines.push({ label: tk('Area-effect attack'), value: -2, key: 'area' });
  if (melee) {
    const myW = bestMeleeWeapon(actor);
    const diff = num(myW?.reach) + metatypeReach(actor) - num(attack?.reach);
    if (diff) lines.push({ label: tk('reach difference'), value: diff, key: 'reach' });
  }
  // Someone the app knows is aboard: Good Cover +4, moving +3, cramped −2 (SR5 p. 189, 205), instead of the cover ticks.
  const aboard = attack?.passenger && !attack.passenger.manual ? attack.passenger : null;
  if (aboard) for (const l of passengerDefenseLines(aboard.moving)) lines.push({ label: l.label, value: l.value, key: `passenger-${l.value}` });
  for (const id of opts.situations || []) {
    const s = SITUATION_BY_ID[id];
    if (!s || (s.ranged && melee)) continue;
    if (id === 'running' && opts.situations!.includes('sprinting')) continue;
    if (aboard && PASSENGER_REPLACES.has(id)) continue;
    lines.push({ label: s.name, value: s.value, key: id });
  }
  if (num(opts.prior) > 0) lines.push({ label: tk('previous defenses this turn'), value: -num(opts.prior), key: 'prior' });
  return { lines: lines.filter((l) => l.value), ini, paid, usedPrepaid };
}

/** Damage type after soak: Physical becomes Stun when the modified DV is lower than the modified armor (SR5 p. 168). */
export function finalDamageType(type: DamageType | string, modifiedDv: number, modifiedArmor: number): DamageType {
  if (type === 'S') return 'S';
  return modifiedDv < modifiedArmor ? 'S' : 'P';
}
