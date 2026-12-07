// Campaign clock (#203): pure helpers shared by the server (51-clock, time hooks) and the browser (header clock, GM controls).
// The day is `state.training.daysElapsed` (the downtime calendar, kept so saved tables work); `state.clock.time` is the time of
// day in seconds. An optional in-world date (`epoch`, the date of day 0) turns « Day N » into a calendar date.
import type { ClockState } from './types.ts';

export const DAY_SEC = 86400;
export const HOUR_SEC = 3600;
/** One Combat Turn lasts 3 seconds (SR5 p. 49). */
export const COMBAT_TURN_SEC = 3;
/** Default sunrise and sunset (GM-editable): 06:00 and 18:00. */
export const DEFAULT_SUNRISE = 6 * HOUR_SEC;
export const DEFAULT_SUNSET = 18 * HOUR_SEC;
/** Longest single clock advance: a day (longer jumps are downtime, training/advanceDays). */
export const MAX_ADVANCE_SEC = DAY_SEC;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Seconds since midnight, kept within one day. */
export const timeOfDay = (sec: unknown): number => {
  const n = Math.floor(Number(sec) || 0);
  return ((n % DAY_SEC) + DAY_SEC) % DAY_SEC;
};

/** A valid ISO date `YYYY-MM-DD` (year 1-9999), else ''. */
export function cleanIsoDate(v: unknown): string {
  const m = ISO_DATE.exec(String(v ?? '').trim());
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return m[0];
}

/** ISO date `days` after `iso` ('' when `iso` is not a date). */
export function addDays(iso: string, days: number): string {
  const m = ISO_DATE.exec(iso || '');
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Math.round(days)));
  const y = dt.getUTCFullYear();
  if (y < 1 || y > 9999) return '';
  return `${String(y).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/** Whole days from `a` to `b` (both ISO dates). */
export function daysBetween(a: string, b: string): number {
  const pa = ISO_DATE.exec(a || '');
  const pb = ISO_DATE.exec(b || '');
  if (!pa || !pb) return 0;
  const ta = Date.UTC(Number(pa[1]), Number(pa[2]) - 1, Number(pa[3]));
  const tb = Date.UTC(Number(pb[1]), Number(pb[2]) - 1, Number(pb[3]));
  return Math.round((tb - ta) / (DAY_SEC * 1000));
}

/** The clock slice with every field filled (missing or broken values → defaults). */
export function normalizeClock(raw: Partial<ClockState> | null | undefined): ClockState {
  const c = raw && typeof raw === 'object' ? raw : {};
  const out: ClockState = {
    time: timeOfDay(c.time ?? 8 * HOUR_SEC),
    sunrise: timeOfDay(c.sunrise ?? DEFAULT_SUNRISE),
    sunset: timeOfDay(c.sunset ?? DEFAULT_SUNSET),
  };
  const epoch = cleanIsoDate(c.epoch);
  if (epoch) out.epoch = epoch;
  return out;
}

/** In-world date of `day` (ISO), '' when the GM set no date. */
export const worldDate = (clock: Pick<ClockState, 'epoch'> | null | undefined, day: number): string => (clock?.epoch ? addDays(clock.epoch, day) : '');

/** `HH:MM` of a time of day in seconds. */
export function fmtClockTime(sec: number): string {
  const t = timeOfDay(sec);
  return `${String(Math.floor(t / HOUR_SEC)).padStart(2, '0')}:${String(Math.floor((t % HOUR_SEC) / 60)).padStart(2, '0')}`;
}

/** `HH:MM` → seconds since midnight, or null. */
export function parseClockTime(s: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h < 24 && mi < 60 ? h * HOUR_SEC + mi * 60 : null;
}

/** A short duration (under a few days): « 1 h 30 min », « 10 min », « 45 s ». Units read the same in English and French. */
export function fmtSpan(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / HOUR_SEC);
  const m = Math.floor((s % HOUR_SEC) / 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** How many times the time of day `at` is reached in (from, to] (absolute seconds since day 0, midnight). */
export function crossings(from: number, to: number, at: number): number {
  if (!(to > from)) return 0;
  const a = timeOfDay(at);
  return Math.floor((to - a) / DAY_SEC) - Math.floor((from - a) / DAY_SEC);
}

/** Seconds from the time of day `now` to the next `at` (a full day when it is `at` now). */
export function secondsUntil(now: number, at: number): number {
  const d = timeOfDay(timeOfDay(at) - timeOfDay(now));
  return d || DAY_SEC;
}

/** Daylight: between sunrise and sunset (handles a sunset after midnight). */
export function isDaytime(clock: Pick<ClockState, 'time' | 'sunrise' | 'sunset'>): boolean {
  const t = timeOfDay(clock.time);
  const r = timeOfDay(clock.sunrise);
  const s = timeOfDay(clock.sunset);
  return r <= s ? t >= r && t < s : t >= r || t < s;
}

/** The next of sunrise / sunset from now: which, and in how many seconds. */
export function nextSunEvent(clock: Pick<ClockState, 'time' | 'sunrise' | 'sunset'>): { event: 'sunrise' | 'sunset'; in: number } {
  const r = secondsUntil(clock.time, clock.sunrise);
  const s = secondsUntil(clock.time, clock.sunset);
  return r <= s ? { event: 'sunrise', in: r } : { event: 'sunset', in: s };
}

/**
 * What a clock advance does (pure): new day and time, how many midnights, sunrises and sunsets it passes. `seconds` is
 * clamped to 0 … MAX_ADVANCE_SEC by the caller.
 */
export function advanceClock(day: number, clock: Pick<ClockState, 'time' | 'sunrise' | 'sunset'>, seconds: number): { day: number; time: number; days: number; sunrises: number; sunsets: number } {
  const from = Math.max(0, Math.floor(day)) * DAY_SEC + timeOfDay(clock.time);
  const to = from + Math.max(0, Math.round(seconds));
  const newDay = Math.floor(to / DAY_SEC);
  return {
    day: newDay,
    time: to - newDay * DAY_SEC,
    days: newDay - Math.floor(from / DAY_SEC),
    sunrises: crossings(from, to, clock.sunrise),
    sunsets: crossings(from, to, clock.sunset),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Background count (Street Grimoire p. 31-32; explosions: Run & Gun p. 177-178)
// ---------------------------------------------------------------------------------------------------------------------

/** Highest background count rating the app keeps (Street Grimoire p. 31). */
export const MAX_BACKGROUND_COUNT = 12;

/**
 * Hourly fade of a temporary background count (R&G p. 177: « will decrease by 1 point per hour »): with `carry` seconds already
 * counted toward the next point, `seconds` more pass. Returns the new rating and carry. Permanent ones never fade.
 */
export function fadeBackgroundCount(rating: number, carry: number, seconds: number): { rating: number; carry: number } {
  const total = Math.max(0, carry) + Math.max(0, seconds);
  const lost = Math.floor(total / HOUR_SEC);
  const left = Math.max(0, rating - lost);
  return { rating: left, carry: left ? total - lost * HOUR_SEC : 0 };
}
