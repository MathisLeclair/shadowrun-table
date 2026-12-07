// Campaign clock (#203): time of day on top of the downtime day (state.training.daysElapsed), the GM's advance / set actions,
// and the two other ways time passes: a fight ending (3 s per Combat Turn, SR5 p. 49) and downtime days. What happens when
// time passes is in the time hooks (lib/clock.ts), filled by the modules that care. See docs/modules/clock.md.
import { combatHooks } from './30-combat.ts';
import { downtimeHooks } from '../lib/downtime.ts';
import { clockOf, dayOf, passDays, passTime } from '../lib/clock.ts';
import { COMBAT_TURN_SEC, MAX_ADVANCE_SEC, addDays, advanceClock, cleanIsoDate, fmtClockTime, fmtSpan, parseClockTime, secondsUntil, timeOfDay, worldDate } from '../../shared/clock.ts';
import type { ActionContext, ActionDef, I18nParams, ServerModule } from '../../shared/types.ts';

/** Marker for the i18n checker: English keys stored as data, translated by the client. */
const tk = (s: string): string => s;

function clockLog(ctx: ActionContext, key: string, params: I18nParams, gmOnly = false): void {
  ctx.log({ kind: 'system', userId: ctx.user.id, author: 'Clock', authorI18n: { key: 'Clock' }, i18n: { key, params }, ...(gmOnly ? { gmOnly: true } : {}) });
}

/** A time of day from the client: 'HH:MM' or seconds since midnight; null when missing or invalid. */
function timeIn(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? timeOfDay(v) : null;
  return parseClockTime(v);
}

interface AdvancePayload {
  /** Seconds to pass (1 … 86 400). */
  seconds?: unknown;
  /** Or: up to the next sunrise / sunset. */
  to?: unknown;
}
interface SetPayload {
  /** Time of day: 'HH:MM' or seconds. */
  time?: unknown;
  /** In-world date of today (ISO), '' to drop the calendar date. */
  date?: unknown;
  sunrise?: unknown;
  sunset?: unknown;
}

const actions: Record<string, ActionDef> = {
  /** GM: { seconds } or { to: 'sunrise' | 'sunset' } — time passes; the time hooks run (spirits, background counts, effects). */
  'clock/advance': {
    role: 'gm',
    handler(ctx: ActionContext, p: AdvancePayload = {}) {
      const c = clockOf(ctx.state);
      let seconds: number;
      if (p.to === 'sunrise' || p.to === 'sunset') seconds = secondsUntil(c.time, p.to === 'sunrise' ? c.sunrise : c.sunset);
      else {
        seconds = Math.round(Number(p.seconds));
        if (!Number.isFinite(seconds) || seconds < 1 || seconds > MAX_ADVANCE_SEC) ctx.fail('Give a time between 1 second and 24 hours');
      }
      // Logged first, so what the time hooks log (spirits leaving, background counts fading) reads after it.
      const next = advanceClock(dayOf(ctx.state), c, seconds);
      const params = { span: fmtSpan(seconds), time: fmtClockTime(next.time), day: next.day };
      if (next.days) clockLog(ctx, tk('🕒 {span} pass: day {day} begins, it is {time}.'), params);
      else clockLog(ctx, tk('🕒 {span} pass: it is {time}.'), params);
      const r = passTime(ctx, seconds, 'clock');
      return { seconds: r.seconds, days: r.days, sunrises: r.sunrises, sunsets: r.sunsets, time: c.time, day: dayOf(ctx.state) };
    },
  },

  /**
   * GM: { time?, date?, sunrise?, sunset? } — set the clock (a correction: no time passes, no hook runs). `date` is today's in-world
   * date; the day number does not change (the date of day 0 moves instead).
   */
  'clock/set': {
    role: 'gm',
    handler(ctx: ActionContext, p: SetPayload = {}) {
      const c = clockOf(ctx.state);
      const day = dayOf(ctx.state);
      // Everything is checked before anything changes (a refused set leaves the clock as it was).
      const next = { ...c };
      if (p.time !== undefined) {
        const t = timeIn(p.time);
        if (t === null) ctx.fail('Invalid time (HH:MM)');
        next.time = t;
      }
      if (p.date !== undefined) {
        if (p.date === '' || p.date === null) delete next.epoch;
        else {
          const epoch = addDays(cleanIsoDate(p.date), -day);
          if (!epoch) ctx.fail('Invalid date');
          next.epoch = epoch;
        }
      }
      for (const k of ['sunrise', 'sunset'] as const) {
        if (p[k] === undefined) continue;
        const t = timeIn(p[k]);
        if (t === null) ctx.fail('Invalid time (HH:MM)');
        next[k] = t;
      }
      if (next.sunrise === next.sunset) ctx.fail('Sunrise and sunset cannot be at the same time');
      const moved = next.time !== c.time || next.epoch !== c.epoch;
      ctx.state.clock = next;
      if (moved) {
        const date = worldDate(next, day);
        if (date) clockLog(ctx, tk('🕒 The GM sets the clock: {date}, {time}.'), { date, time: fmtClockTime(next.time) });
        else clockLog(ctx, tk('🕒 The GM sets the clock: day {day}, {time}.'), { day, time: fmtClockTime(next.time) });
      }
      return { ...next, day };
    },
  },
};

// A fight ended: the clock moves by the Combat Turns played (timed effects already counted them turn by turn, 35-gear).
combatHooks.push((ctx, c, event) => {
  if (event === 'end' && c?.active) passTime(ctx, Math.max(1, Number(c.round) || 1) * COMBAT_TURN_SEC, 'combat');
});
// Downtime moved the calendar (not when it was for a few characters only): the time hooks see those days pass.
downtimeHooks.push((ctx, days, actorIds) => {
  if (!actorIds) passDays(ctx, days);
});

const mod: ServerModule = {
  name: 'clock',
  init(state) {
    clockOf(state);
  },
  actions,
};

export default mod;
