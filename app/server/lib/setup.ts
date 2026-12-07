// First-run setup wizard (/setup, issue #207): a server with no table at all asks, on its first visit, for the
// administrator password and the first table (name, address, starting content, language, GM password), then opens that
// table as its GM.
//
// Who may run it:
// - no administrator password yet (no SR_ADMIN_PASSWORD, nothing stored): the one-time setup code printed in the
//   server console at boot, so nobody who merely reaches the server first can claim it; the wizard sets the password;
// - an administrator password exists (SR_ADMIN_PASSWORD, or every table was deleted later): that password.
// Once a table exists the wizard is closed: GET says `needed: false` and POST refuses.
import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { I18nParams } from '../../shared/types.ts';
import { PACKS, LANGS, listMetas, getRegistry, verifyPassword, setAdminPassword } from './tables.ts';
import type { TableApi } from './tables.ts';
import { createRateLimiter, createTable } from './admin.ts';
import { errorBody } from './i18n.ts';

/** Minimum length of the administrator password chosen in the wizard (the deploy script asks for 12 too). */
export const ADMIN_PASSWORD_MIN = 12;
const ADMIN_PASSWORD_MAX = 200;
/** No 0/O, 1/I/L: the code is read from a console and typed by hand. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

let setupCode: string | null = null;

/** The wizard is open while the server has no table. */
export const setupNeeded = (): boolean => listMetas().length === 0;

/** How the wizard authenticates: 'none' = setup code, then the wizard sets the admin password. */
export type SetupAdminMode = 'env' | 'stored' | 'none';
export function setupAdminMode(): SetupAdminMode {
  if (process.env.SR_ADMIN_PASSWORD) return 'env';
  return getRegistry().adminPasswordHash ? 'stored' : 'none';
}

function newCode(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}
const normCode = (v: unknown): string => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const digest = (s: string): Buffer => crypto.createHash('sha256').update(s).digest();
function codeMatches(v: unknown): boolean {
  return !!setupCode && crypto.timingSafeEqual(digest(normCode(v)), digest(setupCode));
}

/** At boot, after the registry and the admin password: print how to finish the setup when it is needed. */
export function initSetup(port: number): void {
  if (!setupNeeded()) return;
  const url = `http://localhost:${port}/setup`;
  if (setupAdminMode() !== 'none') {
    console.log(`[setup] no table yet: open ${url} (log in with the administrator password) or /admin`);
    return;
  }
  setupCode = newCode();
  const shown = `${setupCode.slice(0, 4)}-${setupCode.slice(4)}`;
  console.log('\n  ┌────────────────────────────────────────────────────────────┐');
  console.log('  │ First start: finish the setup in your browser              │');
  console.log(`  │   ${url.padEnd(57)}│`);
  console.log(`  │ Setup code: ${shown.padEnd(47)}│`);
  console.log('  │ (new code at every start until the setup is done)          │');
  console.log('  └────────────────────────────────────────────────────────────┘\n');
}

export function registerSetupRoutes(app: Express, api: Pick<TableApi, 'openTable' | 'issueToken'>): void {
  const limiter = createRateLimiter({ max: 10, windowMs: 15 * 60 * 1000 });
  const fail = (res: Response, status: number, key: string, params?: I18nParams) => res.status(status).json(errorBody(key, params));

  app.get('/api/setup', (req: Request, res: Response) => {
    res.json({
      needed: setupNeeded(),
      admin: setupAdminMode(),
      adminPasswordMin: ADMIN_PASSWORD_MIN,
      packs: Object.entries(PACKS).filter(([id]) => id !== 'demo').map(([id, p]) => ({ id, label: p.label })),
      langs: LANGS,
    });
  });

  // { code?, adminPassword, table: { name, slug?, pack, lang, gmPassword } } → { slug, url, token } (GM session)
  app.post('/api/setup', (req: Request, res: Response) => {
    if (!setupNeeded()) return fail(res, 409, 'This server is already set up');
    const key = `setup|${req.ip}`;
    if (limiter.blocked(key)) return fail(res, 429, 'Too many attempts: try again in a few minutes');
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const mode = setupAdminMode();
    const pw = String(b.adminPassword || '');
    if (mode === 'none') {
      if (!codeMatches(b.code)) {
        limiter.fail(key);
        return fail(res, 403, 'Wrong setup code: copy it from the server console');
      }
      if (pw.length < ADMIN_PASSWORD_MIN || pw.length > ADMIN_PASSWORD_MAX) {
        return fail(res, 400, 'The administrator password must be at least {n} characters long', { n: ADMIN_PASSWORD_MIN });
      }
    } else if (!verifyPassword(pw, getRegistry().adminPasswordHash)) {
      limiter.fail(key);
      return fail(res, 403, 'Wrong administrator password');
    }
    limiter.reset(key);
    const tb = b.table && typeof b.table === 'object' ? (b.table as Record<string, unknown>) : {};
    if (tb.pack === 'demo') return fail(res, 400, 'Unknown starting content'); // the demo pack is for SR_DEMO_TABLE
    // The table first: if it is refused, nothing has changed and the wizard can be sent again.
    const made = createTable({ ...tb, hidden: false }, api);
    if (!made.ok) return fail(res, made.status, made.key, made.params);
    if (mode === 'none') setAdminPassword(pw);
    setupCode = null;
    console.log(`[setup] done: table "${made.meta.id}" created (${made.meta.pack}, ${made.meta.lang})`);
    res.json({ slug: made.meta.slug, url: `/t/${made.meta.slug}/`, token: api.issueToken(made.table, 'gm') });
  });
}
