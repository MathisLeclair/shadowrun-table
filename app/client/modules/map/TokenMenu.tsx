// Right-click menu parts shared by the map (MapView.tsx) and the vehicle interior window (../sheet/interior.tsx):
// the floating menu, the disposition and status chips of tokens.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { send } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { DISPO, STATUS_GLYPHS, statusText } from './renderer.ts';
import type { MapId, Token } from '../../../shared/types.ts';
import './map.css';

// Stored status values (French, shown with statusText()).
export const STATUSES = ['à terre', 'inconscient', 'mort', 'étourdi', 'en feu', 'à couvert', 'caché', 'saignement'];
/** The ones a player sets on their own token. */
export const PLAYER_STATUSES = ['à terre', 'à couvert'];
export const TORCH = { radius: 6, color: '#fff1cc' };

const quiet = () => {};
/** Change the same fields of several tokens. */
export const updateTokens = (mapId: MapId, ids: string[], patch: Record<string, unknown>) =>
  Promise.all(ids.map((tokenId) => send('maps/updateToken', { mapId, tokenId, patch }).catch(quiet)));

interface ContextMenuProps {
  /** Position in the parent, or in the window (`fixed`). */
  menu: { x: number; y: number };
  onClose: () => void;
  /** Over the whole page instead of inside the parent (a small canvas would cut the menu). */
  fixed?: boolean;
  children?: ReactNode;
}

export function ContextMenu({ menu, onClose, fixed = false, children }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  useEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const pw = fixed ? window.innerWidth : parent.clientWidth, ph = fixed ? window.innerHeight : parent.clientHeight;
    const w = el.offsetWidth, h = el.offsetHeight;
    setPos({ left: Math.max(6, Math.min(menu.x, pw - w - 6)), top: Math.max(6, Math.min(menu.y, ph - h - 6)) });
  }, [menu.x, menu.y, fixed]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const tt = setTimeout(() => window.addEventListener('pointerdown', away), 0);
    return () => {
      clearTimeout(tt);
      window.removeEventListener('pointerdown', away);
    };
  }, [onClose]);
  const box = (
    <div className={'map-menu' + (fixed ? ' fixed' : '')} ref={ref} style={{ left: pos.left + 'px', top: pos.top + 'px' }} onContextMenu={(e) => e.preventDefault()}>
      {children}
    </div>
  );
  return fixed ? createPortal(box, document.body) : box;
}

type ChipsProps = { mapId: MapId; targets: Token[] };

/** GM: the disposition of the tokens. */
export function DispositionChips({ mapId, targets }: ChipsProps) {
  return (
    <div className="map-menu-row">
      {Object.entries(DISPO).map(([k, d]) => (
        <button
          key={k}
          className={'chip' + (targets.every((tt) => tt.disposition === k) ? ' on' : '')}
          style={{ '--chip': d.color } as CSSProperties}
          onClick={() => updateTokens(mapId, targets.map((tt) => tt.id), { disposition: k })}
        >
          {t(d.label)}
        </button>
      ))}
    </div>
  );
}

/** Status toggles: on when every token has it. */
export function StatusChips({ mapId, targets, statuses }: ChipsProps & { statuses: string[] }) {
  return (
    <div className="map-menu-row">
      {statuses.map((s) => {
        const on = targets.every((tt) => (tt.status || []).includes(s));
        return (
          <button
            key={s}
            className={'chip' + (on ? ' on' : '')}
            onClick={() => targets.forEach((tt) => updateTokens(mapId, [tt.id], { status: on ? (tt.status || []).filter((v) => v !== s) : [...new Set([...(tt.status || []), s])] }))}
          >
            {STATUS_GLYPHS[s] || ''} {statusText(s)}
          </button>
        );
      })}
    </div>
  );
}
