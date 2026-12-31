// Matrix UI helpers shared by the decker cockpit and the GM screens.
import { Badge } from '../../lib/ui.tsx';
import { send, useCatalog } from '../../lib/net.ts';
import { setUI } from '../../lib/ui-store.ts';
import { t, tn, tk, tIfKnown, getLang, skillLabel, compare, logText } from '../../lib/i18n.ts';
import {
  OS_MAX, osLevel, IC_TYPES, matrixMonitor, identityAsdf, isCyberdeck, ACTION_BY_ID, MAX_MARKS, PROGRAM_BY_ID, programId,
  ASDF_LABELS, ASDF_SHORT, ASDF_SHORT_EN, MODE_LABELS, DEVICE_LINK_KINDS, panMode, MODES, allowedModes, matrixInitiative, nearbyIcons, panDevices, panMaster,
  type AnyHost, type HostView, type MatrixAction, type OwnedAgent, type PendingAssistLike, type PersonaView, type PoolPart,
} from './types.ts';
import type { Actor, GameView, GridDevice, GridDeviceView, LinkLock, LogEntry, MatrixMarkOnMe, MatrixMode, NearbyIconView, ViewActor } from '../../../shared/types.ts';
import { BookRef } from '../books/BookRef.tsx';
import { DiceFaces, fmtTime } from '../sheet/common.tsx';
import { itemLabel } from '../sheet/common.tsx';
import './matrix.css';

export const isGM = (game: GameView | null | undefined) => game?.me?.role === 'gm';

/** A full sheet (GM view, PCs), not a player's NPC stub. */
export const isFullActor = (a: ViewActor | null | undefined): a is Actor => !!a && 'attributes' in a;
/** Hosts of the view, as the shared screens read them. */
export const hostsOf = (game: GameView): HostView[] => Object.values(game.matrix?.hosts || {}) as HostView[];
export const hostOf = (game: GameView, id: string | null | undefined): HostView | null => (id ? ((game.matrix?.hosts?.[id] as HostView | undefined) ?? null) : null);
/** Host map for the shared rules (nextStepHints). */
export const hostMap = (game: GameView): Record<string, AnyHost> => game.matrix?.hosts || {};

// ---------------------------------------------------------------------------
// i18n helpers. The server and shared/matrix.ts send labels (UI keys) plus translatable messages:
// msgs = [{ t: 'English key {x}', params }], pool parts { label, key?, params?, skillId?, attr? }, names with nameI18n.
// ---------------------------------------------------------------------------
/** A translatable message: { t, params } / { key, params } or a plain string (a UI key or older French text). */
export type MsgLike = string | { t?: string; key?: string; params?: Record<string, unknown> } | null | undefined;
/** A message from the server ({ t, params } / { key, params }) or a plain string, in the UI language. */
export function msgText(m: MsgLike): string {
  if (m === null || m === undefined) return '';
  if (typeof m === 'string') return tIfKnown(m);
  if (typeof m.t === 'string') return t(m.t, m.params);
  if (typeof m.key === 'string') return t(m.key, m.params);
  return '';
}
/** Result of a matrix action as the server returns it (fields read by the UI). */
export interface ActionResult {
  msgs?: MsgLike[];
  outcomes?: string[];
  [k: string]: unknown;
}
/** Outcome sentences of an action result (msgs when the server sent them, else the French outcomes). */
export const outcomeTexts = (res: ActionResult | null | undefined): string[] => (Array.isArray(res?.msgs) ? res.msgs.map(msgText) : (res?.outcomes || []).map((o) => tIfKnown(o)));
/** Label of a dice pool / limit part. French: the label as computed; English: key, official skill name, attribute code. */
export function partLabel(p: PoolPart | null | undefined): string {
  if (!p) return '';
  if (getLang() === 'fr') return p.label;
  if (p.key) return t(p.key, p.params);
  if (p.skillId) return skillLabel(p.skillId);
  if (p.attr) return p.attr;
  return tIfKnown(p.label);
}
/** Name of a Matrix action in the UI language. */
export const actionName = (a: MatrixAction | null | undefined): string => (a ? t(a.fr) : '');
/** Name of an IC type ('killer') in the UI language. */
export const icName = (type: string | null | undefined): string => (type && IC_TYPES[type] ? t(IC_TYPES[type].fr) : String(type || 'IC'));
/** Name of a mark entry (generated names carry nameI18n). */
export const markName = (m: { name?: string; nameI18n?: MsgLike } | null | undefined): string => (m?.nameI18n ? msgText(m.nameI18n) : m?.name || '');
/** IC holding a link-lock (older saves only stored the French name). */
export const linkLockName = (ll: Partial<LinkLock> | null | undefined): string =>
  ll?.icType ? t('{ic} ({host})', { ic: { t: IC_TYPES[ll.icType]?.fr || 'IC' }, host: ll.hostName || '' }) : ll?.name || '';
