// « i » mark of the creator rows (skills, qualities): on hover or keyboard focus, a card rendered in a portal (fixed
// position, so a table's scroll cannot clip it), opened below the mark or above it when there is no room.
import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './skills.css'; // .cg-sk-info / .cg-sk-card

interface InfoHoverProps {
  /** Accessible name of the mark (« About Pistols »). */
  label: string;
  width?: number;
  /** Card content, rendered only while open. */
  children: () => ReactNode;
  /** Called when the card opens (lazy loading). */
  onOpen?: () => void;
}

export function InfoHover({ label, width = 320, children, onOpen }: InfoHoverProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const room = Math.min(420, window.innerHeight * 0.5);
    const up = r.bottom + room > window.innerHeight && r.top > room; // no room below: open above
    setPos({ left: Math.max(8, Math.min(r.left - 12, window.innerWidth - width - 8)), top: up ? r.top - 6 : r.bottom + 6, up });
    onOpen?.();
  };
  const hide = () => setPos(null);
  return (
    <span ref={ref} className="cg-sk-info" tabIndex={0} role="button" aria-label={label} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      i
      {pos &&
        createPortal(
          <div className={'cg-sk-card' + (pos.up ? ' up' : '')} style={{ left: pos.left, top: pos.top, width }} role="tooltip">
            {children()}
          </div>,
          document.body
        )}
    </span>
  );
}
