// Server side of shared/modifiers.js: the effects index (data/catalog/effects.json, global read-only catalog data — shared by
// every table, like the shop catalog indexes) and helpers used by the characters, combat and Matrix modules.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectModifiers, lookupFromIndex, derivedWithModifiers, type EffectsIndex, type ModifierLookup } from '../../shared/modifiers.ts';
import { actorMapId, zoneModifiers } from '../../shared/gear-actions.ts';
import { unstableModifiers } from '../../shared/chase.ts';
import { runningModifiers } from '../../shared/running.ts';
import type { Actor, Modifier, TableState } from '../../shared/types.ts';

/** lookup(file, catalogId, name) → the catalog item's effects index entry (data/catalog/effects.json). */
export type EffectsLookup = ModifierLookup;

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'catalog', 'effects.json');

let index: EffectsIndex | null = null; // data/catalog/effects.json (generated file)
let lookup: EffectsLookup | null = null;
/** lookup(file, catalogId, name) over data/catalog/effects.json (loaded once; an absent / broken file = no effects). */
export function effectsLookup(): EffectsLookup {
  if (!lookup) {
    try {
      index = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch {
      index = { files: {}, names: {} };
    }
    lookup = lookupFromIndex(index);
  }
  return lookup;
}

/**
 * Every modifier of an actor (opts.weaponId adds that weapon's accessories). opts.state adds the device zones of the map the actor
 * stands on (a white noise generator: Perception −Rating behind its switch, shared/gear-actions.ts zoneModifiers), the −2 aboard
 * an out-of-control vehicle (shared/chase.ts) and the dice of a running character (shared/running.ts).
 */
export function actorModifiers(actor: Actor, opts: { weaponId?: string; state?: TableState } = {}): Modifier[] {
  const { state, ...rest } = opts;
  const mods = collectModifiers(actor, effectsLookup(), rest);
  if (state?.gear?.zones?.length) mods.push(...zoneModifiers(state.gear.zones, actorMapId(state, actor.id)));
  if (state?.chase?.active) mods.push(...unstableModifiers(state, actor.id));
  if (state?.combat?.active) mods.push(...runningModifiers(state, actor.id));
  return mods;
}

/** derive() with the modifiers applied (condition monitors, armor, wound threshold…). */
export function deriveFull(actor: Actor) {
  return derivedWithModifiers(actor, actorModifiers(actor));
}
