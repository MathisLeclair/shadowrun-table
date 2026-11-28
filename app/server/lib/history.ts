// actor.history ledger helper: every money / karma line goes through addHistory so it gets a stable id
// (run stamps link to these ids) and the ledger stays capped.
import type { HistoryEntry } from '../../shared/types.ts';
import { uid } from '../../shared/util.ts';

/** Max lines kept per actor (the oldest are dropped). */
export const MAX_HISTORY = 500;

export interface AddHistoryOptions {
  /** Payment account (SIN id or 'cash'); reserved for the bank statements (#70). */
  account?: string;
}

/** Push a ledger line on `actor.history` with a fresh `id` (and `ts` = now when absent), apply the cap, return the stored entry. */
export function addHistory(
  actor: { history?: HistoryEntry[] },
  entry: Omit<HistoryEntry, 'id' | 'ts'> & { ts?: number },
  now: number = Date.now(),
  _opts: AddHistoryOptions = {},
): HistoryEntry {
  if (!Array.isArray(actor.history)) actor.history = [];
  const h = { ...entry, ts: entry.ts ?? now, id: uid('h') } as HistoryEntry;
  actor.history.push(h);
  if (actor.history.length > MAX_HISTORY) actor.history.splice(0, actor.history.length - MAX_HISTORY);
  return h;
}
