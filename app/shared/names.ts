// Item names and categories in both languages. English is the stored text (`name`, `category`: what Chummer uses); French
// sits beside it (`nameFr`, `categoryFr`) and is picked when shown to a French reader. No Node or DOM APIs.
import type { BiName } from './types.ts';

interface CatalogNames {
  name?: string;
  nameFr?: string;
  category?: string;
  categoryFr?: string;
}
interface Named extends CatalogNames {
  nameEn?: string;
  categoryEn?: string;
}

/** Name of an item (stored or catalog) for log / error params: { fr, en } when they differ, each viewer reads their own. */
export function biName(it: Named | null | undefined): string | BiName {
  const fr = String(it?.nameFr || it?.name || '');
  const en = String(it?.nameEn || it?.name || it?.nameFr || '');
  return fr === en ? fr : { fr, en };
}

/** Name fields of a stored item from its catalog entry: English stored, both languages beside it. */
export function storedNames(e: CatalogNames, suffix = ''): { name: string; nameEn: string; nameFr: string } {
  const en = String(e.name || e.nameFr || '') + suffix;
  return { name: en, nameEn: en, nameFr: String(e.nameFr || e.name || '') + suffix };
}
/** Same for the category (nothing when the entry has none). */
export function storedCategory(e: CatalogNames): { category?: string; categoryEn?: string; categoryFr?: string } {
  const en = String(e.category || '');
  return en ? { category: en, categoryEn: en, categoryFr: String(e.categoryFr || en) } : {};
}

const same = (a: unknown, b: unknown): boolean => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * Items stored before English was the stored language: a name / category that is exactly the French one becomes the English
 * one. A name typed by someone matches neither and stays. Idempotent.
 */
export function storeEnglish(it: Named): void {
  if (it.nameEn && it.nameFr && it.name !== it.nameEn && same(it.name, it.nameFr)) it.name = it.nameEn;
  if (it.categoryEn && it.categoryFr && it.category !== it.categoryEn && same(it.category, it.categoryFr)) it.category = it.categoryEn;
}
