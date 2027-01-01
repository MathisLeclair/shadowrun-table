// Sheet tab « Combat »: initiative, defense/soak, weapons (ready / stowed, loaded rounds, reload) with attack rolls.
import { useState } from 'react';
import { Button } from '../../lib/ui.tsx';
import { SKILL_BY_ID, attr, skillPool, parseDamage, armorWorn, armorDisplay } from '/shared/sr5.ts';
import { attackerFor, weaponLimb } from '/shared/cyberlimbs.ts';
import { t, tn, tk, attrShort, skillLabel, localizeNote } from '../../lib/i18n.ts';
import { accuracyLimit, signed, itemLabel, itemTitle, categoryLabel, modeLabel, damageLabel } from './common.tsx';
import { RollStat } from './tab-summary.tsx';
import { ListEditor } from './editors.tsx';
import { SubChips, weaponWithMods } from './sublists.tsx';
import { rollContext, smartgunModifiers, smartlinkLevel } from '/shared/modifiers.ts';
import { weaponRc, deployableOf } from '/shared/recoil.ts';
import { LimitStat } from './tab-summary.tsx';
import { sourcesTitle, sourceName, effectText, poolModsOf, accuracyOf, wirelessBonusesOn } from './modifiers-ui.tsx';
import { ruleRef } from '/shared/bookrefs.ts';
import { AmmoCell, GasBadge, ReadyToggle, StrikeButton } from './weapon-ui.tsx';
import { AccessoriesButton } from './accessories-ui.tsx';
import { readyCount, isUnarmed, isGrenade, usesAmmo, fireOptions } from './inventory.ts';
import { COMBAT_ACTIONS, unlockedActions, isUnlocked, AFFLICTIONS, stillActive, afflictionDice, fullDefenseChoices, fullDefenseLabel, type AfflictionDef } from '/shared/combat.ts';
import { send } from '../../lib/net.ts';
import type { ReactNode } from 'react';
import type { Actor, Affliction, Weapon } from '../../../shared/types.ts';
import type { SheetCtx } from './types.ts';
import { ItemRef, SkillRef, RuleRef, BookRef } from '../books/BookRef.tsx';
import { naturalAttackRule } from '/shared/magic.ts';
import { EffectsBlock } from './effects.tsx';

type CombatAction = (typeof COMBAT_ACTIONS)[number];

/** "(STR+5)P" → "11P" for this actor; other damage codes unchanged. */
export function damageText(actor: Actor, dmg: string | null | undefined): string {
  const raw = String(dmg ?? '');
  if (!/STR/i.test(raw)) return raw || '—';
  const p = parseDamage(raw, actor);
  const rest = raw.replace(/\(?\s*STR\s*([+-]\s*\d+)?\s*\)?\s*[PS]?/i, '');
  return `${p.value}${p.type}${rest}`;
}

/** Toxin effects in progress (actor.afflictions, shared/combat.js AFFLICTIONS) — the GM can end one early. */
/** Active afflictions (stunned, blinded…) as badges; the GM can end one. Also on the phone « My turn » screen. */
export function Afflictions({ s }: { s: Pick<SheetCtx, 'actor' | 'game' | 'gm'> }) {
  const now = Date.now();
  const list = (s.actor.afflictions || []).filter((a) => a && (AFFLICTIONS as Record<string, unknown>)[a.kind] && stillActive(a.until, s.game.combat, now));
  if (!list.length) return null;
  // What the effect does: its dice (shared/combat.ts afflictionDice: toxins, Dirty Trick, the called shots of Run & Gun p. 111-115),
  // else its rule summary.
  const effect = (a: Affliction, def: AfflictionDef): string => {
    if (a.full) return t('no physical action');
    if (a.kind === 'weakSide') return t('{n} on melee defense', { n: a.value ?? -1 });
    const d = afflictionDice(a)[0];
    if (d?.type === 'skillAttribute') return t('Agility {n}', { n: d.value });
    if (d?.type === 'weaponPool') return t('{n} dice with that weapon', { n: d.value });
    if (d?.condition) return t('{n} on hearing tests', { n: d.value });
    if (d?.type === 'actionTests') return t('{n} dice on actions', { n: d.value });
    if (d) return t('{n} dice on all tests', { n: d.value });
    if (def.woundFactor) return t('wound modifiers ×{n}', { n: def.woundFactor });
    if (def.note) return t(def.note);
    return t('no actions');
  };
  return <div className="row wrap gap-s">
    <span className="field-label">{t('Active effects')}</span>
    {list.map((a) => {
      const def = (AFFLICTIONS as Record<string, AfflictionDef>)[a.kind];
      const both = def.paired && (a.count || 1) >= 2;
      return <span className="badge badge-magenta" key={a.id} title={`${a.source ? t(a.source) + ' — ' : ''}${def.note ? t(def.note) : effect(a, def)}`}>
        {both ? t('{name} (both sides)', { name: t(def.name) }) : t(def.name)} · {effect(a, def)}
        {s.gm && <>
          {' '}
          <button className="link" onClick={() => send('attack/removeAffliction', { actorId: s.actor.id, afflictionId: a.id }).catch(() => {})} title={t('End this effect')}>
            ✕
          </button>
        </>}
      </span>;
    })}
  </div>;
}

