// Driver's panel of a chase with Rigger 5.0's Advanced Driving Rules (R5 p. 173-182): current Speed, the maneuvers possible now as
// cards, the others folded with the reason. Rules: shared/chase-r5.ts. Server: 38-chase-r5 (chase/maneuver, speed, approve, aid).
import { useState } from 'react';
import { Button, Modal, NumberInput, Select, Toggle } from '../../lib/ui.tsx';
import { t, tn } from '../../lib/i18n.ts';
import { controlOf, vehicleDestroyed, vehicleDisabled, vehicleStats } from '/shared/vehicles.ts';
import { rangeBetween, rangesLeft } from '/shared/chase.ts';
import { R5_ACTIONS, R5_TERRAINS, RAM_SIDES, STUNT_BENEFITS, accelOf, baseTotal, opponents, placeOf, r5Check, r5RamDamage, ramSpeed, speedOf, suits, type StuntBenefit, type R5ActionDef, type R5ActionId, type R5World, type RamSide } from '/shared/chase-r5.ts';
import { aboardList, interiorMap } from '../sheet/interior.tsx';
import { Card, Odds } from './ActionCard.tsx';
import { STUCK_LABEL, act, canDrive, rideOf, needsDriving, onAutopilot } from './chase-common.tsx';
import { useDriveTest } from './drive.ts';
import type { Actor, ChaseVehicle, GameView, Vehicle } from '../../../shared/types.ts';

const world = (game: GameView): R5World => ({ c: game.chase!, cls: (cv) => cv.pace || 'ground', drone: (cv) => cv.shape === 'drone' });
const terrainLabel = (n: number): string => `${t(R5_TERRAINS.find((x) => x.value === n)?.label || '')} +${n}`;

/** Current Speed; its driver changes it (Simple Action, R5 p. 174). */
export function R5Speed({ game, cv, v }: { game: GameView; cv: ChaseVehicle; v: Vehicle | undefined }) {
  if (game.chase?.rules !== 'r5' || cv.crashed) return null;
  const max = v ? vehicleStats(v).speed : null;
  const now = cv.speed ?? 0;
  const text = max === null ? t('Speed {n}', { n: speedOf(cv) }) : t('Speed {n} / {max}', { n: speedOf(cv), max });
  if (!v || max === null || !canDrive(game, cv) || cv.stuck || cv.lost || vehicleDestroyed(v)) return <span className="badge">{text}</span>;
  const accel = accelOf(cv, v);
  const room = accel - (cv.turn?.up || 0);
  const go = (speed: number) => act('chase/speed', { id: cv.id, speed });
  return (
    <span className="chase-speed" title={t('Change speed: Simple Action, up to +{n} (Acceleration) or −1 per turn', { n: accel })}>
      <Button small variant="ghost" aria-label={t('Slow down')} disabled={now <= 0 || !!cv.turn?.braked} onClick={() => go(now - 1)}>−</Button>
      <b>{text}</b>
      {Array.from({ length: Math.min(3, Math.max(0, Math.min(room, max - now))) }, (_, i) => i + 1).map((n) => <Button small variant="ghost" key={n} aria-label={t('Speed up by {n}', { n })} onClick={() => go(now + n)}>+{n}</Button>)}
    </span>
  );
}

type Ask = 'likeAGlove' | 'ram' | 'pickup';

