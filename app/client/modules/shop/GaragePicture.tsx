// The vehicle in the middle of the garage: its 3D model when a vehicle pack has one, else a drawing from above, with a
// label over each part and each place free for a weapon mount.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t } from '../../lib/i18n.ts';
import { send } from '../../lib/net.ts';
import { PAINTS, placeText as placeName } from '../vehicle3d/VehicleView.tsx';
import type { VehicleScene } from '../vehicle3d/scene.ts';
import { vehicleMounts, weaponOnMount } from '/shared/mounts.ts';
import { placeChoices, placeMounts, type MountPlace, type Placed, type Point } from '/shared/mount-places.ts';
import { ZONE_LABELS, type Zone } from '/shared/garage.ts';
import type { Vehicle, VehicleLook, VehicleMod, Weapon } from '../../../shared/types.ts';

export type Shape = 'van' | 'bike' | 'drone';
/** Where the zones are on the model's box (-1…1: left, up, forward), and on each drawing (% from the left and top). */
const ON_MODEL: Record<Zone, Point> = { engine: [0.35, 0.25, 0.72], wheels: [1, -0.7, 0.6], side: [1, 0, -0.1], cab: [0.6, 0.5, 0.28], rear: [0.4, 0.3, -0.9], roof: [0, 1, -0.35], front: [0.3, -0.35, 1] };
const ON_PLAN: Record<Shape, Record<Zone, [number, number]>> = {
  van: { engine: [18, 50], wheels: [25, 72], side: [60, 70], cab: [27, 40], rear: [80, 44], roof: [52, 36], front: [12, 58] },
  bike: { engine: [48, 50], wheels: [80, 50], side: [38, 40], cab: [56, 48], rear: [66, 52], roof: [66, 44], front: [27, 50] },
  drone: { engine: [50, 46], wheels: [50, 80], side: [58, 58], cab: [42, 50], rear: [62, 50], roof: [50, 40], front: [38, 50] },
};
/** Weapon mounts on the drawings, in order. */
const PLAN_MOUNTS: Array<[number, number]> = [[50, 50], [68, 50], [36, 50], [59, 38], [59, 64], [76, 60], [42, 64]];

/** A label over the picture. */
interface Label {
  key: string;
  text: string;
  /** Said to a screen reader. */
  aria: string;
  kind: 'part' | 'free' | 'picked';
  at: string | MountPlace | Point;
  plan: [number, number];
  onPick?: () => void;
}
interface Props {
  actorId: string;
  /** The saved vehicle, and the one with the planned parts. */
  real: Vehicle;
  vehicle: Vehicle;
  look: VehicleLook | undefined;
  shape: Shape;
  weapons: Weapon[];
  canPaint: boolean;
  /** Mount id → the weapon planned for it. */
  guns: Map<string, string>;
  /** Parts of the open system, by zone. */
  zones: Map<Zone, string[]>;
  /** The weapons system is open: its mounts and free places are shown; `draft`: the one being built. */
  mounting: boolean;
  draft: VehicleMod | null;
  onPlace: (place: string | null) => void;
  /** A weapon mount was clicked. */
  onPickMount: (id: string) => void;
  /** The one being changed. */
  picked?: string;
  children?: ReactNode;
}

