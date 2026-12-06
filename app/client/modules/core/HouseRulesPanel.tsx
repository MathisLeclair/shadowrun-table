// GM settings: the table's house rules (docs/modules/house-rules.md). One switch per entry of the registry
// (shared/house-rules.ts), with what it changes and the book rule it overrides; houserules/set stores the choice.
import { Panel, Toggle, Badge } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { HOUSE_RULES, houseRule } from '/shared/house-rules.ts';
import { BookRef } from '../books/BookRef.tsx';
import './house-rules.css';

export default function HouseRulesPanel({ game }: GameProps) {
  return (
    <Panel title={t('House rules')}>
      <div className="col gap-s">
        <p className="muted small">{t('Rule variants for this table. Off = rules as written. Everyone at the table plays with the same choice.')}</p>
        {HOUSE_RULES.map((r) => {
          const on = houseRule(game.houseRules, r.id) !== r.default;
          return (
            <div className={'houserules-row' + (on ? ' on' : '')} key={r.id}>
              <Toggle value={!!houseRule(game.houseRules, r.id)} onChange={(v) => send('houserules/set', { id: r.id, value: v })} label={<strong>{t(r.label)}</strong>} />
              <div className="houserules-desc small">
                {t(r.description)}{' '}
                <span className="houserules-ref">
                  {t('Overrides:')} <BookRef source={r.source} page={r.page} />
                </span>{' '}
                {on ? <Badge color="amber">{t('house rule')}</Badge> : <Badge>{t('as written')}</Badge>}
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
