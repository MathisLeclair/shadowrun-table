// Cyberlimb attributes (SR5 p. 456): a cyberlimb has Strength 3 and Agility 3 of its own, raised by customization (chosen
// at purchase, up to the natural maximum) and by cyberlimb enhancements (Rating 1-3, one of each per limb); no other
// augmentation touches them. A partial limb's attributes count for tests made with that limb only.
// A cyber implant weapon installed in a cyberlimb (hand razors, spurs, a cybergun…) attacks with the limb's Agility and
// hits with its Strength, like Chummer5a (Weapon: the attributes of the cyberware the weapon sits in, walking up its parents).
// Pure: used by the server roll (10-characters performRoll, 33-attacks weaponDamage) and the sheet's previews.
import type { ActorLike } from './types.ts';

type LimbAug = { id: string; name?: string; nameEn?: string; nameFr?: string; rating?: number | null; parentId?: string; disabled?: boolean };
type WeaponLike = { augId?: string } | null | undefined;

const namesOf = (a: LimbAug): string => [a.name, a.nameEn, a.nameFr].filter(Boolean).join(' | ');

/** Obvious / synthetic arms, legs, hands and feet (modular ones too), French names included. Skulls and torsos hold no weapon hand. */
const LIMB_RE = /\b(obvious|synthetic)\b[^|]*\b(arm|leg|hand|foot)\b|\b(bras|main|jambe|mollet|pied)\b[^|]*\bcybern[ée]tique/i;
const CUSTOM_RE: Record<'STR' | 'AGI', RegExp> = { AGI: /customized agility|agilit[ée] personnalis[ée]e/i, STR: /customized strength|force personnalis[ée]e/i };
const ENH_RE: Record<'STR' | 'AGI', RegExp> = { AGI: /enhanced agility|am[ée]lioration d'agilit[ée]/i, STR: /enhanced strength|am[ée]lioration de force/i };

export const isCyberlimb = (a: LimbAug | null | undefined): boolean => !!a && LIMB_RE.test(namesOf(a));

/** Strength and Agility of one cyberlimb: base 3, customization (its Rating is the new value), + enhancements. */
export function limbAttributes(limb: LimbAug, augs: readonly LimbAug[]): { STR: number; AGI: number } {
  const out = { STR: 3, AGI: 3 };
  const parts = augs.filter((x) => x && x.parentId === limb.id && !x.disabled);
  for (const k of ['STR', 'AGI'] as const) {
    for (const p of parts) if (CUSTOM_RE[k].test(namesOf(p))) out[k] = Math.max(out[k], Number(p.rating) || 0);
    for (const p of parts) if (ENH_RE[k].test(namesOf(p))) out[k] += Math.max(0, Number(p.rating) || 0);
  }
  return out;
}

/** The cyberlimb an implant weapon sits in (its implant, or the closest limb above it), with the limb's attributes. */
export function weaponLimb(actor: ActorLike | null | undefined, weapon: WeaponLike): { limb: LimbAug; STR: number; AGI: number } | null {
  const augs = ((actor as { augmentations?: LimbAug[] } | null | undefined)?.augmentations || []).filter((x) => x && x.id);
  if (!weapon?.augId || !augs.length) return null;
  const byId = new Map(augs.map((x) => [x.id, x]));
  const seen = new Set<string>();
  for (let cur = byId.get(weapon.augId); cur && !seen.has(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
    seen.add(cur.id);
    if (cur.disabled) return null;
    if (isCyberlimb(cur)) return { limb: cur, ...limbAttributes(cur, augs) };
  }
  return null;
}

/**
 * The actor as seen by an attack with this weapon: the limb's Strength and Agility in place of the character's, and no
 * augmentation bonus on them (armor encumbrance still applies: sr5.ts attr). The actor itself for any other weapon.
 */
export function attackerFor<A extends ActorLike>(actor: A, weapon: WeaponLike): A {
  const l = weaponLimb(actor, weapon);
  if (!l) return actor;
  const aug = (actor as { augmented?: Record<string, number> }).augmented;
  return { ...actor, attributes: { ...(actor.attributes || {}), STR: l.STR, AGI: l.AGI }, ...(aug ? { augmented: { ...aug, STR: 0, AGI: 0 } } : {}) } as A;
}
