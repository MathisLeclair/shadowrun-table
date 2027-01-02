// Weapons on the sheet: loaded rounds « 12/15 » with the reload button (weapon/reload, rounds from the inventory), unload / load
// (weapon/unload, weapon/load: the clip out as a spare clip, back in filled with the ammunition picked), the reload chooser, fire modes and ready / stowed weapons. Rules: ./inventory.js (shared with the server, which stays the authority).
import { useState, type MouseEvent } from 'react';
import { Button, IconButton, NumberInput, Select, Toggle } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { attr } from '/shared/sr5.ts';
import { areaEffectOf, heldToxin, toxinOfGear, TOXINS, TOXIN_BY_ID } from '/shared/combat.ts';
import { t, tk, tn, getLang } from '../../lib/i18n.ts';
import { Overlay, itemLabel, itemTitle, modeLabel, containerLabel } from './common.tsx';
import {
  usesAmmo, isGrenade, ammoFits, clipFits, reloadPlan, isCarried, containerOf, fireOptions, AMMO_TYPE_LABELS, MODE_SHORT_FR, readyCount, ON_BODY,
  ammoKindOf, sameAmmoKind, magazines, hasRemovableClip, pickSpareClip, type AmmoInfo,
} from './inventory.ts';
import type { Actor, AmmoKind, Gear, HouseRules, Weapon } from '../../../shared/types.ts';
import type { SheetCtx } from './types.ts';
import { strikeOf, strikeWeapon } from '/shared/strikes.ts';

/** A fire option of inventory.js fireOptions(). */
export type FireOption = ReturnType<typeof fireOptions>[number];
/** Reply of 'weapon/reload'. */
interface ReloadReply {
  swap?: boolean;
  ammoLoaded: number;
  max: number;
  loaded: number;
  action: string;
  dropped?: number;
  /** Still not full: another action is needed (loose rounds, AGI per action). */
  more?: boolean;
}

const ACTION_LABELS: Record<string, string> = { simple: tk('Simple Action'), complex: tk('Complex Action') };
export const actionLabel = (a: string): string => t(ACTION_LABELS[a] || a);

/** Short label of a fire option in the UI language: « TR (3) », « TA complexe (10) »… */
const FIRE_SHORT: Record<string, string> = {
  SS: tk('Single shot'), SA: tk('Semi-automatic'), SB: tk('Semi-automatic burst'), BF: tk('Burst fire'), LB: tk('Long burst'),
  FA: tk('Full auto (Simple Action)'), FAC: tk('Full auto (Complex Action)'), SUP: tk('Suppressive fire'),
};
export function fireLabel(o: FireOption): string {
  const code = getLang() === 'fr' ? (MODE_SHORT_FR as Record<string, string>)[o.mode] : o.mode;
  return t('{code} — {name} ({n})', { code, name: t(FIRE_SHORT[o.id] || o.label), n: tn(o.rounds, '{n} round', '{n} rounds') });
}

/** Name of the loaded ammunition (« Balles ADPS »). */
export function ammoKindLabel(k: AmmoKind | null | undefined): string {
  if (!k) return '';
  return (getLang() === 'fr' ? k.nameFr : k.name) || k.name || k.nameFr || '';
}

/** Inventory items that can reload this weapon now: ammo boxes (carried or in a bag) — the server picks the same way. */
export function reloadSources(actor: Actor, w: Weapon): Gear[] {
  const reach = (g: Gear) => (isCarried(actor, g.location) ? 0 : containerOf(actor, g.location)?.kind === 'bag' ? 1 : 2);
  return (actor.gear || []).filter((g) => g && Number(g.qty ?? 1) > 0 && reach(g) < 2 && ammoFits(g, w)).sort((a, b) => reach(a) - reach(b) || Number(b.qty ?? 1) - Number(a.qty ?? 1));
}
const reachOf = (actor: Actor, g: Gear): number => (isCarried(actor, g.location) ? 0 : containerOf(actor, g.location)?.kind === 'bag' ? 1 : 2);
const spareClip = (actor: Actor, w: Weapon, kind: AmmoInfo['kind'] = 'clip'): Gear | undefined =>
  kind === 'clip'
    ? pickSpareClip((actor.gear || []) as unknown as Array<Record<string, unknown>>, w, (g) => reachOf(actor, g as unknown as Gear)) as unknown as Gear | undefined
    : (actor.gear || []).find((g) => g && Number(g.qty ?? 1) > 0 && reachOf(actor, g) < 2 && clipFits(g, w, kind));

