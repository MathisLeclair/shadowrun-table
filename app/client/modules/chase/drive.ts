// Dice, limit and threshold of a driver's Vehicle Test in the chase, as the server rolls it (34-vehicles rollPlan): the odds on
// the action buttons. Only for vehicles whose sheet this user has.
import { useEffectsLookup, useModifiers, poolModsOf } from '../sheet/modifiers-ui.tsx';
import { controllerOf, driverOf } from '../sheet/vehicles.tsx';
import { previewDriverPool, qualityLines, rccRating, swarmVehicle, vehicleTestPlan } from '/shared/vehicles.ts';
import { isR5, moveLines, speedOf } from '/shared/chase-r5.ts';
import { magicSpeed, roadLines, unstableVehicle } from '/shared/chase.ts';
import { attackSenses } from '/shared/combat.ts';
import { tokenVision } from '/shared/vision.ts';
import { derivedWithModifiers, rollContext } from '/shared/modifiers.ts';
import type { Actor, ChaseEnvironment, ChaseVehicle, GameView, Vehicle } from '../../../shared/types.ts';

export interface DriveTest { pool: number; limit: number | null; need: number }
/** `threshold` before the terrain; `action`: the chase action, for the driver's qualities. */
export type DriveTestOf = (o: { threshold: number; terrain: number; env?: ChaseEnvironment; action?: string | null; /** Catch Up / Break Away of a Rigger 5.0 chase: the dice of the turn. */ moving?: boolean }) => DriveTest;

export function useDriveTest(game: GameView, cv: ChaseVehicle, owner: Actor, v: Vehicle): DriveTestOf {
  const c = game.chase!;
  const driver = driverOf(game, owner, v);
  const mods = useModifiers(driver, { game });
  const lookup = useEffectsLookup();
  return ({ threshold, terrain, env = c.environment, action = null, moving = false }) => {
    const swarm = swarmVehicle(owner.vehicles, v, Math.max(rccRating(owner), rccRating(driver))) as Vehicle;
    const ev = { ...swarm, chaseHandling: cv.turn?.handling || 0, chaseSpeed: magicSpeed(cv) };
    const plan = vehicleTestPlan(ev, 'control', controllerOf(game, driver), driver, { env, threshold, terrain });
    const driven = plan.roller.kind === 'driver' && !!driver;
    let pool = previewDriverPool(driver, plan.roller) + plan.bonus.reduce((n, l) => n + l.value, 0);
    for (const l of roadLines(c, driven ? attackSenses(driver, tokenVision(null, driver, lookup)) : {}, cv)) pool += l.value;
    if (driven && plan.roller.kind === 'driver') {
      for (const l of qualityLines(driver, v, { chaseAction: action, atSpeed: true, ...(isR5(c) ? { speed: speedOf(cv) } : {}) })) pool += l.value;
      const ctx = rollContext(driver, { skillId: plan.roller.skillId || null, attr: plan.roller.attr, attr2: plan.roller.skillId ? null : 'INT', weaponId: null });
      for (const l of poolModsOf(mods, ctx, { conditions: [], ignore: [], isGM: game.me?.role === 'gm' }).lines) pool += l.value ?? 0;
      pool += derivedWithModifiers(driver, mods).woundModifier || 0;
    }
    // A driver aboard has the −2 with their own modifiers.
    const counted = driven && !!unstableVehicle({ chase: c, actors: game.actors, maps: { ...game.maps, ...game.interiors } }, driver.id);
    if (cv.uncontrolled && !counted) pool -= 2;
    if (cv.turn?.dice) pool += cv.turn.dice;
    if (moving) for (const l of moveLines(cv)) pool += l.value;
    return { pool: Math.max(0, pool), limit: plan.limit, need: plan.threshold ?? threshold + terrain };
  };
}
