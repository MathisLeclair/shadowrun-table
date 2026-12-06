// State patches (#171): node tools/test-state-patch.ts  (port 3978, exit code ≠ 0 on failure)
// 1) Pure diff/apply of shared/state-patch.ts.  2) Parity on an isolated server: after a run of actions, the state a
// GM, a player and a table display built from patches equals the full view a fresh connection gets.
import assert from 'node:assert/strict';
import { viewLeaves, diffLeaves, applyPatch, leavesSize, emptyPatch } from '../shared/state-patch.ts';
import { startServer, login, client, settle } from './test-client.ts';
import type { TestClient } from './test-client.ts';

let n = 0;
const ok = (c: unknown, m: string) => {
  assert.ok(c, m);
  n++;
};
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const same = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}
/** Diff a → b, apply onto a, check the result equals b; returns the patch. */
const roundTrip = (a: object, b: object, msg: string) => {
  const { patch, size } = diffLeaves(viewLeaves(a), viewLeaves(b));
  const r = applyPatch(clone(a), clone(patch));
  ok(r && same(r, b), `${msg}: patch gives the new view`);
  return { patch, size };
};

// ---------------------------------------------------------------------------
console.log('shared/state-patch.ts');
const base = {
  me: { id: 'gm', role: 'gm' },
  maps: { m1: { id: 'm1', tokens: [{ id: 't1', x: 1 }], tiles: ['##', '..'], fog: { a: 1 } }, m2: { id: 'm2', tokens: [] } },
  actors: { a: { id: 'a', name: 'Jane', skills: [{ id: 'pistols', rating: 4 }] }, b: { id: 'b', name: 'Bob' } },
  log: Array.from({ length: 30 }, (_, i) => ({ id: 'l' + i, text: 'line ' + i })),
  scene: { activeMapId: 'm1' },
  empty: {},
};
{
  const { patch } = roundTrip(base, clone(base), 'same view');
  ok(emptyPatch(patch), 'same view → empty patch');

  const moved = clone(base);
  moved.maps.m1.tokens[0].x = 2;
  const { patch: p } = roundTrip(base, moved, 'token move');
  ok(p.set?.length === 1 && p.set[0][0].join('.') === 'maps.m1.tokens' && !p.del && !p.seq, 'token move → only maps.m1.tokens');

  // Log capped: two lines off the start, two new at the end → seq with the new lines only.
  const logged = clone(base);
  logged.log = [...logged.log.slice(2), { id: 'l30', text: 'new' }, { id: 'l31', text: 'new 2' }];
  const { patch: lp } = roundTrip(base, logged, 'log shift');
  ok(lp.seq?.length === 1 && lp.seq[0][1] === 2 && lp.seq[0][2] === 28 && lp.seq[0][3].length === 2 && !lp.set, 'log shift → seq of 2 items');

  const appended = clone(base);
  appended.log.push({ id: 'l30', text: 'x' });
  roundTrip(base, appended, 'log append');
  const cleared = clone(base);
  cleared.log = [];
  roundTrip(base, cleared, 'log cleared');
  const mid = clone(base);
  mid.log.splice(10, 1);
  const { patch: mp } = roundTrip(base, mid, 'log entry removed in the middle');
  ok(mp.set?.[0][0].join('.') === 'log', 'middle removal → whole log');

  // Deletions go as one path: a removed actor, a removed map.
  const gone = clone(base) as Partial<typeof base> & typeof base;
  delete (gone.actors as Record<string, unknown>).b;
  delete (gone.maps as Record<string, unknown>).m2;
  const { patch: dp } = roundTrip(base, gone, 'deletions');
  ok(dp.del?.map((x) => x.join('.')).sort().join() === 'actors.b,maps.m2' && !dp.set, 'deleted actor and map → one del each');

  // Shape changes: object ↔ scalar, emptied object, new slice, removed slice.
  const shaped = clone(base) as Record<string, any>;
  shaped.scene = 'none';
  shaped.empty = { x: { y: 1 } };
  shaped.actors.a = {};
  shaped.fresh = { k: [1, 2] };
  delete shaped.me;
  roundTrip(base, shaped, 'shape changes');
  roundTrip(shaped, base, 'shape changes back');

  // Keys deeper than LEAF_DEPTH are compared inside their leaf.
  const deep = clone(base);
  deep.maps.m1.fog.a = 2;
  const { patch: fp } = roundTrip(base, deep, 'deep change');
  ok(fp.set?.[0][0].join('.') === 'maps.m1.fog', 'deep change → its depth-3 leaf');

  // Unchanged parts keep their objects; the old state is not touched.
  const before = clone(base);
  const r = applyPatch(before, diffLeaves(viewLeaves(base), viewLeaves(moved)).patch)!;
  ok(r.actors === before.actors && r.maps.m2 === before.maps.m2 && r.log === before.log, 'unchanged slices keep their identity');
  ok(r.maps !== before.maps && before.maps.m1.tokens[0].x === 1, 'changed path copied, old state intact');

  // A seq that does not fit (client out of step) → null.
  ok(applyPatch({ log: [1] }, { seq: [[['log'], 2, 3, [4]]] }) === null, 'seq out of step → null');
  ok(leavesSize(viewLeaves(base)) >= JSON.stringify(base).length * 0.8, 'leavesSize close to the JSON size');
}

