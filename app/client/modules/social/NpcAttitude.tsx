// NPC sheet (GM): the NPC's attitude toward the party and per-character overrides (Social Modifiers table, SR5 p. 140).
// Server: social/setAttitude (server/modules/37-social.ts). Social tests read it as the preselected attitude.
import { Button, Select } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t, tn } from '../../lib/i18n.ts';
import { ATTITUDES } from '/shared/social.ts';
import { BookRef } from '../books/BookRef.tsx';
import { openSocial, signed } from './common.tsx';
import type { Attitude, GameView } from '../../../shared/types.ts';
import './social.css';

export function NpcAttitude({ game, npcId }: { game: GameView; npcId: string }) {
  if (game.me?.role !== 'gm') return null;
  const entry = game.social?.attitudes?.[npcId];
  const base: Attitude = entry?.base || 'neutral';
  const overrides = Object.keys(entry?.byActor || {}).length;
  const pcs = Object.values(game.actors || {}).filter((a) => a.type === 'pc').sort((a, b) => a.name.localeCompare(b.name));
  const set = (attitude: Attitude | null, speakerId?: string) => send('social/setAttitude', { npcId, attitude, ...(speakerId ? { speakerId } : {}) }).catch(() => {});
  const options = ATTITUDES.map((a) => ({ value: a.id, label: `${t(a.label)} (${signed(a.value)})` }));
  return <div className="social-npc">
    <div className="row wrap gap-s">
      <span className="field-label">{t('Attitude toward the party')}</span>
      <Select value={base} onChange={(v) => set(v as Attitude)} options={options} />
      <BookRef source="SR5" page={140} />
      <span className="grow" />
      <Button small variant="ghost" onClick={() => openSocial({ targetActorId: npcId })}>💬 {t('Social test…')}</Button>
    </div>
    {pcs.length > 0 && <details className="social-npc-pcs" open={overrides > 0}>
      <summary className="small muted">{tn(overrides, '{n} character with their own attitude', '{n} characters with their own attitude')}</summary>
      {pcs.map((pc) => {
        const own = entry?.byActor?.[pc.id];
        return <div className="row gap-s" key={pc.id}>
          <span className="grow small">{pc.name}</span>
          <Select value={own || ''} onChange={(v) => set((v || null) as Attitude | null, pc.id)} options={[{ value: '', label: t('as the party ({attitude})', { attitude: t(ATTITUDES.find((a) => a.id === base)!.label) }) }, ...options]} />
        </div>;
      })}
    </details>}
  </div>;
}
