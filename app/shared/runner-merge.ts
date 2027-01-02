// Three-way merge of a runner played at several tables (docs/design/shared-runners.md). `base` is the sheet both sides had
// at their last sync, `local` the runner of this table, `incoming` the one coming from the other table. What changed on
// one side only is taken as is; the same thing changed on both sides is a conflict somebody settles (`picks`). Pure:
// server (applying a sync) and client (the sync dialog). Counting only, without merging: shared/runner-sync.ts.
import type { Actor, HistoryEntry, RunStamp } from './types.ts';

export type MergeSide = 'local' | 'incoming';

/** One thing that differs, named by its path: « weapons.wpn-1.ammo.current » (items by id, never by position). */
export interface MergeEntry {
  path: string;
  /** Names for display, outermost first: list key, item name, field key. */
  label: string[];
  /** Undefined = absent on that side (removed, or never there). */
  base: unknown;
  local: unknown;
  incoming: unknown;
}

export interface MergeConflict extends MergeEntry {
  /** The side chosen in `picks`; null = not settled (the local value is kept meanwhile). */
  picked: MergeSide | null;
}

export interface MergeResult {
  /** A new sheet (the inputs are never changed). Not to be saved while `unresolved` > 0. */
  actor: Actor;
  /** Everything both sides changed differently, settled or not. */
  conflicts: MergeConflict[];
  unresolved: number;
  /** What the other table brings without any question. */
  taken: MergeEntry[];
}

/** State of this table's game: the local value always stays, whatever the other side holds. */
export const LOCAL_KEYS: readonly string[] = [
  'id', 'type', 'player', 'gmNotes', 'hidden', 'retired', 'pinnedRolls', 'spirit',
  'condition', 'edge', 'afflictions', 'effects', 'substanceUse', 'treatment', 'training',
  'runnerId', 'runnerSync', 'runnerLink', 'chummer', 'foundry', 'foundryWorld', 'foundryImportedAt', 'foundryHash',
];

/** The same, deeper in the sheet (`*` = any one segment): the map of a home, spells running on this table's actors. */
export const LOCAL_PATHS: readonly string[] = [
  'lifestyles.*.home.mapId', 'lifestyles.*.home.addons', 'magic.sustaining', 'magic.spellEffects', 'vehicles.*.interiorMapId',
];

/**
 * Not worth a question when both sides changed it: the local value stays (the next sync brings it to the other table). What
 * is in a magazine right now, and what the server works out again from the rest.
 */
export const QUIET_PATHS: readonly string[] = [
  ...['ammoLoaded', 'ammoLeft', 'ammoKind', 'ammoSlots', 'activeSlot', 'noClip', 'deployed', 'ammoMax'].map((k) => `weapons.*.${k}`),
  'lifestyles.*.monthlyCost', 'lifestyles.*.primary',
];

/** Earned on each table: both gains count, never a conflict. */
export const ADDITIVE_KEYS: readonly string[] = ['karma', 'karmaTotal', 'nuyen', 'streetCred', 'notoriety', 'publicAwareness'];
/** The same for stocks (rounds, doses): used up and bought at both tables, never below 0. */
export const STOCK_PATHS: readonly string[] = ['gear.*.qty'];

type Obj = Record<string, unknown>;
type Item = Obj & { id: string };

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Same content, whatever the key order; a missing key equals an undefined one. Items are compared by id, not by position:
 * each table keeps its own order, so two synced sheets would else differ for ever.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (isItemList(a) && isItemList(b)) {
    const other = new Map(b.map((x) => [x.id, x]));
    return a.length === b.length && a.every((x) => other.has(x.id) && sameValue(x, other.get(x.id)));
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!sameValue(a[k], b[k])) return false;
    return true;
  }
  return false;
}

