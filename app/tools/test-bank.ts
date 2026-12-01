// Bank accounts per SIN test: node tools/test-bank.ts  (isolated server on port 3276, exit code != 0 on failure)
// Every nuyen change records the account it went through (a SIN id or 'cash' = certified credsticks, SR5 p. 39);
// a burned SIN (SR5 p. 364) can no longer pay. shared/bank.ts + server/lib/history.ts + the payment paths.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, login, client, settle } from './test-client.ts';
import type { TestClient } from './test-client.ts';
import { defaultAccount, canPayWith, accountsOf, bankName, accountNumber, lineAccount, statementLines, netMovement, CASH, REAL_SIN_BANK, BANK_NAMES } from '../shared/bank.ts';
import type { Actor, Sin } from '../shared/types.ts';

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
const cat = (name: string): { id: string; name: string }[] => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog', `${name}.json`), 'utf8'));
const find = (file: string, name: string) => {
  const it = cat(file).find((x) => x.name === name);
  if (!it) throw new Error(`catalog item not found: ${file}/${name}`);
  return it;
};

// --- pure
console.log('• shared/bank.ts');
{
  const s = (id: string, extra: Partial<Sin> = {}) => ({ id, name: `Fake SIN — ${id}`, rating: 4, licenses: [], ...extra });
  ok(defaultAccount({ sins: [] }) === CASH, 'no SIN → credsticks');
  ok(defaultAccount({ sins: [s('a'), s('b', { real: true })] }) === 'b', 'the real SIN before the fakes');
  ok(defaultAccount({ sins: [s('a', { burned: true }), s('b')] }) === 'b', 'first non-burned SIN');
  ok(defaultAccount({ sins: [s('a'), s('b')], bankPrimary: 'b' }) === 'b', 'bankPrimary first');
  ok(defaultAccount({ sins: [s('a'), s('b', { burned: true })], bankPrimary: 'b' }) === 'a', 'burned bankPrimary skipped');
  ok(defaultAccount({ sins: [s('a')], bankPrimary: 'zzz' }) === 'a', 'unknown bankPrimary skipped');
  ok(defaultAccount({ sins: [s('a', { burned: true })] }) === CASH, 'every SIN burned → credsticks');
  ok(defaultAccount({ sins: [s('a')], bankPrimary: CASH }) === CASH, 'bankPrimary cash');
  ok(canPayWith({ sins: [s('a', { burned: true })] }, CASH) && !canPayWith({ sins: [s('a', { burned: true })] }, 'a') && !canPayWith({ sins: [] }, 'x'), 'canPayWith');
  ok(accountsOf({ sins: [s('a'), s('b', { burned: true })] }).map((x) => `${x.id}${x.burned ? '!' : ''}`).join(',') === 'a,b!,cash', 'accountsOf: SINs then cash');
  ok(bankName(s('a', { real: true })) === REAL_SIN_BANK && bankName(s('a', { bank: 'Zurich-Orbital' })) === 'Zurich-Orbital', 'bank name: override, real SIN');
  ok(BANK_NAMES.includes(bankName(s('q'))) && bankName(s('q')) === bankName(s('q')), 'bank name: stable placeholder');
  ok(/^•••• \d{4}$/.test(accountNumber(s('a'))) && accountNumber(s('a')) === accountNumber(s('a')), 'masked account number, stable');
  ok(lineAccount({ ts: 1, text: 'x', chummer: true, nuyen: 5 }) === 'opening' && lineAccount({ ts: 1, text: 'Character created' }) === 'opening', 'Chummer / creation lines = opening balance');
  ok(lineAccount({ ts: 1, text: 'x', nuyen: 5 }) === 'unassigned' && lineAccount({ ts: 1, text: 'x', nuyen: 5, account: 'a' }) === 'a', 'unassigned / account');
  const h = { history: [{ ts: 3, text: 'c', nuyen: -10, account: 'a' }, { ts: 1, text: 'a', nuyen: 50, account: 'a' }, { ts: 2, text: 'b', nuyen: 7, account: CASH }, { ts: 4, text: 'k', karma: 3, account: 'a' }] };
  const lines = statementLines(h, 'a');
  ok(lines.map((x) => x.text).join('') === 'ac' && netMovement(lines) === 40 && statementLines(h, 'a', 2).length === 1, 'statement: nuyen lines of the account, oldest first, period');
}

