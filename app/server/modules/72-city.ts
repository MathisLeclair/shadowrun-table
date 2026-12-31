// City map (« Seattle » tab): which table map is the city, its districts (traced shapes, data/city/*.json) and where each
// lifestyle's home is (lifestyle.place, set by shop/move in 40-shop.ts). Players see their own runners' homes; another
// runner's home only once the GM « invites » one of their runners there (place.guests). GM places (meets, run targets,
// contacts…) live in state.city.places: hidden until revealed to some or all players. See docs/modules/city.md.
import { deepClone } from '../../shared/util.ts';
import { districtAt, PLACE_LIMITS, placeVisibleTo, playerPlace, sanitizeCityPlace } from '../../shared/city.ts';
import { activeCity, cityShapes, guessCityMap, shapesForMap } from '../lib/city.ts';
import type { ActionContext, Actor, ActorId, CityPin, CityPlace, CityState, CityView, GameView, Lifestyle, ServerModule, SessionUser, TableState, UserId } from '../../shared/types.ts';
import { allQuestIds } from '../lib/storylines.ts';

const str = (v: unknown, max = 80): string => String(v ?? '').trim().slice(0, max);

function ensureSlice(state: TableState): CityState {
  const c = (state.city = state.city && typeof state.city === 'object' ? state.city : ({} as CityState));
  c.mapId = typeof c.mapId === 'string' && c.mapId ? c.mapId : null;
  c.shapes = typeof c.shapes === 'string' && c.shapes ? c.shapes : null;
  c.districts = Array.isArray(c.districts) ? c.districts.filter((d) => d && typeof d.id === 'string' && Array.isArray(d.rings)) : [];
  c.places = Array.isArray(c.places) ? c.places : [];
  return c;
}

/** Places cleaned against the active city (districts recomputed); drops broken entries and duplicate ids. */
function cleanPlaces(state: TableState): void {
  const c = ensureSlice(state);
  const city = activeCity(state);
  const seen = new Set<string>();
  const out: CityPlace[] = [];
  for (const raw of c.places || []) {
    const id = typeof (raw as CityPlace)?.id === 'string' ? (raw as CityPlace).id.slice(0, 60) : '';
    if (!id || seen.has(id)) continue;
    const p = sanitizeCityPlace(raw, city, id);
    if (!p) continue;
    // links to maps / quests that no longer exist are dropped
    p.mapIds = p.mapIds.filter((m) => state.maps?.[m]);
    // quests of a storyline put away stay linked (server/lib/storylines.ts)
    const quests = allQuestIds(state);
    p.questIds = p.questIds.filter((q) => quests.has(q));
    seen.add(id);
    out.push(p);
  }
  c.places = out.slice(0, PLACE_LIMITS.places);
}

const playerIds = (state: TableState): UserId[] => Object.keys(state.users || {});

function getPlace(ctx: ActionContext, placeId: unknown): CityPlace {
  const p = (ensureSlice(ctx.state).places || []).find((x) => x.id === placeId);
  if (!p) return ctx.fail('Place not found');
  return p;
}

/** The GM's fields a place payload may set (everything but id, district, reveals and timestamps). */
const PLACE_FIELDS = ['name', 'kind', 'x', 'y', 'body', 'playerLabel', 'playerBody', 'mapIds', 'questIds'] as const;

/** Merge a GM payload onto a place; the result is cleaned, links checked against the table. */
function applyPlace(ctx: ActionContext, base: Partial<CityPlace>, patch: unknown, id: string): CityPlace {
  if (!patch || typeof patch !== 'object') return ctx.fail('Invalid change');
  const city = activeCity(ctx.state);
  if (!city) return ctx.fail('No city map on this table');
  const merged: Record<string, unknown> = { ...base };
  for (const k of PLACE_FIELDS) if ((patch as Record<string, unknown>)[k] !== undefined) merged[k] = (patch as Record<string, unknown>)[k];
  const p = sanitizeCityPlace(merged, city, id);
  if (!p) return ctx.fail('A place needs a name and a spot on the map');
  for (const m of p.mapIds) if (!ctx.state.maps?.[m]) ctx.fail('Map not found');
  const quests = allQuestIds(ctx.state);
  for (const q of p.questIds) if (!quests.has(q)) ctx.fail('Quest not found');
  return p;
}

/**
 * Copy the districts of the city map's shapes into the state (first time, or when the map changed); later boots only
 * add districts missing by id and refresh their outlines, keeping the GM's names.
 */
function syncDistricts(state: TableState): void {
  const c = ensureSlice(state);
  const map = (c.mapId && state.maps?.[c.mapId]) || (!c.mapId ? guessCityMap(state) : null);
  const shapes = shapesForMap(map);
  if (!shapes) return;
  if (c.shapes !== shapes.id) {
    c.shapes = shapes.id;
    c.districts = deepClone(shapes.districts);
    return;
  }
  const byId = new Map(c.districts.map((d) => [d.id, d]));
  c.districts = shapes.districts.map((s) => {
    const own = byId.get(s.id);
    return own ? { ...deepClone(s), name: own.name || s.name } : deepClone(s);
  });
}

