// Gear actions on the sheet and in the combat dock (shared/gear-actions.ts; the server, 35-gear, stays the authority):
// « Use ▾ » on the inventory rows of items that can do something (and « Restock » when uses are missing), the use dialog (target,
// action cost, uses / quantity, modifier and Edge for actions that roll, the result), « 4/6 uses » on the rows. Devices (#61):
// « Switch on / off » (and « Re-aim » for the directional jammer, from the point aimed on the map), « On / Off » on the rows, the
// biomonitor alert toast (GearAlerts).
import { useState, type ChangeEvent } from 'react';
import { Button, NumberInput, Toggle, Field } from '../../lib/ui.tsx';
import { send, useServerEvent } from '../../lib/net.ts';
import { toast, useUI } from '../../lib/ui-store.ts';
import { t, tk, tn } from '../../lib/i18n.ts';
import { Overlay, DiceFaces, RollBadges, itemLabel } from './common.tsx';
import { isCarried, containerOf } from './inventory.ts';
import { gearActions, gearUseDef, maxUsesOf, usesLeft, isSupplyFor, isLoadable, qtyOfGear, deviceOn, gearRating, whiteNoiseRadius, type GearActionDef } from '/shared/gear-actions.ts';
import { PHASE_ACTION_BY_ID, PHASE_ACTION_TYPES, isAdjacent } from '/shared/combat.ts';
import { attackMap, tokenOfActor } from '../combat/attack-common.ts';
import { BookRef } from '../books/BookRef.tsx';
import type { Actor, GameView, Gear, I18nMessage, PhaseActionType, Token } from '../../../shared/types.ts';
import type { ShownRoll } from './types.ts';
import { HealDialog, type HealTest } from './HealDialog.tsx';
import './gear-actions.css';

/** Reply of 'gear/use'. */
interface UseReply {
  actionId: string;
  roll?: ShownRoll;
  result?: { message?: I18nMessage; [k: string]: unknown };
  spent?: { type: PhaseActionType; over: boolean; reason: string | null };
}
/** Reply of 'gear/restock'. */
interface RestockReply {
  uses: number;
  max: number;
  supplyLeft: number | null;
}

/** Healing kinds: the healing dialog (34-heal) instead of the generic one. */
const HEAL_KINDS = new Set(['firstAid', 'stabilize', 'medicine']);
/** The dialog of a picked action: the healing one for medkit tests, else the generic use dialog. */
function ActionDialog({ game, actor, picked, onClose }: { game: GameView; actor: Actor; picked: Picked; onClose: () => void }) {
  if (HEAL_KINDS.has(picked.action.kind)) return <HealDialog game={game} actor={actor} item={picked.item} test={picked.action.kind as HealTest} onClose={onClose} />;
  return <GearUseDialog game={game} actor={actor} item={picked.item} action={picked.action} reaim={picked.reaim} onClose={onClose} />;
}

/** Kinds without a test of the user: no modifier / Edge in the dialog (a patch on someone else may become a touch attack). */
const NO_ROLL = new Set(['consume', 'restock', 'device', 'drug', 'patch', 'inject']);
/** A patch or a loaded patch / syringe used on someone else: an unwilling target takes a melee touch attack (SR5 p. 451). */
const touchKind = (a: GearActionDef): boolean => a.kind === 'patch' || (a.kind === 'inject' && a.id !== 'load');
const COST_LABELS: Record<PhaseActionType, string> = { free: tk('Free Action'), simple: tk('Simple Action'), complex: tk('Complex Action'), interrupt: tk('Interrupt Action') };

/** Within reach for the client (carried or in a bag), like the server's rule; the GM reaches anything. */
const reachable = (actor: Actor, g: Gear, gm: boolean): boolean => gm || isCarried(actor, g.location) || containerOf(actor, g.location)?.kind === 'bag';

/** Uses of an item with uses (null otherwise): left, max and « 4/6 uses ». */
export function usesInfo(item: Gear): { left: number; max: number; text: string } | null {
  const def = gearUseDef(item);
  const max = maxUsesOf(item, def);
  if (max === null) return null;
  const left = usesLeft(item, def) ?? max;
  return { left, max, text: tn(max, '{left}/{n} use', '{left}/{n} uses', { left }) };
}

