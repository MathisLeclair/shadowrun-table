// Sheet « Runs »: the runner's passport of completed runs (actor.runs), ink stamps that link to actor.history lines.
// The payout is never stored on a stamp: it is the sum of the linked ledger lines (shared/runs.ts runPayout).
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Select, TextInput, Empty, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { openSheet, toast } from '../../lib/ui-store.ts';
import { t, tk, tIfKnown, fmtNuyen } from '../../lib/i18n.ts';
import { RUN_OUTCOMES, MAX_RUN_MOMENTS, RUN_LIMITS, runPayout, stampTilt, initials } from '/shared/runs.ts';
import { Avatar, Overlay, fmtDate, signed, cssVars } from './common.tsx';
import type { Actor, Campaign, GameView, HistoryEntry, Quest, RunOutcome, RunStamp } from '../../../shared/types.ts';
import type { SheetCtx } from './types.ts';
import './runs.css';

const OUTCOME_LABELS: Record<RunOutcome, string> = { clean: tk('Clean'), messy: tk('Messy'), hot: tk('Hot') };

/** Quests of the GM view (players have none). */
function questsOf(game: GameView): Quest[] {
  return ((game.campaign as Campaign | undefined)?.quests || []) as Quest[];
}

// ---------------------------------------------------------------------------
// « Record as a completed run » form section (rewards dialog, single-runner adjustment)
// ---------------------------------------------------------------------------
export interface RunDraft {
  on: boolean;
  questId: string;
  title: string;
  dateLabel: string;
  outcome: RunOutcome;
  /** One moment per line. */
  moments: string;
}

/** `dateLabel`: the in-world date of the campaign clock by default (#203), '' for none. */
export const emptyRunDraft = (questId = '', title = '', dateLabel = ''): RunDraft => ({ on: !!(questId || title), questId, title, dateLabel, outcome: 'clean', moments: '' });

/** The `run` payload of actor/adjust / actor/addRun, or undefined when the section is off. */
export function runPayload(d: RunDraft): Record<string, unknown> | undefined {
  if (!d.on) return undefined;
  return {
    title: d.title.trim(), questId: d.questId, dateLabel: d.dateLabel.trim(), outcome: d.outcome,
    moments: d.moments.split('\n').map((m) => m.trim()).filter(Boolean).slice(0, MAX_RUN_MOMENTS),
  };
}

/** Is the draft ready to send (off, or with a title)? */
export const runDraftOk = (d: RunDraft): boolean => !d.on || !!d.title.trim();

export function RunFields({ game, value, onChange, toggle = true }: { game: GameView; value: RunDraft; onChange: (d: RunDraft) => void; toggle?: boolean }) {
  const quests = questsOf(game).filter((q) => q.status === 'active' || q.status === 'done' || q.id === value.questId);
  const set = (p: Partial<RunDraft>) => onChange({ ...value, ...p });
  const quest = quests.find((q) => q.id === value.questId);
  const pickQuest = (id: string) => {
    const q = quests.find((x) => x.id === id);
    set({ questId: id, ...(q ? { title: q.title.slice(0, RUN_LIMITS.title) } : {}) });
  };
  return <div className="runs-fields">
    {toggle && <label className="row gap-s runs-fields-toggle">
      <input type="checkbox" checked={value.on} onChange={(e) => set({ on: e.target.checked })} />
      <span>{t('Record as a completed run')}</span>
    </label>}
    {value.on && <div className="col">
      {quests.length > 0 && <label className="field">
        <span className="field-label">{t('Quest')}</span>
        <Select value={value.questId} onChange={pickQuest}
          options={[{ value: '', label: t('— No quest —') }, ...quests.map((q) => ({ value: q.id, label: q.title }))]} />
      </label>}
      {quest?.rewards && <div className="runs-fields-rewards small"><span className="muted">{t('Planned rewards:')}</span> {quest.rewards}</div>}
      <div className="row wrap">
        <label className="field grow">
          <span className="field-label">{t('Run title')}</span>
          <TextInput live value={value.title} maxLength={RUN_LIMITS.title} onChange={(title) => set({ title })} />
        </label>
        <label className="field">
          <span className="field-label">{t('In-world date')}</span>
          <TextInput live value={value.dateLabel} maxLength={RUN_LIMITS.dateLabel} placeholder={t('e.g. 14 March 2080')} onChange={(dateLabel) => set({ dateLabel })} />
        </label>
        <label className="field">
          <span className="field-label">{t('Outcome')}</span>
          <Select value={value.outcome} onChange={(outcome) => set({ outcome: outcome as RunOutcome })}
            options={RUN_OUTCOMES.map((o) => ({ value: o, label: t(OUTCOME_LABELS[o]) }))} />
        </label>
      </div>
      <label className="field">
        <span className="field-label">{t('Notable moments (one per line)')}</span>
        <TextInput live multiline rows={3} value={value.moments} onChange={(moments) => set({ moments })} />
      </label>
    </div>}
  </div>;
}

