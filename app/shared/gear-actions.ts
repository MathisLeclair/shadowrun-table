// Gear actions: what an inventory item can DO (restock a medkit, take a dose of a drug, First Aid with a medkit…), shared by the
// server (server/modules/35-gear.ts, the authority) and the sheet (client/modules/sheet/gear-actions.tsx). Pure: no Node / DOM APIs.
// An item is matched to a definition by catalog id, then by its English / French name (also without a trailing « (…) » or
// « R4 », like the modifiers lookup for Foundry imports), then by category (drugs and toxins without a definition: « use one »).
// Rows: the medkits (healing actions, handled by 34-heal), the SR5 drugs and the slap patches / syringe (#60: shared/drugs.ts,
// timed effects in 35-gear), the generic use, for locks (#62) the keycard copier (door locks: shared/locks.ts) and the
// devices (#61): jammers, white noise generator, biomonitor, with the zones they put on the map (state.gear.zones, owned by
// server/modules/35-gear.ts) and the white noise modifier.
import { DRUGS, PATCH_IDS } from './drugs.ts';
import type { ActorId, Gear, GearZone, GameMap, Modifier, PhaseActionType, Token } from './types.ts';

/** Marker for the i18n checker: English keys stored as data, translated by the client. */
const tk = (s: string): string => s;

export type GearActionKind = 'consume' | 'restock' | 'firstAid' | 'stabilize' | 'medicine' | 'patch' | 'drug' | 'inject' | 'device' | 'lock';
export type GearActionTarget = 'self' | 'touch' | 'selfOrTouch' | 'none' | 'door';

export interface GearActionDef {
  /** 'firstAid' — unique within the item's definition. */
  id: string;
  /** English label (dictionary key). */
  label: string;
  kind: GearActionKind;
  /** What it costs in combat (the action counter of the tracker). */
  cost: PhaseActionType;
  /** PHASE_ACTIONS id shown on the counter chip ('simple-device', 'use-skill'). */
  phaseId?: string;
  target: GearActionTarget;
  /** What one use takes: one unit of the stack, or one use before a restock. */
  consume?: 'qty' | 'uses';
  /** Usable with 0 uses left (First Aid without supplies, SR5 p. 205: −3). */
  allowEmpty?: boolean;
  /** false = refused while the user is in a running fight. */
  inCombat?: boolean;
  source: string;
  page: number;
}

export interface GearUseDef {
  key: string;
  catalogIds: string[];
  /** Matched against the item's names (English, French, stored), as is and without a trailing « (…) » / « R4 ». */
  names: RegExp;
  /** Uses before a restock, from the item's rating (absent: the item has no uses, only a quantity). */
  maxUses?: (rating: number) => number;
  /** Rating the item works at whatever its own (Savior Medkit: a Rating 6 medkit, CF p. 154). */
  rating?: number;
  /** Catalog ids of the supplies that restock it. */
  supplyIds?: string[];
  /** Names of the supplies (Foundry imports without a catalog id). */
  supplyNames?: RegExp;
  /** English name of the supplies (dictionary key), for « No {supply} within reach ». */
  supplyLabel?: string;
  actions: GearActionDef[];
  /** A device switched on and off (#61). */
  device?: DeviceDef;
  source?: string;
  page?: number;
}

/** « Use one »: one unit of a consumable the app has no rules for (the effects are the GM's). Use Simple Device, SR5 p. 166. */
export const CONSUME_ACTION: GearActionDef = {
  id: 'consume', label: tk('Use one'), kind: 'consume', cost: 'simple', phaseId: 'simple-device', target: 'self', consume: 'qty', source: 'SR5', page: 166,
};

