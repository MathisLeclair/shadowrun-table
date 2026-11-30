// Relationship board tests: node tools/test-relations.ts  (pure helpers + isolated server on port 3700 or SR_TEST_PORT,
// exit code != 0 on failure)
import assert from 'node:assert/strict';
import { CARD_BOX, REL_LINK_KINDS, cardMatches, deriveLinks, forceLayout, freeSpot, neighbourhood, kindForRef, linkKindDef, nodeName, refInfo, type RefSource } from '../shared/relations.ts';
import { startServer, login, client, settle } from './test-client.ts';
import type { RelationsState } from '../shared/types.ts';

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

// ---------------------------------------------------------------------------------------------------------------------
console.log('Pure helpers');
const src = {
  actors: { a1: { id: 'a1', name: 'Perrine Cabana', portrait: '/uploads/p.png' }, d1: { id: 'd1', name: 'Fly-Spy', npc: { kind: 'drone' } } },
  maps: { m1: { id: 'm1', name: 'Planque' } },
  bestiary: { tpl_x: { name: 'Ganger', portrait: '' } },
  city: { districts: [{ id: 'redmond', name: 'Redmond' }] },
  campaign: { quests: [{ id: 'q1', title: 'Le labo' }], threads: [{ id: 't1', label: 'Qui paie Ashe ?' }] },
} as unknown as RefSource;

await test('refInfo reads every ref type, missing targets do not exist', () => {
  assert.deepEqual(refInfo(src, { type: 'actor', id: 'a1' }), { name: 'Perrine Cabana', image: '/uploads/p.png', exists: true });
  assert.equal(refInfo(src, { type: 'template', id: 'tpl_x' }).name, 'Ganger');
  assert.equal(refInfo(src, { type: 'map', id: 'm1' }).name, 'Planque');
  assert.equal(refInfo(src, { type: 'district', id: 'redmond' }).name, 'Redmond');
  assert.equal(refInfo(src, { type: 'quest', id: 'q1' }).name, 'Le labo');
  assert.equal(refInfo(src, { type: 'thread', id: 't1' }).name, 'Qui paie Ashe ?');
  assert.equal(refInfo(src, { type: 'actor', id: 'nope' }).exists, false);
  assert.equal(refInfo(src, undefined).exists, false);
});

await test('kindForRef: places, quests, threads, drones are things, others are people', () => {
  assert.equal(kindForRef('map'), 'place');
  assert.equal(kindForRef('district'), 'place');
  assert.equal(kindForRef('quest'), 'quest');
  assert.equal(kindForRef('thread'), 'thread');
  assert.equal(kindForRef('actor', src, 'a1'), 'person');
  assert.equal(kindForRef('actor', src, 'd1'), 'thing');
  assert.equal(kindForRef('template'), 'person');
});

await test('nodeName: own label, else live ref name, else last known name', () => {
  assert.equal(nodeName(src, { label: 'Mme C.', ref: { type: 'actor', id: 'a1' } }), 'Mme C.');
  assert.equal(nodeName(src, { label: '', ref: { type: 'actor', id: 'a1' } }), 'Perrine Cabana');
  assert.equal(nodeName(src, { label: '', ref: { type: 'actor', id: 'gone' }, refName: 'Old name' }), 'Old name');
});

await test('every link kind has a label and a colour; unknown kinds fall back', () => {
  for (const k of REL_LINK_KINDS) assert.ok(k.label && k.color, k.id);
  assert.equal(linkKindDef('nope').id, 'knows');
});

await test('freeSpot: the spot itself when free, else the nearest free grid cell', () => {
  assert.deepEqual(freeSpot([], { x: 10.4, y: 20 }), { x: 10, y: 20 });
  const cards = [{ x: 0, y: 0 }];
  const s1 = freeSpot(cards, { x: 0, y: 0 });
  assert.ok(Math.abs(s1.x) >= CARD_BOX.w || Math.abs(s1.y) >= CARD_BOX.h, 'not on the card');
  cards.push(s1);
  const s2 = freeSpot(cards, { x: 0, y: 0 });
  assert.notDeepEqual(s2, s1);
  assert.deepEqual(freeSpot(cards, { x: 0, y: 0 }), s2, 'deterministic');
});


