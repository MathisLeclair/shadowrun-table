// Runner files (server/lib/runner-file.ts): move a runner, with everything this app keeps, between tables and servers.
//   downloadRunner(actor)        — GET /api/actors/:id/runner → « <name>.runner.json » (GM, or the runner's player)
//   <RunnerExportButton actor /> — that, as a button
//   isRunnerFile(json)           — a parsed file is one
//   <RunnerImportDialog />       — GM: preview; a runner already here (same runnerId) is updated (or copied), else a new
//                                  one for the chosen player; uploads the embedded images, `actor/import`
//   <RunnerUpdateButton actor />  — the runner's player: their file from another table, sent to the GM to approve
//   <RunnerRequestsPanel game />  — GM, Characters page: those requests, approve / deny
import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Badge, Button, Select, Toggle } from '../../lib/ui.tsx';
import { runnerSummary, runnerDiff, localChanges, diffIsEmpty, type RunnerDiff } from '/shared/runner-sync.ts';
import { api, send, upload, type GameView } from '../../lib/net.ts';
import { shrinkImage } from '../../lib/images.ts';
import { openSheet, toast } from '../../lib/ui-store.ts';
import { t, tn, fmtNuyen, fmtDate, metatypeLabel } from '../../lib/i18n.ts';
import { Overlay } from './common.tsx';
import { slugify } from './sheet-data.ts';
import type { Actor, RunnerRequest } from '../../../shared/types.ts';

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

/** The file's images uploaded to this table, their URLs rewritten: the file to send (without `files`). */
async function withUploads(file: RunnerFileData): Promise<Omit<RunnerFileData, 'files'>> {
  const map: Record<string, string> = {};
  for (const [url, f] of Object.entries(file.files || {})) {
    const bin = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
    // Heavy / huge images scaled down first (client/lib/images.ts): the runner stays light enough to export again.
    const img = await shrinkImage(new Blob([bin], { type: mimeOf(f.name || '') }), f.name || 'image');
    const res = await upload(new File([img.blob], img.name, { type: img.blob.type || mimeOf(img.name) }));
    map[url] = res.url;
  }
  const { files: _files, ...rest } = file;
  return rewrite(rest, map);
}

const signedN = (n: number) => (n > 0 ? `+${n}` : String(n));
const names = (list: string[]) => (list.length > 4 ? `${list.slice(0, 4).join(', ')}… (+${list.length - 4})` : list.join(', '));

/** « Karma +5 · +2,000¥ · gained: … · lost: … · 3 history entries ». */
export function DiffLine({ d }: { d: RunnerDiff }) {
  if (diffIsEmpty(d)) return <span className="faint">{t('no difference')}</span>;
  const parts = [
    d.karma || d.karmaTotal ? t('karma {k} (total {total})', { k: signedN(d.karma), total: signedN(d.karmaTotal) }) : '',
    d.nuyen ? `${d.nuyen > 0 ? '+' : '−'}${fmtNuyen(Math.abs(d.nuyen))}` : '',
    d.added.length ? t('gained: {items}', { items: names(d.added) }) : '',
    d.removed.length ? t('lost: {items}', { items: names(d.removed) }) : '',
    d.history ? tn(d.history, '{n} history entry', '{n} history entries') : '',
  ].filter(Boolean);
  return <span>{parts.join(' · ')}</span>;
}

/** What an update does: what the file brings, and the changes made here since the last sync, which it undoes. */
function UpdateChanges({ target, fileActor }: { target: Actor; fileActor: Actor }) {
  const brings = runnerDiff(runnerSummary(target), runnerSummary(fileActor));
  const here = localChanges(target);
  return (
    <div className="sh-runner-changes">
      <div className="small">
        <b>{t('The file brings')}</b> <DiffLine d={brings} />
      </div>
      {here && (
        <div className="sh-runner-conflict small">
          <b>{t('Changed here since the last sync ({date}): the update undoes it', { date: fmtDate(target.runnerSync!.at) })}</b> <DiffLine d={here} />
        </div>
      )}
    </div>
  );
}

