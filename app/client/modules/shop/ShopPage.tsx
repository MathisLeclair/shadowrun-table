// Shop tab (registry: shop/ShopPage.js). Players: storefront, weapon customization, cart, inventory/resale, orders.
// GM: same storefront for any PC (sell / give), approval queue, specials editor, settings.
import { useEffect, useRef, useState } from 'react';
import './shop.css';
import { Button, Tabs, Select, Badge, Empty, promptText } from '../../lib/ui.tsx';
import { useServerEvent, type GameProps } from '../../lib/net.ts';
import { toast, useUI, setUI } from '../../lib/ui-store.ts';
import { t, tIfKnown } from '../../lib/i18n.ts';
import { send } from '../../lib/net.ts';
import { useShopCatalog, useCart, useShopActors, nuyen, useStore, setStoreId, isStreet, closedText, STREET_ID } from './common.tsx';
import { pricedCart, cartDeals } from './Cart.tsx';
import Storefront from './Storefront.tsx';
import Cart from './Cart.tsx';
import Inventory from './Inventory.tsx';
import Customize from './Customize.tsx';
import Garage from './Garage.tsx';
import Orders from './Orders.tsx';
import { SettingsPanel, SpecialsPanel } from './GmPanels.tsx';
import Loot from './Loot.tsx';
import Fence from './Fence.tsx';

// Remember tab & selected actor across tab switches.
const memo: { tab: string; actorId: string | null } = { tab: 'store', actorId: null };

