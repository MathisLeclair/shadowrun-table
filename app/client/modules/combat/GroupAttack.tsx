// Group attack dialog (GM): several NPCs attack one target in a click. Opened with openGroupAttack() from the map (token menu,
// target banner) and the initiative dock. Each NPC gets its best ready weapon at its distance (group-plan.ts), the GM unticks or
// changes what they want; server: attack/group (33-attacks.ts).
import { useMemo, useState } from 'react';
import { Button, Field, IconButton, Select, Toggle } from '../../lib/ui.tsx';
import { send, type GameProps } from '../../lib/net.ts';
import { useUI, setUI, toast } from '../../lib/ui-store.ts';
import { t, tn } from '../../lib/i18n.ts';
import { buildGrid } from '/shared/vision.ts';
import { Overlay, itemLabel } from '../sheet/common.tsx';
import { currentMap, PENDING, type GroupAttackDraft } from './attack-common.ts';
import { groupRow, MAX_GROUP, type GroupOption, type GroupRow } from './group-plan.ts';
import { outcomeText } from './AttackTray.tsx';
import type { Actor, GameView, I18nMessage, Token } from '../../../shared/types.ts';
import './combat.css';

const sheetOf = (game: GameView, id: string | null | undefined): Actor | null => {
  const a = id ? game.actors?.[id] : null;
  return a && 'attributes' in a && a.attributes ? a : null;
};
const quiet = () => {}; // the error toast is already shown

interface GroupReply {
  attacks: Array<{ id: string; attackerId: string | null }>;
  skipped: Array<{ actorId: string; name: string; reason: I18nMessage }>;
}

/** Mounted once (registry globalComponents). */
export default function GroupAttackHost({ game }: GameProps) {
  const draft = useUI().groupAttack as GroupAttackDraft | null | undefined;
  if (!draft || game.me?.role !== 'gm') return null;
  return <GroupAttackDialog key={draft.nonce} game={game} draft={draft} onClose={() => setUI({ groupAttack: null })} />;
}

