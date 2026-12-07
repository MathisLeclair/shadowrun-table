// Campaign clock (#203) in the header: day (or in-world date) and time for everyone; the GM opens the clock dialog to make
// time pass (+ 10 min, + 1 h, to the next sunrise…, + N days of downtime) or set it. Server: 51-clock. Docs: docs/modules/clock.md.
import { useState } from 'react';
import { Button, Modal, NumberInput, TextInput, Toggle } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { setUI, toast, useUI } from '../../lib/ui-store.ts';
import { locale, t } from '../../lib/i18n.ts';
import { DAY_SEC, HOUR_SEC, fmtClockTime, fmtSpan, isDaytime, nextSunEvent, normalizeClock, worldDate } from '../../../shared/clock.ts';
import type { ClockState, GameView } from '../../../shared/types.ts';
import { fmtDays } from '../training/common.tsx';
import './clock.css';

/** The clock of a view, always complete (an old server or a broken slice → defaults). */
export const clockOfView = (game: GameView): ClockState => normalizeClock(game.clock);
export const dayOfView = (game: GameView): number => Math.max(0, Math.round(Number(game.training?.daysElapsed) || 0));

/** An ISO date in the user's language; `style` 'short': « Tue 14 Mar 2080 », 'long': « Tuesday 14 March 2080 », 'plain': « 14 March 2080 ». */
export function fmtWorldDate(iso: string, style: 'short' | 'long' | 'plain' = 'short'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(2000, Number(m[2]) - 1, Number(m[3])));
  d.setUTCFullYear(Number(m[1])); // years below 100 stay as written
  const opts: Intl.DateTimeFormatOptions =
    style === 'plain' ? { day: 'numeric', month: 'long', year: 'numeric' } : { weekday: style, day: 'numeric', month: style, year: 'numeric' };
  try {
    return new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', ...opts }).format(d);
  } catch {
    return iso;
  }
}

/** Today's in-world date in words (« 14 March 2080 »), '' when the GM set no date: the default of news and run dates. */
export function worldDateLabel(game: GameView): string {
  const iso = worldDate(clockOfView(game), dayOfView(game));
  return iso ? fmtWorldDate(iso, 'plain') : '';
}

/** « Day 12 » or the in-world date. */
function dayText(game: GameView, long = false): string {
  const iso = worldDate(clockOfView(game), dayOfView(game));
  return iso ? fmtWorldDate(iso, long ? 'long' : 'short') : t('Day {n}', { n: dayOfView(game) });
}

/** Make time pass (GM). Errors are toasted by send(). */
export function advanceClock(payload: { seconds: number } | { to: 'sunrise' | 'sunset' }): Promise<unknown> {
  return send('clock/advance', payload).catch(() => null);
}

export const openClock = () => setUI({ clockOpen: true });

/** Header chip: ☀ / ☾, the day and the time. The GM's opens the clock dialog. */
export function ClockChip({ game, compact }: GameProps & { compact?: boolean }) {
  const ui = useUI();
  const gm = game.me.role === 'gm';
  const c = clockOfView(game);
  const day = isDaytime(c);
  const next = nextSunEvent(c);
  const nextText = next.event === 'sunrise' ? t('Sunrise in {span}', { span: fmtSpan(next.in) }) : t('Sunset in {span}', { span: fmtSpan(next.in) });
  const title = `${dayText(game, true)} · ${fmtClockTime(c.time)}\n${nextText}${gm ? `\n${t('Click to make time pass or set the clock')}` : ''}`;
  const body = (
    <>
      <span className="clock-sun" aria-hidden="true">{day ? '☀' : '☾'}</span>
      {!compact && <span className="clock-day">{dayText(game)}</span>}
      <span className="clock-time">{fmtClockTime(c.time)}</span>
    </>
  );
  return (
    <>
      {gm ? (
        <button type="button" className="clock-chip clock-chip-gm" title={title} aria-label={t('Campaign clock')} onClick={openClock}>
          {body}
        </button>
      ) : (
        <span className="clock-chip" title={title} aria-label={t('Campaign clock')}>
          {body}
        </span>
      )}
      {gm && ui.clockOpen && <ClockDialog game={game} onClose={() => setUI({ clockOpen: false })} />}
    </>
  );
}

/** Seconds → 'HH:MM' for a time field. */
const hhmm = (sec: number): string => fmtClockTime(sec);

