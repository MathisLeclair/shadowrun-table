// « Loot… » on an NPC (map token, initiative line, sheet): opens a loot pool (server/modules/41-loot.ts) and shows it
// in the shop's « Loot » tab. Kept apart from Loot.tsx so the map, the combat dock and the sheet import only this.
import { send } from '../../lib/net.ts';
import { toast, setUI, goTab } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';

/** GM: open a loot pool from these NPCs (empty list = an empty stash) and show it in the shop's « Loot » tab. */
export async function openLoot(actorIds: string[]): Promise<void> {
  try {
    const r = await send<{ poolId: string; lines: number }>('loot/open', { actorIds });
    setUI({ shopTab: 'loot', lootPoolId: r.poolId });
    goTab('shop');
    if (actorIds.length && !r.lines) toast(t('Nothing left to take: the pool is empty'), 'warn');
  } catch {}
}
