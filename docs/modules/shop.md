# Shop

| | |
|---|---|
| server | `server/modules/40-shop.ts` (owner of `state.shop`) |
| rules | `client/modules/shop/rules.ts` (pure, shared with the server and the character creator) |
| client | `client/modules/shop/` (ShopPage, `avail.tsx`, `upgrades.ts`, `Customize.tsx` + `WeaponSlots.tsx`: weapon slots, `Garage.tsx`: [garage](garage.md), `Fence.tsx`: fencing, `Loot.tsx`: [loot pools](loot.md), `Deals.tsx`: GM deals on a cart, `Bundles.tsx`: bundles) |
| catalog | `data/catalog/*.json` built by `tools/build-catalog.ts` (`npm run build:catalog`) |
| tests | `node tools/test-shop.ts` (port 3250: mounts, capacity, slots, target-based prices, resale of parts, martial arts, availability tests, fencing, GM deals, bundles) |

Upgrades (accessories, armor / vehicle mods, lifestyle options, martial arts): [shop-upgrades.md](shop-upgrades.md).
Lifestyles: [lifestyles.md](lifestyles.md). SR5 rules (availability test, delivery, legality, sell rate):
[rules/availability-and-shop.md](../rules/availability-and-shop.md).

## State

`ShopState`, `ShopStore` / `ShopSettings`, `ShopOrder`, `OrderLine`, `AvailTest`, `ShopSpecial`, `ContactSheet` in
types.ts. Facts the types don't say:
- `street` (where runners shop by default) and `stores` (the table's shops), [below](#the-street-and-shops). Each has
  its own settings: `open`, `markup` (percent), `sellRate`
  (50: percent of price paid back), `maxAvail` (12), `allowRestricted`, `allowForbidden`, `approval:
  'never'|'restricted'|'always'` (when a purchase needs GM approval), `saleApproval: 'never'|'loot'|'always'` (when a
  resale needs the GM besides `approval: 'always'`: never, looted items only, always), `availTest:
  'required'|'helper'|'off'`, `availFree` (items with Availability ≤ availFree need no test), `categories` (which catalogs
  are on sale) — and its `specials` = GM-curated items / fixer deals (`{ id, name, category, cost, avail, stock, notes,
  stats?, catalogRef? }`) and `bundles` (several items sold together, [below](#bundles); players see the ones not
  hidden and meant for them).
- Table-wide: `fenceRating` (3: Professional Rating of the default fence buyer), orders, availability tests, fence deals,
  GM deals on carts, trades.
- `orders[].kind`: 'buy'|'sell'|'give'|'karma'|'fence'; `status`: 'pending'|'approved'|'denied'|'done'|'cancelled'; lines may
  carry `target`, `mount`, `subId`, `karma`, `techniqueIds`, `availTest`, `surcharge`; `flags` (e.g. `rent`), `gmNote`.
- `discounts` (max 300, used ones dropped first; players see their actors' only): GM deals on a runner's cart, below.
- `availTests` (max 300; players see their actors' only); `restored` (historic Chummer upgrades already restored, GM
  view only); `contactSearch` (player view only, below).

## The street and shops

Runners shop on **the street** unless they open a shop: `state.shop.street` (`id: 'street'`, name `'Street'`) —
unknown sources and their contacts, with its own settings (open, markup, rules, sections) and never deals, bundles,
tagline or visibility. **Shops** (`state.shop.stores`, max 30, possibly none) are places the GM sets up: a deals page
first (their main page), then only the catalog sections they sell.
- Older saves: one shop at the top of `state.shop` → the first shop, `{ id: 'cabana', name: 'Cabana', tagline }` (the
  seed deals of `data/seed/shop.json` go to the shop with id `cabana` while it exists); a save without a street gets
  one with Cabana's settings (the rules players had).
- `'shop/createStore' { name }` (GM) → `{ id }`: every section off (the shop sells its deals only until the GM opens
  sections) and `availTest: 'off'` (it has the stock); the other settings are the defaults.
- `'shop/updateSettings' { storeId?, … }` (GM; no id or `'street'` = the street): the settings, plus for a shop
  `name`, `tagline` (seed text is an English key, translated) and `forActorIds` (runners who see it; empty =
  everyone). `fenceRating` stays table-wide. UI: « All on » / « All off » for the sections.
- `'shop/removeStore' { storeId }` (GM): a shop and its deals go, with the open GM deals on them; never the street.
  Pending orders keep their `storeId` and are resolved as usual.
- Actions name where they shop (`storeId`: `buy`, `availTest`, `sell`, `fence`; GM `give`, `proposeTrade`): without one,
  the street. `storeOf()` refuses a shop not meant for the runner (« Shop not found »); a closed shop refuses players (the
  street: « No one is selling right now »). Deals belong to one shop (`addSpecial` without `storeId`: the first shop;
  refused on the street): a cart line `special:<id>` resolves in the shop of the order; `updateSpecial` /
  `removeSpecial` find a deal in any shop. Orders record `storeId`.
- Player view: the street, and only the shops meant for their runners, without `forActorIds` / `removedSeedIds`, deals
  filtered as before.
- UI: a selector « The street / shops » in the title (GM: always, with « + Shop », which selects the new shop and opens
  Settings; players: when they see a shop). The street shows the catalog (players: its open sections, martial arts);
  a shop shows its deals first, then its open sections (players; « Whole catalog » only when one is open), its deals
  tab and Settings (name, tagline, who sees it, remove). The selection is per browser tab (`common.tsx` `useStore` /
  `currentStore`); carts are per runner **and** place (the street keeps the older key, the actor id). Orders show
  where they were placed when the table has shops.

## Availability test

Pure rules `AVAIL_TEST_MODES / availTestable / needsAvailTest / availBaseHours / availOutcome / durationText /
matchAvailTests` in `client/modules/shop/rules.ts`, UI `client/modules/shop/avail.tsx`.
- `'shop/availTest' { actorId, item: cart line, useSpec?, explode?, modifier? }` (owner or GM) rolls through
  `performRoll` (log entry `roll.avail = { testId, value, legality, dice, hits, baseHours, tries }`, `roll.labelI18n`
  « Availability — {item} ») and stores the test. The outcome is always recomputed from the log entry's live `hits` /
  `glitch` / `critGlitch` (Edge « Seconde chance »); a glitch is kept on the test / order line (`glitch`).
- **Overpay** (`overpay`): breakdown « overpay +n », runner or contact roll; paid only when the item is bought: the
  claimed line gets `surcharge` per unit, included in the order total (unitCost / `paid` stay the item price, so resale
  ignores it), note « {item}: found in {delay} (overpay {cost}) »; the cart and the orders show « dont +{cost} ».
  `matchAvailTests` uses the cheapest search first.
- Players cannot search what `checkRules` forbids. Failures are not time-locked: the cart shows « nouvel essai après {2
  × base} en jeu » and `tries` counts attempts.
- **Buying** (players only): `required` refuses a line without an unused successful test of the same `ref` + target
  with tested Availability ≥ the line's (one test per line, `matchAvailTests`, same matching in the cart); `helper`
  only records the tests it finds. Claimed tests go on the order lines (`availTest`, note « {item} : trouvé en {delay}
  ») and become `used`; a denied / cancelled order gives them back (`open`). GM sales and gifts never need one.

### Contact search
`contactId` on `'shop/availTest'`: one of the runner's contacts makes the test instead. Stats come from an NPC actor,
else a bestiary template, whose name matches the contact's (accent/case-insensitive); a contact without one cannot
search (« contact sans fiche », the GM creates the NPC). The log entry (author = the runner, `actorId: null`,
`labelI18n` « Availability — {item} (via {contact}) », `avail.contact`) and the test (`contactId`, `contactName`;
order line `availTest.contact`) name the contact. Players get `view.shop.contactSearch = { [ownActorId]: [{ id, name,
connection, known, source?, cha?, negotiation?, pool?, defaulting?, social?, limit? }] }` (the bestiary stays hidden).
No fee or Availability cap: the GM adds a price by hand if wanted. Contact dossiers: [contacts-sins.md](contacts-sins.md).

## GM deals on a cart

`ShopDiscount` in types.ts: `{ id, ts, actorId, scope: 'cart'|'item', ref?, itemName?, kind: 'percent'|'amount', value,
label?, status: 'open'|'used', orderId? }`. Carts live in each browser (localStorage), so a deal is stored per **runner**,
not per cart: it applies to whatever that runner buys next.
- `'shop/addDiscount' { actorId, scope, ref? (scope 'item': catalog id or 'special:<id>'), kind, value (1-100 % or
  nuyen), label? }` (GM, max 20 open deals per runner) → `{ id }`; `'shop/removeDiscount' { id }` (GM; not while a
  pending order holds it).
- Pure rule `applyDiscounts(lines, deals)` in `client/modules/shop/rules.ts`, used by the cart preview and by
  `shop/buy`: item deals first (every line with their `ref`), then cart deals on what is left; deals stack one after
  the other; a % deal takes the rounded % of each line, a fixed one its nuyen from the lines in order, never below 0.
  The base is the item price × quantity: the overpay surcharge of an availability search is not discounted.
- **One-time**: `shop/buy` (player purchase or GM sale, not a gift) applies the runner's open deals; those that take
  something off become `used` with the order id, the order stores `discounts: [{ id, label?, amount }]` and a net
  `total`; a deal whose item is not in the cart stays open. A denied / cancelled order gives its deals back (`open`,
  like the availability tests). The buyer gets the note « Deal « {label} »: −{cost} ».
- UI (`Deals.tsx`, under the cart lines): the runner sees each open deal, what it saves on the current cart, the
  struck-through line prices and a « Deals −x » row in the total. The GM opens the cart of the selected runner and adds
  a deal: % or ¥, value, « Whole cart » or one item of that cart (the GM's own cart for that runner: put the item in it
  first), optional label; ✕ withdraws one.

## Bundles

`ShopBundle` in types.ts: `{ id, name, notes?, items: [{ ref, qty, rating?, grade?, name }], price: { kind:
'fixed'|'percent', value }, stock: number|null, hidden?, forActorIds? }` (#174). A fixed price is the bundle's price in
nuyen; a percent one (1-99) comes off the sum of the items' current prices in its shop (markup included). Each bundle
belongs to one shop (`stores[].bundles`; a shop removed takes its bundles; a new shop starts without any).
- `'shop/saveBundle' { storeId?, bundle }` (GM): creates (no `id`; in `storeId`, default the first shop; never the
  street) or replaces one (in its shop) → `{ id }`. 2 to 30 items, catalog ids or
  `special:<id>`; no upgrades (they need a target item) or lifestyles. `stock: null` = unlimited.
- `'shop/removeBundle' { id }` (GM).
- `'shop/buyBundle' { actorId, bundleId, account? }` (owner or GM) → `{ status, orderId, total }`: in the bundle's shop
  (meant for the runner, open), one click, no availability test (the GM chose what goes in it); GM approval as for a cart
  (that shop's `approval`: 'always', or 'restricted' with a restricted / forbidden item), else done at once. Stock and Essence are checked. Each line's `unitCost` is scaled by
  bundle price / sum (resale value). The order is a `buy` with `bundle: <name>`, `bundleId`; the stock goes down by one
  at once (a pending order holds it; a denied / cancelled one gives it back).
- UI: bundle cards at the top of the selected shop's deals section (contents, struck sum, price, stock, account, Buy; GM: ✎ / ✕). The
  GM makes one from a shop's cart (« Save as a bundle… », not on the street: name, quantities, % off or fixed price, stock, hidden), which
  empties the cart; it goes to the selected shop.

## Orders, selling, events

- Buying adds the item to the actor (weapons → `actor.weapons`, armor → `actor.armor`, cyber/bio → `actor.augmentations`
  (and reduces ESS), vehicles → `actor.vehicles`, everything else → `actor.gear`) and deducts nuyen, appends
  `actor.history` and a `kind:'shop'` log entry.
- Accounts ([contacts-sins.md](contacts-sins.md#bank-accounts)): `shop/buy`, `shop/sell`, `shop/payLifestyle` and
  `shop/move` take an optional `account` (a SIN id or `'cash'`, default account when absent). A buy / sell order stores
  it (`ShopOrder.account`); if that SIN burned before the GM approves, `applyOrder` pays from the default account, adds
  a note to the purchase line and the flag `sinBurned`. Funds are per account (`server/lib/wallet.ts checkPayment`):
  `'cash'` spends what the certified credsticks hold, a SIN the rest; `'cash'` payments and proceeds move the sticks'
  balances, and a loaded stick cannot be sold or fenced ([trade.md](trade.md)).
- `'shop/cancel'` (owner or GM) cancels a pending order. Transient event `'shop:resolved'` `{ orderId, status, note }`
  is sent to the actor's owners when the GM approves/denies.
- `'shop/requestExpense' { actorId, amount, reason, account? }` (owner or GM): spend nuyen on something no shop sells (a
  bribe, a cab, a fixer's fee). Order `kind: 'expense'`, `items: []`, `reason` (≤ 200 characters), `total` 1 to 100 M ¥.
  A player's request waits for the GM (`shop/resolve`: approve, with the amount adjustable, or deny); meanwhile it is
  **held**: `checkFunds` counts pending expenses on the same account, so it cannot be spent twice (« … ({held} held for
  pending expenses) »). Asked by the GM: paid at once. Approved: nuyen off the account (credsticks for cash), history
  « Expense: {reason} », shop log. UI: « Spend nuyen » form at the top of the Orders tab; the shop header shows
  « −X held » while expenses wait.
- **GM trades** (`shop.trades`, `ShopTrade`; client `Trades.tsx`): `'shop/proposeTrade' { actorId, give: cart lines,
  take: [{ list, itemId, qty }], nuyen, label?, note? }` (GM) → `{ id }`. `give` is priced like a cart (`resolveLines`),
  `take` checked like a resale (weapons, armor, augmentations, gear with a quantity, vehicles; no implant weapon or
  unarmed attack; not an item already for sale or in another open offer — `itemBusy`). `nuyen` > 0: the runner pays,
  < 0: the runner is paid, 0: a straight swap. 10 open offers per runner, 100 kept. `'shop/answerTrade' { tradeId,
  accept, account? }` (the runner's owner): declined, or accepted at once — everything is checked first (items still
  there, stock, Essence, funds), then the items leave, the new ones arrive (`deliverLines`, paid =
  their unit cost), nuyen move, history « Trade: … », and an order `kind: 'trade'` (`items` received, `taken` handed
  over, `total` = nuyen paid, negative when received) joins the history. `'shop/cancelTrade' { tradeId }` (GM)
  withdraws an open offer. Players see their runners' offers only. UI: the GM's cart has « Propose a trade… » (the cart
  = what the runner gets; tick the runner's items, set the amount and its direction); open offers sit at the top of the
  Orders tab (runner: Accept / Decline with the account; GM: Withdraw), counted in the tab's badge.
- Selling: gear can only be sold up to its current `qty` (≥ 1); implant weapons (`augId`) are not sellable (sell the
  augmentation). Hot loot (`item.loot.hot`) cannot be resold by players (« only a fence will take it »); a resale of a
  looted item carries `lootFrom` / `hot` on its line and the flag `loot`. An item already in a pending resale / fence
  order or an open fence deal cannot be sold again.
- Actions: `shop/buy|availTest|give|sell|removeUpgrade|setAccessory|resolve|cancel|martialArt|updateSettings|addSpecial|
  updateSpecial|removeSpecial|addDiscount|removeDiscount|payLifestyle|chooseHome|clearOrders|setBook`, fencing `shop/fence|fenceSearch|
  fenceHaggle|fenceWalk|fenceAccept|fenceCancel|fenceBuyer` (below).

## Fencing

Rules with book and page: [rules/availability-and-shop.md](../rules/availability-and-shop.md#fencing-sr5-p-418-419).
UI: shop tab « Fence » (`Fence.tsx`), reached from « Fence… » on an inventory line; the GM reviews in « Orders ».

`shop.fences: FenceDeal[]` (max 200, finished deals dropped first; players see their own actors' deals):
`{ id, ts, actorId, userId, method: 'fence'|'contact'|'madeMan'|'pawn'|'barter', items: FenceItem[], value, status,
contactId?, contactName?, loyalty?, search?, haggle?, buyerName?, buyerRating?, buyers, pct?, offer?, orderId?, flags? }`.
`FenceItem` = `{ list, itemId, name, qty, value (unit, 100 %, installed parts included), avail, legality, hot?, standard?,
lootFrom? }`. Availability comes from the item's catalog entry, else its own `avail` text (custom loot); an item with
neither is not « standard goods ».

Status: `searching` → `found` → `offer` (fence); `offer` at once for the other methods; → `pending` (order) → `done` /
`denied`; `cancelled`; `failed` (critical glitch on the search).

| action | who | payload |
|---|---|---|
| `shop/fence` | owner / GM | `{ actorId, items: [{ list, itemId, qty? }] (≤ 20), method, contactId? (contact, barter) }` → `{ dealId, status, pct, offer }` |
| `shop/fenceSearch` | owner / GM | `{ dealId, useSpec?, explode?, modifier? }`: one interval of the extended test (`performRoll` Etiquette, log `roll.fence = { dealId, step: 'search', interval, helpDice, helpHits }`) |
| `shop/fenceHaggle` | owner / GM | same payload, once `found`: Negotiation vs the buyer (`roll.fence.step = 'haggle'`, buyer dice / hits / name) |
| `shop/fenceWalk` | owner / GM | `{ dealId }`: turn the offer down, back to `searching` with a new buyer (`buyers + 1`) |
| `shop/fenceAccept` | owner / GM | `{ dealId, account?, barter? (the service asked, required for a barter) }` → a pending order `kind: 'fence'` |
| `shop/fenceCancel` | owner / GM | `{ dealId }` (cancels its pending order) |
| `shop/fenceBuyer` | GM | `{ dealId, name? (NPC actor / bestiary template), rating? }` before the haggle |

- Live hits: the search and haggle rolls are read back from their log entries (Edge « Second Chance »), like the
  availability tests.
- Fence order (`ShopOrder.kind 'fence'`, `fenceId`, `barter?`): lines `{ list, itemId, name, qty, unitCost (offer per
  unit), hot?, lootFrom? }`, flags from the deal plus `hot`, `hotSin` (hot goods paid into a SIN account), `price`
  (barter). **Every fence order waits for the GM**, whatever `saleApproval` says: the review card shows the items, their
  origin, the rolls (`FenceSummary`) and the computed price; the GM approves (optionally at another price, 0 for a
  barter paid with the service), refuses (the deal becomes `denied`, the items stay) or adds a note (glitch
  consequences). On approval the items leave the inventory (`removeSoldLine`, shared with `shop/sell`) and the money
  goes to the chosen account; history « Fenced: {items} » / « Bartered: {items} ».

## Catalog files

Generated, `data/catalog/<name>.json`, loaded with `useCatalog(name)` client-side and read from disk server-side for
price validation: `weapons`, `armor`, `gear`, `cyberware`, `bioware`, `vehicles`, `qualities`, `spells`, `powers`,
`programs`, `lifestyles`, and the upgrade catalogs `accessories`, `armormods`, `vehiclemods`, `lifestylequalities`,
`martialarts` ([shop-upgrades.md](shop-upgrades.md#catalogs)). Each item (`CatalogItem`): `{ id, name, nameFr?,
category, cost: number|null, costFormula?: string, avail: '8R', availValue: 8, legality: ''|'R'|'F', availRelative?:
true (upgrade catalogs: Chummer « +2R », added to the target's availability — `avail` keeps the « + »), rating?: { min,
max }, essence?: number|string, source, page, stats: {...type-specific}, effects? }` (effects:
[modifiers.md](modifiers.md#catalog-effects)).
