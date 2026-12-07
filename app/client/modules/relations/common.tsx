// Relationship board helpers shared by the board, its panels, the add dialog and the « Show on board » buttons of
// other modules (sheet, quests, threads, maps).
import { Button, Empty } from '../../lib/ui.tsx';
import { POPOUT_TAB, popOut, putBack, focusPopout, bringBack, getPoppedOut, sendUI } from '../../lib/layout-store.ts';
import { goTab, openSheet, setUI } from '../../lib/ui-store.ts';
import { t, tk, compare } from '../../lib/i18n.ts';
import { isPlayerRelations, refInfo, nodeName, type RefSource } from '/shared/relations.ts';
import type { GameView, PlayerRelationsView, RelNode, RelRef, RelRefType, RelationsState } from '../../../shared/types.ts';

/** The GM's board (undefined for players). */
export function relationsOf(game: GameView): RelationsState | undefined {
  const r = game.relations;
  return r && !isPlayerRelations(r) ? r : undefined;
}

/** A player's investigation board (undefined for the GM). */
export function playerBoardOf(game: GameView): PlayerRelationsView | undefined {
  const r = game.relations;
  return r && isPlayerRelations(r) ? r : undefined;
}

export const refSource = (game: GameView): RefSource => game as unknown as RefSource;

/** Name shown on a card. */
export const cardName = (game: GameView, node: RelNode): string => nodeName(refSource(game), node) || t('(unnamed)');

/** Portrait of a card: its own image, else its ref's portrait. */
export const cardImage = (game: GameView, node: RelNode): string => node.image || refInfo(refSource(game), node.ref).image;

/** The ref's target was deleted. */
export const cardMissing = (game: GameView, node: RelNode): boolean => !!node.ref && !refInfo(refSource(game), node.ref).exists;

export const REF_TYPE_LABELS: Record<RelRefType, string> = {
  actor: tk('Character'),
  template: tk('Bestiary NPC'),
  map: tk('Map'),
  district: tk('District'),
  place: tk('City place'),
  quest: tk('Quest'),
  thread: tk('Plot thread'),
  handout: tk('Handout'),
  news: tk('News item'),
};

/** What opens through the Campaign page (its `nav.open`). */
export type CampaignRefKind = 'quest' | 'thread' | 'handout' | 'news';

/** Label of the button that opens what a ref points to. */
export function openLabel(ref: RelRef): string {
  switch (ref.type) {
    case 'actor':
      return t('Open sheet');
    case 'template':
      return t('Open bestiary');
    case 'map':
      return t('Open map');
    case 'district':
    case 'place':
      return t('Open Seattle');
    case 'quest':
      return t('Open quest');
    case 'handout':
      return t('Open handout');
    case 'news':
      return t('Open news item');
    default:
      return t('Open thread');
  }
}

/** Opens what a ref points to. Quests and threads go through the Campaign page (`openCampaign`). */
export function openRef(ref: RelRef, openCampaign: (kind: CampaignRefKind, id: string) => void): void {
  switch (ref.type) {
    case 'actor':
      openSheet(ref.id);
      break;
    case 'template':
      goTab('bestiary');
      break;
    case 'map':
      setUI({ viewMapId: ref.id, mainTab: 'map' }); // one patch: a pop-out window hands it whole to the table window
      break;
    case 'district':
      goTab('city');
      break;
    case 'place':
      setUI({ cityPlaceFocus: ref.id, mainTab: 'city' });
      break;
    case 'quest':
    case 'thread':
    case 'handout':
    case 'news':
      openCampaign(ref.type, ref.id);
      break;
  }
}

export interface RefOption {
  ref: RelRef;
  name: string;
  /** Group heading (English key already translated). */
  group: string;
}

/** Everything a card can be made from, sorted by group then name. */
export function refOptions(game: GameView): RefOption[] {
  const out: RefOption[] = [];
  for (const a of Object.values(game.actors || {})) {
    if (!a?.id) continue;
    out.push({ ref: { type: 'actor', id: a.id }, name: a.name || a.id, group: a.type === 'pc' ? t('Runners') : t('NPCs in play') });
  }
  for (const [id, tpl] of Object.entries(game.bestiary || {})) out.push({ ref: { type: 'template', id }, name: tpl?.name || id, group: t('Bestiary') + (tpl?.folder ? ` · ${tpl.folder}` : '') });
  for (const [id, m] of Object.entries(game.maps || {})) out.push({ ref: { type: 'map', id }, name: m?.name || id, group: t('Maps') });
  for (const d of game.city?.districts || []) out.push({ ref: { type: 'district', id: d.id }, name: d.name || d.id, group: t('Seattle districts') });
  for (const pl of game.city?.places || []) out.push({ ref: { type: 'place', id: pl.id }, name: pl.name || pl.id, group: t('Seattle places') });
  const c = game.campaign as { quests?: Array<{ id: string; title: string }>; threads?: Array<{ id: string; label: string }> };
  for (const q of c?.quests || []) out.push({ ref: { type: 'quest', id: q.id }, name: q.title || q.id, group: t('Quests') });
  for (const th of c?.threads || []) out.push({ ref: { type: 'thread', id: th.id }, name: th.label || th.id, group: t('Plot threads') });
  const files = game.campaign as { handouts?: Array<{ id: string; title: string }>; news?: Array<{ id: string; headline: string }> };
  for (const h of files?.handouts || []) out.push({ ref: { type: 'handout', id: h.id }, name: h.title || h.id, group: t('Player handouts') });
  for (const nw of files?.news || []) out.push({ ref: { type: 'news', id: nw.id }, name: nw.headline || nw.id, group: t('News') });
  return out.sort((a, b) => compare(a.group, b.group) || compare(a.name, b.name));
}

