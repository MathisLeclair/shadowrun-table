// Quest packs (docs/modules/quest-packs.md, server/lib/quest-pack.ts): export quests with what they need to one file,
// import a pack (or a built-in one from data/quests/) into this table. An import never replaces anything: every act,
// quest, handout, thread, news item, NPC, map, host and doc gets a fresh id, quests start « upcoming », handouts hidden.
import fs from 'node:fs';
import path from 'node:path';
import { currentTable, localFileForUrl, DATA_DIR, ROOT } from '../store.ts';
import { errorBody } from '../lib/i18n.ts';
import {
  buildQuestPack, checkPack, freshHost, listLibrary, libraryPack, packCounts, QUEST_LIMITS, QUEST_FILES_MAX, type LibrarySource,
} from '../lib/quest-pack.ts';
import { addStoryline, normAct, normHandout, normNews, normQuest, normThread } from './70-campaign.ts';
import { actorFrom } from './10-characters.ts';
import { sanitizeTemplate } from './30-combat.ts';
import { normalizeMap } from './20-maps.ts';
import { normalizeHost } from './45-matrix.ts';
import type { ActionContext, Actor, GameMap, Lang, QuestPack, ServerModule, Token } from '../../shared/types.ts';

/**
 * Where packs are read: your own folder (`quests/`, SR_QUEST_DIR; mounted on the VPS) and the built-in packs
 * (`data/quests/`, SR_QUEST_LIBRARY_DIR). Read at every request: a file dropped in shows up without a restart.
 */
const librarySources = (): LibrarySource[] => [
  { dir: process.env.SR_QUEST_DIR ? path.resolve(process.env.SR_QUEST_DIR) : path.join(ROOT, 'quests'), prefix: 'my~', local: true, deep: true },
  { dir: process.env.SR_QUEST_LIBRARY_DIR ? path.resolve(process.env.SR_QUEST_LIBRARY_DIR) : path.join(DATA_DIR, 'quests'), prefix: '', local: false },
];
/** File types a library pack may write to the uploads folder (same list as /api/upload, minus documents). */
const FILE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.mp3', '.ogg', '.wav', '.m4a', '.webm']);
const tk = (s: string): string => s;
type Raw = Record<string, unknown>;
type Req = { body?: unknown; params: Record<string, string>; srTable: { slug: string; uploadUrl: string; assetsUrl: string; legacy: boolean; docsDir(): string; state: { config?: { lang?: Lang } } } };
type Res = { status(n: number): Res; json(v: unknown): void; setHeader(k: string, v: string): void };

export interface ImportOptions {
  /** '' / 'new' = the pack's own acts (one made from the pack title when it has none); else an act of this table (not for a campaign). */
  actId?: unknown;
}
export interface ImportSummary {
  title: string;
  acts: string[];
  quests: string[];
  handouts: number;
  threads: number;
  news: number;
  templates: number;
  actors: number;
  maps: string[];
  /** Matrix host ids. */
  hosts: string[];
  docs: string[];
  /** Imported into a new storyline (now the active one). */
  storylineId?: string;
}

/** A campaign doc name not taken yet in `dir` (or taken by the same text: written once). */
function freeDocName(dir: string, name: string, text: string): { name: string; write: boolean } {
  const base = name.replace(/\.md$/i, '');
  for (let i = 1; i < 100; i++) {
    const n = i === 1 ? `${base}.md` : `${base} (${i}).md`;
    const file = path.join(dir, n);
    if (!fs.existsSync(file)) return { name: n, write: true };
    try {
      if (fs.readFileSync(file, 'utf8') === text) return { name: n, write: false };
    } catch {}
  }
  return { name: `${base} (${Date.now().toString(36)}).md`, write: true };
}

/**
 * Add a pack to the table (files already on the server, their URLs written in the pack). Runs inside an action: `ctx`
 * gives ids, the state and the log; `docsDir` receives the campaign docs.
 */
