// Attacks module tests: targeted attack → defense → soak → damage, range modifier, special actions (unlock, Edge, once per turn),
// grenade scatter / blast, player permissions and view filter. Run: node tools/test-attacks.ts
import assert from 'node:assert/strict';
import { startServer, login, client, settle } from './test-client.ts';
import { launcherRounds } from '../client/modules/sheet/inventory.ts';
import { thrownWeaponEntries } from '../client/modules/sheet/sheet-data.ts';
import { combineEnv, environmentFor, toxinOutcome, TOXIN_BY_ID, stillActive, untilFor, areaEffectOf, pruneExpired, heldToxin, toxinOfGear } from '../shared/combat.ts';
import { collectModifiers, poolModifiers, rollContext, derivedWithModifiers } from '../shared/modifiers.ts';
import { rollScatter, blastOf, blastDvAt, blastReach, rangeFor, defenseLines, actionsForWeapon, unlockedActions, finalDamageType, fullDefenseChoices } from '../shared/combat.ts';
import { CALLED_SHOT_DEF_BY_ID, calledShotBlock, beatsPhysicalLimit, knockedDown, isGelAmmo, canSplitDamage, splitDamage, holdOn, holdBy } from '../shared/combat.ts';
import {
  calledShotUnlocked, calledShotLines, sharpshooterLine, HIT_LOCATIONS, HIT_LOCATION_BY_ID, hitEffectsFor, locationDv, addAffliction, afflictionDice, extendUntil, escapeTestOf,
  breakableStats, isUnlocked, ACTION_BY_ID, holdsOn,
  ammoTypesOf, splitPool, maxMultipleAttacks, throwDistance, pushLanding, multipleOpponentBonus, CALLED_SHOTS,
} from '../shared/combat.ts';
import type { EnvironmentInput, WeaponLike } from '../shared/combat.ts';
import type { ActorLike, EffectUntil } from '../shared/types.ts';
import { strikeOf } from '../shared/strikes.ts';
import { weaponLimb, limbAttributes, attackerFor } from '../shared/cyberlimbs.ts';
import { attr } from '../shared/sr5.ts';
import { readFileSync } from 'node:fs';

const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3291, env: { SR_ATTACK_TEST: '1' } });
let failures = 0;
async function test(name: string, fn: () => unknown) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (err) {
    failures++;
    console.log('  ✗', name, '\n     ', (err as Error).stack?.split('\n').slice(0, 3).join('\n      '));
  }
}
const rejects = async (p: Promise<unknown>, re?: RegExp) => {
  try {
    await p;
  } catch (err) {
    if (re) assert.match((err as Error).message, re);
    return err;
  }
  throw new Error('expected rejection');
};

const COLT = 'fvtt_SjM0aaww96kxVueJ';
const NODACHI = 'fvtt_2cQIIYkKrRxiNUeR';
const FRAG = 'fvtt_ejEwGCVoJcX2A23P';

