// Installed 3D vehicle packs (server-wide, like the rulebooks):
//   <runtime>/vehicle-packs/library.json          { packs: [InstalledPack] }, in the admin's order (first one wins)
//   <runtime>/vehicle-packs/<id>/<folder>/…       the files of a pack; `folder` is new at each install
//   <runtime>/vehicle-packs.key                   random key of the file addresses, made once per server
// Installing = unzip and check in a temporary folder, move it beside the old version, then write library.json: that one
// atomic write is the switch, so a bad zip, a crash or a file still being downloaded never leaves a broken pack.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RUNTIME_DIR, writeJsonAtomic } from '../../store.ts';
import { APP_VERSION } from '../version.ts';
import { ZipError, extractZip, listZip, safeEntryPath } from '../zip.ts';
import { PACK_FILE, PACK_ID_RE, PACK_TEXTS, checkManifest, issueList, resolveModels } from '../../../shared/vehicle-packs.ts';
import type { PackIssue, PackManifest, TablePacks } from '../../../shared/vehicle-packs.ts';
import { LIMITS, checkPack, fileProblem, isJunk, packFiles, sizeLimit } from './validate.ts';
import type { TableMeta } from '../../../shared/types.ts';

export const PACKS_DIR = path.join(RUNTIME_DIR, 'vehicle-packs');
const LIBRARY = path.join(PACKS_DIR, 'library.json');
const KEY_FILE = path.join(RUNTIME_DIR, 'vehicle-packs.key');
/** Largest zip accepted. */
export const MAX_ZIP = Number(process.env.SR_MAX_VEHICLE_PACK_BYTES) || 400e6;
const tk = (s: string): string => s;
const FOLDER_RE = /^v[0-9a-f]{16}$/;
const TMP_PREFIX = '.tmp-';

