// Bank accounts (flavor, shared/bank.ts): the « Pay with » picker used by every payment, the in-world bank statement of
// a SIN (a view of actor.history filtered by account) and the certified credstick receipt. A burned SIN (SR5 p. 364)
// gets a « SIN BURNED » stamp and can no longer pay.
import { useState, type ReactNode } from 'react';
import { Button, Modal, Select } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t, tIfKnown, fmtNuyen, fmtDate } from '../../lib/i18n.ts';
import { sinIdentity } from '/shared/sins.ts';
import {
  CASH, ACCOUNT_LABELS, accountsOf, canPayWith, defaultAccount, bankName, accountNumber, bankMonogram, findSin, statementLines,
  netMovement, lineAccount, type BankActor,
} from '/shared/bank.ts';
import type { HistoryEntry, Sin } from '../../../shared/types.ts';
import './bank.css';

/** Short label of an account: the SIN identity or « Credsticks ». */
export function accountLabel(actor: BankActor, account: string | null | undefined): string {
  if (!account) return '—';
  if (account === CASH) return t(ACCOUNT_LABELS.cash);
  const sin = findSin(actor, account);
  return sin ? sinIdentity(sin) : '—';
}

/** Account column of the History tab: the account, « Opening balance » or « Unassigned » (nuyen lines only). */
export function lineAccountLabel(actor: BankActor, h: HistoryEntry): string {
  if (!h.nuyen) return '';
  const acc = lineAccount(h);
  if (acc === 'opening') return t(ACCOUNT_LABELS.opening);
  if (acc === 'unassigned') return t(ACCOUNT_LABELS.unassigned);
  return accountLabel(actor, acc);
}

/** The picker's state: the actor's default account, reset when the chosen one can no longer pay. */
export function useAccount(actor: BankActor | null | undefined): [string, (v: string) => void] {
  const [acc, setAcc] = useState<string>(() => defaultAccount(actor));
  const value = canPayWith(actor, acc) ? acc : defaultAccount(actor);
  return [value, setAcc];
}

/** « Pay with » select: the SINs (burned ones greyed out) and the credsticks. Hidden when there is only one account. */
export function AccountSelect({ actor, value, onChange, label = true }: { actor: BankActor | null | undefined; value: string; onChange: (v: string) => void; label?: boolean }) {
  const accounts = accountsOf(actor);
  if (accounts.length < 2) return null;
  const options = accounts.map((a) => ({
    value: a.id,
    label: a.burned ? t('{name} (burned)', { name: accountLabel(actor!, a.id) }) : accountLabel(actor!, a.id),
    disabled: a.burned,
  }));
  const select = <Select className="bank-select" value={value} onChange={onChange} options={options} aria-label={t('Pay with')} />;
  if (!label) return select;
  return <label className="bank-pay row gap-s small">
    <span className="muted">{t('Pay with')}</span>
    {select}
  </label>;
}

/** Red rubber stamp over a burned SIN's card and statement. */
export function BurnedStamp({ sin, big }: { sin: Partial<Sin>; big?: boolean }) {
  if (!sin.burned) return null;
  return <div className={'bank-stamp' + (big ? ' big' : '')} aria-label={t('SIN BURNED')}>
    <span className="bank-stamp-main">{t('SIN BURNED')}</span>
    <span className="bank-stamp-sub">{sin.burnedAt ? t('Account frozen · {date}', { date: fmtDate(sin.burnedAt, { dateStyle: 'medium' }) }) : t('Account frozen')}</span>
  </div>;
}

/** « Default account » marker / button of a SIN card (or the credstick card). */
export function PrimaryMarker({ actor, account, canEdit }: { actor: BankActor & { id: string }; account: string; canEdit: boolean }) {
  const isDefault = defaultAccount(actor) === account;
  if (isDefault) return <span className="bank-primary badge badge-cyan" title={t('Payments use this account unless you pick another one')}>{t('Default account')}</span>;
  if (!canEdit || !canPayWith(actor, account)) return null;
  const set = () => send('actor/setPrimaryAccount', { actorId: actor.id, account }).catch((err: Error) => toast(err.message, 'error'));
  return <Button small variant="ghost" onClick={set}>{t('Make default')}</Button>;
}

const DAY = 24 * 3600 * 1000;
type Period = 'all' | '30' | '90';

const entryText = (e: HistoryEntry): string => (e.i18n?.key ? t(e.i18n.key, e.i18n.params) : tIfKnown(e.text));
const money = (n: number): string => fmtNuyen(Math.abs(n));

