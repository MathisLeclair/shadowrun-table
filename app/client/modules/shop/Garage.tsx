// « Garage » shop tab: pick a vehicle, plan parts system by system, see them on the vehicle and in its stats, then send
// the work order to the cart, where they are bought like anything else (docs/modules/garage.md). What it offers follows
// the books of the table (game.shop.booksOn): the core weapon mounts always, the slots and systems of Rigger 5.0 when on.
import { useMemo, useRef, useState } from 'react';
import './garage.css';
import { Button, Empty, IconButton } from '../../lib/ui.tsx';
import { t, tk, tn, skillLabel, itemName, getLang } from '../../lib/i18n.ts';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { addToCart, AvailBadge, buyStatus, currentStore, newUid, nuyen, useCart } from './common.tsx';
import { catalogItemOf, mountText, msgText, usesR5 } from './upgrades.ts';
import { manualChoices, NO_CHANGE, vehicleModStats, vehicleVars } from './rules.ts';
import { itemLabel } from '../sheet/common.tsx';
import { ItemRef } from '../books/BookRef.tsx';
import { isDrone, mechanicSkillFor, vehicleStats } from '/shared/vehicles.ts';
import { MOUNTS, MOUNT_SIZE_LABELS, mountCode, mountFrom, vehicleMounts, weaponOnMount, type MountFamily } from '/shared/mounts.ts';
import { BOOK_ADDS, BOOK_NAMES, PARTS, SYSTEMS, TOOL_LABELS, VEHICLE_BOOKS, bestTools, mountWork, partEffect, partWork, type SystemId, type Zone } from '/shared/garage.ts';
import { cartLines, draftMount, editable, fitAll, gaugeOf, gunsFor, partsFor, setPlan, systemFor, tryPart, usePlan, type GarageCtx, type Gauge, type PlanLine } from './garage-plan.ts';
import GarageMount, { Stepper, type MountDraft } from './GarageMount.tsx';
import GaragePicture, { type Shape } from './GaragePicture.tsx';
import type { Actor, GameView, ShopStore, Vehicle, VehicleBook, VehicleMod } from '../../../shared/types.ts';
import type { BuyStatus, ShopCatalog, ShopEntry, ShopItem, UpgradePreview } from './types.ts';

// Kept across tab switches.
const memo: { vehicleId: string | null; system: SystemId; drafts: Record<MountFamily, MountDraft> } = {
  vehicleId: null, system: 'Weapons',
  drafts: { core: { mount: { size: 'standard' }, gun: '' }, r5: { mount: { size: 'r5-standard' }, gun: '' }, drone: { mount: { size: 'drone-small' }, gun: '' } },
};

const STATS: Array<[keyof ReturnType<typeof vehicleStats>, string]> = [
  ['handling', tk('Handling')], ['speed', tk('Speed')], ['accel', tk('Accel.')], ['body', tk('vehicle::Body')], ['armor', tk('vehicle::Armor')], ['pilot', tk('Pilot')], ['sensor', tk('Sensor')], ['seats', tk('Seats')],
];
const STAT_LABEL = Object.fromEntries(STATS) as Record<string, string>;
const categoryName = (it: { category?: string; categoryFr?: string } | null): string => (getLang() === 'fr' && it?.categoryFr) || it?.category || '';

interface GarageProps {
  game: GameView;
  actor: Actor | null;
  catalog: ShopCatalog | null;
}

export default function Garage({ game, actor, catalog }: GarageProps) {
  const [vehicleId, setVehicleRaw] = useState(memo.vehicleId);
  const vehicles = (actor?.vehicles || []).filter(Boolean);
  const vehicle = vehicles.find((v) => v.id === vehicleId) || vehicles[0];
  const setVehicle = (id: string) => {
    memo.vehicleId = id;
    setVehicleRaw(id);
  };
  if (!actor) return <Empty>{t('No character selected.')}</Empty>;
  if (!catalog) return <div className="shop-loading">{t('Loading the catalog…')}</div>;
  return (
    <div className="garage">
      <div className="garage-top">
        <div className="garage-vehicles" role="group" aria-label={t('Vehicles')}>
          {vehicles.map((v) => {
            const thumb = game.vehicleLooks?.models[game.vehicleLooks.vehicles[`${actor.id}/${v.id}`]]?.thumb;
            return (
              <button key={v.id} type="button" aria-pressed={v === vehicle} onClick={() => setVehicle(v.id)}>
                {thumb && <img src={thumb} alt="" />}
                <span>{itemLabel(v)}<small>{categoryName(catalogItemOf(catalog, v)) || (isDrone(v) ? t('Drone') : t('Vehicle'))}</small></span>
              </button>
            );
          })}
        </div>
        <Books game={game} />
      </div>
      {vehicle ? <Bay key={`${actor.id}/${vehicle.id}`} game={game} actor={actor} catalog={catalog} vehicle={vehicle} /> : <Empty>{t('No vehicle in this garage yet: buy one in the catalog.')}</Empty>}
    </div>
  );
}

