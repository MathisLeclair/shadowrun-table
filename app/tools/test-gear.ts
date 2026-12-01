// Gear actions: node tools/test-gear.ts  (port 3460; 3460-3464 reserved for this file, exit code ≠ 0 on failure)
// 1) Pure: shared/gear-actions.ts matching (catalog id, names, Foundry suffixes, drug / toxin fallback), uses; shared/combat.ts isAdjacent.
// 2) In-process: server/modules/35-gear.ts useGear() target rules with a test « touch » definition (no touch action ships before #59).
// 3) Server: gear/restock (Christopher's medkit), generic « use one » (Ank'Lay's Hurlg), refusals, combat cost, hidden NPC log.
// 4) Devices (#61, server on port 3462): jammers as Matrix noise (Jane's Jammer, Area 6), white noise generator, biomonitor / DocWagon.
// 4) Door locks (#62, port 3463): gear/lock pick / case / sequencer / passkey, the keycard copier, the player view of a lock.
// 5) Drugs, slap patches, syringes and timed effects (#60, port 3461): shared/drugs.ts durations, collectModifiers on baked effects,
//    Cram / Jazz / Kamikaze and their crashes, the combat pause, stim / tranq (touch attack) / antidote patches, Narcoject syringe,
//    the GM's custom effect, the addiction reminder and test.
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { GEAR_USES, gearActions, gearUseDef, maxUsesOf, usesLeft, isSupplyFor, CONSUME_ACTION } from '../shared/gear-actions.ts';
import { isAdjacent } from '../shared/combat.ts';
import { LOCK_GEAR, cleanDoorLock, isHardwareKit, lockToolOf, playerLock, stepBlocker, stepThreshold, stepsFor } from '../shared/locks.ts';
import { DRUG_BY_ID, addictionOf, drugDefOf, effectTime, resolveMods } from '../shared/drugs.ts';
import { collectModifiers, derivedWithModifiers } from '../shared/modifiers.ts';
import { attr } from '../shared/sr5.ts';
import type { ActionContext, Actor, GameMap, GearZone, LogEntry, TableState } from '../shared/types.ts';

const PORT = Number(process.env.SR_TEST_PORT) || 3460;
const LOCK_PORT = 3463;
const DRUG_PORT = 3461;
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
const rejects = async (p: Promise<unknown> | (() => unknown), re: RegExp) => {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (err) {
    assert.match((err as Error).message, re);
    return;
  }
  throw new Error(`expected rejection ${re}`);
};

const MEDKIT = 'ae9c37df-6d82-44c1-aa21-6c87e45e2dc1';
const SUPPLIES = '76aca45d-0d4f-45a3-a532-c47ac0b26b89';
const SAVIOR = '4752d8ab-4393-4fd6-a3c6-c85f65d01281';
const JAMMER_AREA = '6576cfa9-f2f5-4624-bbde-60a8f3f13785';
const DIRECTIONAL = 'f47ee634-8f59-43c5-8502-32e447f03980';
const WHITE_NOISE = '7e887224-6896-4588-a5d3-cace6a8506d2';
const BIOMONITOR = 'e97c478c-f10a-494e-98ba-0d9c3076cd73';
const DW_GOLD = 'c985f952-df28-4b69-a7b7-b24a291cd651';

// ---------------------------------------------------------------------------
console.log('Pure rules');
await test('isAdjacent: Chebyshev ≤ max(1, sizes)', () => {
  assert.equal(isAdjacent({ x: 2, y: 2, size: 1 }, { x: 3, y: 3, size: 1 }), true, 'diagonal');
  assert.equal(isAdjacent({ x: 2, y: 2, size: 1 }, { x: 2, y: 2, size: 1 }), true, 'same cell');
  assert.equal(isAdjacent({ x: 2, y: 2, size: 1 }, { x: 4, y: 2, size: 1 }), false, '2 cells');
  assert.equal(isAdjacent({ x: 2, y: 2, size: 2 }, { x: 4, y: 2, size: 1 }), true, 'big token reaches 2 cells');
  assert.equal(isAdjacent({ x: 2, y: 2 }, { x: 5, y: 2, size: 1 }), false, '3 cells');
  assert.equal(isAdjacent(null, { x: 0, y: 0 }), false);
});
await test('matching: catalog id, names (EN / FR, « (…) », « R4 »), category fallback', () => {
  assert.equal(gearUseDef({ catalogId: MEDKIT, name: 'Whatever' })?.key, 'medkit');
  assert.equal(gearUseDef({ name: 'Médikit' })?.key, 'medkit');
  assert.equal(gearUseDef({ name: 'Medkit (Rating 6)' })?.key, 'medkit', 'Foundry suffix');
  assert.equal(gearUseDef({ name: 'Medkit R4' })?.key, 'medkit', 'R4 suffix');
  assert.equal(gearUseDef({ name: 'Médikit à nanites' })?.key, 'saviorMedkit');
  assert.equal(gearUseDef({ catalogId: SAVIOR })?.key, 'saviorMedkit');
  assert.equal(gearUseDef({ name: 'Medkit Supplies' }), null, 'supplies are not a medkit');
  assert.equal(gearUseDef({ name: 'Hurlg', category: 'Drogues' })?.key, 'consumable');
  assert.equal(gearUseDef({ name: 'Neuro-Stun', categoryEn: 'Toxins' })?.key, 'consumable');
  assert.equal(gearUseDef({ name: 'Commlink', category: 'Commlinks' }), null);
  assert.deepEqual(gearActions({ name: 'Hurlg', category: 'Drugs' })?.actions.map((a) => a.id), ['consume']);
});
await test('uses: maxUses = rating (medkit), 1 at Rating 6 (Savior); absent = full', () => {
  assert.equal(maxUsesOf({ catalogId: MEDKIT, rating: 4 }), 4);
  assert.equal(usesLeft({ catalogId: MEDKIT, rating: 4 }), 4);
  assert.equal(usesLeft({ catalogId: MEDKIT, rating: 4, uses: 1 }), 1);
  assert.equal(usesLeft({ catalogId: MEDKIT, rating: 4, uses: 9 }), 4, 'clamped');
  assert.equal(maxUsesOf({ catalogId: SAVIOR, rating: 1 }), 1);
  assert.equal(maxUsesOf({ name: 'Hurlg', category: 'Drugs' }), null);
  const def = gearUseDef({ catalogId: MEDKIT })!;
  assert.equal(isSupplyFor({ catalogId: SUPPLIES }, def), true);
  assert.equal(isSupplyFor({ name: 'Recharge de médikit' }, def), true);
  assert.equal(isSupplyFor({ name: 'Savior Medkit Supplies' }, def), false);
});

// ---------------------------------------------------------------------------
console.log('Targets (in-process)');
{
  // A test definition with a touch action; the real ones come with #59.
  GEAR_USES.push({ key: 'testTouch', catalogIds: ['test-touch'], names: /^test touch$/i, actions: [{ ...CONSUME_ACTION, id: 'touch', target: 'touch' }] });
  const { useGear } = await import('../server/modules/35-gear.ts');
  const { normalizeActor, blankActor } = await import('../client/modules/sheet/sheet-data.ts');
  const mk = (id: string, type: 'pc' | 'npc', extra: Partial<Actor> = {}): Actor => {
    const a = blankActor(type, id) as unknown as Actor;
    Object.assign(a, { id }, extra);
    normalizeActor(a, (p = 'x') => `${p}_${Math.random().toString(36).slice(2)}`);
    return a;
  };
  const map = { id: 'm1', tokens: [
    { id: 't1', actorId: 'pc_a', x: 1, y: 1, size: 1, disposition: 'pc', hidden: false },
    { id: 't2', actorId: 'pc_b', x: 2, y: 1, size: 1, disposition: 'pc', hidden: false },
    { id: 't3', actorId: 'pc_far', x: 4, y: 1, size: 1, disposition: 'pc', hidden: false },
    { id: 't4', actorId: 'npc_hostile', x: 1, y: 2, size: 1, disposition: 'hostile', hidden: false },
    { id: 't5', actorId: 'npc_hidden', x: 2, y: 2, size: 1, disposition: 'neutral', hidden: true },
  ] } as unknown as GameMap;
  const fresh = () => {
    const state = {
      actors: {
        pc_a: mk('pc_a', 'pc', { gear: [{ id: 'g1', name: 'Test touch', category: 'Test', qty: 9, catalogId: 'test-touch' }] as Actor['gear'] }),
        pc_b: mk('pc_b', 'pc'), pc_far: mk('pc_far', 'pc'), pc_off: mk('pc_off', 'pc'),
        npc_hostile: mk('npc_hostile', 'npc'), npc_hidden: mk('npc_hidden', 'npc'),
      },
      maps: { m1: map }, scene: { activeMapId: 'm1' }, combat: null, log: [],
    } as unknown as TableState;
    return state;
  };
  const ctxFor = (state: TableState, gm: boolean): ActionContext => ({
    state, isGM: gm, user: { id: gm ? 'gm' : 'u1', role: gm ? 'gm' : 'player', name: 'x', characterIds: ['pc_a'] }, tableId: 't', table: {} as ActionContext['table'],
    owns: (id) => gm || id === 'pc_a', fail: (m, p) => { throw new Error(m.replace(/\{(\w+)\}/g, (_, k) => String((p as Record<string, unknown>)?.[k] ?? ''))); },
    log: (e) => { (state.log as LogEntry[]).push(e as LogEntry); return e as LogEntry; }, emitTo: () => {}, uid: (p = 'x') => `${p}_1`, now: Date.now(),
    displayName: () => 'x', lang: 'en', t: (k) => k,
  } as ActionContext);
  const use = (state: TableState, gm: boolean, targetActorId: string) => useGear(ctxFor(state, gm), { actorId: 'pc_a', gearId: 'g1', actionId: 'touch', targetActorId });
  await test('touch: adjacent token allowed, 3 cells away refused', () => {
    const s = fresh();
    const r = use(s, false, 'pc_b');
    assert.equal((r.result as { qty: number }).qty, 8);
    assert.throws(() => use(s, false, 'pc_far'), /out of reach/);
    assert.equal(s.actors.pc_a.gear[0].qty, 8, 'a refused use takes nothing');
  });
  await test('touch: no token on the map → allowed (downtime)', () => {
    const s = fresh();
    use(s, false, 'pc_off');
    assert.match(String((s.log as LogEntry[]).at(-1)?.i18n?.key), /on \{target\}/);
  });
  await test('touch: hostile NPC refused for a player, hidden NPC not found; the GM may target anyone', () => {
    const s = fresh();
    assert.throws(() => use(s, false, 'npc_hostile'), /won’t let you/);
    assert.throws(() => use(s, false, 'npc_hidden'), /not found/);
    use(s, true, 'npc_hostile');
    use(s, true, 'pc_far');
  });
  await test('touch: a target is required', () => {
    assert.throws(() => use(fresh(), false, ''), /Choose who/);
  });
  GEAR_USES.pop();
}

