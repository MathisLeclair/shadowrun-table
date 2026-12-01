// Certified credsticks (SR5 p. 442): physical sticks that hold nuyen, untraceable. A stick's balance is `gear[].credit`;
// it is part of `actor.nuyen` (the runner's total), so « bank funds » = nuyen − what the sticks hold. Paying with the
// `'cash'` account (shared/bank.ts CASH) draws from the sticks; money received on it is loaded onto them. Handing a
// stick to someone moves its balance with it (42-trade).
// Pure: shared by the server (payments, trade) and the sheet (balances, load dialog).

import { CASH, accountsOf, type BankActor } from './bank.ts';

/** A certified credstick model of the catalog (data/catalog/gear.json, category ID/Credsticks). */
export interface CredstickTier {
  catalogId: string;
  name: string;
  nameFr: string;
  /** Maximum balance (catalog `stats.capacity`). */
  capacity: number;
  cost: number;
}

/** The five certified credsticks, smallest first (SR5 p. 442). */
export const CREDSTICK_TIERS: readonly CredstickTier[] = [
  { catalogId: 'c56554d1-4102-446f-8d3e-acd0c7404c3a', name: 'Certified Credstick, Standard', nameFr: 'Créditube certifié (Standard)', capacity: 5000, cost: 5 },
  { catalogId: '4f5b4fbc-78c4-4aa4-a5c2-7739f12e9b39', name: 'Certified Credstick, Silver', nameFr: 'Créditube certifié (Argent)', capacity: 20000, cost: 20 },
  { catalogId: '697ef5f4-8cde-434d-aca6-1bddd4d526d3', name: 'Certified Credstick, Gold', nameFr: 'Créditube certifié (Or)', capacity: 100000, cost: 100 },
  { catalogId: 'a19055f0-02ab-4bc2-ab43-0ef82e1b9100', name: 'Certified Credstick, Platinum', nameFr: 'Créditube certifié (Platine)', capacity: 500000, cost: 500 },
  { catalogId: 'fd2c8afe-7c0f-4b98-ae93-a6108531b236', name: 'Certified Credstick, Ebony', nameFr: 'Créditube certifié (Ébène)', capacity: 1000000, cost: 1000 },
];
export const CREDSTICK_CATEGORY = { name: 'ID/Credsticks', nameFr: 'Identité et créditubes' };
export const CREDSTICK_REF = { source: 'SR5', page: 442 };

/** The fields of a gear item this module reads. */
export interface StickItem {
  id?: string;
  name?: string;
  nameEn?: string;
  nameFr?: string;
  catalogId?: string;
  qty?: number;
  credit?: number;
}
/** The actor fields this module reads. */
export interface StickActor extends BankActor {
  nuyen?: number;
  gear?: StickItem[] | null;
}

const NAME_RE = /certified credstick|créditube certifié|^credstick\b|^créditube\b/i;
const TIER_WORDS: [RegExp, number][] = [[/ebony|ébène/i, 4], [/platin/i, 3], [/gold|\bor\b/i, 2], [/silver|argent/i, 1]];

const names = (it: StickItem): string => [it.nameEn, it.name, it.nameFr].filter(Boolean).join(' | ');

/** Is this gear item a certified credstick (catalog id, else its name; never a credstick reader)? */
export function isCredstick(it: StickItem | null | undefined): boolean {
  if (!it) return false;
  if (CREDSTICK_TIERS.some((t) => t.catalogId === it.catalogId)) return true;
  const n = names(it);
  return NAME_RE.test(n) && !/reader|lecteur/i.test(n);
}

/** The model of a credstick: by catalog id, else by the metal in its name, else Standard. */
export function credstickTier(it: StickItem | null | undefined): CredstickTier {
  const byId = CREDSTICK_TIERS.find((t) => t.catalogId === it?.catalogId);
  if (byId) return byId;
  const n = it ? names(it) : '';
  for (const [re, i] of TIER_WORDS) if (re.test(n)) return CREDSTICK_TIERS[i];
  return CREDSTICK_TIERS[0];
}

/** Maximum balance of a credstick. */
export const credstickCapacity = (it: StickItem | null | undefined): number => credstickTier(it).capacity;

/** Balance of a credstick (0 when absent or invalid). */
export function stickCredit(it: StickItem | null | undefined): number {
  const n = Math.round(Number(it?.credit) || 0);
  return n > 0 ? n : 0;
}

/** The actor's credsticks (gear items), in gear order. */
export function sticksOf(actor: StickActor | null | undefined): StickItem[] {
  return (Array.isArray(actor?.gear) ? actor!.gear! : []).filter((g) => g && isCredstick(g));
}

/** Nuyen held on the actor's credsticks. */
export const cashOnSticks = (actor: StickActor | null | undefined): number => sticksOf(actor).reduce((s, g) => s + stickCredit(g), 0);

