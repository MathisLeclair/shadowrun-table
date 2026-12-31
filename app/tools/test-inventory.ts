// Inventory realism: node tools/test-inventory.ts  (ports 3443-3447 or SR_TEST_PORT…+4; exit code ≠ 0 on failure)
// 1) Pure rules (client/modules/sheet/inventory.js): ammo parsing, fire modes, ammo / clip compatibility, reload plans, migration.
// 2) Server (10-characters.js): firing consumption per mode, several magazines (Beretta Northstar), refusal + GM override, reload from ammo gear (qty decrement), clip swap,
//    ammunition change, grenades, equip / locations / containers permissions, active-off in a bag, names backfill, migration idempotence.
// 3) Foundry inventories on a copy of the GM's world (Jane's Duffel Bag / Backpack / House, Bricks' Go Bag), merge adoption.
// 4) Chummer locations: parse (<weaponlocations>) and export (new location node + item <location> guid).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, login, client, settle } from './test-client.ts';
import {
  parseAmmo, fireOptions, roundsFor, weaponModes, ammoInfo, ammoFits, clipFits, reloadPlan, guessContainerKind, normalizeInventory, readyCount, isGrenade,
  weaponAmmoClass, restrictionFits, usesAmmo, isLauncherProfile, ammoSlotCount, magazines, switchMagazine, isAdditionalClip, normalizeMagazines, hasRemovableClip, pickSpareClip,
} from '../client/modules/sheet/inventory.ts';
import type { RawData, WeaponLike } from '../client/modules/sheet/inventory.ts';
import { attr } from '../shared/sr5.ts';
import { normalizeActor, linkSubsystems } from '../client/modules/sheet/sheet-data.ts';
import type { Actor, Container } from '../shared/types.ts';
import { strDamageFormula, armorWorn, armorTotal, armorDisplay } from '../shared/sr5.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_PORT = Number(process.env.SR_TEST_PORT) || 3443;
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
const rejects = async (p: Promise<unknown>, re?: RegExp, _msg?: string) => {
  try {
    await p;
  } catch (err) {
    if (re) assert.match((err as Error).message, re);
    return err;
  }
  throw new Error('expected rejection');
};
let n = 0;
const mkId = (p: string) => `${p}_${++n}`;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

// ---------------------------------------------------------------------------
console.log('Pure rules');
await test('parseAmmo: capacity + reload type', () => {
  assert.deepEqual(parseAmmo('15(c)'), { max: 15, type: 'c' });
  assert.deepEqual(parseAmmo('42(c) or 21(c)'), { max: 42, type: 'c' });
  assert.deepEqual(parseAmmo('6(cy)'), { max: 6, type: 'cy' });
  assert.deepEqual(parseAmmo('2(b)'), { max: 2, type: 'b' });
  assert.deepEqual(parseAmmo('50(belt)'), { max: 50, type: 'belt' });
  assert.deepEqual(parseAmmo('100(d)'), { max: 100, type: 'd' });
  assert.deepEqual(parseAmmo('8(m)'), { max: 8, type: 'm' });
  assert.deepEqual(parseAmmo('1(ml)'), { max: 1, type: 'ml' });
  assert.deepEqual(parseAmmo('14'), { max: 14, type: '' });
  assert.deepEqual(parseAmmo('30(ceinture)'), { max: 30, type: 'belt' });
  assert.deepEqual(parseAmmo(''), { max: 0, type: '' });
  assert.deepEqual(parseAmmo('Energy'), { max: 0, type: '' });
});
await test('fire modes: Chummer and Foundry codes, SR5 rounds', () => {
  assert.deepEqual(weaponModes({ mode: 'SA/TR/TA' }), ['SA', 'BF', 'FA']);
  assert.deepEqual(weaponModes({ mode: 'SA/BF/FA' }), ['SA', 'BF', 'FA']);
  assert.deepEqual(weaponModes({ mode: 'CC' }), ['SS']);
  assert.deepEqual(fireOptions({ mode: 'SA/BF' }).map((o) => [o.id, o.rounds]), [['SA', 1], ['SB', 3], ['BF', 3], ['LB', 6]]);
  assert.deepEqual(fireOptions({ mode: 'FA' }).map((o) => [o.id, o.rounds]), [['FA', 6], ['FAC', 10], ['SUP', 20]]);
  assert.deepEqual(fireOptions({ mode: '' }).map((o) => o.id), ['SS'], 'no mode: single shot');
  assert.equal(roundsFor({ mode: 'SA/TR/TA' }, 'LB'), 6);
  assert.equal(roundsFor({ mode: 'SA/TR/TA' }, 'nope'), 1, 'unknown option → first mode');
});
await test('ammunition compatibility (Foundry names in notes, Chummer extra / ammoforweapontype)', () => {
  const sniper: WeaponLike = { name: 'Ares Desert Strike', category: 'Fusils de précision', categoryEn: 'Sniper Rifles', kind: 'ranged', ammo: '14' };
  const shotgun: WeaponLike = { name: 'Enfield AS-7', category: 'Fusils à pompe', categoryEn: 'Shotguns', kind: 'ranged', ammo: '10(c)' };
  const taser: WeaponLike = { name: 'Defiance EX Shocker', category: 'Pistolets à impulsion électrique', categoryEn: 'Tasers', kind: 'ranged', ammo: '4(m)' };
  const bow: WeaponLike = { name: 'Arc (Indice 10)', category: 'Arcs', kind: 'ranged', ammo: '1' };
  const apds = { name: 'Mun. : Balles ADPS', nameEn: 'Ammo: APDS', notes: 'Ammo: APDS (Sniper Rifles)', category: 'Munitions', qty: 23 };
  const darts = { name: 'Mun. : Dards taser', notes: 'Ammo: Taser Dart (Tasers)', qty: 68 };
  const arrows = { name: 'Mun. : Flèches standard', notes: 'Arrow: Standard (Bows)', qty: 100 };
  const chummer = { name: 'Mun. : Balles ADPS', choice: 'Shotguns', ammoFor: 'gun', qty: 30 };
  const generic = { name: 'Mun. : Balles normales', nameEn: 'Ammo: Regular Ammo', qty: 50 };
  const knife = { name: 'Couteau de lancer', notes: 'Throwing Knife', category: 'Munitions', qty: 10 };
  assert.equal(weaponAmmoClass(taser), 'taser');
  assert.equal(weaponAmmoClass(bow), 'bow');
  assert.ok(ammoFits(apds, sniper) && !ammoFits(apds, shotgun), 'APDS (Sniper Rifles) only fits sniper rifles');
  assert.ok(ammoFits(darts, taser) && !ammoFits(darts, sniper));
  assert.ok(ammoFits(arrows, bow) && !ammoFits(arrows, shotgun));
  assert.ok(ammoFits(chummer, shotgun) && !ammoFits(chummer, sniper), 'Chummer <extra> = weapon category');
  assert.ok(ammoFits(generic, sniper) && ammoFits(generic, shotgun) && !ammoFits(generic, taser), 'no category: any firearm');
  assert.equal(ammoInfo(knife), null, 'throwing knives are not ammunition');
  assert.ok(restrictionFits('Heavy Pistols', { categoryEn: 'Heavy Pistols' }) && restrictionFits('Shotgun', { categoryEn: 'Shotguns' }));
  const clip = { name: 'Chargeur supplémentaire', notes: 'Spare Clip (Ares Desert Strike)', qty: 1 };
  assert.ok(clipFits(clip, sniper) && !clipFits(clip, shotgun), 'spare clip of that weapon only');
  assert.ok(!ammoFits(clip, sniper), 'a clip is not rounds');
});
await test('reload plans (SR5 p. 163 « Reloading Weapons »)', () => {
  assert.deepEqual(reloadPlan({ ammoType: 'c' }, { clip: true }), { action: 'simple', perAction: Infinity, swap: true }, 'clip change (one Simple Action: documented simplification)');
  // Regression: « Fill Clip » / « Fill Belt / Drum » without a spare = AGI rounds per Complex Action, not the whole magazine.
  assert.deepEqual(reloadPlan({ ammoType: 'c' }, { clip: false, agi: 6 }), { action: 'complex', perAction: 6, swap: false });
  assert.deepEqual(reloadPlan({ ammoType: 'd' }, { clip: false, agi: 4 }), { action: 'complex', perAction: 4, swap: false });
  assert.deepEqual(reloadPlan({ ammoType: 'belt' }, { clip: false, agi: 4 }), { action: 'complex', perAction: 4, swap: false });
  assert.deepEqual(reloadPlan({ ammoType: 'belt' }, { clip: true }), { action: 'complex', perAction: Infinity, swap: true });
  assert.deepEqual(reloadPlan({ ammoType: 'm' }, { agi: 5 }), { action: 'complex', perAction: 5, swap: false }, 'internal magazine: AGI rounds per Complex Action (Beretta Northstar 6(m), AGI 5)');
  // House rule internalMagazineFull (shared/house-rules.ts): a firearm's internal magazine fills in one Complex Action.
  const hr = { internalMagazineFull: true };
  const northstar = { name: 'Beretta Northstar', category: 'Shotguns', ammoType: 'm' };
  assert.deepEqual(reloadPlan(northstar, { agi: 5, houseRules: hr }), { action: 'complex', perAction: Infinity, swap: false }, 'house rule: full in one Complex Action');
  assert.deepEqual(reloadPlan(northstar, { agi: 5, houseRules: { internalMagazineFull: false } }), { action: 'complex', perAction: 5, swap: false }, 'house rule off');
  assert.deepEqual(reloadPlan(northstar, { agi: 5, houseRules: { internalMagazineFull: 'yes' } as never }), { action: 'complex', perAction: 5, swap: false }, 'invalid stored value = default');
  for (const w of [{ name: 'Heavy Crossbow', category: 'Crossbows', ammoType: 'm' }, { name: 'Aztechnology Striker', category: 'Missile Launchers', ammoType: 'm' }, { name: 'Krime Bomb', category: 'Assault Cannons', ammoType: 'm' }, { name: 'Ares Antioch-2', category: 'Grenade Launchers', ammoType: 'm' }]) {
    assert.equal(reloadPlan(w, { agi: 5, houseRules: hr }).perAction, 5, `${w.name}: keeps the book rule under the house rule`);
  }
  assert.deepEqual(reloadPlan({ ammoType: 'cy' }, { agi: 4, houseRules: hr }), { action: 'complex', perAction: 4, swap: false }, 'house rule: cylinders unchanged');
  assert.deepEqual(reloadPlan({ ammoType: 'c' }, { agi: 4, houseRules: hr }), { action: 'complex', perAction: 4, swap: false }, 'house rule: « Fill Clip » unchanged');
  assert.deepEqual(reloadPlan({ ammoType: 'b' }), { action: 'complex', perAction: 2, swap: false });
  // Regression: speed loader = Complex Action (not Simple).
  assert.deepEqual(reloadPlan({ ammoType: 'cy' }, { agi: 4, loader: true }), { action: 'complex', perAction: Infinity, swap: true });
  assert.deepEqual(reloadPlan({ ammoType: 'cy' }, { agi: 4 }), { action: 'complex', perAction: 4, swap: false });
  assert.deepEqual(reloadPlan({ ammoType: 'ml' }), { action: 'complex', perAction: 1, swap: false });
  assert.equal(reloadPlan({ name: 'Arc', category: 'Arcs', ammoType: '' }).action, 'simple');
});
await test('grenades: launcher profiles are not single-use, hand grenades never track rounds', () => {
  // Regression: « Minigrenade: … » weapon entries (launcher ammo profiles) were deleted by one attack.
  const profile: WeaponLike = { name: 'Minigrenade: High Explosive', kind: 'ranged', skill: 'heavy_weapons', ammo: '' };
  assert.ok(isLauncherProfile(profile) && !isGrenade(profile));
  const launcher: WeaponLike = { name: 'ArmTech MGL-12', category: 'Grenade Launchers', kind: 'ranged', skill: 'heavy_weapons', ammo: '12(c)', ammoMax: 12 };
  assert.ok(!isGrenade(launcher) && usesAmmo(launcher), 'a grenade launcher has a magazine');
  // Regression: Chummer hand grenades (« <ammo>1</ammo> ») became one-round guns.
  const hand: WeaponLike = { name: 'Grenade: Gas', kind: 'ranged', skill: 'throwing_weapons', ammo: '1' };
  assert.ok(isGrenade(hand) && !usesAmmo(hand));
  const a = { weapons: [{ ...hand, id: 'h', ammoMax: 1, ammoLoaded: 1, ammoType: '' }] };
  normalizeInventory(a, mkId);
  assert.equal(a.weapons[0].ammoMax, undefined, 'live actors imported before the fix lose their magazine');
});
await test('container kinds guessed from names', () => {
  assert.equal(guessContainerKind('Duffel Bag'), 'bag');
  assert.equal(guessContainerKind('Sac à dos'), 'bag');
  assert.equal(guessContainerKind('House'), 'safehouse');
  assert.equal(guessContainerKind('Coffre de la voiture'), 'vehicle');
  assert.equal(guessContainerKind('Holster'), 'body');
  assert.equal(guessContainerKind('Truc'), 'other');
});
await test('carry bags of the catalog open a container once (Anthony’s Backpack), Foundry inventories of the same name are linked', () => {
  const BACKPACK_GOOD = 'd7c98f39-279e-4169-8818-0c3cad08205b';
  const DUFFEL_NICE = 'c22784cf-6ff2-4f65-9120-0be4d8eec1e3';
  const CHIPS = '989796e7-445e-4fa7-87b5-3152612fa6ee'; // Bag of Chips (Large): food, not a bag
  const anthony: RawData = { gear: [{ id: 'g_bp', name: 'Sac à dos (Bonne qualité)', catalogId: BACKPACK_GOOD, qty: 1 }, { id: 'g_chips', name: 'Bag of Chips (Large)', catalogId: CHIPS, qty: 1 }] };
  normalizeInventory(anthony, mkId);
  assert.deepEqual(anthony.containers, [{ id: 'bag_g_bp', name: 'Sac à dos (Bonne qualité)', kind: 'bag', itemId: 'g_bp' }]);
  assert.equal(anthony.gear[0].location, 'on', 'the bag itself stays carried');
  const once = clone(anthony);
  normalizeInventory(anthony, mkId);
  assert.deepEqual(anthony, once, 'idempotent');
  anthony.containers = []; // the owner deletes the container
  normalizeInventory(anthony, mkId);
  assert.deepEqual(anthony.containers, [], 'a deleted container does not come back');
  // Jane: Foundry inventory « Duffel Bag » + the item « Sac de sport (Luxe) » → one container, linked.
  const jane: RawData = { containers: [{ id: 'fvtt_inv_duffel_bag', name: 'Duffel Bag', kind: 'bag' }, { id: 'fvtt_inv_house', name: 'House', kind: 'safehouse' }], gear: [{ id: 'g_db', name: 'Sac de sport (Luxe)', catalogId: DUFFEL_NICE, qty: 1, location: 'fvtt_inv_house' }] };
  normalizeInventory(jane, mkId);
  assert.deepEqual(jane.containers.map((c: Container) => [c.id, c.itemId]), [['fvtt_inv_duffel_bag', 'g_db'], ['fvtt_inv_house', undefined]]);
  // A Chummer item: the id a Chummer re-import gives that bag, so both meet on one container.
  const chum: RawData = { gear: [{ id: 'g_c', name: 'Backpack (Good)', catalogId: BACKPACK_GOOD, chummerGuid: 'ABCD-1', qty: 1 }] };
  normalizeInventory(chum, mkId);
  assert.equal(chum.containers[0].id, 'chumgear_abcd-1');
  // Already linked (a Chummer bag with contents): nothing added.
  const linked: RawData = { containers: [{ id: 'chumgear_x', name: 'Backpack', kind: 'bag', itemId: 'g_l' }], gear: [{ id: 'g_l', name: 'Backpack (Good)', catalogId: BACKPACK_GOOD, qty: 1 }] };
  normalizeInventory(linked, mkId);
  assert.equal(linked.containers.length, 1);
  assert.equal(linked.gear[0].bagMade, true);
});
await test('migration (normalizeInventory) is idempotent; legacy ammoLeft adopted; ready defaults; stored items switched off', () => {
  // Raw legacy data (bad ids, ammoLeft, missing fields): normalizeInventory works on untyped actors.
  const a: RawData = {
    containers: [{ name: 'Sac', kind: 'bag' }, { id: 'on', name: 'bad id' }],
    weapons: [
      { id: 'u', name: 'Mains nues', kind: 'melee', skill: 'unarmed_combat' },
      { id: 'k', name: 'Couteau', kind: 'melee', skill: 'blades' },
      { id: 'k2', name: 'Machette', kind: 'melee', skill: 'blades' },
      { id: 'p', name: 'Ares Predator V', kind: 'ranged', skill: 'pistols', ammo: '15(c)', ammoLeft: 7 },
      { id: 'r', name: 'Fusil', kind: 'ranged', skill: 'longarms', ammo: '10(m)' },
      { id: 'g', name: 'Grenade: Flash-Bang', kind: 'ranged', skill: 'throwing_weapons', ammo: '' },
    ],
    armor: [{ id: 'a', name: 'Veste', rating: 12, equipped: true, location: 'ghost' }],
    gear: [{ id: 'x', name: 'Lunettes', active: true }],
  };
  normalizeInventory(a, mkId);
  const once = clone(a);
  normalizeInventory(a, mkId);
  assert.deepEqual(a, once, 'idempotent');
  assert.equal(a.containers.length, 2);
  assert.notEqual(a.containers[1].id, 'on', '« on » is reserved');
  const w = Object.fromEntries(a.weapons.map((x: RawData) => [x.id, x]));
  assert.equal(w.p.ammoMax, 15);
  assert.equal(w.p.ammoType, 'c');
  assert.equal(w.p.ammoLoaded, 7, 'legacy ammoLeft adopted');
  assert.equal(w.p.ammoLeft, undefined);
  assert.equal(w.p.ammoKind.name, 'Ammo: Regular Ammo');
  assert.equal(w.r.ammoLoaded, 10, 'full by default');
  assert.deepEqual(['u', 'k', 'k2', 'p', 'r', 'g'].map((id) => w[id].equipped), [true, true, false, true, false, false], 'unarmed + first melee + first ranged');
  assert.equal(a.armor[0].location, 'on', 'unknown container → « Sur soi »');
  // Stored away: switched off.
  a.gear[0].location = a.containers[0].id;
  a.weapons[3].location = a.containers[0].id;
  normalizeInventory(a, mkId);
  assert.equal(a.gear[0].active, false);
  assert.equal(a.weapons[3].equipped, false);
  assert.equal(readyCount(a).ranged, 0);
  assert.ok(isGrenade(w.g));
});
await test('normalizeActor runs the migration on the seed PCs (idempotent)', () => {
  const pcs = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'seed', 'actors', 'pcs.json'), 'utf8'));
  for (const pc of pcs) {
    normalizeActor(pc, mkId);
    const once = JSON.stringify(pc);
    normalizeActor(pc, mkId);
    assert.equal(JSON.stringify(pc), once, pc.id);
    assert.ok(Array.isArray(pc.containers));
    for (const l of ['weapons', 'armor', 'gear']) for (const it of pc[l]) assert.ok(it.location, `${pc.id} ${it.name} location`);
  }
});