export function R5Actions({ game, cv, owner, v }: { game: GameView; cv: ChaseVehicle; owner: Actor; v: Vehicle }) {
  const w = world(game);
  const { c } = w;
  const gm = game.me.role === 'gm';
  const test = useDriveTest(game, cv, owner, v);
  const [against, setAgainst] = useState('');
  const [pass, setPass] = useState(false);
  const [stunt, setStunt] = useState<{ rating: number; benefit: StuntBenefit }>({ rating: 0, benefit: 'range' });
  // One stunt per roll.
  const noStunt = () => setStunt((s) => ({ ...s, rating: 0 }));
  const [ask, setAsk] = useState<Ask | null>(null);
  const closeAsk = (sent?: boolean) => {
    setAsk(null);
    if (sent) noStunt();
  };
  const [busy, setBusy] = useState(false);
  if (cv.crashed || cv.stuck || vehicleDisabled(v)) return cv.stuck ? <div className="chase-warn">{cv.stuck.how !== 'pinned' ? t('Out of the pursuit: {state}.', { state: t(STUCK_LABEL[cv.stuck.how]) }) : t('Pinned: it cannot move. Free at the end of the next turn, unless the vehicle that pinned it keeps it pinned.')}</div> : null;
  const dead = vehicleDestroyed(v) && !cv.turn?.hold;
  const go = (type: string, payload: object) => {
    if (busy) return; // a double click is one action
    setBusy(true);
    act<{ waiting?: boolean }>(type, payload).then((r) => {
      setBusy(false);
      if (r && !r.waiting && 'stunt' in payload) noStunt();
    });
  };
  const others = opponents(c, cv).filter((x) => !x.opposite);
  const chosen = others.find((x) => x.id === against) || null;
  const lost = cv.lost && !gm ? t('It has lost the quarry') : null;
  const left = rangesLeft(cv, accelOf(cv, v));
  const npc = gm && owner.type === 'npc';
  const quarry = cv.role === 'quarry';
  const stuntFor = (rating: number) => (rating ? { stunt: { rating, benefit: stunt.benefit, targetId: (chosen || others[0])?.id } } : {});
  const request = (id: R5ActionId) => (gm ? null : c.approvals?.find((a) => a.chaseVehicleId === cv.id && a.action === id) || null);
  /** Whom it is done to: the chosen one, else the first it can be done to. */
  const targetFor = (def: R5ActionDef): ChaseVehicle | null => {
    if (!def.target) return def.id === 'catchUp' || def.id === 'breakAway' ? chosen : null;
    if (chosen) return chosen;
    return others.find((x) => !r5Check(w, cv, v, def.id, { target: x }).off) || others[0] || null;
  };
  const benefit = STUNT_BENEFITS.find((b) => b.id === stunt.benefit)!;
  /** The stunt goes with this action. */
  const withStunt = (def: R5ActionDef) => stunt.rating > 0 && !!def.test && (stunt.benefit !== 'range' || def.id === 'catchUp' || def.id === 'breakAway');
  const card = (def: R5ActionDef) => {
    const { id } = def;
    const plus = withStunt(def) ? stunt.rating : 0;
    const target = targetFor(def);
    const req = request(id);
    const chk = r5Check(w, cv, v, id, { target, ...(plus ? { stunt: plus } : {}), ...(id === 'likeAGlove' && req ? { terrain: req.terrain, endRun: req.extra } : {}) });
    const moving = id === 'catchUp' || id === 'breakAway';
    const wait = req && !req.ok ? t('Waiting for the GM\'s answer') : null;
    const off = lost || (cv.leftBy ? t('Nobody at the wheel: someone takes the driver\'s seat, inside') : null) || (dead && id !== 'holdTogether' && id !== 'leaf' ? t('Destroyed') : null) || (chk.off ? t(chk.off.t, chk.off.params) : null)
      || (id === 'stunt' && !plus ? t('Choose its rating and benefit above') : null) || (id === 'leaf' && !dead && speedOf(cv) > 0 ? t('Only for an aircraft that falls: monitor full, or Speed 0') : null)
      || (moving && !left && !(plus && stunt.benefit === 'range') ? t('No range left this turn (Acceleration)') : null) || (id === 'holdTogether' && !dead ? t('Its monitor is not full') : null);
    const x = test({ threshold: baseTotal(chk), terrain: chk.terrain, action: plus ? 'stunt' : id, moving });
    // Margins: a range needs one hit more than the threshold; the others count from the threshold.
    const more = moving || id === 'bootleg' || id === 'driveby' || id === 'discreet' || id === 'crazyIvan' || id === 'makeHole' || id === 'fallingLeaf' || id === 'strafe' ? 1 : 0;
    const right = def.opposed ? <span className="muted small">{t('opposed')}{x.need ? ` · ${t('threshold {n}', { n: x.need })}` : ''}</span>
      : !def.test ? <span className="muted small">{def.cost === 'edge' ? t('1 Edge') : t('no roll')}</span>
        : id === 'likeAGlove' && !req ? <span className="muted small">{t('choose the terrain')}</span> : <Odds test={x} more={more} />;
    const why = chk.base.map((l) => `${t(l.label)} ${l.value > 0 ? '+' : ''}${l.value}`).join(', ');
    const text = [
      def.approval && !gm && !req ? t('Asks the GM first.') : '', req?.ok ? t('The GM agrees: roll.') : '', wait || '',
      t(def.text, { n: x.need }), moving ? tn(left, 'one::({n} range left this turn)', 'other::({n} ranges left this turn)') : '', why ? `(${why})` : '',
    ].filter(Boolean).join(' ');
    const many = !!target && others.length > 1;
    const best = npc && needsDriving(game, cv) && (quarry ? id === 'breakAway' : id === (placeOf(cv) === 1 ? 'ram' : 'catchUp'));
    const click = () => {
      if (id === 'likeAGlove' && !req) setAsk('likeAGlove');
      else if (id === 'ram') setAsk('ram');
      else if (id === 'pickup') setAsk('pickup');
      else go('chase/maneuver', { id: cv.id, action: id, ...(target ? { targetId: target.id } : {}), ...(id === 'catchUp' && pass ? { pass: true } : {}), ...(req ? { terrain: req.terrain, endRun: !!req.endRun } : {}), ...stuntFor(plus) });
    };
    return { def, off, node: <Card key={id} title={(many ? `${t(def.label)}: ${target!.name}` : t(def.label)) + (plus && id !== 'stunt' ? ` + ${t('stunt {n}', { n: plus })}` : '')} right={right} text={text} off={off} hint={best || !!req?.ok} onClick={() => { if (!wait) click(); }} /> };
  };
  const cards = R5_ACTIONS.filter((d) => suits(w, cv, d) && (d.cost !== 'edge' || d.id === 'leaf' || controlOf(v) === 'rigged')).map(card);
  const now = cards.filter((x) => !x.off);
  const not = cards.filter((x) => x.off);
  const close = !quarry && placeOf(cv) >= 0 && placeOf(cv) <= left && !cv.opposite;
  const manual = !onAutopilot(v);
  const ram = R5_ACTIONS.find((d) => d.id === 'ram')!;
  const glovePlus = stunt.benefit !== 'range' ? stunt.rating : 0;
  return <>
    <div className="row wrap gap-s small">
      {others.length > 1 && <label className="row gap-s"><span className="muted chase-nowrap">{t('Target')}</span>
        <Select value={chosen?.id || ''} onChange={setAgainst} options={[{ value: '', label: quarry ? t('all pursuers') : t('— any —') }, ...others.map((x) => ({ value: x.id, label: x.name }))]} /></label>}
      {close && <Toggle value={pass} onChange={setPass} label={t('Overtake if the hits allow it')} title={t('Past Close range, you come out in front of the quarry')} />}
    </div>
    {manual && !dead && !lost && <details className="chase-stunt" open={stunt.rating > 0 || undefined}>
      <summary>{t('Add a stunt')}{stunt.rating ? ` (${stunt.rating})` : ''}</summary>
      <div className="row wrap gap-s small">
        <label className="row gap-s"><span className="muted">{t('Rating')}</span><NumberInput small value={stunt.rating} min={0} max={12} onChange={(rating) => setStunt({ ...stunt, rating })} /></label>
        <Select value={stunt.benefit} onChange={(b) => setStunt({ ...stunt, benefit: b as StuntBenefit })} options={STUNT_BENEFITS.map((b) => ({ value: b.id, label: t(b.label) }))} />
        <span className="faint">{t('The rating is added to the threshold. A failure: Vehicle Test at as many dice less, or a crash.')}{benefit.target ? ` ${t('Target')}: ${(chosen || others[0])?.name || '—'}.` : ''}</span>
      </div>
    </details>}
    <div className="chase-cards">
      {manual && !dead && !lost && <Card title={t('Control vehicle')} right={<span className="muted small">{t('no roll')}</span>} hint={!!cv.uncontrolled} text={cv.uncontrolled ? t('Complex Action. The vehicle is under control again.') : t('Complex Action, every turn: the maneuvers do not count.')}
        off={needsDriving(game, cv) || cv.uncontrolled ? null : t('Already driven this turn')} onClick={() => go('chase/drive', { ids: [cv.id] })} />}
      {now.map((x) => x.node)}
    </div>
    <Aid game={game} cv={cv} v={v} />
    {not.length > 0 && <details className="chase-not"><summary>{t('Not possible now ({n})', { n: not.length })}</summary><div className="chase-cards">{not.map((x) => x.node)}</div></details>}
    {ask === 'likeAGlove' && <GloveDialog game={game} cv={cv} gm={gm} need={(terrain) => { const k = r5Check(w, cv, v, 'likeAGlove', { terrain, ...(glovePlus ? { stunt: glovePlus } : {}) }); return test({ threshold: baseTotal(k), terrain: k.terrain, action: stunt.rating && stunt.benefit !== 'range' ? 'stunt' : 'likeAGlove' }); }} extra={stuntFor(glovePlus)} onClose={closeAsk} />}
    {ask === 'ram' && targetFor(ram) && <RamDialog w={w} gm={gm} cv={cv} v={v} target={targetFor(ram)!} extra={stuntFor(withStunt(ram) ? stunt.rating : 0)} onClose={closeAsk} />}
    {ask === 'pickup' && <PickupDialog game={game} cv={cv} gm={gm} extra={stuntFor(glovePlus)} onClose={closeAsk} />}
  </>;
}

