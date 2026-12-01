# Workspace: split view, floating panels, pop-out windows

Several tabs on screen at once (e.g. the decker's Matrix tab or a sheet's Combat tab next to the map). Client only,
core-owned: `client/modules/core/Workspace.tsx` (UI), `client/lib/layout.ts` (pure moves, tested by
`tools/test-layout.ts`), `client/lib/layout-store.ts` (stored layout, `popOut()`), wired in `client/app.tsx`.

## What the user gets

| | how | notes |
|---|---|---|
| **Split view** | top bar ◫ button, Ctrl/Cmd+click or middle click on a tab, or right-click → « Open in split view » | draggable divider (double-click: 50/50); bar of the second pane: tab picker, swap ⇄, side by side / stacked, float, pop out, close |
| **Floating panels** | right-click a tab → « Open as floating panel », or ❐ in the split bar | drag by the title bar, resize by the corner, click to bring to front; always keeps its bar inside the main area |
| **Pop-out window** | right-click a tab → « Pop out… », ⧉ in a pane bar | `/t/<slug>/?pane=<tab id>`: a real browser window, can go to another screen |
| **Panel pop-out** | ⧉ in the dock header | `/t/<slug>/?pane=dock`: the whole dock (Log & dice, Initiative, Sounds, Assistant…) with its tab bar in one window; ⇲ in it puts it back |
| **Dock width** | drag the dock's left edge (double-click: default 370px) | 260–760px, at most 60% of the window |

Clicking a top tab shows it in the main pane: a tab in the split pane swaps with the main one, a floating tab closes
its panel. A tab is shown at most once per window; opening it elsewhere takes it out of where it was. The main tab can
float only when a split pane exists (its tab takes the main pane).

The layout (main tab, split tab / side / ratio, floating panels, dock width) is remembered per table in this browser
(`localStorage['sr.layout.<slug>']`). Narrow screens (≤ 900px) show the main pane only; the stored layout comes back on
a wide screen.

## Phone (narrow screens, ≤ 900px)

`NARROW` / `isNarrow()` in `lib/ui-store.ts` (the CSS media queries use the same width), `useNarrow()` in
`Workspace.tsx`. On a narrow screen the shell (`app.tsx`) switches to the phone layout, `client/modules/core/PhoneNav.tsx`
and `phone.css`:

- **Compact top bar**: logo, table name (cut with …), connection dot, name pill. No top tabs, no split / dock / log out
  buttons (they live in the bottom bar and its « More » sheet).
- **Bottom tab bar** `.pnav`: Map · My turn (players) · Sheet (Characters for the GM) · Dice (dock tab `log`) ·
  Initiative (dock tab `combat`) · More. Badges: a tab's own badge; « More » sums the badges of the tabs inside it (`●`
  if one is not a number). The active item is the open dock tab, else the main tab, else « More ».
- **The dock is a sheet**: between the two bars, full width, with a ✕. It starts closed on a phone (`dockOpen` defaults
  to `!isNarrow()`). Tapping Dice / Initiative again closes it; picking a main tab closes it; a module that switches
  the main tab (`goTab`, `setUI({ mainTab })`: a link in the log, « show on the map ») closes it too, so the tab asked
  for is not hidden under it.
- **« More » sheet**: every other main tab and dock tab (GM: Sounds, Assistant) as big tiles, « Keep the screen on »,
  the language switch and Log out. Escape or a tap outside closes it.
- Split / floating / pop-out panes are desktop-only (hidden on narrow screens). Fixed elements near the bottom edge
  (`.audio-float`, `.atk-tray`, toasts) sit above the bar with `var(--pnav-b)` (bar height + safe-area inset).
- Landscape phones (height ≤ 500px) get a shorter top bar and bar (icon and label side by side).
- Touch screens at that width (`pointer: coarse`) get bigger buttons, inputs (16 px text: no iOS zoom), toggles and
  tabs (`styles.css`).

### « My turn » (players)