/** A device (jammer, white noise generator, biomonitor): on or off, or null for other items. */
export function deviceInfo(item: Gear): { on: boolean; kind: string; aim: boolean } | null {
  const def = gearUseDef(item);
  if (!def?.device) return null;
  return { on: deviceOn(item, def), kind: def.device.kind, aim: !!def.device.aim };
}

/** Label of a device action: « Switch on » / « Switch off » (« Wireless on / off » for a biomonitor). */
function deviceLabel(item: Gear, action: GearActionDef): string {
  const d = deviceInfo(item);
  if (!d || action.kind !== 'device') return t(action.label);
  if (d.kind === 'biomonitor') return d.on ? t('Wireless off') : t('Wireless on');
  return d.on ? t('Switch off') : t('Switch on');
}

/** « On » / « Off » badge of a device row. */
export function DeviceBadge({ item }: { item: Gear }) {
  const d = deviceInfo(item);
  if (!d) return null;
  const title = d.kind === 'biomonitor' ? t('Wireless: alerts the wearer’s team when their life signs drop') : t('Switched on: acts on the map');
  return <span className={'badge small gear-device ' + (d.on ? 'on' : 'off')} title={title}>{d.on ? t('device::On') : t('device::Off')}</span>;
}

/** Biomonitor alerts for the wearer's players (35-gear 'gear/alert'): a toast. Mounted once (registry globalComponents). */
export function GearAlerts() {
  useServerEvent('gear/alert', (d: { message?: I18nMessage } | null) => d?.message && toast(t(d.message.t, d.message.params), 'warn', 8000), []);
  return null;
}

/** Can the item be restocked now (uses missing)? */
export function canRestock(item: Gear): boolean {
  const def = gearUseDef(item);
  const max = maxUsesOf(item, def);
  return max !== null && (usesLeft(item, def) ?? max) < max;
}

/** Restock from the supplies within reach (GM `free`: without supplies). Errors are toasted by send(). */
export async function doRestock(actor: Actor, item: Gear, free = false): Promise<void> {
  try {
    const r = await send<RestockReply>('gear/restock', { actorId: actor.id, gearId: item.id, ...(free ? { free: true } : {}) });
    toast(t('{item} restocked: {uses}/{max} uses', { item: itemLabel(item), uses: r.uses, max: r.max }), 'success');
  } catch {}
}

/** Items of the actor that can do something (an action, or a restock). */
export function usableGear(actor: Actor, gm: boolean): Gear[] {
  return (actor.gear || []).filter((g) => {
    if (!g || !reachable(actor, g, gm)) return false;
    const ga = gearActions(g);
    return !!ga && (ga.actions.length > 0 || canRestock(g));
  });
}

/** Options of the « Use ▾ » menu of one item: its actions, then « Restock » (and the GM's free restock). */
function itemOptions(item: Gear, gm: boolean, prefix = ''): Array<{ value: string; label: string; title?: string }> {
  const ga = gearActions(item);
  if (!ga) return [];
  const out = ga.actions.map((a) => ({ value: `${prefix}a:${a.id}`, label: deviceLabel(item, a), title: t(COST_LABELS[a.cost]) }));
  // Directional jammer already on: « Re-aim » at the point aimed on the map (the same action, SR5 p. 441).
  const dev = deviceInfo(item);
  if (dev?.aim && dev.on) out.push({ value: `${prefix}a:device:aim`, label: t('Re-aim'), title: t('At the point aimed on the map') });
  if (canRestock(item)) {
    out.push({ value: `${prefix}r:`, label: t('Restock'), title: t('Takes one unit of the supplies carried or in a bag') });
    if (gm) out.push({ value: `${prefix}f:`, label: t('Restock without supplies (GM)'), title: '' });
  }
  return out;
}

interface Picked {
  item: Gear;
  action: GearActionDef;
  /** Device: re-aim the directional jammer. */
  reaim?: boolean;
}

