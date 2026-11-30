// Healing module (SR5 pp. 205-209): First Aid, Medicine, stabilization and bleeding out, natural recovery when days pass, and the
// Heal / Stabilize spells (called by 47-magic). Pure rules in shared/healing.ts; docs/modules/healing.md, docs/rules/healing.md.
// State: actor.treatment (written only here, see shared/types.ts Treatment) and state.heal.settings.
// Medkit rows (shared/gear-actions.ts) reach the same code through gear/use (35-gear: reach, charges, target, combat cost); the
// heal/* actions do the same checks themselves when no medkit is used. Every healed box goes through healDamage (10-characters).
import { attr, rollDice, skillPool } from '../../shared/sr5.ts';
import { poolModifiers } from '../../shared/modifiers.ts';
import { formatDaysI18n } from '../../shared/advancement.ts';
import {
  FIRST_AID_THRESHOLD, STABILIZE_THRESHOLD, SAVIOR_TURNS, TURNS_PER_MINUTE, FULL_BODY_ARMOR, bleedInterval, firstAidBoxes, firstAidRefusal,
  healingLines, isBleedingOut, isHealCondition, medicineRefusal, recoveryPlan, stabilizeRefusal,
} from '../../shared/healing.ts';
import type { HealCondition, HealLine, HealSupplies } from '../../shared/healing.ts';
import { gearRating, gearUseDef, isMedkit, usesLeft, FIRST_AID_ACTION, MEDICINE_ACTION, STABILIZE_ACTION } from '../../shared/gear-actions.ts';
import type { GearActionDef, GearUseDef } from '../../shared/gear-actions.ts';
import { actorModifiers, deriveFull } from '../lib/modifiers.ts';
import { recordAction } from '../lib/combat-actions.ts';
import { downtimeHooks } from '../lib/downtime.ts';
import { applyDamage, biName, damageHooks, getActor, healDamage, performRoll, requireOwn, statusOf, syncHealth } from './10-characters.ts';
import { combatHooks } from './30-combat.ts';
import { gearHooks, hiddenNpc, inRunningFight, mapOf, registerGearHandler, resolveTarget, useGear } from './35-gear.ts';
import type { GearUseContext, GearUseResult } from './35-gear.ts';
import type {
  ActionContext, Actor, ActorId, CombatState, Gear, HealLogInfo, HealState, I18nMessage, I18nParamValue, I18nParams, LogEntry, ServerModule,
  TableState, Treatment,
} from '../../shared/types.ts';

/** Marker for the i18n checker: English keys stored as data, translated by the client. */
const tk = (s: string): string => s;

type Loose = Record<string, any>;
const str = (v: unknown, max = 80): string => (v === undefined || v === null ? '' : String(v).slice(0, max));

// ---------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------
function slice(state: TableState): HealState {
  if (!state.heal || typeof state.heal !== 'object') state.heal = { settings: {} };
  if (!state.heal.settings || typeof state.heal.settings !== 'object') state.heal.settings = {};
  return state.heal;
}
/** The campaign calendar (training.daysElapsed). */
const daysNow = (state: TableState): number => Math.max(0, Math.round(Number(state.training?.daysElapsed) || 0));
/** The actor's treatment record, created for the current wound set when missing. */
function treatmentOf(ctx: ActionContext, a: Actor): Treatment {
  if (!a.treatment || typeof a.treatment !== 'object') a.treatment = { set: 1, day: daysNow(ctx.state) };
  return a.treatment;
}
const bleeding = (a: Actor): boolean => isBleedingOut(a.condition, a.treatment);
const dead = (a: Actor): boolean => statusOf(a) === 'mort';
/** Essence for the healing modifiers (implants) and health spells. */
const essenceOf = (a: Actor): number => {
  const e = Number(a.attributes?.ESS);
  return Number.isFinite(e) ? e : 6;
};
const patientInfo = (a: Actor) => ({ MAG: attr(a, 'MAG'), RES: attr(a, 'RES'), ESS: essenceOf(a) });
/** An equipped armor named « Full Body Armor » / « Armure intégrale » (SR5 p. 206: First Aid boxes halved). */
const wearsFullBodyArmor = (a: Actor): boolean => (a.armor || []).some((x) => x && x.equipped && [x.name, (x as Loose).nameEn, (x as Loose).nameFr].some((n) => FULL_BODY_ARMOR.test(String(n || ''))));
/** NPC whose care the players must not see. */
const secretOf = (a: Actor): boolean => a.type === 'npc' && !!a.hidden;

// Test hook: SR_HEAL_TEST=1 enables 'heal/testDice' to load the dice of every healing roll (faces cycled in order; [] = random).
let testFaces: number[] = [];
let testIndex = 0;
const loadedRng = (): (() => number) | undefined => {
  if (!testFaces.length) return undefined;
  return () => {
    const f = testFaces[testIndex++ % testFaces.length];
    return (f - 0.5) / 6;
  };
};

