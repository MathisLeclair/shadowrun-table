// Quest packs (docs/modules/quest-packs.md): quests with their acts, handouts, threads, news, NPCs, maps, Matrix hosts,
// campaign docs and the uploaded files they show, in one JSON file (`<name>.quest.json`). Export: POST /api/questpacks/export (GM).
// Import: the client uploads the embedded files (/api/upload), rewrites their URLs, then sends `questpack/import`; a pack
// of the built-in library (data/quests/*.quest.json) is imported by the server itself (`questpack/importLibrary`).
// This file: building a pack from a table, reading/checking a pack, the library. The id remapping lives in 71-questpacks.
import fs from 'node:fs';
import path from 'node:path';
import type {
  Actor, CampaignAct, CampaignThread, GameMap, Handout, Host, Lang, NewsItem, Quest, QuestPack, QuestPackCounts, QuestPackListing, QuestPackMeta,
  TableState, Template,
} from '../../shared/types.ts';

export const QUEST_FORMAT = 'shadowrun-table/quest';
export const QUEST_VERSION = 1;
/** Embedded files, all together (bytes before base64). */
export const QUEST_FILES_MAX = 150 * 1024 * 1024;
/** What one pack may hold (checked on import). */
export const QUEST_LIMITS = { acts: 20, quests: 50, handouts: 200, threads: 100, news: 100, templates: 200, actors: 200, maps: 30, hosts: 100, docs: 50, docBytes: 500000 };

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);

/** Meta of a pack, sanitized (foreign JSON or the GM's export form). */
export function cleanMeta(raw: unknown, fallbackLang: Lang = 'en'): QuestPackMeta {
  const m = isObj(raw) ? raw : {};
  return {
    kind: m.kind === 'campaign' ? 'campaign' : 'run',
    title: str(m.title, 120).trim() || 'Untitled quest pack',
    summary: str(m.summary, 4000),
    author: str(m.author, 120).trim(),
    license: str(m.license, 120).trim(),
    source: str(m.source, 300).trim(),
    lang: m.lang === 'fr' || m.lang === 'en' ? m.lang : fallbackLang,
    tags: Array.isArray(m.tags) ? [...new Set(m.tags.map((x) => str(x, 40).trim()).filter(Boolean))].slice(0, 12) : [],
    players: str(m.players, 120).trim(),
    rewards: str(m.rewards, 200).trim(),
  };
}

/** A parsed file is a quest pack this version can read (throws a translatable key otherwise). */
export function checkPack(raw: unknown): QuestPack {
  if (!isObj(raw) || raw.format !== QUEST_FORMAT) throw Object.assign(new Error('Not a quest pack (.quest.json)'), { key: 'Not a quest pack (.quest.json)' });
  if (Number(raw.version) > QUEST_VERSION) throw Object.assign(new Error('This quest pack was made by a newer version of the app'), { key: 'This quest pack was made by a newer version of the app' });
  const list = <T>(k: string): T[] => (Array.isArray(raw[k]) ? (raw[k] as unknown[]).filter(isObj) : []) as T[];
  return {
    format: QUEST_FORMAT,
    version: Number(raw.version) || QUEST_VERSION,
    exportedAt: Number(raw.exportedAt) || 0,
    meta: cleanMeta(raw.meta),
    acts: list<CampaignAct>('acts'),
    quests: list<Quest>('quests'),
    handouts: list<Handout>('handouts'),
    threads: list<CampaignThread>('threads'),
    news: list<NewsItem>('news'),
    templates: list<Template>('templates'),
    actors: list<Actor>('actors'),
    maps: list<GameMap>('maps'),
    hosts: list<Host>('hosts'),
    docs: list<{ name: string; text: string }>('docs'),
    files: isObj(raw.files) ? (raw.files as QuestPack['files']) : {},
  };
}

