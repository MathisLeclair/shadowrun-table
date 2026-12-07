// Campaign clock tests (#203): shared/clock.ts, then server/modules/51-clock.ts and its time hooks (spirits at sunrise / sunset,
// background counts fading, timed effects, a fight's turns, downtime days) on an isolated server.
// Run: node tools/test-clock.ts   (port 3656, exit code != 0 on failure)
import {
  DAY_SEC, HOUR_SEC, addDays, advanceClock, cleanIsoDate, crossings, daysBetween, fadeBackgroundCount, fmtClockTime, fmtSpan, isDaytime, nextSunEvent,
  normalizeClock, parseClockTime, secondsUntil, timeOfDay, worldDate,
} from '../shared/clock.ts';
import type { ActiveEffect, BackgroundCount, LogEntry } from '../shared/types.ts';

let failures = 0;
let passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗ ' + msg);
  }
}
async function expectFail(p: Promise<unknown>, re: RegExp, msg: string) {
  try {
    await p;
    ok(false, `${msg} (should have failed)`);
  } catch (e) {
    ok(re.test((e as Error).message), `${msg} — got: ${(e as Error).message}`);
  }
}
const H = HOUR_SEC;

// ---------------------------------------------------------------------------
// shared/clock.ts
// ---------------------------------------------------------------------------
ok(timeOfDay(-60) === DAY_SEC - 60 && timeOfDay(DAY_SEC + 5) === 5, 'timeOfDay wraps both ways');
ok(fmtClockTime(6 * H + 5 * 60) === '06:05' && parseClockTime('6:05') === 6 * H + 300 && parseClockTime('24:00') === null && parseClockTime('x') === null, 'HH:MM both ways');
ok(fmtSpan(45) === '45 s' && fmtSpan(600) === '10 min' && fmtSpan(H) === '1 h' && fmtSpan(H + 1800) === '1 h 30 min', 'fmtSpan');
ok(cleanIsoDate('2080-02-29') === '2080-02-29' && cleanIsoDate('2081-02-29') === '' && cleanIsoDate('nope') === '', 'cleanIsoDate checks the calendar (2080 is a leap year)');
ok(addDays('2080-12-31', 1) === '2081-01-01' && addDays('2080-03-01', -1) === '2080-02-29' && daysBetween('2080-01-01', '2080-03-01') === 60, 'addDays / daysBetween');
ok(worldDate({ epoch: '2080-03-10' }, 4) === '2080-03-14' && worldDate({}, 4) === '', 'worldDate = epoch + day');
const n0 = normalizeClock(undefined);
ok(n0.time === 8 * H && n0.sunrise === 6 * H && n0.sunset === 18 * H && n0.epoch === undefined, 'defaults: 08:00, sun 06:00 / 18:00, no date');
ok(normalizeClock({ time: 99999, epoch: 'bad' } as never).time === 99999 - DAY_SEC && normalizeClock({ epoch: 'bad' } as never).epoch === undefined, 'normalizeClock repairs');
// Crossings in (from, to]: reaching 06:00 exactly counts, starting at 06:00 does not.
ok(crossings(5 * H, 6 * H, 6 * H) === 1 && crossings(6 * H, 7 * H, 6 * H) === 0 && crossings(0, 3 * DAY_SEC, 6 * H) === 3, 'crossings');
ok(secondsUntil(5 * H, 6 * H) === H && secondsUntil(6 * H, 6 * H) === DAY_SEC && secondsUntil(20 * H, 6 * H) === 10 * H, 'secondsUntil (a full day when it is that time now)');
ok(isDaytime({ time: 12 * H, sunrise: 6 * H, sunset: 18 * H }) && !isDaytime({ time: 19 * H, sunrise: 6 * H, sunset: 18 * H }) && isDaytime({ time: H, sunrise: 6 * H, sunset: 2 * H }), 'isDaytime (sunset after midnight too)');
ok(JSON.stringify(nextSunEvent({ time: 12 * H, sunrise: 6 * H, sunset: 18 * H })) === JSON.stringify({ event: 'sunset', in: 6 * H }), 'nextSunEvent');
const adv = advanceClock(3, { time: 22 * H, sunrise: 6 * H, sunset: 18 * H }, 10 * H);
ok(adv.day === 4 && adv.time === 8 * H && adv.days === 1 && adv.sunrises === 1 && adv.sunsets === 0, `advanceClock over midnight and a sunrise (${JSON.stringify(adv)})`);
ok(JSON.stringify(fadeBackgroundCount(3, 0, 1800)) === JSON.stringify({ rating: 3, carry: 1800 }), 'half an hour: no point lost yet');
ok(JSON.stringify(fadeBackgroundCount(3, 1800, 1800)) === JSON.stringify({ rating: 2, carry: 0 }), 'the second half hour: −1');
ok(JSON.stringify(fadeBackgroundCount(2, 0, 5 * H)) === JSON.stringify({ rating: 0, carry: 0 }), 'gone after its rating in hours');

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const { startServer, login, client, settle } = await import('./test-client.ts');
const now = Date.now();
const mage = {
  id: 'pc_mage', type: 'pc', name: 'Mage', metatype: 'Human',
  attributes: { BOD: 3, AGI: 3, REA: 3, STR: 3, WIL: 5, LOG: 5, INT: 4, CHA: 3, EDG: 2, ESS: 6, MAG: 6 },
  condition: { physical: 0, stun: 0, overflow: 0 },
};
const spirit = (id: string, bound: boolean) => ({
  id, type: 'npc', name: id, metatype: 'Spirit',
  attributes: { BOD: 3, AGI: 3, REA: 3, STR: 3, WIL: 3, LOG: 3, INT: 3, CHA: 3, EDG: 3, ESS: 3, MAG: 3 },
  condition: { physical: 0, stun: 0, overflow: 0 },
  spirit: { type: 'Spirit of Air', force: 3, summonerId: 'pc_mage', services: 2, bound, materialized: false, optionalPowers: [], ts: now },
});
const srv = await startServer({
  port: 3656,
  tables: [{
    id: 'lazarus',
    state: {
      version: 1, config: { gmPassword: 'lazarus', campaignName: 'Clock', lang: 'en' }, users: {}, log: [],
      actors: { pc_mage: mage, sp_free: spirit('sp_free', false), sp_bound: spirit('sp_bound', true) },
    },
  }],
});
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const pl = await client(srv.url, await login(srv.url, { role: 'player', name: 'Player', characterId: 'pc_mage' }));
  const clock = () => gm.state.clock;
  const day = () => gm.state.training.daysElapsed;
  const logged = (key: string) => gm.state.log.filter((e: LogEntry) => e.i18n?.key === key);

  // The slice, for everyone.
  ok(clock()?.time === 8 * H && clock().sunrise === 6 * H && clock().sunset === 18 * H && day() === 0, `clock created at 08:00, day 0 (${JSON.stringify(clock())})`);
  ok(pl.state.clock?.time === 8 * H, 'players receive the clock');

  // Rights and validation.
  await expectFail(pl.send('clock/advance', { seconds: 600 }), /GM/, 'advance: GM only');
  await expectFail(pl.send('clock/set', { time: '10:00' }), /GM/, 'set: GM only');
  await expectFail(gm.send('clock/advance', { seconds: 0 }), /between 1 second and 24 hours/, 'advance 0 refused');
  await expectFail(gm.send('clock/advance', { seconds: DAY_SEC + 1 }), /between 1 second and 24 hours/, 'more than a day refused (that is downtime)');
  await expectFail(gm.send('clock/set', { time: '25:00' }), /Invalid time/, 'bad time refused');
  await expectFail(gm.send('clock/set', { date: '2080-02-30' }), /Invalid date/, 'bad date refused');
  await expectFail(gm.send('clock/set', { sunrise: '18:00' }), /same time/, 'sunrise = sunset refused');

  // A timed effect of 30 minutes, a background count 2 and a permanent 1.
  const { effectId } = await gm.send<{ effectId: string }>('gear/addEffect', { actorId: 'pc_mage', name: 'Test drug', minutes: 30, effects: [{ type: 'limit', target: 'mental', value: 1 }] });
  const { id: bg2 } = await gm.send<{ id: string }>('magic/addBackgroundCount', { rating: 2, label: 'Firefight' });
  const { id: bgP } = await gm.send<{ id: string }>('magic/addBackgroundCount', { rating: 1, label: 'Old massacre', permanent: true });
  await expectFail(pl.send('magic/addBackgroundCount', { rating: 1 }), /GM/, 'background count: GM only');
  await expectFail(gm.send('magic/addBackgroundCount', { rating: 13 }), /rating from 1 to 12/, 'rating above 12 refused');
  const { id: bg5 } = await gm.send<{ id: string }>('magic/addBackgroundCount', { rating: 5, label: 'Toxic site' });
  await settle();
  const bgs = () => (gm.state.magic.backgroundCounts || {}) as Record<string, BackgroundCount>;
  ok(bgs()[bg2]?.rating === 2 && !bgs()[bg2].permanent && bgs()[bgP]?.permanent && bgs()[bg5]?.permanent, 'background counts added (4 or more is always permanent, R&G p. 177)');
  ok(pl.state.magic.backgroundCounts === undefined, 'players do not see background counts');
  const effect = () => (gm.state.actors.pc_mage.effects || []).find((e: ActiveEffect) => e.id === effectId);
  ok(effect(), 'effect running');

  // + 10 min: nothing ends.
  const r1 = await gm.send<{ time: number; days: number }>('clock/advance', { seconds: 600 });
  await settle();
  ok(r1.time === 8 * H + 600 && clock().time === 8 * H + 600 && effect(), `+10 min: 08:10, the effect still runs (${JSON.stringify(r1)} ${JSON.stringify(clock())} ${JSON.stringify(effect()?.until)})`);
  ok(logged('🕒 {span} pass: it is {time}.').some((e) => e.i18n?.params?.span === '10 min' && e.i18n.params.time === '08:10'), 'logged for everyone');
  ok(pl.state.log.some((e: LogEntry) => e.i18n?.key === '🕒 {span} pass: it is {time}.'), 'players see the log line');

  // + 1 h: the 30-minute effect ends; the background count 2 → 1; the permanent ones stay.
  await gm.send('clock/advance', { seconds: H });
  await settle();
  ok(!effect(), 'the 30-minute effect ended after an hour of clock');
  ok(bgs()[bg2]?.rating === 1 && bgs()[bgP]?.rating === 1 && bgs()[bg5]?.rating === 5, `temporary −1 per hour, permanent unchanged (${JSON.stringify(bgs())})`);

  // Spirits: to the next sunset (18:00) — the unbound one leaves, the bound one stays; the background count 1 is gone.
  ok(!!gm.state.actors.sp_free && !!gm.state.actors.sp_bound, 'both spirits there before sunset');
  const r2 = await gm.send<{ seconds: number; sunsets: number; time: number }>('clock/advance', { to: 'sunset' });
  await settle();
  ok(r2.seconds === 18 * H - (9 * H + 600) && r2.sunsets === 1 && clock().time === 18 * H, `to sunset: 18:00 (${JSON.stringify(r2)})`);
  ok(!gm.state.actors.sp_free && !!gm.state.actors.sp_bound, 'sunset: the unbound spirit left, the bound one stays (SR5 p. 300-301)');
  ok(logged('Sunrise / sunset: {name} leaves.').length === 1, 'the departure is logged');
  const keys = gm.state.log.map((e: LogEntry) => e.i18n?.key);
  ok(keys.lastIndexOf('🕒 {span} pass: it is {time}.') < keys.indexOf('Sunrise / sunset: {name} leaves.'), 'the clock line comes before what the hooks log');
  ok(!bgs()[bg2], 'the temporary background count faded away');
  ok(gm.state.log.some((e: LogEntry) => e.i18n?.key === 'The background count of {label} has faded away.' && e.gmOnly), 'GM-only log when it fades away');
  ok(!pl.state.log.some((e: LogEntry) => e.i18n?.key === 'The background count of {label} has faded away.'), 'players do not get that line');

  // Over midnight: the day moves (calendar only), the time wraps.
  await gm.send('clock/advance', { seconds: 8 * H });
  await settle();
  ok(day() === 1 && clock().time === 2 * H, `+8 h from 18:00: day 1, 02:00 (day ${day()}, ${clock().time})`);
  ok(logged('🕒 {span} pass: day {day} begins, it is {time}.').length === 1, 'a new day is logged');

  // Set: time and date (the day number stays, the date of day 0 moves), no hooks.
  const s1 = await gm.send<{ epoch: string; day: number }>('clock/set', { time: '07:30', date: '2080-03-14' });
  await settle();
  ok(clock().time === 7 * H + 1800 && clock().epoch === '2080-03-13' && s1.day === 1, `set 07:30, today 14 March 2080 → day 0 = 13 March (${JSON.stringify(clock())})`);
  ok(logged('🕒 The GM sets the clock: {date}, {time}.').some((e) => e.i18n?.params?.date === '2080-03-14'), 'set logged with the date');
  await gm.send('clock/set', { sunrise: '05:15', sunset: '21:00' });
  await settle();
  ok(clock().sunrise === 5 * H + 900 && clock().sunset === 21 * H, 'sunrise / sunset set');

  // A fight: 4 Combat Turns → +12 s on the clock when it ends; a running effect is not counted twice.
  const { effectId: e2 } = await gm.send<{ effectId: string }>('gear/addEffect', { actorId: 'pc_mage', name: 'Long drug', minutes: 60, effects: [{ type: 'limit', target: 'mental', value: 1 }] });
  await gm.send('combat/start', { includeMapTokens: false, force: true });
  await gm.send('combat/add', { actorIds: ['pc_mage'] });
  for (let i = 0; i < 3; i++) await gm.send('combat/newTurn', {});
  await settle();
  const t0 = clock().time;
  await gm.send('combat/end', {});
  await settle();
  ok(clock().time === t0 + 12, `4 Combat Turns: +12 s (${clock().time - t0})`);
  const u2 = (gm.state.actors.pc_mage.effects || []).find((e: ActiveEffect) => e.id === e2)?.until as { ts?: number } | undefined;
  ok(u2?.ts !== undefined && u2.ts - Date.now() > 60 * 60 * 1000 - 12 * 1000 - 5000, `the fight's turns were counted once for the effect (${u2?.ts !== undefined ? u2.ts - Date.now() : 'none'} ms left)`);

  // Downtime days: the day moves by training/advanceDays, the time of day stays, the hooks see the days pass (background counts fade).
  const { id: bg3 } = await gm.send<{ id: string }>('magic/addBackgroundCount', { rating: 3, label: 'Blast' });
  const dayBefore = day();
  const timeBefore = clock().time;
  await gm.send('training/advanceDays', { days: 2 });
  await settle();
  ok(day() === dayBefore + 2 && clock().time === timeBefore, `downtime: +2 days, same time (${day()}, ${clock().time})`);
  ok(!bgs()[bg3] && bgs()[bgP], 'downtime: temporary background counts gone, permanent ones stay');
  ok(gm.state.actors.sp_bound, 'the bound spirit is still there after downtime');
  // Downtime for a few characters only: the calendar does not move, nor the hooks.
  const { id: bg4 } = await gm.send<{ id: string }>('magic/addBackgroundCount', { rating: 3, label: 'Private' });
  await gm.send('training/advanceDays', { days: 3, actorIds: ['pc_mage'] });
  await settle();
  ok(day() === dayBefore + 2 && bgs()[bg4]?.rating === 3, 'downtime for some characters: no calendar move, no fade');

  // Update / remove a background count.
  await gm.send('magic/updateBackgroundCount', { id: bg4, rating: 2, label: 'Renamed', permanent: true });
  await settle();
  ok(bgs()[bg4]?.rating === 2 && bgs()[bg4].label === 'Renamed' && bgs()[bg4].permanent, 'updated');
  await gm.send('magic/updateBackgroundCount', { id: bg4, rating: 0 });
  await settle();
  ok(!bgs()[bg4], 'rating 0 removes it');
  await gm.send('magic/removeBackgroundCount', { id: bgP });
  await settle();
  ok(!bgs()[bgP], 'removed');
  await expectFail(gm.send('magic/removeBackgroundCount', { id: bgP }), /not found/, 'removing twice refused');

  // Clearing the date.
  await gm.send('clock/set', { date: '' });
  await settle();
  ok(clock().epoch === undefined, 'date cleared');

  gm.close();
  pl.close();
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await srv.stop();
}

console.log(`test-clock: ${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
