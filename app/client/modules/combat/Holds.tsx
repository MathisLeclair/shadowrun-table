// Grapples in progress (attacks.holds: Subduing SR5 p. 195, Clinch / Escape Run & Gun p. 119-120) and the GM's called shot
// setting (which called shots at characters the table allows, SR5 p. 195-196). Server: server/modules/33-attacks.ts.
import { useState } from 'react';
import { Button, Toggle } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { ACTION_BY_ID, CALLED_SHOTS } from '/shared/combat.ts';
import { ownsActorId } from './attack-common.ts';
import { RollDialog } from '../sheet/RollDialog.tsx';
import { BookRef } from '../books/BookRef.tsx';
import type { GameView, Hold } from '../../../shared/types.ts';

const act = (type: string, payload: object) => send(type, payload).catch(() => null);

/** The holds the user takes part in (GM: all). */
export function myHolds(game: GameView): Hold[] {
  return (game.attacks?.holds || []).filter((h) => ownsActorId(game, h.holderId) || ownsActorId(game, h.heldId));
}

/** One card per hold: the holder hurts the held (Stun = STR) or lets go; the held rolls an Escape test. */
export function HoldsPanel({ game }: { game: GameView }) {
  const [escaping, setEscaping] = useState<string | null>(null);
  const holds = myHolds(game);
  if (!holds.length) return null;
  const escape = ACTION_BY_ID.escape;
  const escaper = escaping ? game.actors?.[escaping] : null;
  return (
    <div className="atk-holds">
      {holds.map((h) => (
        <div className="atk-card" key={h.id}>
          <div className="atk-card-title">
            <b>{h.holderName}</b> <span className="faint">{h.kind === 'subdue' ? t('holds') : t('clinches')}</span> <b>{h.heldName}</b>
          </div>
          <div className="small muted">
            {h.kind === 'subdue' ? t('Subdued: no action needing movement, counts as prone.') : t('Clinched: cannot move away; Superior Position +2.')}{' '}
            {t('Escape threshold {n}.', { n: h.net })} <BookRef source={h.kind === 'subdue' ? 'SR5' : 'RG'} page={h.kind === 'subdue' ? 195 : 119} />
          </div>
          <div className="row wrap gap-s atk-card-actions">
            {ownsActorId(game, h.holderId) && h.kind === 'subdue' && (
              <Button small variant="primary" title={t('Stun damage equal to your STR, armor applies (Complex Action)')} onClick={() => act('attack/grapple', { holdId: h.id, op: 'damage' })}>
                {t('Hurt (STR)')}
              </Button>
            )}
            {ownsActorId(game, h.holderId) && (
              <Button small variant="ghost" onClick={() => act('attack/grapple', { holdId: h.id, op: 'release' })}>
                {t('Let go')}
              </Button>
            )}
            {ownsActorId(game, h.heldId) && (
              <Button small variant="primary" title={t(escape.note)} onClick={() => setEscaping(h.heldId)}>
                {t('Escape')}
              </Button>
            )}
          </div>
        </div>
      ))}
      {escaper && (
        <RollDialog
          game={game}
          actor={escaper}
          preset={{ attr: escape.attr, skillId: escape.skillId, label: escape.name, actionId: escape.id }}
          onClose={() => setEscaping(null)}
        />
      )}
    </div>
  );
}

/** GM: the called shots at characters the table allows (none ticked off = all allowed). */
export function CalledShotSettings({ game }: { game: GameView }) {
  const allowed = game.attacks?.calledShots ?? null;
  const set = (id: string, on: boolean) => {
    const cur = allowed ?? CALLED_SHOTS.map((c) => c.id);
    const next = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
    act('attack/settings', { calledShots: next.length === CALLED_SHOTS.length ? null : next });
  };
  return (
    <div className="col gap-s atk-shot-settings">
      <div className="faint small">
        {t('Called shots at characters allowed at this table:')} <BookRef source="SR5" page={195} />
      </div>
      {CALLED_SHOTS.map((c) => (
        <Toggle key={c.id} value={!allowed || allowed.includes(c.id)} onChange={(v) => set(c.id, v)} label={t(c.name)} title={t(c.note)} />
      ))}
    </div>
  );
}
