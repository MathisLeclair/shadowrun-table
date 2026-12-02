// Runners at several tables (runner files, server/lib/runner-file.ts): a runner keeps one `runnerId` through every export
// and import, so a file finds the runner it updates. `runnerSync.summary` is what the runner looked like at its last
// export / import on this table: comparing it with now tells what changed here since (an update from the file would undo
// it), comparing the file with now tells what the file brings. Pure: server (actor/import) and client (import dialog).
import type { Actor } from './types.ts';

/** Lists whose items are counted (by id). */
export const SYNC_LISTS = ['weapons', 'armor', 'gear', 'augmentations', 'qualities', 'powers', 'spells', 'complexForms', 'vehicles', 'contacts', 'sins', 'lifestyles', 'martialArts'] as const;

export interface RunnerSummary {
  karma: number;
  karmaTotal: number;
  nuyen: number;
  /** `list:id` → item name. */
  items: Record<string, string>;
  /** History entry ids. */
  history: string[];
}

/** What the runner holds, for comparing (karma, nuyen, items by id, history entries). */
export function runnerSummary(a: Partial<Actor> | null | undefined): RunnerSummary {
  const items: Record<string, string> = {};
  for (const list of SYNC_LISTS) {
    for (const it of ((a as Record<string, unknown> | null | undefined)?.[list] as Array<{ id?: string; name?: string; nameEn?: string }> | undefined) || []) {
      if (it?.id) items[`${list}:${it.id}`] = String(it.nameEn || it.name || it.id);
    }
  }
  return {
    karma: Number(a?.karma) || 0,
    karmaTotal: Number(a?.karmaTotal) || 0,
    nuyen: Number(a?.nuyen) || 0,
    items,
    history: (a?.history || []).map((h) => h?.id).filter((x): x is string => !!x),
  };
}

export interface RunnerDiff {
  karma: number;
  karmaTotal: number;
  nuyen: number;
  /** Item names in `to` and not in `from`. */
  added: string[];
  /** Item names in `from` and not in `to`. */
  removed: string[];
  /** History entries in `to` and not in `from`. */
  history: number;
}

/** From `from` to `to`: karma / nuyen deltas, items gained / lost, new history entries. */
export function runnerDiff(from: RunnerSummary, to: RunnerSummary): RunnerDiff {
  const had = new Set(from.history);
  return {
    karma: to.karma - from.karma,
    karmaTotal: to.karmaTotal - from.karmaTotal,
    nuyen: to.nuyen - from.nuyen,
    added: Object.keys(to.items).filter((k) => !(k in from.items)).map((k) => to.items[k]),
    removed: Object.keys(from.items).filter((k) => !(k in to.items)).map((k) => from.items[k]),
    history: to.history.filter((id) => !had.has(id)).length,
  };
}

export const diffIsEmpty = (d: RunnerDiff): boolean => !d.karma && !d.karmaTotal && !d.nuyen && !d.added.length && !d.removed.length && !d.history;

/**
 * What changed on this table since the runner's last export / import here, that an update from a file would undo: karma,
 * nuyen, items (null: never synced, or nothing to undo). History entries made here are kept by the update (merged).
 */
export function localChanges(a: Partial<Actor> & { runnerSync?: { summary?: RunnerSummary } }): RunnerDiff | null {
  const base = a.runnerSync?.summary;
  if (!base) return null;
  // History is merged on update (nothing lost there): only karma, nuyen and items can be undone.
  const d = { ...runnerDiff(base, runnerSummary(a)), history: 0 };
  return diffIsEmpty(d) ? null : d;
}
