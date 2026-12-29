// /api/admin/vehicle-packs/* — 3D vehicle packs from the /admin page (server admin only): list, upload a zip (streamed
// to disk), order, tables that may use a pack, remove. Same pattern as the rulebooks (lib/books/admin-routes.ts).
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { AdminRouteOptions } from '../books/admin-routes.ts';
import { receiveToFile } from '../zip.ts';
import type { ZipError } from '../zip.ts';
import { MAX_ZIP, installPack, loadPack, orderPacks, packTmpDir, readPacks, removePack, updatePack } from './store.ts';
import type { InstalledPack } from './store.ts';

export function registerVehiclePackAdminRoutes(app: Express, { requireAdmin, fail, listMetas }: AdminRouteOptions): void {
  const packOr404 = (req: Request, res: Response): InstalledPack | undefined => {
    const p = readPacks().find((x) => x.id === req.params.id);
    if (!p) fail(res, 404, 'Pack not found');
    return p;
  };
  const view = (p: InstalledPack) => {
    const pack = loadPack(p);
    const m = pack?.manifest;
    return {
      id: p.id, name: m?.name ?? p.id, version: m?.version ?? '', author: m?.author ?? '', licence: m?.licence ?? '',
      models: m?.vehicles.length ?? 0, size: p.size, installedAt: p.installedAt, tables: p.tables, demo: p.demo,
      /** false: its files are missing on the disk. */
      present: !!pack,
      warnings: [...(pack?.warnings ?? []), ...p.warnings],
    };
  };
  const reply = () => ({
    packs: readPacks().map(view),
    tables: listMetas().map((m) => ({ id: m.id, name: m.name, archived: !!m.archived, demo: !!m.demo })),
    maxBytes: MAX_ZIP,
  });

  app.get('/api/admin/vehicle-packs', requireAdmin, (_req, res) => void res.json(reply()));

  // Body = the zip (application/octet-stream). A pack with the same id is replaced once the new one is checked.
  app.post('/api/admin/vehicle-packs/upload', requireAdmin, async (req, res) => {
    let tmp = '';
    try {
      tmp = packTmpDir();
      const zip = path.join(tmp, 'upload.zip');
      await receiveToFile(req, zip, { maxBytes: MAX_ZIP });
      const { entry, replaced } = await installPack(zip, tmp);
      const pack = view(entry);
      console.log(`[vehicle-packs] ${pack.id} ${pack.version} installed (${pack.models} models, ${pack.size} bytes)${replaced ? `, replaces ${replaced}` : ''}`);
      res.json({ pack, replaced });
    } catch (err) {
      const e = err as Partial<ZipError>; // ZipError: translatable key + params; other errors: raw text
      if (!e.i18nKey) console.error('[vehicle-packs] install failed', err);
      if (!res.headersSent) fail(res, e.status || 500, e.i18nKey || e.message || 'Upload failed', {}, e.i18nParams);
    } finally {
      if (tmp) await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  });

  // { ids: [...] }, first pack first.
  app.post('/api/admin/vehicle-packs/order', requireAdmin, (req, res) => {
    const ids: unknown = req.body?.ids;
    if (!Array.isArray(ids) || ids.length > 1000) return fail(res, 400, 'Invalid pack list');
    orderPacks(ids.map(String));
    res.json(reply());
  });

  // { tables?: 'all' | [table id], demo?: boolean }
  app.patch('/api/admin/vehicle-packs/:id', requireAdmin, (req, res) => {
    const p = packOr404(req, res);
    if (!p) return;
    const body = req.body || {};
    const patch: Partial<Pick<InstalledPack, 'tables' | 'demo'>> = {};
    if (body.tables !== undefined) {
      if (body.tables === 'all') patch.tables = 'all';
      else if (Array.isArray(body.tables)) {
        const ids = new Set(listMetas().filter((m) => !m.demo).map((m) => m.id));
        patch.tables = body.tables.map(String).filter((id: string) => ids.has(id));
      } else return fail(res, 400, 'Invalid table list');
    }
    if (body.demo !== undefined) patch.demo = body.demo === true;
    updatePack(p.id, patch);
    res.json(reply());
  });

  app.delete('/api/admin/vehicle-packs/:id', requireAdmin, (req, res) => {
    const p = packOr404(req, res);
    if (!p) return;
    if (String(req.body?.confirm || '') !== p.id) return fail(res, 400, 'Confirmation missing: type the identifier “{id}”', {}, { id: p.id });
    removePack(p.id);
    console.log(`[vehicle-packs] ${p.id} removed`);
    res.json(reply());
  });
}
