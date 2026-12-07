# Onboarding: getting started, welcome tour, tab help

Issue #206. Core-owned: `client/modules/core/Onboarding.tsx` (the three pieces below), `client/modules/core/help.ts`
(help texts), wired in `client/app.tsx` (top bar, `OnboardingHost` in the table shell) and `PhoneNav.tsx` (« Help » in
the « More » sheet). French in `client/i18n/fr/core.json`. Test: `tools/test-onboarding.ts`.

## What the user gets

- **GM: « Getting started » checklist.** A top bar button `Getting started 3/7` (only `3/7` on a phone) opens a list of
  the steps that make a table ready. Each step is read from the table as it is, so it ticks itself:

  | Step | Done when | Button |
  |---|---|---|
  | Create the runners | a PC that isn't retired | Characters |
  | Invite the players | a player account exists | (the player link, with Copy) |
  | Give each player a runner | a player has a character | Settings |
  | Prepare a map | a map exists | Maps |
  | Put NPCs in play | an actor that isn't a PC | Bestiary |
  | Write the first quest | the campaign has a quest | Campaign |
  | Roll the first dice | a roll in the log | Log & dice |

  The button goes away when every step is done, or for good with « Hide this list ». On a table where nothing is done
  yet (a new blank table), the list opens by itself once per browser session. An existing campaign table (Project
  Lazarus) has every step done: nothing shows. Help → « Getting started » brings the list back, hidden or not.
- **Players: welcome tour.** Six short steps (welcome, My sheet, log & dice or the phone's Dice / Initiative buttons,
  the map, the other tabs, help), shown by itself at a player's first login until they finish or close it once. Help →
  « Replay the welcome tour » shows it again. Phone and computer get their own wording (long press / Alt+click, bottom
  bar / right panel).
- **Everyone: « ? » help.** The `?` button of the top bar (« Help » under More on a phone) explains the tab in front
  (or the dock tab open on a phone), for the user's role, with buttons to read the other tabs' help.

Nothing opens by itself on the public demo table (`config.table.demo`); the help button still works there.

## State

```js
users[id].onboarding?: { checklist?: ts, tour?: ts }   // players: when they closed / finished each step
config.gmOnboarding?: { checklist?: ts, tour?: ts }    // the GM's
view.me.onboarding: { checklist?: ts, tour?: ts }      // the user's own flags only; never in view.users or view.config
```

`users/onboarding { key: 'checklist'|'tour', done: bool }` (role any) sets the caller's own flag to the time (`done:
false` removes it). Unknown keys are refused (`ONBOARDING_KEYS` in `shared/types.ts`). The checklist steps are not
stored: the client computes them from the GM view (`checklistSteps()`).

## Adding a tab

Give it an entry in `TAB_HELP` (`help.ts`): `all`, or `gm` / `player` for role-specific text, marked with `tk()`, and
its French in `core.json`. A tab without one shows « No help for this tab yet. ».
