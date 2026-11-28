// Healing and recovery rules (SR5 pp. 205-209), shared by the server (server/modules/34-heal.ts, the authority) and the sheet
// (client/modules/sheet/HealDialog.tsx). Pure: no Node / DOM APIs. Book references are in docs/rules/healing.md.
import type { RecoveryRoll, Treatment } from './types.ts';

/** Marker for the i18n checker: English keys stored as data, translated by the client. */
const tk = (s: string): string => s;

/** A named dice pool line (trusted by performRoll as `internal.bonus`). */
export interface HealLine {
  label: string;
  value: number;
}

/** Healing Modifiers table, conditions row (SR5 p. 208). */
export const HEAL_CONDITIONS = { good: 0, average: -1, poor: -2, bad: -3, terrible: -4 } as const;
export type HealCondition = keyof typeof HEAL_CONDITIONS;
export const HEAL_CONDITION_LABELS: Record<HealCondition, string> = {
  good: tk('Good conditions'), average: tk('Average conditions'), poor: tk('Poor conditions'), bad: tk('Bad conditions'), terrible: tk('Terrible conditions'),
};
export const isHealCondition = (v: unknown): v is HealCondition => typeof v === 'string' && Object.hasOwn(HEAL_CONDITIONS, v);

export type HealSupplies = 'kit' | 'improvised' | 'none';

/** Thresholds: First Aid (SR5 p. 205), stabilization (SR5 p. 209). */
export const FIRST_AID_THRESHOLD = 2;
export const STABILIZE_THRESHOLD = 3;
/** One Combat Turn = 3 seconds: a minute is 20 Combat Turns (SR5 p. 49). */
export const TURNS_PER_MINUTE = 20;
/** Savior Medkit nanites work for 5 minutes (CF p. 154). */
export const SAVIOR_TURNS = 5 * TURNS_PER_MINUTE;
/** Maximum Essence of a metahuman (SR5 p. 52). */
export const MAX_ESSENCE = 6;

/** What healingLines needs of the patient. */
export interface HealPatient {
  MAG?: number;
  RES?: number;
  ESS?: number;
}

/**
 * Healing Modifiers table (SR5 p. 208) as trusted pool lines: conditions, supplies, remote treatment, an uncooperative patient,
 * an Awakened or Emerged patient, implants (−1 per 2 full points of Essence lost). Assistance stays a teamwork test (SR5 p. 49).
 */
export function healingLines({ conditions = 'average', supplies = 'kit', remote = false, uncooperative = false, patient = {} }: {
  conditions?: HealCondition | string;
  supplies?: HealSupplies;
  remote?: boolean;
  uncooperative?: boolean;
  patient?: HealPatient;
} = {}): HealLine[] {
  const out: HealLine[] = [];
  const cond = isHealCondition(conditions) ? conditions : 'average';
  if (HEAL_CONDITIONS[cond]) out.push({ label: `conditions ${cond}`, value: HEAL_CONDITIONS[cond] });
  if (supplies === 'none') out.push({ label: 'no supplies', value: -3 });
  else if (supplies === 'improvised') out.push({ label: 'improvised supplies', value: -1 });
  if (remote) out.push({ label: 'remote', value: -2 });
  if (uncooperative) out.push({ label: 'uncooperative', value: -2 });
  if ((Number(patient.MAG) || 0) > 0 || (Number(patient.RES) || 0) > 0) out.push({ label: 'Awakened / Emerged', value: -2 });
  const implants = implantPenalty(patient.ESS);
  if (implants) out.push({ label: 'implants', value: implants });
  return out;
}

/** Implants: −1 per 2 full points of Essence lost (SR5 p. 208). */
export function implantPenalty(ess: unknown): number {
  const e = Number(ess);
  if (!Number.isFinite(e)) return 0;
  return -Math.floor(Math.max(0, MAX_ESSENCE - e) / 2) || 0;
}

/** Health spells (descriptor « Essence »): target Essence − maximum Essence, rounded up (SR5 p. 287). 0 for a full Essence. */
export function essenceSpellModifier(ess: unknown): number {
  const e = Number(ess);
  if (!Number.isFinite(e)) return 0;
  return Math.min(0, Math.ceil(e - MAX_ESSENCE)) || 0;
}

/**
 * Boxes healed by First Aid (SR5 p. 205-206): the net hits, halved (rounded up) through full-body armor, at most the First Aid
 * rating (untrained: the medkit's rating) and the boxes there are.
 */
