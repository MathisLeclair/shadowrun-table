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
    page(4, 'SCENE 2: INTO THE BARRENS SCAN THIS The trail leads to a gang squat. TELL IT TO THEM STRAIGHT Burnt-out cars line the street. BEHIND THE SCENES The gangers want the courier too. GRUNTS SR5 Mook (Professional Rating 2) B A R S W L I C Ess 6 4 3 6 3 3 3 4 6 Initiative: 6+1D6 Condition Monitor: 11 Limits: Physical 6 Armor: 9 Skills: Pistols 8, Perception 5, Etiquette 6 Gear: Armor jacket Weapons: Ares Predator V [Heavy Pistol, Acc 5(7), DV 8P, AP –1, SA, RC —, 15(c)]'),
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
  // No band: the heading in capitals, then the folio, mid-sentence.
  assert.equal(cleanPage('PLOT SYNOPSIS 5 unbeknownst to everyone', 'Test Missions', 5), 'PLOT SYNOPSIS unbeknownst to everyone');
  assert.equal(cleanPage('HEAVY WEAPONS 5 dice', 'Test Missions', 6), 'HEAVY WEAPONS 5 dice', 'only the page’s own folio');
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
  assert.match(r.report[0], /First Blood \(TM p\. 2-5\): 2 phase\(s\), 2 read-aloud, 2 NPC\(s\) — Mook, Sly Chang/);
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
  // Shadowrun Missions print dice pools (every value ≥ its attribute): minus the attribute, Pistols 8 − AGI 4…
  assert.deepEqual(mook.skills.map((k: any) => [k.id, k.rating]), [['pistols', 4], ['perception', 2], ['etiquette', 2]]);
  assert.deepEqual(
    mook.weapons.map((w: any) => [w.name, w.category, w.kind, w.skill, w.accuracy, w.damage, w.ap, w.mode, w.rc, w.ammo]),
    [['Ares Predator V', 'Heavy Pistol', 'ranged', 'pistols', 5, '8P', -1, 'SA', 0, '15(c)']],
  );
  assert.deepEqual(mook.armor.map((x: any) => [x.name, x.rating]), [['Armor jacket', 9]]);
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

