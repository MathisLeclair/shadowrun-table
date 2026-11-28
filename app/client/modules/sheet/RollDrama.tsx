// Roll drama overlay (global, every user): a short full-screen effect and a sound when a visible roll glitches or
// critically glitches, and a sting when someone uses Edge. Client-only and driven by the log (roll-drama.ts detects);
// each user picks in this browser which rolls get it and whether it makes a sound (RollDramaPicker, Journal & dés bar).
import { useEffect, useRef, useState } from 'react';

import { t } from '../../lib/i18n.ts';
import { getUI, setUI, useUI } from '../../lib/ui-store.ts';
import { POPOUT_TAB } from '../../lib/layout-store.ts';
import { playSfx } from '../audio/audio-core.ts';
import { cssVars } from './common.tsx';
import {
  DramaTracker, enqueue, isThrowing, onLanded, dramaWanted, entryActorId, isEdgeDrama, DRAMA_SFX, DRAMA_MODES,
  readDramaMode, readDramaSound, storeDramaMode, storeDramaSound,
  type Drama, type DramaKind, type DramaMode,
} from './roll-drama.ts';

import type { GameProps } from '../../lib/net.ts';
import type { GameView, LogEntry } from '../../../shared/types.ts';
import './rolldrama.css';

// Preference mirrored in the UI store (rollDrama, rollDramaSound) so every component re-renders on change.
setUI({ rollDrama: readDramaMode(), rollDramaSound: readDramaSound() });
export function setRollDramaMode(m: DramaMode) {
  if (!DRAMA_MODES.includes(m)) return;
  storeDramaMode(m);
  setUI({ rollDrama: m });
}
export function setRollDramaSound(on: boolean) {
  storeDramaSound(on);
  setUI({ rollDramaSound: on });
}

/** Translated label of a mode (literal keys for the i18n checker). */
function modeLabel(m: DramaMode): string {
  return m === 'all' ? t('Glitch & Edge effects: all rolls') : m === 'mine' ? t('Glitch & Edge effects: my rolls') : t('Glitch & Edge effects: off');
}
/** ⚡ button: click cycles all → mine → off, right-click toggles the sound. */
export function RollDramaPicker() {
  const ui = useUI();
  const m: DramaMode = ui.rollDrama || 'all';
  const sound = ui.rollDramaSound !== false;
  const next = DRAMA_MODES[(DRAMA_MODES.indexOf(m) + 1) % DRAMA_MODES.length];
  const title = `${modeLabel(m)} — ${t('click to change')}. ${sound ? t('Sound on') : t('Sound off')} — ${t('right-click to toggle the sound')}`;
  return <button
    type="button"
    className={'ld-filter rd-pick' + (m !== 'off' ? ' on' : '')}
    title={title}
    aria-label={modeLabel(m) + ', ' + (sound ? t('Sound on') : t('Sound off'))}
    onClick={() => setRollDramaMode(next)}
    onContextMenu={(e) => {
      e.preventDefault();
      setRollDramaSound(!sound);
    }}
  >
    ⚡ {m === 'off' ? t('drama::off') : m === 'mine' ? t('drama::me') : t('drama::all')}{!sound && m !== 'off' ? ' 🔇' : ''}
  </button>;
}

/** Duration (ms) of each effect; the CSS animations last as long. */
const DURATION: Record<DramaKind, number> = { critGlitch: 1800, glitch: 1000, pushLimit: 800, secondChance: 800, edgeSpend: 800 };
/** Wait at most this long for the 3D dice to land. */
const LAND_TIMEOUT = 4000;

/** Colour of whoever rolled (the same rule as Dice3D's rollColor). */
function dramaColor(game: GameView, e: LogEntry | undefined, actorId: string | null): string {
  const actorColor = actorId ? game.actors?.[actorId]?.color : undefined;
  if (actorColor) return actorColor;
  if (e?.userId === 'gm') return '#e0468f';
  const u = e?.userId ? game.users?.[e.userId] : undefined;
  const a = u && game.actors?.[(u.characterIds || [])[0]];
  return a?.color || '#3fd6d0';
}

function rollerName(game: GameView, e: LogEntry | undefined, actorId: string | null): string {
  const a = actorId ? game.actors?.[actorId] : undefined;
  if (a?.name) return a.name;
  if (!e) return '';
  if (e.authorI18n?.key) return t(e.authorI18n.key, e.authorI18n.params);
  return e.author === 'MJ' ? t('GM') : e.author || '';
}

