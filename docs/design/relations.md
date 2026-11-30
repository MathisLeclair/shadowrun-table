# Relationship board — design (issue #112)

Status: **planned**. Each section ends with the sub-issue that builds it (list at the end). When a part lands, its
facts move to `docs/modules/relations.md` and this page keeps only what is still to do.

Goal: the GM sees the campaign as a web — NPCs, runners, corporations, gangs, places, projects and plot threads, and
who is linked to whom — on a board they can pan, zoom and rearrange, next to the rest of the campaign tools. Players
get their own « investigation board » that fills up as the GM reveals what they have found out. Decisions taken with
the GM (2026-11-30):

- the GM board is a new sub-tab of **Campaign** (« Connections », FR « Liens »); the player board is a section of
  **Dossiers** (no change to the core-owned tab registry);
- **player reveals are in scope** (reveal nodes and links like handouts, with a player-facing text), and players can
  pin their own guesses on a party board;
- drawing uses **React Flow** (`@xyflow/react`, MIT, pinned `12.12.1`: pan/zoom/drag, edges, minimap, touch);
- the Lazarus board content is **not committed**: it is written into the live table on the VPS over SSH (backup
  first, confirmed with the GM before touching it).

## What exists today

Links between campaign data exist, but only as lists: a quest has `npcs` (template or actor ids) and `maps`; PCs have
`contacts` (name, connection, loyalty, notes) matched to NPC actors or bestiary templates by name
(`shared/contacts.ts`, `contactSheet`); plot threads (`campaign.threads`) are free text; homes are pinned on the
Seattle map (`LifestylePlace`, district ids from `state.city.districts`). Corporations, gangs and projects (AG Chemie,
Hollow Pine Holdings, Project Lazarus) exist only in the campaign docs and the GM's head.

## Architecture

| part | file | role |
|---|---|---|
| server | `server/modules/74-relations.ts` | owner of `state.relations`; actions `relations/*`; player `filter` |
| shared | `shared/relations.ts` | pure: kinds and link kinds (labels, colours), validation limits, derived links, neighbourhood, force layout, player view builder |
| client | `client/modules/relations/` | `RelationsBoard` (GM, React Flow), `NodePanel`, `LinkPanel`, `AddNodeModal`, `PlayerBoard` (Dossiers), `relations.css` (classes `rel-…`) |
| i18n | `client/i18n/fr/relations.json` | French |
| tests | `tools/test-relations.ts` | ports 3700-3709 (free) |

Same contract as the other modules: synchronous handlers that mutate `ctx.state`, every payload validated (lengths,
ids, enums), GM-only actions by default, party actions `role: 'any'`; log entries `kind: 'campaign'` with `i18n` on
reveals only (edits are silent).

### State (`state.relations`)

```ts
type RelNodeKind = 'person' | 'org' | 'place' | 'thing' | 'event' | 'quest' | 'thread';
type RelStatus = 'active' | 'dead' | 'gone' | 'unknown';   // gone = destroyed, left town, burned…
type RelLinkKind = 'ally' | 'hostile' | 'works-for' | 'member-of' | 'business' | 'personal' | 'knows'
  | 'located-at' | 'owns' | 'secret' | 'other';

interface RelationsState {
  nodes: { [id: string]: RelNode };
  links: { [id: string]: RelLink };
  /** The players' investigation board (#117). */
  party: { nodes: { [id: string]: PartyNode }; links: { [id: string]: PartyLink }; positions: { [nodeId: string]: { x: number; y: number } } };
  settings: { autoLinks: boolean; partyBoard: boolean };
}
interface RelNode {
  id: string; kind: RelNodeKind;
  /** Existing data this node stands for; label/portrait come from it when not overridden. */
  ref?: { type: 'actor' | 'template' | 'map' | 'district' | 'quest' | 'thread'; id: string };
  label: string;          // ≤ 80 ('' = the ref's name)
  subtitle: string;       // ≤ 80 (« Fixer », « Corpo AG Chemie »)
  body: string;           // GM notes, markdown ≤ 20 000
  image: string;          // URL returned by the server ('' = ref portrait)
  status: RelStatus; tags: string[];  // ≤ 12 × 30
  actIds: string[];       // acts it belongs to (filter)
  x: number; y: number;   // GM layout
  /** Player side (#116). */
  revealedTo: 'all' | UserId[]; revealedAt?: Timestamp;
  playerLabel: string;    // what players call it ('' = label): « Mr. Johnson » vs « Dorian Ashe »
  playerBody: string;     // what players know, markdown ≤ 5000
  revealImage: boolean;
  ts: Timestamp;
}
interface RelLink {
  id: string; from: string; to: string; kind: RelLinkKind;
  label: string;          // ≤ 80 ('' = the kind's label)
  directed: boolean; notes: string;  // GM, markdown ≤ 5000
  revealedTo: 'all' | UserId[]; revealedAt?: Timestamp; playerLabel: string;
  ts: Timestamp;
}
```

Limits: 600 nodes, 2000 links, 300 party nodes, 1000 party links per table.

### Who sees what

GM: everything (`view.relations` = full state). Players: `view.relations` is rebuilt by `filter` — only nodes revealed
to them (with `playerLabel`, `playerBody`, the image only when `revealImage`), only links revealed to them **whose two
ends they can see**, never `body`, `notes`, `ref` ids, `actIds` or `tags`. The party board goes to every player and
the GM.

## GM board — *#113*

