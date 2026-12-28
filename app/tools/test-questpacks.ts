// Quest packs (server/lib/quest-pack.ts, server/modules/71-questpacks.ts) — run: node tools/test-questpacks.ts (port 3935)
// Table B builds a quest (act, phases, template, NPC on a map next to a PC, uploaded background, Matrix hosts, handout, thread, doc),
// exports it; table C imports it the way the client does (upload the embedded files, rewrite their URLs,
// questpack/import), then imports a pack of the built-in library.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, login, client, settle } from './test-client.ts';
import { listLibrary } from '../server/lib/quest-pack.ts';
import type { Actor, Campaign, Host, QuestPack, QuestPackListing } from '../shared/types.ts';

// The GM's own folder (SR_QUEST_DIR): packs at the top and one subfolder down; `_` and `.` entries are skipped.
const questDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-quests-'));
const builtIn = JSON.parse(fs.readFileSync(new URL('../data/quests/stolen-cargo-en.quest.json', import.meta.url), 'utf8')) as QuestPack;
const mine = (title: string) => JSON.stringify({ ...builtIn, meta: { ...builtIn.meta, title } });
fs.mkdirSync(path.join(questDir, 'my-book'));
fs.mkdirSync(path.join(questDir, '_sources'));
fs.mkdirSync(path.join(questDir, 'my-book', 'deeper'));
fs.writeFileSync(path.join(questDir, 'top.quest.json'), mine('Top pack'));
fs.writeFileSync(path.join(questDir, 'my-book', '01-first.quest.json'), mine('Book pack'));
fs.writeFileSync(path.join(questDir, 'my-book', 'deeper', 'too-deep.quest.json'), mine('Too deep'));
fs.writeFileSync(path.join(questDir, '_old.quest.json'), mine('Old'));
fs.writeFileSync(path.join(questDir, '.hidden.quest.json'), mine('Hidden'));
fs.writeFileSync(path.join(questDir, '_sources', 'SW.quest.json'), mine('Source'));
fs.writeFileSync(path.join(questDir, 'broken.quest.json'), '{ not json');

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3935, env: { SR_QUEST_DIR: questDir } });
let failures = 0;
async function test(name: string, fn: () => unknown) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (err) {
    failures++;
    console.log('  ✗', name, '\n     ', (err as Error).stack || (err as Error).message);
  }
}
const rejects = async (p: Promise<unknown>, re: RegExp) => {
  try {
    await p;
  } catch (err) {
    assert.match((err as Error).message, re);
    return;
  }
  throw new Error('expected rejection');
};
const call = async (method: string, url: string, token: string, body?: unknown) => {
  const r = await fetch(srv.url + url, { method, headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
};
const uploadAs = async (token: string, name: string, bytes: Buffer) => {
  const r = await fetch(srv.url + '/api/upload', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'x-filename': name, 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes) });
  return ((await r.json()) as { url: string }).url;
};
/** What QuestPacksView does before questpack/import: embedded files uploaded to this table, URLs rewritten. */
async function withUploads(token: string, pack: QuestPack): Promise<Omit<QuestPack, 'files'>> {
  let s = JSON.stringify({ ...pack, files: {} });
  for (const [url, f] of Object.entries(pack.files)) s = s.split(url).join(await uploadAs(token, f.name, Buffer.from(f.data, 'base64')));
  return JSON.parse(s);
}
/** The GM view's campaign (the full slice). */
const campOf = (c: { state: { campaign?: unknown } }) => c.state.campaign as Campaign;
/** The GM view's Matrix hosts (full records). */
const hostsIn = (c: { state: { matrix?: { hosts: unknown } } }) => Object.values((c.state.matrix?.hosts || {}) as Record<string, Host>);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

