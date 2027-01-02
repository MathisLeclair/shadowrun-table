// Vehicle interiors tests: the starting layouts (shared/interiors.ts), the passenger defense lines (shared/combat.ts), and the
// server flows — interior maps, boarding / leaving (token kept), the driver's seat, players' interiors, attacks on someone
// aboard (cover, moving, cramped, the vehicle's Armor on the soak), the manual « passenger » tick, crashes, blasts, and
// boarding when the runner and the vehicle have tokens on several maps, « Place PCs » with runners aboard (their vehicle).
// Run: node tools/test-interiors.ts   (port 3296, SR_TEST_PORT overrides)
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { interiorKind, interiorLayout, passengerDefenseLines, seatCells, vehicleFittings } from '../shared/interiors.ts';
import { defenseLines } from '../shared/combat.ts';
import type { GameMap } from '../shared/types.ts';

let failures = 0;
async function test(name: string, fn: () => unknown) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (err) {
    failures++;
    console.log('  ✗', name, '\n     ', (err as Error).stack?.split('\n').slice(0, 3).join('\n      '));
  }
}
const rejects = async (p: Promise<unknown>, re?: RegExp) => {
  try {
    await p;
  } catch (err) {
    if (re) assert.match((err as Error).message, re);
    return err;
  }
  throw new Error('expected rejection');
};

