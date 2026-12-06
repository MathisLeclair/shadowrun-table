// Global audio player, mounted once for every user (GM and players).
// Follows game.audio (ambient + music loops, volumes), plays 'sfx' events, and shows:
//  - « 🔊 Activer le son » until the browser lets us play audio (autoplay policy),
//  - for players, a tiny collapsible per-device volume / mute control (bottom-left).
import { useEffect, useRef, useState } from 'react';
import { send, useServerEvent, type GameProps } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { syncAudio, playSfx, stopAllSfx, unlock, useAudioState, tryEarlyUnlock, onTrackEnded, currentMusic } from './audio-core.ts';
import { LocalVolume, trackLabel, lsGet, lsSet } from './widgets.tsx';
import { t } from '../../lib/i18n.ts';
import type { GameView } from '../../../shared/types.ts';
import './audio.css';

/** What useAudioState() returns (audio-core.js). */
interface AudioUiState {
  supported: boolean;
  unlocked: boolean;
  local: number;
  muted: boolean;
  previewKey: string | null;
}

/** GM only: when the active map changes, apply the audio scene linked to it (if enabled). */
function useAutoScene(game: GameView | null | undefined) {
  const isGM = game?.me?.role === 'gm';
  const mapId = game?.scene?.activeMapId ?? null;
  const prev = useRef(mapId);
  useEffect(() => {
    if (prev.current === mapId) return;
    prev.current = mapId;
    const audio = game?.audio;
    if (!isGM || !mapId || !audio?.autoScenes) return;
    const scene = (audio.scenes || []).find((s) => s.mapId === mapId);
    if (!scene) return;
    send('audio/applyScene', { sceneId: scene.id }, { silent: true }).then(
      () => toast(t('Ambience: {name}', { name: scene.name }), 'info', 2500),
      () => {}
    );
  }, [mapId]);
}

/**
 * Playlist tracks play once: when one ends here, tell the server so it moves on. The GM's device reports at
 * once; players' devices wait a little and report only if nobody did (the server keeps the first report).
 */
function useTrackEndReports(isGM: boolean) {
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const report = (trackId: string, startedAt: number) => send('audio/trackEnded', { trackId, startedAt }, { silent: true }).catch(() => {});
    onTrackEnded((trackId, startedAt) => {
      if (isGM) return void report(trackId, startedAt);
      const timer = setTimeout(() => {
        timers.delete(timer);
        const cur = currentMusic();
        if (cur && cur.trackId === trackId && cur.startedAt === startedAt) report(trackId, startedAt);
      }, 2500 + Math.random() * 1500);
      timers.add(timer);
    });
    return () => {
      onTrackEnded(null);
      for (const timer of timers) clearTimeout(timer);
    };
  }, [isGM]);
}

/** GM only: when a combat starts / ends, start the combat music / restore the previous one (if set). */
function useCombatMusic(game: GameView | null | undefined) {
  const isGM = game?.me?.role === 'gm';
  const active = !!game?.combat?.active;
  const prev = useRef(active);
  useEffect(() => {
    if (prev.current === active) return;
    prev.current = active;
    if (!isGM || !game?.audio?.combatMusic) return;
    send('audio/combatMusic', { active }, { silent: true }).catch(() => {});
  }, [active]);
}

function PlayerControl({ game, st }: { game: GameView; st: AudioUiState }) {
  const [open, setOpen] = useState(() => lsGet('sr.audio.panelOpen', '0') === '1');
  const toggle = () => {
    setOpen(!open);
    lsSet('sr.audio.panelOpen', open ? '0' : '1');
  };
  const amb = trackLabel(game, game.audio?.ambient?.trackId);
  const mus = trackLabel(game, game.audio?.music?.trackId);
  const silent = st.muted || st.local === 0;
  return (
    <div className={'audio-float' + (open ? ' open' : '')}>
      <button
        className={'audio-float-btn' + ((amb || mus) && !silent ? ' playing' : '')}
        onClick={toggle}
        title={open ? t('Hide sound settings') : t('Sound settings')}
        aria-label={t('Sound settings')}
        aria-expanded={open}
      >
        {silent ? '🔇' : amb || mus ? '🔊' : '🔈'}
      </button>
      {open && (
        <div className="audio-float-panel">
          <div className="audio-float-now">
            <span>
              {t('Ambience:')} <b>{amb || '—'}</b>
            </span>
            <span>
              {t('Music:')} <b>{mus || '—'}</b>
            </span>
          </div>
          <LocalVolume label={t('Volume')} />
        </div>
      )}
    </div>
  );
}

export default function AudioEngine({ game }: GameProps) {
  const st: AudioUiState = useAudioState();
  const audio = game?.audio;

  useEffect(() => {
    tryEarlyUnlock();
    return () => {
      try {
        syncAudio(null);
      } catch {}
    };
  }, []);

  useEffect(() => {
    try {
      syncAudio(audio);
    } catch (err) {
      console.warn('[audio] sync', err);
    }
  }, [audio]);

  useServerEvent(
    'sfx',
    (e: { id?: unknown; volume?: number; url?: unknown } | null) => {
      if (e && typeof e.id === 'string') playSfx(e.id, e.volume ?? 1, typeof e.url === 'string' ? e.url : undefined);
    },
    []
  );
  useServerEvent('audio-stop', () => stopAllSfx(), []);
  useAutoScene(game);
  useCombatMusic(game);
  useTrackEndReports(game?.me?.role === 'gm');

  if (!st.supported || !game) return null;
  if (!st.unlocked) {
    return (
      <button className="audio-unlock" onClick={unlock} title={t('The browser blocks sound until you interact with the page')}>
        🔊 {t('Enable sound')}
      </button>
    );
  }
  if (game.me?.role === 'gm') return null; // the GM has full controls in the Ambiance tab and Sons dock
  return <PlayerControl game={game} st={st} />;
}