// ---------------------------------------------------------------------------
// Wound sets (damage hook)
// ---------------------------------------------------------------------------
// Damage after a treatment starts a new wound set (First Aid and Medicine can be given again); more overflow ends stabilization.
damageHooks.push((ctx, a, e) => {
  if (e.cause) return; // a bleeding box, or a critical glitch of the treatment itself: same set
  const t = a.treatment;
  if (!t) {
    a.treatment = { set: 1, day: daysNow(ctx.state) };
    return;
  }
  if (t.firstAid || t.magicHeal || t.medicine || t.stabilized) {
    a.treatment = { set: (Number(t.set) || 1) + 1, day: daysNow(ctx.state), ...(t.skipDays ? { skipDays: t.skipDays } : {}) };
    return;
  }
  if (a.condition.overflow > (Number(e.before.overflow) || 0)) delete t.stabilized;
});

// ---------------------------------------------------------------------------
// Healing tests
// ---------------------------------------------------------------------------
/** What a healing test needs (from gear/use, or from a heal/* action without a medkit). */
interface HealUse {
  ctx: ActionContext;
  healer: Actor;
  patient: Actor;
  item: Gear | null;
  def: GearUseDef | null;
  inFight: boolean;
  options: Loose;
  roll: { modifier: number; explode: boolean; conditions: unknown; ignore: unknown };
}
interface HealOptions {
  type: 'P' | 'S';
  conditions: HealCondition;
  improvised: boolean;
  remote: boolean;
  uncooperative: boolean;
  fullBodyArmor: boolean;
  force: boolean;
  unattended: boolean;
  skill: 'first_aid' | 'medicine';
}
function healOptions(u: HealUse): HealOptions {
  const o = u.options || {};
  return {
    type: o.type === 'S' ? 'S' : 'P',
    conditions: isHealCondition(o.conditions) ? o.conditions : u.inFight ? 'bad' : 'poor',
    improvised: !!o.improvised,
    remote: !!o.remote,
    uncooperative: !!o.uncooperative,
    fullBodyArmor: !!o.fullBodyArmor || wearsFullBodyArmor(u.patient),
    force: !!o.force && u.ctx.isGM,
    unattended: !!o.unattended,
    skill: o.skill === 'medicine' ? 'medicine' : 'first_aid',
  };
}
const rating = (u: HealUse): number => (u.item ? gearRating(u.item, u.def) : 0);
/** Supplies for the Healing Modifiers table: a medkit with uses, an empty one (none), improvised, none. */
function suppliesOf(u: HealUse, o: HealOptions): HealSupplies {
  if (u.item && (usesLeft(u.item, u.def) ?? 1) > 0) return 'kit';
  return o.improvised ? 'improvised' : 'none';
}
/** The automatic Healing Modifiers lines (SR5 p. 208). */
function linesOf(u: HealUse, o: HealOptions): HealLine[] {
  return healingLines({ conditions: o.conditions, supplies: suppliesOf(u, o), remote: o.remote, uncooperative: o.uncooperative, patient: patientInfo(u.patient) });
}
/** Lines of a test the medkit runs alone: it sits on the patient, so the remote penalty does not apply. */
function aloneLinesOf(u: HealUse, o: HealOptions): HealLine[] {
  return linesOf(u, { ...o, remote: false });
}
/** Can the medkit operate itself? A wireless medkit with supplies left (SR5 p. 450). */
function aloneCheck(u: HealUse, o: HealOptions): void {
  if (!o.unattended) return;
  if (!u.item || u.item.wirelessOff || !isMedkit(u.item)) u.ctx.fail('Unattended care needs a wireless medkit');
  if ((usesLeft(u.item, u.def) ?? 1) < 1) u.ctx.fail('{item} is empty: restock it', { item: biName(u.item) });
}
/**
 * A wireless medkit operating itself (SR5 p. 450): Rating × 2 [Rating]. No healer skill, attributes, modifiers or wound
 * modifiers (a base pool skips them); the Healing Modifiers lines still apply.
 */
function medkitAloneRoll(u: HealUse, lines: HealLine[], labelKey: string) {
  const r = rating(u);
  return performRoll(u.ctx, { actorId: u.healer.id, limit: r, explode: u.roll.explode, modifier: u.roll.modifier, ...(secretOf(u.healer) ? { secret: true } : {}) }, {
    basePool: { pool: r * 2, parts: [`medkit ${r} × 2`] }, bonus: lines, rng: loadedRng(), logExtra: { labelI18n: { key: labelKey, params: { patient: u.patient.name } } },
  });
}
/** Damage boxes of a track (Physical counts the overflow). */
const damageOf = (a: Actor, type: 'P' | 'S'): number => (type === 'S' ? a.condition.stun : a.condition.physical + a.condition.overflow);

/**
 * The medkit used is switched on and the actor's other medkits off: its catalog effects (limit, wireless dice) count through
 * actorModifiers. In combat, a medkit that was not on yet costs an « Apply medkit » Complex Action (SR5 p. 208): recorded and
 * flagged when over budget, never refused.
 */
function applyMedkit(u: HealUse): void {
  if (!u.item || !isMedkit(u.item)) return;
  const was = !!u.item.active;
  for (const g of u.healer.gear || []) if (g && g !== u.item && isMedkit(g)) g.active = false;
  u.item.active = true;
  if (!was && u.inFight) recordAction(u.ctx, { actorId: u.healer.id }, { type: 'complex', label: { t: tk('Apply medkit ({item})'), params: { item: biName(u.item) } }, auto: true });
}

