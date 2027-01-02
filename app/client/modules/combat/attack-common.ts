// Client helpers of the attack flow (server: server/modules/33-attacks.js, rules: shared/combat.js):
// the user's target (ui.targetTokenId) and aimed point (ui.aimPoint), target candidates with their distance, attacks waiting for me.
import { setUI, getUI, type UIState } from '../../lib/ui-store.ts';
import { cellDistance, rangeFor } from '/shared/combat.ts';
import { CHASE_TARGET, chaseField, chaseTarget, chaseToken, rideInChase, type ChaseField } from '/shared/chase.ts';
import { attackLines } from '/shared/chase-r5.ts';
import { drivesVehicle } from '../sheet/vehicle-known.ts';
import { skillRating } from '/shared/advancement.ts';
import { controlOf, type PlanLine } from '/shared/vehicles.ts';
import type { ActorId, ActorLike, Attack, AttackStatus, AttackTurnRecord, ChaseVehicle, GameMap, GameView, MapId, Token, Vehicle, ViewActor, Weapon } from '../../../shared/types.ts';

/** Map the user is looking at: players the shown map, the GM their viewed map (falls back to the active one). */
export function currentMap(game: GameView, ui: UIState = getUI()): GameMap | null {
  const maps = game.maps || {};
  const active = game.scene?.activeMapId;
  if (game.me?.role === 'gm' && ui.viewMapId && maps[ui.viewMapId]) return maps[ui.viewMapId];
  return (active && maps[active]) || null;
}
/** Map the server uses for an attack (players: the active map). */
export function attackMap(game: GameView, ui: UIState = getUI()): GameMap | null {
  const active = game.scene?.activeMapId;
  return game.me?.role === 'gm' ? currentMap(game, ui) : (active && game.maps?.[active]) || null;
}
export const tokenOfActor = (map: GameMap | null | undefined, actorId: ActorId | null | undefined): Token | null =>
  (map?.tokens || []).find((t) => t.actorId === actorId && !t.vehicleId) || null;

/** Vehicle interiors this user receives (GM: every map; players: `interiors`). */
const interiorsOf = (game: GameView): GameMap[] =>
  [...Object.values(game.interiors || {}), ...Object.values(game.maps || {})].filter((m) => !!m?.interior);

/** The interior map of the vehicle a vehicle token stands for, when this user sees it. */
export function interiorOfToken(game: GameView, token: Token | null | undefined): GameMap | null {
  if (!token?.vehicleId) return null;
  return interiorsOf(game).find((m) => m.interior!.actorId === token.actorId && m.interior!.vehicleId === token.vehicleId) || null;
}

/** People aboard the vehicle of a vehicle token (to shoot one of them instead of the vehicle, SR5 p. 205). */
export function aboardToken(game: GameView, token: Token | null | undefined): Array<{ actorId: ActorId; name: string }> {
  const m = interiorOfToken(game, token);
  return (m?.tokens || []).filter((t) => t.actorId && !t.vehicleId && (game.me?.role === 'gm' || !t.hidden))
    .map((t) => ({ actorId: t.actorId as ActorId, name: game.actors?.[t.actorId as string]?.name || t.name || '?' }));
}

