// Multi-view layout store (client only, remembered per table in this browser) and pop-out windows.
// Pure moves are in layout.ts; the UI is client/modules/core/Workspace.tsx. See docs/modules/workspace.md.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { TABLE } from './net.ts';
import { toast, setUI, type UIState } from './ui-store.ts';
import { t } from './i18n.ts';
import { DEFAULT_LAYOUT, sanitizeLayout, type Layout } from './layout.ts';

const KEY = `sr.layout.${TABLE || '_'}`;
/** Query parameter of a pop-out window: /t/<slug>/?pane=<tab id>. */
export const PANE_PARAM = 'pane';

function load(): Layout {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? sanitizeLayout(JSON.parse(raw)) : { ...DEFAULT_LAYOUT };
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

let layout: Layout = load();
const listeners = new Set<(l: Layout) => void>();

export function getLayout(): Layout {
  return layout;
}

/** Replace the layout (or patch it with a function of the current one) and remember it in this browser. */
export function setLayout(next: Layout | ((l: Layout) => Layout)) {
  const value = typeof next === 'function' ? next(layout) : next;
  if (value === layout) return;
  layout = value;
  try {
    localStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    /* blocked storage: the layout lasts until the page is reloaded */
  }
  for (const l of listeners) l(layout);
}

/** Hook: re-renders when the layout changes. */
export function useLayout(): Layout {
  const [l, set] = useState<Layout>(layout);
  useEffect(() => {
    if (layout !== l) set(layout);
    listeners.add(set);
    return () => {
      listeners.delete(set);
    };
  }, []);
  return l;
}

/** Pane id of the whole dock (all its tabs, with their tab bar) popped out as one window. */
export const DOCK_PANE = 'dock';

/** Tab shown alone in this window when it is a pop-out (?pane=<id>), else null. */
export const POPOUT_TAB: string | null = (() => {
  try {
    return new URLSearchParams(location.search).get(PANE_PARAM) || null;
  } catch {
    return null;
  }
})();

// ---------------------------------------------------------------------------
// Tabs currently popped out. Each pop-out window announces itself on a BroadcastChannel (at load, on every ping, and
// « closed » when it goes away), so the table window knows which tabs to leave out — also after its own reload.
// « closed » can be lost (window killed, crash): while tabs are out, the table window pings every few seconds and a tab
// that stops answering comes back. Pings are answered from a message event, which a hidden or minimized pop-out still
// handles at once (its timers would be throttled). Windows opened from here are also checked with w.closed.
// ---------------------------------------------------------------------------
// open / closed: a pop-out came / went · back: a pop-out gives its tab back now · close: the table window takes it back.
// ui: a UI-store patch for another window — `to` = the pop-out of that tab, null = the table window (a pop-out asking for
// a main tab it doesn't show: open a map, a quest…).
type PopMsg = { type: 'open' | 'closed' | 'back' | 'close'; tab: string } | { type: 'ping' } | { type: 'ui'; to: string | null; patch: Partial<UIState> };
const PING_MS = 3000;
const STALE_MS = 10000;

let channel: BroadcastChannel | null = null;
try {
  channel = new BroadcastChannel(`sr-popouts-${TABLE || '_'}`);
} catch {
  /* no BroadcastChannel: only windows opened from here are tracked */
}
const post = (m: PopMsg) => {
  try {
    channel?.postMessage(m);
  } catch {
    /* ignore */
  }
};

let popped: ReadonlySet<string> = new Set();
const popListeners = new Set<() => void>();
const pending = new Map<string, ReturnType<typeof setTimeout>>(); // « closed » received: drop the tab unless it reopens
const seen = new Map<string, number>(); // last « open » heard from each popped tab
const opened = new Map<string, Window>(); // windows opened from this one
let timer: ReturnType<typeof setInterval> | null = null;
// Pop-out window only: it gave its tab back (no more « open » / « closed » from it until it is reloaded).
let released = false;

function setPopped(tab: string, on: boolean) {
  const t0 = pending.get(tab);
  if (t0) clearTimeout(t0);
  pending.delete(tab);
  if (on) seen.set(tab, Date.now());
  else {
    seen.delete(tab);
    opened.delete(tab);
  }
  if (popped.has(tab) === on) return;
  const next = new Set(popped);
  if (on) next.add(tab);
  else next.delete(tab);
  popped = next;
  if (popped.size && !timer) timer = setInterval(check, PING_MS);
  for (const l of popListeners) l();
}

/** While tabs are out: bring back those whose window is gone, ping the others. */
function check() {
  const now = Date.now();
  for (const tab of popped) {
    const w = opened.get(tab);
    let closed = false;
    try {
      closed = !!w?.closed;
    } catch {
      closed = true;
    }
    if (closed || (channel && now - (seen.get(tab) || 0) > STALE_MS)) setPopped(tab, false);
  }
  if (popped.size) post({ type: 'ping' });
  else if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

if (POPOUT_TAB) {
  // Pop-out window: say which tab it shows; « closed » when it goes away (also sent on a reload, then « open » again).
  const tab = POPOUT_TAB;
  if (channel)
    channel.onmessage = (e: MessageEvent<PopMsg>) => {
      const m = e.data;
      if (m?.type === 'ping' && !released) post({ type: 'open', tab });
      else if (m?.type === 'ui' && m.to === tab) setUI(m.patch);
      else if (m?.type === 'close' && m.tab === tab) {
        // « Bring back here » from the table window. A tab the user opened by hand can't be closed by script: it stays,
        // but stops claiming the tab (until it is reloaded).
        released = true;
        window.close();
      }
    };
  post({ type: 'open', tab });
  window.addEventListener('pagehide', () => !released && post({ type: 'closed', tab }));
} else {
  // Table window: follow the pop-outs, and ask the ones already open (after a reload of this window).
  if (channel)
    channel.onmessage = (e: MessageEvent<PopMsg>) => {
      const m = e.data;
      if (m?.type === 'ui') {
        if (m.to === null) setUI(m.patch);
        return;
      }
      if (!m || m.type === 'ping' || m.type === 'close' || typeof m.tab !== 'string') return;
      if (m.type === 'open') setPopped(m.tab, true);
      else if (m.type === 'back') setPopped(m.tab, false);
      else if (!pending.has(m.tab) && popped.has(m.tab))
        // A reload of the pop-out says « closed » then « open »: wait a little so the tab doesn't flash back here.
        pending.set(
          m.tab,
          setTimeout(() => setPopped(m.tab, false), 1500),
        );
    };
  post({ type: 'ping' });
}

/**
 * In a pop-out window: give the tab back to the table window and close this one. A tab the user opened by hand can't
 * be closed by script: it turns into a table window instead.
 */
export function putBack() {
  if (!POPOUT_TAB) return;
  released = true;
  post({ type: 'back', tab: POPOUT_TAB });
  window.close();
  setTimeout(() => {
    if (!window.closed) location.href = location.pathname;
  }, 300);
}

/**
 * Hand a UI-store patch to another window of this table: the pop-out showing `to`, or the table window (null). The
 * table window is brought to the front when it can be (the browser may refuse).
 */
export function sendUI(to: string | null, patch: Partial<UIState>) {
  post({ type: 'ui', to, patch });
  if (to === null)
    try {
      window.opener?.focus();
    } catch {
      /* ignore */
    }
}

/** The tabs currently open in their own window (left out of this window). */
export function getPoppedOut(): ReadonlySet<string> {
  return popped;
}

/** Bring a popped-out tab's window to the front (reopened if this window has no handle on it). */
export function focusPopout(tab: string) {
  const w = opened.get(tab);
  try {
    if (w && !w.closed) {
      w.focus();
      return;
    }
  } catch {
    /* fall through */
  }
  popOut(tab);
}

/** Take a tab back into this window: its pop-out window closes (when the browser lets it). */
export function bringBack(tab: string) {
  post({ type: 'close', tab });
  try {
    opened.get(tab)?.close();
  } catch {
    /* ignore */
  }
  setPopped(tab, false);
}

/** Hook: the tabs currently open in their own window (left out of this window). */
export function usePoppedOut(): ReadonlySet<string> {
  return useSyncExternalStore(
    (cb) => {
      popListeners.add(cb);
      return () => {
        popListeners.delete(cb);
      };
    },
    () => popped,
  );
}

/**
 * Open a tab alone in its own browser window (can go to another screen). Same window name per tab: clicking again
 * brings the existing window back instead of opening a second one. Returns false when the browser blocked it.
 */
export function popOut(tab: string, size: { w: number; h: number } = { w: 1000, h: 760 }): boolean {
  const url = `${location.pathname}?${PANE_PARAM}=${encodeURIComponent(tab)}`;
  const w = window.open(url, `sr-pane-${TABLE || '_'}-${tab}`, `popup=yes,width=${Math.round(size.w)},height=${Math.round(size.h)}`);
  if (!w) {
    toast(t('The browser blocked the new window: allow pop-ups for this site'), 'warn', 6000);
    return false;
  }
  try {
    w.focus();
  } catch {
    /* ignore */
  }
  setPopped(tab, true);
  opened.set(tab, w);
  return true;
}
