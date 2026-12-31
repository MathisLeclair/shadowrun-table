# The chase screen

| | |
|---|---|
| client | `client/modules/chase/`: `ChaseView.tsx` (the view, `ChaseBar`), `RoadStrip.tsx` (the road, `ChaseBoard` for shared screens), `ChaseSetup.tsx` (GM: new chase), `ChaseDock.tsx` (line in the Initiative dock and in « My turn »), `drive.ts` (dice of a driver's test), `chase-common.tsx`, `chase.css` (`.chase-`, `.chr-`) |
| server, rules | `server/modules/34-vehicles.ts`, `shared/chase.ts`: see [vehicles.md](vehicles.md) and [rules/vehicles.md](../rules/vehicles.md) |
| tests | `node tools/test-chase.ts` (port 3297: odds, shapes, views), `node tools/test-display.ts` (the TV), `node tools/test-vehicle-packs.ts` (pictures) |

**No tab of its own.** `map/MapView.tsx` shows the chase in the Map tab while `game.chase.active`, with a « Chase / Map » switch
(`ui.chaseMap` = the `startedAt` of the chase whose map this browser looks at, so a new chase shows again). The map comes
back when the chase ends. The Map tab carries 🏁. Map-only pop-ups and floating maps go through the same component.

## What each person sees

- **Road** (`RoadStrip`): Extreme → Short, the quarry at the right; condition, out of control, crashed, lost, hidden (GM), an
  amber dot = not driven yet this turn. The picture is the vehicle pack's (`vehicleLooks.tokens['chase:<id>']`), else a shape
  drawn from `ChaseVehicle.shape`. `shape` and `wrecked` exist in views only (`onTheRoad` in `34-vehicles.ts`): the
  sheet of an NPC's vehicle never reaches the players. HTML and CSS only, no canvas; reduced motion stops it.
- **Click a vehicle**: players target it (`ui.targetTokenId` = `chaseTargetId`), or open its panel when it is theirs. The GM
  opens its panel, then a click on a range moves it (`chase/set`); the GM targets with 🎯.
- **Panel** of the vehicle my runner is in (else the one I drive): chase actions, weapons, the mounted ones too. GM: any
  vehicle, with the state toggles, the exact distance, Crash, Remove, and a suggested action (amber border) for an NPC driver
  who has not driven yet. It is never rolled by itself.
- **Odds** (`hitOdds`, binomial with the limit): only for one's own tests against a known threshold. Catch-up and break away
  count one hit **over** it (the first range). Cut-off and ram say « opposed »: the opponent's dice are not sent to players.
  Edge, glitches and house rules on dice are not in the odds.
- **A disabled action says why** (« Short range only », « No range left this turn »).
- **Inside**: `InteriorBody` of `sheet/interior.tsx`, the same as the window: click someone then a seat, or drag. Folded on
  phones. A runner in no vehicle gets « gets in » buttons for the runners' vehicles.
- **Tests owed** and the last public events (hidden ones for the GM only).

## Setup

« Start a chase » in the Initiative dock: the road, then every vehicle of the shown map, of the runners and of the others (with a
search). « hidden »: the players do not see it. With « Everyone in these vehicles joins the initiative », a combat
starts with the people aboard; those of a hidden vehicle stay out until the GM adds them.

## Shared screens

A display shows `ChaseBoard` in its map pane while a chase runs, unless its `chase` setting is off
([display.md](display.md)). It turns with the display's `rotation`.
