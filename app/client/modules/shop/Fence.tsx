// « Fence » tab (issue #105, SR5 p. 418-419): open a deal on owned items (looted goods first), then — for a fence — find a
// buyer (Extended Etiquette test, one interval per click) and haggle (opposed Negotiation), or take a contact's / the
// syndicate's / a pawn shop's rate, or barter with a contact. Accepting sends the deal to the GM's final review (Orders).
import { useEffect, useMemo, useState } from 'react';
import { Button, Badge, Empty, Panel, Select, TextInput, NumberInput, Toggle, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast, openSheet, setUI } from '../../lib/ui-store.ts';
import { t, tk } from '../../lib/i18n.ts';
import { nuyen, ownedValue, timeAgo, FLAG_LABEL, FLAG_COLOR, selectedStoreId } from './common.tsx';
import { durText } from './avail.tsx';
import { AccountSelect, useAccount } from '../sheet/bank.tsx';
import { itemLabel } from '../sheet/common.tsx';
import type { Actor, FenceDeal, FenceMethod, GameView } from '../../../shared/types.ts';
import type { OwnedItem, ShopCatalog } from './types.ts';

/** Constant tables hold English UI keys: render with t(). */
export const METHOD_LABEL: Record<FenceMethod, string> = {
  fence: tk('Fence (find a buyer, haggle)'),
  contact: tk('Through a contact (5 % × Loyalty)'),
  madeMan: tk('The syndicate — Made Man (30 %)'),
  pawn: tk('Pawn shop (15 %, legal goods)'),
  barter: tk('Barter with a contact'),
};
export const METHOD_SHORT: Record<FenceMethod, string> = { fence: tk('Fence'), contact: tk('Contact'), madeMan: tk('Made Man'), pawn: tk('Pawn shop'), barter: tk('Barter') };
const METHOD_HINT: Record<FenceMethod, string> = {
  fence: tk('Extended Etiquette + Charisma [Social] (10, interval = delivery time) to find a buyer, the items’ Availability helping; then opposed Negotiation: 25 % of the value ± 5 % per net hit (SR5 p. 418-419).'),
  contact: tk('A fixer or a specialist takes it, no questions asked: 5 % of the value per point of Loyalty, no test (SR5 p. 419).'),
  madeMan: tk('Your syndicate fences stolen goods at 30 % of their value (Run Faster p. 148).'),
  pawn: tk('A pawn shop or thrift store buys used legal goods at 15 % (Run Faster p. 222).'),
  barter: tk('Hand the goods to a contact as payment for a service; the GM sets their value (Run Faster p. 174).'),
};
const STATUS: Record<string, { label: string; color: string }> = {
  searching: { label: tk('Looking for a buyer'), color: 'amber' },
  found: { label: tk('Buyer found'), color: 'cyan' },
  offer: { label: tk('Offer'), color: 'magenta' },
  pending: { label: tk('Awaiting the GM'), color: 'amber' },
  done: { label: tk('Sold'), color: 'green' },
  denied: { label: tk('Refused'), color: 'red' },
  cancelled: { label: tk('Cancelled'), color: 'dim' },
  failed: { label: tk('Failed'), color: 'red' },
};
const ACTIVE = new Set(['searching', 'found', 'offer', 'pending']);
type FenceList = 'weapons' | 'armor' | 'augmentations' | 'gear' | 'vehicles';
const LISTS: Array<{ id: FenceList; label: string }> = [
  { id: 'weapons', label: tk('Weapons') },
  { id: 'armor', label: tk('pl::Armor') },
  { id: 'gear', label: tk('Gear') },
  { id: 'augmentations', label: tk('Augmentations') },
  { id: 'vehicles', label: tk('Vehicles & drones') },
];

