// Stealth module: owner of state.stealth (Sneaking checks on the map). A token sneaks: the server rolls Sneaking + AGI
// [Physical] and lists the NPC tokens that could notice it (line of sight and light of shared/vision.ts, the Visibility and
// Light columns of the environmental table). The GM ticks the observers and their Perception Test Modifiers, the server
// rolls Perception + INT [Mental] for each (secret; teamwork for a group, SR5 p. 49) and the GM settles: the token gets or
// loses the « hidden » status ('caché'). Rules: shared/perception.ts. Feature page: docs/modules/maps.md « Sneaking »;
// rules: docs/rules/perception-and-stealth.md.
import { performRoll, getActor, secondChanceHooks } from './10-characters.ts';
import type { PerformedRoll, RollBonusLine } from './10-characters.ts';
import type { ActionError } from '../errors.ts';
import { effectsLookup } from '../lib/modifiers.ts';
import { computeVisibility, createVisionContext, tokenInMask, tokenVision, visibilityForUser } from '../../shared/vision.ts';
import type { VisionContext } from '../../shared/vision.ts';
import { attackSenses, cellDistance, activeBlasts } from '../../shared/combat.ts';
import { skillPool } from '../../shared/sr5.ts';
import { visualEnv, perceptionLines, isSpotted, teamwork, cleanPerceptionMods } from '../../shared/perception.ts';
import type { PerceptionSense } from '../../shared/perception.ts';
import type {
  ActionContext, ActionDef, Actor, GameMap, ServerModule, StealthCandidate, StealthCheck, StealthResult, StealthState, TableState, Token,
} from '../../shared/types.ts';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = 200): string => (v === undefined || v === null ? '' : String(v).slice(0, max));
const clampInt = (v: unknown, lo: number, hi: number, d = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const strList = (v: unknown, n: number, max: number): string[] => (Array.isArray(v) ? v.slice(0, n).map((x) => str(x, max)).filter(Boolean) : []);
const tk = (s: string): string => s;
const MAX_CHECKS = 30;
/** Token status of a hidden character (already in the map's STATUS_GLYPHS: ◐). Stored value, French. */
export const HIDDEN_STATUS = 'caché';
const OUT_STATUSES = ['inconscient', 'mort'];
const OPEN = new Set(['gm', 'rolled']);

/** state.stealth, created and normalised on demand. */
export function slice(state: TableState): StealthState {
  state.stealth ||= { checks: [] };
  if (!Array.isArray(state.stealth.checks)) state.stealth.checks = [];
  return state.stealth;
}

/** Keep the newest MAX_CHECKS checks; open ones are never dropped. */
function addCheck(s: StealthState, c: StealthCheck): void {
  s.checks.unshift(c);
  for (let i = s.checks.length - 1; s.checks.length > MAX_CHECKS && i >= 0; i--) if (!OPEN.has(s.checks[i].status)) s.checks.splice(i, 1);
}

const findCheck = (ctx: ActionContext, id: unknown): StealthCheck => {
  const c = slice(ctx.state).checks.find((x) => x.id === str(id, 80));
  if (!c) ctx.fail('Sneaking check not found');
  return c;
};
const mapOf = (ctx: ActionContext, id: unknown): GameMap => {
  const m = ctx.state.maps?.[str(id, 80)];
  if (!m) ctx.fail('Map not found');
  return m;
};
const tokenOf = (ctx: ActionContext, map: GameMap, id: unknown): Token => {
  const t = (map.tokens || []).find((x) => x.id === str(id, 80));
  if (!t) ctx.fail('Token not found');
  return t;
};
/** The character sheet behind a token (none for a vehicle, a sheetless token or a stub). */
const sheetOf = (ctx: ActionContext, tok: Token): Actor | null => {
  const a = tok.actorId && !tok.vehicleId ? ctx.state.actors?.[tok.actorId] : null;
  return a && a.attributes ? a : null;
};

/** Lighting data and active smoke of a map, shared by every observer of one action. */
interface MapSight {
  vctx: VisionContext;
  litRatio: ArrayLike<number> | null;
  blasts: NonNullable<TableState['attacks']>['blasts'];
}
function mapSight(ctx: ActionContext, map: GameMap): MapSight {
  const vctx = createVisionContext(map);
  const blasts = activeBlasts((ctx.state.attacks?.blasts || []).filter((b) => b.mapId === map.id), ctx.state.combat, ctx.now);
  return { vctx, litRatio: (map.lighting || 'bright') !== 'bright' ? vctx.litRatio : null, blasts };
}

/** Visual environment modifier of an observer looking at the sneaker, after the observer's vision (as attack/roll does). */
function envOf(ctx: ActionContext, map: GameMap, sight: MapSight, observer: Token, target: Token): number {
  const actor = sheetOf(ctx, observer);
  const senses = attackSenses(actor, tokenVision(observer, actor, effectsLookup()), null);
  return visualEnv({ map, from: observer, to: target, litRatio: sight.litRatio, blasts: sight.blasts, senses }).value;
}

/** NPC tokens that could notice the sneaker: other tokens with a non-PC sheet, not allies, not astral, conscious. */
function candidatesFor(ctx: ActionContext, map: GameMap, sneaker: Token): StealthCandidate[] {
  const sight = mapSight(ctx, map);
  const mpc = Number(map.metersPerCell) || 1;
  const out: StealthCandidate[] = [];
  for (const tok of map.tokens || []) {
    if (tok.id === sneaker.id || tok.astral || tok.disposition === 'ally' || tok.disposition === 'pc') continue;
    if ((tok.status || []).some((s) => OUT_STATUSES.includes(s))) continue;
    const actor = sheetOf(ctx, tok);
    if (!actor || actor.type === 'pc') continue;
    const mask = computeVisibility(map, [tok], ctx.state.actors, sight.vctx, effectsLookup());
    out.push({
      tokenId: tok.id, actorId: actor.id, name: tok.name || actor.name, meters: cellDistance(tok, sneaker, mpc),
      sees: tokenInMask(sneaker, mask, map.width, map.height), env: envOf(ctx, map, sight, tok, sneaker),
    });
  }
  return out.sort((a, b) => Number(b.sees) - Number(a.sees) || a.meters - b.meters);
}

// Test hook: SR_STEALTH_TEST=1 enables 'stealth/testDice' to load the dice (faces cycled in order; none = random).
let testDice: { sneaker?: number[]; observers?: number[][] } = {};
const cycled = (faces: number[] | undefined): (() => number) | undefined => {
  if (!faces?.length) return undefined;
  let i = 0;
  return () => (faces[i++ % faces.length] - 0.5) / 6;
};

interface ObserverPick {
  tok: Token;
  actor: Actor | null;
  sense: PerceptionSense;
  mods: string[];
  useSneaking: boolean;
  pool: number;
  lines: Array<{ label: string; value: number }>;
}

/** Skill of an observer (Perception, or Sneaking + INT at the GM's call, p. 136) and its rating (teamwork cap). */
const skillOf = (o: ObserverPick): string => (o.useSneaking ? 'sneaking' : 'perception');
function ratingOf(o: ObserverPick): number {
  if (!o.actor) return o.pool;
  const id = skillOf(o);
  return Number(o.actor.skills.find((s) => s.id === id)?.rating) || 0;
}
/** Rough pool (leader pick when the GM gives none): skill + INT + the named lines, or the typed pool. */
function poolEstimate(o: ObserverPick): number {
  const lines = o.lines.reduce((n, l) => n + l.value, 0);
  if (!o.actor) return o.pool + lines;
  return skillPool(o.actor, skillOf(o), { attrOverride: 'INT' }).pool + lines;
}

/** Roll one observer (secret). A pool of zero sees nothing (0 hits, no roll). */
function rollObserver(ctx: ActionContext, check: StealthCheck, o: ObserverPick, extra: { bonus?: RollBonusLine[]; limitBonus?: RollBonusLine[]; rng?: () => number }): PerformedRoll | null {
  const bonus = [...o.lines, ...(extra.bonus || [])];
  const logExtra = { stealth: { checkId: check.id, side: 'observer' as const } };
  const label = o.useSneaking ? 'Sneaking (Perception)' : 'Perception';
  try {
    if (o.actor) {
      return performRoll(ctx, {
        actorId: o.actor.id, skillId: skillOf(o), ...(o.useSneaking ? { attr: 'INT' } : {}), label,
        conditions: o.useSneaking ? [] : [o.sense === 'visual' ? 'perception-visual' : 'perception-hearing'], secret: true,
      }, { bonus, rng: extra.rng, limitName: 'mental', limitBonus: extra.limitBonus, logExtra: { ...logExtra, labelI18n: { key: o.useSneaking ? tk('Sneaking (Perception)') : tk('Perception') } } });
    }
    return performRoll(ctx, { pool: o.pool, label, secret: true }, { bonus, rng: extra.rng, logExtra, author: o.tok.name || '?' });
  } catch (e) {
    if ((e as ActionError)?.i18nKey !== 'Dice pool of zero: automatic failure') throw e;
    return null;
  }
}

/** Name of a token for one player: its name when they see it, else « someone ». */
function nameFor(ctx: ActionContext, map: GameMap, tok: Token | undefined, visible: Uint8Array | null): string | null {
  if (!tok || tok.hidden || tok.astral || !visible) return null;
  return tokenInMask(tok, visible, map.width, map.height) ? tok.name || '?' : null;
}

/** Log the outcome: everyone sees it; spotters are named only for the players who see their tokens. */
function logOutcome(ctx: ActionContext, map: GameMap, check: StealthCheck, sneaker: Token): void {
  const name = sneaker.name || ctx.state.actors?.[check.actorId]?.name || '?';
  const gmOnly = !!sneaker.hidden;
  if (check.outcome === 'hidden') {
    ctx.log({ kind: 'system', userId: ctx.user.id, author: name, i18n: { key: tk('{name} slips by unnoticed.'), params: { name } }, ...(gmOnly ? { gmOnly: true } : {}) });
    return;
  }
  const spotters = (check.spottedBy || []).map((id) => (map.tokens || []).find((t) => t.id === id)).filter((t): t is Token => !!t);
  // names: one per spotter, null = this player doesn't see that token.
  const text = (names: Array<string | null>): { key: string; params: Record<string, string> } => {
    const known = [...new Set(names.filter((n): n is string => !!n))];
    if (!names.length) return { key: tk('{name} is spotted!'), params: { name } };
    if (!known.length) return { key: tk('{name} is spotted by someone!'), params: { name } };
    const who = known.join(', ');
    return known.length < names.length ? { key: tk('{name} is spotted by {who} and someone else!'), params: { name, who } } : { key: tk('{name} is spotted by {who}!'), params: { name, who } };
  };
  const full = text(spotters.map((t) => t.name || '?'));
  if (gmOnly) {
    ctx.log({ kind: 'system', userId: ctx.user.id, author: name, gmOnly: true, i18n: full });
    return;
  }
  // Group the players by what they see; one entry when everyone sees the same names as the GM.
  const vctx = createVisionContext(map);
  const groups = new Map<string, { entry: ReturnType<typeof text>; users: string[] }>();
  for (const u of Object.values(ctx.state.users || {})) {
    if (!u || u.id === 'gm') continue;
    const visible = map.id === ctx.state.scene?.activeMapId ? visibilityForUser(map, { characterIds: u.characterIds }, ctx.state.actors, vctx, effectsLookup()).visible : null;
    const entry = text(spotters.map((t) => nameFor(ctx, map, t, visible)));
    const k = JSON.stringify(entry);
    const g = groups.get(k) || { entry, users: [] };
    g.users.push(u.id);
    groups.set(k, g);
  }
  const all = [...groups.values()];
  if (!all.length || (all.length === 1 && JSON.stringify(all[0].entry) === JSON.stringify(full))) {
    ctx.log({ kind: 'system', userId: ctx.user.id, author: name, i18n: full });
    return;
  }
  ctx.log({ kind: 'system', userId: ctx.user.id, author: name, gmOnly: true, i18n: full });
  for (const g of all) ctx.log({ kind: 'system', userId: ctx.user.id, author: name, to: g.users, i18n: g.entry });
}

/** Second Chance on a Sneaking or Perception roll of an open check: its hits (and who spots) follow. */
secondChanceHooks.push((_ctx, entry) => {
  const info = entry.roll?.stealth;
  if (!info) return;
  const c = slice(_ctx.state).checks.find((x) => x.id === info.checkId);
  if (!c || !OPEN.has(c.status)) return;
  if (c.logId === entry.id) c.hits = entry.roll!.hits;
  const r = (c.results || []).find((x) => x.logId === entry.id);
  if (r) r.hits = entry.roll!.hits;
  for (const x of c.results || []) if (!x.assist) x.spotted = isSpotted(x.hits, c.hits);
  const leader = (c.results || []).find((x) => x.leader);
  if (leader) for (const x of c.results || []) if (x.assist) x.spotted = leader.spotted;
});

type SneakPayload = { mapId?: unknown; tokenId?: unknown; useSpec?: unknown; explode?: unknown; conditions?: unknown; ignore?: unknown; modifier?: unknown };
type ObserverPayload = { tokenId?: unknown; sense?: unknown; mods?: unknown; useSneaking?: unknown; pool?: unknown };
type ResolvePayload = { checkId?: unknown; observers?: unknown; teamwork?: unknown; leaderId?: unknown };
type SettlePayload = { checkId?: unknown; outcome?: unknown; spottedBy?: unknown };

const actions: Record<string, ActionDef> = {
  // A token sneaks (owner of the token's actor, or GM): the server rolls Sneaking and lists who could notice it.
  'stealth/sneak': {
    role: 'any',
    handler(ctx: ActionContext, p: SneakPayload) {
      p = isObj(p) ? p : {};
      const map = mapOf(ctx, p.mapId);
      if (!ctx.isGM) {
        if (map.id !== ctx.state.scene?.activeMapId) ctx.fail('Map not found');
        if (map.movementLocked) ctx.fail('The GM has locked movement');
      }
      const tok = tokenOf(ctx, map, p.tokenId);
      if (!ctx.isGM && tok.hidden) ctx.fail('Token not found');
      const actor = sheetOf(ctx, tok);
      if (!actor) ctx.fail('This token has no character sheet');
      if (!ctx.owns(actor.id)) ctx.fail('This token isn\'t yours');
      const s = slice(ctx.state);
      // One open check per token: the previous one is dropped.
      for (const c of s.checks) if (c.tokenId === tok.id && c.mapId === map.id && OPEN.has(c.status)) c.status = 'dropped';
      const id = ctx.uid('stl');
      const roll = performRoll(ctx, {
        actorId: actor.id, skillId: 'sneaking', useSpec: !!p.useSpec, explode: !!p.explode,
        conditions: strList(p.conditions, 40, 60), ignore: strList(p.ignore, 60, 200), modifier: clampInt(p.modifier, -10, 10),
      }, { rng: cycled(testDice.sneaker), logExtra: { stealth: { checkId: id, side: 'sneaker' } } });
      const check: StealthCheck = {
        id, ts: ctx.now, userId: ctx.user.id, mapId: map.id, tokenId: tok.id, actorId: actor.id, status: 'gm',
        hits: roll.hits, glitch: !!roll.glitch, critGlitch: !!roll.critGlitch, logId: roll.logId, candidates: candidatesFor(ctx, map, tok),
      };
      addCheck(s, check);
      ctx.emitTo('gm', 'sfx', { id: 'notify' });
      return { checkId: id, hits: roll.hits };
    },
  },

  // GM: roll the observers' Perception (secret), alone or as a team. Nothing changes on the map yet.
  'stealth/resolve': {
    role: 'gm',
    handler(ctx: ActionContext, p: ResolvePayload) {
      p = isObj(p) ? p : {};
      const check = findCheck(ctx, p.checkId);
      if (!OPEN.has(check.status)) ctx.fail('This sneaking check is already settled');
      const map = mapOf(ctx, check.mapId);
      const sneaker = tokenOf(ctx, map, check.tokenId);
      const list = Array.isArray(p.observers) ? (p.observers as ObserverPayload[]).slice(0, 30) : [];
      if (!list.length) ctx.fail('Choose at least one observer');
      const sight = mapSight(ctx, map);
      const seen = new Set<string>();
      const picks: ObserverPick[] = [];
      for (const o of list) {
        if (!isObj(o)) continue;
        const tok = tokenOf(ctx, map, o.tokenId);
        if (tok.id === sneaker.id) ctx.fail('The sneaker cannot watch themself');
        if (seen.has(tok.id)) continue;
        seen.add(tok.id);
        const actor = sheetOf(ctx, tok);
        const sense: PerceptionSense = o.sense === 'hearing' ? 'hearing' : 'visual';
        const pool = actor ? 0 : clampInt(o.pool, 0, 40);
        if (!actor && !pool) ctx.fail('{name} has no character sheet: enter a pool', { name: tok.name || '?' });
        const mods = cleanPerceptionMods(o.mods);
        const env = sense === 'visual' ? envOf(ctx, map, sight, tok, sneaker) : 0;
        picks.push({ tok, actor, sense, mods, useSneaking: !!o.useSneaking && !!actor, pool, lines: perceptionLines({ sense, mods, env }) });
      }
      if (!picks.length) ctx.fail('Choose at least one observer');
      const dice = (testDice.observers || []).slice();
      const nextRng = () => cycled(dice.shift());
      const results: StealthResult[] = [];
      const record = (o: ObserverPick, r: PerformedRoll | null, extra: Partial<StealthResult>) => {
        const hits = r?.hits ?? 0;
        results.push({
          tokenId: o.tok.id, name: o.tok.name || o.actor?.name || '?', hits, spotted: isSpotted(hits, check.hits), sense: o.sense, logId: r?.logId || '',
          ...(r?.glitch ? { glitch: true } : {}), ...(r?.critGlitch ? { critGlitch: true } : {}), ...extra,
        });
      };
      if (p.teamwork && picks.length > 1) {
        // Teamwork (p. 49): the leader is the highest pool (or the GM's pick); assistants roll first.
        const wanted = str(p.leaderId, 80);
        const leader = picks.find((o) => o.tok.id === wanted) || picks.reduce((a, b) => (poolEstimate(b) > poolEstimate(a) ? b : a));
        const assists: Array<{ hits: number; glitch?: boolean; critGlitch?: boolean }> = [];
        for (const o of picks) {
          if (o === leader) continue;
          const r = rollObserver(ctx, check, o, { rng: nextRng() });
          assists.push({ hits: r?.hits ?? 0, glitch: !!r?.glitch, critGlitch: !!r?.critGlitch });
          record(o, r, { assist: true });
        }
        const tw = teamwork(assists, ratingOf(leader));
        const r = rollObserver(ctx, check, leader, {
          rng: nextRng(), bonus: tw.dice ? [{ label: 'teamwork', value: tw.dice }] : [], limitBonus: tw.limit ? [{ label: 'teamwork', value: tw.limit }] : [],
        });
        record(leader, r, { leader: true });
        const spotted = results[results.length - 1].spotted;
        for (const x of results) if (x.assist) x.spotted = spotted;
      } else {
        for (const o of picks) record(o, rollObserver(ctx, check, o, { rng: nextRng() }), {});
      }
      check.results = results;
      check.status = 'rolled';
      return { checkId: check.id, results };
    },
  },

  // GM: the outcome. « hidden » adds the token status 'caché', « spotted » removes it; the log tells everyone.
  'stealth/settle': {
    role: 'gm',
    handler(ctx: ActionContext, p: SettlePayload) {
      p = isObj(p) ? p : {};
      const check = findCheck(ctx, p.checkId);
      if (!OPEN.has(check.status)) ctx.fail('This sneaking check is already settled');
      if (p.outcome !== 'hidden' && p.outcome !== 'spotted') ctx.fail('Unknown outcome');
      const map = mapOf(ctx, check.mapId);
      const tok = tokenOf(ctx, map, check.tokenId);
      check.outcome = p.outcome;
      if (p.outcome === 'spotted') {
        const ids = p.spottedBy !== undefined ? strList(p.spottedBy, 30, 80) : (check.results || []).filter((r) => r.spotted).map((r) => r.tokenId);
        for (const id of ids) tokenOf(ctx, map, id);
        check.spottedBy = [...new Set(ids)].filter((id) => id !== tok.id);
        tok.status = (tok.status || []).filter((s) => s !== HIDDEN_STATUS);
      } else {
        delete check.spottedBy;
        if (!(tok.status || []).includes(HIDDEN_STATUS)) tok.status = [...(tok.status || []), HIDDEN_STATUS];
      }
      check.status = 'done';
      logOutcome(ctx, map, check, tok);
      return { checkId: check.id, outcome: check.outcome };
    },
  },

  // Drop an open check (GM, or the player who started it).
  'stealth/drop': {
    role: 'any',
    handler(ctx: ActionContext, p: { checkId?: unknown }) {
      const check = findCheck(ctx, isObj(p) ? p.checkId : null);
      if (!ctx.isGM && check.userId !== ctx.user.id) ctx.fail('Only the GM or the player who asked can drop this check');
      if (!OPEN.has(check.status)) ctx.fail('This sneaking check is already settled');
      check.status = 'dropped';
      return true;
    },
  },
};

if (process.env.SR_STEALTH_TEST === '1') {
  /** Test hook only: { sneaker?: faces[], observers?: faces[][] (one list per observer roll, in roll order) }. */
  actions['stealth/testDice'] = {
    role: 'gm',
    handler(_ctx: ActionContext, p: { sneaker?: unknown; observers?: unknown } = {}) {
      const faces = (v: unknown) => (Array.isArray(v) ? v.slice(0, 60).map((x) => Math.max(1, Math.min(6, Math.round(Number(x)) || 1))) : undefined);
      testDice = { sneaker: faces(p.sneaker), observers: Array.isArray(p.observers) ? p.observers.map((x) => faces(x) || []) : undefined };
      return testDice;
    },
  };
}

/** A check as its player sees it: status and outcome, no candidates, results or spotters. */
function playerCheck(c: StealthCheck): StealthCheck {
  const out: StealthCheck = { ...c };
  delete out.candidates;
  delete out.results;
  delete out.spottedBy;
  return out;
}

const mod: ServerModule = {
  name: 'stealth',

  init(state) {
    const s = slice(state);
    s.checks = s.checks.filter((c) => isObj(c) && typeof c.mapId === 'string' && !!state.maps?.[c.mapId]).slice(0, MAX_CHECKS);
  },

  actions,

  /** Players: checks of their own tokens, stripped. */
  filter(view, user) {
    const s = view.stealth;
    if (!s) return;
    const own = new Set(user.characterIds || []);
    view.stealth = { checks: (s.checks || []).filter((c) => own.has(c.actorId)).map(playerCheck) };
  },
};

export default mod;
