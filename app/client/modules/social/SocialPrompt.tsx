// GM prompt (global): the oldest social test a player asked for. The GM sees the speaker's claims and intent, confirms the
// NPC's attitude (the stored one preselected; « Remember » writes it back), the desired result, the target-side rows, the
// crowd backing the target and a target modifier, then rolls both sides — or drops the test, or leaves it for later.
// Server: social/resolve, social/drop (server/modules/37-social.ts).
import { useState } from 'react';
import { Button, NumberInput, Select, Toggle, Field } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { t, tn } from '../../lib/i18n.ts';
import { ATTITUDES, DESIRED_RESULTS, SOCIAL_SKILL_BY_ID } from '/shared/social.ts';
import { Overlay } from '../sheet/common.tsx';
import { BookRef } from '../books/BookRef.tsx';
import { SocialModRows, socialSkillText, targetText, signed } from './common.tsx';
import type { Attitude, DesiredId, GameView, SocialModClaim, SocialTest } from '../../../shared/types.ts';
import './social.css';

function PromptDialog({ game, test, count, onLater }: { game: GameView; test: SocialTest; count: number; onLater: () => void }) {
  const def = SOCIAL_SKILL_BY_ID[test.skill];
  const speaker = game.actors?.[test.speakerId]?.name || '?';
  const target = targetText(game, test);
  const npcTarget = 'actorId' in test.target && game.actors?.[test.target.actorId]?.type === 'npc';
  const [attitude, setAttitude] = useState<Attitude>(test.attitude || 'neutral');
  const [remember, setRemember] = useState(false);
  const [desired, setDesired] = useState<DesiredId>(test.desired || 'noValue');
  const [mods, setMods] = useState<SocialModClaim[]>(test.mods || []);
  const [crowd, setCrowd] = useState(test.crowd || 0);
  const [targetModifier, setTargetModifier] = useState(test.targetModifier || 0);
  const [busy, setBusy] = useState(false);
  const run = async (type: 'social/resolve' | 'social/drop') => {
    setBusy(true);
    try {
      await send(type, type === 'social/drop' ? { testId: test.id } : { testId: test.id, attitude, remember: remember && npcTarget, desired, mods, crowd, targetModifier });
    } catch {
      /* toast already shown */
    } finally {
      setBusy(false);
    }
  };
  const author = game.users?.[test.userId]?.name;
  return <Overlay title={t('Social test — {speaker}', { speaker })} onClose={onLater} width={560} actions={count > 1 ? <span className="faint small">{t('{n} waiting', { n: count })}</span> : null}>
    <div className="social-modal social-prompt">
      <div>
        <b>{speaker}</b>{' '}{t('uses {skill} on {target}', { skill: socialSkillText(test.skill), target })}{' '}<BookRef source={def.source} page={def.page} />
        {author ? <span className="faint small"> · {t('asked by {player}', { player: author })}</span> : null}
      </div>
      {test.intent ? <blockquote className="social-intent">{test.intent}</blockquote> : <div className="faint small">{t('No intent given.')}</div>}
      {(test.modifier || test.useSpec || test.explode || (test.conditions || []).length > 0) && <div className="row wrap gap-s small">
        {test.modifier ? <span className="badge">{t('mod.')} {signed(test.modifier)}</span> : null}{test.useSpec ? <span className="badge badge-cyan">{t('specialization')}</span> : null}{test.explode ? <span className="badge badge-magenta">{t('Push the Limit')}</span> : null}{(test.conditions || []).length ? <span className="badge">{tn((test.conditions || []).length, '{n} switch on', '{n} switches on')}</span> : null}
      </div>}
      {def.table && <div className="social-grid">
        <Field label={t('NPC attitude')}>
          <div className="row gap-s">
            <Select value={attitude} onChange={(v) => setAttitude(v as Attitude)} options={ATTITUDES.map((a) => ({ value: a.id, label: `${t(a.label)} (${signed(a.value)})` }))} />
            {npcTarget && <Toggle value={remember} onChange={setRemember} label={t('Remember')} title={t('Store this attitude toward the speaker')} />}
          </div>
        </Field>
        <Field label={t('Desired result')}>
          <Select value={desired} onChange={(v) => setDesired(v as DesiredId)} options={DESIRED_RESULTS.map((d) => ({ value: d.id, label: `${t(d.label)} (${signed(d.value)})` }))} />
        </Field>
      </div>}
      <SocialModRows skill={test.skill} mods={mods} onChange={setMods} gm />
      <div className="social-grid">
        {def.table && <Field label={t('Crowd backing the target')}><NumberInput small value={crowd} min={0} max={50} onChange={setCrowd} /></Field>}
        <Field label={t('Target modifier')}><NumberInput small value={targetModifier} min={-20} max={20} onChange={setTargetModifier} /></Field>
      </div>
      <div className="row gap-s">
        <Button variant="primary" disabled={busy} onClick={() => run('social/resolve')}>{t('Roll both sides')}</Button>
        <Button disabled={busy} onClick={onLater}>{t('Later')}</Button>
        <span className="grow" />
        <Button variant="danger" disabled={busy} onClick={() => run('social/drop')} title={t('No test: the player is told it was dropped')}>{t('Drop')}</Button>
      </div>
    </div>
  </Overlay>;
}

/** Global component: shows the GM the oldest social test waiting for a decision. */
export default function SocialPrompt({ game }: GameProps) {
  const [later, setLater] = useState<string[]>([]);
  if (game.me?.role !== 'gm') return null;
  const waiting = (game.social?.tests || []).filter((x) => x.status === 'gm' && !later.includes(x.id)).sort((a, b) => a.ts - b.ts);
  const test = waiting[0];
  if (!test) return null;
  return <PromptDialog key={test.id} game={game} test={test} count={waiting.length} onLater={() => setLater((l) => [...l, test.id])} />;
}
