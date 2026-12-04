// Wizard step: Martial arts (Run & Gun p. 128). One style at creation, its first technique included in the style's
// karma, each further technique 5 karma, 5 techniques at most. Validation and cost: shared/chargen.ts compute().
import { Badge, Button, Panel, Empty } from '../../lib/ui.tsx';
import { t, tn, itemName } from '../../lib/i18n.ts';
import { LIMITS } from '/shared/chargen.ts';
import { Budget, StepIssues } from './common.tsx';
import Picker from './Picker.tsx';
import { BookRef, RuleRef } from '../books/BookRef.tsx';
import type { MartialArtStats } from '../../../shared/types.ts';
import type { LooseCatalogItem, StepProps } from './types.ts';
import './martial.css';

/** Styles Chummer reserves to adepts and mystic adepts (shared/chargen.ts ADEPT_STYLES). */
const ADEPT_STYLE = 'Way of Unified Mana (Hapsum-Do)';

const statsOf = (it: LooseCatalogItem | null | undefined): Partial<MartialArtStats> => (it?.stats || {}) as Partial<MartialArtStats>;

export function StepMartialArts({ data, update, result, issues, rc }: StepProps) {
  const r = result;
  const chosen = data.martialArt;
  const style = chosen ? rc.martial.find((s) => s.id === chosen.catalogId) || null : null;
  const st = statsOf(style);
  const techniques = st.techniques || [];
  const picked = chosen?.techniques || [];
  const techKarma = Number(st.techniqueKarma) || LIMITS.martialTechniqueKarma;
  const styleKarma = Number(st.karma) || LIMITS.martialStyleKarma;
  const full = picked.length >= LIMITS.martialTechniques;
  const adept = data.magic.type === 'adept' || data.magic.type === 'mystic';

  const toggle = (id: string) =>
    update((d) => {
      if (!d.martialArt) return;
      const has = d.martialArt.techniques.includes(id);
      if (has) d.martialArt.techniques = d.martialArt.techniques.filter((x) => x !== id);
      else if (d.martialArt.techniques.length < LIMITS.martialTechniques) d.martialArt.techniques.push(id);
    });

  return (
    <div className="cg-step">
      <p className="cg-lead">
        {t(
          'A martial art style teaches techniques for close combat and more. At creation you can buy one style, with karma: the style costs 7 karma and includes its first technique, each further technique costs 5 karma, 5 techniques at most (27 karma). More styles and techniques are learned in play (Training).'
        )}{' '}
        <RuleRef rule="martialArts" />
      </p>
      <div className="row wrap cg-budget-row">
        <Budget label={t('Karma spent')} used={r.karma.spent} total={r.karma.total} />
        <Budget label={t('Martial techniques')} used={picked.length} total={LIMITS.martialTechniques} />
      </div>

      <Panel
        title={style ? itemName(style) : t('Your style')}
        actions={
          style ? (
            <>
              <BookRef source={style.source} page={style.page} />
              <Badge color="amber">{t('{n} karma', { n: r.martial?.karma ?? styleKarma })}</Badge>
              <Button small variant="ghost" onClick={() => update((d) => (d.martialArt = null))}>
                {t('Remove the style')}
              </Button>
            </>
          ) : null
        }
      >
        {!chosen ? (
          <Empty>{t('No martial art: optional. Pick a style below to learn one.')}</Empty>
        ) : !style ? (
          <Empty>{t('Loading the catalog…')}</Empty>
        ) : (
          <>
            <p className="small muted">
              {tn(LIMITS.martialTechniques, 'Pick up to {n} technique: the first is included in the style ({style} karma), each further one costs {tech} karma.', 'Pick up to {n} techniques: the first is included in the style ({style} karma), each further one costs {tech} karma.', {
                style: styleKarma,
                tech: techKarma,
              })}
            </p>
            <div className="cg-ma-techs">
              {techniques.map((x) => {
                const i = picked.indexOf(x.id);
                const on = i >= 0;
                const blocked = !on && full;
                return (
                  <label key={x.id} className={'cg-ma-tech' + (on ? ' on' : '') + (blocked ? ' off' : '')} title={blocked ? t('{n} techniques at most at creation', { n: LIMITS.martialTechniques }) : ''}>
                    <input type="checkbox" checked={on} disabled={blocked} onChange={() => toggle(x.id)} />
                    <span className="grow">{itemName(x)}</span>
                    {on && <span className="small muted">{i === 0 ? t('included') : `+${techKarma} K`}</span>}
                    <BookRef source={x.source} page={x.page} />
                  </label>
                );
              })}
            </div>
          </>
        )}
      </Panel>

      <Panel title={t('Martial art styles')} pad={false} className="cg-mt">
        <Picker
          items={rc.martial}
          name={(it) => itemName(it)}
          meta={(it) => {
            const s = statsOf(it);
            return `${t('{n} karma', { n: Number(s.karma) || LIMITS.martialStyleKarma })} · ${(s.techniques || []).map((x) => itemName(x)).join(', ')}`;
          }}
          selected={new Set(chosen ? [chosen.catalogId] : [])}
          disabled={(it) =>
            chosen ? t('One style at creation: remove {style} first.', { style: style ? itemName(style) : '' }) : it.name === ADEPT_STYLE && !adept ? t('Adepts and mystic adepts only.') : null
          }
          onAdd={(it) => update((d) => (d.martialArt = { catalogId: it.id, techniques: [] }))}
          placeholder={t('Search a style…')}
        />
      </Panel>
      <StepIssues issues={issues} />
    </div>
  );
}
