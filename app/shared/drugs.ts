// Drugs and slap patches with rules (SR5 pp. 411-412, 414, 451): what a dose does, how long it takes and lasts, the crash, the
// addiction ratings. Pure, shared by the server (server/modules/35-gear.ts starts the timed effects in `actor.effects`) and the sheet
// (effect cards). Keyed by catalog id (data/catalog/gear.json), with English / French names for Foundry imports.
//
// The book is explicit, so the book wins where Chummer's drugcomponents.xml disagrees:
// - Bliss: Chummer adds REA +1 (the book: REA −1).
// - Deepweed: Chummer adds REA and +1D6 initiative (the book: WIL +1, Mental +1, Physical −1 only).
// - Kamikaze: Chummer adds REA (the book: BOD, AGI, STR, WIL, Physical, +2D6, HPT 3).
// - Novacoke: Chummer gives Social +2 (the book: Social +1).
// - Zen: Chummer has no physical malus (the book: −1 die on physical actions).
import type { ActiveEffectMod, ActorLike, BiName } from './types.ts';

/** Marker for the i18n checker: English keys stored as data, translated by the client. */
const tk = (s: string): string => s;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
/** One Combat Turn is 3 seconds (SR5 p. 49). */
export const COMBAT_TURN_MS = 3000;

export type AddictionType = 'psychological' | 'physiological' | 'both';
export interface AddictionDef {
  rating: number;
  threshold: number;
  type: AddictionType;
}
/** A modifier of a drug: `setTo` = the attribute is brought down to that value (Novacoke's crash: CHA and WIL at 1). */
export type SubstanceMod = ActiveEffectMod & { setTo?: number };

/** A crash: the effect started when the drug wears off, for the same duration (SR5 pp. 411-412). */
export interface CrashDef {
  name: BiName;
  effects: SubstanceMod[];
  notes?: string[];
}

export interface SubstanceDef {
  /** 'jazz' (crash: 'jazz:crash'). */
  id: string;
  catalogIds: string[];
  /** Matched against the item's names (English, French, stored). */
  names: RegExp;
  name: BiName;
  source: string;
  page: number;
  /** Speed: ms before it takes effect (0 = immediate). */
  speedMs: number;
  /** Duration once active, from the user's Body; `rng` for the 10 × 1D6 minutes. */
  duration: (bod: number, rng: () => number) => { ms?: number; days?: number };
  /** The book's wording of the duration (English key). */
  durationText: string;
  effects: SubstanceMod[];
  /** Awakened users only: forced astral perception (Deepweed), sustained spells −1 instead of −2 (Psyche). */
  awakened?: { astral?: boolean; sustained?: number };
  /** Unresisted Stun when it wears off. */
  onEndStun?: number;
  crash?: CrashDef;
  addiction?: AddictionDef;
  /** Text shown on the card (English keys). */
  notes?: string[];
}

const d6 = (rng: () => number): number => Math.min(6, Math.max(1, Math.floor(rng() * 6) + 1));
/** (n − Body) hours, minimum 1 hour. */
const hoursMinusBod = (n: number) => (bod: number) => ({ ms: Math.max(1, n - (Number(bod) || 0)) * HOUR });
/** 10 × 1D6 minutes. */
const tenD6Minutes = (_bod: number, rng: () => number) => ({ ms: 10 * d6(rng) * MIN });

const ALL_LIMITS = (value: number): SubstanceMod[] => ['physical', 'mental', 'social'].map((target) => ({ type: 'limit', target, value }));
/** High Pain Tolerance n (SR5 p. 74): n boxes ignored on each track for wound modifiers. */
const hpt = (value: number): SubstanceMod => ({ type: 'monitor', target: 'thresholdOffset', value });

