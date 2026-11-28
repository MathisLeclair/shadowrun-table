// Result card of a social test: both sides' hits, net hits, what follows (Etiquette attitude change, social blunder) and,
// for the GM, the « Move attitude toward Enemy » button after an Etiquette critical glitch. Shown under the speaker's roll in
// the log (LogDock: roll.social) and in the social dialog once the test is rolled.
import { Button } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t, tn } from '../../lib/i18n.ts';
import { attitudeOf, attitudeStep, socialOutcome, SOCIAL_HINTS } from '/shared/social.ts';
import { isGM } from '../sheet/common.tsx';
import { attitudeText, socialSkillText, targetText } from './common.tsx';
import type { GameView, RollRecord, SocialTest } from '../../../shared/types.ts';
import './social.css';

export function SocialResultView({ game, test }: { game: GameView; test: SocialTest }) {
  const r = test.result;
  if (!r) return null;
  const gm = isGM(game);
  const speaker = game.actors?.[test.speakerId]?.name || '?';
  const target = targetText(game, test);
  const out = socialOutcome(test, r);
  const npcId = 'actorId' in test.target ? test.target.actorId : null;
  const current = npcId ? attitudeOf(game.social, npcId, test.speakerId) : null;
  const worse = current ? attitudeStep(current, -1) : null;
  const moveDown = () => (npcId && worse ? send('social/setAttitude', { npcId, speakerId: test.speakerId, attitude: worse }).catch(() => {}) : undefined);
  return <div className={'social-result' + (r.net > 0 ? ' success' : ' failure')}>
    <div className="social-result-head">
      <span className="small">{t('{speaker} — {skill} vs {target}', { speaker, skill: socialSkillText(test.skill), target })}</span>
      <span className="social-result-score mono">{r.speakerHits} – {r.targetHits}</span>
      <b className="social-result-net">{r.net > 0 ? tn(r.net, '{n} net hit', '{n} net hits') : t('no net hits')}</b>
    </div>
    {test.intent && <div className="faint small">« {test.intent} »</div>}
    <ul className="social-hints small">
      {out.hints.filter((h) => gm || h !== SOCIAL_HINTS.etiquetteUp).map((h) => <li key={h}>{t(h)}</li>)}
    </ul>
    {gm && r.attitudeAfter && <div className="small amber">{t('{npc}’s attitude toward {speaker}: {before} → {after}', { npc: target, speaker, before: attitudeText(r.attitudeBefore), after: attitudeText(r.attitudeAfter) })}</div>}
    {gm && test.skill === 'etiquette' && r.critGlitch && npcId && current && current !== 'enemy' && <Button small variant="danger" onClick={moveDown}>
      {t('Move attitude toward Enemy ({from} → {to})', { from: attitudeText(current), to: attitudeText(worse) })}
    </Button>}
  </div>;
}

/** Log card under a social roll: the speaker's roll shows the outcome once the test is rolled. */
export function SocialLine({ game, roll }: { game: GameView; roll: Pick<RollRecord, 'social'> }) {
  const info = roll.social;
  if (!info || info.side !== 'speaker') return null;
  const test = (game.social?.tests || []).find((x) => x.id === info.testId);
  if (!test?.result) return null;
  return <SocialResultView game={game} test={test} />;
}
