// Shared bits of the chase screens (chase view in the Map tab, dock line, setup): labels, the road's settings, who may drive.
import { Select } from '../../lib/ui.tsx';
import { playedCharacter, send } from '../../lib/net.ts';
import { vehicleKnown } from '../sheet/vehicle-known.ts';
import { goTab, setUI } from '../../lib/ui-store.ts';
import { t, tk } from '../../lib/i18n.ts';
import { TERRAINS, VEHICLE_THRESHOLDS, controlOf, vehicleDestroyed, vehicleDisabled } from '/shared/vehicles.ts';
import { DEFAULT_MANEUVER, DEFAULT_STUNT, drivenThisTurn, rideInChase, ridesOf, isStarterRoad } from '/shared/chase.ts';
import { R5_TERRAINS, isR5 } from '/shared/chase-r5.ts';
import { OR_ADVANCED_DRIVING, houseRule } from '/shared/house-rules.ts';
import { ENV_LEVEL_LABELS } from '/shared/combat.ts';
import type { Actor, ActorId, ChaseEnvironment, ChaseState, ChaseStuck, ChaseVehicle, GameView, Vehicle } from '../../../shared/types.ts';

/** Fire an action; errors are already toasted by send(). */
export const act = <T = unknown>(type: string, payload: object = {}): Promise<T | null> => send<T>(type, payload).catch(() => null);

export const sheetOf = (game: GameView, id: string | null | undefined): Actor | null => {
  const a = id ? game.actors?.[id] : null;
  return a && 'attributes' in a ? a : null;
};
/** The vehicle on its owner's sheet: undefined for an NPC's in a player's view, unless one of their characters drives it. */
export const vehicleIn = (game: GameView, cv: ChaseVehicle): Vehicle | undefined => vehicleKnown(game, cv.actorId, cv.vehicleId)?.v;

/** Why a vehicle is out of the pursuit without a crash (Rigger 5.0). */
export const STUCK_LABEL: Record<ChaseStuck, string> = { pinned: tk('pinned'), swamped: tk('swamped'), stalled: tk('stalled'), landed: tk('landed'), offline: tk('rebooting') };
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
export const rideOf = (game: GameView, actorId: ActorId): ChaseVehicle | null => rideInChase(worldOf(game), actorId);
/** The vehicles the user's characters are in, the one of the character they logged in with first. */
export const myRides = (game: GameView): ChaseVehicle[] => ridesOf(worldOf(game), game.me.characterIds || [], playedCharacter());
const worldOf = (game: GameView) => ({ chase: game.chase, actors: game.actors, maps: { ...game.maps, ...game.interiors } });

/** Goes out of control at the end of the turn unless somebody drives it (SR5 p. 202). */
export function needsDriving(game: GameView, cv: ChaseVehicle): boolean {
  const v = vehicleIn(game, cv);
  return !!v && !cv.uncontrolled && !cv.stuck && !vehicleDestroyed(v) && !vehicleDisabled(v) && !drivenThisTurn(cv, game.chase!.round, v);
}
export const onAutopilot = (v: Vehicle | undefined): boolean => !!v && controlOf(v) === 'auto';

/** Show the chase again in the Map tab (the user may have switched it to the map). */
export function openChase(): void {
  setUI({ chaseMap: null });
  goTab('map');
}

/** Rigger 5.0's Advanced Driving: the running chase's rules, else what the next one will use. */
export const usesR5 = (game: GameView): boolean => (game.chase?.active ? isR5(game.chase) : !!houseRule(game.houseRules, OR_ADVANCED_DRIVING));
/** Terrain as these rules know it: core has no +3 and +6 (Tight there). */
const terrainRow = (n: number, r5: boolean) => (r5 ? R5_TERRAINS : TERRAINS).find((x) => x.value === n) || TERRAINS[TERRAINS.length - 1];

