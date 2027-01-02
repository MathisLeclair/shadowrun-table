// Characters module: PC + NPC actors, sheets, damage/healing, Edge, karma/nuyen rewards, dice rolls.
// State slice: state.actors (see ARCHITECTURE.md "Actors").
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addFactoryMounts, cleanMount, releaseWeapons } from '../../shared/mounts.ts';
import { PLACE_ID_RE } from '../../shared/mount-places.ts';
import { catalogVehicle, catalogWeapon } from '../lib/vehicles.ts';
import { derive, attr, skillPool, rollDice, SKILL_BY_ID, ATTR_LABELS, ATTRS, skillDefaultLimit, skillEn, skillKey, strDamageFormula, isMagicSkill } from '../../shared/sr5.ts';
import { knowledgeRoll, softKind, softState } from '../../shared/skillsofts.ts';
import { uid, deepClone, nuyen as fmtNuyen } from '../../shared/util.ts';
import {
  ITEM_LISTS, PLAYER_ITEM_FIELDS, PLAYER_ACTOR_KEYS, MERGE_KEYS, normalizeActor, blankActor, healthStatus, categoryToSkill,
  evalFormula, slugify, METATYPE_FR, MELEE_SKILLS, SUB_LISTS, linkSubsystems,
} from '../../client/modules/sheet/sheet-data.ts';
import { normalizeLifestyle } from '../../shared/lifestyle.ts';
import { biName, storedCategory, storedNames, storeEnglish } from '../../shared/names.ts';
import { sanitizeHome } from '../../shared/home.ts';
import { sanitizePlace } from '../../shared/city.ts';
import { contactSheet, connectionOf, loyaltyOf, bribeCost, hasContact, MAX_CONNECTION, MAX_LOYALTY, ROLL_KINDS as CONTACT_ROLLS } from '../../shared/contacts.ts';
import { addHistory, resolveAccount } from '../lib/history.ts';
import { playerLog, playerActs } from '../lib/player-log.ts';
import { checkPayment, settleCash } from '../lib/wallet.ts';
import { clampSticks, isCredstick, stickCredit } from '../../shared/credsticks.ts';
import { CASH } from '../../shared/bank.ts';
import { isRealSin, sinRating, sinIdentity, sinLicenses, sinCheckOutcome, verificationPool, MAX_DEVICE_RATING } from '../../shared/sins.ts';
import { removeBonus, weaponFromStats, wareCatalogItem, detachAugmentation, bakeItemBonus, itemBonusSpec } from '../lib/augment.ts';
import { errorBody, formatSource } from '../lib/i18n.ts';
import { RUN_OUTCOMES, MAX_RUN_MOMENTS, RUN_LIMITS } from '../../shared/runs.ts';
import { actorModifiers, deriveFull } from '../lib/modifiers.ts';
import { fillActorRefs } from '../lib/bookrefs.ts';
import { buildRunnerFile, RUNNER_FORMAT, RUNNER_VERSION, RUNNER_FILES_MAX } from '../lib/runner-file.ts';
import { dropCopy, isLiveTable } from '../lib/runner-hub.ts';
import { runnerSummary, runnerDiff, localChanges } from '../../shared/runner-sync.ts';
import { focusKind, syncSpiritControl } from '../../shared/magic.ts';
import { COMPLEX_FORMS, FORM_TARGETS } from '../../shared/chargen.ts';
import { recordAction, recoilEntry } from '../lib/combat-actions.ts';
import { deployableOf, deployAction, recoilComp, recoilCount, recoilPenalty, aimBonus, ignoresRecoil } from '../../shared/recoil.ts';
import { splitPool, fullDefenseChoices, fullDefenseLabel, areaEffectOf, heldToxin, toxinOfGear, TOXIN_BY_ID } from '../../shared/combat.ts';
import { RUNNING_DEFENSE_ID } from '../../shared/running.ts';
import { sanitizePinnedRolls } from '../../shared/pinned-rolls.ts';
import { runHealthHooks } from '../lib/health-hooks.ts';
import { appCatalog, norm as catNorm } from '../lib/chummer/data.ts';
import { adoptSeedContainers } from '../lib/foundry/containers.ts';
import {
  ON_BODY, CONTAINER_KINDS, LOCATED_LISTS, isCarried, containerOf, guessContainerKind, usesAmmo, isGrenade, fireOptions,
  ammoFits, clipFits, reloadPlan, ammoKindOf, sameAmmoKind, parseAmmo, magazines, nextSlot, switchMagazine, ammoSlotCount, isUnarmed, hasRemovableClip, pickSpareClip, SPARE_CLIP_ID, defaultAmmoKind,
} from '../../client/modules/sheet/inventory.ts';
import {
  poolModifiers, limitFor, rollContext, cleanConditions, derivedWithModifiers, weaponAccuracy, checkedTest, woundsApply, importedItem, RESIST_TESTS,
  MATRIX_LIMITS, MATRIX_LIMIT_SKILLS,
} from '../../shared/modifiers.ts';
import type {
  ActionContext, Actor, ActorId, AttrKey, Container, ContainerKind, DamageType, FireInfo, HealthStatus, I18nEntry, I18nMessage,
  I18nParams, I18nParamValue, ItemListName, LogEntry, RollModLine, RollRecord, ServerModule, SessionUser, SfxId, EmitTarget,
  TableState, GameView, InitOptions, Weapon, AmmoKind, Template, GameMap, User, BiName, Gear, ActorMatrix, SinCheckInfo, ContactRollInfo,
  GearStats, WareStats, RunStamp, RunOutcome, RunMoment, HistoryEntry, RunnerRequest, Vehicle
} from '../../shared/types.ts';
import { panMaster, panDevices, rollDevices, connectionOf as matrixConnection, wirelessOn } from '../../shared/matrix.ts';
import { gearMatrixStats } from '../lib/gear-stats.ts';
import { findWeapon, STRIKE_SUFFIX } from '../../shared/strikes.ts';
import { attackerFor, weaponLimb } from '../../shared/cyberlimbs.ts';

/**
 * Sheet items handled generically by list name (`a[list][idx]`, nested sub-items) and untrusted payload objects
 * (patches, items sent by clients): dynamic by nature, validated field by field below.
 */
type Loose = Record<string, any>;
/** An actor seen as a bag of lists / fields (generic list access `a[list]`, patch keys). */
const loose = (a: Actor | Template): Loose => a as unknown as Loose;

/** Marker for the i18n checker: French keys stored as data (history texts…), translated by the client. */
const tk = (s: string): string => s;

const clampInt = (v: unknown, lo: number, hi: number, d = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const str = (v: unknown, max = 4000): string => (v === undefined || v === null ? '' : String(v).slice(0, max));
const isObj = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
/** Is an untrusted value one of the entries of a constant list (list names, attributes…)? */
const listed = (arr: readonly string[], v: unknown): boolean => arr.includes(v as string);
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function getActor(ctx: ActionContext, id: unknown): Actor {
  const a = ctx.state.actors[id as ActorId];
  if (!a) ctx.fail('Character not found');
  // Actors created by other modules (bestiary spawn…) may lack item ids / arrays: fix them lazily.
  normalizeActor(a, uid);
  if (fillItemNames(a)) normalizeActor(a, uid); // a weapon `ammo` completed from the catalog: reload type re-parsed
  clampSticks(a); // credsticks never hold more than the total (a GM correction, an import lowered it)
  return a;
}

export function requireOwn(ctx: ActionContext, actorId: unknown): void {
  if (!ctx.owns(actorId as ActorId)) ctx.fail('This character is not yours');
}

/** Keep condition boxes within the monitors (overflow may reach BOD + 1 = dead). */
export function clampCondition(a: Actor): void {
  const d = deriveFull(a);
  const c = a.condition;
  c.physical = clampInt(c.physical, 0, d.physicalMonitor);
  c.stun = clampInt(c.stun, 0, d.stunMonitor);
  c.overflow = clampInt(c.overflow, 0, d.overflowMax + 1);
}

export function statusOf(a: Actor): HealthStatus {
  const d = deriveFull(a);
  return healthStatus(a.condition, d.physicalMonitor, d.stunMonitor, d.overflowMax) as HealthStatus;
}

/** Health token markers set from the condition monitors (SR5: full track = unconscious, overflow > BOD = dead). */
const HEALTH_MARKERS: Partial<Record<HealthStatus, string>> = { 'hors de combat': 'inconscient', mort: 'mort' };

/**
 * After a condition change: refresh the combat tracker's KO flag and, when the health status changed,
 * swap the automatic 'inconscient' / 'mort' markers on the actor's tokens (other markers stay as they are).
 */
/**
 * After a health change: tracker « down » flags, token markers, and the health hooks (server/lib/health-hooks.ts: the biomonitor
 * alert of 35-gear) when given the action context and the overflow before the change.
 */
export function syncHealth(state: TableState, a: Actor, wasStatus: HealthStatus | null, hook?: { ctx: ActionContext; wasOverflow: number }): HealthStatus {
  const status = statusOf(a);
  const down = status === 'hors de combat' || status === 'mort';
  for (const e of state.combat?.entries || []) if (e.actorId === a.id) e.down = down;
  const overflow = Number(a.condition?.overflow) || 0;
  if (hook && (status !== wasStatus || overflow !== hook.wasOverflow)) runHealthHooks(hook.ctx, a, { was: wasStatus, status, wasOverflow: hook.wasOverflow, overflow });
  if (status === wasStatus) return status;
  const marker = HEALTH_MARKERS[status];
  for (const m of Object.values<GameMap>(state.maps || {})) {
    for (const t of m?.tokens || []) {
      if (t.actorId !== a.id || t.vehicleId) continue; // a vehicle token shows the vehicle's state, not its owner's
      const kept = (Array.isArray(t.status) ? t.status : []).filter((x) => x !== 'inconscient' && x !== 'mort');
      t.status = marker ? [...kept, marker] : kept;
    }
  }
  return status;
}

function cleanColor(v: unknown): string | null {
  const s = String(v || '');
  return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : null;
}

function cleanUrl(v: unknown): string | null {
  const s = String(v || '').trim();
  if (!s) return '';
  // Legacy / global (/uploads, /assets) or a table's own files (/t/<slug>/uploads, /t/<slug>/assets).
  if (/^((\/t\/[a-z0-9-]+)?\/(uploads|assets)\/|https?:\/\/)/.test(s)) return s.slice(0, 500);
  return null;
}

/** Sanitize a few well-known fields on any patch (GM or player). */
function sanitizeTop(key: string, value: unknown, actor: Actor, ctx: ActionContext): unknown {
  switch (key) {
    case 'id':
      ctx.fail('The id cannot be changed');
      break;
    case 'name':
      if (!String(value || '').trim()) ctx.fail('The name cannot be empty');
      return String(value).trim().slice(0, 80);
    case 'type':
      if (!['pc', 'npc'].includes(value as string)) ctx.fail('Invalid type (pc or npc)');
      return value;
    case 'color': {
      const c = cleanColor(value);
      if (!c) ctx.fail('Invalid color (format #rrggbb)');
      return c;
    }
    case 'portrait': {
      const u = cleanUrl(value);
      if (u === null) ctx.fail('Invalid portrait URL');
      return u;
    }
    case 'notes':
    case 'bio':
    case 'gmNotes':
      return str(value, 50000);
    case 'concept':
    case 'player':
    case 'gender':
      return str(value, 200);
    case 'metavariant': // Run Faster metavariant (English id, shared/metavariants.ts) or a Chummer import's name
      return str(value, 80).trim() || null;
    case 'karma':
    case 'karmaTotal':
    case 'nuyen':
    case 'streetCred':
    case 'notoriety':
    case 'publicAwareness':
    case 'age':
      return clampInt(value, -1e9, 1e9);
    case 'pinnedRolls': {
      if (value === null) return null;
      const list = sanitizePinnedRolls(value, () => uid('pin'));
      if (!list) ctx.fail('Invalid format for {field}', { field: key });
      return list.length ? list : null;
    }
    default:
      return value;
  }
}

/** A checked runner file (format, version, actor), its spirits and source table. */
function runnerFileOf(ctx: ActionContext, file: unknown): { actor: Record<string, unknown>; spirits: Array<Record<string, unknown>>; from: string } {
  if (!isObj(file) || file.format !== RUNNER_FORMAT) return ctx.fail('Not a runner file');
  if (!(Number(file.version) >= 1 && Number(file.version) <= RUNNER_VERSION)) return ctx.fail('Runner file from a newer version of the app ({v})', { v: String(file.version) });
  if (!isObj(file.actor)) return ctx.fail('Not a runner file');
  const spirits = (Array.isArray(file.spirits) ? file.spirits : []).filter((sp) => isObj(sp) && isObj(sp.spirit)).slice(0, 20) as Array<Record<string, unknown>>;
  return { actor: file.actor as Record<string, unknown>, spirits, from: isObj(file.from) ? String(file.from.table || '').slice(0, 80) : '' };
}

/** The file's bound spirits as new characters of `summonerId`. */
export function addSpirits(ctx: ActionContext, summonerId: ActorId, spirits: Array<Record<string, unknown>>): number {
  for (const sp of spirits) {
    const { id: _sid, type: st, name: sn, ...sf } = sp;
    const s = actorFrom(ctx, st, sn, sf);
    loose(s).spirit = { ...(sp.spirit as object), summonerId };
    ctx.state.actors[s.id] = s;
  }
  return spirits.length;
}

/** Tokens show the new name / portrait where they showed the old ones. */
export function renameTokens(state: TableState, was: Actor, a: Actor): void {
  for (const m of Object.values<GameMap>(state.maps || {})) {
    for (const tok of m?.tokens || []) {
      if (tok.actorId !== a.id) continue;
      if (tok.name === was.name) tok.name = a.name;
      if (was.portrait && tok.img === was.portrait) tok.img = a.portrait || tok.img;
    }
  }
}

/**
 * Update a runner from its file (same runnerId): the character comes from the file; kept from this table: its id, player,
 * tokens, GM notes, retired / hidden, and its run stamps' quest / session links. History and run log are merged (by id,
 * nothing lost). Its bound spirits are replaced by the file's. Returns the runner's id.
 */
function runnerUpdate(ctx: ActionContext, target: Actor, f: { actor: Record<string, unknown>; spirits: Array<Record<string, unknown>>; from: string }): ActorId {
  if (!target.runnerId || f.actor.runnerId !== target.runnerId) return ctx.fail('This file is another runner');
  if (target.runnerLink) return ctx.fail('This runner is linked to another table: sync it instead, or unlink it first');
  const { id: _id, type: _type, name, ...fields } = f.actor;
  const a = actorFrom(ctx, target.type, name, fields);
  a.id = target.id;
  a.runnerId = target.runnerId;
  if (target.gmNotes) a.gmNotes = target.gmNotes;
  else delete a.gmNotes;
  for (const k of ['retired', 'hidden'] as const) {
    if (target[k]) a[k] = target[k];
    else delete a[k];
  }
  const byId = <T extends { id?: string }>(list: T[] | undefined) => new Map((list || []).filter((x) => x?.id).map((x) => [x.id as string, x]));
  // History: union by id, in time order.
  const hist = byId(a.history);
  for (const h of target.history || []) if (h?.id && !hist.has(h.id)) hist.set(h.id, h);
  a.history = [...hist.values()].sort((x, y) => (Number(x.ts) || 0) - (Number(y.ts) || 0));
  // Run log: the file's stamps with this table's campaign links back, plus the stamps made here only.
  const mine = byId(target.runs);
  const runs = (a.runs || []).map((r) => {
    const here = mine.get(r.id);
    return here ? { ...r, questId: here.questId || r.questId, sessionId: here.sessionId || r.sessionId } : r;
  });
  const inFile = new Set(runs.map((r) => r.id));
  a.runs = [...runs, ...(target.runs || []).filter((r) => !inFile.has(r.id))];
  addHistory(a, f.from ? { text: tk('Updated from {table}'), i18n: { key: 'Updated from {table}', params: { table: f.from } } } : { text: tk('Updated from a runner file') }, ctx.now);
  a.runnerSync = { at: ctx.now, from: f.from || '', summary: runnerSummary(a) };
  renameTokens(ctx.state, target, a);
  // Bound spirits: the file's replace the ones here.
  for (const sp of Object.values(ctx.state.actors)) if (sp?.spirit?.summonerId === a.id && sp.spirit.bound) removeActor(ctx.state, sp.id);
  ctx.state.actors[a.id] = a;
  addSpirits(ctx, a.id, f.spirits);
  syncSpiritControl(ctx.state);
  return a.id;
}

/** A new character from GM fields (actor/create, actor/import): a blank one, then each field as a GM edit sets it. */
export function actorFrom(ctx: ActionContext, type: unknown, name: unknown, fields: Record<string, unknown>): Actor {
  const cleanName = String(name || '').trim();
  if (!cleanName) ctx.fail('Give the character a name');
  const a = blankActor(type === 'pc' ? 'pc' : 'npc', cleanName.slice(0, 80)) as unknown as Actor;
  a.id = ctx.uid(a.type);
  for (const [k, v] of Object.entries(fields)) {
    if (BAD_KEYS.has(k) || k === 'id' || k === 'type' || k === 'name' || k === 'runnerLink') continue;
    if (MERGE_KEYS.includes(k) && isObj(v)) loose(a)[k] = { ...(loose(a)[k] || {}), ...v };
    else if (v !== undefined) loose(a)[k] = sanitizeTop(k, v, a, ctx);
  }
  normalizeActor(a, uid);
  fillActorRefs(a);
  return a;
}

function applyPatch(ctx: ActionContext, a: Actor, patch: unknown): void {
  if (!isObj(patch)) ctx.fail('Invalid change');
  const nuyenBefore = Number(a.nuyen) || 0;
  if (!ctx.isGM) {
    const bad = Object.keys(patch).filter((k) => !PLAYER_ACTOR_KEYS.includes(k));
    if (bad.length) ctx.fail('You can\'t change that yourself ({fields}) — ask the GM, or use the shop or training.', { fields: bad.join(', ') });
  }
  for (const [k, v] of Object.entries(patch)) {
    if (BAD_KEYS.has(k) || k === 'runnerLink') continue;
    if (MERGE_KEYS.includes(k)) {
      if (v === null) {
        if (['condition', 'edge', 'attributes'].includes(k)) ctx.fail('Required field');
        delete loose(a)[k];
        continue;
      }
      if (!isObj(v)) ctx.fail('Invalid format for {field}', { field: k });
      if (!ctx.isGM && k === 'condition') {
        const allowed = ['physical', 'stun', 'overflow'];
        if (Object.keys(v).some((x) => !allowed.includes(x))) ctx.fail('Unknown condition field');
      }
      if (!ctx.isGM && k === 'edge' && Object.keys(v).some((x) => x !== 'current')) ctx.fail('Only current Edge can be changed');
      loose(a)[k] = { ...(isObj(loose(a)[k]) ? loose(a)[k] : {}), ...v };
      if (k === 'condition') for (const x of ['physical', 'stun', 'overflow'] as const) a.condition[x] = clampInt(a.condition[x], 0, 99);
      if (k === 'npc' && a.npc && a.npc.pan !== 'silent' && a.npc.pan !== 'offline') delete a.npc.pan; // online = absent (45-matrix)
      if (k === 'attributes') for (const [ak, av] of Object.entries(a.attributes)) if (av !== null && av !== undefined) a.attributes[ak as AttrKey] = ak === 'ESS' ? Math.round(Math.max(0, Math.min(6, Number(av) || 0)) * 1000) / 1000 : clampInt(av, 0, 20);
    } else {
      const val = sanitizeTop(k, v, a, ctx);
      if (val === undefined || val === null) delete loose(a)[k];
      else loose(a)[k] = val;
    }
  }
  normalizeActor(a, uid);
  clampCondition(a);
  clampSticks(a); // a total lowered below what the credsticks hold empties them first
  // A direct nuyen edit (GM) leaves a named ledger line, so statements and the Chummer export show it.
  const dn = (Number(a.nuyen) || 0) - nuyenBefore;
  if (dn && 'nuyen' in patch) addHistory(a, { text: tk('GM correction'), nuyen: dn }, ctx.now);
}

/** Remove an actor and everything pointing at it (tokens, combat entries, user assignments). Also used by 47-magic (spirits). */
export function removeActor(state: TableState, id: ActorId): void {
  delete state.actors[id];
  for (const m of Object.values<GameMap>(state.maps || {})) {
    if (Array.isArray(m?.tokens)) m.tokens = m.tokens.filter((t) => t.actorId !== id);
  }
  const cb = state.combat;
  if (cb && Array.isArray(cb.entries)) {
    const len = cb.entries.length;
    cb.entries = cb.entries.filter((e) => e.actorId !== id);
    if (cb.entries.length !== len) {
      // currentId is the source of truth (combat module); turn is rebuilt from it (-1 = nobody current).
      if (!cb.entries.some((e) => e.id === cb.currentId)) cb.currentId = null;
      cb.turn = cb.entries.findIndex((e) => e.id === cb.currentId);
    }
  }
  for (const u of Object.values<User>(state.users || {})) {
    if (Array.isArray(u.characterIds)) u.characterIds = u.characterIds.filter((x) => x !== id);
  }
}

/** Index of an item by id; `index` is a fallback for items that had no id when the client rendered them. */
function findItem(ctx: ActionContext, a: Actor, list: string, itemId: unknown, index?: unknown): number {
  if (!listed(ITEM_LISTS, list)) ctx.fail('Unknown list: {list}', { list: String(list) });
  const A = loose(a);
  if (!Array.isArray(A[list])) A[list] = [];
  let idx: number = itemId ? A[list].findIndex((i: Loose) => i.id === itemId) : -1;
  if (idx < 0 && !itemId && Number.isInteger(index) && A[list][index as number]) idx = index as number;
  if (idx < 0) ctx.fail('Item not found');
  return idx;
}

const realNum = (v: unknown, lo: number, hi: number, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n * 100) / 100)) : d;
};
const MOUNTS = ['Top', 'Under', 'Barrel', 'Stock', 'Side', 'Internal', ''];
const VEHICLE_MOD_EFFECTS = ['armor', 'handling', 'speed', 'accel', 'body', 'sensor', 'pilot', 'seats'];
const ARMOR_MOD_BONUS = ['fire', 'cold', 'electricity', 'acid', 'falling', 'toxin', 'pathogen', 'radiation'];

