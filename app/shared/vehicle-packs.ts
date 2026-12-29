// 3D vehicle packs: the format (`format: 1`) and the rule that picks a vehicle's model. Pure: used by the server
// (server/lib/vehicle-packs/), the browser and tools/vehicle-pack.ts. See docs/modules/vehicle-packs.md.
import type { I18nMessage, I18nParams } from './types.ts';
import { matchVehicle } from './vehicle-match.ts';
import type { VehicleEntry, VehicleRef } from './vehicle-match.ts';

// ---------------------------------------------------------------------------------------------------------------------
// pack.json
// ---------------------------------------------------------------------------------------------------------------------
export const PACK_FORMAT = 1;
export const PACK_FILE = 'pack.json';
/** Optional: `{ "algorithm": "sha256", "files": { "<path>": "<hex>" } }`, written by `tools/vehicle-pack.ts build`. */
export const CHECKSUMS_FILE = 'checksums.json';
/** Text files allowed at the root of a pack (served as plain text). */
export const PACK_TEXTS = ['CREDITS.md', 'README.md', 'LICENSE', 'LICENSE.md', 'LICENSE.txt'];

/** One model of a pack and the vehicles it is for. Paths are relative to the pack's folder. */
export interface PackVehicle {
  /** Unique in the pack: letters, digits and dashes. */
  id: string;
  name: string;
  note?: string;
  /** Catalogue ids (data/catalog/vehicles.json). At least one of `catalogue` and `names`. */
  catalogue?: string[];
  /** Exact names of homebrew vehicles (case and spacing ignored). */
  names?: string[];
  /** The only required file (.glb). */
  model: string;
  /** Size, seats, lights, moving parts (.json). */
  info?: string;
  /** Top-down picture for the map, facing right (.webp). */
  token?: string;
  /** Picture for the vehicle card (.webp). */
  thumb?: string;
  /** Mount points (.json). */
  mounts?: string;
  /** Its inside as a playable map (.json, Cabin in shared/interiors.ts) and the picture under it (.webp): both or none. */
  cabin?: string;
  cabinPicture?: string;
}
export interface PackManifest {
  format: number;
  /** Folder name and identity: installing a pack with the same id replaces it. */
  id: string;
  name: string;
  version: string;
  author?: string;
  licence?: string;
  /** Lowest app version, '1.2.0'. */
  needsApp?: string;
  /** Description of the add-on parts (.json); their models are the .glb files of the same folder. */
  parts?: string;
  vehicles: PackVehicle[];
}
/** The files a vehicle may name, and the type each must have. */
export const VEHICLE_FILES = { model: '.glb', info: '.json', token: '.webp', thumb: '.webp', mounts: '.json', cabin: '.json', cabinPicture: '.webp' } as const;

/** A finding of the checks. An error refuses the pack, a warning is only shown. */
export interface PackIssue {
  level: 'error' | 'warning';
  /** English text with {placeholders} (translated by the client). */
  key: string;
  params?: I18nParams;
}

export const PACK_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const VERSION_RE = /^[0-9A-Za-z](?:[0-9A-Za-z.-]{0,30}[0-9A-Za-z])?$/;
const APP_VERSION_RE = /^\d+(?:\.\d+){0,2}$/;
const CATALOGUE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNDECIDED_RE = /^(?:to be decided|tbd|todo|unknown|\?+)$/i;
export const MAX_PACK_VEHICLES = 1000;

const tk = (s: string): string => s;
/** Names Windows keeps for devices, whatever the extension. */
const DEVICE_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
/**
 * A path a pack may use: at most 4 parts of letters, digits, '.', '_' and '-', none starting or ending with a dot. So it
 * can never leave the folder, means the same on every system and needs no escaping in a URL.
 */
export function packPath(p: string): boolean {
  if (p.length > 160) return false;
  const parts = p.split('/');
  return parts.length <= 4 && parts.every((s) => /^[A-Za-z0-9_-](?:[A-Za-z0-9._-]{0,78}[A-Za-z0-9_-])?$/.test(s) && !DEVICE_RE.test(s));
}
/** '.glb' of 'models/a.GLB'. */
export const packExt = (p: string): string => (/\.[^./]+$/.exec(p)?.[0] || '').toLowerCase();

/** -1, 0, 1: compares '1.10.0' and '1.9'. */
export function compareVersions(a: string, b: string): number {
  const n = (s: string) => s.split(/[.-]/).slice(0, 3).map((x) => Number.parseInt(x, 10) || 0);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1;
  return 0;
}

type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
/** Homebrew names: only case and spacing are ignored. */
export const homebrewKey = (s: unknown): string => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, '');

/**
 * Check a parsed pack.json and return it cleaned (unknown fields dropped, empty optional ones too), or null when it has
 * errors. Whether the files exist is checked by server/lib/vehicle-packs/validate.ts.
 */
