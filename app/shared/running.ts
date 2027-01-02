// Running (SR5 p. 161-162): a character who exceeds their Walk rate is running until the end of the Combat Turn, even if they
// stop moving in the later passes. Pure rules, used by the server (rolls, defense) and the browser (previews, badges).
//
// Where it comes from: the token's combat movement (`token.moveBudget.running`, set by 20-maps doMove), or the « Run » action
// counted on the tracker (`entry.ranPass`, 30-combat) for a fight without a map.
import type { ActorId, CombatEntry, CombatState, GameMap, Modifier } from './types.ts';

/** Marker for the i18n checker: UI keys, rendered by the client with t(). */
const tk = (s: string): string => s;

/** What the rule needs of a table state or of a user's view. */
export interface RunningWorld {
  combat?: Pick<CombatState, 'active' | 'startedAt' | 'round' | 'entries'> | null;
  maps?: Record<string, Pick<GameMap, 'tokens'>> | null;
}
/** Who: an actor, and its token when known (several tokens may share an actor). */
export type Runner = { actorId?: ActorId | null; tokenId?: string | null };

/** The character's line in the running fight. */
const entryOf = (w: RunningWorld, who: Runner): CombatEntry | undefined =>
  !w.combat?.active || (!who.actorId && !who.tokenId) ? undefined
    : (w.combat.entries || []).find((e: CombatEntry) => !e.out && (who.tokenId && e.tokenId ? e.tokenId === who.tokenId : !!who.actorId && e.actorId === who.actorId));

/** Did this character take a Sprint action this Combat Turn (SR5 p. 162)? */
export const isSprinting = (w: RunningWorld, who: Runner): boolean => !!entryOf(w, who)?.sprint;
/** Metres the Sprint tests of this Combat Turn add to the Run rate. */
export const sprintMeters = (w: RunningWorld, who: Runner): number => Number(entryOf(w, who)?.sprint?.meters) || 0;
/** Metres per hit of a Sprint test: 1 for dwarfs and trolls, 2 for the others (Movement Table, SR5 p. 162). */
export const sprintPerHit = (metatype: string | null | undefined): number => (/nain|dwarf|troll/i.test(String(metatype || '')) ? 1 : 2);
/** Sprint tests allowed per Combat Turn: half the Running skill, at least 1 (SR5 p. 162). */
export const maxSprints = (running: number): number => Math.max(1, Math.floor((Number(running) || 0) / 2));

/** Is this character running in the current Combat Turn? Always false outside a fight. */
export function isRunning(w: RunningWorld, who: Runner): boolean {
  const c = w.combat;
  if (!c?.active || (!who.actorId && !who.tokenId)) return false;
  const entry = entryOf(w, who);
  if (entry?.ranPass || entry?.sprint) return true;
  const key = `${c.startedAt || 0}:${c.round || 1}`;
  return Object.values(w.maps || {}).some((m) => (m?.tokens || []).some((t) =>
    !t.vehicleId && !!t.moveBudget?.running && t.moveBudget.key === key && (who.tokenId ? t.id === who.tokenId : t.actorId === who.actorId)));
}

/** Dice of a running character: −2 on their actions (SR5 p. 162), +2 to defend (p. 190), +4 when sprinting (p. 162). */
export const RUNNING_ACTIONS = -2;
export const RUNNING_DEFENSE = 2;
export const SPRINTING_DEFENSE = 4;
/** Id of the defense line: an attack's defense test counts its « Defender running » situation instead (33-attacks). */
export const RUNNING_DEFENSE_ID = 'running:defense';

/**
 * The modifiers of a running character. The −2 is on skill tests (type `runningTests`, shared/modifiers.ts): not on Running
 * tests (Sprint), nor on melee attacks (the charge ignores it, SR5 p. 187), resistance, knowledge or attribute-only tests.
 */
export function runningModifiers(w: RunningWorld, actorId: ActorId | null | undefined): Modifier[] {
  if (!actorId || !isRunning(w, { actorId })) return [];
  const source = { list: 'running', itemId: actorId, name: tk('Running this turn'), nameFr: 'En course ce tour', book: 'SR5' };
  return [
    { id: 'running:actions', source: { ...source, page: 162 }, type: 'runningTests', target: null, value: RUNNING_ACTIONS, condition: null },
    { id: RUNNING_DEFENSE_ID, source: { ...source, page: 190 }, type: 'stat', target: 'defense', value: isSprinting(w, { actorId }) ? SPRINTING_DEFENSE : RUNNING_DEFENSE, condition: null },
  ] as Modifier[];
}
