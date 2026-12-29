// Checks a 3D vehicle pack in a folder: the same ones for an upload (store.ts) and for `tools/vehicle-pack.ts`. Packs
// may come from strangers: only known file types, no link, no path that could leave the folder, real .glb and .webp
// files, models that load nothing from elsewhere, size limits. Nothing here knows where packs are installed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { I18nParams } from '../../../shared/types.ts';
import { readCabin } from '../../../shared/interiors.ts';
import { readPlaces } from '../../../shared/mount-places.ts';
import { CHECKSUMS_FILE, PACK_FILE, PACK_TEXTS, VEHICLE_FILES, checkManifest, packExt, packPath } from '../../../shared/vehicle-packs.ts';
import type { PackIssue, PackManifest } from '../../../shared/vehicle-packs.ts';

const MB = 1e6;
export const LIMITS = {
  /** Files in a pack. */
  files: 5000,
  /** All files, unzipped. */
  total: 800 * MB,
  /** One file of each type. */
  size: { '.glb': 60 * MB, '.webp': 8 * MB, '.json': 4 * MB, text: 0.5 * MB } as Record<string, number>,
  /** JSON part of a .glb. */
  glbJson: 16 * MB,
  /** Side of a picture, in pixels. */
  picture: 4096,
  /** A model above these gets a warning. */
  warnBytes: 10 * MB,
  warnTriangles: 300_000,
};
const MAX_ISSUES = 200;

