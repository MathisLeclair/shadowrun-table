// Full SR5 character sheet (« dossier » look). Rendered in the global sheet modal and in « Ma fiche ».
// <SheetView game actorId /> — GM can toggle « Modifier » to edit everything; owners edit their allowed fields.
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Button, Tabs, Toggle, Badge, TextInput, NumberInput, Select, Empty, confirmAction } from '../../lib/ui.tsx';
import { send, api } from '../../lib/net.ts';
import { usePortraitCrop } from '../../lib/ImageCrop.tsx';
import { setUI, toast, useNarrow, useUI } from '../../lib/ui-store.ts';
import { openLoot } from '../shop/loot-open.ts';
import { derive, attr, METATYPES } from '/shared/sr5.ts';
import { derivedWithModifiers } from '/shared/modifiers.ts';
import { t, tIfKnown, fmtNuyen, metatypeLabel, metaLabel } from '../../lib/i18n.ts';
import { metavariantOf, metavariantsOf } from '/shared/metavariants.ts';
import { isGM, ownsActor, isRestricted, ownerOf, actorStatus, statusColor, statusLabel, Avatar, fmtNum, cssVars, MiniBar, damageLabel } from './common.tsx';
import { RollDialog } from './RollDialog.tsx';
import { SummaryTab } from './tab-summary.tsx';
import { SkillsTab } from './tab-skills.tsx';
import { CombatTab } from './tab-combat.tsx';
import { MagicTab, MatrixTab, GearTab, VehiclesTab, ContactsTab, QualitiesTab, NotesTab, HistoryTab, NpcTab } from './tab-misc.tsx';
import { RunsTab } from './tab-runs.tsx';
import { InventoryTab } from './tab-inventory.tsx';
import { slugify } from './sheet-data.ts';
import { ChummerSheetBar } from '../chummer/ChummerActions.tsx';
import { SharedRunnerBar } from './shared-runner.tsx';
import { RunnerExportButton, RunnerUpdateButton } from './runner-file.tsx';
import { useDerivedModifiers, useEffectsLookup } from './modifiers-ui.tsx';

import type { GameView } from '../../lib/net.ts';
import type { Actor, NpcStub } from '../../../shared/types.ts';
import type { ActorPatch, RollPreset, SheetCtx } from './types.ts';
import './sheet.css';
import { ShowOnBoardButton } from '../relations/common.tsx';
import { LadderSwitch, personaOf } from '../matrix/common.tsx';
import { panMaster, panDevices } from '/shared/matrix.ts';

function Portrait({ actor, canEdit }: { actor: Actor; canEdit: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const crop = usePortraitCrop(async (url) => {
    await send('actor/update', { actorId: actor.id, patch: { portrait: url } });
    toast(t('Portrait updated'), 'success');
  });
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    crop.pick(file);
  };
  // The dialog sits outside the clickable portrait: React events bubble through portals to their React parents.
  return <>
    <div className={'sh-portrait' + (canEdit ? ' editable' : '')} style={cssVars({ '--pc': actor.color || '#3fd6d0' })} onClick={canEdit ? () => input.current?.click() : undefined} title={canEdit ? t('Change the portrait') : ''}>
      <Avatar actor={actor} size={96} />
      {canEdit && <span className="sh-portrait-edit">{crop.busy ? '…' : '⇪'}</span>}
      {canEdit && actor.portrait && <button type="button" className="sh-portrait-crop" title={t('Recrop the portrait')} aria-label={t('Recrop the portrait')}
        onClick={(e) => {
          e.stopPropagation();
          crop.recrop(actor.portrait);
        }}>✂</button>}
      <input ref={input} type="file" accept="image/*" hidden onChange={pick} />
    </div>
    {crop.dialog}
  </>;
}

function HeaderBadge({ label, value, color = 'dim', title }: { label: ReactNode; value: ReactNode; color?: string; title?: string }) {
  return <div className={'sh-hbadge sh-hbadge-' + color} title={title}>
    <span className="sh-hbadge-v">{value}</span>
    <span className="sh-hbadge-l">{label}</span>
  </div>;
}

/**
 * Color picker that commits like the native « change » event (when the picker closes), not on every move as React's onChange.
 * Uncontrolled: remounted (key) when the stored color changes.
 */
function ColorInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onChange = () => commit.current(el.value);
    el.addEventListener('change', onChange);
    return () => el.removeEventListener('change', onChange);
  }, []);
  return <input key={value} ref={ref} type="color" defaultValue={value} />;
}

