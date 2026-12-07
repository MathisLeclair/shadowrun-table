// Index of the command palette (#210): what the user can find, built from THEIR view (`game`) only. Whatever the core
// and module filters keep from a player (GM-only entries, hidden handouts, other players' private notes) is not in
// their view, so it cannot be here. Data fetched apart (catalog, GM map library and docs) has its own builders below.
// Pure (no DOM, no React): unit-tested by tools/test-search.ts. Openers: registry.ts `searchKinds`.
import { t, tk, logText, getLang, metatypeLabel } from './i18n.ts';
import type { SearchEntry } from './search.ts';
import type { Actor, GameView, ViewActor, Campaign, PlayerCampaignView, RelationsState, PlayerRelationsView, NotePage, LogEntry } from '../../shared/types.ts';

/** Longest body text kept for matching (notes can hold 100 000 chars). */
const BODY_MAX = 4000;
const clip = (s: unknown, n = BODY_MAX): string => {
  const v = String(s ?? '');
  return v.length > n ? v.slice(0, n) : v;
};
const joinText = (...parts: unknown[]): string => clip(parts.filter((p) => typeof p === 'string' && p).join('\n'));
const names = (...n: Array<string | null | undefined>): string[] => [...new Set(n.filter((x): x is string => !!x))];

/** A name in the UI language, the other ones as extra terms (« FR and EN names both match »). */
function bilingual(it: { name?: string; nameFr?: string; nameEn?: string }): { title: string; terms: string[] } {
  const fr = getLang() === 'fr';
  const title = (fr ? it.nameFr || it.name : it.nameEn || it.name || it.nameFr) || '?';
  return { title, terms: names(it.name, it.nameFr, it.nameEn).filter((n) => n !== title) };
}

const isFull = (a: ViewActor | undefined | null): a is Actor => !!a && 'attributes' in a && !!a.attributes;

/** Item lists searched on the sheets, with their group label. */
const ITEM_LISTS = {
  weapons: tk('Weapon'),
  armor: tk('Armor'),
  augmentations: tk('Augmentation'),
  gear: tk('Gear'),
  vehicles: tk('Vehicle'),
} as const;
const ABILITY_LISTS = {
  spells: tk('Spell'),
  powers: tk('Adept power'),
  qualities: tk('Quality'),
  complexForms: tk('Complex form'),
  martialArts: tk('Martial art'),
} as const;

/** Characters and NPCs of the view, then what they carry and know. */
export function actorEntries(game: GameView): SearchEntry[] {
  const out: SearchEntry[] = [];
  const items: SearchEntry[] = [];
  const gm = game.me.role === 'gm';
  for (const a of Object.values(game.actors || {})) {
    if (!a?.id) continue;
    const kindLabel = a.type === 'pc' ? t('Runner') : t('NPC');
    const full = isFull(a) ? a : null;
    const sub = [kindLabel, metatypeLabel(a.metatype), full?.player, full?.retired ? t('Retired') : ''].filter(Boolean).join(' · ');
    out.push({
      kind: 'actor',
      id: a.id,
      title: a.name || '?',
      sub,
      terms: names(full?.realName, full?.concept, full?.metavariant, a.metatype, full?.player),
      body: full ? joinText(full.notes, gm ? full.gmNotes : '', full.bio) : '',
      ref: { id: a.id },
    });
    if (!full) continue;
    const owner = a.name || '?';
    const lists: Array<[string, string, string]> = [
      ...Object.entries(ITEM_LISTS).map(([l, label]) => ['item', l, label] as [string, string, string]),
      ...Object.entries(ABILITY_LISTS).map(([l, label]) => ['ability', l, label] as [string, string, string]),
    ];
    for (const [kind, list, label] of lists) {
      const arr = (full as unknown as Record<string, unknown>)[list];
      if (!Array.isArray(arr)) continue;
      for (const it of arr as Array<{ id?: string; name?: string; nameFr?: string; nameEn?: string; notes?: string; category?: string; categoryFr?: string; categoryEn?: string }>) {
        if (!it?.id || !(it.name || it.nameFr)) continue;
        const { title, terms } = bilingual(it);
        items.push({
          kind,
          id: `${a.id}:${list}:${it.id}`,
          title,
          sub: t('{what} · {name}', { what: t(label), name: owner }),
          terms: [...terms, ...names(it.category, it.categoryFr, it.categoryEn)],
          body: clip(it.notes, 1000),
          ref: { actorId: a.id, list, itemId: it.id },
        });
      }
    }
  }
  return [...out, ...items];
}