/** Accessory / mod / lifestyle quality / technique (nested list `sub`). `partial` = patch (only the given keys). */
function sanitizeSub(ctx: ActionContext, sub: string, x: unknown, partial = false): Loose {
  if (!isObj(x)) ctx.fail('Invalid item');
  const out: Loose = {};
  const has = (k: string) => x[k] !== undefined;
  if (!partial || has('name')) out.name = str(x.name, 120).trim() || (partial ? undefined : 'Option');
  if (out.name === undefined) delete out.name;
  for (const k of ['nameFr', 'catalogId', 'chummerGuid', 'avail', 'category']) if (has(k)) out[k] = x[k] === null ? null : str(x[k], k === 'category' ? 60 : 120);
  if (has('notes')) out.notes = x.notes === null ? null : str(x.notes, 2000);
  // Rulebook reference (📖 chip): book code + printed page (filled from the catalog by server/lib/bookrefs.js when missing).
  if (has('source')) out.source = x.source === null || x.source === '' ? null : str(x.source, 12).trim();
  if (has('page')) out.page = x.page === null || x.page === '' ? null : clampInt(x.page, 1, 9999);
  if (has('rating')) out.rating = x.rating === null || x.rating === '' ? null : clampInt(x.rating, 0, 99);
  for (const k of ['included', 'equipped']) if (has(k)) out[k] = !!x[k];
  if (has('cost')) out.cost = realNum(x.cost, -1e8, 1e8);
  // Shop-only fields (40-shop installUpgrade) survive GM edits: price paid (resale value), choice (Chummer <extra>).
  if (has('paid')) out.paid = x.paid === null || x.paid === '' ? null : realNum(x.paid, 0, 1e9);
  if (has('choice')) out.choice = x.choice === null ? null : str(x.choice, 120);
  if (sub === 'accessories') {
    if (has('mount')) out.mount = MOUNTS.includes(x.mount) ? x.mount : '';
    if (has('extraMount')) out.extraMount = Array.isArray(x.extraMount) ? x.extraMount.map((m: unknown) => str(m, 20)).filter((m: string) => MOUNTS.includes(m) && m).slice(0, 6) : [];
    if (has('effects')) {
      const e = isObj(x.effects) ? x.effects : {};
      out.effects = {};
      for (const k of ['accuracy', 'rc', 'dicePool']) if (Number(e[k])) out.effects[k] = clampInt(e[k], -20, 20);
      if (Number(e.rcGroup)) out.effects.rcGroup = clampInt(e.rcGroup, 0, 99);
      if (e.smartgun) out.effects.smartgun = true;
    }
  } else if (sub === 'mods') {
    if (has('capacity')) out.capacity = realNum(x.capacity, -50, 50);
    if (has('slots')) out.slots = realNum(x.slots, -50, 99);
    if (typeof x.place === 'string' && PLACE_ID_RE.test(x.place)) out.place = x.place; // of a weapon mount, on the 3D model
    if (has('mount')) {
      // Weapon mount of a vehicle (shared/mounts.ts).
      out.mount = cleanMount(x.mount);
    }
    if (has('effects')) {
      // Armor mods: { armor }; vehicle mods: { handling, speed, accel, armor, body, sensor, pilot, seats } (evaluated at the rating).
      const e = isObj(x.effects) ? x.effects : {};
      out.effects = {};
      for (const k of VEHICLE_MOD_EFFECTS) if (Number(e[k])) out.effects[k] = realNum(e[k], -50, 50);
    }
    // Vehicle mods: the off-road values where they differ, and the stats they replace (0 counts: an immobile drone).
    for (const [f, keys] of [['effectsOff', ['handling', 'speed']], ['sets', VEHICLE_MOD_EFFECTS]] as const) {
      if (!has(f)) continue;
      const e = isObj(x[f]) ? x[f] : {};
      out[f] = {};
      for (const k of keys) if (e[k] !== undefined && e[k] !== null && e[k] !== '' && Number.isFinite(Number(e[k]))) out[f][k] = realNum(e[k], -50, 50);
      if (!Object.keys(out[f]).length) out[f] = null;
    }
    if (has('bonus')) {
      // Armor mods: { fire|cold|electricity|acid|falling|toxin|pathogen|radiation: n }.
      const b = isObj(x.bonus) ? x.bonus : {};
      out.bonus = {};
      for (const k of ARMOR_MOD_BONUS) if (b[k] !== undefined && b[k] !== null && b[k] !== '') out.bonus[k] = Number.isFinite(Number(b[k])) ? realNum(b[k], -50, 50) : !!b[k];
      if (!Object.keys(out.bonus).length) out.bonus = null;
    }
  } else if (sub === 'options') {
    // Gear options (glasses' vision enhancements…): capacity used in the parent item.
    if (has('capacity')) out.capacity = realNum(x.capacity, 0, 50);
  } else if (sub === 'qualities') {
    if (has('multiplier')) out.multiplier = realNum(x.multiplier, -100, 1000);
    if (has('baseOnly')) out.baseOnly = !!x.baseOnly; // % of the base cost only (Extra Secure), shared/lifestyle.js
    if (has('lp')) out.lp = x.lp === null ? null : clampInt(x.lp, -20, 20);
  }
  return out;
}

const subList = (ctx: ActionContext, list: string, items: unknown, sub: string): Loose[] => (Array.isArray(items) ? items.slice(0, 60).map((x) => ({ ...sanitizeSub(ctx, sub, x), id: str(x?.id, 60) || ctx.uid('sub') })) : []);

/** Lifestyles: derived monthly cost (shared/lifestyle.js) and a single primary lifestyle. */
export function settleLifestyles(a: Actor, primaryId?: string | null): void {
  if (!Array.isArray(a.lifestyles)) return;
  if (primaryId && a.lifestyles.some((l) => l.id === primaryId)) for (const l of a.lifestyles) l.primary = l.id === primaryId;
  for (const l of a.lifestyles) normalizeLifestyle(l, a); // baseCost pinned to the level's fixed cost
  if (a.lifestyles.length && !a.lifestyles.some((l) => l.primary)) a.lifestyles[0].primary = true;
}

function sanitizeItem(list: string, item: unknown, ctx?: ActionContext): Loose {
  const out: Loose = deepClone(item as Loose);
  delete out.__proto__;
  if (ctx) {
    const sub = (SUB_LISTS as Record<string, string | undefined>)[list];
    if (sub && out[sub] !== undefined) out[sub] = subList(ctx, list, out[sub], sub);
    if (list === 'weapons' && out.mounts !== undefined) out.mounts = Array.isArray(out.mounts) ? out.mounts.map((m: unknown) => str(m, 20)).filter((m: string) => MOUNTS.includes(m)) : [];
    if (list === 'armor' && out.capacity !== undefined) out.capacity = realNum(out.capacity, 0, 99);
    if (list === 'lifestyles') {
      for (const k of ['base', 'catalogId']) if (out[k] !== undefined) out[k] = str(out[k], k === 'base' ? 40 : 80);
      if (out.baseCost !== undefined) out.baseCost = clampInt(out.baseCost, 0, 1e8); // only kept for a custom level (normalizeLifestyle)
      if (out.metatypePct !== undefined) out.metatypePct = clampInt(out.metatypePct, 0, 500);
      if (out.extraCost !== undefined) out.extraCost = clampInt(out.extraCost, 0, 1e8);
      if (out.monthsPaid !== undefined) out.monthsPaid = clampInt(out.monthsPaid, 0, 999);
      if (out.primary !== undefined) out.primary = !!out.primary;
      if (out.home !== undefined) out.home = sanitizeHome(out.home); // shared/home.js (null → removed: the player picks again)
      // shared/city.ts; players only place a home through shop/move (paid move, guests set by the GM)
      if (out.place !== undefined) {
        if (ctx.isGM) out.place = sanitizePlace(out.place);
        else delete out.place;
      }
      if (out.points !== undefined) {
        const p = isObj(out.points) ? out.points : null;
        out.points = p ? Object.fromEntries(['comforts', 'security', 'neighborhood', 'entertainment'].filter((k) => p[k] !== undefined && p[k] !== null).map((k) => [k, clampInt(p[k], 0, 20)])) : null;
      }
      delete out.monthlyCost; // derived
    }
  }
  delete out.credit; // a credstick's balance moves only through 42-trade and the payments (server/lib/wallet.ts)
  if (out.name !== undefined) out.name = String(out.name).slice(0, 120);
  if (out.notes !== undefined) out.notes = str(out.notes, 5000);
  // Rulebook reference (📖 chip): book code + printed page.
  if (out.source !== undefined && out.source !== null) out.source = str(out.source, 12).trim() || null;
  if (out.page !== undefined && out.page !== null) out.page = out.page === '' ? null : clampInt(out.page, 1, 9999);
  for (const k of ['rating', 'qty', 'connection', 'loyalty', 'rc', 'reach', 'level', 'body', 'armor', 'pilot', 'sensor', 'seats', 'ammoLeft', 'ammoLoaded']) {
    if (out[k] !== undefined && out[k] !== null && out[k] !== '') {
      const n = Number(out[k]);
      if (Number.isFinite(n)) out[k] = n;
    }
  }
  if (out.essence !== undefined) out.essence = Math.round(Math.max(0, Number(out.essence) || 0) * 1000) / 1000;
  if (out.pp !== undefined) out.pp = Math.max(0, Number(out.pp) || 0);
  if (out.karma !== undefined) out.karma = Number(out.karma) || 0;
  if (list === 'qualities' && out.positive === undefined) out.positive = (out.karma || 0) >= 0;
  if (list === 'armor' && out.equipped !== undefined) out.equipped = !!out.equipped;
  if ((list === 'augmentations' || list === 'weapons' || list === 'gear') && out.wirelessOff !== undefined) out.wirelessOff = !!out.wirelessOff;
  if (list === 'weapons' && out.noClip !== undefined) out.noClip = !!out.noClip; // unloaded (weapon/unload); normalizeInventory checks it // out of the PAN (45-matrix)
  if (list === 'gear' && out.active !== undefined) out.active = !!out.active; // gear with catalog effects: worn / switched on (shared/modifiers.js)
  if (list === 'gear' && out.uses !== undefined) out.uses = out.uses === null || out.uses === '' ? null : clampInt(out.uses, 0, 99); // uses left before a restock (35-gear; GM only: not a player field)
  // Inventory (client/modules/sheet/inventory.js): location ('on' or a container id, checked by the handlers), ready weapons, ammo.
  if (listed(LOCATED_LISTS, list) && out.location !== undefined) out.location = str(out.location, 60).trim() || ON_BODY;
  for (const k of BILINGUAL) if (out[k] !== undefined && out[k] !== null) out[k] = str(out[k], 120);
  if (list === 'weapons') {
    if (out.equipped !== undefined) out.equipped = !!out.equipped;
    for (const k of ['ammoLoaded', 'ammoLeft', 'qty']) if (out[k] !== undefined && out[k] !== null) out[k] = clampInt(out[k], 0, 999);
    delete out.ammoMax; // derived from `ammo` by normalizeActor
    delete out.ammoType;
    if (out.toxinId !== undefined) { // gas grenade: a known gas, '' / null unloads it
      const id = str(out.toxinId ?? '', 20);
      if (id && TOXIN_BY_ID[id] && !TOXIN_BY_ID[id].vector.includes('injection')) out.toxinId = id;
      else delete out.toxinId;
    }
    const cleanKind = (k: unknown) => (isObj(k) && String(k.name || '').trim()
      ? { name: str(k.name, 120).trim(), ...(k.nameFr ? { nameFr: str(k.nameFr, 120) } : {}), ...(k.catalogId ? { catalogId: str(k.catalogId, 80) } : {}) }
      : null);
    if (out.ammoKind !== undefined) out.ammoKind = cleanKind(out.ammoKind);
    // Magazines of an Additional Clip weapon (GM edit / import): count and capacity re-derived by normalizeInventory.
    if (out.ammoSlots !== undefined) {
      out.ammoSlots = Array.isArray(out.ammoSlots) ? out.ammoSlots.slice(0, 4).filter(isObj).map((m: Loose) => ({ loaded: clampInt(m.loaded, 0, 999), ammoKind: cleanKind(m.ammoKind) })) : null;
    }
    if (out.activeSlot !== undefined && out.activeSlot !== null) out.activeSlot = clampInt(out.activeSlot, 0, 3);
  }
  if (out.choice !== undefined && out.choice !== null) out.choice = str(out.choice, 120); // Chummer <extra> / GM pick of a « select… » effect
  if (out.itemRating !== undefined && out.itemRating !== null) out.itemRating = clampInt(out.itemRating, 0, 99); // armor: Chummer item rating (≠ armor value)
  if (list === 'sins' && out.bank !== undefined) out.bank = str(out.bank, 60).trim() || null; // bank name override (shared/bank.ts)
  if (list === 'sins' && typeof out.licenses === 'string') out.licenses = out.licenses.split(',').map((s) => s.trim()).filter(Boolean);
  if (list === 'martialArts' && out.rating !== undefined) out.rating = clampInt(out.rating, 1, 20, 1);
  return out;
}

/** Nested list of an item: validates list/sub and returns { a, it, arr }. */
function findSubParent(ctx: ActionContext, actorId: unknown, list: string, itemId: unknown, sub: string): { a: Actor; it: Loose; arr: Loose[] } {
  const a = getActor(ctx, actorId);
  const subOf = (SUB_LISTS as Record<string, string | undefined>)[list];
  if (!subOf || subOf !== sub) ctx.fail('Unknown sub-list: {sub}', { sub: `${String(list)}.${String(sub)}` });
  const idx = findItem(ctx, a, list, itemId);
  const it: Loose = loose(a)[list][idx];
  if (!Array.isArray(it[sub])) it[sub] = [];
  return { a, it, arr: it[sub] };
}

/** roll.limitLabel / first term of roll.limitBreakdown: the limit's English key (older entries: French 'physique', 'sociale'…). */
const LIMIT_LABEL: Record<string, string> = { physical: 'physical', mental: 'mental', social: 'social', astral: 'astral' };
/** Lists whose items carry attribute / initiative bonuses stored on the actor (item.bonus, server/lib/augment.js). */
const BONUS_LISTS = ['augmentations', 'powers', 'qualities'];
const BONUS_FIELDS = ['rating', 'level', 'choice', 'catalogId', 'name'];

/**
 * Value of a named pool line a player's sheet sends ('dice/roll' bonus), recomputed from the actor; null = not one of them.
 * « WIL »: total defense (REA + INT + WIL), or the quality that replaces Willpower (« Agile Defender » AGI, « Too Pretty
 * to Hit » CHA…, Run & Gun p. 127) when the actor has it; « Firewall »: Matrix defense (INT + Firewall) / biofeedback (WIL + Firewall).
 */
function playerBonus(actor: Actor, label: string, { skillId, test, A1, A2 }: { skillId: string | null; test: string | null; A1: string | null; A2: string | null }): number | null {
  if ((label === 'WIL' || label === 'VOL') && test === 'defense') return attr(actor, 'WIL'); // « VOL »: older clients
  if (test === 'defense') {
    const full = fullDefenseChoices(actor).find((c) => fullDefenseLabel(c.def) === label);
    if (full) return full.value;
  }
  if (label === 'Firewall' && !skillId && !A2 && (test === 'biofeedback' || A1 === 'INT') && actor.matrix) return clampInt(actor.matrix.firewall, 0, 20);
  return null;
}
/** 'dice/roll' payload.matrixLimit: device attribute used as the limit of a Matrix test from the sheet (English key; older entries: French). */
const MATRIX_LIMIT_LABEL: Record<string, string> = { attack: 'Attack', sleaze: 'Sleaze', dataProcessing: 'Data Processing', firewall: 'Firewall' };
/** Upper-case status shown in PC damage logs (French keys). */
const STATUS_UPPER: Partial<Record<HealthStatus, string>> = { 'hors de combat': tk('OUT OF ACTION'), mort: tk('DEAD') };

/** A burned SIN that was the default account: forget it (the next default pays) and sound the alarm for the owners. */
function freezePrimary(ctx: ActionContext, a: Actor, sinId: string): void {
  if (a.bankPrimary !== sinId) return;
  delete a.bankPrimary;
  const owners = Object.values(ctx.state.users || {}).filter((u) => (u.characterIds || []).includes(a.id)).map((u) => u.id);
  if (owners.length) sfx(ctx, 'alarm', owners);
}

function sfx(ctx: ActionContext, id: SfxId, target: EmitTarget = 'all'): void {
  ctx.emitTo(target, 'sfx', { id });
}

/** 'A, B et C' as a translatable log param. */
function names(list: string[]): I18nParamValue {
  if (list.length <= 1) return list.join('');
  return { t: '{list} and {last}', params: { list: list.slice(0, -1).join(', '), last: list[list.length - 1] } };
}

// ---------------------------------------------------------------------------
// Item names in both languages (catalog)
// ---------------------------------------------------------------------------
/** Catalog files of each list: catalogId lookup and one-time backfill by exact name. */
const NAME_CATALOGS: Record<string, string[]> = {
  weapons: ['weapons'], armor: ['armor'], gear: ['gear', 'programs', 'armor'], augmentations: ['cyberware', 'bioware'], vehicles: ['vehicles'],
  qualities: ['qualities'], powers: ['powers'], spells: ['spells'], martialArts: ['martialarts'],
};
/** Gear entries that describe a weapon (grenades, throwing knives, grapple gun…): their names serve weapon items (no catalogId). */
let weaponGear: Map<string, Loose> | null = null;
function weaponGearByName(): Map<string, Loose> {
  if (!weaponGear) {
    weaponGear = new Map();
    for (const e of appCatalog('gear').list) {
      if (!(e?.stats as GearStats | undefined)?.weapon) continue;
      for (const n of [e.name, e.nameFr]) {
        const k = catNorm(n);
        if (k && !weaponGear.has(k)) weaponGear.set(k, e);
      }
    }
  }
  return weaponGear;
}
const BILINGUAL = ['nameFr', 'nameEn', 'categoryFr', 'categoryEn'];

/**
 * Catalog names / categories in both languages on the items (shown by the sheet in the UI language, the stored name in the tooltip):
 * nameFr / nameEn only when the stored name IS a catalog name (a renamed item keeps its own name), categoryFr / categoryEn when the
 * stored category is the catalog's (or empty). Items without catalogId get one by exact English / French name (never overwrites an
 * existing catalogId). Missing fields only: idempotent, cheap (Map lookups).
 * Returns true when a weapon's `ammo` was completed (« 14 » → « 14(c) »): the caller runs normalizeActor again so that
 * ammoType / ammoMax follow (the inventory migration must give the same state at every boot).
 */
/**
 * Thrown weapons bought / added as gear (grenades, Molotov cocktails, throwing knives: catalog gear with throwing-weapon stats — Chummer
 * keeps them as gear with a weapon bonus) become weapon items with a quantity, so the Combat tab and the map offer to throw them.
 * Same weapon already listed (catalog id or name): its quantity grows. Returns true when something moved.
 */
export function thrownGearToWeapons(actor: Actor | Template | Loose, makeId: (prefix?: string) => string = uid): boolean {
  const a = actor as Loose;
  if (!Array.isArray(a?.gear) || !a.gear.length) return false;
  let moved = false;
  const gearCat = appCatalog('gear');
  const keep: Loose[] = [];
  for (const g of a.gear) {
    const e = isObj(g) ? (g.catalogId ? gearCat.byId.get(String(g.catalogId).toLowerCase()) : gearCat.byName.get(catNorm(g.name)) || weaponGearByName().get(catNorm(g.name))) : null;
    const st = e?.stats?.weapon;
    if (!st || st.skill !== 'throwing_weapons') {
      keep.push(g);
      continue;
    }
    if (!Array.isArray(a.weapons)) a.weapons = [];
    const names = new Set([g.name, g.nameEn, g.nameFr, e.name, e.nameFr].filter(Boolean).map(catNorm));
    const qty = Math.max(1, Math.round(Number(g.qty) || 1));
    // Gas grenades: the gas named by the gear (Chummer <extra>, notes) is loaded; stacks only join grenades holding the same gas.
    const gas = areaEffectOf({ name: e.name }) === 'gas' ? heldToxin({ name: g.name, notes: g.notes, choice: g.choice }) || 'cs' : null;
    const same = a.weapons.find((w: unknown) => isObj(w) && ((w.catalogId && w.catalogId === e.id) || [w.name, w.nameEn, w.nameFr].filter(Boolean).some((n) => names.has(catNorm(n))))
      && (!gas || (heldToxin(w) || 'cs') === gas));
    if (same) same.qty = Math.max(0, Math.round(Number(same.qty ?? 1))) + qty;
    else {
      a.weapons.push({
        id: makeId('wpn'), name: g.name || e.name, ...(e.nameFr ? { nameFr: e.nameFr } : {}), nameEn: e.name, category: '', ...storedCategory(e), kind: 'ranged', skill: 'throwing_weapons',
        accuracy: st.accuracy ?? '', damage: st.damage || '', ap: st.ap ?? 0, mode: '', rc: 0, ammo: '', reach: 0,
        catalogId: e.id, qty, equipped: true, ...(g.location !== undefined ? { location: g.location } : {}), ...(g.notes ? { notes: g.notes } : {}), ...(gas && gas !== 'cs' ? { toxinId: gas } : {}),
      });
    }
    moved = true;
  }
  if (moved) a.gear = keep;
  return moved;
}

/**
 * Categories stored in one language (Foundry / Chummer imports on a French table, the app's own French categories) → the
 * English one: every catalog's category / categoryFr, plus the import categories no catalog has. The item gets both
 * categoryEn and categoryFr (sheet/common.tsx categoryLabel shows the UI language's).
 */
let categoryNames: Map<string, { en: string; fr: string }> | null = null;
const IMPORT_CATEGORIES: Array<[string, string]> = [
  ['Submachine Guns', 'Pistolet mitrailleur'], ['Blades', 'Lame'], ['Shotguns', 'Fusil à pompe'], ['Natural Weapon', 'Arme naturelle'],
  ['Unarmed', 'Mains nues'], ['Underbarrel Weapons', 'underbarrel weapons'], ['Melee', 'Corps à corps'], ['Throwing weapon', 'Arme de jet'],
  ['Ranged weapon', 'Arme à distance'], ['Clothing', 'Vêtements'], ['Gear', 'Équipement'], ['Commlinks', 'Commlink'],
];
function categoryPair(cat: unknown): { en: string; fr: string } | null {
  if (!categoryNames) {
    categoryNames = new Map();
    const files = [...new Set(Object.values(NAME_CATALOGS).flat())];
    for (const f of files) {
      for (const e of appCatalog(f).list as Loose[]) {
        if (!e?.category) continue;
        const pair = { en: String(e.category), fr: String(e.categoryFr || e.category) };
        for (const k of [pair.en, pair.fr]) if (!categoryNames.has(catNorm(k))) categoryNames.set(catNorm(k), pair);
      }
    }
    for (const [en, fr] of IMPORT_CATEGORIES) for (const k of [en, fr]) if (!categoryNames.has(catNorm(k))) categoryNames.set(catNorm(k), { en, fr });
  }
  return cat ? categoryNames.get(catNorm(cat)) || null : null;
}

/** « Spare Clip (Colt Government 2066) » from « Chargeur supplémentaire (Colt Government 2066) »: the catalog name + the stored suffix. */
function suffixedName(stored: string, e: Loose): { en?: string; fr?: string } | null {
  const m = /^(.*\S)\s*(\([^()]*\))\s*$/.exec(stored);
  if (!m) return null;
  const base = catNorm(m[1]);
  if (base !== catNorm(e.name) && base !== catNorm(e.nameFr)) return null;
  return { en: e.name ? `${e.name} ${m[2]}` : undefined, fr: e.nameFr || e.name ? `${e.nameFr || e.name} ${m[2]}` : undefined };
}

/** The STR an import may have baked into a melee weapon: natural, and with the augmented bonus (SR5 +4 max). */
function strengthsOf(a: Actor): number[] {
  const nat = Number(a.attributes?.STR) || 0;
  const aug = Math.min(4, Number(a.augmented?.STR) || 0);
  return aug ? [nat, nat + aug] : [nat];
}

/** Same names on a row the catalogs above do not cover (weapon of an implant, lifestyle, complex form): never a catalogId. */
function pairNames(it: Loose, e: { name?: string; nameFr?: string } | null | undefined): void {
  if (!e?.name || !it.name || ![catNorm(e.name), catNorm(e.nameFr)].includes(catNorm(it.name))) return;
  it.nameEn ||= e.name;
  it.nameFr ||= e.nameFr || e.name;
  storeEnglish(it);
}
/** Category of the boxes and clips the app makes (catalog « Ammunition »). */
const AMMO_CATEGORY = storedCategory({ category: 'Ammunition', categoryFr: 'Munitions' });
/** Complex forms of older creations kept their target in a French note. */
const FORM_TARGET_NOTE = new RegExp(`^Cible : (${FORM_TARGETS.join('|')})$`);

