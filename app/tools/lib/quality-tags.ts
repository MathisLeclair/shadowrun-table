// Quality tags (catalog qualities.json `stats.tags`): what a quality is about, for the creator's tag filter.
// Derived from the Chummer entry (requirements, bonus tags, skills) and the built effects, then corrected by hand
// (QUALITY_TAGS below). Every quality ends up with at least one tag; the build reports those without.
import { SKILL_BY_ID } from '../../shared/sr5.ts';
import type { Effect } from '../../shared/types.ts';

/** Tag ids, in display order (client/modules/chargen/quality-tags.ts gives their labels). */
export const QUALITY_TAG_IDS = [
  'social', 'combat', 'melee', 'ranged', 'martialArts', 'attributes', 'physical', 'skills', 'adept', 'magician', 'technomancer',
  'matrix', 'rigger', 'gear', 'cyberware', 'metahuman', 'health', 'background',
] as const;
export type QualityTag = (typeof QUALITY_TAG_IDS)[number];

type XmlNode = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const MELEE = new Set(['blades', 'clubs', 'unarmed_combat', 'exotic_melee_weapon']);
const RANGED = new Set(['archery', 'automatics', 'heavy_weapons', 'longarms', 'pistols', 'throwing_weapons', 'gunnery', 'exotic_ranged_weapon']);
const MATRIX = new Set(['computer', 'cybercombat', 'electronic_warfare', 'hacking', 'software']);
const HEALTH = new Set(['first_aid', 'medicine']);

const skillId = (s: string) => s.toLowerCase().replace(/\s*\(.*\)$/, '').replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');

/** Tags of an active skill (Chummer name or app id). */
function skillTags(name: string, add: (t: QualityTag) => void) {
  const id = skillId(name);
  if (MELEE.has(id) || /^exotic_melee/.test(id)) add('melee');
  if (RANGED.has(id) || /^exotic_ranged/.test(id)) add('ranged');
  if (MATRIX.has(id)) add('matrix');
  if (HEALTH.has(id)) add('health');
  const cat = SKILL_BY_ID[id]?.cat;
  if (cat === 'combat') add('combat');
  else if (cat === 'social') add('social');
  else if (cat === 'magic') add('magician');
  else if (cat === 'resonance') add('technomancer');
  else if (cat === 'vehicle') add('rigger');
  else if (cat === 'physical') add('physical');
}

const SKILL_CATEGORY_TAG: Record<string, QualityTag> = { physical: 'physical', combat: 'combat', social: 'social', magic: 'magician', magical: 'magician', resonance: 'technomancer', vehicle: 'rigger', vehicles: 'rigger' };
const SKILL_GROUP_TAG: Record<string, QualityTag[]> = {
  firearms: ['ranged', 'combat'], close_combat: ['melee', 'combat'], cracking: ['matrix'], electronics: ['matrix'],
  sorcery: ['magician'], conjuring: ['magician'], enchanting: ['magician'], tasking: ['technomancer'],
  acting: ['social'], influence: ['social'], biotech: ['health'], athletics: ['physical'], outdoors: ['physical'], stealth: ['physical'],
};