export function applyPack(ctx: ActionContext, pack: QuestPack, opts: ImportOptions & { docsDir: string | null }): ImportSummary {
  const L = QUEST_LIMITS;
  // One whole sentence per kind (translatable keys).
  const too = (n: number, max: number, key: string) => {
    if (n > max) ctx.fail(key, { n, max });
  };
  too(pack.acts.length, L.acts, tk('This quest pack holds too many acts ({n}, {max} at most)'));
  too(pack.quests.length, L.quests, tk('This quest pack holds too many quests ({n}, {max} at most)'));
  too(pack.handouts.length, L.handouts, tk('This quest pack holds too many handouts ({n}, {max} at most)'));
  too(pack.threads.length, L.threads, tk('This quest pack holds too many plot threads ({n}, {max} at most)'));
  too(pack.news.length, L.news, tk('This quest pack holds too many news items ({n}, {max} at most)'));
  too(pack.templates.length, L.templates, tk('This quest pack holds too many NPC templates ({n}, {max} at most)'));
  too(pack.actors.length, L.actors, tk('This quest pack holds too many NPCs ({n}, {max} at most)'));
  too(pack.maps.length, L.maps, tk('This quest pack holds too many maps ({n}, {max} at most)'));
  const packHosts = pack.hosts || [];
  too(packHosts.length, L.hosts, tk('This quest pack holds too many Matrix hosts ({n}, {max} at most)'));
  too(pack.docs.length, L.docs, tk('This quest pack holds too many documents ({n}, {max} at most)'));
  if (!pack.quests.length) ctx.fail('This quest pack holds no quest');
  if (pack.meta.kind === 'campaign' && opts.actId && opts.actId !== 'new') ctx.fail('A campaign keeps its own acts: import it as new acts');
  const st = ctx.state;
  const c = st.campaign;
  const folder = pack.meta.title.slice(0, 60);
  const ids = new Map<string, string>(); // `<kind>:<old id>` → new id
  const idOf = (kind: string, old: unknown): string | undefined => ids.get(`${kind}:${String(old)}`);
  const summary: ImportSummary = { title: pack.meta.title, acts: [], quests: [], handouts: 0, threads: 0, news: 0, templates: 0, actors: 0, maps: [], hosts: [], docs: [] };

  // NPC templates → bestiary (in a folder named after the pack).
  for (const raw of pack.templates) {
    const id = ctx.uid('tpl');
    ids.set(`tpl:${String(raw.id)}`, id);
    st.bestiary[id] = sanitizeTemplate({ ...raw, folder }, { id });
    summary.templates++;
  }
  // NPC actors (never PCs, never spirits).
  for (const raw of pack.actors) {
    if (raw.type !== 'npc' || raw.spirit) continue;
    const { id: oldId, type: _type, name, templateId, runnerId: _r, runnerSync: _s, runnerLink: _l, ...fields } = raw as Actor & Raw;
    const a = actorFrom(ctx, 'npc', name || 'NPC', { ...fields, templateId: templateId ? idOf('tpl', templateId) || null : null });
    for (const v of a.vehicles || []) delete v.interiorMapId;
    st.actors[a.id] = a;
    ids.set(`actor:${String(oldId)}`, a.id);
    summary.actors++;
  }
  // Maps: tokens of NPCs the pack carries, markers without actor; nothing else.
  for (const raw of pack.maps) {
    const id = ctx.uid('map');
    ids.set(`map:${String(raw.id)}`, id);
    const m = JSON.parse(JSON.stringify(raw)) as GameMap & Raw;
    m.id = id;
    m.explored = {};
    for (const k of ['visible', 'home', 'interior', 'library', 'foundry']) delete m[k];
    const tokens: Token[] = [];
    for (const tkn of Array.isArray(m.tokens) ? m.tokens : []) {
      if (!tkn || typeof tkn !== 'object') continue;
      if (!tkn.actorId) tokens.push(tkn);
      else if (idOf('actor', tkn.actorId)) tokens.push({ ...tkn, actorId: idOf('actor', tkn.actorId)! });
    }
    m.tokens = tokens;
    st.maps[id] = normalizeMap(m);
    summary.maps.push(id);
  }
  if (!st.scene.activeMapId && summary.maps.length) st.scene.activeMapId = summary.maps[0];

  // Matrix hosts: hidden and calm, linked to the imported maps and spiders.
  for (const raw of packHosts) {
    const id = ctx.uid('host');
    const h = freshHost(raw, (old) => idOf('map', old), (old) => idOf('tpl', old));
    st.matrix.hosts[id] = normalizeHost({ ...h, folder: h.folder || folder }, id);
    summary.hosts.push(id);
  }

  // Campaign docs.
  const docNames = new Map<string, string>();
  if (opts.docsDir) {
    fs.mkdirSync(opts.docsDir, { recursive: true });
    for (const d of pack.docs) {
      const name = path.basename(String(d.name || ''));
      const text = String(d.text ?? '');
      if (!name.toLowerCase().endsWith('.md') || name.startsWith('.') || text.length > L.docBytes) continue;
      const free = freeDocName(opts.docsDir, name, text);
      if (free.write) fs.writeFileSync(path.join(opts.docsDir, free.name), text, 'utf8');
      docNames.set(name, free.name);
      summary.docs.push(free.name);
    }
  }

  // Acts: the chosen one, or the pack's own.
  const target = opts.actId && opts.actId !== 'new' ? c.acts.find((a) => a.id === opts.actId) : undefined;
  if (opts.actId && opts.actId !== 'new' && !target) ctx.fail('Act not found');
  let fallbackAct = target?.id || '';
  if (!target) {
    for (const raw of pack.acts) {
      const act = normAct(raw as unknown as Raw, ctx.uid);
      act.id = ctx.uid('act');
      ids.set(`act:${String(raw.id)}`, act.id);
      c.acts.push(act);
      summary.acts.push(act.id);
    }
    fallbackAct = summary.acts[0] || '';
  }
  const actFor = (old: unknown): string => {
    if (target) return target.id;
    const id = idOf('act', old);
    if (id) return id;
    if (!fallbackAct) {
      const act = normAct({ title: pack.meta.title, summary: pack.meta.summary }, ctx.uid);
      act.id = ctx.uid('act');
      c.acts.push(act);
      summary.acts.push(act.id);
      fallbackAct = act.id;
    }
    return fallbackAct;
  };

  // Quests: fresh start, links to what the pack carries.
  for (const raw of pack.quests) {
    const q = normQuest(raw as unknown as Raw, ctx.uid);
    const oldId = q.id;
    q.id = ctx.uid('q');
    ids.set(`quest:${oldId}`, q.id);
    q.actId = actFor(raw.actId);
    q.status = 'upcoming';
    q.phases = q.phases.map((p) => ({ ...p, done: false }));
    q.npcs = q.npcs.map((id) => idOf('tpl', id) || idOf('actor', id)).filter((x): x is string => !!x);
    q.maps = q.maps.map((id) => idOf('map', id)).filter((x): x is string => !!x);
    if (q.doc) {
      const [file, ...frag] = q.doc.split('#');
      const name = docNames.get(file);
      q.doc = name ? [name, ...frag].join('#') : '';
    }
    c.quests.push(q);
    summary.quests.push(q.id);
  }
  // Handouts and news: hidden until the GM reveals them.
  for (const raw of pack.handouts) {
    const h = normHandout({ ...(raw as unknown as Raw), revealedTo: [], revealedAt: undefined }, ctx.uid, ctx.now);
    h.id = ctx.uid('ho');
    h.ts = ctx.now;
    c.handouts.push(h);
    summary.handouts++;
  }
  for (const raw of pack.threads) {
    const th = normThread(raw as unknown as Raw, ctx.uid);
    th.id = ctx.uid('th');
    c.threads.push(th);
    summary.threads++;
  }
  const districts = new Set((st.city?.districts || []).map((d) => d.id));
  c.news ||= [];
  for (const raw of pack.news) {
    if (c.news.length >= 300) break;
    const n = normNews({ ...(raw as unknown as Raw), revealedTo: [], revealedAt: undefined, actorIds: [], sessionId: '' }, ctx.uid, ctx.now);
    n.id = ctx.uid('news');
    n.questId = idOf('quest', n.questId) || '';
    if (!districts.has(n.district)) n.district = '';
    n.ts = ctx.now;
    c.news.push(n);
    summary.news++;
  }

  ctx.log({
    kind: 'system', author: 'MJ', gmOnly: true,
    i18n: {
      key: summary.hosts.length
        ? tk('Quest pack imported: {title} ({quests} quest(s), {npcs} NPC(s), {maps} map(s), {hosts} Matrix host(s))')
        : tk('Quest pack imported: {title} ({quests} quest(s), {npcs} NPC(s), {maps} map(s))'),
      params: { title: pack.meta.title, quests: summary.quests.length, npcs: summary.templates + summary.actors, maps: summary.maps.length, hosts: summary.hosts.length },
    },
  });
  return summary;
}