/** Nuyen in the bank (SIN accounts): the total minus what the sticks hold (never below 0). */
export const bankFunds = (actor: StickActor | null | undefined): number => Math.max(0, Math.round(Number(actor?.nuyen) || 0) - cashOnSticks(actor));

/** Does the actor have a SIN that can pay (not burned)? */
export const hasLiveSin = (actor: StickActor | null | undefined): boolean => accountsOf(actor).some((a) => a.sin && !a.burned);

/**
 * Loose cash: without a live SIN there is no bank, so the money that is not on a stick (older sheets, imports, NPCs)
 * is paid out as cash too, before the sticks. 0 when the actor has a live SIN.
 */
export const looseCash = (actor: StickActor | null | undefined): number => (hasLiveSin(actor) ? 0 : bankFunds(actor));

/** What an account can spend: the sticks (+ loose cash) for `'cash'`, the bank funds for a SIN. */
export const fundsOf = (actor: StickActor | null | undefined, account: string): number =>
  (account === CASH ? cashOnSticks(actor) + looseCash(actor) : bankFunds(actor));

/** One stick's share of a debit or a credit. */
export interface StickMove { id: string; amount: number }

/**
 * Which sticks pay `amount`: the smallest balance that covers it alone, else the sticks drained smallest first.
 * null when they don't hold enough.
 */
export function planDebit(actor: StickActor | null | undefined, amount: number): StickMove[] | null {
  const need = Math.round(amount);
  if (need <= 0) return [];
  const sticks = sticksOf(actor).filter((g) => g.id && stickCredit(g) > 0).sort((a, b) => stickCredit(a) - stickCredit(b));
  const one = sticks.find((g) => stickCredit(g) >= need);
  if (one) return [{ id: String(one.id), amount: need }];
  const out: StickMove[] = [];
  let left = need;
  for (const g of sticks) {
    if (left <= 0) break;
    const take = Math.min(left, stickCredit(g));
    out.push({ id: String(g.id), amount: take });
    left -= take;
  }
  return left > 0 ? null : out;
}

/** A cash payment: loose cash first (no live SIN), then the sticks (`planDebit`). null when there isn't enough. */
export function planCashDebit(actor: StickActor | null | undefined, amount: number): { loose: number; sticks: StickMove[] } | null {
  const need = Math.max(0, Math.round(amount));
  const loose = Math.min(need, looseCash(actor));
  const sticks = planDebit(actor, need - loose);
  return sticks ? { loose, sticks } : null;
}

/**
 * Where `amount` received in credsticks goes: onto the sticks that already hold money (fullest first), then empty
 * ones, each up to its capacity (`fills`); what does not fit is handed over on new sticks, the smallest model that
 * holds each part (`mint`: one balance per new stick).
 */
export function planCredit(actor: StickActor | null | undefined, amount: number): { fills: StickMove[]; mint: number[] } {
  let left = Math.round(amount);
  const fills: StickMove[] = [];
  if (left <= 0) return { fills, mint: [] };
  const sticks = sticksOf(actor).filter((g) => g.id && (Number(g.qty ?? 1) || 0) <= 1).sort((a, b) => stickCredit(b) - stickCredit(a));
  for (const g of sticks) {
    if (left <= 0) break;
    const room = credstickCapacity(g) - stickCredit(g);
    if (room <= 0) continue;
    const add = Math.min(room, left);
    fills.push({ id: String(g.id), amount: add });
    left -= add;
  }
  const mint: number[] = [];
  const biggest = CREDSTICK_TIERS[CREDSTICK_TIERS.length - 1].capacity;
  while (left > 0) {
    const part = Math.min(left, biggest);
    mint.push(part);
    left -= part;
  }
  return { fills, mint };
}

/** The smallest model that holds `amount`. */
export const tierFor = (amount: number): CredstickTier => CREDSTICK_TIERS.find((t) => t.capacity >= amount) || CREDSTICK_TIERS[CREDSTICK_TIERS.length - 1];

/**
 * Bring the sticks back within the total: when they hold more than `actor.nuyen` (a GM correction, an import that
 * lowered the nuyen), the excess is taken off, smallest balances first. Returns the amount removed.
 */
export function clampSticks(actor: StickActor | null | undefined): number {
  const total = Math.max(0, Math.round(Number(actor?.nuyen) || 0));
  let over = cashOnSticks(actor) - total;
  if (over <= 0) return 0;
  const removed = over;
  for (const g of sticksOf(actor).sort((a, b) => stickCredit(a) - stickCredit(b))) {
    if (over <= 0) break;
    const take = Math.min(over, stickCredit(g));
    if (!take) continue;
    g.credit = stickCredit(g) - take;
    over -= take;
  }
  return removed;
}