await test('worn armor (SR5 p. 169, Run & Gun p. 59, as Chummer): best outfit, « + » pieces up to STR, Custom Fit (Stack), encumbrance', () => {
  const who = (str: number, armor: unknown[]) => ({ attributes: { STR: str, AGI: 5, REA: 4 }, armor }) as unknown as Actor;
  const jacket = { id: 'j', name: 'Armor Jacket', rating: 12, equipped: true };
  const clothes = { id: 'c', name: 'Actioneer Business Clothes', rating: 8, equipped: true };
  const helmet = { id: 'h', name: 'Helmet', rating: 2, equipped: true, stack: true };
  const shield = { id: 's', name: 'Riot Shield', rating: 6, equipped: true, stack: true };
  const coat = { id: 'k', name: 'Mortimer of London: Argentum Coat', rating: 12, stackRating: 4, equipped: true };
  const suit = { id: 'u', name: 'Mortimer of London: Berwick Suit', rating: 9, equipped: true };
  assert.equal(armorTotal(who(3, [jacket, clothes])), 12, 'one outfit: the best');
  assert.equal(armorTotal(who(3, [jacket, helmet])), 14, 'helmet stacks');
  // Caster, STR 2, riot shield +6 (SR5 p. 169 example): +2 counts, 4 points over → −2 AGI and REA.
  const caster = who(2, [shield]);
  assert.deepEqual([armorTotal(caster), armorWorn(caster).encumbrance], [2, -2]);
  assert.deepEqual([attr(caster, 'AGI'), attr(caster, 'REA'), attr(caster, 'STR')], [3, 2, 2]);
  assert.equal(armorWorn(who(2, [{ ...shield, rating: 3 }])).encumbrance, 0, '1 point over: no penalty');
  // Custom Fit (Stack): alone 12; over the suit +4 (9 + 4 = 13); with the jacket: jacket 12 + 4.
  assert.equal(armorTotal(who(5, [coat])), 12);
  assert.equal(armorTotal(who(5, [coat, suit])), 13);
  assert.equal(armorTotal(who(6, [coat, jacket, helmet])), 18, 'jacket 12 + coat +4 + helmet +2');
  assert.equal(armorTotal(who(3, [coat, jacket, helmet])), 15, 'stack bonuses capped at STR 3');
  assert.deepEqual(armorWorn(who(5, [coat, suit])).stacked.map((x) => [x.armor.id, x.value]), [['k', 4]]);
  assert.deepEqual([armorDisplay(coat), armorDisplay(helmet), armorDisplay(jacket)], ['12 / +4', '+2', '12']);
  // Implanted / natural armor stored as a stacking piece: full value, no cap, no encumbrance.
  const troll = who(1, [{ id: 'd', name: 'Dermal Plating 3', rating: 3, equipped: true, stack: true, natural: true }, jacket]);
  assert.deepEqual([armorTotal(troll), armorWorn(troll).encumbrance], [15, 0]);
});
await test('implant subsystems: linked from their « Subsystem of X » note (both languages), bad links dropped', () => {
  const augs: RawData[] = [
    { id: 'e1', name: 'Cybereyes Basic System' },
    { id: 's1', name: 'Thermo', notes: 'Sous-système de Cybereyes Basic System — SR5 p.453' },
    { id: 'e2', name: 'Yeux', nameEn: 'Cybereyes Basic System' },
    { id: 's2', name: 'Low-light', notes: 'Subsystem of Cybereyes Basic System' }, // closest implant of that name before it
    { id: 's3', name: 'Flare', notes: 'Sous-système de Cyberears' }, // no such implant
    { id: 's4', name: 'Kept', parentId: 'e1' },
    { id: 's5', name: 'Gone', parentId: 'nope' },
    { id: 'l1', name: 'A', parentId: 'l2' }, { id: 'l2', name: 'B', parentId: 'l1' }, // loop
  ];
  linkSubsystems(augs);
  const p = Object.fromEntries(augs.map((x) => [x.id, x.parentId ?? null]));
  assert.deepEqual([p.s1, p.s2, p.s3, p.s4, p.s5], ['e1', 'e2', null, 'e1', null]);
  assert.ok(!p.l1 || !p.l2, 'loop broken');
});


