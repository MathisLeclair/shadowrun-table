# Storylines

| | |
|---|---|
| server | `server/lib/storylines.ts` (state helpers, views), `server/modules/70-campaign.ts` (actions, init, filters) |
| client | `client/modules/campaign/StorylinesView.tsx` (Campaign « Storylines » tab, title switcher), `DossiersPage.tsx` (« Earlier storylines ») |
| tests | `node tools/test-storylines.ts` (port 3714) |

A table can play several campaigns one after the other with the same runners: Project Lazarus, then a run from a quest
pack, then another. Each is a **storyline**. One is played at a time.

## What belongs to a storyline, what to the table

| Storyline | Table |
|---|---|
| `state.campaign`: acts, quests, sessions, plot threads, handouts, news, player recap, GM notes, current act | characters (karma, gear, contacts, history), bestiary, maps, shop, Seattle and homes, notes, combat, the log |
| `state.relations`: the relationship board and the players' investigation board | |

## State

```js
storylines: {
  activeId: 'sl-main',
  list: [{ id, title, summary: md, status: 'ongoing'|'finished', createdAt }],   // the GM's order
  stored: { [id]: { campaign: Campaign, relations: RelationsState } },          // every storyline but the active one
  seededId: 'sl-main' | null,                                                     // the storyline the content pack's seed refreshes
}
```

The active storyline **is** `state.campaign` + `state.relations`. Every module (campaign, quest packs, relations, city,
assistant, displays…) keeps working on them unchanged. The other storylines wait whole in `stored`. Switching
(`swapStoryline`) puts the current campaign and board away and brings the other's back, then normalizes them.

- **First start:** `ensureStorylines` (campaign init) turns the campaign a table already has into the first storyline
  (`sl-main`), titled after `config.campaignName` or the table's name. Nothing moves.
- **Seed:** the content pack's campaign seed (`data/seed/campaign*.json`) only refreshes `seededId`'s campaign, stored or
  not. A new storyline never gets the Lazarus quests. Deleting the seeded storyline sets `seededId` to null: the seed
  is not applied anymore.
- **Links into a stored storyline** stay valid: `allQuestIds(state)` (city places' quests) counts the quests of every
  storyline.
- **Size:** `viewSource` (server/index.ts) never clones `stored` into the views. The GM gets `gmStorylinesView` (the list
  with counts of acts, quests, sessions, handouts). A player gets `playerStorylinesView`: the active title, and for each
  other storyline what was revealed to them (handouts, news, the player recap), so the clues of a finished storyline
  stay in their files without mixing with the new one's.

## Actions (GM)

| Action | Payload | |
|---|---|---|
| `campaign/addStoryline` | `{ title, summary?, activate? }` → id | empty campaign; the board keeps the GM's settings (auto links, party board); `activate` plays it at once |
| `campaign/updateStoryline` | `{ storylineId, patch: { title?, summary?, status? } }` | |
| `campaign/switchStoryline` | `{ storylineId }` | logs « Storyline: {title} » |
| `campaign/moveStoryline` | `{ storylineId, dir: -1\|1 }` | |
| `campaign/deleteStoryline` | `{ storylineId }` | not the active one; deletes its campaign and board |

At most 30 storylines; titles ≤ 80, summaries ≤ 2 000.

**Quest packs:** `questpack/import` and `questpack/importLibrary` take `storyline: true`. A new storyline named after the
pack is created and played, then the pack is imported into it with its own acts (`ImportSummary.storylineId`). The
import dialog offers « The storyline being played » or « A new storyline “{title}”, played at once ».

## Client

- **Campaign → Storylines:** create (« Create » / « Create and play »), rename, summary, status (ongoing / finished),
  reorder, « Play this storyline », delete (confirmed, not the active one).
- **Title switcher** next to « Campaign » once there are two storylines.
- **Players, Files:** « Earlier storylines », one folded section per storyline that left them something: handouts and
  news (shown as read), and its « The story so far ».
