// Run stamps test: node tools/test-runs.ts  (isolated server on port 3274, exit code != 0 on failure)
// actor.runs (« passport » of completed runs) linked to actor.history entries; history entry ids (server/lib/history.ts).
import { startServer, login, client, settle } from './test-client.ts';
import { runPayout, stampTilt, initials } from '../shared/runs.ts';
import { addHistory, MAX_HISTORY } from '../server/lib/history.ts';
import type { Actor, Campaign, HistoryEntry } from '../shared/types.ts';

let failed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('  ok', msg);
  else {
    failed++;
    console.log('  FAIL', msg);
  }
};
const refused = (p: Promise<unknown>, msg: string) => p.then(() => ok(false, msg), () => ok(true, msg));

// --- pure helpers
{
  const a: { history: HistoryEntry[] } = { history: [] };
  const h = addHistory(a, { text: 'x', nuyen: 5 }, 1000);
  ok(h.id && /^h_/.test(h.id) && h.ts === 1000 && a.history[0] === h, 'addHistory assigns an id and ts');
  for (let i = 0; i < MAX_HISTORY + 5; i++) addHistory(a, { text: `l${i}` });
  ok(a.history.length === MAX_HISTORY && !a.history.includes(h), 'addHistory applies the 500-line cap');
  const hist: HistoryEntry[] = [{ id: 'h1', ts: 1, text: 'a', nuyen: 1000, karma: 2 }, { id: 'h2', ts: 2, text: 'b', nuyen: 500 }];
  const p = runPayout({ historyIds: ['h1', 'h2'] }, hist);
  ok(p.nuyen === 1500 && p.karma === 2 && !p.missing && p.known, 'payout = sum of the linked lines');
  ok(runPayout({ historyIds: ['h1', 'gone'] }, hist).missing, 'trimmed line → missing');
  ok(!runPayout({ historyIds: ['h1'] }, undefined).known, 'no ledger → amounts unknown');
  const tilt = stampTilt('run_abc');
  ok(tilt >= -5 && tilt <= 5 && tilt === stampTilt('run_abc'), 'tilt stable within −5…5');
  ok(initials('Jane Beauty') === 'JB' && initials('Bricks') === 'B', 'initials');
}

