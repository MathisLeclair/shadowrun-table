// Roll dialog: pool breakdown, modifiers of the actor's gear / qualities / powers / implants (shared/modifiers.js, with their
// 📖 reference and the situational switches « Tenue visible »…), wounds, limit, Push the Limit (Chance), GM secret → 'dice/roll'.
// The server recomputes everything (authority); the client only sends the switches turned on (conditions) and the bonuses left out (ignore).
// Usable by any module: <RollDialog game actor preset onClose /> where preset =
//   { label?, skillId?, attr?, attr2?, pool?, limit? (number|null: fixed by the caller), bonus?: [{label, value}], applyWounds? (default true),
//     test? ('composure'|'judgeIntentions'|'memory'|'liftCarry'|'defense'|'soak'|'drainResist'|'biofeedback'|'toxinResist': attribute tests with
//     modifiers of their own or without wound modifier — kept only on their own attributes, shared/modifiers.js checkedTest),
//     weaponId? (attack: limit = Accuracy + accessories, accessory dice), matrixLimit? ('attack'|'sleaze'|'dataProcessing'|'firewall') }
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, IconButton, NumberInput, Toggle, promptText } from '../../lib/ui.tsx';
import { canPin, findPin, togglePin } from './pinned.ts';
import { send, loadCatalog } from '../../lib/net.ts';
import { attr, skillPool, SKILL_BY_ID, ATTR_LABELS, skillDefaultLimit, skillEn, parseDamage } from '/shared/sr5.ts';
import { knowledgeRoll } from '/shared/skillsofts.ts';
import { rollContext, derivedWithModifiers, checkedTest, woundsApply, TEST_BY_LABEL, ROLL_TESTS, MATRIX_LIMIT_SKILLS } from '/shared/modifiers.ts';
import { t, tk, tn, tIfKnown, attrShort, attrLabel, limitLabel } from '../../lib/i18n.ts';
import { Overlay, DiceFaces, RollBadges, isGM, ownsActor, skillName, rollLabel } from './common.tsx';
import { knowledgeAttr } from './sheet-data.ts';
import { ruleRef } from '/shared/bookrefs.ts';
import { useModifiers, useEffectsLookup, effectText, sourceName, loadRollToggles as loadToggles, saveRollToggles as saveToggles, poolModsOf, limitOf, accuracyOf, type ModLine } from './modifiers-ui.tsx';
import { RollModifiersPanel, switchesOf, type PanelLine } from './RollModifiersPanel.tsx';
import { Select } from '../../lib/ui.tsx';
import { itemLabel } from './common.tsx';
import { usesAmmo, isGrenade, fireOptions, isUnarmed } from './inventory.ts';
import { ReloadDialog, fireSelectOptions, ammoKindLabel, actionLabel } from './weapon-ui.tsx';
import { useUI, setUI, toast } from '../../lib/ui-store.ts';
import { COMBAT_ACTIONS, actionsForWeapon, ACTION_BY_ID, isAreaWeapon, rangeFor, rangeClass, blastOf, blastReach, cellDistance, isUnlocked, RANGE_BANDS, environmentFor, attackSenses, activeBlasts, areaEffectOf, TOXINS, TOXIN_BY_ID, heldToxin, CALLED_SHOTS, CALLED_SHOT_DEF_BY_ID, calledShotBlock, holdBy, SUPERIOR_POSITION,
  calledShotUnlocked, calledShotLines, sharpshooterLine, HIT_LOCATIONS, HIT_LOCATION_BY_ID, HIT_EFFECTS, type CalledShotContext,
  maxMultipleAttacks, MULTI_ATTACK_ACTIONS, splitPool, multipleOpponentBonus } from '/shared/combat.ts';
import { createVisionContext, tokenVision } from '/shared/vision.ts';
import { CALLED_SHOT_BY_ID, VEHICLE_CALLED_SHOTS } from '/shared/vehicles.ts';
import { targetCandidates, attackMap, tokenOfActor, turnInfo, candidateOf, chaseAttackLines, chaseRide, chaseRoad, isChaseTarget, peopleInside, vehicleAround } from '../combat/attack-common.ts';
import { isLauncherProfile, launcherRounds } from './inventory.ts';
import type { Actor, FireInfo, GameView, KnowledgeType, ViewActor, Weapon } from '../../../shared/types.ts';
import type { DerivedMods, RollPreset, SheetModifier, ShownRoll } from './types.ts';
import { BookRef, SkillRef, RuleRef } from '../books/BookRef.tsx';
import { panMaster, panDevices, rollDevices, isMatrixDevice, connectionOf, wirelessOn, type GearMatrixStats, type RollDevice } from '/shared/matrix.ts';
import { findWeapon, strikeOf, strikeWeapon, STRIKE_SUFFIX } from '/shared/strikes.ts';
import { attackerFor } from '/shared/cyberlimbs.ts';
import { hasGyroMount, deployableOf, deployAction, recoilComp, recoilCount, recoilPenalty, aimBonus, aimCap, ignoresRecoil } from '/shared/recoil.ts';
import { vehicleStats } from '/shared/vehicles.ts';
import { gunPortRc } from '/shared/chase-gear.ts';

type TargetCandidate = ReturnType<typeof targetCandidates>[number];

/** Result of computeLimit(). */
interface LimitInfo {
  total: number | null;
  lines: ModLine[];
  parts: Array<[string, number]>;
  fixed?: boolean;
  name?: string;
}
/** Result of previewPool(). */
export interface PoolPreview {
  pool: number;
  parts: Array<[string, number]>;
  defaultLimit: string | null;
  spec: string;
  impossible: boolean;
  /** Rolled with a skillsoft: no Edge (SR5 p. 442). */
  soft?: boolean;
}

const MATRIX_LIMIT_LABELS: Record<string, string> = { attack: tk('Attack'), sleaze: tk('Sleaze'), dataProcessing: tk('Data Processing'), firewall: tk('Firewall') };

/** Device last chosen for a sheet Matrix test, per actor (this browser tab). */
const lastDevice = new Map<string, string>();
type MatrixStats = NonNullable<ReturnType<GearMatrixStats>>;

/** Catalog Matrix stats of the gear's commlinks / decks, loaded only when the actor has one besides the sheet's device. */
function useGearStats(needed: boolean): GearMatrixStats | undefined {
  const [ix, setIx] = useState<Map<string, MatrixStats> | null>(null);
  useEffect(() => {
    if (!needed || ix) return;
    let alive = true;
    loadCatalog<{ id: string; stats?: MatrixStats }>('gear').then((list) => {
      if (alive) setIx(new Map((list || []).filter((g) => g?.stats?.deviceRating).map((g) => [g.id, g.stats!])));
    });
    return () => {
      alive = false;
    };
  }, [needed, ix]);
  return ix ? (id) => ix.get(id) || null : undefined;
}

