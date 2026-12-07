// Search engine of the command palette (#210): accent and case folding, word matching, scoring, highlight ranges.
// Pure (no DOM, no React): unit-tested by tools/test-search.ts. The index itself is built by search-index.ts.

/** One thing the palette can find. `kind` says which opener handles it (registry.ts `searchKinds`). */
export interface SearchEntry {
  kind: string;
  /** Unique within its kind. */
  id: string;
  /** Shown name, matched first. */
  title: string;
  /** Context line (« Carried by Jane », « Quest · Act 2 »), matched too. */
  sub?: string;
  /** Other names that match but are not shown (the other language's name, metatype, category…). */
  terms?: string[];
  /** Long text (notes, bodies, descriptions), matched last; a snippet of it is shown when only it matches. */
  body?: string;
  /** Added to the score: below 0 for vast or noisy sources (catalog, log), so the table's own things come first. */
  weight?: number;
  /** What the opener needs (actor id, map id, catalog file…). */
  ref?: Record<string, string>;
  /** Commands: what they do (client only, never in the tests). */
  run?: () => void;
}

/** A matching entry, with what to highlight. */
export interface SearchHit {
  entry: SearchEntry;
  score: number;
  /** [start, end) ranges of `entry.title` to highlight. */
  titleMarks: Array<[number, number]>;
  /** Short excerpt of the body around the first match (when the title alone does not match every word). */
  snippet?: string;
  snippetMarks?: Array<[number, number]>;
}

/** Lowercase, accent-free (é → e, Œ → oe, ß → ss). */
export function fold(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .replace(/ß/g, 'ss')
    .toLowerCase();
}