function findLifestyle(ctx: ActionContext, actorId: unknown, lifestyleId: unknown): { actor: Actor; lf: Lifestyle } {
  const actor = ctx.state.actors?.[actorId as ActorId];
  if (!actor) return ctx.fail('Character not found');
  const lf = (actor.lifestyles || []).find((l) => l.id === lifestyleId);
  if (!lf) return ctx.fail('Lifestyle not found');
  return { actor, lf };
}

/** Homes of every runner (PCs) that are on the map. */
function allPins(state: TableState): CityPin[] {
  const pins: CityPin[] = [];
  for (const a of Object.values(state.actors || {})) {
    if (!a || a.type !== 'pc') continue;
    for (const l of a.lifestyles || []) {
      const p = l?.place;
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      pins.push({
        actorId: a.id, lifestyleId: l.id, actor: a.name, lifestyle: l.name, ...(l.nameEn ? { lifestyleEn: l.nameEn } : {}), base: l.base, x: p.x, y: p.y, district: p.district ?? null,
        layout: l.home?.layout ?? null, own: true, guests: [...(p.guests || [])],
      });
    }
  }
  return pins;
}

/** The view slice: city map image + districts + the homes this user may see. */
function cityView(state: TableState, user: SessionUser | null): CityView {
  const city = activeCity(state);
  if (!city) return { map: null, districts: [], pins: [], places: [] };
  const m = city.map;
  const view: CityView = {
    map: { id: m.id, name: m.name, width: m.width, height: m.height, background: m.background! },
    districts: city.districts,
    pins: allPins(state),
    places: deepClone(state.city?.places || []),
  };
  if (user) {
    view.places = (state.city?.places || []).filter((p) => placeVisibleTo(p, user.id)).map(playerPlace);
    const mine = new Set(user.characterIds || []);
    view.pins = view.pins
      .filter((p) => mine.has(p.actorId) || p.guests.some((g) => mine.has(g)))
      .map((p) => ({ ...p, own: mine.has(p.actorId), guests: [] }));
  }
  return view;
}