/** Program name (matrix.programs, stored in either language) in the UI language; a name we do not know as typed. */
export function programLabel(name: string): string {
  const def = PROGRAM_BY_ID[programId(name) || ''];
  if (!def) return name;
  if (getLang() === 'fr') return def.id === 'agent' || String(name).trim().toLowerCase() !== def.en.toLowerCase() ? name : def.fr;
  const m = String(name).match(/\((\d+)\)\s*$|\s(\d+)\s*$/);
  return def.id === 'agent' && m ? `${def.en} (${m[1] || m[2]})` : def.en;
}
/** Author of a matrix log entry (agents and IC carry authorI18n). */
export const logAuthor = (e: LogEntry | null | undefined): string => (e?.authorI18n?.key ? t(e.authorI18n.key, e.authorI18n.params) : e?.author === 'MJ' ? t('GM') : e?.author || '');
/** Roll label of a matrix log entry. */
export const logRollLabel = (r: { label?: string; labelI18n?: { key?: string; params?: Record<string, unknown> } } | null | undefined): string =>
  r?.labelI18n?.key ? t(r.labelI18n.key, r.labelI18n.params) : tIfKnown(r?.label || '');
/** One-letter ASDF slot: A/C/T/F in French, A/S/D/F in English. */
export const asdfShort = (k: string): string => (getLang() === 'en' ? ASDF_SHORT_EN[k] : ASDF_SHORT[k]) || k;
/** Matrix attribute name (Attaque / Attack…). */
export const asdfLabel = (k: string | null | undefined): string => (k && ASDF_LABELS[k] ? t(ASDF_LABELS[k]) : String(k || ''));
/** Connection mode (RA / RV froide / RV chaude). */
export const modeLabel = (m: string | null | undefined): string => (m && MODE_LABELS[m] ? t(MODE_LABELS[m]) : String(m || ''));
/** Pending agent assist bonus: « +2 dés, limite +1 ». */
export const assistText = (pa: PendingAssistLike | null | undefined): string =>
  pa?.limitBonus ? tn(pa.dice, '+{n} die, limit +1', '+{n} dice, limit +1') : tn(pa?.dice || 0, '+{n} die', '+{n} dice');
/** An agent the actor owns (detectAgents): gear labels are rebuilt in the UI language. */
export const agentLabel = (o: OwnedAgent | null | undefined): string =>
  o?.source === 'gear' && o.gearRating ? t('{name} (rating {n})', { name: o.name, n: o.gearRating }) : o?.source === 'gear' ? o.label : programLabel(o?.label || '');
/** « 2 marques ». */
export const marksText = (n: number): string => tn(n, '{n} mark', '{n} marks');
export const ownsActor = (game: GameView | null | undefined, id: string) => isGM(game) || (game?.me?.characterIds || []).includes(id);

/** Send an action, swallowing the rejection (the net layer already shows an error toast). */
export const act = <R = any>(type: string, payload: object): Promise<R | null> => send<R>(type, payload).catch(() => null);

/** Stored persona, or a blank client-side one before the first connection. */
export function personaOf(game: GameView, actor: Actor): PersonaView {
  const p = game.matrix?.personas?.[actor.id];
  if (p) return p;
  return {
    actorId: actor.id, online: true, mode: 'on', asdf: identityAsdf(), loadedPrograms: [], marks: [], marksOnMe: [],
    overwatch: 0, matrixDamage: 0, noise: 0, hostId: null, penalties: {}, files: [], programSlots: null, agent: null, virtual: true,
  };
}

/**
 * Icons within 100 m the persona sees without a roll (table setting autoSpot), not running silent; null when the setting is
 * off. Players get them from the server (Persona.nearby); the GM computes them from the full state.
 */