function Header({ s, game }: { s: SheetCtx; game: GameView }) {
  const { actor, gm, own, edit } = s;
  const owner = ownerOf(game, actor.id);
  const online = owner && (game.online || []).includes(owner.id);
  const status = actorStatus(actor);
  const meta = [metaLabel(actor.metatype, actor.metavariant), actor.age ? t('{age} years old', { age: actor.age }) : '', actor.gender].filter(Boolean).join(' · ');
  return <header className="sh-header" data-id={String(actor.id).slice(-6).toUpperCase()} style={cssVars({ '--pc': actor.color || '#3fd6d0' })}>
    <Portrait actor={actor} canEdit={own} />
    <div className="sh-ident">
      {edit
        ? <div className="sh-ident-edit">
          <TextInput className="sh-name-input" value={actor.name} onChange={(v) => v.trim() && s.update({ name: v })} />
          <div className="row wrap">
            <Select value={actor.metatype} options={Object.keys(METATYPES).map((m) => ({ value: m, label: metatypeLabel(m) }))} onChange={(v) => s.update({ metatype: v, ...(metavariantOf(v, actor.metavariant) ? {} : { metavariant: null }) })} style={{ width: 'auto' }} />
            {(metavariantsOf(actor.metatype).length > 0 || actor.metavariant) && (
              <Select
                value={actor.metavariant || ''}
                title={t('Metavariant')}
                options={[
                  { value: '', label: t('No metavariant') },
                  ...(actor.metavariant && !metavariantOf(actor.metatype, actor.metavariant) ? [{ value: actor.metavariant, label: tIfKnown(actor.metavariant) }] : []),
                  ...metavariantsOf(actor.metatype).map((mv) => ({ value: mv.id, label: t(mv.label) })),
                ]}
                onChange={(v) => s.update({ metavariant: v || null })}
                style={{ width: 'auto' }}
              />
            )}
            <NumberInput small value={actor.age || 0} min={0} max={300} onChange={(v) => s.update({ age: v })} />
            <TextInput value={actor.gender || ''} placeholder={t('Gender')} onChange={(v) => s.update({ gender: v })} style={{ maxWidth: '110px' }} />
            <TextInput value={actor.player || ''} placeholder={t('Player (real name)')} onChange={(v) => s.update({ player: v })} style={{ maxWidth: '160px' }} />
          </div>
        </div>
        : <><h2 className="sh-name">{actor.name}</h2><div className="sh-meta">{meta}</div></>}
      {own && !edit
        ? <TextInput className="sh-concept-input" value={actor.concept || ''} placeholder={t('Character concept')} onChange={(v) => s.update({ concept: v })} />
        : edit
          ? <TextInput className="sh-concept-input" value={actor.concept || ''} placeholder={t('Concept')} onChange={(v) => s.update({ concept: v })} />
          : actor.concept && <div className="sh-concept">{actor.concept}</div>}
      <div className="sh-meta row wrap gap-s">
        {actor.type === 'pc'
          ? <>
            <span>{t('Player:')}{' '}<b>{actor.player || owner?.name || '—'}</b></span>
            {owner && <span className={'sh-online' + (online ? ' on' : '')} title={online ? t('Connected') : t('Offline')}>{owner.name}</span>}
          </>
          : <><Badge color="red">{t('NPC')}</Badge>{actor.hidden ? <Badge>{t('hidden')}</Badge> : null}</>}
        {actor.retired && <Badge color="amber">{t('Retired')}</Badge>}
        <Badge color={statusColor(status)}>{statusLabel(status)}</Badge>
        {actor.type === 'pc' && (actor.matrix || panMaster(actor) || panDevices(actor).length > 0) && (
          <span className="sh-matrix" title={t('Matrix connection: Off → On → AR → VR (wireless bonuses in AR and VR)')}>
            <LadderSwitch game={game} actor={actor} persona={personaOf(game, actor)} disabled={!own} compact />
          </span>
        )}
        {own && <label className="sh-color" title={t('Token color')}>
          <ColorInput value={actor.color || '#3fd6d0'} onCommit={(v) => s.update({ color: v })} />
        </label>}
      </div>
    </div>
    <div className="sh-hbadges">
      {edit
        ? <>
          <div className="field">
            <span className="field-label">{t('Street Cred')}</span>
            <NumberInput small value={actor.streetCred || 0} min={0} max={99} onChange={(v) => s.update({ streetCred: v })} />
          </div>
          <div className="field">
            <span className="field-label">{t('Notoriety')}</span>
            <NumberInput small value={actor.notoriety || 0} min={0} max={99} onChange={(v) => s.update({ notoriety: v })} />
          </div>
          <div className="field">
            <span className="field-label">{t('Public Awareness')}</span>
            <NumberInput small value={actor.publicAwareness || 0} min={0} max={99} onChange={(v) => s.update({ publicAwareness: v })} />
          </div>
        </>
        : <>
          <HeaderBadge label={t('Karma')} value={actor.karma ?? 0} color="amber" title={t('Career karma: {n}', { n: actor.karmaTotal ?? 0 })} />
          <HeaderBadge label={t('Nuyen')} value={fmtNuyen(actor.nuyen ?? 0)} color="cyan" />
          <HeaderBadge label={t('Street Cred')} value={actor.streetCred ?? 0} color="magenta" />
          {actor.notoriety ? <HeaderBadge label={t('Notoriety')} value={actor.notoriety} color="red" /> : null}{actor.publicAwareness ? <HeaderBadge label={t('Public Awareness')} value={actor.publicAwareness} /> : null}
          <HeaderBadge label={t('Essence')} value={fmtNum(Math.round(s.d.essence * 100) / 100)} />
        </>}
    </div>
  </header>;
}