export function checkManifest(raw: unknown, { appVersion = '' }: { appVersion?: string } = {}): { manifest: PackManifest | null; issues: PackIssue[] } {
  const issues: PackIssue[] = [];
  const err = (key: string, params?: I18nParams) => void issues.push({ level: 'error', key, ...(params ? { params } : {}) });
  const warn = (key: string, params?: I18nParams) => void issues.push({ level: 'warning', key, ...(params ? { params } : {}) });
  const show = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v) ?? '').slice(0, 80);
  /** Optional text: '' when absent. */
  const text = (o: Loose, field: string, where: string, max: number): string => {
    const v = o[field];
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') return err(tk('{where}: “{field}” must be text'), { where, field }), '';
    if (v.length > max) return err(tk('{where}: “{field}” is too long ({max} characters max)'), { where, field, max }), '';
    return v.trim();
  };
  const list = (o: Loose, field: string, where: string): string[] => {
    const v = o[field];
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > 200 || v.some((x) => typeof x !== 'string' || !x.trim() || x.length > 200)) return err(tk('{where}: “{field}” must be a list of texts'), { where, field }), [];
    return [...new Set(v.map((x: string) => x.trim()))];
  };
  const file = (o: Loose, field: string, ext: string, where: string): string => {
    const v = text(o, field, where, 200);
    if (!v) return '';
    if (!packPath(v)) return err(tk('{where}: bad path “{path}” (letters, digits, “.”, “_”, “-” and “/” only)'), { where, path: show(v) }), '';
    if (packExt(v) !== ext) return err(tk('{where}: “{field}” must be a {ext} file'), { where, field, ext }), '';
    return v;
  };

  if (!isObj(raw)) return err(tk('pack.json must be an object')), { manifest: null, issues };
  if (raw.format !== PACK_FORMAT) {
    if (typeof raw.format === 'number' && raw.format > PACK_FORMAT) err(tk('This pack uses format {format}: update the app first (it reads format {known})'), { format: raw.format, known: PACK_FORMAT });
    else err(tk('pack.json: “format” must be {known}'), { known: PACK_FORMAT });
    return { manifest: null, issues };
  }
  const id = text(raw, 'id', PACK_FILE, 200);
  if (!PACK_ID_RE.test(id)) err(tk('pack.json: bad “id” (small letters, digits and dashes, 40 at most)'));
  const name = text(raw, 'name', PACK_FILE, 120);
  if (!name) err(tk('{where}: “{field}” is missing'), { where: PACK_FILE, field: 'name' });
  const version = text(raw, 'version', PACK_FILE, 200);
  if (!VERSION_RE.test(version)) err(tk('pack.json: bad “version” (e.g. 1.0.0)'));
  const author = text(raw, 'author', PACK_FILE, 200);
  if (!author) warn(tk('No author given'));
  const licence = text(raw, 'licence', PACK_FILE, 400);
  if (!licence || UNDECIDED_RE.test(licence)) warn(tk('No licence given: others cannot know whether they may share this pack'));
  const needsApp = text(raw, 'needsApp', PACK_FILE, 40);
  if (needsApp && !APP_VERSION_RE.test(needsApp)) err(tk('pack.json: bad “needsApp” (e.g. 1.2.0)'));
  else if (needsApp && appVersion && compareVersions(appVersion, needsApp) < 0) warn(tk('Made for version {needs} of the app or later (this one is {version}): some of it may not work'), { needs: needsApp, version: appVersion });
  const parts = file(raw, 'parts', '.json', PACK_FILE);

  const vehicles: PackVehicle[] = [];
  if (!Array.isArray(raw.vehicles) || !raw.vehicles.length) err(tk('pack.json: “vehicles” must list at least one model'));
  else if (raw.vehicles.length > MAX_PACK_VEHICLES) err(tk('Too many models ({n}, {max} max)'), { n: raw.vehicles.length, max: MAX_PACK_VEHICLES });
  else {
    const ids = new Set<string>();
    const claimed = new Map<string, string>(); // catalogue id or name -> the vehicle that has it
    raw.vehicles.forEach((v: unknown, i: number) => {
      const nth = `vehicles[${i}]`;
      if (!isObj(v)) return err(tk('{where} must be an object'), { where: nth });
      const vid = text(v, 'id', nth, 200);
      const where = vid || nth;
      if (!PACK_ID_RE.test(vid)) err(tk('{where}: bad “id” (small letters, digits and dashes, 40 at most)'), { where });
      else if (ids.has(vid)) err(tk('{where}: this id is used twice'), { where });
      ids.add(vid);
      const vname = text(v, 'name', where, 120);
      if (!vname) err(tk('{where}: “{field}” is missing'), { where, field: 'name' });
      const note = text(v, 'note', where, 1000);
      const catalogue = list(v, 'catalogue', where).map((x) => x.toLowerCase());
      for (const c of catalogue) if (!CATALOGUE_ID_RE.test(c)) err(tk('{where}: “{id}” is not a catalogue id'), { where, id: show(c) });
      const names = list(v, 'names', where);
      if (![v.catalogue, v.names].some((x) => x && !(Array.isArray(x) && !x.length))) err(tk('{where}: say which vehicles it is for (“catalogue” or “names”)'), { where });
      for (const [key, label] of [...catalogue.map((c) => [`#${c}`, c]), ...names.map((n) => [homebrewKey(n), n])]) {
        const other = claimed.get(key);
        if (other) err(tk('{where}: “{label}” already has a model ({other})'), { where, label: show(label), other });
        else claimed.set(key, where);
      }
      const out: PackVehicle = { id: vid, name: vname, model: '' };
      if (note) out.note = note;
      if (catalogue.length) out.catalogue = catalogue;
      if (names.length) out.names = names;
      for (const [field, ext] of Object.entries(VEHICLE_FILES) as Array<[keyof typeof VEHICLE_FILES, string]>) {
        const p = file(v, field, ext, where);
        if (p) out[field] = p;
        else if (field === 'model' && !v.model) err(tk('{where}: “{field}” is missing'), { where, field });
      }
      if (!!out.cabin !== !!out.cabinPicture) err(tk('{where}: “{field}” is missing'), { where, field: out.cabin ? 'cabinPicture' : 'cabin' });
      vehicles.push(out);
    });
  }
  if (issues.some((x) => x.level === 'error')) return { manifest: null, issues };
  return {
    manifest: { format: PACK_FORMAT, id, name, version, ...(author ? { author } : {}), ...(licence ? { licence } : {}), ...(needsApp ? { needsApp } : {}), ...(parts ? { parts } : {}), vehicles },
    issues,
  };
}

