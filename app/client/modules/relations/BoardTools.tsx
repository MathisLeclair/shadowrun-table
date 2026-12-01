// Relationship board tools: search, filters (kinds, gone / dead, act, tag), focus mode, and the legend.
import { Button, Select, Toggle, cx } from '../../lib/ui.tsx';
import { t } from '../../lib/i18n.ts';
import { usePersistent } from '../campaign/common.tsx';
import { REL_LINK_KINDS, REL_NODE_KINDS } from '/shared/relations.ts';
import { relationsOf } from './common.tsx';
import type { GameView, RelNode, RelNodeKind } from '../../../shared/types.ts';
import { BoardIcon } from './icons.tsx';

export interface BoardFilter {
  q: string;
  /** Kinds hidden from the board. */
  hiddenKinds: RelNodeKind[];
  /** Hide dead and gone cards. */
  hideGone: boolean;
  /** Act id ('' = all). */
  act: string;
  /** Tag ('' = all). */
  tag: string;
  /** Focus on the selected card: 0 = off, 1 = its neighbours, 2 = two steps away. */
  focus: 0 | 1 | 2;
}
const DEFAULT_FILTER: BoardFilter = { q: '', hiddenKinds: [], hideGone: false, act: '', tag: '', focus: 0 };

/** Per-GM filter state, kept in the browser (search excluded). */
export function useBoardFilter(): [BoardFilter, (p: Partial<BoardFilter>) => void] {
  const [saved, setSaved] = usePersistent<Omit<BoardFilter, 'q'>>('sr.relations.filter', DEFAULT_FILTER);
  const [q, setQ] = usePersistent<string>('sr.relations.q', '');
  const f: BoardFilter = { ...DEFAULT_FILTER, ...saved, q };
  const set = (p: Partial<BoardFilter>) => {
    if (p.q !== undefined) setQ(p.q);
    const { q: _q, ...rest } = p;
    if (Object.keys(rest).length) setSaved({ ...DEFAULT_FILTER, ...saved, ...rest });
  };
  return [f, set];
}

/** Is a card shown with these filters (search and focus only fade cards, they never hide them)? */
export function cardVisible(n: RelNode, f: BoardFilter): boolean {
  if (f.hiddenKinds.includes(n.kind)) return false;
  if (f.hideGone && (n.status === 'dead' || n.status === 'gone')) return false;
  if (f.act && !n.actIds.includes(f.act)) return false;
  if (f.tag && !n.tags.some((x) => x.toLowerCase() === f.tag.toLowerCase())) return false;
  return true;
}

export const filtersActive = (f: BoardFilter): boolean => !!(f.hiddenKinds.length || f.hideGone || f.act || f.tag);

interface FilterBarProps {
  game: GameView;
  filter: BoardFilter;
  setFilter: (p: Partial<BoardFilter>) => void;
  matches: number;
  hasSelection: boolean;
  onFind: () => void;
}

export function FilterBar({ game, filter: f, setFilter, matches, hasSelection, onFind }: FilterBarProps) {
  const rel = relationsOf(game)!;
  const acts = (game.campaign as { acts?: Array<{ id: string; title: string }> }).acts || [];
  const tags = [...new Set(Object.values(rel.nodes).flatMap((n) => n.tags))].sort((a, b) => a.localeCompare(b));
  return (
    <div className="rel-filters">
      <div className="rel-search">
        <input
          className="input"
          type="search"
          value={f.q}
          placeholder={t('Find a card…')}
          onChange={(e) => setFilter({ q: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && onFind()}
        />
        {f.q.trim() && <span className="small muted">{t('{n} found', { n: matches })}</span>}
      </div>
      <div className="rel-kind-chips">
        {REL_NODE_KINDS.map((k) => {
          const off = f.hiddenKinds.includes(k.id);
          return (
            <button
              key={k.id}
              type="button"
              className={cx('rel-chip', `rk-${k.id}`, !off && 'on-kind')}
              aria-pressed={!off}
              title={off ? t('Show: {kind}', { kind: t(k.label) }) : t('Hide: {kind}', { kind: t(k.label) })}
              onClick={() => setFilter({ hiddenKinds: off ? f.hiddenKinds.filter((x) => x !== k.id) : [...f.hiddenKinds, k.id] })}
            >
              <BoardIcon name={k.id} /> {t(k.label)}
            </button>
          );
        })}
      </div>
      <Toggle value={f.hideGone} onChange={(hideGone) => setFilter({ hideGone })} label={t('Hide dead / gone')} />
      {acts.length > 0 && (
        <Select<string>
          value={f.act}
          onChange={(act) => setFilter({ act })}
          options={[{ value: '', label: t('All acts') }, ...acts.map((a) => ({ value: a.id, label: a.title }))]}
          className="rel-filter-select"
        />
      )}
      {tags.length > 0 && (
        <Select<string>
          value={f.tag}
          onChange={(tag) => setFilter({ tag })}
          options={[{ value: '', label: t('All tags') }, ...tags.map((x) => ({ value: x, label: x }))]}
          className="rel-filter-select"
        />
      )}
      <Select<string>
        value={String(f.focus)}
        onChange={(v) => setFilter({ focus: Number(v) as 0 | 1 | 2 })}
        options={[
          { value: '0', label: t('Focus: off') },
          { value: '1', label: t('Focus: neighbours') },
          { value: '2', label: t('Focus: 2 steps') },
        ]}
        className="rel-filter-select"
        title={hasSelection ? t('Fade the cards far from the selected one') : t('Select a card to focus on it')}
      />
      {filtersActive(f) && (
        <Button small variant="ghost" onClick={() => setFilter({ hiddenKinds: [], hideGone: false, act: '', tag: '' })}>
          {t('Clear filters')}
        </Button>
      )}
    </div>
  );
}

/** Colours of card kinds and link kinds; `auto`: the automatic links (GM board), else the team's links (players). */
export function Legend({ auto = true }: { auto?: boolean }) {
  return (
    <div className="rel-legend">
      <div className="rel-legend-col">
        {REL_NODE_KINDS.map((k) => (
          <div key={k.id} className={cx('rel-legend-row', `rk-${k.id}`)}>
            <span className="rel-legend-card" />
            <BoardIcon name={k.id} /> {t(k.label)}
          </div>
        ))}
      </div>
      <div className="rel-legend-col">
        {REL_LINK_KINDS.map((k) => (
          <div key={k.id} className="rel-legend-row">
            <svg width="26" height="8" aria-hidden="true">
              <line x1="1" y1="4" x2="25" y2="4" stroke={k.color} strokeWidth="2" strokeDasharray={k.dashed ? '4 3' : undefined} />
            </svg>
            {t(k.label)}
          </div>
        ))}
        {auto ? (
          <div className="rel-legend-row">
            <svg width="26" height="8" aria-hidden="true">
              <line x1="1" y1="4" x2="25" y2="4" stroke="var(--dim)" strokeWidth="1.5" strokeDasharray="2 4" />
            </svg>
            {t('Automatic link')}
          </div>
        ) : (
          <div className="rel-legend-row">
            <svg width="26" height="8" aria-hidden="true">
              <line x1="1" y1="4" x2="25" y2="4" stroke="var(--amber)" strokeWidth="2" strokeDasharray="4 4" />
            </svg>
            {t('Drawn by the team (dashed)')}
          </div>
        )}
      </div>
    </div>
  );
}
