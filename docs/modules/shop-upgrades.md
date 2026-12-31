# Shop: upgrades, lifestyles, martial arts

Buying things that are installed on something the character already owns. Schema of the nested lists:
[characters.md](characters.md#nested-items-accessories-mods-options-techniques). Server `server/modules/40-shop.ts`,
rules `client/modules/shop/rules.ts`, client preview `client/modules/shop/upgrades.ts` (`upgradePreview`; the server
stays the authority). Tests: `node tools/test-shop.ts` (port 3250), `node tools/test-lifestyle.ts` (ports 3251-3252).

Shop-installed sub-items also carry `paid` (price paid; resale value = `paid`, else `cost`; included parts are worth 0
and never sold alone), accessories `extraMount` (mount points they add, e.g. slide mount), armor mods `bonus` (`{
fire|cold|electricity|acid|falling|toxin|pathogen|radiation: n }` evaluated at the rating), vehicle mods `effects` (`{
handling, speed, accel, armor, body, sensor, pilot, seats }` evaluated at the rating; never applied to the stored
vehicle stats).

## Catalogs

`tools/build-catalog.ts`; id = Chummer GUID, `nameFr` from `lang/fr-fr_data.xml`, same price/avail fields as the other
catalogs. Formulas may use the TARGET's values (`rules.ts quote(item, { vars })`, `evalFormula` accepts extra
variables, `div`, `mod`): `WeaponCost`, `ArmorCost` + `Capacity`, `VehicleCost` + `Body Speed Handling Acceleration
Pilot Sensor Seats Armor`; `stats.targetCost: true` flags them.
- `accessories` (weapons.xml `<accessories>`): `stats { mount: ['Top','Under'] ([] = no mount needed), extraMount?,
  accuracy?, rc?, rcGroup?, conceal?, smartgun? (with a smartlink: Accuracy +2, wireless +1 / +2 dice — [modifiers](modifiers.md#helpers)), requires?/forbids?: {
  names?, namesContains?, categories?, categoriesContains?, types? } }` (any listed value matches; `*Contains` = Chummer
  `operation="contains"`, e.g. Shock Pad « Rifles », drone mods « Drones »; only name / category / type are read: a
  required OR group that also tests conceal / ammo / useskill / NOT… is dropped — it passes — and unknown forbidden
  conditions never forbid). Weapons gain `stats.mounts` (`<accessorymounts>`) and `stats.included: [{ id?, name }]`
  (accessories delivered with the weapon).
- `armormods` (armor.xml `<mods>`, « Custom Liners » kept as « Armor Liners (Rating N) »): `stats { capacity: n |
  formula (Rating, Capacity), armor?, bonus? }`. Armors keep `stats.capacity`.