function GmToolbar({ s }: { s: SheetCtx }) {
  const { actor, edit, setEdit } = s;
  const dup = async () => {
    try {
      const id = await send<string>('actor/duplicate', { actorId: actor.id });
      setUI({ sheetActorId: id });
      toast(t('Copy created'), 'success');
    } catch {}
  };
  const del = async () => {
    if (!(await confirmAction(t('Permanently delete {name}? Their tokens and initiative entry will be removed too.', { name: actor.name })))) return;
    try {
      await send('actor/delete', { actorId: actor.id });
      setUI({ sheetActorId: null });
      toast(t('{name} deleted', { name: actor.name }), 'success');
    } catch {}
  };
  return <div className="sh-gmbar">
    <Toggle value={edit} onChange={setEdit} label={t('Edit')} title={t('GM edit mode')} />
    <div className="row wrap gap-s">
      <Button small variant="ghost" onClick={dup}>{t('Duplicate')}</Button>
      <RunnerExportButton actor={actor} label={t('Export')} />
      <ShowOnBoardButton refTo={{ type: 'actor', id: actor.id }} />
      {actor.type === 'npc' && <Button small variant="ghost" title={t('Open a loot pool from what this NPC carries')} onClick={() => { setUI({ sheetActorId: null }); openLoot([actor.id]); }}>
        {actor.npc?.looted ? t('Loot… (searched)') : t('Loot…')}
      </Button>}
      {actor.type === 'pc' && <Button small variant="ghost" onClick={() => s.update({ retired: !actor.retired })}>
        {actor.retired ? t('Reactivate') : t('Retire')}
      </Button>}
      <Button small variant="danger" onClick={del}>{t('Delete')}</Button>
    </div>
  </div>;
}

function RestrictedView({ actor }: { actor: NpcStub | Actor }) {
  const status = actorStatus(actor);
  return <div className="sh-restricted" style={cssVars({ '--pc': actor.color || '#e05c5c' })}>
    <Avatar actor={actor} size={96} />
    <div>
      <h2 className="sh-name">{actor.name}</h2>
      <div className="sh-meta">{actor.metatype ? metaLabel(actor.metatype, (actor as Actor).metavariant) : t('Unknown')}</div>
      <div className="row wrap" style={{ marginTop: '8px' }}><Badge color={statusColor(status)}>{statusLabel(status)}</Badge></div>
      <p className="muted small">{t('Confidential sheet — only the GM knows their abilities.')}</p>
    </div>
  </div>;
}

/** Phone: condition monitors, wound modifier and Edge, kept at the top with the tabs while the sheet scrolls. */
function PhoneMonitor({ s }: { s: SheetCtx }) {
  const c = s.actor.condition || {};
  const edgeMax = attr(s.actor, 'EDG');
  return <div className="sh-phone-mon">
    <MiniBar value={c.physical || 0} max={s.dm.physicalMonitor} kind="physical" label={damageLabel('P')} />
    <MiniBar value={c.stun || 0} max={s.dm.stunMonitor} kind="stun" label={damageLabel('S')} />
    {s.dm.woundModifier ? <span className="badge badge-red" title={t('Wound modifier')}>{s.dm.woundModifier}</span> : null}
    <span className="badge badge-magenta" title={t('Edge')}>{t('Edge')} {s.actor.edge?.current ?? edgeMax}/{edgeMax}</span>
  </div>;
}

