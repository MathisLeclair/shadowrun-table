// Relationship board (Campaign « Connections »): node kinds, link kinds, statuses, limits and what a node's `ref`
// points to. Pure: used by the server (74-relations.ts) and the browser (client/modules/relations/).
// See docs/modules/relations.md.
import type { GameView, PartyBoard, PartyPinColor, PlayerRelationsView, PlayerTeamNode, RelLink, RelLinkKind, RelNode, RelNodeKind, RelRef, RelRefType, RelStatus, TableState } from './types.ts';

/** Marks an English UI key for tools/i18n-check.ts (translated by the client with t()). */
const tk = (s: string): string => s;

export const REL_LIMITS = {
  nodes: 600,
  links: 2000,
  label: 80,
  subtitle: 80,
  body: 20000,
  notes: 5000,
  tags: 12,
  tag: 30,
  acts: 20,
  moves: 200,
  /** Board coordinates are clamped to ± this. */
  coord: 100000,
} as const;

export interface RelNodeKindDef {
  id: RelNodeKind;
  /** UI label (English key). */
  label: string;
  icon: string;
}
export const REL_NODE_KINDS: RelNodeKindDef[] = [
  { id: 'person', label: tk('Person'), icon: '☻' },
  { id: 'org', label: tk('Organisation'), icon: '▣' },
  { id: 'place', label: tk('noun::Place'), icon: '⌂' },
  { id: 'thing', label: tk('Thing'), icon: '◆' },
  { id: 'event', label: tk('Event'), icon: '✶' },
  { id: 'quest', label: tk('Quest'), icon: '✦' },
  { id: 'thread', label: tk('Plot thread'), icon: '§' },
];
export const REL_NODE_KIND_IDS: RelNodeKind[] = REL_NODE_KINDS.map((k) => k.id);
export const nodeKindDef = (id: string): RelNodeKindDef => REL_NODE_KINDS.find((k) => k.id === id) || REL_NODE_KINDS[0];

export interface RelStatusDef {
  id: RelStatus;
  label: string;
}
export const REL_STATUSES: RelStatusDef[] = [
  { id: 'active', label: tk('Active') },
  { id: 'unknown', label: tk('Unknown') },
  { id: 'gone', label: tk('Gone') },
  { id: 'dead', label: tk('Dead') },
];
export const REL_STATUS_IDS: RelStatus[] = REL_STATUSES.map((s) => s.id);

export interface RelLinkKindDef {
  id: RelLinkKind;
  label: string;
  /** CSS colour (theme variable). */
  color: string;
  /** Default direction when the GM draws one. */
  directed: boolean;
  /** Drawn dashed. */
  dashed?: boolean;
}
export const REL_LINK_KINDS: RelLinkKindDef[] = [
  { id: 'knows', label: tk('Knows'), color: 'var(--dim)', directed: false },
  { id: 'ally', label: tk('Ally'), color: 'var(--green)', directed: false },
  { id: 'hostile', label: tk('Hostile'), color: 'var(--red)', directed: false },
  { id: 'works-for', label: tk('Works for'), color: 'var(--blue)', directed: true },
  { id: 'member-of', label: tk('Member of'), color: 'var(--cyan)', directed: true },
  { id: 'business', label: tk('Business'), color: 'var(--amber)', directed: false },
  { id: 'personal', label: tk('Personal'), color: 'var(--magenta)', directed: false },
  { id: 'owns', label: tk('Owns / controls'), color: 'var(--violet)', directed: true },
  { id: 'located-at', label: tk('Located at'), color: 'var(--faint)', directed: true },
  { id: 'secret', label: tk('Secret'), color: 'var(--magenta)', directed: false, dashed: true },
  { id: 'other', label: tk('Other'), color: 'var(--dim)', directed: false },
];
export const REL_LINK_KIND_IDS: RelLinkKind[] = REL_LINK_KINDS.map((k) => k.id);
export const linkKindDef = (id: string): RelLinkKindDef => REL_LINK_KINDS.find((k) => k.id === id) || REL_LINK_KINDS[0];

export const REL_REF_TYPES: RelRefType[] = ['actor', 'template', 'map', 'district', 'place', 'quest', 'thread', 'handout', 'news'];

