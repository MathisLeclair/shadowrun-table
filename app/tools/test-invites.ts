// Player invitation tests (#208): node tools/test-invites.ts  (port 3986, exit code ≠ 0 on failure)
// 1) shared/invites.ts (pure).  2) On an isolated server: invites/create and invites/delete (GM only, checked payloads),
// tokens only in the GM view, GET /api/invite, POST /api/login with an invite (character given, uses counted, used up,
// character taken, PIN of an existing name still asked), /api/invite-hosts with SR_PUBLIC_URL, throttling.
import { startServer, login, client, settle } from './test-client.ts';
import { inviteHours, inviteLink, inviteStatus, inviteUses, invitePrunable, MAX_INVITE_USES } from '../shared/invites.ts';
import type { InviteHosts, InviteInfo, PlayerInvite } from '../shared/types.ts';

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

console.log('shared/invites.ts');
{
  const now = 1_000_000_000;
  const inv = { expiresAt: now + 10, uses: 2, used: 1 };
  ok(inviteStatus(inv, now) === 'active', 'active');
  ok(inviteStatus({ ...inv, used: 2 }, now) === 'used', 'used up');
  ok(inviteStatus(inv, now + 10) === 'expired', 'expired at expiresAt');
  ok(inviteHours(undefined) === 168 && inviteHours(0) === 168 && inviteHours(5000) === 720 && inviteHours(0.4) === 168 && inviteHours(24) === 24, 'hours clamped, default 7 days');
  ok(inviteUses('x') === 1 && inviteUses(100) === MAX_INVITE_USES && inviteUses(6) === 6, 'uses clamped, default 1');
  ok(inviteLink('http://192.168.1.5:3000/', 'lazarus', 'a+b') === 'http://192.168.1.5:3000/t/lazarus/?invite=a%2Bb', 'link built, token encoded');
  const old = { expiresAt: now - 31 * 24 * 3600 * 1000 } as PlayerInvite;
  ok(invitePrunable(old, now) && !invitePrunable({ ...old, expiresAt: now - 1000 }, now), 'pruned 30 days after expiry');
}

const port = Number(process.env.SR_TEST_PORT) || 3986;
const srv = await startServer({ port, env: { SR_PUBLIC_URL: 'https://table.example.org/' } });
const get = async (path: string, token?: string) => {
  const r = await fetch(srv.url + path, { headers: token ? { authorization: 'Bearer ' + token } : {} });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};
