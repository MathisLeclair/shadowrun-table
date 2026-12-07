// « Here it is »: scroll an element into view and flash it, once it exists (the tab showing it may still be mounting).
// Used by the command palette's openers (#210). CSS: .search-flash in modules/core/core.css.

/** Scrolls to the first element matching `selector` and flashes it; waits up to `timeoutMs` for it to appear. */
export function flashWhenReady(selector: string, timeoutMs = 2500): void {
  const until = Date.now() + timeoutMs;
  const tick = () => {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) {
      if (Date.now() < until) requestAnimationFrame(tick);
      return;
    }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('search-flash');
    void el.offsetWidth; // restart the animation
    el.classList.add('search-flash');
    setTimeout(() => el.classList.remove('search-flash'), 1800);
  };
  requestAnimationFrame(tick);
}

/** A CSS attribute selector value, quoted. */
export const attrSel = (name: string, value: string): string => `[${name}="${CSS.escape(String(value))}"]`;
