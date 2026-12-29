// « 3D vehicle packs » panel of the /admin page (docs/modules/vehicle-packs.md): upload a zip, see what is installed and
// its warnings, put the packs in order (the first one that has a model for a vehicle wins), choose the tables, remove.
import { useEffect, useState } from 'react';
import { Button, Toggle, Badge, Empty, Modal, confirmAction } from '../../lib/ui.tsx';
import { uploadWithProgress } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t, tn, tIfKnown, fmtDate, fmtNumber } from '../../lib/i18n.ts';
import { fmtBytes, Progress, type UploadProgress } from './common.tsx';
import type { AdminApi, AdminPanelProps } from './types.ts';
import type { PackIssue } from '/shared/vehicle-packs.ts';

/** A pack as GET /api/admin/vehicle-packs lists it (server/lib/vehicle-packs/admin-routes.ts). */
interface AdminVehiclePack {
  id: string;
  name: string;
  version: string;
  author: string;
  licence: string;
  models: number;
  size: number;
  installedAt: number;
  tables: 'all' | string[];
  demo: boolean;
  present: boolean;
  warnings: PackIssue[];
}
interface PackTable {
  id: string;
  name: string;
  archived: boolean;
  demo: boolean;
}
interface PacksReply {
  packs: AdminVehiclePack[];
  tables: PackTable[];
  maxBytes: number;
}

function PackTables({ pack, tables, adminApi, onClose, onSaved }: { pack: AdminVehiclePack; tables: PackTable[]; adminApi: AdminApi; onClose: () => void; onSaved: (r: PacksReply) => void }) {
  const [all, setAll] = useState(pack.tables === 'all');
  const [ids, setIds] = useState<string[]>(pack.tables === 'all' ? [] : pack.tables);
  const [demo, setDemo] = useState(pack.demo);
  const [busy, setBusy] = useState(false);
  const own = tables.filter((x) => !x.demo);
  const save = async () => {
    setBusy(true);
    try {
      onSaved(await adminApi<PacksReply>(`/api/admin/vehicle-packs/${pack.id}`, { method: 'PATCH', body: { tables: all ? 'all' : ids, demo } }));
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
      setBusy(false);
    }
  };
  return (
    <Modal
      title={t('Tables that may use “{name}”', { name: pack.name })}
      width={520}
      onClose={onClose}
      actions={
        <Button variant="primary" disabled={busy} onClick={save}>
          {t('Save')}
        </Button>
      }
    >
      <div className="col">
        <Toggle value={all} onChange={setAll} label={t('Every table')} />
        {!all && (
          <div className="admin-worlds">
            {own.map((tb) => (
              <label className="admin-world" key={tb.id}>
                <input type="checkbox" checked={ids.includes(tb.id)} onChange={(e) => setIds(e.target.checked ? [...ids, tb.id] : ids.filter((x) => x !== tb.id))} />
                <span>{tb.name}</span>
                <span className="mono">{tb.id}</span>
                {tb.archived && <Badge color="amber">{t('archived')}</Badge>}
              </label>
            ))}
            {!own.length && <span className="muted small">{t('No table.')}</span>}
          </div>
        )}
        {tables.some((x) => x.demo) && (
          <>
            <Toggle value={demo} onChange={setDemo} label={t('The public demo table too')} />
            <span className="field-hint">{t('Anyone can open the demo table and download its models: only for packs you may share.')}</span>
          </>
        )}
      </div>
    </Modal>
  );
}

