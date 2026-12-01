# Trade: credsticks, wire transfers, items between characters

Server `server/modules/42-trade.ts` (`state.trade`), payments `server/lib/wallet.ts`, pure rules
`shared/credsticks.ts`, UI `client/modules/sheet/trade.tsx` + `trade.css`. Test: `node tools/test-trade.ts` (port 3277).
Accounts and statements: [contacts-sins.md](contacts-sins.md#bank-accounts).

## Certified credsticks (SR5 p. 442)

- A credstick is a gear item `isCredstick` recognizes: the catalog ids of `CREDSTICK_TIERS` (Standard 5,000¥, Silver
  20,000¥, Gold 100,000¥, Platinum 500,000¥, Ebony 1,000,000¥: catalog `stats.capacity`), else « Certified Credstick »
  / « Créditube certifié » in its name (the metal gives the capacity; never a « Credstick Reader »).
- `gear[].credit` = the nuyen loaded on it. **It is part of `actor.nuyen`** (the runner's total; Chummer keeps one
  value): `cashOnSticks(actor)` = what the sticks hold, `bankFunds(actor)` = the total minus that. Only
  `server/lib/wallet.ts` and 42-trade write `credit` (`sanitizeItem` drops it from item patches, GM included).
- What an account can spend (`fundsOf`): a SIN → the bank funds; `'cash'` → the sticks, plus the **loose cash** of a
  runner without a live SIN (`looseCash`: no bank, so money not on a stick is cash — older sheets, imports, NPCs,
  SINless runners keep paying as before).
- `clampSticks(actor)`: the sticks never hold more than the total (a GM nuyen edit, a Chummer re-import lowering it):
  the excess is taken off, smallest balances first. Run by `10-characters` `getActor`, boot and `actor/update`.

### Paying and getting paid in credsticks

Every payment path checks the chosen account first (`checkPayment`: « Not enough on your credsticks » for a runner
with a SIN, « Insufficient funds » otherwise), changes `actor.nuyen` and writes its history line as before, then calls
`settleCash(actor, delta, account)`, which only acts for `'cash'`:
- a debit is taken off loose cash first, then the sticks (`planCashDebit` / `planDebit`: the smallest balance that
  covers it alone, else drained smallest first);
- a credit is loaded onto the runner's sticks (fullest first, then empty ones, each to its capacity,
  `planCredit`); what does not fit comes on **new certified sticks** (`newCredstick`: the smallest model that holds it,
  « Sur soi », source SR5 p. 442) — Mr. Johnson pays with a stick.

Paths: `shop/buy` (and GM approval), `shop/sell`, fencing, `shop/payLifestyle`, `shop/move`, training fees and refunds,
`actor/adjust` (GM rewards « in credsticks »), loot hand-outs (nuyen « to cash »), `trade/wire` from credsticks.
Selling or fencing a loaded stick is refused (« unload it first »); the GM removing one (`actor/removeItem`) takes its
balance off the total (« Credstick removed » line). Loot: an NPC's nuyen line leaves out what its sticks hold; a looted
stick brings its balance (« Loaded credsticks from {pool} » line) and takes it off the NPC.

### Load / unload

`trade/loadStick { actorId, itemId, amount, account? }` (owner / GM; the stick within reach: carried or in a bag) →
`{ itemId, credit, capacity }`. `amount > 0` loads from a SIN (bank funds), `< 0` unloads into one; capacity enforced.
A runner with a live SIN must name a SIN (`'cash'` refused); without one, the money comes from / goes to loose cash
(no history line then). A stack (`qty > 1`) gives one stick (new item, qty 1) that is loaded. History: two `internal`
lines that net 0 — the SIN statement (« Loaded {amount} onto {item} ») and the credstick receipt (« Loaded from
{account} ») — skipped by the Chummer export (`addExpenses`).

UI: a credstick row of the Inventory tab shows « balance / capacity » and a « ¥ » button (load / unload dialog: amount,
« Max », SIN picker). The « Credsticks » card of the Contacts & SIN tab shows « {amount} on {n} credsticks · bank
{amount} » (`StickSummary`).

## Wire transfers

`trade/wire { fromActorId, toActorId, amount, account?, memo? }` (owner of the sender / GM) → `{ account }`: from any of
the sender's accounts (`'cash'` = through a credstick reader: taken off the sticks), checked with `checkPayment`, to the
receiver's default account if it is a SIN, else their first live SIN; a receiver without one is refused (« hand over a
credstick instead »). Immediate (receiving money needs no consent). History « Transfer to / from {name}[: memo] » on both
statements; log « {from} wires {amount} to {to} » (owners of both + GM); `cash` sfx for the receiver.
UI: « Send nuyen » on the Credsticks card (recipients: the PCs; the GM also sees NPCs).

## Offers between characters

`state.trade.offers: TradeOffer[]` (max 100): `{ id, ts, fromActorId, toActorId, userId, items: TradeItem[], note? }`,
`TradeItem = { list: 'weapons'|'armor'|'gear', itemId, qty, name (BiName), credit?, contents? }` (name, balance and
bag contents as offered: display only). Nothing moves until the receiver accepts.

- `trade/offer { fromActorId, toActorId, items: [{ list, itemId, qty? }], note? }` (owner / GM) → offer id. Each item
  within the giver's reach (`requireReach`), `qty` ≤ the stack, never an implant weapon, a natural attack, a vehicle
  mount or unarmed; an item is in one pending offer at a time; ≤ 20 items. Log + `notify` sfx for the receiver.
- `trade/accept { offerId, containerId? }` (owner of the receiver / GM): everything is checked again (still there, enough
  units, within reach) before anything moves. Each item is copied with a new id into the receiver's list, at
  `containerId` (one of theirs) or « Sur soi »; not ready / worn / active, `chummerGuid` dropped, a focus unbonded
  (SR5 p. 318). Part of a stack splits it. A **bag** (gear with a linked container) brings its container (`bag_<new id>`)
  and everything in it, bags in bags too. The giver's Matrix device is reset if it left (as in 41-loot). The **balance
  of the credsticks** that moved leaves the giver's total and joins the receiver's (« Credsticks handed to / received
  from » lines on `'cash'`). Other offers naming an item that left are dropped (`pruneOffers`, also at boot).
- `trade/decline { offerId }` (receiver / GM), `trade/cancel { offerId }` (giver / GM).
- Filter: players see the offers made by or to their characters.

UI: « Give to another character… » at the end of an inventory row's « Move to… » menu (dialog: recipient, quantity for
a stack, note; warns that a stick's balance / a bag's contents go along). Pending offers sit at the top of the
Inventory tab: incoming ones with « Put it in » (container), Accept and Decline; outgoing ones with « Cancel offer ».
