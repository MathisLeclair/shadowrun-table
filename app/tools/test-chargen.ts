// Character creation test: node tools/test-chargen.ts  (pure rules + isolated server on port 3711 or SR_TEST_PORT, exit code != 0 on failure)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as rules from '../client/modules/shop/rules.ts';
import {
  compute, buildActor, normalizeDraft, emptyDraft, magicOptions, karmaSteps, attrLimits,
  METATYPE_PRIORITY, ATTRIBUTE_POINTS, SKILL_POINTS, RESOURCES, MAGIC_TABLE,
  issueText, priorityText, magicOptionText, draftHeadline, COLUMNS, LETTERS, STEPS, MAGIC_TYPES, COLUMN_LABELS,
  KNOWLEDGE_TYPES, TRADITIONS, ASPECTS, METATYPE_TRAITS, FORM_TARGETS,
} from '../shared/chargen.ts';
import type { ChargenActor, ChargenCtx } from '../shared/chargen.ts';
import { METAVARIANTS } from '../shared/metavariants.ts';
import { TIERS, ARCHETYPES, GRUNT_RULES } from '../shared/npcgen.ts';
import { interpolate, stripContext } from '../client/i18n/format.ts';
import type { TParams } from '../client/i18n/format.ts';
import type { ActionResponse, CatalogFile, CatalogItem, DraftData } from '../shared/types.ts';
import { derive, skillPool } from '../shared/sr5.ts';
import { startServer, login, client, settle } from './test-client.ts';
import { QUALITY_TAG_LABELS, QUALITY_BOOKS, hasAllTags } from '../client/modules/chargen/quality-tags.ts';
import { QUALITY_TAG_IDS } from './lib/quality-tags.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SR_TEST_PORT) || 3711;

