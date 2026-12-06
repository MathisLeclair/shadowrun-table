// Relationship board (Campaign « Connections »): cards for people, organisations, places, things, events, quests and
// plot threads, and the links between them. A card may stand for existing data (actor, bestiary template, map, city
// district, quest, thread: `ref`), whose live name and portrait the board shows. The GM reveals cards and links to
// players, who receive only those (`playerRelations`: their investigation board in Dossiers).
// See docs/modules/relations.md and docs/design/relations.md.
import type { ActionContext, PartyFileRef, PartyLink, PartyNode, RelLink, RelNode, RelRef, RelRefType, RelationsState, ServerModule, TableState, UserId } from '../../shared/types.ts';
import { deepClone } from '../../shared/util.ts';
import { errorBody } from '../lib/i18n.ts';
import {
  PARTY_COLORS, teamActorIds, REL_LIMITS as L, REL_LINK_KIND_IDS, REL_NODE_KIND_IDS, REL_PLAYER_LIMITS as PL, REL_REF_TYPES, REL_STATUS_IDS, forceLayout, freeSpot, kindForRef, linkKindDef, playerRelations, refInfo,
} from '../../shared/relations.ts';

type Raw = Record<string, unknown>;

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
const str = (v: unknown, max: number): string => (v === undefined || v === null ? '' : String(v)).slice(0, max);
const line = (v: unknown, max: number): string => str(v, max * 2).replace(/\s+/g, ' ').trim().slice(0, max);
const cleanId = (v: unknown): string => str(v, 80).trim().replace(/[^\w.\-:]/g, '_');
const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
function coord(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(-L.coord, Math.min(L.coord, n)) * 10) / 10;
}
function imageUrl(v: unknown): string {
  const s = str(v, 500).trim();
  if (!s) return '';
  // /uploads/… (legacy table), /t/<slug>/uploads/… (every other table), imported assets, or a web image.
  return /^((\/t\/[a-z0-9-]+)?\/(uploads|assets)\/|https?:\/\/)/.test(s) && !/["'<>\s]/.test(s) ? s : '';
}
function tagList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const tag = line(x, L.tag);
    if (tag && !out.some((o) => o.toLowerCase() === tag.toLowerCase())) out.push(tag);
    if (out.length >= L.tags) break;
  }
  return out;
}
function idList(v: unknown, max: number): string[] {
  return Array.isArray(v) ? [...new Set(v.map(cleanId).filter(Boolean))].slice(0, max) : [];
}

const revealList = (v: unknown): 'all' | UserId[] => (v === 'all' ? 'all' : Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);
/** Players of the table (state.users holds players only; the GM has no user entry). */
const playerIds = (state: TableState): UserId[] => Object.keys(state.users || {});

export function ensureRelations(state: TableState): RelationsState {
  const r = (state.relations = isObj(state.relations) ? state.relations : ({} as RelationsState));
  r.nodes = isObj(r.nodes) ? r.nodes : {};
  r.links = isObj(r.links) ? r.links : {};
  r.settings = isObj(r.settings) ? r.settings : { autoLinks: true, partyBoard: true };
  r.settings.autoLinks = r.settings.autoLinks !== false;
  r.settings.partyBoard = r.settings.partyBoard !== false;
  const party = (r.party = isObj(r.party) ? r.party : { nodes: {}, links: {}, positions: {}, teamNotes: {} });
  party.nodes = isObj(party.nodes) ? party.nodes : {};
  party.links = isObj(party.links) ? party.links : {};
  party.positions = isObj(party.positions) ? party.positions : {};
  party.teamNotes = isObj(party.teamNotes) ? party.teamNotes : {};
  // The runners of the team (`team:<actorId>`) are on the board too: party links and positions may point at them.
  const team = teamActorIds(state);
  const exists = (id: string) => !!party.nodes[id] || !!r.nodes[id] || team.has(id);
  for (const [id, l] of Object.entries(party.links)) if (!l || !exists(l.from) || !exists(l.to)) delete party.links[id];
  for (const id of Object.keys(party.positions)) if (!r.nodes[id] && !team.has(id)) delete party.positions[id];
  for (const id of Object.keys(party.teamNotes)) if (!r.nodes[id]) delete party.teamNotes[id];
  // Links whose ends are gone (hand-edited state) are dropped; reveal fields get their defaults (boards made before #116).
  for (const [id, l] of Object.entries(r.links)) {
    if (!l || !r.nodes[l.from] || !r.nodes[l.to]) delete r.links[id];
    else {
      l.revealedTo = revealList(l.revealedTo);
      if (typeof l.playerLabel !== 'string') l.playerLabel = '';
    }
  }
  for (const n of Object.values(r.nodes)) {
    if (!n) continue;
    n.revealedTo = revealList(n.revealedTo);
    if (typeof n.playerLabel !== 'string') n.playerLabel = '';
    if (typeof n.playerBody !== 'string') n.playerBody = '';
    n.revealImage = !!n.revealImage;
  }
  return r;
}

