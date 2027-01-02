// Three-way merge of a runner played at several tables (shared/runner-merge.ts). No server.
//   node tools/test-runner-merge.ts
import assert from 'node:assert/strict';
import { mergeRunner, raisedTwice, sameValue } from '../shared/runner-merge.ts';
import type { Actor } from '../shared/types.ts';

let fails = 0;
const check = (name: string, fn: () => void) => {
  try {
    fn();
    console.log('ok  ', name);
  } catch (e) {
    fails++;
    console.log('FAIL', name, '\n     ', (e as Error).message);
  }
};

const sheet = (): Actor => ({
  id: 'pc-a', type: 'pc', name: 'Chrome', metatype: 'Ork', runnerId: 'run-1', bio: 'Born in Redmond',
  attributes: { BOD: 5, AGI: 4, EDG: 3 },
  condition: { physical: 0, stun: 0, overflow: 0 }, edge: { current: 3 },
  skills: [{ id: 'pistols', name: 'Pistolets', attr: 'AGI', rating: 3 }],
  knowledge: [], qualities: [], powers: [], spells: [], armor: [], augmentations: [], vehicles: [], martialArts: [],
  weapons: [
    { id: 'w1', name: 'Predator', ammo: { current: 15, max: 15 }, accessories: [{ id: 'acc1', name: 'Laser' }] },
    { id: 'w2', name: 'Knife' },
  ],
  gear: [{ id: 'g1', name: 'Medkit', rating: 3, qty: 1 }],
  contacts: [{ id: 'c1', name: 'Dante', connection: 4, loyalty: 2 }],
  sins: [{ id: 's1', name: 'J. Doe', rating: 4, licenses: ['Pistol'] }],
  lifestyles: [{ id: 'l1', name: 'Low', base: 'Low', monthsPaid: 1, home: { layout: 'flat', moves: 0, since: 1, mapId: 'map-a' } }],
  karma: 10, karmaTotal: 50, nuyen: 5000, streetCred: 5, notoriety: 1, publicAwareness: 0,
  history: [{ id: 'h1', ts: 1, text: 'Created' }],
}) as unknown as Actor;

/** A copy of the sheet, changed. */
const but = (fn: (a: any) => void, from: Actor = sheet()): Actor => {
  const a = structuredClone(from);
  fn(a);
  return a;
};
const ids = (list: Array<{ id?: string }> | undefined) => (list || []).map((x) => x.id);

check('nothing changed: same sheet, nothing to settle', () => {
  const r = mergeRunner(sheet(), sheet(), sheet());
  assert.deepEqual(r.actor, sheet());
  assert.deepEqual([r.conflicts.length, r.unresolved, r.taken.length], [0, 0, 0]);
});

check('changes on one side only: both kept', () => {
  const r = mergeRunner(sheet(), but((a) => { a.bio = 'New bio'; a.skills[0].rating = 4; }), but((a) => { a.attributes.AGI = 5; a.gear[0].rating = 6; }));
  assert.equal(r.unresolved, 0);
  assert.equal(r.actor.bio, 'New bio');
  assert.equal(r.actor.skills[0].rating, 4);
  assert.equal(r.actor.attributes.AGI, 5);
  assert.deepEqual(r.taken.map((t) => t.path), ['attributes.AGI', 'gear.g1.rating']);
  assert.deepEqual(r.taken[1].label, ['gear', 'Medkit', 'rating']);
});

check('karma, nuyen, reputation: the gains and costs of both tables count', () => {
  const r = mergeRunner(sheet(), but((a) => { a.karma = 15; a.karmaTotal = 55; a.nuyen = 2000; }), but((a) => { a.karma = 7; a.karmaTotal = 58; a.nuyen = 9000; a.notoriety = 2; }));
  assert.deepEqual([r.actor.karma, r.actor.karmaTotal, r.actor.nuyen, r.actor.notoriety], [12, 63, 6000, 2]);
  assert.equal(r.unresolved, 0);
});

check('stocks add up (never below 0); a magazine or a derived cost asks nothing', () => {
  const s = but((a) => { a.gear[0].qty = 10; a.weapons[0].ammoLoaded = 15; a.lifestyles[0].monthlyCost = 2000; });
  const r = mergeRunner(s, but((a) => { a.gear[0].qty = 7; a.weapons[0].ammoLoaded = 3; a.lifestyles[0].monthlyCost = 1; }, s), but((a) => { a.gear[0].qty = 4; a.weapons[0].ammoLoaded = 9; a.lifestyles[0].monthlyCost = 2; }, s));
  assert.deepEqual([r.actor.gear[0].qty, r.actor.weapons[0].ammoLoaded, r.conflicts.length], [1, 3, 0]);
  assert.equal(mergeRunner(s, but((a) => { a.gear[0].qty = 2; }, s), but((a) => { a.gear[0].qty = 1; }, s)).actor.gear[0].qty, 0);
});

