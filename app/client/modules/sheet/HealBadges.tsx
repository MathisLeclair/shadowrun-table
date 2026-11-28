// Condition monitor healing state (34-heal, actor.treatment): bleeding out (with its interval), stabilized, First Aid done, Medicine
// dice, plus « Treat » (owner / GM) and the GM's « Bleed » and « Stop care » buttons. Players only receive their own record.
import { Button, Badge } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { attr } from '/shared/sr5.ts';
import { isBleedingOut } from '/shared/healing.ts';
import { TreatButton } from './HealDialog.tsx';
import type { Actor, GameView } from '../../../shared/types.ts';
import './heal.css';

export function HealthBadges({ game, actor, canTreat, gm }: { game: GameView; actor: Actor; canTreat: boolean; gm: boolean }) {
  const c = actor.condition || { physical: 0, stun: 0, overflow: 0 };
  const tr = actor.treatment;
  const wounded = !!(c.physical || c.stun || c.overflow);
  const bleeding = isBleedingOut(c, tr);
  if (!wounded && !tr) return null;
  return <div className="row wrap gap-s heal-badges">
    {bleeding && <Badge color="red" title={t('Overflow damage: one more box every Body minutes until stabilized (SR5 p. 209)')}>
      {t('Bleeding out: +1 box every {n} min', { n: Math.max(1, attr(actor, 'BOD')) })}
    </Badge>}
    {bleeding && gm && <Button small variant="ghost" title={t('One bleeding box now (outside combat there is no clock)')} onClick={() => send('heal/bleed', { actorId: actor.id }).catch(() => {})}>{t('Bleed')}</Button>}
    {tr?.stabilized && c.overflow > 0 && <Badge color="green">{t('Stabilized')}</Badge>}
    {tr?.firstAid && <Badge color="cyan" title={t('First Aid works once per set of wounds (SR5 p. 206)')}>{t('First Aid done')}</Badge>}
    {tr?.magicHeal && <Badge color="magenta">{t('Healed by magic')}</Badge>}
    {tr?.medicine && <Badge color="cyan" title={t('Medicine by {name}: dice added to the healing tests', { name: tr.medicine.byName })}>{t('Medicine +{n} dice', { n: tr.medicine.dice })}</Badge>}
    {tr?.medicine && gm && <Button small variant="ghost" title={t('The doctor stopped tending the patient (SR5 p. 208)')} onClick={() => send('heal/clearMedicine', { actorId: actor.id }).catch(() => {})}>{t('Stop care')}</Button>}
    {tr?.skipDays ? <Badge color="amber">{t('{n} rest day(s) lost to glitches', { n: tr.skipDays })}</Badge> : null}
    {canTreat && wounded && <TreatButton game={game} actor={actor} />}
  </div>;
}