/** Kind a node gets when it is added from existing data. */
export function kindForRef(type: RelRefType, game?: RefSource, id?: string): RelNodeKind {
  if (type === 'map' || type === 'district' || type === 'place') return 'place';
  if (type === 'quest') return 'quest';
  if (type === 'thread') return 'thread';
  if (type === 'handout') return 'thing';
  if (type === 'news') return 'event';
  if (type === 'actor' && game && id) {
    const a = game.actors?.[id] as { npc?: { kind?: string } } | undefined;
    if (a?.npc?.kind === 'drone' || a?.npc?.kind === 'host') return 'thing';
  }
  return 'person';
}

/** The parts of the state (or of the GM view) a ref can point to. */
export type RefSource = Pick<TableState, 'actors' | 'maps'> & {
  bestiary?: TableState['bestiary'];
  city?: { districts?: Array<{ id: string; name: string }>; places?: Array<{ id: string; name: string; mapIds?: string[]; questIds?: string[] }> } | null;
  campaign?:
    | { quests?: Array<{ id: string; title: string }>; threads?: Array<{ id: string; label: string }>; handouts?: Array<{ id: string; title: string; image?: string }>; news?: Array<{ id: string; headline: string }> }
    | GameView['campaign']
    | null;
};

export interface RefInfo {
  /** Live name of the target ('' when missing). */
  name: string;
  /** Portrait (actors, templates). */
  image: string;
  exists: boolean;
}

/** What a ref points to, read from the state or the GM view. */
export function refInfo(src: RefSource, ref: RelRef | undefined | null): RefInfo {
  const none: RefInfo = { name: '', image: '', exists: false };
  if (!ref) return none;
  switch (ref.type) {
    case 'actor': {
      const a = src.actors?.[ref.id];
      return a ? { name: a.name || '', image: a.portrait || '', exists: true } : none;
    }
    case 'template': {
      const tpl = src.bestiary?.[ref.id];
      return tpl ? { name: tpl.name || '', image: tpl.portrait || '', exists: true } : none;
    }
    case 'map': {
      const m = src.maps?.[ref.id];
      return m ? { name: m.name || '', image: '', exists: true } : none;
    }
    case 'district': {
      const d = (src.city?.districts || []).find((x) => x.id === ref.id);
      return d ? { name: d.name || '', image: '', exists: true } : none;
    }
    case 'place': {
      const pl = (src.city?.places || []).find((x) => x.id === ref.id);
      return pl ? { name: pl.name || '', image: '', exists: true } : none;
    }
    case 'quest': {
      const q = ((src.campaign as { quests?: Array<{ id: string; title: string }> })?.quests || []).find((x) => x.id === ref.id);
      return q ? { name: q.title || '', image: '', exists: true } : none;
    }
    case 'thread': {
      const th = ((src.campaign as { threads?: Array<{ id: string; label: string }> })?.threads || []).find((x) => x.id === ref.id);
      return th ? { name: th.label || '', image: '', exists: true } : none;
    }
    case 'handout': {
      const h = ((src.campaign as { handouts?: Array<{ id: string; title: string; image?: string }> })?.handouts || []).find((x) => x.id === ref.id);
      return h ? { name: h.title || '', image: h.image || '', exists: true } : none;
    }
    case 'news': {
      const nw = ((src.campaign as { news?: Array<{ id: string; headline: string }> })?.news || []).find((x) => x.id === ref.id);
      return nw ? { name: nw.headline || '', image: '', exists: true } : none;
    }
    default:
      return none;
  }
}

/** Board name of a node: its own label, else the live name of its ref, else its last known name. */
export function nodeName(src: RefSource, node: { label: string; ref?: RelRef; refName?: string }): string {
  return node.label || refInfo(src, node.ref).name || node.refName || '';
}

/** Size the board reserves for a card when looking for a free spot (cards are 190 px wide, ~52-70 px high). */
export const CARD_BOX = { w: 210, h: 84 } as const;

/**
 * Free top-left position for a new card near `at`: `at` itself when no card overlaps it, else the nearest free cell of
 * a grid spiral around it (rings of CARD_BOX steps). Deterministic.
 */