/** Chummer bonus tags → quality tag. */
const BONUS_TAG: Record<string, QualityTag> = {
  attribute: 'attributes', specificattribute: 'attributes', replaceattribute: 'attributes', replaceattributes: 'attributes',
  selectattribute: 'attributes', selectattributes: 'attributes', enableattribute: 'attributes', excludeattribute: 'attributes',
  cyberwareessmultiplier: 'cyberware', biowareessmultiplier: 'cyberware', cyberwaretotalessmultiplier: 'cyberware',
  disablecyberwaregrade: 'cyberware', disablebiowaregrade: 'cyberware', disablebioware: 'cyberware', prototypetranshuman: 'cyberware',
  cyberseeker: 'cyberware', addware: 'cyberware', addlimb: 'cyberware', limbslot: 'cyberware', cyberadeptdaemon: 'cyberware',
  addgear: 'gear', restrictedgear: 'gear', availability: 'gear', blackmarketdiscount: 'gear', specialmodificationlimit: 'gear',
  livingpersona: 'technomancer', addecho: 'technomancer', fadingvalue: 'technomancer', fadingresist: 'technomancer',
  selectsprite: 'technomancer', allowspritefettering: 'technomancer', selectparagon: 'technomancer',
  adeptpowerpoints: 'adept',
  addmetamagic: 'magician', addspirit: 'magician', addspell: 'magician', allowspellcategory: 'magician', allowspellrange: 'magician',
  limitspellcategory: 'magician', limitspiritcategory: 'magician', spellcategorydamage: 'magician', spellcategorydrain: 'magician',
  spelldescriptordamage: 'magician', spelldescriptordrain: 'magician', spelldicepool: 'magician', drainvalue: 'magician',
  selectmentorspirit: 'magician', freespells: 'magician', newspellkarmacost: 'magician', magicianswaydiscount: 'magician',
  blockspelldescriptor: 'magician', spirit: 'magician', astralreputation: 'magician',
  dataprocessing: 'matrix', firewall: 'matrix', sleaze: 'matrix', selectinherentaiprogram: 'matrix', overclocker: 'matrix',
  addcontact: 'background', contactkarma: 'background', contactkarmaminimum: 'background', selectcontact: 'background',
  lifestylecost: 'background', fame: 'background', publicawareness: 'background', trustfund: 'background', mademan: 'background',
  friendsinhighplaces: 'background', erased: 'background', dealerconnection: 'background', streetcredmultiplier: 'background',
  forcedloyalty: 'background', excon: 'background', nuyenamt: 'background',
  toxincontactresist: 'health', toxiningestionresist: 'health', toxininhalationresist: 'health', toxininjectionresist: 'health',
  pathogencontactresist: 'health', pathogeningestionresist: 'health', pathogeninhalationresist: 'health', pathogeninjectionresist: 'health',
  physiologicaladdictionfirsttime: 'health', physiologicaladdictionalreadyaddicted: 'health',
  psychologicaladdictionfirsttime: 'health', psychologicaladdictionalreadyaddicted: 'health', fatigueresist: 'health',
  physicalcmrecovery: 'health', stuncmrecovery: 'health', addesstophysicalcmrecovery: 'health', addesstostuncmrecovery: 'health',
  martialart: 'martialArts',
  unarmeddv: 'melee', unarmeddvphysical: 'melee', reach: 'melee',
  weaponskillaccuracy: 'combat', weaponcategorydv: 'combat', armor: 'combat', damageresistance: 'combat', dodge: 'combat',
  defensetest: 'combat', initiative: 'combat', initiativepass: 'combat', surprise: 'combat', ambidextrous: 'combat',
  sociallimit: 'social', judgeintentionsoffense: 'social', judgeintentionsdefense: 'social',
  activeskillkarmacost: 'skills', knowledgeskillkarmacost: 'skills', knowledgeskillkarmacostmin: 'skills', knowledgeskillpoints: 'skills',
  skillcategorykarmacost: 'skills', skillcategorykarmacostmultiplier: 'skills', skillcategorypointcostmultiplier: 'skills',
  skillcategoryspecializationkarmacostmultiplier: 'skills', skillgroupcategorykarmacostmultiplier: 'skills', addskillspecializationoption: 'skills',
  nativelanguagelimit: 'skills', selectexpertise: 'skills', runmultiplier: 'physical', walkmultiplier: 'physical', sprintbonus: 'physical',
  critterpowers: 'metahuman', metageniclimit: 'metahuman', movementreplace: 'metahuman',
};

const ADEPT_Q = /^(adept|mystic adept)$/i;
const MAGICIAN_Q = /^(magician|mystic adept|aspected magician|enchanter|explorer|apprentice|aware|aspected magician .*)$/i;
const TECHNO_Q = /^technomancer$/i;

/** All element names and the text of `quality` elements under a node. */
function walk(n: XmlNode, visit: (tag: string, v: XmlNode) => void) {
  if (!n || typeof n !== 'object') return;
  for (const [k, v] of Object.entries(n)) {
    if (k.startsWith('@') || k === '#text') continue;
    for (const x of Array.isArray(v) ? v : [v]) {
      visit(k, x);
      walk(x, visit);
    }
  }
}
const text = (v: XmlNode): string => (v === undefined || v === null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v)).trim();