/** Reload (one action) — or load a clip into an unloaded weapon (weapon/load): toast with the action type; errors are toasted by send(). */
async function doReload(actor: Actor, w: Weapon, sourceItemId?: string | null, free?: boolean): Promise<ReloadReply | null> {
  try {
    const r = await send<ReloadReply>(w.noClip ? 'weapon/load' : 'weapon/reload', { actorId: actor.id, weaponId: w.id, ...(sourceItemId ? { sourceItemId } : {}), ...(free ? { free: true } : {}) });
    toast(w.noClip
      ? t('Clip loaded: {loaded}/{max} — {action}', { loaded: r.ammoLoaded, max: r.max, action: actionLabel(r.action) })
      : r.swap
      ? t('Clip changed: {loaded}/{max} — {action}', { loaded: r.ammoLoaded, max: r.max, action: actionLabel(r.action) })
      : t('+{n} → {loaded}/{max} — {action}', { n: r.loaded, loaded: r.ammoLoaded, max: r.max, action: actionLabel(r.action) }), 'success');
    if (r.more) toast(t('Not full yet: another {action} to fill it', { action: actionLabel(r.action) }), 'warn');
    if (r.dropped) toast(tn(r.dropped, '{n} round of the old type lost (no box to put it in)', '{n} rounds of the old type lost (no box to put them in)'), 'warn');
    return r;
  } catch {
    return null;
  }
}

/** Reply of 'weapon/unload'. */
interface UnloadReply {
  noClip: boolean;
  returned: number;
  dropped: number;
  action: string;
}

/** Unload (Simple Action): the rounds go back to their box, a removable clip comes out as a spare clip. */
async function doUnload(actor: Actor, w: Weapon): Promise<void> {
  try {
    const r = await send<UnloadReply>('weapon/unload', { actorId: actor.id, weaponId: w.id });
    const rounds = tn(r.returned, '{n} round back in the box', '{n} rounds back in the box');
    toast(r.noClip ? t('Clip out ({rounds}) — {action}', { rounds, action: actionLabel(r.action) }) : t('Unloaded ({rounds}) — {action}', { rounds, action: actionLabel(r.action) }), 'success');
    if (r.dropped) toast(tn(r.dropped, '{n} round lost (no box to put it in)', '{n} rounds lost (no box to put them in)'), 'warn');
  } catch {}
}

/** Reply of 'weapon/switchMagazine'. */
interface SwitchReply {
  activeSlot: number;
  slots: number;
  ammoLoaded: number;
  max: number;
}

/** Switch to the next magazine (Additional Clip/Magazine: Beretta Northstar…), a Free Action. */
async function doSwitch(actor: Actor, w: Weapon): Promise<void> {
  try {
    const r = await send<SwitchReply>('weapon/switchMagazine', { actorId: actor.id, weaponId: w.id });
    toast(t('Magazine {slot}/{n}: {loaded}/{max} — {action}', { slot: r.activeSlot + 1, n: r.slots, loaded: r.ammoLoaded, max: r.max, action: t('Free Action') }), 'success');
  } catch {}
}

/** One line per magazine: « Magazine 1: 4/6 Regular Ammo (in use) ». */
function magazineLines(w: Weapon): string[] {
  const mags = magazines(w) || [];
  const active = Number(w.activeSlot) || 0;
  return mags.map((m, i) => t(i === active ? 'Magazine {slot}: {loaded}/{max} {ammo} (in use)' : 'Magazine {slot}: {loaded}/{max} {ammo}', { slot: i + 1, loaded: m.loaded, max: w.ammoMax ?? 0, ammo: ammoKindLabel(m.ammoKind) }));
}

