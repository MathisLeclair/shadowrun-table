// « Add a card » dialog: a free card (kind + name) or a card made from campaign data (characters, bestiary, maps,
// districts, quests, threads). Cards already on the board are greyed out.
import { useMemo, useState } from 'react';
import { Button, Modal, SearchBox, Select, cx } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { REL_NODE_KINDS } from '/shared/relations.ts';
import { refKey, refOptions, relationsOf } from './common.tsx';
import type { GameView, RelNodeKind, RelRef } from '../../../shared/types.ts';

interface Props {
  game: GameView;
  onClose: () => void;
  /** Board position for the next card. */
  place: () => { x: number; y: number };
  onAdded: (id: string) => void;
}

const MAX_SHOWN = 150;

export default function AddNodeModal({ game, onClose, place, onAdded }: Props) {
  const [kind, setKind] = useState<RelNodeKind>('person');
  const [label, setLabel] = useState('');
  const [q, setQ] = useState('');
  const rel = relationsOf(game)!;
  const placed = useMemo(() => new Set(Object.values(rel.nodes).flatMap((n) => (n.ref ? [refKey(n.ref)] : []))), [rel.nodes]);
  const all = useMemo(() => refOptions(game), [game.actors, game.bestiary, game.maps, game.city, game.campaign]);
  const needle = q.trim().toLowerCase();
  const shown = all.filter((o) => !needle || o.name.toLowerCase().includes(needle) || o.group.toLowerCase().includes(needle)).slice(0, MAX_SHOWN);
  const groups = new Map<string, typeof shown>();
  for (const o of shown) {
    if (!groups.has(o.group)) groups.set(o.group, []);
    groups.get(o.group)!.push(o);
  }

  const addFree = async () => {
    const name = label.trim();
    if (!name) return;
    const id = await send<string>('relations/addNode', { node: { kind, label: name, ...place() } }).catch(() => null);
    if (id) {
      setLabel('');
      onAdded(id);
    }
  };
  const addRef = async (ref: RelRef) => {
    const id = await send<string>('relations/addNode', { node: { ref, ...place() } }).catch(() => null);
    if (id) onAdded(id);
  };

  return (
    <Modal title={t('Add a card')} onClose={onClose} width={640} actions={<Button onClick={onClose}>{t('Close')}</Button>}>
      <div className="rel-add">
        <div className="rel-section-title">{t('New card')}</div>
        <div className="row gap-s rel-add-free">
          <Select<RelNodeKind> className="rel-add-kind" value={kind} onChange={setKind} options={REL_NODE_KINDS.map((k) => ({ value: k.id, label: `${k.icon} ${t(k.label)}` }))} />
          <input
            className="input grow"
            value={label}
            maxLength={80}
            placeholder={t('Name (AG Chemie, The Crimson Crush…)')}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addFree()}
          />
          <Button variant="primary" onClick={addFree} disabled={!label.trim()}>
            {t('Add')}
          </Button>
        </div>

        <div className="rel-section-title">{t('From the campaign')}</div>
        <SearchBox value={q} onChange={setQ} placeholder={t('Search characters, NPCs, maps, quests…')} />
        <div className="rel-add-list">
          {!shown.length && <div className="faint small">{t('Nothing matches.')}</div>}
          {[...groups.entries()].map(([group, items]) => (
            <div key={group} className="rel-add-group">
              <div className="rel-add-group-title">{group}</div>
              {items.map((o) => {
                const on = placed.has(refKey(o.ref));
                return (
                  <button
                    key={refKey(o.ref)}
                    type="button"
                    className={cx('rel-add-item', on && 'placed')}
                    disabled={on}
                    aria-label={on ? t('{name} (already on the board)', { name: o.name }) : o.name}
                    onClick={() => addRef(o.ref)}
                  >
                    {o.name}
                    {on && <span className="small faint"> ✓</span>}
                  </button>
                );
              })}
            </div>
          ))}
          {shown.length >= MAX_SHOWN && <div className="faint small">{t('Refine the search to see more.')}</div>}
        </div>
      </div>
    </Modal>
  );
}
