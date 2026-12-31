// Loot module: GM-built loot pools (state.loot). The GM opens a pool from one or several NPCs (their weapons, armor,
// gear, nuyen — never their implants), edits it (quantities, hot goods, catalog / custom items, nuyen), then hands it out
// to a runner, or shares it with the party: players claim lines, the GM confirms the split. What is handed out leaves
// the NPC, and each item keeps where it came from (`item.loot`). Fencing the loot lives in 40-shop.ts (SR5 p. 418-419).
import { biName } from '../../shared/names.ts';
import { deepClone, nuyen } from '../../shared/util.ts';
import { addHistory, resolveAccount } from '../lib/history.ts';
import { settleCash } from '../lib/wallet.ts';
import { CASH } from '../../shared/bank.ts';
import { cashOnSticks, isCredstick, stickCredit } from '../../shared/credsticks.ts';
import { formatSource } from '../lib/i18n.ts';
import { fillActorRefs } from '../lib/bookrefs.ts';
import { catalogLootItems } from './40-shop.ts';
import { completeItemNames, thrownGearToWeapons } from './10-characters.ts';
import type {
  ActionContext, Actor, ActorId, BiName, I18nMessage, I18nParams, LootLine, LootList, LootPool, LootState, ServerModule, TableState, UserId,
} from '../../shared/types.ts';

/** Items are copied and read field by field (weapons, armor, gear and vehicles differ). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;

/** Marks a translatable key for tools/i18n-check.ts. */
const tk = (s: string): string => s;

const LOOT_LISTS: LootList[] = ['weapons', 'armor', 'gear', 'vehicles'];
/** Lists taken from an NPC when a pool is opened (vehicles are added by hand: nobody pockets a car). */
const NPC_LISTS: LootList[] = ['weapons', 'armor', 'gear'];
const ID_PREFIX: Record<LootList, string> = { weapons: 'wpn', armor: 'arm', gear: 'gear', vehicles: 'veh' };
const MAX_POOLS = 60;
const MAX_LINES = 200;

const int = (v: unknown, d = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : d;
};
const clampInt = (v: unknown, lo: number, hi: number, d: number): number => Math.max(lo, Math.min(hi, int(v, d)));
const str = (v: unknown, max = 200): string => String(v ?? '').trim().slice(0, max);

/** Gear stacks and grenades / throwing weapons carry a quantity; other items are one each. */
const stackable = (list: LootList | undefined, item: Loose | undefined): boolean => list === 'gear' || (list === 'weapons' && item?.qty !== undefined && item?.qty !== null);
const itemQty = (list: LootList | undefined, item: Loose | undefined): number => (stackable(list, item) ? Math.max(1, int(item?.qty, 1)) : 1);

function loot(state: TableState): LootState {
  if (!state.loot || typeof state.loot !== 'object' || !Array.isArray(state.loot.pools)) state.loot = { pools: [] };
  return state.loot;
}

function findPool(ctx: ActionContext, poolId: unknown): LootPool {
  const pool = loot(ctx.state).pools.find((p) => p.id === poolId);
  if (!pool) return ctx.fail('Loot pool not found');
  return pool;
}

function findLine(ctx: ActionContext, pool: LootPool, lineId: unknown): LootLine {
  const line = pool.lines.find((l) => l.id === lineId);
  if (!line) return ctx.fail('Loot line not found');
  return line;
}

function ownersOf(state: TableState, actorId: ActorId): UserId[] {
  return Object.values(state.users || {})
    .filter((u) => (u.characterIds || []).includes(actorId))
    .map((u) => u.id);
}

/** Shop-style log entry, seen by the runner's owners and the GM. */
function lootLog(ctx: ActionContext, actorIds: ActorId[], key: string, params: I18nParams): void {
  const to = [...new Set([...actorIds.flatMap((id) => ownersOf(ctx.state, id)), 'gm'])];
  ctx.log({ kind: 'shop', userId: ctx.user.id, author: 'Loot', authorI18n: { key: 'Loot' }, i18n: { key, params }, to });
}