// --- Vehicles of a running chase as targets, without a map (shared/chase.ts; server: lib/chase-targets.ts) ---
export const isChaseTarget = (id: string | null | undefined): boolean => !!id && id.startsWith(CHASE_TARGET);
/** The chase vehicle an attack starts from: the mounted weapon's, else the one the character is in. */
export function chaseRide(game: GameView, actorId: ActorId, weapon?: Weapon | null): ChaseVehicle | null {
  if (!game.chase?.active) return null;
  if (weapon?.vehicleId) return game.chase.vehicles.find((cv) => cv.actorId === actorId && cv.vehicleId === weapon.vehicleId) || null;
  return rideInChase({ chase: game.chase, actors: game.actors, maps: { ...game.maps, ...game.interiors } }, actorId);
}
/** Lines of a Rigger 5.0 chase on this attack, as the server adds them (33-attacks): size and Speed of the vehicle aimed at, dice of the turn's maneuvers. */
export function chaseAttackLines(game: GameView, o: { actorId: ActorId; actor: ActorLike | null; weapon: Weapon | null; token: Token | null | undefined; multi?: boolean }): PlanLine[] {
  const { weapon, token } = o;
  if (!game.chase?.active || !weapon) return [];
  const target = token?.vehicleId ? game.chase.vehicles.find((cv) => cv.actorId === token.actorId && cv.vehicleId === token.vehicleId) || null : null;
  return attackLines(game.chase, {
    ride: chaseRide(game, o.actorId, weapon), target, size: target?.size, mounted: !!weapon.vehicleId, multi: o.multi, ranged: weapon.kind === 'ranged', actorId: o.actorId, skill: skillRating(o.actor, weapon.skill),
  });
}
/** The road to a chase target (distance, light, weather), null for a map token. `meters`: typed by the GM. */
export function chaseRoad(game: GameView, actorId: ActorId, weapon: Weapon | null | undefined, targetId: string, meters: number | null = null): ChaseField | null {
  const cv = chaseTarget(game.chase, targetId);
  return cv ? chaseField(game.chase!, { actorId, ride: chaseRide(game, actorId, weapon) }, cv, meters) : null;
}
/** Stand-in tokens of the chase vehicles this user may target. */
export const chaseTokens = (game: GameView): Token[] =>
  game.chase?.active ? game.chase.vehicles.filter((cv) => game.me?.role === 'gm' || (!cv.lost && !cv.hidden)).map((cv) => chaseToken(cv)) : [];

/** Who can be shot in a targeted vehicle: the people aboard, and in a chase the driver (id 'driver', no name: not known to be aboard by name). */
export function peopleInside(game: GameView, token: Token | null | undefined): Array<{ actorId: string; name: string }> {
  const list: Array<{ actorId: string; name: string }> = aboardToken(game, token);
  if (!token?.vehicleId || !isChaseTarget(token.id)) return list;
  const owner = token.actorId ? game.actors?.[token.actorId] : null;
  const v = owner && 'vehicles' in owner ? (owner.vehicles || []).find((x) => x.id === token.vehicleId) : null;
  if (v && controlOf(v) !== 'manual') return list;
  const driver = v ? v.driverId || token.actorId : null;
  return driver && list.some((x) => x.actorId === driver) ? list : [...list, { actorId: 'driver', name: '' }];
}

/** The vehicle a character is in, aboard or by the chase, when this user has its sheet (server: chase-targets rideOf). */
export function vehicleAround(game: GameView, actorId: ActorId): Vehicle | null {
  const inside = interiorsOf(game).find((m) => (m.tokens || []).some((t) => t.actorId === actorId && !t.vehicleId))?.interior;
  const at = inside || rideInChase({ chase: game.chase, actors: game.actors, maps: { ...game.maps, ...game.interiors } }, actorId);
  const owner = at ? game.actors?.[at.actorId] : null;
  return at && owner && 'vehicles' in owner ? (owner.vehicles || []).find((x) => x.id === at.vehicleId) || null : null;
}

/** Where a character stands on a map: their token, else the token of the vehicle they are aboard (server: 33-attacks). */
export function standingToken(game: GameView, map: GameMap | null | undefined, actorId: ActorId | null | undefined): Token | null {
  const own = tokenOfActor(map, actorId);
  if (own || !map || !actorId) return own;
  const inside = interiorsOf(game).find((m) => (m.tokens || []).some((t) => t.actorId === actorId && !t.vehicleId));
  return inside ? (map.tokens || []).find((t) => t.actorId === inside.interior!.actorId && t.vehicleId === inside.interior!.vehicleId) || null : null;
}

/** Toggle the user's target (null clears it). */
export function setTarget(tokenId: string | null | undefined) {
  const cur = getUI().targetTokenId || null;
  setUI({ targetTokenId: tokenId && tokenId !== cur ? tokenId : null });
}
/** Aimed point for grenades / launchers (null clears it). */
export function setAimPoint(mapId: MapId | null | undefined, x?: number, y?: number) {
  setUI({ aimPoint: mapId == null ? null : { mapId, x: x as number, y: y as number } });
}

