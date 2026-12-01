// The players' investigation board (Dossiers), also the GM's « player view » preview: the cards the GM revealed, plus
// the party's own layer — pinned leads, links they drew, where they moved cards (`relations/party*`) — when the GM
// leaves the board open: pins get a card type and a status, party links a kind and a direction, and the team keeps its
// own notes on revealed cards. Search, legend and tidy-up as on the GM board. Tap a card to read what the runners know.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, Controls, ConnectionMode, MarkerType, applyNodeChanges, useNodesInitialized, useReactFlow,
  type Connection, type NodeChange,
} from '@xyflow/react';
import { Badge, Button, Empty, Markdown, Select, TextInput, Toggle, confirmAction, cx, promptText } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { t, tn } from '../../lib/i18n.ts';
import { setUI, isNarrow } from '../../lib/ui-store.ts';
import { usePoppedOut } from '../../lib/layout-store.ts';
import { PARTY_COLORS, REL_LINK_KINDS, REL_NODE_KINDS, REL_STATUSES, cardMatches, forceLayout, freeSpot, linkKindDef, nodeKindDef } from '/shared/relations.ts';
import { MdEditor } from '../campaign/common.tsx';
import { edgeTypes, linkOffsets, nodeTypes, type CardFlowNode, type LinkFlowEdge } from './flow.tsx';
import { Legend } from './BoardTools.tsx';
import { BOARD_PANES, BoardOutPlaceholder, BoardWindowButton, boardSeenAt, boardSeenKey, playerBoardOf } from './common.tsx';
import type { GameView, PartyLink, PartyNode, PlayerRelationsView, RelLinkKind, RelNodeKind, RelStatus } from '../../../shared/types.ts';

interface BoardProps {
  view: PlayerRelationsView;
  /** Last visit (cards revealed after it are highlighted); -1 = no highlight (GM preview). */
  seenAt: number;
  /** The connected player, who may edit the party layer (null: read only, e.g. the GM preview). */
  me: { id: string } | null;
  /** Player names by user id (authors of pins and links). */
  names: Record<string, string>;
}

type Open = { type: 'card' | 'pin' | 'plink'; id: string } | null;

/** Label of a party link: its own, else its kind's ('' = a plain line). */
const partyLinkLabel = (l: Pick<PartyLink, 'label' | 'kind'>): string => l.label || (l.kind ? t(linkKindDef(l.kind).label) : '');
const statusLabel = (s: RelStatus | undefined): string => t(REL_STATUSES.find((x) => x.id === s)?.label || '');

