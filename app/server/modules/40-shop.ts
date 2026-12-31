// Shop module: gear catalog price authority, player purchases/sales, GM approval queue, fixer specials, lifestyles
// (several per actor, with upgrades), upgrades installed on owned items (weapon accessories, armor/vehicle mods),
// martial arts (GM gifts; players learn them through training, 50-training.ts).
// State slice: state.shop (see ARCHITECTURE.md > Shop & « Upgrades »). Pricing rules are shared with the client
// (client/modules/shop/rules.js), lifestyle costs with shared/lifestyle.js.
import { biName, storedCategory, storedNames } from '../../shared/names.ts';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nuyen, deepClone } from '../../shared/util.ts';
import {
  SHOP_FILES, FILE_LABELS, GRADES, DEVICE_GEAR, UPGRADE_FILES, quote, targetList, parseAvailString, itemName,
  evalFormula, magicLoss, allowedGrades, fold, accessoryFit, accessoryMoveProblem, MOUNT_LABELS, accessoryEffects, armorCapacity, armorModFit, vehicleVars,
  vehicleModFit, changePart, putChange, installMount, mountQuote, optionsQuote, vehicleModStats, vehicleModMaxRating, martialKarma, lowersRent, upgradeAvail,
  AVAIL_TEST_MODES, availTestable, needsAvailTest, availBaseHours, availOutcome, durationText, matchAvailTests, clampOverpay, overpaySurcharge, applyDiscounts,
} from '../../client/modules/shop/rules.ts';
import { rollDice, skillPool, derive, SKILL_BY_ID, isMagicSkill } from '../../shared/sr5.ts';
import { softKind } from '../../shared/skillsofts.ts';
import { addFactoryMounts, mountCode, mountFrom, mountMisfit, mountTraits, releaseWeapons, vehicleMounts, weaponOnMount } from '../../shared/mounts.ts';
import { PLACE_ID_RE } from '../../shared/mount-places.ts';
import { BOOK_NAMES, VEHICLE_BOOKS } from '../../shared/garage.ts';
import { vehicleBooks } from '../lib/books/vehicle-books.ts';
import { catalogWeapon } from '../lib/vehicles.ts';
import { hostProblem, canHoldGear, isDeviceGear, wareCapacity, needsParent, implantOnlyGear, oncePerHost, customizes, addsToParentEssence, ownedCapacityUsed, capacityHost, builtInSubsystems, lacksIncluded } from '../../shared/implants.ts';
import { contactSheet } from '../../shared/contacts.ts';
import { performRoll } from './10-characters.ts';
import { HOME_LAYOUTS, homeLayout, homeMoveCost } from '../../shared/home.ts';
import { placeAt, samePlace } from '../../shared/city.ts';
import { activeCity } from '../lib/city.ts';
import { archiveHomeMap, createHomeMap, ensureHomeMaps, homeMapsFor, rebuildHomeMap } from '../lib/home-map.ts';
import { monthlyCost, settleLifestyles, primaryLifestyle, lifestyleFromCatalog, qualityFromCatalog, qualityProblem, baseOf } from '../../shared/lifestyle.ts';
import { removeBonus, weaponFromStats, bakeItemBonus } from '../lib/augment.ts';
import { formatSource } from '../lib/i18n.ts';
import { addHistory, resolveAccount } from '../lib/history.ts';
import { checkPayment, settleCash } from '../lib/wallet.ts';
import { isCredstick, stickCredit, fundsOf } from '../../shared/credsticks.ts';
import { canPayWith, defaultAccount, findSin } from '../../shared/bank.ts';
import { sinIdentity } from '../../shared/sins.ts';
import { fillActorRefs } from '../lib/bookrefs.ts';
import { completeItemNames, thrownGearToWeapons } from './10-characters.ts';
import { normalizeMagazines, isUnarmed } from '../../client/modules/sheet/inventory.ts';
import type {
  ActionContext, Actor, ActorId, AvailRollInfo, AvailTest, ContactSheet, Legality, RollRecord, BiName, CatalogFile, CatalogItem, Contact, HistoryEntry, I18nEntry, I18nMessage, I18nParams, I18nParamValue, OrderLine, ServerEvents, ServerModule,
  ShopOrder, ShopSpecial, ShopState, ShopSettings, ShopStore, TableState, UserId, Lifestyle, FenceBuyer, FenceDeal, FenceItem, FenceMethod, FenceStatus, SaleApproval, ShopDiscount, ShopTrade, ShopBundle, ShopBundleItem, Vehicle
} from '../../shared/types.ts';

/** Catalog entries, owned items and their sub-items are read generically here (fields differ per catalog file / actor list). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;
/** An actor read generically: its lists are indexed by name (`actor[list]`) and its items built field by field. */
type ShopActor = Loose & Pick<Actor, 'id' | 'name'>;
/** A catalog entry (data/catalog/*.json), stats read field by field. */
type Cat = CatalogItem<Loose>;
/** Catalog index entry: item + its catalog file. */
interface IndexEntry {
  item: Cat;
  file: CatalogFile;
}
/** One element of a list param (order lines, notes). */
type ParamItem = string | number | boolean | null | BiName | I18nMessage;
/** A note returned to the buyer: French key + params. */
type Note = I18nEntry;
/** A raw cart line (client payload: every field is validated by resolveLine). */
interface CartLine {
  ref?: string;
  qty?: number;
  rating?: number | null;
  grade?: string;
  price?: number;
  setMatrix?: boolean;
  /** Skillsoft: its skill (active skill id, or the knowledge / language skill's name). */
  choice?: string;
  /** Upgrades: weapon / armor / vehicle / lifestyle id. Cyberware / gear: the owned implant it goes into (shared/implants.ts). */
  target?: { itemId?: string };
  targetId?: string;
  /** Accessories: the mount point. Vehicle mods: OrderLine.mount. */
  mount?: string;
  /** A new weapon mount (OrderLine). */
  place?: string;
  gun?: string;
  /** Vehicle part: the fitted one to change (OrderLine). */
  change?: string;
  /** New lifestyle (qty = months paid). */
  lifestyleName?: string;
  label?: string;
  primary?: boolean;
}
/** A rules message: French key string, or { key, params }. */
type RuleMessage = string | { key: string; params?: I18nParams };
/** Simulated upgrade targets of one order (deep clones). */
type Sim = Map<string, Loose>;

/** Marks a translatable key for tools/i18n-check.ts (English in client/i18n/en/shop.json). */
const tk = (s: string): string => s;

const CATALOG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'catalog');
const LISTS: string[] = ['weapons', 'armor', 'augmentations', 'gear', 'vehicles'];
const MAX_ORDERS = 400;
const APPROVAL_MODES: string[] = ['never', 'restricted', 'always'];
/** Nested list of each upgradable actor list. */
const SUB_OF: Record<string, string> = { weapons: 'accessories', armor: 'mods', vehicles: 'mods', lifestyles: 'qualities' };
/** Is this catalog file sold as an upgrade (installed on an owned item)? */
const isUpgradeFile = (f: string): boolean => !!UPGRADE_FILES[f as keyof typeof UPGRADE_FILES];

// ---------------------------------------------------------------------------
// Catalog index (server-side price authority)
// ---------------------------------------------------------------------------
const INDEX = new Map<string, IndexEntry>(); // catalog id -> { item, file }
const BY_NAME = new Map<string, IndexEntry>(); // folded English/French name -> { item, file } (to price legacy items without catalogId)
const MARTIAL = new Map<string, Cat>(); // martial art style id -> style (karma, data/catalog/martialarts.json)

function loadCatalogs() {
  INDEX.clear();
  BY_NAME.clear();
  MARTIAL.clear();
  for (const file of SHOP_FILES) {
    const p = path.join(CATALOG_DIR, `${file}.json`);
    let list: Cat[] = [];
    try {
      list = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (err) {
      console.warn(`[shop] catalog ${file}.json missing or invalid (run npm run build:catalog)`);
      continue;
    }
    for (const item of list) {
      const entry: IndexEntry = { item, file: file as CatalogFile };
      INDEX.set(item.id, entry);
      if (isUpgradeFile(file) || file === 'lifestyles') continue; // legacy name lookup: owned items only
      for (const n of [item.name, item.nameFr]) {
        const k = fold(n);
        if (k && !BY_NAME.has(k)) BY_NAME.set(k, entry);
      }
    }
  }
  try {
    for (const m of JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, 'martialarts.json'), 'utf8'))) MARTIAL.set(m.id, m);
  } catch {
    console.warn('[shop] catalog martialarts.json missing or invalid (run npm run build:catalog)');
  }
}
loadCatalogs();

/** Catalog item by id (or undefined). */
const catalogItem = (id: string): Cat | undefined => INDEX.get(id)?.item;

/** Catalog entry of an owned item (by catalogId, else by name), or null. */
const catalogOf = (it: Loose | null | undefined): IndexEntry | null => (it?.catalogId && INDEX.get(it.catalogId)) || (it?.name ? BY_NAME.get(fold(it.name)) : null) || null;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function storeDefaults(): ShopSettings {
  return {
    open: true,
    markup: 0,
    sellRate: 50,
    maxAvail: 12,
    allowRestricted: true,
    allowForbidden: false,
    approval: 'restricted',
    availTest: 'required',
    availFree: 0,
    saleApproval: 'never',
    categories: Object.fromEntries(SHOP_FILES.map((f) => [f, true])),
    specials: [],
    bundles: [],
  };
}
function defaults(): Omit<ShopState, 'stores' | 'street'> {
  return { orders: [], availTests: [], fenceRating: 3, fences: [], discounts: [], trades: [] };
}
/** Per-shop fields of older saves (one shop at the top of state.shop), moved into the first shop. */
const STORE_FIELDS = [...Object.keys(storeDefaults()), 'removedSeedIds'] as Array<keyof ShopSettings>;
/** The shop of the seed deals (data/seed/shop.json): today's Cabana, the first shop of older saves. */
const SEED_STORE = 'cabana';
const MAX_STORES = 30;

/** The street (`state.shop.street`): no shop at all — unknown sources and the runner's contacts. Its own settings, no deals. */
const STREET_ID = 'street';
const isStreet = (st: ShopStore): boolean => st.id === STREET_ID;
/** Where the request shops: the street (no id / 'street'), else a shop by id. Players only reach shops meant for their runner. */
function storeOf(ctx: ActionContext, storeId: unknown, actor?: { id: ActorId } | null): ShopStore {
  const id = str(storeId, 80);
  if (!id || id === STREET_ID) return ctx.state.shop.street;
  const st = ctx.state.shop.stores.find((x) => x.id === id);
  if (!st || (!ctx.isGM && actor && st.forActorIds?.length && !st.forActorIds.includes(actor.id))) return ctx.fail('Shop not found');
  return st;
}
/** Fails when a player's shop (or the street) is closed. */
function checkOpen(ctx: ActionContext, store: ShopStore): void {
  if (!ctx.isGM && !store.open) failClosed(ctx, store);
}
function failClosed(ctx: ActionContext, store: ShopStore): never {
  if (isStreet(store)) return ctx.fail('No one is selling right now');
  return ctx.fail('{shop} can’t be reached right now', { shop: store.name });
}
/** A bundle in any shop. */
function findBundle(shop: ShopState, id: unknown): { b: ShopBundle; store: ShopStore } | null {
  for (const store of shop.stores) {
    const b = (store.bundles || []).find((x) => x.id === id);
    if (b) return { b, store };
  }
  return null;
}
/** Missing / invalid settings of a shop filled in (older saves, new shops). */
function normalizeStore(st: ShopStore): void {
  const d = storeDefaults();
  const loose = st as unknown as Loose;
  for (const [k, v] of Object.entries(d)) if (loose[k] === undefined) loose[k] = v;
  st.categories = { ...d.categories, ...(st.categories || {}) };
  if (!Array.isArray(st.specials)) st.specials = [];
  if (!Array.isArray(st.bundles)) st.bundles = [];
  if (!Array.isArray(st.removedSeedIds)) st.removedSeedIds = [];
  if (!SALE_APPROVALS.includes(st.saleApproval)) st.saleApproval = d.saleApproval;
  if (!AVAIL_TEST_MODES.includes(st.availTest)) st.availTest = d.availTest;
  if (!APPROVAL_MODES.includes(st.approval)) st.approval = d.approval;
  st.name = String(st.name || '').slice(0, 80) || 'Shop';
}
/** A deal (special) in any shop. */
function findSpecial(shop: ShopState, id: unknown): { sp: ShopSpecial; store: ShopStore } | null {
  for (const store of shop.stores) {
    const sp = store.specials.find((x) => x.id === id);
    if (sp) return { sp, store };
  }
  return null;
}

const int = (v: unknown, d = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : d;
};
const clampInt = (v: unknown, lo: number, hi: number, d: number): number => Math.max(lo, Math.min(hi, int(v, d)));
const str = (v: unknown, max = 200): string => String(v ?? '').trim().slice(0, max);
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** ctx.fail with a rules message: French key string, or { key, params }. */
function failWith(ctx: ActionContext, m: RuleMessage): never {
  if (typeof m === 'string') ctx.fail(m);
  return ctx.fail(m.key, m.params);
}

function ownersOf(state: TableState, actorId: ActorId): UserId[] {
  return Object.values(state.users || {})
    .filter((u) => (u.characterIds || []).includes(actorId))
    .map((u) => u.id);
}

function getActor(ctx: ActionContext, actorId: unknown): ShopActor {
  const actor = ctx.state.actors?.[actorId as ActorId];
  if (!actor) return ctx.fail('Character not found');
  if (!ctx.owns(actorId as ActorId)) ctx.fail("That is not your character");
  return actor;
}

function notifyOwners<E extends keyof ServerEvents>(ctx: ActionContext, actorId: ActorId, event: E, data: ServerEvents[E]): void {
  const targets = [...new Set([...ownersOf(ctx.state, actorId), 'gm'])];
  ctx.emitTo(targets, event, data);
}

/** Shop log entry (visible to the actor's owners and the GM): key = English text with {placeholders}, translated by the client. */
function shopLog(ctx: ActionContext, actorId: ActorId, key: string, params: I18nParams): void {
  ctx.log({ kind: 'shop', userId: ctx.user.id, author: 'Shop', authorI18n: { key: 'Shop' }, i18n: { key, params }, to: [...new Set([...ownersOf(ctx.state, actorId), 'gm'])] });
}

/** Actor history entry: { text (French), i18n: { key, params } } + nuyen / karma delta. */
function history(actor: ShopActor, key: string, params: I18nParams, delta: number, karma?: number, account?: string): void {
  const h: Omit<HistoryEntry, 'id' | 'ts'> = { text: formatSource(key, params), i18n: { key, params } };
  if (delta) h.nuyen = delta;
  if (karma) h.karma = karma;
  addHistory(actor, h, Date.now(), { account });
}

/** Payment account sent by a client (validated; absent → the actor's default account). */
const askedAccount = (ctx: ActionContext, actor: ShopActor, account: unknown): string => resolveAccount(actor, account, (m) => ctx.fail(m));

function pushOrder(shop: ShopState, order: ShopOrder): void {
  shop.orders.push(order);
  if (shop.orders.length > MAX_ORDERS) {
    // Drop the oldest resolved orders first; never drop pending ones.
    let excess = shop.orders.length - MAX_ORDERS;
    shop.orders = shop.orders.filter((o) => {
      if (excess > 0 && o.status !== 'pending') {
        excess--;
        return false;
      }
      return true;
    });
  }
}

type Named = { name?: string; nameEn?: string; nameFr?: string };
/** Name fields of an owned item, copied on an order line. */
const namesOf = (it: Named): { name: string } & Named => ({ name: String(it.name || ''), ...(it.nameEn ? { nameEn: it.nameEn } : {}), ...(it.nameFr ? { nameFr: it.nameFr } : {}) });
/** One order line as a translatable value: « Name (ind. 3) [Alphaware] ×2 → Target ». */
function lineText(l: Omit<Partial<OrderLine>, 'target'> & { target?: Named }): string | BiName | I18nMessage {
  let v: string | BiName | I18nMessage = biName(l);
  if (l.rating) v = { t: tk('{name} (rtg {rating})'), params: { name: v, rating: l.rating } };
  if (l.traits?.length) v = { t: '{name} ({options})', params: { name: v, options: l.traits.map((x) => ({ t: x })) } };
  if (l.grade && l.grade !== 'standard') v = { t: '{name} [{grade}]', params: { name: v, grade: GRADES[l.grade] ? { t: GRADES[l.grade].label } : l.grade } };
  if ((l.qty ?? 0) > 1) v = { t: '{name} ×{n}', params: { name: v, n: l.qty! } };
  if (l.change) v = { t: tk('{name}, changed'), params: { name: v } };
  if (l.target?.name) v = { t: tk('{name} → {target}'), params: { name: v, target: biName(l.target) } };
  return v;
}
/** Order lines as a translatable list param (rendered « a, b, c »). */
const summary = (items: OrderLine[]): ParamItem[] => items.map(lineText);
/** Notes ({ key, params }) as a translatable list param. */
const notesParam = (notes: Note[]): ParamItem[] => notes.map((n) => ({ t: n.key, ...(n.params ? { params: n.params } : {}) }));

// ---------------------------------------------------------------------------
// Upgrade targets (weapon / armor / vehicle / lifestyle owned by the actor)
// ---------------------------------------------------------------------------
/** Full catalog value of an owned item (for « Weapon Cost » / « Armor Cost » / « Vehicle Cost » formulas), or null. */
function baseValue(it: Loose | null | undefined): number | null {
  if (Number.isFinite(Number(it?.paid)) && it!.paid !== null && it!.paid !== '') return Number(it!.paid);
  const e = catalogOf(it);
  if (!e) return null;
  try {
    return quote(e.item, { rating: it!.rating }).unitCost;
  } catch {
    return null;
  }
}

/**
 * Target of an upgrade line. `sim` = Map of simulated targets (deep clones) so several lines of one order are checked together.
 * → { list, sub, target (clone), real (actor's item), cat (catalog item of the target or null) }
 */
function upgradeTarget(ctx: ActionContext, actor: ShopActor, file: string, raw: CartLine, sim: Sim) {
  const { list, sub } = UPGRADE_FILES[file as keyof typeof UPGRADE_FILES] as { list: string; sub: string };
  const id = str(raw?.target?.itemId ?? raw?.targetId, 80);
  if (!id) ctx.fail('Choose what to install this item on');
  const real: Loose | undefined = (Array.isArray(actor[list]) ? actor[list] : []).find((x: Loose) => x && x.id === id);
  if (!real) return ctx.fail('Target item not found');
  const key = `${list}:${id}`;
  if (!sim.has(key)) sim.set(key, deepClone(real));
  const target = sim.get(key)!;
  if (!Array.isArray(target[sub])) target[sub] = [];
  return { list, sub, target, real, cat: list === 'lifestyles' ? null : catalogOf(real)?.item || null };
}

