// Loot pools test (41-loot, issue #105): node tools/test-loot.ts — isolated server on port 3480 (LOOT_TEST_PORT), exit code ≠ 0 on failure.
// GM opens a pool from NPCs, edits it, hands it out (items leave the NPC, keep their origin), shares a pool, players claim,
// the GM confirms the split; players only see shared pools, without the GM note.
import { startServer, login, client, settle } from './test-client.ts';
import type { TestClient } from './test-client.ts';
import type { Actor } from '../shared/types.ts';

const PORT = Number(process.env.LOOT_TEST_PORT) || 3480;
const PREDATOR = '971c711b-db32-4339-9203-865ef38f350e'; // Ares Predator V, 725 ¥, 5R
const JACKET = '36a4cd30-c32c-44d0-847a-0c15fb51072a'; // Armor Jacket
const AMMO = 'b2a0b340-c793-4322-8422-8b03d18a6fae'; // Ammo: Regular Ammo (packs of 10)
const MEDKIT = 'ae9c37df-6d82-44c1-aa21-6c87e45e2dc1';
const COMMLINK = '89a0f3c9-5ef6-41cd-981f-4ac690ee2ab3'; // Meta Link

let failures = 0;
let passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗', msg);
  }
}
async function rejects(promise: Promise<unknown>, re: RegExp, msg: string) {
  try {
    await promise;
    ok(false, `${msg} (should have failed)`);
  } catch (e) {
    ok(re.test((e as Error).message), `${msg} — got: ${(e as Error).message}`);
  }
}

const baseActor = (id: string, name: string, extra?: Record<string, unknown>) => ({
  id, type: 'pc', name, metatype: 'Humain',
  attributes: { BOD: 3, AGI: 4, REA: 4, STR: 3, WIL: 3, LOG: 3, INT: 4, CHA: 5, EDG: 3, ESS: 6 },
  condition: { physical: 0, stun: 0, overflow: 0 }, edge: { current: 3 },
  skills: [], knowledge: [], qualities: [], powers: [], spells: [], weapons: [], armor: [], augmentations: [], gear: [], vehicles: [],
  contacts: [], sins: [], karma: 0, karmaTotal: 0, nuyen: 1000, streetCred: 0, notoriety: 0, publicAwareness: 0, history: [],
  ...extra,
});
const guard = (id: string, name: string) => baseActor(id, name, {
  type: 'npc', nuyen: 350, npc: { professionalRating: 3, loot: 'Badge and lab keycard', tactics: 'Shoots first' },
  weapons: [
    { id: 'w_pred', name: 'Ares Predator V', catalogId: PREDATOR, category: 'Heavy Pistols', kind: 'ranged', skill: 'pistols', accuracy: 5, damage: '8P', ap: -1, mode: 'SA', rc: 0, ammo: '15(c)', reach: 0, ammoLoaded: 9, equipped: true, location: 'holster' },
    { id: 'w_spur', name: 'Spurs', category: 'Cyberweapon', kind: 'melee', skill: 'unarmed', accuracy: 'Physical', damage: '(STR+3)P', ap: -2, mode: '', rc: 0, ammo: '', reach: 0, augId: 'aug_spur' },
  ],
  armor: [{ id: 'a_jacket', name: 'Armor Jacket', catalogId: JACKET, rating: 12, equipped: true }],
  augmentations: [{ id: 'aug_spur', name: 'Spurs', kind: 'cyberware', grade: 'standard', essence: 0.3 }],
  gear: [
    { id: 'g_ammo', name: 'Ammo: Regular Ammo', catalogId: AMMO, category: 'Ammunition', qty: 30 },
    { id: 'g_comm', name: 'Meta Link', catalogId: COMMLINK, category: 'Commlinks', qty: 1 },
  ],
  matrix: { device: 'Meta Link', rating: 1, attack: 0, sleaze: 0, dataProcessing: 1, firewall: 1, programs: [], gearId: 'g_comm' },
});

const state = {
  version: 1,
  config: { gmPassword: 'lazarus', campaignName: 'Loot test' },
  users: {},
  log: [],
  actors: {
    pc_jane: baseActor('pc_jane', 'Jane', { containers: [{ id: 'bag1', name: 'Backpack', kind: 'bag' }] }),
    pc_bricks: baseActor('pc_bricks', 'Bricks'),
    npc_g1: guard('npc_g1', 'Guard 1'),
    npc_g2: guard('npc_g2', 'Guard 2'),
  },
};

