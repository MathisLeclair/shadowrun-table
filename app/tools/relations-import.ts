// Merge a relationship board file into a table's state.json while the server is STOPPED (the running server keeps its
// state in memory and would overwrite the file). Same merge as the GM's « Import » (relations/import): cards by id or by
// what they point to (refs may give a name), links by id or same ends + kind, reveals never imported.
//
//   node tools/relations-import.ts --state <path/to/state.json> --file <board.json> [--dry-run]
//
// Writes a backup next to the state file first (state.json.relations-<date>.bak), then the new state atomically.
// See docs/modules/relations.md « Import and export ».
import fs from 'node:fs';
import path from 'node:path';
import { importBoard } from '../server/modules/74-relations.ts';
import type { TableState } from '../shared/types.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const statePath = arg('state');
const filePath = arg('file');
const dryRun = process.argv.includes('--dry-run');
if (!statePath || !filePath) {
  console.error('Usage: node tools/relations-import.ts --state <state.json> --file <board.json> [--dry-run]');
  process.exit(2);
}

const state = JSON.parse(fs.readFileSync(statePath, 'utf8')) as TableState;
const board = JSON.parse(fs.readFileSync(filePath, 'utf8'));
let n = 0;
const stamp = Date.now().toString(36);
const uid = (prefix: string) => `${prefix}_${stamp}${(n++).toString(36).padStart(3, '0')}`;
const report = importBoard(state, board, { uid, now: Date.now() });

console.log(`Cards: ${report.added} added, ${report.updated} updated. Links: ${report.linksAdded} added, ${report.linksUpdated} updated.`);
if (report.unresolved.length) console.log(`Not found in the table (kept as free cards): ${report.unresolved.join(', ')}`);
if (report.skipped.length) console.log(`Skipped:\n  ${report.skipped.join('\n  ')}`);

if (dryRun) {
  console.log('Dry run: nothing written.');
  process.exit(0);
}
const backup = `${statePath}.relations-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
fs.copyFileSync(statePath, backup);
const tmp = path.join(path.dirname(statePath), `.state.json.${process.pid}.tmp`);
fs.writeFileSync(tmp, JSON.stringify(state));
fs.renameSync(tmp, statePath);
console.log(`Written ${statePath} (backup: ${path.basename(backup)}).`);
