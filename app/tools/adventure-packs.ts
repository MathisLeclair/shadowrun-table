// Quest packs from the adventures in books you own — run locally, never on the API (docs/modules/quest-packs.md).
//
//   node tools/adventure-packs.ts receive [--port 3939] [--origin http://host:port]
//       Waits for the page texts of rulebooks sent from your table's page (the GM is logged in there): see `snippet`.
//       Each book lands in quests/_sources/<CODE>.json (never in git, never listed as a pack).
//   node tools/adventure-packs.ts snippet [--port 3939] CODE…
//       Prints the code to paste in the table page's console (F12) to send those books' indexed text to `receive`.
//   node tools/adventure-packs.ts build [CODE…] [--from 7] [--to 42]
//       Reads quests/_sources/<CODE>.json — sent by `receive`, or the server's own rulebook index
//       (runtime/books/index/<CODE>.json, with runtime/books/library.json beside it for the printed page numbers) —
//       and writes quests/<book>/<NN-adventure>.quest.json (parse rules: tools/lib/adventure-parse.ts). No CODE: every
//       book in _sources. The packs hold the book's own text: they are for your table only.
//       quests/_sources/<CODE>.extras.json, if any, adds handouts with pictures and tile maps (tools/lib/pack-extras.ts).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bookFromIndex, parseBook, type BookText, type Catalog } from './lib/adventure-parse.ts';
import { applyExtras, extrasFor, type PackExtras } from './lib/pack-extras.ts';
import { pdfToPrinted } from '../server/lib/books/offsets.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUESTS = process.env.SR_QUEST_DIR ? path.resolve(process.env.SR_QUEST_DIR) : path.join(ROOT, 'quests');
const SOURCES = path.join(QUESTS, '_sources');

const args = process.argv.slice(2);
const cmd = args.shift();
const opt = (name: string, fallback = ''): string => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = args[i + 1] || '';
  args.splice(i, 2);
  return v;
};
const cleanCode = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);

function receive(): void {
  const port = Number(opt('port', '3939'));
  const origin = opt('origin');
  fs.mkdirSync(SOURCES, { recursive: true });
  const server = http.createServer((req, res) => {
    const from = String(req.headers.origin || '');
    const allowed = !origin || from === origin;
    // A public page calling localhost: CORS + Private Network Access preflight.
    if (allowed && from) {
      res.setHeader('Access-Control-Allow-Origin', from);
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'content-type');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') return res.writeHead(allowed ? 204 : 403).end();
    if (req.method !== 'POST' || req.url !== '/book' || !allowed) return res.writeHead(404).end();
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 80e6) req.destroy();
      else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const book = JSON.parse(Buffer.concat(chunks).toString('utf8')) as BookText;
        const code = cleanCode(book.code);
        if (!code || !Array.isArray(book.pages)) throw new Error('not a book');
        fs.writeFileSync(path.join(SOURCES, `${code}.json`), JSON.stringify({ ...book, code }));
        console.log(`  ${code} — ${book.name}: ${book.pages.length} pages → quests/_sources/${code}.json`);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, pages: book.pages.length }));
      } catch (err) {
        res.writeHead(400).end(String((err as Error).message));
      }
    });
  });
  server.listen(port, '127.0.0.1', () => console.log(`Waiting for books on http://localhost:${port}/book${origin ? ` (from ${origin} only)` : ''} — Ctrl+C to stop.`));
}

/** Code for the table page's console: reads each book's indexed pages (GM session of that page) and posts them here. */
function snippet(): void {
  const port = Number(opt('port', '3939'));
  const codes = args.map(cleanCode).filter(Boolean);
  if (!codes.length) throw new Error('Give the book codes, e.g. SW SPS LCD');
  const js = `(async () => {
  const table = location.pathname.split('/')[2];
  const H = { Authorization: 'Bearer ' + localStorage.getItem('sr.token.' + table), 'X-SR-Table': table };
  const { books } = await (await fetch('/api/books', { headers: H })).json();
  for (const code of ${JSON.stringify(codes)}) {
    const b = books.find((x) => x.code === code);
    if (!b) { console.warn(code + ': not on this table'); continue; }
    const pages = [];
    for (let n = 1; n <= b.pages; n++) {
      const r = await fetch('/api/books/' + code + '/page/' + n + '?pdf=1', { headers: H });
      if (r.ok) { const p = await r.json(); pages.push({ pdfPage: p.pdfPage, page: p.page, text: p.text }); }
    }
    const r = await fetch('http://localhost:${port}/book', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: b.name, pages }) });
    console.log(code + ': ' + pages.length + ' pages sent (' + r.status + ')');
  }
})();`;
  console.log(js);
}