// ---------------------------------------------------------------------------
console.log('Server');
const srv = await startServer({ port: PORT });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const chris = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur C', characterId: 'pc_christopher' }));
  const ank = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur A', characterId: 'pc_anklay' }));
  const gearOf = (c: typeof gm, actorId: string, id: string) => c.state.actors[actorId].gear.find((g) => g.id === id)!;
  const lastLog = (c: typeof gm) => (c.state.log as LogEntry[]).at(-1)!;

  const medkitId = await gm.send<string>('actor/addItem', { actorId: 'pc_christopher', list: 'gear', item: { name: 'Medkit', catalogId: MEDKIT, category: 'Biotech', rating: 6, qty: 1, uses: 2 } });
  const suppliesId = await gm.send<string>('actor/addItem', { actorId: 'pc_christopher', list: 'gear', item: { name: 'Medkit Supplies', catalogId: SUPPLIES, category: 'Biotech', qty: 8 } });
  const hurlg = 'fvtt_R4f23NpgSqD5lWgZ';
  await settle();

  await test('Christopher restocks his medkit (supplies 8 → 7, uses 6)', async () => {
    assert.equal(gearOf(chris, 'pc_christopher', medkitId).uses, 2);
    const r = await chris.send<{ uses: number; max: number; supplyLeft: number }>('gear/restock', { actorId: 'pc_christopher', gearId: medkitId });
    await settle();
    assert.deepEqual([r.uses, r.max, r.supplyLeft], [6, 6, 7]);
    assert.equal(gearOf(chris, 'pc_christopher', suppliesId).qty, 7);
    assert.equal(gearOf(chris, 'pc_christopher', medkitId).uses, 6);
    assert.match(lastLog(chris).i18n!.key, /restocks/);
    await rejects(chris.send('gear/restock', { actorId: 'pc_christopher', gearId: medkitId }), /already full/);
  });
  await test('players cannot set uses themselves; the GM can', async () => {
    await rejects(chris.send('actor/updateItem', { actorId: 'pc_christopher', list: 'gear', itemId: medkitId, patch: { uses: 6 } }), /only change/i);
    await gm.send('actor/updateItem', { actorId: 'pc_christopher', list: 'gear', itemId: medkitId, patch: { uses: 3 } });
    await settle();
    assert.equal(gearOf(gm, 'pc_christopher', medkitId).uses, 3);
  });
  await test('restock refused: no supplies within reach; an item stored in a vehicle', async () => {
    const roadmaster = gm.state.actors.pc_christopher.containers!.find((c) => c.kind === 'vehicle')!.id;
    await gm.send('inventory/move', { actorId: 'pc_christopher', list: 'gear', itemId: suppliesId, location: roadmaster });
    await rejects(chris.send('gear/restock', { actorId: 'pc_christopher', gearId: medkitId }), /No Medkit Supplies within reach/);
    await gm.send('inventory/move', { actorId: 'pc_christopher', list: 'gear', itemId: suppliesId, location: 'on' });
    await gm.send('inventory/move', { actorId: 'pc_christopher', list: 'gear', itemId: medkitId, location: roadmaster });
    await rejects(chris.send('gear/restock', { actorId: 'pc_christopher', gearId: medkitId }), /out of reach/);
    await gm.send('inventory/move', { actorId: 'pc_christopher', list: 'gear', itemId: medkitId, location: 'on' });
  });

  await test('generic consume on Ank’Lay’s Hurlg (qty 5 → 4, log line with its 📖 reference)', async () => {
    assert.equal(gearOf(ank, 'pc_anklay', hurlg).qty, 5);
    const r = await ank.send<{ actionId: string; result: { qty: number } }>('gear/use', { actorId: 'pc_anklay', gearId: hurlg, actionId: 'consume' });
    await settle();
    assert.equal(r.actionId, 'consume');
    assert.equal(r.result.qty, 4);
    assert.equal(gearOf(ank, 'pc_anklay', hurlg).qty, 4);
    const e = lastLog(ank);
    assert.equal(e.kind, 'system');
    assert.equal(e.i18n!.key, '{actor} uses {item}: {result}');
    const res = e.i18n!.params!.result as { t: string; params: Record<string, unknown> };
    assert.equal(res.params.n, 4);
    assert.match(String(res.params.ref || ''), /CF/);
  });
  await test('refused: another player’s actor; an unknown action', async () => {
    await rejects(ank.send('gear/use', { actorId: 'pc_christopher', gearId: medkitId, actionId: 'consume' }), /not yours/);
    await rejects(ank.send('gear/use', { actorId: 'pc_anklay', gearId: hurlg, actionId: 'firstAid' }), /cannot do that/);
  });
  await test('refused: an item stored in a vehicle; qty 0 (kept on the sheet)', async () => {
    await gm.send('inventory/addContainer', { actorId: 'pc_anklay', name: 'Van', kind: 'vehicle' });
    await settle();
    const van = gm.state.actors.pc_anklay.containers!.find((c) => c.name === 'Van')!.id;
    await gm.send('inventory/move', { actorId: 'pc_anklay', list: 'gear', itemId: hurlg, location: van });
    await rejects(ank.send('gear/use', { actorId: 'pc_anklay', gearId: hurlg, actionId: 'consume' }), /out of reach/);
    await gm.send('inventory/move', { actorId: 'pc_anklay', list: 'gear', itemId: hurlg, location: 'on' });
    await gm.send('actor/updateItem', { actorId: 'pc_anklay', list: 'gear', itemId: hurlg, patch: { qty: 0 } });
    await rejects(ank.send('gear/use', { actorId: 'pc_anklay', gearId: hurlg, actionId: 'consume' }), /No Hurlg left/);
    await settle();
    assert.ok(gearOf(gm, 'pc_anklay', hurlg), 'kept at 0');
    await gm.send('actor/updateItem', { actorId: 'pc_anklay', list: 'gear', itemId: hurlg, patch: { qty: 4 } });
  });
  await test('a bag item is taken out to be used', async () => {
    await gm.send('inventory/addContainer', { actorId: 'pc_anklay', name: 'Pouch', kind: 'bag' });
    await settle();
    const pouch = gm.state.actors.pc_anklay.containers!.find((c) => c.name === 'Pouch')!.id;
    await gm.send('inventory/move', { actorId: 'pc_anklay', list: 'gear', itemId: hurlg, location: pouch });
    await ank.send('gear/use', { actorId: 'pc_anklay', gearId: hurlg, actionId: 'consume' });
    await settle();
    assert.equal(gearOf(gm, 'pc_anklay', hurlg).location, 'on');
    assert.equal(gearOf(gm, 'pc_anklay', hurlg).qty, 3);
  });

  await test('in combat: the action is recorded on the counter with its type', async () => {
    await gm.send('combat/start', { includeMapTokens: false, force: true });
    await gm.send('combat/add', { actorIds: ['pc_anklay'] });
    await settle();
    const entry = gm.state.combat.entries.find((e) => e.actorId === 'pc_anklay')!;
    await gm.send('combat/setScore', { entryId: entry.id, score: 10 });
    const r = await ank.send<{ spent?: { type: string; over: boolean } }>('gear/use', { actorId: 'pc_anklay', gearId: hurlg, actionId: 'consume' });
    await settle();
    assert.equal(r.spent?.type, 'simple');
    const spent = gm.state.combat.entries.find((e) => e.id === entry.id)!.spent || [];
    const last = spent.at(-1)!;
    assert.equal(last.type, 'simple');
    assert.equal(last.auto, true);
    assert.equal((last.label as { t: string }).t, '{action} ({item})');
    assert.equal(lastLog(gm).kind, 'combat');
    await gm.send('combat/end', {}).catch(() => gm.send('combat/stop', {}));
  });

  await test('a hidden NPC user gets a gmOnly log', async () => {
    const npc = await gm.send<string>('actor/create', { type: 'npc', name: 'Shadow dealer', hidden: true });
    const dose = await gm.send<string>('actor/addItem', { actorId: npc, list: 'gear', item: { name: 'Hurlg', catalogId: 'a713f573-128b-4143-adc0-32f52e698587', category: 'Drugs', qty: 2 } });
    await gm.send('gear/use', { actorId: npc, gearId: dose, actionId: 'consume' });
    await settle();
    const e = lastLog(gm);
    assert.equal(e.author, 'Shadow dealer');
    assert.equal(e.gmOnly, true);
    assert.ok(!(ank.state.log as LogEntry[]).some((x) => x.id === e.id), 'players do not see it');
  });
} finally {
  srv.stop();
}

