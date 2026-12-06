// GM storylines (docs/modules/storylines.md): the campaigns of this table, one played at a time. Create, rename, mark
// finished, reorder, switch, delete. Characters, the bestiary, maps and the shop are the table's: they carry over.
import { useState } from 'react';
import { Button, IconButton, TextInput, Badge, Select, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t, tn } from '../../lib/i18n.ts';
import { cx } from './common.tsx';
import type { GameView, GmStorylinesView, StorylineStatus } from '../../../shared/types.ts';

type Entry = GmStorylinesView['list'][number];

/** The GM's storylines view, or null (server without storylines). */
export function storylinesOf(game: GameView): GmStorylinesView | null {
  const v = game.storylines as GmStorylinesView | undefined;
  return v && Array.isArray(v.list) ? v : null;
}

const switchTo = (id: string) => send('campaign/switchStoryline', { storylineId: id }).catch((err: Error) => toast(err.message, 'error'));

/** Compact switcher for the page title. */
export function StorylineSwitch({ game }: { game: GameView }) {
  const sl = storylinesOf(game);
  if (!sl || sl.list.length < 2) return null;
  return (
    <Select
      className="camp-sl-switch"
      title={t('Storyline being played')}
      value={sl.activeId}
      onChange={(id) => switchTo(id)}
      options={sl.list.map((m) => ({ value: m.id, label: m.status === 'finished' ? t('{title} (finished)', { title: m.title }) : m.title }))}
    />
  );
}

function StorylineCard({ entry, active, first, last }: { entry: Entry; active: boolean; first: boolean; last: boolean }) {
  const patch = (p: Partial<Entry>) => send('campaign/updateStoryline', { storylineId: entry.id, patch: p }).catch((err: Error) => toast(err.message, 'error'));
  const c = entry.counts;
  return (
    <div className={cx('camp-sl-card', active && 'active', entry.status === 'finished' && 'finished')}>
      <div className="row gap-s camp-sl-head">
        <TextInput className="camp-sl-title" value={entry.title} onChange={(v: string) => patch({ title: v })} aria-label={t('Title')} />
        {active ? <Badge color="cyan">{t('Being played')}</Badge> : null}
        <Select<StorylineStatus>
          value={entry.status}
          onChange={(v) => patch({ status: v })}
          options={[
            { value: 'ongoing', label: t('storyline::Ongoing') },
            { value: 'finished', label: t('storyline::Finished') },
          ]}
        />
        <IconButton icon="▲" title={t('Move up')} disabled={first} onClick={() => send('campaign/moveStoryline', { storylineId: entry.id, dir: -1 })} />
        <IconButton icon="▼" title={t('Move down')} disabled={last} onClick={() => send('campaign/moveStoryline', { storylineId: entry.id, dir: 1 })} />
      </div>
      <div className="small muted camp-sl-counts">
        {[tn(c.acts, '{n} act', '{n} acts'), tn(c.quests, '{n} quest', '{n} quests'), tn(c.sessions, '{n} session', '{n} sessions'), tn(c.handouts, '{n} handout', '{n} handouts')].join(' · ')}
      </div>
      <TextInput multiline rows={2} value={entry.summary} placeholder={t('What this storyline is about (for you)')} onChange={(v: string) => patch({ summary: v })} />
      {!active && (
        <div className="row gap-s camp-mt">
          <Button small variant="primary" onClick={() => switchTo(entry.id)}>
            {t('Play this storyline')}
          </Button>
          <span className="camp-sl-grow" />
          <Button
            small
            variant="danger"
            onClick={async () => {
              if (await confirmAction(t('Permanently delete the storyline “{title}”, with its acts, quests, sessions, handouts, news and board? This cannot be undone.', { title: entry.title })))
                send('campaign/deleteStoryline', { storylineId: entry.id }).catch((err: Error) => toast(err.message, 'error'));
            }}
          >
            {t('Delete')}
          </Button>
        </div>
      )}
    </div>
  );
}

export default function StorylinesView({ game }: { game: GameView }) {
  const sl = storylinesOf(game);
  const [title, setTitle] = useState('');
  if (!sl) return null;
  const create = (activate: boolean) => {
    if (!title.trim()) return;
    send('campaign/addStoryline', { title, activate })
      .then(() => {
        setTitle('');
        toast(activate ? t('Now playing “{title}”', { title: title.trim() }) : t('Storyline “{title}” created', { title: title.trim() }), 'success');
      })
      .catch((err: Error) => toast(err.message, 'error'));
  };
  return (
    <div className="camp-sl">
      <p className="muted small">
        {t('A storyline is one campaign of this table: its acts, quests, sessions, plot threads, handouts, news, board, GM notes and player recap. One is played at a time; the others wait as they are. Characters, the bestiary, maps, the shop and Seattle belong to the table and carry over. Players keep what they received in a finished storyline, in their files.')}
      </p>
      <div className="row gap-s camp-sl-new">
        <TextInput live value={title} placeholder={t('New storyline, e.g. Splintered State')} onChange={setTitle} onKeyDown={(e: { key: string }) => e.key === 'Enter' && create(false)} />
        <Button disabled={!title.trim()} onClick={() => create(false)}>
          {t('Create')}
        </Button>
        <Button variant="primary" disabled={!title.trim()} onClick={() => create(true)}>
          {t('Create and play')}
        </Button>
      </div>
      <div className="camp-sl-list">
        {sl.list.map((m, i) => (
          <StorylineCard key={m.id} entry={m} active={m.id === sl.activeId} first={i === 0} last={i === sl.list.length - 1} />
        ))}
      </div>
    </div>
  );
}
