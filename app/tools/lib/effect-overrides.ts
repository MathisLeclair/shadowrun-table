// Hand-written effects of catalog entries whose Chummer data has no <bonus> (their effect is in the rulebook text only) or a
// bonus the normalizer cannot read. Merged by tools/build-catalog.ts into the entry's `effects` (tag 'hand'), so they reach
// data/catalog/effects.json like Chummer's. Keyed by catalog file, then by the entry's English name (Chummer <name>).
// Every rule here is the entry's own book and page (the catalog entry's `source` / `page`, shown with the 📖 chip); write an
// effect only when the rule is clear, and follow Chummer when it has data (see docs/rules/modifiers-stacking.md).
// Conditions used here (`q-…`) are defined in shared/modifiers.ts CONDITIONS (label + roll-dialog switch).
//
// EffectOverride:
//   effects  hand-written effects (same shape as tools/lib/bonus-effects.ts output, without `tag`)
//   replace  drop Chummer's own effects (they are wrong or unreadable) and keep only `effects`
//   partial  part of the rule stays with the GM even with these effects (« partly automated » on the sheet); the text says what
//   gm       nothing to automate: the effect is narrative, changes other people's tests, glitches, time or Edge (« not automated »
//            on the sheet); the text says why (coverage report only, English)
//   handled  the app applies it somewhere else than effects (the text says where): counted as automated
import type { Effect } from '../../shared/types.ts';

type HandEffect = Omit<Effect, 'tag'>;
export interface EffectOverride {
  effects?: HandEffect[];
  replace?: boolean;
  partial?: string;
  gm?: string;
  handled?: string;
}

const VEHICLE: HandEffect = { type: 'skillCategory', target: 'vehicle', exclude: ['gunnery'] };
const PHYSICAL_ATTRS = ['BOD', 'AGI', 'REA', 'STR'];
/** Allergy (SR5 p. 78): Mild / Moderate = Physical tests −2 / −4, Severe / Extreme = every test −4 / −6; −1 die per step to resist the allergen. */
function allergy(step: 1 | 2 | 3 | 4): EffectOverride {
  const pen = [2, 4, 4, 6][step - 1];
  const tests: HandEffect[] = step <= 2
    ? PHYSICAL_ATTRS.map((a) => ({ type: 'skillAttribute', target: a, value: -pen, condition: 'q-allergen' }))
    : [{ type: 'allTests', value: -pen, condition: 'q-allergen' }];
  return {
    effects: [...tests, { type: 'stat', target: 'toxinResist', value: -step, condition: 'q-allergen' }],
    partial: step >= 3 ? 'damage boxes while exposed; penalties on Physical attribute-only tests' : 'penalties on Physical attribute-only tests',
  };
}
/** Prejudiced (SR5 p. 82): −2 / −4 / −6 dice on Social tests with the target group. */
const prejudiced = (pen: number): EffectOverride => ({
  effects: [{ type: 'skillCategory', target: 'social', value: -pen, condition: 'q-target-group' }],
  partial: 'the target group gets the same bonus in negotiations',
});
/** Vision granted by the entry: read by shared/vision.ts tokenVision() (map fog, light modifiers of attacks). */
const LOW_LIGHT: HandEffect = { type: 'flag', target: 'lowLightVision', value: 1 };
const THERMO: HandEffect = { type: 'flag', target: 'thermographicVision', value: 1 };
/** A medkit's wireless dice (SR5 p. 450): + value on First Aid and Medicine tests. */
const MEDKIT_DICE = (value: number | string): HandEffect[] => ['first_aid', 'medicine'].map((s) => ({ type: 'skill', target: s, value, wireless: true }));
const WITHDRAWAL = 'withdrawal penalties on Mental or Physical tests (depends on the dependency)';
/** Favored (Cutting Aces p. 152): −2 dice per level (Biased 1, Outspoken 2, Fanatic 3) on Social tests with the favored group. */
const favored = (pen: number): EffectOverride => ({
  effects: [{ type: 'skillCategory', target: 'social', value: -pen, condition: 'q-target-group' }],
  partial: 'the favored group gets the same bonus in negotiations',
});
/** Tests linked to a Physical attribute (« Physical actions »). */
const physical = (value: number, condition: string): HandEffect[] => PHYSICAL_ATTRS.map((a) => ({ type: 'skillAttribute', target: a, value, condition }));
const SINNER = 'a legal SIN: who checks it, and what it costs, is the GM’s call';
const DEPENDENT = 'time and money spent on the dependent';
const SPELL_SUSTAIN = 'no sustaining penalty to cancel in the app';
const COMPOSURE = 'Composure tests the GM calls';
const ALCHEMY = 'alchemical preparations are the GM’s';
const STREAM = 'Dissonant stream: its fading attribute and sprites (technomancer tradition)';
const PHENO = 'genetic identity change (DNA, prints, looks): changes how others identify the character';
const MENTAL_ATTRS = ['WIL', 'LOG', 'INT', 'CHA'];
/** Tests linked to a Mental attribute. */
const mental = (value: number, condition: string): HandEffect[] => MENTAL_ATTRS.map((a) => ({ type: 'skillAttribute', target: a, value, condition }));
/** Freaks sidebar (Run Faster p. 123): −1 die on Social tests per quality citing it, while the feature shows. */
const FREAK: HandEffect = { type: 'skillCategory', target: 'social', value: -1, condition: 'q-freak-visible' };
const FREAK_LIMIT = 'Social limit −1 for every three Freaks qualities (Run Faster p. 123)';
/** A Freaks quality: `times` = 2 for Deformity (« double the modifiers »); `more` = what else stays with the GM. */
const freak = (times = 1, more?: string): EffectOverride => ({ effects: [{ ...FREAK, value: -times }], partial: more ? `${FREAK_LIMIT}; ${more}` : FREAK_LIMIT });
/** Natural weapon of a metagenic quality (Chummer <addweapon>): the app does not add weapons from qualities. */
const NATURAL = (stats: string) => `natural weapon, DV ${stats}: add it to the character’s weapons (Chummer exports include it)`;
const VENOM = 'natural venom attack (Animal Toxins table, Run Faster p. 117): the GM applies the toxin';
const DAY_JOB = 'salary and working hours';
/** Climate Adaptation (Run Faster p. 113): +1 on Survival and Fatigue resistance in the chosen climate, −1 in the other. */
const climate = (home: string, other: string): EffectOverride => ({
  effects: [
    { type: 'skill', target: 'survival', value: 1, condition: home }, { type: 'stat', target: 'fatigueResist', value: 1, condition: home },
    { type: 'skill', target: 'survival', value: -1, condition: other }, { type: 'stat', target: 'fatigueResist', value: -1, condition: other },
  ],
});
/** Creature of Comfort (Run Faster p. 153): −1 on Social and Healing tests per Lifestyle category below the usual one. */
const comfort: EffectOverride = {
  effects: [{ type: 'skillCategory', target: 'social', value: -1, condition: 'q-slumming' }],
  partial: '−1 more per extra Lifestyle category below the usual one, and the same on Healing tests',
};
/** Phobia (Run Faster p. 157): −1 / −3 / −6 on every action near the source; Composure tests at Moderate and Severe. */
const phobia = (pen: number): EffectOverride => ({
  effects: [{ type: 'allTests', value: -pen, condition: 'q-phobia' }],
  ...(pen >= 6 ? { partial: 'Composure (5) test or flee for (5 − hits) Combat Turns' } : pen >= 3 ? { partial: 'Composure (2) test or get away from the source' } : {}),
});
/** Rank (Run Faster p. 86): Social limit + level with the members of the organization (military / police: the public under its authority). */
const rank = (level: number, condition: string): EffectOverride => ({ effects: [{ type: 'limit', target: 'social', value: level, condition }] });

