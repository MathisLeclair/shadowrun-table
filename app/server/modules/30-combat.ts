// Bestiary (NPC templates) + combat / initiative tracker.
// Slices owned: state.bestiary, state.bestiaryRemoved, state.combat (see ARCHITECTURE.md).
import fs from 'node:fs';
import path from 'node:path';
import { rollInitiative, attr, ATTRS } from '../../shared/sr5.ts';
// deriveFull = derive() + modifiers of gear / qualities / implants (monitors, pain tolerance, matrix initiative dice — shared/modifiers.js).
import { deriveFull as derive, actorModifiers } from '../lib/modifiers.ts';
import { icInitiative, agentInitiative, matrixInitiative } from '../../shared/matrix.ts';
import { fillActorRefs } from '../lib/bookrefs.ts';
import { readBestiaryText, applyTemplateText } from '../lib/bestiary-lang.ts';
import { actorTradition } from '../lib/traditions.ts';
import { DRAIN_ATTRS, SPELL_CATEGORIES } from '../../shared/magic.ts';
import { uid, clamp, deepClone } from '../../shared/util.ts';
import { pruneExpired, PHASE_ACTION_BY_ID, PHASE_ACTION_TYPES, phaseUsage, overPhase, IN_COVER_STATUS, PRONE_STATUS, holdOn, stillActive, INTERRUPT_BY_ID, isFullDefense, fullDefenseChoices } from '../../shared/combat.ts';
import { maxSprints, sprintPerHit } from '../../shared/running.ts';
import { recordAction, combatTurnKey, turnRecord } from '../lib/combat-actions.ts';
import { vehicleOf } from '../lib/vehicles.ts';
import { controlOf, droneInitiative, vehicleDestroyed } from '../../shared/vehicles.ts';
import { nameTemplateItems, thrownGearToWeapons, performRoll } from './10-characters.ts';
import type {
  ActionContext, Actor, ActorId, ActorMagic, ActorTradition, CombatEntry, CombatState, Disposition, GameMap, GameView, I18nMessage, I18nParams, I18nParamValue,
  InitMode, InitOptions, MapId, PhaseActionType, Point, ServerModule, SessionUser, SpentAction, TableState, Template, Token, UserId,
} from '../../shared/types.ts';

/** Templates and their list items come from the GM UI, imports and seeds: unknown shape, sanitized field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;
/** Initiative of an entry: base + dice. */
type InitValue = { base: number; dice: number };

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
// unknown[]: membership tests on untrusted values.
const DISPOSITIONS: readonly unknown[] = ['pc', 'ally', 'neutral', 'hostile'];
const NPC_KINDS: readonly unknown[] = ['metahuman', 'critter', 'drone', 'ic', 'host', 'spirit', 'other'];
const INIT_MODES: readonly unknown[] = ['physical', 'astral', 'ar', 'cold', 'hot'];
/** Marks a translatable key for tools/i18n-check.ts (English in client/i18n/en/combat.json). */
const tk = (s: string): string => s;
const INIT_MODE_LABELS: Record<string, string> = { physical: tk('physical'), astral: tk('astral'), ar: tk('AR'), cold: tk('Cold-sim VR'), hot: tk('Hot-sim VR') };
// Tiles a token may stand on (see the tile legend). 'D' is handled separately (door state).
const PASSABLE = new Set(['.', ',', 's', 'e', 'g', 'r', 'x', 't', '_', 'h']);
const AUTHOR = 'Initiative';
const UNDO_MAX = 30;

// In-memory undo stacks for combat/prev, one per table state (not persisted: an undo across restarts is not needed).
const undoStacks = new WeakMap<TableState, CombatState[]>(); // state -> [combat snapshots]
function undoOf(state: TableState): CombatState[] {
  let s = undoStacks.get(state);
  if (!s) undoStacks.set(state, (s = [] as CombatState[]));
  return s;
}

// ---------------------------------------------------------------------------
// Sanitizing (templates come from the GM UI, imports and seeds)
// ---------------------------------------------------------------------------
const str = (v: unknown, max = 300): string => (v === undefined || v === null ? '' : String(v).slice(0, max));
const num = (v: unknown, d = 0, lo = -1e6, hi = 1e6): number => {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, lo, hi) : d;
};
const int = (v: unknown, d = 0, lo = -1e6, hi = 1e6): number => Math.round(num(v, d, lo, hi));
const isObj = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);

/** Keep only primitive values (and arrays of primitives / flat objects) from a list item. */
function cleanItem(o: Loose, prefix: string): Loose {
  const out: Loose = {};
  for (const [k, v] of Object.entries(o)) {
    if (k.length > 40) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 4000);
    else if (typeof v === 'number') {
      if (Number.isFinite(v)) out[k] = v;
    } else if (typeof v === 'boolean' || v === null) out[k] = v;
    else if (Array.isArray(v)) out[k] = v.filter((x) => ['string', 'number', 'boolean'].includes(typeof x)).slice(0, 100);
    else if (isObj(v)) {
      const flat: Loose = {};
      for (const [k2, v2] of Object.entries(v)) if (['string', 'number', 'boolean'].includes(typeof v2)) flat[k2] = typeof v2 === 'string' ? v2.slice(0, 1000) : v2;
      out[k] = flat;
    }
  }
  if (typeof out.id !== 'string' || !out.id) out.id = uid(prefix);
  out.name = str(out.name, 200);
  return out;
}
function cleanList(v: unknown, prefix: string, fix?: (it: Loose) => Loose): Loose[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const list: Loose[] = [];
  for (const raw of v.slice(0, 300)) {
    if (!isObj(raw)) continue;
    const it = cleanItem(raw, prefix);
    if (seen.has(it.id)) it.id = uid(prefix);
    seen.add(it.id);
    list.push(fix ? fix(it) : it);
  }
  return list;
}

/**
 * A template's tradition: a catalog reference (id, English or French name: packs and hand-written JSON) or the copy an
 * actor carries (bestiary/fromActor, the editor), kept as it is so a tradition customised in Chummer stays itself.
 */
function templateTradition(raw: unknown): ActorTradition | null {
  if (typeof raw === 'string') return actorTradition(raw);
  if (!isObj(raw)) return null;
  const name = str(raw.name, 120).trim();
  if (!name) return null;
  const out: ActorTradition = { name, drain: DRAIN_ATTRS.includes(raw.drain) ? raw.drain : null };
  if (raw.id) out.id = str(raw.id, 80);
  if (raw.nameFr) out.nameFr = str(raw.nameFr, 120);
  if (isObj(raw.spirits)) {
    const spirits = Object.fromEntries(SPELL_CATEGORIES.filter((k) => raw.spirits[k]).map((k) => [k, str(raw.spirits[k], 80)]));
    if (Object.keys(spirits).length) out.spirits = spirits;
  }
  if (raw.source) out.source = str(raw.source, 20);
  if (int(raw.page, 0, 0, 9999)) out.page = int(raw.page, 0, 0, 9999);
  return out;
}

/**
 * What a template keeps of `magic`: the tradition (it sets the Drain attribute and the spirits, SR5 p. 279), the grades
 * and the metamagics / echoes. Sustained spells are runtime (written by 47-magic on the actors): never on a template.
 */
function templateMagic(raw: unknown): ActorMagic | null {
  if (!isObj(raw)) return null;
  const out: ActorMagic = {};
  const tradition = templateTradition(raw.tradition);
  if (tradition) out.tradition = tradition;
  for (const k of ['initiation', 'submersion', 'extraPP'] as const) {
    const n = int(raw[k], 0, 0, 30);
    if (n) out[k] = n;
  }
  for (const k of ['metamagics', 'echoes'] as const) {
    const list = Array.isArray(raw[k]) ? raw[k].map((x: unknown) => str(x, 80).trim()).filter(Boolean).slice(0, 40) : [];
    if (list.length) out[k] = list;
  }
  return Object.keys(out).length ? out : null;
}