/**
 * Roll a healing skill (First Aid / Medicine) + LOG [Mental] for the healer, the healer's wound modifiers applying (SR5 pp. 205,
 * 207). Untrained (no rating): LOG − 1 with the medkit's rating in place of the skill (SR5 p. 208), Medicine included.
 */
function healRoll(u: HealUse, skill: 'first_aid' | 'medicine', lines: HealLine[], labelKey: string) {
  const { ctx, healer, patient } = u;
  const trained = !skillPool(healer, skill).defaulting;
  const r = rating(u);
  // A medkit's wireless dice need the wireless switch: on unless the GM switched the medkit's wireless off.
  const given = Array.isArray(u.roll.conditions) ? u.roll.conditions.slice(0, 40) : [];
  const conditions = u.item && !u.item.wirelessOff ? [...given, 'wireless'] : given;
  const logExtra = { labelI18n: { key: labelKey, params: { patient: patient.name } } };
  const base = { actorId: healer.id, explode: u.roll.explode, modifier: u.roll.modifier, conditions, ignore: u.roll.ignore, ...(secretOf(healer) ? { secret: true } : {}) };
  if (trained) return { roll: performRoll(ctx, { ...base, skillId: skill }, { bonus: lines, rng: loadedRng(), logExtra }), skillRating: healer.skills.find((s) => s.id === skill)?.rating || 0, trained };
  // Untrained: an attribute roll on LOG − 1, + the medkit's rating, with the Mental limit (+ the medkit's) the skill would have.
  const limit = Math.max(1, deriveFull(healer).limits.mental + r);
  const extra = [{ label: 'defaulting', value: -1 }, ...(r ? [{ label: `medkit ${r}`, value: r }] : [])];
  return { roll: performRoll(ctx, { ...base, attr: 'LOG', limit }, { bonus: [...extra, ...lines], rng: loadedRng(), logExtra }), skillRating: 0, trained };
}

/** First Aid allowed? Refusals before anything changes (SR5 pp. 205-206, 209). The Savior Medkit stabilizes a bleeding patient. */
function firstAidCheck(u: HealUse): void {
  const { ctx, patient } = u;
  const o = healOptions(u);
  if (!u.item) ctx.fail('First Aid needs a medkit (even an empty one)');
  if (u.def?.key === 'saviorMedkit' && bleeding(patient)) return; // the nanites' trauma control (CF p. 154)
  const refusal = firstAidRefusal(patient.treatment, { daysNow: daysNow(ctx.state), bleeding: bleeding(patient), force: o.force });
  if (refusal) ctx.fail(refusal);
  if (!damageOf(patient, o.type)) ctx.fail(o.type === 'S' ? tk('{name} has no Stun damage') : tk('{name} has no Physical damage'), { name: patient.name });
  aloneCheck(u, o);
}

/** First Aid (SR5 pp. 205-206): First Aid + LOG [Mental] (2), net hits heal boxes of the chosen track. */
function firstAid(u: HealUse): GearUseResult {
  const { ctx, healer, patient } = u;
  const o = healOptions(u);
  applyMedkit(u);
  // Savior Medkit on a bleeding patient: an immediate stabilization test at Rating 6, then one a minute for 5 minutes (CF p. 154).
  if (u.def?.key === 'saviorMedkit' && bleeding(patient)) {
    const t = treatmentOf(ctx, patient);
    t.saviorTurns = SAVIOR_TURNS;
    const r = stabilize(ctx, patient, { pool: 12, limit: 6, source: biName(u.item!) });
    if (r.stabilized) delete t.saviorTurns;
    return { stabilized: r.stabilized, hits: r.hits, message: r.stabilized ? { t: tk('nanites: {name} is stabilized'), params: { name: patient.name } } : { t: tk('nanites: not stabilized yet, they try again every minute for 5 minutes') } };
  }
  // Unattended: the medkit runs the test alone, Rating × 2 [Rating]; its Rating caps the boxes, as for an untrained healer.
  const { roll, skillRating, trained } = o.unattended
    ? { roll: medkitAloneRoll(u, aloneLinesOf(u, o), tk('First Aid (the medkit alone) — {patient}')), skillRating: 0, trained: false }
    : healRoll(u, 'first_aid', linesOf(u, o), tk('First Aid — {patient}'));
  const net = Math.max(0, roll.hits - FIRST_AID_THRESHOLD);
  const boxes = firstAidBoxes(net, { skill: trained ? skillRating : rating(u), fullBodyArmor: o.fullBodyArmor, damage: damageOf(patient, o.type) });
  const t = treatmentOf(ctx, patient);
  if (boxes) healDamage(ctx, patient, boxes, o.type, { source: { t: FIRST_AID_ACTION.label }, silent: true });
  // healDamage may have closed the record (every track at 0): mark the set only while there are wounds left.
  if (patient.treatment === t) t.firstAid = true;
  let glitch = 0;
  if (roll.critGlitch) {
    glitch = 1 + Math.floor((loadedRng() || Math.random)() * 3);
    applyDamage(ctx, patient, glitch, o.type, { cause: 'treatment' });
  }
  const params: I18nParams = { hits: roll.hits, net, boxes, track: { t: o.type === 'S' ? tk('Stun') : tk('Physical') } };
  let message: I18nMessage = boxes ? { t: tk('{hits} hit(s), {net} net: {boxes} {track} box(es) healed'), params } : { t: tk('{hits} hit(s): no box healed'), params };
  if (glitch) message = { t: tk('{result} — critical glitch: +{n} box(es)'), params: { result: message, n: glitch } };
  if (u.inFight && boxes) message = { t: tk('{result} — {n} Combat Turns of care, one Complex Action each'), params: { result: message, n: boxes } };
  if (o.fullBodyArmor) message = { t: tk('{result} (full-body armor: halved)'), params: { result: message } };
  // Bleedout from a called shot (Run & Gun p. 114): First Aid + Logic [Mental] with 4 hits stops it.
  if (roll.hits >= 4 && (patient.afflictions || []).some((a) => a?.kind === 'bleedout')) {
    patient.afflictions = (patient.afflictions || []).filter((a) => a?.kind !== 'bleedout');
    message = { t: tk('{result} — the bleeding stops (Bleedout, Run & Gun p. 114)'), params: { result: message } };
  }
  return { hits: roll.hits, net, boxes, glitch, healer: healer.id, rollLogId: roll.logId, message };
}