check('items added and removed on each side', () => {
  const r = mergeRunner(sheet(), but((a) => { a.weapons.push({ id: 'w3', name: 'Ares Alpha' }); }), but((a) => { a.weapons = [a.weapons[0], { id: 'w4', name: 'Katana' }]; }));
  assert.deepEqual(ids(r.actor.weapons), ['w1', 'w3', 'w4']);
  assert.equal(r.unresolved, 0);
  const mine = mergeRunner(sheet(), but((a) => { a.contacts = []; }), sheet());
  assert.deepEqual(ids(mine.actor.contacts), []);
});

check('same field changed on both sides: a conflict, settled by a pick', () => {
  const l = but((a) => { a.contacts[0].loyalty = 3; a.contacts[0].connection = 5; });
  const i = but((a) => { a.contacts[0].loyalty = 1; });
  const r = mergeRunner(sheet(), l, i);
  assert.equal(r.unresolved, 1);
  assert.deepEqual(r.conflicts[0], { path: 'contacts.c1.loyalty', label: ['contacts', 'Dante', 'loyalty'], base: 2, local: 3, incoming: 1, picked: null });
  assert.equal(r.actor.contacts[0].loyalty, 3);
  const p = mergeRunner(sheet(), l, i, { 'contacts.c1.loyalty': 'incoming' });
  assert.equal(p.unresolved, 0);
  assert.deepEqual([p.actor.contacts[0].loyalty, p.actor.contacts[0].connection], [1, 5]);
});

check('same change on both sides: no conflict', () => {
  const raised = (n: number) => but((a) => { a.skills[0].rating = n; });
  assert.deepEqual(raisedTwice(sheet(), raised(4), raised(4)), [['skills', 'pistols']]);
  assert.deepEqual(raisedTwice(sheet(), raised(4), raised(5)), []);
  const up = but((a) => { a.skills[0].rating = 4; });
  assert.equal(mergeRunner(sheet(), up, structuredClone(up)).conflicts.length, 0);
});

check('removed on one side, changed on the other: a conflict either way', () => {
  const gone = but((a) => { a.gear = []; });
  const changed = but((a) => { a.gear[0].qty = 2; });
  const there = mergeRunner(sheet(), changed, gone);
  assert.equal(there.conflicts[0].path, 'gear.g1');
  assert.equal(there.conflicts[0].incoming, undefined);
  assert.deepEqual(ids(there.actor.gear), ['g1']);
  assert.deepEqual(ids(mergeRunner(sheet(), changed, gone, { 'gear.g1': 'incoming' }).actor.gear), []);
  assert.deepEqual(ids(mergeRunner(sheet(), gone, changed, { 'gear.g1': 'incoming' }).actor.gear), ['g1']);
  assert.deepEqual(ids(mergeRunner(sheet(), gone, changed, { 'gear.g1': 'local' }).actor.gear), []);
});

check('lists inside items merge too; lists of plain values are one value', () => {
  const r = mergeRunner(
    sheet(),
    but((a) => { a.weapons[0].accessories.push({ id: 'acc2', name: 'Silencer' }); a.sins[0].licenses = ['Pistol', 'Car']; }),
    but((a) => { a.weapons[0].accessories.push({ id: 'acc3', name: 'Scope' }); a.sins[0].licenses = ['Pistol', 'Magic']; }),
  );
  assert.deepEqual(ids((r.actor.weapons[0] as any).accessories), ['acc1', 'acc2', 'acc3']);
  assert.deepEqual(r.conflicts.map((c) => c.path), ['sins.s1.licenses']);
});

check("this table's game state stays", () => {
  const r = mergeRunner(
    sheet(),
    but((a) => { a.condition.physical = 4; a.gmNotes = 'Mole'; }),
    but((a) => { a.id = 'pc-b'; a.condition.physical = 9; a.edge.current = 0; a.gmNotes = 'Other'; a.hidden = true; a.effects = [{ id: 'e1' }]; a.lifestyles[0].home.mapId = 'map-b'; a.lifestyles[0].monthsPaid = 3; }),
  );
  assert.deepEqual([r.actor.id, r.actor.condition.physical, r.actor.edge.current, r.actor.gmNotes, r.actor.hidden, r.actor.effects], ['pc-a', 4, 3, 'Mole', undefined, undefined]);
  assert.equal(r.actor.lifestyles[0].home?.mapId, 'map-a');
  assert.equal(r.actor.lifestyles[0].monthsPaid, 3);
  assert.equal(r.conflicts.length, 0);
});

