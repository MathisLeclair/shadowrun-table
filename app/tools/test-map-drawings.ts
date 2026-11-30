// Map drawings tests: node tools/test-map-drawings.ts  (port 3202, exit code ≠ 0 on failure)
// 1) Pure rules of shared/drawings.ts (palette, validation, simplification, hit testing).  2) The maps actions end to
// end on an isolated server: who may draw / erase / clear, GM layer filtered out of player and display views, caps,
// the players' switch, the laser pointer relayed without a state broadcast, resize / duplicate / import.
import { startServer, login, client, settle } from './test-client.ts';
import {
  DRAW_COLORS, MAX_RAW_POINTS, MAX_STROKE_POINTS, MAX_TEXT, MAX_USER_DRAWINGS, canErase, cleanDrawingShape, cleanLaserPoints,
  cleanPoint, drawWidth, drawingDistance, fitStroke, normalizeDrawing, paletteColor, simplifyStroke, type DrawPoint, type DrawingShape,
} from '../shared/drawings.ts';
import type { TestClient } from './test-client.ts';
import type { MapDrawing } from '../shared/types.ts';

let failures = 0, passes = 0;
function ok(cond: unknown, msg: string) {
  if (cond) passes++;
  else {
    failures++;
    console.error('  ✗ ' + msg);
  }
}
async function rejects(p: Promise<unknown>, re: RegExp, msg: string) {
  try {
    await p;
    ok(false, msg + ' (should have failed)');
  } catch (e) {
    ok(re.test((e as Error).message), `${msg} — got “${(e as Error).message}”`);
  }
}

