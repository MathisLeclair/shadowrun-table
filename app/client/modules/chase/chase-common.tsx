// Shared bits of the chase screens (chase view in the Map tab, dock line, setup): labels, the road's settings, who may drive.
import { Select } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { goTab, setUI } from '../../lib/ui-store.ts';
import { t, tk } from '../../lib/i18n.ts';
import { TERRAINS, VEHICLE_THRESHOLDS, controlOf, vehicleDestroyed, vehicleDisabled } from '/shared/vehicles.ts';
import { DEFAULT_MANEUVER, DEFAULT_STUNT, drivenThisTurn, rideInChase, isStarterRoad } from '/shared/chase.ts';
import { ENV_LEVEL_LABELS } from '/shared/combat.ts';
import type { Actor, ActorId, ChaseEnvironment, ChaseState, ChaseVehicle, GameView, Vehicle } from '../../../shared/types.ts';

/** Fire an action; errors are already toasted by send(). */
export const act = <T = unknown>(type: string, payload: object = {}): Promise<T | null> => send<T>(type, payload).catch(() => null);

export const sheetOf = (game: GameView, id: string | null | undefined): Actor | null => {
  const a = id ? game.actors?.[id] : null;
  return a && 'attributes' in a ? a : null;
};
/** The vehicle on its owner's sheet: undefined for an NPC's in a player's view. */
export const vehicleIn = (game: GameView, cv: ChaseVehicle): Vehicle | undefined => sheetOf(game, cv.actorId)?.vehicles?.find((x) => x.id === cv.vehicleId);

export const ENV_LABEL: Record<ChaseEnvironment, string> = { speed: tk('Speed'), handling: tk('Handling') };
export const difficulty = (n: number): string => {
  const x = VEHICLE_THRESHOLDS.find((d) => d.value === n);
  return x ? `${t(x.label)} (${n})` : String(n);
};

/** Can the user drive this chase vehicle (GM, the owner's or the driver's player)? */
export function canDrive(game: GameView, cv: ChaseVehicle): boolean {
  if (game.me?.role === 'gm') return true;
  const own = game.me?.characterIds || [];
  if (own.includes(cv.actorId)) return true;
  const v = vehicleIn(game, cv);
  return !!v?.driverId && own.includes(v.driverId);
}
/** The chase vehicle an actor is in, with the maps this user has. */
export const rideOf = (game: GameView, actorId: ActorId): ChaseVehicle | null =>
  rideInChase({ chase: game.chase, actors: game.actors, maps: { ...game.maps, ...game.interiors } }, actorId);

/** Goes out of control at the end of the turn unless somebody drives it (SR5 p. 202). */
export function needsDriving(game: GameView, cv: ChaseVehicle): boolean {
  const v = vehicleIn(game, cv);
  return !!v && !cv.uncontrolled && !vehicleDestroyed(v) && !vehicleDisabled(v) && !drivenThisTurn(cv, game.chase!.round, v);
}
export const onAutopilot = (v: Vehicle | undefined): boolean => !!v && controlOf(v) === 'auto';

/** Show the chase again in the Map tab (the user may have switched it to the map). */
export function openChase(): void {
  setUI({ chaseMap: null });
  goTab('map');
}

export type Road = Pick<ChaseState, 'environment' | 'terrain' | 'maneuver' | 'stunt' | 'light' | 'visibility' | 'wind'>;
/** GM: the road of the Combat Turn. Difficulties are thresholds before the terrain (SR5 p. 199-204). */
export function RoadFields({ road, onChange }: { road: Road; onChange: (patch: Partial<Road>) => void }) {
  const steps = [...VEHICLE_THRESHOLDS.map((x) => x.value), 5, 6].map((n) => ({ value: String(n), label: difficulty(n) }));
  const levels = (k: 'light' | 'visibility' | 'wind') => ENV_LEVEL_LABELS[k].map((l, i) => ({ value: String(i), label: t(l) }));
  return (
    <div className="chase-road">
      <label><span>{t('Environment')}</span><Select value={road.environment} onChange={(e) => onChange({ environment: e as ChaseEnvironment })} options={(['speed', 'handling'] as ChaseEnvironment[]).map((e) => ({ value: e, label: t(ENV_LABEL[e]) }))} /></label>
      <label title={t(TERRAINS.find((x) => x.value === road.terrain)?.hint || '')}><span>{t('Terrain')}</span><Select value={String(road.terrain)} onChange={(x) => onChange({ terrain: Number(x) })} options={TERRAINS.map((x) => ({ value: String(x.value), label: `${t(x.label)} +${x.value}` }))} /></label>
      <label title={t('Threshold to gain or lose ground, and to regain control')}><span>{t('Driving difficulty')}</span><Select value={String(road.maneuver ?? DEFAULT_MANEUVER)} onChange={(x) => onChange({ maneuver: Number(x) })} options={steps} /></label>
      <label title={t('Threshold of the quarry\'s stunts')}><span>{t('Stunt difficulty')}</span><Select value={String(road.stunt ?? DEFAULT_STUNT)} onChange={(x) => onChange({ stunt: Number(x) })} options={steps} /></label>
      <label><span>{t('Light')}</span><Select value={String(road.light || 0)} onChange={(x) => onChange({ light: Number(x) })} options={levels('light')} /></label>
      <label><span>{t('Visibility')}</span><Select value={String(road.visibility || 0)} onChange={(x) => onChange({ visibility: Number(x) })} options={levels('visibility')} /></label>
      <label title={t('Ranged attacks only')}><span>{t('Wind')}</span><Select value={String(road.wind || 0)} onChange={(x) => onChange({ wind: Number(x) })} options={levels('wind')} /></label>
    </div>
  );
}
/** Name of a road: the ready-made ones are translated. */
export const roadName = (r: { id: string; name: string }): string => (isStarterRoad(r) ? t(r.name) : r.name);
/** A road in one line, for the players and the shared screen. */
export function roadText(c: Road): string {
  return [
    t('{env} environment', { env: t(ENV_LABEL[c.environment]) }),
    `${t('Terrain')}: ${t(TERRAINS.find((x) => x.value === c.terrain)?.label || '')} +${c.terrain}`,
    `${t('Driving difficulty')}: ${difficulty(c.maneuver ?? DEFAULT_MANEUVER)}`,
    `${t('Stunt difficulty')}: ${difficulty(c.stunt ?? DEFAULT_STUNT)}`,
    c.light ? t(ENV_LEVEL_LABELS.light[c.light]) : '',
    c.visibility ? t(ENV_LEVEL_LABELS.visibility[c.visibility]) : '',
    c.wind ? t(ENV_LEVEL_LABELS.wind[c.wind]) : '',
  ].filter(Boolean).join(' · ');
}