`client/modules/sheet/TurnPage.tsx`, registered as a main tab with `phoneOnly: true` (`registry.ts`: only on narrow
screens; the shell filters it out on desktop). One screen per character (tabs when a player has several): condition
monitors and wound modifier, Edge, the initiative card when a fight is on (score, « Your turn! », Combat Turn / pass,
the action counter of `ActionCounter.tsx` with its « + Action » menu, « Order » opens the Initiative sheet), afflictions
and timed effects, **pinned rolls**, the ready weapons (damage, AP, modes, ammo, reload, Attack → roll dialog).

**Pinned rolls**: 📌 in a roll dialog pins it on the character (`actor.pinnedRolls`, see
[dice.md](dice.md)). On « My turn », one tap rolls a skill / attribute pin (result card with the dice, the glitch badges
and Second Chance); a weapon pin opens the roll dialog. « Edit »: move up / down, unpin.

### Alerts and session

- `PhoneAlerts.tsx` (global component, not in pop-out windows): on a narrow screen it holds a **screen wake lock**
  (`lib/wake-lock.ts`, shared with the table display) unless the player turned « Keep the screen on » off (per browser,
  `localStorage['sr.phone.awake']`). It **vibrates** (`navigator.vibrate`, Android browsers; iOS has no Vibration
  API) when the current initiative entry becomes one of your characters, and when a new attack waits for one of your
  characters' defense or damage resistance (players only).
- The attack tray (`AttackTray.tsx`) is full width above the bar on a phone, with a big « Defend » / « Resist »
  button.
- **Reconnect on wake** (`net.ts` `watchWake`): when the page comes back after more than a minute hidden, or the
  network comes back, the socket reconnects at once instead of waiting for its backoff (a fresh connection brings a
  fresh state).

### Sheet and map

- Sheet (`SheetView.tsx`, narrow): a condition strip (Physical / Stun bars, wound modifier, Edge) stays at the top with
  the sheet tabs while the sheet scrolls; the Chummer import / export box moves to the bottom.
- Map: a player's first view of a map is centred on their token at 34 px per cell (`MapCanvas` `autoFocus` →
  `renderer.autoFit()`); ⌖ still fits the whole map, « ◎ name » centres on a token. Touch: one finger drags a token you
  control or pans, two fingers pinch / pan, a long press opens the token / cell menu (or pings), as before.

### Add to home screen

The client links `/t/<slug>/manifest.webmanifest` at boot (`linkAppManifest()` in `app.tsx`; not on display links or
pop-out windows). The server builds it (`server/index.ts`): name = the table's name, `start_url` / `scope` =
`/t/<slug>/`, `display: standalone`, theme `#0b0e12`, icons `client/icons/` (192, 512, maskable 512, Apple touch
180). `/manifest.webmanifest` is the table picker's. The page CSP (`default-src 'self'`) allows it. No service worker:
the app needs the server anyway, and browsers install without one. `index.html` sets `viewport-fit=cover` (safe-area
insets) and `theme-color`.

Screenshots (demo table, 375–390 px): [map](../screenshots/phone/bar-map-375.png), [« More »](../screenshots/phone/more-375.png),
[Dice sheet](../screenshots/phone/dice-375.png), [landscape](../screenshots/phone/landscape-844.png),
[GM on a tablet, 768 px](../screenshots/phone/gm-more-768.png), [« My turn »](../screenshots/phone/turn-390.png),
[a pinned roll](../screenshots/phone/turn-roll-390.png), [defense prompt](../screenshots/phone/defend-390.png),
[sheet](../screenshots/phone/sheet-390.png).

A **table display** ([display.md](display.md)) reuses the split view without the workspace UI: its panes (main + one
split, side by side or stacked, ratio) are a `DisplayLayout` stored server-side on the display link, set by the GM in
Settings → Table displays and pushed live (the display has no input). Only display-safe panes exist there: map,
initiative, handout, public rolls.

## Pop-out windows

