// Seed bestiary in the table language: node tools/test-bestiary-lang.ts  (port 3715, exit code != 0 on failure)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeTemplate } from '../server/modules/30-combat.ts';
import { applyTemplateText, TEXT_LISTS } from '../server/lib/bestiary-lang.ts';
import type { BestiaryText } from '../server/lib/bestiary-lang.ts';
import type { Template } from '../shared/types.ts';
import { startServer, login, client, settle } from './test-client.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SR_TEST_PORT) || 3715;
const DIR = path.join(ROOT, 'data', 'packs', 'blank', 'bestiary');

let failures = 0;
let passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗', msg);
  }
}

const pack: Template[] = JSON.parse(fs.readFileSync(path.join(DIR, 'generic.json'), 'utf8'));
const en: BestiaryText = JSON.parse(fs.readFileSync(path.join(DIR, 'en', 'generic.json'), 'utf8'));
const byId = new Map(pack.map((t) => [t.id, t]));

// --- The English text covers the pack and points at real items
for (const t of pack) ok(typeof en[t.id]?.name === 'string' || /^[\x20-\x7e]+$/.test(t.name), `${t.id}: English name`);
for (const [id, text] of Object.entries(en)) {
  const t = byId.get(id) as unknown as Record<string, unknown> | undefined;
  ok(t, `${id}: template exists in the pack`);
  if (!t) continue;
  for (const k of TEXT_LISTS) {
    const items = text[k] as Record<string, unknown> | undefined;
    if (!items) continue;
    const ids = new Set(((t[k] as { id: string }[]) || []).map((it) => it.id));
    for (const itemId of Object.keys(items)) ok(ids.has(itemId), `${id}.${k}.${itemId}: item exists in the pack`);
  }
}
const accented = JSON.stringify(en).match(/[^"]*[éèàùâêîôûçœÉ][^"]*/g) || [];
ok(accented.length === 0, `no French left in the English text: ${accented.slice(0, 3).join(' | ')}`);

// --- applyTemplateText: fresh template, then a stored one the GM edited
{
  const fresh = sanitizeTemplate(byId.get('tpl_ic_killer'), { id: 'tpl_ic_killer' });
  applyTemplateText(fresh, en.tpl_ic_killer);
  ok(fresh.name === 'Killer IC', `fresh template translated (${fresh.name})`);
  ok(fresh.weapons?.[0]?.name === 'Matrix attack' && fresh.weapons?.[0]?.category === 'IC', 'item text translated');
  ok(fresh.attributes?.REA === 5 && fresh.weapons?.[0]?.damage === '6M', 'stats untouched');

  const original = sanitizeTemplate(byId.get('tpl_street_thug'), { id: 'tpl_street_thug' });
  const stored = structuredClone(original);
  stored.name = 'Bob the thug';
  (stored.weapons || [])[0].name = 'Lead pipe';
  const n = applyTemplateText(stored, en.tpl_street_thug, original);
  ok(stored.name === 'Bob the thug' && stored.weapons?.[0]?.name === 'Lead pipe', 'GM edits kept');
  ok(stored.description === en.tpl_street_thug.description && n > 0, 'unedited text translated');
  ok(applyTemplateText(stored, en.tpl_street_thug, original) === 0, 'idempotent');
}

// --- Server: English and French blank tables, and an English table seeded in French before this change
const oldState = {
  version: 1,
  config: { gmPassword: 'lazarus', campaignName: 'Old', lang: 'en' },
  users: {}, actors: {}, log: [],
  bestiary: Object.fromEntries(pack.map((t) => [t.id, sanitizeTemplate(t, { id: t.id })])),
};
oldState.bestiary.tpl_ghoul.name = 'Barrens ghoul';
const srv = await startServer({
  port: PORT,
  tables: [
    { id: 'en', name: 'EN', pack: 'blank', lang: 'en', gmPassword: 'lazarus' },
    { id: 'fr', name: 'FR', pack: 'blank', lang: 'fr', gmPassword: 'lazarus' },
    { id: 'old', name: 'Old', pack: 'blank', lang: 'en', gmPassword: 'lazarus', state: oldState },
  ],
});
try {
  const gm = async (table: string) => client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus', table }), { table });
  const [gEn, gFr, gOld] = await Promise.all([gm('en'), gm('fr'), gm('old')]);
  await settle();
  const b = (c: typeof gEn) => c.state.bestiary as Record<string, Template>;
  ok(b(gEn).tpl_street_thug?.name === 'Street thug', `en table: English name (${b(gEn).tpl_street_thug?.name})`);
  ok(b(gEn).tpl_ic_black?.description?.startsWith('The most dangerous IC'), 'en table: English description');
  ok(b(gEn).tpl_combat_decker?.matrix?.programs?.includes('Hammer'), 'en table: English program names');
  ok(b(gEn).tpl_street_thug?.folder === 'Gangs', 'en table: stored folder kept (translated on display)');
  ok(b(gFr).tpl_street_thug?.name === 'Voyou de rue', `fr table: French name (${b(gFr).tpl_street_thug?.name})`);
  ok(b(gOld).tpl_street_thug?.name === 'Street thug', 'old en table: seeded template translated');
  ok(b(gOld).tpl_ghoul?.name === 'Barrens ghoul' && b(gOld).tpl_ghoul?.concept === 'Infected metahuman (HMHVV)', 'old en table: GM name kept, rest translated');
  for (const c of [gEn, gFr, gOld]) c.close();
} finally {
  srv.stop();
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
