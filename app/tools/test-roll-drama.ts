// Roll drama detection (no server): node tools/test-roll-drama.ts  (exit code ≠ 0 on failure)
// client/modules/sheet/roll-drama.ts: which log entries get the glitch / critical glitch / Edge effects (SR5 p. 45-46, 56).
import assert from 'node:assert/strict';
import { dramasFor, DramaTracker, enqueue, dramaWanted, MAX_QUEUE, emitThrowing, isThrowing, emitLanded, onLanded } from '../client/modules/sheet/roll-drama.ts';
import type { LogEntry, RollRecord } from '../shared/types.ts';

let failures = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log('  ✓', name);
  } catch (err) {
    failures++;
    console.log('  ✗', name, '\n     ', (err as Error).message);
  }
}

const roll = (r: Partial<RollRecord>): RollRecord => ({ pool: 4, dice: [1, 1, 1, 5], extra: [], hits: 1, rawHits: 1, ones: 3, glitch: false, critGlitch: false, limit: null, limited: false, label: 'Test', actorId: 'pc_a', ...r });
const entry = (id: string, extra: Partial<LogEntry> = {}): LogEntry => ({ id, ts: 0, kind: 'roll', author: 'A', text: '', userId: 'u1', ...extra });
const kinds = (d: { kind: string }[]) => d.map((x) => x.kind).join(',');

console.log('dramasFor');
test('new glitch / critical glitch / plain roll', () => {
  assert.equal(kinds(dramasFor(undefined, entry('a', { roll: roll({ glitch: true }) }))), 'glitch');
  assert.equal(kinds(dramasFor(undefined, entry('b', { roll: roll({ glitch: true, critGlitch: true, hits: 0 }) }))), 'critGlitch');
  assert.equal(kinds(dramasFor(undefined, entry('c', { roll: roll({}) }))), '');
  assert.equal(kinds(dramasFor(undefined, entry('d', { kind: 'chat' }))), '');
});
test('Push the Limit plays before the glitch', () => {
  const d = dramasFor(undefined, entry('a', { roll: roll({ explode: true, glitch: true }) }));
  assert.equal(kinds(d), 'pushLimit,glitch');
  assert.equal(d[0].logId, 'a');
  assert.equal(d[0].actorId, 'pc_a');
  assert.equal(kinds(dramasFor(undefined, entry('b', { roll: roll({ explode: true, glitch: true, critGlitch: true }) }))), 'pushLimit,critGlitch');
});
test('Second Chance appearing on an existing entry', () => {
  const before = entry('a', { roll: roll({ glitch: true }) });
  const after = entry('a', { roll: roll({ glitch: true, secondChance: { before: [1, 1, 1, 5] }, edge: true }) });
  assert.equal(kinds(dramasFor(before, after)), 'secondChance'); // the glitch is not replayed
  assert.equal(kinds(dramasFor(after, after)), '');
});
test('unchanged existing entry gives nothing', () => {
  const e = entry('a', { roll: roll({ glitch: true, explode: true }) });
  assert.equal(kinds(dramasFor(e, e)), '');
});
test('Edge spend system entry', () => {
  const d = dramasFor(undefined, entry('s', { kind: 'system', edgeSpend: { actorId: 'pc_b' } }));
  assert.equal(kinds(d), 'edgeSpend');
  assert.equal(d[0].actorId, 'pc_b');
  assert.equal(kinds(dramasFor(undefined, entry('t', { kind: 'system' }))), '');
});
test('Matrix rolls take the actor from entry.matrix', () => {
  const d = dramasFor(undefined, entry('m', { kind: 'matrix', roll: roll({ glitch: true, actorId: undefined }), matrix: { actorId: 'pc_m' } }));
  assert.equal(d[0].actorId, 'pc_m');
});

console.log('DramaTracker');
test('first view is never played, later entries are', () => {
  const tr = new DramaTracker();
  const log = [entry('a', { roll: roll({ glitch: true }) })];
  assert.equal(tr.update(log).length, 0);
  assert.equal(tr.update(log).length, 0);
  log.push(entry('b', { roll: roll({ critGlitch: true, glitch: true }) }));
  assert.equal(kinds(tr.update(log)), 'critGlitch');
});
test('in-place mutation (Second Chance) is detected', () => {
  const tr = new DramaTracker();
  const e = entry('a', { roll: roll({ glitch: true }) });
  tr.update([e]);
  (e.roll as RollRecord).secondChance = { before: [1, 1, 1, 5] }; // same object, mutated like the server does
  assert.equal(kinds(tr.update([e])), 'secondChance');
  assert.equal(kinds(tr.update([e])), '');
});
test('a burst keeps only the last 2 entries', () => {
  const tr = new DramaTracker();
  tr.update([]);
  const burst = ['a', 'b', 'c', 'd'].map((id) => entry(id, { roll: roll({ glitch: true, explode: id === 'c' }) }));
  const d = tr.update(burst);
  assert.deepEqual(d.map((x) => x.logId), ['c', 'c', 'd']);
});
test('queue holds at most 3', () => {
  assert.equal(MAX_QUEUE, 3);
  assert.deepEqual(enqueue([1, 2], [3, 4, 5]), [3, 4, 5]);
});

console.log('Preferences & landing');
test("'mine' mode: own rolls and own characters", () => {
  const me = { id: 'u1', role: 'player', characterIds: ['pc_a'] };
  assert.equal(dramaWanted(me, entry('a', { userId: 'gm', roll: roll({ actorId: 'pc_a' }) }), 'mine'), true);
  assert.equal(dramaWanted(me, entry('a', { userId: 'u2', roll: roll({ actorId: 'pc_z' }) }), 'mine'), false);
  assert.equal(dramaWanted(me, entry('a', { userId: 'u1', roll: roll({ actorId: 'pc_z' }) }), 'mine'), true);
  assert.equal(dramaWanted(me, entry('a', { userId: 'u2', roll: roll({ actorId: 'pc_z' }) }), 'all'), true);
  assert.equal(dramaWanted(me, entry('a', { userId: 'u1' }), 'off'), false);
  const gm = { id: 'gm', role: 'gm', characterIds: ['pc_a'] };
  assert.equal(dramaWanted(gm, entry('a', { userId: 'u1', roll: roll({ actorId: 'pc_a' }) }), 'mine'), false);
});
test('landed pub/sub', () => {
  const got: string[] = [];
  const off = onLanded((id) => got.push(id));
  emitThrowing('x');
  assert.equal(isThrowing('x'), true);
  emitLanded('x');
  assert.equal(isThrowing('x'), false);
  off();
  emitLanded('y');
  assert.deepEqual(got, ['x']);
});

if (failures) {
  console.log(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nAll roll drama tests passed');
