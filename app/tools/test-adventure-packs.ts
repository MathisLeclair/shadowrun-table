// Adventure → quest pack converter (tools/lib/adventure-parse.ts) on synthetic pages laid out like Catalyst's
// adventures (no book text here), and the « build » command on them. No server. Run: node tools/test-adventure-packs.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bookFromIndex, cleanPage, parseBook, type BookText } from './lib/adventure-parse.ts';
import { checkPack } from '../server/lib/quest-pack.ts';
import { pdfToPrinted } from '../server/lib/books/offsets.ts';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL - ${name}\n  ${(err as Error).stack}`);
  }
};

const dots = '. . . . . . . . . . . . . . . . . . . . .';
const page = (n: number, body: string) => ({ pdfPage: n + 2, page: n, text: `${n} Test Missions TEST MISSIONS${dots} ${body}` });
// Two missions with « . . . TITLE . . . » bands, scenes, sections and SR5 stat blocks (one after its SR4A row).
const missions: BookText = {
  code: 'TM',
  name: 'Test Missions',
  pages: [
    page(1, 'CONTENTS Writing: Somebody. Credits and thanks to everyone who helped.'),
    page(2, '. . . FIRST BLOOD . . . MISSION SYNOPSIS The runners are hired to find a missing courier in the Barrens. PICKING UP THE PIECES nothing yet'.replace(' PICKING UP THE PIECES nothing yet', '')),
    page(3, 'SCENE 1: THE MEET SCAN THIS Mr. Johnson waits in a noodle bar. TELL IT TO THEM STRAIGHT The rain never stops in Redmond. A suit waves you over. BEHIND THE SCENES Johnson offers 3,000 nuyen each. PUSHING THE ENVELOPE Add a second team. DEBUGGING If they refuse, the courier dies.'),
    page(4, 'SCENE 2: INTO THE BARRENS SCAN THIS The trail leads to a gang squat. TELL IT TO THEM STRAIGHT Burnt-out cars line the street. BEHIND THE SCENES The gangers want the courier too. GRUNTS SR5 Mook (Professional Rating 2) B A R S W L I C Ess 6 4 3 6 3 3 3 4 6 Initiative: 6+1D6 Condition Monitor: 11 Limits: Physical 6 Armor: 9 Skills: Pistols 8, Perception 5, Etiquette 2 Weapons: Ares Predator V [Heavy Pistol, DV 8P]'),
    page(5, 'PICKING UP THE PIECES Each runner gets 6 Karma and 3,000 nuyen. LEGWORK Contacts know the courier as Sly. CAST OF SHADOWS SLY CHANG Courier with a big mouth. SR4A B A R S C I L W Ess 3 4 4 3 4 3 3 3 6 SR5 B A R S W L I C Ess 3 4 4(5) 3 3 3 3 4 6 Initiative: 7+1D6 Condition Monitor: 10 Skills: Running 6, Sneaking 7'),
    page(6, '. . . SECOND WIND . . . MISSION SYNOPSIS A favor for a fixer goes wrong. SCENE 1: A CALL SCAN THIS The fixer calls at night. TELL IT TO THEM STRAIGHT Your commlink buzzes. BEHIND THE SCENES She needs a package moved. PICKING UP THE PIECES 4 Karma each.'),
    page(7, '. . . HANDOUTS . . . Player handout text.'),
    // The table of contents lists the bands too: the last band of each title wins.
  ],
};
missions.pages.splice(1, 0, page(1, '. . . FIRST BLOOD . . . . . . SECOND WIND . . .'));

test('cleanPage drops the folio, the running header and the dot leaders', () => {
  assert.equal(cleanPage(`9 Test Missions TEST MISSIONS${dots} SCENE 2: INTO THE BARRENS`, 'Test Missions'), 'SCENE 2: INTO THE BARRENS');
  assert.equal(cleanPage('12 SCENE 1: YOU KNOW THE DRILL >> TEST MISSIONS << they refuse', 'Test Missions'), 'they refuse');
});

test('one pack per mission, scenes as phases, read-aloud as hidden handouts', () => {
  const r = parseBook(missions);
  assert.equal(r.folder, 'test-missions');
  assert.deepEqual(r.slugs, ['first-blood', 'second-wind']);
  assert.equal(r.packs.length, 2);
  const [a, b] = r.packs.map((p) => checkPack(JSON.parse(JSON.stringify(p))));
  assert.equal(a.meta.kind, 'run');
  assert.equal(a.meta.title, 'First Blood');
  assert.equal(a.meta.lang, 'en');
  assert.match(a.meta.license, /never share/i);
  assert.match(a.meta.source, /^Test Missions, p\. 2-5$/);
  assert.match(a.meta.summary, /missing courier/);
  const q = a.quests[0];
  assert.equal(q.actId, a.acts[0].id);
  assert.deepEqual(q.phases.map((p) => p.title), ['Scene 1: The Meet', 'Scene 2: Into the Barrens']);
  assert.match(q.phases[0].text, /### Scan this\n\nMr\. Johnson waits/);
  assert.match(q.phases[0].text, /> The rain never stops/);
  assert.match(q.phases[0].text, /### Pushing the envelope\n\nAdd a second team\./);
  assert.match(q.phases[0].text, /📖 TM p\. 3$/);
  assert.doesNotMatch(q.phases[1].text, /B A R S/, 'stat blocks stay out of the scene text');
  assert.match(q.rewards, /6 Karma/);
  assert.match(q.gmNotes, /## Legwork[\s\S]*Sly/);
  assert.match(q.summary, /## Synopsis/);
  assert.equal(a.handouts.length, 2);
  assert.equal(a.handouts[0].title, 'Scene 1: The Meet — read-aloud');
  assert.deepEqual(a.handouts[0].revealedTo, []);
  assert.equal(b.meta.title, 'Second Wind');
  assert.equal(b.quests[0].phases.length, 1);
  assert.match(r.report[0], /First Blood \(TM p\. 2-5\): 2 scene\(s\), 2 read-aloud, 2 NPC\(s\) — Mook, Sly Chang/);
});

test('SR5 stat blocks become templates: attributes, augmented, initiative, monitor, skill ratings', () => {
  const [a] = parseBook(missions).packs;
  assert.equal(a.templates.length, 2);
  const [mook, sly] = a.templates as any[];
  assert.equal(mook.name, 'Mook');
  assert.equal(mook.concept, 'Professional Rating 2');
  assert.equal(mook.folder, 'TM — First Blood');
  assert.deepEqual(
    { BOD: mook.attributes.BOD, AGI: mook.attributes.AGI, CHA: mook.attributes.CHA, ESS: mook.attributes.ESS },
    { BOD: 6, AGI: 4, CHA: 4, ESS: 6 },
  );
  assert.deepEqual(mook.initiative, { dice: 1, bonus: 6 });
  assert.deepEqual(mook.monitors, { physical: 11 });
  // Dice pools minus the linked attribute: Pistols 8 − AGI 4, Perception 5 − INT 3, Etiquette 2 − CHA 4 → 0.
  assert.deepEqual(mook.skills.map((k: any) => [k.id, k.rating]), [['pistols', 4], ['perception', 2], ['etiquette', 0]]);
  assert.match(mook.description, /```\n[\s\S]*Weapons: Ares Predator V[\s\S]*```\n\n📖 TM p\. 4/);
  assert.deepEqual(a.quests[0].npcs, [mook.id, sly.id]);
  // The bare SR5 row of an NPC printed after its SR4A row is named before the SR4A row.
  assert.equal(sly.name, 'Sly Chang');
  assert.equal(sly.attributes.REA, 4);
  assert.deepEqual(sly.augmented, { REA: 1 });
  assert.deepEqual(sly.skills.map((k: any) => [k.id, k.rating]), [['running', 3], ['sneaking', 3]]);
});

test('no chapter bands: the whole book is one adventure; no scenes at all: nothing', () => {
  const one = parseBook({ code: 'ONE', name: 'One Shot', pages: [page(3, 'PLOT SYNOPSIS A job. SCENE 0: START SCAN THIS Go. SCENE 1: END SCAN THIS Stop. LEGWORK Ask around.')] });
  assert.equal(one.packs.length, 1);
  assert.equal(one.packs[0].meta.title, 'One Shot');
  assert.deepEqual(one.packs[0].quests[0].phases.map((p) => p.title), ['Scene 0: Start', 'Scene 1: End']);
  const none = parseBook({ code: 'SB', name: 'Sourcebook', pages: [page(5, 'ADVENTURE HOOKS Some ideas, no scenes.')] });
  assert.equal(none.packs.length, 0);
  assert.match(none.report[0], /No adventure found/);
});

test('a sourcebook adventure without « Scene N: »: chapters from the running footer, parts from « Tell it to them straight »', () => {
  const foot = (n: number, body: string, title: string) => ({ pdfPage: n, page: n, text: `${body} ${title}` });
  const r = parseBook({
    code: 'SBK',
    name: 'Source Book',
    pages: [
      foot(8, 'Fluff about the city.', 'CITY GUIDE'),
      foot(9, 'Fluff.', 'CITY GUIDE'),
      foot(10, 'Fluff.', 'CITY GUIDE'),
      foot(11, 'More fluff.', 'CITY GUIDE'),
      foot(12, 'TAKING THE JOB TELL IT TO THEM STRAIGHT A fixer calls you. BEHIND THE SCENES The job is a trap.', 'BEANTOWN BLUES'),
      foot(13, 'The trap closes.', 'BEANTOWN BLUES'),
      foot(14, 'More trap.', 'BEANTOWN BLUES'),
      foot(15, 'PICKING UP THE PIECES 5 Karma.', 'BEANTOWN BLUES'),
    ],
  });
  assert.deepEqual(r.slugs, ['beantown-blues']);
  const q = r.packs[0].quests[0];
  assert.deepEqual(q.phases.map((p) => p.title), ['Taking the Job']);
  assert.match(q.phases[0].text, /> A fixer calls you\./);
  assert.match(q.rewards, /5 Karma/);
});

test('a rulebook index file reads with library.json offsets', () => {
  const b = bookFromIndex({ code: 'TM', texts: ['cover', 'intro', 'SCENE 1: X'] }, { books: [{ code: 'TM', name: 'Test Missions', offset: 1 }] }, pdfToPrinted);
  assert.equal(b.name, 'Test Missions');
  assert.deepEqual(b.pages.map((p) => [p.pdfPage, p.page]), [[1, null], [2, 1], [3, 2]]);
});

test('build: rulebook index + library.json in quests/_sources → one folder of packs, rebuilt each time', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-adv-'));
  try {
    fs.mkdirSync(path.join(dir, '_sources', 'index'), { recursive: true });
    // The server's own files: texts per PDF page; printed page = PDF page − 2.
    fs.writeFileSync(path.join(dir, '_sources', 'index', 'TM.json'), JSON.stringify({ v: 1, code: 'TM', pages: missions.pages.length, texts: missions.pages.map((p) => p.text) }));
    fs.writeFileSync(path.join(dir, '_sources', 'library.json'), JSON.stringify({ books: [{ code: 'TM', name: 'Test Missions', offset: 2 }] }));
    fs.mkdirSync(path.join(dir, 'test-missions'));
    fs.writeFileSync(path.join(dir, 'test-missions', '09-stale.quest.json'), '{}');
    const run = () =>
      execFileSync(process.execPath, [...process.execArgv, 'tools/adventure-packs.ts', 'build'], {
        cwd: path.join(path.dirname(fileURLToPath(import.meta.url)), '..'),
        env: { ...process.env, SR_QUEST_DIR: dir },
        encoding: 'utf8',
      });
    const out = run();
    assert.match(out, /TM — Test Missions: 2 pack\(s\) in quests\/test-missions\//);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'test-missions')).sort(), ['01-first-blood.quest.json', '02-second-wind.quest.json']);
    const pack = checkPack(JSON.parse(fs.readFileSync(path.join(dir, 'test-missions', '01-first-blood.quest.json'), 'utf8')));
    // Array index 2 = PDF page 3 = printed page 1 (offset 2).
    assert.equal(pack.meta.source, 'Test Missions, p. 1-4', 'printed pages from library.json');
    assert.equal(pack.templates.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

if (failed) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log('all adventure-pack tests passed');