interface Playing {
  drama: Drama;
  color: string;
  name: string;
  seq: number;
}

/** Translated label of a drama kind (literal keys for the i18n checker). */
function kindLabel(k: DramaKind): string {
  switch (k) {
    case 'critGlitch':
      return t('Critical glitch!');
    case 'glitch':
      return t('Glitch');
    case 'pushLimit':
      return t('Push the Limit');
    case 'secondChance':
      return t('Second Chance');
    default:
      return t('Edge');
  }
}

export default function RollDrama({ game }: GameProps) {
  const ui = useUI();
  const mode: DramaMode = ui.rollDrama || 'all';
  const tracker = useRef(new DramaTracker());
  const queue = useRef<Drama[]>([]);
  const busy = useRef(false);
  const timers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const offLanded = useRef<(() => void) | null>(null);
  const seq = useRef(0);
  const [cur, setCur] = useState<Playing | null>(null);
  const [live, setLive] = useState('');
  const gameRef = useRef(game);
  gameRef.current = game;

  const later = (fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  };

  function play(d: Drama) {
    const g = gameRef.current;
    const e = (g.log || []).find((x) => x.id === d.logId);
    const actorId = d.actorId || (e ? entryActorId(e) : null);
    const name = rollerName(g, e, actorId);
    setCur({ drama: d, color: dramaColor(g, e, actorId), name, seq: ++seq.current });
    setLive(name ? `${kindLabel(d.kind)} — ${name}` : kindLabel(d.kind));
    // Sound: never in a pop-out window (the main window plays it; its AudioEngine isn't mounted here).
    if (!POPOUT_TAB && getUI().rollDramaSound !== false) playSfx(DRAMA_SFX[d.kind]);
    later(() => {
      setCur(null);
      busy.current = false;
      pump();
    }, DURATION[d.kind]);
  }

  function pump() {
    if (busy.current) return;
    const d = queue.current.shift();
    if (!d) return;
    busy.current = true;
    // Let Dice3D (mounted before) register the throw of this entry first.
    later(() => {
      if (!isThrowing(d.logId)) return play(d);
      let done = false;
      const go = () => {
        if (done) return;
        done = true;
        offLanded.current?.();
        offLanded.current = null;
        play(d);
      };
      offLanded.current = onLanded((id) => {
        if (id === d.logId) go();
      });
      later(go, LAND_TIMEOUT);
    }, 0);
  }

  useEffect(() => {
    const fresh = tracker.current.update(game.log);
    if (mode === 'off' || !fresh.length) return;
    const byId = new Map((game.log || []).map((e) => [e.id, e]));
    const keep = fresh.filter((d) => {
      const e = byId.get(d.logId);
      return !!e && dramaWanted(game.me, e, mode);
    });
    if (!keep.length) return;
    queue.current = enqueue(queue.current, keep);
    pump();
  }, [game.log]);

  useEffect(() => {
    if (mode !== 'off') return;
    queue.current = [];
  }, [mode]);

  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      offLanded.current?.();
    },
    []
  );

  const k = cur?.drama.kind;
  const label = k ? kindLabel(k) : '';
  return <div className="rd-root">
    <div className="rd-sr" aria-live="polite">{live}</div>
    {cur && k &&
    <div key={cur.seq} className={'rd-layer rd-' + (isEdgeDrama(k) ? 'edge' : k)} style={cssVars({ '--pc': cur.color })} aria-hidden="true">
      {k === 'glitch' && <>
        <div className="rd-static top" />
        <div className="rd-static bottom" />
        <div className="rd-scan" />
        <div className="rd-glitch-text" data-text={label}>{label}</div>
      </>}
      {k === 'critGlitch' && <>
        <div className="rd-flicker" />
        <div className="rd-vignette" />
        <div className="rd-crit-box">
          <div className="rd-crit-text" data-text={label}>{label}</div>
          {cur.name && <div className="rd-crit-name">{cur.name}</div>}
        </div>
      </>}
      {isEdgeDrama(k) && <>
        <div className="rd-sweep" />
        <div className="rd-edge-text">
          <span className="rd-edge-label">{label}</span>
          {cur.name && <span className="rd-edge-name">{cur.name}</span>}
        </div>
      </>}
    </div>}
  </div>;
}