const NORTHSTAR = 'f5ae45ef-f4f6-4d9a-873f-81e4ee973dc1';
const ADD_CLIP = { name: 'Additional Clip/Magazine', catalogId: 'd2a1cc9b-72e3-49df-957c-8ed6fb47a813', mount: 'Internal', cost: 0, avail: '', included: true };
const northstar = (extra: RawData = {}): RawData => ({
  id: 'ns', name: 'Beretta Northstar', catalogId: NORTHSTAR, kind: 'ranged', skill: 'longarms', mode: 'SA', ammo: '6(m)',
  accessories: [ADD_CLIP, { name: 'Smartgun System, Internal', mount: 'Internal', cost: 0, avail: '', included: true, effects: { smartgun: true } }], ...extra,
});
await test('Additional Clip/Magazine: two magazines (Beretta Northstar 6(m) × 2, SL p. 39)', () => {
  assert.ok(isAdditionalClip(ADD_CLIP) && isAdditionalClip({ name: 'Chargeur supplémentaire' }) && !isAdditionalClip({ name: 'Spare Clip' }));
  const a: RawData = { weapons: [northstar(), { id: 'p', name: 'Pistol', kind: 'ranged', ammo: '15(c)' }] };
  normalizeInventory(a, mkId);
  const w = a.weapons[0];
  assert.equal(ammoSlotCount(w), 2);
  assert.deepEqual([w.ammoMax, w.ammoLoaded, w.activeSlot, w.ammoSlots.length], [6, 6, 0, 2]);
  assert.equal(w.ammoSlots[1].loaded, 6, 'a new magazine starts full');
  assert.equal(w.ammoSlots[1].ammoKind.name, 'Ammo: Regular Ammo');
  assert.equal(a.weapons[1].ammoSlots, undefined, 'one magazine: no slots');
  assert.equal(magazines(a.weapons[1]), null);
  // Fire 4 from magazine 1, load magazine 2 with APDS, switch: rounds and ammunition follow the magazine.
  w.ammoLoaded = 2;
  w.ammoSlots[1] = { loaded: 5, ammoKind: { name: 'Ammo: APDS' } };
  assert.equal(switchMagazine(w), 1);
  assert.deepEqual([w.activeSlot, w.ammoLoaded, w.ammoKind.name], [1, 5, 'Ammo: APDS']);
  assert.deepEqual(w.ammoSlots[0], { loaded: 2, ammoKind: { name: 'Ammo: Regular Ammo', nameFr: 'Mun. : Balles normales', catalogId: 'b2a0b340-c793-4322-8422-8b03d18a6fae' } });
  assert.equal(switchMagazine(w, 1), -1, 'already in use');
  assert.equal(switchMagazine(w), 0, 'wraps around');
  assert.deepEqual([w.ammoLoaded, w.ammoKind.name], [2, 'Ammo: Regular Ammo']);
  const once = JSON.stringify(a);
  normalizeInventory(a, mkId);
  assert.equal(JSON.stringify(a), once, 'idempotent');
  // Accessory removed while magazine 2 is in use: that one stays loaded.
  switchMagazine(w);
  w.accessories = w.accessories.filter((x: RawData) => !isAdditionalClip(x));
  normalizeMagazines(w);
  assert.deepEqual([w.ammoSlots, w.activeSlot, w.ammoLoaded], [undefined, undefined, 5]);
});


await test('unload / load: removable clips, spare clip choice, noClip kept only where it means something', () => {
  assert.ok(hasRemovableClip({ kind: 'ranged', ammo: '15(c)', ammoMax: 15, ammoType: 'c' }) && hasRemovableClip({ kind: 'ranged', ammo: '50(belt)', ammoMax: 50, ammoType: 'belt' }));
  assert.ok(!hasRemovableClip({ kind: 'ranged', ammo: '6(m)', ammoMax: 6, ammoType: 'm' }) && !hasRemovableClip({ kind: 'ranged', ammo: '6(cy)', ammoMax: 6, ammoType: 'cy' }));
  const w = { name: 'Colt Government 2066', kind: 'ranged' as const, ammo: '14(c)', ammoMax: 14, ammoType: 'c' };
  const items: RawData[] = [
    { id: 'g', name: 'Chargeur supplémentaire', qty: 2 },
    { id: 's', name: 'Chargeur supplémentaire (Colt Government 2066)', choice: 'Colt Government 2066', qty: 1 },
    { id: 'o', name: 'Spare Clip (Ares Predator V)', choice: 'Ares Predator V', qty: 4 },
  ];
  assert.equal(pickSpareClip(items, w)?.id, 's', 'one made for the weapon first');
  items[1].qty = 0;
  assert.equal(pickSpareClip(items, w)?.id, 'g', 'then a generic one (another weapon’s clip never)');
  assert.equal(pickSpareClip(items, w, () => 0, { withRounds: false })?.id, 's', 'giving one back: even an empty stack of its own');
  assert.equal(pickSpareClip(items, w, (g) => (g.id === 'g' ? 2 : 0))?.id, undefined, 'out of reach: none');
  const a: RawData = { weapons: [{ id: 'c', ...w, noClip: true, ammoLoaded: 9 }, { id: 'm', name: 'Northstar', kind: 'ranged', ammo: '6(m)', noClip: true, ammoLoaded: 4 }] };
  normalizeInventory(a, mkId);
  assert.deepEqual([a.weapons[0].noClip, a.weapons[0].ammoLoaded], [true, 0], 'no clip: nothing loaded');
  assert.deepEqual([a.weapons[1].noClip, a.weapons[1].ammoLoaded], [undefined, 4], 'internal magazine: noClip dropped');
});