/** After items were delivered outside the sheet editor (creation, shop, loot, training, import): names in both languages. */
export function completeItemNames(a: Actor | Loose): void {
  if (fillItemNames(a as Actor)) normalizeActor(a as Actor, uid);
}

/** Names and categories of a bestiary template's items (no other change: a spawned NPC is completed by getActor). */
export function nameTemplateItems(t: Template | Loose): void {
  nameRows(t as Loose);
  for (const [list, files] of Object.entries(NAME_CATALOGS)) for (const it of Array.isArray((t as Loose)[list]) ? (t as Loose)[list] : []) {
    if (!isObj(it) || !it.name) continue;
    // Renamed in the template editor: the old catalog names go.
    if (it.nameEn && ![it.nameEn, it.nameFr].includes(it.name)) delete it.nameEn, delete it.nameFr;
    if (it.categoryEn && ![it.categoryEn, it.categoryFr].includes(it.category)) delete it.categoryEn, delete it.categoryFr;
    nameItem(list, files, it);
  }
}

/** Lifestyles and complex forms: names in both languages, the target of older forms. */
function nameRows(a: Loose): void {
  for (const l of a.lifestyles || []) if (isObj(l)) pairNames(l, l.catalogId ? appCatalog('lifestyles').byId.get(String(l.catalogId).toLowerCase()) : appCatalog('lifestyles').byName.get(catNorm(l.name)));
  for (const f of a.complexForms || []) {
    if (!isObj(f)) continue;
    const def = COMPLEX_FORMS.find((x) => [catNorm(x.en), catNorm(x.name)].includes(catNorm(f.name)));
    if (def) pairNames(f, { name: def.en, nameFr: def.name });
    const target = FORM_TARGET_NOTE.exec(String(f.notes || ''));
    if (target && !f.target) {
      f.target = target[1];
      delete f.notes;
    }
  }
}

/** Name and category of one item in both languages, English stored (shared/names.ts). Returns its catalog entry, if any. */
function nameItem(list: string, files: string[], it: Loose): Loose | null {
  // Category in both languages (the stored one may be French: « Spécial », « Appareils optiques et d'imagerie »).
  if (it.category && !it.categoryEn) {
    const pair = categoryPair(it.category);
    if (pair) {
      it.categoryEn = pair.en;
      if (!it.categoryFr) it.categoryFr = pair.fr;
    }
  }
  // The app's unarmed attack (« Mains nues » on a French table, Chummer's Unarmed Attack): named in both languages.
  if (list === 'weapons' && !it.nameEn && (isUnarmed(it) || (it.skill === 'unarmed_combat' && /^(mains nues|unarmed( attack)?)$/i.test(String(it.name).trim())))) {
    it.nameEn = 'Unarmed';
    if (!it.nameFr) it.nameFr = 'Mains nues';
  }
  let e: Loose | null = null;
  if (it.catalogId) {
    const id = String(it.catalogId).toLowerCase();
    for (const f of files) if ((e = appCatalog(f).byId.get(id) || null)) break;
  } else {
    const k = catNorm(it.name);
    for (const f of files) if ((e = appCatalog(f).byName.get(k) || null)) break;
    if (e) it.catalogId = e.id;
    else if (list === 'weapons') e = weaponGearByName().get(k) || null;
  }
  // The weapon of an implant (hand razors, cybergun) carries the implant's catalog id.
  if (!e && list === 'weapons' && it.catalogId) pairNames(it, wareCatalogItem(it.catalogId));
  if (!e) {
    storeEnglish(it);
    return null;
  }
  const names = [catNorm(e.name), catNorm(e.nameFr)];
  if (names.includes(catNorm(it.name))) {
    if (!it.nameFr && (e.nameFr || e.name)) it.nameFr = e.nameFr || e.name; // no French name in Chummer: same name
    if (!it.nameEn && e.name) it.nameEn = e.name;
  } else if (!it.nameEn) {
    // The catalog name with a suffix of the import (the weapon a clip is for, an ammunition's category, a quality's choice).
    const sfx = suffixedName(String(it.name), e);
    if (sfx?.en) it.nameEn = sfx.en;
    if (sfx?.fr && !it.nameFr) it.nameFr = sfx.fr;
  }
  if (e.category && !it.categoryEn && (!it.category || [catNorm(e.category), catNorm(e.categoryFr)].includes(catNorm(it.category)))) {
    it.categoryEn = e.category;
    if (!it.categoryFr) it.categoryFr = e.categoryFr || e.category;
  }
  if (!it.category || [catNorm(e.category), catNorm(e.categoryFr)].includes(catNorm(it.category))) {
    if (!it.categoryFr && e.categoryFr) it.categoryFr = e.categoryFr;
    if (!it.categoryEn && e.category) it.categoryEn = e.category;
  }
  storeEnglish(it);
  return e;
}

function fillItemNames(a: Actor): boolean {
  let ammoChanged = thrownGearToWeapons(a);
  nameRows(loose(a));
  for (const [list, files] of Object.entries(NAME_CATALOGS)) {
    for (const it of Array.isArray(loose(a)[list]) ? loose(a)[list] : []) {
      if (!isObj(it) || !it.name) continue;
      const e = nameItem(list, files, it);
      if (!e) continue;
      // Custom Fit (Stack) armor (Run & Gun p. 59) imported before the stack value was kept apart (Chummer « +4 », Foundry: its
      // value flagged as stacking): not a « + » accessory but an outfit, its own value (Argentum Coat 12; « +4 » alone → the
      // catalog's), the +4 as `stackRating` (shared/sr5.ts armorWorn). Idempotent.
      const stackArmor = list === 'armor' && !e.stats?.stack ? Number(e.stats?.stackArmor) || 0 : 0;
      if (stackArmor && !it.stackRating && Number(e.stats?.armor) > 0) {
        if (it.stack && Number(it.rating) === stackArmor) it.rating = Number(e.stats.armor);
        delete it.stack;
        it.stackRating = stackArmor;
      }
      // A melee weapon with its owner's Strength baked in (« 11P » for a (STR+5)P Nodachi at STR 6): the formula back, so
      // it follows STR (augmentations, drugs, injuries…).
      if (list === 'weapons' && it.catalogId && e.stats?.damage) {
        const f = strDamageFormula(it.damage, e.stats.damage, strengthsOf(a));
        if (f) it.damage = f;
      }
      // Weapon ammo without its reload type (Foundry « 14 »): the catalog's (« 14(c) ») when the capacity is the same.
      if (list === 'weapons' && it.catalogId && e.stats?.ammo) {
        const mine = parseAmmo(it.ammo);
        const cat = parseAmmo(e.stats.ammo);
        if (mine.max && !mine.type && cat.type && cat.max === mine.max) {
          it.ammo = String(e.stats.ammo).slice(0, 40);
          ammoChanged = true;
        }
        // Several magazines counted as one (Foundry « 12(m) » for the Beretta Northstar's 6(m) × 2): one magazine's capacity,
        // the rounds split between the magazines (sheet/inventory.ts normalizeMagazines).
        const slots = ammoSlotCount({ ...it, ammoMax: mine.max || 1 } as Loose);
        if (slots > 1 && cat.max && mine.max === cat.max * slots && (!mine.type || mine.type === cat.type)) {
          const total = Math.max(0, Math.min(mine.max, Math.round(Number(it.ammoLoaded ?? mine.max) || 0)));
          it.ammo = String(e.stats.ammo).slice(0, 40);
          it.ammoLoaded = Math.min(cat.max, total);
          it.ammoSlots = Array.from({ length: slots }, (_, i) => ({ loaded: Math.max(0, Math.min(cat.max, total - cat.max * i)), ...(it.ammoKind !== undefined ? { ammoKind: it.ammoKind } : {}) }));
          it.activeSlot = 0;
          ammoChanged = true;
        }
      }
    }
  }
  // Implant subsystems: the parent's English / French name is known now (« Subsystem of Cybereyes Basic System » on a French table).
  linkSubsystems(loose(a).augmentations || []);
  return ammoChanged;
}

// ---------------------------------------------------------------------------
// Inventory: locations, firing, reloading (rules: client/modules/sheet/inventory.js)
// ---------------------------------------------------------------------------
/** 'on' or an existing container id of the actor. */
function cleanLocation(ctx: ActionContext, a: Actor, loc: unknown): string {
  const v = String(loc ?? '').trim().slice(0, 60) || ON_BODY;
  if (v !== ON_BODY && !containerOf(a, v)) ctx.fail('Container not found');
  return v;
}

/**
 * After a location / equipped / active change. An item stored away (bag, vehicle, safehouse) can be neither ready, worn nor active:
 * readying it (`flagged`) takes it out of a bag (« Sur soi »); an item in a vehicle / safehouse stays there switched off (players are
 * refused before, see requireReach — only the GM's `flagged` takes it from anywhere). Storing it switches it off.
 * Returns 'taken' | 'stowed' | null.
 */
function settleItem(a: Actor, list: string, it: Loose | undefined, flagged: boolean, isGM = false): 'taken' | 'stowed' | null {
  if (!listed(LOCATED_LISTS, list) || !it) return null;
  const flag = list === 'gear' ? 'active' : 'equipped';
  if (isCarried(a, it.location) || !it[flag]) return null;
  if (flagged && (isGM || reachOf(a, it.location) < 2)) {
    it.location = ON_BODY;
    return 'taken';
  }
  it[flag] = false;
  return 'stowed';
}

export { biName };
/** Name of a loaded ammunition descriptor ({ name: English, nameFr }) in both languages. */
const biAmmo = (k: AmmoKind | null | undefined): string | BiName => (k ? biName({ name: k.name, nameEn: k.name, nameFr: k.nameFr }) : '—');
export const placeName = (a: Actor, loc: unknown): string => containerOf(a, loc)?.name || '';

/** Players cannot use (fire, reload, ready) an item kept in a vehicle / safehouse / other place: within reach = carried or in a bag. */
export function requireReach(ctx: ActionContext, a: Actor, it: Loose): void {
  // A vehicle-mounted weapon is fired from the vehicle (or remotely), wherever it is stored.
  if (ctx.isGM || it.vehicleId || reachOf(a, it.location) < 2) return;
  ctx.fail('{item} is out of reach ({place})', { item: biName(it), place: placeName(a, it.location) });
}

/**
 * Items taken out of a vehicle / safehouse / other place by a player (move, location patch): allowed (the runner went there),
 * written to the log so the GM sees it (out of reach in the middle of a fight is the GM's call).
 */
function noteRetrieval(ctx: ActionContext, a: Actor, it: Loose, from: unknown): void {
  if (ctx.isGM || reachOf(a, from) < 2 || reachOf(a, it.location) >= 2) return;
  ctx.log({
    kind: 'system', userId: ctx.user.id, author: a.name,
    i18n: { key: tk('{name} takes {item} ({place})'), params: { name: a.name, item: biName(it), place: placeName(a, from) } },
  });
}

/** Rounds of a weapon's magazine (0..ammoMax). */
const loadedOf = (w: Loose): number => Math.max(0, Math.min(Number(w.ammoMax) || 0, Math.round(Number(w.ammoLoaded) || 0)));

/**
 * What a weapon attack uses, checked BEFORE the roll: rounds of the fire option (SS/SA 1, SA burst 3, BF 3, long burst 6, FA 6 / 10,
 * suppressive 20) or one grenade. The weapon must be within reach (carried or in a bag; GM: anywhere).
 * Fewer rounds than the option (SR5 p. 180): the shot fires what is left and the defense modifier is reduced by 1 per missing round
 * (`short`, `defense`); suppressive fire: the area is 1 m narrower per 2 missing rounds (`narrower`). Empty magazine → « Plus assez
 * de munitions — recharge » (GM: ammoOverride fires anyway, 0 round). null for melee weapons and weapons without tracked ammunition.
 */
/** What planShot() allows: rounds of a fire option, or one thrown item. */
type Shot = { kind: 'ammo' | 'item'; mode?: string; rounds: number; action?: string; short?: number; narrower?: number; defense?: number };
/** applyShot() result (roll.fire): rounds left, or the thrown item's remaining quantity. */
type ShotResult = FireInfo;

function planShot(ctx: ActionContext, a: Actor, w: Loose, { fireMode, ammoOverride, rounds: fewer }: { fireMode?: unknown; ammoOverride?: unknown; rounds?: number } = {}): Shot | null {
  requireReach(ctx, a, w);
  const override = ctx.isGM && !!ammoOverride;
  if (usesAmmo(w)) {
    const opts = fireOptions(w);
    const asked = fireMode ? String(fireMode).slice(0, 8) : '';
    if (asked && !opts.some((o) => o.id === asked)) ctx.fail('This weapon cannot fire in that mode: {mode}', { mode: asked });
    const opt = opts.find((o) => o.id === asked) || opts[0];
    const loaded = loadedOf(w);
    if (w.noClip && !override) ctx.fail('No clip in {weapon}: load one first', { weapon: biName(w) });
    if (loaded < 1 && !override) ctx.fail('Not enough ammo — reload');
    const wanted: number = fewer && fewer > 0 ? Math.min(opt.rounds, Math.round(fewer)) : opt.rounds; // R&G Double Tap / Aimed Burst / Brain Blaster
    const rounds = Math.min(loaded, wanted);
    const shot: Shot = { kind: 'ammo', mode: opt.id, rounds, action: opt.action };
    const short = wanted - rounds;
    if (short > 0 && rounds > 0) {
      shot.short = short;
      if (opt.defense === null) shot.narrower = Math.floor(short / 2);
      else shot.defense = Math.min(0, opt.defense + short);
    }
    return shot;
  }
  if (isGrenade(w)) {
    const qty = w.qty === undefined || w.qty === null ? 1 : Math.max(0, Math.round(Number(w.qty) || 0));
    if (qty < 1 && !override) ctx.fail('None left: {weapon}', { weapon: biName(w) });
    return { kind: 'item', rounds: qty ? 1 : 0 };
  }
  return null;
}

/** Consume what planShot() allowed. A thrown grenade leaves the sheet with its last unit. */
function applyShot(a: Actor, w: Loose, shot: Shot): ShotResult {
  if (shot.kind === 'ammo') {
    w.ammoLoaded = Math.max(0, loadedOf(w) - shot.rounds);
    const out: ShotResult = { mode: shot.mode, rounds: shot.rounds, left: w.ammoLoaded, max: Number(w.ammoMax) || 0 };
    if (shot.short) {
      out.short = shot.short;
      if (shot.defense !== undefined) out.defense = shot.defense;
      if (shot.narrower !== undefined) out.narrower = shot.narrower;
    }
    return out;
  }
  const qty = (w.qty === undefined || w.qty === null ? 1 : Math.max(0, Number(w.qty) || 0)) - shot.rounds;
  if (qty <= 0) {
    a.weapons = a.weapons.filter((x) => x !== w);
    return { item: true, left: 0, removed: true };
  }
  w.qty = qty;
  return { item: true, left: qty };
}

/** 0 = carried, 1 = in a bag, 2 = out of reach (vehicle, safehouse, other place). */
export function reachOf(a: Actor, loc: unknown): number {
  if (isCarried(a, loc)) return 0;
  return containerOf(a, loc)?.kind === 'bag' ? 1 : 2;
}
const qtyOf = (g: Loose | null | undefined): number => Math.max(0, Math.round(Number(g?.qty ?? 1) || 0));

/**
 * Load a gas into gas grenades (SR5 p. 435: the chemical is bought apart, one dose per grenade). count grenades of the stack
 * (all by default) take the toxin; the gas they held is lost. A player uses doses of that toxin from the inventory (carried or in a
 * bag); the GM loads for free. Part of a stack: those grenades split off (or join a stack already holding that gas).
 */
function loadGas(ctx: ActionContext, a: Actor, w: Loose, { toxinId, count }: { toxinId?: unknown; count?: unknown }) {
  if (areaEffectOf(w) !== 'gas' || !isGrenade(w)) ctx.fail('{weapon} holds no gas', { weapon: biName(w) });
  const toxin = TOXIN_BY_ID[str(toxinId ?? '', 20)];
  if (!toxin || toxin.vector.includes('injection')) ctx.fail('Unknown toxin');
  if (!ctx.isGM) requireReach(ctx, a, w);
  const stack = qtyOf(w);
  if (stack < 1) ctx.fail('None left: {weapon}', { weapon: biName(w) });
  const n = count === undefined || count === null ? stack : clampInt(count, 1, stack);
  if ((heldToxin(w) || 'cs') === toxin.id) ctx.fail('{weapon} already holds {toxin}', { weapon: biName(w), toxin: { t: toxin.name } });
  let used = 0;
  if (!ctx.isGM) {
    const doses = ((Array.isArray(a.gear) ? a.gear : []) as Loose[]).filter((g) => isObj(g) && qtyOf(g) > 0 && reachOf(a, g.location) < 2 && toxinOfGear(g) === toxin.id)
      .sort((x, y) => reachOf(a, x.location) - reachOf(a, y.location));
    const have = doses.reduce((t, g) => t + qtyOf(g), 0);
    if (have < n) ctx.fail('Not enough {toxin} within reach: {have}/{n} dose(s)', { toxin: { t: toxin.name }, have, n });
    for (const g of doses) {
      const take = Math.min(qtyOf(g), n - used);
      g.qty = qtyOf(g) - take;
      used += take;
      if (used >= n) break;
    }
  }
  let target: Loose = w;
  if (n < stack) {
    w.qty = stack - n;
    const twin = (a.weapons || []).find((x) => x && x !== w && x.name === w.name && (x.catalogId || null) === (w.catalogId || null) && (x.location ?? null) === (w.location ?? null)
      && (heldToxin(x) || 'cs') === toxin.id) as Loose | undefined;
    if (twin) {
      twin.qty = qtyOf(twin) + n;
      target = twin;
    } else {
      target = { ...deepClone(w), id: ctx.uid('wpn'), qty: n };
      a.weapons.push(target as Weapon);
    }
  }
  target.toxinId = toxin.id;
  ctx.log({
    kind: 'combat', userId: ctx.user.id, author: a.name, gmOnly: a.type === 'npc' ? true : undefined,
    i18n: { key: tk('{name} loads {toxin} into {n} × {weapon}'), params: { name: a.name, toxin: { t: toxin.name }, n, weapon: biName(w) } },
  });
  return { weaponId: target.id, toxinId: toxin.id, count: n, doses: used };
}

/**
 * Rounds taken out of a weapon go back to a box of their kind within reach (one on the person first), a new box « Sur soi »
 * when there is none. `skip`: the box being loaded from. Rounds of an unknown or unfitting kind are lost (dropped).
 */
function returnRounds(ctx: ActionContext, a: Actor, w: Loose, gear: Loose[], kind: AmmoKind | null | undefined, n: number, skip: Loose | null = null): { returned: number; dropped: number } {
  if (n <= 0) return { returned: 0, dropped: 0 };
  if (!kind?.name) return { returned: 0, dropped: n };
  const back = gear
    .filter((g) => g !== skip && ammoFits(g, w) && sameAmmoKind(ammoKindOf(g), kind) && reachOf(a, g.location) < 2)
    .sort((x, y) => reachOf(a, x.location) - reachOf(a, y.location))[0];
  if (back) {
    back.qty = qtyOf(back) + n;
    return { returned: n, dropped: 0 };
  }
  const box: Loose = { id: ctx.uid('itm'), ...storedNames(kind), ...AMMO_CATEGORY, qty: n, location: ON_BODY };
  if (kind.catalogId) box.catalogId = kind.catalogId;
  if (!ammoFits(box, w)) return { returned: 0, dropped: n };
  a.gear.push(box as Gear);
  gear.push(box);
  return { returned: n, dropped: 0 };
}

/** Reply of weapon/reload and weapon/load. */
/** Where an item sits, for a log line: the container's name, or « Carried ». */
function placeLabel(a: Actor, loc: unknown): string | { t: string } {
  const name = loc && loc !== ON_BODY ? containerOf(a, loc as string)?.name : '';
  return name || { t: tk('Carried') };
}

/** « Player » line (GM only) when a player moves one of their items (Carried, a bag, a vehicle, a safehouse). */
function logMove(ctx: ActionContext, a: Actor, it: Loose, from: unknown): void {
  if (!playerActs(ctx, a) || (from || ON_BODY) === (it.location || ON_BODY)) return;
  playerLog(ctx, a, { i18n: { key: tk('{name} moves {item}: {from} → {to}.'), params: { name: a.name, item: biName(it), from: placeLabel(a, from), to: placeLabel(a, it.location) } } });
}

/** « Player » line (GM only) for a player's own reload / load / unload (server/lib/player-log.ts). */
function logAmmo(ctx: ActionContext, a: Actor, w: Loose, key: string, res: { ammoLoaded: number; max: number; action: string }): void {
  if (!playerActs(ctx, a)) return;
  const action = res.action === 'complex' ? tk('Complex Action') : res.action === 'free' ? tk('Free Action') : tk('Simple Action');
  playerLog(ctx, a, { i18n: { key, params: { name: a.name, weapon: biName(w), loaded: res.ammoLoaded, max: Number(res.max) || 0, action: { t: action } } } });
}

/** « Player » line (GM only) when a player changes their own condition monitor: values before → after. */
function logCondition(ctx: ActionContext, a: Actor, before: { physical: number; stun: number; overflow: number }, key: string, extra: I18nParams = {}): void {
  if (!playerActs(ctx, a)) return;
  const c = a.condition || {};
  const now = { physical: Number(c.physical) || 0, stun: Number(c.stun) || 0, overflow: Number(c.overflow) || 0 };
  if (now.physical === before.physical && now.stun === before.stun && now.overflow === before.overflow) return;
  playerLog(ctx, a, { i18n: { key, params: { name: a.name, ...extra, p0: before.physical, p: now.physical, s0: before.stun, s: now.stun, o0: before.overflow, o: now.overflow } } });
}

function conditionNow(a: Actor): { physical: number; stun: number; overflow: number } {
  const c = a.condition || {};
  return { physical: Number(c.physical) || 0, stun: Number(c.stun) || 0, overflow: Number(c.overflow) || 0 };
}

interface ReloadResult {
  loaded: number;
  ammoLoaded: number;
  max: number;
  action: string;
  swap: boolean;
  sourceId: string | null;
  clipId: string | null;
  returned: number;
  dropped: number;
  /** Loose rounds: the weapon is still not full after this action, another one is needed (rules as written: AGI rounds per action). */
  more?: boolean;
}

/** Reach-aware spare clip for a weapon (0 carried, 1 in a bag), one made for it first. */
const spareClipFor = (a: Actor, gear: Loose[], w: Loose, withRounds = true) => pickSpareClip(gear, w, (g) => reachOf(a, g.location), { withRounds });

/**
 * Unload (SR5 p. 163 « remove clip », a Simple Action): the rounds go back to a box of their kind; a removable clip (clip,
 * drum, belt) comes out as a spare clip for this weapon (one more on an existing one, else a new « Spare Clip (weapon) »
 * carried) and the weapon has no clip (noClip) until it is loaded. Internal magazines, cylinders…: only the rounds come out.
 * `eject`: by the smartgun link, a Free Action (SR5 p. 164).
 */