let failures = 0;
let passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗', msg);
  }
}
async function rejects(promise: Promise<unknown>, re: RegExp, msg: string) {
  try {
    await promise;
    ok(false, `${msg} (should have failed)`);
  } catch (e) {
    ok(re.test((e as Error).message), `${msg} — got: ${(e as Error).message}`);
  }
}
// Deep copy as any: tests mutate the copies into broken / partial draft shapes.
const clone = (v: unknown) => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------------------
// Catalog context (same shape the server builds)
// ---------------------------------------------------------------------------
const INDEX = new Map<string, { item: CatalogItem; file: CatalogFile }>();
for (const f of ['weapons', 'armor', 'gear', 'cyberware', 'bioware', 'vehicles', 'programs', 'lifestyles', 'qualities', 'spells', 'powers', 'martialarts', 'accessories', 'armormods', 'vehiclemods'] as const) {
  for (const it of JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog', `${f}.json`), 'utf8'))) INDEX.set(it.id, { item: it, file: f });
}
const id = (file: string, name: string) => {
  for (const e of INDEX.values()) if (e.file === file && e.item.name === name) return e.item.id;
  throw new Error(`catalog item not found: ${file}/${name}`);
};
const ctx: ChargenCtx = { lookup: (x: string) => INDEX.get(x) || null, rules, settings: {} };
const errorsOf = (d: unknown) => compute(d, ctx).errors.map((e) => e.text);
const hasError = (d: unknown, re: RegExp) => errorsOf(d).some((t) => re.test(t));

// A legal street samurai: Ork, Metatype C / Attributes A / Magic E / Skills B / Resources D.
const legal = {
  concept: { name: 'Marc Delorme', alias: 'Rouille', concept: 'Samouraï des rues', background: 'Ancien ganger.' },
  priorities: { metatype: 'C', attributes: 'A', magic: 'E', skills: 'B', resources: 'D' },
  metatype: 'Ork',
  attributes: { BOD: 3, AGI: 5, REA: 4, STR: 2, WIL: 2, LOG: 2, INT: 4, CHA: 2, EDG: 0 },
  skills: [
    { id: 'automatics', points: 6 }, { id: 'pistols', points: 5, spec: 'Semi-automatiques' }, { id: 'perception', points: 4 },
    { id: 'sneaking', points: 4 }, { id: 'unarmed_combat', points: 4 }, { id: 'blades', points: 4 }, { id: 'running', points: 3 },
    { id: 'intimidation', points: 3 }, { id: 'first_aid', points: 2 },
  ],
  groups: [{ id: 'influence', points: 2 }, { id: 'electronics', points: 3 }],
  knowledge: [
    { name: 'Français', native: true }, { name: 'Gangs de Seattle', type: 'street', points: 4 },
    { name: 'Armes', type: 'professional', points: 4 }, { name: 'Anglais', type: 'language', points: 4 },
  ],
  qualities: [{ catalogId: id('qualities', 'Toughness') }, { catalogId: id('qualities', 'Distinctive Style') }],
  gear: [
    { ref: id('weapons', 'Ares Predator V'), file: 'weapons', qty: 1 },
    { ref: id('armor', 'Armor Jacket'), file: 'armor', qty: 1 },
    { ref: id('cyberware', 'Wired Reflexes'), file: 'cyberware', qty: 1, rating: 1, grade: 'standard' },
    { ref: id('gear', 'Ammo: Regular Ammo'), file: 'gear', qty: 2 },
  ],
  lifestyle: { catalogId: id('lifestyles', 'Low'), months: 1 },
  contacts: [{ name: 'Perrine Cabana', connection: 4, loyalty: 2 }, { name: 'Doc Hutch', connection: 2, loyalty: 2 }],
  rollStartingNuyen: true,
};

// A legal adept (Elf, Magic B adept) to exercise powers / free skill.
const adept = {
  concept: { alias: 'Lame', concept: 'Adepte au sabre' },
  priorities: { metatype: 'D', attributes: 'B', magic: 'A', skills: 'C', resources: 'E' },
  metatype: 'Elfe',
  magic: { type: 'magician', tradition: 'Hermétique', freeSkills: ['spellcasting', 'summoning'] },
  attributes: { BOD: 2, AGI: 3, REA: 3, STR: 1, WIL: 4, LOG: 4, INT: 2, CHA: 1, EDG: 0, MAG: 0 },
  skills: [{ id: 'counterspelling', points: 4 }, { id: 'perception', points: 3 }, { id: 'pistols', points: 3 }, { id: 'assensing', points: 4 }, { id: 'arcana', points: 3 }, { id: 'sneaking', points: 3 }, { id: 'etiquette', points: 3 }, { id: 'spellcasting', points: 1 }, { id: 'banishing', points: 4 }],
  knowledge: [{ name: 'Sperethiel', native: true }, { name: 'Théorie magique', type: 'academic', points: 4 }],
  spells: ['Stunbolt', 'Manabolt', 'Armor', 'Heal', 'Detect Enemies', 'Physical Barrier', 'Invisibility', 'Levitate', 'Fireball', 'Increase Reflexes'].map((n) => ({ catalogId: id('spells', n) })),
  gear: [{ ref: id('weapons', 'Ares Light Fire 70'), file: 'weapons', qty: 1 }, { ref: id('armor', 'Armor Clothing'), file: 'armor', qty: 1 }],
  lifestyle: { catalogId: id('lifestyles', 'Squatter'), months: 1 },
  contacts: [{ name: 'Mentor', connection: 2, loyalty: 3 }],
};

// ---------------------------------------------------------------------------
// i18n: French dictionaries (glossary first, like the browser) + the legacy key map, and a strict French t() that marks
// missing keys. English is the source text: enT renders a key without any dictionary.
// ---------------------------------------------------------------------------
const DICT_DIR = path.join(ROOT, 'client', 'i18n', 'fr');
const FR: Record<string, string> = {};
for (const f of fs.readdirSync(DICT_DIR).filter((x) => x.endsWith('.json')).sort((a, b) => (a === 'glossary.json' ? -1 : b === 'glossary.json' ? 1 : a.localeCompare(b)))) {
  Object.assign(FR, JSON.parse(fs.readFileSync(path.join(DICT_DIR, f), 'utf8')));
}
const LEGACY: Record<string, string> = JSON.parse(fs.readFileSync(path.join(ROOT, 'client', 'i18n', 'legacy-fr-keys.json'), 'utf8'));
/** Has a French entry (an old French key counts through the legacy map). */
const hasFr = (key: string): boolean => !!FR[LEGACY[key] || key];
const frT = (key: string, params?: TParams | null): string => (hasFr(key) ? interpolate(FR[LEGACY[key] || key], params, frT) : `⟦${stripContext(key)}⟧`);
const enT = (key: string, params?: TParams | null): string => interpolate(stripContext(LEGACY[key] || key), params, enT);
const frI18n = { t: frT, lang: 'fr', fmtNumber: (n: number) => Number(n).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ') };
const enI18n = { t: enT, lang: 'en', fmtNumber: (n: number) => Number(n).toLocaleString('en-US') };
/** Every key of a message, nested params included. */
// Any message shape (issue, log / history i18n, raw action response), walked loosely.
function msgKeys(m: any, out: string[] = []): string[] {
  if (!m || typeof m !== 'object') return out;
  const k = m.t || m.key || m.errorKey;
  if (typeof k === 'string') out.push(k);
  for (const v of Object.values(m.params || {})) (Array.isArray(v) ? v : [v]).forEach((x) => msgKeys(x, out));
  return out;
}

function i18nTests() {
  console.log('• i18n');
  const vocab = [
    ...STEPS.map((s) => s.label), ...Object.values(COLUMN_LABELS), ...Object.values(MAGIC_TYPES).flatMap((m) => [m.label, m.short, m.quality].filter(Boolean)),
    ...Object.values(KNOWLEDGE_TYPES), ...TRADITIONS, ...Object.values(ASPECTS), ...Object.values(METATYPE_TRAITS).flat(), ...FORM_TARGETS,
    ...TIERS.flatMap((x) => [x.label, x.text]), ...ARCHETYPES.flatMap((a) => [a.label, a.blurb]), GRUNT_RULES,
  ];
  const missVocab = [...new Set(vocab.filter((k) => !hasFr(k as string)))];
  ok(!missVocab.length, `creation / generator vocabulary has French (missing: ${missVocab.join(' | ')})`);

  // Validation issues of many broken drafts: every key (and nested key) has a French entry.
  const broken: unknown[] = [];
  const b1 = clone(legal);
  b1.concept = {};
  b1.priorities = { metatype: 'A', attributes: 'A', magic: '', skills: 'B', resources: 'E' };
  b1.metatype = 'Troll';
  b1.attributes = { BOD: 9, AGI: 9, REA: 9, STR: 9, WIL: 9, LOG: 9, INT: 9, CHA: 9, EDG: 9, MAG: 2 };
  b1.skills.push({ id: 'spellcasting', points: 3 }, { id: 'pistols', points: 9, spec: 'x' }, { id: 'hacking', points: 1 });
  b1.groups = [{ id: 'sorcery', points: 9 }, { id: 'firearms', points: 2 }];
  b1.knowledge = [{ name: '', points: 9 }, { name: 'A', native: true }, { name: 'B', native: true }, { name: 'C', points: 0 }];
  b1.contacts = [{ name: '', connection: 3, loyalty: 3 }];
  b1.gear.push({ ref: 'nope', file: 'gear', name: 'Truc' }, { ref: 'nope2', file: 'gear' });
  b1.gear.push({ ref: id('cyberware', 'Wired Reflexes'), file: 'cyberware', qty: 1, rating: 3, grade: 'delta' });
  b1.qualities.push({ catalogId: id('qualities', 'Toughness') }, { catalogId: id('qualities', 'Magician') }, { catalogId: 'nope' }, { catalogId: id('qualities', 'Aptitude') }, { catalogId: id('qualities', 'Exceptional Attribute') });
  b1.spells = [{ catalogId: id('spells', 'Stunbolt') }, { catalogId: 'zz', name: 'Bidon' }];
  b1.powers = [{ catalogId: id('powers', 'Improved Reflexes'), level: 9 }, { catalogId: 'zz' }];
  b1.complexForms = [{ formId: 'cleaner' }, { formId: 'cleaner' }];
  b1.lifestyle = null;
  b1.karmaToNuyen = 12;
  broken.push(b1);
  const b2 = clone(adept);
  b2.magic = { type: 'aspected', aspect: 'conjuring', freeGroup: 'sorcery', ppKarma: 3 };
  b2.priorities.magic = 'B';
  b2.lifestyle = { catalogId: 'zz', months: 1 };
  b2.gear = [{ ref: id('cyberware', 'Wired Reflexes'), file: 'cyberware', qty: 1, rating: 3, grade: 'standard' }, { ref: id('cyberware', 'Cybereyes Basic System'), file: 'cyberware', qty: 6, rating: 4 }];
  broken.push(b2);
  const b3 = clone(adept);
  b3.magic = { type: 'technomancer', freeSkills: ['compiling', 'pistols'] };
  b3.complexForms = Array.from({ length: 9 }, (_, i) => ({ formId: ['cleaner', 'editor', 'puppeteer', 'stitches', 'tattletale', 'static_bomb', 'static_veil', 'pulse_storm', 'resonance_spike'][i] }));
  b3.attributes.RES = 2;
  broken.push(b3, clone(legal), clone(adept), emptyDraft());
  const keys: string[] = [];
  let count = 0;
  const rendered: string[] = [];
  const renderedFr: string[] = [];
  for (const d of broken) {
    const r = compute(d, ctx);
    for (const i of [...r.errors, ...r.warnings]) {
      count++;
      ok(typeof i.key === 'string' && i.text === issueText(i), `issue has a key and its source text: ${i.text}`);
      keys.push(...msgKeys(i));
      rendered.push(issueText(i, enI18n));
      renderedFr.push(issueText(i, frI18n));
    }
  }
  const miss = [...new Set(keys.filter((k) => !hasFr(k)))];
  ok(count > 40 && !miss.length, `validation messages translated (${count} issues, missing: ${miss.join(' | ')})`);
  const leftovers = renderedFr.filter((s) => /⟦/.test(s));
  ok(!leftovers.length, `French issues fully rendered (${leftovers.slice(0, 3).join(' / ')})`);
  ok(rendered.includes('Priority “Magic / Resonance” not assigned.'), 'nested column label in English');
  ok(renderedFr.includes('Priorité « Magie / Résonance » non attribuée.'), `nested column label translated (${renderedFr.filter((x) => /Magie/.test(x)).slice(0, 2).join(' / ')})`);
  const budget = compute({ ...clone(legal), priorities: { ...legal.priorities, resources: 'E' } }, ctx).errors.find((e) => e.key === 'Budget exceeded by {nuyen}¥.');
  ok(budget && /^Budget exceeded by \d{1,3}(,\d{3})*¥\.$/.test(issueText(budget, enI18n)) && /^Budget dépassé de \d{1,3}( \d{3})*¥\.$/.test(issueText(budget, frI18n)), `nuyen amounts formatted per language (${budget && issueText(budget, enI18n)} / ${budget && issueText(budget, frI18n)})`);
  const skillIssue = compute({ ...clone(legal), skills: [{ id: 'pistols', points: 9 }] }, ctx).errors.find((e) => e.params?.skill);
  ok(skillIssue && issueText(skillIssue, enI18n).startsWith('Pistols 9') && issueText(skillIssue, frI18n).startsWith('Pistolets 9'), `skill names translated in issues (${skillIssue && issueText(skillIssue, enI18n)} / ${skillIssue && issueText(skillIssue, frI18n)})`);

  // Display helpers
  const texts: string[] = [];
  const textsFr: string[] = [];
  for (const c of COLUMNS) for (const l of LETTERS) texts.push(priorityText(c, l, enI18n)), textsFr.push(priorityText(c, l, frI18n));
  for (const l of LETTERS) for (const o of magicOptions(l)) texts.push(magicOptionText(o, enI18n)), textsFr.push(magicOptionText(o, frI18n));
  ok(texts.includes('450,000¥') && texts.some((s) => s.startsWith('Magician: Magic 6, 2 magical skills at 5, 10 spells')), `priority table in English (${texts.slice(0, 2).join(' / ')})`);
  ok(textsFr.every((s) => !/⟦/.test(s)) && textsFr.includes('450 000¥') && textsFr.some((s) => s.startsWith('Magicien')), `priority table in French (${textsFr.filter((s) => /⟦/.test(s)).slice(0, 2).join(' / ')})`);
  ok(priorityText('magic', 'E') === 'Mundane', `priority table renders the source text by default (${priorityText('magic', 'E')})`);
  const h = draftHeadline({});
  ok(h.unnamed && h.name === 'Unnamed' && hasFr(h.name), 'unnamed draft headline is a translatable key');
  let dupOk = true;
  try {
    const r = compute({ ...clone(legal), skills: [{ id: 'pistols', points: 2 }, { id: 'pistols', points: 3 }], groups: [{ id: 'firearms', points: 1 }, { id: 'firearms', points: 2 }] }, ctx);
    dupOk = r.data.skills.length === 1 && r.data.groups.length === 1;
  } catch {
    dupOk = false;
  }
  ok(dupOk, 'duplicate skill / group rows are dropped instead of crashing compute()');
}

function unitTests() {
  console.log('• priority tables');
  ok(METATYPE_PRIORITY.A.Troll === 5 && METATYPE_PRIORITY.B.Troll === 0 && METATYPE_PRIORITY.C.Troll === undefined, 'troll available A (5) / B (0) only');
  ok(METATYPE_PRIORITY.D.Elfe === 0 && METATYPE_PRIORITY.E.Elfe === undefined && METATYPE_PRIORITY.E.Humain === 1, 'elf down to D, human only at E');
  ok(METATYPE_PRIORITY.C.Nain === 1 && METATYPE_PRIORITY.C.Ork === 0 && METATYPE_PRIORITY.A.Nain === 7, 'dwarf / ork special points');
  ok([24, 20, 16, 14, 12].every((n, i) => ATTRIBUTE_POINTS['ABCDE'[i]] === n), 'attribute points 24/20/16/14/12');
  ok(SKILL_POINTS.A[0] === 46 && SKILL_POINTS.A[1] === 10 && SKILL_POINTS.C[1] === 2 && SKILL_POINTS.E[0] === 18, 'skill points 46/10 … 18/0');
  ok(RESOURCES.A === 450000 && RESOURCES.E === 6000, 'resources 450k … 6k');
  ok(MAGIC_TABLE.A.magician!.MAG === 6 && MAGIC_TABLE.A.magician!.spells === 10 && MAGIC_TABLE.B.adept!.MAG === 6 && MAGIC_TABLE.B.aspected!.MAG === 5, 'magic column A/B');
  ok(MAGIC_TABLE.A.technomancer!.RES === 6 && MAGIC_TABLE.A.technomancer!.forms === 5 && MAGIC_TABLE.C.technomancer!.RES === 3, 'resonance column');
  ok(magicOptions('E').length === 1 && magicOptions('D').map((o) => o.type).join() === 'none,adept,aspected', 'magic options per letter');
  ok(karmaSteps(3, 5, 5) === 45 && karmaSteps(0, 2, 2) === 6, 'karma steps (attribute ×5, skill ×2)');

  console.log('• legal builds');
  const r = compute(legal, ctx);
  ok(r.ok, `legal samurai has no error: ${r.errors.map((e) => e.text).join(' | ')}`);
  ok(r.budgets.attrPoints === 24 && r.spent.attrPoints === 24, 'attribute points spent 24/24');
  ok(r.budgets.specialPoints === 0, 'ork at C: 0 special points');
  ok(r.budgets.skillPoints === 36 && r.spent.skillPoints === 36 && r.spent.groupPoints === 5, 'skill points 36 + 5 groups');
  ok(r.budgets.knowledgePoints === (r.final.INT + r.final.LOG) * 2, 'knowledge points (INT+LOG)×2');
  ok(r.final.BOD === 7 && r.final.AGI === 6, 'final attributes from metatype minimum + points');
  ok(r.essence === 4, `essence after Wired Reflexes 1: ${r.essence}`);
  ok(r.karma.total === 30 && r.karma.parts.qualities === 9 && r.karma.parts.contacts === 1, `karma: 25 + 5 negative, 9 positive, 1 over the free contact karma (${JSON.stringify(r.karma.parts)})`);
  ok(r.karma.kept === 7 && r.warnings.some((w) => /only 7/.test(w.text)), 'only 7 karma kept (warning)');
  ok(r.nuyen.total === 50000 && r.nuyen.left === 50000 - r.nuyen.spent && r.nuyen.kept === 5000, 'nuyen budget and 5 000¥ carry-over');
  {
    // Martial arts at creation (Run & Gun p. 128): one style, first technique included, +5 per technique, 5 at most.
    const style = INDEX.get(id('martialarts', 'Krav Maga'))!.item;
    const techs = ((style.stats as { techniques: Array<{ id: string; name: string }> }).techniques).map((x) => x.id);
    const withMa = (n: number) => ({ ...clone(legal), martialArt: { catalogId: style.id, techniques: techs.slice(0, n) } });
    const m3 = compute(withMa(3), ctx);
    ok(m3.karma.parts.martialArts === 17 && m3.karma.spent === r.karma.spent + 17, `style 7 + 2 techniques × 5 = 17 karma (${m3.karma.parts.martialArts})`);
    ok(compute(withMa(5), ctx).karma.parts.martialArts === 27, '5 techniques: 27 karma');
    ok(compute(withMa(6), ctx).errors.some((e) => e.step === 'martial' && e.key === '{n} techniques: {max} at most at creation.'), 'a 6th technique is refused');
    ok(compute(withMa(0), ctx).warnings.some((w) => w.step === 'martial'), 'a style without technique: warning');
    ok(compute({ ...withMa(1), martialArt: { catalogId: style.id, techniques: ['nope'] } }, ctx).errors.some((e) => e.step === 'martial'), 'a technique of another style is refused');
    const unified = INDEX.get(id('martialarts', 'Way of Unified Mana (Hapsum-Do)'))!.item;
    ok(compute({ ...clone(legal), martialArt: { catalogId: unified.id, techniques: [] } }, ctx).errors.some((e) => e.key === '{name} is for adepts and mystic adepts.'), 'Way of Unified Mana: adepts only');
    const built = buildActor(withMa(2), ctx, {}).actor;
    ok(built.martialArts?.length === 1 && built.martialArts[0].catalogId === style.id && built.martialArts[0].techniques.length === 2 && built.martialArts[0].techniques[0].catalogId === techs[0], 'buildActor: the style and its techniques');
    ok(normalizeDraft({ martialArt: { catalogId: style.id, techniques: [techs[0], techs[0], 5] } }).martialArt?.techniques.length === 1, 'normalizeDraft: unique technique ids');
    ok(buildActor(legal, ctx, {}).actor.martialArts === undefined, 'no style: no martialArts');
  }
  const ra = compute(adept, ctx);
  ok(ra.ok, `legal magician has no error: ${ra.errors.map((e) => e.text).join(' | ')}`);
  ok(ra.attrs.MAG.value === 6 && ra.budgets.freeSpells === 10, 'magician A: MAG 6, 10 free spells');
  ok(ra.skills.find((s) => s.id === 'summoning')?.rating === 5 && ra.skills.find((s) => s.id === 'spellcasting')?.rating === 6, 'free magical skills at 5 (+1 point)');

  console.log('• illegal builds');
  let d = clone(legal);
  d.priorities.skills = 'A';
  ok(hasError(d, /Priority A is used more than once/), 'duplicate priority letter');
  d = clone(legal);
  d.metatype = 'Troll';
  ok(hasError(d, /Troll is not available/), 'troll at metatype priority C');
  d = clone(legal);
  d.attributes.STR = 7;
  ok(hasError(d, /Strength .* exceeds the maximum/) && hasError(d, /Attribute points: 29/), 'attribute over max and over budget');
  d = clone(legal);
  d.attributes.BOD = 5;
  d.attributes.AGI = 5;
  d.attributes.REA = 2;
  d.attributes.WIL = 2;
  ok(hasError(d, /Only one physical or mental attribute/), 'two attributes at natural maximum');
  d = clone(legal);
  d.skills[0].points = 7;
  ok(hasError(d, /maximum 6 at creation/), 'skill above 6 without Aptitude');
  d.qualities.push({ catalogId: id('qualities', 'Aptitude'), choice: 'automatics' });
  ok(!hasError(d, /(Automatics|Armes automatiques) 7: maximum/), 'Aptitude allows 7 in the chosen skill');
  d = clone(legal);
  d.skills.push({ id: 'longarms', points: 4 });
  ok(hasError(d, /Skill points: 40 spent out of 36/), 'skill points over budget');
  d = clone(legal);
  d.skills.push({ id: 'computer', points: 1 });
  ok(hasError(d, /Computer belongs to the Electronics group: skill points cannot raise it/), 'skill points on a grouped skill (SR5 p. 89)');
  // Karma breaks the group (step 7): allowed; a specialization too, paid with karma.
  d = clone(legal);
  d.skills.push({ id: 'computer', points: 0, karma: 2, spec: 'Matrix Search', specKarma: true });
  ok(!hasError(d, /Electronics group/), 'karma raise + karma specialization on a grouped skill');
  const rBroken = compute(d, ctx);
  ok(rBroken.skills.find((x) => x.id === 'computer')?.rating === 5 && rBroken.brokenGroups.includes('electronics'), 'Computer 3 + 2 karma, the group broken');
  ok(rBroken.spent.skillPoints === compute(legal, ctx).spent.skillPoints, 'no skill point spent');
  const ab = buildActor(d, ctx, {}).actor;
  ok(!ab.skillGroups?.some((g) => g.id === 'electronics'), 'a broken group is not listed on the character');
  ok(ab.skills.find((x) => x.id === 'computer')?.rating === 5 && ab.skills.find((x) => x.id === 'computer')?.spec === 'Matrix Search', 'Computer 5 (Matrix Search)');
  ok(ab.skills.find((x) => x.id === 'hardware')?.rating === 3, 'the other skills keep the group rating');
  d = clone(legal);
  d.skills.push({ id: 'computer', points: 0, karma: 0, spec: 'Matrix Search', specKarma: false });
  ok(hasError(d, /Computer belongs to the Electronics group: its specialization costs 7 karma/), 'a grouped skill’s specialization with a skill point');
  d = clone(legal);
  d.qualities.push({ catalogId: id('qualities', 'Exceptional Attribute'), choice: 'AGI' }, { catalogId: id('qualities', 'Lucky') });
  ok(hasError(d, /Positive qualities: 35 karma \(maximum 25\)/), 'positive qualities above 25');
  d = clone(legal);
  d.qualities.push({ catalogId: id('qualities', 'Magician') });
  ok(hasError(d, /comes from the Magic priority/), 'magic quality bought as a quality');
  d = clone(legal);
  d.gear.push({ ref: id('weapons', 'Ares Alpha'), file: 'weapons', qty: 1 });
  ok(hasError(d, /Ares Alpha: availability 11F/) === false, 'avail 11 accepted');
  d.gear.push({ ref: id('weapons', 'Yamaha Raiden'), file: 'weapons', qty: 1 });
  ok(hasError(d, /Yamaha Raiden: availability 14F above 12/), 'avail 14 refused');
  d.gear[d.gear.length - 1].gmAllowed = true;
  ok(!hasError(d, /Yamaha Raiden/) && compute(d, ctx).warnings.some((w) => /Yamaha Raiden: availability 14F, GM exception/.test(w.text)), 'avail 14 with a GM exception: warning, no error');
  d = clone(legal);
  d.gear[2].grade = 'delta';
  ok(hasError(d, /grade delta is not allowed/), 'deltaware refused at creation');
  d.gear[2].gmAllowed = true;
  ok(!hasError(d, /grade delta is not allowed/) && compute(d, ctx).warnings.some((w) => /grade delta, GM exception/.test(w.text)), 'deltaware with a GM exception');
  d = clone(legal);
  d.gear[2].rating = 3;
  ok(hasError(d, /availability 20R/) && hasError(d, /Budget exceeded/), 'Wired Reflexes 3: avail 20 and over budget');
  d = clone(legal);
  d.priorities.resources = 'A';
  d.priorities.attributes = 'D';
  d.attributes = { BOD: 2, AGI: 3, REA: 3, STR: 1, WIL: 1, LOG: 1, INT: 2, CHA: 1, EDG: 0 };
  d.gear.push({ ref: id('cyberware', 'Muscle Replacement'), file: 'cyberware', qty: 1, rating: 4 }, { ref: id('cyberware', 'Wired Reflexes'), file: 'cyberware', qty: 1, rating: 2 });
  ok(hasError(d, /Essence .* would not survive/), 'essence ≤ 0 refused');
  d = clone(legal);
  d.spells = [{ catalogId: id('spells', 'Stunbolt') }];
  ok(hasError(d, /Spells are not available/), 'mundane with spells');
  d = clone(adept);
  d.magic.type = 'adept';
  ok(hasError(d, /Adept is not available at Magic priority A/), 'adept not offered at magic A');
  d = clone(legal);
  d.qualities.push({ catalogId: id('qualities', 'Lucky') }, { catalogId: id('qualities', 'Ambidextrous') });
  d.attrKarma = { AGI: 0, CHA: 2 };
  ok(hasError(d, /Karma exceeded/), 'karma overspent');
  d = clone(legal);
  d.skills.push({ id: 'spellcasting', points: 0 });
  ok(hasError(d, /(Spellcasting|Lancement de sorts): not available/), 'mundane with a magical skill');
  d = clone(legal);
  d.knowledge.push({ name: 'Japonais', native: true });
  ok(hasError(d, /2 native languages/), 'two native languages without Bilingual');
  d = clone(legal);
  d.concept = { name: '', alias: '' };
  ok(hasError(d, /Give the character a name/), 'name required');

  console.log('• normalization');
  const n = normalizeDraft({ priorities: { metatype: 'Z' }, metatype: 'Dragon', skills: [{ id: 'nope' }, { id: 'pistols', points: 99 }], gear: [{ ref: '' }], concept: { portrait: 'javascript:alert(1)' } });
  ok(n.priorities.metatype === '' && n.metatype === 'Humain', 'invalid letters / metatype reset');
  ok(n.skills.length === 1 && n.skills[0].points === 12, 'unknown skills dropped, points clamped');
  ok(n.gear.length === 0 && n.concept.portrait === '', 'empty gear and unsafe portrait dropped');
  ok(emptyDraft().attributes.BOD === 0, 'empty draft');
  ok(attrLimits({ metatype: 'Troll', qualities: [] } as unknown as DraftData, ctx, 'BOD').max === 10, 'troll BOD max 10');

  console.log('• actor building');
  const { actor } = buildActor(legal, ctx, {});
  ok(actor.type === 'pc' && actor.name === 'Rouille' && actor.realName === 'Marc Delorme', 'name / real name');
  ok(actor.attributes.ESS === 4 && actor.augmented?.REA === 1 && actor.initiative!.dice === 2, 'wired reflexes: ESS, REA +1, +1D6');
  ok(actor.weapons.some((w) => w.name === 'Ares Predator V' && w.skill === 'pistols' && w.catalogId), 'weapon mapped like the shop');
  ok(actor.armor.find((a) => a.rating === 12)?.equipped === true, 'armor jacket equipped');
  ok(actor.gear.find((g) => g.catalogId === id('gear', 'Ammo: Regular Ammo'))?.qty === 20, 'ammo packs → 20 rounds');
  ok(actor.skills.some((s) => s.id === 'etiquette' && s.rating === 2 && s.group === 'influence'), 'group skills materialized');
  ok(actor.skillGroups?.some((g) => g.id === 'electronics' && g.rating === 3), 'intact groups listed');
  ok(skillPool(actor, 'pistols', { useSpec: true }).pool === 5 + 6 + 2, 'pistols pool with spec');
  ok(actor.knowledge.some((k) => k.native && k.name === 'Français'), 'native language');
  ok(actor.qualities.some((q) => q.name === 'Low-Light Vision') && actor.vision!.lowLight, 'racial trait + vision');
  ok(actor.qualities.some((q) => q.karma === -5 && q.positive === false), 'negative quality karma');
  ok(actor.contacts.length === 2 && actor.lifestyles?.length === 1 && actor.lifestyles[0].monthsPaid === 1 && actor.lifestyles[0].primary && actor.lifestyles[0].base === 'Low' && !(actor as ChargenActor & { lifestyle?: unknown }).lifestyle, 'contacts and lifestyle (lifestyles[0])');
  ok(actor.nuyen === 5000 && actor.karma === 7, 'carried nuyen / karma');
  const dv = derive(actor);
  ok(dv.initiative.dice === 2 && dv.armor === 12, 'derive() works on the built actor');
  const { actor: mage } = buildActor(adept, ctx, {});
  ok(mage.attributes.MAG === 6 && mage.spells.length === 10 && mage.spells.every((s) => s.drain), 'magician: MAG and spells with drain');
  ok(mage.qualities.some((q) => q.name === 'Magician' && /Hermétique/.test(q.notes!)), 'magic type quality with tradition');
  // Adept with Improved Reflexes
  const adeptB = clone(adept);
  adeptB.priorities = { metatype: 'D', attributes: 'A', magic: 'B', skills: 'C', resources: 'E' };
  adeptB.magic = { type: 'adept', freeSkills: ['blades'] };
  adeptB.spells = [];
  adeptB.attributes = { BOD: 3, AGI: 4, REA: 4, STR: 2, WIL: 3, LOG: 2, INT: 3, CHA: 3, EDG: 0, MAG: 0 };
  adeptB.skills = [{ id: 'blades', points: 2 }, { id: 'perception', points: 4 }, { id: 'sneaking', points: 4 }, { id: 'gymnastics', points: 4 }, { id: 'unarmed_combat', points: 4 }, { id: 'pistols', points: 4 }, { id: 'running', points: 3 }, { id: 'etiquette', points: 3 }];
  adeptB.powers = [{ catalogId: id('powers', 'Improved Reflexes'), level: 2 }, { catalogId: id('powers', 'Killing Hands') }, { catalogId: id('powers', 'Critical Strike') }];
  const rb = compute(adeptB, ctx);
  ok(rb.ok, `legal adept: ${rb.errors.map((e) => e.text).join(' | ')}`);
  ok(rb.spent.powerPoints === 3.5 && rb.budgets.powerPoints === 6, `adept PP: ${rb.spent.powerPoints}/${rb.budgets.powerPoints}`);
  const { actor: ad } = buildActor(adeptB, ctx, {});
  ok(ad.initiative!.dice === 3 && ad.augmented?.REA === 2 && ad.powers.find((p) => p.level === 2)?.bonus?.initiativeDice === 2, 'improved reflexes 2 applied and recorded');
  ok(ad.skills.find((s) => s.id === 'blades')?.rating === 6, 'adept free skill at 4 + 2 points');
}

// Implant subsystems: cybereye enhancements in cybereyes (capacity, no Essence; SR5 p. 451-456)
// Vehicle modifications at creation (Rigger 5.0 p. 151-152 slots; SR5 p. 94 availability 12), shop rules.
// Skillsofts: the skill is picked with the chip (SR5 p. 442); built running.
function skillsoftTests() {
  console.log('• skillsofts');
  const d = clone(legal);
  d.gear = [d.gear[0], { id: 'g-soft', ref: id('gear', 'Activesoft'), file: 'gear', qty: 2, rating: 3 }];
  ok(hasError(d, /choose its skill/), 'activesoft without a skill');
  d.gear[1].choice = 'spellcasting';
  ok(hasError(d, /not a Magic or Resonance/), 'no magic activesoft');
  d.gear[1].choice = 'pistols';
  const r = compute(d, ctx);
  ok(!r.errors.some((e) => /soft/i.test(e.text)) && r.gearLines.find((l) => l.row.id === 'g-soft')!.qty === 1, 'activesoft Pistols: valid, one chip');
  const g = buildActor(d, ctx, {}).actor.gear.find((x) => x.catalogId === id('gear', 'Activesoft'))!;
  ok(g.choice === 'pistols' && g.active === true && g.qty === 1, 'built with its skill, running');
}

function vehicleModTests() {
  console.log('• vehicle modifications');
  const car = { id: 'g-car', ref: id('vehicles', 'Ford Americar (Sedan)'), file: 'vehicles', qty: 1 };
  const mod = (rowId: string, name: string, extra: Record<string, unknown> = {}) => ({ id: rowId, ref: id('vehiclemods', name), file: 'vehiclemods', qty: 1, target: 'g-car', ...extra });
  const base = clone(legal);
  const d = clone(legal);
  d.gear = [base.gear[0], car, mod('g-ri', 'Rigger Interface'), mod('g-or', 'Off-Road Suspension'), mod('g-wm', 'Weapon Mount (Standard)'), mod('g-mo', 'Manual Operation')];
  const r = compute(d, ctx);
  const line = (rowId: string) => r.gearLines.find((l) => l.row.id === rowId)!;
  ok(r.ok, `car + rigger interface + off-road + standard mount + manual operation: ${r.errors.map((e) => e.text).join(' | ')}`);
  ok(line('g-or').total === 4000 && line('g-or').slots === 2, 'off-road suspension: 25% of the car (4,000¥), 2 slots');
  ok(line('g-wm').quote!.avail === '8F' && line('g-mo').quote!.avail === '9F', `manual operation: +1 on the mount's availability (${line('g-mo').quote!.avail})`);
  const { actor } = buildActor(d, ctx, {});
  const v = actor.vehicles.find((x) => x.catalogId === id('vehicles', 'Ford Americar (Sedan)'))!;
  const mounts = (v.mods || []).filter((m) => m.mount);
  ok((v.mods || []).some((m) => m.catalogId === id('vehiclemods', 'Off-Road Suspension') && m.slots === 2 && m.effects?.handling === -1 && m.paid === 4000), 'built: off-road suspension on the car, with its effect');
  ok(mounts.length === 1 && mounts[0].mount!.size === 'standard' && mounts[0].mount!.manual === true, 'built: a standard mount, manual');
  ok((v.mods || []).some((m) => m.catalogId === id('vehiclemods', 'Rigger Interface')), 'built: rigger interface');
  const heavy = clone(legal);
  heavy.gear = [base.gear[0], car, mod('g-hm', 'Weapon Mount (Heavy)')];
  ok(hasError(heavy, /availability 14F above 12/), 'heavy weapon mount 14F refused at creation');
  heavy.gear[2].gmAllowed = true;
  ok(!hasError(heavy, /availability/), 'unless the GM makes an exception');
  const many = clone(legal);
  many.gear = [base.gear[0], car, ...[1, 2, 3, 4].map((n) => mod(`g-m${n}`, 'Weapon Mount (Standard)'))];
  ok(compute(many, ctx).errors.length > 0 && compute(many, ctx).gearLines.filter((l) => l.misfit).length === 1, 'fourth standard mount does not fit (Body 11)');
  const lone = clone(legal);
  lone.gear = [base.gear[0], { id: 'g-ri', ref: id('vehiclemods', 'Rigger Interface'), file: 'vehiclemods', qty: 1 }];
  ok(hasError(lone, /choose the vehicle to install it on/), 'a mod needs a vehicle');
}

function subsystemTests() {
  console.log('• implant subsystems');
  const eyes = (rating: number) => ({ id: 'g-eyes', ref: id('cyberware', 'Cybereyes Basic System'), file: 'cyberware', qty: 1, rating, grade: 'alpha' });
  const sub = (rowId: string, name: string, target?: string) => ({ id: rowId, ref: id('cyberware', name), file: 'cyberware', qty: 1, grade: 'standard', ...(target ? { target } : {}) });
  const d = clone(legal);
  d.gear = [d.gear[0], eyes(3), sub('g-sl', 'Smartlink', 'g-eyes'), sub('g-ll', 'Low-Light Vision', 'g-eyes')];
  const r = compute(d, ctx);
  const base = compute({ ...clone(legal), gear: [d.gear[0]] }, ctx);
  const sl = r.gearLines.find((l) => l.row.id === 'g-sl')!;
  ok(r.ok, `cybereyes 3 + smartlink + low-light: ${r.errors.map((e) => e.text).join(' | ')}`);
  ok(Math.abs(base.essence - r.essence - 0.4 * 0.8) < 1e-6, `only the cybereyes cost Essence (alpha ×0.8): ${base.essence} → ${r.essence}`);
  ok(sl.essence === 0 && sl.capacity === 3 && sl.target?.rowId === 'g-eyes' && sl.quote?.grade === 'alpha', 'subsystem: capacity 3, no Essence, host grade');
  const { actor } = buildActor(d, ctx, {});
  const host = actor.augmentations.find((a) => a.catalogId === id('cyberware', 'Cybereyes Basic System'))!;
  ok(actor.augmentations.filter((a) => a.parentId === host.id && a.essence === 0 && !a.included).length === 2, 'built: subsystems under the cybereyes, 0 Essence');
  ok(actor.augmentations.some((a) => a.parentId === host.id && a.included && a.catalogId === id('cyberware', 'Image Link') && a.essence === 0 && a.paid === 0), 'built: the image link that comes with the cybereyes');
  ok(Math.abs(actor.attributes.ESS - r.essence) < 1e-6, 'actor Essence = compute()');
  const full = clone(legal);
  full.gear = [...full.gear, eyes(1), sub('g-sl', 'Smartlink', 'g-eyes'), sub('g-ll', 'Low-Light Vision', 'g-eyes')];
  ok(hasError(full, /Not enough capacity in .*: 2 needed, 1 free/), 'cybereyes 1 (capacity 4): smartlink fits, low-light does not');
  const ear = clone(legal);
  ear.gear = [...ear.gear, eyes(2), sub('g-dp', 'Damper', 'g-eyes')];
  ok(hasError(ear, /cannot go into/), 'earware cannot go into cybereyes');
  const lone = clone(legal);
  lone.gear = [...lone.gear, sub('g-ll', 'Low-Light Vision')];
  ok(compute(lone, ctx).gearLines.find((l) => l.row.id === 'g-ll')?.essence === 0.1, 'on its own: Essence 0.1');

  // Cyberlimb parts (SR5 p. 453-458, Chrome Flesh p. 86-89; issues #224, #225).
  {
    const row = (rowId: string, name: string, extra: Record<string, unknown> = {}) => ({ id: rowId, ref: id('cyberware', name), file: 'cyberware', qty: 1, grade: 'standard', ...extra });
    const arm = row('g-arm', 'Obvious Full Arm');
    const lineOf = (r: ReturnType<typeof compute>, rowId: string) => r.gearLines.find((l) => l.row.id === rowId)!;
    const t1 = clone(legal);
    t1.gear = [d.gear[0], arm, row('g-agi', 'Enhanced Agility', { rating: 2, target: 'g-arm' }), row('g-cus', 'Customized Agility', { rating: 6, target: 'g-arm' })];
    const r1 = compute(t1, ctx);
    ok(r1.ok, `arm + Enhanced Agility 2 + Customized Agility 6: ${r1.errors.map((e) => e.text).join(' | ')}`);
    ok(lineOf(r1, 'g-agi').capacity === 2 && lineOf(r1, 'g-agi').essence === 0 && lineOf(r1, 'g-cus').capacity === 0 && lineOf(r1, 'g-cus').total === 15000, 'enhancement: capacity 2; customization 6: no capacity, 15,000¥');
    ok(lineOf(r1, 'g-arm').quote!.availValue === 4 + 3, `customization adds to the arm's availability (${lineOf(r1, 'g-arm').quote!.avail})`);
    const t2 = clone(t1);
    t2.gear.push(row('g-agi2', 'Enhanced Agility', { rating: 1, target: 'g-arm' }));
    ok(hasError(t2, /already has .* \(one per limb\)/), 'one Agility enhancement per limb');
    const t3 = clone(t1);
    t3.gear.find((g: { id: string }) => g.id === 'g-cus')!.rating = 7;
    ok(hasError(t3, /rating 7 above the natural maximum \(6\)/), 'customization: natural maximum of the metatype');
    const t4 = clone(legal);
    t4.gear = [d.gear[0], row('g-agi', 'Enhanced Agility', { rating: 1 }), row('g-clip', 'External Clip Port')];
    ok(errorsOf(t4).filter((x) => /only goes into an implant/.test(x)).length === 2, 'limb-only parts and cybergun accessories are never alone');
    const t5 = clone(legal);
    t5.gear = [d.gear[0], row('g-torso', 'Obvious Torso'), row('g-bulk', 'Bulk Modification (Torso/Liminal Chassis)', { rating: 1, target: 'g-torso' })];
    ok(hasError(t5, /availability 13 above 12/), 'Obvious Torso (12) + Bulk Modification 1 = 13: refused at creation');
    ok(lineOf(compute(t5, ctx), 'g-bulk').capacity === -1, 'bulk modification gives capacity back');
    t5.gear[1].gmAllowed = true;
    ok(!hasError(t5, /availability 13/) && compute(t5, ctx).warnings.some((w) => /availability 13.*, GM exception/.test(w.text)), 'a GM exception on the torso covers the « +N » of its parts');
    const t6 = clone(legal);
    t6.gear = [d.gear[0], arm, row('g-gun', 'Heavy Pistol', { target: 'g-arm' }), row('g-laser', 'Laser Sight', { target: 'g-gun' }), row('g-pistol', 'Heavy Pistol'), row('g-port', 'External Clip Port', { target: 'g-pistol' })];
    const r6 = compute(t6, ctx);
    ok(r6.ok, `cyberguns with accessories: ${r6.errors.map((e) => e.text).join(' | ')}`);
    ok(lineOf(r6, 'g-gun').capacity === 6 + 1 && lineOf(r6, 'g-laser').essence === 0, 'laser sight: its capacity adds to the gun\'s in the arm');
    ok(lineOf(r6, 'g-port').essence === 0.1 && lineOf(r6, 'g-pistol').essence === 0.5, 'clip port on a lone cybergun: +0.1 Essence');
    const t7 = clone(legal);
    const t8 = clone(legal);
    t7.gear = [d.gear[0], eyes(3), row('g-il', 'Image Link', { target: 'g-eyes' }), row('g-drone', 'Ocular Drone', { target: 'g-eyes' })];
    t7.gear[1] = { ...t7.gear[1], grade: 'standard' };
    ok(errorsOf(t7).length === 1 && hasError(t7, /is already included in/), 'image link comes with the cybereyes; an ocular drone fits');
    t8.gear = [d.gear[0], row('g-ears', 'Cyberears', { rating: 3 }), row('g-drone', 'Ocular Drone', { target: 'g-ears' })];
    ok(hasError(t8, /cannot go into/), 'ocular drone: cybereyes only');
    // Straight into the body, for Essence (SR5 p. 453-454, 458; Chrome Flesh p. 83-91): Chummer's <NONE /> parent.
    const t9 = clone(legal);
    t9.gear = [d.gear[0], row('g-il', 'Image Link'), row('g-snd', 'Sound Link'), row('g-raz', 'Hand Razors'), row('g-sh', 'Shock Hand'), row('g-fin', 'Cyberfins (Hands)')];
    const r9 = compute(t9, ctx);
    ok(r9.ok && [['g-il', 0.1], ['g-snd', 0.1], ['g-raz', 0.2], ['g-sh', 0.25], ['g-fin', 0.1]].every(([k, e]) => lineOf(r9, k as string).essence === e), `image link, hand razors… without a cyberlimb: ${r9.errors.map((e) => e.text).join(' | ')}`);
    const t10 = clone(legal);
    t10.gear = [d.gear[0], arm, row('g-raz', 'Hand Razors', { target: 'g-arm' }), row('g-jacks', 'Hydraulic Jacks', { rating: 1 })];
    const r10 = compute(t10, ctx);
    ok(lineOf(r10, 'g-raz').essence === 0 && lineOf(r10, 'g-raz').capacity === 2, 'hand razors in a cyberarm: capacity 2, no Essence');
    ok(errorsOf(t10).length === 1 && hasError(t10, /only goes into an implant/), 'hydraulic jacks still need a cyberleg');
    // Chrome Flesh bioware: chemical glands (p. 112, variable price), Type-O replacement limbs (p. 113).
    const t11 = clone(legal);
    const bio = (rowId: string, name: string) => ({ id: rowId, ref: id('bioware', name), file: 'bioware', qty: 1, grade: 'standard' });
    t11.gear = [d.gear[0], bio('g-gland', 'Chemical Gland (Internal Release or Gradual Release)'), bio('g-hand', 'Replacement Limb, Type O (Hand/Foot)')];
    const r11 = compute(t11, ctx);
    ok(r11.ok && lineOf(r11, 'g-gland').total === 20000 && r11.warnings.some((w) => /variable price/.test(w.text)) && lineOf(r11, 'g-hand').essence === 0.1, `chemical gland and replacement hand: ${r11.errors.map((e) => e.text).join(' | ')}`);
  }

  // A cyberdeck in a cyberarm (SR5 p. 452-456): the deck implant in the arm's capacity, the deck in the implant, programs.
  const arm = { id: 'g-arm', ref: id('cyberware', 'Obvious Full Arm'), file: 'cyberware', qty: 1, grade: 'standard' };
  const deckImp = sub('g-dimp', 'Cyberdeck', 'g-arm');
  const deck = (rowId: string, target?: string) => ({ id: rowId, ref: id('gear', 'Fuchi Cyber-N'), file: 'gear', qty: 1, ...(target ? { target } : {}) });
  const prog = { id: 'g-prog', ref: id('programs', 'Browse'), file: 'programs', qty: 1 };
  const dk = clone(legal);
  dk.gear = [d.gear[0], arm, deckImp, deck('g-deck', 'g-dimp'), prog];
  const rd = compute(dk, ctx);
  const dl = rd.gearLines.find((l) => l.row.id === 'g-deck')!;
  const il = rd.gearLines.find((l) => l.row.id === 'g-dimp')!;
  ok(rd.ok, `cyberarm + cyberdeck implant + deck + program: ${rd.errors.map((e) => e.text).join(' | ')}`);
  ok(il.essence === 0 && il.capacity === 4 && il.target?.rowId === 'g-arm', 'deck implant: in the arm, capacity 4, no Essence');
  ok(dl.target?.rowId === 'g-dimp' && dl.essence === 0 && dl.total === 5000, 'deck: in its implant, its own price');
  ok(Math.abs(compute({ ...clone(legal), gear: [d.gear[0]] }, ctx).essence - rd.essence - 1) < 1e-6, 'only the arm costs Essence');
  ok(!rd.warnings.some((w) => /no device inside/.test(w.text)), 'no « empty implant » warning');
  const ba = buildActor(dk, ctx, {}).actor;
  const armAug = ba.augmentations.find((a) => a.catalogId === id('cyberware', 'Obvious Full Arm'))!;
  const impAug = ba.augmentations.find((a) => a.catalogId === id('cyberware', 'Cyberdeck'))!;
  const deckGear = ba.gear.find((g) => g.catalogId === id('gear', 'Fuchi Cyber-N'))!;
  ok(impAug.parentId === armAug.id && impAug.essence === 0, 'built: deck implant under the arm');
  ok(deckGear.implantId === impAug.id, 'built: the deck is in its implant (implantId)');
  ok(ba.matrix?.gearId === deckGear.id && (ba.matrix?.programs || []).length === 1, `built: the implanted deck is the Matrix device, with the program (${JSON.stringify(ba.matrix)})`);
  const empty = clone(legal);
  empty.gear = [d.gear[0], arm, deckImp, deck('g-deck')];
  ok(compute(empty, ctx).warnings.some((w) => /no device inside/.test(w.text)), 'deck implant without a deck inside: warning');
  const two = clone(legal);
  two.gear = [d.gear[0], arm, deckImp, deck('g-deck', 'g-dimp'), deck('g-deck2', 'g-dimp')];
  ok(hasError(two, /already holds a device/), 'two decks in one implant: error');
  const wrong = clone(legal);
  wrong.gear = [d.gear[0], arm, deck('g-deck', 'g-arm')];
  ok(hasError(wrong, /its implant is no longer in the purchases/), 'a deck straight in the arm: refused (it needs a deck implant)');
  // Evo Sublime (Kill Code p. 62-63): a full deck of gear.json, only inside the Cyberdeck implant.
  const evoCat = INDEX.get(id('gear', 'Evo Sublime'))!.item;
  const evoSt = (evoCat.stats || {}) as { implant?: boolean; attributeArray?: number[]; deviceRating?: number; programs?: number };
  ok(evoCat.category === 'Cyberdecks' && evoSt.implant === true && evoSt.attributeArray?.join() === '7,6,5,5' && evoSt.deviceRating === 4 && evoSt.programs === 4, 'Evo Sublime: rating 4, 7/6/5/5, 4 programs, implant only');
  const evo = (rowId: string, target?: string) => ({ id: rowId, ref: evoCat.id, file: 'gear', qty: 1, ...(target ? { target } : {}) });
  const ev = clone(legal);
  ev.priorities.resources = 'A';
  ev.gear = [d.gear[0], arm, deckImp, evo('g-evo', 'g-dimp')];
  const re = compute(ev, ctx);
  ok(!re.errors.some((e) => /Evo Sublime/.test(e.text)) && re.gearLines.find((l) => l.row.id === 'g-evo')?.target?.rowId === 'g-dimp', `Evo Sublime in the Cyberdeck implant: ${re.errors.map((e) => e.text).join(' | ')}`);
  const evb = buildActor(ev, ctx, {}).actor;
  const evoGear = evb.gear.find((g) => g.catalogId === evoCat.id)!;
  ok(!!evoGear?.implantId && evb.matrix?.gearId === evoGear.id, 'built: the Evo Sublime is the Matrix device, in its implant');
  const alone = clone(ev);
  alone.gear = [d.gear[0], evo('g-evo')];
  ok(hasError(alone, /only goes into an implant/), 'Evo Sublime alone: refused (implant only)');
}

// Metavariants (Run Faster p. 89-104, Chummer metatypes.xml / priorities.xml)
function metavariantTests() {
  console.log('• metavariants');
  ok(normalizeDraft({ metatype: 'Elfe', metavariant: 'Nocturna' }).metavariant === 'Nocturna', 'metavariant kept');
  ok(normalizeDraft({ metatype: 'Ork', metavariant: 'Nocturna' }).metavariant === '' && normalizeDraft({ metatype: 'Elfe', metavariant: 'Dragon' }).metavariant === '', 'metavariant of another metatype / unknown dropped');
  ok(METAVARIANTS.every((m) => m.qualities.every((q) => INDEX.get(q.catalogId)?.item.name === q.name)), 'racial qualities are catalog qualities');
  ok(METAVARIANTS.every((m) => hasFr(m.label) && m.qualities.every((q) => !q.choice || hasFr(q.choice))), 'metavariant names / choices translated');
  const noc = { metatype: 'Elfe', metavariant: 'Nocturna', qualities: [] } as unknown as DraftData;
  const lim = (k: string) => attrLimits(noc, ctx, k as 'AGI');
  ok(lim('AGI').min === 3 && lim('AGI').max === 8 && lim('BOD').max === 5 && lim('CHA').min === 2 && lim('CHA').max === 7, 'Nocturna limits: AGI 3-8, BOD max 5, CHA 2-7');
  // The adept elf (Metatype D) as a Nocturna: AGI +1, CHA −1 at the minimum, same points.
  const n = clone(adept);
  n.metavariant = 'Nocturna';
  const r = compute(n, ctx);
  ok(r.ok && r.final.AGI === 6 && r.final.CHA === 3 && r.budgets.specialPoints === 0 && !r.karma.parts.metavariant, `legal Nocturna: ${r.errors.map((e) => e.text).join(' | ')}`);
  const { actor } = buildActor(n, ctx, {});
  ok(actor.metavariant === 'Nocturna' && actor.metatype === 'Elfe' && actor.vision?.lowLight, 'actor: metavariant, low-light vision');
  const kq = actor.qualities.find((q) => q.name === 'Keen-Eared');
  const al = actor.qualities.find((q) => q.name === 'Allergy (Common, Mild)');
  ok(kq?.karma === 0 && kq.catalogId === id('qualities', 'Keen-Eared') && /Racial trait \(Nocturna\)/.test(kq.notes || ''), 'racial quality from the catalog, 0 karma');
  ok(al?.positive === false && /Sunlight/.test(al.notes || '') && actor.qualities.some((q) => q.name === 'Nocturnal') && actor.qualities.some((q) => q.name === 'Low-Light Vision'), 'negative racial qualities with their choice, vision trait');
  ok(draftHeadline(n).text.startsWith('Nocturna') && draftHeadline(n).metavariant === 'Nocturna', 'headline');
  // Extra karma (Wakyambi 12), karma back (Hobgoblin at C −5), availability (no troll metavariant at C).
  const w = clone(adept);
  w.metavariant = 'Wakyambi';
  w.attributes = { ...w.attributes, CHA: 2, INT: 1 }; // Wakyambi CHA 1-6, INT 2-7
  ok(compute(w, ctx).karma.parts.metavariant === 12, 'Wakyambi: +12 karma');
  const h = clone(legal);
  h.metavariant = 'Hobgoblin';
  h.attributes = { ...h.attributes, BOD: 4, STR: 3 }; // Hobgoblin BOD 3-8, STR 2-7
  const rh = compute(h, ctx);
  ok(rh.karma.parts.metavariant === -5 && rh.karma.left === compute(legal, ctx).karma.left + 5, 'Hobgoblin at C: 5 karma back (Chummer)');
  const g = { ...clone(legal), metatype: 'Troll', metavariant: 'Giant', priorities: { ...legal.priorities, metatype: 'C' } };
  ok(hasError(g, /Giant is not available at Metatype priority C/), 'Giant not available at C');
  g.priorities.metatype = 'A';
  g.priorities.attributes = 'C';
  const { actor: giant } = buildActor(g, ctx, {});
  ok(giant.metavariant === 'Giant' && !giant.armor.some((a) => /Dermal armor \(troll\)/.test(a.name)) && giant.qualities.some((q) => q.name === 'Reach +1') && giant.qualities.some((q) => q.name === 'Dermal Alteration (Bark Skin)'), 'Giant: reach, bark skin, no troll dermal armor');
  ok(attrLimits({ metatype: 'Troll', metavariant: 'Minotaur', qualities: [] } as unknown as DraftData, ctx, 'BOD').max === 11, 'Minotaur BOD max 11');
}

// Quality tags (catalog stats.tags, tools/lib/quality-tags.ts) and the books list of the qualities step
{
  console.log('• quality tags and books');
  const quals = [...INDEX.values()].filter((x) => x.file === 'qualities').map((x) => x.item as CatalogItem<{ tags?: string[] }>);
  const ids = new Set<string>(QUALITY_TAG_IDS);
  ok(quals.length > 700 && quals.every((q) => q.stats?.tags?.length), `every quality has a tag (${quals.filter((q) => !q.stats?.tags?.length).map((q) => q.name).join(', ')})`);
  ok(quals.every((q) => (q.stats?.tags || []).every((tag) => ids.has(tag))), 'only known tags');
  ok(QUALITY_TAG_LABELS.map(([x]) => x).join() === QUALITY_TAG_IDS.join(), 'the client labels every tag, in the same order');
  const missingBooks = [...new Set(quals.map((q) => String(q.source)))].filter((c) => !QUALITY_BOOKS[c]);
  ok(!missingBooks.length, `every book with qualities is described (${missingBooks.join(', ')})`);
  const tagsOf = (n: string) => quals.find((q) => q.name === n)?.stats?.tags || [];
  ok(tagsOf('Sharpshooter').includes('ranged') && tagsOf('Sharpshooter').includes('combat'), 'Sharpshooter: Ranged, Combat');
  ok(tagsOf('Adept').includes('adept') && !tagsOf('Adept').includes('magician'), 'Adept: Adept, not Magician');
  ok(tagsOf('Codeslinger').includes('matrix') && !tagsOf('Code of Honor').includes('matrix'), 'Codeslinger is Matrix, Code of Honor is not');
  ok(tagsOf('Dependent (Nuisance)').includes('background') && tagsOf('Allergy (Common, Mild)').includes('health'), 'background / health tags');
  const adeptCombat = quals.filter((q) => hasAllTags(q, ['adept', 'combat']));
  ok(adeptCombat.length > 0 && adeptCombat.every((q) => tagsOf(q.name).includes('adept') && tagsOf(q.name).includes('combat')), `tags combine with AND (${adeptCombat.length})`);
}

async function serverTests() {
  console.log('• server flow (port ' + PORT + ')');
  const srv = await startServer({ port: PORT });
  try {
    const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
    const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Créatrice' }));
    const p2 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Voisin' }));
    await settle();
    ok(gm.state.chargen?.settings?.method === 'priority' && gm.state.chargen.settings.allowPlayers === true, 'slice initialized with defaults');

    const { draftId } = await p1.send('chargen/saveDraft', { data: legal });
    ok(typeof draftId === 'string', 'draft created');
    await settle();
    ok(p1.state.chargen.drafts.length === 1 && p1.state.chargen.drafts[0].status === 'draft', 'player sees own draft');
    ok(p2.state.chargen.drafts.length === 0, 'other player does not see it');
    ok(gm.state.chargen.drafts.some((d) => d.id === draftId && d.check?.errors === 0), 'GM sees it with its check');
    await rejects(p2.send('chargen/saveDraft', { draftId, data: legal }), /not yours/, 'cannot edit someone else’s draft');

    // GM exceptions (availability, grade): only the GM sets them; a player keeps one on the unchanged row only.
    {
      const raiden = { id: 'g-raiden', ref: id('weapons', 'Yamaha Raiden'), file: 'weapons', qty: 1, gmAllowed: true };
      const ex = clone(legal);
      ex.gear.push(raiden);
      const { draftId: exId } = await p1.send('chargen/saveDraft', { data: ex });
      await settle();
      const mine = () => gm.state.chargen.drafts.find((x) => x.id === exId)!;
      ok(!mine().data.gear.some((g) => g.gmAllowed) && mine().check!.errors > 0, 'a player cannot set a GM exception');
      await gm.send('chargen/saveDraft', { draftId: exId, data: ex });
      await settle();
      ok(mine().data.gear.find((g) => g.id === 'g-raiden')?.gmAllowed === true && mine().check!.errors === 0, 'the GM can');
      const again = clone(ex);
      again.gear.find((g: { id: string }) => g.id === 'g-raiden')!.qty = 2;
      await p1.send('chargen/saveDraft', { draftId: exId, data: again });
      await settle();
      ok(mine().data.gear.find((g) => g.id === 'g-raiden')?.gmAllowed === true, 'the player keeps it on the same item');
      const moved = clone(again);
      moved.gear.find((g: { id: string }) => g.id === 'g-raiden')!.ref = id('weapons', 'Ares Alpha');
      moved.gear.push({ id: 'g-other', ref: id('weapons', 'Yamaha Raiden'), file: 'weapons', qty: 1, gmAllowed: true });
      await p1.send('chargen/saveDraft', { draftId: exId, data: moved });
      await settle();
      ok(!mine().data.gear.some((g) => g.gmAllowed), 'not on another item, nor moved to a new row');
      await p1.send('chargen/delete', { draftId: exId });
    }

    // Illegal submit
    const bad = clone(legal);
    bad.priorities.skills = 'A';
    const { draftId: badId } = await p1.send('chargen/saveDraft', { data: bad });
    await rejects(p1.send('chargen/submit', { draftId: badId }), /Incomplete or illegal/, 'illegal build cannot be submitted');
    const raw = await new Promise<Extract<ActionResponse, { ok: false }>>((res) => p1.socket.emit('action', { type: 'chargen/submit', payload: { draftId: badId } }, res));
    const errKeys = msgKeys(raw);
    ok(raw.errorKey === 'Incomplete or illegal character: {errors}' && errKeys.length > 1 && errKeys.every((k) => hasFr(k)), `submit error is translatable (${errKeys.filter((k) => !hasFr(k)).join(' | ')})`);
    ok(!/⟦/.test(frT(raw.errorKey!, raw.params)), `submit error renders in French: ${frT(raw.errorKey!, raw.params)}`);
    ok(raw.error === enT(raw.errorKey!, raw.params), `submit error text = English source: ${raw.error}`);

    // Submit / withdraw / submit
    await p1.send('chargen/submit', { draftId });
    await rejects(p1.send('chargen/saveDraft', { draftId, data: legal }), /withdraw the request/, 'pending draft locked');
    await p1.send('chargen/withdraw', { draftId });
    await p1.send('chargen/submit', { draftId });
    await settle();
    ok(gm.state.chargen.drafts.find((d) => d.id === draftId)?.status === 'pending', 'GM queue shows pending');
    await rejects(p1.send('chargen/resolve', { draftId, approve: true }), /GM-only/, 'player cannot approve');

    // Approve → actor + assignment
    const before = Object.keys(gm.state.actors).length;
    const res = await gm.send('chargen/resolve', { draftId, approve: true, note: 'Bienvenue à Seattle' });
    ok(res.status === 'approved' && res.actorId, 'approved with an actor id');
    await settle();
    const a = gm.state.actors[res.actorId];
    ok(Object.keys(gm.state.actors).length === before + 1 && a?.type === 'pc', 'PC actor created');
    ok(a?.history?.[0]?.text?.startsWith('Creation'), `history « Creation » (${a?.history?.[0]?.text})`);
    ok(a?.history?.every((h) => h.i18n?.key && msgKeys(h.i18n).every((k) => hasFr(k))), 'history entries translatable');
    const cgLogs = gm.state.log.filter((e) => e.authorI18n?.key === 'Creation');
    ok(cgLogs.length >= 2 && cgLogs.every((e) => e.i18n?.key && msgKeys(e.i18n).every((k) => hasFr(k))), `creation log entries translatable (${cgLogs.map((e) => e.text).join(' | ')})`);
    const approved = cgLogs.find((e) => /^Character approved: Rouille/.test(e.text));
    ok(approved && /^Character approved: Rouille \(starting nuyen: \d+¥\) — “Bienvenue à Seattle”$/.test(approved.text), `approval log stored in English (${approved?.text})`);
    ok(approved && /^Personnage validé : Rouille \(nuyen de départ : \d+¥\) — « Bienvenue à Seattle »$/.test(frT(approved.i18n!.key, approved.i18n!.params)), 'approval log renders in French');
    ok(a?.player === 'Créatrice', 'player name on the actor');
    ok(a?.nuyen >= 5000 + 60 * 3 && a?.nuyen <= 5000 + 60 * 18, `starting nuyen rolled (Low: 3D6×60): ${a?.nuyen}`);
    const u1 = Object.values(gm.state.users).find((u) => u.name === 'Créatrice');
    ok(u1?.characterIds?.includes(res.actorId), 'assigned to the submitting user');
    ok(p1.state.me.characterIds.includes(res.actorId), 'player view knows the new character');
    ok(p1.state.actors[res.actorId]?.name === 'Rouille', 'player receives the actor');
    ok(p1.events.some((e) => e.ev === 'chargen:resolved' && e.data.status === 'approved'), 'player notified');
    await rejects(p1.send('chargen/saveDraft', { draftId, data: legal }), /already been approved/, 'approved draft read-only');

    // Reject flow
    const { draftId: d2 } = await p1.send('chargen/saveDraft', { data: adept });
    await p1.send('chargen/submit', { draftId: d2 });
    await gm.send('chargen/resolve', { draftId: d2, approve: false, note: 'Trop de sorts de combat' });
    await settle();
    const rej = p1.state.chargen.drafts.find((x) => x.id === d2);
    ok(rej?.status === 'rejected' && rej.gmNote === 'Trop de sorts de combat', 'rejected with GM note');
    await p1.send('chargen/saveDraft', { draftId: d2, data: adept });
    await settle();
    ok(p1.state.chargen.drafts.find((x) => x.id === d2)?.status === 'draft', 'editing a rejected draft makes it a draft again');

    // Delete
    await p1.send('chargen/delete', { draftId: badId });
    await settle();
    ok(!p1.state.chargen.drafts.some((x) => x.id === badId), 'draft deleted');

    // GM direct creation (NPC, no approval) and force
    const npc = await gm.send('chargen/create', { data: adept, type: 'npc' });
    await settle();
    ok(gm.state.actors[npc.actorId]?.type === 'npc' && gm.state.actors[npc.actorId].attributes.MAG === 6, 'GM creates an NPC directly');
    await rejects(gm.send('chargen/create', { data: bad, type: 'pc' }), /breaks the rules/, 'GM create refuses illegal build without force');
    const forced = await gm.send('chargen/create', { data: bad, type: 'pc', assignTo: Object.values(gm.state.users).find((u) => u.name === 'Voisin')!.id, force: true });
    await settle();
    ok(p2.state.me.characterIds.includes(forced.actorId), 'forced PC assigned to the chosen player');

    // Every catalog item of a new character has its English and French names at once (not only after a restart).
    const kit = await gm.send('chargen/create', {
      data: {
        ...legal,
        qualities: [{ id: 'q', catalogId: id('qualities', 'High Pain Tolerance'), level: 2 }],
        complexForms: [{ id: 'f', formId: 'editor' }],
        magic: { type: 'technomancer' }, priorities: { ...legal.priorities, magic: 'C', metatype: 'E' }, metatype: 'Humain',
        gear: ([['cyberware', 'Cybereyes Basic System'], ['cyberware', 'Hand Razors'], ['armor', 'Armor Jacket'], ['gear', 'Medkit'], ['gear', 'Grenade: Fragmentation'], ['programs', 'Browse']] as const)
          .map(([file, name], i) => ({ id: `g${i}`, ref: id(file, name), file, qty: 1 })),
      },
      type: 'pc', force: true,
    });
    await settle();
    const kitActor = gm.state.actors[kit.actorId] as any;
    const kitItems = ['weapons', 'armor', 'augmentations', 'gear', 'qualities', 'complexForms', 'lifestyles'].flatMap((l) => kitActor[l] || []);
    const unnamed = kitItems.filter((x: any) => !x.nameEn || !x.nameFr).map((x: any) => x.name);
    ok(kitItems.length >= 11 && !unnamed.length, `new character: names in both languages (${kitItems.length} items, missing: ${unnamed.join(', ')})`);
    const kitNames = kitItems.map((x: any) => x.nameEn);
    for (const n of ['Image Link', 'Hand Razors', 'High Pain Tolerance (2)', 'Editor', 'Low', 'Grenade: Fragmentation']) ok(kitNames.includes(n), `new character: English name « ${n} »`);
    // The creator's summary shows the actor built in the browser, without the server's names: same result there.
    const preview = buildActor({ ...legal, qualities: [{ id: 'q', catalogId: id('qualities', 'High Pain Tolerance'), level: 2 }], gear: [{ id: 'g', ref: id('armor', 'Armor Jacket'), file: 'armor', qty: 1 }, { id: 'h', ref: id('cyberware', 'Hand Razors'), file: 'cyberware', qty: 1 }, { id: 'e', ref: id('cyberware', 'Cybereyes Basic System'), file: 'cyberware', qty: 1 }] }, ctx).actor;
    const shown = [...preview.weapons, ...preview.armor, ...preview.augmentations, ...preview.qualities.filter((q) => q.catalogId)].map((x) => x.nameEn);
    for (const n of ['Armor Jacket', 'Hand Razors', 'Image Link', 'High Pain Tolerance (2)']) ok(shown.includes(n), `creation summary: English name « ${n} » (${shown.join(', ')})`);
    ok(kitActor.complexForms[0].target === 'File' && !kitActor.complexForms[0].notes, 'complex form target stored as a field');

    // Settings
    await gm.send('chargen/settings', { allowPlayers: false, startingKarmaBonus: 5 });
    await rejects(p2.send('chargen/saveDraft', { data: legal }), /creation is closed/, 'players blocked when creation is closed');
    await settle();
    ok(p2.state.chargen.settings.startingKarmaBonus === 5, 'settings visible to players');
    gm.close();
    p1.close();
    p2.close();
  } finally {
    srv.stop();
  }
}

unitTests();
subsystemTests();
vehicleModTests();
skillsoftTests();
metavariantTests();
i18nTests();
await serverTests();
console.log(failures ? `\n${failures} failed, ${passes} passed` : `\nOK — ${passes} checks`);
process.exit(failures ? 1 : 0);
