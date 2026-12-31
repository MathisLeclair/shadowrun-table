# Garage (vehicle customization)

| | |
|---|---|
| tab | Shop › « Garage » (`client/modules/shop/Garage.tsx`; players: their characters, GM: every PC) |
| builder, picture | `GarageMount.tsx` (weapon mount), `GaragePicture.tsx` (3D model or drawing, labels, paint) |
| logic | `garage-plan.ts` (plans, simulated vehicle, slot gauges, parts and weapons offered), `shared/garage.ts` (books, systems, what each part does and how hard it is to fit) |
| server | `server/modules/40-shop.ts` (orders, `shop/setBook`), `server/lib/books/vehicle-books.ts` |
| tests | `node tools/test-garage.ts` (port 3298) |

Pick a vehicle, plan parts system by system, see them on the vehicle and in its stats, then send the work order to the cart.
Nothing is bought here: the plan becomes ordinary cart lines, so prices, availability tests, approval and delivery are the
shop's ([shop.md](shop.md), [shop-upgrades.md](shop-upgrades.md)). Rules: [rules/vehicles.md](../rules/vehicles.md#weapon-mounts-sr5-p-461-462).

## Books

`game.shop.booksOn` (computed for each view, never stored) lists what the table uses besides the core book:

| Book | Adds |
|---|---|
| `R5` Rigger 5.0 | slots per system, 5 more systems, the vehicle and drone mounts with their options, ammo bins |
| `RG` Run & Gun | its weapons in the mount builder |
| `SS` Stolen Souls | its parts (they take no slots) |

- On when the book is in the rulebook library and this table may read it; a demo table has no library, so core only.
- `shop/setBook { book, on: true | false | null }` (GM): the table's own choice, kept in `shop.books`; `null` = as the library.
- A book the GM switched **off** is also refused to players in the rest of the shop (its vehicle mods). A book that is merely
  absent hides its parts from the garage only.
- `R5` decides the rule that limits weapon mounts: slots when on, Body ÷ 3 when off. `vehicleModFit(…, { r5 })`; `undefined`
  (character creation) applies both.

## The plan

- `PlanLine { uid, ref, rating?, mount?, place?, gun?, change? }`, one list per runner and vehicle, in localStorage (`sr.shop.garage`)
  like the carts: it survives tab switches and reloads, and no one else sees it.
- `fitAll` applies the cart lines aimed at this vehicle, then the plan, to a clone of it through `upgradePreview` (the cart's
  own check). That clone gives the stats, the gauges, the picture and the reason a line does not fit. `tryPart` tests one more.
- `cartLines` turns a planned part into cart lines. A mount with a weapon to buy gives two: the weapon, and the mount whose
  `gun` is the weapon's catalog id. `gun` can also be the id of a weapon the runner has. The server mounts it at delivery
  (`armMount`), as far as possible: a weapon sold meanwhile leaves the mount empty.
- `CartLine.uid` keeps identical parts on separate lines; it is not sent.
- `CartLine.mount` of a new weapon mount is its options (`mountCode`: `concealed.turret.bins2`), `place` its place on the 3D model.

## Changing a fitted part

« Change » in the work order (or a click on the mount in the picture) opens a fitted mount in the builder: size, options, ammo
bins, weapon. Parts with a rating are changed with their − / + in the list of their system. The line is a normal one plus
`change: <mod id>`; `ref` is what the part becomes (for a mount, the catalog item of its size).

- `changePart` (`rules.ts`, used by the preview, the order and the delivery) tries the new version on the vehicle without the old
  one, so slots, Body ÷ 3 and exclusions are the usual ones. `putChange` replaces the mod: same id, same place, same position.
- Price: new list price − old one, as Chummer5a does (« Edit Weapon Mount »); never below 0, nothing is given back. The part's value
  (`cost`, `paid`: resale) goes up by what was paid, or down with a cheaper version. Availability: the whole new mount's, none
  when parts only come off.
- The weapon stays on the mount. If it does not fit the new size, another one must be picked; the old one goes back to the
  runner's hands.
- A core mount at a Rigger 5.0 table opens as its closest equivalent (`editable`: standard or heavy, 90°).
- Mounts a vehicle came with can be changed (they stay `included`; only the slots added count). Not a model's special mounts
  (`only`), nor other included parts.
- Work: only what differs, and what comes out takes half its hits (Rigger 5.0 p. 151).

## Picture

With a 3D look ([vehicle-packs.md](vehicle-packs.md)) the real model, not turning, with the planned mounts on it: labels follow
it (`VehicleScene.onDraw` + `where()`), the free places are buttons, and the paint swatches use `vehicle/paint`. Without one, a
drawing from above (car, bike or drone). Parts are shown by zone (`PARTS[name].zone`), not modelled.

## Adding a part

The catalog comes from Chummer (`npm run build:catalog`). `PARTS` in `shared/garage.ts` adds, by English name, the sentence shown
under it, its Extended Test (hits, tools) and its zone. A part without an entry shows its computed effect on the stats.
