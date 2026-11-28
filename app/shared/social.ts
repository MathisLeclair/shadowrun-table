// Social tests (SR5 « Social Skills », p. 139-141; Judge Intentions p. 152): the opposed test of each social skill, the
// Social Modifiers table (p. 140), NPC attitudes and the outcome (net hits, Etiquette attitude change, social blunder).
// Pure; used by server/modules/37-social.ts (authority) and the client's social dialog / GM prompt (preview).
//
//   const lines = socialLines(test, { speaker: { streetCred, mods, blunder }, target: { streetCred, mods, blunder } });
//   → { speaker: [{ label, value }], target: [...], targetLimit: [...] } (named pool lines for performRoll's `bonus`)
//   socialOutcome(test, { speakerHits, targetHits, glitch, critGlitch }) → { net, success, attitudeAfter?, blunder, hints }
import type { AttrKey, Attitude, DesiredId, Modifier, SocialModClaim, SocialSkillId, SocialState, SocialTest } from './types.ts';
import { skillKey } from './sr5.ts';
import type { LimitKey } from './sr5.ts';

/** Marker for the i18n checker: UI keys, rendered by the client with t(label). */
const tk = (s: string): string => s;

/** One side of an opposed social test: a skill (or none) + one or two attributes, and its limit (null = none). */
export interface SocialPoolDef {
  skillId?: string;
  attr: AttrKey;
  attr2?: AttrKey;
  limit: LimitKey | null;
}
export interface SocialSkillDef {
  id: SocialSkillId;
  /** Dictionary key: the skill's name (sr5.ts skillKey), « Judge Intentions ». */
  label: string;
  speaker: SocialPoolDef;
  target: SocialPoolDef;
  /** The Social Modifiers table (attitude, desired result, rows) applies. */
  table: boolean;
  /** Attribute test key of the speaker's roll (shared/modifiers.ts TEST_ATTRS). */
  test?: string;
  source: 'SR5';
  page: number;
}

/** Social Skill Tests table (SR5 p. 141), Intimidation / Performance resisted with CHA + WIL (p. 139, 141), Judge Intentions (p. 152). */
export const SOCIAL_SKILLS: SocialSkillDef[] = [
  { id: 'con', label: skillKey('con'), speaker: { skillId: 'con', attr: 'CHA', limit: 'social' }, target: { skillId: 'con', attr: 'CHA', limit: 'social' }, table: true, source: 'SR5', page: 141 },
  { id: 'etiquette', label: skillKey('etiquette'), speaker: { skillId: 'etiquette', attr: 'CHA', limit: 'social' }, target: { skillId: 'perception', attr: 'CHA', limit: 'social' }, table: true, source: 'SR5', page: 141 },
  { id: 'impersonation', label: skillKey('impersonation'), speaker: { skillId: 'impersonation', attr: 'CHA', limit: 'social' }, target: { skillId: 'perception', attr: 'INT', limit: 'mental' }, table: true, source: 'SR5', page: 141 },
  { id: 'intimidation', label: skillKey('intimidation'), speaker: { skillId: 'intimidation', attr: 'CHA', limit: 'social' }, target: { attr: 'CHA', attr2: 'WIL', limit: null }, table: true, source: 'SR5', page: 139 },
  { id: 'leadership', label: skillKey('leadership'), speaker: { skillId: 'leadership', attr: 'CHA', limit: 'social' }, target: { skillId: 'leadership', attr: 'WIL', limit: 'social' }, table: true, source: 'SR5', page: 141 },
  { id: 'negotiation', label: skillKey('negotiation'), speaker: { skillId: 'negotiation', attr: 'CHA', limit: 'social' }, target: { skillId: 'negotiation', attr: 'CHA', limit: 'social' }, table: true, source: 'SR5', page: 141 },
  { id: 'performance', label: skillKey('performance'), speaker: { skillId: 'performance', attr: 'CHA', limit: 'social' }, target: { attr: 'CHA', attr2: 'WIL', limit: null }, table: true, source: 'SR5', page: 141 },
  { id: 'judgeIntentions', label: tk('Judge Intentions'), speaker: { attr: 'CHA', attr2: 'INT', limit: null }, target: { attr: 'WIL', attr2: 'CHA', limit: null }, table: false, test: 'judgeIntentions', source: 'SR5', page: 152 },
];
export const SOCIAL_SKILL_BY_ID: Record<string, SocialSkillDef> = Object.fromEntries(SOCIAL_SKILLS.map((s) => [s.id, s]));
export const isSocialSkill = (id: unknown): id is SocialSkillId => typeof id === 'string' && !!SOCIAL_SKILL_BY_ID[id];

