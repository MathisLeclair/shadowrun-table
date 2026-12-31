// House rules module: the table's rule variants (docs/modules/house-rules.md). Owns state.houseRules; the registry and the
// readers are in shared/house-rules.ts. The slice is in every view as it is (the client computes plans with it, e.g.
// reloadPlan), so there is no filter. Rules code gets the house rules as an argument: ctx.state.houseRules.
import { houseRuleDef, sanitizeHouseRules, validHouseRuleValue } from '../../shared/house-rules.ts';
import type { ActionContext, HouseRules, ServerModule, TableState } from '../../shared/types.ts';

/** Marker for the i18n checker: English keys stored as data, translated by the client. */
const tk = (s: string): string => s;

function slice(state: TableState): HouseRules {
  if (!state.houseRules || typeof state.houseRules !== 'object' || Array.isArray(state.houseRules)) state.houseRules = {};
  return state.houseRules;
}

const mod: ServerModule = {
  name: 'houserules',

  init(state: TableState) {
    state.houseRules = sanitizeHouseRules(state.houseRules);
  },

  actions: {
    // GM: { id, value } → { id, value }. The value's type is the registry default's; the default value removes the entry.
    'houserules/set': {
      role: 'gm',
      handler(ctx: ActionContext, { id, value }: { id?: unknown; value?: unknown } = {}) {
        const def = houseRuleDef(id);
        if (!def) ctx.fail('Unknown house rule');
        if (!validHouseRuleValue(def, value)) ctx.fail('Invalid value for this house rule');
        const rules = slice(ctx.state);
        const was = def.id in rules ? rules[def.id] : def.default;
        if (value === def.default) delete rules[def.id];
        else rules[def.id] = value;
        if (was !== value) {
          const key = def.kind === 'optional' ? (value === def.default ? tk('Optional rule off: {rule}') : tk('Optional rule on: {rule} ({source} p. {page})')) : value === def.default ? tk('House rule off: {rule} (back to {source} p. {page})') : tk('House rule on: {rule}');
          ctx.log({ kind: 'system', userId: ctx.user.id, author: 'MJ', i18n: { key, params: { rule: { t: def.label }, source: def.source, page: def.page } } });
        }
        return { id: def.id, value };
      },
    },
  },
};
export default mod;
