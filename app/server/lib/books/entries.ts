// One rulebook entry (a quality, a power…) out of the indexed page texts (index/<CODE>.json, see pdftext.ts):
// the heading of the entry, then its text up to the next heading. Entries of SR5 books start with their name in
// capitals followed by « COST: » or « BONUS: » (« TOUGHNESS COST: 9 KARMA Characters with… »). Read at request time
// from the books the GM uploaded: nothing of the books is stored in the repository.
import { fold } from './search.ts';

/** Words of a heading: capitals, digits and the punctuation of entry names (« CODE OF HONOR: BLACK HAT », « AVRSE »). */
const HEAD_WORD = "\\(?[A-Z0-9ÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŒ][A-Z0-9ÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŒa-z’'&./,()\\-–!?:]*";
/** « NAME COST: » / « NAME BONUS: » with up to 9 heading words. Lower-case letters are allowed inside a word (aVRse). */
const HEADING_RE = new RegExp(`((?:${HEAD_WORD}\\s+){0,8}${HEAD_WORD})\\s+(?:COST|Cost|BONUS|Bonus|COÛT|Coût)\\s*:`, 'g');

export interface BookEntry {
  /** Index (0-based) of the PDF page where the entry starts. */
  pdfIndex: number;
  heading: string;
  text: string;
  /** The text was cut at `max` characters. */
  cut: boolean;
}

interface Heading {
  start: number;
  end: number;
  text: string;
}

/** Headings in a text: the run of capital words just before « COST: » / « BONUS: ». */
export function headingsOf(text: string): Heading[] {
  const out: Heading[] = [];
  for (const m of text.matchAll(HEADING_RE)) {
    let words = m[1].split(/\s+/);
    // Keep the trailing run of words that are mostly capitals (the previous sentence may end with « ... AR. »).
    let i = words.length;
    while (i > 0 && isCaps(words[i - 1])) i--;
    words = words.slice(i);
    if (!words.length) continue;
    const head = words.join(' ');
    const start = m.index! + m[0].indexOf(head, m[1].length - head.length - 1 >= 0 ? m[1].length - head.length - 1 : 0);
    out.push({ start, end: m.index! + m[0].length, text: head });
  }
  return out;
}

/** A heading word: no run of two lower-case letters (« aVRse » passes, « the » does not). */
function isCaps(w: string): boolean {
  const letters = w.replace(/[^\p{L}]/gu, '');
  if (!letters) return /\d/.test(w);
  const lower = letters.replace(/[^\p{Ll}]/gu, '').length;
  return lower * 3 < letters.length && !/\p{Ll}{2}/u.test(letters);
}

/** Folded forms of an entry name, best first: full name, without its « (…) » part, without a trailing level (« I, II »). */
export function nameKeys(name: string): string[] {
  const base = baseName(name);
  const keys = [name, name.replace(/\s*[([][^()[\]]*[)\]]\s*$/, ''), base, base.replace(/:.*$/, '')];
  return [...new Set(keys.map((k) => fold(k).replace(/[^a-z0-9]+/g, ' ').trim()).filter(Boolean))];
}
/** Name without its trailing level (« II ») and « (…) » / « […] » parts: « Rank (Military) II » → « Rank ». */
function baseName(name: string): string {
  let b = name.trim();
  for (let prev = ''; prev !== b; ) {
    prev = b;
    b = b.replace(/\s+(?:I|II|III|IV|V)$/, '').replace(/\s*[([][^()[\]]*[)\]]\s*$/, '').trim();
  }
  return b || name;
}
const headKey = (h: string): string => fold(h).replace(/[^a-z0-9]+/g, ' ').trim();
/** Singular words (« DEPENDENTS » = Dependent). */
const singular = (k: string): string => k.replace(/(\w{3,}?)s\b/g, '$1');
/** Forms of a heading to compare with a name key: as is, without its « (…) » part, singular. */
const headForms = (h: string): string[] => {
  const forms = [headKey(h), headKey(h.replace(/\s*\([^()]*\)\s*$/, ''))];
  return [...new Set([...forms, ...forms.map(singular)])].map((f) => ` ${f}`);
};