/** GM: bestiary templates. */
export function bestiaryEntries(game: GameView): SearchEntry[] {
  return Object.values(game.bestiary || {}).map((tpl) => ({
    kind: 'template',
    id: tpl.id,
    title: tpl.name || '?',
    sub: [t('Bestiary'), tpl.folder].filter(Boolean).join(' · '),
    terms: names(tpl.metatype, ...(tpl.tags || [])),
    body: clip(tpl.description, 1500),
    ref: { id: tpl.id },
  }));
}

const isGmCampaign = (c: Campaign | PlayerCampaignView | undefined): c is Campaign => !!c && Array.isArray((c as Campaign).quests);

/** Campaign: quests, sessions, threads, handouts, news (GM); revealed handouts and news (players). */
export function campaignEntries(game: GameView): SearchEntry[] {
  const c = game.campaign;
  if (!c) return [];
  const out: SearchEntry[] = [];
  if (isGmCampaign(c)) {
    const act = (id: string) => c.acts.find((x) => x.id === id)?.title || '';
    for (const q of c.quests || [])
      out.push({
        kind: 'quest',
        id: q.id,
        title: q.title || '?',
        sub: [t('Quest'), act(q.actId)].filter(Boolean).join(' · '),
        body: joinText(q.summary, ...(q.phases || []).map((p) => `${p.title}\n${p.text}`), q.rewards, q.gmNotes),
        ref: { id: q.id },
      });
    for (const s of c.sessions || [])
      out.push({
        kind: 'session',
        id: s.id,
        title: s.title ? t('Session {n} — {title}', { n: s.number, title: s.title }) : t('Session {n}', { n: s.number }),
        sub: [t('Session'), s.date].filter(Boolean).join(' · '),
        body: joinText(s.plan, s.recap),
        ref: { id: s.id },
      });
    for (const th of c.threads || []) out.push({ kind: 'thread', id: th.id, title: th.label || '?', sub: t('Plot thread'), body: clip(th.notes), ref: { id: th.id } });
    for (const h of c.handouts || []) out.push({ kind: 'handout', id: h.id, title: h.title || '?', sub: t('Handout'), body: joinText(h.body, h.gmNotes), ref: { id: h.id } });
    for (const n of c.news || []) out.push({ kind: 'news', id: n.id, title: n.headline || '?', sub: [t('News item'), n.outlet, n.dateLabel].filter(Boolean).join(' · '), body: joinText(n.body, n.gmNotes), ref: { id: n.id } });
  } else {
    for (const h of c.handouts || []) out.push({ kind: 'handout', id: h.id, title: h.title || '?', sub: t('Handout'), body: clip(h.body), ref: { id: h.id } });
    for (const n of c.news || []) out.push({ kind: 'news', id: n.id, title: n.headline || '?', sub: [t('News item'), n.outlet, n.dateLabel].filter(Boolean).join(' · '), body: clip(n.body), ref: { id: n.id } });
  }
  return out;
}

const isPlayerBoard = (r: RelationsState | PlayerRelationsView | undefined): r is PlayerRelationsView => !!r && (r as PlayerRelationsView).player === true;

/** Relationship board cards: the GM's whole board, or what was revealed to this player. */
export function boardEntries(game: GameView): SearchEntry[] {
  const r = game.relations;
  if (!r) return [];
  if (isPlayerBoard(r)) {
    return Object.values(r.nodes || {}).map((n) => ({ kind: 'relnode', id: n.id, title: n.label || '?', sub: t('Investigation board'), body: clip(n.body, 1500), ref: { id: n.id } }));
  }
  return Object.values(r.nodes || {}).map((n) => ({
    kind: 'relnode',
    id: n.id,
    title: n.label || n.refName || '?',
    sub: [t('Connections'), n.subtitle].filter(Boolean).join(' · '),
    terms: names(n.refName, n.playerLabel, ...(n.tags || [])),
    body: joinText(n.body, n.playerBody),
    ref: { id: n.id },
  }));
}

/** Notes pages this user may read (the view holds no others), trash excluded. */
export function noteEntries(game: GameView): SearchEntry[] {
  return Object.values(game.notes?.pages || {})
    .filter((p: NotePage) => p && !p.deleted)
    .map((p) => ({
      kind: 'note',
      id: p.id,
      title: p.title || t('Untitled'),
      sub: [p.scope === 'party' ? t('Party notes') : t('Private notes'), p.folder].filter(Boolean).join(' · '),
      body: clip(p.body),
      ref: { id: p.id },
    }));
}

