# Command palette: search everything (#210)

One search over everything the user can see, opened with **Ctrl/⌘ + K** or the **⌕** button of the top bar (phones
too). Client only, core-owned.

| file | what |
|---|---|
| `client/lib/search.ts` | engine: folding (accents, case, œ/æ/ß), word matching, scoring, highlight ranges, snippets, grouping. Pure |
| `client/lib/search-index.ts` | the index, built from the user's view (`game`), plus builders for the data fetched apart; the `SearchKind` type. Pure |
| `client/modules/search-kinds.ts` | every kind's opener, gathered from the modules' `search.ts` (core-owned, like `registry.ts`) |
| `client/modules/<module>/search.ts` | how the module's results open: `sheet`, `combat`, `campaign`, `notes`, `map`, `shop`, `books` |
| `client/modules/core/CommandPalette.tsx` | the palette, the shortcut, the commands, the roll dialog it opens; `palette.css` |
| `client/lib/flash.ts` | scroll to an element once it is mounted and flash it (`.search-flash`) |
| `tools/test-search.ts` | engine, builders, and on a server: what a player's index can and cannot find (port 3216) |

## What it finds

| group | entries | opens |
|---|---|---|
| Characters | actors of the view (name, real name, concept, metatype, player; notes, GM notes and bio when the view has them); GM: bestiary templates | sheet (« Open sheet », « Show on map » when a token is visible); NPC stub of a player: its token on the map; template: Bestiary, selected |
| Inventories | weapons, armor, augmentations, gear, vehicles of every full sheet in the view (« who carries the Ares Predator? ») | the carrier's sheet, on the tab listing it |
| Spells, powers & qualities | spells, adept powers, qualities, complex forms, martial arts on those sheets | the sheet, on its tab |
| Campaign | GM: quests, sessions, threads, handouts, news, documents (names), Connections cards; players: revealed handouts and news, their investigation board | GM: the Campaign page on the item (`campaignOpen`, `campaignDoc`), the card centred on the board (`showCardOnBoard`); players: the Files tab, the card opened and flashed (`dossierOpen`) |
| Notes | the pages the user may read, not in the trash | Notes, page selected (`notesOpen`) |
| Maps | maps of the view (players: the one they are shown); GM: the map library | GM: the Map tab on it (« Open the map editor »); library: Maps → Library, its preview (`mapsLib`) |
| Log & chat | the log lines of the view | the dock's log, every kind shown, the line loaded, scrolled to and flashed (`logFocus`) |
| Catalog | `data/catalog` shop files, spells, powers, qualities, martial arts | shop items: the storefront, « Whole catalog », item selected (`shopItem`); the others: their book page |
| Rulebooks | `GET /api/books/search` (the Rules tab's search), from 3 characters, after a pause; listed last | the book viewer at the page, the words highlighted |
| Commands | go to a tab, open a dock tab, help; GM: start combat / next turn / end combat, campaign clock (+10 min, +1 h, to the next sunrise / sunset, open the clock: [clock](clock.md)); roll a skill (players: their runners; GM: the selected token's actor) | runs it (`send()`, `goTab()`, the roll dialog) |

Typing `>` first searches commands only. With no query, the commands are listed.

## Rules

- **Only what the user can see.** The index is built from the client view, so nothing the core and module filters hide
  (GM-only lines, hidden handouts, whispers to others, other players' private notes, GM notes) can appear. The GM map
  library and documents are fetched by the GM only (their routes are GM-only). The rulebook search is the server's own,
  with the Rules tab's access. `tools/test-search.ts` checks a player's index against GM-only content.
- **Accent and case insensitive; FR and EN names both match.** The title is in the UI language; the other names
  (`nameFr` / `nameEn` / `name`, both categories) are extra `terms`.
- **Scoring:** every query word must match the title, the terms, the context line or the body (in that order of
  weight); start of the title > start of a word > inside a word; the whole query at the start of the title wins.
  `weight` lowers vast or noisy sources (catalog, log: −4) so the table's own things come first. Groups are ordered by
  their best hit; 6 results each, « N more » expands.
- Commands call the existing actions and openers (`send(type, payload)`, `setUI`, `goTab`): permissions, logs and undo
  stay where they are. Shared with #209 (GM quick actions).

## Keyboard

↑ / ↓ choose, PgUp / PgDn jump, ↵ open, Ctrl/⌘ + ↵ the first action of the result (e.g. « Show on map »), Esc clears
the query, then closes. Ctrl/⌘ + K toggles.

## Making a module's results openable

1. Build its entries in `lib/search-index.ts` from the view only (`kind`, `id`, `title`, `sub`, `terms`, `body`,
   `ref`); clip long bodies (`BODY_MAX`).
2. Export its kinds from `client/modules/<module>/search.ts` (`group`, `icon`, `open(entry, game)`, optional
   `actions`), and add them to `modules/search-kinds.ts`.
3. When the page must show a given item, read a one-shot UI store request (`{ id, nonce }`, cleared once applied), as
   `campaignOpen` / `notesOpen` / `bestiaryOpen` do; `openSheet(id, tab)` opens a sheet on a tab. Use
   `flashWhenReady(selector)` to point at it.