const srv = await startServer({ port: PORT, legacyState: state });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const jane = await client(srv.url, await login(srv.url, { role: 'player', name: 'Baptiste', characterId: 'pc_jane' }));
  const bricks = await client(srv.url, await login(srv.url, { role: 'player', name: 'Sploadie', characterId: 'pc_bricks' }));
  await settle();
  const A = (c: TestClient, id: string): Actor => c.state.actors[id] as Actor;
  const pool = (c: TestClient, id: string) => c.state.loot?.pools.find((p) => p.id === id);

  console.log('• open a pool from an NPC');
  ok(Array.isArray(gm.state.loot?.pools) && gm.state.loot!.pools.length === 0, 'empty loot state');
  await rejects(jane.send('loot/open', { actorIds: ['npc_g1'] }), /GM|MJ|allowed|réservé/i, 'players cannot open a pool');
  await rejects(gm.send('loot/open', { actorIds: ['pc_bricks'] }), /Only NPCs can be looted/, 'a PC is not looted');
  let r = await gm.send('loot/open', { actorIds: ['npc_g1'] });
  await settle();
  let p1 = pool(gm, r.poolId)!;
  const byItem = (id: string) => p1.lines.find((l) => l.sourceItemId === id);
  ok(p1 && p1.name === 'Guard 1' && p1.note === 'Badge and lab keycard', `pool named after the NPC, its « Loot » text as GM note (${p1?.name} / ${p1?.note})`);
  ok(p1.lines.length === 5, `weapon, armor, ammo, commlink, nuyen (${p1.lines.map((l) => l.item?.name || l.kind).join(', ')})`);
  ok(!byItem('w_spur') && !p1.lines.some((l) => l.list === ('augmentations' as never)), 'implants and implant weapons left out');
  const pred = byItem('w_pred')!;
  ok(pred.item && (pred.item as { ammoLoaded?: number }).ammoLoaded === 9 && !(pred.item as { location?: string }).location && (pred.item as { equipped?: boolean }).equipped === false, 'weapon snapshot: ammo left in it, no holster, not ready');
  ok(byItem('g_ammo')!.qty === 30 && byItem('nuyen')!.qty === 350, 'spare rounds and the nuyen');
  ok(!jane.state.loot?.pools.length, 'players do not see an unshared pool');
  r = await gm.send('loot/open', { actorIds: ['npc_g1'] });
  await settle();
  ok(pool(gm, r.poolId)!.lines.length === 0, 'opening the same body again: nothing listed twice');
  await gm.send('loot/discard', { poolId: r.poolId });

  console.log('• edit the pool');
  const poolId = p1.id;
  await gm.send('loot/updateLine', { poolId, lineId: byItem('g_ammo')!.id, qty: 99 });
  await gm.send('loot/updateLine', { poolId, lineId: pred.id, hot: true });
  await settle();
  p1 = pool(gm, poolId)!;
  ok(byItem('g_ammo')!.qty === 30, 'an NPC stack cannot grow beyond what the body carries');
  ok(byItem('w_pred')!.hot === true, 'line marked hot');
  r = await gm.send('loot/addLine', { poolId, ref: MEDKIT, rating: 3 });
  const custom = await gm.send('loot/addLine', { poolId, custom: { name: 'Prototype chip', list: 'gear', category: 'Data', value: 5000, avail: '12f' }, hot: true });
  await gm.send('loot/addLine', { poolId, nuyen: 150 });
  await rejects(gm.send('loot/addLine', { poolId, ref: 'nope' }), /not in the catalog/, 'unknown catalog item refused');
  await settle();
  p1 = pool(gm, poolId)!;
  const medkit = p1.lines.find((l) => l.id === r.lineIds[0])!;
  ok(medkit && medkit.list === 'gear' && (medkit.item as { rating?: number }).rating === 3 && medkit.from === 'Guard 1', `catalog item added (${medkit?.item?.name})`);
  const chip = p1.lines.find((l) => l.id === custom.lineIds[0])!;
  ok(chip.hot && (chip.item as { avail?: string; paid?: number }).avail === '12F' && (chip.item as { paid?: number }).paid === 5000, 'custom item: value and Availability, hot');
  await gm.send('loot/removeLine', { poolId, lineId: byItem('g_comm')!.id });
  await settle();
  p1 = pool(gm, poolId)!;
  ok(!byItem('g_comm'), 'line removed (stays on the NPC)');

  console.log('• hand out to the runner who searched');
  await rejects(jane.send('loot/give', { poolId, actorId: 'pc_jane' }), /GM|MJ|allowed|réservé/i, 'players cannot hand out');
  const nuyenLine = p1.lines.find((l) => l.sourceItemId === 'nuyen')!;
  r = await gm.send('loot/give', { poolId, actorId: 'pc_jane', lineIds: [pred.id, byItem('g_ammo')!.id, nuyenLine.id], qtys: { [byItem('g_ammo')!.id]: 20 }, containerId: 'bag1' });
  await settle();
  const j = A(gm, 'pc_jane');
  const w = j.weapons.find((x) => x.catalogId === PREDATOR)!;
  ok(w && w.loot?.from === 'Guard 1' && w.loot.hot === true && w.loot.poolId === poolId && w.location === 'bag1' && w.id !== 'w_pred', `weapon in the backpack with its origin (${JSON.stringify(w?.loot)})`);
  const ammo = j.gear.find((x) => x.catalogId === AMMO)!;
  ok(ammo && ammo.qty === 20 && ammo.loot?.from === 'Guard 1', 'part of the ammo stack handed out');
  ok(j.nuyen === 1350, `nuyen added (${j.nuyen})`);
  const g1 = A(gm, 'npc_g1');
  ok(!g1.weapons.some((x) => x.id === 'w_pred') && g1.gear.find((x) => x.id === 'g_ammo')!.qty === 10 && g1.nuyen === 0, 'taken from the NPC (no duplicate loot)');
  ok(g1.weapons.some((x) => x.id === 'w_spur') && g1.gear.some((x) => x.id === 'g_comm'), 'the rest stays on the NPC');
  ok(typeof g1.npc?.looted === 'number', 'NPC marked looted');
  p1 = pool(gm, poolId)!;
  ok(byItem('g_ammo')!.qty === 10 && !byItem('w_pred') && !byItem('nuyen'), 'pool keeps the rest of the stack');
  const h = j.history[j.history.length - 1];
  ok(h?.i18n?.key === 'Loot from {from}: {items}' && h.nuyen === 350 && h.account === 'cash', `history line with the nuyen (${h?.text})`);
  ok(gm.state.log.some((e) => e.kind === 'shop' && e.i18n?.key === '{actor} takes from {from}: {items}'), 'log line');
  ok(A(jane, 'pc_jane').weapons.some((x) => x.loot?.from === 'Guard 1'), 'the player sees the origin on the item');
  await rejects(gm.send('loot/give', { poolId, actorId: 'pc_jane', containerId: 'nope' }), /Container not found/, 'unknown container refused');

  console.log('• party table: claims and split');
  await rejects(jane.send('loot/claim', { poolId, lineId: medkit.id, actorId: 'pc_jane' }), /not found/, 'cannot claim from an unshared pool');
  await gm.send('loot/update', { poolId, shared: true });
  await settle();
  const seen = pool(jane, poolId)!;
  ok(seen && seen.lines.length === p1.lines.length && !('note' in seen), 'shared pool seen by players, without the GM note');
  await jane.send('loot/claim', { poolId, lineId: medkit.id, actorId: 'pc_jane' });
  await rejects(bricks.send('loot/claim', { poolId, lineId: medkit.id, actorId: 'pc_bricks' }), /Already claimed by Jane/, 'cannot take over another runner’s claim');
  await rejects(bricks.send('loot/claim', { poolId, lineId: chip.id, actorId: 'pc_jane' }), /not your character/, 'cannot claim for someone else’s runner');
  await bricks.send('loot/claim', { poolId, lineId: chip.id, actorId: 'pc_bricks' });
  await settle();
  ok(pool(gm, poolId)!.lines.find((l) => l.id === chip.id)!.claim?.actorId === 'pc_bricks', 'claim recorded');
  r = await gm.send('loot/confirm', { poolId });
  await settle();
  ok(r.given === 2, 'GM confirms the split');
  ok(A(gm, 'pc_jane').gear.some((x) => x.catalogId === MEDKIT && x.loot?.from === 'Guard 1'), 'Jane gets the medkit');
  const bChip = A(gm, 'pc_bricks').gear.find((x) => x.name === 'Prototype chip')!;
  ok(bChip && bChip.loot?.hot === true && (bChip as { avail?: string }).avail === '12F', 'Bricks gets the hot chip');
  r = await gm.send('loot/give', { poolId, actorId: 'pc_bricks' });
  await settle();
  ok(r.closed === true && !pool(gm, poolId), 'pool closed once everything is handed out');

  console.log('• several bodies, empty stash');
  r = await gm.send('loot/open', { actorIds: ['npc_g1', 'npc_g2'] });
  await settle();
  const p2 = pool(gm, r.poolId)!;
  ok(p2.name === 'Guard 1, Guard 2' && p2.sourceActorIds.length === 2 && /\*\*Guard 2\*\*/.test(p2.note || ''), 'two NPCs in one pool');
  ok(p2.lines.some((l) => l.sourceActorId === 'npc_g1' && l.sourceItemId === 'g_comm') && !p2.lines.some((l) => l.sourceActorId === 'npc_g1' && l.sourceItemId === 'g_ammo') && p2.lines.some((l) => l.sourceActorId === 'npc_g2'), 'what is left on Guard 1 + all of Guard 2');
  r = await gm.send('loot/open', {});
  await settle();
  const stash = pool(gm, r.poolId)!;
  ok(stash.lines.length === 0 && stash.name === 'Planque' && !stash.sourceActorIds.length, 'empty pool, named in the table language (French: « Planque »)');
  await gm.send('loot/update', { poolId: stash.id, name: 'Car trunk' });
  await settle();
  ok(pool(gm, stash.id)!.name === 'Car trunk', 'renamed');

  const errors = srv.output().split('\n').filter((l) => /\[action|Error|failed/i.test(l));
  ok(!errors.length, `no server errors: ${errors.join(' | ')}`);
  gm.close();
  jane.close();
  bricks.close();
} catch (err) {
  failures++;
  console.error('Test crashed:', err);
  console.error(srv.output());
} finally {
  srv.stop();
}
console.log(`\n${passes} ok, ${failures} failure(s)`);
process.exit(failures ? 1 : 0);
