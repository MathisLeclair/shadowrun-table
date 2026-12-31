// Sheet tabs: Magie, Matrice, Équipement, Contacts & SIN, Qualités, Notes, Historique, PNJ.
import { Fragment, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button, NumberInput, TextInput, Toggle, Markdown, Select } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { attr, SKILL_BY_ID, isMagicSkill } from '/shared/sr5.ts';
import { softState, softKind, type SoftState } from '/shared/skillsofts.ts';
import { rollDevices } from '/shared/matrix.ts';
import { t, tk, tIfKnown, attrShort, fmtNuyen, itemName, localizeNote, skillLabel } from '../../lib/i18n.ts';
import { fmtDate, fmtNum, signed, itemLabel, itemTitle, categoryLabel, containerLabel, deviceLabel } from './common.tsx';
import { containerOf, isGrenade, usesAmmo } from './inventory.ts';
import { AmmoCell, ReadyToggle } from './weapon-ui.tsx';
import { toast } from '../../lib/ui-store.ts';
import { RollStat, LimitStat } from './tab-summary.tsx';
import { AutomationMark, ItemEffects, sourcesTitle } from './modifiers-ui.tsx';
import { collectModifiers, gearHasEffects } from '/shared/modifiers.ts';
import { ListEditor, CatalogPicker } from './editors.tsx';
import { SubChips, armorCapacityText, lifestyleBaseLabel, lifestyleBreakdown } from './sublists.tsx';
import { armorMods, SUBSYSTEM_NOTE } from './sheet-data.ts';
import { openMatrix, ProgramRef, programLabel } from '../matrix/common.tsx';
import { openMagic, drainRollLabel, TraditionPicker } from '../magic/common.tsx';
import CastModal from '../magic/CastModal.tsx';
import { drainAttr, usesTradition } from '/shared/magic.ts';
import { ruleRef, skillRef } from '/shared/bookrefs.ts';
import { SinCards } from './sins.tsx';
import { AccountSelect, lineAccountLabel, useAccount } from './bank.tsx';
import { VehicleCard } from './vehicles.tsx';
import { ChargesSection, showCharges } from './charges.tsx';
import { ContactCards } from './contacts.tsx';
import { HomeButton, CityPlaceButton } from './home.tsx';
import { useSubsView, SubsToggle, SubsCaret, SubsBlock, SubRow, AccessoryRows, subsLabel, type SubsView } from './subrows.tsx';
import { RunFields, emptyRunDraft, runPayload, runDraftOk, type RunDraft } from './tab-runs.tsx';
import { worldDateLabel } from '../clock/Clock.tsx';
import type { Actor, ActorMatrix, Augmentation, ComplexForm, Gear, GameView, Quality } from '../../../shared/types.ts';
import type { AnyItem, SheetCtx, SheetModifier } from './types.ts';
import { ItemRef, RuleRef } from '../books/BookRef.tsx';


const hasSkill = (actor: Actor, id: string): boolean => (actor.skills || []).some((s) => s.id === id && s.rating > 0);
// Augmentation grade ids shown as stored in French ('alpha', 'used'…), translated in English.
const GRADE_LABELS: Record<string, string> = { alpha: tk('grade::alphaware'), beta: tk('grade::betaware'), delta: tk('grade::deltaware'), used: tk('grade::used'), gamma: tk('grade::gammaware'), omega: tk('grade::omegaware') };
const gradeLabel = (g: string): string => (GRADE_LABELS[g] ? t(GRADE_LABELS[g]) : g);