/** Client-side preview of the server pool computation (the server stays authoritative). Part labels are display text. */
export function previewPool(actor: Actor | null | undefined, preset: RollPreset, { useSpec }: { useSpec?: boolean } = {}): PoolPreview {
  const parts: Array<[string, number]> = [];
  let pool = 0;
  let defaultLimit: string | null = null;
  let spec = '';
  let impossible = false;
  let soft = false; // a skillsoft replaces the skill: no Edge (SR5 p. 442)
  if (actor && preset.skillId) {
    const sk = (actor.skills || []).find((s) => s.id === preset.skillId || s.name === preset.skillId);
    const kno = !sk ? knowledgeRoll(actor, preset.skillId) : null;
    if (kno) {
      const at = preset.attr || knowledgeAttr(kno.type as KnowledgeType);
      pool = kno.rating + attr(actor, at);
      parts.push([kno.viaSoft ? `${kno.name} (${kno.type === 'language' ? 'Linguasoft' : 'Knowsoft'})` : kno.name, kno.rating], [attrShort(at), attr(actor, at)]);
      spec = kno.spec;
      if (kno.viaSoft) soft = true;
      if (useSpec && kno.spec) {
        pool += 2;
        parts.push([t('spec. {spec}', { spec: kno.spec }), 2]);
      }
      defaultLimit = 'mental';
    } else {
      const def = SKILL_BY_ID[preset.skillId];
      const at = preset.attr || sk?.attr || def?.attr || 'AGI';
      // An implant weapon in a cyberlimb attacks with the limb's Agility (SR5 p. 456, shared/cyberlimbs.ts), like the server.
      const roller = preset.weaponId ? attackerFor(actor, findWeapon(actor, preset.weaponId)) : actor;
      const r = skillPool(roller, preset.skillId, { useSpec, attrOverride: preset.attr || undefined });
      impossible = !!r.impossible;
      pool = r.pool;
      spec = r.soft ? '' : sk?.spec || '';
      if (r.soft) {
        // Activesoft above the skill (SR5 p. 442): its rating, no specialization, no Edge.
        parts.push([`${skillName(sk, preset.skillId)} (Activesoft)`, r.soft.rating], [attrShort(at), attr(roller, at)]);
        soft = true;
      } else if (r.defaulting) parts.push([attrShort(at), attr(roller, at)], [t('defaulting'), -1]);
      else {
        parts.push([skillName(sk, preset.skillId), sk?.rating ?? 0], [attrShort(at), attr(roller, at)]);
        if (useSpec && sk?.spec) parts.push([t('spec. {spec}', { spec: sk?.spec }), 2]);
      }
      defaultLimit = skillDefaultLimit(def, at);
    }
  } else if (actor && preset.attr) {
    pool = attr(actor, preset.attr);
    parts.push([attrShort(preset.attr), pool]);
    if (preset.attr2) {
      pool += attr(actor, preset.attr2);
      parts.push([attrShort(preset.attr2), attr(actor, preset.attr2)]);
    }
  } else {
    pool = Math.max(0, Number(preset.pool) || 0);
    parts.push([t('dice'), pool]);
  }
  for (const b of preset.bonus || []) {
    if (!b.value) continue;
    pool += b.value;
    parts.push([tIfKnown(b.label), b.value]);
  }
  return { pool, parts, defaultLimit, spec, impossible, ...(soft ? { soft } : {}) };
}

/** Label sent to the server and stored in the log: UI key or stored name (each viewer translates it with rollLabel()). */
export function presetLabel(actor: Actor | null | undefined, preset: RollPreset): string {
  if (preset.label) return preset.label;
  if (preset.skillId) {
    const sk = (actor?.skills || []).find((s) => s.id === preset.skillId);
    const kno = knowledgeRoll(actor, preset.skillId); // knowledge skill, or a knowsoft on its own (soft:<gear id>)
    // SR5 skills: their English name (a dictionary key); custom and knowledge skills: as named.
    return SKILL_BY_ID[preset.skillId] ? skillEn(preset.skillId) : sk?.name || kno?.name || preset.skillId;
  }
  const labels = ATTR_LABELS as Record<string, string>;
  if (preset.attr) return preset.attr2 ? `${labels[preset.attr]} + ${labels[preset.attr2]}` : labels[preset.attr];
  return 'Dice roll';
}

/** The same label in the UI language (a weapon attack names the weapon in the UI language too). */
export function presetDisplayLabel(actor: Actor | null | undefined, preset: RollPreset): string {
  const w = preset.weaponId && /^(Attack|Attaque) — /.test(preset.label || '') ? findWeapon(actor, preset.weaponId) : null;
  if (w) return t('Attack — {weapon}', { weapon: itemLabel(w) });
  if (preset.label) return rollLabel(preset.label);
  if (preset.skillId) {
    const sk = (actor?.skills || []).find((s) => s.id === preset.skillId);
    const kno = knowledgeRoll(actor, preset.skillId);
    if (sk || !kno) return skillName(sk, preset.skillId);
    return kno.name;
  }
  if (preset.attr) return preset.attr2 ? `${attrLabel(preset.attr)} + ${attrLabel(preset.attr2)}` : attrLabel(preset.attr);
  return t('Dice roll');
}

/** Limit of the test: fixed by the caller, weapon Accuracy, device attribute, or the skill's limit — with its modifiers. */
function computeLimit(actor: Actor | null, preset: RollPreset, prev: PoolPreview, mods: SheetModifier[], rctx: { skillId?: string }, opts: object, device?: RollDevice | null): LimitInfo | null {
  if (preset.limit !== undefined) return { total: preset.limit, lines: [], parts: [], fixed: true };
  if (!actor) return null;
  if (preset.weaponId) {
    const w = findWeapon(actor, preset.weaponId);
    if (!w) return null;
    const acc = accuracyOf(actor, w, mods, rctx, opts);
    return acc.total === null ? null : { total: acc.total, lines: acc.lines, parts: acc.parts.map(([l, v], i): [string, number] => [i === 0 || l === 'accessories' ? t(l) : l, v]) };
  }
  if (preset.matrixLimit && (MATRIX_LIMIT_SKILLS as string[]).includes(rctx.skillId ?? '')) {
    const v = device ? Number(device[preset.matrixLimit as 'attack' | 'sleaze' | 'dataProcessing' | 'firewall']) || 0 : 0;
    const label = t(MATRIX_LIMIT_LABELS[preset.matrixLimit] || preset.matrixLimit);
    if (v > 0) return { total: v, lines: [], parts: [[device!.main ? label : `${label} (${itemLabel(device!)})`, v]] };
    // A device without that attribute (a commlink's Attack / Sleaze): the skill's own limit, as the server does.
  }
  if (!prev.defaultLimit) return null;
  const l = limitOf(actor, prev.defaultLimit, mods, rctx, opts);
  if (l.total === null) return null;
  const parts: Array<[string, number]> = [[limitLabel(prev.defaultLimit), l.base ?? 0], ...l.lines.filter((x) => x.state === 'applied').map((x): [string, number] => [sourceName(x.mod.source), x.value ?? 0])];
  return { total: l.total, lines: l.lines, parts, name: prev.defaultLimit };
}