/** A source file: a BookText (from `receive`) or a rulebook index file ({ code, texts[] }) read with library.json. */
function readSource(code: string): BookText | null {
  const file = [path.join(SOURCES, `${code}.json`), path.join(SOURCES, 'index', `${code}.json`)].find((f) => fs.existsSync(f));
  if (!file) return null;
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (Array.isArray(raw.pages)) return raw as BookText;
  if (!Array.isArray(raw.texts)) throw new Error(`${path.basename(file)}: neither a book text nor a rulebook index`);
  const libFile = [path.join(SOURCES, 'library.json'), path.join(path.dirname(file), '..', 'library.json')].find((f) => fs.existsSync(f));
  if (!libFile) console.warn(`${code}: no library.json in quests/_sources: page references use PDF pages`);
  const lib = libFile ? JSON.parse(fs.readFileSync(libFile, 'utf8')) : null;
  return bookFromIndex({ ...raw, code: raw.code || code }, lib, pdfToPrinted);
}

/** The gear catalogue: weapons, armor, spells… of the stat blocks get their catalog entry (by name). */
function readCatalog(): Catalog {
  const out: Record<string, unknown> = {};
  for (const f of ['weapons', 'armor', 'spells', 'powers', 'qualities', 'cyberware', 'bioware']) {
    const file = path.join(ROOT, 'data', 'catalog', `${f}.json`);
    if (fs.existsSync(file)) out[f] = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  return out as Catalog;
}

function build(): void {
  const catalog = readCatalog();
  const from = Number(opt('from', '0')) || 0;
  const to = Number(opt('to', '0')) || Infinity;
  let codes = args.map(cleanCode).filter(Boolean);
  if (!codes.length) {
    const names = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'library.json' && !f.endsWith('.extras.json')).map((f) => cleanCode(f.slice(0, -5))) : []);
    codes = [...new Set([...names(SOURCES), ...names(path.join(SOURCES, 'index'))])];
    if (!codes.length) throw new Error('quests/_sources is empty: see quests/README.md');
  }
  for (const code of codes) {
    const book = readSource(code);
    if (!book) {
      console.warn(`${code}: no quests/_sources/${code}.json (see quests/README.md)`);
      continue;
    }
    book.pages = book.pages.filter((p) => (p.page ?? 0) >= from && (p.page ?? 0) <= to);
    const result = parseBook(book, { catalog });
    if (!result.packs.length) {
      console.log(`${code} — ${book.name}: no adventure`);
      for (const line of result.report) console.log(`  ${line}`);
      continue;
    }
    const dir = path.join(QUESTS, result.folder);
    fs.mkdirSync(dir, { recursive: true });
    for (const old of fs.readdirSync(dir).filter((f) => f.endsWith('.quest.json'))) fs.rmSync(path.join(dir, old));
    const extrasFile = path.join(SOURCES, `${code}.extras.json`);
    const extras = fs.existsSync(extrasFile) ? (JSON.parse(fs.readFileSync(extrasFile, 'utf8')) as PackExtras) : null;
    const readFile = (rel: string) => fs.readFileSync(path.resolve(SOURCES, rel));
    result.packs.forEach((raw, i) => {
      const more = extrasFor(extras, result.slugs[i]);
      const pack = more ? applyExtras(raw, more, readFile) : raw;
      if (more) result.report.push(`${result.slugs[i]}: + ${more.handouts?.length || 0} handout(s), ${more.maps?.length || 0} map(s) from ${code}.extras.json`);
      const name = `${String(i + 1).padStart(2, '0')}-${result.slugs[i]}.quest.json`;
      fs.writeFileSync(path.join(dir, name), JSON.stringify(pack, null, 1) + '\n');
    });
    if (extras?.pack && !result.slugs.includes(extras.pack)) result.report.push(`${code}.extras.json: no pack « ${extras.pack} » (${result.slugs.join(', ')})`);
    console.log(`${code} — ${book.name}: ${result.packs.length} pack(s) in quests/${result.folder}/`);
    for (const line of result.report) console.log(`  ${line}`);
  }
}

try {
  if (cmd === 'receive') receive();
  else if (cmd === 'snippet') snippet();
  else if (cmd === 'build') build();
  else {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).slice(0, 14).map((l) => l.slice(3)).join('\n'));
    process.exit(cmd ? 1 : 0);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