// ---------------------------------------------------------------------------
// The stamp
// ---------------------------------------------------------------------------
function payoutText(stamp: RunStamp, history: HistoryEntry[] | undefined): string {
  const p = runPayout(stamp, history);
  if (!p.known) return '';
  if (p.missing && !p.found) return t('payout not in the ledger any more');
  const parts: string[] = [];
  if (p.nuyen) parts.push(fmtNuyen(p.nuyen));
  if (p.karma) parts.push(t('{v} karma', { v: signed(p.karma) }));
  return parts.join(' · ');
}

export function Stamp({ stamp, actor, game, onClick }: { stamp: RunStamp; actor: Actor; game: GameView; onClick?: () => void }) {
  const team = [actor, ...stamp.team.map((id) => game.actors[id]).filter(Boolean)] as Actor[];
  const pay = payoutText(stamp, actor.history);
  const pathId = `runs-ring-${stamp.id}`;
  return <button type="button" className={`runs-stamp runs-${stamp.outcome}`} style={cssVars({ '--tilt': `${stampTilt(stamp.runId)}deg` })}
    onClick={onClick} title={stamp.title}>
    <span className="runs-ink">
      <svg className="runs-ring" viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="95" className="runs-ring-outer" />
        <circle cx="100" cy="100" r="62" className="runs-ring-inner" />
        <path id={pathId} d="M 100,100 m -78,0 a 78,78 0 1,1 156,0 a 78,78 0 1,1 -156,0" fill="none" />
        <text className="runs-ring-text"><textPath href={`#${pathId}`} startOffset="50%" textAnchor="middle">{stamp.title.toUpperCase()}</textPath></text>
      </svg>
      <span className="runs-center">
        <span className="runs-date">{stamp.dateLabel || fmtDate(stamp.ts)}</span>
        {pay && <span className="runs-pay">{pay}</span>}
        <span className="runs-team">{team.map((a) => initials(a.name)).join(' ')}</span>
      </span>
      {stamp.outcome === 'hot' && <span className="runs-hot-band">HOT</span>}
    </span>
  </button>;
}

// ---------------------------------------------------------------------------
// Stamp detail
// ---------------------------------------------------------------------------
function LedgerLines({ stamp, actor }: { stamp: RunStamp; actor: Actor }) {
  if (!Array.isArray(actor.history)) return <div className="muted small">{t('The amounts are not visible to you.')}</div>;
  const lines = stamp.historyIds.map((id) => actor.history.find((h) => h.id === id)).filter(Boolean) as HistoryEntry[];
  const missing = lines.length < stamp.historyIds.length;
  if (!stamp.historyIds.length) return <div className="muted small">{t('No payout linked to this run.')}</div>;
  return <div className="col gap-s">
    {lines.map((h) => <div className="runs-ledger row spread small" key={h.id}>
      <span><span className="muted">{fmtDate(h.ts)}</span> {h.i18n?.key ? t(h.i18n.key, h.i18n.params) : tIfKnown(h.text)}</span>
      <span>
        {h.karma ? <span className={h.karma > 0 ? 'green' : 'red'}>{t('{v} karma', { v: signed(h.karma) })} </span> : null}
        {h.nuyen ? <span className={h.nuyen > 0 ? 'green' : 'red'}>{(h.nuyen > 0 ? '+' : '−') + fmtNuyen(Math.abs(h.nuyen))}</span> : null}
      </span>
    </div>)}
    {missing && <div className="muted small">{t('payout not in the ledger any more')}</div>}
  </div>;
}

