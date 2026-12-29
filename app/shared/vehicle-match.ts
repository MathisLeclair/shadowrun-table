// Which vehicle is this? One answer for « is it a drone » (server/lib/vehicles.ts) and « which 3D model does it use »
// (shared/vehicle-packs.ts). Vehicles bought in the shop or imported from Chummer carry a catalogue id; the others
// (Foundry imports, typed by hand) only have a name, and catalogue names end with their type: « Artemis Industries
// Nightwing (Glider) ». Pure: used by the server and the browser.

/** What the matching reads of a vehicle on a sheet. */
export interface VehicleRef {
  catalogId?: string | null;
  name?: string | null;
  nameEn?: string | null;
  nameFr?: string | null;
}
/** What it reads of a catalogue entry (data/catalog/vehicles.json). */
export interface VehicleEntry {
  id?: string;
  name?: string;
  nameFr?: string | null;
}
/** How an entry was found, surest first. `word` is a guess: same distinctive last word (« Vi's Nightwing »). */
export type VehicleMatchBy = 'id' | 'name' | 'base' | 'word';

/** Shortest last word that says something (« Lynx », « Van » do not). */
const MIN_WORD = 5;

/** Letters and digits only, lower case, no accents: punctuation and spacing never matter. */
const norm = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Name without its last parenthesis: « MCT Seven (Dirty) (Small) » → « MCT Seven (Dirty) ». */
const dropLast = (s: string): string => s.replace(/\s*\([^()]*\)\s*$/, '');
/** Name without any parenthesis at its end. */
function dropAll(s: string): string {
  let out = s;
  for (let next = dropLast(out); next !== out; next = dropLast(out)) out = next;
  return out;
}
const lastWord = (s: string): string => {
  const w = norm(dropAll(s)).split(/\s+/).pop() || '';
  return w.length >= MIN_WORD ? w : '';
};
/** The different names of a vehicle or entry, whatever the language. */
const namesOf = (x: { name?: string | null; nameEn?: string | null; nameFr?: string | null }): string[] =>
  [...new Set([x.name, x.nameEn, x.nameFr].map((n) => String(n ?? '').trim()).filter(Boolean))];

interface Index<E> {
  id: Map<string, Set<E>>;
  full: Map<string, Set<E>>;
  /** Without the last parenthesis. */
  short: Map<string, Set<E>>;
  /** Without any parenthesis. */
  bare: Map<string, Set<E>>;
  word: Map<string, Set<E>>;
}
const indexes = new WeakMap<object, Index<VehicleEntry>>();
function indexOf<E extends VehicleEntry>(list: readonly E[]): Index<E> {
  const known = indexes.get(list) as Index<E> | undefined;
  if (known) return known;
  const ix: Index<E> = { id: new Map(), full: new Map(), short: new Map(), bare: new Map(), word: new Map() };
  const put = (m: Map<string, Set<E>>, key: string, e: E) => {
    if (!key) return;
    const set = m.get(key);
    if (set) set.add(e);
    else m.set(key, new Set([e]));
  };
  for (const e of list) {
    put(ix.id, String(e.id ?? '').toLowerCase(), e);
    for (const n of namesOf(e)) {
      put(ix.full, norm(n), e);
      put(ix.short, norm(dropLast(n)), e);
      put(ix.bare, norm(dropAll(n)), e);
      put(ix.word, lastWord(n), e);
    }
  }
  indexes.set(list, ix as Index<VehicleEntry>);
  return ix;
}

/**
 * The catalogue entry of a vehicle: by catalogue id, exact name, name without the parenthesis, else the same
 * distinctive last word. A name that fits several entries (« Cyberspace Designs Dragonfly » is a mini and a small drone,
 * « MCT Seven » seven drones) finds nothing rather than the wrong one. null = not in the catalogue.
 */
export function matchVehicle<E extends VehicleEntry>(v: VehicleRef, list: readonly E[]): { entry: E; by: VehicleMatchBy } | null {
  const ix = indexOf(list);
  const names = namesOf(v);
  const steps: Array<{ by: VehicleMatchBy; map: Map<string, Set<E>>; keys: string[] }> = [
    { by: 'id', map: ix.id, keys: [String(v.catalogId ?? '').toLowerCase()] },
    { by: 'name', map: ix.full, keys: names.map(norm) },
    { by: 'base', map: ix.short, keys: names.map(norm) },
    { by: 'base', map: ix.full, keys: names.map((n) => norm(dropLast(n))) },
    { by: 'base', map: ix.bare, keys: names.map((n) => norm(dropAll(n))) },
    { by: 'word', map: ix.word, keys: names.map(lastWord) },
  ];
  for (const { by, map, keys } of steps) {
    const hits = new Set<E>();
    for (const k of keys) if (k) for (const e of map.get(k) || []) hits.add(e);
    if (!hits.size) continue;
    // Exact ids and names: the first entry, as everywhere else in the app. Shortened names: only when there is no doubt.
    if (hits.size === 1 || by === 'id' || by === 'name') return { entry: [...hits][0], by };
    return null;
  }
  return null;
}
