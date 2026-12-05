// Structural sharing of synced states (client/lib/share.ts). Pure: no server.
import assert from 'node:assert/strict';
import { sharePrev } from '../client/lib/share.ts';

let n = 0;
const ok = (c: unknown, m: string) => {
  assert.ok(c, m);
  n++;
};
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

const prev = {
  maps: { m1: { id: 'm1', tokens: [{ id: 't1', x: 1, y: 2 }, { id: 't2', x: 5, y: 5 }], tiles: ['..', '#.'] }, m2: { id: 'm2', tokens: [] } },
  actors: { a: { id: 'a', name: 'Jane', skills: [{ id: 'pistols', rating: 4 }] } },
  log: [{ id: 'l1', text: 'hi' }],
  scene: { activeMapId: 'm1' },
};

// Same data: the previous object itself.
ok(sharePrev(prev, clone(prev)) === prev, 'identical state → prev');

// One chat line added: maps and actors keep their identity, the log is new but its old entries are shared.
{
  const next = clone(prev);
  next.log.push({ id: 'l2', text: 'yo' });
  const r = sharePrev(prev, next);
  ok(r !== prev && r.maps === prev.maps && r.actors === prev.actors && r.scene === prev.scene, 'chat: other slices shared');
  ok(r.log !== prev.log && r.log[0] === prev.log[0] && r.log[1].id === 'l2', 'chat: log new, old entries shared');
}

// A token moves: that map and token are new, the other map, the other token and the tiles are shared.
{
  const next = clone(prev);
  next.maps.m1.tokens[0].x = 2;
  const r = sharePrev(prev, next);
  ok(r.maps !== prev.maps && r.maps.m1 !== prev.maps.m1 && r.maps.m2 === prev.maps.m2, 'move: only the moved map is new');
  ok(r.maps.m1.tokens[0].x === 2 && r.maps.m1.tokens[1] === prev.maps.m1.tokens[1] && r.maps.m1.tiles === prev.maps.m1.tiles, 'move: token new, the rest shared');
  ok(r.actors === prev.actors, 'move: actors shared');
}

// Removed key, added key, type change, null, array shrink.
{
  const next = clone(prev) as Record<string, unknown> & typeof prev;
  delete (next.scene as Record<string, unknown>).activeMapId;
  (next as Record<string, unknown>).extra = 1;
  const r = sharePrev(prev, next) as typeof next;
  ok(r.scene !== prev.scene && !('activeMapId' in r.scene) && (r as Record<string, unknown>).extra === 1, 'removed / added keys');
  const a = sharePrev([1, 2, 3], [1, 2]);
  ok(a.length === 2, 'shorter array is new');
  ok(sharePrev({ a: null }, { a: null }).a === null && sharePrev({ a: 1 }, { a: '1' }).a === '1', 'null / type change');
  ok(sharePrev(null, { a: 1 }).a === 1 && sharePrev(prev, null) === null, 'from / to null');
  const objToArr = sharePrev({ x: { 0: 1 } }, { x: [1] });
  ok(Array.isArray(objToArr.x), 'object → array is new');
}

// The new state is the one returned: no stale data from prev survives a change.
{
  const next = clone(prev);
  next.actors.a.skills[0].rating = 5;
  const r = sharePrev(prev, next);
  ok(r.actors.a.skills[0].rating === 5 && prev.actors.a.skills[0].rating === 4, 'changed value wins, prev untouched');
  ok(JSON.stringify(r) === JSON.stringify(next), 'result equals the new state');
}

// Big state: identical data shares the whole tree.
{
  const big: Record<string, unknown> = {};
  for (let i = 0; i < 400; i++) big[`a${i}`] = { id: i, list: Array.from({ length: 50 }, (_, j) => ({ j, s: 'x'.repeat(20) })) };
  const json = JSON.stringify(big);
  const p1 = JSON.parse(json);
  ok(sharePrev(p1, JSON.parse(json)) === p1, 'big identical state → prev');
}
console.log(`OK — ${n} checks`);