/** NPC's attitude toward the character (Social Modifiers table, p. 140), best to worst. */
export const ATTITUDES: Array<{ id: Attitude; label: string; value: number }> = [
  { id: 'friendly', label: tk('Friendly'), value: 2 },
  { id: 'neutral', label: tk('Neutral'), value: 0 },
  { id: 'suspicious', label: tk('Suspicious'), value: -1 },
  { id: 'prejudiced', label: tk('Prejudiced'), value: -2 },
  { id: 'hostile', label: tk('Hostile'), value: -3 },
  { id: 'enemy', label: tk('Enemy'), value: -4 },
];
export const ATTITUDE_BY_ID: Record<string, (typeof ATTITUDES)[number]> = Object.fromEntries(ATTITUDES.map((a) => [a.id, a]));
export const isAttitude = (v: unknown): v is Attitude => typeof v === 'string' && !!ATTITUDE_BY_ID[v];

/** Desired result (Social Modifiers table, p. 140). */
export const DESIRED_RESULTS: Array<{ id: DesiredId; label: string; term: string; value: number }> = [
  { id: 'advantageous', label: tk('Advantageous to the NPC'), term: tk('advantageous'), value: 1 },
  { id: 'noValue', label: tk('Of no value to the NPC'), term: tk('of no value'), value: 0 },
  { id: 'annoying', label: tk('Annoying to the NPC'), term: tk('annoying'), value: -1 },
  { id: 'harmful', label: tk('Harmful to the NPC'), term: tk('harmful'), value: -3 },
  { id: 'disastrous', label: tk('Disastrous to the NPC'), term: tk('disastrous'), value: -4 },
];
export const DESIRED_BY_ID: Record<string, (typeof DESIRED_RESULTS)[number]> = Object.fromEntries(DESIRED_RESULTS.map((d) => [d.id, d]));
export const isDesired = (v: unknown): v is DesiredId => typeof v === 'string' && !!DESIRED_BY_ID[v];

/**
 * A row of the Social Modifiers table (p. 140). side: 'speaker' (unmarked rows: the speaker's pool), 'target' (†: the
 * target's pool, the GM's call), 'either' (§: whoever it concerns). A fixed `value`, a `range` [min, max] (the value is
 * picked; `dflt` first), or an `auto` value read from the actors (Street Cred). `skills`: only those tests (absent = all
 * tests with the table). `term`: the short breakdown term (a dictionary key, ≤ 40 characters).
 */