/** Effects → tags (hand-written ones included). */
function effectTags(effects: Effect[] | undefined, add: (t: QualityTag) => void) {
  for (const e of effects || []) {
    const x = e as { type?: string; target?: string; condition?: string };
    const target = String(x.target || '');
    if (x.type === 'skill' && target && !target.startsWith('$')) skillTags(target, add);
    else if (x.type === 'skillCategory' && SKILL_CATEGORY_TAG[target]) add(SKILL_CATEGORY_TAG[target]);
    else if (x.type === 'skillGroup' && SKILL_GROUP_TAG[target]) SKILL_GROUP_TAG[target].forEach(add);
    else if (x.type === 'matrixAction') add('matrix');
    else if (x.type === 'attribute') add('attributes');
    else if (x.type === 'stat' && /^(defense|soak|initiative|initiativeDice|armor|meleeDefense|rangedDefense)$/.test(target)) add('combat');
    else if (x.type === 'stat' && /^(toxinResist|pathogenResist|fatigueResist|addiction)/.test(target)) add('health');
    else if (x.type === 'stat' && /^(judgeIntentions|composure)$/.test(target)) add(target === 'composure' ? 'health' : 'social');
    else if (x.type === 'stat' && /^(drainResist)$/.test(target)) add('magician');
    else if (x.type === 'stat' && /^(fadingResist|biofeedback)$/.test(target)) add(target === 'fadingResist' ? 'technomancer' : 'matrix');
    else if (x.type === 'limit' && target === 'social') add('social');
  }
}

/**
 * Hand corrections, by English name: `add` tags, `remove` tags, or `only` (replaces everything derived).
 * Keys are exact quality names; a name that matches no quality is reported by the build.
 */
export const QUALITY_TAGS: Record<string, { add?: QualityTag[]; remove?: QualityTag[]; only?: QualityTag[] }> = {
  // Core rulebook
  Adept: { remove: ['magician'] },
  Technomancer: { only: ['attributes', 'technomancer'] },
  'Astral Beacon': { remove: ['metahuman'] },
  'Astral Chameleon': { remove: ['metahuman'] },
  'Focused Concentration': { remove: ['adept'] },
  'Spirit Affinity': { remove: ['adept'] },
  'Spirit Bane': { remove: ['adept'] },
  'Elf Poser': { add: ['social'] },
  'Ork Poser': { add: ['social'] },
  'Bad Rep': { add: ['social'] },
  'Human-Looking': { add: ['social'] },
  'Indomitable (Mental)': { only: ['attributes'] },
  'Indomitable (Physical)': { only: ['attributes'] },
  'Indomitable (Social)': { only: ['social', 'attributes'] },
  'Will to Live': { only: ['combat', 'health'] },
  'Unsteady Hands': { add: ['physical'] },
  'Simsense Vertigo': { add: ['matrix', 'rigger'] },
  Scorched: { add: ['health'] },
  Gremlins: { add: ['gear'] },
  'Quick Healer': { remove: ['magician'] },
  // Run Faster
  'Adrenaline Surge': { only: ['combat'] }, // « Surge » is not SURGE
  Paraplegic: { only: ['physical', 'health'] },
  'Water Sprite': { remove: ['technomancer'] },
  'Vehicle Empathy': { remove: ['social'] },
  Beak: { remove: ['health', 'background'] },
  'Raptor Beak': { only: ['combat', 'melee', 'metahuman'] },
  'Natural Weapon: Bite (Naga)': { only: ['combat', 'melee', 'metahuman'] },
  'Natural Weapon: Kick (Centaur)': { only: ['combat', 'melee', 'metahuman'] },
  Fangs: { add: ['melee'] },
  'Goring Horns': { add: ['melee'] },
  'Functional Tail (Thagomizer)': { add: ['melee'] },
  'Corrosive Spit': { add: ['ranged'] },
  'Poor Link': { add: ['magician'] },
  'Rank (Military or Law Enforcement) I': { add: ['social'] },
  'Rank (Military or Law Enforcement) II': { add: ['social'] },
  'Rank (Military or Law Enforcement) III': { add: ['social'] },
  'Rank (Neither Military nor Law Enforcement) I': { add: ['social'] },
  'Rank (Neither Military nor Law Enforcement) II': { add: ['social'] },
  'Rank (Neither Military nor Law Enforcement) III': { add: ['social'] },
  'Digital Doppelganger': { add: ['matrix'] },
  'Solid Rep': { add: ['social'] },
  'Legendary Rep': { add: ['social'] },
  Infirm: { add: ['health'] },
  'Cyclopean Eye': { remove: ['rigger'] },
  'Dimmer Bulb': { only: ['attributes', 'skills'] },
  'Computer Illiterate': { remove: ['matrix'], add: ['gear'] },
  // Better Than Bad, Run & Gun
  Quadriplegic: { only: ['attributes', 'physical', 'health'] },
  'Hair Trigger': { only: ['matrix'] },
  Earther: { only: ['physical', 'background'] },
  Spacer: { only: ['physical', 'background'] },
  // Data Trails, Kill Code
  'Code of Honor: Like a Boss': { remove: ['technomancer'] },
  'Code of Honor: Black Hat': { remove: ['technomancer'] },
  'Fractal Punch': { only: ['matrix', 'technomancer'] },
  'Escaped Custody': { only: ['technomancer', 'background'] },
  'On the Wagon': { add: ['matrix'] },
  'Lone Wolf': { add: ['matrix'] },
  'Team Player': { add: ['matrix'] },
  'Hold the Door': { add: ['matrix'] },
  'Echo Chamber': { add: ['matrix'] },
  'Matrix Troll': { remove: ['metahuman'] },
  'Impenetrable Logic': { add: ['matrix'] },
  'Sloppy Code': { only: ['matrix'] },
  'Electronic Witness': { add: ['matrix'] },
  // Forbidden Arcana, Street Grimoire, Dark Terrors, The Complete Trog
  Explorer: { add: ['magician'] },
  'Crystalline Grace': { add: ['physical'] },
  'Spirit Pariah': { remove: ['background'] },
  'It Works If You Work It': { add: ['health', 'metahuman'] },
  'Delicate Fingers': { add: ['gear'] },
  'Trog Networker': { only: ['social', 'metahuman', 'background'] },
  // Rigger 5.0
  'Accident Prone': { add: ['physical'] },
};

