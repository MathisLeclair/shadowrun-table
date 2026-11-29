// Pinned rolls (#102): rolls a player keeps one tap away on the phone « My turn » screen (« Predator burst »,
// « Sneaking »). Stored on the actor (actor.pinnedRolls), set with actor/update by its owner; each entry is only a
// roll preset: the server recomputes the pool, limit and modifiers at roll time as for any 'dice/roll' / attack.
import { ATTRS } from './sr5.ts';
import { ROLL_TESTS } from './modifiers.ts';
import type { PinnedRoll } from './types.ts';

export const MAX_PINNED_ROLLS = 16;
const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const MATRIX_LIMITS = ['attack', 'sleaze', 'dataProcessing', 'firewall'];

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const ref = (v: unknown): string | undefined => (typeof v === 'string' && ID_RE.test(v) ? v : undefined);
const attrKey = (v: unknown): string | undefined => (typeof v === 'string' && (ATTRS as readonly string[]).includes(v) ? v : undefined);

/**
 * Clean list of pinned rolls, or null when the value is not a list. Entries without a name or without anything to
 * roll (skill, attribute, weapon) are dropped; at most MAX_PINNED_ROLLS, ids made unique.
 */
export function sanitizePinnedRolls(value: unknown, newId: () => string): PinnedRoll[] | null {
  if (!Array.isArray(value)) return null;
  const out: PinnedRoll[] = [];
  const ids = new Set<string>();
  for (const raw of value.slice(0, MAX_PINNED_ROLLS * 2)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const name = text(r.name, 60);
    const p: PinnedRoll = { id: ref(r.id) && !ids.has(r.id as string) ? (r.id as string) : newId(), name };
    const skillId = ref(r.skillId);
    const attr = attrKey(r.attr);
    const attr2 = attrKey(r.attr2);
    const weaponId = ref(r.weaponId);
    if (skillId) p.skillId = skillId;
    if (attr) p.attr = attr;
    if (attr2 && attr) p.attr2 = attr2;
    if (weaponId) p.weaponId = weaponId;
    if (typeof r.test === 'string' && ROLL_TESTS.includes(r.test)) p.test = r.test;
    if (typeof r.matrixLimit === 'string' && MATRIX_LIMITS.includes(r.matrixLimit)) p.matrixLimit = r.matrixLimit;
    if (r.useSpec === true) p.useSpec = true;
    const label = text(r.label, 120); // the roll's own label (English key or a name), as the roll dialog sends it
    if (label) p.label = label;
    if (!name || !(p.skillId || p.attr || p.weaponId)) continue;
    ids.add(p.id);
    out.push(p);
    if (out.length >= MAX_PINNED_ROLLS) break;
  }
  return out;
}