/** Medicine allowed? Once per set, not in combat (SR5 pp. 207-208). */
function medicineCheck(u: HealUse): void {
  const { ctx, patient } = u;
  const o = healOptions(u);
  const refusal = medicineRefusal(patient.treatment, { inCombat: u.inFight });
  if (refusal) ctx.fail(refusal);
  if (!patient.condition.physical && !patient.condition.stun && !patient.condition.overflow) ctx.fail('{name} is not wounded', { name: patient.name });
  aloneCheck(u, o);
}

/** Medicine (SR5 pp. 207-208): Medicine + LOG [Mental]; the hits add dice to the healing tests of this wound set. */
function medicine(u: HealUse): GearUseResult {
  const { ctx, healer, patient } = u;
  const o = healOptions(u);
  applyMedkit(u);
  // Unattended: the medkit tends the patient alone, Rating × 2 [Rating], no healer skill (SR5 pp. 208, 450).
  const roll = o.unattended
    ? medkitAloneRoll(u, aloneLinesOf(u, o), tk('Medicine (unattended medkit) — {patient}'))
    : healRoll(u, 'medicine', linesOf(u, o), tk('Medicine — {patient}')).roll;
  const hits = roll.hits;
  const rollLogId = roll.logId;
  const t = treatmentOf(ctx, patient);
  t.medicine = o.unattended ? { dice: hits, byName: u.item!.name, unattended: true } : { dice: hits, byName: healer.name, byActorId: healer.id };
  return { hits, dice: hits, rollLogId, message: { t: tk('{hits} hit(s): +{hits} dice to the healing tests of these wounds'), params: { hits } } };
}

/** Stabilization allowed? Overflow damage, not stabilized yet (SR5 p. 209). */
function stabilizeCheck(u: HealUse): void {
  const refusal = stabilizeRefusal(u.patient.condition, u.patient.treatment);
  if (refusal) u.ctx.fail(refusal);
  aloneCheck(u, healOptions(u));
}

/** Bookkeeping of a stabilization test: one more try, stabilized on 3 hits. */
function afterStabilize(ctx: ActionContext, patient: Actor, hits: number): boolean {
  const t = treatmentOf(ctx, patient);
  t.stabilizeTries = (Number(t.stabilizeTries) || 0) + 1;
  if (hits < STABILIZE_THRESHOLD) return false;
  t.stabilized = true;
  delete t.bleedTurns;
  delete t.saviorTurns;
  return true;
}

/** Stabilization by a healer (SR5 p. 209): First Aid or Medicine + LOG [Mental] (3), −2 per earlier try. */
function stabilizeByHealer(u: HealUse): GearUseResult {
  const { ctx, patient } = u;
  const o = healOptions(u);
  applyMedkit(u);
  const tries = Number(patient.treatment?.stabilizeTries) || 0;
  const earlier = tries ? [{ label: 'earlier attempts', value: -2 * tries }] : [];
  // Unattended: the medkit stabilizes the patient alone, Rating × 2 [Rating] (SR5 pp. 209, 450).
  if (o.unattended) {
    const roll = medkitAloneRoll(u, [...aloneLinesOf(u, o), ...earlier], tk('Stabilization (the medkit alone) — {patient}'));
    return stabilizeResult(ctx, patient, roll);
  }
  if (o.skill === 'medicine' && skillPool(u.healer, 'medicine').defaulting && !u.item) ctx.fail('Medicine cannot be used untrained');
  const { roll } = healRoll(u, o.skill, [...linesOf(u, o), ...earlier], tk('Stabilization — {patient}'));
  return stabilizeResult(ctx, patient, roll);
}

/** Result of a stabilization test (threshold 3). */
function stabilizeResult(ctx: ActionContext, patient: Actor, roll: { hits: number; logId: string }): GearUseResult {
  const ok = afterStabilize(ctx, patient, roll.hits);
  const message: I18nMessage = ok ? { t: tk('{hits} hit(s): {name} is stabilized'), params: { hits: roll.hits, name: patient.name } } : { t: tk('{hits} hit(s): not stabilized (threshold 3)'), params: { hits: roll.hits } };
  return { hits: roll.hits, stabilized: ok, rollLogId: roll.logId, message };
}