/** GM: what the file holds; updates the runner it belongs to when it is here, else a new character for a player. */
export function RunnerImportDialog({ game, file, onClose }: { game: GameView; file: RunnerFileData; onClose: () => void }) {
  const a = file.actor;
  const match = a.runnerId ? (Object.values(game.actors || {}) as Actor[]).find((x) => x?.runnerId === a.runnerId && !x.spirit) : undefined;
  const [mode, setMode] = useState<'update' | 'new'>(match ? 'update' : 'new');
  const [force, setForce] = useState(false);
  const conflict = !!match && mode === 'update' && !!localChanges(match);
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
      const sendable = await withUploads(file);
      const res = await send<{ id: string; spirits: number }>(
        'actor/import',
        match && mode === 'update' ? { file: sendable, targetId: match.id } : { file: sendable, userId: userId || undefined, asNew: !!match },
      );
      toast(match && mode === 'update' ? t('{name} updated', { name: a.name }) : t('{name} imported', { name: a.name }), 'success');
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
          <Button variant="primary" disabled={busy || (conflict && !force)} onClick={go}>
            {busy ? t('Importing…') : match && mode === 'update' ? t('Update') : t('Import')}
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
        {match && (
          <label className="field">
            <span>{t('{name} is already on this table', { name: match.name })}</span>
            <Select
              value={mode}
              onChange={(v) => setMode(v)}
              options={[
                { value: 'update', label: t('Update {name} from the file', { name: match.name }) },
                { value: 'new', label: t('Import as a new character (a copy)') },
              ]}
            />
          </label>
        )}
        {match && mode === 'update' ? (
          <>
            <UpdateChanges target={match} fileActor={a} />
            {conflict && <Toggle value={force} onChange={setForce} label={t('Replace anyway')} />}
            <div className="faint small">{t('Kept from this table: the player, tokens, GM notes and the run log’s quest / session links. History and run log are merged.')}</div>
          </>
        ) : (
          <>
            <label className="field">
              <span>{t('Player')}</span>
              <Select value={userId} onChange={setUserId} options={[{ value: '', label: t('— nobody yet —') }, ...players.map((u) => ({ value: u.id, label: u.name }))]} />
            </label>
            <div className="faint small">{t('A new character: nothing on this table is replaced. Links to the other table’s campaign (quests, sessions) are not kept.')}</div>
          </>
        )}
      </div>
    </Overlay>
  );
}

/** Pick and parse a runner file; `onFile` gets it (non-runner files are refused with a toast). */
function useRunnerFilePicker(onFile: (f: RunnerFileData) => void): [ReactNode, () => void] {
  const ref = useRef<HTMLInputElement>(null);
  const change = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let json: unknown = null;
    try {
      json = JSON.parse(await file.text());
    } catch {}
    if (!isRunnerFile(json)) return toast(t('Not a runner file'), 'error');
    onFile(json);
  };
  return [<input ref={ref} type="file" accept=".json,application/json" hidden onChange={change} />, () => ref.current?.click()];
}

