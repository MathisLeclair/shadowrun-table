// Turns the indexed text of an SR5 adventure book (Sprawl Wilds, Splintered State, the adventures of Lockdown…) into
// quest packs. Pure: no Node or DOM APIs, so it can also be bundled for a quick check in a browser.
//
// The page text is flat (one line per page, as the rulebook index stores it). Two layouts:
//   missions      « . . . TITLE . . . » chapter bands (Shadowrun Missions) or the whole book, with
//                 SCENE N: TITLE → SCAN THIS · TELL IT TO THEM STRAIGHT · HOOKS · BEHIND THE SCENES · PUSHING THE
//                 ENVELOPE · DEBUGGING, and MISSION SYNOPSIS · PLOT SYNOPSIS · PICKING UP THE PIECES · LEGWORK…
//                 → one pack per adventure, a phase per scene (a lone opening scene: a prelude of each mission)
//   campaigns     no « Scene N: », a table of contents with pages (Lockdown): adventures and their sections
//                 (INTRO, TELL IT…, BEHIND THE SCENES + sub-entries, EVENT N, CLIMAX, PICKING UP THE PIECES, CHARACTERS…)
//                 → one campaign pack, an act per adventure, a phase per section, the whole Character Trove
//   stat blocks   « [SR5 Name] B A R S W L I C [E|Edg] [M|R] Ess 6(7) 4 3(5) … Initiative: 8+3D6 … Skills: … Weapons: … »
//                 → bestiary templates: attributes, initiative, monitors, skills, weapons, armor, gear, 'ware, magic,
//                 matched to the catalogue by name; the whole block stays in the description.
// « Tell it to them straight » boxes also become hidden handouts. Every text carries its book and page (📖 CODE p. N).
import type { CampaignAct, Handout, QuestPack, QuestPhase, Quest, Template } from '../../shared/types.ts';
import { SKILLS, SKILL_GROUPS, skillEn } from '../../shared/sr5.ts';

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
/** A name in capitals, in title case: acronyms (MCT, QZ, III) stay, « MCNULTY » → McNulty, « O’CONNOR » → O’Connor. */
const nameCase = (s: string): string =>
  s
    .split(' ')
    .map((w) => ((/^[A-Z]{2,}$/.test(w) && (!/[AEIOUY]/.test(w) || /^(UCAS|CAS|NAN|YNT)$/.test(w))) || /^[IVX]+$/.test(w) ? w : titleCase(w).replace(/^(Mc|O’|O')([a-z])/, (_m, a: string, b: string) => a + b.toUpperCase())))
    .join(' ')
    .replace(/(?!^)\b(A|An|And|The|Of|In|On|At|To|For|Or|By|With)\b/g, (w) => w.toLowerCase());
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A table of contents (dot leaders followed by page numbers): no adventure text there. */
const isToc = (text: string): boolean => (text.match(/(?:\.\s?){4,}\s*\d+/g) || []).length >= 4;

/** Page text without its running header (folio, book name, dot leaders, « >> BOOK << » bands, chapter bands). */
export function cleanPage(text: string, bookName: string, folio?: number | null): string {
  let t = ` ${squash(text)} `;
  // « 12 SCENE 1: YOU KNOW THE DRILL >> SPLINTERED STATE << »: a band near the top, with the scene's running title.
  const band = t.slice(0, 160).search(/>>[^<>]{2,60}<<|<<[^<>]{2,60}>>/);
  if (band >= 0) t = ' ' + t.slice(band).replace(/^(>>[^<>]{2,60}<<|<<[^<>]{2,60}>>)/, ' ');
  // No band: « PLOT SYNOPSIS 5 unbeknownst to everyone… », a heading in capitals then the folio, mid-sentence.
  else if (folio) t = t.replace(new RegExp(`^(\\s*(?:[A-Z][A-Z0-9’'&:,\\-]*\\s+){1,8})${folio}\\s+(?=[a-z])`), '$1');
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

const UPPER_WORD = /^[A-Z0-9("“][A-Z0-9’'&:!?,.\-–/()#"“”]*$/;
const isUpper = (w: string): boolean => UPPER_WORD.test(w) && (/[A-Z]{2}|^[A-Z]$/.test(w) || /^\(?\d+\)?[,.]?$/.test(w) || /^([A-Z]\.){2,}$/.test(w));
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
export function headings(s: string): Hit[] {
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
    // The first word right after a heading is printed in small caps: « unbeknownst to everyone » → « Unbeknownst ».
    .replace(/^[a-z]/, (c) => c.toUpperCase())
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

const META_RE = 'HUMANS?|ELF|ELVES|ELVEN|DWARF|DWARFS|DWARVES|ORKS?|TROLLS?';
const META_ANY = `${META_RE}|${META_RE.toLowerCase()}|Humans?|Elf|Elves|Elven|Dwarfs?|Dwarves|Orks?|Trolls?`;
const metaName = (w: string): string => {
  const mt = (/HUMAN|ELF|ELVE|DWAR|ORK|TROLL/i.exec(w) || [''])[0].toUpperCase();
  return ({ HUMAN: 'Humain', ELF: 'Elfe', ELVE: 'Elfe', DWAR: 'Nain', ORK: 'Ork', TROLL: 'Troll' } as Record<string, string>)[mt] || '';
};
const NAME_LABELS = new RegExp(`^(?:(?:${[...SCENE_PARTS, ...BLOCKS, 'GRUNTS AND MOVING TARGETS', 'CHARACTERS', 'NOTE'].join('|')})\\s*)+`);
/** Not a name: a label, a column or vehicle stat, « Force 6 », an all-caps word of 3 letters or fewer (LMG, CSI…). */
const notName = (n: string, short = false): boolean => {
  const t = n.trim();
  const letters = t.replace(/[^A-Za-z]/g, '');
  return (
    letters.length < (short ? 2 : 3) ||
    (!short && !/[a-z]/.test(t) && !/\s/.test(t) && letters.length <= 3) ||
    /NOISE LEVEL|^(SR\d|ESS\b|METATYPE|FORCE\s*\d|HANDL|SPEED|ACCEL|PROFESSIONAL RATING|CONNECTION RATING|MALE\b|FEMALE\b)/i.test(t) ||
    NOT_CHAPTER.test(t)
  );
};
/** « BLACK KNIGHT MAGE BLACK KNIGHT HEAVIES »: two headings glued, the last one is this block's. */
const deglue = (n: string): string => {
  const w = n.split(' ');
  for (let i = w.length - 1; i > 0; i--) if (w[i] === w[0] && w[0].length > 2) return w.slice(i).join(' ');
  return n;
};

/**
 * The NPC a stat block belongs to, from the text before its column row (never before `floor`, the previous block's
 * row). Names come in many layouts: « SR5 Mook (Professional Rating 2) », « DET. JARED QUINN MALE DWARF »,
 * « IRFAN AZIZ Male ork, Connection 3 …a long description… », « NAME CONCEPT description… METATYPE: HUMAN ».
 */
export function statName(s: string, at: number, floor = 0, sr4 = true): Omit<Stat, 'at' | 'block'> {
  const head = s.slice(Math.max(floor, at - 200), at);
  let name = '';
  let nameAt = at;
  let metatype = '';
  let concept = '';
  // « SR5 Mook (Professional Rating 2) B A R S… »; a bare « SR5 » row follows the NPC's SR4A row, named before it.
  const sr = /\bSR(?:4A?|5)\s+((?:(?!\bSR\d).){0,120}?)\s*$/.exec(head);
  if (sr && !sr[1].trim() && sr4) {
    const lo = Math.max(floor, at - 4000);
    const rows = [...s.slice(lo, at).matchAll(SR4_HEAD)];
    const last = rows[rows.length - 1];
    if (last) return statName(s, lo + (last.index ?? 0), floor, false);
  }
  let end = sr ? at - head.length + sr.index : at;
  if (sr && sr[1].trim()) {
    name = sr[1];
    nameAt = end;
  } else {
    // Between the name and the row: « METATYPE: HUMAN », « MALE ORKS, PROFESSIONAL RATING 5 », « FEMALE HUMAN, CONNECTION RATING 4 ».
    for (;;) {
      const tail = s.slice(Math.max(floor, end - 80), end);
      let m: RegExpExecArray | null;
      if ((m = /,?\s*\(?\s*(PROFESSIONAL|CONNECTION)\s+RATING\s+(\d+)\s*\)?\s*$/i.exec(tail))) concept ||= `${titleCase(m[1])} Rating ${m[2]}`;
      else if ((m = /\bMETATYPE:\s*([A-Z]+)\s*$/.exec(tail))) metatype ||= metaName(m[1]);
      else if ((m = /,\s*(Force\s+\d+)\s*$/i.exec(tail))) concept ||= titleCase(m[1]);
      else if ((m = new RegExp(`(?:^|\\s)(?:(?:MALE|FEMALE)\\s+(?:${META_RE})|(?:${META_RE})\\s+(?:MALE|FEMALE))\\s*$`).exec(tail))) metatype ||= metaName(m[0]);
      if (!m) break;
      end -= m[0].length;
    }
    // « Tonks Ork male sprawl ganger B A R S… »: name, metatype, gender and concept on one line.
    const line = /(?:^|[\]).\d]\s)((?:[A-Z][\w’'“”".\-]*\s){1,4})(Human|Elf|Dwarf|Ork|Troll)\s+(male|female)\b([^.\]]{0,60}?)\s*$/.exec(s.slice(Math.max(floor, end - 120), end));
    if (line && !notName(line[1], true)) {
      name = line[1].trim();
      metatype ||= metaName(line[2]);
      concept ||= squash(line[4]);
      nameAt = end - line[0].length + line[0].indexOf(line[1]);
      end = nameAt;
    }
    const run = upperRunBefore(s, end, 10);
    const runName = deglue(run.text.replace(NAME_LABELS, ''));
    const tc = /((?:(?:[A-Z]|\d+[A-Z])[\w’'\-]*,?\s(?:of\s|the\s)?){1,5}(?:\([A-Z][^()]{0,30}\)\s)?)\*?\s*$/.exec(s.slice(Math.max(floor, end - 80), end) + ' ');
    if (name) {
      // Found on its « Name Metatype gender concept » line.
    } else if (runName && run.at >= floor && !notName(runName)) {
      name = runName;
      nameAt = run.at + run.text.length - runName.length;
    } else if (tc && !notName(tc[1])) {
      // « …his Shapechange spell Dog B A R S… », « Demon Rat (Gamma) B A R S… »: capitalized words.
      name = tc[1];
      nameAt = end - (tc[0].length - 1);
    } else {
      const lo = Math.max(floor, end - 6000);
      const win = s.slice(lo, end);
      const NAME = `((?:[A-Z“"][A-Z’'.“”"\\-]+\\s){0,4}[A-Z“"][A-Z’'.“”"\\-]+)`;
      // The character's heading, far before its row (a long description in between).
      const heads = [...win.matchAll(new RegExp(`${NAME}(?:\\s*\\([^()]{0,40}\\))?\\s+(?:MALE|FEMALE|Male|Female)\\s+(?:${META_ANY})\\b`, 'g'))];
      // Else the last name in capitals (2+ words, or one of 5+ letters) followed by its description.
      const prose = [...win.matchAll(new RegExp(`(?:^|\\s)${NAME}(\\s*\\((?:PROFESSIONAL|Professional)\\s+(?:RATING|Rating)\\s+\\d+\\))?(?=\\s+(?:[A-Z]?[a-z(]|[AI]\\s+[a-z]))`, 'g'))];
      const pick = (list: RegExpMatchArray[], short: boolean) =>
        list
          .map((m) => ({ m, n: deglue(m[1].replace(NAME_LABELS, '')) }))
          .filter(({ n }) => !notName(n, short) && (short || /\s/.test(n) || n.replace(/[^A-Z]/g, '').length >= 5))
          .pop();
      // « VIC Male troll, Connection 2 »: a short name is fine next to its gender and metatype.
      const best = pick(heads, true) || pick(prose, false);
      if (best) {
        name = best.n;
        nameAt = lo + (best.m.index ?? 0) + best.m[0].indexOf(best.m[1]) + best.m[1].length - best.n.length;
        const pr = /RATING\s+(\d+)/i.exec(best.m[2] || '');
        if (pr) concept ||= `Professional Rating ${pr[1]}`;
        if (!metatype) metatype = metaName(best.m[0].slice(best.m[1].length));
      }
    }
  }
  name = name.replace(/^.*\b(?:GRUNTS AND MOVING TARGETS|CAST OF SHADOWS)\s+/i, '').replace(/^\d+\S*\s+/, '').replace(/^SR\d\S*\s+/, '');
  const pr = /\s*\((Professional Rating \d+)\)/i.exec(name);
  if (pr) {
    concept = titleCase(pr[1]);
    name = name.replace(pr[0], '');
  }
  // « GORGEOUS GEORGE (PISSED OFF ORK BOUNCER) »: the role goes to the concept.
  const role = /\s*\(([A-Z][A-Z’'\- ]+\s[A-Z][A-Z’'\- ]+)\)\s*$/.exec(name);
  if (role) {
    concept ||= titleCase(role[1]);
    name = name.slice(0, role.index);
  }
  // « CHIMERA SNIPER HUMAN FEMALE » inline: gender and metatype.
  const gm = new RegExp(`(?:^|\\s+)(?:(?:MALE|FEMALE)\\s+(?:${META_RE})|(?:${META_RE})\\s+(?:MALE|FEMALE))\\b.*$`, 'i').exec(name);
  if (gm) {
    metatype = metaName(gm[0]) || metatype;
    name = name.slice(0, gm.index);
  }
  // « Shedim, Force 6 »: the Force goes to the concept; a section label glued after the name goes away.
  const force = /,?\s*(Force\s+\d+)\s*$/i.exec(name);
  if (force) {
    concept ||= titleCase(force[1]);
    name = name.slice(0, force.index);
  }
  name = name.replace(new RegExp(`\\s+(?:${SCENE_PARTS.join('|')})$`), '').replace(/^OF SHADOWS\s+/i, '');
  name = name.replace(/[*:,.\s]+$/, '').trim();
  if (notName(name, true)) name = '';
  return { name: /[a-z]/.test(name) ? name : nameCase(name), concept, metatype, nameAt };
}

/** Catalog items the gear of a stat block is matched against (data/catalog/*.json), by name. */
export interface CatalogEntry {
  id: string;
  name: string;
  category?: string;
  stats?: Record<string, unknown>;
}
export interface Catalog {
  weapons?: CatalogEntry[];
  armor?: CatalogEntry[];
  spells?: CatalogEntry[];
  powers?: CatalogEntry[];
  qualities?: CatalogEntry[];
  cyberware?: CatalogEntry[];
  bioware?: CatalogEntry[];
}
const normName = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const catalogIndex = new WeakMap<CatalogEntry[], Map<string, CatalogEntry>>();
/** The catalog item named `name` (case, punctuation, a trailing parenthesis or rating ignored). */
function findItem(list: CatalogEntry[] | undefined, name: string): CatalogEntry | undefined {
  if (!list?.length) return undefined;
  let idx = catalogIndex.get(list);
  if (!idx) {
    idx = new Map();
    for (const it of list) if (!idx.has(normName(it.name))) idx.set(normName(it.name), it);
    catalogIndex.set(list, idx);
  }
  const tries = [name, name.replace(/\s*[([].*$/, ''), name.replace(/\s+\d+$/, ''), name.replace(/\s*[([].*$/, '').replace(/\s+\d+$/, '')];
  for (const t of tries) {
    const hit = idx.get(normName(t));
    if (hit) return hit;
  }
  return undefined;
}

/** Labels of a stat block's fields, with or without their colon (« Skills: », « Active Skills », « Gear »). */
const FIELDS = [
  'Condition Monitor', 'Physical Initiative', 'Matrix Initiative', 'Astral Initiative', 'AR Initiative', 'Initiative', 'Movement', 'Limits', 'Armor',
  'Active Skills', 'Knowledge Skills', 'Language Skills', 'Skills', 'Qualities', 'ualities', 'Augmentations', 'Gear', 'Weapons', 'Spells',
  'Optional Powers', 'Powers', 'Weaknesses', 'Weakness', 'Complex Forms', 'Living Persona', 'Vehicles', 'Drones', 'Programs', 'Notes', 'Cyberdeck',
];
const FIELD_RE = new RegExp(`(?:^|\\s)(${FIELDS.map((f) => f.replace(/ /g, '\\s+')).join('|')})(\\s*\\([A-Za-z][^()]*\\))?\\s*(:)?(?=\\s)`, 'g');
/** Each field's value: the text up to the next field label. */
function statFields(b: string): Map<string, { value: string; note: string }> {
  const marks: Array<{ label: string; note: string; at: number; end: number }> = [];
  for (const m of b.matchAll(FIELD_RE)) {
    const label = squash(m[1]).replace(/^ualities$/, 'Qualities').replace(/^Weakness$/, 'Weaknesses');
    const after = b.slice((m.index ?? 0) + m[0].length);
    // Without its colon a label must look like one: « Armor 12 », never « Armor jacket »; « Gear Armor vest… ».
    if (!m[3] && /^(Armor|Initiative|Physical Initiative|Matrix Initiative|Condition Monitor)$/.test(label) && !/^\s*\d/.test(after)) continue;
    // « Heavy Weapons 7 » is a skill: a label without its colon is followed by a capital (or a number for the ones above).
    else if (!m[3] && !/^(Armor|Initiative|Physical Initiative|Matrix Initiative|Condition Monitor)$/.test(label) && !/^\s*[A-Z(]/.test(after)) continue;
    marks.push({ label, note: m[2] ? squash(m[2]) : '', at: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }
  const out = new Map<string, { value: string; note: string }>();
  marks.forEach((mk, k) => {
    if (out.has(mk.label)) return;
    out.set(mk.label, { value: squash(b.slice(mk.end, marks[k + 1]?.at ?? b.length)), note: mk.note });
  });
  return out;
}
/** Split on commas outside parentheses and brackets. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of s) {
    if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && depth > 0) depth--;
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => squash(x)).filter((x) => x && x !== '—' && x !== '-');
}
const num = (s: string | undefined): number | null => {
  const m = /[+\-–—]?\d+/.exec(s || '');
  return m ? Number(m[0].replace(/[–—]/, '-')) : null;
};

/** Weapon category (as printed) → skill and kind. */
const WEAPON_SKILL: Array<[RegExp, string, 'melee' | 'ranged']> = [
  [/blade|sword|knife/i, 'blades', 'melee'],
  [/club|baton|staff/i, 'clubs', 'melee'],
  [/unarmed|natural weapon/i, 'unarmed_combat', 'melee'],
  [/exotic melee|whip/i, 'exotic_weapon', 'melee'],
  [/machine pistol|smg|submachine|assault rifle|carbine/i, 'automatics', 'ranged'],
  [/pistol|hold-?out|taser/i, 'pistols', 'ranged'],
  [/shotgun|sniper|rifle/i, 'longarms', 'ranged'],
  [/lmg|mmg|hmg|machine gun|cannon|launcher|missile|heavy/i, 'heavy_weapons', 'ranged'],
  [/grenade|throw/i, 'throwing_weapons', 'ranged'],
  [/bow/i, 'archery', 'ranged'],
  [/exotic/i, 'exotic_weapon', 'ranged'],
];

/** « Ruger Super Warhawk [Heavy Pistol, Acc 5, DV 9P, AP –2, SS, RC —, 6(cy), w/ laser sight] » → a Weapon. */
function parseWeapons(value: string, catalog: Catalog | undefined, nextId: () => string, spill: string[] = []): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const m of value.matchAll(/([^[\]]*?)\s*\[([^\]]*)\]/g)) {
    let name = squash(m[1]).replace(/^(?:or|and|,)\s+/i, '').replace(/^[,;]\s*/, '');
    let qty = 1;
    const q = /^(\d+)\s*(?:x\s+)?(?=[A-Za-z])/i.exec(name) || null;
    if (q) {
      qty = Number(q[1]);
      name = name.slice(q[0].length);
    }
    const q2 = /\s*\((\d+)\)$/.exec(name);
    if (q2) {
      qty = Number(q2[1]);
      name = name.slice(0, q2.index);
    }
    // « [Grenade Launcher, …] » with no name of its own: the under-barrel launcher of the weapon before.
    if (!name) name = out.length ? `${String(out[out.length - 1].name)} — ${squash(m[2].split(',')[0])}` : squash(m[2].split(',')[0]);
    const parts = splitTop(m[2]);
    const category = parts[0] || '';
    let cat = findItem(catalog?.weapons, name);
    // « Armored vest Stoner-Ares M202 »: the gear item before the weapon has no comma after it.
    const words = name.split(' ');
    for (let k = 1; !cat && k < words.length - 1; k++) {
      const hit = findItem(catalog?.weapons, words.slice(k).join(' '));
      if (hit) {
        cat = hit;
        spill.push(words.slice(0, k).join(' '));
        name = words.slice(k).join(' ');
      }
    }
    const cst = (cat?.stats || {}) as Record<string, unknown>;
    const [, skill, kind] = WEAPON_SKILL.find(([re]) => re.test(category)) || [null, String(cst.skill || 'pistols'), cst.type === 'melee' ? 'melee' : 'ranged'];
    const w: Record<string, unknown> = {
      id: nextId(),
      name,
      category,
      kind,
      skill,
      accuracy: cst.accuracy ?? '',
      damage: String(cst.damage || ''),
      ap: cst.ap ?? 0,
      mode: '',
      rc: Number(cst.rc) || 0,
      ammo: String(cst.ammo || ''),
      reach: Number(cst.reach) || 0,
      ...(cat ? { catalogId: cat.id } : {}),
      ...(qty > 1 ? { qty } : {}),
    };
    const notes: string[] = [];
    for (const p of parts.slice(1)) {
      let k: RegExpExecArray | null;
      if ((k = /^Acc(?:uracy)?\s+(\d+)/i.exec(p))) w.accuracy = Number(k[1]);
      else if ((k = /^Reach\s+(.+)$/i.exec(p))) w.reach = num(k[1]) ?? 0;
      else if ((k = /^(?:DV\s+)?(\(?(?:STR|\d)[^,]*?[PS](?:\s*\(\w+\))?)$/i.exec(p)) && /\d|STR/.test(k[1])) w.damage = k[1].replace(/\s+/g, '');
      else if ((k = /^AP\s+(.+)$/i.exec(p))) w.ap = /half/i.test(k[1]) ? '-half' : (num(k[1]) ?? 0);
      else if (/^(SS|SA|BF|FA|SA\/BF|SA\/BF\/FA|BF\/FA|SS\/SA|SA\/FA)(\s*\/\s*(SS|SA|BF|FA))*$/i.test(p.replace(/\s+/g, ''))) w.mode = p.replace(/\s+/g, '').toUpperCase();
      else if ((k = /^RC\s+(.*)$/i.exec(p))) w.rc = num(k[1]) ?? 0;
      else if ((k = /^(?:ammo\s+)?(\d+\s*\((?:c|m|d|b|cy|ml|belt)\))/i.exec(p))) w.ammo = k[1].replace(/\s+/g, '');
      else notes.push(p.replace(/^w\/\s*/i, ''));
    }
    if (notes.length) w.notes = notes.join(', ');
    out.push(w);
  }
  return out;
}

const GROUP_ID = (label: string): string => normName(label).replace(/ /g, '_');

function parseStat(st: Stat, folder: string, ref: string, i: number, catalog?: Catalog): Template {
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
  const fields = statFields(b);
  const field = (name: string): string => fields.get(name)?.value || '';
  let n = 0;
  const id = (p: string) => () => `${p}${++n}`;

  // « Initiative: 8+3D6 », « Initiative 9 (10) + 2D6 » (augmented in brackets), « Physical Initiative 8 + 2D6 ».
  const ini = /(\d+)(?:\s*\((\d+)\))?\s*\+\s*(\d)\s*D6/i.exec(field('Initiative') || field('Physical Initiative'));
  const cm = /(\d+)(?:\s*\/\s*(\d+))?/.exec(field('Condition Monitor'));

  // Skills: dice pools in Shadowrun Missions (« Skills (Dice Pools): », or every value ≥ its attribute), ratings elsewhere.
  const skillField = fields.get('Active Skills') || fields.get('Skills');
  const raw = splitTop(skillField?.value || '')
    .map((part) => /^(.+?)\s+(\d+)(?:\s*\(([^)]*)\))?\s*$/.exec(part))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => {
      const label = squash(m[1]);
      const spec = /\(([^)]+)\)/.exec(label)?.[1] || '';
      const base = label.replace(/\s*[([].*$/, '').trim();
      // « Close Combat skill group 7 », or a bare group name (« Athletics 3 ») that is no skill.
      const g = /^(.+?)\s+skill\s+group$/i.exec(base)?.[1] || (!SKILL_ATTR.has(base.toLowerCase()) && SKILL_GROUPS[GROUP_ID(base)] ? base : '');
      return { label, base, spec, group: g ? GROUP_ID(g) : '', value: Number(m[2]), extra: m[3] || '' };
    });
  const attrOf = (a: string) => (attributes[a] || 0) + (augmented[a] || 0);
  const defOf = (base: string) => SKILL_ATTR.get(base.toLowerCase());
  const pools =
    /dice\s*pool/i.test(skillField?.note || '') ||
    (!fields.has('Active Skills') &&
      !raw.some((r) => /^\+\d/.test(r.extra)) &&
      raw.every((r) => {
        const d = r.group ? SKILLS.find((k) => k.group === r.group) : defOf(r.base);
        return !d || r.value >= attrOf(d.attr);
      }));
  const skills: Array<Record<string, unknown>> = [];
  const knowledge: Array<Record<string, unknown>> = [];
  const add = (sid: string, attr: string, value: number, spec: string, group = '') => {
    if (skills.some((x) => x.id === sid)) return;
    skills.push({ id: sid, name: skillEn(sid), rating: Math.max(0, pools ? value - attrOf(attr) : value), attr, ...(spec ? { spec } : {}), ...(group ? { group } : {}) });
  };
  for (const r of raw) {
    if (r.group) {
      for (const k of SKILLS.filter((x) => x.group === r.group)) add(k.id, k.attr, r.value, '', r.group);
      continue;
    }
    const def = defOf(r.base);
    if (def) add(def.id, def.attr, r.value, r.spec);
    // « Seattle Politics 10 », « Arabic 7 »: knowledge and languages mixed in the skills (their pool counts LOG or INT).
    else knowledge.push({ id: `k${knowledge.length + 1}`, name: r.label, rating: Math.max(1, pools ? r.value - attrOf('LOG') : r.value), type: 'interest' });
  }
  for (const [label, type] of [['Knowledge Skills', 'interest'], ['Language Skills', 'language']] as const) {
    for (const part of splitTop(field(label))) {
      const m = /^(.+?)\s+(N|\d+)\b/.exec(part);
      knowledge.push({ id: `k${knowledge.length + 1}`, name: m ? m[1] : part, rating: m && m[2] !== 'N' ? Number(m[2]) : 1, type, ...(m?.[2] === 'N' ? { native: true } : {}) });
    }
  }

  // Gear, armor, 'ware, magic.
  const nextW = id('w');
  // « Gear: Armored vest Stoner-Ares M202 [MMG, Acc 5, DV 10P…] »: a weapon in the gear list.
  const gearWeapon = /[^,[\]]*\[[^\]]*\bDV\b[^\]]*\]/g;
  const spill: string[] = [];
  const weapons = parseWeapons(`${field('Weapons')} ${(field('Gear').match(gearWeapon) || []).join(' ')}`, catalog, nextW, spill);
  const gearItems = [...splitTop(field('Gear').replace(gearWeapon, ',')), ...spill];
  const armorTotal = num(field('Armor'));
  const armorItem = gearItems.find((g) => findItem(catalog?.armor, g) || /\b(armor|armored|vest|lined coat|jacket|clothing|suit|duster|coat)\b/i.test(g));
  const armor: Array<Record<string, unknown>> = [];
  if (armorTotal) {
    const cat = armorItem ? findItem(catalog?.armor, armorItem) : undefined;
    const extra = armorItem ? /\s*\[(.*)\]\s*$/.exec(armorItem) : null;
    armor.push({ id: 'a1', name: armorItem ? armorItem.replace(/\s*\[.*\]\s*$/, '') : 'Armor', rating: armorTotal, equipped: true, ...(extra ? { notes: extra[1] } : {}), ...(cat ? { catalogId: cat.id } : {}) });
  }
  const gear = gearItems
    .filter((g) => g !== armorItem)
    .map((g, k) => {
      const q = /^(\d+)\s*(?:x\s+)?(?=[A-Za-z])/i.exec(g);
      return { id: `g${k + 1}`, name: q ? g.slice(q[0].length) : g, qty: q ? Number(q[1]) : 1 };
    });
  const augmentations = splitTop(field('Augmentations')).map((x, k) => {
    const cat = findItem(catalog?.cyberware, x) || findItem(catalog?.bioware, x);
    return { id: `x${k + 1}`, name: x, essence: 0, ...(cat ? { catalogId: cat.id } : {}) };
  });
  const spells = splitTop(field('Spells')).map((x, k) => {
    const cat = findItem(catalog?.spells, x);
    const cs = (cat?.stats || {}) as Record<string, string>;
    return { id: `s${k + 1}`, name: x, category: cat?.category || '', type: cs.type || '', range: cs.range || '', duration: cs.duration || '', drain: cs.dv || '', ...(cat ? { catalogId: cat.id } : {}) };
  });
  const powers = [...splitTop(field('Powers')), ...splitTop(field('Optional Powers'))].map((x, k) => {
    const cat = findItem(catalog?.powers, x);
    const lvl = /\s(\d+)$/.exec(x.replace(/\s*\(.*\)$/, ''));
    return { id: `p${k + 1}`, name: x, ...(lvl ? { level: Number(lvl[1]) } : {}), ...(cat ? { catalogId: cat.id } : {}) };
  });
  const qualities = [
    ...splitTop(field('Qualities')).map((x) => ({ x, weak: false })),
    ...splitTop(field('Weaknesses')).map((x) => ({ x, weak: true })),
  ].map(({ x, weak }, k) => {
    const cat = findItem(catalog?.qualities, x);
    const cs = (cat?.stats || {}) as Record<string, unknown>;
    return { id: `q${k + 1}`, name: x, karma: Number(cs.karma) || 0, positive: weak ? false : cs.positive !== false, ...(cat ? { catalogId: cat.id } : {}) };
  });

  const lines = b.replace(/\s+(?=\b[A-Z][a-z]+(?:\s\(?[A-Za-z]+\)?){0,3}\s*:)/g, '\n');
  const notes = field('Notes');
  return {
    id: `tpl${i + 1}`,
    type: 'npc',
    name: (st.name || `NPC ${i + 1}`).slice(0, 120),
    concept: st.concept,
    folder,
    metatype: st.metatype || 'Humain',
    description: `\`\`\`\n${lines.trim()}\n\`\`\`\n\n${ref}`,
    ...(notes ? { gmNotes: notes } : {}),
    disposition: 'neutral',
    attributes,
    augmented,
    ...(ini ? { initiative: { dice: Number(ini[3]), bonus: Number(ini[2] || ini[1]) } } : {}),
    ...(cm ? { monitors: { physical: Number(cm[1]), ...(cm[2] ? { stun: Number(cm[2]) } : {}) } } : {}),
    skills,
    knowledge,
    weapons,
    armor,
    gear,
    augmentations,
    spells,
    powers,
    qualities,
  } as unknown as Template;
}

/** Where the adventure's prose takes over after a stat block: 16 words in a row outside brackets with no comma or colon. */
function proseStart(s: string, from: number, to: number): number {
  const re = /\S+/g;
  re.lastIndex = from;
  let depth = 0;
  let run = 0;
  let runAt = from;
  for (let m = re.exec(s); m && m.index < to; m = re.exec(s)) {
    const w = m[0];
    if (depth === 0) {
      if (run === 0) runAt = m.index;
      run++;
      if (run >= 16) return runAt;
    }
    depth = Math.max(0, depth + (w.match(/[[(]/g) || []).length - (w.match(/[\])]/g) || []).length);
    if (depth > 0 || /[,:;\])]$/.test(w) || /^\d/.test(w)) run = 0;
  }
  return to;
}

/** SR5 stat blocks between two offsets: each runs from its column row to the next NPC's name or the next heading. */
function statsIn(s: string, hits: Hit[], from: number, to: number, nameOf: (at: number) => ReturnType<typeof statName>): Stat[] {
  const rows = hits.filter((h) => h.kind === 'stat' && h.at >= from && h.at < to).map((h) => ({ h, ...nameOf(h.at) }));
  const stops = hits.filter((h) => h.kind !== 'stat' && h.at > from && h.at < to).map((h) => h.at);
  const out: Stat[] = [];
  rows.forEach((r, n) => {
    const next = rows[n + 1] ? Math.max(rows[n + 1].nameAt, r.h.at + 40) : to;
    const end = Math.min(next, stops.find((x) => x > r.h.at) ?? to, r.h.at + 3000, to, proseStart(s, r.h.at, to));
    out.push({ name: r.name, concept: r.concept, metatype: r.metatype, nameAt: r.nameAt, at: r.h.at, block: squash(s.slice(r.h.at, end)) });
  });
  // The same NPC printed twice: keep the first.
  const seen = new Set<string>();
  return out.filter((x) => !x.name || (seen.has(x.name) ? false : (seen.add(x.name), true)));
}

// ---- Table of contents ----

interface TocEntry {
  title: string;
  page: number;
  upper: boolean;
}
/** Section titles of a TOC adventure (Lockdown): never an adventure's own title. */
const TOC_SECTION = /^(INTRODUCTION TO THE ADVENTURES?|INTRODUCTION|INTRO|WHAT'S UP,? CHUMMER\??|SETUP|TELL IT TO THEM STRAIGHT|BEHIND THE SCENES|EVENT \d+|CLIMAX|SEQUELS|CHARACTERS|LOCATIONS|PICKING UP THE PIECES|IT'S A WRAP)$/;
const TOC_STOP = /^(GAME INFORMATION|CHARACTER TROVE|FAMILIAR FACES|INDEX|APPENDIX)/;
const tocKey = (t: string): string => squash(t.replace(/[’‘]/g, "'")).toUpperCase();

/**
 * The table of contents when it prints page numbers without dot leaders (« BEANTOWN BOUND 150 INTRODUCTION TO THE
 * ADVENTURES 152 Taking a call… 153 »): its entries in order, and the pages it sits on.
 */
export function tocOf(pages: BookPage[]): { entries: TocEntry[]; pages: Set<number> } {
  const entries: TocEntry[] = [];
  const on = new Set<number>();
  pages.slice(0, 12).forEach((p, i) => {
    const t = squash(p.text).replace(/>>[^<>]*<\s?<|<\s?<[^<>]*>>/g, ' ');
    const found = [...t.matchAll(/(\S.*?)\s(\d{2,3})(?=\s|$)/g)];
    if (found.length < 15) return;
    on.add(i);
    for (const m of found) {
      const title = squash(m[1]).replace(/[:.]$/, '').replace(/^(?:TABLE OF )?CONTENTS\s+/i, '');
      if (title.length >= 2 && title.length <= 90) entries.push({ title, page: Number(m[2]), upper: !/[a-z]/.test(title) });
    }
  });
  // Page numbers never go back: anything else is front matter caught by the pattern.
  const out: TocEntry[] = [];
  for (const e of entries) if (!out.length || e.page >= out[out.length - 1].page) out.push(e);
  return { entries: out, pages: on };
}

// ---- Adventures ----

/** One adventure: an act with its quest, before it goes in a pack. */
interface Unit {
  title: string;
  from: number;
  to: number;
  summary: string;
  short: string;
  phases: QuestPhase[];
  handouts: Handout[];
  rewards: string;
  gmNotes: string;
  npcs: string[];
  templates: Template[];
}

const readAloud = (id: string, title: string, body: string): Handout =>
  ({ id, title: title.slice(0, 200), body, image: '', revealedTo: [], ts: 0, gmNotes: '' }) as Handout;
const sceneOrder = (h: Hit): number => {
  const m = /^(\d+)([A-Z]?)$/.exec(h.label);
  return m ? Number(m[1]) + (m[2] ? (m[2].charCodeAt(0) - 64) / 100 : 0) : 999;
};

export function parseBook(book: BookText, opts: { catalog?: Catalog } = {}): ParseResult {
  const code = book.code;
  const name = book.name || code;
  const report: string[] = [];
  const pages = book.pages.filter((p) => p && typeof p.text === 'string');
  const hasSceneHeads = pages.some((p) => /\bSCENE\s+\d/.test(p.text));
  const toc = tocOf(pages);
  // Running titles only split a book without « Scene N: » headings (those print the scene's title on every page).
  const chList = chapters(pages, name, !hasSceneHeads);
  // A running title glued to the next page's first heading would become part of it: drop it from both page edges.
  const running = [...new Set(chList.map((c) => c.title))].map((t) => new RegExp(`^${escapeRe(t)}\\s+|\\s+${escapeRe(t)}$`, 'g'));
  const txt: Text = { s: '', marks: [] };
  pages.forEach((p, i) => {
    txt.marks.push({ at: txt.s.length, page: p.page ?? p.pdfPage });
    let t = isToc(p.text) || toc.pages.has(i) ? '' : cleanPage(p.text, name, p.page);
    for (const re of running) t = t.replace(re, ' ').trim();
    txt.s += t + ' ';
  });
  const s = txt.s;
  const hits = headings(s);
  const folder = slug(name);
  // Each stat block's NPC, never looked for before the previous block's row.
  const statRows = hits.filter((h) => h.kind === 'stat').map((h) => h.at);
  const names = new Map<number, ReturnType<typeof statName>>();
  const nameOf = (at: number) => {
    if (!names.has(at)) names.set(at, statName(s, at, [...statRows].reverse().find((x) => x < at) ?? 0));
    return names.get(at)!;
  };
  const ref = (at: number, to?: number): string => {
    const a = pageAt(txt, at);
    const b = to !== undefined ? pageAt(txt, Math.max(at, to - 1)) : a;
    return a == null ? `📖 ${code}` : `📖 ${code} p. ${a}${b != null && b !== a ? `-${b}` : ''}`;
  };
  /** Prose of [a, b), cut before the first stat block (those become templates). */
  const prose = (a: number, b: number): string => {
    const st = hits.find((x) => x.kind === 'stat' && x.at > a && x.at < b);
    return proseOf(s.slice(a, st ? Math.max(a, nameOf(st.at).nameAt) : b));
  };
  const markAt = (page: number): number => {
    const k = txt.marks.findIndex((m) => m.page === page);
    return k < 0 ? -1 : k;
  };

  // ---- Adventures by the table of contents (Lockdown): no « Scene N: », sections listed with their pages. ----
  const tocAdvs: Array<{ title: string; entries: TocEntry[] }> = [];
  if (!hasSceneHeads) {
    const uppers = toc.entries.filter((e) => e.upper);
    let cur: { title: string; entries: TocEntry[] } | null = null;
    for (const e of toc.entries) {
      const key = tocKey(e.title);
      if (e.upper && !TOC_SECTION.test(key)) {
        const next = uppers[uppers.indexOf(e) + 1];
        // An adventure opens with its introduction or its read-aloud (« CROSSING THE ROAD » then « PICKING UP… » is a section).
        if (next && /^(INTRO|WHAT'S UP|SETUP|TELL IT)/.test(tocKey(next.title)) && !TOC_STOP.test(key)) {
          cur = { title: e.title, entries: [e] };
          tocAdvs.push(cur);
          continue;
        }
        if (TOC_STOP.test(key)) cur = null;
      }
      cur?.entries.push(e);
    }
  }
  const tocMode = tocAdvs.length > 0;

  // ---- Templates ----
  // TOC books keep one bestiary for the whole book (Character Trove included); missions keep theirs per adventure.
  const bookFolder = `${code} — ${name}`.slice(0, 60);
  let bookTemplates: Template[] = [];
  const statPage = new Map<string, number | null>();
  if (tocMode) {
    const stats = statsIn(s, hits, 0, s.length, nameOf);
    // Blocks whose name the text lost: the Character Trove's TOC names them, page by page, in order.
    const trove = toc.entries.findIndex((e) => /^CHARACTER TROVE/.test(tocKey(e.title)));
    if (trove >= 0) {
      const end = toc.entries.findIndex((e, k) => k > trove && e.upper);
      const tocNames = toc.entries.slice(trove + 1, end < 0 ? undefined : end).filter((e) => !e.upper);
      const tokens = (x: string) => normName(x).split(' ').filter((w) => w.length >= 4);
      const byPage = new Map<number, string[]>();
      for (const e of tocNames) byPage.set(e.page, [...(byPage.get(e.page) || []), e.title]);
      // A name the TOC puts on a page whose block runs onto the next one: still free there.
      let carry: string[] = [];
      for (const [page, list0] of byPage) {
        const list = [...list0, ...carry];
        const here = stats.filter((st) => pageAt(txt, st.at) === page);
        // A block's name is a TOC name when all its words are in it (« Sean McNulty » ⊂ « Knights of Rage, Sean McNulty »).
        const same = (a: string, b: string) => tokens(a).length > 0 && tokens(a).every((w) => tokens(b).includes(w));
        // The page's TOC names that no block took go to its blocks without a name, and to those whose name read from the
        // text matches none (« Executive Director of Project Analysis » is Aaron Creech: that becomes the concept).
        const free = list.filter((n) => !here.some((st) => st.name && same(st.name, n)));
        const odd = here.filter((st) => !st.name || !list.some((n) => same(st.name, n)));
        const targets = odd.length <= free.length ? odd : here.filter((st) => !st.name);
        targets.forEach((st) => {
          if (!free.length) return;
          if (st.name && !st.concept) st.concept = st.name;
          st.name = free.shift()!;
        });
        carry = free.filter((n) => list0.includes(n));
      }
    }
    bookTemplates = stats.map((st, i) => parseStat(st, bookFolder, ref(st.at), i, opts.catalog));
    stats.forEach((st, i) => statPage.set(bookTemplates[i].id, pageAt(txt, st.at)));
  }

  const units: Unit[] = [];
  if (tocMode) {
    for (const adv of tocAdvs) {
      // Where each entry starts in the text: its title, searched from its page.
      let last = 0;
      const located = adv.entries.map((e) => {
        const k = markAt(e.page);
        const lo = Math.max(last, k < 0 ? last : (txt.marks[Math.max(0, k - 1)]?.at ?? 0));
        const hi = k < 0 ? s.length : (txt.marks[k + 2]?.at ?? s.length);
        const re = new RegExp(e.title.replace(/[’']/g, '’').split(' ').map((w) => escapeRe(w).replace(/’/g, "['’]")).join('\\s+'), e.upper ? '' : 'i');
        const m = re.exec(s.slice(lo, hi));
        const at = m ? lo + (m.index ?? 0) : k < 0 ? last : Math.max(last, txt.marks[k].at);
        last = at + 1;
        return { e, at, end: m ? at + m[0].length : at };
      });
      const advEnd = (() => {
        const nextAdv = tocAdvs[tocAdvs.indexOf(adv) + 1];
        const stop = toc.entries.find((e) => e.page >= adv.entries[adv.entries.length - 1].page && e.upper && TOC_STOP.test(tocKey(e.title)));
        const page = nextAdv ? nextAdv.entries[0].page : stop?.page;
        const k = page !== undefined ? markAt(page) : -1;
        return k < 0 ? s.length : txt.marks[k].at;
      })();
      const from = located[0].at;
      const sections = located.filter((x, k) => k > 0 && x.e.upper);
      const title = titleCase(adv.title);
      const phases: QuestPhase[] = [];
      const handouts: Handout[] = [];
      const intro: string[] = [];
      const rewards: string[] = [];
      const notes: string[] = [];
      const chars: string[] = [];
      const addPhase = (t: string, body: string, a: number, b: number) => {
        if (body) phases.push({ id: `p${phases.length + 1}`, title: t.slice(0, 200), text: `${body}\n\n${ref(a, b)}`, done: false });
      };
      sections.forEach((sec, k) => {
        const endAt = sections[k + 1]?.at ?? advEnd;
        const key = tocKey(sec.e.title);
        const label = titleCase(sec.e.title.replace(/[’']/g, '’'));
        const subs = located.filter((x) => !x.e.upper && x.at > sec.at && x.at < endAt);
        const body = prose(sec.end, endAt);
        if (/^(INTRODUCTION|INTRO|WHAT'S UP)/.test(key)) intro.push(`## ${label}\n\n${body}\n\n${ref(sec.at, endAt)}`);
        else if (/^(PICKING UP THE PIECES|IT'S A WRAP)/.test(key)) rewards.push(`${key.startsWith('PICKING') ? '' : `## ${label}\n\n`}${body}\n\n${ref(sec.at, endAt)}`);
        else if (/^(SEQUELS|LOCATIONS)/.test(key)) notes.push(`## ${label}\n\n${body}\n\n${ref(sec.at, endAt)}`);
        else if (key === 'CHARACTERS') {
          chars.push(s.slice(sec.at, endAt));
          notes.push(`## ${label}\n\n${body}\n\n${ref(sec.at, endAt)}`);
        } else if (key === 'TELL IT TO THEM STRAIGHT') {
          handouts.push(readAloud(`ho${handouts.length + 1}`, `${title} — read-aloud`, `${body}\n\n${ref(sec.at, endAt)}`));
          addPhase(label, body.replace(/^/gm, '> '), sec.at, endAt);
        } else if (key === 'BEHIND THE SCENES' && subs.length) {
          // One phase per place or step the GM's section walks through (« Investigating Seattle », « Boston Madhouse »…).
          addPhase(label, prose(sec.end, subs[0].at), sec.at, subs[0].at);
          subs.forEach((sub, j) => {
            const subEnd = subs[j + 1]?.at ?? endAt;
            addPhase(`${label} — ${sub.e.title.replace(/:$/, '')}`, prose(sub.end, subEnd), sub.at, subEnd);
          });
        } else addPhase(label, body, sec.at, endAt);
      });
      const opening = prose(located[0].end, sections[0]?.at ?? advEnd);
      // NPCs: the trove entries the adventure names, and those its « (Character Trove, p. N) » references point to.
      const text = ` ${normName(s.slice(from, advEnd))} `;
      const pagesRef = new Set([...chars.join(' ').matchAll(/\bp\.\s*(\d{2,3})/g)].map((m) => Number(m[1])));
      const npcs = bookTemplates
        .filter((t) => {
          const n = normName(t.name || '');
          const named = n.length >= 4 && (n.includes(' ') || n.length >= 5) && text.includes(` ${n} `);
          return named || (pagesRef.has(statPage.get(t.id) ?? -1) && chars.some((c) => normName(c).includes(n.split(' ')[0] || '~')));
        })
        .map((t) => t.id);
      const summary = [opening ? `${opening}\n\n${ref(from, sections[0]?.at ?? advEnd)}` : '', ...intro].filter(Boolean).join('\n\n');
      units.push({
        title,
        from,
        to: advEnd,
        summary,
        short: squash((opening || intro[0] || '').replace(/\*\*|^## .*$/gm, '').replace(/📖.*$/s, '')),
        phases,
        handouts,
        rewards: rewards.join('\n\n'),
        gmNotes: notes.join('\n\n'),
        npcs,
        templates: [],
      });
    }
  } else {
    // ---- Missions (Sprawl Wilds, Splintered State): chapters with « Scene N: » headings, else the whole book. ----
    const hasScenes = (from: number, to: number) => hits.some((h) => h.at >= from && h.at < to && (h.kind === 'scene' || h.label === 'TELL IT TO THEM STRAIGHT'));
    const chs = chList.map((c) => ({ title: titleCase(c.title), at: txt.marks[c.page].at }));
    let advs = chs.map((c, i) => ({ title: c.title, from: c.at, to: chs[i + 1]?.at ?? s.length })).filter((a) => hasScenes(a.from, a.to));
    if (!advs.length && hasScenes(0, s.length)) advs = [{ title: name, from: 0, to: s.length }];
    for (const { title, from, to } of advs) {
      const inside = hits.filter((h) => h.at >= from && h.at < to);
      const tplFolder = `${code} — ${title}`.slice(0, 60);
      const blockText = (label: string): string => {
        const h = inside.find((x) => x.label === label);
        if (!h) return '';
        const end = inside.find((x) => x.at > h.at && (x.kind === 'block' || x.kind === 'scene'))?.at ?? to;
        const body = prose(h.end, end);
        return body ? `${body}\n\n${ref(h.at, end)}` : '';
      };
      // Scenes: one per number, in number order (the layout can print Scene 6 before Scene 5). A running header or a
      // cross-reference repeats « Scene N: »: the heading proper is followed by a section (« Scan this »…).
      let scenes: Hit[] = [];
      const seen = new Set<string>();
      const headed = (h: Hit) => inside.some((x) => x.kind === 'part' && x.at > h.at && x.at - h.end < 400);
      for (const h of inside) {
        if (h.kind !== 'scene' || !h.title || seen.has(h.label)) continue;
        const all = inside.filter((x) => x.kind === 'scene' && x.label === h.label && x.title);
        seen.add(h.label);
        scenes.push(all.find(headed) || h);
      }
      const byPos = [...scenes].sort((a, b) => a.at - b.at);
      scenes.sort((a, b) => sceneOrder(a) - sceneOrder(b) || a.at - b.at);
      // No « Scene N: »: each « Tell it to them straight » opens a part, titled by the capitals before it.
      if (!scenes.length) {
        scenes = inside
          .filter((h) => h.label === 'TELL IT TO THEM STRAIGHT')
          .map((h, i) => {
            const t = upperRunBefore(s, h.at, 8);
            const ok = t.text && !NOT_CHAPTER.test(t.text) && t.text.length > 3;
            return { ...h, kind: 'scene' as const, label: '', title: ok ? t.text : `Part ${i + 1}`, at: ok ? t.at : h.at, end: ok ? t.at : h.at };
          });
        byPos.push(...scenes);
      }
      const firstScene = byPos[0]?.at ?? to;
      const handouts: Handout[] = [];
      const phases: QuestPhase[] = scenes.map((sc, i) => {
        // A scene runs to the next scene in the book's own order (not the number order) or the next block.
        const nextAt = byPos.find((x) => x.at > sc.at)?.at ?? to;
        const end = Math.min(nextAt, inside.find((x) => x.at > sc.at && x.kind === 'block')?.at ?? to);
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
            handouts.push(readAloud(`ho${handouts.length + 1}`, `${label} — read-aloud`, `${body}\n\n${ref(p.at)}`));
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
      const templates = statsIn(s, hits, from, to, nameOf).map((st, i) => parseStat(st, tplFolder, ref(st.at), i, opts.catalog));
      units.push({
        title,
        from,
        to,
        summary: [opening ? `${opening}\n\n${ref(from, Math.min(firstHead, firstScene))}` : '', background ? `## Background\n\n${background}` : '', synopsis ? `## Synopsis\n\n${synopsis}` : '']
          .filter(Boolean)
          .join('\n\n'),
        short: squash((synopsis || background || opening).replace(/\*\*/g, '').replace(/📖.*$/s, '')),
        phases,
        handouts,
        rewards,
        gmNotes: legwork ? `## Legwork\n\n${legwork}` : '',
        npcs: templates.map((t) => t.id),
        templates,
      });
    }
    // « Arrival » (Sprawl Wilds): a lone scene with no rewards and no NPCs before the missions is an optional prelude
    // for runners new to the city: it opens each mission instead of being a pack of its own.
    const prelude = units.length > 1 ? units.find((u) => u.phases.length === 1 && !u.rewards && !u.templates.length) : undefined;
    if (prelude) {
      units.splice(units.indexOf(prelude), 1);
      for (const u of units) {
        u.phases.unshift({ ...prelude.phases[0], id: 'p0', title: `${prelude.phases[0].title} (optional prelude: ${prelude.title})`.slice(0, 200) });
        for (const h of prelude.handouts) u.handouts.unshift({ ...h, id: `ho0${h.id.slice(2)}` });
      }
      report.push(`${prelude.title}: optional prelude, added as the first phase of each mission`);
    }
  }
  if (!units.length) report.push('No adventure found (no « Scene N: » or « Tell it to them straight » heading, no adventure in the table of contents). Narrow it with --from / --to.');

  // ---- Packs ----
  const packs: QuestPack[] = [];
  const slugs: string[] = [];
  const questOf = (u: Unit, k: number): Quest =>
    ({
      id: `q${k + 1}`,
      actId: `a${k + 1}`,
      title: u.title,
      status: 'upcoming',
      summary: u.summary || ref(u.from, u.to),
      phases: u.phases,
      npcs: u.npcs,
      maps: [],
      rewards: u.rewards,
      gmNotes: u.gmNotes,
      doc: '',
    }) as unknown as Quest;
  const packOf = (kind: 'run' | 'campaign', title: string, short: string, pagesRef: string, list: Unit[], templates: Template[]): QuestPack => {
    const sum = short.slice(0, 600);
    return {
      format: 'shadowrun-table/quest',
      version: 1,
      exportedAt: 0,
      meta: {
        kind,
        title,
        summary: sum ? `${sum}${short.length > 600 ? '…' : ''}` : '',
        author: 'Catalyst Game Labs',
        license: LICENSE,
        source: `${name}, ${pagesRef.replace(`${code} `, '')}`,
        lang: 'en',
        tags: ['official', code],
        players: '',
        rewards: '',
      },
      acts: list.map((u, k) => ({ id: `a${k + 1}`, title: u.title, summary: '' }) as CampaignAct),
      quests: list.map(questOf),
      // Handout ids stay unique across the acts of a campaign.
      handouts: list.flatMap((u, k) => u.handouts.map((h) => ({ ...h, id: list.length > 1 ? `a${k + 1}-${h.id}` : h.id }))),
      threads: [],
      news: [],
      templates,
      actors: [],
      maps: [],
      docs: [],
      files: {},
    } as QuestPack;
  };
  const line = (u: Unit, tpl: Template[]) =>
    `${u.title} (${ref(u.from, u.to).replace('📖 ', '')}): ${u.phases.length} phase(s), ${u.handouts.length} read-aloud, ${u.npcs.length} NPC(s)` +
    (u.npcs.length ? ` — ${u.npcs.map((id) => tpl.find((t) => t.id === id)?.name).join(', ')}` : '') +
    (u.rewards ? '' : ' · no « Picking up the pieces »');
  if (tocMode && units.length) {
    // The adventures of a sourcebook follow each other (Lockdown: « this and the next three chapters »): one campaign.
    const pagesRef = ref(units[0].from, units[units.length - 1].to).replace('📖 ', '');
    packs.push(packOf('campaign', name, units.map((u, k) => `${k + 1}. ${u.title}`).join(' · ') + (units[0].short ? ` — ${units[0].short}` : ''), pagesRef, units, bookTemplates));
    slugs.push(slug(name));
    report.push(`Campaign « ${name} »: ${units.length} adventure(s), one act each; ${bookTemplates.length} NPC template(s) (the whole bestiary of the book)`);
    for (const u of units) report.push(line(u, bookTemplates));
  } else {
    for (const u of units) {
      packs.push(packOf('run', u.title, u.short, ref(u.from, u.to).replace('📖 ', ''), [u], u.templates));
      let sl = slug(u.title);
      while (slugs.includes(sl)) sl += '-2';
      slugs.push(sl);
      report.push(line(u, u.templates));
    }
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
