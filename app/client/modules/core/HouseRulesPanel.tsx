// GM settings: the table's house rules (docs/modules/house-rules.md). One switch per entry of the registry
// (shared/house-rules.ts), with what it changes and the book rule it overrides; houserules/set stores the choice.
import { Panel, Toggle, Badge } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { HOUSE_RULES, houseRule } from '/shared/house-rules.ts';
import { BookRef } from '../books/BookRef.tsx';
import type { HouseRuleDef } from '../../../shared/types.ts';
import './house-rules.css';

export default function HouseRulesPanel({ game }: GameProps) {
  return (
    <>
      <RuleList game={game} title={t('Optional rules')} intro={t('Rules a book offers as optional. Everyone at the table plays with the same choice.')} rules={HOUSE_RULES.filter((r) => r.kind === 'optional')} />
      <RuleList game={game} title={t('House rules')} intro={t('Rule variants for this table. Off = rules as written. Everyone at the table plays with the same choice.')} rules={HOUSE_RULES.filter((r) => r.kind !== 'optional')} />
    </>
  );
}

function RuleList({ game, title, intro, rules }: GameProps & { title: string; intro: string; rules: HouseRuleDef[] }) {
  return (
    <Panel title={title}>
      <div className="col gap-s">
        <p className="muted small">{intro}</p>
        {rules.map((r) => {
          const optional = r.kind === 'optional';
          const on = houseRule(game.houseRules, r.id) !== r.default;
          return (
            <div className={'houserules-row' + (on ? ' on' : '')} key={r.id}>
              <Toggle value={!!houseRule(game.houseRules, r.id)} onChange={(v) => send('houserules/set', { id: r.id, value: v })} label={<strong>{t(r.label)}</strong>} />
              <div className="houserules-desc small">
                {t(r.description)}{' '}
                <span className="houserules-ref">
                  {optional ? t('Rules:') : t('Overrides:')} <BookRef source={r.source} page={r.page} />
                </span>{' '}
                {optional ? on && <Badge color="amber">{t('in use')}</Badge> : on ? <Badge color="amber">{t('house rule')}</Badge> : <Badge>{t('as written')}</Badge>}
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