/** Like a Glove: the new terrain, or an End Run (R5 p. 176). */
function GloveDialog({ game, cv, gm, need, extra, onClose }: { game: GameView; cv: ChaseVehicle; gm: boolean; extra: object; need: (terrain: number) => ReturnType<ReturnType<typeof useDriveTest>>; onClose: (sent?: boolean) => void }) {
  const harder = R5_TERRAINS.filter((x) => x.value > game.chase!.terrain);
  const [terrain, setTerrain] = useState(harder[0].value);
  const [endRun, setEndRun] = useState(false);
  const row = R5_TERRAINS.find((x) => x.value === terrain)!;
  const go = async () => {
    const r = await act<{ waiting?: boolean }>('chase/maneuver', { id: cv.id, action: 'likeAGlove', terrain, endRun, ...extra });
    onClose(!!r && !r.waiting);
  };
  return (
    <Modal title={t('Like a glove')} width={460} onClose={() => onClose()}>
      <div className="col gap-s">
        <label className="row gap-s"><span className="muted">{t('New terrain')}</span><Select value={String(terrain)} onChange={(x) => setTerrain(Number(x))} options={harder.map((x) => ({ value: String(x.value), label: terrainLabel(x.value) }))} /></label>
        <div className="faint small">{t(row.hint)}</div>
        {cv.role === 'quarry' && <Toggle value={endRun} onChange={setEndRun} label={t('End run: a way the pursuers cannot take, the pursuit ends')} />}
        <div className="row wrap spread"><span>{t('Your chance')}: <Odds test={need(terrain)} /></span>
          <Button variant="primary" onClick={go}>{gm ? `🎲 ${t('Roll')}` : t('Ask the GM')}</Button></div>
      </div>
    </Modal>
  );
}