// ---------------------------------------------------------------------------
// 1. shared/drawings.ts
// ---------------------------------------------------------------------------
console.log('shared/drawings.ts');
{
  const map = { width: 20, height: 10 };
  ok(paletteColor(' #3FD6D0 ') === '#3fd6d0' && paletteColor('#123456') === null && paletteColor(42) === null, 'palette colours only (case-insensitive)');
  ok(drawWidth(5) === 4 && drawWidth(100) === 7 && drawWidth('x') === 4 && drawWidth(1) === 2, 'width snaps to the nearest allowed one');
  ok(JSON.stringify(cleanPoint([3.14159, 2.71828], map)) === '[3.14,2.72]', 'points rounded to 0.01 cell');
  ok(JSON.stringify(cleanPoint([-50, 99], map)) === '[-2,12]', 'points kept near the grid');
  ok(cleanPoint([NaN, 1], map) === null && cleanPoint('1,2', map) === null, 'bad points refused');

  const straight: DrawPoint[] = Array.from({ length: 50 }, (_, i) => [i * 0.2, 1]);
  ok(simplifyStroke(straight).length === 2, 'a straight stroke keeps its two ends');
  const zigzag: DrawPoint[] = [[0, 0], [1, 1], [2, 0], [3, 1], [4, 0]];
  ok(simplifyStroke(zigzag).length === 5, 'a zigzag keeps its corners');
  const noisy: DrawPoint[] = Array.from({ length: 3000 }, (_, i) => [i * 0.005, Math.sin(i) * 3]);
  ok(fitStroke(noisy).length <= MAX_STROKE_POINTS, `a long noisy stroke fits in ${MAX_STROKE_POINTS} points`);

  const err = (raw: unknown) => {
    const r = cleanDrawingShape(raw, map);
    return typeof r === 'string' ? r : null;
  };
  const shape = (raw: unknown) => cleanDrawingShape(raw, map) as DrawingShape;
  const base = { color: DRAW_COLORS[0], width: 4 };
  ok(err({ ...base, kind: 'spray', points: [[1, 1]] }) === 'Unknown drawing tool', 'unknown tool refused');
  ok(err({ kind: 'pen', color: '#ff00ff', points: [[1, 1], [2, 2]] }) === 'This colour is not in the palette', 'colour outside the palette refused');
  ok(err({ ...base, kind: 'pen', points: [] }) === 'Invalid drawing' && err({ ...base, kind: 'pen', points: [[1, 'a']] }) === 'Invalid drawing', 'empty or bad points refused');
  ok(err({ ...base, kind: 'pen', points: Array.from({ length: MAX_RAW_POINTS + 1 }, () => [1, 1]) }) === 'Too many points in this stroke', 'raw point cap');
  ok(err({ ...base, kind: 'arrow', points: [[1, 1], [1.01, 1]] }) === 'This drawing is too small', 'zero-length arrow refused');
  ok(err({ ...base, kind: 'text', points: [[1, 1]], text: '   ' }) === 'Type a label', 'empty label refused');
  const line = shape({ ...base, kind: 'line', points: [[1, 1], [5, 5], [3, 8]], fill: true });
  ok(line.points.length === 2 && line.points[1][0] === 3 && !line.fill, 'a line keeps its first and last points, never a fill');
  const rect = shape({ ...base, kind: 'rect', points: [[1, 1], [4, 3]], fill: true });
  ok(rect.fill === true, 'rectangles may be filled');
  const label = shape({ ...base, kind: 'text', points: [[2, 2], [9, 9]], text: '  breach\n  here  ' + 'x'.repeat(300) });
  ok(label.points.length === 1 && label.text!.startsWith('breach here') && label.text!.length === MAX_TEXT, 'label: one anchor, spaces collapsed, capped');
  const pen = shape({ ...base, kind: 'pen', points: straight });
  ok(pen.points.length === 2 && pen.width === 4, 'pen strokes are simplified');
  ok(shape({ ...base, kind: 'pen', points: [[3, 3]] }).points.length === 2, 'a one-point pen stroke becomes a dot');

  ok(Math.abs(drawingDistance({ kind: 'line', points: [[0, 0], [10, 0]] }, 5, 1) - 1) < 1e-9, 'distance to a line');
  ok(drawingDistance({ kind: 'rect', points: [[0, 0], [4, 4]] }, 2, 2) === 2, 'inside an empty rectangle: distance to its outline');
  ok(drawingDistance({ kind: 'rect', points: [[0, 0], [4, 4]], fill: true }, 2, 2) === 0, 'inside a filled rectangle: 0');
  ok(Math.abs(drawingDistance({ kind: 'circle', points: [[5, 5], [8, 5]] }, 5, 5) - 3) < 1e-9, 'circle centre: the radius away from the ink');
  ok(drawingDistance({ kind: 'circle', points: [[5, 5], [8, 5]], fill: true }, 6, 5) === 0, 'inside a filled circle: 0');
  ok(drawingDistance({ kind: 'pen', points: [[0, 0], [2, 0], [2, 2]] }, 2.5, 1) === 0.5, 'distance to a pen stroke');
  ok(drawingDistance({ kind: 'text', points: [[1, 1]] }, 1, 1) === Infinity, 'labels are hit by their drawn box (renderer)');

  const mine = { by: 'u1', layer: 'party' as const };
  ok(canErase(mine, { id: 'u1', role: 'player' }) && !canErase(mine, { id: 'u2', role: 'player' }) && canErase(mine, { id: 'gm', role: 'gm' }), 'players erase their own, the GM anything');
  ok(!canErase({ by: 'u1', layer: 'gm' }, { id: 'u1', role: 'player' }), 'never a GM-layer drawing for a player');

  let n = 0;
  const stored = normalizeDrawing({ id: 'd1', by: 'u1', layer: 'gm', kind: 'circle', points: [[1, 1], [3, 1]], color: '#E0468F', width: 7, ts: 5 }, map, () => 'new' + ++n);
  ok(stored?.id === 'd1' && stored.layer === 'gm' && stored.color === '#e0468f' && stored.ts === 5, 'stored drawings keep id, author, layer, time');
  ok(normalizeDrawing({ kind: 'circle', points: [[1, 1]], color: '#e0468f' }, map, () => 'x') === null, 'unusable stored drawing dropped');
  ok(normalizeDrawing({ kind: 'pen', points: [[1, 1], [2, 2]], color: '#e0468f' }, map, () => 'fresh')?.id === 'fresh', 'missing id: a new one');
  ok(Array.isArray(cleanLaserPoints([[1, 1], [2, 2]], map)) && cleanLaserPoints([], map) === 'Invalid drawing', 'laser points');
}