// ---------------------------------------------------------------------------
console.log('server');
const TABLE = 'patch';
const srv = await startServer({
  port: Number(process.env.SR_TEST_PORT) || 3978,
  tables: [{
    id: TABLE, pack: 'blank', gmPassword: 'gm-pw',
    state: {
      version: 1, config: { gmPassword: 'gm-pw', campaignName: 'Patch test', lang: 'en' }, users: {}, log: [],
      actors: { pcA: { id: 'pcA', type: 'pc', name: 'Alpha' }, pcB: { id: 'pcB', type: 'pc', name: 'Bravo' }, goon: { id: 'goon', type: 'npc', name: 'Goon' } },
    },
  }],
});
const clients: TestClient[] = [];
const open = async (token: string) => {
  const c = await client(srv.url, token, { table: TABLE });
  clients.push(c);
  return c;
};
// Patches seen per client (a full 'state' after the first one would mean the patch was not smaller).
const counts = new Map<TestClient, { patch: number; full: number }>();
const watch = (c: TestClient) => {
  const k = { patch: 0, full: 0 };
  counts.set(c, k);
  c.socket.on('state:patch', () => k.patch++);
  c.socket.on('state', () => k.full++);
};
try {
  const gmToken = await login(srv.url, { role: 'gm', password: 'gm-pw', table: TABLE });
  const p1Token = await login(srv.url, { role: 'player', name: 'Ann', characterId: 'pcA', table: TABLE });
  const gm = await open(gmToken);
  const p1 = await open(p1Token);
  const p2 = await open(await login(srv.url, { role: 'player', name: 'Ben', characterId: 'pcB', table: TABLE }));
  const mapId = await gm.send<string>('maps/import', {
    map: {
      name: 'Two rooms', width: 11, height: 4, lighting: 'bright', fog: true, sharedVision: false,
      tiles: ['###########', '#...#.....#', '#...#.....#', '###########'],
      tokens: [
        { id: 'tA', actorId: 'pcA', name: 'Alpha', x: 2, y: 1, disposition: 'pc' },
        { id: 'tB', actorId: 'pcB', name: 'Bravo', x: 7, y: 1, disposition: 'pc' },
        { id: 'tGoon', actorId: 'goon', name: 'Goon', x: 1, y: 2, disposition: 'hostile' },
      ],
    },
  });
  await gm.send('maps/setActive', { mapId });
  const { token: dToken } = await gm.send<{ id: string; token: string }>('display/create', { name: 'Screen' });
  const disp = await open(dToken);
  await settle();
  for (const c of clients) watch(c);

  // A run of actions touching the log, maps (fog: players see differently from the GM), actors and users.
  for (let i = 0; i < 5; i++) await p1.send('chat/send', { text: 'hello ' + i });
  await gm.send('chat/send', { text: 'psst', to: [p1.state.me.id] });
  await gm.send('maps/moveToken', { mapId, tokenId: 'tA', x: 3, y: 2 });
  await p2.send('maps/moveToken', { mapId, tokenId: 'tB', x: 8, y: 2 });
  await gm.send('maps/moveToken', { mapId, tokenId: 'tGoon', x: 6, y: 1 });
  await p1.send('dice/roll', { pool: 6 });
  await settle();

  const fresh = async (label: string, c: TestClient, token: string) => {
    const f = await client(srv.url, token, { table: TABLE });
    // Presence differs by the extra socket; notes.now is the server clock at build time.
    const norm = (v: TestClient['state']) => ({ ...v, online: [], displaysOnline: [], notes: v.notes && { ...v.notes, now: 0 } });
    const a = norm(c.state), b = norm(f.state);
    if (!same(a, b)) {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      const diff = [...keys].filter((k) => !same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
      console.error(label, 'differs on', diff, diff.map((k) => [JSON.stringify((a as any)[k])?.slice(0, 300), JSON.stringify((b as any)[k])?.slice(0, 300)]));
    }
    ok(same(a, b), `${label}: patched state equals a fresh full view`);
    f.close();
  };
  await fresh('GM', gm, gmToken);
  await fresh('player', p1, p1Token);
  await fresh('display', disp, dToken);
  ok(p1.state.log.some((e) => e.text === 'psst') && !p2.state.log.some((e) => e.text === 'psst'), 'whisper reached only its player');
  ok(p1.state.maps[mapId].tokens.find((x) => x.id === 'tA')?.x === 3, 'player sees its token moved');

  const gmCount = counts.get(gm)!;
  ok(gmCount.patch > 0, `GM got patches (${gmCount.patch} patches, ${gmCount.full} full)`);

  // A chat line costs a small patch, not the whole view.
  let bytes = 0;
  const onPatch = (p: unknown) => (bytes += JSON.stringify(p).length);
  gm.socket.on('state:patch', onPatch);
  await p1.send('chat/send', { text: 'small' });
  await settle();
  gm.socket.off('state:patch', onPatch);
  ok(bytes > 0 && bytes < JSON.stringify(gm.state).length / 4, `chat line patch is small (${bytes} B vs ${JSON.stringify(gm.state).length} B)`);

  // Out of step: a patch that does not fit makes the client ask for the full view.
  p1.state = { ...p1.state, log: [] };
  await p1.send('chat/send', { text: 'resync' });
  await settle(1500);
  await fresh('player after resync', p1, p1Token);
} finally {
  for (const c of clients) c.close();
  await srv.stop();
}
console.log(`ok — ${n} checks`);
