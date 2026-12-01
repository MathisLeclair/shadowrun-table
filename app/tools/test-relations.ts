// Relationship board tests: node tools/test-relations.ts  (pure helpers + isolated server on port 3700 or SR_TEST_PORT,
// exit code != 0 on failure)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CARD_BOX, REL_LINK_KINDS, cardMatches, playerRelations, deriveLinks, forceLayout, freeSpot, neighbourhood, kindForRef, linkKindDef, nodeName, refInfo, type RefSource } from '../shared/relations.ts';
import { startServer, login, client, settle } from './test-client.ts';
import { ensureRelations, importBoard } from '../server/modules/74-relations.ts';
import type { PlayerRelationsView, RelationsState } from '../shared/types.ts';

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


await test('playerRelations: only revealed cards, player texts, links with both ends visible, no GM data', () => {
  const s = { actors: { a1: { id: 'a1', name: 'Dorian Ashe', portrait: '/uploads/d.png' } }, maps: {} } as unknown as RefSource;
  const base = { subtitle: 'secret', body: 'GM only', tags: ['x'], actIds: ['act1'], status: 'active' as const, x: 1, y: 2, ts: 5, playerBody: '', revealImage: false, image: '' };
  const rel = {
    nodes: {
      a: { ...base, id: 'a', kind: 'person' as const, label: '', ref: { type: 'actor' as const, id: 'a1' }, revealedTo: ['u1'], revealedAt: 10, playerLabel: 'Mr. Johnson', playerBody: 'Pays well', revealImage: true },
      b: { ...base, id: 'b', kind: 'org' as const, label: 'AG Chemie', revealedTo: 'all' as const, revealedAt: 9, playerLabel: '' },
      c: { ...base, id: 'c', kind: 'place' as const, label: 'Lab', revealedTo: [] as string[], playerLabel: '' },
    },
    links: {
      l1: { id: 'l1', from: 'a', to: 'b', kind: 'works-for' as const, label: 'GM label', notes: 'n', directed: true, ts: 1, revealedTo: 'all' as const, revealedAt: 11, playerLabel: '' },
      l2: { id: 'l2', from: 'b', to: 'c', kind: 'owns' as const, label: '', notes: '', directed: true, ts: 1, revealedTo: 'all' as const, playerLabel: '' },
    },
  };
  const u1 = playerRelations(s, rel, 'u1');
  assert.deepEqual(Object.keys(u1.nodes).sort(), ['a', 'b']);
  assert.equal(u1.nodes.a.label, 'Mr. Johnson');
  assert.equal(u1.nodes.a.body, 'Pays well');
  assert.equal(u1.nodes.a.image, '/uploads/d.png', 'revealImage: the ref portrait');
  assert.equal(u1.nodes.b.label, 'AG Chemie');
  assert.deepEqual(Object.keys(u1.links), ['l1'], 'l2 has a hidden end');
  assert.equal(u1.links.l1.label, 'GM label');
  const json = JSON.stringify(u1);
  for (const secret of ['secret', 'GM only', 'act1', '"tags"', '"ref"', '"notes"']) assert.ok(!json.includes(secret), `no ${secret}`);
  const u2 = playerRelations(s, rel, 'u2');
  assert.deepEqual(Object.keys(u2.nodes), ['b']);
  assert.deepEqual(Object.keys(u2.links), []);
});

await test('ensureRelations: boards saved before reveals get the player fields', () => {
  const state = { relations: { nodes: { a: { id: 'a', kind: 'person', label: 'A' } }, links: { l: { id: 'l', from: 'a', to: 'a' } } } } as never;
  const r = ensureRelations(state);
  assert.deepEqual(r.nodes.a.revealedTo, []);
  assert.equal(r.nodes.a.playerLabel, '');
  assert.equal(r.nodes.a.playerBody, '');
  assert.equal(r.nodes.a.revealImage, false);
  assert.deepEqual(r.links.l.revealedTo, []);
});


