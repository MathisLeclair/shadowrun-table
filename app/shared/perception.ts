// Perception vs Sneaking on the map (SR5 « Using Perception », p. 135; « Using Stealth Skills », p. 136): the Perception Test
// Modifiers table, the visual environment modifier (Visibility and Light columns of the Environmental table, p. 175),
// who spots a sneaker, and the teamwork of several observers (p. 49, the same rule as ritual spellcasting).
// Pure; used by server/modules/26-stealth.ts (authority) and the client's stealth prompt (preview).
//
//   visualEnv({ map, from: observer, to: sneaker, litRatio, senses, blasts }) → { value, levels, parts, notes }
//   perceptionLines({ sense, mods, env }) → [{ label, value }] (named pool lines for performRoll's `bonus`)
//   isSpotted(perceiverHits, sneakHits) → the perceiver needs more hits; a tie leaves the sneaker unnoticed.
import { combineEnv, environmentFor } from './combat.ts';
import type { EnvironmentInput } from './combat.ts';
import { teamwork } from './magic.ts';

/** Marker for the i18n checker: UI keys, rendered by the client with t(label). */
const tk = (s: string): string => s;

export type PerceptionSense = 'visual' | 'hearing';
export type PerceptionModId = 'distracted' | 'looking' | 'notNearby' | 'farAway' | 'standsOut' | 'interfering';

/** One row of the Perception Test Modifiers table: `label` (UI key, long), `short` (roll breakdown key, ≤ 40 characters). */
export interface PerceptionModDef {
  id: PerceptionModId;
  label: string;
  short: string;
  value: number;
  source: 'SR5';
  page: number;
}

/**
 * Perception Test Modifiers (SR5 p. 135). « Active enhancements +Rating » is not a row here: the switches
 * `perception-visual` / `perception-hearing` of shared/modifiers.ts already add the enhancements of the observer's gear.
 * « Not in the immediate vicinity » and « far away » are the same row at two distances: only one applies.
 */
export const PERCEPTION_MODS: PerceptionModDef[] = [
  { id: 'distracted', label: tk('Perceiver is distracted'), short: tk('distracted'), value: -2, source: 'SR5', page: 135 },
  { id: 'looking', label: tk('Perceiver is specifically looking or listening for it'), short: tk('looking for it'), value: 3, source: 'SR5', page: 135 },
  { id: 'notNearby', label: tk('Not in the immediate vicinity'), short: tk('not nearby'), value: -2, source: 'SR5', page: 135 },
  { id: 'farAway', label: tk('Far away'), short: tk('far away'), value: -3, source: 'SR5', page: 135 },
  { id: 'standsOut', label: tk('Stands out in some way'), short: tk('stands out'), value: 2, source: 'SR5', page: 135 },
  { id: 'interfering', label: tk('Interfering sight, odor or sound'), short: tk('interference'), value: -2, source: 'SR5', page: 135 },
];
export const PERCEPTION_MOD_BY_ID: Record<string, PerceptionModDef> = Object.fromEntries(PERCEPTION_MODS.map((m) => [m.id, m]));
export const isPerceptionMod = (id: unknown): id is PerceptionModId => typeof id === 'string' && Object.prototype.hasOwnProperty.call(PERCEPTION_MOD_BY_ID, id);

/** Known row ids, without duplicates; « far away » replaces « not in the immediate vicinity ». */
export function cleanPerceptionMods(ids: unknown): PerceptionModId[] {
  const list = Array.isArray(ids) ? ids.slice(0, 20) : [];
  const out = [...new Set(list.filter(isPerceptionMod))];
  return out.includes('farAway') ? out.filter((id) => id !== 'notNearby') : out;
}

/** Label of the visual environment line in a roll breakdown (keys « env. » and the column names). */
export const ENV_LINE_LABEL = 'env. (visibility, light)';

export interface VisualEnv {
  /** The modifier (0, −1, −3, −6, −10). */
  value: number;
  /** Visibility and light levels after the observer's vision (0..3). */
  levels: { visibility: number; light: number };
  /** Labels (UI keys) of the conditions that count, and of what lowered them (low-light, thermographic…). */
  parts: string[];
  notes: string[];
}

/**
 * Visual Perception: the Visibility and Light columns of the Environmental table (SR5 p. 135 → p. 175), after the observer's
 * senses (attackSenses: low-light, thermographic). Range and wind do not count. `from` = observer cell, `to` = target cell.
 */
export function visualEnv(input: Pick<EnvironmentInput, 'map' | 'from' | 'to' | 'litRatio' | 'blasts' | 'senses'>): VisualEnv {
  const env = environmentFor({ map: input.map, from: input.from, to: input.to, litRatio: input.litRatio, blasts: input.blasts, senses: input.senses });
  const levels = { visibility: env.levels.visibility || 0, light: env.levels.light || 0 };
  return { value: combineEnv(levels), levels, parts: env.parts.filter((p) => !/wind/.test(p)), notes: env.notes };
}

export interface PerceptionLineInput {
  sense: PerceptionSense;
  mods?: unknown;
  /** The visual environment modifier (visual Perception only). */
  env?: number | null;
}
/** Named pool lines of one observer: the table rows ticked, and « env. (visibility, light) » for visual Perception. */
export function perceptionLines({ sense, mods, env }: PerceptionLineInput): Array<{ label: string; value: number }> {
  const out = cleanPerceptionMods(mods).map((id) => ({ label: PERCEPTION_MOD_BY_ID[id].short, value: PERCEPTION_MOD_BY_ID[id].value }));
  if (sense === 'visual' && env) out.push({ label: ENV_LINE_LABEL, value: env });
  return out;
}

/** The perceiver is the acting side: they need more hits than the sneaker (a tie leaves the sneaker unnoticed, p. 135-136). */
export const isSpotted = (perceiverHits: number, sneakHits: number): boolean => (Number(perceiverHits) || 0) > (Number(sneakHits) || 0);

/** Teamwork of several observers looking for the same thing (SR5 p. 135 → p. 49): see shared/magic.ts teamwork. */
export { teamwork };
