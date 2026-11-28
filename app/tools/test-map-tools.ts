// Map tools (no server): node tools/test-map-tools.ts  (exit code ≠ 0 on failure)
// The ruler's weapon bands (shared/combat.ts rangeReport, Range Table SR5 p. 185) and its distance (cellDistance, the value attack rolls
// use). Shared with #65 (line of sight / cover).
import assert from 'node:assert/strict';
import { rangeReport, cellDistance, type WeaponLike } from '../shared/combat.ts';
import { blankActor, normalizeActor } from '../client/modules/sheet/sheet-data.ts';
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

console.log(failures ? `\n${failures} failure(s)` : '\nAll map tool tests passed');
process.exit(failures ? 1 : 0);