// ---------------------------------------------------------------------------
console.log('Server');
const srv = await startServer({ port: BASE_PORT });
// Phase-1 sockets: closed with the server, or their reconnect loop keeps the process alive.
const phase1: { close(): void }[] = [];
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const jane = await client(srv.url, await login(srv.url, { role: 'player', name: 'Baptiste', characterId: 'pc_jane' }));
  const bricks = await client(srv.url, await login(srv.url, { role: 'player', name: 'Sploadie', characterId: 'pc_bricks' }));
  phase1.push(gm, jane, bricks);
  await settle();
  const J = () => gm.state.actors.pc_jane;
  const weapon = (re: RegExp) => J().weapons.find((w) => re.test(w.nameEn || w.name))!;

  await test('melee damage with STR baked in (Foundry): the catalog formula back at boot, typed values kept', async () => {
    const w = (actor: string, name: string) => (gm.state.actors[actor].weapons as Array<{ name: string; nameFr?: string; damage: string }>).find((x) => (x.nameFr || x.name) === name)?.damage;
    assert.equal(w('pc_anthony', 'Nodachi'), '(STR+5)P', 'Nodachi 11P at STR 6');
    assert.equal(w('pc_anklay', 'Couteau'), '(STR+1)P', 'knife 11P at STR 6 + 4 augmented');
    assert.equal(w('pc_anklay', 'Crosse de fusil'), '(STR+3)S');
    assert.equal(w('pc_christopher', 'Couteau de combat'), '(STR+2)P', 'already a formula');
    assert.match(String(w('pc_anthony', 'Électro-gants (Paire)')), /^8S/, 'fixed damage stays');
    assert.equal(strDamageFormula('11P', '(STR+5)P', [6]), '(STR+5)P');
    assert.equal(strDamageFormula('12P', '(STR+5)P', [6]), null, 'a value the GM typed');
    assert.equal(strDamageFormula('11S', '(STR+5)P', [6]), null, 'another damage type');
    assert.equal(strDamageFormula('8S(e)', '(STR+2)S(e)', [6]), '(STR+2)S(e)', 'element kept');
    assert.equal(strDamageFormula('9S(e)', '9S(e)', [6]), null, 'catalog without STR');
  });

  await test('seed: Christopher’s cybereye subsystems linked once the catalog names are filled (boot)', async () => {
    const augs = gm.state.actors.pc_christopher.augmentations;
    const eyes = augs.find((x) => x.nameEn === 'Cybereyes Basic System')!;
    assert.deepEqual(augs.filter((x) => x.parentId === eyes.id).map((x) => [x.name, x.nameFr]), [['Image Link', 'Interface visuelle'], ['Thermographic Vision', 'Vision thermographique'], ['Low-Light Vision', 'Nyctalopie'], ['Flare Compensation', 'Compensation anti-flash']]);
  });
  await test('catalog names in both languages, category backfill, catalogId by exact name', async () => {
    const enfield = weapon(/Enfield/);
    assert.equal(enfield.nameEn, 'Enfield AS-7');
    assert.equal(enfield.categoryEn, 'Shotguns');
    assert.equal(enfield.categoryFr, 'Fusils à pompe');
    const apds = J().gear.find((g) => /APDS/.test(g.name))!;
    assert.deepEqual([apds.name, apds.nameEn, apds.category, apds.categoryFr], ['Ammo: APDS', 'Ammo: APDS', 'Ammunition', 'Munitions'], 'stored in English, French beside it');
    assert.equal(apds.nameFr, 'Mun. : Balles ADPS');
    // Qualities / powers imported in French get their English catalog name too.
    const pretty = J().qualities.find((q) => q.nameFr === 'Époustouflant')!;
    assert.equal(pretty.name, 'Too Pretty To Hit');
    assert.equal(J().powers.find((p) => p.nameFr === 'Ton autoritaire')!.name, 'Authoritative Tone');
    const id =await gm.send('actor/addItem', { actorId: 'pc_bricks', list: 'weapons', item: { name: 'Ares Predator V', kind: 'ranged', skill: 'pistols', ammo: '15(c)', mode: 'SA' } });
    const custom = await gm.send('actor/addItem', { actorId: 'pc_bricks', list: 'weapons', item: { name: 'Bessie', catalogId: enfield.catalogId, kind: 'ranged', ammo: '10(c)' } });
    await settle();
    const b = gm.state.actors.pc_bricks;
    const pred = b.weapons.find((w) => w.id === id)!;
    assert.ok(pred.catalogId, 'catalogId backfilled by exact English name');
    assert.equal(pred.nameFr, 'Ares Predator V');
    const bessie = b.weapons.find((w) => w.id === custom)!;
    assert.equal(bessie.nameFr, undefined, 'a renamed item keeps its own name');
    assert.equal(bessie.categoryEn, 'Shotguns', 'no stored category: the catalog’s');
    await gm.send('actor/updateItem', { actorId: 'pc_bricks', list: 'weapons', itemId: custom, patch: { category: 'Fusil de famille' } });
    await settle();
    assert.equal(gm.state.actors.pc_bricks.weapons.find((w) => w.id === custom)!.categoryEn, undefined, 'a custom category drops the catalog ones');
  });

  await test('firing consumes rounds per fire mode; not enough → refused; GM override', async () => {
    const w = weapon(/Enfield/); // SA/TR, 10(c)
    assert.equal(w.ammoMax, 10);
    assert.equal(w.ammoLoaded, 10);
    let r = await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill, fireMode: 'BF' });
    assert.deepEqual([r.fire.rounds, r.fire.left], [3, 7]);
    r = await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill }); // default: first mode (SA, 1 round)
    assert.equal(r.fire.mode, 'SA');
    assert.equal(r.fire.left, 6);
    await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill, fireMode: 'LB' }); // 6 → 0
    await settle();
    assert.equal(weapon(/Enfield/).ammoLoaded, 0);
    await rejects(jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill, fireMode: 'SA' }), /Not enough ammo — reload/);
    await rejects(jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill, fireMode: 'FA' }), /cannot fire in that mode/);
    await rejects(jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill, ammoOverride: true }), /Not enough ammo/, 'players cannot override');
    r = await gm.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill, fireMode: 'BF', ammoOverride: true });
    assert.equal(r.fire.rounds, 0, 'GM override fires what is left');
    await settle();
    const log = gm.state.log.filter((e) => e.kind === 'roll' && e.roll?.fire).length;
    assert.ok(log >= 4, 'rolls record the shot');
    // Melee: nothing used
    const knife = J().weapons.find((x) => x.kind === 'melee')!;
    r = await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: knife.id, skillId: knife.skill });
    assert.equal(r.fire, undefined);
  });

  await test('fewer rounds than the mode: fires what is left, defense modifier reduced (SR5 p. 180); empty = refused', async () => {
    const id = await gm.send('actor/addItem', { actorId: 'pc_bricks', list: 'weapons', item: { name: 'Ares Alpha', kind: 'ranged', skill: 'automatics', ammo: '42(c)', mode: 'SA/BF/FA', equipped: true } });
    const B = () => gm.state.actors.pc_bricks.weapons.find((x) => x.id === id)!;
    await gm.send('actor/updateItem', { actorId: 'pc_bricks', list: 'weapons', itemId: id, patch: { ammoLoaded: 1 } });
    await settle();
    let r = await bricks.send('dice/roll', { actorId: 'pc_bricks', weaponId: id, skillId: 'automatics', fireMode: 'BF' });
    assert.deepEqual([r.fire.rounds, r.fire.left, r.fire.short, r.fire.defense], [1, 0, 2, 0], 'BF with 1 round: −2 + 2 = 0');
    await rejects(bricks.send('dice/roll', { actorId: 'pc_bricks', weaponId: id, skillId: 'automatics', fireMode: 'BF' }), /Not enough ammo — reload/, 'empty: refused');
    await gm.send('actor/updateItem', { actorId: 'pc_bricks', list: 'weapons', itemId: id, patch: { ammoLoaded: 7 } });
    r = await bricks.send('weapon/fire', { actorId: 'pc_bricks', weaponId: id, mode: 'FAC' });
    assert.deepEqual([r.rounds, r.short, r.defense], [7, 3, -6], 'FA complex with 7 rounds: −9 + 3');
    await gm.send('actor/updateItem', { actorId: 'pc_bricks', list: 'weapons', itemId: id, patch: { ammoLoaded: 15 } });
    r = await bricks.send('weapon/fire', { actorId: 'pc_bricks', weaponId: id, mode: 'SUP' });
    assert.deepEqual([r.rounds, r.short, r.narrower, r.defense], [15, 5, 2, undefined], 'suppressive fire: 1 m narrower per 2 missing rounds');
    await settle();
    assert.equal(B().ammoLoaded, 0);
  });

  await test('reload from compatible ammunition gear: qty decremented, action type, ownership', async () => {
    const w = weapon(/Enfield/);
    const box = () => J().gear.find((g) => /Stick-n-Shock \(Shotguns\)/.test(g.notes || ''))!;
    const before = box().qty;
    await rejects(bricks.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id }), /not yours/);
    const apds = J().gear.find((g) => /APDS \(Sniper Rifles\)/.test(g.notes || ''))!;
    await rejects(jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id, sourceItemId: apds.id }), /not compatible/);
    // Automatic pick: carried boxes before bags (the loose Stick-n-Shock round on Jane before the box in her Backpack).
    const carried = J().gear.find((g) => /Stick-n-Shock/.test(g.notes || '') && g.id !== box().id && g.location === 'on');
    if (carried && box().location !== 'on') {
      const r0 = await jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id });
      assert.equal(r0.sourceId, carried.id, 'carried rounds first');
      assert.equal(r0.loaded, Math.min(10, carried.qty));
      await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill, fireMode: 'SA', ammoOverride: false }).catch(() => {});
    }
    await settle();
    const need = 10 - (weapon(/Enfield/).ammoLoaded || 0);
    const agi = attr(J(), 'AGI');
    const r = await jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id, sourceItemId: box().id });
    assert.equal(r.sourceId, box().id, 'the shotgun rounds (Shotguns) fit the Enfield');
    assert.equal(r.loaded, Math.min(need, agi), 'no spare clip (« Fill Clip »): AGI rounds per Complex Action');
    assert.equal(r.action, 'complex', 'no spare clip for the Enfield: loose rounds');
    assert.equal(r.swap, false);
    assert.equal(!!r.more, need > agi, 'not full after the action: the reply says another one is needed');
    await settle();
    if (need > agi) assert.ok(gm.state.log.some((e) => e.i18n?.key?.endsWith('another one to fill it')), 'logged: another Complex Action to fill it');
    let used = r.loaded;
    while (used < need) {
      const more = await jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id, sourceItemId: box().id });
      assert.ok(more.loaded > 0 && more.loaded <= agi);
      used += more.loaded;
    }
    await settle();
    assert.equal(box().qty, before - need);
    assert.equal(weapon(/Enfield/).ammoLoaded, 10);
    assert.match(weapon(/Enfield/).ammoKind!.name, /Stick-n-Shock/);
    await rejects(jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id }), /already loaded/);
    assert.ok(gm.state.log.some((e) => e.i18n?.key?.includes('reloads {weapon}')), 'reload logged');
    // Players cannot raise the rounds by hand
    await rejects(jane.send('actor/updateItem', { actorId: 'pc_jane', list: 'weapons', itemId: w.id, patch: { ammoLoaded: 99 } }), /Reload/);
  });

  await test('clip swap with the spare clip of the weapon (Simple Action), clip kept; other ammunition: old rounds go back to a box', async () => {
    const w = weapon(/Desert Strike/); // 14, spare clip « Spare Clip (Ares Desert Strike) »
    await gm.send('actor/updateItem', { actorId: 'pc_jane', list: 'weapons', itemId: w.id, patch: { equipped: true } });
    await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill });
    await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill });
    await settle();
    assert.equal(weapon(/Desert Strike/).ammoLoaded, 12);
    const clip = J().gear.find((g) => /Spare Clip \(Ares Desert Strike\)/.test(g.notes || ''))!;
    const apds = J().gear.find((g) => /APDS \(Sniper Rifles\)/.test(g.notes || ''))!;
    const apdsBefore = apds.qty;
    const r = await jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id, sourceItemId: apds.id });
    assert.equal(r.swap, true);
    assert.equal(r.action, 'simple');
    assert.equal(r.clipId, clip.id);
    assert.equal(r.returned, 12, 'the 12 regular rounds are kept');
    await settle();
    const after = weapon(/Desert Strike/);
    assert.equal(after.ammoLoaded, Math.min(14, apdsBefore));
    assert.equal(after.ammoKind!.catalogId, apds.catalogId);
    assert.equal(J().gear.find((g) => g.id === clip.id)!.qty, clip.qty, 'clips are not consumed');
    assert.equal(J().gear.find((g) => g.id === apds.id)!.qty, apdsBefore - after.ammoLoaded);
    const regular = J().gear.find((g) => g.nameEn === 'Ammo: Regular Ammo' && g.qty === 12);
    assert.ok(regular, 'a box of regular rounds holds the 12 rounds taken out');
    // « free » is GM-only: a player's reload still takes the rounds from the inventory.
    await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill });
    await settle();
    const left = J().gear.find((g) => g.id === apds.id)!.qty;
    await jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id, free: true });
    await settle();
    assert.equal(J().gear.find((g) => g.id === apds.id)!.qty, left - 1);
    await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill });
    await gm.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id, free: true });
    await settle();
    assert.equal(J().gear.find((g) => g.id === apds.id)!.qty, left - 1, 'GM free reload: inventory untouched');
    assert.equal(weapon(/Desert Strike/).ammoLoaded, 14);
  });

  await test('grenades: a throw uses one unit, the last one leaves the sheet', async () => {
    const g = J().weapons.find((x) => isGrenade(x))!;
    const before = g.qty ?? 1;
    const r = await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: g.id, skillId: g.skill || 'throwing_weapons' });
    assert.equal(r.fire.item, true);
    await settle();
    const now = J().weapons.find((x) => x.id === g.id);
    if (before <= 1) assert.equal(now, undefined, 'last grenade removed');
    else assert.equal(now!.qty, before - 1);
    const w2 = await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'weapons', item: { name: 'Grenade: Fragmentation', kind: 'ranged', skill: 'throwing_weapons', accuracy: 'Physical', damage: '18P(f)', qty: 2 } });
    await jane.send('weapon/fire', { actorId: 'pc_jane', weaponId: w2 });
    await settle();
    assert.equal(J().weapons.find((x) => x.id === w2)!.qty, 1);
    await jane.send('weapon/fire', { actorId: 'pc_jane', weaponId: w2 });
    await settle();
    assert.equal(J().weapons.find((x) => x.id === w2), undefined);
  });

  await test('consume / discard: owners use up units or throw things away, logged; others refused', async () => {
    const food = await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'gear', item: { name: 'Soy ration', qty: 3 } });
    let r = await jane.send('inventory/consume', { actorId: 'pc_jane', list: 'gear', itemId: food });
    assert.equal(r.left, 2);
    await settle();
    assert.equal(J().gear.find((g) => g.id === food)!.qty, 2);
    await rejects(bricks.send('inventory/consume', { actorId: 'pc_jane', list: 'gear', itemId: food }), /not yours/);
    await rejects(jane.send('inventory/consume', { actorId: 'pc_jane', list: 'skills', itemId: 'x' }), /Unknown list/);
    r = await jane.send('inventory/consume', { actorId: 'pc_jane', list: 'gear', itemId: food, qty: 99 });
    assert.equal(r.left, 0, 'never below zero');
    await settle();
    assert.equal(J().gear.find((g) => g.id === food), undefined, 'last unit used: the item is gone');
    const knife = await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'weapons', item: { name: 'Rusty knife', kind: 'melee', skill: 'blades', damage: '1P' } });
    await jane.send('inventory/consume', { actorId: 'pc_jane', list: 'weapons', itemId: knife, all: true });
    await settle();
    assert.equal(J().weapons.find((w) => w.id === knife), undefined);
  });

  await test('containers & locations: owners move their items, stored = switched off, readying takes it out; others refused', async () => {
    const ct = await jane.send('inventory/addContainer', { actorId: 'pc_jane', name: 'Sac à dos tactique' });
    await settle();
    assert.equal(J().containers!.find((c) => c.id === ct)!.kind, 'bag');
    await rejects(jane.send('inventory/addContainer', { actorId: 'pc_jane', name: '  ' }), /name/);
    await rejects(bricks.send('inventory/addContainer', { actorId: 'pc_jane', name: 'x' }), /not yours/);
    const armor = J().armor.find((a) => a.equipped)!;
    let r = await jane.send('inventory/move', { actorId: 'pc_jane', list: 'armor', itemId: armor.id, location: ct });
    assert.equal(r.stowed, true);
    await settle();
    assert.equal(J().armor.find((a) => a.id === armor.id)!.equipped, false, 'armor in a bag is not worn');
    await jane.send('actor/updateItem', { actorId: 'pc_jane', list: 'armor', itemId: armor.id, patch: { equipped: true } });
    await settle();
    assert.equal(J().armor.find((a) => a.id === armor.id)!.location, 'on', 'wearing it takes it out of the bag');
    // Gear with effects: active off in a bag.
    const gid = await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'gear', item: { name: 'Lunettes', active: true } });
    await jane.send('actor/updateItem', { actorId: 'pc_jane', list: 'gear', itemId: gid, patch: { location: ct } });
    await settle();
    assert.equal(J().gear.find((g) => g.id === gid)!.active, false, 'active switched off in a bag');
    await rejects(jane.send('inventory/move', { actorId: 'pc_jane', list: 'gear', itemId: gid, location: 'nowhere' }), /Container not found/);
    await rejects(bricks.send('inventory/move', { actorId: 'pc_jane', list: 'gear', itemId: gid, location: 'on' }), /not yours/);
    await rejects(jane.send('inventory/move', { actorId: 'pc_jane', list: 'skills', itemId: 'x', location: 'on' }), /Unknown list/);
    // Weapons: players toggle ready.
    const w = weapon(/Defiance/);
    await jane.send('actor/updateItem', { actorId: 'pc_jane', list: 'weapons', itemId: w.id, patch: { equipped: true } });
    await settle();
    assert.equal(weapon(/Defiance/).equipped, true);
    // A safehouse: kind change switches its contents off.
    await jane.send('inventory/move', { actorId: 'pc_jane', list: 'weapons', itemId: w.id, location: ct });
    await settle();
    assert.equal(weapon(/Defiance/).equipped, false);
    await jane.send('inventory/updateContainer', { actorId: 'pc_jane', containerId: ct, patch: { name: 'Planque de Tacoma', kind: 'safehouse' } });
    await rejects(jane.send('inventory/updateContainer', { actorId: 'pc_jane', containerId: ct, patch: { kind: 'castle' } }), /Unknown container type/);
    // Ammunition in a safehouse is out of reach.
    const darts = J().gear.find((g) => /Taser Dart/.test(g.notes || ''))!;
    await jane.send('inventory/move', { actorId: 'pc_jane', list: 'gear', itemId: darts.id, location: ct });
    await jane.send('inventory/move', { actorId: 'pc_jane', list: 'weapons', itemId: w.id, location: 'on' });
    await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: w.id, skillId: w.skill });
    await rejects(jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id }), /No compatible ammunition/);
    await rejects(jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id, sourceItemId: darts.id }), /out of reach/);
    // A safehouse holding items: players cannot empty it by removing it; the GM can (everything back « Sur soi »).
    await rejects(jane.send('inventory/removeContainer', { actorId: 'pc_jane', containerId: ct }), /still holds items/);
    const moved = await gm.send('inventory/removeContainer', { actorId: 'pc_jane', containerId: ct });
    assert.ok(moved >= 2);
    await settle();
    assert.ok(!J().containers!.some((c) => c.id === ct));
    assert.equal(J().gear.find((g) => g.id === darts.id)!.location, 'on');
    const r2 = await jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: w.id });
    assert.equal(r2.action, 'complex', 'internal magazine (m)');
  });

  await test('weapons in a vehicle / safehouse: no firing, reloading or readying; no way around the location rules', async () => {
    const HOUSE = 'fvtt_inv_house';
    const ds = () => weapon(/Desert Strike/);
    await jane.send('inventory/move', { actorId: 'pc_jane', list: 'weapons', itemId: ds().id, location: HOUSE });
    await settle();
    const left = ds().ammoLoaded;
    // Regression: a weapon kept at the safehouse fired and reloaded.
    await rejects(jane.send('dice/roll', { actorId: 'pc_jane', weaponId: ds().id, skillId: ds().skill }), /out of reach/);
    await rejects(jane.send('weapon/fire', { actorId: 'pc_jane', weaponId: ds().id }), /out of reach/);
    await rejects(jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: ds().id }), /out of reach/);
    await settle();
    assert.equal(ds().ammoLoaded, left, 'no round used');
    const gr = await gm.send('dice/roll', { actorId: 'pc_jane', weaponId: ds().id, skillId: ds().skill, ammoOverride: true });
    assert.ok(gr.fire, 'the GM can');
    // Regression: readying it took it back « Sur soi ».
    await rejects(jane.send('actor/updateItem', { actorId: 'pc_jane', list: 'weapons', itemId: ds().id, patch: { equipped: true } }), /out of reach/);
    await settle();
    assert.equal(ds().location, HOUSE);
    // Regression: switching the safehouse to « worn » brought its contents within reach.
    await rejects(jane.send('inventory/updateContainer', { actorId: 'pc_jane', containerId: HOUSE, patch: { kind: 'body' } }), /Only the GM/);
    await rejects(jane.send('inventory/updateContainer', { actorId: 'pc_jane', containerId: HOUSE, patch: { kind: 'bag' } }), /Only the GM/);
    await jane.send('inventory/updateContainer', { actorId: 'pc_jane', containerId: HOUSE, patch: { name: 'House' } });
    await rejects(jane.send('inventory/removeContainer', { actorId: 'pc_jane', containerId: HOUSE }), /still holds items/);
    // Taking it out is allowed, and written to the log for the GM.
    const logBefore = gm.state.log.length;
    await jane.send('inventory/move', { actorId: 'pc_jane', list: 'weapons', itemId: ds().id, location: 'on' });
    await settle();
    const note = gm.state.log.slice(logBefore).find((e) => e.i18n?.key === '{name} takes {item} ({place})');
    assert.ok(note, 'retrieval logged');
    assert.equal(note.i18n!.params!.place, 'House');
    assert.ok(!gm.state.log.slice(logBefore).some((e) => e.i18n?.key === '{name} takes {item} ({place})' && e !== note), 'logged once');
    await jane.send('actor/updateItem', { actorId: 'pc_jane', list: 'weapons', itemId: ds().id, patch: { equipped: true } });
    await settle();
    assert.equal(ds().equipped, true, 'carried: can be readied');
  });

  await test('automatic reload never swaps loaded rounds for another ammunition; English names in logs and attack labels', async () => {
    const ds = () => weapon(/Desert Strike/);
    // Only rounds of another kind within reach: every box of the loaded ammunition goes to a safehouse.
    const kind = ds().ammoKind!;
    await jane.send('dice/roll', { actorId: 'pc_jane', weaponId: ds().id, skillId: ds().skill });
    await settle();
    const vault = await gm.send('inventory/addContainer', { actorId: 'pc_jane', name: 'Coffre', kind: 'safehouse' });
    const sameKind = J().gear.filter((g) => g.catalogId && kind.catalogId && g.catalogId === kind.catalogId && Number(g.qty ?? 1) > 0);
    for (const g of sameKind) await gm.send('inventory/move', { actorId: 'pc_jane', list: 'gear', itemId: g.id, location: vault });
    const other = await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'gear', item: { name: 'Mun. : Balles normales', nameEn: 'Ammo: Regular Ammo', notes: 'Ammo: Regular Ammo', category: 'Munitions', qty: 1 } });
    await settle();
    const loaded = ds().ammoLoaded;
    assert.ok(loaded! > 0);
    // Regression: one click emptied a partly loaded magazine into a 1-round box of another type.
    await rejects(jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: ds().id }), /choose other ammunition/);
    await settle();
    assert.equal(ds().ammoLoaded, loaded, 'magazine untouched');
    const r = await jane.send('weapon/reload', { actorId: 'pc_jane', weaponId: ds().id, sourceItemId: other });
    assert.equal(r.swap, true, 'an explicit choice still swaps');
    await settle();
    // Log params: both languages (each viewer reads theirs).
    const log = gm.state.log.filter((e) => e.i18n?.key?.includes('changes the clip of {weapon}')).pop()!;
    assert.deepEqual(log.i18n!.params!.ammo, { fr: 'Mun. : Balles normales', en: 'Ammo: Regular Ammo' });
    // Attack label: « Attack — {weapon} » with the weapon in both languages.
    const flash = J().weapons.find((x) => /Flash-Bang/.test(x.nameEn || x.name))!;
    assert.ok(flash.nameEn && flash.nameFr && flash.nameEn !== flash.nameFr, `${flash.nameEn} / ${flash.nameFr}`);
    const roll = await gm.send('dice/roll', { actorId: 'pc_jane', weaponId: flash.id, skillId: flash.skill, label: `Attaque — ${flash.nameFr}` /* the label the client sends */ });
    assert.deepEqual(roll.labelI18n, { key: 'Attack — {weapon}', params: { weapon: { fr: flash.nameFr, en: flash.nameEn } } });
    const { interpolate } = await import('../client/i18n/format.ts');
    assert.equal(interpolate('Attack — {weapon}', roll.labelI18n.params, null as unknown as undefined, 'en'), `Attack — ${flash.nameEn}`);
  });

  await test('Beretta Northstar: switch magazine (Free Action), fire uses the magazine in use', async () => {
    const B = () => gm.state.actors.pc_bricks;
    const ns = () => B().weapons.find((w) => w.catalogId === NORTHSTAR)!;
    assert.deepEqual([ns().mode, ns().ammo, ns().ammoMax, ns().ammoSlots?.length, ns().activeSlot], ['SA', '6(m)', 6, 2, 0], 'seed: 6(m) × 2');
    await rejects(jane.send('weapon/switchMagazine', { actorId: 'pc_bricks', weaponId: ns().id }), /not yours/);
    await bricks.send('weapon/fire', { actorId: 'pc_bricks', weaponId: ns().id, mode: 'SA' });
    await settle();
    assert.equal(ns().ammoLoaded, 5);
    const r = await bricks.send('weapon/switchMagazine', { actorId: 'pc_bricks', weaponId: ns().id });
    assert.deepEqual([r.activeSlot, r.slots, r.ammoLoaded, r.max, r.action], [1, 2, 6, 6, 'free']);
    await bricks.send('weapon/fire', { actorId: 'pc_bricks', weaponId: ns().id, mode: 'SA' });
    await settle();
    assert.deepEqual([ns().activeSlot, ns().ammoLoaded, ns().ammoSlots![0].loaded], [1, 5, 5]);
    await rejects(bricks.send('weapon/switchMagazine', { actorId: 'pc_bricks', weaponId: ns().id, slot: 1 }), /already in use/);
    await rejects(bricks.send('weapon/switchMagazine', { actorId: 'pc_bricks', weaponId: ns().id, slot: 5 }), /Unknown magazine/);
    await bricks.send('weapon/switchMagazine', { actorId: 'pc_bricks', weaponId: ns().id, slot: 0 });
    await settle();
    assert.deepEqual([ns().activeSlot, ns().ammoLoaded], [0, 5]);
    const log = gm.state.log.filter((e) => e.i18n?.key?.includes('switches {weapon} to magazine')).pop()!;
    assert.deepEqual([log.i18n!.params!.slot, log.i18n!.params!.n], [1, 2]);
    const pistol = B().weapons.find((w) => usesAmmo(w) && w.catalogId !== NORTHSTAR)!;
    await rejects(bricks.send('weapon/switchMagazine', { actorId: 'pc_bricks', weaponId: pistol.id }), /only one magazine/);
    // Players cannot write the magazines themselves.
    await rejects(bricks.send('actor/updateItem', { actorId: 'pc_bricks', list: 'weapons', itemId: ns().id, patch: { ammoSlots: [{ loaded: 6 }, { loaded: 6 }] } }), /You can only change/);
  });

  await test('Foundry « 12(m) » Northstar (both magazines counted as one) → 6(m) × 2, rounds split', async () => {
    const id = await gm.send('actor/addItem', { actorId: 'pc_bricks', list: 'weapons', item: northstar({ id: undefined, ammo: '12(m)', ammoLoaded: 9 }) });
    await settle();
    const w = gm.state.actors.pc_bricks.weapons.find((x) => x.id === id)!;
    assert.deepEqual([w.ammo, w.ammoMax, w.ammoLoaded, w.ammoSlots!.map((m) => m.loaded), w.activeSlot], ['6(m)', 6, 6, [6, 3], 0]);
  });

  await test('unload / load (Bricks’ Fichetti Security 600, 30(c)): clip out as a spare clip, rounds back, load picks the ammunition', async () => {
    const B = () => gm.state.actors.pc_bricks;
    const fich = () => B().weapons.find((w) => w.name === 'Fichetti Security 600')!;
    // Bricks' own rounds are for shotguns and his spare clip is the Northstar's: pistol rounds and a Fichetti clip for the test.
    const add = (item: RawData) => gm.send('actor/addItem', { actorId: 'pc_bricks', list: 'gear', item: { category: 'Munitions', location: 'on', ...item } });
    const ids = {
      clip: await add({ name: 'Spare Clip (Fichetti Security 600)', choice: 'Fichetti Security 600', catalogId: '75ccb148-e774-429c-b854-a27816439626', qty: 1 }),
      regular: await add({ name: 'Ammo: Regular Ammo', catalogId: 'b2a0b340-c793-4322-8422-8b03d18a6fae', qty: 20 }),
      apds: await add({ name: 'Ammo: APDS', catalogId: 'ef9c8aae-26df-4fe6-88b3-79fbb5eb77c5', qty: 6 }),
    };
    const item = (id: string) => () => B().gear.find((g) => g.id === id)!;
    const clips = item(ids.clip);
    const regular = item(ids.regular);
    const apds = item(ids.apds);
    const northstarClip = () => B().gear.find((g) => /Beretta Northstar/.test(g.notes || ''))!;
    const nsClips = northstarClip().qty;
    await gm.send('actor/updateItem', { actorId: 'pc_bricks', list: 'weapons', itemId: fich().id, patch: { ammoLoaded: 12 } });
    await settle();
    const [c0, r0, a0] = [clips().qty!, regular().qty!, apds().qty!];
    await rejects(jane.send('weapon/unload', { actorId: 'pc_bricks', weaponId: fich().id }), /not yours/);
    let r = await bricks.send('weapon/unload', { actorId: 'pc_bricks', weaponId: fich().id });
    await settle();
    assert.deepEqual([r.noClip, r.returned, r.action], [true, 12, 'simple']);
    assert.deepEqual([fich().noClip, fich().ammoLoaded, clips().qty, regular().qty], [true, 0, c0 + 1, r0 + 12], 'clip +1, 12 rounds back to the regular box');
    assert.equal(northstarClip().qty, nsClips, 'another weapon’s spare clip is left alone');
    assert.ok(gm.state.log.some((e) => e.i18n?.key?.includes('unloads {weapon}: clip out')), 'logged');
    await rejects(bricks.send('weapon/unload', { actorId: 'pc_bricks', weaponId: fich().id }), /no clip in it/);
    await rejects(bricks.send('weapon/fire', { actorId: 'pc_bricks', weaponId: fich().id }), /No clip in/);
    // Load with the ammunition picked: one spare clip used up, filled from that box (6 ADPS rounds left: 6/30).
    r = await bricks.send('weapon/load', { actorId: 'pc_bricks', weaponId: fich().id, sourceItemId: apds().id });
    await settle();
    assert.deepEqual([r.ammoLoaded, r.action, fich().noClip, fich().ammoKind?.name, clips().qty, apds().qty], [Math.min(30, a0), 'simple', undefined, 'Ammo: APDS', c0, 0]);
    // Unload again, then Reload on the empty weapon acts as Load (same ammunition first).
    await bricks.send('weapon/unload', { actorId: 'pc_bricks', weaponId: fich().id });
    await settle();
    assert.deepEqual([apds().qty, clips().qty], [a0, c0 + 1], 'ADPS rounds back to their box');
    r = await bricks.send('weapon/reload', { actorId: 'pc_bricks', weaponId: fich().id });
    await settle();
    assert.deepEqual([r.ammoLoaded, fich().ammoKind?.name, fich().noClip, clips().qty], [a0, 'Ammo: APDS', undefined, c0], 'reload on no clip = load');
    // No spare clip within reach: loading is refused (the GM may load for free).
    await bricks.send('weapon/unload', { actorId: 'pc_bricks', weaponId: fich().id });
    await gm.send('actor/updateItem', { actorId: 'pc_bricks', list: 'gear', itemId: clips().id, patch: { qty: 0 } });
    await settle();
    await rejects(bricks.send('weapon/load', { actorId: 'pc_bricks', weaponId: fich().id }), /No spare clip/);
    r = await gm.send('weapon/load', { actorId: 'pc_bricks', weaponId: fich().id, free: true });
    await settle();
    assert.deepEqual([r.ammoLoaded, clips().qty, fich().noClip], [30, 0, undefined], 'GM free load: full, nothing used');
    await gm.send('actor/updateItem', { actorId: 'pc_bricks', list: 'gear', itemId: clips().id, patch: { qty: c0 } });
    // Internal magazine (Northstar 6(m)): the rounds come out, no clip.
    const ns = () => B().weapons.find((w) => w.name === 'Beretta Northstar')!;
    const loaded = ns().ammoLoaded!;
    r = await bricks.send('weapon/unload', { actorId: 'pc_bricks', weaponId: ns().id });
    await settle();
    assert.deepEqual([r.noClip, r.returned, ns().ammoLoaded, ns().noClip], [false, loaded, 0, undefined], 'internal magazine: rounds out, no spare clip');
    await rejects(bricks.send('weapon/unload', { actorId: 'pc_bricks', weaponId: ns().id }), /already empty/);
    r = await bricks.send('weapon/load', { actorId: 'pc_bricks', weaponId: ns().id });
    assert.equal(r.ammoLoaded > 0, true, 'load on a weapon with no removable clip = reload');
    await settle();
  });

  await test('launcher profiles (« Minigrenade: … ») are not consumed by an attack', async () => {
    const id = await gm.send('actor/addItem', { actorId: 'pc_bricks', list: 'weapons', item: { name: 'Minigrenade: High Explosive', kind: 'ranged', skill: 'heavy_weapons', damage: '16P(f)', ammo: '' } });
    const r = await gm.send('dice/roll', { actorId: 'pc_bricks', weaponId: id, skillId: 'heavy_weapons' });
    assert.equal(r.fire, undefined);
    await settle();
    assert.ok(gm.state.actors.pc_bricks.weapons.some((w) => w.id === id), 'still on the sheet');
  });
} finally {
  for (const c of phase1) c.close();
  srv.stop();
}

