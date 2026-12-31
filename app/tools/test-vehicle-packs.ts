// 3D vehicle pack tests: node tools/test-vehicle-packs.ts  (port 3990 or SR_TEST_PORT, exit code ≠ 0 on failure). No real model is needed:
// the packs are made here, a few hundred bytes each.
// 1) names → catalogue entry / drone / model (pure).  2) tools/vehicle-pack.ts.  3) on an isolated server: install,
// replace, refuse, order, access per table, file addresses, what the views show (card, tokens, displays), paint, remove, restart.
// Also pure: the description file of a model, the heading of a token, where weapon mounts sit and how far their guns turn.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { client, login, settle, startServer } from './test-client.ts';
import { matchVehicle } from '../shared/vehicle-match.ts';
import { checkManifest, compareVersions, modelOf, packPath, resolveModels } from '../shared/vehicle-packs.ts';
import type { PackIssue, PackManifest, TablePacks } from '../shared/vehicle-packs.ts';
import type { Vehicle, VehicleMod } from '../shared/types.ts';
import { pathHeading, turnTowards } from '../shared/heading.ts';
import { readCabin, seatAt } from '../shared/interiors.ts';
import { metres, readInfo } from '../client/modules/vehicle3d/info.ts';
import { aimGun, pieces } from '../client/modules/vehicle3d/mount-layout.ts';
import { ARC_STEPS, hiddenGuns, placeChoices, placeMounts, readParts, readPlaces } from '../shared/mount-places.ts';
import { newMount } from '../shared/mounts.ts';
import { writeZipFile } from '../server/lib/zip.ts';
import type { ZipItem } from '../server/lib/zip.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
let passes = 0;
function ok(cond: unknown, msg: string): void {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗ ' + msg);
  }
}
const same = (a: unknown, b: unknown, msg: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} — got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);

const catalog = JSON.parse(fs.readFileSync(path.join(APP, 'data/catalog/vehicles.json'), 'utf8')) as Array<{ id: string; name: string; nameFr?: string }>;
const idOf = (name: string): string => catalog.find((x) => x.name === name)!.id;
const ROADMASTER = idOf('Ares Roadmaster (Armored Transport)');
const NIGHTWING = idOf('Artemis Industries Nightwing (Glider)');
const DOBERMAN = idOf('GM-Nissan Doberman (Medium)');

// ---------------------------------------------------------------------------------------------------------------------
console.log('names');
{
  const by = (v: Parameters<typeof matchVehicle>[0]) => {
    const m = matchVehicle(v, catalog);
    return m ? `${m.by}: ${m.entry.name}` : null;
  };
  same(by({ catalogId: NIGHTWING.toUpperCase(), name: 'Whatever' }), 'id: Artemis Industries Nightwing (Glider)', 'catalogue id first');
  same(by({ name: 'ares roadmaster  (Armored transport)' }), 'name: Ares Roadmaster (Armored Transport)', 'exact name, case and spacing ignored');
  same(by({ name: 'Ares Roadmaster (Transport blindé)' }), 'name: Ares Roadmaster (Armored Transport)', 'exact French name');
  same(by({ name: 'Artemis Industries Nightwing' }), 'base: Artemis Industries Nightwing (Glider)', 'the parenthesis is ignored');
  same(by({ name: 'Artemis Industries Nightwing (Jane)' }), 'base: Artemis Industries Nightwing (Glider)', 'whatever is in it');
  same(by({ name: 'MCT Seven (Dirty)' }), 'base: MCT Seven (Dirty) (Small)', 'two parentheses: only the last one is dropped');
  same(by({ name: 'Kamow Ka-226 Sergej' }), 'name: Kamow Ka-226 Sergej', 'a variant in parentheses does not hide the plain vehicle');
  same(by({ name: 'Kamow Ka-226 Sergej (blue)' }), 'base: Kamow Ka-226 Sergej', 'nor when the sheet adds its own');
  same(by({ name: 'MCT Seven' }), null, 'seven drones share this name: nothing');
  same(by({ name: 'Cyberspace Designs Dragonfly' }), null, 'two drones share this name: nothing');
  same(by({ name: 'Vi’s Nightwing' }), 'word: Artemis Industries Nightwing (Glider)', 'distinctive last word');
  same(by({ name: 'Old Doberman (rusty)' }), 'word: GM-Nissan Doberman (Medium)', 'last word before the parenthesis');
  same(by({ name: 'My Commuter' }), null, 'two « Commuter »: the last word must be unique');
  same(by({ name: 'Steel Lynx' }), null, 'short last words say nothing');
  same(by({ name: 'Homebrew Hovertank' }), null, 'unknown vehicle');
  same(by({}), null, 'no name');
  // Every entry is found by its own name, its French name and without its type (unless two entries share that name).
  const lost = catalog.filter((x) => matchVehicle({ name: x.name }, catalog)?.entry.name !== x.name);
  same(lost.map((x) => x.name), [], 'every catalogue name finds its entry');
  const wrong = catalog.filter((x) => {
    const m = matchVehicle({ name: x.name.replace(/\s*\([^()]*\)$/, '') }, catalog);
    return m && m.entry !== x && m.by !== 'name';
  });
  same(wrong.map((x) => x.name), [], 'a shortened name never finds another vehicle');

  const { catalogDrone } = await import('../server/lib/vehicles.ts');
  const drone = (name: string, catalogId?: string) => catalogDrone({ name, catalogId } as Vehicle);
  same([drone('Artemis Industries Nightwing'), drone('GM-Nissan Doberman'), drone('x', DOBERMAN), drone('Homebrew Hovertank')], [false, true, true, null], 'drone or not: same matching');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('models');
{
  const pack = (id: string, vehicles: Array<Partial<PackManifest['vehicles'][number]>>) => ({ id, vehicles: vehicles.map((v, i) => ({ id: `m${i}`, name: 'x', model: `${id}.glb`, ...v })) });
  const core = pack('core', [{ catalogue: [ROADMASTER], mounts: 'm.json' }, { catalogue: [NIGHTWING, DOBERMAN] }]);
  const mine = pack('mine', [{ catalogue: [ROADMASTER] }, { names: ['Hover  Tank', 'Bob’s Nightwing'] }]);
  const pick = (v: Parameters<typeof modelOf>[0], ...packs: Array<typeof core>) => modelOf(v, resolveModels(packs), catalog);
  same(pick({ name: 'Ares Roadmaster' }, core, mine)?.pack, 'core', 'first pack wins');
  const m = pick({ name: 'Ares Roadmaster' }, mine, core);
  ok(m?.pack === 'mine' && !m.mounts, 'the other way round too, and its mounts are not borrowed');
  same(resolveModels([mine, core]).map((x) => [x.pack, x.id, x.catalogue?.length ?? 0]), [['mine', 'm0', 1], ['mine', 'm1', 0], ['core', 'm1', 2]], 'a model that wins nothing is not listed');
  same(pick({ name: 'HOVER tank' }, core, mine)?.id, 'm1', 'homebrew name, case and spacing ignored');
  same(pick({ name: 'Hover Tank 2' }, core, mine), null, 'but nothing else');
  same(pick({ name: 'Bob’s Nightwing' }, core, mine)?.pack, 'mine', 'a homebrew name beats the « last word » guess of a pack placed before');
  same(pick({ name: 'Ann’s Nightwing' }, core, mine)?.pack, 'core', 'the guess still works for others');
  same(pick({ name: 'x', catalogId: DOBERMAN }, core)?.id, 'm1', 'by catalogue id');

  ok(packPath('models/a-1.v2_b.glb') && packPath('LICENSE'), 'good paths');
  for (const p of ['../a.glb', '/a.glb', 'a//b.glb', 'a/../b.glb', './a.glb', 'a\\b.glb', '.hidden.json', 'a./b.glb', 'con.json', 'a/NUL.glb', 'é.glb', 'a b.glb', 'a.glb:x.json', 'a/b/c/d/e.glb', 'c:/a.glb', '']) ok(!packPath(p), `bad path ${p}`);
  ok(compareVersions('1.10.0', '1.9') > 0 && compareVersions('1.0', '1.0.0') === 0 && compareVersions('0.9', '1.0') < 0, 'versions');
}

// ---------------------------------------------------------------------------------------------------------------------
// Tiny packs
// ---------------------------------------------------------------------------------------------------------------------
type Json = Record<string, unknown>;
/** A .glb with one triangle. */
function glb(extra: Json = {}, { triangles = 1 }: { triangles?: number } = {}): Buffer {
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }], accessors: [{ bufferView: 0, componentType: 5126, count: triangles * 3, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], ...extra,
  }));
  const pad = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + pad.length + 8 + 36, 8);
  head.writeUInt32LE(pad.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const bin = Buffer.alloc(8 + 36);
  bin.writeUInt32LE(36, 0);
  bin.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, pad, bin]);
}
function webp(w = 4, h = 4): Buffer {
  const b = Buffer.alloc(34);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(26, 4);
  b.write('WEBPVP8L', 8, 'latin1');
  b.writeUInt32LE(14, 16);
  b[20] = 0x2f;
  b.writeUInt32LE((w - 1) | ((h - 1) << 14), 21);
  return b;
}
type Files = Record<string, Buffer | string>;
const manifest = (over: Json = {}): string => JSON.stringify({ format: 1, id: 'tiny', name: 'Tiny pack', version: '1.0.0', author: 'Test', licence: 'CC0', vehicles: [{ id: 'truck', name: 'Truck', catalogue: [ROADMASTER], model: 'models/truck.glb' }], ...over });
/** A complete pack. */
const full = (over: Json = {}, files: Files = {}): Files => ({
  'pack.json': manifest({
    parts: 'parts/parts.json',
    vehicles: [
      { id: 'truck', name: 'Truck', note: 'A truck', catalogue: [ROADMASTER], model: 'models/truck.glb', info: 'models/truck.json', token: 'tokens/truck.webp', thumb: 'thumbs/truck.webp', mounts: 'mounts/truck.json' },
      { id: 'wing', name: 'Wing', catalogue: [NIGHTWING], names: ['Paper Plane'], model: 'models/wing.glb' },
    ],
    ...over,
  }),
  'models/truck.glb': glb(), 'models/truck.json': '{"seats":{}}', 'models/wing.glb': glb({ asset: { version: '2.0', generator: 'wing' } }),
  'tokens/truck.webp': webp(), 'thumbs/truck.webp': webp(8, 8), 'mounts/truck.json': '{"slots":[]}',
  'parts/parts.json': '{"gun":{}}', 'parts/gun.glb': glb(), 'CREDITS.md': '# Credits\n<script>alert(1)</script>\n', ...files,
});
const modelOnly = (over: Json = {}, files: Files = {}): Files => ({ 'pack.json': manifest(over), 'models/truck.glb': glb({ asset: { version: '2.0', generator: 'mine' } }), ...files });

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-packs-'));
let nZip = 0;
async function zipOf(files: Files, patch?: (zip: Buffer) => Buffer | void, prefix = ''): Promise<Buffer> {
  const file = path.join(TMP, `${nZip++}.zip`);
  await writeZipFile(file, Object.entries(files).map(([name, data]): ZipItem => ({ name: prefix + name, data })));
  const buf = fs.readFileSync(file);
  return patch?.(buf) || buf;
}
/** Offset of an entry in the zip's central directory. */
function central(zip: Buffer, name: string): number {
  const n = Buffer.from(name);
  for (let i = zip.indexOf('PK\x01\x02', 0, 'latin1'); i >= 0; i = zip.indexOf('PK\x01\x02', i + 1, 'latin1')) if (zip.subarray(i + 46, i + 46 + n.length).equals(n)) return i;
  throw new Error(`no ${name} in the zip`);
}
const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const sums = (files: Files): Files => ({ ...files, 'checksums.json': JSON.stringify({ algorithm: 'sha256', files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha(v)])) }) });

