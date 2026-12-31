// « Loot » tab (issue #105). GM: pools opened from NPCs (token / initiative / sheet « Loot… »), edited (quantities, hot
// goods, catalog or custom items, nuyen, more bodies), handed to a runner (into a bag, nuyen into an account) or put on
// the party table; players claim lines of a shared pool and the GM confirms the split. Server: server/modules/41-loot.ts.
import { useMemo, useState } from 'react';
import { Button, Badge, Empty, Panel, Select, TextInput, NumberInput, Toggle, SearchBox, IconButton, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast, setUI, openSheet } from '../../lib/ui-store.ts';
import { openLoot } from './loot-open.ts';
import { t, tk } from '../../lib/i18n.ts';
import { fold } from './rules.ts';
import { nuyen, ownedValue, timeAgo, useShopActors } from './common.tsx';
import { AccountSelect, useAccount } from '../sheet/bank.tsx';
import { itemLabel } from '../sheet/common.tsx';
import type { Actor, GameView, LootLine, LootList, LootPool } from '../../../shared/types.ts';
import type { OwnedItem, ShopCatalog } from './types.ts';

const LIST_LABEL: Record<LootList, string> = { weapons: tk('Weapon'), armor: tk('pl::Armor'), gear: tk('Gear'), vehicles: tk('Vehicle') };
const LOOT_FILES = new Set(['weapons', 'armor', 'gear', 'vehicles', 'programs']);

const stackable = (l: LootLine) => l.kind === 'nuyen' || l.list === 'gear' || (l.list === 'weapons' && l.item && 'qty' in l.item && l.item.qty !== undefined);
const lineName = (l: LootLine) => (l.kind === 'nuyen' ? t('Nuyen') : itemLabel(l.item) || '?');

/** Listed value of a line (for the GM's eye: what it is worth before fencing). */
function lineValue(l: LootLine, catalog: ShopCatalog | null): number | null {
  if (l.kind === 'nuyen') return l.qty;
  if (!l.item || !l.list) return null;
  const v = ownedValue(l.list, l.item as unknown as OwnedItem, catalog);
  return v === null ? null : Math.round(v * l.qty);
}