/** What opens the GM's group attack dialog (GroupAttack.tsx). */
export interface GroupAttackDraft {
  nonce: number;
  mapId?: MapId | null;
  /** The group (map selection); absent: the NPCs of the other side. */
  tokenIds?: string[];
  /** 't:<token id>' | 'a:<actor id>' */
  target?: string;
}
export function openGroupAttack(draft: Omit<GroupAttackDraft, 'nonce'> = {}) {
  setUI({ groupAttack: { ...draft, nonce: Date.now() } });
}

export interface TargetCandidate {
  token: Token;
  name: string;
  meters: number | null;
  /** shared/combat.js rangeFor() result. */
  range: ReturnType<typeof rangeFor> | null;
}

/**
 * What an actor can target: the tokens of the map (not their own, with a sheet) and the vehicles of the running chase. From a
 * vehicle of the chase, the Chase Range counts, not the map; from outside it, a chase vehicle on the map is its token.
 */
export function targetCandidates(game: GameView, actorId: ActorId, weapon?: Weapon | null, actor?: ViewActor | null): TargetCandidate[] {
  const map = attackMap(game);
  const me = standingToken(game, map, actorId);
  const mpc = Number(map?.metersPerCell) || 1;
  const ride = chaseRide(game, actorId, weapon);
  const same = (a: Token, b: Token) => a.actorId === b.actorId && a.vehicleId === b.vehicleId;
  const inChase = chaseTokens(game).filter((t) => t.vehicleId !== ride?.vehicleId && (ride || !(map?.tokens || []).some((x) => same(x, t))));
  const chased: TargetCandidate[] = inChase.map((t) => {
    const road = chaseRoad(game, actorId, weapon, t.id)!;
    return { token: road.to, name: t.name, meters: road.meters, range: weapon && road.meters !== null ? rangeFor(weapon, actor, road.meters) : null };
  });
  const placed: TargetCandidate[] = (map?.tokens || [])
    .filter((t) => t.actorId && t.actorId !== actorId && (game.me?.role === 'gm' || !t.hidden) && !(ride && chased.some((c) => same(c.token, t))))
    .map((t) => {
      const meters: number | null = me ? cellDistance(me, t, mpc) : null;
      return { token: t, name: t.name || game.actors?.[t.actorId as string]?.name || '?', meters, range: weapon && meters !== null ? rangeFor(weapon, actor, meters) : null };
    });
  const near = (a: TargetCandidate, b: TargetCandidate) => (a.meters ?? 1e9) - (b.meters ?? 1e9);
  return [...chased.sort(near), ...placed.sort(near)];
}
/** The candidate for the user's target: the same id, or the chase vehicle whose map token it is. */
export function candidateOf(game: GameView, candidates: TargetCandidate[], id: string | null | undefined): TargetCandidate | null {
  if (!id) return null;
  const tok = (attackMap(game)?.tokens || []).find((x) => x.id === id);
  return candidates.find((c) => c.token.id === id) || (tok?.vehicleId ? candidates.find((c) => c.token.actorId === tok.actorId && c.token.vehicleId === tok.vehicleId) : null) || null;
}

/** Can the user act for this actor (GM: every actor; players: their characters)? */
export const ownsActorId = (game: GameView, id: ActorId | null | undefined): boolean =>
  game.me?.role === 'gm' || (!!id && (game.me?.characterIds || []).includes(id));
/** The user answers this attack: for its target, or at the controls of the vehicle it aims at (server: mayControl). */
export const answersAttack = (game: GameView, a: Attack): boolean => ownsActorId(game, a.targetId) || (!!a.vehicle && drivesVehicle(game, a.targetId, a.vehicle.vehicleId));

/** Current Combat Turn key (same as the server's combatTurnKey) or null. */
export function turnKey(game: GameView): string | null {
  const c = game.combat;
  return c?.active ? `${c.startedAt || 0}:${c.round || 1}` : null;
}
/** This turn's defense record of an actor: { defended, boosts, once } (GM: raw turn data; players: their own). */
export function turnInfo(game: GameView, actorId: ActorId): Omit<AttackTurnRecord, 'key'> {
  const s = game.attacks || ({} as GameView['attacks']);
  if (s.myTurn?.[actorId]) return s.myTurn[actorId];
  const t = s.turn?.[actorId];
  return t && t.key === turnKey(game) ? t : { defended: 0, boosts: [], once: [] };
}

export const PENDING: Set<AttackStatus | string> = new Set<AttackStatus | string>(['defense', 'soak']);