export function nearbyOf(game: GameView, actor: Actor, persona: PersonaView): { offMap: boolean; icons: NearbyIconView[] } | null {
  if (!game.matrix?.settings?.autoSpot) return null;
  if (!isGM(game)) return { offMap: !!persona.nearbyOffMap, icons: persona.nearby || [] };
  const grid = game.matrix.gridDevices as Record<string, GridDevice> | undefined;
  const nb = nearbyIcons({ maps: game.maps, scene: game.scene, combat: game.combat, actors: game.actors as Record<string, Actor>, personas: game.matrix.personas, gridDevices: grid }, actor.id);
  const pans = game.matrix.pans || {};
  const icons = nb.icons.filter((i) => !i.silent).map((i): NearbyIconView => {
    if (i.kind === 'grid') return { kind: 'grid', id: i.id, name: i.name, distance: i.distance };
    const owner = game.actors?.[i.id] as Actor | undefined;
    const devices = owner ? panDevices(owner).map((d) => {
      const st = pans[i.id]?.[d.id];
      return { ...d, ...(st ? { state: { damage: st.damage || 0, monitor: matrixMonitor(d.deviceRating), bricked: !!st.bricked, formatted: !!st.formatted, offline: !!st.offline } } : {}) };
    }) : [];
    const master = owner ? panMaster(owner) : null;
    return { kind: 'persona', id: i.id, name: i.name, distance: i.distance, ...(master ? { masterName: master.name } : {}), devices };
  });
  return { offMap: !nb.onMap, icons };
}

/** Grid devices of the view (GM: all; players: the spotted ones). */
export const gridDevicesOf = (game: GameView): Array<GridDevice | GridDeviceView> => Object.values(game.matrix?.gridDevices || {});

/** Actors a user may pilot in the Matrix (own PCs with a device; GM: every actor with a device). */
export function matrixActors(game: GameView): Actor[] {
  const list = Object.values(game.actors || {}).filter((a): a is Actor => isFullActor(a) && !!a.matrix);
  const mine = isGM(game) ? list : list.filter((a) => (game.me.characterIds || []).includes(a.id));
  return mine.sort((a, b) => Number(isCyberdeck(b)) - Number(isCyberdeck(a)) || (a.type === b.type ? compare(a.name, b.name) : a.type === 'pc' ? -1 : 1));
}

export const marksDots = (n: number, max = MAX_MARKS) => (
  <span className="mx-dots" title={marksText(n)}>
    {Array.from({ length: max }, (_, i) => (
      <i key={i} className={i < n ? 'on' : ''}></i>
    ))}
  </span>
);

/** Overwatch meter 0-40 with thresholds and a loud warning near convergence (max: convergence score, 30 with Wanted by GOD). */
export function OsMeter({ value, hidden, knownAt, compact, max = OS_MAX }: { value: number | null | undefined; hidden?: boolean; knownAt?: number | null; compact?: boolean; max?: number }) {
  if (hidden && (value === null || value === undefined)) {
    return (
      <div className="mx-os mx-os-unknown">
        <div className="mx-os-head">
          <span>{t('Overwatch Score')}</span>
          <b className="mono">??</b>
        </div>
        <div className="mx-os-bar">
          <div className="mx-os-fog"></div>
        </div>
        <div className="small muted">{t('Unknown: use “Check Overwatch Score” or the Baby Monitor program.')}</div>
      </div>
    );
  }
  const v = Math.max(0, Math.min(OS_MAX, Number(value) || 0));
  const lvl = osLevel(v);
  const segs = [];
  for (let i = 0; i < OS_MAX; i++) {
    const zone = i >= max - 10 ? 'red' : i >= max - 20 ? 'amber' : i >= max - 30 ? 'cyan' : 'green';
    segs.push(<span key={i} className={`mx-os-seg z-${zone}${i < v ? ' on' : ''}`}></span>);
  }
  return (
    <div className={`mx-os lvl-${lvl.id}${compact ? ' compact' : ''}`}>
      <div className="mx-os-head">
        <span>
          {t('Overwatch Score')}
          {hidden ? (
            <>
              {' '}
              <span className="faint small">{knownAt ? t('(last checked {time})', { time: fmtTime(knownAt) }) : t('(last check)')}</span>
            </>
          ) : (
            ''
          )}
        </span>
        <b className="mono">
          {v}
          <small>/{max}</small>
        </b>
      </div>
      <div className="mx-os-bar">{segs}</div>
      {!compact && (
        <div className="mx-os-foot">
          <Badge color={lvl.color}>{t(lvl.label)}</Badge>
          <span className="faint small">{t('Convergence at {n}', { n: max })}</span>
        </div>
      )}
      {!compact && v >= max - 5 && <div className="mx-os-alarm">{t('CONVERGENCE IMMINENT — jack out or reboot your deck!')}</div>}
      {!compact && v >= max - 10 && v < max - 5 && <div className="mx-os-warn">{t('GOD is closing in: any illegal action may trigger convergence.')}</div>}
    </div>
  );
}

