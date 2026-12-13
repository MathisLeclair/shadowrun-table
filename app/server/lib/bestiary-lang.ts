// Seed bestiary in the table language. Pack templates are written in French; `<pack>/bestiary/<lang>/<file>.json`
// holds the text of `<pack>/bestiary/<file>.json` in another language, keyed by template id (stats are not repeated):
//   { [templateId]: { name?, concept?, description?, gmNotes?, npc?: { tactics?, loot? }, matrix?: { device?, programs? },
//     skills?|weapons?|armor?|gear?|…: { [itemId]: { name?, category?, notes?, spec?, range? } } } }
import fs from 'node:fs';
import path from 'node:path';
import type { Template } from '../../shared/types.ts';

/** Text of one template in another language. */
export interface TemplateText {
  name?: string;
  concept?: string;
  description?: string;
  gmNotes?: string;
  npc?: { tactics?: string; loot?: string };
  matrix?: { device?: string; programs?: string[] };
  [list: string]: unknown;
}
export type BestiaryText = Record<string, TemplateText>;

const TOP = ['name', 'concept', 'description', 'gmNotes'] as const;
const NESTED = { npc: ['tactics', 'loot'], matrix: ['device', 'programs'] } as const;
/** Template lists whose items carry text (matched by item id). */
export const TEXT_LISTS = ['skills', 'knowledge', 'weapons', 'armor', 'gear', 'vehicles', 'qualities', 'augmentations', 'spells', 'powers'] as const;
const ITEM_FIELDS = ['name', 'category', 'notes', 'spec', 'range'] as const;

/** `<seedDir>/bestiary/<lang>/<file>` for a pack file, or {} when the pack has no text in that language. */
export function readBestiaryText(dir: string, lang: string, file: string): BestiaryText {
  if (!lang || lang === 'fr') return {}; // the packs are written in French
  const f = path.join(dir, lang, file);
  if (!fs.existsSync(f)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch (err) {
    console.warn(`[combat] seed ${lang}/${file} unreadable: ${(err as Error).message}`);
    return {};
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Write the translated text into a template (mutated). With `original` (the pack template as first stored), only the
 * fields still equal to it change: a table seeded before the translation existed gets it, the GM's edits stay.
 * Returns the number of fields changed.
 */
export function applyTemplateText(t: Template, text: TemplateText | undefined, original?: Template): number {
  if (!isObj(text)) return 0;
  const tt = t as unknown as Loose;
  const orig = original as unknown as Loose | undefined;
  let n = 0;
  const set = (target: Loose, key: string, value: unknown, before: unknown) => {
    if (value === undefined || same(target[key], value)) return;
    if (orig && !same(target[key], before)) return; // edited since it was seeded
    if (target[key] === undefined) return; // only text the template has
    target[key] = Array.isArray(value) ? [...value] : value;
    n++;
  };
  for (const k of TOP) if (typeof text[k] === 'string') set(tt, k, text[k], orig?.[k]);
  for (const [k, fields] of Object.entries(NESTED)) {
    const src = text[k];
    const dst = tt[k];
    if (!isObj(src) || !isObj(dst)) continue;
    const before = isObj(orig?.[k]) ? (orig[k] as Loose) : undefined;
    for (const f of fields) set(dst, f, src[f], before?.[f]);
  }
  for (const k of TEXT_LISTS) {
    const src = text[k];
    const list = tt[k];
    if (!isObj(src) || !Array.isArray(list)) continue;
    const origList = Array.isArray(orig?.[k]) ? (orig[k] as Loose[]) : [];
    for (const item of list) {
      if (!isObj(item) || typeof item.id !== 'string' || !isObj(src[item.id])) continue;
      const tr = src[item.id] as Loose;
      const before = orig ? origList.find((o) => isObj(o) && o.id === item.id) : undefined;
      if (orig && !before) continue;
      for (const f of ITEM_FIELDS) if (typeof tr[f] === 'string') set(item, f, tr[f], before?.[f]);
    }
  }
  return n;
}
