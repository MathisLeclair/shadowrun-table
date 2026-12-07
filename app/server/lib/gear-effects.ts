// Timed effects (`actor.effects`): drugs, slap patches, crashes and GM custom effects. Used only by server/modules/35-gear.ts, the
// one writer of `actor.effects` (gear/use, gear/addEffect, gear/endEffect, its combat and downtime hooks). No new clock:
// - out of combat: real time `{ ts }`, like afflictions;
// - while a fight runs: `{ paused: msLeft }`, 3 000 ms off per Combat Turn (SR5 p. 49);
// - a day or more: `{ day }` against training.daysElapsed;
// - the GM advancing the campaign clock (51-clock) brings the first two closer by that much (shiftEffects).
// Attribute / initiative dice bonuses are baked into actor.augmented / actor.initiative when the effect becomes active (recorded
// in effect.bonus, which collectModifiers' settleBaked reads) and taken back off when it ends. See docs/modules/gear-actions.md.
import { attr } from '../../shared/sr5.ts';
import { COMBAT_TURN_MS, crashDefOf, phaseOver, resolveMods } from '../../shared/drugs.ts';
import { removeBonus } from './augment.ts';
import { applyDamage } from '../modules/10-characters.ts';
import type { SubstanceMod } from '../../shared/drugs.ts';
import type { ActionContext, ActiveEffect, ActiveEffectKind, ActiveEffectMod, ActiveEffectUntil, Actor, ActorId, AttrKey, BiName, ItemBonus, TableState } from '../../shared/types.ts';

/** Marker for the i18n checker: English keys stored as data, translated by the client. */
const tk = (s: string): string => s;

/** Hooks other modules fill at load time (no import cycle): forced astral perception (47-magic). */
export const effectHooks: {
  /** Deepweed: put an Awakened actor in astral perception (on) or back (off). Returns false when nothing changed. */
  astral?: (ctx: ActionContext, actor: Actor, on: boolean) => boolean;
} = {};

export const daysNow = (state: TableState): number => Math.max(0, Math.round(Number(state.training?.daysElapsed) || 0));
const fightRunning = (ctx: ActionContext): boolean => !!ctx.state.combat?.active;
const secret = (a: Actor): boolean | undefined => (a.type === 'npc' && !!a.hidden) || undefined;
const effectsOf = (a: Actor): ActiveEffect[] => (Array.isArray(a.effects) ? a.effects : (a.effects = []));

/** When a phase of `dur` started now (or at `base`, a past end time out of combat) ends. */
export function untilFrom(ctx: ActionContext, dur: { ms?: number; days?: number }, base?: number): ActiveEffectUntil {
  if (dur.days) return { day: daysNow(ctx.state) + Math.max(1, Math.round(dur.days)) };
  const ms = Math.max(0, Math.round(dur.ms || 0));
  if (fightRunning(ctx)) return { paused: ms };
  return { ts: (base ?? ctx.now) + ms };
}

/** Bake the attribute / initiative dice modifiers (the change really made: initiative dice stay within 1-5). */
function bake(a: Actor, mods: ActiveEffectMod[]): ItemBonus | undefined {
  const out: ItemBonus = {};
  for (const m of mods) {
    const v = Math.round(Number(m.value) || 0);
    if (m.type === 'attribute' && m.target) {
      const k = m.target as AttrKey;
      a.augmented = a.augmented || {};
      a.augmented[k] = (Number(a.augmented[k]) || 0) + v;
      if (!a.augmented[k]) delete a.augmented[k];
      (out.attributes = out.attributes || {})[k] = ((out.attributes || {})[k] || 0) + v;
    } else if (m.type === 'initiativeDice') {
      a.initiative = a.initiative || { dice: 1, bonus: 0 };
      const before = Math.max(1, Math.min(5, Number(a.initiative.dice) || 1));
      a.initiative.dice = Math.max(1, Math.min(5, before + v));
      out.initiativeDice = (out.initiativeDice || 0) + (a.initiative.dice - before);
    }
  }
  return out.attributes || out.initiativeDice !== undefined ? out : undefined;
}

export interface EffectSpec {
  kind: ActiveEffectKind;
  defId: string;
  name: BiName;
  source: string;
  page: number;
  effects: SubstanceMod[];
  /** ms before it takes effect (0 = at once). */
  speedMs?: number;
  duration: { ms?: number; days?: number };
  then?: string;
  onEnd?: { stun?: number };
  noRest?: boolean;
  astral?: boolean;
  notes?: string[];
  byActorId?: ActorId;
}