/** Price + fit of an upgrade line on its (simulated) target; pushes the planned sub-item on the simulated target. */
function priceUpgrade(ctx: ActionContext, actor: ShopActor, file: string, item: Cat, raw: CartLine, sim: Sim, store: ShopStore): Loose {
  const t = upgradeTarget(ctx, actor, file, raw, sim);
  const out = { target: { list: t.list, itemId: t.real.id, ...namesOf(t.real) } };
  if (file === 'lifestylequalities') {
    const problem = qualityProblem(t.target, item, catalogItem);
    if (problem) failWith(ctx, problem);
    const q = quote(item, { markup: 0 });
    const before = monthlyCost(t.target);
    t.target.qualities.push(qualityFromCatalog(item, { cost: q.base }));
    const delta = monthlyCost(t.target) - before;
    // Upgrades are monthly; already-paid months are topped up with the difference (nothing back when it lowers the rent).
    const months = Math.max(0, int(t.real.monthsPaid));
    return { ...out, q, unitCost: Math.max(0, delta) * months, monthlyDelta: delta, monthlyCost: q.base, ...(lowersRent(item) ? { lowersRent: true } : {}) };
  }
  // « +2R » items (availRelative): availability added to the target's (SR5 p.433 Smartgun System, Internal).
  const targetQ = t.cat ? (() => {
    try {
      return quote(t.cat, { rating: t.real.rating });
    } catch {
      return null;
    }
  })() : null;
  const priced = (o: Loose) => upgradeAvail(quote(item, o), item, targetQ);
  if (file === 'accessories') {
    const value = baseValue(t.real);
    if (item.stats?.targetCost && value === null) ctx.fail('Unknown price for {weapon}: cannot price {item}', { weapon: biName(t.real), item: biName(item) });
    const q = priced({ rating: raw.rating, markup: store.markup, vars: { WeaponCost: value ?? 0 } });
    const fit = accessoryFit(t.target, t.cat, item, { mount: raw.mount === undefined ? undefined : str(raw.mount, 20) });
    if (fit.problem) failWith(ctx, fit.problem);
    t.target.accessories.push({ catalogId: item.id, mount: fit.mount });
    return { ...out, q, unitCost: q.unitCost, mount: fit.mount };
  }
  if (file === 'armormods') {
    const value = baseValue(t.real);
    if (item.stats?.targetCost && value === null && /ArmorCost/.test(item.costFormula || '')) ctx.fail('Unknown price for {weapon}: cannot price {item}', { weapon: biName(t.real), item: biName(item) });
    const cap = armorCapacity(t.target, t.cat);
    const q = priced({ rating: raw.rating, markup: store.markup, vars: { ArmorCost: value ?? 0, Capacity: cap } });
    const fit = armorModFit(t.target, t.cat, item, q.rating);
    if (fit.problem) failWith(ctx, fit.problem);
    t.target.mods.push({ catalogId: item.id, capacity: fit.need });
    return { ...out, q, unitCost: q.unitCost, capacity: fit.need };
  }
  // vehiclemods
  const value = baseValue(t.real);
  const change = str(raw.change, 60);
  if (change) {
    const gun = str(raw.gun, 80);
    const code = str(raw.mount, 60);
    const place = str(raw.place, 60);
    const size = item.stats?.mount?.size;
    const c = changePart(t.target, t.cat, item, change, {
      rating: raw.rating, code, r5: vehicleBooks(ctx.state.shop, ctx.table).includes('R5'), markup: store.markup, value, weapon: weaponOnMount((actor as Actor).weapons, change), armed: !!gun, quoteOf: (o) => priced({ ...o, markup: store.markup }),
      ...(PLACE_ID_RE.test(place) ? { place } : {}),
    });
    if (c.problem) failWith(ctx, c.problem);
    putChange(t.target, c);
    const mount = size ? mountFrom(size, code) : null;
    const traits = mount ? mountTraits(mount) : [];
    return {
      ...out, q: { ...c.q, rating: item.rating ? c.next!.rating : null }, unitCost: c.q.unitCost, slots: c.need, change,
      ...(mount && mountCode(mount) ? { mount: mountCode(mount) } : {}), ...(traits.length ? { traits } : {}), ...(PLACE_ID_RE.test(place) ? { place } : {}), ...(size && gun ? { gun } : {}),
    };
  }
  const vars = vehicleVars(t.target, t.cat, value ?? 0);
  if (/VehicleCost/.test(item.costFormula || '') && value === null) ctx.fail('Unknown price for {weapon}: cannot price {item}', { weapon: biName(t.real), item: biName(item) });
  const max = vehicleModMaxRating(item, vars);
  const wanted = raw.rating === undefined || raw.rating === null ? item.rating?.min : Math.min(int(raw.rating, 1), max ?? int(raw.rating, 1));
  const mountText = str(raw.mount, 60);
  const raw0 = optionsQuote(quote(item, { rating: wanted, markup: store.markup, vars }), item, mountText, store.markup);
  const fit = vehicleModFit(t.target, t.cat, item, raw0.rating, vars, { mount: mountText, r5: vehicleBooks(ctx.state.shop, ctx.table).includes('R5') });
  if (fit.problem) failWith(ctx, fit.problem);
  const q = upgradeAvail(raw0, item, mountQuote(t.target, item, fit) || targetQ);
  if (item.stats?.mount) {
    const planned = mountFrom(item.stats.mount.size, mountText);
    installMount(t.target, item, fit, { id: ctx.uid('sim'), code: mountText });
    const place = str(raw.place, 60);
    const gun = str(raw.gun, 80);
    const traits = mountTraits(planned);
    return {
      ...out, q, unitCost: q.unitCost, slots: fit.need, ...(mountCode(planned) ? { mount: mountCode(planned) } : {}), ...(traits.length ? { traits } : {}),
      ...(PLACE_ID_RE.test(place) ? { place } : {}), ...(gun ? { gun } : {}),
    };
  }
  if (item.stats?.manualMount || item.stats?.ammoBin) {
    const mount = fit.mountId; // a mount added by an earlier line of the cart has a planned id: the install picks a real one
    installMount(t.target, item, fit, { id: ctx.uid('sim') });
    return { ...out, q, unitCost: q.unitCost, slots: fit.need, ...(mount ? { mount } : {}) };
  }
  const stats = vehicleModStats(item, q.rating, vars);
  t.target.mods.push({ catalogId: item.id, name: item.name, slots: fit.need, category: item.category || '', ...stats });
  return { ...out, q, unitCost: q.unitCost, slots: fit.need, ...stats };
}

// ---------------------------------------------------------------------------
// Purchase lines
// ---------------------------------------------------------------------------
/** Normalize one cart line into a priced, validated line. sim = simulated upgrade targets of the order. */
function resolveLine(ctx: ActionContext, raw: CartLine, actor: ShopActor, sim: Sim = new Map(), store: ShopStore = ctx.state.shop.street): OrderLine {
  const actorId = actor.id;
  const ref = str(raw?.ref, 120);
  if (!ref) ctx.fail('Missing item');
  const qty = int(raw?.qty, 1);
  if (qty < 1) ctx.fail('Invalid quantity');
  if (qty > 999) ctx.fail('Quantity too high');

  if (ref.startsWith('special:')) {
    const sp = store.specials.find((s) => s.id === ref.slice(8));
    if (!sp || (!ctx.isGM && sp.hidden)) return ctx.fail('This deal no longer exists');
    if (!ctx.isGM && sp.forActorIds?.length && !sp.forActorIds.includes(actorId)) ctx.fail('This deal is reserved for another runner');
    const cat = sp.catalogRef ? INDEX.get(sp.catalogRef) : null;
    const file: CatalogFile = SHOP_FILES.includes(sp.file) && !isUpgradeFile(sp.file) ? sp.file : cat?.file && !isUpgradeFile(cat.file) ? cat.file : 'gear';
    const av = parseAvailString(sp.avail);
    const ware = file === 'cyberware' || file === 'bioware';
    let essence: number | undefined;
    if (ware) {
      if (Number.isFinite(Number(sp.essence)) && sp.essence !== null && (sp.essence as unknown) !== '') essence = round3(Number(sp.essence));
      else if (cat) essence = quote(cat.item, { rating: sp.rating, grade: sp.grade }).essence ?? 0;
      else essence = 0;
    }
    return {
      ref, specialId: sp.id, catalogId: cat?.item.id, file, name: sp.name, category: sp.category || cat?.item.category || '',
      qty, rating: sp.rating ?? null, grade: ware ? sp.grade || 'standard' : null, unitCost: Math.max(0, int(sp.cost)), availValue: av.value,
      legality: av.legality as Legality, essence, stats: sp.stats || cat?.item.stats || undefined,
    };
  }

  const entry = INDEX.get(ref);
  if (!entry) return ctx.fail('Item not in the catalog');
  const { item, file } = entry;
  if (isUpgradeFile(file)) {
    const p = priceUpgrade(ctx, actor, file, item, raw || {}, sim, store);
    const line: OrderLine & Loose = {
      ref, catalogId: item.id, file, ...storedNames(item), ...storedCategory(item), qty: 1, rating: p.q.rating,
      unitCost: p.unitCost, availValue: p.q.availValue, legality: p.q.legality, target: p.target,
    };
    for (const k of ['mount', 'traits', 'place', 'gun', 'change', 'capacity', 'slots', 'effects', 'effectsOff', 'sets', 'monthlyDelta', 'monthlyCost', 'lowersRent']) if (p[k] !== undefined) line[k] = p[k];
    if (file !== 'lifestylequalities') line.price = p.q.unitCost; // value of the installed part (resale)
    return line;
  }
  const ware = file === 'cyberware' || file === 'bioware';
  const into = implantTarget(ctx, actor, file, item, raw);
  if (into) {
    // In an implant the character has: a subsystem takes its grade and capacity (no Essence); a device goes alone.
    type Ware = Loose & { id: string; name: string };
    const augs = (Array.isArray(actor.augmentations) ? actor.augmentations : []) as Ware[];
    let q = quote(item, { rating: raw.rating, grade: ware ? into.host.grade || 'standard' : undefined, markup: store.markup, price: raw.price });
    // « +N » availability (Chrome Flesh p. 86-89, customization): the test is for the implant as modified.
    if (ware && item.availRelative) q = upgradeAvail(q, item, quote(into.cat || item, { rating: into.host.rating, grade: into.host.grade || 'standard' }));
    const essence = ware && addsToParentEssence(item) && Number(into.host.essence) > 0 ? Number(q.essence) || 0 : 0;
    const line: OrderLine = {
      ref, catalogId: item.id, file, ...storedNames(item), ...storedCategory(item), qty: ware || isDeviceGear(item) ? 1 : qty,
      rating: q.rating, grade: ware ? q.grade || 'standard' : null, unitCost: q.unitCost, availValue: q.availValue, legality: q.legality,
      essence: ware ? essence : undefined, variablePrice: item.costRange ? true : undefined, target: { list: 'augmentations', itemId: into.host.id, ...namesOf(into.host) },
    };
    if (ware) {
      // What the host should have come with: free, once.
      if (restoresIncluded(actor, into.host, into.cat, item)) {
        const key = `inc:${into.host.id}:${item.id}`;
        if (sim.has(key)) ctx.fail('{item} is already included in {host}.', { item: biName(item), host: biName(into.host) });
        sim.set(key, {});
        Object.assign(line, { included: true, unitCost: 0, availValue: 0, legality: '' });
      }
      // Customization is chosen when the limb is bought (SR5 p. 456): the GM can still give it.
      if (customizes(item) && !ctx.isGM) ctx.fail('Customization is chosen when the limb is bought: ask the GM.');
      if (oncePerHost(item)) {
        const key = `one:${into.host.id}:${item.id}`;
        if (sim.has(key) || augs.some((a) => a?.parentId === into.host.id && catalogOf(a)?.item?.id === item.id)) ctx.fail('{host} already has {item} (one per limb).', { host: biName(into.host), item: biName(item) });
        sim.set(key, {});
      }
      const need = wareCapacity(evalFormula, item, q.rating);
      const capHost = capacityHost(into.host as Ware, into.cat, item, augs, (a) => catalogOf(a)?.item);
      if (capHost) {
        const key = `cap:${capHost.id}`;
        if (!sim.has(key)) sim.set(key, { used: ownedCapacityUsed(evalFormula, capHost.id, augs, (a) => catalogOf(a)?.item) });
        const cap = wareCapacity(evalFormula, catalogOf(capHost)?.item, capHost.rating);
        const slot = sim.get(key)!;
        if (need > 0 && slot.used + need > cap) ctx.fail('Not enough capacity in {host}: {need} needed, {free} free.', { host: biName(capHost), need, free: Math.max(0, cap - slot.used) });
        slot.used += need;
      }
      line.capacity = need;
    } else if (isDeviceGear(item)) {
      const key = `dev:${into.host.id}`;
      const held = sim.has(key) || (actor.gear || []).some((g: Loose) => g?.implantId === into.host.id && isDeviceGear(catalogOf(g)?.item));
      if (held) ctx.fail('{host} already holds a device.', { host: biName(into.host) });
      sim.set(key, {});
    }
    return line;
  }
  // Limb-only parts, cybergun accessories and implant-only decks (Evo Sublime) never go alone.
  if ((file === 'cyberware' && needsParent(item)) || (file === 'gear' && implantOnlyGear(item))) ctx.fail('{item} only goes into an implant: pick it in « Installed in ».', { item: biName(item) });
  if (ware && raw.grade && !allowedGrades(item).includes(raw.grade)) ctx.fail('Grade « {grade} » not available for {item}', { grade: GRADES[raw.grade as keyof typeof GRADES] ? { t: GRADES[raw.grade as keyof typeof GRADES].label } : raw.grade, item: biName(item) });
  const q = quote(item, { rating: raw.rating, grade: raw.grade, markup: file === 'lifestyles' ? 0 : store.markup, price: raw.price });
  const line: OrderLine = {
    ref, catalogId: item.id, file, ...storedNames(item), ...storedCategory(item), qty: file === 'lifestyles' ? Math.min(qty, 24) : qty,
    rating: q.rating, grade: ware ? q.grade || 'standard' : null,
    unitCost: q.unitCost, availValue: q.availValue, legality: q.legality, essence: ware ? q.essence ?? 0 : undefined,
    variablePrice: item.costRange ? true : undefined,
  };
  if (file === 'lifestyles') {
    const nm = str(raw.lifestyleName ?? raw.label, 120);
    if (nm) line.lifestyleName = nm;
    if (raw.primary) line.primary = true;
  }
  return line;
}

/** The part an owned implant should have come with (image link of cybereyes) and does not have. */
const restoresIncluded = (actor: ShopActor, host: Loose, cat: Cat | null, item: Cat): boolean =>
  lacksIncluded(host as Loose & { id: string }, cat, item, (Array.isArray(actor.augmentations) ? actor.augmentations : []).filter(Boolean) as Array<Loose & { id: string }>, (a) => catalogOf(a)?.item);

/**
 * Implant a cyberware / gear line goes into (cart line `target.itemId` = an augmentation of the character): a subsystem in
 * its host (cybereye enhancement in cybereyes, cyberdeck implant in a cyberarm), a device in its housing (the cyberdeck in
 * a cyberdeck implant). null = bought on its own.
 */
function implantTarget(ctx: ActionContext, actor: ShopActor, file: string, item: Cat, raw: CartLine): { host: Loose; cat: Cat | null } | null {
  if (file !== 'cyberware' && file !== 'gear') return null;
  const id = str(raw?.target?.itemId ?? raw?.targetId, 80);
  if (!id) return null;
  const host: Loose | undefined = (Array.isArray(actor.augmentations) ? actor.augmentations : []).find((a: Loose) => a && a.id === id);
  if (!host) return ctx.fail('Target item not found');
  const cat = catalogOf(host)?.item || null;
  if (file === 'cyberware') {
    const problem = hostProblem(cat, item, restoresIncluded(actor, host, cat, item));
    if (problem) ctx.fail(problem, { item: biName(item), host: biName(host) });
  } else if (!canHoldGear(cat, item)) ctx.fail('{item} cannot go into {host}', { item: biName(item), host: biName(host) });
  return { host, cat };
}

/** Resolve all lines of a cart (upgrade lines are checked together against the same simulated targets). */
function resolveLines(ctx: ActionContext, actor: ShopActor, raws: CartLine[], store?: ShopStore): OrderLine[] {
  const sim: Sim = new Map();
  return raws.map((raw) => {
    const l = resolveLine(ctx, raw || {}, actor, sim, store);
    if (raw?.setMatrix) l.setMatrix = true;
    // A skillsoft carries its skill, picked at purchase (SR5 p. 442).
    const kind = l.file === 'gear' ? softKind({ name: l.catalogId ? INDEX.get(l.catalogId)?.item?.name : l.name }) : null;
    if (kind) {
      const choice = str(raw?.choice, 60).trim();
      if (!choice) ctx.fail('{item}: choose its skill', { item: l.name });
      if (kind === 'active' && (!(SKILL_BY_ID as Record<string, unknown>)[choice] || isMagicSkill(choice))) ctx.fail('{item}: an activesoft is an active skill, not a Magic or Resonance one', { item: l.name });
      l.choice = choice;
      l.qty = 1;
    }
    return l;
  });
}

function lineFlags(shop: ShopSettings, l: OrderLine): string[] {
  const f: string[] = [];
  if (l.legality === 'R') f.push('restricted');
  if (l.legality === 'F') f.push('forbidden');
  if (l.availValue! > shop.maxAvail) f.push('avail');
  if (l.variablePrice) f.push('price');
  if (l.lowersRent) f.push('rent');
  return f;
}

/** Player-side shop rules (the GM bypasses them). */
function checkRules(ctx: ActionContext, lines: OrderLine[], shop: ShopStore): void {
  if (!shop.open) failClosed(ctx, shop);
  for (const l of lines) {
    if (l.specialId) continue; // fixer deals are GM-curated
    if (shop.categories[l.file!] === false) ctx.fail('{section}: section closed for now', { section: FILE_LABELS[l.file!] ? { t: FILE_LABELS[l.file!] } : l.file! });
    const book = l.file === 'vehiclemods' ? VEHICLE_BOOKS.find((b) => b === catalogItem(l.catalogId as string)?.source) : undefined;
    if (book && ctx.state.shop.books?.[book] === false) ctx.fail('{item}: this table does not use {book}', { item: biName(l), book: BOOK_NAMES[book] });
    if (l.availValue! > shop.maxAvail) ctx.fail('{item}: availability {avail} above the limit ({max}) — see the GM', { item: biName(l), avail: l.availValue!, max: shop.maxAvail });
    if (l.legality === 'F' && !shop.allowForbidden) {
      if (isStreet(shop)) ctx.fail('{item} is forbidden: no one will take the risk', { item: biName(l) });
      ctx.fail('{item} is forbidden: {shop} won’t take the risk', { item: biName(l), shop: shop.name });
    }
    if (l.legality === 'R' && !shop.allowRestricted) ctx.fail('{item} is restricted: no sale without a license for now', { item: biName(l) });
  }
}

function checkStock(ctx: ActionContext, lines: OrderLine[]): void {
  const need: Record<string, number> = {};
  for (const l of lines) if (l.specialId) need[l.specialId] = (need[l.specialId] || 0) + l.qty;
  for (const [id, n] of Object.entries(need)) {
    const sp = findSpecial(ctx.state.shop, id)?.sp;
    if (!sp) return ctx.fail('A deal in the order no longer exists');
    if (sp.stock !== null && sp.stock !== undefined && Number(sp.stock) < n) {
      if (sp.stock > 1) ctx.fail('{item}: not enough stock ({n} left)', { item: sp.name, n: sp.stock });
      ctx.fail('one::{item}: not enough stock ({n} left)', { item: sp.name, n: sp.stock });
    }
  }
}

// ---------------------------------------------------------------------------
// Availability tests (SR5 p. 418, rules in client/modules/shop/rules.js)
// ---------------------------------------------------------------------------
const MAX_AVAIL_TESTS = 300;

/** A test with its live outcome: the roll's hits are read from the log (Edge « Seconde chance » rerolls the entry in place). */
function liveTest(state: TableState, test: AvailTest) {
  const e = test.logId ? (state.log || []).find((x) => x.id === test.logId) : null;
  if (typeof e?.roll?.hits === 'number') {
    test.hits = e.roll.hits;
    test.glitch = !!e.roll.glitch;
    test.critGlitch = !!e.roll.critGlitch;
  }
  return { ...test, ...availOutcome(test) };
}

/**
 * Player purchase: the successful tests the lines need, written on the lines (`availTest`). Mode « required » refuses a line
 * without one; « helper » only records the tests that exist. Returns the ids of the tests to mark as used.
 */
function claimAvailTests(ctx: ActionContext, actor: ShopActor, lines: OrderLine[], store: ShopStore): string[] {
  const shop = ctx.state.shop;
  const need = lines.map((l) => ({ ref: l.ref, targetId: l.target?.itemId || '', availValue: l.availValue, needsTest: needsAvailTest(store, { file: l.file, special: !!l.specialId, availValue: l.availValue }) }));
  if (!need.some((n) => n.needsTest)) return [];
  const tests = shop.availTests.filter((x) => x.actorId === actor.id && x.status === 'open').map((x) => liveTest(ctx.state, x));
  const matched = matchAvailTests(need, tests);
  if (store.availTest === 'required') {
    const i = matched.findIndex((m: unknown, j: number) => need[j].needsTest && !m);
    if (i >= 0) ctx.fail('{item}: pass an availability test first (Availability {avail})', { item: lines[i].name, avail: lines[i].availValue! });
  }
  const ids: string[] = [];
  matched.forEach((m: Loose | null, i: number) => {
    if (!m) return;
    lines[i].availTest = { id: m.id, hits: m.hits, availHits: m.availHits, net: m.net, avail: m.avail, baseHours: m.baseHours, delayHours: m.delayHours, tries: m.tries, ...(m.tie ? { tie: true } : {}), ...(m.glitch ? { glitch: true } : {}), ...(m.contactName ? { contact: m.contactName } : {}), ...(m.overpay ? { overpay: m.overpay } : {}) };
    // Money thrown at the search (SR5 p. 418): +25 % of the item's value per bought die, paid on purchase (unitCost stays the
    // item's price — resale value).
    if (m.overpay) lines[i].surcharge = overpaySurcharge(lines[i].unitCost, m.overpay);
    ids.push(m.id);
  });
  return ids;
}

/**
 * A runner's contact searching for gear (SR5: the contact makes the Availability test with their own Charisma + Negotiation,
 * Connection added to their Social limit). Stats come from an NPC actor, else a bestiary template, with the contact's name.
 * → { id, name, connection, known: false } or { …, known: true, source, cha, negotiation, pool, defaulting, social, limit }
 */
const contactInfo = contactSheet; // shared/contacts.js (also used by the sheet and 'actor/contactRoll')

/** The contact's Availability roll, logged like a dice roll (no runner modifiers, no Edge: it is not the runner's test). */
function contactRoll(ctx: ActionContext, actor: ShopActor, contact: Contact, line: OrderLine, avail: Loose, modifier: unknown, overpay: number) {
  const c: ContactSheet = contactInfo(ctx.state, contact);
  if (!c.known) ctx.fail('{contact} has no stats (Charisma, Negotiation): the GM can create an NPC with this name in the Bestiary', { contact: contact.name });
  const mod = clampInt(modifier, -20, 20, 0);
  const pool = Math.min(100, c.pool! + mod + overpay);
  if (pool <= 0) ctx.fail('Dice pool of zero: automatic failure');
  // Breakdown terms are dictionary keys (rollBreakdown() translates them).
  const parts = c.defaulting ? [`CHA ${c.cha}`, 'defaulting −1'] : [`CHA ${c.cha}`, `Negotiation ${c.negotiation}`];
  if (overpay) parts.push(`overpay +${overpay}`);
  if (mod) parts.push(`mod. ${mod > 0 ? '+' : '−'}${Math.abs(mod)}`);
  const r = rollDice(pool, { limit: c.limit });
  const label = `Availability — ${line.name} (via ${contact.name})`; // English rendering of labelI18n
  const roll: RollRecord = {
    ...r, label, labelI18n: { key: tk('Availability — {item} (via {contact})'), params: { item: biName(line), contact: contact.name } },
    explode: false, edge: false, actorId: null, breakdown: parts.join(' + '), limitLabel: 'social',
    limitBreakdown: `social ${c.social} + Connection ${c.connection}`, avail: { ...avail, contact: contact.name } as AvailRollInfo,
  };
  const entry = ctx.log({ kind: 'roll', userId: ctx.user.id, author: actor.name, text: label, roll });
  ctx.emitTo('all', 'sfx', { id: 'dice' });
  return { ...roll, logId: entry.id };
}

/** Tests used by an order (status 'used'), or given back when the order is denied / cancelled. */
function useTests(shop: ShopState, ids: string[], orderId: string): void {
  for (const x of shop.availTests) if (ids.includes(x.id)) Object.assign(x, { status: 'used', orderId });
}
function releaseTests(shop: ShopState, orderId: string): void {
  for (const x of [...shop.availTests, ...shop.discounts]) {
    if (x.orderId !== orderId) continue;
    x.status = 'open';
    delete x.orderId;
  }
  // A bundle order held one of the bundle's stock.
  const order = shop.orders.find((o) => o.id === orderId);
  const bundle = order?.bundleId ? findBundle(shop, order.bundleId)?.b : null;
  if (bundle && bundle.stock !== null) bundle.stock += 1;
}

