// Melee strikes with a weapon made for something else: rifle butt and pistol whip (improvised weapons, Run & Gun p. 22),
// pommel strike of a blade (house rule: no published stats). A strike is a virtual melee weapon built from the carried one:
// id `<weaponId>~strike`, never stored; `findWeapon()` resolves it wherever a roll or an attack names a weapon. It rolls
// Clubs, uses no ammunition, and the gun's accessories (smartlink…) don't add dice to it (they are not on the strike).
import type { Weapon } from './types.ts';

const tk = (s: string): string => s;

export type StrikeId = 'butt' | 'whip' | 'pommel';
export interface StrikeDef {
  id: StrikeId;
  /** English name (French in `nameFr`: strikes are named with the weapon, `Ares Alpha (Rifle butt)`). */
  name: string;
  nameFr: string;
  /** Accuracy; 'weapon': the carried weapon's own. */
  accuracy: number | 'weapon';
  damage: string;
  ap: number;
  skill: 'clubs';
  source: string;
  page: number;
  /** No published stats: a house rule, shown as such. */
  house?: boolean;
}

export const STRIKES: Record<StrikeId, StrikeDef> = {
  butt: { id: 'butt', name: tk('Rifle butt'), nameFr: 'Coup de crosse', accuracy: 3, damage: '(STR+3)S', ap: 0, skill: 'clubs', source: 'RG', page: 22 },
  whip: { id: 'whip', name: tk('Pistol whip'), nameFr: 'Coup de crosse de pistolet', accuracy: 4, damage: '(STR+1)P', ap: 0, skill: 'clubs', source: 'RG', page: 22 },
  pommel: { id: 'pommel', name: tk('Pommel strike'), nameFr: 'Coup de pommeau', accuracy: 'weapon', damage: '(STR+1)S', ap: 0, skill: 'clubs', source: 'RG', page: 22, house: true },
};

/** Suffix of a strike's weapon id. */
export const STRIKE_SUFFIX = '~strike';

// Weapon categories (data/catalog/weapons.json `category` / `categoryFr`, and the French names the imports stored).
const BUTT_CATEGORIES = [
  'Assault Rifles', 'Sniper Rifles', 'Sporting Rifles', 'Carbines', 'Shotguns', 'Submachine Guns', 'Light Machine Guns',
  "Fusils d'assaut", 'Fusils de précision', 'Fusils de chasse', 'Carabines', 'Fusils à pompe', 'Mitraillettes', 'Mitrailleuses légères',
  'Pistolet mitrailleur', // Submachine Guns as the importers name them (server/modules/10-characters.ts IMPORT_CATEGORIES)
];
const WHIP_CATEGORIES = [
  'Holdouts', 'Light Pistols', 'Heavy Pistols', 'Machine Pistols', 'Tasers',
  'Pistolets de poche', 'Pistolets légers', 'Pistolets lourds', 'Pistolets-mitrailleurs', 'Pistolets à impulsion électrique',
];
const fold = (s: unknown) => String(s || '').trim().toLowerCase();
const BUTT = new Set(BUTT_CATEGORIES.map(fold));
const WHIP = new Set(WHIP_CATEGORIES.map(fold));

type WeaponLike = Pick<Weapon, 'id' | 'kind' | 'skill' | 'category'> & { categoryEn?: string; natural?: unknown; vehicleId?: string; augId?: string };

/**
 * The strike a carried weapon allows: long guns with a stock → rifle butt; pistols and tasers → pistol whip; blades →
 * pommel strike. None for natural weapons, vehicle mounts and implants (a cyber-gun is not swung).
 */
export function strikeOf(w: WeaponLike | null | undefined): StrikeDef | null {
  if (!w || w.natural || w.vehicleId || w.augId || String(w.id || '').endsWith(STRIKE_SUFFIX)) return null;
  if (w.kind === 'melee') return w.skill === 'blades' ? STRIKES.pommel : null;
  const cats = [fold(w.categoryEn), fold(w.category)];
  if (cats.some((c) => BUTT.has(c))) return STRIKES.butt;
  if (cats.some((c) => WHIP.has(c))) return STRIKES.whip;
  return null;
}

/** The strike as a melee weapon (Clubs, reach 0), named after the carried one; null when it allows none. */
export function strikeWeapon(w: Weapon | null | undefined): (Weapon & { strike: { id: StrikeId; weaponId: string } }) | null {
  const def = strikeOf(w);
  if (!w || !def) return null;
  return {
    id: w.id + STRIKE_SUFFIX,
    name: `${w.name} (${def.name})`,
    nameEn: `${w.nameEn || w.name} (${def.name})`,
    nameFr: `${w.nameFr || w.name} (${def.nameFr})`,
    category: 'Improvised Weapons',
    kind: 'melee',
    skill: def.skill,
    accuracy: def.accuracy === 'weapon' ? w.accuracy : def.accuracy,
    damage: def.damage,
    ap: def.ap,
    mode: '',
    rc: 0,
    ammo: '',
    reach: 0,
    equipped: w.equipped,
    source: def.source,
    page: def.page,
    strike: { id: def.id, weaponId: w.id },
  } as Weapon & { strike: { id: StrikeId; weaponId: string } };
}

/** A weapon of the actor by id, strikes (`<id>~strike`) included. */
export function findWeapon(actor: { weapons?: Weapon[] } | null | undefined, id: unknown): Weapon | null {
  const key = String(id ?? '');
  if (!key) return null;
  const list = actor?.weapons || [];
  if (key.endsWith(STRIKE_SUFFIX)) return strikeWeapon(list.find((w) => w && w.id === key.slice(0, -STRIKE_SUFFIX.length)));
  return list.find((w) => w && w.id === key) || null;
}