/** The books the garage uses: the GM switches them, players see which are on. */
function Books({ game }: { game: GameView }) {
  const on = game.shop?.booksOn || [];
  const gm = game.me.role === 'gm';
  const chip = (id: VehicleBook | 'SR5', is: boolean) => <>{is ? '✓' : '+'} {BOOK_NAMES[id]}</>;
  return (
    <div className="garage-books" role="group" aria-label={t('Books at this table')}>
      <span>{t('Books at this table')}</span>
      <span className="garage-book on" title={t('Weapon mounts and the rigger interface: always there')}>{chip('SR5', true)}</span>
      {VEHICLE_BOOKS.filter((b) => gm || on.includes(b)).map((b) => (gm
        ? <button key={b} type="button" className={'garage-book' + (on.includes(b) ? ' on' : '')} aria-pressed={on.includes(b)} title={t(BOOK_ADDS[b])} onClick={() => void send('shop/setBook', { book: b, on: !on.includes(b) }).catch(() => {})}>{chip(b, on.includes(b))}</button>
        : <span key={b} className="garage-book on" title={t(BOOK_ADDS[b])}>{chip(b, true)}</span>))}
    </div>
  );
}

/** A part or a mount of the work order. */
interface Work {
  line: PlanLine;
  entry: ShopEntry | undefined;
  pv: UpgradePreview | null;
  /** Mod of the planned vehicle. */
  id?: string;
  /** The fitted part it changes. */
  from?: VehicleMod;
  cost: number;
  why: string;
}