export default function GaragePicture({ actorId, real, vehicle, look, shape, weapons, canPaint, guns, zones, mounting, draft, onPlace, onPickMount, picked, children }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<VehicleScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [progress, setProgress] = useState(0);
  const model = look?.model;

  useEffect(() => {
    setScene(null);
    setFailed(false);
    setProgress(0);
    if (!look) return;
    const stop = new AbortController();
    let mine: VehicleScene | null = null;
    (async () => {
      try {
        const { VehicleScene } = await import('../vehicle3d/scene.ts');
        if (stop.signal.aborted || !host.current) return;
        const s = await VehicleScene.open(host.current, look, stop.signal, setProgress);
        if (stop.signal.aborted) return s.dispose();
        mine = s;
        s.turn(false); // (the labels are buttons: they stay put)
        s.onLost = () => {
          s.dispose();
          setScene(null);
          setFailed(true);
        };
        setScene(s);
      } catch (err) {
        if (stop.signal.aborted) return;
        console.error('[garage]', err);
        setFailed(true);
      }
    })();
    return () => {
      stop.abort();
      mine?.dispose();
    };
  }, [model, look?.info, look?.entry, look?.mounts]);
  useEffect(() => scene?.setPaint(real.paint || null), [scene, real.paint]);

  // ---- weapon mounts ----
  const places = scene?.places ?? null;
  const mounts = useMemo(() => vehicleMounts(vehicle), [vehicle]);
  const placed = useMemo(() => (places ? placeMounts(mounts, places) : new Map<string, Placed>()), [mounts, places]);
  const armed = (m: VehicleMod): string => guns.get(m.id) || weaponOnMount(weapons, m.id)?.name || '';
  const shown = mounts.flatMap((m) => (placed.has(m.id) ? [{ id: m.id, at: placed.get(m.id)!, armed: !!armed(m) }] : []));
  const shownKey = shown.map((m) => `${m.id}:${m.at.place?.id}:${m.at.part}:${m.armed}`).join('|');
  useEffect(() => {
    scene?.setMounts(shown).catch((err) => console.error('[garage]', err)); // (not drawn: the work order still lists them)
  }, [scene, shownKey]);

  const draftAt = useMemo(() => {
    if (!places || !draft) return null;
    // A mount placed by the app keeps the spot it is shown on: the new one does not push it away.
    const all = [...mounts.map((m) => { const at = placed.get(m.id)?.place; return at ? { ...m, place: at.id } : m; }), draft];
    return { free: placeChoices(all, places, draft.id).filter((c) => c.part).map((c) => c.place), at: placeMounts(all, places).get(draft.id)?.place || null };
  }, [places, mounts, placed, draft]);

  const labels: Label[] = [];
  if (mounting) {
    mounts.forEach((m, i) => {
      if (scene && !(placed.get(m.id)?.place)) return;
      const text = armed(m) || t('Empty mount');
      labels.push({ key: m.id, text, aria: t('Weapon mount: {weapon}', { weapon: text }), kind: m.id === picked ? 'picked' : 'part', at: m.id, plan: PLAN_MOUNTS[i % PLAN_MOUNTS.length], onPick: () => onPickMount(m.id) });
    });
    for (const p of draftAt?.free || []) {
      const on = draftAt?.at === p;
      labels.push({ key: `at-${p.id}`, text: on ? placeName(p) : `+ ${placeName(p)}`, aria: t('Place for the new weapon mount: {place}', { place: placeName(p) }), kind: on ? 'picked' : 'free', at: p, plan: [50, 50], onPick: () => onPlace(on ? null : p.id) });
    }
  }
  for (const [zone, names] of zones) {
    const label = t(ZONE_LABELS[zone]);
    labels.push({ key: zone, text: names.length > 1 ? `${label}: ${names.length}` : names[0], aria: `${label}: ${names.join(', ')}`, kind: 'part', at: ON_MODEL[zone], plan: ON_PLAN[shape][zone] });
  }

  // ---- where the labels go ----
  const els = useRef(new Map<string, HTMLElement>());
  const now = useRef(labels);
  now.current = labels;
  const settle = useCallback(() => {
    const box = stage.current;
    if (!box) return;
    const W = box.clientWidth, H = box.clientHeight;
    const done: Array<{ x: number; y: number; w: number; h: number }> = [];
    const at = now.current.flatMap((l) => {
      const el = els.current.get(l.key);
      if (!el) return [];
      const p = scene ? scene.where(l.at) : { x: l.plan[0] / 100, y: l.plan[1] / 100 };
      const out = !p || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1;
      el.style.visibility = out ? 'hidden' : '';
      return out ? [] : [{ el, x: p.x * W, y: p.y * H }];
    }).sort((a, b) => b.y - a.y);
    for (const { el, x, y } of at) {
      const tag = el.firstElementChild as HTMLElement;
      const w = tag.offsetWidth + 6, h = tag.offsetHeight + 4;
      const cx = Math.max(w / 2, Math.min(W - w / 2, x));
      // Up the stalk until it covers no other label.
      let lift = 18;
      const hit = () => done.some((d) => Math.abs(d.x - cx) < (d.w + w) / 2 && Math.abs(d.y - (y - lift - h / 2)) < (d.h + h) / 2);
      while (hit() && y - lift - h > 0) lift += 8;
      done.push({ x: cx, y: y - lift - h / 2, w, h });
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      el.style.setProperty('--lift', `${lift}px`);
      el.style.setProperty('--slide', `${Math.round(cx - x)}px`);
    }
  }, [scene]);
  useLayoutEffect(settle);
  useEffect(() => {
    if (scene) scene.onDraw = settle;
    const o = new ResizeObserver(settle);
    if (stage.current) o.observe(stage.current);
    return () => o.disconnect();
  }, [scene, settle]);

  const paint = (color: string | null) => {
    scene?.setPaint(color);
    send('vehicle/paint', { actorId, vehicleId: real.id, paint: color }).catch(() => scene?.setPaint(real.paint || null));
  };

  return (
    <>
      <div className="garage-title">
        {children}
        {scene?.canPaint && canPaint && (
          <div className="garage-paints" role="group" aria-label={t('Paint')}>
            <span>{t('Paint')}</span>
            <button type="button" className="garage-paint own" aria-pressed={!real.paint} title={t('Original paint')} aria-label={t('Original paint')} onClick={() => paint(null)}><span /></button>
            {PAINTS.slice(1, 9).map((c) => (
              <button key={c} type="button" className="garage-paint" aria-pressed={real.paint === c} title={t('Paint {color}', { color: c })} aria-label={t('Paint {color}', { color: c })} onClick={() => paint(c)}>
                <span style={{ background: c }} />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className={'garage-stage' + (look && !failed ? ' live' : '')} ref={stage}>
        {look && !failed ? (
          <>
            <div className="garage-3d" ref={host} />
            {!scene && (
              <div className="garage-wait" role="status">
                {look.thumb && <img src={look.thumb} alt="" />}
                <span>{t('Loading the 3D model…')}{progress > 0 && progress < 1 ? ` ${Math.round(progress * 100)} %` : ''}</span>
              </div>
            )}
          </>
        ) : <Plan shape={shape} />}
        {(scene || !look || failed) && labels.map((l) => {
          const cls = `garage-label ${l.kind}`;
          const set = (el: HTMLElement | null) => void (el ? els.current.set(l.key, el) : els.current.delete(l.key));
          const inner = <><b data-short={l.kind === 'free' ? '+' : '●'}><span>{l.text}</span></b><i aria-hidden="true" /></>;
          return l.onPick
            ? <button key={l.key} ref={set} type="button" className={cls} aria-label={l.aria} aria-pressed={l.kind === 'free' ? false : l.kind === 'picked' ? true : undefined} onClick={l.onPick}>{inner}</button>
            : <div key={l.key} ref={set} className={cls} role="note" aria-label={l.aria}>{inner}</div>;
        })}
      </div>
    </>
  );
}

/** From above, front to the left. */
function Plan({ shape }: { shape: Shape }) {
  const label = { van: t('Vehicle seen from above, front to the left'), bike: t('Bike seen from above, front to the left'), drone: t('Drone seen from above, front to the left') }[shape];
  return (
    <svg className="garage-plan" role="img" aria-label={label} viewBox="0 0 960 592">
      {shape === 'van' && <>
        <path className="dark" d="M190 176h92v-22h-92zM190 438h92v-22h-92zM668 176h92v-22h-92zM668 438h92v-22h-92z" />
        <path d="M112 206q6-26 34-30h676q28 0 28 28v184q0 28-28 28H146q-28-4-34-30-12-90 0-180z" />
        <path className="glass" d="M206 200q-26 96 0 192l56-14q-16-82 0-164z" />
        <path className="line" d="M284 192h540v208H284zM560 192v208M452 240h92v112h-92z" />
      </>}
      {shape === 'bike' && <>
        <path className="dark" d="M110 272h210v48H110zM650 268h210v56H650z" />
        <path d="M210 296q70-62 170-58l130 14 210 22v44l-210 22-130 14q-100 4-170-58z" />
        <path className="line" strokeWidth="10" d="M352 190q22 106 0 212" />
        <path className="glass" d="M500 262h190q20 34 0 68H500q-24-34 0-68z" />
      </>}
      {shape === 'drone' && <>
        <circle className="line" cx="480" cy="296" r="250" strokeDasharray="6 10" />
        <path strokeWidth="12" d="M480 296 250 200M480 296l228-98M480 296l4 248" />
        <circle cx="480" cy="296" r="112" />
        <circle className="glass" cx="396" cy="296" r="22" />
      </>}
    </svg>
  );
}
