# Locks

What `gear/lock` ([modules/gear-actions.md](../modules/gear-actions.md#locks-gearlock)) automates for the locks of map
doors ([modules/maps.md](../modules/maps.md#door-locks)). Data and functions: `shared/locks.ts`; server
`server/modules/35-gear.ts`.

## Lock kinds and steps (SR5 p. 359-360)

| lock | step | test | threshold / opposed |
|---|---|---|---|
| key lock | `pick` | Locksmith + AGI [Physical], extended, 1 Combat Turn | Lock Rating |
| keypad / cardreader maglock | `case` | Locksmith + AGI [Physical], extended, 1 Combat Turn | Maglock Rating × 2 → the case is open |
| (case removed, anti-tamper) | — | Locksmith + AGI [Physical], one test right after the case comes off | anti-tamper rating (1-4); a failure triggers the alarm |
| keypad (case open) | `rewire` | Locksmith + AGI [Physical], extended, 1 Combat Turn | Maglock Rating × 2 |
| keypad (case open) | `sequence` | Sequencer Rating (+1 wireless, p. 448) | opposed to the Maglock Rating |
| cardreader (no case) | `passkey` | Maglock Passkey Rating (+1 wireless, p. 448) | opposed to the Maglock Rating |
| cardreader (no case) | `passkey` | forged keycard: its Rating × 2 (p. 448) | opposed to the Maglock Rating × 2 |
| biometric | — | refused: the GM resolves print and voice scanners (p. 360) | — |

- p. 360 says cardreaders « can be defeated using the same method as for keypads », so `rewire` is offered on
  cardreaders too (case first).
- Opposed tests: both pools are rolled by the server, the maglock's roll is logged for the GM only. A tie goes to the
  maglock (« if the sequencer wins »).
- Untrained: Locksmith cannot default; with an autopicker, its Rating replaces the skill (p. 359), the limit stays
  Physical + the autopicker.

## Tools (SR5 p. 447-448)

- **Lockpick Set** `0fdeb240…` or **Autopicker** `af829cba…`: picking needs one of them carried or in a bag (p. 448:
  « necessary tools for picking locks »).
- **Autopicker**: + Rating to the limit (catalog effect, condition `gear-autopicker`) and, wireless, + Rating dice
  (`tools/lib/effect-overrides.ts`). `gear/lock` switches the item on (`active`) and turns the `gear-autopicker` switch
  on.
- **Sequencer** `fe4ea7f4…`, **Maglock Passkey** `ea6c4929…`: their Rating in the opposed test, + 1 with the wireless
  bonuses on and the item's wireless on.
- **Keycard Copier** `dcab11fa…` (p. 447): « Forge a keycard » (`gear/use`) needs a Tool Kit carried for Hardware (its
  `choice` Hardware / Matériel, or any Tool Kit when the choice is empty), Hardware + LOG [Mental] (2), about ten
  minutes: refused in combat. It makes « Forged keycard (Rating n) ».

## Extended tests (SR5 p. 48)

- Each roll after the first loses one die (the threshold stays).
- A glitch takes 1D6 hits off the total; a critical glitch fails the test and loses the progress.
- Out of combat: the whole test is rolled at once and the result says how many Combat Turns it took (one per roll);
  the first roll is logged with its dice, Edge (Push the Limit) applies to it only. No dice left → failure.
- In combat: one roll per use, a Complex Action (Use Skill); the hits build up in `lock.progress`. Another actor or
  another step starts over.
- Applying a sequencer or a passkey is a Simple Action in combat (Use Simple Device, p. 166).

## Choices

- The autopicker adds its Rating to the **limit** plus, wireless, its Rating in **dice**: Chummer and the gear text (p. 447)
  do so; the lock text (p. 359) only mentions dice.
- The forged keycard's Rating is the **copier's** Rating (the book gives none); the GM can edit it.
- The anti-tamper test is made once, as the case comes off.