function Bay({ game, actor, catalog, vehicle }: { game: GameView; actor: Actor; catalog: ShopCatalog; vehicle: Vehicle }) {
  const isGM = game.me.role === 'gm';
  const store = currentStore(game);
  const shop: Partial<ShopStore> = useMemo(() => store || {}, [store]);
  const r5 = usesR5(game);
  const books = game.shop?.booksOn || [];
  const booksKey = books.join();
  const max = isGM ? undefined : shop.maxAvail;
  const cat = useMemo(() => catalogItemOf(catalog, vehicle), [catalog, vehicle]);
  const drone = isDrone(vehicle) || !!cat?.stats?.drone;
  const family: MountFamily = !r5 ? 'core' : drone ? 'drone' : 'r5';
  const [systemRaw, setSystemRaw] = useState(memo.system);
  const [drafts, setDrafts] = useState(memo.drafts);
  const [place, setPlace] = useState<string | null>(null);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  /** The fitted mount being changed in the builder (its own draft: the new mount in progress is kept). */
  const [edit, setEdit] = useState<({ id: string } & MountDraft) | null>(null);
  const side = useRef<HTMLElement>(null);
  /** « Change » is far from the parts on a small screen: bring them into view. */
  const showParts = () => requestAnimationFrame(() => {
    const top = side.current?.getBoundingClientRect().top;
    if (top !== undefined && (top < 0 || top > window.innerHeight * 0.6)) side.current!.scrollIntoView({ block: 'start' });
  });
  const cart = useCart(actor.id);
  const plan = usePlan(actor.id, vehicle.id);
  const save = (lines: PlanLine[]) => setPlan(actor.id, vehicle.id, lines);

  // The vehicle with what is in the cart for it, then with the plan.
  const ctx: GarageCtx = useMemo(() => ({ shop, r5, actor, catalog, vehicle }), [shop, r5, actor, catalog, vehicle]);
  const inCart = useMemo(() => cart.filter((l) => l.target?.itemId === vehicle.id && catalog.byId.get(l.ref)?.file === 'vehiclemods'), [cart, catalog, vehicle.id]);
  const fitted = useMemo(() => fitAll(ctx, vehicle, [...inCart, ...plan]), [ctx, vehicle, inCart, plan]);
  const status = (entry: ShopEntry | undefined, pv: UpgradePreview | null): BuyStatus =>
    !entry || !pv ? { ok: false, approval: false, reason: t('Item removed from the catalog') } : pv.problem ? { ok: false, approval: false, reason: msgText(pv.problem) } : buyStatus(shop, entry, { ...pv.q, unitCost: pv.unitCost }, isGM);

  // ---- weapons ----
  const inCartIds = new Set(inCart.map((l) => l.change));
  const editing = edit && !inCartIds.has(edit.id) ? (vehicle.mods || []).find((m) => m.id === edit.id && editable(m, family)) : undefined;
  const editLine = editing && plan.find((l) => l.change === editing.id);
  const draft: MountDraft = editing ? edit! : drafts[family];
  const setDraft = (d: MountDraft) => {
    if (editing) return setEdit({ ...d, id: editing.id });
    memo.drafts = { ...drafts, [family]: d };
    setDrafts(memo.drafts);
  };
  const taken = new Set([...inCart, ...plan].filter((l) => l !== editLine).map((l) => l.gun).filter((g): g is string => !!g));
  const takenKey = [...taken].join();
  const guns = useMemo(
    () => gunsFor(ctx, draft.mount.size, taken, books, itemLabel).filter((g) => !g.entry || buyStatus(shop, g.entry, g.q!, isGM).ok),
    [ctx, draft.mount.size, takenKey, booksKey, isGM]
  );
  const gun = guns.find((g) => g.id === draft.gun) || null;
  const gunName = (id: string | undefined): string => (id ? itemLabel(actor.weapons.find((w) => w.id === id)) || catalog.byId.get(id)?.name || '' : '');

  // ---- work order ----
  const work: Work[] = plan.map((line, i) => {
    const { pv, id } = fitted.lines[inCart.length + i];
    const from = line.change ? (vehicle.mods || []).find((m) => m.id === line.change) : undefined;
    const entry = catalog.byId.get(line.ref);
    const st = status(entry, pv);
    const buy = line.gun ? catalog.byId.get(line.gun) : undefined;
    const off = VEHICLE_BOOKS.find((b) => b === entry?.item?.source && !books.includes(b)); // switched off since
    const lost = line.gun && !buy && !actor.weapons.some((w) => w.id === line.gun && !w.vehicleId);
    return { line, entry, pv, id, from, cost: (pv?.unitCost || 0) + (buy ? Number(buy.item?.cost) * (1 + (shop.markup || 0) / 100) || 0 : 0), why: off ? t('{item}: this table does not use {book}', { item: entry!.name, book: BOOK_NAMES[off] }) : st.ok ? (lost ? t('Its weapon is no longer in hand.') : '') : st.reason || '' };
  });
  const names = new Map<string, string>();
  [...inCart, ...plan].forEach((l, i) => fitted.lines[i].id && l.gun && names.set(fitted.lines[i].id!, gunName(l.gun)));

  // ---- systems ----
  const systems: Array<{ id: SystemId; label: string }> = r5
    ? drone ? [SYSTEMS[0], { id: 'Gear', label: tk('Drone parts') }] : SYSTEMS
    : [{ id: 'Weapons', label: tk('Weapon mounts') }, ...(drone ? [] : [{ id: 'Cosmetic' as const, label: tk('Controls') }, ...(books.includes('SS') ? [SYSTEMS[6]] : [])])];
  const system = systems.find((s) => s.id === systemRaw) || systems[0];
  const setSystem = (id: SystemId) => {
    setEdit(null);
    memo.system = id;
    setSystemRaw(id);
  };
  const gauges = new Map<SystemId, Gauge | null>(systems.map((s) => [s.id, gaugeOf(s.id, vehicle, fitted.vehicle, cat, r5)]));
  const gauge = gauges.get(system.id) || null;
  const unit = (n: number) => (!r5 ? tn(n, '{n} mount', '{n} mounts') : drone ? tn(n, '{n} point', '{n} points') : tn(n, '{n} slot', '{n} slots'));

  const parts = useMemo(() => partsFor(catalog, vehicle, cat, books), [catalog, vehicle, cat, booksKey]);
  const list = parts.filter((e) => systemFor(e.item!, drone) === system.id && !(r5 && e.item!.stats?.manualMount && !manualChoices(fitted.vehicle).length)).sort((a, b) => a.name.localeCompare(b.name));
  const stats = vehicleStats(vehicle);
  const vars = vehicleVars(vehicle, cat);

  // ---- picture ----
  const systemOfMod = (m: VehicleMod): SystemId => systemFor({ category: (m.catalogId && catalog.byId.get(m.catalogId)?.item?.category) || m.category }, drone);
  const zones = new Map<Zone, string[]>();
  for (const m of fitted.vehicle.mods || []) {
    const english = (m.catalogId && catalog.byId.get(m.catalogId)?.item?.name) || m.name;
    const zone = PARTS[english]?.zone;
    if (!m.mount && zone && systemOfMod(m) === system.id) zones.set(zone, [...(zones.get(zone) || []), itemLabel(m)]);
  }
  const shape: Shape = drone ? 'drone' : /bike|moto/i.test(cat?.category || '') ? 'bike' : 'van';

  // ---- the mount being built ----
  const code = mountCode(draft.mount);
  const draftEntry = catalog.byId.get(MOUNTS[draft.mount.size].id);
  const draftGun = gun?.id;
  const changeId = editing?.id;
  // A mount changed again: from what it is on the vehicle, not from its planned version.
  const draftOn = useMemo(() => (editLine ? fitAll(ctx, vehicle, [...inCart, ...plan.filter((l) => l !== editLine)]).vehicle : fitted.vehicle), [ctx, vehicle, inCart, plan, editLine, fitted]);
  const draftPv = useMemo(
    () => tryPart(ctx, draftOn, { ref: MOUNTS[draft.mount.size].id, mount: code, ...(changeId ? { change: changeId, gun: draftGun } : {}) }),
    [ctx, draftOn, draft.mount.size, code, changeId, draftGun]
  );
  const draftSt = status(draftEntry, draftPv);
  const unchanged = (draftPv?.problem as { key?: string } | null | undefined)?.key === NO_CHANGE;
  const draftMod = useMemo(() => draftMount(draft.mount.size, code, place), [draft.mount.size, code, place]);
  const canChange = (m: VehicleMod): boolean => !inCartIds.has(m.id) && !!editable(m, family);
  // (Other parts: the ones with a rating, in the list of their system.)
  const ratingOf = (m: VehicleMod): SystemId | null => {
    const r = (m.catalogId ? catalog.byId.get(m.catalogId)?.item : null)?.rating;
    const id = systemOfMod(m);
    return !m.mount && !m.included && m.rating && r && r.max > r.min && !inCart.some((l) => l.ref === m.catalogId) && parts.some((e) => e.ref === m.catalogId) && systems.some((s) => s.id === id) ? id : null;
  };
  const startChange = (id: string) => {
    setSystem('Weapons');
    const m = (vehicle.mods || []).find((x) => x.id === id);
    if (!m || !canChange(m)) return;
    const line = plan.find((l) => l.change === id);
    const size = line && catalog.byId.get(line.ref)?.item?.stats?.mount?.size;
    setEdit({ id, mount: size ? mountFrom(size, line.mount) : editable(m, family)!, gun: line?.gun || '' });
    showParts();
  };
  const addMount = () => {
    if (editing) {
      const line: PlanLine = { uid: editLine?.uid || newUid(), ref: MOUNTS[draft.mount.size].id, change: editing.id, ...(code ? { mount: code } : {}), ...(gun ? { gun: gun.id } : {}) };
      save(editLine ? plan.map((l) => (l === editLine ? line : l)) : [...plan, line]);
      return setEdit(null);
    }
    save([...plan, { uid: newUid(), ref: MOUNTS[draft.mount.size].id, ...(code ? { mount: code } : {}), ...(place ? { place } : {}), ...(gun ? { gun: gun.id } : {}) }]);
    setPlace(null);
    setDraft({ ...draft, gun: '' });
  };

  const total = work.reduce((s, w) => s + w.cost, 0);
  const over = !isGM && total > (Number(actor.nuyen) || 0);
  const toCart = () => {
    for (const l of plan) for (const c of cartLines(l, vehicle.id, catalog)) addToCart(actor.id, c);
    toast(tn(plan.length, '{n} part added to the cart', '{n} parts added to the cart'), 'success');
    save([]);
  };
  const free = gauge ? Math.max(0, gauge.cap - gauge.used) : 0;

  return (
    <div className="garage-bay">
      <section className="garage-systems" aria-label={t('Systems')}>
        {systems.map((s) => {
          const g = gauges.get(s.id);
          return (
            <button key={s.id} type="button" aria-pressed={s.id === system.id} onClick={() => setSystem(s.id)}>
              <span className="spread row"><b>{t(s.label)}</b><span className="mono small">{g ? `${g.used}/${g.cap}` : ''}</span></span>
              {g && g.cap > 0 && <Cells gauge={g} />}
            </button>
          );
        })}
        <div className="garage-legend small"><span><i className="fitted" />{t('fitted')}</span><span><i className="planned" />{t('planned')}</span></div>
        {!r5 && <p className="garage-dim small">{t('With only the core rulebook a vehicle takes weapon mounts and a rigger interface. Rigger 5.0 adds engine, armor, body and electronics work.')}</p>}
      </section>

      <div className="garage-mid">
        <section className="garage-card" aria-label={itemLabel(vehicle)}>
          <GaragePicture
            actorId={actor.id} real={vehicle} vehicle={fitted.vehicle} shape={shape} weapons={actor.weapons} guns={names} zones={zones}
            look={game.vehicleLooks?.models[game.vehicleLooks.vehicles[`${actor.id}/${vehicle.id}`]]}
            canPaint mounting={system.id === 'Weapons'} draft={editing || draftPv?.problem ? null : draftMod} onPlace={setPlace} onPickMount={startChange} picked={editing?.id}
          >
            <div>
              <h3>{itemLabel(vehicle)}</h3>
              <div className="garage-dim small">{[categoryName(cat), t('Body {n}', { n: stats.body }), drone && r5 ? t('one pool of Mod Points for everything') : ''].filter(Boolean).join(' · ')}</div>
            </div>
          </GaragePicture>
          <StatRow before={stats} after={vehicleStats(fitted.vehicle)} drone={drone} />
        </section>

        <section className="garage-card garage-order" aria-label={t('Work order')}>
          <div className="spread row"><h3>{t('Work order')}</h3><span className="garage-dim small">{plan.length ? tn(plan.length, '{n} job', '{n} jobs') : t('nothing new')}</span></div>
          {!plan.length && !inCart.length && !(vehicle.mods || []).length && <p className="garage-dim">{t('Nothing planned yet. Pick a system, then add parts to see them on the vehicle.')}</p>}
          <ul>
            {work.map((w) => {
              const mount = w.entry?.item?.stats?.mount ? mountFrom(w.entry.item.stats.mount.size, w.line.mount) : null;
              const name = mount ? t(MOUNT_SIZE_LABELS[mount.size]) : w.entry?.name || w.line.ref;
              const words = mount
                ? [mountText(mount), w.line.gun ? t('with {weapon}', { weapon: gunName(w.line.gun) }) : itemLabel(weaponOnMount(actor.weapons, w.from?.id || '')) || t('no weapon')].filter(Boolean).join(', ')
                : w.entry?.item ? effectText(w.entry.item, w.line.rating, vars) : '';
              return (
                <li key={w.line.uid}>
                  <div className="grow"><b>{name}{w.line.rating && w.entry?.item?.rating ? ` ${w.line.rating}` : ''}</b> {w.from && <span className="badge badge-cyan">{t('changed')}</span>} <span className="garage-dim small">{words}</span>{w.why && <div className="garage-why">{w.why}</div>}</div>
                  {w.pv && w.pv.q.avail !== '0' && <AvailBadge avail={w.pv.q.avail} value={w.pv.q.availValue} legality={w.pv.q.legality} max={max} />}
                  <span className="mono garage-cost">{nuyen(w.cost)}</span>
                  <IconButton icon="✕" title={t('Remove {name}', { name })} aria-label={t('Remove {name}', { name })} onClick={() => save(plan.filter((l) => l !== w.line))} />
                </li>
              );
            })}
            {inCart.map((l, i) => (
              <li key={l.uid || `cart-${i}`} className="old"><div className="grow"><b>{catalog.byId.get(l.ref)?.name}{l.rating ? ` ${l.rating}` : ''}</b> <span className="garage-dim small">{gunName(l.gun)}</span></div><span className="garage-dim small">{t('in the cart')}</span></li>
            ))}
            {(vehicle.mods || []).map((m) => (
              <li key={m.id} className="old">
                <div className="grow"><b>{m.mount && !m.mount.only ? t(MOUNT_SIZE_LABELS[m.mount.size]) : itemLabel(m)}{m.rating ? ` ${m.rating}` : ''}</b> <span className="garage-dim small">{m.mount ? [mountText(m.mount), itemLabel(weaponOnMount(actor.weapons, m.id))].filter(Boolean).join(', ') : ''}</span></div>
                <span className="garage-dim small">{inCartIds.has(m.id) || plan.some((l) => l.change === m.id) ? t('before the change') : m.included ? t('Built-in') : t('fitted')}</span>
                {ratingOf(m) && <Button aria-label={t('Change {name}', { name: itemLabel(m) })} onClick={() => { setSystem(ratingOf(m)!); showParts(); }}>{t('Change')}</Button>}
                {m.mount && canChange(m) && <Button aria-label={t('Change {name}', { name: itemLabel(weaponOnMount(actor.weapons, m.id)) || t(MOUNT_SIZE_LABELS[m.mount.size]) })} aria-pressed={editing?.id === m.id} onClick={() => startChange(m.id)}>{t('Change')}</Button>}
              </li>
            ))}
          </ul>
          <div className="garage-order-foot">
            <p className="garage-dim small">{workText(work, vehicle)}</p>
            <strong className={'garage-price' + (over ? ' red' : '')}>{nuyen(total)}</strong>
            <Button variant="primary" disabled={!plan.length || over || work.some((w) => w.why)} onClick={toCart}>{t('Add to cart')}</Button>
          </div>
          {over && <div className="garage-why" role="status">{t('That is {cost} more than you have.', { cost: nuyen(total - (Number(actor.nuyen) || 0)) })}</div>}
        </section>
      </div>

      <section ref={side} className="garage-card garage-side" aria-label={t(system.label)}>
        <header>
          <h3>{t(system.label)}</h3>
          <div className="garage-dim small">
            {!gauge ? t('These take no slots.') : !r5 ? `${t('{free} of {n} mounts free.', { free, n: gauge.cap })} ${t('A heavy mount counts as two.')}` : drone ? t('{free} of {n} Mod Points free', { free, n: gauge.cap }) : t('{free} of {n} slots free', { free, n: gauge.cap })}
          </div>
        </header>
        {system.id === 'Weapons' && (
          <GarageMount
            key={editing?.id || 'new'} change={editing && { weapon: itemLabel(weaponOnMount(actor.weapons, editing.id)), onCancel: () => setEdit(null) }}
            family={family} drone={drone} draft={draft} onChange={setDraft} guns={guns} gun={gun} q={draftPv ? { ...draftPv.q, unitCost: draftPv.unitCost } : null}
            need={!r5 ? unit(MOUNTS[draft.mount.size].units) : !editing ? unit(draftPv?.need || 0) : !draftPv?.need ? t('same slots') : draftPv.need < 0 ? t('frees {n}', { n: unit(-draftPv.need) }) : `+${unit(draftPv.need)}`} why={draftSt.ok ? '' : unchanged ? t('Pick what you want to change.') : draftSt.reason || ''} max={max} onAdd={addMount}
          />
        )}
        <div className="garage-parts">
          {list.map((entry) => (
            <Part key={entry.ref} ctx={ctx} entry={entry} plan={plan} cart={inCart.some((l) => l.ref === entry.ref)} on={fitted.vehicle} isBike={shape === 'bike'} stats={stats} unit={unit} max={max} slots={!!gauge && r5}
              rating={ratings[entry.ref]} onRating={(n) => setRatings({ ...ratings, [entry.ref]: n })} onPlan={save} status={status} />
          ))}
          {!list.length && <p className="garage-dim">{system.id === 'Weapons' && !r5 && !drone ? t('Ram plates, drone racks and smoke come with Rigger 5.0.') : system.id === 'Weapons' ? '' : t('Nothing here from the books at this table.')}</p>}
        </div>
      </section>
    </div>
  );
}

