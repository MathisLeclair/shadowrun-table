// The chase, in the Map tab while it runs (map/MapView.tsx): the road, the actions of the vehicle you are in (GM: of any
// vehicle), its inside, the tests owed and what just happened. SR5 p. 203-205. Server: 34-vehicles (chase/*).
import { useState } from 'react';
import { Button, Modal, NumberInput, Select, Toggle, confirmAction } from '../../lib/ui.tsx';
import { isNarrow, useUI } from '../../lib/ui-store.ts';
import { t, tk, tn } from '../../lib/i18n.ts';
import { CHASE_RANGE_LABELS, CONTROL_LABELS, controlOf, isDrone, vehicleDestroyed, vehicleDisabled, vehicleStats } from '/shared/vehicles.ts';
import { isR5 } from '/shared/chase-r5.ts';
import { chaseTargetId, chaseThreshold, middleOfRange, rangesLeft } from '/shared/chase.ts';
import { BookRef } from '../books/BookRef.tsx';
import { itemLabel } from '../sheet/common.tsx';
import { RollDialog } from '../sheet/RollDialog.tsx';
import { isReady } from '../sheet/tab-combat.tsx';
import { isUnarmed } from '../sheet/inventory.ts';
import { InteriorBody, aboardList, interiorMap, vehicleInside } from '../sheet/interior.tsx';
import { VehicleDialog, driverOf } from '../sheet/vehicles.tsx';
import { setTarget } from '../combat/attack-common.ts';
import ChaseSetup from './ChaseSetup.tsx';
import { RoadStrip } from './RoadStrip.tsx';
import { RoadPlan, RoadsAhead } from './Roads.tsx';
import { useDriveTest } from './drive.ts';
import { Card, Odds } from './ActionCard.tsx';
import { Drops, GearBadges, GmEffects, Magic } from './Gear.tsx';
import { hasRamPlate } from '/shared/chase-gear.ts';
import { R5Actions, R5Approvals, R5Flags, R5People, R5Speed, R5Turn } from './R5Actions.tsx';
import { RoadFields, act, STUCK_LABEL, canDrive, myRides, needsDriving, onAutopilot, rideOf, roadName, roadText, sheetOf, vehicleIn } from './chase-common.tsx';
import type { Actor, ChaseState, ChaseVehicle, GameView, Vehicle, Weapon } from '../../../shared/types.ts';
import { vehicleKnown } from '../sheet/vehicle-known.ts';
import type { RollPreset } from '../sheet/types.ts';
import './chase.css';

