// Command palette tests (#210): node tools/test-search.ts  (exit code != 0 on failure). Port 3216.
// The engine (client/lib/search.ts), the index (client/lib/search-index.ts), and on a real server: a player's index,
// built from their own view, never finds what the filters hide from them (hidden handouts, whispers to others, other
// players' private notes, GM notes).
import assert from 'node:assert/strict';
import { fold, queryWords, markRanges, search, groupHits, snippetOf, type SearchEntry } from '../client/lib/search.ts';
import { buildIndex, catalogEntries, docEntries, mapLibraryEntries } from '../client/lib/search-index.ts';
import { setLang } from '../client/lib/i18n.ts';
import { startServer, login, client, settle } from './test-client.ts';
import type { TestClient } from './test-client.ts';
import type { GameView } from '../shared/types.ts';

let failures = 0;
let passed = 0;
async function test(name: string, fn: () => unknown) {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${name}\n       ${(err as Error).stack || err}`);
  }
}

const E = (id: string, title: string, extra: Partial<SearchEntry> = {}): SearchEntry => ({ kind: 'x', id, title, ...extra });
const titles = (entries: SearchEntry[], q: string) => search(entries, q).map((h) => h.entry.title);

// ---------------------------------------------------------------------------
console.log('Engine');
await test('fold and queryWords: accents, case, ligatures, punctuation', () => {
  assert.equal(fold('Prédateur ÉLITE'), 'predateur elite');
  assert.equal(fold('Œil de Bœuf'), 'oeil de boeuf');
  assert.deepEqual(queryWords('  « Arès »  prédateur, ares '), ['ares', 'predateur']);
  assert.deepEqual(queryWords('---'), []);
});

await test('every word must match; title beats terms beats context beats body', () => {
  const list = [
    E('body', 'Notebook', { body: 'Bought an Ares Predator from Mack' }),
    E('sub', 'Holster', { sub: 'Ares gear · Jane' }),
    E('terms', 'Prédateur Ares', { terms: ['Ares Predator V'] }),
    E('title', 'Ares Predator V'),
    E('none', 'Colt America'),
  ];
  assert.deepEqual(titles(list, 'ares'), ['Ares Predator V', 'Prédateur Ares', 'Holster', 'Notebook']);
  assert.deepEqual(titles(list, 'ares predator'), ['Ares Predator V', 'Prédateur Ares', 'Notebook']);
  assert.deepEqual(titles(list, 'predateur'), ['Prédateur Ares'], 'accent-insensitive');
  assert.deepEqual(titles(list, 'ARES colt'), [], 'all words must match');
  assert.deepEqual(titles(list, ''), []);
});

await test('start of title, then start of a word, then inside a word; shorter title first among equals', () => {
  const list = [E('a', 'Bazooka arms'), E('b', 'Farms'), E('c', 'Armor jacket'), E('d', 'Arm'), E('e', 'Armor')];
  assert.deepEqual(titles(list, 'arm'), ['Arm', 'Armor', 'Armor jacket', 'Bazooka arms', 'Farms']);
});

await test('weight: vast sources (catalog, log) after the table’s own things', () => {
  const list = [E('cat', 'Ares Alpha', { weight: -4 }), E('inv', 'Ares Alpha Mk2')];
  assert.deepEqual(titles(list, 'ares'), ['Ares Alpha Mk2', 'Ares Alpha']);
});

await test('markRanges maps folded matches back to the original text', () => {
  const text = 'Éléonore « la Prêtresse »';
  const r = markRanges(text, queryWords('pretresse eleo'));
  assert.deepEqual(r.map(([a, b]) => text.slice(a, b)), ['Éléo', 'Prêtresse']);
  assert.deepEqual(markRanges('aaaa', ['aa']), [[0, 4]], 'touching ranges merged');
});

await test('a body-only match gets a snippet with marks inside it', () => {
  const body = 'Lorem ipsum '.repeat(20) + 'the Johnson wants the prototype back' + ' dolor sit amet'.repeat(20);
  const [hit] = search([E('n', 'Session notes', { body })], 'prototype');
  assert.ok(hit.snippet && hit.snippet.startsWith('…') && hit.snippet.endsWith('…'));
  const [a, b] = hit.snippetMarks![0];
  assert.equal(hit.snippet!.slice(a, b), 'prototype');
  assert.equal(snippetOf('nothing here', ['zzz']), null);
  const [titled] = search([E('t', 'Prototype', { body })], 'prototype');
  assert.equal(titled.snippet, undefined, 'no snippet when the title explains the match');
});

await test('groupHits: group of the best hit first, capped per group', () => {
  const list = [E('1', 'Ares Alpha', { kind: 'item' }), E('2', 'Ares', { kind: 'actor' }), E('3', 'Ares Beta', { kind: 'item' }), E('4', 'Ares Gamma', { kind: 'item' })];
  const g = groupHits(search(list, 'ares'), (k) => (k === 'item' ? 'Items' : 'Characters'), 2);
  assert.deepEqual(g.map((x) => [x.group, x.hits.length, x.more]), [['Characters', 1, 0], ['Items', 2, 1]]);
});

console.log('Index builders');
await test('catalog: the UI language name shown, the other one matches too', () => {
  const list = [{ id: 'w1', name: 'Ares Predator V', nameFr: 'Ares Prédateur V', category: 'Heavy Pistols', categoryFr: 'Pistolets lourds', source: 'SR5', page: 425 }];
  setLang('fr');
  const fr = catalogEntries('weapons', 'Weapons', list);
  assert.equal(fr[0].title, 'Ares Prédateur V');
  assert.equal(search(fr, 'predator')[0]?.entry.id, 'weapons:w1', 'English name matches in French');
  assert.equal(search(fr, 'heavy pistols').length, 1, 'English category matches in French');
  setLang('en');
  const en = catalogEntries('weapons', 'Weapons', list);
  assert.equal(en[0].title, 'Ares Predator V');
  assert.equal(search(en, 'predateur').length, 1, 'French name matches in English');
  assert.deepEqual(en[0].ref, { file: 'weapons', id: 'w1', name: 'Ares Predator V', source: 'SR5', page: '425' });
  assert.equal(docEntries([{ name: 'acte-1.md' }])[0].title, 'acte-1');
  assert.equal(mapLibraryEntries([{ slug: 'warehouse', name: 'Warehouse', nameFr: 'Entrepôt', tags: ['industrial'] }])[0].ref?.slug, 'warehouse');
});

// ---------------------------------------------------------------------------
console.log('Views (server, port 3216)');
const srv = await startServer({ port: 3216 });
const clients: TestClient[] = [];
const track = (c: TestClient) => (clients.push(c), c);
try {
  const gm = track(await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' })));
  const p1 = track(await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur Un', characterId: 'pc_anthony' })));
  const p2 = track(await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur Deux', characterId: 'pc_jane' })));
  setLang('en');
  const find = (c: TestClient, q: string) => search(buildIndex(c.state as GameView), q, 400);
  const kinds = (c: TestClient, q: string) => find(c, q).map((h) => h.entry.kind);
  const fresh = () => settle(); // broadcasts are debounced server-side

  const hoId = await gm.send<string>('campaign/addHandout', { title: 'Dossier HIDDENZQH', body: 'Le corps est au sous-sol' });
  await gm.send('actor/update', { actorId: 'pc_anthony', patch: { gmNotes: 'GMSECRETZQG trahira le groupe' } });
  const note = await p1.send<{ id: string }>('notes/create', { scope: 'private', title: 'Plan PRIVZQP', body: 'cacher le datachip' });
  await gm.send('chat/send', { text: 'Rendez-vous WHISPZQW au quai 9', to: [p1.state.me.id] });
  await p2.send('chat/send', { text: 'Bonjour PUBZQC tout le monde' });
  await fresh();

  await test('the GM finds everything of theirs', () => {
    assert.deepEqual(kinds(gm, 'HIDDENZQH'), ['handout']);
    assert.deepEqual(kinds(gm, 'GMSECRETZQG'), ['actor'], 'GM notes of an actor');
    assert.deepEqual(kinds(gm, 'WHISPZQW'), ['log']);
    assert.deepEqual(kinds(gm, 'PRIVZQP'), [], 'a private note not shared with the GM stays private');
  });

  await test('a player never finds what their view hides', () => {
    for (const p of [p1, p2]) {
      assert.deepEqual(kinds(p, 'HIDDENZQH'), [], 'hidden handout');
      assert.deepEqual(kinds(p, 'GMSECRETZQG'), [], 'GM notes');
    }
    assert.deepEqual(kinds(p2, 'WHISPZQW'), [], 'whisper to another player');
    assert.deepEqual(kinds(p2, 'PRIVZQP'), [], "another player's private note");
    assert.deepEqual(kinds(p1, 'WHISPZQW'), ['log'], 'their own whisper');
    assert.deepEqual(kinds(p1, 'PRIVZQP'), ['note'], 'their own note');
    assert.equal(find(p1, 'PRIVZQP')[0].entry.ref?.id, note.id);
    assert.deepEqual(kinds(p1, 'PUBZQC'), ['log'], 'public chat');
  });

  await test('a revealed handout becomes findable, with its body', async () => {
    await gm.send('campaign/revealHandout', { handoutId: hoId, to: 'all' });
    await fresh();
    assert.deepEqual(kinds(p1, 'HIDDENZQH').sort(), ['handout', 'log'], 'the handout, and the log line announcing it');
    const [hit] = find(p1, 'sous-sol');
    assert.equal(hit?.entry.id, hoId);
    assert.ok(hit.snippet?.includes('sous-sol'), 'body snippet');
  });

  await test('« who carries it? »: items of the PCs in the view, with their carrier', () => {
    const hits = find(p1, 'nodachi').filter((h) => h.entry.kind === 'item');
    assert.ok(hits.length >= 1, 'Nodachi found');
    assert.equal(hits[0].entry.ref?.actorId, 'pc_anthony');
    assert.match(hits[0].entry.sub || '', /Anthony/);
  });
} finally {
  for (const c of clients) c.close();
  srv.stop();
}

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
