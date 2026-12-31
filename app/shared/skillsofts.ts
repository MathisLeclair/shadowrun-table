// Skillsofts (SR5 p. 442, 452, 455): activesofts, knowsofts and linguasofts slotted in a skilljack.
// Pure: used by skillPool() (shared/sr5.ts), the roll action (server/modules/10-characters.ts), the sheet, the shop and the
// creator.
//
// - A soft is a gear item (catalog « Activesoft », « Knowsoft », « Linguasoft ») whose `choice` is its skill: an active
//   skill id for an activesoft, the knowledge / language skill's name otherwise. It is picked at purchase.
// - It works while running (`gear.active`, toggled by its owner) in the character's skilljack: the jack runs softs up to a
//   total rating of its Rating × 2 (× 3 with its wireless bonus), only one jack works at a time (the best), and no soft
//   goes above the jack's Rating.
// - An activesoft also needs skillwires and goes no higher than their Rating; it never replaces a Magic or Resonance skill.
// - The soft's rating replaces the skill's when higher; a test made with it can't use Edge.
import type { ActorLike, Augmentation, Gear } from './types.ts';

export type SoftKind = 'active' | 'knowledge' | 'language';

/** Catalog (English) names of the skillsofts. */
export const SOFT_NAMES: Record<string, SoftKind> = { Activesoft: 'active', Knowsoft: 'knowledge', Linguasoft: 'language' };

/** Kind of a skillsoft gear item or catalog item (by its English name), or null. */
export function softKind(item: { name?: string; nameEn?: string } | null | undefined): SoftKind | null {
  if (!item) return null;
  return SOFT_NAMES[String(item.nameEn || item.name || '')] || null;
}

/** A soft at work for a roll. */
export interface SoftSkill {
  gearId: string;
  kind: SoftKind;
  /** Its skill: active skill id, or the knowledge / language skill's name. */
  skill: string;
  /** Rating usable now: the soft's, at most the skilljack's (and the skillwires' for an activesoft). */
  rating: number;
}

/** What the character's skilljack runs now, and why a running soft does not work. */
export interface SoftState {
  jack: { id: string; rating: number; capacity: number; wireless: boolean } | null;
  wires: { id: string; rating: number } | null;
  /** Running softs that work. */
  working: SoftSkill[];
  /** Running softs that don't: no skilljack, no skillwires, over the jack's total, no skill chosen. */
  idle: Array<{ gearId: string; reason: 'no-jack' | 'no-wires' | 'over-capacity' | 'no-skill' }>;
  /** Total rating of the working softs. */
  used: number;
}

const augNamed = (actor: ActorLike, name: string): Augmentation[] =>
  ((actor.augmentations || []) as Augmentation[]).filter((a) => a && !a.disabled && String(a.nameEn || a.name || '') === name);

/** The skilljack and skillwires at work, and which running softs work (`skillOf`: is it a Magic / Resonance skill?). */
export function softState(actor: ActorLike | null | undefined, isMagicSkill: (skillId: string) => boolean = () => false): SoftState {
  const out: SoftState = { jack: null, wires: null, working: [], idle: [], used: 0 };
  if (!actor) return out;
  // Several skilljacks: one at a time — the best one (SR5 p. 452).
  const jack = augNamed(actor, 'Skilljack').sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0))[0];
  const wires = augNamed(actor, 'Skillwires').sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0))[0];
  if (jack) {
    const r = Number(jack.rating) || 1;
    const wireless = !jack.wirelessOff;
    out.jack = { id: jack.id, rating: r, capacity: r * (wireless ? 3 : 2), wireless };
  }
  if (wires) out.wires = { id: wires.id, rating: Number(wires.rating) || 1 };
  for (const g of (actor.gear || []) as Gear[]) {
    const kind = softKind(g);
    if (!kind || !g.active) continue;
    const skill = String(g.choice || '').trim();
    if (!skill || (kind === 'active' && isMagicSkill(skill))) out.idle.push({ gearId: g.id, reason: 'no-skill' });
    else if (!out.jack) out.idle.push({ gearId: g.id, reason: 'no-jack' });
    else if (kind === 'active' && !out.wires) out.idle.push({ gearId: g.id, reason: 'no-wires' });
    else {
      const own = Math.max(1, Number(g.rating) || 1);
      // The jack's total counts the softs' own ratings, in the order they were slotted (list order).
      if (out.used + own > out.jack.capacity) {
        out.idle.push({ gearId: g.id, reason: 'over-capacity' });
        continue;
      }
      out.used += own;
      let rating = Math.min(own, out.jack.rating);
      if (kind === 'active') rating = Math.min(rating, out.wires!.rating);
      out.working.push({ gearId: g.id, kind, skill, rating });
    }
  }
  return out;
}

const fold = (s: string) => s.trim().toLowerCase();

/** Best working activesoft for an active skill id. */
export function activeSoftFor(state: SoftState, skillId: string): SoftSkill | null {
  return state.working.filter((s) => s.kind === 'active' && s.skill === skillId).sort((a, b) => b.rating - a.rating)[0] || null;
}

/** Best working knowsoft / linguasoft for a knowledge or language skill, by name. */
export function knowledgeSoftFor(state: SoftState, name: string, language: boolean): SoftSkill | null {
  const n = fold(name);
  return state.working.filter((s) => s.kind === (language ? 'language' : 'knowledge') && fold(s.skill) === n).sort((a, b) => b.rating - a.rating)[0] || null;
}

/**
 * Knowledge / language roll: the character's skill (`skillId` = its id) or a knowsoft / linguasoft on its own
 * (`soft:<gear id>`), with the soft's rating when higher. null: neither.
 */
export function knowledgeRoll(
  actor: ActorLike | null | undefined,
  skillId: string,
): { name: string; type: string; rating: number; spec: string; viaSoft: boolean; soft: SoftSkill | null; softGearId?: string } | null {
  if (!actor) return null;
  const kno = (actor.knowledge || []).find((k) => k && k.id === skillId);
  const gear = !kno && skillId.startsWith('soft:') ? ((actor.gear || []) as Gear[]).find((g) => g && g.id === skillId.slice(5)) : undefined;
  if (!kno && !gear) return null;
  const state = softState(actor);
  if (gear) {
    const soft = state.working.find((x) => x.gearId === gear.id && x.kind !== 'active') || null;
    const lang = softKind(gear) === 'language';
    return { name: String(gear.choice || ''), type: lang ? 'language' : 'academic', rating: soft?.rating || 0, spec: '', viaSoft: !!soft, soft, softGearId: gear.id };
  }
  const soft = knowledgeSoftFor(state, kno!.name, kno!.type === 'language');
  const own = Number(kno!.rating) || 0;
  const viaSoft = !!soft && soft.rating > own;
  return { name: kno!.name, type: kno!.type, rating: viaSoft ? soft!.rating : own, spec: viaSoft ? '' : String(kno!.spec || ''), viaSoft, soft };
}
