// Campaign clock (#203): time hooks, and the one function that moves the clock. Like the downtime hooks (lib/downtime.ts),
// modules register at load time: unbound spirits leave at sunrise / sunset and background counts fade (47-magic), timed
// effects end (35-gear). A hook mutates ctx.state and logs; an error is logged, never thrown.
//
// Who moves the clock (`source`):
// - 'clock': the GM's clock/advance (51-clock): + 10 min, + 1 h, to the next sunrise…;
// - 'combat': a fight ended (combat/end): 3 seconds per Combat Turn played (SR5 p. 49); timed effects already counted them;
// - 'downtime': training/advanceDays moved the day (50-training); the day effects already ended (35-gear advanceEffects).
import { advanceClock, normalizeClock, DAY_SEC, MAX_ADVANCE_SEC } from '../../shared/clock.ts';
import type { ActionContext, ClockState, TableState } from '../../shared/types.ts';

export type TimeSource = 'clock' | 'combat' | 'downtime';

/** One passage of time, as the hooks see it (the clock and day are already moved). */
export interface TimePassage {
  /** Seconds that passed. */
  seconds: number;
  source: TimeSource;
  /** Midnights passed (the day moved by this much). */
  days: number;
  sunrises: number;
  sunsets: number;
}
export type TimeHook = (ctx: ActionContext, p: TimePassage) => void;
export const timeHooks: TimeHook[] = [];

/** Run every time hook (errors logged, like combatHooks). */
export function runTimeHooks(ctx: ActionContext, p: TimePassage): void {
  for (const fn of timeHooks) {
    try {
      fn(ctx, p);
    } catch (err) {
      console.error('[clock] hook:', (err as Error).message);
    }
  }
}

/** state.clock, created or repaired in place (callers may hold it across passTime). */
export function clockOf(state: TableState): ClockState {
  const n = normalizeClock(state.clock);
  if (!state.clock || typeof state.clock !== 'object' || Array.isArray(state.clock)) return (state.clock = n);
  const c = state.clock;
  c.time = n.time;
  c.sunrise = n.sunrise;
  c.sunset = n.sunset;
  if (n.epoch) c.epoch = n.epoch;
  else delete c.epoch;
  return c;
}

/** The campaign day (training.daysElapsed). */
export const dayOf = (state: TableState): number => Math.max(0, Math.round(Number(state.training?.daysElapsed) || 0));

/**
 * Time passes: the clock moves by `seconds` (at most a day), the day with it when midnight is passed (calendar only: training
 * and natural recovery stay on the downtime advance), then every time hook runs. Returns what passed.
 */
export function passTime(ctx: ActionContext, seconds: number, source: Exclude<TimeSource, 'downtime'>): TimePassage {
  const c = clockOf(ctx.state);
  const s = Math.max(0, Math.min(MAX_ADVANCE_SEC, Math.round(seconds)));
  const r = advanceClock(dayOf(ctx.state), c, s);
  c.time = r.time;
  if (r.days && ctx.state.training) ctx.state.training.daysElapsed = r.day;
  const p: TimePassage = { seconds: s, source, days: r.days, sunrises: r.sunrises, sunsets: r.sunsets };
  if (s) runTimeHooks(ctx, p);
  return p;
}

/** Days of downtime passed (the day was already moved by training/advanceDays): the time hooks see every sunrise and sunset. */
export function passDays(ctx: ActionContext, days: number): TimePassage {
  const d = Math.max(0, Math.round(days));
  const p: TimePassage = { seconds: d * DAY_SEC, source: 'downtime', days: d, sunrises: d, sunsets: d };
  if (d) runTimeHooks(ctx, p);
  return p;
}