test('stat blocks with ratings: specializations, skill groups, knowledge, gear, armor, \'ware, spells and qualities from the catalog', () => {
  const catalog = {
    weapons: [{ id: 'cat-ruger', name: 'Ruger Super Warhawk', category: 'Heavy Pistols', stats: { type: 'ranged', skill: 'pistols', accuracy: 5, damage: '9P', ap: -2, mode: 'SS', rc: 0, ammo: '6(cy)' } }],
    armor: [{ id: 'cat-aj', name: 'Armor Jacket', stats: { armor: 12 } }],
    spells: [{ id: 'cat-stun', name: 'Stunbolt', category: 'Combat', stats: { type: 'M', range: 'LOS', duration: 'I', dv: 'F-3' } }],
    qualities: [{ id: 'cat-guts', name: 'Guts', stats: { karma: 10, positive: true } }],
    cyberware: [{ id: 'cat-dj', name: 'Datajack' }],
  };
  const desc = 'Aziz is an imam, a secular leader who often acts as a spokesperson for the mosque. He is young, idealistic, totally dedicated to his cause, and scared that he is about to die at the hands of the people he wants to help.';
  const r = parseBook(
    {
      code: 'ST',
      name: 'Stats Test',
      pages: [
        page(
          3,
          'SCENE 1: THE BAR SCAN THIS Talk to the cops. DET. JOHN ROE MALE DWARF B A R S W L I C EDG ESS 5 (6) 4 4 (5) 5 6 5 5 3 2 4.3 Initiative 9 (10) + 2D6 Condition Monitor 11 / 11 Limits Physical 7 Armor 12 ' +
            'Skills Clubs (Batons) 4 (+2), Gymnastics 2, Influence skill group 3, Athletics 3, Seattle Gangs 4 Qualities Guts Augmentations Datajack, wired reflexes 1 ' +
            'Spells Stunbolt, Heal Gear Armor jacket [w/ nonconductivity 4], commlink (Device Rating 4), 2 x medkit Weapons Extendable baton [Club, Acc 5, Reach 1, DV 7P, AP —] ' +
            'Ruger Super Warhawk [Heavy Pistol, Acc 5, DV 9P, AP –2, SS, RC —, 6(cy), w/ laser sight] ' +
            'Tonks Ork male sprawl ganger B A R S W L I C Ess 7 4 3 6 4 3 3 2 6 Initiative: 6 + 1D6 Skills (Dice Pools): Pistols 7 ' +
            `IRFAN AZIZ Male ork, Connection 3 ${desc} ${desc} B A R S W L I C Ess 4 2 3 3 5 4 4 5 6 Initiative: 7 + 1D6`,
        ),
      ],
    },
    { catalog },
  );
  const pack = checkPack(JSON.parse(JSON.stringify(r.packs[0])));
  const [roe, tonks, aziz] = pack.templates as any[];
  assert.equal(roe.name, 'Det. John Roe');
  assert.equal(roe.metatype, 'Nain');
  assert.deepEqual(roe.augmented, { BOD: 1, REA: 1 });
  assert.deepEqual(roe.initiative, { dice: 2, bonus: 10 }, 'the augmented initiative, in brackets');
  assert.deepEqual(roe.monitors, { physical: 11, stun: 11 });
  // Ratings (Gymnastics 2 < AGI 4): kept as printed; a group gives each of its skills; a bare group name too.
  assert.deepEqual(
    roe.skills.map((k: any) => [k.id, k.rating, k.spec || k.group || '']),
    [['clubs', 4, 'Batons'], ['gymnastics', 2, ''], ['etiquette', 3, 'influence'], ['leadership', 3, 'influence'], ['negotiation', 3, 'influence'], ['running', 3, 'athletics'], ['swimming', 3, 'athletics']],
  );
  assert.deepEqual(roe.knowledge.map((k: any) => [k.name, k.rating]), [['Seattle Gangs', 4]]);
  assert.deepEqual(roe.weapons.map((w: any) => [w.name, w.kind, w.skill, w.reach, w.damage, w.ap, w.mode, w.ammo, w.catalogId || '', w.notes || '']), [
    ['Extendable baton', 'melee', 'clubs', 1, '7P', 0, '', '', '', ''],
    ['Ruger Super Warhawk', 'ranged', 'pistols', 0, '9P', -2, 'SS', '6(cy)', 'cat-ruger', 'laser sight'],
  ]);
  assert.deepEqual(roe.armor.map((x: any) => [x.name, x.rating, x.notes, x.catalogId]), [['Armor jacket', 12, 'w/ nonconductivity 4', 'cat-aj']]);
  assert.deepEqual(roe.gear.map((g: any) => [g.name, g.qty]), [['commlink (Device Rating 4)', 1], ['medkit', 2]]);
  assert.deepEqual(roe.augmentations.map((x: any) => [x.name, x.catalogId || '']), [['Datajack', 'cat-dj'], ['wired reflexes 1', '']]);
  assert.deepEqual(roe.spells.map((x: any) => [x.name, x.drain]), [['Stunbolt', 'F-3'], ['Heal', '']]);
  assert.deepEqual(roe.qualities.map((x: any) => [x.name, x.karma, x.positive]), [['Guts', 10, true]]);
  // « Name Metatype gender concept » on one line; a heading in capitals far before its row, past a long description.
  assert.deepEqual([tonks.name, tonks.metatype, tonks.concept], ['Tonks', 'Ork', 'sprawl ganger']);
  assert.deepEqual(tonks.skills.map((k: any) => [k.id, k.rating]), [['pistols', 3]]);
  assert.deepEqual([aziz.name, aziz.metatype], ['Irfan Aziz', 'Ork']);
});

