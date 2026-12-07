# Onboarding: getting started, welcome tour, tab hints and help

Issue #206. Core-owned: `client/modules/core/Onboarding.tsx` (the pieces below), `client/modules/core/Coachmark.tsx`
(a card pointing at an element of the page), `client/modules/core/help.ts` (help texts), wired in `client/app.tsx` (top bar, `OnboardingHost` in the table shell) and `PhoneNav.tsx` (« Help » in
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
- **Players: welcome tour.** Six coach marks on the real buttons (welcome, My sheet, log & dice or the phone's Dice
  button, the map, the other tabs, help): the button talked about is highlighted, the rest of the page is darkened.
  « Skip the tour » on every step (and Escape). Shown by itself at a player's first login until they finish or skip it
  once; Help → « Replay the welcome tour » shows it again. Phone and computer get their own targets and wording (bottom
  bar / top tabs and right panel, which the log step opens). A step whose button isn't on screen shows centered.
- **Everyone: tab hints.** The first time a main tab is in front, a « Tip » card next to its tab button (bottom of the
  screen when the button isn't visible) says what the tab is for (same text as the help). « Got it » closes it; it is
  marked seen as soon as it shows, so it never comes back for that tab. « Turn off hints » stops them all; the help's
  « Show a hint the first time I open a tab » switch turns them back on, for every tab again. No hint while the tour,
  the checklist, the help or a sheet is open, over the dock on a phone, or on the demo table.
- **Everyone: « ? » help.** The `?` button of the top bar (« Help » under More on a phone) explains the tab in front
  (or the dock tab open on a phone), for the user's role, with buttons to read the other tabs' help.

Nothing opens by itself on the public demo table (`config.table.demo`); the help button still works there.

## State

```js
users[id].onboarding?: OnboardingFlags   // players
config.gmOnboarding?: OnboardingFlags     // the GM
view.me.onboarding: OnboardingFlags       // the user's own flags only; never in view.users or view.config
OnboardingFlags = { checklist?: ts, tour?: ts, hints?: ts (hints turned off), seen?: tabId[] (hints shown, ≤ 60) }
```

`users/onboarding { key: 'checklist'|'tour'|'hints', done: bool }` (role any) sets the caller's own flag to the time
(`done: false` removes it; for `hints` it also empties `seen`). `users/onboarding { seen: tabId }` adds a tab to `seen`
(lowercase id, newest kept). Unknown keys and malformed tab ids are refused (`ONBOARDING_KEYS` in `shared/types.ts`). The checklist steps are not
stored: the client computes them from the GM view (`checklistSteps()`).

## Adding a tab

Give it an entry in `TAB_HELP` (`help.ts`): `all`, or `gm` / `player` for role-specific text, marked with `tk()`, and
its French in `core.json`. That text is both its help and its first-visit hint. A tab without one has no hint and its
help shows « No help for this tab yet. ».

Coach marks find their target by selector: top tabs carry `data-tab="<id>"` (Workspace.tsx), phone bar buttons
`data-nav="main:<id>" | "dock:<id>" | "more"` (PhoneNav.tsx), the help button `data-onb="help"`. Keep them when
changing that markup.
