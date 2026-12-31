// GM: NPCs made for a chase with their vehicle (server: 34-vehicles quickVehicles): who drives, what, how many.
import { useMemo } from 'react';
import { Button, NumberInput, Select, TextInput, Toggle } from '../../lib/ui.tsx';
import { useCatalog } from '../../lib/net.ts';
import { compare, getLang, t } from '../../lib/i18n.ts';
import { CHASE_RANGE_LABELS } from '/shared/vehicles.ts';
import { chaseRanges } from '/shared/chase.ts';
import { usesR5 } from './chase-common.tsx';
import { ARCHETYPES, TIERS, randomSeed } from '/shared/npcgen.ts';
import type { CatalogItem, GameView, VehicleStats } from '../../../shared/types.ts';

export interface QuickLine {
  key: string;
  /** `gen:<archetype>` (enemy generator) or `tpl:<template id>` (bestiary). */
  driver: string;
  tier: number;
  vehicle: string;
  count: number;
  crew: number;
  skill: number;
  name: string;
  /** 'quarry' or a range. */
  role: string;
  hidden: boolean;
}
type Entry = CatalogItem<VehicleStats & { seats?: number; drone?: boolean }>;
const MAX_CREW = 8;
const entryLabel = (x: Entry): string => {
  const fr = getLang() === 'fr';
  return `${(fr && x.categoryFr) || x.category} · ${(fr && x.nameFr) || x.name}`;
};
/** Vehicles somebody drives, by category. */
function useVehicles(): Entry[] {
  const all = useCatalog<Entry>('vehicles');
  return useMemo(() => all.filter((x) => !x.stats?.drone && !/^Drones/i.test(x.category || '')).sort((a, b) => compare(entryLabel(a), entryLabel(b))), [all]);
}

/** The last line used, for the next one. */
let last: Omit<QuickLine, 'key'> = { driver: 'gen:ganger', tier: 2, vehicle: '', count: 1, crew: 1, skill: 3, name: '', role: 'medium', hidden: false };
export const newQuickLine = (): QuickLine => ({ ...last, name: '', hidden: false, key: String(randomSeed()) });

export function quickPayload(q: QuickLine) {
  const { driver, tier, role } = q;
  const id = driver.slice(4);
  return {
    driver: driver.startsWith('tpl:') ? { templateId: id } : { archetype: id, tier, seed: randomSeed() },
    vehicle: q.vehicle, count: q.count, crew: q.crew, skill: q.skill, name: q.name.trim(), hidden: q.hidden,
    ...(role === 'quarry' ? { role } : { role: 'pursuer', range: role }),
  };
}

export function QuickNpcs({ game, lines, onChange }: { game: GameView; lines: QuickLine[]; onChange: (lines: QuickLine[]) => void }) {
  const vehicles = useVehicles();
  const set = (key: string, patch: Partial<QuickLine>) => onChange(lines.map((l) => {
    if (l.key !== key) return l;
    const next = { ...l, ...patch };
    const seats = Number(vehicles.find((x) => x.id === next.vehicle)?.stats?.seats) || MAX_CREW;
    next.crew = Math.min(next.crew, Math.max(1, Math.min(MAX_CREW, seats)));
    const { key: _key, ...keep } = next;
    last = keep;
    return next;
  }));
  const ranges = chaseRanges(usesR5(game) ? { rules: 'r5' } : {});
  const drivers = [
    ...(ARCHETYPES as Array<{ id: string; label: string; kind?: string }>).filter((a) => a.kind !== 'critter').map((a) => ({ value: `gen:${a.id}`, label: t(a.label) })),
    ...Object.values(game.bestiary || {}).filter((x) => x.npc?.kind !== 'critter').sort((a, b) => compare(a.name, b.name)).map((x) => ({ value: `tpl:${x.id}`, label: `${t('Bestiary')} · ${x.name}` })),
  ];
  return (
    <section>
      <h4 className="section-title">{t('New NPCs with a vehicle')}</h4>
      {lines.map((l) => {
        const v = vehicles.find((x) => x.id === l.vehicle);
        const seats = Math.max(1, Math.min(MAX_CREW, Number(v?.stats?.seats) || MAX_CREW));
        return (
          <div className="chase-quick" key={l.key}>
            <label><span>{t('Driver')}</span><Select value={l.driver} onChange={(driver) => set(l.key, { driver })} options={drivers} /></label>
            {l.driver.startsWith('gen:') && <label title={t((TIERS[l.tier] as { text: string }).text)}><span>{t('Professional Rating')}</span><Select value={String(l.tier)} onChange={(x) => set(l.key, { tier: Number(x) })} options={(TIERS as Array<{ pr: number; label: string }>).map((x) => ({ value: String(x.pr), label: `${x.pr} · ${t(x.label)}` }))} /></label>}
            <label className="wide"><span>{t('Vehicle')}</span><Select value={l.vehicle} onChange={(vehicle) => set(l.key, { vehicle })} options={[{ value: '', label: t('— choose —') }, ...vehicles.map((x) => ({ value: x.id, label: entryLabel(x) }))]} /></label>
            <label><span>{t('Role')}</span><Select value={l.role} onChange={(role) => set(l.key, { role })} options={[{ value: 'quarry', label: t('quarry') }, ...ranges.map((r) => ({ value: r, label: t('pursuer · {range}', { range: t(CHASE_RANGE_LABELS[r]) }) }))]} /></label>
            <label><span>{t('Vehicles')}</span><NumberInput small value={l.count} min={1} max={10} onChange={(count) => set(l.key, { count })} /></label>
            <label title={v?.stats?.seats ? t('{n} seats', { n: v.stats.seats }) : undefined}><span>{t('People in each')}</span><NumberInput small value={l.crew} min={1} max={seats} onChange={(crew) => set(l.key, { crew })} /></label>
            <label title={t('Rating of the driver in the skill this vehicle needs, when their own is lower')}><span>{t('Driving skill')}</span><NumberInput small value={l.skill} min={0} max={12} onChange={(skill) => set(l.key, { skill })} /></label>
            <label><span>{t('Name')}</span><TextInput value={l.name} placeholder={t('automatic')} onChange={(name) => set(l.key, { name })} /></label>
            <div className="chase-quick-end">
              <Toggle value={l.hidden} onChange={(hidden) => set(l.key, { hidden })} label={t('hidden')} title={t('The players do not see it until you show it')} />
              <Button small variant="ghost" title={t('Remove')} aria-label={t('Remove')} onClick={() => onChange(lines.filter((x) => x.key !== l.key))}>✕</Button>
            </div>
          </div>
        );
      })}
      <Button small variant="ghost" onClick={() => onChange([...lines, newQuickLine()])}>+ {t('Create NPCs with a vehicle')}</Button>
    </section>
  );
}