interface RollDialogProps {
  game: GameView;
  /** Full sheet, an NPC stub (players), or null (free pool). */
  actor: ViewActor | null | undefined;
  preset?: RollPreset;
  onClose: () => void;
  /** Extra class on the dialog (it is rendered on <body>, outside the caller's markup). */
  className?: string;
}
export function RollDialog({ game, actor: viewActor, preset: initialPreset = {}, onClose, className }: RollDialogProps) {
  const gm = isGM(game);
  const actor = viewActor && 'attributes' in viewActor ? viewActor : null; // full sheet (pool preview, label)
  const sheet = actor && !('status' in actor && actor.status) && actor.attributes ? actor : null;
  const lookup = useEffectsLookup(); // vision senses of the attacker (light modifiers)
  // Weapon attack: the weapon can be switched in the dialog (ready weapons, « afficher tout » for the stowed ones); its skill and label follow.
  const [weaponId, setWeaponId] = useState<string | null>(initialPreset.weaponId || null);
  const [allWeapons, setAllWeapons] = useState(false);
  const weapon = weaponId && sheet ? findWeapon(sheet, weaponId) : null; // a strike (rifle butt…) too, shared/strikes.ts
  const basePreset: RollPreset = weapon && weaponId !== initialPreset.weaponId
    ? { ...initialPreset, weaponId: weapon.id, skillId: weapon.skill || 'exotic_weapon', label: `Attack — ${weapon.name}` } // i18n-ignore: stored label (rollLabel, labelI18n from the server)
    : initialPreset;
  // A vehicle-mounted weapon is fired with Gunnery (the server picks the attribute from the vehicle's control mode).
  const preset: RollPreset = weapon?.vehicleId ? { ...basePreset, skillId: 'gunnery' } : basePreset;
  const [fireMode, setFireMode] = useState<string | null>(null);
  const [deploy, setDeploy] = useState<boolean | null>(null); // bipod / tripod switch (null: as the weapon is)
  const [ammoOverride, setAmmoOverride] = useState(false);
  // Target (map token), special action, launcher ammunition, aimed point — attacks module (attack/roll).
  const ui = useUI();
  const [actionId, setActionId] = useState(initialPreset.actionId || '');
  const action = actionId ? ACTION_BY_ID[actionId] || null : null;
  const canTarget = !!sheet && (!!initialPreset.weaponId || action?.kind === 'test');
  const candidates: TargetCandidate[] = canTarget && sheet ? targetCandidates(game, sheet.id, weapon, sheet) : [];
  const [targetId, setTargetId] = useState(() => {
    const want: string | null | undefined = initialPreset.targetTokenId ?? ui.targetTokenId;
    return candidateOf(game, candidates, want)?.token.id || '';
  });
  const target = candidates.find((c) => c.token.id === targetId) || null;
  // A vehicle with people aboard: shoot the vehicle, or one of them through it (SR5 p. 205; server 33-attacks passengerId).
  const aboard = target?.token.vehicleId ? peopleInside(game, target.token) : [];
  const [passengerPick, setPassengerPick] = useState('');
  const passengerId = aboard.some((a) => a.actorId === passengerPick) ? passengerPick : '';
  // Multiple Attacks (SR5 p. 196): the weapon at several targets, the pool split; at most half the weapon's skill.
  const [multiOn, setMultiOn] = useState(false);
  const [multiTargets, setMultiTargets] = useState<string[]>([]);
  const weaponSkill = weapon && sheet ? Number((sheet.skills || []).find((x) => x.id === weapon.skill)?.rating) || 0 : 0;
  const maxMulti = maxMultipleAttacks(weaponSkill);
  const multiOk = !!weapon && !isAreaWeapon(weapon) && !weapon.vehicleId && maxMulti >= 2 && candidates.length >= 2 && (!actionId || MULTI_ATTACK_ACTIONS.includes(actionId));
  const multiPicked = multiOk && multiOn ? multiTargets.filter((id) => candidates.some((c) => c.token.id === id)) : [];
  const multi = multiPicked.length >= 2 ? multiPicked : null;
  const toggleMultiTarget = (id: string, on: boolean) => setMultiTargets(on ? [...multiTargets.filter((x) => x !== id), id].slice(-maxMulti) : multiTargets.filter((x) => x !== id));
  // Called shot at a vehicle component (Run & Gun p. 115), when the target is a vehicle token.
  const [calledShot, setCalledShot] = useState('');
  const vShot = target?.token.vehicleId && weapon && !passengerId ? CALLED_SHOT_BY_ID[calledShot] || null : null;
  // Called shot at a character (SR5 p. 195-196, Run & Gun p. 111-115): the shots this attack can make (the table's list, the
  // weapon, martial art training — the GM may make any —, Reversal only against the one who holds the attacker, out of combat).
  const charShotOk = !!weapon && !target?.token.vehicleId && !isAreaWeapon(weapon) && action?.kind !== 'test' && actionId !== 'called-shot' && !(multiOk && multiOn);
  const targetHolds = target?.token.actorId && sheet ? holdBy(game.attacks?.holds, target.token.actorId, sheet.id) : null;
  const shotCtx: CalledShotContext = {
    melee: weapon?.kind === 'melee', damageType: weapon && sheet ? parseDamage(weapon.damage, sheet).type : null, combat: !!game.combat?.active, target: !!target,
    allowed: game.attacks?.calledShots ?? null, weapon, heldByTarget: target ? !!targetHolds : undefined,
  };
  const ctxFor = (c: (typeof CALLED_SHOTS)[number]): CalledShotContext => ({ ...shotCtx, unlocked: gm || calledShotUnlocked(c, sheet) });
  const charShots = charShotOk ? CALLED_SHOTS.filter((c) => !calledShotBlock(c, { ...ctxFor(c), target: true, heldByTarget: shotCtx.heldByTarget ?? true }) || (c.outOfCombat && !calledShotBlock(c, ctxFor(c)))) : [];
  const cShot = charShotOk ? charShots.find((c) => c.id === calledShot) || null : null;
  const cShotBlock = cShot ? calledShotBlock(CALLED_SHOT_DEF_BY_ID[cShot.id], ctxFor(cShot)) : null;
  // Specific Target (Run & Gun p. 112-115): the location aimed at and the effects wanted first (one per net hit after the first).
  const [locationId, setLocationId] = useState('');
  const location = cShot?.location ? HIT_LOCATION_BY_ID[locationId] || null : null;
  const [wanted, setWanted] = useState<string[]>([]);
  const pickLocation = (id: string) => {
    setLocationId(id);
    setWanted([]);
  };
  // Break Weapon (Run & Gun p. 111): the target's weapon loses Accuracy or Reach, the attacker's choice.
  const [breakWhat, setBreakWhat] = useState<'accuracy' | 'reach'>('accuracy');
  const shotLines = cShot ? calledShotLines(cShot, sheet, { location, holdKind: targetHolds?.kind, ranged: weapon?.kind === 'ranged' }) : [];
  // Superior Position (Run & Gun p. 119): a melee attack at a character this one holds / clinches, +2 dice.
  const holdsTarget = (actorId: string | null | undefined) => !!(actorId && sheet && weapon?.kind === 'melee' && holdBy(game.attacks?.holds, sheet.id, actorId));
  const superior = !(multiOk && multiOn) && holdsTarget(target?.token.actorId);
  // A vehicle of the chase: the road between the two vehicles stands for the map (same computation as the server).
  const [roadMeters, setRoadMeters] = useState<number | null>(null); // GM
  const road = target && sheet && isChaseTarget(target.token.id) ? chaseRoad(game, sheet.id, weapon, target.token.id, gm ? roadMeters : null) : null;
  const ride = canTarget && sheet ? chaseRide(game, sheet.id, weapon) : null;
  const targetTok = road?.to || target?.token || null;
  const amap = canTarget ? road?.map || attackMap(game) : null;
  // A mounted weapon fires from its vehicle's token when the vehicle is on the map.
  const myToken = road ? road.from : amap && sheet ? (weapon?.vehicleId ? (amap.tokens || []).find((x) => x.actorId === sheet.id && x.vehicleId === weapon.vehicleId) : null) || tokenOfActor(amap, sheet.id) : null;
  const area = !!weapon && isAreaWeapon(weapon);
  const aim = area && ui.aimPoint && amap && ui.aimPoint.mapId === amap.id ? ui.aimPoint : null;
  const [useAim, setUseAim] = useState(true);
  const point = area ? (aim && useAim ? { x: aim.x, y: aim.y } : targetTok ? { x: targetTok.x, y: targetTok.y } : null) : null;
  // Grenade launcher: the round fired (sheet profile, else catalog minigrenade; the loaded one first) gives DV / AP / blast.
  const rounds = weapon && sheet && rangeClass(weapon) === 'grenadeLauncher' && !isLauncherProfile(weapon) ? launcherRounds(sheet, weapon) : [];
  const [profileId, setProfileId] = useState(() => rounds[0]?.id || '');
  const round = rounds.find((r) => r.id === profileId) || rounds[0] || null;
  const profile = round?.w || null;
  const blast = area ? blastOf(profile || weapon, sheet) : null;
  const aimAt = point || (targetTok ? { x: targetTok.x, y: targetTok.y } : null);
  const range = weapon && weapon.kind !== 'melee' && myToken && aimAt && amap ? rangeFor(weapon, sheet, cellDistance(myToken, aimAt, Number(amap.metersPerCell) || 1)) : null;
  // Environmental modifier (SR5 p. 175, same computation as the server): range + light at the target + weather + smoke / flash-pak.
  const litRatio = useMemo(() => (amap && (amap.lighting || 'bright') !== 'bright' ? createVisionContext(amap).litRatio : null), [amap]);
  const env = weapon && weapon.kind !== 'melee' && (myToken || road) && aimAt && amap
    ? environmentFor({
      map: amap, from: myToken, to: aimAt, meters: range?.meters ?? (myToken ? cellDistance(myToken, aimAt, Number(amap.metersPerCell) || 1) : 0), light: road ? road.light : null,
      rangeIndex: range ? RANGE_BANDS.findIndex((b) => b.id === range.id) : null, litRatio,
      blasts: activeBlasts((game.attacks?.blasts || []).filter((b) => b.mapId === amap.id), game.combat, Date.now()),
      senses: attackSenses(sheet, tokenVision(myToken, sheet, lookup), weapon),
    })
    : null;
  // Gas grenade: the toxin it holds (loaded / named, CS by default) — same rule as the server: only the GM, or a launcher round
  // picked from the catalog (no gas of its own), chooses here.
  const gas = area && areaEffectOf(profile || weapon) === 'gas';
  const heldGas = heldToxin(profile || weapon) || (isGrenade(profile || weapon) ? 'cs' : null);
  const gasFixed = !!heldGas && !gm;
  const [toxinId, setToxinId] = useState(() => heldGas || 'cs');
  // The Called Shot action (+2 DV) is the « Vitals » called shot of the picker below; kept for a preset that names it.
  const weaponActions = sheet && weapon ? actionsForWeapon(sheet, weapon, { allowLocked: gm, fireIds: usesAmmo(weapon) ? fireOptions(weapon).map((o) => o.id) : [] }).filter((a) => a.id !== 'called-shot' || a.id === actionId) : [];
  const turn = sheet ? turnInfo(game, sheet.id) : null;
  const usedOnce = !!(action?.once && turn?.once?.includes(action.id));
  const pickAction = (id: string) => {
    setActionId(id);
    const a = id ? ACTION_BY_ID[id] : null;
    if (a?.fire) setFireMode(a.fire);
  };
  const [reloading, setReloading] = useState(false);
  const fireOpts = weapon && usesAmmo(weapon) ? fireOptions(weapon) : [];
  const fire = fireOpts.find((o) => o.id === (action?.fire || fireMode)) || fireOpts[0] || null;
  const loaded = weapon && usesAmmo(weapon) ? Number(weapon.ammoLoaded ?? weapon.ammoMax) || 0 : 0;
  const grenadeLeft = weapon && isGrenade(weapon) ? Number(weapon.qty ?? 1) : null;
  // SR5 p. 180: fewer rounds than the mode fires what is left (defense modifier −1 smaller per missing round); only an empty weapon is blocked.
  const outOfAmmo = (fire && loaded < 1) || (grenadeLeft !== null && grenadeLeft <= 0);
  const short = fire && loaded > 0 && loaded < fire.rounds ? fire.rounds - loaded : 0;
  const shownDefense = fire && fire.defense ? Math.min(0, fire.defense + short) : 0;
  const blockedByAmmo = outOfAmmo && !(gm && ammoOverride);
  const mods = useModifiers(sheet, { weaponId: preset.weaponId, game });
  const dm = useMemo(() => (sheet ? (derivedWithModifiers(sheet, mods) as DerivedMods) : null), [sheet, mods]);
  // Same rules as the server: a test key only on its own attributes; the wound modifier on every test but damage resistance
  // (players cannot leave it out); the Matrix situation from the persona.
  const claimed = preset.test && (ROLL_TESTS as string[]).includes(preset.test) ? preset.test : !preset.skillId && preset.attr ? (TEST_BY_LABEL as Record<string, string>)[preset.label ?? ''] || null : null;
  const test = checkedTest(claimed, { skillId: preset.skillId, weaponId: preset.weaponId, attr: preset.attr, attr2: preset.attr2 });
  const statRoll = !!(preset.skillId || preset.attr || preset.weaponId);
  // Connection ladder (same rules as the server): mode and wireless bonuses from the persona, NPCs from their PAN.
  const persona = sheet ? game.matrix?.personas?.[sheet.id] : null;
  const withDevice = !!sheet && !!(sheet.matrix || panMaster(sheet) || panDevices(sheet).length);
  const personaRules = !!sheet && (sheet.type === 'npc' || !!persona || withDevice || !gm);
  const conn = sheet ? connectionOf(sheet, persona, withDevice) : 'off';
  // 📖 rule of an attribute-only test (defense, soak, composure…); a skill test shows its skill's page.
  const testRef = test ? ruleRef(TEST_RULES[test]) : null;
  const [useSpec, setUseSpec] = useState(!!preset.useSpec);
  const [modifier, setModifier] = useState(0);
  const [gmWounds, setWounds] = useState(preset.applyWounds !== false && woundsApply(test) && !!dm && dm.woundModifier < 0);
  const wounds = gm ? gmWounds : statRoll && woundsApply(test) && !!dm && dm.woundModifier < 0;
  const [toggles, setToggles] = useState(() => new Set<string>(viewActor ? loadToggles(viewActor.id) : []));
  const [ignored, setIgnored] = useState(() => new Set<string>());
  const prev = previewPool(actor, preset, { useSpec });
  const rctx: Record<string, any> = sheet ? rollContext(sheet, { skillId: preset.skillId, attr: preset.attr, attr2: preset.attr2, test, weaponId: preset.weaponId }) : {}; // matching context (shared/modifiers.js), extended below
  let conds = [...toggles];
  if (personaRules) {
    rctx.mode = conn === 'off' ? 'offline' : conn;
    conds = conds.filter((k) => !PERSONA_SWITCHES.includes(k));
    if (conn !== 'off' && persona?.hostId) conds.push('in-host');
    if (wirelessOn(conn)) conds.push('wireless');
  }
  const opts = { conditions: conds, ignore: [...ignored], isGM: gm };
  const pm = sheet ? poolModsOf(mods, rctx, opts) : { lines: [] as ModLine[], total: 0 };
  const dep = fire && weapon && !weapon.id.endsWith(STRIKE_SUFFIX) ? deployableOf(weapon) : null;
  const deployed = dep ? deploy ?? !!weapon!.deployed : false;
  const wirelessLive = (personaRules ? wirelessOn(conn) : true) && !weapon?.wirelessOff;
  const deployCost = dep && deployed && !weapon!.deployed ? deployAction(dep.kind, wirelessLive) : null;
  // Take Aim (SR5 p. 166, the server's rule): the tracker entry's aims, at most WIL/2, on a ranged weapon attack; deploying the
  // bipod first is another action (the aim is lost).
  const myEntry = sheet && game.combat?.active ? (game.combat.entries || []).find((e) => e.actorId === sheet.id && !e.out) : null;
  const aims = weapon && weapon.kind === 'ranged' && sheet && !deployCost ? Math.min(Number(myEntry?.aim) || 0, aimCap(attr(sheet, 'WIL'))) : 0;
  const [aimAcc, setAimAcc] = useState(0);
  const takeAim = aimBonus(aims, sheet ? attr(sheet, 'WIL') : 0, aimAcc);
  // Sheet Matrix test (#175): the device that sets the limit — the sheet's Matrix device or another commlink / deck of the gear.
  const matrixRoll = !!sheet && !!preset.matrixLimit && (MATRIX_LIMIT_SKILLS as string[]).includes(rctx.skillId ?? '');
  const gearStats = useGearStats(matrixRoll && (sheet?.gear || []).some((g) => isMatrixDevice(g)));
  const devices = matrixRoll ? rollDevices(sheet, gearStats) : [];
  const [deviceId, setDeviceIdRaw] = useState(() => (viewActor && lastDevice.get(viewActor.id)) || 'main');
  const setDeviceId = (id: string) => {
    setDeviceIdRaw(id);
    setManualLimit(null);
    if (viewActor) lastDevice.set(viewActor.id, id);
  };
  const device = devices.find((d) => d.id === deviceId) || devices[0] || null;
  const lim = computeLimit(sheet, preset, prev, mods, rctx, opts, device);
  const autoLimit0 = lim ? (lim.fixed || lim.total === null ? lim.total : Math.max(1, lim.total)) : null; // server: a computed limit is ≥ 1
  const autoLimit = autoLimit0 !== null && autoLimit0 !== undefined && weapon && takeAim.accuracy && !lim?.fixed ? autoLimit0 + takeAim.accuracy : autoLimit0;
  const [wantNoLimit, setNoLimit] = useState(autoLimit === null || autoLimit === undefined);
  // Players cannot remove a computed limit (the server keeps it); a fixed or absent one is theirs to set.
  const canRemoveLimit = gm || autoLimit === null || autoLimit === undefined || !!lim?.fixed;
  const noLimit = wantNoLimit && canRemoveLimit;
  const [manualLimit, setManualLimit] = useState<number | null>(null);
  const limit = manualLimit ?? autoLimit ?? 1;
  const [explode, setExplode] = useState(false);
  const [secret, setSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ShownRoll | null>(null);

  const liveView = viewActor ? game.actors[viewActor.id] || viewActor : null;
  const live = liveView && 'attributes' in liveView ? liveView : null;
  const edgeLeft = live?.edge?.current ?? 0;
  const edgeMax: number = live && live.attributes ? attr(live, 'EDG') : 0;
  const woundMod = wounds && dm ? dm.woundModifier : 0;
  const soakArmor = test === 'soak' && dm ? dm.armor : 0;
  const extraParts: Array<[string, number]> = [];
  // Recoil (SR5 p. 175, shared/recoil.ts — the server's rule): this attack's rounds (all of Multiple Attacks) + the progressive
  // count of the tracker entry against the compensation (1 + STR/3 + RC; a mounted weapon: the vehicle's Body + RC).
  const portRc = canTarget && sheet && weapon?.kind === 'ranged' ? gunPortRc(vehicleAround(game, sheet.id)) : 0;
  const recoilInfo = (() => {
    if (!fire || !weapon || !sheet || weapon.id.endsWith(STRIKE_SUFFIX) || ignoresRecoil(fire.id) || (loaded < 1 && !ammoOverride)) return null;
    const entry = game.combat?.active ? (game.combat.entries || []).find((e) => e.actorId === sheet.id && !e.out) : null;
    // Deploying a bipod as a Simple Action is an action other than shooting: the count starts over.
    const before = deployCost === 'simple' ? 0 : Number(entry?.recoil) || 0;
    const v = weapon.vehicleId ? (sheet.vehicles || []).find((x) => x?.id === weapon.vehicleId) : null;
    const comp = recoilComp(sheet, weapon, { deployed, mount: v ? { label: 'Body', value: vehicleStats(v).body } : null, extra: !v && portRc ? { label: 'Gun port', value: portRc } : null });
    const count = recoilCount({ before, rounds: Math.min(fire.rounds, Math.max(1, loaded)), single: fire.id === 'SS', of: multi?.length || 1 });
    return { comp, fired: count.fired, before, penalty: recoilPenalty(comp.total, count.fired) };
  })();
  if (recoilInfo?.penalty) extraParts.push([t('recoil'), recoilInfo.penalty]);
  if (takeAim.dice) extraParts.push([t('Take Aim'), takeAim.dice]);
  if (env && !env.rangeOnly) {
    if (env.value) extraParts.push([t('environment'), env.value]);
  } else if (range?.mod) extraParts.push([`${t(range.label)} (${range.meters} m)`, range.mod]);
  if (action?.dice) extraParts.push([t(action.name), action.dice]);
  // A handheld weapon fired out of a chase vehicle: −2, a gyro mount takes it back (SR5 p. 205, 432; the server's rule).
  const attackRoll = canTarget && (!!targetId || !!point || !!actionId || !!cShot || !!multi);
  if (attackRoll && ride && !ride.crashed && weapon && !weapon.vehicleId) {
    extraParts.push([t('Firing from a vehicle in a chase'), -2]);
    if (hasGyroMount(weapon)) extraParts.push([t('Gyro mount'), 2]);
  }
  if (vShot) extraParts.push([t(vShot.label), vShot.mod]);
  for (const l of shotLines) extraParts.push([l.technique ? l.label : t(l.label), l.value]);
  // Sharpshooter (Run & Gun p. 127): −1 on the ranged attacks without a called shot (the server's rule).
  const sharp = sharpshooterLine(sheet, { ranged: !!target && weapon?.kind === 'ranged' && !weapon?.vehicleId, called: !!cShot || !!vShot || action?.id === 'called-shot' });
  if (sharp) extraParts.push([t(sharp.label), sharp.value]);
  // Multiple Opponent Combat (Run & Gun p. 139): +1 / +2 before the split.
  const opponentsBonus = multi ? multipleOpponentBonus(sheet, multi.length) : 0;
  if (opponentsBonus) extraParts.push(['Multiple Opponent Combat', opponentsBonus]);
  // A Rigger 5.0 chase: size and Speed of the target, dice of the maneuvers (the server's rule).
  if (attackRoll && sheet) for (const l of chaseAttackLines(game, { actorId: sheet.id, actor: sheet, weapon, token: passengerId || multi ? null : target?.token, multi: !!multi })) extraParts.push([t(l.label), l.value]);
  if (superior) extraParts.push([t('Superior Position'), SUPERIOR_POSITION]);
  const extra = extraParts.reduce((n, [, v]) => n + v, 0);
  const total = Math.max(0, prev.pool + pm.total + soakArmor + modifier + woundMod + extra + (explode ? edgeMax : 0));
  const label = presetLabel(actor, preset);
  const shownLabel = presetDisplayLabel(actor, preset);
  const canEdge = !!live && ownsActor(game, live.id) && edgeLeft > 0 && !!live.attributes && !prev.soft;
  const edgeNeeded = (action?.edge || 0) + (explode ? 1 : 0);
  const edgeShort = edgeNeeded > 0 && edgeLeft < edgeNeeded;
  // Each attack's share, its own Superior Position counted (the server computes every target's pool apart).
  const shares = multi ? multi.map((id, i) => splitPool(total + (holdsTarget(candidates.find((c) => c.token.id === id)?.token.actorId) ? SUPERIOR_POSITION : 0), multi.length, i)) : [];

  // Modifier lines of this test (dice pool + limit) and the switches that would change something.
  const lines: PanelLine[] = [...pm.lines.map((l) => ({ ...l, kind: 'pool' as const })), ...(lim?.lines || []).map((l) => ({ ...l, kind: 'limit' as const }))];
  const switches = switchesOf(lines, (k) => personaRules && PERSONA_SWITCHES.includes(k));
  const setToggle = (k: string, on: boolean) => {
    const next = new Set(toggles);
    if (on) next.add(k);
    else next.delete(k);
    setToggles(next);
    if (viewActor) saveToggles(viewActor.id, [...next]);
  };
  const setIgnore = (id: string, off: boolean) => {
    const next = new Set(ignored);
    if (off) next.add(id);
    else next.delete(id);
    setIgnored(next);
  };

  const roll = async () => {
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        label, actorId: viewActor?.id, skillId: preset.skillId, attr: preset.attr, attr2: preset.attr2, useSpec,
        modifier, applyWounds: wounds, explode, secret: gm && secret, bonus: preset.bonus,
        ...(test ? { test } : {}), ...(preset.weaponId ? { weaponId: preset.weaponId } : {}), ...(preset.matrixLimit ? { matrixLimit: preset.matrixLimit, ...(device && !device.main ? { matrixDevice: device.id } : {}) } : {}),
        ...(fire ? { fireMode: fire.id } : {}), ...(gm && ammoOverride && outOfAmmo ? { ammoOverride: true } : {}),
        ...(dep ? { deploy: deployed } : {}), ...(takeAim.accuracy ? { aimAccuracy: takeAim.accuracy } : {}),
        conditions: [...toggles], ignore: [...ignored],
      };
      // Limit: none, a value typed in the dialog, the caller's fixed value — otherwise the server computes it (the value shown).
      if (explode || noLimit) payload.limit = null;
      else if (manualLimit !== null) payload.limit = manualLimit;
      else if (preset.limit !== undefined && preset.limit !== null) payload.limit = preset.limit;
      else if (autoLimit === null || autoLimit === undefined) payload.limit = limit; // a limit turned on without a computed one: the value shown
      if (!preset.skillId && !preset.attr) payload.pool = prev.pool;
      if (attackRoll) {
        if (point && area && aim && useAim) payload.point = point;
        else if (multi) payload.targets = multi;
        else if (targetId) payload.targetTokenId = targetId;
        if (!multi && targetId && passengerId && !area) payload.passengerId = passengerId;
        if (actionId) payload.actionId = actionId;
        if (vShot && targetId) payload.calledShot = vShot.id;
        else if (cShot) {
          payload.calledShot = cShot.id;
          if (location) {
            payload.location = location.id;
            payload.effects = wanted;
          }
          if (cShot.id === 'break-weapon') payload.breakWhat = breakWhat;
        }
        if (preset.holdId) payload.holdId = preset.holdId;
        if (round) payload.profileId = round.id;
        if (gas && !gasFixed) payload.toxinId = toxinId;
        if (road) {
          if (gm && roadMeters !== null) payload.meters = roadMeters;
        } else if (gm && amap) payload.mapId = amap.id;
      }
      const r = await send<ShownRoll>(attackRoll ? 'attack/roll' : 'dice/roll', payload);
      setResult(r);
      if (r?.blast) setUI({ aimPoint: null }); // the grenade is gone: the blast marker replaces the aimed point
      if (explode) setExplode(false);
    } catch {
      /* toast already shown */
    } finally {
      setBusy(false);
    }
  };
  const secondChance = async () => {
    try {
      const r = await send<ShownRoll>('dice/secondChance', { logId: result?.logId });
      setResult({ ...result, ...r });
    } catch {}
  };

  // 📌 Pin this roll on the phone « My turn » screen (owner only; pinned rolls: pinned.ts).
  const pinnable = !!sheet && ownsActor(game, sheet.id) && canPin(initialPreset);
  const pinned = pinnable && live ? findPin(live, preset) : null;
  const pin = async () => {
    if (!live) return;
    const name = pinned ? pinned.name : await promptText(t('Name of the pinned roll (« My turn » screen on a phone)'), shownLabel);
    if (!pinned && !name?.trim()) return;
    togglePin(live, preset, name || '').then(() => toast(pinned ? t('Roll unpinned') : t('Roll pinned to « My turn »'), 'success'), () => {});
  };
  const pinButton = pinnable ? <IconButton icon="📌" className={'sh-rd-pin' + (pinned ? ' on' : '')} aria-pressed={!!pinned} title={pinned ? t('Unpin this roll') : t('Pin this roll (one tap on the phone « My turn » screen)')} onClick={pin} /> : null;

  return <Overlay title={t('Roll — {label}', { label: shownLabel })} onClose={onClose} width={480} actions={pinButton} className={className}>
    <div className="sh-rd">
      {(actor || preset.skillId || testRef) && <div className="row wrap gap-s muted small">
        {actor ? <span>{actor.name}</span> : null}{preset.skillId ? <SkillRef id={preset.skillId} /> : null}{testRef ? <BookRef source={testRef.source} page={testRef.page} /> : null}
      </div>}
      <div className="sh-rd-breakdown">
        {prev.parts.map(([l, v], i) => <span key={i} className={'sh-rd-part' + (v < 0 ? ' bad' : '')}><span>{l}</span><b>{i > 0 && v >= 0 ? '+' : ''}{v}</b></span>)}{soakArmor ? <span className="sh-rd-part"><span>{t('armor')}</span><b>+{soakArmor}</b></span> : null}
        {pm.lines.filter((l) => l.state === 'applied').map((l) => <span className={'sh-rd-part mod' + ((l.value ?? 0) < 0 ? ' bad' : '')} key={l.mod.id} title={effectText(l.mod)}>
          <span>{sourceName(l.mod.source)}</span>
          <b>{(l.value ?? 0) >= 0 ? '+' : ''}{l.value}</b>
        </span>)}
        {extraParts.map(([l, v]) => <span className={'sh-rd-part mod' + (v < 0 ? ' bad' : '')} key={l}><span>{l}</span><b>{v >= 0 ? '+' : ''}{v}</b></span>)}{modifier ? <span className="sh-rd-part"><span>{t('mod.')}</span><b>{modifier > 0 ? '+' : ''}{modifier}</b></span> : null}{woundMod ? <span className="sh-rd-part bad"><span>{t('wounds')}</span><b>{woundMod}</b></span> : null}{explode ? <span className="sh-rd-part edge"><span>{t('Edge')}</span><b>+{edgeMax}</b></span> : null}
        <span className="sh-rd-total">{tn(total, '= {n} die', '= {n} dice')}</span>
      </div>
      {prev.impossible && !(result && !weapon) && <div className="error small">{t('Untrained skill: it can\'t be used by defaulting.')}</div>}
      {initialPreset.weaponId && sheet && <div className="col gap-s sh-rd-weapon">
        <div className="row wrap gap-s">
          <Select value={weaponId || ''} onChange={(v) => { setWeaponId(v); setFireMode(null); setAmmoOverride(false); setDeploy(null); }} options={(sheet.weapons || []).filter((w) => w.id === weaponId || weaponId === w.id + STRIKE_SUFFIX || (!isLauncherProfile(w) && (allWeapons || w.equipped !== false || isUnarmed(w))))
            .flatMap((w) => [w, ...(strikeOf(w) ? [strikeWeapon(w)!] : [])])
            .map((w) => ({ value: w.id, label: itemLabel(w) + (w.equipped === false && !isUnarmed(w) ? ` (${t('stowed')})` : '') }))} />
          <Toggle value={allWeapons} onChange={setAllWeapons} label={t('show all')} title={t('Also show stowed weapons')} />
        </div>
        {!weapon && !result && <div className="error small">{t('Weapon not found')}</div>}
        {weapon && fire && fireOpts.length > 0 && <div className="row wrap gap-s">
          {fireOpts.length > 1 ? <Select value={fire.id} options={fireSelectOptions(weapon)} onChange={setFireMode} /> : <span className="small">{fireSelectOptions(weapon)[0].label}</span>}
          <span className={'badge mono' + (outOfAmmo ? ' badge-red' : '')} title={weapon.ammoKind ? t('Loaded: {ammo}', { ammo: ammoKindLabel(weapon.ammoKind) }) : ''}>
            {loaded}/{weapon.ammoMax}
          </span>
          {ownsActor(game, sheet.id) && <Button small variant="ghost" onClick={() => setReloading(true)}>↻ {t('Reload')}</Button>}{shownDefense ? <span className="faint small">{t('Target defense {n}', { n: shownDefense })} · {actionLabel(fire.action)}</span> : <span className="faint small">{actionLabel(fire.action)}</span>}
        </div>}
        {dep && fire && <div className="row wrap gap-s">
          <Toggle value={deployed} onChange={setDeploy}
            label={dep.kind === 'tripod' ? t('Tripod deployed') : t('Bipod deployed')}
            title={dep.kind === 'tripod'
              ? t('Tripod: +{rc} RC, kneeling or sitting (SR5 p. 433). Deploying it is a Free Action; it stays deployed until you move.', { rc: Number(dep.acc.effects?.rc) || 0 })
              : t('Bipod: +{rc} RC, prone or sitting (SR5 p. 431). Deploying it is a Simple Action (Free with wireless on); it stays deployed until you move.', { rc: Number(dep.acc.effects?.rc) || 0 })} />
          {deployCost && game.combat?.active ? <span className="faint small">{deployCost === 'simple' ? t('+ Simple Action to deploy') : t('+ Free Action to deploy')}</span> : null}
        </div>}
        {aims > 0 && <div className="row wrap gap-s small">
          <span title={t('Take Aim (SR5 p. 166): +1 die or +1 Accuracy per Take Aim action in a row, at most half Willpower. Any other action loses it; this attack uses it up.')}>{t('Take Aim ×{n}:', { n: aims })}</span>
          <Select value={String(takeAim.accuracy)} onChange={(v) => setAimAcc(Number(v))}
            options={Array.from({ length: aims + 1 }, (_, k) => ({ value: String(k), label: k === 0 ? t('+{n} dice', { n: aims }) : k === aims ? t('+{n} Accuracy', { n: aims }) : t('+{d} dice, +{a} Accuracy', { d: aims - k, a: k }) }))} />
        </div>}
        {recoilInfo && <div className={'small ' + (recoilInfo.penalty ? 'amber' : 'faint')} title={recoilInfo.comp.parts.map(([l, v]) => `${tIfKnown(l)} ${v}`).join(' + ')}>
          {recoilInfo.before
            ? t('Recoil: compensation {comp}, {fired} rounds ({before} already fired) → {penalty}', { comp: recoilInfo.comp.total, fired: recoilInfo.fired, before: recoilInfo.before, penalty: recoilInfo.penalty ? `−${Math.abs(recoilInfo.penalty)}` : '0' })
            : t('Recoil: compensation {comp}, {fired} rounds → {penalty}', { comp: recoilInfo.comp.total, fired: recoilInfo.fired, penalty: recoilInfo.penalty ? `−${Math.abs(recoilInfo.penalty)}` : '0' })}
        </div>}
        {short > 0 && <div className="amber small">
          {fire.defense === null
          ? tn(loaded, 'Only {n} round: suppressed area {m} m narrower.', 'Only {n} rounds: suppressed area {m} m narrower.', { m: Math.floor(short / 2) })
          : tn(loaded, 'Only {n} round: defense modifier reduced by {short}.', 'Only {n} rounds: defense modifier reduced by {short}.', { short })}
        </div>}
        {grenadeLeft !== null && <div className="muted small">{tn(grenadeLeft, '{n} left — this roll uses it.', '{n} left — this roll uses one.')}</div>}
        {outOfAmmo && <div className="row wrap gap-s">
          <span className="error small">{t('Not enough ammo — reload')}</span>
          {gm && <Toggle value={ammoOverride} onChange={setAmmoOverride} label={t('Fire anyway (GM)')} />}
        </div>}
      </div>}
      {reloading && weapon && sheet && <ReloadDialog actor={sheet} w={weapon} gm={gm} houseRules={game.houseRules} onClose={() => setReloading(false)} />}
      {canTarget && !result && <div className="atk-target">
        {weapon && weaponActions.length > 0 && <div className="row wrap gap-s">
          <span className="field-label">{t('Action')}</span>
          <Select value={actionId} onChange={pickAction} options={[{ value: '', label: t('Standard attack') }, ...weaponActions.map((a) => ({ value: a.id, label: t(a.name) + (a.locked ? ` (${t('fem::not unlocked')})` : '') }))]} />
        </div>}
        {action && <div className="atk-action-note">
          {t(action.note)}{' '}
          <BookRef source={action.source} page={action.page} />
          {action.edge ? <>{' '}<span className={'badge ' + (edgeShort ? 'badge-red' : 'badge-magenta')}>{t('−{n} Edge', { n: action.edge })}</span></> : null}{action.ini ? <>{' '}<span className="badge">{t('−{n} init.', { n: action.ini })}</span></> : null}{action.rounds ? <>{' '}<span className="badge">{tn(action.rounds, '{n} round', '{n} rounds')}</span></> : null}{usedOnce ? <>{' '}<span className="badge badge-red">{t('already used this turn')}</span></> : null}{!isUnlocked(action, sheet) ? <>{' '}<span className="badge badge-amber">{t('not unlocked (GM)')}</span></> : null}
        </div>}
        {rounds.length > 0 && <div className="row wrap gap-s">
          <span className="field-label">{t('Ammunition')}</span>
          <Select value={round.id} onChange={setProfileId} options={rounds.map((r) => ({ value: r.id, label: itemLabel(r.w) + (r.loaded ? ` · ${t('fem::loaded')}` : r.sheet ? '' : ` · ${t('catalog')}`) }))} />
        </div>}
        {multiOk && <div className="col gap-s atk-multi">
          <div className="row wrap gap-s">
            <Toggle value={multiOn} onChange={setMultiOn} label={t('Multiple attacks: split the pool between targets (at most {n})', { n: maxMulti })} />
            <BookRef source="SR5" page={196} />
          </div>
          {multiOn && <div className="row wrap gap-s">
            {candidates.map((c) => <Toggle key={c.token.id} value={multiPicked.includes(c.token.id)} onChange={(on) => toggleMultiTarget(c.token.id, on)} label={c.name + (c.meters !== null ? ` · ${c.meters} m` : '')} />)}
          </div>}
          {multiOn && (multi ? <span className="faint small">{t('Free Action. Dice per attack: {shares}', { shares: shares.join(' / ') })}</span> : <span className="error small">{t('Tick two targets or more')}</span>)}
        </div>}
        {!(multiOk && multiOn) && <div className="row wrap gap-s">
          <span className="field-label">{area ? t('Target / aimed point') : t('Target')}</span>
          <Select value={targetId} onChange={(id) => { setTargetId(id); setRoadMeters(null); }} options={[{ value: '', label: candidates.length ? t('— none —') : t('— no token on the map —') }, ...candidates.map((c) => ({ value: c.token.id, label: (isChaseTarget(c.token.id) ? '🏁 ' : '') + c.name + (c.meters !== null ? ` · ${c.meters} m` : '') + (c.range ? ` · ${t(c.range.label)}${c.range.mod ? ` ${c.range.mod}` : ''}` : '') }))]} />
        </div>}
        {aboard.length > 0 && !(multiOk && multiOn) && !area && <div className="row wrap gap-s">
          <span className="field-label">{t('Aim at')}</span>
          <Select value={passengerId} onChange={setPassengerPick} options={[{ value: '', label: t('the vehicle') }, ...aboard.map((a) => ({ value: a.actorId, label: a.name ? t('{name} (aboard)', { name: a.name }) : t('the driver') }))]} />
          {passengerId && <span className="faint small">{t('Through the vehicle: Good Cover +4, cramped −2, its Armor on the soak')} <BookRef source="SR5" page={205} /></span>}
        </div>}
        {target?.token.vehicleId && weapon && !passengerId && <div className="row wrap gap-s">
          <span className="field-label">{t('Called shot')}</span>
          <Select value={calledShot} onChange={setCalledShot} options={[{ value: '', label: t('— none —') }, ...VEHICLE_CALLED_SHOTS.map((x) => ({ value: x.id, label: `${t(x.label)} (${x.mod})` }))]} />
          {vShot && <span className="faint small">{t(vShot.note)} <BookRef source={vShot.source} page={vShot.page} /></span>}
        </div>}
        {charShots.length > 0 && <div className="row wrap gap-s">
          <span className="field-label">{t('Called shot')}</span>
          <Select value={cShot?.id || ''} onChange={setCalledShot} options={[{ value: '', label: t('— none —') }, ...charShots.map((x) => ({ value: x.id, label: x.location ? t(x.name) : `${t(x.name)} (${x.mod})` }))]} />
          {cShot && <span className="faint small">{t(cShot.note)} {t('Free Action.')} <BookRef source={cShot.source} page={cShot.page} /></span>}
          {cShotBlock && <span className="error small">{t(cShotBlock)}</span>}
        </div>}
        {cShot?.location && <div className="col gap-s atk-location">
          <div className="row wrap gap-s">
            <span className="field-label">{t('Location')}</span>
            <Select value={location?.id || ''} onChange={pickLocation} options={[{ value: '', label: t('— choose —') }, ...HIT_LOCATIONS.map((l) => ({ value: l.id, label: t('{location} ({mod}, DV max {dv})', { location: t(l.name), mod: l.mod, dv: l.dvLimit }) }))]} />
            {location && <BookRef source="RG" page={location.page} />}
          </div>
          {!location && <span className="error small">{t('Choose the location aimed at')}</span>}
          {location && <div className="row wrap gap-s atk-effects">
            {location.effects.map((e) => <Toggle key={e} value={wanted.includes(e)} onChange={(on) => setWanted(on ? [...wanted, e] : wanted.filter((x) => x !== e))} label={t(HIT_EFFECTS[e].name)} title={t(HIT_EFFECTS[e].note)} />)}
          </div>}
          {location && <span className="faint small">{t('Each net hit after the first adds one effect if the target is damaged: the ticked ones first, then the others in order.')}</span>}
        </div>}
        {cShot?.id === 'break-weapon' && <div className="row wrap gap-s">
          <span className="field-label">{t('Damage')}</span>
          <Select value={breakWhat} onChange={(v) => setBreakWhat(v === 'reach' ? 'reach' : 'accuracy')} options={[{ value: 'accuracy', label: t('its Accuracy (down to 3)') }, { value: 'reach', label: t('its Reach (down to 0)') }]} />
        </div>}
        {superior && <div className="faint small">{t('Superior Position: you hold this target, +2 dice.')} <BookRef source="RG" page={119} /></div>}
        {area && aim && <Toggle value={useAim} onChange={setUseAim} label={t('Aim at the point marked on the map ({x}, {y})', { x: aim.x, y: aim.y })} />}{area && !aim && <div className="faint small">{t('Tip: right-click the map → “Aim at this point” to throw at a cell.')}</div>}
        {area && blast && <div className="faint small">
          {gas
          ? t('{r} m gas cloud: a Toxin Resistance Test (BOD + WIL) for every token inside.', { r: blast.radius || 10 })
          : blast.damaging
          ? (blast.radius ? t('Blast: {dv}{type} within a {r} m radius.', { dv: blast.dv, type: blast.type, r: blast.radius }) : t('Blast: {dv}{type}, −{f} per meter (up to {r} m).', { dv: blast.dv, type: blast.type, f: blast.falloff, r: blastReach(blast) }))
          : t('No blast damage (smoke, gas…).')}
          {' '}{t('3 hits: no scatter.')}
        </div>}
        {range && <div className={'small ' + (range.beyond || range.tooClose ? 'error' : 'muted')}>
          {range.beyond ? t('Out of range ({m} m, max {max} m)', { m: range.meters, max: range.max }) : range.tooClose ? t('Too close: minimum range {min} m', { min: range.min }) : t('{band} ({m} m): {mod} dice', { band: t(range.label), m: range.meters, mod: range.mod })}
        </div>}
        {env && !env.rangeOnly && <div className={'small ' + (env.value ? 'amber' : 'muted')}>
          {t('Environment: {parts} → {mod} dice', { parts: [...(range?.mod ? [t(range.label)] : []), ...env.parts.map((p) => t(p))].join(', '), mod: env.value })}{env.notes.length ? ` (${t('compensated: {what}', { what: env.notes.map((n) => t(n)).join(', ') })})` : ''}{' '}
          <BookRef source="SR5" page={175} />
        </div>}
        {gas && <div className="row wrap gap-s">
          <span className="field-label">{t('Gas')}</span>
          {gasFixed && heldGas
            ? <span>{t(TOXIN_BY_ID[heldGas]?.name || 'CS/Tear Gas')} · {t('power {n}', { n: TOXIN_BY_ID[heldGas]?.power ?? 8 })}</span>
            : <Select value={toxinId} onChange={setToxinId} options={TOXINS.filter((x) => !x.vector.includes('injection')).map((x) => ({ value: x.id, label: `${t(x.name)} · ${t('power {n}', { n: x.power })}` }))} />}
        </div>}
        {road && gm && <div className="row wrap gap-s">
          <span className="field-label">{t('Distance (m)')}</span>
          <NumberInput small value={roadMeters ?? road.meters ?? 0} min={0} max={2000} onChange={setRoadMeters} />
          <span className="faint small">{roadMeters === null && road.meters !== null ? t('From the Chase Range') : ''}</span>
        </div>}
        {!myToken && (targetId || point) && weapon?.kind !== 'melee' && <div className="faint small">{road ? t('The chase gives no distance between these two: the range modifier is up to the GM.') : t('This character has no token on the map: range not computed.')}</div>}
      </div>}
      <RollModifiersPanel lines={lines} switches={switches} toggles={toggles} onToggle={setToggle} onIgnore={setIgnore} gm={gm} />
      <div className="sh-rd-grid">
        <div className="field">
          <span className="field-label">{t('Edit')}</span>
          <NumberInput value={modifier} min={-30} max={30} onChange={setModifier} />
        </div>
        <div className="field">
          <span className="field-label">{t('Limit')}{' '}<RuleRef rule="limits" /></span>
          {devices.length > 1 && <Select className="sh-rd-device" value={device?.id || 'main'} onChange={setDeviceId} title={t('Device used for this test')}
            options={devices.map((d) => ({ value: d.id, label: d.main ? `${d.name || t('Device')} · ${t('Matrix device')}` : itemLabel(d) }))} />}
          <div className="row">
            {!explode && !noLimit ? <NumberInput value={limit} min={1} max={30} onChange={setManualLimit} small /> : <span className="muted small">{explode ? t('none (Edge)') : t('none')}</span>}{!explode && !noLimit && manualLimit !== null && autoLimit !== null && manualLimit !== autoLimit ? <Button small variant="ghost" onClick={() => setManualLimit(null)} title={t('Back to the computed limit')}>↺ {autoLimit}</Button> : null}{!explode && canRemoveLimit && <Toggle value={!noLimit} onChange={(v) => setNoLimit(!v)} title={t('Apply a limit')} />}
          </div>
          {lim && !lim.fixed && lim.parts.length > 0 && !explode && <span className="field-hint">
            {lim.parts.map(([l, v], i) => `${i ? ' + ' : ''}${l} ${i && v >= 0 ? '+' : ''}${v}`).join('')}{lim.parts.length > 1 ? ` = ${lim.total}` : ''}
          </span>}
        </div>
      </div>
      <div className="col gap-s">
        {prev.spec && <Toggle value={useSpec} onChange={setUseSpec} label={t('Specialization ({spec}) +2', { spec: prev.spec })} />}
        {dm && dm.woundModifier < 0 && (gm
          ? <Toggle value={wounds} onChange={setWounds} label={t('Wound modifier ({n})', { n: dm.woundModifier })} />
          : wounds ? <span className="muted small">{t('Wound modifier ({n})', { n: dm.woundModifier })}</span> : null)}
        {prev.soft && <div className="muted small">{t('Skillsoft: no Edge on this test (SR5 p. 442).')}</div>}
        {canEdge && <div className="row gap-s">
          <Toggle value={explode} onChange={setExplode} label={t('Push the Limit (+{n} dice, rule of six) — Edge {left}/{max}', { n: edgeMax, left: edgeLeft, max: edgeMax })} />
          <RuleRef rule="edge" />
        </div>}
        {gm && <Toggle value={secret} onChange={setSecret} label={t('Secret roll (visible to the GM only)')} />}
      </div>
      {result?.multi && <div className="col gap-s sh-rd-multi">
        {(result.multi as Array<{ attackId?: string; targetName?: string; hits?: number; pool?: number; dice?: number[]; extra?: number[]; glitch?: boolean; critGlitch?: boolean }>).map((m, i) => <div className="sh-rd-result" key={m.attackId || i}>
          <div className="sh-rd-hits"><b>{m.hits}</b><span>{tn(m.hits ?? 0, 'one::hit', 'other::hits')}</span></div>
          <div className="grow col gap-s">
            <span className="small">{t('{target} ({n} dice)', { target: m.targetName || '', n: m.pool ?? 0 })}</span>
            <DiceFaces roll={m} small />
            <RollBadges roll={m} />
          </div>
        </div>)}
        <span className="small cyan">{t('The attacks wait for each target\'s defense.')}</span>
      </div>}
      {result && !result.multi && <div className="sh-rd-result">
        <div className="sh-rd-hits"><b>{result.hits}</b><span>{tn(result.hits, 'one::hit', 'other::hits')}</span></div>
        <div className="grow col gap-s">
          <DiceFaces roll={result} />
          <RollBadges roll={result} />
          {result.fire && <span className="muted small">{fireText(result.fire)}</span>}
          {result.attackId && !result.blast && <span className="small cyan">
            {(result.hits ?? 0) > 0 ? t('Attack sent to {target}: waiting for their defense.', { target: result.targetName || '' }) : t('Miss: no hits.')}
          </span>}
          {result.blast && <span className="small amber">
            {result.blast.fumble ? t('Critical glitch: the grenade lands at the thrower\'s feet!') : result.blast.scattered ? t('Scatters {m} m (direction {d} on the diagram).', { m: result.blast.meters, d: ((result.blast.dir || [0, 0]) as number[]).reduce((a, b) => a + b, 0) }) : t('Right on the aimed point.')}{result.blast.hits?.length ? ' ' + tn(result.blast.hits.length, '{n} target in the blast.', '{n} targets in the blast.') : ''}
          </span>}
        </div>
      </div>}
      <div className="row spread wrap">
        <div className="row">
          {result && !result.multi && !result.explode && !result.secondChance && canEdge && <Button small variant="accent" onClick={secondChance} title={t('Reroll every die that isn\'t a hit (1 Edge point)')}>
            {t('Second Chance')}
          </Button>}
        </div>
        <div className="row">
          <Button variant="ghost" onClick={onClose}>{t('Close')}</Button>
          <Button variant="primary" disabled={busy || total <= 0 || prev.impossible || blockedByAmmo || (initialPreset.weaponId && !weapon) || (attackRoll && (edgeShort || usedOnce)) || (!!cShot?.location && !location)} onClick={roll}>
            {result ? tn(total, 'Reroll {n} die', 'Reroll {n} dice') : tn(total, 'Roll {n} die', 'Roll {n} dice')}
          </Button>
        </div>
      </div>
    </div>
  </Overlay>;
}

