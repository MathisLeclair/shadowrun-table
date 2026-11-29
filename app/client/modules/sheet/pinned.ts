// Pinned rolls (#102), client side: build a pin from a roll preset, find an existing one, roll one with one tap.
// Stored on the actor (actor.pinnedRolls, shared/pinned-rolls.ts). Shown on the phone « My turn » screen (TurnPage.tsx).
import { send } from '../../lib/net.ts';
import { loadRollToggles } from './modifiers-ui.tsx';
import { presetLabel } from './RollDialog.tsx';
import { MAX_PINNED_ROLLS } from '/shared/pinned-rolls.ts';
import type { Actor, PinnedRoll } from '../../../shared/types.ts';
import type { RollPreset, ShownRoll } from './types.ts';

const KEYS = ['skillId', 'attr', 'attr2', 'test', 'weaponId', 'matrixLimit'] as const;

/** A preset can be pinned when it names what to roll and carries no caller-made pool lines (contacts, social…). */
export const canPin = (preset: RollPreset): boolean =>
  !!(preset.skillId || preset.attr || preset.weaponId) && !preset.bonus?.length && preset.pool === undefined && !preset.actionId;

/** The pin of the actor that rolls the same thing, if any. */
export function findPin(actor: Actor, preset: RollPreset): PinnedRoll | null {
  return (actor.pinnedRolls || []).find((p) => KEYS.every((k) => (p[k] || '') === (preset[k] || '')) && !!p.useSpec === !!preset.useSpec) || null;
}

/** Add (or, when already pinned, remove) a pin; resolves to the new list sent to the server. */
export function togglePin(actor: Actor, preset: RollPreset, name: string): Promise<unknown> {
  const list = actor.pinnedRolls || [];
  const existing = findPin(actor, preset);
  let next: PinnedRoll[];
  if (existing) next = list.filter((p) => p.id !== existing.id);
  else {
    const pin: PinnedRoll = { id: 'pin_' + Date.now().toString(36), name: name.trim().slice(0, 60), label: presetLabel(actor, preset) };
    for (const k of KEYS) if (preset[k]) pin[k] = preset[k];
    if (preset.useSpec) pin.useSpec = true;
    next = [...list, pin].slice(-MAX_PINNED_ROLLS);
  }
  return savePins(actor, next);
}

export const savePins = (actor: Actor, list: PinnedRoll[]): Promise<unknown> => send('actor/update', { actorId: actor.id, patch: { pinnedRolls: list } });

/** The roll preset of a pin (for the roll dialog). */
export function pinPreset(p: PinnedRoll): RollPreset {
  const preset: RollPreset = {};
  for (const k of KEYS) if (p[k]) preset[k] = p[k];
  if (p.useSpec) preset.useSpec = true;
  if (p.label) preset.label = p.label;
  return preset;
}

/** One-tap roll of a skill / attribute pin: the server computes pool, limit, modifiers and wounds as for the dialog. */
export function rollPin(actor: Actor, p: PinnedRoll): Promise<ShownRoll> {
  const preset = pinPreset(p);
  return send<ShownRoll>('dice/roll', {
    label: presetLabel(actor, preset), actorId: actor.id, skillId: p.skillId, attr: p.attr, attr2: p.attr2, useSpec: !!p.useSpec,
    modifier: 0, applyWounds: true, explode: false,
    ...(p.test ? { test: p.test } : {}), ...(p.matrixLimit ? { matrixLimit: p.matrixLimit } : {}),
    conditions: loadRollToggles(actor.id), ignore: [],
  });
}