await test('deriveLinks: quest ↔ NPCs (template, actor, spawned actor), maps, named threads', () => {
  const s = {
    actors: { a1: { id: 'a1', name: 'Reyes', templateId: 'tpl_reyes' }, a2: { id: 'a2', name: 'Bricks', type: 'pc', contacts: [] } },
    maps: { m1: { id: 'm1', name: 'Labo' } },
    bestiary: { tpl_ashe: { name: 'Dorian Ashe' } },
    campaign: {
      quests: [{ id: 'q1', title: 'Le labo', summary: 'Suivre la piste Hollow Pine', gmNotes: '', npcs: ['tpl_ashe', 'tpl_reyes'], maps: ['m1'] }],
      threads: [{ id: 't1', label: 'Hollow Pine', notes: '' }, { id: 't2', label: 'Autre', notes: 'rien' }],
    },
  } as unknown as RefSource;
  const cards = [
    { id: 'cq', label: '', ref: { type: 'quest' as const, id: 'q1' } },
    { id: 'ca', label: '', ref: { type: 'template' as const, id: 'tpl_ashe' } },
    { id: 'cr', label: '', ref: { type: 'actor' as const, id: 'a1' } },
    { id: 'cm', label: '', ref: { type: 'map' as const, id: 'm1' } },
    { id: 'ct', label: '', ref: { type: 'thread' as const, id: 't1' } },
    { id: 'ct2', label: '', ref: { type: 'thread' as const, id: 't2' } },
  ];
  const d = deriveLinks(s, cards, []);
  const pairs = d.map((l) => `${l.reason}:${l.from}>${l.to}`).sort();
  assert.deepEqual(pairs, ['quest-map:cq>cm', 'quest-npc:cq>ca', 'quest-npc:cq>cr', 'quest-thread:cq>ct']);
  assert.equal(d.find((l) => l.reason === 'quest-map')!.directed, true);
  // A stored link between the same two cards hides the automatic one.
  assert.equal(deriveLinks(s, cards, [{ from: 'ca', to: 'cq' }]).some((l) => l.to === 'ca'), false);
});

await test('deriveLinks: contacts matched by name (accents, case), on actor and bestiary cards', () => {
  const s = {
    actors: { pc: { id: 'pc', name: 'Jane', type: 'pc', contacts: [{ name: 'perrine cabana', connection: 4, loyalty: 3 }, { name: 'Nobody' }] } },
    maps: {},
    bestiary: { tpl_p: { name: 'Perrine Cabana', contacts: [{ name: 'Jane' }] } },
  } as unknown as RefSource;
  const cards = [
    { id: 'cj', label: '', ref: { type: 'actor' as const, id: 'pc' } },
    { id: 'cp', label: 'Pérrine Cabana' },
    { id: 'ct', label: '', ref: { type: 'template' as const, id: 'tpl_p' } },
  ];
  const d = deriveLinks(s, cards, []);
  const jp = d.find((l) => l.from === 'cj' && l.to === 'cp');
  assert.ok(jp, 'contact matched on a free card by its label');
  assert.deepEqual(jp!.label, { key: 'Contact (C{c} / L{l})', params: { c: 4, l: 3 } });
  assert.ok(d.some((l) => l.from === 'cj' && l.to === 'ct'), 'and on the bestiary card');
  // ct → cj (the template's own contact) is the same pair as cj → ct: drawn once.
  assert.equal(d.filter((l) => [l.from, l.to].sort().join() === 'cj,ct').length, 1);
});


await test('neighbourhood: depth 1 and 2, both directions', () => {
  const links = [{ from: 'a', to: 'b' }, { from: 'c', to: 'b' }, { from: 'c', to: 'd' }, { from: 'x', to: 'y' }];
  assert.deepEqual([...neighbourhood(links, 'a', 1)].sort(), ['a', 'b']);
  assert.deepEqual([...neighbourhood(links, 'a', 2)].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...neighbourhood(links, 'b', 1)].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...neighbourhood(links, 'z', 2)], ['z']);
});

