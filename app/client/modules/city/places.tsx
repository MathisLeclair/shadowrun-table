// GM places on the city map (« Seattle » tab): pins by kind, the legend, and the side panel of a place. GM: name, kind,
// notes, what players see, linked maps / quests, reveal to some or all players, move, delete, show on the board.
// Players: the places revealed to them (name and text as the GM wrote them for players). State: game.city.places
// (server/modules/72-city.ts, shared/city.ts). See docs/modules/city.md « Places ».
import { useState } from 'react';
import { Button, IconButton, Field, TextInput, Select, Markdown, confirmAction, cx } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { setUI, toast } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';
import { MdEditor, openMap } from '../campaign/common.tsx';
import { ShowOnBoardButton } from '../relations/common.tsx';
import { isGmPlace, PLACE_KINDS, PLACE_LIMITS, placeKind } from '/shared/city.ts';
import type { CityPlace, CityPlaceKind, GameView, PlayerCityPlace } from '../../../shared/types.ts';

export type AnyPlace = CityPlace | PlayerCityPlace;

/** Radius of a place pin (screen px). */
export const PLACE_R = 11;

const hiddenFromAll = (p: AnyPlace) => isGmPlace(p) && p.revealedTo !== 'all' && !p.revealedTo.length;

/** A place pin: a diamond in the kind's colour with its glyph. Hidden places (GM) are drawn faded and dashed. */
export function PlacePin({ place, x, y, hot, selected }: { place: AnyPlace; x: number; y: number; hot?: boolean; selected?: boolean }) {
  const k = placeKind(place.kind);
  const r = PLACE_R;
  return (
    <g className={cx('city-place', hot && 'hot', selected && 'sel', hiddenFromAll(place) && 'gm-only')} transform={`translate(${x} ${y})`}>
      <path d={`M0 ${-r} L${r} 0 L0 ${r} L${-r} 0 Z`} style={{ fill: k.color }} />
      <text y={4} textAnchor="middle">{k.icon}</text>
    </g>
  );
}

/** Kinds legend (only the kinds on the map). */
export function PlaceLegend({ places }: { places: AnyPlace[] }) {
  const used = PLACE_KINDS.filter((k) => places.some((p) => p.kind === k.id));
  if (!used.length) return null;
  return (
    <div className="city-legend">
      {used.map((k) => (
        <span key={k.id} className="city-legend-item">
          <span className="city-legend-dot" style={{ background: k.color }}>{k.icon}</span>
          {t(k.label)}
        </span>
      ))}
    </div>
  );
}

/** One line per place (district panel, « Places » list). */
export function PlaceRow({ game, place, onOpen }: { game: GameView; place: AnyPlace; onOpen: (p: AnyPlace) => void }) {
  const k = placeKind(place.kind);
  return (
    <button className="city-home-link city-place-row" onClick={() => onOpen(place)}>
      <span className="city-place-glyph" style={{ color: k.color }}>{k.icon}</span> <b>{place.name}</b>{' '}
      <span className="faint">{t(k.label)}</span>
      {hiddenFromAll(place) && <span className="faint small"> · {t('hidden')}</span>}
      {game.me.role === 'gm' && isGmPlace(place) && place.playerLabel && <span className="faint small"> · « {place.playerLabel} »</span>}
    </button>
  );
}

const sees = (to: 'all' | string[], userId: string) => to === 'all' || to.includes(userId);

