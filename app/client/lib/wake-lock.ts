// Screen Wake Lock (where the browser has it): keeps the screen on while the page is visible. Used by the table display
// (always) and by phones at the table (PhoneAlerts, the player can turn it off in « More »).
import { useEffect } from 'react';

type Lock = { release(): Promise<void> };
type WakeNav = Navigator & { wakeLock?: { request(type: 'screen'): Promise<Lock> } };

/** Keep the screen awake while `on` and the page is visible; the browser drops the lock when the tab is hidden. */
export function useWakeLock(on = true): void {
  useEffect(() => {
    const nav = navigator as WakeNav;
    if (!on || !nav.wakeLock) return;
    let lock: Lock | null = null;
    let alive = true;
    const take = () => {
      if (document.visibilityState !== 'visible') return;
      nav.wakeLock!.request('screen').then(
        (l) => {
          if (alive) lock = l;
          else l.release().catch(() => {});
        },
        () => {}
      );
    };
    take();
    document.addEventListener('visibilitychange', take); // taken again when the tab comes back
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', take);
      lock?.release().catch(() => {});
    };
  }, [on]);
}

/** Vibrate where supported (Android browsers; iOS Safari has no Vibration API). Never throws. */
export function buzz(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not allowed (no user gesture yet) or not supported */
  }
}
