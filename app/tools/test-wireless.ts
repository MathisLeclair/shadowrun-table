// Wireless switches, « Player » log, other characters' PANs, hacking a player character's devices: node tools/test-wireless.ts  (port 3717, exit code != 0 on failure)
import { wirelessDevices, panDevices, hasDni, wirelessSwitchAction } from '../shared/matrix.ts';
import type { Actor, LogEntry } from '../shared/types.ts';
import { startServer, login, client, settle } from './test-client.ts';

const PORT = Number(process.env.SR_TEST_PORT) || 3717;
let failures = 0;
let passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗', msg);
  }
}
async function rejects(p: Promise<unknown>, re: RegExp, msg: string) {
  try {
    await p;
    ok(false, `${msg} (should have failed)`);
  } catch (e) {
    ok(re.test((e as Error).message), `${msg} — got: ${(e as Error).message}`);
  }
}

// --- Pure rules
const EYES = { id: 'x1', kind: 'cyberware', name: 'Cybereyes Rating 2' };
const GUN = { id: 'w1', kind: 'ranged', name: 'Ares Predator V', accessories: [{ name: 'Smartgun System, Internal' }] };
const LINK = { id: 'c1', name: 'Hermes Ikon', category: 'Commlinks' };
const sheet = { type: 'pc', augmentations: [EYES], weapons: [{ ...GUN, wirelessOff: true }], gear: [LINK] } as unknown as Actor;
const devs = wirelessDevices(sheet);
ok(devs.length === 2 && devs.every((d) => d.list), `wirelessDevices: eyes + smartgun, commlink aside (${devs.map((d) => d.id)})`);
ok(devs.find((d) => d.id === 'w1')?.off === true && !devs.find((d) => d.id === 'x1')?.off, 'wirelessDevices flags the switched-off ones');
ok(panDevices(sheet).map((d) => d.id).join() === 'x1', 'panDevices leaves the switched-off ones out');
ok(!hasDni(sheet) && wirelessSwitchAction(sheet) === 'simple', 'no DNI: Simple Action (SR5 p. 164)');
ok(hasDni({ ...sheet, augmentations: [{ id: 'x2', kind: 'cyberware', name: 'Datajack' }] } as unknown as Actor), 'datajack: DNI (SR5 p. 222)');
ok(hasDni({ ...sheet, gear: [{ id: 'g9', name: 'Trodes' }] } as unknown as Actor), 'trodes: DNI');
ok(hasDni(sheet, { online: true, mode: 'hot' }) && wirelessSwitchAction(sheet, { online: true, mode: 'cold' }) === 'free', 'VR: DNI, Free Action (SR5 p. 421)');

