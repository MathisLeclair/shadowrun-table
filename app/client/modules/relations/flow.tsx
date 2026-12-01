// React Flow pieces shared by the GM board and the players' investigation board: the card, the link, and the offsets
// that fan out parallel links.
import { Handle, Position, BaseEdge, EdgeLabelRenderer, useConnection, useInternalNode, type Edge, type EdgeProps, type InternalNode, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './relations.css';
import type { CSSProperties } from 'react';
import { cx } from '../../lib/ui.tsx';
import { t } from '../../lib/i18n.ts';
import { REL_STATUSES, nodeKindDef, type DerivedLink } from '/shared/relations.ts';
import type { PartyPinColor, RelNodeKind, RelStatus } from '../../../shared/types.ts';

export type CardData = {
  kind: RelNodeKind;
  status: RelStatus;
  name: string;
  subtitle: string;
  image: string;
  /** The ref's target was deleted (GM). */
  missing: boolean;
  /** GM: who sees the card ('none' draws nothing); null on a player's board. */
  reveal: 'all' | 'some' | 'none' | null;
  /** GM board: link knob and drop zone. */
  editable: boolean;
  /** Player board: revealed since the player last looked. */
  fresh?: boolean;
  /** A lead pinned by the party (sticky note look), with its colour. */
  pin?: PartyPinColor;
  /** The party gave the pin a card type (its icon instead of the pen). */
  pinKind?: boolean;
  /** A pinned handout / news item (its icon when it has no image). */
  file?: 'handout' | 'news';
  /** A runner of the team (round portrait in the runner's colour). */
  team?: string;
};

/** Icons of pinned files. */
export const FILE_ICONS = { handout: '✉', news: '📰' } as const;
export type CardFlowNode = Node<CardData, 'card'>;
/** A stored link, or an automatic one (`derived`, drawn dotted, never stored). */
export type LinkData = { derived?: DerivedLink; label: string; offset: number };
export type LinkFlowEdge = Edge<LinkData, 'link'>;

const statusLabel = (s: string) => REL_STATUSES.find((x) => x.id === s)?.label || 'Active';

export function CardNode({ data, selected }: NodeProps<CardFlowNode>) {
  const connection = useConnection();
  const { kind, status, name, subtitle, image, missing, reveal, editable, fresh, pin, pinKind, file, team } = data;
  return (
    <div
      className={cx('rel-card', `rk-${kind}`, `rs-${status}`, selected && 'sel', fresh && 'fresh', pin && `rel-pin pc-${pin}`, team !== undefined && 'rel-team')}
      style={team ? ({ '--team': team } as CSSProperties) : undefined}
      title={subtitle ? `${name} — ${subtitle}` : name}
    >
      {/* Drop zone covering the whole card while a link is being drawn; the knob on the right starts one. */}
      {editable && <Handle type="target" position={Position.Left} className={cx('rel-drop', connection.inProgress && 'on')} isConnectableStart={false} />}
      {image ? <img className="rel-portrait" src={image} alt="" draggable={false} /> : <span className="rel-icon" aria-hidden="true">{file ? FILE_ICONS[file] : team !== undefined ? name.slice(0, 1).toUpperCase() : pin && !pinKind ? '✎' : nodeKindDef(kind).icon}</span>}
      <div className="rel-card-text">
        <div className="rel-card-name">{name}</div>
        {subtitle && <div className="rel-card-sub">{subtitle}</div>}
        {(status !== 'active' || missing) && (
          <div className="rel-card-flags">
            {status !== 'active' && <span className={cx('rel-flag', `rs-${status}`)}>{t(statusLabel(status))}</span>}
            {missing && <span className="rel-flag missing">{t('missing')}</span>}
          </div>
        )}
      </div>
      {reveal && reveal !== 'none' && (
        <span className={cx('rel-eye', reveal)} title={reveal === 'all' ? t('Revealed to all players') : t('Revealed to some players')} aria-hidden="true">
          ◉
        </span>
      )}
      {editable && <Handle type="source" position={Position.Right} className="rel-knob" title={t('Drag to another card to link them')} />}
      {!editable && (
        <>
          <Handle type="target" position={Position.Left} className="rel-hidden-handle" isConnectable={false} />
          <Handle type="source" position={Position.Right} className="rel-hidden-handle" isConnectable={false} />
        </>
      )}
    </div>
  );
}

function center(n: InternalNode) {
  const w = n.measured.width ?? 0;
  const h = n.measured.height ?? 0;
  return { x: n.internals.positionAbsolute.x + w / 2, y: n.internals.positionAbsolute.y + h / 2, w, h };
}
/** Where the segment from the card centre toward `to` leaves the card's box. */
function borderPoint(n: InternalNode, to: { x: number; y: number }) {
  const c = center(n);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (!dx && !dy) return { x: c.x, y: c.y };
  const s = Math.min(dx ? c.w / 2 / Math.abs(dx) : Infinity, dy ? c.h / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

/** A link: straight between the card borders, bent when several links join the same two cards. */
export function LinkEdge({ id, source, target, data, selected, markerEnd, style }: EdgeProps<LinkFlowEdge>) {
  const s = useInternalNode(source);
  const tn = useInternalNode(target);
  if (!s || !tn || !data) return null;
  const cs = center(s);
  const ct = center(tn);
  // Normal of the source → target line, in a direction that does not depend on which end is the source, so parallel
  // links of the same pair fan out on both sides.
  const flip = source < target ? 1 : -1;
  const len = Math.hypot(ct.x - cs.x, ct.y - cs.y) || 1;
  const nx = (-(ct.y - cs.y) / len) * flip;
  const ny = ((ct.x - cs.x) / len) * flip;
  const off = data.offset;
  const ctrl = { x: (cs.x + ct.x) / 2 + nx * off * 2, y: (cs.y + ct.y) / 2 + ny * off * 2 };
  const a = borderPoint(s, off ? ctrl : ct);
  const b = borderPoint(tn, off ? ctrl : cs);
  const path = off ? `M ${a.x} ${a.y} Q ${ctrl.x} ${ctrl.y} ${b.x} ${b.y}` : `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
  const lx = off ? 0.25 * a.x + 0.5 * ctrl.x + 0.25 * b.x : (a.x + b.x) / 2;
  const ly = off ? 0.25 * a.y + 0.5 * ctrl.y + 0.25 * b.y : (a.y + b.y) / 2;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={18} />
      {data.label && (
        <EdgeLabelRenderer>
          <div className={cx('rel-edge-label', selected && 'sel')} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, borderColor: String(style?.stroke || '') }}>
            {data.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const nodeTypes = { card: CardNode };
export const edgeTypes = { link: LinkEdge };

/** Offsets (px) that fan out links joining the same two cards: 0 when alone, else ±12, ±24… */
export function linkOffsets(links: Array<{ id: string; from: string; to: string; ts?: number; revealedAt?: number }>): Map<string, number> {
  const pairs = new Map<string, typeof links>();
  for (const l of links) {
    const key = l.from < l.to ? `${l.from}|${l.to}` : `${l.to}|${l.from}`;
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key)!.push(l);
  }
  const offsets = new Map<string, number>();
  for (const list of pairs.values()) {
    list.sort((a, b) => (a.ts || a.revealedAt || 0) - (b.ts || b.revealedAt || 0) || (a.id < b.id ? -1 : 1));
    list.forEach((l, i) => offsets.set(l.id, list.length === 1 ? 0 : (i - (list.length - 1) / 2) * 24));
  }
  return offsets;
}