function RamDialog({ w, gm, cv, v, target, extra, onClose }: { w: R5World; extra: object; gm: boolean; cv: ChaseVehicle; v: Vehicle; target: ChaseVehicle; onClose: (sent?: boolean) => void }) {
  const [side, setSide] = useState<RamSide>('behind');
  const sides = (['behind', 'side', ...(gm ? ['front'] : [])] as RamSide[]);
  const dv = r5RamDamage(vehicleStats(v).body, ramSpeed(w, cv, target, side));
  const go = async () => {
    await act('chase/maneuver', { id: cv.id, action: 'ram', targetId: target.id, side, ...extra });
    onClose(true);
  };
  return (
    <Modal title={`${t('Ram')}: ${target.name}`} width={460} onClose={() => onClose()}>
      <div className="col gap-s">
        <label className="row gap-s"><span className="muted">{t('Hit it')}</span><Select value={side} onChange={(x) => setSide(x as RamSide)} options={sides.map((x) => ({ value: x, label: t(RAM_SIDES[x]) }))} /></label>
        <div>{t('It takes {dv} + net hits, you take {self} of it.', { dv, self: side === 'front' ? t('all') : t('half') })}</div>
        <div className="faint small">{t('From behind counts the difference in Speed, from the side your Speed.')}</div>
        <div className="row spread"><span /><Button variant="danger" onClick={go}>🎲 {t('Ram')}</Button></div>
      </div>
    </Modal>
  );
}

