// Money and items between characters.
// - Credsticks (SR5 p. 442, shared/credsticks.ts): load nuyen from a SIN account onto a certified stick, or unload it.
// - Wire transfers: nuyen from one of a runner's accounts to another character's bank account (logged on both statements).
// - Offers: a runner offers weapons / armor / gear to another character; nothing moves until the receiver's player (or
//   the GM) accepts. A bag goes with what it holds; a credstick with its balance.
// Docs: docs/modules/trade.md. Tests: node tools/test-trade.ts.

import { CASH, defaultAccount, findSin, accountsOf } from '../../shared/bank.ts';
import {
  bankFunds, credstickCapacity, hasLiveSin, isCredstick, looseCash, stickCredit,
} from '../../shared/credsticks.ts';
import { nuyen as fmtNuyen } from '../../shared/util.ts';
import { isUnarmed } from '../../client/modules/sheet/inventory.ts';
import { addHistory, resolveAccount } from '../lib/history.ts';
import { checkPayment, settleCash } from '../lib/wallet.ts';
import { formatSource } from '../lib/i18n.ts';
import { biName, getActor, requireOwn, requireReach } from './10-characters.ts';
import { sinIdentity } from '../../shared/sins.ts';
import type {
  ActionContext, Actor, ActorId, Container, I18nParams, ServerModule, TableState, TradeItem, TradeList, TradeOffer, TradeState, UserId,
} from '../../shared/types.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;

/** Marks a translatable key for tools/i18n-check.ts. */
const tk = (s: string): string => s;

const TRADE_LISTS: TradeList[] = ['weapons', 'armor', 'gear'];
const MAX_OFFERS = 100;
const MAX_ITEMS = 20;
const MAX_WIRE = 1e8;

const int = (v: unknown, d = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : d;
};
const str = (v: unknown, max = 200): string => String(v ?? '').trim().slice(0, max);
const listed = (v: unknown): v is TradeList => TRADE_LISTS.includes(v as TradeList);

function trade(state: TableState): TradeState {
  if (!state.trade || typeof state.trade !== 'object' || !Array.isArray(state.trade.offers)) state.trade = { offers: [] };
  return state.trade;
}

function ownersOf(state: TableState, actorId: ActorId): UserId[] {
  return Object.values(state.users || {})
    .filter((u) => (u.characterIds || []).includes(actorId))
    .map((u) => u.id);
}

/** Log entry seen by the owners of these characters and the GM. */
function tradeLog(ctx: ActionContext, actorIds: ActorId[], key: string, params: I18nParams): void {
  const to = [...new Set([...actorIds.flatMap((id) => ownersOf(ctx.state, id)), 'gm'])];
  ctx.log({ kind: 'shop', userId: ctx.user.id, author: 'Trade', authorI18n: { key: 'Trade' }, i18n: { key, params }, to });
}

function history(a: Actor, key: string, params: I18nParams, nuyen: number, account: string, internal = false): void {
  addHistory(a, { text: formatSource(key, params), i18n: { key, params }, nuyen, ...(internal ? { internal: true } : {}) }, Date.now(), { account });
}

const qtyOf = (list: TradeList, it: Loose): number => (list === 'gear' || (list === 'weapons' && it.qty !== undefined && it.qty !== null) ? Math.max(0, int(it.qty, 1)) : 1);
const stackable = (list: TradeList, it: Loose): boolean => list === 'gear' || (list === 'weapons' && it.qty !== undefined && it.qty !== null);

function findItem(ctx: ActionContext, a: Actor, list: unknown, itemId: unknown): Loose {
  if (!listed(list)) return ctx.fail('Unknown list: {list}', { list: String(list) });
  const arr: Loose[] = Array.isArray((a as Loose)[list]) ? (a as Loose)[list] : [];
  const it = arr.find((x) => x && x.id === itemId);
  if (!it) return ctx.fail('Item not found');
  return it;
}

/** The container a gear item opens (a bag), if any. */
const bagOf = (a: Actor, it: Loose): Container | undefined => (Array.isArray(a.containers) ? a.containers : []).find((c) => c && c.itemId === it.id);

