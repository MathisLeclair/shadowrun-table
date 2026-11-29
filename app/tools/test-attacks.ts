// Attacks module tests: targeted attack → defense → soak → damage, range modifier, special actions (unlock, Edge, once per turn),
// grenade scatter / blast, player permissions and view filter. Run: node tools/test-attacks.ts
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { launcherRounds } from '../client/modules/sheet/inventory.ts';
import { combineEnv, environmentFor, toxinOutcome, TOXIN_BY_ID, stillActive, untilFor, areaEffectOf, pruneExpired } from '../shared/combat.ts';
import { collectModifiers, poolModifiers, rollContext, derivedWithModifiers } from '../shared/modifiers.ts';
import { rollScatter, blastOf, blastDvAt, blastReach, rangeFor, defenseLines, actionsForWeapon, unlockedActions, finalDamageType } from '../shared/combat.ts';
import { CALLED_SHOT_DEF_BY_ID, calledShotBlock, beatsPhysicalLimit, knockedDown, isGelAmmo, canSplitDamage, splitDamage, holdOn, holdBy } from '../shared/combat.ts';
import type { EnvironmentInput, WeaponLike } from '../shared/combat.ts';
import type { ActorLike } from '../shared/types.ts';

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3291, env: { SR_ATTACK_TEST: '1' } });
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

const COLT = 'fvtt_SjM0aaww96kxVueJ';
const NODACHI = 'fvtt_2cQIIYkKrRxiNUeR';
const FRAG = 'fvtt_ejEwGCVoJcX2A23P';