/** Search progress, haggle, offer of a deal (also shown on the GM's review card). */
export function FenceSummary({ deal }: { deal: FenceDeal }) {
  const s = deal.search;
  const total = (s?.rolls || []).reduce((n, r) => n + (Number(r.hits) || 0), 0);
  const h = deal.haggle;
  return (
    <div className="shop-fence-summary small">
      <span className="muted">{t(METHOD_SHORT[deal.method])}</span>
      {deal.contactName ? <span>{t('via {contact} (Loyalty {n})', { contact: deal.contactName, n: deal.loyalty ?? 0 })}</span> : null}
      {s ? (
        <span title={t('Extended Etiquette + Charisma [Social] (threshold {n}), interval {time}', { n: s.threshold, time: durText(s.intervalHours) })}>
          {t('Search: {hits}/{n} hits in {k} interval(s)', { hits: total, n: s.threshold, k: s.rolls.length })}
          {s.foundHours ? ` · ${t('buyer found after {time}', { time: durText(s.foundHours) })}` : ''}
        </span>
      ) : null}
      {deal.buyers > 1 ? <span className="faint">{t('buyer #{n}', { n: deal.buyers })}</span> : null}
      {h ? (
        <span title={t('Opposed Negotiation + Charisma [Social]: {hits} vs {buyer} ({pool} dice, limit {limit})', { hits: h.hits, buyer: buyerName(h.buyer, h.buyerRating), pool: h.buyerPool, limit: h.buyerLimit })}>
          {t('Haggle: {hits} vs {opp} ({net} net)', { hits: h.hits, opp: h.buyerHits, net: h.net > 0 ? `+${h.net}` : h.net })}
        </span>
      ) : null}
      {deal.pct !== undefined && deal.pct !== null ? <strong className="mono">{t('{pct} % of {value} = {offer}', { pct: deal.pct, value: nuyen(deal.value), offer: nuyen(deal.offer) })}</strong> : null}
      {deal.pct === null ? <span className="cyan">{t('value set by the GM')}</span> : null}
      {(deal.flags || []).map((f) => (
        <Badge key={f} color={FLAG_COLOR[f] || 'dim'}>
          {FLAG_LABEL[f] ? t(FLAG_LABEL[f]) : f}
        </Badge>
      ))}
    </div>
  );
}

const buyerName = (name: string | undefined, rating: number | undefined) => name || t('buyer (PR {n})', { n: rating ?? '?' });