/** Words in a name (whole words, any case; `*` = any ending) for the many qualities Chummer gives no usable data. Applied before QUALITY_TAGS. */
const words = (list: string): RegExp => new RegExp(`\\b(?:${list.split('|').map((w) => w.trim().replace(/[.$?()]/g, '\\$&').replace(/\*$/, '\\w*')).join('|')})\\b`, 'i');
const NAME_RULES: Array<[RegExp, QualityTag[]]> = [
  [words('SINner|SIN|Code of Honor|Dependent|Records on File|Signature|Low Profile|Blackmail*|Hunted|Celebrity|Friends in High Places|Made Man|Trust Fund|Vendetta|Debt|Wanted|Bounty|Erased|Contact*|Connect*|Friend*|Family|Lifestyle|Corporat*|Corp|Gang|Reputation|Fame|Famous|Notori*|Street Cred|Loyal*|Loyalist|Membership|Patron|Pariah|Prejudiced|Favored|Heritage|Home Ground|Community|Day Job|Born Rich|Disgraced|Regret|Creature of Comfort|Hung Out to Dry|Deprogramming|Arcology Tantrum|This Is Your Last Chance|Rank|Rep|Digital Doppelganger|Electronic Witness|Hobo with a Shotgun|Brand Loyalty|Bad Luck|Hard Luck|Tough and Targeted'), ['background']],
  [words('Addict*|Addiction|Allerg*|Phobia|Paranoia|Insomnia|Illness|Pregnant|Sensitive System|Immune|Immunity|Asthma*|Ailment|Disease|Toxin*|Bi-Polar|Bipolar|Depression|PTSD|Flashback*|Nightmare*|Hallucinat*|Psych*|Self Control|Amnesia|Combat Paralysis|Blind|Deaf|Albinism|Reduced Sense|Night Blindness|Sensory Overload|Oblivious|Motion Sickness|Vertigo|Radiation|Rad-Tolerant|Borrowed Time|Carrier|Healer|Uncanny Healer|Will to Live|Indomitable|Lightweight|Chaser|Frostbite|Blighted|Emotion|Emotional Attachment|Driven|Loss of Confidence|Unsteady Hands|TLE-X|Blank Slate|So Jacked Up|AIPS|Aged|One of Them|Big Regret|Simsense Vertigo|Revels in Murder|Dead Emotion|Pie Iesu|Soul Swallower'), ['health']],
  [/\b(?:Matrix|Hacker|Hacking|Hack|Data|Datahaven|Codeblock|Codeslinger|Deck|Decker|Avatar|Persona|Wired|Spam|Online|Signal|Faraday|Firewall|Rootkit|Heuristics?|Spike|Config|Profiler|Ninja Vanish|Fade to Black|Rabbit Hole|Auctioneer|Lazy Fingers|Silence is Golden|Buddy System|Discombobulated|Well, Actually|Go Big or Go Home|Latest and Greatest)\b|\b(?:AR|VR|IC|GOD|AVRse)\b/, ['matrix']],
  [words('Dissonan*|Resonance|Resonant|Reverberant|Sprite*|Echo|Submerg*|Technomancer|Otaku|Paragon'), ['technomancer']],
  [words('Spirit*|Spell*|Mage|Magic*|Magician|Astral|Mentor|Ritual*|Alchem*|Drain|Totem|Focus|Foci|Tradition|Lodge|Initiat*|Mana|Counterspell*|Sorcer*|Conjur*|Enchant*|Vexcraft|Shaman*|Hermetic|Arcane|Mystic|Ley|Background Count|Familiar|Aware|Crystal|Crystalline|Blood|Necromancer|Metaviral|Insect|Pie Iesu|Candle in the Darkness|Elemental'), ['magician']],
  [words('Adept|Qi|Ki|Power Point*|Way of the'), ['adept']],
  [words('Driver|Rigger|Pilot|Vehicle*|Drone*|Gearhead|Jumped|Road|Wheel*|Car|Speed Demon|Rider|Grease Monkey|Golden Screwdriver'), ['rigger']],
  [words('Martial|Dojo|Black Belt|Technique|Fighting Style'), ['martialArts']],
  [words('Sharpshooter|Shooter|Gun*|Sniper|Marksman|Trigger|Shoot|Quick Draw|Ammo|Recoil|Hawk Eye|Strive For Perfection'), ['ranged', 'combat']],
  [words('Brawl*|Melee|Blade*|Fist*|Punch|Knife|Sword|Close Combat|Bruiser|Barehanded|Claws'), ['melee', 'combat']],
  [words('Cyber*|Bioware|Chrome|Implant*|Augment*|Essence|Biocompatib*|Ware|Transhuman|Cyborg|Genetic|Gene*|Genewipe|Phenotypic|Biosculpt*|Redliner'), ['cyberware']],
  [words('Elf|Elven|Dwarf|Dwarven|Ork|Orc|Troll|Trog|Human|Metatype|Metavariant|Changeling|SURGE|Infected|Dracomorphosis|Drake|Shapeshifter|Sapient|Metagenic|Night Vision|Low-Light|Thermographic|Dermal|Gills|Tusks|Horns|Tail|Fur|Scales|Neoteny|Goblin|Racial|Chimera|Lifespan|Delicate Fingers|Free Insect Spirit|Spacer|Earther'), ['metahuman']],
  [words('Charisma*|Social|Face|Faceless|Speak*|Linguist|Liar|Bland*|Looks|Good Looking|Uncouth|Uneducated|Cynic|Antipathy|Etiquette|Negotiat*|Con|Leader|Diplomat*|Animal Empathy|Empath*|Intimidat*|Groveler|Disheveled|Distinctive Style|Born Every Minute|Alpha|Groupthink|Method Actor|The Goat|Watch the Suit|Bilingual|Chatty|Rabble Rouser|Innocuous|Better to be Feared|Did You Just Call Me Dumb|Feared|Closer|Alibi|Debater|Honest|Omega|Quasimodo|Ugly|Stay Out of My Way|Information Auctioneer|Matrix Troll'), ['social']],
  [words('Toughness|Tough|Pain|Guts|Combat|Battle*|Soldier|Warrior|Hardened|Big Baby|Ambidextrous|Agile Defender|Defender|Dodge|Initiative|Reflex*|Surprise|Bodyguard|Too Pretty to Hit|Daredevil|Leeeeeeeroy Jenkins|Revels in Murder|Deus Vult|Right or Wrong|No Man Left Behind|Every Man For Himself|Shoot First|Out For Myself|Prank Warrior|Pain is Gain|Venom|Spit|Fangs|Goring Horns|Thagomizer|Natural Weapon|Pacifist|Force of Chaos|Poisoner'), ['combat']],
  [words('Gear|Equipment|Tinker*|Tool*|Mechanic*|Prototype|Special Modifications|Jury*|Armorer|Weapon*|Gadget*|Inventor|Renter|Latest and Greatest|Watch the Suit|Barrens Rat'), ['gear']],
  [words('Analytical Mind|Photographic Memory|Aptitude|Jack of All Trades|Sensei|Trog Historian|Trog Artisan|Common Sense|Speed Reading|Education|School of Hard Knocks|Incompetent|Illiterate|Uneducated|Bilingual|Linguist|Inspired|Memory Palace|Mnemonic Vault|Profiler|Gifted Healer'), ['skills']],
  [words('Natural Athlete|Catlike|Double Jointed|Perfect Time|Sense of Direction|Outdoorsman|City Slicker|Observant|Location Attunement|Hawk Eye|Black Forest Native|Barrens Rat|Indomitable|Will to Live|Blind|Deaf|Reduced Sense|Night Blindness|Oblivious|Motion Sickness'), ['physical']],
];

