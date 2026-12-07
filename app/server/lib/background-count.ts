// Background counts the GM tracks (state.magic.backgroundCounts, Street Grimoire p. 31-32). Written by 47-magic (GM actions, the
// hourly fade on the campaign clock) and by 36-demolitions (an explosion of 35P or more, Run & Gun p. 177-178).
import { MAX_BACKGROUND_COUNT, fadeBackgroundCount } from '../../shared/clock.ts';
import { clockOf, dayOf } from './clock.ts';
import type { ActionContext, BackgroundCount, MapId, TableState } from '../../shared/types.ts';

/** Most background counts kept on one table. */
export const MAX_BACKGROUND_COUNTS = 60;

export function backgroundCountsOf(state: TableState): Record<string, BackgroundCount> {
  state.magic ||= {} as TableState['magic'];
  const m = state.magic;
  if (!m.backgroundCounts || typeof m.backgroundCounts !== 'object' || Array.isArray(m.backgroundCounts)) m.backgroundCounts = {};
  return m.backgroundCounts;
}

export interface BackgroundCountSpec {
  rating: number;
  label: string;
  permanent?: boolean;
  mapId?: MapId | null;
  x?: number;
  y?: number;
  radius?: number;
}

/** Add a background count (rating 1-12; 4 or more is always permanent, R&G p. 177). Returns it, or null when the table is full. */
export function addBackgroundCount(ctx: ActionContext, spec: BackgroundCountSpec): BackgroundCount | null {
  const all = backgroundCountsOf(ctx.state);
  if (Object.keys(all).length >= MAX_BACKGROUND_COUNTS) return null;
  const rating = Math.max(1, Math.min(MAX_BACKGROUND_COUNT, Math.round(Number(spec.rating) || 1)));
  const b: BackgroundCount = {
    id: ctx.uid('bgc'),
    rating,
    start: rating,
    label: String(spec.label || '').slice(0, 80),
    day: dayOf(ctx.state),
    time: clockOf(ctx.state).time,
    ts: ctx.now,
  };
  if (spec.permanent || rating >= 4) b.permanent = true;
  if (spec.mapId) {
    b.mapId = spec.mapId;
    if (Number.isFinite(spec.x)) b.x = Math.round(spec.x as number);
    if (Number.isFinite(spec.y)) b.y = Math.round(spec.y as number);
  }
  if (spec.radius && spec.radius > 0) b.radius = Math.round(spec.radius);
  all[b.id] = b;
  return b;
}

/**
 * `seconds` of campaign clock pass: every temporary background count loses 1 point per hour (R&G p. 177). Returns the ones that
 * faded away (removed).
 */
export function fadeBackgroundCounts(state: TableState, seconds: number): BackgroundCount[] {
  const all = backgroundCountsOf(state);
  const gone: BackgroundCount[] = [];
  for (const [id, b] of Object.entries(all)) {
    if (!b || typeof b !== 'object') {
      delete all[id];
      continue;
    }
    if (b.permanent) continue;
    const r = fadeBackgroundCount(Number(b.rating) || 0, Number(b.carry) || 0, seconds);
    if (r.rating <= 0) {
      delete all[id];
      gone.push(b);
      continue;
    }
    b.rating = r.rating;
    if (r.carry) b.carry = r.carry;
    else delete b.carry;
  }
  return gone;
}
