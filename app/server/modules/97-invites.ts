// Player invitations (#208): links the GM hands out (QR code on screen, copy for remote players) that open the player
// login with the name and the character filled in. This module owns state.invites (GM actions) and the GM's list of
// addresses; the invite is read by GET /api/invite and redeemed by POST /api/login (server/index.ts). An invite is not a
// session: the player still logs in (PIN included). No invites on the demo table. Docs: docs/modules/invites.md.
import crypto from 'node:crypto';
import os from 'node:os';
import { MAX_INVITES, inviteHours, invitePrunable, inviteUses } from '../../shared/invites.ts';
import type { ActionContext, ActorId, InviteHosts, PlayerInvite, ServerModule, TableState } from '../../shared/types.ts';

type CreatePayload = { name?: unknown; characterId?: unknown; hours?: unknown; uses?: unknown };
type IdPayload = { inviteId?: unknown };

const newToken = (): string => crypto.randomBytes(18).toString('base64url');
const cleanName = (v: unknown): string => String(v ?? '').trim().slice(0, 40);

export function invitesOf(state: TableState): Record<string, PlayerInvite> {
  if (!state.invites || typeof state.invites !== 'object' || Array.isArray(state.invites)) state.invites = {};
  return state.invites;
}

/** Drop invites long past their expiry date. */
function prune(state: TableState, now: number): void {
  const all = invitesOf(state);
  for (const [id, inv] of Object.entries(all)) if (invitePrunable(inv, now)) delete all[id];
}

/** Complete / repair a stored invite (old or hand-edited state); null = drop it. */
function normalize(v: unknown, id: string): PlayerInvite | null {
  if (!v || typeof v !== 'object') return null;
  const d = v as Partial<PlayerInvite>;
  if (typeof d.token !== 'string' || d.token.length < 16) return null;
  const createdAt = Number(d.createdAt) || Date.now();
  return {
    id,
    token: d.token,
    createdAt,
    expiresAt: Number(d.expiresAt) || createdAt,
    name: cleanName(d.name),
    characterId: typeof d.characterId === 'string' && d.characterId ? d.characterId : null,
    uses: inviteUses(d.uses),
    used: Math.max(0, Math.floor(Number(d.used) || 0)),
    usedBy: Array.isArray(d.usedBy) ? d.usedBy.filter((u): u is string => typeof u === 'string').slice(-50) : [],
  };
}

/** Home / office network ranges first (192.168, 10, 172.16-31), then the rest (VPN adapters, public addresses). */
function lanRank(ip: string): number {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
  if (ip.startsWith('169.254.')) return 9; // link-local: no DHCP, rarely reachable
  return 5;
}

/** This machine's LAN addresses (IPv4, not loopback): what a phone on the same network can reach, likeliest first. */
export function lanAddresses(port: number | string): string[] {
  const ips = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => !!i && i.family === 'IPv4' && !i.internal)
    .map((i) => i!.address);
  return [...new Set(ips)].sort((a, b) => lanRank(a) - lanRank(b)).map((ip) => `http://${ip}:${port}`);
}

export function inviteHosts(): InviteHosts {
  const raw = String(process.env.SR_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const publicUrl = /^https?:\/\/[^\s/]+/i.test(raw) ? raw : null;
  return { publicUrl, lan: lanAddresses(Number(process.env.PORT) || 3000) };
}

const mod: ServerModule = {
  name: 'invites',

  init(state: TableState) {
    const all = invitesOf(state);
    for (const [id, inv] of Object.entries(all)) {
      const n = normalize(inv, id);
      if (n) all[id] = n;
      else delete all[id];
    }
    prune(state, Date.now());
  },

  actions: {
    // GM: { name?, characterId?, hours? (1…720, default 168), uses? (1…20, default 1) } → { id, token }
    'invites/create': {
      handler(ctx: ActionContext, { name, characterId, hours, uses }: CreatePayload = {}) {
        if (ctx.table.demo) ctx.fail('No invitations on the demo table');
        const all = invitesOf(ctx.state);
        prune(ctx.state, ctx.now);
        if (Object.keys(all).length >= MAX_INVITES) ctx.fail('At most {max} invitations per table: delete old ones', { max: MAX_INVITES });
        let charId: ActorId | null = null;
        if (characterId !== undefined && characterId !== null && characterId !== '') {
          const a = typeof characterId === 'string' ? ctx.state.actors[characterId] : undefined;
          if (!a || a.type !== 'pc' || a.retired) ctx.fail('Character not found');
          charId = a.id;
        }
        const id = ctx.uid('inv');
        all[id] = {
          id,
          token: newToken(),
          createdAt: ctx.now,
          expiresAt: ctx.now + inviteHours(hours) * 3600 * 1000,
          name: cleanName(name),
          characterId: charId,
          uses: inviteUses(uses),
          used: 0,
          usedBy: [],
        };
        return { id, token: all[id].token };
      },
    },

    // GM: { inviteId } — the link stops working at once.
    'invites/delete': {
      handler(ctx: ActionContext, { inviteId }: IdPayload = {}) {
        const all = invitesOf(ctx.state);
        if (typeof inviteId !== 'string' || !all[inviteId]) ctx.fail('Invitation not found');
        delete all[inviteId];
        return { ok: true };
      },
    },
  },

  routes(app, { requireGM }) {
    // GM: the addresses an invite link can use (SR_PUBLIC_URL, LAN addresses); the browser adds its own origin.
    (app as { get: (p: string, ...h: unknown[]) => void }).get('/api/invite-hosts', requireGM, (_req: unknown, res: { json: (b: InviteHosts) => void }) => {
      res.json(inviteHosts());
    });
  },
};

export default mod;
