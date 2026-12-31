// Orders: GM approval queue (pending) and order history (players see their own orders only — server filter).
import { useState } from 'react';
import { Button, Badge, Empty, Panel, TextInput, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast, openSheet } from '../../lib/ui-store.ts';
import { t, tk } from '../../lib/i18n.ts';
import { nuyen, gradeLabel, timeAgo, STATUS_LABEL, STATUS_COLOR, FLAG_LABEL, FLAG_COLOR } from './common.tsx';
import { durText } from './avail.tsx';
import { AccountSelect, useAccount } from '../sheet/bank.tsx';
import { FenceSummary } from './Fence.tsx';
import { TradeOffers } from './Trades.tsx';
import { itemLabel } from '../sheet/common.tsx';
import type { Actor, GameView, OrderLine, ShopOrder } from '../../../shared/types.ts';

const KIND_LABEL: Record<string, string> = { buy: tk('Purchase'), sell: tk('Resale'), give: tk('GM gift'), karma: tk('Martial art (karma)'), fence: tk('Fencing'), expense: tk('Expense'), trade: tk('Trade') };
/** Money comes in (resale, fencing) rather than going out. */
const incoming = (k: string) => k === 'sell' || k === 'fence';
const kindLabel = (k: string) => (KIND_LABEL[k] ? t(KIND_LABEL[k]) : k);
/** Who placed the order: the server stores 'MJ' for the GM, else the player's name. */
const byLabel = (by: string | undefined) => (by === 'MJ' ? t('GM') : by || '?');


