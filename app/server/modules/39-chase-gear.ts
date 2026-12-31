// What vehicles drop behind them in a chase (oil, road strips, smoke: Rigger 5.0 p. 152-161), and what magic or a decker does to
// one (Accident, Movement: SR5 p. 394, 399; Slow Vehicle: Street Grimoire p. 118; Ice Sheet: SR5 p. 293; a reboot). Core and
// Rigger 5.0 chases alike. Rules: shared/chase-gear.ts.
import { biName } from '../../shared/names.ts';
import { activeChase, chaseExt, chaseSpells, getChaseVehicle, int, note, nobodyDrives, pruneChase, str, type ChaseUnit } from './34-vehicles.ts';
import { addVehicleSoak } from './33-attacks.ts';
import { performRoll } from './10-characters.ts';
import { recordAction } from '../lib/combat-actions.ts';
import { driverOf, getVehicle, mayControl, vehicleOf } from '../lib/vehicles.ts';
import {
  CHASE_POWERS, OIL_THRESHOLD, STRIPS, ZAPPER_DV, caughtBy, chasePowersOf, chaseSpellKind, dropsOf, hasRunFlat, hasTires, movementThreshold, type ChasePower,
} from '../../shared/chase-gear.ts';
import { speedClass, terrainOf, topSpeed } from '../../shared/chase-r5.ts';
import { DEFAULT_MANEUVER } from '../../shared/chase.ts';
import { vehicleDestroyed, vehicleStats } from '../../shared/vehicles.ts';
import { uid } from '../../shared/util.ts';
import type { ActionContext, Actor, ChasePending, ChaseState, I18nMessage, RoadStripKind, ServerModule } from '../../shared/types.ts';

const tk = (s: string): string => s;
const STRIP_BI: Record<RoadStripKind, { fr: string; en: string }> = {
  spike: { fr: 'Herse', en: 'Spike strip' }, zapper: { fr: 'Foudroyeur', en: 'Zapper strip' }, tracking: { fr: 'Traceur matriciel', en: 'Tracking strip' },
};
const stripOf = (ctx: ActionContext, kind: unknown): RoadStripKind => {
  const s = STRIPS.find((x) => x.kind === kind);
  if (!s) ctx.fail('Choose the road strip');
  return s.kind;
};

/** The vehicle passes a Vehicle Test [Handling] or crashes. */
function owes(c: ChaseState, x: ChaseUnit, threshold: number, reason: I18nMessage): void {
  const pend: ChasePending = { id: uid('chp'), chaseVehicleId: x.cv.id, threshold, terrain: terrainOf(c, x.cv), onFail: 'crash', env: 'handling', reason };
  c.pending.push(pend);
}

/** Driver or drone: a Free Action (R5 p. 161). */
function spendFree(ctx: ActionContext, x: ChaseUnit, label: I18nMessage): void {
  const driver = driverOf(ctx.state, x.owner, x.vehicle);
  const e = driver ? null : ctx.state.combat?.entries.find((n) => n.kind === 'drone' && n.vehicleId === x.vehicle.id && !n.out);
  if (driver || e) recordAction(ctx, driver ? { actorId: driver.id } : { entryId: e!.id }, { type: 'free', label, auto: true });
}