/** Start a timed effect on an actor (onset while the Speed runs, else active at once). Returns the effect. */
export function startEffect(ctx: ActionContext, a: Actor, spec: EffectSpec, base?: number): ActiveEffect {
  const e: ActiveEffect = {
    id: ctx.uid('eff'), kind: spec.kind, defId: spec.defId, name: spec.name, source: spec.source, page: spec.page,
    effects: spec.effects.map((m) => ({ ...m })), phase: 'onset', until: { ts: ctx.now }, duration: spec.duration,
    ...(spec.then ? { then: spec.then } : {}), ...(spec.onEnd?.stun ? { onEnd: { stun: spec.onEnd.stun } } : {}),
    ...(spec.noRest ? { noRest: true } : {}), ...(spec.astral ? { astral: true } : {}), ...(spec.notes?.length ? { notes: spec.notes } : {}),
    ...(spec.byActorId ? { byActorId: spec.byActorId } : {}), ts: ctx.now,
  };
  effectsOf(a).push(e);
  if (spec.speedMs && spec.speedMs > 0) e.until = untilFrom(ctx, { ms: spec.speedMs }, base);
  else activate(ctx, a, e, base, true);
  return e;
}

/** The Speed ran out (or there was none): the effects count, attribute / initiative bonuses baked. */
function activate(ctx: ActionContext, a: Actor, e: ActiveEffect, base?: number, silent = false): void {
  e.phase = 'active';
  // `setTo` (Novacoke's crash) is resolved against the attribute as it is now.
  e.effects = resolveMods(e.effects as SubstanceMod[], (k) => attr(a, k as AttrKey));
  const bonus = bake(a, e.effects);
  if (bonus) e.bonus = bonus;
  else delete e.bonus;
  e.until = untilFrom(ctx, e.duration, base);
  if (e.astral) {
    // Deepweed (SR5 p. 411): forced astral perception, through 47-magic; else a reminder for the GM.
    if (!effectHooks.astral?.(ctx, a, true)) {
      ctx.log({ kind: 'system', userId: ctx.user.id, author: a.name, gmOnly: secret(a), i18n: { key: tk('{name} perceives the astral plane, forced by {effect}.'), params: { name: a.name, effect: e.name } } });
    }
  }
  if (!silent) ctx.log({ kind: fightRunning(ctx) ? 'combat' : 'system', userId: ctx.user.id, author: a.name, gmOnly: secret(a), i18n: { key: tk('💊 {effect} takes effect on {name}.'), params: { effect: e.name, name: a.name } } });
}

/**
 * End an effect: its bonus taken back off, the unresisted Stun applied, the crash started for the same duration, a log line.
 * `crash: false` (the GM): no crash and no Stun. `base`: the time it really ended (out of combat), for the crash's end.
 */
export function endEffect(ctx: ActionContext, a: Actor, e: ActiveEffect, { crash = true, base, why = 'over' }: { crash?: boolean; base?: number; why?: 'over' | 'now' } = {}): ActiveEffect | null {
  a.effects = effectsOf(a).filter((x) => x.id !== e.id);
  if (e.phase === 'active') {
    removeBonus(a, e.bonus);
    if (e.astral) effectHooks.astral?.(ctx, a, false);
  }
  const kind = fightRunning(ctx) ? 'combat' : 'system';
  ctx.log({
    kind, userId: ctx.user.id, author: a.name, gmOnly: secret(a),
    i18n: { key: why === 'now' ? tk('{effect} ends on {name}.') : tk('{effect} wears off on {name}.'), params: { effect: e.name, name: a.name } },
  });
  // A drug still waiting for its Speed does nothing when removed.
  if (!crash || e.phase !== 'active') return null;
  let next: ActiveEffect | null = null;
  const c = e.then ? crashDefOf(e.then) : null;
  if (c) {
    next = startEffect(ctx, a, {
      kind: 'crash', defId: e.then!, name: c.crash.name, source: c.drug.source, page: c.drug.page, effects: c.crash.effects, duration: e.duration,
      ...(c.crash.notes ? { notes: c.crash.notes } : {}), ...(e.byActorId ? { byActorId: e.byActorId } : {}),
    }, base);
    ctx.log({ kind, userId: ctx.user.id, author: a.name, gmOnly: secret(a), i18n: { key: tk('{name} crashes: {effect}.'), params: { name: a.name, effect: c.crash.name } } });
  }
  const stun = Math.max(0, Math.round(Number(e.onEnd?.stun) || 0));
  if (stun) applyDamage(ctx, a, stun, 'S');
  return next;
}

