// The chase in the Initiative dock and on the phone's « My turn »: one line, the chase itself is in the Map tab (ChaseView.tsx).
import { useState } from 'react';
import { Button } from '../../lib/ui.tsx';
import { t, tn } from '../../lib/i18n.ts';
import { POPOUT_TAB } from '../../lib/layout-store.ts';
import ChaseSetup from './ChaseSetup.tsx';
import { canDrive, openChase } from './chase-common.tsx';
import type { GameView } from '../../../shared/types.ts';
import './chase.css';

export default function ChaseDock({ game }: { game: GameView }) {
  const [setup, setSetup] = useState(false);
  const c = game.chase;
  const gm = game.me?.role === 'gm';
  if (!c?.active) {
    if (!gm) return null;
    return <>
      <div className="row gap-s"><Button small variant="ghost" onClick={() => setSetup(true)} title={t('Chase Combat between vehicles (SR5 p. 203)')}>🏁 {t('Start a chase')}</Button></div>
      {setup && <ChaseSetup game={game} onClose={() => setSetup(false)} />}
    </>;
  }
  const owed = (c.pending || []).filter((p) => { const cv = c.vehicles.find((x) => x.id === p.chaseVehicleId); return cv && canDrive(game, cv); }).length;
  return (
    <div className="chase-line">
      <strong>🏁 {t('Chase — turn {n}', { n: c.round })}</strong>
      {owed > 0 && <span className="badge badge-amber">{tn(owed, '{n} Vehicle Test to roll', '{n} Vehicle Tests to roll')}</span>}
      {!POPOUT_TAB && <Button small onClick={openChase}>{t('Open the chase')}</Button>}
    </div>
  );
}
