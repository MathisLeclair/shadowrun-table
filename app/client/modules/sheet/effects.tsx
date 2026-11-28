// Timed effects on the sheet and in the combat dock (actor.effects, written by the server's 35-gear: drugs, slap patches, crashes,
// GM custom effects): one card per effect (name, 📖, phase and time left, modifier chips, crash preview, ✕), the GM's « + Effect »
// form (gear/addEffect) and « Addiction test » (gear/addictionTest); a small icon per effect on the dock entry.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, IconButton, NumberInput, Field, Select, TextInput } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { getLang, t, tk, tn, attrShort, limitLabel, skillLabel } from '../../lib/i18n.ts';
import { SKILLS } from '/shared/sr5.ts';
import { DRUGS, addictionOf, crashDefOf, effectTime, substanceName } from '/shared/drugs.ts';
import { Overlay, signed } from './common.tsx';
import { BookRef } from '../books/BookRef.tsx';
import type { ActiveEffect, ActiveEffectMod, Actor, BiName, GameView } from '../../../shared/types.ts';
import './effects.css';

const bi = (n: BiName | null | undefined): string => (n ? (getLang() === 'fr' ? n.fr || n.en : n.en || n.fr) || '' : '');
const CATEGORY_LABELS: Record<string, string> = { combat: tk('Combat skills'), physical: tk('Physical skills'), social: tk('Social skills') };
const MONITOR_LABELS: Record<string, string> = { thresholdOffset: tk('Pain tolerance'), physical: tk('Physical boxes'), stun: tk('Stun boxes') };

/** « Physical limit +1 », « REA −2 », « +2D6 initiative »… */
export function modText(m: ActiveEffectMod): string {
  const v = Number(m.value) || 0;
  switch (m.type) {
    case 'limit': return `${limitLabel(m.target)} ${signed(v)}`;
    case 'allTests': return t('{n} dice on all tests', { n: signed(v) });
    case 'skill': return `${skillLabel(m.target || '')} ${signed(v)}`;
    case 'skillCategory': return `${t(CATEGORY_LABELS[m.target || ''] || m.target || '')} ${signed(v)}`;
    case 'monitor': return m.target === 'thresholdOffset' ? t('High Pain Tolerance {n}', { n: v }) : `${t(MONITOR_LABELS[m.target || ''] || m.target || '')} ${signed(v)}`;
    case 'attribute': return `${attrShort(m.target)} ${signed(v)}`;
    case 'initiativeDice': return t('{n}D6 initiative', { n: signed(v) });
    case 'stat':
      if (m.target === 'toxinResist') return t('Toxin resistance {n}', { n: signed(v) });
      if (m.target === 'sustainedPenalty') return t('Sustained spells: −1 die each instead of −2');
      return `${m.target} ${signed(v)}`;
    case 'info': return m.target === 'thresholds' ? t('Thresholds {n}', { n: signed(v) }) : `${m.target} ${signed(v)}`;
    default: return '';
  }
}

/** « ~38 min », « ~5 h », « 3 days ». */
function timeText(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60000));
  if (ms < 60000) return t('{n} s', { n: Math.max(1, Math.round(ms / 1000)) });
  if (min < 120) return t('~{n} min', { n: min });
  return t('~{n} h', { n: Math.round(min / 60) });
}
/** Phase and time left of an effect. */
export function effectTimeText(e: ActiveEffect, now: number, days: number): string {
  const tm = effectTime(e, now, days);
  if (tm.kind === 'over') return e.phase === 'onset' ? t('taking effect…') : t('wearing off…');
  const left = tm.kind === 'ms' ? timeText(tm.ms) : tm.kind === 'paused' ? t('paused: combat, {time} left', { time: timeText(tm.ms) }) : tn(tm.days, '{n} day', '{n} days');
  if (tm.kind === 'paused') return e.phase === 'onset' ? t('takes effect in {time} (paused: combat)', { time: timeText(tm.ms) }) : left;
  return e.phase === 'onset' ? t('takes effect in {time}', { time: left }) : left;
}

