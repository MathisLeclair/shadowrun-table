// Phone at the table tests: node tools/test-phone.ts  (port 3977, exit code ≠ 0 on failure)
// 1) shared/pinned-rolls.ts (pure).  2) On an isolated server: pinned rolls saved through actor/update (owner only,
// cleaned), a roll from a pin's preset, the web app manifests (/manifest.webmanifest, /t/<slug>/manifest.webmanifest).
import { startServer, login, client, settle } from './test-client.ts';
import { sanitizePinnedRolls, MAX_PINNED_ROLLS } from '../shared/pinned-rolls.ts';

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

// ---------------------------------------------------------------------------
// 1. shared/pinned-rolls.ts
// ---------------------------------------------------------------------------
console.log('shared/pinned-rolls.ts');
{
  let n = 0;
  const id = () => 'new' + ++n;
  ok(sanitizePinnedRolls('x', id) === null && sanitizePinnedRolls({}, id) === null, 'not a list → null');
  const L = sanitizePinnedRolls([
    { id: 'a', name: '  Sneaking  ', skillId: 'sneaking', useSpec: true, junk: 1 },
    { id: 'a', name: 'Composure', attr: 'CHA', attr2: 'WIL', test: 'composure', label: 'Composure' },
    { name: 'Burst', weaponId: 'w1', skillId: 'automatics', label: 'Attack — AK-97' },
    { name: '', skillId: 'perception' }, // no name
    { name: 'Nothing' }, // nothing to roll
    { name: 'Bad attr', attr: 'XYZ', attr2: 'WIL' }, // attr2 without a valid attr
    { name: 'Bad test', skillId: 'perception', test: 'rm -rf', matrixLimit: 'hack' },
    { name: 'x'.repeat(200), skillId: '../../etc', attr: 'AGI' },
    null, 3,
  ], id)!;
  ok(L.length === 5, `5 entries kept (got ${L.length})`);
  ok(L[0].id === 'a' && L[0].name === 'Sneaking' && L[0].useSpec === true && !('junk' in L[0]), 'trimmed name, unknown keys dropped');
  ok(L[1].id === 'new1', 'duplicate id replaced');
  ok(L[1].attr === 'CHA' && L[1].attr2 === 'WIL' && L[1].test === 'composure', 'attribute test kept');
  ok(L[2].weaponId === 'w1' && L[2].label === 'Attack — AK-97', 'weapon pin kept with its label');
  ok(L[3].name === 'Bad test' && !L[3].test && !L[3].matrixLimit, 'unknown test / Matrix limit dropped');
  ok(L[4].name.length === 60 && !L[4].skillId && L[4].attr === 'AGI', 'name cut at 60, bad skill id dropped');
  const many = sanitizePinnedRolls(Array.from({ length: 40 }, (_, i) => ({ name: 'R' + i, skillId: 'perception' })), id)!;
  ok(many.length === MAX_PINNED_ROLLS, `at most ${MAX_PINNED_ROLLS}`);
}

// ---------------------------------------------------------------------------
// 2. Server
// ---------------------------------------------------------------------------
console.log('server');
const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3977 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const pcs = Object.values(gm.state.actors).filter((a) => a.type === 'pc');
  const [mine, other] = pcs as Array<{ id: string; name: string }>;
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Phone', characterId: mine.id }));
  await settle();

  // Pinned rolls: the owner saves them (cleaned); not on someone else's character.
  await p1.send('actor/update', { actorId: mine.id, patch: { pinnedRolls: [{ id: 'p1', name: 'Look around', skillId: 'perception' }, { name: '', skillId: 'x' }] } });
  await settle();
  const pins = (p1.state.actors[mine.id] as { pinnedRolls?: Array<{ id: string; name: string }> }).pinnedRolls || [];
  ok(pins.length === 1 && pins[0].id === 'p1' && pins[0].name === 'Look around', 'player saves a pinned roll (invalid entry dropped)');
  await rejects(p1.send('actor/update', { actorId: mine.id, patch: { pinnedRolls: 'nope' } }), /format|Format/, 'pinned rolls must be a list');
  if (other) await rejects(p1.send('actor/update', { actorId: other.id, patch: { pinnedRolls: [] } }), /.+/, 'not on another player’s character');

  // The one-tap roll sends the pin's preset to dice/roll: the server computes the pool.
  const r = await p1.send<{ pool?: number; hits?: number }>('dice/roll', { label: 'Perception', actorId: mine.id, skillId: 'perception', useSpec: false, modifier: 0, applyWounds: true, explode: false, conditions: [], ignore: [] });
  ok(typeof r?.hits === 'number' && (r?.pool ?? 0) > 0, 'a pinned skill rolls with a computed pool');

  // An empty list removes the key.
  await p1.send('actor/update', { actorId: mine.id, patch: { pinnedRolls: [] } });
  await settle();
  ok(!('pinnedRolls' in p1.state.actors[mine.id]), 'empty list removes pinnedRolls');

  // Web app manifests.
  const slug = (gm.state.config as { table?: { slug?: string } }).table?.slug || 'lazarus';
  const res = await fetch(`${srv.url}/t/${slug}/manifest.webmanifest`);
  const m = (await res.json()) as { start_url?: string; scope?: string; display?: string; icons?: Array<{ src: string; sizes: string }> };
  ok(res.ok && /manifest\+json/.test(res.headers.get('content-type') || ''), 'table manifest served as application/manifest+json');
  ok(m.start_url === `/t/${slug}/` && m.scope === `/t/${slug}/` && m.display === 'standalone', 'opens the table full screen');
  ok((m.icons || []).some((i) => i.sizes === '512x512') && (m.icons || []).some((i) => i.sizes === '192x192'), '192 and 512 px icons');
  for (const i of m.icons || []) {
    const ir = await fetch(srv.url + i.src);
    ok(ir.ok && /image\/png/.test(ir.headers.get('content-type') || ''), `icon ${i.src} served`);
  }
  ok((await fetch(`${srv.url}/t/no-such-table/manifest.webmanifest`)).status === 404, 'unknown table → 404');
  const root = (await (await fetch(`${srv.url}/manifest.webmanifest`)).json()) as { start_url?: string };
  ok(root.start_url === '/', 'picker manifest');
  gm.close();
  p1.close();
} finally {
  srv.stop();
}

console.log(`\n${passes} ok, ${failures} failed`);
process.exit(failures ? 1 : 0);