/** Runs a menu choice: an action opens the dialog, a restock is sent at once. */
function useChoice(actor: Actor, item: Gear, choice: string, open: (p: Picked) => void): void {
  const [kind, id, extra] = choice.split(':');
  if (kind === 'r' || kind === 'f') {
    doRestock(actor, item, kind === 'f');
    return;
  }
  const action = gearActions(item)?.actions.find((a) => a.id === id);
  if (action) open({ item, action, reaim: extra === 'aim' });
}

/** « Use ▾ » on an inventory row (owner or GM). Renders nothing when the item can do nothing now. */
export function GearUseButton({ game, actor, item }: { game: GameView; actor: Actor; item: Gear }) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const gm = game.me?.role === 'gm';
  const opts = reachable(actor, item, gm) ? itemOptions(item, gm) : [];
  if (!opts.length) return null;
  const onChange = (ev: ChangeEvent<HTMLSelectElement>) => {
    const v = ev.target.value;
    ev.target.value = '';
    if (v) useChoice(actor, item, v, setPicked);
  };
  return <>
    <select className="input gear-use" value="" onChange={onChange} title={t('What this item can do')}>
      <option value="">{t('Use ▾')}</option>
      {opts.map((o) => <option key={o.value} value={o.value} title={o.title}>{o.label}</option>)}
    </select>
    {picked && <ActionDialog game={game} actor={actor} picked={picked} onClose={() => setPicked(null)} />}
  </>;
}

/** « Gear » menu of the acting entry in the combat dock: every usable item of the actor, grouped by item. */
export function GearDockMenu({ game, actor }: { game: GameView; actor: Actor }) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const gm = game.me?.role === 'gm';
  const items = usableGear(actor, gm);
  if (!items.length) return null;
  const onChange = (ev: ChangeEvent<HTMLSelectElement>) => {
    const v = ev.target.value;
    ev.target.value = '';
    const sep = v.indexOf('|');
    const item = items.find((g) => g.id === v.slice(0, sep));
    if (item) useChoice(actor, item, v.slice(sep + 1), setPicked);
  };
  return <>
    <select className="input gear-dock" value="" onChange={onChange} onClick={(ev) => ev.stopPropagation()} title={t('Use an item of {name}', { name: actor.name })}>
      <option value="">{t('Gear ▾')}</option>
      {items.map((g) => <optgroup key={g.id} label={itemLabel(g)}>
        {itemOptions(g, gm, `${g.id}|`).map((o) => <option key={o.value} value={o.value} title={o.title}>{o.label}</option>)}
      </optgroup>)}
    </select>
    {picked && <ActionDialog game={game} actor={actor} picked={picked} onClose={() => setPicked(null)} />}
  </>;
}

/** Who an action can be used on: yourself (self / selfOrTouch), the targeted token, the tokens next to yours. */
export function targetOptions(game: GameView, actor: Actor, action: GearActionDef, targetTokenId: string | null): Array<{ value: string; label: string }> {
  if (action.target === 'none' || action.target === 'door') return [];
  const me = { value: actor.id, label: t('{name} (yourself)', { name: actor.name }) };
  if (action.target === 'self') return [me];
  const map = attackMap(game);
  const mine = tokenOfActor(map, actor.id);
  const out: Array<{ value: string; label: string }> = action.target === 'selfOrTouch' ? [me] : [];
  const add = (tok: Token | null | undefined, note: string) => {
    if (!tok?.actorId || tok.actorId === actor.id || out.some((o) => o.value === tok.actorId)) return;
    out.push({ value: tok.actorId, label: note ? `${tok.name} — ${note}` : tok.name });
  };
  const targeted = targetTokenId ? (map?.tokens || []).find((x) => x.id === targetTokenId) : null;
  add(targeted, mine && targeted && !isAdjacent(mine, targeted) ? t('out of reach') : t('targeted'));
  if (mine) for (const tok of map?.tokens || []) if (!tok.vehicleId && isAdjacent(mine, tok)) add(tok, t('adjacent'));
  if (action.target === 'touch' && !out.length) out.push(me);
  return out;
}