/** The slice, with `refName` refreshed (every action goes through here). */
function slice(ctx: ActionContext): RelationsState {
  const r = ensureRelations(ctx.state);
  refreshRefNames(ctx.state);
  return r;
}

function getNode(ctx: ActionContext, nodeId: unknown): RelNode {
  const n = ensureRelations(ctx.state).nodes[String(nodeId ?? '')];
  if (!n) return ctx.fail('Card not found');
  return n;
}
/** The slice for a party action: refused when the GM turned the party board off (players only). */
function partySlice(ctx: ActionContext): RelationsState {
  const r = ensureRelations(ctx.state);
  if (!ctx.isGM && !r.settings.partyBoard) ctx.fail('The GM has locked the investigation board');
  return r;
}
/** The card is revealed to the acting player (the GM sees all). */
function canSee(ctx: ActionContext, n: RelNode | undefined): boolean {
  if (!n) return false;
  return ctx.isGM || n.revealedTo === 'all' || n.revealedTo.includes(ctx.user.id);
}
/** A handout / news item `{ type, id }` revealed to the acting player (any for the GM), with its title; else fails. */
function visibleFile(ctx: ActionContext, v: unknown): { ref: PartyFileRef; title: string } {
  if (!isObj(v) || (v.type !== 'handout' && v.type !== 'news')) return ctx.fail('Invalid reference');
  const id = str(v.id, 80);
  const c = ctx.state.campaign;
  const item = v.type === 'handout' ? (c?.handouts || []).find((h) => h.id === id) : (c?.news || []).find((nw) => nw.id === id);
  const to = item?.revealedTo;
  if (!item || !(ctx.isGM || to === 'all' || (Array.isArray(to) && to.includes(ctx.user.id)))) return ctx.fail('Card not found');
  return { ref: { type: v.type, id }, title: 'title' in item ? item.title : item.headline };
}
function ownPin(ctx: ActionContext, nodeId: unknown): PartyNode {
  const r = partySlice(ctx);
  const n = r.party.nodes[String(nodeId ?? '')];
  if (!n) return ctx.fail('Card not found');
  if (!ctx.isGM && n.createdBy !== ctx.user.id) ctx.fail('Only its author can change this card');
  return n;
}
function ownPartyLink(ctx: ActionContext, linkId: unknown): PartyLink {
  const r = partySlice(ctx);
  const l = r.party.links[String(linkId ?? '')];
  if (!l) return ctx.fail('Link not found');
  if (!ctx.isGM && l.createdBy !== ctx.user.id) ctx.fail('Only its author can change this link');
  return l;
}

function getLink(ctx: ActionContext, linkId: unknown): RelLink {
  const l = ensureRelations(ctx.state).links[String(linkId ?? '')];
  if (!l) return ctx.fail('Link not found');
  return l;
}

/** Validated ref, or undefined (none given). Fails when the target does not exist. */
function parseRef(ctx: ActionContext, v: unknown): RelRef | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (!isObj(v) || !oneOf(REL_REF_TYPES, v.type)) return ctx.fail('Invalid reference');
  const ref: RelRef = { type: v.type, id: str(v.id, 120) };
  if (!ref.id || !refInfo(ctx.state, ref).exists) return ctx.fail('What this card points to no longer exists');
  return ref;
}

/** Applies the editable fields of a payload to a node (only the fields present). */
function applyNodeFields(n: RelNode, p: Raw, state: TableState): void {
  if (p.kind !== undefined && oneOf(REL_NODE_KIND_IDS, p.kind)) n.kind = p.kind;
  if (p.label !== undefined) n.label = line(p.label, L.label);
  if (p.subtitle !== undefined) n.subtitle = line(p.subtitle, L.subtitle);
  if (p.body !== undefined) n.body = str(p.body, L.body);
  if (p.image !== undefined) n.image = imageUrl(p.image);
  if (p.status !== undefined && oneOf(REL_STATUS_IDS, p.status)) n.status = p.status;
  if (p.tags !== undefined) n.tags = tagList(p.tags);
  if (p.playerLabel !== undefined) n.playerLabel = line(p.playerLabel, PL.label);
  if (p.playerBody !== undefined) n.playerBody = str(p.playerBody, PL.body);
  if (p.revealImage !== undefined) n.revealImage = !!p.revealImage;
  if (p.actIds !== undefined) {
    const acts = new Set((state.campaign?.acts || []).map((a) => a.id));
    n.actIds = idList(p.actIds, L.acts).filter((id) => acts.has(id));
  }
}

function applyLinkFields(l: RelLink, p: Raw): void {
  if (p.kind !== undefined && oneOf(REL_LINK_KIND_IDS, p.kind)) l.kind = p.kind;
  if (p.label !== undefined) l.label = line(p.label, L.label);
  if (p.directed !== undefined) l.directed = !!p.directed;
  if (p.notes !== undefined) l.notes = str(p.notes, L.notes);
  if (p.playerLabel !== undefined) l.playerLabel = line(p.playerLabel, PL.label);
}