// GM deals on a runner's cart (shop.discounts, rule applyDiscounts): one-time, used by the next purchase they apply to.
const MAX_DISCOUNTS = 300;
const MAX_OPEN_DISCOUNTS = 20; // per runner
const DISCOUNT_SCOPES: ShopDiscount['scope'][] = ['cart', 'item'];
const DISCOUNT_KINDS: ShopDiscount['kind'][] = ['percent', 'amount'];

/** Deals of a purchase: nuyen off per line and the deals used (the open deals of the actor that change the price). */
function cartDiscounts(shop: ShopState, actorId: ActorId, lines: OrderLine[]) {
  const open = shop.discounts.filter((d) => d.actorId === actorId && d.status === 'open');
  return applyDiscounts(lines.map((l) => ({ ref: l.ref, total: (l.unitCost ?? 0) * l.qty })), open);
}

const essenceCost = (lines: OrderLine[]): number => round3(lines.reduce((s, l) => s + (l.essence ? l.essence * l.qty : 0), 0));

function checkEssence(ctx: ActionContext, actor: ShopActor, lines: OrderLine[]): void {
  const cost = essenceCost(lines);
  if (cost <= 0) return;
  const ess = Number(actor.attributes?.ESS ?? 6);
  if (ess - cost <= 0) ctx.fail('Insufficient Essence: {ess} − {cost} would kill {name}', { ess, cost, name: actor.name });
}

/** The paying account covers `total` (credsticks: what they hold; a SIN: the bank funds, shared/credsticks.ts). */
/**
 * The actor can pay `total` from `account`. Expenses waiting for the GM on the same account (`shop/requestExpense`) are
 * held: they cannot be spent twice. `except`: the order being approved (its own amount is not held against itself).
 */
function checkFunds(ctx: ActionContext, actor: ShopActor, total: number, account: string, except?: string): void {
  const held = heldFor(ctx.state.shop, actor, account, except);
  if (held > 0 && total > 0 && fundsOf(actor, account) - held < total) {
    ctx.fail('Insufficient funds: {cost} needed, {have} available ({held} held for pending expenses)', {
      cost: nuyen(total), have: nuyen(Math.max(0, fundsOf(actor, account) - held)), held: nuyen(held),
    });
  }
  checkPayment(actor, total, account, (m, p) => ctx.fail(m, p as I18nParams));
}
/** Nuyen held by the actor's pending expense orders on `account`. */
function heldFor(shop: ShopState, actor: ShopActor, account: string, except?: string): number {
  return (shop.orders || [])
    .filter((o) => o.kind === 'expense' && o.status === 'pending' && o.actorId === actor.id && o.id !== except && orderAccount(actor, o) === account)
    .reduce((s, o) => s + (Number(o.total) || 0), 0);
}
/** The account an order pays with: its own, else (burned since) the default one. */
const orderAccount = (actor: ShopActor, order: ShopOrder): string => (order.account && canPayWith(actor, order.account) ? order.account : defaultAccount(actor));

// ---------------------------------------------------------------------------
// Applying purchases to the actor
// ---------------------------------------------------------------------------
// applyBonus / removeBonus / weaponFromStats live in server/lib/augment.js (shared with the sheet editor).

const evalStat = (v: unknown, rating?: number | null): number => {
  if (typeof v === 'number') return v;
  try {
    return Math.round(evalFormula(v, { Rating: rating ?? 1 }));
  } catch {
    return 0;
  }
};

/** Sub-item copied from an accessory catalog item (weapon.accessories[]). */
function accessoryItem(ctx: Pick<ActionContext, 'uid'>, accItem: Cat, extra: Loose): Loose {
  const a: Loose = { id: ctx.uid('acc'), catalogId: accItem.id, name: accItem.name, mount: '', cost: 0, avail: accItem.avail || '' };
  if (accItem.nameFr) a.nameFr = accItem.nameFr;
  const effects = accessoryEffects(accItem);
  if (Object.keys(effects).length) a.effects = effects;
  if (Array.isArray(accItem.stats?.extraMount) && accItem.stats.extraMount.length) a.extraMount = [...accItem.stats.extraMount];
  return Object.assign(a, extra);
}

/** Install an upgrade line on its (real) target. Re-checks the fit (a pending order may be approved later). */
function installUpgrade(ctx: ActionContext, actor: ShopActor, line: OrderLine, { paid }: { paid?: number }): Note[] {
  const entry = INDEX.get(line.catalogId as string);
  if (!entry || !isUpgradeFile(entry.file)) return ctx.fail('Item not in the catalog');
  const { item, file } = entry;
  const { list, sub } = UPGRADE_FILES[file as keyof typeof UPGRADE_FILES] as { list: string; sub: string };
  const target: Loose | undefined = (Array.isArray(actor[list]) ? actor[list] : []).find((x: Loose) => x && x.id === line.target?.itemId);
  if (!target) return ctx.fail('Target item not found');
  if (!Array.isArray(target[sub])) target[sub] = [];
  const cat = list === 'lifestyles' ? null : catalogOf(target)?.item || null;
  const extra = { ...(paid !== undefined ? { paid } : {}) };
  if (file === 'lifestylequalities') {
    const problem = qualityProblem(target, item, catalogItem);
    if (problem) failWith(ctx, problem);
    target.qualities.push(qualityFromCatalog(item, { id: ctx.uid('lsq'), cost: line.monthlyCost ?? quote(item, { markup: 0 }).base }));
    settleLifestyles(actor);
  } else if (file === 'accessories') {
    if (!Array.isArray(target.mounts) && Array.isArray(cat?.stats?.mounts)) target.mounts = [...cat.stats.mounts];
    const fit = accessoryFit(target, cat, item, { mount: line.mount });
    if (fit.problem) failWith(ctx, fit.problem);
    target.accessories.push(accessoryItem(ctx, item, { mount: fit.mount, cost: line.price ?? line.unitCost, ...(line.rating ? { rating: line.rating } : {}), ...extra }));
    normalizeMagazines(target); // an Additional Clip/Magazine: a second magazine, full of the default ammunition
  } else if (file === 'armormods') {
    if ((target.capacity === undefined || target.capacity === null) && cat?.stats?.capacity !== undefined) target.capacity = Number(cat.stats.capacity) || 0;
    const fit = armorModFit(target, cat, item, line.rating);
    if (fit.problem) failWith(ctx, fit.problem);
    const m: Loose = { id: ctx.uid('mod'), catalogId: item.id, name: item.name, capacity: fit.need, cost: line.price ?? line.unitCost, avail: item.avail || '', ...extra };
    if (item.nameFr) m.nameFr = item.nameFr;
    if (line.rating) m.rating = line.rating;
    if (item.stats?.armor) m.effects = { armor: Number(item.stats.armor) || 0 };
    if (item.stats?.bonus && Object.keys(item.stats.bonus).length) {
      m.bonus = {};
      for (const [k, v] of Object.entries(item.stats.bonus)) m.bonus[k] = typeof v === 'string' ? evalStat(v, line.rating) : v;
    }
    target.mods.push(m);
  } else {
    if (line.change) {
      const c = changePart(target, cat, item, line.change, {
        rating: line.rating, code: line.mount, place: line.place, r5: vehicleBooks(ctx.state.shop, ctx.table).includes('R5'), value: baseValue(target), weapon: weaponOnMount((actor as Actor).weapons, line.change), armed: !!line.gun,
        quoteOf: (o) => quote(item, o),
      });
      if (c.problem) failWith(ctx, c.problem);
      putChange(target, c, line.price ?? line.unitCost ?? undefined);
      return [];
    }
    const vars = vehicleVars(target, cat, baseValue(target) ?? 0);
    const fit = vehicleModFit(target, cat, item, line.rating, vars, { mount: line.mount, r5: vehicleBooks(ctx.state.shop, ctx.table).includes('R5') });
    if (fit.problem) failWith(ctx, fit.problem);
    if (installMount(target, item, fit, { id: ctx.uid('mod'), cost: line.price ?? line.unitCost ?? undefined, code: line.mount, place: line.place, ...extra })) return [];
    const m: Loose = { id: ctx.uid('mod'), catalogId: item.id, name: item.name, slots: fit.need, category: item.category || '', cost: line.price ?? line.unitCost, avail: item.avail || '', ...extra };
    if (item.nameFr) m.nameFr = item.nameFr;
    if (line.rating) m.rating = line.rating;
    Object.assign(m, vehicleModStats(item, line.rating, vars));
    target.mods.push(m);
  }
  return [];
}

/** Add one priced line to the actor. paid = unit price actually paid (undefined for GM gifts). Returns notes [{ key, params }]. */
function addLine(ctx: ActionContext, actor: ShopActor, line: OrderLine, { paid }: { paid?: number }): Note[] {
  const entry = line.catalogId ? INDEX.get(line.catalogId) : null;
  const item: Loose = entry?.item || { stats: line.stats || {} };
  const st: Loose = line.stats || item.stats || {};
  const list = targetList(line.file, { stats: st });
  const notes: Note[] = [];
  const base: { catalogId?: string; paid?: number } = { catalogId: line.catalogId || undefined };
  if (paid !== undefined) base.paid = paid;

  if (list === 'upgrade') return installUpgrade(ctx, actor, line, { paid: paid !== undefined ? line.price ?? paid : undefined });
  if (list === 'lifestyles') {
    actor.lifestyles = Array.isArray(actor.lifestyles) ? actor.lifestyles : [];
    const primary = !actor.lifestyles.length || !!line.primary;
    const l = lifestyleFromCatalog(entry?.item || { name: line.name, cost: line.unitCost }, { id: ctx.uid('ls'), name: line.lifestyleName || line.name, months: line.qty, primary });
    if (primary) for (const o of actor.lifestyles) o.primary = false;
    actor.lifestyles.push(l);
    settleLifestyles(actor);
    return notes;
  }
  for (const key of ['weapons', 'armor', 'augmentations', 'gear', 'vehicles']) if (!Array.isArray(actor[key])) actor[key] = [];

  if (list === 'weapons') {
    for (let i = 0; i < line.qty; i++) {
      const w: Loose = weaponFromStats(ctx, line.name, line.category, st, base);
      if (Array.isArray(st.mounts)) w.mounts = [...st.mounts];
      // Accessories delivered with the weapon (Chummer <accessories>): installed, included in the price.
      const included = (st.included || []).map((inc: { id?: string; name?: string }) => {
        const acc = inc.id ? INDEX.get(inc.id)?.item : null;
        return acc ? accessoryItem(ctx, acc, { mount: 'Internal', included: true }) : { id: ctx.uid('acc'), name: inc.name, mount: 'Internal', included: true, cost: 0 };
      });
      if (included.length) w.accessories = included;
      actor.weapons.push(w);
    }
  } else if (list === 'armor') {
    for (let i = 0; i < line.qty; i++) {
      const a: Loose = { id: ctx.uid('arm'), name: line.name, rating: evalStat(st.armor ?? 0, line.rating), equipped: false, stack: !!st.stack || undefined, ...base };
      if (st.capacity !== undefined) a.capacity = Number(st.capacity) || 0;
      actor.armor.push(a);
    }
  } else if (list === 'augmentations') {
    // Subsystem of an implant the character has (its capacity, no Essence: resolveLine checked the fit).
    const host = line.target?.list === 'augmentations' ? (actor.augmentations || []).find((a: Loose) => a?.id === line.target!.itemId) : undefined;
    if (line.target?.list === 'augmentations' && !host) return ctx.fail('Target item not found');
    for (let i = 0; i < line.qty; i++) {
      const aug: Loose = {
        id: ctx.uid('aug'),
        name: line.name,
        kind: st.kind || (line.file === 'bioware' ? 'bioware' : 'cyberware'),
        grade: line.grade || 'standard',
        essence: line.essence || 0, // in a host: 0, or what adds to the parent's (resolveLine)
        ...base,
      };
      if (host) aug.parentId = host.id;
      if (host && line.included) aug.included = true;
      if (line.rating) aug.rating = line.rating;
      // Essence loss (and Magic/Resonance loss for awakened/emerged characters).
      if (aug.essence > 0) {
        actor.attributes = actor.attributes || {};
        const before = Number(actor.attributes.ESS ?? 6);
        const after = round3(before - aug.essence);
        actor.attributes.ESS = after;
        const loss = magicLoss(before, after);
        for (const k of ['MAG', 'RES']) {
          if (loss && Number(actor.attributes[k]) > 0) {
            actor.attributes[k] = Math.max(0, Number(actor.attributes[k]) - loss);
            if (k === 'MAG') notes.push({ key: tk('Magic −{n}'), params: { n: loss } });
            else notes.push({ key: tk('Resonance −{n}'), params: { n: loss } });
          }
        }
      }
      // Attribute / initiative dice / initiative score bonus (catalog effects, else stats.bonus), recorded on aug.bonus.
      bakeItemBonus(actor as Actor, 'augmentations', aug, st.bonus);
      if (st.weapon) actor.weapons.push(weaponFromStats(ctx, line.name, line.category, st.weapon, { augId: aug.id, catalogId: line.catalogId || undefined }));
      actor.augmentations.push(aug);
      // What the implant comes with (the image link of cybereyes…): under it, free, no Essence.
      for (const inc of builtInSubsystems(line.catalogId ? INDEX.get(line.catalogId)?.item : null, (id) => INDEX.get(id)?.item)) {
        actor.augmentations.push({ id: ctx.uid('aug'), name: itemName(inc.item), kind: 'cyberware', grade: aug.grade, essence: 0, catalogId: inc.item.id, paid: 0, parentId: aug.id, included: true, ...(inc.rating ? { rating: inc.rating } : {}) });
      }
    }
  } else if (list === 'vehicles') {
    for (let i = 0; i < line.qty; i++) {
      const v: Loose = {
        id: ctx.uid('veh'), name: line.name, handling: st.handling ?? 0, speed: st.speed ?? 0, accel: st.accel ?? 0, body: st.body ?? 0,
        armor: st.armor ?? 0, pilot: st.pilot ?? 0, sensor: st.sensor ?? 0, seats: st.seats ?? undefined, notes: line.category || undefined, ...base,
      };
      actor.vehicles.push(v);
      addFactoryMounts(actor as Actor, v as Vehicle, { stats: st }, ctx.uid, catalogWeapon);
    }
  } else {
    // Gear (stackable). Ammunition and similar are sold per pack of `costFor` units.
    const per = Number(st.costFor) || 1;
    const units = line.qty * per;
    const unitPaid = paid !== undefined ? Math.round((paid / per) * 100) / 100 : undefined;
    const isDevice = DEVICE_GEAR.has(item.category) || line.setMatrix;
    // Held by an implant of the character (the cyberdeck in its cyberdeck implant…).
    const holder = line.target?.list === 'augmentations' ? (actor.augmentations || []).find((a: Loose) => a?.id === line.target!.itemId) : undefined;
    if (line.target?.list === 'augmentations' && !holder) return ctx.fail('Target item not found');
    const same = !isDevice && !holder && !line.choice && actor.gear.find((g: Loose) => !g.implantId && !g.choice && (line.catalogId ? g.catalogId === line.catalogId : !g.catalogId && g.name === line.name) && (g.rating ?? null) === (line.rating ?? null));
    let gearItem: Loose;
    if (same) {
      const oldQty = Number(same.qty) || 0;
      if (unitPaid !== undefined && same.paid !== undefined) same.paid = Math.round(((same.paid * oldQty + unitPaid * units) / (oldQty + units)) * 100) / 100;
      else if (unitPaid !== undefined && !oldQty) same.paid = unitPaid;
      same.qty = oldQty + units;
      gearItem = same;
    } else {
      gearItem = { id: ctx.uid('gear'), name: line.name, category: line.category || '', qty: units, ...base };
      if (unitPaid !== undefined) gearItem.paid = unitPaid;
      if (line.rating) gearItem.rating = line.rating;
      if (holder) gearItem.implantId = holder.id;
      if (line.choice) gearItem.choice = line.choice; // a skillsoft's skill
      if (item.category === 'Foci') gearItem.bonded = false; // to bond with karma (47-magic / training, SR5 p. 318)
      actor.gear.push(gearItem);
    }
    if (line.file === 'programs' && actor.matrix) {
      actor.matrix.programs = Array.isArray(actor.matrix.programs) ? actor.matrix.programs : [];
      if (!actor.matrix.programs.includes(line.name)) actor.matrix.programs.push(line.name);
    }
    if (line.setMatrix && (st.deviceRating !== undefined || st.attributeArray || st.dataProcessing !== undefined)) {
      const arr = Array.isArray(st.attributeArray) ? st.attributeArray : null;
      actor.matrix = {
        device: line.name,
        rating: evalStat(st.deviceRating ?? 0, line.rating),
        attack: arr ? arr[0] : st.attack ?? 0,
        sleaze: arr ? arr[1] : st.sleaze ?? 0,
        dataProcessing: arr ? arr[2] : st.dataProcessing ?? evalStat(st.deviceRating ?? 0, line.rating),
        firewall: arr ? arr[3] : st.firewall ?? evalStat(st.deviceRating ?? 0, line.rating),
        programs: Array.isArray(actor.matrix?.programs) ? actor.matrix.programs : [],
        gearId: gearItem.id,
      };
      notes.push({ key: tk('{item} becomes the Matrix device'), params: { item: biName(line) } });
    }
  }
  return notes;
}

/** An approved expense: nuyen off the account (credsticks for cash), history line with the reason, log. */
function applyExpense(ctx: ActionContext, actor: ShopActor, order: ShopOrder): void {
  const acc = orderAccount(actor, order);
  checkFunds(ctx, actor, order.total!, acc, order.id);
  order.account = acc;
  actor.nuyen = (Number(actor.nuyen) || 0) - order.total!;
  settleCash(actor, -order.total!, acc, ctx.uid);
  history(actor, tk('Expense: {reason}'), { reason: order.reason || '' }, -order.total!, 0, acc);
  shopLog(ctx, actor.id, tk('{actor} spends {cost}: « {reason} »'), { actor: actor.name, cost: nuyen(order.total!), reason: order.reason || '' });
  notifyOwners(ctx, actor.id, 'sfx', { id: 'cash' });
}

/** Put the weapon chosen in the garage on the mount just fitted: one of the runner's, or one bought in the same order. */
function armMount(actor: ShopActor, line: OrderLine, mountId: string): void {
  const vehicle = (actor.vehicles || []).find((v: Loose) => v?.id === line.target?.itemId);
  const mount = vehicleMounts(vehicle).find((m) => m.id === mountId);
  const free = (actor.weapons || []).filter((w: Loose) => w && !w.vehicleId && !w.augId && !w.factory);
  const w = free.find((x: Loose) => x.id === line.gun) || free.filter((x: Loose) => x.catalogId === line.gun).at(-1);
  if (!mount || !w || mountMisfit(mount, w)) return; // it can still be mounted from the sheet
  const was = weaponOnMount((actor as Actor).weapons, mountId);
  if (was && (!line.change || was.factory)) return;
  if (was) {
    delete was.vehicleId; // a changed mount: back in the runner's hands
    delete was.mountId;
  }
  w.vehicleId = vehicle.id;
  w.mountId = mountId;
}

/** Put an order's lines in the actor's inventory (stock of specials, item refs, throwables). No nuyen, no history. */
function deliverLines(ctx: ActionContext, actor: ShopActor, order: ShopOrder, free: boolean): Note[] {
  const notes: Note[] = [];
  const arm: Array<[OrderLine, string]> = [];
  for (const line of order.items) {
    const mounted = line.gun ? new Set<string>((actor.vehicles || []).flatMap((v: Loose) => vehicleMounts(v as Vehicle).map((m) => m.id))) : null;
    notes.push(...addLine(ctx, actor, line, { paid: free ? undefined : (line.unitCost ?? undefined) })); // buy / give lines are always priced
    if (line.availTest?.delayHours) {
      const p = { item: biName(line), delay: durationText(line.availTest.delayHours) as I18nMessage };
      if (line.surcharge) notes.push({ key: tk('{item}: found in {delay} (overpay {cost})'), params: { ...p, cost: nuyen(line.surcharge * line.qty) } });
      else notes.push({ key: tk('{item}: found in {delay}'), params: p });
    }
    if (line.specialId) {
      const sp = findSpecial(ctx.state.shop, line.specialId)?.sp;
      if (sp && sp.stock !== null && sp.stock !== undefined) sp.stock = Math.max(0, Number(sp.stock) - line.qty);
    }
    const fitted = mounted && vehicleMounts((actor.vehicles || []).find((v: Loose) => v?.id === line.target?.itemId)).find((m) => (line.change ? m.id === line.change : !mounted.has(m.id)));
    if (fitted) arm.push([line, fitted.id]);
  }
  for (const [line, id] of arm) armMount(actor, line, id);
  fillActorRefs(actor); // 📖 source / page of the new items (catalog)
  thrownGearToWeapons(actor, (p?: string) => ctx.uid(p)); // grenades / Molotovs bought as gear: throwable weapons
  completeItemNames(actor);
  return notes;
}

