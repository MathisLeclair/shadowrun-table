// First-run setup wizard tests: node tools/test-setup.ts  (ports 3980-3982)
// Fresh install (no table, no admin password): / → /setup, setup code from the console, refusals that change nothing,
// success (table + admin password + GM session), wizard closed afterwards, restart. Admin password from
// SR_ADMIN_PASSWORD: the wizard asks for it instead of a code. Brute-force throttle.
import fs from 'node:fs';
import path from 'node:path';
import { startServer, login, client } from './test-client.ts';
import type { TestServer } from './test-client.ts';

let passed = 0;
let failed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) passed++;
  else {
    failed++;
    console.log('  ✗ ' + msg);
  }
};
const section = (s: string) => console.log('• ' + s);
const servers: TestServer[] = [];
/** Parsed JSON body of an HTTP response: shapes vary per route, hence `any`. */
async function json<T = any>(res: Response): Promise<T> {
  const t = await res.text();
  try {
    return JSON.parse(t);
  } catch {
    return { raw: t } as T;
  }
}
const post = (url: string, body: unknown) => fetch(url + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
/** The setup code printed in the console box (« Setup code: ABCD-EFGH »). */
async function codeOf(srv: TestServer): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const m = /Setup code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(srv.output());
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 100));
  }
  return '';
}
const registry = (srv: TestServer) => JSON.parse(fs.readFileSync(path.join(srv.runtime, 'server.json'), 'utf8'));
const TABLE = { name: 'Ombres de Lyon', pack: 'blank', lang: 'fr', gmPassword: 'gm-secret' };
const ADMIN_PW = 'a-long-admin-password';