export default function SheetView({ game, actorId }: { game: GameView; actorId: string }) {
  const narrow = useNarrow();
  const [tab, setTab] = useState('summary');
  // A tab asked for with openSheet(id, tab) (command palette…): shown once.
  const want = useUI().sheetTab as { actorId: string; tab: string; nonce: number } | null | undefined;
  useEffect(() => {
    if (!want || want.actorId !== actorId) return;
    setTab(want.tab);
    setUI({ sheetTab: null });
  }, [want?.nonce, actorId]);
  const [edit, setEdit] = useState(false);
  const [rollPreset, setRollPreset] = useState<RollPreset | null>(null);
  const viewActor = game?.actors?.[actorId];
  const actor = viewActor && !isRestricted(viewActor) ? (viewActor as Actor) : null;
  // Modifiers of the actor's gear, qualities, powers, implants (shared/modifiers.js): s.mods, s.dm = derive() + modifiers.
  const { mods, dm } = useDerivedModifiers(actor);
  const lookup = useEffectsLookup();
  if (!viewActor) return <Empty>{t('Character not found (deleted?).')}</Empty>;
  if (!actor) return <RestrictedView actor={viewActor} />;

  const gm = isGM(game);
  const own = ownsActor(game, actor.id);
  const s: SheetCtx = {
    game, actor, gm, own, d: derive(actor), dm: dm || derivedWithModifiers(actor, []), mods, lookup,
    edit: gm && edit, setEdit,
    roll: own ? (preset: RollPreset) => setRollPreset({ ...preset, _k: Date.now() }) : () => toast(t('You can only roll for your own character'), 'warn'),
    update: (patch: ActorPatch) => send('actor/update', { actorId: actor.id, patch }).catch(() => {}),
  };
  const showMagic = s.edit || (actor.attributes.MAG !== undefined && actor.attributes.MAG !== null) || (actor.powers || []).length || (actor.spells || []).length;
  const showMatrix = s.edit || !!actor.matrix || (actor.complexForms || []).length > 0;
  const tabs = ([
    { id: 'summary', label: t('Summary') },
    { id: 'skills', label: t('Skills') },
    { id: 'combat', label: t('Combat') },
    showMagic && { id: 'magic', label: t('Magic') },
    showMatrix && { id: 'matrix', label: t('Matrix') },
    { id: 'gear', label: t('Gear') },
    (s.edit || (actor.vehicles || []).length > 0) && { id: 'vehicles', label: t('Vehicles') },
    !s.edit && { id: 'inventory', label: t('Inventory') },
    { id: 'contacts', label: t('Contacts & SIN') },
    { id: 'qualities', label: t('Qualities') },
    { id: 'notes', label: t('Notes') },
    { id: 'history', label: t('History') },
    (gm || (actor.runs || []).length > 0) && { id: 'runs', label: t('Runs') },
    gm && actor.type === 'npc' && { id: 'npc', label: t('NPC') },
  ] as Array<{ id: string; label: string } | false>).filter((x): x is { id: string; label: string } => !!x);
  const current = tabs.find((x) => x.id === tab) ? tab : 'summary';
  const body = ({
    summary: () => <SummaryTab s={s} />,
    skills: () => <SkillsTab s={s} />,
    combat: () => <CombatTab s={s} />,
    magic: () => <MagicTab s={s} />,
    matrix: () => <MatrixTab s={s} />,
    gear: () => <GearTab s={s} />,
    vehicles: () => <VehiclesTab s={s} />,
    inventory: () => <InventoryTab s={s} />,
    contacts: () => <ContactsTab s={s} />,
    qualities: () => <QualitiesTab s={s} />,
    notes: () => <NotesTab s={s} />,
    history: () => <HistoryTab s={s} />,
    runs: () => <RunsTab s={s} />,
    npc: () => <NpcTab s={s} game={game} />,
  } as Record<string, () => ReactNode>)[current];

  return <div className={'sh-sheet' + (s.edit ? ' sh-editing' : '')} style={cssVars({ '--pc': actor.color || '#3fd6d0' })}>
    {gm && <GmToolbar s={s} />}
    <Header s={s} game={game} />
    {own && !narrow && <ChummerSheetBar game={game} actor={actor} />}
    {own && <SharedRunnerBar game={game} actor={actor}>
      {!gm && <>{!game.sharedRunners?.[actor.id] && <RunnerUpdateButton game={game} actor={actor} />}<RunnerExportButton actor={actor} /></>}
    </SharedRunnerBar>}
    {!own && !gm && <div className="sh-readonly muted small">{t('Teammate\'s sheet — read only.')}</div>}
    {narrow
      ? <div className="sh-sticky"><PhoneMonitor s={s} /><Tabs className="sh-tabs" tabs={tabs} value={current} onChange={setTab} /></div>
      : <Tabs className="sh-tabs" tabs={tabs} value={current} onChange={setTab} />}
    <div className="sh-body" key={current}>{body()}</div>
    {own && narrow && <div className="sh-chummer-bottom"><ChummerSheetBar game={game} actor={actor} /></div>}
    {rollPreset && <RollDialog key={rollPreset._k} game={game} actor={actor} preset={rollPreset} onClose={() => setRollPreset(null)} />}
  </div>;
}