try {
  console.log('Pure rules (shared/combat.ts)');
  await test('range bands: heavy pistol 10 m = medium −1, 70 m beyond', () => {
    const w: WeaponLike = { kind: 'ranged', skill: 'pistols', category: 'Pistolets lourds', name: 'Colt' };
    assert.equal(rangeFor(w, null, 10)!.mod, -1);
    assert.equal(rangeFor(w, null, 3)!.mod, 0);
    assert.equal(rangeFor(w, null, 70)!.beyond, true);
    const g: WeaponLike = { kind: 'ranged', skill: 'throwing_weapons', name: 'Grenade: Fragmentation' };
    assert.equal(rangeFor(g, { attributes: { STR: 5 } } as ActorLike, 15)!.id, 'medium'); // STR×2 = 10, ×4 = 20
  });
  await test('scatter: 3 hits = no scatter; otherwise (N D6 − hits) m in a 2D6 direction', () => {
    assert.deepEqual(rollScatter({ from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, hits: 3, threshold: 3 }).scattered, false);
    let i = 0;
    const seq = [0.99, 0.99, 0.99]; // 2D6 = 12 (back toward the thrower), 1D6 = 6
    const s = rollScatter({ from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, hits: 1, dice: 1, threshold: 3, rng: () => seq[i++] });
    assert.equal(s.meters, 5);
    assert.ok(s.x < 10, 'lands back toward the attacker');
  });
  await test('blast: frag 18P −1/m, flash-bang 10 m radius, smoke no damage', () => {
    const frag = blastOf({ name: 'Grenade: Fragmentation', damage: '18P', ap: 5 })!;
    assert.equal(frag.falloff, 1);
    assert.equal(blastDvAt(frag, 4), 14);
    assert.equal(blastReach(frag), 17);
    const fb = blastOf({ name: 'Grenade: Flash-Bang', damage: '10S', ap: -4 })!;
    assert.equal(fb.radius, 10);
    assert.equal(blastDvAt(fb, 9), 10);
    assert.equal(blastDvAt(fb, 11), 0);
    assert.equal(blastOf({ name: 'Grenade: Smoke', damage: '' })!.damaging, false);
    assert.equal(blastOf({ name: 'Molotov', damage: '9P (-3/m)' })!.falloff, 3);
  });
  await test('Finishing Move / Agile Defender unlocked by Anthony’s qualities, Flying Kick not', () => {
    const anthony = { qualities: [{ name: 'Défenseur agile', notes: 'Agile Defender · RG 127' }, { name: 'Finishing Move' }], weapons: [] } as unknown as ActorLike; // partial actor fixture
    const u = unlockedActions(anthony);
    assert.deepEqual(u.actions.map((a) => a.id), ['finishing-move']);
    assert.deepEqual(u.defenses.map((a) => a.id), ['agile']);
    const melee = actionsForWeapon(anthony, { kind: 'melee' }).map((a) => a.id);
    assert.ok(melee.includes('finishing-move') && !melee.includes('flying-kick') && melee.includes('charge'));
  });
  await test('defense lines: one active defense, full defense paid once per turn, reach, prior defenses', () => {
    const actor = { attributes: { WIL: 3, AGI: 5 }, skills: [{ id: 'gymnastics', rating: 4 }, { id: 'unarmed_combat', rating: 2 }], weapons: [] } as unknown as ActorLike; // partial actor fixture
    const r = defenseLines(actor, { kind: 'melee', reach: 1 }, { options: ['dodge', 'block', 'full'], prior: 1, turnBoosts: ['full'] });
    assert.deepEqual(r.lines.map((l) => [l.key, l.value]), [['dodge', 4], ['full', 3], ['reach', -1], ['prior', -1]]);
    assert.equal(r.ini, 5);
    assert.equal(finalDamageType('P', 6, 9), 'S');
    assert.equal(finalDamageType('P', 10, 9), 'P');
  });

  await test('environment: worst column, two at the worst level = one worse, two Heavy = −10', () => {
    assert.equal(combineEnv({ range: 1 }), -1);
    assert.equal(combineEnv({ light: 3 }), -6);
    assert.equal(combineEnv({ light: 2, range: 1 }), -3);
    assert.equal(combineEnv({ light: 2, wind: 2 }), -6);
    assert.equal(combineEnv({ light: 3, visibility: 3 }), -10);
  });
  await test('environment: dark map, low-light / thermographic vision, smoke on the line of fire', () => {
    const map = { width: 20, height: 10, lighting: 'dark' as const, metersPerCell: 1 };
    const base = { map, from: { x: 1, y: 5 }, to: { x: 10, y: 5 }, meters: 9, rangeIndex: 0, litRatio: null };
    assert.equal(environmentFor(base).value, -6, 'total darkness');
    assert.equal(environmentFor({ ...map && base, map: { ...map, lighting: 'dim' }, senses: { lowLight: true } }).value, 0, 'low-light: dim → full');
    assert.equal(environmentFor({ ...base, senses: { thermo: true } }).value, -3, 'thermo: one row up');
    const smoke: NonNullable<EnvironmentInput['blasts']> = [{ effect: 'smoke', x: 5, y: 5, radius: 3 }];
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'bright' }, blasts: smoke }).value, -6, 'heavy smoke on the line');
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'bright' }, blasts: smoke, senses: { thermo: true } }).value, -3);
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'bright' }, blasts: [{ ...smoke[0], effect: 'thermalSmoke' }], senses: { thermo: true } }).value, -6, 'thermal smoke blocks thermo');
    assert.equal(environmentFor({ ...base, blasts: smoke }).value, -10, 'darkness + smoke');
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'bright', weather: { wind: 2 } as { visibility: number; wind: number } }, senses: { smartlink: true } }).value, -1, 'smartlink: wind one row up');
  });
  await test('blind fire (no line of sight): light column at 3 (−6), whatever the vision, not cumulative with darkness', () => {
    const map = { width: 20, height: 10, lighting: 'bright' as const, metersPerCell: 1 };
    const base = { map, from: { x: 1, y: 5 }, to: { x: 4, y: 5 }, meters: 3, rangeIndex: 0, litRatio: null, blind: true };
    const r = environmentFor(base);
    assert.equal(r.value, -6);
    assert.equal(r.blind, true);
    assert.ok(r.parts.includes('blind fire'));
    assert.equal(environmentFor({ ...base, senses: { lowLight: true, thermo: true, ultrasound: true } }).value, -6, 'vision does not help');
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'dark' } }).value, -6, 'dark + blind = −6, not −10');
  });
  await test('toxins: outcome, afflictions on the sheet (−2 dice, wounds ×2), expiry', () => {
    const cs = TOXIN_BY_ID.cs;
    assert.deepEqual(toxinOutcome(cs, 0, 3).afflictions, []);
    const o = toxinOutcome(cs, 5, 3);
    assert.equal(o.damage, 5);
    assert.equal(o.damageType, 'S');
    assert.deepEqual(o.afflictions, ['disoriented', 'nauseous', 'incapacitated']);
    assert.deepEqual(toxinOutcome(cs, 2, 3).afflictions, ['disoriented', 'nauseous']);
    assert.equal(areaEffectOf({ name: 'Grenade: Gas' }), 'gas');
    assert.equal(areaEffectOf({ name: 'Minigrenade: Thermal Smoke' }), 'thermalSmoke');
    assert.equal(areaEffectOf({ name: 'Grenade: Fragmentation' }), 'explosion');
    const a = { attributes: { BOD: 3, AGI: 3, REA: 3, STR: 3, WIL: 3, LOG: 3, INT: 3, CHA: 3, EDG: 2, ESS: 6 }, skills: [{ id: 'pistols', rating: 3 }], condition: { physical: 3, stun: 0 },
      afflictions: [{ id: 'a1', kind: 'disoriented' }, { id: 'a2', kind: 'nauseous' }] } as ActorLike; // partial actor fixture
    const mods = collectModifiers(a, () => null);
    assert.equal(poolModifiers(mods, rollContext(a, { skillId: 'pistols' })).total, -2);
    assert.equal(poolModifiers(mods, rollContext(a, { attr: 'BOD', attr2: 'WIL', test: 'toxinResist' })).total, 0, 'not on resistance tests');
    assert.equal(derivedWithModifiers(a, mods).woundModifier, -2);
    const combat = { active: true, startedAt: 5, round: 2 };
    const u = untilFor(combat, 0, { turns: 3 });
    assert.ok(stillActive(u, { ...combat, round: 4 }, 0) && !stillActive(u, { ...combat, round: 5 }, 0));
    const state = { combat: { ...combat, round: 3 }, attacks: { blasts: [{ id: 'b', until: untilFor(combat, 0, { turns: 1 }) }, { id: 'c', until: untilFor(combat, 0, { long: true }) }] }, actors: {} };
    pruneExpired(state, 0);
    assert.deepEqual(state.attacks.blasts.map((b) => b.id), ['c'], 'explosion gone at the next Combat Turn, cloud stays');
    const old = { combat: { active: false }, attacks: { blasts: [{ id: 'legacy', ts: 1000 }] }, actors: {} };
    pruneExpired(old, 1000 + 61 * 1000);
    assert.equal(old.attacks.blasts.length, 0, 'a marker from before expiry existed is gone after a minute');
  });

  await test('called shots at characters: what each one needs (SR5 p. 195-196)', () => {
    const D = CALLED_SHOT_DEF_BY_ID;
    assert.equal(calledShotBlock(D.vitals, { target: true }), null);
    assert.equal(calledShotBlock(D.vitals, { target: false }), 'Choose a target for this called shot');
    assert.match(calledShotBlock(D['knock-down'], { melee: false, target: true })!, /melee/);
    assert.equal(calledShotBlock(D['knock-down'], { melee: true, target: true }), null);
    assert.match(calledShotBlock(D['harder-knock'], { damageType: 'P', target: true })!, /Stun weapon/);
    assert.equal(calledShotBlock(D['harder-knock'], { damageType: 'S', target: true }), null);
    assert.equal(calledShotBlock(D['trick-shot'], { combat: false }), null, 'no target needed out of combat');
    assert.match(calledShotBlock(D['trick-shot'], { combat: true })!, /out of combat/);
    assert.match(calledShotBlock(D['dirty-trick'], { target: true, allowed: ['vitals'] })!, /does not allow/);
    assert.ok(Object.values(D).every((c) => c.mod === -4 && c.source === 'SR5'));
  });
  await test('knockdown (SR5 p. 194), Knock Down / Subduing threshold (p. 195), gel rounds (p. 434), split damage (p. 196)', () => {
    assert.equal(knockedDown(6, 5), true);
    assert.equal(knockedDown(5, 5), false, 'equal to the limit: still standing');
    assert.equal(knockedDown(4, 5, { gel: true }), true, 'gel: limit −2');
    assert.equal(knockedDown(10, 12), true, '10+ boxes always');
    assert.equal(knockedDown(0, 1), false);
    assert.equal(beatsPhysicalLimit(6, 1, 7), false);
    assert.equal(beatsPhysicalLimit(6, 2, 7), true);
    assert.ok(isGelAmmo({ name: 'Gel Rounds' }) && isGelAmmo('Balles gel') && !isGelAmmo({ name: 'Regular Ammo' }) && !isGelAmmo(null));
    assert.equal(canSplitDamage(9, -5), true);
    assert.equal(canSplitDamage(5, -5), false);
    assert.equal(canSplitDamage(1, 2), true);
    assert.deepEqual(splitDamage(7, 10, 4), { P: 3, S: 4 }, 'odd box to Stun');
    assert.deepEqual(splitDamage(5, 3, 4), { P: 0, S: 3 }, 'DV under the armor: half, all Stun');
    const holds = [{ id: 'h', kind: 'subdue', holderId: 'a', heldId: 'b', net: 2 }];
    assert.equal(holdOn(holds, 'b')?.id, 'h');
    assert.equal(holdOn(holds, 'a'), null);
    assert.equal(holdBy(holds, 'a', 'b')?.id, 'h');
    assert.equal(holdBy(holds, 'b', 'a'), null);
    // Dirty Trick: −4 on action tests, not on defense or resistance tests.
    const a = { attributes: { BOD: 3, AGI: 3, REA: 3, STR: 3, WIL: 3, LOG: 3, INT: 3, CHA: 3, EDG: 2, ESS: 6 }, skills: [{ id: 'pistols', rating: 3 }], condition: { physical: 0, stun: 0 },
      afflictions: [{ id: 'd1', kind: 'dirtyTrick', nextAction: true }] } as ActorLike; // partial actor fixture
    const mods = collectModifiers(a, () => null);
    assert.equal(poolModifiers(mods, rollContext(a, { skillId: 'pistols' })).total, -4);
    assert.equal(poolModifiers(mods, rollContext(a, { attr: 'REA', attr2: 'INT', test: 'defense' })).total, 0, 'not on defense');
    assert.equal(poolModifiers(mods, rollContext(a, { attr: 'BOD', test: 'soak' })).total, 0, 'not on soak');
  });

  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Mat', characterId: 'pc_anthony' }));
  await settle();
  const mapId = await gm.send('maps/create', { name: 'Test attaques', width: 40, height: 20 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/update', { mapId, patch: { lighting: 'bright' } }); // daylight: no environmental modifier but the range
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_anthony', x: 5, y: 5 } });
  const spawned = await gm.send('bestiary/spawn', { templateId: 'tpl_agc_cleaner', mapId, x: 15, y: 5 });
  const npcId = Array.isArray(spawned) ? spawned[0] : spawned.actorIds?.[0];
  await settle();
  const npcToken = gm.state.maps[mapId].tokens.find((t) => t.actorId === npcId);
  assert.ok(npcToken, 'npc token');
  const distance = Math.round(Math.hypot(npcToken.x - 5, npcToken.y - 5));

  console.log('Targeted attack');
  let atkId: string | null = null;
  await test('player attacks the NPC token: range modifier in the pool, attack waits for defense', async () => {
    let r: any; // attack/roll result
    for (let i = 0; i < 12; i++) {
      r = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: npcToken.id, label: 'Attack — Colt Government 2066' });
      await gm.send('weapon/reload', { actorId: 'pc_anthony', weaponId: COLT, free: true });
      if (r.attackId && r.hits > 0) break;
    }
    assert.ok(r.attackId, 'attack created');
    if (distance > 5) assert.match(r.breakdown, /medium range \(\d+ m\) −1/);
    await settle();
    const a = gm.state.attacks.list.find((x) => x.id === r.attackId)!;
    assert.equal(a.status, 'defense');
    assert.equal(a.targetId, npcId);
    assert.equal(a.dv, 7);
    assert.equal(a.ap, -5);
    atkId = a.id;
  });
  await test('the player cannot defend for the NPC; the player sees the attack', async () => {
    await rejects(p1.send('attack/defend', { attackId: atkId }), /Only the target/);
    await settle();
    assert.ok(p1.state.attacks.list.some((a) => a.id === atkId));
    assert.equal(p1.state.attacks.turn, undefined);
  });
  await test('GM defends (dodge) then soaks: damage applied to the NPC', async () => {
    const before = gm.state.actors[npcId].condition.physical + gm.state.actors[npcId].condition.stun;
    const d = await gm.send('attack/defend', { attackId: atkId, options: ['dodge'] });
    assert.ok(['missed', 'soak', 'done'].includes(d.attack.status));
    if (d.attack.status === 'soak') {
      assert.equal(d.attack.modifiedDv, 7 + d.attack.net);
      const s = await gm.send('attack/soak', { attackId: atkId });
      assert.equal(s.attack.status, 'done');
      assert.match(s.roll.breakdown, /armor \d+ \+ AP −5|armor 0/);
      await settle();
      const after = gm.state.actors[npcId].condition.physical + gm.state.actors[npcId].condition.stun + gm.state.actors[npcId].condition.overflow;
      assert.equal(after - before, s.attack.damage);
    }
  });

  console.log('Special actions');
  await test('Flying Kick is locked for Anthony (player); the GM may use any action', async () => {
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, targetTokenId: npcToken.id, actionId: 'flying-kick' }), /unlocked/);
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, actionId: 'finishing-move' }), /melee/);
  });
  await test('Finishing Move: +2 dice, costs 1 Edge, once per Combat Turn in combat', async () => {
    const edge = gm.state.actors.pc_anthony.edge.current;
    const r = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, targetTokenId: npcToken.id, actionId: 'finishing-move' });
    assert.match(r.breakdown, /Finishing Move \+2/);
    await settle();
    assert.equal(gm.state.actors.pc_anthony.edge.current, edge - 1);
    await gm.send('combat/start', {});
    await gm.send('combat/rollAll', {});
    await settle();
    await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, targetTokenId: npcToken.id, actionId: 'finishing-move' });
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, targetTokenId: npcToken.id, actionId: 'finishing-move' }), /once per Combat Turn/);
    await settle();
    const entry = gm.state.combat.entries.find((e) => e.actorId === 'pc_anthony')!;
    assert.ok(entry.adjust! <= -10, 'initiative paid');
    // Action counter: the melee special action is one Complex attack action, its initiative cost an interrupt line.
    const complex = (entry.spent || []).filter((a) => a.type === 'complex');
    assert.equal(complex.length, 1, 'one Complex Action counted');
    assert.ok(complex[0].attack && complex[0].auto, 'counted as an automatic attack action');
    assert.ok((entry.spent || []).some((a) => a.type === 'interrupt' && a.cost === 10), 'initiative cost listed');
    await gm.send('combat/end', {});
  });

  console.log('Grenades');
  await test('frag grenade at a point: scatter, blast marker, a soak for each token caught', async () => {
    const r = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: FRAG, point: { x: npcToken.x, y: npcToken.y + 1 }, label: 'Attack — Grenade: Fragmentation' });
    assert.ok(r.blastId, 'blast created');
    await settle();
    const b = gm.state.attacks.blasts.find((x) => x.id === r.blastId)!;
    assert.equal(b.falloff, 1);
    assert.equal(b.reach, 17);
    for (const h of b.hits) {
      const a = gm.state.attacks.list.find((x) => x.id === h.attackId)!;
      assert.equal(a.status, 'soak');
      assert.equal(a.kind, 'blast');
      assert.equal(a.dv, h.dv);
    }
    assert.ok(!gm.state.actors.pc_anthony.weapons.some((w) => w.id === FRAG), 'last grenade used');
    assert.ok(p1.state.attacks.blasts.some((x) => x.id === r.blastId), 'player sees the blast');
    await gm.send('attack/clear', { all: true });
    await settle();
    assert.equal(gm.state.attacks.blasts.length, 0);
  });
  await test('gas grenade: a toxin resistance for each token caught, effects on the sheet, the cloud stays', async () => {
    const jane = gm.state.actors.pc_jane;
    const gas = jane.weapons.find((w) => w.name === 'Grenade: Gas')!;
    await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_jane', x: npcToken.x - 2, y: npcToken.y + 2 } });
    const r = await gm.send('attack/roll', { actorId: 'pc_jane', weaponId: gas.id, skillId: gas.skill, toxinId: 'neurostun8', point: { x: npcToken.x, y: npcToken.y } });
    await settle();
    const b = gm.state.attacks.blasts.find((x) => x.id === r.blastId)!;
    assert.equal(b.effect, 'gas');
    assert.equal(b.toxinId, 'neurostun8');
    assert.equal(b.dv, null, 'no blast damage: the toxin replaces it');
    assert.ok(b.until, 'expiry set');
    assert.ok(b.hits.length > 0, 'Jane, 3 m away, is in the 10 m cloud');
    for (const h of b.hits) {
      const a = gm.state.attacks.list.find((x) => x.id === h.attackId)!;
      assert.equal(a.kind, 'toxin');
      assert.equal(a.dv, 15);
      const res = await gm.send('attack/soak', { attackId: a.id });
      assert.equal(res.attack.status, 'done');
      assert.match(res.roll.breakdown, /CON|BOD/);
      await settle();
      const victim = gm.state.actors[a.targetId];
      if (res.attack.left > 0) assert.ok((victim.afflictions || []).some((x) => x.kind === 'disoriented'), 'disoriented');
    }
    // Clean up for the next tests: effects ended, stun healed, cloud gone.
    for (const h of b.hits) {
      for (const x of gm.state.actors[h.actorId].afflictions || []) await gm.send('attack/removeAffliction', { actorId: h.actorId, afflictionId: x.id });
      await gm.send('actor/update', { actorId: h.actorId, patch: { condition: { ...gm.state.actors[h.actorId].condition, stun: 0 } } }).catch(() => {});
    }
    await gm.send('attack/clear', { all: true });
    await settle();
  });
  await test('weather: the environment line replaces the range line in the attack pool', async () => {
    await gm.send('maps/update', { mapId, patch: { weather: { visibility: 3 } } });
    const colt = gm.state.actors.pc_anthony.weapons.find((w) => w.id === COLT)!;
    await gm.send('weapon/reload', { actorId: 'pc_anthony', weaponId: COLT, free: true }).catch(() => {});
    try {
      const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: colt.id, skillId: 'pistols', targetTokenId: npcToken.id });
      assert.match(r.breakdown, /env\. \(range, visibility\) −6/);
    } finally {
      await gm.send('maps/update', { mapId, patch: { weather: { visibility: 0 } } });
    }
    await settle();
    assert.equal(gm.state.maps[mapId].weather, undefined);
    await gm.send('attack/clear', { all: true });
  });
  await test('a Molotov added as gear becomes a throwable weapon (qty), thrown like a grenade', async () => {
    await gm.send('actor/addItem', { actorId: npcId, list: 'gear', item: { name: 'Cocktails Molotov', catalogId: '3b0f2e22-827d-448e-95df-be872963bc23', qty: 2 } });
    await settle();
    const npc = gm.state.actors[npcId];
    assert.ok(!(npc.gear || []).some((g) => /molotov/i.test(g.name)), 'no longer in gear');
    const molo = npc.weapons.find((w) => /molotov/i.test(w.name));
    assert.ok(molo, 'in weapons');
    assert.equal(molo.qty, 2);
    assert.equal(molo.skill, 'throwing_weapons');
    await gm.send('actor/addItem', { actorId: npcId, list: 'gear', item: { name: 'Grenade: Molotov Cocktail', qty: 1 } });
    await settle();
    assert.equal(gm.state.actors[npcId].weapons.find((w) => w.id === molo.id)!.qty, 3, 'same weapon: quantity grows');
    const r = await gm.send('attack/roll', { actorId: npcId, weaponId: molo.id, skillId: 'throwing_weapons', modifier: 8, point: { x: npcToken.x - 3, y: npcToken.y } });
    assert.ok(r.blastId);
    await settle();
    const b = gm.state.attacks.blasts.find((x) => x.id === r.blastId)!;
    assert.equal(b.dv, 8);
    assert.equal(b.falloff, 4);
    assert.equal(gm.state.actors[npcId].weapons.find((w) => w.id === molo.id)!.qty, 2, 'one thrown');
    await gm.send('attack/clear', { all: true });
    await settle();
  });
  await test('grenade launcher without a minigrenade profile: the catalog round chosen gives the blast, a round is used', async () => {
    const alpha = gm.state.actors.pc_anthony.weapons.find((w) => /Alpha Grenade Launcher/.test(w.name))!;
    const rounds = launcherRounds(gm.state.actors.pc_anthony, alpha);
    assert.ok(rounds.length && rounds.every((r) => !r.sheet), 'catalog rounds offered');
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: alpha.id, skillId: alpha.skill, point: { x: npcToken.x, y: npcToken.y } }), /minigrenade/);
    const he = rounds.find((r) => /High Explosive/.test(r.w.name!))!;
    const before = gm.state.actors.pc_anthony.weapons.find((w) => w.id === alpha.id)!.ammoLoaded;
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: alpha.id, skillId: alpha.skill, profileId: he.id, point: { x: npcToken.x, y: npcToken.y } });
    await settle();
    const b = gm.state.attacks.blasts.find((x) => x.id === r.blastId)!;
    assert.equal(b.dv, 16);
    assert.equal(b.falloff, 2);
    assert.equal(b.reach, 7);
    assert.equal(gm.state.actors.pc_anthony.weapons.find((w) => w.id === alpha.id)!.ammoLoaded, before! - 1);
  });
  await test('launcher rounds: the sheet profiles first, the loaded minigrenade before them; the sheet profile is the default', async () => {
    const chris = gm.state.actors.pc_christopher;
    const mgl = chris.weapons.find((w) => /MGL/.test(w.name))!;
    const names = launcherRounds(chris, mgl).map((r) => r.w.name);
    assert.deepEqual(names.slice(0, 2), ['Minigrenade: High Explosive', 'Minigrenade: Gas']);
    assert.equal(names.filter((n) => n === 'Minigrenade: High Explosive').length, 1, 'catalog duplicate of a sheet profile dropped');
    const loaded = launcherRounds(chris, { ...mgl, ammoKind: { name: 'Minigrenade: Smoke', catalogId: 'b6381691-1a96-4299-b9df-129ffee64c45' } });
    assert.equal(loaded[0].w.name, 'Minigrenade: Smoke');
    assert.ok(loaded[0].loaded);
    await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_christopher', x: 5, y: 12 } });
    const r = await gm.send('attack/roll', { actorId: 'pc_christopher', weaponId: mgl.id, skillId: mgl.skill, point: { x: npcToken.x, y: npcToken.y } });
    assert.equal(r.blast.dv, 16, 'sheet HE profile used by default');
    await gm.send('attack/clear', { all: true });
    await settle();
  });
  console.log('Cover (SR5 p. 189-190) and blind fire (p. 178)');
  const paint = (cells: Array<[number, number]>, ch: string) => gm.send('maps/paint', { mapId, cells: cells.map(([x, y]) => ({ x, y, ch })) });
  const crates: Array<[number, number]> = [[npcToken.x - 1, npcToken.y - 1], [npcToken.x - 1, npcToken.y], [npcToken.x - 1, npcToken.y + 1]];
  const wall: Array<[number, number]> = Array.from({ length: 18 }, (_, i) => [10, i + 1] as [number, number]);
  const coltAttack = async (by: typeof gm, extra: Record<string, unknown> = {}) => {
    for (let i = 0; i < 20; i++) {
      await gm.send('weapon/reload', { actorId: 'pc_anthony', weaponId: COLT, free: true }).catch(() => {});
      const r = await by.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: npcToken.id, ...extra });
      if (r.attackId && r.hits > 0) return r;
      await gm.send('attack/clear', { all: true });
    }
    throw new Error('no hit in 20 tries');
  };
  await test('atk.cover: open ground = none; crates next to the target = good cover, the GM’s auto defense counts it once the target took cover', async () => {
    const open = await coltAttack(p1);
    await settle();
    assert.deepEqual(gm.state.attacks.list.find((a) => a.id === open.attackId)!.cover, { level: 'none', los: true, obscured: 0, reason: 'clear' });
    await gm.send('attack/clear', { all: true });
    await paint(crates, 'c');
    try {
      const r = await coltAttack(p1);
      await settle();
      const a = gm.state.attacks.list.find((x) => x.id === r.attackId)!;
      assert.equal(a.cover?.level, 'good');
      assert.equal(a.cover?.los, true);
      assert.ok(p1.state.attacks.list.find((x) => x.id === r.attackId)?.cover, 'sent to the players too');
      // GM auto defense: the cover counts only once the target took cover (token status « à couvert »).
      const auto = async () => {
        const x = await coltAttack(gm);
        const res = await gm.send('attack/auto', { attackId: x.attackId });
        await settle();
        return (gm.state.log as Array<{ id: string; roll?: { breakdown?: string } }>).find((e) => e.id === res.attack.defenseLogId)?.roll?.breakdown || '';
      };
      await gm.send('attack/clear', { all: true });
      assert.doesNotMatch(await auto(), /Good cover/);
      await gm.send('maps/updateToken', { mapId, tokenId: npcToken.id, patch: { status: ['à couvert'] } });
      assert.match(await auto(), /Good cover \+4/);
    } finally {
      await gm.send('maps/updateToken', { mapId, tokenId: npcToken.id, patch: { status: [] } });
      await paint(crates, '.');
      await gm.send('attack/clear', { all: true });
    }
  });
  await test('GM shooting through a wall: blind fire −6 in daylight, not stacked with darkness', async () => {
    await paint(wall, '#');
    try {
      const r = await coltAttack(gm);
      assert.match(r.breakdown, /blind fire\)? −6/);
      await settle();
      assert.equal(gm.state.attacks.list.find((a) => a.id === r.attackId)!.cover?.los, false);
      await gm.send('attack/clear', { all: true });
      await gm.send('maps/update', { mapId, patch: { lighting: 'dark' } });
      const d = await coltAttack(gm);
      assert.match(d.breakdown, /blind fire\)? −6/);
      assert.doesNotMatch(d.breakdown, /−10/);
    } finally {
      await gm.send('maps/update', { mapId, patch: { lighting: 'bright' } });
      await paint(wall, '.');
      await gm.send('attack/clear', { all: true });
    }
  });
  await test('a tie against a target in cover: the shot hits the cover (log note)', async () => {
    let tied = false;
    for (let i = 0; i < 80 && !tied; i++) {
      const r = await coltAttack(gm, { modifier: -6 });
      const d = await gm.send('attack/defend', { attackId: r.attackId, situations: ['cover-good'], modifier: -2 });
      tied = d.attack.net === 0;
      await gm.send('attack/clear', { all: true });
    }
    assert.ok(tied, 'a tie in 80 tries');
    await settle();
    assert.ok((gm.state.log as Array<{ i18n?: { key: string } }>).some((e) => /hits the cover of \{target\}/.test(e.i18n?.key || '')), 'barrier note logged');
  });

  console.log('Called shots, knockdown, grapples (SR5 p. 194-196, Run & Gun p. 119-120)');
  const dice = (...rolls: number[][]) => gm.send('attack/testDice', { rolls });
  const ALL6 = [6];
  const ALL1 = [1];
  const MAINS = 'fvtt_Dtk9ui4OSmwXXnJw';
  const logKeys = () => (gm.state.log as Array<{ i18n?: { key: string } }>).map((e) => e.i18n?.key || '');
  /** A fresh Cleaner (STR 3, BOD 4, REA 5: Physical limit 5; armor vest 9; a ready Fichetti) next to Anthony. */
  const dummy = async (x: number, y: number) => {
    const r = await gm.send('bestiary/spawn', { templateId: 'tpl_agc_cleaner', mapId, x, y });
    const id = Array.isArray(r) ? r[0] : r.actorIds?.[0];
    await settle();
    return { id: id as string, token: gm.state.maps[mapId].tokens.find((t) => t.actorId === id)! };
  };
  const statusOf = (tokenId: string) => gm.state.maps[mapId].tokens.find((t) => t.id === tokenId)?.status || [];
  const reloadColt = () => gm.send('weapon/reload', { actorId: 'pc_anthony', weaponId: COLT, free: true }).catch(() => {});

  await test('Vitals: −4 dice, +2 DV; Harder Knock needs a Stun weapon, Knock Down a melee weapon', async () => {
    const d = await dummy(8, 8);
    await reloadColt();
    await dice(ALL6);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'vitals' });
    assert.match(r.breakdown, /Vitals −4/);
    await settle();
    assert.equal(gm.state.attacks.list.find((a) => a.id === r.attackId)!.dv, 9);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'harder-knock' }), /Stun weapon/);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'knock-down' }), /melee/);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'vitals', actionId: 'called-shot' }), /One called shot/);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'axle' }), /vehicle target/);
    // Harder Knock with bare hands ((STR)S): Physical.
    await dice(ALL6);
    const h = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, calledShot: 'harder-knock' });
    await settle();
    const ha = gm.state.attacks.list.find((a) => a.id === h.attackId)!;
    assert.equal(ha.type, 'P');
    assert.equal(ha.dv, 6);
    await gm.send('attack/clear', { all: true });
  });
  await test('knockdown after damage: more boxes than the Physical limit → the token is prone (SR5 p. 194)', async () => {
    const d = await dummy(8, 10);
    await reloadColt();
    await dice(ALL6, ALL1, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id });
    await gm.send('attack/defend', { attackId: r.attackId });
    const s = await gm.send('attack/soak', { attackId: r.attackId });
    assert.ok(s.attack.damage > 5, `${s.attack.damage} boxes`);
    assert.equal(s.attack.knockdown, true);
    await settle();
    assert.ok(statusOf(d.token.id).includes('à terre'), 'prone');
    assert.ok(logKeys().some((k) => /knocked down by the hit/.test(k)));
    await gm.send('attack/clear', { all: true });
  });
  await test('Knock Down: STR + net hits beat the Physical limit → prone, no damage; a critical glitch drops the attacker', async () => {
    const d = await dummy(8, 12);
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, calledShot: 'knock-down' });
    const res = await gm.send('attack/defend', { attackId: r.attackId });
    assert.equal(res.attack.status, 'done');
    assert.equal(res.attack.knockdown, true);
    await settle();
    assert.ok(statusOf(d.token.id).includes('à terre'));
    assert.equal(gm.state.actors[d.id].condition.physical, 0, 'no damage');
    const anthonyTok = gm.state.maps[mapId].tokens.find((t) => t.actorId === 'pc_anthony' && !t.vehicleId)!;
    await gm.send('maps/updateToken', { mapId, tokenId: d.token.id, patch: { status: [] } });
    await dice(ALL1);
    const g = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, calledShot: 'knock-down' });
    assert.ok(g.critGlitch, 'all ones: critical glitch');
    await settle();
    assert.ok(statusOf(anthonyTok.id).includes('à terre'), 'the attacker falls');
    assert.ok(!statusOf(d.token.id).includes('à terre'), 'the target stays up');
    await gm.send('maps/updateToken', { mapId, tokenId: anthonyTok.id, patch: { status: [] } });
    await gm.send('attack/clear', { all: true });
  });
  await test('Dirty Trick: −4 dice on the target’s next action only (not its defense), then gone', async () => {
    const d = await dummy(8, 14);
    await reloadColt();
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'dirty-trick' });
    const res = await gm.send('attack/defend', { attackId: r.attackId });
    assert.equal(res.attack.status, 'done');
    await settle();
    assert.ok((gm.state.actors[d.id].afflictions || []).some((a) => a.kind === 'dirtyTrick' && a.nextAction));
    const roll = await gm.send('dice/roll', { actorId: d.id, skillId: 'pistols', label: 'Pistols' });
    assert.ok((roll.mods || []).some((m: { id: string; value: number; state: string }) => /^afflictions:/.test(m.id) && m.value === -4 && m.state === 'applied'), 'the −4 applies');
    await settle();
    assert.ok(!(gm.state.actors[d.id].afflictions || []).some((a) => a.kind === 'dirtyTrick'), 'used up');
    await gm.send('attack/clear', { all: true });
  });
  await test('Blast Out of Hands: no damage, the target’s ready gun is no longer ready', async () => {
    const d = await dummy(8, 16);
    await reloadColt();
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'blast-out' });
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    const gun = gm.state.actors[d.id].weapons.find((w) => /Fichetti/.test(w.name))!;
    assert.equal(gun.equipped, false);
    assert.equal(gm.state.actors[d.id].condition.physical, 0);
    await gm.send('attack/clear', { all: true });
  });
  await test('Splitting the Damage: half Physical, half Stun (odd box to Stun)', async () => {
    const d = await dummy(10, 8);
    await reloadColt();
    await dice(ALL6, ALL1, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'split-damage' });
    await gm.send('attack/defend', { attackId: r.attackId });
    const s = await gm.send('attack/soak', { attackId: r.attackId });
    const n = s.attack.damage;
    assert.deepEqual(s.attack.split, { P: Math.floor(n / 2), S: n - Math.floor(n / 2) });
    await settle();
    assert.equal(gm.state.actors[d.id].condition.physical, Math.floor(n / 2));
    assert.equal(gm.state.actors[d.id].condition.stun, n - Math.floor(n / 2));
    await gm.send('attack/clear', { all: true });
  });
  await test('the GM’s called shot list; Trick Shot out of combat only, no target', async () => {
    const d = await dummy(10, 10);
    await gm.send('attack/settings', { calledShots: ['vitals', 'trick-shot'] });
    await settle();
    assert.deepEqual(p1.state.attacks.calledShots, ['vitals', 'trick-shot']);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'dirty-trick' }), /does not allow/);
    await gm.send('attack/settings', { calledShots: null });
    await reloadColt();
    await dice(ALL6);
    const t = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', calledShot: 'trick-shot' });
    assert.equal(t.attackId, undefined);
    await settle();
    assert.ok(logKeys().some((k) => /^Trick shot/.test(k)));
    await gm.send('combat/start', {});
    await gm.send('combat/rollAll', {});
    await settle();
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', calledShot: 'trick-shot' }), /out of combat/);
    // In combat: calling the shot is a Free Action; Shake Up costs the target 5 Initiative on a hit.
    await reloadColt();
    await dice(ALL6, ALL1);
    const before = gm.state.combat.entries.find((e) => e.actorId === d.id)!.score;
    const r = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'shake-up' });
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    const entry = gm.state.combat.entries.find((e) => e.actorId === 'pc_anthony')!;
    assert.ok((entry.spent || []).some((a) => a.type === 'free' && a.actionId === 'call-shot'), 'Free Action counted');
    assert.equal(gm.state.combat.entries.find((e) => e.actorId === d.id)!.score, before - 5);
    await gm.send('combat/end', {});
    await gm.send('attack/clear', { all: true });
  });
  await test('Subduing: a hold (« entravé »), counts as prone, the held player cannot move, tighten, hurt, escape', async () => {
    const d = await dummy(6, 5);
    const attrs = gm.state.actors[d.id].attributes;
    await gm.send('actor/update', { actorId: d.id, patch: { attributes: { ...attrs, STR: 12 } } });
    // The Cleaner (STR 12) subdues Anthony (Physical limit 8): one hit, no defense hit.
    await dice([5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], [2]);
    const mains = gm.state.actors[d.id].weapons.find((w) => w.kind === 'melee')!;
    const anthonyTok = gm.state.maps[mapId].tokens.find((t) => t.actorId === 'pc_anthony' && !t.vehicleId)!;
    const r = await gm.send('attack/roll', { actorId: d.id, weaponId: mains.id, skillId: 'unarmed_combat', targetTokenId: anthonyTok.id, actionId: 'subduing' });
    assert.equal(r.hits, 1);
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    const hold = holdOn(gm.state.attacks.holds, 'pc_anthony')!;
    assert.ok(hold, 'hold created');
    assert.equal(hold.kind, 'subdue');
    assert.equal(hold.net, 1);
    assert.ok(statusOf(anthonyTok.id).includes('entravé'));
    assert.ok(p1.state.attacks.holds?.some((h) => h.id === hold.id), 'the player sees the hold');
    await rejects(p1.send('maps/moveToken', { mapId, tokenId: anthonyTok.id, x: anthonyTok.x, y: anthonyTok.y + 1 }), /held/);
    // Tighten: Superior Position +2, the net hits add to the hold.
    await dice([5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], [2]);
    const t2 = await gm.send('attack/roll', { actorId: d.id, weaponId: mains.id, skillId: 'unarmed_combat', targetTokenId: anthonyTok.id, actionId: 'subduing' });
    assert.match(t2.breakdown, /Superior Position \+2/);
    await gm.send('attack/defend', { attackId: t2.attackId });
    await settle();
    assert.equal(holdOn(gm.state.attacks.holds, 'pc_anthony')!.net, 2);
    // Another attack on the subdued Anthony: the GM's auto defense ticks « Defender prone ».
    await reloadColt();
    const fich = gm.state.actors[d.id].weapons.find((w) => /Fichetti/.test(w.name))!;
    await gm.send('weapon/reload', { actorId: d.id, weaponId: fich.id, free: true }).catch(() => {});
    await dice(ALL6, ALL6, ALL6);
    const shot = await gm.send('attack/roll', { actorId: d.id, weaponId: fich.id, skillId: 'pistols', targetTokenId: anthonyTok.id });
    const auto = await gm.send('attack/auto', { attackId: shot.attackId });
    await settle();
    const defLog = (gm.state.log as Array<{ id: string; roll?: { breakdown?: string } }>).find((e) => e.id === auto.attack.defenseLogId);
    assert.match(defLog?.roll?.breakdown || '', /Defender prone −2/);
    await gm.send('actor/update', { actorId: 'pc_anthony', patch: { condition: { ...gm.state.actors.pc_anthony.condition, physical: 0, stun: 0, overflow: 0 } } });
    // Hurt: Stun DV = STR, armor applies, a soak attack.
    await rejects(p1.send('attack/grapple', { holdId: hold.id, op: 'damage' }), /holder/);
    const dmg = await gm.send('attack/grapple', { holdId: hold.id, op: 'damage' });
    await settle();
    const da = gm.state.attacks.list.find((a) => a.id === dmg.attackId)!;
    assert.equal(da.status, 'soak');
    assert.equal(da.dv, 12);
    assert.equal(da.type, 'S');
    await gm.send('attack/cancel', { attackId: da.id });
    // Escape: Unarmed Combat + STR [Physical], threshold 2.
    await dice([2]);
    const fail = await p1.send('attack/roll', { actorId: 'pc_anthony', skillId: 'unarmed_combat', attr: 'STR', actionId: 'escape', label: 'Escape' });
    assert.equal(fail.escaped, false);
    await dice(ALL6);
    const ok = await p1.send('attack/roll', { actorId: 'pc_anthony', skillId: 'unarmed_combat', attr: 'STR', actionId: 'escape', label: 'Escape' });
    assert.equal(ok.escaped, true);
    await settle();
    assert.equal(holdOn(gm.state.attacks.holds, 'pc_anthony'), null);
    assert.ok(!statusOf(anthonyTok.id).includes('entravé'));
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', skillId: 'unarmed_combat', attr: 'STR', actionId: 'escape', label: 'Escape' }), /not held/);
    await gm.send('attack/clear', { all: true });
  });
  await test('Clinch: a clinch hold, Superior Position on the next melee attack; let go', async () => {
    const d = await dummy(4, 5);
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', attr: 'AGI', skillId: 'gymnastics', actionId: 'clinch', targetTokenId: d.token.id, label: 'Clinch' });
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    const hold = holdBy(gm.state.attacks.holds, 'pc_anthony', d.id)!;
    assert.equal(hold?.kind, 'clinch');
    await dice(ALL6);
    const hit = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id });
    assert.match(hit.breakdown, /Superior Position \+2/);
    await rejects(gm.send('attack/grapple', { holdId: hold.id, op: 'damage' }), /Subdue/);
    await p1.send('attack/grapple', { holdId: hold.id, op: 'release' });
    await settle();
    assert.equal(holdBy(gm.state.attacks.holds, 'pc_anthony', d.id), null);
    await gm.send('attack/clear', { all: true });
  });
  await test('Stand Up clears prone (an unwounded character: no test)', async () => {
    const tok = gm.state.maps[mapId].tokens.find((t) => t.actorId === 'pc_anthony' && !t.vehicleId)!;
    await gm.send('maps/updateToken', { mapId, tokenId: tok.id, patch: { status: ['à terre'] } });
    await gm.send('combat/start', {});
    await gm.send('combat/rollAll', {});
    await settle();
    const entry = gm.state.combat.entries.find((e) => e.actorId === 'pc_anthony')!;
    await p1.send('combat/spend', { entryId: entry.id, actionId: 'stand-up' });
    await settle();
    assert.ok(!statusOf(tok.id).includes('à terre'));
    await gm.send('combat/end', {});
  });
} catch (err) {
  failures++;
  console.error(err);
} finally {
  await srv.stop();
}
console.log(failures ? `\n${failures} failure(s)` : '\nOK');
process.exit(failures ? 1 : 0);