/** Effects whose phase ran out ask the server to move them on (gear/sweep), once per effect and phase. */
const swept = new Set<string>();
function useSweep(list: ActiveEffect[], now: number, days: number): void {
  const due = list.filter((e) => effectTime(e, now, days).kind === 'over').map((e) => `${e.id}:${e.phase}`).filter((k) => !swept.has(k));
  const key = due.join(',');
  useEffect(() => {
    if (!key) return;
    for (const k of key.split(',')) swept.add(k);
    send('gear/sweep', {}).catch(() => {});
  }, [key]);
}

/** Re-render every 20 s (time left). */
function useTick(ms = 20000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const KIND_ICONS: Record<string, string> = { drug: '💊', patch: '🩹', crash: '⬇', custom: '✦' };

function EffectCard({ game, actor, e, canEnd, gm, now }: { game: GameView; actor: Actor; e: ActiveEffect; canEnd: boolean; gm: boolean; now: number }) {
  const days = Number(game.training?.daysElapsed) || 0;
  const mods = (e.effects || []).filter((m) => m && Number(m.value));
  const crash = e.then ? crashDefOf(e.then) : null;
  const end = (crashToo: boolean) => send('gear/endEffect', { actorId: actor.id, effectId: e.id, ...(crashToo ? {} : { crash: false }) }).catch(() => {});
  return <div className={'fx-card fx-' + e.kind + (e.phase === 'onset' ? ' fx-onset' : '')}>
    <div className="row gap-s fx-head">
      <span className="fx-icon">{KIND_ICONS[e.kind] || '•'}</span>
      <strong>{bi(e.name)}</strong>
      {e.source ? <BookRef source={e.source} page={e.page} /> : null}
      <span className="fx-time faint small">{effectTimeText(e, now, days)}</span>
      {gm && (crash || e.onEnd?.stun) ? <IconButton className="fx-end" icon="⊘" title={t('End it without crash nor Stun (GM)')} onClick={() => end(false)} /> : null}
      {canEnd && <IconButton className="fx-end" icon="✕" title={t('Wears off now')} onClick={() => end(true)} />}
    </div>
    {mods.length > 0 && <div className="row wrap gap-xs">
      {mods.map((m, i) => <span key={i} className={'badge fx-chip' + (Number(m.value) < 0 ? ' badge-red' : ' badge-cyan')}>{modText(m)}</span>)}
    </div>}
    {(crash || e.onEnd?.stun || e.noRest) && <div className="faint small fx-after">
      {crash && <>{t('Then: {name}', { name: bi(crash.crash.name) })} — {crash.crash.effects.map((m) => modText({ ...m, value: m.setTo !== undefined ? m.setTo : m.value })).join(', ')}. </>}
      {e.onEnd?.stun ? <>{t('{n} Stun unresisted at the end.', { n: e.onEnd.stun })} </> : null}
      {e.noRest ? t('No rest while it runs.') : null}
    </div>}
    {(e.notes || []).filter((n) => n !== 'No rest while it runs.').map((n, i) => <div key={i} className="muted small">{t(n)}</div>)}
  </div>;
}

/** The « Effects » block of the sheet (Combat tab): the cards, the GM's « + Effect » and « Addiction test ». */
export function EffectsBlock({ game, actor, gm, own }: { game: GameView; actor: Actor; gm: boolean; own: boolean }) {
  const now = useTick();
  const [form, setForm] = useState(false);
  const [addiction, setAddiction] = useState(false);
  const list = (actor.effects || []).filter(Boolean);
  useSweep(list, now, Number(game.training?.daysElapsed) || 0);
  if (!list.length && !gm) return null;
  return <div className="col gap-xs fx-block">
    <div className="row wrap gap-s">
      <span className="field-label">{t('Effects')}</span>
      {gm && <Button small variant="ghost" onClick={() => setForm(true)}>{t('+ Effect')}</Button>}
      {gm && <Button small variant="ghost" onClick={() => setAddiction(true)}>{t('Addiction test')}</Button>}
    </div>
    {list.map((e) => <EffectCard key={e.id} game={game} actor={actor} e={e} canEnd={gm || own} gm={gm} now={now} />)}
    {/* On document.body: the sheet's sticky tab bar would cover a dialog opened inside its scrolled body. */}
    {form && createPortal(<CustomEffectDialog actor={actor} onClose={() => setForm(false)} />, document.body)}
    {addiction && createPortal(<AddictionDialog actor={actor} onClose={() => setAddiction(false)} />, document.body)}
  </div>;
}

/** One icon per running effect on a combat dock entry. */
export function EffectIcons({ game, actor }: { game: GameView; actor: Actor | null | undefined }) {
  const list = (actor?.effects || []).filter(Boolean);
  if (!list.length) return null;
  const now = Date.now();
  const days = Number(game.training?.daysElapsed) || 0;
  return <>
    {list.map((e) => <span key={e.id} className={'fx-dock fx-' + e.kind} title={`${bi(e.name)} — ${effectTimeText(e, now, days)}${(e.effects || []).length ? '\n' + e.effects.filter((m) => Number(m.value)).map(modText).join(', ') : ''}`}>
      {KIND_ICONS[e.kind] || '•'}
    </span>)}
  </>;
}

// ---------------------------------------------------------------------------------------------------------------------
// GM: custom effect (gear/addEffect) and addiction test (gear/addictionTest)
// ---------------------------------------------------------------------------------------------------------------------
type ModType = 'limit' | 'allTests' | 'skill' | 'monitor' | 'attribute' | 'initiativeDice';
const MOD_TYPES: Array<{ value: ModType; label: string }> = [
  { value: 'limit', label: tk('Limit') }, { value: 'allTests', label: tk('All tests') }, { value: 'skill', label: tk('Skill') },
  { value: 'monitor', label: tk('Condition monitor') }, { value: 'attribute', label: tk('Attribute') }, { value: 'initiativeDice', label: tk('Initiative dice') },
];
const ATTRS = ['BOD', 'AGI', 'REA', 'STR', 'WIL', 'LOG', 'INT', 'CHA'];
const LIMITS = ['physical', 'mental', 'social'];
interface ModRow { type: ModType; target: string; value: number }
const defaultTarget = (type: ModType): string => (type === 'limit' ? 'physical' : type === 'attribute' ? 'REA' : type === 'skill' ? 'perception' : type === 'monitor' ? 'thresholdOffset' : '');

function targetOptions(type: ModType): Array<{ value: string; label: string }> {
  if (type === 'limit') return LIMITS.map((l) => ({ value: l, label: limitLabel(l) }));
  if (type === 'attribute') return ATTRS.map((a) => ({ value: a, label: attrShort(a) }));
  if (type === 'monitor') return Object.entries(MONITOR_LABELS).map(([value, label]) => ({ value, label: t(label) }));
  if (type === 'skill') return SKILLS.map((s) => ({ value: s.id, label: skillLabel(s.id) })).sort((a, b) => a.label.localeCompare(b.label));
  return [];
}

function CustomEffectDialog({ actor, onClose }: { actor: Actor; onClose: () => void }) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState(30);
  const [unit, setUnit] = useState<'minutes' | 'hours' | 'days'>('minutes');
  const [rows, setRows] = useState<ModRow[]>([{ type: 'limit', target: 'physical', value: 1 }]);
  const [stun, setStun] = useState(0);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const setRow = (i: number, patch: Partial<ModRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const go = async () => {
    setBusy(true);
    try {
      const minutes = unit === 'days' ? 0 : unit === 'hours' ? amount * 60 : amount;
      await send('gear/addEffect', {
        actorId: actor.id, name, ...(unit === 'days' ? { days: amount } : { minutes }), onEndStun: stun, notes,
        effects: rows.map((r) => ({ type: r.type, ...(r.target ? { target: r.target } : {}), value: r.value })),
      });
      onClose();
    } catch {}
    setBusy(false);
  };
  return <Overlay title={t('Custom effect — {name}', { name: actor.name })} onClose={onClose} width={520}>
    <div className="col gap-s fx-form">
      <Field label={t('Name')}><TextInput value={name} onChange={setName} placeholder={t('Chrome Flesh drug, poison…')} /></Field>
      <div className="row wrap gap-s">
        <Field label={t('Duration')}><NumberInput value={amount} onChange={setAmount} min={1} max={10080} small /></Field>
        <Field label={t('Unit')}>
          <Select value={unit} onChange={(v) => setUnit(v as typeof unit)} options={[{ value: 'minutes', label: t('minutes') }, { value: 'hours', label: t('hours') }, { value: 'days', label: t('days') }]} />
        </Field>
        <Field label={t('Stun at the end')}><NumberInput value={stun} onChange={setStun} min={0} max={30} small /></Field>
      </div>
      <div className="field-label">{t('Modifiers')}</div>
      {rows.map((r, i) => {
        const opts = targetOptions(r.type);
        return <div key={i} className="row wrap gap-s fx-row">
          <Select value={r.type} onChange={(v) => setRow(i, { type: v as ModType, target: defaultTarget(v as ModType) })} options={MOD_TYPES.map((o) => ({ value: o.value, label: t(o.label) }))} />
          {opts.length > 0 && <Select value={r.target} onChange={(v) => setRow(i, { target: v })} options={opts} />}
          <NumberInput value={r.value} onChange={(v) => setRow(i, { value: v })} min={-12} max={12} small />
          <IconButton icon="✕" title={t('Remove')} onClick={() => setRows(rows.filter((_, j) => j !== i))} />
        </div>;
      })}
      {rows.length < 12 && <div><Button small variant="ghost" onClick={() => setRows([...rows, { type: 'limit', target: 'physical', value: 1 }])}>{t('+ Modifier')}</Button></div>}
      <Field label={t('Notes')}><TextInput value={notes} onChange={setNotes} placeholder={t('What the GM applies by hand')} /></Field>
      <div className="muted small">{t('Attributes and initiative dice are added to the sheet while it runs and taken off at the end.')}</div>
      <div className="row gap-s">
        <Button small variant="primary" disabled={busy || !name.trim()} onClick={go}>{t('Add the effect')}</Button>
      </div>
    </div>
  </Overlay>;
}

/** Substances with an addiction rating (SR5 p. 414): the ones the actor took first. */
function addictive(actor: Actor): Array<{ value: string; label: string }> {
  const ids = [...DRUGS.filter((d) => d.addiction).map((d) => d.id), 'stimPatch'];
  const used = Object.keys(actor.substanceUse || {}).filter((k) => addictionOf(k));
  const order = [...used, ...ids.filter((x) => !used.includes(x))];
  return order.map((id) => {
    const a = addictionOf(id)!;
    const doses = actor.substanceUse?.[id]?.doses;
    return { value: id, label: `${bi(substanceName(id))} · ${a.rating}/${a.threshold}${doses ? ` · ${tn(doses, '{n} dose', '{n} doses')}` : ''}` };
  });
}

function AddictionDialog({ actor, onClose }: { actor: Actor; onClose: () => void }) {
  const opts = addictive(actor);
  const [defId, setDefId] = useState(opts[0]?.value || 'cram');
  const [modifier, setModifier] = useState(0);
  const [busy, setBusy] = useState(false);
  const add = addictionOf(defId);
  const go = async () => {
    setBusy(true);
    try {
      const r = await send<{ failed: boolean }>('gear/addictionTest', { actorId: actor.id, defId, modifier });
      toast(r.failed ? t('Addiction test failed: change the quality by hand (SR5 p. 414)') : t('Addiction test passed'), r.failed ? 'warn' : 'success');
      onClose();
    } catch {}
    setBusy(false);
  };
  const kinds = add?.type === 'both' ? t('LOG + WIL and BOD + WIL') : add?.type === 'physiological' ? t('BOD + WIL') : t('LOG + WIL');
  return <Overlay title={t('Addiction test — {name}', { name: actor.name })} onClose={onClose} width={440}>
    <div className="col gap-s">
      <Field label={t('Substance')}><Select value={defId} onChange={setDefId} options={opts} /></Field>
      {add && <div className="muted small">{t('{kinds} against threshold {n}; a test every {weeks} weeks of use.', { kinds, n: add.threshold, weeks: Math.max(1, 11 - add.rating) })} <BookRef source="SR5" page={414} /></div>}
      <Field label={t('Modifier')}><NumberInput value={modifier} onChange={setModifier} min={-30} max={30} small /></Field>
      <div className="row gap-s"><Button small variant="primary" disabled={busy} onClick={go}>{t('Roll')}</Button></div>
    </div>
  </Overlay>;
}
