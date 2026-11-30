// Relationship board helpers shared by the board, its panels, the add dialog and the « Show on board » buttons of
// other modules (sheet, quests, threads, maps).
import { Button } from '../../lib/ui.tsx';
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
  quest: tk('Quest'),
  thread: tk('Plot thread'),
};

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
      return t('Open Seattle');
    case 'quest':
      return t('Open quest');
    default:
      return t('Open thread');
  }
}

/** Opens what a ref points to. Quests and threads go through the Campaign page (`openCampaign`). */
export function openRef(ref: RelRef, openCampaign: (kind: 'quest' | 'thread', id: string) => void): void {
  switch (ref.type) {
    case 'actor':
      openSheet(ref.id);
      break;
    case 'template':
      goTab('bestiary');
      break;
    case 'map':
      setUI({ viewMapId: ref.id });
      goTab('map');
      break;
    case 'district':
      goTab('city');
      break;
    case 'quest':
    case 'thread':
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
  const c = game.campaign as { quests?: Array<{ id: string; title: string }>; threads?: Array<{ id: string; label: string }> };
  for (const q of c?.quests || []) out.push({ ref: { type: 'quest', id: q.id }, name: q.title || q.id, group: t('Quests') });
  for (const th of c?.threads || []) out.push({ ref: { type: 'thread', id: th.id }, name: th.label || th.id, group: t('Plot threads') });
  return out.sort((a, b) => compare(a.group, b.group) || compare(a.name, b.name));
}

export const refKey = (ref: RelRef): string => `${ref.type}:${ref.id}`;

/** Pending « Show on board » request (UI store `relFocus`), read by the Campaign page and the board. */
export interface RelFocus {
  ref: RelRef;
  nonce: number;
}

/** Opens Campaign → Connections and centres the card standing for `ref` (or offers to add it). */
export function showOnBoard(ref: RelRef): void {
  try {
    localStorage.setItem('sr.campaign.tab', JSON.stringify('board'));
  } catch {}
  setUI({ sheetActorId: null, relFocus: { ref, nonce: Date.now() } satisfies RelFocus });
  goTab('campaign');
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
