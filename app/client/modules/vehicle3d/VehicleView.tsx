// « View in 3D » window of a vehicle (3D vehicle packs, docs/modules/vehicle-packs.md). three.js and the model are
// downloaded when it opens (scene.ts), never before.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Modal, Select, Toggle } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { metres } from './info.ts';
import type { SceneState, VehicleScene } from './scene.ts';
import { itemLabel } from '../sheet/common.tsx';
import { MOUNTS, MOUNT_SIZE_LABELS, vehicleMounts, weaponOnMount } from '/shared/mounts.ts';
import { mountText } from '../shop/upgrades.ts';
import { hiddenGuns, OWN_PART, placeChoices, placeMounts, type MountPlace, type Placed, type PlaceChoice } from '/shared/mount-places.ts';
import type { Vehicle, VehicleLook, Weapon } from '../../../shared/types.ts';
import './vehicle3d.css';

export const PAINTS = ['#5e635a', '#454950', '#17181b', '#8d8f92', '#b59a6a', '#4c302b', '#7d1f1f', '#1f4a63', '#e4e2dc'];
/** Labels written in the pack's files (English): the usual ones are in the dictionaries, the others stay as they are. */
const packText = (context: 'part' | 'seat' | 'place' | 'why', s: string): string => {
  const key = `${context}::${s}`;
  return t(key);
};
const partText = (s: string) => packText('part', s);
const seatText = (s: string) => packText('seat', s);

interface Props {
  look: VehicleLook;
  title: string;
  actorId: string;
  vehicle: Vehicle;
  /** Those of the sheet. */
  weapons: Weapon[];
  /** Owner's player or GM. */
  canEdit: boolean;
  onClose: () => void;
}

