// « i » of a skill row in the creator: on hover or focus, a card with what the skill does and its rules
// (attribute, group, category, limit, defaulting, common specializations, book page).
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SKILL_BY_ID, skillDefaultLimit } from '/shared/sr5.ts';
import { skillRef } from '/shared/bookrefs.ts';
import { t, getLang, attrLabel, limitLabel, skillLabel, skillGroupLabel, skillCategoryLabel } from '../../lib/i18n.ts';
import { SKILL_DESC, SKILL_SPECS } from './skill-info.ts';

const WIDTH = 320;

export function SkillInfo({ id }: { id: string }) {
  const def = SKILL_BY_ID[id];
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  if (!def) return null;
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const up = r.bottom + 260 > window.innerHeight && r.top > 260; // no room below: open above
    setPos({ left: Math.max(8, Math.min(r.left - 12, window.innerWidth - WIDTH - 8)), top: up ? r.top - 6 : r.bottom + 6, up });
  };
  const hide = () => setPos(null);
  const limit = skillDefaultLimit(def);
  const fr = getLang() === 'fr';
  const specs = (SKILL_SPECS[id] || []).map(([en, f]) => (fr ? f : en));
  const book = skillRef(id);
  return (
    <span ref={ref} className="cg-sk-info" tabIndex={0} role="button" aria-label={t('About {skill}', { skill: skillLabel(def) })} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      i
      {pos &&
        createPortal(
          <div className={'cg-sk-card' + (pos.up ? ' up' : '')} style={{ left: pos.left, top: pos.top, width: WIDTH }} role="tooltip">
            <div className="cg-sk-card-title">{skillLabel(def)}</div>
            {SKILL_DESC[id] && <div className="cg-sk-card-desc">{t(SKILL_DESC[id])}</div>}
            <dl className="cg-sk-card-dl">
              <dt>{t('Attribute')}</dt>
              <dd>{attrLabel(def.attr)}</dd>
              <dt>{t('Category')}</dt>
              <dd>{skillCategoryLabel(def.cat)}</dd>
              {def.group && (
                <>
                  <dt>{t('Group')}</dt>
                  <dd>{skillGroupLabel(def.group)}</dd>
                </>
              )}
              <dt>{t('Limit')}</dt>
              <dd>{limit ? limitLabel(limit) : t('none (Force, level or Handling)')}</dd>
              <dt>{t('Untrained')}</dt>
              <dd>{def.def ? t('can default (attribute − 1)') : t('cannot be used untrained')}</dd>
              {specs.length > 0 && (
                <>
                  <dt>{t('Specializations')}</dt>
                  <dd>{specs.join(', ')}</dd>
                </>
              )}
              {book && (
                <>
                  <dt>{t('Book')}</dt>
                  <dd>
                    {book.source} p. {book.page}
                  </dd>
                </>
              )}
            </dl>
          </div>,
          document.body
        )}
    </span>
  );
}