function unloadWeapon(ctx: ActionContext, a: Actor, w: Loose, { eject = false }: { eject?: boolean } = {}) {
  if (!usesAmmo(w)) ctx.fail('This weapon cannot be unloaded');
  requireReach(ctx, a, w);
  if (w.noClip) ctx.fail('{weapon} has no clip in it', { weapon: biName(w) });
  const removable = hasRemovableClip(w);
  const loaded = loadedOf(w);
  if (!removable && loaded < 1) ctx.fail('{weapon} is already empty', { weapon: biName(w) });
  const gear: Loose[] = (Array.isArray(a.gear) ? a.gear : []).filter(isObj);
  const kind: AmmoKind | null = w.ammoKind || defaultAmmoKind(w);
  const { returned, dropped } = returnRounds(ctx, a, w, gear, kind, loaded);
  let clipId: string | null = null;
  if (removable) {
    let clip = spareClipFor(a, gear, w, false);
    if (clip) clip.qty = qtyOf(clip) + 1;
    else {
      const wn = String(w.nameEn || w.name || '').slice(0, 80);
      clip = { id: ctx.uid('itm'), name: `Spare Clip (${wn})`, nameEn: `Spare Clip (${wn})`, nameFr: `Chargeur supplémentaire (${w.nameFr || w.name})`.slice(0, 120), catalogId: SPARE_CLIP_ID, ...AMMO_CATEGORY, choice: wn, qty: 1, location: ON_BODY };
      a.gear.push(clip as Gear);
    }
    clipId = clip.id;
    w.noClip = true;
  }
  w.ammoLoaded = 0;
  const params = { name: a.name, weapon: biName(w), n: returned, ammo: biAmmo(kind), action: { t: eject ? tk('Free Action') : tk('Simple Action') } };
  const key = removable
    ? (returned ? tk('{name} unloads {weapon}: clip out, {n} round(s) back to {ammo} — {action}') : tk('{name} unloads {weapon}: empty clip out — {action}'))
    : tk('{name} unloads {weapon}: {n} round(s) back to {ammo} — {action}');
  ctx.log({ kind: 'combat', userId: ctx.user.id, author: a.name, i18n: { key, params }, gmOnly: a.type === 'npc' ? true : undefined });
  recordAction(ctx, { actorId: a.id }, { type: eject ? 'free' : 'simple', label: { t: tk('Unload — {weapon}'), params: { weapon: biName(w) } }, auto: true });
  return { ammoLoaded: 0, max: Number(w.ammoMax) || 0, noClip: !!w.noClip, returned, dropped, clipId, action: eject ? 'free' : 'simple' };
}

/**
 * Load an unloaded weapon (SR5 p. 163 « insert clip », a Simple Action): one spare clip for it is used up, filled with the
 * chosen ammunition (sourceItemId, else the loaded kind first, then the closest box) — up to the capacity or what the box
 * holds. A weapon that still has its clip is reloaded instead (weapon/reload). GM « free »: no clip or rounds taken.
 */
function loadWeapon(ctx: ActionContext, a: Actor, w: Loose, { sourceItemId, free }: { sourceItemId?: unknown; free?: unknown } = {}): ReloadResult {
  if (!usesAmmo(w)) ctx.fail('This weapon cannot be reloaded');
  if (!w.noClip) return reloadWeapon(ctx, a, w, { sourceItemId, free });
  requireReach(ctx, a, w);
  const max = Number(w.ammoMax) || 0;
  const gear: Loose[] = (Array.isArray(a.gear) ? a.gear : []).filter(isObj);
  const gmFree = ctx.isGM && !!free;
  const clip = spareClipFor(a, gear, w);
  if (!clip && !gmFree) ctx.fail('No spare clip for {weapon} within reach', { weapon: biName(w) });
  let source: Loose | null = null;
  if (sourceItemId) {
    source = gear.find((g) => g.id === String(sourceItemId)) || null;
    if (!source) ctx.fail('Item not found');
    if (!ammoFits(source, w)) ctx.fail('Ammunition not compatible with {weapon}', { weapon: biName(w) });
    if (!qtyOf(source)) ctx.fail('{item} is empty', { item: biName(source) });
    if (reachOf(a, source.location) >= 2 && !ctx.isGM) ctx.fail('{item} is out of reach ({place})', { item: biName(source), place: placeName(a, source.location) });
  } else if (!gmFree) {
    const same = (g: Loose) => (w.ammoKind && sameAmmoKind(ammoKindOf(g), w.ammoKind) ? 0 : 1);
    source = gear.filter((g) => reachOf(a, g.location) < 2 && qtyOf(g) > 0 && ammoFits(g, w))
      .sort((x, y) => same(x) - same(y) || reachOf(a, x.location) - reachOf(a, y.location) || qtyOf(y) - qtyOf(x))[0] || null;
    if (!source) ctx.fail('No compatible ammunition in {name}’s inventory', { name: a.name });
  }
  const n = source ? Math.min(max, qtyOf(source)) : max;
  if (source) source.qty = qtyOf(source) - n;
  if (clip && !gmFree) clip.qty = qtyOf(clip) - 1;
  const kind = source ? ammoKindOf(source) : w.ammoKind || defaultAmmoKind(w);
  w.ammoLoaded = n;
  w.ammoKind = kind;
  delete w.noClip;
  const params = { name: a.name, weapon: biName(w), loaded: n, max, ammo: biAmmo(kind), action: { t: tk('Simple Action') } };
  ctx.log({ kind: 'combat', userId: ctx.user.id, author: a.name, i18n: { key: tk('{name} loads a clip into {weapon}: {loaded}/{max} ({ammo}) — {action}'), params }, gmOnly: a.type === 'npc' ? true : undefined });
  recordAction(ctx, { actorId: a.id }, { type: 'simple', label: { t: tk('Load — {weapon}'), params: { weapon: biName(w) } }, auto: true });
  return { loaded: n, ammoLoaded: n, max, action: 'simple', swap: true, sourceId: source?.id || null, clipId: clip?.id || null, returned: 0, dropped: 0 };
}

/**
 * One reload action (SR5 p. 163; how many rounds and which action: reloadPlan in client/modules/sheet/inventory.ts, with the
 * table's house rules). Rounds come from compatible ammunition in the inventory (qty = rounds; carried first, then bags; never
 * from a vehicle / safehouse), the ammo box's qty goes down. A spare clip of the weapon = clip change (clips are kept); loose
 * rounds = one action's worth, `more` when the weapon is still not full. Other ammunition than the loaded one: the rounds still
 * in the weapon go back to a matching box (or are dropped, noted). GM `free`: fill up without using the inventory.
 */
function reloadWeapon(ctx: ActionContext, a: Actor, w: Loose, { sourceItemId, free }: { sourceItemId?: unknown; free?: unknown } = {}): ReloadResult {
  if (!usesAmmo(w)) ctx.fail('This weapon cannot be reloaded');
  // No clip in the weapon (unloaded): reloading loads one (weapon/load).
  if (w.noClip) return loadWeapon(ctx, a, w, { sourceItemId, free });
  requireReach(ctx, a, w);
  const max = Number(w.ammoMax) || 0;
  const loaded = loadedOf(w);
  const gear: Loose[] = (Array.isArray(a.gear) ? a.gear : []).filter(isObj);
  const usable = (g: Loose) => reachOf(a, g.location) < 2 && qtyOf(g) > 0;
  let source: Loose | null = null;
  if (sourceItemId) {
    source = gear.find((g) => g.id === String(sourceItemId)) || null;
    if (!source) ctx.fail('Item not found');
    if (!ammoFits(source, w)) ctx.fail('Ammunition not compatible with {weapon}', { weapon: biName(w) });
    if (!qtyOf(source)) ctx.fail('{item} is empty', { item: biName(source) });
    if (reachOf(a, source.location) >= 2 && !ctx.isGM) ctx.fail('{item} is out of reach ({place})', { item: biName(source), place: placeName(a, source.location) });
  } else if (!(ctx.isGM && free)) {
    const cands = gear.filter((g) => usable(g) && ammoFits(g, w));
    const same = (g: Loose) => (w.ammoKind && sameAmmoKind(ammoKindOf(g), w.ammoKind) ? 0 : 1);
    cands.sort((x, y) => same(x) - same(y) || reachOf(a, x.location) - reachOf(a, y.location) || qtyOf(y) - qtyOf(x));
    source = cands[0] || null;
    if (!source) ctx.fail('No compatible ammunition in {name}’s inventory', { name: a.name });
    // Rounds still loaded: an automatic pick never swaps them for another ammunition (that is chosen explicitly: sourceItemId).
    if (loaded > 0 && w.ammoKind && same(source)) ctx.fail('No more {ammo} within reach: choose other ammunition', { ammo: biAmmo(w.ammoKind) });
  }
  const newKind = source ? ammoKindOf(source) : w.ammoKind || null;
  let base = loaded;
  let returned = 0;
  let dropped = 0;
  if (source && loaded > 0 && w.ammoKind && !sameAmmoKind(w.ammoKind, newKind)) {
    // Other ammunition: the rounds (or the clip) taken out go back to a box of their kind.
    ({ returned, dropped } = returnRounds(ctx, a, w, gear, w.ammoKind, loaded, source));
    base = 0;
  }
  if (base >= max) ctx.fail('{weapon} is already loaded', { weapon: biName(w) });
  const clip = gear.find((g) => reachOf(a, g.location) < 2 && qtyOf(g) > 0 && clipFits(g, w, 'clip'));
  const loader = w.ammoType === 'cy' ? gear.find((g) => reachOf(a, g.location) < 2 && qtyOf(g) > 0 && clipFits(g, w, 'loader')) : null;
  const plan = reloadPlan(w, { agi: attr(a, 'AGI'), clip: !!clip, loader: !!loader, houseRules: ctx.state.houseRules });
  const avail = source ? qtyOf(source) : Infinity;
  const n = Math.min(max - base, plan.perAction, avail);
  if (source) source.qty = avail - n;
  w.ammoLoaded = base + n;
  if (newKind) w.ammoKind = newKind;
  const params = { name: a.name, weapon: biName(w), n, loaded: w.ammoLoaded, max, ammo: biAmmo(newKind), action: { t: plan.action === 'simple' ? tk('Simple Action') : tk('Complex Action') } };
  // Stopped by the action (not by the ammunition left): filling up takes another action.
  const more = !plan.swap && w.ammoLoaded < max && n === plan.perAction && avail > n;
  const key = plan.swap
    ? tk('{name} changes the clip of {weapon}: {loaded}/{max} ({ammo}) — {action}')
    : more
    ? tk('{name} reloads {weapon}: +{n} → {loaded}/{max} ({ammo}) — {action}; another one to fill it')
    : tk('{name} reloads {weapon}: +{n} → {loaded}/{max} ({ammo}) — {action}');
  ctx.log({ kind: 'combat', userId: ctx.user.id, author: a.name, i18n: { key, params }, gmOnly: a.type === 'npc' ? true : undefined });
  recordAction(ctx, { actorId: a.id }, { type: plan.action === 'simple' ? 'simple' : 'complex', label: { t: tk('Reload — {weapon}'), params: { weapon: biName(w) } }, auto: true });
  return { loaded: n, ammoLoaded: w.ammoLoaded, max, action: plan.action, swap: plan.swap, sourceId: source?.id || null, clipId: plan.swap ? (clip || loader)?.id || null : null, returned, dropped, ...(more ? { more } : {}) };
}

// Chummer5 import/export lives in server/modules/85-chummer.js (+ server/lib/chummer/).

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------
/** What a damage hook gets: the tracks before and after, and why the boxes came (`cause`: bleeding out or a treatment's glitch, 34-heal). */
export type DamageEvent = { n: number; type: DamageType; before: Actor['condition']; cause?: DamageCause };
/** Why boxes came outside an attack: a bleeding box, or a critical glitch of a treatment (34-heal: same wound set). */
export type DamageCause = 'bleed' | 'treatment';
/** Called after applyDamage filled boxes (34-heal: a new wound set after a treatment, more overflow ends stabilization). */
export const damageHooks: Array<(ctx: ActionContext, a: Actor, e: DamageEvent) => void> = [];

/** Fill n boxes of damage (stun overflow rolls into physical, physical into overflow), log it. Callers check ownership. */
export function applyDamage(ctx: ActionContext, a: Actor, n: number, type: DamageType | string, opts: { cause?: DamageCause } = {}): { condition: Actor['condition']; status: HealthStatus } {
  const d = deriveFull(a);
  const c = a.condition;
  const wasStatus = statusOf(a);
  const wasOverflow = Number(c.overflow) || 0;
  const before = { ...c };
  let toPhysical = 0;
  if (type === 'S') {
    c.stun += n;
    if (c.stun > d.stunMonitor) {
      toPhysical = c.stun - d.stunMonitor;
      c.stun = d.stunMonitor;
    }
  } else toPhysical = n;
  if (toPhysical) {
    c.physical += toPhysical;
    if (c.physical > d.physicalMonitor) {
      c.overflow += c.physical - d.physicalMonitor;
      c.physical = d.physicalMonitor;
    }
  }
  c.overflow = Math.min(c.overflow, d.overflowMax + 1);
  const status = syncHealth(ctx.state, a, wasStatus, { ctx, wasOverflow });
  // Translatable log line (status values are stored French words, translated as nested keys).
  let i18n: I18nEntry;
  if (a.type === 'npc') {
    const damage = { t: type === 'S' ? tk('{n} box(es) of Stun damage') : tk('{n} box(es) of Physical damage'), params: { n } };
    i18n = status !== wasStatus
      ? { key: tk('{name} takes {damage} — {status}.'), params: { name: a.name, damage, status: { t: status } } }
      : { key: tk('{name} takes {damage}.'), params: { name: a.name, damage } };
  } else {
    const damage = type === 'S'
      ? { t: n > 1 ? tk('{n} Stun damage') : tk('one::{n} Stun damage'), params: { n } }
      : { t: n > 1 ? tk('{n} Physical damage') : tk('one::{n} Physical damage'), params: { n } };
    const trackParams = { p: c.physical, pm: d.physicalMonitor, s: c.stun, sm: d.stunMonitor, o: c.overflow, om: d.overflowMax };
    const track = { t: c.overflow ? tk('P {p}/{pm} · S {s}/{sm} · overflow {o}/{om}') : tk('P {p}/{pm} · S {s}/{sm}'), params: trackParams };
    i18n = status !== wasStatus && STATUS_UPPER[status]
      ? { key: tk('{name} takes {damage} ({track}) — {status}'), params: { name: a.name, damage, track, status: { t: STATUS_UPPER[status] } } }
      : { key: tk('{name} takes {damage} ({track})'), params: { name: a.name, damage, track } };
  }
  ctx.log({ kind: 'combat', userId: ctx.user.id, author: a.name, i18n, gmOnly: a.type === 'npc' && !!a.hidden ? true : undefined });
  if (status === 'mort' && wasStatus !== 'mort') sfx(ctx, 'death');
  if (n > 0) {
    for (const fn of damageHooks) {
      try {
        fn(ctx, a, { n, type: type === 'S' ? 'S' : 'P', before, ...(opts.cause ? { cause: opts.cause } : {}) });
      } catch (err) {
        console.error('[characters] damage hook:', (err as Error).message);
      }
    }
  }
  return { condition: { ...c }, status };
}

/**
 * Heal n boxes (callers check ownership and the rules): Stun, or Physical with the overflow first (SR5 p. 207). Then the health
 * markers, the `heal` sound and a log line (`source`: what healed, e.g. « First Aid »; `silent`: no log line, the caller logs the result). The treatment record goes once every track
 * is back at 0. Returns the boxes actually healed.
 */
export function healDamage(ctx: ActionContext, a: Actor, n: number, type: 'P' | 'S', { source, silent }: { source?: I18nParamValue; silent?: boolean } = {}): { condition: Actor['condition']; status: HealthStatus; healed: number } {
  const c = a.condition;
  const wasStatus = statusOf(a);
  let healed = 0;
  const k = Math.max(0, Math.round(n) || 0);
  if (type === 'S') {
    healed = Math.min(c.stun, k);
    c.stun -= healed;
  } else {
    const fromOverflow = Math.min(c.overflow, k);
    c.overflow -= fromOverflow;
    const fromPhysical = Math.min(c.physical, k - fromOverflow);
    c.physical -= fromPhysical;
    healed = fromOverflow + fromPhysical;
  }
  if (!c.physical && !c.stun && !c.overflow) delete a.treatment;
  const status = syncHealth(ctx.state, a, wasStatus);
  if (healed) sfx(ctx, 'heal', a.type === 'npc' ? 'gm' : 'all');
  if (!silent) {
    const boxes = { t: type === 'S' ? tk('{n} box(es) of Stun damage') : tk('{n} box(es) of Physical damage'), params: { n: healed } };
    const params: I18nParams = { name: a.name, boxes, ...(source ? { source } : {}) };
    ctx.log({ kind: 'combat', userId: ctx.user.id, author: a.name, i18n: { key: source ? tk('{name} heals {boxes} ({source})') : tk('{name} heals {boxes}'), params }, gmOnly: a.type === 'npc' && !!a.hidden ? true : undefined });
  }
  return { condition: { ...c }, status, healed };
}

/** 'dice/roll' payload (see ARCHITECTURE.md); every field is checked by performRoll. */
export type RollPayload = {
  actorId?: ActorId | null;
  secret?: boolean;
  label?: string;
  weaponId?: string | null;
  fireMode?: string | null;
  ammoOverride?: boolean;
  /** Bipod / tripod (shared/recoil.ts): true deploys it before firing (its action counted in combat), false folds it. */
  deploy?: boolean;
  /** Take Aim (SR5 p. 166): how many of the entry's aim bonuses go to the Accuracy (the rest: dice). */
  aimAccuracy?: number;
  skillId?: string | null;
  attr?: string | null;
  attr2?: string | null;
  test?: string | null;
  useSpec?: boolean;
  conditions?: unknown;
  ignore?: unknown;
  /** Extra named lines [{ label, value }] (players: only the sheet's own, recomputed). */
  bonus?: unknown;
  modifier?: unknown;
  applyWounds?: boolean | null;
  explode?: boolean;
  matrixLimit?: string;
  /** Device of a matrixLimit roll: 'main' (sheet's Matrix device, default) or the id of another commlink / deck of the gear (#175). */
  matrixDevice?: string;
  /** number → that limit; null / 0 / '' → no limit; absent → computed. */
  limit?: unknown;
  pool?: unknown;
};
/** A trusted named pool line (attack actions, range, defense options). */
export type RollBonusLine = { label?: string; value?: number };
/** performRoll's server-only options (never from a client). `armorUsed` is written back (soak). */
export type RollInternal = {
  bonus?: RollBonusLine[];
  rounds?: number;
  ap?: number;
  logExtra?: Partial<RollRecord>;
  armorUsed?: number;
  /** Dice source (loaded dice from a test hook); Math.random when absent. */
  rng?: () => number;
  /**
   * A pool that is not the actor's (a drone's Pilot + autosoft, 34-vehicles): replaces the skill / attribute pool, and the
   * actor's modifiers and wound modifier do not apply. The weapon (ammunition, Accuracy) still does.
   */
  basePool?: { pool: number; parts: string[] };
  /** Computed limit changes (vehicles): replace it, add to it (control rig), cap it (Data Processing); `label` = the limit's key. */
  limitAdjust?: { replace?: number | null; add?: number; max?: number | null; label?: string; breakdown?: string };
  /** Log author instead of the actor's name (« Drone (Jane) »). */
  author?: string;
  /** The skill test's limit instead of the skill's default one (Perception + CHA [Social], 37-social). */
  limitName?: 'physical' | 'mental' | 'social' | 'astral';
  /** Named lines added to the computed limit (a crowd backing its leader, 37-social); nothing when the test has no limit. */
  limitBonus?: RollBonusLine[];
  /** A mounted weapon's recoil compensation base instead of 1 + STR/3: the vehicle's Body (SR5 p. 176, 33-attacks gunneryOptions). */
  recoilMount?: { label: string; value: number };
  /** Recoil compensation on top of the weapon's and the shooter's (a vehicle's gun port, 33-attacks). */
  recoilExtra?: { label: string; value: number };
  /** The tracker entry for the recoil count and Take Aim: a drone firing by itself uses its own (33-attacks gunneryOptions). */
  recoilEntryId?: string;
  /**
   * Multiple Attacks (SR5 p. 196): this roll is attack `index` (0-based) of `of`; the pool, every modifier and Edge counted, is
   * split as evenly as possible (shared/combat.ts splitPool). The Edge point is spent once, by the first attack.
   */
  split?: { of: number; index: number };
  /** Soak with Body alone: armor does not count (an ammo shot's « resisted with Body », Run & Gun p. 116-118). */
  noArmor?: boolean;
  /** The defense test of an attack (33-attacks): running is one of its situations, not a modifier. */
  attackDefense?: boolean;
  /** A resisted test (defense, soak): a pool of 0 is rolled as no dice = 0 hits, so the attack goes on, instead of failing the action. */
  zeroOk?: boolean;
  /** Soak: armor added to the worn armor before AP (a passenger's vehicle chassis, SR5 p. 205). */
  extraArmor?: { value: number; label: string };
};
/** Called after a Second Chance rerolled a logged roll (37-social: a social test's net hits follow its rolls). */
export const secondChanceHooks: Array<(ctx: ActionContext, entry: LogEntry, was: number) => void> = [];
/** Called before the Edge point of a Second Chance is spent: refuse with ctx.fail when the reroll could no longer count. */
export const secondChanceChecks: Array<(ctx: ActionContext, entry: LogEntry) => void> = [];
/** Test hook (33-attacks, SR_ATTACK_TEST=1): the dice of the next Second Chance. */
export const secondChanceDice: { next?: () => (() => number) | undefined } = {};
/** performRoll result: the stored roll plus its log entry. */
export type PerformedRoll = RollRecord & { logId: string; entry: LogEntry };

/**
 * A dice roll with every modifier computed here (dice/roll, attacks module). `internal` never comes from a client:
 * { bonus: [{ label, value }] trusted named lines (attack actions, range, defense options), rounds (fire fewer rounds: Double Tap…),
 *   ap (soak: the attack's AP modifies the armor), logExtra (fields merged into the log entry's roll) }.
 */