/** One entry of library.json. */
export interface InstalledPack {
  id: string;
  folder: string;
  /** In the file addresses: version + start of the content's hash, so new content always has a new address. */
  rev: string;
  /** Tables that may use it: 'all' (but the public demo) or a list of ids. */
  tables: 'all' | string[];
  /** Also usable on the public demo table. */
  demo: boolean;
  installedAt: number;
  /** Bytes on disk. */
  size: number;
  /** Warnings about the files, found when it was installed. */
  warnings: PackIssue[];
}
/** A pack whose files are there. */
export interface LoadedPack {
  entry: InstalledPack;
  manifest: PackManifest;
  /** Warnings about pack.json (the app version may have changed since the install). */
  warnings: PackIssue[];
  /** Files that may be downloaded. */
  files: Set<string>;
  dir: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// library.json
// ---------------------------------------------------------------------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- foreign JSON
function cleanEntry(e: any): InstalledPack | null {
  if (!e || !PACK_ID_RE.test(String(e.id)) || !FOLDER_RE.test(String(e.folder)) || !/^[\w.-]{1,60}$/.test(String(e.rev))) return null;
  return {
    id: e.id,
    folder: e.folder,
    rev: e.rev,
    tables: Array.isArray(e.tables) ? [...new Set<string>(e.tables.map(String))] : 'all',
    demo: e.demo === true,
    installedAt: Number(e.installedAt) || 0,
    size: Number(e.size) || 0,
    warnings: Array.isArray(e.warnings) ? e.warnings.filter((w: PackIssue) => typeof w?.key === 'string') : [],
  };
}
let library: InstalledPack[] | null = null; // this process is the only writer
let libraryRead = false; // library.json was there and readable (or was written since)
/** Installed packs, in order. */
export function readPacks(): InstalledPack[] {
  if (library) return library;
  let list: InstalledPack[] = [];
  try {
    list = (JSON.parse(fs.readFileSync(LIBRARY, 'utf8')).packs as unknown[]).map(cleanEntry).filter((x) => x !== null);
    libraryRead = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[vehicle-packs] library.json unreadable:', (err as Error).message);
  }
  return (library = list);
}
function writePacks(list: InstalledPack[]): void {
  fs.mkdirSync(PACKS_DIR, { recursive: true });
  writeJsonAtomic(LIBRARY, { packs: list });
  library = list;
  libraryRead = true;
  for (const fn of listeners) fn();
}
const listeners: Array<() => void> = [];
/** Called when a pack was installed, moved, removed or given to other tables. */
export const onPacksChange = (fn: () => void): void => void listeners.push(fn);

const folderOf = (e: InstalledPack): string => path.join(PACKS_DIR, e.id, e.folder);
const loaded = new Map<string, LoadedPack>(); // folder -> pack (a folder never changes)
/** A pack with its description, or null when its files are gone. */
export function loadPack(entry: InstalledPack): LoadedPack | null {
  const known = loaded.get(entry.folder);
  if (known) return { ...known, entry };
  const dir = folderOf(entry);
  try {
    const { manifest, issues } = checkManifest(JSON.parse(fs.readFileSync(path.join(dir, PACK_FILE), 'utf8').replace(/^\uFEFF/, '')), { appVersion: APP_VERSION.version });
    if (!manifest) return null;
    const near = (sub: string) => fs.readdirSync(path.join(dir, sub)).map((f) => path.posix.join(sub, f));
    const pack: LoadedPack = { entry, manifest, warnings: issues, files: packFiles(manifest, [...near(''), ...(manifest.parts ? near(path.posix.dirname(manifest.parts)) : [])]), dir };
    loaded.set(entry.folder, pack);
    return pack;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Install, order, remove
// ---------------------------------------------------------------------------------------------------------------------
const rm = (p: string): void => {
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 });
  } catch {}
};
/** Remove what an interrupted install or a locked file left behind (at boot, and after each change). */
export function cleanPacksDir({ boot = false }: { boot?: boolean } = {}): void {
  let dirs: fs.Dirent[] = [];
  try {
    dirs = fs.readdirSync(PACKS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return;
  }
  // Temporary folders: only at boot, another upload may be using one.
  if (boot) for (const d of dirs) if (d.name.startsWith(TMP_PREFIX)) rm(path.join(PACKS_DIR, d.name));
  const packs = readPacks();
  if (!libraryRead) return; // no list, or an unreadable one: never delete packs because of it
  for (const d of dirs) {
    if (!PACK_ID_RE.test(d.name)) continue;
    const current = packs.find((p) => p.id === d.name)?.folder;
    const dir = path.join(PACKS_DIR, d.name);
    try {
      for (const f of fs.readdirSync(dir)) if (FOLDER_RE.test(f) && f !== current) rm(path.join(dir, f));
      if (!current && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
    } catch {}
  }
}

/** What is refused before anything is unzipped: paths, links, types, sizes. Returns the folder the pack sits in ('' or 'x/'). */
function checkZip(zip: string): string {
  const bad = (issue: PackIssue): never => refuse([issue]);
  const files: Array<{ rel: string; size: number }> = [];
  for (const e of listZip(zip, { maxEntries: LIMITS.files * 2 })) {
    const rel = safeEntryPath(e.name);
    if (!rel) throw new ZipError('Forbidden path in the archive: “{path}”', 400, { path: String(e.name).slice(0, 120) });
    if (e.isLink) bad({ level: 'error', key: '“{path}” is a link: links are not allowed', params: { path: rel.slice(0, 120) } });
    if (!e.isDir && !isJunk(rel)) files.push({ rel, size: e.size });
  }
  // The pack's files, or the folder that holds them (« zip this folder »).
  const inFolder = files.map((f) => /^([^/]+\/)pack\.json$/.exec(f.rel)?.[1]).filter((x) => x !== undefined);
  const prefix = files.some((f) => f.rel === PACK_FILE) || inFolder.length !== 1 ? '' : inFolder[0];
  const seen = new Set<string>();
  let total = 0;
  for (const f of files) {
    if (!f.rel.startsWith(prefix)) bad({ level: 'error', key: tk('“{path}” is outside the pack’s folder'), params: { path: f.rel.slice(0, 120) } });
    const rel = f.rel.slice(prefix.length);
    const problem = fileProblem(rel);
    if (problem) bad(problem);
    if (seen.has(rel.toLowerCase())) bad({ level: 'error', key: '“{path}” is there twice (small and capital letters count as the same)', params: { path: rel } });
    seen.add(rel.toLowerCase());
    if (f.size > sizeLimit(rel)) bad({ level: 'error', key: '“{path}” is too large ({mb} MB, {max} max)', params: { path: rel, mb: Math.ceil(f.size / 1e6), max: sizeLimit(rel) / 1e6 } });
    total += f.size;
  }
  if (files.length > LIMITS.files) bad({ level: 'error', key: 'Too many files ({max} max)', params: { max: LIMITS.files } });
  if (total > LIMITS.total) bad({ level: 'error', key: 'The pack is too large ({mb} MB unzipped, {max} max)', params: { mb: Math.ceil(total / 1e6), max: LIMITS.total / 1e6 } });
  if (!seen.has(PACK_FILE)) bad({ level: 'error', key: 'There is no pack.json' });
  return prefix;
}
function refuse(errors: PackIssue[]): never {
  const more = errors.length - 3;
  if (more > 0) throw new ZipError(tk('Pack refused: {problems} (and {n} more)'), 400, { problems: issueList(errors), n: more });
  throw new ZipError(tk('Pack refused: {problems}'), 400, { problems: issueList(errors) });
}

/** A new temporary folder in the packs folder (same disk: the final move is a rename). */
export function packTmpDir(): string {
  const dir = path.join(PACKS_DIR, TMP_PREFIX + crypto.randomBytes(6).toString('hex'));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Install the pack of `zip`, a file in `tmp` (packTmpDir(), removed by the caller). A pack with the same id is replaced
 * and keeps its place and its tables; a new one goes last, for every table but the demo. Throws a ZipError
 * (translatable) and changes nothing when the pack is refused.
 */
export async function installPack(zip: string, tmp: string): Promise<{ entry: InstalledPack; manifest: PackManifest; replaced: string | null }> {
  const prefix = checkZip(zip);
  const staging = path.join(tmp, 'pack');
  await extractZip(zip, staging, { maxTotal: LIMITS.total, map: (rel, e) => (isJunk(rel) || e.isDir ? null : rel.slice(prefix.length)) });
  const report = await checkPack(staging, { appVersion: APP_VERSION.version });
  const m = report.manifest;
  if (!m) return refuse(report.issues.filter((x) => x.level === 'error'));

  const folder = 'v' + crypto.randomBytes(8).toString('hex');
  fs.mkdirSync(path.join(PACKS_DIR, m.id), { recursive: true });
  fs.renameSync(staging, path.join(PACKS_DIR, m.id, folder));
  const list = readPacks();
  const old = list.find((p) => p.id === m.id);
  const replaced = old ? loadPack(old)?.manifest.version ?? '?' : null;
  const entry: InstalledPack = {
    id: m.id, folder, rev: `${m.version}-${report.hash.slice(0, 10)}`, tables: old?.tables ?? 'all', demo: old?.demo ?? false,
    installedAt: Date.now(), size: report.bytes, warnings: report.fileWarnings,
  };
  writePacks(old ? list.map((p) => (p === old ? entry : p)) : [...list, entry]);
  if (old) loaded.delete(old.folder);
  cleanPacksDir();
  return { entry, manifest: m, replaced };
}

export function updatePack(id: string, patch: Partial<Pick<InstalledPack, 'tables' | 'demo'>>): void {
  writePacks(readPacks().map((p) => (p.id === id ? { ...p, ...patch } : p)));
}
/** New order: ids not named keep their place after the others. */
export function orderPacks(ids: string[]): void {
  const rank = (p: InstalledPack) => (ids.includes(p.id) ? ids.indexOf(p.id) : ids.length);
  writePacks([...readPacks()].sort((a, b) => rank(a) - rank(b)));
}
export function removePack(id: string): void {
  const old = readPacks().find((p) => p.id === id);
  writePacks(readPacks().filter((p) => p.id !== id));
  if (!old) return;
  loaded.delete(old.folder);
  rm(path.join(PACKS_DIR, id));
}

// ---------------------------------------------------------------------------------------------------------------------
// Access and file addresses
// ---------------------------------------------------------------------------------------------------------------------
/** May this table use the pack? The public demo table: only when the admin said so. */
export const packAllowed = (p: InstalledPack, table: Pick<TableMeta, 'id' | 'demo'>): boolean => (table.demo ? p.demo : p.tables === 'all' || p.tables.includes(table.id));

let serverKey: Buffer | null = null;
function packKey(): Buffer {
  if (serverKey) return serverKey;
  try {
    const hex = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(hex)) return (serverKey = Buffer.from(hex, 'hex'));
  } catch {}
  serverKey = crypto.randomBytes(32);
  try {
    fs.writeFileSync(KEY_FILE, serverKey.toString('hex'), { mode: 0o600 });
  } catch (err) {
    console.error('[vehicle-packs] key not saved (file addresses change at the next start):', (err as Error).message);
  }
  return serverKey;
}
/** Key in the addresses of one pack: someone who may use a pack cannot guess the address of another one. */
const keyOf = (id: string): string => crypto.createHmac('sha256', packKey()).update(`vehicle-pack:${id}`).digest('base64url').slice(0, 32);

/** What a table gets: the packs it may use and the models that win. */
export function tablePacks(table: Pick<TableMeta, 'id' | 'demo'>): TablePacks {
  const packs = readPacks().filter((p) => packAllowed(p, table)).map(loadPack).filter((p) => p !== null);
  return {
    packs: packs.map(({ entry, manifest: m, files }) => {
      const texts = PACK_TEXTS.filter((f) => files.has(f));
      return {
        id: m.id, name: m.name, version: m.version, ...(m.author ? { author: m.author } : {}), ...(m.licence ? { licence: m.licence } : {}),
        base: `/api/vehicle-packs/file/${keyOf(m.id)}/${m.id}/${entry.rev}/`, ...(m.parts ? { parts: m.parts } : {}), ...(texts.length ? { texts } : {}),
      };
    }),
    models: resolveModels(packs.map((p) => p.manifest)),
  };
}

/** A .json file of an installed pack, or null. */
export function packJson(id: string, rel: string): unknown {
  const entry = readPacks().find((p) => p.id === id);
  const pack = entry && loadPack(entry);
  if (!pack?.files.has(rel)) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(pack.dir, rel), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/** The file behind an address, or null whatever is wrong with it. */
export function packFile(key: string, id: string, rev: string, rel: string): { dir: string; rel: string } | null {
  const want = Buffer.from(keyOf(id));
  const got = Buffer.from(key);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  const entry = readPacks().find((p) => p.id === id && p.rev === rev);
  const pack = entry && loadPack(entry);
  if (!pack || !pack.files.has(rel)) return null;
  return { dir: pack.dir, rel };
}
