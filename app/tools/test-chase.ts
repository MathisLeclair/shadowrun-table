// Chase rules (shared/chase.ts) and their server flows: the GM sets the difficulty, somebody drives every Combat Turn, losing and
// regaining control, the autopilot, the Acceleration cap, light and visibility, glitches, the initiative tracker's turns.
// Run: node tools/test-chase.ts   (port 3297, SR_TEST_PORT overrides). Ranges, cut-off, ram, stunt: test-vehicles.ts.
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { chaseThreshold, drivenThisTurn, endOfTurn, rangesLeft, roadLines, unstableModifiers } from '../shared/chase.ts';
import { poolModifiers } from '../shared/modifiers.ts';
import { vehicleStats } from '../shared/vehicles.ts';
import type { ChaseState, ChaseVehicle, GameMap, Vehicle } from '../shared/types.ts';

let failures = 0;
async function test(name: string, fn: () => unknown) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (err) {
    failures++;
    console.log('  ✗', name, '\n     ', (err as Error).stack?.split('\n').slice(0, 4).join('\n      '));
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

console.log('Pure rules (shared/chase.ts)');
const cv = (x: Partial<ChaseVehicle> = {}): ChaseVehicle => ({ id: 'c1', actorId: 'a', vehicleId: 'v', name: 'Car', role: 'quarry', ...x });
const hand = { vehicle: { control: undefined } as Partial<Vehicle>, pilot: 2 };
await test('difficulty of the GM: a stunt has its own; ranges left = Acceleration − ranges moved this turn', () => {
  assert.equal(chaseThreshold({ maneuver: 3, stunt: 4 }, 'catchUp'), 3);
  assert.equal(chaseThreshold({ maneuver: 3, stunt: 4 }, 'stunt'), 4);
  assert.equal(chaseThreshold({}, 'breakAway'), 1); // a chase from before the settings
  assert.equal(rangesLeft(cv({ movedThisTurn: 2 }), 3), 1);
  assert.equal(rangesLeft(cv({ movedThisTurn: 2 }), 1), 0);
});
await test('end of the turn (SR5 p. 202): undriven → out of control → autopilot one turn later, adrift without a Pilot', () => {
  assert.equal(endOfTurn(cv({ droveRound: 2 }), 2, hand), null);
  assert.equal(endOfTurn(cv({ droveRound: 1 }), 2, hand), 'loses');
  assert.equal(endOfTurn(cv(), 2, { ...hand, vehicle: { control: 'auto' } }), null); // the Pilot drives
  assert.equal(endOfTurn(cv({ uncontrolled: true, uncontrolledSince: 2 }), 2, hand), null); // lost this turn: one full turn to regain it
  assert.equal(endOfTurn(cv({ uncontrolled: true, uncontrolledSince: 2, droveRound: 3 }), 3, hand), 'autopilot'); // driving is not regaining
  assert.equal(endOfTurn(cv({ uncontrolled: true, uncontrolledSince: 2 }), 3, { ...hand, pilot: 0 }), 'adrift');
  for (const x of [{ crashed: true }, { lost: true }]) assert.equal(endOfTurn(cv(x), 2, hand), null);
  assert.equal(endOfTurn(cv(), 2, { ...hand, still: true }), null);
  assert.equal(drivenThisTurn(cv({ droveRound: 2 }), 3, undefined), false);
});
await test('light and visibility (SR5 p. 201): worst column, two equal ones one step worse, lowered by the driver\'s senses', () => {
  assert.deepEqual(roadLines({}), []);
  assert.deepEqual(roadLines({ light: 2 }), [{ label: 'light', value: -3 }]);
  assert.deepEqual(roadLines({ light: 2, visibility: 2 }), [{ label: 'light and visibility', value: -6 }]);
  assert.deepEqual(roadLines({ light: 2 }, { lowLight: true }), []);
  assert.deepEqual(roadLines({ visibility: 1 }, { thermo: true }), []);
});
await test('−2 aboard: passengers and the driver at the wheel, not a remote driver; actions only', () => {
  const inside = { id: 'm', tokens: [{ id: 't', actorId: 'p' }], interior: { actorId: 'a', vehicleId: 'v' } } as unknown as GameMap;
  const world = (x: Partial<ChaseVehicle>, control?: string) => ({ chase: { active: true, vehicles: [cv(x)] } as unknown as ChaseState, maps: { m: inside }, actors: { a: { id: 'a', name: 'A', vehicles: [{ id: 'v', control }] } } });
  assert.equal(unstableModifiers(world({}), 'p').length, 0);
  const mods = unstableModifiers(world({ uncontrolled: true }), 'p');
  assert.equal(mods[0].value, -2);
  assert.equal(unstableModifiers(world({ uncontrolled: true }), 'a').length, 1);
  assert.equal(unstableModifiers(world({ uncontrolled: true }, 'remote'), 'a').length, 0);
  assert.equal(unstableModifiers(world({ uncontrolled: true }), 'x').length, 0);
  assert.equal(unstableModifiers(world({ uncontrolled: true, crashed: true }), 'p').length, 0);
  assert.equal(poolModifiers(mods, { skillId: 'pistols', attrs: ['AGI'] } as never).total, -2);
  assert.equal(poolModifiers(mods, { test: 'defense', attrs: ['REA', 'INT'] } as never).total, 0);
  assert.equal(poolModifiers(mods, { test: 'soak', attrs: ['BOD'] } as never).total, 0);
});

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3297 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const jane = await client(srv.url, await login(srv.url, { role: 'player', name: 'Jane', characterId: 'pc_jane' }));
  const mat = await client(srv.url, await login(srv.url, { role: 'player', name: 'Mat', characterId: 'pc_anthony' }));
  await settle();
  const SAAB = gm.state.actors.pc_jane.vehicles!.find((v) => /SAAB/.test(v.name))!.id;
  const BIKE = gm.state.actors.pc_anthony.vehicles![0].id;
  const car = () => gm.state.actors.pc_jane.vehicles!.find((v) => v.id === SAAB)!;
  const quarry = () => gm.state.chase!.vehicles.find((v) => v.role === 'quarry')!;
  const pursuer = () => gm.state.chase!.vehicles.find((v) => v.role === 'pursuer')!;
  const start = async (road: object) => {
    await gm.send('chase/start', { ...road, vehicles: [{ actorId: 'pc_jane', vehicleId: SAAB, role: 'quarry' }, { actorId: 'pc_anthony', vehicleId: BIKE, role: 'pursuer', range: 'medium' }] });
    await settle();
  };

  console.log('Server: difficulty, control, autopilot');
  await test('a player\'s own threshold, terrain and environment change nothing in a chase; the GM\'s do', async () => {
    await start({ environment: 'speed', terrain: 2, maneuver: 3, stunt: 4 });
    const a = await jane.send('chase/action', { id: quarry().id, action: 'breakAway', threshold: 0 });
    assert.equal(a.vehicle.threshold, 5);
    const r = await jane.send('vehicle/roll', { actorId: 'pc_jane', vehicleId: SAAB, test: 'control', threshold: 0, terrain: 0, env: 'handling' });
    assert.equal(r.vehicle.threshold, 5);
    assert.equal(r.limitLabel, 'speed');
    const g = await gm.send('vehicle/roll', { actorId: 'pc_jane', vehicleId: SAAB, test: 'control', threshold: 1, terrain: 0 });
    assert.equal(g.vehicle.threshold, 1);
    await gm.send('chase/update', { maneuver: 2, terrain: 0 });
    assert.equal((await jane.send('vehicle/roll', { actorId: 'pc_jane', vehicleId: SAAB, test: 'control' })).vehicle.threshold, 2);
    await rejects(jane.send('chase/update', { maneuver: 0 }), /./);
  });
  await test('light of the road on the Vehicle Test', async () => {
    const before = await gm.send('vehicle/roll', { actorId: 'pc_anthony', vehicleId: BIKE, test: 'control' });
    await gm.send('chase/update', { visibility: 1 });
    const after = await gm.send('vehicle/roll', { actorId: 'pc_anthony', vehicleId: BIKE, test: 'control' });
    assert.ok(after.pool < before.pool, `${before.pool} → ${after.pool}`);
    assert.match(after.breakdown, /visibility −/);
    await gm.send('chase/update', { visibility: 0 });
  });
  await test('Acceleration caps the ranges moved over the whole Combat Turn (SR5 p. 199)', async () => {
    await start({ environment: 'speed', terrain: 0, maneuver: 0 });
    const accel = vehicleStats(car()).accel;
    const order = ['short', 'medium', 'long', 'extreme'];
    let moved = 0;
    for (let i = 0; i < 12; i++) {
      await gm.send('chase/set', { id: pursuer().id, patch: { range: 'short', lost: false } });
      await jane.send('chase/action', { id: quarry().id, action: 'breakAway' });
      await settle();
      moved += order.indexOf(pursuer().range!);
    }
    assert.equal(moved, Math.min(moved, accel));
    assert.equal(quarry().movedThisTurn || 0, moved);
    assert.ok(moved > 0, 'twelve tests at threshold 0 gained ground');
    await gm.send('chase/set', { id: quarry().id, patch: { glitch: false } });
    await gm.send('chase/round', {});
    await settle();
    assert.equal(quarry().movedThisTurn, undefined);
  });
  await test('undriven → out of control, −2 for the passenger; not regained → autopilot', async () => {
    await start({ environment: 'handling', terrain: 0 });
    await gm.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_anthony' });
    const shoot = () => mat.send('dice/roll', { actorId: 'pc_anthony', skillId: 'perception', attr: 'INT', label: 'Perception' });
    const calm = await shoot();
    await rejects(mat.send('chase/drive', { ids: [quarry().id] }), /not your vehicle/);
    await rejects(mat.send('chase/action', { id: pursuer().id, action: 'cutOff', targetId: quarry().id }), /Short range/);
    await settle();
    assert.equal(pursuer().droveRound, undefined, 'a refused action is no driving');
    await mat.send('chase/drive', { ids: [pursuer().id] });
    await gm.send('chase/round', {});
    await settle();
    assert.equal(quarry().uncontrolled, true);
    assert.ok(!pursuer().uncontrolled, 'the bike was driven');
    assert.equal((await shoot()).pool, calm.pool - 2);
    await rejects(jane.send('chase/drive', { ids: [quarry().id] }), /Vehicle Test/);
    await mat.send('chase/drive', { ids: [pursuer().id] });
    await gm.send('chase/round', {});
    await settle();
    assert.ok(!quarry().uncontrolled);
    assert.equal(car().control, 'auto');
    assert.equal((await shoot()).pool, calm.pool);
    await jane.send('vehicle/control', { actorId: 'pc_jane', vehicleId: SAAB, control: 'manual' });
  });
  await test('the driver at the wheel has the −2 once; a Vehicle Test regains control', async () => {
    await gm.send('chase/update', { maneuver: 0 });
    const roll = () => jane.send('vehicle/roll', { actorId: 'pc_jane', vehicleId: SAAB, test: 'control' });
    const calm = await roll();
    await gm.send('chase/set', { id: quarry().id, patch: { uncontrolled: true } });
    let r = await roll();
    assert.equal(r.pool, calm.pool - 2);
    for (let i = 0; i < 20 && !r.hits; i++) r = await roll();
    await settle();
    assert.ok(!quarry().uncontrolled);
  });
  await test('a glitch at the wheel waits for the GM: crash or not', async () => {
    const pool = (await jane.send('vehicle/roll', { actorId: 'pc_jane', vehicleId: SAAB, test: 'control' })).pool;
    await gm.send('chase/set', { id: quarry().id, patch: { glitch: false } });
    let r: { glitch?: boolean } = {};
    for (let i = 0; i < 120 && !r.glitch; i++) r = await jane.send('vehicle/roll', { actorId: 'pc_jane', vehicleId: SAAB, test: 'control', modifier: 1 - pool });
    await settle();
    assert.equal(quarry().glitch, 'critical'); // one die: a 1 is a critical glitch
    assert.ok(!quarry().crashed);
    await gm.send('vehicle/crash', { actorId: 'pc_jane', vehicleId: SAAB });
    await settle();
    assert.equal(quarry().crashed, true);
    assert.equal(quarry().glitch, undefined);
  });
  await test('a stunt leaves the terrain apart in the test it asks for', async () => {
    await start({ environment: 'handling', terrain: 1, stunt: 0 });
    let r = await jane.send('chase/action', { id: quarry().id, action: 'stunt' });
    for (let i = 0; i < 40 && !r.vehicle.success; i++) r = await jane.send('chase/action', { id: quarry().id, action: 'stunt' });
    await settle();
    const p = gm.state.chase!.pending.find((x) => x.chaseVehicleId === pursuer().id)!;
    assert.deepEqual([p.threshold, p.terrain], [0, 1]);
    assert.equal((await mat.send('chase/resolve', { pendingId: p.id })).vehicle.threshold, 1);
  });

  console.log('Server: with the initiative tracker');
  await test('a new Combat Turn of the fight turns the chase; the GM\'s own button is refused', async () => {
    const mapId = await gm.send('maps/create', { name: 'Road', width: 20, height: 20 });
    await gm.send('combat/start', { mapId, includeMapTokens: false });
    await gm.send('combat/add', { actorIds: ['pc_jane', 'pc_anthony'] });
    await start({ environment: 'speed', terrain: 0 });
    await rejects(gm.send('chase/round', {}), /initiative tracker/);
    await mat.send('chase/drive', { ids: [pursuer().id] });
    const before = gm.state.chase!.round;
    await gm.send('combat/newTurn', {});
    await settle();
    assert.equal(gm.state.chase!.round, before + 1);
    assert.equal(quarry().uncontrolled, true);
    assert.ok(!pursuer().uncontrolled);
    await gm.send('combat/end', {});
    await gm.send('chase/end', {});
  });
} finally {
  await srv.stop();
}
console.log(failures ? `\n${failures} test(s) failed` : '\nAll chase tests passed');
process.exit(failures ? 1 : 0);