check("an item taken whole leaves the other table's map behind", () => {
  const r = mergeRunner(sheet(), sheet(), but((a) => { a.lifestyles.push({ id: 'l2', name: 'High', home: { layout: 'loft', mapId: 'map-b' } }); }));
  assert.deepEqual(r.actor.lifestyles[1].home, { layout: 'loft' });
  // A map drawn here is no change of the lifestyle: removed there, it goes.
  const gone = mergeRunner(sheet(), but((a) => { a.lifestyles[0].home.mapId = 'map-c'; }), but((a) => { a.lifestyles = []; }));
  assert.deepEqual([ids(gone.actor.lifestyles), gone.conflicts.length], [[], 0]);
});

check('the order of a list is no change', () => {
  const r = mergeRunner(sheet(), but((a) => { a.weapons.reverse(); }), sheet());
  assert.deepEqual([ids(r.actor.weapons), r.conflicts.length, r.taken.length], [['w2', 'w1'], 0, 0]);
  assert.ok(sameValue(but((a) => { a.weapons.reverse(); }), sheet()));
  assert.ok(!sameValue(['a', 'b'], ['b', 'a']));
});

check('history and runs: union, in time order, own campaign links kept', () => {
  const r = mergeRunner(
    sheet(),
    but((a) => { a.history.push({ id: 'h3', ts: 3, text: 'here', karma: 2 }); a.runs = [{ id: 'r1', questId: 'q1' }]; }),
    but((a) => { a.history.push({ id: 'h2', ts: 2, text: 'there' }); a.runs = [{ id: 'r1', questId: '' }, { id: 'r2', questId: '' }]; }),
  );
  assert.deepEqual(ids(r.actor.history), ['h1', 'h2', 'h3']);
  assert.deepEqual(r.actor.runs?.map((x) => [x.id, x.questId]), [['r1', 'q1'], ['r2', '']]);
});

check('no base: differences are conflicts, nothing is dropped', () => {
  const r = mergeRunner(null, but((a) => { a.karma = 12; }), but((a) => { a.weapons = [a.weapons[0], { id: 'w4', name: 'Katana' }]; }));
  assert.deepEqual(ids(r.actor.weapons), ['w1', 'w2', 'w4']);
  assert.ok(r.conflicts.some((c) => c.path === 'karma'));
});

check('two tables syncing in turn end up with the same runner, gains counted once', () => {
  const start = sheet();
  const a = but((x) => { x.karma += 5; x.weapons.push({ id: 'wa', name: 'From A' }); });
  const b = but((x) => { x.karma += 3; x.weapons.push({ id: 'wb', name: 'From B' }); });
  // A publishes; B merges (base = start) and publishes; A merges (its base = what it published).
  const b2 = mergeRunner(start, b, a).actor;
  const a2 = mergeRunner(a, a, b2).actor;
  assert.equal(b2.karma, 18);
  assert.equal(a2.karma, 18);
  assert.deepEqual(ids(a2.weapons).sort(), ids(b2.weapons).sort());
  // Syncing again changes nothing.
  const again = mergeRunner(b2, a2, b2);
  assert.ok(sameValue(again.actor, a2) && !again.taken.length && !again.conflicts.length);
});

check('inputs untouched; ids with dots and hostile keys are safe', () => {
  const base = sheet(), l = but((a) => { a.gear[0].id = 'g.1'; }), i = but((a) => { a.gear[0].id = 'g.1'; a.gear[0].rating = 2; });
  Object.assign(i, JSON.parse('{"magic":{"__proto__":{"evil":1},"tradition":"x"}}'));
  const copies = structuredClone([base, l]);
  const r = mergeRunner(but((a) => { a.gear[0].id = 'g.1'; a.gear[0].rating = 9; }), l, i);
  assert.deepEqual(r.conflicts.map((c) => c.path), ['gear.g%2E1.rating']);
  assert.equal((r.actor.magic as any).evil, undefined);
  r.actor.weapons[0].name = 'changed';
  assert.deepEqual([base, l], copies);
});

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