/** GM: who sees the place, reveal to one / all, hide again. */
function PlaceReveal({ game, place }: { game: GameView; place: CityPlace }) {
  const players = Object.values(game.users || {}).filter(Boolean);
  const reveal = async (to: 'all' | string[]) => {
    const res = await send<{ notified?: string[] }>('city/placeReveal', { placeId: place.id, to }).catch(() => null);
    if (res) toast(res.notified?.length ? t('Revealed on the city map') : t('Those players already see it'), res.notified?.length ? 'success' : 'info');
  };
  const hide = (from?: string[]) => send('city/placeHide', { placeId: place.id, ...(from ? { from } : {}) }).catch(() => {});
  if (!players.length) return <div className="faint small">{t('No players at this table yet.')}</div>;
  const none = place.revealedTo !== 'all' && !place.revealedTo.length;
  return (
    <div className="col gap-s">
      <div className="small muted">
        {place.revealedTo === 'all' ? t('Revealed to all players') : none ? t('Hidden from players') : t('Revealed to some players')}
      </div>
      <div className="city-chips">
        {players.map((u) => {
          const on = sees(place.revealedTo, u.id);
          return (
            <button
              key={u.id}
              type="button"
              className={cx('city-chip', on && 'on')}
              aria-pressed={on}
              title={on ? t('Hide from {name}', { name: u.name }) : t('Reveal to {name}', { name: u.name })}
              onClick={() => (on ? hide([u.id]) : reveal([u.id]))}
            >
              {on ? '◉ ' : '○ '}
              {u.name}
            </button>
          );
        })}
      </div>
      <div className="row gap-s">
        {place.revealedTo !== 'all' && (
          <Button small variant="primary" onClick={() => reveal('all')}>
            {t('Reveal to all')}
          </Button>
        )}
        {!none && (
          <Button small variant="ghost" onClick={() => hide()}>
            {t('Hide from everyone')}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Linked ids (maps or quests) as chips, with an « add » select. */
function LinkList({ items, options, addLabel, onChange, onOpen }: {
  items: Array<{ id: string; name: string }>;
  options: Array<{ id: string; name: string }>;
  addLabel: string;
  onChange: (ids: string[]) => void;
  onOpen: (id: string) => void;
}) {
  const [pick, setPick] = useState('');
  const left = options.filter((o) => !items.some((i) => i.id === o.id));
  return (
    <div className="col gap-s">
      {items.map((i) => (
        <div key={i.id} className="row gap-s city-linkrow">
          <button className="city-link grow" onClick={() => onOpen(i.id)}>{i.name}</button>
          <IconButton icon="✕" title={t('Remove')} onClick={() => onChange(items.filter((x) => x.id !== i.id).map((x) => x.id))} />
        </div>
      ))}
      {items.length < PLACE_LIMITS.links && left.length > 0 && (
        <div className="row gap-s">
          <select className="input grow" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{addLabel}</option>
            {left.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <Button
            small
            disabled={!pick}
            onClick={() => {
              onChange([...items.map((x) => x.id), pick]);
              setPick('');
            }}
          >
            {t('Add')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Side panel of a place. GM: the editor; player: what they know. */
export function PlacePanel({ game, place, onMove, onClose }: { game: GameView; place: AnyPlace; onMove: () => void; onClose: () => void }) {
  const k = placeKind(place.kind);
  const district = place.district ? game.city.districts.find((d) => d.id === place.district)?.name || place.district : t('Outside the districts');
  const head = (
    <div className="row spread">
      <h3 className="city-dname">
        <span className="city-place-glyph" style={{ color: k.color }}>{k.icon}</span>
        {place.name}
      </h3>
      <Button small variant="ghost" onClick={onClose}>✕</Button>
    </div>
  );
  if (!isGmPlace(place)) {
    return (
      <div className="city-block">
        {head}
        <div className="small faint">{t(k.label)} · {district}</div>
        {place.body ? <Markdown text={place.body} /> : <div className="small faint">{t('Nothing more is known about this place.')}</div>}
      </div>
    );
  }
  const patch = (p: Partial<CityPlace>) => send('city/placeUpdate', { placeId: place.id, patch: p }).catch(() => {});
  const maps = Object.entries(game.maps || {}).map(([id, m]) => ({ id, name: m?.name || id })).sort((a, b) => a.name.localeCompare(b.name));
  const quests = ((game.campaign as { quests?: Array<{ id: string; title: string }> })?.quests || []).map((q) => ({ id: q.id, name: q.title || q.id }));
  const nameOf = (list: Array<{ id: string; name: string }>, id: string) => list.find((x) => x.id === id)?.name || id;
  return (
    <div className="city-block city-place-panel">
      {head}
      <div className="small faint">{district}</div>
      <Field label={t('Name')}>
        <TextInput value={place.name} maxLength={PLACE_LIMITS.name} onChange={(name) => name.trim() && patch({ name })} />
      </Field>
      <Field label={t('Kind')}>
        <Select<CityPlaceKind> value={place.kind} onChange={(kind) => patch({ kind })} options={PLACE_KINDS.map((x) => ({ value: x.id, label: `${x.icon} ${t(x.label)}` }))} />
      </Field>
      <Field label={t('GM notes')}>
        <MdEditor value={place.body} rows={5} initialMode={place.body ? 'preview' : 'edit'} placeholder={t('Who is there, what happens there, what it hides…')} onSave={(body) => patch({ body })} />
      </Field>

      <div className="city-sub">{t('Players')}</div>
      <PlaceReveal game={game} place={place} />
      <Field label={t('Name players see')} hint={t('Empty: the place’s name')}>
        <TextInput value={place.playerLabel} placeholder={place.name} maxLength={PLACE_LIMITS.playerLabel} onChange={(playerLabel) => patch({ playerLabel })} />
      </Field>
      <Field label={t('What players know')}>
        <MdEditor
          value={place.playerBody}
          rows={3}
          initialMode={place.playerBody ? 'preview' : 'edit'}
          placeholder={t('Shown on their city map when you reveal the place.')}
          onSave={(playerBody) => patch({ playerBody })}
        />
      </Field>

      <div className="city-sub">{t('Maps')}</div>
      <LinkList items={place.mapIds.map((id) => ({ id, name: nameOf(maps, id) }))} options={maps} addLabel={t('— Add a map —')} onChange={(mapIds) => patch({ mapIds })} onOpen={openMap} />
      <div className="city-sub">{t('Quests')}</div>
      <LinkList
        items={place.questIds.map((id) => ({ id, name: nameOf(quests, id) }))}
        options={quests}
        addLabel={t('— Add a quest —')}
        onChange={(questIds) => patch({ questIds })}
        onOpen={(id) => setUI({ campaignOpen: { kind: 'quest', id, nonce: Date.now() }, mainTab: 'campaign' })}
      />

      <div className="row wrap gap-s city-place-foot">
        <Button small onClick={onMove}>📍 {t('Move…')}</Button>
        <ShowOnBoardButton refTo={{ type: 'place', id: place.id }} />
        <Button
          small
          variant="danger"
          onClick={async () => {
            if (await confirmAction(t('Delete the place « {name} »?', { name: place.name }))) {
              await send('city/placeDelete', { placeId: place.id }).catch(() => {});
              onClose();
            }
          }}
        >
          {t('Delete')}
        </Button>
      </div>
    </div>
  );
}
