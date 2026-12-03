# Relationship board (« Connections »)

| | |
|---|---|
| server | `server/modules/74-relations.ts` (owner of `state.relations`) |
| shared | `shared/relations.ts` (node kinds, link kinds, statuses, limits, `refInfo`, `nodeName`, `freeSpot`, `deriveLinks`, `neighbourhood`, `forceLayout`, `cardMatches`) |
| client | `client/modules/relations/` (`RelationsBoard`, `RelPanels`, `AddNodeModal`, `BoardTools` (filters, legend), `PlayerBoard` (investigation board), `flow.tsx` (card, link), `common.tsx`, `relations.css`, classes `rel-…`); French `client/i18n/fr/relations.json` |
| tools | `tools/relations-import.ts` (merge a board file into a stopped table's state.json) |
| tests | `node tools/test-relations.ts` (port 3700, `SR_TEST_PORT` to override; 3700-3709 reserved); assistant tools in `tools/test-assistant.ts` |

The campaign as a web: cards for people, organisations, places, things, events, quests and plot threads, and the
links between them, on a board the GM pans, zooms and rearranges. GM sub-tab **Campaign → Connections**; players see
what the GM reveals on their **investigation board** (Dossiers). Drawn with
React Flow (`@xyflow/react`, pinned 12.12.1). Design and remaining work: [design/relations.md](../design/relations.md).

## State

Types `RelationsState`, `RelNode`, `RelLink`, `RelRef` (`shared/types.ts`).
```js
relations: {
  nodes: { [id]: { id, kind: 'person'|'org'|'place'|'thing'|'event'|'quest'|'thread',
    ref?: { type: 'actor'|'template'|'map'|'district'|'place'|'quest'|'thread'|'handout'|'news', id }, refName?,   // last known name of the ref
    label (≤80, '' = the ref's name), subtitle (≤80), body (GM markdown ≤20 000), image ('' = the ref's portrait),
    status: 'active'|'unknown'|'gone'|'dead', tags (≤12 × 30), actIds, x, y, ts,
    revealedTo: 'all'|[userId], revealedAt?, playerLabel (≤80), playerBody (markdown ≤5000), revealImage } },
  links: { [id]: { id, from, to, kind: 'knows'|'ally'|'hostile'|'works-for'|'member-of'|'business'|'personal'|'owns'|'located-at'|'secret'|'other',
    label (≤80, '' = the kind's label), directed, notes (GM markdown ≤5000), ts, revealedTo, revealedAt?, playerLabel (≤80) } },
  party: {                                  // the players' own layer (#117)
    nodes: { [id]: { id, label (≤80), note (markdown ≤2000), color: 'amber'|'cyan'|'magenta'|'green'|'violet',
      kind?: card kind (unset = a plain lead), status?: (unset = active),
      file?: { type: 'handout'|'news', id },  // a handout / news item the party pinned (one pin per file)
      x, y, createdBy, ts } },
    links: { [id]: { id, from, to (party pins, GM cards or runners `team:<actorId>`), label (≤80), kind?: link kind (unset = a plain line), directed?, createdBy, ts } },
    positions: { [cardId | 'team:<actorId>']: { x, y } },     // where the party moved revealed cards and runners
    teamNotes: { [cardId]: { text (markdown ≤2000), by, ts } },   // the party's notes on revealed cards
  },
  settings: { autoLinks: true, partyBoard: true },
}
```
Limits (`REL_LIMITS`, `REL_PLAYER_LIMITS`): 600 cards, 2000 links, 200 moves per `moveNodes` / `partyMove`, coordinates
clamped to ±100 000; party: 300 pins, 1000 links.

A **ref card** stands for existing data: the board shows the live name and portrait of the actor, bestiary template,
map, Seattle district, city place ([city.md](city.md#places)), quest, thread, handout (title, image) or news item (headline) (`refInfo`; a handout card is a
« thing », a news card an « event », `kindForRef`). A label on the card overrides the name. When the target is deleted
the card stays with its last known name (`refName`, refreshed at boot and on every `relations/*` action) and a
« missing » flag. One card per ref.

## Actions (GM)

| action | payload | notes |
|---|---|---|
| `relations/addNode` | `{ node: { kind?, ref?, label?, subtitle?, body?, image?, status?, tags?, actIds?, x?, y? } }` → id | a free card needs a label; a ref must exist and not be on the board yet; kind from the ref (`kindForRef`) |
| `relations/updateNode` | `{ nodeId, patch }` | same fields except `ref` (never changes); an empty label on a free card is ignored |
| `relations/deleteNode` | `{ nodeId }` → `{ links }` | drops its links |
| `relations/moveNodes` | `{ moves: [{ id, x, y }] }` → `{ moved }` | sent when a drag stops, never per frame; unknown ids skipped |
| `relations/addLink` | `{ link: { from, to, kind?, label?, directed?, notes? } }` → id | no self links; `directed` defaults to the kind's (`linkKindDef`) |
| `relations/updateLink` | `{ linkId, patch: { kind?, label?, directed?, notes?, reverse? } }` | `reverse` swaps the ends |
| `relations/deleteLink` | `{ linkId }` | |
| `relations/settings` | `{ autoLinks? }` | |
| `relations/reveal` | `{ nodeIds?, linkIds?, to: 'all' \| [userId] }` → `{ notified, nodes }` | a link also reveals its two cards to the same players; one log line per call to the players who see something new (« The investigation board was updated (n cards, l links) »), `sfx notify` |
| `relations/hide` | `{ nodeIds?, linkIds?, from?: [userId] }` | hidden again from those players, or from everyone |
| `relations/settings` | `{ partyBoard? }` | lets players edit the party layer (default on) |

Party actions (`role: 'any'`, refused to players with « The GM has locked the investigation board » when
`settings.partyBoard` is off; the GM may always use them):

| action | payload | notes |
|---|---|---|
| `relations/partyAddNode` | `{ label, note?, color?, kind?, status?, x?, y?, file? }` → id | a lead pinned by the party (non-empty label). `file: { type: 'handout' \| 'news', id }`: a file revealed to this player (« Card not found » otherwise), label = its title unless given, kind thing / event unless given; a file already pinned returns that pin's id |
| `relations/partyUpdateNode` | `{ nodeId, patch: { label?, note?, color?, kind?, status? } }` | its author or the GM; `kind: ''` = a plain lead again |
| `relations/partyDeleteNode` | `{ nodeId }` | its author or the GM; its party links go with it |
| `relations/partyMove` | `{ moves: [{ id, x, y }] }` | any player: pins, runners and revealed cards they see (into `party.positions`; the GM board does not move) |
| `relations/partyAddLink` | `{ from, to, label?, kind?, directed? }` → id | ends: pins, runners or cards the player sees; `directed` defaults to the kind's |
| `relations/partyUpdateLink` | `{ linkId, label?, kind?, directed?, reverse? }` | its author or the GM; a new kind takes its direction unless `directed` is given; `kind: ''` = a plain line |
| `relations/partyDeleteLink` | `{ linkId }` | its author or the GM |
| `relations/partyNote` | `{ cardId, text }` | the team's notes on a revealed card: any player who sees it (`''` removes them) |

Deleting a GM card drops the party links to it, its party position and the team's notes on it. The **runners** are the
PCs not retired (`teamActorIds`, ids `team:<actorId>`): not stored, always on the investigation board; a runner who is
deleted or retired leaves it with its party links and position (`ensureRelations`).

Every text is trimmed and cut to its limit, unknown enums are ignored, images must be `/uploads/…`, `/assets/…` or
`http(s)://` URLs (as handout images). Edits are silent (no log line).

## Who sees what

GM: the whole slice. Players: `view.relations` is their investigation board, `PlayerRelationsView` built by
`playerRelations(state, relations, userId)` (shared, also used for the GM's preview): only the cards revealed to them —
`label` = `playerLabel` or the card's name, `body` = `playerBody`, the image only with `revealImage`, status and GM
position — and only the links revealed to them **whose two cards they see** (`label` = `playerLabel`, else the GM label).
Never sent: GM notes, subtitle, tags, acts, refs, link notes, automatic links. Revealed cards sit at the party's
position when the party moved them. `party`: every pin, and the party links whose two ends this player sees;
`teamNotes`: the team's notes on the cards this player sees; `team`: the runners (`PlayerTeamNode`: name, portrait,
colour, the party's position or a row above the cards, `teamNodes`); `partyBoard`: whether they may edit it. A pinned
file shows from the player's own copy (`view.campaign.handouts` / `news`): hidden from them later, its pin stays with
its title and « This file is no longer in your Files ». Table displays get
no slice.

## Reveals (GM)

The card and link panels have a « Players » section: who sees it (a chip per player: click to reveal to / hide from
that player), « Reveal to all », « Hide from everyone », « Name players see » / « Label players see », « What players
know » (markdown), « Show the image to players ». Revealing a link whose cards are hidden from some of the targets asks
first (« This also reveals: … »). Revealed cards carry a dot (green: all, amber: some). The toolbar's « GM view /
Player view: <name> » select shows the board exactly as that player gets it, party pins included (read only). The
« Players can pin » toggle is `settings.partyBoard`.

## Investigation board (players)

Dossiers, between the team and the handouts, once at least one card is revealed (`InvestigationBoard` in
`PlayerBoard.tsx`): read-only React Flow board at the GM's positions, pan / pinch-zoom on phones, tap a card to read
what the runners know and its links. When the GM leaves the board open (`partyBoard`), players also « + Pin a lead »
(sticky-note cards in a colour, with a markdown note and the author's name), drag a card's knob onto another to draw a
dashed link, and move cards — all shared with the party; a pin or link opens a panel to edit or delete it (its
author only). A pin can get a card type (its icon and name replace the pen; « Lead » = none) and a status; a party link
a kind (its colour, still dashed; « Plain line » = amber), an arrow and « Reverse ». A revealed card's panel has
« Team notes » (markdown, any player, « last edited by »; the card shows « ✎ Team notes »). The toolbar also has a
search (names, pin notes, team notes: the others fade, Enter opens the first), « Tidy up » (`forceLayout` of the whole
board, saved as the party's layout with `relations/partyMove`, after a confirmation) and the legend (team links instead
of automatic links). **Runners** are round portraits in their colour (« The team »): the party moves them and links
cards to them; a runner's panel lists its links and, for the player's own runner, « Open my sheet ». **Files**:
« + Pin a file » (a list of the handouts and news this player received, searchable, « on the board » marks) and
« 📌 Pin to the board » under each open handout / news item in Files (`PinFileButton`, `pinFile()`: near the middle
of the board; « Already on the investigation board » when it is) put a handout or news item on the board as a pin
with its icon (✉ / 📰) or the handout's image; its panel shows the document (image, text; outlet and date for news).
The section shows as soon as a card is revealed or the party may pin. Cards revealed since the player's
last visit are highlighted and counted in the
« Dossiers » tab badge (`unreadBoard`, added by `unreadHandouts` in `campaign/common.tsx`; last visit in
`localStorage` `sr.relations.seen.<userId>`).

## Board UI

- Card: portrait (own image, else the ref's) or the kind icon (`icons.tsx` `<BoardIcon name />`: game-icons.net SVG
  paths, CC BY 3.0, credited in the README; viewBox cropped to the drawing so it fills the box, `currentColor` = the
  kind's colour; also leads, pinned handouts / news, the kind chips and the legend; a `<select>` can't draw SVG, so the
  kind pickers keep the text glyphs of `REL_NODE_KINDS`), name, subtitle, status flag (dead = struck through,
  gone / dead faded, unknown = dashed border), coloured left edge by kind.
- Links: straight between the card borders (custom edge `LinkEdge`), bent and fanned out when several links join the
  same two cards; colour and dash by kind, arrow when directed, label on the line.
- Drag the knob on the right of a card onto another card to link them (the whole target card is the drop zone while
  a link is drawn); the new link opens in the side panel. Click a card or a link to edit it in the side panel; the
  Delete key does nothing (deletes go through the panel, with a confirmation).
- « Add a card »: a free card (kind + name), or one from the campaign (characters, bestiary, maps, districts, city places, quests,
  threads, player handouts, news; those already on the board are greyed). New cards land at the first free spot near the centre of the view
  (`freeSpot`). Card positions are local while dragging and saved on drag stop.
- Ref cards have an « Open » button: sheet (`openSheet`), bestiary tab, map (`viewMapId` + map tab), Seattle tab,
  quest / thread / handout / news item (Campaign focus).

## Automatic links

`deriveLinks(src, cards, links)` (pure, tested) draws dotted links from data the GM already keeps, only between cards
on the board, never stored; `settings.autoLinks` (toolbar toggle « Automatic links ») turns them off.

| reason | between | kind if made real |
|---|---|---|
| `quest-npc` | a quest card and the cards of its NPCs (`quest.npcs`: template card, actor card, or an actor spawned from that template) | `other` |
| `quest-map` | a quest card → the cards of its maps (`quest.maps`) | `located-at` |
| `place-quest` | a quest card → the card of a city place set for it (`place.questIds`) | `located-at` |
| `place-map` | a city place card and the cards of its maps (`place.mapIds`) | `other` |
| `quest-thread` | a quest card and a thread card when the quest's title / summary / GM notes name the thread, or the thread's notes name the quest (≥ 4 letters, accent / case-insensitive) | `other` |
| `contact` | an actor or bestiary card → the cards named like one of its contacts (label « Contact (C{c} / L{l}) ») | `knows` |
| `news-about` | a news card and the actor cards of the runners it is about (`news.actorIds`, « In the news ») | `other` |
| `news-quest` | a news card → the card of its quest (`news.questId`, « Reports on ») | `other` |

A pair already joined by a stored link gets no automatic link, and each pair is drawn once. Clicking one opens its
panel: where it comes from and « Make it a real link » (stores it with that kind, label and direction, so it can be
edited, coloured and later revealed).

## Board in its own window

« ⧉ Own window » on the GM board's toolbar and on the investigation board's header (not on phones) opens the board
alone in a window (`?pane=connections` / `?pane=board`, registry `paneTabs`, `BoardPanes.tsx`; components in
`common.tsx`: `BoardWindowButton`, `BoardOutPlaceholder`, `BOARD_PANES`). The board fills the window; the page it came
from (Campaign › Connections, Files) shows a placeholder. In that window, opening a map, the bestiary or Seattle goes to
the table window; a quest, thread, handout or news item too (`campaignOpen { kind, id, nonce }` in the UI store, read by the Campaign page);
sheets open in the window itself. `showOnBoard()` sends its `relFocus` to the board's window when it is out
(`sendUI('connections', …)`) and brings it to the front.

## Show on board

`showOnBoard(ref)` / `<ShowOnBoardButton refTo={ref} />` (`client/modules/relations/common.tsx`), on the GM sheet
toolbar (actors), each quest's footer, each thread card and each map card: sets `relFocus` in the UI store and the
Campaign sub-tab to « board », goes to Campaign; the board then selects and centres the card standing for that ref, or
asks to add it (at a free spot of the view) when it is not on the board.

## Finding your way

Under the toolbar (`BoardTools.tsx`, state kept per browser in `localStorage` `sr.relations.filter` / `sr.relations.q`):

- **Search** (name, subtitle, tags; accent / case-insensitive, `cardMatches`): non-matching cards and their links fade;
  Enter selects and centres the first match.
- **Filters** hide cards (and their links): kind chips, « Hide dead / gone », act (`actIds`), tag. « Clear filters ».
- **Focus**: off / neighbours / 2 steps — with a card selected, the cards farther away (stored and automatic links,
  `neighbourhood`) fade.
- **Tidy up**: `forceLayout` on the cards shown (after a confirmation), saved with `relations/moveNodes` in batches
  of 200. Deterministic Fruchterman-Reingold: links pull, every pair pushes, a pull toward the centre keeps unlinked
  groups close, a start wider than √n × spacing is shrunk first, and a last pass pushes apart cards whose boxes still
  overlap. ~25 ms for 150 cards.
- **Legend**: card kinds and link kinds, as an overlay of the canvas.

React Flow's small attribution link stays visible (top right), as its authors ask of non-Pro users.

## Import and export

- **Export** (toolbar, `GET /api/relations/export`, GM): the board as JSON (`exportBoard`): cards with their `ref`
  (type, id **and name**), acts by id and title, positions, player texts; links. Reveal states and the party layer are
  not exported.
- **Import** (toolbar « Import… », `relations/import { board, dryRun? }`, GM): `importBoard` merges the file — a dry run
  first, the GM confirms the summary. Cards: by `id` if it exists on the board, else the card already standing for the
  same data, else a new card (keeping the file's id when free). `ref` may give an id or a name (`{ type?, name }`:
  actors — an NPC not spawned from a template first — then bestiary templates, maps, districts, quests, threads;
  accent / case-insensitive); unmatched refs become free cards named after it (reported). `acts` by title (exact, else
  the act starting with it). Links: by id, else same two cards and kind (a re-import updates instead of duplicating);
  `from` / `to` are file ids or board ids. **Reveals are never imported.** New cards without `x`/`y` land next to the
  cards they link to, then a force layout spreads them (only them). Report: `{ added, updated, linksAdded,
  linksUpdated, unresolved, skipped, ids }`.
- **Offline**: `node tools/relations-import.ts --state <data/tables/<id>/state.json> --file <board.json> [--dry-run]` —
  the same merge on the state file of a **stopped** server (a running one would overwrite it), after copying it to
  `state.json.relations-<date>.bak`, written atomically.

## GM assistant

Read tool `get_relations` (`focus` card id or name + `depth`, `full` for whole GM notes): compact cards (name, kind,
ref, status, tags, acts, who sees it, player name) and links. Propose tool `propose_relations` (`summary`, `nodes`,
`links` in the import format above; the model gives its own short ids): simulated, shown as a card « Relationship
board » with a summary of what is added, applied through `relations/import` when the GM clicks Apply; never reveals.