/** Normalize a template (tolerant: unknown primitive fields are kept). */
export function sanitizeTemplate(raw: unknown, { id }: { id?: string } = {}): Template {
  const t: Loose = isObj(raw) ? raw : {};
  const out: Loose = {};
  // Keep extra primitive top-level fields (forward compatible), then normalize the known ones.
  for (const [k, v] of Object.entries(t)) {
    if (['string', 'number', 'boolean'].includes(typeof v) && k.length <= 40) out[k] = typeof v === 'string' ? v.slice(0, 20000) : v;
  }
  out.id = id || (typeof t.id === 'string' && t.id ? t.id.slice(0, 80) : uid('tpl'));
  out.type = 'npc';
  out.name = str(t.name, 120).trim() || 'Unnamed NPC';
  out.folder = str(t.folder, 60).trim() || 'Divers';
  out.metatype = str(t.metatype, 40) || 'Humain';
  for (const k of ['concept', 'gender', 'portrait', 'color']) out[k] = str(t[k], k === 'portrait' ? 500 : 120);
  out.description = str(t.description, 20000);
  if (t.gmNotes) out.gmNotes = str(t.gmNotes, 20000);
  if (t.bio) out.bio = str(t.bio, 20000);
  out.disposition = DISPOSITIONS.includes(t.disposition) && t.disposition !== 'pc' ? t.disposition : 'hostile';

  const attrs = isObj(t.attributes) ? t.attributes : {};
  out.attributes = {};
  for (const k of ATTRS) {
    if (k === 'ESS') out.attributes.ESS = Math.round(num(attrs.ESS, 6, 0, 6) * 100) / 100;
    else if (k === 'MAG' || k === 'RES') {
      if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== '' && Number(attrs[k]) > 0) out.attributes[k] = int(attrs[k], 0, 0, 20);
    } else out.attributes[k] = int(attrs[k], k === 'EDG' ? 1 : 3, 0, 30);
  }
  out.augmented = {};
  if (isObj(t.augmented)) for (const k of ATTRS) if (Number(t.augmented[k])) out.augmented[k] = int(t.augmented[k], 0, -10, 10);
  out.initiative = { dice: int(t.initiative?.dice, 1, 1, 5), bonus: int(t.initiative?.bonus, 0, -20, 30) };
  if (isObj(t.monitors)) {
    const m: Loose = {};
    if (t.monitors.physical !== undefined && t.monitors.physical !== null && t.monitors.physical !== '') m.physical = int(t.monitors.physical, 10, 0, 60);
    if (t.monitors.stun !== undefined && t.monitors.stun !== null && t.monitors.stun !== '') m.stun = int(t.monitors.stun, 10, 0, 60);
    if (Object.keys(m).length) out.monitors = m;
  }
  out.skills = cleanList(t.skills, 'sk', (s) => {
    s.id = str(s.id || s.name, 60) || uid('sk');
    s.rating = int(s.rating, 0, 0, 20);
    if (!ATTRS.includes(s.attr)) s.attr = 'AGI';
    return s;
  });
  out.knowledge = cleanList(t.knowledge, 'k', (k) => ({ ...k, rating: int(k.rating, 0, 0, 20) }));
  out.qualities = cleanList(t.qualities, 'q', (q) => ({ ...q, karma: int(q.karma, 0, -100, 100), positive: q.positive !== false }));
  out.powers = cleanList(t.powers, 'p');
  out.spells = cleanList(t.spells, 's');
  out.weapons = cleanList(t.weapons, 'w', (w) => ({ ...w, kind: w.kind === 'melee' ? 'melee' : 'ranged', damage: str(w.damage, 40) }));
  out.armor = cleanList(t.armor, 'a', (a) => ({ ...a, rating: int(a.rating, 0, 0, 50), equipped: a.equipped !== false, stack: !!a.stack, ...(int(a.stackRating, 0, 0, 50) ? { stackRating: int(a.stackRating, 0, 0, 50) } : {}) }));
  out.augmentations = cleanList(t.augmentations, 'x', (x) => ({ ...x, essence: num(x.essence, 0, 0, 6) }));
  out.gear = cleanList(t.gear, 'g', (g) => ({ ...g, qty: int(g.qty, 1, 0, 9999) }));
  out.vehicles = cleanList(t.vehicles, 'v');
  out.knowledge = out.knowledge.filter((k: Loose) => k.name);
  if (isObj(t.matrix)) {
    out.matrix = {
      device: str(t.matrix.device, 120),
      rating: int(t.matrix.rating, 0, 0, 12),
      attack: int(t.matrix.attack, 0, 0, 20),
      sleaze: int(t.matrix.sleaze, 0, 0, 20),
      dataProcessing: int(t.matrix.dataProcessing, 0, 0, 20),
      firewall: int(t.matrix.firewall, 0, 0, 20),
      programs: Array.isArray(t.matrix.programs) ? t.matrix.programs.map((p: unknown) => str(p, 80)).filter(Boolean).slice(0, 40) : [],
    };
  }
  const vis = isObj(t.vision) ? t.vision : {};
  out.vision = {};
  if (vis.lowLight) out.vision.lowLight = true;
  if (vis.thermo) out.vision.thermo = true;
  if (Number(vis.darkRange) > 0) out.vision.darkRange = int(vis.darkRange, 0, 0, 60);
  const npc = isObj(t.npc) ? t.npc : {};
  out.npc = {
    professionalRating: int(npc.professionalRating, 0, 0, 7),
    grunt: !!npc.grunt,
    kind: NPC_KINDS.includes(npc.kind) ? npc.kind : 'metahuman',
    initMode: INIT_MODES.includes(npc.initMode) ? npc.initMode : 'physical',
    tactics: str(npc.tactics, 20000),
    loot: str(npc.loot, 20000),
    // PAN on the Matrix of the NPCs spawned from it: online = absent, as on the actors (45-matrix).
    ...(npc.pan === 'silent' || npc.pan === 'offline' ? { pan: npc.pan } : {}),
  };
  const magic = templateMagic(t.magic);
  if (magic) out.magic = magic;
  if (Array.isArray(t.tags)) out.tags = t.tags.map((x: unknown) => str(x, 40)).filter(Boolean).slice(0, 20);
  fillActorRefs(out); // 📖 rulebook references of the items (catalog id / name), shown in the stat blocks
  nameTemplateItems(out); // names and categories in both languages, English stored
  return out as Template;
}

/** Template → runtime NPC actor (deep copy, fresh condition). */
function actorFromTemplate(tpl: Template, { id, name, hidden }: { id: string; name: string; hidden?: unknown }): Actor {
  const a: Loose = deepClone(tpl);
  delete a.folder;
  delete a.description;
  delete a.tags;
  a.id = id;
  a.type = 'npc';
  a.templateId = tpl.id;
  a.name = name;
  a.gmNotes = [tpl.gmNotes, tpl.description].filter(Boolean).join('\n\n');
  a.condition = { physical: 0, stun: 0, overflow: 0 };
  a.edge = { current: Number(tpl.attributes?.EDG) || 0 };
  for (const k of ['skills', 'knowledge', 'qualities', 'powers', 'spells', 'weapons', 'armor', 'augmentations', 'gear', 'vehicles', 'contacts', 'sins', 'history']) {
    if (!Array.isArray(a[k])) a[k] = [];
  }
  a.karma = 0;
  a.karmaTotal = 0;
  a.nuyen = 0;
  a.streetCred = 0;
  a.notoriety = 0;
  a.publicAwareness = 0;
  a.hidden = !!hidden;
  thrownGearToWeapons(a, uid); // grenades / Molotovs listed as gear in the template: throwable weapons
  return a as Actor;
}

/** Runtime actor → template (used by bestiary/fromActor). */
function templateFromActor(actor: Actor): Loose {
  const t: Loose = deepClone(actor);
  for (const k of ['id', 'type', 'templateId', 'condition', 'edge', 'history', 'runs', 'training', 'player', 'retired', 'hidden', 'karma', 'karmaTotal', 'nuyen', 'streetCred', 'notoriety', 'publicAwareness', 'contacts', 'sins', 'lifestyle', 'lifestyles']) delete t[k];
  if (actor.gmNotes) t.description = actor.gmNotes;
  delete t.gmNotes;
  return t;
}

// ---------------------------------------------------------------------------
// Map helpers (spawn placement)
// ---------------------------------------------------------------------------
function cellPassable(map: GameMap, x: number, y: number): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= (map.width || 0) || y >= (map.height || 0)) return false;
  const ch = (map.tiles?.[y] || '')[x] ?? ' ';
  if (ch === 'D') {
    const door = (map.doors || []).find((d) => d.x === x && d.y === y);
    return !door || door.state === 'open';
  }
  return PASSABLE.has(ch);
}

function occupiedCells(map: GameMap): Set<string> {
  const occ = new Set<string>();
  for (const t of map.tokens || []) {
    const size = Math.max(1, Number(t.size) || 1);
    for (let dx = 0; dx < size; dx++) for (let dy = 0; dy < size; dy++) occ.add(`${t.x + dx},${t.y + dy}`);
  }
  return occ;
}

/**
 * Nearest free passable cell around (x, y). First a flood fill from the start cell (so a group stays in
 * the same room), then a ring ("spiral") search over the whole map as a fallback.
 */