/** Item ids already listed in a pool (an NPC's item goes to one pool at a time: no duplicate loot). */
function listedItemIds(state: TableState): Set<string> {
  const ids = new Set<string>();
  for (const p of loot(state).pools) for (const l of p.lines) if (l.sourceActorId && l.sourceItemId) ids.add(`${l.sourceActorId}:${l.sourceItemId}`);
  return ids;
}

/** A clean copy of an item for a pool: no location / readiness / links to the NPC's other items. */
function snapshot(list: LootList, item: Loose): Loose {
  const c = deepClone(item);
  for (const k of ['location', 'augId', 'vehicleId', 'mountId', 'factory', 'active', 'bonded', 'wirelessOff', 'deployed', 'chummerGuid']) delete c[k];
  if (list === 'weapons' || list === 'armor') c.equipped = false;
  return c;
}

/** Lines of what an NPC carries: weapons (ammo left in them), armor, gear (spare clips, commlink, credsticks), nuyen. */
function linesFrom(ctx: ActionContext, actor: Actor, taken: Set<string>): LootLine[] {
  const out: LootLine[] = [];
  const a = actor as unknown as Loose;
  for (const list of NPC_LISTS) {
    for (const it of Array.isArray(a[list]) ? (a[list] as Loose[]) : []) {
      if (!it?.id || taken.has(`${actor.id}:${it.id}`)) continue;
      if (list === 'weapons' && (it.augId || it.natural || it.vehicleId)) continue; // implants, natural attacks, mounted guns
      if (list === 'gear' && Math.max(0, int(it.qty ?? 1, 1)) < 1) continue;
      out.push({ id: ctx.uid('ll'), kind: 'item', list, item: snapshot(list, it) as LootLine['item'], qty: itemQty(list, it), from: actor.name, sourceActorId: actor.id, sourceItemId: it.id });
    }
  }
  const cash = Math.max(0, int(actor.nuyen, 0) - cashOnSticks(actor)); // what the credsticks hold goes with them
  if (cash > 0 && !taken.has(`${actor.id}:nuyen`)) out.push({ id: ctx.uid('ll'), kind: 'nuyen', qty: cash, from: actor.name, sourceActorId: actor.id, sourceItemId: 'nuyen' });
  return out;
}

/** Take what was handed out from its NPC: the item (or part of a stack), or the nuyen. */
function takeFromSource(state: TableState, line: LootLine, n: number, now: number): void {
  const src = line.sourceActorId ? (state.actors?.[line.sourceActorId] as unknown as Loose | undefined) : undefined;
  if (!src) return;
  src.npc = { ...(src.npc || {}), looted: now };
  if (line.kind === 'nuyen') {
    src.nuyen = Math.max(0, (Number(src.nuyen) || 0) - n);
    return;
  }
  const list = line.list as LootList;
  const arr: Loose[] = Array.isArray(src[list]) ? src[list] : [];
  const it = arr.find((x) => x && x.id === line.sourceItemId);
  if (!it) return;
  if (list === 'gear' && isCredstick(it) && stickCredit(it)) src.nuyen = Math.max(0, (Number(src.nuyen) || 0) - stickCredit(it)); // its balance leaves with it
  if (stackable(list, it) && itemQty(list, it) > n) {
    it.qty = itemQty(list, it) - n;
    return;
  }
  src[list] = arr.filter((x) => x !== it);
  if (list === 'gear' && src.matrix?.gearId === it.id) {
    src.matrix = { ...src.matrix, device: '', rating: 0, attack: 0, sleaze: 0, dataProcessing: 0, firewall: 0 };
    delete src.matrix.gearId;
  }
}

/** One line as a translatable list value: « Ares Predator V », « Medkit ×2 », « 350 ¥ ». */
function lineText(line: LootLine, n: number): string | BiName | I18nMessage {
  if (line.kind === 'nuyen') return nuyen(n);
  const name = biName(line.item) || '?';
  return n > 1 ? { t: '{name} ×{n}', params: { name, n } } : name;
}

/**
 * Hand lines of a pool to a runner: items go to the list a purchase uses (or into one of the runner's containers), with
 * their origin; nuyen to cash or an account. `qtys` hands part of a stack (the rest stays in the pool). Returns the
 * number of lines handed out.
 */