await test('tools/relations-import.ts: merges into a state file, writes a backup, dry run writes nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-relimport-'));
  const statePath = path.join(dir, 'state.json');
  const boardPath = path.join(dir, 'board.json');
  fs.writeFileSync(statePath, JSON.stringify({ version: 1, config: {}, users: {}, actors: { a1: { id: 'a1', type: 'npc', name: 'Dorian Ashe' } }, maps: {}, campaign: { acts: [], quests: [], threads: [] } }));
  fs.writeFileSync(boardPath, JSON.stringify({ nodes: [{ id: 'ashe', ref: { name: 'Dorian Ashe' } }, { id: 'agc', kind: 'org', label: 'AG Chemie' }], links: [{ from: 'ashe', to: 'agc', kind: 'works-for' }] }));
  const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), 'relations-import.ts');
  const run = (...extra: string[]) => execFileSync(process.execPath, [...process.execArgv.filter((a) => a.includes('strip-types')), tool, '--state', statePath, '--file', boardPath, ...extra], { encoding: 'utf8' });
  const dry = run('--dry-run');
  assert.match(dry, /Cards: 2 added/);
  assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8')).relations, undefined, 'dry run: nothing written');
  const out = run();
  assert.match(out, /Links: 1 added/);
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const cards = Object.values(state.relations.nodes) as Array<{ ref?: { id: string } }>;
  assert.equal(cards.length, 2);
  assert.ok(cards.some((c) => c.ref?.id === 'a1'));
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('.relations-') && f.endsWith('.bak')).length, 1, 'a backup next to the state');
  run();
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(statePath, 'utf8')).relations.nodes).length, 2, 'running it twice does not duplicate');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('importBoard: a malformed file throws', () => {
  assert.throws(() => importBoard({} as never, 'nope', { uid: (p) => p + '_1', now: 1 }), /Invalid board file/);
});

