// Credsticks, wire transfers and item offers: node tools/test-trade.ts  (isolated server on port 3277, exit code != 0 on failure)
// shared/credsticks.ts (pure), server/lib/wallet.ts (payments in credsticks), server/modules/42-trade.ts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, login, client, settle } from './test-client.ts';
import type { TestClient } from './test-client.ts';
import { CASH } from '../shared/bank.ts';
import {
  isCredstick, credstickCapacity, cashOnSticks, bankFunds, fundsOf, planDebit, planCredit, planCashDebit, clampSticks, tierFor, CREDSTICK_TIERS,
} from '../shared/credsticks.ts';
import type { Actor, Gear } from '../shared/types.ts';

let failed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log('  ok', msg);
  else {
    failed++;
    console.log('  FAIL', msg);
  }
};
const rejects = async (p: Promise<unknown>, re: RegExp, msg: string) => {
  try {
    await p;
    ok(false, `${msg} (no error)`);
  } catch (err) {
    ok(re.test((err as Error).message), `${msg} (${(err as Error).message})`);
  }
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cat = (name: string): { id: string; name: string; stats?: { capacity?: string } }[] => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog', `${name}.json`), 'utf8'));

// --- pure
console.log('• shared/credsticks.ts');
{
  for (const t of CREDSTICK_TIERS) {
    const c = cat('gear').find((x) => x.id === t.catalogId);
    ok(c && c.name === t.name && Number(c.stats?.capacity) === t.capacity, `tier ${t.name} matches the catalog`);
  }
  const std = { id: 's1', name: 'Certified Credstick, Standard', catalogId: CREDSTICK_TIERS[0].catalogId, qty: 1 };
  ok(isCredstick(std) && isCredstick({ name: 'Créditube certifié (Or)' }) && !isCredstick({ name: 'Credstick Reader' }) && !isCredstick({ name: 'Medkit' }), 'isCredstick: catalog id, names, never a reader');
  ok(credstickCapacity({ name: 'Créditube certifié (Or)' }) === 100000 && credstickCapacity({ name: 'Credstick' }) === 5000, 'capacity by metal, else Standard');
  const sin = { id: 'a', name: 'x', rating: 4, licenses: [] };
  const a = { nuyen: 10000, sins: [sin], gear: [{ ...std, credit: 1000 }, { id: 's2', name: 'Certified Credstick, Gold', credit: 3000, qty: 1 }, { id: 'm', name: 'Medkit', credit: 99 }] };
  ok(cashOnSticks(a) === 4000 && bankFunds(a) === 6000 && fundsOf(a, CASH) === 4000 && fundsOf(a, 'a') === 6000, 'sticks are part of the total; the bank holds the rest');
  ok(JSON.stringify(planDebit(a, 2000)) === JSON.stringify([{ id: 's2', amount: 2000 }]), 'debit: the smallest stick that covers it');
  ok(JSON.stringify(planDebit(a, 3500)) === JSON.stringify([{ id: 's1', amount: 1000 }, { id: 's2', amount: 2500 }]), 'debit: drained smallest first');
  ok(planDebit(a, 4001) === null, 'debit: not enough → null');
  const c = planCredit(a, 200000);
  ok(c.fills[0].id === 's2' && c.fills[0].amount === 97000 && c.fills[1].amount === 4000 && c.mint.join() === '99000', 'credit: fullest stick first, then new sticks');
  ok(tierFor(99000).name.includes('Gold') && tierFor(5000).name.includes('Standard') && tierFor(5001).name.includes('Silver'), 'new stick: smallest model that holds it');
  ok(planCredit(a, 3e6).mint.join() === '1000000,1000000,899000', 'over an Ebony: several sticks');
  const sinless = { nuyen: 5000, sins: [], gear: [{ ...std, credit: 1000 }] };
  ok(fundsOf(sinless, CASH) === 5000 && JSON.stringify(planCashDebit(sinless, 4500)) === JSON.stringify({ loose: 4000, sticks: [{ id: 's1', amount: 500 }] }), 'no SIN: loose cash first, then the sticks');
  const over = { nuyen: 1500, gear: [{ ...std, credit: 1000 }, { id: 's2', name: 'Credstick', credit: 3000 }] };
  ok(clampSticks(over) === 2500 && cashOnSticks(over) === 1500, 'clampSticks: sticks never hold more than the total');
}

// --- server
const srv = await startServer({ port: Number(process.env.TRADE_TEST_PORT) || 3277 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const pa = await client(srv.url, await login(srv.url, { role: 'player', name: 'Anthony', characterId: 'pc_anthony' }));
  const pj = await client(srv.url, await login(srv.url, { role: 'player', name: 'Jane', characterId: 'pc_jane' }));
  await settle();
  const A = (c: TestClient, id: string) => c.state.actors[id] as Actor;
  const sticks = (id: string) => A(gm, id).gear.filter((g) => isCredstick(g));
  const last = (id: string) => A(gm, id).history[A(gm, id).history.length - 1];
  const [sinA] = A(gm, 'pc_anthony').sins;
  await gm.send('shop/updateSettings', { availTest: 'off', approval: 'restricted' });
  const std = CREDSTICK_TIERS[0];

  console.log('• buy and load a credstick');
  await pa.send('shop/buy', { actorId: 'pc_anthony', items: [{ ref: std.catalogId, qty: 2 }], account: sinA.id });
  await settle();
  let stack = sticks('pc_anthony').find((g) => g.catalogId === std.catalogId)!;
  ok(stack && stack.qty === 2 && !stack.credit, 'two empty sticks bought');
  await rejects(pa.send('shop/buy', { actorId: 'pc_anthony', items: [{ ref: std.catalogId, qty: 1 }], account: CASH }), /Not enough on your credsticks/, 'paying in credsticks with empty sticks refused');
  const total0 = A(gm, 'pc_anthony').nuyen;
  const r = await pa.send<{ itemId: string; credit: number }>('trade/loadStick', { actorId: 'pc_anthony', itemId: stack.id, amount: 3000, account: sinA.id });
  await settle();
  stack = A(gm, 'pc_anthony').gear.find((g) => g.id === stack.id)!;
  const loaded = A(gm, 'pc_anthony').gear.find((g) => g.id === r.itemId)!;
  ok(r.credit === 3000 && loaded.credit === 3000 && loaded.qty === 1 && stack.qty === 1 && !stack.credit, 'one stick taken off the stack and loaded');
  ok(A(gm, 'pc_anthony').nuyen === total0, 'loading does not change the total');
  const h = A(gm, 'pc_anthony').history.slice(-2);
  ok(h[0].account === sinA.id && h[0].nuyen === -3000 && h[1].account === CASH && h[1].nuyen === 3000 && h.every((x) => x.internal), 'two internal lines: the SIN and the credstick receipt');
  await rejects(pa.send('trade/loadStick', { actorId: 'pc_anthony', itemId: loaded.id, amount: 2001, account: sinA.id }), /at most/, 'capacity enforced (Standard 5,000¥)');
  await rejects(pa.send('trade/loadStick', { actorId: 'pc_anthony', itemId: loaded.id, amount: 100, account: CASH }), /Choose the SIN account/, 'a runner with a SIN loads from a SIN');
  await rejects(pj.send('trade/loadStick', { actorId: 'pc_anthony', itemId: loaded.id, amount: 100 }), /not yours/, "not someone else's stick");
  await rejects(gm.send('actor/updateItem', { actorId: 'pc_anthony', list: 'gear', itemId: loaded.id, patch: { credit: 99999 } }).then(() => settle()).then(() => {
    if (A(gm, 'pc_anthony').gear.find((g) => g.id === loaded.id)!.credit !== 3000) throw new Error('credit patched');
    throw new Error('ignored');
  }), /ignored/, 'a balance is never written through an item patch');

  console.log('• pay in credsticks, get paid in credsticks');
  const jacket = cat('armor').find((x) => x.name === 'Armor Jacket')!;
  await pa.send('shop/buy', { actorId: 'pc_anthony', items: [{ ref: jacket.id, qty: 1 }], account: CASH });
  await settle();
  ok(A(gm, 'pc_anthony').gear.find((g) => g.id === loaded.id)!.credit === 2000 && last('pc_anthony').account === CASH, 'a purchase in credsticks is taken off the stick');
  await rejects(pa.send('shop/buy', { actorId: 'pc_anthony', items: [{ ref: jacket.id, qty: 3 }], account: CASH }), /Not enough on your credsticks: 3,000|Not enough on your credsticks/, 'more than the sticks hold refused');
  const bank = bankFunds(A(gm, 'pc_anthony'));
  await rejects(gm.send('actor/adjust', { actorId: 'pc_anthony', nuyen: -(bank + 1), reason: 'Fine', account: sinA.id }), /Insufficient funds/, 'a SIN cannot spend what is on the sticks');
  const n0 = sticks('pc_anthony').length;
  const held0 = cashOnSticks(A(gm, 'pc_anthony'));
  await gm.send('actor/adjust', { actorId: 'pc_anthony', nuyen: 12000, reason: 'Johnson', account: CASH });
  await settle();
  const after = sticks('pc_anthony');
  ok(A(gm, 'pc_anthony').gear.find((g) => g.id === loaded.id)!.credit === 5000, 'a payment in credsticks fills the loaded stick first');
  ok(cashOnSticks(A(gm, 'pc_anthony')) === held0 + 12000 && after.length === n0, 'the rest goes onto the runner\'s other sticks (the seeded Platinum one)');
  const fresh = after.find((g) => g.credit === 9000)!;
  ok(fresh, 'one stick holds the remaining 9,000¥');
  await rejects(pa.send('shop/sell', { actorId: 'pc_anthony', list: 'gear', itemId: loaded.id }), /unload it first/, 'a loaded stick cannot be sold');

  console.log('• unload');
  await pa.send('trade/loadStick', { actorId: 'pc_anthony', itemId: loaded.id, amount: -5000, account: sinA.id });
  await settle();
  ok(!A(gm, 'pc_anthony').gear.find((g) => g.id === loaded.id)!.credit && last('pc_anthony').account === CASH && last('pc_anthony').nuyen === -5000, 'unloaded back to the SIN');
  await rejects(pa.send('trade/loadStick', { actorId: 'pc_anthony', itemId: loaded.id, amount: -1 }), /only holds/, 'cannot unload more than it holds');

  console.log('• wire transfer');
  const jBefore = A(gm, 'pc_jane').nuyen;
  const aBefore = A(gm, 'pc_anthony').nuyen;
  await pa.send('trade/wire', { fromActorId: 'pc_anthony', toActorId: 'pc_jane', amount: 1500, account: sinA.id, memo: 'Ammo' });
  await settle();
  ok(A(gm, 'pc_anthony').nuyen === aBefore - 1500 && A(gm, 'pc_jane').nuyen === jBefore + 1500, 'money moved');
  ok(last('pc_anthony').account === sinA.id && /Ammo/.test(last('pc_anthony').text) && last('pc_jane').account && last('pc_jane').account !== CASH, 'logged on both statements, received on a SIN');
  await rejects(pa.send('trade/wire', { fromActorId: 'pc_anthony', toActorId: 'pc_anthony', amount: 1 }), /another character/, 'not to oneself');
  await rejects(pa.send('trade/wire', { fromActorId: 'pc_jane', toActorId: 'pc_anthony', amount: 1 }), /not yours/, "not from someone else's runner");
  const silver = fresh;
  await pa.send('trade/wire', { fromActorId: 'pc_anthony', toActorId: 'pc_jane', amount: 1000, account: CASH });
  await settle();
  ok(A(gm, 'pc_anthony').gear.find((g) => g.id === silver.id)!.credit === 8000, 'a wire from credsticks is taken off the sticks');

  console.log('• offer, accept: a loaded stick and a bag with its contents');
  const bagItem = A(gm, 'pc_anthony').gear.find((g) => /Sac à dos/.test(g.name))!;
  const bag = A(gm, 'pc_anthony').containers!.find((c) => c.itemId === bagItem.id)!;
  ok(bag, 'Anthony has a backpack container');
  const medkit = await gm.send<string>('actor/addItem', { actorId: 'pc_anthony', list: 'gear', item: { name: 'Medkit', category: 'Medical', qty: 1, location: bag.id } });
  const ammo = await gm.send<string>('actor/addItem', { actorId: 'pc_anthony', list: 'gear', item: { name: 'Ammo: Regular Ammo', category: 'Ammunition', qty: 50 } });
  await settle();
  const offerId = await pa.send<string>('trade/offer', {
    fromActorId: 'pc_anthony', toActorId: 'pc_jane', note: 'For the run',
    items: [{ list: 'gear', itemId: silver.id }, { list: 'gear', itemId: bagItem.id }, { list: 'gear', itemId: ammo, qty: 20 }],
  });
  await settle();
  const offer = gm.state.trade!.offers.find((o) => o.id === offerId)!;
  ok(offer && offer.items[0].credit === 8000 && offer.items[1].contents! >= 1 && offer.items[2].qty === 20, 'offer stored (balance, bag contents, part of a stack)');
  ok(pj.state.trade!.offers.some((o) => o.id === offerId) && pa.state.trade!.offers.some((o) => o.id === offerId), 'both players see it');
  ok(A(gm, 'pc_anthony').gear.some((g) => g.id === silver.id), 'nothing moved yet');
  await rejects(pa.send('trade/offer', { fromActorId: 'pc_anthony', toActorId: 'pc_jane', items: [{ list: 'gear', itemId: silver.id }] }), /already offered/, 'an item is in one offer at a time');
  await rejects(pa.send('trade/accept', { offerId }), /not for your character/, 'the giver cannot accept');
  const ja = A(gm, 'pc_jane').nuyen;
  const aa = A(gm, 'pc_anthony').nuyen;
  const jGear = A(gm, 'pc_jane').gear.length;
  await pj.send('trade/accept', { offerId });
  await settle();
  const J = A(gm, 'pc_jane');
  const An = A(gm, 'pc_anthony');
  ok(!An.gear.some((g) => g.id === silver.id || g.id === bagItem.id || g.id === medkit), 'the stick, the bag and its contents left Anthony');
  ok(An.gear.find((g) => g.id === ammo)!.qty === 30, 'part of a stack stays');
  ok(!An.containers!.some((c) => c.id === bag.id), "the bag's place left with it");
  const jStick = J.gear.find((g) => isCredstick(g) && g.credit === 8000);
  const jBag = J.gear.find((g) => /Sac à dos \(Bonne/.test(g.name));
  const jBagC = J.containers!.find((c) => c.itemId === jBag?.id);
  const jMed = J.gear.find((g) => g.name === 'Medkit');
  ok(jStick && jBag && jBagC && jMed && jMed.location === jBagC.id, 'Jane has the stick, the bag and the medkit inside it');
  ok(J.gear.find((g) => g.name === 'Ammo: Regular Ammo' && g.qty === 20), '20 rounds received');
  ok(J.gear.length >= jGear + 4, 'new items on the receiver');
  ok(J.nuyen === ja + 8000 && An.nuyen === aa - 8000, "the stick's balance moved with it");
  ok(last('pc_jane').account === CASH && last('pc_jane').nuyen === 8000 && last('pc_anthony').nuyen === -8000, 'credstick receipts on both sides');
  ok(!gm.state.trade!.offers.some((o) => o.id === offerId), 'offer closed');

  console.log('• decline, cancel, stale offers');
  const knife = A(gm, 'pc_anthony').weapons.find((w) => w.kind === 'melee' && !(w as { natural?: boolean }).natural && !/unarmed|mains nues/i.test(w.name))!;
  let o2 = await pa.send<string>('trade/offer', { fromActorId: 'pc_anthony', toActorId: 'pc_jane', items: [{ list: 'weapons', itemId: knife.id }] });
  await pj.send('trade/decline', { offerId: o2 });
  await settle();
  ok(!gm.state.trade!.offers.some((o) => o.id === o2) && A(gm, 'pc_anthony').weapons.some((w) => w.id === knife.id), 'declined: nothing moved');
  o2 = await pa.send<string>('trade/offer', { fromActorId: 'pc_anthony', toActorId: 'pc_jane', items: [{ list: 'weapons', itemId: knife.id }] });
  await rejects(pj.send('trade/cancel', { offerId: o2 }), /not yours/, 'only the giver cancels');
  await pa.send('trade/cancel', { offerId: o2 });
  await settle();
  ok(!gm.state.trade!.offers.some((o) => o.id === o2), 'cancelled');
  const o3 = await pa.send<string>('trade/offer', { fromActorId: 'pc_anthony', toActorId: 'pc_jane', items: [{ list: 'gear', itemId: ammo, qty: 30 }] });
  const o4 = await pa.send<string>('trade/offer', { fromActorId: 'pc_anthony', toActorId: 'pc_bricks', items: [{ list: 'weapons', itemId: knife.id }] });
  await gm.send('actor/updateItem', { actorId: 'pc_anthony', list: 'gear', itemId: ammo, patch: { qty: 10 } });
  await rejects(pj.send('trade/accept', { offerId: o3 }), /Only 10 left/, 'accept checks what the giver still has');
  await gm.send('trade/accept', { offerId: o4 });
  await settle();
  ok(A(gm, 'pc_bricks').weapons.some((w) => w.name === knife.name) && !A(gm, 'pc_anthony').weapons.some((w) => w.id === knife.id), 'the GM accepts for a runner');
  await gm.send('actor/removeItem', { actorId: 'pc_anthony', list: 'gear', itemId: ammo });
  await gm.send('trade/cancel', { offerId: o3 }).catch(() => {});
  await settle();
  ok(!pj.state.trade!.offers.length || pj.state.trade!.offers.every((o) => o.fromActorId === 'pc_anthony' || o.toActorId === 'pc_jane'), "players only see their characters' offers");
  const unarmed = A(gm, 'pc_anthony').weapons.find((w) => /unarmed|mains nues/i.test(w.name));
  if (unarmed) await rejects(pa.send('trade/offer', { fromActorId: 'pc_anthony', toActorId: 'pc_jane', items: [{ list: 'weapons', itemId: unarmed.id }] }), /cannot be handed over/, 'unarmed cannot be given');

  console.log('• new sticks when there is no room');
  const b0 = sticks('pc_bricks').length;
  await gm.send('actor/adjust', { actorId: 'pc_bricks', nuyen: 12000, reason: 'Johnson', account: CASH });
  await settle();
  const bNew = sticks('pc_bricks');
  ok(bNew[0].credit === 5000, "the runner's own Standard stick filled to its 5,000¥");
  ok(bNew.length === b0 + 1 && bNew[bNew.length - 1].credit === 7000 && /Silver/.test(bNew[bNew.length - 1].name) && bNew[bNew.length - 1].location === 'on', 'the rest on a new certified Silver stick, carried');

  console.log('• GM removes a loaded stick');
  const jn = A(gm, 'pc_jane').nuyen;
  await gm.send('actor/removeItem', { actorId: 'pc_jane', list: 'gear', itemId: jStick!.id });
  await settle();
  ok(A(gm, 'pc_jane').nuyen === jn - 8000 && last('pc_jane').account === CASH, 'its balance goes with it');

  console.log('• GM lowers the total below the sticks');
  await pa.send('trade/loadStick', { actorId: 'pc_anthony', itemId: loaded.id, amount: 400, account: sinA.id });
  await settle();
  ok(sticks('pc_anthony').some((g) => (g as Gear).credit === 400), 'Anthony loads a stick again');
  await gm.send('actor/update', { actorId: 'pc_anthony', patch: { nuyen: 100 } });
  await settle();
  ok(cashOnSticks(A(gm, 'pc_anthony')) <= 100, 'sticks clamped to the total');
} finally {
  srv.stop();
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
