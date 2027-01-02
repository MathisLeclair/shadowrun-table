// Map tools (no server): node tools/test-map-tools.ts  (exit code ≠ 0 on failure)
// The ruler's weapon bands (shared/combat.ts rangeReport, Range Table SR5 p. 185) and its distance (cellDistance, the value attack rolls
// use); line of sight and cover between two cells (shared/vision.ts coverBetween, SR5 p. 189-190); drawing resolution while the view moves.
import assert from 'node:assert/strict';
import { rangeReport, cellDistance, type WeaponLike } from '../shared/combat.ts';
import { coverBetween, type VisionMap, type VisionWall } from '../shared/vision.ts';
import { blankActor, normalizeActor } from '../client/modules/sheet/sheet-data.ts';
import { motionDpr, MOTION_PIXELS, MOTION_MIN_DPR } from '../client/modules/map/resolution.ts';
import type { Actor } from '../shared/types.ts';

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

let n = 0;
const actor = (str = 3): Actor => {
  const a = blankActor('pc', 'Tester') as unknown as Actor;
  a.attributes.STR = str;
  normalizeActor(a, (p = 'x') => `${p}_${++n}`);
  return a;
};
const W = (id: string, name: string, category: string, extra: Partial<WeaponLike> = {}): WeaponLike => ({ id, name, category, kind: 'ranged', equipped: true, ...extra });
const predator = W('w1', 'Ares Predator V', 'Heavy Pistols');
const launcher = W('w2', 'ArmTech MGL-12', 'Grenade Launchers', { skill: 'heavy_weapons' });
const bow = W('w3', 'Bow', 'Bows');
const stowed = W('w4', 'Ares Alpha', 'Assault Rifles', { equipped: false });
const knife = W('w5', 'Combat Knife', 'Blades', { kind: 'melee' });
const one = (w: WeaponLike, meters: number, a = actor()) => {
  const r = rangeReport([w], a, meters);
  assert.equal(r.length, 1);
  return r[0];
};

console.log('rangeReport');
test('heavy pistol at 4 / 18 / 35 / 55 / 70 m', () => {
  const at = (m: number) => {
    const l = one(predator, m);
    return [l.band, l.mod, !!l.beyond];
  };
  assert.deepEqual(at(4), ['short', 0, false]);
  assert.deepEqual(at(18), ['medium', -1, false]);
  assert.deepEqual(at(35), ['long', -3, false]);
  assert.deepEqual(at(55), ['extreme', -6, false]);
  const out = one(predator, 70);
  assert.equal(out.beyond, true);
  assert.equal(out.max, 60);
  assert.equal(one(predator, 18).label, 'medium range');
  assert.equal(one(predator, 18).weaponId, 'w1');
});
test('grenade launcher at 3 m: too close (min 5 m)', () => {
  const l = one(launcher, 3);
  assert.equal(l.tooClose, true);
  assert.equal(l.min, 5);
  assert.equal(one(launcher, 30).tooClose, undefined);
});
test('bow with STR 4: short ≤ 4, medium ≤ 40, long ≤ 120, extreme ≤ 240', () => {
  const a = actor(4);
  assert.equal(one(bow, 4, a).band, 'short');
  assert.equal(one(bow, 30, a).band, 'medium');
  assert.equal(one(bow, 100, a).band, 'long');
  assert.equal(one(bow, 200, a).band, 'extreme');
  assert.equal(one(bow, 250, a).beyond, true);
  assert.equal(one(bow, 30, actor(2)).band, 'long', 'STR 2: medium ends at 20 m');
});
test('unready and melee weapons skipped; longest range first; at most 4 lines', () => {
  const r = rangeReport([predator, knife, stowed, launcher, bow], actor(4), 10);
  assert.deepEqual(r.map((l) => l.weaponId), ['w2', 'w3', 'w1'], 'launcher (500 m), bow (240 m), pistol (60 m)');
  const many = rangeReport([predator, launcher, bow, W('a', 'Ares Alpha', 'Assault Rifles'), W('b', 'Remington 950', 'Sniper Rifles')], actor(4), 10);
  assert.equal(many.length, 4);
  assert.equal(many[0].weaponId, 'b', 'sniper rifle first');
  assert.ok(!many.some((l) => l.weaponId === 'w1'), 'the shortest is left out');
});
test('vehicle-mounted weapons skipped (fired from the vehicle token)', () => {
  assert.equal(rangeReport([W('v', 'Stoner-Ares M202', 'Medium Machine Guns', { vehicleId: 'veh1' })], actor(), 10).length, 0);
});
test('critter natural attack with a rangeStep (Elemental Attack, Magic meters)', () => {
  const fire = { id: 'n1', name: 'Elemental Attack', category: 'Natural', kind: 'ranged', equipped: true, natural: { power: 'elementalAttack', rangeStep: 5 } } as WeaponLike;
  assert.equal(one(fire, 9).band, 'medium');
  assert.equal(one(fire, 25).beyond, true);
});