// ---------------------------------------------------------------------------
// Magie
// ---------------------------------------------------------------------------
export function MagicTab({ s }: { s: SheetCtx }) {
  const { actor, d, edit } = s;
  const mag: number = attr(actor, 'MAG');
  const powers = actor.powers || [];
  const spells = actor.spells || [];
  const pp = powers.reduce((sum, p) => sum + (Number(p.pp) || 0), 0);
  const [casting, setCasting] = useState<string | null>(null);
  return <div className="sh-magic">
    {casting && <CastModal game={s.game} actor={actor} spellId={casting} onClose={() => setCasting(null)} />}
    <div className="sh-derived">
      <RollStat label={t('Magic')} value={mag} accent="magenta" />
      <RollStat label={t('Astral Init.')} value={`${d.astralInitiative.base} + 2D6`} book={ruleRef('initiative')} />
      {d.limits.astral ? <LimitStat s={s} name="astral" label={t('Astral Limit')} /> : null}{powers.length > 0 && <RollStat label={t('Power Points')} value={`${fmtNum(pp)} / ${mag}`} accent={pp > mag ? 'magenta' : 'cyan'} title={t('PP spent / Magic')} book={ruleRef('powerPoints')} />}{hasSkill(actor, 'assensing') && <RollStat label={t('Assensing')} value={attrShort('INT')} book={skillRef('assensing')} onClick={() => s.roll({ skillId: 'assensing' })} />}{hasSkill(actor, 'spellcasting') && <RollStat label={t('Cast a spell')} value={attrShort('MAG')} book={ruleRef('spellcasting')} onClick={() => s.roll({ skillId: 'spellcasting', label: tk('Spellcasting'), limit: null })} />}{hasSkill(actor, 'counterspelling') && <RollStat label={t('Counterspelling')} value={attrShort('MAG')} book={skillRef('counterspelling')} onClick={() => s.roll({ skillId: 'counterspelling' })} />}{hasSkill(actor, 'summoning') && <RollStat label={t('Summoning')} value={attrShort('MAG')} book={skillRef('summoning')} onClick={() => s.roll({ skillId: 'summoning', limit: null })} />}
    </div>
    {usesTradition(actor) && <div className="row wrap">
      <span className="muted small">{t('Tradition:')}</span>
      <TraditionPicker game={s.game} actor={actor} />
    </div>}
    {(spells.length > 0 || hasSkill(actor, 'spellcasting') || hasSkill(actor, 'summoning')) && <div className="row wrap">
      <span className="muted small">{t('Resist Drain:')}</span>
      <RuleRef rule="drain" />
      {(drainAttr(actor) ? [drainAttr(actor)!] : ['LOG', 'CHA', 'INT']).map((k) => <Button small key={k} onClick={() => s.roll({ attr: 'WIL', attr2: k, label: drainRollLabel(k), limit: null, applyWounds: false, test: 'drainResist' })}>
        {attrShort('WIL')} + {attrShort(k)}
      </Button>)}
      {mag > 0 && <Button small variant="ghost" onClick={() => openMagic(actor.id)} title={t('Open the Magic tab on this character')}>✦ {t('Magic tab')}</Button>}
    </div>}
    <h4 className="section-title">{t('Adept Powers')}{' '}<RuleRef rule="adeptPowers" /></h4>
    {edit
      ? <ListEditor actor={actor} list="powers" />
      : powers.length
        ? <div className="sh-cards">
          {powers.map(
            (p) => <div className="sh-card" key={p.id}>
              <div className="row spread">
                <span><b title={itemTitle(p)}>{itemLabel(p)}{p.level ? ` ${p.level}` : ''}</b>{' '}<ItemRef item={p} /></span>
                <span className="badge badge-magenta">{t('{v} PP', { v: fmtNum(p.pp) })}</span>
              </div>
              {p.choice ? <div className="faint small">{t('Choice: {choice}', { choice: p.choice })}</div> : null}
              <ItemEffects mods={s.mods} list="powers" itemId={p.id} />
              {p.notes && <div className="muted small">{localizeNote(p.notes)}</div>}
            </div>
          )}
        </div>
        : <div className="muted small">{t('No powers.')}</div>}
    <h4 className="section-title">{t('Spells')}</h4>
    {edit
      ? <ListEditor actor={actor} list="spells" />
      : spells.length
        ? <div className="sh-table-wrap">
          <table className="sr">
            <thead>
              <tr>
                <th>{t('Spell')}</th>
                <th>{t('Category')}</th>
                <th>{t('Type')}</th>
                <th>{t('Range')}</th>
                <th>{t('Duration')}</th>
                <th>{t('Drain')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {spells.map(
              (sp) => <tr key={sp.id}>
                <td><b title={itemTitle(sp)}>{itemLabel(sp)}</b>{' '}<ItemRef item={sp} />{sp.notes ? <div className="faint small">{localizeNote(sp.notes)}</div> : null}</td>
                <td className="small">{categoryLabel(sp)}</td>
                <td>{sp.type}</td>
                <td className="small">{sp.range}</td>
                <td>{sp.duration}</td>
                <td className="mono">{sp.drain}</td>
                <td>
                  <Button small variant="accent" onClick={() => (s.own ? setCasting(sp.id) : toast(t('You can only roll for your own character'), 'warn'))} title={t('Choose the Force and the targets, roll, then resist the Drain')}>
                    {t('spell::Cast')}
                  </Button>
                </td>
              </tr>
            )}
            </tbody>
          </table>
        </div>
        : <div className="muted small">{t('No spells.')}</div>}
  </div>;
}

// ---------------------------------------------------------------------------
// Matrice
// ---------------------------------------------------------------------------
export function MatrixTab({ s }: { s: SheetCtx }) {
  const { actor, d, dm, edit } = s;
  const m = actor.matrix || null;
  const [picker, setPicker] = useState(false);
  const [newProg, setNewProg] = useState('');
  if (!m) {
    return <>
      <div className="empty">
        {t('No Matrix device.')}
        {edit && <div style={{ marginTop: '10px' }}>
        <Button variant="primary" onClick={() => s.update({ matrix: { device: 'Commlink', rating: 3, attack: 0, sleaze: 0, dataProcessing: 3, firewall: 3, programs: [] } })}>
          {t('Add a commlink / deck')}
        </Button>
      </div>}
      </div>
      <ComplexForms actor={actor} />
    </>;
  }
  const programs = m.programs || [];
  const setM = (patch: Partial<ActorMatrix>) => s.update({ matrix: patch });
  const addProg = (name: string) => {
    const n = String(name || '').trim();
    if (!n || programs.includes(n)) return;
    setM({ programs: [...programs, n] });
    setNewProg('');
  };
  // `label` is the French roll label stored in the log (each viewer translates it).
  const actions = [
    { label: tk('Cracking'), skillId: 'hacking', limit: m.sleaze, matrixLimit: 'sleaze', sub: tk('Hacking + LOG [Sleaze]') },
    { label: tk('Brute Force'), skillId: 'cybercombat', limit: m.attack, matrixLimit: 'attack', sub: tk('Cybercombat + LOG [Attack]') },
    { label: tk('Computer'), skillId: 'computer', limit: m.dataProcessing, matrixLimit: 'dataProcessing', sub: tk('Computer + LOG [Data Processing]') },
    { label: tk('Electronic Warfare'), skillId: 'electronic_warfare', limit: m.dataProcessing, matrixLimit: 'dataProcessing', sub: tk('EW + LOG [Data Processing]') },
    { label: tk('Software'), skillId: 'software', limit: m.dataProcessing, matrixLimit: 'dataProcessing', sub: tk('Software + LOG [Data Processing]') },
  ].filter((a) => SKILL_BY_ID[a.skillId] && (hasSkill(actor, a.skillId) || SKILL_BY_ID[a.skillId].def));
  // Another commlink / deck in the gear: the roll dialog lets the test use it (#175).
  const otherDevice = rollDevices(actor).some((d) => !d.main);
  const mv = m as unknown as Record<string, number | undefined>;
  const num = (k: keyof ActorMatrix, label: string) => <div className="field">
    <span className="field-label">{label}</span>
    <NumberInput small value={mv[k] || 0} min={0} max={15} onChange={(v) => setM({ [k]: v })} />
  </div>;
  return <div className="sh-matrix">
    {edit
      ? <div className="row wrap sh-edit-row">
        <label className="field grow">
          <span className="field-label">{t('Device')}</span>
          <TextInput value={m.device || ''} onChange={(v) => setM({ device: v })} />
        </label>
        {num('rating', t('Rating'))}{num('attack', t('Attack'))}{num('sleaze', t('Sleaze'))}{num('dataProcessing', t('Data Processing'))}{num('firewall', t('Firewall'))}
        <Button small variant="danger" onClick={() => s.update({ matrix: null })}>{t('Remove the device')}</Button>
      </div>
      : <div className="sh-deck">
        <div className="sh-deck-name">
          {deviceLabel(actor) || t('Device')}{' '}
          <span className="badge badge-cyan">{t('Rating {n}', { n: m.rating || 0 })}</span>
          <Button small variant="primary" onClick={() => openMatrix(actor.id)} title={t('Matrix cockpit: connection, programs, agent, actions')}>
            {t('Open the Matrix')}
          </Button>
        </div>
        <div className="sh-asdf">
          {([[tk('Attack'), m.attack], [tk('Sleaze'), m.sleaze], [tk('Data Processing'), m.dataProcessing], [tk('Firewall'), m.firewall]] as const).map(([l, v]) => <div className="sh-asdf-cell" key={l}><b>{v || 0}</b><span>{t(l)}</span></div>)}
        </div>
      </div>}
    <div className="sh-derived">
      <RollStat label={t('AR Init.')} value={d.initiative.text} book={ruleRef('matrixInitiative')} />
      <RollStat label={t('Cold-sim VR Init.')} value={`${dm.matrixInitiative.cold.base} + ${dm.matrixInitiative.cold.dice}D6`} book={ruleRef('matrixInitiative')} title={sourcesTitle(dm.sources.matrixInitiative)} />
      <RollStat label={t('Hot-sim VR Init.')} value={`${dm.matrixInitiative.hot.base} + ${dm.matrixInitiative.hot.dice}D6`} accent="magenta" book={ruleRef('matrixInitiative')} title={sourcesTitle(dm.sources.matrixInitiative)} />
      {actions.map((a) => <RollStat key={a.skillId} label={t(a.label)} value={a.limit ?? '—'} sub={t(a.sub)} book={skillRef(a.skillId)} onClick={() => s.roll({ skillId: a.skillId, label: a.label, ...(a.limit || otherDevice ? { matrixLimit: a.matrixLimit } : {}) })} />)}
      <RollStat label={t('Matrix Defense')} value={attr(actor, 'INT') + (m.firewall || 0)} sub={t('{attr} + Firewall', { attr: attrShort('INT') })} onClick={() => s.roll({ attr: 'INT', label: tk('Matrix Defense'), limit: null, bonus: [{ label: 'Firewall', value: m.firewall || 0 }] })} />
      <RollStat label={t('Resist (damage)')} value={(m.rating || 0) + (m.firewall || 0)} sub={t('Rating + Firewall')} book={ruleRef('matrixDamage')} onClick={() => s.roll({ pool: (m.rating || 0) + (m.firewall || 0), label: tk('Matrix Damage Resistance'), limit: null, applyWounds: false })} />
      {(m.attack || m.sleaze) ? <RollStat label={t('Biofeedback')} value={attr(actor, 'WIL') + (m.firewall || 0)} sub={t('{attr} + Firewall', { attr: attrShort('WIL') })} book={ruleRef('biofeedback')} onClick={() => s.roll({ attr: 'WIL', label: tk('Biofeedback Resistance'), limit: null, applyWounds: false, test: 'biofeedback', bonus: [{ label: 'Firewall', value: m.firewall || 0 }] })} /> : null}
    </div>
    <h4 className="section-title">{t('Programs ({n})', { n: programs.length })}</h4>
    <div className="sh-chips">
      {programs.map((p) => <span className="sh-chip" key={p}>
        {programLabel(p)}
        <ProgramRef name={p} />
        {edit ? <button type="button" className="sh-chip-x" title={t('Remove')} onClick={() => setM({ programs: programs.filter((x) => x !== p) })}>
          ✕
        </button> : null}
      </span>)}
      {!programs.length && <span className="muted small">{t('No programs.')}</span>}
    </div>
    {edit && <div className="row wrap" style={{ marginTop: '8px' }}>
      <TextInput live value={newProg} placeholder={t('Program name')} onChange={setNewProg} onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && addProg(e.currentTarget.value)} style={{ maxWidth: '220px' }} />
      <Button small onClick={() => addProg(newProg)}>{t('Add')}</Button>
      <Button small variant="primary" onClick={() => setPicker(true)}>{t('From the catalog')}</Button>
    </div>}
    {picker && <CatalogPicker actor={actor} list="gear" catalogs={['programs']} onClose={() => setPicker(false)} onPick={(conv, e) => addProg(itemName(e))} />}
    <ComplexForms actor={actor} />
  </div>;
}