// --- server
const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3274 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur', characterId: 'pc_jane' }));
  const p2 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Autre', characterId: 'pc_anthony' }));
  await settle();
  const A = (id: string): Actor => gm.state.actors[id] as Actor;

  // Boot: old (seed) history entries get ids.
  const seedHist = A('pc_jane').history;
  ok(seedHist.length > 0 && seedHist.every((h) => typeof h.id === 'string' && h.id), 'old history entries get ids at boot');
  ok(Array.isArray(A('pc_jane').runs) && A('pc_jane').runs!.length === 0, 'normalizeActor gives runs = []');

  const quest = (gm.state.campaign as Campaign).quests[0]!;
  const team = ['pc_jane', 'pc_anthony', 'pc_bricks'];
  const before = Object.fromEntries(team.map((id) => [id, { n: A(id).nuyen, k: A(id).karma, h: A(id).history.length }]));
  await gm.send('actor/adjust', {
    actorIds: team, karma: 6, nuyen: 12000,
    run: { title: 'Extraction at Renraku', questId: quest.id, dateLabel: '14 March 2080', outcome: 'messy', moments: ['Bricks punched the drone', ' '] },
  });
  await settle();
  const stamps = team.map((id) => A(id).runs![0]!);
  ok(stamps.every(Boolean) && new Set(stamps.map((s) => s.runId)).size === 1, 'reward with run: 3 stamps, one runId');
  const runId = stamps[0]!.runId;
  ok(team.every((id, i) => {
    const a = A(id);
    const line = a.history[a.history.length - 1]!;
    return a.history.length === before[id]!.h + 1 && stamps[i]!.historyIds.length === 1 && stamps[i]!.historyIds[0] === line.id
      && line.nuyen === 12000 && line.karma === 6 && line.i18n?.key === 'Run: {title}' && a.nuyen === before[id]!.n + 12000;
  }), 'each stamp links to its own history line (reason « Run: {title} »)');
  ok(team.every((id, i) => { const p = runPayout(stamps[i]!, A(id).history); return p.nuyen === 12000 && p.karma === 6; }), 'payout computed from the ledger');
  ok(stamps[0]!.team.length === 2 && !stamps[0]!.team.includes('pc_jane') && stamps[0]!.team.includes('pc_bricks'), 'team = the other runners');
  ok(stamps[0]!.outcome === 'messy' && stamps[0]!.questId === quest.id && stamps[0]!.moments.length === 1 && stamps[0]!.dateLabel === '14 March 2080', 'fields stored, blank moments dropped');
  ok(!('nuyen' in stamps[0]!) && !('karma' in stamps[0]!), 'payout never stored on the stamp');

  // Who sees what: players see teammates' stamps, without quest / session ids.
  const p1Jane = p1.state.actors.pc_jane as Actor;
  const p1Anthony = p1.state.actors.pc_anthony as Actor;
  ok(p1Jane.runs?.[0]?.runId === runId && p1Jane.runs[0]!.questId === '', 'player: questId stripped on own stamp');
  ok(p1Anthony.runs?.[0]?.runId === runId && p1Anthony.runs[0]!.questId === '', 'player sees a teammate\'s stamp, questId stripped');

  // Run without pay.
  const hBefore = A('pc_jane').history.length;
  await gm.send('actor/adjust', { actorIds: ['pc_jane'], karma: 0, nuyen: 0, run: { title: 'Favor for a fixer' } });
  await settle();
  const free = A('pc_jane').runs!.find((s) => s.title === 'Favor for a fixer')!;
  ok(free && free.historyIds.length === 0 && A('pc_jane').history.length === hBefore && free.outcome === 'clean', 'run without pay: stamp, no history line, outcome clean');
  await refused(gm.send('actor/adjust', { actorIds: ['pc_jane'], karma: 0, nuyen: 0 }), 'no run and no pay refused');
  await refused(gm.send('actor/adjust', { actorIds: ['pc_jane'], karma: 1, run: { title: '  ' } }), 'empty title refused');
  await refused(gm.send('actor/adjust', { actorIds: ['pc_jane'], karma: 1, run: { title: 'x', questId: 'nope' } }), 'unknown quest refused');
  await refused(gm.send('actor/adjust', { actorIds: ['pc_jane'], karma: 1, run: { title: 'x', outcome: 'bloody' } }), 'bad outcome refused');
  await refused(p1.send('actor/adjust', { actorIds: ['pc_jane'], karma: 1, run: { title: 'x' } }), 'player cannot reward');

  // Update / remove by runId.
  await gm.send('actor/updateRun', { runId, patch: { title: 'Renraku extraction', outcome: 'hot' } });
  await settle();
  ok(team.every((id) => { const s = A(id).runs!.find((x) => x.runId === runId)!; return s.title === 'Renraku extraction' && s.outcome === 'hot' && s.questId === quest.id; }), 'updateRun patches every stamp of the run');
  await refused(gm.send('actor/updateRun', { runId: 'run_nope', patch: { title: 'x' } }), 'updateRun: Run not found');
  await refused(gm.send('actor/updateRun', { runId, patch: { title: '' } }), 'updateRun: empty title refused');

  // Moments: owner yes, teammate no, cap.
  const mid = await p1.send<string>('actor/runMoment', { actorId: 'pc_jane', runId, text: '  Jane hacked the elevator  ' });
  await settle();
  ok(A('pc_jane').runs!.find((x) => x.runId === runId)!.moments.some((m) => m.id === mid && m.text === 'Jane hacked the elevator'), 'owner adds a moment (trimmed)');
  await refused(p2.send('actor/runMoment', { actorId: 'pc_jane', runId, text: 'I was there too' }), 'teammate cannot write on another sheet');
  const gmMoment = A('pc_jane').runs!.find((x) => x.runId === runId)!.moments.find((m) => m.by === 'gm')!;
  await refused(p1.send('actor/runMoment', { actorId: 'pc_jane', runId, remove: gmMoment.id }), 'player cannot remove the GM\'s moment');
  await refused(p1.send('actor/runMoment', { actorId: 'pc_jane', runId, text: 'x'.repeat(201) }), 'moment over 200 characters refused');
  for (let i = 0; i < 8; i++) await p1.send('actor/runMoment', { actorId: 'pc_jane', runId, text: `m${i}` });
  await refused(p1.send('actor/runMoment', { actorId: 'pc_jane', runId, text: 'one too many' }), 'max 10 moments');
  await p1.send('actor/runMoment', { actorId: 'pc_jane', runId, remove: mid });
  await settle();
  ok(!A('pc_jane').runs!.find((x) => x.runId === runId)!.moments.some((m) => m.id === mid), 'owner removes own moment');
  await refused(p1.send('actor/runMoment', { actorId: 'pc_jane', runId: 'run_nope', text: 'x' }), 'runMoment: Run not found');

  // Retroactive stamp linking existing ledger lines.
  const line = A('pc_bricks').history[0]!;
  const linkedLine = A('pc_bricks').runs![0]!.historyIds[0]!;
  await refused(gm.send('actor/addRun', { actorIds: ['pc_bricks'], run: { title: 'Old job' }, historyIds: { pc_bricks: [linkedLine] } }), 'addRun: line already linked refused');
  await refused(gm.send('actor/addRun', { actorIds: ['pc_bricks'], run: { title: 'Old job' }, historyIds: { pc_bricks: ['h_nope'] } }), 'addRun: unknown line refused');
  const oldRun = await gm.send<string>('actor/addRun', { actorIds: ['pc_bricks', 'pc_anklay'], run: { title: 'Old job', dateLabel: '2079' }, historyIds: { pc_bricks: [line.id] } });
  await settle();
  const old = A('pc_bricks').runs!.find((x) => x.runId === oldRun)!;
  ok(old && old.historyIds[0] === line.id && A('pc_anklay').runs!.some((x) => x.runId === oldRun && x.historyIds.length === 0), 'addRun: retroactive stamp with linked line');

  // Remove one runner's stamp, then the whole run; the history stays.
  const histLen = A('pc_anthony').history.length;
  await gm.send('actor/removeRun', { runId, actorId: 'pc_anthony' });
  await settle();
  ok(!A('pc_anthony').runs!.some((x) => x.runId === runId) && A('pc_anthony').history.length === histLen, 'removeRun for one actor keeps the history');
  ok(!A('pc_jane').runs!.find((x) => x.runId === runId)!.team.includes('pc_anthony'), 'removed runner leaves the teams');
  await gm.send('actor/removeRun', { runId });
  await settle();
  ok(team.every((id) => !A(id).runs!.some((x) => x.runId === runId)), 'removeRun removes every stamp of the run');
  await refused(gm.send('actor/removeRun', { runId }), 'removeRun: Run not found');
  await refused(p1.send('actor/removeRun', { runId: oldRun }), 'player cannot remove a run');

  // Duplicate resets runs; hidden NPCs never get stamps.
  const dup = await gm.send<string>('actor/duplicate', { actorId: 'pc_bricks' });
  await settle();
  ok(A(dup).runs!.length === 0 && A(dup).history.every((h) => h.id) && new Set(A(dup).history.map((h) => h.id)).size === A(dup).history.length, 'duplicate: runs reset, history ids present');
  const npc = await gm.send<string>('actor/create', { type: 'npc', name: 'Hidden guy', hidden: true });
  await gm.send('actor/adjust', { actorIds: [npc, 'pc_jane'], karma: 1, run: { title: 'With a hidden NPC' } });
  await settle();
  ok((A(npc).runs || []).length === 0 && A('pc_jane').runs!.some((x) => x.title === 'With a hidden NPC' && x.team.length === 0), 'hidden NPCs never get stamps');
} finally {
  srv.stop();
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
