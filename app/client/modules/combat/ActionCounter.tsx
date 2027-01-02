// Action counter of a tracker entry (SR5 p. 163): what it used this Initiative Pass, what is left, the defenses paid this turn, and
// the « + Action » menu (ActionMenu.tsx). Attacks, spells, reloads, Matrix actions… are counted by the server (server/lib/combat-actions.ts).
import { send } from '../../lib/net.ts';
import { t, tk } from '../../lib/i18n.ts';
import { PHASE_ACTION_TYPES, phaseUsage, phaseLeft, PHASE_LIMITS, DEFENSE_BY_ID, isFullDefense } from '../../../shared/combat.ts';
import ActionMenu from './ActionMenu.tsx';
import { turnInfo } from './attack-common.ts';
import type { CombatEntry, GameView, PhaseActionType, SpentAction } from '../../../shared/types.ts';

/** One-letter tag of each category (« G » Gratuite in French). */
const TYPE_ABBR: Record<PhaseActionType, string> = { free: tk('abbr::F'), simple: tk('abbr::S'), complex: tk('abbr::C'), interrupt: tk('abbr::I') };

const labelOf = (a: SpentAction): string => (typeof a.label === 'string' ? a.label : t(a.label.t, a.label.params));

/** Pips: 2 slots (Simple = 1, Complex = 2) and the Free Action. */
function Pips({ spent }: { spent: SpentAction[] }) {
  const u = phaseUsage(spent);
  const left = phaseLeft(u);
  const title = [
    t('Simple / Complex: {n} of {max} used', { n: Math.min(u.slots, PHASE_LIMITS.slots), max: PHASE_LIMITS.slots }),
    t('Free: {n} of {max} used', { n: Math.min(u.free, PHASE_LIMITS.free), max: PHASE_LIMITS.free }),
    left.simple ? (left.complex ? t('Left: 2 Simple or 1 Complex') : t('Left: 1 Simple')) : t('No Simple or Complex Action left'),
  ].join('\n');
  const slots = Array.from({ length: PHASE_LIMITS.slots }, (_, i) => i < u.slots);
  return (
    <span className="cbt-pips" title={title}>
      {slots.map((on, i) => (
        <i key={'s' + i} className={'cbt-pip' + (on ? ' on' : '') + (u.slots > PHASE_LIMITS.slots ? ' over' : '')} />
      ))}
      <i className={'cbt-pip free' + (u.free ? ' on' : '') + (u.free > PHASE_LIMITS.free ? ' over' : '')} />
    </span>
  );
}

interface ActionCounterProps {
  game: GameView;
  e: CombatEntry;
  /** Owner or GM: may count / take back actions. */
  canControl: boolean;
  /** Show the « + Action » menu. */
  menu?: boolean;
}
/** The counter line: pips, the actions taken (click one to take it back), the menu. */
export default function ActionCounter({ game, e, canControl, menu = false }: ActionCounterProps) {
  const spent = e.spent || [];
  // Known to the owner and the GM only.
  const turn = e.actorId ? turnInfo(game, e.actorId) : null;
  const full = turn?.boosts.find((id) => isFullDefense(id));
  const undo = (a: SpentAction) => send('combat/unspend', { entryId: e.id, actionId: a.id }).catch(() => {});
  return (
    <div className="cbt-acts" onClick={(ev) => ev.stopPropagation()}>
      <Pips spent={spent} />
      {spent.map((a) => {
        const title = [
          t(PHASE_ACTION_TYPES[a.type]) + (a.cost ? ` (−${a.cost})` : ''),
          a.over ? t('Over what an Action Phase allows (1 Free + 2 Simple or 1 Complex, one attack)') : '',
          canControl ? t('(click: take it back)') : '',
        ].filter(Boolean).join('\n');
        const cls = 'cbt-act t-' + a.type + (a.over ? ' over' : '');
        const body = (
          <>
            <b>{t(TYPE_ABBR[a.type])}</b>
            {labelOf(a)}
            {a.cost ? <span className="mono"> −{a.cost}</span> : null}
          </>
        );
        return canControl ? (
          <button key={a.id} type="button" className={cls} title={title} onClick={() => undo(a)}>
            {body}
          </button>
        ) : (
          <span key={a.id} className={cls} title={title}>
            {body}
          </span>
        );
      })}
      {e.aim ? <span className="cbt-state badge badge-cyan" title={t('Take Aim (SR5 p. 166): bonus for the next ranged attack; any other action loses it.')}>{t('aim ×{n}', { n: e.aim })}</span> : null}
      {e.recoil ? <span className="cbt-state badge badge-amber" title={t('Rounds fired since the last action other than shooting (progressive recoil, SR5 p. 175).')}>{t('recoil {n}', { n: e.recoil })}</span> : null}
      {full ? <span className="cbt-state badge badge-cyan" title={t('On full defense until the end of the Combat Turn: the dice are added to every defense test (SR5 p. 191)')}>{t(DEFENSE_BY_ID[full].name)}</span> : null}
      {turn?.prepaid ? <span className="cbt-state badge badge-cyan" title={t('Dodge, parry or block already paid: it costs nothing on the next defense test (SR5 p. 191)')}>{t('defense paid ×{n}', { n: turn.prepaid })}</span> : null}
      {menu && canControl && <ActionMenu game={game} e={e} />}
    </div>
  );
}