/** Apply a buy/give order to its actor (nuyen, items, stock). Returns notes [{ key, params }]. */
function applyOrder(ctx: ActionContext, actor: ShopActor, order: ShopOrder, { free = false }: { free?: boolean } = {}): Note[] {
  const notes = deliverLines(ctx, actor, order, free);
  for (const d of free ? [] : order.discounts || []) {
    if (d.label) notes.push({ key: tk('Deal « {label} »: −{cost}'), params: { label: d.label, cost: nuyen(d.amount) } });
    else notes.push({ key: tk('Deal: −{cost}'), params: { cost: nuyen(d.amount) } });
  }
  if (!free) {
    actor.nuyen = (Number(actor.nuyen) || 0) - order.total!;
    // The SIN chosen at order time burned before the GM approved: the default account pays, noted on the order.
    if (order.account && !canPayWith(actor, order.account)) {
      const sin = findSin(actor, order.account);
      order.account = defaultAccount(actor);
      notes.push({ key: tk('{sin} is burned: paid from the default account'), params: { sin: sinIdentity(sin) || '?' } });
      order.flags = [...new Set([...(order.flags || []), 'sinBurned'])];
    }
    if (order.total) order.account = order.account || defaultAccount(actor);
    settleCash(actor, -order.total!, order.account, ctx.uid); // paid in credsticks: taken off the sticks
  }
  const items = summary(order.items);
  const np = notesParam(notes);
  if (free) {
    if (notes.length) history(actor, tk('Received from the GM: {items} ({notes})'), { items, notes: np }, 0);
    else history(actor, tk('Received from the GM: {items}'), { items }, 0);
    shopLog(ctx, actor.id, tk('{actor} receives: {items}'), { actor: actor.name, items });
  } else {
    const cost = nuyen(order.total);
    if (notes.length) {
      history(actor, tk('Purchase: {items} ({notes})'), { items, notes: np }, -order.total!, 0, order.account);
      shopLog(ctx, actor.id, tk('{actor} buys: {items} — {cost} · {notes}'), { actor: actor.name, items, cost, notes: np });
    } else {
      history(actor, tk('Purchase: {items}'), { items }, -order.total!, 0, order.account);
      shopLog(ctx, actor.id, tk('{actor} buys: {items} — {cost}'), { actor: actor.name, items, cost });
    }
  }
  notifyOwners(ctx, actor.id, 'sfx', { id: 'cash' });
  return notes;
}

// ---------------------------------------------------------------------------
// Selling
// ---------------------------------------------------------------------------
/** Value (100%) of an installed accessory / mod: price paid, else its recorded catalog price. Included parts: 0. */
function subValue(s: Loose | null | undefined): number {
  if (!s || s.included) return 0;
  if (Number.isFinite(Number(s.paid)) && s.paid !== null && s.paid !== '') return Number(s.paid);
  return Math.max(0, Number(s.cost) || 0);
}

/** Full (100%) unit value of an owned item (installed accessories/mods included), or null if unknown. */
function itemValue(list: string, it: Loose): number | null {
  const subs = SUB_OF[list] && list !== 'lifestyles' && Array.isArray(it[SUB_OF[list]]) ? it[SUB_OF[list]].reduce((s: number, x: Loose) => s + subValue(x), 0) : 0;
  if (Number.isFinite(Number(it.paid)) && it.paid !== null && it.paid !== '') return Number(it.paid) + subs;
  const entry = catalogOf(it);
  if (!entry) return subs ? subs : null;
  try {
    const q = quote(entry.item, { rating: it.rating, grade: it.grade });
    const per = list === 'gear' ? Number(entry.item.stats?.costFor) || 1 : 1;
    return Math.round((q.unitCost / per) * 100) / 100 + subs;
  } catch {
    return null;
  }
}

function findOwned(ctx: ActionContext, actor: ShopActor, list: unknown, itemId: unknown): Loose {
  if (!LISTS.includes(list as string)) ctx.fail('Invalid list');
  const arr: Loose[] = Array.isArray(actor[list as string]) ? actor[list as string] : [];
  const it = arr.find((x) => x.id === itemId);
  if (!it) return ctx.fail('Item not found in the inventory');
  // A loaded credstick is money: it is emptied (42-trade) before it is sold.
  if (list === 'gear' && isCredstick(it) && stickCredit(it) > 0) ctx.fail('{item} still holds {amount}: unload it first', { item: biName(it), amount: nuyen(stickCredit(it)) });
  return it;
}

/** Installed accessory / mod of an owned item. */
function findSub(ctx: ActionContext, it: Loose, list: string, subId: unknown): Loose {
  const sub = SUB_OF[list];
  if (!sub || list === 'lifestyles') ctx.fail('Invalid list');
  const s: Loose | undefined = (Array.isArray(it[sub]) ? it[sub] : []).find((x: Loose) => x && x.id === subId);
  if (!s) return ctx.fail('Option not found');
  return s;
}

/** Take a sold line (an item, part of a gear stack, or an installed part) out of the actor's inventory. Returns the item. */
/** Name of the vehicle a weapon is on (« Built-in part of … »). */
const vehicleName = (actor: ShopActor, id: unknown): string | BiName => biName((actor.vehicles || []).find((v: Loose) => v?.id === id)) || '?';

function removeSoldLine(ctx: ActionContext, actor: ShopActor, line: OrderLine): Loose {
  const it = findOwned(ctx, actor, line.list, line.itemId);
  const list = line.list as string;
  if (line.subId) {
    const s = findSub(ctx, it, list, line.subId);
    if (s.included) ctx.fail('Built-in part of {item}: it goes with it', { item: biName(it) });
    it[SUB_OF[list]] = it[SUB_OF[list]].filter((x: Loose) => x.id !== s.id);
    if (list === 'vehicles') releaseWeapons(actor as Actor);
  } else {
    if (list === 'weapons' && it.augId) ctx.fail('Weapon built into an implant: sell the implant itself');
    if (list === 'weapons' && it.factory) ctx.fail('Built-in part of {item}: it goes with it', { item: vehicleName(actor, it.vehicleId) });
    if (list === 'gear') {
      const have = Math.max(0, Number(it.qty ?? 1) || 0);
      if (have < 1) ctx.fail('No copy of {item} left to sell', { item: biName(it) });
      if (line.qty > have) ctx.fail('Only {n} {item} left', { n: have, item: biName(it) });
      if (line.qty < have) it.qty = have - line.qty;
      else actor.gear = actor.gear.filter((g: Loose) => g.id !== it.id);
    } else {
      actor[list] = actor[list].filter((x: Loose) => x.id !== it.id);
      if (list === 'vehicles') releaseWeapons(actor as Actor);
    }
    if (list === 'augmentations') {
      removeBonus(actor as Actor, it.bonus);
      if (Array.isArray(actor.weapons)) actor.weapons = actor.weapons.filter((w: Loose) => w.augId !== it.id);
    }
    if (list === 'gear' && actor.matrix?.gearId === it.id && !actor.gear.some((g: Loose) => g.id === it.id)) {
      actor.matrix = { ...actor.matrix, device: '', rating: 0, attack: 0, sleaze: 0, dataProcessing: 0, firewall: 0 };
      delete actor.matrix.gearId;
    }
  }
  return it;
}

function applySell(ctx: ActionContext, actor: ShopActor, order: ShopOrder): void {
  const line = order.items[0];
  const it = removeSoldLine(ctx, actor, line);
  actor.nuyen = (Number(actor.nuyen) || 0) + order.total!;
  const item = line.subId ? lineText({ ...namesOf(line), target: namesOf(it) }) : lineText({ ...namesOf(line), qty: line.qty });
  if (order.account && !canPayWith(actor, order.account)) order.account = defaultAccount(actor);
  settleCash(actor, order.total!, order.account || defaultAccount(actor), ctx.uid); // paid in credsticks: loaded onto them
  history(actor, tk('Resale: {item}'), { item }, order.total!, 0, order.account);
  shopLog(ctx, actor.id, tk('{actor} sells {item} — {cost}'), { actor: actor.name, item, cost: nuyen(order.total) });
  notifyOwners(ctx, actor.id, 'sfx', { id: 'cash' });
}

// ---------------------------------------------------------------------------
// Fencing (SR5 p. 418-419; Run Faster p. 148 Made Man, p. 174 barter, p. 222 pawn shop)
// ---------------------------------------------------------------------------
const FENCE_LISTS: FenceItem['list'][] = ['weapons', 'armor', 'augmentations', 'gear', 'vehicles'];
const FENCE_METHODS: FenceMethod[] = ['fence', 'contact', 'madeMan', 'pawn', 'barter'];
const ACTIVE_FENCE: FenceStatus[] = ['searching', 'found', 'offer', 'pending'];
const SALE_APPROVALS: SaleApproval[] = ['never', 'loot', 'always'];
const MAX_FENCES = 200;
/** Find a buyer: Extended Etiquette + Charisma [Social] (10, Delivery Time interval) — SR5 p. 418. */
const FENCE_THRESHOLD = 10;
/** « Standard goods […] can't be fenced for more than a couple of nuyen » (SR5 p. 418). */
const STANDARD_GOODS_PRICE = 2;
/** Rates of the methods without a haggle (percent of the listed value; contact: × Loyalty). */
const FENCE_RATES = { contact: 5, madeMan: 30, pawn: 15 } as const;
/** Made Man quality (Run Faster p. 148): the syndicate fences stolen goods at 30 %. */
const MADE_MAN_ID = '45be40cc-a21a-4771-b47d-a532ea60b205';

/** Availability and legality of an owned item: its catalog entry, else its own `avail` text (custom loot); known = one of them exists. */
function ownedAvail(it: Loose): { value: number; legality: Legality; known: boolean } {
  const e = catalogOf(it);
  if (e) {
    try {
      const q = quote(e.item, { rating: it.rating, grade: it.grade });
      return { value: Number(q.availValue) || 0, legality: (q.legality || '') as Legality, known: true };
    } catch {}
  }
  if (it.avail) {
    const a = parseAvailString(it.avail);
    return { value: a.value, legality: a.legality as Legality, known: true };
  }
  return { value: 0, legality: '', known: false };
}

/** Is this item already up for sale (a pending resale / fence order, or a fence deal in progress)? */
function itemBusy(shop: ShopState, actorId: ActorId, itemId: string): boolean {
  if (shop.orders.some((o) => o.status === 'pending' && o.actorId === actorId && o.items.some((l) => (l.subId || l.itemId) === itemId))) return true;
  if ((shop.trades || []).some((d) => d.actorId === actorId && d.status === 'offered' && d.take.some((x) => x.itemId === itemId))) return true;
  return (shop.fences || []).some((d) => d.actorId === actorId && ACTIVE_FENCE.includes(d.status) && d.items.some((x) => x.itemId === itemId));
}

const hasMadeMan = (actor: ShopActor): boolean => (Array.isArray(actor.qualities) ? actor.qualities : []).some((q: Loose) => q && (q.catalogId === MADE_MAN_ID || /\bmade man\b/.test(fold(q.name)) || /\bmade man\b/.test(fold(q.nameEn))));

/** What a buyer pays for one line at `pct` %: standard goods are worth a couple of nuyen at most (except at a pawn shop). */
function lineOffer(l: FenceItem, pct: number, method: FenceMethod): number {
  const v = Number(l.value) || 0;
  if (l.standard && method !== 'pawn') return Math.min(v, STANDARD_GOODS_PRICE) * l.qty;
  return Math.round((v * l.qty * pct) / 100);
}
const fenceOffer = (deal: Pick<FenceDeal, 'items' | 'method'>, pct: number): number => deal.items.reduce((s, l) => s + lineOffer(l, pct, deal.method), 0);

/**
 * The haggle's buyer: the GM's pick (an NPC actor, else a bestiary template, by name: their Negotiation + Charisma and
 * Social limit), else a default buyer of Professional Rating PR (house approximation: Charisma = Negotiation = PR + 1,
 * Willpower PR + 1 → pool 2 × PR + 2, Social limit PR + 3).
 */
function fenceBuyer(state: TableState, deal: FenceDeal): FenceBuyer & { rating?: number } {
  const key = fold(deal.buyerName);
  if (key) {
    const src: Loose | undefined =
      Object.values(state.actors || {}).find((a) => a && a.type === 'npc' && fold(a.name) === key) || Object.values(state.bestiary || {}).find((tp) => tp && fold(tp.name) === key);
    if (src?.attributes) return { name: String(src.name), pool: Math.max(0, skillPool(src, 'negotiation').pool), limit: Math.max(1, derive(src).limits.social) };
  }
  const pr = clampInt(deal.buyerRating ?? state.shop.fenceRating, 0, 12, 3);
  return { name: '', rating: pr, pool: 2 * pr + 2, limit: pr + 3 };
}

/** Bring a deal up to date with its rolls' live hits (Edge « Second Chance » rerolls a log entry in place). */
function liveFence(state: TableState, deal: FenceDeal): FenceDeal {
  const entry = (id: string) => (state.log || []).find((x) => x.id === id);
  if (deal.search && ['searching', 'found', 'failed'].includes(deal.status)) {
    for (const r of deal.search.rolls) {
      const e = entry(r.logId);
      if (typeof e?.roll?.hits === 'number') Object.assign(r, { hits: e.roll.hits, glitch: !!e.roll.glitch, critGlitch: !!e.roll.critGlitch });
    }
    settleSearch(deal);
  }
  if (deal.haggle && deal.status === 'offer') {
    const e = entry(deal.haggle.logId);
    if (typeof e?.roll?.hits === 'number' && e.roll.hits !== deal.haggle.hits) {
      deal.haggle.hits = e.roll.hits;
      deal.haggle.net = deal.haggle.hits - deal.haggle.buyerHits;
      deal.pct = haggledPct(deal.haggle.net);
      deal.offer = fenceOffer(deal, deal.pct);
    }
  }
  return deal;
}

/** 25 % of the listed value, ± 5 % per net hit (SR5 p. 419). */
const haggledPct = (net: number): number => Math.max(0, Math.min(100, 25 + 5 * net));

const addFlag = (deal: { flags?: string[] }, f: string) => (deal.flags = [...new Set([...(deal.flags || []), f])]);

/** Search outcome: a critical glitch fails the extended test; 10 hits find a buyer after (intervals × interval) in game. */
function settleSearch(deal: FenceDeal): void {
  const s = deal.search!;
  const total = s.rolls.reduce((n, r) => n + (Number(r.hits) || 0), 0);
  if (s.rolls.some((r) => r.glitch)) addFlag(deal, 'glitch');
  if (s.rolls.some((r) => r.critGlitch)) {
    addFlag(deal, 'critGlitch');
    deal.status = 'failed';
    delete s.foundHours;
  } else if (total >= s.threshold) {
    deal.status = 'found';
    s.foundHours = s.rolls.length * s.intervalHours;
  } else {
    deal.status = 'searching';
    delete s.foundHours;
  }
}

const searchTotal = (deal: FenceDeal): number => (deal.search?.rolls || []).reduce((n, r) => n + (Number(r.hits) || 0), 0);

function pushFence(shop: ShopState, deal: FenceDeal): void {
  shop.fences.push(deal);
  if (shop.fences.length > MAX_FENCES) {
    // Drop the oldest finished deals first; never the ones in progress.
    let excess = shop.fences.length - MAX_FENCES;
    shop.fences = shop.fences.filter((d) => !(excess > 0 && !ACTIVE_FENCE.includes(d.status) && excess--));
  }
}

/** A deal the user may act on (the actor's owner or the GM), with live hits. */
function ownDeal(ctx: ActionContext, dealId: unknown): FenceDeal {
  const deal = (ctx.state.shop.fences || []).find((d) => d.id === dealId);
  if (!deal) return ctx.fail('Deal not found');
  if (!ctx.owns(deal.actorId)) ctx.fail('That is not your character');
  return liveFence(ctx.state, deal);
}

/** Items of a deal as one translatable list « Ares Predator V, Medkit ×2 ». */
const fenceItemsParam = (deal: Pick<FenceDeal, 'items'>): ParamItem[] => deal.items.map((l) => lineText({ name: l.name, qty: l.qty }));

/** Approved fence order: the items leave the inventory, the money comes in (cash or the chosen account). */
function applyFence(ctx: ActionContext, actor: ShopActor, order: ShopOrder): void {
  for (const line of order.items) removeSoldLine(ctx, actor, line);
  const total = Number(order.total) || 0;
  actor.nuyen = (Number(actor.nuyen) || 0) + total;
  if (order.account && !canPayWith(actor, order.account)) order.account = defaultAccount(actor);
  settleCash(actor, total, order.account || defaultAccount(actor), ctx.uid);
  const items = summary(order.items);
  history(actor, order.barter ? tk('Bartered: {items}') : tk('Fenced: {items}'), { items }, total, 0, order.account);
  shopLog(ctx, actor.id, order.barter ? tk('{actor} barters {items} — {cost}') : tk('{actor} fences {items} — {cost}'), { actor: actor.name, items, cost: nuyen(total) });
  notifyOwners(ctx, actor.id, 'sfx', { id: 'cash' });
}

/** Price of a bundle from the sum of its items: fixed, or that sum minus a percentage (rounded to the nuyen). */
function bundlePrice(b: Pick<ShopBundle, 'price'>, sum: number): number {
  return b.price.kind === 'percent' ? Math.max(0, Math.round(sum * (100 - b.price.value) / 100)) : Math.max(0, Math.round(b.price.value));
}

// ---------------------------------------------------------------------------
// GM trades (shop.trades): items for items and / or a fixed amount of nuyen
// ---------------------------------------------------------------------------
const MAX_TRADES = 100;
const MAX_OPEN_TRADES = 10;

/** The runner's items a trade takes ({ list, itemId, qty }, like a resale): checked, named, never twice. */
function tradeTakeLines(ctx: ActionContext, actor: ShopActor, raws: unknown, skipTrade?: string): OrderLine[] {
  const list0 = Array.isArray(raws) ? raws : [];
  if (list0.length > 20) ctx.fail('Too many items (20 max)');
  const seen = new Set<string>();
  return list0.map((raw: Loose) => {
    const list = str(raw?.list, 20) as FenceItem['list'];
    const itemId = str(raw?.itemId, 80);
    if (!FENCE_LISTS.includes(list)) ctx.fail('Invalid list');
    if (seen.has(itemId)) ctx.fail('This item is listed twice');
    seen.add(itemId);
    const it = findOwned(ctx, actor, list, itemId);
    if (list === 'weapons' && (it.augId || it.natural || isUnarmed(it))) ctx.fail('{item} cannot be traded', { item: biName(it) });
    const shop = ctx.state.shop;
    const busy = (shop.trades || []).some((d) => d.id !== skipTrade && d.actorId === actor.id && d.status === 'offered' && d.take.some((x) => x.itemId === it.id));
    if (busy || itemBusy({ ...shop, trades: [] }, actor.id, it.id)) ctx.fail('{item} is already up for sale', { item: biName(it) });
    const have = list === 'gear' ? Math.max(0, int(it.qty ?? 1, 0)) : 1;
    if (have < 1) ctx.fail('No copy of {item} left to sell', { item: biName(it) });
    return { list, itemId: it.id, name: it.name, qty: list === 'gear' ? clampInt(raw?.qty ?? have, 1, have, 1) : 1 } as OrderLine;
  });
}

/** Accept a trade: everything is checked before anything changes (a failed check leaves the runner untouched). */
function applyTrade(ctx: ActionContext, actor: ShopActor, trade: ShopTrade, account: string): ShopOrder {
  for (const l of trade.take) {
    const it = findOwned(ctx, actor, l.list, l.itemId);
    if (l.list === 'gear' && Math.max(0, Number(it.qty ?? 1) || 0) < l.qty) ctx.fail('Only {n} {item} left', { n: Number(it.qty ?? 1) || 0, item: biName(it) });
  }
  checkStock(ctx, trade.give);
  checkEssence(ctx, actor, trade.give);
  if (trade.nuyen > 0) checkFunds(ctx, actor, trade.nuyen, account);
  for (const l of trade.take) removeSoldLine(ctx, actor, l);
  const order: ShopOrder = {
    id: ctx.uid('ord'), ts: ctx.now, actorId: actor.id, userId: ctx.user.id, by: ctx.isGM ? 'MJ' : ctx.user.name, kind: 'trade',
    items: trade.give, taken: trade.take, total: trade.nuyen, status: 'done', ...(trade.nuyen ? { account } : {}),
    ...(trade.label ? { gmNote: trade.label } : {}),
  };
  const notes = deliverLines(ctx, actor, order, false);
  if (trade.nuyen) {
    actor.nuyen = (Number(actor.nuyen) || 0) - trade.nuyen;
    settleCash(actor, -trade.nuyen, account, ctx.uid);
  }
  const given = trade.give.length ? summary(trade.give) : '—';
  const taken = trade.take.length ? summary(trade.take) : '—';
  const p = { actor: actor.name, given, taken, cost: nuyen(Math.abs(trade.nuyen)), notes: notesParam(notes) };
  const key = trade.nuyen > 0 ? tk('Trade: {given} for {taken} + {cost}') : trade.nuyen < 0 ? tk('Trade: {given} for {taken}, {cost} received') : tk('Trade: {given} for {taken}');
  history(actor, key, p, -trade.nuyen, 0, trade.nuyen ? account : undefined);
  shopLog(ctx, actor.id, tk('{actor} accepts a trade: gets {given}, gives {taken} ({cost})'), { ...p, cost: trade.nuyen > 0 ? `−${nuyen(trade.nuyen)}` : trade.nuyen < 0 ? `+${nuyen(-trade.nuyen)}` : nuyen(0) });
  notifyOwners(ctx, actor.id, 'sfx', { id: 'cash' });
  return order;
}

// ---------------------------------------------------------------------------
// Martial arts (karma; Run & Gun p.128 — a style includes its first technique)
// ---------------------------------------------------------------------------
/** Validate a martial art request → { style, existing, techniques (new catalog techniques), karma }. */
function martialPlan(ctx: ActionContext, actor: ShopActor, styleId: unknown, techniqueIds: unknown) {
  const style = MARTIAL.get(str(styleId, 80));
  if (!style) return ctx.fail('Unknown martial art');
  const known: Loose | undefined = (Array.isArray(actor.martialArts) ? actor.martialArts : []).find((m: Loose) => m.catalogId === style.id);
  const ids = [...new Set((Array.isArray(techniqueIds) ? techniqueIds : []).map((x) => str(x, 80)).filter(Boolean))].slice(0, 20);
  const techs = ids.map((id) => {
    const t: Loose | undefined = (style.stats?.techniques || []).find((x: Loose) => x.id === id);
    if (!t) return ctx.fail('Unknown technique for {style}', { style: biName(style) });
    return t;
  });
  const fresh = techs.filter((t) => !(known?.techniques || []).some((k: Loose) => k.catalogId === t.id));
  if (known && !fresh.length) ctx.fail('Nothing new to learn');
  const karma = martialKarma(style, known || null, fresh.length);
  return { style, known, techniques: fresh, karma };
}

