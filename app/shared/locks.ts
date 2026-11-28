// Door locks (SR5 p. 359-360) and the B&E gear that bypasses them (SR5 p. 447-448). Pure: used by the server (20-maps cleans the
// lock data, 35-gear runs `gear/lock`) and the map client (LockDialog lists the steps and why one is unavailable).
// Choices recorded in docs/rules/locks.md: the autopicker adds its Rating to the limit plus, wireless, its Rating in dice (Chummer and
// p. 447; p. 359 says dice); a forged keycard has the copier's Rating.
import type { DoorLock, DoorLockKind, Gear, LockStep } from './types.ts';

/** Marker for the i18n checker: English keys stored as data, translated by the client. */
const tk = (s: string): string => s;

export const DOOR_LOCK_KINDS: DoorLockKind[] = ['key', 'keypad', 'cardreader', 'biometric'];
export const LOCK_STEPS: LockStep[] = ['pick', 'case', 'rewire', 'sequence', 'passkey'];

export const LOCK_KIND_LABEL: Record<DoorLockKind, string> = {
  key: tk('Key lock'),
  keypad: tk('Keypad maglock'),
  cardreader: tk('Cardreader maglock'),
  biometric: tk('Biometric maglock'),
};
export const LOCK_STEP_LABEL: Record<LockStep, string> = {
  pick: tk('Pick the lock'),
  case: tk('Remove the case'),
  rewire: tk('Rewire the keypad'),
  sequence: tk('Use a sequencer'),
  passkey: tk('Use a passkey or forged keycard'),
};

/** Catalog ids (data/catalog/gear.json). */
export const LOCK_GEAR = {
  lockpick: '0fdeb240-743c-4a9d-9cf1-fef0990575bb',
  autopicker: 'af829cba-8d5e-40fd-b37b-e5266c29c55a',
  sequencer: 'fe4ea7f4-df9b-4bda-a0ca-26347ca85738',
  passkey: 'ea6c4929-0bd5-413f-a023-f9ca0a9f4ea3',
  copier: 'dcab11fa-b31a-49bd-ba43-3a9009072e4e',
  toolKit: '64fa5212-1d58-4e94-9cc1-9e3eb10773ed',
} as const;
export type LockTool = 'lockpick' | 'autopicker' | 'sequencer' | 'passkey' | 'forgedKeycard' | 'copier' | 'toolKit';