/** The runner's player: « Update from a runner file » (their runner played at another table), sent to the GM. */
export function RunnerUpdateButton({ game, actor }: { game: GameView; actor: Actor }) {
  const [file, setFile] = useState<RunnerFileData | null>(null);
  const [busy, setBusy] = useState(false);
  const [input, pick] = useRunnerFilePicker((f) => {
    if (!actor.runnerId || f.actor.runnerId !== actor.runnerId) return toast(t('This file is another runner'), 'error');
    setFile(f);
  });
  const pending = (game.runnerRequests || []).find((r) => r.actorId === actor.id && r.status === 'pending');
  const last = (game.runnerRequests || []).filter((r) => r.actorId === actor.id && r.status !== 'pending').sort((x, y) => (y.resolvedAt || 0) - (x.resolvedAt || 0))[0];
  const submit = async () => {
    if (!file) return;
    setBusy(true);
    try {
      await send('actor/importRequest', { actorId: actor.id, file: await withUploads(file) });
      toast(t('Sent to the GM for approval'), 'success');
      setFile(null);
    } catch (err) {
      toast((err as Error).message || t('Import failed'), 'error');
    }
    setBusy(false);
  };
  return (
    <>
      {input}
      {pending ? (
        <>
          <Badge color="amber">{t('runner file awaiting GM approval')}</Badge>
          <Button small variant="ghost" onClick={() => send('actor/importCancel', { requestId: pending.id }).catch(() => {})}>
            {t('Cancel request')}
          </Button>
        </>
      ) : (
        <>
          {last && <Badge color={last.status === 'approved' ? 'green' : 'red'}>{last.status === 'approved' ? t('runner file approved') : t('runner file denied')}</Badge>}
          <Button small variant="ghost" disabled={!actor.runnerId} onClick={pick} title={actor.runnerId ? t('Your runner as played at another table: the GM approves the update') : t('Export the runner once first: the file then knows which runner it is')}>
            {t('Update from a runner file')}
          </Button>
        </>
      )}
      {file && (
        <Overlay
          title={t('Update {name} from a runner file', { name: actor.name })}
          onClose={() => setFile(null)}
          width={480}
          actions={
            <>
              <Button onClick={() => setFile(null)}>{t('Cancel')}</Button>
              <Button variant="primary" disabled={busy} onClick={submit}>
                {busy ? t('Sending…') : t('Send to the GM')}
              </Button>
            </>
          }
        >
          <div className="sh-runner-import">
            <div className="muted small">{[file.from?.table ? t('From « {table} »', { table: file.from.table }) : '', file.exportedAt ? t('exported {date}', { date: fmtDate(file.exportedAt) }) : ''].filter(Boolean).join(' · ')}</div>
            <UpdateChanges target={actor} fileActor={file.actor} />
          </div>
        </Overlay>
      )}
    </>
  );
}

/** GM, Characters page: players' runner files waiting for approval. */
export function RunnerRequestsPanel({ game }: { game: GameView }) {
  const pending = (game.runnerRequests || []).filter((r): r is RunnerRequest => r.status === 'pending');
  if (!pending.length) return null;
  const resolve = (r: RunnerRequest, approve: boolean) =>
    send('actor/importResolve', { requestId: r.id, approve })
      .then(() => toast(approve ? t('{name} updated', { name: game.actors?.[r.actorId]?.name || '' }) : t('Request denied'), approve ? 'success' : 'info'))
      .catch(() => {});
  return (
    <section className="panel sh-runner-requests">
      <header className="panel-head">
        <h3>{t('Runner files awaiting approval')}</h3>
      </header>
      {pending.map((r) => (
        <div className="sh-runner-req" key={r.id}>
          <div className="grow">
            <b>{game.actors?.[r.actorId]?.name || '?'}</b>
            <span className="muted small">
              {' · '}
              {[r.userName, r.from ? t('from « {table} »', { table: r.from }) : '', fmtDate(r.ts)].filter(Boolean).join(' · ')}
            </span>
            <div className="small">
              <b>{t('The file brings')}</b> <DiffLine d={r.changes.file} />
            </div>
            {r.changes.local && (
              <div className="sh-runner-conflict small">
                <b>{t('Changed here since the last sync: the update undoes it')}</b> <DiffLine d={r.changes.local} />
              </div>
            )}
          </div>
          <div className="row gap-s">
            <Button small variant="primary" onClick={() => resolve(r, true)}>
              {t('Approve')}
            </Button>
            <Button small variant="danger" onClick={() => resolve(r, false)}>
              {t('Deny')}
            </Button>
          </div>
        </div>
      ))}
    </section>
  );
}