function RunEditor({ game, stamp, onDone }: { game: GameView; stamp: RunStamp; onDone: () => void }) {
  const [d, setD] = useState<RunDraft>({ on: true, questId: stamp.questId, title: stamp.title, dateLabel: stamp.dateLabel, outcome: stamp.outcome, moments: '' });
  const save = () => send('actor/updateRun', { runId: stamp.runId, patch: { title: d.title.trim(), questId: d.questId, dateLabel: d.dateLabel.trim(), outcome: d.outcome } })
    .then(onDone).catch(() => {});
  const quests = questsOf(game);
  return <div className="col">
    <div className="row wrap">
      <label className="field grow">
        <span className="field-label">{t('Run title')}</span>
        <TextInput live value={d.title} maxLength={RUN_LIMITS.title} onChange={(title) => setD({ ...d, title })} />
      </label>
      <label className="field">
        <span className="field-label">{t('In-world date')}</span>
        <TextInput live value={d.dateLabel} maxLength={RUN_LIMITS.dateLabel} onChange={(dateLabel) => setD({ ...d, dateLabel })} />
      </label>
      <label className="field">
        <span className="field-label">{t('Outcome')}</span>
        <Select value={d.outcome} onChange={(outcome) => setD({ ...d, outcome: outcome as RunOutcome })}
          options={RUN_OUTCOMES.map((o) => ({ value: o, label: t(OUTCOME_LABELS[o]) }))} />
      </label>
      {quests.length > 0 && <label className="field">
        <span className="field-label">{t('Quest')}</span>
        <Select value={d.questId} onChange={(questId) => setD({ ...d, questId })}
          options={[{ value: '', label: t('— No quest —') }, ...quests.map((q) => ({ value: q.id, label: q.title }))]} />
      </label>}
    </div>
    <div className="row">
      <Button variant="ghost" onClick={onDone}>{t('Cancel')}</Button>
      <Button variant="primary" disabled={!d.title.trim()} onClick={save}>{t('Save')}</Button>
    </div>
  </div>;
}

function RunDetail({ game, actor, stamp, canWrite, gm, onClose }: { game: GameView; actor: Actor; stamp: RunStamp; canWrite: boolean; gm: boolean; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draftKey, setDraftKey] = useState(0);
  const me = game.me?.id;
  const quest = questsOf(game).find((q) => q.id === stamp.questId);
  const team = stamp.team.map((id) => game.actors[id]).filter(Boolean) as Actor[];
  const addMoment = (text: string) => {
    if (!text.trim()) return;
    send('actor/runMoment', { actorId: actor.id, runId: stamp.runId, text }).then(() => setDraftKey((k) => k + 1)).catch(() => {});
  };
  const removeMoment = (id: string) => send('actor/runMoment', { actorId: actor.id, runId: stamp.runId, remove: id }).catch(() => {});
  const remove = async (all: boolean) => {
    if (!(await confirmAction(all ? t('Remove this run from every runner? The history is kept.') : t('Remove this run from {name}? The history is kept.', { name: actor.name })))) return;
    send('actor/removeRun', { runId: stamp.runId, ...(all ? {} : { actorId: actor.id }) }).then(() => {
      toast(t('Run removed'), 'success');
      onClose();
    }).catch(() => {});
  };
  return <Overlay title={stamp.title} onClose={onClose} width={560}>
    <div className="col runs-detail">
      <div className="row gap-s wrap small">
        <span className={`runs-outcome runs-${stamp.outcome}`}>{t(OUTCOME_LABELS[stamp.outcome])}</span>
        <span>{stamp.dateLabel || fmtDate(stamp.ts)}</span>
        {gm && quest && <span className="muted">{t('Quest: {title}', { title: quest.title })}</span>}
      </div>
      {gm && editing && <RunEditor game={game} stamp={stamp} onDone={() => setEditing(false)} />}

      <h4 className="section-title">{t('Notable moments')}</h4>
      {stamp.moments.length
        ? <ul className="runs-moments">
          {stamp.moments.map((m) => <li key={m.id}>
            <span>{m.text}</span>
            <span className="muted small"> — {game.users?.[m.by]?.name || (m.by === 'gm' ? t('GM') : '?')}</span>
            {canWrite && (gm || m.by === me) && <button type="button" className="runs-x" title={t('Remove')} onClick={() => removeMoment(m.id)}>✕</button>}
          </li>)}
        </ul>
        : <div className="muted small">{t('No moments yet.')}</div>}
      {canWrite && stamp.moments.length < MAX_RUN_MOMENTS
        && <TextInput key={draftKey} value="" maxLength={RUN_LIMITS.moment} placeholder={t('Add a moment (Enter)')} onChange={addMoment} />}

      <h4 className="section-title">{t('Team')}</h4>
      {team.length
        ? <div className="row wrap gap-s">
          {team.map((a) => <button type="button" className="runs-mate" key={a.id} onClick={() => { onClose(); openSheet(a.id); }} title={t('Open the sheet')}>
            <Avatar actor={a} size={24} /> <span>{a.name}</span>
          </button>)}
        </div>
        : <div className="muted small">{t('Solo run.')}</div>}

      <h4 className="section-title">{t('Ledger lines')}</h4>
      <LedgerLines stamp={stamp} actor={actor} />

      {gm && !editing && <div className="row wrap">
        <Button small onClick={() => setEditing(true)}>{t('Edit')}</Button>
        <Button small variant="ghost" onClick={() => remove(false)}>{t('Remove from this runner')}</Button>
        {stamp.team.length > 0 && <Button small variant="danger" onClick={() => remove(true)}>{t('Remove for the whole team')}</Button>}
      </div>}
    </div>
  </Overlay>;
}

