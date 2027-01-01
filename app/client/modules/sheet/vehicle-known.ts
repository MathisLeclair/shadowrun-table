// A vehicle as this user knows it: on its owner's sheet, or the NPC's vehicle one of their characters drives in the chase
// (`chase.driven`, 34-vehicles filterView), whose owner is then a stand-in with that vehicle only.
import type { Actor, GameView, Vehicle } from '../../../shared/types.ts';

export function vehicleKnown(game: GameView, actorId: string | null | undefined, vehicleId: string | null | undefined): { owner: Actor; v: Vehicle } | null {
  const a = actorId ? game.actors?.[actorId] : null;
  if (!a || !vehicleId) return null;
  if ('attributes' in a) {
    const v = a.vehicles?.find((x) => x?.id === vehicleId);
    return v ? { owner: a, v } : null;
  }
  const cv = game.chase?.vehicles.find((x) => x.actorId === actorId && x.vehicleId === vehicleId);
  const v = cv && game.chase?.driven?.[cv.id];
  return v ? { owner: { ...a, attributes: {}, vehicles: [v] } as unknown as Actor, v } : null;
}
/** One of the user's characters is at the controls. */
export function drivesVehicle(game: GameView, actorId: string | null | undefined, vehicleId: string | null | undefined): boolean {
  const driver = vehicleKnown(game, actorId, vehicleId)?.v.driverId;
  return !!driver && (game.me?.characterIds || []).includes(driver);
}