export function performRoll(ctx: ActionContext, p: RollPayload | null | undefined, internal: RollInternal = {}): PerformedRoll {
  const payload: RollPayload = p || {};
  let actor: Actor | null = null;
  if (payload.actorId) {
    actor = getActor(ctx, payload.actorId);
    if (!ctx.owns(payload.actorId)) ctx.fail('You can only roll for your own character');
  }
  if (payload.secret && !ctx.isGM) ctx.fail('Only the GM can make a secret roll');
  const parts: string[] = [];
  let pool = 0;
  let softUsed = false; // a skillsoft replaced the skill (no Edge)
  let activeSoft = false; // … an activesoft, through the skillwires (their wireless +1 limit)
  let label = str(payload.label, 120).trim();
  let defaultLimit: string | null = null;
  let defaultLabelI18n: I18nEntry | null = null;
  // Weapon attack: skill and limit (Accuracy + accessories) come from the weapon, its accessories add their dice.
  let weapon: Weapon | null = null;
  if (payload.weaponId) {
    if (!actor) ctx.fail('Choose a character for this roll');
    weapon = findWeapon(actor, payload.weaponId); // a strike (rifle butt…) too, shared/strikes.ts
    if (!weapon) ctx.fail('Weapon not found');
  }
  // A ranged attack fires rounds of the chosen fire mode (or throws a grenade): checked now, used after the checks below.
  const shot = weapon ? planShot(ctx, actor!, weapon, { fireMode: payload.fireMode, ammoOverride: payload.ammoOverride, rounds: internal.rounds }) : null;
  // A weapon attack uses the weapon's skill (only the GM may roll it with another one).
  const asked = payload.skillId ? String(payload.skillId).slice(0, 80) : null;
  // A vehicle-mounted weapon is fired with Gunnery (SR5 p. 183).
  const skillId = weapon ? (ctx.isGM && asked) || (weapon.vehicleId ? 'gunnery' : weapon.skill) || 'exotic_weapon' : asked;
  const A1 = payload.attr && listed(ATTRS, payload.attr) ? (payload.attr as AttrKey) : null;
  const A2 = payload.attr2 && listed(ATTRS, payload.attr2) ? (payload.attr2 as AttrKey) : null;
  // An attribute test's own modifiers (soak: + armor, composure, judge intentions…) only for an attribute-only roll on that
  // test's attributes (shared/modifiers.js TEST_ATTRS) — any other claim is ignored.
  const test = checkedTest(payload.test, { skillId, weaponId: weapon?.id, attr: A1, attr2: A2 });
  if ((skillId || A1) && !actor && !internal.basePool) ctx.fail('Choose a character for this roll');
  const base = internal.basePool;
  if (base) {
    pool = clampInt(base.pool, 0, 100);
    parts.push(...base.parts.slice(0, 6).map((x) => str(x, 40)));
  } else if (skillId && actor) {
    const sk = actor.skills.find((s) => s.id === skillId || s.name === skillId);
    // Knowledge / language skill, or a knowsoft / linguasoft on its own (« soft:<gear id> »), the soft's rating when higher.
    const kr = !sk ? knowledgeRoll(actor, skillId) : null;
    if (kr) {
      if (kr.softGearId && !kr.soft) ctx.fail('{item} is not running in a skilljack', { item: biName(actor.gear.find((g) => g.id === kr.softGearId)!) });
      const { name, viaSoft } = kr;
      const lang = kr.type === 'language';
      const at: AttrKey = A1 || (kr.type === 'academic' || kr.type === 'professional' ? 'LOG' : 'INT');
      const r = kr.rating;
      const spec = payload.useSpec && kr.spec.trim() ? 2 : 0;
      pool = r + attr(actor, at) + spec;
      parts.push(viaSoft ? `${name} ${r} (${lang ? 'Linguasoft' : 'Knowsoft'})` : `${name} ${r}`, `${at} ${attr(actor, at)}`);
      if (spec) parts.push('spec. +2');
      if (viaSoft) softUsed = true;
      if (!label) label = name;
      defaultLimit = 'mental';
    } else {
      const def = (SKILL_BY_ID as Record<string, Loose | undefined>)[skillId];
      // An implant weapon in a cyberlimb attacks with the limb's Agility / Strength (SR5 p. 456, shared/cyberlimbs.ts).
      const roller = weapon ? attackerFor(actor, weapon) : actor;
      const limb = roller !== actor ? weaponLimb(actor, weapon) : null;
      const res = skillPool(roller, skillId, { useSpec: !!payload.useSpec, attrOverride: A1 || undefined } as { useSpec: boolean });
      if (res.impossible) ctx.fail('{skill} cannot be used untrained', { skill: def ? { t: skillKey(skillId) } : sk?.name || skillId });
      const at: AttrKey = A1 || sk?.attr || def?.attr || 'AGI';
      pool = res.pool;
      const atPart = `${at} ${attr(roller, at)}${limb && (at === 'AGI' || at === 'STR') ? ` (${limb.limb.name})` : ''}`;
      // SR5 skills in English (dictionary keys: each viewer reads their language), custom skills as named.
      if (res.soft) {
        // Activesoft above the skill (SR5 p. 442): its rating, no specialization, no Edge.
        parts.push(`${def ? skillEn(skillId) : sk?.name || skillId} ${res.soft.rating} (Activesoft)`, atPart);
        softUsed = true;
        activeSoft = true;
      } else if (res.defaulting) parts.push(atPart, 'defaulting −1');
      else {
        parts.push(`${def ? skillEn(skillId) : sk?.name || skillId} ${sk!.rating}`, atPart);
        if (payload.useSpec && sk!.spec) parts.push('spec. +2');
      }
      if (!label) {
        label = def ? skillEn(skillId) : sk?.name || skillId;
        if (def) defaultLabelI18n = { key: skillKey(skillId) };
      }
      defaultLimit = internal.limitName || skillDefaultLimit(def, at);
    }
  } else if (A1 && actor) {
    pool = attr(actor, A1);
    parts.push(`${A1} ${pool}`);
    if (A2) {
      pool += attr(actor, A2);
      parts.push(`${A2} ${attr(actor, A2)}`);
    }
    if (!label) label = A2 ? `${ATTR_LABELS[A1]} + ${ATTR_LABELS[A2]}` : ATTR_LABELS[A1];
  } else {
    pool = clampInt(payload.pool, 0, 100);
    parts.push(`${pool} dice`);
  }
  // Modifiers of the actor's gear, qualities, powers, implants (shared/modifiers.js) — computed here, never taken from the
  // client: the client only says which situational switches are on (`conditions`, checked against the actor's modifiers)
  // and which bonuses to leave out (`ignore`: players may only drop bonuses, the GM any modifier).
  // (An attack's defense test counts « Defender running » among its situations: not twice.)
  const mods = (actor && !base ? actorModifiers(actor, { weaponId: weapon?.id, state: ctx.state }) : []).filter((m) => !internal.attackDefense || m.id !== RUNNING_DEFENSE_ID);
  let conditions = cleanConditions(mods, payload.conditions);
  // A skill used through the skillwires: their « skillwires » switch (wireless +1 limit, SR5 p. 455) is on by itself.
  if (activeSoft && !conditions.includes('skillwires')) conditions.push(...cleanConditions(mods, ['skillwires']));
  const rctx: Loose = actor ? rollContext(actor, { skillId, attr: A1, attr2: A2, test, weaponId: weapon?.id }) : {};
  // Matrix situation (« en RV chaude », « dans un hôte ») and the wireless bonuses come from the connection ladder (Off → On
  // → AR → VR; shared/matrix.ts connectionOf), not from a switch: wireless bonuses on in AR and VR only. NPCs: AR unless
  // their PAN is offline. The GM rolling a character with no persona and no device keeps the switches.
  const persona = actor ? ctx.state.matrix?.personas?.[actor.id] : null;
  const withDevice = !!actor && !!(actor.matrix || panMaster(actor) || panDevices(actor).length);
  let wirelessLive = true; // wireless bonuses of gear actions (bipod deployed as a Free Action): the ladder, else on
  if (actor && (actor.type === 'npc' || persona || withDevice || !ctx.isGM)) {
    const conn = matrixConnection(actor, persona, withDevice);
    wirelessLive = wirelessOn(conn);
    rctx.mode = conn === 'off' ? 'offline' : conn;
    conditions = conditions.filter((k) => k !== 'in-host' && k !== 'hot-sim' && k !== 'wireless');
    if (conn !== 'off' && persona?.hostId) conditions.push(...cleanConditions(mods, ['in-host']));
    if (wirelessOn(conn)) conditions.push(...cleanConditions(mods, ['wireless']));
  }
  const modOpts = { conditions, ignore: Array.isArray(payload.ignore) ? payload.ignore.slice(0, 60).map((x: unknown) => String(x).slice(0, 200)) : [], isGM: ctx.isGM };
  const modLines: RollModLine[] = [];
  const pushLine = (l: Loose, kind: 'pool' | 'limit') => modLines.push({
    id: l.mod.id, kind, type: l.mod.type, name: l.mod.source.name, ...(l.mod.source.nameFr ? { nameFr: l.mod.source.nameFr } : {}),
    value: l.value, state: l.state, ...(l.mod.condition ? { condition: l.mod.condition } : {}), ...(l.mod.wireless ? { wireless: true } : {}),
    ...(l.mod.source.book ? { book: l.mod.source.book, page: l.mod.source.page } : {}),
  });
  if (actor && test === 'soak' && internal.noArmor) {
    parts.push('no armor');
    internal.armorUsed = 0;
  } else if (actor && test === 'soak') {
    // Soak: Body + armor (worn armor, its mods, implants / qualities armor) — never the client's figure.
    const full = derivedWithModifiers(actor, mods);
    const ap = Math.round(Number(internal.ap) || 0);
    const extra = Math.max(0, Math.round(Number(internal.extraArmor?.value) || 0));
    const armor = Math.max(0, full.armor + extra + ap);
    pool += armor;
    parts.push(`armor ${full.armor}`, ...(extra ? [`${internal.extraArmor!.label} ${extra}`] : []), ...(ap ? [`AP ${ap > 0 ? '+' : '−'}${Math.abs(ap)}`] : []));
    internal.armorUsed = armor;
  }
  if (actor) {
    const pm = poolModifiers(mods, rctx, modOpts);
    for (const l of pm.lines) {
      pushLine(l, 'pool');
      if (l.state !== 'applied') continue;
      const v = l.value ?? 0;
      pool += v;
      parts.push(`${l.mod.source.name} ${v >= 0 ? '+' : '−'}${Math.abs(v)}`);
    }
  }
  // Extra named lines: the GM's are kept as typed; a player's are only the sheet's own (total defense « WIL », Matrix defense /
  // biofeedback « Firewall »), recomputed from the actor — anything else a player adds is counted under « mod. ».
  for (const b of Array.isArray(internal.bonus) ? internal.bonus : []) {
    const v = clampInt(b?.value, -50, 50);
    if (!v) continue;
    pool += v;
    parts.push(`${str(b.label, 40) || 'bonus'} ${v > 0 ? '+' : '−'}${Math.abs(v)}`);
  }
  let extraMod = 0;
  const named = new Set();
  for (const b of Array.isArray(payload.bonus) ? payload.bonus.slice(0, 6) : []) {
    const label = str(b?.label, 30).trim();
    let v = clampInt(b?.value, -50, 50);
    if (!ctx.isGM) {
      const known = actor && !named.has(label) ? playerBonus(actor, label, { skillId, test, A1, A2 }) : null;
      if (known === null) {
        extraMod += v;
        continue;
      }
      named.add(label);
      v = known;
    }
    if (!v) continue;
    pool += v;
    parts.push(`${label || 'bonus'} ${v > 0 ? '+' : '−'}${Math.abs(v)}`);
  }
  const mod = clampInt(clampInt(payload.modifier, -50, 50) + extraMod, -50, 50);
  if (mod) {
    pool += mod;
    parts.push(`mod. ${mod > 0 ? '+' : '−'}${Math.abs(mod)}`);
  }
  // Wound modifier: SR5 applies it to every test of the actor's skills / attributes but damage resistance (soak, drain,
  // biofeedback, toxins). Players cannot leave it out; the GM may (applyWounds: false) or force it (true).
  const statRoll = !!(skillId || A1) && !base;
  const gmWounds = ctx.isGM && payload.applyWounds !== undefined && payload.applyWounds !== null;
  if ((gmWounds ? !!payload.applyWounds : statRoll && woundsApply(test)) && actor) {
    const w = derivedWithModifiers(actor, mods).woundModifier;
    if (w) {
      pool += w;
      parts.push(`wounds −${Math.abs(w)}`);
    }
  }
  // Recoil (SR5 p. 175, shared/recoil.ts): a firearm attack. The bipod / tripod deployed first when asked (kept until the token
  // moves; in combat its action is counted: bipod Simple, Free with wireless on; tripod Free). The rounds of this attack (all of
  // Multiple Attacks) + the progressive count of the tracker entry against the recoil compensation; SS never accumulates.
  let recoil: { comp: number; fired: number; penalty: number; parts: Array<[string, number]> } | null = null;
  let recoilAfter: number | null = null;
  let deployedNow: 'bipod' | 'tripod' | null = null;
  // The tracker entry whose count this attack uses: the actor's, or the drone's own when it fires by itself (33-attacks).
  const trackEntry = () => (internal.recoilEntryId ? ctx.state.combat?.entries.find((e) => e.id === internal.recoilEntryId && !e.out) || null : actor ? recoilEntry(ctx, actor.id) : null);
  if (actor && weapon && shot?.kind === 'ammo' && shot.rounds > 0 && !weapon.id.endsWith(STRIKE_SUFFIX) && !ignoresRecoil(shot.mode)) {
    const dep = deployableOf(weapon);
    const own = (actor.weapons || []).find((x) => x?.id === weapon!.id);
    if (dep && own && payload.deploy !== undefined && payload.deploy !== null && !!payload.deploy !== !!own.deployed) {
      if (payload.deploy) {
        own.deployed = true;
        deployedNow = dep.kind;
        const type = deployAction(dep.kind, wirelessLive && !own.wirelessOff);
        // A Simple Action other than shooting: it also brings the recoil back under control (recordAction).
        recordAction(ctx, { actorId: actor.id }, { type, label: { t: dep.kind === 'tripod' ? tk('Deploy tripod') : tk('Deploy bipod') }, auto: true });
      } else delete own.deployed;
    }
    const entry = trackEntry();
    const count = recoilCount({ before: Number(entry?.recoil) || 0, rounds: shot.rounds, single: shot.mode === 'SS', of: internal.split?.of, index: internal.split?.index });
    const comp = recoilComp(actor, own || weapon, { deployed: !!(own || weapon).deployed, mount: internal.recoilMount || null, extra: internal.recoilExtra || null });
    recoil = { comp: comp.total, fired: count.fired, penalty: recoilPenalty(comp.total, count.fired), parts: comp.parts };
    if (entry) recoilAfter = count.after;
    if (recoil.penalty) {
      pool += recoil.penalty;
      parts.push(`recoil −${Math.abs(recoil.penalty)}`);
    }
  }
  // Take Aim (SR5 p. 166): the Take Aim actions in a row of the tracker entry, at most WIL/2, on the dice (`aimAccuracy` of
  // them on the Accuracy) of a ranged weapon attack (firearm, bow, throwing weapon). Used up by this attack (all of Multiple
  // Attacks share it: before the split).
  let aim: { dice: number; accuracy: number } | null = null;
  const aimEntry = actor && weapon && weapon.kind === 'ranged' && !base ? trackEntry() : null;
  if (aimEntry?.aim) {
    aim = aimBonus(aimEntry.aim, attr(actor, 'WIL'), clampInt(payload.aimAccuracy, 0, 20));
    if (aim.dice) {
      pool += aim.dice;
      parts.push(`Take Aim +${aim.dice}`);
    }
  }
  let explode = !!payload.explode;
  if (explode && softUsed) ctx.fail('No Edge on a test made with a skillsoft (SR5 p. 442)');
  const laterSplit = !!internal.split && internal.split.index > 0; // a later attack of Multiple Attacks: the Edge point is already spent
  if (explode) {
    if (!actor) ctx.fail('Choose a character to use Edge');
    if (actor.edge.current <= 0 && !laterSplit) ctx.fail('{name} has no Edge left', { name: actor.name });
    const e = attr(actor, 'EDG');
    pool += e;
    parts.push(`Edge +${e}`);
  }
  pool = Math.min(100, pool);
  // Multiple Attacks (SR5 p. 196): this attack's share of the whole pool.
  if (internal.split && internal.split.of > 1) {
    const { of, index } = internal.split;
    if (index === 0 && pool < of) ctx.fail('Not enough dice to split between {n} attacks', { n: of });
    const share = Math.max(1, splitPool(pool, of, index));
    if (share < pool) parts.push(`multiple attacks −${pool - share}`);
    pool = share;
  }
  if (pool <= 0) {
    if (!internal.zeroOk) ctx.fail('Dice pool of zero: automatic failure');
    pool = 0;
    explode = false; // still no dice with Edge: the point is not spent
  }
  let limit = null;
  let limitLabel = null;
  let limitBreakdown = null;
  const matrixDevs = actor && MATRIX_LIMITS.includes(payload.matrixLimit as string) && MATRIX_LIMIT_SKILLS.includes(rctx.skillId) ? rollDevices(actor, gearMatrixStats) : [];
  const matrixDev = matrixDevs.find((d) => d.id === payload.matrixDevice) || matrixDevs[0] || null;
  const matrixValue = matrixDev ? matrixDev[payload.matrixLimit as 'attack' | 'sleaze' | 'dataProcessing' | 'firewall'] || 0 : 0;
  if (!explode) {
    // Computed limit: the weapon's Accuracy (+ accessories) or the skill's default limit, with the limit modifiers.
    let auto = null;
    if (weapon) {
      const acc = weaponAccuracy(actor, weapon, mods, rctx, modOpts);
      if (acc.total !== null) {
        auto = Math.max(1, acc.total); // a limit lowered to 0 stays a limit (never « none »)
        limitLabel = 'accuracy';
        for (const l of acc.lines) pushLine(l, 'limit');
        if (acc.parts.length > 1) limitBreakdown = acc.parts.map(([n, v], i) => (i ? `${n} ${v >= 0 ? '+' : '−'}${Math.abs(v)}` : `${n} ${v}`)).join(' + ');
      }
    } else if (matrixDev && matrixValue > 0) {
      // Matrix test from the sheet (Matrix skills only): the device attribute is the limit (no physical / mental / social modifier).
      // The device: the sheet's Matrix device, or another commlink / deck of the gear chosen in the dialog (#175). A device
      // without that attribute (a commlink's Attack / Sleaze) leaves the skill's own limit.
      auto = matrixValue;
      limitLabel = MATRIX_LIMIT_LABEL[payload.matrixLimit as string];
      if (!matrixDev.main) limitBreakdown = `${limitLabel} (${matrixDev.name}) ${matrixValue}`;
    } else if (defaultLimit && actor) {
      const lim = limitFor(actor, defaultLimit, mods, rctx, modOpts);
      if (lim.total !== null) {
        auto = Math.max(1, lim.total); // a limit lowered to 0 stays a limit (never « none »)
        limitLabel = LIMIT_LABEL[defaultLimit];
        for (const l of lim.lines) pushLine(l, 'limit');
        const applied = lim.lines.filter((l: Loose) => l.state === 'applied');
        if (applied.length) limitBreakdown = [`${LIMIT_LABEL[defaultLimit]} ${lim.base}`, ...applied.map((l: Loose) => `${l.mod.source.name} ${l.value >= 0 ? '+' : '−'}${Math.abs(l.value)}`)].join(' + ');
      }
    }
    if (auto !== null && weapon && aim?.accuracy) {
      limitBreakdown = `${limitBreakdown || `Accuracy ${auto}`} + Take Aim +${aim.accuracy}`;
      auto += aim.accuracy;
    }
    // Vehicle limits (34-vehicles, trusted): Handling / Speed / Sensor in place of the computed limit, + control rig, max Data Processing.
    const adj = internal.limitAdjust;
    if (adj) {
      if (adj.replace !== undefined && adj.replace !== null) {
        auto = Math.max(1, Math.round(adj.replace));
        limitBreakdown = null;
      }
      if (auto !== null && adj.add) auto += Math.round(adj.add);
      if (auto !== null && adj.max) auto = Math.max(1, Math.min(auto, Math.round(adj.max)));
      if (adj.label) limitLabel = adj.label;
      if (adj.breakdown) limitBreakdown = adj.breakdown;
    }
    // Trusted extra limit lines (37-social: a crowd backing its leader adds its size to the limit, SR5 p. 139).
    const extraLimit = (internal.limitBonus || []).map((b) => ({ label: str(b?.label, 40) || 'bonus', value: clampInt(b?.value, -50, 50) })).filter((b) => b.value);
    if (auto !== null && extraLimit.length) {
      const base = limitBreakdown || `${limitLabel ? LIMIT_LABEL[limitLabel] || limitLabel : 'limit'} ${auto}`;
      auto = Math.max(1, auto + extraLimit.reduce((n, b) => n + b.value, 0));
      limitBreakdown = [base, ...extraLimit.map((b) => `${b.label} ${b.value >= 0 ? '+' : '−'}${Math.abs(b.value)}`)].join(' + ');
    }
    // limit: number → that limit; null/0/'' → explicitly no limit; absent → computed. Players can neither raise nor remove a
    // computed limit (null / 0 / a higher number → the computed one).
    if (payload.limit !== undefined) {
      limit = clampInt(payload.limit, 0, 50) || null;
      if (!ctx.isGM && auto !== null && (limit === null || limit > auto)) limit = auto;
      if (limit !== auto) {
        limitLabel = null;
        limitBreakdown = null;
      }
    } else limit = auto;
  }
  if (explode && !laterSplit) actor!.edge.current -= 1;
  const fire0 = shot ? applyShot(actor!, weapon!, shot) : null;
  const fire = fire0 && recoil ? { ...fire0, recoil, ...(deployedNow ? { deployed: deployedNow } : {}) } : fire0;
  if (aimEntry?.aim && (!internal.split || internal.split.index === internal.split.of - 1)) delete aimEntry.aim;
  if (recoilAfter !== null && actor) {
    const entry = trackEntry();
    if (entry) {
      if (recoilAfter) entry.recoil = recoilAfter;
      else delete entry.recoil;
    }
  }
  const r = rollDice(pool, { limit, explode, rng: internal.rng });
  if (!label) {
    label = `Roll of ${pool} dice`;
    defaultLabelI18n = { key: tk('Roll of {n} dice'), params: { n: pool } };
  }
  // Weapon attack (« Attack — <weapon> », « Attaque — » from older clients): the weapon's name in both languages, each viewer
  // reads their own (sheet/common.tsx rollLabel).
  const labelI18n = weapon && /^(Attack|Attaque) — /.test(label) ? { key: tk('Attack — {weapon}'), params: { weapon: biName(weapon) } } : defaultLabelI18n;
  const roll: RollRecord = {
    ...r, label, ...(labelI18n ? { labelI18n } : {}), explode, edge: explode, actorId: actor?.id || null, breakdown: parts.join(' + '), ...(fire ? { fire } : {}),
    ...(limitLabel ? { limitLabel } : {}), ...(limitBreakdown ? { limitBreakdown } : {}), ...(payload.secret ? { secret: true } : {}),
    ...(modLines.length ? { mods: modLines } : {}), ...(conditions.length ? { conditions } : {}), ...(softUsed ? { soft: true } : {}), ...(internal.logExtra || {}),
  };
  const author = internal.author ? str(internal.author, 80) : actor ? actor.name : ctx.displayName();
  const hidden = !!payload.secret || (actor && actor.type === 'npc' && ctx.isGM && actor.hidden);
  const entry = ctx.log({ kind: 'roll', userId: ctx.user.id, author, text: label, roll, ...(hidden ? { gmOnly: true } : {}) });
  sfx(ctx, 'dice', hidden ? 'gm' : 'all');
  // An affliction that lasts until the next action (Dirty Trick, SR5 p. 195) ends with this action test (not a defense / resistance).
  if (actor && Array.isArray(actor.afflictions) && test !== 'defense' && !RESIST_TESTS.includes(test as string) && (skillId || A1 || test)) {
    actor.afflictions = actor.afflictions.filter((a) => !(a?.nextAction && a.ts < ctx.now));
  }
  return { ...roll, logId: entry.id, entry };
}

