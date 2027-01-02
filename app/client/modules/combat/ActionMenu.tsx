// « + Action » menu of the action counter. An action the app can play opens where it is played (attack dialog, reload, spell,
// Matrix…), and is counted by the server once done; the others are counted at once ('combat/spend'), with what they change on
// the table (prone, cover, running…). Interrupts are paid at once ('combat/interrupt') and the defense tests count them.
import { useState, type ChangeEvent } from 'react';
import { send } from '../../lib/net.ts';
import { Button, promptText } from '../../lib/ui.tsx';
import { isNarrow, openSheet, setUI } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';
import { INTERRUPT_ACTIONS, PHASE_ACTIONS, PHASE_ACTION_TYPES, isFullDefense } from '/shared/combat.ts';
import { canPerceiveAstral, canProjectAstral, focusKind, isAwakened } from '/shared/magic.ts';
import { controlRigRating } from '/shared/vehicles.ts';
import { RollDialog } from '../sheet/RollDialog.tsx';
import { ReloadDialog } from '../sheet/weapon-ui.tsx';
import { Overlay, itemLabel } from '../sheet/common.tsx';
import { hasRemovableClip, isThrownExplosive, isUnarmed, usesAmmo } from '../sheet/inventory.ts';
import { openMagic } from '../magic/common.tsx';
import { openMatrix } from '../matrix/common.tsx';
import CastModal from '../magic/CastModal.tsx';
import SummonModal from '../magic/SummonModal.tsx';
import BanishModal from '../magic/BanishModal.tsx';
import { turnInfo } from './attack-common.ts';
import type { Actor, CombatEntry, GameView, PhaseActionType, Weapon } from '../../../shared/types.ts';
import type { RollPreset } from '../sheet/types.ts';

const MENU_TYPES = ['free', 'simple', 'complex'] as const;

type Dialog =
  | { kind: 'roll'; preset: RollPreset }
  | { kind: 'reload'; weaponId: string }
  | { kind: 'pick'; title: string; weapons: Weapon[]; run: (w: Weapon) => void }
  | { kind: 'cast'; reckless: boolean }
  | { kind: 'summon' }
  | { kind: 'banish' };

const quiet = (type: string, payload: object): void => void send(type, payload).catch(() => null);
const isReady = (w: Weapon): boolean => w.equipped !== false || isUnarmed(w);
const isThrown = (w: Weapon): boolean => isThrownExplosive(w) || w.skill === 'throwing_weapons';
const rating = (a: Actor, id: string): number => (a.skills || []).find((s) => s.id === id)?.rating || 0;

/** How the app plays this action for this character; null: nothing to play here, it is only counted. */
function playOf(id: string, game: GameView, actor: Actor, show: (d: Dialog) => void): (() => void) | null {
  const all = actor.weapons || [];
  const attack = (ok: (w: Weapon) => boolean) => {
    const w = all.find((x) => isReady(x) && ok(x));
    return w ? () => show({ kind: 'roll', preset: { skillId: w.skill || 'exotic_weapon', weaponId: w.id, label: `Attack — ${w.name}`, _k: Date.now() } }) : null; // i18n-ignore: stored label, shown with rollLabel()
  };
  /** One weapon: at once; several: a list. */
  const onWeapon = (title: string, ok: (w: Weapon) => boolean, run: (w: Weapon) => void) => {
    const list = all.filter(ok);
    if (!list.length) return null;
    return () => (list.length === 1 ? run(list[0]) : show({ kind: 'pick', title, weapons: list, run }));
  };
  /** A page behind the dock: on a phone the dock covers it. */
  const page = (open: () => void) => () => {
    open();
    if (isNarrow()) setUI({ dockOpen: false });
  };
  const full = (w: Weapon): boolean => Number(w.ammoLoaded) >= Number(w.ammoMax);
  const reload = (w: Weapon) => show({ kind: 'reload', weaponId: w.id });
  const unload = (eject: boolean) => (w: Weapon) => quiet('weapon/unload', { actorId: actor.id, weaponId: w.id, ...(eject ? { eject } : {}) });
  const clipIn = (w: Weapon): boolean => isReady(w) && usesAmmo(w) && hasRemovableClip(w) && !w.noClip;
  const awakened = isAwakened(actor);
  const astral = game.magic?.astral?.[actor.id]?.mode || null;
  const setAstral = (mode: string | null) => () => quiet('magic/astral', { actorId: actor.id, mode, mapId: game.scene?.activeMapId });
  switch (id) {
    case 'call-shot':
    case 'multiple-attacks':
      return attack((w) => !isUnarmed(w)) || attack(() => true);
    case 'fire-simple':
    case 'fire-complex':
      return attack((w) => w.kind !== 'melee' && !isThrown(w));
    case 'throw':
      return attack(isThrown);
    case 'melee':
      return attack((w) => w.kind === 'melee' && !isUnarmed(w)) || attack((w) => w.kind === 'melee');
    case 'reload':
      return onWeapon(t('Reload'), (w) => isReady(w) && usesAmmo(w) && !w.noClip && !full(w), reload);
    case 'insert-clip':
      return onWeapon(t('Insert clip'), (w) => isReady(w) && usesAmmo(w) && !!w.noClip, reload);
    case 'remove-clip':
      return onWeapon(t('Remove clip'), clipIn, unload(false));
    case 'eject-clip':
      return onWeapon(t('Eject smartgun clip'), clipIn, unload(true));
    case 'ready-weapon':
      return onWeapon(t('Ready weapon'), (w) => !isReady(w), (w) => quiet('actor/updateItem', { actorId: actor.id, list: 'weapons', itemId: w.id, patch: { equipped: true } }));
    case 'cast-spell':
    case 'reckless-spell':
      return awakened && (actor.spells || []).length ? () => show({ kind: 'cast', reckless: id === 'reckless-spell' }) : null;
    case 'summon':
      return awakened && rating(actor, 'summoning') ? () => show({ kind: 'summon' }) : null;
    case 'banish':
      return awakened && rating(actor, 'banishing') ? () => show({ kind: 'banish' }) : null;
    case 'call-spirit':
    case 'command-spirit':
    case 'dismiss-spirit':
      return Object.values(game.actors || {}).some((a) => 'spirit' in a && a.spirit?.summonerId === actor.id) ? page(() => openMagic(actor.id)) : null;
    case 'activate-focus':
      return (actor.gear || []).some((g) => focusKind(g) && !g.active) ? page(() => openMagic(actor.id)) : null;
    case 'shift-perception':
      return canPerceiveAstral(actor) && astral !== 'projecting' ? setAstral(astral ? null : 'perceiving') : null;
    case 'astral-projection':
      return canProjectAstral(actor) && astral !== 'projecting' ? setAstral('projecting') : null;
    case 'matrix-action':
      return actor.matrix ? page(() => openMatrix(actor.id)) : null;
    case 'jump-in':
      return controlRigRating(actor) && (actor.vehicles || []).length ? () => openSheet(actor.id, 'vehicles') : null;
    default:
      return null;
  }
}