export interface SocialModifierDef {
  id: string;
  label: string;
  term: string;
  side: 'speaker' | 'target' | 'either';
  value?: number;
  range?: [number, number];
  dflt?: number;
  auto?: 'streetCred' | 'subjectStreetCred';
  skills?: SocialSkillId[];
  page: number;
}
export const SOCIAL_MODIFIERS: SocialModifierDef[] = [
  { id: 'streetCred', label: tk('Character has (known) Street Cred'), term: tk('Street Cred'), side: 'speaker', auto: 'streetCred', page: 140 },
  { id: 'subjectStreetCred', label: tk('Subject has (known) Street Cred'), term: tk('subject’s Street Cred'), side: 'speaker', auto: 'subjectStreetCred', page: 140 },
  { id: 'aceInTheHole', label: tk('Subject has an “ace in the hole”'), term: tk('ace in the hole'), side: 'target', value: 2, page: 140 },
  { id: 'romantic', label: tk('Romantic attraction'), term: tk('romantic attraction'), side: 'speaker', value: 2, page: 140 },
  { id: 'intoxicated', label: tk('Intoxicated'), term: tk('intoxicated'), side: 'either', value: -1, page: 140 },
  { id: 'conEvidence', label: tk('Plausible evidence (fake or real)'), term: tk('plausible evidence'), side: 'speaker', range: [1, 2], skills: ['con'], page: 140 },
  { id: 'conDistracted', label: tk('Subject is distracted'), term: tk('subject distracted'), side: 'speaker', value: 1, skills: ['con'], page: 140 },
  { id: 'conTime', label: tk('Subject has time to evaluate the situation'), term: tk('time to evaluate'), side: 'speaker', value: -1, skills: ['con'], page: 140 },
  { id: 'etqAttire', label: tk('Wrong attire or lacking credentials'), term: tk('wrong attire'), side: 'speaker', value: -2, skills: ['etiquette'], page: 140 },
  { id: 'etqNervous', label: tk('Character is obviously nervous or agitated'), term: tk('nervous'), side: 'speaker', value: -2, skills: ['etiquette'], page: 140 },
  { id: 'etqDistracted', label: tk('Subject is distracted'), term: tk('subject distracted'), side: 'target', value: -1, skills: ['etiquette'], page: 140 },
  { id: 'intImposing', label: tk('Character is physically imposing'), term: tk('imposing'), side: 'speaker', range: [1, 3], skills: ['intimidation'], page: 140 },
  { id: 'intSubjectImposing', label: tk('Subject is physically imposing'), term: tk('subject imposing'), side: 'speaker', range: [-3, -1], dflt: -1, skills: ['intimidation'], page: 140 },
  { id: 'intOutnumber', label: tk('Outnumbering (+) or outnumbered (−)'), term: tk('numbers'), side: 'speaker', range: [-2, 2], dflt: 2, skills: ['intimidation'], page: 140 },
  { id: 'intWeapon', label: tk('Wielding a weapon or obvious magic (+), or the subject is (−)'), term: tk('weapon or magic'), side: 'speaker', range: [-2, 2], dflt: 2, skills: ['intimidation'], page: 140 },
  { id: 'intTorture', label: tk('Use of torture'), term: tk('torture'), side: 'speaker', value: 2, skills: ['intimidation'], page: 140 },
  { id: 'intOblivious', label: tk('Subject is oblivious to the danger'), term: tk('oblivious to danger'), side: 'target', value: 2, skills: ['intimidation'], page: 140 },
  { id: 'leadRank', label: tk('Superior rank (+) or inferior rank (−)'), term: tk('rank'), side: 'speaker', range: [-3, 3], dflt: 1, skills: ['leadership'], page: 140 },
  { id: 'leadAuthority', label: tk('Character has obvious authority'), term: tk('authority'), side: 'speaker', value: 1, skills: ['leadership'], page: 140 },
  { id: 'leadStrata', label: tk('Character is not part of the subject’s strata'), term: tk('not of their strata'), side: 'speaker', range: [-3, -1], dflt: -1, skills: ['leadership'], page: 140 },
  { id: 'leadFan', label: tk('Subject is a fan or enthusiast of the character'), term: tk('fan'), side: 'speaker', value: 2, skills: ['leadership'], page: 140 },
  { id: 'negBackground', label: tk('Lacks background knowledge of the situation'), term: tk('lacks background'), side: 'either', value: -2, skills: ['negotiation'], page: 140 },
  { id: 'negChip', label: tk('Has blackmail material or a bargaining chip'), term: tk('bargaining chip'), side: 'either', value: 2, skills: ['negotiation'], page: 140 },
];
export const SOCIAL_MODIFIER_BY_ID: Record<string, SocialModifierDef> = Object.fromEntries(SOCIAL_MODIFIERS.map((m) => [m.id, m]));

/** Rows offered for a test (none for Judge Intentions: the table is about social skills). */
export function modifiersFor(skill: SocialSkillId | string): SocialModifierDef[] {
  const def = SOCIAL_SKILL_BY_ID[skill];
  if (!def?.table) return [];
  return SOCIAL_MODIFIERS.filter((m) => !m.skills || m.skills.includes(skill as SocialSkillId));
}

/** Default value of a row (the picked value of a range starts there). Auto rows: 0 (computed by socialLines). */
export const modDefault = (m: SocialModifierDef): number => (m.auto ? 0 : m.value ?? m.dflt ?? m.range?.[0] ?? 0);

/** The value a claim may have for a row: fixed / auto rows ignore the claimed value; a range value must be in range (null = invalid). */
export function modValue(m: SocialModifierDef, value: unknown): number | null {
  if (m.auto) return 0;
  if (m.value !== undefined) return m.value;
  if (value === undefined || value === null || value === '') return modDefault(m);
  const v = Number(value);
  if (!Number.isInteger(v) || !m.range || v < m.range[0] || v > m.range[1] || v === 0) return null;
  return v;
}