// ---------------------------------------------------------------------------------------------------------------------
console.log('pack.json');
{
  const errors = (over: Json) => checkManifest(JSON.parse(manifest(over))).issues.filter((i) => i.level === 'error').map((i) => i.key);
  same(errors({}), [], 'valid');
  const v = { id: 'a', name: 'A', model: 'a.glb', names: ['A'] };
  for (const [what, over] of Object.entries<Json>({
    'no format': { format: undefined }, 'newer format': { format: 2 }, 'bad id': { id: '../x' }, 'capital id': { id: 'Tiny' }, 'no name': { name: '' }, 'bad version': { version: '1/2' }, 'bad needsApp': { needsApp: 'new' },
    'no vehicles': { vehicles: [] }, 'no model': { vehicles: [{ ...v, model: undefined }] }, 'wrong type': { vehicles: [{ ...v, model: 'a.obj' }] }, 'path outside': { vehicles: [{ ...v, model: '../a.glb' }] },
    'for no vehicle': { vehicles: [{ ...v, names: undefined }] }, 'bad catalogue id': { vehicles: [{ ...v, catalogue: ['bulldog'] }] }, 'id twice': { vehicles: [v, { ...v, names: ['B'] }] },
    'vehicle twice': { vehicles: [v, { ...v, id: 'b', names: [' a '] }] }, 'names not a list': { vehicles: [{ ...v, names: 'A' }] }, 'parts not json': { parts: 'parts.glb' },
  })) ok(errors(over).length === 1, `refused: ${what} — ${JSON.stringify(errors(over))}`);
  const warns = checkManifest(JSON.parse(manifest({ licence: 'to be decided', needsApp: '99.0.0', author: '' })), { appVersion: '1.0.0' });
  ok(warns.manifest && warns.issues.length === 3 && warns.issues.every((i) => i.level === 'warning'), 'no licence, no author, newer app: warnings');
  ok(checkManifest(JSON.parse(manifest({ needsApp: '' }))).issues.length === 0, 'empty needsApp = none');
  same(checkManifest(JSON.parse(manifest({ evil: 1 }))).manifest && 'evil' in checkManifest(JSON.parse(manifest({ evil: 1 }))).manifest!, false, 'unknown fields dropped');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('tools/vehicle-pack.ts');
const tool = (...args: string[]) => new Promise<{ code: number; out: string }>((res) =>
  execFile(process.execPath, [...process.execArgv, 'tools/vehicle-pack.ts', ...args], { cwd: APP }, (err, stdout, stderr) => res({ code: err ? Number(err.code) || 1 : 0, out: stdout + stderr })));
const folder = (name: string, files: Files): string => {
  const dir = path.join(TMP, name);
  for (const [f, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), data);
  }
  return dir;
};
const builtZip = path.join(TMP, 'built.zip');
{
  const good = folder('good', full({}, { 'notes.json': '{}', '.DS_Store': 'x', 'checksums.json': '{"old":1}' }));
  const [check, build, bad, usage] = await Promise.all([
    tool('check', folder('fine', full())), tool('build', good, builtZip),
    tool('check', folder('bad', { ...full(), 'models/truck.glb': 'nope', 'tokens/truck.webp': 'nope', 'run.js': '1' })), tool('what'),
  ]);
  ok(check.code === 0 && /2 model\(s\), 10 files/.test(check.out), `check: ${check.out}`);
  ok(build.code === 0 && /notes\.json/.test(build.out) && fs.existsSync(builtZip), `build, unused file named: ${build.out}`);
  ok(bad.code === 1 && /run\.js/.test(bad.out), `check fails: ${bad.out}`);
  ok(usage.code === 2 && /Usage/.test(usage.out), 'usage');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('description file, heading');
{
  const empty = readInfo(null);
  same([empty.seats, empty.acts, empty.aim, empty.scale, empty.water], [[], [], null, 1, null], 'nothing given: nothing shown');
  same([readInfo([1]), readInfo('x')], [empty, empty], 'not an object: same');
  const i = readInfo({
    seats: { Driver: [[0, 1, 0], [0, 1, 2]], Broken: [[0, 'x', 0], [0, 1, 2]], Here: [[1, 1, 1], [1, 1, 1]] },
    lights: [[0, 1, 0, 4], [0, 1], [0, 1, 0, -3]],
    acts: [['door', 'Open door', 'Close door', null], ['door', 'Twice', 'Twice'], ['', 'x', 'y'], 5],
    clash: [['a', 'b'], ['a', 'a'], ['a']], spin: [['rotor', 'z', 4], ['rotor', 'w', 4], ['rotor', 'x', 'fast']], spinLabel: ['Start', 'Stop'],
    aim: { node: 'turret', label: 'Turn turret', range: [70, -70] }, scale: 0.25, sky: true, water: 0.6, show: { mod_x: ['ABC'] },
  });
  same(i.seats, [{ label: 'Driver', eye: [0, 1, 0], at: [0, 1, 2] }], 'seats: the malformed ones are left out');
  same([i.lights.length, i.acts, i.clash], [1, [{ id: 'door', on: 'Open door', off: 'Close door' }], [['a', 'b']]], 'lights, moving parts');
  same(i.spin, [{ node: 'rotor', axis: 'Y', rate: 4 }], 'spin: up is z in the file, y in the model');
  same([i.aim, i.scale, i.sky, i.water, i.show], [{ node: 'turret', label: 'Turn turret', min: -180, max: 180 }, 0.25, true, 0.6, { mod_x: ['abc'] }], 'aim (bad range: all around) and the rest');
  same([readInfo({ scale: 0 }).scale, readInfo({ scale: Infinity }).scale], [1, 1], 'bad scale: 1');
  same([metres(4.52), metres(0.32), metres(0.012)], ['4.5 m', '32 cm', '12 mm'], 'sizes');

  same([[[0, 0], [3, 0]], [[0, 0], [0, 3]], [[3, 0], [0, 0]], [[0, 3], [0, 0]], [[0, 0], [2, 2]]].map((p) => pathHeading(p)), [0, 90, 180, 270, 45], 'headings');
  same([pathHeading([[1, 1]]), pathHeading([[1, 1], [1, 1]]), pathHeading([])], [null, null, null], 'no move, no heading');
  same(pathHeading([[0, 0], [5, 0], [5, 1], [5, 2], [5, 3]]), 90, 'the end of the path counts');
  same(pathHeading([[0, 0], [5, 0], [5, 5]], 0), 0, 'the start too, when asked');
  same([turnTowards(350, 10, 0.5), turnTowards(10, 350, 1), turnTowards(0, 90, 0)], [360, -10, 0], 'turns by the shorter side');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('cabins');
const CABIN = {
  cell: 0.5, tiles: ['#WW#', '#hh#', '#..D', '#h.#', '####'], driver: [1, 1], doors: [[3, 2]], picture: [-0.2, 0.1, 4.4, 4.8],
  seats: [[1, 1, 1.3, 1.5], [2, 1, 2.7, 1.5], [1, 3, 1.5, 3.9]],
};
{
  const c = readCabin(CABIN);
  same([c?.driver, c?.doors, c?.picture, c?.seats.length], [{ x: 1, y: 1 }, [{ x: 3, y: 2 }], { x: -0.2, y: 0.1, w: 4.4, h: 4.8 }, 3], 'read');
  const bad: Array<[string, object]> = [
    ['no square size', { cell: 0 }], ['rows of different lengths', { tiles: ['#h#', '##'] }], ['a tile that is not one of a cabin', { tiles: ['#h~#'], driver: [1, 0] }],
    ['driver not on a seat', { driver: [1, 2] }], ['door that is not one', { doors: [[0, 0]] }], ['no picture', { picture: null }], ['picture without width', { picture: [0, 0, 0, 3] }],
    ['seat centre far from its square', { seats: [[1, 1, 3.5, 1.5]] }], ['a seat on the floor', { seats: [[1, 2, 1.5, 2.5]] }], ['too big', { tiles: Array(61).fill('#hh#') }],
  ];
  for (const [what, over] of bad) same(readCabin({ ...CABIN, ...over }), null, what);
  same([readCabin(null), readCabin('x'), readCabin([])], [null, null, null], 'not an object');
  same([seatAt(c!.seats, 1.3, 1.6), seatAt(c!.seats, 1.5, 2.6), seatAt(undefined, 1, 1)], [{ x: 1, y: 1 }, null, null], 'the seat under the pointer');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('weapon mounts on the model');
const N = ARC_STEPS;
/** A truck: heavy or standard on the roof, standard on the bonnet (too close to a heavy roof gun), a hatch, and its own chin gun. */
const PLACES = {
  slots: [
    { id: 'roof', name: 'Roof', dir: 'up', fits: { 'mount-standard': { pos: [0, 2, 0], feet: [{ from: [0, 2, 0], to: [0, 1.9, 0], n: [0, 1, 0] }] }, 'mount-heavy': { pos: [0, 2, 0], feet: [] }, 'mount-compact': { error: 'Only for drones' } } },
    { id: 'hood', name: 'Bonnet', dir: 'up', node: 'lid', fits: { 'mount-standard': { pos: [0, 1, 2], feet: [], clash: ['roof/mount-heavy'] }, 'mount-heavy': { error: 'Too big for this spot' } } },
    { id: 'hatch', name: 'Roof hatch', dir: 'up', gunner: { kind: 'hatch', free: 2 }, fits: { 'mount-standard-manual': { pos: [0, 2, -1], feet: [] }, 'mount-heavy-manual': { pos: [0, 2, -1], feet: [] }, 'mount-standard': { error: 'Wrong kind of attachment point' } } },
  ],
};
{
  const places = readPlaces(PLACES)!;
  const mod = (id: string, size: 'standard' | 'heavy', over: Json = {}): VehicleMod => ({ ...newMount(id, { size }), ...over });
  const manual = (id: string, size: 'standard' | 'heavy') => mod(id, size, { mount: { size, manual: true } });
  const at = (mods: VehicleMod[], p = places) => { const m = placeMounts(mods, p); return mods.map((x) => { const y = m.get(x.id); return y ? `${y.place?.id ?? '-'}/${y.part}` : null; }); };
  same([readPlaces(null), readPlaces({}), readPlaces({ slots: [] })], [null, null, []], 'a file of places or not');
  same(places.map((p) => [p.id, Object.keys(p.fits), p.node]), [['roof', ['mount-standard', 'mount-heavy'], undefined], ['hood', ['mount-standard'], 'lid'], ['hatch', ['mount-standard-manual', 'mount-heavy-manual'], undefined]], 'places read');
  const odd = readPlaces({ on: 'body', slots: [null, { id: '../x', name: 'X', dir: 'up' }, { id: 'a', name: 'A', dir: 'sideways' }, { id: 'b', name: 'B', dir: 'left', fits: { 'mount-standard': { pos: [0, 'x', 0] }, 'mount-heavy': { pos: [0, 1, 0], feet: [{ from: [0, 0], to: 1 }], arc: [1, 2] }, 'mount-standard-manual': { pos: [0, 0, 0] } } }, { id: 'b', name: 'again', dir: 'up' }] })!;
  same([odd.map((p) => p.id), odd[0].node, odd[0].fits], [['b'], 'body', { 'mount-heavy': { pos: [0, 1, 0], feet: [] } }], 'whatever is malformed is left out');

  same(at([mod('a', 'standard'), mod('b', 'standard')]), ['roof/mount-standard', 'hood/mount-standard'], 'the first free places');
  same(at([mod('a', 'standard'), mod('b', 'heavy')]), ['roof/mount-standard', null], 'they would touch: only one is shown');
  same(at([mod('a', 'standard', { place: 'hood' }), mod('b', 'standard')]), ['hood/mount-standard', 'roof/mount-standard'], 'the saved place first');
  same(at([mod('a', 'standard'), mod('b', 'standard', { place: 'roof' })]), ['hood/mount-standard', 'roof/mount-standard'], 'one placed automatically makes room');
  same(at([mod('a', 'standard', { place: 'wing' })]), ['roof/mount-standard'], 'a saved place this model does not have');
  same(at([mod('a', 'heavy', { place: 'hood' })]), ['roof/mount-heavy'], 'a saved place it does not fit on');
  same(at([manual('a', 'heavy'), manual('b', 'standard')]), ['hatch/mount-heavy-manual', 'roof/mount-standard'], 'hand-fired: the hatch, then shown as a remote one');
  same(at([mod('a', 'standard', { included: true }), mod('b', 'standard')]), ['-/own', 'roof/mount-standard'], 'a mount it is sold with is part of the model');

  const own = readPlaces({ slots: [{ id: 'ring', name: 'Ring', dir: 'up', own: { node: ['turret'] }, fits: { 'mount-standard': { pos: [0, 1, 0] } } }, { id: 'chin', name: 'Chin', dir: 'down', own: { node: ['mg'], mounts: 2 }, fits: { 'mount-heavy': { error: 'Too big for this spot' } } }] })!;
  const guns = (mods: VehicleMod[]) => [at(mods, own), [...hiddenGuns(own, placeMounts(mods, own).values())]];
  same(guns([mod('a', 'standard', { included: true })]), [['ring/own'], [['turret', false], ['mg', true]]], 'its own turret; the optional gun is hidden');
  same(guns([mod('a', 'standard')]), [['ring/mount-standard'], [['turret', true], ['mg', true]]], 'another mount instead of the turret');
  same(guns([mod('a', 'heavy')]), [['chin/own'], [['turret', false], ['mg', false]]], 'the optional gun for a heavy mount');

  const say = (mods: VehicleMod[], id: string) => placeChoices(mods, places, id).map((c) => c.part ?? c.why ?? `by ${c.by!.id}`);
  same(say([mod('a', 'heavy')], 'a'), ['mount-heavy', 'Too big for this spot', 'Wrong kind of attachment point'], 'why not, as the pack says');
  same(say([mod('a', 'standard'), mod('b', 'heavy', { place: 'roof' })], 'a'), ['by roof', 'by roof', 'Wrong kind of attachment point'], 'taken, or touching another');
  same(say([mod('a', 'heavy'), mod('b', 'standard', { place: 'hood' })], 'a').slice(0, 2), ['by hood', 'Too big for this spot'], 'taken and too small: too small');
  same(say([mod('a', 'standard', { included: true })], 'a'), [], 'no choice for a mount of the model');
  const many = Array.from({ length: 30 }, (_, i) => mod(`m${i}`, 'standard'));
  const t0 = performance.now();
  same(at(many).filter(Boolean).length, 2, 'far more mounts than places');
  ok(performance.now() - t0 < 500, 'and quickly');

  // Pieces and aiming.
  const parts = readParts({ 'mount-standard': { gun: { pivot: [0, 0.1, 0], axis: [0, 0.1, 0], yaw: [-180, 180], pitch: [-20, 45] } }, 'mount-heavy-manual': { manual: {}, gun: { pivot: [0, 0.1, 0], axis: [0, 0, 0] } }, '../x': {}, plate: 3 });
  same([Object.keys(parts), parts['mount-standard'].gun!.yaw, parts['mount-heavy-manual'].manual, parts.plate.gun], [['mount-standard', 'mount-heavy-manual', 'plate'], [-45, 45], true, undefined], 'parts: never more than the 90° of the rules');
  same(pieces('mount-standard', parts['mount-standard'], places[0], places[0].fits['mount-standard']).map((x) => [x.piece, x.pos]), [['base', [0, 0, 0]], ['yaw', [0, 0.1, 0]]], 'a remote mount: base and gun');
  same(pieces('mount-heavy-manual', parts['mount-heavy-manual'], places[2], places[2].fits['mount-heavy-manual']).map((x) => x.piece), ['hatch_frame', 'hatch_shelf', 'hatch_sleeve', 'hatch_leaf', 'hatch_leaf', 'hatch_step', 'hatch_post', 'base', 'yaw'], 'a hatch with its step');
  const arc = Array.from({ length: N }, (_, i) => (i < 9 ? null : i === 9 ? 5 : -20)); // never to the right, 5° up at least straight ahead
  const fit = { pos: [0, 0, 0] as [number, number, number], feet: [], arc, near: { 'roof/mount-heavy': Array.from({ length: N }, () => 10) } };
  const gun = { part: parts['mount-standard'], fit, down: false };
  const none = new Set<string>();
  same(aimGun(gun, 20, -10, none, false), { yaw: 20, pitch: -10 }, 'free to aim there');
  same(aimGun(gun, 0, 0, none, false), { yaw: 0, pitch: 5 }, 'raised over its own vehicle');
  same(aimGun(gun, -40, 0, none, false), { yaw: 0, pitch: 5 }, 'not through its own vehicle');
  same(aimGun(gun, 90, 90, none, false), { yaw: 45, pitch: 45 }, 'the end of its arc');
  same(aimGun(gun, 20, 0, new Set(['roof/mount-heavy']), false), { yaw: 20, pitch: 10 }, 'above the other gun');
  same(aimGun({ ...gun, fit: { ...fit, arc: Array(N).fill(-20) }, down: true }, 20, 30, none, false), { yaw: 20, pitch: 20 }, 'hung underneath: up and down are swapped');
  same(aimGun({ ...gun, fit: { ...fit, arc: Array(N).fill(null) } }, 20, 30, none, false), { yaw: 0, pitch: 0 }, 'nowhere to aim');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('server');
const PORT = Number(process.env.SR_TEST_PORT) || 3990;
const env = { SR_DEMO_TABLE: 'demo' };
const tables = [{ id: 'alpha', pack: 'blank' as const, gmPassword: 'secret-a' }, { id: 'beta', pack: 'blank' as const, gmPassword: 'secret-b' }];
let srv = await startServer({ port: PORT, tables, env });
const packsDir = path.join(srv.runtime, 'vehicle-packs');
interface AdminPack { id: string; name: string; version: string; models: number; size: number; tables: 'all' | string[]; demo: boolean; present: boolean; warnings: PackIssue[] }
interface AdminList { packs: AdminPack[]; tables: Array<{ id: string; demo: boolean }>; maxBytes: number }
try {
  let admin = await srv.admin();
  const adminCall = async <R = AdminList>(url: string, method = 'GET', body?: unknown, token = admin): Promise<{ status: number; body: R & { error?: string; errorKey?: string } }> => {
    const raw = body instanceof Buffer;
    const r = await fetch(srv.url + '/api/admin/vehicle-packs' + url, {
      method, headers: { authorization: `Bearer ${token}`, 'content-type': raw ? 'application/octet-stream' : 'application/json' }, ...(body !== undefined ? { body: raw ? new Uint8Array(body) : JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: (await r.json()) as R & { error?: string } };
  };
  const install = (zip: Buffer) => adminCall<{ pack: AdminPack; replaced: string | null }>('/upload', 'POST', zip);
  const list = async () => (await adminCall('')).body.packs;
  const tokens = {
    alpha: await login(srv.url, { role: 'gm', password: 'secret-a', table: 'alpha' }),
    player: await login(srv.url, { role: 'player', name: 'Pat', table: 'alpha' }),
    beta: await login(srv.url, { role: 'gm', password: 'secret-b', table: 'beta' }),
    demo: await login(srv.url, { role: 'player', name: 'Visitor', table: 'demo' }),
  };
  const at = async (who: keyof typeof tokens): Promise<TablePacks> => {
    const r = await fetch(srv.url + '/api/vehicle-packs', { headers: { authorization: `Bearer ${tokens[who]}`, 'x-sr-table': who === 'player' ? 'alpha' : who } });
    if (!r.ok) throw new Error(`list ${who}: ${r.status}`);
    return (await r.json()) as TablePacks;
  };
  const status = async (url: string, init: RequestInit = {}) => (await fetch(srv.url + url, init)).status;
  const winner = async (who: keyof typeof tokens = 'alpha', name = 'Ares Roadmaster') => modelOf({ name }, (await at(who)).models, catalog)?.pack ?? null;

  // Install (the zip made by the tool).
  same([await at('alpha'), await list()], [{ packs: [], models: [] }, []], 'nothing installed');
  const first = await install(fs.readFileSync(builtZip));
  ok(first.status === 200 && first.body.replaced === null && first.body.pack.models === 2 && first.body.pack.tables === 'all' && !first.body.pack.demo, `installed: ${JSON.stringify(first.body)}`);
  const a = await at('alpha');
  same([a.packs.length, a.models.length, a.packs[0].parts, a.packs[0].texts], [1, 2, 'parts/parts.json', ['CREDITS.md']], 'list');
  same(await at('player'), a, 'players get the same list');
  ok(!('alpha' in a) && !JSON.stringify(a).includes(srv.runtime.replace(/\\/g, '\\\\')), 'no server path in it');

  // Files.
  const base = a.packs[0].base;
  const get = async (rel: string, b = base) => fetch(srv.url + b + rel);
  const g = await get('models/truck.glb');
  ok(g.status === 200 && g.headers.get('content-type') === 'model/gltf-binary' && /immutable/.test(g.headers.get('cache-control') || '') && g.headers.get('x-content-type-options') === 'nosniff', 'model served, cached for good');
  ok(Buffer.from(await g.arrayBuffer()).equals(glb()), 'same bytes');
  const types = await Promise.all(['tokens/truck.webp', 'mounts/truck.json', 'parts/gun.glb', 'CREDITS.md'].map(async (f) => (await get(f)).headers.get('content-type')));
  same(types, ['image/webp', 'application/json; charset=utf-8', 'model/gltf-binary', 'text/plain; charset=utf-8'], 'types; the credits are never HTML');
  for (const f of ['', 'models', 'models/', 'models/nope.glb', 'MODELS/truck.glb', 'checksums.json', 'notes.json', '..%2f..%2flibrary.json', '%2e%2e/%2e%2e/library.json', '..%5c..%5clibrary.json', 'models/truck.glb/', 'models%00.glb']) {
    const r = await get(f);
    ok(r.status >= 400 && r.status < 500 && !/immutable/.test(r.headers.get('cache-control') || ''), `no file for “${f}” (${r.status})`);
  }
  const [, , , , key] = base.split('/');
  ok(key.length === 32, 'key in the address');
  const other = (key[0] === 'A' ? 'B' : 'A') + key.slice(1);
  same([await status(base.replace(key, other) + 'models/truck.glb'), await status(base.replace(key, 'x') + 'models/truck.glb'), await status(base.replace(/1\.0\.0-\w+/, '1.0.0-0000000000') + 'models/truck.glb')], [404, 404, 404], 'wrong key, short key, wrong version');
  same([await status('/api/vehicle-packs'), await status('/api/vehicle-packs', { headers: { authorization: 'Bearer nope' } })], [401, 401], 'logged out: no list');
  same([(await adminCall('', 'GET', undefined, 'nope')).status, (await adminCall('/upload', 'POST', await zipOf(full()), tokens.alpha)).status, (await adminCall('/tiny', 'DELETE', { confirm: 'tiny' }, tokens.alpha)).status], [401, 401, 401], 'admin only: a GM is not enough');

  // Refused packs: the old version stays, no leftovers.
  const before = await at('alpha');
  const big = glb();
  const bad: Array<[string, Buffer, RegExp]> = [
    ['not a zip', Buffer.from('hello world, this is not a zip file'), /Invalid ZIP/],
    ['cut zip', (await zipOf(full())).subarray(0, 700), /ZIP/],
    ['no pack.json', await zipOf({ 'models/truck.glb': glb() }), /no pack\.json/],
    ['pack.json not JSON', await zipOf({ ...full(), 'pack.json': '{oops' }), /not valid JSON/],
    ['model missing', await zipOf({ 'pack.json': manifest() }), /models\/truck\.glb” is not in the pack/],
    ['optional file missing', await zipOf(Object.fromEntries(Object.entries(full()).filter(([k]) => k !== 'thumbs/truck.webp'))), /thumbs\/truck\.webp/],
    ['newer format', await zipOf(full({ format: 2 })), /update the app/],
    ['script', await zipOf(full({}, { 'run.js': '1' })), /run\.js”: this type of file is not allowed/],
    ['page', await zipOf(full({}, { 'index.html': '<p>' })), /index\.html/],
    ['text elsewhere than at the root', await zipOf(full({}, { 'models/README.md': 'x' })), /README\.md/],
    ['path outside', await zipOf(full({}, { '../evil.json': '{}' })), /Forbidden path/],
    ['absolute path', await zipOf(full({}, { '/evil.json': '{}' })), /Forbidden path/],
    ['Windows path', await zipOf(full({}, { 'C:\\evil.json': '{}' })), /Forbidden path/],
    ['device name', await zipOf(full({}, { 'models/con.json': '{}' })), /Bad file name/],
    ['link', await zipOf(full(), (z) => void z.writeUInt32LE((0o120777 << 16) >>> 0, central(z, 'models/truck.json') + 38)), /is a link/],
    ['same name twice', await zipOf(full({}, { 'Models/Truck.glb': glb() })), /there twice/],
    ['zip bomb (declared)', await zipOf(full(), (z) => void z.writeUInt32LE(3e9, central(z, 'models/truck.glb') + 24)), /too large/],
    ['zip bomb (hidden)', await zipOf(full({}, { 'models/truck.json': JSON.stringify({ x: ' '.repeat(200000) }) }), (z) => void z.writeUInt32LE(20, central(z, 'models/truck.json') + 24)), /larger than the archive says/],
    ['too large JSON', await zipOf(full({}, { 'models/truck.json': JSON.stringify({ x: ' '.repeat(4.1e6) }) })), /too large/],
    ['damaged zip entry', await zipOf(full(), (z) => void z.writeUInt32LE(1, central(z, 'models/truck.glb') + 16)), /CRC/],
    ['not a model', await zipOf(full({}, { 'models/truck.glb': '<html>'.repeat(10) })), /not a \.glb/],
    ['cut model', await zipOf(full({}, { 'models/truck.glb': big.subarray(0, big.length - 4) })), /damaged/],
    ['model with broken JSON', await zipOf(full({}, { 'models/truck.glb': (() => { const b = glb(); b[20] = 0x78; return b; })() })), /unreadable description/],
    ['empty model', await zipOf(full({}, { 'models/truck.glb': glb({ meshes: [], nodes: [] }) })), /nothing to show/],
    ['texture from the web', await zipOf(full({}, { 'models/truck.glb': glb({ images: [{ uri: 'https://example.org/x.png' }] }) })), /points to another file \(https/],
    ['file beside it', await zipOf(full({}, { 'models/truck.glb': glb({ buffers: [{ byteLength: 36, uri: 'truck.bin' }] }) })), /points to another file/],
    ['address in an extension', await zipOf(full({}, { 'models/truck.glb': glb({ extensions: { X_audio: { clips: [{ uri: '//example.org/a' }] } } }) })), /points to another file/],
    ['part that is no model', await zipOf(full({}, { 'parts/gun.glb': 'x' })), /parts\/gun\.glb/],
    ['not a picture', await zipOf(full({}, { 'tokens/truck.webp': '<svg onload="alert(1)"/>'.repeat(3) })), /not a \.webp/],
    ['huge picture', await zipOf(full({}, { 'tokens/truck.webp': webp(9000, 4) })), /picture too large/],
    ['mounts not an object', await zipOf(full({}, { 'mounts/truck.json': '[]' })), /must hold an object/],
    ['wrong checksum', await zipOf({ ...sums(full()), 'models/truck.json': '{"changed":1}' }), /does not match its checksum/],
    ['file not in the checksums', await zipOf({ ...sums(full()), 'models/new.json': '{}' }), /not in checksums\.json/],
    ['file of the checksums missing', await zipOf(Object.fromEntries(Object.entries(sums(full())).filter(([k]) => k !== 'CREDITS.md'))), /CREDITS\.md” is missing/],
  ];
  for (const [what, zip, re] of bad) {
    const r = await install(zip);
    ok(r.status === 400 && re.test(r.body.error || ''), `refused: ${what} — ${r.status} ${r.body.error}`);
  }
  same(await at('alpha'), before, 'the old version is still there');
  // (The temporary folder is removed just after the answer.)
  for (let i = 0; i < 40 && fs.readdirSync(packsDir).some((f) => f.startsWith('.tmp-')); i++) await settle(50);
  same([(await get('models/truck.glb')).status, fs.readdirSync(packsDir).sort(), fs.readdirSync(path.join(packsDir, 'tiny')).length], [200, ['library.json', 'tiny'], 1], 'files too, and nothing is left behind');
  ok(!fs.existsSync(path.join(srv.runtime, 'evil.json')) && !fs.existsSync(path.join(packsDir, 'evil.json')), 'nothing written outside');

  // Accepted: warnings only, a folder in the zip, data: addresses, files of the system.
  const heavy = await install(await zipOf(full({ version: '1.1.0', licence: '' }, { 'models/truck.glb': glb({ images: [{ uri: 'data:image/png;base64,AA==' }] }, { triangles: 300001 }), 'models/spare.glb': glb(), '__MACOSX/._x': 'x' }), undefined, 'my-pack/'));
  ok(heavy.status === 200 && heavy.body.replaced === '1.0.0', `replaced: ${JSON.stringify(heavy.body)}`);
  same((heavy.body.pack?.warnings || []).map((w) => w.key.slice(0, 16)), ['No licence given', '“{path}” has {n}', 'Files that pack.'], 'licence, triangles and unused file: warnings');
  const b = (await at('alpha')).packs[0];
  ok(b.version === '1.1.0' && b.base !== base, 'new version, new addresses');
  same([await status(base + 'models/truck.glb'), await status(b.base + 'models/truck.glb'), await status(b.base + 'models/spare.glb')], [404, 200, 404], 'old address dead, new one alive, unused file not served');
  same(fs.readdirSync(path.join(packsDir, 'tiny')).length, 1, 'the old files are gone');
  const again = await install(await zipOf(full({ version: '1.1.0' })));
  ok(again.status === 200 && (await at('alpha')).packs[0].base !== b.base, 'same version, other content: new addresses all the same');

  // A model-only pack: last, then first, then removed.
  ok((await install(await zipOf(modelOnly({ id: 'mine', name: 'Mine' })))).status === 200, 'model-only pack');
  same([(await list()).map((p) => p.id), await winner()], [['tiny', 'mine'], 'tiny'], 'a new pack goes last');
  const ordered = await adminCall('/order', 'POST', { ids: ['mine', 'ghost'] });
  same([ordered.body.packs.map((p) => p.id), await winner(), await winner('alpha', 'Artemis Industries Nightwing')], [['mine', 'tiny'], 'mine', 'tiny'], 'put first, it wins for its vehicle only');
  const mine = (await at('alpha')).models.find((m) => m.pack === 'mine')!;
  same([mine.model, mine.mounts, mine.token], ['models/truck.glb', undefined, undefined], 'nothing borrowed from the other pack');
  ok((await install(await zipOf(full({ version: '1.2.0' })))).status === 200, 'our pack updated');
  same([(await list()).map((p) => p.id), await winner()], [['mine', 'tiny'], 'mine'], 'updating keeps the order');
  same([(await adminCall('/mine', 'DELETE', {})).status, (await adminCall('/ghost', 'DELETE', { confirm: 'ghost' })).status, (await adminCall('/order', 'POST', {})).status], [400, 404, 400], 'remove: confirmation needed');
  const removed = await adminCall('/mine', 'DELETE', { confirm: 'mine' });
  same([removed.body.packs.map((p) => p.id), await winner(), fs.existsSync(path.join(packsDir, 'mine'))], [['tiny'], 'tiny', false], 'removed: the other pack is back');

  // Views: the card's picture and model, the picture of the tokens, for the GM, a player and a table display.
  {
    const page = await fetch(srv.url + '/admin');
    const csp = page.headers.get('content-security-policy');
    if (csp) ok(/script-src 'self' 'wasm-unsafe-eval'/.test(csp) && !/'unsafe-eval'/.test(csp), `page policy: WebAssembly, not eval (${csp})`);
    const gm = await client(srv.url, tokens.alpha, { table: 'alpha' });
    const pc = await gm.send<string>('actor/create', { type: 'pc', name: 'Rigger' });
    const npc = await gm.send<string>('actor/create', { type: 'npc', name: 'Guard' });
    const car = { body: 16, armor: 10, pilot: 1, sensor: 2, handling: 3, speed: 3, accel: 1 };
    for (const [actorId, name] of [[pc, 'Ares Roadmaster'], [pc, 'Paper Plane'], [pc, 'Homebrew Hovertank'], [npc, 'Ares Roadmaster']]) await gm.send('actor/addItem', { actorId, list: 'vehicles', item: { ...car, name } });
    const mapId = await gm.send<string>('maps/create', { name: 'Yard', width: 20, height: 12, lighting: 'bright' });
    await gm.send('maps/setActive', { mapId });
    await gm.send('maps/update', { mapId, patch: { fog: false } });
    await settle();
    const vid = (actorId: string, n: number) => gm.state.actors[actorId].vehicles![n].id;
    const place = async (actorId: string, n: number, x: number) => (await gm.send<{ tokenId: string }>('vehicle/place', { actorId, vehicleId: vid(actorId, n), mapId, x, y: 3 })).tokenId;
    const [mine, plane, theirs] = [await place(pc, 0, 3), await place(pc, 1, 8), await place(npc, 0, 13)];
    const user = await login(srv.url, { role: 'player', name: 'Rig', characterId: pc, table: 'alpha' });
    const player = await client(srv.url, user, { table: 'alpha' });
    const { token: link } = await gm.send<{ token: string }>('display/create', { name: 'TV' });
    const tv = await client(srv.url, link, { table: 'alpha' });
    await settle();
    const looks = gm.state.vehicleLooks!;
    const { base } = (await at('alpha')).packs[0];
    const look = looks.models[looks.vehicles[`${pc}/${vid(pc, 0)}`]];
    same([look.model, look.info, look.thumb, look.entry, look.pack], [`${base}models/truck.glb`, `${base}models/truck.json`, `${base}thumbs/truck.webp`, ROADMASTER, 'Tiny pack'], 'card: picture and model');
    const wing = looks.models[looks.vehicles[`${pc}/${vid(pc, 1)}`]];
    same([wing.model, wing.thumb, wing.entry], [`${base}models/wing.glb`, undefined, undefined], 'a homebrew vehicle, model only');
    same(looks.vehicles[`${pc}/${vid(pc, 2)}`], undefined, 'no model: nothing');
    same(looks.tokens, { [mine]: `${base}tokens/truck.webp`, [theirs]: `${base}tokens/truck.webp` }, 'tokens: only the models with a picture from above');
    same([player.state.vehicleLooks!.tokens, Object.keys(player.state.vehicleLooks!.vehicles).filter((k) => k.startsWith(npc))], [looks.tokens, []], "player: the NPC's token has its picture, its sheet stays unknown");
    same(tv.state.vehicleLooks, { models: {}, vehicles: {}, tokens: looks.tokens }, 'table display: pictures of the map only');
    same(await status(looks.tokens[mine]), 200, 'the picture opens');

    // In a chase: a picture for each vehicle the user sees on the road, with no need of a token.
    await gm.send('chase/start', { vehicles: [{ actorId: pc, vehicleId: vid(pc, 0), role: 'quarry' }, { actorId: npc, vehicleId: vid(npc, 0), role: 'pursuer', range: 'long', hidden: true }] });
    await settle();
    const road = gm.state.chase!.vehicles.map((x) => `chase:${x.id}`);
    const onRoad = (s: typeof gm.state) => Object.keys(s.vehicleLooks!.tokens).filter((k) => k.startsWith('chase:'));
    same([onRoad(gm.state), onRoad(player.state), onRoad(tv.state)], [road, [road[0]], [road[0]]], 'chase: pictures of the road, the hidden vehicle for the GM only');
    same(gm.state.vehicleLooks!.tokens[road[0]], `${base}tokens/truck.webp`, 'chase: the picture from above');
    await gm.send('chase/end', {});
    await settle();

    // Turned by its moves; the GM's own picture wins; the owner's portrait is not a picture of the car.
    const tok = (id: string) => gm.state.maps[mapId].tokens.find((x) => x.id === id)!;
    same(tok(mine).facing, undefined, 'not moved yet');
    await gm.send('maps/moveToken', { mapId, tokenId: mine, x: 3, y: 8 });
    await settle();
    same([tok(mine).facing, player.state.maps[mapId].tokens.find((x) => x.id === mine)?.facing], [90, 90], 'moved down: faces down, for everyone');
    await gm.send('maps/updateToken', { mapId, tokenId: mine, patch: { img: '/assets/a.png' } });
    await gm.send('actor/update', { actorId: npc, patch: { portrait: '/assets/face.png' } });
    await gm.send('maps/updateToken', { mapId, tokenId: theirs, patch: { img: '/assets/face.png' } });
    await gm.send('vehicle/unplace', { actorId: pc, vehicleId: vid(pc, 1), mapId });
    await settle();
    same([Object.keys(gm.state.vehicleLooks!.tokens), tok(theirs).img, tok(plane)], [[theirs], '/assets/face.png', undefined], "a chosen picture wins, the owner's portrait does not");

    // Paint.
    const paint = (who: typeof gm, actorId: string, value: unknown) => who.send('vehicle/paint', { actorId, vehicleId: vid(actorId, 0), paint: value }).then(() => 'ok', (e: Error) => e.message);
    same([await paint(player, pc, '#AA3311'), await paint(player, npc, '#aa3311'), await paint(player, pc, 'red; x'), await paint(gm, npc, '#112233')], ['ok', 'That is not your vehicle', 'Invalid color (format #rrggbb)', 'ok'], 'painted by its owner or the GM');
    await settle();
    same([gm.state.actors[pc].vehicles![0].paint, player.state.actors[pc].vehicles![0].paint, gm.state.actors[npc].vehicles![0].paint], ['#aa3311', '#aa3311', '#112233'], 'saved, seen by everyone');
    same(await paint(player, pc, null), 'ok', 'back to its own paint');
    await settle();
    same('paint' in gm.state.actors[pc].vehicles![0], false, 'nothing kept');

    // Playable inside: the usual plan until a pack has the real one.
    const inside = async (who: typeof gm, over: object = {}) => {
      const { mapId: id } = await who.send<{ mapId: string }>('vehicle/interior', { actorId: pc, vehicleId: vid(pc, 0), ...over });
      await settle();
      return gm.state.maps[id];
    };
    const plan = await inside(gm);
    same([plan.interior!.cabin, plan.background, plan.metersPerCell, look.cabin], [undefined, undefined, 1, undefined], 'no cabin in the pack: the usual plan');
    await gm.send('vehicle/board', { actorId: pc, vehicleId: vid(pc, 0), passengerId: pc });
    await gm.send('vehicle/board', { actorId: pc, vehicleId: vid(pc, 0), passengerId: npc });
    same(await gm.send('vehicle/interior', { actorId: pc, vehicleId: vid(pc, 0), cabin: true }).then(() => 'ok', (e: Error) => e.message), 'No 3D pack has the inside of Ares Roadmaster', 'nothing to switch to');
    const withCabin = (cabin: unknown, over: Json = {}) => {
      const files = full({}, { 'cabins/truck.json': JSON.stringify(cabin), 'cabins/truck.webp': webp() });
      const m = JSON.parse(String(files['pack.json']));
      Object.assign(m, { version: '1.2.1' });
      Object.assign(m.vehicles[0], { cabin: 'cabins/truck.json', cabinPicture: 'cabins/truck.webp', ...over });
      return zipOf({ ...files, 'pack.json': JSON.stringify(m) });
    };
    const wrong = await install(await withCabin({ ...CABIN, driver: [0, 0] }));
    ok(wrong.status === 400 && /does not describe a cabin/.test(wrong.body.error || ''), `a wrong cabin is refused: ${wrong.body.error}`);
    const half = await install(await withCabin(CABIN, { cabinPicture: undefined }));
    ok(half.status === 400 && /“cabinPicture” is missing/.test(half.body.error || ''), `a cabin without its picture too: ${half.body.error}`);
    same((await install(await withCabin(CABIN))).status, 200, 'a pack with a cabin');
    await settle();
    const base2 = (await at('alpha')).packs[0].base;
    same([(await inside(gm)).interior!.cabin, gm.state.vehicleLooks!.models[gm.state.vehicleLooks!.vehicles[`${pc}/${vid(pc, 0)}`]].cabin], [undefined, true], 'an interior already made stays as it is');
    same((await inside(player, { cabin: true })).interior!.cabin, undefined, 'a player cannot switch it');
    const cab = await inside(gm, { cabin: true });
    same([cab.width, cab.height, cab.metersPerCell, cab.interior!.driverSeat, cab.doors.map((d) => [d.x, d.y])], [4, 5, 0.5, { x: 1, y: 1 }, [[3, 2]]], 'the GM switches it: the real cabin');
    same(cab.background, { url: `${base2}cabins/truck.webp`, opacity: 1, mode: 'image', x: -0.2, y: 0.1, w: 4.4, h: 4.8 }, 'on its picture');
    same([cab.tokens.map((t) => cab.tiles[t.y][t.x]).join(''), cab.tokens.find((t) => t.actorId === pc)], ['hh', { ...cab.tokens.find((t) => t.actorId === pc), x: 1, y: 1 }], 'people aboard are seated again, the driver at the wheel');
    const seen = player.state.interiors![cab.id];
    same([seen.background?.url, seen.interior!.seats?.length], [cab.background!.url, 3], 'the player sees it too');
    same(await status(cab.background!.url), 200, 'its picture opens');
    const back = await inside(gm, { cabin: false });
    same([back.interior!.cabin, back.background, back.metersPerCell, back.tokens.length], [undefined, undefined, 1, 2], 'and back to the usual plan');
    await inside(gm, { cabin: true });

    // Weapon mounts: where they sit on the model.
    const mountId = await gm.send<string>('actor/addSubItem', { actorId: pc, list: 'vehicles', itemId: vid(pc, 0), sub: 'mods', item: { name: 'Heavy mount', category: 'Weapons', mount: { size: 'heavy' }, place: '<b>' } });
    const put = (who: typeof gm, place: unknown, over: Json = {}) => who.send('vehicle/mountPlace', { actorId: pc, vehicleId: vid(pc, 0), mountId, place, ...over }).then(() => 'ok', (e: Error) => e.message);
    const saved = async () => { await settle(); return player.state.actors[pc].vehicles![0].mods!.find((m) => m.id === mountId)!.place; };
    same([await saved(), await put(player, 'roof')], [undefined, 'This weapon mount cannot go there'], 'a pack without places');
    const placesFile = (await install(await zipOf(full({ version: '1.3.0' }, { 'mounts/truck.json': '{}' })))).body.error || '';
    ok(/does not list places/.test(placesFile), `a wrong file of places is refused: ${placesFile}`);
    same((await install(await zipOf(full({ version: '1.3.0' }, { 'mounts/truck.json': JSON.stringify(PLACES) })))).status, 200, 'a pack with places');
    await settle();
    const armed = player.state.vehicleLooks!.models[player.state.vehicleLooks!.vehicles[`${pc}/${vid(pc, 0)}`]];
    ok(/\/mounts\/truck\.json$/.test(armed.mounts || '') && /\/parts\/parts\.json$/.test(armed.parts || ''), 'the view gives the addresses of its places and parts');
    same([await status(armed.mounts!), await status(armed.parts!)], [200, 200], 'they open');
    same([await put(player, 'roof'), await saved()], ['ok', 'roof'], 'its player chooses');
    same([await put(player, 'hood'), await put(player, 'nope'), await put(player, { a: 1 }), await put(player, 'roof', { mountId: 'x' }), await put(player, 'roof', { actorId: npc, vehicleId: vid(npc, 0) }), await saved()],
      ['This weapon mount cannot go there', 'This weapon mount cannot go there', 'This weapon mount cannot go there', 'Weapon mount not found', 'That is not your vehicle', 'roof'], 'refused: does not fit, unknown, somebody else’s');
    await gm.send('vehicle/configure', { actorId: pc, vehicleId: vid(pc, 0), patch: { mount: { id: mountId, manual: true } } });
    same(await saved(), 'roof', 'kept when the mount changes');
    same([await put(player, null), await saved()], ['ok', undefined], 'back to automatic');
    same((await install(await withCabin(CABIN))).status, 200, 'the pack with a cabin again');
    await settle();

    // A change made in /admin reaches the open pages at once.
    await adminCall('/tiny', 'PATCH', { tables: [] });
    await settle();
    same([gm.state.vehicleLooks, player.state.vehicleLooks, tv.state.vehicleLooks], [undefined, undefined, undefined], 'pack taken from the table: the pictures go');
    same([gm.state.maps[cab.id].background, gm.state.maps[cab.id].tiles], [undefined, CABIN.tiles], 'the cabin is drawn from its squares, nobody moves');
    await adminCall('/tiny', 'PATCH', { tables: 'all' });
    await settle();
    same([gm.state.maps[cab.id].background?.url, gm.state.maps[cab.id].tiles], [`${base2}cabins/truck.webp`, CABIN.tiles], 'given back: the cabin has its picture again');
    ok(gm.state.vehicleLooks?.tokens[theirs], 'given back: they return');
    for (const c of [gm, player, tv]) c.close();
  }

  // Tables.
  same([await winner('beta'), (await at('demo')).packs.length], ['tiny', 0], 'every table but the demo');
  await adminCall('/tiny', 'PATCH', { tables: ['beta', 'demo', 'ghost'] });
  same((await list())[0].tables, ['beta'], 'unknown tables and the demo are not kept in the list');
  same([await at('alpha'), await winner('beta')], [{ packs: [], models: [] }, 'tiny'], 'a table without access gets nothing');
  ok((await install(await zipOf(modelOnly({ id: 'open', name: 'Open' })))).status === 200, 'another pack');
  const open = (await at('alpha')).packs;
  const keyA = open[0].base.split('/')[4];
  const closed = (await at('beta')).packs.find((p) => p.id === 'tiny')!.base;
  same([open.map((p) => p.id), await status(closed.replace(closed.split('/')[4], keyA) + 'models/truck.glb')], [['open'], 404], 'the key of one pack does not open another');
  await adminCall('/tiny', 'PATCH', { demo: true });
  same([(await at('demo')).packs.map((p) => p.id), (await at('alpha')).packs.map((p) => p.id)], [['tiny'], ['open']], 'turned on for the demo');
  same([(await adminCall('/tiny', 'PATCH', { tables: 'some' })).status, (await adminCall('/ghost', 'PATCH', {})).status], [400, 404], 'bad table list, unknown pack');
  ok((await install(await zipOf(full({ version: '1.3.0' })))).status === 200, 'updated again');
  const kept = (await list())[0];
  same([kept.id, kept.version, kept.tables, kept.demo], ['tiny', '1.3.0', ['beta'], true], 'an update keeps the tables');

  // Restart: same addresses, leftovers of an interrupted install removed, a pack without files is not listed.
  const last = await at('beta');
  await srv.stopAndWait({ keep: true });
  const saved = fs.readFileSync(path.join(srv.runtime, 'tables', 'alpha', 'state.json'), 'utf8');
  ok(saved.includes('"cabin":true') && !saved.includes('/api/vehicle-packs/'), 'the cabin is saved, the address of its picture is not');
  fs.mkdirSync(path.join(packsDir, '.tmp-123', 'pack'), { recursive: true });
  fs.mkdirSync(path.join(packsDir, 'tiny', 'v0123456789abcdef'));
  fs.rmSync(path.join(packsDir, 'open'), { recursive: true });
  srv = await startServer({ port: PORT, runtime: srv.runtime, env, tables: [] });
  admin = await srv.admin();
  same(await at('beta'), { packs: last.packs.filter((p) => p.id === 'tiny'), models: last.models.filter((m) => m.pack === 'tiny') }, 'same list and addresses after a restart');
  same([await status(last.packs[0].base + 'models/truck.glb'), fs.existsSync(path.join(packsDir, '.tmp-123')), fs.readdirSync(path.join(packsDir, 'tiny')).length], [200, false, 1], 'files served, leftovers gone');
  same((await list()).map((p) => [p.id, p.present]), [['tiny', true], ['open', false]], 'the admin sees which pack lost its files');
} catch (err) {
  failures++;
  console.error(err);
} finally {
  await srv.stopAndWait();
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`${passes} ok, ${failures} failed`);
process.exit(failures ? 1 : 0);