Same login (the token is per browser), its own Socket.IO connection, so it is live on its own. It mounts the tab, the
sheet modal and `popoutGlobalComponents` (the global components minus `AudioEngine`: the main window plays the
ambience). Each window has its **own UI store**: selection, target, `viewMapId`… are not shared between windows. A
main tab asked for inside a pop-out (`goTab()`, `setUI({ mainTab })`: open a map, a quest…) goes to the table window
with the whole patch (`sendUI(null, patch)`, installed by `PopoutShell` as the main-tab guard), which comes to the front
when the browser allows it. Ask for the tab and its keys in one patch (`setUI({ viewMapId, mainTab: 'map' })`): keys set
in an earlier call stay in the pop-out's store. Window name `sr-pane-<slug>-<tab>`: popping the same tab again
brings its window back. A blocked pop-up shows a toast.

A popped-out tab leaves the table window while its window is open, and comes back when that window closes:
- **The whole dock** (`DOCK_PANE` = `dock`, ⧉ in the dock header): the dock folds away and the top bar's ⇥ button
  becomes ⧉, which brings the panel window to the front. The panel window has the dock's tab bar (its own choice of
  tab) and ⇲ « Put the panel back », which closes it (`putBack()`: says « back » so the dock returns at once; a tab
  opened by hand, which a script can't close, turns into a table window instead). Phones ignore it and keep their dock.
- **Single dock tabs** (`?pane=log`…, no button any more, only by URL) leave the dock; with every dock tab out, the
  dock folds away.
- **Views that only open in their own window** (registry `paneTabs`: `board`, the players' investigation board;
  `connections`, the GM's relationship board): opened by a « ⧉ Own window » button inside their page, not listed in the
  top bar. Their page shows a placeholder meanwhile (« Show its window » / « Bring it back here »), and the window has
  « ⇲ Put back ». See [relations.md](relations.md#board-in-its-own-window).
- **Main** tabs leave the main pane, the split pane and the floats (`popTab()` in `layout.ts`: popping the main tab
  hands the main pane to the split tab, else to the next tab). The top bar still lists them, dimmed and marked ⧉:
  click brings the window to the front, right-click → « Bring back to this window » closes it (when the browser lets
  a script close it) and shows the tab in the main pane. `goTab()` to a popped tab leaves the main pane alone. If
  every main tab is out, they all show here anyway.

Other windows of the table get UI-store patches on the same channel: `sendUI(to, patch)` (`to` = the pop-out showing
that tab, `null` = the table window).

How the table window knows: each pop-out says « open » / « closed » on the `sr-popouts-<slug>` BroadcastChannel. While tabs are out, the table window pings every 3 s and each
pop-out answers « open » (so a reload of the table window still knows). A tab silent for 10 s comes back, because
« closed » can be lost when a window is killed. Windows opened from here are also checked with `w.closed`. A
« closed » waits 1.5 s before the tab comes back, so a reload of the pop-out doesn't flash it. `usePoppedOut()` in
`layout-store.ts`. (Web Locks would be cleaner but need HTTPS, and the server may run on plain HTTP.)

## For tab components

- A tab may render in a pane narrower than the viewport, or in a floating panel. Its root must fill its parent
  (`height: 100%`, like `.page`); the parent is an absolutely positioned box with a definite size.
  Layouts driven by `@media` (viewport width) may look cramped in a half-width pane.
- Watch the element's own size (`ResizeObserver`, as `MapCanvas` does), not `window` resize: the divider, the floating
  panel corner and the dock grip resize panes without a window resize.
- Two different tabs can be mounted at once (map + matrix…), never the same tab twice in one window. Keep per-instance
  state in the component (`useState`), not in module-level variables.
- `setUI({ mainTab: id })` / `goTab(id)` for a tab already shown in the split pane or a floating panel leaves the main
  pane alone (the floating panel comes to the front); the other keys of the patch still apply (`focusTokenId`…).
  This is `setMainTabGuard((id, patch) => …)` in `ui-store.ts`, installed by the workspace (and by pop-out windows,
  which send the patch to the table window).
- Drags set the DOM directly and save once on release, so panes don't re-render on every pointer move.
