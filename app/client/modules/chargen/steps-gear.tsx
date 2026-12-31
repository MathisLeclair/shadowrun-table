// Wizard step: Équipement & cyberware (shop catalog, resources budget, availability ≤ 12, Essence, lifestyle).
import { useMemo, useState, type ReactNode } from 'react';
import { Button, Select, NumberInput, Panel, IconButton, Toggle, SearchBox, Empty, Field, Stat, Badge } from '../../lib/ui.tsx';
import { STORE_SECTIONS, quote, allowedGrades, GRADES, clampRating, fold, targetList, upgradeAvail, MOUNT_LABELS, armorCapacity, evalFormula, vehicleVars, vehicleModMaxRating, type Quote } from '../shop/rules.ts';
import { statRows } from '../shop/ItemDetail.tsx';
import { CREATION_GRADES, CREATION_UPGRADES, LIMITS, rowId, canHostWare, isWareSubsystem, wareCapacity, type GearLine } from '/shared/chargen.ts';
import { canHoldGear, isDeviceGear, needsParent, implantOnlyGear, hasOwnCapacity } from '/shared/implants.ts';
import { softKind } from '/shared/skillsofts.ts';
import { SoftSkillPicker } from '../shop/SoftSkillPicker.tsx';
import { t, itemName, compare, fmtNumber, skillLabel } from '../../lib/i18n.ts';
import { SKILL_BY_ID } from '/shared/sr5.ts';
import { Budget, StepIssues, nuyen } from './common.tsx';
import type { ArmorStats, DraftData } from '../../../shared/types.ts';
import type { LooseCatalogItem, ShopEntry, StepProps } from './types.ts';
import { AvailBadge } from '../shop/common.tsx';
import { ItemRef } from '../books/BookRef.tsx';

/** shop/rules.js STORE_SECTIONS entry. */
type StoreSection = { id: string; label: string; icon: string; match: (file: string, item: LooseCatalogItem) => boolean };
type GearLineInput = Omit<DraftData['gear'][number], 'id'>;

/** Lookup tables of shop/rules.js and shared/chargen.js, indexed by any id. */
const GRADE_DEFS = GRADES as Record<string, { label: string }>;
const MOUNTS = MOUNT_LABELS as Record<string, string>;
const UPGRADES = CREATION_UPGRADES as Record<string, { file: string; list: string; sub: string }>;

// Creation sections: the shop's, with weapon accessories and armor mods (installed on a weapon / armor of the draft).
const GEAR_SECTIONS: StoreSection[] = (STORE_SECTIONS as StoreSection[]).filter((s) => !['lifestyles', 'martialarts'].includes(s.id));
const PAGE = 40;
const memo = { section: 'weapons', category: '', q: '', availOk: true };

