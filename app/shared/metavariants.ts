// SR5 metavariants (Run Faster p. 89-104), as Chummer5a has them (data/metatypes.xml, priorities.xml): attribute
// limits, special attribute points and extra karma at each Metatype priority, racial qualities. Used by character
// creation (shared/chargen.ts) and shown on the sheet (actor.metavariant = the English id).
import type { ActorVision } from './types.ts';
import type { MetatypeDef } from './sr5.ts';

/** UI keys for the i18n checker (French in client/i18n/fr/glossary.json); the client renders them with t(). */
const tk = (s: string): string => s;

type MetaAttr = keyof MetatypeDef['max'];
export type MetavariantPriority = 'A' | 'B' | 'C' | 'D' | 'E';

export interface MetavariantDef {
  /** English name (Chummer): stored on the draft and on actor.metavariant. */
  id: string;
  label: string;
  /** Stored metatype value (French) it belongs to. */
  metatype: string;
  source: string;
  page: number;
  min: Record<MetaAttr, number>;
  max: Record<MetaAttr, number>;
  /**
   * Metatype priority → [special attribute points, extra karma] (Chummer priorities.xml; absent = not available at that
   * priority). Negative karma (Hobgoblin, Oni at C) gives karma, as Chummer does.
   */
  priority: Partial<Record<MetavariantPriority, [number, number]>>;
  vision: ActorVision;
  /** Resistance to Pathogens/Toxins (the dwarf trait). */
  toxinResist?: boolean;
  /** Racial qualities of the catalog (English names): written at 0 karma, with their effects. */
  qualities: Array<{ name: string; catalogId: string; positive: boolean; level?: number; choice?: string }>;
}

