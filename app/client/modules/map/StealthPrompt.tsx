// GM prompt (global): the oldest Sneaking check waiting for a decision. The GM sees the sneaker's hits and the NPC tokens
// that could notice them (👁 in sight / 👂 out of sight, distance, visual environment modifier), ticks the observers with
// their sense and Perception Test Modifiers (SR5 p. 135), rolls their Perception (alone or as a team, p. 49), then decides:
// « Hidden » or « Spotted ». While open, the candidates are outlined on the map (ui-store `stealthOutline`).
// Server: stealth/resolve, stealth/settle, stealth/drop (server/modules/26-stealth.ts).
import { useEffect, useMemo, useState } from 'react';
import { Button, NumberInput, Select, Toggle } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { setUI } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';
import { skillPool } from '/shared/sr5.ts';
import { PERCEPTION_MODS, perceptionLines, type PerceptionModId, type PerceptionSense } from '/shared/perception.ts';
import { Overlay } from '../sheet/common.tsx';
import { BookRef } from '../books/BookRef.tsx';
import type { Actor, GameView, StealthCandidate, StealthCheck, Token } from '../../../shared/types.ts';
import './map.css';

interface Row {
  tokenId: string;
  name: string;
  meters: number | null;
  sees: boolean | null;
  env: number;
  on: boolean;
  sense: PerceptionSense;
  mods: PerceptionModId[];
  useSneaking: boolean;
  /** Token without a sheet: the GM types its pool. */
  pool: number | null;
}

const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
const sheet = (game: GameView, tok: Token | undefined): Actor | null => {
  const a = tok?.actorId && !tok.vehicleId ? game.actors?.[tok.actorId] : null;
  return a && 'attributes' in a && a.attributes ? (a as Actor) : null;
};
const rowOf = (c: StealthCandidate): Row => ({
  tokenId: c.tokenId, name: c.name, meters: c.meters, sees: c.sees, env: c.env, on: c.sees, sense: c.sees ? 'visual' : 'hearing', mods: [], useSneaking: false, pool: null,
});

