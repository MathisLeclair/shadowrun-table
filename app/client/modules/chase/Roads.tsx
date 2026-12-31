// The GM's roads of a chase: which one this turn, the next, the one after (SR5 p. 201: the GM decides each turn), and the table's
// prepared roads. Server: 34-vehicles chase/road, chase/roads.
import { useState } from 'react';
import { Button, IconButton, Modal, Select, TextInput, confirmAction } from '../../lib/ui.tsx';
import { t } from '../../lib/i18n.ts';
import { DEFAULT_MANEUVER, DEFAULT_STUNT, STARTER_ROADS } from '/shared/chase.ts';
import { RoadFields, act, roadName, roadText, usesR5, type Road } from './chase-common.tsx';
import type { ChaseRoad, GameView } from '../../../shared/types.ts';

/** The table's roads first, then the ready-made ones. */
const allRoads = (game: GameView): ChaseRoad[] => [...(game.chaseRoads || []), ...STARTER_ROADS];

export function RoadSelect({ game, value, empty, label, onChange }: { game: GameView; value: string | null | undefined; empty: string; label: string; onChange: (id: string) => void }) {
  const list = allRoads(game);
  return <Select aria-label={label} value={list.some((r) => r.id === value) ? value! : ''} onChange={onChange} options={[{ value: '', label: empty }, ...list.map((r) => ({ value: r.id, label: roadName(r) }))]} />;
}

/** This turn · next turn · the one after. */
export function RoadPlan({ game }: { game: GameView }) {
  const c = game.chase!;
  const [open, setOpen] = useState(false);
  const pick = (slot: number, id: string) => act('chase/road', { op: 'ahead', slot, road: id || null });
  const random = (slot: number) => {
    // The table's own roads when it has some; not the road just before it.
    const own = game.chaseRoads || [];
    const before = slot ? c.ahead?.[0]?.id || c.road?.id : c.road?.id;
    const list = (own.length > 1 ? own : STARTER_ROADS.filter((r) => r.environment === c.environment)).filter((r) => r.id !== before);
    pick(slot, list[Math.floor(Math.random() * list.length)].id);
  };
  return (
    <div className="chase-plan">
      <label><span>{t('This turn')}</span><RoadSelect game={game} label={t('This turn')} value={c.road?.id} empty={t('— set below —')} onChange={(id) => id && act('chase/road', { op: 'now', road: id })} /></label>
      {[t('Next turn'), t('The turn after')].map((label, slot) => {
        const r = c.ahead?.[slot];
        return (
          <div className="chase-plan-slot" key={slot}>
            <label title={r ? roadText(r, usesR5(game)) : t('Nothing planned: the road stays the same')}><span>{label}</span><RoadSelect game={game} label={label} value={r?.id} empty={t('— same road —')} onChange={(id) => pick(slot, id)} /></label>
            <IconButton icon="🎲" title={t('A road at random')} onClick={() => random(slot)} />
            {r && <Button small variant={r.shown ? 'accent' : 'ghost'} aria-pressed={!!r.shown} title={r.shown ? t('The players see it: click to hide it') : t('Hidden from the players: click to show it')} onClick={() => act('chase/road', { op: 'show', slot, shown: !r.shown })}>👁 {r.shown ? t('shown') : t('hidden')}</Button>}
          </div>
        );
      })}
      <Button small variant="ghost" onClick={() => setOpen(true)}>{t('Prepared roads…')}</Button>
      {open && <RoadsDialog game={game} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Players: the roads ahead the GM shows. */
export function RoadsAhead({ game }: { game: GameView }) {
  const ahead = game.chase?.ahead || [];
  if (!ahead.some((r) => r?.shown)) return null;
  return (
    <div className="chase-roadline">
      {ahead.map((r, i) => (r?.shown || i === 0 ? <div key={i}>{i ? t('The turn after') : t('Next turn')}: {r?.shown ? <><b>{roadName(r)}</b> — {roadText(r, usesR5(game))}</> : t('unknown')}</div> : null))}
    </div>
  );
}

/** The table's prepared roads: kept from one chase to the next. */
export function RoadsDialog({ game, onClose }: { game: GameView; onClose: () => void }) {
  const roads = game.chaseRoads || [];
  const c = game.chase?.active ? game.chase : null;
  const save = (road: Partial<ChaseRoad>) => act('chase/roads', { op: 'save', road });
  const blank: Road = { environment: 'speed', terrain: 0, maneuver: DEFAULT_MANEUVER, stunt: DEFAULT_STUNT, light: 0, visibility: 0, wind: 0 };
  const current = (): Road => ({ environment: c!.environment, terrain: c!.terrain, maneuver: c!.maneuver, stunt: c!.stunt, light: c!.light, visibility: c!.visibility, wind: c!.wind });
  return (
    <Modal title={`🏁 ${t('Prepared roads')}`} width={760} onClose={onClose}>
      <div className="chase-setup">
        {!roads.length && <div className="muted">{t('None yet. Roads saved here are kept for every chase of this table.')}</div>}
        {roads.map((r) => (
          <div className="chase-road-card" key={r.id}>
            <div className="row gap-s">
              <TextInput className="grow" value={r.name} aria-label={t('Name')} onChange={(name) => save({ ...r, name })} />
              <IconButton icon="🗑" title={t('Delete')} onClick={async () => { if (await confirmAction(t('Delete the road {name}?', { name: r.name }))) act('chase/roads', { op: 'delete', id: r.id }); }} />
            </div>
            <RoadFields road={r} r5={usesR5(game)} onChange={(patch) => save({ ...r, ...patch })} />
          </div>
        ))}
        <div className="row wrap gap-s">
          <Button small onClick={() => save({ ...blank, name: t('New road') })}>+ {t('New road')}</Button>
          {c && <Button small onClick={() => save({ ...current(), name: c.road ? roadName(c.road) : t('New road') })}>{t('Save this turn\'s road')}</Button>}
        </div>
      </div>
    </Modal>
  );
}
