// The players' investigation board (Dossiers), also the GM's « player view » preview: read-only React Flow board of
// what the GM revealed (cards at the GM's positions), tap a card to read what the runners know.
import { useEffect, useMemo, useState } from 'react';
import { ReactFlow, ReactFlowProvider, Background, Controls, MarkerType, useNodesInitialized, useReactFlow } from '@xyflow/react';
import { Badge, Button, Empty, Markdown } from '../../lib/ui.tsx';
import { t, tn } from '../../lib/i18n.ts';
import { setUI } from '../../lib/ui-store.ts';
import { REL_STATUSES, linkKindDef, nodeKindDef } from '/shared/relations.ts';
import { edgeTypes, linkOffsets, nodeTypes, type CardFlowNode, type LinkFlowEdge } from './flow.tsx';
import { boardSeenAt, boardSeenKey, playerBoardOf } from './common.tsx';
import type { GameView, PlayerRelationsView } from '../../../shared/types.ts';

/** seenAt: last visit (cards revealed after it are highlighted); -1 = no highlight (GM preview). */
function Board({ view, seenAt }: { view: PlayerRelationsView; seenAt: number }) {
  const flow = useReactFlow<CardFlowNode, LinkFlowEdge>();
  const [openId, setOpenId] = useState<string | null>(null);
  const nodes = useMemo<CardFlowNode[]>(
    () =>
      Object.values(view.nodes).map((n) => ({
        id: n.id,
        type: 'card',
        position: { x: n.x, y: n.y },
        selected: n.id === openId,
        draggable: false,
        connectable: false,
        data: { kind: n.kind, status: n.status, name: n.label, subtitle: '', image: n.image, missing: false, reveal: null, editable: false, fresh: seenAt >= 0 && n.revealedAt > seenAt },
      })),
    [view.nodes, openId, seenAt],
  );
  const edges = useMemo<LinkFlowEdge[]>(() => {
    const offsets = linkOffsets(Object.values(view.links));
    return Object.values(view.links).map((l) => {
      const def = linkKindDef(l.kind);
      return {
        id: l.id,
        type: 'link',
        source: l.from,
        target: l.to,
        focusable: false,
        data: { label: l.label || t(def.label), offset: offsets.get(l.id) || 0 },
        style: { stroke: def.color, strokeWidth: 2, strokeDasharray: def.dashed ? '6 4' : undefined },
        markerEnd: l.directed ? { type: MarkerType.ArrowClosed, color: def.color, width: 18, height: 18 } : undefined,
      };
    });
  }, [view.links]);
  const count = nodes.length;
  // Fit the view once the cards are measured, and again when cards are added or removed.
  const measured = useNodesInitialized();
  useEffect(() => {
    if (measured) flow.fitView({ padding: 0.2, maxZoom: 1.1, duration: 200 });
  }, [measured, count]);

  const open = openId ? view.nodes[openId] : undefined;
  const links = open ? Object.values(view.links).filter((l) => l.from === open.id || l.to === open.id) : [];
  return (
    <div className="rel-player">
      <ReactFlow<CardFlowNode, LinkFlowEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        onNodeClick={(_, n) => setOpenId(n.id === openId ? null : n.id)}
        onPaneClick={() => setOpenId(null)}
        deleteKeyCode={null}
        minZoom={0.1}
        maxZoom={2.5}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1.1 }}
        colorMode="dark"
        attributionPosition="top-right"
      >
        <Background gap={24} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>
      {open && (
        <div className="rel-player-card">
          <div className="rel-panel-head">
            {open.image ? <img className="rel-panel-portrait" src={open.image} alt="" /> : <span className={`rel-icon big rk-${open.kind}`}>{nodeKindDef(open.kind).icon}</span>}
            <div className="grow">
              <div className="rel-panel-title">{open.label}</div>
              <div className="small muted">
                {t(nodeKindDef(open.kind).label)}
                {open.status !== 'active' && ` · ${t(REL_STATUSES.find((s) => s.id === open.status)?.label || '')}`}
              </div>
            </div>
            <Button small variant="ghost" onClick={() => setOpenId(null)}>
              ✕
            </Button>
          </div>
          {open.body ? <Markdown text={open.body} /> : <div className="faint small">{t('Nothing more is known.')}</div>}
          {links.length > 0 && (
            <ul className="rel-link-list">
              {links.map((l) => {
                const other = view.nodes[l.from === open.id ? l.to : l.from];
                const def = linkKindDef(l.kind);
                return (
                  <li key={l.id}>
                    <button type="button" className="rel-link-item" onClick={() => other && setOpenId(other.id)}>
                      <span className="rel-swatch" style={{ background: def.color }} />
                      <span className="mono">{!l.directed ? '—' : l.from === open.id ? '→' : '←'}</span>
                      <span className="grow">{other?.label || '?'}</span>
                      <span className="small muted">{l.label || t(def.label)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** Read-only board of a player view (GM preview). */
export function PlayerBoard({ view }: { view: PlayerRelationsView }) {
  if (!Object.keys(view.nodes).length) return <div className="rel-empty"><Empty>{t('Nothing revealed to this player yet.')}</Empty></div>;
  return (
    <ReactFlowProvider>
      <Board view={view} seenAt={-1} />
    </ReactFlowProvider>
  );
}

/** Dossiers section: the player's investigation board (nothing shown until the GM reveals a first card). */
export function InvestigationBoard({ game }: { game: GameView }) {
  const view = playerBoardOf(game);
  // Cards newer than the last visit stay highlighted while the page is open; the visit is recorded at once.
  const [seenAt] = useState(() => boardSeenAt(game.me.id));
  const fresh = view ? Object.values(view.nodes).filter((n) => n.revealedAt > seenAt).length : 0;
  const latest = view ? Math.max(0, ...Object.values(view.nodes).map((n) => n.revealedAt)) : 0;
  useEffect(() => {
    if (!latest) return;
    try {
      if (latest > boardSeenAt(game.me.id)) localStorage.setItem(boardSeenKey(game.me.id), String(latest));
    } catch {}
    setUI({ handoutsReadAt: Date.now() });
  }, [latest]);
  if (!view || !Object.keys(view.nodes).length) return null;
  return (
    <section className="dos-section rel-dossier">
      <div className="row spread">
        <h3 className="dos-h">
          {t('Investigation board')} <span className="faint small">{Object.keys(view.nodes).length}</span>
        </h3>
        {fresh > 0 && <Badge color="magenta">{tn(fresh, '{n} new', 'pl::{n} new')}</Badge>}
      </div>
      <div className="rel-dossier-canvas">
        <ReactFlowProvider>
          <Board view={view} seenAt={seenAt} />
        </ReactFlowProvider>
      </div>
      <div className="faint small">{t('What your team has pieced together. Tap a card to read what you know.')}</div>
    </section>
  );
}
