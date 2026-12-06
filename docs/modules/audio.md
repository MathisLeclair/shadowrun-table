# Audio (ambience, music, sound effects)

| | |
|---|---|
| server | `server/modules/60-audio.ts` (owner of `state.audio`) |
| client | `client/modules/audio/` (AudioPage, SoundDock, AudioEngine (global), `catalog.ts`, `sfx.ts` procedural effects, `playlists.ts` pure playlist helpers, also used by the server) |
| tests | `node tools/test-audio.ts` (port 3912) |

## State

Types `AudioState`, `AudioTrack`, `AudioChannel`, `AudioScene`, `AudioPlaylist`.
```js
audio: {
  master: 0.8,
  ambient: { trackId: string|null, volume: 0.5, startedAt },   // looping atmosphere, synced to everyone
  music: { trackId: string|null, volume: 0.4, startedAt,
           playlistId?, queue?, history? },                     // queue/history: GM only
  tracks: [{ id, name, kind: 'ambient'|'music'|'sfx', source: 'synth'|'url', preset?: 'rain'|..., url?, tags?, credit? }],
  scenes?: [{ id, name, ambient, music, mapId? }],   // one-click presets; music may be a playlist id
  playlists?: [{ id, name, trackIds, tags, shuffle }],
  combatMusic?: string|null,   // track or playlist id started with a combat
  resumeMusic?: string|null,   // what to restore when that combat ends
}
```

## Playlists

A playlist feeds the music channel: its tracks follow one another instead of looping. It holds its listed
`trackIds` (in order) plus every music track carrying one of its `tags` (so tracks tagged later join it). Every tag
carried by at least two music tracks is also an **automatic playlist**, id `tag:<tag>`, computed from the library
(`autoPlaylists()`), never stored. Anywhere a music track id is accepted (`audio/setMusic`, scene `music`,
`combatMusic`), a playlist id is too.

- The server keeps the order: `music.queue` (rest of the round, reshuffled each round when `shuffle`, never starting
  with the track that just played) and `music.history` (for « previous »). Players only see `playlistId`.
- Tracks play once on every device. When one ends (a file: ~2 s before its end, so the next one crossfades; a synth
  track: `SYNTH_SLOT_S` = 180 s after it started), the device sends `audio/trackEnded { trackId, startedAt }`
  (role `any`). The GM's device reports at once, players' devices after 2.5–4 s and only if nobody did. The server
  advances only when both match the current track and it has played ≥ 4 s, so the first report wins.
- Combat music: the GM's client sends `audio/combatMusic { active }` when `combat.active` flips. Start: plays
  `combatMusic` and stores the current source in `resumeMusic`. End: restores it, unless the GM changed the music
  during the fight.
Music library: `data/assets/music/` (not in git, served at `/assets/music/`, credits in its `CREDITS.md`) = seed tracks
`trk_lib_*` (tags: mood + artist), also shipped in the `vierge` pack. A seed scene may carry `replaces: { music:
oldValue }`: on an existing table the channel is upgraded only if it still holds `oldValue` (the GM never changed it).

## Sound effects

Transient event `'sfx'` `{ id, volume? }` → every client plays it. **Standard sfx ids** (any module may emit them, type
`SfxId`): `dice`, `door-open`, `door-close`, `door-locked`, `gunshot-pistol`, `gunshot-rifle`, `gunshot-auto`,
`explosion`, `hit-melee`, `glass-break`, `alarm`, `footsteps`, `notify`, `matrix-glitch`, `spell-cast`, `heal`,
`death`, `cash`, `level-up`, `ping`, `glitch` (bit-crushed stutter, ~0.4 s), `crit-glitch` (detuned FM fall, low boom,
static tail, ~1.5 s), `edge` (rising shimmer chord, ~0.7 s). The last three are played locally by the roll drama
([dice.md](dice.md#roll-drama)) on glitches and Edge; the server never emits them, the GM can play them from the board.

## Actions

`audio/setAmbient|setMusic|setVolume|sfx|addTrack|updateTrack|removeTrack|saveScene|applyScene|deleteScene|stopAll|
setOptions` (`autoScenes`, `combatMusic`), playlists: `audio/savePlaylist|deletePlaylist|playPlaylist { playlistId,
trackId? }|next|prev|trackEnded|combatMusic`.
