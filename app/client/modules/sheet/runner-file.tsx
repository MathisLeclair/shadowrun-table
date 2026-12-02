// Runner files (server/lib/runner-file.ts): move a runner, with everything this app keeps, between tables and servers.
//   downloadRunner(actor)        — GET /api/actors/:id/runner → « <name>.runner.json » (GM, or the runner's player)
//   <RunnerExportButton actor /> — that, as a button
//   isRunnerFile(json)           — a parsed file is one
//   <RunnerImportDialog />       — GM: preview, pick the player, upload the embedded images, `actor/import`
import { useState } from 'react';
import { Button, Select } from '../../lib/ui.tsx';
import { api, send, upload, type GameView } from '../../lib/net.ts';
import { openSheet, toast } from '../../lib/ui-store.ts';
import { t, tn, fmtNuyen, fmtDate, metatypeLabel } from '../../lib/i18n.ts';
import { Overlay } from './common.tsx';
import { slugify } from './sheet-data.ts';
import type { Actor } from '../../../shared/types.ts';

const RUNNER_FORMAT = 'shadowrun-table/runner';

export interface RunnerFileData {
  format: string;
  version: number;
  exportedAt?: number;
  from?: { table?: string };
  actor: Actor;
  spirits?: Actor[];
  files?: Record<string, { name: string; data: string }>;
}

export const isRunnerFile = (v: unknown): v is RunnerFileData => !!v && typeof v === 'object' && (v as { format?: unknown }).format === RUNNER_FORMAT && !!(v as { actor?: unknown }).actor;

/** Download a runner file: « <name>.runner.json ». */
export async function downloadRunner(actor: { id: string; name: string }): Promise<void> {
  try {
    const data = await api(`/api/actors/${encodeURIComponent(actor.id)}/runner`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = `${slugify(actor.name)}.runner.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch (err) {
    toast((err as Error).message || t('Export failed'), 'error');
  }
}

export function RunnerExportButton({ actor, label }: { actor: { id: string; name: string }; label?: string }) {
  return (
    <Button small variant="ghost" onClick={() => downloadRunner(actor)} title={t('Everything about this runner in one file (images and bound spirits included), to import on another table or server')}>
      {label || t('Export runner')}
    </Button>
  );
}

const bytesOf = (b64: string) => Math.floor((b64.length * 3) / 4);
const mb = (n: number) => (n / 1048576).toFixed(n < 1048576 ? 2 : 1);
const mimeOf = (name: string) => ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' })[name.split('.').pop()?.toLowerCase() || ''] || 'application/octet-stream';

/** Every URL of `map` replaced in the runner's texts (portrait, notes…), on its JSON. */
function rewrite<T>(data: T, map: Record<string, string>): T {
  let s = JSON.stringify(data);
  for (const [from, to] of Object.entries(map)) s = s.split(from).join(to);
  return JSON.parse(s) as T;
}

/** GM: what the file holds, who gets the runner, then import (a new character; nothing is overwritten). */
export function RunnerImportDialog({ game, file, onClose }: { game: GameView; file: RunnerFileData; onClose: () => void }) {
  const a = file.actor;
  const players = Object.values(game.users || {}) as Array<{ id: string; name: string; characterIds?: string[] }>;
  const free = players.filter((u) => !(u.characterIds || []).some((id) => game.actors?.[id] && !(game.actors[id] as Actor).retired));
  const [userId, setUserId] = useState<string>(free.length === 1 ? free[0].id : '');
  const [busy, setBusy] = useState(false);
  const files = Object.entries(file.files || {});
  const size = files.reduce((n, [, f]) => n + bytesOf(f.data || ''), 0);
  const spirits = file.spirits || [];
  const go = async () => {
    setBusy(true);
    try {
      // The images first: each gets a URL on this table, written where the old one was.
      const map: Record<string, string> = {};
      for (const [url, f] of files) {
        const bin = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
        const res = await upload(new File([bin], f.name || 'image', { type: mimeOf(f.name || '') }));
        map[url] = res.url;
      }
      const { files: _files, ...rest } = file;
      const res = await send<{ id: string; spirits: number }>('actor/import', { file: rewrite(rest, map), userId: userId || undefined });
      toast(t('{name} imported', { name: a.name }), 'success');
      onClose();
      openSheet(res.id);
    } catch (err) {
      toast((err as Error).message || t('Import failed'), 'error');
      setBusy(false);
    }
  };
  return (
    <Overlay
      title={t('Import a runner')}
      onClose={onClose}
      width={480}
      actions={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={busy} onClick={go}>
            {busy ? t('Importing…') : t('Import')}
          </Button>
        </>
      }
    >
      <div className="sh-runner-import">
        <div className="row gap-s">
          {a.portrait && file.files?.[a.portrait] ? <img className="sh-runner-portrait" src={`data:${mimeOf(file.files[a.portrait].name)};base64,${file.files[a.portrait].data}`} alt="" /> : null}
          <div>
            <b>{a.name}</b>
            <div className="muted small">{[metatypeLabel(a.metatype), a.concept].filter(Boolean).join(' · ')}</div>
            <div className="small">
              {t('Karma {k} / {total}', { k: a.karma ?? 0, total: a.karmaTotal ?? 0 })} · {fmtNuyen(a.nuyen || 0)}
            </div>
          </div>
        </div>
        <div className="muted small">
          {[
            file.from?.table ? t('From « {table} »', { table: file.from.table }) : '',
            file.exportedAt ? t('exported {date}', { date: fmtDate(file.exportedAt) }) : '',
            spirits.length ? tn(spirits.length, '{n} bound spirit', '{n} bound spirits') : '',
            files.length ? tn(files.length, '{n} image ({mb} MB)', '{n} images ({mb} MB)', { mb: mb(size) }) : '',
            a.chummer?.xml ? t('Chummer file') : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
        <label className="field">
          <span>{t('Player')}</span>
          <Select value={userId} onChange={setUserId} options={[{ value: '', label: t('— nobody yet —') }, ...players.map((u) => ({ value: u.id, label: u.name }))]} />
        </label>
        <div className="faint small">{t('A new character: nothing on this table is replaced. Links to the other table’s campaign (quests, sessions) are not kept.')}</div>
      </div>
    </Overlay>
  );
}
