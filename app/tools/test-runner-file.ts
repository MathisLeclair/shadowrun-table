// Runner files (server/lib/runner-file.ts, 10-characters actor/import) — run: node tools/test-runner-file.ts
// Table A (Project Lazarus) exports Jane with an uploaded portrait, an image in her notes and a bound spirit; table B (empty,
// created by the admin) imports her the way the client does: upload the embedded files, rewrite their URLs, actor/import.
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import type { Actor } from '../shared/types.ts';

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

  await test('import on table B: new runner, images re-uploaded, spirit re-linked, given to the player', async () => {
    const map: Record<string, string> = {};
    for (const [url, f] of Object.entries(file.files as Record<string, { name: string; data: string }>)) map[url] = await uploadAs(gmTokB, f.name, Buffer.from(f.data, 'base64'));
    const { files: _f, ...rest } = file;
    let json = JSON.stringify(rest);
    for (const [from, to] of Object.entries(map)) json = json.split(from).join(to);
    const playerB = Object.values(gmB.state.users)[0] as { id: string };
    const res = await gmB.send<{ id: string; spirits: number }>('actor/import', { file: JSON.parse(json), userId: playerB.id });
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