/** Grant a martial art plan to an actor (karma deducted unless free). */
function applyMartial(ctx: ActionContext, actor: ShopActor, plan: ReturnType<typeof martialPlan>, { free }: { free: boolean }): Loose {
  if (!free && (Number(actor.karma) || 0) < plan.karma) ctx.fail('Not enough karma: {cost} needed, {have} available', { cost: plan.karma, have: Number(actor.karma) || 0 });
  actor.martialArts = Array.isArray(actor.martialArts) ? actor.martialArts : [];
  let m: Loose = actor.martialArts.find((x: Loose) => x.catalogId === plan.style.id);
  if (!m) {
    m = { id: ctx.uid('ma'), catalogId: plan.style.id, name: itemName(plan.style), rating: 1, techniques: [] };
    actor.martialArts.push(m);
  }
  if (!Array.isArray(m.techniques)) m.techniques = [];
  for (const t of plan.techniques) {
    const tech: Loose = { id: ctx.uid('tec'), catalogId: t.id, name: t.name };
    if (t.nameFr) tech.nameFr = t.nameFr;
    m.techniques.push(tech);
  }
  fillActorRefs(actor);
  completeItemNames(actor);
  const names = plan.techniques.map((t) => biName(t));
  const params = { style: biName(m), techniques: names.length ? names : '—', karma: free ? 0 : plan.karma };
  if (!free) actor.karma = (Number(actor.karma) || 0) - plan.karma;
  history(actor, tk('Martial art: {style} ({techniques})'), params, 0, free ? 0 : -plan.karma);
  shopLog(ctx, actor.id, tk('{actor} learns {style} ({techniques}) — {karma} karma'), { actor: actor.name, ...params });
  notifyOwners(ctx, actor.id, 'sfx', { id: 'level-up' });
  return m;
}

// ---------------------------------------------------------------------------
// Specials (fixer deals)
// ---------------------------------------------------------------------------
function sanitizeSpecial(ctx: ActionContext, src: Loose, prev: Partial<ShopSpecial> = {}): ShopSpecial {
  const out: Loose = { ...prev };
  const fileOk = (f: unknown) => SHOP_FILES.includes(f as CatalogFile) && !isUpgradeFile(f as string);
  if (src.name !== undefined) out.name = str(src.name, 120) || prev.name || ctx.t('Unnamed deal'); // stored in the table language
  if (src.category !== undefined) out.category = str(src.category, 60);
  if (src.file !== undefined) out.file = fileOk(src.file) ? src.file : 'gear';
  if (src.cost !== undefined) out.cost = Math.max(0, int(src.cost));
  if (src.avail !== undefined) {
    const a = parseAvailString(src.avail);
    out.avail = `${a.value}${a.legality}`;
  }
  if (src.stock !== undefined) out.stock = src.stock === null || src.stock === '' ? null : Math.max(0, int(src.stock));
  if (src.notes !== undefined) out.notes = str(src.notes, 2000);
  if (src.gmNotes !== undefined) out.gmNotes = str(src.gmNotes, 2000);
  if (src.hidden !== undefined) out.hidden = !!src.hidden;
  if (src.forActorIds !== undefined) out.forActorIds = Array.isArray(src.forActorIds) ? src.forActorIds.filter((id: unknown) => typeof id === 'string').slice(0, 20) : [];
  if (src.rating !== undefined) out.rating = src.rating === null || src.rating === '' ? null : Math.max(0, int(src.rating));
  if (src.grade !== undefined) out.grade = GRADES[src.grade as keyof typeof GRADES] ? src.grade : 'standard';
  if (src.essence !== undefined) out.essence = src.essence === null || src.essence === '' ? null : Math.max(0, round3(Number(src.essence) || 0));
  if (src.catalogRef !== undefined) out.catalogRef = src.catalogRef && INDEX.has(src.catalogRef) && !isUpgradeFile(INDEX.get(src.catalogRef)!.file) ? src.catalogRef : null;
  if (src.stats !== undefined && src.stats && typeof src.stats === 'object') out.stats = JSON.parse(JSON.stringify(src.stats));
  if (src.originalCost !== undefined) out.originalCost = src.originalCost === null ? null : Math.max(0, int(src.originalCost));
  if (!out.file) out.file = out.catalogRef ? INDEX.get(out.catalogRef)?.file || 'gear' : 'gear';
  if (out.stock === undefined) out.stock = null;
  if (!out.avail) out.avail = '0';
  if (out.cost === undefined) out.cost = 0;
  return out as ShopSpecial;
}

// ---------------------------------------------------------------------------
// Historic upgrades restore (data/seed/upgrades-restore.json): lifestyle qualities, weapon accessories and armor
// mods the characters had in Chummer, lost on the way Chummer → Foundry → app. Applied once per actor.
// ---------------------------------------------------------------------------
function matchItem(list: unknown, spec: Loose): Loose | null {
  if (!Array.isArray(list)) return null;
  if (spec.catalogId) {
    const byId = list.find((x: Loose) => x && x.catalogId === spec.catalogId);
    if (byId) return byId;
  }
  const m = fold(spec.match || '');
  return m ? list.find((x: Loose) => x && fold(x.name).includes(m)) || null : null;
}

/** Apply the restore spec of one actor. Returns the number of upgrades added. */
export function restoreUpgrades(actor: ShopActor, spec: Loose, makeId: (prefix: string) => string): number {
  let added = 0;
  const NOTE = String(spec.note || 'Chummer').slice(0, 500);
  if (spec.lifestyleNote && Array.isArray(actor.lifestyles)) {
    // Historic lifestyle kept as a note only (e.g. a retired PC whose current lifestyle differs from the Chummer one).
    const l = primaryLifestyle(actor);
    const note = String(spec.lifestyleNote).slice(0, 1500);
    if (l && !String(l.notes || '').includes(note.slice(0, 60))) l.notes = (l.notes ? `${l.notes}

` : '') + note;
  }
  if (spec.lifestyle && Array.isArray(actor.lifestyles)) {
    const l = matchItem(actor.lifestyles, spec.lifestyle);
    if (l && !(l.qualities || []).length) {
      const baseItem = [...INDEX.values()].find((e) => e.file === 'lifestyles' && e.item.name === spec.lifestyle.base)?.item;
      if (baseItem) {
        l.base = baseOf(baseItem.name);
        l.catalogId ||= baseItem.id;
        l.baseCost = Math.round(Number(baseItem.cost) || 0);
      }
      l.qualities = [];
      for (const id of spec.lifestyle.qualities || []) {
        const it = INDEX.get(id)?.item;
        if (!it) continue;
        l.qualities.push(qualityFromCatalog(it, { id: makeId('lsq'), cost: quote(it, { markup: 0 }).base, notes: NOTE }));
        added++;
      }
      settleLifestyles(actor);
    }
  }
  const ctx = { uid: makeId };
  for (const w of spec.weapons || []) {
    const weapon = matchItem(actor.weapons, w);
    if (!weapon) continue;
    const cat = catalogOf(weapon)?.item;
    if (!Array.isArray(weapon.mounts) && Array.isArray(cat?.stats?.mounts)) weapon.mounts = [...cat.stats.mounts];
    weapon.accessories = Array.isArray(weapon.accessories) ? weapon.accessories : [];
    for (const a of w.accessories || []) {
      const it = INDEX.get(a.id)?.item;
      if (!it || weapon.accessories.some((x: Loose) => x.catalogId === it.id)) continue;
      weapon.accessories.push(accessoryItem(ctx, it, { mount: a.mount ?? '', ...(a.included ? { included: true } : { cost: Number(it.cost) || 0 }), notes: NOTE }));
      added++;
    }
  }
  for (const s of spec.armor || []) {
    const armor = matchItem(actor.armor, s);
    if (!armor) continue;
    const cat = catalogOf(armor)?.item;
    if ((armor.capacity === undefined || armor.capacity === null) && cat?.stats?.capacity !== undefined) armor.capacity = Number(cat.stats.capacity) || 0;
    armor.mods = Array.isArray(armor.mods) ? armor.mods : [];
    for (const m of s.mods || []) {
      const it = INDEX.get(m.id)?.item;
      if (!it || armor.mods.some((x: Loose) => x.catalogId === it.id)) continue;
      const cap = armorCapacity(armor, cat);
      const q = quote(it, { rating: m.rating, vars: { ArmorCost: Number(cat?.cost) || 0, Capacity: cap } });
      const mod: Loose = { id: makeId('mod'), catalogId: it.id, name: it.name, capacity: armorModFit({ ...armor, mods: [] }, cat, it, q.rating).need, cost: q.unitCost, avail: it.avail || '', notes: NOTE };
      if (it.nameFr) mod.nameFr = it.nameFr;
      if (q.rating) mod.rating = q.rating;
      // The stored armor rating came from Foundry and already counts the mod's armor bonus: no effects.armor here.
      if (it.stats?.armor && !s.ratingIncludesMods) mod.effects = { armor: Number(it.stats.armor) || 0 };
      armor.mods.push(mod);
      added++;
    }
  }
  return added;
}

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Action payloads (players send most of them: every field is validated by the handlers)
// ---------------------------------------------------------------------------
interface BuyPayload {
  actorId?: ActorId;
  /** Shop (default: the first one the runner sees). */
  storeId?: string;
  /** Payment account (a SIN id or 'cash'; shared/bank.ts). Default: the actor's default account. */
  account?: unknown;
  items?: CartLine[];
}
interface AvailTestPayload {
  actorId?: ActorId;
  storeId?: string;
  item?: CartLine;
  useSpec?: boolean;
  /** Edge: Push the Limit. */
  explode?: boolean;
  modifier?: number;
  contactId?: string;
  overpay?: number;
}
interface GivePayload extends CartLine {
  actorId?: ActorId;
  storeId?: string;
  items?: CartLine[];
}
interface SellPayload {
  actorId?: ActorId;
  storeId?: string;
  /** Payment account (a SIN id or 'cash'; shared/bank.ts). Default: the actor's default account. */
  account?: unknown;
  list?: string;
  itemId?: string;
  subId?: string;
  qty?: number;
  /** GM: total override. */
  price?: number | string | null;
}
interface RemoveUpgradePayload {
  actorId?: ActorId;
  list?: string;
  itemId?: string;
  subId?: string;
}
interface SetAccessoryPayload {
  actorId?: ActorId;
  weaponId?: string;
  subId?: string;
  equipped?: boolean;
  mount?: string;
}
interface BundlePayload {
  storeId?: string;
  bundle?: Partial<ShopBundle> & { items?: Array<Partial<ShopBundleItem>> };
}
interface BuyBundlePayload {
  actorId?: ActorId;
  bundleId?: string;
  account?: unknown;
}
interface ExpensePayload {
  actorId?: ActorId;
  amount?: unknown;
  reason?: unknown;
  account?: unknown;
}
interface TradePayload {
  actorId?: ActorId;
  /** Shop whose prices / deals the given lines take (default: the first). */
  storeId?: string;
  give?: CartLine[];
  take?: Array<{ list?: unknown; itemId?: unknown; qty?: unknown }>;
  nuyen?: unknown;
  label?: unknown;
  note?: unknown;
}
interface TradeAnswerPayload {
  tradeId?: string;
  accept?: boolean;
  account?: unknown;
}
interface ResolvePayload {
  orderId?: string;
  approve?: boolean;
  note?: string;
  /** Override (negotiated price). */
  total?: number | string | null;
}
interface OrderPayload {
  orderId?: string;
}
interface MartialArtPayload {
  actorId?: ActorId;
  styleId?: string;
  techniqueIds?: string[];
  /** GM: no karma. */
  free?: boolean;
}
interface SettingsPayload {
  storeId?: string;
  name?: string;
  tagline?: string;
  forActorIds?: unknown[];
  open?: boolean;
  markup?: number;
  sellRate?: number;
  maxAvail?: number;
  allowRestricted?: boolean;
  allowForbidden?: boolean;
  approval?: string;
  availTest?: string;
  availFree?: number;
  categories?: Record<string, boolean>;
  saleApproval?: string;
  fenceRating?: number;
}
interface FencePayload {
  actorId?: ActorId;
  /** The shop the runner goes through (it must be open). */
  storeId?: string;
  items?: Array<{ list?: unknown; itemId?: unknown; qty?: unknown }>;
  method?: string;
  contactId?: string;
}
interface FenceRollPayload {
  dealId?: string;
  useSpec?: boolean;
  /** Edge: Push the Limit. */
  explode?: boolean;
  modifier?: number;
}
interface FenceAcceptPayload {
  dealId?: string;
  /** Payment account (a SIN id or 'cash'). */
  account?: unknown;
  /** Barter: the service wanted in exchange. */
  barter?: string;
}
interface FenceBuyerPayload {
  dealId?: string;
  /** NPC actor / bestiary template name ('' = the default buyer). */
  name?: string;
  /** Professional Rating of the default buyer. */
  rating?: number | null;
}
interface AddSpecialPayload {
  storeId?: string;
  special?: Loose;
  fromRef?: string;
  rating?: number;
  grade?: string;
  [field: string]: unknown;
}
interface UpdateSpecialPayload {
  id?: string;
  patch?: Loose;
}
interface IdPayload {
  id?: string;
}
interface AddDiscountPayload {
  actorId?: ActorId;
  scope?: unknown;
  ref?: unknown;
  kind?: unknown;
  value?: unknown;
  label?: unknown;
}
interface PayLifestylePayload {
  actorId?: ActorId;
  /** Payment account (a SIN id or 'cash'; shared/bank.ts). Default: the actor's default account. */
  account?: unknown;
  /** Default: primary. */
  lifestyleId?: string;
  months?: number;
}
interface MovePayload {
  actorId?: ActorId;
  /** Payment account (a SIN id or 'cash'; shared/bank.ts). Default: the actor's default account. */
  account?: unknown;
  lifestyleId?: string;
  /** HOME_LAYOUTS id (the flat). */
  layout?: string | null;
  /** Spot on the city map (cells). */
  x?: number | null;
  y?: number | null;
}

/**
 * Choose or change a lifestyle's home: the flat (`layout`) and / or its spot on the city map (`x`, `y`). Setting either
 * for the first time is free; changing one that is already set is a move and costs one fee (homeMoveCost: a month of
 * the level's base rent), even when both change. The GM moves runners for free. A new spot forgets the GM's invitations.
 */
function moveHome(ctx: ActionContext, { actorId, lifestyleId, layout, x, y, account }: MovePayload) {
  const actor = getActor(ctx, actorId);
  const lf: Loose | undefined = (actor.lifestyles || []).find((l: Loose) => l.id === lifestyleId);
  if (!lf) return ctx.fail('Lifestyle not found');
  const wantsLayout = layout !== undefined && layout !== null && layout !== '';
  const wantsPlace = x !== undefined && x !== null && y !== undefined && y !== null;
  if (!wantsLayout && !wantsPlace) ctx.fail('Nothing to change');
  let next = null;
  if (wantsLayout) {
    next = typeof layout === 'string' && Object.prototype.hasOwnProperty.call(HOME_LAYOUTS, layout) ? HOME_LAYOUTS[layout as keyof typeof HOME_LAYOUTS] : null;
    if (!next || !next.bases.includes(String(lf.base || ''))) return ctx.fail('This home does not match this lifestyle');
  }
  let place = null;
  if (wantsPlace) {
    const city = activeCity(ctx.state);
    if (!city) return ctx.fail('There is no city map on this table');
    place = placeAt(city, x, y, ctx.now);
    if (!place) return ctx.fail('Invalid position');
  }
  const current = homeLayout(lf);
  const curPlace = lf.place && Number.isFinite(lf.place.x) ? lf.place : null;
  const layoutChange = !!next && next.id !== current?.id;
  const placeChange = !!place && !samePlace(place, curPlace);
  if (!layoutChange && !placeChange) ctx.fail('You already live here');
  const isMove = (layoutChange && !!current) || (placeChange && !!curPlace);
  const fee = isMove && !ctx.isGM ? homeMoveCost(lf) : 0;
  if (fee > 0) {
    const acc = askedAccount(ctx, actor, account); // a burned SIN fails before anything changes
    checkFunds(ctx, actor, fee, acc);
    actor.nuyen = (Number(actor.nuyen) || 0) - fee;
    settleCash(actor, -fee, acc, ctx.uid);
    history(actor, tk('Moving: {name}'), { name: lf.name }, -fee, 0, acc);
    notifyOwners(ctx, actorId as ActorId, 'sfx', { id: 'cash' });
  }
  const moves = (Number(lf.home?.moves) || 0) + (isMove ? 1 : 0);
  if (layoutChange) {
    // the old flat's map is kept as a « former home »; the new flat gets its own table map
    archiveHomeMap(ctx.state, lf as Lifestyle);
    lf.home = { layout: next!.id, since: ctx.now, moves };
    createHomeMap(ctx.state, actor as Actor, lf as Lifestyle);
  } else if (lf.home && isMove) lf.home = { ...lf.home, since: ctx.now, moves };
  if (placeChange) lf.place = place;
  if (isMove) shopLog(ctx, actorId as ActorId, fee ? tk('{actor} moves ({name}) — {cost}') : tk('{actor} moves ({name})'), { actor: actor.name, name: lf.name, cost: nuyen(fee) });
  else shopLog(ctx, actorId as ActorId, tk('{actor} moves in ({name})'), { actor: actor.name, name: lf.name });
  return { layout: lf.home?.layout ?? null, place: lf.place ?? null, fee, mapId: lf.home?.mapId ?? null };
}

/**
 * Loot pools (41-loot): the items a catalog line delivers (GM, no price, no rules), built as a purchase would build them
 * — weapons with their included accessories, armor, gear stacks (ammunition by the pack), vehicles. Implants, upgrades
 * and lifestyles cannot be loot (the GM adds a custom item instead).
 */
export function catalogLootItems(ctx: ActionContext, raw: CartLine): Array<{ list: 'weapons' | 'armor' | 'gear' | 'vehicles'; item: Loose }> {
  const scratch: ShopActor = { id: '__loot', name: 'loot', attributes: { ESS: 6 }, weapons: [], armor: [], augmentations: [], gear: [], vehicles: [] };
  const ref = str(raw?.ref, 120);
  const entry = INDEX.get(ref);
  if (!entry) return ctx.fail('Item not in the catalog');
  if (isUpgradeFile(entry.file) || ['lifestyles', 'cyberware', 'bioware'].includes(entry.file)) ctx.fail('This item cannot go in a loot pool');
  const line = resolveLine(ctx, { ref, qty: raw.qty, rating: raw.rating, grade: raw.grade }, scratch);
  addLine(ctx, scratch, line, {});
  fillActorRefs(scratch);
  return (['weapons', 'armor', 'gear', 'vehicles'] as const).flatMap((list) => (scratch[list] as Loose[]).map((item) => ({ list, item })));
}

