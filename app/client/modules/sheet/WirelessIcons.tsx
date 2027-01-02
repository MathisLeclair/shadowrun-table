// Sheet summary « Wireless icons »: what of a character shows on the Matrix — the commlink / deck (the persona) and every
// device with its wireless on (SR5 p. 233-235). The owner (or GM) switches devices one by one or all at once (SR5 p. 421).
// The owner and the GM also see each device's Matrix condition monitor (SR5 p. 228); the GM repairs it.
// Another player sees the icons only as their own characters do: a silent PAN once spotted (view.matrix.panStatus).
import { send } from '../../lib/net.ts';
import { Badge, Button, Toggle } from '../../lib/ui.tsx';
import { t, tk } from '../../lib/i18n.ts';
import { connectionOf, matrixMonitor, panMaster, panMode, wirelessDevices, wirelessSwitchAction, type PanDevice } from '/shared/matrix.ts';
import { isGM, itemLabel } from './common.tsx';
import { BookRef } from '../books/BookRef.tsx';
import type { Actor, HostDevice, PanVisibility } from '../../../shared/types.ts';
import type { SheetCtx } from './types.ts';
import './wireless.css';

const KIND_ICON: Record<PanDevice['kind'], string> = { cyberware: '🦾', weapon: '🔫', gear: '📟' };
const KIND_LABEL: Record<PanDevice['kind'], string> = { cyberware: tk('Cyberware'), weapon: tk('Smart weapon'), gear: tk('Electronics') };

/** How the PAN shows: the owner / GM from the persona, other players from what their characters spotted. */
function visibilityOf(s: SheetCtx): PanVisibility {
  const { actor, game, own } = s;
  if (!own) return game.matrix?.panStatus?.[actor.id] ?? 'online';
  const persona = game.matrix?.personas?.[actor.id] ?? null;
  if (connectionOf(actor, persona, true) === 'off') return 'offline';
  return panMode(actor, persona) === 'silent' ? 'silent' : 'online';
}

const STATUS: Record<PanVisibility, { color: string; label: string; hint: string }> = {
  online: { color: 'cyan', label: tk('Visible'), hint: tk('Spotted without a test within 100 m (SR5 p. 235).') },
  silent: { color: 'violet', label: tk('Running silent'), hint: tk('Hidden: found only with Matrix Perception, then an Opposed Test (SR5 p. 235).') },
  unspotted: { color: 'dim', label: tk('Running silent'), hint: tk('Your characters have not spotted this PAN in the Matrix.') },
  offline: { color: 'dim', label: tk('Offline'), hint: tk('Not on the Matrix: no icon.') },
};

const LIST_KIND = { augmentations: 'cyberware', weapons: 'weapon', gear: 'gear' } as const;
/**
 * Hacked devices the sheet does not list by itself: the server also reads the catalog (an imported Ares Predator V with no
 * accessories is smart). Taken from their Matrix state, when the item is still on the sheet.
 */
function catalogDevices(actor: Actor, known: PanDevice[], states: Record<string, HostDevice>): PanDevice[] {
  const out: PanDevice[] = [];
  for (const list of ['augmentations', 'weapons', 'gear'] as const) {
    for (const it of (actor[list] || []) as Array<{ id: string; name: string; nameFr?: string; nameEn?: string; wirelessOff?: boolean }>) {
      const st = states[it.id];
      if (!st || known.some((d) => d.list === list && d.id === it.id)) continue;
      out.push({ id: it.id, kind: LIST_KIND[list], list, name: it.name, nameFr: it.nameFr, nameEn: it.nameEn, deviceRating: st.rating, ...(it.wirelessOff ? { off: true } : {}) });
    }
  }
  return out;
}

/** Matrix condition monitor: 8 + half the Device Rating boxes (SR5 p. 228). */
function MatrixTrack({ rating, damage }: { rating: number; damage: number }) {
  const max = matrixMonitor(rating);
  const n = Math.min(max, damage);
  const label = t('Matrix condition monitor: {n}/{max}', { n, max });
  return <span className="sh-wl-track" role="img" title={label} aria-label={label}>
    {Array.from({ length: max }, (_, i) => <i key={i} className={i < n ? 'hit' : ''} />)}
    <span className="faint small mono">{n}/{max}</span>
  </span>;
}

