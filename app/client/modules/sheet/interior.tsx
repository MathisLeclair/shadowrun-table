// Vehicle interior window (global, registry.ts): the inside map of a vehicle in a floating panel over whatever is on screen —
// opened by double-clicking a vehicle token, the « Interior » button of a vehicle card or of the chase panel (no street map
// needed). Players drag their runner to a seat; the driver's seat puts its sitter at the controls (server: 34-vehicles
// vehicle/board, vehicle/leave, maps/moveToken; server/lib/interiors.ts). The GM furnishes the map in the Maps tab.
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Badge, Button, Select, Toggle, confirmAction, promptText } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { useUI, setUI, goTab, openSheet, toast } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';
import { categoryLabel, itemLabel } from './common.tsx';
import { vehicleKnown } from './vehicle-known.ts';
import { MapCanvas, type MapHandlers, type MapPointerInfo } from '../map/MapCanvas.tsx';
import { dispoLabel } from '../map/renderer.ts';
import { ContextMenu, DispositionChips, PLAYER_STATUSES, STATUSES, StatusChips, TORCH, updateTokens } from '../map/TokenMenu.tsx';
import { openSocial } from '../social/common.tsx';
import { openLoot } from '../shop/loot-open.ts';
import { seatAt } from '/shared/interiors.ts';
import type { MapRenderer, MapScene } from '../map/renderer.ts';
import type { GameMap, GameView, Token, Vehicle, ViewActor } from '../../../shared/types.ts';
import './interior.css';

/** Open the interior window of a vehicle. */
export function openInterior(actorId: string, vehicleId: string): void {
  setUI({ interior: { actorId, vehicleId } });
}

/** The interior map of a vehicle as this user receives it (GM: all maps; players: `interiors`, or the shown map). */
export function interiorMap(game: GameView, v: Vehicle | null | undefined): GameMap | null {
  const id = v?.interiorMapId;
  if (!id) return null;
  return game.interiors?.[id] || game.maps?.[id] || null;
}

/** People aboard (character tokens on the interior) with their actor, for the vehicle cards and the window. */
export function aboardList(game: GameView, map: GameMap | null): Array<{ token: Token; actor: ViewActor | null }> {
  return (map?.tokens || []).filter((tk) => tk.actorId && !tk.vehicleId).map((tk) => ({ token: tk, actor: game.actors?.[tk.actorId!] || null }));
}

const quiet = () => {};

/** A vehicle and its owner as this user knows them, to show its inside. A player sees an NPC's vehicle only through its interior map (no sheet): a stand-in named after the map. */
export function vehicleInside(game: GameView, actorId: string, vehicleId: string): { owner: ViewActor; vehicle: Vehicle } | null {
  const owner = game.actors?.[actorId];
  if (!owner) return null;
  const shownMap = Object.values(game.interiors || {}).find((m) => m.interior?.actorId === actorId && m.interior.vehicleId === vehicleId);
  const seated = shownMap?.interior?.seated; // the one in the driver's seat, for those aboard who don't have the vehicle
  const vehicle = vehicleKnown(game, actorId, vehicleId)?.v
    || (shownMap ? { id: vehicleId, name: shownMap.name, interiorMapId: shownMap.id, ...(seated ? { driverId: seated } : {}) } as Vehicle : null);
  return vehicle ? { owner, vehicle } : null;
}

export default function InteriorWindow({ game }: GameProps) {
  const ui = useUI();
  const open = ui.interior as { actorId: string; vehicleId: string } | null | undefined;
  const found = open ? vehicleInside(game, open.actorId, open.vehicleId) : null;
  return open && found ? <Panel key={`${open.actorId}:${open.vehicleId}`} game={game} {...found} /> : null;
}

type InsideProps = { game: GameView; owner: ViewActor; vehicle: Vehicle };