try {
  console.log('server');
  const gmTok = await login(srv.url, { role: 'gm', password: 'lazarus' });
  const gm = await client(srv.url, gmTok);
  const pcs = Object.values(gm.state.actors).filter((a) => a.type === 'pc' && !a.retired);
  const [janeId, otherId] = [pcs[0].id, pcs[1].id];
  ok(pcs.length >= 3, 'the test table has free runners');

  // Create: checked payloads, GM only.
  await rejects(gm.send('invites/create', { characterId: 'nope' }), /Character not found|introuvable/i, 'unknown character refused');
  const big = await gm.send<{ id: string }>('invites/create', { uses: 100, hours: 99999 });
  await settle();
  const bigInv = gm.state.invites?.[big.id];
  ok(bigInv && bigInv.uses === MAX_INVITE_USES && bigInv.expiresAt - bigInv.createdAt === 720 * 3600 * 1000, 'uses and lifetime clamped');
  const a = await gm.send<{ id: string; token: string }>('invites/create', { name: '  Alice  ', characterId: janeId });
  await settle();
  const invA = gm.state.invites?.[a.id];
  ok(invA && invA.token === a.token && invA.name === 'Alice' && invA.characterId === janeId && invA.uses === 1, 'invite stored: trimmed name, character, one use');
  ok(invA && invA.expiresAt - invA.createdAt === 168 * 3600 * 1000, 'default lifetime 7 days');

  // GET /api/invite
  const info = await get(`/api/invite?table=lazarus&token=${encodeURIComponent(a.token)}`);
  const i = info.body as unknown as InviteInfo;
  ok(info.status === 200 && i.name === 'Alice' && i.characterId === janeId && i.characterName === gm.state.actors[janeId].name && !!i.campaignName, 'GET /api/invite: name, character, campaign');
  ok(!('token' in info.body) && !('usedBy' in info.body), 'GET /api/invite: no token or players in the reply');
  ok((await get('/api/invite?table=lazarus&token=nope')).status === 404, 'unknown token: 404');

  // Players never see invites; they can't create them.
  const bobTok = await login(srv.url, { role: 'player', name: 'Bob' });
  const bob = await client(srv.url, bobTok);
  ok(!bob.state.invites, 'player view: no invites');
  await rejects(bob.send('invites/create', {}), /GM|MJ|allowed|autoris/i, 'player cannot create an invite');
  ok((await get('/api/invite-hosts', bobTok)).status === 403, 'player: no /api/invite-hosts');

  // Login with the invite: the character comes with it, the use is counted, then it is used up.
  const aliceTok = await login(srv.url, { role: 'player', name: 'Alice', pin: '1234', invite: a.token });
  const alice = await client(srv.url, aliceTok);
  ok(alice.state.me.characterIds.includes(janeId), 'invite login: the character is given');
  await settle();
  ok(gm.state.invites?.[a.id].used === 1 && gm.state.invites?.[a.id].usedBy.includes(alice.state.me.id), 'use counted, player noted');
  await rejects(login(srv.url, { role: 'player', name: 'Carol', invite: a.token }), /already used|déjà servi/i, 'used-up invite refused');
  ok((await get(`/api/invite?table=lazarus&token=${encodeURIComponent(a.token)}`)).status === 410, 'GET used-up invite: 410');

  // An invite doesn't skip the PIN of an existing name, and a failed login doesn't use it.
  const b = await gm.send<{ id: string; token: string }>('invites/create', { name: 'Alice' });
  await rejects(login(srv.url, { role: 'player', name: 'Alice', pin: '0000', invite: b.token }), /PIN/i, 'existing name: wrong PIN still refused');
  await settle();
  ok(gm.state.invites?.[b.id].used === 0, 'refused login: invite not used');

  // Group invite: several players, each picks a free character.
  const g = await gm.send<{ id: string; token: string }>('invites/create', { uses: 6 });
  await login(srv.url, { role: 'player', name: 'Dan', invite: g.token, characterId: otherId });
  await login(srv.url, { role: 'player', name: 'Eve', invite: g.token });
  await settle();
  ok(gm.state.invites?.[g.id].used === 2 && gm.state.invites?.[g.id].usedBy.length === 2, 'group invite: two logins counted');

  // Character taken meanwhile: refused.
  const third = pcs[2].id;
  const c = await gm.send<{ id: string; token: string }>('invites/create', { characterId: third });
  await login(srv.url, { role: 'player', name: 'Frank', characterId: third });
  await rejects(login(srv.url, { role: 'player', name: 'Gina', invite: c.token }), /already taken|déjà pris/i, 'invited character taken by someone else: refused');
  await settle();
  ok(gm.state.invites?.[c.id].used === 0, 'refused login: invite not used');

  // Delete: the link stops working.
  await gm.send('invites/delete', { inviteId: g.id });
  await settle();
  ok(!gm.state.invites?.[g.id], 'deleted');
  await rejects(login(srv.url, { role: 'player', name: 'Hal', invite: g.token }), /not found|introuvable/i, 'deleted invite refused');
  await rejects(gm.send('invites/delete', { inviteId: 'nope' }), /not found|introuvable/i, 'unknown invite delete refused');

  // Addresses for the links.
  const hosts = await get('/api/invite-hosts', gmTok);
  const h = hosts.body as unknown as InviteHosts;
  ok(hosts.status === 200 && h.publicUrl === 'https://table.example.org' && Array.isArray(h.lan), 'invite-hosts: SR_PUBLIC_URL without trailing slash, LAN list');

  // Unknown tokens are throttled (10 per 10 min per IP and table).
  let last = 0;
  for (let k = 0; k < 11; k++) last = (await get(`/api/invite?table=lazarus&token=bad${k}`)).status;
  ok(last === 429, `guessing tokens is throttled (last status ${last})`);
  gm.close();
  bob.close();
  alice.close();
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await srv.stopAndWait();
}
console.log(`${passes} ok, ${failures} failed`);
process.exit(failures ? 1 : 0);
