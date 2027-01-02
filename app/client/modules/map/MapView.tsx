// Live battle map for the GM and the players: movement, doors, fog of war, pings, GM tools.
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, IconButton, Select, Toggle, Badge, SearchBox, NumberInput, confirmAction, promptText } from '../../lib/ui.tsx';
import { send, useServerEvent, type GameProps } from '../../lib/net.ts';
import { useUI, setUI, openSheet, toast, isNarrow, type UIState } from '../../lib/ui-store.ts';
import { openSocial } from '../social/common.tsx';
import { openLoot } from '../shop/loot-open.ts';
import StealthModal from './StealthModal.tsx';
import { derive } from '/shared/sr5.ts';
import {
  buildGrid, findPath, pathLength, computeVisibility, createVisionContext, viewersForUser, decodeBits, orBits, isPcToken, coverBetween, wallMidpoint,
  pointSegmentDistance, type VisionContext, type CoverInfo,
} from '/shared/vision.ts';
import { LockDialog, type LockDoor } from './locks.tsx';
import { DRAW_COLORS, DRAW_WIDTHS, FILLABLE, MAX_RAW_POINTS, MAX_TEXT, canErase, type DrawPoint, type DrawingShape } from '/shared/drawings.ts';
import { MapCanvas, type MapHandlers, type MapPointerInfo } from './MapCanvas.tsx';
import { DISPO, STATUS_GLYPHS, isImageMap, lightingOptions, dispoLabel, statusText, getTileStyle, setTileStyle, type TileStyle, type MapRenderer, type MapScene, type FogMasks, type CombatMarks, type CombatLineMark, type ZoneMark, type Point } from './renderer.ts';
import { t, tk, tn, compare } from '../../lib/i18n.ts';
import { tRich, itemLabel } from '../sheet/common.tsx';
import { RollDialog } from '../sheet/RollDialog.tsx';
import { openInterior } from '../sheet/interior.tsx';
import ChaseView, { ChaseBar } from '../chase/ChaseView.tsx';
import { useEffectsLookup } from '../sheet/modifiers-ui.tsx';
import { setTarget, setAimPoint, openGroupAttack, PENDING } from '../combat/attack-common.ts';
import { cellDistance, rangeFor, rangeClass, rangeReport, PRONE_STATUS, isAreaWeapon, blastOf, blastReach, activeBlasts, TOXIN_BY_ID, type RangeReportLine } from '/shared/combat.ts';
import { sprintMeters } from '/shared/running.ts';
import { isUnarmed, isLauncherProfile, launcherRounds } from '../sheet/inventory.ts';
import type { Actor, Blast, DrawingKind, DrawingLayer, GameMap, GameView, MapDoor, MapDrawing, Template, Token, ViewActor, Weapon, WallDoor, DoorState } from '../../../shared/types.ts';
import './map.css';

void rangeFor; // imported by the original module (kept for parity), unused

// Stored status values (French, shown with statusText()).
const STATUSES = ['à terre', 'inconscient', 'mort', 'étourdi', 'en feu', 'à couvert', 'caché', 'saignement'];
const DOOR_LABEL: Record<string, string> = { open: tk('fem::Open'), closed: tk('Closed'), locked: tk('Locked') };
const doorLabel = (s: string | undefined) => (s && DOOR_LABEL[s] ? t(DOOR_LABEL[s]) : '');
const NEXT_DOOR_STATE: Record<string, DoorState> = { open: 'closed', closed: 'locked', locked: 'open' };
const TORCH = { radius: 6, color: '#fff1cc' };

/** Full sheet (not an NPC stub). */
const hasSheet = (a: ViewActor | undefined | null): a is Actor => !!a && 'attributes' in a && !!a.attributes;

/** Per-browser display preference (localStorage may be unavailable). */
function usePref(key: string, def: boolean): [boolean, (next: boolean) => void] {
  const [v, setV] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? def : raw === '1';
    } catch {
      return def;
    }
  });
  const set = (next: boolean) => {
    setV(next);
    try { localStorage.setItem(key, next ? '1' : '0'); } catch {}
  };
  return [v, set];
}

/** Cells a player knows (explored ∪ visible) or null when fog is off. */
function decodeFog(map: GameMap, userId: string): FogMasks | null {
  const n = map.width * map.height;
  if (map.fog === false) return null;
  const visible = decodeBits(map.visible, n);
  const explored = decodeBits(map.explored?.[userId], n);
  orBits(explored, visible);
  return { visible, explored };
}

/** GM preview: the map as players see it (secret doors as walls, no GM data). */
function playerSideMap(map: GameMap): GameMap {
  const secret = new Set((map.doors || []).filter((d) => d.kind === 'secret' && d.state !== 'open').map((d) => d.y * map.width + d.x));
  return {
    ...map,
    tiles: secret.size ? map.tiles.map((row, y) => row.replace(/./g, (ch, x: number) => (secret.has(y * map.width + x) ? '#' : ch))) : map.tiles,
    doors: (map.doors || []).filter((d) => !secret.has(d.y * map.width + d.x)).map((d) => (d.state === 'locked' ? { ...d, state: 'closed' } : d)),
    // segment doors: closed secret ones become plain walls, locked shows as closed (same as the server filter)
    walls: (map.walls || []).map((w) => {
      if (!w.door) return w;
      if (w.door.kind === 'secret' && w.door.state !== 'open') return { ...w, door: null };
      return { ...w, door: { ...w.door, kind: 'door', state: w.door.state === 'locked' ? 'closed' : w.door.state } };
    }),
    notes: [],
    drawings: (map.drawings || []).filter((d) => d.layer === 'party'),
    regions: (map.regions || []).filter((r) => !r.gmOnly),
    lights: (map.lights || []).filter((l) => l.on !== false),
  };
}

/** Weapon offered by the target banner: a grenade for an aimed point, melee within 2 m, else the first ready ranged weapon. */
function defaultWeapon(actor: ViewActor | undefined | null, meters: number | null, grenade: boolean): Weapon | null {
  const ready = ((hasSheet(actor) && actor.weapons) || []).filter((w) => w && (w.equipped !== false || isUnarmed(w)));
  if (grenade) {
    const g = ready.find((w) => isAreaWeapon(w) && !isLauncherProfile(w));
    if (g) return g;
  }
  const melee = ready.filter((w) => w.kind === 'melee');
  const ranged = ready.filter((w) => w.kind !== 'melee' && !isAreaWeapon(w));
  if (meters !== null && meters <= 2 && melee.length) return melee.find((w) => !isUnarmed(w)) || melee[0];
  return ranged[0] || melee[0] || null;
}

/** Label under a blast marker: the cloud kind (smoke, gas + toxin, flash-pak) and the scatter. */
function blastLabel(b: Pick<Blast, 'effect' | 'toxinId' | 'scattered' | 'meters'>): string | null {
  const kind = b.effect === 'smoke' ? t('smoke') : b.effect === 'thermalSmoke' ? t('thermal smoke') : b.effect === 'flashpak' ? t('flash-pak')
    : b.effect === 'gas' ? t('gas: {toxin}', { toxin: t(TOXIN_BY_ID[b.toxinId as string]?.name || 'CS/Tear Gas') }) : null;
  const drift = b.scattered ? t('scatters {m} m', { m: b.meters }) : null;
  return [kind, drift].filter(Boolean).join(' · ') || null;
}

/** Blast reach (meters) of the grenade the banner would throw — preview ring around the aimed point. */
function grenadeReach(actor: ViewActor | undefined): number {
  const w = defaultWeapon(actor, null, true);
  if (!w || !isAreaWeapon(w)) return 0;
  const round = rangeClass(w) === 'grenadeLauncher' ? launcherRounds(actor, w)[0]?.w : null; // launcher: its first round (as the roll dialog)
  return blastReach(blastOf(round || w, actor));
}

/** The Map tab: the table map, or the chase while one runs (each user can switch back to the map; the map returns when it ends). */
export default function MapView({ game }: GameProps) {
  const ui = useUI();
  const c = game.chase;
  if (!c?.active) return <TableMap game={game} />;
  const id = c.startedAt || 1;
  const map = ui.chaseMap === id;
  return (
    <div className="chase-host">
      <ChaseBar game={game} map={map} onSwitch={(on) => setUI({ chaseMap: on ? id : null })} />
      <div className="chase-body">{map ? <TableMap game={game} /> : <ChaseView game={game} />}</div>
    </div>
  );
}

function TableMap({ game }: GameProps) {
  const ui = useUI();
  const isGM = game.me.role === 'gm';
  const maps = game.maps || {};
  const activeId = game.scene?.activeMapId || null;
  const mapId = isGM
    ? ui.viewMapId && maps[ui.viewMapId]
      ? ui.viewMapId
      : activeId && maps[activeId]
        ? activeId
        : Object.keys(maps)[0] || null
    : activeId && maps[activeId]
      ? activeId
      : null;
  const map = mapId ? maps[mapId] : null;
  if (!map) {
    return (
      <div className="map-root map-empty">
        <div className="map-empty-card">
          <div className="map-empty-glyph">⌖</div>
          {isGM ? (
            <>
              <h3>{t('No map')}</h3>
              <p className="muted">{t('Create or import a map to get started.')}</p>
              <Button variant="primary" onClick={() => setUI({ mainTab: 'maps' })}>
                {t('Open maps')}
              </Button>
            </>
          ) : (
            <>
              <h3>{t("The GM hasn't shown a map yet")}</h3>
              <p className="muted">{t("Stay jacked in, chummer: the map will show up here as soon as the GM displays it.")}</p>
            </>
          )}
        </div>
      </div>
    );
  }
  return <LiveMap game={game} map={map} ui={ui} isGM={isGM} />;
}

type Cell = { x: number; y: number };
/** A ruler measure (cells); `tokenId` = the token it started on. */
type Measure = { from: Cell; to: Cell; tokenId: string | null; dragging: boolean };
const RULER_COLOR = '#3fd6d0';
/** Width of the ruler panel (map.css .map-ruler-panel). */
const RULER_PANEL_W = 300;
/** Cover of a target as a word: 'none' | 'partial' | 'good' | 'noLos' (CSS classes map-cover-*, line colours). */
const coverKey = (c: CoverInfo): string => (!c.los ? 'noLos' : c.level);
const COVER_COLORS: Record<string, string> = { none: '#3fd67a', partial: '#e0a63f', good: '#f08a3c', noLos: '#9aa8b6' };
const coverColor = (c: CoverInfo): string => COVER_COLORS[coverKey(c)];
/** « partial cover » / « good cover » / « no line of sight », '' with no cover. */
function coverText(c: CoverInfo): string {
  if (!c.los) return t('no line of sight');
  return c.level === 'good' ? t('good cover') : c.level === 'partial' ? t('partial cover') : '';
}
/** Colour class of a ruler line: short green, medium amber, long orange, extreme / out of range / too close red. */
const rulerClass = (l: RangeReportLine): string => (l.beyond || l.tooClose ? 'out' : l.band || 'out');
interface MoveInfo {
  meters: number;
  step: number;
  used: number;
  walk?: number;
  run?: number;
  color: string;
  label: string;
  tooFar?: boolean;
}
interface BoxDrag {
  kind: 'box';
  sx: number;
  sy: number;
  fx: number;
  fy: number;
}
interface TokenDrag {
  kind: 'tokens';
  lead: Token;
  group: Token[];
  target: Cell | null;
  alt?: boolean;
  path?: Cell[] | null;
  mv?: MoveInfo | null;
}
interface MenuState {
  x: number;
  y: number;
  tokenId: string | null;
  wallDoorId: string | null;
  /** A drawing under the pointer that this user may erase. */
  drawingId: string | null;
  cell: Cell;
  fx: number;
  fy: number;
}
interface MapViewState {
  map: GameMap;
  fog: FogMasks | null;
  known: Uint8Array | null;
  tokenMask: Uint8Array | null;
  unseen: Uint8Array | null;
  preview?: boolean;
}
/** A door the pointer is on: tile door, or segment door (wall id + its door). */
type DoorTarget = (MapDoor | (WallDoor & { id: string })) & { id: string };

