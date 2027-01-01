// Chase rules (shared/chase.ts) and their server flows: the GM sets the difficulty, somebody drives every Combat Turn, losing and
// regaining control, the autopilot, the Acceleration cap, light and visibility, glitches, the initiative tracker's turns.
// Run: node tools/test-chase.ts   (port 3297, SR_TEST_PORT overrides). Ranges, cut-off, ram, stunt: test-vehicles.ts.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { startServer, login, client } from './test-client.ts';
import { chaseField, chaseMeters, chaseTargetId, chaseThreshold, drivenThisTurn, endOfTurn, hitOdds, rangesLeft, rideInChase, ridesOf, roadLines, unstableModifiers, vehicleShape } from '../shared/chase.ts';
import { poolModifiers } from '../shared/modifiers.ts';
import { vehicleStats } from '../shared/vehicles.ts';
import type { Actor, ChaseState, ChaseVehicle, GameMap, Vehicle } from '../shared/types.ts';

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

await test('distance: middle of the Chase Range, the GM\'s exact one first; none between two pursuers or once lost', () => {
  const q = cv(), p1 = cv({ id: 'p1', role: 'pursuer', range: 'medium' }), p2 = cv({ id: 'p2', role: 'pursuer', range: 'long' });
  assert.equal(chaseMeters({ environment: 'speed' }, p1, q), 30);
  assert.equal(chaseMeters({ environment: 'speed' }, q, p2), 100);
  assert.equal(chaseMeters({ environment: 'handling' }, p1, q), 13);
  assert.equal(chaseMeters({ environment: 'speed' }, q, { ...p1, meters: 42 }), 42);
  assert.equal(chaseMeters({ environment: 'speed' }, p1, p2), null);
  assert.equal(chaseMeters({ environment: 'speed' }, { ...p1, lost: true }, q), null);
  assert.equal(chaseMeters({ environment: 'speed' }, null, q), null);
  const f = chaseField({ environment: 'speed', wind: 2 } as ChaseState, { actorId: 'x', ride: p1 }, q);
  assert.deepEqual([f.to.x - f.from!.x, f.map.tokens.length, f.map.weather!.wind], [30, 2, 2]);
  assert.equal(chaseField({ environment: 'speed' } as ChaseState, { actorId: 'x', ride: null }, q).from, null);
  assert.equal(chaseField({ environment: 'speed' } as ChaseState, { actorId: 'x', ride: null }, q, 80).meters, 80);
});
await test('odds of a driving test: binomial, the limit makes a threshold impossible', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  near(hitOdds(1, 1), 1 / 3);
  near(hitOdds(4, 3), 4 * (1 / 27) * (2 / 3) + 1 / 81);
  near(hitOdds(3, 0), 1);
  near(hitOdds(0, 1), 0);
  near(hitOdds(20, 5, 4), 0);
  assert.ok(hitOdds(20, 4, 4) > 0.9);
});
await test('shapes of the road', () => {
  assert.equal(vehicleShape({ name: 'Dodge Scoot', categoryEn: 'Bikes', seats: 1, body: 4 }), 'bike');
  assert.equal(vehicleShape({ name: 'GMC Bulldog', categoryEn: 'Trucks', seats: 8, body: 16 }), 'truck');
  assert.equal(vehicleShape({ name: 'Doberman', drone: true, body: 4 }), 'drone');
});
await test('a player with several characters: the vehicle of the one picked at login comes first', () => {
  const car = (id: string) => ({ id, name: id, vehicles: [{ id: 'v', name: 'Car' }] }) as unknown as Actor;
  const w = { chase: { active: true, vehicles: ['jane', 'bricks'].map((id) => ({ id: `cv_${id}`, actorId: id, vehicleId: 'v', name: id })) } as unknown as ChaseState, actors: { jane: car('jane'), bricks: car('bricks'), anthony: car('anthony') }, maps: {} };
  const ids = ['anthony', 'jane', 'bricks'];
  const first = (played?: string) => ridesOf(w, ids, played).map((x) => x.id);
  assert.deepEqual(first('bricks'), ['cv_bricks', 'cv_jane']);
  assert.deepEqual(first(), ['cv_jane', 'cv_bricks']);
  assert.deepEqual(first('anthony'), ['cv_jane', 'cv_bricks'], 'in no vehicle: the others, as before');
  assert.deepEqual(first('stranger'), ['cv_jane', 'cv_bricks'], 'no longer theirs');
});
await test('a passenger of another vehicle is not at the wheel of their own', () => {
  const inside = { id: 'm', tokens: [{ id: 't', actorId: 'a' }], interior: { actorId: 'b', vehicleId: 'w' } } as unknown as GameMap;
  const w = { chase: { active: true, vehicles: [cv({ uncontrolled: true }), cv({ id: 'c2', actorId: 'b', vehicleId: 'w' })] } as unknown as ChaseState, actors: { a: { id: 'a', name: 'A', vehicles: [{ id: 'v' }] } } };
  assert.equal(rideInChase(w, 'a')!.id, 'c1');
  assert.equal(rideInChase({ ...w, maps: { m: inside } }, 'a')!.id, 'c2');
  assert.equal(unstableModifiers({ ...w, maps: { m: inside } }, 'a').length, 0);
});

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3297 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const jane = await client(srv.url, await login(srv.url, { role: 'player', name: 'Jane', characterId: 'pc_jane' }));
  const mat = await client(srv.url, await login(srv.url, { role: 'player', name: 'Mat', characterId: 'pc_anthony' }));
  // Everyone has the state of everything sent so far: a mark sent last has reached the three of them (no fixed wait: a broadcast
  // can be late on a busy machine).
  let mark = 0;
  const settle = async () => {
    const color = `#${(++mark).toString(16).padStart(6, '0')}`;
    await gm.send('actor/update', { actorId: 'pc_anthony', patch: { color } });
    for (const end = Date.now() + 5000; [gm, jane, mat].some((c) => c.state.actors.pc_anthony?.color !== color);) {
      if (Date.now() > end) throw new Error('state not received');
      await new Promise((res) => setTimeout(res, 5));
    }
  };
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

  console.log('Server: roads and NPCs made for the chase');
  await test('prepared roads: kept by the table, unknown to the players', async () => {
    await start({ environment: 'speed', terrain: 0 });
    const { id } = await gm.send('chase/roads', { op: 'save', road: { name: 'Ork Underground', environment: 'handling', terrain: 4, maneuver: 2, stunt: 3, light: 2, wind: 99 } });
    await settle();
    const r = gm.state.chaseRoads!.find((x) => x.id === id)!;
    assert.deepEqual([r.name, r.environment, r.terrain, r.maneuver, r.stunt, r.light, r.visibility, r.wind], ['Ork Underground', 'handling', 4, 2, 3, 2, 0, 3]);
    assert.equal('chaseRoads' in jane.state, false);
    await rejects(jane.send('chase/roads', { op: 'save', road: { name: 'x' } }), /./);
    await rejects(jane.send('chase/road', { op: 'now', road: id }), /./);
    await rejects(gm.send('chase/road', { op: 'now', road: 'nope' }), /Road not found/);
  });
  await test('roads ahead: the players see the shown ones only; a new turn takes the next, then the road stays', async () => {
    const own = gm.state.chaseRoads![0].id;
    await gm.send('chase/road', { op: 'ahead', slot: 0, road: own });
    await gm.send('chase/road', { op: 'ahead', slot: 1, road: 'std:highway' });
    await gm.send('chase/road', { op: 'show', slot: 1, shown: true });
    await settle();
    assert.deepEqual(gm.state.chase!.ahead!.map((x) => x?.id), [own, 'std:highway']);
    assert.deepEqual(jane.state.chase!.ahead!.map((x) => x?.id), [undefined, 'std:highway']);
    assert.ok(!JSON.stringify(jane.state.chase).includes('Underground'));
    const now = () => [gm.state.chase!.road?.id, gm.state.chase!.environment, gm.state.chase!.terrain, gm.state.chase!.maneuver];
    await gm.send('chase/roads', { op: 'save', road: { ...gm.state.chaseRoads![0], terrain: 2 } }); // lined up: it follows
    await gm.send('chase/round', {});
    await settle();
    assert.deepEqual(now(), [own, 'handling', 2, 2]);
    assert.equal(jane.state.chase!.road?.name, 'Ork Underground'); // the road of the turn is public
    await gm.send('chase/round', {});
    await settle();
    assert.deepEqual(now(), ['std:highway', 'speed', 0, 1]);
    await gm.send('chase/round', {});
    await settle();
    assert.deepEqual(now(), ['std:highway', 'speed', 0, 1]);
    await gm.send('chase/roads', { op: 'delete', id: own });
    // Three turns nobody drove: back from the autopilot.
    for (const cv of gm.state.chase!.vehicles) await gm.send('vehicle/control', { actorId: cv.actorId, vehicleId: cv.vehicleId, control: 'manual' });
    await settle();
    assert.equal(gm.state.chaseRoads!.length, 0);
  });
  const catalog = JSON.parse(readFileSync(new URL('../data/catalog/vehicles.json', import.meta.url), 'utf8')) as Array<{ id: string; category: string; stats: { seats?: number; body: number } }>;
  const auto = catalog.find((x) => x.category === 'Cars' && (x.stats.seats || 0) >= 4)!;
  const drone = catalog.find((x) => x.category === 'Drones: Medium')!;
  const quick = { driver: { archetype: 'ganger', tier: 2, seed: 7 }, vehicle: auto.id, count: 2, crew: 2, skill: 4, range: 'long' };
  await test('quick pursuers: a driver with the skill, their vehicle, people aboard; deleted with the chase', async () => {
    const before = [Object.keys(gm.state.actors).length, Object.keys(gm.state.maps).length];
    await rejects(gm.send('chase/quick', { ...quick, vehicle: drone.id }), /not a drone/);
    await rejects(gm.send('chase/quick', { ...quick, count: 10, crew: 4 }), /30 at most/);
    await rejects(gm.send('chase/quick', { ...quick, driver: { templateId: 'nope' } }), /Template/);
    await rejects(jane.send('chase/quick', quick), /./);
    await settle();
    assert.deepEqual([Object.keys(gm.state.actors).length, Object.keys(gm.state.maps).length], before, 'a refusal creates nothing');
    const r = await gm.send('chase/quick', quick);
    await settle();
    assert.equal(r.ids.length, 2);
    assert.equal(r.crew.length, 4);
    for (const id of r.ids) {
      const cv = gm.state.chase!.vehicles.find((x) => x.id === id)!;
      const owner = gm.state.actors[cv.actorId] as Actor;
      const v = owner.vehicles!.find((x) => x.id === cv.vehicleId)!;
      assert.deepEqual([cv.role, cv.range, v.catalogId, Number(v.body)], ['pursuer', 'long', auto.id, Number(auto.stats.body)]);
      assert.equal(owner.skills.find((s) => s.id === 'pilot_ground_craft')?.rating, 4);
      const aboard = gm.state.maps[v.interiorMapId!].tokens.map((x) => x.actorId);
      assert.equal(aboard.length, 2);
      assert.ok(aboard.includes(owner.id) && !v.driverId, 'the owner drives');
    }
    assert.deepEqual(r.ids.map((id: string) => gm.state.chase!.vehicles.find((x) => x.id === id)!.name.slice(-2)), [' 1', ' 2']);
    assert.equal('made' in jane.state.chase!, false);
    assert.deepEqual(gm.state.chase!.made, r.crew);
    assert.equal((await gm.send('chase/end', { deleteNpcs: true })).deleted, 4);
    await settle();
    assert.deepEqual([Object.keys(gm.state.actors).length, Object.keys(gm.state.maps).length], before);
  });
  await test('hidden quick pursuers: nothing reaches the players until the GM shows them', async () => {
    const tpl = Object.values(gm.state.bestiary!)[0];
    const r = await gm.send('chase/start', { roadId: 'std:alley', vehicles: [{ actorId: 'pc_jane', vehicleId: SAAB, role: 'quarry' }], quick: [{ ...quick, driver: { templateId: tpl.id }, name: 'Zeta Hunter', count: 1, hidden: true }] });
    await settle();
    assert.deepEqual(r.crew, []);
    assert.deepEqual([gm.state.chase!.terrain, gm.state.chase!.road?.id], [4, 'std:alley']);
    const cv = gm.state.chase!.vehicles.find((x) => x.role === 'pursuer')!;
    assert.ok(!JSON.stringify(jane.state).includes('Zeta Hunter'));
    assert.equal(jane.state.chase!.vehicles.length, 1);
    await gm.send('chase/set', { id: cv.id, patch: { hidden: false } });
    await settle();
    assert.equal(jane.state.chase!.vehicles.length, 2);
    assert.ok(jane.state.actors[cv.actorId]?.name.startsWith('Zeta Hunter'));
    await gm.send('chase/end', {});
    await settle();
    assert.ok(gm.state.actors[cv.actorId], 'kept unless asked');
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

  console.log('Server: fighting without a map');
  const target = () => chaseTargetId(pursuer());
  const attacks = () => gm.state.attacks!.list!;
  const PISTOL = { name: 'Test pistol', kind: 'ranged', skill: 'pistols', category: 'Heavy Pistols', damage: '8P', ap: -1, accuracy: 9, mode: 'SA', ammoMax: 500, ammoLoaded: 500 };
  const add = async (actorId: string, list: string, item: object): Promise<string> => {
    const r = await gm.send('actor/addItem', { actorId, list, item });
    return typeof r === 'string' ? r : r.id;
  };
  const NPC: string = (await gm.send('actor/create', { type: 'npc', name: 'Ganger' }));
  const CAR = await add(NPC, 'vehicles', { name: 'Gang car', handling: '4', speed: '4', accel: '3', body: 11, armor: 6, pilot: 2, sensor: 2 });
  const gun = await add('pc_jane', 'weapons', PISTOL);
  const gun2 = await add('pc_anthony', 'weapons', PISTOL);
  const grenade = await add('pc_jane', 'weapons', { name: 'Grenade: Fragmentation', kind: 'ranged', skill: 'throwing_weapons', category: 'Grenades', damage: '18P', ap: 5, qty: 50 });
  await settle();
  const npcCar = () => gm.state.actors[NPC].vehicles!.find((v) => v.id === CAR)!;
  const chaseNpc = async (road: object = {}) => {
    await gm.send('chase/start', { environment: 'speed', terrain: 0, ...road, vehicles: [{ actorId: 'pc_jane', vehicleId: SAAB, role: 'quarry' }, { actorId: NPC, vehicleId: CAR, role: 'pursuer', range: 'medium' }, { actorId: 'pc_anthony', vehicleId: BIKE, role: 'pursuer', range: 'long' }] });
    await settle();
  };
  const shoot = (x: object = {}) => jane.send('attack/roll', { actorId: 'pc_jane', weaponId: gun, skillId: 'pistols', targetTokenId: target(), modifier: 10, ...x });
  await test('a runner shoots an NPC car, no map shown: Chase Range, −2 out of the vehicle, light of the road, damage lands', async () => {
    await gm.send('maps/setActive', { mapId: null });
    await settle();
    assert.ok(!gm.state.scene!.activeMapId);
    await chaseNpc();
    let r = await shoot();
    assert.equal(r.range.meters, 30);
    assert.match(r.breakdown, /Firing from a vehicle in a chase −2/);
    const clear = r.pool;
    await gm.send('chase/set', { id: pursuer().id, patch: { meters: 12 } });
    assert.equal((await shoot()).range.meters, 12);
    await rejects(shoot({ targetTokenId: 'chase:nothing' }), /Target not found/);
    assert.equal((await shoot({ meters: 3 })).range.meters, 12, 'a player sends no distance');
    await gm.send('chase/set', { id: pursuer().id, patch: { range: 'long' } });
    await settle();
    assert.equal(pursuer().meters, undefined, 'a new range drops the exact distance');
    await gm.send('chase/set', { id: pursuer().id, patch: { range: 'medium' } });
    await gm.send('chase/update', { visibility: 3 });
    assert.ok((await shoot()).pool < clear);
    await gm.send('chase/update', { visibility: 0 });
    for (let i = 0; i < 15 && !r.hits; i++) r = await shoot();
    await settle();
    const atk = attacks().find((a) => a.id === r.attackId)!;
    assert.deepEqual([atk.vehicle?.vehicleId, atk.targetId, atk.mapId, atk.status], [CAR, NPC, null, 'defense']);
    await gm.send('attack/auto', { attackId: atk.id });
    for (let i = 0; i < 10 && !(npcCar().damage || 0); i++) {
      const again = await shoot({ modifier: 25 });
      if (again.hits) await gm.send('attack/auto', { attackId: again.attackId });
      await settle();
    }
    assert.ok((npcCar().damage || 0) > 0, 'boxes on the car');
  });
  await test('the driver through the car: Good Cover, moving, its Armor; nobody at the wheel on autopilot', async () => {
    let r = await shoot({ passengerId: 'driver' });
    for (let i = 0; i < 15 && !r.hits; i++) r = await shoot({ passengerId: 'driver' });
    await settle();
    const atk = attacks().find((a) => a.id === r.attackId)!;
    assert.equal(atk.targetId, NPC);
    assert.equal(atk.vehicle, undefined);
    assert.deepEqual([atk.passenger?.vehicleId, atk.passenger?.moving], [CAR, true]);
    await gm.send('vehicle/control', { actorId: NPC, vehicleId: CAR, control: 'auto' });
    await rejects(shoot({ passengerId: 'driver' }), /nobody at the wheel/);
    await gm.send('vehicle/control', { actorId: NPC, vehicleId: CAR, control: 'manual' });
  });
  await test('between two pursuers: no range, unless the GM gives one; light still counts', async () => {
    const bike = () => gm.state.chase!.vehicles.find((v) => v.actorId === 'pc_anthony')!;
    assert.equal(bike().role, 'pursuer');
    const fire = (who: typeof mat, x: object = {}) => who.send('attack/roll', { actorId: 'pc_anthony', weaponId: gun2, skillId: 'pistols', targetTokenId: target(), modifier: 10, ...x });
    // Anthony may sit in Jane's car since an earlier test: put him on his bike.
    await gm.send('vehicle/board', { actorId: 'pc_anthony', vehicleId: BIKE, passengerId: 'pc_anthony' });
    const r = await fire(mat);
    assert.equal(r.range, undefined);
    assert.equal((await fire(gm, { meters: 25 })).range.meters, 25);
    await gm.send('chase/update', { visibility: 3 });
    assert.ok((await fire(mat)).pool < r.pool);
    await gm.send('chase/update', { visibility: 0 });
  });
  await test('a hidden vehicle can\'t be targeted, nor locked, even with its id', async () => {
    const id = target();
    await gm.send('chase/set', { id: pursuer().id, patch: { hidden: true } });
    await settle();
    assert.ok(!jane.state.chase!.vehicles.some((v) => v.actorId === NPC));
    await rejects(shoot({ targetTokenId: id }), /Target not found/);
    await rejects(jane.send('vehicle/lock', { actorId: 'pc_jane', vehicleId: SAAB, targetTokenId: id }), /Target not found/);
    await gm.send('chase/set', { id: pursuer().id, patch: { hidden: false } });
    await gm.send('chase/set', { id: pursuer().id, patch: { lost: true } });
    await rejects(shoot({ targetTokenId: id }), /Target not found/);
    await gm.send('chase/set', { id: pursuer().id, patch: { lost: false } });
  });
  await test('views: every vehicle has its shape, an NPC\'s sheet stays unknown, a destroyed one shows', async () => {
    await gm.send('vehicle/damage', { actorId: NPC, vehicleId: CAR, damage: 0 }); // the shots above may have destroyed it
    await settle();
    const seen = () => jane.state.chase!.vehicles.find((v) => v.actorId === NPC)!;
    assert.ok(seen().shape);
    assert.equal(seen().wrecked, undefined);
    assert.ok(!('vehicles' in jane.state.actors[NPC]));
    const before = npcCar().damage || 0;
    await gm.send('vehicle/damage', { actorId: NPC, vehicleId: CAR, damage: 99 });
    await settle();
    assert.equal(seen().wrecked, true);
    assert.ok(gm.state.chase!.vehicles.find((v) => v.actorId === NPC)!.wrecked);
    await gm.send('vehicle/damage', { actorId: NPC, vehicleId: CAR, damage: before });
    await gm.send('chase/set', { id: pursuer().id, patch: { crashed: false } });
    await settle();
    assert.equal(seen().wrecked, undefined);
  });
  await test('the driver of an NPC\'s vehicle has that vehicle, and nothing else of the NPC; only they may roll for it', async () => {
    const id = pursuer().id;
    await gm.send('actor/updateItem', { actorId: NPC, list: 'vehicles', itemId: CAR, patch: { notes: 'GM secret' } });
    await settle();
    assert.equal(jane.state.chase!.driven, undefined);
    await rejects(jane.send('vehicle/roll', { actorId: NPC, vehicleId: CAR, test: 'control' }), /not your vehicle/);
    await gm.send('vehicle/control', { actorId: NPC, vehicleId: CAR, driverId: 'pc_jane' });
    await settle();
    assert.deepEqual(Object.keys(jane.state.chase!.driven!), [id]);
    const v = jane.state.chase!.driven![id];
    assert.deepEqual([v.id, v.driverId, v.notes, vehicleStats(v)], [CAR, 'pc_jane', undefined, vehicleStats(npcCar())]);
    assert.ok(!('vehicles' in jane.state.actors[NPC]) && !('attributes' in jane.state.actors[NPC]));
    assert.equal(mat.state.chase!.driven, undefined, 'the other players: nothing');
    await jane.send('vehicle/roll', { actorId: NPC, vehicleId: CAR, test: 'control' });
    await rejects(mat.send('vehicle/roll', { actorId: NPC, vehicleId: CAR, test: 'control' }), /not your vehicle/);
    await gm.send('chase/set', { id, patch: { hidden: true } });
    await settle();
    assert.equal(jane.state.chase!.driven, undefined, 'hidden: not even its driver');
    await gm.send('chase/set', { id, patch: { hidden: false } });
    await gm.send('vehicle/control', { actorId: NPC, vehicleId: CAR, driverId: null });
    await settle();
    assert.equal(jane.state.chase!.driven, undefined, 'gone with the wheel');
  });
  await test('a target lock on a chase vehicle; gone with the chase', async () => {
    let r = await jane.send('vehicle/lock', { actorId: 'pc_jane', vehicleId: SAAB, targetTokenId: target(), modifier: 25 });
    for (let i = 0; i < 15 && !r.vehicle.success; i++) r = await jane.send('vehicle/lock', { actorId: 'pc_jane', vehicleId: SAAB, targetTokenId: target(), modifier: 25 });
    await settle();
    assert.equal(gm.state.rigging!.locks[0]?.targetTokenId, target());
    await gm.send('chase/end', {});
    await settle();
    assert.equal(gm.state.rigging!.locks.length, 0);
  });
  await test('a grenade at a chase vehicle: scatter and blast on the road, vehicle and people aboard soak', async () => {
    await chaseNpc();
    let r: { blast?: { hits: Array<{ actorId: string }>; mapId: string } } = {};
    for (let i = 0; i < 12 && !r.blast?.hits.some((h) => h.actorId === NPC); i++) r = await jane.send('attack/roll', { actorId: 'pc_jane', weaponId: grenade, skillId: 'throwing_weapons', targetTokenId: target(), modifier: 20 });
    await settle();
    assert.ok(r.blast!.hits.some((h) => h.actorId === NPC));
    assert.ok(attacks().some((a) => a.kind === 'blast' && a.vehicle?.vehicleId === CAR && a.status === 'soak'));
    assert.ok(attacks().some((a) => a.kind === 'blast' && a.passenger?.vehicleId === CAR && a.targetId === NPC));
  });
  await test('a vehicle on autopilot rolls initiative without a token: at the start of the fight, or when it switches', async () => {
    await gm.send('vehicle/control', { actorId: NPC, vehicleId: CAR, control: 'auto' });
    await gm.send('combat/start', { includeMapTokens: false });
    await settle();
    const drones = () => gm.state.combat!.entries.filter((e) => e.kind === 'drone' && !e.out);
    assert.deepEqual(drones().map((e) => [e.vehicleId, e.tokenId, e.score > 0]), [[CAR, null, true]]);
    await gm.send('vehicle/control', { actorId: NPC, vehicleId: CAR, control: 'manual' });
    await settle();
    assert.equal(drones().length, 0);
    await gm.send('vehicle/control', { actorId: 'pc_anthony', vehicleId: BIKE, control: 'auto' });
    await settle();
    assert.deepEqual(drones().map((e) => e.vehicleId), [BIKE]);
    await gm.send('combat/end', {});
    await gm.send('chase/end', {});
  });
} finally {
  await srv.stop();
}
console.log(failures ? `\n${failures} test(s) failed` : '\nAll chase tests passed');
process.exit(failures ? 1 : 0);