export const DRUGS: SubstanceDef[] = [
  {
    id: 'bliss', catalogIds: ['62bffcd7-4a43-45cd-9cf7-3067ba9688f6'], names: /^bliss$/i, name: { en: 'Bliss', fr: 'Bliss' }, source: 'SR5', page: 411,
    speedMs: COMBAT_TURN_MS, duration: hoursMinusBod(6), durationText: tk('(6 − Body) hours, minimum 1 hour'),
    effects: [{ type: 'attribute', target: 'REA', value: -1 }, ...ALL_LIMITS(-1), hpt(3), { type: 'info', target: 'thresholds', value: 1 }],
    addiction: { rating: 5, threshold: 3, type: 'both' },
    notes: [tk('+1 to the threshold of every test (the GM adds it).')],
  },
  {
    id: 'cram', catalogIds: ['8dc829b9-8b94-4510-ab1a-2305cbad69c9'], names: /^cram$/i, name: { en: 'Cram', fr: 'Cram' }, source: 'SR5', page: 411,
    speedMs: 10 * MIN, duration: hoursMinusBod(12), durationText: tk('(12 − Body) hours, minimum 1 hour'),
    effects: [{ type: 'attribute', target: 'REA', value: 1 }, { type: 'initiativeDice', value: 1 }],
    onEndStun: 6,
    addiction: { rating: 4, threshold: 3, type: 'psychological' },
  },
  {
    id: 'deepweed', catalogIds: ['5f5bc907-ce31-4f34-b7cf-a48d9d5d10b3'], names: /^deepweed$/i, name: { en: 'Deepweed', fr: 'Deepweed' }, source: 'SR5', page: 411,
    speedMs: 0, duration: hoursMinusBod(6), durationText: tk('(6 − Body) hours, minimum 1 hour'),
    effects: [{ type: 'attribute', target: 'WIL', value: 1 }, { type: 'limit', target: 'mental', value: 1 }, { type: 'limit', target: 'physical', value: -1 }],
    awakened: { astral: true },
    crash: { name: { en: 'Deepweed crash', fr: 'Descente de deepweed' }, effects: [{ type: 'allTests', value: -1 }, ...ALL_LIMITS(-1)] },
    notes: [tk('Forces an Awakened user to perceive astrally, even an adept without Astral Perception.')],
  },
  {
    id: 'jazz', catalogIds: ['929c4835-1754-4999-9215-9859e8ec5384'], names: /^jazz$/i, name: { en: 'Jazz', fr: 'Jazz' }, source: 'SR5', page: 411,
    speedMs: 0, duration: tenD6Minutes, durationText: tk('10 × 1D6 minutes'),
    effects: [{ type: 'attribute', target: 'REA', value: 1 }, { type: 'limit', target: 'physical', value: 1 }, { type: 'initiativeDice', value: 2 }],
    // The crash: Disoriented (SR5 p. 409, shared/combat.ts AFFLICTIONS.disoriented: −2 dice) for the same duration.
    crash: { name: { en: 'Jazz crash: Disoriented', fr: 'Descente de jazz : désorienté' }, effects: [{ type: 'allTests', value: -2 }] },
    addiction: { rating: 8, threshold: 3, type: 'both' },
  },
  {
    id: 'kamikaze', catalogIds: ['098bf489-bea9-4f17-b3d9-aead979fdc32'], names: /^kamikaze$/i, name: { en: 'Kamikaze', fr: 'Kamikaze' }, source: 'SR5', page: 412,
    speedMs: 0, duration: tenD6Minutes, durationText: tk('10 × 1D6 minutes'),
    effects: [
      { type: 'attribute', target: 'BOD', value: 1 }, { type: 'attribute', target: 'AGI', value: 1 }, { type: 'attribute', target: 'STR', value: 2 },
      { type: 'attribute', target: 'WIL', value: 1 }, { type: 'limit', target: 'physical', value: 2 }, { type: 'initiativeDice', value: 2 }, hpt(3),
    ],
    onEndStun: 6,
    crash: { name: { en: 'Kamikaze crash', fr: 'Descente de kamikaze' }, effects: [{ type: 'attribute', target: 'REA', value: -1 }, { type: 'attribute', target: 'WIL', value: -1 }, ...ALL_LIMITS(-2)] },
    addiction: { rating: 9, threshold: 3, type: 'physiological' },
  },
  {
    id: 'longHaul', catalogIds: ['d4cf626d-0af1-41f7-bec0-e53b4dba2eb1'], names: /^(long haul|long cours)$/i, name: { en: 'Long Haul', fr: 'Long cours' }, source: 'SR5', page: 412,
    speedMs: 10 * MIN, duration: () => ({ days: 4 }), durationText: tk('4 days'),
    effects: [],
    addiction: { rating: 2, threshold: 1, type: 'psychological' },
    notes: [
      tk('No need to sleep, no fatigue modifiers.'),
      tk('When it wears off: sleeps 8D6 hours (Disoriented if kept awake). A second dose after it wore off: 1D6 ÷ 2 more days, then 10 Stun unresisted (GM).'),
    ],
  },
  {
    id: 'nitro', catalogIds: ['d7ec13fa-8601-4f9c-a59c-6a86573b40ee'], names: /^nitro$/i, name: { en: 'Nitro', fr: 'Nitro' }, source: 'SR5', page: 412,
    speedMs: COMBAT_TURN_MS, duration: tenD6Minutes, durationText: tk('10 × 1D6 minutes'),
    effects: [
      { type: 'attribute', target: 'STR', value: 2 }, { type: 'attribute', target: 'WIL', value: 2 }, { type: 'skill', target: 'perception', value: 2 },
      { type: 'limit', target: 'physical', value: 2 }, hpt(6),
    ],
    onEndStun: 9,
    crash: { name: { en: 'Nitro crash', fr: 'Descente de nitro' }, effects: ALL_LIMITS(-2) },
    addiction: { rating: 9, threshold: 3, type: 'both' },
  },
  {
    id: 'novacoke', catalogIds: ['836f54d5-1e11-49ea-b115-34c14ed843c9'], names: /^novacoke$/i, name: { en: 'Novacoke', fr: 'Novacoke' }, source: 'SR5', page: 412,
    speedMs: COMBAT_TURN_MS, duration: hoursMinusBod(10), durationText: tk('(10 − Body) hours, minimum 1 hour'),
    effects: [
      { type: 'attribute', target: 'REA', value: 1 }, { type: 'attribute', target: 'CHA', value: 1 }, { type: 'skill', target: 'perception', value: 1 },
      { type: 'limit', target: 'social', value: 1 }, hpt(1),
    ],
    crash: {
      name: { en: 'Novacoke crash', fr: 'Descente de novacoke' },
      effects: [{ type: 'attribute', target: 'CHA', value: 0, setTo: 1 }, { type: 'attribute', target: 'WIL', value: 0, setTo: 1 }, ...ALL_LIMITS(-1)],
    },
    addiction: { rating: 7, threshold: 2, type: 'both' },
  },
  {
    id: 'psyche', catalogIds: ['778eefae-94ad-4f8c-ad03-8b9039b5c48e'], names: /^(psyche|psyché)$/i, name: { en: 'Psyche', fr: 'Psyché' }, source: 'SR5', page: 412,
    speedMs: 10 * MIN, duration: hoursMinusBod(12), durationText: tk('(12 − Body) hours, minimum 1 hour'),
    effects: [{ type: 'attribute', target: 'INT', value: 1 }, { type: 'attribute', target: 'LOG', value: 1 }, { type: 'limit', target: 'mental', value: 1 }],
    awakened: { sustained: 1 },
    addiction: { rating: 6, threshold: 2, type: 'psychological' },
    notes: [tk('Awakened users: −1 die per sustained spell instead of −2.')],
  },
  {
    id: 'zen', catalogIds: ['3a946800-be1e-4bbb-899a-c3d1c48a3a31'], names: /^zen$/i, name: { en: 'Zen', fr: 'Zen' }, source: 'SR5', page: 412,
    speedMs: 5 * MIN, duration: tenD6Minutes, durationText: tk('10 × 1D6 minutes'),
    // « −1 physical action dice pool modifier »: Combat and Physical Active skills.
    effects: [{ type: 'attribute', target: 'REA', value: -2 }, { type: 'attribute', target: 'WIL', value: 1 }, { type: 'skillCategory', target: 'combat', value: -1 }, { type: 'skillCategory', target: 'physical', value: -1 }],
    addiction: { rating: 3, threshold: 1, type: 'psychological' },
  },
];
export const DRUG_BY_ID: Record<string, SubstanceDef> = Object.fromEntries(DRUGS.map((d) => [d.id, d]));