function Board({ view, seenAt, me, names }: BoardProps) {
  const flow = useReactFlow<CardFlowNode, LinkFlowEdge>();
  const wrap = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<Open>(null);
  const editable = !!me && view.partyBoard;
  const dragging = useRef(new Set<string>());
  const [nodes, setNodes] = useState<CardFlowNode[]>([]);
  const [q, setQ] = useState('');
  const [legend, setLegend] = useState(false);
  const latest = useRef(view);
  latest.current = view;
  const notes = view.party.teamNotes || {};

  // View → cards (revealed cards and party pins). Cards being dragged keep their local position until the drag stops.
  useEffect(() => {
    setNodes((prev) => {
      const local = new Map(prev.map((n) => [n.id, n]));
      const keep = (fn: CardFlowNode) => {
        const old = local.get(fn.id);
        if (old && dragging.current.has(fn.id)) fn.position = old.position;
        if (old?.measured) fn.measured = old.measured;
        return fn;
      };
      const cards = Object.values(view.nodes).map((n) =>
        keep({
          id: n.id,
          type: 'card',
          position: { x: n.x, y: n.y },
          selected: open?.id === n.id,
          draggable: editable,
          data: {
            kind: n.kind, status: n.status, name: n.label, subtitle: notes[n.id] ? `✎ ${t('Team notes')}` : '', image: n.image, missing: false, reveal: null, editable,
            fresh: seenAt >= 0 && n.revealedAt > seenAt,
          },
        }),
      );
      const pins = Object.values(view.party.nodes).map((p) =>
        keep({
          id: p.id,
          type: 'card',
          position: { x: p.x, y: p.y },
          selected: open?.id === p.id,
          draggable: editable,
          data: {
            kind: p.kind || 'thing', status: p.status || 'active', name: p.label, image: '', missing: false, reveal: null, editable, pin: p.color, pinKind: !!p.kind,
            subtitle: [p.kind ? t(nodeKindDef(p.kind).label) : '', names[p.createdBy] || ''].filter(Boolean).join(' · '),
          },
        }),
      );
      return [...cards, ...pins];
    });
  }, [view, open, seenAt, editable, names]);

  const edges = useMemo<LinkFlowEdge[]>(() => {
    const offsets = linkOffsets([...Object.values(view.links), ...Object.values(view.party.links)]);
    const gm: LinkFlowEdge[] = Object.values(view.links).map((l) => {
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
    // The party's links stay dashed (their own guesses), in their kind's colour (amber for a plain line).
    const party: LinkFlowEdge[] = Object.values(view.party.links).map((l) => {
      const color = l.kind ? linkKindDef(l.kind).color : 'var(--amber)';
      return {
        id: l.id,
        type: 'link',
        source: l.from,
        target: l.to,
        selected: open?.id === l.id,
        data: { label: partyLinkLabel(l), offset: offsets.get(l.id) || 0 },
        style: { stroke: color, strokeWidth: open?.id === l.id ? 3 : 2, strokeDasharray: '4 4' },
        markerEnd: l.directed ? { type: MarkerType.ArrowClosed, color, width: 18, height: 18 } : undefined,
      };
    });
    return [...gm, ...party];
  }, [view.links, view.party.links, open]);

  // Search (names, pin notes): the other cards and their links fade.
  const hits = useMemo(() => {
    if (!q.trim()) return null;
    const ids = new Set<string>();
    for (const n of Object.values(view.nodes)) if (cardMatches(n.label, { subtitle: notes[n.id]?.text }, q)) ids.add(n.id);
    for (const p of Object.values(view.party.nodes)) if (cardMatches(p.label, { subtitle: p.note }, q)) ids.add(p.id);
    return ids;
  }, [q, view.nodes, view.party.nodes, notes]);
  const shownNodes = useMemo(() => (hits ? nodes.map((n) => (hits.has(n.id) ? n : { ...n, className: 'rel-faded' })) : nodes), [nodes, hits]);
  const shownEdges = useMemo(() => (hits ? edges.map((e) => (hits.has(e.source) && hits.has(e.target) ? e : { ...e, className: 'rel-faded' })) : edges), [edges, hits]);

  const openCard = (id: string) => setOpen({ type: view.party.nodes[id] ? 'pin' : 'card', id });
  const findFirst = () => {
    const first = hits && nodes.find((n) => hits.has(n.id));
    if (!first) return;
    openCard(first.id);
    flow.fitView({ nodes: [{ id: first.id }], maxZoom: 1.2, duration: 300 });
  };

  /** « Tidy up »: force layout of the whole board, saved as the party's layout (the GM board does not move). */
  const tidy = async () => {
    if (!(await confirmAction(t('Rearrange the whole board for the team? Linked cards are pulled together.')))) return;
    const v = latest.current;
    const cards = [...Object.values(v.nodes), ...Object.values(v.party.nodes)].map((c) => ({ id: c.id, x: c.x, y: c.y }));
    const pos = forceLayout(cards, [...Object.values(v.links), ...Object.values(v.party.links)]);
    const moves = Object.entries(pos).map(([id, p]) => ({ id, x: p.x, y: p.y }));
    for (let i = 0; i < moves.length; i += 200) await send('relations/partyMove', { moves: moves.slice(i, i + 200) }).catch(() => {});
    setTimeout(() => flow.fitView({ padding: 0.2, maxZoom: 1.1, duration: 300 }), 50);
  };

  const count = nodes.length;
  // Fit the view once the cards are measured, and again when cards are added or removed.
  const measured = useNodesInitialized();
  useEffect(() => {
    if (measured) flow.fitView({ padding: 0.2, maxZoom: 1.1, duration: 200 });
  }, [measured, count]);

  const onNodesChange = useCallback((changes: NodeChange<CardFlowNode>[]) => {
    setNodes((ns) => applyNodeChanges(changes.filter((c) => c.type !== 'remove' && c.type !== 'select'), ns));
  }, []);
  const onConnect = useCallback(async (c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return;
    const id = await send<string>('relations/partyAddLink', { from: c.source, to: c.target }).catch(() => null);
    if (id) setOpen({ type: 'plink', id });
  }, []);

  const addPin = async () => {
    const label = (await promptText(t('Name of the lead (a person, a place, a hunch…)?')))?.trim();
    if (!label) return;
    const r = wrap.current?.getBoundingClientRect();
    const c = r ? flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 };
    const all = [...Object.values(latest.current.nodes), ...Object.values(latest.current.party.nodes)];
    const id = await send<string>('relations/partyAddNode', { label, ...freeSpot(all, { x: c.x - 95, y: c.y - 30 }) }).catch(() => null);
    if (id) setOpen({ type: 'pin', id });
  };

  const card = open?.type === 'card' ? view.nodes[open.id] : undefined;
  const pin = open?.type === 'pin' ? view.party.nodes[open.id] : undefined;
  const plink = open?.type === 'plink' ? view.party.links[open.id] : undefined;
  const nameOf = (id: string) => view.nodes[id]?.label || view.party.nodes[id]?.label || '?';
  const cardLinks = card || pin ? [...Object.values(view.links), ...Object.values(view.party.links)].filter((l) => l.from === open!.id || l.to === open!.id) : [];
  const note = card ? notes[card.id] : undefined;
  const updateLink = (p: Record<string, unknown>) => plink && send('relations/partyUpdateLink', { linkId: plink.id, ...p }).catch(() => {});

  return (
    <div className="rel-player" ref={wrap}>
      <div className="rel-player-tools">
        {editable && (
          <Button small variant="primary" onClick={addPin}>
            {t('+ Pin a lead')}
          </Button>
        )}
        {count > 0 && (
          <>
            <input
              className="input rel-player-search"
              type="search"
              value={q}
              placeholder={t('Find a card…')}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && findFirst()}
            />
            {hits && <span className="small muted">{t('{n} found', { n: hits.size })}</span>}
            {editable && count > 1 && (
              <Button small onClick={tidy} title={t('Spread the cards: linked cards are pulled together, the others pushed apart')}>
                {t('Tidy up')}
              </Button>
            )}
            <Button small variant={legend ? 'primary' : 'ghost'} onClick={() => setLegend(!legend)}>
              {t('Legend')}
            </Button>
          </>
        )}
      </div>
      {legend && (
        <div className="rel-legend-wrap rel-player-legend">
          <Legend auto={false} />
        </div>
      )}
      <ReactFlow<CardFlowNode, LinkFlowEdge>
        nodes={shownNodes}
        edges={shownEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onConnect={onConnect}
        connectionMode={ConnectionMode.Loose}
        connectionRadius={40}
        nodesDraggable={editable}
        nodesConnectable={editable}
        elementsSelectable={false}
        onNodeClick={(_, n) => (open?.id === n.id ? setOpen(null) : openCard(n.id))}
        onEdgeClick={(_, e) => view.party.links[e.id] && setOpen({ type: 'plink', id: e.id })}
        onPaneClick={() => setOpen(null)}
        onNodeDragStart={(_, _n, dragged) => dragged.forEach((n) => dragging.current.add(n.id))}
        onNodeDragStop={(_, _n, dragged) => {
          const moves = dragged.slice(0, 200).map((n) => ({ id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y) }));
          dragged.forEach((n) => dragging.current.delete(n.id));
          if (moves.length) send('relations/partyMove', { moves }).catch(() => {});
        }}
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
      {!count && (
        <div className="rel-empty">
          <Empty>{editable ? t('Nothing here yet. Pin your leads, or wait for the GM to reveal what you found.') : t('Nothing revealed to this player yet.')}</Empty>
        </div>
      )}

      {card && (
        <div className="rel-player-card">
          <div className="rel-panel-head">
            {card.image ? <img className="rel-panel-portrait" src={card.image} alt="" /> : <span className={`rel-icon big rk-${card.kind}`}>{nodeKindDef(card.kind).icon}</span>}
            <div className="grow">
              <div className="rel-panel-title">{card.label}</div>
              <div className="small muted">
                {t(nodeKindDef(card.kind).label)}
                {card.status !== 'active' && ` · ${statusLabel(card.status)}`}
              </div>
            </div>
            <Button small variant="ghost" onClick={() => setOpen(null)} aria-label={t('Close')}>
              ✕
            </Button>
          </div>
          {card.body ? <Markdown text={card.body} /> : <div className="faint small">{t('Nothing more is known.')}</div>}
          {(editable || note) && (
            <div className="rel-team-notes">
              <div className="small muted">
                {t('Team notes')}
                {note && ` · ${t('last edited by {name}', { name: names[note.by] || '?' })}`}
              </div>
              {editable ? (
                <MdEditor
                  key={card.id}
                  value={note?.text || ''}
                  rows={3}
                  initialMode={note ? 'preview' : 'edit'}
                  placeholder={t('What the team thinks: theories, things to check… (shared with the team)')}
                  onSave={(text) => send('relations/partyNote', { cardId: card.id, text }).catch(() => {})}
                />
              ) : (
                <Markdown text={note!.text} />
              )}
            </div>
          )}
          <LinkList links={cardLinks} at={card.id} nameOf={nameOf} onOpen={openCard} />
        </div>
      )}
      {pin && (
        <PinPanel key={pin.id} pin={pin} mine={!!me && pin.createdBy === me.id} editable={editable} author={names[pin.createdBy] || ''} onClose={() => setOpen(null)}>
          <LinkList links={cardLinks} at={pin.id} nameOf={nameOf} onOpen={openCard} />
        </PinPanel>
      )}
      {plink && (
        <div className="rel-player-card">
          <div className="rel-panel-head">
            <span className="rel-swatch big rel-swatch-party" style={plink.kind ? { borderColor: linkKindDef(plink.kind).color } : undefined} />
            <div className="grow rel-panel-title">
              {nameOf(plink.from)} {plink.directed ? '→' : '—'} {nameOf(plink.to)}
            </div>
            <Button small variant="ghost" onClick={() => setOpen(null)} aria-label={t('Close')}>
              ✕
            </Button>
          </div>
          {editable && me && plink.createdBy === me.id ? (
            <>
              <Select<RelLinkKind | ''>
                value={plink.kind || ''}
                onChange={(kind) => updateLink({ kind })}
                options={[{ value: '', label: t('Plain line') }, ...REL_LINK_KINDS.map((k) => ({ value: k.id, label: t(k.label) }))]}
                aria-label={t('Kind')}
              />
              <TextInput value={plink.label} placeholder={t('What links them? (optional)')} maxLength={80} onChange={(label) => updateLink({ label })} />
              <div className="rel-acts">
                <Toggle value={!!plink.directed} onChange={(directed) => updateLink({ directed })} label={t('One-way (arrow)')} />
                {plink.directed && (
                  <Button small onClick={() => updateLink({ reverse: true })}>
                    {t('Reverse')}
                  </Button>
                )}
              </div>
              <div className="rel-panel-foot">
                <Button
                  small
                  variant="danger"
                  onClick={async () => {
                    if (await confirmAction(t('Delete this link?'))) {
                      await send('relations/partyDeleteLink', { linkId: plink.id }).catch(() => {});
                      setOpen(null);
                    }
                  }}
                >
                  {t('Delete the link')}
                </Button>
              </div>
            </>
          ) : (
            <div className="small">{partyLinkLabel(plink) || <span className="faint">{t('No label')}</span>}</div>
          )}
          <div className="faint small">{t('Drawn by {name}', { name: names[plink.createdBy] || '?' })}</div>
        </div>
      )}
    </div>
  );
}