/** Complex forms of a technomancer (Chummer import, creator, training): name, target, duration, Fading, 📖 page. */
function ComplexForms({ actor }: { actor: Actor }) {
  const forms = actor.complexForms || [];
  if (!forms.length) return null;
  return <>
    <h4 className="section-title">{t('Complex Forms')}{' '}<RuleRef rule="complexForms" /></h4>
    <div className="sh-table-wrap">
      <table className="sr">
        <thead><tr><th>{t('Complex Form')}</th><th>{t('Target')}</th><th>{t('Duration')}</th><th>{t('Fading')}</th></tr></thead>
        <tbody>
          {forms.map((f) => <tr key={f.id}>
        <td><b title={itemTitle(f)}>{itemLabel(f)}</b>{' '}<ItemRef item={f} />{f.notes ? <div className="faint small">{localizeNote(f.notes)}</div> : null}</td>
        <td className="small">{f.target ? tIfKnown(f.target) : '—'}</td>
        <td>{f.duration || '—'}</td>
        <td className="mono">{f.fading || '—'}</td>
      </tr>)}
        </tbody>
      </table>
    </div>
  </>;
}

// ---------------------------------------------------------------------------
// Équipement
// ---------------------------------------------------------------------------
/** Where an item is when it is not « Sur soi » (bag, vehicle, safehouse — tab « Inventaire »). */
function PlaceBadge({ actor, it }: { actor: Actor; it: AnyItem }) {
  const c = containerOf(actor, it.location);
  return c ? <>{' '}<span className="badge" title={t('Stored: does not count until it is carried')}>{containerLabel(actor, c)}</span></> : null;
}

