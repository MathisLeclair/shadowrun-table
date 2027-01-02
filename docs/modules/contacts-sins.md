# Contacts & SINs

The sheet's « Contacts & SIN » tab (characters module, `server/modules/10-characters.ts`). Both features carry their
SR5 rule with them (page references inline). Lifestyles shown in the same tab: [lifestyles.md](lifestyles.md).

## SINs

Rules `shared/sins.ts`, UI `client/modules/sheet/sins.tsx` + `sins.css`, test `node tools/test-sins.ts` (port 3960).
- `sins[]` items `{ id, name, rating, licenses: string[] (« Driver's License (4) »: a « (n) » is that license's rating,
  else the SIN's), notes?, real? (legal SIN: never checked), burned?, burnedAt? }`.
- The tab shows each one as an ID card (identity without « Faux SIN — », decorative `sinNumber(id)`, Fake SIN Details
  text of its rating, licenses, « Grillé » stamp); « Présenter / contrôler » opens the big card + verification panel
  (system rating 1-6 with the SIN Verification Details text, SIN or one license, odds `checkOdds`).
- `'actor/sinCheck' { actorId, sinId, license?: index, device: 1-6, secret? (GM) }` (owner or GM; SR5 p. 364): Device
  Rating × 2 dice, threshold = SIN / license rating; hits < threshold `pass`, = `odd`, > `burned` → the SIN gets
  `burned` (not on a secret roll: the GM decides). Log entry `kind: 'roll'`, `labelI18n` « Contrôle de SIN — {sin} » /
  « Contrôle de licence — {license} ({sin}) », `roll.sinCheck = { sinId, sin, device, threshold, license?,
  licenseIndex?, outcome, burnedNow? }` (LogDock `SinCheckLine`; no Edge: `dice/secondChance` refuses it). A burned SIN
  fails automatically without a roll (system log).
- `'actor/sinBurn' { actorId, sinId, burned }` (GM: « Griller » / « Restaurer » on the card); the GM's list editor also
  has « Vrai SIN » / « Grillé ».

## Bank accounts

Every nuyen change goes through an account: one of the actor's SINs or `'cash'`, untraceable certified credsticks
(SR5 p. 39). Rules `shared/bank.ts`, UI `client/modules/sheet/bank.tsx` + `bank.css`, test `node tools/test-bank.ts`
(port 3276).
- `actor.nuyen` stays the runner's total (Chummer has one value). A statement is a view of `actor.history` filtered by
  `account` (`statementLines`); its footer gives the net movement and the total funds. The one money store inside the
  total is certified credsticks: `gear[].credit`, loaded / unloaded from a SIN, spent by `'cash'` payments, handed over
  with the stick, and wire transfers between runners — see [trade.md](trade.md).
- `history[].account`: written by `server/lib/history.ts addHistory` on every nuyen line, the account the payment chose,
  else `defaultAccount(actor)` at that time. Lines without one are « Unassigned »; Chummer / Foundry imports and the
  creation lines are « Opening balance » (`lineAccount`).
- `defaultAccount(actor)`: `bankPrimary` if valid and not burned › the real SIN › the first non-burned SIN › `'cash'`.
  `'actor/setPrimaryAccount' { actorId, account: SIN id | 'cash' | null }` (owner / GM) sets `actor.bankPrimary`;
  refuses a burned SIN.
