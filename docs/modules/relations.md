# Relationship board (« Connections »)

| | |
|---|---|
| server | `server/modules/74-relations.ts` (owner of `state.relations`) |
| shared | `shared/relations.ts` (node kinds, link kinds, statuses, limits, `refInfo`, `nodeName`, `freeSpot`, `deriveLinks`, `neighbourhood`, `forceLayout`, `cardMatches`) |
| client | `client/modules/relations/` (`RelationsBoard`, `RelPanels`, `AddNodeModal`, `BoardTools` (filters, legend), `common.tsx`, `relations.css`, classes `rel-…`); French `client/i18n/fr/relations.json` |
| tests | `node tools/test-relations.ts` (port 3700, `SR_TEST_PORT` to override; 3700-3709 reserved) |

The campaign as a web: cards for people, organisations, places, things, events, quests and plot threads, and the
links between them, on a board the GM pans, zooms and rearranges. GM sub-tab **Campaign → Connections**. Drawn with
React Flow (`@xyflow/react`, pinned 12.12.1). Still to build (player reveals, party board, import/export): [design/relations.md](../design/relations.md).

## State

Types `RelationsState`, `RelNode`, `RelLink`, `RelRef` (`shared/types.ts`).
```js
relations: {
  nodes: { [id]: { id, kind: 'person'|'org'|'place'|'thing'|'event'|'quest'|'thread',
    ref?: { type: 'actor'|'template'|'map'|'district'|'quest'|'thread', id }, refName?,   // last known name of the ref
    label (≤80, '' = the ref's name), subtitle (≤80), body (GM markdown ≤20 000), image ('' = the ref's portrait),
    status: 'active'|'unknown'|'gone'|'dead', tags (≤12 × 30), actIds, x, y, ts } },
  links: { [id]: { id, from, to, kind: 'knows'|'ally'|'hostile'|'works-for'|'member-of'|'business'|'personal'|'owns'|'located-at'|'secret'|'other',
    label (≤80, '' = the kind's label), directed, notes (GM markdown ≤5000), ts } },
  settings: { autoLinks: true },
}
```
Limits (`REL_LIMITS`): 600 cards, 2000 links, 200 moves per `moveNodes`, coordinates clamped to ±100 000.

A **ref card** stands for existing data: the board shows the live name and portrait of the actor, bestiary template,
map, Seattle district, quest or thread (`refInfo`). A label on the card overrides the name. When the target is deleted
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

Every text is trimmed and cut to its limit, unknown enums are ignored, images must be `/uploads/…`, `/assets/…` or
`http(s)://` URLs (as handout images). Edits are silent (no log line).

## Who sees what

GM: the whole slice. Players: no `relations` slice at all (`filter` deletes it) until player reveals (#116).

## Board UI

- Card: portrait (own image, else the ref's) or the kind icon, name, subtitle, status flag (dead = struck through,
  gone / dead faded, unknown = dashed border), coloured left edge by kind.
- Links: straight between the card borders (custom edge `LinkEdge`), bent and fanned out when several links join the
  same two cards; colour and dash by kind, arrow when directed, label on the line.
- Drag the knob on the right of a card onto another card to link them (the whole target card is the drop zone while
  a link is drawn); the new link opens in the side panel. Click a card or a link to edit it in the side panel; the
  Delete key does nothing (deletes go through the panel, with a confirmation).
- « Add a card »: a free card (kind + name), or one from the campaign (characters, bestiary, maps, districts, quests,
  threads; those already on the board are greyed). New cards land at the first free spot near the centre of the view
  (`freeSpot`). Card positions are local while dragging and saved on drag stop.
- Ref cards have an « Open » button: sheet (`openSheet`), bestiary tab, map (`viewMapId` + map tab), Seattle tab,
  quest / thread (Campaign focus).

## Automatic links

`deriveLinks(src, cards, links)` (pure, tested) draws dotted links from data the GM already keeps, only between cards
on the board, never stored; `settings.autoLinks` (toolbar toggle « Automatic links ») turns them off.

| reason | between | kind if made real |
|---|---|---|
| `quest-npc` | a quest card and the cards of its NPCs (`quest.npcs`: template card, actor card, or an actor spawned from that template) | `other` |
| `quest-map` | a quest card → the cards of its maps (`quest.maps`) | `located-at` |
| `quest-thread` | a quest card and a thread card when the quest's title / summary / GM notes name the thread, or the thread's notes name the quest (≥ 4 letters, accent / case-insensitive) | `other` |
| `contact` | an actor or bestiary card → the cards named like one of its contacts (label « Contact (C{c} / L{l}) ») | `knows` |

A pair already joined by a stored link gets no automatic link, and each pair is drawn once. Clicking one opens its
panel: where it comes from and « Make it a real link » (stores it with that kind, label and direction, so it can be
edited, coloured and later revealed).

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
