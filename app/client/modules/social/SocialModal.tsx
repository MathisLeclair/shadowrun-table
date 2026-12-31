// Social test dialog (global, opened with openSocial()): speaker, target, test, what the speaker wants, desired result,
// Social Modifiers table rows, the speaker's own modifiers and switches, live pool / limit preview. A player's test goes
// to the GM (SocialPrompt); the GM sets the attitude and the target's side here and rolls at once.
// Server: social/start, social/resolve, social/drop (server/modules/37-social.ts).
import { useMemo, useState } from 'react';
import { Button, NumberInput, Select, TextInput, Toggle, Field } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { useUI } from '../../lib/ui-store.ts';
import { t, tn, tIfKnown, limitLabel, attrLabel } from '../../lib/i18n.ts';
import { attr } from '/shared/sr5.ts';
import { rollContext, derivedWithModifiers } from '/shared/modifiers.ts';
import { SOCIAL_SKILL_BY_ID, ATTITUDES, DESIRED_RESULTS, modifiersFor, attitudeOf, socialLines, claimSide, SOCIAL_MODIFIER_BY_ID, type SocialLine } from '/shared/social.ts';
import { Overlay, isGM, ownsActor } from '../sheet/common.tsx';
import { previewPool } from '../sheet/RollDialog.tsx';
import { useModifiers, poolModsOf, limitOf, sourceName, loadRollToggles, saveRollToggles } from '../sheet/modifiers-ui.tsx';
import { RollModifiersPanel, switchesOf, type PanelLine } from '../sheet/RollModifiersPanel.tsx';
import { BookRef } from '../books/BookRef.tsx';
import { closeSocial, socialSkillText, SOCIAL_SKILL_IDS, isSocialSkillId, SocialModRows, signed, type SocialDraft } from './common.tsx';
import { SocialResultView } from './SocialLine.tsx';
import type { Actor, Attitude, DesiredId, GameView, SocialModClaim, SocialSkillId, SocialTest, ViewActor } from '../../../shared/types.ts';
import type { RollPreset } from '../sheet/types.ts';

const MANUAL = '__manual';
const full = (a: ViewActor | null | undefined): Actor | null => (a && 'attributes' in a && a.attributes ? (a as Actor) : null);

/** The target actor a draft points at: an actor id, a token, or the user's current map target. */
function draftTarget(game: GameView, draft: SocialDraft, uiTarget: string | null): string {
  if (draft.targetActorId) return draft.targetActorId;
  const tokenId = draft.targetTokenId || uiTarget;
  if (!tokenId) return '';
  for (const m of Object.values(game.maps || {})) {
    const tok = (m.tokens || []).find((x) => x.id === tokenId);
    if (tok?.actorId && !tok.vehicleId) return tok.actorId;
  }
  return '';
}

/** Pool parts of a preview, with the named social lines. */
function Parts({ parts }: { parts: Array<[string, number]> }) {
  return <>{parts.map(([l, v], i) => <span key={i} className={'sh-rd-part' + (v < 0 ? ' bad' : '')}><span>{l}</span><b>{i > 0 && v >= 0 ? '+' : ''}{v}</b></span>)}</>;
}
const lineParts = (lines: SocialLine[]): Array<[string, number]> => lines.map((l): [string, number] => [termText(l.label), l.value]);
/** « attitude (Suspicious) » → translated term with its translated detail. */
function termText(label: string): string {
  const m = label.match(/^(.*\S)\s+\(([^()]*)\)$/);
  return m ? `${tIfKnown(m[1])} (${tIfKnown(m[2])})` : tIfKnown(label);
}