export const refKey = (ref: RelRef): string => `${ref.type}:${ref.id}`;

/** Pending « Show on board » request (UI store `relFocus`), read by the Campaign page and the board. */
export interface RelFocus {
  /** The card standing for this ref (offers to add it when there is none)… */
  ref?: RelRef;
  /** …or this card (command palette). */
  nodeId?: string;
  nonce: number;
}

/** Opens Campaign → Connections and centres the card standing for `ref` (or offers to add it). */
export function showOnBoard(ref: RelRef): void {
  focusBoard({ ref, nonce: Date.now() });
}

/** Opens Campaign → Connections and centres the card `nodeId` (GM). */
export function showCardOnBoard(nodeId: string): void {
  focusBoard({ nodeId, nonce: Date.now() });
}

function focusBoard(relFocus: RelFocus): void {
  // The board in its own window: the request goes there (or stays here, when this IS that window).
  if (POPOUT_TAB === BOARD_PANES.gm) return setUI({ sheetActorId: null, relFocus });
  if (getPoppedOut().has(BOARD_PANES.gm)) {
    setUI({ sheetActorId: null });
    sendUI(BOARD_PANES.gm, { relFocus });
    return focusPopout(BOARD_PANES.gm);
  }
  try {
    localStorage.setItem('sr.campaign.tab', JSON.stringify('board'));
  } catch {}
  setUI({ sheetActorId: null, relFocus });
  goTab('campaign');
}

/** Pane ids of the boards in their own window (registry `paneTabs`). */
export const BOARD_PANES = { player: 'board', gm: 'connections' } as const;
const PANE_SIZE = { w: 1280, h: 860 };

/** « ⧉ » of a board: opens it alone in its own window; in that window, « ⇲ » puts it back. */
export function BoardWindowButton({ pane }: { pane: string }) {
  if (POPOUT_TAB === pane) {
    return (
      <Button small variant="ghost" onClick={putBack} title={t('Put the board back in the table window')}>
        {'⇲ '}{t('Put back')}
      </Button>
    );
  }
  if (POPOUT_TAB) return null;
  return (
    <Button small variant="ghost" onClick={() => popOut(pane, PANE_SIZE)} title={t('Open the board alone in its own window (another screen…)')}>
      {'⧉ '}{t('Own window')}
    </Button>
  );
}

/** Where a board was, while it is open in its own window. */
export function BoardOutPlaceholder({ pane }: { pane: string }) {
  return (
    <div className="rel-out">
      <Empty>{t('The board is open in its own window.')}</Empty>
      <div className="row gap-s">
        <Button small variant="primary" onClick={() => focusPopout(pane)}>
          {'⧉ '}{t('Show its window')}
        </Button>
        <Button small onClick={() => bringBack(pane)}>
          {'⇲ '}{t('Bring it back here')}
        </Button>
      </div>
    </div>
  );
}

/** Quest / thread request of the GM board or the command palette (`campaignOpen` in the UI store, read by the Campaign page). */
export interface CampaignOpen {
  kind: CampaignRefKind | 'session';
  id: string;
  nonce: number;
}

/** « Show on board » button for other modules (GM only: the caller decides). */
export function ShowOnBoardButton({ refTo, small = true }: { refTo: RelRef; small?: boolean }) {
  return (
    <Button small={small} variant="ghost" title={t('Find it on the relationship board (Campaign → Connections)')} onClick={() => showOnBoard(refTo)}>
      {t('Show on board')}
    </Button>
  );
}

/** localStorage key: when this player last looked at their investigation board (cards revealed later are « new »). */
export const boardSeenKey = (userId: string) => `sr.relations.seen.${userId}`;

export function boardSeenAt(userId: string): number {
  try {
    return Number(localStorage.getItem(boardSeenKey(userId))) || 0;
  } catch {
    return 0;
  }
}

/** Cards revealed to this player since they last looked at their board (added to the « Dossiers » tab badge). */
export function unreadBoard(game: GameView | null | undefined): number {
  if (!game || game.me?.role !== 'player') return 0;
  const board = playerBoardOf(game);
  if (!board) return 0;
  const seen = boardSeenAt(game.me.id);
  return Object.values(board.nodes).filter((n) => n.revealedAt > seen).length;
}