/** Medkit actions (34-heal): First Aid (SR5 p. 205), stabilization (p. 209), Medicine (pp. 207-208, not in combat). Usable empty: −3. */
export const FIRST_AID_ACTION: GearActionDef = {
  id: 'firstAid', label: tk('First Aid'), kind: 'firstAid', cost: 'complex', phaseId: 'use-skill', target: 'selfOrTouch', consume: 'uses', allowEmpty: true, source: 'SR5', page: 205,
};
export const STABILIZE_ACTION: GearActionDef = {
  id: 'stabilize', label: tk('Stabilize'), kind: 'stabilize', cost: 'complex', phaseId: 'use-skill', target: 'selfOrTouch', consume: 'uses', allowEmpty: true, source: 'SR5', page: 209,
};
export const MEDICINE_ACTION: GearActionDef = {
  id: 'medicine', label: tk('Medicine'), kind: 'medicine', cost: 'complex', phaseId: 'use-skill', target: 'selfOrTouch', consume: 'uses', allowEmpty: true, inCombat: false, source: 'SR5', page: 207,
};
const HEAL_ACTIONS = [FIRST_AID_ACTION, STABILIZE_ACTION, MEDICINE_ACTION];

/** Take a dose of a drug (35-gear: timed effect, shared/drugs.ts): Use Simple Device, SR5 p. 166; on yourself or a willing target. */
export const DRUG_ACTION: GearActionDef = {
  id: 'take', label: tk('Take a dose'), kind: 'drug', cost: 'simple', phaseId: 'simple-device', target: 'selfOrTouch', consume: 'qty', source: 'SR5', page: 166,
};
/** Apply a slap patch (SR5 p. 451): Simple, on yourself or a willing target; an unwilling one takes a melee attack (35-gear). */
export const PATCH_ACTION: GearActionDef = {
  id: 'apply', label: tk('Apply'), kind: 'patch', cost: 'simple', phaseId: 'simple-device', target: 'selfOrTouch', consume: 'qty', source: 'SR5', page: 451,
};
/** Load one dose of a carried Toxins / Drugs item into a chem patch or a syringe (SR5 pp. 450-451). */
export const LOAD_ACTION: GearActionDef = {
  id: 'load', label: tk('Load a dose'), kind: 'inject', cost: 'simple', phaseId: 'simple-device', target: 'none', source: 'SR5', page: 451,
};
/** Apply the loaded chem patch / inject the loaded syringe: the drug's effect or a toxin attack on the target. */
export const APPLY_LOADED_ACTION: GearActionDef = { ...PATCH_ACTION, kind: 'inject' };
export const INJECT_ACTION: GearActionDef = { ...PATCH_ACTION, id: 'inject', label: tk('Inject'), kind: 'inject', page: 450 };

/** One row per drug with rules (shared/drugs.ts DRUGS). */
const DRUG_USES: GearUseDef[] = DRUGS.map((d) => ({ key: `drug:${d.id}`, catalogIds: d.catalogIds, names: d.names, actions: [DRUG_ACTION], source: d.source, page: d.page }));
/** Slap patches and the disposable syringe (SR5 pp. 450-451). */
const PATCH_USES: GearUseDef[] = [
  { key: 'stimPatch', catalogIds: [PATCH_IDS.stim], names: /^((slap patch, )?stim ?patch|patch stim(ulant)?)$/i, actions: [PATCH_ACTION], source: 'SR5', page: 451 },
  { key: 'tranqPatch', catalogIds: [PATCH_IDS.tranq], names: /^((slap patch, )?tranq ?patch|patch tranq(uillisant)?)$/i, actions: [PATCH_ACTION], source: 'SR5', page: 451 },
  { key: 'traumaPatch', catalogIds: [PATCH_IDS.trauma], names: /^((slap patch, )?trauma ?patch|patch trauma(tique)?)$/i, actions: [PATCH_ACTION], source: 'SR5', page: 451 },
  { key: 'antidotePatch', catalogIds: [PATCH_IDS.antidote], names: /^((slap patch, )?antidote ?patch|patch antidote)$/i, actions: [PATCH_ACTION], source: 'SR5', page: 451 },
  { key: 'chemPatch', catalogIds: [PATCH_IDS.chem], names: /^((slap patch, )?chem ?patch|patch (g[ée]n[ée]rique|chimique))$/i, actions: [LOAD_ACTION, APPLY_LOADED_ACTION], source: 'SR5', page: 451 },
  { key: 'syringe', catalogIds: [PATCH_IDS.syringe], names: /^(disposable syringe|seringue( jetable)?)$/i, actions: [LOAD_ACTION, INJECT_ACTION], source: 'SR5', page: 450 },
];

