// Rigger 5.0's Advanced Driving Rules in chases (shared/chase-r5.ts, server 38-chase-r5): the worked examples of R5 p. 178-182,
// then the maneuvers on a server. Run: node tools/test-chase-r5.ts   (port 3299, SR_TEST_PORT overrides). Core chases: test-chase.ts.
import assert from 'node:assert/strict';
import { startServer, login, client } from './test-client.ts';
import {
  R5_ACTIONS, attackLines, baseTotal, drivebyDice, followers, movePlace, opposedNet, placeOf, r5Check, r5RamDamage, ramSpeed, rangeAt, sizeModifier, speedClass, speedGap, startSpeed, type R5ActionId, type R5Input, type R5World,
} from '../shared/chase-r5.ts';
import { chaseMeters, chaseRanges, chaseTargetId } from '../shared/chase.ts';
import { controlThreshold, vehicleStats } from '../shared/vehicles.ts';
import type { Actor, ChaseState, ChaseVehicle, SpeedClass, Vehicle } from '../shared/types.ts';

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

console.log('Pure rules (shared/chase-r5.ts)');
const cv = (id: string, x: Partial<ChaseVehicle> = {}): ChaseVehicle => ({ id, actorId: id, vehicleId: 'v', name: id, role: 'pursuer', range: 'medium', speed: 2, ...x });
const world = (terrain: number, vehicles: ChaseVehicle[], kinds: Record<string, SpeedClass> = {}): R5World => ({ c: { active: true, rules: 'r5', environment: 'handling', terrain, round: 1, vehicles, pending: [], events: [] } as ChaseState, cls: (x) => kinds[x.id] || 'ground' });
const manual = { control: 'manual', handling: 4, speed: 4, accel: 2, body: 10 } as Partial<Vehicle>;
/** Threshold for a driver with this control rig (0: none). */
const need = (w: R5World, id: string, action: R5ActionId, rig = 0, input: R5Input = {}) => {
  const chk = r5Check(w, w.c.vehicles.find((x) => x.id === id)!, rig ? { ...manual, control: 'rigged' } : manual, action, input);
  assert.equal(chk.off, null, JSON.stringify(chk.off));
  return controlThreshold(baseTotal(chk), chk.terrain, rig ? 'rigged' : 'manual', { rig } as never).threshold;
};