// ---------------------------------------------------------------------------
// Devices (#61): jammers, white noise generator, biomonitor — pure rules, then a server on PORT + 2 (3462)
// ---------------------------------------------------------------------------
console.log('Devices (pure)');
{
  const { jamNoise, zoneNoiseAt, actionPool, personaDefensePool, ACTION_BY_ID } = await import('../shared/matrix.ts');
  const { zoneModifiers, whiteNoiseRadius, docWagonContract, deviceOn, gearUseDef: def } = await import('../shared/gear-actions.ts');
  const map = { id: 'm', metersPerCell: 0.5, tokens: [{ id: 'tj', actorId: 'jane', x: 10, y: 10 }, { id: 'tb', actorId: 'bricks', x: 22, y: 10 }] } as unknown as GameMap;
  const area = { id: 'z1', kind: 'jam', actorId: 'jane', ownerId: 'jane', gearId: 'g', tokenId: 'tj', mapId: 'm', shape: 'sphere', rating: 6, falloffM: 5 } as GearZone;
  await test('area jammer: Rating − 1 per full 5 m (cells → metres with metersPerCell)', () => {
    assert.equal(jamNoise([area], map, 'bricks'), 5, '12 cells × 0.5 m = 6 m → 6 − 1');
    assert.equal(jamNoise([area], map, { x: 10 + 62, y: 10 }), 0, '31 m → 0');
    assert.equal(jamNoise([area], map, 'jane'), 6, 'the carrier is jammed too');
    assert.equal(jamNoise([area], { ...map, id: 'other' }, 'bricks'), 0, 'another map');
  });
  await test('directional jammer: a 30° cone toward the aim, −1 per full 20 m; outside the cone: nothing', () => {
    const cone = { ...area, id: 'z2', shape: 'cone', falloffM: 20, aim: { x: 40, y: 10 } } as GearZone;
    assert.equal(zoneNoiseAt(cone, { x: 10, y: 10 }, { x: 22, y: 10 }, 0.5), 6);
    assert.equal(zoneNoiseAt(cone, { x: 10, y: 10 }, { x: 22, y: 13 }, 0.5), 6, '14° off axis: inside');
    assert.equal(zoneNoiseAt(cone, { x: 10, y: 10 }, { x: 22, y: 14 }, 0.5), 0, '18° off axis: outside');
    assert.equal(zoneNoiseAt(cone, { x: 10, y: 10 }, { x: 10, y: 22 }, 0.5), 0, 'behind / beside');
  });
  await test('two jammers → the highest; a headjammer only on its wearer', () => {
    const weak = { ...area, id: 'z3', rating: 3 } as GearZone;
    const cone = { ...area, id: 'z2', shape: 'cone', falloffM: 20, aim: { x: 40, y: 10 } } as GearZone;
    assert.equal(jamNoise([weak, area, cone], map, 'bricks'), 6);
    const head = { ...area, id: 'z4', shape: 'self', actorId: 'bricks', rating: 4, mapId: '' } as GearZone;
    assert.equal(jamNoise([head], map, 'bricks'), 4);
    assert.equal(jamNoise([head], null, 'bricks'), 4, 'off the map too');
    assert.equal(jamNoise([head], map, 'jane'), 0);
    assert.equal(jamNoise([head], map, { x: 22, y: 10 }), 0, 'not a point zone');
  });
  await test('jam noise on actions only (Signal Scrub −2 applies), never on defense', () => {
    const actor = { matrix: { rating: 4, attack: 6, sleaze: 5, dataProcessing: 4, firewall: 3 }, attributes: { LOG: 5, INT: 5, WIL: 4 }, skills: [{ id: 'computer', rating: 5 }], qualities: [] } as unknown as Actor;
    const plain = actionPool(actor, { mode: 'ar' }, ACTION_BY_ID.matrixSearch, { jam: 5 });
    const scrub = actionPool(actor, { mode: 'ar', loadedPrograms: ['Signal Scrub'] }, ACTION_BY_ID.matrixSearch, { jam: 5 });
    const none = actionPool(actor, { mode: 'ar' }, ACTION_BY_ID.matrixSearch, {});
    const noise = (pc: typeof plain) => pc.parts.find((p) => /^Noise/.test(p.key || ''));
    assert.equal(noise(plain)?.value, -5);
    assert.equal(noise(plain)?.key, 'Noise (jammed +{n})');
    assert.equal(noise(scrub)?.value, -3, 'Signal Scrub −2');
    assert.equal(plain.pool, none.pool - 5);
    assert.equal(plain.jam, 5);
    const d = personaDefensePool(actor, { mode: 'ar' }, ['INT', 'firewall'], 'dataSpike');
    assert.ok(!d!.parts.some((p) => /Noise/.test(p.key || p.label)), 'no noise on defense');
  });
  await test('white noise: one Perception −Rating modifier behind the white-noise switch, the highest only, on that map', () => {
    const z = (id: string, rating: number, mapId = 'm') => ({ id, kind: 'whiteNoise', actorId: 'a', ownerId: 'a', gearId: id, tokenId: 't', mapId, shape: 'sphere', rating }) as GearZone;
    const mods = zoneModifiers([z('w1', 2), z('w2', 5), z('w3', 6, 'other')], 'm');
    assert.equal(mods.length, 1);
    assert.deepEqual([mods[0].type, mods[0].target, mods[0].value, mods[0].condition], ['skill', 'perception', -5, 'white-noise']);
    assert.deepEqual(zoneModifiers([z('w1', 2)], 'elsewhere'), []);
    assert.equal(whiteNoiseRadius(4, false), 4);
    assert.equal(whiteNoiseRadius(4, true), 12, 'wireless triples the radius');
  });
  await test('devices: definitions, biomonitor on by default, DocWagon tiers', () => {
    assert.equal(def({ catalogId: JAMMER_AREA })?.device?.shape, 'sphere');
    assert.equal(def({ name: 'Brouilleur (Directionnel)' })?.device?.aim, true);
    assert.equal(def({ name: 'Headjammer' })?.device?.shape, 'self');
    assert.equal(def({ name: 'Générateur de bruit blanc' })?.device?.kind, 'whiteNoise');
    assert.equal(deviceOn({ catalogId: BIOMONITOR }), true, 'biomonitor: on by default');
    assert.equal(deviceOn({ catalogId: BIOMONITOR, active: false }), false);
    assert.equal(deviceOn({ catalogId: JAMMER_AREA }), false, 'a jammer is off until switched on');
    assert.equal(docWagonContract([{ name: 'Contrat DocWagon (Platine, 1 an)' }])?.tier, 'Platinum');
    assert.equal(docWagonContract([{ name: 'DocWagon Contract, Super-Platinum (1 Year Advance Payment)' }, { catalogId: DW_GOLD }])?.tier, 'Super-Platinum');
    assert.equal(docWagonContract([{ name: 'Medkit' }]), null);
  });
}