console.log('Pure rules (shared/interiors.ts, shared/combat.ts)');
await test('fittings: upgrades drawn in the interior, hidden ones left out, the best amenities, mounted weapons as a turret', () => {
  const f = vehicleFittings([
    { name: 'Armor (Concealed)' }, { name: 'Smuggling Compartment' }, { name: 'Tracking Strip' }, { name: 'Valkyrie Module' },
    { name: 'Amenities (Low)' }, { name: 'Amenities (High)' }, { name: 'Ram Plate' }, { name: 'Passenger Protection System' },
    { name: 'Module Valkyrie', nameEn: 'Valkyrie Module' },
  ], [{ name: 'Ares Alpha' }]);
  const kinds = f.map((x) => x.kind).sort();
  assert.deepEqual(kinds, ['amenities', 'crashWeb', 'medical', 'ram', 'turret']);
  assert.equal(f.find((x) => x.kind === 'amenities')!.level, 4);
  assert.equal(f.find((x) => x.kind === 'turret')!.name, 'Ares Alpha');
  assert.deepEqual(vehicleFittings(undefined), []);
});
await test('layouts: bike in a line, car in pairs, cabin for trucks; drones and seatless vehicles get none', () => {
  const bike = interiorLayout({ name: 'Harley-Davidson Nightmare', category: 'Bikes', seats: 2, body: 8 })!;
  assert.equal(bike.kind, 'bike');
  assert.equal(seatCells(bike.tiles).length, 2);
  assert.deepEqual(bike.driverSeat, { x: 1, y: 1 });
  const car = interiorLayout({ name: 'SAAB Dynamit', category: 'Cars', seats: 4, body: 10 })!;
  assert.equal(car.kind, 'car');
  assert.equal(seatCells(car.tiles).length, 4);
  assert.equal(car.tiles[car.driverSeat.y][car.driverSeat.x], 'h');
  const van = interiorLayout({ name: 'Ares Roadmaster', category: 'Trucks', seats: 8, body: 18 })!;
  assert.equal(van.kind, 'cabin');
  assert.equal(seatCells(van.tiles).length, 8);
  assert.equal(van.width, 6);
  assert.ok(van.tiles.filter((r) => r === '#....#').length >= 4, 'free floor for the GM to furnish');
  assert.ok(van.tiles.every((r) => r.length === van.width));
  assert.equal(interiorLayout({ name: 'Doberman', category: 'Drones: Medium', seats: 0, drone: true }), null);
  assert.equal(interiorKind({ name: 'Big car', category: 'Cars', seats: 8, body: 16 }), 'cabin');
});
await test('passenger defense: Good Cover +4, moving +3, cramped −2; it replaces the cover ticks', () => {
  assert.deepEqual(passengerDefenseLines(true).map((l) => l.value), [4, 3, -2]);
  assert.deepEqual(passengerDefenseLines(false).map((l) => l.value), [4, -2]);
  const actor = { attributes: { REA: 4, INT: 4 }, skills: [] } as unknown as Parameters<typeof defenseLines>[0];
  const known = defenseLines(actor, { kind: 'ranged', passenger: { moving: true } }, { situations: ['cover-good', 'vehicle', 'running'] });
  assert.equal(known.lines.reduce((s, l) => s + l.value, 0), 4 + 3 - 2 + 2);
  const manual = defenseLines(actor, { kind: 'ranged', passenger: { moving: true, manual: true } }, { situations: ['passenger', 'vehicle'] });
  assert.equal(manual.lines.reduce((s, l) => s + l.value, 0), 2 + 3);
});

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3296, env: { SR_ATTACK_TEST: '1' } });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const jane = await client(srv.url, await login(srv.url, { role: 'player', name: 'Jane', characterId: 'pc_jane' }));
  const mat = await client(srv.url, await login(srv.url, { role: 'player', name: 'Mat', characterId: 'pc_anthony' }));
  const chris = await client(srv.url, await login(srv.url, { role: 'player', name: 'Chris', characterId: 'pc_christopher' }));
  await settle();
  const SAAB = gm.state.actors.pc_jane.vehicles!.find((v) => /SAAB/.test(v.name))!.id;
  const ROAD = gm.state.actors.pc_christopher.vehicles!.find((v) => /Roadmaster/.test(v.name))!.id;
  const mapId = await gm.send('maps/create', { name: 'Interiors test', width: 40, height: 20 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/update', { mapId, patch: { lighting: 'bright', fog: false } });
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_jane', x: 5, y: 5 } });
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_anthony', x: 8, y: 5 } });
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_christopher', x: 25, y: 5 } });
  await settle();
  const street = () => gm.state.maps[mapId];
  const janeTok = street().tokens.find((t) => t.actorId === 'pc_jane')!.id;
  const anthonyTok = street().tokens.find((t) => t.actorId === 'pc_anthony')!.id;
  await jane.send('vehicle/place', { actorId: 'pc_jane', vehicleId: SAAB });
  await settle();
  const carTok = street().tokens.find((t) => t.vehicleId === SAAB)!.id;
  let inside = '';
  const interior = (): GameMap => gm.state.maps[inside];

  console.log('Server: interiors and boarding');
  await test('Jane gets into her car: interior made from the catalog (Cars, 2 seats), her token moves inside, same id, driver\'s seat', async () => {
    const r = await jane.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_jane' });
    inside = r.mapId;
    await settle();
    assert.ok(interior().interior);
    assert.equal(gm.state.actors.pc_jane.vehicles!.find((v) => v.id === SAAB)!.interiorMapId, inside);
    assert.equal(seatCells(interior().tiles).length, 2);
    assert.ok(!street().tokens.some((t) => t.id === janeTok), 'left the street');
    const t = interior().tokens.find((x) => x.id === janeTok)!;
    assert.deepEqual({ x: t.x, y: t.y }, interior().interior!.driverSeat);
    assert.equal(gm.state.actors.pc_jane.vehicles!.find((v) => v.id === SAAB)!.driverId, undefined, 'the owner drives: no driverId');
    await rejects(jane.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_jane' }), /already aboard/);
  });
  await test('Mat boards Anthony into a runner\'s car (passenger seat); players receive the interior, not other maps', async () => {
    await mat.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_anthony' });
    await settle();
    const t = interior().tokens.find((x) => x.id === anthonyTok)!;
    assert.ok(t, 'same token id');
    assert.notDeepEqual({ x: t.x, y: t.y }, interior().interior!.driverSeat);
    assert.ok(mat.state.interiors?.[inside], 'Mat sees inside');
    assert.ok(chris.state.interiors?.[inside], 'a runner\'s vehicle is open to the party');
    assert.ok(!mat.state.maps[inside], 'not in maps: only the shown map is');
    await rejects(mat.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_christopher' }), /not your character/);
  });
  await test('the car is full: a third person is refused', async () => {
    await rejects(chris.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_christopher' }), /full/);
  });
  await test('« Place the PCs » on the street leaves the runners aboard in the car (no second token)', async () => {
    await gm.send('maps/placePCs', { mapId, actorIds: ['pc_jane', 'pc_anthony'] });
    await settle();
    assert.equal(street().tokens.filter((x) => (x.actorId === 'pc_jane' || x.actorId === 'pc_anthony') && !x.vehicleId).length, 0);
    assert.equal(interior().tokens.filter((x) => x.actorId === 'pc_jane' || x.actorId === 'pc_anthony').length, 2);
  });
  await test('Jane gets out next to the car (same token); Anthony takes the driver\'s seat and drives, leaves it and does not', async () => {
    const r = await jane.send('vehicle/leave', { passengerId: 'pc_jane' });
    assert.equal(r.mapId, mapId);
    await settle();
    assert.ok(street().tokens.some((t) => t.id === janeTok));
    const seat = interior().interior!.driverSeat!;
    await mat.send('maps/moveToken', { mapId: inside, tokenId: anthonyTok, x: seat.x, y: seat.y });
    await settle();
    assert.equal(gm.state.actors.pc_jane.vehicles!.find((v) => v.id === SAAB)!.driverId, 'pc_anthony');
    const other = seatCells(interior().tiles).find((c) => c.x !== seat.x || c.y !== seat.y)!;
    await mat.send('maps/moveToken', { mapId: inside, tokenId: anthonyTok, x: other.x, y: other.y });
    await settle();
    assert.equal(gm.state.actors.pc_jane.vehicles!.find((v) => v.id === SAAB)!.driverId, undefined);
  });

  await test('« Place the PCs » on a map without the car: the car is placed (once, for both aboard), then it is what moves', async () => {
    await jane.send('vehicle/board', { actorId: 'pc_jane', vehicleId: SAAB, passengerId: 'pc_jane' });
    const other = await gm.send('maps/create', { name: 'Arrival', width: 30, height: 20 });
    await gm.send('maps/addToken', { mapId: other, token: { name: 'Crate', x: 11, y: 10 } });
    const actorIds = ['pc_jane', 'pc_anthony', 'pc_bricks'];
    const placed = await gm.send('maps/placePCs', { mapId: other, x: 10, y: 10, actorIds });
    await settle();
    const on = () => gm.state.maps[other].tokens;
    const car = () => on().find((t) => t.vehicleId === SAAB)!;
    assert.equal(placed.length, 2, 'the car, and Bricks on foot');
    assert.equal(on().filter((t) => t.vehicleId === SAAB).length, 1);
    assert.equal(car().size, 2);
    assert.equal(car().disposition, 'pc');
    assert.ok(!on().some((t) => !t.vehicleId && (t.actorId === 'pc_jane' || t.actorId === 'pc_anthony')), 'nobody aboard on the street');
    assert.equal(interior().tokens.filter((t) => t.actorId === 'pc_jane' || t.actorId === 'pc_anthony').length, 2, 'still in their seats');
    for (const t of on()) if (t !== car()) assert.ok(t.x < car().x || t.y < car().y || t.x >= car().x + 2 || t.y >= car().y + 2, `${t.name} is not under the car`);
    assert.deepEqual(await gm.send('maps/placePCs', { mapId: other, x: 10, y: 10, actorIds }), [], 'all there');
    // One PC « here »: their vehicle moves.
    const id = car().id;
    assert.deepEqual(await gm.send('maps/placePCs', { mapId: other, x: 20, y: 5, actorIds: ['pc_anthony'], move: true }), []);
    await settle();
    assert.deepEqual([car().id, car().x, car().y], [id, 20, 5]);
    await gm.send('maps/delete', { mapId: other });
    await jane.send('vehicle/leave', { passengerId: 'pc_jane' });
    await settle();
    assert.ok(street().tokens.some((t) => t.id === janeTok), 'back on the street');
  });

  console.log('Server: attacks on someone aboard');
  const colt = gm.state.actors.pc_christopher.weapons.find((w) => /Colt/.test(w.name))!.id;
  await gm.send('vehicle/control', { actorId: 'pc_jane', vehicleId: SAAB, moving: true });
  await test('Christopher shoots Anthony in the moving car: passenger attack, cover +4, moving +3, cramped −2, car Armor on the soak', async () => {
    await gm.send('weapon/reload', { actorId: 'pc_christopher', weaponId: colt, free: true }).catch(() => null);
    await gm.send('attack/testDice', { rolls: [[6], [1], [2]] }); // attack all hits, defense none, soak none
    const r = await chris.send('attack/roll', { actorId: 'pc_christopher', weaponId: colt, targetTokenId: carTok, passengerId: 'pc_anthony', label: 'Attack — Colt' });
    await settle();
    const a = gm.state.attacks.list.find((x) => x.id === r.attackId)!;
    assert.equal(a.targetId, 'pc_anthony');
    assert.equal(a.vehicle, undefined, 'not the car');
    assert.equal(a.targetTokenId, null);
    assert.equal(a.passenger?.armor, 3); // SAAB Dynamit Armor 3
    assert.equal(a.passenger?.moving, true);
    assert.equal(a.status, 'defense');
    const d = await mat.send('attack/defend', { attackId: a.id, situations: ['cover-good'] });
    assert.match(d.roll.breakdown, /Good cover \(vehicle\) \+4/);
    assert.match(d.roll.breakdown, /Inside a moving vehicle \+3/);
    assert.match(d.roll.breakdown, /Cramped in a vehicle −2/);
    assert.ok(!/Good cover \+4/.test(d.roll.breakdown.replace('Good cover (vehicle)', '')), 'no double cover');
    assert.equal(d.attack.status, 'soak');
    if (d.attack.status === 'soak') {
      const s = await mat.send('attack/soak', { attackId: a.id });
      assert.match(s.roll.breakdown, /vehicle armor 3/);
    }
  });
  await test('a passenger that is not aboard that vehicle is refused', async () => {
    await rejects(chris.send('attack/roll', { actorId: 'pc_christopher', weaponId: colt, targetTokenId: carTok, passengerId: 'pc_jane', label: 'Attack — Colt' }), /not aboard/);
  });
  await test('the manual « Passenger in a vehicle » tick: +2, moving +3, the armor given goes to the soak', async () => {
    await gm.send('weapon/reload', { actorId: 'pc_christopher', weaponId: colt, free: true }).catch(() => null);
    await gm.send('attack/testDice', { rolls: [[6], [1], [2]] });
    const r = await chris.send('attack/roll', { actorId: 'pc_christopher', weaponId: colt, targetTokenId: janeTok, label: 'Attack — Colt' });
    await settle();
    const a = gm.state.attacks.list.find((x) => x.id === r.attackId)!;
    assert.equal(a.passenger, undefined, 'Jane is on the street');
    assert.equal(a.status, 'defense');
    const d = await jane.send('attack/defend', { attackId: a.id, situations: ['passenger', 'vehicle'], vehicleArmor: 6 });
    assert.match(d.roll.breakdown, /Passenger in a vehicle \+2/);
    assert.match(d.roll.breakdown, /Inside a moving vehicle \+3/);
    assert.equal(d.attack.status, 'soak');
    if (d.attack.status === 'soak') {
      assert.equal(d.attack.passenger?.manual, true);
      const s = await jane.send('attack/soak', { attackId: a.id });
      assert.match(s.roll.breakdown, /vehicle armor 6/);
    }
  });
  await test('a grenade on the car: the car and everyone aboard resist it', async () => {
    const before = gm.state.attacks.list.length;
    const nade = gm.state.actors.pc_christopher.weapons.find((w) => /MGL|Grenade/i.test(w.name));
    if (!nade) return console.log('    (no grenade launcher)');
    await gm.send('weapon/reload', { actorId: 'pc_christopher', weaponId: nade.id, free: true }).catch(() => null);
    const car = street().tokens.find((t) => t.id === carTok)!;
    await gm.send('attack/testDice', { rolls: [[6]] }); // all hits: no scatter
    const r = await chris.send('attack/roll', { actorId: 'pc_christopher', weaponId: nade.id, point: { x: car.x, y: car.y }, label: 'Attack' }).catch((e: Error) => e);
    if (r instanceof Error) return console.log('    (grenade refused: ' + r.message + ')');
    await settle();
    const fresh = gm.state.attacks.list.slice(0, gm.state.attacks.list.length - before);
    assert.ok(fresh.some((a) => a.vehicle?.vehicleId === SAAB), 'the car resists');
    const pa = fresh.find((a) => a.targetId === 'pc_anthony');
    assert.ok(pa, 'Anthony resists too');
    assert.equal(pa!.passenger?.armor, 3);
  });
  await test('a crash: everyone aboard resists the Body, AP −6', async () => {
    await gm.send('vehicle/crash', { actorId: 'pc_jane', vehicleId: SAAB });
    await settle();
    const a = gm.state.attacks.list.find((x) => x.targetId === 'pc_anthony' && /Crash|Accident/.test(x.weaponName?.en || ''));
    assert.ok(a);
    assert.equal(a!.ap, -6);
    assert.equal(a!.dv, 10);
  });
  await test('leaving a vehicle that is not on a map: no token', async () => {
    await jane.send('vehicle/unplace', { actorId: 'pc_jane', vehicleId: SAAB });
    const r = await mat.send('vehicle/leave', { passengerId: 'pc_anthony' });
    assert.equal(r.mapId, null);
    await settle();
    assert.ok(!Object.values(gm.state.maps).some((m) => m.tokens.some((t) => t.actorId === 'pc_anthony')));
  });

  console.log('Server: big vehicles, NPC vehicles, map copies');
  await test('the Roadmaster: a 6-wide cabin with its 8 seats', async () => {
    const r = await chris.send('vehicle/interior', { actorId: 'pc_christopher', vehicleId: ROAD });
    await settle();
    const m = gm.state.maps[r.mapId];
    assert.equal(m.width, 6);
    assert.equal(seatCells(m.tiles).length, 8);
    assert.equal(m.fog, false);
  });
  await test('the Roadmaster upgrades reach the GM and the players with its interior (concealed armor stays hidden)', async () => {
    const id = gm.state.actors.pc_christopher.vehicles!.find((v) => v.id === ROAD)!.interiorMapId!;
    const kinds = (gm.state.maps[id].interior!.fittings || []).map((f) => f.kind);
    for (const k of ['medical', 'lifeSupport', 'amenities', 'ram', 'satellite'] as const) assert.ok(kinds.includes(k), k);
    assert.ok(!(gm.state.maps[id].interior!.fittings || []).some((f) => /Concealed/.test(f.name)));
    assert.deepEqual((chris.state.interiors?.[id]?.interior?.fittings || []).map((f) => f.kind), kinds);
  });
  await test('an NPC\'s vehicle: players do not see inside until the GM shows it', async () => {
    const npc = await gm.send('actor/create', { type: 'npc', name: 'Ganger' });
    const npcId = typeof npc === 'string' ? npc : npc.id || npc.actorId;
    await gm.send('actor/addItem', { actorId: npcId, list: 'vehicles', item: { name: 'Gang van', category: 'Trucks', handling: '3', speed: '3', accel: '1', body: 14, armor: 6, pilot: 1, sensor: 1, seats: 6 } });
    await settle();
    const vid = gm.state.actors[npcId].vehicles![0].id;
    await rejects(jane.send('vehicle/interior', { actorId: npcId, vehicleId: vid }), /not your vehicle/);
    const r = await gm.send('vehicle/interior', { actorId: npcId, vehicleId: vid });
    await settle();
    assert.ok(!jane.state.interiors?.[r.mapId]);
    await gm.send('vehicle/interior', { actorId: npcId, vehicleId: vid, shown: true });
    await settle();
    assert.ok(jane.state.interiors?.[r.mapId]);
    // A copy of the interior is a plain map.
    const copy = await gm.send('maps/duplicate', { mapId: r.mapId });
    await settle();
    assert.equal(gm.state.maps[copy].interior, undefined);
  });

  console.log('Server: a runner and a vehicle on several maps');
  await test('boarding takes the runner off every street map with the vehicle and the shown map; the initiative keeps the token', async () => {
    // The party moved on to a new scene: the first map still holds Christopher and his Roadmaster.
    await gm.send('vehicle/place', { actorId: 'pc_christopher', vehicleId: ROAD, mapId, x: 28, y: 5 });
    const scene = await gm.send('maps/create', { name: 'Next scene', width: 30, height: 20 });
    await gm.send('maps/update', { mapId: scene, patch: { lighting: 'bright', fog: false } });
    await gm.send('maps/setActive', { mapId: scene });
    await gm.send('maps/addToken', { mapId: scene, token: { actorId: 'pc_christopher', x: 10, y: 10 } });
    await gm.send('vehicle/place', { actorId: 'pc_christopher', vehicleId: ROAD, mapId: scene, x: 12, y: 10 });
    await gm.send('combat/start', {});
    await settle();
    const chrisTok = gm.state.maps[scene].tokens.find((t) => t.actorId === 'pc_christopher' && !t.vehicleId)!.id;
    assert.ok(gm.state.combat.entries.some((e) => e.tokenId === chrisTok));
    const r = await gm.send('vehicle/board', { actorId: 'pc_christopher', vehicleId: ROAD, passengerId: 'pc_christopher' });
    await settle();
    const onStreet = (id: string) => gm.state.maps[id].tokens.filter((t) => t.actorId === 'pc_christopher' && !t.vehicleId);
    assert.equal(onStreet(scene).length, 0, 'gone from the shown map');
    assert.equal(onStreet(mapId).length, 0, 'gone from the older map with the Roadmaster');
    assert.equal(chris.state.maps[scene].tokens.filter((t) => t.actorId === 'pc_christopher' && !t.vehicleId).length, 0, 'players agree');
    assert.equal(r.tokenId, chrisTok, 'the initiative token moved aboard');
    assert.ok(gm.state.maps[r.mapId].tokens.some((t) => t.id === chrisTok));
    assert.ok(gm.state.combat.entries.some((e) => e.tokenId === chrisTok && !e.out));
  });
  await test('getting out puts the runner next to the vehicle on the shown map (not an older map)', async () => {
    const scene = gm.state.scene.activeMapId!;
    const r = await chris.send('vehicle/leave', { passengerId: 'pc_christopher' });
    await settle();
    assert.equal(r.mapId, scene);
    const van = gm.state.maps[scene].tokens.find((t) => t.vehicleId === ROAD)!;
    const t = gm.state.maps[scene].tokens.find((x) => x.id === r.tokenId)!;
    assert.ok(Math.abs(t.x - van.x) <= 4 && Math.abs(t.y - van.y) <= 4, 'next to the Roadmaster');
    assert.ok(chris.state.maps[scene].tokens.some((x) => x.id === r.tokenId));
    assert.equal(gm.state.maps[mapId].tokens.filter((x) => x.actorId === 'pc_christopher' && !x.vehicleId).length, 0);
    await gm.send('combat/end', {}).catch(() => null);
  });
} finally {
  await srv.stop();
}
if (failures) {
  console.log(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nAll interior tests passed');
process.exit(0);
