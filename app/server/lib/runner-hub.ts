// The hub of shared runners (docs/design/shared-runners.md): for each runner played at several tables of this server, the
// latest synced sheet and the older ones its copies may still compare with. Server-wide, so no table ever reads another
// table's state. Used by server/modules/11-shared-runners.ts.
//   <runtime>/runners/index.json                          HubIndex (rewritten last: a version counts once it is in here)
//   <runtime>/runners/<runnerId>/versions/<n>.json        HubVersion
//   <runtime>/runners/<runnerId>/undo-<tableId>.json      the copy's sheet before its last sync
//   <runtime>/runners/<runnerId>/files/<sha256>.<ext>     images the sheets show (written « hub-file:<sha256>.<ext> »)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RUNTIME_DIR, readJson, writeJsonAtomic, currentTable } from '../store.ts';
import { uploadRefs, RUNNER_FILES_MAX } from './runner-file.ts';
import type { ActionContext, Actor, ActorId, Timestamp } from '../../shared/types.ts';

const HUB_DIR = path.join(RUNTIME_DIR, 'runners');
const INDEX_FILE = path.join(HUB_DIR, 'index.json');
/** Versions kept besides the ones a copy still uses as its base. */
const KEEP_VERSIONS = 20;
const CODE_MS = 24 * 3600 * 1000;
/** No 0/O, 1/I/L: a code is read aloud. */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface HubCopy {
  tableId: string;
  actorId: ActorId;
  /** Hub version the copy last synced with (0 = none yet). */
  version: number;
  at: Timestamp;
  /** Its last sync: this copy's version before and after, the hub's before, and whether it published the one after. */
  undo?: { from: number; to: number; head: number; pushed: boolean };
}
export interface HubEntry {
  name: string;
  /** Latest version. */
  version: number;
  /** Highest number ever given (an undone version's number is never used again). */
  last: number;
  copies: HubCopy[];
  code?: { value: string; until: Timestamp; tableId: string };
}
export interface HubVersion {
  version: number;
  /** portableSheet, images as hub-file: links. */
  sheet: Actor;
  /** Bound spirits when it was shared (given to a table that brings the runner, then its own). */
  spirits?: Actor[];
  at: Timestamp;
  tableId: string;
  userName: string;
}
type HubIndex = Record<string, HubEntry>;

let cache: HubIndex | null = null;
function index(): HubIndex {
  if (cache) return cache;
  const r = readJson<HubIndex>(INDEX_FILE);
  if (!r && fs.existsSync(INDEX_FILE)) {
    // Never overwrite an unreadable index silently.
    fs.copyFileSync(INDEX_FILE, `${INDEX_FILE}.corrupt-${Date.now()}`);
    console.error('[runners] index.json unreadable: copy kept, the links are lost (share the runners again)');
  }
  return (cache = Object.assign(Object.create(null) as HubIndex, r || {}));
}
function saveIndex(): void {
  fs.mkdirSync(HUB_DIR, { recursive: true });
  writeJsonAtomic(INDEX_FILE, index());
}

/** Runner ids come from files people import: only these are used as folder names. */
export const isRunnerId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const dirOf = (runnerId: string): string => {
  if (!isRunnerId(runnerId)) throw new Error('bad runner id');
  return path.join(HUB_DIR, runnerId);
};
const versionFile = (runnerId: string, n: number) => path.join(dirOf(runnerId), 'versions', `${Number(n)}.json`);
const undoFile = (runnerId: string, tableId: string) => path.join(dirOf(runnerId), `undo-${tableId}.json`);

/** False while the assistant tries an action on a copy of the state: nothing may be written outside it then. */
export const isLiveTable = (ctx: ActionContext): boolean => currentTable()?.state === ctx.state;

export const hubEntry = (runnerId: unknown): HubEntry | null => (isRunnerId(runnerId) ? index()[runnerId] || null : null);
export const copyOf = (e: HubEntry | null, tableId: string, actorId?: ActorId): HubCopy | null =>
  e?.copies.find((c) => c.tableId === tableId && (actorId === undefined || c.actorId === actorId)) || null;