const tk = (s: string): string => s;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Files systems add by themselves: never read, never copied. */
export const isJunk = (rel: string): boolean => /(?:^|\/)(?:__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(?:\/|$)/i.test(rel);
/** Why a file has no place in a pack, or null: checked on names only (before unzipping, too). */
export function fileProblem(rel: string): PackIssue | null {
  if (!PACK_TEXTS.includes(rel)) {
    if (!packPath(rel)) return { level: 'error', key: tk('Bad file name “{path}” (letters, digits, “.”, “_” and “-” only, 3 folders deep at most)'), params: { path: rel.slice(0, 120) } };
    if (!['.glb', '.webp', '.json'].includes(packExt(rel))) return { level: 'error', key: tk('“{path}”: this type of file is not allowed (only .glb, .webp, .json and the credits)'), params: { path: rel } };
  }
  return null;
}
export const sizeLimit = (rel: string): number => LIMITS.size[packExt(rel)] ?? LIMITS.size.text;

export interface PackFile {
  /** Path in the pack. */
  rel: string;
  file: string;
  size: number;
  sha256: string;
}
export interface PackReport {
  /** null when there are errors. */
  manifest: PackManifest | null;
  issues: PackIssue[];
  /** Warnings about the files (those about pack.json alone are found again by checkManifest). */
  fileWarnings: PackIssue[];
  /** Every file but the checksums, sorted. */
  files: PackFile[];
  bytes: number;
  /** Changes with the content of the pack, whatever its version says. */
  hash: string;
  models: Array<{ id: string; bytes: number; triangles: number }>;
}

/** The files of a pack that may be downloaded: those pack.json names, the models beside the parts file, the texts. */
export function packFiles(m: PackManifest, all: Iterable<string>): Set<string> {
  const out = new Set<string>([PACK_FILE]);
  if (m.parts) out.add(m.parts);
  for (const v of m.vehicles) for (const f of Object.keys(VEHICLE_FILES) as Array<keyof typeof VEHICLE_FILES>) if (v[f]) out.add(v[f]);
  const partsDir = m.parts ? path.posix.dirname(m.parts) : null;
  for (const rel of all) if (PACK_TEXTS.includes(rel) || (partsDir !== null && packExt(rel) === '.glb' && path.posix.dirname(rel) === partsDir)) out.add(rel);
  return out;
}

/** Every file under dir (junk left out) and the entries that are neither files nor folders. */
function listFiles(dir: string): { files: Array<{ rel: string; file: string }>; links: string[] } {
  const files: Array<{ rel: string; file: string }> = [];
  const links: string[] = [];
  const walk = (base: string) => {
    for (const d of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
      const rel = base ? `${base}/${d.name}` : d.name;
      if (isJunk(rel)) continue;
      if (d.isDirectory()) walk(rel);
      else if (d.isFile()) files.push({ rel, file: path.join(dir, rel) });
      else links.push(rel);
      if (files.length + links.length > LIMITS.files) return;
    }
  };
  walk('');
  files.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  return { files, links };
}

function readPart(fd: number, pos: number, len: number): Buffer {
  const buf = Buffer.alloc(len);
  let off = 0;
  while (off < len) {
    const n = fs.readSync(fd, buf, off, len - off, pos + off);
    if (!n) break;
    off += n;
  }
  return buf.subarray(0, off);
}

type Problem = { key: string; params?: I18nParams };
/** Read a .glb's header and description (never the whole file). */
export function checkGlb(file: string): { triangles: number; problem: Problem | null } {
  const bad = (key: string, params?: I18nParams) => ({ triangles: 0, problem: { key, ...(params ? { params } : {}) } });
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const head = readPart(fd, 0, 20);
    if (head.length < 20 || head.toString('latin1', 0, 4) !== 'glTF') return bad(tk('not a .glb file'));
    if (head.readUInt32LE(4) !== 2) return bad(tk('only version 2 of the .glb format is supported'));
    if (head.readUInt32LE(8) !== size) return bad(tk('damaged file (its length is wrong)'));
    const jsonLen = head.readUInt32LE(12);
    if (head.readUInt32LE(16) !== 0x4e4f534a || 20 + jsonLen > size) return bad(tk('damaged file (no description)'));
    if (jsonLen > LIMITS.glbJson) return bad(tk('its description is too large'));
    for (let pos = 20 + jsonLen; pos < size; ) {
      const h = readPart(fd, pos, 8);
      if (h.length < 8 || pos + 8 + h.readUInt32LE(0) > size) return bad(tk('damaged file (cut short)'));
      pos += 8 + h.readUInt32LE(0);
    }
    let g: unknown;
    try {
      g = JSON.parse(readPart(fd, 20, jsonLen).toString('utf8'));
    } catch {
      return bad(tk('damaged file (unreadable description)'));
    }
    if (!isObj(g) || !isObj(g.asset) || !/^2\./.test(String(g.asset.version))) return bad(tk('damaged file (unreadable description)'));
    // Nothing may be loaded from elsewhere: every « uri », extensions included, holds its data.
    const todo: unknown[] = [g];
    while (todo.length) {
      const o = todo.pop();
      if (!o || typeof o !== 'object') continue;
      for (const [k, v] of Object.entries(o)) {
        if (k.toLowerCase() === 'uri' && !(typeof v === 'string' && /^data:/i.test(v))) return bad(tk('it points to another file ({uri}): put everything in the .glb'), { uri: String(v).slice(0, 80) });
        if (v && typeof v === 'object') todo.push(v);
      }
    }
    const arr = (v: unknown): Array<Record<string, unknown> | undefined> => (Array.isArray(v) ? v.map((x) => (isObj(x) ? x : undefined)) : []);
    const accessors = arr(g.accessors);
    const count = (i: unknown): number => Number(typeof i === 'number' ? accessors[i]?.count : 0) || 0;
    const perMesh = arr(g.meshes).map((m) =>
      arr(m?.primitives).reduce((sum, p) => {
        const n = count(p?.indices) || count(isObj(p?.attributes) ? p.attributes.POSITION : undefined);
        const mode = p?.mode ?? 4;
        return sum + (mode === 4 ? Math.floor(n / 3) : mode === 5 || mode === 6 ? Math.max(0, n - 2) : 0);
      }, 0));
    if (!perMesh.length) return bad(tk('there is nothing to show in it'));
    // A mesh used by several nodes (wheels) is drawn once for each.
    const triangles = arr(g.nodes).reduce((sum, n) => sum + (typeof n?.mesh === 'number' ? perMesh[n.mesh] || 0 : 0), 0);
    return { triangles, problem: null };
  } finally {
    fs.closeSync(fd);
  }
}