export function firstAidBoxes(netHits: number, { skill, fullBodyArmor = false, damage = Infinity }: { skill: number; fullBodyArmor?: boolean; damage?: number }): number {
  let n = Math.max(0, Math.floor(netHits));
  if (fullBodyArmor) n = Math.ceil(n / 2);
  return Math.max(0, Math.min(n, Math.max(0, Math.floor(skill)), Math.max(0, damage)));
}

/** Combat Turns between two bleeding boxes: one box every BOD minutes (SR5 p. 209). */
export const bleedInterval = (bod: number): number => Math.max(1, Math.round(bod) || 1) * TURNS_PER_MINUTE;

/** The patient is bleeding out: overflow damage and not stabilized (SR5 p. 209). */
export function isBleedingOut(condition: { overflow?: number } | null | undefined, treatment: Treatment | null | undefined): boolean {
  return (Number(condition?.overflow) || 0) > 0 && !treatment?.stabilized;
}

/** Full-body armor (SR5 p. 206: First Aid boxes halved): an armor named so, English or French. */
export const FULL_BODY_ARMOR = /full[- ]body armou?r|armure int[ée]grale/i;

/** What a test is refused for (null: allowed). English keys. */
export type HealRefusal = string | null;

/** First Aid allowed? (SR5 pp. 205-206, 209). */
export function firstAidRefusal(t: Treatment | null | undefined, { daysNow = 0, bleeding = false, force = false }: { daysNow?: number; bleeding?: boolean; force?: boolean } = {}): HealRefusal {
  if (bleeding) return tk('Bleeding out: stabilize first');
  if (force) return null;
  if (t?.firstAid) return tk('First Aid already given for these wounds');
  if (t?.magicHeal) return tk('Healed by magic: First Aid no longer helps');
  if (t && daysNow > t.day) return tk('Too late for First Aid: the wounds are more than an hour old');
  return null;
}

/** Medicine allowed? (SR5 pp. 207-208): once per set, not in combat. */
export function medicineRefusal(t: Treatment | null | undefined, { inCombat = false }: { inCombat?: boolean } = {}): HealRefusal {
  if (inCombat) return tk('Not in combat');
  if (t?.medicine) return tk('Medicine already given for these wounds');
  return null;
}

/** Stabilization allowed? (SR5 p. 209): overflow damage, not stabilized yet. */
export function stabilizeRefusal(condition: { overflow?: number } | null | undefined, t: Treatment | null | undefined): HealRefusal {
  if (!((Number(condition?.overflow) || 0) > 0)) return tk('Not bleeding out');
  if (t?.stabilized) return tk('Already stabilized');
  return null;
}

/** Condition monitors, as applyDamage fills them. */
export interface Monitors {
  stun: number;
  physical: number;
  overflowMax: number;
}
export interface Tracks {
  stun: number;
  physical: number;
  overflow: number;
}

/** Fill boxes the way applyDamage does (Stun overflows into Physical, Physical into overflow, at most overflowMax + 1). */
export function addBoxes(c: Tracks, n: number, type: 'P' | 'S', m: Monitors): void {
  let toPhysical = 0;
  if (type === 'S') {
    c.stun += n;
    if (c.stun > m.stun) {
      toPhysical = c.stun - m.stun;
      c.stun = m.stun;
    }
  } else toPhysical = n;
  if (toPhysical) {
    c.physical += toPhysical;
    if (c.physical > m.physical) {
      c.overflow += c.physical - m.physical;
      c.physical = m.physical;
    }
  }
  c.overflow = Math.min(c.overflow, m.overflowMax + 1);
}

/** Heal Physical boxes: overflow first (SR5 p. 207), then the Physical track. Returns the boxes healed. */
export function healPhysical(c: Tracks, n: number): number {
  const fromOverflow = Math.min(c.overflow, n);
  c.overflow -= fromOverflow;
  const fromPhysical = Math.min(c.physical, n - fromOverflow);
  c.physical -= fromPhysical;
  return fromOverflow + fromPhysical;
}

