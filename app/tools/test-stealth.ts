// Sneaking vs Perception tests: shared rules (shared/perception.ts) and the server actions of 26-stealth.ts on an isolated
// server (Lazarus PCs vs NPC guards created here, on a map with a wall, a light and dim / dark areas).
// Run: node tools/test-stealth.ts   (port 3220 or SR_TEST_PORT, exit code != 0 on failure)
import { PERCEPTION_MODS, cleanPerceptionMods, perceptionLines, isSpotted, visualEnv, teamwork, ENV_LINE_LABEL } from '../shared/perception.ts';
import { createVisionContext } from '../shared/vision.ts';
import { startServer, login, client, settle } from './test-client.ts';
import type { LogEntry, StealthCheck, Token } from '../shared/types.ts';

let failures = 0;
let passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗ ' + msg);
  }
}
async function expectFail(p: Promise<unknown>, re: RegExp, msg: string) {
  try {
    await p;
    ok(false, `${msg} (should have failed)`);
  } catch (e) {
    ok(re.test((e as Error).message), `${msg} — got: ${(e as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// Shared rules
// ---------------------------------------------------------------------------
ok(PERCEPTION_MODS.length === 6 && PERCEPTION_MODS.every((m) => m.page === 135), 'six rows of the Perception Test Modifiers table, p. 135');
ok(JSON.stringify(cleanPerceptionMods(['farAway', 'notNearby', 'nope', 'looking', 'looking'])) === JSON.stringify(['farAway', 'looking']), 'cleanPerceptionMods: known ids, no duplicates, far away replaces not nearby');
{
  const v = perceptionLines({ sense: 'visual', mods: ['looking', 'distracted'], env: -3 });
  ok(v.length === 3 && v.some((l) => l.label === 'looking for it' && l.value === 3) && v.some((l) => l.label === 'distracted' && l.value === -2) && v.some((l) => l.label === ENV_LINE_LABEL && l.value === -3), 'visual lines: rows + env');
  const h = perceptionLines({ sense: 'hearing', mods: ['interfering'], env: -6 });
  ok(h.length === 1 && h[0].label === 'interference' && h[0].value === -2, 'hearing: no env line');
}
ok(!isSpotted(2, 2) && isSpotted(3, 2) && !isSpotted(0, 0), 'a tie leaves the sneaker unnoticed');
{
  const tw = teamwork([{ hits: 5 }, { hits: 2 }], 3);
  ok(tw.dice === 3 && tw.limit === 2, 'teamwork: dice capped at the leader rating, +1 limit per assistant with hits');
  ok(teamwork([{ hits: 2 }, { hits: 0, glitch: true, critGlitch: true }], 4).limit === 0, 'teamwork: a critical glitch cancels the limit bonus');
  ok(teamwork([{ hits: 2, glitch: true }, { hits: 1 }], 4).limit === 1, 'teamwork: a glitching assistant gives no limit');
}
{
  // 10×3 dim map, a light at (1,1) radius 1: the far cells are dim (−3), cleared by low-light; dark map −6, thermo −3.
  const map = { width: 10, height: 3, tiles: ['..........', '..........', '..........'], lighting: 'dim' as const, lights: [{ id: 'l', x: 1, y: 1, radius: 1, on: true }], tokens: [] };
  const lit = createVisionContext(map).litRatio;
  ok(visualEnv({ map, from: { x: 0, y: 1 }, to: { x: 1, y: 1 }, litRatio: lit }).value === 0, 'visualEnv: lit cell 0');
  ok(visualEnv({ map, from: { x: 0, y: 1 }, to: { x: 9, y: 1 }, litRatio: lit }).value === -3, 'visualEnv: dim cell −3');
  ok(visualEnv({ map, from: { x: 0, y: 1 }, to: { x: 9, y: 1 }, litRatio: lit, senses: { lowLight: true } }).value === 0, 'visualEnv: low-light clears dim light');
  const dark = { ...map, lighting: 'dark' as const };
  const dl = createVisionContext(dark).litRatio;
  ok(visualEnv({ map: dark, from: { x: 0, y: 1 }, to: { x: 9, y: 1 }, litRatio: dl }).value === -6, 'visualEnv: total darkness −6');
  ok(visualEnv({ map: dark, from: { x: 0, y: 1 }, to: { x: 9, y: 1 }, litRatio: dl, senses: { lowLight: true } }).value === -6, 'visualEnv: low-light does not help in total darkness');
  ok(visualEnv({ map: dark, from: { x: 0, y: 1 }, to: { x: 9, y: 1 }, litRatio: dl, senses: { thermo: true } }).value === -3, 'visualEnv: thermographic lowers darkness one level');
  ok(visualEnv({ map: { ...map, weather: { visibility: 0, wind: 3 } }, from: { x: 0, y: 1 }, to: { x: 1, y: 1 }, litRatio: lit }).value === 0, 'visualEnv: wind does not count');
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3220, env: { SR_STEALTH_TEST: '1' } });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const pc = await client(srv.url, await login(srv.url, { role: 'player', name: 'Chris', characterId: 'pc_christopher' }));
  const pj = await client(srv.url, await login(srv.url, { role: 'player', name: 'Baptou', characterId: 'pc_jane' }));
  const npc = (name: string, perception: number, INT = 3) => gm.send<string>('actor/create', {
    type: 'npc', name, attributes: { INT, LOG: 6, WIL: 6, AGI: 3 }, skills: [{ id: 'perception', name: 'Perception', attr: 'INT', rating: perception }, { id: 'sneaking', name: 'Sneaking', attr: 'AGI', rating: 2 }],
  });
  const gA = await npc('Guard Alpha', 3);
  const gB = await npc('Guard Behind', 2);
  const gL = await npc('Guard Lowlight', 2);
  const gU = await npc('Guard Out', 2);
  const gF = await npc('Guard Friend', 2);
  const gX = await npc('Guard Astral', 2);

  // 40×30 dim map: a wall column at x = 20 (rows 1-8), a light at (30, 20). Sneaker at (5, 5).
  const mapId = await gm.send<string>('maps/create', { name: 'Stealth', width: 40, height: 30, fill: '.', lighting: 'dim' });
  const tiles = Array.from({ length: 30 }, (_, y) => Array.from({ length: 40 }, (_, x) => (x === 0 || y === 0 || x === 39 || y === 29 ? '#' : x === 20 && y >= 1 && y <= 8 ? '#' : '.')).join(''));
  await gm.send('maps/setTiles', { mapId, tiles });
  await gm.send('maps/addLight', { mapId, light: { x: 30, y: 20, radius: 3, on: true } });
  await gm.send('maps/setActive', { mapId });
  const normal = { lowLight: false, thermo: false };
  const add = (token: Partial<Token>) => gm.send<string>('maps/addToken', { mapId, token });
  const tC = await add({ actorId: 'pc_christopher', x: 5, y: 5 });
  const tJ = await add({ actorId: 'pc_jane', x: 3, y: 3 });
  const tA = await add({ actorId: gA, x: 12, y: 5, vision: normal });
  const tB = await add({ actorId: gB, x: 25, y: 5, vision: normal, hidden: true });
  const tL = await add({ actorId: gL, x: 5, y: 23, vision: { lowLight: true, thermo: false } });
  await add({ actorId: gU, x: 6, y: 6, vision: normal, status: ['inconscient'] });
  await add({ actorId: gF, x: 7, y: 7, vision: normal, disposition: 'ally' });
  await add({ actorId: gX, x: 8, y: 8, vision: normal, astral: true });
  await add({ name: 'Crate', x: 9, y: 9 });
  await settle();
  ok(gm.state.stealth && Array.isArray(gm.state.stealth.checks), 'state.stealth created');

  // Validation
  await expectFail(pc.send('stealth/sneak', { mapId, tokenId: tJ }), /yours/, 'a player cannot sneak another player’s token');
  await gm.send('maps/update', { mapId, patch: { movementLocked: true } });
  await expectFail(pc.send('stealth/sneak', { mapId, tokenId: tC }), /locked/, 'not while movement is locked');
  await gm.send('maps/update', { mapId, patch: { movementLocked: false } });
  await expectFail(pc.send('stealth/resolve', { checkId: 'x', observers: [] }), /GM|MJ/i, 'resolve is GM only');

  // Sneak: candidates
  await gm.send('stealth/testDice', { sneaker: [5, ...Array(39).fill(2)] });
  const s1 = await pc.send<{ checkId: string; hits: number }>('stealth/sneak', { mapId, tokenId: tC });
  await settle();
  ok(s1.hits === 1, `sneaker hits loaded (got ${s1.hits})`);
  const c1 = gm.state.stealth!.checks.find((c: StealthCheck) => c.id === s1.checkId)!;
  ok(c1?.status === 'gm', 'check waits for the GM');
  const cand = (id: string) => c1.candidates!.find((x) => x.tokenId === id);
  ok(c1.candidates!.length === 3, `candidates: the three active guards only (got ${c1.candidates!.map((x) => x.name).join(', ')})`);
  ok(cand(tA)?.sees === true && cand(tA)?.meters === 7, `guard with line of sight sees (${JSON.stringify(cand(tA))})`);
  ok(cand(tB)?.sees === false, 'guard behind the wall does not see');
  ok(cand(tL)?.sees === true, 'low-light guard sees far in dim light');
  ok(cand(tA)?.env === -3 && cand(tL)?.env === 0, `visual env −3 in dim light, 0 with low-light (got ${cand(tA)?.env}, ${cand(tL)?.env})`);
  const logOf = (id: string) => gm.state.log.find((e: LogEntry) => e.id === id)!;
  ok(logOf(c1.logId)?.roll?.stealth?.checkId === c1.id && !logOf(c1.logId).gmOnly, 'Sneaking roll logged, visible, tagged roll.stealth');
  ok(pc.state.log.some((e: LogEntry) => e.id === c1.logId), 'the player sees their Sneaking roll');

  // Player view
  const pv = pc.state.stealth!.checks.find((c: StealthCheck) => c.id === s1.checkId);
  ok(pv && pv.candidates === undefined && pv.results === undefined && pv.status === 'gm', 'player view: status, no candidates');
  ok(!pj.state.stealth!.checks.some((c: StealthCheck) => c.id === s1.checkId), 'other players do not see the check');

  // One open check per token
  const s2 = await pc.send<{ checkId: string }>('stealth/sneak', { mapId, tokenId: tC });
  await settle();
  ok(gm.state.stealth!.checks.find((c: StealthCheck) => c.id === s1.checkId)!.status === 'dropped', 'a new check drops the open one');

  // Resolve: perception lines; tie = not spotted, more hits = spotted.
  const sneakHits = gm.state.stealth!.checks.find((c: StealthCheck) => c.id === s2.checkId)!.hits;
  const plain = await gm.send<any>('dice/roll', { actorId: gA, skillId: 'perception', conditions: ['perception-visual'] });
  const loaded = (hits: number) => [...Array(hits).fill(5), ...Array(40 - hits).fill(2)];
  await gm.send('stealth/testDice', { observers: [loaded(sneakHits), loaded(sneakHits)] });
  const r1 = await gm.send<any>('stealth/resolve', {
    checkId: s2.checkId, observers: [{ tokenId: tA, sense: 'visual', mods: ['looking'] }, { tokenId: tB, sense: 'hearing', mods: ['interfering'] }],
  });
  await settle();
  const ra = r1.results.find((x: any) => x.tokenId === tA);
  const rb = r1.results.find((x: any) => x.tokenId === tB);
  const la = logOf(ra.logId).roll!;
  const lb = logOf(rb.logId).roll!;
  ok(la.pool === plain.pool + 3 - 3, `visual observer pool = plain ${plain.pool} + looking 3 + env −3 (got ${la.pool}: ${la.breakdown})`);
  ok(/looking for it \+3/.test(la.breakdown!) && /env\. \(visibility, light\) −3/.test(la.breakdown!), 'visual breakdown names the row and the env line');
  ok(/interference −2/.test(lb.breakdown!) && !/env\./.test(lb.breakdown!), 'hearing observer: no env line');
  ok(la.secret && logOf(ra.logId).gmOnly && la.limitLabel === 'mental', 'observer roll secret, Mental limit');
  ok(ra.hits === sneakHits && !ra.spotted, `tie (${ra.hits} vs ${sneakHits}): not spotted`);
  ok(!pc.state.log.some((e: LogEntry) => e.id === ra.logId), 'observer rolls never reach the player');
  ok(gm.state.stealth!.checks.find((c: StealthCheck) => c.id === s2.checkId)!.status === 'rolled', 'status rolled');
  ok(!(gm.state.maps[mapId].tokens.find((x: Token) => x.id === tC)!.status || []).includes('caché'), 'nothing changes on the map yet');
  const pv2 = pc.state.stealth!.checks.find((c: StealthCheck) => c.id === s2.checkId)!;
  ok(pv2.status === 'rolled' && pv2.results === undefined, 'player view: status rolled, no results');

  // Settle hidden → 'caché'
  await gm.send('stealth/settle', { checkId: s2.checkId, outcome: 'hidden' });
  await settle();
  ok((gm.state.maps[mapId].tokens.find((x: Token) => x.id === tC)!.status || []).includes('caché'), 'hidden: token status caché');
  ok(pc.state.log.some((e: LogEntry) => e.i18n?.key === '{name} slips by unnoticed.'), 'everyone reads « slips by unnoticed »');
  ok(pc.state.stealth!.checks.find((c: StealthCheck) => c.id === s2.checkId)!.outcome === 'hidden', 'player sees the outcome');

  // Teamwork: assistants first (all hits; a critical glitch), the leader gets capped dice and no limit bonus.
  await gm.send('stealth/testDice', { sneaker: [2] });
  const s3 = await pc.send<{ checkId: string }>('stealth/sneak', { mapId, tokenId: tC });
  const leaderPlain = await gm.send<any>('dice/roll', { actorId: gA, skillId: 'perception', conditions: ['perception-hearing'] });
  await gm.send('stealth/testDice', { observers: [Array(40).fill(5), Array(40).fill(1), Array(40).fill(5)] });
  const r3 = await gm.send<any>('stealth/resolve', {
    checkId: s3.checkId, teamwork: true, leaderId: tA,
    observers: [{ tokenId: tA, sense: 'hearing' }, { tokenId: tL, sense: 'hearing' }, { tokenId: tB, sense: 'hearing' }],
  });
  await settle();
  const leader = r3.results.find((x: any) => x.leader);
  const crit = r3.results.find((x: any) => x.tokenId === tB);
  ok(leader?.tokenId === tA && r3.results.filter((x: any) => x.assist).length === 2, 'leader and two assistants');
  ok(crit?.critGlitch && crit.hits === 0, 'the second assistant critically glitched');
  const ll = logOf(leader.logId).roll!;
  ok(ll.pool === leaderPlain.pool + 3 && /teamwork \+3/.test(ll.breakdown!), `leader +3 dice (assistant hits capped at Perception 3) (got ${ll.pool}: ${ll.breakdown})`);
  ok(!/teamwork/.test(ll.limitBreakdown || ''), 'critical glitch: no limit bonus');
  ok(r3.results.every((x: any) => x.spotted === leader.spotted) && leader.spotted, 'the team spots together');
  // Without the critical glitch: +1 limit per assistant with hits.
  await gm.send('stealth/drop', { checkId: s3.checkId });
  const s4 = await pc.send<{ checkId: string }>('stealth/sneak', { mapId, tokenId: tC });
  await gm.send('stealth/testDice', { observers: [[5, 2, 2, 2, 2, 2], Array(40).fill(5)] });
  const r4 = await gm.send<any>('stealth/resolve', { checkId: s4.checkId, teamwork: true, observers: [{ tokenId: tA, sense: 'hearing' }, { tokenId: tB, sense: 'hearing' }] });
  await settle();
  const l4 = r4.results.find((x: any) => x.leader);
  ok(l4?.tokenId === tA, 'leader = highest Perception pool by default');
  ok(/teamwork \+1/.test(logOf(l4.logId).roll!.limitBreakdown || ''), `assistant with a hit: limit +1 (got ${logOf(l4.logId).roll!.limitBreakdown})`);

  // Settle spotted → 'caché' removed; the hidden spotter is « someone » for players, named for the GM.
  await gm.send('stealth/settle', { checkId: s4.checkId, outcome: 'spotted', spottedBy: [tB] });
  await settle();
  ok(!(gm.state.maps[mapId].tokens.find((x: Token) => x.id === tC)!.status || []).includes('caché'), 'spotted: caché removed');
  ok(gm.state.log.some((e: LogEntry) => e.gmOnly && e.i18n?.key === '{name} is spotted by {who}!' && e.i18n.params?.who === 'Guard Behind'), 'GM log names the spotter');
  ok(pc.state.log.some((e: LogEntry) => e.i18n?.key === '{name} is spotted by someone!'), 'player log: « someone »');
  ok(!JSON.stringify(pc.state.log).includes('Guard Behind') && !JSON.stringify(pj.state.log).includes('Guard Behind'), 'hidden NPC name kept out of player logs');
  const pv4 = pc.state.stealth!.checks.find((c: StealthCheck) => c.id === s4.checkId)!;
  ok(pv4.outcome === 'spotted' && pv4.spottedBy === undefined && pv4.results === undefined, 'player view: outcome, no spotters');
  await expectFail(gm.send('stealth/settle', { checkId: s4.checkId, outcome: 'hidden' }), /already settled/, 'a settled check cannot be settled again');

  // Total darkness: −6, thermographic −3 (recomputed at resolve).
  await gm.send('maps/update', { mapId, patch: { lighting: 'dark' } });
  await gm.send('maps/updateToken', { mapId, tokenId: tL, patch: { vision: { lowLight: false, thermo: true } } });
  const s5 = await pc.send<{ checkId: string }>('stealth/sneak', { mapId, tokenId: tC });
  await settle();
  const c5 = gm.state.stealth!.checks.find((c: StealthCheck) => c.id === s5.checkId)!;
  const e5 = (id: string) => c5.candidates!.find((x) => x.tokenId === id)?.env;
  ok(e5(tA) === -6 && e5(tL) === -3, `dark: −6, thermographic −3 (got ${e5(tA)}, ${e5(tL)})`);
  await pc.send('stealth/drop', { checkId: s5.checkId });
  await settle();
  ok(gm.state.stealth!.checks.find((c: StealthCheck) => c.id === s5.checkId)!.status === 'dropped', 'the player can drop their own check');
} finally {
  srv.stop();
}

console.log(`${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
