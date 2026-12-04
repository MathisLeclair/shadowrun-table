// Runner files (server/lib/runner-file.ts, 10-characters actor/import) — run: node tools/test-runner-file.ts
// Table A (Project Lazarus) exports Jane with an uploaded portrait, an image in her notes and a bound spirit; table B (empty,
// created by the admin) imports her the way the client does: upload the embedded files, rewrite their URLs, actor/import.
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import type { Actor } from '../shared/types.ts';
import { localChanges } from '../shared/runner-sync.ts';
import { fitSize, renamed, mapMugshots } from '../client/lib/images.ts';

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3278 });
let failures = 0;
async function test(name: string, fn: () => unknown) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (err) {
    failures++;
    console.log('  ✗', name, '\n     ', (err as Error).message);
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
const get = async (path: string, token: string) => {
  const r = await fetch(srv.url + path, { headers: { authorization: 'Bearer ' + token } });
  return { status: r.status, body: (await r.json()) as Record<string, any> };
};
const uploadAs = async (token: string, name: string, bytes: Buffer) => {
  const r = await fetch(srv.url + '/api/upload', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'x-filename': name, 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes) });
  return ((await r.json()) as { url: string }).url;
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

await test('imported images (client/lib/images.ts): fit in 2048 px, renamed to their new type, every mugshot mapped', async () => {
  assert.deepEqual(fitSize(4000, 3000), { w: 2048, h: 1536 });
  assert.deepEqual(fitSize(800, 600), { w: 800, h: 600 }, 'never enlarged');
  assert.equal(renamed('portrait.bmp', 'image/jpeg'), 'portrait.jpg');
  assert.equal(renamed('jane', 'image/png'), 'jane.png');
  const xml = '<character><mugshots><mugshot>AAA</mugshot><mugshot>BBB</mugshot></mugshots><name>X</name></character>';
  assert.equal(await mapMugshots(xml, async (b) => b.toLowerCase()), '<character><mugshots><mugshot>aaa</mugshot><mugshot>bbb</mugshot></mugshots><name>X</name></character>');
  assert.equal(await mapMugshots(xml, async (b) => { if (b === 'AAA') throw new Error('x'); return 'C'; }), xml.replace('BBB', 'C'), 'a failure keeps the original');
});