export const readVersion = (runnerId: string, n: number): HubVersion | null => (n > 0 ? readJson<HubVersion>(versionFile(runnerId, n)) : null);
export const readUndo = (runnerId: string, tableId: string): Actor | null => readJson<Actor>(undoFile(runnerId, tableId));

/** Writes a version's file. It becomes the latest when the index says so (commit). Returns its number. */
export function writeVersion(runnerId: string, v: Omit<HubVersion, 'version'>): number {
  const n = (hubEntry(runnerId)?.last || 0) + 1;
  fs.mkdirSync(path.join(dirOf(runnerId), 'versions'), { recursive: true });
  writeJsonAtomic(versionFile(runnerId, n), { version: n, ...v });
  return n;
}
export function writeUndo(runnerId: string, tableId: string, sheet: Actor): void {
  writeJsonAtomic(undoFile(runnerId, tableId), sheet);
}

/** Changes a runner's entry (created when absent) and saves the index, then drops the versions nobody needs. */
export function commit(runnerId: string, change: (e: HubEntry) => void): HubEntry {
  const e = (index()[runnerId] ||= { name: '', version: 0, last: 0, copies: [] });
  change(e);
  e.last = Math.max(e.last, e.version);
  saveIndex();
  prune(runnerId, e);
  return e;
}

function prune(runnerId: string, e: HubEntry): void {
  const dir = path.join(dirOf(runnerId), 'versions');
  try {
    const all = fs.readdirSync(dir).map((f) => parseInt(f, 10)).filter((n) => n > 0).sort((a, b) => b - a);
    const used = new Set([e.version, ...e.copies.flatMap((c) => [c.version, c.undo?.from || 0, c.undo?.to || 0, c.undo?.head || 0])]);
    const drop = all.slice(KEEP_VERSIONS).filter((n) => !used.has(n));
    if (!drop.length) return;
    for (const n of drop) fs.rmSync(versionFile(runnerId, n), { force: true });
    // Images only the dropped versions showed.
    const kept = [...fs.readdirSync(dir).map((f) => path.join(dir, f)), ...e.copies.map((c) => undoFile(runnerId, c.tableId))]
      .map((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '')).join('\n');
    const files = path.join(dirOf(runnerId), 'files');
    for (const f of fs.existsSync(files) ? fs.readdirSync(files) : []) if (!kept.includes(f)) fs.rmSync(path.join(files, f), { force: true });
  } catch (err) {
    console.error(`[runners] cleaning ${runnerId}`, err); // only disk space is at stake
  }
}

/** Called with the other tables of a runner whose hub changed: their screens show it (11-shared-runners). */
let notify: (tableId: string) => void = () => {};
export function onHubChange(fn: (tableId: string) => void): void {
  notify = fn;
}
export function notifyOthers(e: HubEntry | null, tableId: string): void {
  for (const c of e?.copies || []) if (c.tableId !== tableId) notify(c.tableId);
}

/** A copy leaves (unlinked, character deleted). The last one takes the hub with it. */
export function dropCopy(runnerId: string, tableId: string, actorId: ActorId): void {
  const e = hubEntry(runnerId);
  if (!copyOf(e, tableId, actorId)) return;
  e!.copies = e!.copies.filter((c) => c.tableId !== tableId);
  if (!e!.copies.length) delete index()[runnerId];
  saveIndex();
  if (e!.copies.length) fs.rmSync(undoFile(runnerId, tableId), { force: true });
  else fs.rmSync(dirOf(runnerId), { recursive: true, force: true });
  notifyOthers(e, tableId);
}

// ---- Link codes ----