// ---------------------------------------------------------------------------
// GM: a retroactive stamp (links existing ledger lines)
// ---------------------------------------------------------------------------
function AddPastRun({ game, actor, onClose }: { game: GameView; actor: Actor; onClose: () => void }) {
  const [d, setD] = useState<RunDraft>(emptyRunDraft());
  const [ids, setIds] = useState<Set<string>>(new Set());
  const taken = new Set((actor.runs || []).flatMap((st) => st.historyIds));
  const lines = [...(actor.history || [])].filter((h) => h.id && !taken.has(h.id) && (h.karma || h.nuyen)).reverse().slice(0, 40);
  const toggle = (id: string) => {
    const n = new Set(ids);
    n.has(id) ? n.delete(id) : n.add(id);
    setIds(n);
  };
  const go = () => send('actor/addRun', { actorIds: [actor.id], run: runPayload({ ...d, on: true }), historyIds: { [actor.id]: [...ids] } })
    .then(() => {
      toast(t('Run recorded'), 'success');
      onClose();
    }).catch(() => {});
  return <Overlay title={t('Add a past run')} onClose={onClose} width={560}>
    <div className="col">
      <RunFields game={game} value={{ ...d, on: true }} onChange={setD} toggle={false} />
      {lines.length > 0 && <>
        <span className="field-label">{t('Link ledger lines (payout)')}</span>
        <div className="runs-pick col gap-s">
          {lines.map((h) => <label className="row gap-s small" key={h.id}>
            <input type="checkbox" checked={ids.has(h.id!)} onChange={() => toggle(h.id!)} />
            <span className="muted">{fmtDate(h.ts)}</span>
            <span className="grow">{h.i18n?.key ? t(h.i18n.key, h.i18n.params) : tIfKnown(h.text)}</span>
            <span>{[h.karma ? t('{v} karma', { v: signed(h.karma) }) : '', h.nuyen ? fmtNuyen(h.nuyen) : ''].filter(Boolean).join(' · ')}</span>
          </label>)}
        </div>
      </>}
      <div className="row">
        <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
        <Button variant="primary" disabled={!d.title.trim()} onClick={go}>{t('Record')}</Button>
      </div>
    </div>
  </Overlay>;
}

// ---------------------------------------------------------------------------
// The tab
// ---------------------------------------------------------------------------
export function RunsTab({ s }: { s: SheetCtx }) {
  const { actor, game, gm, own } = s;
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const runs = [...(actor.runs || [])].sort((a, b) => b.ts - a.ts);
  const current = runs.find((r) => r.id === open);
  return <div className="runs-tab">
    {gm && <div className="row"><Button small onClick={() => setAdding(true)}>{t('Add a past run')}</Button></div>}
    {runs.length
      ? <div className="runs-grid">
        {runs.map((st) => <Stamp key={st.id} stamp={st} actor={actor} game={game} onClick={() => setOpen(st.id)} />)}
      </div>
      : <Empty>{t('No runs stamped yet. A stamp is created when the GM hands out the end-of-run reward.')}</Empty>}
    {/* On <body>: the sheet body must not clip the dialogs (nor the dock cover them). */}
    {current && createPortal(<RunDetail game={game} actor={actor} stamp={current} canWrite={own || gm} gm={gm} onClose={() => setOpen(null)} />, document.body)}
    {adding && createPortal(<AddPastRun game={game} actor={actor} onClose={() => setAdding(false)} />, document.body)}
  </div>;
}