/** Pickup: somebody who is in no vehicle of the chase (R5 p. 179). */
function PickupDialog({ game, cv, gm, extra, onClose }: { game: GameView; cv: ChaseVehicle; gm: boolean; extra: object; onClose: (sent?: boolean) => void }) {
  const near = new Set([...(game.combat?.active ? game.combat.entries.map((e) => e.actorId) : []), ...(game.maps?.[game.scene?.activeMapId || '']?.tokens || []).map((x) => x.actorId)]);
  const people = Object.values(game.actors || {}).filter((a) => a && (a.type === 'pc' || (gm && near.has(a.id))) && !rideOf(game, a.id));
  const [who, setWho] = useState(people[0]?.id || '');
  const go = async () => {
    await act('chase/maneuver', { id: cv.id, action: 'pickup', personId: who, ...extra });
    onClose(true);
  };
  return (
    <Modal title={t('Pickup')} width={460} onClose={() => onClose()}>
      <div className="col gap-s">
        {people.length ? <Select value={who} onChange={setWho} options={people.map((a) => ({ value: a.id, label: a.name }))} /> : <div className="muted">{t('Everyone is in a vehicle of the chase.')}</div>}
        <div className="faint small">{t('Somebody who does not want to: opposed Gymnastics Test, threshold the vehicle\'s Speed (GM).')}</div>
        <div className="row spread"><span /><Button variant="primary" disabled={!who} onClick={go}>🎲 {t('Roll')}</Button></div>
      </div>
    </Modal>
  );
}

/** The people of this vehicle the user plays: jump out, or onto a vehicle at Close range (R5 p. 179). */
export function R5People({ game, cv }: { game: GameView; cv: ChaseVehicle }) {
  const c = game.chase!;
  const gm = game.me.role === 'gm';
  const mine = game.me.characterIds || [];
  if (cv.crashed) return null;
  const people = Object.values(game.actors || {}).filter((a) => a && (gm || mine.includes(a.id) || cv.outside?.includes(a.id)) && rideOf(game, a.id)?.id === cv.id);
  if (!people.length) return null;
  const close = c.vehicles.filter((x) => x.id !== cv.id && !x.crashed && !x.lost && rangeBetween(cv, x) === 'close');
  const go = (payload: object) => act('chase/person', payload);
  return (
    <details className="chase-not" open={!!cv.outside?.length || close.length > 0 || undefined}><summary>{t('Leave the vehicle')}</summary>
      {people.map((a) => {
        const out = !!cv.outside?.includes(a.id);
        const own = gm || mine.includes(a.id);
        return <div className="row wrap gap-s small" key={a.id}>
          <b>{a.name}</b>{out && <span className="badge badge-amber">{t('hanging outside')}</span>}
          {out && canDrive(game, cv) && <Button small onClick={() => go({ op: 'in', actorId: a.id })} title={t('Through an open door, window or roof')}>{t('Let them in')}</Button>}
          {own && close.map((x) => <Button small key={x.id} onClick={() => go({ op: 'board', actorId: a.id, id: x.id })} title={t('Gymnastics + Strength, threshold: the terrain')}>{t('Jump onto {vehicle}', { vehicle: x.name })}</Button>)}
          {own && <Button small variant="ghost" onClick={() => go({ op: 'bailout', actorId: a.id })} title={t('Simple Action: {n} Stun damage to resist', { n: speedOf(cv) * 3 })}>{out ? t('Let go') : t('Bail out')}</Button>}
        </div>;
      })}
    </details>
  );
}

/** Dice of a Driveby, shared between the passengers (R5 p. 176). */
function Aid({ game, cv, v }: { game: GameView; cv: ChaseVehicle; v: Vehicle }) {
  const aid = cv.turn?.aid;
  if (!aid?.total) return null;
  const people = aboardList(game, interiorMap(game, v)).filter((x) => x.token.actorId);
  return (
    <div className="chase-idle small">
      <span>{t('Driveby: {n} dice to share, for attacks on several targets.', { n: aid.total })}</span>
      {people.map((x) => <label className="row gap-s" key={x.token.id}><span>{x.token.name || game.actors?.[x.token.actorId!]?.name}</span>
        <NumberInput small value={aid.to[x.token.actorId!] || 0} min={0} max={aid.total} onChange={(n) => act('chase/aid', { id: cv.id, to: { ...aid.to, [x.token.actorId!]: n } })} /></label>)}
    </div>
  );
}