export default function ActionMenu({ game, e }: { game: GameView; e: CombatEntry }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const viewActor = e.actorId ? game.actors?.[e.actorId] : null;
  const actor = viewActor && 'attributes' in viewActor ? (viewActor as Actor) : null;
  const onFull = !!e.actorId && turnInfo(game, e.actorId).boosts.some((id) => isFullDefense(id));
  const close = () => setDialog(null);

  const onChange = async (ev: ChangeEvent<HTMLSelectElement>) => {
    const v = ev.target.value;
    ev.target.value = '';
    if (!v) return;
    const [kind, id] = v.split(':');
    if (kind === 'int') return quiet('combat/interrupt', { entryId: e.id, interrupt: id });
    if (kind === 'id') {
      const play = actor && playOf(id, game, actor, setDialog);
      if (play) return play();
      const ok = await send('combat/spend', { entryId: e.id, actionId: id }).then(() => true, () => false);
      // Observe in Detail (SR5 p. 165) is a Perception test.
      if (ok && id === 'observe' && actor) setDialog({ kind: 'roll', preset: { skillId: 'perception', _k: Date.now() } });
      return;
    }
    const type = id as PhaseActionType;
    const label = await promptText(t('What does {name} do? ({type})', { name: e.name, type: t(PHASE_ACTION_TYPES[type]) }), '');
    if (label === null || label === undefined) return;
    quiet('combat/spend', { entryId: e.id, type, label: String(label).trim() });
  };

  const reloading = dialog?.kind === 'reload' ? (actor?.weapons || []).find((w) => w.id === dialog.weaponId) : null;
  return (
    <>
      <select className="input cbt-actmenu" value="" onChange={onChange} onClick={(ev) => ev.stopPropagation()} title={t('Take or count an action of this pass (›: opens where it is played)')}>
        <option value="">{t('+ Action…')}</option>
        {MENU_TYPES.map((type) => (
          <optgroup key={type} label={t(PHASE_ACTION_TYPES[type])}>
            {PHASE_ACTIONS.filter((a) => a.type === type)
              .map((a) => ({ id: a.id, name: t(a.name), ref: `${a.source} ${a.page}`, plays: !!actor && !!playOf(a.id, game, actor, setDialog) }))
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((a) => (
                <option key={a.id} value={'id:' + a.id} title={a.ref}>
                  {a.name + (a.plays ? ' ›' : '')}
                </option>
              ))}
            <option value={'other:' + type}>{t('Other…')}</option>
          </optgroup>
        ))}
        {actor && (
          <optgroup label={t(PHASE_ACTION_TYPES.interrupt)}>
            {INTERRUPT_ACTIONS.map((a) => (
              <option key={a.id} value={'int:' + a.id} title={`${a.source} ${a.page}`} disabled={a.id === 'full-defense' && onFull}>
                {`${t(a.name)} (−${a.ini})`}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {actor && dialog?.kind === 'roll' && <RollDialog key={dialog.preset._k} game={game} actor={actor} preset={dialog.preset} onClose={close} />}
      {actor && reloading && <ReloadDialog actor={actor} w={reloading} gm={game.me?.role === 'gm'} houseRules={game.houseRules} onClose={close} />}
      {actor && dialog?.kind === 'cast' && <CastModal game={game} actor={actor} reckless={dialog.reckless} onClose={close} />}
      {actor && dialog?.kind === 'summon' && <SummonModal game={game} actor={actor} onClose={close} />}
      {actor && dialog?.kind === 'banish' && <BanishModal game={game} actor={actor} onClose={close} />}
      {dialog?.kind === 'pick' && (
        <Overlay title={dialog.title} onClose={close} width={380}>
          <div className="sh-list">
            {dialog.weapons.map((w) => (
              <div className="sh-list-row" key={w.id}>
                <b className="grow">{itemLabel(w)}</b>
                {usesAmmo(w) && <span className="mono">{w.ammoLoaded ?? 0}/{w.ammoMax}</span>}
                <Button small variant="primary" onClick={() => { close(); dialog.run(w); }}>
                  {t('Choose')}
                </Button>
              </div>
            ))}
          </div>
        </Overlay>
      )}
    </>
  );
}