/** Adds `to` ('all' or user ids) to an item's reveal list; returns the players who see it now and did not before. */
function addReveal(item: { revealedTo: 'all' | UserId[]; revealedAt?: number }, to: 'all' | UserId[], players: UserId[], now: number): UserId[] {
  if (item.revealedTo === 'all') return [];
  const before = item.revealedTo;
  const fresh = (to === 'all' ? players : to).filter((id) => !before.includes(id));
  item.revealedTo = to === 'all' ? 'all' : [...before, ...fresh];
  if (fresh.length || to === 'all') item.revealedAt = now;
  return fresh;
}

/** Keeps `refName` in step with the live name, so a deleted target still shows its last name. */
function refreshRefNames(state: TableState): void {
  const r = ensureRelations(state);
  for (const n of Object.values(r.nodes)) {
    if (!n.ref) continue;
    const info = refInfo(state, n.ref);
    if (info.exists && info.name && info.name !== n.refName) n.refName = info.name;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Import / export (#118): the board as JSON, merged by id. Shared by `relations/import`, tools/relations-import.ts
// (a stopped table's state file) and the GM assistant's propose_relations.
// ---------------------------------------------------------------------------------------------------------------------

/** One card of a board file. `ref` may name its target instead of giving its id: { type?, name }. */
export interface BoardFileNode {
  id?: string;
  kind?: string;
  ref?: { type?: string; id?: string; name?: string };
  label?: string;
  subtitle?: string;
  body?: string;
  image?: string;
  status?: string;
  tags?: string[];
  actIds?: string[];
  /** Act titles (or their start, « Acte 2 »), instead of ids. */
  acts?: string[];
  x?: number;
  y?: number;
  playerLabel?: string;
  playerBody?: string;
  revealImage?: boolean;
}
export interface BoardFileLink {
  id?: string;
  /** Card ids of the file (or of the board). */
  from?: string;
  to?: string;
  kind?: string;
  label?: string;
  directed?: boolean;
  notes?: string;
  playerLabel?: string;
}
export interface BoardFile {
  version?: number;
  nodes?: BoardFileNode[];
  links?: BoardFileLink[];
}
export interface ImportReport {
  added: number;
  updated: number;
  linksAdded: number;
  linksUpdated: number;
  /** Cards whose `ref` matched nothing: imported as free cards. */
  unresolved: string[];
  /** Entries left out, with the reason. */
  skipped: string[];
  /** File id → board id. */
  ids: Record<string, string>;
}

const fold = (s: unknown): string => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Finds what a { type?, name } points to, by name (accent / case-insensitive); actors before bestiary templates. */
export function resolveRefByName(state: TableState, ref: { type?: string; name?: string }): RelRef | null {
  const key = fold(ref.name);
  if (!key) return null;
  const types: RelRefType[] = oneOf(REL_REF_TYPES, ref.type) ? [ref.type] : ['actor', 'template', 'map', 'district', 'place', 'quest', 'thread', 'handout', 'news'];
  for (const type of types) {
    let hit: string | undefined;
    if (type === 'actor') {
      const list = Object.values(state.actors || {}).filter((a) => a && fold(a.name) === key);
      hit = (list.find((a) => a.type === 'npc' && !a.templateId) || list.find((a) => a.type === 'pc') || list[0])?.id;
    } else if (type === 'template') hit = Object.entries(state.bestiary || {}).find(([, t]) => t && fold(t.name) === key)?.[0];
    else if (type === 'map') hit = Object.values(state.maps || {}).find((m) => m && fold(m.name) === key)?.id;
    else if (type === 'district') hit = (state.city?.districts || []).find((d) => fold(d.name) === key || d.id === ref.name)?.id;
    else if (type === 'place') hit = (state.city?.places || []).find((pl) => fold(pl.name) === key)?.id;
    else if (type === 'quest') hit = (state.campaign?.quests || []).find((q) => fold(q.title) === key)?.id;
    else if (type === 'thread') hit = (state.campaign?.threads || []).find((t) => fold(t.label) === key)?.id;
    else if (type === 'handout') hit = (state.campaign?.handouts || []).find((h) => fold(h.title) === key)?.id;
    else if (type === 'news') hit = (state.campaign?.news || []).find((nw) => fold(nw.headline) === key)?.id;
    if (hit) return { type, id: hit };
  }
  return null;
}

/** Act ids from titles: exact (folded) title, else the act whose title starts with it (« Acte 2 »). */
function actsByTitle(state: TableState, titles: unknown): string[] {
  if (!Array.isArray(titles)) return [];
  const acts = state.campaign?.acts || [];
  const out: string[] = [];
  for (const t of titles) {
    const k = fold(t);
    if (!k) continue;
    const a = acts.find((x) => fold(x.title) === k) || acts.find((x) => fold(x.title).startsWith(k));
    if (a && !out.includes(a.id)) out.push(a.id);
  }
  return out;
}

/**
 * Merges a board file into the state: cards by id (or by ref: a card standing for the same data is updated), links
 * by id (or by same ends and kind, so a re-import does not duplicate). Reveals are never imported. New cards without a
 * position are laid out next to the cards they link to. Throws on a malformed file; skips (and reports) bad entries.
 */
export function importBoard(state: TableState, raw: unknown, { uid, now }: { uid: (prefix: string) => string; now: number }): ImportReport {
  if (!isObj(raw)) throw new Error('Invalid board file');
  const file = raw as BoardFile;
  const r = ensureRelations(state);
  refreshRefNames(state);
  const report: ImportReport = { added: 0, updated: 0, linksAdded: 0, linksUpdated: 0, unresolved: [], skipped: [], ids: {} };
  const fresh: string[] = [];
  const nodes = Array.isArray(file.nodes) ? file.nodes.slice(0, L.nodes) : [];
  for (const rn of nodes) {
    if (!isObj(rn)) continue;
    const fileId = cleanId(rn.id);
    let ref: RelRef | undefined;
    if (isObj(rn.ref)) {
      const t = rn.ref.type;
      const byId = oneOf(REL_REF_TYPES, t) && rn.ref.id ? { type: t, id: str(rn.ref.id, 120) } : null;
      ref = (byId && refInfo(state, byId).exists ? byId : resolveRefByName(state, rn.ref as { type?: string; name?: string })) || undefined;
      if (!ref) report.unresolved.push(str(rn.ref.name || rn.label || rn.ref.id, 80));
    }
    // The card to update: same id, else the card standing for the same data.
    let n = fileId ? r.nodes[fileId] : undefined;
    if (!n && ref) n = Object.values(r.nodes).find((x) => x.ref && x.ref.type === ref!.type && x.ref.id === ref!.id);
    const fields: Raw = { ...rn };
    delete fields.revealedTo;
    if (Array.isArray(rn.acts)) fields.actIds = [...new Set([...(Array.isArray(rn.actIds) ? rn.actIds : []), ...actsByTitle(state, rn.acts)])];
    if (!ref && isObj(rn.ref) && !rn.label) fields.label = rn.ref.name;
    if (n) {
      applyNodeFields(n, fields, state);
      if (typeof rn.x === 'number' && typeof rn.y === 'number') {
        n.x = coord(rn.x);
        n.y = coord(rn.y);
      }
      report.updated++;
    } else {
      if (Object.keys(r.nodes).length >= L.nodes) {
        report.skipped.push(`${str(rn.label || fileId, 60)}: the board is full`);
        continue;
      }
      const id = fileId && !r.nodes[fileId] && !r.party.nodes[fileId] ? fileId : uid('rn');
      n = {
        id, kind: ref ? kindForRef(ref.type, state, ref.id) : 'person', label: '', subtitle: '', body: '', image: '', status: 'active', tags: [], actIds: [],
        x: coord(rn.x), y: coord(rn.y), ts: now, revealedTo: [], playerLabel: '', playerBody: '', revealImage: false,
      };
      if (ref) {
        n.ref = ref;
        n.refName = refInfo(state, ref).name;
      }
      applyNodeFields(n, fields, state);
      if (!n.label && !n.ref) {
        report.skipped.push(`${fileId || '?'}: no name`);
        continue;
      }
      r.nodes[n.id] = n;
      report.added++;
      if (typeof rn.x !== 'number' || typeof rn.y !== 'number') fresh.push(n.id);
    }
    if (fileId) report.ids[fileId] = n.id;
  }

  const links = Array.isArray(file.links) ? file.links.slice(0, L.links) : [];
  const card = (v: unknown) => {
    const id = cleanId(v);
    return r.nodes[report.ids[id] || id];
  };
  for (const rl of links) {
    if (!isObj(rl)) continue;
    const from = card(rl.from);
    const to = card(rl.to);
    if (!from || !to || from.id === to.id) {
      report.skipped.push(`link ${str(rl.from, 40)} → ${str(rl.to, 40)}: unknown card`);
      continue;
    }
    const kind = oneOf(REL_LINK_KIND_IDS, rl.kind) ? rl.kind : 'knows';
    const fileId = cleanId(rl.id);
    let l = (fileId && r.links[fileId]) || Object.values(r.links).find((x) => x.kind === kind && ((x.from === from.id && x.to === to.id) || (x.from === to.id && x.to === from.id)));
    if (l) {
      applyLinkFields(l, rl);
      report.linksUpdated++;
      continue;
    }
    if (Object.keys(r.links).length >= L.links) {
      report.skipped.push(`link ${from.id} → ${to.id}: too many links`);
      continue;
    }
    l = { id: fileId && !r.links[fileId] ? fileId : uid('rl'), from: from.id, to: to.id, kind, label: '', directed: linkKindDef(kind).directed, notes: '', ts: now, revealedTo: [], playerLabel: '' };
    applyLinkFields(l, rl);
    r.links[l.id] = l;
    report.linksAdded++;
  }

  // New cards without a position: next to their linked cards (or around the board), then spread among the others.
  if (fresh.length) {
    const all = Object.values(r.nodes);
    const placed = all.filter((n) => !fresh.includes(n.id));
    const cx = placed.length ? placed.reduce((a, n) => a + n.x, 0) / placed.length : 0;
    const cy = placed.length ? placed.reduce((a, n) => a + n.y, 0) / placed.length : 0;
    for (const id of fresh) {
      const n = r.nodes[id];
      const near = Object.values(r.links).filter((l) => l.from === id || l.to === id).map((l) => r.nodes[l.from === id ? l.to : l.from]).filter((m) => m && !fresh.includes(m.id));
      const at = near.length ? { x: near.reduce((a, m) => a + m.x, 0) / near.length, y: near.reduce((a, m) => a + m.y, 0) / near.length } : { x: cx, y: cy };
      const spot = freeSpot(placed, at);
      n.x = spot.x;
      n.y = spot.y;
      placed.push(n);
    }
    const pos = forceLayout(all, Object.values(r.links), { movable: new Set(fresh) });
    for (const [id, p] of Object.entries(pos)) {
      r.nodes[id].x = p.x;
      r.nodes[id].y = p.y;
    }
  }
  return report;
}

/** The board as a file (`GET /api/relations/export`): refs carry their name too, so another table can resolve them. */
export function exportBoard(state: TableState): BoardFile & { exportedAt: number } {
  const r = ensureRelations(state);
  refreshRefNames(state);
  return {
    version: 1,
    exportedAt: Date.now(),
    nodes: Object.values(r.nodes).map((n) => ({
      id: n.id, kind: n.kind,
      ...(n.ref ? { ref: { type: n.ref.type, id: n.ref.id, name: refInfo(state, n.ref).name || n.refName || '' } } : {}),
      label: n.label, subtitle: n.subtitle, body: n.body, image: n.image, status: n.status, tags: n.tags, actIds: n.actIds,
      acts: n.actIds.map((a) => (state.campaign?.acts || []).find((x) => x.id === a)?.title).filter((x): x is string => !!x),
      x: n.x, y: n.y, playerLabel: n.playerLabel, playerBody: n.playerBody, revealImage: n.revealImage,
    })),
    links: Object.values(r.links).map((l) => ({ id: l.id, from: l.from, to: l.to, kind: l.kind, label: l.label, directed: l.directed, notes: l.notes, playerLabel: l.playerLabel })),
  };
}

const mod: ServerModule = {
  name: 'relations',

  init(state) {
    ensureRelations(state);
    refreshRefNames(state);
  },

  actions: {
    // { node: { kind?, ref?, label?, subtitle?, body?, image?, status?, tags?, actIds?, x?, y? } } → id
    'relations/addNode': {
      role: 'gm',
      handler(ctx: ActionContext, { node }: { node?: unknown }) {
        const r = slice(ctx);
        if (!isObj(node)) return ctx.fail('Invalid card');
        if (Object.keys(r.nodes).length >= L.nodes) ctx.fail('The board is full ({n} cards at most)', { n: L.nodes });
        const ref = parseRef(ctx, node.ref);
        if (ref && Object.values(r.nodes).some((n) => n.ref?.type === ref.type && n.ref.id === ref.id)) ctx.fail('Already on the board');
        const n: RelNode = {
          id: ctx.uid('rn'),
          kind: ref ? kindForRef(ref.type, ctx.state, ref.id) : 'person',
          label: '',
          subtitle: '',
          body: '',
          image: '',
          status: 'active',
          tags: [],
          actIds: [],
          x: coord(node.x),
          y: coord(node.y),
          ts: ctx.now,
          revealedTo: [],
          playerLabel: '',
          playerBody: '',
          revealImage: false,
        };
        if (ref) {
          n.ref = ref;
          n.refName = refInfo(ctx.state, ref).name;
        }
        applyNodeFields(n, node, ctx.state);
        if (!n.label && !n.ref) ctx.fail('Give the card a name');
        r.nodes[n.id] = n;
        return n.id;
      },
    },

    // { nodeId, patch: { kind?, label?, subtitle?, body?, image?, status?, tags?, actIds? } } (the ref never changes)
    'relations/updateNode': {
      role: 'gm',
      handler(ctx: ActionContext, { nodeId, patch }: { nodeId?: string; patch?: unknown }) {
        slice(ctx);
        const n = getNode(ctx, nodeId);
        if (!isObj(patch)) return ctx.fail('Invalid card');
        const before = n.label;
        applyNodeFields(n, patch, ctx.state);
        if (!n.label && !n.ref) n.label = before;
        return { ok: true };
      },
    },

    // { nodeId } — its links go with it.
    'relations/deleteNode': {
      role: 'gm',
      handler(ctx: ActionContext, { nodeId }: { nodeId?: string }) {
        const r = slice(ctx);
        const n = getNode(ctx, nodeId);
        delete r.nodes[n.id];
        let links = 0;
        for (const [id, l] of Object.entries(r.links)) {
          if (l.from === n.id || l.to === n.id) {
            delete r.links[id];
            links++;
          }
        }
        for (const [id, l] of Object.entries(r.party.links)) if (l.from === n.id || l.to === n.id) delete r.party.links[id];
        delete r.party.positions[n.id];
        delete r.party.teamNotes[n.id];
        return { links };
      },
    },

    // { moves: [{ id, x, y }] } — sent when a drag stops (never per frame). Unknown ids are skipped.
    'relations/moveNodes': {
      role: 'gm',
      handler(ctx: ActionContext, { moves }: { moves?: unknown }) {
        const r = ensureRelations(ctx.state);
        if (!Array.isArray(moves) || moves.length > L.moves) return ctx.fail('Invalid list');
        let moved = 0;
        for (const m of moves) {
          if (!isObj(m)) continue;
          const n = r.nodes[String(m.id ?? '')];
          if (!n) continue;
          n.x = coord(m.x);
          n.y = coord(m.y);
          moved++;
        }
        return { moved };
      },
    },

    // { link: { from, to, kind?, label?, directed?, notes? } } → id
    'relations/addLink': {
      role: 'gm',
      handler(ctx: ActionContext, { link }: { link?: unknown }) {
        const r = ensureRelations(ctx.state);
        if (!isObj(link)) return ctx.fail('Invalid link');
        if (Object.keys(r.links).length >= L.links) ctx.fail('Too many links ({n} at most)', { n: L.links });
        const from = getNode(ctx, link.from);
        const to = getNode(ctx, link.to);
        if (from.id === to.id) ctx.fail('A card cannot be linked to itself');
        const kind = oneOf(REL_LINK_KIND_IDS, link.kind) ? link.kind : 'knows';
        const l: RelLink = {
          id: ctx.uid('rl'), from: from.id, to: to.id, kind, label: '', directed: linkKindDef(kind).directed, notes: '', ts: ctx.now,
          revealedTo: [], playerLabel: '',
        };
        applyLinkFields(l, link);
        r.links[l.id] = l;
        return l.id;
      },
    },

    // { linkId, patch: { kind?, label?, directed?, notes?, reverse? } } — reverse swaps its two ends.
    'relations/updateLink': {
      role: 'gm',
      handler(ctx: ActionContext, { linkId, patch }: { linkId?: string; patch?: unknown }) {
        const l = getLink(ctx, linkId);
        if (!isObj(patch)) return ctx.fail('Invalid link');
        applyLinkFields(l, patch);
        if (patch.reverse) [l.from, l.to] = [l.to, l.from];
        return { ok: true };
      },
    },

    'relations/deleteLink': {
      role: 'gm',
      handler(ctx: ActionContext, { linkId }: { linkId?: string }) {
        const l = getLink(ctx, linkId);
        delete ensureRelations(ctx.state).links[l.id];
        return { ok: true };
      },
    },

    // { nodeIds?, linkIds?, to: 'all' | userIds } — a link also reveals its ends to the same players.
    'relations/reveal': {
      role: 'gm',
      handler(ctx: ActionContext, { nodeIds, linkIds, to }: { nodeIds?: unknown; linkIds?: unknown; to?: unknown }) {
        const r = slice(ctx);
        const players = playerIds(ctx.state);
        let target: 'all' | UserId[];
        if (to === 'all') target = 'all';
        else {
          const ids = idList(Array.isArray(to) ? to : [to], 100).filter((id) => players.includes(id));
          if (!ids.length) return ctx.fail('Choose at least one player');
          target = ids;
        }
        const links = idList(linkIds, L.links).map((id) => getLink(ctx, id));
        const nodeSet = new Set(idList(nodeIds, L.nodes).map((id) => getNode(ctx, id).id));
        for (const l of links) {
          nodeSet.add(l.from);
          nodeSet.add(l.to);
        }
        if (!nodeSet.size) return ctx.fail('Nothing to reveal');
        const notified = new Set<UserId>();
        let cards = 0;
        for (const id of nodeSet) {
          const fresh = addReveal(r.nodes[id], target, players, ctx.now);
          if (fresh.length) cards++;
          fresh.forEach((u) => notified.add(u));
        }
        let shown = 0;
        for (const l of links) {
          const fresh = addReveal(l, target, players, ctx.now);
          if (fresh.length) shown++;
          fresh.forEach((u) => notified.add(u));
        }
        const who = [...notified];
        if (who.length) {
          const toAll = target === 'all';
          ctx.log({
            kind: 'system',
            author: 'MJ',
            i18n: { key: 'The investigation board was updated ({n} cards, {l} links)', params: { n: cards, l: shown } },
            ...(toAll ? {} : { to: [...who, 'gm'] }),
          });
          ctx.emitTo(toAll ? 'players' : who, 'sfx', { id: 'notify' });
        }
        return { notified: who, nodes: [...nodeSet] };
      },
    },

    // { nodeIds?, linkIds?, from?: userIds } — hidden again from those players, or from everyone without `from` (a link
    // whose end is hidden leaves the players' boards too).
    'relations/hide': {
      role: 'gm',
      handler(ctx: ActionContext, { nodeIds, linkIds, from }: { nodeIds?: unknown; linkIds?: unknown; from?: unknown }) {
        slice(ctx);
        const nodes = idList(nodeIds, L.nodes).map((id) => getNode(ctx, id));
        const links = idList(linkIds, L.links).map((id) => getLink(ctx, id));
        const players = playerIds(ctx.state);
        const some = from === undefined || from === null ? null : idList(Array.isArray(from) ? from : [from], 100);
        for (const x of [...nodes, ...links]) {
          if (some) {
            const base = x.revealedTo === 'all' ? players : x.revealedTo;
            x.revealedTo = base.filter((id) => !some.includes(id));
          } else x.revealedTo = [];
          if (!x.revealedTo.length) delete x.revealedAt;
        }
        return { nodes: nodes.length, links: links.length };
      },
    },

    // { board: BoardFile, dryRun? } → ImportReport (dryRun: nothing changes). Reveals are never imported.
    'relations/import': {
      role: 'gm',
      handler(ctx: ActionContext, { board, dryRun }: { board?: unknown; dryRun?: unknown }) {
        if (!isObj(board)) return ctx.fail('Invalid board file');
        const target = dryRun ? (deepClone(ctx.state) as TableState) : ctx.state;
        return importBoard(target, board, { uid: ctx.uid, now: ctx.now });
      },
    },

    // { autoLinks?, partyBoard? }
    'relations/settings': {
      role: 'gm',
      handler(ctx: ActionContext, p: { autoLinks?: unknown; partyBoard?: unknown }) {
        const r = ensureRelations(ctx.state);
        if (p.autoLinks !== undefined) r.settings.autoLinks = !!p.autoLinks;
        if (p.partyBoard !== undefined) r.settings.partyBoard = !!p.partyBoard;
        return { ...r.settings };
      },
    },

    // ----- the party's layer (players) -----
    // { label, note?, color?, kind?, status?, x?, y? } → id
    'relations/partyAddNode': {
      role: 'any',
      handler(ctx: ActionContext, p: { label?: unknown; note?: unknown; color?: unknown; kind?: unknown; status?: unknown; x?: unknown; y?: unknown; file?: unknown }) {
        const r = partySlice(ctx);
        // A handout / news item this player received: one pin per file (pinning it again finds the existing one).
        const file = p?.file !== undefined ? visibleFile(ctx, p.file) : null;
        if (file) {
          const pinned = Object.values(r.party.nodes).find((x) => x.file?.type === file.ref.type && x.file.id === file.ref.id);
          if (pinned) return pinned.id;
        }
        if (Object.keys(r.party.nodes).length >= PL.partyNodes) ctx.fail('The board is full ({n} cards at most)', { n: PL.partyNodes });
        const label = line(p?.label, PL.label) || (file ? line(file.title, PL.label) : '');
        if (!label) return ctx.fail('Give the card a name');
        const n: PartyNode = {
          id: ctx.uid('pn'), label, note: str(p.note, PL.note), color: oneOf(PARTY_COLORS, p.color) ? p.color : 'amber',
          x: coord(p.x), y: coord(p.y), createdBy: ctx.user.id, ts: ctx.now,
        };
        if (oneOf(REL_NODE_KIND_IDS, p.kind)) n.kind = p.kind;
        else if (file) n.kind = file.ref.type === 'news' ? 'event' : 'thing';
        if (oneOf(REL_STATUS_IDS, p.status) && p.status !== 'active') n.status = p.status;
        if (file) n.file = file.ref;
        r.party.nodes[n.id] = n;
        return n.id;
      },
    },

    // { nodeId, patch: { label?, note?, color?, kind? ('' = a plain lead), status? } } — its author (or the GM).
    'relations/partyUpdateNode': {
      role: 'any',
      handler(ctx: ActionContext, { nodeId, patch }: { nodeId?: unknown; patch?: unknown }) {
        const n = ownPin(ctx, nodeId);
        if (!isObj(patch)) return ctx.fail('Invalid card');
        if (patch.label !== undefined) n.label = line(patch.label, PL.label) || n.label;
        if (patch.note !== undefined) n.note = str(patch.note, PL.note);
        if (patch.color !== undefined && oneOf(PARTY_COLORS, patch.color)) n.color = patch.color;
        if (patch.kind === '' || patch.kind === null) delete n.kind;
        else if (oneOf(REL_NODE_KIND_IDS, patch.kind)) n.kind = patch.kind;
        if (patch.status === 'active') delete n.status;
        else if (oneOf(REL_STATUS_IDS, patch.status)) n.status = patch.status;
        return { ok: true };
      },
    },

    // { nodeId } — its author (or the GM); its links go with it.
    'relations/partyDeleteNode': {
      role: 'any',
      handler(ctx: ActionContext, { nodeId }: { nodeId?: unknown }) {
        const n = ownPin(ctx, nodeId);
        const r = ensureRelations(ctx.state);
        delete r.party.nodes[n.id];
        for (const [id, l] of Object.entries(r.party.links)) if (l.from === n.id || l.to === n.id) delete r.party.links[id];
        return { ok: true };
      },
    },

    // { moves: [{ id, x, y }] } — party pins and revealed cards (the party's layout; the GM board does not move).
    'relations/partyMove': {
      role: 'any',
      handler(ctx: ActionContext, { moves }: { moves?: unknown }) {
        const r = partySlice(ctx);
        if (!Array.isArray(moves) || moves.length > L.moves) return ctx.fail('Invalid list');
        const team = teamActorIds(ctx.state);
        let moved = 0;
        for (const m of moves) {
          if (!isObj(m)) continue;
          const id = String(m.id ?? '');
          const pin = r.party.nodes[id];
          if (pin) {
            pin.x = coord(m.x);
            pin.y = coord(m.y);
            moved++;
          } else if (canSee(ctx, r.nodes[id]) || team.has(id)) {
            r.party.positions[id] = { x: coord(m.x), y: coord(m.y) };
            moved++;
          }
        }
        return { moved };
      },
    },

    // { from, to, label?, kind?, directed? } → id — between pins and / or cards this player sees.
    'relations/partyAddLink': {
      role: 'any',
      handler(ctx: ActionContext, p: { from?: unknown; to?: unknown; label?: unknown; kind?: unknown; directed?: unknown }) {
        const r = partySlice(ctx);
        if (Object.keys(r.party.links).length >= PL.partyLinks) ctx.fail('Too many links ({n} at most)', { n: PL.partyLinks });
        const from = String(p?.from ?? '');
        const to = String(p?.to ?? '');
        const team = teamActorIds(ctx.state);
        const ok = (id: string) => !!r.party.nodes[id] || canSee(ctx, r.nodes[id]) || team.has(id);
        if (!ok(from) || !ok(to)) return ctx.fail('Card not found');
        if (from === to) ctx.fail('A card cannot be linked to itself');
        const l: PartyLink = { id: ctx.uid('pl'), from, to, label: line(p.label, PL.label), createdBy: ctx.user.id, ts: ctx.now };
        if (oneOf(REL_LINK_KIND_IDS, p.kind)) {
          l.kind = p.kind;
          l.directed = p.directed === undefined ? linkKindDef(p.kind).directed : !!p.directed;
        } else if (p.directed) l.directed = true;
        r.party.links[l.id] = l;
        return l.id;
      },
    },

    // { linkId, label?, kind? ('' = a plain line), directed?, reverse? } — its author (or the GM). A new kind takes
    // that kind's direction unless `directed` is given.
    'relations/partyUpdateLink': {
      role: 'any',
      handler(ctx: ActionContext, p: { linkId?: unknown; label?: unknown; kind?: unknown; directed?: unknown; reverse?: unknown }) {
        const l = ownPartyLink(ctx, p?.linkId);
        if (p.label !== undefined) l.label = line(p.label, PL.label);
        if (p.kind === '' || p.kind === null) delete l.kind;
        else if (oneOf(REL_LINK_KIND_IDS, p.kind) && p.kind !== l.kind) {
          l.kind = p.kind;
          if (p.directed === undefined) l.directed = linkKindDef(p.kind).directed;
        }
        if (p.directed !== undefined) l.directed = !!p.directed;
        if (p.reverse) [l.from, l.to] = [l.to, l.from];
        return { ok: true };
      },
    },

    // { cardId, text } — the party's shared notes on a card revealed to this player; any player ('' clears them).
    'relations/partyNote': {
      role: 'any',
      handler(ctx: ActionContext, { cardId, text }: { cardId?: unknown; text?: unknown }) {
        const r = partySlice(ctx);
        const id = String(cardId ?? '');
        if (!canSee(ctx, r.nodes[id])) return ctx.fail('Card not found');
        const body = str(text, PL.note);
        if (!body.trim()) delete r.party.teamNotes[id];
        else r.party.teamNotes[id] = { text: body, by: ctx.user.id, ts: ctx.now };
        return { ok: true };
      },
    },

    // { linkId } — its author (or the GM).
    'relations/partyDeleteLink': {
      role: 'any',
      handler(ctx: ActionContext, { linkId }: { linkId?: unknown }) {
        const l = ownPartyLink(ctx, linkId);
        delete ensureRelations(ctx.state).party.links[l.id];
        return { ok: true };
      },
    },
  },

  routes(app, { requireGM, getState }) {
    // The GM's board as JSON (download).
    const express = app as { get(path: string, ...handlers: unknown[]): void };
    express.get('/api/relations/export', requireGM, (req: { srTable?: { id?: string } }, res: { status(n: number): { json(v: unknown): void }; setHeader(k: string, v: string): void; json(v: unknown): void }) => {
      const state = getState(req);
      if (!state) return res.status(404).json(errorBody('Table not found'));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `attachment; filename="relations-${String(req.srTable?.id || 'table').replace(/[^\w-]/g, '_')}.json"`);
      res.json(exportBoard(state));
    });
  },

  filter(view, user, full) {
    // Players: their investigation board; other roles (table displays): nothing.
    if (user.role !== 'player' || !full.relations) {
      delete view.relations;
      return;
    }
    view.relations = playerRelations(full, ensureRelations(full), user.id);
  },

};

export default mod;