/** A list matched by id: every entry has one, all different. An empty list is one too. */
function isItemList(v: unknown): v is Item[] {
  if (!Array.isArray(v)) return false;
  const ids = new Set<string>();
  for (const it of v) {
    if (!isObj(it) || typeof it.id !== 'string' || !it.id || ids.has(it.id)) return false;
    ids.add(it.id);
  }
  return true;
}

/** Does a path match one of these patterns? */
const matcher = (patterns: readonly string[]) => {
  const split = patterns.map((p) => p.split('.'));
  return (path: string[]): boolean => split.some((p) => p.length === path.length && p.every((seg, i) => seg === '*' || seg === path[i]));
};
const isLocalPath = matcher([...LOCAL_KEYS, ...LOCAL_PATHS]);
const isQuietPath = matcher(QUIET_PATHS);
const isStockPath = matcher(STOCK_PATHS);

/** `v` without what belongs to one table only: how values are compared, and what may leave for another table. */
function portable(path: string[], v: unknown): unknown {
  if (isItemList(v)) return v.map((it) => portable([...path, it.id], it));
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, x] of Object.entries(v)) if (!BAD_KEYS.has(k) && !isLocalPath([...path, k])) out[k] = portable([...path, k], x);
  return out;
}

/** The sheet as it travels between tables: what belongs to this table only is left out. */
export function portableSheet(a: Actor): Actor {
  const out = clone(portable([], a)) as Actor;
  if (out.runs) out.runs = out.runs.map((r) => ({ ...r, questId: '', sessionId: '' }));
  return out;
}

const itemName = (...sides: unknown[]): string => {
  for (const s of sides) {
    if (!isObj(s)) continue;
    const n = s.nameEn || s.name || s.id;
    if (n) return String(n);
  }
  return '';
};

/** Ids inside a path must not be read as separators. */
const pathKey = (path: string[]): string => path.map((s) => s.replace(/[%.]/g, (c) => (c === '.' ? '%2E' : '%25'))).join('.');

interface Walk {
  picks: Readonly<Record<string, MergeSide>>;
  conflicts: MergeConflict[];
  taken: MergeEntry[];
}

function merge(w: Walk, path: string[], label: string[], base: unknown, local: unknown, incoming: unknown): unknown {
  if (isLocalPath(path)) return local;
  if (sameValue(local, incoming)) return local;
  const stock = isStockPath(path) && typeof base === 'number' && typeof local === 'number' && typeof incoming === 'number';
  if (stock || (path.length === 1 && ADDITIVE_KEYS.includes(path[0]) && base !== undefined)) {
    const n = (v: unknown) => Number(v) || 0;
    if (!sameValue(base, incoming)) w.taken.push({ path: pathKey(path), label, base, local, incoming });
    const sum = n(local) + n(incoming) - n(base);
    return stock ? Math.max(0, sum) : sum;
  }
  // Objects and lists go down even when one side is untouched: a local-only field may sit deeper.
  if (isObj(local) && isObj(incoming)) return mergeObject(w, path, label, isObj(base) ? base : {}, local, incoming);
  if (isItemList(local) && isItemList(incoming)) return mergeList(w, path, label, isItemList(base) ? base : [], local, incoming);
  const theirs = portable(path, incoming);
  const was = portable(path, base);
  if (sameValue(was, theirs)) return local;
  const entry: MergeEntry = { path: pathKey(path), label, base, local, incoming: theirs };
  if (sameValue(was, portable(path, local))) {
    w.taken.push(entry);
    return theirs;
  }
  if (isQuietPath(path)) return local;
  const picked = Object.hasOwn(w.picks, entry.path) ? w.picks[entry.path] : null;
  w.conflicts.push({ ...entry, picked });
  return picked === 'incoming' ? theirs : local;
}