function handOut(ctx: ActionContext, pool: LootPool, actor: Actor, lines: LootLine[], opts: { qtys?: Record<string, unknown>; containerId?: unknown; account?: unknown }): number {
  const a = actor as unknown as Loose;
  const account = resolveAccount(actor, opts.account, (m) => ctx.fail(m));
  let location: string | null = null;
  if (opts.containerId !== undefined && opts.containerId !== null && opts.containerId !== '' && opts.containerId !== 'on') {
    const c = (Array.isArray(actor.containers) ? actor.containers : []).find((x) => x && x.id === opts.containerId);
    if (!c) ctx.fail('Container not found');
    location = c!.id;
  }
  const texts: Array<string | BiName | I18nMessage> = [];
  let cash = 0;
  let onSticks = 0; // balances of the credsticks taken: part of the runner's total from now on
  for (const line of lines) {
    const n = line.kind === 'nuyen' ? line.qty : clampInt(opts.qtys?.[line.id] ?? line.qty, 1, line.qty, line.qty);
    if (line.kind === 'nuyen') {
      cash += n;
    } else {
      const list = line.list as LootList;
      const item: Loose = deepClone(line.item as Loose);
      item.id = ctx.uid(ID_PREFIX[list]);
      if (stackable(list, item)) item.qty = n;
      item.loot = { from: line.from, ts: ctx.now, poolId: pool.id, ...(line.hot ? { hot: true } : {}) };
      if (location && list !== 'vehicles') item.location = location;
      if (list === 'gear' && isCredstick(item)) onSticks += stickCredit(item);
      if (!Array.isArray(a[list])) a[list] = [];
      a[list].push(item);
    }
    takeFromSource(ctx.state, line, n, ctx.now);
    texts.push(lineText(line, n));
    line.qty -= n;
  }
  pool.lines = pool.lines.filter((l) => l.qty > 0);
  if (cash) a.nuyen = (Number(a.nuyen) || 0) + cash;
  if (onSticks) a.nuyen = (Number(a.nuyen) || 0) + onSticks;
  if (cash) settleCash(a, cash, account, ctx.uid); // nuyen « in credsticks »: loaded onto sticks (new ones if needed)
  fillActorRefs(a); // 📖 source / page of catalog items
  thrownGearToWeapons(a, (p?: string) => ctx.uid(p)); // grenades found as gear: throwable weapons
  completeItemNames(a);
  const params = { from: pool.name, items: texts };
  addHistory(a as Actor, { text: formatSource(tk('Loot from {from}: {items}'), params), i18n: { key: tk('Loot from {from}: {items}'), params }, ...(cash ? { nuyen: cash } : {}) }, ctx.now, { account });
  if (onSticks) addHistory(a as Actor, { text: formatSource(tk('Loaded credsticks from {from}'), { from: pool.name }), i18n: { key: tk('Loaded credsticks from {from}'), params: { from: pool.name } }, nuyen: onSticks }, ctx.now, { account: CASH });
  lootLog(ctx, [actor.id], tk('{actor} takes from {from}: {items}'), { actor: actor.name, ...params });
  ctx.emitTo([...new Set([...ownersOf(ctx.state, actor.id), 'gm'])], 'sfx', { id: 'cash' });
  return lines.length;
}

/** Drop a pool once everything was handed out. */
function prune(state: TableState, pool: LootPool): boolean {
  if (pool.lines.length) return false;
  loot(state).pools = loot(state).pools.filter((p) => p.id !== pool.id);
  return true;
}

// ---------------------------------------------------------------------------
// Action payloads (players only send loot/claim: validated there)
// ---------------------------------------------------------------------------
interface OpenPayload {
  actorIds?: unknown;
  name?: unknown;
}
interface UpdatePayload {
  poolId?: string;
  name?: unknown;
  note?: unknown;
  shared?: unknown;
}
interface AddLinePayload {
  poolId?: string;
  /** Catalog item. */
  ref?: string;
  qty?: unknown;
  rating?: number | null;
  grade?: string;
  /** Custom item. */
  custom?: { name?: unknown; list?: unknown; category?: unknown; value?: unknown; avail?: unknown; qty?: unknown };
  /** Nuyen. */
  nuyen?: unknown;
  hot?: unknown;
  /** More NPCs into an existing pool. */
  actorIds?: unknown;
}
interface LinePayload {
  poolId?: string;
  lineId?: string;
  qty?: unknown;
  hot?: unknown;
  name?: unknown;
}
interface GivePayload {
  poolId?: string;
  actorId?: ActorId;
  /** Default: every line. */
  lineIds?: unknown;
  qtys?: Record<string, unknown>;
  containerId?: unknown;
  account?: unknown;
}
interface ClaimPayload {
  poolId?: string;
  lineId?: string;
  /** null / '' = drop the claim. */
  actorId?: ActorId | null;
}