/** The folded words of a query (quotes, punctuation and extra spaces ignored). */
export function queryWords(q: string): string[] {
  const words = fold(q)
    .split(/[\s,;:!?«»"“”()[\]{}]+/)
    .map((w) => w.replace(/^[-'’.]+|[-'’.]+$/g, ''))
    .filter(Boolean);
  return [...new Set(words)];
}

/** `text` folded, with the index in `text` of each folded char (so ranges found in the folded text map back). */
export function foldMap(text: string): { folded: string; at: number[] } {
  let folded = '';
  const at: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = fold(ch);
    folded += f;
    for (let k = 0; k < f.length; k++) at.push(i);
    i += ch.length;
  }
  at.push(i);
  return { folded, at };
}

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

/** Ranges of `text` where the words appear (merged, sorted). */
export function markRanges(text: string, words: string[]): Array<[number, number]> {
  if (!text || !words.length) return [];
  const { folded, at } = foldMap(text);
  const out: Array<[number, number]> = [];
  for (const w of words) {
    let from = 0;
    for (;;) {
      const p = folded.indexOf(w, from);
      if (p < 0) break;
      out.push([at[p], at[p + w.length]]);
      from = p + w.length;
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

/** How well `word` matches the folded `text`: 0 = not at all. Start of text > start of a word > inside a word. */
function wordScore(folded: string, word: string): number {
  const p = folded.indexOf(word);
  if (p < 0) return 0;
  if (p === 0) return folded.length === word.length ? 4 : 3;
  // A later occurrence may start a word even when the first does not ("arms" in "farms and arms").
  for (let q = p; q >= 0; q = folded.indexOf(word, q + 1)) if (!isWordChar(folded[q - 1])) return 2;
  return 1;
}

/** Excerpt of `body` around the first match of `words` (≈ `width` chars), with the marks inside it. */
export function snippetOf(body: string, words: string[], width = 90): { text: string; marks: Array<[number, number]> } | null {
  const flat = body.replace(/\s+/g, ' ').trim();
  const marks = markRanges(flat, words);
  if (!marks.length) return null;
  const first = marks[0][0];
  let start = Math.max(0, first - Math.floor(width / 3));
  if (start > 0) {
    const sp = flat.lastIndexOf(' ', start);
    start = sp > first - width / 2 ? sp + 1 : start;
  }
  let end = Math.min(flat.length, start + width);
  if (end < flat.length) {
    const sp = flat.indexOf(' ', end);
    end = sp > 0 && sp - end < 20 ? sp : end;
  }
  const pre = start > 0 ? '…' : '';
  const text = pre + flat.slice(start, end) + (end < flat.length ? '…' : '');
  const shift = pre.length - start;
  return {
    text,
    marks: marks.filter(([a, b]) => a >= start && b <= end).map(([a, b]) => [a + shift, b + shift] as [number, number]),
  };
}

/** Folded fields of an entry, cached on first use (entries are rebuilt when the view changes). */
interface Folded {
  title: string;
  sub: string;
  terms: string;
  body: string;
}
const foldCache = new WeakMap<SearchEntry, Folded>();
function folded(e: SearchEntry): Folded {
  let f = foldCache.get(e);
  if (!f) {
    f = { title: fold(e.title), sub: fold(e.sub), terms: fold((e.terms || []).join(' · ')), body: fold(e.body) };
    foldCache.set(e, f);
  }
  return f;
}

/**
 * Score of an entry for the query words, null when a word matches nowhere. Every word must match the title, the
 * other names, the context line or the body; the title weighs most, the body least.
 */
export function scoreEntry(e: SearchEntry, words: string[]): number | null {
  if (!words.length) return null;
  const f = folded(e);
  let score = 0;
  for (const w of words) {
    const s = wordScore(f.title, w) * 10 || wordScore(f.terms, w) * 6 || wordScore(f.sub, w) * 3 || (f.body.includes(w) ? 1 : 0);
    if (!s) return null;
    score += s;
  }
  // The whole query as typed at the start of the title: best of all.
  const whole = words.join(' ');
  if (f.title.startsWith(whole)) score += 15;
  else if (f.title.includes(whole)) score += 5;
  // Shorter titles first among equals (« Ares Predator » before « Ares Predator V, customised »).
  return score + (e.weight || 0) - Math.min(f.title.length, 80) / 100;
}

/** Hit of an entry that matched: highlights in the title, a body snippet when the title alone does not explain it. */
export function hitOf(e: SearchEntry, words: string[], score: number): SearchHit {
  const hit: SearchHit = { entry: e, score, titleMarks: markRanges(e.title, words) };
  const f = folded(e);
  const explained = words.every((w) => f.title.includes(w) || f.terms.includes(w) || f.sub.includes(w));
  if (!explained && e.body) {
    const sn = snippetOf(e.body, words.filter((w) => !f.title.includes(w)));
    if (sn) {
      hit.snippet = sn.text;
      hit.snippetMarks = sn.marks;
    }
  }
  return hit;
}

/** Best `limit` hits of `entries` for the query, best first (stable for equal scores). */
export function search(entries: SearchEntry[], q: string, limit = 50): SearchHit[] {
  const words = queryWords(q);
  if (!words.length) return [];
  const scored: Array<{ e: SearchEntry; s: number; i: number }> = [];
  entries.forEach((e, i) => {
    const s = scoreEntry(e, words);
    if (s !== null) scored.push({ e, s, i });
  });
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.slice(0, limit).map(({ e, s }) => hitOf(e, words, s));
}

/**
 * Hits (best first) grouped by `groupOf(kind)`: the group of the best hit comes first, and so on; at most `perGroup`
 * hits in each, `more` counts the rest.
 */
export function groupHits(hits: SearchHit[], groupOf: (kind: string) => string, perGroup = 6): Array<{ group: string; hits: SearchHit[]; more: number }> {
  const by = new Map<string, SearchHit[]>();
  for (const h of hits) {
    const g = groupOf(h.entry.kind);
    if (!by.has(g)) by.set(g, []);
    by.get(g)!.push(h);
  }
  return [...by.entries()].map(([group, list]) => ({ group, hits: list.slice(0, perGroup), more: Math.max(0, list.length - perGroup) }));
}
