// Matrix stats of the gear catalog's commlinks and cyberdecks (data/catalog/gear.json), loaded on first use.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GearMatrixStats } from '../../shared/matrix.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
type Stats = NonNullable<ReturnType<GearMatrixStats>>;
let gearCatalog: Map<string, Stats> | null = null;

/** Matrix stats of a catalog gear entry (null: not a Matrix device, or no catalog: sheet ratings only). */
export const gearMatrixStats: GearMatrixStats = (catalogId) => {
  if (!gearCatalog) {
    gearCatalog = new Map();
    try {
      for (const g of JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog', 'gear.json'), 'utf8'))) if (g?.stats?.deviceRating) gearCatalog.set(g.id, g.stats);
    } catch {
      // no catalog
    }
  }
  return gearCatalog.get(catalogId) || null;
};
