// Creator qualities step: tag labels (catalog qualities.json `stats.tags`, built by tools/lib/quality-tags.ts) and the
// books that add qualities (description + where their qualities sections start, printed pages).
import { tk } from '../../lib/i18n.ts';

/** Tag id → English label (translated with t()), in display order. */
export const QUALITY_TAG_LABELS: Array<[string, string]> = [
  ['social', tk('tag::Social')],
  ['combat', tk('Combat')],
  ['melee', tk('Melee')],
  ['ranged', tk('Ranged')],
  ['martialArts', tk('Martial Arts')],
  ['attributes', tk('Attributes')],
  ['physical', tk('Physical & senses')],
  ['skills', tk('Skills & knowledge')],
  ['adept', tk('Adept')],
  ['magician', tk('Magician')],
  ['technomancer', tk('Technomancer')],
  ['matrix', tk('Matrix')],
  ['rigger', tk('Rigger & vehicles')],
  ['gear', tk('Gear')],
  ['cyberware', tk('Cyberware')],
  ['metahuman', tk('Metahuman')],
  ['health', tk('Mental & health')],
  ['background', tk('Background')],
];
export const QUALITY_TAG_LABEL: Record<string, string> = Object.fromEntries(QUALITY_TAG_LABELS);

/** Tags of a catalog quality. */
export const qualityTagsOf = (q: { stats?: { tags?: unknown } | null }): string[] => (Array.isArray(q.stats?.tags) ? (q.stats.tags as string[]) : []);

/** True when the quality carries every selected tag. */
export const hasAllTags = (q: { stats?: { tags?: unknown } | null }, tags: string[]): boolean => {
  if (!tags.length) return true;
  const own = qualityTagsOf(q);
  return tags.every((t) => own.includes(t));
};

export interface QualityBookSection {
  /** Printed page where the section starts. */
  page: number;
  label: string;
}
export interface QualityBookInfo {
  desc: string;
  /** Where the book's qualities are; absent = the first page of its qualities in the catalog. */
  sections?: QualityBookSection[];
}

/** Books that add qualities (catalog `source` codes). */
export const QUALITY_BOOKS: Record<string, QualityBookInfo> = {
  SR5: { desc: tk('The core list: positive and negative qualities for every kind of runner.'), sections: [{ page: 71, label: tk('Qualities') }] },
  RF: {
    desc: tk('The largest list: background and life qualities (rank, fame, education, debts), metagenic SURGE traits and changelings, the Infected.'),
    sections: [
      { page: 145, label: tk('pl::Positive') },
      { page: 151, label: tk('Negative') },
      { page: 103, label: tk('SURGE') },
      { page: 136, label: tk('Infected') },
    ],
  },
  CA: { desc: tk('Face and con-artist qualities: looks, persuasion, social pressure, prejudice and favoritism.'), sections: [{ page: 150, label: tk('Qualities') }] },
  CF: {
    desc: tk('Augmentation qualities (biocompatibility, phenotypic variations, cyberpsychosis) and drug and addiction qualities.'),
    sections: [
      { page: 54, label: tk('Augmentation') },
      { page: 157, label: tk('Drugs') },
    ],
  },
  DT: {
    desc: tk('Qualities for deckers and Matrix specialists, and qualities for A.I. characters.'),
    sections: [
      { page: 44, label: tk('Matrix') },
      { page: 146, label: tk('A.I.') },
    ],
  },
  KC: {
    desc: tk('Matrix qualities for deckers, technomancer qualities, resonant and dissonant streams.'),
    sections: [
      { page: 76, label: tk('Matrix') },
      { page: 89, label: tk('Resonant streams') },
      { page: 96, label: tk('Technomancer') },
      { page: 132, label: tk('Dissonant streams') },
    ],
  },
  FA: {
    desc: tk('Magic mastery qualities for magicians and adepts, and blood crystal qualities.'),
    sections: [
      { page: 31, label: tk('Mastery') },
      { page: 132, label: tk('Blood crystals') },
    ],
  },
  SG: {
    desc: tk('Adept Ways and spirit-related qualities.'),
    sections: [
      { page: 176, label: tk('Adept Ways') },
      { page: 199, label: tk('Spirits') },
    ],
  },
  RG: {
    desc: tk('Combat qualities (defenders, sharpshooters, martial artists), and qualities for space and radiation.'),
    sections: [
      { page: 127, label: tk('Combat') },
      { page: 169, label: tk('Space') },
    ],
  },
  SL: {
    desc: tk('Corporate security and military qualities.'),
    sections: [
      { page: 126, label: tk('CorpSec') },
      { page: 181, label: tk('Military') },
    ],
  },
  HT: {
    desc: tk('Assassin qualities, and the Sukuyan Infected.'),
    sections: [
      { page: 191, label: tk('Assassins') },
      { page: 127, label: tk('Infected') },
    ],
  },
  BTB: {
    desc: tk('Qualities for criminals: special modifications, matrix reflexes, hard luck, dead SINs.'),
    sections: [
      { page: 160, label: tk('Qualities') },
      { page: 139, label: tk('Lifestyle') },
    ],
  },
  DTR: {
    desc: tk('Free insect spirits as characters, and qualities for the Infected.'),
    sections: [
      { page: 151, label: tk('Insect spirits') },
      { page: 163, label: tk('Infected') },
    ],
  },
  TCT: { desc: tk('Ork and troll qualities: community, heritage, trog life.') },
  R5: { desc: tk('Rigger qualities: driving, piloting, mechanics.') },
  AP: { desc: tk('Assassin codes and called-shot mastery.') },
  BB: { desc: tk('Medical qualities: healers, illness, pregnancy, old age.') },
  HS: { desc: tk('Drake qualities.') },
  NF: { desc: tk('Contact network qualities, stolen gear, Candle in the Darkness.') },
  SAG: { desc: tk('Arcology Tantrum and People’s SIN (German-only book).') },
  SASS: { desc: tk('Education qualities.') },
  TSG: { desc: tk('Busted cyberware.') },
};