/** Items inside a container, bags inside it included (their contents too). */
function contentsOf(a: Actor, containerId: string, seen = new Set<string>()): { list: TradeList; it: Loose }[] {
  if (seen.has(containerId)) return [];
  seen.add(containerId);
  const out: { list: TradeList; it: Loose }[] = [];
  for (const list of TRADE_LISTS) {
    for (const it of Array.isArray((a as Loose)[list]) ? ((a as Loose)[list] as Loose[]) : []) {
      if (!it || it.location !== containerId) continue;
      out.push({ list, it });
      const inner = list === 'gear' ? bagOf(a, it) : undefined;
      if (inner) out.push(...contentsOf(a, inner.id, seen));
    }
  }
  return out;
}

/** What can never be handed over: implant weapons, natural attacks, vehicle mounts, unarmed. */
function checkGivable(ctx: ActionContext, list: TradeList, it: Loose): void {
  if (list === 'weapons' && (it.augId || it.natural || it.vehicleId || isUnarmed(it))) ctx.fail('{item} cannot be handed over', { item: biName(it) });
}

/** An item named in an offer: still there, enough units, within the giver's reach (players). */
function checkOffered(ctx: ActionContext, from: Actor, entry: { list: unknown; itemId: unknown; qty?: unknown }): { list: TradeList; it: Loose; qty: number } {
  const it = findItem(ctx, from, entry.list, entry.itemId);
  const list = entry.list as TradeList;
  checkGivable(ctx, list, it);
  requireReach(ctx, from, it);
  const have = qtyOf(list, it);
  if (have < 1) ctx.fail('No copy left of {item}', { item: biName(it) });
  const qty = stackable(list, it) ? Math.max(1, int(entry.qty ?? have, have)) : 1;
  if (qty > have) ctx.fail('Only {n} left of {item}', { n: have, item: biName(it) });
  return { list, it, qty };
}

/** Move the offered items from one character to the other. Returns the credstick balance that moved. */
function moveItems(ctx: ActionContext, from: Actor, to: Actor, offer: TradeOffer, location: string): number {
  const F = from as Loose;
  const T = to as Loose;
  const planned = offer.items.map((e) => checkOffered(ctx, from, e));
  let credit = 0;
  const containerIds = new Map<string, string>(); // giver's container id → receiver's
  const moved: { list: TradeList; src: Loose; copy: Loose }[] = [];
  const take = (list: TradeList, it: Loose, qty: number, loc: string): Loose => {
    const copy: Loose = JSON.parse(JSON.stringify(it));
    copy.id = ctx.uid(list === 'weapons' ? 'wpn' : list === 'armor' ? 'arm' : 'itm');
    copy.location = loc;
    delete copy.chummerGuid; // the item now lives on another sheet (and another Chummer file)
    if (list === 'gear') copy.active = false;
    else copy.equipped = false;
    if (copy.bonded) copy.bonded = false; // a focus must be bonded again by its new owner (SR5 p. 318)
    if (stackable(list, it) && qty < qtyOf(list, it)) {
      copy.qty = qty;
      it.qty = qtyOf(list, it) - qty;
      delete copy.credit; // a stack's balance stays with the stack
    } else {
      moved.push({ list, src: it, copy });
      if (list === 'gear' && isCredstick(it)) credit += stickCredit(it);
    }
    if (!Array.isArray(T[list])) T[list] = [];
    T[list].push(copy);
    return copy;
  };
  const followBag = (giverItem: Loose, copy: Loose): void => {
    const bag = bagOf(from, giverItem);
    if (!bag || containerIds.has(bag.id)) return;
    const id = `bag_${copy.id}`;
    containerIds.set(bag.id, id);
    if (!Array.isArray(to.containers)) to.containers = [];
    to.containers.push({ ...bag, id, itemId: copy.id });
    copy.bagMade = true;
    for (const { list, it } of contentsOf(from, bag.id)) {
      if (moved.some((m) => m.src === it)) continue;
      const inner = take(list, it, qtyOf(list, it), containerIds.get(it.location) || id);
      if (list === 'gear') followBag(it, inner);
    }
  };
  for (const { list, it, qty } of planned) {
    if (moved.some((m) => m.src === it)) continue; // already inside an offered bag
    const copy = take(list, it, qty, location);
    if (list === 'gear' && moved.some((m) => m.src === it)) followBag(it, copy); // a whole bag: what it holds goes with it
  }
  // Remove what left whole, and the giver's containers that went with their bags.
  for (const { list, src } of moved) {
    F[list] = (F[list] as Loose[]).filter((x) => x !== src);
    if (list === 'gear' && F.matrix?.gearId === src.id) {
      // The runner's Matrix device left with it (as when it is looted, 41-loot).
      F.matrix = { ...F.matrix, device: '', rating: 0, attack: 0, sleaze: 0, dataProcessing: 0, firewall: 0 };
      delete F.matrix.gearId;
    }
  }
  if (containerIds.size && Array.isArray(from.containers)) from.containers = from.containers.filter((c) => !containerIds.has(c.id));
  return credit;
}

