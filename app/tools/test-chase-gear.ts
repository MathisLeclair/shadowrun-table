// Chase gear and powers (shared/chase-gear.ts, server 39-chase-gear): oil, road strips, smoke, ram plate, safety systems, gun port,
// Accident, Movement, Slow Vehicle, Ice Sheet, a reboot. Run: node tools/test-chase-gear.ts   (port 3300, SR_TEST_PORT overrides).
import assert from 'node:assert/strict';
import { startServer, login, client } from './test-client.ts';
import { chasePowersOf, chaseSpellKind, dropsOf, gunPortRc, hasRunFlat, hasTires, movementThreshold, personalArmor, safetyDice } from '../shared/chase-gear.ts';
import { r5RamDamage, speedOf, topSpeed } from '../shared/chase-r5.ts';
import { magicSpeed, roadLines } from '../shared/chase.ts';
import { ramDamage, vehicleStats, vehicleTestPlan } from '../shared/vehicles.ts';
import { recoilComp } from '../shared/recoil.ts';
import type { Actor, ChaseVehicle, Spell, Vehicle, VehicleMod } from '../shared/types.ts';

let failures = 0;
async function test(name: string, fn: () => unknown) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (err) {
    failures++;
    console.log('  ✗', name, '\n     ', (err as Error).stack?.split('\n').slice(0, 5).join('\n      '));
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
const mod = (name: string, rating?: number): VehicleMod => ({ id: `m_${name.replace(/\W/g, '')}`, name, ...(rating ? { rating } : {}) } as VehicleMod);
const veh = (...mods: VehicleMod[]) => ({ name: 'Car', categoryEn: 'Cars', body: 10, speed: 4, accel: 2, handling: 4, control: 'manual', mods }) as Partial<Vehicle>;

console.log('Pure rules (shared/chase-gear.ts)');
await test('what a vehicle carries, by the catalogue\'s names', () => {
  const v = veh(mod('Oil Slick Sprayer'), mod('Smoke Projector'), mod('Smoke Projector (Thermal)'), { ...mod('Road Strip Ejector'), used: 5 }, mod('Ram Plate'));
  assert.deepEqual(dropsOf(v).map((d) => [d.def.kind, d.left]), [['oil', 6], ['smoke', null], ['thermalSmoke', null], ['strip', 1]]);
  assert.ok(hasRunFlat(veh(mod('Run-Flat Tires'))) && hasRunFlat(veh(mod('Off-Road Tires'))) && !hasRunFlat(veh(mod('Racing Tires'))));
  assert.ok(hasTires(veh()) && !hasTires({ name: 'Hover', categoryEn: 'Hovercraft' }) && !hasTires({ name: 'Boat', categoryEn: 'Boats' }));
  assert.equal(gunPortRc(veh(mod('Gun Port'))), 4);
  assert.equal(personalArmor(veh(mod('Personal Armor', 3))), 3);
  assert.equal(personalArmor(veh(mod('Armor (Concealed)', 6))), 0);
});
await test('safety dice: everyone aboard, and the jumped-in rigger in a cocoon', () => {
  const v = veh(mod('Passenger Protection System', 4), mod('Rigger Cocoon'));
  assert.deepEqual([safetyDice(v, 'driver', 'driver'), safetyDice({ ...v, control: 'rigged' }, 'driver', 'driver'), safetyDice({ ...v, control: 'rigged' }, 'other', 'driver')], [4, 10, 4]);
});
await test('ram plate: one row higher (R5 p. 161)', () => {
  assert.deepEqual([0, 2, 4, 9, 12].map((s) => r5RamDamage(10, s, true)), [5, 10, 20, 100, 100]);
  assert.deepEqual([10, 50, 200, 501].map((m) => [ramDamage(10, m), ramDamage(10, m, true)]), [[5, 10], [10, 20], [20, 30], [100, 100]]);
});
await test('smoke, magic on the Speed, recoil of a gun port', () => {
  const cv = { id: 'a', speed: 3, turn: { smoke: 'smoke' }, magic: [{ id: '1', kind: 'movement', by: 'x', name: '', speed: 4 }, { id: '2', kind: 'movement', by: 'x', name: '', speed: 9, next: 2 }, { id: '3', kind: 'slow', by: 'x', name: '', speed: 3 }] } as unknown as ChaseVehicle;
  assert.equal(roadLines({ visibility: 0 }, {}, cv)[0].value, -3, 'moderate smoke (SR5 p. 175)');
  assert.equal(roadLines({ visibility: 0 }, { thermo: true }, cv)[0].value, -1);
  assert.equal(roadLines({ visibility: 0 }, { thermo: true }, { ...cv, turn: { smoke: 'thermalSmoke' } })[0].value, -3);
  assert.deepEqual([speedOf(cv), topSpeed(cv, veh()), magicSpeed(cv)], [7, 1, 1]);
  assert.equal(vehicleTestPlan({ ...veh(), chaseSpeed: -9 } as never, 'control', { rig: 0 } as never, { id: 'x' } as never, { env: 'speed', threshold: 1 }).limit, 1);
  assert.equal(recoilComp(null, null, { extra: { label: 'Gun port', value: 4 } }).total - recoilComp(null, null).total, 4);
});
await test('powers and spells by name; Movement needs half the Body, 2 at least', () => {
  assert.deepEqual(chasePowersOf({ powers: [{ name: 'Movement' }, { name: 'Accident' }, { name: 'Fear' }] }), ['accident', 'movement']);
  assert.deepEqual([chaseSpellKind({ name: 'Slow Vehicle' }), chaseSpellKind({ name: 'Ice Sheet' }), chaseSpellKind({ name: 'Ice Spear' })], ['slow', 'ice', null]);
  assert.deepEqual([3, 11, 16].map(movementThreshold), [2, 6, 8]);
});

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3300 });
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
  const sheet = (id: string) => gm.state.actors[id] as Actor;
  const SAAB = sheet('pc_jane').vehicles!.find((v) => /SAAB/.test(v.name))!.id;
  const BIKE = sheet('pc_anthony').vehicles![0].id;
  const car = () => sheet('pc_jane').vehicles!.find((v) => v.id === SAAB)!;
  const bike = () => sheet('pc_anthony').vehicles!.find((v) => v.id === BIKE)!;
  const chase = () => gm.state.chase!;
  const q = () => chase().vehicles.find((v) => v.role === 'quarry')!;
  const p = () => chase().vehicles.find((v) => v.role === 'pursuer')!;
  const attacks = () => gm.state.attacks!.list!;
  const equip = async (actorId: string, itemId: string, ...mods: VehicleMod[]) => {
    await gm.send('actor/updateItem', { actorId, list: 'vehicles', itemId, patch: { mods } });
    await settle();
  };
  const modId = (kind: string) => dropsOf(car()).find((d) => d.def.kind === kind)!.mod.id;
  const start = async (road: object = {}, range = 'short') => {
    for (const [actorId, vehicleId] of [['pc_jane', SAAB], ['pc_anthony', BIKE]]) {
      await gm.send('vehicle/damage', { actorId, vehicleId, damage: 0 });
      await gm.send('vehicle/breakdown', { actorId, vehicleId, patch: { tires: 0 } });
    }
    await gm.send('chase/start', { terrain: 1, ...road, vehicles: [{ actorId: 'pc_jane', vehicleId: SAAB, role: 'quarry' }, { actorId: 'pc_anthony', vehicleId: BIKE, role: 'pursuer', range }] });
    await settle();
  };

  console.log('Server: dropped behind');
  await equip('pc_jane', SAAB, mod('Oil Slick Sprayer'), mod('Road Strip Ejector'), mod('Smoke Projector'), mod('Ram Plate'), mod('Passenger Protection System', 3), mod('Gun Port'));
  await test('oil: a test at 2 + terrain or a crash at Short range; six uses, refilled out of the chase', async () => {
    await start({}, 'medium');
    assert.deepEqual(await jane.send('chaseGear/drop', { id: q().id, modId: modId('oil') }), { caught: [], left: 5 });
    await start();
    await rejects(jane.send('chaseGear/drop', { id: p().id, modId: modId('oil') }), /not your vehicle/);
    await rejects(jane.send('chaseGear/drop', { id: q().id, modId: 'nope' }), /does not carry/);
    const r = await jane.send('chaseGear/drop', { id: q().id, modId: modId('oil') });
    await settle();
    assert.deepEqual([r.caught.length, r.left], [1, 4]);
    assert.deepEqual(chase().pending.map((x) => [x.chaseVehicleId, x.threshold, x.terrain, x.onFail, x.env]), [[p().id, 2, 1, 'crash', 'handling']]);
    for (let i = 0; i < 4; i++) await jane.send('chaseGear/drop', { id: q().id, modId: modId('oil') });
    await rejects(jane.send('chaseGear/drop', { id: q().id, modId: modId('oil') }), /empty/);
    const at = { actorId: 'pc_jane', vehicleId: SAAB, modId: modId('oil') };
    await rejects(jane.send('chaseGear/refill', at), /middle of a chase/);
    await gm.send('chase/end', {});
    await jane.send('chaseGear/refill', at);
    await settle();
    assert.equal(dropsOf(car())[0].left, 6);
  });
  await test('spike strip: flat tires and a test at the road\'s threshold; run flat tires hold', async () => {
    await start({ maneuver: 3 });
    await rejects(jane.send('chaseGear/drop', { id: q().id, modId: modId('strip') }), /Choose the road strip/);
    await jane.send('chaseGear/drop', { id: q().id, modId: modId('strip'), strip: 'spike' });
    await settle();
    assert.equal(bike().breakdowns?.tires, 1);
    assert.deepEqual(chase().pending.map((x) => [x.threshold, x.terrain]), [[3, 1]]);
    await jane.send('chaseGear/drop', { id: q().id, modId: modId('strip'), strip: 'zapper' });
    await settle();
    assert.equal(dropsOf(car()).find((d) => d.def.kind === 'strip')!.mod.strip, 'spike', 'one type until the refill');
    await equip('pc_anthony', BIKE, mod('Run-Flat Tires'));
    await start();
    await jane.send('chaseGear/drop', { id: q().id, modId: modId('strip') });
    await settle();
    assert.deepEqual([bike().breakdowns?.tires || 0, chase().pending.length], [0, 0]);
    await equip('pc_anthony', BIKE);
  });
  await test('zapper strip: 10 DV of electricity; tracking strip: a tag', async () => {
    await start();
    await gm.send('chaseGear/refill', { actorId: 'pc_jane', vehicleId: SAAB, modId: modId('strip'), strip: 'zapper' });
    await gm.send('chaseGear/drop', { id: q().id, modId: modId('strip') });
    await settle();
    assert.deepEqual([attacks()[0].modifiedDv ?? attacks()[0].dv, attacks()[0].electric, attacks()[0].vehicle?.vehicleId], [10, true, BIKE]);
    await gm.send('chaseGear/refill', { actorId: 'pc_jane', vehicleId: SAAB, modId: modId('strip'), strip: 'tracking' });
    await gm.send('chaseGear/drop', { id: q().id, modId: modId('strip') });
    await settle();
    assert.match(jane.state.chase!.events[0].text.t, /stealth tag/);
  });
  await test('smoke: moderate visibility on the pursuers within 100 m, for the turn', async () => {
    await start({}, 'medium');
    await jane.send('chaseGear/drop', { id: q().id, modId: modId('smoke') });
    await settle();
    assert.equal(jane.state.chase!.vehicles.find((v) => v.role === 'pursuer')!.turn?.smoke, 'smoke');
    const r = await gm.send('vehicle/roll', { actorId: 'pc_anthony', vehicleId: BIKE, test: 'control', threshold: 1 });
    await settle();
    const entry = gm.state.log.find((e) => e.id === r.logId)!;
    assert.match(JSON.stringify(entry), /visibility/);
    await gm.send('chase/round', {});
    await settle();
    assert.equal(p().turn, undefined);
  });

  console.log('Server: on the body');
  await test('ram plate and passenger protection in a core ram', async () => {
    await gm.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_jane' });
    const body = vehicleStats(car()).body;
    for (let i = 0; ; i++) {
      assert.ok(i < 40, 'never won the ram');
      await start();
      const r = await gm.send('chase/action', { id: q().id, action: 'ram', targetId: p().id, modifier: 20 });
      await settle();
      if (!(r.vehicle.net > 0)) continue;
      const on = attacks().filter((a) => a.status === 'soak');
      assert.equal(on.find((a) => a.vehicle?.vehicleId === BIKE)!.dv, body * 2 + r.vehicle.net);
      assert.equal(on.find((a) => a.vehicle?.vehicleId === SAAB)!.dv, Math.ceil(body / 2));
      const hurt = on.find((a) => a.targetId === 'pc_jane' && !a.vehicle)!;
      assert.equal(hurt.safety, 3);
      await jane.send('attack/soak', { attackId: hurt.id });
      await settle();
      assert.match(JSON.stringify(gm.state.log.find((e) => e.id === attacks().find((a) => a.id === hurt.id)!.soakLogId)), /safety systems/);
      break;
    }
  });

  console.log('Server: magic and deckers');
  await gm.send('actor/update', { actorId: 'pc_jane', patch: { attributes: { ...sheet('pc_jane').attributes, MAG: 6, WIL: 6 } } });
  for (const name of ['Accident', 'Movement']) await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'powers', item: { name } });
  await settle();
  await test('Accident: a glitch at the wheel, critical with 4 net hits', async () => {
    await start();
    await rejects(jane.send('chaseGear/power', { actorId: 'pc_anthony', power: 'accident', targetId: p().id }), /not your character/);
    await rejects(gm.send('chaseGear/power', { actorId: 'pc_anthony', power: 'accident', targetId: p().id }), /does not have this power/);
    let r = { net: 0 };
    for (let i = 0; i < 40 && r.net < 4; i++) r = await jane.send('chaseGear/power', { actorId: 'pc_jane', power: 'accident', targetId: p().id, modifier: 20 });
    await settle();
    assert.equal(p().glitch, 'critical');
  });
  await test('Movement: hits × Acceleration from the next turn, one at a time, ended by its user', async () => {
    await gm.send('houserules/set', { id: 'advancedDriving', value: true });
    await start();
    await gm.send('chase/set', { id: p().id, patch: { speed: 3 } });
    const cast = { actorId: 'pc_jane', power: 'movement', targetId: p().id, dir: -1, modifier: 25 };
    let r = { speed: 0 } as { speed?: number; hits?: number };
    for (let i = 0; i < 40 && !r.speed; i++) r = await jane.send('chaseGear/power', cast);
    await settle();
    assert.equal(r.speed, -r.hits! * vehicleStats(bike()).accel);
    await rejects(jane.send('chaseGear/power', cast), /already acts/);
    assert.equal(speedOf(p()), 3, 'not this turn');
    await gm.send('chase/round', {});
    await settle();
    assert.equal(speedOf(p()), Math.max(0, 3 + r.speed!));
    await jane.send('chaseGear/endMagic', { id: p().id, magicId: p().magic![0].id });
    await settle();
    assert.deepEqual([speedOf(p()), p().magic], [3, undefined]);
  });
  await test('Slow Vehicle: 15 dice of Object Resistance, Speed −1 per net hit while sustained; Ice Sheet: a crash test', async () => {
    await gm.send('magic/setTradition', { actorId: 'pc_jane', tradition: 'Hermetic', drain: 'LOG' });
    await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'skills', item: { id: 'spellcasting', rating: 6 } });
    for (const s of [{ name: 'Slow Vehicle', category: 'Manipulation', type: 'P', range: 'LOS', duration: 'S', drain: 'F-2' }, { name: 'Ice Sheet', category: 'Manipulation', type: 'P', range: 'LOS (A)', duration: 'I', drain: 'F' }, { name: 'Light', category: 'Manipulation', type: 'P', range: 'LOS (A)', duration: 'S', drain: 'F-4' }]) await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'spells', item: s });
    await settle();
    const spell = (name: string) => sheet('pc_jane').spells!.find((s: Spell) => (s.nameEn || s.name) === name)!.id;
    const cast = (name: string) => gm.send('magic/cast', { actorId: 'pc_jane', spellId: spell(name), force: 12, modifier: 30, chaseVehicleId: p().id });
    await start();
    await rejects(cast('Light'), /no effect on a chase vehicle/);
    let r = { object: null } as { object: { pool: number; net: number } | null; sustainedId?: string };
    // One die of spellcasting against 15: resisted, so nothing is left to sustain.
    for (let i = 0; i < 40; i++) {
      const weak = await gm.send('magic/cast', { actorId: 'pc_jane', spellId: spell('Slow Vehicle'), force: 1, chaseVehicleId: p().id });
      if (!weak.object || weak.object.net) {
        if (weak.sustainedId) await gm.send('magic/drop', { id: weak.sustainedId });
        continue;
      }
      await settle();
      assert.equal(weak.sustainedId, null);
      assert.ok(!Object.keys(gm.state.magic?.sustained || {}).length && !p().magic?.length);
      break;
    }
    for (let i = 0; i < 40 && !r.object?.net; i++) r = await cast('Slow Vehicle');
    await settle();
    assert.equal(r.object!.pool, 15);
    assert.deepEqual(p().magic!.map((m) => [m.kind, m.speed]), [['slow', r.object!.net]]);
    assert.ok(speedOf(p()) <= topSpeed(p(), bike()));
    await gm.send('magic/drop', { id: r.sustainedId, sustainedId: r.sustainedId });
    await settle();
    assert.ok(!p().magic?.length, 'gone with the spell');
    await cast('Ice Sheet');
    await settle();
    assert.equal(chase().pending.at(-1)?.onFail, 'crash');
  });
  await test('a reboot: off until the end of the next turn, in a core chase too; the GM\'s other effects', async () => {
    await gm.send('houserules/set', { id: 'advancedDriving', value: false });
    await start();
    await rejects(jane.send('chaseGear/effect', { id: p().id, effect: 'reboot' }), /./);
    await gm.send('chaseGear/effect', { id: p().id, effect: 'reboot' });
    await settle();
    await rejects(gm.send('chase/action', { id: p().id, action: 'catchUp' }), /stuck/);
    await gm.send('chase/round', {});
    await settle();
    assert.equal(p().stuck?.how, 'offline');
    assert.ok(!p().uncontrolled);
    await gm.send('chase/round', {});
    await settle();
    assert.equal(p().stuck, undefined);
    await gm.send('chaseGear/effect', { id: p().id, effect: 'test' });
    await gm.send('chaseGear/effect', { id: p().id, effect: 'glitch' });
    await settle();
    assert.deepEqual([chase().pending.length, p().glitch], [1, 'glitch']);
  });
} finally {
  await srv.stop();
}
console.log(failures ? `\n${failures} test(s) failed` : '\nAll chase gear tests passed');
process.exit(failures ? 1 : 0);