await test('live table migration: idempotent at every boot (legacy ammoLeft, no containers)', async () => {
  const runtime = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'sr-inv-'));
  const state = {
    version: 1, config: { gmPassword: 'lazarus', campaignName: 'T', lang: 'fr' }, users: {}, log: [],
    actors: { pc_x: { id: 'pc_x', type: 'pc', name: 'X', attributes: { BOD: 3, AGI: 3 }, weapons: [{ id: 'w1', name: 'Ares Predator V', kind: 'ranged', skill: 'pistols', ammo: '15(c)', ammoLeft: 4 }, { id: 'w2', name: 'Colt Government 2066', kind: 'ranged', skill: 'pistols', ammo: '14' }], gear: [{ id: 'g1', name: 'Ammo: APDS', qty: 20 }] } },
  };
  let srv2 = await startServer({ port: BASE_PORT + 1, runtime, keepRuntime: true, tables: [{ id: 't1', name: 'T', state }] });
  const gm = await client(srv2.url, await login(srv2.url, { role: 'gm', password: 'lazarus', table: 't1' }), { table: 't1' });
  await settle();
  const a1 = clone(gm.state.actors.pc_x);
  assert.equal(a1.weapons[0].ammoLoaded, 4);
  assert.equal(a1.weapons[0].ammoLeft, undefined);
  assert.deepEqual(a1.containers, []);
  assert.equal(a1.gear[0].location, 'on');
  assert.equal(a1.gear[0].nameFr, 'Mun. : Balles ADPS');
  // Regression: the catalog completes Foundry's « 14 » to « 14(c) »; the reload type must follow at the same boot.
  assert.deepEqual([a1.weapons[1].ammo, a1.weapons[1].ammoType, a1.weapons[1].ammoMax], ['14(c)', 'c', 14]);
  gm.close?.();
  await srv2.stopAndWait({ keep: true });
  srv2 = await startServer({ port: BASE_PORT + 2, runtime, keepRuntime: true });
  const gm2 = await client(srv2.url, await login(srv2.url, { role: 'gm', password: 'lazarus', table: 't1' }), { table: 't1' });
  await settle();
  assert.deepEqual(gm2.state.actors.pc_x, a1, 'second boot changes nothing');
  gm2.close?.();
  await srv2.stopAndWait();
  fs.rmSync(runtime, { recursive: true, force: true });
});

