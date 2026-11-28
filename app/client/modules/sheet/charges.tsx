// Explosive charges on the sheet (Gear tab, Run & Gun « Advanced Demolitions » p. 175-191): make a charge from the
// inventory's explosives, shape it, build it (Extended Test), place it on the shown map (ground, barrier, vehicle, building)
// and detonate it. Server: server/modules/36-demolitions.ts; rules: shared/demolitions.ts (the cards preview its numbers).
import { useState } from 'react';
import { Button, NumberInput, Select, TextInput, Toggle, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t, tk, tn } from '../../lib/i18n.ts';
import {
  BUILDINGS, COMPLEXITIES, COMPLEXITY_LABEL, DETONATORS, MATERIALS, VEHICLE_CLASS_LABEL, buildTest, chargeSummary, durationParts, materialAt, minComplexity,
  vehicleClass, vehicleThreshold,
} from '/shared/demolitions.ts';
import { Overlay, itemLabel } from './common.tsx';
import { BookRef } from '../books/BookRef.tsx';
import type { Actor, Charge, ChargeComplexity, DetonatorKind, GameView, Gear } from '../../../shared/types.ts';
import type { SheetCtx } from './types.ts';
import './charges.css';

// send() already toasts the server's error.
const act = (type: string, payload: object) => send(type, payload).catch(() => null);
const isExplosive = (g: Gear): boolean => /explosiv/i.test(`${g.category} ${g.categoryEn || ''}`) && !/detonat|exploder|fuse|briefcase|scanner|power/i.test(`${g.name} ${g.nameEn || ''}`);
const STATUS_LABEL: Record<Charge['status'], string> = { building: tk('being built'), ready: tk('ready'), placed: tk('placed'), detonated: tk('detonated') };
const UNIT_KEY = { min: tk('{n} min'), h: tk('{n} h'), d: tk('{n} day(s)') };
const duration = (minutes: number): string => {
  const p = durationParts(minutes);
  return t(UNIT_KEY[p.unit], { n: p.n });
};

/** Who may see the section: the GM, a character with Demolitions, explosives in the inventory, or charges. */
export function showCharges(s: SheetCtx): boolean {
  const { actor, game, gm } = s;
  if (gm) return true;
  return (actor.skills || []).some((k) => k.id === 'demolitions' && k.rating > 0) || (actor.gear || []).some(isExplosive) || chargesOf(game, actor).length > 0;
}
const chargesOf = (game: GameView, actor: Actor): Charge[] => (game.demolitions?.charges || []).filter((c) => c.ownerId === actor.id);

export function ChargesSection({ s }: { s: SheetCtx }) {
  const { actor, game, gm, own } = s;
  const [creating, setCreating] = useState(false);
  const list = chargesOf(game, actor);
  return <>
    <h4 className="section-title row spread">
      <span>{t('Explosive charges')} <BookRef source="RG" page={176} /></span>
      {own && <Button small onClick={() => setCreating(true)}>{t('New charge')}</Button>}
    </h4>
    {list.length
      ? <div className="sh-cards sh-cards-wide">{list.map((c) => <ChargeCard key={c.id} s={s} c={c} />)}</div>
      : <div className="muted small">{t('No charge.')}</div>}
    {creating && <NewChargeDialog actor={actor} gm={gm} onClose={() => setCreating(false)} />}
  </>;
}

