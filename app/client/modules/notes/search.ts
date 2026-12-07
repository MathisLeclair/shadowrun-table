// Command palette (#210): how notes pages open.
import { setUI } from '../../lib/ui-store.ts';
import { tk } from '../../lib/i18n.ts';
import type { SearchKind } from '../../lib/search-index.ts';

export const notesSearchKinds: Record<string, SearchKind> = {
  note: {
    group: tk('Notes'),
    icon: '✎',
    open: (e) => setUI({ mainTab: 'notes', notesOpen: { id: e.ref?.id || '', nonce: Date.now() } }),
  },
};
