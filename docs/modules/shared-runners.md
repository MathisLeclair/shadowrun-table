# Shared runners

One runner at several tables of the same server: each table has its own copy, and the copies sync on demand. Plan and
decisions: [design/shared-runners.md](../design/shared-runners.md).

## On screen

- **Sheet** (owner and GM): « Play at another table » gives a link code. Once linked, the bar shows the other tables,
  « Changes at another table » or « Changes to send », and Sync, Undo the last sync, Link code, Unlink. « Update from a
  runner file » goes away.
- **Bring a runner**: on « My sheet » for a player (the request waits there, and can be withdrawn), on the Characters
  page for the GM, who picks the player. The GM approves players' requests on the Characters page.
- **Sync window**: conflicts first, one choice each (or all at once), then what comes and what goes, and the karma and
  nuyen after. It warns when both tables spent the same money, and when both raised the same rating (one raise, paid
  twice: the GM may refund it). It refreshes when either side changes meanwhile.

## Code

- `client/modules/sheet/shared-runner.tsx`: all of the above (French in `client/i18n/fr/sheet.json`). Its windows are
  drawn on the page itself, else the dock covers them on « My sheet ».

- `server/modules/11-shared-runners.ts`: the actions. `server/lib/runner-hub.ts`: the hub's files, link codes, images.
- `shared/runner-merge.ts`: the three-way merge ([rules](../design/shared-runners.md#merge-rules)).
- Tests: `node tools/test-shared-runners.ts` (port 3295), `node tools/test-runner-merge.ts`.

## Data

- `actor.runnerLink { version }`: this sheet is a linked copy, last synced with that hub version (0: never).
- `state.sharedRequests`: runners players want to bring, waiting for the GM.
- `view.sharedRunners[actorId] { version, latest, tables, canUndo }`: the GM's for every linked runner, a player's for
  their own. `version < latest`: another table synced something since.
- `<runtime>/runners/`: `index.json` (versions, copies, codes) and a folder per runner (`versions/`, `files/`,
  `undo-<table>.json`). Server-wide: a table never reads another table's state. **Table zips and backups do not hold it**:
  back up the whole runtime folder.

## Actions

| action | who | what |
|---|---|---|
| `shared/share { actorId }` | owner, GM | `{ code, until }`: a link code, 24 h, works once. The first one creates the hub |
| `shared/bring { code, userId? }` | anyone | GM: `{ actorId }` at once. Player: `{ requestId }`, the GM approves |
| `shared/bringResolve { requestId, approve }` | GM | creates the copy and gives it to the player |
| `shared/bringCancel { requestId }` | its player, GM | withdraws the request |
| `shared/preview { actorId, picks? }` | owner, GM | `SharedSyncPreview`: what comes, what goes, conflicts, ratings raised twice, karma and nuyen after |
| `shared/sync { actorId, version, picks }` | owner, GM | merges the hub into the copy, then publishes the result. `version`: the previewed one |
| `shared/undo { actorId }` | owner, GM | takes back this table's last sync. What happened here since stays |
| `shared/unlink { actorId }` | owner, GM | a plain character again. The last copy deletes the hub |

A player's sync needs no approval (the GM approved the runner when it came): the GM gets a log line with what it brought.

## Good to know

- **Undo** works until the next sync of that copy, and not once another table has taken what it published.
- **Images** are `hub-file:<sha256>` in the hub, so the same portrait never looks changed from one table to the other.
- **No common version** (`noBase`): the runner came earlier as a runner file, or the table was restored from a backup.
  Every difference is then a conflict, so nothing is counted twice.
- **Runner files** are refused as an update of a linked runner (its gains would count twice at the next sync).
- **Bound spirits** come along when the runner is brought, then belong to each table. The stored `.chum5` file does not
  travel (runner files carry it).
- Off on the demo table, and never run by the assistant's previews.
