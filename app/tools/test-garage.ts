// Garage (vehicle customization): node tools/test-garage.ts  (isolated server on port 3298, exit code != 0 on failure)
// shared/garage.ts + client/modules/shop/garage-plan.ts (pure), book switches and work orders in server/modules/40-shop.ts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, login, client } from './test-client.ts';
import type { TestClient } from './test-client.ts';
import { cartLines, editable, fitAll, gaugeOf, gunsFor, partsFor, tryPart } from '../client/modules/shop/garage-plan.ts';
import type { GarageCtx, PlanLine } from '../client/modules/shop/garage-plan.ts';
import type { ShopCatalog, ShopEntry, ShopItem } from '../client/modules/shop/types.ts';
import { PARTS, mountWork, partEffect, partWork } from '../shared/garage.ts';
import { MOUNTS, addFactoryMounts, mountCode, mountFrom, mountTotals, newMount, vehicleMounts } from '../shared/mounts.ts';
import { vehicleStats } from '../shared/vehicles.ts';
import type { Actor, CatalogFile, Vehicle, Weapon } from '../shared/types.ts';

const PORT = Number(process.env.SR_TEST_PORT) || 3298;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
const ok = (cond: unknown, msg: string): void => {
  if (cond) passed++;
  else {
    failed++;
    console.error('  ✗', msg);
  }
};
const eq = (got: unknown, want: unknown, msg: string): void => ok(JSON.stringify(got) === JSON.stringify(want), `${msg}: ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
const rejects = async (p: Promise<unknown>, re: RegExp, msg: string): Promise<void> => {
  try {
    await p;
    ok(false, `${msg} (no error)`);
  } catch (err) {
    ok(re.test((err as Error).message), `${msg} (${(err as Error).message})`);
  }
};

const cat = (file: string): ShopItem[] => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog', `${file}.json`), 'utf8'));
const files = Object.fromEntries(['vehicles', 'vehiclemods', 'weapons'].map((f) => [f, cat(f)]));
const find = (file: string, name: string): ShopItem => {
  const it = files[file].find((x) => x.name === name);
  if (!it) throw new Error(`catalog item not found: ${file}/${name}`);
  return it;
};
const entries: ShopEntry[] = Object.entries(files).flatMap(([file, list]) => list.map((item) => ({ ref: item.id, file: file as CatalogFile, item, section: file, name: item.name, category: item.category || '', search: '' })));
const catalog: ShopCatalog = { entries, byId: new Map(entries.map((e) => [e.ref, e])), error: false };

const STEP_VAN = 'GMC Bulldog Step-Van (Van)', ROTO = 'MCT-Nissan Roto-drone (Medium)';
const vehicleFrom = (name: string, id: string): Vehicle => {
  const c = find('vehicles', name);
  return { id, name: c.name, catalogId: c.id, ...(c.stats as object), mods: [] } as unknown as Vehicle;
};
const weapon = (name: string, id: string): Weapon => {
  const c = find('weapons', name);
  return { id, name: c.name, catalogId: c.id, category: c.category, kind: 'ranged', ...(c.stats as object) } as unknown as Weapon;
};
const line = (name: string, more: Partial<PlanLine> = {}): PlanLine => ({ uid: Math.random().toString(36).slice(2), ref: find('vehiclemods', name).id, ...more });
const mount = (size: keyof typeof MOUNTS, code = '', more: Partial<PlanLine> = {}): PlanLine => ({ uid: Math.random().toString(36).slice(2), ref: MOUNTS[size].id, mount: code, ...more });

// ---------------------------------------------------------------------------
console.log('• parts (shared/garage.ts)');
{
  const names = new Set(files.vehiclemods.map((x) => x.name));
  eq(Object.keys(PARTS).filter((n) => !names.has(n)), [], 'every described part is in the catalog');
  const silent = files.vehiclemods.filter((x) => ['SR5', 'R5', 'SS'].includes(String(x.source)) && !x.stats?.mount && !PARTS[x.name] && !x.stats?.requires).map((x) => x.name);
  if (silent.length) console.log(`  (no description: ${silent.join(', ')})`);
  ok(partEffect('Sensor Enhancement', 4).includes('becomes'), 'Sensor Enhancement sets the stat');
  eq(partWork('Armor (Standard)', 3), { hits: 6, tools: 'Shop' }, 'armor: 2 hits per point');
  eq(partWork('Ram Plate', 1), null, 'no threshold in the book: none given');
  eq(mountWork(mountFrom('r5-standard', 'concealed.turret')), { hits: 28, tools: 'Facility' }, 'mount: 6 + 10 + 12 hits, a facility for the turret');
  eq(mountWork(mountFrom('heavy', '')), null, 'core mounts: no hits in the book');
}

console.log('• weapon mounts with options (Rigger 5.0 p. 162-163)');
{
  const m = mountFrom('r5-heavy', 'internal.turret.armored.bins2');
  eq(mountCode(m), 'internal.turret.armored.bins2', 'options ↔ text');
  eq(mountTotals(m), { slots: 4 + 2 + 2 + 2 + 2, cost: 4000 + 1500 + 5000 + 1500 + 400, avail: 12 + 2 + 6 + 4, legality: 'F' }, 'slots, price and availability add up');
  eq(mountTotals(mountFrom('drone-small', 'popout')).cost, 1600 + 100 * 3, 'drone pop-out: 100¥ per slot, its own included');
  eq(mountCode(mountFrom('standard', 'turret.bins3')), '', 'a core mount ignores them');
}

console.log('• changing fitted parts (rules.ts changePart)');
{
  const ak = { ...weapon('AK-97', 'w1'), vehicleId: 'v1', mountId: 'm1' } as Weapon;
  const van = vehicleFrom(STEP_VAN, 'v1');
  van.mods = [{ ...newMount('m1', mountFrom('r5-standard', '')), paid: 1500 }, { ...newMount('m2', mountFrom('standard', '')) }, { id: 'a1', catalogId: find('vehiclemods', 'Armor (Standard)').id, name: 'Armor (Standard)', category: 'Protection', rating: 2, slots: 2, cost: 1000, effects: { armor: 2 } }] as Vehicle['mods'];
  const ctx: GarageCtx = { shop: { markup: 0 }, r5: true, actor: { id: 'a', name: 'A', nuyen: 1e6, vehicles: [van], weapons: [ak, weapon('Ares Predator V', 'w2')] } as unknown as Actor, catalog, vehicle: van };
  const change = (size: keyof typeof MOUNTS, code: string, id = 'm1', more: Partial<PlanLine> = {}) => fitAll(ctx, van, [mount(size, code, { change: id, ...more })]);
  const problem = (f: ReturnType<typeof fitAll>) => (f.lines[0].pv?.problem as { key?: string } | null)?.key || '';
  const m = (f: ReturnType<typeof fitAll>, id = 'm1') => f.vehicle.mods!.find((x) => x.id === id)!;

  let f = change('r5-standard', 'turret');
  eq([f.lines[0].pv?.unitCost, f.lines[0].pv?.need, f.lines[0].pv?.q.avail, f.lines[0].id], [5000, 2, '14F', 'm1'], 'fixed → turret: 5,000¥ and 2 slots more, at the availability of the whole mount');
  eq([mountCode(m(f).mount!), m(f).slots, m(f).cost, vehicleMounts(f.vehicle).length], ['turret', 4, 1500, 2], 'same mount, no new one (the price is added at delivery)');
  eq([mountCode(van.mods![0].mount!), van.mods![0].slots], ['', 2], 'the real one is untouched');
  f = fitAll(ctx, van, [mount('r5-standard', 'turret', { change: 'm1' }), mount('r5-standard', 'flexible', { change: 'm1' })]);
  eq([f.lines[1].pv?.unitCost, f.lines[1].pv?.need, f.lines[1].pv?.q.avail], [0, -1, '0'], 'turret → 90°: nothing given back, a slot freed, nothing to look for');
  eq(problem(change('r5-standard', '')), 'Nothing changes on {item}', 'the same mount again: refused');
  eq(problem(change('r5-light', '')), '{weapon} does not fit on this kind of mount', 'the AK-97 on it does not fit a light mount');
  eq(problem(change('r5-light', '', 'm1', { gun: 'w2' })), '', 'fine with a pistol in its place');
  eq([problem(change('r5-standard', '', 'm1', { gun: 'w2' })), change('r5-standard', '', 'm1', { gun: 'w2' }).lines[0].pv?.unitCost], ['', 0], 'another weapon alone: free');
  eq(problem(change('r5-standard', 'turret', 'gone')), 'This part is no longer on {vehicle}', 'a mount sold since');
  eq(problem(change('drone-large', '')), '{item} is for drones, not {vehicle}', 'no drone mount on a van');
  eq(problem(change('r5-heavy', 'concealed.turret.bins5')), 'Not enough slots on {vehicle}: {need} needed, {free} free', 'the slots still limit it');

  // A core mount at a Rigger 5.0 table.
  eq(editable(van.mods![1], 'r5'), { size: 'r5-standard', turn: 'flexible' }, 'a core mount opens as a 90° Rigger 5.0 one');
  eq([editable(van.mods![0], 'core'), editable({ id: 'x', name: 'x', mount: { size: 'standard', only: 'Sword' } } as never, 'core')], [null, null], 'not a Rigger 5.0 mount without the book, not a model’s special mount');
  f = change('r5-standard', 'turret', 'm2');
  eq([f.lines[0].pv?.unitCost, f.lines[0].pv?.need, m(f, 'm2').catalogId], [6500 - 2500, 1, MOUNTS['r5-standard'].id], 'core → turret: the difference of the two prices');
  const core = { ...ctx, r5: false };
  const five = { ...van, mods: [newMount('m1', mountFrom('heavy', '')), newMount('m2', mountFrom('standard', '')), newMount('m3', mountFrom('standard', ''))] } as Vehicle;
  const c2: GarageCtx = { ...core, vehicle: five, actor: { ...core.actor, vehicles: [five], weapons: [] } };
  eq(fitAll(c2, five, [mount('heavy', '', { change: 'm2' }), mount('heavy', '', { change: 'm3' })]).lines.map((l) => [l.pv?.unitCost, !!l.pv?.problem]), [[2500, false], [2500, true]], 'core rules: one standard → heavy fits in Body ÷ 3 (5 of 5), not two');

  // Mounts the vehicle came with.
  const given = { ...van, mods: [newMount('g1', mountFrom('r5-standard', ''), true)] } as Vehicle;
  const gctx: GarageCtx = { ...ctx, vehicle: given, actor: { ...ctx.actor, vehicles: [given], weapons: [] } };
  const g = fitAll(gctx, given, [mount('r5-heavy', 'turret', { change: 'g1' })]);
  eq([g.lines[0].pv?.unitCost, g.vehicle.mods![0].slots, g.vehicle.mods![0].cost, g.vehicle.mods![0].included], [9000 - 1500, 4, 0, true], 'a factory mount: only what is added takes slots, it stays built-in');
  let ids = 0;
  eq(addFactoryMounts({}, g.vehicle, { stats: { mounts: [{ size: 'r5-standard' }] } }, () => `n${++ids}`), 0, '…and is not delivered a second time');
  eq(addFactoryMounts({}, g.vehicle, { stats: { mounts: [{ size: 'r5-standard' }, { size: 'r5-standard' }] } }, () => `n${++ids}`), 1, 'one that is really missing still is');

  // Ratings.
  const armor = (rating: number) => fitAll(ctx, van, [line('Armor (Standard)', { rating, change: 'a1' })]);
  f = armor(5);
  eq([f.lines[0].pv?.unitCost, vehicleStats(f.vehicle).armor - vehicleStats(van).armor], [1500, 3], 'armor 2 → 5: the difference in price, +3 armor');
  ok(f.vehicle.mods!.length === 3 && m(f, 'a1').rating === 5 && f.lines[0].pv!.need! > 0, 'the same part, with a new rating and more slots');
  eq([armor(1).lines[0].pv?.unitCost, vehicleStats(armor(1).vehicle).armor - vehicleStats(van).armor], [0, -1], 'armor 2 → 1: nothing given back');
  eq(problem(armor(2)), 'Nothing changes on {item}', 'same rating: refused');
  eq(problem(fitAll(ctx, van, [line('Sensor Enhancement', { rating: 4, change: 'a1' })])), '{item} cannot be changed into that', 'a part does not become another one');

  eq(mountWork(mountFrom('r5-standard', 'turret'), mountFrom('r5-standard', '')), { hits: 12, tools: 'Facility' }, 'work: the turret alone');
  eq(mountWork(mountFrom('r5-standard', 'turret'), mountFrom('r5-standard', 'flexible')), { hits: 14, tools: 'Facility' }, 'work: taking the old option out is half its hits');
  eq(partWork('Armor (Standard)', 5, 2), { hits: 12, tools: 'Shop' }, 'work: 10 for the new armor, half of 4 for the old');
}

console.log('• planning (garage-plan.ts)');
{
  const actor = { id: 'a', name: 'A', nuyen: 1e6, vehicles: [], weapons: [weapon('AK-97', 'w1'), weapon('Ares Predator V', 'w2')] } as unknown as Actor;
  const ctxOf = (vehicle: Vehicle, r5: boolean): GarageCtx => ({ shop: { markup: 0 }, r5, actor: { ...actor, vehicles: [vehicle] }, catalog, vehicle });
  const van = vehicleFrom(STEP_VAN, 'v1'); // Body 16
  const vanCat = find('vehicles', STEP_VAN);

  const core = ctxOf(van, false);
  let f = fitAll(core, van, [mount('heavy'), mount('heavy'), mount('standard'), mount('standard')]);
  eq(f.lines.map((l) => !!l.pv?.problem), [false, false, false, true], 'core rules: Body 16 takes 5 mounts, a heavy one counts as two');
  eq(gaugeOf('Weapons', van, f.vehicle, vanCat, false), { cap: 5, fitted: 0, used: 5 }, 'gauge in mounts');
  eq(gaugeOf('Powertrain', van, f.vehicle, vanCat, false), null, 'no other gauge without Rigger 5.0');

  const r5 = ctxOf(van, true);
  const plan = [mount('r5-heavy', 'concealed.turret', { gun: find('weapons', 'RPK HMG').id }), line('Sensor Enhancement', { rating: 5 }), line('Handling Enhancement', { rating: 1 })];
  f = fitAll(r5, van, plan);
  eq(f.lines.map((l) => l.pv?.problem), [null, null, null], 'Rigger 5.0: the three parts fit');
  ok(f.lines.every((l) => l.id) && vehicleMounts(f.vehicle).length === 1, 'each line knows the part it became');
  const [before, after] = [vehicleStats(van), vehicleStats(f.vehicle)];
  eq([after.sensor, after.handling, after.pilot], [5, before.handling + 1, before.pilot], 'Sensor becomes 5 (not +5), Handling +1');
  eq(gaugeOf('Weapons', van, f.vehicle, vanCat, true), { cap: 16, fitted: 0, used: 10 }, 'weapon slots: 4 + 4 + 2 of 16');
  eq(gaugeOf('Electromagnetic', van, f.vehicle, vanCat, true)?.used, 5, 'each system has its own slots');
  eq(van.mods, [], 'the real vehicle is untouched');
  ok(!!tryPart(r5, f.vehicle, mount('r5-heavy', 'concealed.turret'))?.problem, 'a second one of 10 slots does not fit in the 6 left');
  tryPart(r5, van, line('Sensor Enhancement', { rating: 5 }));
  eq(van.mods, [], 'tryPart keeps nothing');

  // Many slots of core-size weapon mounts are no longer capped by Body ÷ 3 with the book on.
  f = fitAll(r5, van, Array.from({ length: 8 }, () => mount('r5-standard')));
  eq(f.lines.filter((l) => !l.pv?.problem).length, 8, 'Rigger 5.0: 8 standard mounts of 2 slots on 16, whatever Body ÷ 3 says');

  const offers = (v: Vehicle, name: string, books: Array<'R5' | 'RG' | 'SS'>) => partsFor(catalog, v, find('vehicles', name), books).map((e) => e.item!);
  ok(offers(van, STEP_VAN, []).length > 0 && offers(van, STEP_VAN, []).every((x) => x.source === 'SR5'), 'core only: core parts');
  ok(offers(van, STEP_VAN, ['R5', 'SS']).some((x) => x.source === 'SS') && !offers(van, STEP_VAN, ['R5']).some((x) => x.source === 'SS'), 'Stolen Souls parts come with the book');
  ok(!offers(van, STEP_VAN, ['R5']).some((x) => /\(Drone\)/.test(x.name)), 'no drone part on a van');
  const roto = vehicleFrom(ROTO, 'd1');
  ok(offers(roto, ROTO, ['R5']).some((x) => x.name === 'Sensor (Drone)') && !offers(roto, ROTO, ['R5']).some((x) => x.name === 'Workshop'), 'drones have their own list');
  const dctx = ctxOf(roto, true);
  f = fitAll(dctx, roto, [mount('drone-large'), line('Sensor (Drone)', { rating: 6 })]);
  eq(f.lines.map((l) => l.pv?.problem), [null, null], 'Roto-Drone: a large mount (4) and Sensor 6 (2)');
  const g = gaugeOf('Gear', roto, f.vehicle, find('vehicles', ROTO), true);
  eq(g, { cap: 7, fitted: 0, used: 6 }, 'one pool of 7 Mod Points');
  ok(!!tryPart(dctx, roto, line('Sensor (Drone)', { rating: 7 }))?.problem || tryPart(dctx, roto, line('Sensor (Drone)', { rating: 7 }))?.maxRating === 6, 'a drone stat: at most twice the model’s');
  ok(!!tryPart(dctx, roto, mount('r5-light'))?.problem && !!tryPart(r5, van, mount('drone-small'))?.problem, 'vehicle mounts and drone mounts do not mix');

  const names = (size: keyof typeof MOUNTS, taken: string[] = [], books: Array<'R5' | 'RG'> = []) => gunsFor(r5, size, new Set(taken), books, (w) => w.name);
  ok(names('r5-standard').slice(0, 2).map((x) => x.id).join() === 'w1,w2', 'own weapons come first');
  ok(!names('r5-standard', ['w1']).some((x) => x.id === 'w1'), 'a weapon planned elsewhere is not offered');
  ok(!names('r5-standard').some((x) => x.name === 'RPK HMG') && names('r5-heavy').some((x) => x.name === 'RPK HMG'), 'a heavy machine gun needs a heavy mount');
  ok(names('r5-heavy', [], ['RG']).length > names('r5-heavy').length, 'Run & Gun adds weapons');
  const cl = cartLines(plan[0], 'v1', catalog);
  ok(cl.length === 2 && cl[0].ref === plan[0].gun && !cl[0].target && cl[1].target?.itemId === 'v1' && cl[1].gun === cl[0].ref && cl[0].uid !== cl[1].uid, 'a mount with a weapon to buy: two cart lines');
}

// ---------------------------------------------------------------------------
console.log('• server');
if (await fetch(`http://localhost:${PORT}/api/health`).then(() => true, () => false)) throw new Error(`Port ${PORT} is taken: set SR_TEST_PORT`); // another session's server
const srv = await startServer({ port: PORT });
let gm: TestClient | undefined, player: TestClient | undefined;
try {
  gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const g = gm;
  const until = async (what: string, test: () => unknown): Promise<void> => {
    for (let i = 0; i < 100 && !test(); i++) await new Promise((r) => setTimeout(r, 50));
    if (!test()) throw new Error(`timeout: ${what}`);
  };
  const id = 'pc_jane';
  const A = () => g.state.actors[id];
  await g.send('actor/update', { actorId: id, patch: { nuyen: 1000000 } });
  const buyVehicle = async (name: string): Promise<Vehicle> => {
    const had = new Set((A().vehicles || []).map((v) => v.id));
    await g.send('shop/give', { actorId: id, ref: find('vehicles', name).id });
    const fresh = () => (A().vehicles || []).find((v) => !had.has(v.id));
    await until(name, fresh);
    return fresh()!;
  };
  const veh = (vid: string) => A().vehicles.find((v) => v.id === vid)!;
  const buy = (lines: PlanLine[], vid: string) => g.send('shop/buy', { actorId: id, items: lines.flatMap((l) => cartLines(l, vid, catalog)).map(({ uid, name, ...rest }) => rest) });

  eq(g.state.shop.booksOn, [], 'no library: core rules only');
  const van = await buyVehicle(STEP_VAN);
  await rejects(buy([mount('heavy'), mount('heavy'), mount('heavy')], van.id), /4 of 5 weapon mounts used/, 'core rules: Body ÷ 3');

  await rejects(g.send('shop/setBook', { book: 'XX', on: true }), /Unknown book/, 'unknown book refused');
  eq(await g.send('shop/setBook', { book: 'R5', on: true }), { book: 'R5', on: true }, 'the GM switches Rigger 5.0 on');
  await until('booksOn', () => g.state.shop.booksOn?.includes('R5'));

  // A work order: a mount with options and a weapon to buy, a mount for a weapon the runner has, an upgrade.
  await g.send('shop/give', { actorId: id, ref: find('weapons', 'AK-97').id });
  await until('AK-97', () => A().weapons.some((w) => w.catalogId === find('weapons', 'AK-97').id));
  const ak = A().weapons.find((w) => w.catalogId === find('weapons', 'AK-97').id && !w.vehicleId)!;
  const rpk = find('weapons', 'RPK HMG');
  const money = A().nuyen;
  const res = await buy([mount('r5-heavy', 'concealed.turret', { gun: rpk.id, place: 'roof' }), mount('r5-standard', 'bins1', { gun: ak.id }), line('Sensor Enhancement', { rating: 5 })], van.id);
  const total = Number(rpk.cost) + (4000 + 4000 + 5000) + (1500 + 200) + 25000;
  eq([res.status, res.total], ['done', total], 'price of the order');
  await until('order', () => vehicleMounts(veh(van.id)).length === 2 && A().nuyen === money - total);
  const [big, small] = vehicleMounts(veh(van.id));
  eq([mountCode(big.mount!), big.slots, big.cost, big.place], ['concealed.turret', 10, 13000, 'roof'], 'the mount keeps its options, slots, price and place');
  eq([mountCode(small.mount!), small.slots], ['bins1', 3], 'an ammo bin takes a slot');
  const on = (m: string) => A().weapons.find((w) => w.mountId === m);
  eq([on(big.id)?.catalogId, on(small.id)?.id], [rpk.id, ak.id], 'the bought weapon and the runner’s own are on their mounts');
  eq(vehicleStats(veh(van.id)).sensor, 5, 'the sensor is 5');
  // Changing what is fitted: a turret under the AK-97, a pistol instead of the heavy machine gun, a better sensor.
  const pistol = find('weapons', 'Ares Predator V');
  const purse = A().nuyen;
  const sensor = veh(van.id).mods!.find((m) => m.name === 'Sensor Enhancement')!;
  const changed = await buy([mount('r5-standard', 'turret.bins1', { change: small.id }), mount('r5-heavy', 'concealed.turret', { change: big.id, gun: pistol.id }), line('Sensor Enhancement', { rating: 6, change: sensor.id })], van.id);
  const q6 = Number(tryPart({ shop: { markup: 0 }, r5: true, actor: A(), catalog, vehicle: veh(van.id) }, { ...veh(van.id), mods: [] }, line('Sensor Enhancement', { rating: 6 }))?.unitCost) - 25000;
  eq([changed.status, changed.total], ['done', 5000 + Number(pistol.cost) + q6], 'price of the changes');
  await until('changes', () => A().nuyen === purse - changed.total && vehicleStats(veh(van.id)).sensor === 6);
  eq(vehicleMounts(veh(van.id)).map((m) => [m.id, mountCode(m.mount!), m.slots, m.cost, m.paid, m.place ?? null]), [[big.id, 'concealed.turret', 10, 13000, 13000, 'roof'], [small.id, 'turret.bins1', 5, 6700, 6700, null]], 'same mounts, with their new options, slots and value');
  eq([on(small.id)?.id, on(big.id)?.catalogId], [ak.id, pistol.id], 'the AK-97 stayed on its mount, the pistol took the other');
  ok(A().weapons.some((w) => w.catalogId === rpk.id && !w.vehicleId && !w.mountId), 'the machine gun is back in the runner’s hands');
  eq(veh(van.id).mods!.filter((m) => m.name === 'Sensor Enhancement').map((m) => m.rating), [6], 'one sensor upgrade, at 6');
  ok(g.state.log.some((l) => /, changed/.test(JSON.stringify(l))), 'the log says « changed »');
  await rejects(buy([mount('r5-standard', 'turret.bins1', { change: small.id })], van.id), /Nothing changes/, 'no order for nothing');
  await rejects(buy([mount('r5-standard', 'turret', { change: 'nope' })], van.id), /no longer on/, 'unknown mount refused');
  await buy([mount('r5-standard', 'bins1', { change: small.id })], van.id);
  await until('downgrade', () => vehicleMounts(veh(van.id))[1].slots === 3);
  eq([A().nuyen, vehicleMounts(veh(van.id))[1].paid], [purse - changed.total, 1700], 'back to a fixed mount: no refund, and it is worth less');

  await rejects(buy([mount('r5-heavy')], van.id), /Not enough slots.*4 needed, 3 free/, 'the slots limit the mounts');
  await rejects(buy([line('Racing Tires', { rating: 4 }), line('Off-Road Tires', { rating: 4 })], van.id), /cannot be combined/, 'racing and off-road tires exclude each other');

  // Junk in the payload changes nothing.
  const bike = await buyVehicle('Dodge Scoot (Scooter)');
  await g.send('shop/buy', { actorId: id, items: [{ ref: MOUNTS['r5-light'].id, target: { itemId: bike.id }, mount: 'nope.__proto__.bins-4', place: '<b>', gun: 'nope' }] });
  await until('light mount', () => vehicleMounts(veh(bike.id)).length);
  const lm = vehicleMounts(veh(bike.id))[0];
  eq([lm.mount, lm.place ?? null, lm.cost], [{ size: 'r5-light' }, null, 750], 'unknown options, places and weapons are ignored');

  // Hand-fired Rigger 5.0 mount: never from the console.
  await g.send('shop/give', { actorId: id, ref: find('weapons', 'AK-97').id });
  await until('second AK', () => A().weapons.some((w) => w.catalogId === ak.catalogId && !w.vehicleId));
  const ak2 = A().weapons.find((w) => w.catalogId === ak.catalogId && !w.vehicleId)!;
  const van2 = await buyVehicle(STEP_VAN);
  await buy([mount('r5-standard', 'manual', { gun: ak2.id })], van2.id);
  await until('hand mount', () => A().weapons.find((w) => w.id === ak2.id)?.vehicleId === van2.id);
  await g.send('vehicle/control', { actorId: id, vehicleId: van2.id, control: 'remote' });
  await rejects(g.send('attack/roll', { actorId: id, weaponId: ak2.id, mode: 'SS' }), /only fired by hand/, 'a hand-fired mount refuses remote fire');

  // Players: books are the GM's; a book switched off is refused, not one that is only missing.
  const pw = await client(srv.url, await login(srv.url, { role: 'player', name: 'Jane', characterId: 'pc_jane' }));
  player = pw;
  await rejects(pw.send('shop/setBook', { book: 'R5', on: false }), /GM/, 'players cannot switch books');
  await until('player owns the PC', () => pw.state.me.characterIds?.includes(id));
  eq(pw.state.shop.booksOn, ['R5'], 'players see which books are on');
  await g.send('shop/setBook', { book: 'R5', on: false });
  await until('R5 off', () => !pw.state.shop.booksOn?.includes('R5'));
  const mod = { ref: find('vehiclemods', 'Searchlight').id, target: { itemId: van2.id } };
  await rejects(pw.send('shop/buy', { actorId: id, items: [mod] }), /does not use Rigger 5\.0/, 'a book the GM switched off is refused to players');
  await g.send('shop/setBook', { book: 'R5', on: null });
  const free = await pw.send('shop/buy', { actorId: id, items: [mod] }).then(() => '', (e: Error) => e.message);
  ok(!/does not use/.test(free), `back to the library’s choice: the catalog still sells it (${free})`);
  ok(g.state.log.some((l) => /Garage: Rigger 5\.0 is now used/.test(JSON.stringify(l))), 'the switch is in the log');
  const errors = srv.output().split('\n').filter((l) => /\[action|TypeError|failed/i.test(l));
  ok(!errors.length, `no server errors: ${errors.join(' | ')}`);
} catch (err) {
  failed++;
  console.error('Test crashed:', err);
} finally {
  gm?.close();
  player?.close();
  srv.stop();
}
console.log(`\n${passed} ok, ${failed} failure(s)`);
process.exit(failed ? 1 : 0);
