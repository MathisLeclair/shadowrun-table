# Social tests

What the social flow ([modules/social.md](../modules/social.md)) automates. Data and functions: `shared/social.ts`.

## Opposed tests (SR5 p. 141, 139, 152)

| test | speaker | target |
|---|---|---|
| Con | Con + CHA [Social] | Con + CHA [Social] |
| Etiquette | Etiquette + CHA [Social] | Perception + CHA [Social] |
| Impersonation | Impersonation + CHA [Social] | Perception + INT [Mental] (no disguise: Disguise thresholds, p. 136, are not handled) |
| Intimidation | Intimidation + CHA [Social] | CHA + WIL (p. 139) |
| Leadership | Leadership + CHA [Social] | Leadership + WIL [Social] |
| Negotiation | Negotiation + CHA [Social] | Negotiation + CHA [Social] |
| Performance | Performance + CHA [Social] | CHA + WIL |
| Judge Intentions | CHA + INT (`test: 'judgeIntentions'`) | WIL + CHA (p. 152) |

Net hits = speaker hits − target hits. A tie is no net hits: the speaker fails (Etiquette « any net hits », p. 141).
The wound modifier applies to both sides (`performRoll`).

## Social Modifiers table (SR5 p. 140)

Unmarked rows go to the speaker's pool, † rows to the target's (the GM's call), § rows to either side. The table is not
used for Judge Intentions.

| row | value |
|---|---|
| NPC's attitude toward the character | Friendly +2, Neutral 0, Suspicious −1, Prejudiced −2, Hostile −3, Enemy −4 |
| Desired result | Advantageous to the NPC +1, Of no value 0, Annoying −1, Harmful −3, Disastrous −4 |
| Character has (known) Street Cred | + the speaker's Street Cred |
| Subject has (known) Street Cred | − the target's Street Cred |
| Subject has an « ace in the hole » † | +2 |
| Romantic attraction | +2 |
| Intoxicated § | −1 |
| Con: plausible evidence / subject distracted / subject has time to evaluate | +1 or +2 / +1 / −1 |
| Etiquette: wrong attire or credentials / nervous or agitated / subject distracted † | −2 / −2 / −1 |
| Intimidation: physically imposing / subject imposing / outnumbering / weapon or obvious magic / torture / subject oblivious to danger † | +1…+3 / −1…−3 / ±2 / ±2 / +2 / +2 |
| Leadership: rank / obvious authority / not of the subject's strata / subject is a fan | ±1…3 / +1 / −1…−3 / +2 |
| Negotiation: lacks background knowledge § / blackmail or bargaining chip § | −2 / +2 |

Values are checked against the row: a fixed value is forced, a range value must be in range, Street Cred is read from the
actors by the server.

**Street Cred, the reading we chose:** the Social Modifiers table (p. 140) makes Street Cred a dice modifier;
« Reputation » (p. 368) calls it a limit modifier. The flow implements the p. 140 table, so it adds Street Cred to the
**dice pool**. Chummer has no rule for it. Notoriety is not applied (GM's call).

## Crowd (SR5 p. 139)

When the speaker addresses a crowd, its leader opposes: +2 dice and + the number of people backing them to the limit
(`crowd`; no limit to raise on a CHA + WIL test). A manual target adds the crowd to its typed limit.

## Etiquette outcomes (SR5 p. 141)

- 3+ net hits: the NPC's attitude toward this character moves up one line (stored per character).
- Glitch: social blunder, −2 dice on the character's next social test.
- Critical glitch: the attitude may move one step toward Enemy — the GM's call (a button on the result).

## Qualities and powers

- **Kinesics** (SR5 p. 310): + level to resist Social Tests and Judge Intentions. Chummer's `judgeintentionsdefense` is
  normalized to `stat judgeIntentionsDefense`; the flow adds every such modifier to the target's pool on every social
  test, as the power's text says.
- **Guts** (SR5 p. 74, hand-written `stat composure` with the condition `q-fear`): its value is added to the
  Intimidation resistance (CHA + WIL) as a named line. Other Composure modifiers are not added (the target's roll does not
  claim `test: 'composure'`).
- Already applied by `actorModifiers` through `performRoll`, nothing added here: First Impression (+2 social, switch
  « first meeting »), Tailored Pheromones (social limit + Rating; Acting / Influence + Rating with its switch),
  Trustworthy, Uncouth, outfits « if visible », the Judge Intentions offense (`test: 'judgeIntentions'`).
- Not applied: Notoriety (shown next to Street Cred), Control Thoughts / Emotions hits, Blandness / Distinctive Style
  (identification, not social pools).
