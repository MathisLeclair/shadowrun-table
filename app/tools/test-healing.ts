// Healing and recovery: node tools/test-healing.ts  (port 3466 or SR_TEST_PORT, exit code ≠ 0 on failure)
// 1) Pure: shared/healing.ts (Healing Modifiers lines, First Aid boxes, refusals, Essence, recovery plan with fixed dice).
// 2) Server (34-heal, loaded dice through heal/testDice and magic/testDice): First Aid, Medicine, stabilization, bleeding out,
//    natural recovery (training/advanceDays, heal/rest), Heal spell, actor/heal.
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import {
  healingLines, firstAidBoxes, implantPenalty, essenceSpellModifier, firstAidRefusal, medicineRefusal, stabilizeRefusal, recoveryPlan, bleedInterval,
  isBleedingOut,
} from '../shared/healing.ts';
import { gearActions } from '../shared/gear-actions.ts';
import type { LogEntry } from '../shared/types.ts';

const PORT = Number(process.env.SR_TEST_PORT) || 3466;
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
  throw new Error(`expected rejection ${re}`);
};
/** Dice that roll the given faces in order (cycled). */
const faces = (...f: number[]) => {
  let i = 0;
  return () => (f[i++ % f.length] - 0.5) / 6;
};

// ---------------------------------------------------------------------------
console.log('Pure rules');
await test('healingLines: conditions, supplies, remote, uncooperative, Awakened, implants', () => {
  assert.deepEqual(healingLines({ conditions: 'good', supplies: 'kit' }), []);
  const all = healingLines({ conditions: 'terrible', supplies: 'none', remote: true, uncooperative: true, patient: { MAG: 3, ESS: 1.9 } });
  assert.deepEqual(all.map((l) => l.value), [-4, -3, -2, -2, -2, -2]);
  assert.equal(healingLines({ supplies: 'improvised' }).find((l) => l.label === 'improvised supplies')?.value, -1);
  assert.equal(healingLines({ patient: { RES: 2 } }).some((l) => l.value === -2 && /Emerged/.test(l.label)), true);
  assert.equal(implantPenalty(5.65), 0);
  assert.equal(implantPenalty(4), -1);
  assert.equal(implantPenalty(1), -2);
});
await test('firstAidBoxes: net hits, halved through full-body armor, at most the rating and the damage', () => {
  assert.equal(firstAidBoxes(5, { skill: 6 }), 5);
  assert.equal(firstAidBoxes(8, { skill: 6 }), 6);
  assert.equal(firstAidBoxes(5, { skill: 6, fullBodyArmor: true }), 3);
  assert.equal(firstAidBoxes(5, { skill: 6, damage: 2 }), 2);
  assert.equal(firstAidBoxes(0, { skill: 6 }), 0);
});
await test('refusals and Essence spell modifier', () => {
  assert.equal(firstAidRefusal(undefined), null);
  assert.match(String(firstAidRefusal({ set: 1, day: 0, firstAid: true })), /already/);
  assert.match(String(firstAidRefusal({ set: 1, day: 0, magicHeal: true })), /magic/);
  assert.match(String(firstAidRefusal({ set: 1, day: 0 }, { daysNow: 2 })), /hour/);
  assert.equal(firstAidRefusal({ set: 1, day: 0 }, { daysNow: 2, force: true }), null);
  assert.match(String(firstAidRefusal(undefined, { bleeding: true })), /stabilize/);
  assert.match(String(medicineRefusal(undefined, { inCombat: true })), /combat/);
  assert.match(String(stabilizeRefusal({ overflow: 0 }, undefined)), /Not bleeding/);
  assert.equal(stabilizeRefusal({ overflow: 1 }, undefined), null);
  assert.equal(isBleedingOut({ overflow: 1 }, { set: 1, day: 0, stabilized: true }), false);
  assert.equal(essenceSpellModifier(6), 0);
  assert.equal(essenceSpellModifier(4.2), -1);
  assert.equal(essenceSpellModifier(1), -5);
  assert.equal(bleedInterval(4), 80);
});
await test('medkit rows have First Aid, Stabilize, Medicine (Medicine not in combat)', () => {
  const ids = gearActions({ catalogId: 'ae9c37df-6d82-44c1-aa21-6c87e45e2dc1' })?.actions.map((a) => a.id);
  assert.deepEqual(ids, ['firstAid', 'stabilize', 'medicine']);
  assert.equal(gearActions({ name: 'Savior Medkit' })?.actions.find((a) => a.id === 'medicine')?.inCombat, false);
});
await test('recoveryPlan: Stun first with −1 die per roll, then Physical (overflow first), no −1 per roll', () => {
  const monitors = { stun: 10, physical: 10, overflowMax: 4 };
  const r = recoveryPlan({ days: 3, bod: 4, wil: 3, tracks: { stun: 9, physical: 3, overflow: 1 }, monitors }, faces(5, 2, 2, 2));
  // Day 1: Stun, pools 7, 6, 5… (one hit in four dice).
  assert.deepEqual(r.rolls.filter((x) => x.day === 1).slice(0, 3).map((x) => x.pool), [7, 6, 5]);
  assert.equal(r.tracks.stun, 0);
  const phys = r.rolls.filter((x) => x.track === 'P');
  assert.ok(phys.length >= 1 && phys.every((x) => x.pool === 8), 'BOD × 2 every day');
  assert.equal(r.tracks.overflow, 0, 'overflow healed first');
});
await test('recoveryPlan: a glitch costs a day, a critical glitch adds 1D3', () => {
  const monitors = { stun: 10, physical: 10, overflowMax: 4 };
  const g = recoveryPlan({ days: 3, bod: 2, wil: 3, tracks: { stun: 0, physical: 5, overflow: 0 }, monitors }, faces(1, 1, 1, 5));
  assert.equal(g.skipped, 1);
  assert.equal(g.rolls.length, 2);
  assert.equal(g.tracks.physical, 3);
  const c = recoveryPlan({ days: 1, bod: 2, wil: 3, tracks: { stun: 0, physical: 5, overflow: 0 }, monitors }, faces(1));
  assert.equal(c.damage, 1, 'face 1 → 1D3 = 1');
  assert.equal(c.tracks.physical, 6);
  assert.equal(c.skipDays, 1);
});

