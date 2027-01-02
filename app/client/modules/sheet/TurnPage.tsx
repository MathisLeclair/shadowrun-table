// « My turn » (players, phone only: registry `phoneOnly`): one screen with what matters during a fight — condition
// monitors and wound modifier, Edge, initiative and the action counter of this pass, the ready weapons (ammo, fire
// modes, attack / reload), active afflictions and effects, and the pinned rolls (one tap rolls; pinned.ts).
// Docs: docs/modules/workspace.md (« Phone »).
import { useState } from 'react';
import { Button, Empty, Tabs } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { goTab, setUI } from '../../lib/ui-store.ts';
import { attr } from '/shared/sr5.ts';
import { derivedWithModifiers } from '/shared/modifiers.ts';
import { t, tn } from '../../lib/i18n.ts';
import { Avatar, ConditionTrack, EdgePips, DiceFaces, RollBadges, itemLabel, isRestricted, signed, rollLabel, cssVars, damageLabel, modeLabel } from './common.tsx';
import { useDerivedModifiers } from './modifiers-ui.tsx';
import { RollDialog } from './RollDialog.tsx';
import { ReloadDialog, StrikeButton } from './weapon-ui.tsx';
import { Afflictions, isReady } from './tab-combat.tsx';
import { EffectIcons } from './effects.tsx';
import { usesAmmo, isUnarmed } from './inventory.ts';
import { rollPin, pinPreset, savePins } from './pinned.ts';
import ActionCounter from '../combat/ActionCounter.tsx';
import ChaseDock from '../chase/ChaseDock.tsx';
import { isRunning } from '../../../shared/running.ts';
import type { Actor, GameView, PinnedRoll, Weapon } from '../../../shared/types.ts';
import type { RollPreset, ShownRoll } from './types.ts';
import './turn.css';

export default function TurnPage({ game }: GameProps) {
  const ids = (game.me.characterIds || []).filter((id) => game.actors?.[id] && !isRestricted(game.actors[id]));
  const [sel, setSel] = useState<string | null>(null);
  if (!ids.length) {
    return (
      <div className="page turn-page">
        <Empty>{t('No character yet — the GM can assign you one.')}</Empty>
      </div>
    );
  }
  const current = sel && ids.includes(sel) ? sel : ids[0];
  return (
    <div className="page turn-page">
      {ids.length > 1 && (
        <Tabs
          className="turn-chars"
          tabs={ids.map((id) => ({ id, label: game.actors[id].name }))}
          value={current}
          onChange={setSel}
        />
      )}
      <ChaseDock game={game} />
      <Turn key={current} game={game} actor={game.actors[current] as Actor} />
    </div>
  );
}

