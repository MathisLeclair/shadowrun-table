// Health hooks: what other modules do when a character's health changes (10-characters syncHealth runs them), so the characters
// module does not import them. 35-gear registers the biomonitor alert (SR5 p. 450).
import type { ActionContext, Actor, HealthStatus } from '../../shared/types.ts';

/** What changed: the status before / after and the overflow boxes before / after. */
export interface HealthChange {
  was: HealthStatus | null;
  status: HealthStatus;
  wasOverflow: number;
  overflow: number;
}
export type HealthHook = (ctx: ActionContext, actor: Actor, change: HealthChange) => void;

/** Registered hooks (module code, the same for every table: no per-table data here). */
export const healthHooks: HealthHook[] = [];

/** Register a hook once (modules may be re-initialised). */
export function onHealthChange(hook: HealthHook): void {
  if (!healthHooks.includes(hook)) healthHooks.push(hook);
}

/** Run the hooks; one failing hook never breaks the damage action. */
export function runHealthHooks(ctx: ActionContext, actor: Actor, change: HealthChange): void {
  for (const h of healthHooks) {
    try {
      h(ctx, actor, change);
    } catch (err) {
      console.error('[health hook]', err);
    }
  }
}
