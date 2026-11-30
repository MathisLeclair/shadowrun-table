// GM relationship board (Campaign « Connections »): React Flow canvas of cards and links, side panel to edit the
// selection, dialog to add cards. Positions are local while dragging and saved on drag stop (relations/moveNodes).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, Handle, Position, BaseEdge, EdgeLabelRenderer, ConnectionMode, MarkerType,
  applyNodeChanges, useConnection, useInternalNode, useReactFlow,
  type Connection, type Edge, type EdgeProps, type Node, type NodeChange, type NodeProps, type InternalNode,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './relations.css';
import { Button, Empty, Toggle, confirmAction, cx } from '../../lib/ui.tsx';
import { setUI, useUI } from '../../lib/ui-store.ts';
import { send } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { REL_STATUSES, cardMatches, deriveLinks, forceLayout, freeSpot, linkKindDef, neighbourhood, nodeKindDef, type DerivedLink } from '/shared/relations.ts';
import { cardImage, cardMissing, cardName, refKey, refSource, relationsOf, type RelFocus } from './common.tsx';
import { refInfo } from '/shared/relations.ts';
import { AutoLinkPanel, LinkPanel, NodePanel } from './RelPanels.tsx';
import AddNodeModal from './AddNodeModal.tsx';
import { FilterBar, Legend, cardVisible, useBoardFilter } from './BoardTools.tsx';
import type { GameView, RelLink, RelNode } from '../../../shared/types.ts';

type CardData = { node: RelNode; name: string; image: string; missing: boolean };
type CardFlowNode = Node<CardData, 'card'>;
/** A stored link, or an automatic one (`derived`, drawn dashed, never stored). */
type LinkData = { link?: RelLink; derived?: DerivedLink; label: string; offset: number };
type LinkFlowEdge = Edge<LinkData, 'link'>;

export type Selection = { type: 'node' | 'link' | 'auto'; id: string } | null;

