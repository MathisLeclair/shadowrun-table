// Player dossiers: the party, the investigation board, received handouts (unread tracking), the in-world newsfeed, and
// « L'histoire jusqu'ici ».
import { useEffect, useState, type CSSProperties } from 'react';
import { Button, Markdown, Empty, Badge } from '../../lib/ui.tsx';
import { useServerEvent, type GameProps } from '../../lib/net.ts';
import { toast, openSheet, setUI, useUI } from '../../lib/ui-store.ts';
import { flashWhenReady, attrSel } from '../../lib/flash.ts';
import { t, tn, metatypeLabel } from '../../lib/i18n.ts';
import { HandoutCard, NewsCard, cx, usePersistent, handoutReadKey, newsReadKey } from './common.tsx';
import type { Actor, GameView, PlayerHandout, PlayerNewsItem, PlayerPastStoryline, PlayerStorylinesView } from '../../../shared/types.ts';
import { InvestigationBoard, PinFileButton } from '../relations/PlayerBoard.tsx';

function useReadSet(key: string) {
  const [ids, setIdsRaw] = usePersistent<string[]>(key, []);
  const list = Array.isArray(ids) ? ids : [];
  // Nudge the shell so the « Dossiers » tab badge (read from localStorage) updates at once.
  const setIds = (v: string[]) => {
    setIdsRaw(v);
    setUI({ handoutsReadAt: Date.now() });
  };
  return {
    has: (id: string) => list.includes(id),
    mark: (id: string) => {
      if (!list.includes(id)) setIds([...list, id].slice(-500));
    },
    markAll: (all: string[]) => setIds([...new Set([...list, ...all])].slice(-500)),
  };
}

/** A file asked for from elsewhere (command palette: setUI({ dossierOpen: { kind, id, nonce } })): `onOpen(id)` once. */
function useDossierOpen(kind: 'handout' | 'news', onOpen: (id: string) => void) {
  const want = useUI().dossierOpen as { kind: string; id: string; nonce: number } | null | undefined;
  useEffect(() => {
    if (!want || want.kind !== kind) return;
    setUI({ dossierOpen: null });
    onOpen(want.id);
    flashWhenReady(attrSel(`data-${kind}-id`, want.id));
  }, [want?.nonce]);
}

