// Social tests, client side: open the dialog from anywhere (openSocial), labels, and the editor of the Social Modifiers
// table rows shared by the dialog (SocialModal) and the GM prompt (SocialPrompt). Rules: shared/social.ts.
import { Select } from '../../lib/ui.tsx';
import { setUI } from '../../lib/ui-store.ts';
import { t, skillLabel } from '../../lib/i18n.ts';
import { BookRef } from '../books/BookRef.tsx';
import { SOCIAL_SKILL_BY_ID, ATTITUDE_BY_ID, DESIRED_BY_ID, modifiersFor, modDefault, claimSide, type SocialModifierDef } from '/shared/social.ts';
import type { Attitude, DesiredId, GameView, SocialModClaim, SocialSkillId, SocialTest } from '../../../shared/types.ts';
import './social.css';

/** What the social dialog opens with (ui-store key `socialDraft`). */
export interface SocialDraft {
  speakerId?: string | null;
  targetActorId?: string | null;
  targetTokenId?: string | null;
  skill?: SocialSkillId | null;
}

/** Open the social test dialog (sheet skill rows, Judge Intentions, map token menu). */
export function openSocial(draft: SocialDraft = {}): void {
  setUI({ socialDraft: { ...draft } });
}
export function closeSocial(): void {
  setUI({ socialDraft: null });
}

/** Name of a test in the UI language (a skill name, « Judge Intentions »). */
export const socialSkillText = (skill: SocialSkillId | string): string => (skill === 'judgeIntentions' ? t('Judge Intentions') : skillLabel(skill));
export const attitudeText = (a: Attitude | string | null | undefined): string => t(ATTITUDE_BY_ID[a || 'neutral']?.label || 'Neutral');
export const desiredText = (d: DesiredId | string | null | undefined): string => t(DESIRED_BY_ID[d || 'noValue']?.label || 'Of no value to the NPC');
export const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

/** The other side's name: an actor of the view, or a manual target. */
export function targetText(game: GameView, test: Pick<SocialTest, 'target'>): string {
  if ('actorId' in test.target) return game.actors?.[test.target.actorId]?.name || '?';
  return test.target.name || '?';
}

/** Skills a character can start a social test with: the social skills (and Judge Intentions). */
export const SOCIAL_SKILL_IDS = Object.keys(SOCIAL_SKILL_BY_ID) as SocialSkillId[];
export const isSocialSkillId = (id: string | null | undefined): id is SocialSkillId => !!id && id in SOCIAL_SKILL_BY_ID;

/** Value text of a row (« +2 », « +1 to +3 », « Street Cred »). */
function rowValueText(m: SocialModifierDef): string {
  if (m.auto === 'streetCred') return t('+ Street Cred');
  if (m.auto === 'subjectStreetCred') return t('− Street Cred');
  if (m.value !== undefined) return signed(m.value);
  return m.range ? t('{min} to {max}', { min: signed(m.range[0]), max: signed(m.range[1]) }) : '';
}

/** Values a range row may take (0 left out: an unticked row). */
const rangeValues = (m: SocialModifierDef): number[] => {
  const out: number[] = [];
  for (let v = m.range![1]; v >= m.range![0]; v--) if (v) out.push(v);
  return out;
};

interface ModRowsProps {
  skill: SocialSkillId;
  mods: SocialModClaim[];
  onChange: (mods: SocialModClaim[]) => void;
  /** The GM sets every row; a player only the speaker's side (target rows are shown greyed). */
  gm: boolean;
  /** Read-only (a player's claims in the GM prompt are still editable: gm). */
  disabled?: boolean;
}
/** Rows of the Social Modifiers table (SR5 p. 140) for one test: a box per row, its value (range rows) and side (§ rows, GM). */
export function SocialModRows({ skill, mods, onChange, gm, disabled }: ModRowsProps) {
  const rows = modifiersFor(skill);
  if (!rows.length) return null;
  const claimOf = (m: SocialModifierDef) => mods.find((c) => c.id === m.id);
  const set = (m: SocialModifierDef, next: SocialModClaim | null) => {
    const rest = mods.filter((c) => c.id !== m.id);
    onChange(next ? [...rest, next] : rest);
  };
  return <div className="social-rows">
    {rows.map((m) => {
      const c = claimOf(m);
      const side = c ? claimSide(m, c) : m.side === 'target' ? 'target' : 'speaker';
      const locked = disabled || (!gm && m.side === 'target');
      return <div key={m.id} className={'social-row' + (c ? ' on' : '') + (m.side === 'target' ? ' target' : '') + (locked ? ' locked' : '')} title={!gm && m.side === 'target' ? t('The GM decides the target’s side') : undefined}>
        <label className="social-row-main">
          <input type="checkbox" checked={!!c} disabled={locked} onChange={(e) => set(m, e.target.checked ? { id: m.id, value: modDefault(m), ...(m.side === 'either' ? { side: 'speaker' } : {}) } : null)} />
          <span className="grow">{t(m.label)}</span>
        </label>
        {c && m.range && !locked
          ? <Select className="social-row-val" value={String(c.value)} onChange={(v) => set(m, { ...c, value: Number(v) })} options={rangeValues(m).map((v) => ({ value: String(v), label: signed(v) }))} />
          : <span className="mono small social-row-val">{c && m.range ? signed(c.value) : rowValueText(m)}</span>}
        {m.side === 'either' && c && gm && !disabled
          ? <Select className="social-row-side" value={side} onChange={(v) => set(m, { ...c, side: v as 'speaker' | 'target' })} options={[{ value: 'speaker', label: t('speaker') }, { value: 'target', label: t('target') }]} />
          : <span className="faint small social-row-side">{side === 'target' ? t('target') : t('speaker')}</span>}
      </div>;
    })}
    <div className="faint small">{t('Social Modifiers table')} <BookRef source="SR5" page={140} /></div>
  </div>;
}
