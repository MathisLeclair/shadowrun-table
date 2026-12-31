// « Build a weapon mount » of the garage: its size and options (one row of buttons each), then the weapon to put on it.
import { useMemo, useState } from 'react';
import { Button, SearchBox } from '../../lib/ui.tsx';
import { t, tn } from '../../lib/i18n.ts';
import { AvailBadge, nuyen } from './common.tsx';
import { fold } from './rules.ts';
import { MAX_BINS, MOUNTS, MOUNT_HOLDS, MOUNT_ROWS, mountFrom, mountOptionsOf, mountSizesOf, type MountFamily } from '/shared/mounts.ts';
import { MOUNT_SHORT, mountSays } from '/shared/garage.ts';
import type { MountSize, VehicleMount } from '../../../shared/types.ts';
import type { GunChoice } from './garage-plan.ts';
import type { PriceQuote } from './types.ts';

/** What the builder shows: chosen options and weapon (kept when it no longer fits, to come back to). */
export interface MountDraft {
  mount: VehicleMount;
  gun: string;
}
interface Props {
  family: MountFamily;
  drone: boolean;
  draft: MountDraft;
  onChange: (d: MountDraft) => void;
  guns: GunChoice[];
  gun: GunChoice | null;
  /** Price and availability of the mount with its options. */
  q: PriceQuote | null;
  need: string;
  /** Why it cannot be fitted. */
  why: string;
  max?: number;
  onAdd: () => void;
  /** A fitted mount is being changed: what is on it now ('' : nothing), and the way out. */
  change?: { weapon: string; onCancel: () => void };
}

export default function GarageMount({ family, drone, draft, onChange, guns, gun, q, need, why, max, onAdd, change }: Props) {
  const [query, setQuery] = useState('');
  const { mount } = draft;
  const chosen = new Map(mountOptionsOf(mount).map(({ row, option }) => [row.id, option.id]));
  const set = (size: MountSize, options: Map<string, string>, bins = mount.bins || 0) =>
    onChange({ ...draft, mount: mountFrom(size, [...options.values(), ...(bins ? [`bins${bins}`] : [])].join('.')) });
  const slots = (n: number) => (family === 'core' ? tn(n, '{n} mount', '{n} mounts') : drone ? tn(n, '{n} point', '{n} points') : tn(n, '{n} slot', '{n} slots'));
  const list = useMemo(() => {
    const f = fold(query);
    return f ? guns.filter((g) => fold(g.name).includes(f)) : guns;
  }, [guns, query]);
  const sizes = mountSizesOf(family);
  const cost = (q?.unitCost || 0) + (gun?.q?.unitCost || 0);

  return (
    <div className="garage-build">
      {change ? (
        <div className="spread row garage-changing">
          <h4>{t('Change this mount')}<small>{change.weapon || t('Empty mount')}</small></h4>
          <Button onClick={change.onCancel}>{t('Cancel')}</Button>
        </div>
      ) : <h4>{t('Build a weapon mount')}</h4>}
      <div className="garage-row" role="group" aria-label={t('mount::Size')}>
        <span>{t('mount::Size')}</span>
        <div className={'garage-seg' + (sizes.length > 3 ? ' many' : '')}>
          {sizes.map((s) => (
            <button key={s} type="button" aria-pressed={mount.size === s} title={t(MOUNT_HOLDS[s])} onClick={() => set(s, chosen)}>
              {t(MOUNT_SHORT[s])}<small>{slots(family === 'core' ? MOUNTS[s].units : MOUNTS[s].slots)}</small>
            </button>
          ))}
        </div>
      </div>
      {MOUNT_ROWS[family].map((row) => (
        <div className="garage-row" role="group" key={row.id} aria-label={t(row.label)}>
          <span>{t(row.label)}</span>
          <div className="garage-seg">
            {row.options.map((o) => {
              const off = drone && !!o.set.manual;
              return (
                <button key={o.id} type="button" disabled={off} aria-pressed={chosen.get(row.id) === o.id} onClick={() => set(mount.size, new Map(chosen).set(row.id, o.id))}>
                  {t(o.label)}<small>{off ? t('not on drones') : o.slots ? `+${o.slots}` : o.cost ? `+${nuyen(o.cost)}` : t('mount::included')}</small>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {family === 'r5' && (
        <div className="garage-row" role="group" aria-label={t('Ammo bins')}>
          <span>{t('Ammo bins')}</span>
          <Stepper value={mount.bins || 0} min={0} max={MAX_BINS} label={t('Ammo bins')} onChange={(n) => set(mount.size, chosen, n)} />
          <small className="garage-dim">{mount.bins ? t('+{n} rounds', { n: mount.bins * 250 }) : t('250 rounds and 1 slot each')}</small>
        </div>
      )}
      <p>
        {[...mountSays(mount).map((s) => t(s)), t('Holds: {what}.', { what: t(MOUNT_HOLDS[mount.size]).toLowerCase() })].join(' ')}
      </p>
      {guns.length > 8 && <SearchBox value={query} onChange={setQuery} placeholder={t('Search a weapon…')} />}
      <div className="garage-guns" role="group" aria-label={t('Weapon for this mount')}>
        <button type="button" aria-pressed={!gun} onClick={() => onChange({ ...draft, gun: '' })}>
          <span className="grow">{change?.weapon ? t('Keep {weapon}', { weapon: change.weapon }) : t('No weapon for now')}</span>
        </button>
        {list.map((g) => (
          <button key={g.id} type="button" aria-pressed={gun?.id === g.id} onClick={() => onChange({ ...draft, gun: g.id })}>
            <span className="grow">{g.name} <small>{g.own ? t('yours') : g.entry?.item?.source}</small></span>
            <span className="mono small">{g.damage} {t('AP')} {g.ap}</span>
            <span className="mono small garage-cost">{g.q ? nuyen(g.q.unitCost) : t('owned')}</span>
          </button>
        ))}
        {!list.length && <p className="garage-dim">{query ? t('Nothing matches your search.') : t('No weapon here fits this mount.')}</p>}
      </div>
      <div className="garage-build-foot">
        <div>
          <strong className="garage-price">{nuyen(cost)}</strong>
          <div className="row gap-s small">{need} {q && <AvailBadge avail={q.avail} value={q.availValue} legality={q.legality} max={max} />}</div>
        </div>
        <Button variant="primary" disabled={!!why} onClick={onAdd}>{change ? t('Change it') : t('Fit it')}</Button>
      </div>
      {why && <div className="garage-why">{why}</div>}
      {change && !why && <p className="garage-dim">{t('You pay the difference with the mount as it is. Nothing is given back for what comes off.')}</p>}
    </div>
  );
}

/** − n + */
export function Stepper({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange: (n: number) => void }) {
  return (
    <span className="garage-step" role="group" aria-label={label}>
      <button type="button" disabled={value <= min} aria-label={t('Less: {name}', { name: label })} onClick={() => onChange(value - 1)}>−</button>
      <span className="mono" aria-live="polite">{value}</span>
      <button type="button" disabled={value >= max} aria-label={t('More: {name}', { name: label })} onClick={() => onChange(value + 1)}>+</button>
    </span>
  );
}
