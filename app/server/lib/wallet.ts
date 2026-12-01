// Money through an account (shared/bank.ts): the check before a payment and the credstick side of it
// (shared/credsticks.ts). Callers keep changing `actor.nuyen` (the total) and writing the history line themselves;
// with the `'cash'` account they call settleCash() so the sticks follow: a debit is taken off them, a credit is loaded
// onto them (new certified sticks are handed over when they are full).

import { CASH } from '../../shared/bank.ts';
import {
  CREDSTICK_CATEGORY, CREDSTICK_REF, fundsOf, hasLiveSin, planCashDebit, planCredit, sticksOf, stickCredit, tierFor, type StickActor,
} from '../../shared/credsticks.ts';
import { nuyen as fmtNuyen } from '../../shared/util.ts';
import type { Gear } from '../../shared/types.ts';

type Fail = (msg: string, params?: Record<string, unknown>) => never;

/** Refuse a payment the account cannot cover (the sticks for `'cash'` — plus loose cash without a SIN —, the bank funds for a SIN). */
export function checkPayment(actor: StickActor, amount: number, account: string, fail: Fail): void {
  const need = Math.round(Number(amount) || 0);
  if (need <= 0) return;
  const have = fundsOf(actor, account);
  if (have >= need) return;
  if (account === CASH && hasLiveSin(actor)) fail('Not enough on your credsticks: {cost} needed, {have} loaded', { cost: fmtNuyen(need), have: fmtNuyen(have) });
  fail('Insufficient funds: {cost} needed, {have} available', { cost: fmtNuyen(need), have: fmtNuyen(have) });
}

/** A new certified credstick holding `credit` (the smallest model that holds it), carried. */
export function newCredstick(makeId: (prefix?: string) => string, credit: number): Gear {
  const tier = tierFor(credit);
  return {
    id: makeId('itm'), name: tier.name, nameEn: tier.name, nameFr: tier.nameFr, catalogId: tier.catalogId,
    category: CREDSTICK_CATEGORY.name, categoryEn: CREDSTICK_CATEGORY.name, categoryFr: CREDSTICK_CATEGORY.nameFr,
    qty: 1, credit: Math.round(credit), location: 'on', ...CREDSTICK_REF,
  } as Gear;
}

/**
 * The credstick side of a nuyen change `delta` already applied to `actor.nuyen`. Only for the `'cash'` account: a
 * debit is taken off the sticks (after loose cash, see planCashDebit; what they lack is ignored — check first), a
 * credit is loaded onto them, new sticks being added for what does not fit. Returns the sticks handed over.
 */
export function settleCash(actor: StickActor & { gear?: Gear[] | null }, delta: number, account: string | null | undefined, makeId: (prefix?: string) => string): Gear[] {
  const d = Math.round(Number(delta) || 0);
  if (account !== CASH || !d) return [];
  const byId = new Map(sticksOf(actor).map((g) => [String(g.id), g]));
  if (d < 0) {
    // The total was lowered already: loose cash is what the sticks don't hold, so plan on the total before the debit.
    const plan = planCashDebit({ ...actor, nuyen: (Number(actor.nuyen) || 0) - d }, -d);
    const moves = plan ? plan.sticks : [...byId.values()].map((g) => ({ id: String(g.id), amount: stickCredit(g) }));
    for (const m of moves) {
      const g = byId.get(m.id);
      if (g) g.credit = Math.max(0, stickCredit(g) - m.amount);
    }
    return [];
  }
  const { fills, mint } = planCredit(actor, d);
  for (const m of fills) {
    const g = byId.get(m.id);
    if (g) g.credit = stickCredit(g) + m.amount;
  }
  if (!mint.length) return [];
  if (!Array.isArray(actor.gear)) actor.gear = [];
  const made = mint.map((c) => newCredstick(makeId, c));
  actor.gear.push(...made);
  return made;
}
