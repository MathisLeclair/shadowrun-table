// Command palette (#210): how campaign entries open. GM: the Campaign page (quests, sessions, threads, handouts, news,
// documents, the Connections board); players: their Files tab (handouts, news, investigation board).
import { setUI } from '../../lib/ui-store.ts';
import { tk } from '../../lib/i18n.ts';
import { flashWhenReady } from '../../lib/flash.ts';
import { showCardOnBoard, type CampaignOpen } from '../relations/common.tsx';
import type { SearchEntry } from '../../lib/search.ts';
import type { SearchKind } from '../../lib/search-index.ts';
import type { GameView } from '../../../shared/types.ts';

const gm = (game: GameView) => game.me.role === 'gm';

const openCampaign = (kind: CampaignOpen['kind']) => (e: SearchEntry, game: GameView) => {
  const id = e.ref?.id || '';
  if (gm(game)) return setUI({ mainTab: 'campaign', campaignOpen: { kind, id, nonce: Date.now() } satisfies CampaignOpen });
  if (kind === 'handout' || kind === 'news') setUI({ mainTab: 'dossiers', dossierOpen: { kind, id, nonce: Date.now() } });
};

export const campaignSearchKinds: Record<string, SearchKind> = {
  quest: { group: tk('Campaign'), icon: '◈', open: openCampaign('quest') },
  session: { group: tk('Campaign'), icon: '◷', open: openCampaign('session') },
  thread: { group: tk('Campaign'), icon: '∿', open: openCampaign('thread') },
  handout: { group: tk('Campaign'), icon: '✉', open: openCampaign('handout') },
  news: { group: tk('Campaign'), icon: '▤', open: openCampaign('news') },
  doc: {
    group: tk('Campaign'),
    icon: '¶',
    open: (e) => setUI({ mainTab: 'campaign', campaignDoc: { name: e.ref?.name || '', nonce: Date.now() } }),
  },
  relnode: {
    group: tk('Campaign'),
    icon: '⬡',
    open: (e, game) => {
      if (gm(game)) return showCardOnBoard(e.ref?.id || '');
      setUI({ mainTab: 'dossiers' });
      flashWhenReady('.rel-dossier');
    },
  },
};
