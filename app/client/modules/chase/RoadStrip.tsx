// The road of the chase: the quarry in front (right), the pursuers behind it at their Chase Range. Plain HTML, used by the
// chase view and by the shared screens. Vehicles use their pack picture (view.vehicleLooks), else a drawn shape.
import { CHASE_RANGES, CHASE_RANGE_LABELS, CHASE_RANGE_METERS, vehicleDamage, vehicleMonitor } from '/shared/vehicles.ts';
import { chaseTargetId } from '/shared/chase.ts';
import { t } from '../../lib/i18n.ts';
import { RoadsAhead } from './Roads.tsx';
import { needsDriving, roadName, roadText, vehicleIn } from './chase-common.tsx';
import type { ChaseRange, ChaseShape, ChaseVehicle, GameView } from '../../../shared/types.ts';
import './chase.css';

const ORDER: ChaseRange[] = [...CHASE_RANGES].reverse(); // Extreme on the left, Short next to the quarry
const QUARRY = 22; // % of the width

/** Seen from above, facing right (100 × 50). */
function Shape({ shape }: { shape: ChaseShape }) {
  const body = {
    bike: <><rect x="14" y="21" width="72" height="8" rx="4" /><rect x="68" y="12" width="4" height="26" rx="2" /><ellipse className="glass" cx="46" cy="25" rx="12" ry="8" /></>,
    car: <><rect x="8" y="8" width="84" height="34" rx="12" /><path className="glass" d="M60 12h8q8 13 0 26h-8zM22 13h7v24h-7q-5-12 0-24z" /></>,
    truck: <><rect x="4" y="5" width="66" height="40" rx="4" /><rect x="72" y="7" width="24" height="36" rx="7" /><rect className="glass" x="82" y="11" width="7" height="28" rx="3" /></>,
    drone: <><circle cx="50" cy="25" r="11" /><g className="glass"><circle cx="28" cy="9" r="8" /><circle cx="72" cy="9" r="8" /><circle cx="28" cy="41" r="8" /><circle cx="72" cy="41" r="8" /></g></>,
    air: <><path d="M6 25q30-9 88 0-58 9-88 0z" /><path d="M42 24 30 2h10l22 22zM42 26 30 48h10l22-22z" /></>,
    boat: <><path d="M6 9h54q26 4 36 16-10 12-36 16H6z" /><rect className="glass" x="30" y="15" width="22" height="20" rx="4" /></>,
  }[shape];
  return <svg className="chr-shape" viewBox="0 0 100 50" aria-hidden="true">{body}</svg>;
}

function Vehicle({ game, cv, x, y, big, selected, targeted, onPick }: { game: GameView; cv: ChaseVehicle; x: number; y: number; big?: boolean; selected?: boolean; targeted?: boolean; onPick?: (cv: ChaseVehicle) => void }) {
  const v = vehicleIn(game, cv);
  const pic = game.vehicleLooks?.tokens[chaseTargetId(cv)];
  const max = v ? vehicleMonitor(v) : 0;
  const left = v ? Math.max(0, max - vehicleDamage(v)) : 0;
  const part = max ? left / max : 1;
  const state = cv.crashed ? t('crashed') : cv.wrecked ? t('destroyed') : cv.lost ? t('lost') : cv.uncontrolled ? t('out of control') : '';
  const cls = ['chr-car', cv.shape || 'car', big && 'big', selected && 'sel', targeted && 'aim', (cv.crashed || cv.wrecked || cv.lost) && 'out', (cv.crashed || cv.wrecked) && 'spin', cv.uncontrolled && 'sway', cv.hidden && 'ghost'].filter(Boolean).join(' ');
  const label = [cv.name, state, cv.role === 'quarry' ? t('quarry') : t(CHASE_RANGE_LABELS[cv.range || 'medium']), v ? t('{n} of {max} boxes left', { n: left, max }) : ''].filter(Boolean).join(', ');
  const inner = <>
    {pic ? <img src={pic} alt="" draggable={false} /> : <Shape shape={cv.shape || 'car'} />}
    <span className="chr-name">{targeted ? '🎯 ' : ''}{cv.name}</span>
    {state && <span className="chr-state">{state}</span>}
    {cv.hidden && <span className="chr-state dim">{t('hidden')}</span>}
    {v && <span className="chr-hp"><i className={part <= 0.34 ? 'low' : part <= 0.67 ? 'mid' : ''} style={{ width: `${Math.round(part * 100)}%` }} /></span>}
    {!state && needsDriving(game, cv) && <span className="chr-idle" title={t('Not driven yet this turn')} />}
  </>;
  const style = { left: `${x}%`, top: `${y}%` };
  return onPick
    ? <button type="button" className={cls} style={style} aria-label={label} aria-pressed={!!(selected || targeted)} title={label} onClick={() => onPick(cv)}>{inner}</button>
    : <div className={cls} style={style} title={label}>{inner}</div>;
}

