// GM news feed: in-world news items (trid, BBS, corp release, tabloid) published after runs. Created hidden; revealed
// to all or to some players like handouts. Editor: headline, markdown body, style, outlet, district / quest / session,
// downtime day, in-world date, runners (Public Awareness, SR5 p. 368-369), reveal / hide, player preview.
import { useEffect, useState } from 'react';
import { Button, Badge, TextInput, NumberInput, Select, Modal, Empty, SearchBox, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { setUI } from '../../lib/ui-store.ts';
import { t, tn, compare } from '../../lib/i18n.ts';
import { NEWS_STYLE_DEFS, awarenessLevel, defaultOutlet, outletKnowsName, newsStyleDef } from '/shared/news.ts';
import { BookRef } from '../books/BookRef.tsx';
import { campaignOf, MdEditor, NewsCard, cx, fmtDate, usePersistent, revealNews, type CampaignData } from './common.tsx';
import type { Actor, GameView, NewsItem, NewsStyle, ViewUser } from '../../../shared/types.ts';
import type { Focus } from './types.ts';
import { worldDateLabel } from '../clock/Clock.tsx';

interface PlayerRow extends ViewUser {
  chars: string[];
  online: boolean;
}

function players(game: GameView): PlayerRow[] {
  return Object.values(game.users || {})
    .filter((u) => u && u.id !== 'gm')
    .map((u) => ({
      ...u,
      chars: (u.characterIds || []).map((id) => game.actors?.[id]?.name).filter((n): n is string => !!n),
      online: (game.online || []).includes(u.id),
    }))
    .sort((a, b) => compare(a.name, b.name));
}

const isHidden = (n: NewsItem) => n.revealedTo !== 'all' && !(n.revealedTo || []).length;

function visibility(n: NewsItem, list: PlayerRow[]) {
  if (n.revealedTo === 'all') return { label: t('All players'), color: 'green' };
  const ids = n.revealedTo || [];
  if (!ids.length) return { label: t('news::Hidden'), color: 'dim' };
  const names = ids.map((id) => list.find((u) => u.id === id)?.name || '?');
  return { label: names.length > 2 ? tn(names.length, '{n} player', '{n} players') : names.join(', '), color: 'cyan' };
}

/** Hidden news items linked to an active quest (badge of the « News » sub-tab). */
export function pendingNews(c: CampaignData): number {
  const active = new Set(c.quests.filter((q) => q.status === 'active').map((q) => q.id));
  return c.news.filter((n) => isHidden(n) && n.questId && active.has(n.questId)).length;
}

const pcsOf = (game: GameView): Actor[] =>
  Object.values(game.actors || {})
    .filter((a): a is Actor => !!a && a.type === 'pc' && !(a as Actor).retired)
    .sort((a, b) => compare(a.name, b.name));

/** Question for the assistant: the item's session, else the last played one. */
function assistantQuestion(c: CampaignData, item: NewsItem | null): string {
  const sessions = [...c.sessions].sort((a, b) => a.number - b.number);
  const s = (item?.sessionId && sessions.find((x) => x.id === item.sessionId)) || [...sessions].reverse().find((x) => x.played) || sessions[sessions.length - 1];
  return s ? t('Draft 3 news items about session {n}: {title}', { n: s.number, title: s.title || '' }) : t('Draft 3 news items about the last run');
}

function Runners({ game, item, patch }: { game: GameView; item: NewsItem; patch: (p: Partial<NewsItem>) => void }) {
  const pcs = pcsOf(game);
  const sel = item.actorIds || [];
  const toggle = (id: string, on: boolean) => patch({ actorIds: on ? [...sel, id] : sel.filter((x) => x !== id) });
  return (
    <div className="camp-sec">
      <div className="camp-sec-head">
        <h4>{t('Runners in the story')}</h4>
        <span className="small faint">
          {t('Public Awareness')} <BookRef source="SR5" page={368} />
        </span>
      </div>
      {pcs.length ? (
        <ul className="camp-news-runners">
          {pcs.map((a) => {
            const pa = a.publicAwareness || 0;
            const on = sel.includes(a.id);
            const warn = on && !outletKnowsName(item.style, pa);
            return (
              <li key={a.id}>
                <label className="camp-check">
                  <input type="checkbox" checked={on} onChange={(e) => toggle(a.id, e.target.checked)} />
                  <span>
                    <strong>{a.name}</strong>{' '}
                    <span className="small muted">
                      {t('news::PA {n}', { n: pa })} · {t(awarenessLevel(pa).label)}
                    </span>
                  </span>
                </label>
                {warn && (
                  <div className="camp-news-warn small">
                    {item.style === 'bbs' ? t('The boards only know runners from PA 4, and only by street name') : t("Mainstream feeds wouldn't know this name")}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="muted small">{t('No runner yet.')}</div>
      )}
    </div>
  );
}

function RevealPanel({ game, item }: { game: GameView; item: NewsItem }) {
  const list = players(game);
  const all = item.revealedTo === 'all';
  const ids = all ? list.map((u) => u.id) : (item.revealedTo as string[]) || [];
  const runners = (item.actorIds || []).map((id) => game.actors?.[id] as Actor | undefined).filter((a): a is Actor => !!a);
  const [bump, setBump] = useState<string[]>([]);
  const vis = visibility(item, list);
  // « +1 Public Awareness »: applied when the GM reveals the item (nothing is automatic).
  const applyBump = async () => {
    for (const id of bump) {
      const a = game.actors?.[id] as Actor | undefined;
      if (a) await send('actor/update', { actorId: id, patch: { publicAwareness: (a.publicAwareness || 0) + 1 } }).catch(() => {});
    }
    setBump([]);
  };
  const doReveal = async (to: 'all' | string[]) => {
    await revealNews(item.id, to);
    await applyBump();
  };
  return (
    <div className="camp-sec camp-reveal">
      <div className="camp-sec-head">
        <h4>{t('Visibility')}</h4>
        <Badge color={vis.color}>{vis.label}</Badge>
      </div>
      <div className="row wrap gap-s">
        <Button small variant="accent" disabled={all} onClick={() => doReveal('all')}>
          📡 {t('Reveal to all')}
        </Button>
        <Button
          small
          variant="ghost"
          disabled={!all && !ids.length}
          onClick={async () => {
            if (await confirmAction(t('Hide “{title}” from all players?', { title: item.headline }))) send('campaign/hideNews', { newsId: item.id });
          }}
        >
          {t('Hide from all')}
        </Button>
      </div>
      {list.length ? (
        <ul className="camp-players">
          {list.map((u) => (
            <li key={u.id}>
              <label className="camp-check">
                <input type="checkbox" checked={ids.includes(u.id)} onChange={(e) => (e.target.checked ? doReveal([u.id]) : send('campaign/hideNews', { newsId: item.id, userId: u.id }))} />
                <span className={cx('camp-dot', u.online && 'on')} title={u.online ? t('Online') : t('Offline')}></span>
                <span>
                  <strong>{u.name}</strong>
                  {u.chars.length ? <span className="muted small"> · {u.chars.join(', ')}</span> : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted small camp-mt">{t("No player has joined yet. “Reveal to all” will also include those who join later.")}</div>
      )}
      {runners.length > 0 && (
        <div className="camp-mt">
          <div className="small muted">{t('On reveal, raise Public Awareness (fighting an HTR team, an explosion in a crowded area, many eyewitnesses…):')}</div>
          {runners.map((a) => (
            <label key={a.id} className="camp-check small">
              <input type="checkbox" checked={bump.includes(a.id)} onChange={(e) => setBump(e.target.checked ? [...bump, a.id] : bump.filter((x) => x !== a.id))} />
              <span>
                {t('+1 Public Awareness')} — <strong>{a.name}</strong> <span className="faint">({a.publicAwareness || 0} → {(a.publicAwareness || 0) + 1})</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {item.revealedAt && <div className="faint small camp-mt">{t('Last revealed: {date}', { date: fmtDate(item.revealedAt) })}</div>}
    </div>
  );
}

function Editor({ game, item, onPreview }: { game: GameView; item: NewsItem; onPreview: () => void }) {
  const c = campaignOf(game);
  const patch = (p: Partial<NewsItem>) => send('campaign/updateNews', { newsId: item.id, patch: p }).catch(() => {});
  const districts = game.city?.districts || [];
  return (
    <div className="camp-ho-editor">
      <div className="row gap-s camp-ho-titlebar">
        <label className="field grow">
          <span className="field-label">{t('Headline')}</span>
          <TextInput value={item.headline} maxLength={160} onChange={(headline) => headline.trim() && patch({ headline })} />
        </label>
        <Button small onClick={onPreview}>
          ◉ {t('Player preview')}
        </Button>
      </div>
      <div className="camp-news-grid">
        <label className="field">
          <span className="field-label">{t('Style')}</span>
          <Select<NewsStyle> value={item.style} onChange={(style) => patch({ style })} options={NEWS_STYLE_DEFS.map((s) => ({ value: s.id, label: t(s.label) }))} />
        </label>
        <label className="field">
          <span className="field-label">{item.style === 'bbs' ? t('Poster handle') : t('Outlet')}</span>
          <TextInput value={item.outlet} maxLength={60} placeholder={defaultOutlet(item.style)} onChange={(outlet) => patch({ outlet })} />
        </label>
        <label className="field">
          <span className="field-label">{t('In-world date')}</span>
          <TextInput value={item.dateLabel} maxLength={40} placeholder={t('14 March 2080')} onChange={(dateLabel) => patch({ dateLabel })} />
        </label>
        <label className="field">
          <span className="field-label">{t('Downtime day')}</span>
          <NumberInput small value={item.day} min={0} max={100000} onChange={(day) => patch({ day })} />
        </label>
        <label className="field">
          <span className="field-label">{t('District')}</span>
          <Select value={item.district} onChange={(district) => patch({ district })} options={[{ value: '', label: t('— None —') }, ...districts.map((d) => ({ value: d.id, label: d.name }))]} />
        </label>
        <label className="field">
          <span className="field-label">{t('Quest')}</span>
          <Select value={item.questId} onChange={(questId) => patch({ questId })} options={[{ value: '', label: t('— None —') }, ...c.quests.map((q) => ({ value: q.id, label: q.title }))]} />
        </label>
        <label className="field">
          <span className="field-label">{t('Session')}</span>
          <Select
            value={item.sessionId}
            onChange={(sessionId) => patch({ sessionId })}
            options={[{ value: '', label: t('— None —') }, ...c.sessions.map((s) => ({ value: s.id, label: t('Session {n}', { n: s.number }) + (s.title ? ` — ${s.title}` : '') }))]}
          />
        </label>
      </div>
      {!districts.length && <div className="faint small">{t('No city map: players read the feed in their Dossiers only.')}</div>}
      <RevealPanel game={game} item={item} />
      <MdEditor
        label={t('Story (seen by players)')}
        value={item.body}
        rows={10}
        initialMode={item.body ? 'preview' : 'edit'}
        placeholder={t('Write in the voice of the outlet. Empty = headline only.')}
        onSave={(body) => patch({ body })}
      />
      <Runners game={game} item={item} patch={patch} />
      <MdEditor
        label={t('GM note (never shown)')}
        value={item.gmNotes}
        rows={3}
        initialMode={item.gmNotes ? 'preview' : 'edit'}
        placeholder={t('What really happened, when to reveal it…')}
        onSave={(gmNotes) => patch({ gmNotes })}
      />
      <div className="row spread camp-mt">
        <span className="faint small">{t('Created {date}', { date: fmtDate(item.ts) })}</span>
        <Button
          small
          variant="danger"
          onClick={async () => {
            if (await confirmAction(t('Permanently delete “{title}”? Players will no longer see it.', { title: item.headline }))) send('campaign/deleteNews', { newsId: item.id });
          }}
        >
          {t('Delete')}
        </Button>
      </div>
    </div>
  );
}

export default function NewsView({ game, focus }: { game: GameView; focus: Focus | null }) {
  const c = campaignOf(game);
  const list = players(game);
  const [sel, setSel] = usePersistent<string | null>('sr.campaign.news', null);
  const [preview, setPreview] = useState(false);
  const [q, setQ] = useState('');

  useEffect(() => {
    if (focus) setSel(focus.id);
  }, [focus?.nonce]);

  const selected = c.news.find((n) => n.id === sel) || null;
  const needle = q.trim().toLowerCase();
  const shown = [...c.news].reverse().filter((n) => !needle || `${n.headline} ${n.body} ${n.outlet}`.toLowerCase().includes(needle));
  const add = async () => {
    // The in-world date of the campaign clock, when the GM set one (#203).
    const dateLabel = worldDateLabel(game);
    const id = await send<string>('campaign/addNews', { headline: t('New headline'), ...(dateLabel ? { dateLabel } : {}) }).catch(() => null);
    if (id) setSel(id);
  };
  const draft = () => setUI({ assistantPrompt: assistantQuestion(c, selected), dockTab: 'assistant', dockOpen: true });
  const dName = (id: string) => (id ? game.city?.districts?.find((d) => d.id === id)?.name || id : '');
  const names = (ids: string[]) => ids.map((id) => game.actors?.[id]?.name).filter((n): n is string => !!n);

  return (
    <div className={cx('camp-handouts', selected && 'has-sel')}>
      <aside className="camp-ho-list">
        <div className="row gap-s">
          <SearchBox value={q} onChange={setQ} placeholder={t('Filter…')} />
          <Button small variant="primary" onClick={add}>
            + {t('New')}
          </Button>
        </div>
        <Button small variant="ghost" className="camp-mt" onClick={draft}>
          ✦ {t('Draft with the assistant')}
        </Button>
        {shown.length ? (
          <ul>
            {shown.map((n) => {
              const v = visibility(n, list);
              return (
                <li key={n.id}>
                  <button className={cx('camp-ho-item', n.id === sel && 'active', isHidden(n) && 'camp-news-hidden')} onClick={() => setSel(n.id)}>
                    <span className="camp-ho-item-title">{n.headline}</span>
                    <span className="row gap-s">
                      <Badge color="amber">{t(newsStyleDef(n.style).label)}</Badge>
                      <Badge color={v.color}>{v.label}</Badge>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>{c.news.length ? t('No results.') : t('No news yet. After a run, write what the feeds say — or ask the assistant for drafts.')}</Empty>
        )}
      </aside>
      <section className="camp-ho-main">
        {selected ? (
          <>
            <button className="btn btn-sm btn-ghost camp-ho-back" onClick={() => setSel(null)}>
              ‹ {t('Back to the list')}
            </button>
            <Editor key={selected.id} game={game} item={selected} onPreview={() => setPreview(true)} />
          </>
        ) : (
          <Empty>{t('Pick a news item on the left, or create a new one.')}</Empty>
        )}
      </section>
      {preview && selected && (
        <Modal title={t('Preview — player view')} width={760} onClose={() => setPreview(false)}>
          <div className="dos-page dos-preview">
            <NewsCard item={{ ...selected, revealedAt: selected.revealedAt || Date.now() }} unread={true} district={dName(selected.district)} actors={names(selected.actorIds)} />
          </div>
        </Modal>
      )}
    </div>
  );
}
