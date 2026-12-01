// Money and items between characters (server/modules/42-trade.ts, rules shared/credsticks.ts):
// - a certified credstick's balance on its inventory row, and the « Load / unload » dialog;
// - « Give… » on an inventory row: an offer the receiver accepts or declines (pending offers panel);
// - « Send nuyen »: a wire transfer to another character's bank account.
import { useState } from 'react';
import { Button, IconButton, Modal, Select } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t, tn, fmtNuyen, getLang } from '../../lib/i18n.ts';
import { CASH, accountsOf, canPayWith } from '/shared/bank.ts';
import { bankFunds, cashOnSticks, credstickCapacity, fundsOf, hasLiveSin, isCredstick, looseCash, stickCredit, sticksOf } from '/shared/credsticks.ts';
import { accountLabel, AccountSelect, useAccount } from './bank.tsx';
import { itemLabel } from './common.tsx';
import { ON_BODY } from './inventory.ts';
import type { Actor, BiName, GameView, TradeItem, TradeList, TradeOffer } from '../../../shared/types.ts';
import type { AnyItem } from './types.ts';
import './trade.css';

const fail = (err: Error) => toast(err.message, 'error');
/** A name stored as { fr, en }: the viewer's language (format.ts does the same for log params). */
const nameOf = (n: string | BiName): string => (typeof n === 'string' ? n : (getLang() === 'fr' ? n.fr : n.en) || n.en || n.fr || '');
const amountOf = (v: string): number => Math.max(0, Math.round(Number(String(v).replace(/[^\d]/g, '')) || 0));

/** « 1,200¥ / 5,000¥ » on a credstick's inventory row. */
export function CredstickBalance({ item }: { item: AnyItem }) {
  if (!isCredstick(item)) return null;
  const credit = stickCredit(item);
  return <span className={'mono small trade-stick' + (credit ? ' loaded' : '')} title={t('Balance / capacity of this certified credstick')}>
    {fmtNuyen(credit)} / {fmtNuyen(credstickCapacity(item))}
  </span>;
}

/** Load a credstick from a SIN account, or unload it back into one. */
function LoadStickModal({ actor, item, onClose }: { actor: Actor; item: AnyItem; onClose: () => void }) {
  const credit = stickCredit(item);
  const cap = credstickCapacity(item);
  const live = hasLiveSin(actor);
  const sinAccounts = accountsOf(actor).filter((a) => a.sin && !a.burned);
  const [account, setAccount] = useState<string>(() => (live ? (sinAccounts[0]?.id ?? CASH) : CASH));
  const [mode, setMode] = useState<'load' | 'unload'>(credit >= cap ? 'unload' : 'load');
  const [amount, setAmount] = useState('');
  const n = amountOf(amount);
  const source = live ? bankFunds(actor) : looseCash(actor);
  const max = mode === 'load' ? Math.max(0, Math.min(cap - credit, source)) : credit;
  const go = async () => {
    try {
      await send('trade/loadStick', { actorId: actor.id, itemId: item.id, amount: mode === 'load' ? n : -n, account });
      onClose();
    } catch (err) {
      fail(err as Error);
    }
  };
  const options = sinAccounts.map((a) => ({ value: a.id, label: accountLabel(actor, a.id) }));
  return <Modal title={t('Credstick — {item}', { item: itemLabel(item) })} onClose={onClose} width={440}
    actions={<><Button onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!n || n > max} onClick={go}>{mode === 'load' ? t('Load') : t('Unload')}</Button></>}>
    <div className="trade-form">
      <div className="trade-stick-card">
        <span className="trade-stick-chip" aria-hidden="true" />
        <div><b className="mono">{fmtNuyen(credit)}</b> <span className="faint small">/ {fmtNuyen(cap)}</span></div>
      </div>
      <div className="row gap-s wrap">
        <Select value={mode} onChange={(v) => setMode(v as 'load' | 'unload')} options={[{ value: 'load', label: t('Load') }, { value: 'unload', label: t('Unload') }]} aria-label={t('Load or unload')} />
        <input className="input trade-amount" inputMode="numeric" value={amount} placeholder="0" onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && n && n <= max && go()} aria-label={t('Amount')} />
        <span className="faint small">¥</span>
        <Button small variant="ghost" onClick={() => setAmount(String(max))} disabled={!max}>{t('Max {amount}', { amount: fmtNuyen(max) })}</Button>
      </div>
      {live
        ? <label className="row gap-s small"><span className="muted">{mode === 'load' ? t('From') : t('To')}</span><Select value={account} onChange={setAccount} options={options} /></label>
        : <div className="muted small">{t('No bank account: the money comes from your loose cash ({amount}).', { amount: fmtNuyen(looseCash(actor)) })}</div>}
      {mode === 'load' && live && <div className="faint small">{t('Bank funds: {amount}', { amount: fmtNuyen(bankFunds(actor)) })}</div>}
    </div>
  </Modal>;
}

