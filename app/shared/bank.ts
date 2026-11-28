// Bank accounts of a runner (flavor). Every nuyen movement goes through an identity: one of the actor's SINs (fake or
// real) or untraceable certified credsticks (SR5 p. 39). `actor.nuyen` stays the only balance; a « statement » is a
// view of `actor.history` filtered by `account`. A burned SIN (SR5 p. 364) can no longer pay.
// Pure: shared by the server (payments) and the sheet (statements, pickers).

import type { HistoryEntry, Sin } from './types.ts';

/** Certified credsticks: the account that leaves no trail. */
export const CASH = 'cash';

/** The actor fields this module reads. */
export interface BankActor {
  id?: string;
  sins?: Partial<Sin>[] | null;
  bankPrimary?: string | null;
  history?: HistoryEntry[] | null;
  nuyen?: number;
}

/** Account kind of a history line, for statements. */
export type LineAccount = string | 'opening' | 'unassigned';

const tk = (s: string): string => s; // UI keys for the i18n checker; the client renders them with t()

/** Made-up placeholder bank names (in-world proper names, never translated). */
export const BANK_NAMES = [
  'Puget Sound Mutual',
  'Emerald Trust Credit Union',
  'Cascade Orbital Clearing',
  'Salish Federated Savings',
  'Redmond Barrens Thrift & Loan',
  'Tacoma Harborline Bank',
  'Elliott Bay Fiduciary',
  'Rainier Commonwealth Credit',
];
/** Bank of a real (legal) SIN. */
export const REAL_SIN_BANK = 'Seattle Municipal Credit';

/** Labels for the pseudo-accounts. */
export const ACCOUNT_LABELS = {
  cash: tk('Credsticks'),
  opening: tk('Opening balance'),
  unassigned: tk('account::Unassigned'),
};

function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  return h >>> 0;
}

const sinsOf = (actor: BankActor | null | undefined): Partial<Sin>[] =>
  (Array.isArray(actor?.sins) ? actor!.sins! : []).filter((s) => s && typeof s === 'object' && s.id);

/** The actor's SIN with that id (or null). */
export function findSin(actor: BankActor | null | undefined, id: unknown): Partial<Sin> | null {
  if (!id || id === CASH) return null;
  return sinsOf(actor).find((s) => s.id === id) || null;
}

/** Accounts of an actor: each SIN (burned ones included, flagged) then the credsticks. */
export function accountsOf(actor: BankActor | null | undefined): { id: string; sin: Partial<Sin> | null; burned: boolean }[] {
  return [...sinsOf(actor).map((s) => ({ id: String(s.id), sin: s, burned: !!s.burned })), { id: CASH, sin: null, burned: false }];
}

/** Can this account pay (or receive)? `'cash'` always; a SIN of this actor that is not burned. */
export function canPayWith(actor: BankActor | null | undefined, account: unknown): boolean {
  if (account === CASH) return true;
  const sin = findSin(actor, account);
  return !!sin && !sin.burned;
}

/** Default account: `bankPrimary` if valid and not burned, else the real SIN, else the first non-burned SIN, else cash. */
export function defaultAccount(actor: BankActor | null | undefined): string {
  const p = actor?.bankPrimary;
  if (p && canPayWith(actor, p)) return p;
  const live = sinsOf(actor).filter((s) => !s.burned);
  const real = live.find((s) => s.real);
  if (real) return String(real.id);
  if (live.length) return String(live[0].id);
  return CASH;
}

/** Bank name of a SIN: the GM override, else « Seattle Municipal Credit » (real SIN), else a stable pick by id. */
export function bankName(sin: Partial<Sin> | null | undefined): string {
  const o = String(sin?.bank || '').trim();
  if (o) return o.slice(0, 60);
  if (sin?.real) return REAL_SIN_BANK;
  return BANK_NAMES[hash(String(sin?.id || sin?.name || 'sin')) % BANK_NAMES.length];
}

/** Masked account number « •••• 4821 », stable per SIN id. */
export function accountNumber(sin: Partial<Sin> | null | undefined): string {
  const h = hash(`acct:${String(sin?.id || sin?.name || 'sin')}`);
  return `•••• ${String(h % 10000).padStart(4, '0')}`;
}

/** Monogram of a bank name (« Puget Sound Mutual » → « PSM »). */
export function bankMonogram(name: string): string {
  return String(name || '').split(/[\s&]+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 3).map((w) => w[0].toUpperCase()).join('') || '¥';
}

/** Creation lines (chargen) and Foundry imports are opening balances, like Chummer imports. */
const OPENING_KEYS = new Set(['Foundry sync ({world}): {karma} karma, {nuyen}', 'Values imported from Foundry ({world}): {karma} karma, {nuyen}', 'Character created', 'Creation (priorities: {letters})', 'Creation (priorities: {letters}) — {source}', 'Starting nuyen ({lifestyle}): {dice}D6 [{rolls}] × {mult}']);

/** Which statement a history line belongs to: an account id, `'opening'` or `'unassigned'`. */
export function lineAccount(h: HistoryEntry): LineAccount {
  if (h.account) return h.account;
  if (h.chummer || OPENING_KEYS.has(h.i18n?.key || h.text)) return 'opening';
  return 'unassigned';
}

/** Statement lines of an account (nuyen lines only), oldest first, optionally since `from` (ts). */
export function statementLines(actor: BankActor | null | undefined, account: LineAccount, from = 0): HistoryEntry[] {
  return (Array.isArray(actor?.history) ? actor!.history! : [])
    .filter((h) => h && Number(h.nuyen) && lineAccount(h) === account && Number(h.ts) >= from)
    .sort((a, b) => Number(a.ts) - Number(b.ts));
}

/** Net movement of lines (credits − debits). */
export function netMovement(lines: HistoryEntry[]): number {
  return lines.reduce((s, h) => s + (Number(h.nuyen) || 0), 0);
}