/** The side a claimed row counts on. */
export const claimSide = (m: SocialModifierDef, c: Pick<SocialModClaim, 'side'>): 'speaker' | 'target' => (m.side === 'either' ? (c.side === 'target' ? 'target' : 'speaker') : m.side);

/**
 * Check claimed rows: unknown row, a row of another test, a value out of range → { error }. Players may only claim rows on
 * the speaker's side (`gm: false`). Duplicates keep the first claim of a row (per side for § rows).
 */
export function checkMods(skill: SocialSkillId, claims: unknown, { gm }: { gm: boolean }): { mods: SocialModClaim[] } | { error: string; params?: Record<string, string | number> } {
  const out: SocialModClaim[] = [];
  const allowed = new Set(modifiersFor(skill).map((m) => m.id));
  for (const c of Array.isArray(claims) ? claims.slice(0, 40) : []) {
    const id = String((c as SocialModClaim)?.id ?? '').slice(0, 40);
    const m = SOCIAL_MODIFIER_BY_ID[id];
    if (!m) return { error: tk('Unknown social modifier: {id}'), params: { id } };
    if (!allowed.has(id)) return { error: tk('This modifier does not apply to this test: {id}'), params: { id } };
    const side = claimSide(m, c as SocialModClaim);
    if (!gm && side === 'target') return { error: tk('Only the GM sets the modifiers on the target’s side') };
    const v = modValue(m, (c as SocialModClaim).value);
    if (v === null) return { error: tk('Value out of range for {id}'), params: { id } };
    if (out.some((x) => x.id === id && claimSide(m, x) === side)) continue;
    out.push({ id, value: v, ...(m.side === 'either' ? { side } : {}) });
  }
  return { mods: out };
}

/** Stored attitude of an NPC toward a speaker (per-character override › base › neutral). */
export function attitudeOf(state: { attitudes?: SocialState['attitudes'] } | null | undefined, npcId: string | null | undefined, speakerId?: string | null): Attitude {
  const e = npcId ? state?.attitudes?.[npcId] : null;
  return (speakerId && e?.byActor?.[speakerId]) || e?.base || 'neutral';
}

/** Move an attitude by `delta` lines: +1 = one line up (toward Friendly), −1 = toward Enemy (clamped). */
export function attitudeStep(a: Attitude, delta: number): Attitude {
  const i = ATTITUDES.findIndex((x) => x.id === a);
  const j = Math.max(0, Math.min(ATTITUDES.length - 1, (i < 0 ? 1 : i) - Math.round(delta)));
  return ATTITUDES[j].id;
}

/** A named pool line (performRoll `bonus`): `label` is a breakdown term (dictionary key or a source name). */
export interface SocialLine {
  label: string;
  value: number;
}
/** What socialLines reads of each side. `mods`: the actor's collected modifiers (Kinesics, Guts). */
export interface SocialSideInfo {
  streetCred?: number;
  mods?: Modifier[] | null;
  /** The actor has a social blunder pending (−2 dice). */
  blunder?: boolean;
}
export type SocialLinesTest = Pick<SocialTest, 'skill' | 'desired' | 'mods'> & Partial<Pick<SocialTest, 'attitude' | 'crowd'>>;

/** Sum of an actor's modifiers that resist social tests and Judge Intentions (Kinesics: Chummer `judgeintentionsdefense`). */
function kinesicsLines(mods: Modifier[] | null | undefined): SocialLine[] {
  return (mods || []).filter((m) => m.type === 'stat' && m.target === 'judgeIntentionsDefense' && !m.baked && !m.info && !m.condition && Number(m.value))
    .map((m) => ({ label: String(m.source?.name || tk('Kinesics')).slice(0, 40), value: Number(m.value) }));
}
/** Guts (hand-written `stat composure` with the « resisting fear or intimidation » condition, SR5 p. 74): Intimidation resistance. */
function gutsLines(mods: Modifier[] | null | undefined): SocialLine[] {
  return (mods || []).filter((m) => m.type === 'stat' && m.target === 'composure' && m.condition === 'q-fear' && !m.baked && !m.info && Number(m.value))
    .map((m) => ({ label: String(m.source?.name || tk('Guts')).slice(0, 40), value: Number(m.value) }));
}

