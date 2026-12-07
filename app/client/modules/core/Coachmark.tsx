// Coach mark (onboarding, #206): a card pointing at an element of the page (CSS selector), placed below, above or beside
// it and kept there while the layout moves. `dim`: the rest of the page is darkened and can't be clicked (welcome
// tour); without it the card just floats next to its target (tab hints). No target found: a centered card.
// Docs: docs/modules/onboarding.md.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../../lib/ui.tsx';

const GAP = 12;
const MARGIN = 10;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function boxOf(selector: string | undefined): Box | null {
  if (!selector) return null;
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

/** Where the card goes: below, above, left or right of the target, whichever fits first; else centered. */
function place(t: Box | null, cw: number, ch: number, fallback: 'center' | 'bottom'): { left: number; top: number; side: string } {
  const vw = innerWidth;
  const vh = innerHeight;
  const clampX = (x: number) => Math.max(MARGIN, Math.min(x, vw - cw - MARGIN));
  const clampY = (y: number) => Math.max(MARGIN, Math.min(y, vh - ch - MARGIN));
  if (!t && fallback === 'bottom') return { left: clampX((vw - cw) / 2), top: clampY(vh - ch - 80), side: 'bottom' };
  if (!t) return { left: clampX((vw - cw) / 2), top: clampY((vh - ch) / 3), side: 'center' };
  const cx = t.x + t.w / 2 - cw / 2;
  const cy = t.y + t.h / 2 - ch / 2;
  if (t.y + t.h + GAP + ch <= vh - MARGIN) return { left: clampX(cx), top: t.y + t.h + GAP, side: 'below' };
  if (t.y - GAP - ch >= MARGIN) return { left: clampX(cx), top: t.y - GAP - ch, side: 'above' };
  if (t.x - GAP - cw >= MARGIN) return { left: t.x - GAP - cw, top: clampY(cy), side: 'left' };
  if (t.x + t.w + GAP + cw <= vw - MARGIN) return { left: t.x + t.w + GAP, top: clampY(cy), side: 'right' };
  return { left: clampX(cx), top: clampY(cy), side: 'center' };
}

export interface CoachmarkProps {
  /** CSS selector of the element pointed at. */
  target?: string;
  title: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  /** Darken the rest of the page and block it (tour); otherwise the card floats without a backdrop. */
  dim?: boolean;
  width?: number;
  /** No target on screen: centered (default) or near the bottom (above the phone bar). */
  fallback?: 'center' | 'bottom';
  onEscape?: () => void;
  className?: string;
}

export function Coachmark({ target, title, children, footer, dim, width = 360, fallback = 'center', onEscape, className }: CoachmarkProps) {
  const card = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [size, setSize] = useState({ w: width, h: 160 });
  // Bring the target into view once, then follow it (layout changes, scrolling, resizing) frame by frame.
  useEffect(() => {
    const el = target ? document.querySelector(target) : null;
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    let raf = 0;
    let last = '';
    const tick = () => {
      const b = boxOf(target);
      const c = card.current;
      const key = (b ? `${b.x},${b.y},${b.w},${b.h}` : '-') + (c ? `|${c.offsetWidth},${c.offsetHeight}` : '') + `|${innerWidth},${innerHeight}`;
      if (key !== last) {
        last = key;
        setBox(b);
        if (c) setSize({ w: c.offsetWidth, h: c.offsetHeight });
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [target]);
  useEffect(() => {
    if (!onEscape) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onEscape();
      }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onEscape]);
  useLayoutEffect(() => {
    card.current?.focus({ preventScroll: true });
  }, [target]);
  const pos = place(box, size.w, size.h, fallback);
  return createPortal(
    <div className={cx('onb-cm', dim && 'onb-cm-dim', !box && dim && 'onb-cm-nobox', className)}>
      {dim && box && <div className="onb-cm-hole" style={{ left: box.x - 4, top: box.y - 4, width: box.w + 8, height: box.h + 8 }} />}
      {!dim && box && <div className="onb-cm-ring" style={{ left: box.x - 3, top: box.y - 3, width: box.w + 6, height: box.h + 6 }} />}
      <div
        ref={card}
        className={cx('onb-cm-card', 'onb-cm-' + pos.side)}
        role="dialog"
        aria-modal={dim ? true : undefined}
        tabIndex={-1}
        style={{ left: pos.left, top: pos.top, width: `min(${width}px, calc(100vw - ${2 * MARGIN}px))` }}
      >
        <div className="onb-cm-title">{title}</div>
        <div className="onb-cm-body">{children}</div>
        <div className="onb-cm-foot">{footer}</div>
      </div>
    </div>,
    document.body,
  );
}