/** « Switch on / off »: a device that acts while switched on (Use Simple Device, SR5 p. 166). */
const DEVICE_ACTION: GearActionDef = {
  id: 'device', label: tk('Switch on / off'), kind: 'device', cost: 'simple', phaseId: 'simple-device', target: 'none', source: 'SR5', page: 166,
};

/** What a device does once switched on (`GearUseDef.device`). */
export interface DeviceDef {
  /** jam / whiteNoise: a zone on the map; biomonitor: health alerts (no zone). */
  kind: 'jam' | 'whiteNoise' | 'biomonitor';
  shape?: GearZone['shape'];
  /** Jammers: metres per point of noise lost (SR5 p. 441: 5 m area, 20 m directional). */
  falloffM?: number;
  /** Directional jammer: needs an aimed point. */
  aim?: boolean;
}

const MEDKIT_SUPPLIES = ['76aca45d-0d4f-45a3-a532-c47ac0b26b89'];
const MEDKIT_SUPPLY_NAMES = /^(medkit supplies|recharge de m[ée]dikit|fournitures? (de|pour) m[ée]dikit)$/i;
const ratingUses = (rating: number): number => Math.max(1, Math.min(99, Math.round(rating) || 1));

export const GEAR_USES: GearUseDef[] = [
  {
    // Savior Medkit (CF p. 154): works as a Rating 6 medkit, one use, then Savior Medkit Supplies.
    key: 'saviorMedkit',
    catalogIds: ['4752d8ab-4393-4fd6-a3c6-c85f65d01281'],
    names: /^(savior medkit|m[ée]dikit [àa] nanites)$/i,
    rating: 6,
    maxUses: () => 1,
    supplyIds: ['4f4f8801-dfe6-4847-add3-4afa66ec547f'],
    supplyNames: /^(savior medkit supplies|recharge pour m[ée]dikit [àa] nanites)$/i,
    supplyLabel: tk('Savior Medkit Supplies'),
    actions: HEAL_ACTIONS,
    source: 'CF', page: 154,
  },
  {
    // Medkit (SR5 p. 450): « restocked after every (Rating) uses » with Medkit Supplies.
    key: 'medkit',
    catalogIds: ['ae9c37df-6d82-44c1-aa21-6c87e45e2dc1', '2efb1c56-4100-4dd5-83e0-d0cbbf5e7854'],
    names: /^(medkit|m[ée]dikit|m[ée]dikit am[ée]lior[ée]|medkit \(bullets & bandages\))$/i,
    maxUses: ratingUses,
    supplyIds: MEDKIT_SUPPLIES,
    supplyNames: MEDKIT_SUPPLY_NAMES,
    supplyLabel: tk('Medkit Supplies'),
    actions: HEAL_ACTIONS,
    source: 'SR5', page: 450,
  },
  {
    // Jammer, Area (SR5 p. 441): noise = Rating, -1 per full 5 m from the carrier (sphere).
    key: 'jammerArea',
    catalogIds: ['6576cfa9-f2f5-4624-bbde-60a8f3f13785'],
    names: /^(jammer, area|area jammer|brouilleur \(zone\)|brouilleur de zone)$/i,
    actions: [DEVICE_ACTION],
    device: { kind: 'jam', shape: 'sphere', falloffM: 5 },
    source: 'SR5', page: 441,
  },
  {
    // Jammer, Directional (SR5 p. 441): a 30° cone toward the aimed point, -1 per full 20 m. « Re-aim » = the same action.
    key: 'jammerDirectional',
    catalogIds: ['f47ee634-8f59-43c5-8502-32e447f03980'],
    names: /^(jammer, directional|directional jammer|brouilleur \(directionnel\)|brouilleur directionnel)$/i,
    actions: [DEVICE_ACTION],
    device: { kind: 'jam', shape: 'cone', falloffM: 20, aim: true },
    source: 'SR5', page: 441,
  },
  {
    // Headjammer (SR5 p. 441): a jammer limited to its wearer and their implants; put on someone by touch.
    key: 'headjammer',
    catalogIds: ['3447ab94-a2b1-4e98-a805-4754a2bd0614'],
    names: /^(headjammer|brouilleur cr[âa]nien)$/i,
    actions: [{ ...DEVICE_ACTION, target: 'selfOrTouch' }],
    device: { kind: 'jam', shape: 'self' },
    source: 'SR5', page: 441,
  },
  {
    // White noise generator (SR5 p. 441): -Rating on Perception tests to overhear a conversation within Rating m (x3 wireless).
    key: 'whiteNoise',
    catalogIds: ['7e887224-6896-4588-a5d3-cace6a8506d2'],
    names: /^(white noise generator|g[ée]n[ée]rateur de bruit blanc)$/i,
    actions: [DEVICE_ACTION],
    device: { kind: 'whiteNoise', shape: 'sphere' },
    source: 'SR5', page: 441,
  },
  {
    // Biomonitor (SR5 p. 450): wireless on, it alerts the wearer's team (and DocWagon) when their life signs drop.
    key: 'biomonitor',
    catalogIds: ['e97c478c-f10a-494e-98ba-0d9c3076cd73'],
    names: /^(biomonitor|biomoniteur)$/i,
    actions: [{ ...DEVICE_ACTION, label: tk('Wireless on / off'), source: 'SR5', page: 450 }],
    device: { kind: 'biomonitor' },
    source: 'SR5', page: 450,
  },
  {
    // Keycard Copier (SR5 p. 447): copy a keycard, then forge one with a Hardware kit, about ten minutes, Hardware + LOG [Mental] (2).
    // The forged keycard (Rating = the copier's) is used on cardreaders by gear/lock (shared/locks.ts).
    key: 'keycardCopier',
    catalogIds: ['dcab11fa-b31a-49bd-ba43-3a9009072e4e'],
    names: /^(keycard copier|copieur de cartes?( magn[ée]tiques?)?)$/i,
    actions: [{ id: 'forgeKeycard', label: tk('Forge a keycard'), kind: 'lock', cost: 'complex', phaseId: 'use-skill', target: 'none', inCombat: false, source: 'SR5', page: 447 }],
    source: 'SR5', page: 447,
  },
  ...DRUG_USES,
  ...PATCH_USES,
];