export default function ShopPage({ game }: GameProps) {
  const isGM = game.me.role === 'gm';
  const catalog = useShopCatalog();
  const actors = useShopActors(game);
  const [tab, setTabRaw] = useState(memo.tab);
  const [actorId, setActorRaw] = useState(memo.actorId);
  const [cartOpen, setCartOpen] = useState(false);
  const store = useStore(game);
  const stores = game.shop?.stores || [];
  // Keep the selection on a shop this user sees (a removed / hidden one falls back to the street); a shop just created
  // is selected once it arrives in the state.
  const created = useRef<string | null>(null);
  useEffect(() => {
    if (created.current) {
      if (!stores.some((st) => st.id === created.current)) return;
      setStoreId(created.current);
      created.current = null;
    } else if (store) setStoreId(store.id);
  }, [store?.id, stores.length]);
  const newStore = async () => {
    const name = await promptText(t('Name of the new shop'), '');
    if (!name?.trim()) return;
    try {
      const r = await send<{ id: string }>('shop/createStore', { name });
      if (r?.id) {
        created.current = r.id;
        if (stores.some((st) => st.id === r.id)) setStoreId(r.id);
      }
      setTab('settings');
      toast(t('Shop « {name} » created: open the sections it sells in Settings, add its deals', { name: name.trim() }), 'success');
    } catch {}
  };
  const setTab = (id: string) => {
    memo.tab = id;
    setTabRaw(id);
  };
  const setActor = (id: string | null) => {
    memo.actorId = id;
    setActorRaw(id);
  };

  // Another screen asked for a tab (« Loot… » on an NPC, « Fence… » on an item): show it once.
  const ui = useUI();
  useEffect(() => {
    if (!ui.shopTab) return;
    setTab(ui.shopTab);
    if (ui.shopActorId) setActor(ui.shopActorId);
    setUI({ shopTab: null, shopActorId: null });
  }, [ui.shopTab]);

  // Default / fallback actor.
  useEffect(() => {
    if (!actors.some((a) => a.id === actorId)) setActor(actors[0]?.id || null);
  }, [actors, actorId]);

  useServerEvent(
    'shop:resolved',
    (d: { status?: string; note?: string } | undefined) => {
      if (isGM) return;
      if (d?.status === 'approved') toast(d.note ? t('Order approved — « {note} »', { note: d.note }) : t('Order approved'), 'success', 5000);
      else if (d?.status === 'denied') toast(d.note ? t('Order denied — « {note} »', { note: d.note }) : t('Order denied'), 'warn', 6000);
    },
    [isGM]
  );

  const actor = actors.find((a) => a.id === actorId) || null;
  const lines = useCart(actor?.id);
  const cartPriced = catalog ? pricedCart(lines, catalog, game, actor) : [];
  const cartTotal = cartPriced.reduce((s, p) => s + p.total, 0) - cartDeals(cartPriced, game, actor?.id).off;
  const orders = game.shop?.orders || [];
  const pending = orders.filter((o) => o.status === 'pending').length + (game.shop?.trades || []).filter((d) => d.status === 'offered' && (isGM || d.actorId === actor?.id)).length;
  // Expenses asked of the GM, not yet answered: held on the balance (server checkFunds).
  const held = orders.filter((o) => o.kind === 'expense' && o.status === 'pending' && o.actorId === actor?.id).reduce((s, o) => s + (Number(o.total) || 0), 0);

  if (!game.shop) return <div className="page"><Empty>{t('Shop module unavailable.')}</Empty></div>;
  if (!store) return <div className="page"><Empty>{t('No shop for your runners right now.')}</Empty></div>;
  if (!isGM && !actors.length) {
    return (
      <div className="page">
        <Empty>{t('You don’t have a character yet: ask the GM to assign you one to go shopping.')}</Empty>
      </div>
    );
  }

  const tabs = isGM
    ? [
        { id: 'store', label: t('Catalog') },
        { id: 'customize', label: t('Customize weapons') },
        { id: 'garage', label: t('Garage') },
        { id: 'inventory', label: t('PC inventory') },
        { id: 'orders', label: t('Orders'), badge: pending || null },
        { id: 'loot', label: t('Loot'), badge: (game.loot?.pools || []).length || null },
        { id: 'fence', label: t('Fence') },
        ...(isStreet(store) ? [] : [{ id: 'specials', label: t('{shop}’s deals', { shop: store.name }), badge: store.specials.length || null }]),
        { id: 'settings', label: t('Settings') },
      ]
    : [
        { id: 'store', label: t('Catalog') },
        { id: 'customize', label: t('Customize weapons') },
        { id: 'garage', label: t('Garage') },
        { id: 'inventory', label: t('My inventory') },
        { id: 'orders', label: t('My orders'), badge: pending || null },
        ...((game.loot?.pools || []).length ? [{ id: 'loot', label: t('Loot'), badge: (game.loot?.pools || []).length }] : []),
        { id: 'fence', label: t('Fence') },
      ];
  const current = tabs.some((x) => x.id === tab) ? tab : 'store';

  return (
    <div className="page shop-page">
      <div className="page-title shop-title">
        <div className="row wrap">
          {stores.length || isGM ? (
            <Select
              className="shop-store-select"
              value={store.id}
              onChange={setStoreId}
              title={t('Where to shop: the street (any source, your contacts) or a shop')}
              options={[
                { value: STREET_ID, label: game.shop?.street?.open === false ? `${t('The street')} · ${t('Closed')}` : t('The street') },
                ...stores.map((st) => ({ value: st.id, label: st.open ? st.name : `${st.name} · ${t('Closed')}` })),
              ]}
            />
          ) : (
            <h2>{t('The street')}</h2>
          )}
          {isGM && (
            <Button small variant="ghost" onClick={newStore} title={t('A new shop: its deals and the sections you open')}>
              {t('+ Shop')}
            </Button>
          )}
          <span className="muted small shop-fixer">
            {!store.open
              ? closedText(store)
              : isStreet(store)
                ? t('No shop: find what you need yourself or through a contact (availability test), then buy it.')
                : store.tagline
                  ? tIfKnown(store.tagline)
                  : ''}
          </span>
          {!store.open && <Badge color="red">{t('Closed')}</Badge>}
          {isGM && (store.forActorIds || []).length > 0 && <Badge color="magenta">{t('For {names}', { names: (store.forActorIds || []).map((id) => game.actors?.[id]?.name || '?').join(', ') })}</Badge>}
          {isGM && store.markup ? <Badge color="amber">{t('Markup {pct}%', { pct: `${store.markup > 0 ? '+' : ''}${store.markup}` })}</Badge> : null}
        </div>
        <div className="row wrap shop-title-right">
          {(isGM || actors.length > 1) && (
            <Select
              className="shop-actor-select"
              value={actorId || ''}
              onChange={setActor}
              options={actors.length ? actors.map((a) => ({ value: a.id, label: `${a.name} — ${nuyen(a.nuyen)}` })) : [{ value: '', label: t('No PC') }]}
            />
          )}
          {actor && !(isGM || actors.length > 1) && (
            <span className="shop-wallet-inline">
              <strong>{actor.name}</strong> <span className="mono cyan">{nuyen(actor.nuyen)}</span>
            </span>
          )}
          {actor && (isGM || actors.length > 1) && <span className="mono cyan shop-wallet-inline">{nuyen(actor.nuyen)}</span>}
          {actor && held > 0 && (
            <span className="small amber" title={t('Expenses waiting for the GM: held, they cannot be spent twice')}>
              {t('−{cost} held', { cost: nuyen(held) })}
            </span>
          )}
          <Button variant={lines.length ? 'primary' : 'default'} disabled={!actor || !catalog} onClick={() => setCartOpen(true)}>
            {t('Cart')}
            {lines.length ? (
              <>
                {' '}
                <span className="shop-cart-count">{lines.reduce((s, l) => s + (Number(l.qty) || 0), 0)}</span> · {nuyen(cartTotal)}
              </>
            ) : (
              ''
            )}
          </Button>
        </div>
      </div>

      <Tabs className="shop-tabs" tabs={tabs} value={current} onChange={setTab} />

      <div className="shop-body">
        {current === 'store' && <Storefront key={store.id} game={game} actor={actor} catalog={catalog} />}
        {current === 'customize' && <Customize game={game} actor={actor} catalog={catalog} />}
        {current === 'garage' && <Garage game={game} actor={actor} catalog={catalog} />}
        {current === 'inventory' && <Inventory game={game} actor={actor} catalog={catalog} />}
        {current === 'orders' && <Orders game={game} actor={actor} />}
        {current === 'loot' && <Loot game={game} catalog={catalog} poolId={ui.lootPoolId || null} />}
        {current === 'fence' && <Fence game={game} actor={actor} catalog={catalog} preset={ui.fencePreset || null} />}
        {current === 'specials' && isGM && <SpecialsPanel game={game} />}
        {current === 'settings' && isGM && <SettingsPanel game={game} />}
      </div>

      {cartOpen && actor && <Cart game={game} actor={actor} catalog={catalog} lines={lines} onClose={() => setCartOpen(false)} />}
    </div>
  );
}