await test('forceLayout: deterministic, spreads stacked cards, keeps linked cards closer, fixed cards stay', () => {
  const cards = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 0, y: 0 }, { id: 'c', x: 0, y: 0 }, { id: 'd', x: 0, y: 0 }, { id: 'f', x: 500, y: 500 }];
  const links = [{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }];
  const movable = new Set(['a', 'b', 'c', 'd']);
  const p1 = forceLayout(cards, links, { movable });
  assert.deepEqual(p1, forceLayout(cards, links, { movable }), 'same input, same output');
  assert.equal(p1.f, undefined, 'a fixed card is not returned');
  const dist = (u: string, v: string) => Math.hypot(p1[u].x - p1[v].x, p1[u].y - p1[v].y);
  for (const [u, v] of [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']]) assert.ok(dist(u, v) > CARD_BOX.h, `${u}-${v} no longer stacked`);
  assert.ok(dist('a', 'b') < dist('a', 'c') && dist('c', 'd') < dist('b', 'd'), 'linked cards closer than unlinked ones');
  assert.deepEqual(forceLayout([], []), {});
});

await test('cardMatches: name, subtitle, tags, accents and case', () => {
  assert.equal(cardMatches('Perrine Cabana', {}, 'perr'), true);
  assert.equal(cardMatches('X', { subtitle: 'Fixer de Redmond' }, 'redmond'), true);
  assert.equal(cardMatches('X', { tags: ['Corpo'] }, 'corpo'), true);
  assert.equal(cardMatches('Élise', {}, 'elise'), true);
  assert.equal(cardMatches('X', {}, 'zzz'), false);
  assert.equal(cardMatches('X', {}, '  '), true);
});

