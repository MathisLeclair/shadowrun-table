// Group attack tests (attack/group, client/modules/combat/group-plan.ts): automatic weapons, who sits out and why, waiting for the
// player or rolled at once, stop when the target drops, turns of the pass. Run: node tools/test-group-attack.ts
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { groupOptions, groupRow } from '../client/modules/combat/group-plan.ts';
import { derive } from '../shared/sr5.ts';
import type { Actor, CombatState, GameMap, Token } from '../shared/types.ts';

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3327, env: { SR_ATTACK_TEST: '1' } });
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
const HIT = [6];
const MISS = [1, 2, 3]; // no hit, no glitch

try {
  console.log('Plan (pure)');
  const pistol = { id: 'gun', name: 'Predator', kind: 'ranged', skill: 'pistols', category: 'Heavy Pistols', damage: '8P', mode: 'SA', ammoMax: 15, ammoLoaded: 15, equipped: true };
  const smg = { id: 'smg', name: 'SMG', kind: 'ranged', skill: 'automatics', category: 'Submachine Guns', damage: '7P', mode: 'SA/BF/FA', ammoMax: 30, ammoLoaded: 30, equipped: true };
  const axe = { id: 'axe', name: 'Axe', kind: 'melee', skill: 'blades', damage: '(STR+5)P', equipped: true };
  const frag = { id: 'frag', name: 'Grenade: Fragmentation', kind: 'ranged', skill: 'throwing_weapons', damage: '18P', equipped: true };
  const ganger = (weapons: unknown[], more: object = {}) => ({
    id: 'g', name: 'Ganger', type: 'npc', attributes: { STR: 5, AGI: 4 }, skills: [{ id: 'pistols', rating: 3, attr: 'AGI' }, { id: 'blades', rating: 4, attr: 'AGI' }, { id: 'automatics', rating: 2, attr: 'AGI' }], weapons, ...more,
  }) as unknown as Actor;

  await test('the axe next to the target, the gun further away, never a grenade or suppressive fire', () => {
    const a = ganger([frag, pistol, axe, smg]);
    assert.equal(groupOptions(a, { meters: 1, adjacent: true })[0].weapon.id, 'axe');
    const far = groupOptions(a, { meters: 15, adjacent: false });
    assert.equal(far[0].key, 'gun|SA');
    assert.ok(!far.some((o) => o.weapon.id === 'frag' || o.fire?.id === 'SUP'));
    assert.equal(far.find((o) => o.weapon.id === 'axe')!.block, 'too far for melee');
    assert.ok(far.some((o) => o.key === 'smg|BF' && !o.block), 'bursts can be chosen');
  });
  await test('empty magazine, out of range, stowed weapon', () => {
    const dry = groupOptions(ganger([{ ...pistol, ammoLoaded: 0 }]), { meters: 10, adjacent: false })[0];
    assert.deepEqual([dry.block, dry.empty], ['magazine empty', true]);
    assert.equal(groupOptions(ganger([pistol]), { meters: 300, adjacent: false })[0].block, 'out of range');
    const { ammoMax: _m, ammoLoaded: _l, ...fresh } = pistol;
    const first = groupOptions(ganger([{ ...fresh, ammo: '15(c)' }]), { meters: 10, adjacent: false })[0];
    assert.deepEqual([first.key, first.block], ['gun|SA', null], 'just spawned: a full magazine');
    assert.equal(groupOptions(ganger([{ ...pistol, equipped: false }]), { meters: 10, adjacent: false }).length, 0);
    assert.equal(groupOptions(ganger([pistol]), { meters: null, adjacent: false })[0].block, null, 'no map: the GM decides');
  });
  await test('rows: a wall, a turn already taken and the fallen', () => {
    const tiles = Array.from({ length: 5 }, () => '.....#....');
    const map = { id: 'm', width: 10, height: 5, metersPerCell: 1, tiles, doors: [], walls: [], tokens: [] } as unknown as GameMap;
    const tok = (id: string, x: number, more: object = {}) => ({ id, actorId: id, name: id, x, y: 2, size: 1, status: [], ...more }) as unknown as Token;
    const row = (x: number, combat: unknown = null, more: object = {}) => groupRow({ actor: ganger([pistol]), token: tok('g', x, more), target: tok('pc', 1), targetActorId: 'pc', map, combat: combat as CombatState | null });
    const fight = (e: object) => ({ active: true, entries: [{ actorId: 'g', kind: 'npc', score: 9, ...e }] });
    assert.deepEqual([row(4).block, row(4).warn], [null, null]);
    assert.equal(row(8).warn, 'no line of sight');
    assert.equal(row(4, fight({ acted: true })).warn, 'already acted this pass');
    assert.equal(row(4, fight({ spent: [{ type: 'simple', attack: true }] })).warn, 'already acted this pass');
    assert.equal(row(4, fight({ score: 0 })).warn, 'no action left this turn');
    assert.equal(row(4, null, { status: ['inconscient'] }).block, 'out of action');
  });

  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Mat', characterId: 'pc_anthony' }));
  await settle();
  const mapId = await gm.send('maps/create', { name: 'Group', width: 40, height: 20 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/update', { mapId, patch: { lighting: 'bright' } });
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_anthony', x: 5, y: 5 } });
  const cleaner = async (x: number, y: number) => {
    const r = await gm.send('bestiary/spawn', { templateId: 'tpl_agc_cleaner', mapId, x, y });
    await settle();
    return (Array.isArray(r) ? r[0] : r.actorIds[0]) as string;
  };
  const tokenOf = (id: string) => gm.state.maps[mapId].tokens.find((x) => x.actorId === id)!;
  const pc = () => gm.state.actors.pc_anthony;
  const heal = () => gm.send('actor/update', { actorId: 'pc_anthony', patch: { condition: { ...pc().condition, physical: 0, stun: 0, overflow: 0 } } });
  const dice = (...rolls: number[][]) => gm.send('attack/testDice', { rolls });
  const gunOf = (id: string) => gm.state.actors[id].weapons.find((w) => /Fichetti/.test(w.name))!;
  const a = await cleaner(10, 5), b = await cleaner(10, 7), c = await cleaner(10, 3);
  const all = [a, b, c].map((actorId) => ({ actorId }));
  const target = { mapId, targetTokenId: tokenOf('pc_anthony').id };

  console.log('attack/group');
  await test('GM only; a target and attackers are needed', async () => {
    await assert.rejects(p1.send('attack/group', { ...target, attackers: all }), /GM-only/);
    await assert.rejects(gm.send('attack/group', { ...target, attackers: [] }), /at least one/);
    await assert.rejects(gm.send('attack/group', { mapId, targetTokenId: 'nope', attackers: all }), /Target not found/);
  });
  await test('on a player’s character: one attack per NPC, each waiting for the player; a player character and an empty gun are skipped', async () => {
    await gm.send('actor/updateItem', { actorId: b, list: 'weapons', itemId: gunOf(b).id, patch: { ammoLoaded: 0 } }).catch(async () => {
      await gm.send('actor/update', { actorId: b, patch: { weapons: gm.state.actors[b].weapons.map((w) => ({ ...w, ammoLoaded: 0 })) } });
    });
    await settle();
    const loaded = gunOf(a).ammoLoaded ?? 30; // fresh NPC: a full magazine, filled in by its first action
    await dice(HIT, HIT);
    const r = await gm.send('attack/group', { ...target, attackers: [...all, { actorId: 'pc_anthony' }] });
    await settle();
    assert.deepEqual(r.attacks.map((x: { attackerId: string; status: string }) => [x.attackerId, x.status]), [[a, 'defense'], [c, 'defense']]);
    assert.deepEqual(r.skipped.map((s: { actorId: string; reason: { t: string } }) => [s.actorId, s.reason.t]), [[b, 'magazine empty'], ['pc_anthony', 'player character']]);
    assert.equal(gunOf(a).ammoLoaded, loaded - 1, 'a round each');
    // The player defends twice: the second defense takes the −1 of the first when in combat (turn record), here both are answered.
    for (const x of r.attacks) {
      await dice(HIT);
      const d = await p1.send('attack/defend', { attackId: x.id });
      assert.ok(['missed', 'soak'].includes(d.attack.status));
    }
  });
  await test('rolled at once: defense, soak and damage; the group stops when the target drops', async () => {
    await gm.send('attack/clear', { all: true });
    await gm.send('weapon/reload', { actorId: b, weaponId: gunOf(b).id, free: true });
    await heal();
    await settle();
    await dice(MISS);
    const miss = await gm.send('attack/group', { ...target, attackers: [{ actorId: a }], resolve: true });
    assert.equal(miss.attacks[0].status, 'missed');
    await dice(HIT, MISS, MISS);
    const one = await gm.send('attack/group', { ...target, attackers: [{ actorId: a }], resolve: true });
    await settle();
    assert.equal(one.attacks[0].status, 'done');
    const hurt = pc().condition.physical + pc().condition.stun;
    assert.ok(hurt > 0, 'damage applied');
    // One box from the end: the first hit drops him, the others hold their fire.
    await gm.send('actor/update', { actorId: 'pc_anthony', patch: { condition: { ...pc().condition, physical: derive(pc()).physicalMonitor - 1, stun: derive(pc()).stunMonitor - 1, overflow: 0 } } });
    await settle();
    await dice(HIT, MISS, MISS);
    const r = await gm.send('attack/group', { ...target, attackers: all, resolve: true });
    assert.equal(r.attacks.length, 1);
    assert.deepEqual(r.skipped.map((s: { reason: { t: string } }) => s.reason.t), ['target already down', 'target already down']);
    await heal();
  });
  await test('in combat: defenses add up, the attackers’ turns are done but the current one’s', async () => {
    await gm.send('attack/clear', { all: true });
    await gm.send('combat/start', { tokenIds: [a, b, c, 'pc_anthony'].map((id) => tokenOf(id).id) }).catch(() => {});
    await gm.send('combat/rollAll', {});
    await settle();
    const entry = (id: string) => gm.state.combat.entries.find((e) => e.actorId === id)!;
    assert.ok(gm.state.combat.active && entry(a) && entry('pc_anthony'), 'in the tracker');
    await gm.send('combat/setScore', { entryId: entry(a).id, score: 30 });
    for (const id of [b, c, 'pc_anthony']) await gm.send('combat/setScore', { entryId: entry(id).id, score: 12 });
    await gm.send('combat/newTurn').catch(() => {});
    await gm.send('combat/rollAll', {});
    await settle();
    if (!gm.state.combat.currentId) await gm.send('combat/next', {});
    await settle();
    await dice(...[1, 2, 3].flatMap(() => [HIT, MISS, HIT])); // hit, no defense, all soaked: he stays up
    const r = await gm.send('attack/group', { ...target, attackers: all, resolve: true, endTurns: true });
    await settle();
    const list = r.attacks.map((x: { id: string }) => gm.state.attacks.list.find((y) => y.id === x.id)!);
    const breakdown = (id?: string) => (gm.state.log as Array<{ id: string; roll?: { breakdown?: string } }>).find((e) => e.id === id)?.roll?.breakdown || '';
    assert.equal(list.length, 3);
    assert.match(breakdown(list[1].defenseLogId), /−1/, 'second defense −1');
    for (const x of list) {
      const e = entry(x.attackerId!);
      assert.equal(e.acted, e.id !== gm.state.combat.currentId, 'turn done');
      assert.ok((e.spent || []).some((s) => s.attack), 'action counted');
    }
    assert.equal(entry('pc_anthony').acted, false);
    assert.ok((gm.state.log as Array<{ i18n?: { key: string } }>).some((e) => e.i18n?.key.startsWith('Group attack on')), 'summary line');
  });
} catch (err) {
  failures++;
  console.error(err);
} finally {
  await srv.stop();
}
console.log(failures ? `\n${failures} failure(s)` : '\nOK');
process.exit(failures ? 1 : 0);
