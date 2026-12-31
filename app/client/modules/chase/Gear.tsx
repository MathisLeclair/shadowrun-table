// What a vehicle drops behind it, and what magic or a decker does to it, in the chase view. Rules: shared/chase-gear.ts. Server:
// 39-chase-gear (chaseGear/*), the spells 47-magic (magic/cast { chaseVehicleId }).
import { useState } from 'react';
import { Button, Select } from '../../lib/ui.tsx';
import { t, tn } from '../../lib/i18n.ts';
import { CHASE_POWERS, STRIPS, caughtBy, chasePowersOf, chaseSpellKind, dropsOf, movementThreshold } from '/shared/chase-gear.ts';
import { vehicleDestroyed, vehicleStats } from '/shared/vehicles.ts';
import { BookRef } from '../books/BookRef.tsx';
import { itemLabel } from '../sheet/common.tsx';
import CastModal from '../magic/CastModal.tsx';
import { Card } from './ActionCard.tsx';
import { act, canDrive } from './chase-common.tsx';
import type { Actor, ChaseVehicle, GameView, RoadStripKind, Vehicle } from '../../../shared/types.ts';

/** Oil, road strips, smoke. */
export function Drops({ game, cv, v }: { game: GameView; cv: ChaseVehicle; v: Vehicle | undefined }) {
  const [strip, setStrip] = useState<RoadStripKind>('spike');
  const [busy, setBusy] = useState(false);
  const drops = dropsOf(v);
  if (!drops.length || !canDrive(game, cv) || cv.crashed || cv.stuck || vehicleDestroyed(v)) return null;
  const go = (payload: object) => {
    if (busy) return;
    setBusy(true);
    act('chaseGear/drop', { id: cv.id, ...payload }).then(() => setBusy(false));
  };
  return <>
    <h4>{t('Drop behind')} <BookRef source="R5" page={161} /></h4>
    {drops.some((d) => d.def.kind === 'strip' && !(d.mod.used && d.mod.strip)) && <label className="row gap-s small"><span className="muted chase-nowrap">{t('In the strip ejector')}</span>
      <Select value={strip} onChange={(x) => setStrip(x as RoadStripKind)} options={STRIPS.map((s) => ({ value: s.kind, label: t(s.label) }))} /></label>}
    <div className="chase-cards">
      {drops.map(({ def, mod, left }) => {
        const smoke = def.kind === 'smoke' || def.kind === 'thermalSmoke';
        const caught = caughtBy(game.chase!, (x) => x.pace || 'ground', cv, def.kind);
        const kind = def.kind === 'strip' ? (mod.used && mod.strip) || strip : null;
        const s = STRIPS.find((x) => x.kind === kind);
        return <Card key={mod.id} title={t(s ? s.label : def.label)} right={<span className="muted small">{left === null ? t('free action') : `${left}/${def.charges}`}</span>}
          off={left === 0 ? t('Empty: refill it from the vehicle\'s sheet') : caught.length ? null : smoke ? t('No vehicle within 100 m behind') : t('No ground vehicle behind at Short range')}
          text={`${t(s ? s.text : def.text)} → ${caught.map((x) => x.name).join(', ')}`} onClick={() => go({ modId: mod.id, ...(kind ? { strip: kind } : {}) })} />;
      })}
    </div>
  </>;
}