/**
 * Find the entry `name` starting on PDF page index `pdfIndex` (or the next one: the heading may sit at the bottom of the
 * previous column). Its text runs to the next heading (pages joined), `max` characters at most.
 */
export function findEntry(texts: string[], pdfIndex: number, name: string, { max = 2400, span = 3 }: { max?: number; span?: number } = {}): BookEntry | null {
  if (pdfIndex < 0 || pdfIndex >= texts.length) return null;
  const keys = nameKeys(name);
  // Window: from one page before (the printed page can be off by one on spreads) to `span` pages after.
  const from = Math.max(0, pdfIndex - 1);
  const parts: Array<{ page: number; at: number }> = [];
  let joined = '';
  for (let p = from; p < Math.min(texts.length, pdfIndex + span); p++) {
    parts.push({ page: p, at: joined.length });
    joined += (texts[p] || '') + ' ';
  }
  const heads = headingsOf(joined);
  const pageAt = (pos: number): number => {
    let page = from;
    for (const x of parts) if (x.at <= pos) page = x.page;
    return page;
  };
  // Best heading: the most precise name key that matches, closest to the printed page.
  let best: { i: number; rank: number; dist: number } | null = null;
  heads.forEach((h, i) => {
    // The heading run may begin with a section title (« POSITIVE QUALITIES AMBIDEXTROUS »): match its end.
    const forms = headForms(h.text);
    let rank = keys.findIndex((k) => forms.some((f) => f.endsWith(` ${k}`) || f.endsWith(` ${singular(k)}`)));
    // Last resort: the heading starts with the name (« RESISTANCE TO PATHOGENS/TOXINS » for Resistance to Pathogens).
    if (rank < 0 && keys[0].includes(' ') && forms[0].startsWith(` ${keys[0]} `)) rank = keys.length;
    if (rank < 0) return;
    const dist = Math.abs(pageAt(h.start) - pdfIndex);
    if (!best || rank < best.rank || (rank === best.rank && dist < best.dist)) best = { i, rank, dist };
  });
  if (!best) return capsFallback(joined, heads, name, pageAt, max);
  const { i, rank } = best as { i: number; rank: number };
  const h = { ...heads[i] };
  // Drop the section title before the name (« POSITIVE QUALITIES » AMBIDEXTROUS): the shortest tail that starts with it.
  const key = keys[rank] || keys[0];
  const words = h.text.split(/\s+/);
  for (let n = 1; n <= words.length; n++) {
    const tail = words.slice(words.length - n).join(' ');
    if (headForms(tail).some((f) => f.startsWith(` ${key}`) || f.startsWith(` ${singular(key)}`))) {
      h.start += h.text.length - tail.length;
      h.text = tail;
      break;
    }
  }
  const next = heads[i + 1]?.start ?? joined.length;
  let text = joined.slice(h.start, next).replace(/\s+/g, ' ').trim();
  const cut = text.length > max;
  if (cut) text = text.slice(0, text.lastIndexOf(' ', max) > max * 0.8 ? text.lastIndexOf(' ', max) : max).trim();
  return { pdfIndex: pageAt(h.start), heading: h.text, text, cut };
}

/** Entry without « COST: » (« NEW QUALITY RANK Rank is the way… »): the name in capitals, then up to the next heading. */
function capsFallback(joined: string, heads: Heading[], name: string, pageAt: (pos: number) => number, max: number): BookEntry | null {
  const base = baseName(name);
  const words = base.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  if (!words.length || words.join('').length < 4) return null;
  const m = new RegExp(`(?<![A-Za-z])${words.join('[^A-Za-z0-9]{1,3}')}(?![a-z])`).exec(joined);
  if (!m) return null;
  const next = heads.find((h) => h.start > m.index)?.start ?? joined.length;
  let text = joined.slice(m.index, next).replace(/\s+/g, ' ').trim();
  const cut = text.length > max;
  if (cut) text = text.slice(0, text.lastIndexOf(' ', max) > max * 0.8 ? text.lastIndexOf(' ', max) : max).trim();
  return { pdfIndex: pageAt(m.index), heading: m[0], text, cut };
}