console.log('Devices (server)');
const srv2 = await startServer({ port: PORT + 2 });
try {
  const gm = await client(srv2.url, await login(srv2.url, { role: 'gm', password: 'lazarus' }));
  const jane = await client(srv2.url, await login(srv2.url, { role: 'player', name: 'Testeur J', characterId: 'pc_jane' }));
  const bricks = await client(srv2.url, await login(srv2.url, { role: 'player', name: 'Testeur B', characterId: 'pc_bricks' }));
  const anthony = await client(srv2.url, await login(srv2.url, { role: 'player', name: 'Testeur T', characterId: 'pc_anthony' }));
  const JAMMER = 'fvtt_GedSiu0xwYbnVoDJ'; // Jane's Jammer, Area 6 (in her duffel bag)
  const zones = (c: typeof gm) => c.state.gear?.zones || [];
  const mapId = await gm.send<string>('maps/create', { name: 'Brouillage', width: 80, height: 40 });
  await gm.send('maps/update', { mapId, patch: { metersPerCell: 0.5 } });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_jane', x: 10, y: 10 } });
  const bricksTok = await gm.send<string>('maps/addToken', { mapId, token: { actorId: 'pc_bricks', x: 22, y: 10 } });
  await bricks.send('matrix/connect', { actorId: 'pc_bricks', mode: 'hot' });
  await settle();
  const search = async () => {
    const r = await bricks.send<{ roll: { parts: Array<{ key?: string; label: string; value: number; params?: Record<string, unknown> }> } }>('matrix/action', { actorId: 'pc_bricks', actionId: 'matrixSearch', searchLevel: 'public', topic: 'test' });
    return r.roll.parts.find((p) => /^Noise/.test(p.key || ''));
  };

  await test('Jane switches her Jammer, Area 6 on: zone created; Bricks 6 m away gets noise 5, with the « jammed » part', async () => {
    const r = await jane.send<{ result: { on: boolean } }>('gear/use', { actorId: 'pc_jane', gearId: JAMMER, actionId: 'device', mapId });
    await settle();
    assert.equal(r.result.on, true);
    const z = zones(gm).find((x) => x.gearId === JAMMER)!;
    assert.ok(z, 'zone created');
    assert.deepEqual([z.kind, z.shape, z.rating, z.falloffM, z.actorId, z.mapId], ['jam', 'sphere', 6, 5, 'pc_jane', mapId]);
    assert.equal(gm.state.actors.pc_jane.gear.find((g) => g.id === JAMMER)!.active, true);
    assert.equal(gm.state.actors.pc_jane.gear.find((g) => g.id === JAMMER)!.location, 'on', 'taken out of the bag');
    const noise = await search();
    assert.equal(noise?.value, -5);
    assert.equal(noise?.key, 'Noise (jammed +{n})');
    assert.equal(noise?.params?.n, 5);
    assert.ok(zones(bricks).some((x) => x.gearId === JAMMER), 'players see a zone whose carrier token they see');
  });
  await test('31 m away: no noise', async () => {
    await gm.send('maps/moveToken', { mapId, tokenId: bricksTok, x: 72, y: 10 });
    assert.equal(await search(), undefined);
  });
  await test('Signal Scrub −2 still applies', async () => {
    await gm.send('maps/moveToken', { mapId, tokenId: bricksTok, x: 22, y: 10 });
    await bricks.send('matrix/loadProgram', { actorId: 'pc_bricks', name: 'Signal Scrub' });
    const noise = await search();
    assert.equal(noise?.value, -3);
    await bricks.send('matrix/unloadProgram', { actorId: 'pc_bricks', name: 'Signal Scrub' });
  });

  const dirId = await gm.send<string>('actor/addItem', { actorId: 'pc_jane', list: 'gear', item: { name: 'Jammer, Directional', catalogId: DIRECTIONAL, category: 'Communications and Countermeasures', rating: 6, qty: 1 } });
  await test('directional jammer: needs an aim; a token outside the cone gets no noise from it', async () => {
    await rejects(jane.send('gear/use', { actorId: 'pc_jane', gearId: dirId, actionId: 'device', mapId }), /aim/i);
    await jane.send('gear/use', { actorId: 'pc_jane', gearId: JAMMER, actionId: 'device', mapId, options: { on: false } });
    await jane.send('gear/use', { actorId: 'pc_jane', gearId: dirId, actionId: 'device', mapId, options: { aim: { x: 10, y: 39 } } });
    await settle();
    assert.deepEqual(zones(gm).find((z) => z.gearId === dirId)?.aim, { x: 10, y: 39 });
    assert.equal(await search(), undefined, 'Bricks is east, the cone points south');
    const r = await jane.send<{ result: { message: { t: string } } }>('gear/use', { actorId: 'pc_jane', gearId: dirId, actionId: 'device', mapId, options: { aim: { x: 40, y: 10 } } });
    assert.match(r.result.message.t, /re-aimed/, 'Re-aim: the same action');
    assert.equal((await search())?.value, -6);
  });
  await test('two jammers → the highest', async () => {
    await jane.send('gear/use', { actorId: 'pc_jane', gearId: JAMMER, actionId: 'device', mapId, options: { on: true } });
    await settle();
    assert.equal(zones(gm).filter((z) => z.ownerId === 'pc_jane').length, 2);
    assert.equal((await search())?.value, -6, 'max(5, 6), not 11');
  });
  await test('stowing the jammer drops its zone; switching off drops the other', async () => {
    const bag = gm.state.actors.pc_jane.containers!.find((c) => c.kind === 'bag')!.id;
    await gm.send('inventory/move', { actorId: 'pc_jane', list: 'gear', itemId: JAMMER, location: bag });
    await settle();
    assert.ok(!zones(gm).some((z) => z.gearId === JAMMER));
    assert.equal(gm.state.actors.pc_jane.gear.find((g) => g.id === JAMMER)!.active, false);
    await jane.send('gear/use', { actorId: 'pc_jane', gearId: dirId, actionId: 'device', mapId, options: { on: false } });
    await settle();
    assert.equal(zones(gm).length, 0);
    assert.equal(await search(), undefined);
  });

  await test('white noise: the switch shows on a Perception roll on that map only; −Rating only when sent; wireless triples the radius', async () => {
    const wng = await gm.send<string>('actor/addItem', { actorId: 'pc_jane', list: 'gear', item: { name: 'White Noise Generator', catalogId: WHITE_NOISE, category: 'Communications and Countermeasures', rating: 4, qty: 1 } });
    await jane.send('gear/use', { actorId: 'pc_jane', gearId: wng, actionId: 'device', mapId });
    await settle();
    const z = zones(gm).find((x) => x.gearId === wng)!;
    assert.deepEqual([z.kind, z.radiusM], ['whiteNoise', 12]);
    type R = { pool: number; mods?: Array<{ id: string; state: string; value: number; condition?: string }> };
    const off = await jane.send<R>('dice/roll', { actorId: 'pc_jane', skillId: 'perception' });
    const line = off.mods?.find((m) => m.condition === 'white-noise');
    assert.equal(line?.state, 'off', 'the switch is offered, off by default');
    const on = await jane.send<R>('dice/roll', { actorId: 'pc_jane', skillId: 'perception', conditions: ['white-noise'] });
    assert.equal(on.mods?.find((m) => m.condition === 'white-noise')?.state, 'applied');
    assert.equal(on.pool, off.pool - 4);
    const other = await jane.send<R>('dice/roll', { actorId: 'pc_jane', skillId: 'etiquette', conditions: ['white-noise'] });
    assert.ok(!other.mods?.some((m) => m.condition === 'white-noise'), 'Perception only');
    // Anthony stands on another map: no switch.
    const map2 = await gm.send<string>('maps/create', { name: 'Ailleurs', width: 10, height: 10 });
    await gm.send('maps/addToken', { mapId: map2, token: { actorId: 'pc_anthony', x: 2, y: 2 } });
    const far = await anthony.send<R>('dice/roll', { actorId: 'pc_anthony', skillId: 'perception', conditions: ['white-noise'] });
    assert.ok(!far.mods?.some((m) => m.condition === 'white-noise'), 'not on another map');
    await gm.send('actor/updateItem', { actorId: 'pc_jane', list: 'gear', itemId: wng, patch: { wirelessOff: true } });
    await settle();
    assert.equal(zones(gm).find((x) => x.gearId === wng)?.radiusM, 4, 'wireless off: Rating m');
    await jane.send('gear/use', { actorId: 'pc_jane', gearId: wng, actionId: 'device', mapId, options: { on: false } });
  });

  await test('biomonitor: knocking the wearer out alerts their players and the GM; DocWagon adds a GM-only line', async () => {
    await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'gear', item: { name: 'Biomonitor', catalogId: BIOMONITOR, category: 'Biotech', qty: 1 } });
    await settle();
    anthony.events.length = 0;
    await gm.send('actor/damage', { actorId: 'pc_anthony', amount: 30, type: 'S' });
    await settle();
    const alert = (anthony.state.log as LogEntry[]).find((e) => e.i18n?.key.startsWith('🫀 Biomonitor'));
    assert.ok(alert, 'the wearer’s player sees the alert');
    assert.equal(alert!.i18n!.params!.name, gm.state.actors.pc_anthony.name);
    assert.ok((gm.state.log as LogEntry[]).some((e) => e.id === alert!.id), 'the GM too');
    assert.ok(!(jane.state.log as LogEntry[]).some((e) => e.id === alert!.id), 'not the other players');
    assert.ok(anthony.events.some((e) => e.ev === 'gear/alert'), 'toast for the wearer’s player');
    assert.ok(!(gm.state.log as LogEntry[]).some((e) => e.author === 'DocWagon'), 'no contract: no DocWagon line');
    await gm.send('actor/heal', { actorId: 'pc_anthony', amount: 0, type: 'all' });
    await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'gear', item: { name: 'DocWagon Contract, Gold (1 Year Advance Payment)', catalogId: DW_GOLD, category: 'Contracts/Upkeep', qty: 1 } });
    await gm.send('actor/damage', { actorId: 'pc_anthony', amount: 30, type: 'S' });
    await settle();
    const dw = (gm.state.log as LogEntry[]).filter((e) => e.author === 'DocWagon').at(-1);
    assert.ok(dw?.gmOnly, 'DocWagon line, GM only');
    assert.deepEqual(dw!.i18n!.params!.tier, { t: 'Gold' });
    assert.ok(!(anthony.state.log as LogEntry[]).some((e) => e.id === dw!.id));
  });
  await test('without a biomonitor: no alert', async () => {
    const before = (gm.state.log as LogEntry[]).filter((e) => e.i18n?.key.startsWith('🫀')).length;
    await gm.send('actor/damage', { actorId: 'pc_christopher', amount: 30, type: 'S' });
    await settle();
    assert.equal((gm.state.log as LogEntry[]).filter((e) => e.i18n?.key.startsWith('🫀')).length, before);
    await gm.send('actor/heal', { actorId: 'pc_christopher', amount: 0, type: 'all' });
  });

  await test('player view: no zone from a hidden NPC; the GM sees it', async () => {
    const npc = await gm.send<string>('actor/create', { type: 'npc', name: 'Sniper caché', hidden: true });
    const jam = await gm.send<string>('actor/addItem', { actorId: npc, list: 'gear', item: { name: 'Jammer, Area', catalogId: JAMMER_AREA, category: 'Communications and Countermeasures', rating: 4, qty: 1 } });
    await gm.send('maps/addToken', { mapId, token: { actorId: npc, x: 30, y: 30, hidden: true } });
    await gm.send('gear/use', { actorId: npc, gearId: jam, actionId: 'device', mapId });
    await settle();
    assert.ok(zones(gm).some((z) => z.gearId === jam), 'GM sees it');
    assert.ok(!zones(jane).some((z) => z.gearId === jam), 'players do not');
    assert.ok((gm.state.log as LogEntry[]).at(-1)?.gmOnly, 'its use is logged for the GM only');
  });
} finally {
  srv2.stop();
}

