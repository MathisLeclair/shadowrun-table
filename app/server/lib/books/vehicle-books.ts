// The books the garage may use at a table (shared/garage.ts): those of its rulebook library, unless the GM switched them.
import fs from 'node:fs';
import { BOOKS_DIR } from './access.ts';
import { allowedFor, pdfFile, readLibrary } from './library.ts';
import { VEHICLE_BOOKS } from '../../../shared/garage.ts';
import type { ShopState, TableInfo, VehicleBook } from '../../../shared/types.ts';

/** On at this table. A demo table has no library: the core rules only, until its GM switches a book on. */
export function vehicleBooks(shop: Pick<ShopState, 'books'> | null | undefined, table: Pick<TableInfo, 'id' | 'demo'>): VehicleBook[] {
  const library = table.demo ? [] : readLibrary(BOOKS_DIR).books;
  return VEHICLE_BOOKS.filter((code) => shop?.books?.[code] ?? library.some((b) => b.code === code && allowedFor(b, table.id) && fs.existsSync(pdfFile(BOOKS_DIR, code))));
}
