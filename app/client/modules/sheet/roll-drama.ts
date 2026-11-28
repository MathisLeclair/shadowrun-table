// Roll drama (pure logic, no JSX: unit-tested in Node by tools/test-roll-drama.ts). Detects, from the log entries a
// user receives, the moments that get a full-screen effect and a sound (RollDrama.tsx): a glitch or a critical glitch
// (computed by rollDice() in shared/sr5.ts, SR5 p. 45-46) and Edge (SR5 p. 56: Push the Limit = roll.explode, Second
// Chance = dice/secondChance, a plain Edge spend = edge/spend's system entry). Client-only: visibility comes from the
// log itself (players never receive gmOnly entries or others' whispers).
import { tk } from '../../lib/i18n.ts';
import type { LogEntry } from '../../../shared/types.ts';

export type DramaKind = 'critGlitch' | 'glitch' | 'pushLimit' | 'secondChance' | 'edgeSpend';
export interface Drama {
  kind: DramaKind;
  logId: string;
  actorId: string | null;
  /** English UI key (render with t()). */
  label: string;
}

/** Label (UI key) of each kind. */
export const DRAMA_LABEL: Record<DramaKind, string> = {
  critGlitch: tk('Critical glitch!'),
  glitch: tk('Glitch'),
  pushLimit: tk('Push the Limit'),
  secondChance: tk('Second Chance'),
  edgeSpend: tk('Edge'),
};
/** Sound effect id (shared SfxId) of each kind. */
export const DRAMA_SFX: Record<DramaKind, string> = { critGlitch: 'crit-glitch', glitch: 'glitch', pushLimit: 'edge', secondChance: 'edge', edgeSpend: 'edge' };
/** True for the Edge stings. */
export const isEdgeDrama = (k: DramaKind): boolean => k === 'pushLimit' || k === 'secondChance' || k === 'edgeSpend';

/** The character a log entry is about (Matrix rolls carry it in entry.matrix, Edge spends in entry.edgeSpend). */
export function entryActorId(e: LogEntry): string | null {
  return e.roll?.actorId || e.matrix?.actorId || e.edgeSpend?.actorId || null;
}

/** prev = the same entry in the previous view (undefined if new). Returns 0-2 dramas, in play order. */
export function dramasFor(prev: LogEntry | undefined, entry: LogEntry): Drama[] {
  const out: Drama[] = [];
  const add = (kind: DramaKind) => out.push({ kind, logId: entry.id, actorId: entryActorId(entry), label: DRAMA_LABEL[kind] });
  const r = entry.roll;
  if (!prev) {
    if (r && Array.isArray(r.dice)) {
      if (r.explode) add('pushLimit');
      if (r.critGlitch) add('critGlitch');
      else if (r.glitch) add('glitch');
    }
    if (entry.edgeSpend) add('edgeSpend');
    return out;
  }
  // Second Chance mutates the roll in place; it cannot negate a glitch, so the glitch flag is not replayed.
  if (r?.secondChance && !prev.roll?.secondChance) add('secondChance');
  return out;
}

/** What is kept of an entry between two views (the server mutates rolls in place: copy what dramasFor() compares). */
function snapshot(e: LogEntry): LogEntry {
  return { ...e, roll: e.roll ? { ...e.roll } : undefined };
}

/**
 * Feeds successive log views and returns the new dramas. The first view (page load / login) is never played. After
 * a burst (reconnection) only the dramas of the last 2 entries are kept.
 */
export class DramaTracker {
  private prev: Map<string, LogEntry> | null = null;

  update(log: LogEntry[] | null | undefined): Drama[] {
    const entries = log || [];
    const prev = this.prev;
    this.prev = new Map(entries.map((e) => [e.id, snapshot(e)]));
    if (!prev) return [];
    const groups: Drama[][] = [];
    for (const e of entries) {
      const d = dramasFor(prev.get(e.id), e);
      if (d.length) groups.push(d);
    }
    return groups.slice(-2).flat();
  }
}

/** Queue limit: at most this many dramas wait to be played. */
export const MAX_QUEUE = 3;
/** Append to a queue, keeping the most recent MAX_QUEUE. */
export function enqueue<T>(queue: T[], items: T[]): T[] {
  return queue.concat(items).slice(-MAX_QUEUE);
}

// ---------------------------------------------------------------------------
// « The 3D dice landed » pub/sub: Dice3D emits when a throw lands, RollDrama waits for it before playing.
// ---------------------------------------------------------------------------
const landedListeners = new Set<(logId: string) => void>();
const throwing = new Set<string>();
/** Dice3D: a throw of this entry started (RollDrama then waits for emitLanded). */
export function emitThrowing(logId: string): void {
  throwing.add(logId);
}
/** True while Dice3D is throwing that entry. */
export function isThrowing(logId: string): boolean {
  return throwing.has(logId);
}
/** Dice3D: the dice of that entry landed (or the throw was dropped). */
export function emitLanded(logId: string): void {
  throwing.delete(logId);
  landedListeners.forEach((fn) => fn(logId));
}
export function onLanded(fn: (logId: string) => void): () => void {
  landedListeners.add(fn);
  return () => {
    landedListeners.delete(fn);
  };
}

// ---------------------------------------------------------------------------
// Preference (per browser): which rolls get the drama, and whether it makes a sound.
// ---------------------------------------------------------------------------
export type DramaMode = 'all' | 'mine' | 'off';
export const DRAMA_MODES: DramaMode[] = ['all', 'mine', 'off'];
const LS_MODE = 'sr.rolldrama';
const LS_SOUND = 'sr.rolldrama.sound';
export function readDramaMode(): DramaMode {
  try {
    const v = localStorage.getItem(LS_MODE) as DramaMode | null;
    return v && DRAMA_MODES.includes(v) ? v : 'all';
  } catch {
    return 'all';
  }
}
export function readDramaSound(): boolean {
  try {
    return localStorage.getItem(LS_SOUND) !== 'off';
  } catch {
    return true;
  }
}
export function storeDramaMode(m: DramaMode): void {
  try {
    localStorage.setItem(LS_MODE, m);
  } catch {}
}
export function storeDramaSound(on: boolean): void {
  try {
    localStorage.setItem(LS_SOUND, on ? 'on' : 'off');
  } catch {}
}

/** Who the drama is for in 'mine' mode: own rolls, and (players) rolls on own characters — like Dice3D's wanted(). */
export function dramaWanted(me: { id: string; role: string; characterIds?: string[] }, e: LogEntry, mode: DramaMode): boolean {
  if (mode === 'off') return false;
  if (mode === 'all') return true;
  if (e.userId === me.id) return true;
  const actorId = entryActorId(e);
  return me.role !== 'gm' && !!actorId && (me.characterIds || []).includes(actorId);
}