function LinkList({ links, at, nameOf, onOpen }: { links: Array<{ id: string; from: string; to: string; label: string; kind?: string; directed?: boolean; createdBy?: string }>; at: string; nameOf: (id: string) => string; onOpen: (id: string) => void }) {
  if (!links.length) return null;
  return (
    <ul className="rel-link-list">
      {links.map((l) => {
        const other = l.from === at ? l.to : l.from;
        const def = l.kind ? linkKindDef(l.kind) : null;
        const party = !!l.createdBy;
        return (
          <li key={l.id}>
            <button type="button" className="rel-link-item" onClick={() => onOpen(other)}>
              <span className={cx('rel-swatch', party && 'rel-swatch-party')} style={def ? (party ? { borderColor: def.color } : { background: def.color }) : undefined} />
              <span className="mono">{!l.directed ? '—' : l.from === at ? '→' : '←'}</span>
              <span className="grow">{nameOf(other)}</span>
              <span className="small muted">{l.label || (def ? t(def.label) : '')}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function PinPanel({ pin, mine, editable, author, onClose, children }: { pin: PartyNode; mine: boolean; editable: boolean; author: string; onClose: () => void; children?: ReactNode }) {
  const patch = (p: Record<string, unknown>) => send('relations/partyUpdateNode', { nodeId: pin.id, patch: p }).catch(() => {});
  const canEdit = editable && mine;
  return (
    <div className="rel-player-card">
      <div className="rel-panel-head">
        <span className={cx('rel-icon big rel-pin-icon', `pc-${pin.color}`)}>{pin.kind ? nodeKindDef(pin.kind).icon : '✎'}</span>
        <div className="grow">
          {canEdit ? <TextInput value={pin.label} maxLength={80} onChange={(label) => label.trim() && patch({ label })} /> : <div className="rel-panel-title">{pin.label}</div>}
          <div className="small muted">
            {pin.kind && `${t(nodeKindDef(pin.kind).label)} · `}
            {pin.status && pin.status !== 'active' && `${statusLabel(pin.status)} · `}
            {t('Lead pinned by {name}', { name: author || '?' })}
          </div>
        </div>
        <Button small variant="ghost" onClick={onClose} aria-label={t('Close')}>
          ✕
        </Button>
      </div>
      {canEdit ? (
        <>
          <div className="rel-pin-fields">
            <Select<RelNodeKind | ''>
              value={pin.kind || ''}
              onChange={(kind) => patch({ kind })}
              options={[{ value: '', label: `✎ ${t('Lead')}` }, ...REL_NODE_KINDS.map((k) => ({ value: k.id, label: `${k.icon} ${t(k.label)}` }))]}
              aria-label={t('Kind')}
            />
            <Select<RelStatus> value={pin.status || 'active'} onChange={(status) => patch({ status })} options={REL_STATUSES.map((s) => ({ value: s.id, label: t(s.label) }))} aria-label={t('Status')} />
          </div>
          <div className="rel-acts">
            {PARTY_COLORS.map((c) => (
              <button key={c} type="button" className={cx('rel-color', `pc-${c}`, pin.color === c && 'on')} aria-label={c} aria-pressed={pin.color === c} onClick={() => patch({ color: c })} />
            ))}
          </div>
          <MdEditor value={pin.note} rows={4} initialMode={pin.note ? 'preview' : 'edit'} placeholder={t('What you suspect, where it comes from…')} onSave={(note) => patch({ note })} />
        </>
      ) : pin.note ? (
        <Markdown text={pin.note} />
      ) : null}
      {children}
      {canEdit && (
        <div className="rel-panel-foot">
          <Button
            small
            variant="danger"
            onClick={async () => {
              if (await confirmAction(t('Remove “{name}” from the board?', { name: pin.label }))) {
                await send('relations/partyDeleteNode', { nodeId: pin.id }).catch(() => {});
                onClose();
              }
            }}
          >
            {t('Remove from the board')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Read-only board of a player view (GM preview). */
export function PlayerBoard({ view, names }: { view: PlayerRelationsView; names: Record<string, string> }) {
  return (
    <ReactFlowProvider>
      <Board view={view} seenAt={-1} me={null} names={names} />
    </ReactFlowProvider>
  );
}

/** Dossiers section: the player's investigation board (shown once a card is revealed, or when the party may pin). */
/** `pane`: alone in its own window (BoardPanes.tsx): fills it. */
export function InvestigationBoard({ game, pane }: { game: GameView; pane?: boolean }) {
  const out = usePoppedOut().has(BOARD_PANES.player) && !pane;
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
  const names = useMemo(() => Object.fromEntries(Object.values(game.users || {}).map((u) => [u.id, u.name])), [game.users]);
  if (!view) return null;
  const total = Object.keys(view.nodes).length + Object.keys(view.party.nodes).length;
  if (!total && !view.partyBoard) return null;
  return (
    <section className={'dos-section rel-dossier' + (pane ? ' rel-dossier-pane' : '')}>
      <div className="row spread">
        <h3 className="dos-h">
          {t('Investigation board')} <span className="faint small">{total || ''}</span>
        </h3>
        <span className="row gap-s">
          {fresh > 0 && <Badge color="magenta">{tn(fresh, '{n} new', 'pl::{n} new')}</Badge>}
          {!isNarrow() && !out && <BoardWindowButton pane={BOARD_PANES.player} />}
        </span>
      </div>
      {out
        ? <BoardOutPlaceholder pane={BOARD_PANES.player} />
        : <div className="rel-dossier-canvas">
          <ReactFlowProvider>
            <Board view={view} seenAt={seenAt} me={{ id: game.me.id }} names={names} />
          </ReactFlowProvider>
        </div>}
      <div className="faint small">
        {view.partyBoard
          ? t('What your team has pieced together. Tap a card to read what you know and add team notes; pin your own leads and give them a type, drag a card’s knob onto another to link them, move cards around (shared with the team).')
          : t('What your team has pieced together. Tap a card to read what you know.')}
      </div>
    </section>
  );
}