const mod: ServerModule = {
  name: 'city',

  init(state) {
    ensureSlice(state);
    syncDistricts(state);
    cleanPlaces(state);
    // Re-traced shapes (lakes, road numbers now inside their district): stored homes follow the current outlines.
    const city = activeCity(state);
    if (city?.districts.length) {
      for (const a of Object.values(state.actors || {})) {
        for (const l of a?.lifestyles || []) {
          if (l?.place && Number.isFinite(l.place.x) && Number.isFinite(l.place.y)) l.place.district = districtAt(city.districts, l.place.x, l.place.y)?.id || null;
        }
      }
    }
  },

  actions: {
    // GM: which map is the city (null = guess from the traced images), district names { id: name }.
    'city/settings': {
      role: 'gm',
      handler(ctx: ActionContext, { mapId, names }: { mapId?: string | null; names?: Record<string, unknown> }) {
        const c = ensureSlice(ctx.state);
        if (mapId !== undefined) {
          if (mapId !== null && mapId !== '' && !ctx.state.maps?.[String(mapId)]) ctx.fail('Map not found');
          c.mapId = mapId ? String(mapId) : null;
          c.shapes = null;
          c.districts = [];
          syncDistricts(ctx.state);
          cleanPlaces(ctx.state);
        }
        if (names && typeof names === 'object') {
          for (const d of c.districts) {
            if (!Object.prototype.hasOwnProperty.call(names, d.id)) continue;
            const n = str(names[d.id], 40);
            d.name = n || cityShapes().find((s) => s.id === c.shapes)?.districts.find((x) => x.id === d.id)?.name || d.id;
          }
        }
        return { mapId: c.mapId, shapes: c.shapes };
      },
    },

    // GM: runners whose players may see this home (« invited » there). guests = actor ids of PCs.
    'city/invite': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, lifestyleId, guests }: { actorId?: ActorId; lifestyleId?: string; guests?: unknown }) {
        const { lf } = findLifestyle(ctx, actorId, lifestyleId);
        if (!lf.place) ctx.fail('This home is not on the map');
        if (!Array.isArray(guests)) return ctx.fail('Invalid list');
        const ids = [...new Set(guests.map((g) => String(g)))].filter((g) => g !== actorId && ctx.state.actors?.[g]?.type === 'pc').slice(0, 40);
        if (ids.length) lf.place!.guests = ids;
        else delete lf.place!.guests;
        return { guests: ids };
      },
    },

    // ----- GM places -----
    // { place: { name, kind?, x, y, body?, playerLabel?, playerBody?, mapIds?, questIds? } } → id. Starts hidden.
    'city/placeAdd': {
      role: 'gm',
      handler(ctx: ActionContext, { place }: { place?: unknown }) {
        const c = ensureSlice(ctx.state);
        if ((c.places || []).length >= PLACE_LIMITS.places) ctx.fail('Too many places on the map ({max} max)', { max: PLACE_LIMITS.places });
        const id = ctx.uid('place');
        const p = applyPlace(ctx, { kind: 'other', revealedTo: [] }, place, id);
        p.revealedTo = [];
        delete p.revealedAt;
        p.ts = ctx.now;
        c.places!.push(p);
        return id;
      },
    },
    // { placeId, patch: same fields as placeAdd } (x, y move it; the district follows)
    'city/placeUpdate': {
      role: 'gm',
      handler(ctx: ActionContext, { placeId, patch }: { placeId?: string; patch?: unknown }) {
        const old = getPlace(ctx, placeId);
        const p = applyPlace(ctx, old, patch, old.id);
        p.revealedTo = old.revealedTo;
        if (old.revealedAt) p.revealedAt = old.revealedAt;
        p.ts = ctx.now;
        const c = ensureSlice(ctx.state);
        c.places = c.places!.map((x) => (x.id === old.id ? p : x));
        return { place: p };
      },
    },
    'city/placeDelete': {
      role: 'gm',
      handler(ctx: ActionContext, { placeId }: { placeId?: string }) {
        const p = getPlace(ctx, placeId);
        const c = ensureSlice(ctx.state);
        c.places = c.places!.filter((x) => x.id !== p.id);
        return { ok: true };
      },
    },
    // { placeId, to: 'all' | [userId] } → { notified }. Players who get it for the first time are notified.
    'city/placeReveal': {
      role: 'gm',
      handler(ctx: ActionContext, { placeId, to }: { placeId?: string; to?: unknown }) {
        const p = getPlace(ctx, placeId);
        const players = playerIds(ctx.state);
        let fresh: UserId[];
        if (to === 'all') {
          fresh = p.revealedTo === 'all' ? [] : players.filter((id) => !(p.revealedTo as UserId[]).includes(id));
          if (p.revealedTo !== 'all') p.revealedAt = ctx.now;
          p.revealedTo = 'all';
        } else {
          const ids = (Array.isArray(to) ? to : [to]).map(String).filter((id) => players.includes(id));
          if (!ids.length) return ctx.fail('Choose at least one player');
          if (p.revealedTo === 'all') return { notified: [] };
          const before = p.revealedTo;
          fresh = [...new Set(ids)].filter((id) => !before.includes(id));
          p.revealedTo = [...before, ...fresh];
          if (fresh.length) p.revealedAt = ctx.now;
        }
        if (fresh.length) {
          ctx.log({
            kind: 'system',
            author: 'MJ',
            i18n: { key: 'New place on the city map: {name}', params: { name: p.playerLabel || p.name } },
            ...(to === 'all' ? {} : { to: [...fresh, 'gm'] }),
          });
          ctx.emitTo(to === 'all' ? 'players' : fresh, 'sfx', { id: 'notify' });
        }
        return { notified: fresh };
      },
    },
    // { placeId, from?: [userId] } — hidden again from those players, or from everyone.
    'city/placeHide': {
      role: 'gm',
      handler(ctx: ActionContext, { placeId, from }: { placeId?: string; from?: unknown }) {
        const p = getPlace(ctx, placeId);
        if (Array.isArray(from)) {
          const some = from.map(String);
          const base = p.revealedTo === 'all' ? playerIds(ctx.state) : p.revealedTo;
          p.revealedTo = base.filter((id) => !some.includes(id));
        } else p.revealedTo = [];
        if (!p.revealedTo.length) delete p.revealedAt;
        return { revealedTo: p.revealedTo };
      },
    },

    // GM: take a home off the map (the player places it again for free).
    'city/unplace': {
      role: 'gm',
      handler(ctx: ActionContext, { actorId, lifestyleId }: { actorId?: ActorId; lifestyleId?: string }) {
        const { lf } = findLifestyle(ctx, actorId, lifestyleId);
        delete lf.place;
        return { ok: true };
      },
    },
  },

  filter(view: GameView, user: SessionUser, full: TableState) {
    view.city = cityView(full, user);
    // Other runners' sheets: no home / spot unless one of the user's runners is invited there.
    const mine = new Set(user.characterIds || []);
    for (const [id, a] of Object.entries(view.actors || {})) {
      if (mine.has(id) || !Array.isArray((a as Actor).lifestyles)) continue;
      for (const l of (a as Actor).lifestyles) {
        if (l.place?.guests?.some((g) => mine.has(g))) delete l.place.guests;
        else {
          delete l.place;
          delete l.home;
        }
      }
    }
  },

  gmFilter(view: GameView, _user: SessionUser, full: TableState) {
    view.city = cityView(full, null);
  },
};

export default mod;