try {
  // -------------------------------------------------------------------------
  section('fresh install: no table, no admin password');
  // No SR_ADMIN_PASSWORD, no bootstrap table: what `npm start` / start.bat does on a new clone.
  const srv = await startServer({ port: 3980, adminPassword: '', env: { SR_BOOTSTRAP_TABLE: '' }, keepRuntime: true });
  servers.push(srv);
  const root = await fetch(srv.url + '/', { redirect: 'manual' });
  ok(root.status === 302 && root.headers.get('location') === '/setup', '/ redirects to /setup');
  const page = await fetch(srv.url + '/setup');
  ok(page.status === 200 && /<div id="app">/.test(await page.text()), '/setup serves the app page');
  const info = await json(await fetch(srv.url + '/api/setup'));
  ok(info.needed === true && info.admin === 'none' && info.adminPasswordMin === 12, 'GET /api/setup: needed, setup code mode');
  ok(info.packs.some((p: { id: string }) => p.id === 'blank') && !info.packs.some((p: { id: string }) => p.id === 'demo'), 'packs offered, without the demo pack');
  const code = await codeOf(srv);
  ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), 'the console shows a setup code');
  ok(!/Generated ADMINISTRATOR password/.test(srv.output()), 'no admin password generated: the wizard sets it');
  ok(registry(srv).adminPasswordHash === null && registry(srv).tables.length === 0, 'registry: no table, no admin password');

  // Refusals: each leaves the server untouched.
  let r = await post(srv.url, { code: 'WRONG-CODE', adminPassword: ADMIN_PW, table: TABLE });
  ok(r.status === 403 && (await json(r)).errorKey === 'Wrong setup code: copy it from the server console', 'wrong code refused');
  r = await post(srv.url, { code, adminPassword: 'short', table: TABLE });
  ok(r.status === 400 && (await json(r)).params?.n === 12, 'admin password under 12 characters refused');
  r = await post(srv.url, { code, adminPassword: ADMIN_PW, table: { ...TABLE, name: '' } });
  ok(r.status === 400 && (await json(r)).errorKey === 'Give the table a name', 'table without a name refused');
  r = await post(srv.url, { code, adminPassword: ADMIN_PW, table: { ...TABLE, gmPassword: '123' } });
  ok(r.status === 400, 'GM password under 6 characters refused');
  r = await post(srv.url, { code, adminPassword: ADMIN_PW, table: { ...TABLE, slug: 'admin' } });
  ok(r.status === 400, 'reserved address refused');
  r = await post(srv.url, { code, adminPassword: ADMIN_PW, table: { ...TABLE, pack: 'demo' } });
  ok(r.status === 400, 'demo pack refused');
  ok(registry(srv).adminPasswordHash === null && registry(srv).tables.length === 0, 'after the refusals: still no table, no admin password');
  ok((await json(await fetch(srv.url + '/api/setup'))).needed === true, 'after the refusals: still needed');

  // Success, with the code typed in lower case and without its dash.
  r = await post(srv.url, { code: code.replace('-', '').toLowerCase(), adminPassword: ADMIN_PW, table: { ...TABLE, slug: 'lyon' } });
  const done = await json(r);
  ok(r.status === 200 && done.slug === 'lyon' && done.url === '/t/lyon/' && typeof done.token === 'string', 'setup done: table lyon, GM token');
  const reg = registry(srv);
  ok(reg.tables.length === 1 && reg.tables[0].id === 'lyon' && reg.tables[0].pack === 'blank' && reg.tables[0].lang === 'fr' && !reg.tables[0].hidden, 'registry: the table, as asked');
  ok(typeof reg.adminPasswordHash === 'string' && reg.adminPasswordHash.startsWith('scrypt$'), 'registry: admin password stored (hashed)');
  ok(typeof (await srv.admin(ADMIN_PW)) === 'string', 'admin login with the chosen password');
  const gm = await client(srv.url, done.token, { table: 'lyon' });
  ok(gm.state.config.campaignName === 'Ombres de Lyon' && gm.state.me?.role === 'gm', 'the returned token is a GM session of the new table');
  gm.close();
  ok(typeof (await login(srv.url, { role: 'gm', password: 'gm-secret', table: 'lyon' })) === 'string', 'GM login with the chosen GM password');

  // Closed afterwards.
  ok((await json(await fetch(srv.url + '/api/setup'))).needed === false, 'GET /api/setup: no longer needed');
  r = await post(srv.url, { code, adminPassword: ADMIN_PW, table: { ...TABLE, slug: 'second' } });
  ok(r.status === 409 && registry(srv).tables.length === 1, 'a second setup is refused (409), nothing created');
  const root2 = await fetch(srv.url + '/', { redirect: 'manual' });
  ok(root2.status === 302 && root2.headers.get('location') === '/t/lyon/', '/ now goes to the table');

  // Restart: no code, no generated password.
  await srv.stopAndWait({ keep: true });
  servers.length = 0;
  const srv2 = await startServer({ port: 3980, runtime: srv.runtime, adminPassword: '', env: { SR_BOOTSTRAP_TABLE: '' } });
  servers.push(srv2);
  ok((await json(await fetch(srv2.url + '/api/tables'))).tables.length === 1, 'restart: the table is still there');
  await new Promise((res) => setTimeout(res, 300));
  ok(!/Setup code/.test(srv2.output()) && !/Generated ADMINISTRATOR password/.test(srv2.output()), 'restart: no setup code, no generated password');
  await srv2.stopAndWait();
  servers.length = 0;

  // -------------------------------------------------------------------------
  section('admin password from SR_ADMIN_PASSWORD, no table');
  const srvE = await startServer({ port: 3981, adminPassword: 'env-admin-password', env: { SR_BOOTSTRAP_TABLE: '' } });
  servers.push(srvE);
  const infoE = await json(await fetch(srvE.url + '/api/setup'));
  ok(infoE.needed === true && infoE.admin === 'env', 'GET /api/setup: needed, admin password mode');
  await new Promise((res) => setTimeout(res, 300));
  ok(!/Setup code/.test(srvE.output()), 'no setup code printed');
  r = await post(srvE.url, { adminPassword: 'not-the-password', table: TABLE });
  ok(r.status === 403 && (await json(r)).errorKey === 'Wrong administrator password', 'wrong admin password refused');
  r = await post(srvE.url, { adminPassword: 'env-admin-password', table: { ...TABLE, name: 'Seattle', lang: 'en' } });
  const doneE = await json(r);
  ok(r.status === 200 && doneE.slug === 'seattle', 'setup with the admin password (address from the name)');
  ok(registry(srvE).tables[0].lang === 'en', 'table language as asked');
  await srvE.stopAndWait();
  servers.length = 0;

  // -------------------------------------------------------------------------
  section('throttle');
  const srvT = await startServer({ port: 3982, adminPassword: '', env: { SR_BOOTSTRAP_TABLE: '' } });
  servers.push(srvT);
  const codeT = await codeOf(srvT);
  for (let i = 0; i < 10; i++) await post(srvT.url, { code: 'AAAA-AAAA', adminPassword: ADMIN_PW, table: TABLE });
  r = await post(srvT.url, { code: codeT, adminPassword: ADMIN_PW, table: TABLE });
  ok(r.status === 429 && registry(srvT).tables.length === 0, 'after 10 wrong codes even the right one waits (429)');
  await srvT.stopAndWait();
  servers.length = 0;
} catch (err) {
  failed++;
  console.error(err);
} finally {
  for (const s of servers) s.stop();
}
console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