- `vehiclemods` (vehicles.xml `<mods>`): `stats { slots: n | formula, ratingVar?: 'Body'|'Seats'|'qty' (max rating from
  the vehicle), bonus?, bonusOff? (off-road Handling / Speed), sets? (stats it replaces: « Pilot becomes N »), multiple?
  (can be fitted several times), twice? (at most twice the model's stat), maxBody?, excludes?: [ids], requires?/forbids? (same shape as accessories) }`. Vehicles gain `stats.modSlots` (drones: extra
  slots, one pool = Body + modSlots) and `stats.slotBonus { Powertrain|Protection|Weapons|Body|Electromagnetic|Cosmetic:
  n }` (`<xxxmodslots>`: other vehicles have one pool per category = Body + slotBonus[category], R5). The weapon
  mounts are added to this file (`stats.mount { size }`: core, Rigger 5.0 vehicles and drones; Manual Operation:
  `stats.manualMount`; Ammo Bin: `stats.ammoBin`), and the core vehicles sold
  with mounts have `stats.mounts / weapons / autosofts` ([vehicles.md](vehicles.md#weapon-mounts)).
- `lifestylequalities` (lifestyles.xml `<qualities>`: SR5 + Run Faster Garage, Workshop, DocWagon, Extra Secure…):
  `cost` (¥/month, may be < 0), `stats { multiplier? (%; baseOnly: Chummer <multiplierbaseonly>, % of the base only),
  lp, allowed?: [base lifestyles], multiple?, selectText?, comforts?, security?, neighborhood?, forbids?: [option names]
  / requiresOneOf?: [option names] (<forbidden>/<required> <oneof><lifestylequality>), requiresLifestyle?: [bases] }`.
  `lifestyles` gain `stats { lp, points: { comforts|neighborhood|security: [min, max] }, pointCost? }`.
- `martialarts` (martialarts.xml, karma): `stats { karma, techniqueKarma: 5, techniques: [{ id, name, nameFr?, source,
  page }] }` (not in SHOP_FILES).
- `cyberware`: `stats.capacity` (« 15 » / « Rating * 4 » = a host's capacity, « [2] » / « [Rating] » = capacity a
  subsystem uses, « [-Rating] » gives some back) and `stats.allowGear { categories?, names? }` (Chummer `<allowgear>`,
  « Custom » dropped: the deck in a cyberdeck implant, a commlink in a commlink implant, drugs in an auto-injector…);
  `gear` `stats.implant` (`implantOnlyGear`): a deck that only exists inside the Cyberdeck implant (Evo Sublime, Kill
  Code p. 62; Chummer `<requireparent />` on a cyberdeck), refused alone by the shop and the creator;
  `subsystems` (`<allowsubsystems>` categories), `requireParent` (`<requireparent />`, kept since #224), `parent {
  names?, contains?, categories?, optional? }` (`<required><parentdetails>`; `optional`: `<NONE />`, also without a host), `includes [{ id, name, rating? }]` (`<subsystems>`),
  `addToParentCapacity`, `addToParentEssence`, `customizes: 'STR'|'AGI'` (customization: rating 4 – 10 / 7,
  « MinRating » = 4); « +N » availability → `availRelative`. See « Implants » below.
- `data/catalog/coverage.md` = items per source book, Chummer XML vs catalog, with the dropped entries and why
  (regenerated by the build).
- Every entry has `source` + `page` (📖 chips). Model-specific vehicle mods have no page in Chummer (« ? »: Enviroseal,
  Smart Tires…): the build gives them the page of the vehicle that ships them. Only 3 Chummer entries keep no page
  (Essence Hole / Antihole, HK MP75: « 0 » in Chummer).

## Rules (`client/modules/shop/rules.ts`)

`UPGRADE_FILES` (file → `{ list, sub }`), `STORE_SECTIONS` (= `SECTIONS` + `UPGRADE_SECTIONS` « Accessoires d’armes »,
« Modifications d’armure », « Modifications de véhicule », « Arts martiaux »; `SECTIONS`, used by the character
creator, gains only the lifestyle options in « Train de vie »), `weaponMounts / freeMounts / accessoryFit / accessoryMoves / weaponSlots` (mount
points of the weapon — own `mounts`, else the catalog's (none when the catalog entry has no `<accessorymounts>`: bows,
holdouts…), else standard ones for ranged weapons without catalog entry — minus mounts taken by non-included
accessories; requires/forbids; no duplicate), `upgradeAvail(q, item, targetQuote)` (relative availability,
[rules](../rules/availability-and-shop.md#legality-and-limits)), `armorCapacity / armorModFit` (capacity =
`armor.capacity` › catalog › rating; Σ mod capacity ≤ capacity), `vehicleVars / vehicleSlotPool / vehicleSlots(vehicle,
cat, pool) / vehicleSlotsUsed(vehicle, pool) / vehicleModFit` (`vehicle.slots` overrides; drones and vehicles without
catalog entry: one pool 'all' = Body + modSlots; other vehicles: the mod's category pool `VEHICLE_SLOT_CATEGORIES` =
Body + slotBonus[category]; « All », « Model-Specific » and drone-attribute categories take no pool → not limited),
`installMount / mountQuote / manualChoices` (weapon mounts: Body ÷ 3 without Rigger 5.0, slots with it, both at
character creation, several per vehicle), `optionsQuote` (price and availability of a mount's options), `binChoices`,
`vehicleModStats` (effects stored on the mod),
`vehicleModEffects`, `upgradeFields(file, entry, parent, { rating, parentCat, parentValue })` (sheet editor),
`lowersRent(q)`, `MARTIAL_KARMA`, `martialKarma(style, known, n)`. Lifestyle helpers: [lifestyles.md](lifestyles.md#state).

## Actions

- `shop/buy` / `shop/give` lines accept `target: { itemId }` (weapon / armor / vehicle / lifestyle id) for upgrade
  catalogs and `mount` (accessories: the mount point; weapon mounts: `mount`, `place`, `gun`, see [garage](garage.md#the-plan)); the lines of one order are checked together (two Barrel accessories refused).
  Prices: catalog formulas with the target's values. Lifestyle option prices and the rent rule:
  [lifestyles.md](lifestyles.md#buying-and-paying). Options that lower the rent (`lowersRent`: category 'Negative',
  negative cost or multiplier) bought by a player ALWAYS wait for the GM (whatever the approval mode; order flag
  `rent`, line `lowersRent`); the storefront shows « Validation MJ ». Upgrade lines are re-checked when a pending order
  is approved. GM gifts skip prices and legality, never the fit (mounts, capacity, slots).
- Implants (`shared/implants.ts`, also used by the character creator): a `cyberware` line with `target: { itemId }` =
  an augmentation of the character goes into it as a subsystem (`hostProblem`: Chummer `<allowsubsystems>`, the
  parents it names, what the host includes; cybereye enhancements in cybereyes, a cyberdeck implant or a cyberlimb
  part in a cyberlimb, an accessory on a cybergun): the host's grade, no Essence (but `addToParentEssence` on a parent
  that pays Essence), `capacity` = what it uses; Σ capacity of the host's subsystems (`ownedCapacityUsed`, cybergun
  accessories counted in the gun's host: `capacityHost`) + the order's lines ≤ the host's capacity at its rating
  (« Not enough capacity in {host}… »). « +N » parts: the line's availability is the host's + N (`upgradeAvail`).
  One cyberlimb enhancement of each kind per limb; customization only from the GM (« Customization is chosen when the
  limb is bought… »); a part that needs a parent can't be bought alone. Delivered with `parentId` = the host; any
  augmentation is delivered with what it includes (`builtInSubsystems`: image link of cybereyes…, `included: true`). A `gear` line with `target` goes into an implant that holds it (`canHoldGear`, `stats.allowGear`), at its
  own price; a matrix device (`isDeviceGear`) goes alone (qty 1, « {host} already holds a device. »). Delivered with
  `implantId` = the implant (not stacked). Programs keep going to `matrix.programs`. Client: « Installed in » picker of
  the item detail (`implantPreview` in `upgrades.ts`; default: the first host for cyberware and devices), cart « in
  {host} (capacity n) ».
- Bought weapons get `mounts` and their included accessories (`included: true`, mount 'Internal'); bought armors get
  `capacity`.
- `shop/sell { …, subId }` sells an installed accessory / mod (sell rate × `paid`/`cost`); selling a weapon / armor /
  vehicle sells its installed parts with it.
- `shop/removeUpgrade { actorId, list: 'weapons'|'armor'|'vehicles'|'lifestyles', itemId, subId }` removes without
  refund (players: own actor, not rent-lowering lifestyle options — category 'Negative' / negative cost or multiplier —
  nor built-in parts: GM only).
- Martial arts: the storefront section (`MartialArts.tsx`) sends a `martialArt` training request (`training/request`,
  [training.md](training.md#actions-and-behaviour)): GM approval per the training settings, training time, instructor
  option, downtime days (RG p.128, [rules](../rules/advancement.md#martial-arts-rg-p-128)). It shows the quote (karma,
  instruction nuyen, time) and the style's pending / in-progress training.
- `shop/martialArt { actorId, styleId, techniqueIds, free? }` (GM only): granted at once, no training time — karma per
  `martialKarma` ([rules](../rules/availability-and-shop.md#martial-arts-rg-p-128)), `free` = no karma (the storefront's
  « Grant for free »). Pending orders `kind: 'karma'` from older saves (players used to ask here) are still approved by
  `shop/resolve`.
- `shop/setAccessory { actorId, weaponId, subId, equipped?, mount? }` (owner or GM): switches an installed accessory on /
  off (`equipped: false` stored, `true` clears the flag; built-in parts too) and / or moves it to another mount point
  (`accessoryMoveProblem`: one of the mounts its catalog entry accepts — standard ones for a hand-made accessory —, that
  the weapon has and no other accessory uses; built-in parts, `''` and « Internal » accessories never move). A
  switched-off accessory keeps its mount. Logged (« {actor} moves {item} to the {mount} mount of {target} », « switches
  on / off »); returns `{ mount, equipped }`.

## Weapon slots (players)

`rules.ts weaponSlots(weapon, weaponCat)` → one row per standard mount + « Internal »: `state` 'used' / 'free' / 'none'
(the weapon lacks it) and the accessories on it (Internal: built-in parts and internal accessories, never limited);
`accessoryMoves(weapon, weaponCat, acc, accCat)` = where an accessory can move. `shop/WeaponSlots.tsx` draws that board
with the on / off switch and the move select (owner / GM), used by:
- the shop tab « Customize weapons » (`Customize.tsx`): pick a weapon, pick a free slot, the catalog accessories that
  fit that mount (`accessoryFit` with that mount) are listed with price / availability; one opens the usual
  `ItemDetail` with the target weapon and mount preset (`targetId` / `mount` props): cart, availability test, GM sell /
  give. Cart lines already aimed at a mount of the weapon show « in the cart » on that slot.
- the sheet (Combat tab): the « ⚙ » button after a weapon's accessory chips (`sheet/accessories-ui.tsx`). The chips
  show the mount of each accessory (`SubChips`).