/** Import a pack into the current storyline, or into a new one named after it (its own acts then). */
function importInto(ctx: ActionContext, pack: QuestPack, actId: unknown, storyline: boolean): ImportSummary {
  if (storyline) {
    addStoryline(ctx, pack.meta.title, pack.meta.summary, true);
    actId = 'new';
  }
  const summary = applyPack(ctx, pack, { actId, docsDir: currentTable()?.docsDir() || null });
  if (storyline) summary.storylineId = ctx.state.storylines.activeId;
  return summary;
}

/** A library pack's embedded files written to this table's uploads; returns the pack with their new URLs. */
function installFiles(pack: QuestPack): QuestPack {
  const t = currentTable();
  const entries = Object.entries(pack.files || {});
  if (!t || !entries.length) return { ...pack, files: {} };
  let json = JSON.stringify({ ...pack, files: {} });
  fs.mkdirSync(t.uploadDir, { recursive: true });
  const stamp = Date.now().toString(36);
  for (const [url, f] of entries) {
    const name = String(f?.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-80);
    if (!FILE_EXT.has(path.extname(name).toLowerCase()) || typeof f.data !== 'string') continue;
    const file = `${stamp}-${name}`;
    fs.writeFileSync(path.join(t.uploadDir, file), Buffer.from(f.data, 'base64'));
    json = json.split(JSON.stringify(url).slice(1, -1)).join(`${t.uploadUrl}/${file}`);
  }
  return JSON.parse(json) as QuestPack;
}