/** One cell per slot: fitted, planned, free. */
function Cells({ gauge: { cap, fitted, used } }: { gauge: Gauge }) {
  return <span className="garage-cells" aria-hidden="true">{Array.from({ length: Math.min(cap, 60) }, (_, i) => <i key={i} className={i < Math.min(fitted, used) ? 'fitted' : i < used ? 'planned' : ''} />)}</span>;
}

function StatRow({ before, after, drone }: { before: ReturnType<typeof vehicleStats>; after: ReturnType<typeof vehicleStats>; drone: boolean }) {
  const pair = (s: typeof before, k: (typeof STATS)[number][0]): number[] => (k === 'handling' ? [s.handling, s.handlingOff] : k === 'speed' ? [s.speed, s.speedOff] : [s[k]]);
  const show = (n: number[]) => (n.length > 1 && n[0] !== n[1] ? n.join('/') : String(n[0]));
  return (
    <dl className="garage-stats">
      {STATS.filter(([k]) => !drone || k !== 'seats').map(([k, label]) => {
        const [a, b] = [pair(before, k), pair(after, k)];
        const d = b.reduce((s, x) => s + x, 0) - a.reduce((s, x) => s + x, 0);
        const same = show(a) === show(b);
        return <div key={k}><dt>{t(label)}</dt><dd className={same ? '' : d >= 0 ? 'green' : 'red'}>{!same && <s>{show(a)}</s>} {show(b)}</dd></div>;
      })}
    </dl>
  );
}

