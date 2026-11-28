# Social tests

An opposed social test (Con, Etiquette, Impersonation, Intimidation, Leadership, Negotiation, Performance, Judge
Intentions) as one flow: the player picks speaker, target, test, what the speaker wants, the desired result and the
speaker's rows of the Social Modifiers table. The GM confirms the NPC's attitude and the target's side. The server then
rolls both sides with `performRoll` and stores the net hits. The rules, with book and page, are on
[rules/social.md](../rules/social.md).

Server `server/modules/37-social.ts` (owner of `state.social`), pure rules `shared/social.ts`, UI
`client/modules/social/` (CSS prefix `social-`), types in `shared/types.ts` (« Social tests »). Test:
`node tools/test-social.ts` (port 3670). Contacts keep their own rolls (`actor/contactRoll`,
[contacts-sins](contacts-sins.md)).

## State

`state.social: SocialState` (`init` creates it and drops entries whose actor is gone):

- `attitudes[npcId] = { base, byActor?: { [speakerId]: Attitude } }`: the NPC's attitude toward the party and per
  character. Missing = `neutral`. `attitudeOf(state, npcId, speakerId)` = override › base › neutral. An override equal to
  the base, or a base back to neutral with no override, is removed.
- `blunders[actorId] = ts`: an Etiquette glitch (social blunder) leaves −2 dice on that actor's next social test (on
  either side), cleared once that test is rolled.
- `tests: SocialTest[]`, newest first, max 40 (tests waiting for the GM are never trimmed):
  `{ id, ts, userId, status: 'gm' | 'done' | 'dropped', speakerId, target: { actorId } | { name, pool, limit } (manual,
  GM only), skill, intent (≤ 200), desired, attitude, mods: [{ id, value, side? }], crowd, modifier, targetModifier,
  useSpec?, explode?, conditions?, ignore?, result? }`.
- `result = { speakerHits, targetHits, net, glitch, critGlitch, speakerLogId, targetLogId?, attitudeBefore?,
  attitudeAfter?, blunder? }`.

## Actions

- `social/start` (owner of the speaker, or GM) `{ speakerId, targetActorId? | targetTokenId? | manual?: { name, pool
  0-40, limit 0-20 | null } (GM only), skill, intent?, desired?, mods?, modifier? (−10…10), useSpec?, explode?,
  conditions?, ignore?, roll? (GM only) }`:
  - refused: an unknown test, an unknown row, a row of another test, a value out of its range (`checkMods`), a player
    claiming a target-side row, a target that is the speaker, a hidden NPC (players), an actor whose tokens on the active
    map are all hidden or out of the player's sight (`visibilityForUser`), a vehicle token;
  - the attitude is read from `state.social`, never from the payload;
  - a player's `ignore` keeps only bonuses (the roll is made later by the GM, who may drop anything);
  - a player's test waits (`status: 'gm'`, `sfx notify` to the GM); a GM test with `roll: true` is rolled at once.
- `social/resolve` (GM) `{ testId, attitude?, remember?, desired?, mods? (replaces the rows), crowd? (0-50),
  targetModifier? (−20…20), modifier? }`, then rolls:
  - speaker: `performRoll` with the test's skill (Judge Intentions: `attr: 'CHA', attr2: 'INT', test:
    'judgeIntentions'`), the speaker's switches / Edge / spec, `bonus` = the social lines, `logExtra.social = { testId,
    side: 'speaker' }`, label « {skill} vs {target} »;
  - target: the table's skill / attributes (`limitName` forces the table's limit, e.g. Perception + CHA [Social]),
    `secret` for an NPC, `bonus` = the target's lines, `limitBonus` = the crowd; a manual target rolls its pool with
    `limit + crowd`. A target pool of zero resists with no hits;
  - `socialOutcome`: net hits, Etiquette 3+ net hits → the attitude toward this speaker moves up one line (stored as
    `byActor`), Etiquette glitch → blunder; pending blunders used are cleared;
  - log: a summary « {speaker} — {skill} vs {target}: {n} net hits » (public unless the speaker is a hidden NPC) and a
    GM-only line for the attitude change. `remember` writes the chosen attitude back for this speaker.
- Second Chance (`dice/secondChance`) on either side's roll: a hook (`secondChanceHooks` of the characters module)
  updates the test's hits and net hits, applies or takes back the Etiquette attitude change and logs the new net hits.
  A glitch stays (Edge does not undo it).
- `social/drop` (GM, or the player who asked) `{ testId }`: a waiting test → `dropped`.
- `social/setAttitude` (GM) `{ npcId, attitude, speakerId? }`: without `speakerId` sets `base`; with it, the override
  (`attitude: null` clears it). Used by the NPC sheet and the critical-glitch button.
- Test hook: with `SR_SOCIAL_TEST=1`, `social/testDice { speaker?: faces[], target?: faces[] }` loads the dice.

`performRoll` (characters module) gained two server-only options for this flow: `RollInternal.limitName` (the skill
test's limit instead of the skill's own) and `RollInternal.limitBonus: [{ label, value }]` (added to the computed limit
and to `limitBreakdown`; nothing when the test has no limit). See [dice](dice.md).

## Views

- GM: everything.
- Players: `view.social = { blunders (own characters only), tests }`. `tests` = those where one of their characters
  speaks or is the target, without `attitude`, target-side rows, `crowd`, `targetModifier`, a manual target's pool,
  `result.targetLogId` and the attitude change. No `attitudes`. The NPC's roll is a secret log entry; the speaker's
  roll, the summary and the net hits are public.

## UI

- `SocialModal.tsx` (global, `SocialModalHost` in `registry.ts` `globalComponents`): opened by `openSocial({ speakerId?,
  targetActorId?, targetTokenId?, skill? })` (ui-store key `socialDraft`). Speaker, target (actors of the view; the
  map target `ui.targetTokenId` prefilled; GM: « someone else » with a pool), test with its 📖 page and the opposing
  pool, intent, desired result, the table's rows (`SocialModRows`: target rows greyed for players), the speaker's
  gear / quality modifiers and switches (`RollModifiersPanel`, shared with the roll dialog), modifier, specialization,
  Push the Limit, and the live pool / limit preview. GM: attitude (stored one preselected, « Remember »), crowd and
  target modifier, the target's pool preview; « Roll » runs `social/start` then `social/resolve`. Player: « Ask the
  GM », then the dialog follows the test (waiting / withdraw / result).
- `SocialPrompt.tsx` (global, GM): the oldest waiting test — speaker, target, intent, the player's switches; attitude,
  desired result, all rows, crowd, target modifier; « Roll both sides », « Later », « Drop ».
- `SocialLine.tsx`: the result card under the speaker's roll in the log (LogDock, `roll.social`) and in the dialog:
  hits of both sides, net hits, hints; GM: the attitude change and, after an Etiquette critical glitch, « Move attitude
  toward Enemy ».
- Entry points: a 💬 button on social skill rows (`tab-skills.tsx`) and on Judge Intentions (`tab-summary.tsx`), « Social
  test » in the map token menu (`MapView.tsx`), and the NPC sheet's attitude panel (`NpcAttitude.tsx`, GM: attitude
  toward the party, per-PC overrides, « Social test… »).
