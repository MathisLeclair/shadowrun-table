// Storylines (docs/modules/storylines.md): several campaigns on one table, one played at a time.
// Pure part: ensureStorylines / swap. Live part (port 3714): actions, GM and player views, the seed, a restart, a quest
// pack imported into a new storyline.
import assert from 'node:assert/strict';
import { FIRST_STORYLINE, allQuestIds, emptyCampaign, emptyRelations, ensureStorylines, swapStoryline } from '../server/lib/storylines.ts';
import { startServer, login, client, settle } from './test-client.ts';
import type { Campaign, GmStorylinesView, PlayerCampaignView, PlayerStorylinesView, RelationsState, TableState } from '../shared/types.ts';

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

console.log('Pure');
await test('a table without storylines gets one: the campaign it has, refreshed by the seed', () => {
  const state = { campaign: { ...emptyCampaign(), quests: [{ id: 'q1' }] }, relations: emptyRelations() } as unknown as TableState;
  const sl = ensureStorylines(state, 'Project Lazarus', 5);
  assert.deepEqual(sl.list, [{ id: FIRST_STORYLINE, title: 'Project Lazarus', summary: '', status: 'ongoing', createdAt: 5 }]);
  assert.equal(sl.activeId, FIRST_STORYLINE);
  assert.equal(sl.seededId, FIRST_STORYLINE);
  assert.deepEqual(sl.stored, {});
});

await test('sanitized: duplicate ids dropped, a missing active falls back, every other storyline has its data', () => {
  const state = {
    campaign: emptyCampaign(),
    relations: { ...emptyRelations(), settings: { autoLinks: false, partyBoard: true } },
    storylines: { activeId: 'gone', seededId: 'gone', list: [{ id: 'a', title: '  A  ' }, { id: 'a', title: 'dup' }, { id: 'b', title: '', status: 'finished' }, 'junk'], stored: { b: { campaign: { quests: [{ id: 'qb' }] } } } },
  } as unknown as TableState;
  const sl = ensureStorylines(state, 'x');
  assert.deepEqual(sl.list.map((m) => [m.id, m.title, m.status]), [['a', 'A', 'ongoing'], ['b', 'b', 'finished']]);
  assert.equal(sl.activeId, 'a');
  assert.equal(sl.seededId, null);
  assert.deepEqual(Object.keys(sl.stored), ['b']);
  assert.equal(sl.stored.b.relations.settings.autoLinks, false, 'a board made up keeps the GM settings');
  assert.deepEqual([...allQuestIds(state)], ['qb'], 'quests of stored storylines count');
});

await test('swap puts the current campaign and board away whole and brings the other back', () => {
  const a = { ...emptyCampaign(), notes: 'A' } as Campaign;
  const b = { ...emptyCampaign(), notes: 'B' } as Campaign;
  const ra = emptyRelations() as RelationsState;
  const state = { campaign: a, relations: ra, storylines: { activeId: 'a', seededId: 'a', list: [{ id: 'a' }, { id: 'b' }], stored: { b: { campaign: b, relations: emptyRelations() } } } } as unknown as TableState;
  swapStoryline(state, 'b');
  assert.equal(state.campaign, b);
  assert.equal(state.storylines.activeId, 'b');
  assert.equal(state.storylines.stored.a.campaign, a);
  assert.equal(state.storylines.stored.a.relations, ra);
  assert.equal(state.storylines.stored.b, undefined);
});

