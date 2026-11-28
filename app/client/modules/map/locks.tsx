// Door locks on the map (shared/locks.ts; the server, 35-gear `gear/lock`, stays the authority): « Bypass the lock… » opens LockDialog
// (who bypasses it, the steps with the gear they use or why they are unavailable, modifier / Edge / wireless, the progress of an
// extended test in combat, the result); LockFields edits a door's lock in the GM door editor and the door menu.
import { useState } from 'react';
import { Button, NumberInput, Toggle, Field, Select } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';
import { Overlay, DiceFaces, RollBadges, itemLabel } from '../sheet/common.tsx';
import { isCarried, containerOf } from '../sheet/inventory.ts';
import { BookRef } from '../books/BookRef.tsx';
import {
  DOOR_LOCK_KINDS, LOCK_KIND_LABEL, LOCK_STEP_LABEL, lockToolOf, stepBlocker, stepThreshold, stepsFor, toolRating, type LockTool,
} from '/shared/locks.ts';
import type { Actor, DoorLock, DoorLockKind, GameMap, GameView, Gear, I18nMessage, LockStep, PhaseActionType, Token } from '../../../shared/types.ts';
import type { ShownRoll } from '../sheet/types.ts';

/** A door as the map client knows it (tile door, or a segment door with the wall's id). */
export interface LockDoor {
  id: string;
  name?: string;
  state: string;
  lock?: Partial<DoorLock> & { kind: DoorLockKind };
}

interface LockReply {
  result: {
    step: LockStep;
    success: boolean;
    hits?: number;
    threshold?: number;
    rolls?: number;
    turns?: number;
    lost?: number;
    critGlitch?: boolean;
    netHits?: number;
    antiTamper?: 'bypassed' | 'tripped';
    alarm?: boolean;
    opened?: boolean;
    message?: I18nMessage;
  };
  roll?: ShownRoll;
  spent?: { type: PhaseActionType; over: boolean; reason: string | null };
}

/** The gear each step uses (none for case / rewire: Locksmith alone). */
const STEP_TOOLS: Partial<Record<LockStep, LockTool[]>> = { pick: ['autopicker', 'lockpick'], sequence: ['sequencer'], passkey: ['passkey', 'forgedKeycard'] };
const EXTENDED = new Set<LockStep>(['pick', 'case', 'rewire']);

/** Within reach for the client (carried or in a bag), like the server's rule; the GM reaches anything. */
const reachable = (actor: Actor, g: Gear, gm: boolean): boolean => gm || isCarried(actor, g.location) || containerOf(actor, g.location)?.kind === 'bag';

/** The lock tools of an actor within reach. */
export function toolsOf(actor: Actor | null | undefined, gm: boolean): Array<{ item: Gear; tool: LockTool }> {
  const out: Array<{ item: Gear; tool: LockTool }> = [];
  for (const g of actor?.gear || []) {
    const tool = g ? lockToolOf(g) : null;
    if (tool && reachable(actor!, g, gm)) out.push({ item: g, tool });
  }
  return out;
}

/** Who may bypass the lock: the user's characters with a token on the map (GM: every token of a character), nearest first. */
function candidates(game: GameView, map: GameMap, near: (t: Token) => boolean): Array<{ actor: Actor; near: boolean }> {
  const gm = game.me?.role === 'gm';
  const mine = new Set(game.me?.characterIds || []);
  const seen = new Set<string>();
  const out: Array<{ actor: Actor; near: boolean }> = [];
  for (const tok of map.tokens || []) {
    if (!tok.actorId || tok.vehicleId || seen.has(tok.actorId)) continue;
    if (!gm && !mine.has(tok.actorId)) continue;
    const a = game.actors?.[tok.actorId] as Actor | undefined;
    if (!a || !Array.isArray(a.gear)) continue;
    seen.add(tok.actorId);
    out.push({ actor: a, near: near(tok) });
  }
  return out.sort((x, y) => Number(y.near) - Number(x.near));
}

