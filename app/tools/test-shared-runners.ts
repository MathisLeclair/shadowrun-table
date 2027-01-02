// Shared runners (server/modules/11-shared-runners.ts, server/lib/runner-hub.ts) — run: node tools/test-shared-runners.ts
// Three tables of one server: a runner shared from A, brought to B and C with codes, played at each, synced, undone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, login, client, settle } from './test-client.ts';
import type { Actor, SharedSyncPreview } from '../shared/types.ts';

const port = Number(process.env.SR_TEST_PORT) || 3295;
const table = (id: string) => ({ id, name: `Table ${id.toUpperCase()}`, pack: 'blank' as const, lang: 'en' as const, gmPassword: `secret-${id}` });
let srv = await startServer({ port, tables: [table('aa'), table('bb'), table('cc')] });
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
const rejects = async (p: Promise<unknown>, re: RegExp) => assert.rejects(p, (e: Error) => (assert.match(e.message, re), true));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const gmOf = async (id: string) => client(srv.url, await login(srv.url, { role: 'gm', password: `secret-${id}`, table: id }), { table: id });
const playerOf = async (id: string, name: string) => client(srv.url, await login(srv.url, { role: 'player', name, table: id }), { table: id });
type C = Awaited<ReturnType<typeof client>>;
/** Preview then sync, as the dialog does. */
const sync = async (c: C, actorId: string, picks: Record<string, string> = {}) => {
  const p = await c.send<SharedSyncPreview>('shared/preview', { actorId, picks });
  const r = await c.send<{ version: number; pushed: boolean }>('shared/sync', { actorId, version: p.version, picks });
  await settle();
  return { ...r, preview: p };
};

