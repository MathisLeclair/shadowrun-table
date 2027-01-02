// Attacks module: targeted attacks resolved step by step — attack roll → the target's defense → damage resistance → damage applied —
// grenades / launchers (aimed point, scatter, blast on the map) and the special combat actions (SR5 + Run & Gun, shared/combat.js).
// Rolls go through the characters module's performRoll (same modifiers, log entries and Edge as « dice/roll »).
// State: attacks: { list: [Attack] (newest first, max 60), blasts: [Blast] (max 12), turn: { [actorId]: { key, defended, boosts, once } } }.
import { parseDamage, attr, armorTotal } from '../../shared/sr5.ts';
import { attackerFor } from '../../shared/cyberlimbs.ts';
import {
  ACTION_BY_ID, isUnlocked, rangeFor, rangeClass, RANGE_BANDS, environmentFor, attackSenses, activeBlasts, pruneExpired, areaEffectOf,
  LASTING_EFFECTS, TOXIN_BY_ID, heldToxin, toxinOutcome, toxinProtection, untilFor, AFFLICTIONS,
  cellDistance, isAreaWeapon, scatterDice, rollScatter, blastOf, blastDvAt, blastReach, defenseLines,
  finalDamageType, DEFENSE_BY_ID, SITUATION_BY_ID, attackActionType, coverSituation, proneSituation, bestActiveDefense, PRONE_STATUS,
  CALLED_SHOT_DEF_BY_ID, CALLED_SHOTS, calledShotBlock, beatsPhysicalLimit, knockedDown, isGelAmmo, canSplitDamage, splitDamage, holdOn, holdBy,
  SUPERIOR_POSITION, SUBDUED_STATUS, type CalledShotDef, calledShotUnlocked, calledShotLines, sharpshooterLine, HIT_LOCATION_BY_ID, hitEffectsFor, locationDv, addAffliction,
  stillActive, isGrapple, holdsOn, escapeTestOf, breakableStats, WEAPON_BARRIER, BREAK_ACCURACY_FLOOR, CALLED_SHOT_EASE, unlockNames,
  norm, HIT_EFFECTS, weaponBaseAccuracy, type HitLocationDef, type HitEffectId,
  IN_COVER_STATUS, pushLanding, rootedTree, throwDistance, ammoTypesOf, UP_THE_ANTE_AMMO, HIT_THE_SPOT_AMMO, maxMultipleAttacks, MULTI_ATTACK_ACTIONS,
  multipleOpponentBonus, yieldingForceThrow,
} from '../../shared/combat.ts';
import { MAX_MAP_DRAWINGS, DRAW_COLORS, DRAW_WIDTHS, MAX_TEXT } from '../../shared/drawings.ts';
import { FIRE_BY_ID, isLauncherProfile, launcherRounds, fireOptions, usesAmmo, isUnarmed, ON_BODY, isGrenade } from '../../client/modules/sheet/inventory.ts';
import { createVisionContext, tokenVision, coverBetween, type CoverInfo } from '../../shared/vision.ts';
import { effectsLookup, deriveFull } from '../lib/modifiers.ts';
import { performRoll, applyDamage, statusOf, secondChanceChecks, secondChanceDice, secondChanceHooks } from './10-characters.ts';
import { ELEMENTS, elementLabel, hasEnergyAura, type CombatSpellProfile, type SpellElement } from '../../shared/magic.ts';
import { spendInitiative, loseInitiative } from './30-combat.ts';
import { recordAction, actionHooks, trackerEntry, combatTurnKey, turnRecord } from '../lib/combat-actions.ts';
import { ActionError } from '../errors.ts';
import { MAX_GROUP, distanceOf, groupOptions } from '../../client/modules/combat/group-plan.ts';
import { controllerInfo, driverOf, effectiveVehicle, mayControl, vehicleOf } from '../lib/vehicles.ts';
import { aboardOf, occupantsOf, vehicleMoving } from '../lib/interiors.ts';
import { chaseTargetFor, chaseVehicleOf, chaseVehicleOfToken, rideOf, targetKey } from '../lib/chase-targets.ts';
import { CHASE_TARGET, chaseField, rangeBetween, rideInChase } from '../../shared/chase.ts';
import { gunPortRc, personalArmor, safetyDice } from '../../shared/chase-gear.ts';
import { attackLines, isR5, meleeSpeed, sizeModifier } from '../../shared/chase-r5.ts';
import { skillRating } from '../../shared/advancement.ts';
import { CALLED_SHOT_BY_ID, controlLimit, controlOf, gunneryPlan, vehicleDefensePlan, vehicleDestroyed, vehicleMonitor, vehicleStats, withBreakdown, NO_CONTROLLER } from '../../shared/vehicles.ts';
import type { PlanLine } from '../../shared/vehicles.ts';
import { handOnlyMount, vehicleStrength } from '../../shared/mounts.ts';
import type { PerformedRoll, RollBonusLine, RollInternal, RollPayload } from './10-characters.ts';
import type {
  ActionContext, Actor, ActorId, Affliction, AfflictionKind, AttrKey, Attack, AttacksState, AttackTurnRecord, Blast, BlastHit, BiName, DamageType, GameMap, GameView, Hold, Opening,
  I18nEntry, I18nMessage, I18nParams, LogEntry, Point, ServerModule, SessionUser, TableState, Token, Vehicle,
} from '../../shared/types.ts';
import { findWeapon } from '../../shared/strikes.ts';
import { isRunning, isSprinting } from '../../shared/running.ts';
import { hasGyroMount, GYRO_MOVEMENT, foldDeployed } from '../../shared/recoil.ts';

/** Weapons / launcher profiles / catalog entries / player payloads of several shapes: read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;
/** Anything with catalog names (weapon, launcher profile). */
type Named = { name?: string; nameFr?: string; nameEn?: string } | null | undefined;
/** Where an area weapon lands (shared/combat.js rollScatter, or the thrower's cell on a critical glitch). */
type Landing = { x: number; y: number; meters: number; scattered?: boolean; fumble?: boolean; glitch?: boolean; dir?: number[] | null; dist?: number[] | null };
/** Blast profile of an area weapon (shared/combat.js blastOf). */
type BlastProfile = { dv: number | null; type: DamageType; ap: number; falloff: number | null; radius: number | null; damaging: boolean };
/** doDefend / doSoak options (player fields checked inside). */
type ResolveOpts = { options?: string[]; situations?: string[]; modifier?: unknown; explode?: unknown; vehicleArmor?: unknown };