export const EFFECT_OVERRIDES: Record<string, Record<string, EffectOverride>> = {
  qualities: {
    // Core rulebook (SR5)
    Guts: { effects: [{ type: 'stat', target: 'composure', value: 2, condition: 'q-fear' }, { type: 'stat', target: 'spellResistance', value: 2, condition: 'q-fear' }] },
    'Natural Hardening': { effects: [{ type: 'stat', target: 'biofeedback', value: 1 }] },
    'Unsteady Hands': { effects: [{ type: 'skillAttribute', target: 'AGI', value: -2, condition: 'q-symptoms' }], partial: 'AGI + BOD (4) test after each stressful encounter' },
    'Simsense Vertigo': { effects: [{ type: 'allTests', value: -2, condition: 'q-simsense' }] },
    Juryrigger: {
      effects: ['aeronautics_mechanic', 'automotive_mechanic', 'industrial_mechanic', 'nautical_mechanic'].map((s) => ({ type: 'skill', target: s, value: 2, condition: 'q-juryrigging' })),
      partial: 'threshold −1 and the temporary results of the jury-rig',
    },
    Gearhead: { effects: [{ ...VEHICLE, value: 2, condition: 'q-gearhead' }], partial: 'Speed +20% or Handling +1, duration and stress damage' },
    Uncouth: { effects: [{ type: 'skillCategory', target: 'social', value: -2, condition: 'q-impulsive' }], partial: 'unaware in Social skills it does not have (no defaulting)' },
    'Addiction (Mild)': { partial: WITHDRAWAL },
    'Addiction (Moderate)': { partial: WITHDRAWAL },
    'Addiction (Severe)': { effects: [{ type: 'skillCategory', target: 'social', value: -2 }], partial: WITHDRAWAL },
    'Addiction (Burnout)': { partial: WITHDRAWAL },
    'Allergy (Common, Mild)': allergy(1),
    'Allergy (Uncommon, Mild)': allergy(1),
    'Allergy (Common, Moderate)': allergy(2),
    'Allergy (Uncommon, Moderate)': allergy(2),
    'Allergy (Common, Severe)': allergy(3),
    'Allergy (Uncommon, Severe)': allergy(3),
    'Allergy (Common, Extreme)': allergy(4),
    'Allergy (Uncommon, Extreme)': allergy(4),
    'Prejudiced (Common, Biased)': prejudiced(2),
    'Prejudiced (Specific, Biased)': prejudiced(2),
    'Prejudiced (Common, Outspoken)': prejudiced(4),
    'Prejudiced (Specific, Outspoken)': prejudiced(4),
    'Prejudiced (Common, Radical)': prejudiced(6),
    'Prejudiced (Specific, Radical)': prejudiced(6),
    Scorched: { effects: [{ type: 'stat', target: 'biofeedback', value: -2, condition: 'q-black-ic' }], partial: 'BOD + WIL (4) test entering VR or using BTLs, and the symptom table' },
    'Spirit Bane': {
      effects: [{ type: 'skill', target: 'summoning', value: -2, condition: 'q-spirit-type' }, { type: 'skill', target: 'binding', value: -2, condition: 'q-spirit-type' }],
      partial: 'those spirits resist banishing better and attack the character first',
    },
    'Spirit Affinity': { effects: [{ type: 'skill', target: 'binding', value: 1, condition: 'q-spirit-type' }], partial: 'one more service per spirit' },
    'Focused Concentration': { gm: 'no sustaining penalty to cancel in the app' },
    'Astral Chameleon': { gm: 'changes other characters’ assensing tests' },
    'Astral Beacon': { gm: 'changes other characters’ assensing tests' },
    'Human-Looking': { gm: 'NPC attitudes' },
    'Insomnia (Basic)': { gm: 'Stun recovery time and Edge refresh' },
    'Insomnia (Full)': { gm: 'Stun recovery time and Edge refresh' },
    Gremlins: { gm: 'glitches with fewer 1s on gear tests' },
    'Distinctive Style': { gm: 'helps others identify or locate the character' },
    Blandness: { gm: 'hinders others identifying or locating the character' },
    'Weak Immune System': { gm: 'raises the Power of diseases' },
    'Bad Luck': { gm: 'Edge may backfire once per session' },
    'Bad Rep': { gm: 'reputation (starting Notoriety 3)' },
    'Elf Poser': { gm: 'NPC attitudes' },
    'Ork Poser': { gm: 'NPC attitudes' },
    // Metatype senses (p. 66), hidden in Chummer: index entry only (tools/build-catalog.ts METATYPE_SENSES)
    'Low-Light Vision': { effects: [LOW_LIGHT] },
    'Thermographic Vision': { effects: [THERMO] },
    'Social Stress': { gm: 'glitches on Social tests tied to the trigger (fewer 1s needed)' },
    // Run & Gun: Full Defense variants of shared/combat.ts (defense window and the sheet's « Full defense »), in place of Willpower
    'Agile Defender': { handled: 'Full Defense with Agility instead of Willpower (shared/combat.ts fullDefenseChoices)' },
    'Too Pretty To Hit': { handled: 'Full Defense with Charisma instead of Willpower (shared/combat.ts fullDefenseChoices)' },
    'Acrobatic Defender': {
      handled: 'Full Defense with Gymnastics instead of Willpower (shared/combat.ts fullDefenseChoices)',
      partial: 'the Physical limit on that defense test',
    },
    'Perceptive Defender': {
      handled: 'Full Defense with Perception instead of Willpower (shared/combat.ts fullDefenseChoices)',
      partial: 'the Mental limit on that defense test',
    },
    'Brand Loyalty (Manufacturer)': { gm: '+1 die with gear of the brand, −1 with any other maker’s' },
    'Brand Loyalty (Product)': { gm: '+1 die with that one product, −1 with others of the same type' },
    'Combat Junkie': { gm: 'Composure / INT + LOG tests the GM calls' },
    // Bullets & Bandages
    'Dead SIN': { gm: 'the SIN of a dead person: who notices, and when, is the GM’s call' },
    // Rigger 5.0
    'Accident Prone': { effects: [{ ...VEHICLE, value: -2 }] },
    Chaser: { handled: '+2 on Chase Actions (shared/vehicles.ts qualityLines)' },
    'Stunt Driver': { handled: '+2 on chase Stunts (shared/vehicles.ts qualityLines)' },
    'Speed Demon': { handled: '+1 on Vehicle Tests at Speed 3+ when aboard or jumped in (shared/vehicles.ts qualityLines)' },
    'Too Much Data': { handled: '−2 on Vehicle Tests while directing 4+ vehicles in a chase (shared/vehicles.ts qualityLines)' },
    'Subtle Pilot': { handled: '−2 to sensor tests locking the vehicle it steers (shared/vehicles.ts subtlePilotPenalty)' },
    'Motion Sickness': { gm: 'Nausea while in a fast vehicle (SR5 p. 409)' },
    'Grease Monkey': { effects: [{ type: 'skillGroup', target: 'engineering', value: 1 }] },
    // Run Faster
    Driven: { effects: [{ type: 'skillAttribute', target: 'WIL', value: 1, condition: 'q-driven' }], partial: 'WIL + LOG (4) test not to drop everything for a lead' },
    'Did You Just Call Me Dumb?': { gm: 'glitches on Social tests become critical glitches' },
    'Striking Skin Pigmentation': { gm: 'helps others identify or locate the character' },
    'Low-Light Vision (Changeling)': { effects: [LOW_LIGHT] },
    'Thermographic Vision (SURGE)': { effects: [THERMO] },
    'Night Vision': { effects: [LOW_LIGHT], partial: 'sun glare (Blinding on a clear day, Moderate when overcast) unless the character wears sunglasses' },
    // Infected: Chummer grants the Enhanced Senses critter power (unread tag); the sense is its only play effect
    'Infected Optional Power: Enhanced Sense (Low-Light Vision)': { effects: [LOW_LIGHT], replace: true },
    'Infected Optional Power: Enhanced Sense (Thermographic Vision)': { effects: [THERMO], replace: true },
    'Thermal Sensitivity': { gm: 'non-visual heat sense within 10 m (Perception tests); in combat it lowers Visibility and Light / Glare by one level' },
    // Run Faster (issue #147). « Freaks » (p. 123): every quality citing the sidebar gives −1 die on Social tests while the
    // feature shows, and every three of them −1 Social limit (that count stays with the GM).
    'Low-Light Vision (Feline)': { effects: [LOW_LIGHT, FREAK], partial: FREAK_LIMIT },
    Beak: freak(),
    'Raptor Beak': freak(),
    'Cyclopean Eye': freak(),
    'Deformity (Picasso)': freak(2),
    'Deformity (Quasimodo)': freak(2),
    'Functional Tail (Balance)': freak(1, 'the −1 on every action while sitting on the tail'),
    'Functional Tail (Paddle)': freak(1, 'the −1 on every action while sitting on the tail'),
    'Functional Tail (Prehensile)': freak(1, 'the −1 on every action while sitting on the tail; −4 on fine manipulation with the tail'),
    'Functional Tail (Thagomizer)': freak(1, `${NATURAL('(STR + 3)P, Reach 1, AP −1, Exotic Melee Weapon')}; the −1 on every action while sitting on the tail`),
    'Shiva Arms (Pair)': freak(1, 'extra arms: more items held, off-hand weapons and Multiple Attacks'),
    'Satyr Legs': freak(1, 'Running rate AGI × 6, Sprint +1 m, +2 STR on kick damage'),
    Neoteny: freak(),
    '360-degree Eyesight': {
      effects: [
        { type: 'skill', target: 'perception', value: 1, condition: 't-visual' },
        { type: 'stat', target: 'surprise', value: 1 },
        { type: 'allTests', value: -1, condition: 'q-moving' },
        { type: 'skillCategory', target: 'combat', value: -1, condition: 'q-ranged-far' },
        FREAK,
      ],
      partial: FREAK_LIMIT,
    },
    'Animal Pelage (Camo Fur)': { effects: [{ type: 'skill', target: 'sneaking', value: 1, condition: 'q-camo-fur' }], partial: 'counts as Unusual Hair: others identify or locate the character more easily' },
    'Animal Pelage (Quills)': { gm: `${NATURAL('(STR + 1)P, AP +1, Exotic Melee Weapon')}; whoever grapples the character resists the same damage` },
    Bicardiac: { gm: 'Fatigue damage interval doubled for strenuous activity (the GM times Fatigue)' },
    Biosonar: { effects: [{ type: 'skill', target: 'perception', value: 1, condition: 't-hearing' }], partial: 'echolocation picture out to 50 m (Free Action), +1 DV from sonic attacks against the character' },
    'Broadened Auditory System (Infrasound)': { effects: [{ type: 'limit', target: 'mental', value: 1, condition: 't-hearing' }], partial: 'hears infrasound; noises others cannot hear may distract the character' },
    'Broadened Auditory System (Ultrasound)': { effects: [{ type: 'limit', target: 'mental', value: 1, condition: 't-hearing' }], partial: 'hears ultrasound; noises others cannot hear may distract the character' },
    Camouflage: { gm: 'changes other characters’ visual Perception tests (−2 while standing still), and the Freaks social modifier' },
    'Dynamic Coloration': { gm: 'changes other characters’ visual Perception tests (−2 moving, −4 still), and the Freaks social modifier' },
    Claws: { gm: `${NATURAL('(STR)P, AP +1, Unarmed Combat')}; +2 on digging tests` },
    'Razor Claws': { gm: NATURAL('(STR + 1)P, AP −1, Unarmed Combat') },
    'Retractable Claws': { gm: NATURAL('(STR + 1)P, AP −1, Unarmed Combat, retractable') },
    'Climate Adaptation (Arctic)': climate('t-polar', 't-desert'),
    'Climate Adaptation (Desert)': climate('t-desert', 't-polar'),
    'Corrosive Spit': { gm: NATURAL('6P Acid, range BOD m, once every 30 minutes, Exotic Ranged Weapon') },
    'Defensive Secretion': { gm: 'whoever touches the agitated character’s bare skin: −1 on every test for 24 hours' },
    Fangs: { gm: NATURAL('(STR + 1)P, Reach −1, Unarmed Combat') },
    'Frog Tongue': { gm: 'snatches objects up to STR × 100 g; applies Natural Venom with a touch attack' },
    'Gills (Air)': { gm: 'breathes underwater; Fatigue tests twice as often in water' },
    'Gills (Aqua)': { gm: 'breathes underwater; Fatigue tests twice as often in air' },
    'Gills (Full)': { gm: 'breathes in air and water' },
    'Goring Horns': { gm: NATURAL('(STR + 2)P, AP −1, Exotic Melee Weapon') },
    'Greasy Skin': { gm: 'changes other characters’ subduing attacks (−2)' },
    'Keen-Eared': { effects: [{ type: 'skill', target: 'perception', value: 1, condition: 't-hearing' }] },
    'Larger Tusks': freak(1, NATURAL('(STR + 2)P, Unarmed Combat')),
    'Magic Sense': { gm: 'Detect Magic with INT + WIL [Astral], range Magic × 5 m (minimum 5 m)' },
    'Marsupial Pouch': { gm: 'a smuggling compartment (Concealability −6) on the body' },
    'Metahuman Traits': { effects: [{ type: 'skill', target: 'disguise', value: 1, condition: 'q-disguise-metatype' }] },
    'Monkey Paws': { effects: [{ type: 'skill', target: 'gymnastics', value: 2, condition: 'climbing-tests' }], partial: '+1 only in ordinary shoes; also non-tumbling Gymnastics and zero-G movement' },
    ...Object.fromEntries(['Exhaled', 'Injected', 'Spat'].flatMap((v) => ['Mild', 'Moderate', 'Serious', 'Deadly'].map((s) => [`Natural Venom (${v}, ${s})`, { gm: VENOM }]))),
    'Natural Weapon: Bite (Naga)': { gm: NATURAL('(STR + 1)P, AP −2, Reach −1') },
    'Natural Weapon: Kick (Centaur)': { gm: NATURAL('(STR + 2)P, AP +1, Reach +1') },
    Photometabolism: { effects: [{ type: 'skillCategory', target: 'social', value: -1, condition: 'q-dark' }] },
    Proboscis: freak(1, `${NATURAL('(STR − 1)P, AP +1, Exotic Melee Weapon')}; −2 on manipulating objects with the trunk`),
    Setae: { gm: 'assisted climbing rates with bare hands (movement)' },
    'Underwater Vision': { gm: 'underwater visibility as with goggles (environment modifiers set by the GM)' },
    'Astral Hazing': { gm: 'Rating 3 tainted background count around the character (magic tests set by the GM)' },
    Berserker: {
      effects: [...physical(1, 'q-berserk'), ...mental(-1, 'q-berserk')],
      partial: 'the Composure (3) test, attacking anyone nearby, attribute-only tests',
    },
    Bioluminescence: { gm: 'changes other characters’ visibility modifiers (one level better)' },
    'Cephalopod Skull': { effects: [{ type: 'stat', target: 'soak', value: -3, condition: 'q-head-hit' }, FREAK], partial: FREAK_LIMIT },
    'Cold-Blooded': {
      effects: [...physical(-1, 'q-below-30c'), ...physical(-3, 'q-below-20c'), ...physical(-5, 'q-below-10c')],
      partial: 'coma at 0 °C; −2 to be detected or attacked through thermographic vision or thermal sensitivity only',
    },
    Feathers: freak(1, 'helps others identify or locate the character (+1)'),
    'Insectoid Features': {
      effects: [{ type: 'skillCategory', target: 'social', value: -3, condition: 't-meeting-people-the-first-time' }, FREAK],
      partial: `${FREAK_LIMIT}; people may attack the character first; helps others identify or locate the character (+1)`,
    },
    'Mood Hair': { gm: '+2 to Judge Intentions tests against the character (rolled by others)' },
    Nocturnal: { effects: mental(-1, 'q-daylight'), partial: 'attribute-only tests and values derived from Mental attributes' },
    Scales: freak(1, 'helps others identify or locate the character (+2)'),
    'Scent Glands': { effects: [{ type: 'skillCategory', target: 'social', value: -1, condition: 'q-odor-unmasked' }], partial: '−2 instead when stressed; others locate the character by scent (+1 / +2)' },
    Symbiosis: {
      effects: [{ type: 'skillGroup', target: 'outdoors', value: 1, condition: 'q-attuned-home' }],
      partial: 'the monthly BOD + WIL (3) test, Social tests with residents, Healing +1, Mild Allergy when the area suffers',
    },
    'Third Eye': freak(),
    'Unusual Hair': { gm: 'helps others identify or locate the character' },
    'Vestigial Tail': { effects: [{ type: 'skill', target: 'gymnastics', value: -1 }, { type: 'skill', target: 'running', value: -1 }, FREAK], partial: FREAK_LIMIT },
    // Run Faster: positive qualities (p. 145-151)
    'Adrenaline Surge': { gm: 'acts first in the first Initiative Pass of a new combat (initiative order is the GM’s)' },
    'Common Sense': { gm: 'the GM warns the character, up to Edge times per session' },
    Daredevil: { gm: 'two points of Edge back for an exceptionally daring action' },
    'Digital Doppelganger': { gm: '+2 threshold to Matrix Searches tracking the character on that SIN (rolled by others)' },
    Disgraced: { effects: [{ type: 'skill', target: 'intimidation', value: 2, condition: 'q-criminals' }], partial: 'upright citizens treat the character as Prejudiced on Etiquette tests' },
    'Legendary Rep': { gm: 'reputation +2 with one group' },
    'Solid Rep': { gm: 'reputation +1 with one group' },
    'Perfect Time': { effects: [{ type: 'skill', target: 'performance', value: 1, condition: 'q-rhythm' }], partial: 'one more Free Action in every Action Phase' },
    'Poor Link': { effects: [{ type: 'stat', target: 'spellResistance', value: 2, condition: 'q-ritual' }], partial: '−2 on the Seal the Ritual test of every ritual aimed at the character (the caster’s test)' },
    'Privileged Family Name': { gm: 'minor NPCs −2 on Social tests against the character; small offenses forgiven' },
    'Speed Reading': { gm: 'reads 800 words in five seconds; LOG + INT extended test to find something' },
    'Spike Resistance': { effects: [{ type: 'stat', target: 'biofeedback', value: 1 }] },
    'Spirit Whisperer': { gm: 'spirits get +1 die to resist summoning and come at Force + 1' },
    'Steely Eyed Wheelman': { handled: 'terrain modifier −1 (minimum 0) on Vehicle Tests the character drives (shared/vehicles.ts controlThreshold)' },
    // Run Faster: negative qualities (p. 151-159)
    'Albinism I': { gm: 'Glare one level worse (Weak indoors and on overcast days, Moderate in the sun); sunburn twice as fast' },
    'Albinism II': { gm: 'Glare one level worse (Weak indoors and on overcast days, Moderate in the sun); sunburn twice as fast' },
    'Amnesia (Surface Loss)': { gm: 'Knowledge skills known only to the GM until bought back' },
    'Amnesia (Neural Deletion)': { gm: 'the GM keeps the character sheet secret' },
    Asthma: { gm: 'Fatigue twice as often, with the Asthma Effects table (the GM times Fatigue)' },
    'Bi-Polar': {
      effects: [
        { type: 'skillAttribute', target: 'AGI', value: 1, condition: 'q-manic' }, { type: 'skillAttribute', target: 'REA', value: 1, condition: 'q-manic' },
        { type: 'skillAttribute', target: 'LOG', value: -2, condition: 'q-manic' }, { type: 'skillAttribute', target: 'INT', value: -2, condition: 'q-manic' },
        ...['AGI', 'REA', 'LOG', 'INT'].map((a): HandEffect => ({ type: 'skillAttribute', target: a, value: -2, condition: 'q-depressive' })),
      ],
      partial: 'the GM rolls the mood (1-2 depressive, 3-4 manic, 5-6 stable)',
    },
    'Big Regret': { effects: [{ type: 'limit', target: 'social', value: -3, condition: 'q-knows-past' }], partial: 'blackmail; Notoriety +1 once it goes public' },
    Blind: {
      effects: [{ type: 'skill', target: 'perception', value: -4 }, { type: 'stat', target: 'surprise', value: -3 }],
      partial: 'visual Perception fails; Blind Fire and Total Darkness on attacks; astral perception at −2',
    },
    'Borrowed Time': { gm: 'the GM rolls three dice each session: three of a kind, the character dies' },
    'Creature of Comfort (Middle)': comfort,
    'Creature of Comfort (High)': comfort,
    'Creature of Comfort (Luxury)': comfort,
    'Day Job (10 hrs)': { gm: DAY_JOB },
    'Day Job (20 hrs)': { gm: DAY_JOB },
    'Day Job (40 hrs)': { gm: DAY_JOB },
    Deaf: {
      effects: [{ type: 'skill', target: 'perception', value: -2 }, { type: 'stat', target: 'surprise', value: -3 }],
      partial: 'audio Perception fails automatically',
    },
    'Emotional Attachment': { gm: 'always uses the item; −1 on its tests for six months if it is lost' },
    'Flashbacks I': { gm: COMPOSURE },
    'Flashbacks II': { gm: COMPOSURE },
    'Hobo with a Shotgun': { effects: mental(-2, 'q-above-squatter'), partial: 'attribute-only tests and values derived from Mental attributes' },
    'Hung Out to Dry': { gm: 'contacts stop answering' },
    Illiterate: {
      effects: [{ type: 'limit', target: 'social', value: -1, condition: 'q-knows-illiterate' }, { type: 'allTests', value: -2, condition: 'q-unfamiliar-electronics' }],
      partial: 'cannot read; Knowledge skills that need reading cost double',
    },
    'Incomplete Deprogramming': { gm: COMPOSURE },
    'Night Blindness': { gm: 'Light / Glare modifiers one level worse (environment modifiers set by the GM)' },
    'Pacifist I': { gm: 'violence only in self-defense' },
    'Pacifist II': {
      effects: mental(-1, 'q-pacifist-guilt'),
      partial: 'the CHA + WIL (20, 1 day) test, losing a point of WIL or CHA, −2 and Mental limit −1 after a kill',
    },
    Paranoia: { effects: [{ type: 'skillCategory', target: 'social', value: -2, condition: 'q-unfamiliar-people' }] },
    Paraplegic: { gm: 'moves in a wheelchair: walk AGI × 3, run AGI × 4, stairs and curbs' },
    'Phobia (Common, Mild)': phobia(1),
    'Phobia (Uncommon, Mild)': phobia(1),
    'Phobia (Common, Moderate)': phobia(3),
    'Phobia (Uncommon, Moderate)': phobia(3),
    'Phobia (Common, Severe)': phobia(6),
    'Phobia (Uncommon, Severe)': phobia(6),
    ...Object.fromEntries([
      'Braggart', 'Combat Monster', 'Thrill Seeker', 'Vindictive',
      ...['I', 'II', 'III', 'IV'].flatMap((n) => ['Personal', 'Public Broad Aspect', 'Public Single Aspect'].map((k) => `Compulsive ${n}, ${k}`)),
    ].map((k) => [`Poor Self Control (${k})`, { gm: COMPOSURE }])),
    ...Object.fromEntries(['I', 'II', 'III'].flatMap((n, i): Array<[string, EffectOverride]> => [
      [`Rank (Neither Military nor Law Enforcement) ${n}`, rank(i + 1, 'q-own-organization')],
      [`Rank (Military or Law Enforcement) ${n}`, rank(i + 1, 'q-public-authority')],
    ])),
    'Records on File': { gm: 'a megacorp gets +2 to identify or track the character (rolled by others)' },
    'Sensory Overload Syndrome': { gm: 'WIL + Edge (4) test against seizures in AR-saturated areas' },
    Signature: { gm: 'others get Street Cred + Public Awareness dice to identify or track the character' },
    Vendetta: { gm: COMPOSURE },
    Wanted: { gm: 'a bounty on the character’s head' },
    'Carrier (HMHVV Strain II)': { effects: [{ type: 'skillCategory', target: 'social', value: -2, condition: 'q-knows-hmhvv' }], partial: 'spreads the virus through bodily fluids' },
    'Carrier (HMHVV Strain III)': { effects: [{ type: 'skillCategory', target: 'social', value: -2, condition: 'q-knows-hmhvv' }], partial: 'spreads the virus through bodily fluids' },
    // Chrome Flesh
    Lightweight: { gm: 'Addiction Ratings +2' },
    'Lack of Focus': { gm: 'Composure tests during long extended tests, cumulative penalty' },
    'Revels in Murder': { gm: 'Edge refund' },
    // Data Trails: metahuman qualities (p. 44-49). Cockpit rules: shared/matrix.ts MATRIX_QUALITIES.
    'I C U': { effects: [{ type: 'matrixAction', target: 'matrixPerception', value: 2, condition: 'q-icu' }] },
    'Online Fame': {
      effects: [{ type: 'skillCategory', target: 'social', value: 2, condition: 'q-online-fame' }, { type: 'limit', target: 'social', value: 2, condition: 'q-online-fame' }],
      partial: 'meeting a fan in person (1D6: +3 or −4)',
    },
    'Go Big or Go Home': { handled: 'Brute Force / Hack on the Fly: 3 marks at −6 (shared/matrix.ts markPenalty)' },
    'Wanted by GOD': { handled: 'convergence at Overwatch Score 30 (shared/matrix.ts convergenceAt)' },
    'Faraday Himself': { handled: '+2 Noise on the character’s own Matrix tests (shared/matrix.ts deckStats); others within 10 m: GM', partial: 'the Noise on other people within 10 m' },
    'Electronic Witness': { effects: [{ type: 'allTests', value: -1, condition: 'q-not-recording' }] },
    'Decaying Dissonance': { effects: [{ type: 'skillCategory', target: 'social', value: -1, condition: 'q-out-of-combat' }], partial: 'gibberish under stress, Memory glitches, scrambling data in hosts' },
    Nerdrage: { effects: [{ type: 'skillCategory', target: 'social', value: -2, condition: 'q-nerdrage' }], partial: 'the revenge that ends it' },
    'Data Anomaly': { gm: '+2 dice to defend against Matrix Perception while running silent (defense tests are rolled by the GM)' },
    'Fade to Black': { gm: 'free Hide after an Erase Mark that removes every mark' },
    'Ninja Vanish': { gm: 'spend 1 Edge: one opponent loses its marks (the GM removes them)' },
    'Golden Screwdriver': { gm: 'Matrix damage repair (done by the GM)' },
    'Pain is Gain': { gm: '+2 Initiative Score in a turn with biofeedback damage' },
    Profiler: { gm: 'bonus from a dossier on one person (net hits of a Matrix Search, max 3)' },
    'Quick Config': { gm: 'two swaps per Free Action when reconfiguring' },
    'Code of Honor: Like a Boss': { gm: 'never deals Matrix damage; Karma loss' },
    'Data Liberator': { gm: 'leaks paydata' },
    'Latest and Greatest': { gm: 'spends earnings on upgrades' },
    'Leeeeeeeroy Jenkins': { gm: 'Composure (3) or charges in; +1 die on the first attack when shouting' },
    'Prank Warrior': { gm: 'rival hacker' },
    // Data Trails: AI qualities (p. 146-152)
    Sapper: { effects: [{ type: 'matrixAction', target: 'formatDevice', value: 2 }] },
    Snooper: { effects: [{ type: 'matrixAction', target: 'snoop', value: 2 }, { type: 'matrixAction', target: 'jamSignals', value: 2 }] },
    'Hello World!': { effects: [{ type: 'stat', target: 'essenceLossResist', value: 'Rating' }] },
    'Virtual Stability': { handled: 'no extra box from Virtual Machine (server/modules/45-matrix.ts damageDeck)' },
    Designer: { gm: 'bonuses on the AI’s home device' },
    'Improved Restoration': { gm: 'Core healing' },
    'Low Profile': { gm: 'half Overwatch Score for actions made through devices' },
    Munge: { gm: 'eats data to regain Essence' },
    Multiprocessing: { gm: 'action economy' },
    'Pilot Origins': { gm: 'jumps into one vehicle class like a control rig' },
    'Sensor Upgrade': { gm: '+1 Sensor to slaved devices' },
    Corrupter: { gm: 'Gremlins level 2' },
    'Easily Exploitable': { gm: 'lower mark penalties against the AI' },
    'Real World Naiveté': { gm: 'GM-set penalties in the physical world' },
    Fragmentation: { partial: 'mental defects chosen by the GM' },
    'Inherent Program': { gm: 'one program always running (load it in the cockpit)' },
    // Core rulebook (issue #147)
    'Code of Honor': { gm: 'never kills (or lets others kill) the chosen group; Karma loss' },
    Codeblock: { effects: [{ type: 'matrixAction', target: '$choice', value: -2, choice: { kind: 'matrixAction' } }] },
    'Dependent (Nuisance)': { gm: DEPENDENT },
    'Dependent (Inconvenience)': { gm: DEPENDENT },
    'Dependent (Demanding)': { gm: DEPENDENT },
    'Home Ground': { gm: 'one bonus chosen among six, on the character’s home ground only' },
    'Natural Immunity (Natural)': { gm: 'immune to one chosen natural disease or toxin' },
    'Natural Immunity (Synthetic)': { gm: 'immune to one chosen synthetic disease or toxin' },
    'SINner (National)': { gm: SINNER },
    'SINner (Criminal)': { gm: SINNER },
    'SINner (Corporate Limited)': { gm: SINNER },
    'SINner (Corporate)': { gm: SINNER },
    // Run & Gun
    Sharpshooter: { handled: 'called shots −2 penalty, other ranged attacks −1 (shared/combat.ts calledShotLines, sharpshooterLine)' },
    'Blighted (6 Months)': { effects: physical(-1, 'q-blighted'), partial: 'the Edge (3) test at the start of each session' },
    'Blighted (12 Months)': { effects: [{ type: 'allTests', value: -1, condition: 'q-blighted' }], partial: 'the Edge (3) test at the start of each session' },
    'Blighted (24 Months)': {
      effects: [...physical(-1, 'q-blighted'), { type: 'allTests', value: -1, condition: 'q-blighted' }],
      partial: 'the Edge (3) test at the start of each session',
    },
    Earther: { effects: physical(-2, 'q-other-gravity') },
    Spacer: { effects: physical(1, 'q-other-gravity') },
    'Rad-Tolerant': { gm: 'Blighted twice as slow, one less Fatigue step in radiation' },
    'Radiation Sponge': { gm: 'one less Fatigue step in radiation, carries it twice as long' },
    // Assassin's Primer
    'Strive For Perfection': { handled: 'called shots −2 instead of −4 with a ranged weapon (shared/combat.ts calledShotLines)', partial: 'must make called shots' },
    'Deus Vult!': { gm: 'code: eliminate the enemies of the faith' },
    'My Country, Right or Wrong': { gm: 'Willpower test to ignore wound penalties after a wound' },
    // Street Lethal
    'Battle Hardened': { effects: [{ type: 'stat', target: 'composure', value: 1, condition: 'q-hostile' }], partial: 'up to three levels, +1 each' },
    'Corporate Loyalist': {
      effects: [{ type: 'skillCategory', target: 'social', value: 1, condition: 'q-own-corp' }, { type: 'stat', target: 'composure', value: 1, condition: 'q-own-corp' }],
      partial: '+2 to resist acting against the corporation',
    },
    'Location Attunement I': { effects: [{ type: 'skill', target: 'perception', value: 2, condition: 'q-attuned-location' }], partial: 'Surprise tests there, and the bonus fading when away' },
    'Location Attunement II': { effects: [{ type: 'skill', target: 'perception', value: 2, condition: 'q-attuned-location' }], partial: 'Surprise tests there, and the bonus fading when away' },
    'Location Attunement III': { effects: [{ type: 'skill', target: 'perception', value: 2, condition: 'q-attuned-location' }], partial: 'Surprise tests there, and the bonus fading when away' },
    'Stay Out of My Way': { effects: [{ type: 'skillCategory', target: 'social', value: -1, condition: 'q-not-superiors' }], partial: COMPOSURE },
    'Every Man For Himself': { gm: COMPOSURE },
    'No Man Left Behind': { gm: COMPOSURE },
    Observant: { gm: 'Observe in Detail as a Free Action (action economy)' },
    'This Is Your Last Chance': { gm: 'corporate stigma: the GM applies it (Street Lethal p. 127)' },
    // Kill Code
    'Data Hog': { handled: 'convergence at Overwatch Score 30 (shared/matrix.ts convergenceAt)' },
    'Lazy Fingers': { handled: 'Brute Force / Hack on the Fly: 2 marks at −6, 3 at −15 (shared/matrix.ts markPenalty)' },
    'Silence is Golden': { handled: 'the character’s Noise −2 (shared/matrix.ts deckStats)', partial: 'the Noise of other people within 10 m' },
    'Impenetrable Logic': { handled: 'Matrix Full Defense with Logic instead of Willpower (shared/matrix.ts defensePool)' },
    AVRse: { effects: [{ type: 'allTests', value: -4, condition: 'q-vr-unsecured' }] },
    'Big Baby': { effects: [{ type: 'skillCategory', target: 'combat', value: -1, condition: 'q-hurt-by-foe' }], partial: 'defense tests' },
    'Buddy System': { effects: [{ type: 'allTests', value: -2, condition: 'q-matrix-alone' }], partial: '−1 instead with an agent or sprite' },
    Discombobulated: { effects: [{ type: 'allTests', value: -2, condition: 'q-outside-ar-vr' }] },
    'Echo Chamber': { effects: [{ type: 'matrixAction', target: 'matrixSearch', value: 2 }], partial: 'glitches with one fewer 1' },
    'Escaped Custody': { effects: [{ type: 'stat', target: 'composure', value: -2, condition: 'q-target-corp' }] },
    'Know Your Limit': { effects: [{ type: 'stat', target: 'drainResist', value: -2, condition: 'q-physical-fade' }] },
    'On the Wagon': { effects: [{ type: 'allTests', value: -2, condition: 'q-not-sober' }] },
    Reverberant: { effects: [{ type: 'allTests', value: 1, condition: 'q-vs-resonance' }] },
    'Unique Avatar': { effects: [{ type: 'skillCategory', target: 'social', value: 2, condition: 'q-persona-visible' }], partial: 'others remember the persona more easily' },
    'Brilliant Heuristics': { gm: 'Data Processing actions take half the time' },
    'Code of Honor: Black Hat': { gm: 'never gives paydata away; Karma loss' },
    'Deck Builder': { gm: 'one more cyberdeck module' },
    'Dissonant Stream: Apophenian': { gm: STREAM },
    'Dissonant Stream: Erisian': { gm: STREAM },
    'Dissonant Stream: Morphinae': { gm: STREAM },
    'Down the Rabbit Hole': { gm: 'glitches on Matrix Searches with fewer 1s' },
    'Fractal Punch': { gm: 'optional −4 dice for +2 DV on a Data / Resonance Spike' },
    Groveler: { gm: 'destroys datachips to lower Fading' },
    'Hold the Door': { gm: '+2 on the next attack after crashing a persona, cumulative' },
    'Information Auctioneer': { gm: 'extra earnings; NPCs may recognize the persona' },
    'Lone Wolf': { gm: '+2 Initiative Score when alone in the Matrix' },
    'Matrix Troll': { gm: COMPOSURE },
    'Natural Hacker': { gm: 'Resonance instead of the mental attribute on one chosen Matrix action' },
    'One With the Matrix I': { gm: 'living persona joins a PAN as a slave' },
    'One With the Matrix II': { gm: 'living persona acts as a PAN master' },
    'One With the Matrix III': { gm: 'living persona joins or masters a PAN' },
    Rootkit: { gm: 'optional −8 dice for + Device Rating DV on a Data / Resonance Spike' },
    'Taint of Dissonance': { gm: 'limit −1 in opposed tests with Resonance entities' },
    'Team Player': { gm: 'teamwork Brute Force / Hack on the Fly' },
    'Trust Data, Not Lore': { gm: 'Logic instead of Intuition on eight Matrix actions' },
    'Trust Lore, Not Data': { gm: 'Intuition instead of Logic on ten Matrix actions' },
    'Well, Actually...': { gm: 'distracted while settling an argument on the Matrix' },
    'Wired User': { gm: 'the GM applies it (Kill Code p. 100)' },
    // Chrome Flesh
    Antipathy: { effects: [{ type: 'skillCategory', target: 'social', value: -2, condition: 'q-opposed-social' }] },
    AIPS: { gm: 'Perception −1 per Noise level in spam zones (max −6), Composure tests' },
    'Better to be Feared Than Loved': { gm: 'blackmailed contacts' },
    'Blank Slate': { gm: 'no personality without a personasoft' },
    Cyberpsychosis: { gm: 'glitches on Social tests' },
    'Dead Emotion': { gm: 'narrative' },
    'Dry Addict (Mild)': { gm: COMPOSURE },
    'Dry Addict (Moderate)': { gm: COMPOSURE },
    'Dry Addict (Severe)': { gm: COMPOSURE },
    'Dry Addict (Burnout)': { gm: COMPOSURE },
    'One of Them': { gm: 'Addiction tests −2 (rolled by the GM)' },
    'Phenotypic Variation - Cosmetic Alteration': { gm: PHENO },
    'Phenotypic Variation - Genewipe': { gm: PHENO },
    'Phenotypic Variation - Masque': { gm: PHENO },
    'Phenotypic Variation - Metaposeur': { gm: PHENO },
    'Phenotypic Variation - Print Removal': { gm: PHENO },
    'Phenotypic Variation - Reprint': { gm: PHENO },
    'Phenotypic Variation - Shuffle': { gm: PHENO },
    'Poor Self Control (Attention-Seeking)': { gm: COMPOSURE },
    'Poor Self Control (Sadistic)': { gm: COMPOSURE },
    'So Jacked Up': { gm: '« up » or « down » mood (REA and LOG ±1), switching takes 30 minutes' },
    'TLE-X': { gm: 'BOD + WIL (4) test against seizures under stress' },
    'Tough and Targeted': { gm: 'rivals attack' },
    // Cutting Aces
    'Favored (Common Target, Biased)': favored(2),
    'Favored (Specific Target, Biased)': favored(2),
    'Favored (Common Target, Outspoken)': favored(4),
    'Favored (Specific Target, Outspoken)': favored(4),
    'Favored (Common Target, Fanatic)': favored(6),
    'Favored (Specific Target, Fanatic)': favored(6),
    'One Born Every Minute': { effects: [{ type: 'allTests', value: -2, condition: 'q-resist-con' }] },
    'Alpha Junkie': { gm: 'Charisma test when someone else takes charge' },
    Cynic: { gm: 'changes other characters’ Social tests (−1)' },
    Disheveled: { gm: 'no Social bonus from clothing' },
    'Good Looking and Knows It': { gm: 'others remember the character, ignores 2 points of negative Social modifiers' },
    Groupthink: { gm: 'Social teamwork' },
    'Method Actor': { gm: '+1 per day of immersion on Impersonation, up to Willpower' },
    'Mnemonic Vault': { gm: 'memories locked away; +2 to resist interrogation' },
    'The Goat': { gm: 'NPC attitudes' },
    'Watch the Suit': { gm: 'clothes stay clean in a fight' },
    // Better Than Bad
    'Elemental Attunement': { gm: 'Elemental Body drain: 1 box per Combat Turn' },
    'Hair Trigger': { gm: 'jumping back into the Matrix (action economy)' },
    'Hard Luck': { gm: 'lifestyle costs one level higher' },
    'Instinctive Hack': { gm: 'one Matrix action before the first Initiative roll' },
    'Prototype Materials': { gm: 'one more Special Modifications rating' },
    "Shoot First, Don't Ask Questions": { gm: 'Initiative Score + Surprise hits, Quick Draw threshold −1' },
    // Hard Targets
    'Elemental Focus': { effects: [{ type: 'skill', target: 'spellcasting', value: 2, condition: 'q-element' }], partial: 'drain and secondary effects of the element' },
    Faceless: { effects: [{ type: 'skillCategory', target: 'social', value: -2, condition: 'q-face-uncovered' }] },
    'Barrens Rat': { gm: 'Concealability −1 on items hidden on the character' },
    'Code of Honor: Avenging Angel': { gm: 'only kills those who deserve it; Karma loss' },
    Poisoner: { gm: 'the toxins used get Power +1' },
    // The Complete Trog
    'Community Connection': { gm: 'Squatter lifestyle free, Low at half price' },
    'Delicate Fingers': { gm: 'no penalty for gear not adapted to trolls' },
    'Force of Chaos': { gm: 'half the bonus of tactics and group maneuvers' },
    'Human Lifespan': { gm: 'narrative' },
    'Trog Traitor': { gm: 'Notoriety +5 in ork and troll neighborhoods' },
    // Street Grimoire
    'Spirit Pariah': { effects: [{ type: 'skill', target: 'binding', value: -1 }], partial: 'reagents needed to summon and bind' },
    'Spirit Champion': { gm: 'the GM applies it (Street Grimoire p. 199)' },
    'Tattoo Magic': { gm: 'group bond by tattoo' },
    'The Twisted Way': { gm: 'toxic tradition' },
    // Bullets & Bandages
    'Gifted Healer': { gm: '+1 on one Care Under Fire test (optional rules)' },
    Illness: { gm: 'periodic BOD + BOD test, penalties while it flares' },
    Pregnant: { gm: 'trimester penalties' },
    // Dark Terrors
    'It Works If You Work It': { gm: '+2 against Essence Drain addiction' },
    'Metaviral Attunement': { gm: '+2 on spells or conjuring tied to the HMHVV strain' },
    'Soul Swallower': { gm: 'Essence Drain twice as fast' },
    // Data Trails, Howling Shadows, No Future, State of the Art ADL
    'Persnickety Renter': { gm: 'home devices limited to one type' },
    'Latent Dracomorphosis': { gm: 'later drake transformation' },
    'Candle in the Darkness': { gm: 'the GM applies it (No Future p. 177)' },
    'Arcology Tantrum': { gm: 'the GM applies it (State of the Art ADL p. 147)' },
    "People's SIN": { gm: SINNER },
    "People's SIN (Criminal)": { gm: SINNER },
    // Forbidden Arcana: magic mastery (p. 31-42) and blood crystals (p. 133-134)
    'Crystalline Grace': { effects: [{ type: 'skill', target: 'gymnastics', value: 2, condition: 'q-jumping' }], partial: 'runs twice as long before fatigue' },
    'Adept Healer': { gm: 'Empathic Healing: 3 boxes healed and 2 taken per net hit' },
    'Alchemical Bomb Maker': { gm: ALCHEMY },
    'Animal Familiar': { gm: 'a bonded animal' },
    'Apt Pupil': { gm: 'magical training times −25%' },
    'Arcane Bodyguard': { gm: 'spell defense dice doubled (others’ protection)' },
    'Arcane Improviser': { gm: 'spends Edge to cast an unlearned spell' },
    Archivist: { gm: 'research and training' },
    'Astral Bouncer': { gm: 'Assensing reveals more per net hits' },
    'Astral Infiltrator': { gm: 'lowers astral barriers' },
    'Blood Necromancer': { gm: 'revives the recently dead' },
    'Chakra Interrupter': { gm: 'lowers the target’s Magic' },
    Charlatan: { gm: 'hides magic from others’ perception' },
    'Chosen Follower': { gm: 'mentor spirit instruction' },
    'Close Combat Mage': { gm: 'Spell Shaping options' },
    'Crystalline Blade': { gm: 'a natural weapon: add it as a weapon' },
    'Crystalline Claws': { gm: 'claws (STR + 1)P, AP −1: add them as a weapon' },
    'Crystalline Diver': { gm: 'breathes underwater' },
    'Crystalline Shards': { gm: 'a thrown attack (STR + 3)P, AP +4: add it as a weapon' },
    'Dual-Natured Defender': { gm: 'stops astral perception' },
    'Durable Preparations': { gm: ALCHEMY },
    'Elemental Master': { gm: 'halves damage of the chosen element' },
    'Flesh Sculpter': { gm: 'wider Shapechange forms' },
    Healer: { gm: 'health spells: faster, smaller Essence penalty' },
    Illusionist: { gm: SPELL_SUSTAIN },
    'Items of Power': { gm: 'focus addiction threshold' },
    'Mage Hunter I': { gm: 'lowers Counterspelling against the character’s Combat spells' },
    'Mage Hunter II': { gm: 'lowers Counterspelling against the character’s Combat spells' },
    'Mage Hunter III': { gm: 'lowers Counterspelling against the character’s Combat spells' },
    'Missile Deflector': { gm: 'Counterstrike after a Missile Parry' },
    'Mystic Foreman': { gm: 'Shape [Material] spells' },
    'Mystic Pitcher': { gm: 'Fling spell range and called shots' },
    'Pacifist Adept': { gm: 'limits of attacks nearby' },
    'Potion Maker': { gm: ALCHEMY },
    'Practiced Alchemist': { gm: ALCHEMY },
    'Puppet Master': { gm: SPELL_SUSTAIN },
    'Reckless Spell Master': { gm: 'Reckless Spellcasting without extra drain, once a day per level' },
    'Renaissance Ritualist': { gm: 'ritual participants of other traditions' },
    'Revenant Adept': { gm: 'Regeneration four times a year' },
    'Shock Mage': { gm: 'Combat spells lower the target’s Initiative Score' },
    Skinwalker: { gm: '(Critter) Form range' },
    'Spectral Warden': { gm: 'binding: more optional powers' },
    'Spell Jammer': { gm: 'opposed test that penalizes others’ Spellcasting' },
    'Spirit Hunter I': { gm: 'spirits lose their powers for a while' },
    'Spirit Hunter II': { gm: 'spirits lose their powers for a while' },
    'Spirit Hunter III': { gm: 'spirits lose their powers for a while' },
    'Spiritual Lodge': { gm: 'a lodge by meditation' },
    'Spiritual Pilgrim': { gm: 'background count acclimation' },
    'Sprawl Tamer': { gm: 'critter training' },
    'Stalwart Ally': { gm: 'Edge and drain help with the ally spirit' },
    'Taboo Transformer': { gm: 'Shapechange on unwilling targets' },
    Vexcraft: { gm: 'Disenchanting rituals' },
    'Worship Leader': { gm: 'mundane ritual participants' },
  },
  gear: {
    // Medkit wireless bonus (SR5 pp. 208, 450): + Rating dice on First Aid and Medicine. Chummer already adds + Rating to the Mental
    // limit of both (the book says First Aid only: follow Chummer, docs/rules/healing.md).
    Medkit: { effects: MEDKIT_DICE('Rating') },
    'Medkit (Bullets & Bandages)': { effects: MEDKIT_DICE('Rating') },
    // Savior Medkit (CF p. 154): « acts as a Rating 6 medkit »: the medkit's limit and wireless dice at a fixed 6.
    'Savior Medkit': { effects: [{ type: 'limit', target: 'mental', value: 6, condition: 'skills-active-first-aid-medicine' }, ...MEDKIT_DICE(6)] },
    // Core rulebook (SR5 p. 447): Chummer has the limit bonus; wireless, the Rating is also added in dice (picking a mechanical lock).
    Autopicker: { effects: [{ type: 'skill', target: 'locksmith', value: 'Rating', condition: 'gear-autopicker', wireless: true }] },
  },
  cyberware: {
    // Core rulebook (SR5 p. 453): eye implants (stand-alone, or a cybereye enhancement)
    'Low-Light Vision': { effects: [LOW_LIGHT] },
    'Thermographic Vision': { effects: [THERMO] },
  },
};

/** Override of a catalog entry (file + English name), or null. */
export function effectOverride(file: string, name: string): EffectOverride | null {
  return EFFECT_OVERRIDES[file]?.[name] || null;
}