test('missions: scenes in number order, a lone opening scene is a prelude of each mission', () => {
  const r = parseBook({
    code: 'PR',
    name: 'Prelude Test',
    pages: [
      page(2, '. . . ARRIVAL . . . SCENE 0: NEW IN TOWN SCAN THIS The runners land in Seattle. TELL IT TO THEM STRAIGHT Welcome to the sprawl.'),
      page(3, '. . . THE JOB . . . MISSION SYNOPSIS A simple job. SCENE 1: THE CALL SCAN THIS A fixer calls. SCENE 3: THE END SCAN THIS It ends.'),
      page(4, 'SCENE 2: THE MIDDLE SCAN THIS Things happen. PICKING UP THE PIECES 3 Karma.'),
    ],
  });
  assert.deepEqual(r.slugs, ['the-job']);
  const q = r.packs[0].quests[0];
  assert.deepEqual(q.phases.map((p) => p.title), ['Scene 0: New in Town (optional prelude: Arrival)', 'Scene 1: The Call', 'Scene 2: The Middle', 'Scene 3: The End']);
  // A scene still ends where the next one starts in the book: Scene 1 stops before Scene 3.
  assert.doesNotMatch(q.phases[1].text, /It ends/);
  assert.match(q.phases[3].text, /It ends/);
  assert.deepEqual(r.packs[0].handouts.map((h) => h.title), ['Scene 0: New in Town — read-aloud']);
  assert.match(r.report[0], /Arrival: optional prelude/);
});