function Turn({ game, actor }: { game: GameView; actor: Actor }) {
  const { dm: dmMods } = useDerivedModifiers(actor);
  const dm = dmMods || derivedWithModifiers(actor, []);
  const [preset, setPreset] = useState<RollPreset | null>(null);
  const [reload, setReload] = useState<Weapon | null>(null);
  const [last, setLast] = useState<{ pin: string; roll: ShownRoll } | null>(null);
  const [busy, setBusy] = useState('');
  const [editPins, setEditPins] = useState(false);
  const c = actor.condition || {};
  const setCond = (k: string) => (v: number) => send('actor/update', { actorId: actor.id, patch: { condition: { [k]: v } } }).catch(() => {});
  const edgeMax = attr(actor, 'EDG');
  const edge = actor.edge?.current ?? edgeMax;

  // Initiative: this character's entry when a fight is on.
  const combat = game.combat?.active ? game.combat : null;
  const entry = combat ? (combat.entries || []).find((e) => e.actorId === actor.id) || null : null;
  const myTurn = !!entry && combat?.currentId === entry.id;

  const all = actor.weapons || [];
  const armed = all.filter((w) => isReady(w) && !isUnarmed(w));
  const weapons = armed.length ? armed : all.filter(isUnarmed);
  const attack = (w: Weapon) => setPreset({ skillId: w.skill || 'exotic_weapon', weaponId: w.id, label: `Attack — ${w.name}`, _k: Date.now() }); // i18n-ignore: stored label, shown with rollLabel()

  const pins = actor.pinnedRolls || [];
  const tapPin = async (p: PinnedRoll) => {
    if (editPins) return;
    if (p.weaponId) return setPreset({ ...pinPreset(p), _k: Date.now() }); // an attack needs a target and a fire mode
    setBusy(p.id);
    try {
      setLast({ pin: p.name, roll: await rollPin(actor, p) });
    } catch {
      /* toast already shown */
    } finally {
      setBusy('');
    }
  };
  const secondChance = async () => {
    if (!last?.roll.logId) return;
    try {
      const r = await send<ShownRoll>('dice/secondChance', { logId: last.roll.logId });
      setLast({ ...last, roll: { ...last.roll, ...r } });
    } catch {}
  };
  const movePin = (i: number, d: number) => {
    const next = [...pins];
    const [p] = next.splice(i, 1);
    next.splice(Math.max(0, Math.min(next.length, i + d)), 0, p);
    savePins(actor, next).catch(() => {});
  };

  return (
    <div className="turn" style={cssVars({ '--pc': actor.color || '#3fd6d0' })}>
      <div className="turn-head">
        <Avatar actor={actor} size={40} />
        <div className="grow">
          <div className="turn-name">{actor.name}</div>
          <EffectIcons game={game} actor={actor} />
        </div>
        <Button small variant="ghost" onClick={() => goTab('sheet')}>
          {t('Full sheet')} ›
        </Button>
      </div>

      {entry && combat && (
        <section className={'turn-card turn-init' + (myTurn ? ' now' : '')}>
          <div className="turn-init-row">
            <div className="turn-big">
              <span className="turn-big-val">{entry.toRoll ? '—' : entry.score}</span>
              <span className="turn-big-label">{t('Initiative')}</span>
            </div>
            <div className="grow">
              <div className={'turn-init-status' + (myTurn ? ' cyan' : '')}>
                {myTurn ? t('Your turn!') : entry.toRoll ? t('Initiative not rolled yet') : entry.acted ? t('Already acted this pass') : t('Waiting for your turn')}
              </div>
              <div className="muted small">
                {t('Combat Turn {round} · Pass {pass}', { round: combat.round, pass: combat.pass })}
                {isRunning(game, entry) && (
                  <>
                    {' '}
                    <span className="badge badge-amber" title={entry.sprint ? t('Sprinting this Combat Turn: −2 dice on actions (not melee attacks or Sprint), +4 to defend, {n} m more to run (SR5 p. 162)', { n: entry.sprint.meters }) : t('Running until the end of the Combat Turn: −2 dice on actions (not melee attacks or Sprint), +2 to defend (SR5 p. 161-162, 190)')}>
                      {entry.sprint ? t('state::Sprinting') : t('state::Running')}
                    </span>
                  </>
                )}
              </div>
            </div>
            <Button small variant="ghost" onClick={() => setUI({ dockTab: 'combat', dockOpen: true })}>
              {t('Order')}
            </Button>
          </div>
          <ActionCounter game={game} e={entry} canControl menu />
        </section>
      )}

      <section className="turn-card">
        <ConditionTrack label={t('Physical')} kind="physical" max={dm.physicalMonitor} value={c.physical || 0} onSet={setCond('physical')} />
        <ConditionTrack label={t('Stun')} kind="stun" max={dm.stunMonitor} value={c.stun || 0} onSet={setCond('stun')} />
        {c.overflow ? <ConditionTrack label={t('Overflow')} kind="overflow" max={dm.overflowMax} value={Math.min(c.overflow, dm.overflowMax)} wounds={false} onSet={setCond('overflow')} /> : null}
        <div className="turn-row">
          <span className={'badge ' + (dm.woundModifier ? 'badge-red' : '')}>{t('Wound modifier {n}', { n: dm.woundModifier ? signed(dm.woundModifier) : '0' })}</span>
          <span className="grow" />
          <span className="turn-edge">
            <span className="field-label">{t('Edge')}</span> <b className="mono">{edge}/{edgeMax}</b>
          </span>
        </div>
        <EdgePips actor={actor} canUse size="lg" />
        <Afflictions s={{ actor, game, gm: false }} />
      </section>

      <section className="turn-card">
        <div className="turn-sec-head">
          <h4 className="section-title">{t('Pinned rolls')}</h4>
          {pins.length > 0 && (
            <Button small variant={editPins ? 'primary' : 'ghost'} onClick={() => setEditPins(!editPins)}>
              {editPins ? t('Done') : '✎ ' + t('Edit')}
            </Button>
          )}
        </div>
        {pins.length ? (
          <div className="turn-pins">
            {pins.map((p, i) => (
              <div key={p.id} className={'turn-pin' + (busy === p.id ? ' busy' : '')}>
                <button type="button" className="turn-pin-btn" disabled={!!busy} onClick={() => tapPin(p)}>
                  <span className="turn-pin-icon" aria-hidden="true">
                    {p.weaponId ? '⌖' : '⚄︎'}
                  </span>
                  <span className="turn-pin-name">{p.name}</span>
                </button>
                {editPins && (
                  <div className="turn-pin-edit">
                    <button type="button" className="icon-btn" disabled={i === 0} title={t('Move up')} aria-label={t('Move up')} onClick={() => movePin(i, -1)}>
                      ↑
                    </button>
                    <button type="button" className="icon-btn" disabled={i === pins.length - 1} title={t('Move down')} aria-label={t('Move down')} onClick={() => movePin(i, 1)}>
                      ↓
                    </button>
                    <button type="button" className="icon-btn" title={t('Unpin')} aria-label={t('Unpin')} onClick={() => savePins(actor, pins.filter((x) => x.id !== p.id)).catch(() => {})}>
                      ✕
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="muted small">{t('Open a roll from your sheet and tap 📌 to pin it here: one tap will roll it.')}</div>
        )}
        {last && (
          <div className="turn-last">
            <div className="turn-last-hits">
              <b>{last.roll.hits ?? 0}</b>
              <span>{tn(last.roll.hits ?? 0, 'one::hit', 'other::hits')}</span>
            </div>
            <div className="grow col gap-s">
              <span className="small">
                <b>{last.pin}</b>
                {last.roll.label ? <span className="muted"> · {rollLabel(last.roll)}</span> : null}
              </span>
              <DiceFaces roll={last.roll} small />
              <RollBadges roll={last.roll} />
            </div>
            <div className="col gap-s">
              {!last.roll.explode && !last.roll.secondChance && edge > 0 && (
                <Button small variant="accent" onClick={secondChance} title={t('Reroll every die that isn\'t a hit (1 Edge point)')}>
                  {t('Second Chance')}
                </Button>
              )}
              <button type="button" className="icon-btn" title={t('Close')} aria-label={t('Close')} onClick={() => setLast(null)}>
                ✕
              </button>
            </div>
          </div>
        )}
      </section>

      {weapons.length > 0 && (
        <section className="turn-card">
          <h4 className="section-title">{t('Ready weapons')}</h4>
          {weapons.map((w) => {
            const ammo = usesAmmo(w);
            const loaded = ammo ? Number(w.ammoLoaded ?? w.ammoMax) || 0 : 0;
            return (
              <div key={w.id} className="turn-weapon">
                <div className="grow">
                  <div className="turn-weapon-name">{itemLabel(w)}</div>
                  <div className="muted small">
                    {[damageLabel(w.damage), w.ap !== undefined && w.ap !== null && w.ap !== '' && w.ap !== 0 && w.ap !== '0' ? t('AP {n}', { n: w.ap }) : '', w.mode && w.mode !== '0' ? modeLabel(w.mode) : ''].filter(Boolean).join(' · ')}
                  </div>
                </div>
                {ammo && (
                  <span className={'badge mono' + (loaded < 1 ? ' badge-red' : '')} title={t('Loaded rounds')}>
                    {loaded}/{w.ammoMax}
                  </span>
                )}
                {ammo && (
                  <Button small variant="ghost" onClick={() => setReload(w)}>
                    ↻
                  </Button>
                )}
                <StrikeButton w={w} onAttack={attack} />
                <Button variant="primary" onClick={() => attack(w)}>
                  {t('Attack')}
                </Button>
              </div>
            );
          })}
        </section>
      )}

      {preset && <RollDialog key={preset._k} game={game} actor={actor} preset={preset} onClose={() => setPreset(null)} className="turn-dialog" />}
      {reload && <ReloadDialog actor={actor} w={reload} gm={false} houseRules={game.houseRules} onClose={() => setReload(null)} className="turn-dialog" />}
    </div>
  );
}