// ---------------------------------------------------------------------------
// 2. Server
// ---------------------------------------------------------------------------
console.log('server (port 3202)');
const TABLE = 'draw';
const srv = await startServer({
  port: Number(process.env.SR_TEST_PORT) || 3202,
  tables: [{
    id: TABLE, pack: 'blank', gmPassword: 'gm-pw',
    state: {
      version: 1, config: { gmPassword: 'gm-pw', campaignName: 'Drawings test', lang: 'en' }, users: {}, log: [],
      actors: { pcA: { id: 'pcA', type: 'pc', name: 'Alpha' }, pcB: { id: 'pcB', type: 'pc', name: 'Bravo' } },
    },
  }],
});
const clients: TestClient[] = [];
const open = async (token: string) => {
  const c = await client(srv.url, token, { table: TABLE });
  clients.push(c);
  return c;
};
/** States a client received during `ms` after `fn` (0 = the action broadcast nothing). */
async function statesDuring(c: TestClient, fn: () => Promise<unknown>, ms = 250): Promise<number> {
  let n = 0;
  const on = () => n++;
  c.socket.on('state', on);
  await fn();
  await settle(ms);
  c.socket.off('state', on);
  return n;
}
try {
  const gm = await open(await login(srv.url, { role: 'gm', password: 'gm-pw', table: TABLE }));
  const p1 = await open(await login(srv.url, { role: 'player', name: 'Ann', characterId: 'pcA', table: TABLE }));
  const p2 = await open(await login(srv.url, { role: 'player', name: 'Ben', characterId: 'pcB', table: TABLE }));
  await settle();
  const ann = p1.state.me.id, ben = p2.state.me.id;

  const mapId = await gm.send<string>('maps/import', {
    map: {
      name: 'Plan', width: 12, height: 8, lighting: 'bright', fog: true,
      tiles: Array.from({ length: 8 }, (_, y) => (y === 0 || y === 7 ? '#'.repeat(12) : '#' + '.'.repeat(10) + '#')),
      tokens: [{ id: 'tA', actorId: 'pcA', name: 'Alpha', x: 2, y: 2, disposition: 'pc' }],
    },
  });
  const otherId = await gm.send<string>('maps/import', { map: { name: 'Elsewhere', width: 6, height: 6, tiles: Array(6).fill('......') } });
  await gm.send('maps/setActive', { mapId });
  const { token: dispToken } = await gm.send<{ id: string; token: string }>('display/create', { name: 'Table' });
  const disp = await open(dispToken);
  await settle();
  ok(gm.state.maps[mapId].playersDraw === true && Array.isArray(gm.state.maps[mapId].drawings), 'new maps: no drawings, players may draw');

  // ----- GM: party and GM layers -----
  const cyan = DRAW_COLORS[0], magenta = DRAW_COLORS[1];
  const gmArrow = await gm.send<string>('maps/draw', { mapId, drawing: { kind: 'arrow', points: [[2, 2], [8, 5]], color: magenta, width: 4 } });
  const gmPrep = await gm.send<string>('maps/draw', { mapId, drawing: { layer: 'gm', kind: 'rect', points: [[1, 1], [4, 3]], color: magenta, width: 2, fill: true } });
  await gm.send('maps/draw', { mapId: otherId, drawing: { kind: 'line', points: [[1, 1], [3, 3]], color: cyan, width: 2 } });
  await settle();
  const gmMap = gm.state.maps[mapId];
  ok(gmMap.drawings.length === 2 && gmMap.drawings.find((d) => d.id === gmPrep)?.layer === 'gm', 'the GM sees both layers');
  ok(gmMap.drawings.every((d) => d.by === 'gm'), 'the GM is the author');
  const pView = p1.state.maps[mapId].drawings.map((d) => d.id);
  ok(pView.join() === gmArrow, `players get the party layer only (got ${pView.join()})`);
  ok(disp.state.maps[mapId].drawings.map((d) => d.id).join() === gmArrow, 'table displays get the party layer only');
  ok(!JSON.stringify(p1.state).includes(gmPrep) && !JSON.stringify(disp.state).includes(gmPrep), 'no trace of the GM layer for players and displays');

  // ----- players -----
  const straight = Array.from({ length: 200 }, (_, i) => [1 + i * 0.04, 4]);
  const annPen = await p1.send<string>('maps/draw', { mapId, drawing: { kind: 'pen', points: straight, color: cyan, width: 7 } });
  await settle();
  const stored = gm.state.maps[mapId].drawings.find((d) => d.id === annPen) as MapDrawing;
  ok(stored?.by === ann && stored.layer === 'party' && stored.points.length === 2, 'player pen stroke stored simplified, by the player, on the party layer');
  ok(p2.state.maps[mapId].drawings.some((d) => d.id === annPen), 'other players see it');
  await rejects(p1.send('maps/draw', { mapId, drawing: { layer: 'gm', kind: 'line', points: [[1, 1], [3, 3]], color: cyan } }), /Only the GM draws on the GM layer/, 'players never draw on the GM layer');
  await rejects(p1.send('maps/draw', { mapId: otherId, drawing: { kind: 'line', points: [[1, 1], [3, 3]], color: cyan } }), /Map not found/, 'players draw on the shown map only');
  await rejects(p1.send('maps/draw', { mapId, drawing: { kind: 'line', points: [[1, 1], [3, 3]], color: '#00ff00' } }), /not in the palette/, 'palette enforced');
  await rejects(p1.send('maps/draw', { mapId: 'nope', drawing: { kind: 'line', points: [[1, 1], [3, 3]], color: cyan } }), /Map not found/, 'unknown map');
  const benLabel = await p2.send<string>('maps/draw', { mapId, drawing: { kind: 'text', points: [[6, 6]], text: 'breach here', color: cyan, width: 4 } });

  // ----- erasing -----
  await rejects(p2.send('maps/eraseDrawing', { mapId, id: annPen }), /only erase your own/, 'a player cannot erase another player’s drawing');
  await rejects(p1.send('maps/eraseDrawing', { mapId, id: gmArrow }), /only erase your own/, 'nor the GM’s');
  await rejects(p1.send('maps/eraseDrawing', { mapId, id: gmPrep }), /only erase your own/, 'nor a GM-layer drawing (even by id)');
  await rejects(p1.send('maps/eraseDrawing', { mapId, id: 'drw_missing' }), /Drawing not found/, 'unknown drawing');
  ok((await p1.send<number>('maps/eraseDrawing', { mapId, id: annPen })) === 1, 'players erase their own');
  ok((await gm.send<number>('maps/eraseDrawing', { mapId, drawingIds: [benLabel, 'drw_missing'] })) === 1, 'the GM erases anyone’s, several at once');
  await settle();
  ok(!gm.state.maps[mapId].drawings.some((d) => d.id === annPen || d.id === benLabel), 'erased drawings are gone');

  // ----- the players' switch -----
  await rejects(p1.send('maps/update', { mapId, patch: { playersDraw: false } }), /GM-only/, 'only the GM switches player drawing');
  const keep = await p1.send<string>('maps/draw', { mapId, drawing: { kind: 'circle', points: [[5, 5], [7, 5]], color: cyan, width: 2 } });
  await gm.send('maps/update', { mapId, patch: { playersDraw: false } });
  await settle();
  ok(p1.state.maps[mapId].playersDraw === false, 'players see the switch');
  await rejects(p1.send('maps/draw', { mapId, drawing: { kind: 'line', points: [[1, 1], [3, 3]], color: cyan } }), /turned drawing off/, 'switched off: players cannot draw');
  ok((await p1.send<number>('maps/clearDrawings', { mapId, scope: 'mine' })) === 1, 'switched off: players still erase their own');
  ok(!(await p1.send<number>('maps/eraseDrawing', { mapId, id: keep }).catch(() => 0)), 'already erased by « clear mine »');
  await gm.send('maps/update', { mapId, patch: { playersDraw: true } });

  // ----- caps -----
  for (let i = 0; i < MAX_USER_DRAWINGS; i++) await p2.send('maps/draw', { mapId, drawing: { kind: 'line', points: [[1, 1], [2 + i * 0.01, 3]], color: cyan, width: 2 } });
  await rejects(p2.send('maps/draw', { mapId, drawing: { kind: 'line', points: [[1, 1], [3, 3]], color: cyan } }), /already have 100 drawings/, `at most ${MAX_USER_DRAWINGS} drawings per player and map`);
  ok(!!(await p1.send<string>('maps/draw', { mapId, drawing: { kind: 'line', points: [[1, 1], [3, 3]], color: cyan } })), 'the cap is per player');

  // ----- clearing -----
  await rejects(p1.send('maps/clearDrawings', { mapId, scope: 'all' }), /GM-only/, 'players cannot clear everything');
  await rejects(p1.send('maps/clearDrawings', { mapId, scope: 'players' }), /GM-only/, 'nor everyone’s drawings');
  ok((await gm.send<number>('maps/clearDrawings', { mapId, scope: 'players' })) === MAX_USER_DRAWINGS + 1, 'GM: clear the players’ drawings');
  await settle();
  ok(gm.state.maps[mapId].drawings.map((d) => d.id).sort().join() === [gmArrow, gmPrep].sort().join(), 'the GM’s drawings stay');

  // ----- laser pointer: relayed, never stored, no state broadcast -----
  for (const c of clients) c.events.length = 0;
  const broadcasts = await statesDuring(gm, () => p1.send('maps/laser', { mapId, id: 'lz1', points: [[2, 2], [3, 3]], color: cyan, done: false }));
  await p1.send('maps/laser', { mapId, id: 'lz1', points: [[4, 4]], color: cyan, done: true });
  await settle(150);
  ok(broadcasts === 0, `a laser chunk broadcasts no state (got ${broadcasts})`);
  for (const [name, c] of [['GM', gm], ['other player', p2], ['display', disp]] as const) {
    const got = c.events.filter((e) => e.ev === 'maps/laser').map((e) => e.data as { id: string; userId: string; points: DrawPoint[]; done: boolean; name: string });
    ok(got.length === 2 && got[0].id === 'lz1' && got[0].userId === ann && got[0].name === 'Alpha' && got[0].points.length === 2 && got[1].done, `${name} receives the laser chunks`);
  }
  ok(!JSON.stringify(gm.state.maps[mapId]).includes('lz1'), 'laser strokes are never stored');
  await rejects(p1.send('maps/laser', { mapId, id: 'bad id!', points: [[1, 1]], color: cyan }), /Invalid drawing/, 'laser id checked');
  await rejects(p1.send('maps/laser', { mapId, id: 'lz2', points: [[1, 1]], color: '#abcdef' }), /not in the palette/, 'laser colour checked');
  await rejects(p1.send('maps/laser', { mapId: otherId, id: 'lz3', points: [[1, 1]], color: cyan }), /Map not found/, 'laser on the shown map only');
  await gm.send('maps/update', { mapId, patch: { playersDraw: false } });
  ok((await p1.send('maps/laser', { mapId, id: 'lz4', points: [[1, 1]], color: cyan, done: true })) === undefined, 'the laser works even when drawing is switched off');
  await gm.send('maps/update', { mapId, patch: { playersDraw: true } });
  await settle(200);
  ok((await statesDuring(gm, () => p1.send('ui/ping', { mapId, x: 1, y: 1 }))) === 0, 'pings broadcast no state either');

  // ----- resize, duplicate, import, clear all -----
  await gm.send('maps/resize', { mapId, width: 14, height: 10, anchor: 'se' });
  await settle();
  const moved = gm.state.maps[mapId].drawings.find((d) => d.id === gmArrow)!;
  ok(moved.points[0][0] === 4 && moved.points[0][1] === 4, `drawings follow the content on a resize (got ${JSON.stringify(moved.points[0])})`);
  const copyId = await gm.send<string>('maps/duplicate', { mapId });
  await settle();
  const copy = gm.state.maps[copyId].drawings;
  ok(copy.length === 2 && !copy.some((d) => d.id === gmArrow || d.id === gmPrep), 'a duplicated map keeps its drawings under new ids');
  const importedId = await gm.send<string>('maps/import', {
    map: {
      name: 'Imported', width: 6, height: 6, tiles: Array(6).fill('......'), playersDraw: false,
      drawings: [
        { id: 'keep', by: 'u9', layer: 'party', kind: 'arrow', points: [[1, 1], [4, 4]], color: cyan, width: 4, ts: 1 },
        { id: 'bad', kind: 'arrow', points: [[1, 1]], color: cyan },
        { id: 'ugly', kind: 'pen', points: [[1, 1], [2, 2]], color: '#000000' },
      ],
    },
  });
  await settle();
  const imported = gm.state.maps[importedId];
  ok(imported.playersDraw === false && imported.drawings.map((d) => d.id).join() === 'keep', 'import: valid drawings kept, the others dropped');
  ok((await gm.send<number>('maps/clearDrawings', { mapId, scope: 'all' })) === 2, 'GM: clear all');
  await settle();
  ok(!gm.state.maps[mapId].drawings.length && !p1.state.maps[mapId].drawings.length, 'nothing left');
} catch (err) {
  failures++;
  console.error('  ✗ crashed:', err, srv.output().slice(-3000));
} finally {
  for (const c of clients) c.close();
  srv.stop();
}

console.log(`${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
