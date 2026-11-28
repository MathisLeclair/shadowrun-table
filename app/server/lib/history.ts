// Actor money / karma ledger (`actor.history`). Every line gets a stable id (run stamps link to these ids, #69); nuyen
// lines record the account they went through (`shared/bank.ts`): the one given, else the actor's default account at the time of the payment.

import type { HistoryEntry } from '../../shared/types.ts';
import { uid } from '../../shared/util.ts';
import { defaultAccount, canPayWith, findSin, type BankActor } from '../../shared/bank.ts';

/** Max lines kept per actor (oldest dropped). */
export const MAX_HISTORY = 500;

export interface AddHistoryOptions {
  /** Account of a nuyen line (a SIN id or 'cash'); default: `defaultAccount(actor)`; null: none (opening lines). */
  account?: string | null;
}

/** Append a history line to an actor (id, account, cap). Returns the stored entry. */
export function addHistory(actor: BankActor & { history?: HistoryEntry[] | null }, entry: Omit<HistoryEntry, 'ts'> & { ts?: number }, now: number = Date.now(), opts: AddHistoryOptions = {}): HistoryEntry {
  if (!Array.isArray(actor.history)) actor.history = [];
  const h = { ...entry, ts: entry.ts ?? now } as HistoryEntry;
  if (!h.id) h.id = uid('h');
  if (Number(h.nuyen) && !h.chummer && !h.account && opts.account !== null) h.account = opts.account || defaultAccount(actor);
  actor.history.push(h);
  if (actor.history.length > MAX_HISTORY) actor.history.splice(0, actor.history.length - MAX_HISTORY);
  return h;
}

/**
 * Validate a payment account sent by a client: absent → the actor's default account; a burned SIN → « This SIN is
 * burned »; anything else that is not one of the actor's accounts → « Unknown account ».
 */
export function resolveAccount(actor: BankActor, account: unknown, fail: (msg: string) => never): string {
  if (account === undefined || account === null || account === '') return defaultAccount(actor);
  if (typeof account !== 'string') fail('Unknown account');
  if (canPayWith(actor, account)) return account as string;
  if (findSin(actor, account)?.burned) fail('This SIN is burned');
  return fail('Unknown account');
}