/**
 * Stabilize a patient bleeding out (SR5 p. 209) without a healer's test: `auto` (the Stabilize spell, a trauma patch #60) or a fixed
 * `pool` rolled by the server (Savior Medkit nanites: Rating 6 for both First Aid and Logic, CF p. 154), −2 per earlier try,
 * threshold 3. Logged; returns whether the patient is now stabilized.
 */
export function stabilize(ctx: ActionContext, patient: Actor, opts: { pool?: number; limit?: number; auto?: boolean; source?: I18nParamValue; note?: string } = {}): { stabilized: boolean; hits?: number } {
  if (!(patient.condition.overflow > 0) || patient.treatment?.stabilized) return { stabilized: !!patient.treatment?.stabilized };
  const gmOnly = secretOf(patient) || undefined;
  if (opts.auto) {
    const t = treatmentOf(ctx, patient);
    t.stabilized = true;
    delete t.bleedTurns;
    delete t.saviorTurns;
    const key = opts.note || (opts.source ? tk('{name} is stabilized ({source}).') : tk('{name} is stabilized.'));
    ctx.log({ kind: 'combat', userId: ctx.user.id, author: patient.name, i18n: { key, params: { name: patient.name, ...(opts.source ? { source: opts.source } : {}) } }, gmOnly });
    return { stabilized: true };
  }
  const tries = Number(patient.treatment?.stabilizeTries) || 0;
  const pool = Math.max(0, Math.round(opts.pool || 0) - 2 * tries);
  const r = rollDice(pool, { limit: opts.limit || null, rng: loadedRng() });
  const ok = pool > 0 && afterStabilize(ctx, patient, r.hits);
  if (pool <= 0) treatmentOf(ctx, patient).stabilizeTries = tries + 1;
  const label = `${pool}`;
  const source = opts.source || '';
  ctx.log({
    kind: 'roll', userId: ctx.user.id, author: patient.name, text: label, gmOnly,
    roll: { ...r, label, labelI18n: { key: tk('Stabilization — {patient} ({source})'), params: { patient: patient.name, source } }, actorId: null, breakdown: `${opts.pool} dice${tries ? ` + earlier attempts −${2 * tries}` : ''}` },
  });
  const key = ok ? tk('{name} is stabilized ({source}): {hits} hit(s).') : tk('{name} is not stabilized yet ({source}): {hits} hit(s), threshold 3.');
  ctx.log({ kind: 'combat', userId: ctx.user.id, author: patient.name, i18n: { key, params: { name: patient.name, source, hits: r.hits } }, gmOnly });
  return { stabilized: ok, hits: r.hits };
}

// The trauma patch (35-gear, SR5 p. 451) stabilizes through the same helper.
gearHooks.stabilize = stabilize;

// The medkit rows of gear/use (35-gear): reach, charges, target and cost are done there; refusals checked before anything changes.
const fromGear = (u: GearUseContext): HealUse => ({ ctx: u.ctx, healer: u.actor, patient: u.target || u.actor, item: u.item, def: u.def, inFight: u.inFight, options: u.options, roll: u.roll });
registerGearHandler('firstAid', (u) => firstAid(fromGear(u)), (u) => firstAidCheck(fromGear(u)));
registerGearHandler('medicine', (u) => medicine(fromGear(u)), (u) => medicineCheck(fromGear(u)));
registerGearHandler('stabilize', (u) => stabilizeByHealer(fromGear(u)), (u) => stabilizeCheck(fromGear(u)));

/** heal/* payloads. */
interface HealPayload {
  actorId?: unknown;
  targetActorId?: unknown;
  gearId?: unknown;
  mapId?: unknown;
  modifier?: unknown;
  explode?: unknown;
  conditions?: unknown;
  ignore?: unknown;
  /** Healing switches: type, conditions (good…terrible), improvised, remote, uncooperative, fullBodyArmor, force, unattended, skill. */
  [k: string]: unknown;
}
/** The roll conditions (modifier switches) vs the healing conditions: the payload's `conditions` is the healing one when it is a word. */
function splitPayload(p: HealPayload): { options: Loose; rollConditions: unknown } {
  const options: Loose = {};
  for (const k of ['type', 'improvised', 'remote', 'uncooperative', 'fullBodyArmor', 'force', 'unattended', 'skill']) if (p[k] !== undefined) options[k] = p[k];
  if (isHealCondition(p.conditions)) options.conditions = p.conditions;
  else if (isHealCondition(p.healConditions)) options.conditions = p.healConditions;
  return { options, rollConditions: Array.isArray(p.conditions) ? p.conditions : p.rollConditions };
}

/**
 * A heal/* action: through the medkit's gear/use when a medkit is given (charges, reach, combat cost), else the same checks here.
 * `action` is the medkit row's definition (target, cost, inCombat).
 */
