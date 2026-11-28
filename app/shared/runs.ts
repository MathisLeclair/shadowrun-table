// Run stamps (« passport » of completed runs, actor.runs): pure helpers shared by server and client.
import type { HistoryEntry, RunOutcome, RunStamp } from './types.ts';

export const RUN_OUTCOMES: readonly RunOutcome[] = ['clean', 'messy', 'hot'];
export const MAX_RUN_MOMENTS = 10;
export const RUN_LIMITS = { title: 120, dateLabel: 40, moment: 200 } as const;

export interface RunPayout {
  nuyen: number;
  karma: number;
  /** Linked history entries found in the ledger. */
  found: number;
  /** Some linked entries are gone (trimmed by the 500-line cap). */
  missing: boolean;
  /** The viewer receives this runner's ledger (false = amounts unknown, e.g. a hidden teammate ledger). */
  known: boolean;
}

/** Payout of a stamp = Σ nuyen / karma of its linked history entries (never stored on the stamp). */
export function runPayout(stamp: Pick<RunStamp, 'historyIds'>, history: HistoryEntry[] | undefined | null): RunPayout {
  const ids = Array.isArray(stamp.historyIds) ? stamp.historyIds : [];
  if (!Array.isArray(history)) return { nuyen: 0, karma: 0, found: 0, missing: false, known: false };
  const byId = new Map(history.filter((h) => h && h.id).map((h) => [h.id as string, h]));
  let nuyen = 0, karma = 0, found = 0;
  for (const id of ids) {
    const h = byId.get(id);
    if (!h) continue;
    found++;
    nuyen += Number(h.nuyen) || 0;
    karma += Number(h.karma) || 0;
  }
  return { nuyen, karma, found, missing: found < ids.length, known: true };
}

/** Stable hash of a string (FNV-1a, 32 bits). */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Stamp rotation in degrees, −5…5, stable for a runId. */
export function stampTilt(runId: string): number {
  return (hash(String(runId || '')) % 101) / 10 - 5;
}

/** Initials of a name, at most 2 letters ("Jack Black" → "JB"). */
export function initials(name: string): string {
  const words = String(name || '').trim().split(/[\s\-_.]+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
}