/** Signature and size of a .webp picture. */
export function checkWebp(file: string): Problem | null {
  const fd = fs.openSync(file, 'r');
  try {
    const h = readPart(fd, 0, 30);
    const size = fs.fstatSync(fd).size;
    if (h.length < 30 || h.toString('latin1', 0, 4) !== 'RIFF' || h.toString('latin1', 8, 12) !== 'WEBP') return { key: tk('not a .webp picture') };
    if (h.readUInt32LE(4) + 8 > size) return { key: tk('damaged file (cut short)') };
    const kind = h.toString('latin1', 12, 16);
    let w = 0;
    let hgt = 0;
    if (kind === 'VP8X') (w = h.readUIntLE(24, 3) + 1), (hgt = h.readUIntLE(27, 3) + 1);
    else if (kind === 'VP8L' && h[20] === 0x2f) {
      const bits = h.readUInt32LE(21);
      (w = (bits & 0x3fff) + 1), (hgt = ((bits >>> 14) & 0x3fff) + 1);
    } else if (kind === 'VP8 ' && h.readUIntBE(23, 3) === 0x9d012a) (w = h.readUInt16LE(26) & 0x3fff), (hgt = h.readUInt16LE(28) & 0x3fff);
    if (!w || !hgt) return { key: tk('not a .webp picture') };
    if (w > LIMITS.picture || hgt > LIMITS.picture) return { key: tk('picture too large ({w} × {h} pixels, {max} max)'), params: { w, h: hgt, max: LIMITS.picture } };
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function readJsonFile(file: string): { value?: unknown; error?: string } {
  try {
    return { value: JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) };
  } catch (err) {
    return { error: (err as Error).message.slice(0, 160) };
  }
}
async function sha256(file: string): Promise<string> {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/**
 * Check the pack in `dir`. `checksums: false` (tool, `build`): the checksums file, about to be written again, is ignored.
 */
export async function checkPack(dir: string, { appVersion = '', checksums = true }: { appVersion?: string; checksums?: boolean } = {}): Promise<PackReport> {
  const report: PackReport = { manifest: null, issues: [], fileWarnings: [], files: [], bytes: 0, hash: '', models: [] };
  const err = (key: string, params?: I18nParams) => {
    if (report.issues.length < MAX_ISSUES) report.issues.push({ level: 'error', key, ...(params ? { params } : {}) });
  };
  const warn = (key: string, params?: I18nParams) => {
    if (report.fileWarnings.length < MAX_ISSUES) report.fileWarnings.push({ level: 'warning', key, ...(params ? { params } : {}) });
  };
  const failed = () => report.issues.some((x) => x.level === 'error');
  const done = () => {
    if (failed()) report.manifest = null;
    report.issues.push(...report.fileWarnings);
    return report;
  };

  // Names, types and sizes first: nothing is opened before.
  const { files, links } = listFiles(dir);
  for (const rel of links) err(tk('“{path}” is a link: links are not allowed'), { path: rel.slice(0, 120) });
  if (files.length > LIMITS.files) return err(tk('Too many files ({max} max)'), { max: LIMITS.files }), done();
  const seen = new Set<string>();
  for (const { rel, file } of files) {
    const problem = fileProblem(rel);
    if (problem) {
      err(problem.key, problem.params);
      continue;
    }
    if (seen.has(rel.toLowerCase())) err(tk('“{path}” is there twice (small and capital letters count as the same)'), { path: rel });
    seen.add(rel.toLowerCase());
    const size = fs.statSync(file).size;
    if (size > sizeLimit(rel)) err(tk('“{path}” is too large ({mb} MB, {max} max)'), { path: rel, mb: Math.ceil(size / MB), max: sizeLimit(rel) / MB });
    report.bytes += size;
    if (rel !== CHECKSUMS_FILE) report.files.push({ rel, file, size, sha256: '' });
  }
  if (report.bytes > LIMITS.total) err(tk('The pack is too large ({mb} MB unzipped, {max} max)'), { mb: Math.ceil(report.bytes / MB), max: LIMITS.total / MB });
  if (!files.some((f) => f.rel === PACK_FILE)) err(tk('There is no pack.json'));
  if (failed()) return done();

  const byRel = new Map(report.files.map((f) => [f.rel, f]));
  const raw = readJsonFile(path.join(dir, PACK_FILE));
  if (raw.error) return err(tk('“{path}” is not valid JSON: {error}'), { path: PACK_FILE, error: raw.error }), done();
  const checked = checkManifest(raw.value, { appVersion });
  report.issues.push(...checked.issues);
  report.manifest = checked.manifest;

  for (const f of report.files) f.sha256 = await sha256(f.file);
  report.hash = crypto.createHash('sha256').update(report.files.map((f) => `${f.rel}:${f.sha256}`).join('\n')).digest('hex');
  if (checksums && files.some((f) => f.rel === CHECKSUMS_FILE)) {
    const sums = readJsonFile(path.join(dir, CHECKSUMS_FILE)).value;
    if (!isObj(sums) || sums.algorithm !== 'sha256' || !isObj(sums.files)) err(tk('checksums.json is unreadable'));
    else {
      for (const f of report.files) {
        if (!Object.hasOwn(sums.files, f.rel)) err(tk('“{path}” is not in checksums.json: build the pack again'), { path: f.rel });
        else if (String(sums.files[f.rel]).toLowerCase() !== f.sha256) err(tk('“{path}” does not match its checksum: damaged, or changed since the pack was built'), { path: f.rel });
      }
      for (const rel of Object.keys(sums.files)) if (!byRel.has(rel)) err(tk('“{path}” is missing (it is in checksums.json)'), { path: rel.slice(0, 120) });
    }
  }

  // Every file, whether pack.json names it or not.
  const triangles = new Map<string, number>();
  const json = new Map<string, Record<string, unknown>>();
  for (const f of report.files) {
    const ext = packExt(f.rel);
    if (ext === '.glb') {
      const r = checkGlb(f.file);
      if (r.problem) err(tk('“{path}”: {problem}'), { path: f.rel, problem: { t: r.problem.key, ...(r.problem.params ? { params: r.problem.params } : {}) } });
      triangles.set(f.rel, r.triangles);
      if (f.size > LIMITS.warnBytes) warn(tk('“{path}” is heavy ({mb} MB): slow to load on a phone'), { path: f.rel, mb: Math.round(f.size / MB) });
      if (r.triangles > LIMITS.warnTriangles) warn(tk('“{path}” has {n} triangles: slow to draw on a phone'), { path: f.rel, n: r.triangles });
    } else if (ext === '.webp') {
      const p = checkWebp(f.file);
      if (p) err(tk('“{path}”: {problem}'), { path: f.rel, problem: { t: p.key, ...(p.params ? { params: p.params } : {}) } });
    } else if (ext === '.json' && f.rel !== PACK_FILE) {
      const r = readJsonFile(f.file);
      if (r.error) err(tk('“{path}” is not valid JSON: {error}'), { path: f.rel, error: r.error });
      else if (!isObj(r.value)) err(tk('“{path}” must hold an object'), { path: f.rel });
      else json.set(f.rel, r.value);
    }
  }

  const m = checked.manifest;
  if (m) {
    const need = (rel: string | undefined, where: string) => {
      if (rel && !byRel.has(rel)) err(tk('{where}: “{path}” is not in the pack'), { where, path: rel });
    };
    need(m.parts, PACK_FILE);
    for (const v of m.vehicles) {
      for (const f of Object.keys(VEHICLE_FILES) as Array<keyof typeof VEHICLE_FILES>) need(v[f], v.id);
      if (v.cabin && json.has(v.cabin) && !readCabin(json.get(v.cabin))) err(tk('“{path}” does not describe a cabin'), { path: v.cabin });
      if (v.mounts && json.has(v.mounts) && !readPlaces(json.get(v.mounts))) err(tk('“{path}” does not list places for weapon mounts'), { path: v.mounts });
      report.models.push({ id: v.id, bytes: byRel.get(v.model)?.size || 0, triangles: triangles.get(v.model) || 0 });
    }
    if (m.parts && json.has(m.parts)) {
      const dirOf = path.posix.dirname(m.parts);
      for (const part of Object.keys(json.get(m.parts)!)) {
        const rel = path.posix.join(dirOf, `${part}.glb`);
        if (!byRel.has(rel)) warn(tk('{where}: “{path}” is not in the pack'), { where: m.parts, path: rel.slice(0, 120) });
      }
    }
    const used = packFiles(m, byRel.keys());
    const unused = report.files.filter((f) => !used.has(f.rel)).map((f) => f.rel);
    if (unused.length) warn(tk('Files that pack.json does not name are not used: {files}'), { files: unused.slice(0, 5).join(', ') + (unused.length > 5 ? '…' : '') });
  }
  return done();
}
