// GM trades (#172, server shop/proposeTrade · answerTrade · cancelTrade): the GM offers a runner items (the cart) and /
// or takes some of theirs, for a fixed amount of nuyen either way. The runner accepts or declines.
import { useState } from 'react';
import { Badge, Button, Empty, Modal, Select, TextInput, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t, tk } from '../../lib/i18n.ts';
import { nuyen, ownedValue, timeAgo, selectedStoreId } from './common.tsx';
import { AccountSelect, useAccount } from '../sheet/bank.tsx';
import { itemLabel } from '../sheet/common.tsx';
import { isUnarmed } from '../sheet/inventory.ts';
import type { Actor, GameView, OrderLine, ShopTrade } from '../../../shared/types.ts';
import type { CartLine, OwnedItem, PricedLine, ShopCatalog } from './types.ts';

/** Inventory lists a trade can take from (same as a resale / fence). `label` = UI key. */
const TAKE_LISTS: Array<{ id: 'weapons' | 'armor' | 'augmentations' | 'gear' | 'vehicles'; label: string }> = [
  { id: 'weapons', label: tk('Weapons') },
  { id: 'armor', label: tk('pl::Armor') },
  { id: 'augmentations', label: tk('Augmentations') },
  { id: 'gear', label: tk('Gear') },
  { id: 'vehicles', label: tk('Vehicles & drones') },
];

/** « Commlink ×2, Knife » */
const linesText = (lines: OrderLine[]) => lines.map((l) => `${itemLabel(l)}${l.qty > 1 ? ` ×${l.qty}` : ''}`).join(', ');

/** The runner pays (> 0), is paid (< 0) or a straight swap (0), as a short label. */
export function tradeCost(n: number, name: string): string {
  if (n > 0) return t('{name} pays {cost}', { name, cost: nuyen(n) });
  if (n < 0) return t('{name} receives {cost}', { name, cost: nuyen(-n) });
  return t('straight swap');
}

interface ComposerProps {
  game: GameView;
  actor: Actor;
  catalog: ShopCatalog | null;
  lines: CartLine[];
  priced: PricedLine[];
  onClose: () => void;
  onSent: () => void;
}

