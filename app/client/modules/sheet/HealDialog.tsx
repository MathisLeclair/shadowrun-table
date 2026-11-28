// Healing dialog (34-heal; rules in shared/healing.ts, the server stays the authority): First Aid, stabilization or Medicine on
// yourself, the targeted token or an adjacent one. Opened from « Treat » on the condition monitor, the medkit's « Use ▾ » menu
// and the combat dock's « Gear ▾ » menu. Tests the rules refuse are shown disabled with the reason.
import { useState } from 'react';
import { Button, NumberInput, Toggle, Field } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast, useUI } from '../../lib/ui-store.ts';
import { t, tk } from '../../lib/i18n.ts';
import { Overlay, itemLabel } from './common.tsx';
import { targetOptions, usesInfo } from './gear-actions.tsx';
import { attackMap } from '../combat/attack-common.ts';
import { BookRef } from '../books/BookRef.tsx';
import { FIRST_AID_ACTION, MEDICINE_ACTION, STABILIZE_ACTION, gearRating, isMedkit, usesLeft } from '/shared/gear-actions.ts';
import {
  HEAL_CONDITIONS, HEAL_CONDITION_LABELS, FULL_BODY_ARMOR, firstAidRefusal, healingLines, isBleedingOut, medicineRefusal, stabilizeRefusal,
  type HealCondition,
} from '/shared/healing.ts';
import type { Actor, GameView, Gear, I18nMessage, PhaseActionType } from '../../../shared/types.ts';
import './heal.css';

export type HealTest = 'firstAid' | 'stabilize' | 'medicine';
const TESTS: Array<{ id: HealTest; label: string; action: string; source: string; page: number }> = [
  { id: 'firstAid', label: FIRST_AID_ACTION.label, action: 'heal/firstAid', source: 'SR5', page: 205 },
  { id: 'stabilize', label: STABILIZE_ACTION.label, action: 'heal/stabilize', source: 'SR5', page: 209 },
  { id: 'medicine', label: MEDICINE_ACTION.label, action: 'heal/medicine', source: 'SR5', page: 207 },
];
/** Labels of the automatic lines (healingLines). */
const LINE_LABELS: Record<string, string> = {
  'conditions average': tk('Average conditions'), 'conditions poor': tk('Poor conditions'), 'conditions bad': tk('Bad conditions'), 'conditions terrible': tk('Terrible conditions'),
  'no supplies': tk('No supplies (empty medkit)'), 'improvised supplies': tk('Improvised supplies'), remote: tk('Remote treatment'), uncooperative: tk('Uncooperative patient'),
  'Awakened / Emerged': tk('Awakened or Emerged patient'), implants: tk('Implants (Essence lost)'),
};

/** Reply of heal/* (gear/use shape). */
interface HealReply {
  actionId: string;
  result?: { message?: I18nMessage; [k: string]: unknown };
  spent?: { type: PhaseActionType; over: boolean; reason: string | null };
}

/** The tests the rules refuse now, with the reason (null: allowed). The patient's record is only known to its owner and the GM. */
function refusals(game: GameView, patient: Actor | null, inFight: boolean, hasMedkit: boolean): Record<HealTest, string | null> {
  const full = patient && patient.condition ? patient : null;
  const tr = full?.treatment;
  const daysNow = Number(game.training?.daysElapsed) || 0;
  return {
    firstAid: !hasMedkit ? tk('Needs a medkit (even an empty one)') : full ? firstAidRefusal(tr, { daysNow, bleeding: isBleedingOut(full.condition, tr) }) : null,
    stabilize: full ? stabilizeRefusal(full.condition, tr) : null,
    medicine: medicineRefusal(tr, { inCombat: inFight }),
  };
}

