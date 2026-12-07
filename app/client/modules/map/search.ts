// Command palette (#210): how table maps and map library entries open.
import { setUI } from '../../lib/ui-store.ts';
import { t, tk } from '../../lib/i18n.ts';
import type { SearchKind } from '../../lib/search-index.ts';

export const mapSearchKinds: Record<string, SearchKind> = {
  map: {
    group: tk('Maps'),
    icon: '▦',
    // GM: shown in the Map tab (the players keep theirs); players only have the map they are shown.
    open: (e, game) => setUI(game.me.role === 'gm' ? { mainTab: 'map', viewMapId: e.ref?.id || null } : { mainTab: 'map' }),
    actions: (e, game) => (game.me.role === 'gm' ? [{ label: t('Open the map editor'), run: () => setUI({ mainTab: 'maps', mapsEditId: e.ref?.id || null }) }] : []),
  },
  maplib: {
    group: tk('Maps'),
    icon: '▧',
    open: (e) => setUI({ mainTab: 'maps', mapsEditId: null, mapsLib: { slug: e.ref?.slug || '', nonce: Date.now() } }),
  },
};
