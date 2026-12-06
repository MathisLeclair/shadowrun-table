# Campaign, handouts, news & docs

| | |
|---|---|
| server | `server/modules/70-campaign.ts` (owner of `state.campaign`); docs routes in `server/index.ts` |
| client | `client/modules/campaign/` (CampaignPage (GM), NewsView (GM), DossiersPage (players)) |
| shared | `shared/news.ts` (news styles, default outlets, Public Awareness levels) |
| tests | `node tools/test-campaign.ts` (port 3913), `node tools/test-news.ts` (port 3920) |

## State

Types `Campaign`, `Quest`, `CampaignSession`, `CampaignThread`, `Handout`, `NewsItem`, `PlayerCampaignView`.
```js
campaign: {
  acts: [{ id, title, summary }],
  quests: [{ id, actId, title, status: 'upcoming'|'active'|'done'|'skipped', summary, phases: [{ id, title, text, done }], npcs: [templateId|actorId], maps: [mapId], rewards, gmNotes, doc?: 'file.md' }],  // places set for a quest: state.city.places[].questIds (city.md « Places »)
  sessions: [{ id, number, title, date?, plan: md, recap: md, played: bool, doc?: 'session-3-plan.md' }],
  threads: [{ id, label, state: 'open'|'resolved'|'dormant'|'dead', notes }],
  handouts: [{ id, title, body: md, image?, revealedTo: 'all'|[userId], ts }],
  news: [NewsItem],          // in-world news feed, ≤ 300 (see below)
  playerRecap: md,           // « L'histoire jusqu'ici » shown to players
  notes: md,                 // GM scratchpad
}
```
Players receive only the `handouts` and `news` revealed to them and `playerRecap`. The « Dossiers » badge counts unread
handouts and news (`handoutReadKey` / `newsReadKey` read sets in localStorage, `handoutsReadAt` in the UI store), plus the
new cards of the investigation board ([relations.md](relations.md#investigation-board-players)).

Quests can be exported to and imported from quest pack files, and ready-made runs imported from the built-in
library: [quest-packs.md](quest-packs.md).

`state.campaign` is the **active storyline's** campaign: a table can hold several (Project Lazarus, then a run from a
quest pack…), the others stored whole and swapped in by `campaign/switchStoryline`: [storylines.md](storylines.md).

## Campaign docs

Campaign markdown docs (the table's docs folder: `data/tables/<id>/docs/`; the legacy table reads `../Shadowrun/`
instead when that folder exists, which is only on the GM's PC: it is not in git) are served GM-only at `GET /api/docs`
and `GET /api/docs/:name` (use `api()`). Foundry journals land in `docs/foundry/` ([foundry.md](foundry.md)). The GM
assistant reads them too ([assistant.md](assistant.md)). Updating them on the VPS: [deploy.md](../deploy.md).

## Actions

Acts `campaign/addAct|updateAct|deleteAct|setCurrentAct`; quests `campaign/addQuest|updateQuest|deleteQuest|moveQuest|
setQuestStatus`, phases `campaign/togglePhase|addPhase|updatePhase|deletePhase|movePhase`; `campaign/addSession|
updateSession|deleteSession`; `campaign/addThread|updateThread|deleteThread|moveThread`; handouts `campaign/addHandout|
updateHandout|deleteHandout|revealHandout|hideHandout`; news `campaign/addNews|updateNews|deleteNews|revealNews|hideNews`
(below); `campaign/updateNotes`, `campaign/updatePlayerRecap`. Handouts and news share the `reveal()` / `hide()` helpers
(`45-matrix.ts` calls the `campaign/revealHandout` handler directly for Matrix Search files).

## News feed

After a run the GM publishes in-world news items: a trid newscast, a shadow BBS rumour, a corp press release or a
tabloid screamsheet. They are created hidden and revealed like handouts.

`NewsItem` = `{ id, headline (≤ 160, not empty), body (markdown ≤ 20 000, '' = headline only), style: 'trid'|'bbs'|
'corp'|'tabloid', outlet (≤ 60, '' = the style's default), district ('' or a `state.city.districts` id), questId,
sessionId ('' or existing), day (downtime calendar, 0-100 000; defaults to `state.training.daysElapsed`), dateLabel
(in-world date text ≤ 40), actorIds (PCs only, ≤ 12), revealedTo, ts, revealedAt?, gmNotes }`. Players get
`PlayerNewsItem` (revealed only, without `gmNotes`, `questId`, `sessionId`, with `toAll`).

`shared/news.ts`: `NEWS_STYLES`, `NEWS_STYLE_DEFS` (labels, made-up default outlets « Sound Trid 9 », « The Undernet
Board », « Corporate Wire », « Seattle Screamsheet »; the GM renames an outlet per item), `defaultOutlet`, `outletOf`,
`awarenessLevel(pa)` and `outletKnowsName(style, pa)`.

| action (GM) | payload | notes |
|---|---|---|
| `campaign/addNews` | `{ headline, body?, style?, outlet?, district?, questId?, sessionId?, day?, dateLabel?, actorIds?, gmNotes? }` → id | hidden (`revealedTo: []`); refuses « Too many news items (300) » |
| `campaign/updateNews` | `{ newsId, patch }` | same fields and checks |
| `campaign/deleteNews` | `{ newsId }` | |
| `campaign/revealNews` | `{ newsId, to: 'all' \| [userId] }` → `{ notified }` | log line, `sfx notify` and event `campaign/news { id, headline }` to the new readers |
| `campaign/hideNews` | `{ newsId, userId? }` | one player, or everyone |

**Public Awareness** (SR5 p. 368-369): the editor shows each runner's PA and level (0-3 unheard of outside the
shadows, 4-6 known to people who watch the shadows, 7-9 known to journalists and law enforcement, 10+ household
name), warns softly when a trid / corp item names a runner below PA 7 (a bbs from PA 4, street name only; tabloids
print anyone), and offers a « +1 Public Awareness » checkbox per runner applied on reveal (`actor/update`). Nothing
is automatic.

UI: GM sub-tab « News » (`NewsView.tsx`): list (hidden items dimmed), editor (headline, markdown body, style, outlet,
district / quest / session, day, date, runners), reveal / hide, player preview, « Draft with the assistant » (sets the
UI-store key `assistantPrompt`, which the Assistant dock prefills once; the assistant tool is `propose_news`,
[assistant.md](assistant.md)). The badge counts hidden items linked to an active quest. Players: « Newsfeed » in
Dossiers (`dos-news-*`, newest first, toast on `campaign/news`), and the ticker of the « Seattle » tab
([city.md](city.md#news-ticker)). `NewsCard` (`campaign/common.tsx`) draws one item; the per-style look is CSS only
(`campaign.css`): trid = red LIVE bug, condensed uppercase headline, lower-third strip; bbs = green-on-black
monospace, `>>` prefix, outlet as the poster's handle; corp = white card, logo initials, « For immediate release »;
tabloid = yellow screamer bar, oversized exclamation headline. News content is written by the GM: not translated.

## Campaign facts (for content)

Seattle 2080, SR5. PCs: **Anthony Von Schloss** (street samurai / blades, player Anthony H.), **Jane** (face / social
adept / sniper, player Baptiste), **Bricks** (decker, ex-Knight Errant spider, player Sploadie). Ank'Lay (ork brawler)
retired. Full sheets in `../Shadowrun/campaign-recap.md`; plot in `campaign-outline.md`, `act1-loose-ends.md`, session
plans. Antagonist: AG Chemie via shell company Hollow Pine Holdings (Dorian Ashe), Project Lazarus. Fixer: Perrine
Cabana.
