// GM: a new chase — the road, then who is in it, as quarry or pursuer, at which range. Vehicles of the shown map first, then
// the runners', then every other one by search, and NPCs made on the spot (QuickNpcs.tsx). While a chase runs: vehicles that join it.
import { useState } from 'react';
import { Button, Modal, SearchBox, Select, Toggle } from '../../lib/ui.tsx';
import { t } from '../../lib/i18n.ts';
import { CHASE_RANGE_LABELS, controlOf } from '/shared/vehicles.ts';
import { itemLabel } from '../sheet/common.tsx';
import { aboardList, interiorMap } from '../sheet/interior.tsx';
import { QuickNpcs, quickPayload, type QuickLine } from './QuickNpcs.tsx';
import { RoadSelect, RoadsDialog } from './Roads.tsx';
import { DEFAULT_MANEUVER, DEFAULT_STUNT, STARTER_ROADS, chaseRanges } from '/shared/chase.ts';
import { RoadFields, act, openChase, usesR5, type Road } from './chase-common.tsx';
import type { Actor, GameView, Vehicle } from '../../../shared/types.ts';

type Row = { key: string; owner: Actor; v: Vehicle; group: 'map' | 'pc' | 'other' };
/** Other vehicles listed without a search. */
const OTHERS_SHOWN = 8;