// --- Server (Lazarus table: Jane has a commlink, Bricks a deck and a datajack)
const srv = await startServer({ port: PORT, env: { SR_MATRIX_TEST: '1' } });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Joueuse Jane', characterId: 'pc_jane' }));
  const p2 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Joueur Bricks', characterId: 'pc_bricks' }));
  await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'augmentations', item: EYES });
  await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'weapons', item: GUN });
  await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'gear', item: { id: 'g1', name: 'Flashlight', category: 'Misc' } });
  await settle();
  const jane = () => gm.state.actors.pc_jane;
  const eyesId = jane().augmentations.find((a) => a.name === EYES.name)!.id;
  const playerLog = (c: typeof gm): LogEntry[] => (c.state.log || []).filter((e) => e.category === 'player');

  // One device, then all of them; a teammate cannot switch them.
  await rejects(p2.send('matrix/wireless', { actorId: 'pc_jane', list: 'augmentations', itemId: eyesId, on: false }), /not yours|pas à vous/i, 'another player cannot switch Jane’s devices');
  await rejects(p1.send('matrix/wireless', { actorId: 'pc_jane', list: 'gear', itemId: jane().gear.find((g) => g.name === 'Flashlight')!.id, on: false }), /no wireless|pas de sans fil/i, 'an analog item has no wireless');
  let r = await p1.send('matrix/wireless', { actorId: 'pc_jane', list: 'augmentations', itemId: eyesId, on: false });
  await settle();
  ok(r.changed === 1 && jane().augmentations.find((a) => a.id === eyesId)?.wirelessOff === true, 'matrix/wireless: one device off');
  r = await p1.send('matrix/wirelessAll', { actorId: 'pc_jane', on: false });
  await settle();
  const offNow = wirelessDevices(jane());
  ok(r.changed >= 1 && offNow.length > 0 && offNow.every((d) => d.off), `matrix/wirelessAll off: every device off (${r.changed} switched)`);
  ok(jane().gear.filter((g) => /commlink/i.test(g.name + (g.category || ''))).every((g) => !g.wirelessOff), 'the commlink is kept');
  r = await p1.send('matrix/wirelessAll', { actorId: 'pc_jane', on: true });
  await settle();
  ok(r.changed === offNow.length && wirelessDevices(jane()).every((d) => !d.off), 'matrix/wirelessAll on: all back on');

  // « Player » log: GM only, Simple Action without DNI.
  const gmLines = playerLog(gm);
  ok(gmLines.length === 3 && gmLines.every((e) => e.gmOnly), `GM sees 3 « Player » lines (${gmLines.length})`);
  ok(/Simple Action/.test(gmLines[0].text) && /Cybereyes/.test(gmLines[0].text), `line names the device and the action (${gmLines[0].text})`);
  ok(playerLog(p1).length === 0 && !(p1.state.log || []).some((e) => /wireless/i.test(e.text)), 'the player does not get them');

  // Gear on / off and PAN mode go to « Player » too.
  await p1.send('actor/updateItem', { actorId: 'pc_jane', list: 'gear', itemId: jane().gear.find((g) => g.name === 'Flashlight')!.id, patch: { active: true } });
  await p1.send('matrix/setPan', { actorId: 'pc_jane', mode: 'silent' });
  await settle();
  const last = playerLog(gm).slice(-2);
  ok(/Flashlight/.test(last[0]?.text || '') && last[1]?.kind === 'matrix' && last[1]?.matrix?.event === 'pan', 'gear switch and PAN mode are « Player » lines');
  ok(!(p2.state.log || []).some((e) => e.matrix?.event === 'pan'), 'teammates no longer see the PAN switch');

  // Bricks' player: Jane is silent and not spotted, then spotted (a mark on her persona), then offline.
  ok(p2.state.matrix?.panStatus?.pc_jane === 'unspotted', `silent, not spotted (${p2.state.matrix?.panStatus?.pc_jane})`);
  ok(!p1.state.matrix?.panStatus?.pc_jane, 'no status for one’s own character');
  await gm.send('matrix/setMarks', { actorId: 'pc_bricks', targetId: 'persona:pc_jane', name: 'Jane', count: 1 });
  await settle();
  ok(p2.state.matrix?.panStatus?.pc_jane === 'silent', `silent, spotted by Bricks (${p2.state.matrix?.panStatus?.pc_jane})`);
  await p1.send('matrix/setPan', { actorId: 'pc_jane', mode: 'offline' });
  await settle();
  ok(p2.state.matrix?.panStatus?.pc_jane === 'offline', 'offline: no icon');
  await p1.send('matrix/setPan', { actorId: 'pc_jane', mode: 'online' });
  await settle();
  ok(p2.state.matrix?.panStatus?.pc_jane === 'online', 'online: visible');

  // Bricks (datajack): a Free Action.
  const bricksDev = wirelessDevices(gm.state.actors.pc_bricks)[0];
  if (bricksDev) {
    await p2.send('matrix/wireless', { actorId: 'pc_bricks', list: bricksDev.list, itemId: bricksDev.id, on: false });
    await settle();
    ok(/Free Action/.test(playerLog(gm).slice(-1)[0]?.text || ''), 'datajack: Free Action');
  } else ok(false, 'Bricks has a wireless device');

  // Hacking a player character's devices: Perception offers them as for an NPC (SR5 p. 235), the owner sees the monitor.
  const eyesKey = `pan:pc_jane:${eyesId}`;
  await gm.send('matrix/testDice', { mode: 'actor' });
  await p2.send('matrix/connect', { actorId: 'pc_bricks', mode: 'hot' });
  await settle();
  const perceive = async (targetId: string): Promise<string[]> => {
    await p2.send('matrix/action', { actorId: 'pc_bricks', actionId: 'matrixPerception', targetId });
    await settle();
    const rv = Object.values(gm.state.matrix.reveals || {}).sort((a, b) => b.at - a.at)[0];
    const ids = (rv?.options || []).map((o) => o.id);
    if (rv) await gm.send('matrix/reveal', { revealId: rv.id, optionIds: ids.filter((id) => id === eyesKey && targetId !== 'none') });
    await settle();
    return ids;
  };
  // Off the map in a fight: the other fighters, player characters included, never the decker; offline ones have no icon.
  const mapTokens = Object.values(gm.state.maps || {}).some((m) => (m?.tokens || []).some((x) => x.actorId === 'pc_bricks'));
  ok(!mapTokens, 'Bricks has no token: the fight stands in for « around »');
  await gm.send('combat/start', { includeMapTokens: false });
  await gm.send('combat/add', { actorIds: ['pc_bricks', 'pc_jane'] });
  await settle();
  let ids = await perceive('none');
  ok(ids.includes(eyesKey) && !ids.some((id) => id.includes('pc_bricks')), `look around in a fight: Jane's cybereyes, not Bricks' own gear (${ids})`);
  await p1.send('matrix/setPan', { actorId: 'pc_jane', mode: 'silent' });
  ids = await perceive('none');
  ok(ids.includes('silent-icon:pc_jane') && !ids.includes(eyesKey), `look around, Jane silent: only that an icon is there (${ids})`);
  await p1.send('matrix/setPan', { actorId: 'pc_jane', mode: 'offline' });
  ids = await perceive('none');
  ok(!ids.some((id) => id.includes('pc_jane')), `look around, Jane offline: nothing (${ids})`);
  await p1.send('matrix/setPan', { actorId: 'pc_jane', mode: 'online' });
  await gm.send('combat/end', {});
  await settle();

  await rejects(p2.send('matrix/action', { actorId: 'pc_bricks', actionId: 'dataSpike', targetId: eyesKey }), /Spot this device/, 'not spotted yet: no Data Spike');
  ids = await perceive('persona:pc_jane');
  ok(ids.includes(eyesKey), `Matrix Perception on a player character offers the cybereyes (${ids})`);
  ok(!p1.state.matrix.pans?.pc_jane, 'nothing hacked yet: no state for the owner');
  await p2.send('matrix/action', { actorId: 'pc_bricks', actionId: 'dataSpike', targetId: eyesKey });
  await settle();
  const mine = p1.state.matrix.pans?.pc_jane?.[eyesId];
  ok(mine?.bricked && mine.damage === 9, `the owner sees the cybereyes' monitor: 9/9, bricked (${mine?.damage})`);
  ok(!p2.state.matrix.pans?.pc_jane && p2.state.matrix.personas.pc_bricks.scans?.pc_jane?.devices.find((d) => d.id === eyesId)?.state?.bricked, 'the decker gets it from the scan only');
  await p2.send('matrix/action', { actorId: 'pc_bricks', actionId: 'controlDevice', targetId: eyesKey }).catch(() => {});
  await settle();
  ok(p1.state.matrix.pans?.pc_jane?.[eyesId]?.controlledBy === null, 'the owner is not told who controls a device');
  await rejects(p1.send('matrix/panReset', { actorId: 'pc_jane', deviceId: eyesId }), /GM/, 'the owner cannot repair it with the GM button');
  await gm.send('matrix/panReset', { actorId: 'pc_jane', deviceId: eyesId });
  await settle();
  ok(!p1.state.matrix.pans?.pc_jane?.[eyesId], 'GM repair clears it for the owner');
  for (const c of [gm, p1, p2]) c.close();
} finally {
  srv.stop();
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