export function VehicleView({ look, title, actorId, vehicle, weapons, canEdit, onClose }: Props) {
  const { id: vehicleId, paint } = vehicle;
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<VehicleScene | null>(null);
  const [state, setState] = useState<SceneState | null>(null);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [aim, setAim] = useState(0);
  const { model, info, entry, mounts: placesFile } = look;

  useEffect(() => {
    const stop = new AbortController();
    let mine: VehicleScene | null = null;
    setScene(null);
    setError('');
    setProgress(0);
    setAim(0);
    (async () => {
      let lib: typeof import('./scene.ts') | null = null;
      try {
        lib = await import('./scene.ts');
        if (stop.signal.aborted || !host.current) return;
        const s = await lib.VehicleScene.open(host.current, look, stop.signal, setProgress);
        if (stop.signal.aborted) return s.dispose();
        mine = s;
        s.onChange = setState;
        s.onLost = () => {
          s.dispose();
          setScene(null);
          setError(t('The 3D view stopped (graphics card busy or restarted). Close this window and open it again.'));
        };
        setState(s.state);
        setScene(s);
      } catch (err) {
        if (stop.signal.aborted) return;
        console.error('[vehicle3d]', err);
        setError(lib && err instanceof lib.No3D
          ? t('This device or browser cannot show 3D (WebGL is missing or turned off).')
          : t('Could not load the 3D model: {reason}', { reason: (err as Error).message }));
      }
    })();
    return () => {
      stop.abort();
      mine?.dispose();
    };
  }, [model, info, entry, placesFile]);

  // The saved paint, also when somebody else changes it while the window is open.
  useEffect(() => scene?.setPaint(paint || null), [scene, paint]);

  // The weapon mounts, also when they change while the window is open.
  const places = scene?.places ?? null;
  const { mounts, placed, shown } = useMemo(() => {
    const list = vehicleMounts(vehicle);
    const at = places ? placeMounts(list, places) : new Map<string, Placed>();
    return { mounts: list, placed: at, shown: list.flatMap((m) => (at.has(m.id) ? [{ id: m.id, at: at.get(m.id)!, armed: !!weaponOnMount(weapons, m.id) }] : [])) };
  }, [vehicle, weapons, places]);
  const key = shown.map((m) => `${m.id}:${m.at.place?.id}:${m.at.part}:${m.armed}`).join('|');
  const [mountError, setMountError] = useState(false);
  useEffect(() => {
    let old = false;
    setMountError(false);
    scene?.setMounts(shown).catch((err) => {
      if (old) return;
      console.error('[vehicle3d]', err);
      setMountError(true);
    });
    return () => {
      old = true;
    };
  }, [scene, key]);
  const guns = shown.some((m) => m.at.part !== OWN_PART && m.armed);

  const savePaint = (color: string | null) => {
    scene?.setPaint(color);
    // Refused (a toast says why): back to the saved one.
    send('vehicle/paint', { actorId, vehicleId, paint: color }).catch(() => scene?.setPaint(paint || null));
  };
  const i = scene?.info;
  const aimOn = !!i?.aim && !(places && hiddenGuns(places, placed.values()).get(i.aim.node)) && (!i.aim.clip || !!state?.on[i.aim.clip]);

  return <Modal title={title} width={1180} onClose={onClose}>
    <div className="v3d">
      <div className="v3d-stage" ref={host}>
        {!scene && <div className="v3d-msg" role="status">
          {error || <>{t('Loading the 3D model…')}{progress > 0 && progress < 1 ? ` ${Math.round(progress * 100)} %` : ''}</>}
        </div>}
      </div>
      {scene && state && i && <div className="v3d-side">
        <div className="v3d-row">
          <Button small onClick={() => scene.outside()}>{t('Whole vehicle')}</Button>
          <Button small onClick={() => scene.outside('top')}>{t('From above')}</Button>
          {state.below && <Button small onClick={() => scene.outside('below')}>{t('From below')}</Button>}
        </div>
        <Toggle value={state.turning} onChange={(on) => (state.seat && on ? (scene.outside(), scene.turn(true)) : scene.turn(on))} label={t('Turn by itself')} />
        {scene.canPaint && canEdit && <section>
          <h3>{t('Paint')}</h3>
          <div className="v3d-paints">
            {PAINTS.map((c) => <button key={c} type="button" className="v3d-paint" style={{ background: c }} aria-pressed={paint === c} title={c} aria-label={t('Paint {color}', { color: c })} onClick={() => savePaint(c)} />)}
            <PaintPicker value={paint || '#808080'} custom={!!paint && !PAINTS.includes(paint)} onPreview={(c) => scene.setPaint(c)} onPick={savePaint} />
          </div>
          <Button small variant="ghost" disabled={!paint} onClick={() => savePaint(null)}>{t('Original paint')}</Button>
        </section>}
        {mounts.length > 0 && <section>
          <h3>{t('Weapon mounts')}</h3>
          {!places ? <p className="faint small">{t('This 3D pack has no places for weapon mounts: they are not shown.')}</p> : <>
            {mounts.map((m) => {
              const w = weaponOnMount(weapons, m.id);
              return <MountRow key={m.id} label={m.mount!.only ? t('Special mount') : [t(MOUNT_SIZE_LABELS[m.mount!.size]), mountText({ ...m.mount!, ...(MOUNTS[m.mount!.size].family === 'core' ? { manual: undefined } : {}) })].filter(Boolean).join(' · ')} manual={!!m.mount!.manual} handFired={!!m.mount!.manual && MOUNTS[m.mount!.size].family === 'core'} weapon={w && itemLabel(w)}
                at={placed.get(m.id)} saved={m.place} choices={canEdit ? placeChoices(mounts, places, m.id) : []}
                onLook={() => scene.lookAt(m.id)} onPick={(place) => void send('vehicle/mountPlace', { actorId, vehicleId, mountId: m.id, place: place || null }).catch(() => {})} />;
            })}
            {guns && <GunAim key={vehicleId} onAim={(yaw, pitch) => scene.aimGuns(yaw, pitch)} />}
            {mountError && <p className="red small" role="alert">{t('Could not download the weapon mounts. Close this window and open it again.')}</p>}
          </>}
        </section>}
        {(i.acts.length > 0 || i.spin.length > 0 || aimOn || scene.hasWheels) && <section>
          <h3>{t('Moving parts')}</h3>
          <div className="v3d-list">
            {i.acts.map((a) => <Button small key={a.id} aria-pressed={!!state.on[a.id]} onClick={() => scene.act(a.id)}>{partText(state.on[a.id] ? a.off : a.on)}</Button>)}
            {i.spin.length > 0 && <Button small aria-pressed={state.engines} onClick={() => scene.engines(!state.engines)}>{partText(i.spinLabel?.[state.engines ? 1 : 0] ?? (state.engines ? 'Stop engines' : 'Start engines'))}</Button>}
            {scene.hasWheels && <Button small aria-pressed={state.driving} onClick={() => scene.drive(!state.driving)}>{state.driving ? t('Stop driving') : t('Drive')}</Button>}
          </div>
          {i.aim && aimOn && <label className="v3d-aim">{partText(i.aim.label)}
            <input type="range" min={i.aim.min} max={i.aim.max} value={aim} onChange={(e) => { setAim(Number(e.target.value)); scene.aim(Number(e.target.value)); }} />
          </label>}
        </section>}
        {i.seats.length > 0 && <section>
          <h3>{t('Look from a seat')}</h3>
          <div className="v3d-list">
            {i.seats.map((s) => <Button small key={s.label} aria-pressed={state.seat === s.label} onClick={() => (state.seat === s.label ? scene.outside() : scene.sit(s.label))}>{seatText(s.label)}</Button>)}
          </div>
        </section>}
        <p className="faint small">
          {t('{length} long, {width} wide, {height} high', { length: metres(scene.dims.length), width: metres(scene.dims.width), height: metres(scene.dims.height) })}<br />
          {t('Drag to turn, wheel or pinch to zoom.')}<br />
          {look.author ? t('3D model: {pack}, by {author}', { pack: look.pack, author: look.author }) : t('3D model: {pack}', { pack: look.pack })}
        </p>
      </div>}
    </div>
  </Modal>;
}