test('a sourcebook campaign by its table of contents: one pack, an act per adventure, sections as phases, the Character Trove', () => {
  const toc =
    'CONTENTS FIRST JOB 10 INTRODUCTION TO THE ADVENTURES 11 TELL IT TO THEM STRAIGHT 11 BEHIND THE SCENES 12 The Docks 12 The Warehouse 13 CHARACTERS 13 ' +
    'PICKING UP THE PIECES 14 SECOND JOB 15 INTRO 15 SETUP 15 EVENT 1 16 EVENT 2 17 SEQUELS 17 GAME INFORMATION 18 CHARACTER TROVE 18 Big Joe 18 Lady Grey 18';
  const p = (n: number, text: string) => ({ pdfPage: n + 2, page: n, text });
  const r = parseBook({
    code: 'CB',
    name: 'Campaign Book',
    pages: [
      p(1, toc),
      p(10, 'FIRST JOB A fixer needs you in Boston.'),
      p(11, 'INTRODUCTION TO THE ADVENTURES This starts the campaign. TELL IT TO THEM STRAIGHT Rain falls on the docks.'),
      p(12, 'BEHIND THE SCENES The job is simple. The Docks Big Joe waits by the cranes.'),
      p(13, 'The Warehouse Crates everywhere. CHARACTERS Big Joe (Character Trove, p. 18)'),
      p(14, 'PICKING UP THE PIECES 5 Karma each.'),
      p(15, 'SECOND JOB INTRO Things get worse. SETUP Lady Grey calls the runners.'),
      p(16, 'EVENT 1 An ambush on the bridge.'),
      p(17, 'EVENT 2 The escape. SEQUELS More to come.'),
      p(
        18,
        'GAME INFORMATION Rules. CHARACTER TROVE BIG JOE Muscle for hire. METATYPE: TROLL B A R S W L I C ESS 9 3 4 9 3 2 3 2 6 Initiative 7 + 1D6 Condition Monitor 13 Armor 12 ' +
          'Active Skills Clubs 5, Intimidation 4 Weapons Club [Club, Acc 4, Reach 1, DV 12P, AP —] METATYPE: HUMAN B A R S W L I C ESS 3 4 4 3 5 5 5 6 6 Initiative 9 + 1D6 Active Skills Con 6, Pistols 3',
      ),
    ],
  });
  assert.deepEqual(r.slugs, ['campaign-book']);
  const pack = checkPack(JSON.parse(JSON.stringify(r.packs[0])));
  assert.equal(pack.meta.kind, 'campaign');
  assert.deepEqual(pack.acts.map((a) => a.title), ['First Job', 'Second Job']);
  const [one, two] = pack.quests;
  assert.deepEqual(one.phases.map((x) => x.title), ['Tell It to Them Straight', 'Behind the Scenes', 'Behind the Scenes — The Docks', 'Behind the Scenes — The Warehouse']);
  assert.match(one.summary, /A fixer needs you[\s\S]*## Introduction to the Adventures\n\nThis starts the campaign/);
  assert.match(one.rewards, /5 Karma/);
  assert.match(one.gmNotes, /## Characters/);
  assert.deepEqual(two.phases.map((x) => x.title), ['Setup', 'Event 1', 'Event 2']);
  assert.match(two.gmNotes, /## Sequels\n\nMore to come/);
  assert.deepEqual(pack.handouts.map((h) => h.id), ['a1-ho1']);
  // The second block lost its name in the text: the Character Trove's TOC names it.
  const [joe, grey] = pack.templates as any[];
  assert.deepEqual([joe.name, joe.metatype, grey.name], ['Big Joe', 'Troll', 'Lady Grey']);
  assert.deepEqual(joe.skills.map((k: any) => [k.id, k.rating]), [['clubs', 5], ['intimidation', 4]], 'Active Skills are ratings');
  assert.deepEqual(one.npcs, [joe.id]);
  assert.deepEqual(two.npcs, [grey.id]);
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
    // Hand-made extras: a handout with its picture and a tile map, for the second mission only.
    fs.mkdirSync(path.join(dir, '_sources', 'assets'));
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    fs.writeFileSync(path.join(dir, '_sources', 'assets', 'tm-plan.png'), png);
    fs.writeFileSync(path.join(dir, '_sources', 'TM.extras.json'), JSON.stringify({
      pack: 'second-wind',
      handouts: [{ title: 'Warehouse plan', body: 'The plan. 📖 TM p. 3', image: 'assets/tm-plan.png' }],
      maps: [{ id: 'wh', name: 'Warehouse', tiles: ['#####', '#..D#', '#####'], doors: [{ id: 'd1', x: 3, y: 1, state: 'locked', kind: 'door', lock: { kind: 'cardreader', rating: 3 } }], theme: 'industrial' }],
    }));
    const run = () =>
      execFileSync(process.execPath, [...process.execArgv, 'tools/adventure-packs.ts', 'build'], {
        cwd: path.join(path.dirname(fileURLToPath(import.meta.url)), '..'),
        env: { ...process.env, SR_QUEST_DIR: dir },
        encoding: 'utf8',
      });
    const out = run();
    assert.doesNotMatch(out, /TMEXTRAS/, 'an extras file is not a book');
    assert.match(out, /TM — Test Missions: 2 pack\(s\) in quests\/test-missions\//);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'test-missions')).sort(), ['01-first-blood.quest.json', '02-second-wind.quest.json']);
    const pack = checkPack(JSON.parse(fs.readFileSync(path.join(dir, 'test-missions', '01-first-blood.quest.json'), 'utf8')));
    // Array index 2 = PDF page 3 = printed page 1 (offset 2).
    assert.equal(pack.meta.source, 'Test Missions, p. 1-4', 'printed pages from library.json');
    assert.equal(pack.templates.length, 2);
    assert.equal(pack.maps.length, 0, 'extras only go to the pack they name');
    assert.match(out, /second-wind: \+ 1 handout\(s\), 1 map\(s\) from TM\.extras\.json/);
    const two = checkPack(JSON.parse(fs.readFileSync(path.join(dir, 'test-missions', '02-second-wind.quest.json'), 'utf8')));
    const ho = two.handouts.find((h) => h.title === 'Warehouse plan')!;
    assert.equal(ho.image, '/pack-files/tm-plan.png');
    assert.deepEqual(ho.revealedTo, []);
    assert.deepEqual(two.files['/pack-files/tm-plan.png'], { name: 'tm-plan.png', data: png.toString('base64') });
    assert.equal(two.maps.length, 1);
    assert.deepEqual([two.maps[0].id, two.maps[0].width, two.maps[0].height, two.maps[0].doors[0].lock?.rating], ['wh', 5, 3, 3]);
    assert.deepEqual(two.quests[0].maps, ['wh'], 'the map is linked to the quest');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

if (failed) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log('all adventure-pack tests passed');
