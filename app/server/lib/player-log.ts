// « Player » log category (GM only): a character's own state switches — wireless on / off, PAN mode (online / silent /
// offline), Matrix connection, gear on / off — and what a player does to their own sheet without a roll: item moves and
// containers, reload / load / unload, damage and healing marked by hand. Kept out of the players' log and out of the GM's « All » filter, so the GM can
// check what a character's state was and when it changed (docs/modules/dice.md « Player log »). NPCs keep their usual log lines.
import type { ActionContext, Actor, LogEntry, NewLogEntry } from '../../shared/types.ts';

/** Fields that file an entry under « Player »: added to a log entry about `actor` when it is a character (PC). */
export function playerLogTag(actor: Pick<Actor, 'type'> | null | undefined): Pick<LogEntry, 'gmOnly' | 'category'> | Record<string, never> {
  return actor?.type === 'pc' ? { gmOnly: true, category: 'player' } : {};
}

/** A « Player » entry about a character: author = the character, written by whoever switched (player or GM). */
export function playerLog(ctx: ActionContext, actor: Pick<Actor, 'name' | 'type'>, entry: NewLogEntry): LogEntry {
  return ctx.log({ kind: 'system', userId: ctx.user.id, author: actor.name, ...entry, gmOnly: true, category: 'player' });
}

/** A player (not the GM) acting on their own character: the case the « Player » log records for sheet edits. */
export function playerActs(ctx: ActionContext, actor: Pick<Actor, 'type'> | null | undefined): boolean {
  return actor?.type === 'pc' && !ctx.isGM;
}