export function findFreeCell(map: GameMap, x: unknown, y: unknown, occ: Set<string>): Point | null {
  const W = map.width || 0;
  const H = map.height || 0;
  if (!W || !H) return null;
  let sx = Number.isFinite(Number(x)) ? Math.round(Number(x)) : Math.floor(W / 2);
  let sy = Number.isFinite(Number(y)) ? Math.round(Number(y)) : Math.floor(H / 2);
  sx = clamp(sx, 0, W - 1);
  sy = clamp(sy, 0, H - 1);
  const free = (cx: number, cy: number) => cellPassable(map, cx, cy) && !occ.has(`${cx},${cy}`);
  if (cellPassable(map, sx, sy)) {
    const seen = new Set([`${sx},${sy}`]);
    const queue: Array<[number, number]> = [[sx, sy]];
    for (let i = 0; i < queue.length && i < 20000; i++) {
      const [cx, cy] = queue[i];
      if (free(cx, cy)) return { x: cx, y: cy };
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nx = cx + dx;
        const ny = cy + dy;
        const k = `${nx},${ny}`;
        if (seen.has(k) || !cellPassable(map, nx, ny)) continue;
        // No diagonal squeeze between two blocking cells.
        if (dx && dy && !cellPassable(map, cx + dx, cy) && !cellPassable(map, cx, cy + dy)) continue;
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
  }
  const maxR = Math.max(W, H);
  for (let r = 0; r <= maxR; r++) {
    const ring: Array<[number, number, number]> = [];
    for (let cx = sx - r; cx <= sx + r; cx++) {
      for (let cy = sy - r; cy <= sy + r; cy++) {
        if (Math.max(Math.abs(cx - sx), Math.abs(cy - sy)) !== r) continue;
        ring.push([cx, cy, (cx - sx) ** 2 + (cy - sy) ** 2]);
      }
    }
    ring.sort((a, b) => a[2] - b[2]);
    for (const [cx, cy] of ring) if (free(cx, cy)) return { x: cx, y: cy };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Combat helpers
// ---------------------------------------------------------------------------
/**
 * Matrix entries without a sheet of their own (added and kept in sync by the matrix module, 45-matrix.js):
 * kind 'ic' { hostId, icId } (initiative Host Rating × 2 + 4D6) and kind 'agent' { ownerId = the decker's actor id }
 * (Data Processing + Rating + 4D6). They roll automatically like NPCs and are never wounded.
 */
export const isVirtual = (e: { kind?: string } | null | undefined): boolean => e?.kind === 'ic' || e?.kind === 'agent' || e?.kind === 'drone';
/** Actor controlling an entry (an agent belongs to its decker). */
const ownerActorId = (e: CombatEntry | null | undefined): ActorId | null => e?.actorId || e?.ownerId || null;
function virtualInit(state: TableState, e: CombatEntry): InitValue | null {
  if (e.kind === 'drone') {
    // A vehicle on autopilot (34-vehicles): Pilot × 2 + 4D6 (SR5 p. 270).
    const v = vehicleOf(state.actors?.[e.ownerId as ActorId], e.vehicleId);
    return v ? droneInitiative(v) : null;
  }
  if (e.kind === 'ic') {
    const host = state.matrix?.hosts?.[e.hostId as string];
    return host && (host.ic || []).some((x) => x.id === e.icId) ? icInitiative(host) : null;
  }
  const actor = state.actors?.[e.ownerId as ActorId];
  const persona = state.matrix?.personas?.[e.ownerId as ActorId];
  return actor && persona?.agent ? agentInitiative(actor, persona) : null;
}
/**
 * Hooks other modules register (matrix, healing, gear effects): fn(ctx, combat, event: 'start'|'add'|'newTurn'|'end'). 'end' gets the
 * fight that just ended (combat/end). Errors are logged, never thrown.
 */
export type CombatHookEvent = 'start' | 'add' | 'newTurn' | 'end';
export type CombatHook = (ctx: ActionContext, c: CombatState, event: CombatHookEvent) => void;
export const combatHooks: CombatHook[] = [];
function runHooks(ctx: ActionContext, c: CombatState, event: CombatHookEvent): void {
  for (const fn of combatHooks) {
    try {
      fn(ctx, c, event);
    } catch (err) {
      console.error('[combat] hook:', (err as Error).message);
    }
  }
}

function emptyCombat(): CombatState {
  return { active: false, mapId: null, round: 1, pass: 1, turn: -1, currentId: null, entries: [] };
}

function combatOf(ctx: ActionContext, { requireActive = true }: { requireActive?: boolean } = {}): CombatState {
  const c = ctx.state.combat;
  if (requireActive && !c?.active) ctx.fail('No combat in progress');
  return c;
}

function getEntry(ctx: ActionContext, c: CombatState, entryId: unknown): CombatEntry {
  const e = c.entries.find((x) => x.id === entryId);
  if (!e) ctx.fail('Participant not found');
  return e;
}

function requireOwner(ctx: ActionContext, e: CombatEntry): void {
  if (ctx.isGM) return;
  const id = ownerActorId(e);
  if (e.hidden || !id || !ctx.owns(id)) ctx.fail('That is not your character');
}

function isPC(state: TableState, e: CombatEntry): boolean {
  return state.actors[e.actorId as ActorId]?.type === 'pc';
}

/** Can this entry act right now (in the current pass)? */
function canAct(e: CombatEntry): boolean {
  return !e.out && !e.down && !e.toRoll && !e.acted && !e.delayed && e.score > 0;
}

function initFor(actor: Actor, mode: unknown, state: TableState): InitValue {
  const d = derive(actor);
  // A decker online in VR: the deck's Data Processing as configured (programs, IC penalties) + INT, modifiers' extra dice.
  const persona = state?.matrix?.personas?.[actor.id];
  if ((mode === 'cold' || mode === 'hot') && persona && actor.matrix) {
    const m = matrixInitiative(actor, persona, mode, actorModifiers(actor));
    return { base: m.base, dice: m.dice };
  }
  switch (mode) {
    case 'astral':
      return d.astralInitiative;
    case 'ar':
      return { base: d.initiative.base, dice: d.initiative.dice };
    case 'cold':
      return d.matrixInitiative.cold;
    case 'hot':
      return d.matrixInitiative.hot;
    default:
      return d.initiative;
  }
}

function isIncapacitated(actor: Actor | null | undefined): boolean {
  if (!actor) return false;
  const d = derive(actor);
  const c = actor.condition || {};
  return (d.physicalMonitor > 0 && (c.physical || 0) >= d.physicalMonitor) || (d.stunMonitor > 0 && (c.stun || 0) >= d.stunMonitor);
}

/** Apply wound modifier changes to scores (SR5: wound modifiers apply to the initiative score) and refresh 'down'. */
function syncActors(state: TableState, c: CombatState): void {
  for (const e of c.entries) {
    if (isVirtual(e)) {
      e.down = e.kind === 'drone' ? vehicleDestroyed(vehicleOf(state.actors?.[e.ownerId as ActorId], e.vehicleId)) : false;
      continue;
    }
    const actor = state.actors[e.actorId as ActorId];
    if (!actor) {
      e.out = true;
      continue;
    }
    e.down = isIncapacitated(actor);
    if (e.toRoll) continue;
    const wm = derive(actor).woundModifier;
    if (wm !== (e.wound || 0)) {
      const delta = wm - (e.wound || 0);
      e.score += delta;
      e.total = (e.total || 0) + delta;
      e.wound = wm;
    }
  }
}

function sortEntries(state: TableState, c: CombatState): void {
  const val = (e: CombatEntry, k: string): number => attr(state.actors[e.actorId as ActorId], k);
  c.entries.sort((a, b) => {
    if (!!a.toRoll !== !!b.toRoll) return a.toRoll ? 1 : -1;
    if (!!a.out !== !!b.out) return a.out ? 1 : -1;
    if (!!a.seized !== !!b.seized) return a.seized ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    const edg = val(b, 'EDG') - val(a, 'EDG');
    if (edg) return edg;
    const rea = val(b, 'REA') - val(a, 'REA');
    if (rea) return rea;
    return String(a.name).localeCompare(String(b.name), 'fr');
  });
  const idx = c.entries.findIndex((e) => e.id === c.currentId);
  if (idx < 0) c.currentId = null;
  c.turn = idx;
}

/** Take the cost of an interrupt off an entry's score: counted on its action list, logged. */
function payInitiative(ctx: ActionContext, c: CombatState, e: CombatEntry, n: number, label: string, how: { auto?: boolean; actionId?: string }): SpentAction | null {
  syncActors(ctx.state, c);
  e.score -= n;
  e.adjust = (e.adjust || 0) - n;
  const rec = recordAction(ctx, { entryId: e.id }, { type: 'interrupt', label: { t: label }, cost: n, ...how });
  logCombat(ctx, tk('{name}: {label} ({delta} initiative → {score})'), { name: e.name, label: { t: label }, delta: `-${n}`, score: e.score }, { gmOnly: !!e.hidden });
  sortEntries(ctx.state, c);
  return rec?.action || null;
}

/**
 * Pay an initiative cost (interrupt actions, R&G Finishing Move…) for an actor in the running combat: score − cost, logged.
 * Returns the new score, or null when the actor is not in an active combat (nothing to pay). `label` = French key.
 */
export function spendInitiative(ctx: ActionContext, actorId: ActorId, cost: unknown, label: string): number | null {
  const c = ctx.state.combat;
  const n = Math.max(0, Math.round(Number(cost) || 0));
  if (!c?.active || !n) return null;
  const e = c.entries.find((x) => x.actorId === actorId && !x.out);
  if (!e || e.toRoll) return null;
  payInitiative(ctx, c, e, n, label, { auto: true });
  return e.score;
}

/**
 * Lower an actor's Initiative Score without it being an action of theirs (Shake Up, SR5 p. 196). Returns the new score, or null
 * outside combat. Below 0, the actor loses its last Action Phase of the pass (log note).
 */
export function loseInitiative(ctx: ActionContext, actorId: ActorId, cost: unknown, label: string): number | null {
  const c = ctx.state.combat;
  const n = Math.max(0, Math.round(Number(cost) || 0));
  if (!c?.active || !n) return null;
  const e = c.entries.find((x) => x.actorId === actorId && !x.out);
  if (!e || e.toRoll) return null;
  syncActors(ctx.state, c);
  e.score -= n;
  e.adjust = (e.adjust || 0) - n;
  logCombat(ctx, tk('{name}: {label} ({delta} initiative → {score})'), { name: e.name, label: { t: label }, delta: `-${n}`, score: e.score }, { gmOnly: !!e.hidden });
  sortEntries(ctx.state, c);
  return e.score;
}

export { combatTurnKey };

function ownersOf(state: TableState, actorId: ActorId | null): UserId[] {
  return Object.values(state.users || {})
    .filter((u) => (u.characterIds || []).includes(actorId as ActorId))
    .map((u) => u.id);
}

/** Combat log entry: `key` = French text with {placeholders} (translated by the client), `params` = named values. */
function logCombat(ctx: ActionContext, key: string, params?: I18nParams, { gmOnly = false }: { gmOnly?: boolean } = {}): void {
  ctx.log({ kind: 'combat', author: AUTHOR, userId: ctx.user.id, i18n: { key, params }, ...(gmOnly ? { gmOnly: true } : {}) });
}

function setCurrent(ctx: ActionContext, c: CombatState, entry: CombatEntry | null): void {
  c.currentId = entry ? entry.id : null;
  sortEntries(ctx.state, c);
  if (!entry) return;
  const owners = ownersOf(ctx.state, ownerActorId(entry));
  if (owners.length) ctx.emitTo(owners, 'sfx', { id: 'notify' });
}

function firstActable(state: TableState, c: CombatState): CombatEntry | null {
  sortEntries(state, c);
  return c.entries.find(canAct) || null;
}

/** Roll initiative for one entry (mode from the entry, Blitz = 5D6). */
function doRoll(ctx: ActionContext, c: CombatState, e: CombatEntry, { blitz = false }: { blitz?: boolean } = {}): CombatEntry {
  let base: number;
  let dice: number;
  let wm = 0;
  let actor: Actor | null = null;
  if (isVirtual(e)) {
    const ini = virtualInit(ctx.state, e);
    if (!ini) ctx.fail('This participant has no sheet');
    ({ base, dice } = ini);
  } else {
    actor = ctx.state.actors[e.actorId as ActorId];
    if (!actor) ctx.fail('This participant has no sheet');
    const mode = INIT_MODES.includes(e.mode) ? e.mode : 'physical';
    ({ base, dice } = initFor(actor, mode, ctx.state));
    wm = derive(actor).woundModifier;
  }
  const nd = blitz ? 5 : dice;
  const r = rollInitiative(base, nd);
  e.base = base;
  e.dice = nd;
  e.rolls = r.rolls;
  e.wound = wm;
  e.adjust = 0;
  e.blitz = !!blitz;
  e.total = r.total + wm;
  e.score = e.total! - 10 * ((c.pass || 1) - 1);
  e.toRoll = false;
  e.down = actor ? isIncapacitated(actor) : e.kind === 'drone' ? !!e.down : false;
  return e;
}

/** Initiative roll detail as a translatable value { t, params } (French: « 14 — 8 + 2D6 (3, 3) · -1 blessures »). */
function rollText(e: CombatEntry): I18nMessage {
  // base / dice / total are set once the entry has rolled (rollText is only called then).
  let detail: I18nMessage = { t: tk('{base} + {dice}D6 ({rolls})'), params: { base: e.base as number, dice: e.dice as number, rolls: (e.rolls || []).join(', ') } };
  const add = (part: I18nParamValue) => (detail = { t: '{a} · {b}', params: { a: detail, b: part } });
  if (e.wound) add({ t: '{n} wounds', params: { n: e.wound } });
  if (e.mode && e.mode !== 'physical') add({ t: INIT_MODE_LABELS[e.mode] });
  if (e.blitz) add('Blitz');
  return { t: '{total} — {detail}', params: { total: e.total as number, detail } };
}
/** "Name 12, Other 9" (names and numbers only, no translation needed). */
const scoreList = (entries: CombatEntry[], withRolls = false): string => entries.map((e) => (withRolls ? `${e.name} ${e.total} [${e.rolls!.join(',')}]` : `${e.name} ${e.total}`)).join(', ');

/** Once nobody is waiting to roll, the first actor gets the turn. */
function maybeAutoStart(ctx: ActionContext, c: CombatState): void {
  if (!c.active || c.currentId) return;
  const live = c.entries.filter((e) => !e.out && !e.down);
  if (!live.length || live.some((e) => e.toRoll)) return;
  const first = firstActable(ctx.state, c);
  if (first) {
    setCurrent(ctx, c, first);
    logCombat(ctx, tk('Turn {round}: {name} acts first.'), { round: c.round, name: first.name }, { gmOnly: !!first.hidden });
  }
}

function makeEntry(state: TableState, actor: Actor, token: Token | null): CombatEntry {
  const pc = actor.type === 'pc';
  return {
    id: uid('ini'),
    actorId: actor.id,
    tokenId: token?.id || null,
    name: token?.name || actor.name,
    kind: pc ? 'pc' : 'npc',
    disposition: token?.disposition || (pc ? 'pc' : 'hostile'),
    base: 0,
    dice: 0,
    rolls: [],
    total: 0,
    score: 0,
    wound: 0,
    adjust: 0,
    spent: [],
    acted: false,
    delayed: false,
    hidden: !!(token ? token.hidden : !pc && actor.hidden),
    out: false,
    down: isIncapacitated(actor),
    toRoll: true,
    seized: false,
    blitz: false,
    mode: INIT_MODES.includes(actor.npc?.initMode) ? actor.npc!.initMode : 'physical',
  };
}

/** Initiative entry of a vehicle on autopilot (kind 'drone', rolled like an NPC), null for a driven vehicle. From its token, or without one (id null: a chase). */
function droneEntry(state: TableState, owner: Actor, token: Pick<Token, 'vehicleId' | 'name' | 'hidden'> & { id: string | null; disposition?: Token['disposition'] }): CombatEntry | null {
  const v = vehicleOf(owner, token.vehicleId);
  if (!v || controlOf(v) !== 'auto') return null;
  return {
    id: uid('ini'), actorId: null, tokenId: token.id, kind: 'drone', ownerId: owner.id, vehicleId: v.id, name: token.name || v.name,
    disposition: token.disposition || (owner.type === 'pc' ? 'ally' : 'hostile'), base: 0, dice: 0, rolls: [], total: 0, score: 0, wound: 0, adjust: 0,
    spent: [], acted: false, delayed: false, hidden: !!token.hidden, out: false, down: vehicleDestroyed(v), toRoll: true, seized: false, blitz: false, mode: 'physical',
  };
}

/** A vehicle to add without a token (addEntries). */
export type AutopilotEntry = { actorId: ActorId; vehicleId: string; hidden?: boolean };

/** Add entries for tokens/actors. NPCs are rolled immediately; PCs are « à lancer ». */
/** Add tokens / actors to a fight (used by 47-magic for spirits joining combat). */
export function addEntries(ctx: ActionContext, c: CombatState, { tokenIds, actorIds, vehicles, rollNpcs = true }: { tokenIds?: unknown; actorIds?: unknown; vehicles?: AutopilotEntry[]; rollNpcs?: boolean }): CombatEntry[] {
  const state = ctx.state;
  const added: CombatEntry[] = [];
  const has = (tok: Token | null, actorId?: ActorId) => c.entries.some((e) => (tok ? e.tokenId === tok.id : !e.tokenId && e.actorId === actorId));
  const findToken = (tid: unknown): Token | null => {
    const preferred = c.mapId && state.maps?.[c.mapId];
    const t = preferred && (preferred.tokens || []).find((x) => x.id === tid);
    if (t) return t;
    for (const m of Object.values(state.maps || {})) {
      const found = (m.tokens || []).find((x) => x.id === tid);
      if (found) return found;
    }
    return null;
  };
  for (const tid of Array.isArray(tokenIds) ? tokenIds.slice(0, 200) : []) {
    const tok = findToken(tid);
    if (!tok || !tok.actorId || !state.actors[tok.actorId] || has(tok)) continue;
    if (tok.vehicleId) {
      // A vehicle token acts through its driver; only a vehicle on autopilot has its own initiative (SR5 p. 270), and a
      // swarm acts as one drone (Rigger 5.0 p. 31): one entry for all its drones.
      const sw = vehicleOf(state.actors[tok.actorId], tok.vehicleId)?.swarm;
      if (sw && c.entries.some((x) => x.kind === 'drone' && !x.out && x.ownerId === tok.actorId && vehicleOf(state.actors[tok.actorId], x.vehicleId)?.swarm === sw)) continue;
      if (c.entries.some((x) => x.kind === 'drone' && !x.tokenId && x.vehicleId === tok.vehicleId)) continue; // already in through the chase
      const e = droneEntry(state, state.actors[tok.actorId], tok);
      if (e) {
        c.entries.push(e);
        added.push(e);
      }
      continue;
    }
    const e = makeEntry(state, state.actors[tok.actorId], tok);
    c.entries.push(e);
    added.push(e);
  }
  for (const aid of Array.isArray(actorIds) ? actorIds.slice(0, 200) : []) {
    const actor = state.actors[aid];
    if (!actor || has(null, aid)) continue;
    const e = makeEntry(state, actor, null);
    c.entries.push(e);
    added.push(e);
  }
  // Vehicles of a chase, without a token: those on autopilot that have no entry yet (34-vehicles).
  for (const x of vehicles || []) {
    const owner = state.actors[x.actorId];
    const sw = vehicleOf(owner, x.vehicleId)?.swarm;
    if (!owner || c.entries.some((y) => y.kind === 'drone' && (y.vehicleId === x.vehicleId || (sw && !y.out && y.ownerId === owner.id && vehicleOf(owner, y.vehicleId)?.swarm === sw)))) continue;
    const e = droneEntry(state, owner, { id: null, vehicleId: x.vehicleId, name: '', hidden: !!x.hidden });
    if (!e) continue;
    c.entries.push(e);
    added.push(e);
  }
  const npcRolls: CombatEntry[] = [];
  for (const e of added) {
    if (rollNpcs && e.kind !== 'pc') {
      doRoll(ctx, c, e);
      npcRolls.push(e);
    }
  }
  if (npcRolls.length) logCombat(ctx, tk('NPC initiative: {list}'), { list: scoreList(npcRolls) }, { gmOnly: true });
  sortEntries(state, c);
  return added;
}

function pushUndo(ctx: ActionContext, c: CombatState): void {
  const stack = undoOf(ctx.state);
  stack.push(deepClone(c));
  if (stack.length > UNDO_MAX) stack.shift();
}

/** New combat turn: everybody rerolls (NPCs automatically, PCs « à lancer »). */
function newCombatTurn(ctx: ActionContext, c: CombatState): void {
  c.round = (c.round || 1) + 1;
  c.pass = 1;
  c.currentId = null;
  const npcRolls: CombatEntry[] = [];
  for (const e of c.entries) {
    e.acted = false;
    e.delayed = false;
    e.seized = false;
    e.blitz = false;
    e.adjust = 0;
    e.spent = [];
    delete e.ranPass; // running (and sprinting) lasts until the end of the Combat Turn
    delete e.sprint;
    if (e.kind === 'pc' || isPC(ctx.state, e)) {
      e.toRoll = true;
      e.score = 0;
      e.total = 0;
      e.rolls = [];
    } else if (isVirtual(e) ? !e.out && virtualInit(ctx.state, e) : ctx.state.actors[e.actorId as ActorId]) {
      doRoll(ctx, c, e);
      npcRolls.push(e);
    }
  }
  logCombat(ctx, tk('— Combat turn {round} — roll initiative!'), { round: c.round });
  runHooks(ctx, c, 'newTurn'); // an alerted host launches one IC per Combat Turn (matrix module)
  pruneExpired(ctx.state, ctx.now); // explosion markers of the last turn, afflictions that ran out (shared/combat.js)
  if (npcRolls.length) logCombat(ctx, tk('NPC initiative: {list}'), { list: scoreList(npcRolls) }, { gmOnly: true });
  sortEntries(ctx.state, c);
  const waiting = c.entries.filter((e) => e.toRoll && !e.out && !e.down);
  for (const e of waiting) {
    const owners = ownersOf(ctx.state, e.actorId);
    if (owners.length) ctx.emitTo(owners, 'sfx', { id: 'notify' });
  }
  maybeAutoStart(ctx, c);
}

/** Move to the next actor (marks the current one as having acted unless markActed=false). */
function advance(ctx: ActionContext, c: CombatState, { markActed = true }: { markActed?: boolean } = {}): void {
  const cur = c.entries.find((e) => e.id === c.currentId);
  if (cur && markActed) {
    cur.acted = true;
    cur.delayed = false;
  }
  let next = firstActable(ctx.state, c);
  if (!next) {
    const anotherPass = c.entries.some((e) => !e.out && !e.down && !e.toRoll && e.score - 10 > 0);
    if (anotherPass) {
      c.pass += 1;
      for (const e of c.entries) {
        if (!e.toRoll) e.score -= 10;
        e.acted = false;
        e.delayed = false;
        e.spent = []; // a new Action Phase: 1 Free + 2 Simple or 1 Complex again
      }
      logCombat(ctx, tk('Initiative pass {n}'), { n: c.pass });
      next = firstActable(ctx.state, c);
    } else {
      newCombatTurn(ctx, c);
      return;
    }
  }
  setCurrent(ctx, c, next);
}

// ---------------------------------------------------------------------------
// Matrix entries API (used by 45-matrix.js)
// ---------------------------------------------------------------------------
/**
 * Add a Matrix entry to the running combat, or bring it back in. Rolled at once (IC / agent initiative).
 * spec = { kind: 'ic'|'agent', key (stable: 'ic:<hostId>:<icId>' / 'agent:<actorId>'), name (French), nameI18n?: { t, params },
 *          hostId?, icId?, ownerId?, disposition }. Returns the entry, or null without an active combat.
 */
/** A Matrix entry to add / bring back (IC, agent). */
export type VirtualEntrySpec = {
  kind: 'ic' | 'agent';
  key: string;
  name: string;
  nameI18n?: I18nMessage;
  hostId?: string;
  icId?: string;
  ownerId?: ActorId;
  disposition?: Disposition;
};
export function upsertVirtualEntry(ctx: ActionContext, spec: VirtualEntrySpec): CombatEntry | null {
  const c = ctx.state.combat;
  if (!c?.active || !isVirtual(spec)) return null;
  let e: CombatEntry | undefined = c.entries.find((x) => x.matrixKey === spec.key);
  if (e && !e.out) {
    e.name = spec.name;
    if (spec.nameI18n) e.nameI18n = spec.nameI18n;
    return e;
  }
  if (!e) {
    e = {
      id: uid('ini'), actorId: null, tokenId: null, kind: spec.kind, matrixKey: spec.key, name: spec.name,
      ...(spec.nameI18n ? { nameI18n: spec.nameI18n } : {}),
      ...(spec.kind === 'ic' ? { hostId: spec.hostId, icId: spec.icId } : { ownerId: spec.ownerId }),
      disposition: spec.disposition || (spec.kind === 'ic' ? 'hostile' : 'ally'),
      base: 0, dice: 0, rolls: [], total: 0, score: 0, wound: 0, adjust: 0, spent: [], acted: false, delayed: false,
      hidden: false, out: false, down: false, toRoll: true, seized: false, blitz: false, mode: 'physical',
    };
    c.entries.push(e);
  }
  e.out = false;
  e.acted = false;
  e.delayed = false;
  doRoll(ctx, c, e);
  logCombat(ctx, tk('{name} joins the initiative ({roll}).'), { name: e.nameI18n || e.name, roll: rollText(e) });
  sortEntries(ctx.state, c);
  maybeAutoStart(ctx, c);
  return e;
}

/** Take a Matrix entry out of the order (IC crashed or withdrawn, agent unloaded, decker left the host). */
export function setVirtualOut(ctx: ActionContext, key: string): void {
  const c = ctx.state.combat;
  if (!c?.active) return;
  const e = c.entries.find((x) => x.matrixKey === key);
  if (!e || e.out) return;
  e.out = true;
  if (c.currentId === e.id) advance(ctx, c, { markActed: false });
  else sortEntries(ctx.state, c);
}

/** End the turn of `entryId` when it is the current one (« Agir et passer » of an IC). Returns true when the turn moved. */
export function endTurnOf(ctx: ActionContext, entryId: unknown): boolean {
  const c = ctx.state.combat;
  if (!c?.active || !entryId || c.currentId !== entryId) return false;
  syncActors(ctx.state, c);
  pushUndo(ctx, c);
  advance(ctx, c);
  return true;
}

// ---------------------------------------------------------------------------
// Action counter (SR5 p. 163; recording: server/lib/combat-actions.ts)
// ---------------------------------------------------------------------------
const SPEND_TYPES: readonly unknown[] = ['free', 'simple', 'complex'];
/** Category in a log sentence (« Take aim (Simple Action) »). */
const TYPE_LOG_LABELS: Record<PhaseActionType, string> = { free: tk('Free Action'), simple: tk('Simple Action'), complex: tk('Complex Action'), interrupt: tk('Interrupt Action') };

/** Recompute the over-budget flags after an action was taken back (replays the list in order). */
function reflagSpent(list: SpentAction[]): void {
  const done: SpentAction[] = [];
  for (const a of list) {
    if (a.type !== 'interrupt' && overPhase(phaseUsage(done), a.type, !!a.attack)) a.over = true;
    else delete a.over;
    done.push(a);
  }
}

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------
// Action payloads (players' fields are checked in the handlers).
type TemplateCreatePayload = { template?: unknown; folder?: string };
type TemplateUpdatePayload = { templateId?: string; patch?: unknown };
type TemplateIdPayload = { templateId?: string };
type FromActorPayload = { actorId?: ActorId; folder?: string; name?: string };
type TemplateImportPayload = { templates?: unknown; overwrite?: boolean };
type RenameFolderPayload = { from?: string; to?: unknown };
type SpawnPayload = {
  templateId?: string;
  mapId?: MapId | null;
  x?: unknown;
  y?: unknown;
  count?: unknown;
  hidden?: boolean;
  name?: unknown;
  disposition?: Disposition;
  addToCombat?: boolean;
};
type CombatStartPayload = { mapId?: MapId | null; includeMapTokens?: boolean; rollNpcs?: boolean; force?: boolean };
type CombatAddPayload = { tokenIds?: unknown; actorIds?: unknown };
type EntryPayload = { entryId?: string };
type CombatRollPayload = { entryId?: string; blitz?: boolean };
type RollAllPayload = { npcOnly?: boolean; reroll?: boolean };
type SetScorePayload = { entryId?: string; score?: unknown };
type InterruptPayload = { entryId?: string; interrupt?: unknown };
type AdjustPayload = { entryId?: string; delta?: unknown; label?: unknown };
type SetModePayload = { entryId?: string; mode?: InitMode };
type RevealPayload = { entryId?: string; token?: boolean };
type SetOutPayload = { entryId?: string; out?: boolean };
type SpendPayload = { entryId?: string; actionId?: unknown; type?: unknown; label?: unknown };
type UnspendPayload = { entryId?: string; actionId?: unknown };

/** The token of an entry on the fight's map. */
function entryToken(ctx: ActionContext, c: CombatState, e: CombatEntry): Token | undefined {
  const map = c.mapId ? ctx.state.maps?.[c.mapId] : null;
  return (map?.tokens || []).find((t) => (e.tokenId ? t.id === e.tokenId : !!e.actorId && t.actorId === e.actorId && !t.vehicleId));
}
/** Put the entry's token on the ground or back up. Returns false when nothing changed (no token, already so). */
function setProne(ctx: ActionContext, c: CombatState, e: CombatEntry, on: boolean): boolean {
  const tok = entryToken(ctx, c, e);
  if (!tok || (tok.status || []).includes(PRONE_STATUS) === on) return false;
  const status = (tok.status || []).filter((x) => x !== PRONE_STATUS);
  tok.status = on ? [...status, PRONE_STATUS] : status;
  return true;
}
/**
 * Stand Up (SR5 p. 166): the token is no longer prone. A wounded character first needs a Body + Willpower (2) test, wound
 * modifiers applied (SR5 p. 166, Run & Gun p. 110); on a failure it stays down (the action is spent). Returns true once up.
 */
function standUp(ctx: ActionContext, c: CombatState, e: CombatEntry): boolean {
  const tok = entryToken(ctx, c, e);
  if (!tok || !(tok.status || []).includes(PRONE_STATUS)) return false;
  const actor = e.actorId ? ctx.state.actors[e.actorId] : null;
  if (actor && derive(actor).woundModifier < 0) {
    const roll = performRoll(ctx, {
      actorId: actor.id, attr: 'BOD', attr2: 'WIL', label: 'Stand up', limit: null, ...(e.hidden && ctx.isGM ? { secret: true } : {}),
    }, { logExtra: { labelI18n: { key: tk('Stand up (BOD + WIL, threshold 2)') } } });
    if (roll.hits < 2) {
      logCombat(ctx, tk('{name} fails to stand up ({n} hit(s), threshold 2): still prone.'), { name: e.name, n: roll.hits }, { gmOnly: !!e.hidden });
      return false;
    }
  }
  return setProne(ctx, c, e, false);
}

/** Why this character cannot sprint now (SR5 p. 162; Slowed: Run & Gun p. 112), or null. */
function sprintBlock(ctx: ActionContext, c: CombatState, e: CombatEntry, actor: Actor): [string, I18nParams] | null {
  if ((actor.afflictions || []).some((a) => a?.kind === 'slowed' && stillActive(a.until, c, ctx.now))) return [tk('{name} is slowed: no Sprint'), { name: e.name }];
  const max = maxSprints(Number((actor.skills || []).find((s) => s.id === 'running')?.rating) || 0);
  return (e.sprint?.tests || 0) >= max ? [tk('{name} cannot sprint again this Combat Turn (half the Running skill: {n})'), { name: e.name, n: max }] : null;
}
/**
 * Sprint (SR5 p. 162): Running + STR [Physical], each hit adds 2 m (dwarfs, trolls: 1 m) to the Run rate of this Combat Turn
 * (20-maps doMove). The character is sprinting until its end: +4 to defend (shared/running.ts).
 */
function sprint(ctx: ActionContext, e: CombatEntry, actor: Actor): void {
  const roll = performRoll(ctx, { actorId: actor.id, skillId: 'running', label: 'Sprint', ...(e.hidden && ctx.isGM ? { secret: true } : {}) }, { zeroOk: true, logExtra: { labelI18n: { key: tk('Sprint (Running + STR)') } } });
  const meters = roll.hits * sprintPerHit(actor.metatype);
  e.sprint = { tests: (e.sprint?.tests || 0) + 1, meters: (e.sprint?.meters || 0) + meters };
  logCombat(ctx, tk('{name} sprints: +{n} m to the Run rate this Combat Turn.'), { name: e.name, n: meters }, { gmOnly: !!e.hidden });
}

/** Take back an interrupt paid from the tracker: its initiative returns, unless a defense test already used it. */
function refundInterrupt(ctx: ActionContext, c: CombatState, e: CombatEntry, a: SpentAction): void {
  const turn = e.actorId ? turnRecord(ctx.state, e.actorId) : null;
  if (a.actionId === 'full-defense' && turn) {
    if (turn.defended > (a.prior || 0)) ctx.fail('This defense was already used: it cannot be taken back');
    turn.boosts = turn.boosts.filter((id) => !isFullDefense(id));
  }
  if (a.actionId === 'active-defense' && turn) {
    if (!turn.prepaid) ctx.fail('This defense was already used: it cannot be taken back');
    turn.prepaid -= 1;
  }
  const n = a.cost || 0;
  syncActors(ctx.state, c);
  e.score += n;
  e.adjust = (e.adjust || 0) + n;
  logCombat(ctx, tk('{name} takes back: {label} ({delta} initiative → {score})'), { name: e.name, label: a.label, delta: `+${n}`, score: e.score }, { gmOnly: !!e.hidden });
  sortEntries(ctx.state, c);
}

/** The « à couvert » status of an entry's token on the fight's map (Take Cover, SR5 p. 166). */
function setCoverStatus(ctx: ActionContext, c: CombatState, e: CombatEntry, on: boolean): void {
  const tok = entryToken(ctx, c, e);
  if (!tok) return;
  const status = (tok.status || []).filter((x) => x !== IN_COVER_STATUS);
  tok.status = on ? [...status, IN_COVER_STATUS] : status;
}

const mod: ServerModule = {
  name: 'combat',

  init(state: TableState, { seedDir, table }: InitOptions) {
    state.bestiary = isObj(state.bestiary) ? state.bestiary : {};
    state.bestiaryRemoved = Array.isArray(state.bestiaryRemoved) ? state.bestiaryRemoved : [];
    const removed = new Set(state.bestiaryRemoved);
    const dir = path.join(seedDir, 'bestiary');
    if (fs.existsSync(dir)) {
      const lang = state.config?.lang || table?.lang || 'fr'; // set by the core module, which runs first
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
        let data;
        try {
          data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        } catch (err) {
          console.warn(`[combat] seed ${f} unreadable: ${(err as Error).message}`);
          continue;
        }
        const list = Array.isArray(data) ? data : Array.isArray(data?.templates) ? data.templates : isObj(data) ? [data] : [];
        const text = readBestiaryText(dir, lang, f); // the pack's text in the table language, when it has one
        for (const t of list) {
          if (!isObj(t) || typeof t.id !== 'string' || !t.id || removed.has(t.id)) continue;
          const stored = state.bestiary[t.id];
          if (stored) {
            // Seeded before the translation existed: translate what the GM has not edited.
            if (text[t.id]) applyTemplateText(stored, text[t.id], sanitizeTemplate(t, { id: t.id }));
            continue;
          }
          const tpl = sanitizeTemplate(t, { id: t.id });
          applyTemplateText(tpl, text[t.id]);
          state.bestiary[t.id] = tpl;
        }
      }
    }
    for (const t of Object.values(state.bestiary)) {
      if (!isObj(t)) continue;
      fillActorRefs(t); // templates stored before item.source (idempotent)
      nameTemplateItems(t); // … and before English was the stored language (idempotent)
    }
    if (!isObj(state.combat)) state.combat = emptyCombat();
    const c = state.combat;
    if (!Array.isArray(c.entries)) c.entries = [];
    c.round = c.round || 1;
    c.pass = c.pass || 1;
    if (c.currentId === undefined) c.currentId = null;
    c.active = !!c.active;
    undoStacks.delete(state);
  },

  actions: {
    // ----------------------------------------------------------- bestiary
    // { template?: {...}, folder? } → { templateId }
    'bestiary/create': {
      handler(ctx: ActionContext, { template, folder }: TemplateCreatePayload = {}) {
        const id = ctx.uid('tpl');
        const t = sanitizeTemplate({ name: ctx.t('New NPC'), folder: folder || 'Divers', ...(isObj(template) ? template : {}) }, { id });
        ctx.state.bestiary[id] = t;
        return { templateId: id };
      },
    },
    // { templateId, patch } — top-level fields replaced, `npc` merged.
    'bestiary/update': {
      handler(ctx: ActionContext, { templateId, patch }: TemplateUpdatePayload = {}) {
        const t = ctx.state.bestiary[templateId as string];
        if (!t) ctx.fail('Template not found');
        if (!isObj(patch)) ctx.fail('Invalid change');
        const merged = { ...t, ...patch, npc: isObj(patch.npc) ? { ...t.npc, ...patch.npc } : t.npc };
        ctx.state.bestiary[templateId as string] = sanitizeTemplate(merged, { id: templateId });
        return { templateId };
      },
    },
    'bestiary/delete': {
      handler(ctx: ActionContext, { templateId }: TemplateIdPayload = {}) {
        if (!ctx.state.bestiary[templateId as string]) ctx.fail('Template not found');
        delete ctx.state.bestiary[templateId as string];
        if (!ctx.state.bestiaryRemoved.includes(templateId as string)) ctx.state.bestiaryRemoved.push(templateId as string);
        return { ok: true };
      },
    },
    'bestiary/duplicate': {
      handler(ctx: ActionContext, { templateId }: TemplateIdPayload = {}) {
        const t = ctx.state.bestiary[templateId as string];
        if (!t) ctx.fail('Template not found');
        const id = ctx.uid('tpl');
        ctx.state.bestiary[id] = sanitizeTemplate({ ...deepClone(t), name: ctx.t('{name} (copy)', { name: t.name }) }, { id }); // stored in the table language
        return { templateId: id };
      },
    },
    // Save a spawned/edited actor as a new template. { actorId, folder?, name? } → { templateId }
    'bestiary/fromActor': {
      handler(ctx: ActionContext, { actorId, folder, name }: FromActorPayload = {}) {
        const a = ctx.state.actors[actorId as ActorId];
        if (!a) ctx.fail('Character not found');
        const src = (a.templateId && ctx.state.bestiary[a.templateId]) || null;
        const id = ctx.uid('tpl');
        const t = templateFromActor(a);
        t.folder = folder || src?.folder || 'Divers';
        t.name = name || a.name.replace(/\s+\d+$/, '');
        if (src && !t.description) t.description = src.description;
        ctx.state.bestiary[id] = sanitizeTemplate(t, { id });
        return { templateId: id };
      },
    },
    // { templates: [...], overwrite? } → { count, ids }
    'bestiary/import': {
      handler(ctx: ActionContext, { templates, overwrite }: TemplateImportPayload = {}) {
        const list = Array.isArray(templates) ? templates : isObj(templates) ? [templates] : [];
        if (!list.length) ctx.fail('No templates to import');
        const ids: string[] = [];
        for (const raw of list.slice(0, 500)) {
          if (!isObj(raw)) continue;
          let id: string | null = typeof raw.id === 'string' && /^tpl_[\w-]{1,60}$/.test(raw.id) ? raw.id : null;
          if (!id || (ctx.state.bestiary[id] && !overwrite)) id = ctx.uid('tpl');
          ctx.state.bestiary[id] = sanitizeTemplate(raw, { id });
          ctx.state.bestiaryRemoved = ctx.state.bestiaryRemoved.filter((x) => x !== id);
          ids.push(id);
        }
        if (!ids.length) ctx.fail('File without a valid template');
        return { count: ids.length, ids };
      },
    },
    // { from, to } → { count }
    'bestiary/renameFolder': {
      handler(ctx: ActionContext, { from, to }: RenameFolderPayload = {}) {
        const dest = str(to, 60).trim();
        if (!dest) ctx.fail('Empty folder name');
        let count = 0;
        for (const t of Object.values(ctx.state.bestiary)) {
          if (t.folder === from) {
            t.folder = dest;
            count++;
          }
        }
        return { count };
      },
    },
    // { templateId, mapId? (null = no map), x?, y?, count=1, hidden?, name?, disposition?, addToCombat? } → { actorIds, tokenIds }
    'bestiary/spawn': {
      handler(ctx: ActionContext, { templateId, mapId, x, y, count = 1, hidden, name, disposition, addToCombat }: SpawnPayload = {}) {
        const state = ctx.state;
        const tpl = state.bestiary[templateId as string];
        if (!tpl) ctx.fail('Template not found');
        const n = int(count, 1, 1, 30);
        let map: GameMap | null = null;
        if (mapId !== null) {
          const id = mapId || state.scene?.activeMapId;
          map = id ? state.maps?.[id] || null : null;
          if (mapId && !map) ctx.fail('Map not found');
        }
        // Names: « Nettoyeur AG Chemie », or numbered when several exist.
        const baseName = str(name, 120).trim() || tpl.name;
        let maxN = 0;
        let existing = 0;
        for (const a of Object.values(state.actors)) {
          if (a.name === baseName) {
            existing++;
            maxN = Math.max(maxN, 1);
            continue;
          }
          const m = String(a.name).match(/^(.*) (\d+)$/);
          if (m && m[1] === baseName) {
            existing++;
            maxN = Math.max(maxN, Number(m[2]));
          }
        }
        const numbered = n > 1 || existing > 0;
        const occ = map ? occupiedCells(map) : null;
        const actorIds: ActorId[] = [];
        const tokenIds: string[] = [];
        let unplaced = 0;
        for (let i = 0; i < n; i++) {
          const actorName = numbered ? `${baseName} ${maxN + i + 1}` : baseName;
          const actor = actorFromTemplate(tpl, { id: ctx.uid('npc'), name: actorName, hidden });
          state.actors[actor.id] = actor;
          actorIds.push(actor.id);
          if (!map) continue;
          const cell = findFreeCell(map, x, y, occ!);
          if (!cell) {
            unplaced++;
            continue;
          }
          occ!.add(`${cell.x},${cell.y}`);
          const token: Token = {
            id: ctx.uid('tok'),
            actorId: actor.id,
            name: actorName,
            x: cell.x,
            y: cell.y,
            size: 1,
            color: tpl.color || '#e05c5c',
            disposition: DISPOSITIONS.includes(disposition) ? disposition! : tpl.disposition || 'hostile',
            hidden: !!hidden,
            vision: { lowLight: !!tpl.vision?.lowLight, thermo: !!tpl.vision?.thermo, darkRange: Number(tpl.vision?.darkRange) || 0 },
            status: [],
          };
          if (tpl.portrait) token.img = tpl.portrait;
          map.tokens = Array.isArray(map.tokens) ? map.tokens : [];
          map.tokens.push(token);
          tokenIds.push(token.id);
        }
        if (addToCombat && state.combat?.active) {
          const c = state.combat;
          const placedActors = new Set(tokenIds.map((tid) => map!.tokens.find((t) => t.id === tid)?.actorId));
          addEntries(ctx, c, { tokenIds, actorIds: actorIds.filter((a) => !placedActors.has(a)) });
          maybeAutoStart(ctx, c);
        }
        return { actorIds, tokenIds, mapId: map?.id || null, unplaced };
      },
    },

    // ----------------------------------------------------------- combat
    // { mapId?, includeMapTokens = true, rollNpcs = true, force? }
    'combat/start': {
      handler(ctx: ActionContext, { mapId, includeMapTokens = true, rollNpcs = true, force }: CombatStartPayload = {}) {
        const state = ctx.state;
        if (state.combat?.active && !force) ctx.fail('A combat is already in progress');
        const mid = mapId || state.scene?.activeMapId || null;
        const map = mid ? state.maps?.[mid] : null;
        if (mapId && !map) ctx.fail('Map not found');
        const c: CombatState = (state.combat = { ...emptyCombat(), active: true, mapId: map ? map.id : null, startedAt: ctx.now });
        undoStacks.delete(state);
        if (map && includeMapTokens !== false) {
          const tokenIds = (map.tokens || []).filter((t) => !t.hidden && t.actorId && state.actors[t.actorId]).map((t) => t.id);
          addEntries(ctx, c, { tokenIds, rollNpcs });
        }
        logCombat(ctx, tk('⚔ The combat begins! Roll initiative.'));
        ctx.emitTo('players', 'sfx', { id: 'notify' });
        runHooks(ctx, c, 'start');
        maybeAutoStart(ctx, c);
        return { entries: c.entries.length };
      },
    },
    // { tokenIds?, actorIds? } → { added }
    'combat/add': {
      handler(ctx: ActionContext, { tokenIds, actorIds }: CombatAddPayload = {}) {
        const c = combatOf(ctx);
        syncActors(ctx.state, c);
        const added = addEntries(ctx, c, { tokenIds, actorIds });
        if (!added.length) ctx.fail('No new participant (already in the combat, or without a sheet)');
        runHooks(ctx, c, 'add');
        maybeAutoStart(ctx, c);
        return { added: added.map((e) => e.id) };
      },
    },
    'combat/remove': {
      handler(ctx: ActionContext, { entryId }: EntryPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        const wasCurrent = c.currentId === e.id;
        c.entries = c.entries.filter((x) => x.id !== e.id);
        if (wasCurrent) {
          c.currentId = null;
          advance(ctx, c, { markActed: false });
        } else sortEntries(ctx.state, c);
        maybeAutoStart(ctx, c);
        return { ok: true };
      },
    },
    // Owner or GM. { entryId, blitz? } — Blitz spends 1 Edge for 5D6.
    'combat/roll': {
      role: 'any',
      handler(ctx: ActionContext, { entryId, blitz }: CombatRollPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        requireOwner(ctx, e);
        if (!ctx.isGM && !e.toRoll) ctx.fail('Initiative already rolled this turn');
        const actor = ctx.state.actors[e.actorId as ActorId];
        if (!actor && !isVirtual(e)) ctx.fail('This participant has no sheet');
        if (blitz) {
          if (!actor) ctx.fail('This participant has no sheet');
          if ((actor.edge?.current ?? 0) < 1) ctx.fail('No Edge points left');
          actor.edge = { ...(actor.edge || {}), current: actor.edge.current - 1 };
        }
        syncActors(ctx.state, c);
        doRoll(ctx, c, e, { blitz: !!blitz });
        const pcLike = e.kind === 'pc';
        const rp = { name: e.name, roll: rollText(e) };
        const gmOnly = !!e.hidden || !pcLike;
        if (blitz) logCombat(ctx, tk('{name} — initiative {roll} (1 Edge point spent)'), rp, { gmOnly });
        else logCombat(ctx, tk('{name} — initiative {roll}'), rp, { gmOnly });
        if (!e.hidden && !pcLike) logCombat(ctx, tk('{name} rolled their initiative.'), { name: e.name });
        ctx.emitTo('all', 'sfx', { id: 'dice' });
        sortEntries(ctx.state, c);
        maybeAutoStart(ctx, c);
        return { score: e.score, rolls: e.rolls };
      },
    },
    // GM. { npcOnly?, reroll? } — rolls entries waiting to roll (or every entry with reroll).
    'combat/rollAll': {
      handler(ctx: ActionContext, { npcOnly, reroll }: RollAllPayload = {}) {
        const c = combatOf(ctx);
        syncActors(ctx.state, c);
        const rolled: CombatEntry[] = [];
        for (const e of c.entries) {
          if (npcOnly && e.kind === 'pc') continue;
          if (!reroll && !e.toRoll) continue;
          if (isVirtual(e) ? e.out || !virtualInit(ctx.state, e) : !ctx.state.actors[e.actorId as ActorId]) continue;
          doRoll(ctx, c, e);
          rolled.push(e);
        }
        if (!rolled.length) {
          if (npcOnly) ctx.fail('No NPC to roll');
          ctx.fail('Nobody to roll');
        }
        const pcs = rolled.filter((e) => e.kind === 'pc' && !e.hidden);
        const npcs = rolled.filter((e) => !(e.kind === 'pc' && !e.hidden));
        if (pcs.length) logCombat(ctx, tk('The GM rolls initiative: {list}'), { list: scoreList(pcs) });
        if (npcs.length) logCombat(ctx, tk('NPC initiative: {list}'), { list: scoreList(npcs, true) }, { gmOnly: true });
        ctx.emitTo('all', 'sfx', { id: 'dice' });
        sortEntries(ctx.state, c);
        maybeAutoStart(ctx, c);
        return { rolled: rolled.length };
      },
    },
    // Owner or GM: count an action of this pass. { entryId, actionId } (PHASE_ACTIONS) or { entryId, type: free|simple|complex,
    // label? }. Never refused for the budget: an action over it is kept and flagged (the counter is an indication).
    'combat/spend': {
      role: 'any',
      handler(ctx: ActionContext, { entryId, actionId, type, label }: SpendPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        requireOwner(ctx, e);
        if (e.toRoll) ctx.fail('Roll your initiative first');
        if (e.out) ctx.fail('This participant is out of the fight');
        const def = actionId ? PHASE_ACTION_BY_ID[str(actionId, 40)] : null;
        if (actionId && !def) ctx.fail('Unknown action');
        const kind = (def ? def.type : type) as PhaseActionType;
        if (!def && !SPEND_TYPES.includes(kind)) ctx.fail('Unknown action type');
        const text = str(label, 60).trim();
        // A subdued character can't take actions that need movement (SR5 p. 195): no standing up before an Escape.
        const hold = def?.id === 'stand-up' && e.actorId ? holdOn(ctx.state.attacks?.holds, e.actorId) : null;
        if (hold?.kind === 'subdue') ctx.fail('{name} is held by {holder}: escape first', { name: hold.heldName, holder: hold.holderName });
        // Buckled by a hit to the genitals (Run & Gun p. 113): down for some Combat Turns.
        const buckled = def?.id === 'stand-up' && e.actorId ? (ctx.state.actors[e.actorId]?.afflictions || []).some((a) => a?.kind === 'buckled' && stillActive(a.until, c, ctx.now)) : false;
        if (buckled) ctx.fail('{name} is buckled: it stays down for now', { name: e.name });
        const runner = def?.id === 'sprint' && e.actorId ? ctx.state.actors[e.actorId] : null;
        const noSprint = runner ? sprintBlock(ctx, c, e, runner) : null;
        if (noSprint) ctx.fail(...noSprint);
        const res = recordAction(ctx, { entryId: e.id }, { type: kind, label: def ? { t: def.name } : text || { t: PHASE_ACTION_TYPES[kind] }, attack: !!def?.attack, ...(def ? { actionId: def.id } : {}), ...(def && (def.id.startsWith('fire-') || def.id === 'quick-draw') ? { fire: true } : {}) });
        if (!res) ctx.fail('Roll your initiative first');
        // Take Cover (SR5 p. 166): the token is « in cover » until it moves (20-maps) — the defense then counts the map's cover.
        if (def?.id === 'take-cover') setCoverStatus(ctx, c, e, true);
        if (def?.id === 'stand-up' && standUp(ctx, c, e)) res.action.applied = true;
        if (def?.id === 'drop-prone' && setProne(ctx, c, e, true)) res.action.applied = true;
        // Running lasts until the end of the Combat Turn (SR5 p. 161, shared/running.ts), map or not.
        if (def?.id === 'run' && !e.ranPass) e.ranPass = c.pass || 1;
        const params = { name: e.name, action: res.action.label, type: { t: TYPE_LOG_LABELS[kind] } };
        if (res.reason) logCombat(ctx, tk('{name}: {action} ({type}) — {reason}'), { ...params, reason: { t: res.reason } }, { gmOnly: !!e.hidden });
        else logCombat(ctx, tk('{name}: {action} ({type})'), params, { gmOnly: !!e.hidden });
        if (runner) sprint(ctx, e, runner);
        return { spent: e.spent, over: !!res.reason };
      },
    },
    // Owner or GM: an interrupt action paid now (SR5 p. 190-194). { entryId, interrupt: 'active-defense'|'full-defense'|'intercept' }.
    // Full Defense adds its dice to every defense test of the Combat Turn, a Dodge / Parry / Block to the next one that ticks it.
    'combat/interrupt': {
      role: 'any',
      handler(ctx: ActionContext, { entryId, interrupt }: InterruptPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        requireOwner(ctx, e);
        if (e.toRoll) ctx.fail('Roll your initiative first');
        if (e.out) ctx.fail('This participant is out of the fight');
        const def = INTERRUPT_BY_ID[str(interrupt, 40)];
        if (!def) ctx.fail('Unknown action');
        const actor = e.actorId ? ctx.state.actors[e.actorId] : null;
        const turn = actor ? turnRecord(ctx.state, actor.id) : null;
        if (!actor || !turn) ctx.fail('This participant has no sheet');
        let label = def.name;
        const prior = turn.defended;
        if (def.id === 'full-defense') {
          if (turn.boosts.some(isFullDefense)) ctx.fail('{name} is already on full defense this Combat Turn', { name: e.name });
          const best = fullDefenseChoices(actor)[0].def;
          turn.boosts.push(best.id);
          label = best.name;
        } else if (def.id === 'active-defense') turn.prepaid = (turn.prepaid || 0) + 1;
        const action = payInitiative(ctx, c, e, def.ini, label, { actionId: def.id });
        if (action && def.id === 'full-defense') action.prior = prior;
        return { score: e.score };
      },
    },
    // Owner or GM: take back a counted action (a misclick, an action finally not taken). An interrupt paid by hand gives its
    // initiative back. { entryId, actionId }
    'combat/unspend': {
      role: 'any',
      handler(ctx: ActionContext, { entryId, actionId }: UnspendPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        requireOwner(ctx, e);
        const list = e.spent || [];
        const i = list.findIndex((a) => a.id === actionId);
        if (i < 0) ctx.fail('Unknown action');
        if (list[i].type === 'interrupt' && !list[i].auto && list[i].cost) refundInterrupt(ctx, c, e, list[i]);
        const [gone] = list.splice(i, 1);
        reflagSpent(list);
        if (gone.actionId === 'take-cover' && !list.some((a) => a.actionId === 'take-cover')) setCoverStatus(ctx, c, e, false);
        if (gone.applied) setProne(ctx, c, e, gone.actionId === 'stand-up');
        if (gone.actionId === 'run' && e.ranPass === (c.pass || 1) && !list.some((a) => a.actionId === 'run')) delete e.ranPass;
        return { spent: list };
      },
    },
    // GM. { entryId, score }
    'combat/setScore': {
      handler(ctx: ActionContext, { entryId, score }: SetScorePayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        const s = int(score, NaN, -60, 99);
        if (!Number.isFinite(s)) ctx.fail('Invalid score');
        if (e.toRoll) {
          e.toRoll = false;
          e.rolls = [];
          e.base = s;
          e.dice = 0;
          e.wound = derive(ctx.state.actors[e.actorId as ActorId] || {}).woundModifier;
        }
        e.total = (e.total || 0) + (s - e.score);
        e.score = s;
        sortEntries(ctx.state, c);
        maybeAutoStart(ctx, c);
        return { score: s };
      },
    },
    // Owner or GM. { entryId, delta, label? } — a free initiative change (the dodge and full defense are 'combat/interrupt').
    'combat/adjust': {
      role: 'any',
      handler(ctx: ActionContext, { entryId, delta, label }: AdjustPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        requireOwner(ctx, e);
        if (e.toRoll) ctx.fail('Roll your initiative first');
        const d = ctx.isGM ? int(delta, 0, -40, 40) : int(delta, 0, -10, 0);
        if (!d) ctx.fail('Invalid adjustment');
        syncActors(ctx.state, c);
        e.score += d;
        e.adjust = (e.adjust || 0) + d;
        const what = str(label, 40).trim();
        if (d < 0) recordAction(ctx, { entryId: e.id }, { type: 'interrupt', label: what || { t: tk('Initiative cost') }, cost: -d });
        const ap = { name: e.name, delta: `${d > 0 ? '+' : ''}${d}`, score: e.score };
        if (what) logCombat(ctx, tk('{name}: {label} ({delta} initiative → {score})'), { ...ap, label: what }, { gmOnly: !!e.hidden });
        else logCombat(ctx, tk('{name}: ({delta} initiative → {score})'), ap, { gmOnly: !!e.hidden });
        sortEntries(ctx.state, c);
        return { score: e.score };
      },
    },
    // Owner of the current entry or GM. { entryId? } — entryId guards against double clicks.
    'combat/next': {
      role: 'any',
      handler(ctx: ActionContext, { entryId }: EntryPayload = {}) {
        const c = combatOf(ctx);
        const cur = c.entries.find((e) => e.id === c.currentId);
        if (!ctx.isGM) {
          if (!cur || !ownerActorId(cur) || !ctx.owns(ownerActorId(cur) as ActorId)) ctx.fail('It’s not your turn');
        }
        if (entryId && entryId !== (c.currentId || null)) ctx.fail('The turn has already changed');
        if (!c.entries.length) ctx.fail('No participants');
        syncActors(ctx.state, c);
        if (!cur) {
          // Nobody is acting yet (waiting for rolls): the GM forces the start with whoever has rolled.
          const first = firstActable(ctx.state, c);
          if (!first && c.entries.some((e) => e.toRoll && !e.out && !e.down)) ctx.fail('Waiting for initiative rolls');
          pushUndo(ctx, c);
          if (!first) {
            newCombatTurn(ctx, c);
            return { currentId: c.currentId, round: c.round, pass: c.pass };
          }
          setCurrent(ctx, c, first);
          logCombat(ctx, tk('Turn {round}: {name} acts first.'), { round: c.round, name: first.name }, { gmOnly: !!first.hidden });
          return { currentId: c.currentId, round: c.round, pass: c.pass };
        }
        pushUndo(ctx, c);
        advance(ctx, c);
        return { currentId: c.currentId, round: c.round, pass: c.pass };
      },
    },
    // GM: undo the last next/newTurn/delay/act.
    'combat/prev': {
      handler(ctx: ActionContext) {
        combatOf(ctx);
        const snap = undoOf(ctx.state).pop();
        if (!snap) ctx.fail('Nothing to undo');
        ctx.state.combat = snap;
        sortEntries(ctx.state, snap);
        return { currentId: snap.currentId };
      },
    },
    // GM: force a new combat turn (everyone rerolls).
    'combat/newTurn': {
      handler(ctx: ActionContext) {
        const c = combatOf(ctx);
        syncActors(ctx.state, c);
        pushUndo(ctx, c);
        newCombatTurn(ctx, c);
        return { round: c.round };
      },
    },
    // Owner of the current entry or GM: hold the action (act later in this pass).
    'combat/delay': {
      role: 'any',
      handler(ctx: ActionContext, { entryId }: EntryPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        requireOwner(ctx, e);
        if (c.currentId !== e.id) ctx.fail('Only the acting character can delay their action');
        syncActors(ctx.state, c);
        const others = c.entries.filter((x) => x.id !== e.id && canAct(x));
        if (!others.length) ctx.fail('Nobody else acts in this pass');
        pushUndo(ctx, c);
        e.delayed = true;
        logCombat(ctx, tk('{name} delays their action.'), { name: e.name }, { gmOnly: !!e.hidden });
        advance(ctx, c, { markActed: false });
        return { currentId: c.currentId };
      },
    },
    // Owner or GM: a delayed entry acts now (interrupting the current one, which keeps its action).
    'combat/act': {
      role: 'any',
      handler(ctx: ActionContext, { entryId }: EntryPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        requireOwner(ctx, e);
        if (!e.delayed) ctx.fail('This action was not delayed');
        pushUndo(ctx, c);
        const cur = c.entries.find((x) => x.id === c.currentId);
        e.delayed = false;
        if (cur && cur.score < e.score) {
          e.total! -= e.score - cur.score;
          e.score = cur.score;
        }
        logCombat(ctx, tk('{name} acts now (delayed action).'), { name: e.name }, { gmOnly: !!e.hidden });
        setCurrent(ctx, c, e);
        return { currentId: e.id };
      },
    },
    // Owner or GM: Seize the Initiative (1 Edge) → acts first for this combat turn.
    'combat/seize': {
      role: 'any',
      handler(ctx: ActionContext, { entryId }: EntryPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        requireOwner(ctx, e);
        if (e.seized) ctx.fail('Initiative already seized this turn');
        const actor = ctx.state.actors[e.actorId as ActorId];
        if (!actor) ctx.fail('This participant has no sheet');
        if ((actor.edge?.current ?? 0) < 1) ctx.fail('No Edge points left');
        actor.edge = { ...(actor.edge || {}), current: actor.edge.current - 1 };
        e.seized = true;
        logCombat(ctx, tk('{name} seizes the initiative (1 Edge point)!'), { name: e.name }, { gmOnly: !!e.hidden });
        sortEntries(ctx.state, c);
        return { ok: true };
      },
    },
    // Owner or GM: initiative type for the next roll. { entryId, mode: physical|astral|ar|cold|hot }
    'combat/setMode': {
      role: 'any',
      handler(ctx: ActionContext, { entryId, mode }: SetModePayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        requireOwner(ctx, e);
        if (!INIT_MODES.includes(mode)) ctx.fail('Unknown initiative type');
        e.mode = mode;
        return { mode };
      },
    },
    // GM: reveal a hidden participant (and its token). { entryId, token = true }
    'combat/reveal': {
      handler(ctx: ActionContext, { entryId, token = true }: RevealPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        e.hidden = false;
        if (token && e.tokenId) {
          for (const m of Object.values(ctx.state.maps || {})) {
            const t = (m.tokens || []).find((x) => x.id === e.tokenId);
            if (t) t.hidden = false;
          }
        }
        const actor = ctx.state.actors[e.actorId as ActorId];
        if (actor && actor.type !== 'pc') actor.hidden = false;
        logCombat(ctx, tk('{name} enters the combat!'), { name: e.name });
        sortEntries(ctx.state, c);
        return { ok: true };
      },
    },
    // GM: mark out of the fight (fled, dead…) or back in. { entryId, out }
    'combat/setOut': {
      handler(ctx: ActionContext, { entryId, out }: SetOutPayload = {}) {
        const c = combatOf(ctx);
        const e = getEntry(ctx, c, entryId);
        e.out = !!out;
        if (e.out && c.currentId === e.id) advance(ctx, c, { markActed: false });
        else sortEntries(ctx.state, c);
        return { ok: true };
      },
    },
    'combat/end': {
      handler(ctx: ActionContext) {
        const c = ctx.state.combat;
        const rounds = c?.round || 1;
        if (c?.active) runHooks(ctx, c, 'end'); // timed gear effects run in real time again (35-gear)
        ctx.state.combat = emptyCombat();
        undoStacks.delete(ctx.state);
        pruneExpired(ctx.state, ctx.now); // the fight's clouds and afflictions end with it
        if (c?.active) {
          if (rounds > 1) logCombat(ctx, tk('Combat over ({n} turns).'), { n: rounds });
          else logCombat(ctx, tk('Combat over ({n} turn).'), { n: rounds });
        }
        return { ok: true };
      },
    },
  },

  // Players: no bestiary; hidden participants removed; NPC roll details stripped (players see the
  // order and the current score, not the dice / base / modifiers of NPCs). GM-only NPC notes stripped.
  filter(view: GameView, user: SessionUser, state: TableState) {
    delete view.bestiary;
    delete view.bestiaryRemoved;
    const mine = new Set<ActorId | null>(user.characterIds || []);
    for (const a of Object.values(view.actors || {})) {
      if (a && a.type === 'npc' && 'npc' in a && a.npc) {
        delete a.npc.tactics;
        delete a.npc.loot;
      }
    }
    const c = view.combat;
    if (!c) return;
    c.entries = (c.entries || []).filter((e) => !e.hidden);
    // Fog of war: an NPC whose token is on the shown map but not visible to this player stays off the tracker
    // (view.maps was already filtered by the maps module, which runs before this one).
    const amid = state?.scene?.activeMapId;
    const full = amid && state.maps?.[amid];
    if (full) {
      const onMap = new Set((full.tokens || []).map((t) => t.id));
      const seen = new Set((view.maps?.[amid as MapId]?.tokens || []).map((t) => t.id));
      c.entries = c.entries.filter((e) => e.kind === 'pc' || mine.has(e.actorId) || !e.tokenId || !onMap.has(e.tokenId) || seen.has(e.tokenId));
    }
    for (const e of c.entries) {
      if (e.kind !== 'pc' && !mine.has(ownerActorId(e))) {
        delete e.rolls;
        delete e.base;
        delete e.dice;
        delete e.total;
        delete e.wound;
        delete e.adjust;
        delete e.blitz;
        delete e.mode;
      }
    }
    const idx = c.entries.findIndex((e) => e.id === c.currentId);
    if (idx < 0) c.currentId = null;
    c.turn = idx;
  },
};

export default mod;
