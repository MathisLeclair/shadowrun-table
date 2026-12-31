// Table house rules: the registry of known rule variants and the readers the rules code uses (docs/modules/house-rules.md).
// The GM switches them per table (08-houserules, state.houseRules); every view gets them, so the client computes the
// same plans as the server. Rules code takes the house rules as an argument (never reads a global): pass `state.houseRules`
// on the server, `game.houseRules` in the client. Pure: no Node or DOM APIs.
import type { HouseRuleDef, HouseRuleValue, HouseRules } from './types.ts';

/** Marker for the i18n checker: English texts stored as data, translated by the client (client/i18n/fr/core.json). */
const tk = (s: string): string => s;

/** Ids of the known house rules. */
export const HR_INTERNAL_MAGAZINE_FULL = 'internalMagazineFull';
/** Optional rules of a book use the same switches (`kind: 'optional'`). */
export const OR_ADVANCED_DRIVING = 'advancedDriving';

/** Every known house rule, in the order the settings panel lists them. Default = off = the rule as written. */
export const HOUSE_RULES: readonly HouseRuleDef[] = [
  {
    id: HR_INTERNAL_MAGAZINE_FULL,
    label: tk('Internal magazine fills in one Complex Action'),
    description: tk('Reloading a firearm with an internal magazine (m) fills it in one Complex Action. By the book, each Complex Action loads as many rounds as the character\'s Agility. Crossbows and heavy weapons (assault cannons, grenade and missile launchers) keep the book rule.'),
    default: false,
    source: 'SR5',
    page: 163,
  },
  {
    id: OR_ADVANCED_DRIVING,
    kind: 'optional',
    label: tk('Advanced driving in chases'),
    description: tk('Vehicle chases use Rigger 5.0: current Speed, Close range, thresholds by terrain and Speed, about 25 maneuvers and stunts. A chase keeps the rules it started with.'),
    default: false,
    source: 'R5',
    page: 173,
  },
];

const BY_ID: ReadonlyMap<string, HouseRuleDef> = new Map(HOUSE_RULES.map((r) => [r.id, r]));

/** The registry entry of a house rule (undefined: unknown id). */
export const houseRuleDef = (id: unknown): HouseRuleDef | undefined => (typeof id === 'string' ? BY_ID.get(id) : undefined);

/** Is `value` a valid value for this rule (same type as its default)? */
export const validHouseRuleValue = (def: HouseRuleDef, value: unknown): value is HouseRuleValue => typeof value === typeof def.default;

/** The value of a house rule at this table: the stored one, else its default. Unknown id: false. */
export function houseRule(rules: HouseRules | null | undefined, id: string): HouseRuleValue {
  const def = BY_ID.get(id);
  if (!def) return false;
  const v = rules && typeof rules === 'object' ? rules[id] : undefined;
  return validHouseRuleValue(def, v) ? v : def.default;
}

/** Clean stored house rules (old or hand-edited state): known ids with a valid value only. */
export function sanitizeHouseRules(raw: unknown): HouseRules {
  const out: HouseRules = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const def = BY_ID.get(id);
    if (def && validHouseRuleValue(def, v)) out[id] = v;
  }
  return out;
}

/** The house rules that differ from the book at this table (for a summary or a log line). */
export const activeHouseRules = (rules: HouseRules | null | undefined): HouseRuleDef[] => HOUSE_RULES.filter((r) => houseRule(rules, r.id) !== r.default);