try {
  console.log('Pure rules (shared/combat.ts)');
  await test('strikes by weapon category (English / French), none for heavy guns, implants, vehicles, natural weapons', () => {
    const k = (category: string, more: Record<string, unknown> = {}) => strikeOf({ id: 'w', kind: 'ranged', skill: 'x', category, ...more } as never)?.id ?? null;
    assert.deepEqual(['Assault Rifles', 'Fusils à pompe', 'Submachine Guns', 'Light Machine Guns'].map((c) => k(c)), ['butt', 'butt', 'butt', 'butt']);
    assert.deepEqual(['Heavy Pistols', 'Pistolets légers', 'Tasers', 'Holdouts', 'Pistolets-mitrailleurs'].map((c) => k(c)), ['whip', 'whip', 'whip', 'whip', 'whip']);
    assert.deepEqual(['Heavy Machine Guns', 'Assault Cannons', 'Grenade Launchers', 'Bows'].map((c) => k(c)), [null, null, null, null]);
    assert.equal(k('Heavy Pistols', { augId: 'a' }), null, 'cyber-gun');
    assert.equal(k('Assault Rifles', { vehicleId: 'v' }), null, 'vehicle mount');
    assert.equal(k('x', { categoryEn: 'Carbines' }), 'butt', 'categoryEn');
    assert.equal(strikeOf({ id: 'b', kind: 'melee', skill: 'blades', category: 'Blades' } as never)?.house, true, 'pommel: house rule');
    assert.equal(strikeOf({ id: 'c', kind: 'melee', skill: 'clubs', category: 'Clubs' } as never), null);
  });

  await test('cyberlimbs (SR5 p. 456): an implant weapon in a limb uses its Strength / Agility, not the body\'s', () => {
    const aug = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, kind: 'cyberware', grade: 'standard', essence: 0, ...more });
    const augs = [
      aug('arm', 'Obvious Lower Arm'), aug('cs', 'Customized Strength', { parentId: 'arm', rating: 5 }), aug('ea', 'Enhanced Agility', { parentId: 'arm', rating: 2 }),
      aug('es', 'Enhanced Strength', { parentId: 'arm', rating: 1 }), aug('raz', 'Hand Razors', { parentId: 'arm' }),
      aug('hand', 'Main cybernétique synthétique', { nameEn: 'Synthetic Hand' }), aug('spur', 'Spur', { parentId: 'hand' }),
      aug('nat', 'Hand Razors'), aug('mt', 'Muscle Toner', { rating: 2 }),
    ];
    const actor = { attributes: { STR: 4, AGI: 5 }, augmented: { AGI: 2 }, augmentations: augs } as unknown as ActorLike;
    assert.deepEqual(limbAttributes(augs[0], augs), { STR: 6, AGI: 5 }, 'customized 5 + enhanced 1; base 3 + enhanced 2');
    assert.deepEqual(limbAttributes(augs[5], augs), { STR: 3, AGI: 3 }, 'a plain limb: 3 / 3');
    assert.equal(weaponLimb(actor, { augId: 'raz' })?.limb.id, 'arm');
    assert.equal(weaponLimb(actor, { augId: 'spur' })?.limb.id, 'hand', 'French limb name');
    assert.equal(weaponLimb(actor, { augId: 'nat' }), null, 'hand razors in a natural hand');
    assert.equal(weaponLimb(actor, {}), null, 'not an implant weapon');
    const w = attackerFor(actor, { augId: 'raz' });
    assert.deepEqual([attr(w, 'STR'), attr(w, 'AGI')], [6, 5], 'the limb, without the body\'s augmentation bonus');
    assert.equal(attackerFor(actor, { augId: 'nat' }), actor);
    augs[0] = { ...augs[0], parentId: 'raz' } as (typeof augs)[number];
    assert.equal(weaponLimb({ augmentations: augs } as unknown as ActorLike, { augId: 'raz' })?.limb.id, 'arm', 'a parent loop ends');
  });

  await test('range bands: heavy pistol 10 m = medium −1, 70 m beyond', () => {
    const w: WeaponLike = { kind: 'ranged', skill: 'pistols', category: 'Pistolets lourds', name: 'Colt' };
    assert.equal(rangeFor(w, null, 10)!.mod, -1);
    assert.equal(rangeFor(w, null, 3)!.mod, 0);
    assert.equal(rangeFor(w, null, 70)!.beyond, true);
    const g: WeaponLike = { kind: 'ranged', skill: 'throwing_weapons', name: 'Grenade: Fragmentation' };
    assert.equal(rangeFor(g, { attributes: { STR: 5 } } as ActorLike, 15)!.id, 'medium'); // STR×2 = 10, ×4 = 20
  });
  await test('scatter: 3 hits = no scatter; otherwise (N D6 − hits) m in a 2D6 direction', () => {
    assert.deepEqual(rollScatter({ from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, hits: 3, threshold: 3 }).scattered, false);
    let i = 0;
    const seq = [0.99, 0.99, 0.99]; // 2D6 = 12 (back toward the thrower), 1D6 = 6
    const s = rollScatter({ from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, hits: 1, dice: 1, threshold: 3, rng: () => seq[i++] });
    assert.equal(s.meters, 5);
    assert.ok(s.x < 10, 'lands back toward the attacker');
  });
  await test('blast: frag 18P −1/m, flash-bang 10 m radius, smoke no damage', () => {
    const frag = blastOf({ name: 'Grenade: Fragmentation', damage: '18P', ap: 5 })!;
    assert.equal(frag.falloff, 1);
    assert.equal(blastDvAt(frag, 4), 14);
    assert.equal(blastReach(frag), 17);
    const fb = blastOf({ name: 'Grenade: Flash-Bang', damage: '10S', ap: -4 })!;
    assert.equal(fb.radius, 10);
    assert.equal(blastDvAt(fb, 9), 10);
    assert.equal(blastDvAt(fb, 11), 0);
    assert.equal(blastOf({ name: 'Grenade: Smoke', damage: '' })!.damaging, false);
    assert.equal(blastOf({ name: 'Molotov', damage: '9P (-3/m)' })!.falloff, 3);
  });
  await test('Finishing Move / Agile Defender unlocked by Anthony’s qualities, Flying Kick not', () => {
    const anthony = { qualities: [{ name: 'Défenseur agile', notes: 'Agile Defender · RG 127' }, { name: 'Finishing Move' }], weapons: [] } as unknown as ActorLike; // partial actor fixture
    const u = unlockedActions(anthony);
    assert.deepEqual(u.actions.map((a) => a.id), ['finishing-move']);
    assert.deepEqual(u.defenses.map((a) => a.id), ['agile']);
    const melee = actionsForWeapon(anthony, { kind: 'melee' }).map((a) => a.id);
    assert.ok(melee.includes('finishing-move') && !melee.includes('flying-kick') && melee.includes('charge'));
  });
  await test('Full Defense variants (R&G p. 127): Agile Defender / Too Pretty to Hit replace Willpower, never add to it', () => {
    // Jane's Chummer French name « Époustouflant »; a quality known only by its catalog id still counts.
    const jane = { attributes: { WIL: 3, AGI: 5, CHA: 6 }, skills: [], weapons: [], qualities: [{ name: 'Époustouflant' }] } as unknown as ActorLike; // partial actor fixture
    assert.deepEqual(fullDefenseChoices(jane).map((c) => [c.def.id, c.value]), [['pretty', 6], ['full', 3]]);
    const byId = { attributes: { WIL: 3, AGI: 5 }, skills: [], weapons: [], qualities: [{ name: 'Renamed', catalogId: '1d0c4278-501d-456f-ab63-69afee6fbf95' }] } as unknown as ActorLike; // partial actor fixture
    assert.deepEqual(fullDefenseChoices(byId).map((c) => c.def.id), ['agile', 'full']);
    const both = { attributes: { WIL: 3, AGI: 5, CHA: 6 }, skills: [], weapons: [], qualities: [{ name: 'Agile Defender' }, { name: 'Too Pretty To Hit' }] } as unknown as ActorLike; // partial actor fixture
    const r = defenseLines(both, { kind: 'ranged' }, { options: ['full', 'agile', 'pretty'] });
    assert.deepEqual(r.lines.map((l) => [l.key, l.value]), [['pretty', 6]], 'the best one ticked, alone');
    assert.equal(r.ini, 10);
    const later = defenseLines(both, { kind: 'ranged' }, { options: ['pretty'], turnBoosts: ['agile'] });
    assert.deepEqual(later.lines.map((l) => [l.key, l.value]), [['agile', 5]], 'the variant paid this turn stays');
    assert.equal(later.ini, 0);
    const none = { attributes: { WIL: 3, AGI: 5 }, skills: [], weapons: [], qualities: [] } as unknown as ActorLike; // partial actor fixture
    assert.deepEqual(defenseLines(none, { kind: 'ranged' }, { options: ['agile'] }).lines, [], 'locked without the quality');
  });
  await test('defense lines: one active defense, full defense paid once per turn, reach, prior defenses', () => {
    const actor = { attributes: { WIL: 3, AGI: 5 }, skills: [{ id: 'gymnastics', rating: 4 }, { id: 'unarmed_combat', rating: 2 }], weapons: [] } as unknown as ActorLike; // partial actor fixture
    const r = defenseLines(actor, { kind: 'melee', reach: 1 }, { options: ['dodge', 'block', 'full'], prior: 1, turnBoosts: ['full'] });
    assert.deepEqual(r.lines.map((l) => [l.key, l.value]), [['dodge', 4], ['full', 3], ['reach', -1], ['prior', -1]]);
    assert.equal(r.ini, 5);
    assert.equal(finalDamageType('P', 6, 9), 'S');
    assert.equal(finalDamageType('P', 10, 9), 'P');
  });

  await test('environment: worst column, two at the worst level = one worse, two Heavy = −10', () => {
    assert.equal(combineEnv({ range: 1 }), -1);
    assert.equal(combineEnv({ light: 3 }), -6);
    assert.equal(combineEnv({ light: 2, range: 1 }), -3);
    assert.equal(combineEnv({ light: 2, wind: 2 }), -6);
    assert.equal(combineEnv({ light: 3, visibility: 3 }), -10);
  });
  await test('environment: dark map, low-light / thermographic vision, smoke on the line of fire', () => {
    const map = { width: 20, height: 10, lighting: 'dark' as const, metersPerCell: 1 };
    const base = { map, from: { x: 1, y: 5 }, to: { x: 10, y: 5 }, meters: 9, rangeIndex: 0, litRatio: null };
    assert.equal(environmentFor(base).value, -6, 'total darkness');
    assert.equal(environmentFor({ ...map && base, map: { ...map, lighting: 'dim' }, senses: { lowLight: true } }).value, 0, 'low-light: dim → full');
    assert.equal(environmentFor({ ...base, senses: { thermo: true } }).value, -3, 'thermo: one row up');
    const smoke: NonNullable<EnvironmentInput['blasts']> = [{ effect: 'smoke', x: 5, y: 5, radius: 3 }];
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'bright' }, blasts: smoke }).value, -6, 'heavy smoke on the line');
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'bright' }, blasts: smoke, senses: { thermo: true } }).value, -3);
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'bright' }, blasts: [{ ...smoke[0], effect: 'thermalSmoke' }], senses: { thermo: true } }).value, -6, 'thermal smoke blocks thermo');
    assert.equal(environmentFor({ ...base, blasts: smoke }).value, -10, 'darkness + smoke');
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'bright', weather: { wind: 2 } as { visibility: number; wind: number } }, senses: { smartlink: true } }).value, -1, 'smartlink: wind one row up');
  });
  await test('blind fire (no line of sight): light column at 3 (−6), whatever the vision, not cumulative with darkness', () => {
    const map = { width: 20, height: 10, lighting: 'bright' as const, metersPerCell: 1 };
    const base = { map, from: { x: 1, y: 5 }, to: { x: 4, y: 5 }, meters: 3, rangeIndex: 0, litRatio: null, blind: true };
    const r = environmentFor(base);
    assert.equal(r.value, -6);
    assert.equal(r.blind, true);
    assert.ok(r.parts.includes('blind fire'));
    assert.equal(environmentFor({ ...base, senses: { lowLight: true, thermo: true, ultrasound: true } }).value, -6, 'vision does not help');
    assert.equal(environmentFor({ ...base, map: { ...map, lighting: 'dark' } }).value, -6, 'dark + blind = −6, not −10');
  });
  await test('toxins: outcome, afflictions on the sheet (−2 dice, wounds ×2), expiry', () => {
    const cs = TOXIN_BY_ID.cs;
    assert.deepEqual(toxinOutcome(cs, 0, 3).afflictions, []);
    const o = toxinOutcome(cs, 5, 3);
    assert.equal(o.damage, 5);
    assert.equal(o.damageType, 'S');
    assert.deepEqual(o.afflictions, ['disoriented', 'nauseous', 'incapacitated']);
    assert.deepEqual(toxinOutcome(cs, 2, 3).afflictions, ['disoriented', 'nauseous']);
    assert.equal(areaEffectOf({ name: 'Grenade: Gas' }), 'gas');
    assert.equal(areaEffectOf({ name: 'Minigrenade: Thermal Smoke' }), 'thermalSmoke');
    assert.equal(areaEffectOf({ name: 'Grenade: Fragmentation' }), 'explosion');
    const a = { attributes: { BOD: 3, AGI: 3, REA: 3, STR: 3, WIL: 3, LOG: 3, INT: 3, CHA: 3, EDG: 2, ESS: 6 }, skills: [{ id: 'pistols', rating: 3 }], condition: { physical: 3, stun: 0 },
      afflictions: [{ id: 'a1', kind: 'disoriented' }, { id: 'a2', kind: 'nauseous' }] } as ActorLike; // partial actor fixture
    const mods = collectModifiers(a, () => null);
    assert.equal(poolModifiers(mods, rollContext(a, { skillId: 'pistols' })).total, -2);
    assert.equal(poolModifiers(mods, rollContext(a, { attr: 'BOD', attr2: 'WIL', test: 'toxinResist' })).total, 0, 'not on resistance tests');
    assert.equal(derivedWithModifiers(a, mods).woundModifier, -2);
    const combat = { active: true, startedAt: 5, round: 2 };
    const u = untilFor(combat, 0, { turns: 3 });
    assert.ok(stillActive(u, { ...combat, round: 4 }, 0) && !stillActive(u, { ...combat, round: 5 }, 0));
    const state = { combat: { ...combat, round: 3 }, attacks: { blasts: [{ id: 'b', until: untilFor(combat, 0, { turns: 1 }) }, { id: 'c', until: untilFor(combat, 0, { long: true }) }] }, actors: {} };
    pruneExpired(state, 0);
    assert.deepEqual(state.attacks.blasts.map((b) => b.id), ['c'], 'explosion gone at the next Combat Turn, cloud stays');
    const old = { combat: { active: false }, attacks: { blasts: [{ id: 'legacy', ts: 1000 }] }, actors: {} };
    pruneExpired(old, 1000 + 61 * 1000);
    assert.equal(old.attacks.blasts.length, 0, 'a marker from before expiry existed is gone after a minute');
  });

  await test('called shots at characters: what each one needs (SR5 p. 195-196)', () => {
    const D = CALLED_SHOT_DEF_BY_ID;
    assert.equal(calledShotBlock(D.vitals, { target: true }), null);
    assert.equal(calledShotBlock(D.vitals, { target: false }), 'Choose a target for this called shot');
    assert.match(calledShotBlock(D['knock-down'], { melee: false, target: true })!, /melee/);
    assert.equal(calledShotBlock(D['knock-down'], { melee: true, target: true }), null);
    assert.match(calledShotBlock(D['harder-knock'], { damageType: 'P', target: true })!, /Stun weapon/);
    assert.equal(calledShotBlock(D['harder-knock'], { damageType: 'S', target: true }), null);
    assert.equal(calledShotBlock(D['trick-shot'], { combat: false }), null, 'no target needed out of combat');
    assert.match(calledShotBlock(D['trick-shot'], { combat: true })!, /out of combat/);
    assert.match(calledShotBlock(D['dirty-trick'], { target: true, allowed: ['vitals'] })!, /does not allow/);
    assert.ok(Object.values(D).filter((c) => !c.ammo).every((c) => c.mod === -4), 'all −4 (Specific Target: the location replaces it)');
    assert.equal(Object.values(D).filter((c) => c.source === 'SR5').length, 8);
    // Pages checked against the books: Blast Out of Hands … Knock Down on SR5 p. 195, Shake Up … Vitals on p. 196.
    assert.deepEqual(Object.values(D).filter((c) => c.source === 'SR5').map((c) => `${c.id} ${c.page}`), [
      'vitals 196', 'blast-out 195', 'dirty-trick 195', 'harder-knock 195', 'knock-down 195', 'shake-up 196', 'split-damage 196', 'trick-shot 196',
    ]);
  });
  await test('Run & Gun called shots: weapons, martial art training, Reversal only when held (R&G p. 111-112)', () => {
    const D = CALLED_SHOT_DEF_BY_ID;
    const nodachi = { kind: 'melee', skill: 'blades', name: 'Nodachi' };
    const fists = { kind: 'melee', skill: 'unarmed_combat', name: 'Mains nues' };
    const whip = { kind: 'melee', skill: 'exotic_weapon', name: 'Fouet à bétail' };
    const knife = { kind: 'ranged', skill: 'throwing_weapons', name: 'Throwing Knife' };
    assert.match(calledShotBlock(D.disarm, { target: true, weapon: nodachi })!, /Unarmed Combat/);
    assert.equal(calledShotBlock(D.disarm, { target: true, weapon: fists }), null);
    assert.match(calledShotBlock(D.entanglement, { target: true, weapon: nodachi })!, /whip/);
    assert.equal(calledShotBlock(D.entanglement, { target: true, weapon: whip }), null);
    assert.match(calledShotBlock(D.pin, { target: true, weapon: nodachi })!, /bow or a throwing weapon/);
    assert.equal(calledShotBlock(D.pin, { target: true, weapon: knife }), null);
    assert.match(calledShotBlock(D['break-weapon'], { target: true, weapon: knife })!, /melee/);
    assert.match(calledShotBlock(D.feint, { target: true, weapon: nodachi, unlocked: false })!, /martial art training/);
    assert.match(calledShotBlock(D.reversal, { target: true, weapon: fists, heldByTarget: false })!, /holds you/);
    assert.equal(calledShotBlock(D.reversal, { target: true, weapon: fists, heldByTarget: true }), null);
    const judoka = { martialArts: [{ name: 'Boxe', techniques: [{ name: 'Coup ciblé (Feinte)' }] }] } as unknown as ActorLike; // partial actor fixture
    assert.equal(calledShotUnlocked(D.feint, judoka), true, 'the technique, French name');
    assert.equal(calledShotUnlocked(D.disarm, judoka), false);
    assert.equal(calledShotUnlocked(D.reversal, judoka), true, 'any style');
    assert.equal(calledShotUnlocked(D.reversal, {} as ActorLike), false);
    assert.equal(calledShotUnlocked(D.vitals, {} as ActorLike), true, 'no training needed');
    assert.equal(isUnlocked(ACTION_BY_ID.reversal, judoka), true, 'Reversal interrupt: any style');
    assert.equal(isUnlocked(ACTION_BY_ID.reversal, {} as ActorLike), false);
  });
  await test('Specific Target locations (R&G p. 112-115) and technique reductions (p. 135-141)', () => {
    const L = HIT_LOCATION_BY_ID;
    assert.equal(HIT_LOCATIONS.length, 16);
    assert.deepEqual([L.knee.mod, L.knee.dvLimit], [-8, 1]);
    assert.deepEqual([L.sternum.mod, L.sternum.dvLimit, L.sternum.effects], [-10, 10, ['stunned', 'fatigued', 'winded']]);
    assert.equal(locationDv(7, L.ear), 1);
    assert.equal(locationDv(7, L.neck), 7);
    assert.deepEqual(hitEffectsFor(L.knee, ['winded'], 3), ['winded', 'stunned'], 'one per net hit after the first, the wanted ones first');
    assert.deepEqual(hitEffectsFor(L.knee, ['bogus'], 1), []);
    const randori = { martialArts: [{ name: 'Judo', techniques: [{ name: 'Randori (Vitals)' }, { name: 'Dim Mak' }] }] } as unknown as ActorLike; // partial actor fixture
    assert.deepEqual(calledShotLines(CALLED_SHOT_DEF_BY_ID.vitals, randori).map((l) => [l.label, l.value]), [['Vitals', -4], ['Randori (Vitals)', 1]]);
    assert.deepEqual(calledShotLines(CALLED_SHOT_DEF_BY_ID.specific, randori, { location: L.knee }).map((l) => [l.label, l.value]), [['Knee', -8], ['Dim Mak', 1]]);
    assert.deepEqual(calledShotLines(CALLED_SHOT_DEF_BY_ID.specific, randori, { location: L.gut }).map((l) => l.value), [-6], 'Dim Mak: arms and legs only');
    const sharp = { qualities: [{ id: 'q1', name: 'Sharpshooter', karma: 8 }] } as unknown as ActorLike; // partial actor fixture
    const strive = { qualities: [{ id: 'q1', name: 'Strive For Perfection', karma: 4 }] } as unknown as ActorLike;
    assert.deepEqual(calledShotLines(CALLED_SHOT_DEF_BY_ID.vitals, sharp, { ranged: true }).map((l) => [l.label, l.value]), [['Vitals', -4], ['Sharpshooter', 2]], 'Sharpshooter: called shots at −2 (R&G p. 127)');
    assert.deepEqual(calledShotLines(CALLED_SHOT_DEF_BY_ID.vitals, sharp).map((l) => l.value), [-4], 'Sharpshooter: ranged only');
    assert.deepEqual(calledShotLines(CALLED_SHOT_DEF_BY_ID.vitals, strive, { ranged: true }).map((l) => l.value), [-4, 2], 'Strive For Perfection (AP p. 17)');
    assert.deepEqual(sharpshooterLine(sharp, { ranged: true, called: false }), { label: 'Sharpshooter', value: -1 }, 'Sharpshooter: −1 on other ranged attacks');
    assert.equal(sharpshooterLine(sharp, { ranged: true, called: true }), null);
    assert.equal(sharpshooterLine(strive, { ranged: true, called: false }), null);
  });
  await test('called shot afflictions: paired organs, no doubling, longer when hit again, dice (R&G p. 112-115)', () => {
    const combat = { active: true, startedAt: 7, round: 2 };
    const list: Array<{ id: string; kind: string; until: EffectUntil; ts: number; count?: number; value?: number; weaponId?: string }> = [];
    addAffliction(list, { id: 'a', kind: 'deafened', until: untilFor(combat, 0, { turns: 2 }), ts: 1 }, combat, 0);
    addAffliction(list, { id: 'b', kind: 'deafened', until: untilFor(combat, 0, { turns: 1 }), ts: 2 }, combat, 0);
    assert.equal(list.length, 1, 'the same effect does not stack');
    assert.equal(list[0].count, 2, 'both ears');
    assert.deepEqual(list[0].until, { round: '7:4' }, 'rounds 2-3, then one more');
    assert.deepEqual(afflictionDice({ kind: 'deafened', count: 1 }), [{ type: 'skill', target: 'perception', value: -2, condition: 'skills-active-perception-hearing' }]);
    assert.deepEqual(afflictionDice({ kind: 'deafened', count: 2 }), [{ type: 'actionTests', value: -4 }]);
    assert.deepEqual(afflictionDice({ kind: 'blinded', count: 2 }), [{ type: 'actionTests', value: -8 }]);
    assert.deepEqual(afflictionDice({ kind: 'entangled', value: -2 }), [{ type: 'skillAttribute', target: 'AGI', value: -2 }]);
    assert.deepEqual(afflictionDice({ kind: 'looseGrip', value: -3, weaponId: 'w1' }), [{ type: 'weaponPool', target: 'w1', value: -3 }]);
    assert.deepEqual(afflictionDice({ kind: 'winded' }), []);
    assert.deepEqual(extendUntil({ ts: 100 }, { ts: 50 + 30 }, null, 50), { ts: 130 }, 'out of combat: the times add up');
    // Defense lines: a Feint, a pin, a Weak Side against melee only.
    const weak = { afflictions: [{ id: 'w', kind: 'weakSide', value: -2 }], weapons: [] } as unknown as ActorLike; // partial actor fixture
    assert.deepEqual(defenseLines(weak, { kind: 'melee', feint: 3 }, { pinned: true }).lines.map((l) => [l.key, l.value]), [['feint', -3], ['pinned', -2], ['weakSide', -2]]);
    assert.deepEqual(defenseLines(weak, { kind: 'ranged' }, {}).lines, []);
    assert.deepEqual(escapeTestOf('pin'), { attr: 'BOD', attr2: 'STR', type: 'simple', source: 'RG', page: 112 });
    assert.equal(escapeTestOf('entangle').skillId, 'escape_artist');
    assert.deepEqual(breakableStats({ accuracy: 3, reach: 1 }), { accuracy: false, reach: true });
    assert.deepEqual(breakableStats({ accuracy: '6(7)', reach: 0 }), { accuracy: true, reach: false });
  });
  await test('knockdown (SR5 p. 194), Knock Down / Subduing threshold (p. 195), gel rounds (p. 434), split damage (p. 196)', () => {
    assert.equal(knockedDown(6, 5), true);
    assert.equal(knockedDown(5, 5), false, 'equal to the limit: still standing');
    assert.equal(knockedDown(4, 5, { gel: true }), true, 'gel: limit −2');
    assert.equal(knockedDown(10, 12), true, '10+ boxes always');
    assert.equal(knockedDown(0, 1), false);
    assert.equal(beatsPhysicalLimit(6, 1, 7), false);
    assert.equal(beatsPhysicalLimit(6, 2, 7), true);
    assert.ok(isGelAmmo({ name: 'Gel Rounds' }) && isGelAmmo('Balles gel') && !isGelAmmo({ name: 'Regular Ammo' }) && !isGelAmmo(null));
    assert.equal(canSplitDamage(9, -5), true);
    assert.equal(canSplitDamage(5, -5), false);
    assert.equal(canSplitDamage(1, 2), true);
    assert.deepEqual(splitDamage(7, 10, 4), { P: 3, S: 4 }, 'odd box to Stun');
    assert.deepEqual(splitDamage(5, 3, 4), { P: 0, S: 3 }, 'DV under the armor: half, all Stun');
    const holds = [{ id: 'h', kind: 'subdue', holderId: 'a', heldId: 'b', net: 2 }];
    assert.equal(holdOn(holds, 'b')?.id, 'h');
    assert.equal(holdOn(holds, 'a'), null);
    assert.equal(holdBy(holds, 'a', 'b')?.id, 'h');
    assert.equal(holdBy(holds, 'b', 'a'), null);
    // Dirty Trick: −4 on action tests, not on defense or resistance tests.
    const a = { attributes: { BOD: 3, AGI: 3, REA: 3, STR: 3, WIL: 3, LOG: 3, INT: 3, CHA: 3, EDG: 2, ESS: 6 }, skills: [{ id: 'pistols', rating: 3 }], condition: { physical: 0, stun: 0 },
      afflictions: [{ id: 'd1', kind: 'dirtyTrick', nextAction: true }] } as ActorLike; // partial actor fixture
    const mods = collectModifiers(a, () => null);
    assert.equal(poolModifiers(mods, rollContext(a, { skillId: 'pistols' })).total, -4);
    assert.equal(poolModifiers(mods, rollContext(a, { attr: 'REA', attr2: 'INT', test: 'defense' })).total, 0, 'not on defense');
    assert.equal(poolModifiers(mods, rollContext(a, { attr: 'BOD', test: 'soak' })).total, 0, 'not on soak');
  });

  await test('ammo-specific called shots (R&G p. 116-118): ammunition kinds, offered only with the ammunition loaded', () => {
    assert.deepEqual(ammoTypesOf({ name: 'Ammo: Gel Rounds', nameFr: 'Mun. : Cartouches gel' }), ['gel']);
    assert.deepEqual(ammoTypesOf({ name: 'Ammo: EX-Explosive Rounds' }), ['ex-explosive']);
    assert.deepEqual(ammoTypesOf({ name: 'Ammo: Explosive Rounds' }), ['explosive']);
    assert.deepEqual(ammoTypesOf({ name: 'Ammo: Stick-n-Shock Flechette Rounds' }), ['stick-n-shock']);
    assert.deepEqual(ammoTypesOf({ name: 'Ammo: Fuel Canister', nameFr: 'Mun. : Capsules de gaz' }), [], 'the English name decides');
    assert.deepEqual(ammoTypesOf(null), []);
    const D = CALLED_SHOT_DEF_BY_ID;
    const gelGun = { kind: 'ranged', skill: 'pistols', name: 'Ares Predator', ammoKind: { name: 'Ammo: Gel Rounds' } };
    const plain = { kind: 'ranged', skill: 'pistols', name: 'Ares Predator', ammoKind: { name: 'Ammo: Regular Ammo' } };
    assert.equal(calledShotBlock(D.bellringer, { target: true, weapon: gelGun }), null);
    assert.match(calledShotBlock(D.bellringer, { target: true, weapon: plain })!, /ammunition/);
    assert.deepEqual([D.bellringer.mod, D.bellringer.dvLimit, D.bellringer.page], [-8, 4, 116]);
    assert.equal(D['more-muck'].noDamage, true, 'DV limit 0: no damage');
    assert.equal(CALLED_SHOTS.filter((c) => c.ammo).length, 21);
    // Technique reductions found on a second read: Silken Storm, Soaring Shackles, Tricking, Two-Headed Snake.
    const silk = { martialArts: [{ name: 'Boxe', techniques: [{ name: 'Tempête soyeuse' }] }] } as unknown as ActorLike; // partial actor fixture
    assert.deepEqual(calledShotLines(D['split-damage'], silk).map((l) => l.value), [-4, 1]);
  });
  await test('Multiple Attacks (SR5 p. 196), throws (R&G p. 123-125), pushes on the map', () => {
    assert.equal(maxMultipleAttacks(5), 2);
    assert.equal(maxMultipleAttacks(3), 1);
    assert.deepEqual([0, 1, 2].map((i) => splitPool(11, 3, i)), [4, 4, 3], 'as even as possible');
    assert.equal(throwDistance(5, 6, 4), 2, 'at most STR − BOD');
    assert.equal(throwDistance(1, 6, 4, true), 2, 'Sacrifice Throw: 1 + net hits');
    assert.equal(throwDistance(3, 3, 5), 0, 'a heavier target: less than a meter');
    const moc = { martialArts: [{ name: 'Krav Maga', techniques: [{ name: 'Multiple Opponent Combat' }] }] } as unknown as ActorLike; // partial actor fixture
    assert.deepEqual([multipleOpponentBonus(moc, 2), multipleOpponentBonus(moc, 4), multipleOpponentBonus({} as ActorLike, 3)], [1, 2, 0]);
    const map = { width: 10, height: 3, tiles: ['..........', '.....#....', '..........'] } as unknown as Parameters<typeof pushLanding>[0]; // partial map fixture
    assert.deepEqual(pushLanding(map, { x: 1, y: 1 }, { x: 2, y: 1 }, 5), { x: 4, y: 1 }, 'stops before the wall');
    assert.deepEqual(pushLanding(map, { x: 1, y: 0 }, { x: 2, y: 0 }, 2, (p) => p.x === 4), { x: 3, y: 0 }, 'stops before a token');
    const fists: WeaponLike = { kind: 'melee', skill: 'unarmed_combat', name: 'Mains nues' };
    const blade: WeaponLike = { kind: 'melee', skill: 'blades', name: 'Nodachi' };
    const ids = (w: WeaponLike) => actionsForWeapon({} as ActorLike, w, { allowLocked: true }).map((a) => a.id);
    assert.ok(ids(fists).includes('shove') && !ids(blade).includes('shove') && !ids(blade).includes('push'), 'unarmed only');
  });

  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Mat', characterId: 'pc_anthony' }));
  await settle();
  const mapId = await gm.send('maps/create', { name: 'Test attaques', width: 40, height: 20 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/update', { mapId, patch: { lighting: 'bright' } }); // daylight: no environmental modifier but the range
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_anthony', x: 5, y: 5 } });
  const spawned = await gm.send('bestiary/spawn', { templateId: 'tpl_agc_cleaner', mapId, x: 15, y: 5 });
  const npcId = Array.isArray(spawned) ? spawned[0] : spawned.actorIds?.[0];
  await settle();
  const npcToken = gm.state.maps[mapId].tokens.find((t) => t.actorId === npcId);
  assert.ok(npcToken, 'npc token');
  const distance = Math.round(Math.hypot(npcToken.x - 5, npcToken.y - 5));

  console.log('Targeted attack');
  let atkId: string | null = null;
  await test('player attacks the NPC token: range modifier in the pool, attack waits for defense', async () => {
    let r: any; // attack/roll result
    for (let i = 0; i < 12; i++) {
      r = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: npcToken.id, label: 'Attack — Colt Government 2066' });
      await gm.send('weapon/reload', { actorId: 'pc_anthony', weaponId: COLT, free: true });
      if (r.attackId && r.hits > 0) break;
    }
    assert.ok(r.attackId, 'attack created');
    if (distance > 5) assert.match(r.breakdown, /medium range \(\d+ m\) −1/);
    await settle();
    const a = gm.state.attacks.list.find((x) => x.id === r.attackId)!;
    assert.equal(a.status, 'defense');
    assert.equal(a.targetId, npcId);
    assert.equal(a.dv, 7);
    assert.equal(a.ap, -5);
    atkId = a.id;
  });
  await test('sheet « Full defense »: Agile Defender line recomputed from Anthony’s AGI; a quality he lacks counts as mod.', async () => {
    const agi = gm.state.actors.pc_anthony.attributes.AGI;
    const r: any = await p1.send('dice/roll', { actorId: 'pc_anthony', attr: 'REA', attr2: 'INT', test: 'defense', label: 'Full defense', bonus: [{ label: 'Agile Defender', value: 40 }] });
    assert.ok(r.breakdown.includes(`Agile Defender +${agi}`), r.breakdown);
    assert.doesNotMatch(r.breakdown, /\+40/);
    const r2: any = await p1.send('dice/roll', { actorId: 'pc_anthony', attr: 'REA', attr2: 'INT', test: 'defense', label: 'Full defense', bonus: [{ label: 'Too Pretty to Hit', value: 4 }] });
    assert.doesNotMatch(r2.breakdown, /Too Pretty/);
    assert.match(r2.breakdown, /mod\. \+4/);
  });
  await test('the player cannot defend for the NPC; the player sees the attack', async () => {
    await rejects(p1.send('attack/defend', { attackId: atkId }), /Only the target/);
    await settle();
    assert.ok(p1.state.attacks.list.some((a) => a.id === atkId));
    assert.equal(p1.state.attacks.turn, undefined);
  });
  await test('GM defends (dodge) then soaks: damage applied to the NPC', async () => {
    const before = gm.state.actors[npcId].condition.physical + gm.state.actors[npcId].condition.stun;
    const d = await gm.send('attack/defend', { attackId: atkId, options: ['dodge'] });
    assert.ok(['missed', 'soak', 'done'].includes(d.attack.status));
    if (d.attack.status === 'soak') {
      assert.equal(d.attack.modifiedDv, 7 + d.attack.net);
      const s = await gm.send('attack/soak', { attackId: atkId });
      assert.equal(s.attack.status, 'done');
      assert.match(s.roll.breakdown, /armor \d+ \+ AP −5|armor 0/);
      await settle();
      const after = gm.state.actors[npcId].condition.physical + gm.state.actors[npcId].condition.stun + gm.state.actors[npcId].condition.overflow;
      assert.equal(after - before, s.attack.damage);
    }
  });

  console.log('Special actions');
  await test('Flying Kick is locked for Anthony (player); the GM may use any action', async () => {
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, targetTokenId: npcToken.id, actionId: 'flying-kick' }), /unlocked/);
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, actionId: 'finishing-move' }), /melee/);
  });
  await test('Finishing Move: +2 dice, costs 1 Edge, once per Combat Turn in combat', async () => {
    const edge = gm.state.actors.pc_anthony.edge.current;
    const r = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, targetTokenId: npcToken.id, actionId: 'finishing-move' });
    assert.match(r.breakdown, /Finishing Move \+2/);
    await settle();
    assert.equal(gm.state.actors.pc_anthony.edge.current, edge - 1);
    await gm.send('combat/start', {});
    await gm.send('combat/rollAll', {});
    await settle();
    await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, targetTokenId: npcToken.id, actionId: 'finishing-move' });
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, targetTokenId: npcToken.id, actionId: 'finishing-move' }), /once per Combat Turn/);
    await settle();
    const entry = gm.state.combat.entries.find((e) => e.actorId === 'pc_anthony')!;
    assert.ok(entry.adjust! <= -10, 'initiative paid');
    // Action counter: the melee special action is one Complex attack action, its initiative cost an interrupt line.
    const complex = (entry.spent || []).filter((a) => a.type === 'complex');
    assert.equal(complex.length, 1, 'one Complex Action counted');
    assert.ok(complex[0].attack && complex[0].auto, 'counted as an automatic attack action');
    assert.ok((entry.spent || []).some((a) => a.type === 'interrupt' && a.cost === 10), 'initiative cost listed');
    await gm.send('combat/end', {});
  });

  console.log('Grenades');
  await test('frag grenade at a point: scatter, blast marker, a soak for each token caught', async () => {
    const r = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: FRAG, point: { x: npcToken.x, y: npcToken.y + 1 }, label: 'Attack — Grenade: Fragmentation' });
    assert.ok(r.blastId, 'blast created');
    await settle();
    const b = gm.state.attacks.blasts.find((x) => x.id === r.blastId)!;
    assert.equal(b.falloff, 1);
    assert.equal(b.reach, 17);
    for (const h of b.hits) {
      const a = gm.state.attacks.list.find((x) => x.id === h.attackId)!;
      assert.equal(a.status, 'soak');
      assert.equal(a.kind, 'blast');
      assert.equal(a.dv, h.dv);
    }
    assert.ok(!gm.state.actors.pc_anthony.weapons.some((w) => w.id === FRAG), 'last grenade used');
    assert.ok(p1.state.attacks.blasts.some((x) => x.id === r.blastId), 'player sees the blast');
    await gm.send('attack/clear', { all: true });
    await settle();
    assert.equal(gm.state.attacks.blasts.length, 0);
  });
  await test('gas grenade: a toxin resistance for each token caught, effects on the sheet, the cloud stays', async () => {
    const jane = gm.state.actors.pc_jane;
    const gas = jane.weapons.find((w) => w.name === 'Grenade: Gas')!;
    await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_jane', x: npcToken.x - 2, y: npcToken.y + 2 } });
    const r = await gm.send('attack/roll', { actorId: 'pc_jane', weaponId: gas.id, skillId: gas.skill, toxinId: 'neurostun8', point: { x: npcToken.x, y: npcToken.y } });
    await settle();
    const b = gm.state.attacks.blasts.find((x) => x.id === r.blastId)!;
    assert.equal(b.effect, 'gas');
    assert.equal(b.toxinId, 'neurostun8');
    assert.equal(b.dv, null, 'no blast damage: the toxin replaces it');
    assert.ok(b.until, 'expiry set');
    assert.ok(b.hits.length > 0, 'Jane, 3 m away, is in the 10 m cloud');
    for (const h of b.hits) {
      const a = gm.state.attacks.list.find((x) => x.id === h.attackId)!;
      assert.equal(a.kind, 'toxin');
      assert.equal(a.dv, 15);
      const res = await gm.send('attack/soak', { attackId: a.id });
      assert.equal(res.attack.status, 'done');
      assert.match(res.roll.breakdown, /CON|BOD/);
      await settle();
      const victim = gm.state.actors[a.targetId];
      if (res.attack.left > 0) assert.ok((victim.afflictions || []).some((x) => x.kind === 'disoriented'), 'disoriented');
    }
    // Clean up for the next tests: effects ended, stun healed, cloud gone.
    for (const h of b.hits) {
      for (const x of gm.state.actors[h.actorId].afflictions || []) await gm.send('attack/removeAffliction', { actorId: h.actorId, afflictionId: x.id });
      await gm.send('actor/update', { actorId: h.actorId, patch: { condition: { ...gm.state.actors[h.actorId].condition, stun: 0 } } }).catch(() => {});
    }
    await gm.send('attack/clear', { all: true });
    await settle();
  });
  await test('gas grenade holds its gas: loaded from toxin doses, split stacks, the player cannot swap it at the throw', async () => {
    assert.equal(heldToxin({ name: 'Grenade: Gas' }), null);
    assert.equal(heldToxin({ name: 'Grenade: Gas', toxinId: 'seven7' }), 'seven7');
    assert.equal(heldToxin({ name: 'Grenade: Gas', notes: 'Neuro-Stun IX' }), 'neurostun9');
    assert.equal(toxinOfGear({ name: 'Gaz lacrymogène incapacitant', catalogId: TOXIN_BY_ID.cs.catalogId }), 'cs');
    assert.equal(toxinOfGear({ name: 'Grenade: Gas' }), null, 'a gas grenade is not a dose');
    const GAS_CAT = '06798b15-40bb-4464-b6a8-a01466ee9b9e';
    const stacks = () => gm.state.actors.pc_anthony.weapons.filter((w) => w.catalogId === GAS_CAT);
    await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'gear', item: { name: 'Grenade: Gas', catalogId: GAS_CAT, qty: 3 } });
    await settle();
    assert.equal(stacks().length, 1);
    const stack = stacks()[0];
    assert.equal(stack.qty, 3);
    assert.equal(heldToxin(stack), null, 'bought without a gas: CS at the throw');
    await assert.rejects(p1.send('weapon/loadGas', { actorId: 'pc_anthony', weaponId: stack.id, toxinId: 'neurostun8', count: 1 }), /Neuro-Stun|dose/);
    await assert.rejects(p1.send('actor/updateItem', { actorId: 'pc_anthony', list: 'weapons', itemId: stack.id, patch: { toxinId: 'neurostun8' } }));
    await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'gear', item: { name: 'Neuro-Stun VIII', catalogId: TOXIN_BY_ID.neurostun8.catalogId, category: 'Toxins', qty: 2 } });
    await settle();
    const res = await p1.send('weapon/loadGas', { actorId: 'pc_anthony', weaponId: stack.id, toxinId: 'neurostun8', count: 1 });
    assert.equal(res.doses, 1);
    await settle();
    assert.equal(stacks().length, 2, 'one grenade split off');
    const neuro = stacks().find((w) => w.toxinId === 'neurostun8')!;
    assert.equal(neuro.qty, 1);
    assert.equal(stacks().find((w) => w.id === stack.id)!.qty, 2);
    assert.equal(gm.state.actors.pc_anthony.gear.find((g) => g.catalogId === TOXIN_BY_ID.neurostun8.catalogId)!.qty, 1, 'one dose used');
    // More gas grenades join the CS stack, not the Neuro-Stun one.
    await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'gear', item: { name: 'Grenade: Gas', catalogId: GAS_CAT, qty: 1 } });
    await settle();
    assert.equal(stacks().find((w) => w.id === stack.id)!.qty, 3);
    assert.equal(stacks().find((w) => w.id === neuro.id)!.qty, 1);
    // The player throws the Neuro-Stun grenade asking for Pepper Punch: the grenade's gas wins.
    const r = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: neuro.id, skillId: neuro.skill, toxinId: 'pepper', point: { x: npcToken.x, y: npcToken.y } });
    await settle();
    assert.equal(gm.state.attacks.blasts.find((x) => x.id === r.blastId)!.toxinId, 'neurostun8');
    // The GM loads for free.
    await gm.send('weapon/loadGas', { actorId: 'pc_anthony', weaponId: stack.id, toxinId: 'seven7' });
    await settle();
    assert.equal(stacks().find((w) => w.id === stack.id)!.toxinId, 'seven7');
    await gm.send('attack/clear', { all: true });
    await settle();
  });
  await test('weather: the environment line replaces the range line in the attack pool', async () => {
    await gm.send('maps/update', { mapId, patch: { weather: { visibility: 3 } } });
    const colt = gm.state.actors.pc_anthony.weapons.find((w) => w.id === COLT)!;
    await gm.send('weapon/reload', { actorId: 'pc_anthony', weaponId: COLT, free: true }).catch(() => {});
    try {
      const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: colt.id, skillId: 'pistols', targetTokenId: npcToken.id });
      assert.match(r.breakdown, /env\. \(range, visibility\) −6/);
    } finally {
      await gm.send('maps/update', { mapId, patch: { weather: { visibility: 0 } } });
    }
    await settle();
    assert.equal(gm.state.maps[mapId].weather, undefined);
    await gm.send('attack/clear', { all: true });
  });
  await test('weapon pickers list the thrown weapons of the gear catalog, with their weapon stats', () => {
    const gear = JSON.parse(readFileSync(new URL('../data/catalog/gear.json', import.meta.url), 'utf8'));
    const thrown = thrownWeaponEntries<{ name: string; stats?: object }>(gear);
    const molo = thrown.find((e) => e.name === 'Grenade: Molotov Cocktail')!;
    assert.equal((molo.stats as WeaponLike).damage, '8P (-4/m)');
    assert.ok(thrown.every((e) => e.fromGear && (e.stats as WeaponLike).skill === 'throwing_weapons'));
    assert.ok(!thrown.some((e) => /^minigrenade/i.test(e.name)), 'launcher rounds are not thrown');
  });
  await test('a Molotov added as gear becomes a throwable weapon (qty), thrown like a grenade', async () => {
    await gm.send('actor/addItem', { actorId: npcId, list: 'gear', item: { name: 'Cocktails Molotov', catalogId: '3b0f2e22-827d-448e-95df-be872963bc23', qty: 2 } });
    await settle();
    const npc = gm.state.actors[npcId];
    assert.ok(!(npc.gear || []).some((g) => /molotov/i.test(g.name)), 'no longer in gear');
    const molo = npc.weapons.find((w) => /molotov/i.test(w.name));
    assert.ok(molo, 'in weapons');
    assert.equal(molo.qty, 2);
    assert.equal(molo.skill, 'throwing_weapons');
    await gm.send('actor/addItem', { actorId: npcId, list: 'gear', item: { name: 'Grenade: Molotov Cocktail', qty: 1 } });
    await settle();
    assert.equal(gm.state.actors[npcId].weapons.find((w) => w.id === molo.id)!.qty, 3, 'same weapon: quantity grows');
    const r = await gm.send('attack/roll', { actorId: npcId, weaponId: molo.id, skillId: 'throwing_weapons', modifier: 8, point: { x: npcToken.x - 3, y: npcToken.y } });
    assert.ok(r.blastId);
    await settle();
    const b = gm.state.attacks.blasts.find((x) => x.id === r.blastId)!;
    assert.equal(b.dv, 8);
    assert.equal(b.falloff, 4);
    assert.equal(gm.state.actors[npcId].weapons.find((w) => w.id === molo.id)!.qty, 2, 'one thrown');
    await gm.send('attack/clear', { all: true });
    await settle();
  });
  await test('grenade launcher without a minigrenade profile: the catalog round chosen gives the blast, a round is used', async () => {
    const alpha = gm.state.actors.pc_anthony.weapons.find((w) => /Alpha Grenade Launcher/.test(w.name))!;
    const rounds = launcherRounds(gm.state.actors.pc_anthony, alpha);
    assert.ok(rounds.length && rounds.every((r) => !r.sheet), 'catalog rounds offered');
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: alpha.id, skillId: alpha.skill, point: { x: npcToken.x, y: npcToken.y } }), /minigrenade/);
    const he = rounds.find((r) => /High Explosive/.test(r.w.name!))!;
    const before = gm.state.actors.pc_anthony.weapons.find((w) => w.id === alpha.id)!.ammoLoaded;
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: alpha.id, skillId: alpha.skill, profileId: he.id, point: { x: npcToken.x, y: npcToken.y } });
    await settle();
    const b = gm.state.attacks.blasts.find((x) => x.id === r.blastId)!;
    assert.equal(b.dv, 16);
    assert.equal(b.falloff, 2);
    assert.equal(b.reach, 7);
    assert.equal(gm.state.actors.pc_anthony.weapons.find((w) => w.id === alpha.id)!.ammoLoaded, before! - 1);
  });
  await test('launcher rounds: the sheet profiles first, the loaded minigrenade before them; the sheet profile is the default', async () => {
    const chris = gm.state.actors.pc_christopher;
    const mgl = chris.weapons.find((w) => /MGL/.test(w.name))!;
    const names = launcherRounds(chris, mgl).map((r) => r.w.name);
    assert.deepEqual(names.slice(0, 2), ['Minigrenade: High Explosive', 'Minigrenade: Gas']);
    assert.equal(names.filter((n) => n === 'Minigrenade: High Explosive').length, 1, 'catalog duplicate of a sheet profile dropped');
    const loaded = launcherRounds(chris, { ...mgl, ammoKind: { name: 'Minigrenade: Smoke', catalogId: 'b6381691-1a96-4299-b9df-129ffee64c45' } });
    assert.equal(loaded[0].w.name, 'Minigrenade: Smoke');
    assert.ok(loaded[0].loaded);
    await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_christopher', x: 5, y: 12 } });
    const r = await gm.send('attack/roll', { actorId: 'pc_christopher', weaponId: mgl.id, skillId: mgl.skill, point: { x: npcToken.x, y: npcToken.y } });
    assert.equal(r.blast.dv, 16, 'sheet HE profile used by default');
    await gm.send('attack/clear', { all: true });
    await settle();
  });
  console.log('Cover (SR5 p. 189-190) and blind fire (p. 178)');
  const paint = (cells: Array<[number, number]>, ch: string) => gm.send('maps/paint', { mapId, cells: cells.map(([x, y]) => ({ x, y, ch })) });
  const crates: Array<[number, number]> = [[npcToken.x - 1, npcToken.y - 1], [npcToken.x - 1, npcToken.y], [npcToken.x - 1, npcToken.y + 1]];
  const wall: Array<[number, number]> = Array.from({ length: 18 }, (_, i) => [10, i + 1] as [number, number]);
  const coltAttack = async (by: typeof gm, extra: Record<string, unknown> = {}) => {
    for (let i = 0; i < 20; i++) {
      await gm.send('weapon/reload', { actorId: 'pc_anthony', weaponId: COLT, free: true }).catch(() => {});
      const r = await by.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: npcToken.id, ...extra });
      if (r.attackId && r.hits > 0) return r;
      await gm.send('attack/clear', { all: true });
    }
    throw new Error('no hit in 20 tries');
  };
  await test('atk.cover: open ground = none; crates next to the target = good cover, the GM’s auto defense counts it once the target took cover', async () => {
    const open = await coltAttack(p1);
    await settle();
    assert.deepEqual(gm.state.attacks.list.find((a) => a.id === open.attackId)!.cover, { level: 'none', los: true, obscured: 0, reason: 'clear' });
    await gm.send('attack/clear', { all: true });
    await paint(crates, 'c');
    try {
      const r = await coltAttack(p1);
      await settle();
      const a = gm.state.attacks.list.find((x) => x.id === r.attackId)!;
      assert.equal(a.cover?.level, 'good');
      assert.equal(a.cover?.los, true);
      assert.ok(p1.state.attacks.list.find((x) => x.id === r.attackId)?.cover, 'sent to the players too');
      // GM auto defense: the cover counts only once the target took cover (token status « à couvert »).
      const auto = async () => {
        const x = await coltAttack(gm);
        const res = await gm.send('attack/auto', { attackId: x.attackId });
        await settle();
        return (gm.state.log as Array<{ id: string; roll?: { breakdown?: string } }>).find((e) => e.id === res.attack.defenseLogId)?.roll?.breakdown || '';
      };
      await gm.send('attack/clear', { all: true });
      assert.doesNotMatch(await auto(), /Good cover/);
      await gm.send('maps/updateToken', { mapId, tokenId: npcToken.id, patch: { status: ['à couvert'] } });
      assert.match(await auto(), /Good cover \+4/);
    } finally {
      await gm.send('maps/updateToken', { mapId, tokenId: npcToken.id, patch: { status: [] } });
      await paint(crates, '.');
      await gm.send('attack/clear', { all: true });
    }
  });
  await test('GM shooting through a wall: blind fire −6 in daylight, not stacked with darkness', async () => {
    await paint(wall, '#');
    try {
      const r = await coltAttack(gm);
      assert.match(r.breakdown, /blind fire\)? −6/);
      await settle();
      assert.equal(gm.state.attacks.list.find((a) => a.id === r.attackId)!.cover?.los, false);
      await gm.send('attack/clear', { all: true });
      await gm.send('maps/update', { mapId, patch: { lighting: 'dark' } });
      const d = await coltAttack(gm);
      assert.match(d.breakdown, /blind fire\)? −6/);
      assert.doesNotMatch(d.breakdown, /−10/);
    } finally {
      await gm.send('maps/update', { mapId, patch: { lighting: 'bright' } });
      await paint(wall, '.');
      await gm.send('attack/clear', { all: true });
    }
  });
  await test('a tie against a target in cover: the shot hits the cover (log note)', async () => {
    let tied = false;
    for (let i = 0; i < 80 && !tied; i++) {
      const r = await coltAttack(gm, { modifier: -6 });
      const d = await gm.send('attack/defend', { attackId: r.attackId, situations: ['cover-good'], modifier: -2 });
      tied = d.attack.net === 0;
      await gm.send('attack/clear', { all: true });
    }
    assert.ok(tied, 'a tie in 80 tries');
    await settle();
    assert.ok((gm.state.log as Array<{ i18n?: { key: string } }>).some((e) => /hits the cover of \{target\}/.test(e.i18n?.key || '')), 'barrier note logged');
  });

  console.log('Called shots, knockdown, grapples (SR5 p. 194-196, Run & Gun p. 119-120)');
  const dice = (...rolls: number[][]) => gm.send('attack/testDice', { rolls });
  const ALL6 = [6];
  const ALL1 = [1];
  const MAINS = 'fvtt_Dtk9ui4OSmwXXnJw';
  const logKeys = () => (gm.state.log as Array<{ i18n?: { key: string } }>).map((e) => e.i18n?.key || '');
  /** A fresh Cleaner (STR 3, BOD 4, REA 5: Physical limit 5; armor vest 9; a ready Fichetti) next to Anthony. */
  const dummy = async (x: number, y: number) => {
    const r = await gm.send('bestiary/spawn', { templateId: 'tpl_agc_cleaner', mapId, x, y });
    const id = Array.isArray(r) ? r[0] : r.actorIds?.[0];
    await settle();
    return { id: id as string, token: gm.state.maps[mapId].tokens.find((t) => t.actorId === id)! };
  };
  await test('no dice left: the defense and the soak are automatic failures (0 hits), the attack goes on to the damage', async () => {
    const d = await dummy(24, 18);
    await dice(ALL6);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id });
    const def = await gm.send('attack/defend', { attackId: r.attackId, modifier: -30 });
    assert.equal(def.roll.pool, 0);
    assert.equal(def.roll.hits, 0);
    assert.equal(def.attack.status, 'soak');
    assert.equal(def.attack.net, def.attack.hits, 'every hit is a net hit');
    const s = await gm.send('attack/soak', { attackId: r.attackId, modifier: -30 });
    assert.equal(s.roll.pool, 0);
    assert.equal(s.attack.status, 'done');
    assert.equal(s.attack.damage, def.attack.modifiedDv, 'nothing resisted');
    await gm.send('attack/clear', { all: true });
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, modifier: -30 }), /zero|failure/i);
  });
  const statusOf = (tokenId: string) => gm.state.maps[mapId].tokens.find((t) => t.id === tokenId)?.status || [];
  const reloadColt = () => gm.send('weapon/reload', { actorId: 'pc_anthony', weaponId: COLT, free: true }).catch(() => {});

  await test('strikes (Run & Gun p. 22): pistol whip with the Colt (Clubs, (STR+1)P, no round), pommel strike, none for bare hands', async () => {
    const d = await dummy(8, 8);
    await reloadColt();
    await settle();
    const ammo = () => { const w = gm.state.actors.pc_anthony.weapons.find((x) => x.id === COLT)!; return JSON.stringify([w.ammoLoaded, w.ammoLeft, w.ammoSlots]); };
    const before = ammo();
    await dice(ALL6);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT + '~strike', targetTokenId: d.token.id });
    await settle();
    const a = gm.state.attacks.list.find((x) => x.id === r.attackId)!;
    assert.deepEqual([a.kind, a.type, a.dv], ['melee', 'P', 7], 'STR 6 + 1, Physical');
    assert.match(String(a.weaponName?.en || a.weaponName), /Pistol whip/);
    assert.equal(ammo(), before, 'no round fired');
    await dice(ALL6);
    const p = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI + '~strike', targetTokenId: d.token.id });
    await settle();
    const pa = gm.state.attacks.list.find((x) => x.id === p.attackId)!;
    assert.deepEqual([pa.kind, pa.type, pa.dv], ['melee', 'S', 7], 'pommel: (STR+1)S');
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS + '~strike', targetTokenId: d.token.id }), /Weapon not found/);
  });

  await test('hand razors in a cyberforearm attack with its Agility and hit with its Strength (SR5 p. 456)', async () => {
    const cyber = JSON.parse(readFileSync(new URL('../data/catalog/cyberware.json', import.meta.url), 'utf8')) as Array<{ id: string; name: string }>;
    const ref = (name: string) => cyber.find((x) => x.name === name)!.id;
    const d = await dummy(8, 8);
    const augsOf = () => gm.state.actors.pc_anthony.augmentations || [];
    const before = new Set(augsOf().map((a) => a.id));
    await gm.send('shop/give', { actorId: 'pc_anthony', ref: ref('Obvious Lower Arm') });
    await settle();
    const arm = augsOf().find((a) => !before.has(a.id))!;
    await gm.send('shop/give', { actorId: 'pc_anthony', items: [
      { ref: ref('Enhanced Agility'), rating: 3, target: { itemId: arm.id } },
      { ref: ref('Enhanced Strength'), rating: 2, target: { itemId: arm.id } },
      { ref: ref('Hand Razors'), target: { itemId: arm.id } },
    ] });
    await settle();
    const razors = gm.state.actors.pc_anthony.weapons.find((w) => w.augId && augsOf().find((a) => a.id === w.augId)?.parentId === arm.id)!;
    assert.ok(razors, 'the hand razors weapon');
    try {
      await dice(ALL6);
      const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: razors.id, targetTokenId: d.token.id });
      assert.match(r.breakdown, /AGI 6 \(Obvious Lower Arm\)/, 'limb Agility 3 + 3 (body: 5)');
      await settle();
      const a = gm.state.attacks.list.find((x) => x.id === r.attackId)!;
      assert.equal(a.dv, 6, 'limb Strength 3 + 2, + 1 (body: 6 + 1)');
    } finally {
      for (const a of augsOf().filter((x) => !before.has(x.id)).reverse()) await gm.send('actor/removeItem', { actorId: 'pc_anthony', list: 'augmentations', itemId: a.id }).catch(() => {});
      await settle();
    }
    assert.ok(!gm.state.actors.pc_anthony.weapons.some((w) => w.id === razors.id), 'cleaned up');
  });

  await test('Vitals: −4 dice, +2 DV; Harder Knock needs a Stun weapon, Knock Down a melee weapon', async () => {
    const d = await dummy(8, 8);
    await reloadColt();
    await dice(ALL6);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'vitals' });
    assert.match(r.breakdown, /Vitals −4/);
    await settle();
    assert.equal(gm.state.attacks.list.find((a) => a.id === r.attackId)!.dv, 9);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'harder-knock' }), /Stun weapon/);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'knock-down' }), /melee/);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'vitals', actionId: 'called-shot' }), /One called shot/);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'axle' }), /vehicle target/);
    // Harder Knock with bare hands ((STR)S): Physical.
    await dice(ALL6);
    const h = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, calledShot: 'harder-knock' });
    await settle();
    const ha = gm.state.attacks.list.find((a) => a.id === h.attackId)!;
    assert.equal(ha.type, 'P');
    assert.equal(ha.dv, 6);
    await gm.send('attack/clear', { all: true });
  });
  await test('knockdown after damage: more boxes than the Physical limit → the token is prone (SR5 p. 194)', async () => {
    const d = await dummy(8, 10);
    await reloadColt();
    await dice(ALL6, ALL1, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id });
    await gm.send('attack/defend', { attackId: r.attackId });
    const s = await gm.send('attack/soak', { attackId: r.attackId });
    assert.ok(s.attack.damage > 5, `${s.attack.damage} boxes`);
    assert.equal(s.attack.knockdown, true);
    await settle();
    assert.ok(statusOf(d.token.id).includes('à terre'), 'prone');
    assert.ok(logKeys().some((k) => /knocked down by the hit/.test(k)));
    await gm.send('attack/clear', { all: true });
  });
  await test('Knock Down: STR + net hits beat the Physical limit → prone, no damage; a critical glitch drops the attacker', async () => {
    const d = await dummy(8, 12);
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, calledShot: 'knock-down' });
    const res = await gm.send('attack/defend', { attackId: r.attackId });
    assert.equal(res.attack.status, 'done');
    assert.equal(res.attack.knockdown, true);
    await settle();
    assert.ok(statusOf(d.token.id).includes('à terre'));
    assert.equal(gm.state.actors[d.id].condition.physical, 0, 'no damage');
    const anthonyTok = gm.state.maps[mapId].tokens.find((t) => t.actorId === 'pc_anthony' && !t.vehicleId)!;
    await gm.send('maps/updateToken', { mapId, tokenId: d.token.id, patch: { status: [] } });
    await dice(ALL1);
    const g = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, calledShot: 'knock-down' });
    assert.ok(g.critGlitch, 'all ones: critical glitch');
    await settle();
    assert.ok(statusOf(anthonyTok.id).includes('à terre'), 'the attacker falls');
    assert.ok(!statusOf(d.token.id).includes('à terre'), 'the target stays up');
    await gm.send('maps/updateToken', { mapId, tokenId: anthonyTok.id, patch: { status: [] } });
    await gm.send('attack/clear', { all: true });
  });
  await test('Dirty Trick: −4 dice on the target’s next action only (not its defense), then gone', async () => {
    const d = await dummy(8, 14);
    await reloadColt();
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'dirty-trick' });
    const res = await gm.send('attack/defend', { attackId: r.attackId });
    assert.equal(res.attack.status, 'done');
    await settle();
    assert.ok((gm.state.actors[d.id].afflictions || []).some((a) => a.kind === 'dirtyTrick' && a.nextAction));
    const roll = await gm.send('dice/roll', { actorId: d.id, skillId: 'pistols', label: 'Pistols' });
    assert.ok((roll.mods || []).some((m: { id: string; value: number; state: string }) => /^afflictions:/.test(m.id) && m.value === -4 && m.state === 'applied'), 'the −4 applies');
    await settle();
    assert.ok(!(gm.state.actors[d.id].afflictions || []).some((a) => a.kind === 'dirtyTrick'), 'used up');
    await gm.send('attack/clear', { all: true });
  });
  await test('Blast Out of Hands: no damage, the target’s ready gun is no longer ready', async () => {
    const d = await dummy(8, 16);
    await reloadColt();
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'blast-out' });
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    const gun = gm.state.actors[d.id].weapons.find((w) => /Fichetti/.test(w.name))!;
    assert.equal(gun.equipped, false);
    assert.equal(gm.state.actors[d.id].condition.physical, 0);
    await gm.send('attack/clear', { all: true });
  });
  await test('Splitting the Damage: half Physical, half Stun (odd box to Stun)', async () => {
    const d = await dummy(10, 8);
    await reloadColt();
    await dice(ALL6, ALL1, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'split-damage' });
    await gm.send('attack/defend', { attackId: r.attackId });
    const s = await gm.send('attack/soak', { attackId: r.attackId });
    const n = s.attack.damage;
    assert.deepEqual(s.attack.split, { P: Math.floor(n / 2), S: n - Math.floor(n / 2) });
    await settle();
    assert.equal(gm.state.actors[d.id].condition.physical, Math.floor(n / 2));
    assert.equal(gm.state.actors[d.id].condition.stun, n - Math.floor(n / 2));
    await gm.send('attack/clear', { all: true });
  });
  await test('the GM’s called shot list; Trick Shot out of combat only, no target', async () => {
    const d = await dummy(10, 10);
    await gm.send('attack/settings', { calledShots: ['vitals', 'trick-shot'] });
    await settle();
    assert.deepEqual(p1.state.attacks.calledShots, ['vitals', 'trick-shot']);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'dirty-trick' }), /does not allow/);
    await gm.send('attack/settings', { calledShots: null });
    await reloadColt();
    await dice(ALL6);
    const t = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', calledShot: 'trick-shot' });
    assert.equal(t.attackId, undefined);
    await settle();
    assert.ok(logKeys().some((k) => /^Trick shot/.test(k)));
    await gm.send('combat/start', {});
    await gm.send('combat/rollAll', {});
    await settle();
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', calledShot: 'trick-shot' }), /out of combat/);
    // In combat: calling the shot is a Free Action; Shake Up costs the target 5 Initiative on a hit.
    await reloadColt();
    await dice(ALL6, ALL1);
    const before = gm.state.combat.entries.find((e) => e.actorId === d.id)!.score;
    const r = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'shake-up' });
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    const entry = gm.state.combat.entries.find((e) => e.actorId === 'pc_anthony')!;
    assert.ok((entry.spent || []).some((a) => a.type === 'free' && a.actionId === 'call-shot'), 'Free Action counted');
    assert.equal(gm.state.combat.entries.find((e) => e.actorId === d.id)!.score, before - 5);
    await gm.send('combat/end', {});
    await gm.send('attack/clear', { all: true });
  });
  await test('Subduing: a hold (« entravé »), counts as prone, the held player cannot move, tighten, hurt, escape', async () => {
    const d = await dummy(6, 5);
    const attrs = gm.state.actors[d.id].attributes;
    await gm.send('actor/update', { actorId: d.id, patch: { attributes: { ...attrs, STR: 12 } } });
    // The Cleaner (STR 12) subdues Anthony (Physical limit 8): one hit, no defense hit.
    await dice([5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], [2]);
    const mains = gm.state.actors[d.id].weapons.find((w) => w.kind === 'melee')!;
    const anthonyTok = gm.state.maps[mapId].tokens.find((t) => t.actorId === 'pc_anthony' && !t.vehicleId)!;
    const r = await gm.send('attack/roll', { actorId: d.id, weaponId: mains.id, skillId: 'unarmed_combat', targetTokenId: anthonyTok.id, actionId: 'subduing' });
    assert.equal(r.hits, 1);
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    const hold = holdOn(gm.state.attacks.holds, 'pc_anthony')!;
    assert.ok(hold, 'hold created');
    assert.equal(hold.kind, 'subdue');
    assert.equal(hold.net, 1);
    assert.ok(statusOf(anthonyTok.id).includes('entravé'));
    assert.ok(p1.state.attacks.holds?.some((h) => h.id === hold.id), 'the player sees the hold');
    await rejects(p1.send('maps/moveToken', { mapId, tokenId: anthonyTok.id, x: anthonyTok.x, y: anthonyTok.y + 1 }), /held/);
    // Tighten: Superior Position +2, the net hits add to the hold.
    await dice([5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], [2]);
    const t2 = await gm.send('attack/roll', { actorId: d.id, weaponId: mains.id, skillId: 'unarmed_combat', targetTokenId: anthonyTok.id, actionId: 'subduing' });
    assert.match(t2.breakdown, /Superior Position \+2/);
    await gm.send('attack/defend', { attackId: t2.attackId });
    await settle();
    assert.equal(holdOn(gm.state.attacks.holds, 'pc_anthony')!.net, 2);
    // Another attack on the subdued Anthony: the GM's auto defense ticks « Defender prone ».
    await reloadColt();
    const fich = gm.state.actors[d.id].weapons.find((w) => /Fichetti/.test(w.name))!;
    await gm.send('weapon/reload', { actorId: d.id, weaponId: fich.id, free: true }).catch(() => {});
    await dice(ALL6, ALL6, ALL6);
    const shot = await gm.send('attack/roll', { actorId: d.id, weaponId: fich.id, skillId: 'pistols', targetTokenId: anthonyTok.id });
    const auto = await gm.send('attack/auto', { attackId: shot.attackId });
    await settle();
    const defLog = (gm.state.log as Array<{ id: string; roll?: { breakdown?: string } }>).find((e) => e.id === auto.attack.defenseLogId);
    assert.match(defLog?.roll?.breakdown || '', /Defender prone −2/);
    await gm.send('actor/update', { actorId: 'pc_anthony', patch: { condition: { ...gm.state.actors.pc_anthony.condition, physical: 0, stun: 0, overflow: 0 } } });
    // Hurt: Stun DV = STR, armor applies, a soak attack.
    await rejects(p1.send('attack/grapple', { holdId: hold.id, op: 'damage' }), /holder/);
    const dmg = await gm.send('attack/grapple', { holdId: hold.id, op: 'damage' });
    await settle();
    const da = gm.state.attacks.list.find((a) => a.id === dmg.attackId)!;
    assert.equal(da.status, 'soak');
    assert.equal(da.dv, 12);
    assert.equal(da.type, 'S');
    await gm.send('attack/cancel', { attackId: da.id });
    // Escape: Unarmed Combat + STR [Physical], threshold 2.
    await dice([2]);
    const fail = await p1.send('attack/roll', { actorId: 'pc_anthony', skillId: 'unarmed_combat', attr: 'STR', actionId: 'escape', label: 'Escape' });
    assert.equal(fail.escaped, false);
    await dice(ALL6);
    const ok = await p1.send('attack/roll', { actorId: 'pc_anthony', skillId: 'unarmed_combat', attr: 'STR', actionId: 'escape', label: 'Escape' });
    assert.equal(ok.escaped, true);
    await settle();
    assert.equal(holdOn(gm.state.attacks.holds, 'pc_anthony'), null);
    assert.ok(!statusOf(anthonyTok.id).includes('entravé'));
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', skillId: 'unarmed_combat', attr: 'STR', actionId: 'escape', label: 'Escape' }), /not held/);
    await gm.send('attack/clear', { all: true });
  });
  await test('Clinch: a clinch hold, Superior Position on the next melee attack; let go', async () => {
    const d = await dummy(4, 5);
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', attr: 'AGI', skillId: 'gymnastics', actionId: 'clinch', targetTokenId: d.token.id, label: 'Clinch' });
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    const hold = holdBy(gm.state.attacks.holds, 'pc_anthony', d.id)!;
    assert.equal(hold?.kind, 'clinch');
    await dice(ALL6);
    const hit = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id });
    assert.match(hit.breakdown, /Superior Position \+2/);
    await rejects(gm.send('attack/grapple', { holdId: hold.id, op: 'damage' }), /Subdue/);
    await p1.send('attack/grapple', { holdId: hold.id, op: 'release' });
    await settle();
    assert.equal(holdBy(gm.state.attacks.holds, 'pc_anthony', d.id), null);
    await gm.send('attack/clear', { all: true });
  });
  await test('Stand Up clears prone (an unwounded character: no test)', async () => {
    const tok = gm.state.maps[mapId].tokens.find((t) => t.actorId === 'pc_anthony' && !t.vehicleId)!;
    await gm.send('maps/updateToken', { mapId, tokenId: tok.id, patch: { status: ['à terre'] } });
    await gm.send('combat/start', {});
    await gm.send('combat/rollAll', {});
    await settle();
    const entry = gm.state.combat.entries.find((e) => e.actorId === 'pc_anthony')!;
    await p1.send('combat/spend', { entryId: entry.id, actionId: 'stand-up' });
    await settle();
    assert.ok(!statusOf(tok.id).includes('à terre'));
    await gm.send('combat/end', {});
  });

  console.log('Run & Gun called shots, hit locations, Reversal (R&G p. 111-115, 124)');
  const fresh = async () => {
    await gm.send('actor/update', { actorId: 'pc_anthony', patch: { condition: { ...gm.state.actors.pc_anthony.condition, physical: 0, stun: 0, overflow: 0 } } });
    await gm.send('attack/clear', { all: true });
  };
  const atkOf = (id: string) => gm.state.attacks.list.find((a) => a.id === id)!;
  const defenseBreakdown = (attackId: string) => {
    const a = atkOf(attackId);
    return (gm.state.log as Array<{ id: string; roll?: { breakdown?: string } }>).find((e) => e.id === a.defenseLogId)?.roll?.breakdown || '';
  };
  const affl = (id: string, kind: string) => (gm.state.actors[id].afflictions || []).filter((a) => a.kind === kind);
  // Skills and weapons for the tests: Throwing Weapons and Exotic Weapon 4, a bullwhip, a throwing knife.
  await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'skills', item: { id: 'throwing_weapons', rating: 4 } });
  await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'skills', item: { id: 'exotic_weapon', rating: 4 } });
  const WHIP = await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'weapons', item: { name: 'Bullwhip', nameFr: 'Fouet à bétail', kind: 'melee', skill: 'exotic_weapon', damage: '(STR+1)P', accuracy: 6, reach: 2, ap: '+3', equipped: true } });
  const KNIFE = await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'weapons', item: { name: 'Throwing Knife', kind: 'ranged', skill: 'throwing_weapons', damage: '(STR+1)P', accuracy: 'Physical', ap: '-1', equipped: true } });
  await settle();

  await test('Specific Target: the knee’s −8 replaces −4, DV capped at 1, the wanted effect on damage (R&G p. 112-114)', async () => {
    await fresh();
    const d = await dummy(12, 8);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'specific' }), /location/);
    await dice(ALL6, ALL1, ALL1, ALL6);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, calledShot: 'specific', location: 'knee', effects: ['winded'] });
    assert.match(r.breakdown, /Knee −8/);
    assert.doesNotMatch(r.breakdown, /Specific Target −4/);
    const def = await gm.send('attack/defend', { attackId: r.attackId });
    assert.equal(def.attack.modifiedDv, 1, 'net hits add no DV, the knee caps it');
    const s = await gm.send('attack/soak', { attackId: r.attackId });
    assert.equal(s.attack.damage, 1);
    assert.deepEqual(s.attack.hitEffects, ['winded', 'stunned'], 'net 3: two effects, the wanted one first');
    await settle();
    assert.equal(affl(d.id, 'winded').length, 1);
    assert.ok(logKeys().some((k) => /^Hit to the \{location\}/.test(k)));
    // Fully resisted: no effect.
    const d2 = await dummy(12, 10);
    await dice(ALL6, ALL1, ALL6);
    const r2 = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d2.token.id, calledShot: 'specific', location: 'thigh' });
    await gm.send('attack/defend', { attackId: r2.attackId });
    const s2 = await gm.send('attack/soak', { attackId: r2.attackId });
    assert.equal(s2.attack.damage, 0);
    await settle();
    assert.deepEqual(gm.state.actors[d2.id].afflictions || [], []);
  });
  await test('Feint: no damage, the next attack gives the target −net hits on its defense, used once; players need the technique', async () => {
    await fresh();
    const d = await dummy(12, 12);
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, calledShot: 'feint' }), /martial art training/);
    await dice(ALL6, ALL1);
    const f = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, calledShot: 'feint' });
    const fd = await gm.send('attack/defend', { attackId: f.attackId });
    assert.equal(fd.attack.status, 'done');
    await settle();
    assert.equal(gm.state.actors[d.id].condition.physical, 0, 'no damage');
    const opening = gm.state.attacks.openings?.find((o) => o.kind === 'feint' && o.defenderId === d.id);
    assert.equal(opening?.value, -fd.attack.net);
    await dice(ALL6, ALL1);
    const hit = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id });
    await gm.send('attack/defend', { attackId: hit.attackId });
    await settle();
    assert.equal(atkOf(hit.attackId).feint, fd.attack.net);
    assert.match(defenseBreakdown(hit.attackId), new RegExp(`Feint −${fd.attack.net}`));
    assert.ok(!(gm.state.attacks.openings || []).some((o) => o.kind === 'feint'), 'used up');
  });
  await test('Disarm: STR + net hits beat the Physical limit → the gun changes hands, not ready; a miss gives the target +2 back', async () => {
    await fresh();
    const d = await dummy(12, 14);
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, calledShot: 'disarm' });
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    assert.ok(!gm.state.actors[d.id].weapons.some((w) => /Fichetti/.test(w.name)), 'the Cleaner lost its gun');
    const taken = gm.state.actors.pc_anthony.weapons.find((w) => /Fichetti/.test(w.name))!;
    assert.equal(taken?.equipped, false, 'Ready Weapon to use it');
    // A miss: the Cleaner gets +2 with its Fichetti at Anthony.
    const d2 = await dummy(12, 16);
    await dice([6, 2, 2, 2, 2, 2, 2], ALL6);
    const m = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d2.token.id, calledShot: 'disarm' });
    const md = await gm.send('attack/defend', { attackId: m.attackId });
    assert.equal(md.attack.status, 'missed');
    await settle();
    const fich = gm.state.actors[d2.id].weapons.find((w) => /Fichetti/.test(w.name))!;
    await gm.send('weapon/reload', { actorId: d2.id, weaponId: fich.id, free: true }).catch(() => {});
    const anthonyTok = gm.state.maps[mapId].tokens.find((t) => t.actorId === 'pc_anthony' && !t.vehicleId)!;
    const back = await gm.send('attack/roll', { actorId: d2.id, weaponId: fich.id, skillId: 'pistols', targetTokenId: anthonyTok.id });
    assert.match(back.breakdown, /Failed disarm \+2/);
    await gm.send('attack/cancel', { attackId: back.attackId }).catch(() => {});
  });
  await test('Break Weapon: the gun resists as a barrier and loses 1 Accuracy (R&G p. 111, SR5 p. 197)', async () => {
    await fresh();
    const d = await dummy(14, 8);
    const before = Number(gm.state.actors[d.id].weapons.find((w) => /Fichetti/.test(w.name))!.accuracy);
    await dice(ALL6, ALL1, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, calledShot: 'break-weapon' });
    const res = await gm.send('attack/defend', { attackId: r.attackId });
    assert.equal(res.attack.status, 'done');
    await settle();
    assert.equal(Number(gm.state.actors[d.id].weapons.find((w) => /Fichetti/.test(w.name))!.accuracy), before - 1);
    assert.equal(gm.state.actors[d.id].condition.physical, 0, 'the character takes no damage');
  });
  await test('Entanglement: a whip lowers the target’s Agility until it escapes with Escape Artist + AGI', async () => {
    await fresh();
    const d = await dummy(14, 10);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, calledShot: 'entanglement' }), /whip/);
    await dice([6, 2, 2, 2, 2], [2]);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: WHIP, skillId: 'exotic_weapon', targetTokenId: d.token.id, calledShot: 'entanglement' });
    const res = await gm.send('attack/defend', { attackId: r.attackId });
    assert.equal(res.attack.net, 1);
    await settle();
    const hold = holdsOn(gm.state.attacks.holds, d.id).find((h) => h.kind === 'entangle')!;
    assert.ok(hold, 'entangle hold');
    assert.equal(affl(d.id, 'entangled')[0]?.value, -1);
    const roll = await gm.send('dice/roll', { actorId: d.id, skillId: 'pistols', label: 'Pistols' });
    assert.ok((roll.mods || []).some((m: { id: string; value: number; state: string }) => /^afflictions:/.test(m.id) && m.value === -1 && m.state === 'applied'), 'Agility −1 on AGI skills');
    await dice(ALL6);
    const esc = await gm.send('attack/roll', { actorId: d.id, actionId: 'escape', label: 'Escape', holdId: hold.id });
    assert.equal(esc.escaped, true);
    assert.match(esc.breakdown, /Escape Artist|AGI/);
    await settle();
    assert.equal(holdsOn(gm.state.attacks.holds, d.id).length, 0);
    assert.equal(affl(d.id, 'entangled').length, 0, 'Agility back');
  });
  await test('Pin: a throwing knife pins the target (−2 on its defense), ripping free costs a box per net hit', async () => {
    await fresh();
    const d = await dummy(14, 12);
    await dice(ALL6, ALL1, ALL6);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: KNIFE, skillId: 'throwing_weapons', targetTokenId: d.token.id, calledShot: 'pin' });
    const res = await gm.send('attack/defend', { attackId: r.attackId });
    assert.ok(res.attack.modifiedDv > 9, `DV ${res.attack.modifiedDv} beats the armor vest`);
    await gm.send('attack/soak', { attackId: r.attackId });
    await settle();
    const hold = holdsOn(gm.state.attacks.holds, d.id).find((h) => h.kind === 'pin')!;
    assert.ok(hold, 'pinned');
    await dice(ALL6, ALL1);
    const next = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id });
    await gm.send('attack/defend', { attackId: next.attackId });
    await settle();
    assert.match(defenseBreakdown(next.attackId), /Pinned −2/);
    await rejects(p1.send('attack/grapple', { holdId: hold.id, op: 'release' }), /./);
    const physical = gm.state.actors[d.id].condition.physical;
    const rip = await gm.send('attack/grapple', { holdId: hold.id, op: 'rip' });
    assert.equal(rip.damage, hold.net);
    await settle();
    assert.equal(holdsOn(gm.state.attacks.holds, d.id).length, 0);
    assert.ok(gm.state.actors[d.id].condition.physical > physical || gm.state.actors[d.id].condition.overflow > 0, 'damage taken');
  });
  await test('Reversal: the held Anthony turns the subdue hold around; the Cleaner’s Reversal interrupt turns it back', async () => {
    await fresh();
    const d = await dummy(14, 14);
    const attrs = gm.state.actors[d.id].attributes;
    await gm.send('actor/update', { actorId: d.id, patch: { attributes: { ...attrs, STR: 12 } } });
    const anthonyTok = gm.state.maps[mapId].tokens.find((t) => t.actorId === 'pc_anthony' && !t.vehicleId)!;
    const mains = gm.state.actors[d.id].weapons.find((w) => w.kind === 'melee')!;
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, calledShot: 'reversal' }), /holds you/);
    await dice([5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], [2]);
    const sub = await gm.send('attack/roll', { actorId: d.id, weaponId: mains.id, skillId: 'unarmed_combat', targetTokenId: anthonyTok.id, actionId: 'subduing' });
    await gm.send('attack/defend', { attackId: sub.attackId });
    await settle();
    assert.equal(holdBy(gm.state.attacks.holds, d.id, 'pc_anthony')?.kind, 'subdue');
    // Anthony knows Kenjutsu: martial art training for the Reversal called shot.
    await dice(ALL6, ALL1);
    const rev = await p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, calledShot: 'reversal' });
    await gm.send('attack/defend', { attackId: rev.attackId });
    await settle();
    const mine = holdBy(gm.state.attacks.holds, 'pc_anthony', d.id)!;
    assert.equal(mine?.kind, 'subdue', 'the roles are reversed');
    assert.equal(holdBy(gm.state.attacks.holds, d.id, 'pc_anthony'), null);
    assert.ok(statusOf(d.token.id).includes('entravé'));
    assert.ok(!statusOf(anthonyTok.id).includes('entravé'));
    // The Cleaner's interrupt: Unarmed Combat + AGI against a threshold of the hold's net hits (the GM may roll it without the training).
    await dice(ALL6);
    const back = await gm.send('attack/roll', { actorId: d.id, actionId: 'reversal', label: 'Reversal' });
    assert.equal(back.reversed, true);
    await settle();
    assert.equal(holdBy(gm.state.attacks.holds, d.id, 'pc_anthony')?.kind, 'subdue');
    await gm.send('attack/grapple', { holdId: holdBy(gm.state.attacks.holds, d.id, 'pc_anthony')!.id, op: 'release' });
  });
  await test('a technique lowers a called shot’s penalty: Randori (Vitals) +1 (R&G p. 140)', async () => {
    await fresh();
    const d = await dummy(16, 8);
    const judo = await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'martialArts', item: { name: 'Judo' } });
    await gm.send('actor/addSubItem', { actorId: 'pc_anthony', list: 'martialArts', itemId: judo, sub: 'techniques', item: { name: 'Randori (Vitals)' } });
    await settle();
    await reloadColt();
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'vitals' });
    assert.match(r.breakdown, /Vitals −4/);
    assert.match(r.breakdown, /Randori \(Vitals\) \+1/);
  });
  await test('in combat: a jaw hit stuns (−5 Initiative), a thigh hit winds (Complex Actions flagged), a neck hit bleeds (1P per action)', async () => {
    await fresh();
    const jaw = await dummy(16, 10);
    const thigh = await dummy(16, 12);
    const neck = await dummy(16, 14);
    await gm.send('combat/start', {});
    await gm.send('combat/rollAll', {});
    await settle();
    const entry = (id: string) => gm.state.combat.entries.find((e) => e.actorId === id)!;
    // Jaw (−8, DV 2): Stunned, BOD + WIL (2) failed → −5 Initiative.
    const score = entry(jaw.id).score;
    await dice(ALL6, ALL1, ALL1, ALL1);
    const j = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: jaw.token.id, calledShot: 'specific', location: 'jaw' });
    await gm.send('attack/defend', { attackId: j.attackId });
    const js = await gm.send('attack/soak', { attackId: j.attackId });
    assert.deepEqual(js.attack.hitEffects, ['stunned', 'mute']);
    await settle();
    assert.equal(affl(jaw.id, 'mute').length, 1);
    assert.equal(entry(jaw.id).score, score - 5);
    // Thigh (−6, DV 3): Winded → a Complex Action is flagged.
    await reloadColt();
    await dice(ALL6, ALL1, ALL1);
    const t = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: thigh.token.id, calledShot: 'specific', location: 'thigh', effects: ['winded'] });
    await gm.send('attack/defend', { attackId: t.attackId });
    await gm.send('attack/soak', { attackId: t.attackId });
    await settle();
    assert.equal(affl(thigh.id, 'winded').length, 1);
    const spent = await gm.send('combat/spend', { entryId: entry(thigh.id).id, actionId: 'use-skill' });
    assert.equal(spent.over, true);
    await settle();
    const flagged = (gm.state.log as Array<{ i18n?: { key: string; params?: { reason?: { t?: string } } } }>).find((e) => e.i18n?.key === '{name}: {action} ({type}) — {reason}');
    assert.equal(flagged?.i18n?.params?.reason?.t, 'winded: no Complex Action');
    // Neck (−8, DV up to 10): Bleedout → 1P for the next action.
    await dice(ALL6, ALL1, [6, 6, 6, 6, 6, 1, 1, 1], ALL6);
    const n = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: neck.token.id, calledShot: 'specific', location: 'neck', effects: ['bleedout'] });
    await gm.send('attack/defend', { attackId: n.attackId });
    const ns = await gm.send('attack/soak', { attackId: n.attackId });
    assert.deepEqual(ns.attack.hitEffects, ['bleedout', 'stunned']);
    await settle();
    const p = gm.state.actors[neck.id].condition.physical;
    await gm.send('combat/spend', { entryId: entry(neck.id).id, actionId: 'observe' });
    await settle();
    assert.equal(gm.state.actors[neck.id].condition.physical, p + 1);
    assert.ok(logKeys().some((k) => /bleeds out/.test(k)));
    await gm.send('combat/end', {});
    await gm.send('attack/clear', { all: true });
  });

  console.log('Push, Shove, throws, Multiple Attacks, ammo-specific called shots (R&G p. 116-125, SR5 p. 196)');
  const tokOf = (id: string) => gm.state.maps[mapId].tokens.find((t) => t.actorId === id && !t.vehicleId)!;
  const placeAnthony = async (x: number, y: number) => {
    await gm.send('maps/updateToken', { mapId, tokenId: tokOf('pc_anthony').id, patch: { x, y, status: [] } });
    await settle();
  };
  await test('Push: unarmed only, the target goes out of reach; not from a grapple', async () => {
    await fresh();
    await placeAnthony(20, 2);
    const d = await dummy(21, 2);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targetTokenId: d.token.id, actionId: 'push' }), /Unarmed Combat/);
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, actionId: 'push' });
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    assert.equal(tokOf(d.id).x, 22, 'one cell further');
    assert.equal(gm.state.actors[d.id].condition.physical, 0, 'no damage');
    // Clinched: no Push.
    await dice(ALL6, ALL1);
    const c = await gm.send('attack/roll', { actorId: 'pc_anthony', attr: 'AGI', skillId: 'gymnastics', actionId: 'clinch', targetTokenId: d.token.id, label: 'Clinch' });
    await gm.send('attack/defend', { attackId: c.attackId });
    await settle();
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, actionId: 'push' }), /grapple/);
    await gm.send('attack/grapple', { holdId: holdBy(gm.state.attacks.holds, 'pc_anthony', d.id)!.id, op: 'release' });
  });
  await test('Shove: STR + net hits beat the Physical limit → net hits meters back; a miss and the shover falls', async () => {
    await fresh();
    await placeAnthony(20, 5);
    const d = await dummy(21, 5);
    await dice([6, 6, 2, 2, 2, 2, 2, 2, 2, 2, 2], ALL1); // 11 dice: 2 hits
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, actionId: 'shove' });
    const res = await gm.send('attack/defend', { attackId: r.attackId });
    assert.equal(res.attack.net, 2);
    await settle();
    assert.equal(tokOf(d.id).x, 23, 'two meters back');
    await dice([2]); // no hit: missed at once, no defense roll
    await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, actionId: 'shove' });
    await settle();
    assert.ok(statusOf(tokOf('pc_anthony').id).includes('à terre'), 'the shover trips');
    await placeAnthony(20, 5);
  });
  await test('Throw Person: from a clinch, STR + net hits beat the Physical limit → thrown (STR − BOD m at most), prone, DV = net hits', async () => {
    await fresh();
    await placeAnthony(20, 8);
    const d = await dummy(21, 8);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, actionId: 'throw-person' }), /Clinch or Subduing hold/);
    await rejects(p1.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, actionId: 'throw-person' }), /unlocked/);
    await dice(ALL6, ALL1);
    const c = await gm.send('attack/roll', { actorId: 'pc_anthony', attr: 'AGI', skillId: 'gymnastics', actionId: 'clinch', targetTokenId: d.token.id, label: 'Clinch' });
    await gm.send('attack/defend', { attackId: c.attackId });
    await dice(ALL6, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, actionId: 'throw-person' });
    assert.match(r.breakdown, /Superior Position \+2/);
    const res = await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    assert.equal(tokOf(d.id).x, 23, 'STR 6 − BOD 4 = 2 m');
    assert.ok(statusOf(d.token.id).includes('à terre'));
    assert.equal(holdBy(gm.state.attacks.holds, 'pc_anthony', d.id), null, 'thrown out of the clinch');
    const dmg = gm.state.attacks.list.find((a) => a.targetId === d.id && a.status === 'soak')!;
    assert.equal(dmg?.dv, res.attack.net);
  });
  await test('Sacrifice Throw that fails: the thrower ends prone', async () => {
    await fresh();
    await placeAnthony(20, 11);
    const d = await dummy(21, 11);
    await dice(ALL6, ALL1);
    const c = await gm.send('attack/roll', { actorId: 'pc_anthony', attr: 'AGI', skillId: 'gymnastics', actionId: 'clinch', targetTokenId: d.token.id, label: 'Clinch' });
    await gm.send('attack/defend', { attackId: c.attackId });
    await dice([5, 2, 2, 2, 2, 2, 2, 2, 2, 2], ALL6);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targetTokenId: d.token.id, actionId: 'sacrifice-throw' });
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    assert.ok(statusOf(tokOf('pc_anthony').id).includes('à terre'));
    await gm.send('attack/grapple', { holdId: holdBy(gm.state.attacks.holds, 'pc_anthony', d.id)!.id, op: 'release' });
    await placeAnthony(20, 11);
  });
  await test('Multiple Attacks: the pool split between two targets, at most half the skill, no called shot', async () => {
    await fresh();
    await placeAnthony(20, 14);
    const a = await dummy(21, 14);
    const b = await dummy(21, 15);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targets: [a.token.id, b.token.id], calledShot: 'vitals' }), /called shot/);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: MAINS, skillId: 'unarmed_combat', targets: [a.token.id, b.token.id], actionId: 'push' }), /own action/);
    await dice(ALL6, ALL6);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: NODACHI, skillId: 'blades', targets: [a.token.id, b.token.id] });
    assert.equal(r.multi.length, 2);
    assert.deepEqual(r.multi.map((m: { pool: number }) => m.pool), [6, 5], 'Blades 6 + AGI 5 = 11 → 6 / 5');
    assert.match(r.breakdown, /multiple attacks −5/);
    await settle();
    const atks = r.multi.map((m: { attackId: string }) => atkOf(m.attackId));
    assert.deepEqual(atks.map((x: { targetId: string }) => x.targetId), [a.id, b.id]);
    assert.deepEqual(atks.map((x: { multi?: { index: number } }) => x.multi?.index), [0, 1]);
  });
  await test('ammo-specific called shots: Spinner (gel) caps the DV at 2 and plays a Dirty Trick; Finger Popper: Body alone, the gun flies, a marker on the map', async () => {
    await fresh();
    await placeAnthony(20, 17);
    const GEL = await gm.send('actor/addItem', { actorId: 'pc_anthony', list: 'weapons', item: {
      name: 'Gel Pistol', kind: 'ranged', skill: 'pistols', damage: '8S', accuracy: 6, ap: '0', ammo: '15(c)', ammoLoaded: 15, mode: 'SA', equipped: true,
      ammoKind: { name: 'Ammo: Gel Rounds', nameFr: 'Mun. : Cartouches gel' },
    } });
    await settle();
    const d = await dummy(22, 17);
    await rejects(gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'spinner' }), /ammunition/);
    await dice(ALL6, ALL1, ALL1);
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: GEL, skillId: 'pistols', targetTokenId: d.token.id, calledShot: 'spinner' });
    assert.match(r.breakdown, /Spinner −4/);
    const def = await gm.send('attack/defend', { attackId: r.attackId });
    assert.equal(def.attack.modifiedDv, 2, 'DV limit 2');
    await settle();
    assert.equal(affl(d.id, 'dirtyTrick')[0]?.value, -4);
    // Finger Popper: the Fichetti flies (net hits − 1 + 1 m), a « ⚔ » label lands on the map, the damage is soaked with Body alone.
    const d2 = await dummy(22, 18);
    await dice(ALL6, ALL1, ALL1);
    const f = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: GEL, skillId: 'pistols', targetTokenId: d2.token.id, calledShot: 'finger-popper' });
    await gm.send('attack/defend', { attackId: f.attackId });
    const s = await gm.send('attack/soak', { attackId: f.attackId });
    await settle();
    assert.ok(gm.state.actors[d2.id].weapons.find((w) => /Fichetti/.test(w.name))!.equipped === false);
    const soakLog = (gm.state.log as Array<{ id: string; roll?: { breakdown?: string } }>).find((e) => e.id === s.attack.soakLogId)?.roll?.breakdown || '';
    assert.match(soakLog, /no armor/);
    assert.doesNotMatch(soakLog, /armor 9/);
    assert.ok((gm.state.maps[mapId].drawings || []).some((x: { kind: string; text?: string }) => x.kind === 'text' && /Fichetti/.test(x.text || '')), 'item marker');
  });
  console.log('Second Chance on an attack’s rolls (SR5 p. 56)');
  const edgeOf = (id: string) => gm.state.actors[id].edge.current;
  const attackOf = (id: string) => gm.state.attacks.list.find((a) => a.id === id)!;
  const hitsOf = (...n: number[]): number[] => [...Array(n[0]).fill(6), ...Array(40 - n[0]).fill(1)];
  const giveEdge = async (...ids: string[]) => {
    for (const id of ids) await gm.send('actor/update', { actorId: id, patch: { edge: { current: 5, max: 5 }, attributes: { ...gm.state.actors[id].attributes, EDG: 5 } } });
    await settle();
  };
  const reroll = async (logId?: string) => {
    const r = await gm.send('dice/secondChance', { logId });
    await settle();
    return r;
  };
  /** Refused, and the Edge point is still there, the roll untouched. */
  const refused = async (actorId: string, logId: string | undefined, re: RegExp) => {
    await settle();
    const edge = edgeOf(actorId);
    await rejects(gm.send('dice/secondChance', { logId }), re);
    await settle();
    assert.equal(edgeOf(actorId), edge, 'no Edge spent');
    assert.ok(!(gm.state.log as Array<{ id: string; roll?: { secondChance?: unknown } }>).find((e) => e.id === logId)?.roll?.secondChance, 'roll untouched');
  };
  /** Anthony shoots `target` with the Colt for exactly `hits` hits. */
  const shootWith = async (tokenId: string, hits: number, more: Record<string, unknown> = {}) => {
    await reloadColt();
    await dice(hitsOf(hits));
    const r = await gm.send('attack/roll', { actorId: 'pc_anthony', weaponId: COLT, skillId: 'pistols', targetTokenId: tokenId, ...more });
    await settle();
    assert.equal(r.hits, hits);
    return attackOf(r.attackId);
  };
  const defendWith = async (attackId: string, hits: number) => {
    await dice(hitsOf(hits));
    await gm.send('attack/defend', { attackId });
    await settle();
    return attackOf(attackId);
  };
  const sc = await dummy(8, 6);
  await giveEdge('pc_anthony', sc.id);

  await test('attack rerolled before the defense: the attack takes the new hits, Edge spent once', async () => {
    const a = await shootWith(sc.token.id, 1);
    const edge = edgeOf('pc_anthony');
    await dice(hitsOf(2));
    const r = await reroll(a.attackLogId);
    assert.equal(r.hits, 3, '1 kept + 2 new');
    assert.equal(edgeOf('pc_anthony'), edge - 1);
    assert.equal(attackOf(a.id).status, 'defense');
    assert.equal(attackOf(a.id).hits, 3);
    const d = await defendWith(a.id, 1);
    assert.deepEqual([d.net, d.modifiedDv, d.status], [2, 9, 'soak'], 'DV 7 + 2');
    await rejects(gm.send('dice/secondChance', { logId: a.attackLogId }), /already used/);
  });
  await test('no hit: « missed », back to the defense once the reroll hits; still missed when it does not', async () => {
    const a = await shootWith(sc.token.id, 0);
    assert.equal(a.status, 'missed');
    await dice(hitsOf(2));
    await reroll(a.attackLogId);
    const now = attackOf(a.id);
    assert.deepEqual([now.status, now.hits, now.resolvedTs], ['defense', 2, undefined]);
    assert.ok(logKeys().some((k) => /^Second Chance — .*defense comes next/.test(k)));
    assert.equal((await defendWith(a.id, 0)).modifiedDv, 9);
    const b = await shootWith(sc.token.id, 0);
    await dice(ALL1);
    await reroll(b.attackLogId);
    assert.equal(attackOf(b.id).status, 'missed');
  });
  await test('defense rerolled before the soak: net and DV follow, avoided at net 0; then nothing more to reroll', async () => {
    await giveEdge('pc_anthony', sc.id);
    const a = await defendWith((await shootWith(sc.token.id, 4)).id, 1);
    assert.deepEqual([a.net, a.modifiedDv], [3, 10]);
    await dice(hitsOf(1));
    const edge = edgeOf(sc.id);
    await reroll(a.defenseLogId);
    const now = attackOf(a.id);
    assert.deepEqual([now.defenseHits, now.net, now.modifiedDv, now.status], [2, 2, 9, 'soak']);
    assert.equal(edgeOf(sc.id), edge - 1);
    const b = await defendWith((await shootWith(sc.token.id, 2)).id, 0);
    await dice(hitsOf(3));
    await reroll(b.defenseLogId);
    const avoided = attackOf(b.id);
    assert.deepEqual([avoided.defenseHits, avoided.net, avoided.status, avoided.modifiedDv], [3, -1, 'missed', undefined]);
    await rejects(gm.send('attack/soak', { attackId: b.id }), /not waiting/);
    const c = await defendWith((await shootWith(sc.token.id, 1)).id, 2);
    await refused(sc.id, c.defenseLogId, /already avoided/);
  });
  await test('attack rerolled after the defense: an avoided shot hits after all, a hit takes the extra DV', async () => {
    await giveEdge('pc_anthony', sc.id);
    const a = await defendWith((await shootWith(sc.token.id, 1)).id, 2);
    assert.equal(a.status, 'missed');
    await dice(hitsOf(3));
    await reroll(a.attackLogId);
    assert.deepEqual([attackOf(a.id).status, attackOf(a.id).net, attackOf(a.id).modifiedDv], ['soak', 2, 9]);
    const b = await defendWith((await shootWith(sc.token.id, 2)).id, 1);
    await dice(hitsOf(1));
    await reroll(b.attackLogId);
    assert.deepEqual([attackOf(b.id).status, attackOf(b.id).net, attackOf(b.id).modifiedDv], ['soak', 2, 9]);
  });
  await test('a Specific Target keeps its DV limit after a reroll', async () => {
    await giveEdge('pc_anthony', sc.id);
    const a = await defendWith((await shootWith(sc.token.id, 2, { calledShot: 'specific', location: 'jaw', modifier: 10 })).id, 1);
    const cap = a.modifiedDv;
    assert.equal(cap, 2, 'jaw: DV 2 at most');
    await dice(hitsOf(2));
    await reroll(a.attackLogId);
    assert.deepEqual([attackOf(a.id).net, attackOf(a.id).modifiedDv], [3, cap]);
  });
  await test('already resolved: refused before the Edge point is spent (damage, effects, GM ruling, cleared, soak roll)', async () => {
    await giveEdge('pc_anthony', sc.id);
    const a = await defendWith((await shootWith(sc.token.id, 3)).id, 1);
    await dice(ALL1);
    await gm.send('attack/soak', { attackId: a.id });
    await settle();
    const done = attackOf(a.id);
    assert.equal(done.status, 'done');
    for (const [who, log] of [['pc_anthony', done.attackLogId], [sc.id, done.defenseLogId], [sc.id, done.soakLogId]] as const) await refused(who, log, /already resolved/);
    assert.deepEqual(attackOf(a.id), done, 'attack unchanged');
    // A Dirty Trick's penalty is on the target as soon as the defense fails.
    const trick = await defendWith((await shootWith(sc.token.id, 3, { calledShot: 'dirty-trick' })).id, 1);
    await refused(sc.id, trick.defenseLogId, /effects of this attack are already applied/);
    await refused('pc_anthony', trick.attackLogId, /effects of this attack are already applied/);
    const ruled = await shootWith(sc.token.id, 2);
    await gm.send('attack/resolve', { attackId: ruled.id, outcome: 'missed' });
    await refused('pc_anthony', ruled.attackLogId, /already resolved/);
    const cleared = await shootWith(sc.token.id, 2);
    await gm.send('attack/clear', { all: true });
    await refused('pc_anthony', cleared.attackLogId, /already resolved/);
  });
  await test('a grenade that has landed: refused, no Edge spent', async () => {
    const jane = gm.state.actors.pc_jane;
    await giveEdge('pc_jane');
    const frag = jane.weapons.find((w) => /^Grenade: /.test(w.name))!;
    assert.ok(frag, 'Jane has a grenade');
    await dice(hitsOf(1));
    const r = await gm.send('attack/roll', { actorId: 'pc_jane', weaponId: frag.id, skillId: frag.skill, modifier: 15, point: { x: 30, y: 15 } });
    assert.ok(r.blastId);
    await refused('pc_jane', r.logId, /already landed/);
    await gm.send('attack/clear', { all: true });
  });
  await test('vehicle target: its defense follows the reroll, a component shot keeps its DV limit', async () => {
    const car = gm.state.actors.pc_jane.vehicles!.find((v) => /saab/i.test(v.name))!;
    await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_jane', vehicleId: car.id, x: 9, y: 9 } });
    await settle();
    const tok = gm.state.maps[mapId].tokens.find((t) => t.vehicleId === car.id)!;
    // The vehicle's defense dice are random: shoot until one gets through by 2 or more, for the plain shot and the axle (DV 6 at most).
    for (const [more, dvOf] of [[{}, (net: number) => 7 + net], [{ calledShot: 'axle', modifier: 10 }, () => 6]] as Array<[Record<string, unknown>, (net: number) => number]>) {
      await giveEdge('pc_anthony', 'pc_jane');
      let a = attackOf((await shootWith(tok.id, 6, more)).id);
      for (let i = 0; i < 12; i++) {
        await gm.send('attack/defend', { attackId: a.id });
        await settle();
        a = attackOf(a.id);
        if (a.status === 'soak' && a.net! > 1) break;
        a = await shootWith(tok.id, 6, more);
      }
      assert.equal(a.status, 'soak');
      const net = a.net!;
      await dice(hitsOf(1));
      const r = await reroll(a.defenseLogId);
      const now = attackOf(a.id);
      assert.deepEqual([now.defenseHits, now.net, now.status, now.modifiedDv], [r.hits, 6 - r.hits, 'soak', dvOf(6 - r.hits)]);
      assert.ok(now.net! < net);
    }
    await gm.send('attack/clear', { all: true });
  });
  /** Without wounds nor afflictions. */
  const heal = async (...ids: string[]) => {
    for (const id of ids) {
      for (const x of gm.state.actors[id].afflictions || []) await gm.send('attack/removeAffliction', { actorId: id, afflictionId: x.id });
      await gm.send('actor/update', { actorId: id, patch: { condition: { ...gm.state.actors[id].condition, physical: 0, stun: 0, overflow: 0 } } });
    }
    await settle();
  };
  await test('astral combat: the attack and its defense follow the reroll, DV + net hits', async () => {
    await heal('pc_jane', sc.id);
    await giveEdge('pc_jane', sc.id);
    const skills = gm.state.actors.pc_jane.skills.filter((x) => x.id !== 'astral_combat' && x.id !== 'spellcasting');
    await gm.send('actor/update', { actorId: 'pc_jane', patch: { skills: [...skills, { id: 'astral_combat', rating: 6 }, { id: 'spellcasting', rating: 6 }] } });
    await gm.send('magic/astral', { actorId: 'pc_jane', mode: 'perceiving', mapId });
    const r = await gm.send('magic/astralAttack', { actorId: 'pc_jane', targetId: sc.id, mapId, damage: 'S' });
    await settle();
    await dice(ALL6); // every miss becomes a hit: up to the limit
    const after = await reroll(attackOf(r.attackId).attackLogId);
    assert.ok(after.hits >= 3);
    assert.deepEqual([attackOf(r.attackId).status, attackOf(r.attackId).hits], ['defense', after.hits]);
    await gm.send('attack/defend', { attackId: r.attackId });
    await settle();
    const d = attackOf(r.attackId);
    if (d.status === 'soak') { // not a lucky random defense
      await dice(hitsOf(1));
      const back = await reroll(d.defenseLogId);
      const now = attackOf(r.attackId);
      assert.equal(now.net, after.hits - back.hits);
      assert.ok(now.net! > 0 ? now.status === 'soak' && now.modifiedDv === now.dv! + now.net! : now.status === 'missed' && now.modifiedDv === undefined);
    }
    await gm.send('magic/astral', { actorId: 'pc_jane', mode: null, mapId });
    await gm.send('attack/clear', { all: true });
  });
  await test('combat spells: a cast without a hit reaches its targets after the reroll; a direct spell’s damage is final, an indirect one follows', async () => {
    const spell = async (item: object) => {
      await gm.send('actor/addItem', { actorId: 'pc_jane', list: 'spells', item });
      await settle();
      return gm.state.actors.pc_jane.spells.at(-1)!.id;
    };
    const bolt = await spell({ name: 'Manabolt', category: 'Combat', type: 'M', range: 'LOS', duration: 'I', drain: 'F-3' });
    const acid = await spell({ name: 'Acid Stream', category: 'Combat', type: 'P', range: 'LOS', duration: 'I', drain: 'F-3' });
    const other = await dummy(8, 14);
    await gm.send('magic/setTradition', { actorId: 'pc_jane', tradition: 'Hermetic' });
    await giveEdge(other.id);
    const pool = async (): Promise<number> => {
      const r = await gm.send('magic/cast', { actorId: 'pc_jane', spellId: bolt, force: 4, mapId, targetIds: [sc.id] });
      await settle();
      return (gm.state.log as Array<{ id: string; roll?: { pool: number } }>).find((e) => e.id === r.rollLogId)!.roll!.pool;
    };
    await heal('pc_jane', sc.id);
    const base = await pool();
    /** Cast with a pool of one die until it gives no hit. */
    const castZero = async (spellId: string) => {
      for (let i = 0; i < 30; i++) {
        await heal('pc_jane', sc.id);
        const r = await gm.send('magic/cast', { actorId: 'pc_jane', spellId, force: 4, mapId, targetIds: [sc.id, other.id], modifier: 1 - base });
        if (!r.hits) return r;
      }
      throw new Error('no cast without a hit');
    };
    await giveEdge('pc_jane', sc.id);
    for (const spellId of [bolt, acid]) {
      const cast = await castZero(spellId);
      await settle();
      assert.deepEqual(cast.attackIds, [], 'nobody to roll');
      const mine = () => gm.state.attacks.list.filter((a) => a.attackLogId === cast.rollLogId);
      assert.deepEqual(mine().map((a) => a.status), ['missed', 'missed']);
      await dice(ALL6);
      await reroll(cast.rollLogId);
      assert.deepEqual(mine().map((a) => [a.status, a.hits]), [['defense', 1], ['defense', 1]], 'both targets');
    }
    await gm.send('attack/clear', { all: true });
    // Direct: the net hits are dealt with the resistance roll.
    let direct: ReturnType<typeof attackOf> | null = null;
    for (let i = 0; i < 20 && direct?.status !== 'done'; i++) {
      await heal('pc_jane', sc.id);
      const r = await gm.send('magic/cast', { actorId: 'pc_jane', spellId: bolt, force: 6, mapId, targetIds: [sc.id], modifier: 6 });
      if (!r.attackIds.length) continue;
      await gm.send('attack/defend', { attackId: r.attackIds[0] });
      await settle();
      direct = attackOf(r.attackIds[0]);
    }
    assert.equal(direct?.status, 'done');
    await refused(sc.id, direct!.defenseLogId, /already resolved/);
    await refused('pc_jane', direct!.attackLogId, /already resolved/);
    // Indirect: dodged or soaked like a shot.
    await heal('pc_jane', sc.id);
    let hit: ReturnType<typeof attackOf> | null = null;
    for (let i = 0; i < 20 && hit?.status !== 'soak'; i++) {
      await heal('pc_jane', sc.id);
      const r = await gm.send('magic/cast', { actorId: 'pc_jane', spellId: acid, force: 6, mapId, targetIds: [other.id], modifier: 6 });
      if (!r.attackIds.length) continue;
      hit = await defendWith(r.attackIds[0], 0);
    }
    assert.equal(hit?.status, 'soak');
    await dice(hitsOf(1));
    await reroll(hit!.defenseLogId);
    const now = attackOf(hit!.id);
    assert.equal(now.net, hit!.net! - 1);
    assert.ok(now.net! > 0 ? now.modifiedDv === 6 + now.net! : now.status === 'missed');
    await gm.send('attack/clear', { all: true });
  });
} catch (err) {
  failures++;
  console.error(err);
} finally {
  await srv.stop();
}
console.log(failures ? `\n${failures} failure(s)` : '\nOK');
process.exit(failures ? 1 : 0);
