// 3D vehicle packs from the command line (Node only). See docs/modules/vehicle-packs.md.
//   node tools/vehicle-pack.ts check <folder>            errors and warnings; exit code 1 when the pack is refused
//   node tools/vehicle-pack.ts build <folder> [out.zip]  checks, then writes the zip (default: <id>-<version>.zip here)
// The checks are the server's own (server/lib/vehicle-packs/validate.ts): what passes here can be uploaded in /admin.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatSource } from '../client/i18n/format.ts';
import { checkPack, packFiles } from '../server/lib/vehicle-packs/validate.ts';
import { writeZipFile } from '../server/lib/zip.ts';
import { CHECKSUMS_FILE } from '../shared/vehicle-packs.ts';

const [cmd, folder, out] = process.argv.slice(2);
if (!['check', 'build'].includes(cmd) || !folder) {
  console.error('Usage: node tools/vehicle-pack.ts check <folder>\n       node tools/vehicle-pack.ts build <folder> [out.zip]');
  process.exit(2);
}
const dir = path.resolve(folder);
if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
  console.error(`Not a folder: ${dir}`);
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appVersion = String(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || '');

const mb = (n: number): string => `${(n / 1e6).toFixed(1)} MB`;
const r = await checkPack(dir, { appVersion, checksums: cmd === 'check' });
for (const level of ['error', 'warning'] as const) for (const i of r.issues) if (i.level === level) console.log(`${level === 'error' ? 'ERROR  ' : 'warning'}  ${formatSource(i.key, i.params)}`);
const m = r.manifest;
if (!m) {
  console.log(`\n${r.issues.filter((i) => i.level === 'error').length} error(s): this pack would be refused.`);
  process.exit(1);
}
const heaviest = r.models.reduce((a, b) => (b.bytes > a.bytes ? b : a));
const densest = r.models.reduce((a, b) => (b.triangles > a.triangles ? b : a));
console.log(`\n${m.name} (${m.id}) ${m.version}: ${r.models.length} model(s), ${r.files.length} files, ${mb(r.bytes)}`);
console.log(`Heaviest: ${heaviest.id}, ${mb(heaviest.bytes)}. Most detailed: ${densest.id}, ${densest.triangles} triangles.`);

if (cmd === 'build') {
  const zip = path.resolve(out || `${m.id}-${m.version}.zip`);
  if (zip.startsWith(dir + path.sep)) {
    console.error('Write the zip outside the pack’s folder.');
    process.exit(2);
  }
  // Files pack.json does not name are left out (a warning said so).
  const used = packFiles(m, r.files.map((f) => f.rel));
  const files = r.files.filter((f) => used.has(f.rel));
  const sums = { algorithm: 'sha256', files: Object.fromEntries(files.map((f) => [f.rel, f.sha256])) };
  const { bytes } = await writeZipFile(zip, [...files.map((f) => ({ name: f.rel, file: f.file })), { name: CHECKSUMS_FILE, data: JSON.stringify(sums, null, 1) }]);
  console.log(`Wrote ${zip} (${mb(bytes)}).`);
} else console.log('This pack is fine.');