/** Tags of one quality. */
export function qualityTags(name: string, q: XmlNode, effects: Effect[] | undefined): QualityTag[] {
  const tags = new Set<QualityTag>();
  const add = (t: QualityTag) => tags.add(t);
  walk(q.required, (tag, v) => {
    if (tag === 'quality') {
      const n = text(v);
      if (ADEPT_Q.test(n)) add('adept');
      if (MAGICIAN_Q.test(n)) add('magician');
      if (TECHNO_Q.test(n)) add('technomancer');
    } else if (tag === 'magenabled') add('magician');
    else if (tag === 'resenabled' || tag === 'submersiongrade') add('technomancer');
    else if (tag === 'metatype' || tag === 'metatypecategory' || tag === 'critterpower') add(text(v) === 'A.I.' ? 'matrix' : 'metahuman');
    else if (tag === 'martialtechnique') add('martialArts');
    else if (tag === 'power') add('adept');
    else if (tag === 'spell' || tag === 'spellcategory' || tag === 'tradition' || tag === 'metamagic' || tag === 'initiategrade') add('magician');
    else if (tag === 'skill' && v && typeof v === 'object') skillTags(text(v.name), add);
  });
  walk(q.bonus, (tag, v) => {
    if (BONUS_TAG[tag]) add(BONUS_TAG[tag]);
    else if (tag === 'specificskill' || tag === 'selectskill' || tag === 'skillattribute') skillTags(text(v?.name), add);
    else if (tag === 'skillcategory' || tag === 'blockskillcategorydefaulting') {
      const t = SKILL_CATEGORY_TAG[text(v?.name ?? v).toLowerCase().replace(/ active$/, '')];
      if (t) add(t);
    } else if (tag === 'skillgroup' || tag === 'skillgroupdisable') {
      for (const t of SKILL_GROUP_TAG[skillId(text(v?.name ?? v))] || []) add(t);
    }
  });
  effectTags(effects, add);
  if (q.metagenic !== undefined) add('metahuman');
  if (/^Infected /.test(name)) add('metahuman');
  if (tags.has('melee') || tags.has('ranged') || tags.has('martialArts')) add('combat');
  for (const [re, ts] of NAME_RULES) if (re.test(name)) ts.forEach(add);
  const fix = QUALITY_TAGS[name];
  let out = fix?.only ? [...fix.only] : [...tags];
  if (fix?.add) out.push(...fix.add);
  if (fix?.remove) out = out.filter((t) => !fix.remove!.includes(t));
  return QUALITY_TAG_IDS.filter((t) => out.includes(t));
}