/** The inside itself: who drives, the map, who is aboard, getting in and out. In the window, and in the chase view. */
export function InteriorBody({ game, owner, vehicle }: InsideProps) {
  const gm = game.me.role === 'gm';
  const mine = new Set(game.me.characterIds || []);
  const map = interiorMap(game, vehicle);
  const canManage = gm || mine.has(owner.id) || (!!vehicle.driverId && mine.has(vehicle.driverId));
  const inChase = !!game.chase?.active && game.chase.vehicles.some((cv) => cv.actorId === owner.id && cv.vehicleId === vehicle.id && !cv.crashed);
  const aboard = aboardList(game, map);
  const aboardIds = new Set(aboard.map((a) => a.token.actorId));
  const driverId = vehicle.control === 'auto' ? null : vehicle.driverId || owner.id;
  const driver = driverId ? game.actors?.[driverId] : null;
  // Its upgrades: the mods when this user has the vehicle, else what its interior shows.
  const upgrades = (vehicle.mods || []).length
    ? (vehicle.mods || []).map((m) => ({ id: m.id, label: itemLabel(m) + (m.rating ? ` ${m.rating}` : ''), title: categoryLabel(m) }))
    : (map?.interior?.fittings || []).map((f) => ({ id: f.kind, label: f.name, title: '' }));
  const [busy, setBusy] = useState(false);
  const [gmPick, setGmPick] = useState('');

  const run = async (p: Promise<unknown>) => {
    setBusy(true);
    try {
      await p;
    } catch {
      // error toast shown by send()
    } finally {
      setBusy(false);
    }
  };
  const board = (passengerId: string) => run(send('vehicle/board', { actorId: owner.id, vehicleId: vehicle.id, passengerId }));
  const leave = (passengerId: string) => run(send('vehicle/leave', { passengerId }));
  // GM: the real cabin of its 3D model as the floor plan (3D vehicle packs), or the usual one.
  const real = !!map?.interior?.cabin;
  const look = game.vehicleLooks?.models[game.vehicleLooks.vehicles[`${owner.id}/${vehicle.id}`]];
  const remake = async () => {
    if (await confirmAction(t('Make this interior again? What you added to it is lost; the people aboard stay.'))) run(send('vehicle/interior', { actorId: owner.id, vehicleId: vehicle.id, cabin: !real }));
  };

  // My runners who could get in (players), or anyone (GM: the PCs and the characters on the shown map).
  const candidates = useMemo(() => {
    const ids = gm
      ? [...new Set([
        ...Object.values(game.actors || {}).filter((a) => a?.type === 'pc').map((a) => a.id),
        ...(game.maps?.[game.scene?.activeMapId || '']?.tokens || []).filter((tk) => tk.actorId && !tk.vehicleId).map((tk) => tk.actorId as string),
      ])]
      : [...mine];
    return ids.filter((id) => !aboardIds.has(id) && game.actors?.[id]).map((id) => game.actors[id]);
  }, [gm, game.actors, game.maps, game.scene?.activeMapId, aboard.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return <>
    <div className="vi-bar small">
      <span title={t('Who drives: the one in the driver\'s seat')}>{t('Driver')}: <b>{vehicle.control === 'auto' ? t('Autopilot') : driver?.name || '—'}</b></span>
      {inChase
        ? <span className="badge badge-amber">{t('In a chase: moving')}</span>
        : canManage
          ? <Toggle value={!!vehicle.moving} onChange={(v) => send('vehicle/control', { actorId: owner.id, vehicleId: vehicle.id, moving: v }).catch(quiet)} label={t('Moving')}
            title={t('People aboard get +3 on defense while it moves (SR5 p. 189)')} />
          : <span className="badge badge-dim">{vehicle.moving ? t('Moving') : t('Parked')}</span>}
      {gm && map?.interior && owner.type !== 'pc' && <Toggle value={!!map.interior.shown} label={t('Players see inside')}
        onChange={(v) => send('vehicle/interior', { actorId: owner.id, vehicleId: vehicle.id, shown: v }).catch(quiet)} />}
    </div>
    {map
      ? <InteriorCanvas game={game} map={map} />
      : <div className="vi-empty">
        {gm || canManage || owner.type === 'pc'
          ? <Button variant="primary" disabled={busy} onClick={() => run(send('vehicle/interior', { actorId: owner.id, vehicleId: vehicle.id }))}>{t('Make the interior')}</Button>
          : <span className="muted">{t('You can\'t see inside.')}</span>}
      </div>}
    <div className="vi-people">
      {upgrades.length > 0 && <details className="vi-mods">
        <summary className="small muted">{t('Upgrades ({n})', { n: upgrades.length })}</summary>
        <div className="vi-row">{upgrades.map((u) => <span className="vi-mod small" key={u.id} title={u.title}>{u.label}</span>)}</div>
      </details>}
      {aboard.length > 0 && <div className="vi-row">
        <span className="small muted">{t('Aboard')}:</span>
        {aboard.map(({ token, actor }) => <span className="vi-chip" key={token.id}>
          <a onClick={() => actor && openSheet(actor.id)}>{actor?.name || token.name}</a>
          {(gm || mine.has(token.actorId!)) && <button className="vi-x" disabled={busy} title={t('Get out')} onClick={() => leave(token.actorId!)}>⏏</button>}
        </span>)}
      </div>}
      {(map || gm || owner.type === 'pc' || canManage) && <div className="vi-row">
        {gm
          ? <>
            <Select value={gmPick} onChange={setGmPick} options={[{ value: '', label: t('Who gets in…') }, ...candidates.map((a) => ({ value: a.id, label: a.name }))]} />
            <Button small disabled={!gmPick || busy} onClick={() => { board(gmPick); setGmPick(''); }}>{t('Get in')}</Button>
          </>
          : candidates.map((a) => <Button small key={a.id} disabled={busy} onClick={() => board(a.id)}>{t('{name} gets in', { name: a.name })}</Button>)}
      </div>}
      <div className="vi-foot small faint">
        {gm ? t('Click someone then a seat, or drag them; whoever sits in the driver’s seat drives.') : t('Click a seat to move there, or drag your runner; whoever sits in the driver’s seat drives.')}
        {gm && map && <> <a onClick={() => { setUI({ mapsEditId: map.id }); goTab('maps'); }}>{t('Edit in Maps')}</a></>}
        {gm && map && (look?.cabin || real) && <> · <a onClick={remake}>{real ? t('Use the usual plan') : t('Use the 3D model’s cabin')}</a></>}
      </div>
    </div>
  </>;
}

/** The floating window around it. */
function Panel({ game, owner, vehicle }: InsideProps) {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({ x: Math.max(16, window.innerWidth - 460), y: 90 }));
  const close = () => setUI({ interior: null });
  // Drag the window by its title bar.
  const drag = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input, select, label')) return;
    const sx = e.clientX - pos.x, sy = e.clientY - pos.y;
    const move = (ev: PointerEvent) => setPos({ x: Math.max(0, Math.min(window.innerWidth - 120, ev.clientX - sx)), y: Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - sy)) });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return <div className="vi-window" style={{ left: pos.x, top: pos.y }} role="dialog" aria-label={t('{vehicle} — interior', { vehicle: itemLabel(vehicle) })}>
    <div className="vi-head" onPointerDown={drag}>
      <b className="vi-title">🚘 {itemLabel(vehicle)}</b>
      <span className="muted small">{owner.name}</span>
      <button className="vi-close" title={t('Close')} onClick={close}>✕</button>
    </div>
    <InteriorBody game={game} owner={owner} vehicle={vehicle} />
  </div>;
}