function Lines({ order }: { order: ShopOrder }) {
  if (order.kind === 'expense') return <div className="shop-order-reason">« {order.reason || ''} »</div>;
  return (
    <ul className="shop-order-lines">
      {order.items.map((l, i) => (
        <li key={i}>
          <span className="grow">
            {itemLabel(l)}
            {l.target?.name ? <span className="cyan"> → {itemLabel(l.target)}</span> : null}
            {l.techniques?.length ? <span className="muted"> ({l.techniques.join(', ')})</span> : null}
            {l.rating ? <span className="muted"> {t('rtg {n}', { n: l.rating })}</span> : null}
            {l.grade && l.grade !== 'standard' ? <span className="muted"> {gradeLabel(l.grade)}</span> : null}
            {l.qty > 1 ? <span className="muted"> ×{l.qty}</span> : null}
            {l.lootFrom ? <span className="faint"> · {t('taken from {name}', { name: l.lootFrom })}</span> : null}
          </span>
          {l.hot ? <Badge color="red">{t('hot')}</Badge> : null}
          {l.legality === 'F' ? <Badge color="red">F</Badge> : l.legality === 'R' ? <Badge color="amber">R</Badge> : null}
          {l.availValue !== undefined && !incoming(order.kind) ? (
            <span className="faint small mono" title={t('Availability')}>
              {t('A{n}', { n: l.availValue })}
            </span>
          ) : null}
          {l.essence ? <span className="faint small mono">{t('Ess {n}', { n: Math.round(l.essence * l.qty * 1000) / 1000 })}</span> : null}
          {l.availTest ? (
            <>
              <span className="shop-avt ok small" title={t('{hits} hits vs {opp} (Availability {avail})', { hits: l.availTest.hits, opp: l.availTest.availHits, avail: l.availTest.avail })}>
                {l.availTest.contact
                  ? t('found by {contact} in {delay}', { contact: l.availTest.contact, delay: durText(l.availTest.delayHours) })
                  : t('found in {delay}', { delay: durText(l.availTest.delayHours) })}
                {l.availTest.tie ? ` · ${t('tie')}` : ''}
                {l.availTest.tries > 1 ? ` · ${t('attempt #{n}', { n: l.availTest.tries })}` : ''}
              </span>
              {l.availTest.glitch ? (
                <span className="shop-avt todo small" title={t('Glitch on the availability test: unwanted attention (cops, yakuza, rivals…), GM’s call')}>
                  ⚠ {t('glitch')}
                </span>
              ) : null}
            </>
          ) : null}
          <span className="mono small">
            {l.karma ? t('{n} karma', { n: l.karma }) : l.unitCost === null || l.unitCost === undefined ? '?' : nuyen((l.unitCost + (l.surcharge || 0)) * l.qty)}
            {l.surcharge ? (
              <>
                {' '}
                <span className="faint" title={t('Overpay to find the item (+25 % of the price per die)')}>
                  {t('incl. +{cost}', { cost: nuyen(l.surcharge * l.qty) })}
                </span>
              </>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PendingCard({ order, game }: { order: ShopOrder; game: GameView }) {
  const actor = game.actors?.[order.actorId] as Actor | undefined;
  const [note, setNote] = useState('');
  const [total, setTotal] = useState<number | string>(order.total ?? '');
  const [busy, setBusy] = useState(false);
  const have = Number(actor?.nuyen) || 0;
  const amount = total === '' ? null : Number(total);
  const after = incoming(order.kind) ? have + (amount || 0) : have - (amount || 0);
  const deal = order.fenceId ? (game.shop?.fences || []).find((d) => d.id === order.fenceId) : null;
  const karma = order.kind === 'karma';
  const karmaHave = Number(actor?.karma) || 0;
  const karmaAfter = karmaHave - (Number(order.karma) || 0);
  const resolve = async (approve: boolean) => {
    if (!approve && !(await confirmAction(t('Deny this order?')))) return;
    setBusy(true);
    try {
      const payload: { orderId: string; approve: boolean; note: string; total?: number } = { orderId: order.id, approve, note };
      if (approve && amount !== null && Number.isFinite(amount) && amount !== order.total) payload.total = amount;
      await send('shop/resolve', payload);
      toast(approve ? t('Order approved') : t('Order denied'), approve ? 'success' : 'info');
    } catch {}
    setBusy(false);
  };
  return (
    <div className="card shop-order pending">
      <div className="spread row wrap">
        <div className="row wrap gap-s">
          <Badge color={order.kind === 'fence' ? 'violet' : order.kind === 'sell' ? 'cyan' : order.kind === 'expense' ? 'amber' : 'magenta'}>{kindLabel(order.kind)}</Badge>
          <button className="shop-link" onClick={() => actor && openSheet(actor.id)}>
            {actor?.name || t('Deleted character')}
          </button>
          <span className="faint small">{t('by {name} · {when}', { name: byLabel(order.by), when: timeAgo(order.ts) })}</span>
          <StoreTag game={game} storeId={order.storeId} />
        </div>
        <div className="row gap-s">
          {(order.flags || []).map((f) => (
            <Badge key={f} color={FLAG_COLOR[f] || 'dim'}>
              {FLAG_LABEL[f] ? t(FLAG_LABEL[f]) : f}
            </Badge>
          ))}
        </div>
      </div>
      <Lines order={order} />
      {deal ? <FenceSummary deal={deal} /> : null}
      {order.barter ? <div className="small">{t('In exchange for: « {service} »', { service: order.barter })}</div> : null}
      {order.flags?.includes('hotSin') ? <div className="small red">{t('Hot goods paid into a SIN account: a trail for whoever looks.')}</div> : null}
      <div className="row wrap shop-order-foot">
        {karma ? (
          actor && (
            <span className="small mono">
              {t('Karma')} {karmaHave} → <span className={karmaAfter < 0 ? 'red' : 'green'}>{karmaAfter}</span>
            </span>
          )
        ) : (
          <>
            <label className="row gap-s small">
              {incoming(order.kind) ? t('Payment') : t('Total')}
              <input className="input shop-price-input" type="number" min="0" value={total} placeholder="¥" onChange={(e) => setTotal(e.target.value)} />
            </label>
            {actor && (
              <span className="small mono">
                {nuyen(have)} → <span className={after < 0 ? 'red' : 'green'}>{nuyen(after)}</span>
              </span>
            )}
          </>
        )}
        <TextInput className="grow shop-note" live value={note} onChange={setNote} placeholder={t('Note for the player (optional)')} />
        <Button
          small
          variant="primary"
          disabled={busy || (karma ? karmaAfter < 0 : (incoming(order.kind) && amount === null) || (!incoming(order.kind) && after < 0))}
          onClick={() => resolve(true)}
        >
          {t('Approve')}
        </Button>
        <Button small variant="danger" disabled={busy} onClick={() => resolve(false)}>
          {t('Deny')}
        </Button>
      </div>
    </div>
  );
}

interface OrdersProps {
  game: GameView;
  actor: Actor | null;
}

/**
 * Ask the GM to spend nuyen on something no shop sells (shop/requestExpense): amount, reason, account. The amount is
 * held until the GM answers. Asked by the GM: paid at once.
 */
function ExpenseForm({ actor, isGM }: { actor: Actor; isGM: boolean }) {
  const [amount, setAmount] = useState<number | string>('');
  const [reason, setReason] = useState('');
  const [account, setAccount] = useAccount(actor);
  const [busy, setBusy] = useState(false);
  const n = Math.round(Number(amount) || 0);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await send<{ status: string }>('shop/requestExpense', { actorId: actor.id, amount: n, reason, account });
      toast(r.status === 'done' ? t('Paid: {cost}', { cost: nuyen(n) }) : t('Sent to the GM'), 'success');
      setAmount('');
      setReason('');
    } catch {}
    setBusy(false);
  };
  return (
    <div className="card shop-expense">
      <div className="section-title">{t('Spend nuyen')}</div>
      <p className="small muted">{isGM ? t('Takes the amount off {name}’s balance now, with the reason in the history.', { name: actor.name }) : t('A bribe, a cab, a fixer’s fee…: the GM approves (or adjusts) the amount. It is held until then.')}</p>
      <div className="row wrap gap-s">
        <input className="input shop-price-input" type="number" min="1" value={amount} placeholder="¥" aria-label={t('Amount')} onChange={(e) => setAmount(e.target.value)} />
        <TextInput className="grow" live value={reason} onChange={setReason} placeholder={t('What for?')} maxLength={200} />
        <AccountSelect actor={actor} value={account} onChange={setAccount} />
        <Button small variant="primary" disabled={busy || n < 1 || !reason.trim()} onClick={submit}>
          {isGM ? t('Pay') : t('Ask the GM')}
        </Button>
      </div>
    </div>
  );
}

export default function Orders({ game, actor }: OrdersProps) {
  const isGM = game.me.role === 'gm';
  const all = (game.shop?.orders || []).slice().sort((a, b) => b.ts - a.ts);
  const [onlyActor, setOnlyActor] = useState(false);
  const pending = all.filter((o) => o.status === 'pending');
  const done = all.filter((o) => o.status !== 'pending' && (!onlyActor || !actor || o.actorId === actor.id));

  const cancel = async (o: ShopOrder) => {
    if (!(await confirmAction(t('Cancel this order?')))) return;
    try {
      await send('shop/cancel', { orderId: o.id });
      toast(t('Order cancelled'), 'info');
    } catch {}
  };
  const clear = async () => {
    if (!(await confirmAction(t('Clear the history of handled orders? (pending orders are kept)')))) return;
    try {
      await send('shop/clearOrders');
    } catch {}
  };

  return (
    <div className="shop-orders">
      <TradeOffers game={game} actor={actor} />
      {actor && <ExpenseForm actor={actor} isGM={isGM} />}
      <div className="section-title">{isGM ? t('To approve ({n})', { n: pending.length }) : t('Pending ({n})', { n: pending.length })}</div>
      {!pending.length && <Empty>{t('No pending orders.')}</Empty>}
      {pending.map((o) =>
        isGM ? (
          <PendingCard key={o.id} order={o} game={game} />
        ) : (
          <div className="card shop-order pending" key={o.id}>
            <div className="spread row wrap">
              <div className="row gap-s">
                <Badge color="amber">{t('Awaiting the GM')}</Badge>
                <span className="small">{game.actors?.[o.actorId]?.name || ''}</span>
                <span className="faint small">{timeAgo(o.ts)}</span>
              </div>
              <Button small variant="ghost" onClick={() => cancel(o)}>
                {t('Cancel')}
              </Button>
            </div>
            <Lines order={o} />
            <div className="right">
              <span className="muted small">{incoming(o.kind) ? t('Offered:') : t('Total:')} </span>
              <strong className="mono">{o.kind === 'karma' ? t('{n} karma', { n: o.karma }) : o.total === null || o.total === undefined ? t('to be set') : nuyen(o.total)}</strong>
            </div>
          </div>
        )
      )}

      <div className="section-title row spread">
        <span>{t('History')}</span>
        <span className="row gap-s">
          {isGM && actor && (
            <label className="row gap-s small muted">
              <input type="checkbox" checked={onlyActor} onChange={(e) => setOnlyActor(e.target.checked)} /> {t('{name} only', { name: actor.name })}
            </label>
          )}
          {isGM && done.length > 0 && (
            <Button small variant="ghost" onClick={clear}>
              {t('Clear')}
            </Button>
          )}
        </span>
      </div>
      {!done.length && <Empty>{t('No transactions yet.')}</Empty>}
      {done.length > 0 && (
        <Panel pad={false}>
          <table className="sr shop-history">
            <thead>
              <tr>
                <th>{t('When')}</th>
                <th>{t('Type')}</th>
                <th>{t('Runner')}</th>
                <th>{t('Items')}</th>
                <th className="right">{t('Amount')}</th>
                <th>{t('Status')}</th>
              </tr>
            </thead>
            <tbody>
              {done.slice(0, 150).map((o) => (
                <tr key={o.id}>
                  <td className="small faint">{timeAgo(o.resolvedTs || o.ts)}</td>
                  <td className="small">
                    {kindLabel(o.kind)} <StoreTag game={game} storeId={o.storeId} />
                  </td>
                  <td className="small">{game.actors?.[o.actorId]?.name || '—'}</td>
                  <td className="small">
                    {o.bundle ? <b>📦 {o.bundle}: </b> : null}
                    {o.kind === 'expense'
                      ? `« ${o.reason || ''} »`
                      : o.kind === 'trade'
                      ? t('gets {given} · hands over {taken}', { given: o.items.map((l) => `${itemLabel(l)}${l.qty > 1 ? ` ×${l.qty}` : ''}`).join(', ') || '—', taken: (o.taken || []).map((l) => `${itemLabel(l)}${l.qty > 1 ? ` ×${l.qty}` : ''}`).join(', ') || '—' })
                      : o.items.map((l) => `${itemLabel(l)}${l.qty > 1 ? ` ×${l.qty}` : ''}`).join(', ')}
                    {o.gmNote ? <div className="faint">« {o.gmNote} »</div> : null}
                  </td>
                  <td className={'num-cell small' + (incoming(o.kind) || (o.kind === 'trade' && Number(o.total) < 0) ? ' green' : '')}>
                    {o.kind === 'trade'
                      ? Number(o.total) > 0 ? `−${nuyen(o.total)}` : Number(o.total) < 0 ? `+${nuyen(-Number(o.total))}` : '—'
                      : o.kind === 'karma'
                      ? t('{n} karma', { n: `−${o.karma}` })
                      : o.kind === 'give'
                        ? t('free')
                        : o.total === null || o.total === undefined
                          ? '—'
                          : `${incoming(o.kind) ? '+' : '−'}${nuyen(o.total)}`}
                  </td>
                  <td>
                    <Badge color={STATUS_COLOR[o.status] || 'dim'}>{STATUS_LABEL[o.status] ? t(STATUS_LABEL[o.status]) : o.status}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  );
}

/** Where an order was placed (street or shop), when the table has shops (orders of older saves have none). */
function StoreTag({ game, storeId }: { game: GameView; storeId?: string }) {
  const stores = game.shop?.stores || [];
  if (!stores.length || !storeId) return null;
  const st = stores.find((x) => x.id === storeId);
  return <span className="faint small">· {storeId === 'street' ? t('The street') : st ? st.name : t('removed shop')}</span>;
}