interface MatrixMonitorProps {
  value: number | null | undefined;
  deviceRating?: number;
  onSet?: ((n: number) => void) | null;
  label?: string;
  max?: number;
}
/** Matrix condition monitor as boxes. onSet(n) makes boxes clickable (GM). */
export function MatrixMonitor({ value, deviceRating, onSet, label, max }: MatrixMonitorProps) {
  const mon = max || matrixMonitor(deviceRating);
  const v = Math.min(mon, Number(value) || 0);
  return (
    <div className="mx-monitor">
      <div className="mx-monitor-head">
        <span>{label || t('Matrix Condition Monitor')}</span>
        <span className="mono">
          {v}/{mon}
        </span>
      </div>
      <div className="mx-boxes">
        {Array.from({ length: mon }, (_, i) => (
          <button
            type="button"
            key={i}
            className={'mx-box' + (i < v ? ' on' : '')}
            disabled={!onSet}
            title={onSet ? t('Set to {n}', { n: i + 1 === v ? i : i + 1 }) : ''}
            onClick={() => onSet?.(i + 1 === v ? i : i + 1)}
          ></button>
        ))}
      </div>
    </div>
  );
}

/** Human label of a log entry's dice outcome. */
function HitsBadge({ e }: { e: LogEntry }) {
  const r = e.roll;
  if (!r) return null;
  const mx = e.matrix || {};
  return (
    <span className={'mx-log-hits' + (mx.success === true ? ' ok' : mx.success === false ? ' ko' : '')}>
      {r.hits}
      {typeof mx.defenseHits === 'number' ? <small> {t('vs {n}', { n: mx.defenseHits })}</small> : null}
    </span>
  );
}

/** Recent matrix log entries (kind 'matrix'), optionally limited to one actor. */
export function MatrixLog({ game, actorId, limit = 14, title }: { game: GameView; actorId?: string; limit?: number; title?: string }) {
  const entries = (game.log || [])
    .filter((e) => e.kind === 'matrix' && (!actorId || !e.matrix?.actorId || e.matrix.actorId === actorId))
    .slice(-limit)
    .reverse();
  return (
    <div className="mx-log">
      <div className="mx-panel-title">{title || t('Matrix log')}</div>
      {entries.length === 0 && <div className="muted small">{t('Nothing yet.')}</div>}
      {entries.map((e) => (
        <div className={'mx-log-entry' + (e.gmOnly ? ' gm' : '') + (e.matrix?.event === 'convergence' ? ' conv' : '')} key={e.id}>
          <div className="mx-log-meta">
            <b>{logAuthor(e)}</b>
            {e.gmOnly ? <span className="ld-tag">{t('GM')}</span> : null}
            <span className="mono faint">{fmtTime(e.ts)}</span>
          </div>
          {e.roll && (
            <div className="mx-log-roll">
              <span className="mx-log-label">{logRollLabel(e.roll)}</span>
              <HitsBadge e={e} />
            </div>
          )}
          {e.roll && <DiceFaces roll={e.roll} small />}
          <div className="mx-log-text">{logText(e)}</div>
        </div>
      ))}
    </div>
  );
}

/** A target offered by targetOptions(). */
export interface TargetOption {
  id: string;
  label: string;
  kind: string;
  marks: number;
  linkKind?: string | null;
}