export function freeSpot(cards: Array<{ x: number; y: number }>, at: { x: number; y: number }, maxRings = 25): { x: number; y: number } {
  const taken = (x: number, y: number) => cards.some((c) => Math.abs(c.x - x) < CARD_BOX.w && Math.abs(c.y - y) < CARD_BOX.h);
  if (!taken(at.x, at.y)) return { x: Math.round(at.x), y: Math.round(at.y) };
  for (let r = 1; r <= maxRings; r++) {
    // Cells of ring r, nearest (by distance) first.
    const ring: Array<{ x: number; y: number; d: number }> = [];
    for (let i = -r; i <= r; i++) {
      for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const x = at.x + i * CARD_BOX.w;
        const y = at.y + j * CARD_BOX.h;
        ring.push({ x, y, d: Math.hypot(i * CARD_BOX.w, j * CARD_BOX.h) });
      }
    }
    ring.sort((a, b) => a.d - b.d || a.y - b.y || a.x - b.x);
    const spot = ring.find((c) => !taken(c.x, c.y));
    if (spot) return { x: Math.round(spot.x), y: Math.round(spot.y) };
  }
  return { x: Math.round(at.x), y: Math.round(at.y) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Automatic links: drawn from data the GM already keeps, never stored (#114).
// ---------------------------------------------------------------------------------------------------------------------
export type DerivedReason = 'quest-npc' | 'quest-map' | 'quest-thread' | 'place-quest' | 'place-map' | 'contact' | 'news-about' | 'news-quest';

export interface DerivedLink {
  /** Stable id: `auto:<reason>:<from>:<to>`. */
  id: string;
  from: string;
  to: string;
  reason: DerivedReason;
  directed: boolean;
  /** English UI key + params (the client translates). */
  label: { key: string; params?: Record<string, string | number> };
  /** Kind a « Make it a real link » gets. */
  kind: RelLinkKind;
}

/** Accent / case-insensitive key (as shared/contacts.ts `fold`). */
const fold = (s: unknown): string => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

type DeriveSource = RefSource & {
  campaign?: { quests?: Array<{ id: string; title: string; summary?: string; gmNotes?: string; npcs?: string[]; maps?: string[] }>; threads?: Array<{ id: string; label: string; notes?: string }> } | GameView['campaign'] | null;
};
type DeriveCard = { id: string; label: string; ref?: RelRef; refName?: string };

export const DERIVED_LABELS: Record<DerivedReason, string> = {
  'quest-npc': tk('In this quest'),
  'quest-map': tk('Takes place at'),
  'quest-thread': tk('Plot thread'),
  'place-quest': tk('Takes place at'),
  'place-map': tk('Map of the place'),
  contact: tk('Contact (C{c} / L{l})'),
  'news-about': tk('In the news'),
  'news-quest': tk('Reports on'),
};

/**
 * Links implied by the campaign data between cards on the board: a quest card and the cards of its NPCs and maps, a
 * quest and a plot thread named in its text (or naming it), a character (actor or bestiary card) and the cards of its
 * contacts (matched by name). Pairs already joined by a stored link are skipped, and each pair appears once.
 */
export function deriveLinks(src: DeriveSource, cards: DeriveCard[], links: Array<{ from: string; to: string }>): DerivedLink[] {
  const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const used = new Set(links.map((l) => pair(l.from, l.to)));
  const out: DerivedLink[] = [];
  const add = (from: string, to: string, reason: DerivedReason, kind: RelLinkKind, directed: boolean, params?: Record<string, string | number>) => {
    if (from === to) return;
    const key = pair(from, to);
    if (used.has(key)) return;
    used.add(key);
    out.push({ id: `auto:${reason}:${from}:${to}`, from, to, reason, kind, directed, label: { key: DERIVED_LABELS[reason], ...(params ? { params } : {}) } });
  };
  const byRef = new Map<string, DeriveCard>();
  for (const c of cards) if (c.ref) byRef.set(`${c.ref.type}:${c.ref.id}`, c);
  // Actor cards by the template they were spawned from (a quest lists template ids).
  const byTemplate = new Map<string, DeriveCard[]>();
  for (const c of cards) {
    if (c.ref?.type !== 'actor') continue;
    const tid = (src.actors?.[c.ref.id] as { templateId?: string } | undefined)?.templateId;
    if (!tid) continue;
    if (!byTemplate.has(tid)) byTemplate.set(tid, []);
    byTemplate.get(tid)!.push(c);
  }
  const camp = (src.campaign || {}) as { quests?: Array<{ id: string; title: string; summary?: string; gmNotes?: string; npcs?: string[]; maps?: string[] }>; threads?: Array<{ id: string; label: string; notes?: string }> };
  const threads = camp.threads || [];

  for (const q of camp.quests || []) {
    const qc = byRef.get(`quest:${q.id}`);
    if (!qc) continue;
    for (const npc of q.npcs || []) {
      const targets = [byRef.get(`template:${npc}`), byRef.get(`actor:${npc}`), ...(byTemplate.get(npc) || [])].filter(Boolean) as DeriveCard[];
      for (const c of targets) add(qc.id, c.id, 'quest-npc', 'other', false);
    }
    for (const m of q.maps || []) {
      const c = byRef.get(`map:${m}`);
      if (c) add(qc.id, c.id, 'quest-map', 'located-at', true);
    }
    const qText = fold(`${q.title} ${q.summary || ''} ${q.gmNotes || ''}`);
    const qTitle = fold(q.title);
    for (const th of threads) {
      const tc = byRef.get(`thread:${th.id}`);
      if (!tc) continue;
      const label = fold(th.label);
      const named = (label.length >= 4 && qText.includes(label)) || (qTitle.length >= 4 && fold(th.notes).includes(qTitle));
      if (named) add(qc.id, tc.id, 'quest-thread', 'other', false);
    }
  }

  // A city place card and the cards of its quests and maps.
  for (const pl of src.city?.places || []) {
    const pc = byRef.get(`place:${pl.id}`);
    if (!pc) continue;
    for (const q of pl.questIds || []) {
      const c = byRef.get(`quest:${q}`);
      if (c) add(c.id, pc.id, 'place-quest', 'located-at', true);
    }
    for (const m of pl.mapIds || []) {
      const c = byRef.get(`map:${m}`);
      if (c) add(pc.id, c.id, 'place-map', 'other', false);
    }
  }

  // A news card and the cards of the runners it is about and of its quest.
  for (const nw of (src.campaign as { news?: Array<{ id: string; questId?: string; actorIds?: string[] }> } | null | undefined)?.news || []) {
    const nc = byRef.get(`news:${nw.id}`);
    if (!nc) continue;
    for (const a of nw.actorIds || []) {
      const c = byRef.get(`actor:${a}`);
      if (c) add(nc.id, c.id, 'news-about', 'other', false);
    }
    const qc = nw.questId ? byRef.get(`quest:${nw.questId}`) : undefined;
    if (qc) add(nc.id, qc.id, 'news-quest', 'other', true);
  }

  // Contacts: cards by folded name (live name of the ref, else the label).
  const byName = new Map<string, DeriveCard[]>();
  for (const c of cards) {
    for (const n of new Set([fold(nodeName(src, c)), fold(refInfo(src, c.ref).name)])) {
      if (!n) continue;
      if (!byName.has(n)) byName.set(n, []);
      byName.get(n)!.push(c);
    }
  }
  for (const c of cards) {
    if (c.ref?.type !== 'actor' && c.ref?.type !== 'template') continue;
    const sheet = (c.ref.type === 'actor' ? src.actors?.[c.ref.id] : src.bestiary?.[c.ref.id]) as { contacts?: Array<{ name?: string; connection?: number; loyalty?: number }> } | undefined;
    for (const ct of sheet?.contacts || []) {
      const key = fold(ct?.name);
      if (!key) continue;
      for (const other of byName.get(key) || []) {
        add(c.id, other.id, 'contact', 'knows', true, { c: Number(ct.connection) || 0, l: Number(ct.loyalty) || 0 });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Finding your way: neighbourhood (focus mode) and the « Tidy up » force layout (#115).
// ---------------------------------------------------------------------------------------------------------------------

/** Ids of the cards within `depth` links of `id` (itself included). Links are followed both ways. */
export function neighbourhood(links: Array<{ from: string; to: string }>, id: string, depth: number): Set<string> {
  const adj = new Map<string, string[]>();
  for (const l of links) {
    if (!adj.has(l.from)) adj.set(l.from, []);
    if (!adj.has(l.to)) adj.set(l.to, []);
    adj.get(l.from)!.push(l.to);
    adj.get(l.to)!.push(l.from);
  }
  const seen = new Set([id]);
  let frontier = [id];
  for (let d = 0; d < depth && frontier.length; d++) {
    const next: string[] = [];
    for (const n of frontier) for (const m of adj.get(n) || []) if (!seen.has(m)) (seen.add(m), next.push(m));
    frontier = next;
  }
  return seen;
}

export interface LayoutOptions {
  /** Only these cards move (default: all); the others still push and pull. */
  movable?: Set<string>;
  iterations?: number;
  /** Ideal distance between linked card centres. */
  spacing?: number;
}

/**
 * Deterministic force layout (Fruchterman-Reingold with linear cooling and a pull toward the centre): linked cards pull
 * together, every pair pushes apart, starting from the current positions. Returns the new top-left positions of the movable cards, rounded.
 */
export function forceLayout(
  cards: Array<{ id: string; x: number; y: number }>,
  links: Array<{ from: string; to: string }>,
  { movable, iterations = 200, spacing = 240 }: LayoutOptions = {},
): Record<string, { x: number; y: number }> {
  const n = cards.length;
  if (!n) return {};
  const idx = new Map(cards.map((c, i) => [c.id, i]));
  const px = cards.map((c) => c.x + CARD_BOX.w / 2);
  const py = cards.map((c) => c.y + CARD_BOX.h / 2);
  const moves = cards.map((c) => !movable || movable.has(c.id));
  // Cards on the same spot are spread on a small circle first (by index: deterministic).
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (Math.abs(px[i] - px[j]) < 1 && Math.abs(py[i] - py[j]) < 1 && moves[i]) {
        px[i] += Math.cos(i * 2.399) * 40;
        py[i] += Math.sin(i * 2.399) * 40;
      }
    }
  }
  const edges = links.map((l) => [idx.get(l.from), idx.get(l.to)]).filter((e): e is [number, number] => e[0] !== undefined && e[1] !== undefined && e[0] !== e[1]);
  const k = spacing;
  // A start much wider than the result should be (a board spread by hand, a previous layout) is shrunk first.
  {
    const ids = [...Array(n).keys()].filter((i) => moves[i]);
    if (ids.length > 1) {
      const xs = ids.map((i) => px[i]);
      const ys = ids.map((i) => py[i]);
      const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      const target = spacing * Math.sqrt(ids.length) * 1.2;
      if (size > target) {
        const mx = xs.reduce((a, b) => a + b, 0) / ids.length;
        const my = ys.reduce((a, b) => a + b, 0) / ids.length;
        const f = target / size;
        for (const i of ids) {
          px[i] = mx + (px[i] - mx) * f;
          py[i] = my + (py[i] - my) * f;
        }
      }
    }
  }
  // Centre of the cards: everything is pulled toward it (gravity), so groups without links do not drift away.
  const cx0 = px.reduce((a, b) => a + b, 0) / n;
  const cy0 = py.reduce((a, b) => a + b, 0) / n;
  const gravity = 0.6;
  const t0 = spacing / 2;
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  for (let it = 0; it < iterations; it++) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let ex = px[i] - px[j];
        let ey = py[i] - py[j];
        let d2 = ex * ex + ey * ey;
        if (d2 < 1) {
          ex = ((i - j) % 3) + 0.5;
          ey = 1;
          d2 = ex * ex + ey * ey;
        }
        const d = Math.sqrt(d2);
        // Cards are wide: push harder sideways when they overlap.
        const f = (k * k) / d;
        const fx = (ex / d) * f;
        const fy = (ey / d) * f;
        dx[i] += fx;
        dy[i] += fy;
        dx[j] -= fx;
        dy[j] -= fy;
      }
    }
    for (const [a, b] of edges) {
      const ex = px[a] - px[b];
      const ey = py[a] - py[b];
      const d = Math.sqrt(ex * ex + ey * ey) || 1;
      const f = (d * d) / k;
      const fx = (ex / d) * f;
      const fy = (ey / d) * f;
      dx[a] -= fx;
      dy[a] -= fy;
      dx[b] += fx;
      dy[b] += fy;
    }
    for (let i = 0; i < n; i++) {
      const gx = px[i] - cx0;
      const gy = py[i] - cy0;
      const gd = Math.sqrt(gx * gx + gy * gy);
      if (gd > 0) {
        dx[i] -= (gx / gd) * ((gravity * gd * gd) / k);
        dy[i] -= (gy / gd) * ((gravity * gd * gd) / k);
      }
    }
    // Linear cooling: big moves first, then small adjustments.
    const temp = Math.max(1, t0 * (1 - it / iterations));
    for (let i = 0; i < n; i++) {
      if (!moves[i]) continue;
      const d = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]) || 1;
      const step = Math.min(d, temp);
      px[i] += (dx[i] / d) * step;
      py[i] += (dy[i] / d) * step;
    }
  }
  // Cards are wide boxes, not points: push apart the ones still overlapping, along the axis that overlaps least.
  for (let pass = 0; pass < 40; pass++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (!moves[i] && !moves[j]) continue;
        const ox = CARD_BOX.w - Math.abs(px[i] - px[j]);
        const oy = CARD_BOX.h - Math.abs(py[i] - py[j]);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        const share = moves[i] && moves[j] ? 0.5 : 1;
        if (ox / CARD_BOX.w < oy / CARD_BOX.h) {
          const s = (px[i] < px[j] || (px[i] === px[j] && i < j) ? -1 : 1) * ox * share;
          if (moves[i]) px[i] += s;
          if (moves[j]) px[j] -= s;
        } else {
          const s = (py[i] < py[j] || (py[i] === py[j] && i < j) ? -1 : 1) * oy * share;
          if (moves[i]) py[i] += s;
          if (moves[j]) py[j] -= s;
        }
      }
    }
    if (!moved) break;
  }
  const out: Record<string, { x: number; y: number }> = {};
  cards.forEach((c, i) => {
    if (moves[i]) out[c.id] = { x: Math.round(px[i] - CARD_BOX.w / 2), y: Math.round(py[i] - CARD_BOX.h / 2) };
  });
  return out;
}