const mod: ServerModule = {
  name: 'questpack',

  actions: {
    // GM: { pack (files already uploaded, URLs rewritten), actId?, storyline? } → ImportSummary.
    // storyline: true = into a new storyline named after the pack, played at once (docs/modules/storylines.md).
    'questpack/import': {
      role: 'gm',
      handler(ctx: ActionContext, { pack, actId, storyline }: { pack?: unknown; actId?: unknown; storyline?: unknown } = {}) {
        let p: QuestPack;
        try {
          p = checkPack(pack);
        } catch (err) {
          return ctx.fail((err as { key?: string }).key || 'Not a quest pack (.quest.json)');
        }
        return importInto(ctx, { ...p, files: {} }, actId, !!storyline);
      },
    },
    // GM: { id, actId?, storyline? } → ImportSummary. A pack of the built-in library.
    'questpack/importLibrary': {
      role: 'gm',
      handler(ctx: ActionContext, { id, actId, storyline }: { id?: unknown; actId?: unknown; storyline?: unknown } = {}) {
        const p = libraryPack(librarySources(), id);
        if (!p) return ctx.fail('Quest pack not found');
        return importInto(ctx, installFiles(p), actId, !!storyline);
      },
    },
  },

  routes(app, h) {
    const a = app as { get(p: string, ...hs: unknown[]): void; post(p: string, ...hs: unknown[]): void };
    // The built-in library (meta and counts only).
    a.get('/api/questpacks/library', h.requireGM, (req: Req, res: Res) => res.json({ packs: listLibrary(librarySources(), req.srTable?.state?.config?.lang) }));
    // One library pack, files left out (preview).
    a.get('/api/questpacks/library/:id', h.requireGM, (req: Req, res: Res) => {
      const p = libraryPack(librarySources(), req.params.id);
      if (!p) return res.status(404).json(errorBody('Quest pack not found'));
      res.json({ ...p, files: {}, counts: packCounts(p) });
    });
    // Export: { whole?, actIds?, questIds?, handoutIds?, threadIds?, hostIds?, meta? } → the pack.
    a.post('/api/questpacks/export', h.requireGM, (req: Req, res: Res) => {
      const t = req.srTable;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Raw;
      const list = (v: unknown) => (Array.isArray(v) ? v.map(String).slice(0, 500) : []);
      const prefixes = [t.uploadUrl, t.assetsUrl.replace(/\/foundry$/, '')];
      const st = h.getState(req)!;
      try {
        const sel = { whole: body.whole === true, actIds: list(body.actIds), questIds: list(body.questIds), handoutIds: list(body.handoutIds), threadIds: list(body.threadIds), hostIds: list(body.hostIds), meta: body.meta };
        const pack = buildQuestPack(st, sel, {
          docsDir: t.docsDir(), now: Date.now(), lang: st.config?.lang === 'en' ? 'en' : 'fr', campaignName: st.config?.campaignName, filePrefixes: prefixes,
          fileFor: localFileForUrl, // the request's table (scoped routes)
        });
        res.json(pack);
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === 'EMPTY') return res.status(400).json(errorBody('Choose at least one quest'));
        if (code === 'TOO_BIG') return res.status(413).json(errorBody('The quest’s files are too big for one pack ({n} MB at most)', { n: QUEST_FILES_MAX / 1024 / 1024 }));
        throw err;
      }
    });
  },
};

export default mod;