function ChargeCard({ s, c }: { s: SheetCtx; c: Charge }) {
  const { gm, own, game } = s;
  const [dialog, setDialog] = useState<'shape' | 'place' | null>(null);
  const believed = chargeSummary(c, { gm: false });
  const truth = gm ? chargeSummary(c, { gm: true }) : null;
  return <div className={'sh-card sh-card-split chg-card chg-' + c.status}>
    <div className="sh-card-main">
      <div className="row spread wrap">
        <b>{c.name}</b>
        <span className="badge">{t(STATUS_LABEL[c.status])}</span>
      </div>
      <div className="faint small">
        {c.explosive}{c.homemade ? ` · ${t('homemade')}` : ''} · {t('{kg} kg', { kg: c.kilos })} · {tn(c.devices, '{n} device', '{n} devices')}
      </div>
      <div className="row wrap gap-s small">
        <span title={t('Effective rating (Demolitions shaping hits included)')}>{t('Rating {n}', { n: believed.rating })}</span>
        <span className="mono">{believed.dud ? t('cannot explode') : t('{dv}P per device', { dv: believed.dv })}</span>
        <span className="faint">{believed.directional ? t('directional, −1 per meter') : t('circular, −2 per meter')}</span>
        {c.tamped && <span className="badge badge-amber">{t('tamped')}</span>}
      </div>
      {truth && (truth.rating !== believed.rating || c.duds > 0) && <div className="small chg-gm">
        {t('GM: true rating {n}, {dv}P', { n: truth.rating, dv: truth.dv })}{c.duds ? ` · ${tn(c.duds, '{n} dud', '{n} duds')}` : ''}
      </div>}
      <div className="faint small">
        {t(COMPLEXITY_LABEL[c.complexity])} · {t(DETONATORS.find((d) => d.id === c.detonator)?.label || c.detonator)}
        {c.antiRemoval ? ` · ${t('{n} anti-removal', { n: c.antiRemoval })}` : ''}
      </div>
      <div className="small">
        {t('Building: {hits}/{threshold} hits, {time} spent (one roll per {interval})', { hits: c.build.hits, threshold: c.build.threshold, time: duration(c.build.elapsed), interval: duration(c.build.minutes) })}
      </div>
      {c.result && <div className="small chg-result">{t(c.result.summary.key, c.result.summary.params)}</div>}
    </div>
    {(own || gm) && c.status !== 'detonated' && <div className="sh-card-side col gap-s">
      {!c.shaped && <Button small onClick={() => setDialog('shape')}>{t('Shape (Demolitions + LOG)')}</Button>}
      {c.status === 'building' && <Button small onClick={() => act('demolitions/build', { chargeId: c.id })}>{t('Build (Extended Test)')}</Button>}
      {c.status === 'ready' && <Button small onClick={() => setDialog('place')}>{t('Place…')}</Button>}
      {c.status === 'placed' && <Button small variant="danger" onClick={async () => {
        if (await confirmAction(t('Detonate {charge}?', { charge: c.name }))) act('demolitions/detonate', { chargeId: c.id });
      }}>💥 {t('Detonate')}</Button>}
      {c.status === 'placed' && gm && <Button small onClick={() => act('demolitions/gm', { chargeId: c.id, status: 'ready' })}>{t('Pick it up')}</Button>}
      {gm && <div className="row gap-s small chg-gm">
        <span title={t('Secret change of a homemade explosive\'s rating (± 15)')}>{t('Shift')}</span>
        <NumberInput small value={c.shift || 0} min={-15} max={15} onChange={(v) => act('demolitions/gm', { chargeId: c.id, shift: v })} />
        <span>{t('Duds')}</span>
        <NumberInput small value={c.duds} min={0} max={c.devices} onChange={(v) => act('demolitions/gm', { chargeId: c.id, duds: v })} />
      </div>}
      <Button small variant="ghost" onClick={async () => {
        if (await confirmAction(t('Remove {charge}?', { charge: c.name }))) act('demolitions/remove', { chargeId: c.id });
      }}>{t('Remove')}</Button>
    </div>}
    {dialog === 'shape' && <ShapeDialog c={c} onClose={() => setDialog(null)} />}
    {dialog === 'place' && <PlaceDialog c={c} game={game} gm={gm} onClose={() => setDialog(null)} />}
  </div>;
}