/** GM: changes of terrain the players ask for (R5 p. 174). */
export function R5Approvals({ game }: { game: GameView }) {
  const c = game.chase!;
  const list = (c.approvals || []).filter((a) => !a.ok);
  if (game.me.role !== 'gm' || !list.length) return null;
  const say = (id: string, ok: boolean, extra = 0) => act('chase/approve', { id, ok, extra });
  return (
    <div className="chase-pending">
      {list.map((a) => {
        const label = R5_ACTIONS.find((x) => x.id === a.action)?.label || a.action;
        return <div className="row wrap gap-s" key={a.id}>
          <span className="grow"><b>{c.vehicles.find((x) => x.id === a.chaseVehicleId)?.name}</b>: {t('asks for')} « {a.endRun ? t('End run') : t(label)} »{a.terrain !== undefined ? ` — ${terrainLabel(a.terrain)}` : ''}</span>
          <Button small variant="primary" onClick={() => say(a.id, true)}>{t('Allow')}</Button>
          {a.endRun && <Button small onClick={() => say(a.id, true, 2)} title={t('A vehicle of another size or type: harder')}>{t('Allow, +2')}</Button>}
          <Button small variant="ghost" onClick={() => say(a.id, false)}>{t('Refuse')}</Button>
        </div>;
      })}
    </div>
  );
}

/** GM: what only these rules have. */
/** What the maneuvers and stunts of this turn give. */
export function R5Turn({ cv }: { cv: ChaseVehicle }) {
  const x = cv.turn || {};
  const list = [
    [x.move, t('+{n} to catch up or break away', { n: x.move || 0 })],
    [x.gun, t('+{n} dice to its weapons', { n: x.gun || 0 })],
    [x.soak, t('+{n} dice to resist damage', { n: x.soak || 0 })],
    [x.dodge, t('+{n} hits to avoid attacks', { n: x.dodge || 0 })],
    [x.social, t('+{n} dice on one Social Test', { n: x.social || 0 })],
    [x.dice, t('{n} dice: failed swarm', { n: x.dice || 0 })],
  ] as const;
  return <>{list.filter(([n]) => n).map(([n, text]) => <span className={'badge ' + (n! < 0 ? 'badge-red' : 'badge-cyan')} key={text} title={t('This turn')}>{text}</span>)}</>;
}

export function R5Flags({ cv, v, set }: { cv: ChaseVehicle; v: Vehicle | undefined; set: (patch: object) => void }) {
  return <>
    <label className="row gap-s"><span>{t('Speed')}</span><NumberInput small value={cv.speed ?? 0} min={0} max={Math.max(1, v ? vehicleStats(v).speed : 20)} onChange={(speed) => set({ speed })} /></label>
    <label className="row gap-s" title={t('A small vehicle in tight streets has an easier terrain, a large one a harder one (Rigger 5.0 p. 181)')}><span>{t('Terrain for its size')}</span><NumberInput small value={cv.sizeTerrain || 0} min={-6} max={6} onChange={(sizeTerrain) => set({ sizeTerrain })} /></label>
    {cv.role === 'pursuer' && <Toggle value={!!cv.front} onChange={(front) => set({ front })} label={t('in front')} />}
    {cv.role === 'pursuer' && <Toggle value={!!cv.opposite} onChange={(opposite) => set({ opposite })} label={t('going the other way')} />}
    {!!cv.accelLoss && <Button small variant="ghost" onClick={() => set({ accelLoss: 0 })} title={t('Give it back')}>{t('Acceleration −{n}', { n: cv.accelLoss })} ✕</Button>}
    {cv.stuck && <Button small variant="ghost" onClick={() => set({ stuck: false })}>{t('Free it')}</Button>}
    {!!cv.notice && <span className="badge">{t('+{n} to notice it', { n: cv.notice })}</span>}
    {!!cv.turn?.ivan && <span className="badge">{t('−{n} to notice its followers', { n: cv.turn.ivan })}</span>}
  </>;
}