- Payments take an optional `account` (`resolveAccount`: a burned SIN fails with « This SIN is burned », an id that is
  not the actor's with « Unknown account »): `shop/buy`, `shop/sell`, `shop/payLifestyle`, `shop/move`,
  `training/request` (instructor fee), `actor/adjust` (GM; with several actors only `'cash'` applies, otherwise each
  uses their default). A GM direct edit of `nuyen` (`actor/update`) writes a « GM correction » line with the delta.
- Burning: a SIN burned by `actor/sinCheck` or `actor/sinBurn` that was `bankPrimary` clears it and plays `alarm` to
  the owners. A burned SIN cannot pay; it is greyed out in every « Pay with » picker; its card and statement carry the
  red « SIN BURNED · Account frozen » stamp with `burnedAt`.
- `Sin.bank?`: bank name override (GM list editor « Bank », ≤ 60). Else `bankName(sin)`: « Seattle Municipal Credit »
  for a real SIN, a stable made-up name by hash of the SIN id otherwise (in-world proper names, not translated).
  `accountNumber(sin)` = masked `•••• 4821`.
- UI: each SIN card has « Statement » and « Default account » / « Make default »; a « Credsticks » pseudo-card holds the
  `'cash'` account. Statement modal: letterhead (bank name, monogram), holder (`sinIdentity`), masked number, period
  (all / 30 / 90 days back from the newest line), monospace Date · Description · Debit · Credit, print-friendly. The
  credsticks are drawn as a receipt. Pickers (`AccountSelect` + `useAccount`, default preselected): shop cart and GM
  one-item sale, inventory rent and resales, move dialogs (home, city), training requests with an instructor, GM
  adjust form and rewards (default / credsticks). History tab: « Account » column.
- Only the owner and the GM see `history` and `bankPrimary`: the characters filter drops them from teammates' sheets.
- Chummer: `account` and `bankPrimary` are app-only; the export writes one `<expense>` per line as before (reason
  unchanged), « GM correction » lines replace the balancing entry; re-import keeps `bankPrimary` and `sin.bank`.

## Contacts

Rules + tables `shared/contacts.ts`, UI `client/modules/sheet/contacts.tsx` + `contacts.css`, test
`node tools/test-contacts.ts` (port 3962); SR5 p. 387-389.
- Each contact (`{ id, name, connection, loyalty, notes? }`) is a dossier card (portrait / color of its sheet,
  Connection 1-12 and Loyalty 1-6 gauges with the Connection / Loyalty table texts, the owner's inline notes).
- `'actor/giveContact' { actorIds, contact: { name, role?, connection, loyalty, notes? }, loyalty?: { [actorId]: 1-6 } }`
  → `{ added, skipped }` (GM): one contact for several runners, each with their own copy. `loyalty` overrides the common
  value per runner. A runner who already has a contact of that name (`hasContact`, accent / case-insensitive) is skipped
  and left unchanged. One log line and a sound for the owners of the runners who got it. UI `contact-give.tsx`:
  « Give a contact » on the Characters page, « Share… » on a contact card (prefilled, notes included: the GM can edit them first).
- « Contacter » = the dossier full size + usual fee (`contactFees`: Connection × 100 ¥ info, × 1 000 ¥ goods, Loyalty ×
  10 % off) + Favor Rating table (≤ Loyalty « accepte ») + rolls.
- `contactSheet(state, contact)` = the contact's stats from an NPC actor, else a bestiary template, of the same name
  (also the shop's contact search, [shop.md](shop.md#contact-search); players read it from
  `view.shop.contactSearch[actorId]`, the GM computes it).
- `'actor/contactRoll' { actorId, contactId, kind, modifier?, secret? (GM) }` (owner or GM):
  - `reach`: 2D6 (plain `total`, no hits) ≥ Connection → `available`;
  - `negotiate`: the runner's Negotiation + CHA [Social] through `performRoll` (modifiers, Edge) + Loyalty dice +
    `bribe` bought dice (`bribeCost` 100 × (7 − Loyalty) ¥ each, shown, not charged);
  - `legwork` (contact's Connection + CHA [Social], one hour of the extended test, the GM adds hits) and `network`
    (contact's Etiquette + CHA + Connection [Social] vs `threshold` = target's Connection, `success`) need the contact's
    sheet, are logged under the contact's name with `actorId: null` (no Edge).
- `roll.contactRoll = { kind, contactId, contact, connection, loyalty, total?, available?, bribe?, bribeCost?,
  threshold?, success?, via? }` → LogDock `ContactRollLine`. An opposed social test with an NPC (attitude, Social
  Modifiers table, net hits) is the [social flow](social.md); contacts keep `actor/contactRoll`. `dice/secondChance` refuses rolls without hits; the 3D
  dice banner shows `total` when there are no hits.
