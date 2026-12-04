// Creator qualities step: tag filter chips (all selected tags must match) and the collapsible list of the books that
// add qualities (description, « only this book » filter, 📖 chips to their qualities sections).
import { useMemo } from 'react';
import { Button, cx } from '../../lib/ui.tsx';
import { t, tn, tk, compare } from '../../lib/i18n.ts';
import { BookRef, bookName } from '../books/BookRef.tsx';
import { useBooks, findBook, getMissingBooks } from '../books/store.ts';
import { QUALITY_TAG_LABELS, QUALITY_BOOKS, qualityTagsOf } from './quality-tags.ts';
import type { LooseCatalogItem } from './types.ts';
import './quality-filters.css';

interface TagChipsProps {
  /** Qualities the chips count (after the other filters). */
  items: LooseCatalogItem[];
  value: string[];
  onChange: (tags: string[]) => void;
}

/** One chip per tag, with the number of qualities that would match if it were added. */
export function QualityTagChips({ items, value, onChange }: TagChipsProps) {
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const q of items) for (const tag of qualityTagsOf(q)) c[tag] = (c[tag] || 0) + 1;
    return c;
  }, [items]);
  return (
    <div className="qf-tags" role="group" aria-label={t('Filter by tag')}>
      <span className="small muted">{t('Tags')}</span>
      {QUALITY_TAG_LABELS.map(([id, label]) => {
        const on = value.includes(id);
        const n = counts[id] || 0;
        return (
          <button
            key={id}
            type="button"
            className={cx('qf-chip', on && 'on')}
            aria-pressed={on}
            disabled={!on && !n}
            title={on ? t('Remove this tag') : t('Only qualities that also have this tag')}
            onClick={() => onChange(on ? value.filter((x) => x !== id) : [...value, id])}
          >
            {t(label)} <span className="qf-n">{n}</span>
          </button>
        );
      })}
      {value.length > 0 && (
        <Button small variant="ghost" onClick={() => onChange([])}>
          {t('Clear tags')}
        </Button>
      )}
    </div>
  );
}

interface BooksProps {
  /** Every quality the creator offers (unfiltered). */
  items: LooseCatalogItem[];
  value: string;
  onChange: (code: string) => void;
}

/** Collapsible list of the books that add qualities. */
export function QualityBooks({ items, value, onChange }: BooksProps) {
  const lib = useBooks();
  const rows = useMemo(() => {
    const by = new Map<string, LooseCatalogItem[]>();
    for (const q of items) {
      const code = String(q.source || '');
      if (!code) continue;
      if (!by.has(code)) by.set(code, []);
      by.get(code)!.push(q);
    }
    return [...by.entries()].map(([code, list]) => {
      const info = QUALITY_BOOKS[code];
      const first = Math.min(...list.map((q) => Number(q.page) || Infinity));
      const sections = info?.sections?.length ? info.sections : Number.isFinite(first) ? [{ page: first, label: tk('Qualities') }] : [];
      return { code, count: list.length, desc: info?.desc || '', sections };
    });
  }, [items]);
  // Name in the UI language: the library first, then the books this table cannot read, then the code.
  const nameOf = (code: string) => bookName(findBook(code)) || bookName(getMissingBooks().find((b) => b.code === code)) || code;
  const sorted = useMemo(() => [...rows].sort((a, b) => (a.code === 'SR5' ? -1 : b.code === 'SR5' ? 1 : compare(nameOf(a.code), nameOf(b.code)))), [rows, lib]);
  return (
    <details className="qf-books">
      <summary>
        {tn(sorted.length, '{n} book adds qualities', '{n} books add qualities')}
        {value && (
          <>
            <span className="small muted">
              {' · '}
              {t('showing {book} only', { book: nameOf(value) })}
            </span>{' '}
            <Button
              small
              variant="ghost"
              onClick={(e) => {
                e.preventDefault(); // inside <summary>: do not toggle the list
                onChange('');
              }}
            >
              {t('All books')}
            </Button>
          </>
        )}
      </summary>
      <div className="qf-book-list">
        {sorted.map((b) => {
          const on = value === b.code;
          return (
            <div key={b.code} className={cx('qf-book', on && 'on')}>
              <div className="grow">
                <div className="qf-book-name">
                  {nameOf(b.code)} <span className="faint small">{b.code}</span>{' '}
                  <span className="small muted">{tn(b.count, '{n} quality', '{n} qualities')}</span>
                </div>
                {b.desc && <div className="small muted">{t(b.desc)}</div>}
                <div className="qf-book-refs">
                  {b.sections.map((s) => (
                    <BookRef key={s.page} source={b.code} page={s.page} label={`${t(s.label)} · p. ${s.page}`} />
                  ))}
                </div>
              </div>
              <Button small variant={on ? 'primary' : 'default'} aria-pressed={on} onClick={() => onChange(on ? '' : b.code)}>
                {on ? t('All books') : t('Only this book')}
              </Button>
            </div>
          );
        })}
      </div>
    </details>
  );
}