/** The statement of one account: a bank letter for a SIN, a thin receipt for the credsticks. */
export function StatementModal({ actor, account, onClose }: { actor: BankActor & { name?: string }; account: string; onClose: () => void }) {
  const [period, setPeriod] = useState<Period>('all');
  // The period runs back from the newest entry (in-game dates may not follow the real clock).
  const all = statementLines(actor, account);
  const last = all.length ? Number(all[all.length - 1].ts) : 0;
  const from = period === 'all' ? 0 : last - Number(period) * DAY;
  const lines = statementLines(actor, account, from);
  const net = netMovement(lines);
  const cash = account === CASH;
  const sin = cash ? null : findSin(actor, account);
  const bank = cash ? t('Certified credstick') : bankName(sin);
  const periods: { value: Period; label: string }[] = [
    { value: 'all', label: t('All') },
    { value: '30', label: t('Last 30 days') },
    { value: '90', label: t('Last 90 days') },
  ];
  const table = <table className="bank-table">
    <thead><tr><th>{t('Date')}</th><th>{t('Description')}</th><th className="bank-num">{t('Debit')}</th><th className="bank-num">{t('Credit')}</th></tr></thead>
    <tbody>
      {lines.length
        ? lines.map((e, i) => <tr key={e.id || i}>
          <td className="bank-date">{fmtDate(e.ts, { dateStyle: 'short' })}</td>
          <td>{entryText(e)}</td>
          <td className="bank-num">{(e.nuyen || 0) < 0 ? money(e.nuyen!) : ''}</td>
          <td className="bank-num">{(e.nuyen || 0) > 0 ? money(e.nuyen!) : ''}</td>
        </tr>)
        : <tr><td colSpan={4} className="bank-empty">{t('No movements on this account.')}</td></tr>}
    </tbody>
  </table>;
  const footer = <div className="bank-foot">
    <div><span>{t('Net movement')}</span><b className={net < 0 ? 'bank-neg' : ''}>{net < 0 ? '−' : '+'}{money(net)}</b></div>
    <div><span>{t('Total funds, all accounts')}</span><b>{fmtNuyen(actor.nuyen || 0)}</b></div>
  </div>;
  return <Modal title={t('Statement — {account}', { account: accountLabel(actor, account) })} onClose={onClose} width={cash ? 420 : 680}
    actions={<Button small onClick={() => window.print()}>{t('Print')}</Button>}>
    <div className="bank-print">
      <div className="bank-period row gap-s small">
        <span className="muted">{t('Period')}</span>
        <Select value={period} onChange={setPeriod} options={periods} />
      </div>
      {cash
        ? <div className="bank-receipt">
          <div className="bank-receipt-head">
            <b>{t('Certified credstick')}</b>
            <span>{t('Certified credstick, no trail')}</span>
            <span>{actor.name || ''}</span>
          </div>
          {table}
          {footer}
        </div>
        : <div className={'bank-letter' + (sin?.burned ? ' is-burned' : '')}>
          <div className="bank-letterhead">
            <span className="bank-monogram" aria-hidden="true">{bankMonogram(bank)}</span>
            <div className="bank-org">
              <b>{bank}</b>
              <span>{t('Account statement')}</span>
            </div>
          </div>
          <div className="bank-meta">
            <div><span>{t('Holder')}</span><b>{sinIdentity(sin)}</b></div>
            <div><span>{t('Account')}</span><b>{accountNumber(sin)}</b></div>
            <div><span>{t('Period')}</span><b>{periods.find((p) => p.value === period)!.label}</b></div>
          </div>
          {table}
          {footer}
          {sin && <BurnedStamp sin={sin} big />}
        </div>}
    </div>
  </Modal>;
}

/** The credstick pseudo-card of the Contacts & SIN tab. */
export function CredstickCard({ actor, canEdit, onStatement, summary, actions }: { actor: BankActor & { id: string }; canEdit: boolean; onStatement: () => void; summary?: ReactNode; actions?: ReactNode }) {
  return <div className="bank-credstick">
    <div className="bank-credstick-chip" aria-hidden="true" />
    <div className="bank-credstick-body">
      <b>{t(ACCOUNT_LABELS.cash)}</b>
      <span className="faint small">{t('Certified credstick, no trail')}</span>
      {summary}
    </div>
    <div className="bank-credstick-actions row gap-s wrap">
      <PrimaryMarker actor={actor} account={CASH} canEdit={canEdit} />
      <Button small onClick={onStatement}>{t('Statement')}</Button>
      {actions}
    </div>
  </div>;
}