/** What a part does: in words (shared/garage.ts), else its effect on the stats. */
function effectText(item: ShopItem, rating: number | null | undefined, vars: ReturnType<typeof vehicleVars>): string {
  const key = partEffect(item.name, rating);
  if (key) return t(key, { r: rating || 1 });
  const { effects, effectsOff, sets } = vehicleModStats(item, rating, vars);
  const sign = (n: number) => (n > 0 ? `+${n}` : String(n).replace('-', '−'));
  return [
    ...Object.entries(sets || {}).map(([k, n]) => `${t(STAT_LABEL[k] || k)} ${n}`),
    ...Object.entries(effects || {}).map(([k, n]) => `${t(STAT_LABEL[k] || k)} ${sign(Number(n))}`),
    ...Object.entries(effectsOff || {}).map(([k, n]) => t('{stat} off road', { stat: `${t(STAT_LABEL[k] || k)} ${sign(Number(n))}` })),
  ].join(', ');
}

/** « Fitting it yourself »: the hits of the whole order, when the book gives them. */
function workText(work: Work[], v: Vehicle): string {
  const jobs = work.flatMap(({ entry, line, from }) => {
    const item = entry?.item;
    const job = !item ? null : item.stats?.mount ? mountWork(mountFrom(item.stats.mount.size, line.mount), from?.mount) : partWork(item.name, line.rating, from?.rating);
    return job ? [job] : [];
  });
  if (!jobs.length) return '';
  const params = { hits: jobs.reduce((s, j) => s + j.hits, 0), skill: skillLabel(mechanicSkillFor(v)), tools: t(TOOL_LABELS[bestTools(jobs.map((j) => j.tools))]) };
  return jobs.length < work.length
    ? t('Fitting it yourself: {hits} hits of {skill} + Logic, with {tools}, plus the parts the book gives no number for.', params)
    : t('Fitting it yourself: {hits} hits of {skill} + Logic in all, with {tools}.', params);
}

