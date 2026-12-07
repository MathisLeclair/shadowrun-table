// Player invitations (#208): pure rules shared by the server (97-invites.ts, POST /api/login) and the GM's panel.
// Docs: docs/modules/invites.md.
import type { PlayerInvite, Timestamp } from './types.ts';

/** Invitations kept per table (expired and used ones included, until deleted or pruned). */
export const MAX_INVITES = 40;
/** Logins one invite may allow. */
export const MAX_INVITE_USES = 20;
/** Lifetime choices, in hours (default: 7 days). */
export const INVITE_EXPIRY_HOURS = [24, 168, 720] as const;
export const DEFAULT_INVITE_HOURS = 168;
/** This long after its expiry date, an invite is dropped (next boot or invite creation). */
export const INVITE_PRUNE_MS = 30 * 24 * 3600 * 1000;

export type InviteStatus = 'active' | 'expired' | 'used';

export function inviteStatus(inv: Pick<PlayerInvite, 'expiresAt' | 'uses' | 'used'>, now: Timestamp): InviteStatus {
  if (inv.used >= inv.uses) return 'used';
  if (now >= inv.expiresAt) return 'expired';
  return 'active';
}

/** Hours of a new invite, clamped to 1 hour … 30 days (default 7 days). */
export function inviteHours(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_INVITE_HOURS;
  return Math.min(720, Math.max(1, n));
}

/** Logins of a new invite, clamped to 1 … MAX_INVITE_USES (default 1). */
export function inviteUses(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(MAX_INVITE_USES, n);
}

/** The link of an invite: `<base>/t/<slug>/?invite=<token>` (base without trailing slash). */
export function inviteLink(base: string, slug: string, token: string): string {
  return `${base.replace(/\/+$/, '')}/t/${encodeURIComponent(slug)}/?invite=${encodeURIComponent(token)}`;
}

/** Whether an invite is old enough to drop: INVITE_PRUNE_MS after its expiry date (used up or not). */
export function invitePrunable(inv: PlayerInvite, now: Timestamp): boolean {
  return now - inv.expiresAt > INVITE_PRUNE_MS;
}