await test('live table seeded before Foundry inventories: the pack’s bags adopted once at boot, app moves kept', async () => {
  const runtime = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'sr-inv-'));
  const seedPcs = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'seed', 'actors', 'pcs.json'), 'utf8'));
  const seedJane = seedPcs.find((x: { id: string }) => x.id === 'pc_jane');
  // Old shape: no containers, every item « Sur soi » (as the Project Lazarus table was before the import read inventories).
  const old = (id: string) => {
    const a = clone(seedPcs.find((x: { id: string }) => x.id === id));
    delete a.containers;
    for (const l of ['weapons', 'armor', 'gear']) for (const it of a[l] || []) delete it.location;
    return a;
  };
  const jane = old('pc_jane');
  const DS = 'fvtt_z0d0D3M9DQ8s5Mjc'; // Desert Strike: Duffel Bag in the pack
  const inBackpack = seedJane.gear.filter((g: { location?: string }) => g.location === 'fvtt_inv_backpack').map((g: { id: string }) => g.id);
  const moved = jane.gear.find((g: { id: string }) => g.id === inBackpack[0]);
  jane.containers = [{ id: 'box_app', name: 'Box', kind: 'other' }];
  moved.location = 'box_app'; // the GM put it in an app container: left alone
  const bricks = old('pc_bricks');
  bricks.foundry.id = 'another_foundry_doc'; // not the pack's actor any more: untouched
  const state = { version: 1, config: { gmPassword: 'lazarus', campaignName: 'T', lang: 'fr' }, users: {}, log: [], actors: { pc_jane: jane, pc_bricks: bricks } };
  let srv2 = await startServer({ port: BASE_PORT + 3, runtime, keepRuntime: true, tables: [{ id: 't1', name: 'T', pack: 'project-lazarus', state }] });
  const gm = await client(srv2.url, await login(srv2.url, { role: 'gm', password: 'lazarus', table: 't1' }), { table: 't1' });
  await settle();
  const j = clone(gm.state.actors.pc_jane);
  assert.deepEqual(j.containers!.map((c) => c.id).sort(), ['box_app', 'fvtt_inv_backpack', 'fvtt_inv_duffel_bag', 'fvtt_inv_house']);
  const ds = j.weapons.find((w) => w.id === DS)!;
  assert.equal(ds.location, 'fvtt_inv_duffel_bag');
  assert.equal(ds.equipped, false, 'stored weapons are not ready');
  assert.equal(j.gear.find((g) => g.id === moved.id)!.location, 'box_app', 'app move kept');
  assert.equal(j.gear.filter((g) => g.location === 'fvtt_inv_backpack').length, inBackpack.length - 1, 'backpack holds the rest');
  assert.deepEqual(gm.state.actors.pc_bricks.containers, [], 'other Foundry document: nothing adopted');
  gm.close?.();
  await srv2.stopAndWait({ keep: true });
  srv2 = await startServer({ port: BASE_PORT + 4, runtime, keepRuntime: true });
  const gm2 = await client(srv2.url, await login(srv2.url, { role: 'gm', password: 'lazarus', table: 't1' }), { table: 't1' });
  await settle();
  assert.deepEqual(gm2.state.actors.pc_jane, j, 'second boot changes nothing');
  gm2.close?.();
  await srv2.stopAndWait();
  fs.rmSync(runtime, { recursive: true, force: true });
});

await test('adoptSeedContainers: once, only for the same Foundry document, skipped when Foundry containers exist', async () => {
  const { adoptSeedContainers } = await import('../server/lib/foundry/containers.ts');
  const seed = { id: 'p', foundry: { id: 'F1' }, containers: [{ id: 'fvtt_inv_bag', name: 'Bag', kind: 'bag' }], weapons: [], armor: [], gear: [{ id: 'g1', name: 'Rope', location: 'fvtt_inv_bag' }] } as unknown as Actor;
  const live = () => ({ id: 'p', foundry: { id: 'F1' }, containers: [], weapons: [], armor: [], gear: [{ id: 'g1', name: 'Rope', location: 'on', active: true }] }) as unknown as Actor;
  const a = live();
  assert.equal(adoptSeedContainers(a, seed), 1);
  assert.equal(a.gear[0].location, 'fvtt_inv_bag');
  assert.equal(a.gear[0].active, false);
  assert.equal(a.foundry!.containers, true);
  a.containers = []; // the GM deleted the bag
  assert.equal(adoptSeedContainers(a, seed), 0, 'flagged: never again');
  assert.deepEqual(a.containers, []);
  const other = live();
  other.foundry!.id = 'F2';
  assert.equal(adoptSeedContainers(other, seed), 0);
  assert.equal(other.foundry!.containers, undefined);
  const imported = live();
  imported.containers = [{ id: 'fvtt_inv_other', name: 'Other', kind: 'bag' }];
  assert.equal(adoptSeedContainers(imported, seed), 0, 'already has Foundry containers');
  assert.equal(imported.foundry!.containers, true);
  assert.equal(imported.gear[0].location, 'on');
});

// ---------------------------------------------------------------------------
console.log('Foundry inventories (copy of the GM’s world)');
{
  const { readWorld, detectWorldPath } = await import('../server/lib/foundry/world.ts');
  const { convertSheet } = await import('../server/lib/foundry/convert-actor.ts');
  const { buildBundle, buildPc } = await import('../server/lib/foundry/importer.ts');
  const WORLD = detectWorldPath();
  if (!fs.existsSync(path.join(WORLD, 'world.json'))) console.log('  (Foundry world missing — skipped)');
  else {
    const world = await readWorld(WORLD, { collections: ['actors', 'folders', 'users'] });
    const fa = (name: string) => world.actors!.find((a) => a.name === name)!;
    await test('Jane: Duffel Bag / Backpack / House containers, items placed, equipped weapons stay « Sur soi »', () => {
      const s = convertSheet(fa('Jane'), {});
      const ids = Object.fromEntries(s.containers.map((c) => [c.name, c]));
      assert.deepEqual(Object.keys(ids).sort(), ['Backpack', 'Duffel Bag', 'House']);
      assert.equal(ids['Duffel Bag'].kind, 'bag');
      assert.equal(ids.House.kind, 'safehouse');
      const loc = (list: 'weapons' | 'gear', re: RegExp) => (s[list] as Array<{ _en?: string; notes?: string; name: string; location?: string }>).find((x) => re.test(x._en || x.notes || x.name))?.location;
      assert.equal(loc('weapons', /Desert Strike/), ids['Duffel Bag'].id);
      assert.equal(loc('gear', /APDS \(Sniper Rifles\)/), ids['Duffel Bag'].id);
      assert.equal(loc('gear', /Spare Clip/), ids['Duffel Bag'].id);
      assert.equal(loc('gear', /Taser Dart/), ids.Backpack.id);
      assert.equal(loc('weapons', /Enfield/), undefined, 'equipped in Foundry: ready, so carried');
      assert.ok(s.weapons.find((w) => /Enfield/.test(w._en!))!.equipped);
      assert.equal(s.weapons.find((w) => /Grenade: Thermal Smoke/.test(w._en!))!.qty, 4, 'grenade units');
      assert.equal(s.weapons.find((w) => /Defiance/.test(w._en!))!.ammoLoaded, 4);
    });
    await test('Bricks: Go Bag holds the Colt Cobra', () => {
      const s = convertSheet(fa('Bricks'), {});
      assert.deepEqual(s.containers.map((c) => [c.name, c.kind]), [['Go Bag', 'bag']]);
      assert.equal(s.weapons.find((w) => /Cobra/.test(w._en!))!.location, s.containers[0].id);
    });
    await test('merge re-import on a live actor without containers: Foundry bags adopted once, app moves kept', () => {
      const bundle = buildBundle(world, {});
      const pc = bundle.pcs.find((p) => p.appId === 'pc_jane')!;
      const seedJane = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'seed', 'actors', 'pcs.json'), 'utf8')).find((a: { id: string }) => a.id === 'pc_jane');
      const live = clone(seedJane);
      delete live.containers;
      for (const l of ['weapons', 'armor', 'gear']) for (const it of live[l]) delete it.location;
      normalizeActor(live, mkId);
      const merged = buildPc(pc, live, { mode: 'merge' });
      assert.ok(merged.containers!.some((c) => c.name === 'Duffel Bag'), 'containers adopted');
      const ds = merged.weapons.find((w) => w.id === 'fvtt_z0d0D3M9DQ8s5Mjc')!;
      assert.equal(ds.location, 'fvtt_inv_duffel_bag', 'Desert Strike moved to the Duffel Bag');
      // The app moves it out; a second merge keeps the app's choice.
      ds.location = 'on';
      const again = buildPc(pc, merged, { mode: 'merge' });
      assert.equal(again.weapons.find((w) => w.id === ds.id)!.location, 'on');
      assert.equal(again.containers!.length, merged.containers!.length);
    });
  }
}