function runHeal(ctx: ActionContext, p: HealPayload, action: GearActionDef, check: (u: HealUse) => void, run: (u: HealUse) => GearUseResult) {
  const { options, rollConditions } = splitPayload(p);
  if (p.gearId) return useGear(ctx, { actorId: p.actorId, gearId: p.gearId, actionId: action.id, targetActorId: p.targetActorId, mapId: p.mapId, options, modifier: p.modifier, explode: p.explode, conditions: rollConditions, ignore: p.ignore });
  const healer = getActor(ctx, p.actorId);
  requireOwn(ctx, p.actorId);
  const map = mapOf(ctx, p.mapId);
  const patient = resolveTarget(ctx, healer, action, p.targetActorId, map) || healer;
  const inFight = inRunningFight(ctx, healer);
  if (action.inCombat === false && inFight) ctx.fail('Not in combat');
  const u: HealUse = {
    ctx, healer, patient, item: null, def: null, inFight, options,
    roll: { modifier: Math.max(-30, Math.min(30, Math.round(Number(p.modifier) || 0))), explode: !!p.explode, conditions: rollConditions, ignore: p.ignore },
  };
  check(u);
  if (inFight) recordAction(ctx, { actorId: healer.id }, { type: action.cost, label: { t: action.label }, auto: true, actionId: action.id });
  const res = run(u);
  const other = patient.id !== healer.id;
  const params: I18nParams = { actor: healer.name, action: { t: action.label }, ...(other ? { target: patient.name } : {}), ...(res.message ? { result: res.message } : {}) };
  const key = other ? tk('{actor}: {action} on {target}: {result}') : tk('{actor}: {action}: {result}');
  ctx.log({ kind: inFight ? 'combat' : 'system', userId: ctx.user.id, author: healer.name, i18n: { key, params }, gmOnly: hiddenNpc(ctx, healer, map) || undefined });
  const { message, roll: _roll, ...data } = res;
  return { actionId: action.id, result: { ...data, ...(message ? { message } : {}) } };
}

// ---------------------------------------------------------------------------
// Magic (47-magic): Heal and Stabilize spells
// ---------------------------------------------------------------------------
const HEAL_SPELL = 'c09e8bb5-4bed-44f9-a41c-bed6a4deb871';
const STABILIZE_SPELL = '6f9b1dd2-b0e7-4e3f-a140-72c987b77705';
/** Is this spell Heal or Stabilize (catalog id, else the English / French name)? */
export function healSpellKind(spell: { catalogId?: string; name?: string; nameEn?: string; nameFr?: string } | null | undefined): 'heal' | 'stabilize' | null {
  if (!spell) return null;
  if (spell.catalogId === HEAL_SPELL) return 'heal';
  if (spell.catalogId === STABILIZE_SPELL) return 'stabilize';
  const names = [spell.name, spell.nameEn, spell.nameFr].map((n) => String(n || '').trim().toLowerCase());
  if (names.some((n) => n === 'heal' || n === 'soins')) return 'heal';
  if (names.some((n) => n === 'stabilize' || n === 'stabilisation')) return 'stabilize';
  return null;
}
/** Before casting Heal (SR5 pp. 206, 209, 288): once per wound set, and it cannot stabilize a patient bleeding out. */
export function checkMagicHeal(ctx: ActionContext, target: Actor): void {
  if (target.treatment?.magicHeal) ctx.fail('{name} was already healed by magic for these wounds', { name: target.name });
  if (bleeding(target)) ctx.fail('{name} is bleeding out: Heal cannot stabilize, stabilize first', { name: target.name });
}
/** Before casting Stabilize (SR5 p. 289): a patient bleeding out, Force ≥ the overflow. */
export function checkMagicStabilize(ctx: ActionContext, target: Actor, force: number): void {
  const refusal = stabilizeRefusal(target.condition, target.treatment);
  if (refusal) ctx.fail(refusal);
  if (force < target.condition.overflow) ctx.fail('Stabilize needs a Force of at least {n} (the overflow damage)', { n: target.condition.overflow });
}
/** Heal spell (SR5 p. 288): each hit heals a Physical box (the cast is already limited by Force). Drain cannot be healed (p. 208). */
export function magicHeal(ctx: ActionContext, caster: Actor, target: Actor, hits: number): number {
  const n = Math.max(0, Math.round(hits));
  if (!n || (!target.condition.physical && !target.condition.overflow)) return 0;
  const t = treatmentOf(ctx, target);
  const r = healDamage(ctx, target, n, 'P', { source: { t: tk('Heal spell') } });
  if (target.treatment === t) t.magicHeal = true;
  ctx.log({
    kind: 'magic', userId: ctx.user.id, author: caster.name,
    i18n: { key: tk('{name} heals {target}: {n} Physical box(es). Drain damage cannot be healed by magic (SR5 p. 208).'), params: { name: caster.name, target: target.name, n: r.healed } },
    magic: { event: 'cast', actorId: caster.id }, gmOnly: (secretOf(caster) || secretOf(target)) || undefined,
  });
  return r.healed;
}
/** Stabilize spell (SR5 p. 289): stable once the spell is permanent. */
export function magicStabilize(ctx: ActionContext, caster: Actor, target: Actor, spellName: I18nParamValue): boolean {
  return stabilize(ctx, target, { auto: true, source: spellName, note: tk('{name} is stabilized ({source}): stable once the spell is permanent.') }).stabilized;
}