console.log('Distance');
test('the ruler meters are cellDistance: a diagonal, and metersPerCell 2', () => {
  assert.equal(cellDistance({ x: 0, y: 0 }, { x: 3, y: 4 }, 1), 5);
  assert.equal(cellDistance({ x: 0, y: 0 }, { x: 1, y: 1 }, 1), 1.4, 'diagonal: straight line, not the movement 1.5');
  assert.equal(cellDistance({ x: 2, y: 2 }, { x: 5, y: 6 }, 2), 10);
  // The band follows that distance: 10 m with a heavy pistol = medium range.
  assert.equal(one(predator, cellDistance({ x: 2, y: 2 }, { x: 5, y: 6 }, 2)).band, 'medium');
  assert.equal(one(predator, cellDistance({ x: 0, y: 0 }, { x: 3, y: 4 }, 1)).band, 'short');
});

console.log('Cover (coverBetween)');
const mk = (rows: string[], walls: VisionWall[] = []): VisionMap => ({ width: rows[0].length, height: rows.length, tiles: rows, walls });
const OPEN = ['............', '............', '............', '............', '............'];
const with1 = (x: number, y: number, ch: string) => OPEN.map((row, j) => (j === y ? row.slice(0, x) + ch + row.slice(x + 1) : row));
const A = { x: 1, y: 2 }, B = { x: 8, y: 2 };
const cov = (m: VisionMap, a = A, b = B, o = {}) => {
  const r = coverBetween(m, a, b, o);
  return [r.level, r.reason, r.los];
};
test('clear corridor: no cover', () => {
  assert.deepEqual(cov(mk(OPEN)), ['none', 'clear', true]);
});
test('crates next to the target: good cover; a counter hiding two rays: partial', () => {
  const crates = mk(OPEN.map((row, j) => (j >= 1 && j <= 3 ? row.slice(0, 7) + 'c' + row.slice(8) : row)));
  assert.deepEqual(cov(crates), ['good', 'obstacle', true]);
  const r = coverBetween(crates, A, B);
  assert.equal(r.obscured, 5);
  assert.deepEqual(r.blockers, [{ x: 7, y: 2 }]);
  const counter = coverBetween(mk(with1(7, 1, '=')), { x: 1, y: 0 }, B);
  assert.deepEqual([counter.level, counter.obscured], ['partial', 2]);
});
test('a crate next to the attacker: no cover (the shooter leans over it)', () => {
  assert.deepEqual(cov(mk(OPEN.map((row, j) => (j >= 1 && j <= 3 ? row.slice(0, 2) + 'c' + row.slice(3) : row)))), ['none', 'clear', true]);
});
test('a wall: no line of sight; a foliage edge: partial', () => {
  assert.deepEqual(cov(mk(OPEN.map((row) => row.slice(0, 5) + '#' + row.slice(6)))), ['good', 'noLos', false]);
  const trees = coverBetween(mk(with1(7, 1, 't')), { x: 1, y: 0 }, B);
  assert.deepEqual([trees.level, trees.obscured, trees.los], ['partial', 2, true]);
});
test('a sight segment (full: no LOS; short: cover) and a window segment (move only) next to the target counted as low', () => {
  assert.deepEqual(cov(mk(OPEN, [{ x1: 5, y1: 0, x2: 5, y2: 5 }])), ['good', 'noLos', false]);
  const short = coverBetween(mk(OPEN, [{ x1: 5, y1: 1, x2: 5, y2: 2.5 }]), A, B);
  assert.deepEqual([short.level, short.reason, short.obscured], ['good', 'wall', 3]);
  assert.deepEqual(cov(mk(OPEN, [{ x1: 8, y1: 0, x2: 8, y2: 5, move: true, sight: false }])), ['good', 'obstacle', true]);
  assert.deepEqual(cov(mk(OPEN, [{ x1: 2, y1: 0, x2: 2, y2: 5, move: true, sight: false }])), ['none', 'clear', true], 'window next to the attacker');
});
test('prone target: good cover at 25 m, none at 10 m with no obstacle', () => {
  const wide = mk(['..............................', '..............................', '..............................']);
  assert.deepEqual(cov(wide, { x: 1, y: 1 }, { x: 26, y: 1 }, { targetProne: true, metersPerCell: 1 }), ['good', 'prone', true]);
  assert.deepEqual(cov(wide, { x: 1, y: 1 }, { x: 11, y: 1 }, { targetProne: true, metersPerCell: 1 }), ['none', 'clear', true]);
  assert.deepEqual(cov(wide, { x: 1, y: 1 }, { x: 11, y: 1 }, { targetProne: true, metersPerCell: 2 }), ['good', 'prone', true], '10 cells × 2 m');
});

console.log('motionDpr');
test('large window on a scaled screen: fewer pixels while moving, within the budget', () => {
  const d = motionDpr(2190, 1210, 1.5);
  assert.ok(d < 1.5 && d > 0.9, String(d));
  assert.ok(2190 * d * 1210 * d <= MOTION_PIXELS + 1);
});
test('canvas within the budget: unchanged (never above the still resolution)', () => {
  assert.equal(motionDpr(1200, 700, 1), 1);
  assert.equal(motionDpr(1200, 700, 1.5), 1.5);
  assert.equal(motionDpr(0, 0, 2), 2);
});
test('very large window: stops at the minimum, and a lower still resolution is kept', () => {
  assert.equal(motionDpr(5000, 2800, 1), MOTION_MIN_DPR);
  assert.equal(motionDpr(5000, 2800, 0.5), 0.5);
});

console.log(failures ? `\n${failures} failure(s)` : '\nAll map tool tests passed');
process.exit(failures ? 1 : 0);