// ---------------------------------------------------------------------------
console.log('Chummer locations, clips, grenades, ready weapons');
{
  const { parseChum5 } = await import('../server/lib/chummer/parse.ts');
  const { exportChum5 } = await import('../server/lib/chummer/export.ts');
  const xml0 = fs.readFileSync(path.join(ROOT, 'tools', 'fixtures', 'chummer-test.chum5'), 'utf8');
  const GUID = '11111111-2222-4333-8444-555555555555';
  const xml = xml0
    .replace('<weaponlocations />', `<weaponlocations><location><guid>${GUID}</guid><name>Duffel Bag</name><notes /><notesColor /><sortorder>0</sortorder></location></weaponlocations>`)
    .replace(/(<name>Colt Government 2066<\/name>[\s\S]*?)<location \/>/, `$1<location>${GUID}</location>`);
  await test('parse: <weaponlocations> → containers, weapon <location> guid → item.location; <equipped> is not « ready »', () => {
    const { actor } = parseChum5(xml, { keepXml: true });
    assert.deepEqual(actor.containers, [{ id: `chum_${GUID}`, name: 'Duffel Bag', kind: 'bag' }]);
    const colt = actor.weapons.find((w) => /Colt Government/.test(w.name))!;
    assert.equal(colt.location, `chum_${GUID}`);
    assert.equal(colt.equipped, undefined, 'the app’s ready defaults apply (normalizeInventory)');
  });
  // A copy of the Colt with a clip of 9 rounds, a hand grenade (« <ammo>1</ammo> ») and a second pistol, all <equipped>True</equipped>.
  const colt0 = /<weapon>\s*<sourceid>6366691e[\s\S]*?<\/weapon>/.exec(xml0)![0];
  const grenade = colt0
    .replace(/<sourceid>[^<]*<\/sourceid>/, '<sourceid>aecfccf7-d22e-4ead-abf9-e29f6dbf8550</sourceid>')
    .replace(/<guid>[^<]*<\/guid>/, '<guid>687eb954-96ba-4d8b-aab3-c767af56926b</guid>')
    .replace('<name>Colt Government 2066</name>', '<name>Grenade: Gas</name>')
    .replace('<category>Heavy Pistols</category>', '<category>Gear</category>')
    .replace('<ammo>14(c)</ammo>', '<ammo>1</ammo>')
    .replace('<mode>SA</mode>', '<mode>0</mode>');
  const second = colt0
    .replace(/<sourceid>[^<]*<\/sourceid>/, '<sourceid>00000000-0000-0000-0000-000000000000</sourceid>')
    .replace(/<guid>[^<]*<\/guid>/, '<guid>22222222-2222-4222-8222-222222222222</guid>')
    .replace('<name>Colt Government 2066</name>', '<name>Second Pistol</name>');
  const clipped = colt0.replace('<activeammoslot>1</activeammoslot>', '<activeammoslot>1</activeammoslot><clips><clip><name>Ammo: Hollow Points</name><id>8abb07e3-e18a-4cb0-b7a0-649a9f591dfb</id><count>9</count></clip></clips>');
  const xml2 = xml0.replace(colt0, clipped + grenade + second);
  await test('parse + export: rounds of the active clip (<clips><count>)', () => {
    // Regression: the clip regex had lost its backslashes, no clip was ever read (import) nor written (export).
    const { actor } = parseChum5(xml2, { keepXml: true });
    const colt = actor.weapons.find((w) => w.name === 'Colt Government 2066')!;
    assert.equal(colt.ammoLoaded, 9);
    normalizeActor(actor, mkId);
    colt.ammoLoaded = 3;
    const { xml: out } = exportChum5(actor as Actor);
    const node = /<name>Colt Government 2066<\/name>[\s\S]*?<\/weapon>/.exec(out)![0];
    assert.match(node, /<count>3<\/count>/);
    assert.equal(parseChum5(out, {}).actor.weapons.find((w) => w.name === 'Colt Government 2066')!.ammoLoaded, 3);
  });
  await test('parse + export: several clips (Additional Clip/Magazine), active slot and every clip’s rounds', () => {
    const two = colt0.replace('<activeammoslot>1</activeammoslot>', '<activeammoslot>2</activeammoslot><clips><clip><name>Ammo: Regular Ammo</name><id>00000000-0000-0000-0000-000000000000</id><count>4</count></clip><clip><name>Ammo: Hollow Points</name><id>8abb07e3-e18a-4cb0-b7a0-649a9f591dfb</id><count>9</count></clip></clips>')
      .replace('<ammoslots>1</ammoslots>', '<ammoslots>2</ammoslots>')
      .replace('<weapontype>gun</weapontype>', '<weapontype>gun</weapontype><accessories><accessory><sourceid>d2a1cc9b-72e3-49df-957c-8ed6fb47a813</sourceid><guid>33333333-3333-4333-8333-333333333333</guid><name>Additional Clip/Magazine</name><mount>Internal</mount><cost>0</cost><avail>10R</avail><included>True</included><equipped>True</equipped></accessory></accessories>');
    const { actor } = parseChum5(xml0.replace(colt0, two), { keepXml: true });
    const colt = actor.weapons.find((w) => w.name === 'Colt Government 2066')!;
    assert.deepEqual([colt.activeSlot, colt.ammoLoaded, colt.ammoSlots!.map((m) => m.loaded)], [1, 9, [4, 9]]);
    normalizeActor(actor, mkId);
    assert.equal(colt.ammoSlots!.length, 2, 'the accessory keeps the second magazine');
    switchMagazine(colt);
    colt.ammoLoaded = 1;
    const { xml: out } = exportChum5(actor as Actor);
    const back = parseChum5(out, {}).actor.weapons.find((w) => w.name === 'Colt Government 2066')!;
    assert.deepEqual([back.activeSlot, back.ammoLoaded, back.ammoSlots!.map((m) => m.loaded)], [0, 1, [1, 9]]);
  });
  await test('parse: hand grenades are single-use items (qty), not one-round guns', () => {
    // Regression: « <ammo>1</ammo> » gave a 1-round magazine of minigrenades.
    const { actor } = parseChum5(xml2, { keepXml: true });
    const g = actor.weapons.find((w) => w.name === 'Grenade: Gas')!;
    assert.equal(g.skill, 'throwing_weapons');
    assert.equal(g.ammo, '');
    assert.equal(g.qty, 1);
    normalizeActor(actor, mkId);
    assert.ok(isGrenade(g) && !usesAmmo(g) && g.ammoMax === undefined);
  });
  await test('Chummer <equipped> is neither imported as ready nor exported from it', () => {
    // Regression: every Chummer weapon came in ready (2 + 2 warning always on); stowing one wrote <equipped>False</equipped>.
    const { actor } = parseChum5(xml2, { keepXml: true });
    normalizeActor(actor, mkId);
    assert.equal(readyCount(actor).ranged, 1, 'first carried ranged weapon only');
    const colt = actor.weapons.find((w) => w.name === 'Colt Government 2066')!;
    colt.equipped = false;
    const { xml: out } = exportChum5(actor as Actor);
    const node = /<name>Colt Government 2066<\/name>[\s\S]*?<\/weapon>/.exec(out)![0];
    assert.match(node, /<equipped>True<\/equipped>/, 'the file keeps Chummer’s own meaning');
  });
  await test('export: a new app container becomes a Chummer location, the item points at it', () => {
    const { actor } = parseChum5(xml, { keepXml: true });
    normalizeActor(actor, mkId);
    actor.containers!.push({ id: 'ct_new', name: 'Coffre de la voiture', kind: 'vehicle' });
    const colt = actor.weapons.find((w) => /Colt Government/.test(w.name))!;
    colt.location = 'ct_new';
    const { xml: out } = exportChum5(actor as Actor);
    const back = parseChum5(out, { keepXml: false }).actor;
    const c2 = back.weapons.find((w) => /Colt Government/.test(w.name))!;
    const ct = back.containers!.find((c) => c.id === c2.location);
    assert.equal(ct?.name, 'Coffre de la voiture');
    assert.ok(back.containers!.some((c) => c.name === 'Duffel Bag'), 'existing location kept');
  });
}