function SocialModal({ game, draft }: { game: GameView; draft: SocialDraft }) {
  const ui = useUI();
  const gm = isGM(game);
  const actors = Object.values(game.actors || {});
  const speakers = actors.filter((a) => full(a) && (gm || (game.me.characterIds || []).includes(a.id)));
  const pcFirst = (a: ViewActor, b: ViewActor) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'pc' ? -1 : 1);
  speakers.sort(pcFirst);
  const [initialTarget] = useState(() => draftTarget(game, draft, ui.targetTokenId));
  const [speakerId, setSpeakerId] = useState(() => {
    const want = draft.speakerId;
    if (want && speakers.some((a) => a.id === want)) return want;
    const others = speakers.filter((a) => a.id !== initialTarget);
    return others.find((a) => a.type === 'pc')?.id || others[0]?.id || '';
  });
  const [targetId, setTargetId] = useState(() => (initialTarget === speakerId ? '' : initialTarget));
  const [skill, setSkillRaw] = useState<SocialSkillId>(() => (isSocialSkillId(draft.skill) ? draft.skill : 'con'));
  const [intent, setIntent] = useState('');
  const [desired, setDesired] = useState<DesiredId>('noValue');
  const [mods, setMods] = useState<SocialModClaim[]>([]);
  const [modifier, setModifier] = useState(0);
  const [useSpec, setUseSpec] = useState(false);
  const [explode, setExplode] = useState(false);
  const [toggles, setToggles] = useState(() => new Set<string>(speakerId ? loadRollToggles(speakerId) : []));
  const [ignored, setIgnored] = useState(() => new Set<string>());
  // GM side
  const [attitudePick, setAttitude] = useState<Attitude | null>(null);
  const [remember, setRemember] = useState(false);
  const [crowd, setCrowd] = useState(0);
  const [targetModifier, setTargetModifier] = useState(0);
  const [manual, setManual] = useState({ name: '', pool: 6, limit: 0 });
  const [busy, setBusy] = useState(false);
  const [testId, setTestId] = useState<string | null>(null);

  const setSkill = (s: SocialSkillId) => {
    setSkillRaw(s);
    const allowed = new Set(modifiersFor(s).map((m) => m.id));
    setMods((list) => list.filter((c) => allowed.has(c.id)));
  };
  const speaker = full(game.actors?.[speakerId]);
  const isManual = gm && targetId === MANUAL;
  const targetView = !isManual && targetId ? game.actors?.[targetId] : null;
  const target = full(targetView);
  const targets = actors.filter((a) => a.id !== speakerId).sort(pcFirst);
  const def = SOCIAL_SKILL_BY_ID[skill];
  const storedAttitude = targetId && !isManual ? attitudeOf(game.social, targetId, speakerId) : 'neutral';
  const attitude: Attitude = attitudePick || storedAttitude;

  // Speaker preview: the same computation as the server (performRoll + socialLines).
  const sp = def.speaker;
  const preset: RollPreset = sp.skillId ? { skillId: sp.skillId } : { attr: sp.attr, attr2: sp.attr2, test: def.test };
  const prev = previewPool(speaker, preset, { useSpec });
  const smods = useModifiers(speaker, { game });
  const tmods = useModifiers(target, { game });
  const dm = useMemo(() => (speaker ? derivedWithModifiers(speaker, smods) : null), [speaker, smods]);
  const rctx = speaker ? rollContext(speaker, { skillId: sp.skillId, attr: sp.skillId ? undefined : sp.attr, attr2: sp.attr2, test: def.test }) : {};
  const opts = { conditions: [...toggles], ignore: [...ignored], isGM: gm };
  const pm = speaker ? poolModsOf(smods, rctx, opts) : { lines: [], total: 0 };
  const lim = speaker && sp.limit ? limitOf(speaker, sp.limit, smods, rctx, opts) : null;
  const lines = socialLines({ skill, desired, mods, attitude: gm ? attitude : 'neutral', crowd: gm ? crowd : 0 }, {
    speaker: { streetCred: speaker?.streetCred || 0, blunder: !!game.social?.blunders?.[speakerId] },
    target: target ? { streetCred: target.streetCred || 0, mods: tmods, blunder: !!game.social?.blunders?.[target.id] } : isManual ? {} : null,
  });
  const socialTotal = lines.speaker.reduce((n, l) => n + l.value, 0);
  const wounds = dm && dm.woundModifier < 0 ? dm.woundModifier : 0;
  const edgeMax = speaker ? attr(speaker, 'EDG') : 0;
  const canEdge = !!speaker && ownsActor(game, speaker.id) && (speaker.edge?.current || 0) > 0;
  const total = Math.max(0, prev.pool + pm.total + socialTotal + modifier + wounds + (explode && canEdge ? edgeMax : 0));
  const panelLines: PanelLine[] = [...pm.lines.map((l) => ({ ...l, kind: 'pool' as const })), ...(lim?.lines || []).map((l) => ({ ...l, kind: 'limit' as const }))];
  const switches = switchesOf(panelLines);
  const setToggle = (k: string, on: boolean) => {
    const next = new Set(toggles);
    if (on) next.add(k);
    else next.delete(k);
    setToggles(next);
    if (speakerId) saveRollToggles(speakerId, [...next]);
  };
  const setIgnore = (id: string, off: boolean) => {
    const next = new Set(ignored);
    if (off) next.add(id);
    else next.delete(id);
    setIgnored(next);
  };

  // GM: the target's pool (their skill / attributes, own modifiers, social lines, crowd, wounds).
  const targetPreview = useMemo(() => {
    if (!gm) return null;
    if (isManual) return { pool: Math.max(0, manual.pool + lines.target.reduce((n, l) => n + l.value, 0) + targetModifier), limit: manual.limit ? manual.limit + crowd : null };
    if (!target) return null;
    const tg = def.target;
    const tp: RollPreset = tg.skillId ? { skillId: tg.skillId, attr: tg.attr } : { attr: tg.attr, attr2: tg.attr2 };
    const tprev = previewPool(target, tp);
    const tctx = rollContext(target, { skillId: tg.skillId, attr: tg.attr, attr2: tg.skillId ? undefined : tg.attr2 });
    const own = poolModsOf(tmods, tctx, { isGM: true }).total;
    const tw = derivedWithModifiers(target, tmods).woundModifier || 0;
    const tl = tg.limit && tg.skillId ? limitOf(target, tg.limit, tmods, tctx, {}).total : null;
    return { pool: Math.max(0, tprev.pool + own + lines.target.reduce((n, l) => n + l.value, 0) + targetModifier + Math.min(0, tw)), limit: tl === null ? null : Math.max(1, tl) + lines.targetLimit.reduce((n, l) => n + l.value, 0) };
  }, [gm, isManual, manual, target, tmods, def, lines.target, lines.targetLimit, targetModifier, crowd]);

  const live: SocialTest | undefined = testId ? (game.social?.tests || []).find((x) => x.id === testId) : undefined;
  const ready = !!speaker && (isManual ? !!manual.name.trim() : !!targetId) && total > 0 && !prev.impossible;

  const submit = async () => {
    setBusy(true);
    try {
      const speakerMods = gm ? mods : mods.filter((c) => claimSide(SOCIAL_MODIFIER_BY_ID[c.id], c) === 'speaker');
      const payload: Record<string, unknown> = {
        speakerId, skill, intent, desired, mods: speakerMods, modifier, useSpec, explode: explode && canEdge, conditions: [...toggles], ignore: [...ignored],
        ...(isManual ? { manual: { name: manual.name.trim(), pool: manual.pool, limit: manual.limit || null } } : { targetActorId: targetId }),
      };
      const r = await send<{ testId: string }>('social/start', payload);
      setTestId(r.testId);
      if (gm) await send('social/resolve', { testId: r.testId, ...(def.table ? { attitude, remember: remember && !isManual } : {}), crowd, targetModifier });
    } catch {
      /* toast already shown */
    } finally {
      setBusy(false);
    }
  };
  const drop = () => (testId ? send('social/drop', { testId }).catch(() => {}) : undefined);

  const optionsOf = (list: ViewActor[]) => list.map((a) => ({ value: a.id, label: a.name + (a.type === 'npc' ? ` (${t('NPC')})` : '') }));
  const locked = !!testId;
  return <Overlay title={t('Social test')} onClose={closeSocial} width={600}>
    <div className="social-modal sh-rd">
      <div className="social-grid">
        <Field label={t('Speaker')}>
          <Select value={speakerId} disabled={locked} onChange={(v) => { setSpeakerId(v); if (v === targetId) setTargetId(''); setToggles(new Set(loadRollToggles(v))); setIgnored(new Set()); }} options={speakers.length ? optionsOf(speakers) : [{ value: '', label: t('— no character —') }]} />
        </Field>
        <Field label={t('Target')}>
          <Select value={targetId} disabled={locked} onChange={(v) => { setTargetId(v); setAttitude(null); }} options={[{ value: '', label: t('— choose —') }, ...optionsOf(targets), ...(gm ? [{ value: MANUAL, label: t('Someone else (enter a pool)…') }] : [])]} />
        </Field>
        <Field label={t('Test')}>
          <div className="row gap-s">
            <Select value={skill} disabled={locked} onChange={(v) => setSkill(v as SocialSkillId)} options={SOCIAL_SKILL_IDS.map((id) => ({ value: id, label: socialSkillText(id) }))} />
            <BookRef source={def.source} page={def.page} />
          </div>
        </Field>
        {def.table && <Field label={t('Desired result')}>
          <Select value={desired} disabled={locked} onChange={(v) => setDesired(v as DesiredId)} options={DESIRED_RESULTS.map((d) => ({ value: d.id, label: `${t(d.label)} (${signed(d.value)})` }))} />
        </Field>}
      </div>
      {isManual && !locked && <div className="social-grid">
        <Field label={t('Name')}><TextInput live value={manual.name} onChange={(v) => setManual({ ...manual, name: v })} placeholder={t('Bouncer, crowd leader…')} /></Field>
        <Field label={t('Dice pool')}><NumberInput small value={manual.pool} min={0} max={40} onChange={(v) => setManual({ ...manual, pool: v })} /></Field>
        <Field label={t('Limit (0 = none)')}><NumberInput small value={manual.limit} min={0} max={20} onChange={(v) => setManual({ ...manual, limit: v })} /></Field>
      </div>}
      <div className="social-oppose faint small">
        {t('Opposed by {pool}', { pool: opposedText(skill) })}
      </div>
      <TextInput live value={intent} onChange={setIntent} placeholder={t('What does the speaker want? (shown to the GM)')} disabled={locked} />
      {def.table && <div className="row wrap gap-s social-attitude">
        <span className="field-label">{t('NPC attitude')}</span>
        {gm
          ? <>
            <Select value={attitude} disabled={locked || isManual} onChange={(v) => setAttitude(v as Attitude)} options={ATTITUDES.map((a) => ({ value: a.id, label: `${t(a.label)} (${signed(a.value)})` }))} />
            {!isManual && target?.type === 'npc' && <Toggle value={remember} onChange={setRemember} label={t('Remember')} title={t('Store this attitude toward the speaker')} />}
          </>
          : <span className="muted small">{t('the GM decides')}</span>}
      </div>}
      <SocialModRows skill={skill} mods={mods} onChange={setMods} gm={gm} disabled={locked} />
      {gm && !locked && <div className="social-grid">
        {def.table && <Field label={t('Crowd backing the target')}><NumberInput small value={crowd} min={0} max={50} onChange={setCrowd} /></Field>}
        <Field label={t('Target modifier')}><NumberInput small value={targetModifier} min={-20} max={20} onChange={setTargetModifier} /></Field>
      </div>}
      {!locked && <RollModifiersPanel lines={panelLines} switches={switches} toggles={toggles} onToggle={setToggle} onIgnore={setIgnore} gm={gm} />}
      {!locked && <div className="sh-rd-grid">
        <Field label={t('Edit')}><NumberInput value={modifier} min={-10} max={10} onChange={setModifier} /></Field>
        <div className="col gap-s">
          {prev.spec && <Toggle value={useSpec} onChange={setUseSpec} label={t('Specialization ({spec}) +2', { spec: prev.spec })} />}
          {canEdge && <Toggle value={explode} onChange={setExplode} label={t('Push the Limit (+{n} dice, rule of six) — Edge {left}/{max}', { n: edgeMax, left: speaker?.edge?.current ?? 0, max: edgeMax })} />}
        </div>
      </div>}
      {!locked && <div className="sh-rd-breakdown">
        <Parts parts={prev.parts} />
        {pm.lines.filter((l) => l.state === 'applied').map((l) => <span className={'sh-rd-part mod' + ((l.value ?? 0) < 0 ? ' bad' : '')} key={l.mod.id}><span>{sourceName(l.mod.source)}</span><b>{(l.value ?? 0) >= 0 ? '+' : ''}{l.value}</b></span>)}
        <Parts parts={lineParts(lines.speaker)} />
        {modifier ? <span className="sh-rd-part"><span>{t('mod.')}</span><b>{signed(modifier)}</b></span> : null}{wounds ? <span className="sh-rd-part bad"><span>{t('wounds')}</span><b>{wounds}</b></span> : null}{explode && canEdge ? <span className="sh-rd-part edge"><span>{t('Edge')}</span><b>+{edgeMax}</b></span> : null}
        <span className="sh-rd-total">{tn(total, '= {n} die', '= {n} dice')}</span>
        {lim && lim.total !== null && !(explode && canEdge) ? <span className="faint small">{limitLabel(sp.limit || 'social')} {Math.max(1, lim.total)}</span> : null}
      </div>}
      {!gm && !locked && mods.some((c) => c.id === 'subjectStreetCred') && <div className="faint small">{t('The target’s Street Cred is counted by the server.')}</div>}
      {gm && !locked && targetPreview && <div className="social-target-preview small">
        {t('Target: {n} dice', { n: targetPreview.pool })}{targetPreview.limit !== null ? ` · ${t('limit {n}', { n: targetPreview.limit })}` : ''}
        {lines.target.length > 0 && <span className="faint"> ({lineParts(lines.target).map(([l, v]) => `${l} ${signed(v)}`).join(', ')})</span>}
      </div>}
      {prev.impossible && <div className="error small">{t('Untrained skill: it can\'t be used by defaulting.')}</div>}
      {live && live.status === 'gm' && <div className="social-waiting">
        <span className="cyan">{t('Sent to the GM: waiting for their decision.')}</span>
        <Button small variant="ghost" onClick={drop}>{t('Withdraw')}</Button>
      </div>}
      {live && live.status === 'dropped' && <div className="muted small">{t('This test was dropped.')}</div>}
      {live && live.result && <SocialResultView game={game} test={live} />}
      <div className="row spread wrap">
        <span />
        <div className="row">
          <Button variant="ghost" onClick={closeSocial}>{t('Close')}</Button>
          {!locked && <Button variant="primary" disabled={busy || !ready} onClick={submit}>
            {gm ? tn(total, 'Roll {n} die', 'Roll {n} dice') : t('Ask the GM')}
          </Button>}
        </div>
      </div>
    </div>
  </Overlay>;
}

/** « Perception + Charisma [Social] » of the target's side. */
function opposedText(skill: SocialSkillId): string {
  const tg = SOCIAL_SKILL_BY_ID[skill].target;
  const parts = [tg.skillId ? socialSkillText(tg.skillId) : null, attrLabel(tg.attr), tg.attr2 ? attrLabel(tg.attr2) : null].filter(Boolean).join(' + ');
  return tg.limit ? `${parts} [${limitLabel(tg.limit)}]` : parts;
}

/** Global component: the social test dialog, when a draft is open (ui-store `socialDraft`). */
export default function SocialModalHost({ game }: GameProps) {
  const ui = useUI();
  const draft = ui.socialDraft as SocialDraft | null | undefined;
  if (!draft || game.me?.role === 'display') return null;
  return <SocialModal key={JSON.stringify(draft)} game={game} draft={draft} />;
}