export function HealDialog({ game, actor, item: given, test: initial, onClose }: { game: GameView; actor: Actor; item?: Gear | null; test?: HealTest; onClose: () => void }) {
  const ui = useUI();
  const gm = game.me?.role === 'gm';
  const medkits = (actor.gear || []).filter((g) => g && isMedkit(g));
  const [gearId, setGearId] = useState<string>(given?.id || medkits[0]?.id || '');
  const item = medkits.find((g) => g.id === gearId) || null;
  const targets = targetOptions(game, actor, FIRST_AID_ACTION, ui.targetTokenId || null);
  const [target, setTarget] = useState<string>(targets[0]?.value || actor.id);
  const patient = (game.actors[target] as Actor | undefined) || null;
  const fight = !!game.combat?.active && (game.combat.entries || []).some((e) => e.actorId === actor.id && !e.out);
  const refused = refusals(game, patient, fight, !!item);
  const firstAllowed = TESTS.find((x) => !refused[x.id])?.id || 'firstAid';
  const [test, setTest] = useState<HealTest>(initial && !refused[initial] ? initial : firstAllowed);
  const [type, setType] = useState<'P' | 'S'>('P');
  const [conditions, setConditions] = useState<HealCondition>(fight ? 'bad' : 'poor');
  const [improvised, setImprovised] = useState(false);
  const [remote, setRemote] = useState(false);
  const [uncooperative, setUncooperative] = useState(false);
  const [unattended, setUnattended] = useState(false);
  const [skill, setSkill] = useState<'first_aid' | 'medicine'>('first_aid');
  const [force, setForce] = useState(false);
  const [modifier, setModifier] = useState(0);
  const [edge, setEdge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<HealReply | null>(null);
  const def = TESTS.find((x) => x.id === test)!;
  const uses = item ? usesInfo(item) : null;
  const empty = !item || (usesLeft(item) ?? 1) < 1;
  // A wireless medkit with supplies can run the test alone (SR5 p. 450): Rating × 2 [Rating], no healer skill or wounds.
  const canAlone = !!item && !item.wirelessOff && !empty;
  const alone = canAlone && unattended;
  const kitRating = item ? gearRating(item) : 0;
  const fullBody = !!patient && 'armor' in patient && (patient.armor || []).some((a) => a?.equipped && FULL_BODY_ARMOR.test(String(a.name || '')));
  const lines = healingLines({
    conditions, supplies: !empty ? 'kit' : improvised ? 'improvised' : 'none', remote: remote && !alone, uncooperative,
    patient: patient && 'attributes' in patient ? { MAG: Number(patient.attributes?.MAG) || 0, RES: Number(patient.attributes?.RES) || 0, ESS: patient.attributes?.ESS } : {},
  });
  const tr = patient && 'treatment' in patient ? patient.treatment : undefined;
  const tries = test === 'stabilize' ? Number(tr?.stabilizeTries) || 0 : 0;
  const blocked = refused[test] && !(test === 'firstAid' && force && gm && !/Bleeding|medkit/i.test(refused[test] || ''));
  const go = async () => {
    setBusy(true);
    try {
      const r = await send<HealReply>(def.action, {
        actorId: actor.id, ...(target && target !== actor.id ? { targetActorId: target } : {}), ...(item ? { gearId: item.id } : {}),
        mapId: attackMap(game)?.id || null, conditions, improvised, remote, uncooperative, modifier, explode: edge,
        ...(test === 'firstAid' ? { type, ...(gm && force ? { force: true } : {}) } : {}),
        ...(test === 'stabilize' ? { skill } : {}),
        ...(alone ? { unattended: true } : {}),
      });
      setReply(r);
      if (r.spent?.over) toast(t('Over what an Action Phase allows (1 Free + 2 Simple or 1 Complex, one attack)'), 'warn');
    } catch {}
    setBusy(false);
  };
  return <Overlay title={t('Treat — {name}', { name: patient?.name || actor.name })} onClose={onClose} width={480}>
    <div className="col gap-s heal-dialog">
      {targets.length > 1 && <Field label={t('Patient')}>
        <select className="input" value={target} onChange={(e) => setTarget(e.target.value)} disabled={!!reply}>
          {targets.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </Field>}
      <div className="row wrap gap-s heal-tests" role="radiogroup" aria-label={t('Test')}>
        {TESTS.map((x) => <button type="button" key={x.id} role="radio" aria-checked={test === x.id} disabled={!!reply || (!!refused[x.id] && !(x.id === 'firstAid' && gm))}
          className={'heal-test' + (test === x.id ? ' active' : '') + (refused[x.id] ? ' refused' : '')} title={refused[x.id] ? t(refused[x.id]!) : ''} onClick={() => setTest(x.id)}>
          {t(x.label)}{refused[x.id] ? <span className="heal-reason">{t(refused[x.id]!)}</span> : null}
        </button>)}
        <BookRef source={def.source} page={def.page} />
      </div>
      <div className="row wrap gap-s">
        <Field label={t('Medkit')}>
          <select className="input" value={gearId} onChange={(e) => setGearId(e.target.value)} disabled={!!reply}>
            {test !== 'firstAid' && <option value="">{t('No medkit')}</option>}
            {medkits.map((g) => <option key={g.id} value={g.id}>{itemLabel(g)}{usesInfo(g) ? ` — ${usesInfo(g)!.text}` : ''}</option>)}
          </select>
        </Field>
        <Field label={t('Conditions')}>
          <select className="input" value={conditions} onChange={(e) => setConditions(e.target.value as HealCondition)} disabled={!!reply}>
            {(Object.keys(HEAL_CONDITIONS) as HealCondition[]).map((k) => <option key={k} value={k}>{t(HEAL_CONDITION_LABELS[k])} ({HEAL_CONDITIONS[k] || '±0'})</option>)}
          </select>
        </Field>
        {test === 'firstAid' && <Field label={t('Damage')}>
          <select className="input" value={type} onChange={(e) => setType(e.target.value === 'S' ? 'S' : 'P')} disabled={!!reply}>
            <option value="P">{t('Physical')}</option>
            <option value="S">{t('Stun')}</option>
          </select>
        </Field>}
        {test === 'stabilize' && !alone && <Field label={t('Skill')}>
          <select className="input" value={skill} onChange={(e) => setSkill(e.target.value === 'medicine' ? 'medicine' : 'first_aid')} disabled={!!reply}>
            <option value="first_aid">{t('First Aid')}</option>
            <option value="medicine">{t('Medicine')}</option>
          </select>
        </Field>}
      </div>
      {uses && <div className={'small mono' + (uses.left < 1 ? ' red' : '')}>{uses.left < 1 ? t('{uses} — empty: no supplies (−3)', { uses: uses.text }) : uses.text}</div>}
      {!reply && <div className="row wrap gap-s">
        {empty && <Toggle value={improvised} onChange={setImprovised} label={t('Improvised supplies')} />}
        {!alone && <Toggle value={remote} onChange={setRemote} label={t('Remote treatment')} />}
        <Toggle value={uncooperative} onChange={setUncooperative} label={t('Uncooperative patient')} />
        {canAlone && <Toggle value={unattended} onChange={setUnattended} label={t('Unattended (the medkit alone)')} />}
        {test === 'firstAid' && gm && <Toggle value={force} onChange={setForce} label={t('Ignore the one-hour window (GM)')} />}
      </div>}
      <div className="heal-lines small">
        {lines.map((l) => <div key={l.label} className="row heal-line"><span>{t(LINE_LABELS[l.label] || l.label)}</span><span className="mono">{l.value}</span></div>)}
        {tries > 0 && <div className="row heal-line"><span>{t('Earlier attempts')}</span><span className="mono">{-2 * tries}</span></div>}
        {test === 'firstAid' && fullBody && <div className="row heal-line"><span>{t('Full-body armor: boxes halved')}</span><span className="mono">½</span></div>}
        {alone
          ? <div className="faint">{t('The medkit rolls alone: {pool} dice [{limit}], without your skill or wound modifiers.', { pool: kitRating * 2, limit: kitRating })}</div>
          : <div className="faint">{t('Your wound modifiers apply. Assistance is a teamwork test.')}</div>}
      </div>
      {!reply && <div className="row wrap gap-s">
        <Field label={t('Modifier')}><NumberInput value={modifier} onChange={setModifier} min={-30} max={30} small /></Field>
        <Toggle value={edge} onChange={setEdge} label={t('Push the Limit (Edge)')} />
      </div>}
      {reply && <div className="gear-result">{reply.result?.message ? t(reply.result.message.t, reply.result.message.params) : t('Done.')}</div>}
      <div className="row gap-s gear-actions">
        {reply
          ? <Button small variant="primary" onClick={onClose}>{t('Close')}</Button>
          : <Button small variant="primary" disabled={busy || !!blocked || !target} onClick={go}>{t(def.label)}</Button>}
      </div>
    </div>
  </Overlay>;
}

/** « Treat » button (condition monitor): opens the healing dialog for an actor the user controls. */
export function TreatButton({ game, actor }: { game: GameView; actor: Actor }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button small onClick={() => setOpen(true)} title={t('First Aid, stabilization or Medicine')}>{t('Treat')}</Button>
    {open && <HealDialog game={game} actor={actor} onClose={() => setOpen(false)} />}
  </>;
}