/** The use dialog: target, cost, what it takes, modifier / Edge (actions with a test), then the result. */
export function GearUseDialog({ game, actor, item: picked, action, reaim = false, onClose }: { game: GameView; actor: Actor; item: Gear; action: GearActionDef; reaim?: boolean; onClose: () => void }) {
  const ui = useUI();
  const item = (actor.gear || []).find((g) => g && g.id === picked.id) || picked; // the live item: qty / uses after the use
  const targets = targetOptions(game, actor, action, ui.targetTokenId || null);
  const [target, setTarget] = useState<string>(targets[0]?.value || '');
  const [modifier, setModifier] = useState(0);
  const [edge, setEdge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<UseReply | null>(null);
  const loadable = action.id === 'load' ? (actor.gear || []).filter((g) => g && g.id !== item.id && isLoadable(g) && qtyOfGear(g) > 0 && reachable(actor, g, game.me?.role === 'gm')) : [];
  const [source, setSource] = useState<string>(loadable[0]?.id || '');
  const [wireless, setWireless] = useState(!item.wirelessOff);
  const [unwilling, setUnwilling] = useState(false);
  const gm = game.me?.role === 'gm';
  const def = gearUseDef(item);
  const max = maxUsesOf(item, def);
  const uses = usesInfo(item);
  const fight = !!game.combat?.active && (game.combat.entries || []).some((e) => e.actorId === actor.id && !e.out);
  const phase = action.phaseId ? PHASE_ACTION_BY_ID[action.phaseId] : null;
  const onOther = !!target && target !== actor.id;
  const rolls = !NO_ROLL.has(action.kind) || (touchKind(action) && onOther);
  const options = {
    ...(action.id === 'load' ? { sourceGearId: source } : {}),
    ...(def?.key === 'traumaPatch' && !wireless ? { wireless: false } : {}),
    ...(gm && touchKind(action) && onOther && unwilling ? { unwilling: true } : {}),
  };
  const supplies = (actor.gear || []).filter((g) => def && isSupplyFor(g, def)).reduce((n, g) => n + qtyOfGear(g), 0);
  const empty = action.consume === 'qty' ? qtyOfGear(item) < 1 : action.consume === 'uses' && !action.allowEmpty ? (usesLeft(item, def) ?? 0) < 1 : false;
  // Device: on → off, off → on; a directional jammer needs the point aimed on the map (right-click → « Aim at this point »).
  const dev = action.kind === 'device' ? deviceInfo(item) : null;
  const amap = attackMap(game);
  const aimPt = dev?.aim && ui.aimPoint && amap && ui.aimPoint.mapId === amap.id ? ui.aimPoint : null;
  const wantOn = dev ? reaim || !dev.on : false;
  const needAim = !!dev?.aim && wantOn && !aimPt;
  const rating = def ? gearRating(item, def) : 1;
  const go = async () => {
    setBusy(true);
    try {
      const r = await send<UseReply>('gear/use', {
        actorId: actor.id, gearId: item.id, actionId: action.id, ...(target && target !== actor.id ? { targetActorId: target } : {}),
        mapId: amap?.id || null, ...(rolls ? { modifier, explode: edge } : {}),
        ...(dev ? { options: { on: wantOn, ...(aimPt ? { aim: { x: aimPt.x, y: aimPt.y } } : {}) } } : Object.keys(options).length ? { options } : {}),
      });
      setReply(r);
      if (r.spent?.over) toast(t('Over what an Action Phase allows (1 Free + 2 Simple or 1 Complex, one attack)'), 'warn');
    } catch {}
    setBusy(false);
  };
  const title = t('{action} — {item}', { action: t(action.label), item: itemLabel(item) });
  return <Overlay title={title} onClose={onClose} width={440}>
    <div className="col gap-s gear-dialog">
      <div className="row wrap gap-s">
        <span className={'badge gear-cost gear-cost-' + action.cost} title={fight ? t('Counted on the tracker') : t('Not in a fight: no action counted')}>
          {t(COST_LABELS[action.cost])}{phase ? ` · ${t(phase.name)}` : ''}
        </span>
        {action.consume === 'qty' || !max ? <span className="badge mono" title={t('Quantity')}>{t('qty {n}', { n: qtyOfGear(item) })}</span> : null}
        {uses ? <span className={'badge mono' + (uses.left < 1 ? ' badge-red' : '')}>{uses.text}</span> : null}
        {max !== null && def?.supplyLabel ? <span className="faint small">{t('{supply}: {n}', { supply: t(def.supplyLabel), n: supplies })}</span> : null}
        <BookRef source={action.source} page={action.page} />
        {item.loaded ? <span className="badge badge-cyan">{t('Loaded: {dose}', { dose: itemLabel(item.loaded as Gear) })}</span> : null}
      </div>
      {action.id === 'load' && !reply && (loadable.length
        ? <Field label={t('Dose to load')}>
          <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
            {loadable.map((g) => <option key={g.id} value={g.id}>{itemLabel(g)} · {t('qty {n}', { n: qtyOfGear(g) })}</option>)}
          </select>
        </Field>
        : <div className="amber small">{t('No toxin or drug within reach.')}</div>)}
      {def?.key === 'traumaPatch' && !reply && <Toggle value={wireless} onChange={setWireless} label={t('Wireless: stabilized at once (no test)')} />}
      {gm && touchKind(action) && onOther && !reply && <Toggle value={unwilling} onChange={setUnwilling} label={t('Unwilling target: a melee touch attack first')} />}
      {touchKind(action) && onOther && !reply && <div className="muted small">{t('A hostile or unwilling target takes a melee touch attack (Unarmed Combat + AGI); the item is used only on a hit.')}</div>}
      {action.target !== 'self' && targets.length > 0 && <Field label={t('Target')}>
        <select className="input" value={target} onChange={(e) => setTarget(e.target.value)} disabled={!!reply}>
          {targets.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </Field>}
      {rolls && !reply && <div className="row wrap gap-s">
        <Field label={t('Modifier')}><NumberInput value={modifier} onChange={setModifier} min={-30} max={30} small /></Field>
        <Toggle value={edge} onChange={setEdge} label={t('Push the Limit (Edge)')} />
      </div>}
      {action.kind === 'consume' && !reply && <div className="muted small">{t('Uses one unit; the effects are applied by the GM.')}</div>}
      {dev && !reply && <div className="col gap-s small">
        <div><DeviceBadge item={item} /> {dev.kind === 'jam' && def?.device?.shape !== 'self' ? t('Jamming noise {r}, −1 per {m} m from the carrier.', { r: rating, m: def?.device?.falloffM || 5 }) : null}
          {dev.kind === 'whiteNoise' ? t('Perception −{r} to overhear a conversation within {m} m.', { r: rating, m: whiteNoiseRadius(rating, !item.wirelessOff) }) : null}
          {dev.kind === 'biomonitor' ? t('Alerts your team (and DocWagon) when you go down.') : null}
          {def?.device?.shape === 'self' ? t('Noise {r} on the wearer and their implants only.', { r: rating }) : null}</div>
        {dev.aim && wantOn ? aimPt ? <div>{t('Aimed at ({x}, {y}).', { x: aimPt.x, y: aimPt.y })}</div> : <div className="amber">{t('Pick a cell on the map: right-click → “Aim at this point”.')}</div> : null}
        {def?.device?.shape === 'self' ? <div className="faint">{t('Removing it without the key (GM): Hardware + Logic or Locksmith + Agility (8, 1 Complex Action) Extended Test; on yourself, Escape Artist + Agility (4), Complex Action.')}</div> : null}
      </div>}
      {empty && !reply && <div className="amber small">{action.consume === 'qty' ? t('None left.') : t('No uses left: restock it first.')}</div>}
      {reply && <div className="gear-result">
        {reply.roll ? <div className="row wrap gap-s"><DiceFaces roll={reply.roll} small /><RollBadges roll={reply.roll} /></div> : null}
        <div>{reply.result?.message ? t(reply.result.message.t, reply.result.message.params) : t('Done.')}</div>
      </div>}
      <div className="row gap-s gear-actions">
        {reply
          ? <Button small variant="primary" onClick={onClose}>{t('Close')}</Button>
          : <Button small variant="primary" disabled={busy || empty || needAim || (targets.length > 0 && !target) || (action.id === 'load' && !source)} onClick={go}>{dev ? (reaim ? t('Re-aim') : deviceLabel(item, action)) : t(action.label)}</Button>}
      </div>
    </div>
  </Overlay>;
}