/** Weapons shown by default: the ready ones (« Mains nues » always). */
/** Tooltip of the smartgun badge: what the smartgun gives, and why its wireless dice are off. */
function smartgunTitle(linked: boolean, dice: number, wireless: boolean, weaponOff: boolean): string {
  if (!linked) return t('Smartgun: needs a smartlink (implanted, or glasses / contacts with the Smartlink enhancement).');
  const lines = [t('Smartgun: Accuracy +2 with the smartlink.')];
  if (weaponOff) lines.push(t('Wireless off on the weapon: no smartgun dice.'));
  else if (!wireless) lines.push(t('Wireless smartgun +{n} dice: off (the PAN must be in AR or VR).', { n: dice }));
  else lines.push(t('Wireless smartgun: +{n} dice.', { n: dice }));
  return lines.join('\n');
}

export const isReady = (w: Weapon): boolean => w.equipped !== false || isUnarmed(w);

export function CombatTab({ s }: { s: SheetCtx }) {
  const { actor, d, dm, edit } = s;
  const worn = armorWorn(actor);
  const [showAll, setShowAll] = useState(false);
  const all = actor.weapons || [];
  const weapons = showAll ? all : all.filter(isReady);
  const stowed = all.length - all.filter(isReady).length;
  const ready = readyCount(actor);
  const smartlink = smartlinkLevel(s.mods); // 2 implanted, 1 worn (glasses…), 0 none
  const wireless = wirelessBonusesOn(actor, s.game, s.gm);
  // Attack: the server computes the limit (Accuracy + accessories + Accuracy modifiers), adds the accessories' dice and uses the rounds
  // of the fire mode chosen in the roll dialog (weaponId).
  const attack = (w: Weapon) => s.roll({ skillId: w.skill || 'exotic_weapon', weaponId: w.id, label: `Attack — ${w.name}` }); // i18n-ignore: stored label, shown with rollLabel()
  const arts = actor.martialArts || [];
  // Full Defense: Willpower, or what a Run & Gun quality uses instead (Agile Defender AGI, Too Pretty to Hit CHA…), the best one.
  const full = fullDefenseChoices(actor)[0];
  const fullSub = full.def.attr ? attrShort(full.def.attr) : skillLabel(full.def.skill || '');
  return <div className="sh-combat">
    <div className="sh-derived">
      <RollStat label={t('Initiative')} value={d.initiative.text} accent="cyan" book={ruleRef('initiative')} title={sourcesTitle(dm.sources.initiative)} />
      <RollStat label={t('Defense')} value={dm.defense} sub={`${attrShort('REA')} + ${attrShort('INT')}`} accent="amber" book={ruleRef('defense')} title={sourcesTitle(dm.sources.defense)} onClick={() => s.roll({ attr: 'REA', attr2: 'INT', label: tk('Defense'), test: 'defense' })} />
      <RollStat label={t('Full defense')} value={dm.defense + full.value} book={ruleRef('defense')} sub={`+ ${fullSub}`} title={full.def.id === 'full' ? undefined : t('{quality}: {attr} instead of Willpower', { quality: t(full.def.name), attr: fullSub })} onClick={() => s.roll({ attr: 'REA', attr2: 'INT', label: tk('Full defense'), test: 'defense', bonus: [{ label: fullDefenseLabel(full.def), value: full.value }] /* label the server recognizes (playerBonus), shown translated */ })} />
      <RollStat label={t('Soak')} value={dm.soak} sub={t('{attr} + armor', { attr: attrShort('BOD') })} accent="amber" book={ruleRef('soak')} title={sourcesTitle([...(dm.sources.armor || []), ...(dm.sources.soak || [])])} onClick={() => s.roll({ attr: 'BOD', label: tk('Soak'), applyWounds: false, limit: null, test: 'soak' })} />
      <RollStat label={t('Armor')} value={dm.armor} book={ruleRef('armor')} title={sourcesTitle(dm.sources.armor)} />
      <LimitStat s={s} name="physical" label={t('Physical Limit')} />
      <RollStat label={t('Wounds')} value={dm.woundModifier || 0} accent={dm.woundModifier ? 'magenta' : null} book={ruleRef('woundModifiers')} />
    </div>
    <div className="muted small">
      {t('Soak: the weapon\'s AP modifies armor (add it as a modifier). Every attack roll uses the weapon\'s Accuracy as its limit.')}
    </div>
    <Afflictions s={s} />
    <EffectsBlock game={s.game} actor={actor} gm={s.gm} own={s.own} />
    <div className="sh-sec-head">
      <h4 className="section-title">{t('Weapons')}</h4>
      {!edit && stowed > 0 && <Button small variant="ghost" onClick={() => setShowAll(!showAll)}>
        {showAll ? t('Ready weapons only') : tn(stowed, 'Show all ({n} stowed)', 'pl::Show all ({n} stowed)')}
      </Button>}
    </div>
    {!edit && ready.over && <div className="amber small">{t('Many ready weapons ({ranged} ranged, {melee} melee): usually 2 + 2 at most.', ready)}</div>}
    {edit
      ? <ListEditor actor={actor} list="weapons" />
      : weapons.length
        ? <div className="sh-table-wrap">
          <table className="sr sh-weapons">
            <thead>
              <tr>
                <th title={t('Ready / stowed')} />
                <th>{t('Weapon')}</th>
                <th className="right">{t('Pool')}</th>
                <th className="right">{t('Acc.')}</th>
                <th>{t('DV')}</th>
                <th className="right">{t('AP')}</th>
                <th>{t('Mode')}</th>
                <th className="right">{t('RC')}</th>
                <th>{t('Ammo')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {weapons.map((w) => {
                const def = SKILL_BY_ID[w.skill];
                const sk = (actor.skills || []).find((x) => x.id === w.skill);
                // An implant weapon in a cyberlimb: the limb's Agility / Strength (SR5 p. 456, shared/cyberlimbs.ts).
                const wielder = attackerFor(actor, w);
                const limb = wielder !== actor ? weaponLimb(actor, w) : null;
                const pool = skillPool(wielder, w.skill || 'exotic_weapon');
                const wm = weaponWithMods(actor, w, accuracyLimit);
                // Unconditional modifiers of the actor (skill / group / category dice, Accuracy qualities) — situational ones in the roll dialog.
                const rctx = rollContext(actor, { skillId: w.skill || 'exotic_weapon', weaponId: w.id });
                // + the smartgun bonuses of this weapon (Accuracy +2, wireless dice: on while the PAN is in AR / VR).
                const smart = smartgunModifiers(w, smartlink);
                const wmods = smart.length ? [...s.mods, ...smart] : s.mods;
                const wopts = { conditions: wireless ? ['wireless'] : [] };
                const pm = poolModsOf(wmods, rctx, wopts);
                const acc = accuracyOf(actor, w, wmods, rctx, wopts);
                const smartDice = smart.find((m) => m.type === 'weaponPool');
                const accMods = acc.lines.filter((l) => l.state === 'applied');
                const accTitle = [wm.mods.accuracy ? t('Accuracy {base} {mod} (accessories)', { base: wm.baseAccuracy ?? w.accuracy, mod: signed(wm.mods.accuracy) }) : '',
                  ...accMods.map((l) => `${sourceName(l.mod.source)} : ${effectText(l.mod)}`)].filter(Boolean).join('\n');
                const wAttr = sk?.attr || def?.attr || 'AGI';
                const poolTitle = [`${def ? skillLabel(def.id) : w.skill} + ${attrShort(wAttr)}`, ...(limb && (wAttr === 'AGI' || wAttr === 'STR') ? [t('{attr} {n} of {limb} (SR5 p. 456)', { attr: attrShort(wAttr), n: limb[wAttr], limb: itemLabel(limb.limb as Parameters<typeof itemLabel>[0]) })] : []), ...pm.lines.filter((l) => l.state === 'applied').map((l) => `${sourceName(l.mod.source)} : ${effectText(l.mod)}`)].join('\n');
                // RC with its accessories (shared/recoil.ts: best of each group; a bipod / tripod only deployed — « 2 (4) » as the book).
                const rcv = weaponRc(w);
                const dep = deployableOf(w);
                const rcTitle = [rcv.parts.length > 1 ? rcv.parts.map(([l, v], i) => (i ? `${l} ${signed(v)}` : `${t('RC')} ${v}`)).join(' ') : '',
                  dep && !w.deployed ? t('({n}): with the {what} deployed', { n: rcv.deployedTotal, what: dep.kind === 'tripod' ? t('tripod') : t('bipod') }) : '',
                  dep && w.deployed ? (dep.kind === 'tripod' ? t('Tripod deployed (folded when you move)') : t('Bipod deployed (folded when you move)')) : ''].filter(Boolean).join('\n');
                const cat = categoryLabel(w);
                const empty = isGrenade(w) && Number(w.qty ?? 1) <= 0;
                return <tr key={w.id} className={w.equipped === false ? 'sh-stowed' : ''}>
                  <td className="sh-ready-cell">{isUnarmed(w) || w.natural ? null : <ReadyToggle s={s} w={w} />}</td>
                  <td>
                    <div className="sh-weapon-name">
                      <span title={itemTitle(w)}>{itemLabel(w)}</span>
                      {' '}
                      <ItemRef item={w} />
                      {w.kind === 'melee' && w.reach ? <>{' '}<span className="badge" title={t('Reach')}>{t('reach {n}', { n: w.reach })}</span></> : null}
                      {' '}<GasBadge s={s} w={w} />
                      {wm.mods.smartgun || smart.length ? <>
                        {' '}
                        <span className={'badge' + (smartDice && wireless ? ' badge-cyan' : '')} title={smartgunTitle(smart.length > 0, smartDice ? Number(smartDice.value) : 0, wireless, !!w.wirelessOff)}>
                          {smartDice && wireless ? t('smartgun +{n}', { n: Number(smartDice.value) }) : t('smartgun')}
                        </span>
                      </> : null}
                    </div>
                    <div className="faint small">
                      {cat ? `${cat} · ` : ''}{def ? skillLabel(def.id) : w.skill || '—'}{def ? <>{' '}<SkillRef id={def.id} /></> : null}{sk ? '' : ` ${t('(untrained)')}`}{w.notes ? <> · <span title={localizeNote(w.notes)}>{localizeNote(w.notes).length > 60 ? localizeNote(w.notes).slice(0, 60) + '…' : localizeNote(w.notes)}</span></> : null}
                    </div>
                    {(w.accessories || []).length > 0 && <div className="sh-acc-line"><SubChips sub="accessories" items={w.accessories} /><AccessoriesButton s={s} w={w} /></div>}
                    {naturalAttackRule(w.natural) ? <div className="faint small sh-natural-rule">{t(naturalAttackRule(w.natural)!)}</div> : null}
                  </td>
                  <td className={'num-cell sh-pool' + (pm.total ? ' cyan' : '')} title={poolTitle}>
                    {pool.impossible ? '—' : pool.pool + wm.mods.dicePool + pm.total}
                  </td>
                  <td className={'num-cell' + (wm.mods.accuracy || accMods.length ? ' cyan' : '')} title={accTitle}>
                    {acc.total ?? wm.accuracy ?? w.accuracy ?? '—'}
                  </td>
                  <td className="mono" title={limb ? t('{damage}: Strength {str} of {limb}', { damage: w.damage, str: limb.STR, limb: itemLabel(limb.limb as Parameters<typeof itemLabel>[0]) }) : w.damage}>{damageLabel(damageText(wielder, w.damage))}</td>
                  <td className="num-cell">{w.ap ?? 0}</td>
                  <td className="small" title={w.mode || ''}>{modeLabel(w.mode)}</td>
                  <td className={'num-cell' + (rcv.total !== rcv.base ? ' cyan' : '')} title={rcTitle}>{rcv.total}{rcv.deployedTotal !== rcv.total ? <span className="faint"> ({rcv.deployedTotal})</span> : null}</td>
                  <td><AmmoCell s={s} w={w} /></td>
                  <td>
                    <div className="sh-attack-cell">
                      <Button small variant="primary" disabled={pool.impossible || empty} onClick={() => attack(w)} title={pool.impossible ? t('Untrained skill') : t('Attack roll')}>
                        {t('Attack')}
                      </Button>
                      <StrikeButton w={w} onAttack={attack} />
                    </div>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        : <div className="muted small">{all.length ? t('No ready weapon.') : t('No weapons.')}</div>}
    {!edit && <SpecialActions s={s} />}{(edit || arts.length > 0) && <h4 className="section-title">{t('Martial arts')}{' '}<RuleRef rule="martialArts" /></h4>}
    {edit
      ? <ListEditor actor={actor} list="martialArts" />
      : arts.length > 0 && <div className="sh-cards">
        {arts.map((m) => <div className="sh-card" key={m.id}>
          <div className="row spread">
            <span><b title={itemTitle(m)}>{itemLabel(m)}</b>{' '}<ItemRef item={m} /></span>
            {m.rating > 1 ? <span className="badge badge-magenta">{t('Rating {n}', { n: m.rating })}</span> : null}
          </div>
          <SubChips sub="techniques" items={m.techniques} empty={t('No technique.')} />
          {m.notes && <div className="faint small">{localizeNote(m.notes)}</div>}
        </div>)}
      </div>}
    {!edit && (actor.armor || []).length > 0 && <>
      <h4 className="section-title">{t('Worn armor')}</h4>
      <div className="row wrap">
        {(actor.armor || []).filter((a) => a.equipped).map((a) => {
          // What the piece adds (shared/sr5.ts armorWorn): the outfit its value, a stacking piece « +n », another outfit nothing.
          const st = worn.stacked.find((x) => x.armor.id === a.id);
          const counts = worn.outfit?.id === a.id || !!st;
          return <span className="row gap-s" key={a.id}>
            <span className={'badge' + (counts ? ' badge-cyan' : '')} title={[itemTitle(a), counts ? '' : t('Does not count: only the best outfit does (SR5 p. 169).')].filter(Boolean).join('\n')}>
              {itemLabel(a)}{' '}{worn.outfit?.id === a.id ? a.rating : st ? `+${st.value}` : armorDisplay(a)}
            </span>
            <ItemRef item={a} />
          </span>;
        })}
        {!(actor.armor || []).some((a) => a.equipped) && <span className="muted small">{t('No armor equipped (Gear tab).')}</span>}
      </div>
      {worn.bonus > worn.cap && <div className="amber small sh-armor-enc" title={t('« + » armor (helmets, shields, stack bonuses) adds at most STR; every 2 full points over STR: −1 AGI and −1 REA (SR5 p. 169).')}>
        {worn.encumbrance
          ? t('Encumbrance: stacked armor +{bonus} over {STR} {str}: only +{str} counts, {n} {AGI} and {REA}.', { bonus: worn.bonus, str: worn.cap, n: `−${Math.abs(worn.encumbrance)}`, STR: attrShort('STR'), AGI: attrShort('AGI'), REA: attrShort('REA') })
          : t('Stacked armor +{bonus} over {STR} {str}: only +{str} counts.', { bonus: worn.bonus, str: worn.cap, STR: attrShort('STR') })}
        {' '}<RuleRef rule="armor" />
      </div>}
    </>}
  </div>;
}

/** Weapon used by a special action: the ready melee weapon with the best skill (or « Mains nues »), a ready gun with the fire mode. */
function weaponFor(actor: Actor, a: CombatAction): Weapon | null {
  const ready = (actor.weapons || []).filter((w) => w && isReady(w));
  const rating = (w: Weapon) => Number((actor.skills || []).find((x) => x.id === w.skill)?.rating) || 0;
  if (a.kind === 'melee' || a.weaponSkill) return ready.filter((w) => w.kind === 'melee').sort((x, y) => rating(y) - rating(x))[0] || null;
  if (a.kind === 'ranged') return ready.find((w) => w.kind !== 'melee' && (!a.fire || (usesAmmo(w) && fireOptions(w).some((o) => o.id === a.fire)))) || null;
  return ready.find((w) => w.kind !== 'melee' && !isGrenade(w)) || ready[0] || null;
}

/**
 * « Actions spéciales »: the actions unlocked by the character's techniques / qualities (R&G Finishing Move, Flying Kick…), the
 * defenses they unlock (used from the defense dialog), and the actions anyone can take (called shot, charge, Double Tap…).
 * « Utiliser » opens the attack roll with the action chosen (target from the map).
 */
function SpecialActions({ s }: { s: SheetCtx }) {
  const { actor } = s;
  const [showAll, setShowAll] = useState(false);
  const mine = unlockedActions(actor);
  // The Called Shot action is offered as the « Vitals » called shot of the roll window (with the other called shots).
  const common = COMBAT_ACTIONS.filter((a) => !a.unlock?.length && a.id !== 'called-shot');
  const locked = s.gm ? COMBAT_ACTIONS.filter((a) => a.unlock?.length && !isUnlocked(a, actor)) : [];
  const use = (a: CombatAction) => {
    const w = a.kind === 'test' && !a.weaponSkill ? null : weaponFor(actor, a);
    if (a.kind === 'test') return s.roll({ attr: a.attr, skillId: a.weaponSkill ? w?.skill || 'unarmed_combat' : a.skillId, label: a.name, actionId: a.id });
    if (!w) return;
    s.roll({ skillId: w.skill || 'exotic_weapon', weaponId: w.id, label: `Attack — ${w.name}`, actionId: a.id }); // i18n-ignore: stored label, shown with rollLabel()
  };
  const row = (a: CombatAction, extra: ReactNode = null) => {
    const w = a.kind === 'test' && !a.weaponSkill ? null : weaponFor(actor, a);
    const noWeapon = a.kind !== 'test' && !w;
    return <div className="sh-list-row" key={a.id}>
      <div className="grow">
        <div>
          <b>{t(a.name)}</b>
          {' '}
          <BookRef source={a.source} page={a.page} />
          {a.edge ? <>{' '}<span className="badge badge-magenta">{t('−{n} Edge', { n: a.edge })}</span></> : null}{a.ini ? <>{' '}<span className="badge">{t('−{n} init.', { n: a.ini })}</span></> : null}{a.once ? <>{' '}<span className="badge">{t('1× / turn')}</span></> : null}{extra}
        </div>
        <div className="faint small">{t(a.note)}{w ? ` · ${itemLabel(w)}` : ''}</div>
      </div>
      {s.own && <Button small variant="primary" disabled={noWeapon} title={noWeapon ? (a.kind === 'ranged' ? t('No suitable ready weapon') : t('No ready melee weapon')) : t('Attack roll with this action')} onClick={() => use(a)}>
        {t('Use')}
      </Button>}
    </div>;
  };
  return <>
    <div className="sh-sec-head">
      <h4 className="section-title">{t('Special actions')}</h4>
      <Button small variant="ghost" onClick={() => setShowAll(!showAll)}>
        {showAll ? t('Hide common actions') : tn(common.length, 'Common actions ({n})', 'Common actions ({n})')}
      </Button>
    </div>
    {mine.actions.length || mine.defenses.length
      ? <div className="sh-list">
        {mine.actions.map((a) => row(a))}
        {mine.defenses.map((o) => <div className="sh-list-row" key={o.id}>
            <div className="grow">
              <b>{t(o.name)}</b>
              {' '}
              <BookRef source={o.source} page={o.page} />
              {' '}
              <span className="badge">{t('−{n} init.', { n: o.ini })}</span>
              <div className="faint small">{t('Defense: tick it in the “Defend” window when attacked (lasts the whole turn).')}</div>
            </div>
          </div>)}
      </div>
      : <div className="muted small">{t('No special action unlocked (martial arts techniques, qualities).')}</div>}
    {showAll && <div className="sh-list">
      {common.map((a) => row(a))}{locked.map((a) => row(a, <>{' '}<span className="badge badge-amber">{t('not unlocked (GM)')}</span></>))}
    </div>}
    <div className="faint small">
      {t('Target: click a token on the map (or pick it in the roll window). Defense and damage follow automatically.')}
    </div>
  </>;
}