export const METAVARIANTS: MetavariantDef[] = [
  {
    id: 'Nartaki', label: tk('Nartaki'), metatype: 'Humain', source: 'RF', page: 104,
    min: { BOD: 1, AGI: 1, REA: 1, STR: 1, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 2 },
    max: { BOD: 6, AGI: 6, REA: 6, STR: 6, WIL: 6, LOG: 6, INT: 6, CHA: 6, EDG: 7 },
    priority: { A: [8, 0], B: [6, 0], C: [4, 0], D: [2, 0], E: [1, 0] },
    vision: {},
    qualities: [{ name: 'Shiva Arms (Pair)', catalogId: '51ba5e67-f2fd-4149-b24c-9b502ed0e7c7', positive: true }, { name: 'Striking Skin Pigmentation', catalogId: 'c57c9407-7ac6-4061-abab-7735c8bd69b4', positive: false }],
  },
  {
    id: 'Dryad', label: tk('Dryad'), metatype: 'Elfe', source: 'RF', page: 104,
    min: { BOD: 1, AGI: 2, REA: 1, STR: 1, WIL: 1, LOG: 1, INT: 1, CHA: 3, EDG: 1 },
    max: { BOD: 6, AGI: 7, REA: 6, STR: 5, WIL: 6, LOG: 6, INT: 6, CHA: 8, EDG: 6 },
    priority: { A: [8, 0], B: [6, 0], C: [3, 0], D: [0, 0] },
    vision: { lowLight: true },
    qualities: [{ name: 'Glamour', catalogId: '35103093-5f41-4d42-a2b5-6fbb64f627b1', positive: true }, { name: 'Symbiosis', catalogId: '33a1a0ed-20b8-4ddd-9070-2b460a5455b7', positive: false }],
  },
  {
    id: 'Nocturna', label: tk('Nocturna'), metatype: 'Elfe', source: 'RF', page: 104,
    min: { BOD: 1, AGI: 3, REA: 1, STR: 1, WIL: 1, LOG: 1, INT: 1, CHA: 2, EDG: 1 },
    max: { BOD: 5, AGI: 8, REA: 6, STR: 6, WIL: 6, LOG: 6, INT: 6, CHA: 7, EDG: 6 },
    priority: { A: [8, 0], B: [6, 0], C: [3, 0], D: [0, 0] },
    vision: { lowLight: true },
    qualities: [{ name: 'Keen-Eared', catalogId: '32c427cf-2f0b-4cbc-a1bd-5dc97ba5e9c6', positive: true }, { name: 'Allergy (Common, Mild)', catalogId: 'e89db285-8db9-4a9c-80cb-94d87b86a80b', positive: false, choice: tk('Sunlight') }, { name: 'Nocturnal', catalogId: 'b0887f45-c0b1-4a5c-bd17-d73450287621', positive: false }, { name: 'Unusual Hair', catalogId: '69a61e8c-238e-4ef9-8847-6271ed260a62', positive: false, choice: tk('Colored Fur') }],
  },
  {
    id: 'Xapiri Thëpë', label: tk('Xapiri Thëpë'), metatype: 'Elfe', source: 'RF', page: 104,
    min: { BOD: 1, AGI: 2, REA: 1, STR: 1, WIL: 1, LOG: 1, INT: 1, CHA: 2, EDG: 1 },
    max: { BOD: 6, AGI: 7, REA: 6, STR: 6, WIL: 6, LOG: 5, INT: 6, CHA: 7, EDG: 6 },
    priority: { A: [8, 0], B: [6, 0], C: [3, 0], D: [0, 0] },
    vision: { lowLight: true },
    qualities: [{ name: 'Photometabolism', catalogId: '5ce51789-1ed2-446a-8aff-5f7f70969507', positive: true }, { name: 'Allergy (Common, Mild)', catalogId: 'e89db285-8db9-4a9c-80cb-94d87b86a80b', positive: false, choice: tk('Pollution') }],
  },
  {
    id: 'Wakyambi', label: tk('Wakyambi'), metatype: 'Elfe', source: 'RF', page: 104,
    min: { BOD: 1, AGI: 2, REA: 1, STR: 1, WIL: 1, LOG: 1, INT: 2, CHA: 1, EDG: 1 },
    max: { BOD: 6, AGI: 7, REA: 6, STR: 6, WIL: 6, LOG: 5, INT: 7, CHA: 6, EDG: 6 },
    priority: { A: [8, 12], B: [6, 12], C: [3, 12], D: [0, 12] },
    vision: { lowLight: true },
    qualities: [{ name: 'Elongated Limbs', catalogId: '5e0aebd7-02a0-4ffd-80f5-56a26d508e2f', positive: true }, { name: 'Celerity', catalogId: 'bd2cf8ea-4eb3-458c-aa04-2de47067f3ad', positive: true }],
  },
  {
    id: 'Gnome', label: tk('Gnome'), metatype: 'Nain', source: 'RF', page: 89,
    min: { BOD: 1, AGI: 2, REA: 1, STR: 1, WIL: 2, LOG: 2, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 4, AGI: 7, REA: 6, STR: 4, WIL: 7, LOG: 7, INT: 6, CHA: 6, EDG: 6 },
    priority: { A: [7, 7], B: [4, 7], C: [1, 7] },
    vision: { thermo: true },
    qualities: [{ name: 'Arcane Arrester', catalogId: '0355c69a-85b4-48ae-84d6-f6dbf031eae7', positive: true, level: 2 }, { name: 'Neoteny', catalogId: '9135118a-1085-4e31-9682-014c8b40c888', positive: false }],
  },
  {
    id: 'Hanuman', label: tk('Hanuman'), metatype: 'Nain', source: 'RF', page: 89,
    min: { BOD: 1, AGI: 2, REA: 1, STR: 2, WIL: 1, LOG: 1, INT: 2, CHA: 1, EDG: 1 },
    max: { BOD: 6, AGI: 7, REA: 6, STR: 7, WIL: 6, LOG: 5, INT: 7, CHA: 5, EDG: 6 },
    priority: { A: [7, 5], B: [4, 5], C: [1, 5] },
    vision: { thermo: true },
    qualities: [{ name: 'Monkey Paws', catalogId: '9b8a9ecc-295f-4764-b5d8-0a3fb317d9b8', positive: true }, { name: 'Functional Tail (Prehensile)', catalogId: 'c724871b-6ae9-43fe-a0ae-83b0afcd4123', positive: true }, { name: 'Unusual Hair', catalogId: '69a61e8c-238e-4ef9-8847-6271ed260a62', positive: false }],
  },
  {
    id: 'Koborokuru', label: tk('Koborokuru'), metatype: 'Nain', source: 'RF', page: 90,
    min: { BOD: 2, AGI: 1, REA: 1, STR: 2, WIL: 2, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 7, AGI: 6, REA: 6, STR: 7, WIL: 7, LOG: 6, INT: 6, CHA: 6, EDG: 6 },
    priority: { A: [7, 0], B: [4, 0], C: [1, 0] },
    vision: { thermo: true }, toxinResist: true,
    qualities: [{ name: 'Celerity', catalogId: 'bd2cf8ea-4eb3-458c-aa04-2de47067f3ad', positive: true }, { name: 'Unusual Hair', catalogId: '69a61e8c-238e-4ef9-8847-6271ed260a62', positive: false }],
  },
  {
    id: 'Menehune', label: tk('Menehune'), metatype: 'Nain', source: 'RF', page: 90,
    min: { BOD: 2, AGI: 2, REA: 1, STR: 2, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 7, AGI: 7, REA: 5, STR: 7, WIL: 6, LOG: 6, INT: 6, CHA: 6, EDG: 6 },
    priority: { A: [7, 2], B: [4, 2], C: [1, 2] },
    vision: { thermo: true },
    qualities: [{ name: 'Resistance to Pathogens', catalogId: 'e160111a-5fe3-4154-9d5a-82330c9b32fc', positive: true }, { name: 'Underwater Vision', catalogId: '4390735f-54fa-44a5-bce7-d23a67427f25', positive: true }, { name: 'Webbed Digits', catalogId: '059f4399-f3c4-40b0-a975-d7e29a2e412b', positive: true }],
  },
  {
    id: 'Hobgoblin', label: tk('Hobgoblin'), metatype: 'Ork', source: 'RF', page: 104,
    min: { BOD: 3, AGI: 1, REA: 1, STR: 2, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 8, AGI: 6, REA: 6, STR: 7, WIL: 6, LOG: 5, INT: 6, CHA: 5, EDG: 6 },
    priority: { A: [7, 5], B: [4, 5], C: [0, -5] },
    vision: { lowLight: true },
    qualities: [{ name: 'Fangs', catalogId: '27209cc3-756b-4cb2-b6fe-ffec5bd6a072', positive: true }, { name: 'Keen-Eared', catalogId: '32c427cf-2f0b-4cbc-a1bd-5dc97ba5e9c6', positive: true }, { name: 'Poor Self Control (Vindictive)', catalogId: '62de8226-b9a9-4065-9e82-b9ac4d4d027a', positive: false }],
  },
  {
    id: 'Ogre', label: tk('Ogre'), metatype: 'Ork', source: 'RF', page: 104,
    min: { BOD: 4, AGI: 1, REA: 1, STR: 3, WIL: 2, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 9, AGI: 6, REA: 5, STR: 8, WIL: 7, LOG: 5, INT: 6, CHA: 4, EDG: 6 },
    priority: { A: [7, 8], B: [4, 8], C: [0, 8] },
    vision: { lowLight: true },
    qualities: [{ name: 'Ogre Stomach', catalogId: 'b3fce27e-d762-4eaa-9cb6-c62cfb2fbccf', positive: true }],
  },
  {
    id: 'Oni', label: tk('Oni'), metatype: 'Ork', source: 'RF', page: 104,
    min: { BOD: 3, AGI: 2, REA: 1, STR: 2, WIL: 1, LOG: 1, INT: 1, CHA: 2, EDG: 1 },
    max: { BOD: 8, AGI: 7, REA: 6, STR: 7, WIL: 6, LOG: 5, INT: 6, CHA: 7, EDG: 6 },
    priority: { A: [7, 4], B: [4, 4], C: [0, -4] },
    vision: { lowLight: true },
    qualities: [{ name: 'Striking Skin Pigmentation', catalogId: 'c57c9407-7ac6-4061-abab-7735c8bd69b4', positive: false }],
  },
  {
    id: 'Satyr', label: tk('Satyr'), metatype: 'Ork', source: 'RF', page: 104,
    min: { BOD: 2, AGI: 1, REA: 2, STR: 2, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 7, AGI: 6, REA: 7, STR: 7, WIL: 6, LOG: 6, INT: 6, CHA: 5, EDG: 6 },
    priority: { A: [7, 10], B: [4, 10], C: [0, 10] },
    vision: { lowLight: true },
    qualities: [{ name: 'Satyr Legs', catalogId: '5451c3da-b08c-4a63-899f-afb62bd50a57', positive: true }],
  },
  {
    id: 'Cyclops', label: tk('Cyclops'), metatype: 'Troll', source: 'RF', page: 104,
    min: { BOD: 5, AGI: 1, REA: 1, STR: 6, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 10, AGI: 5, REA: 6, STR: 11, WIL: 6, LOG: 4, INT: 5, CHA: 4, EDG: 6 },
    priority: { A: [5, 2], B: [0, 2] },
    vision: { thermo: true },
    qualities: [{ name: 'Cyclopean Eye', catalogId: 'acd06d4f-7f09-4d80-8bab-006b680392a2', positive: false }],
  },
  {
    id: 'Fomorian', label: tk('Fomorian'), metatype: 'Troll', source: 'RF', page: 104,
    min: { BOD: 4, AGI: 1, REA: 1, STR: 5, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 9, AGI: 5, REA: 6, STR: 10, WIL: 5, LOG: 4, INT: 4, CHA: 5, EDG: 6 },
    priority: { A: [5, 12], B: [0, 12] },
    vision: { thermo: true },
    qualities: [{ name: 'Arcane Arrester', catalogId: '0355c69a-85b4-48ae-84d6-f6dbf031eae7', positive: true }],
  },
  {
    id: 'Giant', label: tk('Giant'), metatype: 'Troll', source: 'RF', page: 104,
    min: { BOD: 5, AGI: 1, REA: 1, STR: 5, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 10, AGI: 5, REA: 5, STR: 10, WIL: 6, LOG: 5, INT: 5, CHA: 5, EDG: 6 },
    priority: { A: [5, 2], B: [0, 2] },
    vision: { thermo: true },
    qualities: [{ name: 'Dermal Alteration (Bark Skin)', catalogId: 'fe67d02c-e9f0-4d8f-9888-adbea2797376', positive: true }],
  },
  {
    id: 'Minotaur', label: tk('Minotaur'), metatype: 'Troll', source: 'RF', page: 104,
    min: { BOD: 6, AGI: 1, REA: 1, STR: 5, WIL: 1, LOG: 1, INT: 1, CHA: 1, EDG: 1 },
    max: { BOD: 11, AGI: 5, REA: 6, STR: 10, WIL: 6, LOG: 5, INT: 6, CHA: 4, EDG: 6 },
    priority: { A: [5, 2], B: [0, 2] },
    vision: { thermo: true },
    qualities: [{ name: 'Goring Horns', catalogId: '556c2599-ae97-44ff-98aa-442af1c9c6d4', positive: true }],
  },
];

export const METAVARIANT_BY_ID: Record<string, MetavariantDef> = Object.fromEntries(METAVARIANTS.map((m) => [m.id, m]));
/** Metavariants of a stored metatype value (French). */
export const metavariantsOf = (metatype: string): MetavariantDef[] => METAVARIANTS.filter((m) => m.metatype === metatype);
/** The metavariant of a draft or actor when it belongs to its metatype, else null. */
export function metavariantOf(metatype: unknown, id: unknown): MetavariantDef | null {
  const m = METAVARIANT_BY_ID[String(id || '')];
  return m && m.metatype === metatype ? m : null;
}
