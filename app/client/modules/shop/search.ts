// Command palette (#210): how catalog items open. Items the shop sells open in its storefront; spells, powers,
// qualities and martial arts (bought with karma) at their rulebook page.
import { setUI, toast } from '../../lib/ui-store.ts';
import { t, tk } from '../../lib/i18n.ts';
import { openBook } from '../books/store.ts';
import { SHOP_FILES } from './rules.ts';
import type { SearchEntry } from '../../lib/search.ts';
import type { SearchKind } from '../../lib/search-index.ts';

const openInBook = (e: SearchEntry): boolean => {
  if (!e.ref?.source) return false;
  openBook(e.ref.source, e.ref.page || null);
  return true;
};

export const shopSearchKinds: Record<string, SearchKind> = {
  catalog: {
    group: tk('Catalog'),
    icon: '¥',
    open: (e) => {
      const file = e.ref?.file || '';
      if (SHOP_FILES.includes(file)) return setUI({ mainTab: 'shop', shopTab: 'store', shopItem: { id: e.ref?.id || '', name: e.ref?.name || e.title, nonce: Date.now() } });
      if (!openInBook(e)) toast(t('No book reference for this entry'), 'info');
    },
    actions: (e) => {
      const out: Array<{ label: string; run: () => void }> = [];
      if (e.ref?.source && SHOP_FILES.includes(e.ref.file || '')) out.push({ label: t('Open the book'), run: () => openInBook(e) });
      return out;
    },
  },
};
