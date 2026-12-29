// 3D vehicle packs, table side (see docs/modules/vehicle-packs.md): the models a table may use, and their files.
// Installed from /admin (server/lib/vehicle-packs/), shared by the tables that are allowed. The view gets the models of the
// vehicles it holds (view.vehicleLooks); the whole list is asked over HTTP.
import type { Express, RequestHandler } from 'express';
import { errorBody } from '../lib/i18n.ts';
import { cleanPacksDir, onPacksChange, packFile, tablePacks } from '../lib/vehicle-packs/store.ts';
import { addVehicleLooks } from '../lib/vehicle-packs/looks.ts';
import { packExt } from '../../shared/vehicle-packs.ts';
import type { GameView, ServerModule, SessionUser, TableState } from '../../shared/types.ts';

const TYPES: Record<string, string> = { '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.json': 'application/json; charset=utf-8' };

const mod: ServerModule<Express, RequestHandler> = {
  name: 'vehicle-packs',
  filter: (view: GameView, _user: SessionUser, state: TableState) => addVehicleLooks(view, state),
  gmFilter: (view: GameView, _user: SessionUser, state: TableState) => addVehicleLooks(view, state),
  routes(app, { requireUser, tableApi }) {
    cleanPacksDir({ boot: true });
    // The new pictures reach the open pages at once.
    onPacksChange(() => {
      for (const t of tableApi.tables.values()) tableApi.scheduleTableBroadcast(t);
    });

    app.get('/api/vehicle-packs', requireUser, (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(tablePacks(req.srTable!.meta));
    });

    // The key in the address is the only access check: three.js, <img> and the browser cache need plain addresses.
    // Everything that can be wrong gives the same 404.
    app.get('/api/vehicle-packs/file/:key/:id/:rev/*', (req, res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const f = packFile(req.params.key, req.params.id, req.params.rev, (req.params as Record<string, string>)[0]);
      const missing = () => {
        res.setHeader('Cache-Control', 'no-store');
        res.status(404).json(errorBody('Not found'));
      };
      if (!f) return missing();
      const headers = {
        'Content-Type': TYPES[packExt(f.rel)] || 'text/plain; charset=utf-8',
        'Cache-Control': 'private, max-age=31536000, immutable', // new content = new address (rev)
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Referrer-Policy': 'no-referrer',
      };
      // `headers` are set by send once the file is found: an error answer must not keep them.
      res.sendFile(f.rel, { root: f.dir, cacheControl: false, dotfiles: 'deny', headers }, (err) => {
        if (!err || res.headersSent) return;
        for (const h of [...Object.keys(headers), 'ETag', 'Last-Modified', 'Accept-Ranges']) res.removeHeader(h);
        const status = (err as { status?: number }).status;
        if (status === 416) return void res.status(416).end();
        missing();
      });
    });
  },
};

export default mod;
