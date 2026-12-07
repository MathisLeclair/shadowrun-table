// Command palette (#210): how each kind of result opens. Owned by the core, like registry.ts: each module exports the
// kinds of its own results (from its search.ts), gathered here. A kind's entries are built by lib/search-index.ts.
import { sheetSearchKinds } from './sheet/search.ts';
import { combatSearchKinds } from './combat/search.ts';
import { campaignSearchKinds } from './campaign/search.ts';
import { notesSearchKinds } from './notes/search.ts';
import { mapSearchKinds } from './map/search.ts';
import { shopSearchKinds } from './shop/search.ts';
import { booksSearchKinds } from './books/search.ts';
import type { SearchKind } from '../lib/search-index.ts';

export const searchKinds: Record<string, SearchKind> = {
  ...sheetSearchKinds,
  ...combatSearchKinds,
  ...campaignSearchKinds,
  ...notesSearchKinds,
  ...mapSearchKinds,
  ...shopSearchKinds,
  ...booksSearchKinds,
};