/** GM: the cart becomes what the runner gets; pick what they hand over and the price. */
export function TradeComposer({ game, actor, catalog, lines, priced, onClose, onSent }: ComposerProps) {
  const [take, setTake] = useState<Record<string, number>>({});
  const [dir, setDir] = useState<'pays' | 'gets'>('pays');
  const [amount, setAmount] = useState<number | string>(() => Math.max(0, priced.reduce((s, p) => s + p.total, 0)));
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const busyIds = new Set([
    ...(game.shop?.orders || []).filter((o) => o.status === 'pending' && o.actorId === actor.id).flatMap((o) => o.items.map((l) => l.subId || l.itemId)),
    ...(game.shop?.fences || []).filter((d) => d.actorId === actor.id && ['searching', 'found', 'offer', 'pending'].includes(d.status)).flatMap((d) => d.items.map((x) => x.itemId)),
    ...(game.shop?.trades || []).filter((d) => d.actorId === actor.id && d.status === 'offered').flatMap((d) => d.take.map((x) => x.itemId)),
  ]);
  const owned = TAKE_LISTS.map((L) => ({
    ...L,
    items: ((actor[L.id] || []) as unknown as OwnedItem[]).filter((it) => it?.id && !(L.id === 'weapons' && (it.augId || it.natural || isUnarmed(it))) && !busyIds.has(it.id)),
  })).filter((L) => L.items.length);
  const key = (list: string, id: string) => `${list}:${id}`;
  const giveValue = priced.reduce((s, p) => s + p.total, 0);
  const takeValue = owned.reduce(
    (s, L) => s + L.items.reduce((n, it) => n + (take[key(L.id, it.id)] ? (ownedValue(L.id, it, catalog) || 0) * take[key(L.id, it.id)] : 0), 0),
    0
  );
  const n = Math.max(0, Math.round(Number(amount) || 0));
  const picked = Object.entries(take).filter(([, q]) => q > 0);
  const submit = async () => {
    setBusy(true);
    try {
      await send('shop/proposeTrade', {
        actorId: actor.id,
        storeId: selectedStoreId() || undefined,
        give: lines.map(({ name, uid, ...rest }) => rest),
        take: picked.map(([k, qty]) => {
          const [list, itemId] = k.split(':');
          return { list, itemId, qty };
        }),
        nuyen: dir === 'pays' ? n : -n,
        label,
        note,
      });
      toast(t('Offer sent to {name}', { name: actor.name }), 'success');
      onSent();
    } catch {}
    setBusy(false);
  };
  return (
    <Modal
      title={t('Trade offer — {name}', { name: actor.name })}
      onClose={onClose}
      width={620}
      actions={
        <Button variant="primary" disabled={busy || (!lines.length && !picked.length)} onClick={submit}>
          {t('Send the offer')}
        </Button>
      }
    >
      <div className="col gap-s shop-trade-compose">
        <div className="section-title">{t('{name} gets', { name: actor.name })}</div>
        {lines.length ? (
          <ul className="shop-order-lines">
            {priced.map((p, i) => (
              <li key={i}>
                <span className="grow">
                  {itemLabel(p.line)}
                  {p.line.qty > 1 ? <span className="muted"> ×{p.line.qty}</span> : null}
                </span>
                <span className="mono small faint">{nuyen(p.total)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="small muted">{t('Nothing (the cart is empty): the trade only takes items.')}</div>
        )}
        <div className="section-title">{t('{name} hands over', { name: actor.name })}</div>
        {!owned.length && <Empty>{t('Nothing that can be traded.')}</Empty>}
        <div className="shop-trade-take">
          {owned.map((L) => (
            <div key={L.id}>
              <div className="small muted">{t(L.label)}</div>
              {L.items.map((it) => {
                const k = key(L.id, it.id);
                const have = L.id === 'gear' ? Math.max(1, Number(it.qty ?? 1) || 1) : 1;
                const q = take[k] || 0;
                const v = ownedValue(L.id, it, catalog);
                return (
                  <label key={it.id} className="row gap-s small shop-trade-item">
                    <input type="checkbox" checked={q > 0} onChange={(e) => setTake({ ...take, [k]: e.target.checked ? have : 0 })} />
                    <span className="grow">{itemLabel(it)}</span>
                    {q > 0 && have > 1 ? (
                      <input className="input shop-qty-input" type="number" min={1} max={have} value={q} onChange={(e) => setTake({ ...take, [k]: Math.max(1, Math.min(have, Math.round(Number(e.target.value) || 1))) })} />
                    ) : have > 1 ? (
                      <span className="faint">×{have}</span>
                    ) : null}
                    <span className="mono faint">{v === null ? '?' : nuyen(v)}</span>
                  </label>
                );
              })}
            </div>
          ))}
        </div>
        <div className="row wrap gap-s">
          <Select
            value={dir}
            onChange={(v) => setDir(v as 'pays' | 'gets')}
            options={[
              { value: 'pays', label: t('{name} pays', { name: actor.name }) },
              { value: 'gets', label: t('{name} receives', { name: actor.name }) },
            ]}
          />
          <input className="input shop-price-input" type="number" min="0" value={amount} placeholder="¥" aria-label={t('Amount')} onChange={(e) => setAmount(e.target.value)} />
          <span className="small muted">
            {t('Catalog value: gets {give}, hands over {take}', { give: nuyen(giveValue), take: nuyen(Math.round(takeValue)) })}
          </span>
        </div>
        <TextInput live value={label} onChange={setLabel} placeholder={t('Title (optional): « Cabana’s clearance », « Payment for the run »…')} maxLength={120} />
        <TextInput live multiline rows={2} value={note} onChange={setNote} placeholder={t('Note for the player (optional)')} maxLength={500} />
      </div>
    </Modal>
  );
}

/** Open offers (runner: accept / decline; GM: withdraw), at the top of the Orders tab. */
export function TradeOffers({ game, actor }: { game: GameView; actor: Actor | null }) {
  const isGM = game.me.role === 'gm';
  const open = (game.shop?.trades || []).filter((d) => d.status === 'offered' && (isGM || !actor || d.actorId === actor.id)).sort((a, b) => b.ts - a.ts);
  if (!open.length) return null;
  return (
    <div className="shop-trades">
      <div className="section-title">{isGM ? t('Trade offers sent ({n})', { n: open.length }) : t('Offers from the GM ({n})', { n: open.length })}</div>
      {open.map((d) => (
        <TradeCard key={d.id} trade={d} game={game} isGM={isGM} />
      ))}
    </div>
  );
}

function TradeCard({ trade, game, isGM }: { trade: ShopTrade; game: GameView; isGM: boolean }) {
  const actor = (game.actors?.[trade.actorId] as Actor | undefined) || null;
  const [account, setAccount] = useAccount(actor);
  const [busy, setBusy] = useState(false);
  const have = Number(actor?.nuyen) || 0;
  const after = have - trade.nuyen;
  const answer = async (accept: boolean) => {
    if (!accept && !(await confirmAction(t('Decline this offer?')))) return;
    setBusy(true);
    try {
      await send('shop/answerTrade', { tradeId: trade.id, accept, account });
      toast(accept ? t('Trade done') : t('Offer declined'), accept ? 'success' : 'info');
    } catch {}
    setBusy(false);
  };
  const withdraw = async () => {
    if (!(await confirmAction(t('Withdraw this offer?')))) return;
    try {
      await send('shop/cancelTrade', { tradeId: trade.id });
    } catch {}
  };
  return (
    <div className="card shop-order pending shop-trade">
      <div className="spread row wrap">
        <div className="row wrap gap-s">
          <Badge color="violet">{t('Trade')}</Badge>
          {trade.label ? <strong>{trade.label}</strong> : null}
          {isGM && <span className="small">{actor?.name || t('Deleted character')}</span>}
          <span className="faint small">{timeAgo(trade.ts)}</span>
        </div>
        <strong className="mono">{tradeCost(trade.nuyen, actor?.name || '?')}</strong>
      </div>
      <div className="small">
        <span className="muted">{t('Gets:')}</span> {trade.give.length ? linesText(trade.give) : '—'}
      </div>
      <div className="small">
        <span className="muted">{t('Hands over:')}</span> {trade.take.length ? linesText(trade.take) : '—'}
      </div>
      {trade.note ? <div className="small faint">« {trade.note} »</div> : null}
      <div className="row wrap shop-order-foot">
        {actor && trade.nuyen !== 0 && (
          <span className="small mono">
            {nuyen(have)} → <span className={after < 0 ? 'red' : 'green'}>{nuyen(after)}</span>
          </span>
        )}
        {!isGM && trade.nuyen !== 0 && <AccountSelect actor={actor} value={account} onChange={setAccount} />}
        <span className="grow" />
        {isGM ? (
          <Button small variant="ghost" onClick={withdraw}>
            {t('Withdraw')}
          </Button>
        ) : (
          <>
            <Button small variant="primary" disabled={busy || after < 0} onClick={() => answer(true)}>
              {t('Accept')}
            </Button>
            <Button small variant="danger" disabled={busy} onClick={() => answer(false)}>
              {t('Decline')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