// ---------------------------------------------------------------------------
console.log('Server');
const srv = await startServer({ port: PORT, env: { SR_HEAL_TEST: '1', SR_MAGIC_TEST: '1' } });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  // Connection ladder (Off → On → AR → VR): characters start « On », wireless bonuses need AR.
  for (const id of ['pc_christopher', 'pc_jane', 'pc_anklay', 'pc_bricks', 'pc_anthony']) await gm.send('matrix/connect', { actorId: id, mode: 'ar' }).catch(() => {});
  const chris = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur C', characterId: 'pc_christopher' }));
  const MEDKIT = 'fvtt_fXtpSoscE7aSbnS8'; // Christopher's Médikit R6
  const dice = (...f: number[]) => gm.send('heal/testDice', { faces: f });
  const jane = () => gm.state.actors.pc_jane;
  const medkit = () => gm.state.actors.pc_christopher.gear.find((g) => g.id === MEDKIT)!;
  const damage = async (actorId: string, amount: number, type = 'P') => {
    await gm.send('actor/damage', { actorId, amount, type });
    await settle();
  };
  const firstAid = (extra: Record<string, unknown> = {}) => chris.send<{ result: { boxes: number; hits: number; net: number } }>('heal/firstAid', { actorId: 'pc_christopher', targetActorId: 'pc_jane', gearId: MEDKIT, ...extra });
  const lastRoll = () => (gm.state.log as LogEntry[]).filter((e) => e.kind === 'roll').at(-1)!;
  // Christopher's and Jane's tokens next to each other when both are on the shown map (touch).
  const map = gm.state.maps[gm.state.scene.activeMapId!];
  const tc = map?.tokens.find((x) => x.actorId === 'pc_christopher' && !x.vehicleId);
  const tj = map?.tokens.find((x) => x.actorId === 'pc_jane' && !x.vehicleId);
  if (map && tc && tj) await gm.send('maps/moveToken', { mapId: map.id, tokenId: tj.id, x: tc.x + 1, y: tc.y, ignoreWalls: true });
  await settle();

  await test('Christopher (First Aid 6, medkit 6) treats Jane’s 5P: threshold 2, net hits heal, uses 6 → 5', async () => {
    await damage('pc_jane', 5);
    await dice(5, 5, 2, 2, 2); // pool 10 (First Aid 6 + LOG 2 + medkit 6 − poor 2 − Awakened 2): 4 hits
    const r = await firstAid();
    await settle();
    assert.equal(r.result.hits, 4);
    assert.equal(r.result.net, 2);
    assert.equal(r.result.boxes, 2);
    assert.equal(jane().condition.physical, 3);
    assert.equal(medkit().uses, 5);
    assert.equal(medkit().active, true, 'the medkit used is switched on');
    assert.match(String(lastRoll().roll!.breakdown), /Awakened \/ Emerged −2/);
    assert.equal(jane().treatment?.firstAid, true);
  });
  await test('a second First Aid on the same wounds is refused (nothing taken)', async () => {
    await rejects(firstAid(), /already/);
    await settle();
    assert.equal(medkit().uses, 5);
  });
  await test('after new damage First Aid is allowed again', async () => {
    await damage('pc_jane', 1);
    assert.ok(!jane().treatment?.firstAid, 'new wound set');
    await dice(5);
    const r = await firstAid();
    await settle();
    assert.equal(r.result.boxes, 4, 'all the damage there is');
    assert.equal(jane().condition.physical, 0);
    assert.equal(jane().treatment, undefined, 'record gone once healed');
  });
  await test('the cap is the First Aid rating; full-body armor halves the boxes', async () => {
    await damage('pc_jane', 8);
    await dice(5);
    let r = await firstAid();
    assert.equal(r.result.boxes, 6, 'net 8 capped at First Aid 6');
    await damage('pc_jane', 6);
    await dice(5);
    r = await firstAid({ fullBodyArmor: true });
    await settle();
    assert.equal(r.result.boxes, 4, 'net 8 halved');
    assert.equal(jane().condition.physical, 4);
  });
  await test('an empty medkit gives the −3 line; no medkit → refused', async () => {
    await gm.send('actor/updateItem', { actorId: 'pc_christopher', list: 'gear', itemId: MEDKIT, patch: { uses: 0 } });
    await damage('pc_jane', 1);
    await dice(2);
    await firstAid();
    await settle();
    assert.match(String(lastRoll().roll!.breakdown), /no supplies −3/);
    await damage('pc_jane', 1);
    await rejects(chris.send('heal/firstAid', { actorId: 'pc_christopher', targetActorId: 'pc_jane' }), /medkit/);
    await gm.send('actor/updateItem', { actorId: 'pc_christopher', list: 'gear', itemId: MEDKIT, patch: { uses: 6 } });
  });
  await test('unattended: the wireless medkit runs First Aid alone, Rating × 2 [Rating], no skill, no remote penalty (SR5 p. 450)', async () => {
    await gm.send('actor/heal', { actorId: 'pc_jane', type: 'all' });
    await damage('pc_jane', 5);
    await dice(5); // pool 8 (medkit 6 × 2 − poor 2 − Awakened 2), every die a hit: 8, limit 6
    const r = await firstAid({ unattended: true, remote: true });
    await settle();
    const roll = lastRoll().roll!;
    assert.equal(roll.pool, 8);
    assert.match(String(roll.breakdown), /medkit 6 × 2/);
    assert.doesNotMatch(String(roll.breakdown), /First Aid|LOG|remote/i);
    assert.equal(r.result.hits, 6, 'limit = Rating 6');
    assert.equal(r.result.boxes, 4, 'net 4');
    assert.equal(jane().condition.physical, 1);
    assert.equal(medkit().uses, 5);
  });
  await test('unattended: an empty medkit cannot work alone (nothing taken)', async () => {
    await gm.send('actor/heal', { actorId: 'pc_jane', type: 'all' });
    await damage('pc_jane', 2);
    await gm.send('actor/updateItem', { actorId: 'pc_christopher', list: 'gear', itemId: MEDKIT, patch: { uses: 0 } });
    await rejects(firstAid({ unattended: true }), /empty/);
    await gm.send('actor/updateItem', { actorId: 'pc_christopher', list: 'gear', itemId: MEDKIT, patch: { uses: 6 } });
    await gm.send('actor/heal', { actorId: 'pc_jane', type: 'all' });
  });

  // A GM mage with the Heal spell (catalog id), dice loaded through magic/testDice.
  const mage = await gm.send<string>('actor/create', { type: 'npc', name: 'Doc Mage', attributes: { BOD: 3, AGI: 3, REA: 3, STR: 2, WIL: 5, LOG: 6, INT: 4, CHA: 3, EDG: 2, MAG: 6, ESS: 6 }, skills: [{ id: 'spellcasting', name: 'Spellcasting', attr: 'MAG', rating: 6 }] });
  await gm.send('magic/setTradition', { actorId: mage, tradition: 'Hermetic' });
  const healId = await gm.send<string>('actor/addItem', { actorId: mage, list: 'spells', item: { name: 'Heal', nameFr: 'Soins', catalogId: 'c09e8bb5-4bed-44f9-a41c-bed6a4deb871', category: 'Health', type: 'M', range: 'T', duration: 'P', drain: 'F-4' } });
  await gm.send('magic/testDice', { mode: 'caster' });
  const castHeal = (force = 2) => gm.send('magic/cast', { actorId: mage, spellId: healId, force, targetIds: ['pc_jane'], sustain: false });

  await test('First Aid after a Heal spell → refused; a second Heal → refused', async () => {
    await gm.send('actor/heal', { actorId: 'pc_jane', type: 'all' });
    await damage('pc_jane', 4);
    const before = jane().condition.physical;
    await castHeal(2);
    await settle();
    assert.equal(jane().condition.physical, before - 2, 'hits limited by Force 2');
    assert.equal(jane().treatment?.magicHeal, true);
    await rejects(firstAid(), /magic/);
    await rejects(castHeal(2), /already healed by magic/);
  });
  await test('Heal after First Aid → allowed', async () => {
    await damage('pc_jane', 1); // new set
    await dice(5, 2, 2, 2, 2);
    await firstAid();
    await settle();
    const before = jane().condition.physical;
    await castHeal(1);
    await settle();
    assert.equal(jane().condition.physical, before - 1);
  });
  await gm.send('actor/heal', { actorId: 'pc_jane', type: 'all' });

  await test('Medicine is refused in combat; its dice are added to the next recovery', async () => {
    await damage('pc_jane', 3);
    await gm.send('combat/start', { includeMapTokens: false, force: true });
    await gm.send('combat/add', { actorIds: ['pc_christopher'] });
    await settle();
    await rejects(chris.send('heal/medicine', { actorId: 'pc_christopher', targetActorId: 'pc_jane', gearId: MEDKIT }), /combat/);
    await gm.send('combat/end', {});
    await settle();
    await dice(5);
    const r = await chris.send<{ result: { dice: number } }>('heal/medicine', { actorId: 'pc_christopher', targetActorId: 'pc_jane', gearId: MEDKIT });
    await settle();
    assert.ok(r.result.dice > 0);
    assert.equal(jane().treatment?.medicine?.dice, r.result.dice);
    await rejects(chris.send('heal/medicine', { actorId: 'pc_christopher', targetActorId: 'pc_jane', gearId: MEDKIT }), /already/);
    await dice(2);
    const rest = await gm.send<{ rolls: Array<{ pool: number; track: string }> }>('heal/rest', { actorId: 'pc_jane', days: 1 });
    assert.equal(rest.rolls[0].track, 'P');
    assert.equal(rest.rolls[0].pool, 2 * 2 + r.result.dice, 'BOD 2 × 2 + medicine dice');
  });
  await gm.send('actor/heal', { actorId: 'pc_jane', type: 'all' });

  await test('stabilization: First Aid refused while bleeding; threshold 3, −2 on the second try', async () => {
    await damage('pc_jane', 11); // BOD 2: 9 Physical boxes, 2 overflow
    await settle();
    assert.equal(jane().condition.overflow, 2);
    await rejects(firstAid(), /stabilize first/);
    await dice(5, 5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2); // 2 hits
    let r = await chris.send<{ result: { stabilized: boolean } }>('heal/stabilize', { actorId: 'pc_christopher', targetActorId: 'pc_jane', gearId: MEDKIT, skill: 'first_aid' });
    assert.equal(r.result.stabilized, false);
    await dice(5);
    r = await chris.send('heal/stabilize', { actorId: 'pc_christopher', targetActorId: 'pc_jane', gearId: MEDKIT, skill: 'first_aid' });
    await settle();
    assert.equal(r.result.stabilized, true);
    assert.match(String(lastRoll().roll!.breakdown), /earlier attempts −2/);
    assert.equal(jane().treatment?.stabilized, true);
    await rejects(chris.send('heal/stabilize', { actorId: 'pc_christopher', targetActorId: 'pc_jane', gearId: MEDKIT }), /Already stabilized/);
  });
  await test('unattended stabilization: the medkit rolls 12 [6] alone, threshold 3', async () => {
    await gm.send('actor/heal', { actorId: 'pc_jane', type: 'all' });
    await damage('pc_jane', 11);
    await dice(5, 5, 5, 2);
    const r = await chris.send<{ result: { stabilized: boolean; hits: number } }>('heal/stabilize', { actorId: 'pc_christopher', targetActorId: 'pc_jane', gearId: MEDKIT, unattended: true });
    await settle();
    assert.equal(r.result.stabilized, true);
    assert.match(String(lastRoll().roll!.breakdown), /medkit 6 × 2/);
  });

  await test('bleeding out: BOD 4 → one box after 80 Combat Turns', async () => {
    await gm.send('actor/heal', { actorId: 'pc_bricks', type: 'all' });
    const pm = 8 + Math.ceil(4 / 2); // BOD 4
    await damage('pc_bricks', pm + 1);
    assert.equal(gm.state.actors.pc_bricks.condition.overflow, 1);
    await gm.send('combat/start', { includeMapTokens: false, force: true });
    await gm.send('combat/add', { actorIds: ['pc_bricks'] });
    for (let i = 0; i < 79; i++) await gm.send('combat/newTurn', {});
    await settle();
    assert.equal(gm.state.actors.pc_bricks.condition.overflow, 1, 'not yet after 79');
    await gm.send('combat/newTurn', {});
    await settle();
    assert.equal(gm.state.actors.pc_bricks.condition.overflow, 2, 'one box after 80');
    await gm.send('combat/end', {});
  });

  await test('training/advanceDays 3: Stun first, one log entry per actor; a bleeding patient does not heal (retired PCs rest out of play)', async () => {
    await gm.send('actor/heal', { actorId: 'pc_anthony', type: 'all' });
    await damage('pc_anthony', 4, 'S');
    await damage('pc_anthony', 2, 'P');
    const days = gm.state.training.daysElapsed;
    const mark = (gm.state.log as LogEntry[]).length;
    const bricksBefore = { ...gm.state.actors.pc_bricks.condition };
    await dice(5);
    await gm.send('training/advanceDays', { days: 3 });
    await settle();
    assert.equal(gm.state.training.daysElapsed, days + 3);
    const ant = gm.state.actors.pc_anthony.condition;
    assert.deepEqual([ant.stun, ant.physical], [0, 0]);
    const fresh = (gm.state.log as LogEntry[]).slice(mark);
    const entries = fresh.filter((e) => e.heal?.actorId === 'pc_anthony');
    assert.equal(entries.length, 1, 'one entry per actor');
    assert.equal(entries[0].heal!.rolls[0].track, 'S', 'Stun first');
    assert.deepEqual([entries[0].heal!.stun, entries[0].heal!.physical], [4, 2]);
    assert.deepEqual(gm.state.actors.pc_bricks.condition, bricksBefore, 'bleeding, not stabilized: no healing');
    assert.ok(fresh.some((e) => e.author === 'Bricks' && /bleeding out/.test(e.i18n?.key || '')), 'reminder');
  });
  await test('a glitch loses a day (loaded dice); heal/rest does not move the calendar', async () => {
    await gm.send('actor/heal', { actorId: 'pc_jane', type: 'all' });
    await damage('pc_jane', 5);
    const days = gm.state.training.daysElapsed;
    await dice(1, 1, 1, 5); // pool 4: glitch with 1 hit
    const r = await gm.send<{ physical: number; skipped: number; rolls: unknown[] }>('heal/rest', { actorId: 'pc_jane', days: 3 });
    await settle();
    assert.equal(r.skipped, 1);
    assert.equal(r.rolls.length, 2);
    assert.equal(r.physical, 2);
    assert.equal(gm.state.training.daysElapsed, days);
    assert.equal(jane().treatment?.skipDays, 1);
  });
  await test('actor/heal still works (owner or GM), with a log line', async () => {
    await gm.send('actor/heal', { actorId: 'pc_christopher', type: 'all' });
    await damage('pc_christopher', 2, 'S');
    await chris.send('actor/heal', { actorId: 'pc_christopher', amount: 1, type: 'S' });
    await settle();
    assert.equal(gm.state.actors.pc_christopher.condition.stun, 1);
    assert.match(String((gm.state.log as LogEntry[]).at(-1)!.i18n?.key), /heals/);
  });
  await test('players do not see another PC’s treatment', async () => {
    assert.ok(jane().treatment, 'the GM sees it');
    assert.equal((chris.state.actors.pc_jane as { treatment?: unknown }).treatment, undefined);
  });
} finally {
  srv.stop();
}

console.log(failures ? `\n${failures} failure(s)` : '\nAll healing tests passed');
process.exit(failures ? 1 : 0);
