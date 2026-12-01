# Loot

Loot that the **GM hands out**, starting from what an NPC actually carries (issue #105). Selling it is fencing, in the
shop: [shop.md « Fencing »](shop.md#fencing), rules in [rules/availability-and-shop.md](../rules/availability-and-shop.md#fencing-sr5-p-418-419).

Server `server/modules/41-loot.ts` (owner of `state.loot`); catalog items are built by `catalogLootItems()` of
`40-shop.ts` (the purchase path, without price). UI `client/modules/shop/Loot.tsx` (shop tab « Loot »),
`client/modules/shop/loot-open.ts` (`openLoot(actorIds)`, used by the map, the initiative dock and the sheet). Types in
`shared/types.ts` (« Loot »). Test: `node tools/test-loot.ts` (port 3480).

## The table moment

A player says « I'm looting *that* guy ». The GM right-clicks the NPC's token (several selected tokens: « Loot the
bodies… »), or uses « Loot… » on its initiative line or in its sheet's GM bar: a pool opens in the shop's « Loot » tab,
filled with what the NPC carries. The GM removes or adds lines, then gives the pool (or chosen lines) to the runner who
searched, or puts it on the party table for the players to claim.

## State

`state.loot.pools: LootPool[]` (max 60, 200 lines each):
`{ id, ts, name, sourceActorIds, note? (GM only), lines, shared? }`. A line (`LootLine`):
`{ id, kind: 'item' | 'nuyen', list?: 'weapons' | 'armor' | 'gear' | 'vehicles', item? (a snapshot of the item), qty,
hot?, from (NPC or pool name), sourceActorId?, sourceItemId?, claim?: { actorId, userId, ts } }`.

- Opening from an NPC (`loot/open { actorIds }`) lists its weapons (with the ammo left in them), armor, gear (spare
  clips, commlink, credsticks…) and nuyen (minus what its credsticks hold: a looted stick brings its balance,
  [trade.md](trade.md)). Implants, implant weapons, natural attacks and vehicle-mounted weapons are
  left out (the GM adds a custom item if the table goes there); vehicles are added by hand. The snapshot drops the
  item's location, readiness and links to the NPC. The NPCs' « Loot » text (`npc.loot`) becomes the pool's GM note.
- An NPC's item sits in one pool at a time: opening the same body again lists only what no other pool holds.
- Handed-out items get fresh ids and `item.loot = { from, ts, poolId, hot? }` (`LootOrigin`), shown on the sheet and in
  the shop (« taken from Nettoyeur AG Chemie 2 »).
- What is handed out leaves its NPC (the item, part of a stack, or the nuyen); the NPC gets `npc.looted` (time of the
  last hand-out; the sheet's button reads « Loot… (searched) »).
- Players see shared pools only, without the GM note (`filter`).

## Actions

| action | who | payload |
|---|---|---|
| `loot/open` | GM | `{ actorIds?: NPC ids, name? }` → `{ poolId, lines }`; no actor = an empty pool (stash, safe, trunk), named « Stash » in the table language |
| `loot/update` | GM | `{ poolId, name?, note?, shared? }` — unsharing drops the claims |
| `loot/addLine` | GM | `{ poolId, hot?, ref, qty?, rating?, grade? }` (catalog: weapons, armor, gear, vehicles, programs — not implants, upgrades or lifestyles), `{ custom: { name, list, category?, value?, avail?, qty? } }` (value → `paid`, read as its listed value; `avail` like « 8R »), `{ nuyen }`, or `{ actorIds }` (more bodies) |
| `loot/updateLine` | GM | `{ poolId, lineId, qty?, hot?, name? }` — an NPC's stack can only shrink; `name` for added lines only |
| `loot/removeLine` | GM | `{ poolId, lineId }` (stays on the NPC) |
| `loot/discard` | GM | `{ poolId }` (nothing leaves the NPCs) |
| `loot/give` | GM | `{ poolId, actorId, lineIds? (default all), qtys?: { lineId: n } (part of a stack), containerId? (one of the runner's containers), account? (nuyen: a SIN id or 'cash') }` → `{ given, closed }` |
| `loot/claim` | player / GM | `{ poolId, lineId, actorId \| null }` — shared pools only, own runners only; another runner's claim cannot be taken over (the GM can) |
| `loot/confirm` | GM | `{ poolId }` — every claimed line goes to its claimant (nuyen to their default account) |

A pool with nothing left is dropped. Each hand-out writes one `actor.history` line « Loot from {pool}: {items} » (with
the nuyen and the account) and a `kind:'shop'` log line for the runner's owners and the GM.

## Not done (yet)

- The run stamp of the current run is not written on the looted items (`loot.run`): the GM notes it on the stamp.
- No hand-out to several runners in one action besides confirming the claims.