/** What a pack holds (library cards, import preview). */
export function packCounts(p: Pick<QuestPack, 'acts' | 'quests' | 'handouts' | 'templates' | 'actors' | 'maps' | 'hosts' | 'docs' | 'files'>): QuestPackCounts {
  return {
    acts: p.acts.length,
    quests: p.quests.length,
    handouts: p.handouts.length,
    npcs: p.templates.length + p.actors.length,
    maps: p.maps.length,
    hosts: (p.hosts || []).length,
    docs: p.docs.length,
    files: Object.keys(p.files || {}).length,
  };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------
export interface ExportSelection {
  /** The whole campaign: every act, quest, handout, thread, news item and Matrix host (the other lists are ignored). */
  whole?: boolean;
  /** Acts exported with all their quests. */
  actIds?: string[];
  /** Quests on their own (added to those of `actIds`). */
  questIds?: string[];
  handoutIds?: string[];
  threadIds?: string[];
  /** Matrix hosts on top of those linked to the quests' maps (always exported). */
  hostIds?: string[];
  meta?: unknown;
}
export interface ExportOptions {
  docsDir: string;
  now: number;
  lang: Lang;
  /** Title of a whole-campaign pack when the GM gives none. */
  campaignName?: string;
  /** URL prefixes of this table's own files (uploads, imported assets): those files are embedded. */
  filePrefixes: string[];
  /** Local file behind one of those URLs (store.ts localFileForUrl). */
  fileFor: (url: string) => string | null;
}

/** An NPC actor as a pack carries it: nothing that only makes sense on this table. */
function portableNpc(src: Actor): Actor {
  const a = clone(src);
  for (const k of ['runnerId', 'runnerSync', 'runnerLink', 'history', 'runs', 'sins', 'lifestyles'] as const) delete (a as unknown as Record<string, unknown>)[k];
  if (a.magic) {
    delete a.magic.sustaining;
    delete a.magic.spellEffects;
  }
  for (const v of a.vehicles || []) delete v.interiorMapId;
  return a;
}

/** A map as a pack carries it: no fog memory, no links to this table's homes, vehicles, library or Foundry world. */
function portableMap(src: GameMap, keepActor: (id: string) => boolean): GameMap {
  const m = clone(src);
  m.explored = {};
  delete m.visible;
  delete m.home;
  delete m.interior;
  delete m.library;
  delete m.foundry;
  m.tokens = (m.tokens || []).filter((tk) => !tk.actorId || keepActor(tk.actorId));
  return m;
}

/**
 * A host as a pack carries it, before the runners came: hidden, calm, only its Patrol IC running, nothing damaged,
 * nobody spotted, no data bomb left by a decker. What the GM set stays (ratings, files, devices, offline, on / off).
 * Links that `mapId` / `templateId` don't know (map or spider not in the pack) are cut; the import passes the new ids.
 */
export function freshHost(src: Host, mapId: (id: string) => string | undefined, templateId: (id: string) => string | undefined): Host {
  const h = clone(src);
  h.alert = 'none';
  h.visible = false;
  h.perceivedBy = [];
  h.spotted = [];
  delete h.known;
  const list = <T>(v: T[]): T[] => (Array.isArray(v) ? v.filter(isObj) : []) as T[];
  h.ic = list(h.ic).map((ic) => ({ ...ic, active: ic.type === 'patrol', damage: 0, detected: false, crashed: false }));
  h.files = list(h.files).map((f) => ({ ...f, bomb: f.bombBy ? 0 : f.bomb, bombBy: null, edited: false }));
  h.devices = list(h.devices).map((d) => {
    const map = d.link ? mapId(d.link.mapId) : undefined;
    return { ...d, damage: 0, formatted: false, bricked: false, controlledBy: null, link: d.link && map ? { ...d.link, mapId: map } : null };
  });
  h.spider = (h.spider && templateId(h.spider)) || null;
  h.spiderAlert = (h.spiderAlert && templateId(h.spiderAlert)) || null;
  return h;
}

/** Lights and camera zones cut by a bricked / formatted device work again on the pack's maps, like the device. */
function repairLinked(maps: GameMap[], host: Host): void {
  for (const d of host.devices || []) {
    if (!d.link || d.offline || (!d.bricked && !d.formatted)) continue;
    const { mapId, kind, targetId } = d.link;
    const map = maps.find((m) => m.id === mapId);
    const light = kind === 'light' && map?.lights?.find((l) => l.id === targetId);
    if (light) light.on = d.on !== false;
    const zone = kind === 'camera' && map?.regions?.find((r) => r.id === targetId);
    if (zone) zone.cams = d.on !== false ? 'on' : 'off';
  }
}

/** Build the pack of the chosen quests (and the handouts / threads / hosts ticked with them). Throws { code: 'TOO_BIG' }. */
export function buildQuestPack(state: TableState, sel: ExportSelection, opts: ExportOptions): QuestPack {
  const c = state.campaign;
  // The unit is the act: a chosen act brings all its quests; the whole campaign brings everything.
  const chosenActs = new Set(sel.whole ? c.acts.map((a) => a.id) : sel.actIds || []);
  const wanted = new Set([...(sel.questIds || []), ...c.quests.filter((q) => sel.whole || chosenActs.has(q.actId)).map((q) => q.id)]);
  const quests = c.quests.filter((q) => wanted.has(q.id)).map((q) => clone(q));
  if (!quests.length) throw Object.assign(new Error('Choose at least one quest'), { code: 'EMPTY' });
  const actIds = new Set(quests.map((q) => q.actId));
  const acts = c.acts.filter((a) => actIds.has(a.id) || (sel.whole && chosenActs.has(a.id))).map((a) => clone(a));
  const handoutIds = new Set(sel.whole ? c.handouts.map((h) => h.id) : sel.handoutIds || []);
  const threadIds = new Set(sel.whole ? c.threads.map((t) => t.id) : sel.threadIds || []);
  const handouts = c.handouts.filter((h) => handoutIds.has(h.id)).map((h) => ({ ...clone(h), revealedTo: [] as string[], revealedAt: undefined }));
  const threads = c.threads.filter((t) => threadIds.has(t.id)).map((t) => clone(t));
  const news = (c.news || []).filter((n) => wanted.has(n.questId)).map((n) => ({ ...clone(n), revealedTo: [] as string[], revealedAt: undefined, actorIds: [], sessionId: '' }));

  const templates = new Map<string, Template>();
  const actors = new Map<string, Actor>();
  const isNpc = (id: string) => {
    const a = state.actors[id];
    return !!a && a.type === 'npc' && !a.spirit;
  };
  const addActor = (id: string) => {
    if (actors.has(id) || !isNpc(id)) return;
    const a = state.actors[id];
    actors.set(id, portableNpc(a));
    if (a.templateId && state.bestiary[a.templateId]) templates.set(a.templateId, clone(state.bestiary[a.templateId]));
  };
  const mapIds = new Set<string>();
  for (const q of quests) {
    for (const id of q.npcs) {
      if (state.bestiary[id]) templates.set(id, clone(state.bestiary[id]));
      else addActor(id);
    }
    for (const id of q.maps) {
      const m = state.maps[id];
      if (m && !m.home && !m.interior) mapIds.add(id);
    }
  }
  const maps: GameMap[] = [];
  for (const id of mapIds) {
    const src = state.maps[id];
    for (const tk of src.tokens || []) if (tk.actorId) addActor(tk.actorId);
    maps.push(portableMap(src, (aid) => actors.has(aid)));
  }
  // Matrix hosts: linked to one of the maps (doors, lights, cameras), or ticked; their spiders come along.
  const hostIds = new Set(sel.hostIds || []);
  const hosts: Host[] = [];
  for (const h of Object.values(state.matrix?.hosts || {})) {
    if (!sel.whole && !hostIds.has(h.id) && !(h.devices || []).some((d) => d.link && mapIds.has(d.link.mapId))) continue;
    for (const id of [h.spider, h.spiderAlert]) if (id && state.bestiary[id]) templates.set(id, clone(state.bestiary[id]));
    repairLinked(maps, h);
    hosts.push(freshHost(h, (id) => (mapIds.has(id) ? id : undefined), (id) => (templates.has(id) ? id : undefined)));
  }
  // Quests only point at what the pack carries; they start over.
  for (const q of quests) {
    q.npcs = q.npcs.filter((id) => templates.has(id) || actors.has(id));
    q.maps = q.maps.filter((id) => mapIds.has(id));
    q.status = 'upcoming';
    q.phases = q.phases.map((p) => ({ ...p, done: false }));
  }

  // Campaign docs of the quests.
  const docs: QuestPack['docs'] = [];
  for (const q of quests) {
    const name = path.basename(String(q.doc || '').split('#')[0]);
    if (!name || !name.endsWith('.md') || docs.some((d) => d.name === name)) continue;
    const file = path.join(opts.docsDir, name);
    try {
      const text = fs.readFileSync(file, 'utf8');
      if (text.length <= QUEST_LIMITS.docBytes) docs.push({ name, text });
    } catch {
      // a missing doc: the link stays, broken as before
    }
  }

  const pack: QuestPack = {
    format: QUEST_FORMAT, version: QUEST_VERSION, exportedAt: opts.now,
    meta: cleanMeta(sel.meta, opts.lang),
    acts, quests, handouts, threads, news, templates: [...templates.values()], actors: [...actors.values()], maps, hosts, docs, files: {},
  };
  // A whole campaign, or several acts, is a campaign: it keeps its acts on import.
  pack.meta.kind = sel.whole || acts.length > 1 ? 'campaign' : 'run';
  if (!isObj(sel.meta) || !str((sel.meta as Record<string, unknown>).title, 120).trim()) {
    pack.meta.title = (sel.whole && opts.campaignName) || (quests.length === 1 ? quests[0].title : acts[0]?.title || quests[0].title);
  }
  pack.files = embedFiles(pack, opts);
  return pack;
}

/** This table's files the pack shows (portraits, map backgrounds, handout images, images in markdown), as base64. */
function embedFiles(pack: QuestPack, opts: ExportOptions): QuestPack['files'] {
  const files: QuestPack['files'] = {};
  if (!opts.filePrefixes.length) return files;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:${opts.filePrefixes.map(esc).join('|')})/[^\\s"'()<>\\\\]+`, 'g');
  const urls = new Set(JSON.stringify(pack).match(re) || []);
  let total = 0;
  for (const url of urls) {
    const p = opts.fileFor(url);
    if (!p || !fs.existsSync(p) || !fs.statSync(p).isFile()) continue;
    const buf = fs.readFileSync(p);
    total += buf.length;
    if (total > QUEST_FILES_MAX) throw Object.assign(new Error('files'), { code: 'TOO_BIG' });
    files[url] = { name: path.basename(p).replace(/^[a-z0-9]+-/, ''), data: buf.toString('base64') };
  }
  return files;
}

// ---------------------------------------------------------------------------
// Library: the built-in packs (data/quests/*.quest.json, in git) and your own (quests/, never in git: packs made from
// books you own, packs you were given). Your folder is read at the top level and one subfolder deep (one per book).
// ---------------------------------------------------------------------------
/** A folder of packs. `prefix` makes its ids distinct; `local` = your own folder (packs marked private). */
export interface LibrarySource {
  dir: string;
  prefix: string;
  local: boolean;
  /** Read one level of subfolders too. */
  deep?: boolean;
}

const libCache = new Map<string, { mtime: number; pack: QuestPack }>();
const PACK_RE = /\.quest\.json$/i;

function readLibraryPack(file: string): QuestPack | null {
  try {
    const mtime = fs.statSync(file).mtimeMs;
    const hit = libCache.get(file);
    if (hit && hit.mtime === mtime) return hit.pack;
    const pack = checkPack(JSON.parse(fs.readFileSync(file, 'utf8')));
    libCache.set(file, { mtime, pack });
    return pack;
  } catch (err) {
    console.warn(`[questpacks] library pack ignored (${path.basename(file)}): ${(err as Error).message}`);
    return null;
  }
}

/** Pack files of a source: [relative path without « .quest.json » (folder/name), absolute path]. */
function sourceFiles(src: LibrarySource): Array<[string, string]> {
  if (!fs.existsSync(src.dir)) return [];
  const out: Array<[string, string]> = [];
  for (const e of fs.readdirSync(src.dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name.startsWith('_')) continue;
    if (e.isFile() && PACK_RE.test(e.name)) out.push([e.name.replace(PACK_RE, ''), path.join(src.dir, e.name)]);
    else if (e.isDirectory() && src.deep) {
      for (const f of fs.readdirSync(path.join(src.dir, e.name))) {
        if (PACK_RE.test(f) && !f.startsWith('.')) out.push([`${e.name}/${f.replace(PACK_RE, '')}`, path.join(src.dir, e.name, f)]);
      }
    }
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}
/** Library id of a pack: prefix + relative path, « / » written « ~ » (ids travel in URLs). */
const libId = (src: LibrarySource, rel: string): string => src.prefix + rel.split('/').join('~');

/**
 * The packs of every source; your own folder first, then sorted by title. The language versions of one scenario
 * (« stolen-cargo-en », « stolen-cargo-fr » in the same folder, each pack's `meta.lang` matching its suffix) make one
 * listing: the version in `lang` (the table's), else the first, with every version in `variants`.
 */
export function listLibrary(sources: LibrarySource[], lang?: Lang): QuestPackListing[] {
  const out: QuestPackListing[] = [];
  for (const src of sources) {
    const groups = new Map<string, QuestPackListing[]>();
    for (const [rel, file] of sourceFiles(src)) {
      const pack = readLibraryPack(file);
      if (!pack) continue;
      const item: QuestPackListing = { id: libId(src, rel), meta: pack.meta, counts: packCounts(pack), local: src.local, folder: rel.includes('/') ? rel.split('/')[0] : '' };
      const m = /^(.+)-([a-z]{2})$/.exec(rel);
      const key = m && m[2] === pack.meta.lang ? m[1] : `one:${rel}`;
      groups.set(key, [...(groups.get(key) || []), item]);
    }
    for (const list of groups.values()) {
      if (list.length === 1) {
        out.push(list[0]);
        continue;
      }
      const main = list.find((x) => x.meta.lang === lang) || list[0];
      out.push({ ...main, variants: list.map(({ id, meta, counts }) => ({ id, meta, counts })) });
    }
  }
  return out.sort((a, b) => Number(b.local) - Number(a.local) || a.folder.localeCompare(b.folder) || a.id.localeCompare(b.id));
}

/** One library pack by id, or null. */
export function libraryPack(sources: LibrarySource[], id: unknown): QuestPack | null {
  const clean = String(id || '');
  if (!/^[\w.~-]{1,200}$/.test(clean)) return null;
  for (const src of sources) {
    const hit = sourceFiles(src).find(([rel]) => libId(src, rel) === clean);
    if (hit) return readLibraryPack(hit[1]);
  }
  return null;
}