// Door locks (#62): gear/lock on port 3463, loaded dice through the SR_GEAR_TEST hook.
console.log('Pure lock rules');
await test('lock tools by catalog id and names; steps and blockers', () => {
  assert.equal(lockToolOf({ catalogId: LOCK_GEAR.autopicker }), 'autopicker');
  assert.equal(lockToolOf({ name: 'Autocrocheteur' }), 'autopicker');
  assert.equal(lockToolOf({ name: 'Kit de serrurerie' }), 'lockpick');
  assert.equal(lockToolOf({ name: 'Forged keycard (Rating 4)' }), 'forgedKeycard');
  assert.equal(lockToolOf({ name: 'Medkit' }), null);
  assert.equal(isHardwareKit({ name: 'Tool Kit', choice: 'Hardware' }), true);
  assert.equal(isHardwareKit({ name: 'Tool Kit', choice: 'Armorer' }), false);
  assert.equal(isHardwareKit({ name: 'Tool Kit' }), true, 'no choice: any kit');
  assert.deepEqual(stepsFor('keypad'), ['case', 'rewire', 'sequence']);
  assert.match(String(stepBlocker({ kind: 'key' }, 'pick', [])), /lockpick set/);
  assert.equal(stepBlocker({ kind: 'key' }, 'pick', ['lockpick']), null);
  assert.match(String(stepBlocker({ kind: 'keypad' }, 'sequence', ['sequencer'])), /case first/);
  assert.equal(stepBlocker({ kind: 'keypad', caseOpen: true }, 'sequence', ['sequencer']), null);
  assert.equal(stepBlocker({ kind: 'cardreader' }, 'passkey', ['forgedKeycard']), null, 'no case needed');
  assert.match(String(stepBlocker({ kind: 'biometric' }, 'pick', ['lockpick'])), /GM resolves/);
  assert.equal(stepThreshold({ rating: 4 }, 'pick'), 4);
  assert.equal(stepThreshold({ rating: 3 }, 'case'), 6);
  assert.deepEqual(cleanDoorLock({ kind: 'key', rating: 9, antiTamper: 3, caseOpen: true }), { kind: 'key', rating: 6 }, 'clamped, no anti-tamper / case on a key lock');
  assert.equal(cleanDoorLock({ kind: 'laser' }), null);
  assert.deepEqual(playerLock({ kind: 'keypad', rating: 3, antiTamper: 2, alarm: true, caseOpen: true, progress: { actorId: 'x', step: 'case', hits: 1, rolls: 1 } }), { kind: 'keypad', caseOpen: true });
});

