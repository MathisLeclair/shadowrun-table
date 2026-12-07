// GM: background counts on the table (state.magic.backgroundCounts, #203). An explosion of 35P or more adds one (36-demolitions,
// R&G p. 177-178); the GM adds others. Temporary ones lose 1 point per hour of campaign clock (51-clock time hooks, 47-magic).
import { useState } from 'react';
import { Button, Empty, NumberInput, Select, TextInput, Toggle, confirmAction } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { BookRef } from '../books/BookRef.tsx';
import { HOUR_SEC, MAX_BACKGROUND_COUNT, fmtClockTime, fmtSpan, worldDate } from '/shared/clock.ts';
import { clockOfView, fmtWorldDate } from '../clock/Clock.tsx';
import type { BackgroundCount } from '../../../shared/types.ts';

const update = (id: string, patch: Partial<Pick<BackgroundCount, 'rating' | 'label' | 'permanent'>>) => void send('magic/updateBackgroundCount', { id, ...patch }).catch(() => null);

export default function BackgroundCounts({ game }: GameProps) {
  const list = Object.values(game.magic?.backgroundCounts || {}).sort((a, b) => b.rating - a.rating || a.ts - b.ts);
  const maps = Object.values(game.maps || {});
  const [rating, setRating] = useState(1);
  const [label, setLabel] = useState('');
  const [permanent, setPermanent] = useState(false);
  const [mapId, setMapId] = useState<string>(game.scene?.activeMapId || '');
  const add = () =>
    void send('magic/addBackgroundCount', { rating, label: label.trim(), permanent, mapId: mapId || undefined })
      .then(() => setLabel(''))
      .catch(() => null);
  const mapName = (id?: string | null) => (id ? game.maps?.[id]?.name || '—' : '');
  const dayName = (day: number) => {
    const iso = worldDate(clockOfView(game), day);
    return iso ? fmtWorldDate(iso) : t('Day {n}', { n: day });
  };

  return (
    <div className="mg-panel mg-bgc">
      <p className="small muted">
        {t('A background count is a −rating dice pool modifier on every magic test (spellcasting, summoning, active adept powers, assensing), and on every action of dual-natured and astral beings. Sustained spells and active foci are reduced by it.')}{' '}
        <BookRef source="SG" page={32} /> {t('Explosions of 35P or more leave one: temporary, −1 point per hour of campaign clock; permanent if someone died.')} <BookRef source="RG" page={177} />
      </p>
      {list.length ? (
        <table className="sr mg-bgc-table">
          <thead>
            <tr>
              <th>{t('Rating')}</th>
              <th>{t('Cause')}</th>
              <th>{t('Where')}</th>
              <th>{t('Since')}</th>
              <th>{t('Permanent')}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.map((b) => (
              <tr key={b.id}>
                <td>
                  <NumberInput small value={b.rating} min={0} max={MAX_BACKGROUND_COUNT} onChange={(rating) => update(b.id, { rating })} />
                </td>
                <td>
                  <TextInput value={b.label} maxLength={80} placeholder={t('Cause')} onChange={(label: string) => update(b.id, { label })} />
                </td>
                <td className="small">
                  {mapName(b.mapId)}
                  {b.radius ? <span className="muted"> · {t('{m} m around', { m: b.radius })}</span> : null}
                </td>
                <td className="small muted">
                  {dayName(b.day)} · {fmtClockTime(b.time)}
                  {!b.permanent && <div>{t('−1 in {span}', { span: fmtSpan(HOUR_SEC - (b.carry || 0)) })}</div>}
                </td>
                <td>
                  <Toggle value={!!b.permanent} onChange={(permanent) => update(b.id, { permanent })} />
                </td>
                <td>
                  <Button small variant="danger" onClick={async () => { if (await confirmAction(t('Remove this background count?'))) void send('magic/removeBackgroundCount', { id: b.id }).catch(() => null); }}>
                    ✕
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty>{t('No background count on the table.')}</Empty>
      )}
      <div className="row wrap gap-s mg-bgc-add">
        <NumberInput small value={rating} min={1} max={MAX_BACKGROUND_COUNT} onChange={setRating} />
        <TextInput live value={label} maxLength={80} placeholder={t('Cause (a massacre, a toxic site…)')} onChange={setLabel} />
        <Select
          value={mapId}
          onChange={setMapId}
          options={[{ value: '', label: t('No map') }, ...maps.map((m) => ({ value: m.id as string, label: m.name || m.id }))]}
        />
        <Toggle value={permanent} onChange={setPermanent} label={t('Permanent')} />
        <Button variant="primary" onClick={add}>
          {t('Add a background count')}
        </Button>
      </div>
    </div>
  );
}