/**
 * Weapons in the Gear tab: ready / stowed, where it is, loaded rounds with reload, unload (the clip out as a spare clip,
 * rounds back in their box) and load (a spare clip filled with the ammunition picked). Edited in the Combat tab.
 */
function WeaponsSection({ s, sv }: { s: SheetCtx; sv: SubsView }) {
  const { actor } = s;
  const weapons = actor.weapons || [];
  const fed = weapons.filter((w) => usesAmmo(w) || isGrenade(w));
  const other = weapons.filter((w) => !fed.includes(w));
  const row = (w: (typeof weapons)[number]) => <Fragment key={w.id}><div className={'sh-list-row' + (w.equipped !== false ? ' on' : '')}>
    <ReadyToggle s={s} w={w} />
    <div className="grow">
      <SubsCaret sv={sv} id={w.id} count={(w.accessories || []).length} />
      <b title={itemTitle(w)}>{itemLabel(w)}</b>
      {' '}
      <ItemRef item={w} />
      <PlaceBadge actor={actor} it={w} />
      {categoryLabel(w) ? <div className="faint small">{categoryLabel(w)}</div> : null}
    </div>
    <AmmoCell s={s} w={w} />
  </div>
  {(w.accessories || []).length > 0 && <SubsBlock sv={sv} id={w.id} label={subsLabel((w.accessories || []).length)}>
    <AccessoryRows actorId={actor.id} weaponId={w.id} items={w.accessories || []} canEdit={s.own} />
  </SubsBlock>}
  </Fragment>;
  return <>
    <h4 className="section-title">{t('pl::Weapons')}</h4>
    {weapons.length
      ? <div className="sh-list">{fed.map(row)}{other.map(row)}</div>
      : <div className="muted small">{t('No weapons.')}</div>}
  </>;
}

/** A skillsoft's skill and whether the skilljack runs it (shared/skillsofts.ts, SR5 p. 442, 452, 455). */
function SoftStatus({ g, state }: { g: Gear; state: SoftState }) {
  const skill = g.choice ? (SKILL_BY_ID[g.choice] ? skillLabel(g.choice) : g.choice) : '';
  const working = state.working.find((w) => w.gearId === g.id);
  const idle = state.idle.find((w) => w.gearId === g.id);
  const why: Record<string, string> = {
    'no-jack': t('no skilljack'),
    'no-wires': t('needs skillwires'),
    'over-capacity': t('skilljack full ({used}/{cap})', { used: state.used, cap: state.jack?.capacity ?? 0 }),
    'no-skill': t('no skill chosen (GM)'),
  };
  return <div className="small">
    {skill ? <span className="badge badge-cyan">{skill}</span> : null}
    {working ? <>{' '}<span className="muted">{t('rating {n} in rolls', { n: working.rating })}</span></> : null}
    {idle ? <>{' '}<span className="badge badge-amber">{why[idle.reason]}</span></> : null}
  </div>;
}