/** A new code for a runner (one at a time: it replaces the previous one). Shown « ABCDE-FGHJK ». */
export function newCode(runnerId: string, tableId: string, now: Timestamp): { code: string; until: Timestamp } {
  const value = Array.from({ length: 10 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
  const until = now + CODE_MS;
  commit(runnerId, (e) => { e.code = { value, until, tableId }; });
  return { code: `${value.slice(0, 5)}-${value.slice(5)}`, until };
}
export function findCode(code: unknown, now: Timestamp): { runnerId: string; entry: HubEntry; fromTable: string } | null {
  const v = String(code ?? '').slice(0, 40).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (v.length !== 10) return null;
  for (const [runnerId, entry] of Object.entries(index())) {
    if (entry.code?.value === v && entry.code.until > now) return { runnerId, entry, fromTable: entry.code.tableId };
  }
  return null;
}

// ---- Images: by content in the hub, by URL at a table ----

const HUB_FILE_RE = /hub-file:([0-9a-f]{64}(?:\.[a-z0-9]{1,5})?)/g;
/** Every text of `data` rewritten, on its JSON. */
const rewrite = <T>(data: T, fn: (json: string) => string): T => JSON.parse(fn(JSON.stringify(data))) as T;

/** A table's files: where they are, and their URL. */
export interface TableFiles {
  uploadDir: string;
  uploadUrl: string;
}

/**
 * `data` with this table's upload URLs turned into hub links (same image, same link at every table, so it never looks
 * changed), and the URL here of each. Nothing is copied yet: storeFiles.
 */
export function toHub<T>(data: T, t: TableFiles): { data: T; urls: Map<string, string> } {
  const link = new Map<string, string>();
  const urls = new Map<string, string>();
  for (const url of uploadRefs(data, t.uploadUrl)) {
    let name = '';
    try {
      name = path.basename(decodeURIComponent(url.slice(t.uploadUrl.length + 1)));
    } catch {} // a broken URL stays as it is
    const p = path.join(t.uploadDir, name);
    if (!name || name.startsWith('.') || !fs.existsSync(p) || !fs.statSync(p).isFile()) continue;
    const ext = path.extname(name).toLowerCase();
    const id = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') + (/^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '');
    link.set(url, `hub-file:${id}`);
    urls.set(id, url);
  }
  // Longest first: a URL may begin another one.
  const order = [...link.keys()].sort((a, b) => b.length - a.length);
  return { data: rewrite(data, (json) => order.reduce((s, url) => s.split(url).join(link.get(url)!), json)), urls };
}

/** Copies into the hub the images it does not have yet. Throws { code: 'TOO_BIG' } over the runner file limit. */
export function storeFiles(runnerId: string, urls: Map<string, string>, t: TableFiles): void {
  const dir = path.join(dirOf(runnerId), 'files');
  const src = [...urls].map(([id, url]) => ({ id, from: path.join(t.uploadDir, path.basename(decodeURIComponent(url.slice(t.uploadUrl.length + 1)))) }));
  if (src.reduce((n, f) => n + fs.statSync(f.from).size, 0) > RUNNER_FILES_MAX) throw Object.assign(new Error('files'), { code: 'TOO_BIG' });
  fs.mkdirSync(dir, { recursive: true });
  for (const f of src) if (!fs.existsSync(path.join(dir, f.id))) fs.copyFileSync(f.from, path.join(dir, f.id));
}

/** `data` with hub links turned into this table's URLs: the ones it has (`urls`), else the image is copied to its uploads. */
export function fromHub<T>(runnerId: string, data: T, t: TableFiles, urls: Map<string, string> = new Map()): T {
  return rewrite(data, (json) => json.replace(HUB_FILE_RE, (whole, id: string) => {
    const known = urls.get(id);
    if (known) return known;
    const src = path.join(dirOf(runnerId), 'files', id);
    if (!fs.existsSync(src)) return whole;
    const name = `hub-${id.slice(0, 24)}${path.extname(id)}`;
    fs.mkdirSync(t.uploadDir, { recursive: true });
    if (!fs.existsSync(path.join(t.uploadDir, name))) fs.copyFileSync(src, path.join(t.uploadDir, name));
    return `${t.uploadUrl}/${name}`;
  }));
}
