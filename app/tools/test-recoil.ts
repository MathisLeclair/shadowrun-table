// Recoil (shared/recoil.ts, SR5 p. 175-176) and deployable RC accessories (bipod / tripod) — run: node tools/test-recoil.ts
// (port 3279). Pure rules with the book's examples, then the server: the « recoil » line of firearm rolls, the progressive
// count on the tracker entry, the reset by an action other than shooting, a bipod deployed / folded when the token moves.
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { weaponRc, recoilComp, recoilCount, recoilPenalty, deployableOf, deployAction, hasGyroMount, aimBonus, aimCap, ignoresRecoil } from '../shared/recoil.ts';
import type { Actor, FireInfo } from '../shared/types.ts';

let failures = 0;
async function test(name: string, fn: () => unknown) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (err) {
    failures++;
    console.log('  ✗', name, '\n     ', (err as Error).message);
  }
}

const acc = (name: string, rc: number, rcGroup?: number, equipped = true) => ({ id: name, name, equipped, effects: { rc, ...(rcGroup ? { rcGroup } : {}) } });
const strActor = (str: number) => ({ attributes: { STR: str } }) as unknown as Actor;

console.log('Recoil rules (pure)');
await test('RC: weapon + accessories, best of each group, a bipod / tripod only deployed', () => {
  const w = { rc: 1, accessories: [acc('Shock Pad', 1, 2), acc('Folding Stock', 1, 2), acc('Bipod', 2, 1), acc('Gas-Vent 2 System', 2)] };
  const r = weaponRc(w);
  assert.deepEqual([r.base, r.total, r.deployedTotal], [1, 4, 6], 'shock pad / folding stock: one of them; bipod folded');
  assert.equal(weaponRc({ ...w, deployed: true }).total, 6);
  assert.equal(weaponRc({ rc: 0, accessories: [acc('Bipod', 2, 1), acc('Gyro Mount', 6, 1)] }, true).total, 6, 'gyro and bipod do not stack (R&G p. 52)');
  assert.equal(weaponRc({ rc: 0, accessories: [acc('Bipod', 2, 1, false)] }, true).total, 0, 'stowed accessory');
  assert.equal(deployableOf({ accessories: [acc('Bipod', 2, 1), acc('Tripod', 6, 1)] })!.kind, 'tripod');
  assert.equal(deployableOf({ accessories: [acc('Bipied', 2, 1)] })!.kind, 'bipod', 'French name');
  assert.deepEqual([deployAction('bipod', false), deployAction('bipod', true), deployAction('tripod', false)], ['simple', 'free', 'free']);
  assert.ok(hasGyroMount({ accessories: [acc('Gyro Mount', 6, 1)] }) && !hasGyroMount({ accessories: [acc('Bipod', 2, 1)] }));
});
await test('book examples (SR5 p. 176): Wombat, Full Deck, Twin-Gun Teddy', () => {
  // Wombat: 1 free + STR 3 → 1 + Colt Manhunter RC 1 = 3. SA burst 3 → 0; one shot → −1; (Take Aim resets); burst → 0; new turn, burst → −3, burst → −6.
  const wombat = recoilComp(strActor(3), { rc: 1 });
  assert.equal(wombat.total, 3);
  let c = recoilCount({ before: 0, rounds: 3 });
  assert.equal(recoilPenalty(3, c.fired), 0);
  c = recoilCount({ before: c.after, rounds: 1 });
  assert.equal(recoilPenalty(3, c.fired), -1);
  c = recoilCount({ before: 0, rounds: 3 });
  c = recoilCount({ before: c.after, rounds: 3 });
  assert.equal(recoilPenalty(3, c.fired), -3);
  c = recoilCount({ before: c.after, rounds: 3 });
  assert.equal(recoilPenalty(3, c.fired), -6);
  // Full Deck: STR 4 → 2, Ingram Smartgun RC 2: 5. Long Burst 6 → −1, then Burst Fire 3 → −4.
  assert.equal(recoilComp(strActor(4), { rc: 2 }).total, 5);
  c = recoilCount({ before: 0, rounds: 6 });
  assert.equal(recoilPenalty(5, c.fired), -1);
  assert.equal(recoilPenalty(5, recoilCount({ before: c.after, rounds: 3 }).fired), -4);
  // Twin-Gun Teddy, Multiple Attacks (2 attacks, 1 round each), compensation 2: 0, then −2; every attack of the action sees it.
  c = recoilCount({ before: 0, rounds: 1, of: 2, index: 0 });
  assert.equal(recoilPenalty(2, c.fired), 0);
  const first = recoilCount({ before: c.after, rounds: 1, of: 2, index: 0 });
  const second = recoilCount({ before: first.after, rounds: 1, of: 2, index: 1 });
  assert.deepEqual([recoilPenalty(2, first.fired), recoilPenalty(2, second.fired), second.after], [-2, -2, 4]);
  // Single Shot never accumulates (p. 176).
  assert.deepEqual(recoilCount({ before: 5, rounds: 1, single: true }), { fired: 1, after: 5 });
  // A mounted weapon: the vehicle's Body + RC (p. 176), no free point, no STR.
  assert.deepEqual(recoilComp(strActor(9), { rc: 2 }, { mount: { label: 'Body', value: 12 } }).parts, [['Body', 12], ['RC', 2]]);
});