/** Any colour. The model follows while the picker is open; the choice is sent once, when it closes (DOM « change »). */
function PaintPicker({ value, custom, onPreview, onPick }: { value: string; custom: boolean; onPreview: (c: string) => void; onPick: (c: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    const el = ref.current!;
    const done = () => pick.current(el.value);
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);
  useEffect(() => {
    if (ref.current) ref.current.value = value;
  }, [value]);
  return <input ref={ref} type="color" className="v3d-paint v3d-any" data-on={custom || undefined} defaultValue={value} title={t('Another color')} aria-label={t('Another color')} onInput={(e) => onPreview(e.currentTarget.value)} />;
}

export const placeText = (p: MountPlace) => packText('place', p.name);
interface MountRowProps {
  label: string;
  manual: boolean;
  /** To say apart from the label. */
  handFired: boolean;
  weapon: string | null;
  at: Placed | undefined;
  /** Place chosen by hand. */
  saved?: string;
  choices: PlaceChoice[];
  onPick: (place: string) => void;
  onLook: () => void;
}
/** One weapon mount: what is on it and where it sits. The places it cannot go to say why. */
function MountRow({ label, manual, handFired, weapon, at, saved, choices, onPick, onLook }: MountRowProps) {
  const auto = at && !at.built && at.place && at.place.id !== saved ? placeText(at.place) : '';
  const why = (c: PlaceChoice) => (c.by ? (c.by === c.place ? t('taken') : t('touches: {place}', { place: placeText(c.by) })) : packText('why', c.why || ''));
  return <div className="v3d-mount">
    <div className="v3d-mount-head">
      <span><b>{weapon || t('No weapon')}</b> <span className="faint small">{label}{handFired ? ` · ${t('Hand-fired')}` : ''}</span></span>
      {at && !at.built && at.part !== OWN_PART && <Button small variant="ghost" onClick={onLook} title={t('Look closer')} aria-label={t('Look closer: {weapon}', { weapon: weapon || label })}>🔍</Button>}
    </div>
    {at?.built ? <span className="faint small">{t('Part of the model')}</span>
      : choices.length > 0 ? <Select value={at?.place?.id === saved ? saved : ''} onChange={onPick} aria-label={t('Place of the weapon mount: {weapon}', { weapon: weapon || label })}
          options={[{ value: '', label: auto ? t('Automatic: {place}', { place: auto }) : t('Automatic') }, ...choices.map((c) => ({ value: c.place.id, label: c.part ? placeText(c.place) : `${placeText(c.place)} (${why(c)})`, disabled: !c.part }))]} />
        : at?.place && <span className="faint small">{placeText(at.place)}</span>}
    {!at && <span className="faint small">{t('No free place for it on this model: it works, but is not shown.')}</span>}
    {manual && at && !at.built && at.part !== OWN_PART && !at.part.endsWith('-manual') && <span className="faint small">{t('No room for a gunner here: shown as a remote mount.')}</span>}
  </div>;
}

/** Both sliders move every gun; each stops where it would hit the vehicle. */
function GunAim({ onAim }: { onAim: (yaw: number, pitch: number) => void }) {
  const [[yaw, pitch], set] = useState([0, 0]);
  const go = (y: number, p: number) => {
    set([y, p]);
    onAim(y, p);
  };
  return <>
    <label className="v3d-aim">{t('Turn the guns')}
      <input type="range" min={-45} max={45} value={-yaw} onChange={(e) => go(-Number(e.target.value), pitch)} />
    </label>
    <label className="v3d-aim">{t('Raise the guns')}
      <input type="range" min={-50} max={50} value={pitch} onChange={(e) => go(yaw, Number(e.target.value))} />
    </label>
  </>;
}
