// Social module tests: shared rules (shared/social.ts) and the server actions of 37-social.ts on an isolated server
// (Lazarus PCs vs NPCs created here).
// Run: node tools/test-social.ts   (port 3670 or SR_TEST_PORT, exit code != 0 on failure)
import {
  SOCIAL_SKILLS, SOCIAL_SKILL_BY_ID, checkMods, modifiersFor, attitudeOf, attitudeStep, socialLines, socialOutcome, modValue, SOCIAL_MODIFIER_BY_ID,
} from '../shared/social.ts';
import { collectModifiers, poolModifiers, rollContext } from '../shared/modifiers.ts';
import { effectsLookup } from '../server/lib/modifiers.ts';
import { startServer, login, client, settle } from './test-client.ts';
import type { Actor, LogEntry, Modifier, SocialTest } from '../shared/types.ts';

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

// ---------------------------------------------------------------------------
// Shared rules
// ---------------------------------------------------------------------------
ok(SOCIAL_SKILLS.length === 8, 'eight social tests');
ok(SOCIAL_SKILL_BY_ID.etiquette.target.skillId === 'perception' && SOCIAL_SKILL_BY_ID.etiquette.target.attr === 'CHA' && SOCIAL_SKILL_BY_ID.etiquette.target.limit === 'social', 'Etiquette → Perception + CHA [Social]');
ok(SOCIAL_SKILL_BY_ID.impersonation.target.attr === 'INT' && SOCIAL_SKILL_BY_ID.impersonation.target.limit === 'mental', 'Impersonation → Perception + INT [Mental]');
ok(!SOCIAL_SKILL_BY_ID.intimidation.target.skillId && SOCIAL_SKILL_BY_ID.intimidation.target.attr2 === 'WIL', 'Intimidation → CHA + WIL');
ok(SOCIAL_SKILL_BY_ID.judgeIntentions.test === 'judgeIntentions' && !SOCIAL_SKILL_BY_ID.judgeIntentions.table, 'Judge Intentions: its own test key, no modifiers table');
ok(modifiersFor('judgeIntentions').length === 0 && modifiersFor('con').some((m) => m.id === 'conEvidence') && !modifiersFor('etiquette').some((m) => m.id === 'conEvidence'), 'rows filtered by test');
ok(attitudeStep('neutral', 1) === 'friendly' && attitudeStep('friendly', 1) === 'friendly' && attitudeStep('hostile', -1) === 'enemy' && attitudeStep('enemy', -1) === 'enemy', 'attitudeStep up / down, clamped');
ok(attitudeOf({ attitudes: { n: { base: 'hostile', byActor: { a: 'suspicious' } } } }, 'n', 'a') === 'suspicious' && attitudeOf({ attitudes: { n: { base: 'hostile' } } }, 'n', 'b') === 'hostile' && attitudeOf({ attitudes: {} }, 'x', 'a') === 'neutral', 'attitudeOf: override › base › neutral');
ok(modValue(SOCIAL_MODIFIER_BY_ID.intImposing, 3) === 3 && modValue(SOCIAL_MODIFIER_BY_ID.intImposing, 5) === null && modValue(SOCIAL_MODIFIER_BY_ID.intImposing, undefined) === 1 && modValue(SOCIAL_MODIFIER_BY_ID.romantic, 9) === 2, 'modValue: range checked, fixed rows fixed');
{
  const c = checkMods('con', [{ id: 'aceInTheHole' }], { gm: false });
  ok('error' in c && /GM/.test(c.error), 'player claiming a target row refused');
  const g = checkMods('con', [{ id: 'aceInTheHole' }, { id: 'intoxicated', side: 'target' }, { id: 'intoxicated' }], { gm: true });
  ok('mods' in g && g.mods.length === 3 && g.mods[1].side === 'target' && g.mods[2].side === 'speaker', 'GM: target rows and § rows on either side');
  const bad = checkMods('etiquette', [{ id: 'conEvidence' }], { gm: true });
  ok('error' in bad && /does not apply/.test(bad.error), 'a row of another test refused');
  const unk = checkMods('etiquette', [{ id: 'nope' }], { gm: true });
  ok('error' in unk && /Unknown/.test(unk.error), 'unknown row refused');
}
{
  const kin = [{ type: 'stat', target: 'judgeIntentionsDefense', value: 2, condition: null, source: { name: 'Kinesics' } }] as unknown as Modifier[];
  const guts = [{ type: 'stat', target: 'composure', value: 2, condition: 'q-fear', source: { name: 'Guts' } }] as unknown as Modifier[];
  const l = socialLines({ skill: 'intimidation', desired: 'harmful', attitude: 'suspicious', mods: [{ id: 'streetCred', value: 0 }, { id: 'subjectStreetCred', value: 0 }, { id: 'aceInTheHole', value: 2 }], crowd: 4 },
    { speaker: { streetCred: 3, blunder: true }, target: { streetCred: 2, mods: [...kin, ...guts] } });
  const v = (list: { label: string; value: number }[], label: string) => list.find((x) => x.label === label)?.value;
  ok(v(l.speaker, 'attitude (Suspicious)') === -1 && v(l.speaker, 'desired result (harmful)') === -3, 'attitude and desired-result lines');
  ok(v(l.speaker, 'Street Cred') === 3 && v(l.speaker, 'subject’s Street Cred') === -2, 'Street Cred lines read from both actors');
  ok(v(l.speaker, 'social blunder') === -2, 'blunder line');
  ok(v(l.target, 'ace in the hole') === 2 && v(l.target, 'crowd') === 2 && v(l.targetLimit, 'crowd') === 4, 'target rows, crowd +2 dice and + backers to the limit');
  ok(v(l.target, 'Kinesics') === 2 && v(l.target, 'Guts') === 2, 'Kinesics and Guts (Intimidation)');
  const n = socialLines({ skill: 'negotiation', desired: 'noValue', mods: [] }, { target: { mods: [...kin, ...guts] } });
  ok(v(n.target, 'Kinesics') === 2 && v(n.target, 'Guts') === undefined, 'Guts only on Intimidation; Kinesics on every test');
  const ji = socialLines({ skill: 'judgeIntentions', desired: 'harmful', attitude: 'hostile', mods: [{ id: 'romantic', value: 2 }] }, {});
  ok(ji.speaker.length === 0, 'Judge Intentions: no table lines');
}
{
  const o = socialOutcome({ skill: 'etiquette', attitude: 'suspicious' }, { speakerHits: 5, targetHits: 2 });
  ok(o.net === 3 && o.success && o.attitudeAfter === 'neutral', 'Etiquette 3 net hits: attitude up one line');
  ok(socialOutcome({ skill: 'con' }, { speakerHits: 2, targetHits: 2 }).success === false, 'a tie fails');
  ok(socialOutcome({ skill: 'etiquette' }, { speakerHits: 2, targetHits: 0, glitch: true }).blunder, 'Etiquette glitch: blunder');
  ok(!socialOutcome({ skill: 'con' }, { speakerHits: 2, targetHits: 0, glitch: true }).blunder, 'other tests: no blunder');
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const srv = await startServer({ port: Number(process.env.SR_TEST_PORT) || 3670, env: { SR_SOCIAL_TEST: '1' } });
try {
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const pc = await client(srv.url, await login(srv.url, { role: 'player', name: 'Chris', characterId: 'pc_christopher' }));
  const pj = await client(srv.url, await login(srv.url, { role: 'player', name: 'Baptou', characterId: 'pc_jane' }));
  const skills = [
    { id: 'perception', name: 'Perception', attr: 'INT', rating: 2 }, { id: 'con', name: 'Con', attr: 'CHA', rating: 1 },
    { id: 'leadership', name: 'Leadership', attr: 'CHA', rating: 3 }, { id: 'negotiation', name: 'Negotiation', attr: 'CHA', rating: 2 },
  ];
  const guard = await gm.send<string>('actor/create', { type: 'npc', name: 'Guard', attributes: { CHA: 3, WIL: 4, INT: 2 }, skills, streetCred: 2 });
  const brave = await gm.send<string>('actor/create', { type: 'npc', name: 'Brave', attributes: { CHA: 2, WIL: 3 }, qualities: [{ name: 'Guts', catalogId: '0d0cb0fc-c79d-418e-9216-8a197369e52d' }] });
  const ghost = await gm.send<string>('actor/create', { type: 'npc', name: 'Ghost', hidden: true, attributes: { CHA: 3, WIL: 3 } });
  await settle();
  ok(gm.state.social && Array.isArray(gm.state.social.tests), 'state.social created');

  // Validation
  const base = { speakerId: 'pc_christopher', targetActorId: guard, skill: 'con' };
  await expectFail(pc.send('social/start', { ...base, skill: 'nope' }), /Unknown social test/, 'unknown skill refused');
  await expectFail(pc.send('social/start', { ...base, mods: [{ id: 'aceInTheHole' }] }), /GM/, 'player claiming a target row refused');
  await expectFail(pc.send('social/start', { ...base, skill: 'intimidation', mods: [{ id: 'intImposing', value: 5 }] }), /out of range/, 'value out of range refused');
  await expectFail(pc.send('social/start', { ...base, mods: [{ id: 'etqAttire' }] }), /does not apply/, 'row of another test refused');
  await expectFail(pc.send('social/start', { ...base, targetActorId: ghost }), /Target not found/, 'hidden NPC refused for players');
  await expectFail(pc.send('social/start', { ...base, speakerId: 'pc_jane' }), /yours|own|vous/i, 'another player’s character refused as speaker');
  await expectFail(pc.send('social/start', { ...base, targetActorId: 'pc_christopher' }), /own target/, 'speaker as their own target refused');
  await expectFail(pc.send('social/start', { ...base, targetActorId: undefined, manual: { name: 'X', pool: 6 } }), /GM/, 'manual target: GM only');

  // Player test → pending, GM notified; the player cannot claim an attitude.
  await gm.send('social/setAttitude', { npcId: guard, attitude: 'suspicious' });
  const st = await pc.send<{ testId: string; status: string }>('social/start', { ...base, skill: 'negotiation', intent: 'Lower the price', desired: 'harmful', attitude: 'friendly', mods: [{ id: 'negChip' }, { id: 'streetCred' }] });
  ok(st.status === 'gm', 'player test waits for the GM');
  await settle();
  const pending = gm.state.social.tests.find((t: SocialTest) => t.id === st.testId)!;
  ok(pending?.attitude === 'suspicious' && pending.intent === 'Lower the price' && pending.mods.length === 2, 'stored attitude used (never the player’s claim), intent and rows kept');
  const pview = pc.state.social.tests.find((t: SocialTest) => t.id === st.testId);
  ok(pview && pview.attitude === undefined && pc.state.social.attitudes === undefined, 'player view: no attitude, no attitudes');
  ok(!pj.state.social.tests.some((t: SocialTest) => t.id === st.testId), 'other players do not see the test');

  // GM resolves: crowd, target modifier. Pools: speaker = plain Negotiation roll + lines; target = Negotiation 2 + CHA 3 + crowd 2.
  const plain = await gm.send<any>('dice/roll', { actorId: 'pc_christopher', skillId: 'negotiation' });
  await gm.send('social/testDice', { speaker: [5], target: [2] });
  const res = await gm.send<any>('social/resolve', { testId: st.testId, crowd: 3, targetModifier: -1 });
  await settle();
  const logOf = (id: string) => gm.state.log.find((e: LogEntry) => e.id === id)!;
  const sRoll = logOf(res.result.speakerLogId).roll!;
  const tRoll = logOf(res.result.targetLogId).roll!;
  // attitude −1, desired −3, bargaining chip +2, Street Cred +8
  ok(sRoll.pool === plain.pool - 1 - 3 + 2 + 8, `speaker pool = plain ${plain.pool} − 1 − 3 + 2 + 8 (got ${sRoll.pool}: ${sRoll.breakdown})`);
  ok(/attitude \(Suspicious\) −1/.test(sRoll.breakdown!) && /Street Cred \+8/.test(sRoll.breakdown!), 'speaker breakdown names the lines');
  ok(tRoll.pool === 2 + 3 + 2 - 1, `target pool Negotiation 2 + CHA 3 + crowd 2 − 1 (got ${tRoll.pool}: ${tRoll.breakdown})`);
  ok(tRoll.limit === 6 + 3 && /^social 6 \+ crowd \+3$/.test(tRoll.limitBreakdown || ''), `target limit = Social 6 ((2×CHA 3 + WIL 4 + ESS 6) / 3) + crowd 3 (got ${tRoll.limit}, ${tRoll.limitBreakdown})`);
  ok(tRoll.secret && logOf(res.result.targetLogId).gmOnly, 'NPC roll secret (GM only)');
  ok(res.result.targetHits === 0 && res.result.net === res.result.speakerHits && res.result.net > 0, 'net hits = speaker − target');
  ok(gm.state.social.tests.find((t: SocialTest) => t.id === st.testId)!.status === 'done', 'test done');
  const pdone = pc.state.social.tests.find((t: SocialTest) => t.id === st.testId)!;
  ok(pdone.result && pdone.result.net === res.result.net && pdone.result.targetLogId === undefined && pdone.crowd === undefined && pdone.targetModifier === undefined, 'player sees net hits, not the target roll nor the GM side');
  ok(!pc.state.log.some((e: LogEntry) => e.id === res.result.targetLogId) && pc.state.log.some((e: LogEntry) => e.id === res.result.speakerLogId), 'player log: own roll, not the NPC roll');
  ok(pc.state.log.some((e: LogEntry) => e.i18n?.key === '{speaker} — {skill} vs {target}: {n} net hits' || e.i18n?.key === '{speaker} — {skill} vs {target}: 1 net hit'), 'summary logged');

  // Pools per skill: Etiquette target Perception 2 + CHA 3 [Social]; Impersonation Perception + INT [Mental]; Leadership + WIL.
  const gmTest = async (skill: string, targetActorId: string, extra: Record<string, unknown> = {}, speakerId = 'pc_christopher') => {
    const r = await gm.send<any>('social/start', { speakerId, targetActorId, skill, roll: true, ...extra });
    await settle();
    return { r, s: logOf(r.result.speakerLogId).roll!, t: r.result.targetLogId ? logOf(r.result.targetLogId).roll! : null };
  };
  await gm.send('social/testDice', { speaker: [2], target: [2] });
  let x = await gmTest('etiquette', guard);
  ok(x.t!.pool === 2 + 3 && x.t!.limitLabel === 'social', `Etiquette target: Perception 2 + CHA 3, Social limit (got ${x.t!.pool}, ${x.t!.limitLabel})`);
  x = await gmTest('impersonation', guard);
  ok(x.t!.pool === 2 + 2 && x.t!.limitLabel === 'mental', `Impersonation target: Perception 2 + INT 2, Mental limit (got ${x.t!.pool}, ${x.t!.limitLabel})`);
  x = await gmTest('leadership', guard);
  ok(x.t!.pool === 3 + 4 && x.t!.limitLabel === 'social', `Leadership target: Leadership 3 + WIL 4 (got ${x.t!.pool})`);
  x = await gmTest('intimidation', brave);
  ok(x.t!.pool === 2 + 3 + 2 && /Guts \+2/.test(x.t!.breakdown || '') && x.t!.limit === null, `Intimidation vs Guts: CHA 2 + WIL 3 + Guts 2, no limit (got ${x.t!.pool}: ${x.t!.breakdown})`);
  x = await gmTest('performance', brave);
  ok(x.t!.pool === 2 + 3, `Performance target: CHA + WIL, no Guts (got ${x.t!.pool})`);
  // Judge Intentions on Jane: WIL + CHA + Kinesics (judgeIntentionsDefense).
  const jane = gm.state.actors.pc_jane as Actor;
  const jmods = collectModifiers(jane, effectsLookup());
  const jiDef = jmods.filter((m) => m.type === 'stat' && m.target === 'judgeIntentionsDefense' && !m.condition).reduce((n, m) => n + (m.value || 0), 0);
  const jOwn = poolModifiers(jmods, rollContext(jane, { attr: 'WIL', attr2: 'CHA' })).total;
  x = await gmTest('judgeIntentions', 'pc_jane', {}, guard);
  ok(jiDef > 0 && x.t!.pool === 3 + 8 + jiDef + jOwn, `Judge Intentions vs Jane: WIL 3 + CHA 8 + Kinesics ${jiDef} (got ${x.t!.pool}: ${x.t!.breakdown})`);
  ok(x.s.pool === 3 + 2 && x.s.label.startsWith('Judge Intentions'), `Judge Intentions speaker: CHA 3 + INT 2 (got ${x.s.pool})`);
  ok(!x.t!.secret, 'a PC target’s roll is not secret');

  // Manual target (GM).
  await gm.send('social/testDice', { speaker: [5], target: [5] });
  const m = await gm.send<any>('social/start', { speakerId: 'pc_christopher', manual: { name: 'Bouncer', pool: 6, limit: 2 }, skill: 'con', roll: true });
  await settle();
  const mRoll = logOf(m.result.targetLogId).roll!;
  ok(mRoll.pool === 6 && mRoll.limit === 2 && m.result.targetHits === 2, `manual target: 6 dice, limit 2 (got ${mRoll.pool} / ${mRoll.limit})`);

  // Etiquette: 3+ net hits move the attitude up one line for this speaker.
  await gm.send('social/testDice', { speaker: [5], target: [2] });
  const e1 = await pc.send<any>('social/start', { speakerId: 'pc_christopher', targetActorId: guard, skill: 'etiquette' });
  const er = await gm.send<any>('social/resolve', { testId: e1.testId });
  await settle();
  ok(er.result.net >= 3 && er.result.attitudeBefore === 'suspicious' && er.result.attitudeAfter === 'neutral', `Etiquette ${er.result.net} net hits: suspicious → neutral`);
  ok(gm.state.social.attitudes?.[guard]?.base === 'suspicious' && gm.state.social.attitudes?.[guard]?.byActor?.pc_christopher === 'neutral', 'attitude stored for this speaker, base kept');
  ok(gm.state.log.some((e: LogEntry) => e.gmOnly && /attitude toward/.test(e.i18n?.key || '')), 'GM-only attitude line');

  // Etiquette glitch: social blunder, −2 on the next social test, then cleared.
  await gm.send('social/testDice', { speaker: [1, 1, 5], target: [2] });
  const g1 = await gm.send<any>('social/start', { speakerId: 'pc_christopher', targetActorId: guard, skill: 'etiquette', roll: true });
  await settle();
  ok(g1.result.glitch && g1.result.blunder && gm.state.social.blunders.pc_christopher, 'Etiquette glitch: blunder stored');
  ok(pc.state.social.blunders.pc_christopher && !pj.state.social.blunders.pc_christopher, 'blunders: own characters only');
  await gm.send('social/testDice', { speaker: [2], target: [2] });
  const g2 = await gm.send<any>('social/start', { speakerId: 'pc_christopher', targetActorId: guard, skill: 'negotiation', roll: true });
  await settle();
  ok(/social blunder −2/.test(logOf(g2.result.speakerLogId).roll!.breakdown || ''), 'next social test: −2 social blunder');
  ok(!gm.state.social.blunders.pc_christopher, 'blunder cleared');

  // First Impression switch passed through `conditions`.
  await gm.send('actor/addItem', { actorId: 'pc_christopher', list: 'qualities', item: { name: 'First Impression', catalogId: '9f25cc0a-c47c-49dd-953c-8fe60628bae8' } });
  await settle();
  const f1 = await pc.send<any>('social/start', { speakerId: 'pc_christopher', targetActorId: guard, skill: 'con', conditions: ['t-meeting-people-the-first-time'] });
  const f0 = await pc.send<any>('social/start', { speakerId: 'pc_christopher', targetActorId: guard, skill: 'con' });
  const fr1 = await gm.send<any>('social/resolve', { testId: f1.testId });
  const fr0 = await gm.send<any>('social/resolve', { testId: f0.testId });
  await settle();
  const fp1 = logOf(fr1.result.speakerLogId).roll!;
  const fp0 = logOf(fr0.result.speakerLogId).roll!;
  ok(fp1.pool === fp0.pool + 2 && (fp1.conditions || []).includes('t-meeting-people-the-first-time'), `First Impression switch: +2 (got ${fp1.pool} vs ${fp0.pool})`);

  // Second Chance on the speaker's roll: the stored hits and net hits follow the reroll.
  await gm.send('social/testDice', { speaker: [2], target: [2] });
  const sc = await pc.send<any>('social/start', { speakerId: 'pc_christopher', targetActorId: guard, skill: 'con' });
  const scr = await gm.send<any>('social/resolve', { testId: sc.testId });
  ok(scr.result.speakerHits === 0 && scr.result.net === 0, 'loaded dice: no hits');
  const again = await pc.send<any>('dice/secondChance', { logId: scr.result.speakerLogId });
  await settle();
  const after = gm.state.social.tests.find((t: SocialTest) => t.id === sc.testId)!.result!;
  ok(after.speakerHits === again.hits && after.net === again.hits - after.targetHits, `Second Chance: hits ${again.hits} → net ${after.net}`);
  ok(again.hits === 0 || gm.state.log.some((e: LogEntry) => /^Second Chance/.test(e.i18n?.key || '')), 'net hits change logged');

  // Drop: the asking player or the GM, only while waiting.
  const d = await pc.send<any>('social/start', { speakerId: 'pc_christopher', targetActorId: guard, skill: 'con' });
  await expectFail(pj.send('social/drop', { testId: d.testId }), /GM|player who asked/, 'another player cannot drop it');
  await pc.send('social/drop', { testId: d.testId });
  await settle();
  ok(gm.state.social.tests.find((t: SocialTest) => t.id === d.testId)!.status === 'dropped', 'dropped by the asking player');
  await expectFail(gm.send('social/resolve', { testId: d.testId }), /already settled/, 'a dropped test cannot be rolled');

  // setAttitude: base, override, clear; players refused.
  await gm.send('social/setAttitude', { npcId: guard, attitude: 'hostile', speakerId: 'pc_jane' });
  await settle();
  ok(gm.state.social.attitudes?.[guard].byActor?.pc_jane === 'hostile', 'per-character override');
  await gm.send('social/setAttitude', { npcId: guard, attitude: null, speakerId: 'pc_jane' });
  await settle();
  ok(!gm.state.social.attitudes?.[guard].byActor?.pc_jane, 'override cleared');
  await expectFail(pc.send('social/setAttitude', { npcId: guard, attitude: 'friendly' }), /GM|MJ/i, 'players cannot set attitudes');

  // Target token: players need it visible on the active map.
  const mapId = await gm.send<string>('maps/create', { name: 'Social', width: 20, height: 10 });
  await gm.send('maps/setActive', { mapId });
  await gm.send('maps/addToken', { mapId, token: { actorId: 'pc_christopher', x: 2, y: 2 } });
  await gm.send('maps/addToken', { mapId, token: { actorId: guard, x: 4, y: 2 } });
  await gm.send('maps/addToken', { mapId, token: { actorId: brave, x: 6, y: 2, hidden: true } });
  await settle();
  const tok = gm.state.maps[mapId].tokens.find((t) => t.actorId === guard)!;
  const r1 = await pc.send<any>('social/start', { speakerId: 'pc_christopher', targetTokenId: tok.id, skill: 'con' });
  ok(r1.status === 'gm', 'visible token as target');
  await expectFail(pc.send('social/start', { speakerId: 'pc_christopher', targetActorId: brave, skill: 'con' }), /Target not found/, 'actor whose only token is hidden refused');

  pc.close();
  pj.close();
  gm.close();
} finally {
  await srv.stopAndWait();
}

console.log(`${failures ? '✗' : '✓'} social: ${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