/** Fence actions of one deal (owner or GM). */
function DealCard({ deal, actor, isGM }: { deal: FenceDeal; actor: Actor; isGM: boolean }) {
  const [account, setAccount] = useAccount(actor);
  const [barter, setBarter] = useState('');
  const [busy, setBusy] = useState(false);
  const [edge, setEdge] = useState(false);
  const [buyer, setBuyer] = useState(deal.buyerName || '');
  const act = async (type: string, payload: object, done?: (r: Record<string, unknown>) => void) => {
    setBusy(true);
    try {
      const r = await send<Record<string, unknown>>(type, { dealId: deal.id, ...payload });
      done?.(r || {});
    } catch {}
    setBusy(false);
  };
  const hot = deal.items.some((l) => l.hot);
  const accept = async () => {
    if (hot && account !== 'cash' && !(await confirmAction(t('Hot goods paid into a SIN account leave a trail. Accept anyway?')))) return;
    act('shop/fenceAccept', { account, ...(deal.method === 'barter' ? { barter } : {}) }, () => toast(t('Deal sent to the GM'), 'info'));
  };
  const st = STATUS[deal.status] || { label: deal.status, color: 'dim' };
  return (
    <div className={'card shop-order shop-fence' + (ACTIVE.has(deal.status) ? ' pending' : '')}>
      <div className="spread row wrap">
        <div className="row wrap gap-s">
          <Badge color={st.color}>{t(st.label)}</Badge>
          <span className="faint small">{timeAgo(deal.ts)}</span>
        </div>
        {(ACTIVE.has(deal.status) || deal.status === 'failed') && (
          <Button small variant="ghost" disabled={busy} onClick={async () => (await confirmAction(t('Drop this deal?'))) && act('shop/fenceCancel', {})}>
            {deal.status === 'failed' ? t('Close') : t('Cancel')}
          </Button>
        )}
      </div>
      <ul className="shop-order-lines">
        {deal.items.map((l) => (
          <li key={l.itemId}>
            <span className="grow">
              {itemLabel(l)}
              {l.qty > 1 ? <span className="muted"> ×{l.qty}</span> : null}
              {l.lootFrom ? <span className="faint"> · {t('taken from {name}', { name: l.lootFrom })}</span> : null}
            </span>
            {l.hot ? <Badge color="red">{t('hot')}</Badge> : null}
            {l.legality === 'F' ? <Badge color="red">F</Badge> : l.legality === 'R' ? <Badge color="amber">R</Badge> : null}
            {l.avail ? <span className="faint small mono">{t('A{n}', { n: l.avail })}</span> : null}
            <span className="mono small">{l.value === null ? '?' : nuyen(l.value * l.qty)}</span>
          </li>
        ))}
      </ul>
      <FenceSummary deal={deal} />
      {deal.status === 'failed' && <div className="small red">{t('Critical glitch: no buyer — and maybe unwanted attention. Start over with another deal.')}</div>}
      {deal.status === 'searching' && (
        <div className="row wrap gap-s shop-order-foot">
          <Toggle value={edge} onChange={setEdge} label={t('Push the Limit (Edge)')} />
          <Button small variant="primary" disabled={busy} onClick={() => act('shop/fenceSearch', { explode: edge }, (r) => (r.status === 'found' ? toast(t('Buyer found'), 'success') : r.status === 'failed' ? toast(t('Critical glitch: the search fails'), 'warn') : undefined))}>
            {t('Look for a buyer ({time})', { time: durText(deal.search?.intervalHours) })}
          </Button>
        </div>
      )}
      {deal.status === 'found' && (
        <div className="row wrap gap-s shop-order-foot">
          <Toggle value={edge} onChange={setEdge} label={t('Push the Limit (Edge)')} />
          <Button small variant="primary" disabled={busy} onClick={() => act('shop/fenceHaggle', { explode: edge })}>
            {t('Haggle')}
          </Button>
        </div>
      )}
      {isGM && (deal.status === 'searching' || deal.status === 'found') && (
        <div className="row wrap gap-s shop-order-foot">
          <span className="small muted">{t('Buyer')}</span>
          <TextInput className="grow" value={buyer} onChange={(v) => { setBuyer(v); act('shop/fenceBuyer', { name: v, rating: deal.buyerRating ?? null }); }} placeholder={t('NPC or bestiary name (empty = default buyer)')} />
          <span className="small muted">{t('PR')}</span>
          <NumberInput small value={deal.buyerRating ?? 3} min={0} max={12} onChange={(v) => act('shop/fenceBuyer', { name: deal.buyerName || '', rating: v })} />
        </div>
      )}
      {deal.status === 'offer' && (
        <div className="row wrap gap-s shop-order-foot">
          {deal.method === 'barter' && <TextInput className="grow" live value={barter} onChange={setBarter} placeholder={t('What do you want from {contact}?', { contact: deal.contactName || '?' })} />}
          <AccountSelect actor={actor} value={account} onChange={setAccount} />
          <Button small variant="primary" disabled={busy || (deal.method === 'barter' && !barter.trim())} onClick={accept}>
            {deal.method === 'barter' ? t('Offer the barter') : t('Accept {offer}', { offer: nuyen(deal.offer) })}
          </Button>
          {deal.method === 'fence' && (
            <Button small disabled={busy} onClick={() => act('shop/fenceWalk', {})} title={t('Turn the offer down and look for another buyer')}>
              {t('Walk away')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

interface FenceProps {
  game: GameView;
  actor: Actor | null;
  catalog: ShopCatalog | null;
  /** Item picked from the inventory (« Fence… »). */
  preset?: { list: string; itemId: string } | null;
}

export default function Fence({ game, actor, catalog, preset }: FenceProps) {
  const isGM = game.me.role === 'gm';
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [method, setMethod] = useState<FenceMethod>('fence');
  const [contactId, setContactId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!preset?.itemId) return;
    setPicked({ [`${preset.list}:${preset.itemId}`]: 0 });
    setUI({ fencePreset: null }); // picked once
  }, [preset?.itemId]);
  const deals = useMemo(() => (game.shop?.fences || []).filter((d) => d.actorId === actor?.id).slice().sort((a, b) => b.ts - a.ts), [game.shop?.fences, actor?.id]);
  if (!actor) return <Empty>{t('No character selected.')}</Empty>;
  const busyIds = new Set([
    ...deals.filter((d) => ACTIVE.has(d.status)).flatMap((d) => d.items.map((l) => l.itemId)),
    ...(game.shop?.orders || []).filter((o) => o.status === 'pending' && o.actorId === actor.id).flatMap((o) => o.items.map((l) => l.subId || l.itemId || '')),
  ]);
  const rows = LISTS.flatMap(({ id }) =>
    ((actor[id] || []) as OwnedItem[])
      .filter((it) => !(id === 'weapons' && (it.augId || it.natural)) && !busyIds.has(it.id))
      .map((it) => ({ list: id, it, key: `${id}:${it.id}`, value: ownedValue(id, it, catalog) }))
  ).sort((a, b) => Number(!!b.it.loot) - Number(!!a.it.loot));
  const contacts = (actor.contacts || []).filter((c) => c?.id && c.name);
  const needContact = method === 'contact' || method === 'barter';
  const chosen = rows.filter((r) => picked[r.key] !== undefined);
  const open = async () => {
    setBusy(true);
    try {
      await send('shop/fence', {
        actorId: actor.id, storeId: selectedStoreId() || undefined, method, ...(needContact ? { contactId } : {}),
        items: chosen.map((r) => ({ list: r.list, itemId: r.it.id, ...(r.list === 'gear' && picked[r.key] ? { qty: picked[r.key] } : {}) })),
      });
      setPicked({});
      toast(t('Deal opened'), 'success');
    } catch {}
    setBusy(false);
  };
  const methods = (Object.keys(METHOD_LABEL) as FenceMethod[]).map((m) => ({ value: m, label: t(METHOD_LABEL[m]) }));

  return (
    <div className="shop-fence-page grid-2">
      <Panel title={t('New deal')}>
        <div className="col gap-m">
          {!rows.length && <Empty>{t('Nothing to sell.')}</Empty>}
          <div className="shop-fence-items">
            {rows.map((r) => {
              const on = picked[r.key] !== undefined;
              const have = r.list === 'gear' ? Math.max(1, Number(r.it.qty) || 1) : 1;
              return (
                <label key={r.key} className={'row gap-s shop-fence-item' + (on ? ' on' : '')}>
                  <input type="checkbox" checked={on} onChange={(e) => setPicked((p) => { const n = { ...p }; if (e.target.checked) n[r.key] = 0; else delete n[r.key]; return n; })} />
                  <span className="grow">
                    {itemLabel(r.it)}
                    {r.it.loot ? <span className="faint small"> · {t('taken from {name}', { name: r.it.loot.from })}</span> : null}
                  </span>
                  {r.it.loot?.hot ? <Badge color="red">{t('hot')}</Badge> : null}
                  {on && have > 1 ? <NumberInput small value={picked[r.key] || have} min={1} max={have} onChange={(v) => setPicked((p) => ({ ...p, [r.key]: v }))} /> : have > 1 ? <span className="muted small">×{have}</span> : null}
                  <span className="mono small">{r.value === null ? '?' : nuyen(r.value * (picked[r.key] || have))}</span>
                </label>
              );
            })}
          </div>
          <Select value={method} onChange={(v) => setMethod(v as FenceMethod)} options={methods} />
          <div className="faint small">{t(METHOD_HINT[method])}</div>
          {needContact && (
            <Select
              value={contactId}
              onChange={setContactId}
              options={[{ value: '', label: t('Choose a contact') }, ...contacts.map((c) => ({ value: c.id, label: t('{name} (Loyalty {n})', { name: c.name, n: c.loyalty ?? 0 }) }))]}
            />
          )}
          <div className="row spread">
            <Button small variant="ghost" onClick={() => openSheet(actor.id)}>
              {t('Open the sheet')}
            </Button>
            <Button variant="primary" disabled={busy || !chosen.length || (needContact && !contactId)} onClick={open}>
              {t('Open the deal')}
            </Button>
          </div>
        </div>
      </Panel>
      <div className="col gap-m">
        <div className="section-title">{t('Deals ({n})', { n: deals.filter((d) => ACTIVE.has(d.status)).length })}</div>
        {!deals.length && <Empty>{t('No deal yet.')}</Empty>}
        {deals.slice(0, 40).map((d) => (
          <DealCard key={d.id} deal={d} actor={actor} isGM={isGM} />
        ))}
      </div>
    </div>
  );
}