// --- server
const srv = await startServer({ port: Number(process.env.BANK_TEST_PORT) || 3276 });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const pa = await client(srv.url, await login(srv.url, { role: 'player', name: 'Anthony', characterId: 'pc_anthony' }));
  const pj = await client(srv.url, await login(srv.url, { role: 'player', name: 'Jane', characterId: 'pc_jane' }));
  await settle();
  const A = (c: TestClient, id: string) => c.state.actors[id] as Actor;
  const last = (id: string) => A(gm, id).history[A(gm, id).history.length - 1];
  const [sinA, sinB] = A(gm, 'pc_anthony').sins;
  await gm.send('shop/updateSettings', { availTest: 'off', approval: 'restricted' });
  // Paying with « Credsticks » draws from loaded certified sticks (shared/credsticks.ts, tools/test-trade.ts): load some.
  await gm.send('actor/adjust', { actorIds: ['pc_anthony', 'pc_jane'], nuyen: 60000, reason: 'Credsticks', account: 'cash' });

  console.log('• ledger lines get ids and accounts');
  ok(A(gm, 'pc_anthony').history.every((h) => h.id), 'old history entries get an id at boot');
  const jacket = find('armor', 'Armor Jacket');
  let r = await pa.send<{ status: string }>('shop/buy', { actorId: 'pc_anthony', items: [{ ref: jacket.id, qty: 1 }] });
  await settle();
  ok(r.status === 'done' && last('pc_anthony').nuyen === -1000 && last('pc_anthony').account === sinA.id && last('pc_anthony').id, 'buy without account → default account (first SIN)');
  r = await pa.send('shop/buy', { actorId: 'pc_anthony', items: [{ ref: jacket.id, qty: 1 }], account: sinB.id });
  await settle();
  ok(last('pc_anthony').account === sinB.id, 'buy with a chosen SIN');
  r = await pa.send('shop/buy', { actorId: 'pc_anthony', items: [{ ref: jacket.id, qty: 1 }], account: 'cash' });
  await settle();
  ok(last('pc_anthony').account === CASH, 'buy with credsticks');
  await rejects(pa.send('shop/buy', { actorId: 'pc_anthony', items: [{ ref: jacket.id, qty: 1 }], account: A(gm, 'pc_jane').sins[0].id }), /Unknown account/, "another runner's SIN refused");

  console.log('• order resolved after its SIN burned');
  await gm.send('shop/updateSettings', { approval: 'always' });
  const pending = await pa.send<{ status: string; orderId: string }>('shop/buy', { actorId: 'pc_anthony', items: [{ ref: jacket.id, qty: 1 }], account: sinB.id });
  const orderId = pending.orderId;
  await settle();
  ok(pending.status === 'pending' && gm.state.shop.orders.find((o) => o.id === orderId)?.account === sinB.id, 'pending order stores the account');
  await gm.send('actor/sinBurn', { actorId: 'pc_anthony', sinId: sinB.id, burned: true });
  await gm.send('shop/resolve', { orderId, approve: true });
  await settle();
  const order = gm.state.shop.orders.find((o) => o.id === orderId)!;
  ok(last('pc_anthony').account === sinA.id && order.account === sinA.id && order.flags?.includes('sinBurned'), 'falls back to the default account, flagged on the order');
  ok(/burned/.test(last('pc_anthony').text), 'note on the purchase line');
  await rejects(pa.send('shop/buy', { actorId: 'pc_anthony', items: [{ ref: jacket.id, qty: 1 }], account: sinB.id }), /This SIN is burned/, 'a burned SIN cannot pay');
  await gm.send('shop/updateSettings', { approval: 'restricted' });

  console.log('• sell, rent, move');
  const arm = A(gm, 'pc_anthony').armor.find((a) => a.catalogId === jacket.id)!;
  r = await pa.send('shop/sell', { actorId: 'pc_anthony', list: 'armor', itemId: arm.id, account: 'cash' });
  await settle();
  ok(last('pc_anthony').nuyen! > 0 && last('pc_anthony').account === CASH, 'resale credited to the chosen account');
  await pa.send('shop/payLifestyle', { actorId: 'pc_anthony', months: 1, account: 'cash' });
  await settle();
  ok(last('pc_anthony').nuyen! < 0 && last('pc_anthony').account === CASH && /Rent/.test(last('pc_anthony').text), 'rent paid from the chosen account');
  await rejects(pa.send('shop/payLifestyle', { actorId: 'pc_anthony', months: 1, account: sinB.id }), /This SIN is burned/, 'rent with a burned SIN refused');
  const ls = A(gm, 'pc_anthony').lifestyles[0].id;
  await pa.send('shop/move', { actorId: 'pc_anthony', lifestyleId: ls, x: 1440 / 25, y: 1410 / 25 });
  const n0 = A(gm, 'pc_anthony').history.length;
  await pa.send('shop/move', { actorId: 'pc_anthony', lifestyleId: ls, x: 1410 / 25, y: 1800 / 25, account: 'cash' });
  await settle();
  ok(A(gm, 'pc_anthony').history.length === n0 + 1 && last('pc_anthony').account === CASH && /Moving/.test(last('pc_anthony').text), 'moving fee from the chosen account');

  console.log('• training fee charged and refunded to the same account');
  await gm.send('training/updateSettings', { approval: 'always', useTime: true });
  const tr = await pj.send<{ requestId: string }>('training/request', { actorId: 'pc_jane', kind: 'skill', target: 'pistols', instructor: true, account: 'cash' });
  await settle();
  ok(gm.state.training.requests.find((x) => x.id === tr.requestId)?.account === CASH, 'request stores the account');
  await gm.send('training/resolve', { requestId: tr.requestId, approve: true });
  await settle();
  const fee = last('pc_jane');
  ok(fee.nuyen! < 0 && fee.account === CASH, 'instructor fee charged on approval to that account');
  await gm.send('training/cancel', { requestId: tr.requestId, refund: true });
  await settle();
  ok(last('pc_jane').nuyen === -fee.nuyen! && last('pc_jane').account === CASH, 'refund to the same account');
  const jSin = A(gm, 'pc_jane').sins[0];
  await gm.send('actor/sinBurn', { actorId: 'pc_jane', sinId: jSin.id, burned: true });
  await rejects(pj.send('training/request', { actorId: 'pc_jane', kind: 'skill', target: 'automatics', instructor: true, account: jSin.id }), /This SIN is burned/, 'training with a burned SIN refused');
  await gm.send('actor/sinBurn', { actorId: 'pc_jane', sinId: jSin.id, burned: false });

  console.log('• GM adjust and direct edit');
  await gm.send('actor/adjust', { actorIds: ['pc_anthony', 'pc_jane'], nuyen: 500, reason: 'Run', account: sinA.id });
  await settle();
  ok(last('pc_anthony').account === defaultAccount(A(gm, 'pc_anthony')) && last('pc_jane').account === defaultAccount(A(gm, 'pc_jane')), 'several actors: each their default account (a SIN id is ignored)');
  await gm.send('actor/adjust', { actorIds: ['pc_anthony', 'pc_jane'], nuyen: 100, reason: 'Cash run', account: 'cash' });
  await settle();
  ok(last('pc_anthony').account === CASH && last('pc_jane').account === CASH, "several actors: 'cash' applies to all");
  await gm.send('actor/adjust', { actorId: 'pc_anthony', nuyen: -50, reason: 'Fine', account: sinA.id });
  await settle();
  ok(last('pc_anthony').account === sinA.id, 'one actor: the chosen account');
  const before = A(gm, 'pc_anthony').nuyen;
  await gm.send('actor/update', { actorId: 'pc_anthony', patch: { nuyen: before + 1234 } });
  await settle();
  ok(last('pc_anthony').text === 'GM correction' && last('pc_anthony').nuyen === 1234 && last('pc_anthony').account, 'direct nuyen edit writes a « GM correction » line');

  console.log('• default account, burning');
  await rejects(pa.send('actor/setPrimaryAccount', { actorId: 'pc_anthony', account: sinB.id }), /This SIN is burned/, 'burned SIN cannot be the default');
  await rejects(pj.send('actor/setPrimaryAccount', { actorId: 'pc_anthony', account: 'cash' }), /not yours/, "not someone else's runner");
  await gm.send('actor/sinBurn', { actorId: 'pc_anthony', sinId: sinB.id, burned: false });
  await pa.send('actor/setPrimaryAccount', { actorId: 'pc_anthony', account: sinB.id });
  await settle();
  ok(A(pa, 'pc_anthony').bankPrimary === sinB.id, 'owner sets the default account');
  await pa.send('shop/buy', { actorId: 'pc_anthony', items: [{ ref: jacket.id, qty: 1 }] });
  await settle();
  ok(last('pc_anthony').account === sinB.id, 'payments use the default account');
  // Burn sinB through checks (rating 4 vs a rating 6 system: 12 dice vs 4, burns most of the time).
  pa.events.length = 0;
  let burned = false;
  for (let i = 0; i < 20 && !burned; i++) {
    const x = await pa.send<{ sinCheck?: { burnedNow?: boolean } }>('actor/sinCheck', { actorId: 'pc_anthony', sinId: sinB.id, device: 6 });
    burned = !!x.sinCheck?.burnedNow;
  }
  await settle();
  ok(burned && !A(gm, 'pc_anthony').bankPrimary, 'burning the default SIN clears bankPrimary');
  ok(pa.events.some((e) => e.ev === 'sfx' && e.data.id === 'alarm'), 'alarm for the owner');

  console.log('• who sees the ledger');
  ok(A(pa, 'pc_anthony').history.length > 0, 'owner sees their history');
  ok(!A(pj, 'pc_anthony').history?.length && A(pj, 'pc_anthony').sins?.length, "teammates see SINs, not each other's history");
  ok(A(gm, 'pc_anthony').history.length > 0, 'GM sees every history');

  console.log('• SIN bank override');
  await gm.send('actor/updateItem', { actorId: 'pc_anthony', list: 'sins', itemId: sinA.id, patch: { bank: 'Zurich-Orbital Gemeinschaftsbank' } });
  await settle();
  ok(A(gm, 'pc_anthony').sins.find((s) => s.id === sinA.id)?.bank === 'Zurich-Orbital Gemeinschaftsbank', 'GM sets a bank name');
} finally {
  srv.stop();
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
