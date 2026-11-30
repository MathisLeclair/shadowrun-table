// Relationship board (Campaign « Connections »): node kinds, link kinds, statuses, limits and what a node's `ref`
// points to. Pure: used by the server (74-relations.ts) and the browser (client/modules/relations/).
// See docs/modules/relations.md.
import type { GameView, RelLinkKind, RelNodeKind, RelRef, RelRefType, RelStatus, TableState } from './types.ts';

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
  { id: 'place', label: tk('Place'), icon: '⌂' },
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

export const REL_REF_TYPES: RelRefType[] = ['actor', 'template', 'map', 'district', 'quest', 'thread'];

/** Kind a node gets when it is added from existing data. */
export function kindForRef(type: RelRefType, game?: RefSource, id?: string): RelNodeKind {
  if (type === 'map' || type === 'district') return 'place';
  if (type === 'quest') return 'quest';
  if (type === 'thread') return 'thread';
  if (type === 'actor' && game && id) {
    const a = game.actors?.[id] as { npc?: { kind?: string } } | undefined;
    if (a?.npc?.kind === 'drone' || a?.npc?.kind === 'host') return 'thing';
  }
  return 'person';
}

/** The parts of the state (or of the GM view) a ref can point to. */
export type RefSource = Pick<TableState, 'actors' | 'maps'> & {
  bestiary?: TableState['bestiary'];
  city?: { districts?: Array<{ id: string; name: string }> } | null;
  campaign?: { quests?: Array<{ id: string; title: string }>; threads?: Array<{ id: string; label: string }> } | GameView['campaign'] | null;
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
    case 'quest': {
      const q = ((src.campaign as { quests?: Array<{ id: string; title: string }> })?.quests || []).find((x) => x.id === ref.id);
      return q ? { name: q.title || '', image: '', exists: true } : none;
    }
    case 'thread': {
      const th = ((src.campaign as { threads?: Array<{ id: string; label: string }> })?.threads || []).find((x) => x.id === ref.id);
      return th ? { name: th.label || '', image: '', exists: true } : none;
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
export type DerivedReason = 'quest-npc' | 'quest-map' | 'quest-thread' | 'contact';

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
  contact: tk('Contact (C{c} / L{l})'),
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
