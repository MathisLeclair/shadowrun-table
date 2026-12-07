// Demolitions tests: shared rules (shared/demolitions.ts, Run & Gun p. 175-191, checked against the book's examples) and the
// server actions of 36-demolitions.ts on an isolated server.
// Run: node tools/test-demolitions.ts   (port 3680 or SR_TEST_PORT, exit code != 0 on failure)
import {
  chargeDv, effectiveRating, backgroundCount, minComplexity, buildTest, materialAt, breachOutcome, carBomb, carBombPool, disableOutcome, vehicleClass,
  vehicleThreshold, buildingOutcome, dronePayload, passengerDv, weakenedArmor, MATERIAL_BY_ID, isDirectional,
} from '../shared/demolitions.ts';
import { startServer, login, client, settle } from './test-client.ts';
import type { Attack, Charge, LogEntry } from '../shared/types.ts';

let failures = 0;
let passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗ ' + msg);
  }
}
// Views as loose objects (the test reads deep, optional slices).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const st = (c: { state: unknown }): any => c.state;
async function expectFail(p: Promise<unknown>, re: RegExp, msg: string) {
  try {
    await p;
    ok(false, `${msg} (should have failed)`);
  } catch (e) {
    ok(re.test((e as Error).message), `${msg} — got: ${(e as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// Shared rules
// ---------------------------------------------------------------------------
// Base Effectiveness Ratings (p. 176): rating × √kg rounded up.
ok(chargeDv(10, 2) === 15 && chargeDv(25, 10) === 80 && chargeDv(1, 2) === 2 && chargeDv(13, 6) === 32 && chargeDv(10, 10) === 32 && chargeDv(14, 10) === 45, 'chargeDv matches the table (10 kg R10 = 32P, R14 = 45P)');
ok(chargeDv(11, 1) === 11 && chargeDv(0, 5) === 0 && chargeDv(5, 0) === 0, 'chargeDv: 1 kg = the rating, nothing = 0');
// Tic (p. 182-183): R9 believed, −3 homemade, +2 shaping → 8 (he thinks 11).
ok(effectiveRating({ rating: 9, shift: -3, shape: 2 }) === 8 && effectiveRating({ rating: 9, shift: -3, shape: 2 }, { gm: false }) === 11, 'effective rating with the GM shift / as believed');
ok(effectiveRating({ rating: 6, shift: -6, shape: 4 }) === 0, 'a shift to 0: cannot explode, shaping does not save it');
ok(effectiveRating({ rating: 5, shape: -4 }) === 1, 'breaching charge reduced 5 → 1 (p. 191)');
ok(isDirectional({ shaped: true, tamped: false }) && isDirectional({ shaped: false, tamped: true }) && !isDirectional({ shaped: false, tamped: false }), 'shaped or tamped = directional');
// Background count (p. 177 and the table's parentheses).
ok(backgroundCount(34).count === 0 && backgroundCount(36).count === 1 && backgroundCount(57).count === 2 && backgroundCount(76).count === 3 && backgroundCount(400).count === 3, 'background count 35 / 55 / 75, capped at 3');
ok(backgroundCount(95, { exotic: true }).count === 4 && backgroundCount(40).radius === 40, 'exotic material keeps rising; radius = DV in meters');
// Complexity (p. 178).
ok(minComplexity({ kilos: 1, devices: 1, detonator: 'radio' }) === 'simple', '1 kg radio: simple');
ok(minComplexity({ kilos: 6, devices: 1, detonator: 'timer' }) === 'average' && minComplexity({ kilos: 1, devices: 1, detonator: 'wire' }) === 'average' && minComplexity({ kilos: 1, devices: 1, detonator: 'radio', tamped: true }) === 'average', 'over 5 kg, wired, tamped: average');
ok(minComplexity({ kilos: 1, devices: 1, detonator: 'optical' }) === 'complex' && minComplexity({ kilos: 11, devices: 1, detonator: 'radio' }) === 'complex' && minComplexity({ kilos: 1, devices: 1, detonator: 'radio', antiRemoval: 5 }) === 'complex', 'optical, over 10 kg, 5+ anti-removal: complex');
ok(minComplexity({ kilos: 20, devices: 20, detonator: 'timer' }) === 'simple', '20 kg in 20 devices on timers: simple (Twitch)');
{
  const s = buildTest({ devices: 1, complexity: 'simple' });
  const a = buildTest({ devices: 1, complexity: 'average' });
  const c = buildTest({ devices: 1, complexity: 'complex' });
  const m = buildTest({ devices: 20, complexity: 'simple' });
  ok(s.threshold === 6 && s.minutes === 10 && a.threshold === 12 && a.minutes === 60 && c.threshold === 18 && c.minutes === 1440, 'single device 6 / 12 / 18, 10 min / 1 h / 1 day');
  ok(m.threshold === 20 && m.minutes === 30, 'multiple devices: threshold = number of devices, 30 min');
  ok(buildTest({ devices: 1, complexity: 'average' }, { forged: true }).threshold === 24, 'forged signature doubles the threshold');
}
// Breaching (p. 191 examples).
{
  const door = materialAt('reinforced', 0.2, true);
  ok(door.structure === 2 && door.armor === 2 && door.threshold === 3, `car door 20 cm reinforced: S2, A2 (−half), 3 boxes (got ${JSON.stringify(door)})`);
  const axle = materialAt('reinforced', 0.1, true);
  ok(axle.structure === 1 && axle.armor === 1, 'axle 10 cm reinforced: S1 A1 (p. 189)');
  const safe = materialAt('reinforced', 0.25, true);
  ok(safe.structure === 2 && safe.armor === 2, 'wall safe 25 cm: S2, armor 3 halved to 2');
  const fence = materialAt('reinforced', 1, false);
  ok(fence.structure === 8 && fence.armor === 10 && fence.tableDv === 13, 'fence not placed: AP −2; table minimum 13');
  const f = breachOutcome(52, fence, 5);
  ok(f.boxes === 47 && f.breached && f.holeMeters === 5, 'car bomb at the fence: 47 boxes, a 5 m hole (p. 186)');
  const partial = breachOutcome(2, safe, 1);
  ok(partial.boxes === 1 && !partial.breached, 'safe: 1 box = partial breach');
  ok(MATERIAL_BY_ID.heavyStructural.minDv === 20 && MATERIAL_BY_ID.hardened.minDv === 28, 'material table');
}
// Car bombs (p. 186): 45P, Jackrabbit Body 8 Armor 4→1, 4 hits, fuel → 52P.
ok(weakenedArmor(4, 3) === 1 && weakenedArmor(4, 9) === 1 && weakenedArmor(0, 2) === 0, 'weakened chassis: armor down to 1');
ok(carBombPool(8, 1) === 9, 'Body 8 + Armor 1 → 9 dice');
{
  const r = carBomb({ dv: 45, body: 8, armor: 1, hits: 4, threshold: 11, fuel: true });
  ok(r.destroyed && r.outsideDv === 52, `car bomb example 52P (got ${JSON.stringify(r)})`);
  const e = carBomb({ dv: 10, body: 8, armor: 4, hits: 2, threshold: 14, fuel: true });
  ok(!e.destroyed && e.boxes === 8 && e.outsideDv === 0, 'under the threshold: boxes, no fuel bonus, nothing outside');
}
ok(vehicleClass({ category: 'Bikes', name: 'Harley' }) === 'bike' && vehicleClass({ categoryEn: 'Cars', name: 'Americar' }) === 'car' && vehicleClass({ name: 'Mitsubishi Nightsky Limousine', category: 'Cars' }) === 'limousine', 'vehicle classes: bike, car, limousine');
ok(vehicleClass({ category: 'Trucks' }) === 'truck' && vehicleClass({ category: 'Boats' }) === 'boat' && vehicleClass({ category: 'Drones: Small', name: 'Crawler' }) === null && vehicleClass({ category: 'Rotorcraft' }) === null, 'truck, boat; drones and aircraft have no row');
ok(vehicleThreshold({ category: 'Cars' }, { armorReduced: 3 }) === 11 && vehicleThreshold({ category: 'Trucks' }, { bonus: 4 }) === 30 && vehicleThreshold({ category: 'Drones: Large' }) === null, 'threshold − armor removed + GM bonus');
// Disabling vehicles (p. 189).
{
  const pyro = disableOutcome(4, 1);
  ok(pyro.disabled && pyro.excess === 3 && pyro.flip === 'none', 'Pyro: 4 boxes on S1, disabled');
  ok(disableOutcome(7, 1).flip === 'side' && disableOutcome(12, 1).flip === 'roof' && disableOutcome(14, 1).rolls === 4 && !disableOutcome(0, 1).disabled, 'flips: +5 side, +10 roof, a roll per box beyond');
}
// Buildings (p. 182-184).
ok(buildingOutcome(440, 400) === 'collapse' && buildingOutcome(460, 400) === 'collateral' && buildingOutcome(296, 400) === 'damaged' && buildingOutcome(190, 400) === 'standing', 'building outcome: collapse / collateral / unsound / standing');
// Drones (p. 190): crawler Body 3 small → 2 kg, Steel Lynx Body 6 large → 6 kg.
ok(dronePayload({ category: 'Drones: Small', body: 3 }) === 2 && dronePayload({ category: 'Drones: Large', body: 6 }) === 6 && dronePayload({ category: 'Drones: Mini', body: 1 }) === 0 && dronePayload({ category: 'Cars', body: 10 }) === null, 'drone payloads');
// Passenger bomb (p. 188): 20P under the seat → 19P in the arc, 15P at 1.75 m; no barrier → full.
ok(passengerDv(20, 0.5) === 19 && passengerDv(20, 1.75) === 15 && passengerDv(16, 0.5, { barrier: false }) === 16, 'passenger damage');

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3680, env: { SR_DEMOLITIONS_TEST: '1' } });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const pj = await client(srv.url, await login(srv.url, { role: 'player', name: 'Baptou', characterId: 'pc_jane' }));
  const pa = await client(srv.url, await login(srv.url, { role: 'player', name: 'Mat', characterId: 'pc_anthony' }));
  await settle();
  const boom = await gm.send<string>('actor/create', {
    type: 'npc', name: 'Boomer', attributes: { LOG: 5, INT: 3, WIL: 3 }, skills: [{ id: 'demolitions', name: 'Démolition', attr: 'LOG', rating: 5 }],
  });
  await gm.send('actor/update', { actorId: boom, patch: { gear: [{ id: 'g_c4', name: 'Plastic Explosive', category: 'Explosives', rating: 12, qty: 3 }] } });
  const mapId = await gm.send<string>('maps/create', { name: 'Démolition', width: 40, height: 20 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/addToken', { mapId, token: { actorId: boom, x: 2, y: 2 } });
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_anthony', x: 10, y: 5 } });
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_jane', x: 25, y: 18 } });
  await settle();
  ok(st(gm).demolitions && Array.isArray(st(gm).demolitions.charges), 'state.demolitions created');

  // Create from the inventory: rating from the item, kilos consumed.
  await expectFail(gm.send('demolitions/create', { actorId: boom, gearId: 'g_c4', kilos: 5 }), /Not enough explosive/, 'more kilos than owned refused');
  const { charge: c1 } = await gm.send<{ charge: Charge }>('demolitions/create', { actorId: boom, gearId: 'g_c4', kilos: 1, detonator: 'radio' });
  await settle();
  ok(c1.rating === 12 && c1.kilos === 1 && c1.complexity === 'simple' && c1.build.threshold === 6 && c1.status === 'building', 'charge from the inventory: rating 12, simple, threshold 6');
  ok(st(gm).actors[boom].gear.find((g: { id: string }) => g.id === 'g_c4')?.qty === 2, '1 kg consumed (2 left)');
  await expectFail(pa.send('demolitions/create', { actorId: boom, rating: 5, kilos: 1 }), /not yours/, 'player cannot make a charge for an NPC');
  await expectFail(gm.send('demolitions/place', { chargeId: c1.id, kind: 'ground', x: 10, y: 6 }), /Build the charge first/, 'cannot place before building');

  // Shape (+2 of the hits), then build with loaded dice (all 5s: every die a hit, limited by Mental).
  await gm.send('demolitions/testDice', { faces: [5] });
  const sh = await gm.send<{ charge: Charge }>('demolitions/shape', { chargeId: c1.id, direction: 'up', maxHits: 2 });
  ok(sh.charge.shape === 2 && sh.charge.shaped, 'shaped +2, directional');
  await expectFail(gm.send('demolitions/shape', { chargeId: c1.id }), /already shaped/, 'shaping once');
  const b1 = await gm.send<{ done: boolean; rolls: number[] }>('demolitions/build', { chargeId: c1.id });
  ok(b1.done && b1.rolls.length === 1 && b1.rolls[0] === 6, `built in 1 roll (10 dice, Mental limit 6) (got ${JSON.stringify(b1.rolls)})`);
  await settle();
  ok(st(gm).demolitions.charges.find((c: Charge) => c.id === c1.id).build.elapsed === 10, 'one 10-minute interval');

  // Ground: R14 1 kg = 14P, directional −1/m; Anthony at 8.5 m from (10, 13)… placed at (10, 6): 1 m.
  await gm.send('demolitions/place', { chargeId: c1.id, kind: 'ground', x: 10, y: 6 });
  await gm.send('demolitions/detonate', { chargeId: c1.id });
  await settle();
  const atk = st(gm).attacks.list.find((a: Attack) => a.chargeId === c1.id && a.targetId === 'pc_anthony');
  ok(atk && atk.dv === 13 && atk.ap === -2 && atk.physical && atk.status === 'soak', `Anthony 1 m away: 13P, AP −2, Physical (got ${atk && atk.dv})`);
  ok(st(gm).attacks.blasts.some((b: { weaponName: { en: string }; falloff: number }) => b.falloff === 1), 'blast marker on the map (directional falloff 1)');
  await expectFail(gm.send('demolitions/detonate', { chargeId: c1.id }), /Place the charge first/, 'a charge goes off once');
  // The blast soak stays Physical even when the DV is under the armor.
  await gm.send('demolitions/testDice', { faces: [1] });
  await pa.send('attack/soak', { attackId: atk.id });
  await settle();
  ok(st(gm).attacks.list.find((a: Attack) => a.id === atk.id).damageType === 'P', 'soaked as Physical');

  // Homemade shift: hidden from the player, applied by the server.
  const { charge: jc } = await pj.send<{ charge: Charge }>('demolitions/create', { actorId: 'pc_jane', rating: 6, kilos: 1, homemade: true, name: 'Pétard' });
  await gm.send('demolitions/gm', { chargeId: jc.id, shift: -6 });
  await settle();
  ok(st(gm).demolitions.charges.find((c: Charge) => c.id === jc.id).shift === -6, 'GM sees the shift');
  const jv = st(pj).demolitions.charges.find((c: Charge) => c.id === jc.id);
  ok(jv && jv.shift === undefined, 'player view: no shift');
  ok(!st(pa).demolitions.charges.some((c: Charge) => c.id === jc.id) && !st(pj).demolitions.charges.some((c: Charge) => c.ownerId === boom), 'players see only their own charges');
  await expectFail(pj.send('demolitions/gm', { chargeId: jc.id, shift: 3 }), /GM|MJ/, 'shift: GM only');
  await gm.send('demolitions/testDice', { faces: [5] });
  await pj.send('demolitions/build', { chargeId: jc.id });
  await pj.send('demolitions/place', { chargeId: jc.id, kind: 'ground', x: 30, y: 15 });
  await pj.send('demolitions/detonate', { chargeId: jc.id });
  await settle();
  ok(st(gm).log.some((e: LogEntry) => e.i18n?.key === '{charge} does not go off.' && e.i18n.params?.charge === 'Pétard'), 'homemade shifted to 0: a dud');

  // Barrier: 1 kg R1 (breaching) on a 25 cm reinforced door → 2P, S2 A2, no hits → 2 boxes = breached, 1 m.
  const { charge: c2 } = await gm.send<{ charge: Charge }>('demolitions/create', { actorId: boom, rating: 1, kilos: 1, name: 'Breach' });
  await gm.send('demolitions/testDice', { faces: [5] });
  await gm.send('demolitions/build', { chargeId: c2.id });
  await gm.send('demolitions/place', { chargeId: c2.id, kind: 'barrier', material: 'reinforced', thickness: 0.25, x: 2, y: 3 });
  await gm.send('demolitions/testDice', { faces: [1] });
  const d2 = await gm.send<{ charge: Charge }>('demolitions/detonate', { chargeId: c2.id });
  ok(d2.charge.result?.summary.key.includes('hole through it') && d2.charge.result.summary.params?.boxes === 2, `barrier breached (got ${JSON.stringify(d2.charge.result?.summary)})`);

  // Car bomb: Jane's SAAB on the map, 10 kg R10 = 32P ≥ threshold → destroyed, blast around it.
  await gm.send('demolitions/testDice', { faces: [] });
  const SAAB = st(gm).actors.pc_jane.vehicles.find((v: { name: string }) => /SAAB/.test(v.name)).id;
  await pj.send('vehicle/place', { actorId: 'pc_jane', vehicleId: SAAB });
  await settle();
  const saabTok = st(gm).maps[mapId].tokens.find((t: { vehicleId?: string }) => t.vehicleId === SAAB);
  const { charge: c3 } = await gm.send<{ charge: Charge }>('demolitions/create', { actorId: boom, rating: 10, kilos: 10, name: 'Car bomb', detonator: 'radio' });
  ok(c3.complexity === 'average' && c3.build.threshold === 12, '10 kg: average, threshold 12');
  await gm.send('demolitions/testDice', { faces: [5] });
  await gm.send('demolitions/build', { chargeId: c3.id });
  await expectFail(gm.send('demolitions/place', { chargeId: c3.id, kind: 'vehicle', tokenId: 'nope' }), /Vehicle not found/, 'unknown vehicle token');
  await gm.send('demolitions/place', { chargeId: c3.id, kind: 'vehicle', tokenId: saabTok.id, mode: 'bomb' });
  await gm.send('demolitions/testDice', { faces: [1] });
  const d3 = await gm.send<{ charge: Charge }>('demolitions/detonate', { chargeId: c3.id });
  await settle();
  const saab = st(gm).actors.pc_jane.vehicles.find((v: { id: string }) => v.id === SAAB);
  ok(d3.charge.result?.summary.key.startsWith('{charge} destroys {vehicle}'), `car destroyed (got ${d3.charge.result?.summary.key})`);
  ok(st(gm).maps[mapId].tokens.find((t: { id: string }) => t.id === saabTok.id).status?.includes('détruit') && saab.damage > 0, 'vehicle condition monitor filled, token marked destroyed');
  ok(!st(gm).attacks.list.some((a: Attack) => a.chargeId === c3.id && a.targetTokenId === saabTok.id), 'the bombed vehicle does not soak its own blast');

  // Axle: charge on a car's axle, placement glitch → gas tank (+20).
  await gm.send('vehicle/damage', { actorId: 'pc_jane', vehicleId: SAAB, damage: 0 });
  const { charge: c4 } = await gm.send<{ charge: Charge }>('demolitions/create', { actorId: boom, rating: 2, kilos: 1, name: 'Axle' });
  await gm.send('demolitions/testDice', { faces: [5] });
  await gm.send('demolitions/build', { chargeId: c4.id });
  await gm.send('demolitions/testDice', { faces: [1] });
  const pl4 = await gm.send<{ charge: Charge; threshold: number }>('demolitions/place', { chargeId: c4.id, kind: 'vehicle', tokenId: saabTok.id, mode: 'axle', roll: true });
  ok(pl4.threshold === 3 && pl4.charge.placed?.gasTank, 'axle test (3): a glitch hits the gas tank');
  const d4 = await gm.send<{ charge: Charge }>('demolitions/detonate', { chargeId: c4.id });
  await settle();
  ok(/cuts the axle/.test(d4.charge.result?.summary.key || '') && st(gm).actors.pc_jane.vehicles.find((v: { id: string }) => v.id === SAAB).breakdowns?.axle, 'axle cut: breakdown set');

  // Building: 4 devices of 1 kg R11 on structural points, ×2 → 88P vs apartment 75P.
  const { charge: c5 } = await gm.send<{ charge: Charge }>('demolitions/create', { actorId: boom, rating: 11, kilos: 4, devices: 4, detonator: 'timer', name: 'Floor 5' });
  ok(c5.build.threshold === 4 && c5.build.minutes === 30, '4 devices: threshold 4, 30 min');
  await gm.send('demolitions/testDice', { faces: [5] });
  await gm.send('demolitions/build', { chargeId: c5.id });
  await gm.send('demolitions/place', { chargeId: c5.id, kind: 'building', structure: 'apartment', roll: true, blueprints: true });
  const d5 = await gm.send<{ charge: Charge }>('demolitions/detonate', { chargeId: c5.id });
  ok(d5.charge.result?.dv === 88 && d5.charge.result.summary.params?.result && JSON.stringify(d5.charge.result.summary.params.result).includes('collapses on itself'), `88P: the apartment collapses (got ${JSON.stringify(d5.charge.result)})`);
  // 88P leaves a background count 3 (R&G p. 177), tracked for the GM (#203): temporary, 88 m around, hidden from players.
  await settle();
  const bgc = Object.values(st(gm).magic.backgroundCounts || {}).find((b) => (b as { label: string }).label === 'Floor 5') as { rating: number; permanent?: boolean; radius?: number } | undefined;
  ok(bgc && bgc.rating === 3 && !bgc.permanent && bgc.radius === 88, `background count 3 tracked (got ${JSON.stringify(bgc)})`);
  ok(st(pj).magic.backgroundCounts === undefined, 'players do not see the background counts');

  // Critical glitch while building: it explodes on the builder.
  const { charge: c6 } = await gm.send<{ charge: Charge }>('demolitions/create', { actorId: boom, rating: 6, kilos: 1, name: 'Oops' });
  await gm.send('demolitions/testDice', { faces: [1] });
  const b6 = await gm.send<{ exploded: boolean }>('demolitions/build', { chargeId: c6.id });
  await settle();
  ok(b6.exploded && st(gm).attacks.list.some((a: Attack) => a.chargeId === c6.id && a.targetId === boom), 'critical glitch: explodes on the builder');
} catch (e) {
  failures++;
  console.error(e);
} finally {
  srv.stop();
}
console.log(`demolitions: ${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
