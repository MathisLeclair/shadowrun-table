// Music playlists: pure helpers shared by the server (60-audio.ts) and the browser (no DOM, no Node APIs).
// A playlist = its listed tracks (in order) + every music track carrying one of its tags. Every tag found on
// at least two music tracks is also an automatic playlist, id 'tag:<tag>', computed from the library (not stored).
import type { AudioPlaylist, AudioTrack } from '../../../shared/types.ts';

/** Id prefix of the automatic (per tag) playlists. */
export const TAG_PREFIX = 'tag:';
/** A built-in synth track never ends: inside a playlist it plays this long (seconds) before the next one. */
export const SYNTH_SLOT_S = 180;
/** Tags shared by fewer music tracks than this make no automatic playlist. */
const AUTO_MIN_TRACKS = 2;

interface PlaylistSource {
  tracks?: AudioTrack[] | null;
  playlists?: AudioPlaylist[] | null;
}

const musicOf = (src: PlaylistSource): AudioTrack[] => (Array.isArray(src.tracks) ? src.tracks : []).filter((t) => t && t.kind === 'music');

/** The automatic playlists: one per tag carried by at least two music tracks, most used first. */
export function autoPlaylists(src: PlaylistSource): AudioPlaylist[] {
  const count = new Map<string, number>();
  for (const t of musicOf(src)) for (const tag of new Set(t.tags || [])) if (tag) count.set(tag, (count.get(tag) || 0) + 1);
  return [...count]
    .filter(([, n]) => n >= AUTO_MIN_TRACKS)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => ({ id: TAG_PREFIX + tag, name: tag, trackIds: [], tags: [tag], shuffle: true }));
}

export const isAutoPlaylist = (id: unknown): boolean => typeof id === 'string' && id.startsWith(TAG_PREFIX);

/** A custom playlist by id, or the automatic one of a tag ('tag:combat'), even if fewer tracks carry it now. */
export function findPlaylist(src: PlaylistSource, id: unknown): AudioPlaylist | null {
  if (typeof id !== 'string' || !id) return null;
  if (isAutoPlaylist(id)) {
    const tag = id.slice(TAG_PREFIX.length);
    return tag ? { id, name: tag, trackIds: [], tags: [tag], shuffle: true } : null;
  }
  return (Array.isArray(src.playlists) ? src.playlists : []).find((p) => p && p.id === id) || null;
}

/** Music tracks of a playlist: listed ones in their order, then tagged ones by name (no duplicates). */
export function playlistTracks(src: PlaylistSource, pl: AudioPlaylist | null | undefined): AudioTrack[] {
  if (!pl) return [];
  const music = musicOf(src);
  const byId = new Map(music.map((t) => [t.id, t]));
  const out: AudioTrack[] = [];
  const seen = new Set<string>();
  const add = (t: AudioTrack | undefined) => {
    if (t && !seen.has(t.id)) {
      seen.add(t.id);
      out.push(t);
    }
  };
  for (const id of pl.trackIds || []) add(byId.get(id));
  const tags = new Set(pl.tags || []);
  if (tags.size) {
    music
      .filter((t) => (t.tags || []).some((g) => tags.has(g)))
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach(add);
  }
  return out;
}

/**
 * Order of the next round of a playlist. Shuffled rounds never start with `avoid` (the track that just played)
 * when there is another choice. `random` is injectable for tests.
 */
export function nextRound(ids: string[], shuffle: boolean, avoid: string | null = null, random: () => number = Math.random): string[] {
  const out = [...ids];
  if (!shuffle) return out;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (avoid && out.length > 1 && out[0] === avoid) [out[0], out[1]] = [out[1], out[0]];
  return out;
}