// ---------------------------------------------------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------------------------------------------------
function CardNode({ data, selected }: NodeProps<CardFlowNode>) {
  const connection = useConnection();
  const { node, name, image, missing } = data;
  const kind = nodeKindDef(node.kind);
  return (
    <div className={cx('rel-card', `rk-${node.kind}`, `rs-${node.status}`, selected && 'sel')} title={node.subtitle ? `${name} — ${node.subtitle}` : name}>
      {/* Drop zone covering the whole card while a link is being drawn; the knob on the right starts one. */}
      <Handle type="target" position={Position.Left} className={cx('rel-drop', connection.inProgress && 'on')} isConnectableStart={false} />
      {image ? <img className="rel-portrait" src={image} alt="" draggable={false} /> : <span className="rel-icon" aria-hidden="true">{kind.icon}</span>}
      <div className="rel-card-text">
        <div className="rel-card-name">{name}</div>
        {node.subtitle && <div className="rel-card-sub">{node.subtitle}</div>}
        {(node.status !== 'active' || missing) && (
          <div className="rel-card-flags">
            {node.status !== 'active' && <span className={cx('rel-flag', `rs-${node.status}`)}>{t(statusLabel(node.status))}</span>}
            {missing && <span className="rel-flag missing">{t('missing')}</span>}
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="rel-knob" title={t('Drag to another card to link them')} />
    </div>
  );
}
const statusLabel = (s: string) => REL_STATUSES.find((x) => x.id === s)?.label || 'Active';

// ---------------------------------------------------------------------------------------------------------------------
// Link: straight between the card borders, bent when several links join the same two cards.
// ---------------------------------------------------------------------------------------------------------------------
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

function LinkEdge({ id, source, target, data, selected, markerEnd, style }: EdgeProps<LinkFlowEdge>) {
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

const nodeTypes = { card: CardNode };
const edgeTypes = { link: LinkEdge };

// ---------------------------------------------------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------------------------------------------------
interface BoardProps {
  game: GameView;
  openCampaign: (kind: 'quest' | 'thread', id: string) => void;
}

function toFlowNode(game: GameView, n: RelNode, selected: boolean): CardFlowNode {
  return {
    id: n.id,
    type: 'card',
    position: { x: n.x, y: n.y },
    selected,
    data: { node: n, name: cardName(game, n), image: cardImage(game, n), missing: cardMissing(game, n) },
  };
}

function Board({ game, openCampaign }: BoardProps) {
  const rel = relationsOf(game)!;
  const latest = useRef(rel);
  latest.current = rel;
  const flow = useReactFlow<CardFlowNode, LinkFlowEdge>();
  const wrap = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<Selection>(null);
  const [adding, setAdding] = useState(false);
  const dragging = useRef(new Set<string>());
  const [nodes, setNodes] = useState<CardFlowNode[]>([]);

  // Server state → cards. Cards being dragged keep their local position until the drag stops.
  useEffect(() => {
    setNodes((prev) => {
      const local = new Map(prev.map((n) => [n.id, n]));
      return Object.values(rel.nodes).map((n) => {
        const fn = toFlowNode(game, n, sel?.type === 'node' && sel.id === n.id);
        const old = local.get(n.id);
        if (old && dragging.current.has(n.id)) fn.position = old.position;
        if (old?.measured) fn.measured = old.measured;
        return fn;
      });
    });
  }, [rel.nodes, game.actors, game.bestiary, game.maps, game.city, game.campaign, sel]);

  // Automatic links (quests, contacts, threads): recomputed from the campaign data, only between cards on the board.
  const derived = useMemo<DerivedLink[]>(
    () => (rel.settings.autoLinks ? deriveLinks(refSource(game), Object.values(rel.nodes), Object.values(rel.links)) : []),
    [rel.settings.autoLinks, rel.nodes, rel.links, game.actors, game.bestiary, game.campaign],
  );

  // Filters hide cards; search and focus fade the others.
  const [filter, setFilter] = useBoardFilter();
  const [legend, setLegend] = useState(false);
  const fkey = JSON.stringify([filter.hiddenKinds, filter.hideGone, filter.act, filter.tag]);
  const visible = useMemo(() => new Set(Object.values(rel.nodes).filter((n) => cardVisible(n, filter)).map((n) => n.id)), [rel.nodes, fkey]);
  const matchIds = useMemo(
    () => (filter.q.trim() ? new Set(Object.values(rel.nodes).filter((n) => visible.has(n.id) && cardMatches(cardName(game, n), n, filter.q)).map((n) => n.id)) : null),
    [rel.nodes, visible, filter.q, game.actors, game.bestiary, game.maps, game.campaign],
  );
  const focusIds = useMemo(
    () => (filter.focus && sel?.type === 'node' && rel.nodes[sel.id] ? neighbourhood([...Object.values(rel.links), ...derived], sel.id, filter.focus) : null),
    [filter.focus, sel, rel.nodes, rel.links, derived],
  );
  const lit = (id: string) => (!matchIds || matchIds.has(id)) && (!focusIds || focusIds.has(id));
  const shownNodes = useMemo(
    () => nodes.map((n) => ({ ...n, hidden: !visible.has(n.id), className: lit(n.id) ? undefined : 'rel-faded' })),
    [nodes, visible, matchIds, focusIds],
  );

  const edges = useMemo<LinkFlowEdge[]>(() => {
    // Parallel links of the same pair get offsets 0, ±1, ±2… (×24 px).
    const pairs = new Map<string, RelLink[]>();
    for (const l of Object.values(rel.links)) {
      const key = [l.from, l.to].sort().join('|');
      if (!pairs.has(key)) pairs.set(key, []);
      pairs.get(key)!.push(l);
    }
    const offsets = new Map<string, number>();
    for (const list of pairs.values()) {
      list.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
      list.forEach((l, i) => offsets.set(l.id, list.length === 1 ? 0 : (i - (list.length - 1) / 2) * 24));
    }
    const stored: LinkFlowEdge[] = Object.values(rel.links).map((l) => {
      const def = linkKindDef(l.kind);
      const selected = sel?.type === 'link' && sel.id === l.id;
      return {
        id: l.id,
        type: 'link',
        source: l.from,
        target: l.to,
        selected,
        data: { link: l, label: l.label || t(def.label), offset: offsets.get(l.id) || 0 },
        style: { stroke: def.color, strokeWidth: selected ? 3.5 : 2, strokeDasharray: def.dashed ? '6 4' : undefined },
        markerEnd: l.directed ? { type: MarkerType.ArrowClosed, color: def.color, width: 18, height: 18 } : undefined,
      };
    });
    const auto: LinkFlowEdge[] = derived.map((d) => {
      const selected = sel?.type === 'auto' && sel.id === d.id;
      return {
        id: d.id,
        type: 'link',
        source: d.from,
        target: d.to,
        selected,
        className: 'rel-auto',
        data: { derived: d, label: t(d.label.key, d.label.params), offset: 0 },
        style: { stroke: 'var(--dim)', strokeWidth: selected ? 3 : 1.5, strokeDasharray: '2 5' },
        markerEnd: d.directed ? { type: MarkerType.ArrowClosed, color: 'var(--dim)', width: 16, height: 16 } : undefined,
      };
    });
    return [...stored, ...auto];
  }, [rel.links, derived, sel, game.config]);
  const shownEdges = useMemo(
    () => edges.map((e) => (lit(e.source) && lit(e.target) ? e : { ...e, className: cx(e.className, 'rel-faded') })),
    [edges, matchIds, focusIds],
  );

  /** Enter in the search box: select and centre the first match. */
  const findFirst = () => {
    const id = matchIds && [...matchIds][0];
    const n = id && rel.nodes[id];
    if (!n) return;
    setSel({ type: 'node', id: n.id });
    flow.setCenter(n.x + 95, n.y + 30, { zoom: Math.max(flow.getZoom(), 1), duration: 400 });
  };

  /** « Tidy up »: force layout of the cards shown, saved in batches. */
  const tidy = async () => {
    const cards = Object.values(rel.nodes).filter((n) => visible.has(n.id));
    if (cards.length < 2) return;
    if (!(await confirmAction(t('Rearrange the {n} cards shown? Linked cards are pulled together.', { n: cards.length })))) return;
    const ids = new Set(cards.map((c) => c.id));
    const ls = [...Object.values(rel.links), ...derived].filter((l) => ids.has(l.from) && ids.has(l.to));
    const pos = forceLayout(cards, ls, { movable: ids });
    const moves = Object.entries(pos).map(([id, p]) => ({ id, ...p }));
    for (let i = 0; i < moves.length; i += 200) await send('relations/moveNodes', { moves: moves.slice(i, i + 200) }).catch(() => {});
    setTimeout(() => flow.fitView({ padding: 0.15, maxZoom: 1.2, duration: 400 }), 300);
  };

  // « Show on board » from another tab: select and centre the card, or offer to add it.
  const relFocus = useUI().relFocus as RelFocus | null | undefined;
  const [centerOn, setCenterOn] = useState<{ id: string; nonce: number } | null>(null);
  useEffect(() => {
    if (!relFocus) return;
    setUI({ relFocus: null });
    const card = Object.values(rel.nodes).find((n) => n.ref && refKey(n.ref) === refKey(relFocus.ref));
    if (card) {
      setSel({ type: 'node', id: card.id });
      setCenterOn({ id: card.id, nonce: relFocus.nonce });
      return;
    }
    const name = refInfo(refSource(game), relFocus.ref).name || t('(unnamed)');
    (async () => {
      if (!(await confirmAction(t('“{name}” is not on the board yet. Add it?', { name })))) return;
      const id = await send<string>('relations/addNode', { node: { ref: relFocus.ref, ...viewCenter() } }).catch(() => null);
      if (id) {
        setSel({ type: 'node', id });
        setCenterOn({ id, nonce: Date.now() });
      }
    })();
  }, [relFocus?.nonce]);
  // Centre once the card is in the state (a new card arrives with the next broadcast).
  useEffect(() => {
    const n = centerOn && rel.nodes[centerOn.id];
    if (!n) return;
    flow.setCenter(n.x + 95, n.y + 30, { zoom: Math.max(flow.getZoom(), 1), duration: 400 });
    setCenterOn(null);
  }, [centerOn, rel.nodes]);

  const onNodesChange = useCallback((changes: NodeChange<CardFlowNode>[]) => {
    // Selection and removal are driven by the server state / our own panel, not by React Flow.
    setNodes((ns) => applyNodeChanges(changes.filter((c) => c.type !== 'remove' && c.type !== 'select'), ns));
  }, []);

  const onConnect = useCallback(async (c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return;
    const id = await send<string>('relations/addLink', { link: { from: c.source, to: c.target } }).catch(() => null);
    if (id) setSel({ type: 'link', id });
  }, []);

  /** Board point at the centre of the visible area (new cards land there, slightly spread). */
  const viewCenter = () => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    const p = flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    // Cards added in a row land side by side: the latest positions come from the server state.
    return freeSpot(Object.values(latest.current.nodes), { x: p.x - 95, y: p.y - 30 });
  };

  const count = Object.keys(rel.nodes).length;
  // A selection whose card / link is gone (deleted elsewhere, or not broadcast yet) simply shows no panel.
  const selNode = sel?.type === 'node' ? rel.nodes[sel.id] : undefined;
  const selLink = sel?.type === 'link' ? rel.links[sel.id] : undefined;
  const selAuto = sel?.type === 'auto' ? derived.find((d) => d.id === sel.id) : undefined;

  return (
    <div className="rel-page">
      <div className="rel-toolbar">
        <Button variant="primary" small onClick={() => setAdding(true)}>
          {t('+ Add a card')}
        </Button>
        <Button small onClick={() => flow.fitView({ padding: 0.15, maxZoom: 1.2, duration: 300 })} disabled={!count}>
          {t('Fit to screen')}
        </Button>
        <span className="muted small">{t('{n} cards · {l} links', { n: count, l: Object.keys(rel.links).length })}</span>
        <Button small onClick={tidy} disabled={visible.size < 2} title={t('Spread the cards shown: linked cards are pulled together, the others pushed apart')}>
          {t('Tidy up')}
        </Button>
        <Button small variant={legend ? 'primary' : 'ghost'} onClick={() => setLegend(!legend)}>
          {t('Legend')}
        </Button>
        <Toggle
          value={rel.settings.autoLinks}
          onChange={(autoLinks) => send('relations/settings', { autoLinks }).catch(() => {})}
          label={t('Automatic links')}
          title={t('Dotted links drawn from the campaign: quests and their NPCs, maps and threads, contacts of characters')}
        />
        <span className="faint small rel-hint">{t('Drag the knob on the right of a card onto another card to link them.')}</span>
      </div>
      <FilterBar game={game} filter={filter} setFilter={setFilter} matches={matchIds?.size || 0} hasSelection={sel?.type === 'node'} onFind={findFirst} />
      <div className="rel-main">
        <div className="rel-canvas" ref={wrap}>
          <ReactFlow<CardFlowNode, LinkFlowEdge>
            nodes={shownNodes}
            edges={shownEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onConnect={onConnect}
            connectionMode={ConnectionMode.Loose}
            connectionRadius={40}
            onNodeClick={(_, n) => setSel({ type: 'node', id: n.id })}
            onEdgeClick={(_, e) => setSel({ type: e.data?.derived ? 'auto' : 'link', id: e.id })}
            onPaneClick={() => setSel(null)}
            onNodeDragStart={(_, _n, dragged) => dragged.forEach((n) => dragging.current.add(n.id))}
            onNodeDragStop={(_, _n, dragged) => {
              const moves = dragged.slice(0, 200).map((n) => ({ id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y) }));
              dragged.forEach((n) => dragging.current.delete(n.id));
              if (moves.length) send('relations/moveNodes', { moves }).catch(() => {});
            }}
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={null}
            minZoom={0.1}
            maxZoom={2.5}
            fitView
            fitViewOptions={{ padding: 0.15, maxZoom: 1.2 }}
            colorMode="dark"
            attributionPosition="top-right"
          >
            <Background gap={24} size={1} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor={(n) => `var(--rel-${(n as CardFlowNode).data.node.kind})`} maskColor="rgba(11, 14, 18, 0.7)" />
          </ReactFlow>
          {legend && (
            <div className="rel-legend-wrap">
              <Legend />
            </div>
          )}
          {!count && (
            <div className="rel-empty">
              <Empty>{t('No card yet. Add the people, organisations and places of your story, then link them.')}</Empty>
            </div>
          )}
        </div>
        {(selNode || selLink || selAuto) && (
          <aside className="rel-side">
            {selNode && <NodePanel key={selNode.id} game={game} node={selNode} onSelect={setSel} openCampaign={openCampaign} />}
            {selLink && <LinkPanel key={selLink.id} game={game} link={selLink} onSelect={setSel} />}
            {selAuto && <AutoLinkPanel key={selAuto.id} game={game} link={selAuto} onSelect={setSel} />}
          </aside>
        )}
      </div>
      {adding && (
        <AddNodeModal
          game={game}
          onClose={() => setAdding(false)}
          place={viewCenter}
          onAdded={(id) => setSel({ type: 'node', id })}
        />
      )}
    </div>
  );
}

export default function RelationsBoard(props: BoardProps) {
  if (!relationsOf(props.game)) {
    return <Empty>{t('The relationship board is not loaded on the server.')}</Empty>;
  }
  return (
    <ReactFlowProvider>
      <Board {...props} />
    </ReactFlowProvider>
  );
}