/** Reload chooser: compatible ammunition in the inventory (with where it is), spare clip / speed loader, action type; GM « free » reload. */
export function ReloadDialog({ actor, w, gm, houseRules, onClose, className }: { actor: Actor; w: Weapon; gm: boolean; houseRules?: HouseRules | null; onClose: () => void; className?: string }) {
  const sources = reloadSources(actor, w);
  const clip = spareClip(actor, w, 'clip');
  const loader = w.ammoType === 'cy' ? spareClip(actor, w, 'loader') : null;
  const plan = reloadPlan(w, { agi: attr(actor, 'AGI'), clip: !!clip, loader: !!loader, houseRules });
  const where = (g: Gear) => (g.location && g.location !== ON_BODY ? containerLabel(actor, containerOf(actor, g.location)) : t('carried'));
  const go = async (id: string | null, free?: boolean) => {
    if (await doReload(actor, w, id, free)) onClose();
  };
  const mags = magazines(w);
  const loading = !!w.noClip;
  const per = Number.isFinite(plan.perAction) ? tn(plan.perAction, '{n} round per action', '{n} rounds per action') : t('full reload');
  // Loose rounds, one action's worth: how many actions fill the weapon from what is loaded now.
  const missing = Math.max(0, (Number(w.ammoMax) || 0) - (Number(w.ammoLoaded) || 0));
  const actions = !plan.swap && Number.isFinite(plan.perAction) ? Math.ceil(missing / plan.perAction) : 0;
  return <Overlay title={loading ? t('Load — {weapon}', { weapon: itemLabel(w) }) : t('Reload — {weapon}', { weapon: itemLabel(w) })} onClose={onClose} width={460} className={className}>
    <div className="col gap-s">
      <div className="row wrap gap-s">
        <span className="badge badge-cyan mono">{w.ammoLoaded ?? 0}/{w.ammoMax}</span>
        {w.ammoType && (AMMO_TYPE_LABELS as Record<string, string>)[w.ammoType] ? <span className="badge">{t((AMMO_TYPE_LABELS as Record<string, string>)[w.ammoType])}</span> : null}{w.ammoKind && !w.noClip ? <span className="muted small">{t('Loaded: {ammo}', { ammo: ammoKindLabel(w.ammoKind) })}</span> : null}
      </div>
      {mags ? <div className="muted small">{t('Reloads the magazine in use ({slot}/{n}); switch magazines first to reload the other one.', { slot: (Number(w.activeSlot) || 0) + 1, n: mags.length })}</div> : null}
      {loading
        ? <div className={clip ? 'muted small' : 'amber small'}>
          {clip
            ? t('No clip in the weapon: uses up one « {clip} », filled with the ammunition you pick — {action}.', { clip: itemLabel(clip), action: actionLabel('simple') })
            : t('No clip in the weapon and no spare clip for it within reach.')}
        </div>
        : <div className="muted small">
          {plan.swap
          ? t('Clip change ({clip}): {action}.', { clip: itemLabel(clip || loader), action: actionLabel(plan.action) })
          : t('Loose rounds: {action}, {per}.', { action: actionLabel(plan.action), per })}
          {actions > 1 ? <div className="amber small">{t('Not full after one action: {n} × {action} to fill it ({missing} rounds missing).', { n: actions, action: actionLabel(plan.action), missing })}</div> : null}
        </div>}
      {sources.length
        ? <div className="sh-list">
          {sources.map((g) => <div className="sh-list-row" key={g.id}>
            <div className="grow">
              <b title={itemTitle(g)}>{itemLabel(g)}</b>
              {' '}
              <span className="faint small">{where(g)}</span>
              {Number(w.ammoLoaded) > 0 && w.ammoKind && !sameAmmoKind(ammoKindOf(g), w.ammoKind)
                ? <div className="amber small">
                  {tn(Number(w.ammoLoaded), 'Other ammunition: the loaded round is taken out.', 'Other ammunition: the {n} loaded rounds are taken out.')}
                </div> : null}
            </div>
            <span className="mono">×{g.qty ?? 1}</span>
            <Button small variant="primary" disabled={loading && !clip} onClick={() => go(g.id)}>{loading ? t('Load') : t('Reload')}</Button>
          </div>)}
        </div>
        : <div className="amber small">{t('No compatible ammunition carried or in a bag.')}</div>}
      {gm && <div className="row">
        <Button small variant="ghost" onClick={() => go(null, true)} title={t('Fills the weapon without touching the inventory')}>
          {loading ? t('Load without clip or ammunition (GM)') : t('Reload without ammunition (GM)')}
        </Button>
      </div>}
    </div>
  </Overlay>;
}