/** Players see the offers made by or to their characters. */
const involves = (o: TradeOffer, ids: Set<string>): boolean => ids.has(o.fromActorId) || ids.has(o.toActorId);

function findOffer(ctx: ActionContext, offerId: unknown): TradeOffer {
  const o = trade(ctx.state).offers.find((x) => x.id === offerId);
  if (!o) return ctx.fail('Offer not found');
  return o;
}

/** Drop the offers whose characters or items are gone (sold, handed over, deleted). */
function pruneOffers(state: TableState): void {
  const t = trade(state);
  t.offers = t.offers.filter((o) => {
    const from = state.actors?.[o.fromActorId] as Loose | undefined;
    if (!from || !state.actors?.[o.toActorId]) return false;
    return o.items.every((i) => listed(i.list) && Array.isArray(from[i.list]) && from[i.list].some((x: Loose) => x && x.id === i.itemId));
  });
}

const dropOffer = (ctx: ActionContext, o: TradeOffer): void => {
  trade(ctx.state).offers = trade(ctx.state).offers.filter((x) => x !== o);
};

/** The bank account that receives a wire: the default account if it is a SIN, else the first live SIN. */
function receivingAccount(ctx: ActionContext, a: Actor): string {
  const d = defaultAccount(a);
  if (d !== CASH) return d;
  const live = accountsOf(a).find((x) => x.sin && !x.burned);
  if (!live) return ctx.fail('{name} has no bank account: hand over a credstick instead', { name: a.name });
  return live.id;
}

const accountName = (a: Actor, account: string): string => (account === CASH ? 'Credsticks' : sinIdentity(findSin(a, account)) || '?');

interface LoadPayload { actorId?: unknown; itemId?: unknown; amount?: unknown; account?: unknown }
interface WirePayload { fromActorId?: unknown; toActorId?: unknown; amount?: unknown; account?: unknown; memo?: unknown }
interface OfferPayload { fromActorId?: unknown; toActorId?: unknown; items?: unknown; note?: unknown }
interface OfferIdPayload { offerId?: unknown; containerId?: unknown }