/**
 * The interior map: drag your own tokens (GM: any) from cell to cell, or click one then a seat or free floor (a player with one
 * runner aboard: just the seat); double-click a token for its sheet, right-click (touch: long press) for its menu.
 */
function InteriorCanvas({ game, map }: { game: GameView; map: GameMap }) {
  const gm = game.me.role === 'gm';
  const mine = new Set(game.me.characterIds || []);
  const rRef = useRef<MapRenderer | null>(null);
  const dragRef = useRef<Token | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; tokenId: string } | null>(null);
  const menuTok = menu ? map.tokens.find((x) => x.id === menu.tokenId) : null;
  const openMenu = (info: MapPointerInfo) => {
    const tok = rRef.current?.tokenAt(info.fx, info.fy);
    setMenu(tok ? { x: info.clientX, y: info.clientY, tokenId: tok.id } : null);
  };
  const own = map.tokens.filter((x) => x.actorId && !x.vehicleId && (gm || mine.has(x.actorId)));
  const chosen = own.find((x) => x.id === picked) || (!gm && own.length === 1 ? own[0] : null);
  const scene = useMemo((): MapScene => ({
    map, actors: game.actors, role: gm ? 'gm' : 'player', me: game.me, selected: new Set(chosen ? [chosen.id] : []), gmLayer: false, editor: false, fog: null, unseen: null,
  }), [map, game.actors, game.me, gm, chosen?.id]);
  const handlers: MapHandlers = {
    onDown(info) {
      const tok = rRef.current?.tokenAt(info.fx, info.fy);
      if (!tok || !(gm || (tok.actorId && mine.has(tok.actorId)))) return false;
      dragRef.current = tok;
      return true;
    },
    onMove(info) {
      const tok = dragRef.current;
      const to = seatAt(map.interior?.seats, info.fx, info.fy) || { x: info.cx, y: info.cy };
      if (tok) rRef.current?.setOverlay({ ghosts: [{ token: tok, ...to }] });
    },
    onUp(info, moved) {
      const tok = dragRef.current;
      dragRef.current = null;
      rRef.current?.setOverlay(null);
      const to = seatAt(map.interior?.seats, info.fx, info.fy) || { x: info.cx, y: info.cy };
      if (tok && !moved) setPicked(tok.id === picked ? null : tok.id);
      if (!tok || !moved || (to.x === tok.x && to.y === tok.y)) return;
      send('maps/moveToken', { mapId: map.id, tokenId: tok.id, ...to }).catch(quiet);
    },
    onCancel() {
      dragRef.current = null;
      rRef.current?.setOverlay(null);
    },
    onClick(info) {
      const to = seatAt(map.interior?.seats, info.fx, info.fy) || { x: info.cx, y: info.cy };
      const free = 'h.'.includes(map.tiles[to.y]?.[to.x] || '#') && !map.tokens.some((x) => x.x === to.x && x.y === to.y);
      if (!chosen || !free) return;
      send('maps/moveToken', { mapId: map.id, tokenId: chosen.id, ...to }).catch(quiet);
      setPicked(null);
    },
    onDblClick(info) {
      const tok = rRef.current?.tokenAt(info.fx, info.fy);
      if (tok?.actorId && game.actors?.[tok.actorId]) openSheet(tok.actorId);
    },
    onContext: openMenu,
    onLongPress: openMenu,
  };
  return <div className="vi-canvas">
    <MapCanvas key={`${map.id}:${map.width}x${map.height}`} rendererRef={rRef} scene={scene} handlers={handlers} />
    <button className="vi-fit" title={t('Re-center')} onClick={() => rRef.current?.fit()}>⤢</button>
    {menu && menuTok && <ContextMenu menu={menu} fixed onClose={() => setMenu(null)}>
      <InteriorTokenMenu game={game} map={map} tok={menuTok} onClose={() => setMenu(null)} />
    </ContextMenu>}
  </div>;
}

