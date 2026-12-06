// Turns the indexed text of an SR5 adventure book (Sprawl Wilds, Splintered State, the adventures of Lockdown…) into
// quest packs. Pure: no Node or DOM APIs, so it can also be bundled for a quick check in a browser.
//
// The page text is flat (one line per page, as the rulebook index stores it). Catalyst adventures share a layout:
//   chapters      « . . . TITLE . . . » bands (Shadowrun Missions), or a title repeated on every page (running footer)
//   SCENE N: TITLE                                  a scene (→ a phase of the quest)
//     SCAN THIS · TELL IT TO THEM STRAIGHT · HOOKS · BEHIND THE SCENES · PUSHING THE ENVELOPE · DEBUGGING
//   MISSION SYNOPSIS · ADVENTURE BACKGROUND · PLOT SYNOPSIS · PICKING UP THE PIECES · LEGWORK · CAST OF SHADOWS
//   stat blocks   « [SR5 Name] B A R S W L I C [E|Edg] [M|R] Ess 6(7) 4 3(5) … Initiative: 8+3D6 … Skills: … »
// One pack per adventure (a chapter with scenes; the whole book when it has no chapters): an act and one quest whose
// phases are the scenes; « Tell it to them straight » boxes also become hidden handouts; SR5 stat blocks become
// bestiary templates (attributes, initiative, monitors, skills; the whole block stays in the description). Every text
// carries its book and page (📖 CODE p. N).
import type { CampaignAct, Handout, QuestPack, QuestPhase, Quest, Template } from '../../shared/types.ts';
import { SKILLS, skillEn } from '../../shared/sr5.ts';

export interface BookPage {
  pdfPage: number;
  page: number | null;
  text: string;
}
export interface BookText {
  code: string;
  name: string;
  pages: BookPage[];
}
export interface ParseResult {
  folder: string;
  packs: QuestPack[];
  slugs: string[];
  report: string[];
}

const SCENE_PARTS = ['SCAN THIS', 'TELL IT TO THEM STRAIGHT', 'HOOKS', 'BEHIND THE SCENES', 'PUSHING THE ENVELOPE', 'DEBUGGING'];
const BLOCKS = ['MISSION SYNOPSIS', 'ADVENTURE BACKGROUND', 'PLOT SYNOPSIS', 'PICKING UP THE PIECES', 'LEGWORK', 'CAST OF SHADOWS', 'GAME INFORMATION'];
const PART_LABEL: Record<string, string> = {
  'SCAN THIS': 'Scan this',
  'TELL IT TO THEM STRAIGHT': 'Tell it to them straight',
  HOOKS: 'Hooks',
  'BEHIND THE SCENES': 'Behind the scenes',
  'PUSHING THE ENVELOPE': 'Pushing the envelope',
  DEBUGGING: 'Debugging',
};
/** Upper-case titles that are never an adventure (front matter, appendices, the layout's own headings). */
const NOT_CHAPTER = new RegExp(`^(CONTENTS|CREDITS|INTRODUCTION|HANDOUTS|PLAYER HANDOUTS|INDEX|SCENE\\b|${[...SCENE_PARTS, ...BLOCKS].join('|')})`);
const LICENSE = 'Private use: made from a book you own. Never share it.';
const METATYPES: Record<string, string> = { HUMAN: 'Humain', ELF: 'Elfe', DWARF: 'Nain', ORK: 'Ork', TROLL: 'Troll' };

