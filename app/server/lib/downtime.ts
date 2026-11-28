// Downtime hooks: what happens when days pass. training/advanceDays (50-training) runs every hook after its training jobs, with the
// number of days and the actors concerned (null = everyone). Modules register here at load time: natural recovery (34-heal),
// later drug and toxin effects that wear off (#60). A hook mutates ctx.state and logs; an error is logged, never thrown.
import type { ActionContext, ActorId } from '../../shared/types.ts';

/** `opts.recover`: false when the GM unticked « Rest and recover » (natural recovery skips these days). */
export type DowntimeOptions = { recover?: boolean };
export type DowntimeHook = (ctx: ActionContext, days: number, actorIds: ActorId[] | null, opts?: DowntimeOptions) => void;
export const downtimeHooks: DowntimeHook[] = [];

/** Run every downtime hook (errors logged, like combatHooks). */
export function runDowntimeHooks(ctx: ActionContext, days: number, actorIds: ActorId[] | null, opts: DowntimeOptions = {}): void {
  for (const fn of downtimeHooks) {
    try {
      fn(ctx, days, actorIds, opts);
    } catch (err) {
      console.error('[downtime] hook:', (err as Error).message);
    }
  }
}
