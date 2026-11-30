// Relationship board (Campaign « Connections »): cards for people, organisations, places, things, events, quests and
// plot threads, and the links between them. A card may stand for existing data (actor, bestiary template, map, city
// district, quest, thread: `ref`), whose live name and portrait the board shows. GM only for now: players receive no
// `relations` slice. See docs/modules/relations.md and docs/design/relations.md.
import type { ActionContext, RelLink, RelNode, RelRef, RelationsState, ServerModule, TableState } from '../../shared/types.ts';
import { REL_LIMITS as L, REL_LINK_KIND_IDS, REL_NODE_KIND_IDS, REL_REF_TYPES, REL_STATUS_IDS, kindForRef, linkKindDef, refInfo } from '../../shared/relations.ts';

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
  return /^(\/(uploads|assets)\/|https?:\/\/)/.test(s) && !/["'<>\s]/.test(s) ? s : '';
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

export function ensureRelations(state: TableState): RelationsState {
  const r = (state.relations = isObj(state.relations) ? state.relations : ({} as RelationsState));
  r.nodes = isObj(r.nodes) ? r.nodes : {};
  r.links = isObj(r.links) ? r.links : {};
  r.settings = isObj(r.settings) ? r.settings : { autoLinks: true };
  r.settings.autoLinks = r.settings.autoLinks !== false;
  // Links whose ends are gone (hand-edited state) are dropped.
  for (const [id, l] of Object.entries(r.links)) if (!l || !r.nodes[l.from] || !r.nodes[l.to]) delete r.links[id];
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
        const l: RelLink = { id: ctx.uid('rl'), from: from.id, to: to.id, kind, label: '', directed: linkKindDef(kind).directed, notes: '', ts: ctx.now };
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

    // { autoLinks? }
    'relations/settings': {
      role: 'gm',
      handler(ctx: ActionContext, p: { autoLinks?: unknown }) {
        const r = ensureRelations(ctx.state);
        if (p.autoLinks !== undefined) r.settings.autoLinks = !!p.autoLinks;
        return { ...r.settings };
      },
    },
  },

  filter(view) {
    // GM only for now (player reveals: #116).
    delete view.relations;
  },

};

export default mod;