/** The menu of a token aboard: the map's (MapView.tsx) without what needs the street (aim, sneak, target), plus « Get out ». */
function InteriorTokenMenu({ game, map, tok, onClose }: { game: GameView; map: GameMap; tok: Token; onClose: () => void }) {
  const gm = game.me.role === 'gm';
  const mine = !!tok.actorId && (game.me.characterIds || []).includes(tok.actorId);
  const actor = tok.actorId ? game.actors?.[tok.actorId] : null;
  const person = !!actor && !tok.vehicleId;
  const item = (label: string, fn: () => unknown, danger = false) => (
    <button className={'map-menu-item' + (danger ? ' danger' : '')} onClick={() => { onClose(); fn(); }}>{label}</button>
  );
  const patch = (p: Record<string, unknown>) => updateTokens(map.id, [tok.id], p);
  const rename = async () => {
    const name = await promptText(t('Token name'), tok.name);
    if (name?.trim()) patch({ name: name.trim() });
  };
  return <>
    <div className="map-menu-head">
      {tok.name}
      {gm && <Badge color={({ pc: 'cyan', ally: 'green', neutral: 'amber', hostile: 'red' } as Record<string, string>)[tok.disposition] || 'dim'}>{dispoLabel(tok.disposition)}</Badge>}
    </div>
    {actor && item(t('Open the sheet'), () => openSheet(actor.id))}
    {person && !mine && item('💬 ' + t('Social test'), () => openSocial({ targetActorId: actor.id }))}
    {gm && person && actor.type === 'npc' && item('💰 ' + t('Loot…'), () => openLoot([actor.id]))}
    {gm && item(tok.hidden ? t('Show to players') : t('Hide from players'), () => patch({ hidden: !tok.hidden }))}
    {gm && <>
      <div className="map-menu-label">{t('Disposition')}</div>
      <DispositionChips mapId={map.id} targets={[tok]} />
      <div className="map-menu-label">{t('Status')}</div>
    </>}
    {(gm || mine) && <StatusChips mapId={map.id} targets={[tok]} statuses={gm ? STATUSES : PLAYER_STATUSES} />}
    {(gm || mine) && item(tok.light?.radius ? t('Turn off the light') : t('Turn on a flashlight'), () => patch({ light: tok.light?.radius ? null : TORCH }))}
    {gm && actor && item(t('Add to combat'), () => send('combat/add', { tokenIds: [tok.id] }).then(() => toast(t('Added to combat'), 'success'), quiet))}
    {gm && item(t('Rename…'), rename)}
    {person && (gm || mine) && item('⏏ ' + t('Get out'), () => send('vehicle/leave', { passengerId: actor.id }).catch(quiet))}
    {gm && !person && item(t('Remove from the map'), () => send('maps/removeToken', { mapId: map.id, tokenId: tok.id }).catch(quiet), true)}
  </>;
}