console.log('Chummer bags (gear with contents → sub-inventory)');
{
  const { parseChum5 } = await import('../server/lib/chummer/parse.ts');
  const { exportChum5 } = await import('../server/lib/chummer/export.ts');
  const { mergeActor } = await import('../server/lib/chummer/merge.ts');
  const { adoptChummerBags } = await import('../server/lib/chummer/bags.ts');
  const { parseXml } = await import('../server/lib/chummer/xml.ts');
  const xml0 = fs.readFileSync(path.join(ROOT, 'tools', 'fixtures', 'chummer-test.chum5'), 'utf8');
  const gear = (src: string, guid: string, name: string, category: string, { capacity = '0', kids = '', gearname = '' } = {}) =>
    `<gear><sourceid>${src}</sourceid><guid>${guid}</guid><name>${name}</name><category>${category}</category><capacity>${capacity}</capacity><qty>1</qty><rating>0</rating>`
    + `<gearname>${gearname}</gearname><location /><notes /><includedinparent>False</includedinparent><children>${kids}</children></gear>`;
  const G = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-${String(n).repeat(12)}`;
  // Backpack: a lighter, a grapple gun with its rope (an accessory), a duffel bag holding water. Glasses with a vision enhancement
  // (capacity slot: an accessory). « Pochette d'Anthony »: a custom-named gear with loose contents.
  const bagXml = gear('d7c98f39-279e-4169-8818-0c3cad08205b', G(1), 'Backpack (Good)', 'Tools', {
    kids: gear('17ff01a6-e143-4d07-979d-d524671e1d34', G(2), 'Lighter (Good)', 'Tools')
      + gear('59561c08-3269-470d-9d8b-3cde8a8ccbf8', G(3), 'Grapple Gun', 'Grapple Gun', { kids: gear('8adaecd5-0c24-4982-8803-e4459e16589f', G(4), 'Standard Rope (100m)', 'Grapple Gun') })
      + gear('f1d60d11-b2e1-41ba-8cb5-34ce86ee584e', G(5), 'Duffel Bag (Cheap)', 'Tools', { kids: gear('af06a5f9-a010-4e29-95b0-cd3e280d1de3', G(6), 'Liter Bottle of Water', 'Food') }),
  }) + gear('b218dbd1-5706-4d9e-a6a7-ab9b658c3acd', G(7), 'Glasses', 'Vision Devices', { capacity: 'Rating', kids: gear('00000000-0000-0000-0000-000000000000', G(8), 'Low-Light Vision', 'Vision Enhancements', { capacity: '[1]' }) })
    + gear('00000000-0000-0000-0000-000000000000', G(9), 'Custom Item', 'Custom', { gearname: 'Pochette d’Anthony', kids: gear('af06a5f9-a010-4e29-95b0-cd3e280d1de3', '99999999-1111-4000-8000-999999999999', 'Liter Bottle of Water', 'Food') });
  const xml = xml0.replace('<gears />', `<gears>${bagXml}</gears>`);
  const byGuid = (a: { gear: Actor['gear'] }, n: number) => a.gear.find((g) => g.chummerGuid === G(n))!;
  await test('parse: gear with loose contents → a bag container linked to its item; accessories stay flat', () => {
    const { actor } = parseChum5(xml, { keepXml: true, lang: 'en' });
    const pack = byGuid(actor, 1);
    const duffel = byGuid(actor, 5);
    const pouch = byGuid(actor, 9);
    assert.deepEqual(actor.containers, [
      { id: `chumgear_${G(1)}`, name: pack.name, kind: 'bag', itemId: pack.id },
      { id: `chumgear_${G(5)}`, name: duffel.name, kind: 'bag', itemId: duffel.id },
      { id: `chumgear_${G(9)}`, name: 'Pochette d’Anthony', kind: 'bag', itemId: pouch.id },
    ]);
    assert.equal(pack.location, undefined, 'the bag itself stays where it was (on body)');
    assert.equal(byGuid(actor, 2).location, `chumgear_${G(1)}`);
    assert.equal(byGuid(actor, 2).notes, undefined, 'no « in {bag} » note: the container says it');
    assert.equal(byGuid(actor, 3).location, `chumgear_${G(1)}`);
    assert.equal(duffel.location, `chumgear_${G(1)}`, 'bag in a bag');
    assert.equal(byGuid(actor, 6).location, `chumgear_${G(5)}`);
    const rope = byGuid(actor, 4);
    assert.equal(rope.location, `chumgear_${G(1)}`, 'an accessory follows its parent into the bag');
    assert.match(rope.notes || '', /^in Grapple Gun/);
    const llv = byGuid(actor, 8);
    assert.equal(llv.location, undefined);
    assert.match(llv.notes || '', /^in Glasses/, 'capacity slot = accessory, not contents');
    assert.equal(actor.chummer?.bags, true);
    normalizeActor(actor, mkId);
    assert.equal(actor.containers!.find((c) => c.id === `chumgear_${G(1)}`)!.itemId, pack.id, 'normalizeInventory keeps the link');
  });
  await test('export: unchanged bags round-trip; contents taken out / put in move between <children> and <gears>', () => {
    const { actor } = parseChum5(xml, { keepXml: true, lang: 'en' });
    normalizeActor(actor, mkId);
    const same = parseChum5(exportChum5(actor as Actor).xml, { keepXml: false, lang: 'en' }).actor;
    assert.deepEqual(same.containers!.map((c) => c.id), actor.containers!.map((c) => c.id));
    for (const n of [2, 3, 4, 5, 6]) assert.equal(byGuid(same, n).location, byGuid(actor, n).location === 'on' ? undefined : byGuid(actor, n).location, `item ${n}`);
    byGuid(actor, 2).location = 'on'; // lighter out of the backpack
    byGuid(actor, 7).location = `chumgear_${G(5)}`; // glasses (with their enhancement node) into the duffel bag
    actor.gear.push({ id: 'itm_new', name: 'Ammo: APDS', category: 'Ammunition', qty: 10, location: `chumgear_${G(1)}` }); // new item in the backpack
    const out = exportChum5(actor as Actor);
    const doc = parseXml(out.xml);
    const top = doc.root.child('gears')!.all('gear').map((g) => g.val('guid'));
    assert.ok(top.includes(G(2)), 'lighter back at the top level');
    const packNode = doc.root.child('gears')!.all('gear').find((g) => g.val('guid') === G(1))!;
    const inPack = packNode.child('children')!.all('gear').map((g) => g.val('gearname') || g.val('name')); // Custom Item without Chummer's data
    assert.ok(inPack.includes('Ammo: APDS') && !inPack.includes('Lighter (Good)'), inPack.join(', '));
    assert.equal(doc.root.child('gearlocations')?.all('location').length || 0, 0, 'a bag is no Chummer location');
    const back = parseChum5(out.xml, { keepXml: false, lang: 'en' }).actor;
    assert.equal(byGuid(back, 2).location, undefined);
    assert.equal(byGuid(back, 7).location, `chumgear_${G(5)}`);
    assert.equal(byGuid(back, 8).location, `chumgear_${G(5)}`, 'the accessory went along');
    assert.equal(back.gear.find((g) => g.chummerGuid === out.assigned.gear.itm_new)!.location, `chumgear_${G(1)}`);
  });
  await test('export: a bag deleted in the app keeps the contents the app still has', () => {
    const { actor } = parseChum5(xml, { keepXml: true, lang: 'en' });
    normalizeActor(actor, mkId);
    const pack = byGuid(actor, 1);
    actor.gear = actor.gear.filter((g) => g !== pack);
    actor.containers = actor.containers!.filter((c) => c.itemId !== pack.id);
    for (const g of actor.gear) if (g.location === `chumgear_${G(1)}`) g.location = 'on';
    const back = parseChum5(exportChum5(actor as Actor).xml, { keepXml: false, lang: 'en' }).actor;
    assert.equal(back.gear.some((g) => g.chummerGuid === G(1)), false);
    for (const n of [2, 3, 4, 5, 6]) assert.ok(back.gear.some((g) => g.chummerGuid === G(n)), `item ${n} kept`);
    assert.equal(byGuid(back, 6).location, `chumgear_${G(5)}`, 'the duffel bag still holds its water');
  });
  await test('export (generate mode, no stored file): bag contents are nested', () => {
    const { actor } = parseChum5(xml, { keepXml: true, lang: 'en' });
    normalizeActor(actor, mkId);
    delete actor.chummer;
    for (const g of actor.gear) delete g.chummerGuid;
    const out = exportChum5(actor as Actor);
    assert.equal(out.mode, 'generate');
    const back = parseChum5(out.xml, { keepXml: false, lang: 'en' }).actor;
    const pack = back.gear.find((g) => /Backpack|Sac à dos/.test(g.name))!;
    const water = back.gear.filter((g) => /Water|eau/i.test(g.name));
    assert.ok(back.containers!.some((c) => c.itemId === pack.id), 'the backpack is a bag again');
    assert.equal(water.length, 2);
    assert.ok(water.every((w) => String(w.location).startsWith('chumgear_')));
  });
  // Gear options (Chummer <requireparent /> children with a catalog id): inside the item, not gear of their own.
  const LOW_LIGHT = '287c6d58-2217-48b2-9e14-6ba23584939a';
  const optXml = xml0.replace('<gears />', `<gears>${gear('b218dbd1-5706-4d9e-a6a7-ab9b658c3acd', G(7), 'Glasses', 'Vision Devices', {
    capacity: 'Rating',
    kids: gear(LOW_LIGHT, G(8), 'Low Light', 'Vision Enhancements', { capacity: '[1]' }),
  })}</gears>`);
  await test('parse: gear options go inside their item (glasses), with French names and capacity', () => {
    const { actor: a0 } = parseChum5(optXml, { keepXml: true, lang: 'fr' });
    const glasses = byGuid(a0, 7);
    assert.equal(a0.gear.length, 1, 'no separate « Low Light » item');
    assert.equal(glasses.options?.length, 1);
    const o = glasses.options![0];
    assert.equal(o.catalogId, LOW_LIGHT);
    assert.equal(o.chummerGuid, G(8));
    assert.equal(o.nameFr, 'Vision nocturne');
    assert.equal(o.capacity, 1);
  });
  await test('export: gear options round-trip as <children>; added / removed in the app follow', () => {
    const { actor } = parseChum5(optXml, { keepXml: true, lang: 'en' });
    normalizeActor(actor, mkId);
    const same = parseChum5(exportChum5(actor as Actor).xml, { keepXml: false, lang: 'en' }).actor;
    assert.deepEqual(byGuid(same, 7).options!.map((o) => o.chummerGuid), [G(8)], 'unchanged: same node');
    const glasses = byGuid(actor, 7);
    glasses.options = [{ id: 'sub_ve', name: 'Vision Enhancement', catalogId: '588c3193-4298-4a73-b45a-c5f8fd175133', rating: 2, capacity: 2 }]; // Low Light removed, Vision Enhancement 2 added
    const out = exportChum5(actor as Actor);
    const kids = parseXml(out.xml).root.child('gears')!.all('gear').find((g) => g.val('guid') === G(7))!.child('children')!.all('gear');
    assert.deepEqual(kids.map((k) => [k.val('name'), k.val('rating')]), [['Vision Enhancement', '2']]);
    const back = parseChum5(out.xml, { keepXml: false, lang: 'en' }).actor;
    assert.deepEqual(byGuid(back, 7).options!.map((o) => [o.name, o.rating, o.capacity]), [['Vision Enhancement', 2, 2]]);
    // An item made in the app (generate mode): its options are written too.
    delete actor.chummer;
    for (const g of actor.gear) delete g.chummerGuid;
    const gen = parseChum5(exportChum5(actor as Actor).xml, { keepXml: false, lang: 'en' }).actor;
    assert.deepEqual(gen.gear.find((g) => g.catalogId === 'b218dbd1-5706-4d9e-a6a7-ab9b658c3acd')!.options!.map((o) => o.catalogId), ['588c3193-4298-4a73-b45a-c5f8fd175133']);
  });
  await test('merge: a re-import points the new bag at the app’s own item', () => {
    const { actor: old } = parseChum5(xml0, { keepXml: true, lang: 'en' });
    const current = { ...old, id: 'pc_x', gear: [{ id: 'mine_pack', name: 'Sac à dos', qty: 1, chummerGuid: G(1) }] } as unknown as Actor;
    const theirs = parseChum5(xml, { keepXml: true, lang: 'en' }).actor;
    const m = mergeActor(current, theirs, null);
    const bag = m.containers!.find((c) => c.id === `chumgear_${G(1)}`)!;
    assert.equal(bag.itemId, 'mine_pack');
    assert.ok(m.containers!.every((c) => !c.itemId || m.gear.some((g) => g.id === c.itemId)));
  });
  await test('migration: an actor imported before bags gets them once (notes cleaned, app moves kept)', () => {
    const { actor } = parseChum5(xml, { keepXml: true, lang: 'en' });
    normalizeActor(actor, mkId);
    // Shape of the old import: no bag containers, contents « on body » with an « in {bag} » note, no `bags` flag.
    const parsedLoc = new Map(actor.gear.map((g) => [g.id, g.location]));
    actor.containers = [];
    delete actor.chummer!.bags;
    for (const g of actor.gear) {
      const loc = parsedLoc.get(g.id);
      if (loc === 'on') continue;
      g.location = 'on';
      if (!g.notes) g.notes = loc === `chumgear_${G(5)}` ? 'in Duffel Bag (Cheap)' : 'in Backpack (Good)';
    }
    actor.containers.push({ id: 'ct_car', name: 'Voiture', kind: 'vehicle' });
    byGuid(actor, 3).location = 'ct_car'; // the GM put the grapple gun in the car since
    const moved = adoptChummerBags(actor as Actor);
    assert.equal(moved, 5, 'lighter, rope, duffel, water ×2');
    assert.equal(actor.chummer!.bags, true);
    const pack = byGuid(actor, 1);
    assert.deepEqual(actor.containers.find((c) => c.id === `chumgear_${G(1)}`), { id: `chumgear_${G(1)}`, name: pack.name, kind: 'bag', itemId: pack.id });
    assert.equal(byGuid(actor, 2).location, `chumgear_${G(1)}`);
    assert.equal(byGuid(actor, 2).notes, undefined, '« in Backpack (Good) » dropped');
    assert.match(byGuid(actor, 4).notes || '', /^in Grapple Gun/, 'accessory note kept');
    assert.equal(byGuid(actor, 3).location, 'ct_car', 'moved in the app: untouched');
    assert.equal(byGuid(actor, 6).location, `chumgear_${G(5)}`);
    const snap = clone(actor);
    assert.equal(adoptChummerBags(actor as Actor), 0);
    assert.deepEqual(actor, snap, 'second run changes nothing');
  });
}

if (failures) {
  console.log(`\n${failures} test(s) failed`);
  process.exit(1);
}
console.log('\nOK — all tests pass');
