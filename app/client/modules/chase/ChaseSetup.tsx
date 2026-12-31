// GM: a new chase — the road, then who is in it, as quarry or pursuer, at which range. Vehicles of the shown map first, then
// the runners', then every other one by search.
import { useState } from 'react';
import { Button, Modal, SearchBox, Select, Toggle } from '../../lib/ui.tsx';
import { t } from '../../lib/i18n.ts';
import { CHASE_RANGES, CHASE_RANGE_LABELS, controlOf } from '/shared/vehicles.ts';
import { DEFAULT_MANEUVER, DEFAULT_STUNT } from '/shared/chase.ts';
import { itemLabel } from '../sheet/common.tsx';
import { aboardList, interiorMap } from '../sheet/interior.tsx';
import { RoadFields, act, openChase, type Road } from './chase-common.tsx';
import type { Actor, GameView, Vehicle } from '../../../shared/types.ts';

type Row = { key: string; owner: Actor; v: Vehicle; group: 'map' | 'pc' | 'other' };
/** Other vehicles listed without a search. */
const OTHERS_SHOWN = 8;

export default function ChaseSetup({ game, onClose }: { game: GameView; onClose: () => void }) {
  const [road, setRoad] = useState<Road>({ environment: 'speed', terrain: 0, maneuver: DEFAULT_MANEUVER, stunt: DEFAULT_STUNT, light: 0, visibility: 0, wind: 0 });
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState('');
  const [fight, setFight] = useState(true);
  const map = game.maps?.[game.scene?.activeMapId || ''];
  const placed = new Set((map?.tokens || []).filter((x) => x.vehicleId).map((x) => `${x.actorId}:${x.vehicleId}`));
  const rows: Row[] = [];
  for (const a of Object.values(game.actors || {})) {
    if (!a || !('attributes' in a)) continue;
    for (const v of a.vehicles || []) {
      const key = `${a.id}:${v?.id}`;
      if (v) rows.push({ key, owner: a, v, group: placed.has(key) ? 'map' : a.type === 'pc' ? 'pc' : 'other' });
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
    if (!(await act('chase/start', { ...road, vehicles }))) return;
    if (fight) {
      // Everyone in the vehicles; those on autopilot join by themselves (34-vehicles).
      const people = new Set<string>();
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
    <Modal title={`🏁 ${t('New chase')}`} width={760} onClose={onClose}>
      <div className="chase-setup">
        <RoadFields road={road} onChange={(patch) => setRoad({ ...road, ...patch })} />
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
                  ...CHASE_RANGES.map((r) => ({ value: r, label: t('pursuer · {range}', { range: t(CHASE_RANGE_LABELS[r]) }) })),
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
            <Button variant="primary" disabled={!picked.length} onClick={start}>{t('Start the chase')}</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