function ClockDialog({ game, onClose }: GameProps & { onClose: () => void }) {
  const c = clockOfView(game);
  const today = worldDate(c, dayOfView(game));
  const [hours, setHours] = useState(2);
  const [minutes, setMinutes] = useState(0);
  const [days, setDays] = useState(1);
  const [recover, setRecover] = useState(true);
  const [busy, setBusy] = useState(false);
  const next = nextSunEvent(c);
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const pass = (seconds: number) => run(() => advanceClock({ seconds }));
  const downtime = () =>
    run(async () => {
      const res = await send<{ completed: unknown[] }>('training/advanceDays', { days, recover }).catch(() => null);
      const time = fmtDays(days);
      if (res) toast(res.completed.length ? t('Downtime: {time} — {n} training(s) completed', { time, n: res.completed.length }) : t('Downtime: {time}', { time }), 'success');
    });
  const set = (patch: Record<string, string>) => send('clock/set', patch).catch(() => null);
  const custom = hours * HOUR_SEC + minutes * 60;

  return (
    <Modal title={t('Campaign clock')} width={560} onClose={onClose}>
      <div className="clock-now">
        <span className="clock-now-sun" aria-hidden="true">{isDaytime(c) ? '☀' : '☾'}</span>
        <div>
          <div className="clock-now-time">{fmtClockTime(c.time)}</div>
          <div className="muted">
            {dayText(game, true)}
            {today ? ` · ${t('Day {n}', { n: dayOfView(game) })}` : ''}
          </div>
        </div>
        <div className="clock-now-next small muted">
          {next.event === 'sunrise' ? t('Sunrise in {span}', { span: fmtSpan(next.in) }) : t('Sunset in {span}', { span: fmtSpan(next.in) })}
        </div>
      </div>

      <h3 className="clock-h">{t('Make time pass')}</h3>
      <div className="row wrap gap-s">
        <Button disabled={busy} onClick={() => pass(10 * 60)}>{t('+10 min')}</Button>
        <Button disabled={busy} onClick={() => pass(30 * 60)}>{t('+30 min')}</Button>
        <Button disabled={busy} onClick={() => pass(HOUR_SEC)}>{t('+1 h')}</Button>
        <Button disabled={busy} onClick={() => pass(8 * HOUR_SEC)}>{t('+8 h')}</Button>
        <Button disabled={busy} onClick={() => run(() => advanceClock({ to: 'sunrise' }))}>{t('☀ To the next sunrise')}</Button>
        <Button disabled={busy} onClick={() => run(() => advanceClock({ to: 'sunset' }))}>{t('☾ To the next sunset')}</Button>
      </div>
      <div className="row wrap gap-s clock-custom">
        <NumberInput small value={hours} min={0} max={24} onChange={setHours} />
        <span className="muted">{t('h')}</span>
        <NumberInput small value={minutes} min={0} max={59} step={5} onChange={setMinutes} />
        <span className="muted">{t('min')}</span>
        <Button variant="primary" disabled={busy || custom < 1 || custom > DAY_SEC} onClick={() => pass(custom)}>
          {t('Pass {span}', { span: fmtSpan(custom) })}
        </Button>
      </div>
      <p className="small muted">{t('Unbound spirits leave at sunrise and sunset, temporary background counts lose 1 point per hour, drugs and patches count down. Ending a fight adds 3 seconds per Combat Turn.')}</p>

      <h3 className="clock-h">{t('Downtime')}</h3>
      <div className="row wrap gap-s">
        <NumberInput small value={days} min={1} max={365} onChange={setDays} />
        <span className="muted">{t('day(s)')}</span>
        <Toggle value={recover} onChange={setRecover} label={t('Rest and recover')} title={t('The wounded heal naturally while the days pass (SR5 p. 207)')} />
        <Button disabled={busy} onClick={downtime}>{t('Advance days')}</Button>
      </div>
      <p className="small muted">{t('Whole days of downtime: training advances and the wounded heal (same as the Training tab). The time of day stays.')}</p>

      <h3 className="clock-h">{t('Set the clock')}</h3>
      <div className="clock-set">
        <label>
          <span className="small muted">{t('Time')}</span>
          <TextInput type="time" value={hhmm(c.time)} onChange={(v: string) => v && set({ time: v })} />
        </label>
        <label>
          <span className="small muted">{t('In-world date (today)')}</span>
          <TextInput type="date" value={today} onChange={(v: string) => set({ date: v })} />
        </label>
        <label>
          <span className="small muted">{t('Sunrise')}</span>
          <TextInput type="time" value={hhmm(c.sunrise)} onChange={(v: string) => v && set({ sunrise: v })} />
        </label>
        <label>
          <span className="small muted">{t('Sunset')}</span>
          <TextInput type="time" value={hhmm(c.sunset)} onChange={(v: string) => v && set({ sunset: v })} />
        </label>
      </div>
      <p className="small muted">{t('Setting the clock is a correction: no time passes. Without a date the clock shows the day number.')}</p>
    </Modal>
  );
}
