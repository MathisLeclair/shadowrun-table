# Campaign clock

Issue #203. The table keeps an in-world time of day on top of the downtime day counter, and modules react when time
passes (time hooks). Server: `app/server/modules/51-clock.ts` (actions, combat and downtime hooks) and
`app/server/lib/clock.ts` (hook registry, `passTime`). Pure helpers: `app/shared/clock.ts`. Client:
`app/client/modules/clock/` (header chip, GM dialog). Tests: `node tools/test-clock.ts` (port 3656).

## State

`state.clock: ClockState` (types.ts), everyone receives it:

| field | what |
|---|---|
| `time` | time of day, seconds since midnight (08:00 on a new table) |
| `epoch?` | in-world date of day 0 (ISO `YYYY-MM-DD`); missing = no calendar date, the clock shows « Day N » |
| `sunrise`, `sunset` | seconds since midnight, 06:00 and 18:00 by default (GM-editable) |

The **day** stays `state.training.daysElapsed` (the downtime counter), so saved tables keep working. Today's in-world
date is `epoch + daysElapsed` (`worldDate()`); setting a date moves `epoch`, never the day number.

## Actions

- `clock/advance` (GM) `{ seconds }` (1 … 86 400) or `{ to: 'sunrise' | 'sunset' }` (up to the next one; a full day
  when it is that time now). Time passes: the clock moves, the day with it at midnight, then every time hook runs.
  Logged for everyone (« 🕒 1 h pass: it is 15:30. »). Returns `{ seconds, days, sunrises, sunsets, time, day }`.
- `clock/set` (GM) `{ time?, date?, sunrise?, sunset? }`: a correction, no time passes and no hook runs. `time` /
  `sunrise` / `sunset` are `'HH:MM'` or seconds; `date` is today's in-world date (`''` clears it). Everything is checked
  before anything changes. Sunrise and sunset cannot be equal.
- Longer jumps are downtime: `training/advanceDays` ([training](training.md)), also offered in the clock dialog.

## Who moves the clock

`passTime(ctx, seconds, source)` (lib/clock.ts) is the one writer of `clock.time` (with `clock/set`).
`TimePassage = { seconds, source, days, sunrises, sunsets }`:

| source | when | the clock | what hooks should skip |
|---|---|---|---|
| `'clock'` | `clock/advance` | moves; the day too at midnight (calendar only) | — |
| `'combat'` | `combat/end` (a 30-combat hook) | + 3 s per Combat Turn played, `round × 3` (SR5 p. 49) | timed effects: already counted turn by turn |
| `'downtime'` | `training/advanceDays` for everyone (a downtime hook; not when it was for some characters only) | the day already moved, the time of day stays; `passDays(ctx, days)` reports `days × 86 400` s, one sunrise and one sunset per day | timed effects: `advanceEffects` already ended the short ones |

**Midnight is calendar only** (user decision): advancing hours past midnight moves `daysElapsed` and day-counted
effects count it, but training and natural recovery run only from the explicit downtime advance (with its « Rest and
recover » box).

## Time hooks

`timeHooks.push((ctx, p: TimePassage) => void)` at module load, like `downtimeHooks`; errors are logged, never thrown.

| module | on | does |
|---|---|---|
| `47-magic.ts` | `sunrises + sunsets > 0` | every unbound spirit leaves with its services (SR5 p. 300; bound ones stay, p. 301) — same as `magic/sunrise` |
| `47-magic.ts` | every passage | temporary background counts lose 1 point per hour (R&G p. 177), `carry` keeps the seconds toward the next point; at 0 removed (GM-only log) |
| `35-gear.ts` | `source === 'clock'` | timed effects (`actor.effects`) in real time or paused are brought `seconds` closer (`shiftEffects`), then `sweepEffects` ends what ran out (the crash starts at the real end time) |

To add one (alchemical Potency decay, #201, …): import `timeHooks` from `server/lib/clock.ts` and push a hook. Decide
per `source` whether the time was already counted elsewhere.

## Background counts

`state.magic.backgroundCounts: Record<id, BackgroundCount>` (owner 47-magic; helpers in
`server/lib/background-count.ts`), GM only (stripped from player views). Rating 1-12 (Street Grimoire p. 31-32), a
label, `permanent?`, optional `mapId` / `x` / `y` / `radius` (meters), `day` / `time` / `ts` of creation, `start`.

- An explosion of 35P or more (36-demolitions `detonate`, R&G p. 177-178) adds one: temporary, rating from
  `backgroundCount(dv)`, radius = DV in meters, on the charge's map. The GM makes it permanent if someone died.
- Rating 4 or more is always permanent (R&G p. 177).
- `magic/addBackgroundCount { rating, label?, permanent?, mapId? }`, `magic/updateBackgroundCount { id, rating?, label?,
  permanent? }` (rating 0 removes it), `magic/removeBackgroundCount { id }` — all GM.
- The dice pool penalty is not applied automatically yet: the GM applies it (see the panel's rule text).

UI: Magic tab (GM) → « Background count » tab: the list (rating, cause, map and radius, since, next point lost,
permanent toggle, remove) and an add form.

## UI

- **Header chip** (`ClockChip`, everyone): ☀ / ☾, the day (or the in-world date in the user's language) and `HH:MM`;
  the tooltip says when the next sunrise / sunset is. On phones only the sun and the time.
- **Clock dialog** (GM, click the chip; `setUI({ clockOpen: true })`): + 10 min, + 30 min, + 1 h, + 8 h, to the next
  sunrise / sunset, a custom hours + minutes span; downtime days (calls `training/advanceDays`, « Rest and recover »);
  set the time, today's date, sunrise and sunset.
- **Command palette** (GM): « Clock: +10 min », « Clock: +1 h », « Clock: to the next sunrise / sunset », « Campaign
  clock… » (opens the dialog).
- **Defaults**: a new news item (Campaign → News) and a run stamp (rewards dialog, sheet adjustment) get today's
  in-world date as `dateLabel` when the GM set one (`worldDateLabel(game)`). Session dates stay real-world play dates.

## Not done (follow-ups)

- Background count penalties applied to rolls automatically (and reducing sustained spells / foci).
- Alchemical preparations losing Potency per hour (#201): a time hook once alchemy exists.
- Sunrise / sunset from the in-world date and latitude (the GM sets the times by hand).