function NewChargeDialog({ actor, gm, onClose }: { actor: Actor; gm: boolean; onClose: () => void }) {
  const stock = (actor.gear || []).filter(isExplosive);
  const [gearId, setGearId] = useState<string>(stock[0]?.id || '');
  const [explosive, setExplosive] = useState('');
  const [rating, setRating] = useState(5);
  const [kilos, setKilos] = useState(1);
  const [devices, setDevices] = useState(1);
  const [homemade, setHomemade] = useState(false);
  const [detonator, setDetonator] = useState<DetonatorKind>('radio');
  const [antiRemoval, setAnti] = useState(0);
  const [tamped, setTamped] = useState(false);
  const [complexity, setComplexity] = useState<ChargeComplexity | ''>('');
  const [forged, setForged] = useState(false);
  const [name, setName] = useState('');
  const g = stock.find((x) => x.id === gearId) || null;
  const r = g && Number(g.rating) > 0 ? Number(g.rating) : rating;
  const floor = minComplexity({ kilos, devices, detonator, antiRemoval, tamped });
  const cx: ChargeComplexity = complexity && COMPLEXITIES.indexOf(complexity) > COMPLEXITIES.indexOf(floor) ? complexity : floor;
  const bt = buildTest({ devices, complexity: cx }, { forged });
  const preview = chargeSummary({ rating: r, kilos, devices, tamped, shaped: false } as Charge, { gm: false });
  const create = async () => {
    const res = await act('demolitions/create', {
      actorId: actor.id, name: name.trim() || `${g ? itemLabel(g) : explosive.trim() || t('Explosive')} ${kilos} kg`,
      kilos, devices, homemade, detonator, antiRemoval, tamped, complexity: cx, forged,
      ...(g ? { gearId: g.id } : { explosive: explosive.trim() || t('Explosive'), rating }),
    });
    if (res) onClose();
  };
  return <Overlay title={t('New charge — {name}', { name: actor.name })} onClose={onClose} width={500}>
    <div className="col gap-s">
      <div className="faint small">{t('DV per device = effective rating × √(kg per device), rounded up.')} <BookRef source="RG" page={176} /></div>
      <div className="chg-grid">
        <span className="field-label">{t('Name')}</span>
        <TextInput live value={name} onChange={setName} placeholder={t('Charge')} />
        <span className="field-label">{t('Explosive')}</span>
        <Select value={gearId} onChange={setGearId} options={[...stock.map((x) => ({ value: x.id, label: `${itemLabel(x)}${x.rating ? ` R${x.rating}` : ''} (${t('{kg} kg', { kg: x.qty })})` })), { value: '', label: t('Other (not in the inventory)') }]} />
        {!g && <>
          <span className="field-label">{t('Material')}</span>
          <TextInput live value={explosive} onChange={setExplosive} placeholder={t('Plastic explosive')} />
          <span className="field-label">{t('Rating')}</span>
          <NumberInput small value={rating} min={1} max={25} onChange={setRating} />
        </>}
        <span className="field-label">{t('Kilograms')}</span>
        <NumberInput small value={kilos} min={0.1} max={g ? Number(g.qty) || 0 : gm ? 1000 : 100} step={0.1} onChange={setKilos} />
        <span className="field-label">{t('Devices')}</span>
        <NumberInput small value={devices} min={1} max={100} onChange={setDevices} />
        <span className="field-label">{t('Detonator')}</span>
        <Select value={detonator} onChange={(v) => setDetonator(v as DetonatorKind)} options={DETONATORS.map((d) => ({ value: d.id, label: t(d.label) }))} />
        <span className="field-label">{t('Anti-removal')}</span>
        <NumberInput small value={antiRemoval} min={0} max={12} onChange={setAnti} />
        <span className="field-label">{t('Complexity')}</span>
        <Select value={cx} onChange={(v) => setComplexity(v as ChargeComplexity)} options={COMPLEXITIES.map((x) => ({ value: x, label: t(COMPLEXITY_LABEL[x]), disabled: COMPLEXITIES.indexOf(x) < COMPLEXITIES.indexOf(floor) }))} />
      </div>
      <div className="row wrap gap">
        <Toggle value={tamped} onChange={setTamped} label={t('Tamped (× 4 on what it is placed on)')} />
        {!g && <Toggle value={homemade} onChange={setHomemade} label={t('Homemade')} />}
        <Toggle value={forged} onChange={setForged} label={t('Mimic another bomb maker (threshold × 2)')} />
      </div>
      <div className="small">
        {t('{dv}P per device · Extended Test threshold {threshold}, one roll per {interval}', { dv: preview.dv, threshold: bt.threshold, interval: duration(bt.minutes) })} <BookRef source="RG" page={178} />
      </div>
      <div className="row gap-s"><Button variant="primary" onClick={create}>{t('Create')}</Button><Button onClick={onClose}>{t('Cancel')}</Button></div>
    </div>
  </Overlay>;
}

function ShapeDialog({ c, onClose }: { c: Charge; onClose: () => void }) {
  const [direction, setDirection] = useState<'up' | 'down'>('up');
  const [max, setMax] = useState(0);
  const [limitHits, setLimitHits] = useState(false);
  const [modifier, setModifier] = useState(0);
  return <Overlay title={t('Shape — {charge}', { charge: c.name })} onClose={onClose} width={440}>
    <div className="col gap-s">
      <div className="faint small">{t('Demolitions + Logic [Mental]: each hit raises or lowers the effective rating by 1; the blast becomes directional.')} <BookRef source="RG" page={177} /></div>
      <Select value={direction} onChange={(v) => setDirection(v as 'up' | 'down')} options={[{ value: 'up', label: t('More powerful (+1 per hit)') }, { value: 'down', label: t('More precise (−1 per hit, breaching)') }]} />
      <div className="row wrap gap-s">
        <Toggle value={limitHits} onChange={setLimitHits} label={t('Use at most')} />
        {limitHits && <NumberInput small value={max} min={0} max={20} onChange={setMax} />}
        <span className="field-label">{t('Modifier')}</span>
        <NumberInput small value={modifier} min={-20} max={20} onChange={setModifier} />
      </div>
      <div className="row gap-s">
        <Button variant="primary" onClick={async () => {
          const r = await act('demolitions/shape', { chargeId: c.id, direction, modifier, ...(limitHits ? { maxHits: max } : {}) });
          if (r) onClose();
        }}>{t('Roll')}</Button>
        <Button onClick={onClose}>{t('Cancel')}</Button>
      </div>
    </div>
  </Overlay>;
}