// ---------------------------------------------------------------------------------------------------------------------
const PORT = Number(process.env.SR_TEST_PORT) || 3700;
const srv = await startServer({ port: PORT });
try {
  console.log('Server');
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur Un' }));
  const rel = () => gm.state.relations as RelationsState;

  await test('the GM view has an empty board with auto links on; players get an empty investigation board', () => {
    assert.ok(rel());
    assert.equal(typeof rel().nodes, 'object');
    assert.equal(rel().settings.autoLinks, true);
    const { team, ...rest } = p1.state.relations as PlayerRelationsView;
    assert.deepEqual(rest, { player: true, nodes: {}, links: {}, party: { nodes: {}, links: {}, teamNotes: {} }, partyBoard: true });
    const pcs = Object.values(gm.state.actors).filter((a) => a.type === 'pc' && !a.retired).map((a) => 'team:' + a.id).sort();
    assert.deepEqual(Object.keys(team).sort(), pcs, 'the runners of the team are on the board');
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
    assert.equal(Object.keys((p1.state.relations as PlayerRelationsView).nodes).length, 0);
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


  await test('reveals: to one player, a link reveals its ends, player texts, log line, hide per player and for all', async () => {
    const p2 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur Deux' }));
    const u1 = p1.state.me.id;
    const u2 = p2.state.me.id;
    const a = await gm.send<string>('relations/addNode', { node: { kind: 'person', label: 'Dorian Ashe', subtitle: 'AG Chemie', body: 'GM secret', tags: ['corpo'] } });
    const b = await gm.send<string>('relations/addNode', { node: { kind: 'org', label: 'Hollow Pine' } });
    const c = await gm.send<string>('relations/addNode', { node: { kind: 'place', label: 'Lab' } });
    await gm.send('relations/updateNode', { nodeId: a, patch: { playerLabel: 'Mr. Johnson', playerBody: 'He pays', revealImage: 'yes' } });
    const l = await gm.send<string>('relations/addLink', { link: { from: a, to: b, kind: 'works-for', label: 'Front' } });
    await gm.send('relations/updateLink', { linkId: l, patch: { playerLabel: 'Linked?' } });
    await assert.rejects(p1.send('relations/reveal', { nodeIds: [a], to: 'all' }));
    await assert.rejects(gm.send('relations/reveal', { nodeIds: [a], to: ['nobody'] }), /Choose at least one player/);

    const res = await gm.send<{ notified: string[] }>('relations/reveal', { nodeIds: [a], to: [u1] });
    assert.deepEqual(res.notified, [u1]);
    await settle();
    let v1 = p1.state.relations as PlayerRelationsView;
    assert.equal(v1.player, true);
    assert.deepEqual(Object.keys(v1.nodes), [a]);
    assert.equal(v1.nodes[a].label, 'Mr. Johnson');
    assert.equal(v1.nodes[a].body, 'He pays');
    assert.ok(!JSON.stringify(v1).includes('GM secret') && !JSON.stringify(v1).includes('corpo'));
    assert.equal(Object.keys((p2.state.relations as PlayerRelationsView).nodes).length, 0);
    assert.ok(p1.state.log.some((e) => /investigation board was updated/.test(e.text || '')), 'the player gets a log line');
    assert.ok(!p2.state.log.some((e) => /investigation board was updated/.test(e.text || '')), 'not the other player');

    await gm.send('relations/reveal', { linkIds: [l], to: 'all' });
    await settle();
    v1 = p1.state.relations as PlayerRelationsView;
    const v2 = p2.state.relations as PlayerRelationsView;
    assert.deepEqual(Object.keys(v2.nodes).sort(), [a, b].sort(), 'the link revealed its ends');
    assert.equal(v2.links[l].label, 'Linked?');
    assert.equal(rel().nodes[a].revealedTo, 'all');
    assert.equal(v1.nodes[c], undefined);

    await gm.send('relations/hide', { nodeIds: [b], from: [u1] });
    await settle();
    assert.equal((p1.state.relations as PlayerRelationsView).nodes[b], undefined);
    assert.equal((p1.state.relations as PlayerRelationsView).links[l], undefined, 'a link with a hidden end disappears');
    assert.ok((p2.state.relations as PlayerRelationsView).nodes[b], 'still visible to the other player');
    assert.deepEqual(rel().nodes[b].revealedTo, [u2]);

    await gm.send('relations/hide', { nodeIds: [a, b], linkIds: [l] });
    await settle();
    assert.equal(Object.keys((p2.state.relations as PlayerRelationsView).nodes).length, 0);
    assert.deepEqual(rel().nodes[a].revealedTo, []);
    p2.close();
  });


  await test('party board: pins, links, moves; authors only edit their own; hidden cards stay out; GM lock', async () => {
    const p2 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur Trois' }));
    const u1 = p1.state.me.id;
    const shown = await gm.send<string>('relations/addNode', { node: { kind: 'org', label: 'Shown corp', x: 10, y: 20 } });
    const hidden = await gm.send<string>('relations/addNode', { node: { kind: 'org', label: 'Hidden corp' } });
    await gm.send('relations/reveal', { nodeIds: [shown], to: [u1] });

    const pin = await p1.send<string>('relations/partyAddNode', { label: '  The van  ', note: 'Seen twice', color: 'cyan', x: 5, y: 6 });
    await assert.rejects(p1.send('relations/partyAddNode', { label: '   ' }), /name/);
    await settle();
    const v2 = p2.state.relations as PlayerRelationsView;
    assert.equal(v2.party.nodes[pin].label, 'The van', 'the whole party sees the pin');
    assert.equal(v2.party.nodes[pin].color, 'cyan');
    await assert.rejects(p2.send('relations/partyUpdateNode', { nodeId: pin, patch: { label: 'Mine now' } }), /Only its author/);
    await p1.send('relations/partyUpdateNode', { nodeId: pin, patch: { note: 'Seen three times', color: 'nope' } });

    // Links: to a revealed card yes, to a hidden one no; another player who does not see the card does not get it.
    const pl = await p1.send<string>('relations/partyAddLink', { from: pin, to: shown, label: 'Parked there' });
    await assert.rejects(p1.send('relations/partyAddLink', { from: pin, to: hidden }), /Card not found/);
    await assert.rejects(p1.send('relations/partyAddLink', { from: pin, to: pin }), /itself/);
    // Moves: a revealed card goes to the party layout (the GM board does not move), a hidden one is ignored.
    const mv = await p1.send<{ moved: number }>('relations/partyMove', { moves: [{ id: shown, x: 300, y: 400 }, { id: hidden, x: 1, y: 1 }, { id: pin, x: 50, y: 60 }] });
    assert.equal(mv.moved, 2);
    await settle();
    const v1 = p1.state.relations as PlayerRelationsView;
    assert.equal(v1.party.links[pl].label, 'Parked there');
    assert.equal(v1.party.nodes[pin].note, 'Seen three times');
    assert.equal(v1.party.nodes[pin].color, 'cyan');
    assert.deepEqual([v1.nodes[shown].x, v1.nodes[shown].y], [300, 400]);
    assert.deepEqual([rel().nodes[shown].x, rel().nodes[shown].y], [10, 20]);
    assert.equal((p2.state.relations as PlayerRelationsView).party.links[pl], undefined, 'p2 does not see the card');
    assert.ok(rel().party.nodes[pin], 'the GM sees the party layer');

    // Lock: players refused, the GM may still tidy up.
    await gm.send('relations/settings', { partyBoard: false });
    await settle();
    assert.equal((p1.state.relations as PlayerRelationsView).partyBoard, false);
    await assert.rejects(p1.send('relations/partyAddNode', { label: 'x' }), /locked/);
    await gm.send('relations/settings', { partyBoard: true });

    // Deleting the GM card drops the party's links to it and its party position.
    await gm.send('relations/deleteNode', { nodeId: shown });
    await settle();
    assert.equal(rel().party.links[pl], undefined);
    assert.equal(rel().party.positions[shown], undefined);
    await assert.rejects(p2.send('relations/partyDeleteNode', { nodeId: pin }), /Only its author/);
    await gm.send('relations/partyDeleteNode', { nodeId: pin });
    await gm.send('relations/deleteNode', { nodeId: hidden });
    await settle();
    assert.equal(Object.keys((p1.state.relations as PlayerRelationsView).party.nodes).length, 0);
    p2.close();
  });


  await test('party board: pin types and status, link kinds and direction, team notes on revealed cards', async () => {
    const p2 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur Quatre' }));
    const u1 = p1.state.me.id;
    const card = await gm.send<string>('relations/addNode', { node: { kind: 'person', label: 'The fixer' } });
    const other = await gm.send<string>('relations/addNode', { node: { kind: 'place', label: 'Secret lab' } });
    await gm.send('relations/reveal', { nodeIds: [card], to: [u1] });

    // Pins: a type and a status at creation or later; '' gives back a plain lead, 'active' clears the status.
    const pin = await p1.send<string>('relations/partyAddNode', { label: 'Black van', kind: 'thing', status: 'unknown' });
    const lead = await p1.send<string>('relations/partyAddNode', { label: 'A hunch', kind: 'nope', status: 'nope' });
    await settle();
    let r = rel();
    assert.equal(r.party.nodes[pin].kind, 'thing');
    assert.equal(r.party.nodes[pin].status, 'unknown');
    assert.equal(r.party.nodes[lead].kind, undefined, 'unknown kinds are ignored');
    assert.equal(r.party.nodes[lead].status, undefined);
    await p1.send('relations/partyUpdateNode', { nodeId: lead, patch: { kind: 'org', status: 'dead' } });
    await p1.send('relations/partyUpdateNode', { nodeId: pin, patch: { kind: '', status: 'active' } });
    await assert.rejects(p2.send('relations/partyUpdateNode', { nodeId: lead, patch: { kind: 'place' } }), /Only its author/);
    await settle();
    r = rel();
    assert.equal(r.party.nodes[lead].kind, 'org');
    assert.equal(r.party.nodes[lead].status, 'dead');
    assert.equal(r.party.nodes[pin].kind, undefined);
    assert.equal(r.party.nodes[pin].status, undefined);

    // Links: a kind brings its direction; update the kind, the direction, reverse; '' = a plain line again.
    const l = await p1.send<string>('relations/partyAddLink', { from: lead, to: card, kind: 'works-for' });
    await settle();
    assert.equal(rel().party.links[l].kind, 'works-for');
    assert.equal(rel().party.links[l].directed, true);
    await p1.send('relations/partyUpdateLink', { linkId: l, kind: 'ally' });
    await settle();
    assert.equal(rel().party.links[l].directed, false, 'the new kind’s direction');
    await p1.send('relations/partyUpdateLink', { linkId: l, directed: true, reverse: true });
    await settle();
    assert.deepEqual([rel().party.links[l].from, rel().party.links[l].to, rel().party.links[l].directed], [card, lead, true]);
    await p1.send('relations/partyUpdateLink', { linkId: l, label: 'Hired them' });
    await p1.send('relations/partyUpdateLink', { linkId: l, kind: '' });
    await settle();
    assert.equal(rel().party.links[l].kind, undefined);
    assert.equal(rel().party.links[l].label, 'Hired them', 'other fields kept');
    await assert.rejects(p2.send('relations/partyUpdateLink', { linkId: l, kind: 'hostile' }), /Only its author/);

    // Team notes: any player who sees the card; others neither write nor receive them; '' clears; hidden cards refused.
    await p1.send('relations/partyNote', { cardId: card, text: 'Probably works for Aztech' });
    await assert.rejects(p2.send('relations/partyNote', { cardId: card, text: 'x' }), /Card not found/);
    await assert.rejects(p1.send('relations/partyNote', { cardId: other, text: 'x' }), /Card not found/);
    await settle();
    const v1 = p1.state.relations as PlayerRelationsView;
    assert.equal(v1.party.teamNotes[card].text, 'Probably works for Aztech');
    assert.equal(v1.party.teamNotes[card].by, u1);
    assert.deepEqual((p2.state.relations as PlayerRelationsView).party.teamNotes, {}, 'p2 does not see the card');
    await gm.send('relations/reveal', { nodeIds: [card], to: 'all' });
    await p2.send('relations/partyNote', { cardId: card, text: 'Or for Renraku' });
    await settle();
    assert.equal((p1.state.relations as PlayerRelationsView).party.teamNotes[card].text, 'Or for Renraku', 'shared by the team');
    await gm.send('relations/settings', { partyBoard: false });
    await assert.rejects(p1.send('relations/partyNote', { cardId: card, text: 'x' }), /locked/);
    await gm.send('relations/settings', { partyBoard: true });
    await p2.send('relations/partyNote', { cardId: card, text: '  ' });
    await settle();
    assert.equal(rel().party.teamNotes[card], undefined, 'an empty note is removed');

    // Deleting the GM card drops the team's notes on it.
    await p1.send('relations/partyNote', { cardId: card, text: 'Again' });
    await gm.send('relations/deleteNode', { nodeId: card });
    await settle();
    assert.equal(rel().party.teamNotes[card], undefined);
    await gm.send('relations/partyDeleteNode', { nodeId: pin });
    await gm.send('relations/partyDeleteNode', { nodeId: lead });
    await gm.send('relations/deleteNode', { nodeId: other });
    await settle();
    p2.close();
  });


  await test('import: refs by name, acts by title, file ids for links, dry run, idempotent, no reveals, export round trip', async () => {
    const actor = await gm.send<string>('actor/create', { type: 'npc', name: 'Élise Varga' });
    const acts = (gm.state.campaign as { acts: Array<{ id: string; title: string }> }).acts;
    const board = {
      version: 1,
      nodes: [
        { id: 'elise', ref: { name: 'elise varga' }, subtitle: 'Decker', acts: ['Acte 1'], revealedTo: 'all' },
        { id: 'ghost', ref: { type: 'actor', name: 'Nobody Here' } },
        { id: 'corp', kind: 'org', label: 'Hollow Pine', x: 40, y: 50, playerLabel: 'A shell company' },
        { id: 'bad' },
      ],
      links: [
        { from: 'elise', to: 'corp', kind: 'works-for', label: 'Paid by' },
        { from: 'elise', to: 'missing' },
      ],
    };
    const before = JSON.stringify(rel());
    const dry = await gm.send<any>('relations/import', { board, dryRun: true });
    assert.equal(dry.added, 3);
    assert.deepEqual(dry.unresolved, ['Nobody Here']);
    assert.equal(dry.skipped.length, 2, 'a card without a name and a link to an unknown card');
    await settle();
    assert.equal(JSON.stringify(rel()), before, 'a dry run changes nothing');

    const rep = await gm.send<any>('relations/import', { board });
    await settle();
    const elise = rel().nodes[rep.ids.elise];
    assert.deepEqual(elise.ref, { type: 'actor', id: actor });
    assert.equal(elise.subtitle, 'Decker');
    // An exact title wins over a title that only starts with it.
    const act1 = acts.find((a) => a.title === 'Acte 1') || acts.find((a) => a.title.startsWith('Acte 1'));
    if (act1) assert.deepEqual(elise.actIds, [act1.id]);
    assert.deepEqual(elise.revealedTo, [], 'reveals are never imported');
    assert.equal(rel().nodes[rep.ids.ghost].label, 'Nobody Here', 'unresolved ref → free card');
    assert.deepEqual([rel().nodes[rep.ids.corp].x, rel().nodes[rep.ids.corp].y], [40, 50]);
    assert.equal(rel().nodes[rep.ids.corp].playerLabel, 'A shell company');
    const link = Object.values(rel().links).find((l) => l.from === rep.ids.elise && l.to === rep.ids.corp)!;
    assert.equal(link.label, 'Paid by');
    assert.equal(link.directed, true);
    const e = rel().nodes[rep.ids.elise];
    const g = rel().nodes[rep.ids.ghost];
    assert.ok(Math.abs(e.x - g.x) >= 100 || Math.abs(e.y - g.y) >= 40, 'new cards are spread, not stacked');

    // Again: the same cards and link are updated, not duplicated.
    const count = [Object.keys(rel().nodes).length, Object.keys(rel().links).length];
    const again = await gm.send<any>('relations/import', { board: { nodes: [{ ref: { name: 'Élise Varga' }, status: 'dead' }], links: [{ from: rep.ids.elise, to: rep.ids.corp, kind: 'works-for', notes: 'n2' }] } });
    await settle();
    assert.equal(again.updated, 1);
    assert.equal(again.linksUpdated, 1);
    assert.deepEqual([Object.keys(rel().nodes).length, Object.keys(rel().links).length], count);
    assert.equal(rel().nodes[rep.ids.elise].status, 'dead');
    await assert.rejects(p1.send('relations/import', { board }));

    // Export: GM only, refs carry their names.
    const gmToken = (gm.socket.auth as { token: string }).token;
    const res = await fetch(`${srv.url}/api/relations/export`, { headers: { Authorization: `Bearer ${gmToken}` } });
    assert.equal(res.status, 200);
    const file = await res.json();
    const exported = file.nodes.find((n: any) => n.id === rep.ids.elise);
    assert.equal(exported.ref.name, 'Élise Varga');
    assert.ok(file.links.length >= 1);
    const denied = await fetch(`${srv.url}/api/relations/export`);
    assert.notEqual(denied.status, 200);
    for (const id of Object.values(rep.ids) as string[]) await gm.send('relations/deleteNode', { nodeId: id });
  });

  await test('party board: handouts and news received pinned once, runners of the team linked and moved', async () => {
    const u1 = p1.state.me.id;
    const pc = Object.values(gm.state.actors).find((a) => a.type === 'pc' && !a.retired)!;
    const hid = await gm.send<string>('campaign/addHandout', { title: 'Floor plan', body: 'secret', image: '' });
    const secret = await gm.send<string>('campaign/addHandout', { title: 'Not yours', body: '', image: '' });
    const nid = await gm.send<string>('campaign/addNews', { headline: 'Runners hit Renraku', actorIds: [pc.id] });
    await gm.send('campaign/revealHandout', { handoutId: hid, to: [u1] });
    await gm.send('campaign/revealNews', { newsId: nid, to: 'all' });
    const pin = await p1.send<string>('relations/partyAddNode', { file: { type: 'handout', id: hid }, x: 1, y: 2 });
    assert.equal(await p1.send<string>('relations/partyAddNode', { file: { type: 'handout', id: hid } }), pin, 'pinned once');
    await assert.rejects(p1.send('relations/partyAddNode', { file: { type: 'handout', id: secret } }), /not found/, 'not received');
    await assert.rejects(p1.send('relations/partyAddNode', { file: { type: 'map', id: hid } }), /Invalid reference/);
    const npin = await p1.send<string>('relations/partyAddNode', { file: { type: 'news', id: nid } });
    await settle();
    const v = p1.state.relations as PlayerRelationsView;
    assert.deepEqual([v.party.nodes[pin].label, v.party.nodes[pin].kind, v.party.nodes[pin].file], ['Floor plan', 'thing', { type: 'handout', id: hid }]);
    assert.deepEqual([v.party.nodes[npin].label, v.party.nodes[npin].kind], ['Runners hit Renraku', 'event']);
    // A runner: linked to a pin, moved by the party; a retired runner leaves the board with its links.
    const tid = 'team:' + pc.id;
    assert.equal(v.team[tid].name, pc.name);
    const link = await p1.send<string>('relations/partyAddLink', { from: npin, to: tid });
    await p1.send('relations/partyMove', { moves: [{ id: tid, x: 300, y: 40 }] });
    await assert.rejects(p1.send('relations/partyAddLink', { from: npin, to: 'team:nobody' }), /not found/);
    await settle();
    const v2 = p1.state.relations as PlayerRelationsView;
    assert.deepEqual([v2.team[tid].x, v2.team[tid].y], [300, 40]);
    assert.ok(v2.party.links[link]);
    await gm.send('actor/update', { actorId: pc.id, patch: { retired: true } });
    await gm.send('relations/settings', { autoLinks: true }); // any action: ensureRelations cleans up
    await settle();
    const v3 = p1.state.relations as PlayerRelationsView;
    assert.ok(!v3.team[tid] && !v3.party.links[link], 'retired: off the board, links dropped');
    await gm.send('actor/update', { actorId: pc.id, patch: { retired: false } });
    // GM: handout / news cards; a news card is linked to its runners automatically.
    const nc = await gm.send<string>('relations/addNode', { node: { ref: { type: 'news', id: nid } } });
    const ac = await gm.send<string>('relations/addNode', { node: { ref: { type: 'actor', id: pc.id } } });
    const hc = await gm.send<string>('relations/addNode', { node: { ref: { type: 'handout', id: hid } } });
    await settle();
    assert.deepEqual([rel().nodes[nc].kind, rel().nodes[hc].kind], ['event', 'thing']);
    assert.equal(nodeName(gm.state as unknown as RefSource, rel().nodes[hc]), 'Floor plan');
    const auto = deriveLinks(gm.state as unknown as RefSource, Object.values(rel().nodes), Object.values(rel().links));
    assert.ok(auto.some((l) => l.reason === 'news-about' && l.from === nc && l.to === ac));
    for (const id of [nc, ac, hc, pin, npin]) await (rel().nodes[id] ? gm.send('relations/deleteNode', { nodeId: id }) : gm.send('relations/partyDeleteNode', { nodeId: id }));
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