/** « 3 balles · reste 9/15 » / « reste 1 » of a roll's fire record (roll.fire). */
export function fireText(f: FireInfo | null | undefined): string {
  if (!f) return '';
  if (f.item) return f.removed ? t('last one used') : t('{n} left', { n: f.left });
  const base = t('{rounds} · {left}/{max} left', { rounds: tn(f.rounds, '{n} round', '{n} rounds'), left: f.left, max: f.max });
  const dep = f.deployed ? ` · ${f.deployed === 'tripod' ? t('tripod deployed') : t('bipod deployed')}` : '';
  if (!f.short) return base + dep;
  // Short burst (SR5 p. 180): the reduced defense modifier / narrower suppressive area.
  const extra = f.narrower !== undefined ? t('area {m} m narrower', { m: f.narrower }) : t('target defense {n}', { n: f.defense ?? 0 });
  return `${base} · ${extra}${dep}`;
}

/** Rule (shared/bookrefs.js RULE_REFS) of each ROLL_TESTS test. */
const TEST_RULES: Record<string, string> = {
  composure: 'attributeTests', judgeIntentions: 'attributeTests', memory: 'attributeTests', liftCarry: 'attributeTests', defense: 'defense', soak: 'soak',
  drainResist: 'drain', biofeedback: 'biofeedback', toxinResist: 'attributeTests',
};
/** Switches the persona decides (Matrix mode, inside a host): not offered when the actor's persona is known (server rule). */
const PERSONA_SWITCHES: string[] = ['in-host', 'hot-sim', 'wireless'];

export default RollDialog;