// ---------------------------------------------------------------------------
// Bleeding out (SR5 p. 209): one box every BOD minutes = BOD × 20 Combat Turns
// ---------------------------------------------------------------------------
combatHooks.push((ctx: ActionContext, c: CombatState, event: string) => {
  if (event !== 'newTurn') return;
  const ids = new Set((c.entries || []).filter((e) => e.actorId && !e.out).map((e) => e.actorId as ActorId));
  for (const id of ids) {
    const a = ctx.state.actors[id];
    if (!a || dead(a) || !bleeding(a)) continue;
    const t = treatmentOf(ctx, a);
    // Savior Medkit nanites: a stabilization test every minute for 5 minutes (CF p. 154).
    if (t.saviorTurns && t.saviorTurns > 0) {
      t.saviorTurns -= 1;
      if ((SAVIOR_TURNS - t.saviorTurns) % TURNS_PER_MINUTE === 0 && stabilize(ctx, a, { pool: 12, limit: 6, source: { t: tk('Savior Medkit') } }).stabilized) continue;
      if (t.saviorTurns <= 0) delete t.saviorTurns;
    }
    t.bleedTurns = (Number(t.bleedTurns) || 0) + 1;
    if (t.bleedTurns >= bleedInterval(attr(a, 'BOD'))) bleed(ctx, a);
  }
});
/** One bleeding box (logged), the count starts again. */
function bleed(ctx: ActionContext, a: Actor): void {
  const t = treatmentOf(ctx, a);
  t.bleedTurns = 0;
  ctx.log({ kind: 'combat', userId: ctx.user.id, author: a.name, i18n: { key: tk('🩸 {name} is bleeding out: +1 box (every {n} min).'), params: { name: a.name, n: attr(a, 'BOD') } }, gmOnly: secretOf(a) || undefined });
  applyDamage(ctx, a, 1, 'P', { cause: 'bleed' });
}

// ---------------------------------------------------------------------------
// Natural recovery (SR5 p. 207) when days pass
// ---------------------------------------------------------------------------
/** Sum of the unconditional `stat` modifiers of a recovery test (stunRecovery / physicalRecovery). */
function recoveryMod(a: Actor, test: 'stunRecovery' | 'physicalRecovery'): number {
  const pm = poolModifiers(actorModifiers(a), { test } as Parameters<typeof poolModifiers>[1], { conditions: [] });
  return pm.lines.filter((l) => l.state === 'applied').reduce((n, l) => n + (Number(l.value) || 0), 0);
}

/** Rest `days` for one actor: rolls, condition, treatment, one log entry. null when there was nothing to heal. */
function recover(ctx: ActionContext, a: Actor, days: number): HealLogInfo | null {
  const c = a.condition;
  if (!c || (!c.stun && !c.physical && !c.overflow) || dead(a)) return null;
  const gmOnly = a.type === 'npc' || undefined;
  if (bleeding(a)) {
    ctx.log({ kind: 'system', userId: ctx.user.id, author: a.name, i18n: { key: tk('🩸 {name} is bleeding out and does not heal: stabilize first (SR5 p. 209).'), params: { name: a.name } }, gmOnly });
    return null;
  }
  // A stim patch still running (35-gear actor.effects, SR5 p. 451): no rest.
  if ((a.effects || []).some((e) => e && e.noRest && e.phase === 'active')) {
    ctx.log({ kind: 'system', userId: ctx.user.id, author: a.name, i18n: { key: tk('{name} cannot rest while a stim patch runs (SR5 p. 451).'), params: { name: a.name } }, gmOnly });
    return null;
  }
  const d = deriveFull(a);
  const t = a.treatment;
  const plan = recoveryPlan({
    days, bod: attr(a, 'BOD'), wil: attr(a, 'WIL'), tracks: { stun: c.stun, physical: c.physical, overflow: c.overflow },
    monitors: { stun: d.stunMonitor, physical: d.physicalMonitor, overflowMax: d.overflowMax },
    medicineDice: t?.medicine?.dice, stunMod: recoveryMod(a, 'stunRecovery'), physicalMod: recoveryMod(a, 'physicalRecovery'), skipDays: t?.skipDays,
  }, loadedRng() || Math.random);
  const wasStatus = statusOf(a);
  c.stun = plan.tracks.stun;
  c.physical = plan.tracks.physical;
  c.overflow = plan.tracks.overflow;
  if (!c.stun && !c.physical && !c.overflow) delete a.treatment;
  else if (plan.skipDays) treatmentOf(ctx, a).skipDays = plan.skipDays;
  else if (a.treatment) delete a.treatment.skipDays;
  syncHealth(ctx.state, a, wasStatus);
  const info: HealLogInfo = {
    event: 'recovery', actorId: a.id, days, stun: plan.stunHealed, physical: plan.physicalHealed, rolls: plan.rolls,
    ...(plan.damage ? { damage: plan.damage } : {}), ...(plan.skipped ? { skipped: plan.skipped } : {}),
  };
  const params: I18nParams = { name: a.name, days: formatDaysI18n(days), s: plan.stunHealed, p: plan.physicalHealed, d: plan.damage, k: plan.skipped };
  let key = tk('🩹 {name} rests {days}: −{s} Stun, −{p} Physical');
  if (plan.damage) key = tk('🩹 {name} rests {days}: −{s} Stun, −{p} Physical (critical glitch: +{d} box(es))');
  else if (plan.skipped) key = tk('🩹 {name} rests {days}: −{s} Stun, −{p} Physical ({k} day(s) lost to glitches)');
  ctx.log({ kind: 'system', userId: ctx.user.id, author: a.name, i18n: { key, params }, heal: info, gmOnly } as Partial<LogEntry> as LogEntry);
  return info;
}

