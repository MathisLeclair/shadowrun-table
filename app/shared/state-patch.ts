// State patches (issue #171): after an action the server sends each socket only what changed in its view since the
// last one it sent, instead of the whole view (about 1 MB for the GM on the seed). Pure (no Node or DOM): the server
// builds patches with viewLeaves()/diffLeaves(), the browser (client/lib/net.ts) and the tests apply them with
// applyPatch(). Tests: tools/test-state-patch.ts.
//
// A view is cut into leaves: plain objects are walked down to LEAF_DEPTH keys (slice → id → field, e.g.
// maps.m1.tokens), everything below is one leaf compared by its JSON. Arrays are leaves kept as their items' JSON, so
// a list that only lost items at its start and gained some at its end (the log: capped, appended) is sent as a
// `seq` op with the new items only.

/** Path of a leaf: keys from the root of the view. */
export type PatchPath = string[];

/** Ops, applied in this order: del, then set, then seq. */
export interface StatePatch {
  /** Remove the key at each path. */
  del?: PatchPath[];
  /** Put the value at each path (missing or non-object parents become objects). */
  set?: [PatchPath, unknown][];
  /** List at path becomes old.slice(start, start + keep).concat(items). */
  seq?: [PatchPath, number, number, unknown[]][];
}

/** One leaf of a view: its path, its value and its JSON (items' JSON for an array). */
export interface Leaf {
  path: PatchPath;
  value: unknown;
  json?: string;
  items?: string[];
  /** Length of the JSON (for an array: items plus separators). */
  size: number;
}

/** Leaves of a view, keyed by pathKey(). */
export type Leaves = Map<string, Leaf>;

export const LEAF_DEPTH = 3;

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};

export const pathKey = (p: PatchPath): string => p.join('\u0000');

const jsonOf = (v: unknown): string => JSON.stringify(v) ?? 'null';

/** Cut a view into leaves (see the header). Keys whose value JSON drops (undefined, functions) are skipped. */
export function viewLeaves(view: unknown, depth = LEAF_DEPTH): Leaves {
  const out: Leaves = new Map();
  const walk = (v: Record<string, unknown>, path: PatchPath) => {
    for (const k of Object.keys(v)) {
      const x = v[k];
      if (x === undefined || typeof x === 'function' || typeof x === 'symbol') continue;
      const p = [...path, k];
      if (isPlain(x) && p.length < depth && Object.keys(x).length) walk(x, p);
      else if (Array.isArray(x)) {
        const items = x.map(jsonOf);
        out.set(pathKey(p), { path: p, value: x, items, size: items.reduce((n, s) => n + s.length + 1, 1) });
      } else {
        const json = jsonOf(x);
        out.set(pathKey(p), { path: p, value: x, json, size: json.length });
      }
    }
  };
  if (isPlain(view)) walk(view, []);
  return out;
}

/** Total JSON size of a view's leaves (close to the size of the full view). */
export const leavesSize = (l: Leaves): number => {
  let n = 0;
  for (const x of l.values()) n += x.size + x.path[x.path.length - 1].length + 4;
  return n;
};

const sameItems = (a: string[], b: string[]) => a.length === b.length && a.every((s, i) => s === b[i]);

/** `seq` op turning `prev` items into `next` items when next = prev.slice(start).concat(added); else null. */
function seqOp(prev: string[], next: string[]): { start: number; keep: number } | null {
  if (!prev.length) return null;
  // Nothing kept: new list from scratch (the caller sends it whole).
  const start = next.length ? prev.indexOf(next[0]) : prev.length;
  if (start < 0) return null;
  const keep = Math.min(prev.length - start, next.length);
  for (let i = 0; i < keep; i++) if (prev[start + i] !== next[i]) return null;
  if (start + keep !== prev.length) return null; // the end of prev was edited or removed
  return { start, keep };
}

/**
 * Patch from the leaves last sent (`prev`) to the new ones, with its approximate JSON size. An empty patch (no op)
 * means the view did not change.
 */
export function diffLeaves(prev: Leaves, next: Leaves): { patch: StatePatch; size: number } {
  const patch: StatePatch = {};
  let size = 0;
  // Every path that exists in the new view (leaves and their parents).
  const live = new Set<string>();
  for (const l of next.values()) for (let i = 1; i <= l.path.length; i++) live.add(pathKey(l.path.slice(0, i)));
  const dels = new Map<string, PatchPath>();
  for (const [k, l] of prev) {
    if (next.has(k)) continue;
    // Remove the highest part that is gone (a deleted actor goes as one path, not field by field).
    for (let i = 1; i <= l.path.length; i++) {
      const p = l.path.slice(0, i);
      const pk = pathKey(p);
      if (live.has(pk)) continue;
      dels.set(pk, p);
      break;
    }
  }
  if (dels.size) {
    patch.del = [...dels.values()];
    for (const p of patch.del) size += p.join('","').length + 6;
  }
  for (const [k, l] of next) {
    const old = prev.get(k);
    if (l.items) {
      if (old?.items && sameItems(old.items, l.items)) continue;
      const s = old?.items ? seqOp(old.items, l.items) : null;
      if (s && s.keep) {
        const added = l.items.slice(s.keep);
        (patch.seq ||= []).push([l.path, s.start, s.keep, (l.value as unknown[]).slice(s.keep)]);
        size += added.reduce((n, x) => n + x.length + 1, 0) + 20 + k.length;
        continue;
      }
    } else if (old && old.json === l.json) continue;
    (patch.set ||= []).push([l.path, l.value]);
    size += l.size + k.length + 8;
  }
  return { patch, size };
}

export const emptyPatch = (p: StatePatch): boolean => !p.del?.length && !p.set?.length && !p.seq?.length;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Apply a patch to a state without touching it: changed paths get fresh copies of their parents, the rest keeps its
 * objects (so memos keyed on unchanged slices hold). Returns false (and leaves `state` alone) when a `seq` op does
 * not fit the state, meaning the client is out of step: it should ask for a full view.
 */
export function applyPatch<T extends object>(state: T, patch: StatePatch): T | null {
  const root: Record<string, unknown> = { ...(state as Record<string, unknown>) };
  const copied = new Set<object>([root]);
  // Parent of a path, copied along the way; `make` creates missing or non-object parents.
  const parentOf = (path: PatchPath, make: boolean): Record<string, unknown> | null => {
    let o = root;
    for (let i = 0; i < path.length - 1; i++) {
      const k = path[i];
      let c = o[k];
      if (!isObj(c)) {
        if (!make) return null;
        c = {};
      } else if (!copied.has(c)) c = { ...c };
      copied.add(c as object);
      o[k] = c;
      o = c as Record<string, unknown>;
    }
    return o;
  };
  for (const p of patch.del || []) {
    const o = parentOf(p, false);
    if (o) delete o[p[p.length - 1]];
  }
  for (const [p, v] of patch.set || []) parentOf(p, true)![p[p.length - 1]] = v;
  for (const [p, start, keep, items] of patch.seq || []) {
    const o = parentOf(p, false);
    const k = p[p.length - 1];
    const old = o?.[k];
    if (!o || !Array.isArray(old) || start + keep !== old.length) return null;
    o[k] = old.slice(start, start + keep).concat(items);
  }
  return root as T;
}