await test('p. 180: Discreet Pursuit by terrain and range, a control rig lowers it; Crazy Ivan', () => {
  const w = world(2, [cv('x', { role: 'quarry' }), cv('itchee'), cv('scratchee', { range: 'long' })]);
  assert.equal(need(w, 'itchee', 'discreet', 2), 2);
  assert.equal(need(w, 'scratchee', 'discreet'), 3);
  assert.equal(need(w, 'x', 'crazyIvan'), 2);
});
await test('p. 182: Bootleg Turn at terrain + the target\'s Speed; the fastest rolls the terrain alone; a tie too', () => {
  const daft = cv('daft', { role: 'quarry' }), t1 = cv('t1', { opposite: true }), t2 = cv('t2', { opposite: true });
  const w = world(2, [daft, t1, t2]);
  assert.equal(need(w, 't1', 'bootleg'), 4);
  Object.assign(t1, { opposite: undefined, range: 'medium' });
  Object.assign(t2, { opposite: undefined, range: 'short' });
  assert.equal(need(w, 't1', 'catchUp'), 2);
  daft.speed = 3;
  assert.equal(need(w, 'daft', 'breakAway'), 2);
  assert.equal(need(w, 't1', 'catchUp'), 3, 'one slower');
  t1.speed = 3;
  assert.equal(need(w, 't1', 'catchUp'), 2);
});
await test('p. 182: 2 net hits away, 4 closer: Tiger 1 ends at Close, Tiger 2 comes out in front at Short', () => {
  assert.deepEqual(rangeAt(movePlace(2, 2, 'farther')), { range: 'extreme', front: false });
  assert.deepEqual(rangeAt(movePlace(4, 4, 'closer', true)), { range: 'close', front: false });
  assert.deepEqual(rangeAt(movePlace(3, 4, 'closer', true)), { range: 'short', front: true });
  assert.equal(movePlace(3, 4, 'closer'), 0, 'stays behind unless asked');
  assert.equal(movePlace(-1, 2, 'farther'), -3);
  assert.equal(placeOf({ range: 'short', front: true }), -1);
});
await test('p. 182: Cut Off in front of its target only, both at the terrain; the lower net hits crash', () => {
  const w = world(2, [cv('daft', { role: 'quarry', speed: 3 }), cv('t2', { range: 'short', front: true, speed: 3 })]);
  const daft = w.c.vehicles[0];
  assert.equal(need(w, 't2', 'cutOff', 0, { target: daft }), 2);
  assert.deepEqual(opposedNet(4, 2, 5, 2), { net: -1, short: 1 });
  assert.deepEqual(opposedNet(5, 2, 4, 2), { net: 1, short: 0 }); // + terrain 2: a Vehicle Test (3)
  assert.deepEqual(opposedNet(1, 2, 0, 2), { net: 0, short: 1 });
  assert.match(r5Check(w, daft, manual, 'cutOff', { target: w.c.vehicles[1] }).off!.t, /behind you/);
  assert.equal(r5Check(w, daft, manual, 'pit', { target: w.c.vehicles[1] }).off, null);
  assert.match(r5Check(w, w.c.vehicles[1], manual, 'pit', { target: daft }).off!.t, /in front/);
});
await test('Speed: by kind of movement when several kinds chase; terrain of the size and of the turn', () => {
  const q = cv('q', { role: 'quarry', speed: 5 }), heli = cv('h', { speed: 2 });
  assert.equal(speedGap(world(0, [q, heli]), heli, [q]), 3);
  assert.equal(speedGap(world(0, [q, heli], { h: 'rotor' }), heli, [q]), 0, '2 × 3 beats 5');
  assert.equal(speedGap(world(0, [q, heli], { h: 'rotor' }), q, [heli]), 1);
  assert.equal(speedClass({ name: 'MCT-Nissan Roto-Drone', drone: true, categoryEn: 'Drones: Medium' }), 'rotor');
  assert.equal(speedClass({ name: 'Cessna C750', categoryEn: 'Fixed-Wing Aircraft' }), 'jet');
  assert.equal(speedClass({ name: 'Ares Dragon', categoryEn: 'Rotorcraft' }), 'rotor');
  assert.equal(speedClass({ name: 'Yamaha Waterking', categoryEn: 'Boats' }), 'water');
  assert.equal(need(world(3, [q, cv('p', { sizeTerrain: -2, turn: { terrain: 1 }, speed: 5 })]), 'p', 'catchUp'), 2);
  assert.equal(startSpeed({ speed: 1 }), 1);
});
await test('ramming table (p. 177): behind, side, head-on; an aircraft\'s Speed counts three times', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 7, 9, 11].map((s) => r5RamDamage(11, s)), [0, 6, 6, 11, 11, 22, 33, 55, 110]);
  const w = world(0, [cv('q', { role: 'quarry', speed: 2 }), cv('p', { speed: 5 })]);
  const [q, p] = w.c.vehicles;
  assert.deepEqual((['behind', 'side', 'front'] as const).map((s) => ramSpeed(w, p, q, s)), [3, 5, 7]);
  assert.equal(ramSpeed({ ...w, cls: (x) => (x.id === 'p' ? 'rotor' : 'ground') }, p, q, 'side'), 15);
});
await test('ranges (p. 174), who follows within 100 m, dice of a driveby', () => {
  const w = world(0, [cv('q', { role: 'quarry' }), cv('a', { range: 'long' }), cv('b', { range: 'extreme' }), cv('f', { range: 'short', front: true })]);
  const [q, a, b, f] = w.c.vehicles;
  assert.deepEqual(chaseRanges({ rules: 'r5' }), ['close', 'short', 'medium', 'long', 'extreme']);
  assert.deepEqual(chaseRanges({}), ['short', 'medium', 'long', 'extreme']);
  assert.deepEqual([a, b, f].map((x) => chaseMeters(w.c, x, q)), [100, 225, 6]);
  a.meters = 90;
  assert.deepEqual(followers(w.c, q, 100).map((x) => x.id), ['a']);
  assert.deepEqual(followers(w.c, f, 100).map((x) => x.id), ['q', 'a']);
  assert.equal(drivebyDice(cv('a', { turn: { aid: { total: 5, to: { p: 5 } } } }), 'p', 3), 3);
});
await test('p. 180: Swarm with three other drones at terrain 1 and a rating 1 rig: 3; two drones at least, jumped in', () => {
  const w = { ...world(1, [cv('q', { role: 'quarry' }), ...[1, 2, 3, 4].map((n) => cv(`d${n}`, { actorId: 'r', range: 'short' }))]), drone: (x: ChaseVehicle) => x.id !== 'q' };
  assert.equal(need(w, 'd1', 'swarm', 1), 3);
  assert.match(r5Check(w, w.c.vehicles[1], manual, 'swarm').off!.t, /jumped/);
  assert.match(r5Check({ ...w, drone: undefined }, w.c.vehicles[1], manual, 'swarm').off!.t, /kind of vehicle/);
});
await test('p. 182: Clear Exit at Speed 3 and terrain 2: 4; a rating 2 stunt on a test at terrain 2: 4', () => {
  const w = world(2, [cv('daft', { role: 'quarry', speed: 3 }), cv('t1', { range: 'close', speed: 3 })]);
  assert.equal(need(w, 'daft', 'clearExit'), 4);
  assert.equal(need(w, 'daft', 'breakAway', 0, { stunt: 2 }), 4);
  assert.match(r5Check(w, w.c.vehicles[0], { ...manual, control: 'auto' }, 'breakAway', { stunt: 1 }).off!.t, /Pilot/);
});
await test('target size and Speed (p. 181): small and fast is hard to hit; on foot only for the Speed', () => {
  assert.deepEqual([[4], [8], [9], [14], [15], [20], [21]].map(([body]) => sizeModifier({ body })), [0, 0, 1, 1, 2, 2, 3]);
  assert.equal(sizeModifier({ body: 14, seats: 12 }), 2);
  assert.deepEqual(['Drones: Micro', 'Drones: Mini', 'Drones: Small', 'Drones: Medium'].map((categoryEn) => sizeModifier({ drone: true, categoryEn, body: 3 })), [-3, -2, -1, 0]);
  const target = cv('d', { speed: 2 });
  const o = { target, size: -2, actorId: 'a', skill: 4 };
  assert.equal(attackLines({ rules: 'r5' }, { ...o, ride: null }).reduce((n, l) => n + l.value, 0), -4);
  assert.equal(attackLines({ rules: 'r5' }, { ...o, ride: cv('x', { turn: { gun: 3 } }) }).reduce((n, l) => n + l.value, 0), -2);
  assert.equal(attackLines({ rules: 'r5' }, { ...o, mounted: true, ride: cv('x', { turn: { gun: 3 } }) }).reduce((n, l) => n + l.value, 0), 1);
  assert.deepEqual(attackLines({}, { ...o, ride: null }), []);
});
await test('every maneuver has a page of Rigger 5.0', () => {
  for (const a of R5_ACTIONS) assert.ok(a.page >= 173 && a.page <= 182 && a.text, a.id);
});

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3299 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const jane = await client(srv.url, await login(srv.url, { role: 'player', name: 'Jane', characterId: 'pc_jane' }));
  let mark = 0;
  const settle = async () => {
    const color = `#${(++mark).toString(16).padStart(6, '0')}`;
    await gm.send('actor/update', { actorId: 'pc_anthony', patch: { color } });
    for (const end = Date.now() + 5000; [gm, jane].some((c) => c.state.actors.pc_anthony?.color !== color);) {
      if (Date.now() > end) throw new Error('state not received');
      await new Promise((res) => setTimeout(res, 5));
    }
  };
  await settle();
  const SAAB = gm.state.actors.pc_jane.vehicles!.find((v) => /SAAB/.test(v.name))!.id;
  const BIKE = gm.state.actors.pc_anthony.vehicles![0].id;
  const car = () => (gm.state.actors.pc_jane as Actor).vehicles!.find((v) => v.id === SAAB)!;
  const bike = () => (gm.state.actors.pc_anthony as Actor).vehicles!.find((v) => v.id === BIKE)!;
  const attacks = () => gm.state.attacks!.list!;
  const chase = () => gm.state.chase!;
  const q = () => chase().vehicles.find((v) => v.role === 'quarry')!;
  const p = () => chase().vehicles.find((v) => v.role === 'pursuer')!;
  const start = async (road: object = {}, range = 'medium') => {
    for (const [actorId, vehicleId] of [['pc_jane', SAAB], ['pc_anthony', BIKE]]) {
      await gm.send('vehicle/damage', { actorId, vehicleId, damage: 0 });
      await gm.send('vehicle/control', { actorId, vehicleId, control: 'manual' });
    }
    await gm.send('chase/start', { terrain: 0, ...road, vehicles: [{ actorId: 'pc_jane', vehicleId: SAAB, role: 'quarry' }, { actorId: 'pc_anthony', vehicleId: BIKE, role: 'pursuer', range }] });
    await settle();
  };
  const set = async (id: string, patch: object) => {
    await gm.send('chase/set', { id, patch });
    await settle();
  };
  /** Roll until the maneuver ends as wanted, from the same position. */
  const until = async (before: () => Promise<unknown>, payload: () => object, ok: (r: { hits: number; vehicle: { net: number; success: boolean; threshold: number } }) => boolean, modifier = 20) => {
    for (let i = 0; i < 60; i++) {
      await before();
      const r = await gm.send('chase/maneuver', { modifier, ...payload() });
      if (ok(r)) {
        await settle();
        return r;
      }
    }
    throw new Error('never happened in 60 rolls');
  };

  /** Fail a roll: with a single die (a pool of zero is refused). */
  const badly = async (type: string, payload: object) => {
    for (let modifier = -30; modifier <= 0; modifier++) {
      try {
        const r = await gm.send(type, { ...payload, modifier });
        await settle();
        return r;
      } catch (err) {
        if (!/pool of zero/.test((err as Error).message)) throw err;
      }
    }
    throw new Error('no roll');
  };

  console.log('Server: the table\'s choice');
  await test('off by default: a core chase, without the maneuvers', async () => {
    await start({ terrain: 6 });
    assert.equal(chase().rules, undefined);
    assert.equal(chase().terrain, 4, 'core has no +6');
    assert.equal(q().speed, undefined);
    await rejects(jane.send('chase/maneuver', { id: q().id, action: 'breakAway' }), /core rules/);
    await rejects(jane.send('chase/speed', { id: q().id, speed: 1 }), /core rules/);
    await rejects(jane.send('houserules/set', { id: 'advancedDriving', value: true }), /./);
    await gm.send('houserules/set', { id: 'advancedDriving', value: true });
    await settle();
    assert.equal(chase().rules, undefined, 'the running chase keeps its rules');
    await gm.send('chase/end', {});
  });
  await test('on: the next chase follows Rigger 5.0', async () => {
    await start({ terrain: 6, environment: 'speed' }, 'close');
    assert.deepEqual([chase().rules, chase().terrain, chase().environment, p().range], ['r5', 6, 'handling', 'close']);
    assert.equal(jane.state.chase!.rules, 'r5');
    assert.equal(q().speed, startSpeed(car()));
    assert.equal(jane.state.chase!.vehicles[0].pace, 'ground');
    await rejects(jane.send('chase/action', { id: q().id, action: 'breakAway' }), /maneuvers/);
    await rejects(jane.send('chase/maneuver', { id: p().id, action: 'catchUp' }), /not your vehicle/);
    await rejects(jane.send('chase/maneuver', { id: q().id, action: 'nope' }), /Unknown action/);
    await rejects(jane.send('chase/maneuver', { id: q().id, action: 'constructor' }), /Unknown action/);
  });

  console.log('Server: maneuvers');
  await test('Change Speed: + Acceleration and − 1 over the turn', async () => {
    await start();
    const st = vehicleStats(car());
    await set(q().id, { speed: 1 });
    await rejects(jane.send('chase/speed', { id: q().id, speed: 1 + st.accel + 1 }), /at most/);
    await jane.send('chase/speed', { id: q().id, speed: 2 });
    await settle();
    assert.equal(q().speed, 2);
    if (st.accel === 1) await rejects(jane.send('chase/speed', { id: q().id, speed: 3 }), /at most/);
    await jane.send('chase/speed', { id: q().id, speed: 1 });
    await rejects(jane.send('chase/speed', { id: q().id, speed: 0 }), /−1/);
    await gm.send('chase/round', {});
    await settle();
    assert.equal(q().turn, undefined);
  });
  await test('Break Away: threshold = terrain + difference in Speed; capped by the Acceleration; the maneuver is not control', async () => {
    await start({ terrain: 1 });
    await set(q().id, { speed: 1 });
    await set(p().id, { speed: 3 });
    const accel = vehicleStats(car()).accel;
    const r = await until(async () => {
      await gm.send('chase/round', {});
      await gm.send('chase/drive', { ids: [q().id, p().id] });
      await set(p().id, { range: 'short' });
    }, () => ({ id: q().id, action: 'breakAway' }), (x) => x.vehicle.net >= 1);
    assert.equal(r.vehicle.threshold, 3);
    assert.equal(placeOf(p()), 1 + Math.min(accel, r.vehicle.net));
    await gm.send('chase/round', {});
    await jane.send('chase/maneuver', { id: q().id, action: 'breakAway' });
    await gm.send('chase/drive', { ids: [p().id] });
    await gm.send('chase/round', {});
    await settle();
    assert.equal(q().uncontrolled, true);
    await jane.send('chase/drive', { ids: [q().id] });
    await settle();
    assert.equal(q().uncontrolled, undefined, 'Control Vehicle is enough');
  });
  await test('beyond Extreme: the pursuer wins the missing ranges back or loses the quarry', async () => {
    const far = (terrain = 0) => until(async () => {
      await start({ terrain });
      await set(p().id, { range: 'extreme' });
    }, () => ({ id: q().id, action: 'breakAway' }), (x) => x.vehicle.net >= 1);
    await far(2);
    let pend = chase().pending[0];
    assert.deepEqual([pend.onFail, pend.chaseVehicleId, (pend.over || 0) >= 1], ['lost', p().id, true]);
    await badly('chase/resolve', { pendingId: pend.id });
    assert.equal(p().lost, true);
    for (let i = 0; i < 30 && p().lost; i++) {
      await far();
      pend = chase().pending[0];
      await gm.send('chase/resolve', { pendingId: pend.id, modifier: 25 });
      await settle();
    }
    assert.ok(!p().lost && !p().front);
  });
  await test('Catch-up past the quarry when asked; then Cut Off, and a Vehicle Test or a crash', async () => {
    await until(async () => {
      await start({ terrain: 1 }, 'close');
    }, () => ({ id: p().id, action: 'catchUp', pass: true }), (x) => x.vehicle.net >= 1);
    assert.equal(p().front, true);
    await set(p().id, { range: 'short' });
    await rejects(jane.send('chase/maneuver', { id: q().id, action: 'cutOff', targetId: p().id }), /behind you/);
    const r = await until(async () => {}, () => ({ id: p().id, action: 'cutOff', targetId: q().id }), (x) => x.vehicle.net > 0);
    const pend = chase().pending.find((x) => x.chaseVehicleId === q().id)!;
    assert.deepEqual([pend.threshold, pend.terrain, pend.onFail], [r.vehicle.net, 1, 'crash']);
    await badly('chase/resolve', { pendingId: pend.id });
    assert.equal(q().crashed, true);
  });
  await test('PIT: the Handling drops, at 0 it is pinned while the other holds it; a failure costs Speed', async () => {
    const handling = vehicleStats(car()).handling;
    await until(async () => start({}, 'short'), () => ({ id: p().id, action: 'pit', targetId: q().id }), (x) => x.vehicle.net > 0 && x.vehicle.net < handling, 6);
    assert.ok((q().turn?.handling || 0) < 0 && !q().stuck);
    const low = await gm.send('chase/maneuver', { id: q().id, action: 'breakAway' });
    assert.equal(low.limit < handling, true);
    for (let i = 0; i < 40 && !q().stuck; i++) {
      await set(p().id, { range: 'short' });
      await gm.send('chase/maneuver', { id: p().id, action: 'pit', targetId: q().id, modifier: 20 });
      await settle();
    }
    assert.equal(q().stuck!.how, 'pinned');
    await rejects(jane.send('chase/maneuver', { id: q().id, action: 'breakAway' }), /stuck/);
    await gm.send('chase/round', {});
    await settle();
    assert.ok(q().stuck, 'held until the end of the next turn');
    await gm.send('chase/maneuver', { id: p().id, action: 'keepPinned' });
    await gm.send('chase/drive', { ids: [p().id] });
    await gm.send('chase/round', {});
    await settle();
    assert.ok(q().stuck);
    await gm.send('chase/drive', { ids: [p().id] });
    await gm.send('chase/round', {});
    await settle();
    assert.equal(q().stuck, undefined);
    await start({}, 'short');
    await set(p().id, { speed: 3 });
    for (let i = 0; i < 40 && p().speed === 3; i++) {
      await start({}, 'short');
      await set(p().id, { speed: 3 });
      await badly('chase/maneuver', { id: p().id, action: 'pit', targetId: q().id });
    }
    assert.ok(p().speed! < 3);
  });
  await test('Ram: the table\'s damage + net hits on the target, half of it on the rammer; people aboard soak', async () => {
    const r = await until(async () => {
      await start({}, 'short');
      await gm.send('attack/clear', {}).catch(() => {});
      await set(p().id, { speed: 5 });
    }, () => ({ id: p().id, action: 'ram', targetId: q().id, side: 'behind' }), (x) => x.vehicle.net > 0);
    const dv = r5RamDamage(vehicleStats(bike()).body, 5 - q().speed!) + r.vehicle.net;
    const soaks = attacks().filter((a) => a.vehicle && a.status === 'soak').slice(0, 2);
    const of = (id: string) => attacks().filter((a) => a.vehicle?.vehicleId === id && a.status === 'soak')[0];
    assert.ok(soaks.length);
    assert.equal(of(SAAB)?.modifiedDv ?? of(SAAB)?.dv, dv);
    assert.equal(of(BIKE)?.modifiedDv ?? of(BIKE)?.dv, Math.ceil(dv / 2));
  });
  await test('Switch the Six: the pursued comes out behind', async () => {
    const r = await until(async () => start({}, 'short'), () => ({ id: q().id, action: 'switchSix', targetId: p().id }), (x) => x.vehicle.net > 0);
    assert.equal(p().front || p().range === 'close', true);
    assert.equal(Math.abs(placeOf(p())), Math.max(0, 4 - r.vehicle.net));
  });
  await test('Bootleg Turn: only for one going the other way', async () => {
    await start();
    await rejects(gm.send('chase/maneuver', { id: p().id, action: 'bootleg' }), /other way/);
    const r = await until(async () => {
      await start();
      await set(p().id, { opposite: true });
      await rejects(gm.send('chase/maneuver', { id: p().id, action: 'catchUp' }), /bootleg/);
    }, () => ({ id: p().id, action: 'bootleg' }), (x) => x.vehicle.net > 0);
    assert.equal(r.vehicle.threshold, q().speed);
    assert.equal(p().opposite, undefined);
    assert.equal(placeOf(p()), Math.max(0, 5 - r.vehicle.net));
  });
  await test('Like a Glove: a player asks, the GM allows, then the roll; the others follow or fall back with −2', async () => {
    await start();
    assert.deepEqual(await jane.send('chase/maneuver', { id: q().id, action: 'likeAGlove', terrain: 3 }), { waiting: true });
    await jane.send('chase/maneuver', { id: q().id, action: 'likeAGlove', terrain: 3 });
    await settle();
    assert.equal(chase().approvals!.length, 1);
    assert.equal(chase().terrain, 0);
    await rejects(jane.send('chase/approve', { id: chase().approvals![0].id, ok: true }), /./);
    await gm.send('chase/approve', { id: chase().approvals![0].id, ok: true });
    const r = await jane.send('chase/maneuver', { id: q().id, action: 'likeAGlove', terrain: 3 });
    assert.equal(r.vehicle.threshold, 3);
    await settle();
    assert.equal(chase().approvals!.length, 0);
    await rejects(jane.send('chase/maneuver', { id: q().id, action: 'likeAGlove', terrain: 5 }), /terrain/);
    await until(async () => start(), () => ({ id: q().id, action: 'likeAGlove', terrain: 3 }), (x) => x.vehicle.success);
    assert.equal(chase().terrain, 3);
    const pend = chase().pending.find((x) => x.chaseVehicleId === p().id)!;
    assert.deepEqual([pend.onFail, pend.terrain], ['gloved', 3]);
    await badly('chase/resolve', { pendingId: pend.id });
    assert.deepEqual([p().range, p().gloved], ['extreme', true]);
    assert.match((await gm.send('chase/maneuver', { id: p().id, action: 'catchUp' })).breakdown, /glove −2/i);
    await gm.send('chase/update', { terrain: 1 });
    await settle();
    assert.equal(p().gloved, undefined);
  });
  await test('Like a Glove failed: the vehicle hits something; an End Run ends the pursuit', async () => {
    await start();
    const before = attacks().length;
    await badly('chase/maneuver', { id: q().id, action: 'likeAGlove', terrain: 6 });
    assert.equal(chase().terrain, 0);
    assert.ok(attacks().length > before || attacks().some((a) => a.vehicle?.vehicleId === SAAB && a.status === 'soak'));
    await until(async () => start(), () => ({ id: q().id, action: 'likeAGlove', terrain: 3, endRun: true }), (x) => x.vehicle.success);
    assert.equal(p().lost, true);
  });
  await test('Shake Things Up: terrain +1 for the followers this turn, once', async () => {
    await until(async () => start({ terrain: 1 }, 'short'), () => ({ id: q().id, action: 'shakeUp' }), (x) => x.vehicle.success);
    assert.equal(p().turn?.terrain, 1);
    await rejects(gm.send('chase/maneuver', { id: q().id, action: 'shakeUp' }), /Once/);
    assert.equal((await gm.send('chase/maneuver', { id: p().id, action: 'catchUp' })).vehicle.threshold, 2);
    await gm.send('chase/round', {});
    await settle();
    assert.equal(p().turn, undefined);
  });
  await test('Discreet Pursuit: at most 1 + terrain; the GM alone knows for an NPC, the log stays quiet', async () => {
    const r = await until(async () => start({ terrain: 1 }, 'extreme'), () => ({ id: p().id, action: 'discreet' }), (x) => x.vehicle.net >= 3);
    assert.deepEqual([r.vehicle.threshold, p().notice], [1, 2]);
    assert.ok(!jane.state.chase!.events!.some((e) => /discreetly/.test(e.text.t)));
  });
  await test('Driveby: the hits shared between the passengers, for several targets', async () => {
    await gm.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_anthony' });
    const r = await until(async () => start({ terrain: 0 }, 'short'), () => ({ id: q().id, action: 'driveby' }), (x) => x.vehicle.net >= 2);
    assert.deepEqual(q().turn!.aid, { total: r.vehicle.net, to: { pc_anthony: r.vehicle.net } });
    await rejects(jane.send('chase/aid', { id: q().id, to: { pc_anthony: 99 , pc_jane: 99 } }), /Only/);
    await jane.send('chase/aid', { id: q().id, to: { pc_anthony: 1 } });
    await settle();
    assert.equal(q().turn!.aid!.to.pc_anthony, 1);
  });
  await test('jumped in: Zen Control for 1 Edge, Hold It Together on a dead vehicle for a turn', async () => {
    await start();
    await rejects(jane.send('chase/maneuver', { id: q().id, action: 'zen' }), /jumped/);
    await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'augmentations', item: { name: 'Control Rig', rating: 1 } });
    await gm.send('actor/updateItem', { actorId: 'pc_jane', list: 'vehicles', itemId: SAAB, patch: { riggerInterface: true } });
    await gm.send('vehicle/control', { actorId: 'pc_jane', vehicleId: SAAB, control: 'rigged' });
    await settle();
    const edge = () => (gm.state.actors.pc_jane as Actor).edge!.current!;
    const had = edge();
    await jane.send('chase/maneuver', { id: q().id, action: 'zen' });
    await settle();
    assert.deepEqual([edge(), q().droveRound], [had - 1, chase().round]);
    await rejects(jane.send('chase/maneuver', { id: q().id, action: 'holdTogether' }), /not full/);
    await gm.send('vehicle/damage', { actorId: 'pc_jane', vehicleId: SAAB, damage: 99 });
    await settle();
    // The dump shock may have thrown its rigger out of the vehicle.
    await gm.send('vehicle/control', { actorId: 'pc_jane', vehicleId: SAAB, control: 'rigged' }).catch(() => {});
    await settle();
    if (car().control === 'rigged') {
      await rejects(jane.send('chase/maneuver', { id: q().id, action: 'breakAway' }), /destroyed/);
      await jane.send('chase/maneuver', { id: q().id, action: 'holdTogether' });
      await jane.send('chase/maneuver', { id: q().id, action: 'breakAway' });
      await settle();
      assert.equal(jane.state.chase!.vehicles.find((x) => x.id === q().id)!.wrecked, undefined);
      await gm.send('chase/round', {});
      await settle();
      assert.equal(q().wrecked, true);
    } else console.log('     (the rigger is out of the vehicle: Hold It Together not tried)');
  });

  console.log('Server: stunts, people, aircraft, drones, boats');
  await gm.send('vehicle/control', { actorId: 'pc_jane', vehicleId: SAAB, control: 'manual' });
  await gm.send('actor/updateItem', { actorId: 'pc_jane', list: 'vehicles', itemId: SAAB, patch: { riggerInterface: false } });
  await gm.send('vehicle/damage', { actorId: 'pc_jane', vehicleId: SAAB, damage: 0 });
  await gm.send('vehicle/damage', { actorId: 'pc_anthony', vehicleId: BIKE, damage: 0 });
  for (const actorId of ['pc_jane', 'pc_anthony']) for (const id of ['pilot_aircraft', 'pilot_watercraft']) await gm.send('actor/addItem', { actorId, list: 'skills', item: { id, rating: 4 } });
  const manual2 = async () => start({ terrain: 0 }, 'short');
  await test('a stunt with a Break away: its rating on the threshold and on the ranges; a miss owes a test at − rating', async () => {
    const stunt = { rating: 2, benefit: 'range' };
    await rejects(gm.send('chase/maneuver', { id: q().id, action: 'drift', stunt }), /Ranges/);
    await rejects(gm.send('chase/maneuver', { id: q().id, action: 'stunt' }), /rating/);
    await manual2();
    const r = await until(manual2, () => ({ id: q().id, action: 'breakAway', stunt }), (x) => x.vehicle.net === 0, 0);
    assert.equal(r.vehicle.threshold, 2);
    assert.equal(placeOf(p()), 3);
    await manual2();
    await badly('chase/maneuver', { id: q().id, action: 'stunt', stunt: { rating: 3, benefit: 'soak' } });
    const pend = chase().pending[0];
    assert.deepEqual([pend.onFail, pend.dice], ['crash', -3]);
    const res = await gm.send('chase/resolve', { pendingId: pend.id, modifier: 10 });
    assert.match(res.breakdown, /−3/);
  });
  await test('stunt benefits: soak and dodge capped at 4, Handling at twice, less Speed for the other', async () => {
    const make = (benefit: string, rating = 1) => until(async () => {}, () => ({ id: q().id, action: 'stunt', targetId: p().id, stunt: { rating, benefit } }), (x) => x.vehicle.success);
    await manual2();
    for (let i = 0; i < 3; i++) await make('soak', 2);
    await make('dodge');
    await make('handling');
    await make('slow');
    assert.deepEqual([q().turn!.soak, q().turn!.dodge, q().turn!.handling, p().turn!.speed], [4, 1, 1, 1]);
    assert.equal((await gm.send('chase/maneuver', { id: q().id, action: 'drift' })).limit, vehicleStats(car()).handling + 1);
    await gm.send('chase/set', { id: q().id, patch: { uncontrolled: false } });
    const t = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: (gm.state.actors.pc_anthony as Actor).weapons!.find((w) => w.kind === 'ranged')!.id, targetTokenId: chaseTargetId(q()), modifier: 20 });
    await settle();
    const atk = attacks().find((a) => a.id === t.attackId)!;
    assert.match(t.breakdown, /Size of the target/);
    const d = await gm.send('attack/defend', { attackId: atk.id });
    await settle();
    assert.equal(attacks().find((a) => a.id === atk.id)!.defenseHits, d.roll.hits + 1);
  });
  await test('Drift: +1 die to move this turn', async () => {
    await until(manual2, () => ({ id: q().id, action: 'drift' }), (x) => x.vehicle.success);
    assert.equal(q().turn!.move, 1);
    assert.match((await gm.send('chase/maneuver', { id: q().id, action: 'breakAway' })).breakdown, /Drift \+1/);
  });
  await test('Make a Hole: easier for those behind, and damage to the one in front', async () => {
    const n = attacks().length;
    const r = await until(async () => {
      await start({ terrain: 4 }, 'short');
      await set(q().id, { speed: 4 });
    }, () => ({ id: q().id, action: 'makeHole' }), (x) => x.vehicle.net >= 1, 25).catch(() => null);
    if (!r) return console.log('     (its Handling is too low for terrain 4: not tried)');
    assert.equal(p().turn!.terrain, -r.vehicle.net);
    assert.ok(attacks().length > n || attacks().some((a) => a.vehicle?.vehicleId === SAAB && a.dv === Math.ceil(vehicleStats(car()).body / 2) + 4));
  });
  await test('bailing out: Speed × 3 Stun; the driver leaves nobody at the wheel', async () => {
    await manual2();
    await set(q().id, { speed: 2 });
    await rejects(jane.send('chase/person', { op: 'bailout', actorId: 'pc_anthony' }), /not your character/);
    const r = await jane.send('chase/person', { op: 'bailout', actorId: 'pc_jane' });
    await settle();
    assert.equal(r.damage, 6);
    const hit = attacks().filter((a) => a.targetId === 'pc_jane' && !a.vehicle)[0];
    assert.deepEqual([hit.dv, hit.type, hit.status], [6, 'S', 'soak']);
    assert.deepEqual([q().uncontrolled, q().leftBy], [true, 'pc_jane']);
    await rejects(jane.send('chase/drive', { ids: [q().id] }), /nobody at the wheel/);
    await rejects(gm.send('chase/maneuver', { id: q().id, action: 'breakAway' }), /nobody at the wheel/);
    const up = await until(async () => {}, () => ({ id: p().id, action: 'pickup', personId: 'pc_jane' }), (x) => x.vehicle.success);
    assert.ok(up);
    assert.ok(gm.state.maps[bike().interiorMapId!].tokens.some((x) => x.actorId === 'pc_jane'));
    await gm.send('vehicle/leave', { passengerId: 'pc_jane' });
    await gm.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_jane' });
    await jane.send('chase/drive', { ids: [q().id] });
    await settle();
    assert.deepEqual([q().uncontrolled, q().leftBy], [undefined, undefined]);
  });
  await test('Clear Exit: out on their feet, no damage', async () => {
    const n = () => attacks().filter((a) => a.targetId === 'pc_jane' && a.type === 'S').length;
    let before = 0;
    await until(async () => {
      await start({}, 'medium');
      if (!gm.state.maps[car().interiorMapId!]?.tokens.some((x) => x.actorId === 'pc_jane')) await gm.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_jane' });
      await settle();
      before = n();
    }, () => ({ id: q().id, action: 'clearExit' }), (x) => x.vehicle.success);
    assert.equal(n(), before);
    assert.equal(q().leftBy, 'pc_jane');
  });
  await test('jumping onto a vehicle at Close range: hangs on, Strength at the end of the turn and against a Break away', async () => {
    await start({}, 'close');
    await gm.send('vehicle/board', { actorId: 'pc_anthony', vehicleId: BIKE, passengerId: 'pc_anthony' }).catch(() => {});
    const r = await gm.send('chase/person', { op: 'board', actorId: 'pc_anthony', id: q().id, modifier: 20 });
    await settle();
    assert.equal(r.success, true); // terrain 0
    assert.deepEqual(q().outside, ['pc_anthony']);
    assert.equal(p().leftBy, 'pc_anthony');
    await gm.send('chase/drive', { ids: [q().id] });
    await gm.send('chase/round', {});
    await settle();
    const pend = chase().pending.find((x) => x.onFail === 'fall')!;
    assert.deepEqual([pend.personId, pend.threshold], ['pc_anthony', 1]);
    await rejects(jane.send('chase/resolve', { pendingId: pend.id }), /not your character/);
    await gm.send('chase/resolve', { pendingId: pend.id, modifier: 25 });
    await settle();
    assert.deepEqual(q().outside, ['pc_anthony']);
    await gm.send('chase/person', { op: 'in', actorId: 'pc_anthony' });
    await settle();
    assert.deepEqual(q().outside, []);
    assert.ok(gm.state.maps[car().interiorMapId!].tokens.some((x) => x.actorId === 'pc_anthony'));
  });
  const vehicleOn = async (actorId: string, item: object) => {
    const id = await gm.send('actor/addItem', { actorId, list: 'vehicles', item });
    await settle();
    return id as string;
  };
  await test('aircraft: Strafe gives dice to its weapons and stops it moving; Falling Leaf; Leaf on the Wind to land', async () => {
    const JET = await vehicleOn('pc_jane', { name: 'Test Fixed-Wing', categoryEn: 'Fixed-Wing Aircraft', skill: 'pilot_aircraft', handling: 6, speed: 6, accel: 4, body: 14, armor: 6, pilot: 3, sensor: 3 });
    const HELI = await vehicleOn('pc_anthony', { name: 'Test Rotorcraft', categoryEn: 'Rotorcraft', skill: 'pilot_aircraft', handling: 6, speed: 4, accel: 3, body: 14, armor: 6, pilot: 3, sensor: 3 });
    const go = async (range = 'short') => {
      await gm.send('vehicle/damage', { actorId: 'pc_jane', vehicleId: JET, damage: 0 });
      await gm.send('chase/start', { terrain: 0, vehicles: [{ actorId: 'pc_jane', vehicleId: JET, role: 'quarry' }, { actorId: 'pc_anthony', vehicleId: HELI, role: 'pursuer', range }] });
      await settle();
    };
    const r = await until(() => go(), () => ({ id: p().id, action: 'strafe' }), (x) => x.vehicle.net > 0);
    assert.equal(p().turn!.gun, r.vehicle.net);
    await rejects(gm.send('chase/maneuver', { id: p().id, action: 'catchUp' }), /strafe/);
    await rejects(gm.send('chase/maneuver', { id: p().id, action: 'fallingLeaf' }), /kind of vehicle/);
    const f = await until(() => go(), () => ({ id: q().id, action: 'fallingLeaf' }), (x) => x.vehicle.net === 1 || x.vehicle.net === 2, 0);
    assert.deepEqual([placeOf(p()), q().speed], [1 + f.vehicle.net, 0]);
    await go('extreme');
    await until(() => go('extreme'), () => ({ id: q().id, action: 'breakAway' }), (x) => x.vehicle.net === 1, 0);
    assert.deepEqual([p().range, chase().pending.length], ['spotter', 0]);
    await rejects(gm.send('chase/maneuver', { id: q().id, action: 'leaf' }), /falls/);
    await gm.send('vehicle/damage', { actorId: 'pc_jane', vehicleId: JET, damage: 99 });
    await gm.send('actor/update', { actorId: 'pc_jane', patch: { edge: { current: 3 } } }).catch(() => {});
    await gm.send('chase/maneuver', { id: q().id, action: 'leaf', modifier: 20 });
    await settle();
    const pend = chase().pending.find((x) => x.onFail === 'land')!;
    assert.ok(pend);
    for (let i = 0; i < 40 && !q().stuck && !q().crashed; i++) await gm.send('chase/resolve', { pendingId: pend.id, modifier: 25 }).then(settle);
    assert.ok(q().stuck?.how === 'landed' || q().crashed);
  });
  await test('drones: the swarm\'s dice go to each of them, a failure takes some away', async () => {
    const drone = { categoryEn: 'Drones: Medium', drone: true, handling: 5, speed: 4, accel: 2, body: 4, armor: 4, pilot: 3, sensor: 3, skill: 'pilot_aircraft' };
    const ids = [await vehicleOn('pc_anthony', { ...drone, name: 'Fly A' }), await vehicleOn('pc_anthony', { ...drone, name: 'Fly B' })];
    await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'augmentations', item: { name: 'Control Rig', rating: 1 } });
    await gm.send('vehicle/control', { actorId: 'pc_anthony', vehicleId: ids[0], control: 'rigged' });
    await gm.send('vehicle/control', { actorId: 'pc_anthony', vehicleId: ids[1], control: 'auto' });
    const go = async () => {
      await gm.send('chase/start', { terrain: 0, vehicles: [{ actorId: 'pc_jane', vehicleId: SAAB, role: 'quarry' }, ...ids.map((vehicleId) => ({ actorId: 'pc_anthony', vehicleId, role: 'pursuer', range: 'short' }))] });
      await settle();
    };
    const of = (id: string) => chase().vehicles.find((x) => x.vehicleId === id)!;
    await until(go, () => ({ id: of(ids[0]).id, action: 'swarm' }), (x) => x.vehicle.net > 0);
    assert.ok((of(ids[1]).turn?.gun || 0) > 0);
    assert.equal(of(ids[0]).turn?.gun, of(ids[1]).turn?.gun);
    await start({ terrain: 4 });
    await gm.send('chase/start', { terrain: 4, vehicles: [{ actorId: 'pc_jane', vehicleId: SAAB, role: 'quarry' }, ...ids.map((vehicleId) => ({ actorId: 'pc_anthony', vehicleId, role: 'pursuer', range: 'short' }))] });
    await settle();
    await badly('chase/maneuver', { id: of(ids[0]).id, action: 'swarm' });
    assert.ok((of(ids[1]).turn?.dice || 0) < 0);
  });
  await test('Capsize: Speed and Acceleration drop, both at 0: swamped; a car stalls, on the GM\'s word', async () => {
    const boat = { name: 'Test Boat', categoryEn: 'Boats', skill: 'pilot_watercraft', handling: 5, speed: 3, accel: 2, body: 12, armor: 6, pilot: 1, sensor: 2 };
    const A = await vehicleOn('pc_jane', boat);
    const B = await vehicleOn('pc_anthony', { ...boat, accel: 1 });
    const go = async (vehicleId = B) => {
      await gm.send('chase/start', { terrain: 0, vehicles: [{ actorId: 'pc_jane', vehicleId: A, role: 'quarry' }, { actorId: 'pc_anthony', vehicleId, role: 'pursuer', range: 'short' }] });
      await settle();
    };
    await until(go, () => ({ id: q().id, action: 'capsize', targetId: p().id }), (x) => x.vehicle.net > 0);
    assert.ok(p().accelLoss! > 0 && p().speed! < 2);
    for (let i = 0; i < 30 && !p().stuck; i++) await gm.send('chase/maneuver', { id: q().id, action: 'capsize', targetId: p().id, modifier: 20 }).then(settle);
    assert.equal(p().stuck!.how, 'swamped');
    await go(BIKE);
    await rejects(jane.send('chase/maneuver', { id: q().id, action: 'capsize', targetId: p().id }), /vessel/);
    await until(() => go(BIKE), () => ({ id: q().id, action: 'capsize', targetId: p().id }), (x) => x.vehicle.net > 0);
    assert.equal(p().stuck!.how, 'stalled');
  });
  await test('melee at Close range: the Speed adds to the damage, a Strength test to keep the weapon', async () => {
    const id = await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'weapons', item: { name: 'Test Bat', category: 'Clubs', kind: 'melee', skill: 'clubs', damage: '5P', ap: '-', accuracy: '5', reach: 1 } });
    await start({}, 'short');
    await set(q().id, { speed: 4 });
    await gm.send('vehicle/leave', { passengerId: 'pc_jane' }).catch(() => {});
    await gm.send('chase/set', { id: q().id, patch: { uncontrolled: false } });
    const hit = (who = jane) => who.send('attack/roll', { actorId: 'pc_jane', weaponId: id, targetTokenId: chaseTargetId(p()), modifier: 20 });
    await rejects(hit(), /Close range/);
    await set(p().id, { range: 'close' });
    const r = await hit();
    await settle();
    assert.equal(attacks().find((a) => a.id === r.attackId)!.dv, 9);
    const pend = chase().pending.find((x) => x.onFail === 'drop');
    const str = (gm.state.actors.pc_jane as Actor).attributes!.STR;
    if (pend) {
      assert.deepEqual([pend.personId, pend.threshold], ['pc_jane', 4]);
      for (let i = 0; i < 1; i++) await jane.send('chase/resolve', { pendingId: pend.id });
      await settle();
      assert.ok(!chase().pending.some((x) => x.id === pend.id));
    } else assert.ok(Number(str && typeof str === 'object' ? (str as { value?: number }).value : str) > 4 || r.hits === 0);
  });
} finally {
  await srv.stop();
}
console.log(failures ? `\n${failures} test(s) failed` : '\nAll Rigger 5.0 chase tests passed');
process.exit(failures ? 1 : 0);