export default function ChaseSetup({ game, onClose }: { game: GameView; onClose: () => void }) {
  const [road, setRoad] = useState<Road>({ environment: 'speed', terrain: 0, maneuver: DEFAULT_MANEUVER, stunt: DEFAULT_STUNT, light: 0, visibility: 0, wind: 0 });
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState('');
  const running = game.chase?.active ? game.chase : null;
  const r5 = usesR5(game);
  const ranges = chaseRanges(r5 ? { rules: 'r5' } : {});
  const [fight, setFight] = useState(!running || !!game.combat?.active);
  const [roadId, setRoadId] = useState('');
  const [roads, setRoads] = useState(false);
  const [quick, setQuick] = useState<QuickLine[]>([]);
  const [busy, setBusy] = useState(false);
  const map = game.maps?.[game.scene?.activeMapId || ''];
  const placed = new Set((map?.tokens || []).filter((x) => x.vehicleId).map((x) => `${x.actorId}:${x.vehicleId}`));
  const rows: Row[] = [];
  for (const a of Object.values(game.actors || {})) {
    if (!a || !('attributes' in a)) continue;
    for (const v of a.vehicles || []) {
      const key = `${a.id}:${v?.id}`;
      if (v && !running?.vehicles.some((x) => x.actorId === a.id && x.vehicleId === v.id)) rows.push({ key, owner: a, v, group: placed.has(key) ? 'map' : a.type === 'pc' ? 'pc' : 'other' });
    }
  }
  const needle = q.trim().toLowerCase();
  const found = rows.filter((x) => roles[x.key] || !needle || `${itemLabel(x.v)} ${x.owner.name}`.toLowerCase().includes(needle));
  const groups = ([['map', t('On the shown map')], ['pc', t('The runners\' vehicles')], ['other', t('Other vehicles')]] as Array<[Row['group'], string]>)
    .map(([id, label]) => {
      const list = found.filter((x) => x.group === id);
      const chosen = list.filter((x) => roles[x.key]);
      const shown = id === 'other' && !needle ? [...chosen, ...list.filter((x) => !roles[x.key]).slice(0, OTHERS_SHOWN)] : list;
      return { id, label, shown, more: list.length - shown.length };
    })
    .filter((g) => g.shown.length);
  const picked = rows.filter((x) => roles[x.key]);
  const start = async () => {
    const vehicles = picked.map((x) => ({ actorId: x.owner.id, vehicleId: x.v.id, role: roles[x.key] === 'quarry' ? 'quarry' : 'pursuer', range: roles[x.key] === 'quarry' ? undefined : roles[x.key], hidden: !!hidden[x.key] }));
    const made = quick.map(quickPayload);
    // Everyone in the vehicles; those on autopilot join by themselves (34-vehicles).
    const people = new Set<string>();
    setBusy(true); // a double click must not make the NPCs twice
    if (running) {
      for (const x of vehicles) if (!(await act('chase/add', x))) return setBusy(false);
      for (const [i, x] of made.entries()) {
        const res = await act<{ crew: string[] }>('chase/quick', x);
        if (!res) {
          setQuick(quick.slice(i)); // those before are in
          return setBusy(false);
        }
        for (const id of res.crew) people.add(id);
      }
    } else {
      const res = await act<{ crew: string[] }>('chase/start', { ...road, ...(roadId ? { roadId } : {}), vehicles, quick: made });
      if (!res) return setBusy(false);
      for (const id of res.crew) people.add(id);
    }
    if (fight) {
      for (const x of picked.filter((y) => !hidden[y.key])) { // hidden: the GM adds its people when it shows up
        if (controlOf(x.v) !== 'auto') people.add(x.v.driverId || x.owner.id);
        for (const a of aboardList(game, interiorMap(game, x.v))) people.add(a.token.actorId!);
      }
      const inFight = new Set((game.combat?.active ? game.combat.entries : []).map((e) => e.actorId));
      const actorIds = [...people].filter((id) => !inFight.has(id));
      if (!game.combat?.active) await act('combat/start', { includeMapTokens: false });
      if (actorIds.length) await act('combat/add', { actorIds });
    }
    openChase();
    onClose();
  };
  return (
    <Modal title={`🏁 ${running ? t('Vehicles join the chase') : t('New chase')}`} width={760} onClose={onClose}>
      <div className="chase-setup">
        {!running && <>
          {r5 && <div className="muted small">{t('Rigger 5.0 rules (Settings, « Optional rules »).')}</div>}
          <div className="chase-plan">
            <label><span>{t('Road')}</span><RoadSelect game={game} label={t('Road')} value={roadId} empty={t('— set below —')} onChange={(id) => {
              const r = [...(game.chaseRoads || []), ...STARTER_ROADS].find((x) => x.id === id);
              setRoadId(id);
              if (r) setRoad({ environment: r.environment, terrain: r.terrain, maneuver: r.maneuver, stunt: r.stunt, light: r.light, visibility: r.visibility, wind: r.wind });
            }} /></label>
            <Button small variant="ghost" onClick={() => setRoads(true)}>{t('Prepared roads…')}</Button>
          </div>
          <RoadFields road={road} r5={r5} onChange={(patch) => setRoad({ ...road, ...patch })} />
        </>}
        {roads && <RoadsDialog game={game} onClose={() => setRoads(false)} />}
        <QuickNpcs game={game} lines={quick} onChange={setQuick} />
        {rows.length > 6 && <SearchBox value={q} onChange={setQ} placeholder={t('Vehicle or owner')} />}
        {!rows.length && <div className="muted">{t('No vehicle on any sheet.')}</div>}
        {groups.map((g) => (
          <section key={g.id}>
            <h4 className="section-title">{g.label}</h4>
            {g.shown.map((x) => (
              <div className="chase-setup-row" key={x.key}>
                <span><b>{itemLabel(x.v)}</b> <span className="faint small">{x.owner.name}</span></span>
                <Toggle value={!!hidden[x.key]} onChange={(on) => setHidden({ ...hidden, [x.key]: on })} label={t('hidden')} title={t('The players do not see it until you show it')} />
                <Select value={roles[x.key] || ''} onChange={(r) => setRoles({ ...roles, [x.key]: r })} options={[
                  { value: '', label: t('— not in it —') }, { value: 'quarry', label: t('quarry') },
                  ...ranges.map((r) => ({ value: r, label: t('pursuer · {range}', { range: t(CHASE_RANGE_LABELS[r]) }) })),
                ]} />
              </div>
            ))}
            {g.more > 0 && <div className="faint small">{t('{n} more: search by name.', { n: g.more })}</div>}
          </section>
        ))}
        <div className="row wrap spread">
          <Toggle value={fight} onChange={setFight} label={t('Everyone in these vehicles joins the initiative')} />
          <div className="row gap-s">
            <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
            <Button variant="primary" disabled={busy || !(picked.length + quick.length) || quick.some((x) => !x.vehicle)} title={quick.some((x) => !x.vehicle) ? t('Choose the vehicle of the new NPCs') : undefined} onClick={start}>{running ? t('Add to the chase') : t('Start the chase')}</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
