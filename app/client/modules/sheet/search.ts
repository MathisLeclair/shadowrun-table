// Command palette (#210): how characters, what they carry and know, and log lines open.
import { openSheet, setUI, toast } from '../../lib/ui-store.ts';
import { t, tk } from '../../lib/i18n.ts';
import type { SearchEntry } from '../../lib/search.ts';
import type { SearchKind } from '../../lib/search-index.ts';
import type { GameView, Token } from '../../../shared/types.ts';

/** Sheet tab showing each list (SheetView tabs). */
const LIST_TAB: Record<string, string> = {
  weapons: 'combat',
  armor: 'combat',
  martialArts: 'combat',
  augmentations: 'gear',
  gear: 'gear',
  vehicles: 'vehicles',
  spells: 'magic',
  powers: 'magic',
  complexForms: 'matrix',
  qualities: 'qualities',
};

/** A token of the actor this user can see: on the map shown to them first (GM: the one they look at, then the active one). */
export function tokenOf(game: GameView, actorId: string, viewMapId?: string | null): { mapId: string; token: Token } | null {
  const gm = game.me.role === 'gm';
  const maps = Object.values(game.maps || {});
  const first = [viewMapId, game.scene?.activeMapId].filter(Boolean) as string[];
  maps.sort((a, b) => {
    const ra = first.indexOf(a.id);
    const rb = first.indexOf(b.id);
    return (ra < 0 ? 9 : ra) - (rb < 0 ? 9 : rb);
  });
  for (const m of maps) {
    if (m.interior) continue;
    const tok = (m.tokens || []).find((tt) => tt.actorId === actorId && (gm || !tt.hidden));
    if (tok) return { mapId: m.id, token: tok };
  }
  return null;
}

const showOnMap = (game: GameView, actorId: string): boolean => {
  const hit = tokenOf(game, actorId);
  if (!hit) return false;
  setUI({ mainTab: 'map', focusTokenId: hit.token.id, ...(game.me.role === 'gm' ? { viewMapId: hit.mapId } : {}) });
  return true;
};

const hasSheet = (game: GameView, id: string) => {
  const a = game.actors?.[id];
  return !!a && 'attributes' in a && !!a.attributes;
};

const openActor = (e: SearchEntry, game: GameView) => {
  const id = e.ref?.id || '';
  if (hasSheet(game, id)) return openSheet(id);
  if (!showOnMap(game, id)) toast(t('Not on a map you can see'), 'info');
};

export const sheetSearchKinds: Record<string, SearchKind> = {
  actor: {
    group: tk('Characters'),
    icon: '☺',
    open: openActor,
    actions: (e, game) => {
      const id = e.ref?.id || '';
      const out: Array<{ label: string; run: () => void }> = [];
      if (hasSheet(game, id)) out.push({ label: t('Open sheet'), run: () => openSheet(id) });
      if (tokenOf(game, id)) out.push({ label: t('Show on map'), run: () => showOnMap(game, id) });
      return out;
    },
  },
  item: {
    group: tk('Inventories'),
    icon: '◆',
    open: (e) => openSheet(e.ref?.actorId || null, LIST_TAB[e.ref?.list || ''] || 'gear'),
  },
  ability: {
    group: tk('Spells, powers & qualities'),
    icon: '✦',
    open: (e) => openSheet(e.ref?.actorId || null, LIST_TAB[e.ref?.list || ''] || 'summary'),
  },
  log: {
    group: tk('Log & chat'),
    icon: '≡',
    open: (e) => setUI({ dockOpen: true, dockTab: 'log', logFocus: { id: e.ref?.id || '', nonce: Date.now() } }),
  },
};
