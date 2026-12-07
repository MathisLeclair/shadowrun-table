// Command palette (#210): rulebook hits (GET /api/books/search, the Rules tab's own search), loaded after the rest.
import { getLang, t, tk } from '../../lib/i18n.ts';
import { searchBooks, loadBooks, findBook, openBookPdf } from './store.ts';
import type { SearchHit } from '../../lib/search.ts';
import type { SearchKind } from '../../lib/search-index.ts';

/** Hits of the rulebooks for `q` (none when the search fails: no books, not indexed…). */
export async function bookHits(q: string, limit = 8): Promise<SearchHit[]> {
  try {
    const [res] = await Promise.all([searchBooks(q), loadBooks().catch(() => [])]);
    return (res?.hits || []).slice(0, limit).map((h) => {
      const b = findBook(h.code);
      const name = (b && (getLang() === 'fr' ? b.nameFr || b.name : b.name || b.nameFr)) || h.code;
      return {
        entry: { kind: 'book', id: `${h.code}:${h.pdfPage}`, title: name, sub: t('p. {n}', { n: h.page ?? h.pdfPage }), ref: { code: h.code, pdfPage: String(h.pdfPage), q } },
        score: 0,
        titleMarks: [],
        snippet: h.snippet,
        snippetMarks: (h.marks || []).map(([a, b2]) => [a, b2] as [number, number]),
      };
    });
  } catch {
    return [];
  }
}

export const booksSearchKinds: Record<string, SearchKind> = {
  book: {
    group: tk('Rulebooks'),
    icon: '§',
    open: (e) => {
      openBookPdf(e.ref?.code || '', Number(e.ref?.pdfPage) || 1, { q: e.ref?.q || '' });
    },
  },
};