/** ¥ button of a credstick row (owner / GM). */
export function LoadStickButton({ actor, item }: { actor: Actor; item: AnyItem }) {
  const [open, setOpen] = useState(false);
  if (!isCredstick(item)) return null;
  return <>
    <IconButton icon="¥" title={t('Load / unload this credstick')} onClick={() => setOpen(true)} />
    {open && <LoadStickModal actor={actor} item={item} onClose={() => setOpen(false)} />}
  </>;
}

/** Other characters to give to / wire to: runners first, then the NPCs the viewer sees. */
function recipients(game: GameView, actor: Actor): { value: string; label: string }[] {
  const all = Object.values(game.actors || {}).filter((a) => a && a.id !== actor.id && !(a.type === 'npc' && (a as Actor).hidden));
  const pcs = all.filter((a) => a.type === 'pc').sort((a, b) => a.name.localeCompare(b.name));
  const npcs = all.filter((a) => a.type !== 'pc').sort((a, b) => a.name.localeCompare(b.name));
  return [...pcs, ...npcs].map((a) => ({ value: a.id, label: a.type === 'pc' ? a.name : t('{name} (NPC)', { name: a.name }) }));
}

const stackable = (list: TradeList, it: AnyItem): boolean => list === 'gear' || (list === 'weapons' && it.qty !== undefined && it.qty !== null);

/** Offer one item (part of a stack) to another character. */
export function GiveModal({ game, actor, list, item, onClose }: { game: GameView; actor: Actor; list: TradeList; item: AnyItem; onClose: () => void }) {
  const options = recipients(game, actor);
  const [to, setTo] = useState(options[0]?.value || '');
  const have = stackable(list, item) ? Math.max(1, Number(item.qty ?? 1) || 1) : 1;
  const [qty, setQty] = useState(String(have));
  const [note, setNote] = useState('');
  const n = Math.min(have, Math.max(1, amountOf(qty)));
  const bag = list === 'gear' ? (actor.containers || []).find((c) => c.itemId === item.id) : undefined;
  const inBag = bag ? (['weapons', 'armor', 'gear'] as TradeList[]).reduce((s, l) => s + ((actor[l] || []) as AnyItem[]).filter((x) => x.location === bag.id).length, 0) : 0;
  const go = async () => {
    try {
      await send('trade/offer', { fromActorId: actor.id, toActorId: to, items: [{ list, itemId: item.id, qty: n }], note });
      toast(t('Offer sent: it moves once they accept.'), 'info');
      onClose();
    } catch (err) {
      fail(err as Error);
    }
  };
  return <Modal title={t('Give — {item}', { item: itemLabel(item) })} onClose={onClose} width={440}
    actions={<><Button onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!to} onClick={go}>{t('Offer')}</Button></>}>
    <div className="trade-form">
      {options.length
        ? <label className="row gap-s small"><span className="muted">{t('recipient::To')}</span><Select value={to} onChange={setTo} options={options} /></label>
        : <div className="muted small">{t('Nobody to give it to.')}</div>}
      {have > 1 && <label className="row gap-s small"><span className="muted">{t('Quantity')}</span>
        <input className="input trade-amount" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} aria-label={t('Quantity')} />
        <span className="faint">/ {have}</span>
      </label>}
      {isCredstick(item) && stickCredit(item) > 0 && <div className="small amber">{t('The {amount} on this credstick go with it.', { amount: fmtNuyen(stickCredit(item)) })}</div>}
      {inBag > 0 && <div className="small muted">{tn(inBag, 'The item inside goes with it.', 'The {n} items inside go with it.')}</div>}
      <input className="input" value={note} maxLength={200} placeholder={t('Note (optional)')} onChange={(e) => setNote(e.target.value)} />
      <div className="faint small">{t('Nothing moves until they accept. Their player (or the GM) gets the offer.')}</div>
    </div>
  </Modal>;
}

/** Can this item be handed over (not an implant weapon, a natural attack or a vehicle mount)? */
export const canGive = (list: TradeList, item: AnyItem): boolean => !(list === 'weapons' && (item.augId || item.natural || item.vehicleId));
/** Value of the « Give to another character… » entry of an inventory row's « Move to… » menu. */
export const GIVE_OPTION = '__give';
export const giveOption = () => ({ value: GIVE_OPTION, label: t('Give to another character…') });

const itemText = (i: TradeItem): string => {
  let s = nameOf(i.name);
  if (i.qty > 1) s = t('{name} ×{n}', { name: s, n: i.qty });
  if (i.credit) s += ` (${fmtNuyen(i.credit)})`;
  if (i.contents) s += ` ${tn(i.contents, '+ {n} item inside', '+ {n} items inside')}`;
  return s;
};

