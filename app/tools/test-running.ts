// Running (SR5 p. 161-162, 190; shared/running.ts): over the Walk rate, a character runs until the end of the Combat Turn: −2 on
// their actions, +2 to defend, through every Initiative Pass. Run: node tools/test-running.ts
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { isRunning, runningModifiers, type RunningWorld } from '../shared/running.ts';
import { poolModifiers, rollContext } from '../shared/modifiers.ts';
import type { ActorLike } from '../shared/types.ts';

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

console.log('Pure rules (shared/running.ts)');
const world = (x: { token?: object; entry?: object; active?: boolean; round?: number } = {}) => ({
  combat: { active: x.active ?? true, startedAt: 7, round: x.round ?? 2, entries: [{ id: 'e', actorId: 'a', tokenId: 't', out: false, ...x.entry }] },
  maps: { m: { tokens: [{ id: 't', actorId: 'a', ...x.token }] } },
}) as unknown as RunningWorld;
const ran = { moveBudget: { key: '7:2', meters: 12, running: true } };
await test('running: this Combat Turn only, in a fight, on foot', () => {
  assert.equal(isRunning(world({ token: ran }), { actorId: 'a' }), true);
  assert.equal(isRunning(world({ token: ran }), { actorId: 'a', tokenId: 't' }), true);
  assert.equal(isRunning(world({ token: ran }), { actorId: 'a', tokenId: 'other' }), false, 'another token of the same actor');
  assert.equal(isRunning(world({ token: ran, round: 3 }), { actorId: 'a' }), false, 'next turn');
  assert.equal(isRunning(world({ token: ran, active: false }), { actorId: 'a' }), false, 'no fight');
  assert.equal(isRunning(world({ token: { ...ran, vehicleId: 'v' } }), { actorId: 'a' }), false, 'their vehicle');
  assert.equal(isRunning(world({ token: { moveBudget: { key: '7:2', meters: 8 } } }), { actorId: 'a' }), false, 'walking');
  assert.equal(isRunning(world({ entry: { ranPass: 1 } }), { actorId: 'a' }), true, 'the Run action');
  assert.equal(isRunning(world({ token: ran }), {}), false);
});
await test('−2 on skill tests but Running and melee attacks; +2 on defense; nothing on resistance or attribute tests', () => {
  const mods = runningModifiers(world({ token: ran }), 'a');
  const actor = { attributes: {}, skills: [], knowledge: [{ id: 'k', name: 'Bars', type: 'street' }], weapons: [{ id: 'whip', kind: 'melee' }, { id: 'gun', kind: 'ranged' }] } as unknown as ActorLike;
  const total = (req: object) => poolModifiers(mods as never, rollContext(actor, req)).total;
  for (const skillId of ['pistols', 'spellcasting', 'perception', 'hacking']) assert.equal(total({ skillId }), -2, skillId);
  assert.equal(total({ skillId: 'exotic_weapon', weaponId: 'gun' }), -2);
  assert.equal(total({ skillId: 'exotic_weapon', weaponId: 'whip' }), 0);
  for (const skillId of ['running', 'blades', 'clubs', 'unarmed_combat', 'k']) assert.equal(total({ skillId }), 0, skillId);
  assert.equal(total({ attr: 'REA', attr2: 'INT', test: 'defense' }), 2);
  assert.equal(total({ attr: 'BOD', test: 'soak' }), 0);
  assert.equal(total({ attr: 'LOG', attr2: 'WIL', test: 'memory' }), 0);
});

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3713 });
try {
  console.log('In a fight');
  const PC = 'pc_anthony';
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur', characterId: PC }));
  const mapId = await gm.send('maps/create', { name: 'Test course', width: 80, height: 20 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/update', { mapId, patch: { lighting: 'bright' } });
  await gm.send('maps/addToken', { mapId, token: { actorId: PC, x: 5, y: 5 } });
  await gm.send('bestiary/spawn', { templateId: 'tpl_agc_cleaner', mapId, x: 60, y: 5 });
  await settle();
  const tok = (id: string) => gm.state.maps[mapId].tokens.find((t) => t.id === id)!;
  const pcTok = gm.state.maps[mapId].tokens.find((t) => t.actorId === PC)!.id;
  const npcTok = gm.state.maps[mapId].tokens.find((t) => t.actorId !== PC)!.id;
  const npcId = tok(npcTok).actorId!;
  const mpc = gm.state.maps[mapId].metersPerCell || 1;
  const { derive } = await import('../shared/sr5.ts');
  const walkOf = (id: string) => derive(gm.state.actors[id] as never).movement.walk;
  /** Move a token by a number of metres along its row. */
  const step = async (by: typeof gm, id: string, meters: number) => {
    await by.send('maps/moveToken', { mapId, tokenId: id, x: tok(id).x + Math.round(meters / mpc), y: 5 });
    await settle();
  };
  const startFight = async () => {
    await gm.send('combat/start', {});
    await gm.send('combat/rollAll', {});
    await settle();
  };
  const entry = (id = PC) => gm.state.combat.entries.find((e) => e.actorId === id)!;
  const perception = (by = p1) => by.send<{ breakdown: string }>('dice/roll', { actorId: PC, skillId: 'perception' });
  const nextPass = async () => {
    const { pass, round } = gm.state.combat;
    for (let i = 0; i < 10 && gm.state.combat.pass === pass && gm.state.combat.round === round; i++) {
      await gm.send('combat/next', {});
      await settle();
    }
    assert.deepEqual([gm.state.combat.round, gm.state.combat.pass], [round, pass + 1]);
  };
  const RUN = /Running this turn −2/;

  await test('out of combat: a long move is not running', async () => {
    await step(gm, pcTok, walkOf(PC) + 2);
    assert.equal(isRunning(gm.state, { actorId: PC }), false);
    assert.doesNotMatch((await perception()).breakdown, RUN);
  });
  await test('walking, then over the Walk rate: −2, kept in the next pass without moving', async () => {
    await startFight();
    for (const e of gm.state.combat.entries) await gm.send('combat/setScore', { entryId: e.id, score: 25 });
    await settle();
    await step(p1, pcTok, walkOf(PC));
    assert.equal(tok(pcTok).moveBudget?.running, undefined, 'exactly the Walk rate: walking');
    assert.doesNotMatch((await perception()).breakdown, RUN);
    await step(p1, pcTok, 2);
    assert.equal(tok(pcTok).moveBudget?.running, true);
    assert.equal(isRunning(p1.state, entry()), true, 'the player sees it (badge)');
    assert.match((await perception()).breakdown, RUN);
    await nextPass();
    assert.match((await perception()).breakdown, RUN);
    const sprint = await p1.send<{ breakdown: string }>('dice/roll', { actorId: PC, skillId: 'running' });
    assert.doesNotMatch(sprint.breakdown, RUN, 'not on a Sprint test');
    const mine = await p1.send<{ breakdown: string }>('dice/roll', { actorId: PC, skillId: 'perception', ignore: ['running:actions'] });
    assert.match(mine.breakdown, RUN, 'a player cannot leave it out');
    const def = await p1.send<{ breakdown: string }>('dice/roll', { actorId: PC, attr: 'REA', attr2: 'INT', test: 'defense' });
    assert.match(def.breakdown, /Running this turn \+2/, 'a defense rolled from the sheet');
  });
  await test('the next Combat Turn clears it', async () => {
    await gm.send('combat/newTurn', {});
    await gm.send('combat/rollAll', {});
    await settle();
    assert.equal(isRunning(gm.state, { actorId: PC }), false);
    assert.doesNotMatch((await perception()).breakdown, RUN);
  });
  await test('an attacked NPC that ran: +2 in the automatic defense, once', async () => {
    const attack = async () => {
      const weaponId = (gm.state.actors[PC] as { weapons: Array<{ id: string; skill?: string }> }).weapons.find((w) => w.skill === 'pistols')!.id;
      for (let i = 0; i < 20; i++) {
        await gm.send('weapon/reload', { actorId: PC, weaponId, free: true }).catch(() => {});
        const r = await gm.send('attack/roll', { actorId: PC, weaponId, skillId: 'pistols', targetTokenId: npcTok, modifier: 10 });
        if (r.attackId && r.hits > 0) return r.attackId as string;
      }
      throw new Error('no attack');
    };
    const defenseOf = (id: string) => (gm.state.log as Array<{ roll?: { attackId?: string; defense?: boolean; breakdown?: string } }>).find((l) => l.roll?.attackId === id && l.roll.defense)?.roll?.breakdown || '';
    await step(gm, npcTok, -(walkOf(npcId) + 2));
    assert.equal(isRunning(gm.state, { actorId: npcId }), true);
    const id = await attack();
    await gm.send('attack/auto', { attackId: id });
    await settle();
    assert.match(defenseOf(id), /Defender running \+2/);
    assert.doesNotMatch(defenseOf(id), /Running this turn/);
  });
  await test('the Run action counts without moving, lasts the turn, and can be taken back in its pass', async () => {
    await gm.send('combat/newTurn', {});
    await gm.send('combat/rollAll', {});
    for (const e of gm.state.combat.entries) await gm.send('combat/setScore', { entryId: e.id, score: 25 });
    await settle();
    const run = async () => {
      await p1.send('combat/spend', { entryId: entry().id, actionId: 'run' });
      await settle();
    };
    await run();
    assert.match((await perception()).breakdown, RUN);
    await p1.send('combat/unspend', { entryId: entry().id, actionId: entry().spent!.find((a) => a.actionId === 'run')!.id });
    await settle();
    assert.doesNotMatch((await perception()).breakdown, RUN);
    await run();
    await nextPass();
    assert.match((await perception()).breakdown, RUN);
    await run();
    await p1.send('combat/unspend', { entryId: entry().id, actionId: entry().spent!.find((a) => a.actionId === 'run')!.id });
    await settle();
    assert.match((await perception()).breakdown, RUN, 'still running from the first pass');
    await gm.send('combat/newTurn', {});
    await settle();
    assert.equal(entry().ranPass, undefined);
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
process.exit(failures ? 1 : 0);
