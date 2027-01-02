// Group attack planning (pure: loaded by the attacks server module AND the GM's dialog): which weapon each NPC of a group would use
// on a target at its distance, and who can't (or shouldn't) attack. Every attack then goes through the normal attack roll.
import { rangeFor, isAreaWeapon, isAdjacent, cellDistance, phaseUsage, type RangeInfo } from '../../../shared/combat.ts';
import { skillPool, parseDamage } from '../../../shared/sr5.ts';
import { coverBetween, type CoverInfo, type VisionGrid } from '../../../shared/vision.ts';
import { fireOptions, usesAmmo, isGrenade, isUnarmed, isLauncherProfile, parseAmmo, type FireOption } from '../sheet/inventory.ts';
import type { Actor, ActorId, CombatEntry, CombatState, GameMap, Token, Weapon } from '../../../shared/types.ts';

const tk = (s: string): string => s;

/** Most attackers of one group attack. */
export const MAX_GROUP = 30;
/** Melee without adjacent tokens: the same 2 m as the map's target banner. */
const MELEE_METERS = 2;
/** Firing while in melee (SR5 p. 178): only weighs on the automatic weapon choice, the GM adds it to the roll. */
const IN_MELEE = -3;

/** One way of attacking: a ready weapon, in one of its fire modes. */
export interface GroupOption {
  /** `<weaponId>|<fire option id>` */
  key: string;
  weapon: Weapon;
  /** null: melee, thrown weapon, no tracked ammunition. */
  fire: FireOption | null;
  range: RangeInfo | null;
  /** Why it can't be used now (UI key), or null. */
  block: string | null;
  /** Blocked only by an empty magazine. */
  empty: boolean;
  score: number;
}

export interface Distance {
  /** null: no token on the map (the GM's call). */
  meters: number | null;
  adjacent: boolean;
}

export function distanceOf(map: Pick<GameMap, 'metersPerCell'> | null | undefined, from: Token | null | undefined, to: Token | null | undefined): Distance {
  if (!map || !from || !to) return { meters: null, adjacent: false };
  return { meters: cellDistance(from, to, Number(map.metersPerCell) || 1), adjacent: isAdjacent(from, to) };
}

/** What an NPC can attack with at this distance, the best usable option first, then the blocked ones. No area weapon, no mounted weapon, no suppressive fire. */
export function groupOptions(actor: Actor, { meters, adjacent }: Distance): GroupOption[] {
  const touching = adjacent || (meters !== null && meters <= MELEE_METERS);
  const out: GroupOption[] = [];
  for (const raw of actor.weapons || []) {
    // A freshly spawned NPC: its magazine is only filled in on the sheet by its first action (inventory.ts) — full until then.
    const w = raw && raw.ammoMax === undefined && raw.kind !== 'melee' && parseAmmo(raw.ammo).max ? { ...raw, ammoMax: parseAmmo(raw.ammo).max, ammoLoaded: raw.ammoLoaded ?? parseAmmo(raw.ammo).max } : raw;
    if (!w || w.vehicleId || isAreaWeapon(w) || isLauncherProfile(w) || isGrenade(w) || !(w.equipped !== false || isUnarmed(w))) continue;
    const melee = w.kind === 'melee';
    const sp = skillPool(actor, w.skill || 'exotic_weapon');
    const range = melee || meters === null ? null : rangeFor(w, actor, meters);
    const empty = usesAmmo(w) && (!!w.noClip || (Number(w.ammoLoaded) || 0) < 1);
    const block = w.natural && actor.spirit && !actor.spirit.materialized ? tk('in astral form')
      : sp.impossible ? tk('untrained')
      : melee && meters !== null && !touching ? tk('too far for melee')
      : range?.beyond || range?.tooClose ? tk('out of range')
      : empty ? tk('magazine empty')
      : null;
    const pool = Math.max(0, sp.pool + (range?.mod || 0) + (!melee && touching ? IN_MELEE : 0));
    const score = pool / 3 + (parseDamage(w.damage, actor).value || 0);
    const fires: Array<FireOption | null> = usesAmmo(w) ? fireOptions(w).filter((o) => o.defense !== null) : [null];
    // The weapon's first mode is the automatic one: the other modes come after every weapon's first.
    fires.forEach((fire, i) => out.push({ key: `${w.id}|${fire?.id || ''}`, weapon: w, fire, range, block, empty: empty && block === 'magazine empty', score: score - i * 1000 }));
  }
  return out.sort((a, b) => Number(!!a.block) - Number(!!b.block) || b.score - a.score);
}

export interface GroupRow {
  actorId: ActorId;
  tokenId: string | null;
  name: string;
  meters: number | null;
  cover: CoverInfo | null;
  options: GroupOption[];
  /** Can't attack at all (UI key). */
  block: string | null;
  /** Can, but left out by default (UI key). */
  warn: string | null;
}

/** Why this participant should sit this one out (tracker, line of sight), or null. */
function warning(e: CombatEntry | undefined, cover: CoverInfo | null): string | null {
  if (e?.out) return tk('out of the fight');
  if (e && !e.toRoll && e.score <= 0) return tk('no action left this turn');
  if (e && (e.acted || phaseUsage(e.spent).attacks > 0)) return tk('already acted this pass');
  if (cover && !cover.los) return tk('no line of sight');
  return null;
}

/** The plan of one attacker against the target. */
export function groupRow(o: {
  actor: Actor; token: Token | null; target: Token | null; targetActorId: ActorId | null; map: GameMap | null; combat: CombatState | null | undefined; grid?: VisionGrid;
}): GroupRow {
  const { actor, token, target, map } = o;
  const dist = distanceOf(map, token, target);
  const e = o.combat?.active ? o.combat.entries.find((x) => x.actorId === actor.id && x.kind !== 'drone') : undefined;
  const cover = map && token && target && !target.vehicleId ? coverBetween(map, token, target, { grid: o.grid, metersPerCell: Number(map.metersPerCell) || 1 }) : null;
  const options = groupOptions(actor, dist);
  const down = !!e?.down || (token?.status || []).some((s) => s === 'inconscient' || s === 'mort'); // stored status values (French)
  const block = actor.type === 'pc' ? tk('player character')
    : actor.id === o.targetActorId && !target?.vehicleId ? tk('is the target')
    : down ? tk('out of action')
    : !options.length ? tk('no weapon ready')
    : options[0].block;
  return { actorId: actor.id, tokenId: token?.id || null, name: token?.name || e?.name || actor.name, meters: dist.meters, cover, options, block, warn: block ? null : warning(e, cover) };
}
