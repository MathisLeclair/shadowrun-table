// « Place PCs » (GM): a token for every PC missing from the map, or the vehicle they are in (server: 20-maps maps/placePCs).
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';
import type { GameMap, GameView, MapId } from '../../../shared/types.ts';

/** Place every missing PC near `at` (else the entry region or the middle of the map), and say how many tokens were added. */
export function placePCs(mapId: MapId, at: { x: number; y: number } | null = null): void {
  send<string[]>('maps/placePCs', { mapId, ...at }).then((ids) => toast(ids?.length ? t('{n} token(s) placed', { n: ids.length }) : t('All PCs are already on the map')), () => {});
}

/** Where a PC stands for a map (GM view): on it or not, on foot or in a vehicle (the same rule as the server's). */
export function pcOnMap(game: GameView, map: GameMap, actorId: string): { onMap: boolean; riding: boolean } {
  const tokens = map.tokens || [];
  const onFoot = (m: GameMap, astral: boolean) => (m.tokens || []).some((x) => x.actorId === actorId && !x.vehicleId && (astral || !x.astral));
  const inside = map.interior || onFoot(map, false) ? null : Object.values(game.maps || {}).find((m) => m?.interior && onFoot(m, true))?.interior;
  return inside
    ? { onMap: tokens.some((x) => x.actorId === inside.actorId && x.vehicleId === inside.vehicleId), riding: true }
    : { onMap: onFoot(map, true), riding: false };
}