export function RoadStrip({ game, selectedId, targetId, onPick, moving, onMove }: {
  game: GameView;
  selectedId?: string | null;
  /** Chase target id (`chase:…`). */
  targetId?: string | null;
  onPick?: (cv: ChaseVehicle) => void;
  /** GM: the pursuer a click on a range moves. */
  moving?: ChaseVehicle | null;
  onMove?: (range: ChaseRange) => void;
}) {
  const c = game.chase!;
  const quarry = c.vehicles.filter((x) => x.role === 'quarry');
  const at = (r: ChaseRange) => c.vehicles.filter((x) => x.role === 'pursuer' && (x.lost ? 'extreme' : x.range || 'medium') === r);
  const w = (100 - QUARRY) / ORDER.length;
  const deep = Math.max(quarry.length, ...ORDER.map((r) => at(r).length));
  const place = (list: ChaseVehicle[], x: number, big?: boolean) => list.map((cv, i) => (
    <Vehicle key={cv.id} game={game} cv={cv} x={x} y={19 + ((i + 0.5) * 80) / list.length} big={big && list.length < 3} selected={cv.id === selectedId} targeted={chaseTargetId(cv) === targetId} onPick={onPick} />
  ));
  return (
    <div className={`chr ${c.environment} light-${c.light || 0} fog-${c.visibility || 0}`} style={{ minHeight: Math.max(230, 50 + deep * 106) }}>
      <div className="chr-dash" style={{ top: '40%' }} />
      <div className="chr-dash" style={{ top: '72%' }} />
      {ORDER.map((r, i) => {
        const inner = <><b>{t(CHASE_RANGE_LABELS[r])}</b><span>{CHASE_RANGE_METERS[c.environment][r]} m</span></>;
        const style = { left: `${i * w}%`, width: `${w}%` };
        return moving && onMove && (moving.range !== r || moving.lost)
          ? <button key={r} type="button" className="chr-zone can" style={style} onClick={() => onMove(r)} title={t('Move {vehicle} to this range', { vehicle: moving.name })} aria-label={`${t(CHASE_RANGE_LABELS[r])}: ${t('Move {vehicle} to this range', { vehicle: moving.name })}`}>{inner}</button>
          : <div key={r} className="chr-zone" style={style}>{inner}</div>;
      })}
      <div className="chr-zone quarry" style={{ left: `${100 - QUARRY}%`, width: `${QUARRY}%` }}><b>{t('Quarry')}</b></div>
      {ORDER.map((r, i) => place(at(r), (i + 0.5) * w))}
      {place(quarry, 100 - QUARRY / 2, true)}
    </div>
  );
}

/** Shared screens: the road and the last events, in place of the map (display/DisplayShell.tsx). */
export function ChaseBoard({ game }: { game: GameView }) {
  const c = game.chase!;
  return (
    <div className="chase-board">
      <h2>🏁 {t('Chase — turn {n}', { n: c.round })}</h2>
      <div className="chase-roadline">{c.road && <><b>{roadName(c.road)}</b> — </>}{roadText(c)}</div>
      <RoadsAhead game={game} />
      <RoadStrip game={game} />
      <ul className="chase-log">{(c.events || []).slice(0, 4).map((e) => <li key={e.id}>{t(e.text.t, e.text.params)}</li>)}</ul>
    </div>
  );
}