function GroupAttackDialog({ game, draft, onClose }: GameProps & { draft: GroupAttackDraft; onClose: () => void }) {
  const ui = useUI();
  const map = (draft.mapId && game.maps?.[draft.mapId]) || currentMap(game, ui);
  const combat = game.combat?.active ? game.combat : null;
  const tokens = (map?.tokens || []).filter((x) => x.actorId && game.actors?.[x.actorId]);
  const [target, setTarget] = useState(draft.target || ''); // 't:<token id>' | 'a:<actor id>'
  const [picked, setPicked] = useState<Record<string, boolean>>({}); // actor id → the GM's choice over the default
  const [weapons, setWeapons] = useState<Record<string, string>>({}); // actor id → GroupOption.key
  const [resolveChoice, setResolve] = useState<boolean | null>(null);
  const [endTurns, setEndTurns] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<GroupReply | null>(null);

  const targetToken: Token | null = target.startsWith('t:') ? tokens.find((x) => x.id === target.slice(2)) || null : null;
  const targetActorId = targetToken?.actorId || (target.startsWith('a:') ? target.slice(2) : null);
  const targetActor = targetActorId ? game.actors?.[targetActorId] : null;

  // Who can be attacked: the characters first, then everyone else of the map, then those without a token.
  const targetOptions = useMemo(() => {
    const rank = (x: Token) => (x.disposition === 'pc' ? 0 : x.disposition === 'ally' ? 1 : x.disposition === 'neutral' ? 2 : 3);
    const onMap = [...tokens].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map((x) => ({ value: `t:${x.id}`, label: x.name }));
    const placed = new Set(tokens.filter((x) => !x.vehicleId).map((x) => x.actorId));
    const off = Object.values(game.actors || {})
      .filter((a) => !placed.has(a.id) && (a.type === 'pc' || combat?.entries.some((e) => e.actorId === a.id)))
      .map((a) => ({ value: `a:${a.id}`, label: t('{name} (not on the map)', { name: a.name }) }));
    return [{ value: '', label: t('Choose a target…') }, ...onMap, ...off];
  }, [map, game.actors, combat]);

  // The group: the map selection when there is one, else the other side — the map's tokens and the tracker's NPCs without a token.
  const rows = useMemo<GroupRow[]>(() => {
    const foes = targetToken?.disposition === 'hostile' ? 'ally' : 'hostile';
    const own = tokens.filter((x) => !x.vehicleId);
    const group = draft.tokenIds ? own.filter((x) => draft.tokenIds!.includes(x.id)) : own.filter((x) => x.disposition === foes);
    const ids = new Map<string, Token | null>(group.map((x) => [x.actorId as string, x]));
    if (!draft.tokenIds) for (const e of combat?.entries || []) if (e.actorId && e.kind === 'npc' && e.disposition === foes && !own.some((x) => x.actorId === e.actorId)) ids.set(e.actorId, null);
    const grid = map && targetToken ? buildGrid(map) : undefined;
    const list: GroupRow[] = [];
    for (const [id, token] of ids) {
      const actor = sheetOf(game, id);
      if (actor?.type === 'npc') list.push(groupRow({ actor, token, target: targetToken, targetActorId, map, combat, grid }));
    }
    return list.sort((a, b) => Number(!!a.block) - Number(!!b.block) || (a.meters ?? 1e9) - (b.meters ?? 1e9));
  }, [map, game.actors, combat, targetToken, targetActorId, draft.tokenIds]);

  const isOn = (r: GroupRow) => !r.block && (picked[r.actorId] ?? !r.warn);
  const optionOf = (r: GroupRow): GroupOption | undefined => r.options.find((o) => o.key === weapons[r.actorId] && !o.block) || r.options[0];
  const going = targetActorId ? rows.filter(isOn).slice(0, MAX_GROUP) : [];
  // A player's character: its player rolls the defense. NPCs: at once.
  const resolve = resolveChoice ?? targetActor?.type !== 'pc';
  const free = rows.filter((r) => !r.block);
  const allOn = free.length > 0 && free.every(isOn);

  const go = async () => {
    setBusy(true);
    try {
      const r = await send<GroupReply>('attack/group', {
        mapId: map?.id, resolve, endTurns: !!combat && endTurns,
        ...(targetToken ? { targetTokenId: targetToken.id } : { targetActorId }),
        attackers: going.map((row) => {
          const o = optionOf(row)!;
          return { actorId: row.actorId, weaponId: o.weapon.id, ...(o.fire ? { fireMode: o.fire.id } : {}) };
        }),
      });
      setReply(r);
      setPicked({});
      if (!r.attacks.length) toast(t('Nobody could attack'), 'warn');
    } catch {
      /* toast already shown */
    } finally {
      setBusy(false);
    }
  };

  const optionLabel = (o: GroupOption) => [itemLabel(o.weapon), o.fire ? t(o.fire.label) : '', o.block ? t(o.block) : ''].filter(Boolean).join(' · ');
  return (
    <Overlay title={t('Group attack')} onClose={onClose} width={780}>
      <div className="col gap-s atk-group">
        <Field label={t('Target')}>
          <Select value={target} options={targetOptions} onChange={(v) => { setTarget(v); setReply(null); setResolve(null); }} />
        </Field>
        {rows.length > 0 && (
          <div className="row spread">
            <Toggle value={allOn} onChange={(v) => setPicked(Object.fromEntries(free.map((r) => [r.actorId, v])))} label={t('Everyone who can attack')} />
            <span className="faint small">{t('{n} of {max}', { n: rows.filter(isOn).length, max: rows.length })}</span>
          </div>
        )}
        <div className="atk-group-list">
          {rows.map((r) => {
            const o = optionOf(r);
            const note = r.block || r.warn;
            return (
              <div key={r.actorId} className={'atk-group-row' + (isOn(r) ? '' : ' off')}>
                <Toggle value={isOn(r)} onChange={(v) => !r.block && setPicked({ ...picked, [r.actorId]: v })} label={r.name} />
                <span className="faint small atk-group-where">
                  {r.meters !== null ? `${r.meters} m` : ''}
                  {o?.range && !o.block ? ` · ${t(o.range.label)}${o.range.mod ? ` −${Math.abs(o.range.mod)}` : ''}` : ''}
                  {note ? <span className="atk-group-note">{r.meters !== null ? ' · ' : ''}{t(note)}</span> : null}
                </span>
                {r.options.length > 0 && o && (
                  <Select value={o.key} title={t('Weapon')} options={r.options.map((x) => ({ value: x.key, label: optionLabel(x), disabled: !!x.block }))} onChange={(k) => setWeapons({ ...weapons, [r.actorId]: k })} />
                )}
                {(() => {
                  const dry = r.options.find((x) => x.empty);
                  return dry ? <IconButton icon="⟳" title={t('Reload {weapon}', { weapon: itemLabel(dry.weapon) })} onClick={() => send('weapon/reload', { actorId: r.actorId, weaponId: dry.weapon.id, free: true }).catch(quiet)} /> : null;
                })()}
              </div>
            );
          })}
          {!rows.length && <div className="muted">{draft.tokenIds ? t('No NPC in the selection.') : t('No NPC on the other side. Select tokens on the map, then “Group attack”.')}</div>}
        </div>
        <Toggle value={resolve} onChange={setResolve} label={t('Roll the defense and the soak too')} title={t('Without options (no dodge, no Edge). The group stops when the target drops. Off: the target answers each attack.')} />
        {combat && <Toggle value={endTurns} onChange={setEndTurns} label={t('Their turns of this pass are done')} title={t('The tracker skips them until the next pass')} />}
        {reply && <GroupResult game={game} reply={reply} />}
        <div className="row spread">
          <Button variant="ghost" onClick={onClose}>{t('Close')}</Button>
          <Button variant="primary" disabled={busy || !going.length} onClick={go}>⚔ {tn(going.length, 'Attack ({n} NPC)', 'Attack ({n} NPCs)')}</Button>
        </div>
      </div>
    </Overlay>
  );
}

/** What each attack did, updated while the target answers. */
function GroupResult({ game, reply }: { game: GameView; reply: GroupReply }) {
  const attacks = reply.attacks.map((x) => (game.attacks?.list || []).find((a) => a.id === x.id)).filter((a) => !!a);
  return (
    <div className="atk-dlg-attack atk-group-result">
      {attacks.map((a) => (
        <div key={a.id} className={'atk-outcome' + (a.damage ? ' hit' : '')}>
          <b>{a.attackerName}</b> · {PENDING.has(a.status) ? t('waiting for the target’s answer') : outcomeText(a)}
        </div>
      ))}
      {reply.skipped.map((s) => (
        <div key={s.actorId} className="atk-outcome faint">
          <b>{s.name}</b> · {t('did not attack: {reason}', { reason: t(s.reason.t, s.reason.params) })}
        </div>
      ))}
    </div>
  );
}
