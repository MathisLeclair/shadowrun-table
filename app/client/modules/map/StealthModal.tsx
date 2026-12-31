// Sneak dialog (map token menu « Sneak »): the sneaker's Sneaking + AGI [Physical] pool and limit, their modifiers and
// switches (visible outfit, thermal, naked…), Edge. « Sneak » sends stealth/sneak: the server rolls and the GM gets the NPC
// tokens that could notice it (StealthPrompt). Server: server/modules/26-stealth.ts; rules: shared/perception.ts.
import { useMemo, useState } from 'react';
import { Button, NumberInput, Toggle, Field } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t, tn, limitLabel } from '../../lib/i18n.ts';
import { attr } from '/shared/sr5.ts';
import { rollContext, derivedWithModifiers } from '/shared/modifiers.ts';
import { Overlay, isGM, ownsActor } from '../sheet/common.tsx';
import { previewPool } from '../sheet/RollDialog.tsx';
import { useModifiers, poolModsOf, limitOf, sourceName, loadRollToggles, saveRollToggles } from '../sheet/modifiers-ui.tsx';
import { RollModifiersPanel, switchesOf, type PanelLine } from '../sheet/RollModifiersPanel.tsx';
import { BookRef } from '../books/BookRef.tsx';
import type { Actor, GameView } from '../../../shared/types.ts';
import './map.css';

interface Props {
  game: GameView;
  mapId: string;
  tokenId: string;
  onClose: () => void;
}

export default function StealthModal({ game, mapId, tokenId, onClose }: Props) {
  const gm = isGM(game);
  const tok = (game.maps?.[mapId]?.tokens || []).find((x) => x.id === tokenId);
  const view = tok?.actorId ? game.actors?.[tok.actorId] : null;
  const actor = view && 'attributes' in view && view.attributes ? (view as Actor) : null;
  const [useSpec, setUseSpec] = useState(false);
  const [explode, setExplode] = useState(false);
  const [modifier, setModifier] = useState(0);
  const [toggles, setToggles] = useState(() => new Set<string>(actor ? loadRollToggles(actor.id) : []));
  const [ignored, setIgnored] = useState(() => new Set<string>());
  const [busy, setBusy] = useState(false);

  const prev = previewPool(actor, { skillId: 'sneaking' }, { useSpec });
  const mods = useModifiers(actor, { game });
  const dm = useMemo(() => (actor ? derivedWithModifiers(actor, mods) : null), [actor, mods]);
  const rctx = actor ? rollContext(actor, { skillId: 'sneaking' }) : {};
  const opts = { conditions: [...toggles], ignore: [...ignored], isGM: gm };
  const pm = actor ? poolModsOf(mods, rctx, opts) : { lines: [], total: 0 };
  const lim = actor ? limitOf(actor, 'physical', mods, rctx, opts) : null;
  const wounds = dm && dm.woundModifier < 0 ? dm.woundModifier : 0;
  const edgeMax = actor ? attr(actor, 'EDG') : 0;
  const canEdge = !!actor && ownsActor(game, actor.id) && (actor.edge?.current || 0) > 0;
  const total = Math.max(0, prev.pool + pm.total + modifier + wounds + (explode && canEdge ? edgeMax : 0));
  const panelLines: PanelLine[] = [...pm.lines.map((l) => ({ ...l, kind: 'pool' as const })), ...(lim?.lines || []).map((l) => ({ ...l, kind: 'limit' as const }))];
  const switches = switchesOf(panelLines);
  const setToggle = (k: string, on: boolean) => {
    const next = new Set(toggles);
    if (on) next.add(k);
    else next.delete(k);
    setToggles(next);
    if (actor) saveRollToggles(actor.id, [...next]);
  };
  const setIgnore = (id: string, off: boolean) => {
    const next = new Set(ignored);
    if (off) next.add(id);
    else next.delete(id);
    setIgnored(next);
  };

  const sneak = async () => {
    setBusy(true);
    try {
      await send('stealth/sneak', { mapId, tokenId, useSpec, explode: explode && canEdge, conditions: [...toggles], ignore: [...ignored], modifier });
      onClose();
    } catch {
      /* toast already shown */
    } finally {
      setBusy(false);
    }
  };

  return <Overlay title={t('Sneak — {name}', { name: tok?.name || actor?.name || '?' })} onClose={onClose} width={520}>
    <div className="map-stealth-modal sh-rd">
      <div className="faint small">
        {t('Sneaking + Agility [Physical], opposed by the Perception + Intuition [Mental] of the NPCs who could notice you.')}{' '}<BookRef source="SR5" page={136} />
      </div>
      {!actor && <div className="error small">{t('This token has no character sheet')}</div>}
      {actor && <RollModifiersPanel lines={panelLines} switches={switches} toggles={toggles} onToggle={setToggle} onIgnore={setIgnore} gm={gm} />}
      {actor && <div className="sh-rd-grid">
        <Field label={t('Edit')}><NumberInput value={modifier} min={-10} max={10} onChange={setModifier} /></Field>
        <div className="col gap-s">
          {prev.spec && <Toggle value={useSpec} onChange={setUseSpec} label={t('Specialization ({spec}) +2', { spec: prev.spec })} />}
          {canEdge && <Toggle value={explode} onChange={setExplode} label={t('Push the Limit (+{n} dice, rule of six) — Edge {left}/{max}', { n: edgeMax, left: actor.edge?.current ?? 0, max: edgeMax })} />}
        </div>
      </div>}
      {actor && <div className="sh-rd-breakdown">
        {prev.parts.map(([l, v], i) => <span key={i} className={'sh-rd-part' + (v < 0 ? ' bad' : '')}><span>{l}</span><b>{i > 0 && v >= 0 ? '+' : ''}{v}</b></span>)}
        {pm.lines.filter((l) => l.state === 'applied').map((l) => <span className={'sh-rd-part mod' + ((l.value ?? 0) < 0 ? ' bad' : '')} key={l.mod.id}><span>{sourceName(l.mod.source)}</span><b>{(l.value ?? 0) >= 0 ? '+' : ''}{l.value}</b></span>)}
        {modifier ? <span className="sh-rd-part"><span>{t('mod.')}</span><b>{modifier > 0 ? '+' : ''}{modifier}</b></span> : null}
        {wounds ? <span className="sh-rd-part bad"><span>{t('wounds')}</span><b>{wounds}</b></span> : null}
        {explode && canEdge ? <span className="sh-rd-part edge"><span>{t('Edge')}</span><b>+{edgeMax}</b></span> : null}
        <span className="sh-rd-total">{tn(total, '= {n} die', '= {n} dice')}</span>
        {lim && lim.total !== null && !(explode && canEdge) ? <span className="faint small">{limitLabel('physical')} {Math.max(1, lim.total)}</span> : null}
      </div>}
      {prev.impossible && <div className="error small">{t('Untrained skill: it can\'t be used by defaulting.')}</div>}
      <div className="row spread wrap">
        <span />
        <div className="row">
          <Button variant="ghost" onClick={onClose}>{t('Close')}</Button>
          <Button variant="primary" disabled={busy || !actor || total <= 0 || prev.impossible} onClick={sneak}>🥷 {t('verb::Sneak')}</Button>
        </div>
      </div>
    </div>
  </Overlay>;
}
