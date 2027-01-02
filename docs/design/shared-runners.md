# Shared runners: plan

One runner played on several tables of the same server. Each table keeps **its own copy** of the character (its GM
runs it as today); the copies are **linked** and the player or a GM syncs them when they choose, with a diff to review.

What exists today: [runner files](../modules/characters.md#runner-files) (PR 144). A runner keeps one `runnerId` at every
table, and a file exported from one table can update the runner at another (a player's update waits for the GM). Two
things are missing: the update **replaces** the sheet (only history and run stamps are merged, the dialog warns about
what it undoes), and somebody has to carry the file by hand. This plan adds the merge, then a direct link between tables
of one server. Runner files stay, for tables on other servers.

## Decisions

Made with the user (2027-01-02):
- **Separate copies + sync**, not one live sheet. Copies may drift between syncs.
- **Every part of the sheet can sync**, lifestyles, contacts, SINs and reputation included.
- **Who syncs**: the player who owns the copy and the GM of that copy's table.
- **Same server only.** Tables on other servers keep using runner files.

## Model: a hub and its copies

Like git with one remote. The server keeps, for each shared runner, a **hub**: the latest published version of the
sheet. Each table copy remembers the hub version it last synced with (its **base**).

- **Push** (copy → hub): a three-way merge of base, copy and hub; the result becomes the new hub version.
- **Pull** (hub → copy): the same merge the other way; the result replaces the copy's sheet.
- Sync = pull then push. If only one side changed, it is a fast-forward with nothing to decide.
- Hub versions are kept (last 20), so a bad sync can be undone.

Stored server-wide, beside the table registry:

```
<runtime>/runners/<runnerId>/hub.json        { version, sheet, updatedAt, updatedBy: { tableId, userName } }
<runtime>/runners/<runnerId>/versions/<n>.json
<runtime>/runners/index.json                 { [runnerId]: { name, copies: [{ tableId, actorId, baseVersion, lastSync }] } }
```

On the table side the actor already has `runnerId`. The base sheet is read from the hub's version files (no copy in the
table state), so a version still used as a base is never pruned. `runnerSync` holds only a summary (karma, item names):
enough to count changes, not to merge.

## Merge rules

`shared/runner-merge.ts` `mergeRunner(base, local, incoming, picks)` → `{ actor, conflicts, unresolved, taken }`.

- **One side changed**: that change is taken. **Both made the same change**: nothing to settle. **Both changed it
  differently**: a conflict, named by its path (`contacts.<id>.loyalty`); `picks` chooses a side.
- **Lists** are matched by id, down to one field of one item (accessories, mods and lifestyle options too). Removed on
  one side and untouched on the other: removed. Removed on one side and changed on the other: conflict. Lists without
  ids (licences, programs) count as one value.
- **Karma, total karma, nuyen, reputation** are additive: `base + (local − base) + (incoming − base)`.
- **History and run stamps**: every entry once, by id.
- **No base** (never synced): every difference is a conflict, and items on one side only are all kept.
- Nothing is saved while `unresolved` > 0.

Left to the caller (step 2), because the merge knows no game rule:
- Run `normalizeActor` and the lifestyle settling after a merge: two tables may each have set a primary lifestyle, and
  the derived `monthlyCost` may show up as a conflict when both changed the same lifestyle (recompute it, don't ask).
- References to removed items (`bankPrimary`, containers, `matrix.gearId`).
- Nuyen may end below 0 when both tables spent the same money: show it.
- The same skill raised to the same rating at both tables is one raise paid twice: show it.

## Never synced (per table)

`LOCAL_KEYS` and `LOCAL_PATHS` of the merge: damage, current Edge, afflictions, running effects, doses taken, treatment,
training, GM notes, hidden / retired, pinned rolls, Foundry link, sustained spells, and the table map of a home. Tokens,
combat and shop orders are not on the sheet. Portraits and other uploads are copied into the receiving table's uploads,
and their URLs rewritten before the merge (else they would look changed).

## Bringing a runner to another table

1. On table A, the owner (or A's GM) clicks **Share this runner** on the sheet: the runner gets a hub (version 1) and a
   short **link code** (valid 24 h).
2. On table B, a logged-in player clicks **Bring a runner** and enters the code. B's GM gets a request and approves it
   (the GM of B decides who plays at B).
3. The copy is created on B from the hub, assigned to that player, with the same `runnerId` and hub version 1 as its base.

No server-wide accounts are needed: the code is the proof that you hold the runner on A.

## Sheet UI

- Linked runners show a badge on the sheet: « Linked · 2 tables » and « Changes on another table » when the hub moved
  past the base, « Local changes » when the copy differs from its base.
- **Sync** opens the dialog: per section, what changed here and there; conflicts with a side picker; a summary of
  karma and nuyen earned on each table.
- **Unlink** turns the copy back into a plain actor (the other copies keep the hub).
- Admin page: list of shared runners and their tables; deleting or archiving a table unlinks its copies.

## Steps

| step | what | state |
|---|---|---|
| 1 | the merge: `shared/runner-merge.ts`, `tools/test-runner-merge.ts` | done |
| 2 | server: hub store, share code, bring request + GM approval (reuse `runnerRequests`), sync / undo / unlink, upload copying | |
| 3 | client: sheet badge, Bring a runner, sync dialog, i18n | |
| 4 | admin list, table deletion / archival, docs | |

One pull request per step. The feature is usable after 3.