export function StepGear({ data, update, result, issues, rc, isGM }: StepProps) {
  const r = result;
  const shop = rc.shop;
  const [section, setSection] = useState(memo.section);
  const [category, setCategory] = useState(memo.category);
  const [q, setQ] = useState(memo.q);
  const [availOk, setAvailOk] = useState(memo.availOk);
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<string | null>(null);
  Object.assign(memo, { section, category, q, availOk });

  const sec = GEAR_SECTIONS.find((s) => s.id === section) || GEAR_SECTIONS[0];
  const inSection = useMemo(() => (shop ? shop.entries.filter((e) => sec.match(e.file, e.item)) : []), [shop, section]);
  const categories = useMemo(() => [...new Set(inSection.map((e) => e.category))].sort(compare), [inSection]);
  const list = useMemo(() => {
    const words = fold(q.trim()).split(/\s+/).filter(Boolean);
    return inSection
      .filter((e) => (!category || e.category === category) && words.every((w: string) => e.search.includes(w)))
      .map((e) => {
        let qt: Quote | null = null;
        try {
          qt = quote(e.item, {});
        } catch {
          // Priced from its target (« Vehicle Cost × 0.25 »…): the catalog's sample values, as in the shop list.
          if (CREATION_UPGRADES[e.file]) qt = { unitCost: Number(e.item.cost) || 0, availValue: Number(e.item.availValue) || 0, legality: e.item.legality || '', avail: e.item.avail || '0', rating: null, grade: null } as Quote;
        }
        return { e, qt };
      })
      .filter((x): x is { e: ShopEntry; qt: Quote } => !!x.qt && (!availOk || x.qt.availValue <= LIMITS.maxAvail))
      .sort((a, b) => compare(a.e.name, b.e.name));
  }, [inSection, category, q, availOk]);
  const shown = list.slice(0, PAGE * page);
  const lifestyles = useMemo(
    () => (shop ? shop.entries.filter((e) => e.file === 'lifestyles').sort((a, b) => (a.item.cost || 0) - (b.item.cost || 0)) : []),
    [shop]
  );

  if (!shop)
    return (
      <div className="cg-step">
        <div className="cg-loading">{t('Loading the catalog…')}</div>
      </div>
    );

  const setLine = (id: string, k: 'qty', v: number) =>
    update((d) => {
      const x = d.gear.find((y) => y.id === id);
      if (x) x[k] = v;
    });
  const gearLines = r.gearLines;
  const selEntry = sel ? shop.byId.get(sel) : undefined;

  return (
    <div className="cg-step">
      <div className="row wrap cg-budget-row">
        <Budget label={t('Nuyen')} used={r.nuyen.spent} total={r.nuyen.total} format={nuyen} title={t('Resources + converted karma')} />
        <div className={'cg-budget ' + (r.essence <= 0 ? 'over' : r.essence < 6 ? 'left' : 'ok')}>
          <span className="cg-budget-label">{t('Essence')}</span>
          <span className="cg-budget-value">{fmtNumber(r.essence)}</span>
        </div>
        <div className="cg-budget left" title={t('What is left after creation (5,000¥ maximum)')}>
          <span className="cg-budget-label">{t('pl::Kept')}</span>
          <span className="cg-budget-value">{nuyen(r.nuyen.kept)}</span>
        </div>
      </div>
      <div className="cg-gear">
        <div className="cg-gear-browser">
          <div className="row wrap gap-s">
            <Select
              className="cg-gear-section"
              value={section}
              onChange={(v) => {
                setSection(v);
                setCategory('');
                setPage(1);
                setSel(null);
              }}
              options={GEAR_SECTIONS.map((s) => ({ value: s.id, label: `${s.icon} ${t(s.label)}` }))}
            />
            <Select
              className="cg-gear-cat"
              value={category}
              onChange={(v) => {
                setCategory(v);
                setPage(1);
              }}
              options={[{ value: '', label: t('All categories') }, ...categories]}
            />
            <SearchBox
              value={q}
              onChange={(v) => {
                setQ(v);
                setPage(1);
              }}
              placeholder={t('Search…')}
            />
            <Toggle value={availOk} onChange={setAvailOk} label={t('Avail ≤ 12')} title={t('Hide what is not available at creation')} />
          </div>
          <div className="cg-gear-list">
            <table className="sr">
              <thead>
                <tr>
                  <th>{t('Item')}</th>
                  <th>{t('Category')}</th>
                  <th>{t('Avail.')}</th>
                  <th className="right">{t('Price')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(({ e, qt }) => (
                  <tr key={e.ref} className={'cg-gear-row' + (sel === e.ref ? ' sel' : '')} onClick={() => setSel(e.ref)}>
                    <td>
                      <strong>{e.name}</strong> <ItemRef item={e.item} />
                      {e.item.rating ? (
                        <>
                          {' '}
                          <span className="faint small">{t('rtg {min}–{max}', { min: e.item.rating.min, max: e.item.rating.max })}</span>
                        </>
                      ) : (
                        ''
                      )}
                    </td>
                    <td className="small muted">{e.category}</td>
                    <td>
                      <AvailBadge avail={qt.avail} value={qt.availValue} legality={qt.legality} max={LIMITS.maxAvail} />
                    </td>
                    <td className="num-cell">{e.item.costRange ? t('variable') : nuyen(qt.unitCost)}</td>
                  </tr>
                ))}
                {!list.length && (
                  <tr>
                    <td colSpan={4}>
                      <Empty>{t('Nothing matches.')}</Empty>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {shown.length < list.length && (
              <div className="center cg-pad">
                <Button small variant="ghost" onClick={() => setPage(page + 1)}>
                  {t('Show more ({n})', { n: list.length - shown.length })}
                </Button>
              </div>
            )}
          </div>
        </div>
        <div className="cg-gear-side">
          {sel && selEntry && (
            <GearDetail key={sel} entry={selEntry} essence={r.essence} lines={gearLines} isGM={!!isGM} knowledge={data.knowledge || []} onClose={() => setSel(null)} onAdd={(line) => update((d) => d.gear.push({ id: rowId('g'), ...line }))} />
          )}
          <Panel title={t('Purchases ({n})', { n: data.gear.length })} pad={false}>
            <table className="sr cg-cart">
              <tbody>
                {gearLines.map((l) => {
                  const row = l.row;
                  // The weapon / armor / implant it goes on, named in the UI language.
                  const targetName = (x: GearLine) => {
                    const tl = gearLines.find((y) => y.row.id === x.target?.rowId);
                    return tl?.item ? itemName(tl.item) : x.target?.name || '';
                  };
                  // Above the creation limits (availability, grade): the GM can make an exception for this row.
                  const offLimits = !!l.quote && (l.quote.availValue > LIMITS.maxAvail || (!!l.quote.grade && (l.file === 'cyberware' || l.file === 'bioware') && !l.target && !(CREATION_GRADES as string[]).includes(l.quote.grade)));
                  return (
                    <tr key={row.id}>
                      <td>
                        <strong>{l.item ? itemName(l.item) : l.name}</strong> <ItemRef item={l.item} />
                        {offLimits && (isGM ? (
                          <>
                            {' '}
                            <Toggle
                              value={!!row.gmAllowed}
                              onChange={(v) => update((d) => {
                                const x = d.gear.find((y) => y.id === row.id);
                                if (!x) return;
                                if (v) x.gmAllowed = true;
                                else delete x.gmAllowed;
                              })}
                              label={t('GM exception')}
                              title={t('Allow this item above the creation limits (availability, grade)')}
                            />
                          </>
                        ) : row.gmAllowed ? (
                          <>
                            {' '}
                            <Badge color="cyan">{t('GM exception')}</Badge>
                          </>
                        ) : null)}
                        <div className="small muted">
                          {[
                            l.quote?.rating ? t('rtg {n}', { n: l.quote.rating }) : '',
                            l.quote?.grade && l.quote.grade !== 'standard' && GRADE_DEFS[l.quote.grade] ? t(GRADE_DEFS[l.quote.grade].label) : '',
                            l.essence ? t('ess. {n}', { n: fmtNumber(l.essence) }) : '',
                            l.quote ? l.quote.avail : '',
                            row.choice ? (SKILL_BY_ID[row.choice] ? skillLabel(row.choice) : row.choice) : '',
                            l.target ? (l.file === 'cyberware' ? t('in {target} (capacity {n})', { target: targetName(l), n: l.capacity ?? 0 }) : l.file === 'gear' ? t('in {target}', { target: targetName(l) }) : t('on {target}', { target: targetName(l) })) : '',
                            l.mount && MOUNTS[l.mount] ? t(MOUNTS[l.mount]) : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </td>
                      <td>{l.file === 'cyberware' || l.file === 'bioware' || l.upgrade ? '' : <NumberInput small value={row.qty} min={1} max={99} onChange={(v) => setLine(row.id, 'qty', v)} />}</td>
                      <td className="num-cell">{l.total !== undefined ? nuyen(l.total) : '—'}</td>
                      <td>
                        <IconButton icon="✕" title={t('Remove')} onClick={() => update((d) => {
                          // An implant takes what it holds with it (subsystems, the deck in a cyberdeck implant…), at any depth.
                          const gone = new Set([row.id]);
                          if (l.file === 'cyberware') for (let more = true; more; ) {
                            more = false;
                            for (const x of d.gear) if (x.target && gone.has(x.target) && !gone.has(x.id)) { gone.add(x.id); more = true; }
                          }
                          d.gear = d.gear.filter((x) => !gone.has(x.id));
                        })} />
                      </td>
                    </tr>
                  );
                })}
                {!gearLines.length && (
                  <tr>
                    <td colSpan={4} className="muted center">
                      {t('Click an item on the left to add it.')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </Panel>
          <Panel title={t('Lifestyle & finances')} className="cg-mt">
            <div className="col">
              <Field
                label={t('Lifestyle')}
                hint={
                  r.lifestyle
                    ? data.metatype === 'Nain' // stored metatype value (French)
                      ? t('{nuyen} / month (dwarf +20%)', { nuyen: nuyen(r.lifestyle.monthly) })
                      : data.metatype === 'Troll'
                        ? t('{nuyen} / month (troll +100%)', { nuyen: nuyen(r.lifestyle.monthly) })
                        : t('{nuyen} / month', { nuyen: nuyen(r.lifestyle.monthly) })
                    : t('At least one month paid at creation')
                }
              >
                <Select
                  value={data.lifestyle?.catalogId || ''}
                  onChange={(v) => update((d) => (d.lifestyle = v ? { catalogId: v, months: d.lifestyle?.months || 1 } : null))}
                  options={[{ value: '', label: t('— Choose —') }, ...lifestyles.map((e) => ({ value: e.ref, label: t('{name} — {nuyen}/month', { name: e.name, nuyen: nuyen(e.item.cost as number) }) }))]}
                />
              </Field>
              {data.lifestyle && (
                <div className="row wrap">
                  <Field label={t('Months paid')}>
                    <NumberInput
                      value={data.lifestyle.months}
                      min={1}
                      max={12}
                      onChange={(v) =>
                        update((d) => {
                          if (d.lifestyle) d.lifestyle.months = v;
                        })
                      }
                    />
                  </Field>
                  <Field
                    label={t('Starting nuyen')}
                    hint={r.lifestyle?.dice ? t('{dice}D6 × {mult}¥, rolled by the GM on approval', { dice: r.lifestyle.dice, mult: r.lifestyle.multiplier }) : t('No roll for this lifestyle')}
                  >
                    <Toggle value={data.rollStartingNuyen} onChange={(v) => update((d) => (d.rollStartingNuyen = v))} label={t('Roll')} />
                  </Field>
                </div>
              )}
              <Field label={t('Karma converted to nuyen')} hint={t('2,000¥ per karma, {max} maximum', { max: LIMITS.karmaToNuyenMax })}>
                <NumberInput value={data.karmaToNuyen} min={0} max={LIMITS.karmaToNuyenMax} onChange={(v) => update((d) => (d.karmaToNuyen = v))} />
              </Field>
              <div className="cg-money small">
                <div className="spread row">
                  <span>{t('Resources')}</span>
                  <span className="mono">{nuyen(r.nuyen.resources)}</span>
                </div>
                {r.nuyen.fromKarma > 0 && (
                  <div className="spread row">
                    <span>{t('Converted karma')}</span>
                    <span className="mono">+{nuyen(r.nuyen.fromKarma)}</span>
                  </div>
                )}
                <div className="spread row">
                  <span>{t('Gear')}</span>
                  <span className="mono">−{nuyen(r.nuyen.gear)}</span>
                </div>
                <div className="spread row">
                  <span>{t('Lifestyle')}</span>
                  <span className="mono">−{nuyen(r.nuyen.lifestyle)}</span>
                </div>
                <div className={'spread row cg-money-total ' + (r.nuyen.left < 0 ? 'red' : '')}>
                  <span>{t('Left')}</span>
                  <span className="mono">{nuyen(r.nuyen.left)}</span>
                </div>
              </div>
            </div>
          </Panel>
        </div>
      </div>
      <StepIssues issues={issues} />
    </div>
  );
}

interface GearDetailProps {
  entry: ShopEntry;
  essence: number;
  lines?: GearLine[];
  onAdd: (line: GearLineInput) => void;
  onClose: () => void;
  /** The GM can add an item above the creation limits (availability, beta / delta grade) as an exception. */
  isGM?: boolean;
  /** The draft's knowledge skills (knowsoft / linguasoft suggestions). */
  knowledge?: Array<{ name: string; type: string }>;
}
function GearDetail({ entry, essence, lines = [], onAdd, onClose, isGM = false, knowledge = [] }: GearDetailProps) {
  const item = entry.item;
  // Skillsoft: its skill, picked with it (SR5 p. 442).
  const soft = entry.file === 'gear' ? softKind(item) : null;
  const [softSkill, setSoftSkill] = useState('');
  const ware = entry.file === 'cyberware' || entry.file === 'bioware';
  // Weapon accessory / armor mod: installed on a weapon / armor already in the cart (price and fit depend on it).
  const up = UPGRADES[entry.file] || null;
  const targets = up ? lines.filter((l) => !l.upgrade && l.file === up.file && l.item && l.quote && targetList(l.file, l.item) === up.list) : [];
  const [targetRow, setTargetRow] = useState(targets[0]?.row.id || '');
  const [mount, setMount] = useState('');
  const tl = targets.find((l) => l.row.id === targetRow) || null;
  // Implant subsystem (cybereye enhancement…): in a host of the purchases (its capacity, no Essence) or on its own.
  // Hosts at any depth (a laser sight on a cybergun in a cyberarm); limb-only parts never go alone.
  const hosts = entry.file === 'cyberware' && isWareSubsystem(item) ? lines.filter((l) => l.file === 'cyberware' && l.quote && !l.misfit && canHostWare(l.item, item)) : [];
  const onlyIn = entry.file === 'cyberware' && needsParent(item);
  const [hostRow, setHostRow] = useState(hosts[0]?.row.id || '');
  const hl = hosts.find((l) => l.row.id === hostRow) || null;
  // Gear held by an implant of the purchases (the cyberdeck in a cyberdeck implant…): one device per implant.
  const device = entry.file === 'gear' && isDeviceGear(item);
  const holders = entry.file === 'gear' ? lines.filter((l) => l.file === 'cyberware' && l.quote && !l.misfit && canHoldGear(l.item, item) && !(device && lines.some((x) => x.target?.rowId === l.row.id && x.file === 'gear' && isDeviceGear(x.item)))) : [];
  const [holderRow, setHolderRow] = useState(holders[0]?.row.id || '');
  const hd = holders.find((l) => l.row.id === holderRow) || null;
  const gearOnlyIn = entry.file === 'gear' && implantOnlyGear(item); // the Evo Sublime: only inside its Cyberdeck implant
  const grades: string[] = ware ? allowedGrades(item).filter((g) => isGM || (CREATION_GRADES as string[]).includes(g)) : [];
  const [gmOk, setGmOk] = useState(false);
  const [rating, setRating] = useState<number | null>(item.rating ? item.rating.min : null);
  const [ownGrade, setGrade] = useState<string | null>(ware ? (grades.includes('standard') ? 'standard' : grades[0] || 'standard') : null);
  const grade = hl ? hl.quote?.grade || 'standard' : ownGrade;
  const capped = !!hl && hasOwnCapacity(hl.item);
  const hostFree = capped && hl ? wareCapacity(evalFormula, hl.item, hl.quote?.rating) - lines.filter((l) => l.target?.rowId === hl.row.id && !l.misfit).reduce((a, l) => a + (l.capacity || 0), 0) : 0;
  const need = hl ? wareCapacity(evalFormula, item, rating) : 0;
  const [qty, setQty] = useState(1);
  // Vehicle mods: rating up to the vehicle's Body / Seats (stats.ratingVar), as in the shop.
  const vMax = up?.file === 'vehicles' && tl?.item ? vehicleModMaxRating(item, vehicleVars({}, tl.item, tl.quote?.unitCost || 0) as never) : null;
  let qt: Quote | null = null;
  try {
    if (!up) qt = quote(item, { rating, grade: grade || undefined });
    else if (tl && tl.item && tl.quote) {
      // The target of an armor mod is an armor row.
      const tst: Partial<ArmorStats> = (tl.item.stats as ArmorStats | undefined) || {};
      const vars = up.file === 'weapons' ? { WeaponCost: tl.quote.unitCost || 0 }
        : up.file === 'vehicles' ? { ...vehicleVars({}, tl.item, tl.quote.unitCost || 0) }
        : { ArmorCost: tl.quote.unitCost || 0, Capacity: armorCapacity({ capacity: tst.capacity, rating: Number(tst.armor) || 0 }, tl.item) };
      qt = upgradeAvail(quote(item, { rating: vMax !== null && rating !== null ? Math.min(rating, vMax) : rating, vars }), item, tl.quote);
    }
  } catch {}
  const rows: Array<[string, ReactNode]> = statRows(entry.file, item, item.stats, qt);
  const mounts: string[] = up?.file === 'weapons' && Array.isArray(item.stats?.mount) ? item.stats.mount : [];
  const over = !!qt && qt.availValue > LIMITS.maxAvail;
  // In a host: the grade is the host's, checked on its own row.
  const badGrade = ware && !hl && !!grade && !(CREATION_GRADES as string[]).includes(grade);
  const excepted = isGM && gmOk && (over || badGrade);
  const essAfter = ware && qt ? Math.round((essence - (hl ? 0 : qt.essence || 0) * qty) * 1000) / 1000 : null;
  return (
    <Panel title={entry.name} actions={<IconButton icon="✕" title={t('Close')} onClick={onClose} />} className="cg-mb">
      <div className="col">
        <div className="small muted">
          {entry.category} · {item.source} p.{item.page}
        </div>
        {rows.length > 0 && (
          <div className="cg-stats">
            {rows.map(([label, v]) => (
              <Stat key={label} label={label} value={v} />
            ))}
          </div>
        )}
        <div className="row wrap">
          {item.rating && (
            <Field label={t('Rating')}>
              <NumberInput value={rating} min={item.rating.min} max={vMax ?? item.rating.max} onChange={(v) => setRating(Math.min(clampRating(item, v) ?? 0, vMax ?? Infinity))} />
            </Field>
          )}
          {hosts.length > 0 && (
            <Field label={t('Installed in')}>
              <Select
                value={hostRow}
                onChange={setHostRow}
                options={[
                  ...hosts.map((l) => ({ value: l.row.id, label: itemName(l.item) + (l.quote?.rating ? ` (${t('rtg {n}', { n: l.quote.rating })})` : '') + (l.target ? ` — ${t('in {target}', { target: ((x) => (x?.item ? itemName(x.item) : l.target!.name))(lines.find((y) => y.row.id === l.target!.rowId)) })}` : '') })),
                  ...(onlyIn ? [] : [{ value: '', label: t('On its own (Essence)') }]),
                ]}
              />
            </Field>
          )}
          {holders.length > 0 && (
            <Field label={t('Installed in')}>
              <Select
                value={holderRow}
                onChange={setHolderRow}
                options={[...holders.map((l) => ({ value: l.row.id, label: itemName(l.item) + (l.target ? ` (${t('in {target}', { target: ((x) => (x?.item ? itemName(x.item) : l.target!.name))(lines.find((y) => y.row.id === l.target!.rowId)) })})` : '') })), ...(gearOnlyIn ? [] : [{ value: '', label: t('Carried (not implanted)') }])]}
              />
            </Field>
          )}
          {ware && !hl && (
            <Field label={t('Grade')}>
              <Select value={grade} onChange={setGrade} options={grades.map((g) => ({ value: g, label: t(GRADE_DEFS[g].label) }))} />
            </Field>
          )}
          {soft && (
            <SoftSkillPicker kind={soft} value={softSkill} onChange={setSoftSkill} suggestions={knowledge.filter((k) => (soft === 'language') === (k.type === 'language')).map((k) => k.name)} />
          )}
          {!ware && !up && !(hd && device) && !soft && (
            <Field label={t('Quantity')}>
              <NumberInput value={qty} min={1} max={99} onChange={setQty} />
            </Field>
          )}
          {up && (
            <Field label={up.file === 'weapons' ? t('On weapon') : up.file === 'vehicles' ? t('On vehicle') : t('On armor')}>
              <Select
                value={targetRow}
                onChange={setTargetRow}
                options={
                  targets.length
                    ? targets.map((l) => ({ value: l.row.id, label: itemName(l.item) }))
                    : [{ value: '', label: up.file === 'weapons' ? t('— Add a weapon first —') : up.file === 'vehicles' ? t('— Add a vehicle first —') : t('— Add an armor first —') }]
                }
              />
            </Field>
          )}
          {mounts.length > 1 && (
            <Field label={t('Mount')}>
              <Select value={mount} onChange={setMount} options={[{ value: '', label: t('Automatic') }, ...mounts.map((m) => ({ value: m, label: MOUNTS[m] ? t(MOUNTS[m]) : m }))]} />
            </Field>
          )}
        </div>
        {qt && (
          <div className="spread row">
            <span>
              <AvailBadge avail={qt.avail} value={qt.availValue} legality={qt.legality} max={LIMITS.maxAvail} />
              {ware && !hl && (
                <>
                  {' '}
                  <Badge color={essAfter !== null && essAfter <= 0 ? 'red' : 'amber'}>{t('Essence −{cost} → {after}', { cost: fmtNumber(qt.essence), after: fmtNumber(essAfter) })}</Badge>
                </>
              )}
              {capped && (
                <>
                  {' '}
                  <Badge color={need > hostFree ? 'red' : 'cyan'}>{t('Capacity {need} ({free} free)', { need, free: Math.max(0, hostFree) })}</Badge>
                </>
              )}
            </span>
            <strong className="mono amber">{item.costRange ? t('Variable price') : nuyen(qt.unitCost * qty)}</strong>
          </div>
        )}
        {((onlyIn && !hosts.length) || (gearOnlyIn && !holders.length)) && <div className="cg-note warn">{t('Only goes into an implant: add the implant it fits in first.')}</div>}
        {over && qt && <div className={'cg-note ' + (excepted ? 'warn' : 'err')}>{t('Availability {avail}: above {max}, not allowed at creation.', { avail: qt.avail, max: LIMITS.maxAvail })}</div>}
        {isGM && (over || badGrade) && (
          <Toggle value={gmOk} onChange={setGmOk} label={t('GM exception')} title={t('Allow this item above the creation limits (availability, grade)')} />
        )}
        <Button
          variant="primary"
          disabled={!qt || ((over || badGrade) && !excepted) || (!!up && !tl) || (capped && need > hostFree) || (onlyIn && !hl) || (gearOnlyIn && !hd) || (!!soft && !softSkill.trim())}
          onClick={() =>
            onAdd({
              ref: item.id,
              file: entry.file as GearLineInput['file'],
              name: item.name,
              qty: ware || up || (hd && device) || soft ? 1 : qty,
              rating: item.rating ? rating : null,
              grade: ware ? (grade as GearLineInput['grade']) : null,
              ...(up ? { target: targetRow, ...(mount ? { mount } : {}) } : {}),
              ...(hl ? { target: hl.row.id } : {}),
              ...(hd ? { target: hd.row.id } : {}),
              ...(excepted ? { gmAllowed: true } : {}),
              ...(soft ? { choice: softSkill.trim() } : {}),
            })
          }
        >
          + {t('Add')}
        </Button>
      </div>
    </Panel>
  );
}