/** English / French names (also matched without a trailing « (…) » or « R4 », like the gear actions). */
const TOOL_NAMES: Array<[LockTool, RegExp]> = [
  ['lockpick', /^(lockpick set|kit de serrurerie|kit de crochetage)$/i],
  ['autopicker', /^(autopicker|autocrocheteur)$/i],
  ['sequencer', /^(sequencer|s[ée]quenceur)$/i],
  ['passkey', /^(maglock passkey|passe maglock|passe-partout maglock)$/i],
  ['forgedKeycard', /^(forged keycard|carte magn[ée]tique contrefaite|fausse carte magn[ée]tique)$/i],
  ['copier', /^(keycard copier|copieur de cartes?( magn[ée]tiques?)?)$/i],
  ['toolKit', /^(tool kit|kit d'outillage|trousse à outils)$/i],
];

type GearLike = Partial<Pick<Gear, 'name' | 'nameEn' | 'nameFr' | 'catalogId' | 'rating' | 'choice'>>;

function namesOf(item: GearLike): string[] {
  const out = new Set<string>();
  for (const n of [item.name, item.nameEn, item.nameFr]) {
    const s = String(n || '').trim().replace(/\s+/g, ' ');
    if (!s) continue;
    out.add(s);
    out.add(s.replace(/\s*\([^)]*\)\s*$/, ''));
    out.add(s.replace(/\s+r\d+$/i, ''));
  }
  out.delete('');
  return [...out];
}

/** Which lock tool an item is (catalog id first, then its names), or null. */
export function lockToolOf(item: GearLike | null | undefined): LockTool | null {
  if (!item) return null;
  const id = String(item.catalogId || '');
  for (const [k, v] of Object.entries(LOCK_GEAR)) if (id && v === id) return k as LockTool;
  const names = namesOf(item);
  for (const [k, re] of TOOL_NAMES) if (names.some((n) => re.test(n))) return k;
  return null;
}

/** A Tool Kit good for Hardware: its choice is Hardware (« Matériel »), or empty (SR5 p. 443: kits are per skill). */
export function isHardwareKit(item: GearLike | null | undefined): boolean {
  if (lockToolOf(item) !== 'toolKit') return false;
  const c = String(item?.choice || '').trim();
  return !c || /hardware|mat[ée]riel/i.test(c);
}

/** Rating of a tool (at least 1). */
export const toolRating = (item: GearLike): number => Math.max(1, Math.min(12, Math.round(Number(item.rating) || 1)));

/** Name of a forged keycard made by a copier of that Rating (stored name, English; the French in nameFr). */
export const forgedKeycardItem = (rating: number) => ({
  name: `Forged keycard (Rating ${rating})`,
  nameEn: `Forged keycard (Rating ${rating})`,
  nameFr: `Carte magnétique contrefaite (indice ${rating})`,
  category: 'Breaking and Entering Gear',
  categoryFr: "Matériel d'intrusion",
  rating,
  qty: 1,
  source: 'SR5',
  page: 448,
});

/** The steps a lock kind offers (biometric: none, the GM resolves it). */
export function stepsFor(kind: DoorLockKind): LockStep[] {
  if (kind === 'key') return ['pick'];
  if (kind === 'keypad') return ['case', 'rewire', 'sequence'];
  if (kind === 'cardreader') return ['case', 'rewire', 'passkey'];
  return [];
}

/** Why a step cannot be taken on this lock (dictionary key), or null. `tools` = the lock tools within the user's reach. */
export function stepBlocker(lock: Pick<DoorLock, 'kind' | 'caseOpen'>, step: LockStep, tools: Iterable<LockTool> = []): string | null {
  const has = new Set(tools);
  if (lock.kind === 'biometric') return tk('The GM resolves print and voice scanners');
  if (!stepsFor(lock.kind).includes(step)) return tk('Not for this kind of lock');
  if (step === 'pick' && !has.has('lockpick') && !has.has('autopicker')) return tk('Needs a lockpick set or an autopicker');
  if (step === 'case' && lock.caseOpen) return tk('The case is already open');
  if ((step === 'rewire' || step === 'sequence') && !lock.caseOpen) return tk('Open the case first');
  if (step === 'sequence' && !has.has('sequencer')) return tk('Needs a sequencer');
  if (step === 'passkey' && !has.has('passkey') && !has.has('forgedKeycard')) return tk('Needs a maglock passkey or a forged keycard');
  return null;
}

/** Threshold of an extended step (pick: Lock Rating; case / rewire: Maglock Rating × 2 — SR5 p. 359); null for opposed steps. */
export function stepThreshold(lock: Pick<DoorLock, 'rating'>, step: LockStep): number | null {
  const r = Math.max(1, Math.round(Number(lock.rating) || 1));
  if (step === 'pick') return r;
  if (step === 'case' || step === 'rewire') return r * 2;
  return null;
}

/** Clean a lock from a client or a saved map (GM data). null when absent / invalid. */
export function cleanDoorLock(raw: unknown): DoorLock | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const kind = DOOR_LOCK_KINDS.includes(src.kind as DoorLockKind) ? (src.kind as DoorLockKind) : null;
  if (!kind) return null;
  const int = (v: unknown, lo: number, hi: number, d: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
  };
  const out: DoorLock = { kind, rating: int(src.rating, 1, 6, 4) };
  const at = int(src.antiTamper, 0, 4, 0);
  if (at && kind !== 'key') out.antiTamper = at;
  if (src.caseOpen && kind !== 'key') out.caseOpen = true;
  if (src.alarm) out.alarm = true;
  const p = src.progress as Record<string, unknown> | undefined;
  if (p && typeof p === 'object' && typeof p.actorId === 'string' && ['pick', 'case', 'rewire'].includes(String(p.step))) {
    out.progress = { actorId: p.actorId.slice(0, 80), step: p.step as 'pick' | 'case' | 'rewire', hits: int(p.hits, 0, 200, 0), rolls: int(p.rolls, 0, 200, 0) };
  }
  return out;
}

/** What a player sees of a lock: its kind and whether the case is open. */
export function playerLock(lock: DoorLock | null | undefined): Pick<DoorLock, 'kind' | 'caseOpen'> | undefined {
  if (!lock) return undefined;
  return { kind: lock.kind, ...(lock.caseOpen ? { caseOpen: true } : {}) };
}