function drop(ctx: ActionContext, p: { id?: unknown; modId?: unknown; strip?: unknown }): { caught: string[]; left: number | null } {
  const c = activeChase(ctx);
  pruneChase(ctx.state);
  const x = getChaseVehicle(ctx, c, p.id);
  const vehicle = biName(x.vehicle);
  if (!mayControl(ctx, x.owner, x.vehicle)) ctx.fail('That is not your vehicle');
  if (x.cv.crashed) ctx.fail('{vehicle} has crashed', { vehicle });
  if (vehicleDestroyed(x.vehicle)) ctx.fail('{vehicle} is destroyed', { vehicle });
  if (x.cv.stuck) ctx.fail('{vehicle} is stuck', { vehicle });
  if (x.cv.lost && !ctx.isGM) ctx.fail('{vehicle} has lost the quarry', { vehicle });
  if (nobodyDrives(ctx.state, x.cv, x.owner, x.vehicle)) ctx.fail('{vehicle}: nobody at the wheel', { vehicle });
  const d = dropsOf(x.vehicle).find((o) => o.mod.id === str(p.modId, 80));
  if (!d) ctx.fail('This vehicle does not carry that');
  if (d.left === 0) ctx.fail('{item} is empty: refill it', { item: { t: d.def.label } });
  const { kind } = d.def;
  // An ejector holds one type of strip until it is refilled.
  const strip = kind === 'strip' ? (d.mod.used && d.mod.strip) || stripOf(ctx, p.strip || d.mod.strip) : null;
  if (strip) d.mod.strip = strip;
  if (d.def.charges) d.mod.used = (d.mod.used || 0) + 1;
  const what = strip ? STRIPS.find((s) => s.kind === strip)!.label : d.def.label;
  const hidden = !!x.cv.hidden;
  spendFree(ctx, x, { t: tk('{action} — {vehicle}'), params: { action: { t: what }, vehicle } });
  const caught = caughtBy(c, (cv) => speedClass(vehicleOf(ctx.state.actors[cv.actorId], cv.vehicleId) || {}), x.cv, kind);
  note(ctx, tk('{vehicle} drops: {what}.'), { vehicle, what: { t: what } }, hidden);
  for (const cv of caught) {
    const t = getChaseVehicle(ctx, c, cv.id);
    const target = biName(t.vehicle);
    const secret = hidden || !!cv.hidden;
    if (kind === 'smoke' || kind === 'thermalSmoke') {
      (cv.turn ||= {}).smoke = kind;
      note(ctx, tk('{target} drives through the smoke: moderate visibility this turn.'), { target }, secret);
    } else if (kind === 'oil') {
      owes(c, t, OIL_THRESHOLD, { t: tk('Oil on the road: a Vehicle Test or a crash') });
    } else if (strip === 'spike') {
      if (!hasTires(t.vehicle) || hasRunFlat(t.vehicle)) {
        note(ctx, tk('{target}: its tires hold on the spike strip.'), { target }, secret);
        continue;
      }
      // Flat tires: −2 dice, even when the driver keeps control (R5 p. 152).
      const b = (t.vehicle.breakdowns ||= {});
      b.tires = Math.max(1, b.tires || 0);
      note(ctx, tk('{target}: flat tires, −2 to Vehicle Tests.'), { target }, secret);
      owes(c, t, c.maneuver ?? DEFAULT_MANEUVER, { t: tk('Spike strip: a Vehicle Test or a crash') });
    } else if (strip === 'zapper') {
      addVehicleSoak(ctx, { owner: t.owner, vehicle: t.vehicle, dv: ZAPPER_DV, attacker: x.owner, attackerName: x.vehicle.name, weaponName: STRIP_BI.zapper, electric: true, gmOnly: secret });
    } else {
      // The players know about the tags they left, not about the ones on them.
      note(ctx, tk('A stealth tag of {vehicle} sticks to {target}.'), { vehicle, target }, secret || x.owner.type === 'npc');
    }
  }
  return { caught: ctx.isGM ? caught.map((cv) => cv.name) : caught.filter((cv) => !cv.hidden).map((cv) => cv.name), left: d.def.charges ? (d.left ?? 0) - 1 : null };
}