/** « 12/15 » + reload button for weapons with a magazine, « ×2 » for grenades, the ammo text otherwise. */
export function AmmoCell({ s, w }: { s: SheetCtx; w: Weapon }) {
  const [open, setOpen] = useState(false);
  if (isGrenade(w)) return <span className={'mono' + (Number(w.qty ?? 1) <= 0 ? ' red' : '')} title={t('Units (throwing uses one)')}>×{w.qty ?? 1}</span>;
  if (!usesAmmo(w)) return <span className="muted">{w.ammo || '—'}</span>;
  const left = Number(w.ammoLoaded ?? w.ammoMax) || 0;
  const cap = Number(w.ammoMax) || 0;
  const reload = (e: MouseEvent) => {
    e.stopPropagation();
    const src = reloadSources(s.actor, w);
    // One click reloads only when nothing can be lost: the single source holds the loaded ammunition, or the weapon is empty.
    // Another ammunition while rounds are loaded (they would be swapped out): the chooser asks first.
    const swaps = src.length === 1 && left > 0 && w.ammoKind && !sameAmmoKind(ammoKindOf(src[0]), w.ammoKind);
    // No clip in it: always the chooser (pick the ammunition the clip is filled with).
    if (src.length === 1 && !s.gm && !swaps && !w.noClip) doReload(s.actor, w, src[0].id);
    else setOpen(true);
  };
  const unload = (e: MouseEvent) => {
    e.stopPropagation();
    doUnload(s.actor, w);
  };
  const canUnload = !w.noClip && (hasRemovableClip(w) || left > 0);
  const mags = magazines(w);
  const title = [t('Clip: {ammo}', { ammo: w.ammo }), ...(mags ? magazineLines(w) : [w.ammoKind ? t('Loaded: {ammo}', { ammo: ammoKindLabel(w.ammoKind) }) : ''])].filter(Boolean).join('\n');
  const swap = (e: MouseEvent) => {
    e.stopPropagation();
    doSwitch(s.actor, w);
  };
  return <span className="sh-ammo">
    {w.noClip
      ? <span className="badge badge-red" title={t('Unloaded: no clip in the weapon. Load one (↻) to fire.')}>{t('no clip')}</span>
      : <span className={'mono' + (left === 0 ? ' red' : left <= cap / 4 ? ' amber' : '')} title={title}>{left}/{cap}</span>}
    {mags ? <span className="badge mono" title={title}>{t('M{slot}/{n}', { slot: (Number(w.activeSlot) || 0) + 1, n: mags.length })}</span> : null}
    {s.own && mags ? <IconButton icon="⇄" title={t('Switch magazine (Free Action)')} onClick={swap} /> : null}
    {s.own && canUnload ? <IconButton icon="⏏" title={hasRemovableClip(w) ? t('Unload: clip out, rounds back in their box (Simple Action)') : t('Unload: rounds back in their box (Simple Action)')} onClick={unload} /> : null}
    {s.own && <IconButton icon="↻" title={w.noClip ? t('Load a clip (Simple Action)') : t('Reload')} disabled={left >= cap && !s.gm && !w.noClip} onClick={reload} />}{open && <ReloadDialog actor={s.actor} w={w} gm={s.gm} houseRules={s.game.houseRules} onClose={() => setOpen(false)} />}
  </span>;
}

/** Doses of a toxin the actor can load: toxin gear carried or in a bag (same rule as the server's weapon/loadGas). */
function gasDoses(actor: Actor, toxinId: string): number {
  return (actor.gear || []).filter((g) => toxinOfGear(g) === toxinId && (isCarried(actor, g.location) || containerOf(actor, g.location)?.kind === 'bag'))
    .reduce((n, g) => n + Math.max(0, Math.round(Number(g.qty ?? 1) || 0)), 0);
}

/** Gas grenade: the gas it holds (badge); its owner loads another one (doses from the inventory, the GM for free). */
export function GasBadge({ s, w }: { s: SheetCtx; w: Weapon }) {
  const [open, setOpen] = useState(false);
  if (areaEffectOf(w) !== 'gas' || !isGrenade(w)) return null;
  const toxin = TOXIN_BY_ID[heldToxin(w) || 'cs'];
  const label = t('gas: {toxin}', { toxin: t(toxin.name) });
  const title = t('Power {n} · SR5 p. {page}', { n: toxin.power, page: toxin.page });
  return <>
    {s.own
      ? <button type="button" className="badge badge-cyan sh-gas" title={`${title}
${t('Load another gas')}`} onClick={() => setOpen(true)}>{label}</button>
      : <span className="badge badge-cyan" title={title}>{label}</span>}
    {open && <GasDialog actor={s.actor} w={w} gm={s.gm} onClose={() => setOpen(false)} />}
  </>;
}