/** The errors as one i18n parameter: the first few, « A, B… ». */
export const issueList = (issues: PackIssue[], max = 3): I18nMessage[] => issues.slice(0, max).map((x) => ({ t: x.key, ...(x.params ? { params: x.params } : {}) }));

// ---------------------------------------------------------------------------------------------------------------------
// What a table gets, and which model a vehicle uses
// ---------------------------------------------------------------------------------------------------------------------
/** A pack a table may use. A file's address is `base` + its path in the pack. */
export interface TablePack {
  id: string;
  name: string;
  version: string;
  author?: string;
  licence?: string;
  /** Ends with '/'. Holds the version and the secret key: files are cached for good. */
  base: string;
  parts?: string;
  /** Text files of the pack (credits, licence). */
  texts?: string[];
}
/** A model a table may use: only the catalogue ids and names it wins against the packs placed before it. */
export interface TableModel extends PackVehicle {
  /** TablePack id. */
  pack: string;
}
/** GET /api/vehicle-packs */
export interface TablePacks {
  packs: TablePack[];
  models: TableModel[];
}

/**
 * The models of several packs, first pack first. A catalogue id or name belongs to the first pack that has it, which
 * supplies everything for it: what its model lacks (mount points…) is never taken from another pack.
 */
export function resolveModels(packs: ReadonlyArray<{ id: string; vehicles: readonly PackVehicle[] }>): TableModel[] {
  const taken = new Set<string>();
  const out: TableModel[] = [];
  for (const p of packs) {
    for (const v of p.vehicles) {
      const free = (key: string) => !taken.has(key) && !!taken.add(key);
      const catalogue = (v.catalogue || []).filter((c) => free(`#${c}`));
      const names = (v.names || []).filter((n) => free(homebrewKey(n)));
      if (!catalogue.length && !names.length) continue;
      const { catalogue: _c, names: _n, ...rest } = v;
      out.push({ ...rest, ...(catalogue.length ? { catalogue } : {}), ...(names.length ? { names } : {}), pack: p.id });
    }
  }
  return out;
}

/**
 * The model of a vehicle, or null. `models` = resolved list, in pack order; `catalog` = data/catalog/vehicles.json. A
 * homebrew name written in a pack beats the catalogue's « same last word » guess.
 */
export function modelOf(v: VehicleRef, models: readonly TableModel[], catalog: readonly VehicleEntry[]): TableModel | null {
  const hit = matchVehicle(v, catalog);
  const own = String(v.catalogId ?? '').toLowerCase();
  const entry = String(hit?.entry.id ?? '').toLowerCase();
  const sure = new Set([own, hit && hit.by !== 'word' ? entry : ''].filter(Boolean));
  const names = new Set([v.name, v.nameEn, v.nameFr].map(homebrewKey).filter(Boolean));
  return models.find((m) => m.catalogue?.some((c) => sure.has(c)) || m.names?.some((n) => names.has(homebrewKey(n))))
    || (hit?.by === 'word' ? models.find((m) => m.catalogue?.includes(entry)) : undefined)
    || null;
}