console.log('Door locks (server)');
const lockSrv = await startServer({ port: LOCK_PORT, env: { SR_GEAR_TEST: '1' } });
try {
  const gm = await client(lockSrv.url, await login(lockSrv.url, { role: 'gm', password: 'lazarus' }));
  // Connection ladder (Off → On → AR → VR): characters start « On », wireless bonuses need AR.
  for (const id of ['pc_christopher', 'pc_jane', 'pc_anklay', 'pc_bricks', 'pc_anthony']) await gm.send('matrix/connect', { actorId: id, mode: 'ar' }).catch(() => {});
  const chris = await client(lockSrv.url, await login(lockSrv.url, { role: 'player', name: 'Testeur C', characterId: 'pc_christopher' }));
  const C = 'pc_christopher';
  const dice = (rolls: number[][]) => gm.send('gear/testDice', { rolls });
  const lastLog = (c: typeof gm) => (c.state.log as LogEntry[]).at(-1)!;
  const lockOf = (mapId: string, doorId: string) => gm.state.maps[mapId].doors.find((d) => d.id === doorId)!;
  type LockReply = { result: { success: boolean; hits?: number; threshold?: number; rolls?: number; turns?: number; caseOpen?: boolean; antiTamper?: string; alarm?: boolean; opened?: boolean }; roll?: { pool: number; breakdown?: string }; spent?: { type: string } };
  const lockUp = (mapId: string, doorId: string, step: string, extra: Record<string, unknown> = {}) => chris.send<LockReply>('gear/lock', { actorId: C, mapId, doorId, step, ...extra });

  const mapId = await gm.send<string>('maps/create', { name: 'Locks', width: 12, height: 8 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/addToken', { mapId, token: { actorId: C, x: 2, y: 2 } });
  const door = (x: number, y: number, lock: Record<string, unknown> | null, state = 'locked', name?: string) =>
    gm.send<string>('maps/addDoor', { mapId, door: { x, y, state, kind: 'door', ...(name ? { name } : {}), ...(lock ? { lock } : {}) } });
  const keyDoor = await door(3, 2, { kind: 'key', rating: 4 }, 'locked', 'Back door');
  const keypadDoor = await door(2, 3, { kind: 'keypad', rating: 3, antiTamper: 2 });
  const cardDoor = await door(1, 1, { kind: 'cardreader', rating: 3 });
  const bioDoor = await door(3, 3, { kind: 'biometric', rating: 3 });
  const farDoor = await door(5, 2, { kind: 'key', rating: 2 });
  const plainDoor = await door(1, 2, { kind: 'key', rating: 2 }, 'closed');
  const gmDoor = await door(1, 3, null);
  // The autopicker is in the Roadmaster: Christopher takes it.
  await gm.send('inventory/move', { actorId: C, list: 'gear', itemId: 'fvtt_bA7aClZ18EoKqMHt', location: 'on' });
  await settle();

  await test('the player view hides the rating, progress and alarm (locked shows as closed)', async () => {
    const d = chris.state.maps[mapId].doors.find((x) => x.id === keypadDoor)!;
    assert.deepEqual(d.lock, { kind: 'keypad' });
    assert.equal(d.state, 'closed');
    assert.equal(lockOf(mapId, keypadDoor).lock!.rating, 3, 'the GM sees it');
    await rejects(chris.send('maps/setDoor', { mapId, doorId: keyDoor, lock: { rating: 1 } }), /GM/);
  });
  await test('refused: a door 3 cells away; an unlocked door; biometric; a GM-only lock', async () => {
    await rejects(lockUp(mapId, farDoor, 'pick'), /Get closer/);
    await rejects(lockUp(mapId, plainDoor, 'pick'), /isn't locked/);
    await rejects(lockUp(mapId, bioDoor, 'pick'), /print and voice/);
    await rejects(lockUp(mapId, gmDoor, 'pick'), /Only the GM/);
    await rejects(lockUp(mapId, keypadDoor, 'sequence'), /case first/);
  });
  await test('no lockpick set nor autopicker within reach → refused', async () => {
    const roadmaster = gm.state.actors[C].containers!.find((c) => c.kind === 'vehicle')!.id;
    for (const id of ['fvtt_bA7aClZ18EoKqMHt', 'fvtt_MBTJmrCsfJPgngpj']) await gm.send('inventory/move', { actorId: C, list: 'gear', itemId: id, location: roadmaster });
    await rejects(lockUp(mapId, keyDoor, 'pick'), /lockpick set or an autopicker/);
    for (const id of ['fvtt_bA7aClZ18EoKqMHt', 'fvtt_MBTJmrCsfJPgngpj']) await gm.send('inventory/move', { actorId: C, list: 'gear', itemId: id, location: 'on' });
  });
  await test('Christopher picks a key lock (Rating 4) out of combat: one call, Combat Turns counted, autopicker limit + wireless dice', async () => {
    await dice([[5, 2, 2, 2, 2]]); // 3 hits per roll of 15 dice
    const r = await lockUp(mapId, keyDoor, 'pick');
    await settle();
    assert.equal(r.result.success, true);
    assert.equal(r.result.opened, true);
    assert.equal(r.result.threshold, 4);
    assert.equal(r.result.turns, 2, '3 + 3 hits: two Combat Turns');
    assert.equal(r.roll!.pool, 15, 'Locksmith 4 + AGI 5 + Autopicker 6 (wireless)');
    assert.equal(lockOf(mapId, keyDoor).state, 'closed');
    assert.equal(lockOf(mapId, keyDoor).lock!.kind, 'key', 'the lock stays for the GM to lock again');
    assert.equal(gm.state.actors[C].gear.find((g) => g.id === 'fvtt_bA7aClZ18EoKqMHt')!.active, true, 'the autopicker is switched on');
    assert.equal(lastLog(gm).i18n!.key, '🔓 {actor} opens the lock of {door}');
  });
  await test('the opened door can be opened by the player afterwards', async () => {
    assert.equal(await chris.send('maps/toggleDoor', { mapId, doorId: keyDoor }), 'open');
    await chris.send('maps/toggleDoor', { mapId, doorId: keyDoor });
  });
  await test('in combat: the hits build up over several uses, each a Complex Action; the player does not see the progress', async () => {
    await gm.send('maps/setDoor', { mapId, doorId: keyDoor, state: 'locked' });
    await gm.send('combat/start', { includeMapTokens: false, force: true });
    await gm.send('combat/add', { actorIds: [C] });
    await settle();
    const entry = gm.state.combat.entries.find((e) => e.actorId === C)!;
    await gm.send('combat/setScore', { entryId: entry.id, score: 10 });
    await dice([[5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]]); // one hit per roll
    const r1 = await lockUp(mapId, keyDoor, 'pick');
    await settle();
    assert.equal(r1.spent?.type, 'complex');
    assert.deepEqual([r1.result.success, r1.result.hits, r1.result.rolls], [false, 1, 1]);
    assert.deepEqual(lockOf(mapId, keyDoor).lock!.progress, { actorId: C, step: 'pick', hits: 1, rolls: 1 });
    assert.equal(chris.state.maps[mapId].doors.find((d) => d.id === keyDoor)!.lock!.progress, undefined, 'progress hidden');
    const r2 = await lockUp(mapId, keyDoor, 'pick');
    assert.equal(r2.roll!.pool, 14, '−1 die for the second roll');
    await lockUp(mapId, keyDoor, 'pick');
    const r4 = await lockUp(mapId, keyDoor, 'pick');
    await settle();
    assert.deepEqual([r4.result.success, r4.result.hits, r4.result.opened], [true, 4, true]);
    assert.equal(lockOf(mapId, keyDoor).lock!.progress, undefined);
    const spent = gm.state.combat.entries.find((e) => e.id === entry.id)!.spent || [];
    assert.ok(spent.filter((s) => s.type === 'complex').length >= 4, 'four Complex Actions recorded');
    await gm.send('combat/end', {}).catch(() => gm.send('combat/stop', {}));
  });
  await test('keypad maglock: the case comes off, the anti-tamper roll fails → alarm (GM-only log)', async () => {
    await dice([[5], [5], [2]]); // case: 5 + 5 hits (limit 5) ≥ 6; anti-tamper: no hit
    const r = await lockUp(mapId, keypadDoor, 'case');
    await settle();
    assert.equal(r.result.success, true);
    assert.equal(r.result.caseOpen, true);
    assert.equal(r.result.turns, 2);
    assert.equal(r.result.antiTamper, undefined, 'the player does not learn about the alarm');
    const l = lockOf(mapId, keypadDoor).lock!;
    assert.deepEqual([l.caseOpen, l.alarm], [true, true]);
    assert.equal(lockOf(mapId, keypadDoor).state, 'locked', 'still locked');
    const alarm = (gm.state.log as LogEntry[]).find((e) => e.i18n?.key === '🚨 {actor} trips the anti-tamper alarm of {door}')!;
    assert.equal(alarm.gmOnly, true);
    assert.ok(!(chris.state.log as LogEntry[]).some((e) => e.id === alarm.id), 'players do not see it');
    assert.deepEqual(chris.state.maps[mapId].doors.find((d) => d.id === keypadDoor)!.lock, { kind: 'keypad', caseOpen: true });
    await gm.send('maps/setDoor', { mapId, doorId: keypadDoor, resetAlarm: true });
    await settle();
    assert.equal(lockOf(mapId, keypadDoor).lock!.alarm, undefined, 'the GM resets the alarm');
  });
  await test('keypad maglock: a sequencer given by the GM opens it (opposed, the maglock roll GM-only)', async () => {
    await gm.send('actor/addItem', { actorId: C, list: 'gear', item: { name: 'Sequencer', catalogId: LOCK_GEAR.sequencer, category: 'Breaking and Entering Gear', rating: 4, qty: 1 } });
    await dice([[5], [2]]);
    const r = await lockUp(mapId, keypadDoor, 'sequence');
    await settle();
    assert.equal(r.result.opened, true);
    assert.equal(r.roll!.pool, 5, 'Rating 4 + 1 wireless');
    assert.equal(lockOf(mapId, keypadDoor).state, 'closed');
    const maglock = (gm.state.log as LogEntry[]).filter((e) => e.roll?.labelI18n?.key === 'Maglock (Rating {n})').at(-1)!;
    assert.equal(maglock.gmOnly, true);
  });
  await test('cardreader: a passkey works without opening the case', async () => {
    await gm.send('actor/addItem', { actorId: C, list: 'gear', item: { name: 'Maglock Passkey', catalogId: LOCK_GEAR.passkey, category: 'Breaking and Entering Gear', rating: 3, qty: 1 } });
    await dice([[5], [2]]);
    const r = await lockUp(mapId, cardDoor, 'passkey');
    assert.equal(r.result.opened, true);
    assert.equal(r.roll!.pool, 4, 'Rating 3 + 1 wireless');
  });
  await test('Keycard Copier: forge a keycard (Tool Kit, Hardware + LOG (2)), then use it on a cardreader (Rating × 2)', async () => {
    const copier = await gm.send<string>('actor/addItem', { actorId: C, list: 'gear', item: { name: 'Keycard Copier', catalogId: LOCK_GEAR.copier, category: 'Breaking and Entering Gear', rating: 4, qty: 1 } });
    await rejects(chris.send('gear/use', { actorId: C, gearId: copier, actionId: 'forgeKeycard' }), /Tool Kit/);
    await gm.send('actor/addItem', { actorId: C, list: 'gear', item: { name: 'Tool Kit', catalogId: LOCK_GEAR.toolKit, category: 'Tools', choice: 'Hardware', qty: 1 } });
    await gm.send('actor/addItem', { actorId: C, list: 'skills', item: { id: 'hardware', rating: 2 } });
    await dice([[5]]);
    const r = await chris.send<{ result: { forged: boolean; gearId: string; rating: number } }>('gear/use', { actorId: C, gearId: copier, actionId: 'forgeKeycard' });
    await settle();
    assert.equal(r.result.forged, true);
    const card = gm.state.actors[C].gear.find((g) => g.id === r.result.gearId)!;
    assert.deepEqual([card.name, card.rating], ['Forged keycard (Rating 4)', 4]);
    await gm.send('maps/setDoor', { mapId, doorId: cardDoor, state: 'locked' });
    await dice([[5], [2]]);
    const u = await lockUp(mapId, cardDoor, 'passkey', { gearId: card.id });
    assert.equal(u.result.opened, true);
    assert.equal(u.roll!.pool, 8, 'forged keycard Rating 4 × 2');
    await dice([]);
  });
} finally {
  lockSrv.stop();
}

// ---------------------------------------------------------------------------
// Drugs, slap patches, syringes, timed effects (#60): pure rules, then a server on port 3461 with SR_GEAR_TEST=1 (loaded dice,
// gear/testTime moves the clock of the timed effects).
console.log('Pure drug rules');
await test('durations of shared/drugs.ts (SR5 pp. 411-412)', () => {
  const H = 3600 * 1000;
  assert.equal(DRUG_BY_ID.cram.duration(7, Math.random).ms, 5 * H, 'Cram: (12 − BOD 7) hours');
  assert.equal(DRUG_BY_ID.bliss.duration(7, Math.random).ms, 1 * H, 'Bliss: (6 − BOD) hours, minimum 1');
  assert.equal(DRUG_BY_ID.novacoke.duration(3, Math.random).ms, 7 * H);
  assert.equal(DRUG_BY_ID.jazz.duration(4, () => 0.5).ms, 40 * 60 * 1000, 'Jazz: 10 × 1D6 minutes (a 4)');
  assert.deepEqual(DRUG_BY_ID.longHaul.duration(4, Math.random), { days: 4 });
  assert.equal(DRUG_BY_ID.cram.speedMs, 10 * 60 * 1000);
  assert.equal(DRUG_BY_ID.nitro.speedMs, 3000, '1 Combat Turn');
  assert.equal(DRUG_BY_ID.jazz.speedMs, 0, 'immediate');
  assert.equal(drugDefOf({ name: 'Psyché' })?.id, 'psyche');
  assert.equal(drugDefOf({ name: 'Long cours' })?.id, 'longHaul');
  assert.equal(gearUseDef({ catalogId: '8dc829b9-8b94-4510-ab1a-2305cbad69c9' })?.key, 'drug:cram');
  assert.equal(gearUseDef({ name: 'Patch antidote' })?.key, 'antidotePatch');
  assert.equal(gearUseDef({ name: 'Slap Patch, Stim Patch' })?.key, 'stimPatch');
  assert.deepEqual(gearActions({ name: 'Seringue jetable' })?.actions.map((a) => a.id), ['load', 'inject']);
  assert.equal(addictionOf('kamikaze')?.rating, 9);
  assert.equal(addictionOf('deepweed'), null);
  assert.deepEqual(resolveMods([{ type: 'attribute', target: 'CHA', value: 0, setTo: 1 }], () => 4), [{ type: 'attribute', target: 'CHA', value: -3 }]);
  assert.deepEqual(effectTime({ until: { paused: 9000 } }, 0, 0), { kind: 'paused', ms: 9000 });
  assert.deepEqual(effectTime({ until: { day: 5 } }, 0, 3), { kind: 'days', days: 2 });
});
await test('collectModifiers: a baked effect bonus is not counted twice; its other modifiers apply', () => {
  const now = Date.now();
  const eff = { id: 'e1', kind: 'drug', defId: 'cram', name: { en: 'Cram', fr: 'Cram' }, source: 'SR5', page: 411, phase: 'active', until: { ts: now + 60000 }, duration: { ms: 60000 }, ts: now,
    effects: [{ type: 'attribute', target: 'REA', value: 1 }, { type: 'initiativeDice', value: 1 }, { type: 'limit', target: 'physical', value: 1 }], bonus: { attributes: { REA: 1 }, initiativeDice: 1 } };
  const actor = { attributes: { BOD: 3, AGI: 3, REA: 3, STR: 3, WIL: 3, LOG: 3, INT: 3, CHA: 3, EDG: 2, ESS: 6 }, augmented: { REA: 1 }, initiative: { dice: 2, bonus: 0 }, effects: [eff] } as unknown as Actor;
  const mods = collectModifiers(actor, () => null);
  const rea = mods.find((m) => m.id === 'effects:e1:0')!;
  assert.equal(rea.baked, true, 'recorded on effect.bonus');
  assert.ok(!rea.unbaked);
  assert.equal(mods.find((m) => m.id === 'effects:e1:1')!.baked, true);
  assert.equal(mods.find((m) => m.id === 'effects:e1:2')!.value, 1, 'the limit counts');
  const dm = derivedWithModifiers(actor, mods);
  assert.equal(attr(actor, 'REA'), 4, 'REA 3 + 1 stored once');
  assert.equal(dm.limits.physical, derivedWithModifiers({ ...actor, effects: [] } as unknown as Actor, []).limits.physical + 1);
  // An onset effect does nothing yet.
  assert.equal(collectModifiers({ ...actor, effects: [{ ...eff, phase: 'onset' }] } as unknown as Actor, () => null).filter((m) => m.source.list === 'effects').length, 0);
});

console.log('Drugs and patches (server)');
const drugSrv = await startServer({ port: DRUG_PORT, env: { SR_GEAR_TEST: '1' } });
try {
  const gm = await client(drugSrv.url, await login(drugSrv.url, { role: 'gm', password: 'lazarus' }));
  const ank = await client(drugSrv.url, await login(drugSrv.url, { role: 'player', name: 'Testeur A', characterId: 'pc_anklay' }));
  const chris = await client(drugSrv.url, await login(drugSrv.url, { role: 'player', name: 'Testeur C', characterId: 'pc_christopher' }));
  const A = 'pc_anklay', C = 'pc_christopher';
  const MIN = 60 * 1000;
  const dice = (rolls: number[][]) => gm.send('gear/testDice', { rolls });
  const time = async (ms: number) => { await gm.send('gear/testTime', { ms }); await settle(); };
  const actor = (id: string) => gm.state.actors[id];
  const effectsOf = (id: string) => actor(id).effects || [];
  const gear = (id: string, gid: string) => actor(id).gear.find((g) => g.id === gid)!;
  const add = (actorId: string, item: Record<string, unknown>) => gm.send<string>('actor/addItem', { actorId, list: 'gear', item: { qty: 1, ...item } });
  type UseReply = { result: Record<string, unknown> & { message?: { t: string } }; roll?: { pool: number } };
  const use = (c: typeof gm, actorId: string, gearId: string, actionId: string, extra: Record<string, unknown> = {}) => c.send<UseReply>('gear/use', { actorId, gearId, actionId, ...extra });
  const CRAM = 'fvtt_CN48rSwPzj1eAKmC', KAMIKAZE = 'fvtt_JyCmstkCy3Y6I0Lb';

  await gm.send('actor/heal', { actorId: A, type: 'all' });
  await settle();
  const rea0 = Number(actor(A).augmented?.REA) || 0;
  const dice0 = actor(A).initiative!.dice;

  await test('Ank’Lay takes Cram: qty 5 → 4, onset 10 min, then REA +1 and +1 initiative die baked', async () => {
    const r = await use(ank, A, CRAM, 'take');
    await settle();
    assert.equal(gear(A, CRAM).qty, 4);
    assert.equal(r.result.phase, 'onset');
    const e = effectsOf(A).find((x) => x.defId === 'cram')!;
    assert.equal(e.phase, 'onset');
    assert.equal(e.duration.ms, 5 * 3600 * 1000, '(12 − BOD 7) hours');
    assert.equal(Number(actor(A).augmented?.REA) || 0, rea0, 'nothing before the Speed');
    await time(10 * MIN + 1000);
    const e2 = effectsOf(A).find((x) => x.defId === 'cram')!;
    assert.equal(e2.phase, 'active');
    assert.equal(actor(A).augmented!.REA, rea0 + 1);
    assert.equal(actor(A).initiative!.dice, dice0 + 1);
    assert.deepEqual(e2.bonus, { attributes: { REA: 1 }, initiativeDice: 1 });
  });
  await test('a second dose: refused for a player, the addiction reminder is GM-only', async () => {
    await rejects(use(ank, A, CRAM, 'take'), /already running/);
    const rem = (gm.state.log as LogEntry[]).filter((e) => /Addiction \{rating\}/.test(e.i18n?.key || '')).at(-1)!;
    assert.equal(rem.gmOnly, true);
    assert.equal((rem.i18n!.params as Record<string, unknown>).rating, 4);
    assert.ok(!(ank.state.log as LogEntry[]).some((e) => e.id === rem.id), 'players do not see it');
    assert.equal(actor(A).substanceUse?.cram?.doses, 1);
    assert.equal((ank.state.actors[A] as Actor).substanceUse, undefined, 'dose counts are the GM’s');
  });
  await test('training/advanceDays 1: the bonuses are gone and he has 6 Stun', async () => {
    await gm.send('training/advanceDays', { days: 1, recover: false });
    await settle();
    assert.equal(effectsOf(A).length, 0);
    assert.equal(Number(actor(A).augmented?.REA) || 0, rea0);
    assert.equal(actor(A).initiative!.dice, dice0);
    assert.equal(actor(A).condition.stun, 6);
  });
  await test('Jazz → Disoriented (−2 dice) for the same duration', async () => {
    await gm.send('actor/heal', { actorId: A, type: 'all' });
    const jazz = await add(A, { name: 'Jazz', catalogId: '929c4835-1754-4999-9215-9859e8ec5384', category: 'Drugs' });
    await dice([[3]]); // 30 minutes
    const r = await use(ank, A, jazz, 'take');
    await dice([]);
    await settle();
    assert.equal(r.result.phase, 'active', 'immediate');
    assert.equal(actor(A).initiative!.dice, Math.min(5, dice0 + 2));
    await time(30 * MIN + 1000);
    assert.equal(effectsOf(A).filter((e) => e.defId === 'jazz').length, 0);
    const crash = effectsOf(A).find((e) => e.defId === 'jazz:crash')!;
    assert.equal(crash.kind, 'crash');
    assert.deepEqual(crash.effects, [{ type: 'allTests', value: -2 }]);
    assert.equal(crash.duration.ms, 30 * MIN);
    assert.equal(actor(A).initiative!.dice, dice0, 'Jazz bonus taken off');
    await ank.send('gear/endEffect', { actorId: A, effectId: crash.id });
    await settle();
    assert.equal(effectsOf(A).length, 0);
  });
  await test('Kamikaze: the crash (REA −1, WIL −1, limits −2) and its 6 Stun; the GM ends it without crash', async () => {
    await gm.send('actor/heal', { actorId: A, type: 'all' });
    const str0 = Number(actor(A).augmented?.STR) || 0;
    await dice([[2]]); // 20 minutes
    await use(ank, A, KAMIKAZE, 'take');
    await dice([]);
    await settle();
    assert.equal(actor(A).augmented!.STR, str0 + 2);
    await time(20 * MIN + 1000);
    assert.equal(Number(actor(A).augmented?.STR) || 0, str0);
    const crash = effectsOf(A).find((e) => e.defId === 'kamikaze:crash')!;
    assert.ok(crash, 'crash started');
    assert.equal(actor(A).augmented!.REA, rea0 - 1);
    assert.equal(crash.effects.filter((m) => m.type === 'limit' && m.value === -2).length, 3);
    assert.equal(actor(A).condition.stun, 6, '6 Stun unresisted');
    await gm.send('gear/endEffect', { actorId: A, effectId: crash.id, crash: false });
    await settle();
    assert.equal(Number(actor(A).augmented?.REA) || 0, rea0);
    assert.equal(actor(A).condition.stun, 6, 'no more Stun');
  });
  await test('the pause: exactly 3 s off per Combat Turn while the fight runs, real time again after', async () => {
    const id = (await gm.send<{ effectId: string }>('gear/addEffect', { actorId: C, name: 'Test', minutes: 10, effects: [{ type: 'limit', target: 'mental', value: 1 }] })).effectId;
    await settle();
    const left = () => (effectsOf(C).find((e) => e.id === id)!.until as { paused?: number; ts?: number });
    await gm.send('combat/start', { includeMapTokens: false, force: true });
    await gm.send('combat/add', { actorIds: [C] });
    await settle();
    const p0 = left().paused!;
    assert.ok(p0 > 10 * MIN - 5000 && p0 <= 10 * MIN, `paused ${p0}`);
    await gm.send('combat/newTurn', {});
    await gm.send('combat/newTurn', {});
    await settle();
    assert.equal(left().paused, p0 - 6000);
    await gm.send('combat/end', {});
    await settle();
    const ts = left().ts!;
    assert.ok(Math.abs(ts - (Date.now() + p0 - 6000)) < 5000, 'runs again from now');
    await gm.send('gear/endEffect', { actorId: C, effectId: id });
  });
  await test('stim patch: −Rating Stun now, then Rating + 1 Stun unresisted', async () => {
    const stim = await add(C, { name: 'Slap Patch, Stim Patch', catalogId: '320bd9e3-e261-4a45-aa03-c740b6855e73', category: 'Biotech', rating: 3 });
    await gm.send('actor/heal', { actorId: C, type: 'all' });
    await gm.send('actor/damage', { actorId: C, amount: 5, type: 'S' });
    await settle();
    await use(chris, C, stim, 'apply');
    await settle();
    assert.equal(actor(C).condition.stun, 2);
    const e = effectsOf(C).find((x) => x.defId === 'stimPatch')!;
    assert.deepEqual([e.noRest, e.onEnd?.stun, e.duration.ms], [true, 4, 30 * MIN]);
    await time(30 * MIN + 1000);
    assert.equal(actor(C).condition.stun, 6);
    assert.equal(effectsOf(C).length, 0);
  });

  // A map with Christopher next to a hostile NPC.
  const mapId = await gm.send<string>('maps/create', { name: 'Patches', width: 10, height: 8 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/addToken', { mapId, token: { actorId: C, x: 2, y: 2 } });
  const npc = await gm.send<string>('actor/create', { type: 'npc', name: 'Ganger', disposition: 'hostile' });
  await gm.send('maps/addToken', { mapId, token: { actorId: npc, x: 3, y: 2, disposition: 'hostile' } });
  await settle();
  const atkOf = (id: string) => (gm.state.attacks.list || []).find((x) => x.id === id)!;

  await test('tranq patch on a hostile NPC: a touch attack, applied only on a hit', async () => {
    await gm.send('actor/heal', { actorId: C, type: 'all' });
    const tranq = await add(C, { name: 'Slap Patch, Tranq Patch', catalogId: '5e4f9fdf-cf51-4ea1-9de0-8ca4f33af8b1', category: 'Biotech', rating: 6, qty: 2 });
    await dice([[5]]);
    const miss = await use(chris, C, tranq, 'apply', { targetActorId: npc, mapId });
    await settle();
    assert.equal(miss.result.touch, true);
    assert.equal(gear(C, tranq).qty, 2, 'not used yet');
    const a1 = atkOf(String(miss.result.attackId));
    assert.deepEqual([a1.kind, a1.noDamage, a1.status, a1.onHit?.actionId], ['melee', true, 'defense', 'apply']);
    await gm.send('attack/resolve', { attackId: a1.id, outcome: 'missed' });
    await settle();
    assert.equal(gear(C, tranq).qty, 2, 'a miss uses nothing');
    assert.equal(actor(npc).condition.stun, 0);
    const hit = await use(chris, C, tranq, 'apply', { targetActorId: npc, mapId });
    await dice([[2]]); // the Body roll: no hit
    await gm.send('attack/resolve', { attackId: String(hit.result.attackId), outcome: 'damage', amount: 0 });
    await dice([]);
    await settle();
    assert.equal(gear(C, tranq).qty, 1, 'used on the hit');
    assert.equal(actor(npc).condition.stun, 6, 'Rating 6 − 0 hits');
  });
  await test('antidote patch 6: +6 dice on the toxin resistance; a syringe loaded with Narcoject → toxin attack', async () => {
    const antidote = 'fvtt_5BjRZXOmuJXxuymH';
    await gm.send('inventory/move', { actorId: C, list: 'gear', itemId: antidote, location: 'on' }); // stored in the Roadmaster
    await use(chris, C, antidote, 'apply');
    await settle();
    const e = effectsOf(C).find((x) => x.defId === 'antidotePatch')!;
    assert.deepEqual(e.effects, [{ type: 'stat', target: 'toxinResist', value: 6 }]);
    const syringe = await add(C, { name: 'Disposable Syringe', catalogId: '6cf42a40-a0cf-4815-82b1-ca30adcbabad', category: 'Biotech', qty: 2 });
    const narco = await add(C, { name: 'Narcoject', catalogId: '875bf273-1a0d-4a42-80ab-6547d7a1235a', category: 'Toxins' });
    await rejects(use(chris, C, syringe, 'inject'), /not loaded/);
    await use(chris, C, syringe, 'load', { options: { sourceGearId: narco } });
    await settle();
    assert.equal(gear(C, narco).qty, 0);
    assert.equal(gear(C, syringe).loaded?.name, 'Narcoject');
    const r = await use(chris, C, syringe, 'inject');
    await settle();
    assert.equal(gear(C, syringe).qty, 1);
    assert.equal(gear(C, syringe).loaded, undefined);
    const atk = atkOf(String(r.result.attackId));
    assert.deepEqual([atk.kind, atk.toxinId, atk.status, atk.dv], ['toxin', 'narcoject', 'soak', 15]);
    const soak = await chris.send<{ roll: { pool: number } }>('attack/soak', { attackId: atk.id });
    assert.equal(soak.roll.pool, 2 + 3 + 6, 'BOD 2 + WIL 3 + antidote 6');
  });
  await test('the GM’s custom effect bakes its attribute; players cannot add one', async () => {
    const agi0 = Number(actor(C).augmented?.AGI) || 0;
    await rejects(chris.send('gear/addEffect', { actorId: C, name: 'X', minutes: 5, effects: [{ type: 'allTests', value: 1 }] }), /GM/i);
    const { effectId } = await gm.send<{ effectId: string }>('gear/addEffect', { actorId: C, name: 'Chrome Flesh drug', minutes: 30, effects: [{ type: 'attribute', target: 'agi', value: 1 }, { type: 'limit', target: 'Physical', value: 2 }], onEndStun: 2 });
    await settle();
    const e = effectsOf(C).find((x) => x.id === effectId)!;
    assert.deepEqual(e.effects, [{ type: 'attribute', target: 'AGI', value: 1 }, { type: 'limit', target: 'physical', value: 2 }]);
    assert.equal(actor(C).augmented!.AGI, agi0 + 1);
    await chris.send('gear/endEffect', { actorId: C, effectId });
    await settle();
    assert.equal(Number(actor(C).augmented?.AGI) || 0, agi0);
  });
  await test('Addiction test (GM): Jazz is both, two tests against threshold 3', async () => {
    await dice([[1]]);
    const r = await gm.send<{ tests: Array<{ kind: string; passed: boolean; threshold: number }>; failed: boolean }>('gear/addictionTest', { actorId: A, defId: 'jazz' });
    await dice([]);
    await settle();
    assert.deepEqual(r.tests.map((x) => x.kind), ['psychological', 'physiological']);
    assert.equal(r.failed, true);
    assert.match((gm.state.log as LogEntry[]).at(-1)!.i18n!.key, /fails the Addiction test/);
  });
} finally {
  drugSrv.stop();
}

console.log(failures ? `\n${failures} failure(s)` : '\nAll gear tests passed');
process.exit(failures ? 1 : 0);
