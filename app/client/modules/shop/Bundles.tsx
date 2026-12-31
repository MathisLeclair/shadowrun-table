// Bundles (#174, server shop/saveBundle · removeBundle · buyBundle): several items sold together at a fixed price or a
// percentage off their sum. Cards in the shop's deals (one click; GM approval as for a cart), the GM's editor (from the cart or a card).
import { useState } from 'react';
import { Badge, Button, IconButton, Modal, NumberInput, Select, TextInput, Toggle, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';
import { nuyen, currentStore, selectedStoreId, storedCatalogName } from './common.tsx';
import { pricedCart } from './Cart.tsx';
import { AccountSelect, useAccount } from '../sheet/bank.tsx';
import type { Actor, GameView, ShopBundle, ShopBundleItem } from '../../../shared/types.ts';
import type { CartLine, ShopCatalog } from './types.ts';

/** Bundle items as cart lines (to price them like a cart). */
const asLines = (items: ShopBundleItem[]): CartLine[] => items.map((x) => ({ ref: x.ref, qty: x.qty, name: x.name || '', ...(x.rating ? { rating: x.rating } : {}), ...(x.grade ? { grade: x.grade } : {}) }) as CartLine);

/** Sum of the items' shop prices, and the bundle price (same rule as the server's bundlePrice). */
export function bundleQuote(b: Pick<ShopBundle, 'items' | 'price'>, catalog: ShopCatalog | null, game: GameView, actor: Actor | null): { sum: number; price: number; missing: boolean } {
  const priced = pricedCart(asLines(b.items), catalog, game, actor);
  const sum = priced.reduce((s, p) => s + p.total, 0);
  const price = b.price.kind === 'percent' ? Math.max(0, Math.round((sum * (100 - b.price.value)) / 100)) : Math.max(0, Math.round(b.price.value));
  return { sum, price, missing: priced.some((p) => p.missing) };
}

const priceLabel = (b: Pick<ShopBundle, 'price'>) => (b.price.kind === 'percent' ? t('−{n} % on the lot', { n: b.price.value }) : t('fixed price'));

interface CardProps {
  game: GameView;
  actor: Actor | null;
  catalog: ShopCatalog | null;
  bundle: ShopBundle;
  onEdit: (b: ShopBundle) => void;
}

export function BundleCard({ game, actor, catalog, bundle, onEdit }: CardProps) {
  const isGM = game.me.role === 'gm';
  const [account, setAccount] = useAccount(actor);
  const [busy, setBusy] = useState(false);
  const q = bundleQuote(bundle, catalog, game, actor);
  const soldOut = bundle.stock !== null && bundle.stock < 1;
  const tooPoor = (Number(actor?.nuyen) || 0) < q.price;
  const buy = async () => {
    if (!actor) return;
    if (!(await confirmAction(t('Buy « {name} » for {cost}?', { name: bundle.name, cost: nuyen(q.price) })))) return;
    setBusy(true);
    try {
      const r = await send<{ status: string; total: number }>('shop/buyBundle', { actorId: actor.id, bundleId: bundle.id, account });
      if (r?.status === 'pending') toast(t('Order sent to {shop} — awaiting GM approval', { shop: currentStore(game)?.name || '' }), 'info', 4500);
      else toast(t('Purchase done: {cost}', { cost: nuyen(r?.total ?? q.price) }), 'success');
    } catch {}
    setBusy(false);
  };
  const remove = async () => {
    if (!(await confirmAction(t('Delete the bundle « {name} »?', { name: bundle.name })))) return;
    try {
      await send('shop/removeBundle', { id: bundle.id });
    } catch {}
  };
  return (
    <div className={'card shop-special shop-bundle' + (bundle.hidden ? ' draft' : '')}>
      <div className="spread row">
        <h4>📦 {bundle.name}</h4>
        <span className="row gap-s">
          {bundle.hidden && <Badge color="amber">{t('Hidden')}</Badge>}
          {isGM && <IconButton icon="✎" title={t('Edit')} onClick={() => onEdit(bundle)} />}
          {isGM && <IconButton icon="✕" title={t('Delete')} onClick={remove} />}
        </span>
      </div>
      <ul className="shop-bundle-items small">
        {bundle.items.map((x, i) => (
          <li key={i}>
            {storedCatalogName(x.name, catalog?.byId.get(x.ref))}
            {x.qty > 1 ? <span className="muted"> ×{x.qty}</span> : null}
            {x.rating ? <span className="muted"> {t('rtg {n}', { n: x.rating })}</span> : null}
          </li>
        ))}
      </ul>
      {bundle.notes && <p className="shop-special-notes">{bundle.notes}</p>}
      <div className="row wrap gap-s small">
        <Badge>{priceLabel(bundle)}</Badge>
        {bundle.stock === null ? null : soldOut ? <Badge color="red">{t('Sold out')}</Badge> : <span className="muted">{t('{n} in stock', { n: bundle.stock })}</span>}
      </div>
      <div className="spread row wrap gap-s">
        <div>
          {q.sum > q.price ? <span className="shop-old-price">{nuyen(q.sum)}</span> : null}
          <span className="shop-price">{nuyen(q.price)}</span>
        </div>
        <span className="row gap-s">
          {q.price > 0 && <AccountSelect actor={actor} value={account} onChange={setAccount} label={false} />}
          <Button small variant="primary" disabled={busy || !actor || soldOut || q.missing || tooPoor || (!isGM && !currentStore(game)?.open)} title={tooPoor ? t('Insufficient funds.') : ''} onClick={buy}>
            {isGM ? t('Sell to the PC — {cost}', { cost: nuyen(q.price) }) : t('Buy — {cost}', { cost: nuyen(q.price) })}
          </Button>
        </span>
      </div>
    </div>
  );
}

interface EditorProps {
  game: GameView;
  actor: Actor | null;
  catalog: ShopCatalog | null;
  /** An existing bundle, or a new one from the cart (no id). */
  bundle: Partial<ShopBundle> & { items: ShopBundleItem[] };
  onClose: () => void;
  onSaved?: () => void;
}

/** GM: name, contents (quantities), price (fixed or % off), stock, hidden. */
export function BundleEditor({ game, actor, catalog, bundle, onClose, onSaved }: EditorProps) {
  const [name, setName] = useState(bundle.name || '');
  const [notes, setNotes] = useState(bundle.notes || '');
  const [items, setItems] = useState<ShopBundleItem[]>(bundle.items);
  const [kind, setKind] = useState<'fixed' | 'percent'>(bundle.price?.kind || 'percent');
  const [value, setValue] = useState<number>(bundle.price?.value ?? 10);
  const [stock, setStock] = useState<string>(bundle.stock === null || bundle.stock === undefined ? '' : String(bundle.stock));
  const [hidden, setHidden] = useState(!!bundle.hidden);
  const [busy, setBusy] = useState(false);
  const q = bundleQuote({ items, price: { kind, value } }, catalog, game, actor);
  const save = async () => {
    setBusy(true);
    try {
      await send('shop/saveBundle', {
        storeId: selectedStoreId() || undefined,
        bundle: { ...(bundle.id ? { id: bundle.id } : {}), name, notes, items, price: { kind, value }, stock: stock.trim() === '' ? null : Number(stock), hidden, forActorIds: bundle.forActorIds },
      });
      toast(t('Bundle saved'), 'success');
      onSaved?.();
      onClose();
    } catch {}
    setBusy(false);
  };
  return (
    <Modal
      title={bundle.id ? t('Edit the bundle') : t('New bundle')}
      onClose={onClose}
      width={560}
      actions={
        <Button variant="primary" disabled={busy || items.length < 2 || !name.trim()} onClick={save}>
          {t('Save')}
        </Button>
      }
    >
      <div className="col gap-s">
        <TextInput live value={name} onChange={setName} placeholder={t('Name: « Street samurai starter kit »…')} maxLength={120} />
        <div className="section-title">{t('Contents')}</div>
        {items.length < 2 && <div className="small amber">{t('A bundle needs at least two items.')}</div>}
        {items.map((x, i) => (
          <div key={i} className="row gap-s small">
            <span className="grow">{storedCatalogName(x.name, catalog?.byId.get(x.ref))}</span>
            <NumberInput value={x.qty} min={1} max={999} onChange={(v: number) => setItems(items.map((y, j) => (j === i ? { ...y, qty: v } : y)))} />
            <IconButton icon="✕" title={t('Remove')} onClick={() => setItems(items.filter((_, j) => j !== i))} />
          </div>
        ))}
        <div className="row wrap gap-s">
          <Select
            value={kind}
            onChange={(v) => {
              setKind(v as 'fixed' | 'percent');
              setValue(v === 'percent' ? 10 : q.price);
            }}
            options={[
              { value: 'percent', label: t('% off the sum') },
              { value: 'fixed', label: t('Fixed price') },
            ]}
          />
          <NumberInput value={value} min={kind === 'percent' ? 1 : 0} max={kind === 'percent' ? 99 : 100000000} onChange={setValue} />
          <span className="small muted">{t('Sum {sum} → bundle {price}', { sum: nuyen(q.sum), price: nuyen(q.price) })}</span>
        </div>
        <label className="row gap-s small">
          {t('Stock')}
          <input className="input shop-qty-input" type="number" min="0" value={stock} placeholder="∞" onChange={(e) => setStock(e.target.value)} />
          <span className="faint">{t('empty = unlimited')}</span>
        </label>
        <Toggle value={hidden} onChange={setHidden} label={t('Hidden from players')} />
        <TextInput live multiline rows={2} value={notes} onChange={setNotes} placeholder={t('Description (optional)')} maxLength={1000} />
      </div>
    </Modal>
  );
}

/** Cart lines a bundle can hold (no upgrade with a target item). */
export const bundleItemsFromCart = (lines: CartLine[]): ShopBundleItem[] =>
  lines.filter((l) => !l.target && !l.mount).map((l) => ({ ref: l.ref, qty: Number(l.qty) || 1, name: l.name || '', ...(l.rating ? { rating: l.rating } : {}), ...(l.grade ? { grade: l.grade as ShopBundleItem['grade'] } : {}) }));