/** Catalog categories (English / French) whose items get « use one » when no definition matches. */
const CONSUMABLE_CATEGORIES = new Set(['drugs', 'drogues', 'toxins', 'toxines']);
/** Definition of a consumable the app has no rules for. */
export const GENERIC_CONSUMABLE: GearUseDef = { key: 'consumable', catalogIds: [], names: /(?!)/, actions: [CONSUME_ACTION] };

type GearLike = Partial<Pick<Gear, 'name' | 'nameEn' | 'nameFr' | 'catalogId' | 'category' | 'categoryEn' | 'categoryFr' | 'rating' | 'uses' | 'qty'>>;

/** Can this item be loaded into a chem patch / syringe (a Toxins or Drugs item)? */
export function isLoadable(item: GearLike | null | undefined): boolean {
  const cats = [item?.category, item?.categoryEn, item?.categoryFr].map((c) => String(c || '').trim().toLowerCase());
  return cats.some((c) => CONSUMABLE_CATEGORIES.has(c));
}

/** The names an item is matched by: stored, English, French; each also without a trailing « (…) » or « R4 ». */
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

/** The definition an item matches, or null. */
export function gearUseDef(item: GearLike | null | undefined): GearUseDef | null {
  if (!item || typeof item !== 'object') return null;
  const id = item.catalogId ? String(item.catalogId) : '';
  if (id) {
    const byId = GEAR_USES.find((d) => d.catalogIds.includes(id));
    if (byId) return byId;
  }
  const names = namesOf(item);
  const byName = GEAR_USES.find((d) => names.some((n) => d.names.test(n)));
  if (byName) return byName;
  const cats = [item.category, item.categoryEn, item.categoryFr].map((c) => String(c || '').trim().toLowerCase());
  return cats.some((c) => CONSUMABLE_CATEGORIES.has(c)) ? GENERIC_CONSUMABLE : null;
}