/** Load a gas into some or all grenades of the stack (weapon/loadGas). */
function GasDialog({ actor, w, gm, onClose }: { actor: Actor; w: Weapon; gm: boolean; onClose: () => void }) {
  const current = heldToxin(w) || 'cs';
  const stack = Math.max(1, Math.round(Number(w.qty ?? 1) || 1));
  const choices = TOXINS.filter((x) => x.id !== current && !x.vector.includes('injection'));
  const [toxinId, setToxinId] = useState(choices[0]?.id || '');
  const [count, setCount] = useState(stack);
  const doses = toxinId ? gasDoses(actor, toxinId) : 0;
  const enough = gm || doses >= count;
  const go = async () => {
    try {
      await send('weapon/loadGas', { actorId: actor.id, weaponId: w.id, toxinId, count });
      toast(t('{n} × {weapon}: {toxin} loaded', { n: count, weapon: itemLabel(w), toxin: t(TOXIN_BY_ID[toxinId].name) }), 'success');
      onClose();
    } catch {
      /* the server's error is shown */
    }
  };
  return <Overlay title={t('Load gas — {weapon}', { weapon: itemLabel(w) })} onClose={onClose} width={440}>
    <div className="col gap-s">
      <div className="muted small">{t('Holds: {toxin}. The chemical is bought apart: one dose per grenade, the gas it held is lost.', { toxin: t(TOXIN_BY_ID[current].name) })}</div>
      <div className="row wrap gap-s">
        <span className="field-label">{t('Gas')}</span>
        <Select value={toxinId} onChange={setToxinId} options={choices.map((x) => ({
          value: x.id, label: `${t(x.name)} · ${t('power {n}', { n: x.power })}${gm ? '' : ` · ${tn(gasDoses(actor, x.id), '{n} dose', '{n} doses')}`}`,
        }))} />
      </div>
      {stack > 1 && <div className="row wrap gap-s">
        <span className="field-label">{t('Grenades')}</span>
        <NumberInput value={count} onChange={(v) => setCount(Math.max(1, Math.min(stack, v)))} min={1} max={stack} small />
        <span className="faint small">/ {stack}</span>
      </div>}
      {!enough && <div className="amber small">{t('Not enough doses carried or in a bag ({have}/{n}): buy the toxin in the shop.', { have: doses, n: count })}</div>}
      <div className="row">
        <Button small variant="primary" disabled={!toxinId || !enough} onClick={go}>{gm ? t('Load (GM, no dose used)') : t('Load')}</Button>
      </div>
    </div>
  </Overlay>;
}

/** Ready / stowed switch (owner) or badge. Readying a weapon stored in a bag takes it out (server). */
export function ReadyToggle({ s, w }: { s: SheetCtx; w: Weapon }) {
  const ready = w.equipped !== false;
  if (!s.own) return <span className={'badge ' + (ready ? 'badge-cyan' : '')}>{ready ? t('ready') : t('stowed')}</span>;
  const set = async (v: boolean) => {
    try {
      await send('actor/updateItem', { actorId: s.actor.id, list: 'weapons', itemId: w.id, patch: { equipped: v } });
      if (v) {
        const c = readyCount({ ...s.actor, weapons: s.actor.weapons.map((x) => (x.id === w.id ? { ...x, equipped: true } : x)) });
        if (c.over) toast(t('Many ready weapons ({ranged} ranged, {melee} melee): usually 2 + 2 at most.', c), 'warn');
      }
    } catch {}
  };
  return <Toggle value={ready} onChange={set} title={ready ? t('Ready — click to stow it') : t('Stowed — click to ready it')} />;
}

/** Fire options of a weapon as Select options (value = option id). */
export const fireSelectOptions = (w: Weapon): Array<{ value: string; label: string }> => fireOptions(w).map((o) => ({ value: o.id, label: fireLabel(o) }));
export { modeLabel };

/** Icons of the strikes (rifle butt, pistol whip, pommel). */
const STRIKE_ICON = { butt: '🔨', whip: '🔨', pommel: '🔨' } as const;

/**
 * « 🔨 Rifle butt / Pistol whip / Pommel strike »: a melee attack with the carried weapon (shared/strikes.ts: Clubs, no
 * ammunition, no accessory dice). Nothing when the weapon allows none. `onAttack` opens the roll dialog for that weapon.
 */
export function StrikeButton({ w, onAttack, disabled, small = true }: { w: Weapon; onAttack: (sw: Weapon) => void; disabled?: boolean; small?: boolean }) {
  const def = strikeOf(w);
  const sw = def ? strikeWeapon(w) : null;
  if (!def || !sw) return null;
  const title = [
    t('Melee attack with the weapon: Clubs, Accuracy {acc}, DV {dv}, AP {ap}, no ammunition.', { acc: String(sw.accuracy ?? '—'), dv: def.damage, ap: def.ap }),
    def.house ? t('House rule: Run & Gun p. 22 gives no stats for a pommel strike.') : t('Improvised weapon, Run & Gun p. 22.'),
  ].join('\n');
  return (
    <Button small={small} variant="ghost" className="sh-strike" disabled={disabled} onClick={() => onAttack(sw)} title={title}>
      {STRIKE_ICON[def.id]} {t(def.name)}
    </Button>
  );
}