export const slug = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'adventure';
const titleCase = (s: string): string =>
  s
    .toLowerCase()
    .replace(/(^|[\s(\-–:/"“])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase())
    .replace(/(?!^)\b(A|An|And|The|Of|In|On|At|To|For|Or|By|With)\b/g, (w) => w.toLowerCase())
    .replace(/^./, (c) => c.toUpperCase());
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A table of contents (dot leaders followed by page numbers): no adventure text there. */
const isToc = (text: string): boolean => (text.match(/(?:\.\s?){4,}\s*\d+/g) || []).length >= 4;

/** Page text without its running header (folio, book name, dot leaders, « >> BOOK << » bands, chapter bands). */
export function cleanPage(text: string, bookName: string): string {
  let t = ` ${squash(text)} `;
  // « 12 SCENE 1: YOU KNOW THE DRILL >> SPLINTERED STATE << »: a band near the top, with the scene's running title.
  const band = t.slice(0, 160).search(/>>[^<>]{2,60}<<|<<[^<>]{2,60}>>/);
  if (band >= 0) t = ' ' + t.slice(band).replace(/^(>>[^<>]{2,60}<<|<<[^<>]{2,60}>>)/, ' ');
  // Folio and book name repeated at the top: « 9 Sprawl Wilds SPRAWL WILDS. . . . . . »
  const name = escapeRe(bookName);
  t = t.replace(new RegExp(`^\\s*\\d{1,3}\\s+(${name}\\s+)?`, 'i'), ' ');
  t = t.replace(new RegExp(`^\\s*${name}\\s*`, 'i'), ' ');
  // Dot leaders and « . . . MANHUNT . . . » bands are layout, never text.
  t = t.replace(/(?:\s?\.){4,}/g, ' ').replace(/(?:\s\.){3}\s?/g, ' ');
  return squash(t);
}

interface Text {
  /** Whole book (cleaned pages joined by a space). */
  s: string;
  /** Start offset of each page in `s`, and its printed page. */
  marks: Array<{ at: number; page: number | null }>;
}
const pageAt = (txt: Text, at: number): number | null => {
  let p: number | null = null;
  for (const m of txt.marks) {
    if (m.at > at) break;
    p = m.page;
  }
  return p;
};

const UPPER_WORD = /^[A-Z0-9(][A-Z0-9’'&:!?,.\-–/()#"“”]*$/;
const isUpper = (w: string): boolean => UPPER_WORD.test(w) && (/[A-Z]{2}|^[A-Z]$/.test(w) || /^\(?\d+\)?[,.]?$/.test(w));
/** The run of upper-case words starting at `at` (a heading title), at most `max` words. */
function upperRunAfter(s: string, at: number, max = 9): string {
  const words = s.slice(at, at + 200).trim().split(' ');
  const out: string[] = [];
  for (const w of words) {
    if (!isUpper(w) || out.length >= max) break;
    out.push(w);
  }
  // A body sentence may open with « A » or « I » in capitals: never end a title on it.
  while (out.length > 1 && /^(A|I)$/.test(out[out.length - 1])) out.pop();
  return out.join(' ');
}
/** The run of upper-case words ending right before `at`, and where it starts. */
function upperRunBefore(s: string, at: number, max = 9): { text: string; at: number } {
  const head = s.slice(Math.max(0, at - 240), at);
  const words = head.trimEnd().split(' ');
  const out: string[] = [];
  for (let i = words.length - 1; i >= 0 && out.length < max; i--) {
    if (!isUpper(words[i])) break;
    out.unshift(words[i]);
  }
  const text = out.join(' ');
  return { text, at: at - (head.length - head.trimEnd().length) - text.length };
}

interface Hit {
  at: number;
  end: number;
  kind: 'block' | 'scene' | 'part' | 'stat';
  label: string;
  title?: string;
}

/** The SR4A column row (« B A R S C I L W »): the same NPC's SR5 row follows it. */
const SR4_HEAD = /\bB\s+A\s+R\s+S\s+C\s+I\s+L\s+W\b/g;
const STAT_HEAD = /\bB\s+A\s+R\s+S\s+W\s+L\s+I\s+C((?:\s+(?:E|Edg|EDG|Edge|EDGE|M|R|MAG|Mag|RES|Res|D|DEP|Ess|ESS))*)(?=\s+\d)/g;

/** Every heading of the book, in order. */
function headings(s: string): Hit[] {
  const hits: Hit[] = [];
  const add = (re: RegExp, kind: Hit['kind'], label?: (m: RegExpExecArray) => string, title?: (m: RegExpExecArray) => string) => {
    for (let m = re.exec(s); m; m = re.exec(s)) hits.push({ at: m.index, end: m.index + m[0].length, kind, label: label ? label(m) : m[0], title: title?.(m) });
  };
  const alt = (list: string[]) => list.map((x) => x.replace(/ /g, '\\s+')).join('|');
  add(new RegExp(`\\b(${alt(BLOCKS)})\\b`, 'g'), 'block', (m) => squash(m[1]));
  add(new RegExp(`\\b(${alt(SCENE_PARTS)})\\b`, 'g'), 'part', (m) => squash(m[1]));
  // A scene title stops at the first section heading printed right after it (« SCENE 4: EMBERS SCAN THIS … »).
  const cut = new RegExp(`\\s*\\b(${alt([...SCENE_PARTS, ...BLOCKS])})\\b.*$`);
  add(/\bSCENE\s+(\d{1,2}[A-Z]?)\s*[:.]\s*/g, 'scene', (m) => m[1], (m) => upperRunAfter(s, m.index + m[0].length).replace(cut, ''));
  add(STAT_HEAD, 'stat', (m) => m[1] || '');
  return hits.sort((a, b) => a.at - b.at);
}

/** Upper-case words that open a paragraph in the text, kept as bold lines: « INVESTIGATING SEATTLE The investigation… ». */
function proseOf(raw: string): string {
  return squash(raw)
    .replace(/(^|[.!?”"]\s+)((?:[A-Z][A-Z0-9’'&\-]+\s+){1,6}[A-Z][A-Z0-9’'&\-]+)(?=\s+[A-Z][a-z])/g, (_m, a: string, h: string) => `${a}\n\n**${titleCase(h)}**\n\n`)
    .replace(/ ?• ?/g, '\n- ')
    .trim();
}

// ---- Chapters ----

interface Chapter {
  title: string;
  /** Index of its first page. */
  page: number;
}

/**
 * Chapters of the book: « . . . TITLE . . . » bands (the last one of each title: the first is the table of contents),
 * else (when `running`) upper-case titles printed on 4+ consecutive pages (a running header or footer).
 */
function chapters(pages: BookPage[], bookName: string, running: boolean): Chapter[] {
  const book = squash(bookName).toUpperCase();
  const ok = (t: string) => t.length >= 4 && !t.includes(book) && !NOT_CHAPTER.test(t);
  const bands = new Map<string, number>();
  pages.forEach((p, i) => {
    for (const m of p.text.matchAll(/(?:\.\s){3}((?:[A-Z][A-Z0-9’'&!?:\-]*\s){1,6})(?:\.\s?){3}/g)) {
      const t = squash(m[1]);
      if (ok(t)) bands.set(t, i);
    }
  });
  if (bands.size >= 2) return [...bands].map(([title, page]) => ({ title, page })).sort((a, b) => a.page - b.page);
  if (!running) return [];
  // Running titles.
  const runs = pages.map((p) => new Set((p.text.match(/(?:[A-Z][A-Z0-9’'&!?\-]+ ?){2,6}/g) || []).map(squash).filter(ok)));
  const streaks: Array<Chapter & { last: number }> = [];
  runs.forEach((set, i) => {
    for (const t of set) {
      if (i > 0 && runs[i - 1].has(t)) continue;
      let j = i;
      while (j + 1 < runs.length && runs[j + 1].has(t)) j++;
      if (j - i >= 3) streaks.push({ title: t, page: i, last: j });
    }
  });
  // A streak inside a longer one is a sidebar title, not a chapter.
  return streaks
    .filter((a) => !streaks.some((b) => b !== a && b.page <= a.page && b.last >= a.last && b.last - b.page > a.last - a.page))
    .sort((a, b) => a.page - b.page)
    .map(({ title, page }) => ({ title, page }));
}

// ---- SR5 stat blocks → templates ----

const SKILL_ATTR = new Map<string, { id: string; attr: string }>(SKILLS.map((k) => [skillEn(k).toLowerCase(), { id: k.id, attr: k.attr }]));
const COLUMN: Record<string, string> = { E: 'EDG', EDG: 'EDG', EDGE: 'EDG', M: 'MAG', MAG: 'MAG', R: 'RES', RES: 'RES', D: 'DEP', DEP: 'DEP', ESS: 'ESS' };

interface Stat {
  name: string;
  concept: string;
  metatype: string;
  /** Where the name starts (the end of the previous block) and where the column row starts. */
  nameAt: number;
  at: number;
  block: string;
}

/** The NPC a stat block belongs to, from the text right before its column row. */
function statName(s: string, at: number, sr4 = true): Omit<Stat, 'at' | 'block'> {
  const head = s.slice(Math.max(0, at - 200), at);
  let name = '';
  let nameAt = at;
  let metatype = '';
  let concept = '';
  // « SR5 Mook (Professional Rating 2) B A R S… »; a bare « SR5 » row follows the NPC's SR4A row, named before it.
  const sr = /\bSR(?:4A?|5)\s+((?:(?!\bSR\d).){0,120}?)\s*$/.exec(head);
  if (sr && !sr[1].trim() && sr4) {
    const rows = [...s.slice(Math.max(0, at - 4000), at).matchAll(SR4_HEAD)];
    const last = rows[rows.length - 1];
    if (last) return statName(s, Math.max(0, at - 4000) + (last.index ?? 0), false);
  }
  const meta = /\bMETATYPE:\s*([A-Z]+)\s*$/.exec(head);
  if (sr && sr[1].trim()) {
    name = sr[1];
    nameAt = at - head.length + sr.index;
  } else {
    let end = sr ? at - head.length + sr.index : meta ? at - head.length + meta.index : at;
    if (meta) metatype = METATYPES[meta[1]] || '';
    // « … SOLDIERS PROFESSIONAL RATING 4 », « Neo-Tribal Scouts (Professional Rating 3) »: the rating is not the name.
    const rating = /,?\s*\(?\s*PROFESSIONAL\s+RATING\s+(\d+)\s*\)?\s*$/i.exec(s.slice(Math.max(0, end - 60), end));
    if (rating) {
      concept = `Professional Rating ${rating[1]}`;
      end -= rating[0].length;
    }
    const run = upperRunBefore(s, end, 10);
    name = run.text;
    nameAt = run.text ? run.at : end;
    if (!run.text) {
      // « …his Shapechange spell Dog B A R S… »: capitalized words.
      const tc = /((?:[A-Z][\w’'\-]*\s){1,4})\*?\s*$/.exec(s.slice(Math.max(0, end - 80), end) + ' ');
      if (tc) {
        name = tc[1];
        nameAt = end - (tc[0].length - 1);
      } else {
        // « SLY CHANG Courier with a big mouth. SR4A B A R S… »: the last name in capitals followed by its description.
        const win = s.slice(Math.max(0, end - 600), end);
        const re = /(?:^|\s)((?:[A-Z][A-Z’'.\-]+\s){0,4}[A-Z][A-Z’'.\-]+)(?=\s+[A-Z]?[a-z(])/g;
        const label = new RegExp(`^(?:(?:${[...SCENE_PARTS, ...BLOCKS, 'GRUNTS AND MOVING TARGETS'].join('|')})\\s*)+`);
        let best = '';
        let bestAt = -1;
        for (let m = re.exec(win); m; m = re.exec(win)) {
          const cand = m[1].replace(label, '');
          if (cand && !/^(SR\d\S*|ESS|CM|AP|DV|[A-Z])$/.test(cand) && !NOT_CHAPTER.test(cand)) {
            best = cand;
            bestAt = m.index + m[0].length - cand.length;
          }
        }
        if (best) {
          name = best;
          nameAt = end - win.length + bestAt;
        }
      }
    }
  }
  name = name.replace(/^.*\b(?:GRUNTS AND MOVING TARGETS|CAST OF SHADOWS)\s+/i, '').replace(/^\d+\S*\s+/, '').replace(/^SR\d\S*\s+/, '');
  // A weapon or a number caught before the row (« LMG », « 8 ») is no name.
  if (name.replace(/[^A-Za-z]/g, '').length < 3) name = '';
  const pr = /\s*\((Professional Rating \d+)\)/i.exec(name);
  if (pr) {
    concept = pr[1];
    name = name.replace(pr[0], '');
  }
  // « DET. JARED QUINN MALE DWARF », « CHIMERA SNIPER HUMAN FEMALE », « HEAVIES MALE ORKS »: gender and metatype.
  const META = 'HUMANS?|ELF|ELVES|ELVEN|DWARF|DWARFS|DWARVES|ORKS?|TROLLS?';
  const gm = new RegExp(`(?:^|\\s+)(MALE|FEMALE)\\s+(${META})\\b.*$`, 'i').exec(name) || new RegExp(`(?:^|\\s+)(${META})\\s+(MALE|FEMALE)\\b.*$`, 'i').exec(name);
  if (gm) {
    const mt = (/HUMAN|ELF|ELVE|DWAR|ORK|TROLL/i.exec(gm[0]) || [''])[0].toUpperCase();
    metatype = { HUMAN: 'Humain', ELF: 'Elfe', ELVE: 'Elfe', DWAR: 'Nain', ORK: 'Ork', TROLL: 'Troll' }[mt] || metatype;
    name = name.slice(0, gm.index);
    if (!name.trim()) {
      const tc = /((?:[A-Z][a-z’'.\-]+\s){1,4})$/.exec(s.slice(Math.max(0, nameAt - 80), nameAt));
      if (tc) {
        name = tc[1];
        nameAt -= tc[0].length;
      }
    }
  }
  name = name.replace(/[*:,.\s]+$/, '').trim();
  return { name: /[a-z]/.test(name) ? name : titleCase(name), concept, metatype, nameAt };
}

function parseStat(st: Stat, folder: string, ref: string, i: number): Template {
  const b = st.block;
  const head = new RegExp(STAT_HEAD.source).exec(b);
  const cols = ['BOD', 'AGI', 'REA', 'STR', 'WIL', 'LOG', 'INT', 'CHA', ...squash(head?.[1] || '').split(' ').filter(Boolean).map((c) => COLUMN[c.toUpperCase()] || c.toUpperCase())];
  const attributes: Record<string, number> = { EDG: 1 };
  const augmented: Record<string, number> = {};
  let rest = head ? b.slice(head.index + head[0].length) : '';
  for (const col of cols) {
    const m = /^\s*(\d+(?:\.\d+)?)(?:\s*\((\+?)(\d+)\))?/.exec(rest);
    if (!m) break;
    rest = rest.slice(m[0].length);
    const base = Number(m[1]);
    if (col === 'DEP') continue;
    attributes[col] = col === 'ESS' ? base : Math.round(base);
    if (m[3] && col !== 'ESS') {
      const delta = m[2] ? Number(m[3]) : Number(m[3]) - base;
      if (delta) augmented[col] = delta;
    }
  }
  const field = (name: string): string => {
    const m = new RegExp(`\\b${name}\\s*:\\s*([\\s\\S]*?)(?=\\s\\b[A-Z][a-z]+(?:\\s\\(?[A-Za-z]+\\)?){0,3}\\s*:|$)`).exec(b);
    return m ? squash(m[1]) : '';
  };
  const ini = /(\d+)\s*\+\s*(\d)D6/.exec(field('Initiative'));
  const cm = /(\d+)(?:\s*\/\s*(\d+))?/.exec(field('Condition Monitor'));
  const skills: Array<{ id: string; name: string; rating: number; attr: string }> = [];
  for (const part of field('Skills(?: \\(Dice Pools\\))?').split(/,\s*/)) {
    const m = /^(.+?)\s+(\d+)(?:\s*\(.*\))?$/.exec(part.trim());
    if (!m) continue;
    const def = SKILL_ATTR.get(m[1].replace(/\s*\[.*$|\s*\(.*$/, '').trim().toLowerCase());
    if (!def || skills.some((x) => x.id === def.id)) continue;
    const a = (attributes[def.attr] || 0) + (augmented[def.attr] || 0);
    skills.push({ id: def.id, name: skillEn(def.id), rating: Math.max(0, Number(m[2]) - a), attr: def.attr });
  }
  const lines = b.replace(/\s+(?=\b[A-Z][a-z]+(?:\s\(?[A-Za-z]+\)?){0,3}\s*:)/g, '\n');
  return {
    id: `tpl${i + 1}`,
    type: 'npc',
    name: (st.name || `NPC ${i + 1}`).slice(0, 120),
    concept: st.concept,
    folder,
    metatype: st.metatype || 'Humain',
    description: `\`\`\`\n${lines.trim()}\n\`\`\`\n\n${ref}`,
    disposition: 'neutral',
    attributes,
    augmented,
    ...(ini ? { initiative: { dice: Number(ini[2]), bonus: Number(ini[1]) } } : {}),
    ...(cm ? { monitors: { physical: Number(cm[1]), ...(cm[2] ? { stun: Number(cm[2]) } : {}) } } : {}),
    skills,
  } as unknown as Template;
}

/** SR5 stat blocks between two offsets: each runs from its column row to the next NPC's name or the next heading. */
function statsIn(s: string, hits: Hit[], from: number, to: number): Stat[] {
  const rows = hits.filter((h) => h.kind === 'stat' && h.at >= from && h.at < to).map((h) => ({ h, ...statName(s, h.at) }));
  const stops = hits.filter((h) => h.kind !== 'stat' && h.at > from && h.at < to).map((h) => h.at);
  const out: Stat[] = [];
  rows.forEach((r, n) => {
    const next = rows[n + 1] ? Math.max(rows[n + 1].nameAt, r.h.at + 40) : to;
    const end = Math.min(next, stops.find((x) => x > r.h.at) ?? to, r.h.at + 3000, to);
    out.push({ name: r.name, concept: r.concept, metatype: r.metatype, nameAt: r.nameAt, at: r.h.at, block: squash(s.slice(r.h.at, end)) });
  });
  // The same NPC printed twice: keep the first.
  const seen = new Set<string>();
  return out.filter((x) => !x.name || (seen.has(x.name) ? false : (seen.add(x.name), true)));
}

// ---- Adventures ----

export function parseBook(book: BookText): ParseResult {
  const code = book.code;
  const name = book.name || code;
  const report: string[] = [];
  const pages = book.pages.filter((p) => p && typeof p.text === 'string');
  // Running titles only split a book without « Scene N: » headings (those print the scene's title on every page).
  const chList = chapters(pages, name, !pages.some((p) => /\bSCENE\s+\d/.test(p.text)));
  // A running title glued to the next page's first heading would become part of it: drop it from both page edges.
  const running = [...new Set(chList.map((c) => c.title))].map((t) => new RegExp(`^${escapeRe(t)}\\s+|\\s+${escapeRe(t)}$`, 'g'));
  const txt: Text = { s: '', marks: [] };
  for (const p of pages) {
    txt.marks.push({ at: txt.s.length, page: p.page ?? p.pdfPage });
    let t = isToc(p.text) ? '' : cleanPage(p.text, name);
    for (const re of running) t = t.replace(re, ' ').trim();
    txt.s += t + ' ';
  }
  const s = txt.s;
  const hits = headings(s);
  const folder = slug(name);
  const ref = (at: number, to?: number): string => {
    const a = pageAt(txt, at);
    const b = to !== undefined ? pageAt(txt, Math.max(at, to - 1)) : a;
    return a == null ? `📖 ${code}` : `📖 ${code} p. ${a}${b != null && b !== a ? `-${b}` : ''}`;
  };
  const hasScenes = (from: number, to: number) => hits.some((h) => h.at >= from && h.at < to && (h.kind === 'scene' || h.label === 'TELL IT TO THEM STRAIGHT'));

  // Adventures: the chapters that have scenes, else the whole book.
  const chs = chList.map((c) => ({ title: titleCase(c.title), at: txt.marks[c.page].at }));
  let advs = chs.map((c, i) => ({ title: c.title, from: c.at, to: chs[i + 1]?.at ?? s.length })).filter((a) => hasScenes(a.from, a.to));
  if (!advs.length && hasScenes(0, s.length)) advs = [{ title: name, from: 0, to: s.length }];
  if (!advs.length) report.push('No adventure found (no « Scene N: » or « Tell it to them straight » heading). Narrow it with --from / --to.');

  const packs: QuestPack[] = [];
  const slugs: string[] = [];
  for (const { title, from, to } of advs) {
    const inside = hits.filter((h) => h.at >= from && h.at < to);
    const tplFolder = `${code} — ${title}`.slice(0, 60);
    const statAt = (a: number, b: number) => inside.find((x) => x.kind === 'stat' && x.at > a && x.at < b);
    /** Prose of [a, b), cut before the first stat block (those become templates). */
    const prose = (a: number, b: number): string => {
      const st = statAt(a, b);
      return proseOf(s.slice(a, st ? statName(s, st.at).nameAt : b));
    };
    const blockText = (label: string): string => {
      const h = inside.find((x) => x.label === label);
      if (!h) return '';
      const end = inside.find((x) => x.at > h.at && (x.kind === 'block' || x.kind === 'scene'))?.at ?? to;
      const body = prose(h.end, end);
      return body ? `${body}\n\n${ref(h.at, end)}` : '';
    };

    // Scenes: the first « Scene N: » of each number (running headers and cross-references come later).
    let scenes: Hit[] = [];
    const seen = new Set<string>();
    // The heading proper is followed by a section (« Scan this »…); a cross-reference is not.
    const headed = (h: Hit) => inside.some((x) => x.kind === 'part' && x.at > h.at && x.at - h.end < 400);
    for (const h of inside) {
      if (h.kind !== 'scene' || !h.title || seen.has(h.label)) continue;
      const all = inside.filter((x) => x.kind === 'scene' && x.label === h.label && x.title);
      seen.add(h.label);
      scenes.push(all.find(headed) || h);
    }
    scenes.sort((a, b) => a.at - b.at);
    // No « Scene N: »: each « Tell it to them straight » opens a part, titled by the capitals before it.
    if (!scenes.length) {
      scenes = inside
        .filter((h) => h.label === 'TELL IT TO THEM STRAIGHT')
        .map((h, i) => {
          const t = upperRunBefore(s, h.at, 8);
          const ok = t.text && !NOT_CHAPTER.test(t.text) && t.text.length > 3;
          return { ...h, kind: 'scene' as const, label: '', title: ok ? t.text : `Part ${i + 1}`, at: ok ? t.at : h.at, end: ok ? t.at : h.at };
        });
    }
    const firstScene = scenes[0]?.at ?? to;

    const handouts: Handout[] = [];
    const phases: QuestPhase[] = scenes.map((sc, i) => {
      const end = Math.min(scenes[i + 1]?.at ?? to, inside.find((x) => x.at > sc.at && x.kind === 'block')?.at ?? to);
      const label = sc.label ? `Scene ${sc.label}: ${titleCase(sc.title || '')}` : titleCase(sc.title || '');
      const parts = inside.filter((x) => x.kind === 'part' && x.at >= sc.at && x.at < end);
      const chunks: string[] = [];
      const bodyStart = sc.label ? sc.end + (sc.title || '').length : sc.at + (sc.title || '').length;
      const lead = prose(bodyStart, parts[0]?.at ?? end);
      if (lead.length > 20) chunks.push(lead);
      parts.forEach((p, k) => {
        const body = prose(p.end, parts[k + 1]?.at ?? end);
        if (!body) return;
        if (p.label === 'TELL IT TO THEM STRAIGHT') {
          handouts.push({ id: `ho${handouts.length + 1}`, title: `${label} — read-aloud`.slice(0, 200), body: `${body}\n\n${ref(p.at)}`, image: '', revealedTo: [], ts: 0, gmNotes: '' } as Handout);
          chunks.push(`### ${PART_LABEL[p.label]}\n\n${body.replace(/^/gm, '> ')}`);
        } else chunks.push(`### ${PART_LABEL[p.label]}\n\n${body}`);
      });
      chunks.push(ref(sc.at, end));
      return { id: `p${i + 1}`, title: label.slice(0, 200), text: chunks.join('\n\n'), done: false };
    });

    const synopsis = blockText('MISSION SYNOPSIS') || blockText('PLOT SYNOPSIS');
    const background = blockText('ADVENTURE BACKGROUND');
    const rewards = blockText('PICKING UP THE PIECES');
    const legwork = blockText('LEGWORK');
    // The chapter's opening (before its first heading) when it has no synopsis: the hook.
    const firstHead = inside.find((x) => x.kind !== 'stat')?.at ?? to;
    const opening = !synopsis && !background ? prose(from, Math.min(firstHead, firstScene)).replace(new RegExp(`^${escapeRe(title)}\\s*`, 'i'), '') : '';
    const stats = statsIn(s, hits, from, to);
    const templates = stats.map((st, i) => parseStat(st, tplFolder, ref(st.at), i));
    const summary = [
      opening ? `${opening}\n\n${ref(from, Math.min(firstHead, firstScene))}` : '',
      background ? `## Background\n\n${background}` : '',
      synopsis ? `## Synopsis\n\n${synopsis}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const act: CampaignAct = { id: 'a1', title, summary: '' };
    const quest = {
      id: 'q1',
      actId: 'a1',
      title,
      status: 'upcoming',
      summary: summary || ref(from, to),
      phases,
      npcs: templates.map((t) => t.id),
      maps: [],
      rewards,
      gmNotes: legwork ? `## Legwork\n\n${legwork}` : '',
      doc: '',
    } as unknown as Quest;
    const short = squash((synopsis || background || opening).replace(/\*\*/g, '').replace(/📖.*$/s, '')).slice(0, 600);
    const pages_ = ref(from, to).replace('📖 ', '');
    packs.push({
      format: 'shadowrun-table/quest',
      version: 1,
      exportedAt: 0,
      meta: {
        kind: 'run',
        title,
        summary: short ? `${short}${short.length >= 600 ? '…' : ''}` : '',
        author: 'Catalyst Game Labs',
        license: LICENSE,
        source: `${name}, ${pages_.replace(`${code} `, '')}`,
        lang: 'en',
        tags: ['official', code],
        players: '',
        rewards: '',
      },
      acts: [act],
      quests: [quest],
      handouts,
      threads: [],
      news: [],
      templates,
      actors: [],
      maps: [],
      docs: [],
      files: {},
    } as QuestPack);
    let sl = slug(title);
    while (slugs.includes(sl)) sl += '-2';
    slugs.push(sl);
    report.push(
      `${title} (${pages_}): ${phases.length} scene(s), ${handouts.length} read-aloud, ${templates.length} NPC(s)` +
        (templates.length ? ` — ${templates.map((t) => t.name).join(', ')}` : '') +
        (rewards ? '' : ' · no « Picking up the pieces »'),
    );
  }
  return { folder, packs, slugs, report };
}

/** A rulebook index file (runtime/books/index/<CODE>.json) as a BookText, printed pages from library.json's offsets. */
export function bookFromIndex(
  index: { code?: string; texts?: string[] },
  lib: { books?: Array<{ code: string; name?: string; offset?: number; offsets?: Array<{ fromPrinted: number; offset: number }> | null }> } | null,
  pdfToPrinted: (book: { offset?: number; offsets?: Array<{ fromPrinted: number; offset: number }> | null }, pdfPage: number) => number | null,
): BookText {
  const code = String(index.code || '');
  const entry = lib?.books?.find((b) => b.code === code) || { code, offset: 0, offsets: null };
  return {
    code,
    name: entry.name || code,
    pages: (index.texts || []).map((text, i) => ({ pdfPage: i + 1, page: pdfToPrinted(entry, i + 1), text: String(text || '') })),
  };
}