function AddPanel({ game, pool, catalog }: { game: GameView; pool: LootPool; catalog: ShopCatalog | null }) {
  const [q, setQ] = useState('');
  const [hot, setHot] = useState(false);
  const [custom, setCustom] = useState({ name: '', list: 'gear' as LootList, value: 0, avail: '', qty: 1 });
  const [cash, setCash] = useState(0);
  const [body, setBody] = useState('');
  const add = async (payload: object, ok = t('Added to the pool')) => {
    try {
      await send('loot/addLine', { poolId: pool.id, hot, ...payload });
      toast(ok, 'success');
    } catch {}
  };
  const results = useMemo(() => {
    const k = fold(q);
    if (!catalog || k.length < 2) return [];
    return catalog.entries.filter((e) => e.item && LOOT_FILES.has(e.file) && e.search.includes(k)).slice(0, 12);
  }, [q, catalog]);
  const npcs = Object.values(game.actors || {}).filter((a): a is Actor => a.type === 'npc' && 'attributes' in a && !pool.sourceActorIds.includes(a.id));
  return (
    <Panel title={t('Add to the pool')}>
      <div className="col gap-m">
        <Toggle value={hot} onChange={setHot} label={t('Hot goods (corp-issued, serial-tagged…): fence only')} />
        <SearchBox value={q} onChange={setQ} placeholder={t('Search the catalog…')} />
        {results.map((e) => (
          <div key={e.ref} className="row gap-s shop-loot-result">
            <span className="grow small">
              {e.name} <span className="faint">{e.category}</span>
            </span>
            <Button small onClick={() => add({ ref: e.ref, ...(e.item?.rating ? { rating: e.item.rating.min } : {}) })}>
              {t('Add')}
            </Button>
          </div>
        ))}
        <div className="section-title">{t('Custom item')}</div>
        <div className="row wrap gap-s">
          <TextInput className="grow" live value={custom.name} onChange={(v) => setCustom({ ...custom, name: v })} placeholder={t('Name')} />
          <Select value={custom.list} onChange={(v) => setCustom({ ...custom, list: v as LootList })} options={(Object.keys(LIST_LABEL) as LootList[]).map((k) => ({ value: k, label: t(LIST_LABEL[k]) }))} />
        </div>
        <div className="row wrap gap-s">
          <span className="small muted">{t('Value (¥)')}</span>
          <NumberInput small value={custom.value} min={0} max={10000000} step={50} onChange={(v) => setCustom({ ...custom, value: v })} />
          <TextInput live value={custom.avail} onChange={(v) => setCustom({ ...custom, avail: v })} placeholder={t('Avail. (8R)')} className="shop-loot-avail" />
          {custom.list === 'gear' && <NumberInput small value={custom.qty} min={1} max={999} onChange={(v) => setCustom({ ...custom, qty: v })} />}
          <Button small disabled={!custom.name.trim()} onClick={() => add({ custom }).then(() => setCustom({ ...custom, name: '' }))}>
            {t('Add')}
          </Button>
        </div>
        <div className="row wrap gap-s">
          <span className="small muted">{t('Nuyen')}</span>
          <NumberInput small value={cash} min={0} max={10000000} step={50} onChange={setCash} />
          <Button small disabled={cash < 1} onClick={() => add({ nuyen: cash })}>
            {t('Add')}
          </Button>
        </div>
        {npcs.length > 0 && (
          <div className="row wrap gap-s">
            <Select value={body} onChange={setBody} options={[{ value: '', label: t('Add another body…') }, ...npcs.map((a) => ({ value: a.id, label: a.name }))]} />
            <Button small disabled={!body} onClick={() => add({ actorIds: [body] }).then(() => setBody(''))}>
              {t('Search it')}
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

function PoolEditor({ game, pool, catalog }: { game: GameView; pool: LootPool; catalog: ShopCatalog | null }) {
  const pcs = useShopActors(game);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [qtys, setQtys] = useState<Record<string, number>>({});
  const [to, setTo] = useState('');
  const [bag, setBag] = useState('');
  const target = pcs.find((a) => a.id === to) || null;
  const [account, setAccount] = useAccount(target);
  const chosen = pool.lines.filter((l) => sel[l.id]);
  const claimed = pool.lines.filter((l) => l.claim);
  const total = pool.lines.reduce((s, l) => s + (lineValue(l, catalog) || 0), 0);
  const upd = (payload: object) => send('loot/update', { poolId: pool.id, ...payload }).catch(() => {});
  const line = (l: LootLine, payload: object) => send('loot/updateLine', { poolId: pool.id, lineId: l.id, ...payload }).catch(() => {});
  const give = async (lines: LootLine[] | null) => {
    if (!target) return;
    try {
      const partial = Object.fromEntries((lines || pool.lines).filter((l) => qtys[l.id] && qtys[l.id] < l.qty).map((l) => [l.id, qtys[l.id]]));
      await send('loot/give', { poolId: pool.id, actorId: target.id, ...(lines ? { lineIds: lines.map((l) => l.id) } : {}), qtys: partial, containerId: bag || undefined, account });
      setSel({});
      setQtys({});
      toast(t('Handed to {name}', { name: target.name }), 'success');
    } catch {}
  };
  const discard = async () => {
    if (!(await confirmAction(t('Discard this pool? Nothing is taken from the NPCs.')))) return;
    send('loot/discard', { poolId: pool.id }).then(() => setUI({ lootPoolId: null })).catch(() => {});
  };
  return (
    <div className="col gap-m">
      <Panel
        title={t('Loot pool')}
        actions={
          <Button small variant="danger" onClick={discard}>
            {t('Discard')}
          </Button>
        }
      >
        <div className="col gap-m">
          <div className="row wrap gap-s">
            <TextInput className="grow" value={pool.name} onChange={(v) => upd({ name: v })} placeholder={t('Name')} />
            <Toggle value={!!pool.shared} onChange={(v) => upd({ shared: v })} label={t('On the party table (players claim)')} />
          </div>
          {pool.sourceActorIds.length > 0 && (
            <div className="row wrap gap-s small">
              <span className="muted">{t('Searched:')}</span>
              {pool.sourceActorIds.map((id) => (
                <button key={id} className="shop-link" onClick={() => openSheet(id)}>
                  {game.actors?.[id]?.name || '?'}
                </button>
              ))}
            </div>
          )}
          <TextInput multiline rows={2} value={pool.note || ''} onChange={(v) => upd({ note: v })} placeholder={t('GM note (the NPCs’ « Loot » text): what else is on the body…')} />
          {!pool.lines.length && <Empty>{t('The pool is empty: add items, nuyen or another body.')}</Empty>}
          {pool.lines.length > 0 && (
            <table className="sr shop-loot-table">
              <thead>
                <tr>
                  <th />
                  <th>{t('Item')}</th>
                  <th>{t('Qty')}</th>
                  <th className="right">{t('Value')}</th>
                  <th>{t('hot')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pool.lines.map((l) => (
                  <tr key={l.id} className={sel[l.id] ? 'on' : ''}>
                    <td>
                      <input type="checkbox" checked={!!sel[l.id]} onChange={(e) => setSel({ ...sel, [l.id]: e.target.checked })} />
                    </td>
                    <td className="small">
                      {lineName(l)}
                      {l.list ? <span className="faint"> · {t(LIST_LABEL[l.list])}</span> : null}
                      {l.from !== pool.name ? <div className="faint">{t('taken from {name}', { name: l.from })}</div> : null}
                      {l.claim ? <div className="cyan">{t('claimed by {name}', { name: game.actors?.[l.claim.actorId]?.name || '?' })}</div> : null}
                    </td>
                    <td>
                      {stackable(l) ? (
                        <div className="row gap-s">
                          <NumberInput small value={l.qty} min={1} max={l.kind === 'nuyen' ? 10000000 : 9999} onChange={(v) => line(l, { qty: v })} />
                          {l.kind !== 'nuyen' && l.qty > 1 && (
                            <span className="row gap-s" title={t('How many to hand out (the rest stays in the pool)')}>
                              <span className="faint small">{t('give::give')}</span>
                              <NumberInput small value={qtys[l.id] || l.qty} min={1} max={l.qty} onChange={(v) => setQtys({ ...qtys, [l.id]: v })} />
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="muted small">1</span>
                      )}
                    </td>
                    <td className="num-cell small mono">{(() => { const v = lineValue(l, catalog); return v === null ? '?' : nuyen(v); })()}</td>
                    <td>{l.kind === 'item' && <input type="checkbox" checked={!!l.hot} title={t('Hot goods: fence only')} onChange={(e) => line(l, { hot: e.target.checked })} />}</td>
                    <td>
                      <IconButton icon="✕" title={t('Remove from the pool')} onClick={() => send('loot/removeLine', { poolId: pool.id, lineId: l.id }).catch(() => {})} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {pool.lines.length > 0 && <div className="right small muted">{t('Listed value: {cost}', { cost: nuyen(total) })}</div>}
        </div>
      </Panel>
      <Panel title={t('Hand out')}>
        <div className="col gap-m">
          <div className="row wrap gap-s">
            <Select value={to} onChange={(v) => { setTo(v); setBag(''); }} options={[{ value: '', label: t('To which runner?') }, ...pcs.map((a) => ({ value: a.id, label: a.name }))]} />
            {target && (target.containers || []).length > 0 && (
              <Select value={bag} onChange={setBag} options={[{ value: '', label: t('On them') }, ...(target.containers || []).map((c) => ({ value: c.id, label: c.name }))]} />
            )}
            {target && pool.lines.some((l) => l.kind === 'nuyen') && <AccountSelect actor={target} value={account} onChange={setAccount} />}
          </div>
          <div className="row wrap gap-s">
            <Button variant="primary" disabled={!target || !chosen.length} onClick={() => give(chosen)}>
              {t('Give the selection ({n})', { n: chosen.length })}
            </Button>
            <Button disabled={!target || !pool.lines.length} onClick={() => give(null)}>
              {t('Give everything')}
            </Button>
            {claimed.length > 0 && (
              <Button variant="accent" onClick={() => send('loot/confirm', { poolId: pool.id }).then(() => toast(t('Split confirmed'), 'success')).catch(() => {})}>
                {t('Confirm the claims ({n})', { n: claimed.length })}
              </Button>
            )}
          </div>
          <div className="faint small">{t('What is handed out leaves the NPC and keeps its origin; the NPC is marked as looted.')}</div>
        </div>
      </Panel>
      <AddPanel game={game} pool={pool} catalog={catalog} />
    </div>
  );
}

function PlayerPools({ game, catalog }: { game: GameView; catalog: ShopCatalog | null }) {
  const mine = useShopActors(game);
  const [who, setWho] = useState('');
  const pools = game.loot?.pools || [];
  const actorId = who || mine[0]?.id || '';
  const claim = (pool: LootPool, l: LootLine, id: string | null) => send('loot/claim', { poolId: pool.id, lineId: l.id, actorId: id }).catch(() => {});
  if (!pools.length) return <Empty>{t('Nothing on the party table.')}</Empty>;
  return (
    <div className="col gap-m">
      {mine.length > 1 && <Select value={actorId} onChange={setWho} options={mine.map((a) => ({ value: a.id, label: a.name }))} />}
      {pools.map((pool) => (
        <Panel key={pool.id} title={pool.name} actions={<span className="faint small">{timeAgo(pool.ts)}</span>}>
          <ul className="shop-order-lines">
            {pool.lines.map((l) => {
              const owner = l.claim ? game.actors?.[l.claim.actorId] : null;
              const own = !!l.claim && mine.some((a) => a.id === l.claim!.actorId);
              const v = lineValue(l, catalog);
              return (
                <li key={l.id}>
                  <span className="grow">
                    {l.kind === 'nuyen' ? nuyen(l.qty) : lineName(l)}
                    {l.kind !== 'nuyen' && l.qty > 1 ? <span className="muted"> ×{l.qty}</span> : null}
                    {l.hot ? <> <Badge color="red">{t('hot')}</Badge></> : null}
                  </span>
                  {l.kind !== 'nuyen' && <span className="mono small faint">{v === null ? '?' : nuyen(v)}</span>}
                  {owner ? <span className="small cyan">{t('claimed by {name}', { name: owner.name })}</span> : null}
                  {own ? (
                    <Button small variant="ghost" onClick={() => claim(pool, l, null)}>
                      {t('Drop')}
                    </Button>
                  ) : !l.claim && actorId ? (
                    <Button small onClick={() => claim(pool, l, actorId)}>
                      {t('Claim')}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <div className="faint small">{t('The GM confirms the split.')}</div>
        </Panel>
      ))}
    </div>
  );
}

export default function Loot({ game, catalog, poolId }: { game: GameView; catalog: ShopCatalog | null; poolId: string | null }) {
  const isGM = game.me.role === 'gm';
  const [picked, setPicked] = useState<string | null>(null);
  if (!isGM) return <PlayerPools game={game} catalog={catalog} />;
  const pools = (game.loot?.pools || []).slice().sort((a, b) => b.ts - a.ts);
  const current = pools.find((p) => p.id === (picked || poolId)) || pools[0] || null;
  return (
    <div className="shop-loot">
      <div className="col gap-s shop-loot-list">
        <Button small onClick={() => openLoot([])}>
          {t('New empty pool (stash, safe, trunk…)')}
        </Button>
        {!pools.length && <Empty>{t('No loot pool. Right-click an NPC token (or its initiative line, or its sheet) → « Loot… ».')}</Empty>}
        {pools.map((p) => (
          <button key={p.id} className={'card shop-loot-pool' + (current?.id === p.id ? ' on' : '')} onClick={() => setPicked(p.id)}>
            <strong>{p.name}</strong>
            <span className="row gap-s small">
              <span className="muted">{t('{n} line(s)', { n: p.lines.length })}</span>
              {p.shared ? <Badge color="cyan">{t('party')}</Badge> : null}
              {p.lines.some((l) => l.claim) ? <Badge color="amber">{t('claims')}</Badge> : null}
            </span>
          </button>
        ))}
      </div>
      <div className="grow">
        {current ? <PoolEditor key={current.id} game={game} pool={current} catalog={catalog} /> : null}
      </div>
    </div>
  );
}
