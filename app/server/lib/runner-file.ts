// Runner files: a character with everything this app keeps (items, implants, vehicles, contacts, SINs, magic, history, run
// log, Chummer file…), its bound spirits and the uploaded images it shows (portrait, images in its notes), in one JSON file
// to move a runner between tables and servers. Export: GET /api/actors/:id/runner (GM, or the runner's player: no GM notes).
// Import: the client uploads the embedded files (/api/upload), rewrites their URLs, then sends `actor/import` (GM).
import fs from 'node:fs';
import path from 'node:path';
import type { Actor, TableState } from '../../shared/types.ts';

export const RUNNER_FORMAT = 'shadowrun-table/runner';
export const RUNNER_VERSION = 1;
/** Embedded files, all together (bytes before base64). The import uploads them one by one (`/api/upload`, 80 MB each). */
export const RUNNER_FILES_MAX = 100 * 1024 * 1024;

export interface RunnerFile {
  format: typeof RUNNER_FORMAT;
  version: number;
  exportedAt: number;
  /** Where it comes from (shown on import). */
  from: { table: string };
  actor: Actor;
  /** Bound spirits of the runner (`spirit.summonerId` = the runner's id in this file). */
  spirits: Actor[];
  /** Uploaded files the runner shows, by the URL written in `actor` / `spirits`: file name + base64 bytes. */
  files: Record<string, { name: string; data: string }>;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * What only makes sense on this table is dropped: spells sustained on / by others, the run log's links to this campaign's
 * quests and sessions (titles, dates and rewards stay). `gm`: the GM's export keeps the GM notes.
 */
export function portableActor(src: Actor, gm: boolean): Actor {
  const a = clone(src);
  if (!gm) delete a.gmNotes;
  delete a.runnerLink; // a link belongs to the table's copy (11-shared-runners)
  if (a.magic) {
    delete a.magic.sustaining;
    delete a.magic.spellEffects;
  }
  a.runs = (a.runs || []).map((r) => ({ ...r, questId: '', sessionId: '' }));
  return a;
}

/** Upload URLs of this table (not another's: `/t/x/uploads/…` holds the legacy `/uploads/…`) found in any text of the runner (portrait, images in notes / bio / history). */
export function uploadRefs(data: unknown, uploadUrl: string): string[] {
  const esc = uploadUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![\\w-])${esc}/[^\\s"'()<>\\\\]+`, 'g');
  return [...new Set(JSON.stringify(data).match(re) || [])];
}

/** The runner file of `actor` (its bound spirits and the files it shows); fails when the files are too big. */
export function buildRunnerFile(
  state: TableState,
  actor: Actor,
  opts: { gm: boolean; table: string; uploadUrl: string; uploadDir: string; now: number },
): RunnerFile {
  const a = portableActor(actor, opts.gm);
  const spirits = Object.values(state.actors || {})
    .filter((s) => s?.spirit?.summonerId === actor.id && s.spirit.bound)
    .map((s) => portableActor(s, opts.gm));
  const files: RunnerFile['files'] = {};
  let total = 0;
  for (const url of uploadRefs({ a, spirits }, opts.uploadUrl)) {
    const name = path.basename(decodeURIComponent(url.slice(opts.uploadUrl.length + 1)));
    const p = path.join(opts.uploadDir, name);
    if (!name || name.startsWith('.') || !fs.existsSync(p)) continue; // a missing file: the URL stays, broken as before
    const buf = fs.readFileSync(p);
    total += buf.length;
    if (total > RUNNER_FILES_MAX) throw Object.assign(new Error('files'), { code: 'TOO_BIG' });
    files[url] = { name: name.replace(/^[a-z0-9]+-/, ''), data: buf.toString('base64') };
  }
  return { format: RUNNER_FORMAT, version: RUNNER_VERSION, exportedAt: opts.now, from: { table: opts.table }, actor: a, spirits, files };
}
