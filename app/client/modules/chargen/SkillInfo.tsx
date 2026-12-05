// « i » of a skill row in the creator: on hover or focus, a card with what the skill does and its rules
// (attribute, group, category, limit, defaulting, common specializations, book page).
import { SKILL_BY_ID, skillDefaultLimit } from '/shared/sr5.ts';
import { skillRef } from '/shared/bookrefs.ts';
import { t, getLang, attrLabel, limitLabel, skillLabel, skillGroupLabel, skillCategoryLabel } from '../../lib/i18n.ts';
import { SKILL_DESC, SKILL_SPECS } from './skill-info.ts';
import { InfoHover } from './InfoHover.tsx';

export function SkillInfo({ id }: { id: string }) {
  const def = SKILL_BY_ID[id];
  if (!def) return null;
  const limit = skillDefaultLimit(def);
  const fr = getLang() === 'fr';
  const specs = (SKILL_SPECS[id] || []).map(([en, f]) => (fr ? f : en));
  const book = skillRef(id);
  return (
    <InfoHover label={t('About {skill}', { skill: skillLabel(def) })}>
      {() => (
        <>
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
        </>
      )}
    </InfoHover>
  );
}
