# House rules

Module `server/modules/08-houserules.ts`, registry and readers `shared/house-rules.ts`; client
`client/modules/core/HouseRulesPanel.tsx` (GM Settings tab). Test: `node tools/test-houserules.ts` (port 3976).

Named rule variants the GM turns on and off per table. Off (the default) = the rule as written; the rules code reads
the table's choice instead of hard-coding one.

## Data

- `state.houseRules`: `HouseRules` = `{ [ruleId]: value }` (types.ts). Only ids of the registry with a value of the
  right type are kept (`sanitizeHouseRules` in `init`); setting a rule back to its default removes the entry, so a
  missing id = rules as written.
- Every view (GM, players, table displays) gets the slice as it is: the client computes the same plans as the server
  (`reloadPlan` in the sheet's reload dialog). No filter.
- Registry `HOUSE_RULES` (`HouseRuleDef`): `{ id, label, description, default, source, page }`. `label` and
  `description` are English (`tk()`), translated in `client/i18n/fr/core.json`; `source` / `page` = the book rule it
  overrides, shown as a 📖 chip. Values are booleans for now (`HouseRuleValue`); the action checks the value has the
  type of the entry's `default`.

## Action

| action | who | payload | |
|---|---|---|---|
| `houserules/set` | GM | `{ id, value }` | unknown id → « Unknown house rule »; wrong type → « Invalid value for this house rule ». Logged for everyone when the value changes (« House rule on: … » / « House rule off: … (back to SR5 p. 163) »). Returns `{ id, value }`. |

## Reading a house rule in rules code

Rules code takes the house rules as an argument, never from a global: `houseRule(rules, id)` returns the stored value or
the default. Pass `ctx.state.houseRules` on the server and `game.houseRules` in a component. Example:
`reloadPlan(w, { agi, clip, loader, houseRules })` (client/modules/sheet/inventory.ts), called by `weapon/reload`
(10-characters) and `ReloadDialog` (weapon-ui.tsx).

## Adding a house rule

1. Add an entry to `HOUSE_RULES` (id constant `HR_…`, English label and description, `default: false`, book and page).
2. Read it with `houseRule()` where the rule is computed, passed in as an option from the caller.
3. French for the label and description in `client/i18n/fr/core.json`; `node tools/i18n-check.ts --area core`.
4. Document it in the rules page it changes and in the list below; test both values.

## The house rules

| id | label | default | overrides | what changes |
|---|---|---|---|---|
| `internalMagazineFull` | Internal magazine fills in one Complex Action | off | SR5 p. 163 (internal magazine: Agility rounds per Complex Action) | A firearm's internal magazine (m) is full after one Complex Action. Crossbows and heavy weapons (assault cannons, grenade and missile launchers) keep the book rule. [rules/combat.md](../rules/combat.md#fire-modes-ammunition-and-reloading) |

## Optional rules of the books

An entry with `kind: 'optional'` is a rule printed in a book that the table may use, not a change to one. It has the same storage and
action; the panel lists it under « Optional rules », and the log says « Optional rule on / off » with the page.

| id | label | default | rule | what changes |
|---|---|---|---|---|
| `advancedDriving` | Advanced driving in chases | off | R5 p. 173-182 | Chases started while it is on follow Rigger 5.0. A running chase keeps the rules it started with (`chase.rules`). [chase.md](chase.md#rigger-50-advanced-driving) |