/** Accident or Movement of a spirit or a critter on a chase vehicle (Complex Action, line of sight: the GM's call). */
function power(ctx: ActionContext, p: { actorId?: unknown; power?: unknown; targetId?: unknown; dir?: unknown; modifier?: unknown }): object {
  const c = activeChase(ctx);
  const actor = ctx.state.actors[str(p.actorId, 80)];
  if (!actor || !ctx.owns(actor.id)) ctx.fail('That is not your character');
  const id = chasePowersOf(actor).find((x) => x === p.power);
  if (!id) ctx.fail('{name} does not have this power', { name: actor.name });
  const x = getChaseVehicle(ctx, c, p.targetId);
  if (x.cv.hidden && !ctx.isGM) ctx.fail('Vehicle not in the chase');
  const target = biName(x.vehicle);
  if (x.cv.crashed) ctx.fail('{vehicle} has crashed', { vehicle: target });
  const def = CHASE_POWERS[id as ChasePower];
  const hidden = !!x.cv.hidden || (actor.type === 'npc' && !!actor.hidden);
  const secret = hidden && ctx.isGM ? { secret: true } : {};
  // One Movement at a time on a target (SR5 p. 399).
  if (id === 'movement' && x.cv.magic?.some((m) => m.kind === 'movement')) ctx.fail('The Movement power already acts on this vehicle');
  const roll = performRoll(ctx, { actorId: actor.id, attr: 'MAG', attr2: 'WIL', label: def.label, limit: null, modifier: int(p.modifier, -30, 30), ...secret });
  recordAction(ctx, { actorId: actor.id }, { type: 'complex', label: { t: tk('{action} — {vehicle}'), params: { action: { t: def.label }, vehicle: target } }, auto: true });
  const name = actor.name;
  if (id === 'movement') {
    const need = movementThreshold(vehicleStats(x.vehicle).body);
    if (roll.hits < need) {
      note(ctx, tk('{name}: Movement has no hold on {target} ({hits} hit(s) vs {n}).'), { name, target, hits: roll.hits, n: need }, hidden);
      return { hits: roll.hits, need };
    }
    const speed = roll.hits * vehicleStats(x.vehicle).accel * (int(p.dir, -1, 1, 1) < 0 ? -1 : 1);
    (x.cv.magic ||= []).push({ id: uid('chm'), kind: 'movement', by: actor.id, name: hidden ? '' : actor.name, speed, next: c.round + 1 });
    note(ctx, speed < 0 ? tk('{name}: Movement slows {target}, Speed −{n} from the next turn.') : tk('{name}: Movement speeds up {target}, Speed +{n} from the next turn.'), { name, target, n: Math.abs(speed) }, hidden);
    return { hits: roll.hits, need, speed };
  }
  // The driver resists with REA + INT; on autopilot the Pilot stands for both (SR5 p. 270).
  const driver = driverOf(ctx.state, x.owner, x.vehicle);
  const pilot = vehicleStats(x.vehicle).pilot;
  const label = tk('Resist: Accident');
  const r = driver
    ? performRoll({ ...ctx, owns: () => true }, { actorId: driver.id, attr: 'REA', attr2: 'INT', label, limit: null, ...secret })
    : performRoll(ctx, { label, limit: null, ...secret }, { basePool: { pool: Math.max(1, pilot * 2), parts: [`Pilot ×2 ${pilot * 2}`] }, author: x.vehicle.name, logExtra: { actorId: x.owner.id } });
  const net = roll.hits - r.hits;
  if (net <= 0) {
    note(ctx, tk('{name}: {target} avoids the accident.'), { name, target }, hidden);
    return { hits: roll.hits, net };
  }
  if (net >= 4 || x.cv.glitch !== 'critical') x.cv.glitch = net >= 4 ? 'critical' : 'glitch';
  note(ctx, net >= 4 ? tk('{name}: Accident on {target}, as a critical glitch at the wheel ({n} net hits): the GM confirms the crash.') : tk('{name}: Accident on {target}, as a glitch at the wheel ({n} net hit(s)): the GM decides.'), { name, target, n: net }, hidden);
  return { hits: roll.hits, net };
}

// Slow Vehicle and Ice Sheet cast at a chase vehicle (47-magic 'magic/cast' { chaseVehicleId }).
chaseSpells.check = (ctx, id, spell) => {
  const x = getChaseVehicle(ctx, activeChase(ctx), id);
  if (x.cv.hidden && !ctx.isGM) ctx.fail('Vehicle not in the chase');
  if (x.cv.crashed) ctx.fail('{vehicle} has crashed', { vehicle: biName(x.vehicle) });
  if (!chaseSpellKind(spell)) ctx.fail('This spell has no effect on a chase vehicle here: the GM applies it');
};
chaseSpells.done = (ctx, id, { caster, spell, hits, net, sustainedId }) => {
  const c = activeChase(ctx);
  const x = getChaseVehicle(ctx, c, id);
  const target = biName(x.vehicle);
  const hidden = !!x.cv.hidden || (caster.type === 'npc' && !!caster.hidden);
  if (chaseSpellKind(spell) === 'ice') {
    owes(c, x, c.maneuver ?? DEFAULT_MANEUVER, { t: tk('Ice on the road: a Vehicle Test or a crash') });
    note(ctx, tk('{name}: ice under {target}.'), { name: caster.name, target }, hidden);
    return;
  }
  const n = net ?? hits;
  if (n <= 0) note(ctx, tk('{name}: {target} resists the spell.'), { name: caster.name, target }, hidden);
  if (n <= 0 || !sustainedId) return; // resisted, or let go at once
  (x.cv.magic ||= []).push({ id: uid('chm'), kind: 'slow', by: caster.id, name: hidden ? '' : caster.name, speed: n, sustainedId });
  if (x.cv.speed !== undefined) x.cv.speed = Math.min(x.cv.speed, topSpeed(x.cv, x.vehicle));
  note(ctx, tk('{name} slows {target}: Speed −{n} while the spell is sustained.'), { name: caster.name, target, n }, hidden);
};