/** Who recovers when days pass: PCs (NPCs with heal.settings.npcRecovery), in `actorIds` or all, alive and wounded. */
downtimeHooks.push((ctx, days, actorIds, opts) => {
  if (opts?.recover === false) return;
  const only = actorIds ? new Set(actorIds) : null;
  const npcs = !!slice(ctx.state).settings.npcRecovery;
  for (const a of Object.values(ctx.state.actors || {})) {
    if (!a || (only && !only.has(a.id))) continue;
    if (a.type !== 'pc' && !npcs) continue;
    if (a.retired) continue;
    recover(ctx, a, days);
  }
});

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------
const actions: ServerModule['actions'] = {
  // { actorId, targetActorId, gearId, type?: 'P'|'S', conditions, improvised?, remote?, uncooperative?, fullBodyArmor?, modifier?,
  //   explode?, rollConditions?, force? (GM) } → { actionId, result: { hits, net, boxes, … , message }, spent? }
  'heal/firstAid': {
    role: 'any',
    handler(ctx: ActionContext, p: HealPayload = {}) {
      if (!p.gearId) ctx.fail('First Aid needs a medkit (even an empty one)');
      return runHeal(ctx, p, FIRST_AID_ACTION, firstAidCheck, firstAid);
    },
  },
  // { actorId, targetActorId, gearId?, conditions, …, unattended? } → { actionId, result: { hits, dice, message } }
  'heal/medicine': {
    role: 'any',
    handler(ctx: ActionContext, p: HealPayload = {}) {
      return runHeal(ctx, p, MEDICINE_ACTION, medicineCheck, medicine);
    },
  },
  // { actorId, targetActorId, gearId?, skill: 'first_aid'|'medicine', conditions, … } → { actionId, result: { hits, stabilized, message } }
  'heal/stabilize': {
    role: 'any',
    handler(ctx: ActionContext, p: HealPayload = {}) {
      return runHeal(ctx, p, STABILIZE_ACTION, stabilizeCheck, stabilizeByHealer);
    },
  },
  // GM: one bleeding box now (outside combat there is no clock). { actorId } → { condition }
  'heal/bleed': {
    role: 'gm',
    handler(ctx: ActionContext, { actorId }: { actorId?: unknown } = {}) {
      const a = getActor(ctx, actorId);
      if (!bleeding(a)) ctx.fail('{name} is not bleeding out', { name: a.name });
      bleed(ctx, a);
      return { condition: { ...a.condition } };
    },
  },
  // GM: natural recovery for one actor without moving the calendar. { actorId, days } → HealLogInfo | null
  'heal/rest': {
    role: 'gm',
    handler(ctx: ActionContext, { actorId, days }: { actorId?: unknown; days?: unknown } = {}) {
      const a = getActor(ctx, actorId);
      const n = Math.floor(Number(days));
      if (!(n >= 1)) ctx.fail('Invalid number of days');
      if (!a.condition.stun && !a.condition.physical && !a.condition.overflow) ctx.fail('{name} is not wounded', { name: a.name });
      return recover(ctx, a, Math.min(n, 3650));
    },
  },
  // GM: the doctor stopped tending the patient (SR5 p. 208): the Medicine dice are gone. { actorId }
  'heal/clearMedicine': {
    role: 'gm',
    handler(ctx: ActionContext, { actorId }: { actorId?: unknown } = {}) {
      const a = getActor(ctx, actorId);
      if (!a.treatment?.medicine) ctx.fail('{name} is not under medical care', { name: a.name });
      delete a.treatment.medicine;
      ctx.log({ kind: 'system', userId: ctx.user.id, author: a.name, i18n: { key: tk('{name} is no longer under medical care.'), params: { name: a.name } }, gmOnly: secretOf(a) || undefined });
      return { ok: true };
    },
  },
  // GM: { npcRecovery?: boolean }
  'heal/settings': {
    role: 'gm',
    handler(ctx: ActionContext, p: { npcRecovery?: unknown } = {}) {
      const s = slice(ctx.state).settings;
      if (p.npcRecovery !== undefined) s.npcRecovery = !!p.npcRecovery;
      return { ...s };
    },
  },
};

if (process.env.SR_HEAL_TEST === '1') {
  /** Test hook only: { faces: number[] } loads the dice of every healing roll (cycled in order); [] = random. */
  actions['heal/testDice'] = {
    role: 'gm',
    handler(_ctx: ActionContext, p: { faces?: unknown } = {}) {
      testFaces = Array.isArray(p.faces) ? p.faces.slice(0, 200).map((f) => Math.max(1, Math.min(6, Math.round(Number(f)) || 1))) : [];
      testIndex = 0;
      return { faces: testFaces };
    },
  };
}

const mod: ServerModule = {
  name: 'heal',
  init(state: TableState) {
    slice(state);
  },
  actions,
};
export default mod;