const tk = (s: string): string => s;
const MAX_ATTACKS = 60;
const MAX_BLASTS = 12;
const THROW_THRESHOLD = 3; // grenade / projectile: 3 hits = lands where aimed (SR5 p. 182)
const isObj = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = 200): string => (v === undefined || v === null ? '' : String(v).slice(0, max));
const int = (v: unknown, lo: number, hi: number, d = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const ids = (v: unknown, max = 12): string[] => (Array.isArray(v) ? [...new Set(v.slice(0, max).map((x) => str(x, 40)))] : []);

function slice(state: TableState): AttacksState {
  if (!isObj(state.attacks)) state.attacks = {} as AttacksState;
  const s = state.attacks;
  if (!Array.isArray(s.list)) s.list = [];
  if (!Array.isArray(s.blasts)) s.blasts = [];
  if (!isObj(s.turn)) s.turn = {};
  if (!Array.isArray(s.holds)) s.holds = [];
  return s;
}

// Test hook: SR_ATTACK_TEST=1 enables 'attack/testDice' { rolls: [[faces], …] }: each attack / defense / soak / escape roll of this
// module takes the next list (its faces cycled); none left = random dice.
let testRolls: number[][] = [];
const nextRng = (): (() => number) | undefined => {
  const faces = testRolls.shift();
  if (!faces?.length) return undefined;
  let i = 0;
  return () => (faces[i++ % faces.length] - 0.5) / 6;
};

/** Per-actor Combat Turn record (defenses made, turn-long defense boosts paid, once-per-turn actions used). */
function turnOf(state: TableState, actorId: ActorId): AttackTurnRecord | null {
  slice(state);
  return turnRecord(state, actorId);
}

function getAttack(ctx: ActionContext, id: string): Attack {
  const a = slice(ctx.state).list.find((x) => x.id === id);
  if (!a) ctx.fail('Attack not found');
  return a;
}
function actorOf(ctx: ActionContext, id: string): Actor {
  const a = ctx.state.actors[id];
  if (!a) ctx.fail('Character not found');
  return a;
}
const nameOf = (w: Named): string => w?.nameFr || w?.name || '';
const biName = (w: Named): BiName => ({ fr: w?.nameFr || w?.name || '', en: w?.nameEn || w?.name || w?.nameFr || '' });

/** Map of the attack: the one asked (GM), else the active map. Token of an actor on it (first one). */
function mapFor(ctx: ActionContext, mapId: unknown): GameMap | null {
  const id = ctx.isGM && mapId ? str(mapId, 60) : ctx.state.scene?.activeMapId;
  return id ? ctx.state.maps?.[id] || null : null;
}
/** The actor's own token (not one of their vehicles'). */
const tokenOf = (map: GameMap | null, actorId: ActorId): Token | null => (map?.tokens || []).find((t) => t.actorId === actorId && !t.vehicleId) || null;
const vehicleToken = (map: GameMap | null, actorId: ActorId, vehicleId: string): Token | null => (map?.tokens || []).find((t) => t.actorId === actorId && t.vehicleId === vehicleId) || null;

function push<T>(state: TableState, list: T[], item: NoInfer<T>, max: number): T {
  list.unshift(item);
  if (list.length > max) list.length = max;
  return item;
}

function logAttack(ctx: ActionContext, key: string, params: I18nParams, gmOnly?: boolean): void {
  ctx.log({ kind: 'combat', userId: ctx.user.id, author: 'Combat', i18n: { key, params }, ...(gmOnly ? { gmOnly: true } : {}) });
}

// ---------------------------------------------------------------------------------------------------------------------
// Called shots at characters, knockdown, grapples (SR5 p. 194-196, Run & Gun p. 119-120)
// ---------------------------------------------------------------------------------------------------------------------

/** Physical limit with the actor's modifiers. */
const physicalLimit = (a: Actor): number => Number(deriveFull(a).limits.physical) || 0;
/** Add / remove a token status on the actor's own tokens of a map (the attack's, else the active one). */
function setActorStatus(ctx: ActionContext, actorId: ActorId, mapId: string | null | undefined, status: string, on: boolean): boolean {
  const map = (mapId && ctx.state.maps?.[mapId]) || mapFor(ctx, null);
  let changed = false;
  for (const t of map?.tokens || []) {
    if (t.actorId !== actorId || t.vehicleId) continue;
    const has = (t.status || []).includes(status);
    if (has === on) continue;
    t.status = on ? [...(t.status || []), status] : (t.status || []).filter((x) => x !== status);
    changed = true;
  }
  return changed;
}
/** The character falls prone (token status « à terre »). */
function knockDown(ctx: ActionContext, actor: Actor, mapId: string | null | undefined, key: string, params: I18nParams, gmOnly?: boolean): void {
  setActorStatus(ctx, actor.id, mapId, PRONE_STATUS, true);
  logAttack(ctx, key, { target: actor.name, ...params }, gmOnly || (actor.type === 'npc' && !!actor.hidden));
}
/** Knockdown after damage (SR5 p. 194): more boxes from one attack than the Physical limit (gel rounds: −2), or 10+. */
function checkKnockdown(ctx: ActionContext, atk: Attack, target: Actor, boxes: number): void {
  const limit = physicalLimit(target);
  if (!knockedDown(boxes, limit, { gel: !!atk.gel })) return;
  atk.knockdown = true;
  knockDown(ctx, target, atk.mapId, tk('{target} is knocked down by the hit ({n} boxes, Physical limit {limit}): prone (SR5 p. 194).'), { n: boxes, limit: atk.gel ? limit - 2 : limit }, atk.gmOnly);
}

const holdsOf = (state: TableState): Hold[] => slice(state).holds!;
/** Drop the afflictions tied to a hold (an entanglement's Agility penalty). */
function dropHoldAfflictions(state: TableState, hold: Hold): void {
  const held = state.actors[hold.heldId];
  if (held?.afflictions?.length) held.afflictions = held.afflictions.filter((a) => a.holdId !== hold.id);
}
/** End a hold; the held character's token loses « entravé » unless another subdue hold remains; an entanglement gives the Agility back. */
function releaseHold(ctx: ActionContext, hold: Hold): void {
  const s = slice(ctx.state);
  s.holds = s.holds!.filter((h) => h.id !== hold.id);
  if (!s.holds.some((h) => h.heldId === hold.heldId && h.kind === 'subdue')) setActorStatus(ctx, hold.heldId, hold.mapId, SUBDUED_STATUS, false);
  dropHoldAfflictions(ctx.state, hold);
}
/** Holds whose characters are gone are dropped; openings (Feint, failed Disarm) past their time too. */
function pruneHolds(state: TableState, now: number): void {
  const s = slice(state);
  const gone = s.holds!.filter((h) => !state.actors[h.holderId] || !state.actors[h.heldId]);
  for (const h of gone) dropHoldAfflictions(state, h);
  if (gone.length) s.holds = s.holds!.filter((h) => !gone.includes(h));
  if (s.openings?.length) s.openings = s.openings.filter((o) => state.actors[o.attackerId] && state.actors[o.defenderId] && stillActive(o.until, state.combat, now));
}

/** The ready item a Blast Out of Hands knocks away: a ready weapon that is not natural or unarmed, a gun first. */
function heldItem(actor: Actor): Loose | null {
  const ready = (actor.weapons || []).filter((w) => w && w.equipped !== false && !w.natural && !isUnarmed(w) && !isLauncherProfile(w));
  return ready.find((w) => w.kind !== 'melee') || ready[0] || null;
}
/** The weapon a Break Weapon or a Disarm goes for: a ready one in hand (not natural, unarmed or an implant), a melee weapon first for Break Weapon. */
function weaponInHand(actor: Actor, meleeFirst: boolean): Loose | null {
  const ready = (actor.weapons || []).filter((w) => w && w.equipped !== false && !w.natural && !isUnarmed(w) && !isLauncherProfile(w) && !w.augId && !w.vehicleId);
  return (meleeFirst ? ready.find((w) => w.kind === 'melee') : ready.find((w) => w.kind !== 'melee')) || ready[0] || null;
}

/** A lasting called shot effect (Run & Gun p. 111-115) on a character: not doubled, extended when it hits again. */
function afflict(ctx: ActionContext, target: Actor, kind: AfflictionKind, source: string, o: { turns?: number; ms?: number; value?: number; count?: number; weaponId?: string; holdId?: string; nextAction?: boolean } = {}): Affliction {
  const until = o.ms ? { ts: ctx.now + o.ms } : untilFor(ctx.state.combat, ctx.now, o.turns ? { turns: o.turns } : { long: true });
  const list = (target.afflictions = Array.isArray(target.afflictions) ? target.afflictions : []);
  return addAffliction(list, {
    id: ctx.uid('aff'), kind, source, sourceEn: source, ts: ctx.now, until,
    ...(o.value !== undefined ? { value: o.value } : {}), ...(o.count ? { count: o.count } : {}), ...(o.weaponId ? { weaponId: o.weaponId } : {}),
    ...(o.holdId ? { holdId: o.holdId } : {}), ...(o.nextAction ? { nextAction: true } : {}),
  }, ctx.state.combat, ctx.now);
}

/**
 * A quick test the target makes against a called shot effect (Run & Gun p. 112-115: Body + Willpower, Composure, Strength +
 * Agility…): the attributes with the wound modifier, nothing else — a reflex, not an action (no Dirty Trick, no action penalty).
 * Returns the hits (0 when no die is left).
 */
function reflexTest(ctx: ActionContext, atk: Attack, target: Actor, attrs: AttrKey[], label: string, threshold: number): number {
  const parts = attrs.map((k) => `${k} ${attr(target, k)}`);
  const pool = attrs.reduce((n, k) => n + attr(target, k), 0);
  const wounds = deriveFull(target).woundModifier || 0;
  try {
    const r = performRoll(ctx, { actorId: target.id, label, limit: null }, {
      basePool: { pool, parts }, bonus: wounds ? [{ label: 'wounds', value: wounds }] : [], rng: nextRng(),
      logExtra: { attackId: atk.id, labelI18n: threshold ? { key: tk('{label} ({n})'), params: { label: { t: label }, n: threshold } } : { key: label } },
    });
    return r.hits;
  } catch (err) {
    if ((err as { i18nKey?: string }).i18nKey === 'Dice pool of zero: automatic failure') return 0;
    throw err;
  }
}

/**
 * Break Weapon (Run & Gun p. 111): the target's weapon resists as Heavy Material (SR5 p. 197: Structure 6 + Armor 8, AP
 * modifies the Armor; Stun damage and a DV that does not beat the Armor do nothing). Damaged, it loses 1 Accuracy (not below 3)
 * or 1 Reach (not below 0), as the attacker chose.
 */
function breakWeapon(ctx: ActionContext, atk: Attack, target: Actor): void {
  const gmOnly = atk.gmOnly;
  const w = weaponInHand(target, true);
  const params = { attacker: atk.attackerName, target: target.name };
  if (!w) {
    logAttack(ctx, tk('{attacker} goes for {target}’s weapon, but it holds none.'), params, gmOnly);
    return;
  }
  const can = breakableStats(w);
  const what = atk.breakWhat === 'reach' ? (can.reach ? 'reach' : can.accuracy ? 'accuracy' : null) : can.accuracy ? 'accuracy' : can.reach ? 'reach' : null;
  const dv = (atk.dv ?? 0) + (atk.net || 0);
  const armor = Math.max(0, WEAPON_BARRIER.armor + (atk.ap || 0));
  const wp = { ...params, weapon: biName(w as Named), dv, armor };
  if (atk.type === 'S' || dv <= armor) {
    logAttack(ctx, atk.type === 'S' ? tk('{target}’s {weapon} ignores Stun damage (barrier, SR5 p. 197).') : tk('{target}’s {weapon} holds: DV {dv} does not beat its Armor {armor} (barrier, SR5 p. 197).'), wp, gmOnly);
    return;
  }
  const roll = performRoll(ctx, { label: tk('Weapon resists (barrier)'), limit: null }, {
    basePool: { pool: WEAPON_BARRIER.structure + armor, parts: [`Structure ${WEAPON_BARRIER.structure}`, `armor ${armor}`] }, author: target.name, rng: nextRng(),
    logExtra: { attackId: atk.id, soak: true, actorId: target.id },
  });
  const boxes = Math.max(0, dv - roll.hits);
  atk.damage = 0;
  if (!boxes) {
    logAttack(ctx, tk('{target}’s {weapon} resists the blow.'), wp, gmOnly);
    return;
  }
  if (!what) {
    logAttack(ctx, tk('{target}’s {weapon} is hit, but it has nothing left to break (Accuracy 3, Reach 0).'), wp, gmOnly);
    return;
  }
  if (what === 'accuracy') w.accuracy = Math.max(BREAK_ACCURACY_FLOOR, (weaponBaseAccuracy(w) ?? BREAK_ACCURACY_FLOOR) - 1);
  else w.reach = Math.max(0, (Number(w.reach) || 0) - 1);
  logAttack(ctx, what === 'accuracy' ? tk('{target}’s {weapon} is damaged: Accuracy {n} (Run & Gun p. 111).') : tk('{target}’s {weapon} is damaged: Reach {n} (Run & Gun p. 111).'),
    { ...wp, n: what === 'accuracy' ? w.accuracy : w.reach }, gmOnly);
}

/**
 * Disarm (Run & Gun p. 111): STR + net hits above the target's Physical limit — the attacker takes the weapon (not ready: a
 * Ready Weapon Action to use it); otherwise the target has −net hits on its next attack with that weapon.
 */
function disarm(ctx: ActionContext, atk: Attack, target: Actor, attacker: Actor | null): void {
  const gmOnly = atk.gmOnly;
  const w = weaponInHand(target, false);
  const net = atk.net || 0;
  const params = { attacker: atk.attackerName, target: target.name };
  if (!w) {
    logAttack(ctx, tk('{attacker} goes for {target}’s weapon, but it holds none.'), params, gmOnly);
    return;
  }
  const str = attacker ? attr(attacker, 'STR') : 0;
  const limit = physicalLimit(target);
  if (attacker && beatsPhysicalLimit(str, net, limit)) {
    target.weapons = (target.weapons || []).filter((x) => x !== w);
    // In the attacker's hands now: carried on the body (the target's container ids mean nothing on another sheet), not ready.
    attacker.weapons = [...(attacker.weapons || []), { ...(w as Actor['weapons'][number]), id: ctx.uid('w'), equipped: false, location: ON_BODY }];
    logAttack(ctx, tk('{attacker} snatches {target}’s {weapon}: STR {str} + {n} net hit(s) beat Physical limit {limit} (Ready Weapon to use it, Run & Gun p. 111).'),
      { ...params, weapon: biName(w as Named), str, n: net, limit }, gmOnly);
    return;
  }
  afflict(ctx, target, 'looseGrip', atk.attackerName, { turns: 2, value: -net, weaponId: String(w.id), nextAction: true });
  logAttack(ctx, tk('{target} keeps its {weapon}, shaken: −{n} on its next attack with it (Run & Gun p. 111).'), { ...params, weapon: biName(w as Named), n: net }, gmOnly);
}

/** A failed Disarm (Run & Gun p. 111): the target gets +2 dice on its next attack at the attacker with that weapon this turn. */
function disarmFailed(ctx: ActionContext, atk: Attack): void {
  if (atk.calledShot !== 'disarm' || !atk.attackerId) return;
  const target = ctx.state.actors[atk.targetId];
  const w = target ? weaponInHand(target, false) : null;
  if (!target || !w) return;
  const s = slice(ctx.state);
  s.openings = (s.openings || []).filter((o) => !(o.kind === 'counter' && o.attackerId === target.id && o.defenderId === atk.attackerId));
  s.openings.push({ id: ctx.uid('open'), kind: 'counter', attackerId: target.id, defenderId: atk.attackerId, value: 2, weaponId: String(w.id), until: untilFor(ctx.state.combat, ctx.now, { turns: 1 }), ts: ctx.now });
  logAttack(ctx, tk('{target} keeps its {weapon}: +2 dice on its next attack at {attacker} with it this turn (Run & Gun p. 111).'), { target: target.name, weapon: biName(w as Named), attacker: atk.attackerName }, atk.gmOnly);
}

/** Feint (Run & Gun p. 111-112): the attacker's next attack at the target gives it −net hits on its defense; only the latest Feint counts. */
function feint(ctx: ActionContext, atk: Attack, target: Actor): void {
  if (!atk.attackerId) return;
  const s = slice(ctx.state);
  s.openings = (s.openings || []).filter((o) => !(o.kind === 'feint' && o.attackerId === atk.attackerId && o.defenderId === target.id));
  s.openings.push({ id: ctx.uid('open'), kind: 'feint', attackerId: atk.attackerId, defenderId: target.id, value: -(atk.net || 0), until: untilFor(ctx.state.combat, ctx.now, { turns: 2 }), ts: ctx.now });
  logAttack(ctx, tk('{target} falls for {attacker}’s feint: −{n} on its defense against the next attack (Run & Gun p. 112).'), { attacker: atk.attackerName, target: target.name, n: atk.net || 0 }, atk.gmOnly);
}

/** A new restraint (Entanglement, Pin): beside a grapple, replacing the same kind of restraint from the same attacker. */
function addRestraint(ctx: ActionContext, atk: Attack, attacker: Actor, target: Actor, kind: 'entangle' | 'pin', net: number): Hold {
  const s = slice(ctx.state);
  const old = s.holds!.find((h) => h.kind === kind && h.holderId === attacker.id && h.heldId === target.id);
  if (old) releaseHold(ctx, old);
  const hold: Hold = { id: ctx.uid('hold'), kind, holderId: attacker.id, holderName: attacker.name, heldId: target.id, heldName: target.name, net, mapId: atk.mapId, ts: ctx.now, ...(atk.gmOnly ? { gmOnly: true } : {}) };
  s.holds!.push(hold);
  return hold;
}

/** Entanglement (Run & Gun p. 111): an entangle hold of the net hits; the target's Agility drops by as much until it is free. */
function entangle(ctx: ActionContext, atk: Attack, target: Actor, attacker: Actor | null): void {
  if (!attacker) return;
  const net = atk.net || 0;
  const hold = addRestraint(ctx, atk, attacker, target, 'entangle', net);
  afflict(ctx, target, 'entangled', attacker.name, { value: -net, holdId: hold.id });
  const agi = attr(target, 'AGI') - net;
  logAttack(ctx, agi <= 0
    ? tk('{attacker} entangles {target}: Agility −{n}, down to 0 — it can only try to break free (Run & Gun p. 111).')
    : tk('{attacker} entangles {target}: Agility −{n} until it breaks free, and it cannot move away (Run & Gun p. 111).'), { attacker: attacker.name, target: target.name, n: net }, atk.gmOnly);
}

/** Pin (Run & Gun p. 112): the modified DV beats the target's worn armor (not implants) → pinned, −2 on its defense tests. */
function pin(ctx: ActionContext, atk: Attack, target: Actor, attacker: Actor | null): void {
  if (!attacker) return;
  const dv = atk.modifiedDv ?? 0;
  const armor = armorTotal(target);
  const params = { attacker: attacker.name, target: target.name, dv, armor };
  if (dv <= armor) {
    logAttack(ctx, tk('{attacker}’s shot does not pin {target}: DV {dv} does not beat its worn armor {armor}.'), params, atk.gmOnly);
    return;
  }
  addRestraint(ctx, atk, attacker, target, 'pin', atk.net || 0);
  logAttack(ctx, tk('{attacker} pins {target} ({n} net hit(s)): −2 on its defense tests until it breaks free (Run & Gun p. 112).'), { ...params, n: atk.net || 0 }, atk.gmOnly);
}

/**
 * Reversal (Run & Gun p. 112, 124): the held character turns the grapple around — same kind of hold, the other way, with
 * `net` hits; the new holder has Superior Position.
 */
function reverseHold(ctx: ActionContext, hold: Hold, net: number, gmOnly?: boolean): Hold {
  const s = slice(ctx.state);
  releaseHold(ctx, hold);
  const holder = ctx.state.actors[hold.heldId];
  const held = ctx.state.actors[hold.holderId];
  const next: Hold = { id: ctx.uid('hold'), kind: hold.kind, holderId: holder.id, holderName: holder.name, heldId: held.id, heldName: held.name, net: Math.max(1, net), mapId: hold.mapId, ts: ctx.now, ...(hold.gmOnly || gmOnly ? { gmOnly: true } : {}) };
  s.holds!.push(next);
  if (next.kind === 'subdue') setActorStatus(ctx, held.id, next.mapId, SUBDUED_STATUS, true);
  logAttack(ctx, next.kind === 'subdue'
    ? tk('{holder} reverses the hold: {held} is now subdued, {holder} has Superior Position and may tighten the hold next Action Phase (Run & Gun p. 112).')
    : tk('{holder} reverses the clinch: Superior Position over {held} (Run & Gun p. 112).'), { holder: holder.name, held: held.name }, next.gmOnly);
  return next;
}

/**
 * Specific Target effects (Run & Gun p. 112-115), after a soak that did damage: the effects the net hits bought, each once.
 * `dv` is the hit's DV (capped by the location): the Combat Turns most effects last and the threshold of some tests.
 */
function applyHitEffects(ctx: ActionContext, atk: Attack, target: Actor): void {
  const location: HitLocationDef | undefined = HIT_LOCATION_BY_ID[atk.location || ''];
  if (!location || !atk.damage) return;
  const gmOnly = atk.gmOnly;
  const dv = Math.max(1, atk.modifiedDv ?? atk.dv ?? 1);
  const by = atk.attackerName;
  // A paired organ hit after both are gone: no more blinding / deafening, no Stunned (Run & Gun p. 113).
  const spent = location.paired ? (target.afflictions || []).some((a) => a.kind === location.paired && (a.count || 0) >= 2 && stillActive(a.until, ctx.state.combat, ctx.now)) : false;
  const effects = hitEffectsFor(location, atk.wantEffects, atk.net || 0).filter((e) => !(spent && (e === location.paired || e === 'stunned')));
  // Slow Death: Physical damage from a piercing weapon only.
  const applied: HitEffectId[] = [];
  const say = (key: string, params: I18nParams = {}) => logAttack(ctx, key, { target: target.name, ...params }, gmOnly);
  for (const e of effects) {
    switch (e) {
      case 'stunned': {
        const st = location.stun!;
        const hits = st.test === 'composure' ? reflexTest(ctx, atk, target, ['CHA', 'WIL'], tk('Composure'), st.threshold) : reflexTest(ctx, atk, target, ['BOD', 'WIL'], tk('Resist being stunned'), st.threshold);
        if (hits >= st.threshold) say(tk('{target} shakes off the stun ({hits} hit(s), threshold {n}).'), { hits, n: st.threshold });
        else {
          const score = loseInitiative(ctx, target.id, st.ini, 'Stunned');
          say(score === null ? tk('{target} is stunned: −{n} Initiative in a fight (Run & Gun p. 113).') : tk('{target} is stunned: −{n} Initiative (Run & Gun p. 113).'), { n: st.ini });
        }
        break;
      }
      case 'slowed':
      case 'winded':
        afflict(ctx, target, e, by, { turns: dv });
        break;
      case 'deafened':
      case 'blinded':
        afflict(ctx, target, e, by, { turns: dv });
        break;
      case 'brokenGrip': {
        afflict(ctx, target, 'brokenGrip', by, { turns: dv });
        dropItem(ctx, atk, target, tk('{target} drops its {weapon} (Broken Grip).'));
        break;
      }
      case 'weakSide':
        afflict(ctx, target, 'weakSide', by, { turns: dv, value: -(location.weakSide || 1) });
        break;
      case 'oneArm':
        afflict(ctx, target, 'oneArm', by, { turns: dv });
        break;
      case 'nauseous': {
        const hits = reflexTest(ctx, atk, target, ['BOD', 'WIL'], tk('Resist nausea'), 4);
        if (hits < 4) afflict(ctx, target, 'vomiting', by, { turns: 4 - hits });
        say(hits < 4 ? tk('{target} doubles over, vomiting for {n} Combat Turn(s): −4 on all actions.') : tk('{target} keeps its lunch down.'), { n: 4 - hits });
        break;
      }
      case 'buckled': {
        const hits = reflexTest(ctx, atk, target, ['BOD'], tk('Body test'), dv);
        if (hits < dv) {
          afflict(ctx, target, 'buckled', by, { turns: dv - hits });
          knockDown(ctx, target, atk.mapId, tk('{target} buckles and stays down for {n} Combat Turn(s) (Run & Gun p. 113).'), { n: dv - hits }, gmOnly);
        } else say(tk('{target} stays on its feet.'));
        break;
      }
      case 'knockdown': {
        const hits = reflexTest(ctx, atk, target, ['STR', 'AGI'], tk('Keep your footing'), dv + 3);
        if (hits < dv + 3) {
          atk.knockdown = true;
          knockDown(ctx, target, atk.mapId, tk('{target} falls prone ({hits} hit(s), threshold {n}, Run & Gun p. 114).'), { hits, n: dv + 3 }, gmOnly);
        } else say(tk('{target} stays on its feet.'));
        break;
      }
      case 'slowDeath':
        if (atk.damageType !== 'P' && !atk.split?.P) continue;
        if (!atk.piercing) continue;
        afflict(ctx, target, 'slowDeath', by, { ms: 24 * 3600 * 1000 });
        break;
      case 'bleedout':
        afflict(ctx, target, 'bleedout', by, { ms: 24 * 3600 * 1000 });
        break;
      case 'mute':
        afflict(ctx, target, 'mute', by, { ms: dv * 3600 * 1000 });
        break;
      case 'fatigued': {
        const stun = Math.ceil(dv / 2);
        const hits = reflexTest(ctx, atk, target, ['BOD'], tk('Resist fatigue (Body)'), 0);
        const boxes = Math.max(0, stun - hits);
        if (boxes) applyDamage(ctx, target, boxes, 'S');
        say(tk('{target} is winded by the blow: {n} Stun box(es) (Body alone against {dv}S).'), { n: boxes, dv: stun });
        break;
      }
    }
    applied.push(e);
  }
  if (atk.hitTheSpot) hitTheSpot(ctx, atk, target, location, dv);
  atk.hitEffects = applied;
  if (applied.length) {
    say(tk('Hit to the {location}: {effects} (Run & Gun p. {page}).'), { location: { t: location.name }, page: location.page, effects: applied.map((e) => ({ t: HIT_EFFECTS[e].name })) });
  }
}

/** The target drops what it holds in hand (Broken Grip, That Hit the Spot!): stowed, a marker at its feet. */
function dropItem(ctx: ActionContext, atk: Attack, target: Actor, key: string): void {
  const w = heldItem(target);
  if (!w) return;
  w.equipped = false;
  const { map, tok } = attackToken(ctx, atk, target.id);
  if (tok) dropMarker(map, { x: Math.round(tok.x), y: Math.round(tok.y) }, w, ctx, atk.gmOnly);
  logAttack(ctx, key, { target: target.name, weapon: biName(w as Named) }, atk.gmOnly);
}

/**
 * That Hit the Spot! (Run & Gun p. 117): Specific Target with taser, Stick-n-Shock or AV rounds adds a localized effect — eye:
 * Blinded; ear: Deafened; arm / hand: drops the item; leg / foot: Agility (2) or prone.
 */
function hitTheSpot(ctx: ActionContext, atk: Attack, target: Actor, location: HitLocationDef, dv: number): void {
  const by = atk.attackerName;
  if (location.id === 'eye') afflict(ctx, target, 'blinded', by, { turns: dv });
  else if (location.id === 'ear') afflict(ctx, target, 'deafened', by, { turns: dv });
  else if (location.limb === 'arm') dropItem(ctx, atk, target, tk('{target} drops its {weapon} (That Hit the Spot!).'));
  else if (location.limb === 'leg') {
    const hits = reflexTest(ctx, atk, target, ['AGI'], tk('Agility test'), 2);
    if (hits < 2) knockDown(ctx, target, atk.mapId, tk('{target} falls prone ({hits} hit(s), threshold {n}, Run & Gun p. 114).'), { hits, n: 2 }, atk.gmOnly);
  }
}

/** The token of an actor on the attack's map (its own, not a vehicle's). */
const attackToken = (ctx: ActionContext, atk: Attack, actorId: ActorId | null): { map: GameMap | null; tok: Token | null } => {
  const map = atk.mapId ? ctx.state.maps?.[atk.mapId] || null : null;
  return { map, tok: actorId ? tokenOf(map, actorId) : null };
};

/**
 * A dropped or knocked-away item on the map (Blast Out of Hands, Broken Grip — issue 103): a text label of the map drawings
 * (shared/drawings.ts) at that cell, on the party layer (the GM layer for a hidden fight); anyone who can erase drawings removes it.
 */
function dropMarker(map: GameMap | null, at: Point, w: Loose, ctx: ActionContext, gmOnly?: boolean): void {
  if (!map) return;
  const list = (map.drawings = Array.isArray(map.drawings) ? map.drawings : []);
  if (list.length >= MAX_MAP_DRAWINGS) return;
  list.push({
    id: ctx.uid('drw'), by: 'gm', layer: gmOnly ? 'gm' : 'party', kind: 'text', points: [[at.x + 0.5, at.y + 0.5]], color: DRAW_COLORS[2], width: DRAW_WIDTHS[1],
    text: `⚔ ${nameOf(w as Named)}`.slice(0, MAX_TEXT), ts: ctx.now,
  });
}

/**
 * Blast Out of Hands (SR5 p. 195), and the ammo shots that enhance it (Run & Gun p. 116-118, `extra` meters): the target's ready
 * weapon (a gun first) flies (net hits − 1 + extra) m away from the shooter and is stowed; a marker shows where it lands.
 */
function blastOutItem(ctx: ActionContext, atk: Attack, target: Actor, extra: number): void {
  const w = heldItem(target);
  if (!w) {
    logAttack(ctx, tk('{attacker} hits {target}’s hand, but it holds no weapon.'), { attacker: atk.attackerName, target: target.name }, atk.gmOnly);
    return;
  }
  w.equipped = false;
  const meters = Math.max(0, (atk.net || 0) - 1) + extra;
  const { map, tok } = attackToken(ctx, atk, target.id);
  const from = attackToken(ctx, atk, atk.attackerId).tok;
  if (map && tok) {
    const cells = Math.round(meters / (Number(map.metersPerCell) || 1));
    dropMarker(map, from ? pushLanding(map, from, tok, cells) : { x: tok.x, y: tok.y }, w, ctx, atk.gmOnly);
  }
  logAttack(ctx, tk('{target}’s {weapon} flies {m} m away: no longer ready (SR5 p. 195).'), { target: target.name, weapon: biName(w as Named), m: meters }, atk.gmOnly);
}

/**
 * Move a character's token `meters` away from `from` (Push, Shove, a throw: Run & Gun p. 123-125), cell by cell along the line,
 * stopping before a wall or another token. Returns the meters it moved (null without both tokens on the map).
 */
function moveAway(ctx: ActionContext, atk: Attack, fromId: ActorId, target: Actor, meters: number): number | null {
  const { map, tok } = attackToken(ctx, atk, target.id);
  const from = attackToken(ctx, atk, fromId).tok;
  if (!map || !tok || !from) return null;
  const mpc = Number(map.metersPerCell) || 1;
  const cells = Math.round(meters / mpc);
  const at = pushLanding(map, from, tok, cells, (p) => (map.tokens || []).some((t) => t !== tok && Math.round(t.x) === p.x && Math.round(t.y) === p.y));
  const moved = Math.max(Math.abs(at.x - Math.round(tok.x)), Math.abs(at.y - Math.round(tok.y)));
  if (moved) {
    tok.x = at.x;
    tok.y = at.y;
    tok.status = (tok.status || []).filter((x) => x !== IN_COVER_STATUS); // a token that moves loses its cover (SR5 p. 166)
    foldDeployed(target); // and its bipod / tripod
  }
  return Math.round(moved * mpc * 10) / 10;
}

/** A damage soak attack from a throw (Run & Gun p. 123, 125): DV = the net hits, Physical (Stun when the armor beats it). */
function throwDamage(ctx: ActionContext, atk: Attack, from: Actor, to: Actor, dv: number): void {
  if (dv <= 0) return;
  const { tok } = attackToken(ctx, atk, to.id);
  pushAttack(ctx, {
    mapId: atk.mapId, kind: 'melee', attackerId: from.id, attackerName: from.name, targetId: to.id, targetTokenId: tok?.id || null, targetName: to.name,
    weaponName: { fr: 'Projection', en: 'Throw' }, hits: 0, dv, modifiedDv: dv, type: 'P', ap: 0, status: 'soak', ...(atk.gmOnly ? { gmOnly: true } : {}),
  });
}

/**
 * Push, Shove, Sacrifice Move, Throw Person, Sacrifice Throw after the defense (Run & Gun p. 123-125): positions, prone, holds, the
 * throw's damage. `atk.net` is the attack's net hits (≤ 0: it failed). Rooted Tree adds 1 to the Physical limit against the
 * pushes (p. 140).
 */
function resolveMove(ctx: ActionContext, atk: Attack, target: Actor): void {
  const action = atk.actionId ? ACTION_BY_ID[atk.actionId] : null;
  const attacker = atk.attackerId ? ctx.state.actors[atk.attackerId] : null;
  if (!action?.move || !attacker) return;
  const gmOnly = atk.gmOnly;
  const net = atk.net ?? atk.hits - (atk.defenseHits || 0);
  const str = attr(attacker, 'STR');
  const bod = attr(attacker, 'BOD');
  const limit = physicalLimit(target);
  const params = { attacker: attacker.name, target: target.name };
  const fall = (who: Actor, key: string, more: I18nParams = {}) => knockDown(ctx, who, atk.mapId, key, more, gmOnly);
  if (action.move === 'push') {
    if (net <= 0) return;
    const m = moveAway(ctx, atk, attacker.id, target, Math.max(1, (atk.reach || 0) + 1));
    logAttack(ctx, tk('{attacker} pushes {target} out of reach ({m} m, Run & Gun p. 123).'), { ...params, m: m ?? Math.max(1, (atk.reach || 0) + 1) }, gmOnly);
    return;
  }
  if (action.move === 'shove' || action.move === 'sacrifice-move') {
    const sac = action.move === 'sacrifice-move';
    if (net <= 0) {
      fall(attacker, tk('{target} trips and falls prone (Run & Gun p. 123).'));
      return;
    }
    const lim = limit + rootedTree(target);
    const total = str + (sac ? bod : 0);
    if (!beatsPhysicalLimit(total, net, lim)) {
      logAttack(ctx, tk('{attacker} meets a wall: {target} does not move ({total} + {n} net hit(s) do not beat Physical limit {limit}).'), { ...params, total, n: net, limit: lim }, gmOnly);
      return;
    }
    const m = moveAway(ctx, atk, attacker.id, target, net);
    logAttack(ctx, tk('{attacker} sends {target} {m} m back (Run & Gun p. 123).'), { ...params, m: m ?? net }, gmOnly);
    if (sac) {
      fall(target, tk('{target} falls prone.'));
      fall(attacker, tk('{target} falls prone.'));
    }
    return;
  }
  // Throw Person / Sacrifice Throw: from the attacker's grapple on the target.
  const sac = action.move === 'sacrifice-throw';
  const hold = holdBy(slice(ctx.state).holds, attacker.id, target.id);
  if (net <= 0) {
    if (sac) {
      // The opponent's net hits over the thrower's Physical limit (Run & Gun p. 125).
      const dv = Math.max(0, -net - physicalLimit(attacker));
      fall(attacker, tk('{target} throws itself down for nothing (Run & Gun p. 125).'));
      throwDamage(ctx, atk, target, attacker, dv);
    } else if (hold) {
      releaseHold(ctx, hold);
      logAttack(ctx, tk('{target} slips out of {attacker}’s throw and escapes the hold (Run & Gun p. 123).'), params, gmOnly);
    }
    return;
  }
  const total = str + (sac ? bod : 0);
  if (!beatsPhysicalLimit(total, net, limit)) {
    if (sac) {
      fall(target, tk('{target} falls prone.'));
      fall(attacker, tk('{target} falls prone.'));
      logAttack(ctx, tk('Both go down, no damage: {total} + {n} net hit(s) do not beat Physical limit {limit} (Run & Gun p. 125).'), { total, n: net, limit }, gmOnly);
    } else logAttack(ctx, tk('{target} is not thrown and stays in the hold: STR {total} + {n} net hit(s) do not beat Physical limit {limit} (Run & Gun p. 123).'), { ...params, total, n: net, limit }, gmOnly);
    return;
  }
  const max = throwDistance(net, str, attr(target, 'BOD'), sac);
  const m = max > 0 ? moveAway(ctx, atk, attacker.id, target, max) : 0;
  if (hold) releaseHold(ctx, hold);
  logAttack(ctx, tk('{attacker} throws {target} {m} m: {n} DV, prone (Run & Gun p. {page}).'), { ...params, m: m ?? max, n: net, page: sac ? 125 : 123 }, gmOnly);
  fall(target, tk('{target} falls prone.'));
  if (sac) fall(attacker, tk('{target} falls prone.'));
  throwDamage(ctx, atk, attacker, target, net);
}

/**
 * An ammo-specific called shot that hit (Run & Gun p. 116-118): Initiative lost, an enhanced Dirty Trick or Blast Out of Hands, a
 * Composure test, Flash Blind; Shredded Flesh's Bleedout waits for the soak; the rest is a log line for the GM.
 */
function applyAmmoShot(ctx: ActionContext, atk: Attack, target: Actor, shot: CalledShotDef): void {
  const fx = shot.fx!;
  const gmOnly = atk.gmOnly;
  const say = (key: string, params: I18nParams = {}) => logAttack(ctx, key, { target: target.name, shot: { t: shot.name }, page: shot.page, ...params }, gmOnly);
  if (fx.ini) {
    const score = loseInitiative(ctx, target.id, fx.ini, shot.en);
    say(score === null ? tk('{shot}: {target} would lose {n} Initiative in a fight (Run & Gun p. {page}).') : tk('{shot}: {target} loses {n} Initiative (Run & Gun p. {page}).'), { n: fx.ini });
  }
  if (fx.dirty) {
    target.afflictions = (target.afflictions || []).filter((a) => a.kind !== 'dirtyTrick');
    afflict(ctx, target, 'dirtyTrick', atk.attackerName, { turns: 2, value: fx.dirty, nextAction: true });
    say(tk('{shot}: {target} gets {n} dice on its next action (Run & Gun p. {page}).'), { n: fx.dirty });
  }
  if (fx.blastOut !== undefined) blastOutItem(ctx, atk, target, fx.blastOut);
  if (fx.flash) {
    afflict(ctx, target, 'blinded', atk.attackerName, { turns: 1, count: 2 });
    say(tk('{shot}: {target} is blinded, −8 on its actions this Combat Turn (Run & Gun p. {page}).'));
  }
  if (fx.fear) {
    const threshold = fx.fear.threshold === 'net' ? Math.max(1, atk.net || 0) : fx.fear.threshold;
    const hits = reflexTest(ctx, atk, target, ['CHA', 'WIL'], tk('Composure'), threshold);
    if (hits >= threshold) say(tk('{target} keeps its nerve ({hits} hit(s), threshold {n}).'), { hits, n: threshold });
    else if (fx.fear.fail === 'ini') {
      loseInitiative(ctx, target.id, 10, shot.en);
      say(tk('{shot}: {target} loses its nerve, −10 Initiative (Run & Gun p. {page}).'));
    } else if (fx.fear.fail === 'shaken') {
      afflict(ctx, target, 'shaken', atk.attackerName, { turns: 1 });
      say(tk('{shot}: {target} is shaken, −1 on its actions (Run & Gun p. {page}).'));
    } else say(tk('{shot}: {target} loses its nerve and turns toward the attacker’s side (the GM, Run & Gun p. {page}).'));
  }
  if (fx.gm) say(tk('{shot} on {target}: {effect} (Run & Gun p. {page}).'), { effect: { t: shot.note } });
}

/**
 * A called shot at a character that hit (net hits > 0, SR5 p. 195-196): Blast Out of Hands, Dirty Trick, Knock Down and Shake Up
 * take effect here; Vitals / Harder Knock changed the DV / type at the roll; Splitting the Damage is applied at the soak.
 */
function applyCharacterShot(ctx: ActionContext, atk: Attack, target: Actor, shot: CalledShotDef): void {
  const gmOnly = atk.gmOnly;
  const attacker = atk.attackerId ? ctx.state.actors[atk.attackerId] : null;
  const net = atk.net || 0;
  if (shot.fx) applyAmmoShot(ctx, atk, target, shot);
  else if (shot.id === 'blast-out') blastOutItem(ctx, atk, target, 0);
  else if (shot.id === 'dirty-trick') {
    const def = AFFLICTIONS.dirtyTrick;
    const list = (target.afflictions = (Array.isArray(target.afflictions) ? target.afflictions : []).filter((a) => a.kind !== 'dirtyTrick'));
    list.push({ id: ctx.uid('aff'), kind: 'dirtyTrick', source: atk.attackerName, sourceEn: atk.attackerName, ts: ctx.now, until: untilFor(ctx.state.combat, ctx.now, { turns: def.turns }), nextAction: true });
    logAttack(ctx, tk('Dirty trick: {target} gets −4 dice on its next action (SR5 p. 195).'), { target: target.name }, gmOnly);
  } else if (shot.id === 'knock-down') {
    if (atk.glitch === 'critical') return; // only the attacker falls (handled with the glitch)
    const str = attacker ? attr(attacker, 'STR') : 0;
    const limit = physicalLimit(target);
    if (beatsPhysicalLimit(str, net, limit)) {
      atk.knockdown = true;
      knockDown(ctx, target, atk.mapId, tk('{target} is knocked down: STR {str} + {n} net hit(s) beat Physical limit {limit} (SR5 p. 195).'), { str, n: net, limit }, gmOnly);
    } else logAttack(ctx, tk('{target} stays standing: STR {str} + {n} net hit(s) do not beat Physical limit {limit}.'), { target: target.name, str, n: net, limit }, gmOnly);
  } else if (shot.id === 'shake-up') {
    const score = loseInitiative(ctx, target.id, 5, 'Shake Up');
    if (score !== null && score < 0) logAttack(ctx, tk('{target} is below 0 Initiative: it loses its last Action Phase of the pass (SR5 p. 196).'), { target: target.name }, gmOnly);
  } else if (shot.id === 'break-weapon') breakWeapon(ctx, atk, target);
  else if (shot.id === 'disarm') disarm(ctx, atk, target, attacker);
  else if (shot.id === 'entanglement') entangle(ctx, atk, target, attacker);
  else if (shot.id === 'feint') feint(ctx, atk, target);
  else if (shot.id === 'pin') pin(ctx, atk, target, attacker);
  else if (shot.id === 'reversal' && attacker) {
    // The grapple the target holds the attacker in (checked at the roll; it may have ended meanwhile).
    const hold = holdBy(slice(ctx.state).holds, target.id, attacker.id);
    if (hold) reverseHold(ctx, hold, net, gmOnly);
  }
}

/** Knock Down with a glitched attack roll (SR5 p. 195): a glitch, the attacker falls too; a critical glitch, only the attacker. */
function knockDownGlitch(ctx: ActionContext, atk: Attack): void {
  if (atk.calledShot !== 'knock-down' || !atk.glitch || !atk.attackerId) return;
  const attacker = ctx.state.actors[atk.attackerId];
  if (!attacker) return;
  knockDown(ctx, attacker, atk.mapId, atk.glitch === 'critical'
    ? tk('Critical glitch: {target} falls instead of knocking the opponent down (SR5 p. 195).')
    : tk('Glitch: {target} falls too (SR5 p. 195).'), {}, atk.gmOnly);
}

/**
 * Subduing (SR5 p. 195) and Clinch (Run & Gun p. 119) after the defense. Subduing: STR + net hits above the defender's Physical
 * limit → a subdue hold of `net` (token « entravé »); against a target already held, the net hits (negative on a miss) tighten or
 * loosen the hold. Clinch: a clinch hold (Superior Position).
 */
function resolveGrapple(ctx: ActionContext, atk: Attack, target: Actor): void {
  if (atk.actionId !== 'subduing' && atk.actionId !== 'clinch') return;
  const attacker = atk.attackerId ? ctx.state.actors[atk.attackerId] : null;
  if (!attacker) return;
  const gmOnly = atk.gmOnly;
  const net = atk.net || 0;
  const s = slice(ctx.state);
  const mine = holdBy(s.holds, attacker.id, target.id);
  const params = { attacker: attacker.name, target: target.name };
  if (atk.actionId === 'subduing' && mine?.kind === 'subdue') {
    mine.net += net;
    if (mine.net <= 0) {
      releaseHold(ctx, mine);
      logAttack(ctx, tk('{target} breaks {attacker}’s hold.'), params, gmOnly);
    } else logAttack(ctx, tk('{attacker} tightens the hold on {target}: {n} net hit(s).'), { ...params, n: mine.net }, gmOnly);
    return;
  }
  if (net <= 0) return;
  // Somebody else's grapple on the target ends: a character is held by one opponent at a time (an entanglement or a pin stays).
  const other = s.holds!.find((h) => h.heldId === target.id && isGrapple(h)) || null;
  if (atk.actionId === 'clinch') {
    if (mine) return;
    if (other) releaseHold(ctx, other);
    s.holds!.push({ id: ctx.uid('hold'), kind: 'clinch', holderId: attacker.id, holderName: attacker.name, heldId: target.id, heldName: target.name, net, mapId: atk.mapId, ts: ctx.now, ...(gmOnly ? { gmOnly: true } : {}) });
    logAttack(ctx, tk('{attacker} clinches {target}: Superior Position (+2 dice), {target} cannot move away (Run & Gun p. 119).'), params, gmOnly);
    return;
  }
  const str = attr(attacker, 'STR');
  const limit = physicalLimit(target);
  if (!beatsPhysicalLimit(str, net, limit)) {
    logAttack(ctx, tk('{attacker} grabs {target} but cannot pin it: STR {str} + {n} net hit(s) do not beat Physical limit {limit}.'), { ...params, str, n: net, limit }, gmOnly);
    return;
  }
  if (mine) releaseHold(ctx, mine); // a clinch becomes a subdue hold
  else if (other) releaseHold(ctx, other);
  s.holds!.push({ id: ctx.uid('hold'), kind: 'subdue', holderId: attacker.id, holderName: attacker.name, heldId: target.id, heldName: target.name, net, mapId: atk.mapId, ts: ctx.now, ...(gmOnly ? { gmOnly: true } : {}) });
  setActorStatus(ctx, target.id, atk.mapId, SUBDUED_STATUS, true);
  logAttack(ctx, tk('{attacker} subdues {target} ({n} net hit(s)): no action needing movement; keeping the hold takes a Complex Action each Action Phase (SR5 p. 195).'), { ...params, n: net }, gmOnly);
}

/** Damage Value and type of a weapon (or a launcher's ammunition profile) for this actor: { dv: number|null, type }. */
function weaponDamage(actor: Actor, w: Loose | null): { dv: number | null; type: DamageType } {
  // A melee weapon on a vehicle hits with the vehicle's Body for Strength (shared/mounts.ts); an implant weapon in a
  // cyberlimb with the limb's Strength (SR5 p. 456, shared/cyberlimbs.ts).
  const v = w?.vehicleId ? vehicleOf(actor, w.vehicleId) : null;
  const p = parseDamage(w?.damage, v ? ({ attributes: { STR: vehicleStrength(v) } } as unknown as Actor) : attackerFor(actor, w as { augId?: string } | null));
  return { dv: Number.isFinite(p.value) ? p.value : null, type: p.type as DamageType };
}
const apOf = (w: { ap?: unknown } | null | undefined): number => {
  const n = Number(String(w?.ap ?? '0').replace(/[^-+\d]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

// ---------------------------------------------------------------------------------------------------------------------
// Vehicles (SR5 p. 199-205, 266): vehicle targets, ramming, vehicle damage and the jumped-in rigger's biofeedback
// ---------------------------------------------------------------------------------------------------------------------

const bonusOf = (lines: PlanLine[]): RollBonusLine[] => lines.filter((l) => l.value).map((l) => ({ label: l.label, value: l.value }));
const limitBreakdown = (lines: PlanLine[]): string => lines.map((l, i) => (i ? `${l.label} ${l.value >= 0 ? '+' : '−'}${Math.abs(l.value)}` : `${l.label} ${l.value}`)).join(' + ');

/**
 * Called when an attack with `onHit` hits (a slap patch or a syringe on an unwilling target, SR5 p. 451): registered by 35-gear at
 * load time, so this module does not import it. A hook must not throw (errors are logged).
 */
export const attackHitHooks: Array<(ctx: ActionContext, atk: Attack) => void> = [];
function runHitHooks(ctx: ActionContext, atk: Attack): void {
  if (!atk.onHit) return;
  for (const fn of attackHitHooks) {
    try {
      fn(ctx, atk);
    } catch (err) {
      console.error('[attacks] hit hook:', (err as Error).message);
    }
  }
}

/**
 * A toxin delivered to one target (an injection: syringe, chem patch, 35-gear): a 'toxin' attack waiting for the target's Toxin
 * Resistance Test (doToxin). Returns the attack.
 */
export function addToxinAttack(ctx: ActionContext, o: { attacker: Actor | null; target: Actor; toxinId: string; mapId?: string | null; weaponName: BiName; gmOnly?: boolean }): Attack {
  const toxin = TOXIN_BY_ID[o.toxinId];
  if (!toxin) ctx.fail('Unknown toxin');
  const map = o.mapId ? ctx.state.maps?.[o.mapId] || null : mapFor(ctx, null);
  const gmOnly = !!o.gmOnly || (o.target.type === 'npc' && !!o.target.hidden);
  return pushAttack(ctx, {
    mapId: map?.id || null, kind: 'toxin', attackerId: o.attacker?.id || null, attackerName: o.attacker?.name || '', targetId: o.target.id,
    targetTokenId: tokenOf(map, o.target.id)?.id || null, targetName: o.target.name, weaponName: o.weaponName, hits: 0,
    toxinId: toxin.id, toxinName: { fr: toxin.name, en: toxin.en }, dv: toxin.power, modifiedDv: toxin.power, type: toxin.effects.includes('physical') ? 'P' : 'S',
    ap: toxin.penetration, status: 'soak', ...(gmOnly ? { gmOnly: true } : {}),
  });
}

/** Push an attack to the list (34-vehicles: ramming, crashes, chase rams). */
export function pushAttack(ctx: ActionContext, atk: Omit<Attack, 'id' | 'ts'> & { id?: string }): Attack {
  return push<Attack>(ctx.state, slice(ctx.state).list, { ...atk, id: atk.id || ctx.uid('atk'), ts: ctx.now } as Attack, MAX_ATTACKS);
}
export { logAttack };

/** Dice of the vehicle's safety systems for somebody aboard, on an attack that is a crash or a ram. */
export function safetyOf(state: TableState, owner: Actor, vehicle: Vehicle, actorId: string): { safety?: number } {
  const safety = safetyDice(vehicle, actorId, driverOf(state, owner, vehicle)?.id);
  return safety ? { safety } : {};
}

/**
 * A soak attack against a vehicle (blast, crash, chase ram): Body + Armor, no defense. `ap` modifies the vehicle's armor.
 */
export function addVehicleSoak(ctx: ActionContext, o: { owner: Actor; vehicle: Vehicle; dv: number; ap?: number; attacker?: Actor | null; attackerName?: string; weaponName: BiName; mapId?: string | null; tokenId?: string | null; gmOnly?: boolean; electric?: boolean }): Attack {
  return pushAttack(ctx, {
    mapId: o.mapId ?? null, kind: 'blast', attackerId: o.attacker?.id || null, attackerName: o.attackerName || o.attacker?.name || '—', targetId: o.owner.id,
    targetTokenId: o.tokenId ?? null, targetName: o.vehicle.name, weaponName: o.weaponName, hits: 0, dv: o.dv, modifiedDv: o.dv, type: 'P', ap: o.ap || 0,
    vehicle: { vehicleId: o.vehicle.id, name: o.vehicle.name }, status: 'soak', ...(o.electric ? { electric: true } : {}), ...(o.gmOnly || (o.owner.type === 'npc' && o.owner.hidden) ? { gmOnly: true } : {}),
  });
}

/** Biofeedback soak attack against a jumped-in rigger (WIL + Firewall; hot sim Physical, cold sim Stun — SR5 p. 229, 266). */
/**
 * The people aboard a vehicle that an area attack or a ram hits resist the same damage (Damage and Passengers, SR5 p. 205),
 * the vehicle's Armor added to theirs (the chassis protects them). One soak attack each; none when nobody is aboard.
 */
export function addPassengerSoaks(ctx: ActionContext, o: { owner: Actor; vehicle: Vehicle; dv: number; ap: number; type?: DamageType; weaponName: BiName; attacker?: Actor | null; attackerName?: string; mapId?: string | null; gmOnly?: boolean; /** A crash or a ram, not a weapon: the safety systems help (R5 p. 156, 159). */ crash?: boolean }): Attack[] {
  const out: Attack[] = [];
  if (o.dv <= 0) return out;
  const armor = vehicleStats(o.vehicle).armor + (o.crash ? 0 : personalArmor(o.vehicle));
  const moving = vehicleMoving(ctx.state, o.owner, o.vehicle);
  for (const a of occupantsOf(ctx.state, o.owner, o.vehicle)) {
    const hidden = !!o.gmOnly || (a.type === 'npc' && !!a.hidden);
    out.push(push<Attack>(ctx.state, slice(ctx.state).list, {
      id: ctx.uid('atk'), ts: ctx.now, mapId: o.mapId ?? null, kind: 'blast', attackerId: o.attacker?.id || null, attackerName: o.attackerName || o.attacker?.name || o.vehicle.name,
      targetId: a.id, targetTokenId: null, targetName: a.name, weaponName: o.weaponName, hits: 0, dv: o.dv, modifiedDv: o.dv, type: o.type || 'P', ap: o.ap,
      passenger: { ownerId: o.owner.id, vehicleId: o.vehicle.id, name: o.vehicle.name, armor, moving }, status: 'soak', ...(o.crash ? safetyOf(ctx.state, o.owner, o.vehicle, a.id) : {}), ...(hidden ? { gmOnly: true } : {}),
    }, MAX_ATTACKS));
  }
  if (out.length) logAttack(ctx, tk('Everyone aboard {vehicle} takes it too ({n}).'), { vehicle: biName(o.vehicle), n: out.length }, o.gmOnly);
  return out;
}

function addFeedback(ctx: ActionContext, rigger: Actor, dv: number, what: BiName, gmOnly?: boolean): Attack {
  const persona = ctx.state.matrix?.personas?.[rigger.id];
  const type: DamageType = persona?.online && persona.mode === 'hot' ? 'P' : 'S';
  return pushAttack(ctx, {
    mapId: null, kind: 'blast', attackerId: null, attackerName: '—', targetId: rigger.id, targetTokenId: null, targetName: rigger.name, weaponName: what,
    hits: 0, dv, modifiedDv: dv, type, ap: 0, feedback: true, status: 'soak', ...(gmOnly ? { gmOnly: true } : {}),
  });
}

/**
 * Fill boxes of a vehicle's condition monitor (vehicles ignore Stun). A jumped-in rigger resists half of it as biofeedback,
 * and dumpshock (6 DV) when the vehicle is destroyed under them (SR5 p. 266). The vehicle's tokens get the « détruit » marker.
 */
export function damageVehicle(ctx: ActionContext, owner: Actor, v: Vehicle, boxes: number, { gmOnly }: { gmOnly?: boolean } = {}): void {
  const n = Math.max(0, Math.round(boxes));
  if (!n) return;
  const max = vehicleMonitor(v);
  const was = vehicleDestroyed(v);
  v.damage = Math.min(max, (Number(v.damage) || 0) + n);
  const now = vehicleDestroyed(v);
  const hidden = gmOnly || (owner.type === 'npc' && !!owner.hidden);
  ctx.log({
    kind: 'combat', userId: ctx.user.id, author: v.name, ...(hidden ? { gmOnly: true } : {}),
    i18n: now && !was
      ? { key: tk('{vehicle} takes {n} box(es) of damage — destroyed!'), params: { vehicle: biName(v), n } }
      : { key: tk('{vehicle} takes {n} box(es) of damage ({d}/{max}).'), params: { vehicle: biName(v), n, d: v.damage, max } },
  });
  if (now !== was) {
    for (const m of Object.values<GameMap>(ctx.state.maps || {})) {
      for (const t of m?.tokens || []) {
        if (t.actorId !== owner.id || t.vehicleId !== v.id) continue;
        const kept = (t.status || []).filter((s) => s !== 'détruit');
        t.status = now ? [...kept, 'détruit'] : kept;
      }
    }
    for (const e of ctx.state.combat?.entries || []) if (e.kind === 'drone' && e.vehicleId === v.id) e.down = now;
  }
  const rigger = controlOf(v) === 'rigged' ? driverOf(ctx.state, owner, v) : null;
  if (!rigger) return;
  addFeedback(ctx, rigger, Math.ceil(n / 2), { fr: `Biofeedback (${v.name})`, en: `Biofeedback (${v.name})` }, hidden);
  if (now && !was) addFeedback(ctx, rigger, 6, { fr: `Choc de déconnexion (${v.name})`, en: `Dumpshock (${v.name})` }, hidden);
  logAttack(ctx, tk('{rigger} is jumped into {vehicle}: biofeedback to resist.'), { rigger: rigger.name, vehicle: biName(v) }, hidden);
}

/**
 * A called shot at a vehicle component landed (Run & Gun p. 115): its breakdown is set; an antenna shot cuts a remote
 * control (the autopilot takes over, SR5 p. 202).
 */
function applyCalledShot(ctx: ActionContext, owner: Actor, v: Vehicle, atk: Attack): void {
  const shot = atk.calledShot ? CALLED_SHOT_BY_ID[atk.calledShot] : null;
  if (!shot) return;
  v.breakdowns = withBreakdown(v.breakdowns, shot);
  const hidden = atk.gmOnly || (owner.type === 'npc' && !!owner.hidden);
  logAttack(ctx, tk('{vehicle}: {part} hit — {effect}'), { vehicle: biName(v), part: { t: shot.label }, effect: { t: shot.note } }, hidden);
  if (shot.effect === 'antenna' && controlOf(v) === 'remote') {
    v.control = vehicleStats(v).pilot > 0 ? 'auto' : 'manual';
    if (v.control === 'manual') delete v.control;
    logAttack(ctx, tk('{vehicle} loses its remote control link.'), { vehicle: biName(v) }, hidden);
  }
}

/** The vehicle of a vehicle attack (fails when it was sold / removed meanwhile). */
function attackVehicle(ctx: ActionContext, atk: Attack): { owner: Actor; vehicle: Vehicle } {
  const owner = actorOf(ctx, atk.targetId);
  const vehicle = vehicleOf(owner, atk.vehicle?.vehicleId);
  if (!vehicle) ctx.fail('Vehicle not found');
  return { owner, vehicle };
}

/**
 * Defense of a vehicle (SR5 p. 205): the driver's REA + INT (evasive driving: + INT, −10 initiative; not against a ram),
 * a drone on its own Pilot + Maneuvering [Handling]. A ram is opposed with REA + INT [Handling] (p. 203).
 */
function doVehicleDefend(ctx: ActionContext, atk: Attack, { options = [], modifier = 0, explode = false }: ResolveOpts): PerformedRoll {
  const { owner, vehicle } = attackVehicle(ctx, atk);
  if (!mayControl(ctx, owner, vehicle)) ctx.fail('Only the target\'s player (or the GM) can defend');
  const driver = driverOf(ctx.state, owner, vehicle);
  const c = controllerInfo(ctx.state, driver);
  const plan = vehicleDefensePlan(vehicle, c, driver);
  const bonus: RollBonusLine[] = bonusOf(plan.bonus);
  if (atk.defenseMod) bonus.push({ label: atk.defenseLabel || tk('fire mode'), value: atk.defenseMod });
  if (atk.actionDefense) bonus.push({ label: atk.actionName || tk('action'), value: atk.actionDefense });
  const evasive = options.includes('evasive') && !atk.ram && plan.roller.kind === 'driver' && !!driver;
  if (evasive) bonus.push({ label: tk('evasive driving'), value: attr(driver, 'INT') });
  const vehicleInfo = { vehicleId: vehicle.id, name: vehicle.name, test: 'defense' };
  let roll: PerformedRoll;
  if (plan.roller.kind === 'driver' && driver) {
    const lim = atk.ram ? controlLimit(vehicle, controlOf(vehicle), c) : null;
    roll = performRoll(ctx, {
      actorId: driver.id, attr: 'REA', attr2: 'INT', test: 'defense', label: tk('Vehicle defense'), modifier: int(modifier, -30, 30), explode: !!explode,
    }, {
      zeroOk: true, bonus, logExtra: { attackId: atk.id, defense: true, vehicle: vehicleInfo },
      ...(lim ? { limitAdjust: { replace: lim.limit, label: lim.label, breakdown: limitBreakdown(lim.lines) } } : {}),
    });
    if (evasive) spendInitiative(ctx, driver.id, 10, tk('evasive driving'));
  } else {
    const r = plan.roller.kind === 'pilot' ? plan.roller : { pool: 0, lines: [] };
    roll = performRoll(ctx, { label: tk('Vehicle defense'), modifier: int(modifier, -30, 30) }, {
      zeroOk: true, bonus, basePool: { pool: r.pool, parts: r.lines.map((l) => `${l.label} ${l.value}`) }, author: vehicle.name,
      limitAdjust: { replace: plan.limit, label: plan.limitLabel, breakdown: limitBreakdown(plan.limitLines) },
      logExtra: { attackId: atk.id, defense: true, actorId: owner.id, vehicle: vehicleInfo },
    });
  }
  // A stunt of this turn: hits to avoid the attack (Rigger 5.0 p. 180).
  atk.defenseHits = roll.hits + (chaseVehicleOf(ctx.state, owner.id, vehicle.id)?.turn?.dodge || 0);
  atk.defenseLogId = roll.logId;
  settleVehicleDefense(ctx, atk);
  return roll;
}

/** What `atk.hits` against `atk.defenseHits` does to a vehicle: avoided, or a hit waiting for the soak. */
function settleVehicleDefense(ctx: ActionContext, atk: Attack): void {
  const { owner, vehicle } = attackVehicle(ctx, atk);
  atk.net = atk.hits - (atk.defenseHits || 0);
  if (atk.net <= 0) {
    atk.status = 'missed';
    atk.resolvedTs = ctx.now;
    logAttack(ctx, tk('{target} avoids {attacker}\'s attack.'), { target: atk.targetName, attacker: atk.attackerName }, atk.gmOnly);
  } else if (atk.noDamage || atk.dv === null) {
    atk.status = 'done';
    atk.resolvedTs = ctx.now;
    logAttack(ctx, tk('{attacker} succeeds against {target}: {n} net hit(s).'), { attacker: atk.attackerName, target: atk.targetName, n: atk.net }, atk.gmOnly);
  } else if (atk.calledShot && CALLED_SHOT_BY_ID[atk.calledShot]?.dvLimit === 0) {
    // Door lock / window motor: no damage, the effect alone (Run & Gun p. 115).
    atk.status = 'done';
    atk.resolvedTs = ctx.now;
    atk.damage = 0;
    applyCalledShot(ctx, owner, vehicle, atk);
  } else {
    atk.status = 'soak';
    const cap = atk.calledShot ? CALLED_SHOT_BY_ID[atk.calledShot]?.dvLimit : null;
    atk.modifiedDv = cap ? Math.min(cap, atk.dv + atk.net) : atk.dv + atk.net;
    logAttack(ctx, tk('{attacker} hits {target}: DV {dv}{type}, AP {ap}.'), { attacker: atk.attackerName, target: atk.targetName, dv: atk.modifiedDv, type: atk.type, ap: atk.ap }, atk.gmOnly);
    // A ram shakes everyone aboard too (SR5 p. 205): AP −6 against characters (p. 203).
    if (atk.ram) addPassengerSoaks(ctx, { owner, vehicle, dv: atk.modifiedDv, ap: -6, crash: true, weaponName: atk.weaponName || { fr: 'Éperonnage', en: 'Ramming' }, attackerName: atk.attackerName, mapId: atk.mapId, gmOnly: atk.gmOnly });
  }
  if (atk.ram && atk.net > 0) ramBacklash(ctx, atk);
}

/**
 * Damage resistance of a vehicle (SR5 p. 199, 205): Body + Armor (modified by AP). A modified DV below the modified Armor
 * does nothing, and so does Stun damage unless it is electrical.
 */
function doVehicleSoak(ctx: ActionContext, atk: Attack, { modifier = 0 }: ResolveOpts): PerformedRoll | null {
  const { owner, vehicle } = attackVehicle(ctx, atk);
  if (!mayControl(ctx, owner, vehicle)) ctx.fail('Only the target\'s player (or the GM) can resist the damage');
  const st = vehicleStats(vehicle);
  const armor = Math.max(0, st.armor + (atk.ap || 0));
  const stunt = chaseVehicleOf(ctx.state, owner.id, vehicle.id)?.turn?.soak || 0; // Rigger 5.0 p. 180
  const dv = atk.modifiedDv ?? atk.dv ?? 0;
  const done = (boxes: number, hits: number, logId?: string) => {
    atk.soakHits = hits;
    if (logId) atk.soakLogId = logId;
    atk.damage = boxes;
    atk.damageType = 'P';
    atk.status = 'done';
    atk.resolvedTs = ctx.now;
  };
  if ((atk.type === 'S' && !atk.electric) || dv < armor) {
    done(0, 0);
    logAttack(ctx, atk.type === 'S' && !atk.electric
      ? tk('{target} ignores Stun damage (vehicle).')
      : tk('{target}: DV {dv} under its armor ({armor}), no damage.'), { target: atk.targetName, dv, armor }, atk.gmOnly);
    return null;
  }
  const roll = performRoll(ctx, { label: tk('Vehicle damage resistance'), modifier: int(modifier, -30, 30), limit: null }, {
    zeroOk: true, ...(stunt ? { bonus: [{ label: tk('Stunt'), value: stunt }] } : {}),
    basePool: { pool: st.body + armor, parts: [`Body ${st.body}`, `armor ${st.armor}`, ...(atk.ap ? [`AP ${atk.ap > 0 ? '+' : '−'}${Math.abs(atk.ap)}`] : [])] },
    author: vehicle.name, logExtra: { attackId: atk.id, soak: true, actorId: owner.id, vehicle: { vehicleId: vehicle.id, name: vehicle.name, test: 'soak' } },
  });
  const boxes = Math.max(0, dv - roll.hits);
  done(boxes, roll.hits, roll.logId);
  if (boxes > 0) {
    damageVehicle(ctx, owner, vehicle, boxes, { gmOnly: atk.gmOnly });
    applyCalledShot(ctx, owner, vehicle, atk);
  } else logAttack(ctx, tk('{target} resists it all ({dv}{type}).'), { target: atk.targetName, dv, type: 'P' }, atk.gmOnly);
  return roll;
}

/** A ram that hit: the ramming vehicle resists half the base DV (SR5 p. 203); both drivers owe a Vehicle Test (2 / 3). */
function ramBacklash(ctx: ActionContext, atk: Attack): void {
  const rammer = atk.attackerId ? ctx.state.actors[atk.attackerId] : null;
  const v = vehicleOf(rammer, atk.ram?.vehicleId);
  if (!rammer || !v) return;
  const map = atk.mapId ? ctx.state.maps?.[atk.mapId] || null : null;
  // Its own damage does not count the ram plate (Rigger 5.0 p. 161).
  const dv = atk.ram?.self ?? Math.ceil((atk.dv || 0) / 2);
  addVehicleSoak(ctx, {
    owner: rammer, vehicle: v, dv, attacker: rammer, weaponName: { fr: 'Éperonnage', en: 'Ramming' },
    mapId: atk.mapId, tokenId: vehicleToken(map, rammer.id, v.id)?.id || null, gmOnly: atk.gmOnly,
  });
  addPassengerSoaks(ctx, { owner: rammer, vehicle: v, dv, ap: -6, crash: true, weaponName: { fr: 'Éperonnage', en: 'Ramming' }, attacker: rammer, attackerName: v.name, mapId: atk.mapId, gmOnly: atk.gmOnly });
  logAttack(ctx, atk.vehicle
    ? tk('Ram: {rammer} must pass a Vehicle Test (2) and {target} a Vehicle Test (3), or lose control.')
    : tk('Ram: {rammer} must pass a Vehicle Test (2) or lose control.'), { rammer: v.name, target: atk.targetName }, atk.gmOnly);
}

/** Biofeedback soak: WIL + Firewall of the rigger's device, no armor (SR5 p. 229). */
function doFeedbackSoak(ctx: ActionContext, atk: Attack, target: Actor, { modifier = 0, explode = false }: ResolveOpts): PerformedRoll {
  const fw = Math.max(0, Number(target.matrix?.firewall) || 0);
  const roll = performRoll(ctx, {
    actorId: target.id, attr: 'WIL', test: 'biofeedback', label: tk('Biofeedback'), applyWounds: false, limit: null, modifier: int(modifier, -30, 30), explode: !!explode,
  }, { zeroOk: true, bonus: fw ? [{ label: 'Firewall', value: fw }] : [], logExtra: { attackId: atk.id, soak: true } });
  const dv = atk.modifiedDv ?? atk.dv ?? 0;
  const boxes = Math.max(0, dv - roll.hits);
  atk.soakHits = roll.hits;
  atk.soakLogId = roll.logId;
  atk.damage = boxes;
  atk.damageType = atk.type;
  atk.status = 'done';
  atk.resolvedTs = ctx.now;
  if (boxes > 0) applyDamage(ctx, target, boxes, atk.type);
  else logAttack(ctx, tk('{target} resists it all ({dv}{type}).'), { target: atk.targetName, dv, type: atk.type }, atk.gmOnly);
  return roll;
}

/**
 * Vehicle-mounted weapon (SR5 p. 183-184, 238): the roll payload / internal options from the control mode — Gunnery + AGI
 * (manual), + LOG (remote, jumped in: + control rig to the Accuracy, remote: max Data Processing), the drone's Pilot +
 * Targeting (autopilot), passive targeting [Sensor]. Fails when the drone has no Targeting autosoft for the weapon.
 */
function gunneryOptions(ctx: ActionContext, owner: Actor, weapon: Loose, passive: boolean): { payload: Partial<RollPayload>; internal: RollInternal; vehicle: Vehicle } {
  const vehicle = vehicleOf(owner, weapon.vehicleId);
  if (!vehicle) ctx.fail('Vehicle not found');
  if (vehicleDestroyed(vehicle)) ctx.fail('{vehicle} is destroyed', { vehicle: biName(vehicle) });
  if ((passive || controlOf(vehicle) !== 'manual') && handOnlyMount(vehicle, weapon as { mountId?: string })) ctx.fail('The mount of {weapon} is only fired by hand, by someone aboard', { weapon: biName(weapon) });
  const driver = driverOf(ctx.state, owner, vehicle);
  const c = driver ? controllerInfo(ctx.state, driver) : NO_CONTROLLER;
  const plan = gunneryPlan(effectiveVehicle(ctx.state, owner, vehicle), weapon as { name: string }, c, driver, { passive });
  if (plan.impossible) ctx.fail('{vehicle} has no Targeting autosoft for {weapon}', { vehicle: biName(vehicle), weapon: biName(weapon) });
  const internal: RollInternal = {
    bonus: bonusOf(plan.bonus),
    // A mounted weapon: the vehicle's Body instead of 1 + STR/3 for recoil (SR5 p. 176).
    recoilMount: { label: tk('Body'), value: vehicleStats(vehicle).body },
    limitAdjust: { replace: plan.limitReplace, add: plan.limitAdd, max: plan.limitMax, ...(plan.limitLabel !== 'accuracy' ? { label: plan.limitLabel } : {}) },
  };
  const payload: Partial<RollPayload> = { skillId: null, attr: null };
  if (plan.roller.kind === 'pilot') {
    internal.basePool = { pool: plan.roller.pool, parts: plan.roller.lines.map((l) => `${l.label} ${l.value}`) };
    internal.author = vehicle.name;
    // Its own recoil count (SR5 p. 175: recoil is the shooter's), on its tracker entry.
    const droneEntry = ctx.state.combat?.active ? ctx.state.combat.entries.find((e) => e.kind === 'drone' && e.vehicleId === vehicle.id && !e.out) : null;
    if (droneEntry) internal.recoilEntryId = droneEntry.id;
    payload.explode = false; // a drone has no Edge
  } else {
    payload.attr = plan.roller.attr;
    // Someone else remote-controls / rigs the vehicle: its weapons are theirs to fire (the owner may still man a mount aboard).
    if (driver && driver.id !== owner.id && controlOf(vehicle) !== 'manual') ctx.fail('{driver} controls {vehicle}: only they can fire its weapons', { driver: driver.name, vehicle: biName(vehicle) });
  }
  return { payload, internal, vehicle };
}

/**
 * Direct combat spell (SR5 p. 283): the target resists with BOD (physical spell) or WIL (mana spell); the net hits are the
 * damage, with no soak and no armor. A non-combat spell (noDamage, SR5 pp. 285-292) is resisted the same way with its
 * attributes (LOG + WIL…): the net hits are the spell's success, the GM applies the effect.
 */
function doResistSpell(ctx: ActionContext, atk: Attack, target: Actor, { modifier = 0, explode = false }: ResolveOpts = {}): PerformedRoll {
  const sp = atk.spell!;
  const labelI18n: I18nEntry = sp.resist2
    ? { key: tk('Resist {spell} ({attr} + {attr2})'), params: { spell: atk.weaponName || '', attr: { t: sp.resist }, attr2: { t: sp.resist2 } } }
    : { key: tk('Resist {spell} ({attr})'), params: { spell: atk.weaponName || '', attr: { t: sp.resist } } };
  const roll = performRoll(ctx, {
    actorId: target.id, attr: sp.resist, ...(sp.resist2 ? { attr2: sp.resist2 } : {}), label: tk('Resist the spell'), limit: null, modifier: int(modifier, -30, 30), explode: !!explode,
  }, { zeroOk: true, logExtra: { attackId: atk.id, defense: true, labelI18n } });
  atk.defenseHits = roll.hits;
  atk.defenseLogId = roll.logId;
  settleSpellResistance(ctx, atk, target);
  return roll;
}

/** What `atk.hits` against `atk.defenseHits` does for a resisted spell: resisted, the net hits, or the damage at once. */
function settleSpellResistance(ctx: ActionContext, atk: Attack, target: Actor): void {
  atk.net = atk.hits - (atk.defenseHits || 0);
  atk.resolvedTs = ctx.now;
  if (atk.net <= 0) {
    atk.status = 'missed';
    logAttack(ctx, tk('{target} resists {spell}.'), { target: atk.targetName, spell: atk.weaponName || '' }, atk.gmOnly);
    return;
  }
  atk.status = 'done';
  if (atk.noDamage) {
    logAttack(ctx, tk('{attacker}’s {spell} affects {target}: {n} net hit(s).'), { attacker: atk.attackerName, spell: atk.weaponName || '', target: atk.targetName, n: atk.net }, atk.gmOnly);
    return;
  }
  atk.damage = atk.net;
  atk.damageType = atk.type;
  applyDamage(ctx, target, atk.net, atk.type);
  checkKnockdown(ctx, atk, target, atk.net);
}

/** Astral combat (SR5 p. 315): the target defends with Intuition + Logic (no active defense), then soaks. */
function doAstralDefense(ctx: ActionContext, atk: Attack, target: Actor, { modifier = 0, explode = false }: ResolveOpts = {}): PerformedRoll {
  const roll = performRoll(ctx, {
    actorId: target.id, attr: 'INT', attr2: 'LOG', label: tk('Astral defense'), limit: null, modifier: int(modifier, -30, 30), explode: !!explode,
  }, { zeroOk: true, logExtra: { attackId: atk.id, defense: true } });
  atk.defenseHits = roll.hits;
  atk.defenseLogId = roll.logId;
  settleAstralDefense(ctx, atk);
  return roll;
}

/** What `atk.hits` against `atk.defenseHits` does in astral combat: avoided, or a hit waiting for the soak. */
function settleAstralDefense(ctx: ActionContext, atk: Attack): void {
  atk.net = atk.hits - (atk.defenseHits || 0);
  if (atk.net <= 0) {
    atk.status = 'missed';
    atk.resolvedTs = ctx.now;
    logAttack(ctx, tk('{target} avoids {attacker}\'s attack.'), { target: atk.targetName, attacker: atk.attackerName }, atk.gmOnly);
  } else {
    atk.status = 'soak';
    atk.modifiedDv = (atk.dv || 0) + atk.net;
    logAttack(ctx, tk('{attacker} hits {target}: DV {dv}{type}, AP {ap}.'), { attacker: atk.attackerName, target: atk.targetName, dv: atk.modifiedDv, type: atk.type, ap: 0 }, atk.gmOnly);
  }
}

/**
 * An astral attack (called by 47-magic after the Astral Combat roll): DV and type chosen by the attacker, defense INT + LOG,
 * soak with `soak` (WIL for an astral form, BOD for a dual-natured body) and no armor (SR5 p. 315).
 */
export function addAstralAttack(ctx: ActionContext, o: { attacker: Actor; target: Actor; mapId: string | null; hits: number; dv: number; type: DamageType; soak: AttrKey; rollLogId?: string; gmOnly?: boolean }): Attack {
  const s = slice(ctx.state);
  const map = o.mapId ? ctx.state.maps?.[o.mapId] || null : null;
  const gmOnly = !!o.gmOnly || (o.target.type === 'npc' && !!o.target.hidden);
  return push<Attack>(ctx.state, s.list, {
    id: ctx.uid('atk'), ts: ctx.now, mapId: map?.id || null, kind: 'melee', attackerId: o.attacker.id, attackerName: o.attacker.name,
    ...(o.rollLogId ? { attackLogId: o.rollLogId } : {}), targetId: o.target.id, targetTokenId: tokenOf(map, o.target.id)?.id || null, targetName: o.target.name,
    weaponName: { fr: 'Combat astral', en: 'Astral combat' }, hits: o.hits, dv: o.dv, type: o.type, ap: 0, astral: { soak: o.soak },
    status: o.hits > 0 ? 'defense' : 'missed', ...(o.hits > 0 ? {} : { resolvedTs: ctx.now }), ...(gmOnly ? { gmOnly: true } : {}),
  }, MAX_ATTACKS);
}

/** Defense situations ticked by default (the GM's auto defense; the defender's prompt preselects the same): the cover the map gives, running (SR5 p. 190). */
function defaultSituations(ctx: ActionContext, atk: Attack): string[] {
  const map = atk.mapId ? ctx.state.maps?.[atk.mapId] || null : null;
  const tok = atk.targetTokenId ? (map?.tokens || []).find((t) => t.id === atk.targetTokenId) || null : null;
  const id = coverSituation(atk.cover, tok?.status);
  // A subdued character counts as prone for attacks against it (SR5 p. 195).
  const subdued = holdOn(slice(ctx.state).holds, atk.targetId)?.kind === 'subdue';
  const who = { actorId: atk.targetId, tokenId: atk.targetTokenId };
  const running = !atk.passenger && isRunning(ctx.state, who);
  const from = atk.attackerId ? tokenOf(map, atk.attackerId) : null;
  const prone = subdued || proneSituation(atk.kind, tok?.status, from && tok ? cellDistance(from, tok, Number(map?.metersPerCell) || 1) : null);
  return [...(id ? [id] : []), ...(running ? [isSprinting(ctx.state, who) ? 'sprinting' : 'running'] : []), ...(prone ? ['prone'] : [])];
}

/** Defense test of the target (REA + INT + options), then the attack moves to soak / missed / done. Returns the roll. */
function doDefend(ctx: ActionContext, atk: Attack, { options = [], situations = [], modifier = 0, explode = false, vehicleArmor = 0 }: ResolveOpts = {}): PerformedRoll {
  if (atk.status !== 'defense') ctx.fail('This attack is not waiting for a defense');
  if (atk.vehicle) return doVehicleDefend(ctx, atk, { options, modifier, explode });
  const target = actorOf(ctx, atk.targetId);
  if (!ctx.owns(target.id)) ctx.fail('Only the target\'s player (or the GM) can defend');
  // « Passenger in a vehicle » ticked by the defender (the app does not know the vehicle): its Armor goes to the soak.
  if (!atk.passenger && situations.includes('passenger')) {
    atk.passenger = { ownerId: null, vehicleId: null, name: '', armor: int(vehicleArmor, 0, 60), moving: situations.includes('vehicle'), manual: true };
  }
  if (atk.kind === 'spell' && atk.spell?.mode === 'direct') return doResistSpell(ctx, atk, target, { modifier, explode });
  if (atk.astral) return doAstralDefense(ctx, atk, target, { modifier, explode });
  const turn = turnOf(ctx.state, target.id);
  // A ram can be dodged, not blocked or parried (SR5 p. 203).
  if (atk.ram) options = options.filter((id) => id !== 'parry' && id !== 'block');
  pruneExpired(ctx.state, ctx.now); // a Weak Side that ran out no longer counts
  const plan = defenseLines(target, atk, {
    options: options.filter((id: string) => DEFENSE_BY_ID[id]), situations: situations.filter((id: string) => SITUATION_BY_ID[id]),
    prior: turn ? turn.defended : 0, turnBoosts: turn ? turn.boosts : [], prepaid: turn?.prepaid,
    pinned: holdsOn(slice(ctx.state).holds, target.id).some((h) => h.kind === 'pin'),
  });
  const roll = performRoll(ctx, {
    actorId: target.id, attr: 'REA', attr2: 'INT', test: 'defense', label: tk('Defense'), modifier: int(modifier, -30, 30), explode: !!explode,
    secret: false,
  }, { zeroOk: true, attackDefense: true, bonus: plan.lines.map((l: RollBonusLine) => ({ label: l.label, value: l.value })), logExtra: { attackId: atk.id, defense: true }, rng: nextRng() });
  for (const id of plan.paid) spendInitiative(ctx, target.id, DEFENSE_BY_ID[id].ini, DEFENSE_BY_ID[id].name);
  if (turn) {
    if (plan.usedPrepaid) turn.prepaid = Math.max(0, (turn.prepaid || 0) - 1);
    turn.defended += 1;
    for (const id of plan.paid) if (DEFENSE_BY_ID[id].turn && !turn.boosts.includes(id)) turn.boosts.push(id);
  }
  atk.defenseHits = roll.hits;
  atk.defenseLogId = roll.logId;
  settleDefense(ctx, atk, target, situations);
  return roll;
}

/** What `atk.hits` against `atk.defenseHits` does: avoided, a success without damage, or a hit waiting for the soak; then the effects. */
function settleDefense(ctx: ActionContext, atk: Attack, target: Actor, situations: string[]): void {
  atk.net = atk.hits - (atk.defenseHits || 0);
  const gmOnly = atk.gmOnly;
  if (atk.net <= 0) {
    atk.status = 'missed';
    atk.resolvedTs = ctx.now;
    logAttack(ctx, tk('{target} avoids {attacker}\'s attack.'), { target: atk.targetName, attacker: atk.attackerName }, gmOnly);
    // A tie against a target in cover: the shot hits the cover (barrier damage, SR5 p. 197, is the GM's).
    if (atk.net === 0 && situations.some((id) => id === 'cover-partial' || id === 'cover-good')) {
      logAttack(ctx, tk('{attacker}’s shot hits the cover of {target} (barrier, SR5 p. 197).'), { attacker: atk.attackerName, target: atk.targetName }, gmOnly);
    }
    disarmFailed(ctx, atk);
  } else if (atk.noDamage || atk.dv === null) {
    atk.status = 'done';
    atk.resolvedTs = ctx.now;
    logAttack(ctx, tk('{attacker} succeeds against {target}: {n} net hit(s).'), { attacker: atk.attackerName, target: atk.targetName, n: atk.net }, gmOnly);
    runHitHooks(ctx, atk);
  } else {
    atk.status = 'soak';
    // Specific Target (Run & Gun p. 112): the net hits add no DV, the location caps it (Up the Ante: twice that, p. 118). An
    // ammo-specific shot caps the damage at its DV limit; one that blasts the weapon away does its base damage (p. 116-118).
    const location = atk.calledShot === 'specific' ? HIT_LOCATION_BY_ID[atk.location || ''] : null;
    const ammoShot = atk.calledShot ? CALLED_SHOT_DEF_BY_ID[atk.calledShot] : null;
    if (location) atk.modifiedDv = Math.min(atk.dv, location.dvLimit * (atk.upTheAnte ? 2 : 1));
    else if (ammoShot?.dvLimit !== undefined) atk.modifiedDv = Math.min(ammoShot.dvLimit, atk.dv + (ammoShot.fx?.blastOut !== undefined ? 0 : atk.net));
    else atk.modifiedDv = atk.dv + atk.net;
    logAttack(ctx, tk('{attacker} hits {target}: DV {dv}{type}, AP {ap}.'), { attacker: atk.attackerName, target: atk.targetName, dv: atk.modifiedDv, type: atk.type, ap: atk.ap }, gmOnly);
    // Elemental indirect spell: the extra effect (catching fire, shorting out, brittle armor…) is the GM's (SR5 pp. 170-171).
    if (atk.kind === 'spell' && atk.spell?.element) {
      logAttack(ctx, tk('Elemental damage ({element}) on {target}: see its extra effects (SR5 pp. 170-171).'), { element: { t: ELEMENTS[atk.spell.element as SpellElement]?.name || atk.spell.element }, target: atk.targetName }, gmOnly);
    }
    if (atk.natural?.element) {
      logAttack(ctx, tk('Elemental damage ({element}) on {target}: see its extra effects (SR5 pp. 170-171).'), { element: { t: elementLabel(atk.natural.element) }, target: atk.targetName }, gmOnly);
    }
    if (atk.natural?.power === 'engulf') {
      logAttack(ctx, tk('{target} is engulfed by {attacker}: the damage comes again on each of its Action Phases; escape: Complex Action, STR + BOD vs MAG + BOD (SR5 p. 396).'), { target: atk.targetName, attacker: atk.attackerName }, gmOnly);
    }
  }
  // Called shot effects (SR5 p. 195-196), a glitched Knock Down, Subduing / Clinch holds (SR5 p. 195, Run & Gun p. 119).
  const shot = atk.calledShot ? CALLED_SHOT_DEF_BY_ID[atk.calledShot] : null;
  if (shot && atk.net > 0) applyCharacterShot(ctx, atk, target, shot);
  knockDownGlitch(ctx, atk);
  resolveGrapple(ctx, atk, target);
  resolveMove(ctx, atk, target);
  if (atk.net > 0) energyAuraBacklash(ctx, atk, target);
}

// ---------------------------------------------------------------------------------------------------------------------
// Second Chance on an attack's rolls (SR5 p. 56)
// ---------------------------------------------------------------------------------------------------------------------

/** Called shots at characters that change only the damage: nothing happens to the target before the soak. */
const DAMAGE_SHOTS = ['vitals', 'harder-knock', 'split-damage', 'specific'];

/**
 * Whether the defense (or a miss) already changed something besides the attack itself: Initiative, positions, holds, afflictions,
 * weapons, another attack to soak. Mirrors what settleDefense / settleVehicleDefense and a miss in rollAttack apply.
 */
function effectsApplied(ctx: ActionContext, atk: Attack): boolean {
  const hit = (atk.net ?? atk.hits) > 0;
  if (atk.vehicle) return hit && !!atk.ram; // a component shot without damage is « done » with damage 0
  const move = atk.actionId ? ACTION_BY_ID[atk.actionId]?.move : undefined;
  const grapple = atk.actionId === 'subduing' || atk.actionId === 'clinch';
  if (atk.calledShot === 'knock-down' && atk.glitch) return true; // the attacker fell, hit or miss
  if (!hit) return atk.calledShot === 'disarm' || (!!move && move !== 'push') || (grapple && !!atk.superior && !!atk.defenseLogId);
  if (atk.onHit || move || grapple) return true;
  const shot = atk.calledShot ? CALLED_SHOT_DEF_BY_ID[atk.calledShot] : null;
  if (shot && !DAMAGE_SHOTS.includes(shot.id)) {
    const fx = shot.fx;
    if (!fx || fx.ini || fx.dirty || fx.fear || fx.flash || fx.blastOut !== undefined) return true;
  }
  const target = ctx.state.actors[atk.targetId];
  return !!target && auraBurns(atk, target);
}

/** The attacks a logged roll belongs to (a spell's casting roll: one per target), with the side that rolled. */
function attacksOfRoll(state: TableState, logId: string): Array<{ atk: Attack; side: 'attack' | 'defense' | 'soak' }> {
  return slice(state).list.flatMap((atk) => {
    const side = atk.attackLogId === logId ? 'attack' : atk.defenseLogId === logId ? 'defense' : atk.soakLogId === logId ? 'soak' : null;
    return side ? [{ atk, side }] : [];
  });
}

/**
 * Refused before the Edge point is spent: the reroll could no longer change anything. Damage dealt, effects applied and blasts
 * are not taken back; the GM settles those by hand.
 */
secondChanceChecks.push((ctx, entry) => {
  const attackId = entry.roll?.attackId;
  const rolled = attacksOfRoll(ctx.state, entry.id);
  if (slice(ctx.state).blasts.some((b) => b.id === attackId) || rolled.some(({ atk, side }) => side === 'attack' && (atk.kind === 'blast' || atk.kind === 'toxin'))) {
    ctx.fail('Too late for a Second Chance: the shot has already landed (no Edge spent)');
  }
  // A withdrawn attack does not hold back the other targets of the same spell.
  const live = rolled.filter(({ atk }) => atk.status !== 'cancelled');
  if (!live.length) {
    // An attack cleared since, or a test made after it (a stun resisted, a weapon's barrier roll): it has had its effect.
    if (attackId || rolled.length) ctx.fail('Too late for a Second Chance: this attack is already resolved (no Edge spent)');
    return;
  }
  for (const { atk, side } of live) {
    if (side === 'soak' || atk.manual || atk.damage !== undefined) ctx.fail('Too late for a Second Chance: this attack is already resolved (no Edge spent)');
    if (atk.status === 'defense') continue;
    if (side === 'defense' && atk.status === 'missed') ctx.fail('No need for a Second Chance: this attack is already avoided (no Edge spent)');
    if (effectsApplied(ctx, atk)) ctx.fail('Too late for a Second Chance: the effects of this attack are already applied (no Edge spent)');
    if (atk.vehicle) attackVehicle(ctx, atk);
    else actorOf(ctx, atk.targetId);
  }
});

/** The attack follows the new hits: back to the defense when none was rolled yet, else the defense's outcome again. */
secondChanceHooks.push((ctx, entry: LogEntry, was) => {
  const gained = entry.roll!.hits - was;
  if (!gained) return;
  for (const { atk, side } of attacksOfRoll(ctx.state, entry.id)) {
    if (atk.status === 'cancelled') continue;
    // The difference, not the roll's hits: a stunt adds hits to a vehicle's defense (Rigger 5.0 p. 180).
    if (side === 'defense') atk.defenseHits = (atk.defenseHits || 0) + gained;
    else atk.hits += gained;
    const params = { attacker: atk.attackerName, target: atk.targetName, n: atk.hits };
    delete atk.resolvedTs;
    if (!atk.defenseLogId) {
      atk.status = 'defense';
      logAttack(ctx, tk('Second Chance — {attacker} against {target}: {n} hit(s) now, the defense comes next.'), params, atk.gmOnly);
      continue;
    }
    logAttack(ctx, tk('Second Chance — {attacker} against {target}: {n} hit(s) against {d} now.'), { ...params, d: atk.defenseHits || 0 }, atk.gmOnly);
    delete atk.modifiedDv;
    if (atk.vehicle) settleVehicleDefense(ctx, atk);
    else {
      const target = actorOf(ctx, atk.targetId);
      if (atk.kind === 'spell' && atk.spell?.mode === 'direct') settleSpellResistance(ctx, atk, target);
      else if (atk.astral) settleAstralDefense(ctx, atk);
      else settleDefense(ctx, atk, target, defaultSituations(ctx, atk));
    }
  }
});

/** Whether a hit burns the attacker: a melee attack on a (materialized) critter with Energy Aura. */
const auraBurns = (atk: Attack, target: Actor): boolean =>
  atk.kind === 'melee' && !atk.astral && !!atk.attackerId && atk.attackerId !== target.id && hasEnergyAura(target) && !(target.spirit && !target.spirit.materialized);

/**
 * Energy Aura (SR5 p. 396): a melee attack that hits a critter with this power also damages the attacker, who resists
 * DV Magic × 2, AP −Magic — a soak attack against the attacker, from the critter.
 */
function energyAuraBacklash(ctx: ActionContext, atk: Attack, target: Actor): void {
  if (!atk.attackerId || !auraBurns(atk, target)) return;
  const attacker = ctx.state.actors[atk.attackerId];
  const mag = attr(target, 'MAG');
  if (!attacker || mag <= 0) return;
  const map = atk.mapId ? ctx.state.maps?.[atk.mapId] || null : null;
  const dv = mag * 2;
  const gmOnly = !!atk.gmOnly || (target.type === 'npc' && !!target.hidden);
  push<Attack>(ctx.state, slice(ctx.state).list, {
    id: ctx.uid('atk'), ts: ctx.now, mapId: atk.mapId, kind: 'melee', attackerId: target.id, attackerName: target.name,
    targetId: attacker.id, targetTokenId: tokenOf(map, attacker.id)?.id || null, targetName: attacker.name,
    weaponName: { fr: 'Aura énergétique', en: 'Energy Aura' }, hits: 0, dv, modifiedDv: dv, type: 'P', ap: -mag, status: 'soak',
    ...(gmOnly ? { gmOnly: true } : {}),
  }, MAX_ATTACKS);
  logAttack(ctx, tk('{attacker} touches {target}’s Energy Aura: resist DV {dv}P, AP {ap} (SR5 p. 396).'), { attacker: attacker.name, target: target.name, dv, ap: -mag }, gmOnly);
}

/**
 * A combat spell aimed at a target (called by 47-magic after the Spellcasting roll): direct → status 'defense' resolved by
 * doResistSpell; indirect → like a ranged attack, DV = Force (+ net hits on the hit), AP = −Force (SR5 p. 283).
 */
export function addSpellAttack(ctx: ActionContext, o: {
  attacker: Actor; target: Actor; mapId: string | null; hits: number; spellName: BiName; force: number;
  profile: Pick<CombatSpellProfile, 'mode' | 'damage' | 'element'> & { resist: AttrKey; resist2?: AttrKey | null };
  /** Non-combat spell: resisted for net hits, no damage. */
  noDamage?: boolean;
  castLogId?: string; rollLogId?: string; gmOnly?: boolean;
}): Attack {
  const s = slice(ctx.state);
  const map = o.mapId ? ctx.state.maps?.[o.mapId] || null : null;
  const direct = o.profile.mode === 'direct';
  const gmOnly = !!o.gmOnly || (o.target.type === 'npc' && !!o.target.hidden);
  const atk = push<Attack>(ctx.state, s.list, {
    id: ctx.uid('atk'), ts: ctx.now, mapId: map?.id || null, kind: 'spell', attackerId: o.attacker.id, attackerName: o.attacker.name,
    ...(o.rollLogId ? { attackLogId: o.rollLogId } : {}), targetId: o.target.id, targetTokenId: tokenOf(map, o.target.id)?.id || null,
    targetName: o.target.name, weaponName: o.spellName, hits: o.hits, dv: direct ? null : o.force, type: o.profile.damage, ap: direct ? 0 : -o.force,
    spell: { mode: o.profile.mode, resist: o.profile.resist, ...(o.profile.resist2 ? { resist2: o.profile.resist2 } : {}), force: o.force, element: o.profile.element, ...(o.castLogId ? { castLogId: o.castLogId } : {}) },
    ...(o.noDamage ? { noDamage: true } : {}),
    status: o.hits > 0 ? 'defense' : 'missed', ...(o.hits > 0 ? {} : { resolvedTs: ctx.now }), ...(gmOnly ? { gmOnly: true } : {}),
  }, MAX_ATTACKS);
  return atk;
}

/**
 * Toxin Resistance Test (BOD + WIL, SR5 p. 408): Power − hits = what is left; damage (no armor) and the toxin's effects
 * (afflictions: Disoriented / Nauseous for the rest of the fight, 10 min outside; Incapacitated 3 Combat Turns if left > WIL).
 */
function doToxin(ctx: ActionContext, atk: Attack, target: Actor, { modifier = 0, explode = false }: ResolveOpts = {}): PerformedRoll {
  const toxin = TOXIN_BY_ID[atk.toxinId as string];
  if (!toxin) ctx.fail('Unknown toxin');
  const roll = performRoll(ctx, {
    actorId: target.id, attr: 'BOD', attr2: 'WIL', test: 'toxinResist', label: tk('Resist toxins'), applyWounds: false, limit: null,
    modifier: int(modifier, -30, 30), explode: !!explode,
  }, { zeroOk: true, logExtra: { attackId: atk.id, soak: true } });
  const left = Math.max(0, toxin.power - roll.hits);
  const out = toxinOutcome(toxin, left, target.attributes?.WIL, attr(target, 'REA'));
  atk.soakHits = roll.hits;
  atk.soakLogId = roll.logId;
  atk.damage = out.damage;
  atk.damageType = out.damageType; // null when the toxin does no damage
  atk.left = left;
  atk.effects = out.afflictions;
  atk.status = 'done';
  atk.resolvedTs = ctx.now;
  if (out.afflictions.length) {
    const list = (target.afflictions = (Array.isArray(target.afflictions) ? target.afflictions : []).filter((a) => !out.afflictions.includes(a.kind)));
    for (const kind of out.afflictions) {
      const def = AFFLICTIONS[kind];
      const until = untilFor(ctx.state.combat, ctx.now, def.turns ? { turns: def.turns } : def.hours ? { hours: def.hours } : { long: true });
      list.push({ id: ctx.uid('aff'), kind, source: toxin.name, sourceEn: toxin.en, ts: ctx.now, until, ...(kind === 'paralyzed' && out.paralyzed ? { full: true } : {}) });
    }
  }
  if (out.damage > 0) applyDamage(ctx, target, out.damage, out.damageType as DamageType);
  const injected = toxin.vector.includes('injection');
  if (!left) logAttack(ctx, injected ? tk('{target} resists the toxin ({toxin}).') : tk('{target} resists the gas ({toxin}).'), { target: atk.targetName, toxin: { t: toxin.name } }, atk.gmOnly);
  else if (out.paralyzed) logAttack(ctx, tk('{target} is paralyzed ({toxin}): no physical action for an hour (SR5 p. 409).'), { target: atk.targetName, toxin: { t: toxin.name } }, atk.gmOnly);
  else if (out.afflictions.length) {
    logAttack(ctx, tk('{target} is affected by the gas ({toxin}): {effects}.'), {
      target: atk.targetName, toxin: { t: toxin.name }, effects: { fr: out.afflictions.map((k) => AFFLICTIONS[k].name).join(', '), en: out.afflictions.map((k) => AFFLICTIONS[k].en).join(', ') },
    }, atk.gmOnly);
  }
  if (left && toxin.note) logAttack(ctx, toxin.note, {}, atk.gmOnly);
  // An antidote stabilizes Physical overflow from a toxin (SR5 p. 409): a reminder, the GM decides it is the right one.
  if (out.damageType === 'P' && target.condition?.overflow > 0 && (target.effects || []).some((e) => e?.defId === 'antidotePatch' && e.phase === 'active')) {
    logAttack(ctx, tk('{target} has an antidote patch on: the right antidote stabilizes toxin overflow damage (SR5 p. 409).'), { target: atk.targetName }, atk.gmOnly);
  }
  return roll;
}

/** Damage resistance (BOD + armor modified by AP), damage applied. Returns the roll. */
function doSoak(ctx: ActionContext, atk: Attack, { modifier = 0, explode = false }: ResolveOpts = {}): PerformedRoll | null {
  if (atk.status !== 'soak') ctx.fail('This attack is not waiting for damage resistance');
  if (atk.vehicle) return doVehicleSoak(ctx, atk, { modifier });
  const target = actorOf(ctx, atk.targetId);
  if (!ctx.owns(target.id)) ctx.fail('Only the target\'s player (or the GM) can resist the damage');
  if (atk.kind === 'toxin') return doToxin(ctx, atk, target, { modifier, explode });
  if (atk.feedback) return doFeedbackSoak(ctx, atk, target, { modifier, explode });
  if (atk.astral) {
    // Astral soak: the astral body (WIL) or the dual-natured body (BOD), no armor (SR5 p. 315).
    const roll = performRoll(ctx, {
      actorId: target.id, attr: atk.astral.soak, label: tk('Soak'), applyWounds: false, limit: null, modifier: int(modifier, -30, 30), explode: !!explode,
    }, { zeroOk: true, logExtra: { attackId: atk.id, soak: true } });
    const dv = atk.modifiedDv ?? atk.dv ?? 0;
    const boxes = Math.max(0, dv - roll.hits);
    atk.soakHits = roll.hits;
    atk.soakLogId = roll.logId;
    atk.damage = boxes;
    atk.damageType = atk.type;
    atk.status = 'done';
    atk.resolvedTs = ctx.now;
    if (boxes > 0) applyDamage(ctx, target, boxes, atk.type);
    else logAttack(ctx, tk('{target} resists it all ({dv}{type}).'), { target: atk.targetName, dv, type: atk.type }, atk.gmOnly);
    return roll;
  }
  // An ammo shot resisted with Body alone (Run & Gun p. 116-118): no armor.
  const internal: RollInternal = {
    zeroOk: true, ap: atk.ap, logExtra: { attackId: atk.id, soak: true }, rng: nextRng(), ...(atk.bodyOnly ? { noArmor: true } : {}),
    // Aboard a vehicle: its chassis adds its Armor to the character's (SR5 p. 205).
    ...(atk.passenger?.armor ? { extraArmor: { value: atk.passenger.armor, label: 'vehicle armor' } } : {}),
    ...(atk.safety ? { bonus: [{ label: tk('safety systems'), value: atk.safety }] } : {}),
  };
  const roll = performRoll(ctx, {
    actorId: target.id, attr: 'BOD', test: 'soak', label: tk('Soak'), applyWounds: false, limit: null, modifier: int(modifier, -30, 30), explode: !!explode,
  }, internal);
  const dv = atk.modifiedDv ?? atk.dv ?? 0;
  const boxes = Math.max(0, dv - roll.hits);
  // Explosive charges: all damage is Physical, whatever the armor (Run & Gun p. 187).
  const type = atk.physical ? 'P' : finalDamageType(atk.type, dv, internal.armorUsed ?? 0);
  atk.soakHits = roll.hits;
  atk.soakLogId = roll.logId;
  atk.damage = boxes;
  atk.damageType = type;
  atk.status = 'done';
  atk.resolvedTs = ctx.now;
  if (boxes > 0 && atk.calledShot === 'split-damage' && canSplitDamage(internal.armorUsed ?? 0, 0)) {
    // Splitting the Damage (SR5 p. 196): half Physical, half Stun (the odd box to Stun); under the armor, half the damage, all Stun.
    const split = splitDamage(boxes, dv, internal.armorUsed ?? 0);
    atk.split = split;
    atk.damage = split.P + split.S;
    atk.damageType = split.P ? 'P' : 'S';
    if (split.P) applyDamage(ctx, target, split.P, 'P');
    if (split.S) applyDamage(ctx, target, split.S, 'S');
  } else if (boxes > 0) applyDamage(ctx, target, boxes, type);
  else logAttack(ctx, tk('{target} resists it all ({dv}{type}).'), { target: atk.targetName, dv, type: atk.type }, atk.gmOnly);
  if (atk.damage) checkKnockdown(ctx, atk, target, atk.damage);
  // Specific Target (Run & Gun p. 112): the effects only when the target took damage. Shredded Flesh: Bleedout (p. 117).
  if (atk.damage && atk.location) applyHitEffects(ctx, atk, target);
  if (atk.damage && atk.calledShot && CALLED_SHOT_DEF_BY_ID[atk.calledShot]?.fx?.bleed) {
    afflict(ctx, target, 'bleedout', atk.attackerName, { ms: 24 * 3600 * 1000 });
    logAttack(ctx, tk('{target} bleeds: 1P for every action but First Aid (Run & Gun p. 117).'), { target: target.name }, atk.gmOnly);
  }
  return roll;
}

/** Players' view: no attack on a hidden NPC; a hidden attacker's name is masked. Blasts of the shown map only. */
function filterView(view: GameView, user: SessionUser, state: TableState): void {
  const s = view.attacks;
  if (!s) return;
  delete s.turn;
  const visible = (id: ActorId | null) => !!view.actors?.[id as ActorId];
  s.list = (s.list || []).filter((a) => !a.gmOnly && visible(a.targetId)).map((a) => (visible(a.attackerId) ? a : { ...a, attackerName: '?', attackerId: null }));
  const amid = state?.scene?.activeMapId;
  s.blasts = activeBlasts(s.blasts, state?.combat, Date.now()).filter((b: Blast) => b.mapId === amid && !b.gmOnly).map((b: Blast) => ({ ...b, hits: (b.hits || []).filter((h) => visible(h.actorId)) }));
  s.holds = (s.holds || []).filter((h) => !h.gmOnly && visible(h.holderId) && visible(h.heldId));
  // Openings (Feint, failed Disarm): only those of the player's characters.
  const mine = new Set<ActorId>(user.characterIds || []);
  s.openings = (s.openings || []).filter((o) => mine.has(o.attackerId) || mine.has(o.defenderId));
  // Turn info of the player's own characters (defenses already made, boosts paid) for the defense dialog preview.
  const own = new Set<ActorId>(user.characterIds || []);
  const myTurn: NonNullable<typeof s.myTurn> = (s.myTurn = {});
  const key = combatTurnKey(state);
  for (const [id, t] of Object.entries(state.attacks?.turn || {})) if (own.has(id) && t.key === key) myTurn[id] = { defended: t.defended, boosts: t.boosts, once: t.once, ...(t.prepaid ? { prepaid: t.prepaid } : {}) };
}

/** 'attack/roll': the dice/roll payload plus the target / aimed point / special action. */
type AttackRollPayload = RollPayload & {
  targetTokenId?: unknown;
  targetActorId?: unknown;
  point?: unknown;
  actionId?: unknown;
  profileId?: unknown;
  toxinId?: unknown;
  mapId?: unknown;
  /** Vehicle-mounted weapon: passive targeting, the vehicle's Sensor as the limit (SR5 p. 184). */
  passive?: unknown;
  /** Called shot at a vehicle component (Run & Gun p. 115): VEHICLE_CALLED_SHOTS id. */
  calledShot?: unknown;
  /** Specific Target (Run & Gun p. 112-115): HIT_LOCATIONS id, and the effects wanted in order. */
  location?: unknown;
  effects?: unknown;
  /** Break Weapon (Run & Gun p. 111): 'accuracy' | 'reach'. */
  breakWhat?: unknown;
  /** Escape / Reversal: the hold to break (several restraints at once). */
  holdId?: unknown;
  /** Multiple Attacks (SR5 p. 196): the target tokens (2 or more) sharing the pool. */
  targets?: unknown;
  /** With a vehicle as the target: shoot this person aboard instead (SR5 p. 205); 'driver' = whoever is at the wheel. */
  passengerId?: unknown;
  /** GM, target of a chase: the distance in metres. */
  meters?: unknown;
};
/** 'attack/group' (GM): NPCs attacking one target, each with its own roll. */
type GroupPayload = {
  /** { actorId, weaponId?, fireMode? }: without a weapon, the best ready one at that distance (group-plan.ts). */
  attackers?: unknown;
  targetTokenId?: unknown;
  targetActorId?: unknown;
  mapId?: unknown;
  /** Roll the defense and the soak too, without options (as attack/auto); the group stops once the target drops. */
  resolve?: unknown;
  /** In combat: the attackers' turns of this pass are done. */
  endTurns?: unknown;
};
type AttackIdPayload = { attackId?: unknown };
type DefendPayload = { attackId?: unknown; options?: unknown; situations?: unknown; modifier?: unknown; explode?: unknown; vehicleArmor?: unknown };
type SoakPayload = { attackId?: unknown; modifier?: unknown; explode?: unknown };
type ResolvePayload = { attackId?: unknown; outcome?: unknown; amount?: unknown; type?: unknown };
type ClearPayload = { all?: boolean; blasts?: boolean };
type RemoveAfflictionPayload = { actorId?: unknown; afflictionId?: unknown };
type RemoveBlastPayload = { blastId?: unknown };
type GrapplePayload = { holdId?: unknown; op?: unknown };
/** Specific Target effect ids a payload may name. */
const effectIds = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.slice(0, 8).map((x) => str(x, 20)))] : []);
type SettingsPayload = { calledShots?: unknown };

/**
 * One attack roll (`attack/roll`): the target / aimed point / special action / called shot, the roll, the costs, the attack record.
 * `multi`: attack `index` of `of` of Multiple Attacks (SR5 p. 196) — its share of the pool, the costs and the Free Action counted once.
 */
function rollAttack(ctx: ActionContext, p: AttackRollPayload, multi: { index: number; of: number } | null) {
  const actor = actorOf(ctx, str(p.actorId, 60));
  if (!ctx.owns(actor.id)) ctx.fail('You can only roll for your own character');
  const weapon = p.weaponId ? findWeapon(actor, str(p.weaponId, 80)) : null;
  if (p.weaponId && !weapon) ctx.fail('Weapon not found');
  // A spirit's natural attacks hit the physical plane only when it is materialized (SR5 p. 398); astral: magic/astralAttack.
  if (weapon?.natural && actor.spirit && !actor.spirit.materialized) ctx.fail('{name} is in astral form: materialize it, or make an astral attack', { name: actor.name });
  const action = p.actionId ? ACTION_BY_ID[str(p.actionId, 40)] : null;
  if (p.actionId && !action) ctx.fail('Unknown action');
  const payload: AttackRollPayload = { ...p };
  delete payload.targetTokenId;
  delete payload.targetActorId;
  delete payload.point;
  delete payload.actionId;
  delete payload.profileId;
  delete payload.toxinId;
  delete payload.passive;
  delete payload.calledShot;
  delete payload.location;
  delete payload.effects;
  delete payload.breakWhat;
  delete payload.holdId;
  delete payload.passengerId;
  delete payload.meters;
  pruneExpired(ctx.state, ctx.now);
  pruneHolds(ctx.state, ctx.now);
  delete payload.mapId;
  // Vehicle-mounted weapon: Gunnery with the attribute / limit of the control mode, or the drone's Pilot + Targeting.
  const gun = weapon?.vehicleId ? gunneryOptions(ctx, actor, weapon, !!p.passive) : null;
  if (gun) Object.assign(payload, gun.payload);
  // Special action: unlocked (technique / quality), fits the weapon, once per turn, Edge.
  if (action) {
    if (!ctx.isGM && !isUnlocked(action, actor)) ctx.fail('{name} hasn\'t unlocked “{action}”', { name: actor.name, action: { t: action.name } });
    if (action.kind === 'test') {
      if (weapon && !action.weaponSkill) ctx.fail('This action isn\'t done with a weapon');
    } else {
      if (!weapon) ctx.fail('Choose a weapon for this action');
      if (action.kind === 'melee' && weapon.kind !== 'melee') ctx.fail('“{action}” needs a melee weapon', { action: { t: action.name } });
      if (action.kind === 'ranged' && weapon.kind === 'melee') ctx.fail('“{action}” needs a ranged weapon', { action: { t: action.name } });
      // Push, Shove, Sacrifice Move, throws: Unarmed Combat only (Run & Gun p. 123-125).
      if (action.unarmed && weapon.skill !== 'unarmed_combat') ctx.fail('“{action}” needs an Unarmed Combat attack', { action: { t: action.name } });
      if (action.fire) {
        if (!usesAmmo(weapon) || !fireOptions(weapon).some((o) => o.id === action.fire)) ctx.fail('“{action}”: fire mode not available with this weapon', { action: { t: action.name } });
        payload.fireMode = action.fire;
      }
    }
    const turn = turnOf(ctx.state, actor.id);
    // A later attack of Multiple Attacks: the first one paid the costs and passed these checks.
    if (!multi || multi.index === 0) {
      if (action.once && turn?.once.includes(action.id)) ctx.fail('“{action}”: once per Combat Turn only', { action: { t: action.name } });
      const edgeNeeded = (action.edge || 0) + (payload.explode ? 1 : 0);
      if (edgeNeeded && (actor.edge?.current ?? 0) < edgeNeeded) ctx.fail('{name} doesn\'t have enough Edge left', { name: actor.name });
    }
  }
  const laterMulti = !!multi && multi.index > 0;
  // Target: a token on the map (players: not a hidden one), or an actor (GM, no map).
  // A vehicle of the running chase (shared/chase.ts chaseField): the road between the two vehicles stands for the map. So does the
  // token of such a vehicle when the shooter is in the chase too: during a chase the map is scenery.
  let map = mapFor(ctx, p.mapId);
  let targetId = p.targetTokenId ? str(p.targetTokenId, 60) : '';
  const ride = gun ? chaseVehicleOf(ctx.state, actor.id, gun.vehicle.id) : rideInChase(ctx.state, actor.id);
  let chased = chaseTargetFor(ctx.state, targetId, ctx.isGM);
  if (targetId.startsWith(CHASE_TARGET) && !chased) ctx.fail('Target not found');
  if (ride && !chased) {
    const tok = (map?.tokens || []).find((t) => t.id === targetId) || null;
    if (ctx.isGM || !tok?.hidden) chased = chaseVehicleOfToken(ctx.state, tok);
  }
  const road = chased ? chaseField(ctx.state.chase!, { actorId: actor.id, ride }, chased, ctx.isGM && p.meters !== undefined && p.meters !== null ? int(p.meters, 0, 2000) : null) : null;
  if (road) {
    map = road.map;
    targetId = road.to.id;
  }
  if (road && ride && weapon?.kind === 'melee' && !ctx.isGM && isR5(ctx.state.chase) && rangeBetween(ride, chased!) !== 'close') ctx.fail('Melee from a vehicle: Close range only');
  const mapId = road ? null : map?.id || null; // of the records: the road is no map of the table
  let targetToken: Token | null = null;
  let target: Actor | null = null;
  if (targetId) {
    targetToken = (map?.tokens || []).find((t) => t.id === targetId) || null;
    if (!targetToken || (!ctx.isGM && targetToken.hidden)) ctx.fail('Target not found on the map');
    if (targetToken.actorId) target = ctx.state.actors[targetToken.actorId] || null;
  } else if (p.targetActorId) {
    target = actorOf(ctx, str(p.targetActorId, 60));
    if (!ctx.isGM && target.type === 'npc' && target.hidden) ctx.fail('Target not found');
    targetToken = tokenOf(map, target.id);
  }
  // A vehicle token: the attack targets the vehicle (its owner defends / soaks for it), unless it names someone aboard (SR5 p. 205).
  let targetVehicle = targetToken?.vehicleId && target ? vehicleOf(target, targetToken.vehicleId) : null;
  if (targetToken?.vehicleId && !targetVehicle) ctx.fail('Vehicle not found');
  if (p.passengerId && targetVehicle && target) {
    const wheel = str(p.passengerId, 60) === 'driver';
    const pid = wheel ? driverOf(ctx.state, target, targetVehicle)?.id || '' : str(p.passengerId, 60);
    const ab = rideOf(ctx.state, pid);
    if (!ab || ab.owner.id !== target.id || ab.vehicle.id !== targetVehicle.id || (!ctx.isGM && ab.hidden)) {
      if (wheel) ctx.fail('{vehicle}: nobody at the wheel', { vehicle: targetVehicle.name });
      ctx.fail('{name} is not aboard {vehicle}', { name: ctx.state.actors[pid]?.name || '?', vehicle: targetVehicle.name });
    }
    target = ctx.state.actors[pid];
    targetVehicle = null;
  }
  // Someone aboard shot at from outside their vehicle: cover, moving vehicle, cramped, the vehicle's Armor (SR5 p. 205).
  const attackerAboard = aboardOf(ctx.state, actor.id);
  const attackerRide = rideOf(ctx.state, actor.id);
  const targetAboard = target && !targetVehicle ? rideOf(ctx.state, target.id) : null;
  const passenger: Attack['passenger'] | null = targetAboard && targetAboard.vehicle.id !== attackerRide?.vehicle.id
    ? { ownerId: targetAboard.owner.id, vehicleId: targetAboard.vehicle.id, name: targetAboard.vehicle.name, armor: vehicleStats(targetAboard.vehicle).armor + personalArmor(targetAboard.vehicle), moving: vehicleMoving(ctx.state, targetAboard.owner, targetAboard.vehicle) }
    : null;
  if (target && target.id === actor.id && !targetVehicle) ctx.fail('You can\'t target yourself');
  // Push, Shove, throws (Run & Gun p. 123-125): a character; the throws from a Clinch or Subduing hold on it; no Push from a grapple.
  if (action?.move && (!target || targetVehicle)) ctx.fail('“{action}” needs a character target', { action: { t: action.name } });
  if (action?.needsHold && !(target && holdBy(slice(ctx.state).holds, actor.id, target.id))) ctx.fail('“{action}” needs a Clinch or Subduing hold on the target', { action: { t: action.name } });
  if (action?.noGrapple && slice(ctx.state).holds!.some((h) => isGrapple(h) && (h.holderId === actor.id || h.heldId === actor.id))) {
    ctx.fail('“{action}”: not while in a grapple or a clinch', { action: { t: action.name } });
  }
  // Called shot at a vehicle component (Run & Gun p. 115), or at a character (SR5 p. 195-196).
  const shotId = p.calledShot ? str(p.calledShot, 20) : '';
  const calledShot = shotId && targetVehicle ? CALLED_SHOT_BY_ID[shotId] || null : null;
  if (shotId && targetVehicle && !calledShot) ctx.fail('Called shots at a component need a vehicle target');
  const charShot: CalledShotDef | null = shotId && !targetVehicle ? CALLED_SHOT_DEF_BY_ID[shotId] || null : null;
  if (shotId && !targetVehicle) {
    if (!charShot) ctx.fail(CALLED_SHOT_BY_ID[shotId] ? 'Called shots at a component need a vehicle target' : 'Unknown called shot');
    if (action?.id === 'called-shot') ctx.fail('One called shot per attack');
    if (!weapon || action?.kind === 'test' || isAreaWeapon(weapon)) ctx.fail('A called shot needs a weapon attack at a target');
    const why = calledShotBlock(charShot, {
      melee: weapon.kind === 'melee', damageType: weaponDamage(actor, weapon).type, combat: !!ctx.state.combat?.active, target: !!target, allowed: slice(ctx.state).calledShots ?? null,
      weapon, unlocked: ctx.isGM || calledShotUnlocked(charShot, actor),
      heldByTarget: !!(target && holdBy(slice(ctx.state).holds, target.id, actor.id)),
    });
    if (why) ctx.fail(why);
    if (charShot.id === 'split-damage' && target && !canSplitDamage(Number(deriveFull(target).armor) || 0, apOf(weapon) + (action?.ap || 0))) {
      ctx.fail('Splitting the Damage needs a target whose armor is above the attack’s AP');
    }
    // Bulls-Eye Double-Tap/Burst (Run & Gun p. 116): a burst of 2 rounds or more.
    if (charShot.fx?.apBurst) {
      const fo = fireOptions(weapon).find((o) => o.id === (action?.fire || payload.fireMode)) || fireOptions(weapon)[0];
      if (!fo || fo.rounds < 2) ctx.fail('Bulls-Eye needs a burst (2 rounds or more)');
    }
  }
  // The ammunition loaded: the ammo-specific shots' extras with Specific Target (Run & Gun p. 117-118).
  const loadedAmmo = weapon && usesAmmo(weapon) ? ammoTypesOf(weapon.ammoKind) : [];
  // Specific Target (Run & Gun p. 112-115): the location aimed at, and the effects wanted in order.
  const location = charShot?.location ? HIT_LOCATION_BY_ID[str(p.location, 20)] || null : null;
  if (charShot?.location && !location) ctx.fail('Choose the location aimed at');
  // Escape (Run & Gun p. 111-120): only for a held character (the hold named, else its grapple first); the hold's net hits are
  // the threshold. Reversal (interrupt, Run & Gun p. 124): the grapple of an opponent who has Superior Position over the actor.
  const holdsOnMe = holdsOn(slice(ctx.state).holds, actor.id);
  const asked = p.holdId ? holdsOnMe.find((h) => h.id === str(p.holdId, 60)) || null : null;
  const escapeFrom = action?.id === 'escape' ? asked || holdOn(slice(ctx.state).holds, actor.id) : null;
  if (action?.id === 'escape' && !escapeFrom) ctx.fail('{name} is not held', { name: actor.name });
  const reverseFrom = action?.id === 'reversal' ? (asked && isGrapple(asked) ? asked : holdsOnMe.find(isGrapple) || null) : null;
  if (action?.id === 'reversal' && !reverseFrom) ctx.fail('{name} is not held', { name: actor.name });
  // Superior Position (Run & Gun p. 119): the attacker holds / clinches the target, +2 dice on melee attacks against it.
  const superior = !!(target && weapon?.kind === 'melee' && holdBy(slice(ctx.state).holds, actor.id, target.id));
  // Openings (Run & Gun p. 111-112): a Feint on this target (its defense), a failed Disarm of this target (+2 with that weapon).
  const s0 = slice(ctx.state);
  const feintOn = target && !charShot?.noDamage ? (s0.openings || []).find((o) => o.kind === 'feint' && o.attackerId === actor.id && o.defenderId === target!.id) || null : null;
  const counter = target && weapon ? (s0.openings || []).find((o) => o.kind === 'counter' && o.attackerId === actor.id && o.defenderId === target!.id && o.weaponId === weapon.id) || null : null;
  // Broken Grip (Run & Gun p. 113): −1 per injured arm on Subduing and Clinch.
  const grip = action?.id === 'subduing' || action?.id === 'clinch' ? (actor.afflictions || []).find((a) => a.kind === 'brokenGrip' && stillActive(a.until, ctx.state.combat, ctx.now)) : null;
  // Target lock of the firing vehicle (SR5 p. 184) and Target Device of its rigger (Rigger 5.0 p. 30).
  const lock = gun && targetToken ? (ctx.state.rigging?.locks || []).find((l) => l.actorId === actor.id && l.vehicleId === gun.vehicle.id && targetKey(ctx.state, l.targetTokenId) === targetKey(ctx.state, targetToken!.id)) || null : null;
  const turnKey = combatTurnKey(ctx.state);
  const designation = gun && targetToken ? (ctx.state.rigging?.designations || []).find((d) => d.riggerId === actor.id && targetKey(ctx.state, d.targetTokenId) === targetKey(ctx.state, targetToken!.id) && (d.turn === null || d.turn === turnKey)) || null : null;
  // A mounted weapon fires from its vehicle's token when the vehicle is on the map; so does someone aboard.
  const attackerToken = road ? road.from : (gun ? vehicleToken(map, actor.id, gun.vehicle.id) : null) || tokenOf(map, actor.id)
    || (attackerAboard ? vehicleToken(map, attackerAboard.owner.id, attackerAboard.vehicle.id) : null);
  const mpc = Number(map?.metersPerCell) || 1;
  const area = weapon && isAreaWeapon(weapon);
  let point: Point | null = null;
  if (area) {
    if (isObj(p.point) && map) point = { x: int(p.point.x, 0, map.width - 1), y: int(p.point.y, 0, map.height - 1) };
    else if (targetToken) point = { x: targetToken.x, y: targetToken.y };
  }
  // Environmental modifier (SR5 p. 175) from the token distance (range column), the target cell's light, the map weather,
  // smoke clouds on the line of fire and flash-paks, after the attacker's vision: « long range (34 m) −3 » when the range
  // is the only condition, else « env. (range, light) −6 ». Labels are dictionary keys (sheet/common.tsx rollBreakdown).
  const bonus: RollBonusLine[] = [];
  let range: Loose | null = null;
  let env: Loose | null = null;
  const aimAt = point || (targetToken ? { x: targetToken.x, y: targetToken.y } : null);
  // Line of sight and cover of the target (SR5 p. 189-190, shared/vision.ts coverBetween): a ranged attack at a character's token,
  // both tokens on the map (not blasts, not vehicles, not a test action). No line of sight = Blind Fire (SR5 p. 178).
  let cover: CoverInfo | null = null;
  if (weapon && weapon.kind !== 'melee' && !area && action?.kind !== 'test' && attackerToken && targetToken && !targetToken.vehicleId && !passenger && map) {
    cover = coverBetween(map, attackerToken, targetToken, { targetProne: (targetToken.status || []).includes(PRONE_STATUS), metersPerCell: mpc });
  }
  // In a chase without a known distance (two pursuers): the light and the weather still count, the GM adds the range.
  if (weapon && weapon.kind !== 'melee' && (attackerToken || road) && aimAt) {
    const meters = attackerToken ? cellDistance(attackerToken, aimAt, mpc) : 0;
    range = attackerToken ? rangeFor(weapon, actor, meters) : null;
    env = environmentFor({
      map, from: attackerToken, to: aimAt, meters: range?.meters ?? meters, light: road ? road.light : null,
      rangeIndex: range ? RANGE_BANDS.findIndex((b) => b.id === range!.id) : null,
      litRatio: (map!.lighting || 'bright') !== 'bright' ? createVisionContext(map!).litRatio : null,
      blasts: activeBlasts(slice(ctx.state).blasts.filter((b) => b.mapId === map!.id), ctx.state.combat, ctx.now),
      senses: attackSenses(actor, tokenVision(attackerToken, actor, effectsLookup()), weapon),
      blind: !!cover && !cover.los,
    });
    if (env.rangeOnly) {
      if (range?.mod) bonus.push({ label: `${range.label} (${range.meters} m)`, value: range.mod });
    } else if (env.value) {
      // Short label (roll lines are cut at 40 characters): the columns that count, « env. (range, light) −6 ».
      const cols = ['range', 'visibility', 'light', 'wind'].filter((k) => env!.levels[k] > 0).map((k) => (k === 'light' && env!.blind ? 'blind fire' : k));
      bonus.push({ label: cols.length === 1 && cols[0] === 'blind fire' ? 'blind fire' : `env. (${cols.join(', ')})`, value: env.value });
    }
  }
  if (action?.dice) bonus.push({ label: action.name, value: action.dice });
  // A handheld weapon fired out of a vehicle in a chase, at someone outside it: −2 (SR5 p. 205).
  if (ride && !ride.crashed && !gun && weapon && targetAboard?.vehicle.id !== ride.vehicleId) {
    bonus.push({ label: tk('Firing from a vehicle in a chase'), value: -2 });
    // A gyro mount neutralizes up to 6 points of movement modifiers (SR5 p. 432).
    if (hasGyroMount(weapon)) bonus.push({ label: tk('Gyro mount'), value: Math.min(2, GYRO_MOVEMENT) });
  }
  if (calledShot) bonus.push({ label: calledShot.label, value: calledShot.mod });
  // The called shot's modifier (a location's for Specific Target), then the techniques that lower it (Run & Gun p. 135-141).
  const shotLines = charShot ? calledShotLines(charShot, actor, { location, holdKind: target ? holdBy(slice(ctx.state).holds, target.id, actor.id)?.kind : null, ranged: weapon?.kind === 'ranged' }) : [];
  for (const l of shotLines) bonus.push({ label: l.label, value: l.value });
  // Sharpshooter (Run & Gun p. 127): −1 on the ranged attacks without a called shot.
  const sharp = sharpshooterLine(actor, { ranged: weapon?.kind === 'ranged' && !gun, called: !!charShot || !!calledShot || action?.id === 'called-shot' });
  if (sharp) bonus.push(sharp);
  if (superior) bonus.push({ label: tk('Superior Position'), value: SUPERIOR_POSITION });
  // Yielding Force (Throw): +1 die to the throws (Run & Gun p. 141). Multiple Opponent Combat: +1 / +2 before the split (p. 139).
  if ((action?.move === 'throw' || action?.move === 'sacrifice-throw') && yieldingForceThrow(actor)) bonus.push({ label: 'Yielding Force (Throw)', value: 1 });
  const opponents = multi ? multipleOpponentBonus(actor, multi.of) : 0;
  if (opponents) bonus.push({ label: 'Multiple Opponent Combat', value: opponents });
  // Rigger 5.0 chase: size and Speed of the vehicle aimed at, dice of this turn's maneuvers (p. 176-181).
  if (weapon && ctx.state.chase?.active) {
    bonus.push(...attackLines(ctx.state.chase, {
      ride, target: targetVehicle ? chased : null, size: targetVehicle ? sizeModifier(targetVehicle) : 0, mounted: !!gun, multi: !!multi, ranged: weapon.kind === 'ranged', actorId: actor.id, skill: skillRating(actor, weapon.skill),
    }));
  }
  if (counter) bonus.push({ label: tk('Failed disarm'), value: counter.value });
  if (grip) bonus.push({ label: tk('Broken Grip'), value: -(grip.count || 1) });
  // Escape from an entanglement: Escape Artist + AGI (Complex); from a pin: BOD + STR (Simple) — Run & Gun p. 111-112.
  const escapeTest = escapeFrom ? escapeTestOf(escapeFrom.kind) : null;
  // Reversal (interrupt): Defiant Dance lowers the threshold by 1 against a subdue hold (Run & Gun p. 137).
  const reverseThreshold = reverseFrom
    ? Math.max(1, reverseFrom.net - (reverseFrom.kind === 'subdue' && CALLED_SHOT_EASE.some((e) => e.shot === 'reversal' && e.techniques.some((t) => unlockNames(actor).has(norm(t)))) ? 1 : 0))
    : 0;
  if (designation?.net) bonus.push({ label: tk('Target Device'), value: designation.net });
  // Launcher ammunition: the minigrenade profile listed on the sheet gives DV / AP / blast.
  // Without one (Chummer did not list it): the loaded minigrenade, or the catalog minigrenade chosen in the dialog.
  let profile: Loose | null = null;
  if (weapon && rangeClass(weapon) === 'grenadeLauncher' && !isLauncherProfile(weapon)) {
    const rounds = launcherRounds(actor, weapon);
    const pick = p.profileId ? rounds.find((r: Loose) => r.id === str(p.profileId, 60)) : rounds.find((r: Loose) => r.loaded || r.sheet);
    if (p.profileId && !pick) ctx.fail('Unknown ammunition for this grenade launcher');
    if (!pick) ctx.fail('Choose the minigrenade to fire');
    profile = pick.w;
  }
  const source = profile || weapon;
  const dmg: { dv: number | null; type: DamageType } = source ? weaponDamage(actor, source) : { dv: null, type: 'P' };
  // Rigger 5.0 p. 179: a melee attack from a moving vehicle takes its Speed; a weapon mounted on it has half its Body for Strength.
  const swing = weapon?.kind === 'melee' && action?.kind !== 'test' && chased ? meleeSpeed(ctx.state.chase, ride) : 0;
  if (swing && dmg.dv !== null) {
    dmg.dv += swing;
    if (gun && /str|for/i.test(String(weapon?.damage || ''))) dmg.dv += Math.ceil(vehicleStats(gun.vehicle).body / 2) - attr(actor, 'STR');
  }
  const atkId = ctx.uid('atk');
  if (action?.kind === 'test') {
    // Own pool, no weapon (Clinch, Kip-Up, Reading the Defense: weapon skill + INT).
    if (action.weaponSkill && weapon) payload.skillId = weapon.skill;
    else if (action.skillId) payload.skillId = action.skillId;
    payload.attr = action.attr;
    delete payload.weaponId;
    payload.label = action.name;
    if (escapeTest) {
      payload.attr = escapeTest.attr;
      if (escapeTest.attr2) payload.attr2 = escapeTest.attr2;
      else delete payload.attr2;
      if (escapeTest.skillId) payload.skillId = escapeTest.skillId;
      else delete payload.skillId;
    }
  }
  const targetName = targetVehicle?.name || target?.name || targetToken?.name || '';
  const roll = performRoll(ctx, payload, {
    ...(multi ? { split: { of: multi.of, index: multi.index } } : {}),
    ...(gun ? gun.internal : {}),
    // A gun port of the vehicle they fire from (Rigger 5.0 p. 160).
    ...(!gun && weapon?.kind === 'ranged' && attackerRide && gunPortRc(attackerRide.vehicle) ? { recoilExtra: { label: tk('Gun port'), value: gunPortRc(attackerRide.vehicle) } } : {}),
    bonus: [...bonus, ...(gun?.internal.bonus || [])], rounds: action?.rounds, rng: nextRng(),
    // An escape, a reversal or a trick shot makes no attack: its roll is linked to none.
    logExtra: { attackId: (target || point) && !escapeFrom && !reverseFrom && !charShot?.outOfCombat ? atkId : undefined, ...(targetName ? { targetName } : {}), ...(action ? { actionName: action.name } : {}), ...(range ? { range: { band: range.id, meters: range.meters, ...(range.beyond ? { beyond: true } : {}) } } : {}) },
  });
  // Costs of the special action, once the roll went through.
  if (action && !laterMulti) {
    if (action.edge) actor.edge.current = Math.max(0, actor.edge.current - action.edge);
    if (action.ini) spendInitiative(ctx, actor.id, action.ini, action.name);
    const turn = turnOf(ctx.state, actor.id);
    if (action.once && turn) turn.once.push(action.id);
  }
  // Action counter of the tracker (SR5 p. 164-167): the special action's own type, else the fire option's (SS/SA/BF/FA
  // Simple, SA burst/LB/FA 10/suppressive Complex), a melee attack Complex, a thrown weapon Simple.
  // Multiple Attacks: the attack and the Free Action are counted once, by the first attack (SR5 p. 164, 196).
  if ((action || source) && !laterMulti) {
    if (multi) recordAction(ctx, { actorId: actor.id }, { type: 'free', label: { t: 'Multiple attacks' }, actionId: 'multiple-attacks', auto: true });
    const fireAction = FIRE_BY_ID[String(roll.fire?.mode || payload.fireMode || '')]?.action;
    // A vehicle-mounted weapon takes a Complex Action in any fire mode (SR5 p. 183); breaking free of a pin a Simple one.
    const type = escapeTest?.type || action?.type || (gun ? 'complex' : attackActionType({ fireAction, melee: weapon?.kind === 'melee' }));
    const what: I18nMessage = action
      ? source ? { t: '{a} · {b}', params: { a: { t: action.name }, b: biName(source) } } : { t: action.name }
      : { t: tk('Attack — {weapon}'), params: { weapon: biName(source!) } };
    // A drone firing on its own records on its own tracker entry.
    const droneEntry = gun?.internal.basePool ? ctx.state.combat?.entries.find((e) => e.kind === 'drone' && e.vehicleId === gun.vehicle.id && !e.out) : null;
    recordAction(ctx, droneEntry ? { entryId: droneEntry.id } : { actorId: actor.id }, { type, label: what, attack: action?.kind !== 'test', auto: true, ...(roll.fire?.recoil ? { fire: true } : {}) });
    // Calling a shot is a Free Action on top of the attack (SR5 p. 163, 195).
    if (calledShot || charShot || action?.id === 'called-shot') {
      recordAction(ctx, droneEntry ? { entryId: droneEntry.id } : { actorId: actor.id }, { type: 'free', label: { t: 'Call a shot' }, actionId: 'call-shot', auto: true });
    }
  }
  const gmOnly = !!roll.secret || !!(actor.type === 'npc' && actor.hidden);
  const s = slice(ctx.state);
  const base = {
    ts: ctx.now, mapId, attackerId: actor.id, attackerName: actor.name, attackLogId: roll.logId, hits: roll.hits,
    weaponName: source ? biName(source) : null, ...(action ? { actionId: action.id, actionName: action.name } : {}), ...(gmOnly ? { gmOnly: true } : {}),
  };
  // Trick Shot (SR5 p. 196): out of combat, the hits become bonus dice on the next Intimidation test — no attack on anybody.
  if (charShot?.outOfCombat) {
    logAttack(ctx, tk('Trick shot: {name} gets +{n} dice on their next Intimidation test (or a known ally’s, SR5 p. 196).'), { name: actor.name, n: roll.hits }, gmOnly);
    const { entry, ...out } = roll;
    return out;
  }
  // Escape (Run & Gun p. 111-120): hits ≥ the hold's net hits break free. A failed Break Free from a pin adds the missing hits
  // to the boxes of ripping free this Action Phase (Run & Gun p. 112).
  if (escapeFrom) {
    const params = { name: actor.name, holder: escapeFrom.holderName, n: roll.hits, threshold: escapeFrom.net };
    if (roll.hits >= escapeFrom.net) {
      releaseHold(ctx, escapeFrom);
      logAttack(ctx, escapeFrom.kind === 'pin' ? tk('{name} breaks free of the pin ({n} hit(s), threshold {threshold}).') : tk('{name} escapes {holder}’s hold ({n} hit(s), threshold {threshold}).'), params, gmOnly || escapeFrom.gmOnly);
    } else {
      if (escapeFrom.kind === 'pin') escapeFrom.shortfall = escapeFrom.net - roll.hits;
      logAttack(ctx, escapeFrom.kind === 'pin' ? tk('{name} fails to break free of the pin ({n} hit(s), threshold {threshold}).') : tk('{name} fails to escape {holder}’s hold ({n} hit(s), threshold {threshold}).'), params, gmOnly || escapeFrom.gmOnly);
    }
    const { entry, ...out } = roll;
    return { ...out, escaped: roll.hits >= escapeFrom.net };
  }
  // Reversal (interrupt, Run & Gun p. 124): hits ≥ the hold's net hits (Defiant Dance: −1) turn the grapple around.
  if (reverseFrom) {
    const params = { name: actor.name, holder: reverseFrom.holderName, n: roll.hits, threshold: reverseThreshold };
    const ok = roll.hits >= reverseThreshold;
    if (ok) reverseHold(ctx, reverseFrom, roll.hits, gmOnly);
    else logAttack(ctx, tk('{name} fails to reverse {holder}’s hold ({n} hit(s), threshold {threshold}).'), params, gmOnly || reverseFrom.gmOnly);
    const { entry, ...out } = roll;
    return { ...out, reversed: ok };
  }
  // Area weapon: scatter, blast, a soak for every token caught in it.
  if (area && point && map) {
    const from = attackerToken ? { x: attackerToken.x, y: attackerToken.y } : null;
    let land: Landing;
    if (roll.critGlitch && from) land = { x: from.x, y: from.y, meters: cellDistance(from, point, mpc), scattered: true, fumble: true };
    else {
      land = rollScatter({ from, to: point, hits: roll.hits, dice: scatterDice(weapon), threshold: THROW_THRESHOLD, metersPerCell: mpc, width: map.width, height: map.height });
      // Glitch: the scatter distance is doubled (SR5 p. 182, motion sensor).
      if (roll.glitch && land.scattered) {
        const clampTo = (v: number, max: number) => Math.max(0, Math.min(max - 1, Math.round(v * 10) / 10));
        land = { ...land, meters: land.meters * 2, x: clampTo(point.x + (land.x - point.x) * 2, map.width), y: clampTo(point.y + (land.y - point.y) * 2, map.height), glitch: true };
      }
    }
    const blast: BlastProfile = blastOf(source, actor) || { dv: null, type: 'P', ap: 0, falloff: null, radius: null, damaging: false };
    // What the blast leaves: an explosion (until the end of the Combat Turn) or a cloud / flash-pak (until the end of the fight).
    const effect = areaEffectOf(source);
    const lasting = LASTING_EFFECTS.includes(effect);
    if (lasting && !blast.radius && !blastReach(blast)) blast.radius = 10;
    // Gas: what the grenade holds (loaded gas, else named, else CS). Only the GM (or a launcher round picked from the catalog,
    // which holds no gas) chooses another one at the throw.
    const held = heldToxin(source) || (isGrenade(source) ? 'cs' : null);
    const asked = ctx.isGM || !held ? TOXIN_BY_ID[str(p.toxinId, 20)] : null;
    const gas = asked && !asked.vector.includes('injection') ? asked : null; // injection toxins go in a syringe, not a grenade
    const toxin = effect === 'gas' ? gas || TOXIN_BY_ID[held as string] || TOXIN_BY_ID.cs : null;
    if (toxin) blast.damaging = false; // the toxin replaces the grenade's damage
    if (action?.dv && blast.damaging) blast.dv! += action.dv;
    const hits: BlastHit[] = [];
    if (toxin) {
      // Gas: a Toxin Resistance Test (BOD + WIL) for every token caught (a chemical seal, or a gas mask against an
      // inhalation-only toxin, protects).
      for (const tok of map.tokens || []) {
        if (!tok.actorId || !ctx.state.actors[tok.actorId] || tok.vehicleId) continue; // a sealed vehicle is not poisoned
        const m = cellDistance(tok, land, mpc);
        if (m > blast.radius!) continue;
        const victim = ctx.state.actors[tok.actorId];
        const hidden = gmOnly || (victim.type === 'npc' && victim.hidden);
        if (toxinProtection(victim, toxin) === 'immune') {
          logAttack(ctx, tk('{target} is protected from the gas ({toxin}).'), { target: victim.name, toxin: { t: toxin.name } }, hidden);
          continue;
        }
        const atk = push<Attack>(ctx.state, s.list, {
          ...base, id: ctx.uid('atk'), kind: 'toxin', targetId: victim.id, targetTokenId: tok.id, targetName: victim.name,
          toxinId: toxin.id, toxinName: { fr: toxin.name, en: toxin.en }, dv: toxin.power, modifiedDv: toxin.power, type: toxin.effects.includes('physical') ? 'P' : 'S',
          ap: toxin.penetration, meters: m, status: 'soak', ...(hidden ? { gmOnly: true } : {}),
        }, MAX_ATTACKS);
        hits.push({ actorId: victim.id, tokenId: tok.id, name: victim.name, dv: toxin.power, meters: m, attackId: atk.id });
      }
    } else if (blast.damaging) {
      for (const tok of map.tokens || []) {
        if (!tok.actorId || !ctx.state.actors[tok.actorId]) continue;
        const m = cellDistance(tok, land, mpc);
        const dv = blastDvAt(blast, m);
        if (dv <= 0) continue;
        const victim = ctx.state.actors[tok.actorId];
        const hitVehicle = tok.vehicleId ? vehicleOf(victim, tok.vehicleId) : null;
        if (tok.vehicleId) {
          // Area attacks damage the vehicle (and its passengers, who have their own tokens or are the GM's call — SR5 p. 205).
          if (!hitVehicle) continue;
          const atk = addVehicleSoak(ctx, {
            owner: victim, vehicle: hitVehicle, dv, ap: blast.ap + (action?.ap || 0), attacker: actor, weaponName: biName(source), mapId, tokenId: tok.id,
            gmOnly: gmOnly || (victim.type === 'npc' && !!victim.hidden),
          });
          if (blast.type === 'S') atk.type = 'S';
          hits.push({ actorId: victim.id, tokenId: tok.id, name: hitVehicle.name, dv, meters: m, attackId: atk.id });
          addPassengerSoaks(ctx, {
            owner: victim, vehicle: hitVehicle, dv, ap: blast.ap + (action?.ap || 0), type: blast.type, weaponName: biName(source), attacker: actor, mapId,
            gmOnly: gmOnly || (victim.type === 'npc' && !!victim.hidden),
          });
          continue;
        }
        const atk = push<Attack>(ctx.state, s.list, {
          ...base, id: ctx.uid('atk'), kind: 'blast', targetId: victim.id, targetTokenId: tok.id, targetName: victim.name,
          dv, type: blast.type, ap: blast.ap + (action?.ap || 0), meters: m, status: 'soak', modifiedDv: dv,
          ...(gmOnly || (victim.type === 'npc' && victim.hidden) ? { gmOnly: true } : {}),
        }, MAX_ATTACKS);
        hits.push({ actorId: victim.id, tokenId: tok.id, name: victim.name, dv, meters: m, attackId: atk.id });
      }
    }
    const b = push<Blast>(ctx.state, s.blasts, {
      id: atkId, ts: ctx.now, mapId: map.id, attackerId: actor.id, attackerName: actor.name, weaponName: biName(source), from, aim: point,
      x: land.x, y: land.y, meters: land.meters, scattered: !!land.scattered, dir: land.dir || null, dist: land.dist || null,
      ...(land.fumble ? { fumble: true } : {}), ...(land.glitch ? { glitch: true } : {}), hitsRolled: roll.hits,
      dv: blast.damaging ? blast.dv : null, type: blast.type, ap: blast.ap, falloff: blast.falloff, radius: blast.radius, reach: blastReach(blast), hits, ...(gmOnly ? { gmOnly: true } : {}),
      effect, until: untilFor(ctx.state.combat, ctx.now, lasting ? { long: true } : { turns: 1 }), ...(toxin ? { toxinId: toxin.id, toxinName: { fr: toxin.name, en: toxin.en } } : {}),
    }, MAX_BLASTS);
    if (land.scattered) logAttack(ctx, tk('{weapon} scatters {m} m ({dir} on the diagram).'), { weapon: biName(source), m: land.meters, dir: land.dir ? land.dir[0] + land.dir[1] : '—' }, gmOnly);
    else logAttack(ctx, tk('{weapon} lands right on the aimed point.'), { weapon: biName(source) }, gmOnly);
    return { ...roll, entry: undefined, blastId: b.id, blast: b };
  }
  if (!target) {
    const { entry, ...out } = roll;
    return out;
  }
  // Targeted attack: the defender rolls next (no hit = missed at once).
  const fireDef = roll.fire ? (roll.fire.defense !== undefined ? roll.fire.defense : FIRE_BY_ID[roll.fire.mode ?? '']?.defense || 0) : 0;
  const noDamage = !!(action?.noDamage || charShot?.noDamage);
  const atk = push<Attack>(ctx.state, s.list, {
    ...base, id: atkId, kind: weapon?.kind === 'melee' || action?.kind === 'test' ? 'melee' : 'ranged', targetId: target.id, targetTokenId: passenger ? null : targetToken?.id || null, targetName,
    ...(passenger ? { passenger } : {}),
    dv: noDamage ? null : dmg.dv === null ? null : dmg.dv + (action?.dv || 0) + (charShot?.dv || 0),
    // Harder Knock (SR5 p. 195): the Stun weapon deals Physical damage.
    type: charShot?.id === 'harder-knock' ? 'P' : dmg.type,
    // Bulls-Eye Double-Tap/Burst (Run & Gun p. 116): AP × the rounds of the burst, ×3 at most.
    ap: charShot?.fx?.apBurst ? apOf(source) * Math.min(3, Math.max(1, roll.fire?.rounds || 1)) : apOf(source) + (action?.ap || 0),
    reach: weapon?.kind === 'melee' ? (Number(weapon.reach) || 0) + (action?.reach || 0) + (/troll/i.test(actor.metatype || '') ? 1 : 0) : 0,
    defenseMod: (fireDef || 0) - (lock?.net || 0), ...(fireDef || lock ? { defenseLabel: lock ? (fireDef ? tk('fire mode, target lock') : tk('target lock')) : tk('fire mode') } : {}), actionDefense: action?.defense || 0,
    ...(calledShot ? { calledShot: calledShot.id } : charShot ? { calledShot: charShot.id } : {}),
    ...(roll.critGlitch ? { glitch: 'critical' as const } : roll.glitch ? { glitch: 'glitch' as const } : {}),
    ...(weapon && usesAmmo(weapon) && isGelAmmo(weapon.ammoKind) ? { gel: true } : {}), ...(superior ? { superior: true } : {}),
    ...(noDamage ? { noDamage: true } : {}), ...(range ? { range: { band: range.id, meters: range.meters } } : {}),
    ...(cover ? { cover: { level: cover.level, los: cover.los, obscured: cover.obscured, reason: cover.reason } } : {}),
    ...(weapon?.natural ? { natural: { power: weapon.natural.power, element: weapon.natural.element ?? null } } : {}),
    ...(targetVehicle ? { vehicle: { vehicleId: targetVehicle.id, name: targetVehicle.name }, ...(/\(e\)|elec/i.test(String(source?.damage || '')) ? { electric: true } : {}) } : {}),
    // Specific Target (Run & Gun p. 112-115), Break Weapon (p. 111), a Feint used up (p. 111-112).
    ...(location ? { location: location.id, wantEffects: hitEffectsFor(location, effectIds(p.effects), 99), piercing: weapon?.kind !== 'melee' || weapon.skill === 'blades' } : {}),
    ...(charShot?.id === 'break-weapon' ? { breakWhat: p.breakWhat === 'reach' ? 'reach' as const : 'accuracy' as const } : {}),
    ...(feintOn ? { feint: Math.abs(feintOn.value) } : {}),
    ...(shotLines.some((l) => l.technique) ? { shotEase: shotLines.filter((l) => l.technique).length } : {}),
    // Ammo shots (Run & Gun p. 116-118): Body alone against an enhanced Blast Out of Hands; Specific Target with AV / assault
    // cannon rounds (Up the Ante) or stun rounds (That Hit the Spot!).
    ...(charShot?.fx?.bodyOnly ? { bodyOnly: true } : {}),
    ...(location && loadedAmmo.some((a) => UP_THE_ANTE_AMMO.includes(a)) ? { upTheAnte: true } : {}),
    ...(location && loadedAmmo.some((a) => HIT_THE_SPOT_AMMO.includes(a)) ? { hitTheSpot: true } : {}),
    ...(multi ? { multi: { index: multi.index, of: multi.of } } : {}),
    status: roll.hits > 0 ? 'defense' : 'missed', ...(roll.hits > 0 ? {} : { resolvedTs: ctx.now }),
    ...((target.type === 'npc' && target.hidden) || chased?.hidden ? { gmOnly: true } : {}),
  }, MAX_ATTACKS);
  // Speed at or over the attacker's Strength: a Strength test, or the weapon is gone after the impact (Rigger 5.0 p. 179).
  if (swing && !gun && weapon && roll.hits > 0 && weapon.skill !== 'unarmed_combat' && swing >= attr(actor, 'STR')) {
    ctx.state.chase!.pending.push({ id: ctx.uid('chp'), chaseVehicleId: ride!.id, personId: actor.id, weaponId: weapon.id, threshold: swing, onFail: 'drop', reason: { t: tk('{name}: Strength to keep {weapon}'), params: { name: actor.name, weapon: biName(weapon) } } });
  }
  // The openings this attack used (Run & Gun p. 111-112).
  if (feintOn || counter) s.openings = (s.openings || []).filter((o) => o !== feintOn && o !== counter);
  if (atk.status === 'missed') {
    logAttack(ctx, tk('{attacker} misses {target}.'), { attacker: atk.attackerName, target: atk.targetName }, atk.gmOnly);
    knockDownGlitch(ctx, atk);
    disarmFailed(ctx, atk);
    resolveMove(ctx, atk, target); // a Shove that misses: the attacker falls; a throw that misses: the target slips out
  }
  const { entry, ...out } = roll;
  return { ...out, attackId: atk.id };
}

/**
 * Multiple Attacks (SR5 p. 196, Run & Gun p. 139): one weapon at 2+ targets in one Action Phase, a Free Action. At most half the
 * weapon's skill; no called shot (calling one is the Phase's other Free Action) and no special action that takes its own action
 * (Charge and Herding split fine). Every target is checked before the first roll; each attack takes its share of the pool
 * (`rollAttack` with `multi`), Edge spent once. Returns the first roll plus `multi: [{ attackId, targetName, hits, … }]`.
 */
function rollMultiple(ctx: ActionContext, p: AttackRollPayload) {
  const actor = actorOf(ctx, str(p.actorId, 60));
  if (!ctx.owns(actor.id)) ctx.fail('You can only roll for your own character');
  const weapon = p.weaponId ? findWeapon(actor, str(p.weaponId, 80)) : null;
  if (!weapon) ctx.fail('Multiple attacks need a weapon');
  if (isAreaWeapon(weapon) || weapon.vehicleId) ctx.fail('Multiple attacks: not with an area or a vehicle weapon');
  if (p.calledShot) ctx.fail('Multiple attacks: no called shot (one Free Action per Action Phase)');
  const actionId = p.actionId ? str(p.actionId, 40) : '';
  if (actionId && !MULTI_ATTACK_ACTIONS.includes(actionId)) ctx.fail('“{action}” takes its own action: no multiple attacks', { action: { t: ACTION_BY_ID[actionId]?.name || actionId } });
  const targets = Array.isArray(p.targets) ? [...new Set(p.targets.slice(0, 12).map((x) => str(x, 60)))] : [];
  if (targets.length < 2) ctx.fail('Choose two targets or more for multiple attacks');
  const rating = Number((actor.skills || []).find((s) => s.id === weapon.skill)?.rating) || 0;
  const max = maxMultipleAttacks(rating);
  if (targets.length > max) ctx.fail('{name} can make {n} attacks at most (half the combat skill)', { name: actor.name, n: max });
  const map = mapFor(ctx, p.mapId);
  for (const id of targets) {
    if (chaseTargetFor(ctx.state, id, ctx.isGM)) continue;
    const tok = (map?.tokens || []).find((t) => t.id === id);
    if (!tok || (!ctx.isGM && tok.hidden) || !tok.actorId || !ctx.state.actors[tok.actorId]) ctx.fail('Target not found on the map');
    if (tok.actorId === actor.id && !tok.vehicleId) ctx.fail('You can\'t target yourself');
  }
  const results = targets.map((targetTokenId, index) => rollAttack(ctx, { ...p, targets: undefined, targetActorId: undefined, targetTokenId }, { index, of: targets.length }));
  return {
    ...results[0],
    multi: results.map((r) => ({
      attackId: (r as { attackId?: string }).attackId, targetName: r.targetName, hits: r.hits, pool: r.pool, dice: r.dice, extra: r.extra, glitch: r.glitch, critGlitch: r.critGlitch,
    })),
  };
}

const isDown = (a: Actor): boolean => ['hors de combat', 'mort'].includes(statusOf(a)); // stored status values (French)

/**
 * Group attack (GM): each NPC makes its own normal attack on the target, one after the other (SR5 has no mob roll: the target's
 * defenses add up, −1 per attack already defended, SR5 p. 189). One that can't attack is skipped with its reason, the others go on.
 */
function rollGroup(ctx: ActionContext, p: GroupPayload) {
  const asked = (Array.isArray(p.attackers) ? p.attackers.slice(0, MAX_GROUP) : []).filter(isObj);
  const attackers = [...new Map(asked.map((a) => [str(a.actorId, 60), a])).entries()];
  if (!attackers.length) ctx.fail('Choose at least one attacker');
  const map = mapFor(ctx, p.mapId);
  const tokenId = p.targetTokenId ? str(p.targetTokenId, 60) : '';
  const targetToken = tokenId ? (map?.tokens || []).find((x) => x.id === tokenId) || null : null;
  if (tokenId && !targetToken) ctx.fail('Target not found on the map');
  const target = actorOf(ctx, targetToken ? targetToken.actorId || '' : str(p.targetActorId, 60));
  const person = !targetToken?.vehicleId;
  const aimed = targetToken || tokenOf(map, target.id);
  const wasDown = isDown(target);
  const attacks: Attack[] = [];
  const skipped: Array<{ actorId: string; name: string; reason: I18nMessage }> = [];
  for (const [id, a] of attackers) {
    const actor = ctx.state.actors[id];
    const skip = (t: string, params?: I18nParams) => skipped.push({ actorId: id, name: actor?.name || '?', reason: params ? { t, params } : { t } });
    if (!actor) skip(tk('Character not found'));
    else if (actor.type !== 'npc') skip(tk('player character'));
    else if (isDown(actor)) skip(tk('out of action'));
    else if (p.resolve && person && !wasDown && isDown(target)) skip(tk('target already down'));
    else {
      const best = a.weaponId ? null : groupOptions(actor, distanceOf(map, tokenOf(map, id), aimed))[0];
      if (!a.weaponId && (!best || best.block)) {
        skip(best?.block || tk('no weapon ready'));
        continue;
      }
      const weapon = a.weaponId ? findWeapon(actor, str(a.weaponId, 80)) : best!.weapon;
      if (weapon && (isAreaWeapon(weapon) || weapon.vehicleId)) {
        skip(tk('not with an area or a vehicle weapon'));
        continue;
      }
      const fireMode = a.weaponId ? (a.fireMode ? str(a.fireMode, 8) : undefined) : best!.fire?.id;
      let attackId: string | undefined;
      try {
        const roll = rollAttack(ctx, {
          actorId: id, weaponId: weapon?.id || str(a.weaponId, 80), ...(fireMode ? { fireMode } : {}), label: `Attack — ${weapon?.name || ''}`, // i18n-ignore: stored label
          mapId: p.mapId, ...(targetToken ? { targetTokenId: targetToken.id } : { targetActorId: target.id }),
        }, null);
        attackId = (roll as { attackId?: string }).attackId;
      } catch (err) {
        if (!(err instanceof ActionError)) throw err;
        skip(err.i18nKey || err.message, err.i18nParams);
        continue;
      }
      if (p.endTurns) {
        // The one whose turn it is keeps it: the GM passes to the next as usual.
        const e = trackerEntry(ctx, { actorId: id });
        if (e && e.id !== ctx.state.combat!.currentId) {
          e.acted = true;
          e.delayed = false;
        }
      }
      if (!attackId) continue;
      const atk = getAttack(ctx, attackId);
      if (p.resolve) autoResolve(ctx, atk);
      attacks.push(atk);
    }
  }
  if (p.resolve && attacks.length > 1) {
    const boxes = (type: string) => attacks.reduce((n, a) => n + (a.split ? a.split[type as 'P' | 'S'] : a.damageType === type ? a.damage || 0 : 0), 0);
    logAttack(ctx, tk('Group attack on {target}: {n} attacks, {hits} hit, {p} Physical and {s} Stun boxes.'), {
      target: targetToken?.name || target.name, n: attacks.length, hits: attacks.filter((a) => a.status === 'done').length, p: boxes('P'), s: boxes('S'),
    }, attacks.some((a) => a.gmOnly));
  }
  return { attacks: attacks.map((a) => ({ id: a.id, attackerId: a.attackerId, status: a.status })), skipped };
}

/** The remaining steps of an attack without options: defense (cover of the map ticked, a Dodge / Parry / Block already paid), then soak. */
function autoResolve(ctx: ActionContext, atk: Attack): void {
  if (atk.status === 'defense') {
    const target = ctx.state.actors[atk.targetId];
    const prepaid = !atk.vehicle && target && turnOf(ctx.state, target.id)?.prepaid ? bestActiveDefense(target, atk.kind === 'melee' && !atk.ram) : null;
    doDefend(ctx, atk, { situations: defaultSituations(ctx, atk), options: prepaid ? [prepaid.id] : [] });
  }
  if (atk.status === 'soak') doSoak(ctx, atk, {});
}

const actions: ServerModule['actions'] = {};
if (process.env.SR_ATTACK_TEST === '1') {
  secondChanceDice.next = nextRng;
  /** Test hook only: { rolls: [[faces], …] } loads the next rolls of this module (one list per roll, faces cycled); [] = random. */
  actions['attack/testDice'] = {
    role: 'gm',
    handler(_ctx: ActionContext, p: { rolls?: unknown } = {}) {
      testRolls = Array.isArray(p.rolls)
        ? p.rolls.slice(0, 50).map((r) => (Array.isArray(r) ? r.slice(0, 60).map((f) => Math.max(1, Math.min(6, Math.round(Number(f)) || 1))) : []))
        : [];
      return { rolls: testRolls.length };
    },
  };
}

const mod: ServerModule = {
  name: 'attacks',

  init(state: TableState) {
    slice(state);
  },

  actions: {
    // Attack roll with a target / an aimed point / a special action. Payload = the dice/roll payload +
    // { targetTokenId?, targetActorId?, point?: { x, y } (area weapons), actionId?, profileId? (launcher ammunition), mapId? (GM) }.
    'attack/roll': {
      role: 'any',
      handler(ctx: ActionContext, p: AttackRollPayload = {}) {
        // Multiple Attacks (SR5 p. 196): several targets share the pool.
        if (Array.isArray(p.targets) && p.targets.length > 1) return rollMultiple(ctx, p);
        return rollAttack(ctx, p, null);
      },
    },

    // GM: several NPCs attack one target. { attackers: [{ actorId, weaponId?, fireMode? }], targetTokenId? | targetActorId?, mapId?, resolve?, endTurns? }
    'attack/group': {
      role: 'gm',
      handler(ctx: ActionContext, p: GroupPayload = {}) {
        return rollGroup(ctx, p);
      },
    },

    // The target's owner (or the GM) defends: { attackId, options: ['dodge'|'parry'|'block'|'full'|…], situations: [...], modifier, explode }.
    'attack/defend': {
      role: 'any',
      handler(ctx: ActionContext, p: DefendPayload = {}) {
        const atk = getAttack(ctx, str(p.attackId, 60));
        const { entry, ...roll } = doDefend(ctx, atk, { options: ids(p.options), situations: ids(p.situations), modifier: p.modifier, explode: p.explode, vehicleArmor: p.vehicleArmor });
        return { roll, attack: atk };
      },
    },

    // Damage resistance: { attackId, modifier, explode } — damage applied to the target.
    'attack/soak': {
      role: 'any',
      handler(ctx: ActionContext, p: SoakPayload = {}) {
        const atk = getAttack(ctx, str(p.attackId, 60));
        const res = doSoak(ctx, atk, { modifier: p.modifier, explode: p.explode });
        if (!res) return { roll: null, attack: atk };
        const { entry, ...roll } = res;
        return { roll, attack: atk };
      },
    },

    // GM: roll the remaining steps without options (NPC defense then soak). { attackId }
    'attack/auto': {
      handler(ctx: ActionContext, p: AttackIdPayload = {}) {
        const atk = getAttack(ctx, str(p.attackId, 60));
        autoResolve(ctx, atk);
        return { attack: atk };
      },
    },

    // GM: settle by hand. { attackId, outcome: 'missed'|'damage', amount?, type? }
    'attack/resolve': {
      handler(ctx: ActionContext, p: ResolvePayload = {}) {
        const atk = getAttack(ctx, str(p.attackId, 60));
        if (atk.status === 'done' || atk.status === 'missed' || atk.status === 'cancelled') ctx.fail('Attack already resolved');
        if (p.outcome === 'damage') {
          const n = int(p.amount, 0, 100);
          const type = p.type === 'S' ? 'S' : 'P';
          if (n > 0 && atk.vehicle) {
            const { owner, vehicle } = attackVehicle(ctx, atk);
            damageVehicle(ctx, owner, vehicle, n, { gmOnly: atk.gmOnly });
            applyCalledShot(ctx, owner, vehicle, atk);
          } else if (n > 0) {
            const victim = actorOf(ctx, atk.targetId);
            applyDamage(ctx, victim, n, type);
            if (atk.kind !== 'toxin') checkKnockdown(ctx, atk, victim, n);
            // Specific Target settled by hand after the defense: the net hits bought the effects (Run & Gun p. 112).
            if (atk.location && (atk.net || 0) > 1) {
              atk.damage = n;
              atk.damageType = type;
              applyHitEffects(ctx, atk, victim);
            }
          }
          atk.damage = n;
          atk.damageType = type;
          atk.status = 'done';
          runHitHooks(ctx, atk); // a touch attack the GM settles as a hit: the patch / syringe is applied
        } else {
          atk.status = 'missed';
          logAttack(ctx, tk('{target} avoids {attacker}\'s attack.'), { target: atk.targetName, attacker: atk.attackerName }, atk.gmOnly);
        }
        atk.manual = true;
        atk.resolvedTs = ctx.now;
        return { attack: atk };
      },
    },

    // The attacker's owner or the GM withdraws a pending attack. { attackId }
    'attack/cancel': {
      role: 'any',
      handler(ctx: ActionContext, p: AttackIdPayload = {}) {
        const atk = getAttack(ctx, str(p.attackId, 60));
        if (!ctx.isGM && !(atk.attackerId && ctx.owns(atk.attackerId))) ctx.fail('Only the attacker (or the GM) can cancel');
        if (atk.status !== 'defense' && atk.status !== 'soak') ctx.fail('Attack already resolved');
        atk.status = 'cancelled';
        atk.resolvedTs = ctx.now;
        return { attack: atk };
      },
    },

    // GM: clear finished attacks (all: pending ones too) and blasts. { all?, blasts? }
    'attack/clear': {
      handler(ctx: ActionContext, p: ClearPayload = {}) {
        const s = slice(ctx.state);
        s.list = p.all ? [] : s.list.filter((a) => a.status === 'defense' || a.status === 'soak');
        if (p.blasts !== false) s.blasts = [];
        return { left: s.list.length };
      },
    },

    // GM (or the character's player): end an affliction (toxin effect) early. { actorId, afflictionId }
    'attack/removeAffliction': {
      role: 'any',
      handler(ctx: ActionContext, p: RemoveAfflictionPayload = {}) {
        const actor = actorOf(ctx, str(p.actorId, 60));
        if (!ctx.isGM) ctx.fail('GM only');
        actor.afflictions = (actor.afflictions || []).filter((a) => a.id !== str(p.afflictionId, 60));
        return {};
      },
    },

    // A grapple in progress (SR5 p. 195, Run & Gun p. 111-120). { holdId, op: 'damage' | 'release' | 'rip' }
    // damage (holder, subdue hold): Stun damage equal to the holder's STR, armor applies, no attack test — a Complex Action.
    // release: the holder (or the GM) lets go — not of a pin, which holds by itself.
    // rip (the pinned character, Free Action, Run & Gun p. 112): free at once, 1 box of unresisted Physical damage per net hit of
    // the pin, plus the hits a Break Free test missed this Action Phase.
    'attack/grapple': {
      role: 'any',
      handler(ctx: ActionContext, p: GrapplePayload = {}) {
        const hold = holdsOf(ctx.state).find((h) => h.id === str(p.holdId, 60));
        if (!hold) ctx.fail('Hold not found');
        if (p.op === 'rip') {
          if (hold.kind !== 'pin') ctx.fail('Only a pin can be ripped free');
          if (!ctx.owns(hold.heldId)) ctx.fail('Only the pinned character (or the GM) can do this');
          const pinned = actorOf(ctx, hold.heldId);
          const boxes = Math.max(0, hold.net) + Math.max(0, hold.shortfall || 0);
          releaseHold(ctx, hold);
          if (boxes) applyDamage(ctx, pinned, boxes, 'P');
          recordAction(ctx, { actorId: pinned.id }, { type: 'free', label: { t: 'Rip free of a pin' }, auto: true });
          logAttack(ctx, tk('{target} rips free of the pin: {n} Physical box(es), unresisted (Run & Gun p. 112).'), { target: pinned.name, n: boxes }, !!hold.gmOnly || (pinned.type === 'npc' && !!pinned.hidden));
          return { damage: boxes };
        }
        if (!ctx.owns(hold.holderId)) ctx.fail('Only the holder (or the GM) can do this');
        const holder = actorOf(ctx, hold.holderId);
        const held = actorOf(ctx, hold.heldId);
        const gmOnly = !!hold.gmOnly || (held.type === 'npc' && !!held.hidden);
        if (p.op === 'release') {
          if (hold.kind === 'pin' && !ctx.isGM) ctx.fail('A pin holds by itself: the pinned character breaks free');
          releaseHold(ctx, hold);
          logAttack(ctx, tk('{attacker} lets go of {target}.'), { attacker: holder.name, target: held.name }, gmOnly);
          return {};
        }
        if (p.op !== 'damage') ctx.fail('Unknown action');
        if (hold.kind !== 'subdue') ctx.fail('Subdue the target first');
        const dv = attr(holder, 'STR');
        const map = hold.mapId ? ctx.state.maps?.[hold.mapId] || null : mapFor(ctx, null);
        const atk = pushAttack(ctx, {
          mapId: map?.id || null, kind: 'melee', attackerId: holder.id, attackerName: holder.name, targetId: held.id, targetTokenId: tokenOf(map, held.id)?.id || null,
          targetName: held.name, weaponName: { fr: 'Prise (dégâts)', en: 'Hold (damage)' }, hits: 0, dv, modifiedDv: dv, type: 'S', ap: 0, status: 'soak', ...(gmOnly ? { gmOnly: true } : {}),
        });
        recordAction(ctx, { actorId: holder.id }, { type: 'complex', label: { t: 'Hold: Stun damage' }, auto: true });
        logAttack(ctx, tk('{attacker} hurts {target} in the hold: DV {dv}S, armor applies (SR5 p. 195).'), { attacker: holder.name, target: held.name, dv }, gmOnly);
        return { attackId: atk.id };
      },
    },

    // GM: the called shots at characters the table allows. { calledShots: [ids] | null (all) }
    'attack/settings': {
      handler(ctx: ActionContext, p: SettingsPayload = {}) {
        const s = slice(ctx.state);
        if (p.calledShots === null) delete s.calledShots;
        else if (Array.isArray(p.calledShots)) s.calledShots = CALLED_SHOTS.map((c) => c.id).filter((id) => (p.calledShots as unknown[]).includes(id));
        else ctx.fail('Invalid settings');
        return { calledShots: s.calledShots ?? null };
      },
    },

    // GM: remove one blast marker. { blastId }
    'attack/removeBlast': {
      handler(ctx: ActionContext, p: RemoveBlastPayload = {}) {
        const s = slice(ctx.state);
        s.blasts = s.blasts.filter((b) => b.id !== str(p.blastId, 60));
        return {};
      },
    },
  },

  filter: filterView,
};
Object.assign(mod.actions!, actions);

// Bleedout (Run & Gun p. 114): 1 box of unresisted Physical damage for every action the character takes but First Aid.
actionHooks.push((ctx, entry, spec) => {
  const actor = entry.actorId ? ctx.state.actors[entry.actorId] : null;
  if (!actor || spec.actionId === 'firstAid') return;
  if (!(actor.afflictions || []).some((a) => a?.kind === 'bleedout' && stillActive(a.until, ctx.state.combat, ctx.now))) return;
  applyDamage(ctx, actor, 1, 'P');
  logAttack(ctx, tk('{target} bleeds out: 1 Physical box for acting (Run & Gun p. 114).'), { target: actor.name }, actor.type === 'npc' && !!actor.hidden);
});

export default mod;
