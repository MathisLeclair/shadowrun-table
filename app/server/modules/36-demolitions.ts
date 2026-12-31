// Demolitions module: owner of state.demolitions (explosive charges, Run & Gun « Advanced Demolitions » p. 175-191).
// A character makes a charge from explosives (an inventory item, or free text), may shape it (Demolitions + Logic, each hit
// ± 1 rating), builds it (Extended Test), places it on the map — on the ground, on a barrier, in / on a vehicle, on a
// building's structural points — and detonates it. The blast reuses the attacks module: one soak attack per token caught
// (Physical, AP −2, −2 / −1 per meter), vehicle tokens via addVehicleSoak, a blast marker on the map.
// Rules: shared/demolitions.ts. Feature page: docs/modules/demolitions.md; rules: docs/rules/demolitions.md.
import { biName } from '../../shared/names.ts';
import { performRoll, getActor } from './10-characters.ts';
import { pushAttack, addVehicleSoak, damageVehicle } from './33-attacks.ts';
import { derive, rollDice, skillPool } from '../../shared/sr5.ts';
import { blastDvAt, blastReach, cellDistance, untilFor } from '../../shared/combat.ts';
import { vehicleMonitor, vehicleStats } from '../../shared/vehicles.ts';
import { vehicleOf } from '../lib/vehicles.ts';
import {
  AXLE_THRESHOLD, BUILDING_BY_ID, BUILDING_RESULT_LABEL, DETONATOR_IDS, DRONE_PLANT_MOD, GAS_LEAK_DV, MATERIAL_BY_ID, NEAR_AP, backgroundCount, blastFalloff,
  breachOutcome, buildTest, buildingOutcome, carBomb, carBombPool, chargeSummary, complexityRank, disableOutcome, dronePayload, isArmoredVehicle,
  isElectricVehicle, isMaterial, kilosPerDevice, materialAt, minComplexity, passengerDv, placedMultiplier, structuralThreshold, vehicleThreshold, weakenedArmor,
  COMPLEXITIES, COMPLEXITY_LABEL,
} from '../../shared/demolitions.ts';
import { addBackgroundCount } from '../lib/background-count.ts';
import type {
  ActionContext, ActionDef, ActorId, Blast, BlastHit, Charge, ChargeComplexity, ChargeTarget, DemolitionsState, DetonatorKind, GameMap, GameView,
  I18nEntry, ServerModule, SessionUser, TableState, Vehicle,
} from '../../shared/types.ts';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = 200): string => (v === undefined || v === null ? '' : String(v).slice(0, max));
const int = (v: unknown, lo: number, hi: number, d = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const dec = (v: unknown, lo: number, hi: number, d: number): number => {
  const n = Math.round(Number(v) * 100) / 100;
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const tk = (s: string): string => s;
const MAX_CHARGES = 60;
const MAX_BLASTS = 12;
const bi = (s: string) => ({ fr: s, en: s });

/** state.demolitions, created and normalised on demand. */
export function slice(state: TableState): DemolitionsState {
  state.demolitions ||= {} as DemolitionsState;
  const s = state.demolitions;
  if (!Array.isArray(s.charges)) s.charges = [];
  return s;
}

function addCharge(s: DemolitionsState, c: Charge): void {
  s.charges.unshift(c);
  for (let i = s.charges.length - 1; s.charges.length > MAX_CHARGES && i >= 0; i--) if (s.charges[i].status === 'detonated') s.charges.splice(i, 1);
  if (s.charges.length > MAX_CHARGES) s.charges.length = MAX_CHARGES;
}

/** The charge, checked: its owner's player or the GM. */
function getCharge(ctx: ActionContext, id: unknown): Charge {
  const c = slice(ctx.state).charges.find((x) => x.id === str(id, 80));
  if (!c || (!ctx.isGM && (c.gmOnly || !ctx.owns(c.ownerId)))) ctx.fail('Charge not found');
  return c;
}

const hiddenOwner = (ctx: ActionContext, c: Charge): boolean => !!c.gmOnly || (ctx.state.actors[c.ownerId]?.type === 'npc' && !!ctx.state.actors[c.ownerId]?.hidden);

function logDemo(ctx: ActionContext, c: Charge, key: string, params: Record<string, string | number | { t: string }> = {}, gmOnly = false): void {
  ctx.log({ kind: 'combat', userId: ctx.user.id, author: ctx.state.actors[c.ownerId]?.name || c.name, i18n: { key, params: { charge: c.name, ...params } }, ...(gmOnly || hiddenOwner(ctx, c) ? { gmOnly: true } : {}) });
}

// Test hook: SR_DEMOLITIONS_TEST=1 enables 'demolitions/testDice' to load the dice (faces cycled in order; none = random).
let testFaces: number[] = [];
const loadedRng = (): (() => number) | undefined => {
  if (!testFaces.length) return undefined;
  let i = 0;
  const faces = testFaces;
  return () => (faces[i++ % faces.length] - 0.5) / 6;
};

type CreatePayload = {
  actorId?: unknown; name?: unknown; explosive?: unknown; rating?: unknown; kilos?: unknown; devices?: unknown; homemade?: unknown; gearId?: unknown;
  detonator?: unknown; antiRemoval?: unknown; tamped?: unknown; complexity?: unknown; forged?: unknown; notes?: unknown;
};
type ShapePayload = { chargeId?: unknown; direction?: unknown; maxHits?: unknown; modifier?: unknown; explode?: unknown };
type BuildPayload = { chargeId?: unknown; modifier?: unknown };
type PlacePayload = {
  chargeId?: unknown; mapId?: unknown; x?: unknown; y?: unknown; tokenId?: unknown; kind?: unknown; material?: unknown; thickness?: unknown; mode?: unknown;
  fuel?: unknown; armorReduced?: unknown; thresholdBonus?: unknown; victims?: unknown; structure?: unknown; threshold?: unknown; gasLeak?: unknown;
  roll?: unknown; blueprints?: unknown; drone?: unknown; modifier?: unknown;
};
type GmPayload = { chargeId?: unknown; shift?: unknown; duds?: unknown; misplaced?: unknown; notes?: unknown; status?: unknown };

/** The map a charge goes on: the GM's choice, else the shown map (players: the shown map only). */
function mapFor(ctx: ActionContext, mapId: unknown): GameMap | null {
  const active = ctx.state.scene?.activeMapId;
  const id = ctx.isGM && mapId ? str(mapId, 80) : active;
  return (id && ctx.state.maps?.[id]) || null;
}

/** A charge's DV per device with the GM's shift (the truth). */
const trueDv = (c: Charge): number => chargeSummary(c, { gm: true }).dv;

/** Soak attacks for every token caught in a blast at (x, y) on `map`, and its marker. Returns the hits. */
function blastAt(ctx: ActionContext, c: Charge, map: GameMap, at: { x: number; y: number }, dv: number, falloff: number, { skipTokenId, gmOnly }: { skipTokenId?: string | null; gmOnly: boolean }): BlastHit[] {
  const owner = ctx.state.actors[c.ownerId];
  const mpc = Number(map.metersPerCell) || 1;
  const blast = { dv, falloff, radius: null, damaging: dv > 0 };
  const hits: BlastHit[] = [];
  const weaponName = bi(c.name);
  if (dv > 0) {
    for (const tok of map.tokens || []) {
      if (!tok.actorId || !ctx.state.actors[tok.actorId] || tok.id === skipTokenId) continue;
      const m = cellDistance(tok, at, mpc);
      const d = blastDvAt(blast, m);
      if (d <= 0) continue;
      const victim = ctx.state.actors[tok.actorId];
      const hidden = gmOnly || (victim.type === 'npc' && !!victim.hidden);
      if (tok.vehicleId) {
        const v = vehicleOf(victim, tok.vehicleId);
        if (!v) continue;
        const atk = addVehicleSoak(ctx, { owner: victim, vehicle: v, dv: d, ap: NEAR_AP, attacker: owner || null, attackerName: owner?.name || c.name, weaponName, mapId: map.id, tokenId: tok.id, gmOnly: hidden });
        atk.chargeId = c.id;
        hits.push({ actorId: victim.id, tokenId: tok.id, name: v.name, dv: d, meters: m, attackId: atk.id });
        continue;
      }
      const atk = pushAttack(ctx, {
        mapId: map.id, kind: 'blast', attackerId: owner?.id || null, attackerName: owner?.name || c.name, targetId: victim.id, targetTokenId: tok.id, targetName: victim.name,
        weaponName, hits: 0, dv: d, modifiedDv: d, type: 'P', ap: NEAR_AP, meters: m, status: 'soak', physical: true, chargeId: c.id, ...(hidden ? { gmOnly: true } : {}),
      });
      hits.push({ actorId: victim.id, tokenId: tok.id, name: victim.name, dv: d, meters: m, attackId: atk.id });
    }
  }
  ctx.state.attacks ||= { list: [], blasts: [], turn: {} };
  if (!Array.isArray(ctx.state.attacks.blasts)) ctx.state.attacks.blasts = [];
  const b: Blast = {
    id: ctx.uid('blast'), ts: ctx.now, mapId: map.id, attackerId: c.ownerId, attackerName: owner?.name || c.name, weaponName, from: null, aim: { x: at.x, y: at.y },
    x: at.x, y: at.y, meters: 0, scattered: false, dir: null, dist: null, hitsRolled: 0, dv: dv > 0 ? dv : null, type: 'P', ap: NEAR_AP, falloff, radius: null,
    reach: blastReach(blast), hits, effect: 'explosion', until: untilFor(ctx.state.combat, ctx.now, { turns: 1 }), ...(gmOnly ? { gmOnly: true } : {}),
  };
  ctx.state.attacks.blasts.unshift(b);
  if (ctx.state.attacks.blasts.length > MAX_BLASTS) ctx.state.attacks.blasts.length = MAX_BLASTS;
  return hits;
}

/** A material's resistance roll (Structure + Armor dice, no limit), logged under the material's / vehicle's name. */
function objectRoll(ctx: ActionContext, label: string, author: string, pool: number, parts: string[]): number {
  if (pool <= 0) return 0;
  const r = performRoll(ctx, { label, limit: null }, { basePool: { pool, parts }, author, rng: loadedRng() });
  return r.hits;
}

/** Detonate: dud check, then the target's own rules, then the blast around it. Returns the outcome summary. */
function detonate(ctx: ActionContext, c: Charge): NonNullable<Charge['result']> {
  const gmOnly = hiddenOwner(ctx, c);
  const pl = c.placed!;
  const target = pl.target;
  const live = Math.max(0, c.devices - c.duds);
  const dv = trueDv(c);
  const map = pl.mapId ? ctx.state.maps?.[pl.mapId] || null : null;
  const falloff = blastFalloff(chargeSummary(c).directional);
  c.status = 'detonated';
  if (dv <= 0 || !live) {
    const summary: I18nEntry = { key: tk('{charge} does not go off.'), params: { charge: c.name } };
    logDemo(ctx, c, summary.key, {}, gmOnly);
    return { ts: ctx.now, dv: 0, summary };
  }
  const mult = placedMultiplier(c.tamped);
  let summary: I18nEntry = { key: tk('{charge} explodes: {dv}P.'), params: { charge: c.name, dv } };
  let blastDv = dv;
  let center: { x: number; y: number } = { x: pl.x, y: pl.y };
  let skipTokenId: string | null = null;
  let biggest = dv;

  if (target.kind === 'barrier') {
    const mat = MATERIAL_BY_ID[target.material];
    const at = materialAt(target.material, target.thickness, true);
    const hitDv = dv * mult;
    const hits = objectRoll(ctx, tk('Barrier damage resistance'), `${mat.label} (${target.thickness} m)`, at.structure + at.armor, [`Structure ${at.structure}`, `Armor ${at.armor} (−half)`]);
    const out = breachOutcome(hitDv, at, hits);
    biggest = hitDv;
    summary = out.breached
      ? { key: tk('{charge} ({dv}P on the barrier): {boxes} box(es), a {m} m hole through it.'), params: { charge: c.name, dv: hitDv, boxes: out.boxes, m: Math.max(1, out.holeMeters) } }
      : { key: tk('{charge} ({dv}P on the barrier): {boxes} box(es), a partial breach (threshold {threshold}).'), params: { charge: c.name, dv: hitDv, boxes: out.boxes, threshold: at.threshold } };
  } else if (target.kind === 'building') {
    const per = dv * (pl.misplaced ? 1 : mult);
    const total = per * live + (target.gasLeak ? GAS_LEAK_DV : 0);
    const res = buildingOutcome(total, target.threshold);
    biggest = total;
    summary = { key: tk('{charge}: {total}P against the building (threshold {threshold}P): {result}.'), params: { charge: c.name, total, threshold: target.threshold, result: { t: BUILDING_RESULT_LABEL[res] } } };
  } else if (target.kind === 'vehicle') {
    const owner = ctx.state.actors[target.actorId];
    const v = owner ? vehicleOf(owner, target.vehicleId) : null;
    const tok = map && target.tokenId ? (map.tokens || []).find((t) => t.id === target.tokenId) : null;
    if (tok) center = { x: tok.x, y: tok.y };
    skipTokenId = target.tokenId;
    if (!owner || !v) {
      summary = { key: tk('{charge} explodes: {dv}P (the vehicle is gone).'), params: { charge: c.name, dv } };
    } else {
      const st = vehicleStats(v);
      const vHidden = gmOnly || (owner.type === 'npc' && !!owner.hidden);
      if (target.mode === 'axle') {
        const matId = isArmoredVehicle(v) ? 'reinforced' : 'heavy';
        const at = materialAt(matId, target.thickness || 0.1, true);
        const hitDv = dv * 2 + (pl.gasTank ? GAS_LEAK_DV : 0);
        const hits = objectRoll(ctx, tk('Axle damage resistance'), v.name, at.structure + at.armor, [`Structure ${at.structure}`, `Armor ${at.armor} (−half)`]);
        const boxes = Math.max(0, hitDv - hits);
        const out = disableOutcome(boxes, at.structure);
        if (out.disabled) v.breakdowns = { ...(v.breakdowns || {}), axle: true, disabled: true };
        summary = out.disabled
          ? { key: out.flip === 'roof' ? tk('{charge} cuts the axle of {vehicle} ({boxes} box(es)): disabled, it rolls onto its roof ({rolls} roll(s)).') : out.flip === 'side' ? tk('{charge} cuts the axle of {vehicle} ({boxes} box(es)): disabled, it flips onto its side.') : tk('{charge} cuts the axle of {vehicle} ({boxes} box(es)): disabled.'), params: { charge: c.name, vehicle: biName(v), boxes, rolls: out.rolls } }
          : { key: tk('{charge} damages the axle of {vehicle} ({boxes} box(es)) without cutting it.'), params: { charge: c.name, vehicle: biName(v), boxes } };
        blastDv = dv; // the rest of the blast, around the vehicle
      } else if (target.mode === 'passengers') {
        // Passenger-compartment bomb (p. 187): the passengers first (Physical), then the vehicle, AP −2.
        const pdv = dv * (c.tamped ? 4 : 1);
        biggest = pdv;
        for (const vic of target.victims || []) {
          const a = ctx.state.actors[vic.actorId];
          if (!a) continue;
          const d = passengerDv(pdv, vic.meters);
          if (d <= 0) continue;
          pushAttack(ctx, {
            mapId: map?.id || null, kind: 'blast', attackerId: c.ownerId, attackerName: ctx.state.actors[c.ownerId]?.name || c.name, targetId: a.id, targetTokenId: null, targetName: a.name,
            weaponName: bi(c.name), hits: 0, dv: d, modifiedDv: d, type: 'P', ap: NEAR_AP, meters: vic.meters, status: 'soak', physical: true, chargeId: c.id,
            ...(vHidden || (a.type === 'npc' && a.hidden) ? { gmOnly: true } : {}),
          });
        }
        const atk = addVehicleSoak(ctx, { owner, vehicle: v, dv: Math.max(0, pdv - 1), ap: NEAR_AP, attacker: ctx.state.actors[c.ownerId] || null, weaponName: bi(c.name), mapId: map?.id || null, tokenId: target.tokenId, gmOnly: vHidden });
        atk.chargeId = c.id;
        summary = { key: tk('{charge} goes off inside {vehicle}: {dv}P on the passengers, then the vehicle (subtract their soak hits).'), params: { charge: c.name, vehicle: biName(v), dv: pdv } };
        blastDv = 0;
      } else {
        // Car bomb (p. 186): destroyed outright at the threshold, the rest of the blast leaves the vehicle.
        const armor = weakenedArmor(st.armor, target.armorReduced);
        const threshold = vehicleThreshold(v, { armorReduced: st.armor - armor, bonus: target.thresholdBonus || 0 });
        const hits = objectRoll(ctx, tk('Vehicle damage resistance'), v.name, carBombPool(st.body, armor), [`Body ${st.body}`, `armor ${armor} (−half)`]);
        const out = carBomb({ dv, body: st.body, armor, hits, threshold, fuel: target.fuel });
        if (out.destroyed) damageVehicle(ctx, owner, v, Math.max(0, vehicleMonitor(v) - (Number(v.damage) || 0)), { gmOnly: vHidden });
        else damageVehicle(ctx, owner, v, out.boxes, { gmOnly: vHidden });
        summary = out.destroyed
          ? { key: tk('{charge} destroys {vehicle} (threshold {threshold}): {out}P blast around it.'), params: { charge: c.name, vehicle: biName(v), threshold: threshold ?? '—', out: out.outsideDv } }
          : { key: tk('{charge} explodes in {vehicle}: {boxes} box(es) to the vehicle, {out}P blast around it.'), params: { charge: c.name, vehicle: biName(v), boxes: out.boxes, out: out.outsideDv } };
        blastDv = out.outsideDv;
        biggest = Math.max(dv, out.outsideDv);
      }
    }
  }
  if (map && blastDv > 0) blastAt(ctx, c, map, center, blastDv, target.kind === 'vehicle' && target.mode === 'bomb' ? 2 : falloff, { skipTokenId, gmOnly });
  const bg = backgroundCount(biggest);
  ctx.log({ kind: 'combat', userId: ctx.user.id, author: ctx.state.actors[c.ownerId]?.name || c.name, i18n: summary, ...(gmOnly ? { gmOnly: true } : {}) });
  if (bg.count) {
    // Tracked on the table (Magic tab, GM): temporary, it fades by 1 point per hour of campaign clock; the GM makes it permanent
    // if someone died (R&G p. 177).
    addBackgroundCount(ctx, { rating: bg.count, label: c.name, mapId: map ? pl.mapId : null, x: center.x, y: center.y, radius: bg.radius });
    logDemo(ctx, c, tk('{charge}: background count {n} within {m} m (temporary: −1 per hour; permanent if someone died).'), { n: bg.count, m: bg.radius }, true);
  }
  return { ts: ctx.now, dv: biggest, summary, ...(bg.count ? { background: bg.count } : {}) };
}

/** Players' view: the charges of their own characters, without the GM's shift. GM: everything. */
function filterView(view: GameView, user: SessionUser): void {
  const s = view.demolitions;
  if (!s) return;
  const own = new Set<ActorId>(user.characterIds || []);
  s.charges = (s.charges || []).filter((c) => own.has(c.ownerId) && !c.gmOnly).map((c) => {
    const { shift, ...rest } = c;
    return rest;
  });
}

const actions: Record<string, ActionDef> = {
  // Make a charge. { actorId, name?, explosive?, rating, kilos, devices, homemade?, gearId? (an Explosives item: rating and
  // name from it, its kilos consumed), detonator, antiRemoval, tamped, complexity? (raised only), forged? }
  'demolitions/create': {
    role: 'any',
    handler(ctx: ActionContext, p: CreatePayload = {}) {
      const actor = getActor(ctx, str(p.actorId, 80));
      if (!ctx.owns(actor.id)) ctx.fail('This character is not yours');
      let explosive = str(p.explosive, 80).trim();
      let rating = int(p.rating, 1, 25, 5);
      const kilos = dec(p.kilos, 0.1, 1000, 1);
      if (p.gearId) {
        const gid = str(p.gearId, 80);
        const g = (actor.gear || []).find((x) => x.id === gid);
        if (!g || !/explosiv/i.test(`${g.category} ${g.categoryEn || ''}`)) ctx.fail('Explosive not found in the inventory');
        if ((Number(g.qty) || 0) < kilos) ctx.fail('Not enough explosive: {n} kg left', { n: Number(g.qty) || 0 });
        g.qty = Math.round(((Number(g.qty) || 0) - kilos) * 100) / 100;
        if (g.qty <= 0) actor.gear = actor.gear.filter((x) => x !== g);
        explosive = g.nameEn || g.name;
        if (Number(g.rating) > 0) rating = int(g.rating, 1, 25, rating);
      }
      const devices = int(p.devices, 1, 100, 1);
      const detonator = (DETONATOR_IDS.includes(str(p.detonator, 20) as DetonatorKind) ? str(p.detonator, 20) : 'radio') as DetonatorKind;
      const antiRemoval = int(p.antiRemoval, 0, 12, 0);
      const tamped = !!p.tamped;
      const floor = minComplexity({ kilos, devices, detonator, antiRemoval, tamped });
      const asked = COMPLEXITIES.includes(str(p.complexity, 10) as ChargeComplexity) ? (str(p.complexity, 10) as ChargeComplexity) : floor;
      const complexity = complexityRank(asked) > complexityRank(floor) ? asked : floor;
      const forged = !!p.forged;
      const bt = buildTest({ devices, complexity }, { forged });
      const c: Charge = {
        id: ctx.uid('chg'), ts: ctx.now, ownerId: actor.id, name: str(p.name, 60).trim() || `${explosive || 'Charge'} ${kilos} kg`, explosive: explosive || 'Explosive',
        rating, kilos, devices, homemade: !!p.homemade, tamped, detonator, antiRemoval, complexity,
        build: { hits: 0, threshold: bt.threshold, minutes: bt.minutes, rolls: [], elapsed: 0, ...(forged ? { forged: true } : {}) },
        duds: 0, status: 'building', ...(actor.type === 'npc' && actor.hidden ? { gmOnly: true } : {}), ...(str(p.notes, 500) ? { notes: str(p.notes, 500) } : {}),
      };
      addCharge(slice(ctx.state), c);
      logDemo(ctx, c, tk('{name} prepares {charge} ({kg} kg, {n} device(s), {complexity}).'), { name: actor.name, kg: kilos, n: devices, complexity: { t: COMPLEXITY_LABEL[complexity] } });
      return { charge: c };
    },
  },

  // Shape the charge (R&G p. 177, 182): Demolitions + Logic [Mental], each hit ± 1 to the effective rating (up to `maxHits`),
  // once per charge; the blast becomes directional. { chargeId, direction: 'up'|'down', maxHits?, modifier?, explode? }
  'demolitions/shape': {
    role: 'any',
    handler(ctx: ActionContext, p: ShapePayload = {}) {
      const c = getCharge(ctx, p.chargeId);
      if (c.shaped) ctx.fail('This charge is already shaped');
      if (c.status === 'detonated') ctx.fail('This charge has already gone off');
      const roll = performRoll(ctx, {
        actorId: c.ownerId, skillId: 'demolitions', attr: 'LOG', label: tk('Shaping a charge'), modifier: int(p.modifier, -30, 30), explode: !!p.explode,
        secret: ctx.isGM && hiddenOwner(ctx, c),
      }, { rng: loadedRng() });
      const max = p.maxHits === undefined || p.maxHits === null || p.maxHits === '' ? roll.hits : int(p.maxHits, 0, roll.hits);
      const used = Math.min(roll.hits, max);
      c.shape = p.direction === 'down' ? -used : used;
      c.shaped = true;
      logDemo(ctx, c, tk('{charge} shaped: rating {sign}{n} (directional blast).'), { sign: c.shape < 0 ? '−' : '+', n: used });
      const { entry, ...out } = roll;
      return { roll: out, charge: c };
    },
  },

  // Build it (R&G p. 178): the Extended Demolitions + Logic [Mental] Test, rolled to the threshold (−1 die per roll, SR5
  // p. 48). A glitch: one device will not go off; a critical glitch: it explodes in the builder's hands. { chargeId, modifier? }
  'demolitions/build': {
    role: 'any',
    handler(ctx: ActionContext, p: BuildPayload = {}) {
      const c = getCharge(ctx, p.chargeId);
      if (c.status !== 'building') ctx.fail('This charge is already built');
      const builder = getActor(ctx, c.ownerId);
      const base = skillPool(builder, 'demolitions');
      const d = derive(builder);
      const pool = base.pool + d.woundModifier + int(p.modifier, -30, 30);
      if (pool <= 0) ctx.fail('Dice pool of zero: automatic failure');
      const limit = d.limits.mental;
      const rng = loadedRng();
      const need = c.build.threshold - c.build.hits;
      let total = 0;
      let glitches = 0;
      let boom = false;
      const rolls: number[] = [];
      for (let n = pool; n > 0 && total < need && rolls.length < 30; n--) {
        const r = rollDice(n, rng ? { rng } : {});
        if (r.critGlitch) {
          boom = true;
          break;
        }
        if (r.glitch) glitches++;
        const h = Math.min(r.hits, limit);
        rolls.push(h);
        total += h;
      }
      c.build.rolls.push(...rolls);
      c.build.hits += total;
      c.build.elapsed += (rolls.length + (boom ? 1 : 0)) * c.build.minutes;
      if (c.devices > 1 && glitches) c.duds = Math.min(c.devices, c.duds + glitches);
      const hidden = hiddenOwner(ctx, c);
      if (boom) {
        // Critical glitch: the charge goes off while being built (R&G p. 178) — on the builder.
        c.status = 'detonated';
        const tokMap = Object.values<GameMap>(ctx.state.maps || {}).find((m) => m.id === ctx.state.scene?.activeMapId && (m.tokens || []).some((t) => t.actorId === builder.id && !t.vehicleId));
        const tok = tokMap?.tokens.find((t) => t.actorId === builder.id && !t.vehicleId);
        const dv = trueDv(c);
        if (tokMap && tok) blastAt(ctx, c, tokMap, { x: tok.x, y: tok.y }, dv, blastFalloff(false), { gmOnly: hidden });
        else if (dv > 0) {
          pushAttack(ctx, {
            mapId: null, kind: 'blast', attackerId: builder.id, attackerName: builder.name, targetId: builder.id, targetTokenId: null, targetName: builder.name,
            weaponName: bi(c.name), hits: 0, dv, modifiedDv: dv, type: 'P', ap: NEAR_AP, meters: 0, status: 'soak', physical: true, chargeId: c.id, ...(hidden ? { gmOnly: true } : {}),
          });
        }
        c.result = { ts: ctx.now, dv, summary: { key: tk('{charge} explodes while being built!'), params: { charge: c.name } } };
        logDemo(ctx, c, tk('{charge} explodes while being built!'));
        return { exploded: true, rolls, charge: c };
      }
      const done = c.build.hits >= c.build.threshold;
      if (done) c.status = 'ready';
      logDemo(ctx, c, done ? tk('{charge} built: {hits}/{threshold} hits ({rolls}).') : tk('{charge}: {hits}/{threshold} hits so far ({rolls}).'), {
        hits: c.build.hits, threshold: c.build.threshold, rolls: rolls.join(' + ') || '0',
      });
      if (glitches && c.devices > 1) logDemo(ctx, c, tk('{charge}: a glitch while building — {n} device(s) will not go off.'), { n: glitches }, true);
      return { done, rolls, glitches, charge: c };
    },
  },

  // Place a built charge. { chargeId, mapId? (GM), x, y | tokenId (vehicle token), kind: 'ground'|'barrier'|'vehicle'|'building',
  //   barrier: material, thickness; vehicle: mode 'bomb'|'axle'|'passengers', fuel?, armorReduced?, thresholdBonus? (GM), thickness?, victims?: [{ actorId, meters }];
  //   building: structure, threshold?, gasLeak?; roll? (placement test), blueprints?, drone?, modifier? }
  'demolitions/place': {
    role: 'any',
    handler(ctx: ActionContext, p: PlacePayload = {}) {
      const c = getCharge(ctx, p.chargeId);
      if (c.status === 'building') ctx.fail('Build the charge first');
      if (c.status === 'detonated') ctx.fail('This charge has already gone off');
      const map = mapFor(ctx, p.mapId);
      const kind = str(p.kind, 20);
      let x = dec(p.x, -1, 10000, 0);
      let y = dec(p.y, -1, 10000, 0);
      let target: ChargeTarget;
      let threshold: number | null = null;
      if (kind === 'barrier') {
        const material = isMaterial(p.material) ? p.material : 'average';
        target = { kind: 'barrier', material, thickness: dec(p.thickness, 0.01, 10, 1) };
      } else if (kind === 'building') {
        const def = BUILDING_BY_ID[str(p.structure, 40)];
        const custom = int(p.threshold, 1, 5000, 0);
        if (!def && !custom) ctx.fail('Choose a structure');
        target = { kind: 'building', structure: def ? def.id : 'custom', threshold: custom && (ctx.isGM || !def) ? custom : def!.dv, ...(p.gasLeak ? { gasLeak: true } : {}) };
        threshold = structuralThreshold(!!p.blueprints);
      } else if (kind === 'vehicle') {
        const tid = str(p.tokenId, 80);
        const tok = map && tid ? (map.tokens || []).find((t) => t.id === tid) : null;
        if (!tok || !tok.vehicleId || !tok.actorId || (!ctx.isGM && tok.hidden)) ctx.fail('Vehicle not found');
        const owner = ctx.state.actors[tok.actorId];
        const v: Vehicle | null = owner ? vehicleOf(owner, tok.vehicleId) : null;
        if (!owner || !v) ctx.fail('Vehicle not found');
        const mode = (['bomb', 'axle', 'passengers'].includes(str(p.mode, 20)) ? str(p.mode, 20) : 'bomb') as 'bomb' | 'axle' | 'passengers';
        const cap = dronePayload(v);
        if (cap !== null && kilosPerDevice(c) > cap) ctx.fail('{vehicle} can carry {n} kg of explosives at most', { vehicle: biName(v), n: cap });
        const victims = Array.isArray(p.victims)
          ? p.victims.slice(0, 12).filter(isObj).map((o) => ({ actorId: str(o.actorId, 80), meters: dec(o.meters, 0, 20, 0) })).filter((o) => !!ctx.state.actors[o.actorId])
          : [];
        x = tok.x;
        y = tok.y;
        target = {
          kind: 'vehicle', actorId: owner.id, vehicleId: v.id, tokenId: tok.id, mode, fuel: p.fuel === undefined ? !isElectricVehicle(v) : !!p.fuel,
          armorReduced: int(p.armorReduced, 0, 50, 0), ...(ctx.isGM && p.thresholdBonus ? { thresholdBonus: int(p.thresholdBonus, -20, 100, 0) } : {}),
          ...(mode === 'axle' ? { thickness: dec(p.thickness, 0.01, 1, 0.1) } : {}), ...(mode === 'passengers' ? { victims } : {}),
        };
        if (mode === 'axle') threshold = AXLE_THRESHOLD;
      } else target = { kind: 'ground' };
      if (!map && (target.kind === 'ground' || target.kind === 'vehicle')) ctx.fail('No map shown');
      c.placed = { mapId: map?.id || null, x, y, target, ...(p.drone ? { drone: true } : {}) };
      c.status = 'placed';
      // Placement test (axle (3), structural points (6 / 4)): Demolitions + Logic [Mental]; a drone −3 dice.
      let roll = null;
      if (p.roll && threshold !== null) {
        const r = performRoll(ctx, {
          actorId: c.ownerId, skillId: 'demolitions', attr: 'LOG', label: tk('Placing a charge'), modifier: int(p.modifier, -30, 30) + (p.drone ? DRONE_PLANT_MOD : 0),
          secret: ctx.isGM && hiddenOwner(ctx, c),
        }, { rng: loadedRng() });
        c.placed.placeHits = r.hits;
        if (target.kind === 'vehicle' && r.glitch) c.placed.gasTank = true;
        if (target.kind === 'building' && r.hits < threshold) c.placed.misplaced = true;
        const { entry, ...out } = r;
        roll = out;
      }
      logDemo(ctx, c, tk('{charge} is placed.'));
      return { charge: c, roll, threshold };
    },
  },

  // Detonate a placed charge (its owner's player or the GM). { chargeId }
  'demolitions/detonate': {
    role: 'any',
    handler(ctx: ActionContext, p: { chargeId?: unknown } = {}) {
      const c = getCharge(ctx, p.chargeId);
      if (c.status !== 'placed' || !c.placed) ctx.fail('Place the charge first');
      c.result = detonate(ctx, c);
      return { charge: c };
    },
  },

  // Remove a charge (owner's player or GM): not yet detonated ones are disarmed and lost.
  'demolitions/remove': {
    role: 'any',
    handler(ctx: ActionContext, p: { chargeId?: unknown } = {}) {
      const c = getCharge(ctx, p.chargeId);
      const s = slice(ctx.state);
      s.charges = s.charges.filter((x) => x !== c);
      return { ok: true };
    },
  },

  // GM: the secret shift of a homemade explosive (± 15), duds, misplaced, notes, status back to ready (picked up again).
  'demolitions/gm': {
    role: 'gm',
    handler(ctx: ActionContext, p: GmPayload = {}) {
      const c = getCharge(ctx, p.chargeId);
      if (p.shift !== undefined) c.shift = int(p.shift, -15, 15, 0);
      if (p.duds !== undefined) c.duds = int(p.duds, 0, c.devices, 0);
      if (p.misplaced !== undefined && c.placed) c.placed.misplaced = !!p.misplaced;
      if (p.notes !== undefined) c.notes = str(p.notes, 500);
      if (p.status === 'ready' && c.status === 'placed') {
        c.status = 'ready';
        delete c.placed;
      }
      return { charge: c };
    },
  },
};

if (process.env.SR_DEMOLITIONS_TEST === '1') {
  actions['demolitions/testDice'] = {
    role: 'gm',
    handler(_ctx: ActionContext, p: { faces?: unknown } = {}) {
      testFaces = Array.isArray(p.faces) ? p.faces.slice(0, 200).map((f) => int(f, 1, 6, 1)) : [];
      return { faces: testFaces };
    },
  };
}

const mod: ServerModule = {
  name: 'demolitions',
  init(state: TableState) {
    slice(state);
  },
  actions,
  filter: filterView,
};

export default mod;