/** Does a card match a search (name, subtitle, tags; accent / case-insensitive)? */
export function cardMatches(name: string, card: { subtitle?: string; tags?: string[] }, needle: string): boolean {
  const q = fold(needle);
  if (!q) return true;
  return fold(`${name} ${card.subtitle || ''} ${(card.tags || []).join(' ')}`).includes(q);
}

// ---------------------------------------------------------------------------------------------------------------------
// Player reveals (#116)
// ---------------------------------------------------------------------------------------------------------------------
export const REL_PLAYER_LIMITS = { label: 80, body: 5000, partyNodes: 300, partyLinks: 1000, note: 2000 } as const;

export const PARTY_COLORS: PartyPinColor[] = ['amber', 'cyan', 'magenta', 'green', 'violet'];

const revealedFor = (to: 'all' | string[] | undefined, userId: string): boolean => to === 'all' || (Array.isArray(to) && to.includes(userId));

/**
 * The investigation board of one player: the cards revealed to them (player name, what they know, the image only when
 * revealed, never the GM notes, subtitle, tags, acts or what the card points to), and the links revealed to them whose
 * two ends they see. Used by the server filter and by the GM's « player view » preview.
 */
export function playerRelations(
  src: RefSource,
  rel: { nodes: Record<string, RelNodeLike>; links: Record<string, RelLinkLike>; party?: PartyBoard; settings?: { partyBoard?: boolean } },
  userId: string,
): PlayerRelationsView {
  const nodes: PlayerRelationsView['nodes'] = {};
  for (const n of Object.values(rel.nodes || {})) {
    if (!revealedFor(n.revealedTo, userId)) continue;
    nodes[n.id] = {
      id: n.id,
      kind: n.kind,
      label: n.playerLabel || nodeName(src, n),
      body: n.playerBody || '',
      image: n.revealImage ? n.image || refInfo(src, n.ref).image : '',
      status: n.status,
      x: rel.party?.positions?.[n.id]?.x ?? n.x,
      y: rel.party?.positions?.[n.id]?.y ?? n.y,
      revealedAt: n.revealedAt || n.ts || 0,
    };
  }
  const links: PlayerRelationsView['links'] = {};
  for (const l of Object.values(rel.links || {})) {
    if (!revealedFor(l.revealedTo, userId) || !nodes[l.from] || !nodes[l.to]) continue;
    links[l.id] = { id: l.id, from: l.from, to: l.to, kind: l.kind, label: l.playerLabel || l.label || '', directed: l.directed, revealedAt: l.revealedAt || l.ts || 0 };
  }
  // The party layer: every pin; a party link only when this player sees both of its ends.
  const pins = { ...(rel.party?.nodes || {}) };
  const team = teamActorIds(src);
  const seen = (id: string) => !!pins[id] || !!nodes[id] || team.has(id);
  const partyLinks: PlayerRelationsView['party']['links'] = {};
  for (const l of Object.values(rel.party?.links || {})) if (seen(l.from) && seen(l.to)) partyLinks[l.id] = { ...l };
  // The party's notes, on the revealed cards this player sees.
  const teamNotes: PlayerRelationsView['party']['teamNotes'] = {};
  for (const [id, note] of Object.entries(rel.party?.teamNotes || {})) if (nodes[id] && note?.text) teamNotes[id] = { ...note };
  return { player: true, nodes, links, party: { nodes: pins, links: partyLinks, teamNotes }, team: teamNodes(src, rel.party), partyBoard: rel.settings?.partyBoard !== false };
}