function mergeObject(w: Walk, path: string[], label: string[], base: Obj, local: Obj, incoming: Obj): Obj {
  const out: Obj = {};
  for (const k of new Set([...Object.keys(local), ...Object.keys(incoming)])) {
    if (BAD_KEYS.has(k)) continue;
    const v = merge(w, [...path, k], [...label, k], base[k], local[k], incoming[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Order: this table's, then what the other one adds. */
function mergeList(w: Walk, path: string[], label: string[], base: Item[], local: Item[], incoming: Item[]): Item[] {
  const was = new Map(base.map((x) => [x.id, x]));
  const theirs = new Map(incoming.map((x) => [x.id, x]));
  const here = new Set(local.map((x) => x.id));
  const out: Item[] = [];
  const add = (id: string, l: Item | undefined, i: Item | undefined) => {
    const b = was.get(id);
    const v = merge(w, [...path, id], [...label, itemName(l, i, b)], b, l, i);
    if (v !== undefined) out.push(v as Item);
  };
  for (const l of local) add(l.id, l, theirs.get(l.id));
  for (const i of incoming) if (!here.has(i.id)) add(i.id, undefined, i);
  return out;
}

/** Ratings both sides raised to the same value since `base` (labels): one raise in the merge, paid at both tables. */
export function raisedTwice(base: Actor, local: Actor, incoming: Actor): string[][] {
  const out: string[][] = [];
  const up = (label: string[], b: unknown, l: unknown, i: unknown) => {
    if (typeof l === 'number' && l === i && l > (Number(b) || 0)) out.push(label);
  };
  for (const k of Object.keys(local.attributes || {}) as Array<keyof Actor['attributes']>) {
    if (k !== 'ESS') up(['attributes', k], base.attributes?.[k], local.attributes[k], incoming.attributes?.[k]);
  }
  for (const list of ['skills', 'skillGroups', 'knowledge'] as const) {
    const byId = (a: Actor) => new Map((a[list] || []).map((x) => [x.id, x]));
    const b = byId(base), i = byId(incoming);
    for (const l of local[list] || []) up([list, l.id], b.get(l.id)?.rating, l.rating, i.get(l.id)?.rating);
  }
  return out;
}

const byTime = (a: { ts?: unknown }, b: { ts?: unknown }) => (Number(a.ts) || 0) - (Number(b.ts) || 0);

/** Every line of both ledgers once, in time order (a ledger is never rewritten, so no base is needed). */
function mergeHistory(local: HistoryEntry[] = [], incoming: HistoryEntry[] = []): HistoryEntry[] {
  const here = new Set(local.map((h) => h.id).filter(Boolean));
  return [...local, ...incoming.filter((h) => h.id && !here.has(h.id))].sort(byTime);
}

/** Every run stamp once; a stamp known here keeps its links to this table's campaign. */
function mergeRuns(local: RunStamp[] = [], incoming: RunStamp[] = []): RunStamp[] {
  const here = new Set(local.map((r) => r.id));
  return [...local, ...incoming.filter((r) => !here.has(r.id))];
}

/**
 * Merges `incoming` into `local`. `base` null (never synced): nothing tells who changed what, so every difference is a
 * conflict, except items on one side only, which are all kept. `picks`: side chosen per conflict path.
 */
export function mergeRunner(base: Actor | null, local: Actor, incoming: Actor, picks: Readonly<Record<string, MergeSide>> = {}): MergeResult {
  const w: Walk = { picks, conflicts: [], taken: [] };
  const strip = (a: Actor | null): Obj => {
    const { history: _h, runs: _r, ...rest } = (a || {}) as Actor;
    return rest as unknown as Obj;
  };
  const out = mergeObject(w, [], [], strip(base), strip(local), strip(incoming));
  out.history = mergeHistory(local.history, incoming.history);
  if (local.runs || incoming.runs) out.runs = mergeRuns(local.runs, incoming.runs);
  return {
    actor: clone(out) as unknown as Actor,
    conflicts: clone(w.conflicts),
    unresolved: w.conflicts.filter((c) => !c.picked).length,
    taken: clone(w.taken),
  };
}
