// Grapples in progress (attacks.holds: Subduing SR5 p. 195, Clinch / Escape / Reversal Run & Gun p. 119-124, Entanglement and Pin
// p. 111-112) and the GM's called shot setting (which called shots at characters the table allows, SR5 p. 195-196, Run & Gun
// p. 111-112). Server: server/modules/33-attacks.ts.
import { useState } from 'react';
import { Button, Toggle } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t, tk } from '../../lib/i18n.ts';
import { ACTION_BY_ID, CALLED_SHOTS, escapeTestOf, isGrapple, isUnlocked } from '/shared/combat.ts';
import { ownsActorId } from './attack-common.ts';
import { RollDialog } from '../sheet/RollDialog.tsx';
import { BookRef } from '../books/BookRef.tsx';
import type { RollPreset } from '../sheet/types.ts';
import type { GameView, Hold } from '../../../shared/types.ts';

const act = (type: string, payload: object) => send(type, payload).catch(() => null);

/** The holds the user takes part in (GM: all). */
export function myHolds(game: GameView): Hold[] {
  return (game.attacks?.holds || []).filter((h) => ownsActorId(game, h.holderId) || ownsActorId(game, h.heldId));
}

/** What each kind of hold means (verb between the two names, rule summary, book page). */
const HOLD_TEXT: Record<Hold['kind'], { verb: string; note: string; source: string; page: number }> = {
  subdue: { verb: tk('holds'), note: tk('Subdued: no action needing movement, counts as prone.'), source: 'SR5', page: 195 },
  clinch: { verb: tk('clinches'), note: tk('Clinched: cannot move away; Superior Position +2.'), source: 'RG', page: 119 },
  entangle: { verb: tk('entangles'), note: tk('Entangled: Agility lowered, cannot move away.'), source: 'RG', page: 111 },
  pin: { verb: tk('pins'), note: tk('Pinned: −2 on defense tests, cannot move.'), source: 'RG', page: 112 },
};

/** The roll to break free of a hold (Escape: Unarmed Combat + STR; Entanglement: Escape Artist + AGI; Pin: BOD + STR) or to reverse it. */
type HoldRoll = { actorId: string; preset: RollPreset };

/**
 * One card per hold: the holder hurts the held (subdue: Stun = STR) or lets go; the held rolls an Escape test (its kind's), rips
 * free of a pin, or — with martial art training — reverses a grapple (interrupt, −7 Initiative).
 */
export function HoldsPanel({ game }: { game: GameView }) {
  const [rolling, setRolling] = useState<HoldRoll | null>(null);
  const holds = myHolds(game);
  if (!holds.length) return null;
  const gm = game.me?.role === 'gm';
  const escape = ACTION_BY_ID.escape;
  const reversal = ACTION_BY_ID.reversal;
  const roller = rolling ? game.actors?.[rolling.actorId] : null;
  const escapePreset = (h: Hold): RollPreset => {
    const e = escapeTestOf(h.kind);
    return { attr: e.attr, ...(e.attr2 ? { attr2: e.attr2 } : {}), ...(e.skillId ? { skillId: e.skillId } : {}), label: escape.name, actionId: escape.id, holdId: h.id };
  };
  const canReverse = (h: Hold) => {
    const held = game.actors?.[h.heldId];
    return isGrapple(h) && (gm || (!!held && 'attributes' in held && isUnlocked(reversal, held)));
  };
  return (
    <div className="atk-holds">
      {holds.map((h) => {
        const txt = HOLD_TEXT[h.kind] || HOLD_TEXT.subdue;
        return (
          <div className="atk-card" key={h.id}>
            <div className="atk-card-title">
              <b>{h.holderName}</b> <span className="faint">{t(txt.verb)}</span> <b>{h.heldName}</b>
            </div>
            <div className="small muted">
              {t(txt.note)} {t('Escape threshold {n}.', { n: h.net })} <BookRef source={txt.source} page={txt.page} />
            </div>
            <div className="row wrap gap-s atk-card-actions">
              {ownsActorId(game, h.holderId) && h.kind === 'subdue' && (
                <Button small variant="primary" title={t('Stun damage equal to your STR, armor applies (Complex Action)')} onClick={() => act('attack/grapple', { holdId: h.id, op: 'damage' })}>
                  {t('Hurt (STR)')}
                </Button>
              )}
              {ownsActorId(game, h.holderId) && (h.kind !== 'pin' || gm) && (
                <Button small variant="ghost" onClick={() => act('attack/grapple', { holdId: h.id, op: 'release' })}>
                  {t('Let go')}
                </Button>
              )}
              {ownsActorId(game, h.heldId) && (
                <Button small variant="primary" title={h.kind === 'entangle' ? t('Escape Artist + AGI [Physical], Complex Action') : h.kind === 'pin' ? t('BOD + STR [Physical], Simple Action') : t(escape.note)}
                  onClick={() => setRolling({ actorId: h.heldId, preset: escapePreset(h) })}>
                  {h.kind === 'pin' ? t('Break free') : t('Escape')}
                </Button>
              )}
              {ownsActorId(game, h.heldId) && h.kind === 'pin' && (
                <Button small variant="ghost" title={t('Free Action: 1 Physical box per net hit of the pin, unresisted (+ what a failed Break Free missed)')} onClick={() => act('attack/grapple', { holdId: h.id, op: 'rip' })}>
                  {t('Rip free')}
                </Button>
              )}
              {ownsActorId(game, h.heldId) && canReverse(h) && (
                <Button small variant="ghost" title={t(reversal.note)}
                  onClick={() => setRolling({ actorId: h.heldId, preset: { attr: reversal.attr, skillId: reversal.skillId, label: reversal.name, actionId: reversal.id, holdId: h.id } })}>
                  {t('Reversal')}
                </Button>
              )}
            </div>
          </div>
        );
      })}
      {roller && rolling && <RollDialog game={game} actor={roller} preset={rolling.preset} onClose={() => setRolling(null)} />}
    </div>
  );
}

/** The settings' groups: core called shots, Run & Gun ones, ammo-specific ones (Run & Gun p. 116-118). */
const SHOT_GROUPS: Array<{ key: string; label: string; has: (c: (typeof CALLED_SHOTS)[number]) => boolean }> = [
  { key: 'core', label: tk('Core rulebook'), has: (c) => c.source === 'SR5' },
  { key: 'rg', label: tk('Run & Gun'), has: (c) => c.source === 'RG' && !c.ammo },
  { key: 'ammo', label: tk('With a special ammunition'), has: (c) => !!c.ammo },
];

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
        {t('Called shots at characters allowed at this table:')} <BookRef source="SR5" page={195} /> <BookRef source="RG" page={110} />
      </div>
      {SHOT_GROUPS.map((g) => (
        <div className="col gap-s" key={g.key}>
          <span className="field-label">{t(g.label)}</span>
          <div className="row wrap gap-s">
            {CALLED_SHOTS.filter(g.has).map((c) => (
              <Toggle key={c.id} value={!allowed || allowed.includes(c.id)} onChange={(v) => set(c.id, v)} label={t(c.name)} title={t(c.note)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
