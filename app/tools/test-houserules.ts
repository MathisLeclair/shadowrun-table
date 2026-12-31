// House rules tests: node tools/test-houserules.ts  (port 3976, exit code ≠ 0 on failure)
// 1) Pure readers of shared/house-rules.ts (registry, defaults, sanitize).  2) The houserules module on an isolated server:
// GM-only houserules/set with id / value checks, every view gets the slice, log lines, and weapon/reload following the
// « Internal magazine fills in one Complex Action » rule (SR5 p. 163: AGI rounds per Complex Action when off).
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { HOUSE_RULES, HR_INTERNAL_MAGAZINE_FULL, OR_ADVANCED_DRIVING, activeHouseRules, houseRule, houseRuleDef, sanitizeHouseRules } from '../shared/house-rules.ts';
import { attr } from '../shared/sr5.ts';
import type { Actor } from '../shared/types.ts';

let failures = 0;
async function test(name: string, fn: () => unknown) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (err) {
    failures++;
    console.log('  ✗', name, '\n     ', (err as Error).message);
  }
}
async function rejects(p: Promise<unknown>, re: RegExp) {
  let failed = false;
  try {
    await p;
  } catch (err) {
    failed = true;
    assert.match((err as Error).message, re);
  }
  assert.ok(failed, `should have failed (${re})`);
}

console.log('shared/house-rules.ts');
await test('registry: unique ids, off by default, a book reference each', () => {
  assert.equal(new Set(HOUSE_RULES.map((r) => r.id)).size, HOUSE_RULES.length);
  for (const r of HOUSE_RULES) {
    assert.equal(r.default, false, `${r.id}: default = rules as written`);
    assert.ok(r.label && r.description && r.source && r.page > 0, `${r.id}: label, description, source, page`);
  }
  const im = houseRuleDef(HR_INTERNAL_MAGAZINE_FULL)!;
  assert.deepEqual([im.source, im.page], ['SR5', 163]);
});
await test('readers: default when missing or invalid, sanitize drops unknown ids and bad values', () => {
  assert.equal(houseRule(undefined, HR_INTERNAL_MAGAZINE_FULL), false);
  assert.equal(houseRule({ [HR_INTERNAL_MAGAZINE_FULL]: true }, HR_INTERNAL_MAGAZINE_FULL), true);
  assert.equal(houseRule({ [HR_INTERNAL_MAGAZINE_FULL]: 1 as never }, HR_INTERNAL_MAGAZINE_FULL), false);
  assert.equal(houseRule({ nope: true }, 'nope'), false, 'unknown id: false');
  assert.deepEqual(sanitizeHouseRules({ [HR_INTERNAL_MAGAZINE_FULL]: true, nope: true, x: 'y' }), { [HR_INTERNAL_MAGAZINE_FULL]: true });
  assert.deepEqual(sanitizeHouseRules({ [HR_INTERNAL_MAGAZINE_FULL]: 'true' }), {});
  assert.deepEqual(sanitizeHouseRules([1, 2]), {});
  assert.deepEqual(sanitizeHouseRules(null), {});
  assert.deepEqual(activeHouseRules({ [HR_INTERNAL_MAGAZINE_FULL]: true }).map((r) => r.id), [HR_INTERNAL_MAGAZINE_FULL]);
  assert.deepEqual(activeHouseRules({}), []);
});

