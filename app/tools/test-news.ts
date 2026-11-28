// In-world news feed tests (campaign/news): node tools/test-news.ts  (port 3920; exit code != 0 on failure)
import assert from 'node:assert/strict';
import { awarenessLevel, defaultOutlet, NEWS_STYLES, outletKnowsName, outletOf } from '../shared/news.ts';
import { startServer, login, client, settle } from './test-client.ts';
import type { Campaign, PlayerCampaignView } from '../shared/types.ts';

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

console.log('shared/news.ts');
await test('styles, default outlets, Public Awareness levels (SR5 p. 368-369)', () => {
  assert.deepEqual(NEWS_STYLES, ['trid', 'bbs', 'corp', 'tabloid']);
  assert.equal(defaultOutlet('bbs'), 'The Undernet Board');
  assert.equal(outletOf({ style: 'trid', outlet: '  ' }), 'Sound Trid 9');
  assert.equal(outletOf({ style: 'trid', outlet: 'KSAF' }), 'KSAF');
  assert.deepEqual([0, 3, 4, 6, 7, 9, 10, 25].map((n) => awarenessLevel(n).level), [0, 0, 1, 1, 2, 2, 3, 3]);
  assert.equal(outletKnowsName('trid', 6), false);
  assert.equal(outletKnowsName('corp', 7), true);
  assert.equal(outletKnowsName('bbs', 4), true);
  assert.equal(outletKnowsName('bbs', 3), false);
});

