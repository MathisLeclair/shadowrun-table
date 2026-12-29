// « View in 3D » window of a vehicle (3D vehicle packs, docs/modules/vehicle-packs.md). three.js and the model are
// downloaded when it opens (scene.ts), never before.
import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Toggle } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { metres } from './info.ts';
import type { SceneState, VehicleScene } from './scene.ts';
import type { VehicleLook } from '../../../shared/types.ts';
import './vehicle3d.css';

const PAINTS = ['#5e635a', '#454950', '#17181b', '#8d8f92', '#b59a6a', '#4c302b', '#7d1f1f', '#1f4a63', '#e4e2dc'];
/** Labels written in the pack's files (English): the usual ones are in the dictionaries, the others stay as they are. */
const packText = (context: 'part' | 'seat', s: string): string => {
  const key = `${context}::${s}`;
  return t(key);
};
const partText = (s: string) => packText('part', s);
const seatText = (s: string) => packText('seat', s);

interface Props {
  look: VehicleLook;
  title: string;
  paint?: string;
  actorId: string;
  vehicleId: string;
  /** Owner's player or GM. */
  canPaint: boolean;
  onClose: () => void;
}

export function VehicleView({ look, title, paint, actorId, vehicleId, canPaint, onClose }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<VehicleScene | null>(null);
  const [state, setState] = useState<SceneState | null>(null);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [aim, setAim] = useState(0);
  const { model, info, entry } = look;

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
  }, [model, info, entry]);

  // The saved paint, also when somebody else changes it while the window is open.
  useEffect(() => scene?.setPaint(paint || null), [scene, paint]);

  const savePaint = (color: string | null) => {
    scene?.setPaint(color);
    // Refused (a toast says why): back to the saved one.
    send('vehicle/paint', { actorId, vehicleId, paint: color }).catch(() => scene?.setPaint(paint || null));
  };
  const i = scene?.info;
  const aimOn = !!i?.aim && (!i.aim.clip || !!state?.on[i.aim.clip]);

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
          <Button small onClick={() => scene.outside(true)}>{t('From above')}</Button>
        </div>
        <Toggle value={state.turning} onChange={(on) => (state.seat && on ? (scene.outside(), scene.turn(true)) : scene.turn(on))} label={t('Turn by itself')} />
        {scene.canPaint && canPaint && <section>
          <h3>{t('Paint')}</h3>
          <div className="v3d-paints">
            {PAINTS.map((c) => <button key={c} type="button" className="v3d-paint" style={{ background: c }} aria-pressed={paint === c} title={c} aria-label={t('Paint {color}', { color: c })} onClick={() => savePaint(c)} />)}
            <PaintPicker value={paint || '#808080'} custom={!!paint && !PAINTS.includes(paint)} onPreview={(c) => scene.setPaint(c)} onPick={savePaint} />
          </div>
          <Button small variant="ghost" disabled={!paint} onClick={() => savePaint(null)}>{t('Original paint')}</Button>
        </section>}
        {(i.acts.length > 0 || i.spin.length > 0 || i.aim || scene.hasWheels) && <section>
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
