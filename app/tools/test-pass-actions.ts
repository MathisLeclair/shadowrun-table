// Actions of the initiative pass menu and what they change in the game: interrupts (Full Defense, prepaid Dodge) in the defense
// tests, prone, Sprint, and the actions played elsewhere that the counter records (spells, astral, readying a weapon, jumping in).
// Run: node tools/test-pass-actions.ts   (port 3719 or SR_TEST_PORT, exit code != 0 on failure)
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { bestActiveDefense, defenseLines, fullDefenseChoices, proneSituation } from '../shared/combat.ts';
import { maxSprints, sprintPerHit } from '../shared/running.ts';
import { derive } from '../shared/sr5.ts';
import type { Actor, ActorLike } from '../shared/types.ts';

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
const rejects = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, (e: Error) => re.test(e.message) || assert.fail(`got: ${e.message}`));

console.log('Pure rules');
const body = { attributes: { AGI: 4, WIL: 5 }, skills: [{ id: 'gymnastics', rating: 3 }, { id: 'unarmed_combat', rating: 6 }], weapons: [] } as unknown as ActorLike;
await test('a prepaid Dodge costs nothing, Full Defense still does; sprinting replaces running', () => {
  const paid = defenseLines(body, { kind: 'ranged' }, { options: ['dodge'], prepaid: 1 });
  assert.deepEqual([paid.ini, paid.paid, paid.usedPrepaid], [0, [], true]);
  const both = defenseLines(body, { kind: 'ranged' }, { options: ['dodge', 'full'], prepaid: 1 });
  assert.deepEqual([both.ini, both.paid, both.usedPrepaid], [10, ['full'], true]);
  assert.equal(defenseLines(body, { kind: 'ranged' }, { options: ['dodge'] }).ini, 5);
  assert.equal(defenseLines(body, { kind: 'ranged' }, { prepaid: 1 }).usedPrepaid, false, 'kept when no active defense is ticked');
  assert.deepEqual(defenseLines(body, { kind: 'ranged' }, { situations: ['running', 'sprinting'] }).lines.map((l) => l.value), [4]);
});
await test('best active defense, prone range, sprint limits', () => {
  assert.equal(bestActiveDefense(body, false).id, 'dodge');
  assert.equal(bestActiveDefense(body, true).id, 'block');
  assert.equal(proneSituation('melee', ['à terre'], null), true);
  assert.equal(proneSituation('ranged', ['à terre'], 5), true);
  assert.equal(proneSituation('ranged', ['à terre'], 6), false);
  assert.equal(proneSituation('melee', [], 1), false);
  assert.deepEqual([0, 1, 3, 4, 6].map(maxSprints), [1, 1, 1, 2, 3]);
  assert.deepEqual(['Humain', 'Ork', 'Nain', 'Dwarf', 'Troll'].map(sprintPerHit), [2, 2, 1, 1, 1]);
});

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3719, env: { SR_ATTACK_TEST: '1' } });
try {
  console.log('In a fight');
  const PC = 'pc_anthony';
  const MAGE = 'pc_jane';
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur', characterId: PC }));
  const mapId = await gm.send<string>('maps/create', { name: 'Test actions', width: 80, height: 20 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/addToken', { mapId, token: { actorId: PC, x: 5, y: 5 } });
  await gm.send('maps/addToken', { mapId, token: { actorId: MAGE, x: 5, y: 12 } });
  await gm.send('bestiary/spawn', { templateId: 'tpl_agc_cleaner', mapId, x: 7, y: 5 });
  await settle();
  const tokOf = (id: string) => gm.state.maps[mapId].tokens.find((t) => t.actorId === id && !t.vehicleId)!;
  const npcId = gm.state.maps[mapId].tokens.find((t) => t.actorId !== PC && t.actorId !== MAGE)!.actorId!;
  const entry = (id = PC) => gm.state.combat.entries.find((e) => e.actorId === id)!;
  const last = (id = PC) => entry(id).spent!.at(-1)!;
  const spend = async (actionId: string) => {
    await p1.send('combat/spend', { entryId: entry().id, actionId });
    await settle();
  };
  const interrupt = async (kind: string) => {
    await p1.send('combat/interrupt', { entryId: entry().id, interrupt: kind });
    await settle();
  };
  const undo = async (id = PC) => {
    await p1.send('combat/unspend', { entryId: entry(id).id, actionId: last(id).id });
    await settle();
  };
  const newTurn = async () => {
    await gm.send('combat/newTurn', {});
    await gm.send('combat/rollAll', {});
    await settle();
    for (const e of gm.state.combat.entries) await gm.send('combat/setScore', { entryId: e.id, score: 30 });
    await settle();
  };
  /** The NPC shoots at the PC: the attack's id, waiting for the defense. */
  const shot = async () => {
    const w = (gm.state.actors[npcId] as Actor).weapons.find((x) => x.kind === 'ranged')!;
    await gm.send('weapon/reload', { actorId: npcId, weaponId: w.id, free: true }).catch(() => {});
    await gm.send('attack/testDice', { rolls: [[6]] });
    const r = await gm.send<{ attackId: string }>('attack/roll', { actorId: npcId, weaponId: w.id, skillId: w.skill, targetTokenId: tokOf(PC).id });
    return r.attackId;
  };
  type Defended = { roll: { breakdown: string } };
  const myTurn = () => p1.state.attacks.myTurn?.[PC];

  await gm.send('combat/start', {});
  await newTurn();

  await test('Full Defense from the menu: −10 once, its dice on every defense test of the turn (Anthony: Agile Defender)', async () => {
    const best = fullDefenseChoices(gm.state.actors[PC])[0];
    await interrupt('full-defense');
    assert.equal(entry().score, 20);
    assert.deepEqual(myTurn()?.boosts, [best.def.id], 'the player\'s defense prompt shows it');
    await rejects(p1.send('combat/interrupt', { entryId: entry().id, interrupt: 'full-defense' }), /already on full defense/);
    for (let i = 0; i < 2; i++) {
      const d = await p1.send<Defended>('attack/defend', { attackId: await shot(), options: [] });
      assert.match(d.roll.breakdown, new RegExp(`${best.def.name} \\+${best.value}`));
    }
    await settle();
    assert.equal(entry().score, 20, 'paid once');
    await rejects(p1.send('combat/unspend', { entryId: entry().id, actionId: entry().spent!.find((a) => a.actionId === 'full-defense')!.id }), /already used/);
    await newTurn();
    const d = await p1.send<Defended>('attack/defend', { attackId: await shot(), options: [] });
    assert.doesNotMatch(d.roll.breakdown, /Full defense|Defender/, 'over at the next Combat Turn');
  });
  await test('taken back before any defense: the initiative and the dice go', async () => {
    await newTurn();
    await interrupt('full-defense');
    await undo();
    assert.equal(entry().score, 30);
    assert.deepEqual(myTurn()?.boosts, []);
  });
  await test('a Dodge paid from the menu is used by the next dodge, not paid twice', async () => {
    await newTurn();
    await interrupt('active-defense');
    assert.equal(entry().score, 25);
    assert.equal(myTurn()?.prepaid, 1);
    await p1.send('attack/defend', { attackId: await shot(), options: ['dodge'] });
    await settle();
    assert.equal(entry().score, 25);
    assert.ok(!myTurn()?.prepaid);
    await p1.send('attack/defend', { attackId: await shot(), options: ['dodge'] });
    await settle();
    assert.equal(entry().score, 20, 'the second one is paid');
    await interrupt('intercept');
    assert.equal(entry().score, 15);
    assert.ok(!myTurn()?.prepaid, 'an interception is no defense');
  });
  await test('interrupts are the owner\'s or the GM\'s', async () => {
    await rejects(p1.send('combat/interrupt', { entryId: entry(npcId).id, interrupt: 'full-defense' }), /not your character/);
    await rejects(p1.send('combat/interrupt', { entryId: entry().id, interrupt: 'teleport' }), /Unknown action/);
  });
  await test('Drop Prone and Stand Up change the token; taken back, they undo it; prone counts in the automatic defense', async () => {
    await newTurn();
    const prone = () => (tokOf(PC).status || []).includes('à terre');
    await spend('drop-prone');
    assert.ok(prone());
    await undo();
    assert.ok(!prone());
    await spend('drop-prone');
    const id = await shot();
    await gm.send('attack/auto', { attackId: id });
    await settle();
    const roll = (gm.state.log as Array<{ roll?: { attackId?: string; defense?: boolean; breakdown?: string } }>).find((l) => l.roll?.attackId === id && l.roll.defense)?.roll;
    assert.match(roll?.breakdown || '', /Defender prone −2/);
    await gm.send('actor/update', { actorId: PC, patch: { condition: { physical: 0, stun: 0, overflow: 0 } } });
    await spend('stand-up');
    assert.ok(!prone());
    await undo();
    assert.ok(prone());
    await spend('stand-up');
  });
  await test('Sprint: rolled, metres added to the Run rate, limited per turn, cleared at the next one', async () => {
    await newTurn();
    const run = derive(gm.state.actors[PC] as Actor).movement.run;
    const mpc = gm.state.maps[mapId].metersPerCell || 1;
    const max = maxSprints(Number((gm.state.actors[PC] as Actor).skills.find((s) => s.id === 'running')?.rating) || 0);
    for (let i = 0; i < max; i++) await spend('sprint');
    assert.equal(entry().sprint?.tests, max);
    await rejects(p1.send('combat/spend', { entryId: entry().id, actionId: 'sprint' }), /cannot sprint again/);
    const bonus = entry().sprint!.meters;
    const roll = (gm.state.log as Array<{ roll?: { label?: string; hits: number } }>).filter((l) => l.roll?.label === 'Sprint').slice(0, max);
    assert.equal(bonus, roll.reduce((n, l) => n + l.roll!.hits, 0) * sprintPerHit((gm.state.actors[PC] as Actor).metatype));
    const far = Math.floor((run + bonus) / mpc);
    await rejects(p1.send('maps/moveToken', { mapId, tokenId: tokOf(PC).id, x: 5 + far + 1, y: 4 }), /Too far|Destination/);
    const def = await p1.send<{ breakdown: string }>('dice/roll', { actorId: PC, attr: 'REA', attr2: 'INT', test: 'defense' });
    assert.match(def.breakdown, /\+4/);
    await gm.send('combat/newTurn', {});
    await settle();
    assert.equal(entry().sprint, undefined);
  });
  await test('spells, astral perception, readying a weapon, jumping in are counted once; the player sees the label', async () => {
    await gm.send('magic/setTradition', { actorId: MAGE, tradition: 'Hermetic' });
    await gm.send('actor/addItem', { actorId: MAGE, list: 'skills', item: { id: 'spellcasting', name: 'Spellcasting', attr: 'MAG', rating: 5 } });
    await gm.send('actor/addItem', { actorId: MAGE, list: 'spells', item: { name: 'Manabolt', category: 'Combat', type: 'M', range: 'LOS', duration: 'I', drain: 'F-3' } });
    await newTurn();
    const spellId = (gm.state.actors[MAGE] as Actor).spells.at(-1)!.id;
    await gm.send('magic/cast', { actorId: MAGE, spellId, force: 1 });
    await settle();
    assert.deepEqual([last(MAGE).actionId, last(MAGE).type, last(MAGE).attack, last(MAGE).auto], ['cast-spell', 'complex', true, true]);
    assert.equal(entry(MAGE).spent!.length, 1);
    await newTurn();
    await gm.send('magic/cast', { actorId: MAGE, spellId, force: 1, reckless: true });
    await gm.send('magic/astral', { actorId: MAGE, mode: 'perceiving' });
    await gm.send('magic/astral', { actorId: MAGE, mode: 'perceiving' });
    await settle();
    assert.deepEqual(entry(MAGE).spent!.map((a) => a.actionId), ['reckless-spell', 'shift-perception']);

    const w = (gm.state.actors[PC] as Actor).weapons.find((x) => x.kind === 'ranged')!;
    await p1.send('actor/updateItem', { actorId: PC, list: 'weapons', itemId: w.id, patch: { equipped: false } });
    await settle();
    assert.equal(entry().spent!.length, 0, 'stowing is not counted');
    await p1.send('actor/updateItem', { actorId: PC, list: 'weapons', itemId: w.id, patch: { equipped: true } });
    await settle();
    assert.deepEqual([last().actionId, last().type], ['ready-weapon', 'simple']);

    await gm.send('actor/addItem', { actorId: PC, list: 'vehicles', item: { name: 'Test van', body: 10, pilot: 2, sensor: 2, speed: '3' } });
    await settle();
    const vehicleId = (gm.state.actors[PC] as Actor).vehicles.at(-1)!.id;
    for (let i = 0; i < 2; i++) await gm.send('vehicle/control', { actorId: PC, vehicleId, control: 'rigged' });
    await settle();
    assert.equal(entry().spent!.filter((a) => a.actionId === 'jump-in').length, 1);
  });
  gm.close();
  p1.close();
} catch (err) {
  failures++;
  console.error(err);
} finally {
  srv.stop();
}
console.log(failures ? `${failures} failure(s)` : 'all ok');
process.exitCode = failures ? 1 : 0;