type PlaceKind = 'ground' | 'barrier' | 'vehicle' | 'building';

function PlaceDialog({ c, game, gm, onClose }: { c: Charge; game: GameView; gm: boolean; onClose: () => void }) {
  const map = game.maps?.[game.scene?.activeMapId as string] || null;
  const ownTok = (map?.tokens || []).find((tt) => tt.actorId === c.ownerId && !tt.vehicleId) || null;
  const vehicleToks = (map?.tokens || []).filter((tt) => tt.vehicleId && tt.actorId && (gm || !tt.hidden));
  const [kind, setKind] = useState<PlaceKind>('ground');
  const [x, setX] = useState(ownTok ? ownTok.x : 0);
  const [y, setY] = useState(ownTok ? ownTok.y : 0);
  const [material, setMaterial] = useState('average');
  const [thickness, setThickness] = useState(1);
  const [tokenId, setTokenId] = useState(vehicleToks[0]?.id || '');
  const [mode, setMode] = useState<'bomb' | 'axle' | 'passengers'>('bomb');
  const [armorReduced, setArmorReduced] = useState(0);
  const [thresholdBonus, setThresholdBonus] = useState(0);
  const [axle, setAxle] = useState(0.1);
  const [victims, setVictims] = useState<Record<string, number>>({});
  const [structure, setStructure] = useState(BUILDINGS[0].id);
  const [threshold, setThreshold] = useState(0);
  const [gasLeak, setGasLeak] = useState(false);
  const [roll, setRoll] = useState(true);
  const [blueprints, setBlueprints] = useState(false);
  const [drone, setDrone] = useState(false);
  const tok = vehicleToks.find((tt) => tt.id === tokenId) || null;
  const owner = tok?.actorId ? game.actors?.[tok.actorId] : null;
  const veh = owner && 'vehicles' in owner ? (owner.vehicles || []).find((v) => v.id === tok!.vehicleId) || null : null;
  const cls = veh ? vehicleClass(veh) : null;
  const vth = veh ? vehicleThreshold(veh, { armorReduced, bonus: thresholdBonus }) : null;
  const mat = materialAt(material as never, thickness, true);
  const people = Object.values(game.actors || {}).filter((a) => a && a.id !== c.ownerId && 'attributes' in a).slice(0, 40);
  const place = async () => {
    const base = { chargeId: c.id, kind, drone };
    const payload = kind === 'ground' ? { ...base, x, y }
      : kind === 'barrier' ? { ...base, x, y, material, thickness }
        : kind === 'vehicle' ? {
          ...base, tokenId, mode, armorReduced, ...(gm ? { thresholdBonus } : {}), ...(mode === 'axle' ? { thickness: axle, roll } : {}),
          ...(mode === 'passengers' ? { victims: Object.entries(victims).map(([actorId, meters]) => ({ actorId, meters })) } : {}),
        }
          : { ...base, x, y, structure, ...(threshold ? { threshold } : {}), gasLeak, roll, blueprints };
    const r = await act('demolitions/place', payload);
    if (r) onClose();
  };
  return <Overlay title={t('Place — {charge}', { charge: c.name })} onClose={onClose} width={520}>
    <div className="col gap-s">
      {!map && <div className="muted small">{t('No map shown: only a building can be targeted.')}</div>}
      <Select value={kind} onChange={(v) => setKind(v as PlaceKind)} options={[
        { value: 'ground', label: t('On the ground (blast around it)') }, { value: 'barrier', label: t('On a barrier (breach / cut)') },
        { value: 'vehicle', label: t('In / on a vehicle') }, { value: 'building', label: t('On a building\'s structural points') },
      ]} />
      {(kind === 'ground' || kind === 'barrier') && <div className="row wrap gap-s">
        <span className="field-label">{t('Cell')}</span>
        <NumberInput small value={x} min={0} max={(map?.width || 100) - 1} onChange={setX} />
        <NumberInput small value={y} min={0} max={(map?.height || 100) - 1} onChange={setY} />
        {ownTok && <Button small variant="ghost" onClick={() => { setX(ownTok.x); setY(ownTok.y); }}>{t('At my token')}</Button>}
      </div>}
      {kind === 'barrier' && <>
        <div className="chg-grid">
          <span className="field-label">{t('Material')}</span>
          <Select value={material} onChange={setMaterial} options={MATERIALS.map((m) => ({ value: m.id, label: `${t(m.label)} (S${m.structure} / A${m.armor})` }))} />
          <span className="field-label">{t('Thickness (m)')}</span>
          <NumberInput small value={thickness} min={0.05} max={10} step={0.05} onChange={setThickness} />
        </div>
        <div className="small">{t('Placed on it: DV × {m}; Structure {s}, Armor {a} (−half): {n} boxes to cut through.', { m: c.tamped ? 4 : 2, s: mat.structure, a: mat.armor, n: mat.threshold })} <BookRef source="RG" page={191} /></div>
      </>}
      {kind === 'vehicle' && <>
        {vehicleToks.length
          ? <Select value={tokenId} onChange={setTokenId} options={vehicleToks.map((tt) => ({ value: tt.id, label: tt.name }))} />
          : <div className="muted small">{t('No vehicle token on the shown map.')}</div>}
        <Select value={mode} onChange={(v) => setMode(v as 'bomb' | 'axle' | 'passengers')} options={[
          { value: 'bomb', label: t('Car bomb (destroy it, blast around)') }, { value: 'axle', label: t('Axle charge (disable it)') }, { value: 'passengers', label: t('Under a seat (the passengers)') },
        ]} />
        {mode === 'bomb' && <div className="chg-grid">
          <span className="field-label">{t('Armor removed (weakened chassis)')}</span>
          <NumberInput small value={armorReduced} min={0} max={50} onChange={setArmorReduced} />
          {gm && <><span className="field-label">{t('Threshold raise (armored)')}</span><NumberInput small value={thresholdBonus} min={-20} max={100} onChange={setThresholdBonus} /></>}
        </div>}
        {mode === 'bomb' && veh && <div className="small">
          {cls ? t('{cls}: destroyed from {dv}P.', { cls: t(VEHICLE_CLASS_LABEL[cls]), dv: vth ?? '—' }) : t('No row in the Vehicle Damage Thresholds table: normal damage resistance.')} <BookRef source="RG" page={179} />
        </div>}
        {mode === 'axle' && <div className="row wrap gap-s">
          <span className="field-label">{t('Axle diameter (m)')}</span>
          <NumberInput small value={axle} min={0.01} max={1} step={0.01} onChange={setAxle} />
          <Toggle value={roll} onChange={setRoll} label={t('Placement test (3)')} />
          <BookRef source="RG" page={189} />
        </div>}
        {mode === 'passengers' && <div className="col gap-s">
          <div className="faint small">{t('Victims and their distance to the charge (≤ 1 m: in the blast\'s arc).')} <BookRef source="RG" page={187} /></div>
          {people.map((a) => <div className="row gap-s" key={a.id}>
            <Toggle value={a.id in victims} onChange={(on) => setVictims((v) => {
              const n = { ...v };
              if (on) n[a.id] = 0.5;
              else delete n[a.id];
              return n;
            })} label={a.name} />
            {a.id in victims && <NumberInput small value={victims[a.id]} min={0} max={20} step={0.25} onChange={(m) => setVictims((v) => ({ ...v, [a.id]: m }))} />}
          </div>)}
        </div>}
      </>}
      {kind === 'building' && <>
        <div className="chg-grid">
          <span className="field-label">{t('Building type')}</span>
          <Select value={structure} onChange={setStructure} options={BUILDINGS.map((b) => ({ value: b.id, label: `${t(b.label)} (${b.dv}${b.dvMax ? `-${b.dvMax}` : ''}P)` }))} />
          {gm && <><span className="field-label">{t('Threshold (GM)')}</span><NumberInput small value={threshold} min={0} max={5000} onChange={setThreshold} /></>}
        </div>
        <div className="row wrap gap-s">
          <Toggle value={roll} onChange={setRoll} label={t('Structural point test')} />
          <Toggle value={blueprints} onChange={setBlueprints} label={t('Blueprints (threshold 4)')} />
          <Toggle value={gasLeak} onChange={setGasLeak} label={t('Gas leak (+20P)')} />
          <BookRef source="RG" page={182} />
        </div>
      </>}
      <Toggle value={drone} onChange={setDrone} label={t('Planted by a drone (−3 dice)')} />
      <div className="row gap-s"><Button variant="primary" onClick={place}>{t('Place')}</Button><Button onClick={onClose}>{t('Cancel')}</Button></div>
    </div>
  </Overlay>;
}