console.log('Server');
const srv = await startServer({ port: 3920 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Lecteur Un' }));
  const p2 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Lecteur Deux' }));
  await settle();
  const p1Id = Object.values(gm.state.users).find((u) => u.name === 'Lecteur Un')!.id;
  const p2Id = Object.values(gm.state.users).find((u) => u.name === 'Lecteur Deux')!.id;
  const camp = () => gm.state.campaign as Campaign;
  const pnews = (c: typeof p1) => (c.state.campaign as PlayerCampaignView).news;
  const quest = camp().quests[0];
  const session = camp().sessions[0];
  const district = gm.state.city.districts[0]?.id;
  const pc = Object.values(gm.state.actors).find((a) => a.type === 'pc')!;
  const npc = Object.values(gm.state.actors).find((a) => a.type === 'npc');

  let id = '';
  await test('addNews: created hidden, day defaults to the downtime calendar, PCs only in actorIds', async () => {
    id = await gm.send('campaign/addNews', {
      headline: '  Fusillade à Redmond  ', body: '**Trois morts**', style: 'trid', district, questId: quest.id, sessionId: session.id,
      dateLabel: '14 mars 2080', actorIds: [pc.id, pc.id, ...(npc ? [npc.id] : []), 'nobody'], gmNotes: 'NOTE-MJ-SECRETE',
    });
    await settle();
    const n = camp().news.find((x) => x.id === id)!;
    assert.ok(n);
    assert.equal(n.headline, 'Fusillade à Redmond');
    assert.deepEqual(n.revealedTo, []);
    assert.equal(n.day, gm.state.training?.daysElapsed || 0);
    assert.deepEqual(n.actorIds, [pc.id]);
    assert.equal(n.outlet, '');
    assert.equal(n.district, district);
    assert.equal(pnews(p1).length, 0, 'hidden from players');
    assert.ok(!JSON.stringify(p1.state).includes('Fusillade'));
  });

  await test('validation: empty headline, bad style, district, quest, session, day', async () => {
    await assert.rejects(gm.send('campaign/addNews', { headline: '   ' }), /headline cannot be empty/);
    await assert.rejects(gm.send('campaign/addNews', { headline: 'x', style: 'blog' }), /Unknown news style/);
    await assert.rejects(gm.send('campaign/addNews', { headline: 'x', district: 'atlantis' }), /Unknown district/);
    await assert.rejects(gm.send('campaign/addNews', { headline: 'x', questId: 'q_nope' }), /Quest not found/);
    await assert.rejects(gm.send('campaign/addNews', { headline: 'x', sessionId: 'ses_nope' }), /Session not found/);
    await assert.rejects(gm.send('campaign/addNews', { headline: 'x', day: 1.5 }), /whole number/);
    await assert.rejects(gm.send('campaign/addNews', { headline: 'x', day: 100001 }), /whole number/);
    await assert.rejects(gm.send('campaign/updateNews', { newsId: id, patch: { style: 'blog' } }), /Unknown news style/);
    await assert.rejects(gm.send('campaign/updateNews', { newsId: id, patch: { headline: '' } }), /headline cannot be empty/);
    await assert.rejects(gm.send('campaign/updateNews', { newsId: 'nope', patch: {} }), /News item not found/);
  });

  await test('updateNews: fields patched and clipped, revealedTo not patchable', async () => {
    await gm.send('campaign/updateNews', { newsId: id, patch: { style: 'bbs', outlet: 'Glitch', headline: 'H'.repeat(300), day: 12, revealedTo: 'all', district: '' } });
    await settle();
    const n = camp().news.find((x) => x.id === id)!;
    assert.equal(n.style, 'bbs');
    assert.equal(n.outlet, 'Glitch');
    assert.equal(n.headline.length, 160);
    assert.equal(n.day, 12);
    assert.equal(n.district, '');
    assert.deepEqual(n.revealedTo, []);
    await gm.send('campaign/updateNews', { newsId: id, patch: { headline: 'Fusillade à Redmond', district } });
  });

  await test('players cannot use news actions', async () => {
    await assert.rejects(p1.send('campaign/addNews', { headline: 'x' }), /GM-only action/);
    await assert.rejects(p1.send('campaign/revealNews', { newsId: id, to: 'all' }), /GM-only action/);
  });

  await test('reveal to one player, then to all (notified), private fields stripped', async () => {
    p1.events.length = 0;
    p2.events.length = 0;
    const r = await gm.send('campaign/revealNews', { newsId: id, to: [p1Id] });
    assert.deepEqual(r.notified, [p1Id]);
    await settle(200);
    assert.equal(pnews(p1).length, 1);
    assert.equal(pnews(p2).length, 0);
    const n = pnews(p1)[0] as unknown as Record<string, unknown>;
    assert.equal(n.headline, 'Fusillade à Redmond');
    assert.equal(n.toAll, false);
    assert.equal(n.district, district);
    assert.equal(n.dateLabel, '14 mars 2080');
    assert.deepEqual(n.actorIds, [pc.id]);
    for (const k of ['gmNotes', 'questId', 'sessionId', 'revealedTo']) assert.equal(n[k], undefined, `${k} stripped`);
    assert.ok(!JSON.stringify(p1.state.campaign).includes('NOTE-MJ-SECRETE'));
    assert.ok(p1.events.some((e) => e.ev === 'campaign/news' && e.data.id === id));
    assert.ok(p1.events.some((e) => e.ev === 'sfx' && e.data.id === 'notify'));
    assert.ok(!p2.events.some((e) => e.ev === 'campaign/news'));
    assert.deepEqual((await gm.send('campaign/revealNews', { newsId: id, to: [p1Id] })).notified, [], 'no second notification');
    const all = await gm.send('campaign/revealNews', { newsId: id, to: 'all' });
    assert.deepEqual(all.notified, [p2Id]);
    await settle(200);
    assert.equal(pnews(p2).length, 1);
    assert.equal(pnews(p2)[0].toAll, true);
    assert.ok(p2.events.some((e) => e.ev === 'campaign/news'));
    await assert.rejects(gm.send('campaign/revealNews', { newsId: id, to: ['nobody'] }), /Choose at least one player/);
  });

  await test('hide from one player, then from all', async () => {
    await gm.send('campaign/hideNews', { newsId: id, userId: p1Id });
    await settle(200);
    assert.equal(pnews(p1).length, 0);
    assert.equal(pnews(p2).length, 1);
    await gm.send('campaign/hideNews', { newsId: id });
    await settle(200);
    assert.equal(pnews(p2).length, 0);
    assert.deepEqual(camp().news.find((x) => x.id === id)!.revealedTo, []);
  });

  await test('handouts still reveal the same way (shared reveal helper)', async () => {
    const hid = await gm.send('campaign/addHandout', { title: 'Plan' });
    const r = await gm.send('campaign/revealHandout', { handoutId: hid, to: 'all' });
    assert.deepEqual(r.notified.sort(), [p1Id, p2Id].sort());
    await settle(200);
    assert.ok(p1.events.some((e) => e.ev === 'campaign/handout' && e.data.id === hid));
  });

  await test('deleteNews, then the 300 cap refuses new items', async () => {
    await gm.send('campaign/deleteNews', { newsId: id });
    await settle();
    assert.ok(!camp().news.some((x) => x.id === id));
    const have = camp().news.length;
    for (let i = have; i < 300; i++) await gm.send('campaign/addNews', { headline: `N${i}` });
    await assert.rejects(gm.send('campaign/addNews', { headline: 'one too many' }), /Too many news items \(300\)/);
    await settle();
    assert.equal(camp().news.length, 300);
  });
} finally {
  await srv.stop();
}

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
