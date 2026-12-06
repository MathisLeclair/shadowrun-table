// Storylines (docs/modules/storylines.md): the active storyline is `state.campaign` + `state.relations`; the others wait
// whole in `state.storylines.stored`. Switching swaps them. Pure state helpers, used by 70-campaign (actions, views),
// 71-questpacks (import into a new storyline) and the modules that check quest ids (72-city).
import type {
  Campaign, GmStorylinesView, PlayerPastStoryline, PlayerStorylinesView, RelationsState, StoredStoryline, StorylineMeta, StorylinesState,
  TableState, Timestamp, UserId,
} from '../../shared/types.ts';

export const STORYLINE_LIMITS = { count: 30, title: 80, summary: 2000 };
/** Id of the storyline a table gets on its first start (the campaign it had: Project Lazarus, the pack's seed…). */
export const FIRST_STORYLINE = 'sl-main';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').slice(0, max);

export function emptyCampaign(): Campaign {
  return { acts: [], quests: [], sessions: [], threads: [], handouts: [], news: [], playerRecap: '', notes: '', currentActId: null, _seed: { hashes: {}, deleted: [] } };
}
/** An empty board; `like` gives its settings (the GM's choices carry over). */
export function emptyRelations(like?: Partial<RelationsState> | null): RelationsState {
  const s = isObj(like?.settings) ? like.settings : null;
  return {
    nodes: {},
    links: {},
    party: { nodes: {}, links: {}, positions: {}, teamNotes: {} },
    settings: { autoLinks: s?.autoLinks !== false, partyBoard: s?.partyBoard !== false },
  };
}

export function cleanStorylineTitle(v: unknown): string {
  return text(v, STORYLINE_LIMITS.title).replace(/\s+/g, ' ').trim();
}

/**
 * `state.storylines`, created on a table's first start (one storyline: the campaign it has, titled `firstTitle`) and
 * sanitized: unique ids, an active one that exists, a stored campaign and board for every other one.
 */
export function ensureStorylines(state: TableState, firstTitle: string, now: Timestamp = Date.now()): StorylinesState {
  const raw = isObj(state.storylines) ? (state.storylines as unknown as Record<string, unknown>) : null;
  const seen = new Set<string>();
  const list: StorylineMeta[] = [];
  for (const m of Array.isArray(raw?.list) ? raw.list : []) {
    if (!isObj(m)) continue;
    const id = text(m.id, 60).trim();
    if (!id || seen.has(id) || list.length >= STORYLINE_LIMITS.count) continue;
    seen.add(id);
    list.push({
      id,
      title: cleanStorylineTitle(m.title) || id,
      summary: text(m.summary, STORYLINE_LIMITS.summary),
      status: m.status === 'finished' ? 'finished' : 'ongoing',
      createdAt: Number(m.createdAt) || now,
    });
  }
  const fresh = !list.length;
  if (fresh) list.push({ id: FIRST_STORYLINE, title: cleanStorylineTitle(firstTitle) || 'Campaign', summary: '', status: 'ongoing', createdAt: now });
  const activeId = typeof raw?.activeId === 'string' && seen.has(raw.activeId) ? raw.activeId : list[0].id;
  const storedRaw = isObj(raw?.stored) ? raw.stored : {};
  const stored: Record<string, StoredStoryline> = {};
  for (const m of list) {
    if (m.id === activeId) continue;
    const s = storedRaw[m.id];
    stored[m.id] = {
      campaign: isObj(s) && isObj(s.campaign) ? (s.campaign as unknown as Campaign) : emptyCampaign(),
      relations: isObj(s) && isObj(s.relations) ? (s.relations as unknown as RelationsState) : emptyRelations(state.relations),
    };
  }
  const seededId = fresh ? FIRST_STORYLINE : typeof raw?.seededId === 'string' && seen.has(raw.seededId) ? raw.seededId : null;
  return (state.storylines = { activeId, list, stored, seededId });
}

/** The campaign of a storyline, wherever it is (the live one for the active storyline), or null. */
export function campaignOfStoryline(state: TableState, id: string | null): Campaign | null {
  if (!id || !state.storylines) return null;
  if (id === state.storylines.activeId) return state.campaign || null;
  return state.storylines.stored[id]?.campaign || null;
}

/**
 * Make `id` the active storyline: the current campaign and board are put away whole, `id`'s come back. The caller then
 * normalizes the new `state.campaign` / `state.relations`.
 */
export function swapStoryline(state: TableState, id: string): void {
  const sl = state.storylines;
  if (id === sl.activeId) return;
  const next = sl.stored[id];
  if (!next) throw new Error(`storyline ${id} not stored`);
  sl.stored[sl.activeId] = { campaign: state.campaign, relations: state.relations };
  delete sl.stored[id];
  state.campaign = next.campaign;
  state.relations = next.relations;
  sl.activeId = id;
}

/** Quest ids of every storyline (links from the city or a run's history stay valid while their storyline is put away). */
export function allQuestIds(state: TableState): Set<string> {
  const out = new Set((state.campaign?.quests || []).map((q) => q.id));
  for (const s of Object.values(state.storylines?.stored || {})) for (const q of s?.campaign?.quests || []) out.add(q.id);
  return out;
}

/** The GM's view: the list with sizes, never the stored data (it would be cloned for every broadcast). */
export function gmStorylinesView(state: TableState): GmStorylinesView {
  const sl = state.storylines;
  return {
    activeId: sl.activeId,
    seededId: sl.seededId,
    list: sl.list.map((m) => {
      const c = campaignOfStoryline(state, m.id);
      return { ...m, counts: { acts: c?.acts?.length || 0, quests: c?.quests?.length || 0, sessions: c?.sessions?.length || 0, handouts: c?.handouts?.length || 0 } };
    }),
  };
}

const revealedTo = (r: unknown, user: UserId): boolean => r === 'all' || (Array.isArray(r) && r.includes(user));

/**
 * A player's view: the active storyline's title, and what they received in the others (handouts, news, the recap), so
 * clues of a finished storyline stay in their files without mixing with the new one's. `playerNews` shapes a news item.
 */
export function playerStorylinesView(state: TableState, user: UserId, playerNews: (n: Campaign['news'][number]) => PlayerPastStoryline['news'][number]): PlayerStorylinesView {
  const sl = state.storylines;
  const past: PlayerPastStoryline[] = [];
  for (const m of [...sl.list].sort((a, b) => b.createdAt - a.createdAt)) {
    if (m.id === sl.activeId) continue;
    const c = sl.stored[m.id]?.campaign;
    if (!c) continue;
    const handouts = (c.handouts || [])
      .filter((h) => revealedTo(h.revealedTo, user))
      .map((h) => ({ id: h.id, title: h.title, body: h.body, image: h.image || '', ts: h.ts, revealedAt: h.revealedAt || h.ts, toAll: h.revealedTo === 'all' }));
    const news = (c.news || []).filter((n) => revealedTo(n.revealedTo, user)).map(playerNews);
    const playerRecap = c.playerRecap || '';
    if (handouts.length || news.length || playerRecap.trim()) past.push({ id: m.id, title: m.title, status: m.status, handouts, news, playerRecap });
  }
  const active = sl.list.find((m) => m.id === sl.activeId);
  return { activeId: sl.activeId, title: active?.title || '', past };
}
