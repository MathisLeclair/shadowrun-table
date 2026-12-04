// « i » of a quality in the creator: on hover or focus, the quality's text read from the book the GM uploaded
// (GET /api/books/:code/entry, lib/books/entries.ts: nothing of the books is stored in the app), then what the app
// applies by itself (catalog effects), its karma, tags and page.
import { useState } from 'react';
import { t, itemName } from '../../lib/i18n.ts';
import { fetchBookEntry, findBook, type BookEntryText } from '../books/store.ts';
import { effectText, conditionText } from '../sheet/modifiers-ui.tsx';
import { InfoHover } from './InfoHover.tsx';
import { QUALITY_TAG_LABEL, qualityTagsOf } from './quality-tags.ts';
import type { SheetModifier } from '../sheet/types.ts';
import type { LooseCatalogItem } from './types.ts';
import type { Effect } from '../../../shared/types.ts';

/** Book text shown in the card: the entry without its heading and « COST: … KARMA », 900 characters at most. */
const CLIP = 900;
export function entryBody(e: Pick<BookEntryText, 'heading' | 'text' | 'cut'>): string {
  let s = e.text.startsWith(e.heading) ? e.text.slice(e.heading.length) : e.text;
  s = s.replace(/^\s*(?:COST|Cost|BONUS|Bonus|COÛT|Coût)\s*:\s*[^]{0,80}?KARMA(?:\s*PER\s*(?:RATING|LEVEL)(?:\s*\(MAX(?:IMUM)?\s*RATING\s*\d+\))?)?\s*/i, '').trim();
  if (s.length > CLIP) return `${s.slice(0, s.lastIndexOf(' ', CLIP) > CLIP * 0.8 ? s.lastIndexOf(' ', CLIP) : CLIP)}…`;
  return e.cut ? `${s}…` : s;
}

type Loaded = { state: 'idle' | 'loading' } | { state: 'done'; entry: BookEntryText | null };

export function QualityInfo({ item }: { item: LooseCatalogItem }) {
  const [book, setBook] = useState<Loaded>({ state: 'idle' });
  const code = String(item.source || '');
  const here = !!code && !!findBook(code);
  const load = () => {
    if (book.state !== 'idle' || !here || !item.page) return;
    setBook({ state: 'loading' });
    fetchBookEntry(code, item.page, item.name).then((entry) => setBook({ state: 'done', entry }));
  };
  const karma = Number(item.stats?.karma) || 0;
  const levels = Number(item.stats?.maxLevels) || 0;
  const tags = qualityTagsOf(item)
    .map((x) => (QUALITY_TAG_LABEL[x] ? t(QUALITY_TAG_LABEL[x]) : x))
    .join(', ');
  const effects: Effect[] = (Array.isArray(item.effects) ? (item.effects as Effect[]) : []).filter((e) => e.type !== 'choice');
  return (
    <InfoHover label={t('About {name}', { name: itemName(item) })} width={400} onOpen={load}>
      {() => (
        <>
          <div className="cg-sk-card-title">{itemName(item)}</div>
          {!here ? (
            <div className="cg-sk-card-desc faint">{t('The book ({code}) is not on this server: no text to show.', { code })}</div>
          ) : book.state === 'done' ? (
            book.entry ? (
              <div className="cg-sk-card-desc cg-q-text">{entryBody(book.entry)}</div>
            ) : (
              <div className="cg-sk-card-desc faint">{t('Text not found in the book: open it at the page.')}</div>
            )
          ) : (
            <div className="cg-sk-card-desc faint">{t('Reading the book…')}</div>
          )}
          <dl className="cg-sk-card-dl">
            <dt>{t('Karma')}</dt>
            <dd>{levels > 1 ? t('{n} per level (max {max})', { n: Math.abs(karma), max: levels }) : Math.abs(karma)}</dd>
            {effects.length > 0 && (
              <>
                <dt>{t('Applied by the app')}</dt>
                <dd>
                  {effects.map((e, i) => {
                    const m = { ...e, value: typeof e.value === 'number' ? e.value : null, target: e.target ?? null, needsChoice: String(e.target || '').startsWith('$') } as unknown as SheetModifier;
                    return (
                      <div key={i}>
                        {effectText(m)}
                        {e.condition ? <span className="faint"> · {conditionText(String(e.condition))}</span> : null}
                      </div>
                    );
                  })}
                </dd>
              </>
            )}
            {tags && (
              <>
                <dt>{t('Tags')}</dt>
                <dd>{tags}</dd>
              </>
            )}
            <dt>{t('Book')}</dt>
            <dd>
              {code} p. {String(item.page ?? '')}
            </dd>
          </dl>
        </>
      )}
    </InfoHover>
  );
}