/** Powers and spells of the user's characters that act on this vehicle (GM: of every NPC with one). */
export function Magic({ game, cv, v }: { game: GameView; cv: ChaseVehicle; v: Vehicle | undefined }) {
  const [cast, setCast] = useState<{ actor: Actor; spellId: string } | null>(null);
  const gm = game.me.role === 'gm';
  if (cv.crashed) return null;
  const mine = Object.values(game.actors || {}).filter((a): a is Actor => 'attributes' in a && (gm || (game.me.characterIds || []).includes(a.id) || (!!a.spirit && (game.me.characterIds || []).includes(a.spirit.summonerId))) && a.spirit?.present !== false);
  const powers = mine.flatMap((a) => chasePowersOf(a).map((id) => ({ a, id })));
  const spells = mine.flatMap((a) => (a.spells || []).filter((s) => chaseSpellKind(s)).map((s) => ({ a, s })));
  if (!powers.length && !spells.length) return null;
  const use = (a: Actor, power: string, dir?: number) => act('chaseGear/power', { actorId: a.id, power, targetId: cv.id, ...(dir ? { dir } : {}) });
  const need = v ? t('Threshold {n}.', { n: movementThreshold(vehicleStats(v).body) }) : '';
  return <>
    <h4>{t('Magic on this vehicle')}</h4>
    <div className="chase-shots">
      {powers.map(({ a, id }) => id === 'accident'
        ? <Button small key={a.id + id} onClick={() => use(a, id)} title={t(CHASE_POWERS.accident.text)}>✦ {t('Accident')} · {a.name}</Button>
        : [1, -1].map((dir) => <Button small key={a.id + id + dir} disabled={!!cv.magic?.some((m) => m.kind === 'movement')} onClick={() => use(a, id, dir)} title={`${t(CHASE_POWERS.movement.text)} ${need}`}>✦ {dir > 0 ? t('Movement: faster') : t('Movement: slower')} · {a.name}</Button>))}
      {spells.map(({ a, s }) => <Button small key={a.id + s.id} onClick={() => setCast({ actor: a, spellId: s.id })}>✦ {itemLabel(s)} · {a.name}</Button>)}
    </div>
    {cast && <CastModal game={game} actor={cast.actor} spellId={cast.spellId} chaseVehicleId={cv.id} onClose={() => setCast(null)} />}
  </>;
}

/** Flat tires, smoke, Speed by magic. */
export function GearBadges({ game, cv, v }: { game: GameView; cv: ChaseVehicle; v: Vehicle | undefined }) {
  const gm = game.me.role === 'gm';
  const own = game.me.characterIds || [];
  const tires = v?.breakdowns?.tires || 0;
  return <>
    {tires > 0 && <span className="badge badge-red">{tn(tires, '{n} flat tire (−2)', '{n} flat tires (−{m})', { m: 2 * tires })}</span>}
    {cv.turn?.smoke && <span className="badge badge-amber" title={t('Moderate visibility this turn')}>{t('in the smoke')}</span>}
    {(cv.magic || []).map((m) => <span className="badge badge-magenta" key={m.id} title={m.next ? t('From the next turn') : m.name}>
      {m.kind === 'slow' || m.speed < 0 ? t('Speed −{n}: magic', { n: Math.abs(m.speed) }) : t('Speed +{n}: magic', { n: m.speed })}
      {(gm || (own.includes(m.by) && !m.sustainedId)) && <button type="button" className="chase-x" onClick={() => act('chaseGear/endMagic', { id: cv.id, magicId: m.id })} title={t('End it')} aria-label={t('End it')}>✕</button>}
    </span>)}
  </>;
}

/** GM: what a decker, a power or the road did, in one click. */
export function GmEffects({ cv }: { cv: ChaseVehicle }) {
  if (cv.crashed) return null;
  const go = (effect: string) => act('chaseGear/effect', { id: cv.id, effect });
  return (
    <div className="row wrap gap-s small">
      <span className="muted">{t('Something happens to it')}</span>
      <Button small onClick={() => go('test')} title={t('A Vehicle Test at the road\'s threshold, or a crash: ice, debris, a spell…')}>{t('Test or crash')}</Button>
      <Button small onClick={() => go('glitch')} title={t('As a glitch at the wheel: you decide about the crash')}>{t('Glitch')}</Button>
      <Button small disabled={!!cv.stuck} onClick={() => go('reboot')} title={t('Reboot Device (SR5 p. 242): off until the end of the next turn')}>{t('Reboot')}</Button>
    </div>
  );
}