interface PartProps {
  ctx: GarageCtx;
  entry: ShopEntry;
  plan: PlanLine[];
  /** Already in the cart for this vehicle. */
  cart: boolean;
  /** The planned vehicle. */
  on: Vehicle;
  isBike: boolean;
  stats: ReturnType<typeof vehicleStats>;
  unit: (n: number) => string;
  max?: number;
  /** Parts of this system take slots. */
  slots: boolean;
  rating?: number;
  onRating: (n: number) => void;
  onPlan: (lines: PlanLine[]) => void;
  status: (entry: ShopEntry, pv: UpgradePreview | null) => BuyStatus;
}
/** A part of the open system: what it does, what it costs and takes, and why it cannot be fitted. */
function Part({ ctx, entry, plan, cart, on, isBike, stats, unit, max, slots, rating: picked, onRating, onPlan, status }: PartProps) {
  const item = entry.item!;
  const many = !!item.stats?.multiple;
  const own = !many && (ctx.vehicle.mods || []).find((m) => m.catalogId === entry.ref || (!m.catalogId && m.name === item.name));
  const line = many ? undefined : plan.find((l) => l.ref === entry.ref);
  const rated = !!item.rating && item.rating.max > item.rating.min;
  // A fitted part with a rating can be changed for another one.
  const change = own && rated && !own.included && own.rating && !cart ? own : null;
  const sets = Object.keys(item.stats?.sets || {}) as Array<keyof typeof stats>;
  // A rating that changes something: one more than what the vehicle has; tires: one per wheel.
  const first = item.stats?.ratingVar === 'qty' ? (isBike ? 2 : 4) : rated && sets.length === 1 ? stats[sets[0]] + 1 : 1;
  // The vehicle without this part, to try another rating of it.
  const base = useMemo(() => (line ? fitAll(ctx, ctx.vehicle, plan.filter((l) => l !== line)).vehicle : on), [ctx, plan, line, on]);
  const at = (n: number | undefined) => tryPart(ctx, base, { ref: entry.ref, ...(item.rating ? { rating: n } : {}), ...(change ? { change: change.id } : {}) });
  const plain = change ? vehicleStats({ ...ctx.vehicle, mods: ctx.vehicle.mods!.filter((m) => m !== change) }) : stats;
  const clamp = (n: number, m: number) => Math.max(item.rating?.min || 1, Math.min(m, n));
  const top = item.rating ? Math.min(item.rating.max, at(item.rating.min)?.maxRating ?? item.rating.max) : 1;
  const rating = item.rating ? clamp(line?.rating ?? picked ?? change?.rating ?? first, top) : undefined;
  const pv = at(rating);
  const st = status(entry, pv);
  const same = !!change && rating === change.rating;
  const useless = rated && sets.length === 1 && Number(rating) <= plain[sets[0]] ? t('Already {n} from the factory.', { n: plain[sets[0]] }) : '';
  const why = (own && !change) || same || cart ? '' : (st.ok ? '' : st.reason) || useless;
  const count = many ? plan.filter((l) => l.ref === entry.ref).length : 0;
  const pick = (n: number) => (line && change?.rating === n ? (onRating(n), onPlan(plan.filter((l) => l !== line))) : line ? onPlan(plan.map((l) => (l === line ? { ...l, rating: n } : l))) : onRating(n));
  const name = itemName(item);
  return (
    <article className={'garage-part' + (line || count ? ' on' : why || (own && !change) ? ' off' : '')}>
      <div className="spread row"><b>{name}{count > 1 ? ` ×${count}` : ''}</b><ItemRef item={item} /></div>
      <div className="small">{effectText(item, rating, vehicleVars(ctx.vehicle, null))}</div>
      <div className="garage-part-foot">
        {!same && <span className="mono garage-price">{nuyen(pv?.unitCost)}</span>}
        {slots && !same && <span className="small">{!pv?.need ? (change ? t('same slots') : t('no slots')) : pv.need < 0 ? t('frees {n}', { n: unit(-pv.need) }) : `${change ? '+' : ''}${unit(pv.need)}`}</span>}
        {pv && pv.q.avail !== '0' && <AvailBadge avail={pv.q.avail} value={pv.q.availValue} legality={pv.q.legality} max={max} />}
        <span className="grow" />
        {rated && (!own || change) && !cart && <Stepper value={rating!} min={item.rating!.min} max={top} label={t('Rating of {name}', { name })} onChange={pick} />}
        {(own && !change) || (same && !line) ? <span className="garage-dim small">{t('Fitted')}</span>
          : cart && !many ? <span className="garage-dim small">{t('in the cart')}</span>
            : line ? <Button aria-label={t('Remove {name}', { name })} onClick={() => onPlan(plan.filter((l) => l !== line))}>{t('Remove')}</Button>
              : <Button disabled={!!why} aria-label={change ? t('Change {name}', { name }) : t('Fit {name}', { name })} onClick={() => onPlan([...plan, { uid: newUid(), ref: entry.ref, ...(rating ? { rating } : {}), ...(change ? { change: change.id } : {}) }])}>{change ? t('Change it') : t('Fit it')}</Button>}
      </div>
      {why && <div className="garage-why">{why}</div>}
    </article>
  );
}
