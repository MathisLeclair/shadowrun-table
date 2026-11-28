// In-world news feed (campaign/news): styles, their default outlet names, and the Public Awareness levels.
// Pure: used by the server (70-campaign.ts, the GM assistant) and the browser (NewsView, NewsCard, the Seattle ticker).
import type { NewsStyle } from './types.ts';

/** Marks an English UI key for tools/i18n-check.ts (translated by the client with t()). */
const tk = (s: string): string => s;

export interface NewsStyleDef {
  id: NewsStyle;
  /** UI label of the style (English key). */
  label: string;
  /** Made-up outlet shown when the item has no outlet of its own (a proper name: not translated). */
  outlet: string;
  /** Lowest Public Awareness at which this kind of outlet would name a runner. */
  namesFromPA: number;
}

export const NEWS_STYLE_DEFS: NewsStyleDef[] = [
  { id: 'trid', label: tk('Trid newscast'), outlet: 'Sound Trid 9', namesFromPA: 7 },
  { id: 'bbs', label: tk('Shadow BBS'), outlet: 'The Undernet Board', namesFromPA: 4 },
  { id: 'corp', label: tk('Corp press release'), outlet: 'Corporate Wire', namesFromPA: 7 },
  { id: 'tabloid', label: tk('Tabloid screamsheet'), outlet: 'Seattle Screamsheet', namesFromPA: 0 },
];

export const NEWS_STYLES: NewsStyle[] = NEWS_STYLE_DEFS.map((s) => s.id);

export const isNewsStyle = (v: unknown): v is NewsStyle => (NEWS_STYLES as unknown[]).includes(v);

export function newsStyleDef(style: string): NewsStyleDef {
  return NEWS_STYLE_DEFS.find((s) => s.id === style) || NEWS_STYLE_DEFS[0];
}

/** Display name of an item's outlet: its own, else the style's default. */
export function defaultOutlet(style: string): string {
  return newsStyleDef(style).outlet;
}
export const outletOf = (item: { style: string; outlet?: string }): string => (item.outlet || '').trim() || defaultOutlet(item.style);

/** Public Awareness Table (SR5 p. 368-369): who knows a runner's name. */
export interface AwarenessLevel {
  level: 0 | 1 | 2 | 3;
  /** English UI key. */
  label: string;
}
const AWARENESS: AwarenessLevel[] = [
  { level: 0, label: tk('Unheard of outside the shadows') },
  { level: 1, label: tk('Known to people who watch the shadows') },
  { level: 2, label: tk('Known to journalists and law enforcement') },
  { level: 3, label: tk('Household name') },
];
/** Awareness level of a Public Awareness score: 0-3, 4-6, 7-9, 10+. */
export function awarenessLevel(pa: number): AwarenessLevel {
  const n = Math.max(0, Math.floor(Number(pa) || 0));
  return AWARENESS[n >= 10 ? 3 : n >= 7 ? 2 : n >= 4 ? 1 : 0];
}

/**
 * Would this outlet name a runner with this Public Awareness? trid / corp: PA 7+ (journalists know the
 * name); bbs: PA 4+ (street name only); tabloid: anyone (rumours). Only a soft warning in the editor: the GM decides.
 */
export const outletKnowsName = (style: string, pa: number): boolean => (Number(pa) || 0) >= newsStyleDef(style).namesFromPA;

export const NEWS_SOURCE = { source: 'SR5', page: 368 };