- Module `74-relations.ts`, `state.relations`, types in `shared/types.ts`, `shared/relations.ts` (kinds, link kinds
  with label + colour + default direction, validation).
- Actions: `relations/addNode`, `updateNode`, `deleteNode` (drops its links), `moveNodes` (batch `[{ id, x, y }]` ≤ 200,
  sent on drag stop, never per frame), `addLink`, `updateLink`, `deleteLink`.
- Campaign sub-tab « Connections »: React Flow canvas (pan, zoom, fit view, minimap, controls), custom node card
  (portrait or kind icon, label, subtitle, status: dead = struck through and greyed), edges coloured by link kind, an
  arrow when directed, the label on the edge.
- Add a node: free (person, org, place, thing, event) or **from campaign data** — picker over NPC/PC actors, bestiary
  templates, maps, districts, quests, threads (already-placed ones greyed out). A ref node shows the live name and
  portrait of what it points to; a deleted target leaves the node with its last label and a « missing » badge.
- Draw a link by dragging from a node handle to another node; then the link panel (kind, label, direction, notes).
- Side panel for the selected node / link: edit fields (`TextInput`, commits on blur), markdown body, delete
  (`confirmAction`), buttons « Open sheet » / « Open map » / « Open quest » for ref nodes.
- Layout saved per node; new nodes land at the centre of the viewport.

## Automatic links and navigation — *#114*

- Derived links, computed on the client from data the GM already keeps (`deriveLinks()` in `shared/relations.ts`,
  never stored), drawn dashed, only between nodes on the board: quest ↔ its NPCs and maps, PC → contact (contact name
  matched to an NPC node like `contactSheet` does), quest ↔ thread when the thread label is mentioned in the quest.
  `settings.autoLinks` toggles them.
- « Make it a real link » on a derived link: creates a stored link (to label it or reveal it), and the derived one
  is no longer drawn twice.
- « Show on board » from the NPC sheet, a quest, a thread and a map: switches to Connections, selects and centres the
  node (or offers to add it).

## Finding your way in a big board — *#115*

- Search box (label, subtitle, tags) that centres on the match.
- Filters: node kinds, status (hide dead / gone), act, tag; « focus » mode = the selected node and its neighbours at
  depth 1 or 2, the rest faded.
- « Tidy up »: force layout (`forceLayout()` in `shared/relations.ts`, pure and deterministic, tested in Node) for the
  selected nodes or all, saved through `moveNodes`.
- Colour legend of link kinds; groups = org nodes with « member-of » links (no nested canvas).

## Player reveals — *#116*

- `relations/reveal { nodeIds, linkIds, to: 'all' | UserId[] }` and `relations/hide`: revealing a link reveals its
  hidden ends with it (the GM confirms in the UI first, listing them).
- GM board: reveal state on each card (eye icon: hidden / some players / all), « player view » preview toggle that
  draws the board as a chosen player sees it.
- Dossiers gets an « Investigation board » section: read-only React Flow board (pan, zoom, tap a card for its
  `playerBody`), positions from the GM layout; works at phone width (touch pan/zoom).
- Unread: new reveals raise the Dossiers badge (`relationsReadAt` in the UI store, like handouts) and post one log line
  per reveal batch (« The board was updated: 2 new leads »).

## Party board — *#117*

- Players can add their own nodes (free text: label, note, colour) and links (label) on the investigation board, move
  any card there (party layout `party.positions`, shared by the party), and delete their own pins. Actions
  `relations/party*` (`role: 'any'`), limits above. The GM sees the party board (read-only toggle on their board) to
  know what the players suspect.
- `settings.partyBoard` lets the GM turn it off (the board stays read-only).

## Import, export and the GM assistant — *#118*

- `GET /api/relations/export` (GM): the board as JSON. `relations/import` (GM): merge by id; nodes may give
  `ref: { type, name }` instead of an id, resolved by name against actors / templates / maps / districts / quests /
  threads, unresolved ones kept as free nodes (reported back).
- `tools/relations-import.ts --state <state.json> --file <board.json>`: the same merge on a stopped table's state file
  (writes a backup next to it). This is how the Lazarus board reaches the live table.
- GM assistant: read tool `get_relations` (board summary, filtered by node or act) and `propose_relations` (nodes and
  links to add or edit, applied through `relations/import` after the GM validates, never revealed).

## Lazarus board — *#119*

Content from the campaign docs (`campaign-outline`, `campaign-recap`, `bible-mj-project-lazarus`, act files, session
plans): runners, Perrine Cabana and the other contacts, AG Chemie → Hollow Pine Holdings → Dorian Ashe → Project
Lazarus, gangs, places (safehouses, labs, the runners' homes), open threads; statuses and acts from the session recaps
(what actually happened at the table wins). Nothing revealed to players: the GM reveals as the story goes. Written as
a board JSON outside git, applied to the live table with `tools/relations-import.ts` over SSH after a backup, with the
GM's go-ahead at that time.

## Sub-issues

| # | issue | depends on |
|---|---|---|
| #113 | GM board: module, state, React Flow canvas, nodes and links | — |
| #114 | automatic links and « Show on board » | #113 |
| #115 | search, filters, focus, tidy-up layout | #113 |
| #116 | player reveals and the Dossiers investigation board | #113 |
| #117 | party board: players' own pins | #116 |
| #118 | import / export, offline import tool, GM assistant tools | #113 |
| #119 | Project Lazarus board on the live table | #118 |
