// GM campaign page: dashboard, quests, sessions, threads, relationship board, docs, handouts, news, notes, player recap,
// quest packs (library, import, export).
import { useEffect, useState, type ReactNode } from 'react';
import { Tabs, Empty, Badge, type TabDef } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { useUI, setUI } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';
import { campaignOf, currentAct, usePersistent, parseDocRef, MdEditor } from './common.tsx';
import Dashboard from './Dashboard.tsx';
import QuestsView from './QuestsView.tsx';
import SessionsView from './SessionsView.tsx';
import ThreadsView from './ThreadsView.tsx';
import DocsView from './DocsView.tsx';
import HandoutsView from './HandoutsView.tsx';
import NewsView, { pendingNews } from './NewsView.tsx';
import QuestPacksView from './QuestPacksView.tsx';
import StorylinesView, { StorylineSwitch } from './StorylinesView.tsx';
import RelationsBoard from '../relations/RelationsBoard.tsx';
import type { CampaignOpen } from '../relations/common.tsx';
import type { CampaignNav, DocTarget, Focus, FocusKind } from './types.ts';

export default function CampaignPage({ game }: GameProps) {
  const [tab, setTab] = usePersistent<string>('sr.campaign.tab', 'dash');
  const [doc, setDoc] = usePersistent<DocTarget | null>('sr.campaign.doc', null); // { name, anchor, nonce }
  const [focus, setFocus] = useState<Focus | null>(null); // { kind: 'quest'|'session'|'handout'|'thread', id, nonce }
  const c = campaignOf(game);
  const relFocus = useUI().relFocus as { nonce: number } | null | undefined;
  useEffect(() => {
    if (relFocus) setTab('board');
  }, [relFocus?.nonce]);
  // A quest / thread opened from the board in its own window (relations/BoardPanes.tsx).
  const campaignOpen = useUI().campaignOpen as CampaignOpen | null | undefined;
  useEffect(() => {
    if (!campaignOpen) return;
    setUI({ campaignOpen: null });
    setFocus({ kind: campaignOpen.kind, id: campaignOpen.id, nonce: campaignOpen.nonce });
    setTab({ quest: 'quests', session: 'sessions', thread: 'threads', handout: 'handouts', news: 'news' }[campaignOpen.kind]);
  }, [campaignOpen?.nonce]);
  // A document asked for from elsewhere (command palette: setUI({ campaignDoc: { name, nonce } })).
  const campaignDoc = useUI().campaignDoc as { name: string; nonce: number } | null | undefined;
  useEffect(() => {
    if (!campaignDoc) return;
    setUI({ campaignDoc: null });
    const r = parseDocRef(campaignDoc.name);
    if (!r) return;
    setDoc({ ...r, nonce: campaignDoc.nonce });
    setTab('docs');
  }, [campaignDoc?.nonce]);

  if (!game.campaign) {
    return (
      <div className="page">
        <Empty>{t("The campaign module is not loaded on the server.")}</Empty>
      </div>
    );
  }

  const nav: CampaignNav = {
    go: setTab,
    openDoc(ref) {
      const r = parseDocRef(ref);
      if (!r) return;
      setDoc({ ...r, nonce: Date.now() });
      setTab('docs');
    },
    open(kind, id) {
      setFocus({ kind, id, nonce: Date.now() });
      setTab({ quest: 'quests', session: 'sessions', handout: 'handouts', thread: 'threads', news: 'news' }[kind] || 'dash');
    },
  };

  const pendingHandouts = c.handouts.filter((h) => h.revealedTo !== 'all' && !(h.revealedTo || []).length).length;
  const activeQuests = c.quests.filter((q) => q.status === 'active').length;
  const openThreads = c.threads.filter((th) => th.state === 'open').length;
  const tabs: TabDef[] = [
    { id: 'dash', label: t('Dashboard') },
    { id: 'quests', label: t('Quests'), badge: activeQuests || null },
    { id: 'sessions', label: t('Sessions') },
    { id: 'threads', label: t('Plot threads'), badge: openThreads || null },
    { id: 'board', label: t('Connections') },
    { id: 'docs', label: t('Documents') },
    { id: 'handouts', label: t('Player handouts'), badge: pendingHandouts || null },
    { id: 'news', label: t('News'), badge: pendingNews(c) || null },
    { id: 'notes', label: t('GM notes') },
    { id: 'recap', label: t('Player recap') },
    { id: 'packs', label: t('Quest packs') },
    { id: 'storylines', label: t('Storylines') },
  ];
  const current = tabs.some((x) => x.id === tab) ? tab : 'dash';
  const act = currentAct(c);
  const focusFor = (kind: FocusKind) => (focus && focus.kind === kind ? focus : null);

  let body: ReactNode;
  switch (current) {
    case 'quests':
      body = <QuestsView game={game} nav={nav} focus={focusFor('quest')} />;
      break;
    case 'sessions':
      body = <SessionsView game={game} nav={nav} focus={focusFor('session')} />;
      break;
    case 'threads':
      body = <ThreadsView game={game} focus={focusFor('thread')} />;
      break;
    case 'board':
      body = <RelationsBoard game={game} openCampaign={(kind, id) => nav.open(kind, id)} />;
      break;
    case 'docs':
      body = <DocsView target={doc} setTarget={setDoc} />;
      break;
    case 'handouts':
      body = <HandoutsView game={game} focus={focusFor('handout')} />;
      break;
    case 'news':
      body = <NewsView game={game} focus={focusFor('news')} />;
      break;
    case 'packs':
      body = <QuestPacksView game={game} nav={nav} />;
      break;
    case 'storylines':
      body = <StorylinesView game={game} />;
      break;
    case 'notes':
      body = (
        <div className="camp-text-page">
          <p className="muted small">{t('Your GM notepad — never visible to players. Markdown accepted; saved when you leave the field or press Ctrl+S.')}</p>
          <MdEditor
            value={c.notes}
            initialMode="split"
            rows={26}
            tall
            placeholder={t('Ideas, next steps, NPCs to improvise…')}
            onSave={(text) => send('campaign/updateNotes', { text })}
          />
        </div>
      );
      break;
    case 'recap':
      body = (
        <div className="camp-text-page">
          <div className="camp-warn small">
            <strong>{t('Visible to all players')}</strong> {t("in their “Dossiers” tab (“The story so far” section). No GM secrets here!")}
          </div>
          <MdEditor
            value={c.playerRecap}
            initialMode="split"
            rows={26}
            tall
            placeholder={t('What the runners know…')}
            onSave={(text) => send('campaign/updatePlayerRecap', { text })}
          />
        </div>
      );
      break;
    default:
      body = <Dashboard game={game} nav={nav} />;
  }

  return (
    <div className="page camp-page">
      <div className="page-title">
        <h2>{t('Campaign')}</h2>
        <StorylineSwitch game={game} />
        {act && (
          <div className="row gap-s camp-act-chip" title={t('Current act')}>
            <Badge color="magenta">{act.title}</Badge>
          </div>
        )}
      </div>
      <Tabs className="camp-tabs" tabs={tabs} value={current} onChange={setTab} />
      <div className="camp-body">{body}</div>
    </div>
  );
}
