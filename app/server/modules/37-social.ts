// Social module: owner of state.social (NPC attitudes, social blunders, social tests). An opposed social test (SR5 p. 139-141,
// Judge Intentions p. 152): the player picks speaker, target, skill, desired result and the speaker-side rows of the Social
// Modifiers table; the GM confirms the attitude and the target-side rows; the server rolls both sides with performRoll and
// stores the net hits. Rules: shared/social.ts. Feature page: docs/modules/social.md; rules: docs/rules/social.md.
import { performRoll, getActor, requireOwn, secondChanceHooks } from './10-characters.ts';
import type { PerformedRoll, RollBonusLine } from './10-characters.ts';
import type { ActionError } from '../errors.ts';
import { actorModifiers, effectsLookup } from '../lib/modifiers.ts';
import { createVisionContext, visibilityForUser, tokenInMask } from '../../shared/vision.ts';
import {
  SOCIAL_SKILL_BY_ID, SOCIAL_MODIFIER_BY_ID, isSocialSkill, isAttitude, isDesired, checkMods, claimSide, attitudeOf, socialLines, socialOutcome, ATTITUDE_BY_ID,
} from '../../shared/social.ts';
import type { SocialSideInfo } from '../../shared/social.ts';
import type {
  ActionContext, ActionDef, Actor, ActorId, Attitude, DesiredId, GameMap, I18nParamValue, ServerModule, SocialModClaim, SocialSkillId, SocialState, SocialTest,
  SocialView, TableState, Token,
} from '../../shared/types.ts';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = 200): string => (v === undefined || v === null ? '' : String(v).slice(0, max));
const clampInt = (v: unknown, lo: number, hi: number, d = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const tk = (s: string): string => s;
const MAX_TESTS = 40;

/** state.social, created and normalised on demand. */
export function slice(state: TableState): SocialState {
  state.social ||= {} as SocialState;
  const s = state.social;
  if (!isObj(s.attitudes)) s.attitudes = {};
  if (!isObj(s.blunders)) s.blunders = {};
  if (!Array.isArray(s.tests)) s.tests = [];
  return s;
}

type StartPayload = {
  speakerId?: unknown; targetActorId?: unknown; targetTokenId?: unknown; manual?: { name?: unknown; pool?: unknown; limit?: unknown } | null;
  skill?: unknown; intent?: unknown; desired?: unknown; mods?: unknown; modifier?: unknown; useSpec?: unknown; explode?: unknown;
  conditions?: unknown; ignore?: unknown; roll?: unknown;
};
type ResolvePayload = {
  testId?: unknown; attitude?: unknown; remember?: unknown; desired?: unknown; mods?: unknown; crowd?: unknown; targetModifier?: unknown; modifier?: unknown;
};

const strList = (v: unknown, n: number, max: number): string[] => (Array.isArray(v) ? v.slice(0, n).map((x) => str(x, max)).filter(Boolean) : []);
const targetActorId = (t: SocialTest): ActorId | null => ('actorId' in t.target ? t.target.actorId : null);
const findTest = (ctx: ActionContext, id: unknown): SocialTest => {
  const t = slice(ctx.state).tests.find((x) => x.id === str(id, 80));
  if (!t) ctx.fail('Social test not found');
  return t;
};

/** Is an actor shown to this player on the active map? (no token there = yes; tokens there: one must be visible). */
function visibleToPlayer(ctx: ActionContext, actorId: ActorId): boolean {
  const map: GameMap | undefined = ctx.state.maps?.[ctx.state.scene?.activeMapId as string];
  if (!map) return true;
  const toks = (map.tokens || []).filter((t) => t.actorId === actorId);
  if (!toks.length) return true;
  const shown = toks.filter((t) => !t.hidden);
  if (!shown.length) return false;
  const { visible } = visibilityForUser(map, ctx.user, ctx.state.actors, createVisionContext(map), effectsLookup());
  return shown.some((t) => tokenInMask(t, visible, map.width, map.height));
}

/** The target actor of a start payload (actor id or a token with a sheet), checked for players. */
function pickTarget(ctx: ActionContext, p: StartPayload, speakerId: ActorId): Actor {
  let id: ActorId | null = p.targetActorId ? str(p.targetActorId, 80) : null;
  if (!id && p.targetTokenId) {
    const tid = str(p.targetTokenId, 80);
    const active = ctx.state.maps?.[ctx.state.scene?.activeMapId as string];
    const maps: GameMap[] = ctx.isGM ? [active, ...Object.values(ctx.state.maps || {})].filter(Boolean) as GameMap[] : active ? [active] : [];
    let tok: Token | undefined;
    for (const m of maps) if ((tok = (m.tokens || []).find((t) => t.id === tid))) break;
    if (!tok || (!ctx.isGM && tok.hidden)) ctx.fail('Target not found');
    if (!tok.actorId || tok.vehicleId) ctx.fail('This token has no character sheet');
    id = tok.actorId;
  }
  if (!id) ctx.fail('Choose a target');
  const a = ctx.state.actors[id];
  if (!a || (!ctx.isGM && a.type === 'npc' && a.hidden)) ctx.fail('Target not found');
  if (a.id === speakerId) ctx.fail('The speaker cannot be their own target');
  if (!ctx.isGM && !visibleToPlayer(ctx, a.id)) ctx.fail('Target not found');
  return getActor(ctx, a.id);
}

/** Speaker-side switches a player may leave out: only bonuses (performRoll then rolls as the GM, who may drop anything). */
function cleanIgnore(ctx: ActionContext, a: Actor, ignore: string[]): string[] {
  if (ctx.isGM || !ignore.length) return ignore;
  const ok = new Set(actorModifiers(a).filter((m) => (Number(m.value) || 0) > 0).map((m) => m.id));
  return ignore.filter((id) => ok.has(id));
}

/** Keep the newest MAX_TESTS tests; pending ones are never dropped. */
function addTest(s: SocialState, t: SocialTest): void {
  s.tests.unshift(t);
  for (let i = s.tests.length - 1; s.tests.length > MAX_TESTS && i >= 0; i--) if (s.tests[i].status !== 'gm') s.tests.splice(i, 1);
}

/** A side's facts for socialLines: Street Cred, modifiers (Kinesics, Guts), pending blunder. */
function sideInfo(ctx: ActionContext, a: Actor | null): SocialSideInfo {
  if (!a) return {};
  return { streetCred: Number(a.streetCred) || 0, mods: actorModifiers(a), blunder: !!slice(ctx.state).blunders[a.id] };
}

const skillParam = (skill: SocialSkillId): I18nParamValue => ({ t: SOCIAL_SKILL_BY_ID[skill].label });
const targetName = (ctx: ActionContext, t: SocialTest): string => {
  const id = targetActorId(t);
  return id ? ctx.state.actors[id]?.name || '?' : 'name' in t.target ? t.target.name : '?';
};

// Test hook: SR_SOCIAL_TEST=1 enables 'social/testDice' to load the dice of each side (faces cycled in order; none = random).
let testDice: { speaker?: number[]; target?: number[] } = {};
const loadedRng = (side: 'speaker' | 'target'): (() => number) | undefined => {
  const faces = testDice[side];
  if (!faces?.length) return undefined;
  let i = 0;
  return () => (faces[i++ % faces.length] - 0.5) / 6;
};

/** Roll both sides, store the outcome, log the summary. */
function resolve(ctx: ActionContext, t: SocialTest): SocialTest['result'] {
  const s = slice(ctx.state);
  const def = SOCIAL_SKILL_BY_ID[t.skill];
  const speaker = getActor(ctx, t.speakerId);
  const tid = targetActorId(t);
  const target = tid ? getActor(ctx, tid) : null;
  const tName = targetName(ctx, t);
  const lines = socialLines(t, { speaker: sideInfo(ctx, speaker), target: target ? sideInfo(ctx, target) : { blunder: false } });
  const bonus = (l: { label: string; value: number }[]): RollBonusLine[] => l.map((x) => ({ label: x.label, value: x.value }));

  // Speaker: the social skill + CHA [Social] (Judge Intentions: CHA + INT, its own test key), with their switches and Edge.
  const sp = def.speaker;
  const speakerLabel = `${def.label} vs ${tName}`; // English rendering of labelI18n
  const sr: PerformedRoll = performRoll(ctx, {
    actorId: speaker.id, ...(sp.skillId ? { skillId: sp.skillId } : { attr: sp.attr, attr2: sp.attr2, ...(def.test ? { test: def.test } : {}) }),
    useSpec: !!t.useSpec, explode: !!t.explode, conditions: t.conditions || [], ignore: t.ignore || [], modifier: t.modifier || 0, label: speakerLabel,
  }, {
    bonus: bonus(lines.speaker), rng: loadedRng('speaker'),
    logExtra: { labelI18n: { key: tk('{skill} vs {target}'), params: { skill: skillParam(t.skill), target: tName } }, social: { testId: t.id, side: 'speaker' } },
  });

  // Target: the table's skill / attributes; an NPC's roll is secret. A pool of zero resists with no hits.
  const tg = def.target;
  const targetLabel = `Resisting ${def.label} (${speaker.name})`; // English rendering of labelI18n
  const targetExtra = { labelI18n: { key: tk('Resisting {skill} ({speaker})'), params: { skill: skillParam(t.skill), speaker: speaker.name } }, social: { testId: t.id, side: 'target' as const } };
  let tr: PerformedRoll | null = null;
  try {
    if (target) {
      tr = performRoll(ctx, {
        actorId: target.id, ...(tg.skillId ? { skillId: tg.skillId, attr: tg.attr } : { attr: tg.attr, attr2: tg.attr2 }),
        modifier: t.targetModifier || 0, label: targetLabel, secret: target.type === 'npc',
      }, { bonus: bonus(lines.target), rng: loadedRng('target'), ...(tg.limit && tg.skillId ? { limitName: tg.limit } : {}), limitBonus: bonus(lines.targetLimit), logExtra: targetExtra });
    } else if ('name' in t.target) {
      const crowd = lines.targetLimit.reduce((n, l) => n + l.value, 0);
      const lim = t.target.limit ? t.target.limit + crowd : null;
      tr = performRoll(ctx, { pool: t.target.pool || 0, limit: lim, modifier: t.targetModifier || 0, label: targetLabel, secret: true }, { bonus: bonus(lines.target), rng: loadedRng('target'), logExtra: targetExtra, author: t.target.name });
    }
  } catch (e) {
    if ((e as ActionError)?.i18nKey !== 'Dice pool of zero: automatic failure') throw e;
    tr = null;
  }

  const out = socialOutcome(t, { speakerHits: sr.hits, targetHits: tr?.hits ?? 0, glitch: sr.glitch, critGlitch: sr.critGlitch });
  // A pending blunder is used up by this test (either side); an Etiquette glitch leaves a new one on the speaker.
  if (lines.speaker.some((l) => l.label === 'social blunder')) delete s.blunders[speaker.id];
  if (target && lines.target.some((l) => l.label === 'social blunder')) delete s.blunders[target.id];
  if (out.blunder) s.blunders[speaker.id] = ctx.now;
  const result: NonNullable<SocialTest['result']> = {
    speakerHits: sr.hits, targetHits: tr?.hits ?? 0, net: out.net, glitch: !!sr.glitch, critGlitch: !!sr.critGlitch, speakerLogId: sr.logId,
    ...(tr ? { targetLogId: tr.logId } : {}), ...(out.blunder ? { blunder: true } : {}),
  };
  // Etiquette, 3+ net hits: the NPC's attitude toward this speaker moves up one line (SR5 p. 141).
  if (out.attitudeAfter && target) {
    result.attitudeBefore = t.attitude || 'neutral';
    result.attitudeAfter = out.attitudeAfter;
    setAttitude(s, target.id, out.attitudeAfter, speaker.id);
  }
  t.result = result;
  t.status = 'done';

  const hiddenSpeaker = speaker.type === 'npc' && !!speaker.hidden;
  const params = { speaker: speaker.name, skill: skillParam(t.skill), target: tName, n: Math.max(0, out.net) };
  const key = out.net <= 0 ? tk('{speaker} — {skill} vs {target}: no net hits, failure') : out.net === 1 ? tk('{speaker} — {skill} vs {target}: 1 net hit') : tk('{speaker} — {skill} vs {target}: {n} net hits');
  ctx.log({ kind: 'system', userId: ctx.user.id, author: speaker.name, i18n: { key, params }, ...(hiddenSpeaker ? { gmOnly: true } : {}) });
  if (result.attitudeAfter) {
    ctx.log({
      kind: 'system', userId: ctx.user.id, author: speaker.name, gmOnly: true,
      i18n: { key: tk('{npc}’s attitude toward {speaker}: {before} → {after}'), params: { npc: tName, speaker: speaker.name, before: { t: ATTITUDE_BY_ID[result.attitudeBefore!].label }, after: { t: ATTITUDE_BY_ID[result.attitudeAfter].label } } },
    });
  }
  return result;
}

/**
 * Second Chance on one side's roll (SR5 p. 57): the test's hits and net hits follow; an Etiquette attitude change is
 * applied or taken back. A glitch stays a glitch (Edge cannot undo it), so the blunder is unchanged.
 */
secondChanceHooks.push((ctx, entry) => {
  const info = entry.roll?.social;
  if (!info) return;
  const s = slice(ctx.state);
  const t = s.tests.find((x) => x.id === info.testId);
  const r = t?.result;
  if (!t || !r || t.status !== 'done') return;
  if (info.side === 'speaker' && r.speakerLogId === entry.id) r.speakerHits = entry.roll!.hits;
  else if (info.side === 'target' && r.targetLogId === entry.id) r.targetHits = entry.roll!.hits;
  else return;
  const was = r.net;
  const out = socialOutcome({ skill: t.skill, attitude: r.attitudeBefore || t.attitude }, { speakerHits: r.speakerHits, targetHits: r.targetHits });
  r.net = out.net;
  const tid = targetActorId(t);
  if (tid && t.skill === 'etiquette') {
    if (out.attitudeAfter && !r.attitudeAfter) {
      r.attitudeBefore = t.attitude || 'neutral';
      r.attitudeAfter = out.attitudeAfter;
      setAttitude(s, tid, out.attitudeAfter, t.speakerId);
    } else if (!out.attitudeAfter && r.attitudeAfter) {
      setAttitude(s, tid, r.attitudeBefore || 'neutral', t.speakerId);
      delete r.attitudeBefore;
      delete r.attitudeAfter;
    }
  }
  if (was === r.net) return;
  const speaker = ctx.state.actors[t.speakerId];
  const n = Math.max(0, r.net);
  const key = r.net <= 0 ? tk('Second Chance — {speaker} vs {target}: no net hits now') : r.net === 1 ? tk('Second Chance — {speaker} vs {target}: 1 net hit now') : tk('Second Chance — {speaker} vs {target}: {n} net hits now');
  ctx.log({ kind: 'system', userId: ctx.user.id, author: speaker?.name || '?', i18n: { key, params: { speaker: speaker?.name || '?', target: targetName(ctx, t), n } }, ...(speaker?.type === 'npc' && speaker.hidden ? { gmOnly: true } : {}) });
});

/** Store an attitude: toward everyone (no speaker), or toward one speaker (an override equal to the base is dropped). */
function setAttitude(s: SocialState, npcId: ActorId, attitude: Attitude | null, speakerId?: ActorId | null): void {
  const e = (s.attitudes[npcId] ||= { base: 'neutral' });
  if (!speakerId) {
    if (attitude) e.base = attitude;
  } else {
    e.byActor ||= {};
    if (!attitude || attitude === e.base) delete e.byActor[speakerId];
    else e.byActor[speakerId] = attitude;
    if (!Object.keys(e.byActor).length) delete e.byActor;
  }
  if (e.base === 'neutral' && !e.byActor) delete s.attitudes[npcId];
}

const actions: Record<string, ActionDef> = {
  // Start a social test (owner of the speaker, or GM). A player's test waits for the GM (status 'gm'); a GM test with
  // `roll: true` is rolled at once.
  'social/start': {
    role: 'any',
    handler(ctx: ActionContext, p: StartPayload) {
      p = isObj(p) ? p : {};
      const s = slice(ctx.state);
      if (!isSocialSkill(p.skill)) ctx.fail('Unknown social test');
      const skill = p.skill as SocialSkillId;
      const speaker = getActor(ctx, str(p.speakerId, 80));
      requireOwn(ctx, speaker.id);
      if (!speaker.attributes) ctx.fail('This character has no sheet');
      let target: SocialTest['target'];
      let targetActor: Actor | null = null;
      if (p.manual && !p.targetActorId && !p.targetTokenId) {
        if (!ctx.isGM) ctx.fail('Only the GM can enter a target by hand');
        const name = str(p.manual.name, 80).trim() || 'NPC';
        target = { name, pool: clampInt(p.manual.pool, 0, 40), limit: p.manual.limit === null || p.manual.limit === undefined || p.manual.limit === '' ? null : clampInt(p.manual.limit, 0, 20) || null };
      } else {
        targetActor = pickTarget(ctx, p, speaker.id);
        target = { actorId: targetActor.id };
      }
      const checked = checkMods(skill, p.mods, { gm: ctx.isGM });
      if ('error' in checked) ctx.fail(checked.error, checked.params);
      const desired: DesiredId = isDesired(p.desired) ? p.desired : 'noValue';
      const test: SocialTest = {
        id: ctx.uid('soc'), ts: ctx.now, userId: ctx.user.id, status: 'gm', speakerId: speaker.id, target, skill,
        intent: str(p.intent, 200).trim(), desired,
        // The attitude is the stored one, never a player's claim.
        attitude: targetActor ? attitudeOf(s, targetActor.id, speaker.id) : 'neutral',
        mods: checked.mods, crowd: 0, modifier: clampInt(p.modifier, -10, 10), targetModifier: 0,
        ...(p.useSpec ? { useSpec: true } : {}), ...(p.explode ? { explode: true } : {}),
        conditions: strList(p.conditions, 40, 60), ignore: cleanIgnore(ctx, speaker, strList(p.ignore, 60, 200)),
      };
      if (test.explode && speaker.edge.current <= 0) ctx.fail('{name} has no Edge left', { name: speaker.name });
      if (ctx.isGM && p.roll) {
        const result = resolve(ctx, test);
        addTest(s, test);
        return { testId: test.id, status: test.status, result };
      }
      addTest(s, test);
      if (!ctx.isGM) ctx.emitTo('gm', 'sfx', { id: 'notify' });
      return { testId: test.id, status: test.status };
    },
  },

  // GM: confirm the attitude and the target's side, then roll both sides.
  'social/resolve': {
    role: 'gm',
    handler(ctx: ActionContext, p: ResolvePayload) {
      p = isObj(p) ? p : {};
      const t = findTest(ctx, p.testId);
      if (t.status !== 'gm') ctx.fail('This social test is already settled');
      if (p.attitude !== undefined) {
        if (!isAttitude(p.attitude)) ctx.fail('Unknown attitude');
        t.attitude = p.attitude;
        const tid = targetActorId(t);
        if (p.remember && tid) setAttitude(slice(ctx.state), tid, p.attitude, t.speakerId);
      }
      if (p.desired !== undefined) {
        if (!isDesired(p.desired)) ctx.fail('Unknown desired result');
        t.desired = p.desired;
      }
      if (p.mods !== undefined) {
        const checked = checkMods(t.skill, p.mods, { gm: true });
        if ('error' in checked) ctx.fail(checked.error, checked.params);
        t.mods = checked.mods;
      }
      if (p.crowd !== undefined) t.crowd = clampInt(p.crowd, 0, 50);
      if (p.targetModifier !== undefined) t.targetModifier = clampInt(p.targetModifier, -20, 20);
      if (p.modifier !== undefined) t.modifier = clampInt(p.modifier, -10, 10);
      const result = resolve(ctx, t);
      return { testId: t.id, result };
    },
  },

  // Drop a waiting test (GM, or the player who asked for it).
  'social/drop': {
    role: 'any',
    handler(ctx: ActionContext, p: { testId?: unknown }) {
      const t = findTest(ctx, p?.testId);
      if (!ctx.isGM && t.userId !== ctx.user.id) ctx.fail('Only the GM or the player who asked can drop this test');
      if (t.status !== 'gm') ctx.fail('This social test is already settled');
      t.status = 'dropped';
      return true;
    },
  },

  // GM: an NPC's attitude toward the party (`base`) or toward one character (`speakerId`; null attitude clears it).
  'social/setAttitude': {
    role: 'gm',
    handler(ctx: ActionContext, p: { npcId?: unknown; attitude?: unknown; speakerId?: unknown }) {
      const npc = getActor(ctx, str(p?.npcId, 80));
      const speakerId = p?.speakerId ? str(p.speakerId, 80) : null;
      if (speakerId && !ctx.state.actors[speakerId]) ctx.fail('Character not found');
      if (!(speakerId && p.attitude === null) && !isAttitude(p?.attitude)) ctx.fail('Unknown attitude');
      setAttitude(slice(ctx.state), npc.id, (p.attitude as Attitude) || null, speakerId);
      return attitudeOf(ctx.state.social, npc.id, speakerId);
    },
  },
};

if (process.env.SR_SOCIAL_TEST === '1') {
  /** Test hook only: { speaker?: faces[], target?: faces[] } loads the dice of the next rolls (see loadedRng). */
  actions['social/testDice'] = {
    role: 'gm',
    handler(_ctx: ActionContext, p: { speaker?: unknown; target?: unknown } = {}) {
      const faces = (v: unknown) => (Array.isArray(v) ? v.slice(0, 60).map((x) => Math.max(1, Math.min(6, Math.round(Number(x)) || 1))) : undefined);
      testDice = { speaker: faces(p.speaker), target: faces(p.target) };
      return testDice;
    },
  };
}

/** A test as a player sees it: no attitude, no target-side rows, crowd, target modifier, manual pool or GM-only result fields. */
function playerTest(t: SocialTest): SocialTest {
  const out: SocialTest = { ...t, mods: (t.mods || []).filter((m) => !isTargetRow(m)) };
  delete out.attitude;
  delete out.crowd;
  delete out.targetModifier;
  if ('name' in out.target) out.target = { name: out.target.name };
  if (out.result) {
    out.result = { ...out.result };
    delete out.result.targetLogId;
    delete out.result.attitudeBefore;
    delete out.result.attitudeAfter;
  }
  return out;
}
const isTargetRow = (m: SocialModClaim): boolean => {
  const def = SOCIAL_MODIFIER_BY_ID[m.id];
  return !def || claimSide(def, m) === 'target';
};

const mod: ServerModule = {
  name: 'social',

  init(state) {
    const s = slice(state);
    const has = (id: unknown) => typeof id === 'string' && !!state.actors?.[id];
    for (const [id, e] of Object.entries(s.attitudes)) {
      if (!has(id) || !isObj(e)) {
        delete s.attitudes[id];
        continue;
      }
      if (!isAttitude(e.base)) e.base = 'neutral';
      if (isObj(e.byActor)) for (const k of Object.keys(e.byActor)) if (!has(k) || !isAttitude(e.byActor[k])) delete e.byActor[k];
    }
    for (const id of Object.keys(s.blunders)) if (!has(id)) delete s.blunders[id];
    s.tests = s.tests.filter((t) => isObj(t) && has(t.speakerId) && isObj(t.target) && (!('actorId' in t.target) || has(t.target.actorId))).slice(0, MAX_TESTS);
  },

  actions,

  /** Players: tests where one of their characters speaks or is the target (stripped), their own blunders, no attitudes. */
  filter(view, user) {
    const s = view.social as SocialView | undefined;
    if (!s) return;
    const own = new Set(user.characterIds || []);
    const mine = (t: SocialTest) => own.has(t.speakerId) || ('actorId' in t.target && own.has(t.target.actorId));
    view.social = {
      blunders: Object.fromEntries(Object.entries(s.blunders || {}).filter(([id]) => own.has(id))),
      tests: (s.tests || []).filter(mine).map(playerTest),
    };
  },
};

export default mod;