try {
  const admin = await srv.admin();
  const H = { 'content-type': 'application/json', authorization: 'Bearer ' + admin };
  await fetch(srv.url + '/api/admin/tables', { method: 'POST', headers: H, body: JSON.stringify({ name: 'Table B', slug: 'tableb', pack: 'vierge', lang: 'en', gmPassword: 'secret-b' }) });
  const gmTokA = await login(srv.url, { role: 'gm', password: 'lazarus', table: 'lazarus' });
  const gmA = await client(srv.url, gmTokA, { table: 'lazarus' });
  const janeTok = await login(srv.url, { role: 'player', name: 'Baptiste', characterId: 'pc_jane', table: 'lazarus' });
  const bricksTok = await login(srv.url, { role: 'player', name: 'Sploadie', characterId: 'pc_bricks', table: 'lazarus' });
  const gmTokB = await login(srv.url, { role: 'gm', password: 'secret-b', table: 'tableb' });
  const gmB = await client(srv.url, gmTokB, { table: 'tableb' });
  const pB = await client(srv.url, await login(srv.url, { role: 'player', name: 'Baptiste', table: 'tableb' }), { table: 'tableb' });
  await settle();

  // Jane on table A: a portrait and an image in her notes (uploads), GM notes, a run stamp, a bound spirit.
  const portrait = await uploadAs(gmTokA, 'jane.png', PNG);
  const sketch = await uploadAs(gmTokA, 'plan.png', PNG);
  await gmA.send('actor/update', { actorId: 'pc_jane', patch: { portrait, notes: `Floor plan: ![plan](${sketch})`, gmNotes: 'She owes Mr. Johnson.', runs: [{ id: 'r1', runId: 'run1', title: 'Renraku job', questId: 'q_x', sessionId: 's_x', dateLabel: '2080', ts: 1 }] } });
  const spiritId = await gmA.send<string>('actor/create', { type: 'npc', name: 'Spirit of Air', spirit: { type: 'Spirit of Air', force: 4, summonerId: 'pc_jane', services: 2, bound: true } });
  await gmA.send('actor/create', { type: 'npc', name: 'Watcher', spirit: { type: 'Watcher', force: 1, summonerId: 'pc_jane', services: 1, bound: false } });
  await settle();
  const janeA = gmA.state.actors.pc_jane as Actor;

  let file: Record<string, any> = {};
  let janeB = '';
  /** A table's export, its images uploaded to `toTok`'s table and rewritten (what the client does). */
  const carry = async (fromTok: string, id: string, toTok: string) => {
    const f = (await get(`/api/actors/${id}/runner`, fromTok)).body;
    let json = JSON.stringify({ ...f, files: undefined });
    for (const [url, x] of Object.entries(f.files as Record<string, { name: string; data: string }>)) json = json.split(url).join(await uploadAs(toTok, x.name, Buffer.from(x.data, 'base64')));
    return JSON.parse(json);
  };
  await test('export (GM): everything, the bound spirit, the images; quest / session links dropped', async () => {
    const r = await get('/api/actors/pc_jane/runner', gmTokA);
    assert.equal(r.status, 200);
    file = r.body;
    assert.equal(file.format, 'shadowrun-table/runner');
    assert.equal(file.version, 1);
    assert.equal(file.actor.name, janeA.name);
    assert.equal(file.actor.gmNotes, 'She owes Mr. Johnson.');
    for (const list of ['weapons', 'armor', 'gear', 'augmentations', 'contacts', 'sins', 'lifestyles', 'qualities', 'skills'] as const)
      assert.equal(file.actor[list].length, (janeA[list] as unknown[]).length, list);
    assert.deepEqual([file.actor.runs[0].title, file.actor.runs[0].questId, file.actor.runs[0].sessionId], ['Renraku job', '', '']);
    assert.deepEqual(file.spirits.map((s: Actor) => s.name), ['Spirit of Air'], 'bound spirits only');
    assert.deepEqual(Object.keys(file.files).sort(), [portrait, sketch].sort());
    assert.equal(Buffer.from(file.files[portrait].data, 'base64').compare(PNG), 0);
    assert.equal(file.files[portrait].name, 'jane.png');
  });

  await test('export (player): their own runner, without the GM notes; not someone else’s', async () => {
    const own = await get('/api/actors/pc_jane/runner', janeTok);
    assert.equal(own.status, 200);
    assert.equal(own.body.actor.gmNotes, undefined);
    assert.equal((await get('/api/actors/pc_jane/runner', bricksTok)).status, 403);
    assert.equal((await get(`/api/actors/${spiritId}/runner`, gmTokA)).status, 404, 'a spirit travels with its summoner');
  });

  await test('export: images over the old 15 MB cap still go in one file', async () => {
    const big = Buffer.alloc(20 * 1024 * 1024, 7);
    const url = await uploadAs(gmTokA, 'big.png', big);
    await gmA.send('actor/update', { actorId: 'pc_bricks', patch: { portrait: url } });
    const r = await get('/api/actors/pc_bricks/runner', bricksTok);
    assert.equal(r.status, 200);
    assert.equal(Buffer.from(r.body.files[url].data, 'base64').length, big.length);
  });

  await test('import on table B: new runner, images re-uploaded, spirit re-linked, given to the player', async () => {
    const map: Record<string, string> = {};
    for (const [url, f] of Object.entries(file.files as Record<string, { name: string; data: string }>)) map[url] = await uploadAs(gmTokB, f.name, Buffer.from(f.data, 'base64'));
    const { files: _f, ...rest } = file;
    let json = JSON.stringify(rest);
    for (const [from, to] of Object.entries(map)) json = json.split(from).join(to);
    const playerB = Object.values(gmB.state.users)[0] as { id: string };
    const res = await gmB.send<{ id: string; spirits: number }>('actor/import', { file: JSON.parse(json), userId: playerB.id });
    janeB = res.id;
    await settle();
    const b = gmB.state.actors[res.id] as Actor;
    assert.notEqual(res.id, 'pc_jane');
    assert.equal(b.name, janeA.name);
    assert.equal(b.type, 'pc');
    assert.deepEqual(b.attributes, janeA.attributes);
    assert.equal(b.karma, janeA.karma);
    assert.equal(b.nuyen, janeA.nuyen);
    assert.equal(b.weapons.length, janeA.weapons.length);
    assert.ok(b.portrait?.startsWith('/t/tableb/'), `portrait on table B (${b.portrait})`);
    assert.match(b.notes || '', /\/t\/tableb\/.*plan\.png/);
    assert.equal(b.runs?.[0]?.title, 'Renraku job');
    assert.match(String(b.history.at(-1)?.text), /Imported from/);
    assert.equal(res.spirits, 1);
    const sp = Object.values(gmB.state.actors).find((x) => (x as Actor).spirit) as Actor;
    assert.equal(sp.spirit!.summonerId, res.id);
    assert.ok((gmB.state.users[playerB.id].characterIds || []).includes(res.id), 'given to the player');
    const img = await fetch(srv.url + b.portrait);
    assert.equal(img.status, 200, 'the portrait is served by table B');
    assert.ok(pB.state.actors[res.id], 'the player sees their runner');
  });

  await test('back and forth: played at B, Jane comes back to A as an update (same id, player, GM notes, quest links)', async () => {
    assert.ok(gmA.state.actors.pc_jane.runnerId, 'the export gave Jane her runner id');
    assert.equal(gmB.state.actors[janeB].runnerId, gmA.state.actors.pc_jane.runnerId, 'the import kept it');
    // A session at table B: karma, a new item, a run stamp.
    await gmB.send('actor/adjust', { actorId: janeB, karma: 5, nuyen: 2000, reason: 'Table B run' });
    const gun = await gmB.send<string>('actor/addItem', { actorId: janeB, list: 'weapons', item: { name: 'Ares Predator VI', kind: 'ranged', skill: 'pistols', damage: '8P', ap: -1, accuracy: 5 } });
    await settle();
    const fromB = await carry(gmTokB, janeB, gmTokA);
    assert.equal(localChanges(gmA.state.actors.pc_jane), null, 'nothing changed at A since its export');
    const before = gmA.state.actors.pc_jane as Actor;
    await gmA.send('actor/import', { file: fromB, targetId: 'pc_jane' });
    await settle();
    const j = gmA.state.actors.pc_jane as Actor;
    assert.equal(j.karma, before.karma + 5);
    assert.equal(j.nuyen, before.nuyen + 2000);
    assert.ok(j.weapons.some((w) => w.id === gun && w.name === 'Ares Predator VI'), 'the gun bought at B');
    assert.equal(j.gmNotes, 'She owes Mr. Johnson.', 'A’s GM notes kept');
    assert.deepEqual([j.runs?.[0]?.questId, j.runs?.[0]?.sessionId], ['q_x', 's_x'], 'A’s quest links back');
    assert.ok(j.history.some((h) => /Table B run/.test(String(h.text))), 'B’s history');
    assert.ok(j.history.length >= before.history.length, 'nothing lost');
    assert.match(String(j.history.at(-1)?.text), /Updated from/);
    assert.ok((Object.values(gmA.state.users) as Array<{ name: string; characterIds: string[] }>).find((u) => u.name === 'Baptiste')!.characterIds.includes('pc_jane'), 'still Baptiste’s');
    assert.equal(Object.values(gmA.state.actors).filter((x) => (x as Actor).spirit?.summonerId === 'pc_jane' && (x as Actor).spirit?.bound).length, 1, 'bound spirit replaced, not doubled');
    assert.equal(localChanges(j), null, 'synced');
  });

  await test('conflict: changed at A since the last sync → listed; a player’s file goes to the GM, who approves it', async () => {
    await gmA.send('actor/adjust', { actorId: 'pc_jane', karma: 1, reason: 'A side quest' });
    await settle();
    const here = localChanges(gmA.state.actors.pc_jane)!;
    assert.equal(here.karma, 1);
    await gmB.send('actor/adjust', { actorId: janeB, karma: 2, reason: 'Second run at B' });
    await settle();
    const fromB = await carry(gmTokB, janeB, janeTok);
    const pA = await client(srv.url, janeTok, { table: 'lazarus' });
    await settle();
    await rejects(pA.send('actor/importRequest', { actorId: 'pc_bricks', file: fromB }), /not yours|Not your|own/i);
    await rejects(pA.send('actor/importRequest', { actorId: 'pc_jane', file: { ...fromB, actor: { ...fromB.actor, runnerId: 'rnr_other' } } }), /another runner/);
    const rid = await pA.send<string>('actor/importRequest', { actorId: 'pc_jane', file: fromB });
    await settle();
    const req = gmA.state.runnerRequests!.find((r) => r.id === rid)!;
    assert.equal(req.status, 'pending');
    assert.equal(req.file, undefined, 'the GM view has no file');
    assert.equal(req.changes.local?.karma, 1, 'the GM sees what the update undoes');
    assert.ok(pA.state.runnerRequests!.some((r) => r.id === rid), 'the player sees their request');
    const k = gmA.state.actors.pc_jane.karma;
    await gmA.send('actor/importResolve', { requestId: rid, approve: true });
    await settle();
    assert.equal(gmA.state.actors.pc_jane.karma, k - 1 + 2, 'A’s +1 undone, B’s +2 in');
    assert.equal(gmA.state.runnerRequests!.find((r) => r.id === rid)!.status, 'approved');
    pA.close();
  });

  await test('a copy is another runner: « import as new » and duplicate get a new runner id', async () => {
    const f = await carry(gmTokA, 'pc_jane', gmTokB);
    const res = await gmB.send<{ id: string }>('actor/import', { file: f, asNew: true });
    await settle();
    assert.notEqual(gmB.state.actors[res.id].runnerId, gmB.state.actors[janeB].runnerId);
    const dup = await gmA.send<string>('actor/duplicate', { actorId: 'pc_jane' });
    await settle();
    assert.equal(gmA.state.actors[dup].runnerId, undefined);
    await rejects(gmB.send('actor/import', { file: f, targetId: res.id }), /another runner/);
  });

  await test('import: GM only; a file that is not a runner file, or from a newer version, is refused', async () => {
    await rejects(pB.send('actor/import', { file }), /GM|not allowed|réservé/i);
    await rejects(gmB.send('actor/import', { file: { format: 'other', actor: {} } }), /Not a runner file/);
    await rejects(gmB.send('actor/import', { file: { ...file, version: 99 } }), /newer version/);
    await rejects(gmB.send('actor/import', { file: { ...file, files: undefined }, userId: 'nobody' }), /Player not found/);
  });
} catch (err) {
  failures++;
  console.error(err);
} finally {
  await srv.stopAndWait();
}
console.log(failures ? `\n${failures} failure(s)` : '\nOK — all tests pass');
process.exit(failures ? 1 : 0);