/** Targets available to a persona for an action: [{ group, items: [{ id, label, kind, marks }] }]. */
export function targetOptions(game: GameView, actor: Actor, persona: PersonaView, action: MatrixAction | null | undefined): Array<{ group: string; items: TargetOption[] }> {
  const allow = new Set(action?.targets || []);
  const gm = isGM(game);
  const hosts = hostsOf(game);
  const markOn = (key: string, hostId?: string) => {
    const own = (persona.marks || []).find((m) => m.targetId === key)?.count || 0;
    const viaHost = hostId ? (persona.marks || []).find((m) => m.targetId === `host:${hostId}`)?.count || 0 : 0;
    return Math.max(own, viaHost);
  };
  const groups: Array<{ group: string; items: TargetOption[] }> = [];
  if (allow.has('host')) {
    const items = hosts.filter((h) => gm || h.visible || h.inside || markOn(`host:${h.id}`)).map((h) => ({ id: `host:${h.id}`, label: h.name, kind: 'host', marks: markOn(`host:${h.id}`) }));
    if (items.length) groups.push({ group: t('Hosts'), items });
  }
  const cur = persona.hostId ? hosts.find((h) => h.id === persona.hostId) : null;
  if (allow.has('ic') && cur) {
    const items = (cur.ic || [])
      .filter((ic) => (gm ? ic.active : true))
      .map((ic) => ({
        id: `ic:${cur.id}:${ic.id}`,
        kind: 'ic',
        marks: markOn(`ic:${cur.id}:${ic.id}`, cur.id),
        label: `${icName(ic.type)}${ic.rating ? ` ${t('(rating {n})', { n: ic.rating })}` : ''}${ic.damage ? ` — ${ic.damage}/${matrixMonitor(ic.rating)}` : ''}`,
      }));
    if (items.length) groups.push({ group: t('IC — {host}', { host: cur.name }), items });
  }
  if (allow.has('file') && cur) {
    const items = (cur.files || []).map((f) => ({
      id: `file:${cur.id}:${f.id}`,
      kind: 'file',
      marks: markOn(`file:${cur.id}:${f.id}`, cur.id),
      label: `${f.name}${f.protected ? ` ${t('[protected]')}` : ''}${f.bomb ? ` ${t('[bomb {n}]', { n: f.bomb })}` : ''}`,
    }));
    if (items.length) groups.push({ group: t('Files — {host}', { host: cur.name }), items });
  }
  if (allow.has('device')) {
    for (const h of hosts) {
      if (!gm && !(h.devices || []).length) continue; // players get the devices revealed to them
      const items = (h.devices || []).map((d) => ({
        id: `device:${h.id}:${d.id}`,
        kind: 'device',
        marks: markOn(`device:${h.id}:${d.id}`, h.id),
        linkKind: d.link?.kind || null,
        label: `${d.link?.kind && DEVICE_LINK_KINDS[d.link.kind] ? `${DEVICE_LINK_KINDS[d.link.kind].icon} ` : ''}${d.name}${d.offline ? ` ${t('(offline)')}` : ''}`,
      }));
      if (items.length) groups.push({ group: t('Devices — {host}', { host: h.name }), items });
    }
  }
  if (allow.has('persona')) {
    const items = Object.values(game.actors || {})
      .filter((a) => a && a.id !== actor.id && !(a as Actor).retired && ((a as Actor).matrix || a.type === 'npc'))
      .sort((a, b) => (a.type === b.type ? compare(a.name, b.name) : a.type === 'pc' ? -1 : 1))
      .map((a) => ({ id: `persona:${a.id}`, kind: 'persona', marks: markOn(`persona:${a.id}`), label: `${a.name}${a.type === 'npc' ? ` ${t('(NPC)')}` : ''}` }));
    if (items.length) groups.push({ group: t('Personas'), items });
  }
  if (allow.has('pan')) {
    // Devices of the PANs the decker spotted with Matrix Perception, and those within 100 m (table setting autoSpot).
    const seen = new Set<string>();
    const panGroup = (ownerId: string, name: string, devices: Array<{ id: string; state?: { bricked?: boolean } } & Parameters<typeof itemLabel>[0]>) => {
      const items = devices.filter((d) => !seen.has(`${ownerId}:${d.id}`)).map((d) => {
        seen.add(`${ownerId}:${d.id}`);
        return { id: `pan:${ownerId}:${d.id}`, kind: 'pan', marks: markOn(`pan:${ownerId}:${d.id}`), label: `${itemLabel(d)}${d.state?.bricked ? ` ${t('(bricked)')}` : ''}` };
      });
      if (items.length) groups.push({ group: t('PAN — {name}', { name }), items });
    };
    for (const [ownerId, scan] of Object.entries(persona.scans || {})) if (game.actors?.[ownerId]) panGroup(ownerId, scan.name, scan.devices || []);
    for (const i of nearbyOf(game, actor, persona)?.icons || []) if (i.kind === 'persona') panGroup(i.id, i.name, i.devices || []);
  }
  if (allow.has('grid')) {
    const items = gridDevicesOf(game).map((d) => ({
      id: `grid:${d.id}`,
      kind: 'grid',
      marks: markOn(`grid:${d.id}`),
      linkKind: d.link?.kind || null,
      label: `${d.link?.kind && DEVICE_LINK_KINDS[d.link.kind] ? `${DEVICE_LINK_KINDS[d.link.kind].icon} ` : '📡 '}${d.name}${d.offline ? ` ${t('(offline)')}` : ''}${d.bricked ? ` ${t('(bricked)')}` : ''}`,
    }));
    if (items.length) groups.push({ group: t('Devices — grid'), items });
  }
  if (allow.has('markOnMe')) {
    const items = (persona.marksOnMe || [])
      .filter((m) => m.count > 0)
      .map((m: MatrixMarkOnMe) => ({ id: `mark:${m.sourceId}`, kind: 'markOnMe', marks: 0, label: `${markName(m)} (${marksText(m.count)})` }));
    if (items.length) groups.push({ group: t('Marks on me'), items });
  }
  if (allow.has('manual')) groups.push({ group: t('Other'), items: [{ id: 'manual', kind: 'manual', marks: 0, label: t('Other target…') }] });
  return groups;
}