type RelNodeLike = Pick<RelNode, 'id' | 'kind' | 'label' | 'ref' | 'refName' | 'image' | 'status' | 'x' | 'y' | 'ts' | 'revealedTo' | 'revealedAt' | 'playerLabel' | 'playerBody' | 'revealImage'>;
type RelLinkLike = Pick<RelLink, 'id' | 'from' | 'to' | 'kind' | 'label' | 'directed' | 'ts' | 'revealedTo' | 'revealedAt' | 'playerLabel'>;

/** Board id of a runner of the team. */
export const TEAM_PREFIX = 'team:';
export const teamNodeId = (actorId: string): string => TEAM_PREFIX + actorId;

/** Board ids of the team: every PC not retired (`team:<actorId>`). */
export function teamActorIds(src: Pick<RefSource, 'actors'>): Set<string> {
  const out = new Set<string>();
  for (const a of Object.values(src.actors || {})) {
    const pc = a as { id?: string; type?: string; retired?: boolean } | undefined;
    if (pc?.id && pc.type === 'pc' && !pc.retired) out.add(teamNodeId(pc.id));
  }
  return out;
}

/** The runners on the investigation board: where the party put them, else a row above the cards. */
export function teamNodes(src: Pick<RefSource, 'actors'>, party: Pick<PartyBoard, 'positions'> | undefined): Record<string, PlayerTeamNode> {
  const out: Record<string, PlayerTeamNode> = {};
  let i = 0;
  for (const id of teamActorIds(src)) {
    const a = src.actors?.[id.slice(TEAM_PREFIX.length)] as { id: string; name?: string; portrait?: string; color?: string };
    const at = party?.positions?.[id];
    out[id] = { id, actorId: a.id, name: a.name || '', image: a.portrait || '', color: a.color || '', x: at?.x ?? i * CARD_BOX.w, y: at?.y ?? -220 };
    i++;
  }
  return out;
}

/** Is this view a player's board (not the GM's state)? */
export const isPlayerRelations = (v: unknown): v is PlayerRelationsView => !!v && (v as PlayerRelationsView).player === true;

/** Reveal state of a card or link for the GM's badges. */
export function revealState(to: 'all' | string[] | undefined): 'all' | 'some' | 'none' {
  if (to === 'all') return 'all';
  return Array.isArray(to) && to.length ? 'some' : 'none';
}