/** Maps of the view (players: the shown map only). */
export function mapEntries(game: GameView): SearchEntry[] {
  const gm = game.me.role === 'gm';
  return Object.values(game.maps || {})
    .filter((m) => m?.id && !m.interior)
    .map((m) => ({
      kind: 'map',
      id: m.id,
      title: m.name || '?',
      sub: [t('Map'), m.folder, m.id === game.scene?.activeMapId ? t('Shown to the players') : ''].filter(Boolean).join(' · '),
      body: gm ? clip(m.description, 1500) : '',
      ref: { id: m.id },
    }));
}

const fmtTime = (ts: number) => {
  try {
    return new Date(ts).toLocaleString(getLang() === 'fr' ? 'fr-FR' : 'en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

/** Log and chat lines of the view (players: no GM-only lines, whispers only when addressed to them). */
export function logEntries(game: GameView): SearchEntry[] {
  const out: SearchEntry[] = [];
  const log: LogEntry[] = game.log || [];
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (!e?.id) continue;
    const text = logText(e).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    out.push({
      kind: 'log',
      id: e.id,
      weight: -4,
      title: text.length > 140 ? text.slice(0, 139) + '…' : text,
      sub: [e.author, fmtTime(e.ts)].filter(Boolean).join(' · '),
      body: text.length > 140 ? clip(text, 2000) : '',
      ref: { id: e.id },
    });
  }
  return out;
}

/** Everything searchable in the view, in a stable order (characters first, the log last). */
export function buildIndex(game: GameView): SearchEntry[] {
  return [
    ...actorEntries(game),
    ...(game.me.role === 'gm' ? bestiaryEntries(game) : []),
    ...campaignEntries(game),
    ...boardEntries(game),
    ...noteEntries(game),
    ...mapEntries(game),
    ...logEntries(game),
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// Fetched apart (the palette loads them on first open)
// ---------------------------------------------------------------------------------------------------------------------

/** A catalog item as data/catalog/*.json holds it (the fields the palette reads). */
export interface CatalogLike {
  id: string;
  name: string;
  nameFr?: string;
  category?: string;
  categoryFr?: string;
  source?: string;
  page?: number | string;
}

/** Entries of one catalog file; `label` names its kind (shop FILE_LABELS, an English key). */
export function catalogEntries(file: string, label: string, list: CatalogLike[]): SearchEntry[] {
  const fr = getLang() === 'fr';
  const out: SearchEntry[] = [];
  for (const it of list || []) {
    if (!it?.id || !it.name) continue;
    const title = (fr ? it.nameFr || it.name : it.name) || '?';
    const cat = (fr ? it.categoryFr || it.category : it.category) || '';
    out.push({
      kind: 'catalog',
      id: `${file}:${it.id}`,
      weight: -4,
      title,
      sub: [t('Catalog'), t(label), cat, it.source ? `${it.source}${it.page ? ' p. ' + it.page : ''}` : ''].filter(Boolean).join(' · '),
      terms: names(it.name, it.nameFr, it.category, it.categoryFr).filter((n) => n !== title),
      ref: { file, id: it.id, name: title, source: String(it.source || ''), page: String(it.page ?? '') },
    });
  }
  return out;
}

/** GM: entries of the map library (GET /api/maplib). */
export function mapLibraryEntries(list: Array<{ slug: string; name: string; nameFr?: string; tags?: string[]; description?: string }>): SearchEntry[] {
  return (list || [])
    .filter((m) => m?.slug)
    .map((m) => {
      const { title, terms } = bilingual(m);
      return { kind: 'maplib', id: m.slug, title, sub: t('Map library'), terms: [...terms, ...(m.tags || [])], body: clip(m.description, 1000), ref: { slug: m.slug } };
    });
}

/** GM: campaign documents (GET /api/docs), by file name. */
export function docEntries(list: Array<{ name: string }>): SearchEntry[] {
  return (list || [])
    .filter((d) => d?.name)
    .map((d) => ({ kind: 'doc', id: d.name, title: d.name.replace(/\.md$/i, ''), sub: t('Campaign document'), ref: { name: d.name } }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Openers (each module exports its kinds; registry.ts `searchKinds` gathers them)
// ---------------------------------------------------------------------------------------------------------------------

/** How the palette shows and opens the entries of one kind. */
export interface SearchKind {
  /** Group heading (English key, rendered with t()). Kinds sharing a group are listed together. */
  group: string;
  icon: string;
  /** Enter / click: go there. */
  open: (e: SearchEntry, game: GameView) => void;
  /** Other things to do with it (shown as buttons on the selected result; already translated labels). */
  actions?: (e: SearchEntry, game: GameView) => Array<{ label: string; run: () => void }>;
}
