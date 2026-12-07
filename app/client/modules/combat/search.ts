// Command palette (#210): how bestiary templates open (GM).
import { setUI } from '../../lib/ui-store.ts';
import { tk } from '../../lib/i18n.ts';
import type { SearchKind } from '../../lib/search-index.ts';

export const combatSearchKinds: Record<string, SearchKind> = {
  template: {
    group: tk('Characters'),
    icon: '☠',
    open: (e) => setUI({ mainTab: 'bestiary', bestiaryOpen: { id: e.ref?.id || '', nonce: Date.now() } }),
  },
};