/**
 * State of the map object a host device is linked to: 'open'|'closed'|'locked' (door), 'on'|'off' (light, cameras), or null.
 * Players receive it from the server (device.link.state); the GM computes it from the maps.
 */
export function deviceLinkState(game: GameView, device: { link?: { kind: string; mapId?: string; targetId?: string; state?: string } | null } | null | undefined): string | null {
  const l = device?.link;
  if (!l) return null;
  if (l.state !== undefined) return l.state;
  const map = l.mapId ? game.maps?.[l.mapId] : undefined;
  if (!map) return null;
  if (l.kind === 'door') {
    const d = (map.doors || []).find((x) => x.id === l.targetId) || (map.walls || []).find((x) => x.id === l.targetId)?.door;
    return d ? d.state : null;
  }
  if (l.kind === 'light') {
    const li = (map.lights || []).find((x) => x.id === l.targetId);
    return li ? (li.on ? 'on' : 'off') : null;
  }
  const r = (map.regions || []).find((x) => x.id === l.targetId);
  return r ? r.cams || 'on' : null;
}
const LINK_STATE_LABELS: Record<string, string> = { open: tk('open'), closed: tk('closed'), locked: tk('locked'), on: tk('on'), off: tk('off') };
/** « 🚪 verrouillée » — the link's icon and current state. */
export function linkStateText(kind: string, state: string | null | undefined): string {
  const icon = DEVICE_LINK_KINDS[kind]?.icon || '';
  if (kind === 'camera' && state === 'on') return `${icon} ${t('filming')}`;
  return state && LINK_STATE_LABELS[state] ? `${icon} ${t(LINK_STATE_LABELS[state])}` : icon;
}

/** Marks required by an action (Control Device: chosen 1-3). */
export function marksRequired(action: MatrixAction | null | undefined, opts: { controlMarks?: number } = {}): number {
  if (!action) return 0;
  if (action.id === 'controlDevice') return Math.max(1, Math.min(3, Number(opts.controlMarks) || 1));
  if (action.marksOnOwner) return 0;
  return action.marks || 0;
}

export const actionById = (id: string): MatrixAction | null => ACTION_BY_ID[id] || null;

/** Open the Matrix tab on an actor's cockpit (closes the sheet modal). Used by the sheet's Matrice tab. */
export function openMatrix(actorId: string) {
  setUI({ mainTab: 'matrix', sheetActorId: null, matrixFocus: { actorId, nonce: Date.now() } });
}

