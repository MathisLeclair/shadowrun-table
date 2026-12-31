// The driver's action cards of the chase view.
import type { ReactNode } from 'react';
import { t } from '../../lib/i18n.ts';
import { hitOdds } from '/shared/chase.ts';
import type { DriveTest } from './drive.ts';

/** One action: what it does, the chance of making it, or why it is off. */
export function Card({ title, right, text, off, hint, onClick }: { title: ReactNode; right?: ReactNode; text: string; off?: string | null; hint?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={'chase-card' + (hint ? ' hint' : '')} disabled={!!off} onClick={onClick}>
      <span className="chase-card-head"><b>{title}</b>{off ? null : right}</span>
      <small>{off || text}</small>
    </button>
  );
}
export function Odds({ test, more = 0 }: { test: DriveTest; more?: number }) {
  const p = Math.round(100 * hitOdds(test.pool, test.need + more, test.limit));
  return <span className={'chase-odds ' + (p < 40 ? 'low' : p < 70 ? 'mid' : 'high')} title={t('{pool} dice, limit {limit}, {n} hits needed', { pool: test.pool, limit: test.limit ?? '—', n: test.need + more })}>{p} %</span>;
}