try {
  let a = await gmOf('aa'), b = await gmOf('bb'), c = await gmOf('cc');
  const gmTokA = await login(srv.url, { role: 'gm', password: 'secret-aa', table: 'aa' });
  const pa = await playerOf('aa', 'Mat'), pb = await playerOf('bb', 'Mat'), other = await playerOf('aa', 'Zoe');
  await settle();
  const up = await fetch(srv.url + '/api/upload', { method: 'POST', headers: { authorization: 'Bearer ' + gmTokA, 'x-filename': 'face.png', 'content-type': 'application/octet-stream' }, body: new Uint8Array(PNG) });
  const portrait = ((await up.json()) as { url: string }).url;
  const A = await a.send<string>('actor/create', {
    type: 'pc', name: 'Chrome', portrait, gmNotes: 'Secret of A', karma: 10, karmaTotal: 50, nuyen: 5000,
    contacts: [{ id: 'c1', name: 'Dante', connection: 4, loyalty: 2 }],
    gear: [{ id: 'g1', name: 'Medkit', rating: 3, qty: 1 }],
  });
  await a.send('actor/create', { type: 'npc', name: 'Spirit of Air', spirit: { type: 'Spirit of Air', force: 4, summonerId: A, services: 2, bound: true } });
  const mat = Object.values(a.state.users).find((u) => u.name === 'Mat')!.id;
  await a.send('users/assign', { userId: mat, characterId: A, assign: true });
  await settle();
  const at = (cl: C, id: string) => cl.state.actors[id] as Actor;
  let B = '', C = '';

  await test('share: the owner or the GM, never another player; the code is asked again later', async () => {
    await rejects(other.send('shared/share', { actorId: A }), /not yours/);
    const r = await pa.send<{ code: string }>('shared/share', { actorId: A });
    assert.match(r.code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    await settle();
    assert.deepEqual(pa.state.sharedRunners?.[A], { version: 1, latest: 1, tables: [], canUndo: false });
    assert.deepEqual(other.state.sharedRunners, {});
  });

  await test('bring: a player waits for the GM; the runner arrives with its image and spirit, without GM notes', async () => {
    const { code } = await pa.send<{ code: string }>('shared/share', { actorId: A });
    await rejects(pa.send('shared/bring', { code }), /already linked/);
    await rejects(pb.send('shared/bring', { code: 'AAAAA-AAAAA' }), /Unknown or expired/);
    const { requestId } = await pb.send<{ requestId: string }>('shared/bring', { code: code.toLowerCase() });
    await rejects(b.send('shared/bring', { code }), /Unknown or expired/);
    await rejects(pb.send('shared/bringResolve', { requestId, approve: true }), /GM/);
    await settle();
    assert.deepEqual([b.state.sharedRequests![0].name, b.state.sharedRequests![0].from], ['Chrome', 'Table AA']);
    B = await b.send<string>('shared/bringResolve', { requestId, approve: true });
    await settle();
    const r = at(pb, B);
    assert.deepEqual([r.name, r.karma, r.nuyen, r.contacts[0].id], ['Chrome', 10, 5000, 'c1']);
    assert.equal(at(b, B).gmNotes, undefined);
    assert.ok(r.portrait?.startsWith('/t/bb/uploads/'), r.portrait);
    assert.equal((await fetch(srv.url + r.portrait)).status, 200);
    assert.equal(Object.values(b.state.actors).filter((x) => (x as Actor).spirit?.summonerId === B).length, 1);
    assert.equal(b.state.sharedRequests!.length, 0);
    assert.deepEqual(a.state.sharedRunners?.[A].tables, ['Table BB']);
  });

  await test('nothing changed: a sync publishes nothing, and the image does not look changed', async () => {
    const one = await sync(pb, B);
    assert.deepEqual([one.preview.taken, one.preview.conflicts], [[], []]);
    const two = await sync(pb, B);
    assert.equal(two.pushed, false);
    await sync(a, A);
    assert.equal((await sync(a, A)).pushed, false);
    assert.equal(at(a, A).portrait, portrait);
    assert.equal(at(a, A).gmNotes, 'Secret of A');
  });

  await test('played at both tables: every gain kept, counted once, damage stays at its table', async () => {
    await a.send('actor/adjust', { actorId: A, karma: 5, nuyen: 1000, reason: 'Run at A' });
    await a.send('actor/addItem', { actorId: A, list: 'gear', item: { name: 'Rope', qty: 1 } });
    await b.send('actor/adjust', { actorId: B, karma: 3, nuyen: -2000, reason: 'Run at B' });
    await b.send('actor/addItem', { actorId: B, list: 'gear', item: { name: 'Torch', qty: 1 } });
    await b.send('actor/update', { actorId: B, patch: { condition: { physical: 3 } } });
    await sync(a, A);
    assert.ok(b.state.sharedRunners![B].latest > b.state.sharedRunners![B].version, 'B sees that A synced');
    const r = await sync(pb, B);
    assert.deepEqual([r.preview.after.karma, r.preview.after.nuyen], [18, 4000]);
    await sync(a, A);
    for (const x of [at(a, A), at(b, B)]) {
      assert.deepEqual([x.karma, x.nuyen], [18, 4000]);
      assert.deepEqual(x.gear.map((g) => g.name).filter((n) => /Rope|Torch/.test(n)).sort(), ['Rope', 'Torch']);
      assert.equal(x.history.filter((h) => /Run at/.test(h.text)).length, 2);
    }
    assert.deepEqual([at(a, A).condition.physical, at(b, B).condition.physical], [0, 3]);
    assert.equal((await sync(pb, B)).pushed, false, 'settled: no endless ping-pong');
  });

  await test('conflict: refused until settled; a hub that moved asks for a new look', async () => {
    const loyal = async (cl: C, actorId: string, n: number) => cl.send('actor/updateItem', { actorId, list: 'contacts', itemId: 'c1', patch: { loyalty: n } });
    await a.send('actor/update', { actorId: A, patch: { attributes: { AGI: 5 } } });
    await b.send('actor/update', { actorId: B, patch: { attributes: { AGI: 5 } } });
    await loyal(a, A, 3);
    await loyal(b, B, 5);
    const stale = await pb.send<SharedSyncPreview>('shared/preview', { actorId: B });
    await sync(a, A);
    await rejects(pb.send('shared/sync', { actorId: B, version: stale.version }), /meanwhile/);
    const p = await pb.send<SharedSyncPreview>('shared/preview', { actorId: B });
    assert.deepEqual(p.conflicts.map((x) => [x.path, x.local, x.incoming]), [['contacts.c1.loyalty', 5, 3]]);
    assert.deepEqual(p.twice, [['attributes', 'AGI']]);
    await rejects(pb.send('shared/sync', { actorId: B, version: p.version }), /Settle every conflict/);
    await sync(pb, B, { 'contacts.c1.loyalty': 'incoming' });
    assert.equal(at(b, B).contacts[0].loyalty, 3);
  });

  await test('undo: the sync is taken back here and in the hub, what happened since stays', async () => {
    await sync(a, A);
    await a.send('actor/adjust', { actorId: A, karma: 7, reason: 'Big run at A' });
    await sync(a, A);
    await b.send('actor/adjust', { actorId: B, karma: 1, reason: 'Small run at B' });
    await settle();
    const k = at(b, B).karma;
    await sync(b, B);
    assert.equal(at(b, B).karma, k + 7);
    const merged = at(b, B).karma;
    await b.send('actor/adjust', { actorId: B, karma: 2, reason: 'After the sync' });
    await settle();
    assert.ok(b.state.sharedRunners![B].canUndo);
    await b.send('shared/undo', { actorId: B });
    await settle();
    assert.equal(at(b, B).karma, merged - 7 + 2);
    assert.ok(!at(b, B).history.some((h) => /Big run/.test(h.text)) && at(b, B).history.some((h) => /After the sync/.test(h.text)));
    await rejects(b.send('shared/undo', { actorId: B }), /no longer/);
    await sync(b, B);
    await sync(a, A);
    assert.deepEqual([at(b, B).karma, at(a, A).karma], [merged + 2, merged + 2]);
    await rejects(b.send('shared/undo', { actorId: B }), /no longer/);
  });

  await test('a third table, brought by its GM; file updates, copies and forged links are kept apart', async () => {
    const { code } = await b.send<{ code: string }>('shared/share', { actorId: B });
    C = (await c.send<{ actorId: string }>('shared/bring', { code })).actorId;
    await settle();
    assert.deepEqual(c.state.sharedRunners![C].tables.sort(), ['Table AA', 'Table BB']);
    const file = (await (await fetch(`${srv.url}/api/actors/${A}/runner`, { headers: { authorization: 'Bearer ' + gmTokA } })).json()) as any;
    assert.equal(file.actor.runnerLink, undefined);
    await rejects(c.send('actor/import', { file, targetId: C }), /linked/);
    const dup = await c.send<string>('actor/duplicate', { actorId: C });
    await c.send('actor/update', { actorId: dup, patch: { runnerLink: { version: 1 } } });
    await settle();
    assert.equal(at(c, dup).runnerLink, undefined);
    await rejects(c.send('shared/preview', { actorId: dup }), /not linked/);
    const evil = await c.send<string>('actor/create', { type: 'pc', name: 'Evil', runnerId: '../../evil' });
    await c.send('shared/share', { actorId: evil });
    await settle();
    assert.match(at(c, evil).runnerId!, /^rnr/);
  });

  await test('a runner that came earlier as a file is linked; its differences are settled by hand', async () => {
    await c.send('actor/delete', { actorId: C });
    await settle();
    assert.deepEqual(a.state.sharedRunners![A].tables, ['Table BB']);
    const file = (await (await fetch(`${srv.url}/api/actors/${A}/runner`, { headers: { authorization: 'Bearer ' + gmTokA } })).json()) as any;
    C = (await c.send<{ id: string }>('actor/import', { file })).id;
    await rejects(c.send('shared/share', { actorId: C }), /already shared from another table/);
    await c.send('actor/adjust', { actorId: C, karma: 4, reason: 'Run at C' });
    const { code } = await a.send<{ code: string }>('shared/share', { actorId: A });
    assert.equal((await c.send<{ actorId: string }>('shared/bring', { code })).actorId, C);
    const p = await c.send<SharedSyncPreview>('shared/preview', { actorId: C });
    assert.ok(p.noBase && p.conflicts.some((x) => x.path === 'karma'));
    const picks = Object.fromEntries(p.conflicts.map((x) => [x.path, 'local']));
    const karma = at(a, A).karma;
    await sync(c, C, picks);
    await sync(a, A);
    assert.equal(at(a, A).karma, karma + 4);
  });

  await test('a table restored from a backup does not count its gains twice', async () => {
    await b.send('actor/adjust', { actorId: B, karma: 6, reason: 'Before the crash' });
    await settle();
    await new Promise((r) => setTimeout(r, 1500));
    await srv.stopAndWait({ keep: true });
    const stateFile = path.join(srv.runtime, 'tables', 'bb', 'state.json');
    const backup = fs.readFileSync(stateFile);
    srv = await startServer({ port, tables: [], runtime: srv.runtime });
    b = await gmOf('bb');
    await sync(b, B);
    const karma = at(b, B).karma;
    await srv.stopAndWait({ keep: true });
    fs.writeFileSync(stateFile, backup);
    srv = await startServer({ port, tables: [], runtime: srv.runtime });
    b = await gmOf('bb');
    const p = await b.send<SharedSyncPreview>('shared/preview', { actorId: B });
    assert.ok(p.noBase);
    await sync(b, B, Object.fromEntries(p.conflicts.map((x) => [x.path, 'incoming'])));
    assert.equal(at(b, B).karma, karma);
  });

  await test('unlink: a plain character again; the last copy takes the hub with it', async () => {
    a = await gmOf('aa');
    c = await gmOf('cc');
    const dir = path.join(srv.runtime, 'runners', at(a, A).runnerId!);
    await b.send('shared/unlink', { actorId: B });
    await c.send('shared/unlink', { actorId: C });
    assert.ok(fs.existsSync(dir));
    await sync(a, A);
    await a.send('shared/unlink', { actorId: A });
    await settle();
    assert.ok(!fs.existsSync(dir));
    assert.equal(at(a, A).name, 'Chrome');
    assert.deepEqual(a.state.sharedRunners, {});
  });
} catch (err) {
  failures++;
  console.error(err);
} finally {
  await srv.stopAndWait();
}
console.log(failures ? `\n${failures} failure(s)` : '\nOK — all tests pass');
process.exit(failures ? 1 : 0);
