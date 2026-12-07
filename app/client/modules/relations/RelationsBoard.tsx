// GM relationship board (Campaign « Connections »): React Flow canvas of cards and links, side panel to edit the
// selection, dialog to add cards. Positions are local while dragging and saved on drag stop (relations/moveNodes).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, ConnectionMode, MarkerType, applyNodeChanges, useReactFlow, type Connection, type NodeChange } from '@xyflow/react';
import { edgeTypes, linkOffsets, nodeTypes, type CardFlowNode, type LinkFlowEdge } from './flow.tsx';
import { Button, Empty, Select, Toggle, confirmAction, cx } from '../../lib/ui.tsx';
import { setUI, toast, useUI, isNarrow } from '../../lib/ui-store.ts';
import { usePoppedOut } from '../../lib/layout-store.ts';
import { api, send } from '../../lib/net.ts';
import { t } from '../../lib/i18n.ts';
import { cardMatches, deriveLinks, forceLayout, freeSpot, linkKindDef, neighbourhood, playerRelations, revealState, type DerivedLink } from '/shared/relations.ts';
import { BOARD_PANES, BoardOutPlaceholder, BoardWindowButton, cardImage, cardMissing, cardName, refKey, refSource, relationsOf, type RelFocus, type CampaignRefKind } from './common.tsx';
import { refInfo } from '/shared/relations.ts';
import { AutoLinkPanel, LinkPanel, NodePanel } from './RelPanels.tsx';
import AddNodeModal from './AddNodeModal.tsx';
import { FilterBar, Legend, cardVisible, useBoardFilter } from './BoardTools.tsx';
import type { GameView, RelNode } from '../../../shared/types.ts';
import { PlayerBoard } from './PlayerBoard.tsx';

export type Selection = { type: 'node' | 'link' | 'auto'; id: string } | null;

// ---------------------------------------------------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------------------------------------------------
interface BoardProps {
  game: GameView;
  openCampaign: (kind: CampaignRefKind, id: string) => void;
  /** Alone in its own window (BoardPanes.tsx): fills it. */
  pane?: boolean;
}