function PromptDialog({ game, check, count, onLater }: { game: GameView; check: StealthCheck; count: number; onLater: () => void }) {
  const map = game.maps?.[check.mapId];
  const tokens = map?.tokens || [];
  const sneaker = tokens.find((x) => x.id === check.tokenId);
  const sneakerName = sneaker?.name || game.actors?.[check.actorId]?.name || '?';
  const [rows, setRows] = useState<Row[]>(() => (check.candidates || []).map(rowOf));
  const ticked = rows.filter((r) => r.on);
  const [team, setTeam] = useState<boolean | null>(null);
  const teamOn = ticked.length > 1 && (team ?? true);
  const estimate = (r: Row): number => {
    const a = sheet(game, tokens.find((x) => x.id === r.tokenId));
    const lines = perceptionLines({ sense: r.sense, mods: r.mods, env: r.env }).reduce((n, l) => n + l.value, 0);
    return (a ? skillPool(a, r.useSneaking ? 'sneaking' : 'perception', { attrOverride: 'INT' }).pool : r.pool || 0) + lines;
  };
  const best = ticked.length ? ticked.reduce((a, b) => (estimate(b) > estimate(a) ? b : a)) : null;
  const [leaderPick, setLeader] = useState<string>('');
  const leaderId = ticked.some((r) => r.tokenId === leaderPick) ? leaderPick : best?.tokenId || '';
  const [busy, setBusy] = useState(false);
  const rolled = check.status === 'rolled';

  // Outline the candidates on the map while the prompt is open.
  const outline = useMemo(() => rows.map((r) => r.tokenId).join(','), [rows]);
  useEffect(() => {
    setUI({ stealthOutline: { mapId: check.mapId, tokenIds: outline ? outline.split(',') : [], sneakerId: check.tokenId } });
    return () => setUI({ stealthOutline: null });
  }, [check.mapId, check.tokenId, outline]);

  const patch = (id: string, p: Partial<Row>) => setRows((list) => list.map((r) => (r.tokenId === id ? { ...r, ...p } : r)));
  const toggleMod = (r: Row, id: PerceptionModId) => {
    let mods: PerceptionModId[] = r.mods.includes(id) ? r.mods.filter((m) => m !== id) : [...r.mods, id];
    if (id === 'farAway' && mods.includes('farAway')) mods = mods.filter((m) => m !== 'notNearby');
    if (id === 'notNearby' && mods.includes('notNearby')) mods = mods.filter((m) => m !== 'farAway');
    patch(r.tokenId, { mods });
  };
  const others = tokens.filter((x) => x.id !== check.tokenId && !rows.some((r) => r.tokenId === x.id));
  const addObserver = (id: string) => {
    const tok = tokens.find((x) => x.id === id);
    if (!tok) return;
    const has = !!sheet(game, tok);
    setRows((list) => [...list, { tokenId: tok.id, name: tok.name || '?', meters: null, sees: null, env: 0, on: true, sense: 'hearing', mods: [], useSneaking: false, pool: has ? null : 3 }]);
  };

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch {
      /* toast already shown */
    } finally {
      setBusy(false);
    }
  };
  const roll = () => run(() => send('stealth/resolve', {
    checkId: check.id, teamwork: teamOn, ...(teamOn ? { leaderId } : {}),
    observers: ticked.map((r) => ({ tokenId: r.tokenId, sense: r.sense, mods: r.mods, ...(r.useSneaking ? { useSneaking: true } : {}), ...(r.pool !== null ? { pool: r.pool } : {}) })),
  }));
  const settle = (outcome: 'hidden' | 'spotted') => run(() => send('stealth/settle', { checkId: check.id, outcome }));
  const drop = () => run(() => send('stealth/drop', { checkId: check.id }));
  const author = game.users?.[check.userId]?.name;

  return <Overlay title={t('Sneaking — {name}', { name: sneakerName })} onClose={onLater} width={640} actions={count > 1 ? <span className="faint small">{t('{n} waiting', { n: count })}</span> : null}>
    <div className="map-stealth-prompt">
      <div>
        🥷 <b>{sneakerName}</b>{' '}{t('Sneaking: {n} hits', { n: check.hits })}
        {check.critGlitch ? <span className="badge badge-red">{t('critical glitch')}</span> : check.glitch ? <span className="badge badge-amber">{t('glitch')}</span> : null}
        {author ? <span className="faint small"> · {t('asked by {player}', { player: author })}</span> : null}
        {' '}<BookRef source="SR5" page={135} />
      </div>
      {!rolled && <>
        {!rows.length && <div className="faint small">{t('No NPC token on this map could notice them.')}</div>}
        {rows.map((r) => <div key={r.tokenId} className={'map-stealth-row' + (r.on ? ' on' : '')}>
          <label className="map-stealth-row-main">
            <input type="checkbox" checked={r.on} onChange={(e) => patch(r.tokenId, { on: e.target.checked })} />
            <b className="grow">{r.name}</b>
            {r.meters !== null && <span className="mono small">{r.meters} m</span>}
            {r.sees === true && <span className="small" title={t('In line of sight and light')}>👁 {t('sees')}</span>}
            {r.sees === false && <span className="small faint" title={t('No line of sight, or too dark')}>👂 {t('out of sight')}</span>}
            {r.sense === 'visual' && r.env ? <span className="mono small bad" title={t('Visibility and light (SR5 p. 175)')}>{t('env.')} {signed(r.env)}</span> : null}
          </label>
          {r.on && <div className="row wrap gap-s map-stealth-row-opts">
            <Select small value={r.sense} onChange={(v) => patch(r.tokenId, { sense: v as PerceptionSense })} options={[{ value: 'visual', label: '👁 ' + t('sight') }, { value: 'hearing', label: '👂 ' + t('hearing') }]} />
            {PERCEPTION_MODS.map((m) => <button key={m.id} type="button" className={'chip' + (r.mods.includes(m.id) ? ' on' : '')} onClick={() => toggleMod(r, m.id)} title={t(m.label)}>
              {t(m.short)} {signed(m.value)}
            </button>)}
            {r.pool === null
              ? <Toggle value={r.useSneaking} onChange={(v) => patch(r.tokenId, { useSneaking: v })} label={t('use Sneaking')} title={t('The GM may let an observer use Sneaking + Intuition instead of Perception (SR5 p. 136)')} />
              : <span className="row gap-s small">{t('Dice pool')} <NumberInput small value={r.pool} min={1} max={40} onChange={(v) => patch(r.tokenId, { pool: v })} /></span>}
          </div>}
        </div>)}
        {others.length > 0 && <Select small value="" onChange={addObserver} options={[{ value: '', label: t('Add an observer…') }, ...others.map((x) => ({ value: x.id, label: x.name || '?' }))]} />}
        {ticked.length > 1 && <div className="row wrap gap-s">
          <Toggle value={teamOn} onChange={setTeam} label={t('Teamwork')} title={t('Several observers looking for the same thing (SR5 p. 49)')} />
          {teamOn && <span className="row gap-s small">{t('Leader')} <Select small value={leaderId} onChange={setLeader} options={ticked.map((r) => ({ value: r.tokenId, label: r.name }))} /></span>}
        </div>}
        <div className="row gap-s">
          <Button variant="primary" disabled={busy || !ticked.length} onClick={roll}>{t('Roll Perception')}</Button>
          <Button disabled={busy} onClick={() => settle('hidden')} title={t('Nobody rolls: the token is hidden')}>{t('Hidden')}</Button>
          <Button disabled={busy} onClick={onLater}>{t('Later')}</Button>
          <span className="grow" />
          <Button variant="danger" disabled={busy} onClick={drop}>{t('Drop')}</Button>
        </div>
      </>}
      {rolled && <>
        <table className="map-stealth-results">
          <tbody>
            {(check.results || []).map((r) => <tr key={r.tokenId} className={r.spotted ? 'spotted' : ''}>
              <td>{r.name}{r.leader ? <span className="badge badge-cyan">{t('leader')}</span> : null}{r.assist ? <span className="badge">{t('assists')}</span> : null}</td>
              <td className="small faint">{r.sense === 'visual' ? '👁' : '👂'}</td>
              <td className="mono">{t('{hits} vs {sneak}', { hits: r.hits, sneak: check.hits })}{r.critGlitch ? ' ⚠⚠' : r.glitch ? ' ⚠' : ''}</td>
              <td>{r.assist ? '' : r.spotted ? '✓ ' + t('spotted') : '✗ ' + t('not spotted')}</td>
            </tr>)}
          </tbody>
        </table>
        <div className="row gap-s">
          <Button variant="primary" disabled={busy} onClick={() => settle('hidden')}>{t('Hidden')}</Button>
          <Button variant="danger" disabled={busy} onClick={() => settle('spotted')}>{t('Spotted')}</Button>
          <Button disabled={busy} onClick={onLater}>{t('Later')}</Button>
          <span className="grow" />
          <Button variant="ghost" disabled={busy} onClick={drop}>{t('Drop')}</Button>
        </div>
      </>}
    </div>
  </Overlay>;
}

/** Global component: shows the GM the oldest open Sneaking check (« Later » hides it for the session). */
export default function StealthPrompt({ game }: GameProps) {
  const [later, setLater] = useState<string[]>([]);
  if (game.me?.role !== 'gm') return null;
  const open = (game.stealth?.checks || []).filter((x) => (x.status === 'gm' || x.status === 'rolled') && !later.includes(x.id)).sort((a, b) => a.ts - b.ts);
  const check = open[0];
  if (!check) return null;
  return <PromptDialog key={check.id + check.status} game={game} check={check} count={open.length} onLater={() => setLater((l) => [...l, check.id])} />;
}
