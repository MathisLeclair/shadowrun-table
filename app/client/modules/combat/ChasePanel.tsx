// Chase Combat tracker (Initiative dock, SR5 p. 203-205): the GM's road of the Combat Turn (environment, terrain, difficulty,
// light), the quarry and the pursuers' Chase Ranges, driving and Chase Actions, the Vehicle Tests owed, the chase history.
// Server: server/modules/34-vehicles.ts (chase/*). Initiative itself stays on the tracker below.
import { useState } from 'react';
import { Button, NumberInput, Select, Toggle, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { useUI } from '../../lib/ui-store.ts';
import { setTarget } from './attack-common.ts';
import { t, tk, tn } from '../../lib/i18n.ts';
import {
  CHASE_ACTIONS, CHASE_ACTION_LABELS, CHASE_RANGES, CHASE_RANGE_LABELS, CHASE_RANGE_METERS, TERRAINS, VEHICLE_THRESHOLDS, chaseActionNeedsShort, controlOf, isDrone,
  vehicleDestroyed, vehicleDisabled, vehicleStats, type ChaseActionId,
} from '/shared/vehicles.ts';
import { DEFAULT_MANEUVER, DEFAULT_STUNT, chaseTargetId, chaseThreshold, drivenThisTurn, middleOfRange, rangesLeft } from '/shared/chase.ts';
import { ENV_LEVEL_LABELS } from '/shared/combat.ts';
import { BookRef } from '../books/BookRef.tsx';
import { aboardList, interiorMap, openInterior } from '../sheet/interior.tsx';
import { itemLabel } from '../sheet/common.tsx';
import type { Actor, ChaseEnvironment, ChaseRange, ChaseState, ChaseVehicle, GameView, Vehicle } from '../../../shared/types.ts';

const act = (type: string, payload: object = {}) => send(type, payload).catch(() => null);
const sheet = (game: GameView, id: string | null | undefined): Actor | null => {
  const a = id ? game.actors?.[id] : null;
  return a && 'attributes' in a ? a : null;
};
const ENV_LABEL: Record<ChaseEnvironment, string> = { speed: tk('Speed'), handling: tk('Handling') };

type Road = Pick<ChaseState, 'environment' | 'terrain' | 'maneuver' | 'stunt' | 'light' | 'visibility' | 'wind'>;
const difficulty = (n: number): string => {
  const x = VEHICLE_THRESHOLDS.find((d) => d.value === n);
  return x ? `${t(x.label)} (${n})` : String(n);
};
/** GM: the road of the Combat Turn. Difficulties are thresholds before the terrain (SR5 p. 199-204). */
function RoadFields({ road, onChange }: { road: Road; onChange: (patch: Partial<Road>) => void }) {
  const steps = [...VEHICLE_THRESHOLDS.map((x) => x.value), 5, 6].map((n) => ({ value: String(n), label: difficulty(n) }));
  const levels = (k: 'light' | 'visibility' | 'wind') => ENV_LEVEL_LABELS[k].map((l, i) => ({ value: String(i), label: t(l) }));
  return <div className="chase-road">
    <label><span>{t('Environment')}</span><Select value={road.environment} onChange={(e) => onChange({ environment: e as ChaseEnvironment })} options={(['speed', 'handling'] as ChaseEnvironment[]).map((e) => ({ value: e, label: t(ENV_LABEL[e]) }))} /></label>
    <label title={t(TERRAINS.find((x) => x.value === road.terrain)?.hint || '')}><span>{t('Terrain')}</span><Select value={String(road.terrain)} onChange={(x) => onChange({ terrain: Number(x) })} options={TERRAINS.map((x) => ({ value: String(x.value), label: `${t(x.label)} +${x.value}` }))} /></label>
    <label title={t('Threshold to gain or lose ground, and to regain control')}><span>{t('Driving difficulty')}</span><Select value={String(road.maneuver ?? DEFAULT_MANEUVER)} onChange={(x) => onChange({ maneuver: Number(x) })} options={steps} /></label>
    <label title={t('Threshold of the quarry\'s stunts')}><span>{t('Stunt difficulty')}</span><Select value={String(road.stunt ?? DEFAULT_STUNT)} onChange={(x) => onChange({ stunt: Number(x) })} options={steps} /></label>
    <label><span>{t('Light')}</span><Select value={String(road.light || 0)} onChange={(x) => onChange({ light: Number(x) })} options={levels('light')} /></label>
    <label><span>{t('Visibility')}</span><Select value={String(road.visibility || 0)} onChange={(x) => onChange({ visibility: Number(x) })} options={levels('visibility')} /></label>
    <label title={t('Ranged attacks only')}><span>{t('Wind')}</span><Select value={String(road.wind || 0)} onChange={(x) => onChange({ wind: Number(x) })} options={levels('wind')} /></label>
  </div>;
}

/** Can the user drive this chase vehicle (GM, the owner's or the driver's player)? */
function canDrive(game: GameView, cv: ChaseVehicle): boolean {
  if (game.me?.role === 'gm') return true;
  const own = game.me?.characterIds || [];
  if (own.includes(cv.actorId)) return true;
  const v = sheet(game, cv.actorId)?.vehicles?.find((x) => x.id === cv.vehicleId);
  return !!v?.driverId && own.includes(v.driverId);
}

export default function ChasePanel({ game }: { game: GameView }) {
  const gm = game.me?.role === 'gm';
  const c = game.chase;
  const [setup, setSetup] = useState(false);
  if (!c?.active) {
    if (!gm) return null;
    return setup ? <ChaseSetup game={game} onClose={() => setSetup(false)} /> : <div className="row gap-s"><Button small variant="ghost" onClick={() => setSetup(true)} title={t('Chase Combat between vehicles (SR5 p. 203)')}>🏁 {t('Start a chase')}</Button></div>;
  }
  const quarry = c.vehicles.filter((x) => x.role === 'quarry');
  const pursuers = c.vehicles.filter((x) => x.role === 'pursuer');
  const turns = !!game.combat?.active; // the initiative tracker runs the turns
  const vehicleOf = (cv: ChaseVehicle) => sheet(game, cv.actorId)?.vehicles?.find((x) => x.id === cv.vehicleId);
  // Vehicles that will go out of control at the end of the turn (SR5 p. 202).
  const idle = c.vehicles.filter((cv) => {
    const v = vehicleOf(cv);
    return !!v && !cv.uncontrolled && !vehicleDestroyed(v) && !vehicleDisabled(v) && !drivenThisTurn(cv, c.round, v);
  });
  const idleNpcs = idle.filter((cv) => game.actors?.[cv.actorId]?.type === 'npc');
  const end = async () => {
    if (await confirmAction(t('End the chase?'))) act('chase/end');
  };
  return <div className="chase">
    <div className="chase-head">
      <strong>🏁 {t('Chase — turn {n}', { n: c.round })}</strong>
      <BookRef source="SR5" page={203} />
      {gm ? <div className="row gap-s">
        {!turns && <Button small onClick={() => act('chase/round')}>{t('Next turn')}</Button>}
        <Button small variant="ghost" onClick={end}>✕</Button>
      </div> : <span className="faint small">{t('{env} environment', { env: t(ENV_LABEL[c.environment]) })} · {t('terrain +{n}', { n: c.terrain })}</span>}
    </div>
    {gm && <RoadFields road={c} onChange={(patch) => act('chase/update', patch)} />}
    {gm && turns && <div className="faint small">{t('The turns follow the initiative tracker.')}</div>}
    {!gm && <div className="faint small">{t('Driving difficulty')}: {difficulty(chaseThreshold(c, 'catchUp'))} · {t('Stunt difficulty')}: {difficulty(chaseThreshold(c, 'stunt'))}{c.light ? ` · ${t(ENV_LEVEL_LABELS.light[c.light])}` : ''}{c.visibility ? ` · ${t(ENV_LEVEL_LABELS.visibility[c.visibility])}` : ''}{c.wind ? ` · ${t(ENV_LEVEL_LABELS.wind[c.wind])}` : ''}</div>}
    <div className="faint small">{c.environment === 'speed' ? t('Speed environment: tests limited by Speed.') : t('Handling environment: tests limited by Handling.')}</div>
    {gm && idle.length > 0 && <div className="row wrap gap-s chase-idle">
      <span className="grow small">{t('Not driven yet this turn: {list}. Out of control at the end of the turn.', { list: idle.map((x) => x.name).join(', ') })}</span>
      {idleNpcs.length > 0 && <Button small onClick={() => act('chase/drive', { ids: idleNpcs.map((x) => x.id) })} title={t('Control vehicle (Complex Action, no test) for every NPC driver')}>{t('NPCs drive')}</Button>}
    </div>}
    {quarry.map((cv) => <ChaseRow key={cv.id} game={game} cv={cv} />)}
    {pursuers.map((cv) => <ChaseRow key={cv.id} game={game} cv={cv} />)}
    {(c.pending || []).length > 0 && <div className="chase-pending">
      {c.pending.map((p) => {
        const cv = c.vehicles.find((x) => x.id === p.chaseVehicleId);
        if (!cv) return null;
        return <div className="row wrap gap-s" key={p.id}>
          <span className="grow small"><b>{cv.name}</b>: {t('Vehicle Test ({n})', { n: p.threshold + (p.terrain || 0) })} — {t(p.reason.t, p.reason.params)} · <span className="faint">{p.onFail === 'crash' ? t('failure: crash') : p.onFail === 'fallBack' ? t('failure: falls back') : t('failure: out of control')}</span></span>
          {canDrive(game, cv) && <Button small variant="primary" onClick={() => act('chase/resolve', { pendingId: p.id })}>🎲 {t('Roll')}</Button>}
          {gm && <Button small variant="ghost" onClick={() => act('chase/dismiss', { pendingId: p.id })}>✕</Button>}
        </div>;
      })}
    </div>}
    {(c.events || []).length > 0 && <div className="chase-events">
      {c.events.slice(0, 5).map((e) => <div key={e.id} className="small faint">{t(e.text.t, e.text.params)}</div>)}
    </div>}
  </div>;
}

function ChaseRow({ game, cv }: { game: GameView; cv: ChaseVehicle }) {
  const gm = game.me?.role === 'gm';
  const c = game.chase!;
  const owner = sheet(game, cv.actorId);
  const v: Vehicle | undefined = owner?.vehicles?.find((x) => x.id === cv.vehicleId);
  const mine = canDrive(game, cv);
  const inside = v ? interiorMap(game, v) : null;
  const aboard = aboardList(game, inside);
  const targeted = useUI().targetTokenId === chaseTargetId(cv);
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<ChaseActionId>(cv.role === 'quarry' ? 'breakAway' : 'catchUp');
  const others = c.vehicles.filter((x) => x.id !== cv.id && x.role !== cv.role && !x.crashed);
  const [targetId, setTargetId] = useState('');
  const range = (x: ChaseVehicle) => (x.role === 'pursuer' ? x.range || 'medium' : null);
  const shortWith = (x: ChaseVehicle) => (cv.role === 'pursuer' ? range(cv) === 'short' && x.role === 'quarry' : range(x) === 'short');
  const actions = CHASE_ACTIONS.filter((a) => a !== 'stunt' || cv.role === 'quarry');
  const needsTarget = chaseActionNeedsShort(action);
  const targets = needsTarget ? others.filter(shortWith) : cv.role === 'quarry' ? others : [];
  const live = !!v && !cv.crashed && !cv.lost && !vehicleDestroyed(v) && !vehicleDisabled(v);
  const driven = !!v && drivenThisTurn(cv, c.round, v);
  const left = v ? rangesLeft(cv, vehicleStats(v).accel) : 0;
  const regain = () => act('vehicle/roll', { actorId: cv.actorId, vehicleId: cv.vehicleId, test: 'control', threshold: chaseThreshold(c, 'catchUp'), terrain: c.terrain, env: c.environment });
  const go = () => act('chase/action', { id: cv.id, action, ...(targetId && targets.some((x) => x.id === targetId) ? { targetId } : {}) });
  const flag = (k: 'uncontrolled' | 'lost' | 'crashed' | 'hidden', label: string, cls: string) => (cv[k] ? <span className={'badge ' + cls}>{t(label)}</span> : null);
  return <div className={'chase-row' + (cv.role === 'quarry' ? ' quarry' : '') + (cv.crashed || cv.lost ? ' out' : '')}>
    <div className="row wrap gap-s">
      <span className="grow"><b>{cv.name}</b> <span className="faint small">{owner?.name}{v ? ` · ${controlOf(v) === 'auto' ? t('Autopilot') : t('Driven')}` : ''}</span></span>
      {cv.role === 'quarry' ? <span className="badge badge-amber">{t('quarry')}</span> : null}
      {live && !cv.uncontrolled && !driven && (gm || mine) ? <span className="badge badge-dim" title={t('A Complex Action driving each Combat Turn, or it goes out of control (SR5 p. 202)')}>{t('needs driving')}</span> : null}
      {flag('uncontrolled', tk('out of control'), 'badge-red')}{flag('lost', tk('lost'), 'badge-dim')}{flag('crashed', tk('crashed'), 'badge-red')}{flag('hidden', tk('hidden'), 'badge-dim')}
      {v && vehicleDestroyed(v) ? <span className="badge badge-red">{t('destroyed')}</span> : null}
      {v && !isDrone(v) && (gm || mine || inside) && <Button small variant="ghost" onClick={() => openInterior(cv.actorId, cv.vehicleId)}
        title={aboard.length ? `${t('Aboard')}: ${aboard.map((a) => a.actor?.name || a.token.name).join(', ')}` : t('Interior')}>🚘{aboard.length ? ` ${aboard.length}` : ''}</Button>}
      {(gm || !mine) && !cv.lost && <Button small variant={targeted ? 'accent' : 'ghost'} onClick={() => setTarget(chaseTargetId(cv))} title={targeted ? t('Stop targeting') : t('Target it: your next attack aims at this vehicle or someone aboard')}>🎯</Button>}
      {(mine || gm) && !cv.crashed && <Button small variant={open ? 'accent' : 'ghost'} onClick={() => setOpen(!open)}>{t('chase::Act')}</Button>}
    </div>
    {cv.role === 'pursuer' && <div className="chase-ranges">
      {CHASE_RANGES.map((r: ChaseRange) => <button key={r} type="button" disabled={!gm} className={'chase-range' + (range(cv) === r && !cv.lost ? ' on' : '')}
        onClick={() => act('chase/set', { id: cv.id, patch: { range: r, lost: false } })} title={`${CHASE_RANGE_METERS[c.environment][r]} m`}>{t(CHASE_RANGE_LABELS[r])}</button>)}
    </div>}
    {cv.uncontrolled && <div className="row wrap gap-s small">
      <span className="grow chase-warn">{t('−2 to every action aboard until a Vehicle Test regains control.')}</span>
      {mine && live && <Button small variant="primary" onClick={regain}>🎲 {t('Regain control ({n})', { n: chaseThreshold(c, 'catchUp') + c.terrain })}</Button>}
    </div>}
    {cv.glitch && !cv.crashed && <div className="row wrap gap-s small">
      <span className="grow chase-warn">{cv.glitch === 'critical' ? t('Critical glitch at the wheel: a crash.') : t('Glitch at the wheel: nearly always a crash.')}</span>
      {gm && <><Button small variant="danger" onClick={() => act('vehicle/crash', { actorId: cv.actorId, vehicleId: cv.vehicleId })}>{t('Crash')}</Button>
        <Button small variant="ghost" onClick={() => act('chase/set', { id: cv.id, patch: { glitch: false } })}>{t('No crash')}</Button></>}
    </div>}
    {gm && open && <div className="row wrap gap-s small">
      <Toggle value={!!cv.uncontrolled} onChange={(on) => act('chase/set', { id: cv.id, patch: { uncontrolled: on } })} label={t('out of control')} />
      <Toggle value={!!cv.crashed} onChange={(on) => act('chase/set', { id: cv.id, patch: { crashed: on } })} label={t('crashed')} />
      {cv.role === 'pursuer' && <Toggle value={!!cv.lost} onChange={(on) => act('chase/set', { id: cv.id, patch: { lost: on } })} label={t('lost')} />}
      {cv.role === 'pursuer' && !cv.lost && <label className="row gap-s" title={t('Exact distance to the quarry, for the range of attacks. Until you set it: the middle of the Chase Range.')}>
        <span>{t('Distance (m)')}</span><NumberInput small value={cv.meters ?? middleOfRange(c.environment, cv.range || 'medium')} min={0} max={2000} onChange={(n) => act('chase/set', { id: cv.id, patch: { meters: n } })} />
      </label>}
      <Toggle value={!!cv.hidden} onChange={(on) => act('chase/set', { id: cv.id, patch: { hidden: on } })} label={t('hidden')} />
      <Button small variant="ghost" onClick={() => act('vehicle/crash', { actorId: cv.actorId, vehicleId: cv.vehicleId })}>{t('Crash')}</Button>
      <Button small variant="ghost" onClick={() => act('chase/remove', { id: cv.id })}>{t('Remove')}</Button>
    </div>}
    {open && mine && !cv.crashed && <div className="row wrap gap-s chase-act">
      <Select value={action} onChange={(a) => setAction(a as ChaseActionId)} options={actions.map((a) => ({ value: a, label: t(CHASE_ACTION_LABELS[a]) + (chaseActionNeedsShort(a) ? ` (${t(CHASE_RANGE_LABELS.short)})` : '') }))} />
      {!needsTarget && <span className="faint small">{t('Threshold')} {chaseThreshold(c, action)}{c.terrain ? ` + ${c.terrain}` : ''}</span>}
      {(action === 'catchUp' || action === 'breakAway') && <span className="faint small" title={t('At most the vehicle\'s Acceleration over the Combat Turn (SR5 p. 199)')}>· {tn(left, 'one::{n} range left this turn', 'other::{n} ranges left this turn')}</span>}
      {targets.length > 0 && <Select value={targetId} onChange={setTargetId} options={[...(needsTarget ? [] : [{ value: '', label: t('all pursuers') }]), ...targets.map((x) => ({ value: x.id, label: x.name }))]} />}
      <Button small variant="primary" disabled={needsTarget && !targets.length} onClick={go} title={needsTarget && !targets.length ? t('Short range only') : undefined}>🎲 {t('Go')}</Button>
      {live && !driven && !cv.uncontrolled && <Button small variant="ghost" onClick={() => act('chase/drive', { ids: [cv.id] })} title={t('Complex Action, no test (SR5 p. 203)')}>{t('Control vehicle')}</Button>}
    </div>}
  </div>;
}

/** GM: who is in the chase, as quarry or pursuer, at which range. */
function ChaseSetup({ game, onClose }: { game: GameView; onClose: () => void }) {
  const [road, setRoad] = useState<Road>({ environment: 'speed', terrain: 0, maneuver: DEFAULT_MANEUVER, stunt: DEFAULT_STUNT, light: 0, visibility: 0, wind: 0 });
  const [roles, setRoles] = useState<Record<string, string>>({});
  const list: Array<{ key: string; owner: Actor; v: Vehicle }> = [];
  for (const a of Object.values(game.actors || {})) {
    if (!a || !('attributes' in a)) continue;
    for (const v of a.vehicles || []) if (v) list.push({ key: `${a.id}:${v.id}`, owner: a, v });
  }
  const start = () => {
    const vehicles = list.filter((x) => roles[x.key]).map((x) => ({ actorId: x.owner.id, vehicleId: x.v.id, role: roles[x.key] === 'quarry' ? 'quarry' : 'pursuer', range: roles[x.key] === 'quarry' ? undefined : roles[x.key] }));
    act('chase/start', { ...road, vehicles }).then((r) => r && onClose());
  };
  return <div className="chase">
    <div className="chase-head"><strong>🏁 {t('New chase')}</strong><BookRef source="SR5" page={203} /></div>
    <RoadFields road={road} onChange={(patch) => setRoad({ ...road, ...patch })} />
    {!list.length && <div className="muted small">{t('No vehicle on any sheet.')}</div>}
    {list.map((x) => <div className="chase-setup-row" key={x.key}>
      <span className="small"><b>{itemLabel(x.v)}</b><br /><span className="faint">{x.owner.name}</span></span>
      <Select value={roles[x.key] || ''} onChange={(r) => setRoles({ ...roles, [x.key]: r })} options={[
        { value: '', label: t('— not in it —') }, { value: 'quarry', label: t('quarry') },
        ...CHASE_RANGES.map((r) => ({ value: r, label: t('pursuer · {range}', { range: t(CHASE_RANGE_LABELS[r]) }) })),
      ]} />
    </div>)}
    <div className="row spread">
      <Button small variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
      <Button small variant="primary" disabled={!Object.values(roles).some(Boolean)} onClick={start}>{t('Start the chase')}</Button>
    </div>
  </div>;
}