function UploadPack({ maxBytes, token, onDone }: { maxBytes: number; token: string; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [error, setError] = useState('');
  const submit = async () => {
    if (!file) return;
    setError('');
    if (file.size > maxBytes) return setError(t('File too large (max {size})', { size: fmtBytes(maxBytes) }));
    setProgress(0);
    try {
      const { pack, replaced } = await uploadWithProgress<{ pack: AdminVehiclePack; replaced: string | null }>('/api/admin/vehicle-packs/upload', file, {
        token,
        onProgress: (p) => setProgress(p >= 1 ? 'server' : p),
      });
      toast(
        replaced
          ? t('Pack “{name}” {version} installed (it replaces version {old})', { name: pack.name, version: pack.version, old: replaced })
          : t('Pack “{name}” {version} installed', { name: pack.name, version: pack.version }),
        'success'
      );
      setFile(null);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProgress(null);
    }
  };
  return (
    <div className="col">
      <div className="admin-file">
        <label className={'btn' + (progress !== null ? ' disabled' : '')}>
          {t('Choose a pack (.zip)')}
          <input
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            disabled={progress !== null}
            onChange={(e) => {
              setFile(e.target.files?.[0] || null);
              setError('');
              e.target.value = '';
            }}
          />
        </label>
        {file ? (
          <span className="mono small">
            {file.name} ({fmtBytes(file.size)})
          </span>
        ) : (
          <span className="muted small">{t('No file chosen')}</span>
        )}
        <span className="grow"></span>
        <Button variant="primary" disabled={!file || progress !== null} onClick={submit}>
          {t('Install')}
        </Button>
      </div>
      {progress !== null && <Progress value={progress} serverLabel={t('Checking and installing the pack…')} />}
      {error && <div className="admin-pack-error">{error}</div>}
      <span className="field-hint">{t('Max size: {size}. A new version of a pack replaces the old one and keeps its place and its tables. A pack that fails the checks changes nothing.', { size: fmtBytes(maxBytes) })}</span>
    </div>
  );
}

export default function VehiclePacksAdmin({ adminApi, token, run }: AdminPanelProps) {
  const [data, setData] = useState<PacksReply | null>(null);
  const [editing, setEditing] = useState<AdminVehiclePack | null>(null);
  const reload = () => run(async () => setData(await adminApi<PacksReply>('/api/admin/vehicle-packs')));
  useEffect(() => {
    reload();
  }, []);
  if (!data) return <Empty>{t('Loading…')}</Empty>;

  const move = (i: number, by: number) => {
    const ids = data.packs.map((p) => p.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    run(async () => setData(await adminApi<PacksReply>('/api/admin/vehicle-packs/order', { method: 'POST', body: { ids } })));
  };
  const remove = async (p: AdminVehiclePack) => {
    if (!(await confirmAction(t('Remove the pack “{name}” from the server? Vehicles then use the next pack that has a model for them, or none.', { name: p.name })))) return;
    run(async () => {
      setData(await adminApi<PacksReply>(`/api/admin/vehicle-packs/${p.id}`, { method: 'DELETE', body: { confirm: p.id } }));
      toast(t('Pack “{name}” removed', { name: p.name }), 'success');
    });
  };
  const tableNames = (p: AdminVehiclePack) => {
    const names = p.tables === 'all' ? [t('fem::all')] : p.tables.map((id) => data.tables.find((x) => x.id === id)?.name || id);
    if (p.demo && data.tables.some((x) => x.demo)) names.push(t('public demo'));
    return names.join(', ') || t('none');
  };

  return (
    <div className="col">
      {data.packs.length ? (
        <div style={{ overflowX: 'auto' }}>
          <table className="sr admin-tables">
            <thead>
              <tr>
                <th>{t('Order')}</th>
                <th>{t('models::Pack')}</th>
                <th>{t('Version')}</th>
                <th className="right">{t('Models')}</th>
                <th className="right">{t('Size')}</th>
                <th>{t('Tables')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.packs.map((p, i) => (
                <tr key={p.id}>
                  <td>
                    <div className="admin-pack-order">
                      <span className="mono">{i + 1}</span>
                      <Button small variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} title={t('Move up')} aria-label={t('Move up')}>
                        ▲
                      </Button>
                      <Button small variant="ghost" disabled={i === data.packs.length - 1} onClick={() => move(i, 1)} title={t('Move down')} aria-label={t('Move down')}>
                        ▼
                      </Button>
                    </div>
                  </td>
                  <td>
                    <div className="admin-name">
                      {p.name} <span className="mono muted small">{p.id}</span>
                    </div>
                    <div className="muted small">{[p.author, p.licence].filter(Boolean).join(' · ')}</div>
                    {!p.present && <Badge color="red">{t('Files missing: install it again')}</Badge>}
                    {p.warnings.length > 0 && (
                      <details className="admin-pack-warnings small">
                        <summary>{tn(p.warnings.length, '{n} warning', '{n} warnings')}</summary>
                        <ul>
                          {p.warnings.map((w, j) => (
                            <li key={j}>{tIfKnown(w.key, w.params)}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </td>
                  <td className="small">
                    <span className="mono">{p.version}</span>
                    <div className="muted small">{fmtDate(p.installedAt)}</div>
                  </td>
                  <td className="num-cell">{fmtNumber(p.models)}</td>
                  <td className="num-cell">{fmtBytes(p.size)}</td>
                  <td className="small">{tableNames(p)}</td>
                  <td>
                    <div className="admin-actions" style={{ minWidth: 0 }}>
                      <Button small onClick={() => setEditing(p)}>
                        {t('Tables')}
                      </Button>
                      <Button small variant="danger" onClick={() => remove(p)}>
                        {t('Remove')}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>{t('No pack installed: vehicles have no 3D model. Everything else works the same.')}</Empty>
      )}
      <p className="field-hint">{t('When several packs have a model for the same vehicle, the first one in the list supplies everything for it. Put a custom pack above another one to replace some of its models.')}</p>
      <UploadPack maxBytes={data.maxBytes} token={token} onDone={reload} />
      {editing && <PackTables pack={editing} tables={data.tables} adminApi={adminApi} onClose={() => setEditing(null)} onSaved={setData} />}
    </div>
  );
}