/** Draw mode tools: the drawing kinds, the laser pointer (transient) and the eraser. */
type DrawTool = DrawingKind | 'laser' | 'eraser';
/** The gesture in progress in draw mode. */
interface DrawGesture {
  tool: DrawTool;
  points: DrawPoint[];
  /** Laser: id of the stroke, points already sent, chunk timer. */
  laserId?: string;
  sent: number;
  timer?: ReturnType<typeof setInterval>;
  /** Eraser: drawings already erased by this sweep. */
  erased?: Set<string>;
}
/** A drawing sent and not back from the server yet (shown in the overlay meanwhile). */
interface PendingDrawing {
  shape: DrawingShape & { layer: DrawingLayer };
  id: string | null;
}
const DRAW_TOOLS: Array<{ id: DrawTool; icon: string; label: string }> = [
  { id: 'pen', icon: '✎', label: tk('Pen') },
  { id: 'arrow', icon: '➚', label: tk('Arrow') },
  { id: 'line', icon: '╱', label: tk('Line') },
  { id: 'rect', icon: '▭', label: tk('Rectangle') },
  { id: 'circle', icon: '◯', label: tk('Circle') },
  { id: 'text', icon: 'T', label: tk('Text label') },
  { id: 'laser', icon: '✦', label: tk('Laser pointer (fades after a few seconds)') },
  { id: 'eraser', icon: '⌫', label: tk('Eraser') },
];
const DRAW_HINT: Record<DrawTool, string> = {
  pen: tk('Drag to draw'),
  arrow: tk('Drag from the start to the tip (Shift: 45° steps)'),
  line: tk('Drag from one end to the other (Shift: 45° steps)'),
  rect: tk('Drag from one corner to the other (Shift: square)'),
  circle: tk('Drag from the centre to the edge'),
  text: tk('Click where the label goes'),
  laser: tk('Drag to point: the stroke fades after a few seconds'),
  eraser: tk('Click or sweep over a drawing to erase it'),
};
const WIDTH_LABELS = [tk('Thin'), tk('Medium'), tk('Thick')];

interface LiveMapProps {
  game: GameView;
  map: GameMap;
  ui: UIState;
  isGM: boolean;
}

