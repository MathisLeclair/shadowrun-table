# Healing rules

What [modules/healing.md](../modules/healing.md) automates, with the book and page. Pure rules: `shared/healing.ts`.

## Healing Modifiers (SR5 p. 208)

Applied to First Aid, Medicine and stabilization as trusted pool lines:

| situation | dice |
|---|---|
| conditions: good / average / poor / bad / terrible | 0 / −1 / −2 / −3 / −4 (default poor; bad in a fight) |
| no medical supplies (an empty medkit) / improvised supplies | −3 / −1 |
| remote treatment through a medkit | −2 |
| uncooperative patient | −2 |
| patient Awakened or Emerged (MAG > 0 or RES > 0) | −2 |
| patient has implants | −1 per 2 full points of Essence lost |

Assistance stays a teamwork test (SR5 p. 49), done by hand. The healer's wound modifiers apply (SR5 pp. 205, 207).

## First Aid (SR5 pp. 205-206)

- First Aid + LOG [Mental] (2); the net hits heal boxes of the chosen track (Physical or Stun), at most the First Aid
  rating, halved (rounded up) through full-body armor (an equipped armor named « Full Body Armor » / « Armure intégrale »,
  or the dialog's switch).
- Needs a medkit, even an empty one (−3, « no supplies »). Untrained: LOG − 1 with the medkit's rating in place of the
  skill (SR5 p. 208), which is also the box cap.
- Once per wound set; refused after a Heal spell (p. 206 box) and when days have passed since the wounds (« more than an
  hour »: the GM may force it); refused while the patient bleeds out (stabilize first, p. 209).
- Critical glitch: +1D3 boxes on the track. In combat the boxes are healed at once and the log notes the Combat Turns of
  care (one Complex Action per box, p. 206).

## Medkit (SR5 pp. 208, 450)

- Wireless: + Rating dice on First Aid and Medicine (`tools/lib/effect-overrides.ts`); Chummer's data adds + Rating to the
  Mental limit of both. **Deliberate choice**: the book gives the limit to First Aid only; the app follows Chummer and
  applies it to both.
- A medkit not yet applied costs an « Apply medkit » Complex Action in combat (recorded, never refused).
- A wireless medkit can operate itself (SR5 p. 450, « Unattended »): First Aid, stabilization and Medicine roll Rating × 2
  [Rating] instead of the healer's skill — no healer attribute, modifiers or wound modifiers, no remote penalty (it sits on
  the patient); the Healing Modifiers lines still apply. It needs supplies (an empty medkit cannot), and its Rating caps
  the boxes First Aid heals. A Savior Medkit alone: 12 dice [6].
- Savior Medkit (CF p. 154): acts as a Rating 6 medkit (limit and dice at 6, one use, then Savior Medkit Supplies); on a
  patient bleeding out, an immediate stabilization test with 6 in place of both First Aid and Logic (12 dice [6]), then
  one every minute for its 5 minutes of nanites (trauma control, CF p. 148).

## Medicine (SR5 pp. 207-208)

Medicine + LOG [Mental], once per wound set, allowed after First Aid or magic, not in combat. The hits add dice to the
healing (recovery) tests of the set until the GM clears them (the doctor stopped tending the patient, p. 208).

## Stabilization and bleeding out (SR5 p. 209)

- A patient with overflow damage who is not stabilized takes one more box every BOD minutes (= BOD × 20 Combat Turns,
  SR5 p. 49); overflow above BOD is death.
- Stabilization: First Aid or Medicine + LOG [Mental] (3), −2 per earlier attempt. More overflow ends the stabilization.
- Outside combat there is no clock: the sheet shows the interval and the GM adds boxes with « Bleed ».

## Natural recovery (SR5 p. 207)

Day by day (a day lost to a glitch gives no roll):

- **Stun**: BOD + WIL (+ Medicine dice + `stunRecovery` modifiers), one roll per hour with −1 die per roll (SR5 p. 48 and
  the p. 207 example), up to 24 rolls a day or until Stun is 0. Critical glitch: +1D3 Stun.
- **Physical / overflow**, once Stun is 0: BOD × 2 (+ Medicine dice + `physicalRecovery` modifiers), one roll per day,
  hits heal overflow first. Glitch: the resting time doubles (a day lost). Critical glitch: +1D3 Physical and a day lost.
- **Deliberate choice**: no −1 per roll on Physical recovery. This follows the p. 207 example; the p. 48 rule would leave
  big wounds unhealable.
- A patient bleeding out who is not stabilized does not heal.

## Magic

- **Heal** (SR5 p. 288): each hit heals a Physical box; the cast is limited by Force. Once per wound set (p. 206), and
  it cannot stabilize a patient bleeding out (p. 209). Drain damage cannot be healed by sorcery (p. 208): not tracked,
  the log says it.
- **Health spells** (descriptor « Essence », SR5 p. 287): the target's Essence − its maximum (6), rounded up, as dice.
- **Stabilize** (SR5 p. 289): Force ≥ the patient's overflow; the patient is stable once the spell is permanent.
