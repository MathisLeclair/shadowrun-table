// Gear tab: the upgrades of an item (weapon accessories, armor mods, gear options) and the subsystems of an implant shown
// as indented rows under it. « ▾ » on a parent folds its rows, « Show upgrades » in the tab header folds them all. Both are
// remembered in this browser (localStorage 'sr.gear.subs'). Owners switch weapon accessories on / off here
// ('shop/setAccessory'); the rest is read-only (edited in edit mode, bought in the shop).
import { useState, type ReactNode } from 'react';
import { Toggle } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t, tn, itemName, localizeNote } from '../../lib/i18n.ts';
import { subEffect, mountLabel } from './sublists.tsx';
import { ItemRef } from '../books/BookRef.tsx';
import type { AnyItem } from './types.ts';
import './subrows.css';

const LS_KEY = 'sr.gear.subs';
interface Saved {
  hide?: boolean;
  closed?: string[];
}
function load(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function save(v: Saved): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(v));
  } catch {}
}

/** Fold state of the Gear tab: all upgrades shown or hidden, and the parents folded one by one. */
export interface SubsView {
  show: boolean;
  setShow: (v: boolean) => void;
  isOpen: (parentId: string) => boolean;
  toggle: (parentId: string) => void;
}
/** `parents`: ids of the items that have upgrades (unfolding one while all are hidden folds the others). */
export function useSubsView(parents: string[]): SubsView {
  const [st, setSt] = useState<Saved>(load);
  const set = (next: Saved) => {
    setSt(next);
    save(next);
  };
  const closed = new Set(st.closed || []);
  return {
    show: !st.hide,
    setShow: (v) => set({ hide: !v, closed: [] }),
    isOpen: (id) => !st.hide && !closed.has(id),
    toggle: (id) => {
      // Unfolding one parent while all are hidden: only this one opens, the others stay folded.
      if (st.hide) return set({ hide: false, closed: parents.filter((p) => p !== id) });
      closed.has(id) ? closed.delete(id) : closed.add(id);
      set({ ...st, closed: [...closed].slice(-500) });
    },
  };
}

/** « Show upgrades » switch of the tab header. */
export function SubsToggle({ sv }: { sv: SubsView }) {
  return <span className="subrows-switch small">
    <Toggle value={sv.show} onChange={sv.setShow} label={t('Show upgrades')} title={t('Show the upgrades and subsystems under their item')} />
  </span>;
}

/** « ▾ 3 » before a parent's name: folds its rows. Nothing when it has none. */
export function SubsCaret({ sv, id, count }: { sv: SubsView; id: string; count: number }) {
  if (!count) return null;
  const open = sv.isOpen(id);
  return <button type="button" className="subrows-caret" aria-expanded={open} onClick={() => sv.toggle(id)} title={open ? t('Hide its upgrades') : t('Show its upgrades')}>
    {open ? '▾' : '▸'}<span>{count}</span>
  </button>;
}

/** Indented block under a parent row, shown when it is unfolded. */
export function SubsBlock({ sv, id, children, label }: { sv: SubsView; id: string; children: ReactNode; label: string }) {
  if (!sv.isOpen(id)) return null;
  return <div className="subrows" role="group" aria-label={label}>{children}</div>;
}

interface SubRowProps {
  /** Nested list: 'accessories' | 'mods' | 'options' (subEffect, mount label). */
  sub: string;
  x: AnyItem;
  /** Owner / GM switch (weapon accessories): on / off. */
  onSwitch?: (on: boolean) => void;
}
/** One upgrade: mount, name, rating, effect, built-in, book reference, notes. */
export function SubRow({ sub, x, onSwitch }: SubRowProps) {
  const fx = subEffect(sub, x);
  const off = x.equipped === false;
  return <div className={'subrows-row' + (off ? ' off' : '') + (x.included ? ' incl' : '')}>
    {onSwitch ? <Toggle value={!off} onChange={onSwitch} title={t('Switch the accessory on / off')} /> : null}
    {sub === 'accessories' && x.mount ? <span className="subrows-mount">{mountLabel(x.mount)}</span> : null}
    <div className="grow">
      <span className="subrows-name">{itemName(x)}</span>
      {x.rating ? <span className="faint small">{' '}{t('rating {n}', { n: x.rating })}</span> : null}
      {fx ? <>{' '}<i className="subrows-fx">{fx}</i></> : null}
      {x.included ? <>{' '}<span className="badge">{t('built-in')}</span></> : null}
      {off ? <>{' '}<span className="badge">{t('off')}</span></> : null}
      {' '}
      <ItemRef item={x} />
      {x.notes ? <div className="faint small">{localizeNote(x.notes)}</div> : null}
    </div>
  </div>;
}

/** The accessories of a weapon as rows (owner / GM: on / off switch). */
export function AccessoryRows({ actorId, weaponId, items, canEdit }: { actorId: string; weaponId: string; items: AnyItem[]; canEdit: boolean }) {
  const sw = (x: AnyItem) => (on: boolean) => send('shop/setAccessory', { actorId, weaponId, subId: x.id, equipped: on }).catch(() => {});
  return <>{items.map((x) => <SubRow key={x.id} sub="accessories" x={x} onSwitch={canEdit ? sw(x) : undefined} />)}</>;
}

/** « 3 upgrades » for screen readers / titles. */
export const subsLabel = (n: number): string => tn(n, '{n} upgrade', '{n} upgrades');