try {
  const admin = await srv.admin();
  const H = { 'content-type': 'application/json', authorization: 'Bearer ' + admin };
  for (const [slug, name, pw] of [['tableb', 'Table B', 'secret-b'], ['tablec', 'Table C', 'secret-c']]) {
    const r = await fetch(srv.url + '/api/admin/tables', { method: 'POST', headers: H, body: JSON.stringify({ name, slug, pack: 'blank', lang: 'en', gmPassword: pw }) });
    assert.ok(r.ok, `table ${slug} created`);
  }
  const tokB = await login(srv.url, { role: 'gm', password: 'secret-b', table: 'tableb' });
  const tokC = await login(srv.url, { role: 'gm', password: 'secret-c', table: 'tablec' });
  const gmB = await client(srv.url, tokB, { table: 'tableb' });
  const gmC = await client(srv.url, tokC, { table: 'tablec' });
  const playerTokC = await login(srv.url, { role: 'player', name: 'Ann', table: 'tablec' });
  const pC = await client(srv.url, playerTokC, { table: 'tablec' });
  await settle();

  // ----- Table B: the quest to share -----
  const bg = await uploadAs(tokB, 'warehouse.png', PNG);
  const flyer = await uploadAs(tokB, 'flyer.png', PNG);
  const actId = await gmB.send<string>('campaign/addAct', { title: 'The Docks Job', summary: 'Act summary' });
  const { templateId } = await gmB.send<{ templateId: string }>('bestiary/create', { template: { name: 'Dock guard', description: 'Bored.' }, folder: 'Mine' });
  const npcId = await gmB.send<string>('actor/create', { type: 'npc', name: 'Rhino', templateId, portrait: flyer });
  const pcId = await gmB.send<string>('actor/create', { type: 'pc', name: 'Runner' });
  const mapId = await gmB.send<string>('maps/import', {
    map: {
      name: 'Pier 9', width: 4, height: 3, tiles: ['....', '....', '....'],
      background: { url: bg, opacity: 1, mode: 'image', x: 0, y: 0, w: 4, h: 3 },
      lights: [{ id: 'lamp', x: 1, y: 1, radius: 3, on: true }],
      regions: [{ id: 'cams', name: 'Cameras', x: 0, y: 0, w: 2, h: 2 }],
      tokens: [
        { id: 'tk1', actorId: npcId, name: 'Rhino', x: 1, y: 1 },
        { id: 'tk2', actorId: pcId, name: 'Runner', x: 2, y: 1 },
        { id: 'tk3', actorId: null, name: 'Crate', x: 3, y: 2 },
      ],
    },
  });
  const docsB = path.join(srv.runtime, 'tables', 'tableb', 'docs');
  fs.mkdirSync(docsB, { recursive: true });
  fs.writeFileSync(path.join(docsB, 'docks.md'), '# Docks\n\nThe whole plan.');
  const questId = await gmB.send<string>('campaign/addQuest', { actId, title: 'Hit the pier', summary: 'Get in, get out.', npcs: [templateId, npcId, pcId], maps: [mapId], doc: 'docks.md#Docks', rewards: '5 Karma' });
  const phaseId = await gmB.send<string>('campaign/addPhase', { questId, title: 'Legwork', text: 'Ask around.' });
  await gmB.send('campaign/togglePhase', { questId, phaseId });
  await gmB.send('campaign/setQuestStatus', { questId, status: 'done' });
  const handoutId = await gmB.send<string>('campaign/addHandout', { title: 'Flyer', body: `![flyer](${flyer})`, image: flyer });
  await gmB.send('campaign/revealHandout', { handoutId, to: 'all' });
  // Matrix hosts: the pier's (linked to its map, already hacked by a runner) and one linked to nothing.
  const { id: pierHost } = await gmB.send<{ id: string }>('matrix/hostFromMap', {
    mapId, name: 'Pier 9 host', rating: 5, devices: [{ link: 'light:lamp', name: 'Neons' }, { link: 'camera:cams', name: 'Cameras' }],
  });
  await settle();
  const made = hostsIn(gmB).find((h) => h.id === pierHost)!;
  await gmB.send('matrix/hostUpdate', {
    hostId: pierHost,
    patch: {
      alert: 'active', visible: true, spotted: [pcId], perceivedBy: ['u_ann'], spider: templateId, spiderAlert: 'tpl_gone', notes: `Plan: ![plan](${flyer})`,
      ic: made.ic.map((ic) => ({ ...ic, active: true, damage: 2, detected: true })),
      files: [
        { id: 'f1', name: 'Manifest', protected: true, protection: 4, bomb: 3, value: 2000, content: 'Six crates.', edited: true },
        { id: 'f2', name: 'Payroll', bomb: 6, bombBy: pcId },
      ],
      devices: made.devices.map((d) => (d.name === 'Neons' ? { ...d, bricked: true, damage: 9, controlledBy: pcId } : { ...d, on: false })),
    },
  });
  const { templateId: spiderId } = await gmB.send<{ templateId: string }>('bestiary/create', { template: { name: 'Corp spider' } });
  const { id: corpHost } = await gmB.send<{ id: string }>('matrix/hostCreate', { name: 'Corp host', rating: 7, preset: 'fortress', folder: 'Corps' });
  await gmB.send('matrix/hostUpdate', { hostId: corpHost, patch: { spider: spiderId } });
  await gmB.send('campaign/addThread', {});
  await settle();
  const threadId = campOf(gmB).threads[0].id;

  let pack: QuestPack = null as unknown as QuestPack;
  await test('export: the quest with its act, NPCs, map, doc, handout, thread and files', async () => {
    const r = await call('POST', '/api/questpacks/export', tokB, { questIds: [questId], handoutIds: [handoutId], threadIds: [threadId], meta: { author: 'Me', license: 'CC-BY 4.0', tags: ['docks', ' '] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    pack = r.body;
    assert.equal(pack.format, 'shadowrun-table/quest');
    assert.equal(pack.meta.title, 'Hit the pier'); // no title given: the quest's
    assert.equal(pack.meta.author, 'Me');
    assert.deepEqual(pack.meta.tags, ['docks']);
    assert.equal(pack.meta.lang, 'en');
    assert.equal(pack.meta.kind, 'run');
    assert.deepEqual(pack.acts.map((a) => a.id), [actId]);
    const q = pack.quests[0];
    assert.equal(q.status, 'upcoming');
    assert.ok(q.phases.every((p) => !p.done));
    assert.deepEqual(q.npcs.sort(), [templateId, npcId].sort(), 'the PC is not carried');
    assert.deepEqual(pack.templates.map((x) => x.id), [templateId]);
    assert.deepEqual(pack.actors.map((x) => x.id), [npcId]);
    assert.equal(pack.maps.length, 1);
    assert.deepEqual(pack.maps[0].tokens.map((x) => x.id).sort(), ['tk1', 'tk3'], 'PC token dropped');
    assert.deepEqual(pack.docs, [{ name: 'docks.md', text: '# Docks\n\nThe whole plan.' }]);
    assert.deepEqual(pack.handouts[0].revealedTo, []);
    assert.equal(pack.threads.length, 1);
    assert.deepEqual(Object.keys(pack.files).sort(), [bg, flyer].sort());
    assert.equal(Buffer.from(pack.files[bg].data, 'base64').length, PNG.length);
  });

  await test('export: the host linked to the map comes along, as it was before the runners; the others when ticked', async () => {
    const lampB = gmB.state.maps[mapId].lights!.find((l) => l.id === 'lamp')!;
    assert.equal(lampB.on, false, 'bricked on table B: the light is off');
    assert.deepEqual(pack.hosts!.map((h) => h.id), [pierHost], 'only the linked host');
    const h = pack.hosts![0];
    assert.deepEqual([h.name, h.rating, h.alert, h.visible, h.spotted, h.perceivedBy, h.known], ['Pier 9 host', 5, 'none', false, [], [], undefined]);
    assert.deepEqual([h.spider, h.spiderAlert], [templateId, null], 'a spider that no longer exists is cut');
    assert.ok(h.ic.length > 1);
    for (const ic of h.ic) assert.deepEqual([ic.active, ic.damage, ic.detected, ic.crashed], [ic.type === 'patrol', 0, false, false]);
    assert.deepEqual(h.files.map((f) => [f.name, f.protection, f.bomb, f.bombBy, f.value, f.content, f.edited]), [
      ['Manifest', 4, 3, null, 2000, 'Six crates.', false],
      ['Payroll', 0, 0, null, null, '', false],
    ], 'the GM’s bomb stays, the decker’s goes');
    assert.deepEqual(h.devices.map((d) => [d.name, d.on, d.bricked, d.damage, d.controlledBy, d.link?.mapId]), [['Neons', true, false, 0, null, mapId], ['Cameras', false, false, 0, null, mapId]]);
    assert.equal(pack.maps[0].lights!.find((l) => l.id === 'lamp')!.on, true, 'the repaired light is on in the pack');
    assert.equal(pack.maps[0].regions!.find((r) => r.id === 'cams')!.cams, 'off', 'cameras the GM switched off stay off');
    const both = (await call('POST', '/api/questpacks/export', tokB, { questIds: [questId], hostIds: [corpHost, 'host_nope'] })).body as QuestPack;
    assert.deepEqual(both.hosts!.map((x) => x.id).sort(), [pierHost, corpHost].sort());
    assert.ok(both.templates.some((x) => x.id === spiderId), 'its spider comes along');
    // The table itself is untouched.
    const live = hostsIn(gmB).find((x) => x.id === pierHost)!;
    assert.deepEqual([live.alert, live.visible, live.devices[0].bricked], ['active', true, true]);
  });

  let campaignPack: QuestPack = null as unknown as QuestPack;
  await test('export by act (all its quests) and the whole campaign (a campaign pack)', async () => {
    const act2 = await gmB.send<string>('campaign/addAct', { title: 'The Fallout' });
    const q2 = await gmB.send<string>('campaign/addQuest', { actId: act2, title: 'Clean up' });
    const q3 = await gmB.send<string>('campaign/addQuest', { actId: act2, title: 'Lie low' });
    await settle();
    const byAct = (await call('POST', '/api/questpacks/export', tokB, { actIds: [act2] })).body as QuestPack;
    assert.equal(byAct.meta.kind, 'run');
    assert.equal(byAct.meta.title, 'The Fallout');
    assert.deepEqual(byAct.quests.map((q) => q.id), [q2, q3]);
    assert.deepEqual(byAct.handouts, [], 'handouts only when ticked');
    assert.deepEqual(byAct.hosts, [], 'no map, no host ticked');
    const two = (await call('POST', '/api/questpacks/export', tokB, { actIds: [actId], questIds: [q3] })).body as QuestPack;
    assert.equal(two.meta.kind, 'campaign', 'two acts make a campaign');
    assert.deepEqual(two.quests.map((q) => q.id), [questId, q3]);
    const r = await call('POST', '/api/questpacks/export', tokB, { whole: true, questIds: [] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    campaignPack = r.body;
    assert.equal(campaignPack.meta.kind, 'campaign');
    assert.equal(campaignPack.meta.title, 'Table B', 'the campaign’s name');
    assert.deepEqual(campaignPack.acts.map((a) => a.id), [actId, act2]);
    assert.deepEqual(campaignPack.quests.map((q) => q.id), [questId, q2, q3]);
    assert.deepEqual(campaignPack.handouts.map((h) => h.id), [handoutId]);
    assert.deepEqual(campaignPack.handouts[0].revealedTo, []);
    assert.equal(campaignPack.threads.length, 1);
    assert.equal(campaignPack.maps.length, 1);
    assert.deepEqual(campaignPack.hosts!.map((h) => h.id).sort(), [pierHost, corpHost].sort(), 'every host of the table');
  });

  await test('export: refuses an empty selection and players', async () => {
    assert.equal((await call('POST', '/api/questpacks/export', tokB, { questIds: [] })).status, 400);
    const pTok = await login(srv.url, { role: 'player', name: 'Bob', table: 'tableb' });
    assert.equal((await call('POST', '/api/questpacks/export', pTok, { questIds: [questId] })).status, 403);
  });

  await test('import: everything gets fresh ids, links follow, files and doc land on table C', async () => {
    const sendable = await withUploads(tokC, pack);
    const s = await gmC.send<{ quests: string[]; acts: string[]; maps: string[]; docs: string[]; templates: number; actors: number; hosts: string[] }>('questpack/import', { pack: sendable });
    await settle();
    const c = campOf(gmC);
    assert.equal(s.quests.length, 1);
    assert.equal(s.templates, 1);
    assert.equal(s.actors, 1);
    const q = c.quests.find((x) => x.id === s.quests[0])!;
    assert.notEqual(q.id, questId);
    assert.equal(q.title, 'Hit the pier');
    assert.equal(q.status, 'upcoming');
    assert.equal(q.actId, s.acts[0]);
    assert.equal(c.acts.find((a) => a.id === q.actId)?.title, 'The Docks Job');
    assert.equal(q.npcs.length, 2);
    const tpl = gmC.state.bestiary![q.npcs.find((id) => gmC.state.bestiary![id])!];
    assert.equal(tpl.name, 'Dock guard');
    assert.equal(tpl.folder, 'Hit the pier', 'templates go to a folder named after the pack');
    const npc = gmC.state.actors[q.npcs.find((id) => gmC.state.actors[id])!] as Actor;
    assert.equal(npc.name, 'Rhino');
    assert.equal(npc.type, 'npc');
    assert.equal(npc.templateId, tpl.id);
    assert.match(npc.portrait || '', /^\/t\/tablec\/uploads\//);
    const m = gmC.state.maps[q.maps[0]];
    assert.equal(m.name, 'Pier 9');
    assert.deepEqual(m.tokens.map((x) => x.actorId), [npc.id, null]);
    assert.match(m.background!.url, /^\/t\/tablec\/uploads\//);
    const img = await fetch(srv.url + m.background!.url);
    assert.equal(img.status, 200);
    assert.equal(q.doc, 'docks.md#Docks');
    assert.equal(fs.readFileSync(path.join(srv.runtime, 'tables', 'tablec', 'docs', 'docks.md'), 'utf8'), '# Docks\n\nThe whole plan.');
    const host = hostsIn(gmC).find((x) => x.id === s.hosts[0])!;
    assert.notEqual(host.id, pierHost);
    assert.deepEqual([host.name, host.rating, host.visible, host.spider, host.folder], ['Pier 9 host', 5, false, tpl.id, pack.hosts![0].folder || 'Hit the pier']);
    assert.deepEqual(host.devices.map((d) => d.link), [{ mapId: m.id, kind: 'light', targetId: 'lamp' }, { mapId: m.id, kind: 'camera', targetId: 'cams' }]);
    assert.ok(m.lights!.some((l) => l.id === 'lamp') && m.regions!.some((r) => r.id === 'cams'), 'the linked objects are on the new map');
    assert.match(host.notes, /\/t\/tablec\/uploads\//);
    const h = c.handouts.find((x) => x.title === 'Flyer')!;
    assert.deepEqual(h.revealedTo, []);
    assert.ok(!JSON.stringify(c).includes('/t/tableb/'), 'no URL of table B left');
    assert.ok(gmC.state.log.some((l) => l.i18n?.key?.startsWith('Quest pack imported')));
  });

  await test('import: a hand-made pack can’t bring a visible host or links to this table; an older pack has none', async () => {
    const mapC = Object.keys(gmC.state.maps)[0];
    const raw = { name: 'Rogue', rating: 99, visible: true, alert: 'active', spotted: ['x'], spider: 'tpl_x', devices: [{ name: 'Door', link: { mapId: mapC, kind: 'door', targetId: 'd' } }, null], ic: [{ type: 'killer', active: true }, { type: 'nope' }] };
    const { hosts: _h, files: _f, ...old } = pack;
    const s = await gmC.send<{ hosts: string[] }>('questpack/import', { pack: { ...old, hosts: [raw, 'junk'] } });
    await settle();
    assert.equal(s.hosts.length, 1);
    const h = hostsIn(gmC).find((x) => x.id === s.hosts[0])!;
    assert.deepEqual([h.rating, h.visible, h.alert, h.spider, h.folder, h.devices.length, h.devices[0].link], [12, false, 'none', null, 'Hit the pier', 1, null]);
    assert.deepEqual(h.ic.map((ic) => [ic.type, ic.active]), [['killer', false]]);
    assert.deepEqual((await gmC.send<{ hosts: string[] }>('questpack/import', { pack: old })).hosts, []);
    await rejects(gmC.send('questpack/import', { pack: { ...old, hosts: Array.from({ length: 101 }, () => raw) } }), /too many Matrix hosts/);
  });

  await test('import: players never see the imported handout, host, nor the log line', async () => {
    await settle();
    assert.deepEqual(hostsIn(pC), []);
    assert.ok(!(pC.state.campaign?.handouts || []).some((h) => h.title === 'Flyer'));
    assert.ok(!pC.state.log.some((l) => l.i18n?.key?.startsWith('Quest pack imported')));
  });

  await test('import again into an existing act: no new act, the doc is not duplicated', async () => {
    const before = campOf(gmC).acts.length;
    const target = campOf(gmC).acts[0].id;
    const s = await gmC.send<{ quests: string[]; acts: string[]; docs: string[] }>('questpack/import', { pack: await withUploads(tokC, pack), actId: target });
    await settle();
    assert.equal(campOf(gmC).acts.length, before);
    assert.deepEqual(s.acts, []);
    assert.equal(campOf(gmC).quests.find((q) => q.id === s.quests[0])?.actId, target);
    assert.deepEqual(s.docs, ['docks.md'], 'same text: the same file');
  });

  await test('import: refuses players, foreign files and unknown acts', async () => {
    await rejects(pC.send('questpack/import', { pack }), /GM/);
    await rejects(gmC.send('questpack/import', { pack: { format: 'other', quests: [] } }), /quest pack/i);
    await rejects(gmC.send('questpack/import', { pack: { ...pack, files: {}, version: 99 } }), /newer version/);
    await rejects(gmC.send('questpack/import', { pack: { ...pack, files: {}, quests: [] } }), /no quest/);
    await rejects(gmC.send('questpack/import', { pack: { ...pack, files: {} }, actId: 'act_nope' }), /Act not found/);
  });

  await test('import a campaign: its acts arrive in order after the table’s, never into an existing act', async () => {
    await rejects(gmC.send('questpack/import', { pack: { ...campaignPack, files: {} }, actId: campOf(gmC).acts[0].id }), /keeps its own acts/);
    const before = campOf(gmC).acts.length;
    const s = await gmC.send<{ acts: string[]; quests: string[] }>('questpack/import', { pack: await withUploads(tokC, campaignPack) });
    await settle();
    const acts = campOf(gmC).acts;
    assert.equal(acts.length, before + 2);
    assert.deepEqual(acts.slice(-2).map((a) => a.title), ['The Docks Job', 'The Fallout']);
    assert.deepEqual(s.quests.map((id) => campOf(gmC).quests.find((q) => q.id === id)?.title), ['Hit the pier', 'Clean up', 'Lie low']);
    assert.equal(campOf(gmC).quests.find((q) => q.id === s.quests[2])?.actId, acts[acts.length - 1].id);
  });

  await test('library: lists the built-in packs; importing one adds its quests, NPCs and map', async () => {
    const r = await call('GET', '/api/questpacks/library', tokC);
    assert.equal(r.status, 200);
    const packs = r.body.packs as QuestPackListing[];
    // One card for the scenario: the table's language (table C is in English), both versions in `variants`.
    const en = packs.find((p) => p.id === 'stolen-cargo-en');
    assert.ok(en, 'stolen-cargo-en listed');
    assert.ok(!packs.some((p) => p.id === 'stolen-cargo-fr'), 'the French version is not a card of its own');
    assert.deepEqual(en!.variants?.map((v) => [v.id, v.meta.lang, v.meta.title]), [['stolen-cargo-en', 'en', 'Stolen Cargo'], ['stolen-cargo-fr', 'fr', 'Cargaison volée']]);
    assert.equal(en!.meta.lang, 'en');
    assert.equal(en!.counts.quests, 2);
    const one = await call('GET', '/api/questpacks/library/stolen-cargo-en', tokC);
    assert.equal(one.body.meta.title, 'Stolen Cargo');
    assert.equal((await call('GET', '/api/questpacks/library/..%2Fseed', tokC)).status, 404);
    const s = await gmC.send<{ quests: string[]; maps: string[]; actors: number }>('questpack/importLibrary', { id: 'stolen-cargo-en' });
    await settle();
    assert.equal(s.quests.length, 2);
    assert.equal(s.actors, en!.counts.npcs);
    const m = gmC.state.maps[s.maps[0]];
    assert.equal(m.name, 'Warehouse 23 — Tacoma docks');
    assert.equal(m.tokens.filter((x) => x.actorId).length, en!.counts.npcs, 'every NPC token, no PC token');
    const cargo = campOf(gmC).quests.find((q) => q.id === s.quests[0])!;
    assert.equal(cargo.title, 'Recover the cargo');
    assert.equal(cargo.npcs.length, en!.counts.npcs);
    await rejects(gmC.send('questpack/importLibrary', { id: 'nope' }), /not found/);
    // Any version can be imported by its own id.
    const fr = await gmC.send<{ title: string }>('questpack/importLibrary', { id: 'stolen-cargo-fr' });
    assert.equal(fr.title, 'Cargaison volée');
    await rejects(pC.send('questpack/importLibrary', { id: 'stolen-cargo-en' }), /GM/);
    assert.equal((await call('GET', '/api/questpacks/library', playerTokC)).status, 403);
  });

  await test('library languages: a French table gets the French version first; a suffix that is not the pack’s language is no version', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-qp-lang-'));
    try {
      const write = (name: string, lang: string, title: string) => fs.writeFileSync(path.join(dir, `${name}.quest.json`), JSON.stringify({ ...builtIn, meta: { ...builtIn.meta, lang, title } }));
      write('heist-en', 'en', 'Heist');
      write('heist-fr', 'fr', 'Casse');
      write('notes-fr', 'en', 'Notes'); // « -fr » but written in English: on its own
      const src = [{ dir, prefix: '', local: false }];
      const fr = listLibrary(src, 'fr');
      assert.deepEqual(fr.map((p) => [p.id, p.meta.title, (p.variants || []).length]), [['heist-fr', 'Casse', 2], ['notes-fr', 'Notes', 0]]);
      assert.equal(listLibrary(src, 'en')[0].id, 'heist-en');
      assert.equal(listLibrary(src)[0].id, 'heist-en', 'no table language: the first version');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await test('your packs: the SR_QUEST_DIR folder is listed first, one subfolder deep, `_` and `.` skipped', async () => {
    const packs = (await call('GET', '/api/questpacks/library', tokC)).body.packs as QuestPackListing[];
    const local = packs.filter((p) => p.local);
    assert.deepEqual(local.map((p) => [p.id, p.folder, p.meta.title]), [
      ['my~top', '', 'Top pack'],
      ['my~my-book~01-first', 'my-book', 'Book pack'],
    ]);
    assert.ok(packs.indexOf(local[local.length - 1]) < packs.findIndex((p) => !p.local), 'your packs come first');
    assert.ok(packs.some((p) => p.id === 'stolen-cargo-en' && !p.local), 'the built-in ones still listed');
    const one = await call('GET', '/api/questpacks/library/my~my-book~01-first', tokC);
    assert.equal(one.body.meta.title, 'Book pack');
    assert.equal((await call('GET', '/api/questpacks/library/my~_old', tokC)).status, 404);
    assert.equal((await call('GET', '/api/questpacks/library/my~..~seed', tokC)).status, 404);
    const s = await gmC.send<{ title: string; quests: string[] }>('questpack/importLibrary', { id: 'my~my-book~01-first' });
    assert.equal(s.title, 'Book pack');
    assert.equal(s.quests.length, 2);
  });

  gmB.close();
  gmC.close();
  pC.close();
} finally {
  await srv.stopAndWait();
  fs.rmSync(questDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} test(s) failed` : '\nAll quest pack tests passed');
process.exit(failures ? 1 : 0);
