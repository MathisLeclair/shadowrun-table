// « Player » log (GM only): item moves and containers, reload / load / unload, damage and healing a player marks on their own
// sheet. node tools/test-player-log.ts  (port 3718, exit code != 0 on failure)
import type { LogEntry } from '../shared/types.ts';
import { startServer, login, client, settle } from './test-client.ts';

const PORT = Number(process.env.SR_TEST_PORT) || 3718;
let failures = 0;
let passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗', msg);
  }
}

const srv = await startServer({ port: PORT });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Joueuse Jane', characterId: 'pc_jane' }));
  const p2 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Joueur Bricks', characterId: 'pc_bricks' }));
  const jane = () => gm.state.actors.pc_jane;
  const lines = (c: typeof gm): LogEntry[] => (c.state.log || []).filter((e) => e.category === 'player');
  /** The « Player » lines the GM got from `fn`. */
  async function logged(fn: () => Promise<unknown>): Promise<string[]> {
    await settle(); // lines of earlier actions first
    const before = lines(gm).length;
    await fn();
    await settle();
    return lines(gm).slice(before).map((e) => e.text || '');
  }

  // Containers and item moves.
  let bagId = '';
  let got = await logged(async () => (bagId = (await p1.send('inventory/addContainer', { actorId: 'pc_jane', name: 'Duffel', kind: 'bag' })) as string));
  ok(got.length === 1 && /adds the container « Duffel » \(bag\)/.test(got[0]), `add a container (${got})`);
  const gun = jane().weapons.find((w) => w.name === 'Enfield AS-7')!;
  got = await logged(() => p1.send('inventory/move', { actorId: 'pc_jane', list: 'weapons', itemId: gun.id, location: bagId }));
  ok(got.length === 1 && /moves Enfield AS-7: Carried → Duffel/.test(got[0]), `move into the bag (${got})`);
  got = await logged(() => p1.send('actor/updateItem', { actorId: 'pc_jane', list: 'weapons', itemId: gun.id, patch: { location: 'on' } }));
  ok(got.length === 1 && /moves Enfield AS-7: Duffel → Carried/.test(got[0]), `move back through the sheet's location field (${got})`);
  got = await logged(() => p1.send('inventory/move', { actorId: 'pc_jane', list: 'weapons', itemId: gun.id, location: 'on' }));
  ok(got.length === 0, 'no move, no line');
  await p1.send('inventory/move', { actorId: 'pc_jane', list: 'weapons', itemId: gun.id, location: bagId });
  got = await logged(() => p1.send('inventory/removeContainer', { actorId: 'pc_jane', containerId: bagId }));
  ok(got.length === 1 && /removes the container « Duffel »: 1 item\(s\) back to Carried/.test(got[0]), `remove a container (${got})`);
  const crateId = (await p1.send('inventory/addContainer', { actorId: 'pc_jane', name: 'Crate', kind: 'bag' })) as string;
  got = await logged(() => p1.send('inventory/updateContainer', { actorId: 'pc_jane', containerId: crateId, patch: { name: 'Van', kind: 'vehicle' } }));
  ok(got.length === 2 && /renames the container « Crate » to « Van »/.test(got[0]) && /type of « Van » to vehicle/.test(got[1]), `rename + retype (${got})`);

  // Ammunition: unload, then load a spare clip / reload.
  got = await logged(() => p1.send('weapon/unload', { actorId: 'pc_jane', weaponId: gun.id }));
  ok(got.length === 1 && /unloads Enfield AS-7 \(Simple Action\)/.test(got[0]), `unload (${got})`);
  got = await logged(() => p1.send('weapon/load', { actorId: 'pc_jane', weaponId: gun.id }).catch(() => p1.send('weapon/reload', { actorId: 'pc_jane', weaponId: gun.id })));
  ok(got.length === 1 && /(loads|reloads) Enfield AS-7: \d+\/10 \((Simple|Complex) Action\)/.test(got[0]), `load / reload (${got})`);

  // Damage and healing marked by the player; the GM's own clicks are not « Player » lines.
  got = await logged(() => p1.send('actor/damage', { actorId: 'pc_jane', amount: 2, type: 'S' }));
  ok(got.length === 1 && /marks 2 box\(es\) of Stun damage: Physical 0 → 0, Stun 0 → 2/.test(got[0]), `damage (${got})`);
  got = await logged(() => p1.send('actor/heal', { actorId: 'pc_jane', amount: 1, type: 'S' }));
  ok(got.length === 1 && /heals 1 box\(es\) of Stun: Physical 0 → 0, Stun 2 → 1/.test(got[0]), `heal (${got})`);
  got = await logged(() => p1.send('actor/update', { actorId: 'pc_jane', patch: { condition: { physical: 3 } } }));
  ok(got.length === 1 && /edits their condition monitor: Physical 0 → 3, Stun 1 → 1/.test(got[0]), `condition monitor edit (${got})`);
  got = await logged(() => p1.send('actor/update', { actorId: 'pc_jane', patch: { notes: 'hello' } }));
  ok(got.length === 0, 'a sheet edit that leaves the monitor alone: no line');
  got = await logged(() => p1.send('actor/heal', { actorId: 'pc_jane', type: 'all' }));
  ok(got.length === 1 && /heals all their damage: Physical 3 → 0, Stun 1 → 0/.test(got[0]), `heal all (${got})`);
  got = await logged(() => gm.send('actor/damage', { actorId: 'pc_jane', amount: 1, type: 'P' }));
  ok(got.length === 0, 'the GM marking damage on a runner: no « Player » line');

  // Only the GM gets them.
  ok(lines(gm).every((e) => e.gmOnly), 'every « Player » line is GM only');
  ok(lines(p1).length === 0 && lines(p2).length === 0, 'players never get them');
  for (const c of [gm, p1, p2]) c.close();
} finally {
  srv.stop();
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
