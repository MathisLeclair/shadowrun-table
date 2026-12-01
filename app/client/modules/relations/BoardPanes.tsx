// The boards alone in their own window (registry `paneTabs`, ?pane=board / ?pane=connections): the player's
// investigation board and the GM's relationship board fill the window. Opened with the « ⧉ Own window » button of each
// board (common.tsx BoardWindowButton); the page they come from shows BoardOutPlaceholder meanwhile.
import { setUI } from '../../lib/ui-store.ts';
import RelationsBoard from './RelationsBoard.tsx';
import { InvestigationBoard } from './PlayerBoard.tsx';
import type { CampaignOpen, CampaignRefKind } from './common.tsx';
import type { GameView } from '../../../shared/types.ts';

export function PlayerBoardPane({ game }: { game: GameView }) {
  return <div className="page rel-pane">
    <InvestigationBoard game={game} pane />
  </div>;
}

/** Quests, threads, handouts and news open in the table window's Campaign page (the main-tab request goes there whole). */
const openCampaign = (kind: CampaignRefKind, id: string) => setUI({ mainTab: 'campaign', campaignOpen: { kind, id, nonce: Date.now() } satisfies CampaignOpen });

export function GmBoardPane({ game }: { game: GameView }) {
  return <div className="page rel-pane">
    <RelationsBoard game={game} pane openCampaign={openCampaign} />
  </div>;
}