/** « Bypass the lock… » dialog. `near` = the client's reach test of a token (the server checks again). */
export function LockDialog({ game, map, door, near, onClose }: { game: GameView; map: GameMap; door: LockDoor; near: (t: Token) => boolean; onClose: () => void }) {
  const gm = game.me?.role === 'gm';
  const who = candidates(game, map, near);
  const [actorId, setActorId] = useState(who[0]?.actor.id || '');
  const actor = who.find((w) => w.actor.id === actorId)?.actor || null;
  const lock = door.lock!;
  const tools = toolsOf(actor, gm);
  const steps = stepsFor(lock.kind);
  const first = steps.find((s) => !stepBlocker(lock, s, tools.map((x) => x.tool))) || steps[0];
  const [step, setStep] = useState<LockStep | undefined>(first);
  const [gearId, setGearId] = useState('');
  const [modifier, setModifier] = useState(0);
  const [edge, setEdge] = useState(false);
  const [wireless, setWireless] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<LockReply | null>(null);
  const blocker = step ? stepBlocker(lock, step, tools.map((x) => x.tool)) : t('The GM resolves print and voice scanners');
  const stepTools = step ? tools.filter((x) => STEP_TOOLS[step]?.includes(x.tool)) : [];
  const fight = !!game.combat?.active && (game.combat.entries || []).some((e) => e.actorId === actorId && !e.out);
  const progress = lock.progress && lock.progress.actorId === actorId && lock.progress.step === step ? lock.progress : null;
  const threshold = step && lock.rating ? stepThreshold({ rating: lock.rating }, step) : null;
  const shownHits = reply?.result.hits ?? progress?.hits ?? 0;
  const shownThreshold = reply?.result.threshold ?? threshold;
  const go = async () => {
    if (!actor || !step) return;
    setBusy(true);
    try {
      const r = await send<LockReply>('gear/lock', {
        actorId: actor.id, mapId: map.id, doorId: door.id, step, ...(gearId ? { gearId } : {}), modifier, explode: edge, wireless,
      });
      setReply(r);
      if (r.result.opened) toast(t('The lock is open'), 'success');
      if (r.spent?.over) toast(t('Over what an Action Phase allows (1 Free + 2 Simple or 1 Complex, one attack)'), 'warn');
    } catch {}
    setBusy(false);
  };
  const again = () => {
    setReply(null);
    // The step just done may now be closed (the case is off): move to the first one still open.
    if (step && stepBlocker(lock, step, tools.map((x) => x.tool))) setStep(steps.find((s) => !stepBlocker(lock, s, tools.map((x) => x.tool))));
  };
  const title = door.name ? t('Bypass the lock — {door}', { door: door.name }) : t('Bypass the lock');
  return <Overlay title={title} onClose={onClose} width={460}>
    <div className="col gap-s map-lock">
      <div className="row wrap gap-s">
        <span className="badge">{t(LOCK_KIND_LABEL[lock.kind])}</span>
        {gm && lock.rating ? <span className="badge mono">{t('Rating {n}', { n: lock.rating })}</span> : null}
        {gm && lock.antiTamper ? <span className="badge mono">{t('Anti-tamper {n}', { n: lock.antiTamper })}</span> : null}
        {lock.caseOpen ? <span className="badge badge-amber">{t('case open')}</span> : null}
        {gm && lock.alarm ? <span className="badge badge-red">🚨 {t('alarm')}</span> : null}
        <BookRef source="SR5" page={359} />
      </div>
      {!who.length && <div className="amber small">{t('None of your characters has a token on this map.')}</div>}
      {who.length > 1 && <Field label={t('Character')}>
        <select className="input" value={actorId} onChange={(e) => { setActorId(e.target.value); setGearId(''); }} disabled={!!reply}>
          {who.map((w) => <option key={w.actor.id} value={w.actor.id}>{w.actor.name}{w.near ? '' : ` — ${t('too far')}`}</option>)}
        </select>
      </Field>}
      {lock.kind === 'biometric'
        ? <div className="muted small">{t('The GM resolves print and voice scanners')}</div>
        : <div className="col gap-xs map-lock-steps">
          {steps.map((s) => {
            const why = stepBlocker(lock, s, tools.map((x) => x.tool));
            return <label key={s} className={'row gap-s map-lock-step' + (why ? ' blocked' : '')} title={why ? t(why) : ''}>
              <input type="radio" name="lock-step" checked={step === s} disabled={!!why || !!reply} onChange={() => { setStep(s); setGearId(''); }} />
              <span>{t(LOCK_STEP_LABEL[s])}</span>
              {why ? <span className="faint small">— {t(why)}</span> : null}
            </label>;
          })}
        </div>}
      {step && !blocker && stepTools.length > 1 && !reply && <Field label={t('Gear')}>
        <select className="input" value={gearId} onChange={(e) => setGearId(e.target.value)}>
          <option value="">{t('The best one')}</option>
          {stepTools.map((x) => <option key={x.item.id} value={x.item.id}>{itemLabel(x.item)}{x.item.rating ? ` (${toolRating(x.item)})` : ''}</option>)}
        </select>
      </Field>}
      {step && !blocker && stepTools.length === 1 && <div className="small muted">{t('With {item}', { item: itemLabel(stepTools[0].item) })}</div>}
      {step && !blocker && !reply && <div className="row wrap gap-s">
        <Field label={t('Modifier')}><NumberInput value={modifier} onChange={setModifier} min={-30} max={30} small /></Field>
        <Toggle value={edge} onChange={setEdge} label={t('Push the Limit (Edge)')} />
        {step !== 'case' && step !== 'rewire' && <Toggle value={wireless} onChange={setWireless} label={t('Wireless bonuses on')} />}
      </div>}
      {step && EXTENDED.has(step) && !reply && <div className="small muted">
        {fight ? t('Extended test: one roll per Complex Action, the hits add up.') : t('Extended test: rolled at once, 1 Combat Turn per roll.')}
      </div>}
      {step && EXTENDED.has(step) && fight && shownThreshold ? <div className="map-lock-progress" title={t('{hits}/{threshold} hits', { hits: shownHits, threshold: shownThreshold })}>
        <div className="map-lock-bar" style={{ width: `${Math.min(100, (100 * shownHits) / shownThreshold)}%` }} />
        <span className="mono small">{t('{hits}/{threshold} hits', { hits: shownHits, threshold: shownThreshold })}</span>
      </div> : null}
      {reply && <div className="gear-result">
        {reply.roll ? <div className="row wrap gap-s"><DiceFaces roll={reply.roll} small /><RollBadges roll={reply.roll} /></div> : null}
        <div>{reply.result.message ? t(reply.result.message.t, reply.result.message.params) : t('Done.')}</div>
        {reply.result.turns ? <div className="small muted">{t('{n} Combat Turn(s)', { n: reply.result.turns })}</div> : null}
        {reply.result.lost ? <div className="small amber">{t('Glitch: {n} hit(s) lost', { n: reply.result.lost })}</div> : null}
        {gm && reply.result.netHits !== undefined ? <div className="small muted">{t('Net hits: {n}', { n: reply.result.netHits })}</div> : null}
        {gm && reply.result.antiTamper === 'tripped' ? <div className="small red">🚨 {t('Anti-tamper alarm tripped')}</div> : null}
      </div>}
      <div className="row gap-s gear-actions">
        {reply && !reply.result.opened && <Button small onClick={again}>{t('Again')}</Button>}
        {reply
          ? <Button small variant="primary" onClick={onClose}>{t('Close')}</Button>
          : <Button small variant="primary" disabled={busy || !actor || !step || !!blocker} onClick={go}>{step ? t(LOCK_STEP_LABEL[step]) : t('Close')}</Button>}
      </div>
    </div>
  </Overlay>;
}