function toFlowNode(game: GameView, n: RelNode, selected: boolean): CardFlowNode {
  return {
    id: n.id,
    type: 'card',
    position: { x: n.x, y: n.y },
    selected,
    data: {
      kind: n.kind, status: n.status, name: cardName(game, n), subtitle: n.subtitle, image: cardImage(game, n), missing: cardMissing(game, n),
      reveal: revealState(n.revealedTo), editable: true,
    },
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
  /** « Player view »: the board as this player sees it ('' = the GM board). */
  const [asPlayer, setAsPlayer] = useState('');
  const players = Object.values(game.users || {}).filter(Boolean); // view.users lists the players only
  const preview = useMemo(
    () => (asPlayer ? playerRelations(refSource(game), rel, asPlayer) : null),
    [asPlayer, rel, game.actors, game.bestiary, game.maps, game.campaign],
  );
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
    const offsets = linkOffsets(Object.values(rel.links));
    const stored: LinkFlowEdge[] = Object.values(rel.links).map((l) => {
      const def = linkKindDef(l.kind);
      const selected = sel?.type === 'link' && sel.id === l.id;
      return {
        id: l.id,
        type: 'link',
        source: l.from,
        target: l.to,
        selected,
        data: { label: l.label || t(def.label), offset: offsets.get(l.id) || 0 },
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

  /** « Export »: the board as a JSON file. */
  const exportBoard = async () => {
    try {
      const data = await api('/api/relations/export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'relations.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  /** « Import »: merge a board file (a dry run first, then the GM confirms). */
  const importFile = useRef<HTMLInputElement>(null);
  const importBoard = async (f: File | undefined) => {
    if (!f) return;
    let board: unknown;
    try {
      board = JSON.parse(await f.text());
    } catch {
      toast(t('This file is not a board (JSON) file.'), 'error');
      return;
    }
    type Report = { added: number; updated: number; linksAdded: number; linksUpdated: number; unresolved: string[]; skipped: string[] };
    const dry = await send<Report>('relations/import', { board, dryRun: true }).catch(() => null);
    if (!dry) return;
    const lines = [
      t('Import {file}: {a} new cards, {u} updated; {la} new links, {lu} updated.', { file: f.name, a: dry.added, u: dry.updated, la: dry.linksAdded, lu: dry.linksUpdated }),
      dry.unresolved.length ? t('Not found on this table (kept as free cards): {names}', { names: dry.unresolved.join(', ') }) : '',
      dry.skipped.length ? t('Left out: {n}', { n: dry.skipped.length }) : '',
      t('Nothing is revealed to players. Continue?'),
    ].filter(Boolean);
    if (!(await confirmAction(lines.join('\n')))) return;
    const done = await send<Report>('relations/import', { board }).catch(() => null);
    if (done) toast(t('Board imported: {a} new cards, {la} new links.', { a: done.added, la: done.linksAdded }), 'success');
    setTimeout(() => flow.fitView({ padding: 0.15, maxZoom: 1.2, duration: 400 }), 300);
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
    const want = relFocus.ref;
    const card = relFocus.nodeId ? rel.nodes[relFocus.nodeId] : want ? Object.values(rel.nodes).find((n) => n.ref && refKey(n.ref) === refKey(want)) : null;
    if (card) {
      setSel({ type: 'node', id: card.id });
      setCenterOn({ id: card.id, nonce: relFocus.nonce });
      return;
    }
    if (!want) return;
    const name = refInfo(refSource(game), want).name || t('(unnamed)');
    (async () => {
      if (!(await confirmAction(t('“{name}” is not on the board yet. Add it?', { name })))) return;
      const id = await send<string>('relations/addNode', { node: { ref: want, ...viewCenter() } }).catch(() => null);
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
        {!isNarrow() && <BoardWindowButton pane={BOARD_PANES.gm} />}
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
        <Button small variant="ghost" onClick={exportBoard} disabled={!count} title={t('Download the board as a JSON file')}>
          {t('Export')}
        </Button>
        <Button small variant="ghost" onClick={() => importFile.current?.click()} title={t('Merge a board file (JSON) into this board')}>
          {t('Import…')}
        </Button>
        <input
          ref={importFile}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            importBoard(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <Select<string>
          className="rel-filter-select"
          value={asPlayer}
          onChange={setAsPlayer}
          title={t('See the board as a player sees it (what you revealed to them)')}
          options={[{ value: '', label: t('GM view') }, ...players.map((u) => ({ value: u.id, label: t('Player view: {name}', { name: u.name }) }))]}
        />
        <Toggle
          value={rel.settings.partyBoard}
          onChange={(partyBoard) => send('relations/settings', { partyBoard }).catch(() => {})}
          label={t('Players can pin')}
          title={t('Players may pin their own leads, draw links and move cards on their investigation board (see it in « Player view »)')}
        />
        <Toggle
          value={rel.settings.autoLinks}
          onChange={(autoLinks) => send('relations/settings', { autoLinks }).catch(() => {})}
          label={t('Automatic links')}
          title={t('Dotted links drawn from the campaign: quests and their NPCs, maps and threads, contacts of characters')}
        />
        <span className="faint small rel-hint">{t('Drag the knob on the right of a card onto another card to link them.')}</span>
      </div>
      {preview && (
        <div className="rel-preview-note small">
          {t('Player view: what {name} sees on their investigation board (Dossiers). Read only.', { name: game.users?.[asPlayer]?.name || '?' })}
        </div>
      )}
      {preview ? (
        <div className="rel-main">
          <div className="rel-canvas">
            <PlayerBoard view={preview} names={Object.fromEntries(players.map((u) => [u.id, u.name]))} />
          </div>
        </div>
      ) : (
        <>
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
            <MiniMap pannable zoomable nodeColor={(n) => `var(--rel-${(n as CardFlowNode).data.kind})`} maskColor="rgba(11, 14, 18, 0.7)" />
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
        </>
      )}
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
  const out = usePoppedOut().has(BOARD_PANES.gm) && !props.pane;
  if (!relationsOf(props.game)) {
    return <Empty>{t('The relationship board is not loaded on the server.')}</Empty>;
  }
  if (out) return <BoardOutPlaceholder pane={BOARD_PANES.gm} />;
  return (
    <ReactFlowProvider>
      <Board {...props} />
    </ReactFlowProvider>
  );
}