export function GearTab({ s }: { s: SheetCtx }) {
  const { actor, d, dm, edit, own } = s;
  const softs = softState(actor, isMagicSkill);
  const upItem = (list: string, id: string, patch: AnyItem) => send('actor/updateItem', { actorId: actor.id, list, itemId: id, patch }).catch(() => {});
  const armor = actor.armor || [];
  const augs = actor.augmentations || [];
  const gear = actor.gear || [];
  const essUsed = augs.reduce((sum, a) => sum + (Number(a.essence) || 0), 0);
  const parents = [
    ...(actor.weapons || []).filter((w) => (w.accessories || []).length).map((w) => w.id), ...armor.filter((a) => (a.mods || []).length).map((a) => a.id),
    ...gear.filter((g) => (g.options || []).length).map((g) => g.id), ...augs.filter((a) => augs.some((x) => x.parentId === a.id)).map((a) => a.id),
  ];
  const sv = useSubsView(parents);
  const hasSubs = parents.length > 0;
  // Implants under the implant they are a subsystem of (parentId, linked by normalizeActor), in list order.
  const subsOf = (id: string | null): Augmentation[] => augs.filter((a) => (a.parentId || null) === id);
  const augRow = (a: Augmentation): ReactNode => {
    const kids = subsOf(a.id);
    // Nested under its implant: « Subsystem of X » would only repeat it.
    const note = a.parentId ? String(a.notes || '').replace(SUBSYSTEM_NOTE, '') : a.notes;
    return <Fragment key={a.id}>
      <div className="sh-list-row">
        <span className={'badge ' + (a.kind === 'bioware' ? 'badge-green' : 'badge-cyan')}>{a.kind === 'bioware' ? 'Bio' : 'Cyber'}</span>
        <div className="grow">
          <SubsCaret sv={sv} id={a.id} count={kids.length} />
          <b title={itemTitle(a)}>{itemLabel(a)}</b>
          {a.rating ? ` (${t('rating {n}', { n: a.rating })})` : ''}{' '}
          <ItemRef item={a} />
          {a.grade && a.grade !== 'standard' ? <>{' '}<span className="badge">{gradeLabel(a.grade)}</span></> : null}{a.kind === 'cyberware' && a.wirelessOff ? <>{' '}<span className="badge" title={t('Not on the Matrix: Matrix Perception cannot reveal it')}>{t('wireless off')}</span></> : null}{a.choice ? <>{' '}<span className="faint small">{t('Choice: {choice}', { choice: a.choice })}</span></> : null}{a.included ? <>{' '}<span className="faint small" title={t('Comes with the implant it is in')}>{t('ware::included')}</span></> : null}
          <ItemEffects mods={s.mods} list="augmentations" itemId={a.id} />
          {note ? <div className="faint small">{localizeNote(note)}</div> : null}
        </div>
        <span className="mono">{t('{v} ESS', { v: fmtNum(Math.round((Number(a.essence) || 0) * 1000) / 1000) })}</span>
      </div>
      {kids.length > 0 && <SubsBlock sv={sv} id={a.id} label={t('Subsystems of {name}', { name: itemLabel(a) })}>{kids.map(augRow)}</SubsBlock>}
    </Fragment>;
  };
  if (edit) {
    return <div className="sh-gear">
      <h4 className="section-title">{t('pl::Armor')}</h4>
      <ListEditor actor={actor} list="armor" />
      <h4 className="section-title">{t('Augmentations')}</h4>
      <ListEditor actor={actor} list="augmentations" />
      <h4 className="section-title">{t('Gear')}</h4>
      <ListEditor actor={actor} list="gear" />
    </div>;
  }
  return <div className="sh-gear">
    {hasSubs && <div className="row"><SubsToggle sv={sv} /></div>}
    <div className="sh-sec-head">
      <h4 className="section-title">{t('pl::Armor')}</h4>
      <span className="badge badge-cyan" title={sourcesTitle(dm.sources.armor, t('Worn armor: {n}', { n: d.armor }))}>
        {t('Total armor {n}', { n: dm.armor })}
      </span>
    </div>
    {armor.length
      ? <div className="sh-list">
        {armor.map((a) => {
          const am = armorMods(a);
          const cap = armorCapacityText(a);
          return <Fragment key={a.id}><div className={'sh-list-row' + (a.equipped ? ' on' : '')}>
            {own
              ? <Toggle value={a.equipped} onChange={(v) => upItem('armor', a.id, { equipped: v })} title={t('Equip / unequip')} />
              : <span className={'badge ' + (a.equipped ? 'badge-cyan' : '')}>{a.equipped ? t('worn') : t('stowed')}</span>}
            <div className="grow">
              <SubsCaret sv={sv} id={a.id} count={(a.mods || []).length} />
              <b title={itemTitle(a)}>{itemLabel(a)}</b>
              {' '}
              <ItemRef item={a} />
              <PlaceBadge actor={actor} it={a} />
              {cap ? <>{' '}<span className={'badge' + (am.used > am.total ? ' badge-red' : '')}>{cap}</span></> : null}{a.equipped ? <ItemEffects mods={s.mods} list="armor" itemId={a.id} /> : <ItemEffects mods={collectModifiers({ armor: [{ ...a, equipped: true }] }, s.lookup)} list="armor" itemId={a.id} />}{a.notes ? <div className="faint small">{localizeNote(a.notes)}</div> : null}
            </div>
            <span className="mono sh-big" title={am.bonus ? t('{base} + {bonus} (modifications) = {total}, counted in the total armor', { base: a.rating, bonus: am.bonus, total: (Number(a.rating) || 0) + am.bonus }) : ''}>
              {a.stack ? '+' : ''}{a.rating}{am.bonus ? <small className="cyan"> +{am.bonus}</small> : null}{Number(a.stackRating) > 0 ? <small className="faint" title={t('Custom Fit (Stack): worn over another armor it adds +{n} instead (Run & Gun p. 59).', { n: a.stackRating! })}> / +{a.stackRating}</small> : null}
            </span>
          </div>
          {(a.mods || []).length > 0 && <SubsBlock sv={sv} id={a.id} label={subsLabel((a.mods || []).length)}>{(a.mods || []).map((x) => <SubRow key={x.id} sub="mods" x={x} />)}</SubsBlock>}
          </Fragment>;
        })}
      </div>
      : <div className="muted small">{t('No armor.')}</div>}
    <WeaponsSection s={s} sv={sv} />
    <div className="sh-sec-head">
      <h4 className="section-title">{t('Augmentations')}</h4>
      <span className="badge">
        {t('Essence {ess} (−{used})', { ess: fmtNum(Math.round(d.essence * 100) / 100), used: fmtNum(Math.round(essUsed * 100) / 100) })}
      </span>
    </div>
    {augs.length
      ? <div className="sh-list">
        {subsOf(null).map(augRow)}
      </div>
      : <div className="muted small">{t('No augmentations.')}</div>}
    <h4 className="section-title">{t('Gear')}</h4>
    {gear.length
      ? <div className="sh-list">
        {gear.map(
          (g) => <Fragment key={g.id}><div className={'sh-list-row' + (g.active ? ' on' : '')}>
            {gearHasEffects(g, s.lookup) || softKind(g) ? (own ? <Toggle value={!!g.active} onChange={(v) => upItem('gear', g.id, { active: v })} title={softKind(g) ? t('Running in the skilljack: its skill counts in rolls (SR5 p. 452)') : t('Worn / switched on: its effects count in rolls')} /> : <span className={'badge ' + (g.active ? 'badge-cyan' : '')}>{g.active ? t('active') : t('inactive')}</span>) : null}
            <div className="grow">
              <SubsCaret sv={sv} id={g.id} count={(g.options || []).length} />
              <b title={itemTitle(g)}>{itemLabel(g)}</b>
              {g.rating ? ` (${t('rating {n}', { n: g.rating })})` : ''}{' '}
              <ItemRef item={g} />
              {' '}
              <span className="faint small">{categoryLabel(g)}</span>
              <PlaceBadge actor={actor} it={g} />
              {(() => {
                // Held by an implant (the cyberdeck in its cyberdeck implant…).
                const host = g.implantId ? augs.find((a) => a.id === g.implantId) : undefined;
                return host ? <>{' '}<span className="badge badge-cyan">{t('in {name}', { name: itemLabel(host) })}</span></> : null;
              })()}
              {gearHasEffects(g, s.lookup) ? <ItemEffects mods={g.active ? s.mods : collectModifiers({ gear: [{ ...g, active: true }] }, s.lookup)} list="gear" itemId={g.id} /> : null}
              {softKind(g) ? <SoftStatus g={g} state={softs} /> : null}
              {own
                ? <TextInput className="sh-inline-note" value={g.notes || ''} placeholder={t('Notes…')} onChange={(v) => upItem('gear', g.id, { notes: v })} />
                : g.notes
                  ? <div className="faint small">{localizeNote(g.notes)}</div>
                  : null}
            </div>
            {own ? <NumberInput small value={g.qty ?? 1} min={0} max={s.gm ? 9999 : Math.max(0, Number(g.qty ?? 1) || 0)} onChange={(v) => upItem('gear', g.id, { qty: v })} /> : <span className="mono">×{g.qty ?? 1}</span>}
          </div>
          {(g.options || []).length > 0 && <SubsBlock sv={sv} id={g.id} label={subsLabel((g.options || []).length)}>{(g.options || []).map((x) => <SubRow key={x.id} sub="options" x={x} />)}</SubsBlock>}
          </Fragment>
        )}
      </div>
      : <div className="muted small">{t('No gear.')}</div>}
    {showCharges(s) && <ChargesSection s={s} />}
  </div>;
}