/** Stim patch addiction (SR5 p. 451: « Addiction Rating 2, Addiction Threshold 1 »; the type is not given: psychological, like Cram). */
export const STIM_PATCH_ADDICTION: AddictionDef = { rating: 2, threshold: 1, type: 'psychological' };

/** Addiction data of a substance key ('cram', 'stimPatch'), or null. */
export function addictionOf(defId: string): AddictionDef | null {
  if (defId === 'stimPatch') return STIM_PATCH_ADDICTION;
  return DRUG_BY_ID[defId]?.addiction || null;
}
/** Display name of a substance key. */
export function substanceName(defId: string): BiName {
  if (defId === 'stimPatch') return { en: 'Stim patch', fr: 'Stim patch' };
  return DRUG_BY_ID[defId]?.name || { en: defId, fr: defId };
}
/** Weeks of use between Addiction Tests (SR5 p. 414: every (11 − Addiction Rating) weeks in a row). */
export const addictionWeeks = (rating: number): number => Math.max(1, 11 - rating);

type ItemLike = { catalogId?: string | null; name?: string | null; nameEn?: string | null; nameFr?: string | null } | null | undefined;
/** The drug definition of an item (catalog id, then names without a trailing « (…) »), or null. */
export function drugDefOf(item: ItemLike): SubstanceDef | null {
  if (!item) return null;
  const id = item.catalogId ? String(item.catalogId) : '';
  if (id) {
    const byId = DRUGS.find((d) => d.catalogIds.includes(id));
    if (byId) return byId;
  }
  const names = [item.name, item.nameEn, item.nameFr].map((n) => String(n || '').trim()).filter(Boolean).flatMap((n) => [n, n.replace(/\s*\([^)]*\)\s*$/, '')]);
  return DRUGS.find((d) => names.some((n) => d.names.test(n))) || null;
}

