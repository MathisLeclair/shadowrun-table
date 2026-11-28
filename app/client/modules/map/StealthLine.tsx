// Log line of a Sneaking check (LogDock: roll.stealth): « 🥷 Sneaking — 4 hits » under the sneaker's roll, with where the
// check stands (waiting for the GM, hidden, spotted); an observer's roll (GM only) names the sneaker it was rolled against.
import { t, tn } from '../../lib/i18n.ts';
import type { GameView, RollRecord } from '../../../shared/types.ts';

export function StealthLine({ game, roll }: { game: GameView; roll: { stealth?: RollRecord['stealth']; hits?: number } }) {
  const info = roll.stealth;
  if (!info) return null;
  const check = (game.stealth?.checks || []).find((c) => c.id === info.checkId);
  if (info.side === 'observer') {
    const name = check ? game.maps?.[check.mapId]?.tokens?.find((x) => x.id === check.tokenId)?.name || game.actors?.[check.actorId]?.name : null;
    return <div className="map-stealth-line small faint">👁 {name ? t('Perception vs Sneaking ({name})', { name }) : t('Perception vs Sneaking')}</div>;
  }
  const status = !check ? null
    : check.status === 'done' ? (check.outcome === 'hidden' ? t('hidden') : t('spotted'))
      : check.status === 'dropped' ? t('dropped') : t('waiting for the GM');
  return <div className="map-stealth-line small">
    🥷 {t('Sneaking')} — {tn(roll.hits ?? 0, '{n} hit', '{n} hits')}{status ? <span className="faint"> · {status}</span> : null}
  </div>;
}