// ---------------------------------------------------------------------------
// Action payloads (checked by the handlers)
// ---------------------------------------------------------------------------
type ActorCreatePayload = { type?: string; name?: unknown; [field: string]: unknown };
type ActorPatchPayload = { actorId: ActorId; patch?: unknown };
type ActorDeletePayload = { actorId?: ActorId; actorIds?: unknown };
type ActorDuplicatePayload = { actorId: ActorId; name?: unknown };
type AddItemPayload = { actorId: ActorId; list: string; item?: unknown; adjustEssence?: boolean };
type UpdateItemPayload = { actorId: ActorId; list: string; itemId?: string; index?: number; patch?: unknown };
type SubItemPayload = { actorId: ActorId; list: string; itemId?: string; sub: string; subId?: string; item?: unknown; patch?: unknown };
type RemoveItemPayload = { actorId: ActorId; list: string; itemId?: string; index?: number; adjustEssence?: boolean };
type GiveContactPayload = { actorIds?: unknown; contact?: unknown; loyalty?: unknown };
type AddContainerPayload = { actorId: ActorId; name?: unknown; kind?: string; notes?: unknown };
type ContainerPayload = { actorId: ActorId; containerId?: string; patch?: unknown };
type MovePayload = { actorId: ActorId; list: string; itemId?: string; location?: unknown };
type ConsumePayload = { actorId: ActorId; list: string; itemId?: string; qty?: unknown; all?: boolean };
type FirePayload = { actorId: ActorId; weaponId?: unknown; mode?: unknown; override?: unknown };
type ReloadPayload = { actorId: ActorId; weaponId?: unknown; sourceItemId?: unknown; free?: unknown };
type LoadGasPayload = { actorId: ActorId; weaponId?: unknown; toxinId?: unknown; count?: unknown };
type MagazinePayload = { actorId: ActorId; weaponId?: unknown; slot?: unknown };
type DamagePayload = { actorId: ActorId; amount?: unknown; type?: string };
type AdjustPayload = { actorId?: ActorId; actorIds?: unknown; karma?: unknown; nuyen?: unknown; reason?: unknown; run?: unknown; account?: unknown };
type PrimaryAccountPayload = { actorId?: ActorId; account?: unknown };
type AddRunPayload = { actorIds?: unknown; run?: unknown; historyIds?: unknown };
type UpdateRunPayload = { runId?: unknown; patch?: unknown };
type RemoveRunPayload = { runId?: unknown; actorId?: unknown };
type RunMomentPayload = { actorId?: unknown; runId?: unknown; text?: unknown; remove?: unknown };

/** A validated run description (actor/adjust `run`, actor/addRun). */
interface RunInput { title: string; questId: string; sessionId: string; dateLabel: string; outcome: RunOutcome; moments: string[] }

/** Validate the run fields of a payload. `partial` (actor/updateRun): only the given fields, no moments. */
function cleanRunFields(ctx: ActionContext, raw: unknown, partial = false): Partial<RunInput> {
  if (!isObj(raw)) ctx.fail('Invalid run');
  const r = raw as Loose;
  const out: Partial<RunInput> = {};
  const has = (k: string): boolean => !partial || r[k] !== undefined;
  if (has('title')) {
    out.title = str(r.title, RUN_LIMITS.title).trim();
    if (!out.title) ctx.fail('The run needs a title');
  }
  const campaign = ctx.state.campaign;
  if (has('questId')) {
    out.questId = str(r.questId, 80);
    if (out.questId && !(campaign?.quests || []).some((q) => q.id === out.questId)) ctx.fail('Quest not found');
  }
  if (has('sessionId')) {
    out.sessionId = str(r.sessionId, 80);
    if (out.sessionId && !(campaign?.sessions || []).some((x) => x.id === out.sessionId)) ctx.fail('Session not found');
  }
  if (has('dateLabel')) out.dateLabel = str(r.dateLabel, RUN_LIMITS.dateLabel).trim();
  if (has('outcome')) {
    const o = r.outcome === undefined || r.outcome === null || r.outcome === '' ? 'clean' : r.outcome;
    if (!listed(RUN_OUTCOMES, o)) ctx.fail('Invalid run outcome');
    out.outcome = o as RunOutcome;
  }
  if (!partial) {
    const list = Array.isArray(r.moments) ? r.moments : [];
    out.moments = list.map((m: unknown) => str(m, 1000).trim()).filter(Boolean).slice(0, MAX_RUN_MOMENTS).map((m: string) => m.slice(0, RUN_LIMITS.moment));
  }
  return out;
}

/** Every stamp of a run, across actors. */
function stampsOf(state: TableState, runId: string): Array<{ actor: Actor; stamp: RunStamp }> {
  const out: Array<{ actor: Actor; stamp: RunStamp }> = [];
  for (const a of Object.values(state.actors || {})) {
    for (const st of Array.isArray(a?.runs) ? a.runs : []) if (st.runId === runId) out.push({ actor: a, stamp: st });
  }
  return out;
}

/** Stamp one run on several actors (same runId, teams filled). `linked[actorId]` = history ids for that actor. */
function stampRun(ctx: ActionContext, actors: Actor[], run: RunInput, linked: Record<string, string[]>): string {
  const runId = ctx.uid('run');
  const day = Math.max(0, Math.floor(Number(ctx.state.training?.daysElapsed) || 0));
  const ids = actors.map((a) => a.id);
  for (const a of actors) {
    if (!Array.isArray(a.runs)) a.runs = [];
    const moments: RunMoment[] = run.moments.map((text) => ({ id: ctx.uid('rm'), text, by: ctx.user.id }));
    a.runs.push({
      id: ctx.uid('rs'), runId, title: run.title, questId: run.questId, sessionId: run.sessionId, dateLabel: run.dateLabel,
      day, ts: ctx.now, outcome: run.outcome, team: ids.filter((x) => x !== a.id), historyIds: linked[a.id] || [], moments,
    });
  }
  return runId;
}

/** Hidden NPCs never get stamps. */
const stampable = (a: Actor): boolean => !(a.type === 'npc' && a.hidden);
type EdgeSpendPayload = { actorId: ActorId; reason?: unknown };
type EdgeRefreshPayload = { actorId?: ActorId; all?: boolean };
type SecondChancePayload = { logId?: string };
type SinCheckPayload = { actorId: ActorId; sinId?: unknown; license?: unknown; device?: unknown; secret?: boolean };
type ContactRollPayload = {
  actorId: ActorId; contactId?: unknown; kind?: string; modifier?: unknown; secret?: boolean;
  useSpec?: boolean; explode?: boolean; bribe?: unknown; threshold?: unknown;
};
type SinBurnPayload = { actorId: ActorId; sinId?: unknown; burned?: boolean };

// No @types/express yet (the server-core agent adds it): loose aliases for routes().
type ExpressApp = any;
type Req = any;
type Res = any;