// ---------------------------------------------------------------------------------------------------------------------
const PORT = Number(process.env.SR_TEST_PORT) || 3700;
const srv = await startServer({ port: PORT });
try {
  console.log('Server');
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur Un' }));
  const rel = () => gm.state.relations as RelationsState;

  await test('the GM view has an empty board with auto links on; players get no board', () => {
    assert.ok(rel());
    assert.equal(typeof rel().nodes, 'object');
    assert.equal(rel().settings.autoLinks, true);
    assert.equal(p1.state.relations, undefined);
  });

  let corp = '';
  let fixer = '';
  let actorId = '';
  await test('addNode: free card, sanitized fields', async () => {
    corp = await gm.send<string>('relations/addNode', {
      node: { kind: 'org', label: '  AG   Chemie  ', subtitle: 'Corpo', tags: ['corpo', 'Corpo', ' labo '], status: 'bogus', image: 'javascript:alert(1)', x: 1e9, y: 'nan' },
    });
    await settle();
    const n = rel().nodes[corp];
    assert.equal(n.kind, 'org');
    assert.equal(n.label, 'AG Chemie');
    assert.deepEqual(n.tags, ['corpo', 'labo']);
    assert.equal(n.status, 'active');
    assert.equal(n.image, '');
    assert.equal(n.x, 100000);
    assert.equal(n.y, 0);
  });

  await test('addNode: a free card needs a name, kinds outside the list are ignored', async () => {
    await assert.rejects(gm.send('relations/addNode', { node: { kind: 'person', label: '   ' } }), /name/);
    const id = await gm.send<string>('relations/addNode', { node: { kind: 'dragon', label: 'Lofwyr' } });
    await settle();
    assert.equal(rel().nodes[id].kind, 'person');
    await gm.send('relations/deleteNode', { nodeId: id });
  });

  await test('addNode from an actor: ref kept, kind from the ref, no duplicate', async () => {
    actorId = await gm.send<string>('actor/create', { type: 'npc', name: 'Perrine Cabana' });
    fixer = await gm.send<string>('relations/addNode', { node: { ref: { type: 'actor', id: actorId }, subtitle: 'Fixer' } });
    await settle();
    const n = rel().nodes[fixer];
    assert.deepEqual(n.ref, { type: 'actor', id: actorId });
    assert.equal(n.kind, 'person');
    assert.equal(n.label, '');
    assert.equal(n.refName, 'Perrine Cabana');
    await assert.rejects(gm.send('relations/addNode', { node: { ref: { type: 'actor', id: actorId } } }), /Already on the board/);
    await assert.rejects(gm.send('relations/addNode', { node: { ref: { type: 'actor', id: 'nobody' } } }), /no longer exists/);
    await assert.rejects(gm.send('relations/addNode', { node: { ref: { type: 'spaceship', id: actorId } } }), /Invalid reference/);
  });

  await test('updateNode: patch fields, ref and empty label rules', async () => {
    const act = await gm.send<string>('campaign/addAct', { title: 'Acte 1' });
    await gm.send('relations/updateNode', { nodeId: fixer, patch: { status: 'unknown', actIds: [act, 'nope'], ref: { type: 'map', id: 'x' }, body: '**secret**' } });
    await gm.send('relations/updateNode', { nodeId: corp, patch: { label: '' } });
    await settle();
    const f = rel().nodes[fixer];
    assert.equal(f.status, 'unknown');
    assert.deepEqual(f.actIds, [act]);
    assert.deepEqual(f.ref, { type: 'actor', id: actorId });
    assert.equal(f.body, '**secret**');
    assert.equal(rel().nodes[corp].label, 'AG Chemie', 'a free card keeps its name');
  });

  await test('moveNodes: batch, unknown ids skipped, coordinates rounded', async () => {
    const r = await gm.send<{ moved: number }>('relations/moveNodes', { moves: [{ id: corp, x: 10.26, y: -20 }, { id: 'ghost', x: 1, y: 1 }] });
    assert.equal(r.moved, 1);
    await settle();
    assert.equal(rel().nodes[corp].x, 10.3);
    assert.equal(rel().nodes[corp].y, -20);
    await assert.rejects(gm.send('relations/moveNodes', { moves: Array.from({ length: 201 }, () => ({ id: corp, x: 0, y: 0 })) }), /Invalid list/);
  });

  let link = '';
  await test('addLink: default direction from the kind, self links and unknown cards refused', async () => {
    link = await gm.send<string>('relations/addLink', { link: { from: fixer, to: corp, kind: 'works-for', label: 'Contrat' } });
    await settle();
    const l = rel().links[link];
    assert.equal(l.directed, true);
    assert.equal(l.label, 'Contrat');
    const plain = await gm.send<string>('relations/addLink', { link: { from: fixer, to: corp } });
    await settle();
    assert.equal(rel().links[plain].kind, 'knows');
    assert.equal(rel().links[plain].directed, false);
    await assert.rejects(gm.send('relations/addLink', { link: { from: fixer, to: fixer } }), /itself/);
    await assert.rejects(gm.send('relations/addLink', { link: { from: fixer, to: 'ghost' } }), /Card not found/);
  });

  await test('updateLink: kind, reverse swaps ends', async () => {
    await gm.send('relations/updateLink', { linkId: link, patch: { kind: 'hostile', reverse: true, notes: 'trahison' } });
    await settle();
    const l = rel().links[link];
    assert.equal(l.kind, 'hostile');
    assert.equal(l.from, corp);
    assert.equal(l.to, fixer);
    assert.equal(l.notes, 'trahison');
  });

  await test('players cannot edit the board', async () => {
    await assert.rejects(p1.send('relations/addNode', { node: { kind: 'person', label: 'X' } }));
    await assert.rejects(p1.send('relations/moveNodes', { moves: [] }));
    assert.equal(p1.state.relations, undefined);
  });

  await test('a deleted actor leaves the card with its last name', async () => {
    await gm.send('actor/delete', { actorId });
    await settle();
    const n = rel().nodes[fixer];
    assert.ok(n, 'the card stays');
    assert.equal(n.refName, 'Perrine Cabana');
    assert.equal(refInfo(gm.state as unknown as RefSource, n.ref).exists, false);
  });

  await test('deleteNode drops its links', async () => {
    const r = await gm.send<{ links: number }>('relations/deleteNode', { nodeId: fixer });
    assert.equal(r.links, 2);
    await settle();
    assert.equal(rel().nodes[fixer], undefined);
    assert.equal(Object.keys(rel().links).length, 0);
  });

  await test('settings: auto links toggle', async () => {
    await gm.send('relations/settings', { autoLinks: false });
    await settle();
    assert.equal(rel().settings.autoLinks, false);
  });

  gm.close();
  p1.close();
} finally {
  await srv.stopAndWait();
}

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