/** GM: a door's lock (kind, rating, anti-tamper, case open, reset the alarm). `onChange(lock | null)`: null removes it. */
export function LockFields({ lock, onChange, onResetAlarm }: { lock?: DoorLock | null; onChange: (lock: Partial<DoorLock> | null) => void; onResetAlarm?: () => void }) {
  const kinds = [{ value: '', label: t('No lock') }, ...DOOR_LOCK_KINDS.map((k) => ({ value: k, label: t(LOCK_KIND_LABEL[k]) }))];
  return <div className="col gap-xs map-lock-fields">
    <Field label={t('Lock')}>
      <Select value={lock?.kind || ''} options={kinds} onChange={(v) => onChange(v ? { kind: v as DoorLockKind, rating: lock?.rating || 4 } : null)} />
    </Field>
    {lock && <div className="row wrap gap-s">
      <Field label={t('Rating')}><NumberInput small value={lock.rating} min={1} max={6} onChange={(v) => onChange({ rating: v })} /></Field>
      {lock.kind !== 'key' && <Field label={t('Anti-tamper')}><NumberInput small value={lock.antiTamper || 0} min={0} max={4} onChange={(v) => onChange({ antiTamper: v })} /></Field>}
    </div>}
    {lock && lock.kind !== 'key' && <Toggle value={!!lock.caseOpen} onChange={(v) => onChange({ caseOpen: v })} label={t('Case open')} />}
    {lock?.progress ? <span className="small muted">{t('Extended test under way: {hits} hit(s) after {n} roll(s)', { hits: lock.progress.hits, n: lock.progress.rolls })}</span> : null}
    {lock?.alarm && <div className="row gap-s">
      <span className="small red">🚨 {t('Anti-tamper alarm tripped')}</span>
      {onResetAlarm && <Button small onClick={onResetAlarm}>{t('Reset the alarm')}</Button>}
    </div>}
  </div>;
}