console.log('houserules module (port 3976)');
const srv = await startServer({ port: 3976 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const jane = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur', characterId: 'pc_jane' }));
  const J = () => gm.state.actors.pc_jane as Actor;

  await test('houserules/set: GM only, known ids, value of the right type', async () => {
    await rejects(jane.send('houserules/set', { id: HR_INTERNAL_MAGAZINE_FULL, value: true }), /GM|MJ|réservé|reserved/i);
    await rejects(gm.send('houserules/set', { id: 'nope', value: true }), /house rule|règle maison/i);
    await rejects(gm.send('houserules/set', { id: HR_INTERNAL_MAGAZINE_FULL, value: 'on' }), /Invalid value|Valeur invalide/i);
    await rejects(gm.send('houserules/set', { id: HR_INTERNAL_MAGAZINE_FULL }), /Invalid value|Valeur invalide/i);
    assert.deepEqual(gm.state.houseRules || {}, {}, 'nothing stored');
  });

  await test('turning a rule on and off: every view gets it, logged, the default value is not stored', async () => {
    const r = await gm.send('houserules/set', { id: HR_INTERNAL_MAGAZINE_FULL, value: true });
    assert.deepEqual(r, { id: HR_INTERNAL_MAGAZINE_FULL, value: true });
    await settle();
    assert.equal(gm.state.houseRules?.[HR_INTERNAL_MAGAZINE_FULL], true);
    assert.equal(jane.state.houseRules?.[HR_INTERNAL_MAGAZINE_FULL], true, 'players get the house rules (the sheet computes reload plans)');
    assert.ok(jane.state.log.some((e) => e.i18n?.key === 'House rule on: {rule}'), 'players see the log line');
    const n = gm.state.log.length;
    await gm.send('houserules/set', { id: HR_INTERNAL_MAGAZINE_FULL, value: true });
    await settle();
    assert.equal(gm.state.log.length, n, 'no change: no new log line');
    await gm.send('houserules/set', { id: HR_INTERNAL_MAGAZINE_FULL, value: false });
    await settle();
    assert.deepEqual(gm.state.houseRules, {}, 'back to the book: entry removed');
    assert.ok(gm.state.log.some((e) => e.i18n?.key?.startsWith('House rule off:')));
  });

  await test('an optional rule of a book: same switch, its own log line', async () => {
    assert.equal(houseRuleDef(OR_ADVANCED_DRIVING)?.kind, 'optional');
    assert.equal(houseRule({}, OR_ADVANCED_DRIVING), false);
    await gm.send('houserules/set', { id: OR_ADVANCED_DRIVING, value: true });
    await settle();
    assert.equal(jane.state.houseRules?.[OR_ADVANCED_DRIVING], true);
    assert.ok(jane.state.log.some((e) => e.i18n?.key?.startsWith('Optional rule on:')));
    await gm.send('houserules/set', { id: OR_ADVANCED_DRIVING, value: false });
    await settle();
    assert.deepEqual(gm.state.houseRules, {});
  });

  await test('weapon/reload of an internal magazine follows the house rule (a shotgun with more than 2 × AGI rounds)', async () => {
    const agi = attr(J(), 'AGI');
    const cap = 2 * agi + 1;
    const id = await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'weapons', item: { name: 'Pump Shotgun', category: 'Shotguns', kind: 'ranged', skill: 'longarms', ammo: `${cap}(m)`, mode: 'SA' } });
    await settle();
    const W = () => J().weapons.find((x) => x.id === id)!;
    assert.equal(W().ammoType, 'm');
    const empty = () => gm.send('actor/updateItem', { actorId: 'pc_jane', list: 'weapons', itemId: id, patch: { ammoLoaded: 0 } });

    // Rules as written: AGI rounds per Complex Action, the reply and the log say another one is needed.
    await empty();
    let r = await gm.send('weapon/reload', { actorId: 'pc_jane', weaponId: id, free: true });
    assert.deepEqual([r.loaded, r.action, r.more], [agi, 'complex', true]);
    await settle();
    assert.equal(W().ammoLoaded, agi);
    assert.ok(gm.state.log.some((e) => e.i18n?.key?.endsWith('another one to fill it')));
    r = await gm.send('weapon/reload', { actorId: 'pc_jane', weaponId: id, free: true });
    assert.equal(r.ammoLoaded, 2 * agi);

    // House rule on: full in one Complex Action.
    await gm.send('houserules/set', { id: HR_INTERNAL_MAGAZINE_FULL, value: true });
    await empty();
    r = await gm.send('weapon/reload', { actorId: 'pc_jane', weaponId: id, free: true });
    assert.deepEqual([r.loaded, r.ammoLoaded, r.action, r.more], [cap, cap, 'complex', undefined]);

    // A crossbow keeps the book rule under the house rule.
    const xb = await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'weapons', item: { name: 'Heavy Crossbow', category: 'Crossbows', kind: 'ranged', skill: 'archery', ammo: `${cap}(m)`, mode: 'SS' } });
    await settle();
    await gm.send('actor/updateItem', { actorId: 'pc_jane', list: 'weapons', itemId: xb, patch: { ammoLoaded: 0 } });
    r = await gm.send('weapon/reload', { actorId: 'pc_jane', weaponId: xb, free: true });
    assert.equal(r.loaded, agi, 'crossbow: AGI bolts per Complex Action');
    await gm.send('houserules/set', { id: HR_INTERNAL_MAGAZINE_FULL, value: false });
  });
} finally {
  srv.stop();
}

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