export function WirelessIcons({ s }: { s: SheetCtx }) {
  const { actor, game, own } = s;
  const master = panMaster(actor);
  const states: Record<string, HostDevice> = (own && game.matrix?.pans?.[actor.id]) || {};
  const listed = wirelessDevices(actor);
  const devices = [...listed, ...catalogDevices(actor, listed, states)];
  if (!master && !devices.length) return null;
  const vis = visibilityOf(s);
  const st = STATUS[vis];
  const on = devices.filter((d) => !d.off);
  const off = devices.filter((d) => d.off);
  const persona = game.matrix?.personas?.[actor.id] ?? null;
  const cost = wirelessSwitchAction(actor, persona) === 'free' ? t('Free Action (direct neural interface)') : t('Simple Action (no direct neural interface)');
  const fail = () => {};
  const setOne = (d: PanDevice, v: boolean) => send('matrix/wireless', { actorId: actor.id, list: d.list, itemId: d.id, on: v }).catch(fail);
  const setAll = (v: boolean) => send('matrix/wirelessAll', { actorId: actor.id, on: v }).catch(fail);
  const repair = (d: PanDevice) => send('matrix/panReset', { actorId: actor.id, deviceId: d.id }).catch(fail);
  // Other players: icons only when their characters see this PAN.
  const shown = own ? devices : vis === 'online' || vis === 'silent' ? on : [];
  return <section className="sh-wl">
    <div className="sh-sec-head">
      <h4 className="section-title">{t('Wireless icons')}{' '}<BookRef source="SR5" page={233} /></h4>
      <div className="row wrap">
        <span title={t(st.hint)}><Badge color={st.color}>{vis === 'unspotted' ? t('Running silent: not spotted') : t(st.label)}</Badge></span>
        {own && <>
          <Button small variant="ghost" disabled={!on.length} title={t('Switch every device’s wireless off, the commlink / deck aside (SR5 p. 421): {cost}.', { cost })} onClick={() => setAll(false)}>
            {t('Devices off (keep commlink)')}
          </Button>
          <Button small variant="ghost" disabled={!off.length} title={t('Switch every device’s wireless back on: {cost}.', { cost })} onClick={() => setAll(true)}>
            {t('All back on')}
          </Button>
        </>}
      </div>
    </div>
    {vis === 'unspotted' && <div className="muted small">{t('Running silent: none of your characters has spotted this PAN in the Matrix.')}</div>}
    {vis === 'offline' && !own && <div className="muted small">{t('Offline: no icon on the Matrix.')}</div>}
    {(own || vis === 'online' || vis === 'silent') && <div className="sh-list">
      {master && <div className={'sh-list-row sh-wl-row' + (vis === 'offline' ? ' sh-wl-off' : '')}>
        <span className="sh-wl-icon">📶</span>
        <span className="grow">{master.name || t('Commlink')} {own && persona?.bricked && <Badge color="red">{t('bricked')}</Badge>}</span>
        {own && <MatrixTrack rating={master.deviceRating} damage={persona?.matrixDamage || 0} />}
        <span className="faint small">{t('Persona · PAN master · DR {n}', { n: master.deviceRating })}</span>
      </div>}
      {shown.map((d) => {
        const hit = states[d.id];
        const hurt = !!hit && (hit.damage > 0 || hit.bricked || hit.formatted || hit.offline);
        return <div key={d.kind + d.id} className={'sh-list-row sh-wl-row' + (d.off ? ' sh-wl-off' : '')}>
        <span className="sh-wl-icon" title={t(KIND_LABEL[d.kind])}>{KIND_ICON[d.kind]}</span>
        <span className="grow">
          {itemLabel(d)}{' '}
          {hit?.bricked && <Badge color="red">{t('bricked')}</Badge>}
          {hit && !hit.bricked && hit.formatted && <Badge color="amber">{t('formatted')}</Badge>}
          {hit && !hit.bricked && hit.offline && <Badge color="amber">{t('offline')}</Badge>}
        </span>
        {own && <MatrixTrack rating={d.deviceRating} damage={hit?.damage || 0} />}
        {hurt && isGM(game) && <Button small onClick={() => repair(d)} title={t('Clears damage, bricked, formatted, offline and control')}>{t('Repair')}</Button>}
        <span className="faint small">{d.off ? t('wireless off: not on the Matrix') : t('DR {n}', { n: d.deviceRating })}</span>
        {own && <Toggle value={!d.off} onChange={(v) => setOne(d, v)} title={t('Wireless on / off: {cost}', { cost })} />}
      </div>;
      })}
      {!shown.length && !master && <div className="muted small">{t('No wireless device.')}</div>}
    </div>}
    {own && <div className="faint small">{t('Switching wireless, one device or all of them: {cost} (SR5 p. 421). The GM sees each switch in the « Player » log.', { cost })}</div>}
  </section>;
}