/** What an item can do: its definition and actions (the item may have no action yet, only uses to restock), or null. */
export function gearActions(item: GearLike | null | undefined): { def: GearUseDef; actions: GearActionDef[] } | null {
  const def = gearUseDef(item);
  return def ? { def, actions: def.actions } : null;
}

/** Rating the item works at (the definition's, else its own, at least 1). */
export function gearRating(item: GearLike, def: GearUseDef | null = gearUseDef(item)): number {
  return def?.rating ?? Math.max(1, Math.round(Number(item.rating) || 1));
}

/** Uses before a restock (null: the item has none). */
export function maxUsesOf(item: GearLike, def: GearUseDef | null = gearUseDef(item)): number | null {
  return def?.maxUses ? def.maxUses(gearRating(item, def)) : null;
}

/** Uses left (absent = full), 0..max; null when the item has no uses. */
export function usesLeft(item: GearLike, def: GearUseDef | null = gearUseDef(item)): number | null {
  const max = maxUsesOf(item, def);
  if (max === null) return null;
  const u = item.uses;
  if (u === undefined || u === null || !Number.isFinite(Number(u))) return max;
  return Math.max(0, Math.min(max, Math.round(Number(u))));
}

/** Is this item a supply that restocks the definition? */
export function isSupplyFor(supply: GearLike | null | undefined, def: GearUseDef): boolean {
  if (!supply) return false;
  if (supply.catalogId && def.supplyIds?.includes(String(supply.catalogId))) return true;
  const re = def.supplyNames;
  return !!re && namesOf(supply).some((n) => re.test(n));
}

/** Units of a stack (absent = 1). */
export const qtyOfGear = (g: GearLike | null | undefined): number => Math.max(0, Math.round(Number(g?.qty ?? 1) || 0));

/** Is this item a medkit (Medkit, Medkit (Bullets & Bandages), Savior Medkit)? */
export const isMedkit = (item: GearLike | null | undefined): boolean => {
  const k = gearUseDef(item)?.key;
  return k === 'medkit' || k === 'saviorMedkit';
};

// ---------------------------------------------------------------------------
// Devices (#61): zones on the map, white noise modifier, DocWagon contracts
// ---------------------------------------------------------------------------
/** Is a device switched on? A biomonitor is on unless switched off (« wireless on », default on); the others only once switched on. */
export function deviceOn(item: GearLike & { active?: boolean; wirelessOff?: boolean }, def: GearUseDef | null = gearUseDef(item)): boolean {
  if (def?.device?.kind === 'biomonitor') return item.active !== false && !item.wirelessOff;
  return !!item.active;
}

/** Radius of a white noise generator in metres: Rating, tripled with wireless on (SR5 p. 441). */
export const whiteNoiseRadius = (rating: number, wireless: boolean): number => Math.max(1, Math.round(rating) || 1) * (wireless ? 3 : 1);

/** The token a zone follows on its map (its own token id first, then the carrier's token), or null. */
export function zoneToken(zone: Pick<GearZone, 'tokenId' | 'actorId'>, map: Pick<GameMap, 'tokens'> | null | undefined): Token | null {
  const toks = map?.tokens || [];
  return (zone.tokenId && toks.find((t) => t.id === zone.tokenId)) || toks.find((t) => t.actorId === zone.actorId && !t.vehicleId) || null;
}