/** Entry of the programs catalog (fields read here). */
interface ProgramCatalogEntry {
  name: string;
  nameFr?: string;
  source?: string;
  page?: number;
}
/** 📖 chip of a program stored by name: its entry in the programs catalog (official English name, French name or alias). */
export function ProgramRef({ name }: { name: string }) {
  const progs = useCatalog<ProgramCatalogEntry>('programs');
  if (!Array.isArray(progs) || !progs.length) return null;
  const def = PROGRAM_BY_ID[programId(name) || ''];
  const keys = new Set([name, def?.en, def?.fr].filter(Boolean).map((x) => String(x).trim().toLowerCase()));
  const e = progs.find((x) => keys.has(String(x.name).toLowerCase()) || keys.has(String(x.nameFr || '').toLowerCase()));
  return e ? (
    <>
      {' '}
      <BookRef source={e.source} page={e.page} />
    </>
  ) : null;
}

/** Keep the combat tracker's initiative type in sync with the connection (silently; combat module action). On = AR. */
export function syncCombatMode(game: GameView, actorId: string, mode: string) {
  const c = game.combat;
  if (!c?.active) return;
  const e = (c.entries || []).find((x) => x.actorId === actorId);
  const m = mode === 'on' ? 'ar' : mode;
  if (e && e.mode !== m) send('combat/setMode', { entryId: e.id, mode: m }, { silent: true }).catch(() => {});
}

/** Tooltips of the connection ladder. */
const STEP_TITLES: Record<string, string> = {
  off: tk('Wireless off: nothing on the Matrix, no wireless bonuses.'),
  on: tk('Online: your PAN is visible, legal Matrix actions only, no wireless bonuses.'),
  ar: tk('Physical initiative, wireless bonuses, no biofeedback'),
  cold: tk('Stun biofeedback'),
  hot: tk('+2 dice on Matrix actions, Physical biofeedback'),
};

/** Where the persona stands on the ladder (as stored: an NPC decker the GM pilots included). */
export const ladderStep = (persona: PersonaView): 'off' | MatrixMode => (!persona.online || persona.pan === 'offline' ? 'off' : persona.mode || 'on');

/**
 * Connection ladder Off → On → AR → Cold VR → Hot VR (house rule; VR needs a deck or a sim module, SR5 p. 438-439), and
 * running silent (SR5 p. 235: −2 dice on Matrix actions, a hacker must spot you first). compact: the sheet's header chip.
 */
export function LadderSwitch({ game, actor, persona, disabled, compact, onJackOut }: { game: GameView; actor: Actor; persona: PersonaView; disabled?: boolean; compact?: boolean; onJackOut?: () => void }) {
  const cur = ladderStep(persona);
  const allowed = allowedModes(actor);
  const steps: Array<'off' | MatrixMode> = ['off', ...MODES.filter((m) => allowed.includes(m) || cur === m)];
  const silent = panMode(actor, persona) === 'silent';
  const choose = async (step: 'off' | MatrixMode) => {
    if (step === cur) return;
    if (step === 'off') {
      if (persona.linkLocked && onJackOut) return onJackOut();
      const r = await act('matrix/disconnect', { actorId: actor.id });
      if (r) syncCombatMode(game, actor.id, 'physical');
      return;
    }
    const r = await act('matrix/connect', { actorId: actor.id, mode: step });
    if (r) syncCombatMode(game, actor.id, step);
  };
  return (
    <div className={'mx-modes mx-ladder' + (compact ? ' compact' : '')} role="radiogroup" aria-label={t('Connection mode')}>
      {steps.map((s) => {
        const ini = compact || s === 'off' || s === 'on' ? null : matrixInitiative(actor, persona, s);
        return (
          <button key={s} type="button" role="radio" aria-checked={cur === s} className={'mx-mode mx-mode-' + s + (cur === s ? ' on' : '')}
            disabled={disabled || (persona.bricked && s !== 'off')} title={t(STEP_TITLES[s])} onClick={() => choose(s)}>
            <span>{s === 'off' ? t('Offline') : modeLabel(s)}</span>
            {ini && <small className="mono">{ini.text}</small>}
          </button>
        );
      })}
      {actor.type !== 'npc' && (
        <button type="button" aria-pressed={silent} className={'mx-mode mx-silent' + (silent ? ' on' : '')} disabled={disabled || cur === 'off'}
          title={t('−2 dice on your Matrix actions; a hacker must spot you first (Matrix Perception v. Logic + Sleaze) (SR5 p. 235).')}
          onClick={() => act('matrix/setPan', { actorId: actor.id, mode: silent ? 'online' : 'silent' })}>
          <span>🔇 {compact ? '' : t('Running silent')}</span>
        </button>
      )}
    </div>
  );
}