/** NPC actors of a payload (GM): ids, existing, NPCs only. */
function npcsOf(ctx: ActionContext, actorIds: unknown): Actor[] {
  const ids = [...new Set((Array.isArray(actorIds) ? actorIds : []).map((x) => str(x, 80)).filter(Boolean))].slice(0, 30);
  return ids.map((id) => {
    const a = ctx.state.actors?.[id];
    if (!a) return ctx.fail('Character not found');
    if (a.type !== 'npc') ctx.fail('Only NPCs can be looted');
    return a;
  });
}

/** GM note of a pool: the templates' « Loot » text of its NPCs. */
function notesOf(actors: Actor[]): string {
  const withLoot = actors.filter((a) => str(a.npc?.loot, 4000));
  if (withLoot.length === 1 && actors.length === 1) return str(withLoot[0].npc!.loot, 4000);
  return withLoot.map((a) => `**${a.name}** — ${str(a.npc!.loot, 2000)}`).join('\n\n').slice(0, 8000);
}

const mod: ServerModule = {
  name: 'loot',

  init(state) {
    const l = loot(state);
    l.pools = l.pools.filter((p) => p && typeof p === 'object' && typeof p.id === 'string');
    for (const p of l.pools) if (!Array.isArray(p.lines)) p.lines = [];
  },

  actions: {
    // GM: open a pool. { actorIds?: NPC ids (pre-filled with what they carry), name? } — no actor = an empty pool (a stash,
    // a safe, a car trunk). Items already listed in another pool are left out.
    'loot/open': {
      handler(ctx: ActionContext, { actorIds, name }: OpenPayload) {
        const pools = loot(ctx.state).pools;
        if (pools.length >= MAX_POOLS) ctx.fail('Too many loot pools: hand out or discard some first');
        const actors = npcsOf(ctx, actorIds);
        const taken = listedItemIds(ctx.state);
        const lines = actors.flatMap((a) => linesFrom(ctx, a, taken)).slice(0, MAX_LINES);
        const nm = str(name, 120) || (actors.length ? actors.map((a) => a.name).join(', ').slice(0, 120) : ctx.t(tk('Stash')));
        const pool: LootPool = { id: ctx.uid('loot'), ts: ctx.now, name: nm, sourceActorIds: actors.map((a) => a.id), lines };
        const note = notesOf(actors);
        if (note) pool.note = note;
        pools.push(pool);
        return { poolId: pool.id, lines: lines.length };
      },
    },

    // GM: { poolId, name?, note?, shared? (on the party table: players see it and claim) }
    'loot/update': {
      handler(ctx: ActionContext, { poolId, name, note, shared }: UpdatePayload) {
        const pool = findPool(ctx, poolId);
        if (name !== undefined) pool.name = str(name, 120) || pool.name;
        if (note !== undefined) {
          const n = str(note, 8000);
          if (n) pool.note = n;
          else delete pool.note;
        }
        if (shared !== undefined) {
          if (shared) pool.shared = true;
          else {
            delete pool.shared;
            for (const l of pool.lines) delete l.claim;
          }
          if (shared) ctx.emitTo('all', 'sfx', { id: 'notify' });
        }
        return { ok: true };
      },
    },

    // GM: add to a pool — a catalog item { ref, qty?, rating?, grade? }, a custom one { custom: { name, list, category?, value?, avail?, qty? } },
    // nuyen { nuyen }, or more NPCs { actorIds }. hot? marks the new lines.
    'loot/addLine': {
      handler(ctx: ActionContext, { poolId, ref, qty, rating, grade, custom, nuyen: cash, hot, actorIds }: AddLinePayload) {
        const pool = findPool(ctx, poolId);
        const from = pool.name;
        const add: LootLine[] = [];
        if (actorIds !== undefined) {
          const actors = npcsOf(ctx, actorIds);
          const taken = listedItemIds(ctx.state);
          add.push(...actors.flatMap((a) => linesFrom(ctx, a, taken)));
          for (const a of actors) if (!pool.sourceActorIds.includes(a.id)) pool.sourceActorIds.push(a.id);
          const note = notesOf(actors);
          if (note) pool.note = [pool.note, note].filter(Boolean).join('\n\n').slice(0, 8000);
        } else if (cash !== undefined) {
          const n = clampInt(cash, 0, 10_000_000, 0);
          if (n < 1) ctx.fail('Enter an amount');
          add.push({ id: ctx.uid('ll'), kind: 'nuyen', qty: n, from });
        } else if (custom && typeof custom === 'object') {
          const nm = str(custom.name, 120);
          if (!nm) ctx.fail('Enter a name');
          const list = LOOT_LISTS.includes(custom.list as LootList) ? (custom.list as LootList) : 'gear';
          const n = list === 'gear' ? clampInt(custom.qty, 1, 9999, 1) : 1;
          const item: Loose = { id: ctx.uid(ID_PREFIX[list]), name: nm };
          const value = clampInt(custom.value, 0, 100_000_000, 0);
          if (value) item.paid = value; // listed value (resale / fencing read `paid`)
          const avail = str(custom.avail, 8).toUpperCase();
          if (/^\d+[RF]?$/.test(avail)) item.avail = avail;
          if (list === 'gear') Object.assign(item, { category: str(custom.category, 60), qty: n });
          else if (list === 'weapons') Object.assign(item, { category: str(custom.category, 60), kind: 'melee', skill: 'exotic_weapon', accuracy: '', damage: '', ap: 0, mode: '', rc: 0, ammo: '', reach: 0, equipped: false });
          else if (list === 'armor') Object.assign(item, { rating: 0, equipped: false });
          else Object.assign(item, { handling: 0, speed: 0, accel: 0, body: 0, armor: 0, pilot: 0, sensor: 0 });
          add.push({ id: ctx.uid('ll'), kind: 'item', list, item: item as LootLine['item'], qty: n, from });
        } else if (ref) {
          for (const { list, item } of catalogLootItems(ctx, { ref: str(ref, 120), qty: clampInt(qty, 1, 999, 1), rating: rating ?? undefined, grade })) {
            add.push({ id: ctx.uid('ll'), kind: 'item', list, item: snapshot(list, item) as LootLine['item'], qty: itemQty(list, item), from });
          }
        } else ctx.fail('Nothing to add');
        if (pool.lines.length + add.length > MAX_LINES) ctx.fail('Too many lines in this pool ({n} max)', { n: MAX_LINES });
        if (hot) for (const l of add) if (l.kind === 'item') l.hot = true;
        pool.lines.push(...add);
        return { lineIds: add.map((l) => l.id) };
      },
    },

    // GM: { poolId, lineId, qty? (≤ what the NPC had for its items; any amount for nuyen / custom lines), hot?, name? }
    'loot/updateLine': {
      handler(ctx: ActionContext, { poolId, lineId, qty, hot, name }: LinePayload) {
        const pool = findPool(ctx, poolId);
        const line = findLine(ctx, pool, lineId);
        if (qty !== undefined) {
          if (line.kind === 'nuyen') line.qty = clampInt(qty, 1, 10_000_000, line.qty);
          else if (stackable(line.list, line.item)) {
            // An NPC's stack can only shrink: the pool cannot hand out more than the body carries.
            const src = line.sourceActorId ? (ctx.state.actors?.[line.sourceActorId] as unknown as Loose | undefined) : undefined;
            const srcItem = src && Array.isArray(src[line.list!]) ? (src[line.list!] as Loose[]).find((x) => x?.id === line.sourceItemId) : null;
            const max = srcItem ? itemQty(line.list, srcItem) : 9999;
            line.qty = clampInt(qty, 1, max, line.qty);
          }
        }
        if (hot !== undefined) {
          if (hot && line.kind === 'item') line.hot = true;
          else delete line.hot;
        }
        if (name !== undefined && line.item && !line.sourceItemId) line.item.name = str(name, 120) || line.item.name;
        return { ok: true };
      },
    },

    // GM: { poolId, lineId }
    'loot/removeLine': {
      handler(ctx: ActionContext, { poolId, lineId }: LinePayload) {
        const pool = findPool(ctx, poolId);
        findLine(ctx, pool, lineId);
        pool.lines = pool.lines.filter((l) => l.id !== lineId);
        return { ok: true };
      },
    },

    // GM: drop a pool (nothing leaves the NPCs). { poolId }
    'loot/discard': {
      handler(ctx: ActionContext, { poolId }: LinePayload) {
        findPool(ctx, poolId);
        loot(ctx.state).pools = loot(ctx.state).pools.filter((p) => p.id !== poolId);
        return { ok: true };
      },
    },

    // GM: hand lines to a runner. { poolId, actorId, lineIds? (default: all), qtys?: { lineId: n }, containerId?, account? }
    'loot/give': {
      handler(ctx: ActionContext, { poolId, actorId, lineIds, qtys, containerId, account }: GivePayload) {
        const pool = findPool(ctx, poolId);
        const actor = ctx.state.actors?.[actorId as ActorId];
        if (!actor) return ctx.fail('Character not found');
        const ids = Array.isArray(lineIds) ? new Set(lineIds.map((x) => String(x))) : null;
        const lines = pool.lines.filter((l) => !ids || ids.has(l.id));
        if (!lines.length) ctx.fail('Nothing to hand out');
        const n = handOut(ctx, pool, actor, lines, { qtys: qtys && typeof qtys === 'object' ? qtys : undefined, containerId, account });
        for (const l of lines) delete l.claim;
        return { given: n, closed: prune(ctx.state, pool) };
      },
    },

    // Player (or GM): claim a line of a shared pool for one of their runners, or drop the claim (actorId null). { poolId, lineId, actorId }
    'loot/claim': {
      role: 'any',
      handler(ctx: ActionContext, { poolId, lineId, actorId }: ClaimPayload) {
        const pool = findPool(ctx, poolId);
        if (!ctx.isGM && !pool.shared) ctx.fail('Loot pool not found');
        const line = findLine(ctx, pool, lineId);
        if (line.claim && !ctx.isGM && !ctx.owns(line.claim.actorId)) ctx.fail('Already claimed by {name}', { name: ctx.state.actors?.[line.claim.actorId]?.name || '?' });
        if (!actorId) {
          delete line.claim;
          return { ok: true };
        }
        const actor = ctx.state.actors?.[actorId];
        if (!actor) return ctx.fail('Character not found');
        if (!ctx.owns(actor.id)) ctx.fail('That is not your character');
        line.claim = { actorId: actor.id, userId: ctx.user.id, ts: ctx.now };
        ctx.emitTo('gm', 'sfx', { id: 'notify' });
        return { ok: true };
      },
    },

    // GM: confirm the split of a shared pool — every claimed line goes to its claimant (nuyen to their default account). { poolId }
    'loot/confirm': {
      handler(ctx: ActionContext, { poolId }: LinePayload) {
        const pool = findPool(ctx, poolId);
        const byActor = new Map<ActorId, LootLine[]>();
        for (const l of pool.lines) if (l.claim && ctx.state.actors?.[l.claim.actorId]) byActor.set(l.claim.actorId, [...(byActor.get(l.claim.actorId) || []), l]);
        if (!byActor.size) ctx.fail('Nobody claimed anything yet');
        for (const [id, lines] of byActor) {
          handOut(ctx, pool, ctx.state.actors[id], lines, {});
          for (const l of lines) delete l.claim;
        }
        return { given: [...byActor.values()].reduce((n, l) => n + l.length, 0), closed: prune(ctx.state, pool) };
      },
    },
  },

  // Players: the pools on the party table, without the GM note.
  filter(view) {
    if (!view.loot) return;
    view.loot = { pools: (view.loot.pools || []).filter((p) => p.shared).map(({ note: _note, ...p }) => p) };
  },
};

export default mod;