/** A crash key ('jazz:crash') → its drug and crash, or null. */
export function crashDefOf(defId: string): { drug: SubstanceDef; crash: CrashDef } | null {
  const m = /^(.+):crash$/.exec(String(defId || ''));
  const drug = m ? DRUG_BY_ID[m[1]] : null;
  return drug?.crash ? { drug, crash: drug.crash } : null;
}

/** Resolved modifiers for an actor: `setTo` turned into the change it makes now (Novacoke's crash: CHA at 1 = 1 − CHA). */
export function resolveMods(mods: SubstanceMod[], attrValue: (k: string) => number): ActiveEffectMod[] {
  return mods.map((m) => {
    if (m.setTo === undefined) return { type: m.type, ...(m.target ? { target: m.target } : {}), value: m.value };
    return { type: m.type, ...(m.target ? { target: m.target } : {}), value: Math.min(0, m.setTo - attrValue(m.target || '')) };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Slap patches (SR5 p. 451)
// ---------------------------------------------------------------------------------------------------------------------
export const PATCH_IDS = {
  stim: '320bd9e3-e261-4a45-aa03-c740b6855e73',
  tranq: '5e4f9fdf-cf51-4ea1-9de0-8ca4f33af8b1',
  trauma: '5de1956f-0ec3-4fad-9e9a-d8b90ac1e3f4',
  antidote: '47e12d78-cb99-4e20-aff5-11cbed1e715e',
  chem: 'd1c0cab8-b4ea-4f08-b462-75b18246e1d8',
  syringe: '6cf42a40-a0cf-4815-82b1-ca30adcbabad',
} as const;
/** Stim patch: Rating × 10 minutes, then Rating + 1 Stun unresisted. */
export const stimPatchMs = (rating: number): number => Math.max(1, rating) * 10 * MIN;
/** Antidote patch: + Rating dice on toxin resistance tests for 20 minutes. */
export const ANTIDOTE_MS = 20 * MIN;

// ---------------------------------------------------------------------------------------------------------------------
// Time left (effect cards, dock)
// ---------------------------------------------------------------------------------------------------------------------
type EffectLike = { phase?: string; until?: { ts?: number; paused?: number; day?: number } | null };
export type EffectTime = { kind: 'ms'; ms: number } | { kind: 'paused'; ms: number } | { kind: 'days'; days: number } | { kind: 'over' };
/** What is left of an effect's current phase (onset or active). */
export function effectTime(e: EffectLike, now: number, daysElapsed: number): EffectTime {
  const u = (e.until || {}) as { ts?: number; paused?: number; day?: number };
  if (u.paused !== undefined) return u.paused > 0 ? { kind: 'paused', ms: u.paused } : { kind: 'over' };
  if (u.day !== undefined) return u.day > daysElapsed ? { kind: 'days', days: u.day - daysElapsed } : { kind: 'over' };
  if (u.ts !== undefined) return u.ts > now ? { kind: 'ms', ms: u.ts - now } : { kind: 'over' };
  return { kind: 'over' };
}
/** Has the current phase run out? */
export function phaseOver(e: EffectLike, now: number, daysElapsed: number): boolean {
  return effectTime(e, now, daysElapsed).kind === 'over';
}
/** Awakened (MAG > 0): Deepweed's astral perception, Psyche's sustained spells. */
export const isAwakened = (a: ActorLike | null | undefined): boolean => (Number((a?.attributes as Record<string, unknown> | undefined)?.MAG) || 0) > 0;