chaseExt.endTurn.push((ctx, c) => {
  for (const cv of c.vehicles) {
    // Movement acts from the Combat Turn after it; it ends with the spirit.
    if (cv.magic) {
      cv.magic = cv.magic.filter((m) => ctx.state.actors[m.by]);
      for (const m of cv.magic) if (m.next && m.next <= c.round + 1) delete m.next;
      if (!cv.magic.length) delete cv.magic;
    }
    // Off until the end of the turn after the reboot (SR5 p. 242).
    if (cv.stuck?.how === 'offline' && cv.stuck.round < c.round) {
      delete cv.stuck;
      note(ctx, tk('{vehicle} is back online.'), { vehicle: cv.name }, !!cv.hidden);
    }
  }
});

const mod: ServerModule = {
  name: 'chaseGear',
  actions: {
    // Drop oil, a road strip or smoke behind the vehicle (Free Action). { id (chase vehicle), modId, strip?: 'spike'|'zapper'|'tracking' }
    'chaseGear/drop': { role: 'any', handler: (ctx: ActionContext, p: { id?: unknown; modId?: unknown; strip?: unknown } = {}) => drop(ctx, p) },
    // Refill a sprayer or an ejector, out of a chase (the GM any time). { actorId, vehicleId, modId, strip? }
    'chaseGear/refill': {
      role: 'any',
      handler(ctx: ActionContext, p: { actorId?: unknown; vehicleId?: unknown; modId?: unknown; strip?: unknown } = {}) {
        const { owner, vehicle } = getVehicle(ctx, str(p.actorId, 80), str(p.vehicleId, 80));
        if (!mayControl(ctx, owner, vehicle)) ctx.fail('That is not your vehicle');
        const c = ctx.state.chase;
        if (!ctx.isGM && c?.active && c.vehicles.some((x) => x.actorId === owner.id && x.vehicleId === vehicle.id)) ctx.fail('Not in the middle of a chase');
        const d = dropsOf(vehicle).find((o) => o.mod.id === str(p.modId, 80));
        if (!d?.def.charges) ctx.fail('Nothing to refill');
        delete d.mod.used;
        if (d.def.kind === 'strip' && p.strip) d.mod.strip = stripOf(ctx, p.strip);
        return {};
      },
    },
    // Accident or Movement. { actorId (spirit, critter), power: 'accident'|'movement', targetId (chase vehicle), dir?: 1|-1, modifier? }
    'chaseGear/power': { role: 'any', handler: (ctx: ActionContext, p: { actorId?: unknown; power?: unknown; targetId?: unknown; dir?: unknown; modifier?: unknown } = {}) => power(ctx, p) },
    // End what a spirit does to a vehicle (its player, the GM); a spell ends where it is sustained. { id, magicId }
    'chaseGear/endMagic': {
      role: 'any',
      handler(ctx: ActionContext, p: { id?: unknown; magicId?: unknown } = {}) {
        const { cv } = getChaseVehicle(ctx, activeChase(ctx), p.id);
        const m = cv.magic?.find((x) => x.id === str(p.magicId, 60));
        if (!m) ctx.fail('Nothing to end');
        if (!ctx.owns(m.by)) ctx.fail('That is not your character');
        if (m.sustainedId && !ctx.isGM) ctx.fail('Stop sustaining the spell in the Magic tab');
        cv.magic = cv.magic!.filter((x) => x !== m);
        if (!cv.magic.length) delete cv.magic;
        return {};
      },
    },
    // GM: the result of a decker, a power or the road on a vehicle. { id, effect: 'test'|'reboot'|'glitch'|'critical' }
    'chaseGear/effect': {
      handler(ctx: ActionContext, p: { id?: unknown; effect?: unknown } = {}) {
        const c = activeChase(ctx);
        const x = getChaseVehicle(ctx, c, p.id);
        const vehicle = biName(x.vehicle);
        if (x.cv.crashed) ctx.fail('{vehicle} has crashed', { vehicle });
        const gm = !!x.cv.hidden;
        if (p.effect === 'test') owes(c, x, c.maneuver ?? DEFAULT_MANEUVER, { t: tk('The GM asks for a Vehicle Test, or a crash') });
        else if (p.effect === 'reboot') {
          x.cv.stuck = { how: 'offline', round: c.round };
          note(ctx, tk('{vehicle} reboots: off until the end of the next turn.'), { vehicle }, gm);
        } else if (p.effect === 'glitch' || p.effect === 'critical') x.cv.glitch = p.effect;
        else ctx.fail('Unknown effect');
        return {};
      },
    },
  },
};
export default mod;