const mod: ServerModule = {
  name: 'shop',

  init(state, { readSeed }) {
    ensureHomeMaps(state); // flats picked before home maps existed
    const d = defaults();
    state.shop = state.shop && typeof state.shop === 'object' ? state.shop : ({} as ShopState);
    const shop = state.shop;
    const loose = shop as unknown as Loose;
    for (const [k, v] of Object.entries(d)) if (loose[k] === undefined) loose[k] = v;
    if (!Array.isArray(shop.orders)) shop.orders = [];
    if (!Array.isArray(shop.availTests)) shop.availTests = [];
    if (!Array.isArray(shop.fences)) shop.fences = [];
    if (!Array.isArray(shop.discounts)) shop.discounts = [];
    if (!Array.isArray(shop.trades)) shop.trades = [];
    const books = shop.books && typeof shop.books === 'object' ? shop.books : {};
    const chosen = VEHICLE_BOOKS.filter((b) => typeof books[b] === 'boolean').map((b) => [b, books[b]]);
    if (chosen.length) shop.books = Object.fromEntries(chosen);
    else delete shop.books;
    // One shop at the top of state.shop (older saves) → the first shop, Cabana.
    if (!Array.isArray(shop.stores)) {
      const first: Loose = { id: SEED_STORE, name: 'Cabana', tagline: tk('Perrine Cabana, fixer — « Tell me what you need, sweetie. »') };
      for (const k of STORE_FIELDS) if (loose[k] !== undefined) first[k] = loose[k];
      shop.stores = [first as ShopStore];
    }
    for (const k of STORE_FIELDS) delete loose[k];
    // The street (shopping with no shop): saves from before it take the first shop's rules.
    if (!shop.street || typeof shop.street !== 'object') {
      const src = shop.stores.find((st) => st.id === SEED_STORE) || shop.stores[0];
      shop.street = { ...(src ? JSON.parse(JSON.stringify(src)) : storeDefaults()), id: STREET_ID, name: 'Street' };
    }
    Object.assign(shop.street, { id: STREET_ID, name: 'Street', specials: [], removedSeedIds: [] });
    delete shop.street.tagline;
    delete shop.street.forActorIds;
    normalizeStore(shop.street);
    for (const st of shop.stores) normalizeStore(st);
    const seedStore = shop.stores.find((st) => st.id === SEED_STORE);
    const seed = readSeed<{ specials?: ShopSpecial[] }>('shop.json', { specials: [] }) || {};
    for (const sp of seedStore ? seed.specials || [] : []) {
      if (!sp?.id || findSpecial(shop, sp.id) || seedStore!.removedSeedIds!.includes(sp.id)) continue;
      seedStore!.specials.push({ stock: null, ...JSON.parse(JSON.stringify(sp)) });
    }
    // Lifestyles: the characters module migrated actor.lifestyle → actor.lifestyles[] (normalizeActor); keep costs derived.
    for (const a of Object.values(state.actors || {}) as ShopActor[]) {
      if (a && typeof a === 'object' && a.lifestyle && typeof a.lifestyle === 'object' && !Array.isArray(a.lifestyles)) {
        // Safety net when the characters module did not run its migration (e.g. module order changed).
        a.lifestyles = [{ id: `ls_${a.id}`, name: String(a.lifestyle.name || 'Lifestyle').slice(0, 120), base: '', baseCost: Math.max(0, Number(a.lifestyle.monthlyCost) || 0), monthsPaid: Math.max(0, Math.round(Number(a.lifestyle.monthsPaid) || 0)), primary: true, qualities: [], notes: '' }];
        delete a.lifestyle;
      }
      if (a && Array.isArray(a.lifestyles)) {
        // Options stored before `baseOnly` existed (Extra Secure: % of the base cost only) get the catalog flag.
        for (const l of a.lifestyles) for (const q of Array.isArray(l?.qualities) ? l.qualities : []) if (q && q.baseOnly === undefined && q.catalogId && catalogItem(q.catalogId)?.stats?.baseOnly) q.baseOnly = true;
        settleLifestyles(a);
      }
    }
    // Historic upgrades (once per actor).
    const restore = readSeed<{ actors?: Record<ActorId, Loose> } | null>('upgrades-restore.json', null);
    if (restore?.actors) {
      shop.restored = Array.isArray(shop.restored) ? shop.restored : [];
      let n = 0;
      for (const [id, spec] of Object.entries(restore.actors)) {
        const a = state.actors?.[id];
        if (!a || shop.restored.includes(id)) continue;
        // inferred = a guess, not a Chummer file (Anthony): never applied on boot, only by tools/restore-lifestyles.ts --include-inferred.
        if (spec?.inferred) continue;
        let k = 0;
        const make = (p: string) => `${p}_r${id.replace(/\W/g, '').slice(-6)}${(k++).toString(36)}${Date.now().toString(36).slice(-4)}`;
        const added = restoreUpgrades(a, spec, make);
        fillActorRefs(a);
        shop.restored.push(id);
        if (added) {
          history(a, tk('Options restored from Chummer: {n}'), { n: added }, 0);
          n += added;
        }
      }
      if (n) console.log(`[shop] ${n} upgrade(s) restored from the Chummer files`);
    }
  },

  actions: {
    // Buy: { actorId, items: [{ ref: catalogId | 'special:<id>', qty, rating?, grade?, price? (variable-cost items), setMatrix?,
    //        target?: { itemId } (upgrades: weapon / armor / vehicle / lifestyle id), mount? (accessories),
    //        lifestyleName?, primary? (new lifestyle; qty = months paid) }] }
    // Player: own actor only, shop rules apply, may create a pending order. GM: immediate ("Vendre au PJ").
    'shop/buy': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, items, account, storeId }: BuyPayload) {
        const actor = getActor(ctx, actorId);
        if (!Array.isArray(items) || !items.length) return ctx.fail('Empty cart');
        const acc = askedAccount(ctx, actor, account);
        if (items.length > 50) ctx.fail('Cart too full (50 lines max)');
        const shop = ctx.state.shop;
        const store = storeOf(ctx, storeId, actor);
        const lines = resolveLines(ctx, actor, items, store);
        if (!ctx.isGM) checkRules(ctx, lines, store);
        checkStock(ctx, lines);
        checkEssence(ctx, actor, lines);
        const testIds = ctx.isGM ? [] : claimAvailTests(ctx, actor, lines, store);
        const deals = cartDiscounts(shop, actor.id, lines);
        const total = lines.reduce((s, l) => s + ((l.unitCost ?? 0) + (l.surcharge || 0)) * l.qty, 0) - deals.off;
        checkFunds(ctx, actor, total, acc);
        const flags = [...new Set(lines.flatMap((l) => lineFlags(store, l)))];
        // Lifestyle options that lower the rent (negative qualities: Thrifty, Dangerous Area…) always wait for the GM.
        const needsApproval =
          !ctx.isGM &&
          (store.approval === 'always' || lines.some((l) => l.lowersRent) || (store.approval === 'restricted' && lines.some((l) => !l.specialId && (l.legality || l.variablePrice))));
        const order: ShopOrder = {
          id: ctx.uid('ord'), ts: ctx.now, storeId: store.id, actorId: actorId as ActorId, userId: ctx.user.id, by: ctx.isGM ? 'MJ' : ctx.user.name, kind: 'buy',
          items: lines, total, status: needsApproval ? 'pending' : 'done', flags, ...(total ? { account: acc } : {}),
          ...(deals.applied.length ? { discounts: deals.applied } : {}),
        };
        useTests(shop, testIds, order.id);
        for (const d of shop.discounts) if (deals.applied.some((a) => a.id === d.id)) Object.assign(d, { status: 'used', orderId: order.id });
        if (needsApproval) {
          pushOrder(shop, order);
          shopLog(ctx, actorId as ActorId, tk('{actor} places an order: {items} — {cost} (awaiting the GM)'), { actor: actor.name, items: summary(lines), cost: nuyen(total) });
          ctx.emitTo('gm', 'sfx', { id: 'notify' });
          return { status: 'pending', orderId: order.id, total };
        }
        const notes = applyOrder(ctx, actor, order);
        pushOrder(shop, order);
        return { status: 'done', orderId: order.id, total, notes: notes.map((n) => formatSource(n.key, n.params)), notesI18n: notes };
      },
    },

    // Availability test (SR5 p. 418): { actorId, item: cart line { ref, rating?, grade?, target?, mount?, price? }, useSpec?,
    // explode? (Edge: Push the Limit), modifier?, contactId? }. Negotiation + Charisma [Social] (performRoll: gear, wounds, limit) opposed by
    // Availability dice; the test is stored in shop.availTests and unlocks the purchase of that item (see claimAvailTests).
    // contactId: one of the runner's contacts searches instead (contactStats: their own Charisma + Negotiation, Social limit + Connection).
    'shop/availTest': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, item, useSpec, explode, modifier, contactId, overpay: rawOverpay, storeId }: AvailTestPayload) {
        const actor = getActor(ctx, actorId);
        const shop = ctx.state.shop;
        const store = storeOf(ctx, storeId, actor);
        if (!ctx.isGM && store.availTest === 'off') ctx.fail('No availability tests in this shop');
        checkOpen(ctx, store);
        if (!item || typeof item !== 'object' || Array.isArray(item)) ctx.fail('Missing item');
        const [line] = resolveLines(ctx, actor, [item as CartLine], store);
        if (!availTestable({ file: line.file, special: !!line.specialId, availValue: line.availValue })) ctx.fail('{item}: no availability test needed', { item: biName(line) });
        if (!ctx.isGM) checkRules(ctx, [line], store);
        const targetId = line.target?.itemId || '';
        const tries = shop.availTests.filter((x) => x.actorId === actor.id && x.ref === line.ref && (x.targetId || '') === targetId && x.status !== 'used').length + 1;
        const opp = rollDice(line.availValue!);
        const baseHours = availBaseHours(line.unitCost);
        const testId = ctx.uid('av');
        const overpay = clampOverpay(rawOverpay);
        const avail = { testId, value: line.availValue!, legality: line.legality!, dice: opp.dice, hits: opp.hits, baseHours, tries, ...(overpay ? { overpay } : {}) };
        let r: { hits: number; glitch?: boolean; critGlitch?: boolean; logId: string };
        let contact: Contact | null | undefined = null;
        if (contactId) {
          contact = (Array.isArray(actor.contacts) ? actor.contacts : []).find((c: Contact) => c && c.id === String(contactId));
          if (!contact) return ctx.fail('Contact not found');
          r = contactRoll(ctx, actor, contact, line, avail, modifier, overpay);
        } else {
          r = performRoll(
            ctx,
            { actorId: actor.id, skillId: 'negotiation', useSpec: !!useSpec, explode: !!explode, modifier, label: `Availability — ${line.name}` },
            { bonus: overpay ? [{ label: 'overpay', value: overpay }] : [], logExtra: { labelI18n: { key: tk('Availability — {item}'), params: { item: biName(line) } }, avail } },
          );
        }
        const test: AvailTest = {
          id: testId, ts: ctx.now, actorId: actor.id, userId: ctx.user.id, ref: line.ref, ...(targetId ? { targetId } : {}), name: line.name,
          avail: line.availValue!, legality: line.legality!, availHits: opp.hits, hits: r.hits, glitch: !!r.glitch, critGlitch: !!r.critGlitch, logId: r.logId, baseHours, tries, status: 'open',
          ...(contact ? { contactId: contact.id, contactName: contact.name } : {}), ...(overpay ? { overpay } : {}),
        };
        shop.availTests.push(test);
        if (shop.availTests.length > MAX_AVAIL_TESTS) {
          // Drop the oldest used tests first, then the oldest ones.
          let excess = shop.availTests.length - MAX_AVAIL_TESTS;
          shop.availTests = shop.availTests.filter((x) => !(excess > 0 && x.status === 'used' && excess--));
          if (shop.availTests.length > MAX_AVAIL_TESTS) shop.availTests.splice(0, shop.availTests.length - MAX_AVAIL_TESTS);
        }
        const out = availOutcome(test);
        return { testId, hits: r.hits, availHits: opp.hits, ...out, baseHours, tries, overpay, logId: r.logId };
      },
    },

    // GM gift (no cost, no rules): { actorId, ref, qty?, rating?, grade?, setMatrix?, target?, mount? } or { actorId, items: [...] }
    'shop/give': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, items, storeId, ...single }: GivePayload) {
        const actor = getActor(ctx, actorId);
        const raws = Array.isArray(items) && items.length ? items : [single];
        const store = storeOf(ctx, storeId);
        const lines = resolveLines(ctx, actor, raws, store);
        checkStock(ctx, lines);
        checkEssence(ctx, actor, lines);
        const order: ShopOrder = { id: ctx.uid('ord'), ts: ctx.now, storeId: store.id, actorId: actorId as ActorId, userId: ctx.user.id, by: 'MJ', kind: 'give', items: lines, total: 0, status: 'done', flags: [] };
        const notes = applyOrder(ctx, actor, order, { free: true });
        pushOrder(ctx.state.shop, order);
        return { status: 'done', orderId: order.id, notes: notes.map((n) => formatSource(n.key, n.params)), notesI18n: notes };
      },
    },

    // Sell: { actorId, list: 'weapons'|'armor'|'augmentations'|'gear'|'vehicles', itemId, subId? (installed accessory / mod),
    //         qty?, price? (GM: total override) }
    'shop/sell': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, list, itemId, subId, qty, price, account, storeId }: SellPayload) {
        const actor = getActor(ctx, actorId);
        const acc = askedAccount(ctx, actor, account);
        const shop = ctx.state.shop;
        const store = storeOf(ctx, storeId, actor);
        checkOpen(ctx, store);
        const it = findOwned(ctx, actor, list, itemId);
        let named: Named = it;
        let value: number | null;
        let n = 1;
        if (subId) {
          const s = findSub(ctx, it, list as string, subId);
          if (s.included) ctx.fail('Built-in part of {item}: it goes with it', { item: biName(it) });
          named = s;
          value = subValue(s) || null;
        } else {
          if (list === 'weapons' && it.augId) ctx.fail('Weapon built into an implant: sell the implant itself');
          if (list === 'weapons' && it.factory) ctx.fail('Built-in part of {item}: it goes with it', { item: vehicleName(actor, it.vehicleId) });
          // Hot goods (corp-issued, serial-tagged loot) are fenced, never resold over the counter.
          if (it.loot?.hot && !ctx.isGM) ctx.fail('{item} is hot: only a fence will take it', { item: biName(it) });
          const have = list === 'gear' ? Math.max(0, int(it.qty ?? 1, 0)) : 1;
          if (have < 1) ctx.fail('No copy left to sell');
          n = list === 'gear' ? clampInt(qty ?? have, 1, have, 1) : 1;
          value = itemValue(list as string, it);
        }
        const key = String(subId || itemId);
        if (ctx.state.shop.orders.some((o) => o.status === 'pending' && o.kind === 'sell' && (o.items[0]?.subId || o.items[0]?.itemId) === key)) ctx.fail('A resale of this item is already waiting for the GM');
        if (itemBusy(shop, actor.id, key)) ctx.fail('{item} is already up for sale', { item: biName(named) });
        let total = value === null ? null : Math.round(value * n * (Number(store.sellRate) || 0) / 100);
        if (ctx.isGM && price !== undefined && price !== null && price !== '') total = Math.max(0, int(price));
        if (ctx.isGM && total === null) ctx.fail('Unknown price: enter a resale amount');
        // unitCost null = unknown value (the GM sets the price).
        const line = { list, itemId, ...namesOf(named), qty: n, rating: it.rating ?? null, unitCost: value === null ? null : Math.round(value * (Number(store.sellRate) || 0) / 100) } as OrderLine;
        if (it.loot) Object.assign(line, { lootFrom: it.loot.from, ...(it.loot.hot ? { hot: true } : {}) });
        if (subId) Object.assign(line, { subId, target: { list, itemId, ...namesOf(it) } });
        const order: ShopOrder = {
          id: ctx.uid('ord'), ts: ctx.now, storeId: store.id, actorId: actorId as ActorId, userId: ctx.user.id, by: ctx.isGM ? 'MJ' : ctx.user.name, kind: 'sell',
          items: [line], total, status: 'pending', flags: [...(total === null ? ['price'] : []), ...(it.loot ? ['loot'] : [])], account: acc,
        };
        // GM review of resales (setting « sales need GM approval »): always, or looted items only.
        const review = store.saleApproval === 'always' || (store.saleApproval === 'loot' && !!it.loot);
        if (!ctx.isGM && (store.approval === 'always' || total === null || review)) {
          pushOrder(shop, order);
          const item = lineText(line);
          if (total !== null) shopLog(ctx, actorId as ActorId, tk('{actor} offers to sell {item} — {cost} (awaiting the GM)'), { actor: actor.name, item, cost: nuyen(total) });
          else shopLog(ctx, actorId as ActorId, tk('{actor} offers to sell {item} (price to be set) (awaiting the GM)'), { actor: actor.name, item });
          ctx.emitTo('gm', 'sfx', { id: 'notify' });
          return { status: 'pending', orderId: order.id, total };
        }
        order.status = 'done';
        applySell(ctx, actor, order);
        pushOrder(shop, order);
        return { status: 'done', orderId: order.id, total };
      },
    },

    // Remove an upgrade without selling it: { actorId, list: 'weapons'|'armor'|'vehicles'|'lifestyles', itemId, subId }.
    // Players: own actor; lifestyle options that lower the rent (negative qualities) and parts delivered with an item are GM-only.
    'shop/removeUpgrade': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, list, itemId, subId }: RemoveUpgradePayload) {
        const actor = getActor(ctx, actorId);
        const sub = SUB_OF[list as string];
        if (!sub) ctx.fail('Invalid list');
        const it: Loose | undefined = (Array.isArray(actor[list as string]) ? actor[list as string] : []).find((x: Loose) => x && x.id === itemId);
        if (!it) return ctx.fail('Item not found in the inventory');
        const s: Loose | undefined = (Array.isArray(it[sub]) ? it[sub] : []).find((x: Loose) => x && x.id === subId);
        if (!s) return ctx.fail('Option not found');
        if (!ctx.isGM) {
          if (list === 'lifestyles' && (s.category === 'Negative' || Number(s.multiplier) < 0 || Number(s.cost) < 0)) ctx.fail('Only the GM can remove this option');
          if (s.included) ctx.fail('Only the GM can remove this option');
        }
        it[sub] = it[sub].filter((x: Loose) => x.id !== subId);
        if (list === 'vehicles') releaseWeapons(actor as Actor);
        if (list === 'lifestyles') settleLifestyles(actor);
        const params = { actor: actor.name, item: biName(s), target: biName(it) };
        history(actor, tk('Option removed: {item} ({target})'), params, 0);
        shopLog(ctx, actor.id, tk('{actor} removes {item} from {target}'), params);
        return { ok: true, monthlyCost: list === 'lifestyles' ? it.monthlyCost : undefined };
      },
    },

    // Switch an installed weapon accessory on / off, or move it to another free mount point (owner or GM; built-in parts
    // can be switched, never moved). { actorId, weaponId, subId, equipped?: bool, mount?: 'Top'|'Under'|'Barrel'|'Stock'|'Side' }
    'shop/setAccessory': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, weaponId, subId, equipped, mount }: SetAccessoryPayload) {
        const actor = getActor(ctx, actorId);
        const weapon: Loose | undefined = (Array.isArray(actor.weapons) ? actor.weapons : []).find((x: Loose) => x && x.id === weaponId);
        if (!weapon) return ctx.fail('Item not found in the inventory');
        const acc: Loose | undefined = (Array.isArray(weapon.accessories) ? weapon.accessories : []).find((x: Loose) => x && x.id === subId);
        if (!acc) return ctx.fail('Option not found');
        if (equipped === undefined && mount === undefined) ctx.fail('Nothing to change');
        const params = { actor: actor.name, item: { fr: acc.nameFr || acc.name, en: acc.name }, target: weapon.name };
        let moved: string | null = null;
        if (mount !== undefined) {
          const m = str(mount, 20);
          if (m !== acc.mount) {
            const cat = catalogOf(weapon)?.item || null;
            const accEntry = acc.catalogId ? INDEX.get(acc.catalogId) : BY_NAME.get(fold(acc.name || ''));
            const accCat = accEntry?.file === 'accessories' ? accEntry.item : null;
            // Same as installUpgrade: a weapon bought before weapon.mounts existed takes its catalog mounts.
            if (!Array.isArray(weapon.mounts) && Array.isArray(cat?.stats?.mounts)) weapon.mounts = [...cat.stats.mounts];
            const problem = accessoryMoveProblem(weapon, cat, acc, accCat, m);
            if (problem) failWith(ctx, problem);
            acc.mount = m;
            moved = m;
          }
        }
        let switched: boolean | null = null;
        if (equipped !== undefined && (acc.equipped !== false) !== !!equipped) {
          if (equipped) delete acc.equipped;
          else acc.equipped = false;
          switched = !!equipped;
        }
        if (moved !== null) shopLog(ctx, actor.id, tk('{actor} moves {item} to the {mount} mount of {target}'), { ...params, mount: { t: MOUNT_LABELS[moved] || moved } });
        if (switched !== null) shopLog(ctx, actor.id, switched ? tk('{actor} switches on {item} ({target})') : tk('{actor} switches off {item} ({target})'), params);
        return { mount: acc.mount, equipped: acc.equipped !== false };
      },
    },

    // GM: approve or deny a pending order. { orderId, approve: bool, note?, total? (override, e.g. negotiated price) }
    'shop/resolve': {
      role: 'gm',
      handler(ctx: ActionContext, { orderId, approve, note, total }: ResolvePayload) {
        const shop = ctx.state.shop;
        const order = shop.orders.find((o) => o.id === orderId);
        if (!order) return ctx.fail('Order not found');
        if (order.status !== 'pending') ctx.fail('This order has already been handled');
        const actor = ctx.state.actors?.[order.actorId] as ShopActor | undefined;
        if (note !== undefined) order.gmNote = str(note, 500) || undefined;
        if (!approve) {
          order.status = 'denied';
          order.resolvedTs = ctx.now;
          releaseTests(shop, order.id); // the item was found: the runner keeps the search for another try
          const deal = order.fenceId ? (shop.fences || []).find((d) => d.id === order.fenceId) : null;
          if (deal) deal.status = 'denied';
          if (actor) {
            const p = { actor: actor.name, items: summary(order.items), note: order.gmNote || '', reason: order.reason || '' };
            if (order.kind === 'expense') {
              if (order.gmNote) shopLog(ctx, actor.id, tk('Expense refused for {actor}: « {reason} » — « {note} »'), p);
              else shopLog(ctx, actor.id, tk('Expense refused for {actor}: « {reason} »'), p);
            } else if (order.kind === 'fence') {
              if (order.gmNote) shopLog(ctx, actor.id, tk('Deal refused for {actor}: {items} — « {note} »'), p);
              else shopLog(ctx, actor.id, tk('Deal refused for {actor}: {items}'), p);
            } else if (order.kind === 'sell') {
              if (order.gmNote) shopLog(ctx, actor.id, tk('Order denied for {actor}: resale of {items} — « {note} »'), p);
              else shopLog(ctx, actor.id, tk('Order denied for {actor}: resale of {items}'), p);
            } else if (order.gmNote) shopLog(ctx, actor.id, tk('Order denied for {actor}: {items} — « {note} »'), p);
            else shopLog(ctx, actor.id, tk('Order denied for {actor}: {items}'), p);
          }
          notifyOwners(ctx, order.actorId, 'shop:resolved', { orderId: order.id, status: 'denied', note: order.gmNote || '' });
          return { status: 'denied' };
        }
        if (!actor) return ctx.fail('The character of this order no longer exists');
        if (total !== undefined && total !== null && total !== '' && order.kind !== 'karma') order.total = Math.max(0, int(total));
        if (order.kind === 'sell') {
          if (order.total === null || order.total === undefined) ctx.fail('Enter the resale amount');
          applySell(ctx, actor, order);
        } else if (order.kind === 'fence') {
          if (order.total === null || order.total === undefined) ctx.fail('Enter the resale amount');
          applyFence(ctx, actor, order);
          const deal = order.fenceId ? (shop.fences || []).find((d) => d.id === order.fenceId) : null;
          if (deal) Object.assign(deal, { status: 'done', offer: order.total });
        } else if (order.kind === 'expense') {
          if (!order.total) ctx.fail('Invalid amount');
          applyExpense(ctx, actor, order);
        } else if (order.kind === 'karma') {
          const l = order.items[0];
          applyMartial(ctx, actor, martialPlan(ctx, actor, l.ref, l.techniqueIds), { free: false });
        } else {
          checkStock(ctx, order.items);
          checkEssence(ctx, actor, order.items);
          checkFunds(ctx, actor, order.total!, orderAccount(actor, order));
          applyOrder(ctx, actor, order);
        }
        order.status = 'approved';
        order.resolvedTs = ctx.now;
        notifyOwners(ctx, order.actorId, 'shop:resolved', { orderId: order.id, status: 'approved', note: order.gmNote || '' });
        return { status: 'approved' };
      },
    },

    // A runner asks the GM to take nuyen off their balance for something not sold in a shop (a bribe, a cab, a fee):
    // { actorId, amount, reason, account? }. Pending until the GM approves (shop/resolve, amount adjustable) or denies;
    // meanwhile the amount is held (checkFunds). Asked by the GM: paid at once.
    'shop/requestExpense': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, amount, reason, account }: ExpensePayload) {
        const actor = getActor(ctx, actorId);
        const total = int(amount, 0);
        if (total < 1 || total > 100_000_000) ctx.fail('Invalid amount');
        const why = str(reason, 200);
        if (!why) ctx.fail('Say what the nuyen are for');
        const acc = askedAccount(ctx, actor, account);
        checkFunds(ctx, actor, total, acc);
        const order: ShopOrder = {
          id: ctx.uid('ord'), ts: ctx.now, actorId: actor.id, userId: ctx.user.id, by: ctx.isGM ? 'MJ' : ctx.user.name, kind: 'expense',
          items: [], total, reason: why, account: acc, status: ctx.isGM ? 'done' : 'pending',
        };
        if (ctx.isGM) {
          applyExpense(ctx, actor, order);
          pushOrder(ctx.state.shop, order);
          return { status: 'done', orderId: order.id, total };
        }
        pushOrder(ctx.state.shop, order);
        shopLog(ctx, actor.id, tk('{actor} asks to spend {cost}: « {reason} » (awaiting the GM)'), { actor: actor.name, cost: nuyen(total), reason: why });
        ctx.emitTo('gm', 'sfx', { id: 'notify' });
        return { status: 'pending', orderId: order.id, total };
      },
    },

    // GM trade offer (#172): { actorId, give: cart lines, take: [{ list, itemId, qty }], nuyen (> 0 the runner pays,
    // < 0 the runner is paid), label?, note? } → { id }. The runner answers with shop/answerTrade.
    'shop/proposeTrade': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, give, take, nuyen: amount, label, note, storeId }: TradePayload) {
        const actor = getActor(ctx, actorId);
        const shop = ctx.state.shop;
        if (shop.trades.filter((d) => d.actorId === actor.id && d.status === 'offered').length >= MAX_OPEN_TRADES) ctx.fail('Too many open offers for {name}', { name: actor.name });
        if (Array.isArray(give) && give.length > 50) ctx.fail('Cart too full (50 lines max)');
        const lines = Array.isArray(give) && give.length ? resolveLines(ctx, actor, give, storeOf(ctx, storeId)) : [];
        const taken = tradeTakeLines(ctx, actor, take);
        if (!lines.length && !taken.length) ctx.fail('Add something to give or to take');
        const n = Math.round(Number(amount) || 0);
        if (!Number.isFinite(n) || Math.abs(n) > 100_000_000) ctx.fail('Invalid amount');
        const trade: ShopTrade = {
          id: ctx.uid('trd'), ts: ctx.now, actorId: actor.id, give: lines, take: taken, nuyen: n, status: 'offered',
          ...(str(label, 120) ? { label: str(label, 120) } : {}), ...(str(note, 500) ? { note: str(note, 500) } : {}),
        };
        shop.trades.push(trade);
        if (shop.trades.length > MAX_TRADES) {
          let excess = shop.trades.length - MAX_TRADES;
          shop.trades = shop.trades.filter((d) => !(excess > 0 && d.status !== 'offered' && excess--));
        }
        shopLog(ctx, actor.id, tk('The GM offers {actor} a trade: {given} for {taken} ({cost})'), {
          actor: actor.name, given: lines.length ? summary(lines) : '—', taken: taken.length ? summary(taken) : '—', cost: n > 0 ? `−${nuyen(n)}` : n < 0 ? `+${nuyen(-n)}` : nuyen(0),
        });
        notifyOwners(ctx, actor.id, 'sfx', { id: 'notify' });
        return { id: trade.id };
      },
    },

    // The runner's owner answers a trade offer: { tradeId, accept, account? }. Accepted: items and nuyen move at once.
    'shop/answerTrade': {
      role: 'any',
      handler(ctx: ActionContext, { tradeId, accept, account }: TradeAnswerPayload) {
        const trade = ctx.state.shop.trades.find((d) => d.id === tradeId);
        if (!trade) return ctx.fail('Offer not found');
        if (trade.status !== 'offered') ctx.fail('This offer is no longer open');
        const actor = getActor(ctx, trade.actorId);
        if (!accept) {
          Object.assign(trade, { status: 'declined', resolvedTs: ctx.now });
          shopLog(ctx, actor.id, tk('{actor} declines the trade'), { actor: actor.name });
          return { status: 'declined' };
        }
        const acc = askedAccount(ctx, actor, account);
        const order = applyTrade(ctx, actor, trade, acc);
        pushOrder(ctx.state.shop, order);
        Object.assign(trade, { status: 'accepted', resolvedTs: ctx.now, orderId: order.id, ...(trade.nuyen ? { account: acc } : {}) });
        return { status: 'accepted', orderId: order.id };
      },
    },

    // The GM withdraws an open trade offer: { tradeId }.
    'shop/cancelTrade': {
      role: 'gm',
      handler(ctx: ActionContext, { tradeId }: { tradeId?: string }) {
        const trade = ctx.state.shop.trades.find((d) => d.id === tradeId);
        if (!trade) return ctx.fail('Offer not found');
        if (trade.status !== 'offered') ctx.fail('This offer is no longer open');
        Object.assign(trade, { status: 'cancelled', resolvedTs: ctx.now });
        return { status: 'cancelled' };
      },
    },

    // Owner (or GM) cancels a pending order: { orderId }
    'shop/cancel': {
      role: 'any',
      handler(ctx: ActionContext, { orderId }: OrderPayload) {
        const order = ctx.state.shop.orders.find((o) => o.id === orderId);
        if (!order) return ctx.fail('Order not found');
        if (!ctx.isGM && order.userId !== ctx.user.id && !ctx.owns(order.actorId)) ctx.fail('That is not your order');
        if (order.status !== 'pending') ctx.fail('This order is no longer pending');
        order.status = 'cancelled';
        order.resolvedTs = ctx.now;
        releaseTests(ctx.state.shop, order.id);
        const deal = order.fenceId ? (ctx.state.shop.fences || []).find((d) => d.id === order.fenceId) : null;
        if (deal && deal.status === 'pending') deal.status = 'cancelled';
        return { status: 'cancelled' };
      },
    },

    // Fencing (SR5 p. 418-419): open a deal on owned items. { actorId, items: [{ list, itemId, qty? }], method, contactId? }
    // method: 'fence' (find a buyer, then haggle), 'contact' (5 % × Loyalty, no test), 'madeMan' (30 %, Run Faster p. 148),
    // 'pawn' (15 %, legal clean goods, Run Faster p. 222), 'barter' (to a contact for a service, the GM sets the value, RF p. 174).
    'shop/fence': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, items, method, contactId, storeId }: FencePayload) {
        const actor = getActor(ctx, actorId);
        const shop = ctx.state.shop;
        checkOpen(ctx, storeOf(ctx, storeId, actor));
        const m = FENCE_METHODS.includes(method as FenceMethod) ? (method as FenceMethod) : ctx.fail('Unknown fencing method');
        if (!Array.isArray(items) || !items.length) ctx.fail('Choose what to fence');
        if (items.length > 20) ctx.fail('Too many items (20 max)');
        const seen = new Set<string>();
        const lines: FenceItem[] = items.map((raw) => {
          const list = str(raw?.list, 20) as FenceItem['list'];
          const itemId = str(raw?.itemId, 80);
          if (!FENCE_LISTS.includes(list)) ctx.fail('Invalid list');
          if (seen.has(itemId)) ctx.fail('This item is listed twice');
          seen.add(itemId);
          const it = findOwned(ctx, actor, list, itemId);
          if (list === 'weapons' && it.augId) ctx.fail('Weapon built into an implant: sell the implant itself');
          if (list === 'weapons' && it.natural) ctx.fail('{item} cannot be sold', { item: biName(it) });
          if (itemBusy(shop, actor.id, it.id)) ctx.fail('{item} is already up for sale', { item: biName(it) });
          const have = list === 'gear' ? Math.max(0, int(it.qty ?? 1, 0)) : 1;
          if (have < 1) ctx.fail('No copy of {item} left to sell', { item: biName(it) });
          const av = ownedAvail(it);
          const value = itemValue(list, it);
          return {
            list, itemId: it.id, name: it.name, qty: list === 'gear' ? clampInt(raw?.qty ?? have, 1, have, 1) : 1, value: value === null ? null : Math.round(value * 100) / 100,
            avail: av.value, legality: av.legality, ...(it.loot?.hot ? { hot: true } : {}), ...(av.known && av.value <= 0 && !av.legality ? { standard: true } : {}),
            ...(it.loot?.from ? { lootFrom: String(it.loot.from) } : {}),
          };
        });
        if (m !== 'barter') {
          const unknown = lines.find((l) => l.value === null);
          if (unknown) ctx.fail('{item}: unknown value — barter it with a contact (the GM sets the value)', { item: unknown.name });
        }
        if (m === 'pawn') {
          const bad = lines.find((l) => l.hot || l.legality);
          if (bad) ctx.fail('{item}: a pawn shop only buys legal, clean goods', { item: bad.name });
        } else if (m !== 'barter') {
          const bad = lines.find((l) => l.standard && !l.hot);
          if (bad) ctx.fail('{item} is standard goods: a fence pays a couple of nuyen at most — resell it to the shop instead', { item: bad.name });
        }
        if (m === 'madeMan' && !ctx.isGM && !hasMadeMan(actor)) ctx.fail('{name} is not a Made Man (Run Faster p. 148)', { name: actor.name });
        let contact: Contact | undefined;
        if (m === 'contact' || m === 'barter') {
          contact = (Array.isArray(actor.contacts) ? actor.contacts : []).find((c: Contact) => c && c.id === String(contactId ?? ''));
          if (!contact) ctx.fail('Choose a contact');
        }
        const value = lines.reduce((n, l) => n + (Number(l.value) || 0) * l.qty, 0);
        const deal: FenceDeal = { id: ctx.uid('fen'), ts: ctx.now, actorId: actor.id, userId: ctx.user.id, method: m, items: lines, value: Math.round(value), status: 'offer', buyers: 1 };
        if (lines.some((l) => l.hot)) addFlag(deal, 'hot');
        if (lines.some((l) => l.standard) && m !== 'pawn') addFlag(deal, 'standard');
        if (contact) Object.assign(deal, { contactId: contact.id, contactName: contact.name, loyalty: clampInt(contact.loyalty, 0, 6, 0) });
        if (m === 'fence') {
          deal.status = 'searching';
          // Interval = Delivery Times table by value; the highest Availability of the bundle helps as a Teamwork Test.
          deal.search = { threshold: FENCE_THRESHOLD, intervalHours: availBaseHours(value), avail: Math.max(0, ...lines.map((l) => l.avail)), rolls: [] };
        } else {
          const pct = m === 'contact' ? FENCE_RATES.contact * (deal.loyalty || 0) : m === 'madeMan' ? FENCE_RATES.madeMan : m === 'pawn' ? FENCE_RATES.pawn : null;
          deal.pct = pct;
          deal.offer = pct === null ? null : fenceOffer(deal, pct);
        }
        pushFence(shop, deal);
        return { dealId: deal.id, status: deal.status, pct: deal.pct ?? null, offer: deal.offer ?? null };
      },
    },

    // Step 1, one interval of the Extended Etiquette + Charisma [Social] Test (threshold 10): { dealId, useSpec?, explode?, modifier? }.
    // The bundle's Availability rolls as a Teamwork Test (its hits add dice, +1 limit); each further interval −1 die (SR5 p. 48).
    'shop/fenceSearch': {
      role: 'any',
      handler(ctx: ActionContext, { dealId, useSpec, explode, modifier }: FenceRollPayload) {
        const deal = ownDeal(ctx, dealId);
        if (deal.method !== 'fence' || deal.status !== 'searching' || !deal.search) return ctx.fail('No buyer to look for on this deal');
        const actor = getActor(ctx, deal.actorId);
        const n = deal.search.rolls.length;
        const help = deal.search.avail > 0 ? rollDice(Math.min(40, deal.search.avail)) : null;
        const helpHits = help?.hits || 0;
        const bonus = [...(helpHits ? [{ label: 'Availability teamwork', value: helpHits }] : []), ...(n ? [{ label: 'extended test', value: -n }] : [])];
        const label = `Fencing — find a buyer (${n + 1})`;
        const r = performRoll(
          ctx,
          { actorId: actor.id, skillId: 'etiquette', useSpec: !!useSpec, explode: !!explode, modifier, label },
          {
            bonus, limitBonus: helpHits ? [{ label: 'teamwork', value: 1 }] : [],
            logExtra: { labelI18n: { key: tk('Fencing — find a buyer ({n})'), params: { n: n + 1 } }, fence: { dealId: deal.id, step: 'search', interval: n + 1, helpDice: help?.dice || [], helpHits } },
          },
        );
        deal.search.rolls.push({ logId: r.logId, hits: r.hits, ...(r.glitch ? { glitch: true } : {}), ...(r.critGlitch ? { critGlitch: true } : {}), ...(helpHits ? { helpHits } : {}) });
        settleSearch(deal);
        if (r.glitch) ctx.emitTo('gm', 'sfx', { id: 'notify' });
        return { status: deal.status, total: searchTotal(deal), threshold: deal.search.threshold, hours: deal.search.rolls.length * deal.search.intervalHours, logId: r.logId };
      },
    },

    // Step 2, haggle once a buyer is found: Opposed Negotiation + Charisma [Social], runner vs buyer. Offer = 25 % of the listed
    // value + 5 % per net hit of the runner, − 5 % per net hit of the buyer (SR5 p. 419). { dealId, useSpec?, explode?, modifier? }
    'shop/fenceHaggle': {
      role: 'any',
      handler(ctx: ActionContext, { dealId, useSpec, explode, modifier }: FenceRollPayload) {
        const deal = ownDeal(ctx, dealId);
        if (deal.method !== 'fence' || deal.status !== 'found') return ctx.fail('Find a buyer first');
        const actor = getActor(ctx, deal.actorId);
        const buyer = fenceBuyer(ctx.state, deal);
        const b = rollDice(Math.max(0, buyer.pool), { limit: buyer.limit });
        const label = 'Fencing — haggle';
        const r = performRoll(
          ctx,
          { actorId: actor.id, skillId: 'negotiation', useSpec: !!useSpec, explode: !!explode, modifier, label },
          { logExtra: { labelI18n: { key: tk('Fencing — haggle') }, fence: { dealId: deal.id, step: 'haggle', buyerDice: b.dice, buyerHits: b.hits, buyer: buyer.name, ...(buyer.rating !== undefined ? { buyerRating: buyer.rating } : {}) } } },
        );
        const net = r.hits - b.hits;
        deal.haggle = {
          logId: r.logId, hits: r.hits, buyer: buyer.name, ...(buyer.rating !== undefined ? { buyerRating: buyer.rating } : {}), buyerPool: buyer.pool, buyerLimit: buyer.limit,
          buyerHits: b.hits, net, ...(r.glitch ? { glitch: true } : {}), ...(r.critGlitch ? { critGlitch: true } : {}),
        };
        // A glitch insults the buyer: the deal may be off « or worse » — the GM decides at the review.
        if (r.glitch) addFlag(deal, 'insult');
        if (r.critGlitch) addFlag(deal, 'critGlitch');
        deal.pct = haggledPct(net);
        deal.offer = fenceOffer(deal, deal.pct);
        deal.status = 'offer';
        return { status: deal.status, net, pct: deal.pct, offer: deal.offer, buyerHits: b.hits, logId: r.logId };
      },
    },

    // Walk away from an offer: back to step 1 with another buyer. { dealId }
    'shop/fenceWalk': {
      role: 'any',
      handler(ctx: ActionContext, { dealId }: FenceRollPayload) {
        const deal = ownDeal(ctx, dealId);
        if (deal.method !== 'fence' || deal.status !== 'offer' || !deal.search) return ctx.fail('No offer to turn down');
        deal.search.rolls = [];
        delete deal.search.foundHours;
        delete deal.haggle;
        delete deal.pct;
        delete deal.offer;
        deal.flags = (deal.flags || []).filter((f) => f === 'hot' || f === 'standard');
        deal.buyers = (deal.buyers || 1) + 1;
        deal.status = 'searching';
        return { status: deal.status, buyers: deal.buyers };
      },
    },

    // Accept the offer: a pending order for the GM's final review (items, origin, rolls, price). { dealId, account?, barter? }
    'shop/fenceAccept': {
      role: 'any',
      handler(ctx: ActionContext, { dealId, account, barter }: FenceAcceptPayload) {
        const deal = ownDeal(ctx, dealId);
        if (deal.status !== 'offer') return ctx.fail('No offer to accept');
        const actor = getActor(ctx, deal.actorId);
        const acc = askedAccount(ctx, actor, account);
        const service = str(barter, 300);
        if (deal.method === 'barter' && !service) ctx.fail('Say what you want from {contact} in exchange', { contact: deal.contactName || '?' });
        const pct = deal.pct ?? null;
        const lines: OrderLine[] = deal.items.map((l) => {
          const it = findOwned(ctx, actor, l.list, l.itemId);
          if (l.list === 'gear' && Math.max(0, int(it.qty ?? 1, 0)) < l.qty) ctx.fail('Only {n} {item} left', { n: int(it.qty ?? 1, 0), item: biName(it) });
          const total = pct === null ? null : lineOffer(l, pct, deal.method);
          return {
            list: l.list, itemId: l.itemId, name: l.name, qty: l.qty, rating: it.rating ?? null, unitCost: total === null ? null : Math.round((total / l.qty) * 100) / 100,
            ...(l.hot ? { hot: true } : {}), ...(l.lootFrom ? { lootFrom: l.lootFrom } : {}),
          } as OrderLine;
        });
        const total = pct === null ? null : fenceOffer(deal, pct);
        const hot = deal.items.some((l) => l.hot);
        const flags = [...new Set([...(deal.flags || []).filter((f) => f !== 'hot'), ...(hot ? ['hot'] : []), ...(hot && acc !== 'cash' ? ['hotSin'] : []), ...(total === null ? ['price'] : [])])];
        const order: ShopOrder = {
          id: ctx.uid('ord'), ts: ctx.now, actorId: actor.id, userId: ctx.user.id, by: ctx.isGM ? 'MJ' : ctx.user.name, kind: 'fence',
          items: lines, total, status: 'pending', flags, account: acc, fenceId: deal.id, ...(service && deal.method === 'barter' ? { barter: service } : {}),
        };
        pushOrder(ctx.state.shop, order);
        deal.status = 'pending';
        deal.orderId = order.id;
        const items = fenceItemsParam(deal);
        if (total === null) shopLog(ctx, actor.id, tk('{actor} offers {items} in barter (awaiting the GM)'), { actor: actor.name, items });
        else shopLog(ctx, actor.id, tk('{actor} fences {items} — {cost} (awaiting the GM)'), { actor: actor.name, items, cost: nuyen(total) });
        ctx.emitTo('gm', 'sfx', { id: 'notify' });
        return { status: 'pending', orderId: order.id, total };
      },
    },

    // Drop a deal (owner or GM); a deal waiting for the GM cancels its order. { dealId }
    'shop/fenceCancel': {
      role: 'any',
      handler(ctx: ActionContext, { dealId }: FenceRollPayload) {
        const deal = ownDeal(ctx, dealId);
        if (!ACTIVE_FENCE.includes(deal.status) && deal.status !== 'failed') return ctx.fail('This deal is closed');
        if (deal.orderId) {
          const order = ctx.state.shop.orders.find((o) => o.id === deal.orderId);
          if (order && order.status === 'pending') Object.assign(order, { status: 'cancelled', resolvedTs: ctx.now });
        }
        deal.status = 'cancelled';
        return { status: deal.status };
      },
    },

    // GM: who buys (before the haggle): { dealId, name? (NPC actor / bestiary template), rating? (default buyer's Professional Rating) }
    'shop/fenceBuyer': {
      role: 'gm',
      handler(ctx: ActionContext, { dealId, name, rating }: FenceBuyerPayload) {
        const deal = ownDeal(ctx, dealId);
        if (!['searching', 'found'].includes(deal.status)) ctx.fail('The buyer is already set for this deal');
        const nm = str(name, 120);
        if (nm) deal.buyerName = nm;
        else delete deal.buyerName;
        if (rating === null || rating === undefined) delete deal.buyerRating;
        else deal.buyerRating = clampInt(rating, 0, 12, 3);
        const b = fenceBuyer(ctx.state, deal);
        if (nm && !b.name) ctx.fail('No NPC or bestiary template named « {name} »', { name: nm });
        return { buyer: b };
      },
    },

    // Martial arts, GM only: { actorId, styleId, techniqueIds: [], free? (no karma) } → granted at once, no training time.
    // Learning one with training time (RG p.128) is a 'martialArt' training request (training/request, 50-training.ts):
    // the storefront sends players there. Pending 'karma' orders of older saves are still approved by shop/resolve.
    'shop/martialArt': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, styleId, techniqueIds, free }: MartialArtPayload) {
        const actor = getActor(ctx, actorId);
        const plan = martialPlan(ctx, actor, styleId, techniqueIds);
        const m = applyMartial(ctx, actor, plan, { free: !!free });
        return { status: 'done', martialArtId: m.id, karma: free ? 0 : plan.karma };
      },
    },

    // GM: { storeId? (default: the first shop), name?, tagline?, forActorIds?, open?, markup?, sellRate?, maxAvail?,
    // allowRestricted?, allowForbidden?, approval?, availTest?, availFree?, saleApproval?, categories?: { file: bool } } —
    // fenceRating? is table-wide (the fence is not a shop).
    'shop/updateSettings': {
      role: 'gm',
      handler(ctx: ActionContext, p: SettingsPayload) {
        const shop = ctx.state.shop;
        const st = storeOf(ctx, p.storeId);
        if (p.approval !== undefined && !APPROVAL_MODES.includes(p.approval)) ctx.fail('Unknown approval mode');
        if (p.availTest !== undefined && !AVAIL_TEST_MODES.includes(p.availTest)) ctx.fail('Unknown availability test mode');
        if (p.saleApproval !== undefined && !SALE_APPROVALS.includes(p.saleApproval as SaleApproval)) ctx.fail('Unknown approval mode');
        // The street has no name, tagline or visibility of its own.
        if (p.name !== undefined && !isStreet(st)) st.name = str(p.name, 80) || st.name;
        if (p.tagline !== undefined && !isStreet(st)) {
          const tl = str(p.tagline, 300);
          if (tl) st.tagline = tl;
          else delete st.tagline;
        }
        if (p.forActorIds !== undefined && !isStreet(st)) {
          const ids = Array.isArray(p.forActorIds) ? [...new Set(p.forActorIds.map((id) => str(id, 80) as ActorId).filter((id) => ctx.state.actors?.[id]))] : [];
          if (ids.length) st.forActorIds = ids;
          else delete st.forActorIds;
        }
        if (p.open !== undefined) st.open = !!p.open;
        if (p.markup !== undefined) st.markup = clampInt(p.markup, -90, 500, 0);
        if (p.sellRate !== undefined) st.sellRate = clampInt(p.sellRate, 0, 100, 50);
        if (p.maxAvail !== undefined) st.maxAvail = clampInt(p.maxAvail, 0, 40, 12);
        if (p.allowRestricted !== undefined) st.allowRestricted = !!p.allowRestricted;
        if (p.allowForbidden !== undefined) st.allowForbidden = !!p.allowForbidden;
        if (p.approval !== undefined) st.approval = p.approval as ShopSettings['approval'];
        if (p.availTest !== undefined) st.availTest = p.availTest as ShopSettings['availTest'];
        if (p.availFree !== undefined) st.availFree = clampInt(p.availFree, 0, 40, 0);
        if (p.saleApproval !== undefined) st.saleApproval = p.saleApproval as SaleApproval;
        if (p.fenceRating !== undefined) shop.fenceRating = clampInt(p.fenceRating, 0, 12, 3);
        if (p.categories && typeof p.categories === 'object') {
          for (const [k, v] of Object.entries(p.categories)) if (SHOP_FILES.includes(k as CatalogFile)) st.categories[k as CatalogFile] = !!v;
        }
        return { ok: true };
      },
    },

    // GM: { book: 'R5' | 'RG' | 'SS', on: bool | null } — a book the garage uses; null: as the table's rulebook library.
    'shop/setBook': {
      role: 'gm',
      handler(ctx: ActionContext, { book, on }: { book?: unknown; on?: unknown }) {
        const code = VEHICLE_BOOKS.find((b) => b === book);
        if (!code) return ctx.fail('Unknown book');
        if (on !== null && typeof on !== 'boolean') return ctx.fail('Invalid change');
        const shop = ctx.state.shop;
        const was = vehicleBooks(shop, ctx.table).includes(code);
        const books = { ...shop.books };
        if (on === null) delete books[code];
        else books[code] = on;
        if (Object.keys(books).length) shop.books = books;
        else delete shop.books;
        const now = vehicleBooks(shop, ctx.table).includes(code);
        if (now !== was) ctx.log({ kind: 'system', userId: ctx.user.id, author: 'MJ', i18n: { key: now ? tk('Garage: {book} is now used at this table') : tk('Garage: {book} is no longer used at this table'), params: { book: BOOK_NAMES[code] } } });
        return { book: code, on: now };
      },
    },

    // GM: a new shop { name } → { id }. It starts with its deals page only (every section off) and no availability test
    // (it has the stock); the GM opens the sections it sells.
    'shop/createStore': {
      role: 'gm',
      handler(ctx: ActionContext, { name }: { name?: string }) {
        const shop = ctx.state.shop;
        if (shop.stores.length >= MAX_STORES) ctx.fail('Too many shops ({n} max)', { n: MAX_STORES });
        const nm = str(name, 80);
        if (!nm) ctx.fail('Give the shop a name');
        const st: ShopStore = { ...storeDefaults(), categories: Object.fromEntries(SHOP_FILES.map((f) => [f, false])), availTest: 'off', id: ctx.uid('store'), name: nm };
        normalizeStore(st);
        shop.stores.push(st);
        return { id: st.id };
      },
    },

    // GM: { storeId } removes a shop and its deals (the street stays). Pending orders keep their storeId (the GM still
    // resolves them).
    'shop/removeStore': {
      role: 'gm',
      handler(ctx: ActionContext, { storeId }: { storeId?: string }) {
        const shop = ctx.state.shop;
        const st = storeOf(ctx, storeId);
        if (isStreet(st)) ctx.fail('The street cannot be removed');
        const deals = new Set(st.specials.map((sp) => `special:${sp.id}`));
        shop.discounts = shop.discounts.filter((d) => !(d.status === 'open' && d.ref && deals.has(d.ref)));
        shop.stores = shop.stores.filter((x) => x.id !== st.id);
        return { ok: true };
      },
    },

    // GM: { special: {...fields} } or { fromRef: catalogId, rating?, grade?, cost?, stock?, notes? }. Returns { id }.
    'shop/addSpecial': {
      role: 'gm',
      handler(ctx: ActionContext, { special, fromRef, storeId, ...rest }: AddSpecialPayload) {
        const store = storeId ? storeOf(ctx, storeId) : ctx.state.shop.stores[0];
        if (!store || isStreet(store)) return ctx.fail('Deals belong to a shop: create or pick one');
        let src: Loose = special && typeof special === 'object' ? { ...special } : {};
        if (fromRef) {
          const entry = INDEX.get(fromRef);
          if (!entry) return ctx.fail('Item not in the catalog');
          if (isUpgradeFile(entry.file) || entry.file === 'lifestyles') ctx.fail('This item cannot become a deal');
          const q = quote(entry.item, { rating: rest.rating, grade: rest.grade });
          src = {
            name: itemName(entry.item) + (q.rating ? ` (rtg ${q.rating})` : ''),
            category: entry.item.category,
            file: entry.file,
            cost: q.unitCost,
            originalCost: q.unitCost,
            avail: q.avail,
            stock: 1,
            notes: '',
            rating: q.rating,
            grade: q.grade || undefined,
            essence: q.essence,
            catalogRef: entry.item.id,
            ...rest,
            ...src,
          };
          delete src.fromRef;
        }
        if (!src.name) src.name = ctx.t(tk('New deal')); // stored in the table language
        const sp = sanitizeSpecial(ctx, src, { id: ctx.uid('spc') });
        store.specials.push(sp);
        return { id: sp.id };
      },
    },

    // Bundles (#174), one shop's each (never the street). GM: { storeId? (new bundle; default the first shop), bundle: { id?, name, notes?,
    // items: [{ ref, qty, rating?, grade? }], price: { kind, value }, stock, hidden?, forActorIds? } } creates (no id) or
    // replaces one (in its shop) → { id }.
    'shop/saveBundle': {
      role: 'gm',
      handler(ctx: ActionContext, { bundle, storeId }: BundlePayload) {
        const b = bundle && typeof bundle === 'object' ? bundle : {};
        const found = b.id ? findBundle(ctx.state.shop, b.id) : null;
        if (b.id && !found) return ctx.fail('Bundle not found');
        const shop = found ? found.store : storeId ? storeOf(ctx, storeId) : ctx.state.shop.stores[0];
        if (!shop || isStreet(shop)) return ctx.fail('Bundles belong to a shop: create or pick one');
        const old = found?.b || null;
        const raw = Array.isArray(b.items) ? b.items : [];
        if (raw.length < 2) ctx.fail('A bundle needs at least two items');
        if (raw.length > 30) ctx.fail('Too many items (30 max)');
        const items: ShopBundleItem[] = raw.map((x) => {
          const ref = str(x?.ref, 120);
          const special = ref.startsWith('special:') ? shop.specials.find((s) => `special:${s.id}` === ref) : null;
          const entry = special ? null : INDEX.get(ref);
          if (!special && !entry) ctx.fail('Item not in the catalog');
          if (entry && (isUpgradeFile(entry.file) || entry.file === 'lifestyles')) ctx.fail('{item} cannot go in a bundle', { item: biName(entry.item) });
          const it: ShopBundleItem = { ref, qty: clampInt(x?.qty, 1, 999, 1), name: str(x?.name, 120) || (special ? special.name : itemName(entry!.item)) };
          if (x?.rating !== undefined && x.rating !== null) it.rating = clampInt(x.rating, 1, 1000, 1);
          if (x?.grade) it.grade = str(x.grade, 20) as ShopBundleItem['grade'];
          return it;
        });
        const kind = b.price?.kind === 'percent' ? 'percent' : 'fixed';
        const value = kind === 'percent' ? clampInt(b.price?.value, 1, 99, 10) : clampInt(b.price?.value, 0, 100_000_000, 0);
        const stock = b.stock === null || b.stock === undefined || (b.stock as unknown) === '' ? null : clampInt(b.stock, 0, 9999, 1);
        const actors = ctx.state.actors || {};
        const next: ShopBundle = {
          id: old?.id || ctx.uid('bnd'), name: str(b.name, 120) || ctx.t(tk('Bundle')), items, price: { kind, value }, stock,
          ...(str(b.notes, 1000) ? { notes: str(b.notes, 1000) } : {}),
          ...(b.hidden ? { hidden: true } : {}),
          ...(Array.isArray(b.forActorIds) && b.forActorIds.length ? { forActorIds: b.forActorIds.map((id) => str(id, 80) as ActorId).filter((id) => actors[id]) } : {}),
        };
        if (old) shop.bundles[shop.bundles.indexOf(old)] = next;
        else shop.bundles.push(next);
        return { id: next.id };
      },
    },

    // GM: { id }
    'shop/removeBundle': {
      role: 'gm',
      handler(ctx: ActionContext, { id }: { id?: string }) {
        const found = findBundle(ctx.state.shop, id);
        if (!found) return ctx.fail('Bundle not found');
        found.store.bundles = found.store.bundles.filter((b) => b.id !== id);
        return { ok: true };
      },
    },

    // Buy a bundle at once: { actorId, bundleId, account? } → { status, orderId, total }. No availability test; GM approval as for a cart.
    'shop/buyBundle': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, bundleId, account }: BuyBundlePayload) {
        const actor = getActor(ctx, actorId);
        const found = findBundle(ctx.state.shop, bundleId);
        if (!found) return ctx.fail('Bundle not found');
        const { b, store: shop } = found;
        storeOf(ctx, shop.id, actor); // a shop meant for this runner
        checkOpen(ctx, shop);
        if (!ctx.isGM && (b.hidden || (b.forActorIds?.length && !b.forActorIds.includes(actor.id)))) return ctx.fail('Bundle not found');
        if (b.stock !== null && b.stock < 1) ctx.fail('{item} is sold out', { item: b.name });
        const acc = askedAccount(ctx, actor, account);
        const lines = resolveLines(ctx, actor, b.items.map(({ name, ...x }) => x as CartLine), shop);
        checkStock(ctx, lines);
        checkEssence(ctx, actor, lines);
        const sum = lines.reduce((s, l) => s + (l.unitCost ?? 0) * l.qty, 0);
        const total = bundlePrice(b, sum);
        // Each line's recorded price (resale value) takes its share of the bundle price.
        const ratio = sum > 0 ? total / sum : 0;
        for (const l of lines) if (l.unitCost !== null && l.unitCost !== undefined) l.unitCost = Math.round(l.unitCost * ratio * 100) / 100;
        checkFunds(ctx, actor, total, acc);
        // GM approval as for a cart (shop.approval); no availability test: the GM chose what goes in the bundle.
        const needsApproval = !ctx.isGM && (shop.approval === 'always' || (shop.approval === 'restricted' && lines.some((l) => !l.specialId && (l.legality || l.variablePrice))));
        const flags = [...new Set(lines.flatMap((l) => lineFlags(shop, l)))];
        const order: ShopOrder = {
          id: ctx.uid('ord'), ts: ctx.now, storeId: shop.id, actorId: actor.id, userId: ctx.user.id, by: ctx.isGM ? 'MJ' : ctx.user.name, kind: 'buy',
          items: lines, total, status: needsApproval ? 'pending' : 'done', flags, bundle: b.name, bundleId: b.id, ...(total ? { account: acc } : {}),
        };
        if (b.stock !== null) b.stock = Math.max(0, b.stock - 1); // a pending order holds it (given back if denied / cancelled)
        pushOrder(ctx.state.shop, order);
        if (needsApproval) {
          shopLog(ctx, actor.id, tk('{actor} places an order: {items} — {cost} (awaiting the GM)'), { actor: actor.name, items: summary(lines), cost: nuyen(total) });
          ctx.emitTo('gm', 'sfx', { id: 'notify' });
          return { status: 'pending', orderId: order.id, total };
        }
        const notes = applyOrder(ctx, actor, order);
        return { status: 'done', orderId: order.id, total, notesI18n: notes };
      },
    },

    // GM: { id, patch: {...fields} }
    'shop/updateSpecial': {
      role: 'gm',
      handler(ctx: ActionContext, { id, patch }: UpdateSpecialPayload) {
        const found = findSpecial(ctx.state.shop, id);
        if (!found) return ctx.fail('Deal not found');
        const i = found.store.specials.indexOf(found.sp);
        found.store.specials[i] = sanitizeSpecial(ctx, patch || {}, found.sp);
        return { ok: true };
      },
    },

    // GM: { id }
    'shop/removeSpecial': {
      role: 'gm',
      handler(ctx: ActionContext, { id }: IdPayload) {
        const found = findSpecial(ctx.state.shop, id);
        if (!found) return ctx.fail('Deal not found');
        const st = found.store;
        st.specials = st.specials.filter((s) => s.id !== id);
        if (!st.removedSeedIds!.includes(id as string)) st.removedSeedIds!.push(id as string);
        return { ok: true };
      },
    },

    // Pay rent in advance: { actorId, lifestyleId? (default: primary), months } — uses the lifestyle's monthly cost (upgrades included).
    'shop/payLifestyle': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, lifestyleId, months, account }: PayLifestylePayload) {
        const actor = getActor(ctx, actorId);
        const acc = askedAccount(ctx, actor, account);
        if (Array.isArray(actor.lifestyles)) settleLifestyles(actor);
        let lf: Loose | null | undefined;
        if (lifestyleId) {
          lf = (actor.lifestyles || []).find((l: Loose) => l.id === lifestyleId);
          if (!lf) return ctx.fail('Lifestyle not found');
        } else lf = primaryLifestyle(actor);
        if (!lf || !(Number(lf.monthlyCost) > 0)) return ctx.fail('No lifestyle set for this character');
        const m = int(months, 1);
        if (m < 1 || m > 24) ctx.fail('Invalid number of months (1 to 24)');
        const total = Math.round(Number(lf.monthlyCost) * m);
        checkFunds(ctx, actor, total, acc);
        actor.nuyen = (Number(actor.nuyen) || 0) - total;
        settleCash(actor, -total, acc, ctx.uid);
        lf.monthsPaid = (Number(lf.monthsPaid) || 0) + m;
        history(actor, tk('Rent: {name} — {n} month(s)'), { name: lf.name, n: m }, -total, 0, acc);
        shopLog(ctx, actorId as ActorId, tk('{actor} pays {n} month(s) of lifestyle ({name}) — {cost}'), { actor: actor.name, n: m, name: lf.name, cost: nuyen(total) });
        notifyOwners(ctx, actorId as ActorId, 'sfx', { id: 'cash' });
        return { monthsPaid: lf.monthsPaid, total, lifestyleId: lf.id };
      },
    },

    // Home of a lifestyle (shared/home.js): the first pick is free; another layout on the same level is a move,
    // paid one month of the level's rent by the player (house rule — the GM moves runners for free).
    // { actorId, lifestyleId, layout?, x?, y? } — see moveHome().
    'shop/move': {
      role: 'any',
      handler: (ctx: ActionContext, payload: MovePayload) => moveHome(ctx, payload),
    },
    // Level-1 name (flat only), kept for older clients.
    // Owner or GM: (re)build the home's table map — after the lifestyle's add-ons changed, or if the GM deleted it.
    'shop/homeMap': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, lifestyleId }: MovePayload) {
        const actor = getActor(ctx, actorId);
        const lf = (actor.lifestyles || []).find((l: Loose) => l.id === lifestyleId) as Lifestyle | undefined;
        if (!lf) return ctx.fail('Lifestyle not found');
        if (!homeLayout(lf)) return ctx.fail('Choose a home first');
        const map = rebuildHomeMap(ctx.state, actor as Actor, lf);
        return { mapId: map?.id ?? null };
      },
    },
    'shop/chooseHome': {
      role: 'any',
      handler: (ctx: ActionContext, { actorId, lifestyleId, layout }: MovePayload) => moveHome(ctx, { actorId, lifestyleId, layout: typeof layout === 'string' && layout ? layout : '?' }),
    },

    // GM: remove resolved orders from the history (pending ones are kept).
    // GM deal on a runner's cart: { actorId, scope: 'cart'|'item', ref? (item: catalog id or 'special:<id>'), kind:
    // 'percent'|'amount', value (1-100 % or nuyen), label? }. Used by the next purchase it applies to → { id }.
    'shop/addDiscount': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, scope, ref, kind, value, label }: AddDiscountPayload) {
        const actor = getActor(ctx, actorId);
        const shop = ctx.state.shop;
        if (!DISCOUNT_SCOPES.includes(scope as ShopDiscount['scope'])) ctx.fail('Invalid deal');
        if (!DISCOUNT_KINDS.includes(kind as ShopDiscount['kind'])) ctx.fail('Invalid deal');
        const n = int(value, 0);
        if (kind === 'percent' && (n < 1 || n > 100)) ctx.fail('A deal is between 1 and 100 %');
        if (kind === 'amount' && (n < 1 || n > 100000000)) ctx.fail('Invalid deal amount');
        if (shop.discounts.filter((d) => d.actorId === actor.id && d.status === 'open').length >= MAX_OPEN_DISCOUNTS) ctx.fail('Too many deals for this runner');
        const d: ShopDiscount = {
          id: ctx.uid('disc'), ts: ctx.now, actorId: actor.id, scope: scope as ShopDiscount['scope'], kind: kind as ShopDiscount['kind'], value: n, status: 'open',
        };
        if (d.scope === 'item') {
          const r = str(ref, 120);
          const sp = r.startsWith('special:') ? findSpecial(shop, r.slice(8))?.sp : null;
          const cat = r.startsWith('special:') ? null : INDEX.get(r);
          if (!sp && !cat) return ctx.fail('Item not in the catalog');
          d.ref = r;
          d.itemName = sp ? sp.name : itemName(cat!.item);
        }
        const lb = str(label, 80);
        if (lb) d.label = lb;
        shop.discounts.push(d);
        if (shop.discounts.length > MAX_DISCOUNTS) {
          let excess = shop.discounts.length - MAX_DISCOUNTS;
          shop.discounts = shop.discounts.filter((x) => !(excess > 0 && x.status === 'used' && excess--));
        }
        notifyOwners(ctx, actor.id, 'sfx', { id: 'notify' });
        return { id: d.id };
      },
    },

    // GM withdraws a deal: { id }. A deal held by a pending order cannot be withdrawn (deny the order instead).
    'shop/removeDiscount': {
      role: 'gm',
      handler(ctx: ActionContext, { id }: IdPayload) {
        const shop = ctx.state.shop;
        const d = shop.discounts.find((x) => x.id === id);
        if (!d) return ctx.fail('Deal not found');
        if (d.status === 'used' && shop.orders.some((o) => o.id === d.orderId && o.status === 'pending')) ctx.fail('This deal is held by a pending order');
        shop.discounts = shop.discounts.filter((x) => x.id !== d.id);
        return { ok: true };
      },
    },

    'shop/clearOrders': {
      role: 'gm',
      handler(ctx: ActionContext) {
        ctx.state.shop.orders = ctx.state.shop.orders.filter((o) => o.status === 'pending');
        return { ok: true };
      },
    },
  },

  filter(view, user, fullState) {
    view.homeMaps = homeMapsFor(fullState, user.characterIds || []);
    if (!view.shop) return;
    const mine = new Set(user.characterIds || []);
    view.shop.orders = (view.shop.orders || []).filter((o) => o.userId === user.id || mine.has(o.actorId));
    view.shop.availTests = (view.shop.availTests || []).filter((x) => mine.has(x.actorId));
    view.shop.fences = (view.shop.fences || []).filter((d) => mine.has(d.actorId));
    view.shop.discounts = (view.shop.discounts || []).filter((d) => mine.has(d.actorId));
    view.shop.trades = (view.shop.trades || []).filter((d) => mine.has(d.actorId));
    // Who can search for each of the player's runners (bestiary / NPC stats are not in a player's view).
    view.shop.contactSearch = {};
    for (const id of mine) {
      const a = fullState.actors?.[id];
      if (a) view.shop.contactSearch[id] = (Array.isArray(a.contacts) ? a.contacts : []).filter((c) => c?.id && c.name).map((c) => contactInfo(fullState, c));
    }
    const forMe = (ids?: ActorId[]) => !ids?.length || ids.some((id) => mine.has(id));
    if (view.shop.street) {
      const { removedSeedIds, ...street } = view.shop.street;
      view.shop.street = street as ShopStore;
    }
    view.shop.stores = (view.shop.stores || [])
      .filter((st) => forMe(st.forActorIds))
      .map(({ removedSeedIds, forActorIds, ...st }) => ({
        ...st,
        specials: (st.specials || []).filter((sp) => !sp.hidden && forMe(sp.forActorIds)).map(({ gmNotes, ...sp }) => sp),
        bundles: (st.bundles || []).filter((b) => !b.hidden && forMe(b.forActorIds)),
      }));
    delete view.shop.restored;
    view.shop.booksOn = vehicleBooks(fullState.shop, view.config.table);
  },
  gmFilter(view, _user, fullState) {
    if (view.shop) view.shop.booksOn = vehicleBooks(fullState.shop, view.config.table);
  },
};

export default mod;
