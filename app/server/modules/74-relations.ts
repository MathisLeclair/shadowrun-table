// Relationship board (Campaign « Connections »): cards for people, organisations, places, things, events, quests and
// plot threads, and the links between them. A card may stand for existing data (actor, bestiary template, map, city
// district, quest, thread: `ref`), whose live name and portrait the board shows. The GM reveals cards and links to
// players, who receive only those (`playerRelations`: their investigation board in Dossiers).
// See docs/modules/relations.md and docs/design/relations.md.
import type { ActionContext, PartyLink, PartyNode, RelLink, RelNode, RelRef, RelationsState, ServerModule, TableState, UserId } from '../../shared/types.ts';
import {
  PARTY_COLORS, REL_LIMITS as L, REL_LINK_KIND_IDS, REL_NODE_KIND_IDS, REL_PLAYER_LIMITS as PL, REL_REF_TYPES, REL_STATUS_IDS, kindForRef, linkKindDef, playerRelations, refInfo,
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
  const party = (r.party = isObj(r.party) ? r.party : { nodes: {}, links: {}, positions: {} });
  party.nodes = isObj(party.nodes) ? party.nodes : {};
  party.links = isObj(party.links) ? party.links : {};
  party.positions = isObj(party.positions) ? party.positions : {};
  const exists = (id: string) => !!party.nodes[id] || !!r.nodes[id];
  for (const [id, l] of Object.entries(party.links)) if (!l || !exists(l.from) || !exists(l.to)) delete party.links[id];
  for (const id of Object.keys(party.positions)) if (!r.nodes[id]) delete party.positions[id];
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
    // { label, note?, color?, x?, y? } → id
    'relations/partyAddNode': {
      role: 'any',
      handler(ctx: ActionContext, p: { label?: unknown; note?: unknown; color?: unknown; x?: unknown; y?: unknown }) {
        const r = partySlice(ctx);
        if (Object.keys(r.party.nodes).length >= PL.partyNodes) ctx.fail('The board is full ({n} cards at most)', { n: PL.partyNodes });
        const label = line(p?.label, PL.label);
        if (!label) return ctx.fail('Give the card a name');
        const n: PartyNode = {
          id: ctx.uid('pn'), label, note: str(p.note, PL.note), color: oneOf(PARTY_COLORS, p.color) ? p.color : 'amber',
          x: coord(p.x), y: coord(p.y), createdBy: ctx.user.id, ts: ctx.now,
        };
        r.party.nodes[n.id] = n;
        return n.id;
      },
    },

    // { nodeId, patch: { label?, note?, color? } } — its author (or the GM).
    'relations/partyUpdateNode': {
      role: 'any',
      handler(ctx: ActionContext, { nodeId, patch }: { nodeId?: unknown; patch?: unknown }) {
        const n = ownPin(ctx, nodeId);
        if (!isObj(patch)) return ctx.fail('Invalid card');
        if (patch.label !== undefined) n.label = line(patch.label, PL.label) || n.label;
        if (patch.note !== undefined) n.note = str(patch.note, PL.note);
        if (patch.color !== undefined && oneOf(PARTY_COLORS, patch.color)) n.color = patch.color;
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
        let moved = 0;
        for (const m of moves) {
          if (!isObj(m)) continue;
          const id = String(m.id ?? '');
          const pin = r.party.nodes[id];
          if (pin) {
            pin.x = coord(m.x);
            pin.y = coord(m.y);
            moved++;
          } else if (canSee(ctx, r.nodes[id])) {
            r.party.positions[id] = { x: coord(m.x), y: coord(m.y) };
            moved++;
          }
        }
        return { moved };
      },
    },

    // { from, to, label? } → id — between pins and / or cards this player sees.
    'relations/partyAddLink': {
      role: 'any',
      handler(ctx: ActionContext, p: { from?: unknown; to?: unknown; label?: unknown }) {
        const r = partySlice(ctx);
        if (Object.keys(r.party.links).length >= PL.partyLinks) ctx.fail('Too many links ({n} at most)', { n: PL.partyLinks });
        const from = String(p?.from ?? '');
        const to = String(p?.to ?? '');
        const ok = (id: string) => !!r.party.nodes[id] || canSee(ctx, r.nodes[id]);
        if (!ok(from) || !ok(to)) return ctx.fail('Card not found');
        if (from === to) ctx.fail('A card cannot be linked to itself');
        const l: PartyLink = { id: ctx.uid('pl'), from, to, label: line(p.label, PL.label), createdBy: ctx.user.id, ts: ctx.now };
        r.party.links[l.id] = l;
        return l.id;
      },
    },

    // { linkId, label } — its author (or the GM).
    'relations/partyUpdateLink': {
      role: 'any',
      handler(ctx: ActionContext, { linkId, label }: { linkId?: unknown; label?: unknown }) {
        const l = ownPartyLink(ctx, linkId);
        l.label = line(label, PL.label);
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