const mod: ServerModule = {
  name: 'trade',

  init(state) {
    const t = trade(state);
    t.offers = t.offers.filter((o) => o && typeof o === 'object' && typeof o.id === 'string' && Array.isArray(o.items));
    pruneOffers(state);
  },

  actions: {
    // Load a credstick from an account (amount > 0) or unload it into one (amount < 0). { actorId, itemId, amount, account? }
    // → { credit, capacity }. Without a live SIN, the account is the loose cash ('cash').
    'trade/loadStick': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, itemId, amount, account }: LoadPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        let it = findItem(ctx, a, 'gear', itemId);
        if (!isCredstick(it)) ctx.fail('{item} is not a certified credstick', { item: biName(it) });
        requireReach(ctx, a, it);
        const n = int(amount);
        if (!n || Math.abs(n) > MAX_WIRE) ctx.fail('Invalid amount');
        const acc = resolveAccount(a, account, (m) => ctx.fail(m));
        if (acc === CASH && hasLiveSin(a)) ctx.fail('Choose the SIN account the money comes from or goes to');
        const credit = stickCredit(it);
        const cap = credstickCapacity(it);
        if (n > 0) {
          if (credit + n > cap) ctx.fail('{item} holds at most {cap} ({have} loaded)', { item: biName(it), cap: fmtNuyen(cap), have: fmtNuyen(credit) });
          const have = acc === CASH ? looseCash(a) : bankFunds(a);
          if (have < n) ctx.fail('Insufficient funds: {cost} needed, {have} available', { cost: fmtNuyen(n), have: fmtNuyen(have) });
        } else if (credit < -n) ctx.fail('{item} only holds {have}', { item: biName(it), have: fmtNuyen(credit) });
        // A stack of sticks: one is taken off the stack and loaded.
        if (qtyOf('gear', it) > 1) {
          const one: Loose = { ...JSON.parse(JSON.stringify(it)), id: ctx.uid('itm'), qty: 1, credit: 0 };
          delete one.chummerGuid;
          it.qty = qtyOf('gear', it) - 1;
          delete it.credit;
          a.gear.push(one as Actor['gear'][number]);
          it = one;
        }
        it.credit = stickCredit(it) + n;
        if (!it.credit) delete it.credit;
        if (acc !== CASH) {
          // Two lines that net 0: the SIN statement and the credstick receipt.
          const p = { item: biName(it), amount: fmtNuyen(Math.abs(n)), account: accountName(a, acc) };
          if (n > 0) {
            history(a, tk('Loaded {amount} onto {item}'), p, -n, acc, true);
            history(a, tk('Loaded from {account}: {item}'), p, n, CASH, true);
          } else {
            history(a, tk('Unloaded {amount} from {item}'), p, -n, acc, true);
            history(a, tk('Unloaded to {account}: {item}'), p, n, CASH, true);
          }
        }
        return { itemId: it.id, credit: stickCredit(it), capacity: cap };
      },
    },

    // Wire nuyen to another character's bank account. { fromActorId, toActorId, amount, account?, memo? } → { account }
    'trade/wire': {
      role: 'any',
      handler(ctx: ActionContext, { fromActorId, toActorId, amount, account, memo }: WirePayload) {
        const from = getActor(ctx, fromActorId);
        requireOwn(ctx, fromActorId);
        const to = getActor(ctx, toActorId);
        if (to.id === from.id) ctx.fail('Choose another character');
        const n = int(amount);
        if (n <= 0 || n > MAX_WIRE) ctx.fail('Invalid amount');
        const acc = resolveAccount(from, account, (m) => ctx.fail(m));
        checkPayment(from, n, acc, (m, p) => ctx.fail(m, p as I18nParams));
        const into = receivingAccount(ctx, to);
        const note = str(memo, 120);
        from.nuyen = (Number(from.nuyen) || 0) - n;
        settleCash(from, -n, acc, ctx.uid); // from credsticks (through a reader): taken off the sticks
        to.nuyen = (Number(to.nuyen) || 0) + n;
        const out: I18nParams = note ? { name: to.name, memo: note } : { name: to.name };
        const inn: I18nParams = note ? { name: from.name, memo: note } : { name: from.name };
        history(from, note ? tk('Transfer to {name}: {memo}') : tk('Transfer to {name}'), out, -n, acc);
        history(to, note ? tk('Transfer from {name}: {memo}') : tk('Transfer from {name}'), inn, n, into);
        tradeLog(ctx, [from.id, to.id], tk('{from} wires {amount} to {to}'), { from: from.name, to: to.name, amount: fmtNuyen(n) });
        ctx.emitTo([...new Set([...ownersOf(ctx.state, to.id), 'gm'])], 'sfx', { id: 'cash' });
        return { account: into };
      },
    },

    // Offer items to another character. { fromActorId, toActorId, items: [{ list, itemId, qty? }], note? } → offer id
    'trade/offer': {
      role: 'any',
      handler(ctx: ActionContext, { fromActorId, toActorId, items, note }: OfferPayload) {
        const from = getActor(ctx, fromActorId);
        requireOwn(ctx, fromActorId);
        const to = getActor(ctx, toActorId);
        if (to.id === from.id) ctx.fail('Choose another character');
        if (!Array.isArray(items) || !items.length) ctx.fail('Choose at least one item');
        if (items.length > MAX_ITEMS) ctx.fail('Too many items');
        const t = trade(ctx.state);
        const busy = new Set(t.offers.filter((o) => o.fromActorId === from.id).flatMap((o) => o.items.map((i) => i.itemId)));
        const seen = new Set<string>();
        const lines: TradeItem[] = (items as Loose[]).map((e) => {
          const { list, it, qty } = checkOffered(ctx, from, (e || {}) as { list: unknown; itemId: unknown; qty?: unknown });
          if (seen.has(it.id)) ctx.fail('{item} is listed twice', { item: biName(it) });
          seen.add(it.id);
          if (busy.has(it.id)) ctx.fail('{item} is already offered to someone', { item: biName(it) });
          const line: TradeItem = { list, itemId: it.id, qty, name: biName(it) };
          if (list === 'gear' && isCredstick(it) && stickCredit(it)) line.credit = stickCredit(it);
          const bag = list === 'gear' ? bagOf(from, it) : undefined;
          if (bag) line.contents = contentsOf(from, bag.id).length;
          return line;
        });
        const offer: TradeOffer = { id: ctx.uid('trd'), ts: ctx.now, fromActorId: from.id, toActorId: to.id, userId: ctx.user.id, items: lines };
        const n = str(note, 200);
        if (n) offer.note = n;
        t.offers.push(offer);
        if (t.offers.length > MAX_OFFERS) t.offers.splice(0, t.offers.length - MAX_OFFERS);
        tradeLog(ctx, [from.id, to.id], tk('{from} offers {items} to {to}'), { from: from.name, to: to.name, items: lines.map((l) => (l.qty > 1 ? { t: '{name} ×{n}', params: { name: l.name, n: l.qty } } : l.name)) });
        ctx.emitTo([...new Set([...ownersOf(ctx.state, to.id), 'gm'])], 'sfx', { id: 'notify' });
        return offer.id;
      },
    },

    // The receiver (or the GM) takes the offer: the items move, into one of the receiver's containers if given. { offerId, containerId? }
    'trade/accept': {
      role: 'any',
      handler(ctx: ActionContext, { offerId, containerId }: OfferIdPayload) {
        const o = findOffer(ctx, offerId);
        if (!ctx.owns(o.toActorId)) ctx.fail('This offer is not for your character');
        const from = getActor(ctx, o.fromActorId);
        const to = getActor(ctx, o.toActorId);
        let location = 'on';
        if (containerId !== undefined && containerId !== null && containerId !== '' && containerId !== 'on') {
          const c = (Array.isArray(to.containers) ? to.containers : []).find((x) => x && x.id === containerId);
          if (!c) ctx.fail('Container not found');
          location = c!.id;
        }
        // The giver must still hold everything, within reach (checked by moveItems before anything moves).
        const credit = moveItems(ctx, from, to, o, location);
        if (credit) {
          // The sticks' balances leave the giver's total and join the receiver's (credstick receipts on both sides).
          const moved = Math.min(credit, Math.max(0, Number(from.nuyen) || 0));
          from.nuyen = (Number(from.nuyen) || 0) - moved;
          to.nuyen = (Number(to.nuyen) || 0) + moved;
          history(from, tk('Credsticks handed to {name}'), { name: to.name }, -moved, CASH);
          history(to, tk('Credsticks received from {name}'), { name: from.name }, moved, CASH);
        }
        dropOffer(ctx, o);
        pruneOffers(ctx.state); // other offers that named an item that just left
        tradeLog(ctx, [from.id, to.id], tk('{to} accepts {items} from {from}'), { from: from.name, to: to.name, items: o.items.map((l) => (l.qty > 1 ? { t: '{name} ×{n}', params: { name: l.name, n: l.qty } } : l.name)) });
        ctx.emitTo([...new Set([...ownersOf(ctx.state, from.id), 'gm'])], 'sfx', { id: credit ? 'cash' : 'notify' });
        return { credit };
      },
    },

    // The receiver turns the offer down. { offerId }
    'trade/decline': {
      role: 'any',
      handler(ctx: ActionContext, { offerId }: OfferIdPayload) {
        const o = findOffer(ctx, offerId);
        if (!ctx.owns(o.toActorId)) ctx.fail('This offer is not for your character');
        dropOffer(ctx, o);
        const from = ctx.state.actors[o.fromActorId];
        const to = ctx.state.actors[o.toActorId];
        tradeLog(ctx, [o.fromActorId, o.toActorId], tk('{to} declines the offer of {from}'), { from: from?.name || '?', to: to?.name || '?' });
        return true;
      },
    },

    // The giver takes the offer back. { offerId }
    'trade/cancel': {
      role: 'any',
      handler(ctx: ActionContext, { offerId }: OfferIdPayload) {
        const o = findOffer(ctx, offerId);
        if (!ctx.owns(o.fromActorId)) ctx.fail('This offer is not yours');
        dropOffer(ctx, o);
        return true;
      },
    },
  },

  // Players: the offers made by or to their characters.
  filter(view, user) {
    if (!view.trade) return;
    const mine = new Set<string>(user.characterIds || []);
    view.trade = { offers: (view.trade.offers || []).filter((o) => involves(o, mine)) };
  },
};

export default mod;