/** One pending offer: Accept (into a container) / Decline for the receiver, Cancel for the giver. */
function OfferRow({ game, actor, offer }: { game: GameView; actor: Actor; offer: TradeOffer }) {
  const incoming = offer.toActorId === actor.id;
  const other = game.actors?.[incoming ? offer.fromActorId : offer.toActorId];
  const [into, setInto] = useState(ON_BODY);
  const places = [{ value: ON_BODY, label: t('Carried') }, ...(actor.containers || []).map((c) => ({ value: c.id, label: c.name }))];
  const act = (type: string, extra: Record<string, unknown> = {}) => send(type, { offerId: offer.id, ...extra }).catch(fail);
  return <div className={'trade-offer' + (incoming ? ' incoming' : '')}>
    <div className="trade-offer-text">
      <span className="small">{incoming ? t('{name} offers you:', { name: other?.name || '?' }) : t('Offered to {name}:', { name: other?.name || '?' })}</span>
      {' '}
      <b>{offer.items.map(itemText).join(', ')}</b>
      {offer.note ? <div className="faint small">“{offer.note}”</div> : null}
    </div>
    <div className="row gap-s wrap">
      {incoming
        ? <>
          {places.length > 1 && <Select value={into} onChange={setInto} options={places} aria-label={t('Put it in')} />}
          <Button small variant="primary" onClick={() => act('trade/accept', { containerId: into })}>{t('Accept')}</Button>
          <Button small onClick={() => act('trade/decline')}>{t('Decline')}</Button>
        </>
        : <Button small variant="ghost" onClick={() => act('trade/cancel')}>{t('Cancel offer')}</Button>}
    </div>
  </div>;
}

/** Offers made to or by this character (inventory tab, top). Nothing when there is none. */
export function TradeOffers({ game, actor, own }: { game: GameView; actor: Actor; own: boolean }) {
  const offers = (game.trade?.offers || []).filter((o) => o.toActorId === actor.id || o.fromActorId === actor.id);
  if (!own || !offers.length) return null;
  const sorted = [...offers].sort((a, b) => Number(b.toActorId === actor.id) - Number(a.toActorId === actor.id) || b.ts - a.ts);
  return <div className="trade-offers">
    {sorted.map((o) => <OfferRow key={o.id} game={game} actor={actor} offer={o} />)}
  </div>;
}

/** Wire nuyen to another character's bank account. */
function WireModal({ game, actor, onClose }: { game: GameView; actor: Actor; onClose: () => void }) {
  const options = recipients(game, actor).filter((o) => game.actors?.[o.value]?.type === 'pc' || game.me?.role === 'gm');
  const [to, setTo] = useState(options[0]?.value || '');
  const [account, setAccount] = useAccount(actor);
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const n = amountOf(amount);
  const have = canPayWith(actor, account) ? fundsOf(actor, account) : 0;
  const go = async () => {
    try {
      await send('trade/wire', { fromActorId: actor.id, toActorId: to, amount: n, account, memo });
      toast(t('{amount} sent to {name}.', { amount: fmtNuyen(n), name: game.actors?.[to]?.name || '?' }), 'success');
      onClose();
    } catch (err) {
      fail(err as Error);
    }
  };
  return <Modal title={t('Send nuyen')} onClose={onClose} width={440}
    actions={<><Button onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!to || !n || n > have} onClick={go}>{t('Send')}</Button></>}>
    <div className="trade-form">
      {options.length
        ? <label className="row gap-s small"><span className="muted">{t('recipient::To')}</span><Select value={to} onChange={setTo} options={options} /></label>
        : <div className="muted small">{t('Nobody to send money to.')}</div>}
      <div className="row gap-s wrap">
        <input className="input trade-amount" inputMode="numeric" value={amount} placeholder="0" onChange={(e) => setAmount(e.target.value)} aria-label={t('Amount')} />
        <span className="faint small">¥</span>
        <span className="faint small">{t('available: {amount}', { amount: fmtNuyen(have) })}</span>
      </div>
      <AccountSelect actor={actor} value={account} onChange={setAccount} />
      <input className="input" value={memo} maxLength={120} placeholder={t('Memo (optional)')} onChange={(e) => setMemo(e.target.value)} />
      <div className="faint small">{t('The money arrives on their bank account (a SIN). Someone without a SIN is paid with a credstick instead: use « Give… » in the inventory.')}</div>
    </div>
  </Modal>;
}

/** « Send nuyen » button (owner / GM). */
export function WireButton({ game, actor }: { game: GameView; actor: Actor }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button small onClick={() => setOpen(true)}>{t('Send nuyen')}</Button>
    {open && <WireModal game={game} actor={actor} onClose={() => setOpen(false)} />}
  </>;
}

/** « 4,000¥ on 2 credsticks · bank 6,000¥ » under the credstick card. */
export function StickSummary({ actor }: { actor: Actor }) {
  const sticks = sticksOf(actor);
  const loaded = sticks.filter((g) => stickCredit(g) > 0).length;
  return <span className="faint small">
    {sticks.length
      ? tn(loaded, '{amount} on {n} credstick', '{amount} on {n} credsticks', { amount: fmtNuyen(cashOnSticks(actor)) })
      : t('No certified credstick: buy one in the shop, then load it from the inventory.')}
    {hasLiveSin(actor) ? ` · ${t('bank {amount}', { amount: fmtNuyen(bankFunds(actor)) })}` : ''}
  </span>;
}
