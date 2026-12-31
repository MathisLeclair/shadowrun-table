// GM deals on a runner's cart (shop.discounts): the list under the cart lines, the GM's form to add one, remove buttons.
import { useState } from 'react';
import { Button, IconButton, NumberInput, Select, TextInput, Badge } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { nuyen, storedCatalogName } from './common.tsx';
import type { GameView, ShopDiscount } from '../../../shared/types.ts';
import type { PricedLine, ShopCatalog } from './types.ts';

/** Open deals of a runner (the ones the next purchase can use). */
export const openDeals = (game: GameView, actorId: string | undefined): ShopDiscount[] =>
  (game.shop?.discounts || []).filter((d) => d.actorId === actorId && d.status === 'open');

/** « −10 % » / « −500¥ ». */
const dealValue = (d: Pick<ShopDiscount, 'kind' | 'value'>): string => (d.kind === 'percent' ? `−${d.value} %` : `−${nuyen(d.value)}`);

interface CartDealsProps {
  game: GameView;
  actorId: string;
  priced: PricedLine[];
  catalog: ShopCatalog | null;
  /** Nuyen each deal takes off this cart (applyDiscounts), by deal id. */
  applied: Map<string, number>;
}

export default function CartDeals({ game, actorId, priced, catalog, applied }: CartDealsProps) {
  const isGM = game.me.role === 'gm';
  const deals = openDeals(game, actorId);
  const [kind, setKind] = useState<ShopDiscount['kind']>('percent');
  const [value, setValue] = useState(10);
  const [scope, setScope] = useState('cart');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  if (!isGM && !deals.length) return null;

  // Items of the cart a deal can target (one option per item, whatever its quantity or lines).
  const items = new Map<string, string>();
  for (const p of priced) if (!p.missing && p.entry) items.set(p.line.ref, p.entry.name || p.line.name || p.line.ref);
  const target = scope !== 'cart' && items.has(scope) ? scope : 'cart';

  const add = async () => {
    setBusy(true);
    try {
      await send('shop/addDiscount', { actorId, scope: target === 'cart' ? 'cart' : 'item', ...(target === 'cart' ? {} : { ref: target }), kind, value, label });
      setLabel('');
    } catch {}
    setBusy(false);
  };

  return (
    <div className="shop-deals">
      <div className="shop-deals-title small">{t('Deals')}</div>
      {deals.map((d) => {
        const off = applied.get(d.id) || 0;
        return (
          <div className="shop-deal row gap-s" key={d.id}>
            <Badge color="green">{dealValue(d)}</Badge>
            <div className="grow small">
              <span>{d.scope === 'item' ? t('on {item}', { item: storedCatalogName(d.itemName, catalog?.byId.get(d.ref || '')) || d.ref || '?' }) : t('on the whole cart')}</span>
              {d.label ? <span className="muted"> — « {d.label} »</span> : null}
              <div className={off ? 'green' : 'faint'}>{off ? t('Saves {cost} on this cart', { cost: nuyen(off) }) : d.scope === 'item' ? t('Not in the cart: kept for later') : t('Nothing to discount yet')}</div>
            </div>
            {isGM && <IconButton icon="✕" title={t('Withdraw the deal')} onClick={() => send('shop/removeDiscount', { id: d.id }).catch(() => {})} />}
          </div>
        );
      })}
      {!isGM && <div className="faint small">{t('One-time: used by your next purchase it applies to.')}</div>}
      {isGM && (
        <div className="shop-deal-form row wrap gap-s">
          <Select
            value={kind}
            onChange={setKind}
            options={[
              { value: 'percent', label: t('% off') },
              { value: 'amount', label: t('¥ off') },
            ]}
          />
          <NumberInput small value={value} min={1} max={kind === 'percent' ? 100 : 100000000} step={kind === 'percent' ? 5 : 100} onChange={setValue} />
          <Select
            value={target}
            onChange={setScope}
            options={[{ value: 'cart', label: t('Whole cart') }, ...[...items].map(([ref, name]) => ({ value: ref, label: name }))]}
          />
          <TextInput live className="grow" value={label} onChange={setLabel} placeholder={t('Label (optional)')} maxLength={80} />
          <Button small variant="accent" disabled={busy || value < 1 || (kind === 'percent' && value > 100)} onClick={add}>
            {t('Add the deal')}
          </Button>
          <div className="faint small">{t('The runner sees it in their cart. One-time: used by their next purchase it applies to.')}</div>
        </div>
      )}
    </div>
  );
}