/** Condition of the white noise modifier (shared/modifiers.ts CONDITIONS): a roll-dialog switch on Perception tests. */
export const WHITE_NOISE_CONDITION = 'white-noise';

/**
 * Modifiers the zones of a map give the actors on it: the highest white noise generator → Perception −Rating behind the
 * `white-noise` switch (« Overhearing a conversation in a white noise field », off by default). Only the highest counts (SR5 p. 441).
 */
export function zoneModifiers(zones: GearZone[] | null | undefined, mapId: string | null | undefined): Modifier[] {
  if (!mapId) return [];
  let best: GearZone | null = null;
  for (const z of zones || []) if (z.kind === 'whiteNoise' && z.mapId === mapId && (!best || z.rating > best.rating)) best = z;
  if (!best) return [];
  return [{
    id: `zone:${best.id}`,
    source: { list: 'zone', itemId: best.gearId, name: 'White Noise Generator', nameFr: 'Générateur de bruit blanc', book: 'SR5', page: 441 },
    type: 'skill', target: 'perception', value: -best.rating, condition: WHITE_NOISE_CONDITION,
  }];
}

/** The map an actor stands on, for the zone modifiers: the fight's map, then the shown one, then any map with their token. */
export function actorMapId(
  state: { maps?: Record<string, GameMap> | null; combat?: { active?: boolean; mapId?: string | null } | null; scene?: { activeMapId?: string | null } | null },
  actorId: ActorId,
): string | null {
  const maps = state.maps || {};
  const has = (id: string | null | undefined): id is string => !!id && (maps[id]?.tokens || []).some((t) => t.actorId === actorId && !t.vehicleId);
  if (state.combat?.active && has(state.combat.mapId)) return state.combat.mapId;
  if (has(state.scene?.activeMapId)) return state.scene.activeMapId;
  return Object.keys(maps).find(has) || null;
}

/** A DocWagon contract tier (SR5 p. 450): tier name and its terms (dictionary keys). */
export interface DocWagonTier {
  id: string;
  tier: string;
  names: RegExp;
  terms: string;
}
/** DocWagon contracts (SR5 p. 450), lowest tier first. */
export const DOCWAGON_CONTRACTS: DocWagonTier[] = [
  { id: '6b28b36a-416a-4041-9561-558083158d7c', tier: tk('Basic'), names: /docwagon.*(basic|basique)/i,
    terms: tk('resuscitation 5,000¥, HTR 5,000¥, 20,000¥ per dead employee') },
  { id: 'c985f952-df28-4b69-a7b7-b24a291cd651', tier: tk('Gold'), names: /docwagon.*(gold|\bor\b)/i,
    terms: tk('1 free resuscitation a year, HTR −50%, extended care −10%') },
  { id: 'aabed898-177f-413b-aeb6-5b862da67c6b', tier: tk('Platinum'), names: /docwagon.*(?<!super-)(platinum|platine)/i,
    terms: tk('4 free resuscitations a year, free HTR, extended care −50%, death compensation still due') },
  { id: '7c8251b6-b195-4c8f-90f0-c036f8a9146f', tier: tk('Super-Platinum'), names: /docwagon.*super-?\s?(platinum|platine)/i,
    terms: tk('5 free resuscitations a year, free HTR, no death compensation') },
];

/** The best DocWagon contract among the items, or null. */
export function docWagonContract(items: GearLike[] | null | undefined): DocWagonTier | null {
  let best = -1;
  for (const g of items || []) {
    if (!g) continue;
    const names = namesOf(g);
    let i = DOCWAGON_CONTRACTS.findIndex((c) => !!g.catalogId && c.id === String(g.catalogId));
    if (i < 0) for (let k = DOCWAGON_CONTRACTS.length - 1; k >= 0 && i < 0; k--) if (names.some((n) => DOCWAGON_CONTRACTS[k].names.test(n))) i = k;
    if (i > best) best = i;
  }
  return best >= 0 ? DOCWAGON_CONTRACTS[best] : null;
}