console.log('Server');
const srv = await startServer({ port: 3714, keepRuntime: true });
let srv2: Awaited<ReturnType<typeof startServer>> | null = null;
try {
  const gmToken = await login(srv.url, { role: 'gm', password: 'lazarus' });
  const gm = await client(srv.url, gmToken);
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Runner One' }));
  await settle();
  const p1Id = Object.values(gm.state.users).find((u) => u.name === 'Runner One')!.id;
  const camp = () => gm.state.campaign as Campaign;
  const gmSl = () => gm.state.storylines as GmStorylinesView;
  const pSl = () => p1.state.storylines as PlayerStorylinesView;
  let main = '';
  let hid = '';

  await test('the seeded campaign is the first storyline; views never carry the stored data', async () => {
    const v = gmSl();
    assert.equal(v.list.length, 1);
    main = v.activeId;
    assert.equal(v.seededId, main);
    assert.ok(v.list[0].counts.quests >= 5, 'counts of the live campaign');
    assert.equal((v as unknown as { stored?: unknown }).stored, undefined);
    assert.deepEqual(pSl(), { activeId: main, title: v.list[0].title, past: [] });
  });

  await test('players cannot use storyline actions', async () => {
    await assert.rejects(p1.send('campaign/addStoryline', { title: 'x' }), /GM-only action/);
    await assert.rejects(p1.send('campaign/switchStoryline', { storylineId: main }), /GM-only action/);
  });

  let next = '';
  await test('a new storyline, played at once: an empty campaign and board; what players got stays in their files', async () => {
    hid = await gm.send<string>('campaign/addHandout', { title: 'Lazarus clue', body: 'old' });
    await gm.send('campaign/revealHandout', { handoutId: hid, to: [p1Id] });
    await gm.send('campaign/updatePlayerRecap', { text: 'The story so far' });
    await gm.send('relations/addNode', { node: { kind: 'person', label: 'Old contact' } });
    await settle(200);
    const oldCards = Object.keys((gm.state.relations as RelationsState).nodes).length;
    assert.ok(oldCards > 0);
    const before = camp().quests.length;
    await assert.rejects(gm.send('campaign/addStoryline', { title: '   ' }), /The storyline needs a title/);
    next = await gm.send<string>('campaign/addStoryline', { title: 'Splintered State', summary: 'A new run', activate: true });
    await settle(200);
    assert.equal(gmSl().activeId, next);
    assert.deepEqual([camp().acts.length, camp().quests.length, camp().handouts.length, camp().playerRecap, camp().notes], [0, 0, 0, '', '']);
    assert.equal(Object.keys((gm.state.relations as RelationsState).nodes).length, 0, 'empty board');
    const old = gmSl().list.find((m) => m.id === main)!;
    assert.equal(old.counts.quests, before, 'the old campaign is kept whole');
    assert.equal((p1.state.campaign as PlayerCampaignView).handouts.length, 0, 'the new storyline has no handouts yet');
    const past = pSl().past;
    assert.deepEqual(past.map((p) => [p.id, p.handouts.map((h) => h.title), p.playerRecap]), [[main, ['Lazarus clue'], 'The story so far']]);
    assert.equal(pSl().title, 'Splintered State');
    assert.ok(gm.state.log.some((e) => e.text === 'Storyline: Splintered State'));
  });

  await test('rename, finish, reorder; the active one cannot be deleted', async () => {
    await gm.send('campaign/updateStoryline', { storylineId: main, patch: { title: 'Project Lazarus', status: 'finished', summary: '**done**' } });
    await assert.rejects(gm.send('campaign/updateStoryline', { storylineId: main, patch: { title: '' } }), /The storyline needs a title/);
    await gm.send('campaign/moveStoryline', { storylineId: next, dir: -1 });
    await assert.rejects(gm.send('campaign/deleteStoryline', { storylineId: next }), /Switch to another storyline/);
    await assert.rejects(gm.send('campaign/switchStoryline', { storylineId: 'nope' }), /Storyline not found/);
    await settle(200);
    assert.deepEqual(gmSl().list.map((m) => [m.title, m.status]), [['Splintered State', 'ongoing'], ['Project Lazarus', 'finished']]);
    assert.equal(pSl().past[0].status, 'finished');
  });

  await test('switching back brings the old campaign as it was', async () => {
    await gm.send('campaign/addQuest', { title: 'New run quest' });
    await gm.send('campaign/switchStoryline', { storylineId: main });
    await settle(200);
    assert.ok(camp().handouts.some((h) => h.id === hid));
    assert.ok(Object.values((gm.state.relations as RelationsState).nodes).some((n) => n.label === 'Old contact'), 'the board came back');
    assert.equal(camp().playerRecap, 'The story so far');
    assert.ok(!camp().quests.some((q) => q.title === 'New run quest'));
    assert.equal((p1.state.campaign as PlayerCampaignView).handouts.length, 1);
    assert.deepEqual(pSl().past, [], 'the new run gave this player nothing yet');
    await gm.send('campaign/switchStoryline', { storylineId: next });
    await settle(200);
    assert.ok(camp().quests.some((q) => q.title === 'New run quest'));
  });

  await test('import a quest pack into a new storyline', async () => {
    const lib = (await (await fetch(srv.url + '/api/questpacks/library', { headers: { authorization: 'Bearer ' + gmToken } })).json()) as { packs: Array<{ id: string; meta: { title: string; lang: string } }> };
    const pack = lib.packs.find((p) => p.meta.lang === 'en') || lib.packs[0];
    const r = await gm.send<{ storylineId?: string; quests: string[] }>('questpack/importLibrary', { id: pack.id, storyline: true });
    await settle(200);
    assert.ok(r.storylineId);
    assert.equal(gmSl().activeId, r.storylineId);
    assert.equal(gmSl().list.find((m) => m.id === r.storylineId)!.title, pack.meta.title);
    assert.equal(camp().quests.length, r.quests.length, 'only the pack in it');
    assert.equal(gmSl().list.length, 3);
  });

  await test('the content pack seed never fills a later storyline, across a restart', async () => {
    await gm.send('campaign/switchStoryline', { storylineId: next });
    await settle(600);
    gm.close();
    p1.close();
    await srv.stopAndWait({ keep: true });
    srv2 = await startServer({ port: 3714, runtime: srv.runtime });
    const gm2 = await client(srv2.url, await login(srv2.url, { role: 'gm', password: 'lazarus' }));
    await settle();
    const v = gm2.state.storylines as GmStorylinesView;
    assert.equal(v.activeId, next);
    assert.deepEqual((gm2.state.campaign as Campaign).quests.map((q) => q.title), ['New run quest'], 'no seed quest added');
    assert.ok(v.list.find((m) => m.id === main)!.counts.quests >= 5, 'the seeded storyline is still whole');
    // Deleting the seeded storyline: the seed is not applied anymore.
    await gm2.send('campaign/deleteStoryline', { storylineId: main });
    await settle(200);
    assert.equal((gm2.state.storylines as GmStorylinesView).seededId, null);
    gm2.close();
  });
} finally {
  if (srv2) await (srv2 as Awaited<ReturnType<typeof startServer>>).stopAndWait();
  else await srv.stopAndWait();
}

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