/** Vehicles & drones (their own tab: the cards are wide, with mods, mounted weapons and the interior). */
export function VehiclesTab({ s }: { s: SheetCtx }) {
  const { actor, edit } = s;
  if (edit) return <div className="sh-gear"><ListEditor actor={actor} list="vehicles" /></div>;
  const vehicles = actor.vehicles || [];
  return <div className="sh-gear">
    {vehicles.length
      ? <div className="sh-cards sh-cards-wide">
        {vehicles.map((v) => <VehicleCard key={v.id} s={s} v={v} />)}
      </div>
      : <div className="muted small">{t('No vehicles.')}</div>}
  </div>;
}

/** Lifestyles (« Modes de vie »): base, monthly cost with its breakdown, options (garage, DocWagon contract, security…).
 *  Wide cards (full width alone, 2 per line at most): identity and cost on the left, points / options / notes and the
 *  Home / City buttons on the right, wrapping below when the card is narrow. */
function LifestylesView({ game, actor, showPaid }: { game: GameView; actor: Actor; showPaid: boolean }) {
  const list = actor.lifestyles || [];
  if (!list.length) return <div className="muted small">{t('No lifestyle.')}</div>;
  return <div className="sh-cards sh-cards-wide">
    {list.map((l) => {
      const buttons = showPaid && game;
      const side = !!(l.points || (l.qualities || []).length || l.notes || buttons);
      return <div className={'sh-card sh-card-split sh-lifestyle' + (l.primary ? ' primary' : '')} key={l.id}>
        <div className="sh-card-main">
          <div className="row spread wrap sh-lifestyle-head">
            <span className="sh-lifestyle-name"><b>{itemLabel(l) || lifestyleBaseLabel(l.base)}</b>{' '}<ItemRef item={l} /></span>
            <span className="row gap-s">
              {l.primary ? <span className="badge badge-amber">{t('primary')}</span> : null}
              <span className="badge badge-cyan">{lifestyleBaseLabel(l.base)}</span>
            </span>
          </div>
          <div className="row wrap gap-s">
            <span className="mono">{t('{cost}/month', { cost: fmtNuyen(l.monthlyCost || 0) })}</span>
            {showPaid ? <span className="muted small">· {t('{n} month(s) paid', { n: l.monthsPaid || 0 })}</span> : null}
          </div>
          {(l.qualities || []).length > 0 && <div className="faint small" title={t('Base cost, options as % of the base cost, flat-price options')}>{lifestyleBreakdown(l)}</div>}
        </div>
        {side && <div className="sh-card-side">
          {l.points && <div className="faint small">
            {t('Comforts {c} · Security {s} · Neighborhood {n}', { c: l.points.comforts ?? '—', s: l.points.security ?? '—', n: l.points.neighborhood ?? '—' })}
          </div>}
          <SubChips sub="qualities" items={l.qualities} />
          {l.notes && <div className="faint small">{localizeNote(l.notes)}</div>}
          {buttons ? <div className="row wrap gap-s sh-lifestyle-actions"><HomeButton game={game} actor={actor} lifestyle={l} canMove={showPaid} /><CityPlaceButton game={game} actor={actor} lifestyle={l} /></div> : null}
        </div>}
      </div>;
    })}
  </div>;
}

// ---------------------------------------------------------------------------
// Contacts & SIN
// ---------------------------------------------------------------------------
export function ContactsTab({ s }: { s: SheetCtx }) {
  const { actor, edit, own, gm } = s;
  if (edit) {
    return <div>
      <h4 className="section-title">{t('Contacts')}</h4>
      <ListEditor actor={actor} list="contacts" />
      <h4 className="section-title">{t('SINs & licenses')}</h4>
      <ListEditor actor={actor} list="sins" />
      <h4 className="section-title">{t('Lifestyles')}</h4>
      <ListEditor actor={actor} list="lifestyles" />
    </div>;
  }
  return <div>
    <h4 className="section-title">{t('Contacts')}{' '}<RuleRef rule="contacts" /></h4>
    <ContactCards game={s.game} actor={actor} gm={gm} own={own} />
    <h4 className="section-title">{t('SINs & licenses')}{' '}<RuleRef rule="fakeSin" /></h4>
    <SinCards game={s.game} actor={actor} gm={gm} own={own} />
    {(actor.lifestyles || []).length > 0 && <>
      <h4 className="section-title">{t('Lifestyles')}{' '}<RuleRef rule="lifestyles" /></h4>
      <LifestylesView game={s.game} actor={actor} showPaid={gm || own} />
    </>}
  </div>;
}