/** Inputs of a natural recovery (SR5 p. 207). */
export interface RecoveryInput {
  days: number;
  bod: number;
  wil: number;
  tracks: Tracks;
  monitors: Monitors;
  /** Medicine hits (treatment.medicine.dice). */
  medicineDice?: number;
  /** stat modifiers `stunRecovery` / `physicalRecovery`. */
  stunMod?: number;
  physicalMod?: number;
  /** Days already lost to glitches. */
  skipDays?: number;
}
export interface RecoveryResult {
  tracks: Tracks;
  stunHealed: number;
  physicalHealed: number;
  /** Boxes added by critical glitches. */
  damage: number;
  /** Rest days spent without a roll (glitches). */
  skipped: number;
  /** Days still lost after this rest. */
  skipDays: number;
  rolls: RecoveryRoll[];
  /** Number of rolls made (rolls keeps at most 60). */
  rollCount: number;
}
const MAX_KEPT_ROLLS = 60;

/**
 * Natural recovery, day by day (SR5 p. 207). A day lost to a glitch gives no roll.
 * - Stun > 0: BOD + WIL (+ medicine dice + modifiers), one roll per hour with −1 die per roll (SR5 p. 48 and the p. 207 example),
 *   up to 24 rolls or until Stun is 0; the hits heal Stun; a critical glitch adds 1D3 Stun.
 * - otherwise Physical / overflow: BOD × 2 (+ medicine dice + modifiers), one roll per day, no −1 per roll (the p. 207 example: the
 *   p. 48 rule would leave big wounds unhealable); the hits heal overflow first; a glitch doubles the time (a day lost), a critical
 *   glitch also adds 1D3 Physical.
 * `rng` gives the dice (Math.random in play, loaded dice in tests).
 */
export function recoveryPlan(input: RecoveryInput, rng: () => number = Math.random): RecoveryResult {
  const c: Tracks = { ...input.tracks };
  const m = input.monitors;
  const med = Math.max(0, Math.round(input.medicineDice || 0));
  let skipDays = Math.max(0, Math.round(input.skipDays || 0));
  const days = Math.max(0, Math.min(3650, Math.round(input.days)));
  const d6 = () => 1 + Math.floor(rng() * 6);
  const roll = (pool: number) => {
    const dice = Array.from({ length: Math.max(0, Math.min(100, pool)) }, d6);
    const hits = dice.filter((x) => x >= 5).length;
    const ones = dice.filter((x) => x === 1).length;
    const glitch = dice.length > 0 && ones > dice.length / 2;
    return { hits, glitch, critGlitch: glitch && hits === 0 };
  };
  const d3 = () => Math.ceil(d6() / 2);
  const out: RecoveryResult = { tracks: c, stunHealed: 0, physicalHealed: 0, damage: 0, skipped: 0, skipDays: 0, rolls: [], rollCount: 0 };
  const keep = (r: RecoveryRoll) => {
    out.rollCount++;
    if (out.rolls.length < MAX_KEPT_ROLLS) out.rolls.push(r);
  };
  for (let day = 1; day <= days; day++) {
    if (!c.stun && !c.physical && !c.overflow) break;
    if (skipDays > 0) {
      skipDays--;
      out.skipped++;
      continue;
    }
    if (c.stun > 0) {
      const base = Math.round(input.bod) + Math.round(input.wil) + med + Math.round(input.stunMod || 0);
      for (let i = 0; i < 24 && c.stun > 0; i++) {
        const pool = base - i;
        if (pool <= 0) break;
        const r = roll(pool);
        const healed = Math.min(c.stun, r.hits);
        c.stun -= healed;
        out.stunHealed += healed;
        const rec: RecoveryRoll = { day, track: 'S', pool, hits: r.hits, ...(r.glitch ? { glitch: true } : {}) };
        if (r.critGlitch) {
          const n = d3();
          addBoxes(c, n, 'S', m);
          out.damage += n;
          Object.assign(rec, { critGlitch: true, damage: n });
        }
        keep(rec);
      }
      continue;
    }
    const pool = Math.round(input.bod) * 2 + med + Math.round(input.physicalMod || 0);
    if (pool <= 0) continue;
    const r = roll(pool);
    out.physicalHealed += healPhysical(c, r.hits);
    const rec: RecoveryRoll = { day, track: 'P', pool, hits: r.hits, ...(r.glitch ? { glitch: true } : {}) };
    if (r.glitch) skipDays++;
    if (r.critGlitch) {
      const n = d3();
      addBoxes(c, n, 'P', m);
      out.damage += n;
      Object.assign(rec, { critGlitch: true, damage: n });
    }
    keep(rec);
  }
  out.skipDays = skipDays;
  return out;
}