export default function ChaseView({ game }: { game: GameView }) {
  const gm = game.me.role === 'gm';
  const c = game.chase!;
  const targetId = useUI().targetTokenId;
  const [sel, setSel] = useState<string | null>(null);
  const mine = game.me.characterIds || [];
  const rides = myRides(game);
  // The vehicle whose panel is shown: the one picked, else the one my runner is in, the runner I logged in with first (GM: the first NPC's).
  const own = rides[0] || (gm ? c.vehicles.find((x) => game.actors?.[x.actorId]?.type === 'npc') || c.vehicles[0] : c.vehicles.find((x) => canDrive(game, x))) || null;
  const cv = c.vehicles.find((x) => x.id === sel && (gm || canDrive(game, x) || rides.includes(x))) || own;
  const idle = gm ? c.vehicles.filter((x) => needsDriving(game, x)) : [];
  const idleNpcs = idle.filter((x) => game.actors?.[x.actorId]?.type === 'npc');
  const pick = (x: ChaseVehicle) => {
    if (gm || canDrive(game, x) || rides.includes(x)) setSel(x.id);
    else if (!x.lost) setTarget(chaseTargetId(x));
  };
  const owed = (c.pending || []).map((p) => ({ p, cv: c.vehicles.find((x) => x.id === p.chaseVehicleId) })).filter((x) => x.cv);
  return (
    <div className="chase-view">
      {gm ? <><RoadPlan game={game} />
        <details open={!isNarrow()}><summary className="chase-fold">{t('Settings of this turn\'s road')}</summary><RoadFields road={c} r5={isR5(c)} onChange={(patch) => act('chase/update', patch)} /></details></>
        : <><div className="chase-roadline">{c.road && <><b>{roadName(c.road)}</b> — </>}{roadText(c, isR5(c))}</div><RoadsAhead game={game} /></>}
      <RoadStrip game={game} selectedId={cv?.id} targetId={targetId} onPick={pick} moving={gm && cv?.role === 'pursuer' ? cv : null} onMove={(range, front) => cv && act('chase/set', { id: cv.id, patch: { range, lost: false, ...(isR5(c) ? { front: !!front } : {}) } })} />
      {gm && over(c) && <div className="chase-idle"><span className="grow">{over(c) === 'free' ? t('No pursuer is left.') : t('The quarry is stopped.')}</span><EndChase game={game} /></div>}
      {gm && idle.length > 0 && <div className="chase-idle">
        <span className="grow">{t('Not driven yet this turn: {list}. Out of control at the end of the turn.', { list: idle.map((x) => x.name).join(', ') })}</span>
        {idleNpcs.length > 0 && <Button small onClick={() => act('chase/drive', { ids: idleNpcs.map((x) => x.id) })} title={t('Control vehicle (Complex Action, no test) for every NPC driver')}>{t('NPCs drive')}</Button>}
      </div>}
      <R5Approvals game={game} />
      {owed.length > 0 && <div className="chase-pending">
        {owed.map(({ p, cv: x }) => <div className="row wrap gap-s" key={p.id}>
          <span className="grow"><b>{x!.name}</b>: {p.personId ? t('Strength Test ({n})', { n: p.threshold }) : t('Vehicle Test ({n})', { n: p.threshold + (p.terrain || 0) })} — {t(p.reason.t, p.reason.params)} · <span className="muted">{p.onFail === 'crash' || p.onFail === 'land' ? t('failure: crash') : p.onFail === 'fall' ? t('failure: falls on the road') : p.onFail === 'drop' ? t('failure: weapon lost') : p.onFail === 'stall' ? t('failure: less Handling') : p.onFail === 'fallBack' ? t('failure: falls back') : p.onFail === 'lost' ? t('failure: it escapes') : p.onFail === 'gloved' ? t('failure: 2 ranges lost') : t('failure: out of control')}</span></span>
          {(p.personId ? gm || mine.includes(p.personId) : canDrive(game, x!)) && <Button small variant="primary" onClick={() => act('chase/resolve', { pendingId: p.id })}>🎲 {t('Roll')}</Button>}
          {gm && <Button small variant="ghost" onClick={() => act('chase/dismiss', { pendingId: p.id })} title={t('Dismiss')}>✕</Button>}
        </div>)}
      </div>}
      <div className="chase-cols">
        <div className="chase-panel">
          {cv ? <VehiclePanel key={cv.id} game={game} cv={cv} /> : <GetIn game={game} />}
        </div>
        <div className="chase-side">
          {cv && <Inside key={cv.id} game={game} cv={cv} />}
          <div className="chase-panel">
            <h3>{t('What just happened')}</h3>
            <ul className="chase-log">{(c.events || []).slice(0, 8).map((e) => <li key={e.id}>{t(e.text.t, e.text.params)}</li>)}</ul>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A player whose runner is in no vehicle of the chase: get into a runner's vehicle. */
function GetIn({ game }: { game: GameView }) {
  const mine = (game.me.characterIds || []).filter((id) => game.actors?.[id]);
  const open = game.chase!.vehicles.filter((cv) => game.actors?.[cv.actorId]?.type === 'pc' && cv.shape !== 'drone' && !cv.crashed);
  return <>
    <h3>{t('You are in no vehicle of the chase')}</h3>
    {mine.map((id) => <div className="row wrap gap-s" key={id}>
      {open.map((cv) => <Button small key={cv.id} onClick={() => act('vehicle/board', { actorId: cv.actorId, vehicleId: cv.vehicleId, passengerId: id })}>{t('{name} gets in: {vehicle}', { name: game.actors[id].name, vehicle: cv.name })}</Button>)}
    </div>)}
  </>;
}

/** The inside of the vehicle shown, folded on a phone. */
function Inside({ game, cv }: { game: GameView; cv: ChaseVehicle }) {
  const [open, setOpen] = useState(() => !isNarrow());
  const found = vehicleInside(game, cv.actorId, cv.vehicleId);
  if (!found || cv.shape === 'drone' || isDrone(found.vehicle)) return null;
  const count = aboardList(game, interiorMap(game, found.vehicle)).length;
  return (
    <div className="chase-panel chase-inside">
      <div className="row spread">
        <h3>🚘 {t('Inside: {vehicle}', { vehicle: cv.name })}{count ? ` (${count})` : ''}</h3>
        <Button small variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Hide') : t('Look inside')}</Button>
      </div>
      {open && <InteriorBody game={game} {...found} />}
    </div>
  );
}

function VehiclePanel({ game, cv }: { game: GameView; cv: ChaseVehicle }) {
  const known = vehicleKnown(game, cv.actorId, cv.vehicleId);
  const owner = known?.owner || sheetOf(game, cv.actorId);
  const v = known?.v;
  const drives = canDrive(game, cv);
  return <>
    <PanelHead game={game} cv={cv} v={v} />
    {cv.glitch && !cv.crashed && <div className="row wrap gap-s">
      <span className="grow chase-warn">{cv.glitch === 'critical' ? t('Critical glitch at the wheel: a crash.') : t('Glitch at the wheel: nearly always a crash.')}</span>
      {game.me.role === 'gm' && <>
        <Button small variant="danger" onClick={() => act('vehicle/crash', { actorId: cv.actorId, vehicleId: cv.vehicleId })}>{t('Crash')}</Button>
        <Button small variant="ghost" onClick={() => act('chase/set', { id: cv.id, patch: { glitch: false } })}>{t('No crash')}</Button>
      </>}
    </div>}
    {cv.uncontrolled && <div className="chase-warn">{isR5(game.chase) ? t('−2 to every action aboard until its driver controls it again (Control vehicle).') : t('−2 to every action aboard until a Vehicle Test regains control.')}</div>}
    {drives && owner && v && (isR5(game.chase) ? <R5Actions game={game} cv={cv} owner={owner} v={v} /> : <DriverActions game={game} cv={cv} owner={owner} v={v} />)}
    {isR5(game.chase) && <R5People game={game} cv={cv} />}
    <Drops game={game} cv={cv} v={v} />
    <Weapons game={game} cv={cv} owner={owner} v={v} />
    <Magic game={game} cv={cv} v={v} />
    {game.me.role === 'gm' && <GmEffects cv={cv} />}
    {game.me.role === 'gm' && <GmFlags game={game} cv={cv} />}
  </>;
}

function PanelHead({ game, cv, v }: { game: GameView; cv: ChaseVehicle; v: Vehicle | undefined }) {
  const gm = game.me.role === 'gm';
  const targeted = useUI().targetTokenId === chaseTargetId(cv);
  const owner = game.actors?.[cv.actorId];
  const driver = v && !onAutopilot(v) ? game.actors?.[v.driverId || cv.actorId] : null;
  const badge = (on: unknown, label: string, cls: string) => (on ? <span className={'badge ' + cls}>{t(label)}</span> : null);
  return (
    <div className="chase-panel-head">
      <h3>{cv.name}</h3>
      <span className="muted">{v ? [driver?.name || owner?.name, t(CONTROL_LABELS[controlOf(v)])].filter(Boolean).join(' · ') : owner?.name}</span>
      {cv.role === 'quarry' ? <span className="badge badge-amber">{t('quarry')}</span> : <span className="badge">{t(CHASE_RANGE_LABELS[cv.range || 'medium'])}{cv.front ? ` · ${t('in front')}` : ''}</span>}
      <R5Speed game={game} cv={cv} v={v} />
      {needsDriving(game, cv) && <span className="badge badge-amber" title={isR5(game.chase) ? t('The Control Vehicle action each Combat Turn, or it goes out of control (Rigger 5.0 p. 174)') : t('A Complex Action driving each Combat Turn, or it goes out of control (SR5 p. 202)')}>{t('needs driving')}</span>}
      {badge(cv.uncontrolled, tk('out of control'), 'badge-red')}{badge(cv.crashed, tk('crashed'), 'badge-red')}{badge(cv.wrecked, tk('destroyed'), 'badge-red')}{badge(cv.lost, tk('lost'), 'badge-dim')}{badge(cv.stuck, cv.stuck ? STUCK_LABEL[cv.stuck.how] : '', 'badge-red')}{badge(cv.leftBy, tk('nobody at the wheel'), 'badge-red')}<R5Turn cv={cv} /><GearBadges game={game} cv={cv} v={v} />{badge(cv.opposite, tk('going the other way'), 'badge-dim')}{badge(cv.gloved, tk('−2 to move'), 'badge-dim')}{badge(cv.hidden, tk('hidden'), 'badge-dim')}
      {isR5(game.chase) ? <BookRef source="R5" page={173} /> : <BookRef source="SR5" page={203} />}
      {gm && !cv.lost && <Button small variant={targeted ? 'accent' : 'ghost'} onClick={() => setTarget(chaseTargetId(cv))} title={targeted ? t('Stop targeting') : t('Target it: your next attack aims at this vehicle or someone aboard')}>🎯</Button>}
    </div>
  );
}

function DriverActions({ game, cv, owner, v }: { game: GameView; cv: ChaseVehicle; owner: Actor; v: Vehicle }) {
  const c = game.chase!;
  const test = useDriveTest(game, cv, owner, v);
  const [from, setFrom] = useState('');
  const [against, setAgainst] = useState('');
  const [busy, setBusy] = useState(false);
  if (cv.crashed || cv.stuck || vehicleDestroyed(v) || vehicleDisabled(v)) return null;
  const go = (type: string, payload: object) => {
    if (busy) return; // a double click is one action
    setBusy(true);
    act(type, payload).then(() => setBusy(false));
  };
  const others = c.vehicles.filter((x) => x.role !== cv.role && !x.crashed && !x.lost);
  const near = others.filter((x) => (cv.role === 'pursuer' ? cv : x).range === 'short');
  const quarry = cv.role === 'quarry';
  const lost = cv.lost && game.me.role !== 'gm' ? t('It has lost the quarry') : null;
  const left = rangesLeft(cv, vehicleStats(v).accel);
  const leftText = tn(left, 'one::{n} range left this turn', 'other::{n} ranges left this turn');
  const still = left ? null : t('No range left this turn (Acceleration)');
  // GM: a shortcut for the NPC drivers, never rolled by itself.
  const npc = game.me.role === 'gm' && owner.type === 'npc' && needsDriving(game, cv);
  const best = quarry ? 'breakAway' : cv.range === 'short' && near.length ? 'ram' : 'catchUp';
  const move = (id: 'catchUp' | 'breakAway') => {
    const x = test({ threshold: chaseThreshold(c, id), terrain: c.terrain, action: id });
    const to = quarry && others.some((o) => o.id === from) ? { targetId: from } : {};
    return <Card key={id} title={t(id === 'catchUp' ? tk('Catch-up') : tk('Break away'))} right={<Odds test={x} more={1} />} hint={npc && best === id} off={lost || (quarry && !others.length ? t('Nobody is following') : null) || (id === 'catchUp' && near.length > 0 && near.length === others.length ? t('Already at Short range') : null) || still}
      text={`${id === 'catchUp' ? t('One range closer for each hit over {n}.', { n: x.need }) : t('One range farther for each hit over {n}.', { n: x.need })} (${leftText})`} onClick={() => go('chase/action', { id: cv.id, action: id, ...to })} />;
  };
  const close = (id: 'cutOff' | 'ram') => {
    const name = id === 'cutOff' ? t('Cut-off') : t('Ram');
    const text = id === 'cutOff' ? t('Opposed. If you win, it passes a Vehicle Test or crashes.') : hasRamPlate(v) ? t('Opposed. It takes twice your Body ({n}, ram plate) + net hits, you take half your Body.', { n: 2 * vehicleStats(v).body }) : t('Opposed. It takes your Body ({n}) + net hits, you take half your Body.', { n: vehicleStats(v).body });
    if (!near.length) return <Card key={id} title={name} text={text} off={lost || t('Short range only')} onClick={() => {}} />;
    const x = near.find((o) => o.id === against) || near[0];
    return <Card key={id} title={near.length > 1 ? `${name}: ${x.name}` : name} right={<span className="muted small">{t('opposed')}</span>} text={text} off={lost} hint={npc && best === id} onClick={() => go('chase/action', { id: cv.id, action: id, targetId: x.id })} />;
  };
  const regain = test({ threshold: chaseThreshold(c, 'catchUp'), terrain: c.terrain });
  const stunt = test({ threshold: chaseThreshold(c, 'stunt'), terrain: c.terrain, action: 'stunt' });
  return <>
    {quarry && others.length > 1 && <label className="row gap-s small"><span className="muted chase-nowrap">{t('Break away from')}</span>
      <Select value={from} onChange={setFrom} options={[{ value: '', label: t('all pursuers') }, ...others.map((x) => ({ value: x.id, label: x.name }))]} /></label>}
    {near.length > 1 && <label className="row gap-s small"><span className="muted chase-nowrap">{t('Cut off or ram')}</span>
      <Select value={near.some((x) => x.id === against) ? against : near[0].id} onChange={setAgainst} options={near.map((x) => ({ value: x.id, label: x.name }))} /></label>}
    <div className="chase-cards">
      {cv.uncontrolled && <Card title={t('Regain control')} right={<Odds test={regain} />} text={tn(regain.need, 'one::Vehicle Test, {n} hit needed.', 'other::Vehicle Test, {n} hits needed.')} hint onClick={() => go('vehicle/roll', { actorId: cv.actorId, vehicleId: cv.vehicleId, test: 'control', threshold: chaseThreshold(c, 'catchUp'), terrain: c.terrain, env: c.environment })} />}
      {quarry ? move('breakAway') : move('catchUp')}
      {quarry && <Card title={t('Stunt')} right={<Odds test={stunt} />} text={tn(stunt.need, 'one::{n} hit needed. The pursuers must follow or fall back; a failure and you are out of control.', 'other::{n} hits needed. The pursuers must follow or fall back; a failure and you are out of control.')} onClick={() => go('chase/action', { id: cv.id, action: 'stunt' })} />}
      {close('cutOff')}
      {close('ram')}
      {quarry ? move('catchUp') : move('breakAway')}
      {!onAutopilot(v) && !cv.uncontrolled && <Card title={t('Control vehicle')} right={<span className="muted small">{t('no roll')}</span>} text={t('Complex Action. Any driving action counts too.')} off={needsDriving(game, cv) ? null : t('Already driven this turn')} onClick={() => go('chase/drive', { ids: [cv.id] })} />}
    </div>
  </>;
}

/** Weapons of the user's people aboard (GM: everyone aboard), and those mounted on the vehicle. */
function Weapons({ game, cv, owner, v }: { game: GameView; cv: ChaseVehicle; owner: Actor | null; v: Vehicle | undefined }) {
  const gm = game.me.role === 'gm';
  const [shot, setShot] = useState<{ actor: Actor; preset: RollPreset & { _k: number } } | null>(null);
  const [mounted, setMounted] = useState<string | null>(null);
  if (cv.crashed) return null;
  const crew = Object.values(game.actors || {}).filter((a): a is Actor => 'attributes' in a && (gm || (game.me.characterIds || []).includes(a.id)) && rideOf(game, a.id)?.id === cv.id);
  const hand = crew.flatMap((actor) => (actor.weapons || []).filter((w) => isReady(w) && !isUnarmed(w) && !w.vehicleId && w.kind !== 'melee').map((w) => ({ actor, w })));
  const guns: Weapon[] = owner && v && canDrive(game, cv) ? (owner.weapons || []).filter((w) => w.vehicleId === v.id) : [];
  const pilot = owner && v ? driverOf(game, owner, v) : null;
  if (!hand.length && !guns.length) return null;
  return <>
    <h4>{t('Shoot')}</h4>
    <div className="chase-shots">
      {guns.map((w) => <Button small key={w.id} onClick={() => setMounted(w.id)} title={t('Mounted weapon (Gunnery)')}>⌖ {itemLabel(w)}{pilot && crew.length > 1 ? ` · ${pilot.name}` : ''}</Button>)}
      {hand.map(({ actor, w }) => <Button small key={actor.id + w.id} onClick={() => setShot({ actor, preset: { skillId: w.skill || 'exotic_weapon', weaponId: w.id, label: `Attack — ${w.name}`, _k: Date.now() } })}>{itemLabel(w)}{crew.length > 1 ? ` · ${actor.name}` : ''}</Button>)}
    </div>
    <div className="faint small">{gm ? t('Pick the target with 🎯 or in the attack window.') : t('Click a vehicle on the road to target it.')}</div>
    {shot && <RollDialog key={shot.preset._k} game={game} actor={shot.actor} preset={shot.preset} onClose={() => setShot(null)} />}
    {mounted && owner && v && <VehicleDialog key={mounted} game={game} owner={owner} v={v} state={{ mode: 'fire', weaponId: mounted }} onClose={() => setMounted(null)} />}
  </>;
}

function GmFlags({ game, cv }: { game: GameView; cv: ChaseVehicle }) {
  const c = game.chase!;
  const set = (patch: object) => act('chase/set', { id: cv.id, patch });
  return (
    <div className="chase-flags">
      <Toggle value={!!cv.hidden} onChange={(hidden) => set({ hidden })} label={t('hidden')} />
      <Toggle value={!!cv.uncontrolled} onChange={(uncontrolled) => set({ uncontrolled })} label={t('out of control')} />
      <Toggle value={!!cv.crashed} onChange={(crashed) => set({ crashed })} label={t('crashed')} />
      {cv.role === 'pursuer' && <Toggle value={!!cv.lost} onChange={(lost) => set({ lost })} label={t('lost')} />}
      {cv.role === 'pursuer' && !cv.lost && <label className="row gap-s" title={t('Exact distance to the quarry, for the range of attacks. Until you set it: the middle of the Chase Range.')}>
        <span>{t('Distance (m)')}</span><NumberInput small value={cv.meters ?? middleOfRange(c, cv.range || 'medium')} min={0} max={2000} onChange={(meters) => set({ meters })} />
      </label>}
      {cv.stuck && <Button small variant="ghost" onClick={() => set({ stuck: false })}>{t('Free it')}</Button>}
      {isR5(c) && <R5Flags cv={cv} v={vehicleIn(game, cv)} set={set} />}
      <Button small variant="ghost" onClick={() => act('vehicle/crash', { actorId: cv.actorId, vehicleId: cv.vehicleId })}>{t('Crash')}</Button>
      <Button small variant="ghost" onClick={() => act('chase/remove', { id: cv.id })}>{t('Remove')}</Button>
    </div>
  );
}

/** Is there still a chase? 'free': every pursuer lost it or is out; 'stopped': no quarry can go on. */
function over(c: ChaseState): 'free' | 'stopped' | null {
  const out = (x: ChaseVehicle) => !!(x.crashed || x.wrecked || x.lost || x.stuck);
  const of = (role: ChaseVehicle['role']) => c.vehicles.filter((x) => x.role === role);
  if (of('quarry').length && of('quarry').every(out)) return 'stopped';
  return of('pursuer').length && of('pursuer').every(out) ? 'free' : null;
}

/** GM: end the chase, with the NPCs made for it or not. */
function EndChase({ game, ghost }: { game: GameView; ghost?: boolean }) {
  const [ask, setAsk] = useState(false);
  const made = (game.chase?.made || []).filter((id) => game.actors?.[id]).length;
  const click = async () => {
    if (made) setAsk(true);
    else if (await confirmAction(t('End the chase?'))) act('chase/end');
  };
  return <>
    <Button small variant={ghost ? 'ghost' : 'primary'} onClick={click}>{t('End the chase')}</Button>
    {ask && <Modal title={t('End the chase')} width={460} onClose={() => setAsk(false)}>
      <p>{tn(made, 'one::{n} NPC was created for this chase, with their vehicle and what they carry.', 'other::{n} NPCs were created for this chase, with their vehicles and what they carry.')}</p>
      <div className="row wrap gap-s">
        <Button variant="primary" onClick={() => act('chase/end')}>{t('End, keep them')}</Button>
        <Button variant="danger" onClick={() => act('chase/end', { deleteNpcs: true })}>{t('End and delete them')}</Button>
        <Button variant="ghost" onClick={() => setAsk(false)}>{t('Cancel')}</Button>
      </div>
    </Modal>}
  </>;
}

/** Bar over the Map tab while a chase runs: turn, « Chase / Map » switch, the GM's turn and end buttons. */
export function ChaseBar({ game, map, onSwitch }: { game: GameView; map: boolean; onSwitch: (map: boolean) => void }) {
  const c = game.chase!;
  const gm = game.me.role === 'gm';
  const [adding, setAdding] = useState(false);
  return (
    <div className="chase-bar">
      <strong>🏁 {t('Chase — turn {n}', { n: c.round })}</strong>
      <div className="chase-switch" role="group" aria-label={t('View')}>
        <button type="button" aria-pressed={!map} onClick={() => onSwitch(false)}>{t('Chase')}</button>
        <button type="button" aria-pressed={map} onClick={() => onSwitch(true)}>{t('Map')}</button>
      </div>
      {gm && <div className="row gap-s chase-bar-gm">
        {game.combat?.active ? <span className="faint small">{t('The turns follow the initiative tracker.')}</span> : <Button small onClick={() => act('chase/round')}>{t('Next turn')}</Button>}
        <Button small onClick={() => setAdding(true)}>+ {t('Vehicles')}</Button>
        <EndChase game={game} ghost />
      </div>}
      {adding && <ChaseSetup game={game} onClose={() => setAdding(false)} />}
    </div>
  );
}