const mod: ServerModule<ExpressApp> = {
  name: 'characters',

  init(state: TableState, { seedDir }: InitOptions) {
    state.actors ||= {};
    const dir = path.join(seedDir, 'actors');
    const seeds = new Map<string, Actor>();
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
        let list: unknown;
        try {
          list = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        } catch (err) {
          console.error(`[characters] seed ${f} invalid:`, (err as Error).message);
          continue;
        }
        // Seed files: actors as stored (foreign JSON).
        for (const a of (Array.isArray(list) ? list : [list]) as Actor[]) {
          if (a && a.id) seeds.set(a.id, a);
          if (a && a.id && !state.actors[a.id]) state.actors[a.id] = deepClone(a);
        }
      }
    }
    for (const [id, a] of Object.entries(state.actors)) {
      if (!a || typeof a !== 'object') {
        delete state.actors[id];
        continue;
      }
      a.id = id;
      // PCs seeded before Foundry inventories were imported: the pack's bags and item locations, once (lib/foundry/containers.ts).
      adoptSeedContainers(a, seeds.get(id));
      normalizeActor(a, uid); // also the inventory migration: containers, locations, ammo, ready weapons (idempotent)
      fillActorRefs(a); // rulebook references of items created before item.source existed (idempotent)
      // Catalog names in both languages, catalogId backfill by exact name (idempotent). A completed weapon `ammo` (Foundry « 14 » →
      // « 14(c) ») is parsed again by the migration, so the second boot finds the same state.
      if (fillItemNames(a)) normalizeActor(a, uid);
      clampSticks(a);
    }
  },

  actions: {
    // { type: 'pc'|'npc', name, ...fields } → id
    'actor/create': {
      role: 'gm',
      handler(ctx: ActionContext, payload: ActorCreatePayload) {
        const { type = 'npc', name, ...rest } = payload || {};
        const { id: _ignore, ...fields } = rest;
        const a = actorFrom(ctx, type, name, fields);
        const id = a.id;
        if (fields.edge === undefined) a.edge.current = a.attributes.EDG;
        addHistory(a, { text: tk('Character created') }, ctx.now);
        ctx.state.actors[id] = a;
        return id;
      },
    },

    // { file: runner file (its `files` already uploaded, their URLs rewritten), userId?, targetId?, asNew? } → { id, spirits }
    // targetId: the runner with the file's runnerId on this table, updated from the file (runnerUpdate). Else a new runner
    // (asNew, or the runnerId already used here: a copy with a new runnerId), its bound spirits re-linked, given to userId.
    'actor/import': {
      role: 'gm',
      handler(ctx: ActionContext, { file, userId, targetId, asNew }: { file?: unknown; userId?: unknown; targetId?: unknown; asNew?: unknown }) {
        const f = runnerFileOf(ctx, file);
        if (targetId) {
          const target = getActor(ctx, targetId);
          return { id: runnerUpdate(ctx, target, f), spirits: f.spirits.length };
        }
        const owner = userId ? ctx.state.users[String(userId)] : null;
        if (userId && !owner) return ctx.fail('Player not found');
        const { id: _id, type, name, ...fields } = f.actor;
        const a = actorFrom(ctx, type, name, fields);
        if (a.spirit) delete loose(a).spirit; // a runner is no spirit
        const taken = !!a.runnerId && Object.values(ctx.state.actors).some((x) => x?.runnerId === a.runnerId);
        if (!a.runnerId || asNew || taken) a.runnerId = uid('rnr');
        addHistory(a, f.from ? { text: tk('Imported from {table}'), i18n: { key: 'Imported from {table}', params: { table: f.from } } } : { text: tk('Imported from a runner file') }, ctx.now);
        a.runnerSync = { at: ctx.now, from: f.from || '', summary: runnerSummary(a) };
        ctx.state.actors[a.id] = a;
        const spirits = addSpirits(ctx, a.id, f.spirits);
        if (owner) {
          for (const u of Object.values(ctx.state.users)) u.characterIds = (u.characterIds || []).filter((x) => x !== a.id);
          owner.characterIds = [...(owner.characterIds || []), a.id];
        }
        syncSpiritControl(ctx.state);
        return { id: a.id, spirits };
      },
    },

    // Player: { actorId, file } → request id. Their runner's file from another table, for the GM to approve (one pending
    // request per runner: a newer one replaces it). The images are already uploaded.
    'actor/importRequest': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, file }: { actorId?: unknown; file?: unknown }) {
        if (ctx.isGM) return ctx.fail('Import it from the Characters page');
        const a = getActor(ctx, actorId);
        requireOwn(ctx, a.id);
        const f = runnerFileOf(ctx, file);
        if (JSON.stringify(file).length > 8e6) return ctx.fail('File too large ({n} MB at most)', { n: 8 });
        if (!a.runnerId || f.actor.runnerId !== a.runnerId) return ctx.fail('This file is another runner');
        if (a.runnerLink) return ctx.fail('This runner is linked to another table: sync it instead, or unlink it first');
        const list = (ctx.state.runnerRequests ||= []);
        ctx.state.runnerRequests = list.filter((r) => !(r.status === 'pending' && r.actorId === a.id));
        const req: RunnerRequest = {
          id: ctx.uid('rreq'), actorId: a.id, userId: ctx.user.id, userName: ctx.user.name, ts: ctx.now, from: f.from, file,
          changes: { file: runnerDiff(runnerSummary(a), runnerSummary(f.actor as Partial<Actor>)), local: localChanges(a) }, status: 'pending',
        };
        ctx.state.runnerRequests.push(req);
        ctx.log({ kind: 'system', author: ctx.user.name, i18n: { key: tk('{user} sends a runner file for {name}: awaiting the GM (Characters page)'), params: { user: ctx.user.name, name: a.name } }, gmOnly: true });
        return req.id;
      },
    },

    // GM: { requestId, approve } — approve applies the file (runnerUpdate); either way the file is dropped.
    'actor/importResolve': {
      role: 'gm',
      handler(ctx: ActionContext, { requestId, approve }: { requestId?: unknown; approve?: unknown }) {
        const r = (ctx.state.runnerRequests || []).find((x) => x.id === requestId);
        if (!r) return ctx.fail('Request not found');
        if (r.status !== 'pending') return ctx.fail('Request already handled');
        if (approve) runnerUpdate(ctx, getActor(ctx, r.actorId), runnerFileOf(ctx, r.file));
        r.status = approve ? 'approved' : 'denied';
        r.resolvedAt = ctx.now;
        delete r.file;
        // Pending ones + the 10 most recent resolved.
        const done = (ctx.state.runnerRequests || []).filter((x) => x.status !== 'pending').sort((a, b) => (b.resolvedAt || 0) - (a.resolvedAt || 0)).slice(0, 10);
        ctx.state.runnerRequests = (ctx.state.runnerRequests || []).filter((x) => x.status === 'pending' || done.includes(x));
        return true;
      },
    },

    // Player: { requestId } — withdraw their pending request.
    'actor/importCancel': {
      role: 'any',
      handler(ctx: ActionContext, { requestId }: { requestId?: unknown }) {
        const r = (ctx.state.runnerRequests || []).find((x) => x.id === requestId);
        if (!r || (r.userId !== ctx.user.id && !ctx.isGM)) return ctx.fail('Request not found');
        ctx.state.runnerRequests = (ctx.state.runnerRequests || []).filter((x) => x !== r);
        return true;
      },
    },

    // { actorId, patch }
    'actor/update': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, patch }: ActorPatchPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const wasStatus = statusOf(a);
        const wasOverflow = Number(a.condition?.overflow) || 0;
        const wasCondition = conditionNow(a);
        applyPatch(ctx, a, patch);
        syncHealth(ctx.state, a, wasStatus, { ctx, wasOverflow });
        logCondition(ctx, a, wasCondition, tk('{name} edits their condition monitor: Physical {p0} → {p}, Stun {s0} → {s}, Overflow {o0} → {o}.'));
        return true;
      },
    },

    // { actorId } or { actorIds: [] }
    'actor/delete': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, actorIds }: ActorDeletePayload) {
        const ids: unknown[] = Array.isArray(actorIds) ? actorIds : [actorId];
        let n = 0;
        for (const id of ids) {
          if (id && ctx.state.actors[id as ActorId]) {
            const gone = ctx.state.actors[id as ActorId];
            if (gone.runnerLink && gone.runnerId && isLiveTable(ctx)) dropCopy(gone.runnerId, ctx.tableId, gone.id);
            removeActor(ctx.state, id as ActorId);
            n++;
          }
        }
        if (!n) ctx.fail('Character not found');
        return n;
      },
    },

    // { actorId, name? } → new id
    'actor/duplicate': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, name }: ActorDuplicatePayload) {
        const src = getActor(ctx, actorId);
        const a: Actor = deepClone(src);
        a.id = ctx.uid(a.type);
        a.name = String(name || ctx.t(tk('{name} (copy)'), { name: src.name })).slice(0, 80); // stored in the table language
        for (const k of ITEM_LISTS) if (Array.isArray(loose(a)[k]) && k !== 'skills') for (const it of loose(a)[k]) it.id = ctx.uid('itm');
        a.history = (a.history || []).map((h) => ({ ...h, id: uid('h') }));
        a.runs = []; // stamps belong to the original runner
        delete a.runnerId; // a copy is another runner (runner files)
        delete a.runnerSync;
        delete a.runnerLink;
        addHistory(a, { text: `Copy of ${src.name}`, i18n: { key: 'Copy of {name}', params: { name: src.name } } }, ctx.now);
        normalizeActor(a, uid);
        ctx.state.actors[a.id] = a;
        return a.id;
      },
    },

    // { actorId, list, item, adjustEssence? } → item id
    'actor/addItem': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, list, item, adjustEssence }: AddItemPayload) {
        const a = getActor(ctx, actorId);
        if (!listed(ITEM_LISTS, list)) ctx.fail('Unknown list: {list}', { list: String(list) });
        if (!isObj(item)) ctx.fail('Invalid item');
        const it = sanitizeItem(list, item, ctx);
        if (!Array.isArray(loose(a)[list])) loose(a)[list] = [];
        if (list === 'skills') {
          it.id = it.id || slugify(it.name || '');
          if (!it.id || it.id === 'x') ctx.fail('Skill without a name');
          if (a.skills.some((s) => s.id === it.id)) ctx.fail('This skill is already on the sheet');
          const def = (SKILL_BY_ID as Record<string, Loose | undefined>)[it.id];
          it.name = it.name || def?.fr || it.id;
          it.attr = it.attr || def?.attr || 'AGI';
          it.rating = clampInt(it.rating ?? 1, 0, 13, 1);
          if (def?.group && !it.group) it.group = def.group;
        } else {
          it.id = ctx.uid('itm');
          if (!it.name && list !== 'skillGroups') it.name = ctx.t('New item'); // stored in the table language
        }
        if (list === 'gear' && it.qty === undefined) it.qty = 1;
        if (list === 'augmentations') {
          // Bonuses come from the catalog only (never from the client), recorded on the item so removal reverses them.
          delete it.bonus;
          const st: Partial<WareStats> = wareCatalogItem(it.catalogId)?.stats || {};
          bakeItemBonus(a, list, it, st.bonus);
          if (st.weapon) {
            if (!Array.isArray(a.weapons)) a.weapons = [];
            a.weapons.push(weaponFromStats(ctx, it.name, it.category, st.weapon, { augId: it.id }) as Weapon);
          }
        }
        if (list === 'weapons') for (const k of ['augId', 'vehicleId', 'mountId', 'factory']) delete it[k];
        if (list === 'powers' || list === 'qualities') {
          // Attribute / initiative bonus of the catalog effects (Improved Reflexes, Lightning Reflexes…) stored on the actor, recorded on item.bonus.
          delete it.bonus;
          bakeItemBonus(a, list, it);
        }
        if (list === 'lifestyles') {
          it.base ||= 'Medium';
          it.baseCost ??= 0;
          it.monthsPaid ??= 0;
          it.qualities ||= [];
          if (!a.lifestyles.length) it.primary = true;
        }
        if (list === 'martialArts') {
          it.rating ??= 1;
          it.techniques ||= [];
        }
        if (listed(LOCATED_LISTS, list) && it.location !== undefined) it.location = cleanLocation(ctx, a, it.location);
        loose(a)[list].push(it);
        settleItem(a, list, it, false);
        if (list === 'vehicles' && !it.mods) addFactoryMounts(a, it as Vehicle, catalogVehicle(it as Vehicle), ctx.uid, catalogWeapon);
        if (listed(LOCATED_LISTS, list)) normalizeActor(a, uid); // ammo capacity / loaded rounds / location of the new item
        fillActorRefs(a); // 📖 source / page from the catalog when the item has none
        if (fillItemNames(a)) normalizeActor(a, uid);
        if (list === 'lifestyles') settleLifestyles(a, it.primary ? it.id : null);
        if (adjustEssence && list === 'augmentations' && it.essence) {
          a.attributes.ESS = Math.max(0, Math.round((a.attributes.ESS - it.essence) * 1000) / 1000);
        }
        return it.id;
      },
    },

    // One contact for several runners: { actorIds, contact: { name, role?, connection, loyalty, notes? }, loyalty?: { [actorId]: 1-6 } }
    // → { added, skipped } (actor ids). A runner who already has a contact of that name is skipped, never changed.
    'actor/giveContact': {
      role: 'gm',
      handler(ctx: ActionContext, { actorIds, contact, loyalty }: GiveContactPayload) {
        const ids: unknown[] = Array.isArray(actorIds) ? [...new Set(actorIds)] : [];
        if (!ids.length) ctx.fail('Choose at least one character');
        if (!isObj(contact)) ctx.fail('Invalid item');
        const c = contact as Loose;
        const name = str(c.name, 120).trim();
        if (!name) ctx.fail('The contact needs a name');
        const role = str(c.role, 120).trim();
        const notes = str(c.notes, 5000).trim();
        const connection = clampInt(c.connection, 1, MAX_CONNECTION, 1);
        const base = clampInt(c.loyalty, 1, MAX_LOYALTY, 1);
        const own: Loose = isObj(loyalty) ? loyalty : {};
        const actors = ids.map((id) => getActor(ctx, id));
        if (actors.some((a) => a.type !== 'pc')) ctx.fail('Only runners can be given a contact');
        const added = actors.filter((a) => !hasContact(a, name));
        for (const a of added) {
          if (!Array.isArray(a.contacts)) a.contacts = [];
          const loy = Object.hasOwn(own, a.id) ? clampInt(own[a.id], 1, MAX_LOYALTY, base) : base;
          a.contacts.push({ id: ctx.uid('itm'), name, ...(role ? { role } : {}), connection, loyalty: loy, ...(notes ? { notes } : {}) });
        }
        if (added.length) {
          const owners = Object.values(ctx.state.users || {}).filter((u) => (u.characterIds || []).some((id) => added.some((a) => a.id === id))).map((u) => u.id);
          ctx.log({
            kind: 'system', author: 'MJ', to: [...owners, 'gm'],
            i18n: { key: 'New contact for {names}: {contact} (Connection {connection}).', params: { names: names(added.map((a) => a.name)), contact: name, connection } },
          });
          if (owners.length) sfx(ctx, 'notify', owners);
        }
        const done = new Set(added.map((a) => a.id));
        return { added: [...done], skipped: actors.filter((a) => !done.has(a.id)).map((a) => a.id) };
      },
    },

    // { actorId, list, itemId, patch }
    'actor/updateItem': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, list, itemId, index, patch }: UpdateItemPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const idx = findItem(ctx, a, list, itemId, index);
        if (!isObj(patch)) ctx.fail('Invalid change');
        if (!ctx.isGM) {
          const allowed: string[] = (PLAYER_ITEM_FIELDS as Record<string, string[] | undefined>)[list] || [];
          const bad = Object.keys(patch).filter((k) => !allowed.includes(k));
          if (bad.length) ctx.fail(allowed.length ? tk('You can only change: {fields}') : tk('Only the GM can change this item'), allowed.length ? { fields: allowed.join(', ') } : undefined);
        }
        const clean = sanitizeItem(list, patch, ctx);
        delete clean.id;
        if (list === 'skills' && clean.rating !== undefined) clean.rating = clampInt(clean.rating, 0, 13);
        if (list === 'gear' && clean.qty !== undefined) {
          clean.qty = clampInt(clean.qty, 0, 9999);
          // Players may record consumption, never create units (they could then sell them to the shop).
          const cur = Math.max(0, Number(loose(a)[list][idx].qty ?? 1) || 0);
          if (!ctx.isGM && clean.qty > cur) ctx.fail('Only the GM can raise a quantity');
        }
        if (list === 'augmentations' || list === 'powers' || list === 'qualities') delete clean.bonus;
        if (list === 'weapons') delete clean.augId;
        if (list === 'weapons' && clean.ammoLeft !== undefined) {
          // Legacy field (before ammoLoaded): same meaning.
          if (clean.ammoLoaded === undefined) clean.ammoLoaded = clean.ammoLeft;
          delete clean.ammoLeft;
        }
        if (list === 'weapons' && clean.ammoLoaded !== undefined && !usesAmmo(loose(a)[list][idx]) && !String(patch.ammo ?? '').trim()) delete clean.ammoLoaded;
        if (list === 'weapons' && clean.ammoLoaded !== undefined && !ctx.isGM && clean.ammoLoaded > loadedOf(loose(a)[list][idx])) {
          ctx.fail('Use the “Reload” button: rounds come from the inventory');
        }
        if (listed(LOCATED_LISTS, list) && clean.location !== undefined) clean.location = cleanLocation(ctx, a, clean.location);
        if (listed(LOCATED_LISTS, list) && (clean.equipped === true || clean.active === true)) {
          // Readying / wearing / switching on: within reach only (a bag is emptied onto the body by settleItem).
          requireReach(ctx, a, { ...loose(a)[list][idx], location: clean.location ?? loose(a)[list][idx].location });
        }
        // A new name / category / catalog entry: the catalog names in both languages are looked up again (fillItemNames).
        if (clean.name !== undefined && clean.nameFr === undefined) clean.nameFr = clean.nameEn = null;
        if (clean.category !== undefined && clean.categoryFr === undefined) clean.categoryFr = clean.categoryEn = null;
        if (clean.catalogId !== undefined && clean.catalogId !== loose(a)[list][idx].catalogId) for (const k of BILINGUAL) if (clean[k] === undefined) clean[k] = null;
        const before = loose(a)[list][idx];
        if (list === 'gear' && clean.active === true && !before.active && softKind(before)) {
          // A skillsoft slotted in the skilljack: within its total rating (Rating × 2, × 3 wireless: SR5 p. 452).
          const trial = softState({ ...a, gear: a.gear.map((g) => (g.id === before.id ? { ...g, active: true } : g)) }, isMagicSkill);
          if (trial.idle.some((x) => x.gearId === before.id && x.reason === 'over-capacity')) {
            ctx.fail('The skilljack is full: {used} of {cap} rating points running', { used: trial.used, cap: trial.jack!.capacity });
          }
        }
        loose(a)[list][idx] = { ...loose(a)[list][idx], ...clean };
        for (const [k, v] of Object.entries(loose(a)[list][idx])) if (v === null) delete loose(a)[list][idx][k];
        settleItem(a, list, loose(a)[list][idx], clean.equipped === true || clean.active === true, ctx.isGM);
        // In a fight: readying a stowed weapon (SR5 p. 165) and switching a focus on (p. 164) are Simple Actions.
        const now = loose(a)[list][idx];
        if (list === 'weapons' && before.equipped === false && now.equipped !== false && clean.equipped) {
          recordAction(ctx, { actorId: a.id }, { type: 'simple', label: { t: tk('Ready — {weapon}'), params: { weapon: biName(now) } }, actionId: 'ready-weapon', auto: true });
        }
        if (list === 'gear' && clean.active && !before.active && now.active && focusKind(now as Gear)) {
          recordAction(ctx, { actorId: a.id }, { type: 'simple', label: { t: tk('Activate — {item}'), params: { item: biName(now) } }, actionId: 'activate-focus', auto: true });
        }
        if (listed(LOCATED_LISTS, list) && clean.location !== undefined) {
          noteRetrieval(ctx, a, loose(a)[list][idx], before.location);
          logMove(ctx, a, loose(a)[list][idx], before.location);
        }
        if (list === 'gear' && a.type === 'pc' && clean.active !== undefined && !!clean.active !== !!before.active) {
          // Gear switched on / off: « Player » log (GM only), see server/lib/player-log.ts.
          playerLog(ctx, a, { i18n: { key: clean.active ? tk('{name} switches {item} on.') : tk('{name} switches {item} off.'), params: { name: a.name, item: biName(before) } } });
        }
        if (BONUS_LISTS.includes(list) && BONUS_FIELDS.some((k) => clean[k] !== undefined && clean[k] !== before[k]) && !importedItem(before)) {
          // New rating / level / choice: the stored attribute / initiative bonus follows (items whose bonus the app recorded, or that had none).
          const st: Partial<WareStats> = list === 'augmentations' ? wareCatalogItem(loose(a)[list][idx].catalogId)?.stats || {} : {};
          if (before.bonus || !itemBonusSpec(list, before, st.bonus)) bakeItemBonus(a, list, loose(a)[list][idx], st.bonus);
        }
        if (list === 'lifestyles') settleLifestyles(a, clean.primary ? loose(a)[list][idx].id : null);
        if (listed(LOCATED_LISTS, list)) normalizeActor(a, uid); // new `ammo` → capacity, loaded rounds clamped
        if (fillItemNames(a)) normalizeActor(a, uid);
        return true;
      },
    },

    // Nested lists (GM): weapon accessories, armor/vehicle mods, lifestyle qualities, martial art techniques.
    // { actorId, list, itemId, sub: 'accessories'|'mods'|'qualities'|'techniques', item } → sub-item id
    'actor/addSubItem': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, list, itemId, sub, item }: SubItemPayload) {
        const { a, arr } = findSubParent(ctx, actorId, list, itemId, sub);
        if (arr.length >= 60) ctx.fail('Too many items');
        const x = sanitizeSub(ctx, sub, item);
        for (const [k, v] of Object.entries(x)) if (v === null) delete x[k];
        x.id = ctx.uid('sub');
        arr.push(x);
        fillActorRefs(a);
        if (list === 'lifestyles') settleLifestyles(a);
        return x.id;
      },
    },

    // { actorId, list, itemId, sub, subId, patch }
    'actor/updateSubItem': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, list, itemId, sub, subId, patch }: SubItemPayload) {
        const { a, arr } = findSubParent(ctx, actorId, list, itemId, sub);
        const i = arr.findIndex((x) => x.id === subId);
        if (i < 0) ctx.fail('Item not found');
        const clean = sanitizeSub(ctx, sub, patch, true);
        delete clean.id;
        arr[i] = { ...arr[i], ...clean };
        for (const [k, v] of Object.entries(arr[i])) if (v === null || v === undefined) delete arr[i][k];
        if (list === 'lifestyles') settleLifestyles(a);
        return true;
      },
    },

    // { actorId, list, itemId, sub, subId }
    'actor/removeSubItem': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, list, itemId, sub, subId }: SubItemPayload) {
        const { a, it, arr } = findSubParent(ctx, actorId, list, itemId, sub);
        const i = arr.findIndex((x) => x.id === subId);
        if (i < 0) ctx.fail('Item not found');
        arr.splice(i, 1);
        it[sub] = arr;
        if (list === 'vehicles') releaseWeapons(a);
        if (list === 'lifestyles') settleLifestyles(a);
        return true;
      },
    },

    // { actorId, list, itemId, adjustEssence? }
    'actor/removeItem': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, list, itemId, index, adjustEssence }: RemoveItemPayload) {
        const a = getActor(ctx, actorId);
        const idx = findItem(ctx, a, list, itemId, index);
        const [it]: Loose[] = loose(a)[list].splice(idx, 1);
        if (list === 'gear' && isCredstick(it) && stickCredit(it)) {
          // A loaded credstick taken away by the GM: its balance goes with it.
          const lost = Math.min(stickCredit(it), Math.max(0, Number(a.nuyen) || 0));
          a.nuyen = (Number(a.nuyen) || 0) - lost;
          if (lost) addHistory(a, { text: formatSource(tk('Credstick removed: {item}'), { item: it.name }), i18n: { key: tk('Credstick removed: {item}'), params: { item: biName(it) } }, nuyen: -lost }, ctx.now, { account: CASH });
        }
        let essence = Number(it.essence) || 0;
        if (list === 'augmentations') {
          // An implant goes with its subsystems, at any depth (cybereye enhancements, the cybergun in a cyberarm…), and
          // the gear it held is no longer in it (the cyberdeck of a cyberdeck implant stays in the gear, loose).
          const gone = [it];
          for (let i = 0; i < gone.length; i++) {
            for (let j = a.augmentations.length - 1; j >= 0; j--) {
              if (a.augmentations[j]?.parentId === gone[i].id) gone.push(...a.augmentations.splice(j, 1));
            }
          }
          for (const x of gone) detachAugmentation(a, x); // its attribute/initiative bonus and implant weapon
          for (const x of gone.slice(1)) essence += Number(x.essence) || 0;
          const ids = new Set(gone.map((x) => x.id));
          for (const g of a.gear || []) if (g.implantId && ids.has(g.implantId)) delete g.implantId;
        }
        if (list === 'powers' || list === 'qualities') removeBonus(a, it.bonus); // e.g. Improved Reflexes, Lightning Reflexes
        if (list === 'vehicles') releaseWeapons(a);
        if (list === 'lifestyles') settleLifestyles(a);
        if (adjustEssence && list === 'augmentations' && essence) {
          a.attributes.ESS = Math.min(6, Math.round((a.attributes.ESS + essence) * 1000) / 1000);
        }
        return true;
      },
    },

    // ----- Inventory (owner or GM): containers, item locations, firing without a roll, reloading -----
    // { actorId, name, kind?: 'body'|'bag'|'vehicle'|'safehouse'|'other', notes? } → container id
    'inventory/addContainer': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, name, kind, notes }: AddContainerPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const n = str(name, 60).trim();
        if (!n) ctx.fail('Give the container a name');
        const containers = a.containers!; // normalizeActor (getActor) creates the list
        if (containers.length >= 30) ctx.fail('Too many containers');
        const c: Container = { id: ctx.uid('ct'), name: n, kind: (CONTAINER_KINDS as Record<string, string>)[kind as string] ? (kind as ContainerKind) : guessContainerKind(n) };
        if (notes) c.notes = str(notes, 500);
        containers.push(c);
        if (playerActs(ctx, a)) playerLog(ctx, a, { i18n: { key: tk('{name} adds the container « {place} » ({kind}).'), params: { name: a.name, place: c.name, kind: { t: CONTAINER_KINDS[c.kind] } } } });
        return c.id;
      },
    },

    // { actorId, containerId, patch: { name?, kind?, notes? } }
    'inventory/updateContainer': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, containerId, patch }: ContainerPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const c = containerOf(a, containerId);
        if (!c) ctx.fail('Container not found');
        if (!isObj(patch)) ctx.fail('Invalid change');
        const was = { name: c.name, kind: c.kind };
        if (patch.name !== undefined) {
          const n = str(patch.name, 60).trim();
          if (!n) ctx.fail('Give the container a name');
          c.name = n;
        }
        if (patch.kind !== undefined) {
          if (!(CONTAINER_KINDS as Record<string, string>)[patch.kind]) ctx.fail('Unknown container type');
          // A vehicle / safehouse / other place does not become a bag or « worn » (its contents would come within reach): GM only.
          if (patch.kind !== c.kind && !ctx.isGM && reachOf(a, c.id) >= 2) ctx.fail('Only the GM can change the type of {place}', { place: c.name });
          c.kind = patch.kind;
        }
        if (patch.notes !== undefined) {
          if (patch.notes) c.notes = str(patch.notes, 500);
          else delete c.notes;
        }
        normalizeActor(a, uid); // a bag that became a vehicle / safehouse: what it holds is switched off
        if (playerActs(ctx, a)) {
          if (c.name !== was.name) playerLog(ctx, a, { i18n: { key: tk('{name} renames the container « {old} » to « {place} ».'), params: { name: a.name, old: was.name, place: c.name } } });
          if (c.kind !== was.kind) playerLog(ctx, a, { i18n: { key: tk('{name} changes the type of « {place} » to {kind}.'), params: { name: a.name, place: c.name, kind: { t: CONTAINER_KINDS[c.kind] } } } });
        }
        return true;
      },
    },

    // { actorId, containerId } — what it holds goes back « Sur soi ».
    'inventory/removeContainer': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, containerId }: ContainerPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const c = containerOf(a, containerId);
        if (!c) ctx.fail('Container not found');
        // A vehicle / safehouse that still holds items: removing it would bring them all « Sur soi » at once (GM only).
        if (!ctx.isGM && reachOf(a, c.id) >= 2 && LOCATED_LISTS.some((l) => (loose(a)[l] || []).some((it: Loose) => it && it.location === c.id))) {
          ctx.fail('{place} still holds items: take them out first', { place: c.name });
        }
        a.containers = a.containers!.filter((x) => x.id !== containerId);
        let moved = 0;
        for (const list of LOCATED_LISTS) {
          for (const it of loose(a)[list] || []) {
            if (it.location === containerId) {
              it.location = ON_BODY;
              moved++;
            }
          }
        }
        if (playerActs(ctx, a)) playerLog(ctx, a, { i18n: { key: tk('{name} removes the container « {place} »: {n} item(s) back to Carried.'), params: { name: a.name, place: c.name, n: moved } } });
        return moved;
      },
    },

    // { actorId, list: 'weapons'|'armor'|'gear', itemId, location: 'on'|containerId } → { location, stowed }
    // Stored away (bag, vehicle, safehouse): the item stops being ready / worn / active.
    'inventory/move': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, list, itemId, location }: MovePayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        if (!listed(LOCATED_LISTS, list)) ctx.fail('Unknown list: {list}', { list: String(list) });
        const it: Loose = loose(a)[list][findItem(ctx, a, list, itemId)];
        const from = it.location;
        it.location = cleanLocation(ctx, a, location);
        noteRetrieval(ctx, a, it, from);
        logMove(ctx, a, it, from);
        return { location: it.location, stowed: settleItem(a, list, it, false) === 'stowed' };
      },
    },

    // { actorId, list: 'weapons'|'armor'|'gear', itemId, qty? (default 1), all? } → { left } — owners use up (food, medkit
    // charges, ammo…) or throw away their own things. With a quantity, `qty` units go; the item goes when none is left (or `all`).
    'inventory/consume': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, list, itemId, qty, all }: ConsumePayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        if (!listed(LOCATED_LISTS, list)) ctx.fail('Unknown list: {list}', { list: String(list) });
        const arr: Loose[] = loose(a)[list];
        const idx = findItem(ctx, a, list, itemId);
        const it = arr[idx];
        const bag = (a.containers || []).find((c) => c.itemId === it.id);
        if (bag) ctx.fail('{item} is the container « {place} »: remove the container first', { item: biName(it), place: bag.name });
        if (list === 'gear' && isCredstick(it) && stickCredit(it)) ctx.fail('{item} still holds nuyen: spend or move them first', { item: biName(it) });
        const have = Math.max(1, Math.floor(Number(it.qty) || 1));
        const n = all ? have : Math.min(have, clampInt(qty ?? 1, 1, 9999) || 1);
        const left = have - n;
        if (left > 0) it.qty = left;
        else arr.splice(idx, 1);
        const params = { name: a.name, item: biName(it), n };
        const i18n: I18nEntry = all
          ? { key: tk('{name} gets rid of {item}'), params }
          : { key: tk('{name} uses {n} × {item}'), params };
        ctx.log({ kind: 'system', userId: ctx.user.id, author: a.name, i18n, gmOnly: a.type === 'npc' ? true : undefined });
        return { left };
      },
    },

    // { actorId, weaponId, mode?: 'SS'|'SA'|'SB'|'BF'|'LB'|'FA'|'FAC'|'SUP', override? (GM) } → { rounds, left, max } — rounds used without a roll.
    'weapon/fire': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, weaponId, mode, override }: FirePayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const w = (a.weapons || []).find((x) => x && x.id === String(weaponId));
        if (!w) ctx.fail('Weapon not found');
        const shot = planShot(ctx, a, w, { fireMode: mode, ammoOverride: override });
        if (!shot) ctx.fail('This weapon does not use ammunition');
        const res = applyShot(a, w, shot);
        const i18n: I18nEntry = shot.kind === 'ammo'
          ? { key: tk('{name} fires {n} round(s) with {weapon} — {left}/{max} left'), params: { name: a.name, n: shot.rounds, weapon: biName(w), left: res.left, max: res.max as number } }
          : { key: tk('{name} throws {weapon}'), params: { name: a.name, weapon: biName(w) } };
        ctx.log({ kind: 'combat', userId: ctx.user.id, author: a.name, i18n, gmOnly: a.type === 'npc' ? true : undefined });
        return res;
      },
    },

    // { actorId, weaponId, sourceItemId?, free? (GM: no ammunition used) } → { loaded, ammoLoaded, max, action, swap, sourceId, clipId, returned, dropped }
    'weapon/reload': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, weaponId, sourceItemId, free }: ReloadPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const w = (a.weapons || []).find((x) => x && x.id === String(weaponId));
        if (!w) ctx.fail('Weapon not found');
        const res = reloadWeapon(ctx, a, w, { sourceItemId, free });
        logAmmo(ctx, a, w, tk('{name} reloads {weapon}: {loaded}/{max} ({action}).'), res);
        return res;
      },
    },

    // { actorId, weaponId, toxinId, count? } → { weaponId, toxinId, count, doses } (gas grenades)
    'weapon/loadGas': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, weaponId, toxinId, count }: LoadGasPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const w = (a.weapons || []).find((x) => x && x.id === String(weaponId));
        if (!w) ctx.fail('Weapon not found');
        return loadGas(ctx, a, w, { toxinId, count });
      },
    },

    // { actorId, weaponId } → { ammoLoaded: 0, max, noClip, returned, dropped, clipId, action: 'simple' }
    // Unload (SR5 p. 163): rounds back to their box; a removable clip becomes a spare clip and the weapon has none (noClip).
    'weapon/unload': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, weaponId, eject }: ReloadPayload & { eject?: unknown }) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const w = (a.weapons || []).find((x) => x && x.id === String(weaponId));
        if (!w) ctx.fail('Weapon not found');
        const res = unloadWeapon(ctx, a, w as Loose, { eject: !!eject });
        logAmmo(ctx, a, w, tk('{name} unloads {weapon} ({action}).'), res);
        return res;
      },
    },

    // { actorId, weaponId, sourceItemId?, free? (GM) } → as weapon/reload. An unloaded weapon: one spare clip used up, filled
    // with the chosen ammunition (Simple Action); a weapon with its clip in is reloaded.
    'weapon/load': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, weaponId, sourceItemId, free }: ReloadPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const w = (a.weapons || []).find((x) => x && x.id === String(weaponId));
        if (!w) ctx.fail('Weapon not found');
        const res = loadWeapon(ctx, a, w as Loose, { sourceItemId, free });
        logAmmo(ctx, a, w, tk('{name} loads {weapon}: {loaded}/{max} ({action}).'), res);
        return res;
      },
    },

    // { actorId, weaponId, slot? (0-based; default: the next one) } → { activeSlot, slots, ammoLoaded, max, ammoKind, action: 'free' }
    // Weapons with an Additional Clip/Magazine (Beretta Northstar: two 6-round magazines, SL p. 39 / 45): toggle the magazine fed to
    // the weapon, a Free Action (table ruling). Fire and reload use the active magazine.
    'weapon/switchMagazine': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, weaponId, slot }: MagazinePayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        normalizeActor(a, uid); // magazines of an accessory installed since the last pass
        const w: Loose | undefined = (a.weapons || []).find((x) => x && x.id === String(weaponId));
        if (!w) ctx.fail('Weapon not found');
        requireReach(ctx, a, w);
        if (!magazines(w)) ctx.fail('{weapon} has only one magazine', { weapon: biName(w) });
        if (w.noClip) ctx.fail('No clip in {weapon}: load one first', { weapon: biName(w) });
        const want = slot === undefined || slot === null || slot === '' ? null : Number(slot);
        if (want !== null && nextSlot(w, want) !== want) ctx.fail('Unknown magazine: {slot}', { slot: String(slot) });
        const to = switchMagazine(w, want);
        if (to < 0) ctx.fail('This magazine is already in use');
        const n = (w.ammoSlots as unknown[]).length;
        const max = Number(w.ammoMax) || 0;
        const params = { name: a.name, weapon: biName(w), slot: to + 1, n, loaded: w.ammoLoaded, max, ammo: biAmmo(w.ammoKind || null), action: { t: tk('Free Action') } };
        ctx.log({ kind: 'combat', userId: ctx.user.id, author: a.name, i18n: { key: tk('{name} switches {weapon} to magazine {slot}/{n}: {loaded}/{max} ({ammo}) — {action}'), params }, gmOnly: a.type === 'npc' ? true : undefined });
        return { activeSlot: to, slots: n, ammoLoaded: w.ammoLoaded, max, ammoKind: w.ammoKind || null, action: 'free' };
      },
    },

    // { actorId, amount, type: 'P'|'S' } → { condition, status }
    'actor/damage': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, amount, type }: DamagePayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const n = clampInt(amount, 0, 100);
        if (!n) ctx.fail('Give a number of damage boxes');
        if (!['P', 'S'].includes(type as string)) ctx.fail('Invalid damage type (P or S)');
        const was = conditionNow(a);
        const res = applyDamage(ctx, a, n, type as DamageType);
        logCondition(ctx, a, was, tk('{name} marks {n} box(es) of {type} damage: Physical {p0} → {p}, Stun {s0} → {s}.'), { n, type: { t: type === 'P' ? tk('Physical') : tk('Stun') } });
        return res;
      },
    },

    // { actorId, amount, type: 'P'|'S'|'all' }
    'actor/heal': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, amount, type }: DamagePayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        const wasCondition = conditionNow(a);
        if (type === 'all') {
          const c = a.condition;
          const wasStatus = statusOf(a);
          c.physical = 0;
          c.stun = 0;
          c.overflow = 0;
          delete a.treatment;
          sfx(ctx, 'heal', a.type === 'npc' ? 'gm' : 'all');
          const status = syncHealth(ctx.state, a, wasStatus);
          logCondition(ctx, a, wasCondition, tk('{name} heals all their damage: Physical {p0} → {p}, Stun {s0} → {s}, Overflow {o0} → {o}.'));
          return { condition: { ...c }, status };
        }
        const n = clampInt(amount, 0, 999);
        if (!n) ctx.fail('Give a number of boxes to heal');
        if (type !== 'S' && type !== 'P') ctx.fail('Invalid healing type');
        const { condition, status } = healDamage(ctx, a, n, type);
        logCondition(ctx, a, wasCondition, tk('{name} heals {n} box(es) of {type}: Physical {p0} → {p}, Stun {s0} → {s}.'), { n, type: { t: type === 'P' ? tk('Physical') : tk('Stun') } });
        return { condition, status };
      },
    },

    // { actorId | actorIds, karma?, nuyen?, reason, account? } — with several actors `account` only applies when 'cash'.
    'actor/adjust': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, actorIds, karma, nuyen, reason, run, account }: AdjustPayload) {
        const ids: unknown[] = Array.isArray(actorIds) ? actorIds : actorId ? [actorId] : [];
        if (!ids.length) ctx.fail('Choose at least one character');
        const dk = clampInt(karma, -10000, 10000);
        const dn = clampInt(nuyen, -1e8, 1e8);
        // With a run, a stamp without pay is allowed (no history line then).
        const r = run === undefined || run === null ? null : (cleanRunFields(ctx, run) as RunInput);
        if (!dk && !dn && !r) ctx.fail('Nothing to adjust (karma and nuyen at 0)');
        const typed = str(reason, 300).trim();
        const why = typed || (dk > 0 || dn > 0 ? tk('Reward') : tk('GM adjustment'));
        const actors = [...new Set(ids)].map((id) => getActor(ctx, id));
        const accounts = new Map<Actor, string>();
        for (const a of actors) {
          const acc = actors.length > 1 && account !== CASH ? undefined : account;
          if (dn) accounts.set(a, resolveAccount(a, acc, (m) => ctx.fail(m)));
        }
        for (const a of actors) {
          if (a.karma + dk < 0) ctx.fail('{name} doesn\'t have enough karma ({karma})', { name: a.name, karma: a.karma });
          if (a.nuyen + dn < 0) ctx.fail('{name} doesn\'t have enough nuyen ({nuyen})', { name: a.name, nuyen: fmtNuyen(a.nuyen) });
          if (dn < 0) checkPayment(a, -dn, accounts.get(a)!, (m, p) => ctx.fail(m, p as I18nParams)); // credsticks: what they hold
        }
        const linked: Record<string, string[]> = {};
        for (const a of actors) {
          if (!dk && !dn) continue;
          a.karma += dk;
          if (dk > 0) a.karmaTotal += dk;
          a.nuyen += dn;
          settleCash(a, dn, accounts.get(a), ctx.uid); // paid in credsticks: loaded onto the sticks (new ones if needed)
          const line: Omit<HistoryEntry, 'id' | 'ts'> = r && !typed
            ? { text: formatSource(tk('Run: {title}'), { title: r.title }), i18n: { key: tk('Run: {title}'), params: { title: r.title } } }
            : { text: why };
          linked[a.id] = [addHistory(a, { ...line, ...(dk ? { karma: dk } : {}), ...(dn ? { nuyen: dn } : {}) }, ctx.now, { account: accounts.get(a) }).id!];
        }
        if (r) stampRun(ctx, actors.filter(stampable), r, linked);
        const parts: Array<string | I18nMessage> = [];
        if (dk) parts.push({ t: '{v} karma', params: { v: `${dk > 0 ? '+' : ''}${dk}` } });
        if (dn) parts.push(`${dn > 0 ? '+' : '−'}${fmtNuyen(Math.abs(dn))}`);
        const pcs = actors.filter((a) => !(a.type === 'npc' && a.hidden));
        ctx.log({
          kind: 'system', author: 'MJ', gmOnly: pcs.length ? undefined : true,
          i18n: r && !parts.length
            ? { key: 'Run « {title} » recorded for {names}.', params: { title: r.title, names: names(actors.map((a) => a.name)) } }
            : { key: '{reason}: {changes} for {names}.', params: { reason: typed || (r ? { t: tk('Run: {title}'), params: { title: r.title } } : { t: why }), changes: parts, names: names(actors.map((a) => a.name)) } },
        });
        if (dk > 0) sfx(ctx, 'level-up');
        else if (dn > 0) sfx(ctx, 'cash');
        return true;
      },
    },

    // { actorIds, run, historyIds?: { [actorId]: string[] } } → runId: a retroactive stamp (links existing ledger lines).
    'actor/addRun': {
      role: 'gm',
      handler(ctx: ActionContext, { actorIds, run, historyIds }: AddRunPayload) {
        const ids: unknown[] = Array.isArray(actorIds) ? [...new Set(actorIds)] : [];
        if (!ids.length) ctx.fail('Choose at least one character');
        const r = cleanRunFields(ctx, run) as RunInput;
        const actors = ids.map((id) => getActor(ctx, id)).filter(stampable);
        if (!actors.length) ctx.fail('Choose at least one character');
        const raw = isObj(historyIds) ? historyIds : {};
        const linked: Record<string, string[]> = {};
        for (const a of actors) {
          const want: unknown[] = Array.isArray(raw[a.id]) ? [...new Set(raw[a.id] as unknown[])] : [];
          const taken = new Set((a.runs || []).flatMap((st) => st.historyIds || []));
          for (const h of want) {
            if (typeof h !== 'string' || !a.history.some((x) => x.id === h)) ctx.fail('Ledger line not found for {name}', { name: a.name });
            if (taken.has(h as string)) ctx.fail('That ledger line is already linked to another run');
          }
          linked[a.id] = want as string[];
        }
        const runId = stampRun(ctx, actors, r, linked);
        ctx.log({ kind: 'system', author: 'MJ', i18n: { key: 'Run « {title} » recorded for {names}.', params: { title: r.title, names: names(actors.map((a) => a.name)) } } });
        return runId;
      },
    },

    // { runId, patch: { title?, questId?, sessionId?, dateLabel?, outcome? } }: every stamp of that run.
    'actor/updateRun': {
      role: 'gm',
      handler(ctx: ActionContext, { runId, patch }: UpdateRunPayload) {
        const found = stampsOf(ctx.state, str(runId, 80));
        if (!found.length) ctx.fail('Run not found');
        const p = cleanRunFields(ctx, patch, true);
        for (const { stamp } of found) Object.assign(stamp, p);
        return found.length;
      },
    },

    // { runId, actorId? }: removes the stamps (all, or one actor's). The history is untouched.
    'actor/removeRun': {
      role: 'gm',
      handler(ctx: ActionContext, { runId, actorId }: RemoveRunPayload) {
        const id = str(runId, 80);
        const found = stampsOf(ctx.state, id).filter(({ actor }) => !actorId || actor.id === actorId);
        if (!found.length) ctx.fail('Run not found');
        const gone = new Set(found.map(({ actor }) => actor.id));
        for (const { actor, stamp } of found) actor.runs = (actor.runs || []).filter((x) => x !== stamp);
        for (const { stamp } of stampsOf(ctx.state, id)) stamp.team = stamp.team.filter((x) => !gone.has(x));
        return found.length;
      },
    },

    // { actorId, runId, text } adds a moment; { actorId, runId, remove: momentId } removes one (players: their own only).
    'actor/runMoment': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, runId, text, remove }: RunMomentPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, a.id);
        const stamp = (a.runs || []).find((x) => x.runId === runId);
        if (!stamp) ctx.fail('Run not found');
        if (remove !== undefined) {
          const m = stamp.moments.find((x) => x.id === remove);
          if (!m) ctx.fail('Moment not found');
          if (!ctx.isGM && m.by !== ctx.user.id) ctx.fail('You can only remove your own moments');
          stamp.moments = stamp.moments.filter((x) => x !== m);
          return true;
        }
        const t = str(text, 1000).trim();
        if (!t) ctx.fail('Write the moment first');
        if (t.length > RUN_LIMITS.moment) ctx.fail('A moment is {n} characters at most', { n: RUN_LIMITS.moment });
        if (stamp.moments.length >= MAX_RUN_MOMENTS) ctx.fail('At most {n} moments per run', { n: MAX_RUN_MOMENTS });
        const m: RunMoment = { id: ctx.uid('rm'), text: t, by: ctx.user.id };
        stamp.moments.push(m);
        return m.id;
      },
    },

    // { actorId } → remaining Edge
    'edge/spend': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, reason }: EdgeSpendPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        if (a.edge.current <= 0) ctx.fail('{name} has no Edge left', { name: a.name });
        a.edge.current -= 1;
        const edgeParams = { name: a.name, cur: a.edge.current, max: a.attributes.EDG };
        const i18n = reason
          ? { key: tk('{name} spends 1 Edge point ({reason}) — {cur}/{max} left.'), params: { ...edgeParams, reason: str(reason, 120) } }
          : { key: tk('{name} spends 1 Edge point — {cur}/{max} left.'), params: edgeParams };
        ctx.log({ kind: 'system', userId: ctx.user.id, author: a.name, i18n, edgeSpend: { actorId: a.id }, gmOnly: a.type === 'npc' ? true : undefined });
        return a.edge.current;
      },
    },

    // { actorId } or { all: true } (GM) / actorId: 'all'
    'edge/refresh': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, all }: EdgeRefreshPayload) {
        if (all || actorId === 'all') {
          if (!ctx.isGM) ctx.fail('GM only');
          const pcs = Object.values(ctx.state.actors).filter((a) => a.type === 'pc' && !a.retired);
          for (const a of pcs) a.edge.current = attr(a, 'EDG');
          ctx.log({ kind: 'system', author: 'MJ', i18n: { key: 'Every runner\'s Edge has been refreshed.' } });
          return pcs.length;
        }
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        a.edge.current = attr(a, 'EDG');
        return a.edge.current;
      },
    },

    // See ARCHITECTURE.md + { skillId, attr, attr2, useSpec, applyWounds, bonus: [{label, value}] }
    'dice/roll': {
      role: 'any',
      handler(ctx: ActionContext, p: RollPayload) {
        const { entry, ...out } = performRoll(ctx, p);
        return out;
      },
    },

    // Edge « Seconde chance »: reroll every die that is not a hit. { logId }
    'dice/secondChance': {
      role: 'any',
      handler(ctx: ActionContext, { logId }: SecondChancePayload) {
        const e = ctx.state.log.find((x) => x.id === logId);
        if (!e || e.kind !== 'roll' || !e.roll) ctx.fail('Roll not found');
        const r = e.roll;
        if (!r.actorId) ctx.fail('This roll isn\'t linked to any character');
        const a = getActor(ctx, r.actorId);
        requireOwn(ctx, r.actorId);
        if (r.explode) ctx.fail('Not possible: Edge was already used for this roll (Push the Limit)');
        if (r.secondChance) ctx.fail('Second Chance already used for this roll');
        if (typeof r.hits !== 'number') ctx.fail('This roll has no hits to reroll');
        if (r.sinCheck) ctx.fail('Edge does not apply to a SIN check (it is the system\'s roll)');
        if (r.soft) ctx.fail('No Edge on a test made with a skillsoft (SR5 p. 442)');
        if (a.edge.current <= 0) ctx.fail('{name} has no Edge left', { name: a.name });
        for (const check of secondChanceChecks) check(ctx, e);
        a.edge.current -= 1;
        const was = r.hits;
        const before = [...r.dice];
        const rng = secondChanceDice.next?.() || Math.random;
        const rerolled = before.map((d: number) => (d >= 5 ? d : 1 + Math.floor(rng() * 6)));
        const raw = rerolled.filter((d) => d >= 5).length;
        r.secondChance = { before };
        r.dice = rerolled;
        r.rawHits = raw;
        r.hits = r.limit ? Math.min(raw, r.limit) : raw;
        r.limited = !!r.limit && raw > r.limit;
        r.edge = true;
        for (const hook of secondChanceHooks) hook(ctx, e, was);
        sfx(ctx, 'dice', e.gmOnly ? 'gm' : 'all');
        return { ...r };
      },
    },

    // SIN verification (SR5 p. 364): the system rolls Device Rating × 2, threshold = the fake SIN's (or license's) rating.
    // { actorId, sinId, license?: index in sin.licenses, device: 1-6, secret?: GM only (gmOnly log, nothing burned automatically) }
    'actor/sinCheck': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, sinId, license, device, secret }: SinCheckPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        if (secret && !ctx.isGM) ctx.fail('Only the GM can make a secret roll');
        const sin = (a.sins || []).find((x) => x && x.id === String(sinId));
        if (!sin) ctx.fail('SIN not found');
        if (isRealSin(sin)) ctx.fail('A real SIN always passes the check');
        const dev = Math.round(Number(device));
        if (!(dev >= 1 && dev <= MAX_DEVICE_RATING)) ctx.fail('Invalid verification system rating');
        const lics = sinLicenses(sin);
        const li = license === undefined || license === null || license === '' ? null : clampInt(license, 0, 999, -1);
        if (li !== null && !lics[li]) ctx.fail('License not found');
        const lic = li === null ? null : lics[li];
        const identity = sinIdentity(sin);
        const threshold = lic ? lic.rating : sinRating(sin);
        const base = { sinId: sin.id, sin: identity, device: dev, threshold, ...(lic ? { license: lic.name, licenseIndex: li as number } : {}) };
        const hidden = !!secret || (a.type === 'npc' && !!a.hidden);
        if (sin.burned) {
          // « Any further use of the fake SIN automatically fails »: no roll.
          ctx.log({
            kind: 'system', userId: ctx.user.id, author: a.name, ...(hidden ? { gmOnly: true } : {}),
            i18n: { key: tk('{actor} presents {sin}: burned SIN, the check fails automatically'), params: { actor: a.name, sin: identity } },
          });
          return { ...base, outcome: 'auto' };
        }
        const pool = verificationPool(dev);
        const r = rollDice(pool);
        const outcome = sinCheckOutcome(r.hits, threshold);
        const label = lic ? `License check — ${lic.name} (${identity})` : `SIN check — ${identity}`; // English rendering of labelI18n
        const labelI18n: I18nEntry = lic
          ? { key: tk('License check — {license} ({sin})'), params: { license: lic.name, sin: identity } }
          : { key: tk('SIN check — {sin}'), params: { sin: identity } };
        const roll: RollRecord & { sinCheck: SinCheckInfo } = { ...r, pool, label, labelI18n, actorId: a.id, ...(secret ? { secret: true } : {}), sinCheck: { ...base, outcome: outcome as SinCheckInfo['outcome'] } };
        // A visible check that exceeds the threshold burns the SIN; a secret one leaves it to the GM (card « Griller »).
        if (outcome === 'burned' && !secret) {
          sin.burned = true;
          sin.burnedAt = Date.now();
          roll.sinCheck.burnedNow = true;
          freezePrimary(ctx, a, sin.id);
        }
        const entry = ctx.log({ kind: 'roll', userId: ctx.user.id, author: a.name, text: label, roll, ...(hidden ? { gmOnly: true } : {}) });
        sfx(ctx, 'dice', hidden ? 'gm' : 'all');
        return { ...roll, logId: entry.id };
      },
    },

    // Default payment account (shared/bank.ts). Owner or GM. { actorId, account: SIN id | 'cash' | null (= automatic) }
    'actor/setPrimaryAccount': {
      role: 'any',
      handler(ctx: ActionContext, { actorId, account }: PrimaryAccountPayload) {
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        if (account === null || account === '') delete a.bankPrimary;
        else {
          if (account === undefined) ctx.fail('Unknown account');
          a.bankPrimary = resolveAccount(a, account, (m) => ctx.fail(m));
        }
        return a.bankPrimary || null;
      },
    },

    // Rolls with a contact (SR5 p. 387-389, shared/contacts.js). Owner or GM.
    // { actorId, contactId, kind: 'reach'|'negotiate'|'legwork'|'network', modifier?, secret? (GM),
    //   negotiate: useSpec?, explode? (Edge), bribe? (bought dice, 0-6); network: threshold (target's Connection 1-12) }
    'actor/contactRoll': {
      role: 'any',
      handler(ctx: ActionContext, p: ContactRollPayload) {
        const { actorId, contactId, kind } = p || ({} as Partial<ContactRollPayload>);
        const a = getActor(ctx, actorId);
        requireOwn(ctx, actorId);
        if (p.secret && !ctx.isGM) ctx.fail('Only the GM can make a secret roll');
        if (!listed(CONTACT_ROLLS, kind)) ctx.fail('Unknown contact roll');
        const c = (a.contacts || []).find((x) => x && x.id === String(contactId));
        if (!c) ctx.fail('Contact not found');
        const name = str(c.name, 120) || '?';
        const cn = connectionOf(c);
        const loy = loyaltyOf(c);
        const mod = clampInt(p.modifier, -20, 20, 0);
        const hidden = !!p.secret || (a.type === 'npc' && !!a.hidden);
        const info = { kind: kind as ContactRollInfo['kind'], contactId: c.id, contact: name, connection: cn, loyalty: loy };
        // The « reach » roll is a 2D6 total without hits / limit: not a full RollRecord.
        const finish = (roll: Loose) => {
          const entry = ctx.log({ kind: 'roll', userId: ctx.user.id, author: roll.authorName || a.name, text: roll.label, roll: roll as RollRecord, ...(hidden ? { gmOnly: true } : {}) });
          delete roll.authorName;
          sfx(ctx, 'dice', hidden ? 'gm' : 'all');
          return { ...roll, logId: entry.id };
        };

        if (kind === 'negotiate') {
          // The runner's own test (modifiers, wounds, Social limit, Edge) with the contact's Loyalty as extra dice.
          const bribe = clampInt(p.bribe, 0, 6, 0);
          const label = `Negotiation with ${name}`; // English rendering of labelI18n
          // Breakdown terms are dictionary keys (the contact's name is in the label).
          const bonus = [{ label: 'Loyalty', value: loy }, ...(bribe ? [{ label: 'bought dice', value: bribe }] : [])];
          const r = performRoll(ctx, { actorId: a.id, skillId: 'negotiation', useSpec: !!p.useSpec, explode: !!p.explode, modifier: mod, label, secret: !!p.secret }, {
            bonus,
            logExtra: { labelI18n: { key: tk('Negotiation with {contact}'), params: { contact: name } }, contactRoll: { ...info, ...(bribe ? { bribe, bribeCost: bribeCost(c, bribe) } : {}) } },
          });
          const { entry, ...out } = r;
          return out;
        }

        if (kind === 'reach') {
          // 2D6 ≥ Connection: the contact picks up (a plain total, not hits).
          const dice = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
          const total = dice[0] + dice[1] + mod;
          const label = `Reach ${name}`; // English rendering of labelI18n
          return finish({
            dice, extra: [], pool: 2, total, label, labelI18n: { key: tk('Reach {contact}'), params: { contact: name } }, actorId: a.id,
            breakdown: mod ? `2D6 ${mod > 0 ? '+' : '−'} ${Math.abs(mod)}` : '2D6', ...(p.secret ? { secret: true } : {}),
            contactRoll: { ...info, total, available: total >= cn },
          });
        }

        // The contact's own tests: their sheet (NPC actor / bestiary template of the same name) is needed.
        const s: Loose = contactSheet(ctx.state, c); // shared/contacts.js (JS): { known, cha, etiquette, etiquetteDefaulting, social… }
        if (!s.known) ctx.fail('{contact} has no sheet (Charisma, Etiquette): the GM can create an NPC with that name in the Bestiary', { contact: name });
        let pool;
        let parts;
        let label;
        let labelI18n;
        let threshold = null;
        if (kind === 'legwork') {
          pool = s.cha + cn;
          parts = [`CHA ${s.cha}`, `Connection ${cn}`];
          label = `Legwork — ${name}`; // English rendering of labelI18n
          labelI18n = { key: tk('Legwork — {contact}'), params: { contact: name } };
        } else {
          threshold = clampInt(p.threshold, 1, MAX_CONNECTION, 0);
          if (!threshold) ctx.fail('Enter the Connection of the person to meet (threshold)');
          pool = s.etiquette + cn;
          parts = [...(s.etiquetteDefaulting ? [`CHA ${s.cha}`, 'defaulting −1'] : [`Etiquette + CHA ${s.etiquette}`]), `Connection ${cn}`];
          label = `Networking — ${name}`; // English rendering of labelI18n
          labelI18n = { key: tk('Networking — {contact}'), params: { contact: name } };
        }
        if (mod) parts.push(`mod. ${mod > 0 ? '+' : '−'}${Math.abs(mod)}`);
        pool = Math.max(0, Math.min(100, pool + mod));
        if (pool <= 0) ctx.fail('Dice pool of zero: automatic failure');
        const r = rollDice(pool, { limit: s.social });
        return finish({
          ...r, label, labelI18n, explode: false, edge: false, actorId: null, authorName: name, breakdown: parts.join(' + '),
          limitLabel: 'social', limitBreakdown: `social ${s.social}`, ...(p.secret ? { secret: true } : {}),
          contactRoll: { ...info, ...(threshold ? { threshold, success: r.hits >= threshold } : {}), via: a.name },
        });
      },
    },

    // GM: burn / restore a SIN by hand (a secret check, a burned SIN still valid in another country — p. 364). { actorId, sinId, burned }
    'actor/sinBurn': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, sinId, burned }: SinBurnPayload) {
        const a = getActor(ctx, actorId);
        const sin = (a.sins || []).find((x) => x && x.id === String(sinId));
        if (!sin) ctx.fail('SIN not found');
        if (burned) {
          sin.burned = true;
          sin.burnedAt = Date.now();
          freezePrimary(ctx, a, sin.id);
        } else {
          delete sin.burned;
          delete sin.burnedAt;
        }
        return true;
      },
    },
  },

  // The GM sees every runner request, without the file (applied server-side on approval).
  gmFilter(view: GameView) {
    if (view.runnerRequests) view.runnerRequests = view.runnerRequests.map(({ file: _f, ...r }) => r);
  },

  filter(view: GameView, user: SessionUser) {
    const own = new Set(user.characterIds || []);
    view.runnerRequests = (view.runnerRequests || []).filter((r) => r.userId === user.id).map(({ file: _f, ...r }) => r);
    // Before this filter every view actor is a full sheet (NPC stubs are made below).
    for (const [id, a] of Object.entries(view.actors || {}) as Array<[ActorId, Actor]>) {
      if (!a) continue;
      delete a.gmNotes;
      // Players have no quests: the run stamps' campaign links are GM-only.
      if (Array.isArray(a.runs)) a.runs = a.runs.map((st) => ({ ...st, questId: '', sessionId: '' }));
      if (a.npc) {
        delete a.npc.tactics;
        delete a.npc.loot;
        delete a.npc.pan;
      }
      if (own.has(id)) continue;
      if (a.type === 'npc') {
        if (a.hidden) {
          delete view.actors[id];
          continue;
        }
        view.actors[id] = { id, type: 'npc', name: a.name, portrait: a.portrait || '', color: a.color || '', metatype: a.metatype, templateId: a.templateId || null, status: statusOf(a) };
        continue;
      }
      delete a.notes;
      delete a.treatment; // medical care: the owner and the GM only (34-heal)
      delete a.bankPrimary;
      // Teammates see SINs and run stamps, not each other's ledger (shared/bank.ts statements).
      a.history = [];
    }
  },

  routes(app: ExpressApp, { requireGM, requireUser, getState, scheduleBroadcast, saveSoon, addLog }) {
    // POST /api/actors/import-chum5 (.chum5 or Actor JSON) is now served by the chummer module (85-chummer.js).

    // Runner file (server/lib/runner-file.ts): the GM, or the runner's player (without the GM notes).
    app.get('/api/actors/:id/runner', requireUser, (req: Req, res: Res) => {
      const r = req as unknown as { srTable: { uploadDir: string; uploadUrl: string; state: TableState }; user: SessionUser };
      const st = getState(req)!;
      const a = st.actors[req.params.id];
      if (!a || a.spirit) return res.status(404).json(errorBody('Character not found'));
      const gm = r.user.role === 'gm';
      if (!gm && !(st.users[r.user.id]?.characterIds || []).includes(a.id)) return res.status(403).json(errorBody('Not your character'));
      // The runner's permanent id (first export) and the sync point: what it holds now.
      if (!a.runnerId) a.runnerId = uid('rnr');
      a.runnerSync = { at: Date.now(), from: 'export', summary: runnerSummary(a) };
      saveSoon();
      scheduleBroadcast(req);
      try {
        const file = buildRunnerFile(st, a, { gm, table: st.config?.campaignName || '', uploadUrl: r.srTable.uploadUrl, uploadDir: r.srTable.uploadDir, now: Date.now() });
        res.setHeader('Content-Disposition', `attachment; filename="${slugify(a.name)}.runner.json"`);
        res.json(file);
      } catch (err) {
        if ((err as { code?: string }).code === 'TOO_BIG') return res.status(413).json(errorBody('The runner’s images are too big for one file ({n} MB at most)', { n: RUNNER_FILES_MAX / 1024 / 1024 }));
        throw err;
      }
    });

    // Export one actor as JSON (GM).
    app.get('/api/actors/:id/export', requireGM, (req: Req, res: Res) => {
      const a = getState()!.actors[req.params.id];
      if (!a) return res.status(404).json(errorBody('Character not found'));
      res.setHeader('Content-Disposition', `attachment; filename="${slugify(a.name)}.json"`);
      res.json(a);
    });
  },
};

export default mod;
