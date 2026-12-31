# Availability, shop and lifestyle rules

Code: `client/modules/shop/rules.ts` (pure, shared by server, shop and character creator), `shared/lifestyle.ts`.
Features: [shop](../modules/shop.md), [shop upgrades](../modules/shop-upgrades.md), [lifestyles](../modules/lifestyles.md).

## Availability test (SR5 p. 418)

Text checked against the core PDF (SR5 p. 418 « Black Market Goods », « Contacts and Availability »).
- Negotiation + Charisma [Social] (gear modifiers, wounds, Social limit, Edge) opposed by dice = the item's
  Availability. Net hits = hits − availability hits.
- Delivery time = Delivery Times table by unit price (≤ 100 ¥ 6 h, ≤ 1 000 ¥ 1 day, ≤ 10 000 ¥ 2 days, ≤ 100 000 ¥ 1
  week, more 1 month) ÷ net hits; a tie finds the item in twice the table time; a failure may retry after twice the
  table time (`retryHours`); a glitch means unwanted attention (GM's call); a critical glitch never finds the item.
- **Overpay**: +1 die per extra 25 % of the item's value offered (0–12 dice, `clampOverpay`); the surcharge
  `overpaySurcharge(unitCost, dice)` per unit is paid only when the item is bought.
- **Contacts**: one of the runner's contacts may make the test instead, with their own Charisma + Negotiation
  (defaulting CHA − 1) and Social limit + the contact's Connection (`contactInfo`); no runner Edge, specialization or
  gear on that roll.
- No test for fixer specials, lifestyles / lifestyle options or Availability 0.
- Not implemented: the Run Faster qualities Black Market Pipeline (+2 dice, −10 % via one contact) / Made Man (+1 die,
  −10 %). Failures are not time-locked (no game clock).

## Legality and limits

- Catalog availability `avail: '8R'` → `availValue: 8`, `legality: ''|'R'|'F'`. The shop settings cap what can be
  bought (`maxAvail`, `allowRestricted`, `allowForbidden`) and when the GM approves (`approval`).
- Upgrade catalogs give a relative availability (Chummer « +2R », `availRelative`): `upgradeAvail(q, item,
  targetQuote)` adds the target's availability and keeps the stricter legality.
- Implants (SR5 p. 451-456; Chummer `<allowsubsystems>` / `<allowgear>`, `shared/implants.ts`): cyberware with a
  bracketed capacity bought into an implant the character has (cybereyes, cyberears, a cyberlimb) uses its capacity,
  takes its grade and costs no Essence; a cyberdeck / commlink implant holds one device, bought at its own price
  ([shop-upgrades.md](../modules/shop-upgrades.md#actions)). Limb-only parts, cybergun accessories, « +N »
  availability and included subsystems: [chargen.md](chargen.md) (same rules).
- Selling pays back `sellRate` (default 50 %) of the price paid (`paid`, else `cost`); included parts are worth 0.

## Fencing (SR5 p. 418-419)

Rules as summarized in issue #105 (SR5 p. 418-419; Run Faster p. 148, 174, 222); code `server/modules/40-shop.ts`
(« Fencing »). The listed value is the item's full value (`paid`, else the catalog price, installed parts included).
- **Standard goods** (legal, no Availability rating) can't be fenced for more than « a couple of nuyen »: a fence, a
  contact or the syndicate refuses them unless they are hot loot, and then pays 2 ¥ per unit at most
  (`STANDARD_GOODS_PRICE`). The app points to the flat resale instead.
- **Find a buyer**: Extended Etiquette + Charisma [Social] (threshold 10), interval = the Delivery Times table by the
  bundle's total value (≤ 100 ¥ 6 h, ≤ 1 000 ¥ 1 day, ≤ 10 000 ¥ 2 days, ≤ 100 000 ¥ 1 week, more 1 month). The highest
  Availability of the bundle rolls as a **Teamwork Test**: its hits add dice to the runner's pool and +1 to the limit if
  it scored (SR5 p. 49). Each interval after the first loses one die (extended test, SR5 p. 48). The buyer is found after
  (intervals × interval) of game time. A glitch flags unwanted attention (authorities or others) for the GM; a critical
  glitch fails the search (status `failed`, start over).
- **Haggle**: Opposed Negotiation + Charisma [Social], runner vs buyer. Offer = 25 % of the listed value + 5 % per net
  hit of the runner, − 5 % per net hit of the buyer (kept within 0–100 %). The runner accepts, or walks away and starts
  over with another buyer. A glitch insults the buyer (flag `insult`: the deal may be off « or worse », GM's call).
- **The buyer**: the GM names an NPC actor or a bestiary template (their Negotiation + Charisma pool and Social limit),
  else a default buyer of Professional Rating PR (`shop.fenceRating`, 3). House approximation for that buyer: Charisma =
  Negotiation = Willpower = PR + 1 → pool 2 × PR + 2, Social limit PR + 3.
- **Through a contact** (p. 419): no test, 5 % of the value × the contact's Loyalty.
- **Made Man** (Run Faster p. 148, quality `Made Man`): the syndicate fences at 30 %. **Pawn shop / thrift store**
  (Run Faster p. 222): 15 %, legal goods only, not hot. **Barter** (Run Faster p. 174): goods given to a contact as
  payment for a service; the GM sets their value at the review.
- Every fence deal ends in an order the GM reviews (approve, change the price, refuse, note the glitch consequence);
  hot goods paid into a SIN account are flagged.
- Not implemented: spending the search time on the downtime calendar (the time is shown, like the availability tests).

## Lifestyle cost

`shared/lifestyle.ts monthlyCost()`, Chummer's order: (baseCost × (1 + Σ baseOnly %/100) + Σ cost of non-'Contracts'
options + RF points × pointCost) × (1 + Σ other %/100) + Σ cost of 'Contracts' options; Medium + Garage + Dangerous
Area = 4 080.

## Martial arts (RG p. 128)

Karma (`martialKarma(style, known, n)`) = the style's `stats.karma` (7; Way of Unified Mana (Hapsum-Do) 15) for a new
style (its first technique included) + 5 per further technique, 5 per technique of a known style — a known style
without any technique (bought without, imported) still gets its first technique included.

Learning time and instruction cost (RG p.128 « Learning martial arts » table): new style 1 month (first technique
included), 2,500¥ of instruction; further technique 2 weeks, 1,500¥. Players learn martial arts as a `martialArt`
training request, with the same karma: see [advancement.md](advancement.md#martial-arts-rg-p-128).