/**
 * Named pool lines of both sides and the target's extra limit: attitude, desired result, claimed rows (Street Cred read from
 * the actors), social blunder, crowd (+2 dice, + backers to the limit, p. 139), Kinesics (every test) and Guts (Intimidation).
 */
export function socialLines(test: SocialLinesTest, { speaker = {}, target = null }: { speaker?: SocialSideInfo; target?: SocialSideInfo | null } = {}): { speaker: SocialLine[]; target: SocialLine[]; targetLimit: SocialLine[] } {
  const def = SOCIAL_SKILL_BY_ID[test.skill];
  const sp: SocialLine[] = [];
  const tg: SocialLine[] = [];
  const targetLimit: SocialLine[] = [];
  const push = (list: SocialLine[], label: string, value: number) => {
    const v = Math.round(Number(value) || 0);
    if (v) list.push({ label, value: v });
  };
  if (def?.table) {
    const att = ATTITUDE_BY_ID[test.attitude || 'neutral'];
    if (att) push(sp, `attitude (${att.label})`, att.value); // i18n-ignore: breakdown terms (translated when shown)
    const des = DESIRED_BY_ID[test.desired];
    if (des) push(sp, `desired result (${des.term})`, des.value); // i18n-ignore: breakdown terms (translated when shown)
    const allowed = new Set(modifiersFor(test.skill).map((m) => m.id));
    for (const c of test.mods || []) {
      const m = SOCIAL_MODIFIER_BY_ID[c.id];
      if (!m || !allowed.has(m.id)) continue;
      const v = m.auto === 'streetCred' ? Number(speaker.streetCred) || 0 : m.auto === 'subjectStreetCred' ? -(Number(target?.streetCred) || 0) : c.value;
      push(claimSide(m, c) === 'target' ? tg : sp, m.term, v);
    }
  }
  if (speaker.blunder) push(sp, tk('social blunder'), -2);
  if (target) {
    if (target.blunder) push(tg, tk('social blunder'), -2);
    const crowd = Math.max(0, Math.round(Number(test.crowd) || 0));
    if (crowd > 0) {
      push(tg, tk('crowd'), 2);
      push(targetLimit, tk('crowd'), crowd);
    }
    tg.push(...kinesicsLines(target.mods));
    if (test.skill === 'intimidation') tg.push(...gutsLines(target.mods));
  }
  return { speaker: sp, target: tg, targetLimit };
}

/** Outcome hints (UI keys). */
export const SOCIAL_HINTS = {
  success: tk('Success: the NPC goes along (net hits measure how far).'),
  failure: tk('Failure: no net hits, the NPC is not convinced.'),
  etiquetteUp: tk('Etiquette: 3+ net hits — the NPC’s attitude moves up one line.'),
  blunder: tk('Social blunder: −2 dice on the next social test.'),
  critGlitch: tk('Critical glitch: the GM may move the NPC’s attitude one step toward Enemy.'),
};

/**
 * Net hits and what follows (p. 141): a tie is a failure; Etiquette with 3+ net hits moves the attitude up one line; an
 * Etiquette glitch is a social blunder (−2 dice on the next social test); a critical glitch lets the GM move the attitude
 * toward Enemy (not applied here).
 */
export function socialOutcome(
  test: Pick<SocialTest, 'skill'> & Partial<Pick<SocialTest, 'attitude'>>,
  r: { speakerHits: number; targetHits: number; glitch?: boolean; critGlitch?: boolean },
): { net: number; success: boolean; attitudeAfter: Attitude | null; blunder: boolean; hints: string[] } {
  const net = Math.round(Number(r.speakerHits) || 0) - Math.round(Number(r.targetHits) || 0);
  const success = net > 0;
  const etq = test.skill === 'etiquette';
  const before = test.attitude || 'neutral';
  const up = etq && net >= 3 && before !== 'friendly';
  const attitudeAfter = up ? attitudeStep(before, 1) : null;
  const blunder = etq && !!(r.glitch || r.critGlitch);
  const hints = [success ? SOCIAL_HINTS.success : SOCIAL_HINTS.failure];
  if (attitudeAfter) hints.push(SOCIAL_HINTS.etiquetteUp);
  if (blunder) hints.push(SOCIAL_HINTS.blunder);
  if (etq && r.critGlitch) hints.push(SOCIAL_HINTS.critGlitch);
  return { net, success, attitudeAfter, blunder, hints };
}