await test('Take Aim (SR5 p. 166): +1 per action, at most WIL/2, dice or Accuracy; suppressive fire ignores recoil (p. 179)', () => {
  assert.deepEqual([aimCap(3), aimCap(4), aimCap(5)], [2, 2, 3]);
  assert.deepEqual(aimBonus(3, 3), { dice: 2, accuracy: 0 }, 'capped at WIL/2');
  assert.deepEqual(aimBonus(2, 6, 1), { dice: 1, accuracy: 1 });
  assert.deepEqual(aimBonus(1, 6, 5), { dice: 0, accuracy: 1 });
  assert.ok(ignoresRecoil('SUP') && !ignoresRecoil('FA') && !ignoresRecoil('SS'));
});

console.log('Server (port 3279)');
const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3279 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const jane = await client(srv.url, await login(srv.url, { role: 'player', name: 'Baptiste', characterId: 'pc_jane' }));
  await settle();
  const mapId = await gm.send<string>('maps/create', { name: 'Recoil', width: 20, height: 10 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_jane', x: 2, y: 2 } });
  await settle();
  const enfield = gm.state.actors.pc_jane.weapons.find((w) => w.name === 'Enfield AS-7')!;
  const strike = gm.state.actors.pc_jane.weapons.find((w) => w.name === 'Ares Desert Strike')!;
  const burst = (await import('../client/modules/sheet/inventory.ts')).fireOptions(enfield).find((o) => o.rounds === 3)!;
  type Roll = { pool: number; breakdown: string; fire?: FireInfo };
  const fireEnfield = () => jane.send<Roll>('dice/roll', { actorId: 'pc_jane', weaponId: enfield.id, skillId: enfield.skill, fireMode: burst.id });
  const entry = () => gm.state.combat.entries.find((e) => e.actorId === 'pc_jane')!;

  await test('out of combat: each attack starts over (compensation 1 + STR 2 → 1 + RC 2 = 4: a 3-round burst, no penalty)', async () => {
    const a = await fireEnfield();
    const b = await fireEnfield();
    assert.deepEqual([a.fire!.recoil!.comp, a.fire!.recoil!.fired, a.fire!.recoil!.penalty], [4, 3, 0]);
    assert.equal(b.fire!.recoil!.fired, 3);
    assert.ok(!/recoil/.test(b.breakdown));
    await gm.send('weapon/reload', { actorId: 'pc_jane', weaponId: enfield.id, free: true });
  });

  await test('in combat: the bursts add up (6 rounds → −2, « recoil −2 » in the breakdown); shooting keeps it, Take Aim resets it', async () => {
    await gm.send('combat/start', {});
    await settle();
    await gm.send('combat/setScore', { entryId: entry().id, score: 20 });
    await settle();
    const a = await fireEnfield();
    const b = await fireEnfield();
    assert.equal(a.fire!.recoil!.penalty, 0);
    assert.deepEqual([b.fire!.recoil!.fired, b.fire!.recoil!.penalty], [6, -2]);
    assert.match(b.breakdown, /recoil −2/);
    assert.equal(b.pool, a.pool - 2);
    await settle();
    assert.equal(entry().recoil, 6);
    await jane.send('combat/spend', { entryId: entry().id, actionId: 'fire-simple' });
    await settle();
    assert.equal(entry().recoil, 6, 'a fire action keeps the count');
    // An attack at a target (attack/roll): its own recorded Simple Action is shooting, the count goes on.
    const sp = await gm.send<{ tokenIds: string[] }>('bestiary/spawn', { templateId: 'tpl_agc_cleaner', mapId, x: 8, y: 2 });
    await settle();
    const atk = await jane.send<Roll>('attack/roll', { actorId: 'pc_jane', weaponId: enfield.id, skillId: enfield.skill, fireMode: burst.id, targetTokenId: sp.tokenIds[0], label: 'Attack — Enfield AS-7' });
    assert.deepEqual([atk.fire!.recoil!.fired, atk.fire!.recoil!.penalty], [9, -5]);
    await settle();
    assert.equal(entry().recoil, 9);
    await jane.send('combat/spend', { entryId: entry().id, actionId: 'take-aim' });
    await settle();
    assert.equal(entry().recoil, undefined, 'Take Aim: back under control');
  });

  await test('bipod: deployed with the roll (+2 RC, its Simple Action counted, the count reset), folded when the token moves', async () => {
    await gm.send('actor/addSubItem', { actorId: 'pc_jane', list: 'weapons', itemId: strike.id, sub: 'accessories', item: { name: 'Bipod', mount: 'Under', effects: { rc: 2, rcGroup: 1 } } });
    await settle();
    const shot = () => jane.send<Roll>('dice/roll', { actorId: 'pc_jane', weaponId: strike.id, skillId: strike.skill, fireMode: 'SA', deploy: true });
    await fireEnfield(); // 3 rounds on the count
    const r = await shot();
    assert.equal(r.fire!.deployed, 'bipod');
    // 1 + STR/3 1 + Desert Strike RC 0 + shock pad 1 + bipod 2 = 5; the deploying Simple Action reset the count first.
    assert.deepEqual([r.fire!.recoil!.comp, r.fire!.recoil!.fired], [5, 1]);
    await settle();
    const w = () => gm.state.actors.pc_jane.weapons.find((x) => x.id === strike.id)!;
    assert.equal(w().deployed, true);
    assert.ok((entry().spent || []).some((s) => (s.label as { t?: string }).t === 'Deploy bipod' && s.type === 'simple'), 'Simple Action (wireless off)');
    const again = await shot();
    assert.equal(again.fire!.deployed, undefined, 'already deployed: no second action');
    assert.equal(again.fire!.recoil!.comp, 5);
    const tok = gm.state.maps[mapId].tokens.find((t) => t.actorId === 'pc_jane')!;
    await jane.send('maps/moveToken', { mapId, tokenId: tok.id, x: tok.x + 1, y: tok.y });
    await settle();
    assert.equal(w().deployed, undefined, 'moving folds it');
    const folded = await jane.send<Roll>('dice/roll', { actorId: 'pc_jane', weaponId: strike.id, skillId: strike.skill, fireMode: 'SA' });
    assert.equal(folded.fire!.recoil!.comp, 3, 'folded: shock pad only');
  });
  await test('Take Aim: +1 die per action (Jane WIL 3: at most 2), or Accuracy; used up by the attack; any other action, a Free one too, loses it', async () => {
    const take = () => jane.send('combat/spend', { entryId: entry().id, actionId: 'take-aim' });
    await jane.send('combat/spend', { entryId: entry().id, actionId: 'take-cover' }); // recoil count back to 0: same footing for both rolls
    const plain = await jane.send<Roll & { limit: number }>('dice/roll', { actorId: 'pc_jane', weaponId: strike.id, skillId: strike.skill, fireMode: 'SA' });
    await take();
    await take();
    await take();
    await settle();
    assert.equal(entry().aim, 3);
    assert.equal(entry().recoil, undefined, 'Take Aim also resets the recoil count');
    const r = await jane.send<Roll & { limit: number }>('dice/roll', { actorId: 'pc_jane', weaponId: strike.id, skillId: strike.skill, fireMode: 'SA', aimAccuracy: 1 });
    assert.match(r.breakdown, /Take Aim \+1/);
    assert.equal(r.pool, plain.pool + 1);
    assert.equal(r.limit, plain.limit + 1, '+1 Accuracy');
    await settle();
    assert.equal(entry().aim, undefined, 'used up');
    await take();
    await jane.send('combat/spend', { entryId: entry().id, actionId: 'drop-prone' });
    await settle();
    assert.equal(entry().aim, undefined, 'a Free Action loses it');
  });

  await test('Quick Draw (draw and fire) keeps the recoil count; suppressive fire neither pays nor adds recoil', async () => {
    await gm.send('weapon/reload', { actorId: 'pc_jane', weaponId: enfield.id, free: true });
    await fireEnfield();
    await settle();
    const before = entry().recoil!;
    assert.ok(before > 0);
    await jane.send('combat/spend', { entryId: entry().id, actionId: 'quick-draw' });
    await settle();
    assert.equal(entry().recoil, before);
    const alpha = gm.state.actors.pc_anthony.weapons.find((w) => w.name === 'Ares Alpha')!;
    const { fireOptions } = await import('../client/modules/sheet/inventory.ts');
    if (fireOptions(alpha).some((o) => o.id === 'SUP')) {
      const sup = await gm.send<Roll>('dice/roll', { actorId: 'pc_anthony', weaponId: alpha.id, skillId: alpha.skill, fireMode: 'SUP', ammoOverride: true });
      assert.equal(sup.fire!.recoil, undefined);
      assert.ok(!/recoil/.test(sup.breakdown));
    } else throw new Error('Ares Alpha: no suppressive fire option');
  });
} finally {
  srv.stop();
}

console.log(failures ? `\n${failures} failed` : '\nAll green.');
process.exit(failures ? 1 : 0);
