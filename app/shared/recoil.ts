// Recoil (SR5 p. 175-176) and the weapon's Recoil Compensation (RC) with its accessories — pure rules, used by the server
// (10-characters performRoll: the « recoil −n » line, the progressive count on the tracker entry) and the sheet / roll dialog.
//
// Recoil compensation = 1 free point + Strength / 3 (rounded up) + the weapon's RC (its own + accessories). A mounted weapon
// (vehicle, drone): the vehicle's Body + the weapon's RC (SR5 p. 176). The rounds about to be fired are taken away; below 0 is
// the dice pool penalty. Progressive: the rounds of every attack add up, across Action Phases and Combat Turns, until the
// character takes a Simple or Complex Action other than shooting (server/lib/combat-actions.ts recordAction). Single Shot
// (SS) never accumulates (p. 176). Multiple Attacks: every round of the action counts before the pool is split (p. 175).
//
// Accessories (SR5 p. 431-433, Run & Gun p. 51-53): same `rcGroup` = the best one only (Run & Gun p. 52 « Recoil
// Compensation Compatibility »: underbarrel bipod / tripod / gyro mount / foregrip / weight; stock shock pad / folding stock /
// hip pad). A bipod (RC 2) or tripod (RC 6) counts only deployed (`weapon.deployed`, kept until the character's token moves);
// deploying a bipod is a Simple Action (Free with wireless on), a tripod a Free Action. The gyro mount (harness, RC 6) is
// always on and neutralizes up to 6 points of movement modifiers too (firing from a moving vehicle −2).
import { attr } from './sr5.ts';
import type { ActorLike, Weapon } from './types.ts';

type AccessoryLike = { id?: string; name?: string; nameEn?: string; nameFr?: string; equipped?: boolean; effects?: { rc?: number; rcGroup?: number } | null };
type WeaponRcLike = { rc?: number | string | null; accessories?: AccessoryLike[] | null; deployed?: boolean; wirelessOff?: boolean };

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const namesOf = (a: AccessoryLike): string => [a.name, a.nameEn, a.nameFr].filter(Boolean).join(' | ');

/** Accessories that only compensate recoil once deployed: bipod (prone / sitting), tripod (kneeling / sitting). */
export type DeployKind = 'bipod' | 'tripod';
const DEPLOY_RE: Record<DeployKind, RegExp> = { tripod: /tripod|tr[ée]pied/i, bipod: /bipod|bipied/i };
const GYRO_RE = /gyro[- ]?(mount|stabili)|harnais gyro|monture gyro/i;
/** Most movement modifier points a gyro mount neutralizes (SR5 p. 432). */
export const GYRO_MOVEMENT = 6;

/** What an accessory is for recoil: a deployable bipod / tripod, or nothing special. */
export function deployKind(a: AccessoryLike | null | undefined): DeployKind | null {
  if (!a) return null;
  const n = namesOf(a);
  if (DEPLOY_RE.tripod.test(n)) return 'tripod';
  if (DEPLOY_RE.bipod.test(n)) return 'bipod';
  return null;
}

const equippedAccs = (w: WeaponRcLike | null | undefined): AccessoryLike[] =>
  (Array.isArray(w?.accessories) ? w!.accessories! : []).filter((a): a is AccessoryLike => !!a && typeof a === 'object' && a.equipped !== false);

/** The weapon's deployable accessory (the tripod before a bipod), or null. */
export function deployableOf(w: WeaponRcLike | null | undefined): { acc: AccessoryLike; kind: DeployKind } | null {
  const accs = equippedAccs(w).map((acc) => ({ acc, kind: deployKind(acc) })).filter((x): x is { acc: AccessoryLike; kind: DeployKind } => !!x.kind && num(x.acc.effects?.rc) > 0);
  return accs.find((x) => x.kind === 'tripod') || accs[0] || null;
}

/** Action to deploy it (SR5 p. 431, 433): bipod Simple (Free with its wireless on), tripod Free. */
export function deployAction(kind: DeployKind, wireless: boolean): 'simple' | 'free' {
  return kind === 'bipod' && !wireless ? 'simple' : 'free';
}

/** Does the weapon carry a gyro mount (always-on stabilizer)? */
export const hasGyroMount = (w: WeaponRcLike | null | undefined): boolean => equippedAccs(w).some((a) => GYRO_RE.test(namesOf(a)) && num(a.effects?.rc) > 0);