/** The base time of a phase that ran out out of combat (its own end), for what follows it. */
const endTs = (e: ActiveEffect): number | undefined => (e.until as { ts?: number }).ts;

/** Move every effect whose phase ran out: onset → active, active → ended (crash, Stun). Returns true when something changed. */
export function sweepEffects(ctx: ActionContext, actorIds: ActorId[] | null = null): boolean {
  let changed = false;
  const days = daysNow(ctx.state);
  const only = actorIds ? new Set(actorIds) : null;
  for (const a of Object.values(ctx.state.actors || {})) {
    if (!a || !Array.isArray(a.effects) || !a.effects.length || (only && !only.has(a.id))) continue;
    for (let guard = 0; guard < 20; guard++) {
      const e = a.effects.find((x) => x && phaseOver(x, ctx.now, days));
      if (!e) break;
      changed = true;
      const base = endTs(e);
      if (e.phase === 'onset') activate(ctx, a, e, base);
      else endEffect(ctx, a, e, { base });
    }
  }
  return changed;
}

/** A fight starts: running real-time effects freeze (`{ paused: msLeft }`). */
export function pauseEffects(ctx: ActionContext): void {
  for (const a of Object.values(ctx.state.actors || {})) {
    for (const e of a?.effects || []) {
      const u = e.until as { ts?: number };
      if (u.ts !== undefined) e.until = { paused: Math.max(0, u.ts - ctx.now) };
    }
  }
}
/** A fight ends: paused effects run again in real time. */
export function resumeEffects(ctx: ActionContext): void {
  for (const a of Object.values(ctx.state.actors || {})) {
    for (const e of a?.effects || []) {
      const u = e.until as { paused?: number };
      if (u.paused !== undefined) e.until = { ts: ctx.now + Math.max(0, u.paused) };
    }
  }
}
/**
 * The campaign clock moved by `ms` (clock/advance, 51-clock): every effect counted in real time or Combat Turns is brought that
 * much closer to its end. sweepEffects then ends what ran out (with the crash, started at the real end time).
 */
export function shiftEffects(ctx: ActionContext, ms: number): void {
  const d = Math.max(0, Math.round(ms));
  if (!d) return;
  for (const a of Object.values(ctx.state.actors || {})) {
    for (const e of a?.effects || []) {
      const u = e.until as { ts?: number; paused?: number };
      if (u.ts !== undefined) e.until = { ts: u.ts - d };
      else if (u.paused !== undefined) e.until = { paused: Math.max(0, u.paused - d) };
    }
  }
}
/** A new Combat Turn: 3 seconds off every paused effect. */
export function tickCombatTurn(ctx: ActionContext): void {
  for (const a of Object.values(ctx.state.actors || {})) {
    for (const e of a?.effects || []) {
      const u = e.until as { paused?: number };
      if (u.paused !== undefined) e.until = { paused: Math.max(0, u.paused - COMBAT_TURN_MS) };
    }
  }
}

/**
 * Days pass (training/advanceDays): every effect counted in real time or Combat Turns ends (with its crash, which ends too), the
 * day ones count the days. `actorIds` (the calendar did not move): their day effects are brought `days` closer.
 */
export function advanceEffects(ctx: ActionContext, days: number, actorIds: ActorId[] | null): void {
  const only = actorIds ? new Set(actorIds) : null;
  const short = (e: ActiveEffect) => (e.until as { day?: number }).day === undefined;
  for (const a of Object.values(ctx.state.actors || {})) {
    if (!a || !Array.isArray(a.effects) || !a.effects.length || (only && !only.has(a.id))) continue;
    if (only) for (const e of a.effects) if ((e.until as { day?: number }).day !== undefined) e.until = { day: (e.until as { day: number }).day - days };
    for (let guard = 0; guard < 20; guard++) {
      const e = a.effects.find((x) => x && short(x));
      if (!e) break;
      if (e.phase === 'onset') activate(ctx, a, e);
      if (short(e)) endEffect(ctx, a, e);
    }
  }
  sweepEffects(ctx, actorIds);
}

/** An effect of this drug (or its crash) running on the actor. */
export const runningDrug = (a: Actor, defId: string): ActiveEffect | null => (a.effects || []).find((e) => e && e.defId === defId) || null;
