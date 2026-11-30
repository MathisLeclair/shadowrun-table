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