function initials(name: string | null | undefined): string {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

function Party({ game }: GameProps) {
  // PCs are full sheets in a player's view (only NPCs come as stubs).
  const pcs = Object.values(game.actors || {}).filter((a): a is Actor => !!a && a.type === 'pc' && !(a as Actor).retired);
  if (!pcs.length) return null;
  const users = Object.values(game.users || {});
  const mine = game.me.characterIds || [];
  return (
    <section className="dos-section">
      <h3 className="dos-h">{t("The team")}</h3>
      <div className="dos-party">
        {pcs.map((a) => {
          const owner = users.find((u) => (u.characterIds || []).includes(a.id));
          const online = owner && (game.online || []).includes(owner.id);
          const isMine = mine.includes(a.id);
          const sub = [a.metatype && metatypeLabel(a.metatype), a.concept].filter(Boolean).join(' · ');
          return (
            <button
              key={a.id}
              className={cx('dos-pc', isMine && 'mine')}
              disabled={!isMine}
              title={isMine ? t('Open my sheet') : a.name}
              onClick={() => isMine && openSheet(a.id)}
              style={{ '--pc-color': a.color || 'var(--cyan)' } as CSSProperties}
            >
              <span className="dos-portrait">{a.portrait ? <img src={a.portrait} alt="" loading="lazy" /> : <span>{initials(a.name)}</span>}</span>
              <span className="dos-pc-text">
                <strong>{a.name}</strong>
                {sub && <span className="small muted">{sub}</span>}
                <span className="small faint">
                  {owner ? (
                    <>
                      <span className={cx('camp-dot', online && 'on')}></span> {isMine ? t('{name} (you)', { name: owner.name }) : owner.name}
                    </>
                  ) : (
                    a.player || t('Unassigned')
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Newsfeed: revealed news items, newest first; unread ones highlighted (separate read set). */
function Newsfeed({ game }: { game: GameView }) {
  const news = [...((game.campaign?.news || []) as PlayerNewsItem[])].sort((a, b) => (b.revealedAt || b.ts || 0) - (a.revealedAt || a.ts || 0));
  const read = useReadSet(newsReadKey(game.me.id));
  const [openId, setOpenId] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string[]>(() => news.filter((n) => !read.has(n.id)).map((n) => n.id));
  useDossierOpen('news', (id) => {
    read.mark(id);
    setOpenId(id);
  });
  const isNew = (n: PlayerNewsItem) => !read.has(n.id) || fresh.includes(n.id);
  const dName = (id: string) => (id ? game.city?.districts?.find((d) => d.id === id)?.name || '' : '');
  const names = (ids: string[]) => (ids || []).map((id) => game.actors?.[id]?.name).filter((n): n is string => !!n);
  useServerEvent('campaign/news', (d: { headline?: string } | null) => d?.headline && toast(t('In the news: {headline}', { headline: d.headline }), 'info', 5000), []);
  return (
    <section className="dos-section dos-news-feed">
      <div className="row spread">
        <h3 className="dos-h">
          {t('Newsfeed')} <span className="faint small">{news.length || ''}</span>
        </h3>
        {news.some(isNew) && (
          <Button
            small
            variant="ghost"
            onClick={() => {
              read.markAll(news.map((n) => n.id));
              setFresh([]);
            }}
          >
            {t('Mark all as read')}
          </Button>
        )}
      </div>
      {news.length ? (
        <div className="dos-news-list">
          {news.map((n) => (
            <NewsCard
              key={n.id}
              item={n}
              unread={isNew(n)}
              open={openId === n.id}
              district={dName(n.district)}
              actors={names(n.actorIds)}
              actions={<PinFileButton game={game} file={{ type: 'news', id: n.id }} />}
              onToggle={() => {
                read.mark(n.id);
                setOpenId(openId === n.id ? null : n.id);
              }}
            />
          ))}
        </div>
      ) : (
        <div className="dos-empty">{t('Nothing on the feeds about you… yet.')}</div>
      )}
    </section>
  );
}

/** What a storyline the table no longer plays left this player: its handouts, news and recap, folded by default. */
function PastStoryline({ game, story }: { game: GameView; story: PlayerPastStoryline }) {
  const [open, setOpen] = usePersistent<boolean>(`sr.dos.past.${story.id}`, false);
  const [openId, setOpenId] = useState<string | null>(null);
  const dName = (id: string) => (id ? game.city?.districts?.find((d) => d.id === id)?.name || '' : '');
  const names = (ids: string[]) => (ids || []).map((id) => game.actors?.[id]?.name).filter((n): n is string => !!n);
  const handouts = [...story.handouts].sort((a, b) => (b.revealedAt || b.ts || 0) - (a.revealedAt || a.ts || 0));
  const news = [...story.news].sort((a, b) => (b.revealedAt || b.ts || 0) - (a.revealedAt || a.ts || 0));
  return (
    <section className="dos-section dos-past">
      <div className="dos-past-head">
        <Button small variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? '▾' : '▸'} {story.title}
        </Button>
        {story.status === 'finished' && <Badge>{t('storyline::Finished')}</Badge>}
        <span className="faint small">{[handouts.length ? tn(handouts.length, '{n} handout', '{n} handouts') : '', news.length ? tn(news.length, '{n} news item', '{n} news items') : ''].filter(Boolean).join(' · ')}</span>
      </div>
      {open && (
        <div className="dos-layout">
          <div className="dos-list">
            {handouts.map((h) => (
              <HandoutCard key={h.id} handout={h} unread={false} open={openId === h.id} stamp={h.toAll ? t('Team') : t('Personal')} onToggle={() => setOpenId(openId === h.id ? null : h.id)} />
            ))}
            {news.map((n) => (
              <NewsCard key={n.id} item={n} unread={false} open={openId === n.id} district={dName(n.district)} actors={names(n.actorIds)} onToggle={() => setOpenId(openId === n.id ? null : n.id)} />
            ))}
          </div>
          {story.playerRecap.trim() && (
            <div className="dos-side">
              <section className="dos-section dos-story">
                <h3 className="dos-h">{t('The story so far')}</h3>
                <div className="dos-journal">
                  <Markdown text={story.playerRecap} />
                </div>
              </section>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default function DossiersPage({ game }: GameProps) {
  const handouts = [...((game.campaign?.handouts || []) as PlayerHandout[])].sort((a, b) => (b.revealedAt || b.ts || 0) - (a.revealedAt || a.ts || 0));
  const recap = game.campaign?.playerRecap || '';
  const past = ((game.storylines as PlayerStorylinesView | undefined)?.past || []).filter((s) => s && Array.isArray(s.handouts));
  const read = useReadSet(handoutReadKey(game.me.id));
  const [openId, setOpenId] = useState<string | null>(null);
  const unread = handouts.filter((h) => !read.has(h.id));
  // Documents unread when the page opened keep their highlight until the player leaves the page.
  const [fresh, setFresh] = useState<string[]>(() => unread.map((h) => h.id));
  const isNew = (h: PlayerHandout) => !read.has(h.id) || fresh.includes(h.id);

  useServerEvent('campaign/handout', (d: { title?: string } | null) => d?.title && toast(t('New handout: {title}', { title: d.title }), 'info', 5000), []);

  // Open the newest unread document automatically the first time the page is shown.
  useEffect(() => {
    if (openId === null && unread.length) {
      setOpenId(unread[0].id);
      read.mark(unread[0].id);
    }
  }, []);

  useDossierOpen('handout', (id) => {
    read.mark(id);
    setOpenId(id);
  });

  const toggle = (h: PlayerHandout) => {
    read.mark(h.id);
    setOpenId(openId === h.id ? '' : h.id);
  };

  return (
    <div className="page dos-page">
      <div className="page-title">
        <h2>{t('handouts::Files')}</h2>
        {unread.length > 0 && <Badge color="magenta">{tn(unread.length, '{n} unread', 'pl::{n} unread')}</Badge>}
      </div>
      <Party game={game} />
      <InvestigationBoard game={game} />
      <div className="dos-layout">
        <section className="dos-section dos-docs">
          <div className="row spread">
            <h3 className="dos-h">
              {t('Handouts received')} <span className="faint small">{handouts.length || ''}</span>
            </h3>
            {handouts.some(isNew) && (
              <Button
                small
                variant="ghost"
                onClick={() => {
                  read.markAll(handouts.map((h) => h.id));
                  setFresh([]);
                }}
              >
                {t('Mark all as read')}
              </Button>
            )}
          </div>
          {handouts.length ? (
            <div className="dos-list">
              {handouts.map((h) => (
                <HandoutCard key={h.id} handout={h} unread={isNew(h)} open={openId === h.id} stamp={h.toAll ? t('Team') : t('Personal')} onToggle={() => toggle(h)} actions={<PinFileButton game={game} file={{ type: 'handout', id: h.id }} />} />
              ))}
            </div>
          ) : (
            <div className="dos-empty">
              {t("No handouts yet.")}
              <br />
              <span className="faint small">{t('What the GM sends you (evidence, messages, contact files…) will appear here.')}</span>
            </div>
          )}
        </section>
        <div className="dos-side">
          <Newsfeed game={game} />
          <section className="dos-section dos-story">
            <h3 className="dos-h">{t("The story so far")}</h3>
            {recap.trim() ? (
              <div className="dos-journal">
                <Markdown text={recap} />
              </div>
            ) : (
              <Empty>{t("The GM hasn't written a recap yet.")}</Empty>
            )}
          </section>
        </div>
      </div>
      {past.length > 0 && (
        <>
          <h3 className="dos-h dos-past">{t('Earlier storylines')}</h3>
          {past.map((s) => (
            <PastStoryline key={s.id} game={game} story={s} />
          ))}
        </>
      )}
    </div>
  );
}