function LiveMap({ game, map, ui, isGM }: LiveMapProps) {
  const me = game.me;
  const actors = game.actors || {};
  const rRef = useRef<MapRenderer | null>(null);
  const dragRef = useRef<BoxDrag | TokenDrag | null>(null);
  const tipRef = useRef<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [sneakTokenId, setSneakTokenId] = useState<string | null>(null);
  const [lockDoorId, setLockDoor] = useState<string | null>(null);
  const [preview, setPreview] = useState('');
  const [tintUnseen, setTintUnseen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [placing, setPlacing] = useState<{ templateId: string; name: string } | null>(null);
  const [spawnOpts, setSpawnOpts] = useState({ count: 1, hidden: false });
  const [toolsOpen, setToolsOpen] = useState(() => typeof window === 'undefined' || window.innerWidth > 700);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [attacking, setAttacking] = useState<{ actorId: string; weaponId: string | null } | null>(null); // { actorId, weaponId } roll dialog opened from the target banner
  const [showWalls, setShowWalls] = usePref('sr.map.showWalls', true);
  const [showGrid, setShowGrid] = usePref('sr.map.showGrid', true);
  const [tileStyle, setTileStyleState] = useState<TileStyle>(getTileStyle);
  const changeTileStyle = (v: TileStyle) => {
    setTileStyle(v);
    setTileStyleState(v);
  };
  const tileStyleToggle = !isImageMap(map) && (
    <Select
      className="map-tb-select small"
      value={tileStyle}
      options={[
        { value: 'detailed', label: t('Detailed scenery') },
        { value: 'painted', label: t('Painted scenery (beta)') },
      ]}
      onChange={changeTileStyle}
      title={t('Scenery style — this browser only. Detailed: textured floors and drawn furniture (cars, beds, sofas…). Painted (beta): AI-painted ground and props (street, industrial, corp, lab, residential, bar and club themes), detailed elsewhere.')}
    />
  );
  const hoverWallRef = useRef<string | null>(null);
  // Ruler (local only, nothing sent): drag to measure; the last measure stays until the next press or Esc.
  const [ruler, setRuler] = useState(false);
  const [measure, setMeasure] = useState<Measure | null>(null);
  const measureRef = useRef<Measure | null>(null);
  // Draw mode (« ✎ » or D): drawings are shared through the server (maps/draw…), laser strokes are relayed and fade.
  const [drawOn, setDrawOn] = useState(false);
  const drawOnRef = useRef(drawOn);
  drawOnRef.current = drawOn;
  const [drawTool, setDrawTool] = useState<DrawTool>('pen');
  const [drawColor, setDrawColor] = useState<string>(isGM ? DRAW_COLORS[1] : DRAW_COLORS[0]);
  const [drawWidth, setDrawWidth] = useState<number>(DRAW_WIDTHS[1]);
  const [drawFill, setDrawFill] = useState(false);
  const [drawLayer, setDrawLayer] = useState<DrawingLayer>('party');
  const drawRef = useRef<DrawGesture | null>(null);
  const pendingRef = useRef<PendingDrawing[]>([]);
  const laserIdsRef = useRef(new Set<string>());
  const [, setViewTick] = useState(0);
  const selected = useMemo(() => new Set<string>(ui.selectedTokenIds || []), [ui.selectedTokenIds]);
  const own = useMemo(() => new Set(me.characterIds || []), [me.characterIds]);
  const ownsToken = (tt: Token | null | undefined) => !!tt?.actorId && own.has(tt.actorId);
  /** A token that can sneak: a character sheet (not a vehicle). */
  const canSneak = (tt: Token) => !!tt.actorId && !tt.vehicleId && hasSheet(actors[tt.actorId]);
  // The door of the open lock dialog, live (the case opens, the progress grows).
  const lockDoor: LockDoor | null = (() => {
    if (!lockDoorId) return null;
    const tile = (map.doors || []).find((d) => d.id === lockDoorId);
    if (tile) return tile;
    const w = (map.walls || []).find((x) => x.id === lockDoorId && x.door);
    return w ? { ...w.door!, id: w.id } : null;
  })();
  /** A token within reach of a door (the server's rule of maps/toggleDoor and gear/lock, which check again). */
  const tokenNearDoor = (tok: Token, doorId: string): boolean => {
    const tile = (map.doors || []).find((d) => d.id === doorId);
    if (tile) return Math.max(Math.abs(tok.x - tile.x), Math.abs(tok.y - tile.y)) <= 1;
    const wall = (map.walls || []).find((w) => w.id === doorId);
    if (!wall) return false;
    const mid = wallMidpoint(wall);
    const s = Math.max(1, tok.size | 0 || 1);
    for (let dy = 0; dy < s; dy++)
      for (let dx = 0; dx < s; dx++) {
        const cx = tok.x + dx + 0.5, cy = tok.y + dy + 0.5;
        if (Math.max(Math.abs(cx - mid.x), Math.abs(cy - mid.y)) <= 1.5 + 1e-9 || pointSegmentDistance(cx, cy, wall.x1, wall.y1, wall.x2, wall.y2) <= 1 + 1e-9) return true;
      }
    return false;
  };
  const mapRef = useRef(map);
  mapRef.current = map;
  const gameRef = useRef(game);
  gameRef.current = game;

  // Clear selection / transient UI when the displayed map changes.
  useEffect(() => {
    setMenu(null);
    setPlacing(null);
    dragRef.current = null;
    measureRef.current = null;
    setMeasure(null);
    if (drawRef.current?.timer) clearInterval(drawRef.current.timer);
    drawRef.current = null;
    pendingRef.current = [];
    rRef.current?.setOverlay({});
    if ((ui.selectedTokenIds || []).length) setUI({ selectedTokenIds: [] });
  }, [map.id]);

  // ---------------- vision ----------------
  const lookup = useEffectsLookup();
  const view = useMemo<MapViewState>(() => {
    const n = map.width * map.height;
    if (!isGM) {
      const fog = decodeFog(map, me.id);
      return { map, fog, known: fog ? fog.explored : null, tokenMask: null, unseen: null };
    }
    const needParty = preview || tintUnseen;
    let party: Uint8Array | null = null;
    let vctx: VisionContext | null = null;
    if (needParty) {
      vctx = createVisionContext(map);
      party = computeVisibility(map, (map.tokens || []).filter((tt) => isPcToken(tt, actors)), actors, vctx, lookup);
    }
    if (preview) {
      const shown = playerSideMap(map);
      if (map.fog === false) return { map: shown, fog: null, known: null, tokenMask: null, unseen: null, preview: true };
      let visible: Uint8Array, explored: Uint8Array;
      if (preview === 'party') {
        visible = party!;
        explored = new Uint8Array(n);
        for (const enc of Object.values(map.explored || {})) orBits(explored, decodeBits(enc, n));
      } else {
        const u = game.users?.[preview];
        visible = computeVisibility(map, viewersForUser(map, { characterIds: u?.characterIds || [] }, actors), actors, vctx, lookup);
        explored = decodeBits(map.explored?.[preview], n);
      }
      orBits(explored, visible);
      return { map: shown, fog: { visible, explored }, known: explored, tokenMask: visible, unseen: null, preview: true };
    }
    return { map, fog: null, known: null, tokenMask: null, unseen: tintUnseen ? party : null };
  }, [map, preview, tintUnseen, actors, isGM, lookup]);

  const grid = useMemo(() => buildGrid(map), [map]);
  const coverOf = (from: Token, to: Token): CoverInfo =>
    coverBetween(map, from, to, { grid, targetProne: (to.status || []).includes(PRONE_STATUS), metersPerCell: Number(map.metersPerCell) || 1 });
  const combat = game.combat;
  const turnTokenId = combat?.active ? (combat.entries || []).find((e) => e.id === combat.currentId)?.tokenId || null : null;
  const inCombat = !!combat?.active && (!combat.mapId || combat.mapId === map.id);

  // Combat marks: my target, my aimed point, blasts and pending attacks of this map (attacks module).
  // Sneaking: the player's open checks on this map (banner); the GM's prompt outlines its candidates (StealthPrompt).
  const myStealth = isGM ? [] : (game.stealth?.checks || []).filter((c) => c.mapId === map.id && (c.status === 'gm' || c.status === 'rolled'));
  const stealthOutline: { mapId: string; tokenIds: string[] } | null = isGM && ui.stealthOutline?.mapId === map.id ? ui.stealthOutline : null;
  const targetTok = ui.targetTokenId ? (map.tokens || []).find((tt) => tt.id === ui.targetTokenId) || null : null;
  const attackerTok = isGM
    ? (map.tokens || []).find((tt) => selected.has(tt.id) && tt.id !== targetTok?.id && tt.actorId && hasSheet(actors[tt.actorId])) || null
    : (map.tokens || []).find((tt) => ownsToken(tt)) || null;
  // GM: the selected NPCs, for a group attack.
  const groupIds = isGM ? (map.tokens || []).filter((tt) => selected.has(tt.id) && tt.id !== targetTok?.id && !tt.vehicleId && tt.actorId && actors[tt.actorId]?.type === 'npc').map((tt) => tt.id) : [];
  const mpc = Number(map.metersPerCell) || 1;
  const targetMeters: number | null = targetTok && attackerTok ? cellDistance(attackerTok, targetTok, mpc) : null;
  // Line of sight and cover of the target (shared/vision.ts coverBetween) on this viewer's map: a player's masked map reveals nothing
  // new (a visible target's surroundings are visible). The server computes its own at the roll (atk.cover).
  const targetCover = useMemo<CoverInfo | null>(
    () => (targetTok && attackerTok && targetTok.id !== attackerTok.id ? coverOf(attackerTok, targetTok) : null),
    [targetTok?.id, targetTok?.x, targetTok?.y, targetTok?.status, attackerTok?.id, attackerTok?.x, attackerTok?.y, grid],
  );
  const aimHere = ui.aimPoint && ui.aimPoint.mapId === map.id ? ui.aimPoint : null;
  const attacksSlice = game.attacks;
  // Explosion markers fade at the end of their Combat Turn (1 min outside combat); clouds stay until the end of the fight.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 10000);
    return () => clearInterval(id);
  }, []);
  const mapBlasts = useMemo<Blast[]>(() => activeBlasts((attacksSlice?.blasts || []).filter((b) => b.mapId === map.id), combat, clock), [attacksSlice, map.id, combat, clock]);
  const combatMarks = useMemo<CombatMarks | null>(() => {
    const blasts = mapBlasts.slice(0, 8);
    const lines: CombatLineMark[] = [];
    for (const a of attacksSlice?.list || []) {
      if (a.mapId !== map.id || !PENDING.has(a.status) || a.kind === 'blast' || a.kind === 'toxin') continue;
      const from = (map.tokens || []).find((tt) => tt.actorId && tt.actorId === a.attackerId);
      if (!from || !a.targetTokenId) continue;
      lines.push({ from: from.id, to: a.targetTokenId, color: a.status === 'soak' ? '#e0663f' : '#e05c5c', dashed: a.status === 'defense', label: a.status === 'soak' ? `${a.modifiedDv}${a.type}` : null });
    }
    // Attacker → target: green (clear), amber (partial cover), orange (good cover), dashed grey (no line of sight).
    if (targetTok && attackerTok && targetCover) {
      const c = targetCover;
      lines.push({ from: attackerTok.id, to: targetTok.id, color: coverColor(c), dashed: !c.los });
    }
    const outlines = stealthOutline?.tokenIds || [];
    // Device zones of this map (35-gear): the server already kept the ones this user may see.
    const zones: ZoneMark[] = [];
    for (const z of game.gear?.zones || []) {
      const tok = z.tokenId ? (map.tokens || []).find((tt) => tt.id === z.tokenId) : null;
      if (!tok || z.mapId !== map.id) continue;
      const reach = z.kind === 'whiteNoise' ? Number(z.radiusM) || z.rating : z.rating * (Number(z.falloffM) || 5);
      const label = z.kind === 'whiteNoise' ? t('White noise {r}', { r: z.rating }) : z.shape === 'self' ? t('Headjammer {r}', { r: z.rating }) : t('Jammer {r}', { r: z.rating });
      zones.push({ tokenId: tok.id, kind: z.kind, shape: z.shape, reach, aim: z.aim || null, label });
    }
    // Placed charges of this map (the view only has the user's own, the GM's all).
    const charges = (game.demolitions?.charges || []).filter((c) => c.status === 'placed' && c.placed?.mapId === map.id).slice(0, 20)
      .map((c) => ({ x: c.placed!.x, y: c.placed!.y, label: `💣 ${c.name}` }));
    if (!targetTok && !aimHere && !blasts.length && !lines.length && !zones.length && !charges.length && !outlines.length) return null;
    return {
      zones,
      cover: targetCover && targetCover.blockers.length ? { color: coverColor(targetCover), blockers: targetCover.blockers } : null,
      targetTokenId: targetTok?.id || null,
      targetLabel: targetTok ? (targetMeters !== null ? `${targetTok.name} · ${targetMeters} m` : targetTok.name) : null,
      aim: aimHere ? { x: aimHere.x, y: aimHere.y } : null,
      aimLabel: aimHere && attackerTok ? `${cellDistance(attackerTok, aimHere, mpc)} m` : null,
      aimReach: aimHere && attackerTok ? grenadeReach(actors[attackerTok.actorId!]) : 0,
      blasts: blasts.map((b) => ({ ...b, label: blastLabel(b) })),
      lines,
      charges,
      outlines,
    };
  }, [attacksSlice, mapBlasts, map.id, map.tokens, targetTok, aimHere, attackerTok, targetMeters, targetCover, actors, game.gear, game.demolitions, stealthOutline]);

  const scene = useMemo<MapScene>(
    () => ({
      combatMarks,
      vehiclePics: game.vehicleLooks?.tokens,
      map: view.map,
      actors,
      role: me.role,
      me,
      selected,
      turnTokenId,
      gmLayer: isGM && !view.preview,
      matrixDevices: isGM && !view.preview && view.map
        ? Object.values(game.matrix?.gridDevices || {})
          .filter((d) => 'mapId' in d && d.mapId === view.map!.id)
          .map((d) => ({ x: (d as { x: number }).x, y: (d as { y: number }).y, name: d.name, dead: d.bricked || d.offline }))
        : [],
      editor: false,
      fog: view.fog,
      unseen: view.unseen,
      tokenMask: view.tokenMask,
      hideHidden: !!view.preview,
      darkFactor: isGM && !view.preview ? 0.55 : 1,
      showWalls: isGM && !view.preview && showWalls,
      showGrid,
      barsFor: (tok, actor) => isGM || ownsToken(tok) || ((tok.disposition === 'pc' || tok.disposition === 'ally') && !!actor),
    }),
    [view, actors, selected, turnTokenId, isGM, showWalls, showGrid, combatMarks, game.matrix?.gridDevices, game.vehicleLooks?.tokens]
  );

  // ---------------- server events ----------------
  useServerEvent(
    'ping',
    (p: { mapId: string; x: number; y: number; name?: string; userId: string } | null) => {
      if (!p || p.mapId !== mapRef.current.id) return;
      const g = gameRef.current;
      const actor = p.userId === 'gm' ? null : Object.values(g?.actors || {}).find((a) => (g?.users?.[p.userId]?.characterIds || []).includes(a.id));
      rRef.current?.addPing({ x: p.x, y: p.y, name: p.name, color: p.userId === 'gm' ? '#e0468f' : actor?.color || '#3fd6d0' });
    },
    []
  );
  useServerEvent(
    'maps/laser',
    (l: { mapId: string; id: string; name: string; color: string; points: DrawPoint[]; done: boolean } | null) => {
      if (!l || l.mapId !== mapRef.current.id || laserIdsRef.current.has(l.id)) return; // your own strokes are drawn as you go
      rRef.current?.addLaser(l.id, l.points || [], l.color, l.name, l.done);
    },
    []
  );
  // The laser chunk timer never outlives the map.
  useEffect(() => () => {
    if (drawRef.current?.timer) clearInterval(drawRef.current.timer);
  }, []);

  // ---------------- phone: open on your own token ----------------
  // At « fit » a token is a few pixels wide on a phone: a player's first view of a map is centred on their token.
  const phoneFocus = () => {
    if (isGM || !isNarrow()) return null;
    const tok = (map.tokens || []).find((tt) => ownsToken(tt) && !tt.hidden);
    return tok ? { x: tok.x + ((tok.size || 1) - 1) / 2, y: tok.y + ((tok.size || 1) - 1) / 2, scale: 34 } : null;
  };

  // ---------------- focus convention: setUI({ focusTokenId }) ----------------
  useEffect(() => {
    const id = ui.focusTokenId;
    if (!id) return;
    const here = (map.tokens || []).find((tt) => tt.id === id);
    if (here) {
      const timer = setTimeout(() => {
        rRef.current?.centerOn(here.x, here.y, 36);
        setUI({ focusTokenId: null, ...(isGM ? { selectedTokenIds: [id] } : {}) });
      }, 40);
      return () => clearTimeout(timer);
    }
    if (isGM) {
      const other = Object.values(game.maps || {}).find((m) => (m.tokens || []).some((tt) => tt.id === id));
      if (other && other.id !== map.id) {
        setUI({ viewMapId: other.id });
        return;
      }
    }
    setUI({ focusTokenId: null });
  }, [ui.focusTokenId, map]);

  useEffect(() => {
    if (!placing) rRef.current?.setOverlay({});
  }, [placing]);

  // ---------------- keyboard ----------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag) || target?.isContentEditable) return;
      if (document.querySelector('.modal-backdrop')) return;
      if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        toggleRuler();
        return;
      }
      if ((e.key === 'd' || e.key === 'D') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        drawKeys.current.toggle();
        return;
      }
      if (e.key === 'Escape' && rulerRef.current) {
        toggleRuler(false);
        return;
      }
      if (e.key === 'Escape' && drawOnRef.current) {
        drawKeys.current.toggle(false);
        return;
      }
      if (drawOnRef.current && (e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        drawKeys.current.undo();
        return;
      }
      if (e.key === 'Escape') {
        setMenu(null);
        setPlacing(null);
        if (dragRef.current) {
          dragRef.current = null;
          rRef.current?.setOverlay({});
        } else if (isGM && selected.size) setUI({ selectedTokenIds: [] });
      } else if (isGM && (e.key === 'Delete' || e.key === 'Backspace') && selected.size) {
        e.preventDefault();
        removeTokens([...selected]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isGM, selected, map.id]);

  // ---------------- actions ----------------
  const mapId = map.id;
  const quiet = () => {};
  const removeTokens = async (ids: string[]) => {
    const n = ids.length;
    const names = ids.map((id) => map.tokens.find((tt) => tt.id === id)?.name).filter(Boolean);
    if (!(await confirmAction(n === 1 ? t('Remove “{name}” from the map?', { name: names[0] || t('this token') }) : t('Remove {n} tokens from the map?', { n })))) return;
    send('maps/removeToken', { mapId, tokenIds: ids }).then(() => setUI({ selectedTokenIds: [] }), quiet);
  };
  const ping = (info: { fx: number; fy: number }) => send('ui/ping', { mapId, x: info.fx, y: info.fy }, { silent: true }).catch(quiet);
  const spawnAt = (templateId: string, x: number, y: number) => {
    send<string[] | { tokenIds?: string[]; unplaced?: number } | null>('bestiary/spawn', { templateId, mapId, x, y, count: spawnOpts.count, hidden: spawnOpts.hidden }).then(
      (res) => {
        const placed = Array.isArray(res) ? res.length : res?.tokenIds?.length ?? spawnOpts.count;
        const unplaced = Array.isArray(res) ? 0 : res?.unplaced;
        toast(t('{n} NPC(s) placed', { n: placed }) + (unplaced ? ' · ' + t('{n} without a free cell', { n: unplaced }) : ''), placed ? 'success' : 'warn');
      },
      quiet
    );
  };
  const doorAt = (x: number, y: number) => (map.doors || []).find((d) => d.x === x && d.y === y);
  const updateTokens = (ids: string[], patch: Record<string, unknown>) => Promise.all(ids.map((tokenId) => send('maps/updateToken', { mapId, tokenId, patch }).catch(quiet)));
  const targetsFor = (tok: Token) => (selected.has(tok.id) && selected.size > 1 ? map.tokens.filter((tt) => selected.has(tt.id)) : [tok]);

  // Movement already spent this combat turn (server-side budget on the token, see 20-maps doMove).
  const moveKey = inCombat ? `${combat.startedAt || 0}:${combat.round || 1}` : null;
  const movementInfo = (tok: Token, path: Cell[]): MoveInfo => {
    const step: number = pathLength(path, map.metersPerCell || 1);
    const used = moveKey && tok.moveBudget?.key === moveKey ? Number(tok.moveBudget.meters) || 0 : 0;
    const meters = Math.round((used + step) * 10) / 10;
    const actor = tok.actorId ? actors[tok.actorId] : null;
    let walk: number | null = null, run: number | null = null;
    if (actor) {
      try {
        const mv = derive(actor).movement;
        walk = mv.walk;
        run = mv.run + (moveKey ? sprintMeters({ combat }, { actorId: tok.actorId, tokenId: tok.id }) : 0);
      } catch {}
    }
    const spent = used ? ' ' + t('(incl. {m} m already moved)', { m: Math.round(used * 10) / 10 }) : '';
    if (walk == null || run == null) return { meters, step, used, color: '#3fd6d0', label: `${step} m` };
    const left = Math.round((run - meters) * 10) / 10;
    const rest = moveKey ? ' · ' + t('{m} m left', { m: left }) : '';
    if (meters <= walk) return { meters, step, used, walk, run, color: '#3fd6d0', label: `${meters} m · ${t('walk')}${rest}${spent}` };
    if (meters <= run) return { meters, step, used, walk, run, color: '#e0a63f', label: `${meters} m · ${t('run')}${rest}${spent}` };
    return { meters, step, used, walk, run, color: '#e05c5c', label: `${meters} m · ${t('too far')}${spent}`, tooFar: true };
  };

  const playerPath = (tok: Token, to: Cell): Cell[] | null => {
    const blockers: Token[] = [], occupied: Token[] = [];
    for (const tt of map.tokens || []) {
      if (tt.id === tok.id || tt.hidden) continue;
      (tt.disposition === 'pc' || tt.disposition === 'ally' ? occupied : blockers).push(tt);
    }
    return findPath(map, tok, to, { grid, blockers, occupied, allowed: view.known });
  };

  // ---------------- ruler ----------------
  const rulerRef = useRef(ruler);
  rulerRef.current = ruler;
  /** Draw a measure: segment cell centre to cell centre, « 18.5 m » at the end (cellDistance: the distance attack rolls use). */
  const drawMeasure = (m: Measure | null) => {
    measureRef.current = m;
    setMeasure(m);
    const r = rRef.current;
    if (!r) return;
    if (!m) return r.setOverlay({});
    const meters = cellDistance(m.from, m.to, mpc);
    r.setOverlay({
      segment: { x1: m.from.x + 0.5, y1: m.from.y + 0.5, x2: m.to.x + 0.5, y2: m.to.y + 0.5, color: RULER_COLOR },
      hoverCell: m.from, hoverColor: RULER_COLOR,
      pathLabel: t('{m} m', { m: meters }), pathColor: RULER_COLOR, labelAt: { x: m.to.x + 0.5, y: m.to.y - 0.45 },
    });
  };
  function toggleRuler(on?: boolean) {
    const next = on ?? !rulerRef.current;
    setRuler(next);
    rulerRef.current = next;
    dragRef.current = null;
    hoverWallRef.current = null;
    if (next) {
      setMenu(null);
      setPlacing(null);
      if (drawOnRef.current) {
        if (drawRef.current?.timer) clearInterval(drawRef.current.timer);
        drawRef.current = null;
        setDrawOn((drawOnRef.current = false));
      }
    }
    drawMeasure(null);
  }
  const clampCell = (info: MapPointerInfo): Cell => ({ x: Math.max(0, Math.min(map.width - 1, info.cx)), y: Math.max(0, Math.min(map.height - 1, info.cy)) });
  // The panel follows the end point when the view pans / zooms.
  useEffect(() => {
    const r = rRef.current;
    if (!r || !measure) return;
    const prev = r.onViewChange;
    r.onViewChange = () => {
      prev?.();
      setViewTick((n) => n + 1);
    };
    return () => {
      if (rRef.current) rRef.current.onViewChange = prev;
    };
  }, [!!measure]);

  // ---------------- drawings ----------------
  // Draw mode: the left button / one finger draws with the tool; right-drag, Space+drag or two fingers pan, the wheel
  // zooms. Players draw on the party layer of the shown map when the GM allows it (map.playersDraw); the laser and
  // the eraser (their own drawings) always work.
  const canDraw = isGM || map.playersDraw !== false;
  const tool: DrawTool = !canDraw && drawTool !== 'laser' && drawTool !== 'eraser' ? 'laser' : drawTool;
  const mayErase = (d: MapDrawing) => canErase(d, me);
  const myDrawings = (map.drawings || []).filter((d) => d.by === me.id);
  const layerNow: DrawingLayer = isGM ? drawLayer : 'party';
  const fillNow = (kind: DrawTool) => drawFill && FILLABLE.includes(kind as DrawingKind);
  /** The shape of a gesture (drawing tools only). */
  const shapeOf = (g: DrawGesture): DrawingShape & { layer: DrawingLayer } => ({
    kind: g.tool as DrawingKind, points: g.points, color: drawColor, width: drawWidth, layer: layerNow, ...(fillNow(g.tool) ? { fill: true } : {}),
  });
  /** Draw-mode overlay: the drawings sent and not back yet, the one in progress, the eraser's target. */
  const drawOverlay = (hoverDrawingId: string | null = null) => {
    const g = drawRef.current;
    const shapes = pendingRef.current.map((p) => p.shape);
    if (g && g.tool !== 'laser' && g.tool !== 'eraser' && g.points.length > 1) shapes.push(shapeOf(g));
    rRef.current?.setOverlay(shapes.length || hoverDrawingId ? { drawings: shapes, hoverDrawingId } : {});
  };
  // A sent drawing leaves the overlay once the map has it (the new state may come before or after the reply).
  const settlePending = () => {
    if (!pendingRef.current.length) return;
    const have = new Set((mapRef.current.drawings || []).map((d) => d.id));
    const before = pendingRef.current.length;
    pendingRef.current = pendingRef.current.filter((p) => !p.id || !have.has(p.id));
    if (pendingRef.current.length !== before) drawOverlay();
  };
  useEffect(settlePending, [map.drawings]);
  const sendDrawing = (shape: DrawingShape & { layer: DrawingLayer }) => {
    const entry: PendingDrawing = { shape, id: null };
    pendingRef.current.push(entry);
    drawOverlay();
    send<string>('maps/draw', { mapId, drawing: shape }).then(
      (id) => {
        entry.id = id;
        settlePending();
      },
      () => {
        pendingRef.current = pendingRef.current.filter((p) => p !== entry);
        drawOverlay();
      },
    );
  };
  /** End of a shape: Shift snaps lines and arrows to 45° steps and makes rectangles square. */
  const shapeEnd = (kind: DrawTool, a: DrawPoint, info: MapPointerInfo): DrawPoint => {
    const dx = info.fx - a[0], dy = info.fy - a[1];
    if (!info.shift) return [info.fx, info.fy];
    if (kind === 'rect') {
      const s = Math.max(Math.abs(dx), Math.abs(dy));
      return [a[0] + Math.sign(dx || 1) * s, a[1] + Math.sign(dy || 1) * s];
    }
    if (kind === 'line' || kind === 'arrow') {
      const step = Math.PI / 4;
      const ang = Math.round(Math.atan2(dy, dx) / step) * step;
      const len = Math.hypot(dx, dy);
      return [a[0] + Math.cos(ang) * len, a[1] + Math.sin(ang) * len];
    }
    return [info.fx, info.fy];
  };
  /** Laser: send the points drawn since the last chunk (every 120 ms while drawing, `done` when the pointer is lifted). */
  const flushLaser = (g: DrawGesture, done: boolean) => {
    if (!g.laserId) return;
    const fresh = g.points.slice(g.sent);
    if (!fresh.length && !done) return;
    g.sent = g.points.length;
    send('maps/laser', { mapId, id: g.laserId, points: fresh.length ? fresh : g.points.slice(-1), color: drawColor, done }, { silent: true }).catch(quiet);
  };
  const endLaser = (g: DrawGesture) => {
    if (g.timer) clearInterval(g.timer);
    flushLaser(g, true);
    rRef.current?.addLaser(g.laserId!, [], drawColor, '', true);
  };
  const eraseAt = (info: MapPointerInfo) => {
    const g = drawRef.current;
    const d = rRef.current?.drawingAt(info.sx, info.sy, mayErase);
    if (!d || g?.erased?.has(d.id)) return;
    g?.erased?.add(d.id);
    send('maps/eraseDrawing', { mapId, id: d.id }).catch(quiet);
  };
  const placeLabel = async (info: MapPointerInfo) => {
    if (!canDraw) return;
    const at: DrawPoint = [info.fx, info.fy];
    const text = await promptText(t('Label (at most {n} characters)', { n: MAX_TEXT }));
    if (text && text.trim()) sendDrawing({ kind: 'text', points: [at], color: drawColor, width: drawWidth, layer: layerNow, text: text.trim().slice(0, MAX_TEXT) });
  };
  const undoDrawing = () => {
    const last = myDrawings[myDrawings.length - 1];
    if (last) send('maps/eraseDrawing', { mapId, id: last.id }).catch(quiet);
  };
  const clearDrawings = async (scope: 'all' | 'players' | 'mine') => {
    const msg =
      scope === 'all' ? t('Erase every drawing on this map (the players’ and the GM layer too)?')
      : scope === 'players' ? t('Erase the players’ drawings on this map?')
      : t('Erase all your drawings on this map?');
    if (!(await confirmAction(msg))) return;
    send<number>('maps/clearDrawings', { mapId, scope }).then((n) => toast(tn(n || 0, '{n} drawing erased', '{n} drawings erased')), quiet);
  };
  function toggleDraw(on?: boolean) {
    const next = on ?? !drawOnRef.current;
    if (drawRef.current?.tool === 'laser') endLaser(drawRef.current);
    drawRef.current = null;
    if (next && rulerRef.current) toggleRuler(false);
    setDrawOn(next);
    drawOnRef.current = next;
    if (next) {
      setMenu(null);
      setPlacing(null);
      dragRef.current = null;
      hoverWallRef.current = null;
    }
    rRef.current?.setOverlay({});
  }
  const drawKeys = useRef({ toggle: toggleDraw, undo: undoDrawing });
  drawKeys.current = { toggle: toggleDraw, undo: undoDrawing };
  const pickTool = (id: DrawTool) => {
    setDrawTool(id);
    drawRef.current = null;
    drawOverlay();
  };

  const drawDown = (info: MapPointerInfo): boolean => {
    setMenu(null);
    if (tool === 'text') return false; // a click places the label, a drag pans
    if (tool === 'eraser') {
      drawRef.current = { tool, points: [], sent: 0, erased: new Set() };
      eraseAt(info);
      return true;
    }
    const p: DrawPoint = [info.fx, info.fy];
    if (tool === 'laser') {
      const laserId = 'lz' + Math.random().toString(36).slice(2, 10);
      laserIdsRef.current.add(laserId);
      const g: DrawGesture = { tool, points: [p], sent: 0, laserId };
      g.timer = setInterval(() => flushLaser(g, false), 120);
      drawRef.current = g;
      rRef.current?.addLaser(laserId, [p], drawColor);
      return true;
    }
    drawRef.current = { tool, points: [p], sent: 0 };
    return true;
  };
  const drawMove = (info: MapPointerInfo) => {
    const g = drawRef.current;
    if (!g) return;
    if (g.tool === 'eraser') return eraseAt(info);
    const p: DrawPoint = [info.fx, info.fy];
    if (g.tool === 'pen' || g.tool === 'laser') {
      const last = g.points[g.points.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) * (rRef.current?.view.scale || 32) < 2.5) return;
      if (g.tool === 'laser') {
        g.points.push(p);
        rRef.current?.addLaser(g.laserId!, [p], drawColor);
        return;
      }
      if (g.points.length >= MAX_RAW_POINTS) return;
      g.points.push(p);
    } else g.points = [g.points[0], shapeEnd(g.tool, g.points[0], info)];
    drawOverlay();
  };
  const drawUp = (moved: boolean) => {
    const g = drawRef.current;
    drawRef.current = null;
    if (!g) return;
    if (g.tool === 'laser') return endLaser(g);
    if (g.tool === 'eraser' || !moved || g.points.length < 2) return drawOverlay(); // a tap draws nothing
    sendDrawing(shapeOf(g));
  };
  const drawCancel = () => {
    const g = drawRef.current;
    drawRef.current = null;
    if (g?.tool === 'laser') endLaser(g);
    drawOverlay();
  };

  // ---------------- pointer handlers ----------------
  const handlers: MapHandlers & { onContext: (info: MapPointerInfo) => void } = {
    keepHold: () => drawOnRef.current,
    onDown(info) {
      if (drawOnRef.current) return drawDown(info);
      setMenu(null);
      const r = rRef.current;
      if (r && rulerRef.current) {
        // A measure starts on the pressed cell, or on a token's own cell (the distance attack rolls use).
        const tok = r.tokenAt(info.fx, info.fy);
        const from = tok ? { x: tok.x, y: tok.y } : clampCell(info);
        drawMeasure({ from, to: from, tokenId: tok?.id || null, dragging: true });
        return true;
      }
      if (!r || placing) return false;
      if (info.alt && !isGM) return false;
      const tok = r.tokenAt(info.fx, info.fy);
      if (isGM && !view.preview) {
        if (!tok) {
          if (info.shift && !r.wallDoorAt(info.sx, info.sy)) {
            dragRef.current = { kind: 'box', sx: info.sx, sy: info.sy, fx: info.fx, fy: info.fy };
            return true;
          }
          return false;
        }
        let sel = new Set(selected);
        if (info.shift) {
          if (sel.has(tok.id)) sel.delete(tok.id);
          else sel.add(tok.id);
        } else if (!sel.has(tok.id)) sel = new Set([tok.id]);
        setUI({ selectedTokenIds: [...sel] });
        if (!sel.has(tok.id)) {
          dragRef.current = null;
          return true;
        }
        dragRef.current = { kind: 'tokens', lead: tok, group: map.tokens.filter((tt) => sel.has(tt.id)), target: null };
        return true;
      }
      if (!isGM && tok && ownsToken(tok)) {
        dragRef.current = { kind: 'tokens', lead: tok, group: [tok], target: null };
        return true;
      }
      return false;
    },
    onMove(info) {
      if (drawOnRef.current) return drawMove(info);
      const m = measureRef.current;
      if (rulerRef.current) {
        if (!m?.dragging) return;
        const to = clampCell(info);
        if (to.x !== m.to.x || to.y !== m.to.y) drawMeasure({ ...m, to });
        return;
      }
      const d = dragRef.current;
      const r = rRef.current;
      if (!d || !r) return;
      if (d.kind === 'box') {
        r.setOverlay({ box: { x: Math.min(d.sx, info.sx), y: Math.min(d.sy, info.sy), w: Math.abs(info.sx - d.sx), h: Math.abs(info.sy - d.sy) } });
        return;
      }
      const tx = Math.max(0, Math.min(map.width - 1, info.cx)), ty = Math.max(0, Math.min(map.height - 1, info.cy));
      if (d.target && d.target.x === tx && d.target.y === ty && d.alt === info.alt) return;
      d.target = { x: tx, y: ty };
      d.alt = info.alt;
      const lead = d.lead;
      const dx = tx - lead.x, dy = ty - lead.y;
      let path: Cell[] | null;
      if (isGM) path = info.alt ? [{ x: lead.x, y: lead.y }, { x: tx, y: ty }] : findPath(map, lead, d.target, { grid });
      else path = playerPath(lead, d.target);
      d.path = path;
      const ghosts = d.group.map((tt) => ({ token: tt, x: tt.x + dx, y: tt.y + dy }));
      if (!path) {
        d.mv = null;
        r.setOverlay({ ghosts, pathLabel: isGM ? t('No path — hold Alt to ignore walls') : t('Unreachable'), pathColor: '#e05c5c', labelAt: { x: tx + 0.5, y: ty - 0.45 } });
        return;
      }
      const mv = movementInfo(lead, path);
      d.mv = mv;
      r.setOverlay({ ghosts, path: dx || dy ? path : null, pathColor: mv.color, pathLabel: dx || dy ? mv.label + (isGM && info.alt ? ' · ' + t('walls ignored') : '') : null, labelAt: { x: tx + 0.5, y: ty - 0.45 } });
    },
    onUp(info, moved) {
      if (drawOnRef.current) return drawUp(moved);
      if (rulerRef.current) {
        const m = measureRef.current;
        if (m) drawMeasure({ ...m, to: moved ? clampCell(info) : m.to, dragging: false });
        return;
      }
      const d = dragRef.current;
      dragRef.current = null;
      const r = rRef.current;
      r?.setOverlay({});
      hoverWallRef.current = null;
      if (!d || !moved) return;
      if (d.kind === 'box') {
        if (!r) return;
        const a = r.toWorld(Math.min(d.sx, info.sx), Math.min(d.sy, info.sy));
        const b = r.toWorld(Math.max(d.sx, info.sx), Math.max(d.sy, info.sy));
        const hits = map.tokens.filter((tt) => tt.x + 1 > a.x && tt.x < b.x && tt.y + 1 > a.y && tt.y < b.y).map((tt) => tt.id);
        setUI({ selectedTokenIds: [...new Set([...selected, ...hits])] });
        return;
      }
      const tt = d.target;
      if (!tt || (tt.x === d.lead.x && tt.y === d.lead.y)) return;
      if (!isGM) {
        if (map.movementLocked) return toast(t('The GM has locked movement'), 'warn');
        if (!d.path) return toast(t('Destination unreachable'), 'warn');
        if (inCombat && d.mv?.tooFar)
          return toast(
            t('Too far for this turn: {step} m requested, {left} m left (max run {run} m)', { step: d.mv.step, left: Math.max(0, Math.round((d.mv.run! - d.mv.used) * 10) / 10), run: d.mv.run }),
            'warn'
          );
        send('maps/moveToken', { mapId, tokenId: d.lead.id, x: tt.x, y: tt.y }).catch(quiet);
        return;
      }
      const dx = tt.x - d.lead.x, dy = tt.y - d.lead.y;
      if (d.group.length === 1) send('maps/moveToken', { mapId, tokenId: d.lead.id, x: tt.x, y: tt.y, ignoreWalls: !!info.alt }).catch(quiet);
      else {
        const moves = d.group.map((g) => ({ tokenId: g.id, x: Math.max(0, Math.min(map.width - 1, g.x + dx)), y: Math.max(0, Math.min(map.height - 1, g.y + dy)) }));
        send('maps/moveTokens', { mapId, moves, ignoreWalls: !!info.alt }).catch(quiet);
      }
    },
    onCancel() {
      if (drawOnRef.current) return drawCancel();
      if (rulerRef.current) {
        const m = measureRef.current;
        if (m) drawMeasure({ ...m, dragging: false });
        return;
      }
      dragRef.current = null;
      rRef.current?.setOverlay({});
    },
    onClick(info) {
      setMenu(null);
      if (drawOnRef.current) {
        if (tool === 'text') placeLabel(info);
        return;
      }
      if (rulerRef.current) return;
      if (info.alt) {
        ping(info);
        return;
      }
      // Players: a click on another character's token targets it (again: clears the target).
      if (!isGM && !placing) {
        const tok = rRef.current?.tokenAt(info.fx, info.fy);
        if (tok && !ownsToken(tok) && tok.actorId) return setTarget(tok.id);
      }
      if (placing) {
        if (info.cx < 0 || info.cy < 0 || info.cx >= map.width || info.cy >= map.height) return;
        spawnAt(placing.templateId, info.cx, info.cy);
        if (!info.shift) setPlacing(null);
        return;
      }
      // segment doors (icon or the door line) first, then tile doors
      const wd = rRef.current?.wallDoorAt(info.sx, info.sy) || null;
      const target = wd ? { id: wd.id, state: wd.door!.state, kind: wd.door!.kind } : doorAt(info.cx, info.cy);
      if (target) {
        if (isGM && !view.preview) {
          if (info.shift) {
            const secret = target.kind !== 'secret';
            send('maps/setDoor', { mapId, doorId: target.id, kind: secret ? 'secret' : 'door' }).then(
              () => toast(secret ? t('Secret door (hidden from players while closed)') : t('Regular door')),
              quiet
            );
          } else {
            const next = NEXT_DOOR_STATE[target.state] || 'closed';
            send('maps/setDoor', { mapId, doorId: target.id, state: next }).then(() => toast(t('Door: {state}', { state: doorLabel(next).toLowerCase() })), quiet);
          }
        } else if (!isGM) {
          send('maps/toggleDoor', { mapId, doorId: target.id }).catch(quiet);
        }
        return;
      }
      if (isGM && selected.size) setUI({ selectedTokenIds: [] });
    },
    onDblClick(info) {
      if (rulerRef.current || drawOnRef.current) return;
      const tok = rRef.current?.tokenAt(info.fx, info.fy);
      // A vehicle: its interior (who is aboard, seats); a character: its sheet.
      if (tok?.vehicleId && tok.actorId && actors[tok.actorId]) return openInterior(tok.actorId, tok.vehicleId);
      if (tok?.actorId && actors[tok.actorId] && (isGM || ownsToken(tok) || tok.disposition === 'pc')) openSheet(tok.actorId);
    },
    onContext(info) {
      if (rulerRef.current || drawOnRef.current) return;
      const tok = rRef.current?.tokenAt(info.fx, info.fy);
      if (info.cx < 0 || info.cy < 0 || info.cx >= map.width || info.cy >= map.height) {
        if (!tok) return;
      }
      if (isGM && tok && !selected.has(tok.id)) setUI({ selectedTokenIds: [tok.id] });
      const wd = !tok && (!isGM || !view.preview) ? rRef.current?.wallDoorAt(info.sx, info.sy) : null;
      const drawing = !tok && !view.preview ? rRef.current?.drawingAt(info.sx, info.sy, mayErase) : null;
      setMenu({ x: info.sx, y: info.sy, tokenId: tok?.id || null, wallDoorId: wd?.id || null, drawingId: drawing?.id || null, cell: { x: info.cx, y: info.cy }, fx: info.fx, fy: info.fy });
    },
    onLongPress(info) {
      if (rulerRef.current || drawOnRef.current) return; // touch: a press without moving measures / draws nothing, never pings
      const tok = rRef.current?.tokenAt(info.fx, info.fy);
      if (tok && ((isGM && !view.preview) || ownsToken(tok))) return handlers.onContext(info);
      ping(info);
      if (navigator.vibrate) try { navigator.vibrate(30); } catch {}
    },
    onHover(info) {
      const r = rRef.current;
      if (!r) return;
      if (rulerRef.current) {
        // The hover-wall overlay would wipe the ruler: skipped while measuring.
        if (tipRef.current) setTip((tipRef.current = null));
        r.canvas.style.cursor = 'crosshair';
        return;
      }
      if (drawOnRef.current) {
        if (tipRef.current) setTip((tipRef.current = null));
        r.canvas.style.cursor = tool === 'text' ? 'text' : 'crosshair';
        if (tool === 'eraser' && !drawRef.current) {
          const d = info ? r.drawingAt(info.sx, info.sy, mayErase) : null;
          if ((d?.id || null) !== (r.overlay.hoverDrawingId || null)) drawOverlay(d?.id || null);
        }
        return;
      }
      if (!info) {
        if (tipRef.current) setTip((tipRef.current = null));
        if (hoverWallRef.current && !placing) {
          hoverWallRef.current = null;
          r.setOverlay({});
        }
        return;
      }
      const tok = r.tokenAt(info.fx, info.fy);
      const wd = tok ? null : r.wallDoorAt(info.sx, info.sy);
      const door: DoorTarget | undefined = wd ? { ...wd.door!, id: wd.id } : doorAt(info.cx, info.cy);
      r.canvas.style.cursor = placing ? 'crosshair' : tok && (isGM || ownsToken(tok)) ? 'grab' : door ? 'pointer' : '';
      const hoverWallId = wd?.id || null;
      if (hoverWallId !== hoverWallRef.current && !placing) {
        hoverWallRef.current = hoverWallId;
        r.setOverlay(hoverWallId ? { hoverWallId } : {});
      }
      if (isGM && !view.preview) {
        const note = (map.notes || []).find((n) => n.x === info.cx && n.y === info.cy);
        const doorState = doorLabel(door?.state).toLowerCase();
        const doorTip = door
          ? `${door.name ? door.name + ' — ' : ''}${door.kind === 'secret' ? t('secret door, {state}', { state: doorState }) : doorState} · ${t('click: change · Shift+click: secret')}`
          : null;
        const text = note?.text || doorTip || (tok?.hidden ? t('{name} (hidden from players)', { name: tok.name }) : null);
        const key = text ? text + info.cx + ',' + info.cy : null;
        if (key !== tipRef.current) {
          tipRef.current = key;
          setTip(text ? { x: info.sx, y: info.sy, text } : null);
        }
      }
      if (placing) r.setOverlay({ hoverCell: { x: info.cx, y: info.cy }, hoverColor: '#e05c5c' });
    },
    onDropData(info, dt) {
      if (!isGM) return;
      const templateId = dt.getData('text/sr-template');
      if (templateId && info.cx >= 0 && info.cy >= 0 && info.cx < map.width && info.cy < map.height) spawnAt(templateId, info.cx, info.cy);
    },
  };

  // ---------------- toolbars ----------------
  const shownToPlayers = game.scene?.activeMapId === map.id;
  const activeName = (game.scene?.activeMapId && game.maps?.[game.scene.activeMapId]?.name) || t('no map');
  const mapOptions = Object.values(game.maps || {})
    .sort((a, b) => compare(a.folder || '', b.folder || '') || compare(a.name, b.name))
    .map((m) => ({ value: m.id, label: `${m.id === game.scene?.activeMapId ? '● ' : ''}${m.folder ? m.folder + ' › ' : ''}${m.name}` }));
  const previewOptions = [
    { value: '', label: t('GM view') },
    { value: 'party', label: t('Party view') },
    ...Object.values(game.users || {})
      .filter((u) => (u.characterIds || []).length)
      .map((u) => ({ value: u.id, label: t('{name}\'s view', { name: u.name }) })),
  ];
  const myTokens = (map.tokens || []).filter(ownsToken);
  const turnEntry = combat?.active ? (combat.entries || []).find((e) => e.id === combat.currentId) || null : null;

  const rulerButton = (
    <>
      <IconButton icon="📏" className={'map-ruler-btn' + (ruler ? ' on' : '')} aria-pressed={ruler} title={ruler ? t('Ruler on — drag to measure (M or Esc: off)') : t('Ruler: measure a distance and your weapons’ range (M)')} onClick={() => toggleRuler()} />
      <IconButton icon="✎" className={'map-ruler-btn map-draw-toggle' + (drawOn ? ' on' : '')} aria-pressed={drawOn} title={drawOn ? t('Drawing on — D or Esc: stop') : t('Draw on the map: arrows, areas, labels, laser pointer (D)')} onClick={() => toggleDraw()} />
    </>
  );

  const gmToolbar = (
    <div className={'map-toolbar' + (toolsOpen ? '' : ' collapsed')}>
      <IconButton icon={toolsOpen ? '◂' : '☰'} title={toolsOpen ? t('Collapse the toolbar') : t('Map tools')} onClick={() => setToolsOpen(!toolsOpen)} />
      {toolsOpen && (
        <>
          <Select className="map-tb-select" value={map.id} options={mapOptions} onChange={(id) => setUI({ viewMapId: id })} title={t('Map shown on your screen')} />
          {shownToPlayers ? (
            <Badge color="green" title={t('Players see this map')}>
              ● {t('Shown to players')}
            </Badge>
          ) : (
            <Button
              small
              variant="accent"
              onClick={() => send('maps/setActive', { mapId }).then(() => toast(t('Map shown to players'), 'success'), quiet)}
              title={t('Players see: {name}', { name: activeName })}
            >
              {t('Show to players')}
            </Button>
          )}
          <span className="map-tb-sep"></span>
          <Toggle label={t('Lock')} title={t('Block player movement')} value={map.movementLocked} onChange={(v) => send('maps/update', { mapId, patch: { movementLocked: v } }).catch(quiet)} />
          <Toggle label={t('Fog')} title={t('Fog of war for players')} value={map.fog !== false} onChange={(v) => send('maps/update', { mapId, patch: { fog: v } }).catch(quiet)} />
          <Select
            className="map-tb-select small"
            value={map.lighting || 'bright'}
            options={lightingOptions()}
            onChange={(v) => send('maps/update', { mapId, patch: { lighting: v } }).catch(quiet)}
            title={t('Ambient lighting')}
          />
          <Select
            className="map-tb-select small"
            value={String(map.weather?.visibility || 0)}
            options={[t('Clear weather'), t('Light rain / fog'), t('Moderate rain / fog'), t('Heavy rain / fog')].map((label, i) => ({ value: String(i), label }))}
            onChange={(v) => send('maps/update', { mapId, patch: { weather: { visibility: Number(v) } } }).catch(quiet)}
            title={t('Visibility (environmental modifier of ranged attacks)')}
          />
          <Select
            className="map-tb-select small"
            value={String(map.weather?.wind || 0)}
            options={[t('No wind'), t('Light wind'), t('Moderate wind'), t('Strong wind')].map((label, i) => ({ value: String(i), label }))}
            onChange={(v) => send('maps/update', { mapId, patch: { weather: { wind: Number(v) } } }).catch(quiet)}
            title={t('Wind (environmental modifier of ranged attacks)')}
          />
          {(map.walls || []).length > 0 && (
            <Toggle label={t('Show walls')} title={t('Draw the (segment) walls over the map — only you can see them')} value={showWalls} onChange={setShowWalls} />
          )}
          {isImageMap(map) && <Toggle label={t('Grid')} title={t("Subtle grid over the image")} value={showGrid} onChange={setShowGrid} />}
          {tileStyleToggle}
          <span className="map-tb-sep"></span>
          <Button
            small
            onClick={() =>
              send<string[]>('maps/placePCs', { mapId }).then((ids) => toast(ids?.length ? t('{n} PC(s) placed', { n: ids.length }) : t('All PCs are already on the map')), quiet)
            }
            title={t('Place a token for every PC missing from the map')}
          >
            {t('Place PCs')}
          </Button>
          <Select className="map-tb-select small" value={preview} options={previewOptions} onChange={setPreview} title={t('Preview what players see')} />
          <Toggle label={t('Unseen areas')} title={t("Tint cells no PC can see")} value={tintUnseen} onChange={setTintUnseen} />
          <span className="map-tb-sep"></span>
          <Button small variant={drawer ? 'primary' : 'default'} onClick={() => setDrawer(!drawer)} title={t('Drag NPCs from the bestiary onto the map')}>
            ☠ {t('Bestiary')}
          </Button>
          <Button small variant="ghost" onClick={() => setUI({ mapsEditId: map.id, mainTab: 'maps' })} title={t("Open the map editor")}>
            ✎ {t('Edit')}
          </Button>
        </>
      )}
      {rulerButton}
      <IconButton icon="⌖" title={t('Re-center the map')} onClick={() => rRef.current?.fit()} />
    </div>
  );

  const playerToolbar = (
    <div className="map-toolbar">
      <span className="map-title">{map.name}</span>
      {myTokens.map((tt) => (
        <Button key={tt.id} small variant="ghost" onClick={() => rRef.current?.centerOn(tt.x, tt.y, 32)} title={t('Center on {name}', { name: tt.name })}>
          ◎ {tt.name}
        </Button>
      ))}
      {isImageMap(map) && <Toggle label={t('Grid')} title={t("Subtle grid over the image")} value={showGrid} onChange={setShowGrid} />}
      {tileStyleToggle}
      {rulerButton}
      <IconButton icon="⌖" title={t('Re-center the map')} onClick={() => rRef.current?.fit()} />
    </div>
  );

  /** Draw bar (left edge): tools, colours, widths, fill, layer (GM), undo, clear, the players' switch (GM). */
  function drawBar() {
    const drawings = map.drawings || [];
    const playersCount = drawings.filter((d) => d.by !== 'gm').length;
    const shapeTool = tool !== 'laser' && tool !== 'eraser';
    return (
      <div className="map-draw-bar">
        <div className="map-draw-grid tools">
          {DRAW_TOOLS.map((d) => {
            const off = !canDraw && d.id !== 'laser' && d.id !== 'eraser';
            return (
              <button
                key={d.id}
                className={'map-draw-btn' + (tool === d.id ? ' on' : '')}
                disabled={off}
                aria-pressed={tool === d.id}
                title={off ? t('The GM has turned drawing off on this map') : t(d.label)}
                onClick={() => pickTool(d.id)}
              >
                {d.icon}
              </button>
            );
          })}
        </div>
        {/* Every row stays in place whatever the tool (the bar would jump under the pointer): unused ones are disabled. */}
        <div className="map-draw-grid colors">
          {DRAW_COLORS.map((c) => (
            <button
              key={c}
              className={'map-draw-swatch' + (drawColor === c ? ' on' : '')}
              style={{ '--sw': c } as CSSProperties}
              disabled={tool === 'eraser'}
              aria-pressed={drawColor === c}
              aria-label={t('Colour')}
              onClick={() => setDrawColor(c)}
            />
          ))}
        </div>
        <div className="map-draw-grid widths">
          {DRAW_WIDTHS.map((w, i) => (
            <button key={w} className={'map-draw-btn' + (drawWidth === w ? ' on' : '')} disabled={!shapeTool} aria-pressed={drawWidth === w} title={t(WIDTH_LABELS[i])} onClick={() => setDrawWidth(w)}>
              <span className="map-draw-width" style={{ height: w + 'px', background: drawColor }} />
            </button>
          ))}
        </div>
        <button
          className={'map-draw-btn wide' + (drawFill ? ' on' : '')}
          disabled={!FILLABLE.includes(tool as DrawingKind)}
          aria-pressed={drawFill}
          title={t('Light fill inside the area')}
          onClick={() => setDrawFill(!drawFill)}
        >
          {t('Fill')}
        </button>
        {isGM && (
          <div className="map-draw-grid layers">
            <button className={'map-draw-btn' + (drawLayer === 'party' ? ' on' : '')} disabled={!shapeTool} aria-pressed={drawLayer === 'party'} title={t('Everyone sees it, the table displays too')} onClick={() => setDrawLayer('party')}>
              {t('Party')}
            </button>
            <button className={'map-draw-btn gm' + (drawLayer === 'gm' ? ' on' : '')} disabled={!shapeTool} aria-pressed={drawLayer === 'gm'} title={t('Prep notes only you can see (dashed)')} onClick={() => setDrawLayer('gm')}>
              {t('GM')}
            </button>
          </div>
        )}
        <div className="map-draw-sep" />
        <button className="map-draw-btn wide" disabled={!myDrawings.length} title={t('Undo your last drawing (Ctrl+Z)')} onClick={undoDrawing}>
          ↶ {t('Undo')}
        </button>
        {isGM ? (
          <>
            <button className="map-draw-btn wide" disabled={!playersCount} title={t('Erase the players’ drawings on this map')} onClick={() => clearDrawings('players')}>
              {t('Clear players')}
            </button>
            <button className="map-draw-btn wide danger" disabled={!drawings.length} title={t('Erase every drawing on this map')} onClick={() => clearDrawings('all')}>
              {t('Clear all')}
            </button>
            <Toggle
              label={t('Players draw')}
              title={t('Players may draw on this map (the laser pointer always works)')}
              value={map.playersDraw !== false}
              onChange={(v) => send('maps/update', { mapId, patch: { playersDraw: v } }).catch(quiet)}
            />
          </>
        ) : (
          <button className="map-draw-btn wide" disabled={!myDrawings.length} title={t('Erase all your drawings on this map')} onClick={() => clearDrawings('mine')}>
            {t('Clear mine')}
          </button>
        )}
      </div>
    );
  }

  /** Ruler panel: distance, and the range bands of the ready ranged weapons when the measure starts on a token you control. */
  function rulerPanel() {
    const m = measure;
    const r = rRef.current;
    if (!m || !r || (m.from.x === m.to.x && m.from.y === m.to.y)) return null;
    const meters = cellDistance(m.from, m.to, mpc);
    const tok = m.tokenId ? (map.tokens || []).find((tt) => tt.id === m.tokenId) || null : null;
    const actor = tok?.actorId ? actors[tok.actorId] : null;
    const mine = !!tok && (isGM || ownsToken(tok)) && hasSheet(actor);
    const lines = mine && hasSheet(actor) ? rangeReport(actor.weapons, actor, meters) : [];
    // From one token to another: the target's line of sight and cover (as in the target banner).
    const end = tok ? (map.tokens || []).find((tt) => tt.id !== tok.id && !tt.hidden && m.to.x >= tt.x && m.to.x < tt.x + (tt.size || 1) && m.to.y >= tt.y && m.to.y < tt.y + (tt.size || 1)) || null : null;
    const cover = tok && end ? coverOf(tok, end) : null;
    if (!mine && !cover) return null;
    // Next to the end point; flipped to its left near the right edge, kept inside the map pane vertically.
    const p = r.toScreen(m.to.x + 1, m.to.y);
    const flip = p.x + 10 + RULER_PANEL_W > r.cssW;
    const left = flip ? r.toScreen(m.to.x, m.to.y).x - 10 : p.x + 10;
    const top = Math.max(8, Math.min(p.y, r.cssH - 40 - 22 * (lines.length + 2)));
    const weaponName = (l: RangeReportLine) => {
      const w = (hasSheet(actor) ? actor.weapons : []).find((x) => x.id === l.weaponId);
      return w ? itemLabel(w) : l.name;
    };
    const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '+0');
    return (
      <div className={'map-ruler-panel' + (flip ? ' flip' : '')} style={{ left: Math.round(left) + 'px', top: Math.round(top) + 'px' }}>
        <div className="map-ruler-head">
          📏 {tRich(t('{name} → {m} m'), { name: <strong key="name">{tok!.name}</strong>, m: meters })}
        </div>
        {cover && end && (
          <div className={'map-ruler-line map-cover-' + coverKey(cover)}>
            {t('{name}: {cover}', { name: end.name, cover: coverText(cover) || t('no cover') })}
          </div>
        )}
        {!mine ? null : lines.length ? (
          lines.map((l) => (
            <div key={l.weaponId || l.name} className={'map-ruler-line ' + rulerClass(l)}>
              {l.beyond
                ? t('{weapon} — out of range (max {m} m)', { weapon: weaponName(l), m: l.max ?? '?' })
                : l.tooClose
                  ? t('{weapon} — too close (min {m} m)', { weapon: weaponName(l), m: l.min ?? '?' })
                  : t('{weapon} — {band} {mod}', { weapon: weaponName(l), band: t(l.label), mod: signed(l.mod) })}
            </div>
          ))
        ) : (
          <div className="map-ruler-line faint">{t('No ready ranged weapon')}</div>
        )}
        {mine && <div className="map-ruler-foot">{t('+ environment at the roll')}</div>}
      </div>
    );
  }

  const attackPreset = () => {
    if (!attacking) return null;
    if (!attacking.weaponId) return { label: 'Attack', targetTokenId: targetTok?.id };
    const a = actors[attacking.actorId];
    const w = (hasSheet(a) ? a.weapons : []).find((x) => x.id === attacking.weaponId);
    return { skillId: w?.skill || 'exotic_weapon', weaponId: attacking.weaponId, label: `Attack — ${w?.name || ''}`, targetTokenId: targetTok?.id };
  };

  return (
    <div className="map-root" onContextMenu={(e) => e.preventDefault()}>
      <MapCanvas rendererRef={rRef} scene={scene} handlers={handlers} className={placing ? 'placing' : ''} autoFocus={phoneFocus} />
      {isGM ? gmToolbar : playerToolbar}
      <div className="map-banners">
        {map.movementLocked && <div className="map-banner warn">⊘ {t('Movement locked by the GM')}</div>}
        {!isGM && myStealth.map((c) => <div key={c.id} className="map-banner map-stealth-banner">
          🥷 {t('Sneaking: {n} hits', { n: c.hits })} · {c.status === 'gm' ? t('waiting for the GM') : t('the GM is deciding')}
          <button className="map-stealth-banner-x" onClick={() => send('stealth/drop', { checkId: c.id }).catch(quiet)} title={t('Withdraw')}>✕</button>
        </div>)}
        {view.preview && (
          <div className="map-banner info">
            {t('Preview: {view}', { view: previewOptions.find((o) => o.value === preview)?.label || '' })}{' '}
            <button className="map-banner-x" onClick={() => setPreview('')}>
              ✕
            </button>
          </div>
        )}
        {isGM && !shownToPlayers && <div className="map-banner dim">{t('Players see: {name}', { name: activeName })}</div>}
        {turnEntry && inCombat && (
          <div className="map-banner combat">
            {tRich(t('Round {round} · {name}\'s turn'), { round: combat.round, name: <strong key="name">{turnEntry.hidden && !isGM ? '???' : turnEntry.name}</strong> })}
          </div>
        )}
        {drawOn && (
          <div className="map-banner info map-draw-banner">
            <span>
              {tool === 'laser' ? '✦' : tool === 'eraser' ? '⌫' : '✎'} {t(DRAW_HINT[tool])}
              {!canDraw && tool === 'laser' ? ' · ' + t('the GM has turned drawing off on this map') : ''}
              <span className="map-draw-banner-pan"> · {t('two fingers or right-drag: pan')}</span>
            </span>
            <button className="map-banner-x" onClick={() => toggleDraw(false)} title={t('Stop drawing (Esc)')}>
              ✕
            </button>
          </div>
        )}
        {placing && (
          <div className="map-banner info">
            {t('Click a cell to place “{name}” ×{n} · Shift+click: place several · Esc: cancel', { name: placing.name, n: spawnOpts.count })}
          </div>
        )}
        {(targetTok || aimHere) && (
          <div className="map-banner target">
            {targetTok ? (
              <>
                🎯 {tRich(t('Target: {name}'), { name: <strong key="name">{targetTok.name}</strong> })}
                {targetMeters !== null ? ` · ${targetMeters} m` : ''}
                {targetCover && coverText(targetCover) ? <span className={'map-cover-' + coverKey(targetCover)}> · {coverText(targetCover)}</span> : null}
              </>
            ) : null}
            {aimHere ? (
              <>
                {targetTok ? ' · ' : ''}💣 {t('Aimed point ({x}, {y})', { x: aimHere.x, y: aimHere.y })}
              </>
            ) : null}
            {attackerTok && (
              <button
                className="map-banner-btn"
                onClick={() =>
                  setAttacking({ actorId: attackerTok.actorId!, weaponId: defaultWeapon(actors[attackerTok.actorId!], targetMeters, !!aimHere && !targetTok)?.id || null })
                }
                title={t('Attack roll for {name}', { name: attackerTok.name })}
              >
                ⚔ {isGM ? t('Attack with {name}', { name: attackerTok.name }) : t('verb::Attack')}
              </button>
            )}
            {groupIds.length > 1 && targetTok && (
              <button className="map-banner-btn" onClick={() => openGroupAttack({ mapId, tokenIds: groupIds, target: `t:${targetTok.id}` })} title={t('Group attack: several NPCs on one target')}>
                ⚔ {t('Group attack ({n})', { n: groupIds.length })}
              </button>
            )}
            {isGM && !attackerTok && targetTok && <span className="faint small">{t('select the attacker')}</span>}
            <button
              className="map-banner-x"
              onClick={() => {
                setTarget(null);
                setAimPoint(null);
              }}
              title={t('Clear the target')}
            >
              ✕
            </button>
          </div>
        )}
      </div>
      {attacking && hasSheet(actors[attacking.actorId]) && (
        <RollDialog game={game} actor={actors[attacking.actorId]} onClose={() => setAttacking(null)} preset={attackPreset() ?? undefined} />
      )}
      {!isGM && (
        <div className="map-hint">
          {t('Drag your token to move · click another token: target it · click a nearby door: open/close · double-click: sheet · Alt+click or long press: ping · M: ruler')}
        </div>
      )}
      {ruler && rulerPanel()}
      {drawOn && drawBar()}
      {isGM && drawer && <BestiaryDrawer game={game} opts={spawnOpts} setOpts={setSpawnOpts} placing={placing} setPlacing={setPlacing} onClose={() => setDrawer(false)} />}
      {tip && (
        <div className="map-tip" style={{ left: tip.x + 14 + 'px', top: tip.y + 14 + 'px' }}>
          {tip.text}
        </div>
      )}
      {sneakTokenId && <StealthModal game={game} mapId={mapId} tokenId={sneakTokenId} onClose={() => setSneakTokenId(null)} />}
      {lockDoor?.lock && createPortal(<LockDialog game={game} map={map} door={lockDoor} near={(tk) => tokenNearDoor(tk, lockDoor.id)} onClose={() => setLockDoor(null)} />, document.body)}
      {menu && (
        <ContextMenu menu={menu} onClose={() => setMenu(null)}>
          {menuContent(menu)}
        </ContextMenu>
      )}
    </div>
  );

  // ---------------- context menu content ----------------
  function menuContent(menu: MenuState): ReactNode {
    const close = () => setMenu(null);
    const act = (fn: () => unknown) => () => {
      close();
      fn();
    };
    const tok = menu.tokenId ? map.tokens.find((tt) => tt.id === menu.tokenId) : null;
    const { x, y } = menu.cell;
    if (tok) {
      const targets = isGM ? targetsFor(tok) : [tok];
      const ids = targets.map((tt) => tt.id);
      const multi = targets.length > 1;
      const hasTorch = !!tok.light?.radius;
      const st = tok.status || [];
      if (!isGM) {
        if (!ownsToken(tok)) {
          return (
            <>
              <div className="map-menu-head">{tok.name}</div>
              {tok.actorId && (
                <button className="map-menu-item" onClick={act(() => setTarget(tok.id))}>
                  {ui.targetTokenId === tok.id ? t('Stop targeting') : '🎯 ' + t('verb::Target')}
                </button>
              )}
              {tok.actorId && actors[tok.actorId] && (
                <button className="map-menu-item" onClick={act(() => openSheet(tok.actorId))}>
                  {t('Open the sheet')}
                </button>
              )}
              {tok.actorId && actors[tok.actorId] && !tok.vehicleId && (
                <button className="map-menu-item" onClick={act(() => openSocial({ targetTokenId: tok.id }))}>
                  💬 {t('Social test')}
                </button>
              )}
              <button className="map-menu-item" onClick={act(() => setAimPoint(mapId, tok.x, tok.y))}>
                💣 {t('Aim at this point (grenade)')}
              </button>
              <button className="map-menu-item" onClick={act(() => ping({ fx: menu.fx, fy: menu.fy }))}>
                {t('Ping here')}
              </button>
            </>
          );
        }
        return (
          <>
            <div className="map-menu-head">{tok.name}</div>
            <button className="map-menu-item" onClick={act(() => openSheet(tok.actorId))}>
              {t('Open the sheet')}
            </button>
            {canSneak(tok) && (
              <button className="map-menu-item" onClick={act(() => setSneakTokenId(tok.id))}>
                🥷 {t('verb::Sneak')}
              </button>
            )}
            <button className="map-menu-item" onClick={act(() => send('maps/updateToken', { mapId, tokenId: tok.id, patch: { light: hasTorch ? null : TORCH } }).catch(quiet))}>
              {hasTorch ? t('Turn off the light') : t('Turn on a flashlight')}
            </button>
            <div className="map-menu-row">
              {['à terre', 'à couvert'].map((s) => ( // stored status values (French)
                <button
                  key={s}
                  className={'chip' + (st.includes(s) ? ' on' : '')}
                  onClick={() => send('maps/updateToken', { mapId, tokenId: tok.id, patch: { status: st.includes(s) ? st.filter((v) => v !== s) : [...st, s] } }).catch(quiet)}
                >
                  {STATUS_GLYPHS[s] || ''} {statusText(s)}
                </button>
              ))}
            </div>
            <button className="map-menu-item" onClick={act(() => ping({ fx: menu.fx, fy: menu.fy }))}>
              {t('Ping here')}
            </button>
          </>
        );
      }
      const allHidden = targets.every((tt) => tt.hidden);
      const dispoColors: Record<string, string> = { pc: 'cyan', ally: 'green', neutral: 'amber', hostile: 'red' };
      return (
        <>
          <div className="map-menu-head">
            {multi ? t('{n} tokens selected', { n: targets.length }) : tok.name}
            {!multi && <Badge color={dispoColors[tok.disposition] || 'dim'}>{dispoLabel(tok.disposition)}</Badge>}
          </div>
          {!multi && tok.actorId && actors[tok.actorId] && (
            <button className="map-menu-item" onClick={act(() => openSheet(tok.actorId))}>
              {t('Open the sheet')}
            </button>
          )}
          {!multi && tok.actorId && actors[tok.actorId] && !tok.vehicleId && (
            <button className="map-menu-item" onClick={act(() => openSocial({ targetActorId: tok.actorId }))}>
              💬 {t('Social test')}
            </button>
          )}
          {!multi && canSneak(tok) && (tok.disposition === 'pc' || tok.disposition === 'ally' || actors[tok.actorId!]?.type === 'pc') && (
            <button className="map-menu-item" onClick={act(() => setSneakTokenId(tok.id))}>
              🥷 {t('verb::Sneak')}
            </button>
          )}
          {!multi && tok.actorId && (
            <button className="map-menu-item" onClick={act(() => setTarget(tok.id))} title={t('Target of the selected token\'s attacks')}>
              {ui.targetTokenId === tok.id ? t('Stop targeting') : '🎯 ' + t('verb::Target')}
            </button>
          )}
          {!multi && tok.actorId && (
            <button className="map-menu-item" onClick={act(() => openGroupAttack({ mapId, target: `t:${tok.id}` }))}>
              ⚔ {t('Attacked by a group…')}
            </button>
          )}
          {multi && groupIds.length > 0 && (
            <button className="map-menu-item" onClick={act(() => openGroupAttack({ mapId, tokenIds: groupIds, target: targetTok ? `t:${targetTok.id}` : undefined }))}>
              ⚔ {t('Group attack…')}
            </button>
          )}
          {targets.some((tt) => tt.actorId && actors[tt.actorId]?.type === 'npc') && (
            <button className="map-menu-item" onClick={act(() => openLoot([...new Set(targets.filter((tt) => tt.actorId && actors[tt.actorId]?.type === 'npc').map((tt) => tt.actorId!))]))}>
              💰 {multi ? t('Loot the bodies…') : t('Loot…')}
            </button>
          )}
          <button className="map-menu-item" onClick={act(() => updateTokens(ids, { hidden: !allHidden }))}>
            {allHidden ? t('Show to players') : t('Hide from players')}
          </button>
          <div className="map-menu-label">{t('Disposition')}</div>
          <div className="map-menu-row">
            {Object.entries(DISPO).map(([k, d]) => (
              <button
                key={k}
                className={'chip' + (targets.every((tt) => tt.disposition === k) ? ' on' : '')}
                style={{ '--chip': d.color } as CSSProperties}
                onClick={() => updateTokens(ids, { disposition: k })}
              >
                {t(d.label)}
              </button>
            ))}
          </div>
          <div className="map-menu-label">{t('Status')}</div>
          <div className="map-menu-row">
            {STATUSES.map((s) => {
              const on = targets.every((tt) => (tt.status || []).includes(s));
              return (
                <button
                  key={s}
                  className={'chip' + (on ? ' on' : '')}
                  onClick={() =>
                    Promise.all(
                      targets.map((tt) =>
                        send('maps/updateToken', { mapId, tokenId: tt.id, patch: { status: on ? (tt.status || []).filter((v) => v !== s) : [...new Set([...(tt.status || []), s])] } }).catch(quiet)
                      )
                    )
                  }
                >
                  {STATUS_GLYPHS[s] || ''} {statusText(s)}
                </button>
              );
            })}
          </div>
          <button className="map-menu-item" onClick={act(() => updateTokens(ids, { light: hasTorch ? null : TORCH }))}>
            {hasTorch ? t('Turn off the flashlight') : t('Flashlight (6 m)')}
          </button>
          <button className="map-menu-item" onClick={act(() => send('combat/add', { tokenIds: ids }).then(() => toast(t('Added to combat'), 'success'), quiet))}>
            {t('Add to combat')}
          </button>
          {!multi && (
            <button
              className="map-menu-item"
              onClick={act(async () => {
                const name = await promptText(t('Token name'), tok.name);
                if (name && name.trim()) send('maps/updateToken', { mapId, tokenId: tok.id, patch: { name: name.trim() } }).catch(quiet);
              })}
            >
              {t('Rename…')}
            </button>
          )}
          <button className="map-menu-item danger" onClick={act(() => removeTokens(ids))}>
            {t('Remove from the map')}
          </button>
        </>
      );
    }
    // empty cell
    const inside = x >= 0 && y >= 0 && x < map.width && y < map.height;
    // Blast markers covering this cell (GM: remove one — a cloud blown away, a marker no longer needed).
    const blastsHere = isGM ? mapBlasts.filter((b) => Math.hypot(b.x - x, b.y - y) <= Math.max(1, (Number(b.radius ?? b.reach) || 0) / (Number(map.metersPerCell) || 1) + 0.5)) : [];
    const aimItems = inside && (
      <>
        <button className="map-menu-item" onClick={act(() => setAimPoint(mapId, x, y))}>
          💣 {t('Aim at this point (grenade)')}
        </button>
        {aimHere && (
          <button className="map-menu-item" onClick={act(() => setAimPoint(null))}>
            {t('Clear the aimed point')}
          </button>
        )}
        {blastsHere.map((b) => (
          <button className="map-menu-item" key={b.id} onClick={act(() => send('attack/removeBlast', { blastId: b.id }).catch(quiet))}>
            ✕ {t('Remove: {what}', { what: blastLabel({ ...b, scattered: false }) || (typeof b.weaponName === 'string' ? b.weaponName : b.weaponName?.fr) || t('blast') })}
          </button>
        ))}
      </>
    );
    const wallDoor = menu.wallDoorId ? (map.walls || []).find((w) => w.id === menu.wallDoorId && w.door) : null;
    const door: DoorTarget | undefined = wallDoor ? { ...wallDoor.door!, id: wallDoor.id } : doorAt(x, y);
    // « Bypass the lock… »: a door with a lock, for a player with a token next to it (or the GM).
    const lockItem = door?.lock && (isGM || (map.tokens || []).some((tk) => ownsToken(tk) && tokenNearDoor(tk, door.id))) ? (
      <button className="map-menu-item" onClick={act(() => setLockDoor(door.id))}>
        🔓 {t('Bypass the lock…')}
      </button>
    ) : null;
    const drawingHere = menu.drawingId ? (map.drawings || []).find((d) => d.id === menu.drawingId) : null;
    const drawingItem = drawingHere ? (
      <button className="map-menu-item danger" onClick={act(() => send('maps/eraseDrawing', { mapId, id: drawingHere.id }).catch(quiet))}>
        ⌫ {drawingHere.kind === 'text' ? t('Erase the label “{text}”', { text: drawingHere.text || '' }) : t('Erase this drawing')}
      </button>
    ) : null;
    if (!isGM || view.preview) {
      return (
        <>
          <button className="map-menu-item" onClick={act(() => ping({ fx: menu.fx, fy: menu.fy }))}>
            {t('Ping here')}
          </button>
          {drawingItem}
          {!view.preview && lockItem}
          {aimItems}
        </>
      );
    }
    const lightsHere = (map.lights || []).filter((l) => l.x === x && l.y === y);
    const pcList = Object.values(actors)
      .filter((a): a is Actor => !!a && a.type === 'pc' && !('retired' in a && a.retired))
      .sort((a, b) => a.name.localeCompare(b.name));
    const notesHere = (map.notes || []).filter((n) => n.x === x && n.y === y);
    const hasDisplays = Object.keys(game.displays || {}).length > 0;
    return (
      <>
        <div className="map-menu-head">{t('Cell {x}, {y}', { x, y })}</div>
        <button className="map-menu-item" onClick={act(() => ping({ fx: menu.fx, fy: menu.fy }))}>
          {t('Ping here')}
        </button>
        {drawingItem}
        {inside && hasDisplays && map.id === game.scene?.activeMapId && (
          <button
            className="map-menu-item"
            title={t('Centre the table displays (shared screens) on this spot')}
            onClick={act(() => send('display/focus', { mapId, x: menu.fx, y: menu.fy, zoom: 40 }).catch(quiet))}
          >
            {t('Show on the table displays')}
          </button>
        )}
        {aimItems}
        {inside && (
          <>
            <button
              className="map-menu-item"
              onClick={act(() =>
                send<string[]>('maps/placePCs', { mapId, x, y }).then((ids) => toast(ids?.length ? t('{n} PC(s) placed', { n: ids.length }) : t('All PCs are already on the map')), quiet)
              )}
            >
              {t('Place PCs here')}
            </button>
            {pcList.length > 0 && (
              <>
                <div className="map-menu-label">{t('Place a PC here')}</div>
                <div className="map-menu-row">
                  {pcList.map((a) => {
                    const onMap = (map.tokens || []).some((tk) => tk.actorId === a.id);
                    return (
                      <button
                        key={a.id}
                        className="chip"
                        style={a.color ? ({ '--chip': a.color } as CSSProperties) : undefined}
                        title={onMap ? t('Move {name} here', { name: a.name }) : t('Place {name} here', { name: a.name })}
                        onClick={act(() => send('maps/placePCs', { mapId, x, y, actorIds: [a.id], move: true }).catch(quiet))}
                      >
                        {onMap ? '↦ ' : '＋ '}
                        {a.name}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            <button className="map-menu-item" onClick={act(() => send('maps/addLight', { mapId, light: { x, y, radius: 6, color: '#ffcc88', on: true } }).catch(quiet))}>
              {t('Add a light here')}
            </button>
            <button className="map-menu-item" title={t('A device on the grid, outside any host (Matrix tab › Grid)')} onClick={act(() => send('matrix/gridCreate', { mapId, x, y }).catch(quiet))}>
              {t('Add Matrix device here')}
            </button>
            <button
              className="map-menu-item"
              onClick={act(async () => {
                const text = await promptText(t('GM note (only you can see it)'));
                if (text && text.trim()) send('maps/addNote', { mapId, note: { x, y, text: text.trim() } }).catch(quiet);
              })}
            >
              {t('Add a note here')}
            </button>
            <button className="map-menu-item" onClick={act(() => setDrawer(true))}>
              {t('Place an NPC…')}
            </button>
          </>
        )}
        {door && (
          <>
            <div className="map-menu-label">{door.name ? t('Door — {name}', { name: door.name }) : t('Door')}</div>
            <div className="map-menu-row">
              {(['open', 'closed', 'locked'] as const).map((s) => (
                <button key={s} className={'chip' + (door.state === s ? ' on' : '')} onClick={() => send('maps/setDoor', { mapId, doorId: door.id, state: s }).catch(quiet)}>
                  {doorLabel(s)}
                </button>
              ))}
              <button
                className={'chip' + (door.kind === 'secret' ? ' on' : '')}
                style={{ '--chip': '#e0468f' } as CSSProperties}
                onClick={() => send('maps/setDoor', { mapId, doorId: door.id, kind: door.kind === 'secret' ? 'door' : 'secret' }).catch(quiet)}
              >
                {t('fem::Secret')}
              </button>
            </div>
            {lockItem}
          </>
        )}
        {lightsHere.map((l) => (
          <Fragment key={l.id}>
            <div className="map-menu-label">{t('Light')}</div>
            <div className="map-menu-row">
              <button className={'chip' + (l.on !== false ? ' on' : '')} onClick={() => send('maps/toggleLight', { mapId, lightId: l.id }).catch(quiet)}>
                {l.on !== false ? t('On') : t('light::Off')}
              </button>
              <button className="chip" onClick={act(() => send('maps/removeLight', { mapId, lightId: l.id }).catch(quiet))}>
                {t('Delete')}
              </button>
            </div>
          </Fragment>
        ))}
        {notesHere.map((n) => (
          <Fragment key={n.id}>
            <div className="map-menu-label">{t('Note')}</div>
            <div className="map-menu-note">{n.text}</div>
            <div className="map-menu-row">
              <button
                className="chip"
                onClick={act(async () => {
                  const text = await promptText(t('GM note'), n.text);
                  if (text != null) send('maps/updateNote', { mapId, noteId: n.id, patch: { text } }).catch(quiet);
                })}
              >
                {t('Edit')}
              </button>
              <button className="chip" onClick={act(() => send('maps/removeNote', { mapId, noteId: n.id }).catch(quiet))}>
                {t('Delete')}
              </button>
            </div>
          </Fragment>
        ))}
      </>
    );
  }
}

interface ContextMenuProps {
  menu: MenuState;
  onClose: () => void;
  children?: ReactNode;
}

function ContextMenu({ menu, onClose, children }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  useEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const pw = parent.clientWidth, ph = parent.clientHeight;
    const w = el.offsetWidth, h = el.offsetHeight;
    setPos({ left: Math.max(6, Math.min(menu.x, pw - w - 6)), top: Math.max(6, Math.min(menu.y, ph - h - 6)) });
  }, [menu.x, menu.y]);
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
  return (
    <div className="map-menu" ref={ref} style={{ left: pos.left + 'px', top: pos.top + 'px' }} onContextMenu={(e) => e.preventDefault()}>
      {children}
    </div>
  );
}

interface BestiaryDrawerProps {
  game: GameView;
  opts: { count: number; hidden: boolean };
  setOpts: (o: { count: number; hidden: boolean }) => void;
  placing: { templateId: string; name: string } | null;
  setPlacing: (p: { templateId: string; name: string } | null) => void;
  onClose: () => void;
}

function BestiaryDrawer({ game, opts, setOpts, placing, setPlacing, onClose }: BestiaryDrawerProps) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.values(game.bestiary || {})
      .filter((tt) => !needle || `${tt.name} ${tt.folder || ''} ${tt.metatype || ''}`.toLowerCase().includes(needle))
      .sort((a, b) => compare(a.folder || '', b.folder || '') || compare(a.name, b.name));
  }, [game.bestiary, q]);
  const groups: Array<{ folder: string; items: Template[] }> = [];
  for (const tt of list) {
    const f = tt.folder || '';
    if (!groups.length || groups[groups.length - 1].folder !== f) groups.push({ folder: f, items: [] });
    groups[groups.length - 1].items.push(tt);
  }
  return (
    <aside className="map-drawer">
      <header className="map-drawer-head">
        <strong>{t('Bestiary')}</strong>
        <IconButton icon="✕" title={t('Close')} onClick={onClose} />
      </header>
      <div className="map-drawer-opts">
        <SearchBox value={q} onChange={setQ} placeholder={t('Search for an NPC…')} />
        <div className="row spread">
          <span className="small muted">{t('Count')}</span>
          <NumberInput small value={opts.count} min={1} max={12} onChange={(v) => setOpts({ ...opts, count: v })} />
        </div>
        <Toggle label={t('Place hidden')} value={opts.hidden} onChange={(v) => setOpts({ ...opts, hidden: v })} />
      </div>
      <div className="map-drawer-list">
        {!list.length && <div className="empty small">{Object.keys(game.bestiary || {}).length ? t('No results') : t('Bestiary is empty')}</div>}
        {groups.map((g, gi) => (
          <Fragment key={gi + ':' + g.folder}>
            <div className="map-drawer-group">{g.folder || t('Miscellaneous')}</div>
            {g.items.map((tt) => (
              <div
                key={tt.id}
                className={'map-drawer-item' + (placing?.templateId === tt.id ? ' active' : '')}
                draggable="true"
                title={t('Drag onto the map, or click it then click a cell')}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/sr-template', tt.id);
                  e.dataTransfer.setData('text/plain', tt.name);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => setPlacing(placing?.templateId === tt.id ? null : { templateId: tt.id, name: tt.name })}
              >
                <span className="map-drawer-dot" style={{ background: tt.color || '#e05c5c' }}></span>
                <span className="grow">{tt.name}</span>
                {tt.npc?.professionalRating != null && <span className="small muted">{t('PR {n}', { n: tt.npc.professionalRating })}</span>}
              </div>
            ))}
          </Fragment>
        ))}
      </div>
    </aside>
  );
}