// ---------------------------------------------------------------------------
// Qualités
// ---------------------------------------------------------------------------
export function QualitiesTab({ s }: { s: SheetCtx }) {
  const { actor, edit, mods } = s;
  const qs = actor.qualities || [];
  if (edit) return <ListEditor actor={actor} list="qualities" />;
  const pos = qs.filter((q) => q.positive !== false && (q.karma || 0) >= 0);
  const neg = qs.filter((q) => !pos.includes(q));
  const col = (title: string, list: Quality[], color: string) => <section>
    <div className="sh-sec-head">
      <h4 className="section-title">{title}</h4>
      <span className={'badge badge-' + color}>{t('{v} karma', { v: signed(list.reduce((sum, q) => sum + (q.karma || 0), 0)) })}</span>
    </div>
    {list.length
      ? <div className="sh-list">
        {list.map(
          (q) => <div className="sh-list-row" key={q.id}>
            <div className="grow">
              <b title={itemTitle(q)}>{itemLabel(q)}</b>
              {' '}
              <ItemRef item={q} />
              {' '}
              <AutomationMark item={q} lookup={s.lookup} />
              {q.choice ? <>{' '}<span className="faint small">{t('Choice: {choice}', { choice: q.choice })}</span></> : null}
              <ItemEffects mods={mods} list="qualities" itemId={q.id} />
              {q.notes ? <div className="faint small">{localizeNote(q.notes)}</div> : null}
            </div>
            <span className={'mono ' + color}>{signed(q.karma || 0)}</span>
          </div>
        )}
      </div>
      : <div className="muted small">{t('None.')}</div>}
  </section>;
  return <div className="grid-2">{col(t('Positive Qualities'), pos, 'green')}{col(t('Negative Qualities'), neg, 'red')}</div>;
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------
interface MdFieldProps {
  title: ReactNode;
  value: string | null | undefined;
  canEdit: boolean;
  onSave: (v: string) => void;
  placeholder?: string;
  accent?: string;
}
function MdField({ title, value, canEdit, onSave, placeholder, accent }: MdFieldProps) {
  const [editing, setEditing] = useState(false);
  return <section className={'sh-md' + (accent ? ' sh-md-' + accent : '')}>
    <div className="sh-sec-head">
      <h4 className="section-title">{title}</h4>
      {canEdit && <Button small variant="ghost" onClick={() => setEditing(!editing)}>{editing ? t('Preview') : t('Edit')}</Button>}
    </div>
    {editing
      ? <>
        <TextInput multiline rows={10} value={value || ''} placeholder={placeholder} onChange={onSave} />
        <div className="faint small">{t('Markdown: **bold**, *italic*, “- ” lists, “## ” headings. Saved when you leave the field.')}</div>
      </>
      : value
        ? <Markdown text={value} />
        : <div className="muted small">{canEdit ? t('Empty — click “Edit”.') : t('Nothing yet.')}</div>}
  </section>;
}

export function NotesTab({ s }: { s: SheetCtx }) {
  const { actor, own, gm } = s;
  return <div className="col gap-l">
    {(own || actor.notes !== undefined) && <MdField title={gm ? t('Notes (player + GM)') : t('My notes')} value={actor.notes} canEdit={own} onSave={(v) => s.update({ notes: v })} placeholder={t('Leads, names, debts, plans…')} />}
    <MdField title={t('Biography')} value={actor.bio} canEdit={own} onSave={(v) => s.update({ bio: v })} placeholder={t('Background, appearance, motivations…')} />
    {gm && <MdField title={t('GM notes (secret)')} accent="magenta" value={actor.gmNotes} canEdit={true} onSave={(v) => s.update({ gmNotes: v })} placeholder={t('Secrets, hooks, weaknesses to exploit…')} />}
  </div>;
}

// ---------------------------------------------------------------------------
// Historique
// ---------------------------------------------------------------------------
function AdjustForm({ actor, game }: { actor: Actor; game: GameView }) {
  const [karma, setKarma] = useState(0);
  const [ny, setNy] = useState(0);
  const [reason, setReason] = useState('');
  const [run, setRun] = useState<RunDraft>(() => emptyRunDraft('', '', worldDateLabel(game)));
  const [account, setAccount] = useAccount(actor);
  const go = () =>
    send('actor/adjust', { actorId: actor.id, karma, nuyen: ny, reason, run: runPayload(run), account })
      .then(() => {
        setKarma(0);
        setNy(0);
        setReason('');
        setRun(emptyRunDraft('', '', worldDateLabel(game)));
      })
      .catch(() => {});
  return <><div className="sh-adjust row wrap">
    <div className="field">
      <span className="field-label">{t('Karma')}</span>
      <NumberInput small value={karma} min={-500} max={500} onChange={setKarma} />
    </div>
    <div className="field">
      <span className="field-label">{t('Nuyen')}</span>
      <NumberInput small value={ny} min={-10000000} max={10000000} step={100} onChange={setNy} />
    </div>
    {ny !== 0 && (actor.sins || []).length > 0 && <div className="field">
      <span className="field-label">{t('Account')}</span>
      <AccountSelect actor={actor} value={account} onChange={setAccount} label={false} />
    </div>}
    <label className="field grow">
      <span className="field-label">{t('Reason')}</span>
      <TextInput live value={reason} placeholder={t('Run reward, debt, purchase outside the shop…')} onChange={setReason} />
    </label>
    <Button variant="primary" disabled={(!karma && !ny && !run.on) || !runDraftOk(run)} onClick={go}>{t('Apply')}</Button>
  </div>
  <RunFields game={game} value={run} onChange={setRun} /></>;
}

export function HistoryTab({ s }: { s: SheetCtx }) {
  const { actor, gm, edit } = s;
  const h = [...(actor.history || [])].reverse();
  const totK = (actor.history || []).reduce((sum, e) => sum + (e.karma || 0), 0);
  const totN = (actor.history || []).reduce((sum, e) => sum + (e.nuyen || 0), 0);
  return <div>
    <div className="sh-derived">
      <RollStat label={t('Available karma')} value={actor.karma} accent="amber" />
      <RollStat label={t('Career Karma')} value={actor.karmaTotal} />
      <RollStat label={t('Nuyen')} value={fmtNuyen(actor.nuyen)} accent="cyan" />
      {edit && <>
        <div className="field">
          <span className="field-label">{t('Karma (direct)')}</span>
          <NumberInput small value={actor.karma} min={-999} max={99999} onChange={(v) => s.update({ karma: v })} />
        </div>
        <div className="field">
          <span className="field-label">{t('Career')}</span>
          <NumberInput small value={actor.karmaTotal} min={0} max={99999} onChange={(v) => s.update({ karmaTotal: v })} />
        </div>
        <div className="field">
          <span className="field-label">{t('Nuyen (direct)')}</span>
          <NumberInput small value={actor.nuyen} min={0} max={1e9} step={100} onChange={(v) => s.update({ nuyen: v })} />
        </div>
      </>}
    </div>
    {gm && <><h4 className="section-title">{t('Adjustment (recorded in the history)')}</h4><AdjustForm actor={actor} game={s.game} /></>}
    <h4 className="section-title">{t('Ledger')}</h4>
    {h.length
      ? <div className="sh-table-wrap">
        <table className="sr">
          <thead>
            <tr><th>{t('Date')}</th><th>{t('Operation')}</th><th>{t('Account')}</th><th className="right">{t('Karma')}</th><th className="right">{t('Nuyen')}</th></tr>
          </thead>
          <tbody>
            {h.map(
            (e, i) => <tr key={e.id || i}>
              <td className="small muted">{fmtDate(e.ts)}</td>
              <td>{e.i18n?.key ? t(e.i18n.key, e.i18n.params) : tIfKnown(e.text)}</td>
              <td className="small muted">{lineAccountLabel(actor, e)}</td>
              <td className={'num-cell ' + ((e.karma || 0) > 0 ? 'green' : (e.karma || 0) < 0 ? 'red' : 'faint')}>
                {e.karma ? signed(e.karma) : '—'}
              </td>
              <td className={'num-cell ' + ((e.nuyen || 0) > 0 ? 'green' : (e.nuyen || 0) < 0 ? 'red' : 'faint')}>
                {e.nuyen ? (e.nuyen > 0 ? '+' : '−') + fmtNuyen(Math.abs(e.nuyen)) : '—'}
              </td>
            </tr>
          )}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <td className="muted small">{t('Total of changes')}</td>
              <td />
              <td className="num-cell">{signed(totK)}</td>
              <td className="num-cell">{fmtNuyen(totN)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      : <div className="muted small">{t('No entries.')}</div>}
  </div>;
}

// ---------------------------------------------------------------------------
// PNJ (GM)
// ---------------------------------------------------------------------------
export function NpcTab({ s, game }: { s: SheetCtx; game: GameView }) {
  const { actor } = s;
  const npc: NonNullable<Actor['npc']> = actor.npc || {};
  const tpl = actor.templateId && game.bestiary?.[actor.templateId];
  const setN = (patch: NonNullable<Actor['npc']>) => s.update({ npc: patch });
  return <div className="col gap-l">
    <div className="row wrap sh-edit-row">
      <div className="field">
        <span className="field-label">{t('Professional Rating')}</span>
        <NumberInput small value={npc.professionalRating || 0} min={0} max={7} onChange={(v) => setN({ professionalRating: v })} />
      </div>
      <Toggle value={!!npc.grunt} onChange={(v) => setN({ grunt: v })} label={t('Grunt (group monitor)')} />
      <Toggle value={!!actor.hidden} onChange={(v) => s.update({ hidden: v })} label={t('Hidden from players')} />
      <label className="field" title={t('Online: deckers see their PAN. Running silent: a Matrix Perception must find it first (opposed by Logic + Sleaze). Offline: wireless off, nothing on the Matrix (SR5 p. 235).')}>
        <span className="field-label">{t('PAN (Matrix)')}</span>
        <Select
          value={npc.pan || 'online'}
          options={[{ value: 'online', label: t('Online') }, { value: 'silent', label: t('Running silent') }, { value: 'offline', label: t('pan::Offline') }]}
          onChange={(v) => setN({ pan: v as 'online' | 'silent' | 'offline' })}
        />
      </label>
      <label className="field">
        <span className="field-label">{t('Type')}</span>
        <Select value={actor.type} options={[{ value: 'npc', label: t('NPC') }, { value: 'pc', label: t('PC') }]} onChange={(v) => s.update({ type: v })} />
      </label>
      {tpl ? <span className="badge badge-amber">{t('Template: {name}', { name: tpl.name })}</span> : actor.templateId ? <span className="badge">{t('Template {id}', { id: actor.templateId })}</span> : null}
    </div>
    <MdField title={t('pl::Tactics')} accent="magenta" value={npc.tactics} canEdit={true} onSave={(v) => setN({ tactics: v })} placeholder={t('Combat behavior, reactions, morale…')} />
    <MdField title={t('Loot')} value={npc.loot} canEdit={true} onSave={(v) => setN({ loot: v })} placeholder={t('What the runners find on the body…')} />
  </div>;
}
