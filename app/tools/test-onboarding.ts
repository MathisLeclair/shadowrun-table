// Onboarding tests (#206): node tools/test-onboarding.ts  (port 3984, exit code ≠ 0 on failure)
// `users/onboarding` on an isolated server: per-user flags and seen tab hints in view.me (GM: config.gmOnboarding, players: their user),
// never in other users' views, cleared with done:false, unknown keys refused, kept across a restart.
import { startServer, login, client, settle } from './test-client.ts';

let failures = 0, passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗ ' + msg);
  }
}
async function rejects(p: Promise<unknown>, re: RegExp, msg: string) {
  try {
    await p;
    ok(false, msg + ' (should have failed)');
  } catch (e) {
    ok(re.test((e as Error).message), `${msg} — got “${(e as Error).message}”`);
  }
}

const port = Number(process.env.SR_TEST_PORT) || 3984;
let srv = await startServer({ port, keepRuntime: true });
const runtime = srv.runtime;
try {
  console.log('users/onboarding');
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  ok(gm.state.me.onboarding && Object.keys(gm.state.me.onboarding).length === 0, 'GM: no flags at first');

  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Newcomer' }));
  const p2 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Other' }));
  ok(p1.state.me.onboarding && !p1.state.me.onboarding.tour, 'player: no tour flag at first');

  // Player finishes the tour: their own view only.
  const res = await p1.send('users/onboarding', { key: 'tour', done: true });
  ok(res.key === 'tour' && res.done === true, 'reply names the step');
  await settle();
  ok(typeof p1.state.me.onboarding.tour === 'number', 'player: tour flag in view.me');
  ok(!p2.state.me.onboarding.tour, 'other player: untouched');
  ok(!gm.state.me.onboarding.tour, 'GM: untouched by a player');
  ok(!('onboarding' in (gm.state.users[p1.state.me.id] as object)), 'GM view.users: no onboarding field');

  // GM hides the checklist; players don't see it.
  await gm.send('users/onboarding', { key: 'checklist', done: true });
  await settle();
  ok(typeof gm.state.me.onboarding.checklist === 'number', 'GM: checklist flag in view.me');
  ok(!p1.state.me.onboarding.checklist, 'player: GM flag not in their view');
  ok(!('gmOnboarding' in (p1.state.config as object)), 'player: config without gmOnboarding');

  // Shown again.
  await gm.send('users/onboarding', { key: 'checklist', done: false });
  await settle();
  ok(!gm.state.me.onboarding.checklist, 'GM: done:false clears the flag');

  // Tab hints: tabs seen, no duplicates, capped; hints off / back on (back on clears what was seen).
  await p1.send('users/onboarding', { seen: 'shop' });
  await p1.send('users/onboarding', { seen: 'map' });
  await p1.send('users/onboarding', { seen: 'shop' });
  await settle();
  ok(JSON.stringify(p1.state.me.onboarding.seen) === '["map","shop"]', `seen tabs, no duplicate (${JSON.stringify(p1.state.me.onboarding.seen)})`);
  ok(!p2.state.me.onboarding.seen, 'other player: no seen tabs');
  await rejects(p1.send('users/onboarding', { seen: 'Bad Tab!' }), /tab|onglet/i, 'malformed tab id refused');
  await rejects(p1.send('users/onboarding', { seen: 42 }), /tab|onglet/i, 'non-string tab id refused');
  for (let i = 0; i < 70; i++) await p1.send('users/onboarding', { seen: 'tab-' + i });
  await settle();
  ok(p1.state.me.onboarding.seen?.length === 60 && p1.state.me.onboarding.seen.at(-1) === 'tab-69', 'seen list capped at 60, newest kept');
  await p1.send('users/onboarding', { key: 'hints', done: true });
  await settle();
  ok(typeof p1.state.me.onboarding.hints === 'number', 'hints turned off');
  ok((p1.state.me.onboarding.seen || []).length === 60, 'turning hints off keeps the seen tabs');
  await p1.send('users/onboarding', { key: 'hints', done: false });
  await settle();
  ok(!p1.state.me.onboarding.hints && !p1.state.me.onboarding.seen, 'hints back on: flag and seen tabs cleared');
  ok(typeof p1.state.me.onboarding.tour === 'number', 'hints back on: tour flag kept');

  await rejects(p1.send('users/onboarding', { key: 'admin', done: true }), /onboarding|accueil/i, 'unknown key refused');
  await rejects(p1.send('users/onboarding', { done: true }), /onboarding|accueil/i, 'missing key refused');
  await rejects(p1.send('users/onboarding', { key: '__proto__', done: true }), /onboarding|accueil/i, '__proto__ refused');

  // Kept across a restart.
  await gm.send('users/onboarding', { key: 'checklist', done: true });
  await settle(600);
  gm.close();
  p1.close();
  p2.close();
  await srv.stopAndWait({ keep: true });
  srv = await startServer({ port, runtime, keepRuntime: true });
  const gm2 = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  ok(typeof gm2.state.me.onboarding.checklist === 'number', 'restart: GM flag kept');
  const p1b = await client(srv.url, await login(srv.url, { role: 'player', name: 'Newcomer' }));
  ok(typeof p1b.state.me.onboarding.tour === 'number', 'restart: player flag kept');
  gm2.close();
  p1b.close();
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await srv.stopAndWait();
}
console.log(`${passes} ok, ${failures} failed`);
process.exit(failures ? 1 : 0);