/** A weapon's RC: its own + accessories (best of each `rcGroup`); a bipod / tripod only when `deployed`. */
export interface WeaponRc {
  /** The weapon's own RC. */
  base: number;
  /** RC now (deployable accessories folded unless `deployed`). */
  total: number;
  /** RC with the bipod / tripod deployed (= total when there is none, or it is deployed). */
  deployedTotal: number;
  /** [label, value] of what counts now: « RC » base, then the accessories that count. */
  parts: Array<[string, number]>;
}
export function weaponRc(w: WeaponRcLike | null | undefined, deployed = !!w?.deployed): WeaponRc {
  const base = num(w?.rc === null || w?.rc === undefined ? 0 : parseInt(String(w.rc), 10));
  const sum = (withDeploy: boolean): { total: number; parts: Array<[string, number]> } => {
    const groups = new Map<number, AccessoryLike>();
    const loose: AccessoryLike[] = [];
    for (const a of equippedAccs(w)) {
      const r = num(a.effects?.rc);
      if (!r || (deployKind(a) && !withDeploy)) continue;
      const g = num(a.effects?.rcGroup);
      if (!g) loose.push(a);
      else if (!groups.has(g) || num(groups.get(g)!.effects?.rc) < r) groups.set(g, a);
    }
    const counted = [...loose, ...groups.values()];
    return { total: base + counted.reduce((n, a) => n + num(a.effects?.rc), 0), parts: [['RC', base], ...counted.map((a): [string, number] => [a.name || '?', num(a.effects?.rc)])] };
  };
  const now = sum(deployed);
  return { base, total: now.total, deployedTotal: deployed ? now.total : sum(true).total, parts: now.parts };
}

/** Recoil compensation of an attack: 1 + STR/3 (rounded up) + weapon RC; a mounted weapon: `mount.value` (vehicle Body) + weapon RC. */
export interface RecoilComp {
  total: number;
  /** [label, value]: « free point » 1, « STR/3 » n — or the mount's Body — then the weapon's RC parts. */
  parts: Array<[string, number]>;
}
export function recoilComp(actor: ActorLike | null | undefined, w: WeaponRcLike | null | undefined, opts: { deployed?: boolean; mount?: { label: string; value: number } | null; extra?: { label: string; value: number } | null } = {}): RecoilComp {
  const rc = weaponRc(w, opts.deployed ?? !!w?.deployed);
  const head: Array<[string, number]> = opts.mount
    ? [[opts.mount.label, Math.max(0, Math.round(opts.mount.value))]]
    : [['free point', 1], ['STR/3', Math.ceil(Math.max(0, attr(actor, 'STR')) / 3)]];
  const parts: Array<[string, number]> = [...head, ...rc.parts.filter(([, v]) => v), ...(opts.extra?.value ? [[opts.extra.label, opts.extra.value] as [string, number]] : [])];
  return { total: parts.reduce((n, [, v]) => n + v, 0), parts };
}

/** Dice pool penalty (≤ 0) for `fired` rounds in all (this attack + the progressive count) against `comp`. */
export const recoilPenalty = (comp: number, fired: number): number => Math.min(0, Math.round(comp) - Math.max(0, Math.round(fired)));

/**
 * The progressive count after this attack, and the rounds counted for its penalty. `before`: the count of the tracker entry
 * (0 out of combat); `rounds`: this attack's; `of` / `index`: Multiple Attacks (every round of the action counts, the first
 * attack writes the count — a later one finds it already there); `single`: SS mode, never accumulated.
 */
export function recoilCount(o: { before: number; rounds: number; single?: boolean; of?: number; index?: number }): { fired: number; after: number } {
  const of = Math.max(1, o.of || 1);
  const action = Math.max(0, o.rounds) * of;
  if (o.single) return { fired: action, after: Math.max(0, o.before) };
  const prior = (o.index || 0) > 0 ? Math.max(0, o.before - action) : Math.max(0, o.before);
  return { fired: prior + action, after: prior + action };
}

/** Fold every deployed bipod / tripod of the actor (its token moved). Returns true when something changed. */
export function foldDeployed(actor: { weapons?: Array<Partial<Weapon> | null> } | null | undefined): boolean {
  let changed = false;
  for (const w of actor?.weapons || []) {
    if (w?.deployed) {
      delete w.deployed;
      changed = true;
    }
  }
  return changed;
}

/** Most Take Aim bonus (SR5 p. 166): half Willpower, rounded up. */
export const aimCap = (wil: number): number => Math.ceil(Math.max(0, wil) / 2);
/**
 * Take Aim bonus of an attack (SR5 p. 166): `aims` actions in a row, capped at WIL/2; `onAccuracy` of them go to the Accuracy,
 * the rest to the dice pool.
 */
export function aimBonus(aims: number, wil: number, onAccuracy = 0): { dice: number; accuracy: number } {
  const n = Math.min(Math.max(0, Math.round(aims) || 0), aimCap(wil));
  const accuracy = Math.min(n, Math.max(0, Math.round(onAccuracy) || 0));
  return { dice: n - accuracy, accuracy };
}

/** Suppressive fire ignores recoil (SR5 p. 179, Firing Mode Table « No Recoil »): no penalty, nothing counted. */
export const ignoresRecoil = (mode: string | null | undefined): boolean => mode === 'SUP';