export type Road = Pick<ChaseState, 'environment' | 'terrain' | 'maneuver' | 'stunt' | 'light' | 'visibility' | 'wind'>;
/** GM: the road of the Combat Turn. Difficulties are thresholds before the terrain (SR5 p. 199-204); Rigger 5.0 has the terrain only. */
export function RoadFields({ road, r5 = false, onChange }: { road: Road; r5?: boolean; onChange: (patch: Partial<Road>) => void }) {
  const steps = [...VEHICLE_THRESHOLDS.map((x) => x.value), 5, 6].map((n) => ({ value: String(n), label: difficulty(n) }));
  const levels = (k: 'light' | 'visibility' | 'wind') => ENV_LEVEL_LABELS[k].map((l, i) => ({ value: String(i), label: t(l) }));
  return (
    <div className="chase-road">
      {!r5 && <label><span>{t('Environment')}</span><Select value={road.environment} onChange={(e) => onChange({ environment: e as ChaseEnvironment })} options={(['speed', 'handling'] as ChaseEnvironment[]).map((e) => ({ value: e, label: t(ENV_LABEL[e]) }))} /></label>}
      <label title={t(terrainRow(road.terrain, r5).hint)}><span>{t('Terrain')}</span><Select value={String(terrainRow(road.terrain, r5).value)} onChange={(x) => onChange({ terrain: Number(x) })} options={(r5 ? R5_TERRAINS : TERRAINS).map((x) => ({ value: String(x.value), label: `${t(x.label)} +${x.value}` }))} /></label>
      <label title={r5 ? t('Threshold, with the terrain, of the test after a failed stunt or to land') : t('Threshold to gain or lose ground, and to regain control')}><span>{r5 ? t('Recovery difficulty') : t('Driving difficulty')}</span><Select value={String(road.maneuver ?? DEFAULT_MANEUVER)} onChange={(x) => onChange({ maneuver: Number(x) })} options={steps} /></label>
      {!r5 && <label title={t('Threshold of the quarry\'s stunts')}><span>{t('Stunt difficulty')}</span><Select value={String(road.stunt ?? DEFAULT_STUNT)} onChange={(x) => onChange({ stunt: Number(x) })} options={steps} /></label>}
      <label><span>{t('Light')}</span><Select value={String(road.light || 0)} onChange={(x) => onChange({ light: Number(x) })} options={levels('light')} /></label>
      <label><span>{t('Visibility')}</span><Select value={String(road.visibility || 0)} onChange={(x) => onChange({ visibility: Number(x) })} options={levels('visibility')} /></label>
      <label title={t('Ranged attacks only')}><span>{t('Wind')}</span><Select value={String(road.wind || 0)} onChange={(x) => onChange({ wind: Number(x) })} options={levels('wind')} /></label>
    </div>
  );
}
/** Name of a road: the ready-made ones are translated. */
export const roadName = (r: { id: string; name: string }): string => (isStarterRoad(r) ? t(r.name) : r.name);
/** A road in one line, for the players and the shared screen. */
export function roadText(c: Road, r5 = false): string {
  const terrain = terrainRow(c.terrain, r5);
  return [
    r5 ? '' : t('{env} environment', { env: t(ENV_LABEL[c.environment]) }),
    `${t('Terrain')}: ${t(terrain.label)} +${terrain.value}`,
    r5 ? '' : `${t('Driving difficulty')}: ${difficulty(c.maneuver ?? DEFAULT_MANEUVER)}`,
    r5 ? '' : `${t('Stunt difficulty')}: ${difficulty(c.stunt ?? DEFAULT_STUNT)}`,
    c.light ? t(ENV_LEVEL_LABELS.light[c.light]) : '',
    c.visibility ? t(ENV_LEVEL_LABELS.visibility[c.visibility]) : '',
    c.wind ? t(ENV_LEVEL_LABELS.wind[c.wind]) : '',
  ].filter(Boolean).join(' · ');
}
