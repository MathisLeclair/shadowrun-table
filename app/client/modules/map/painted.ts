// Painted tile set (« Painted » tile style): AI-generated textures, prop sprites and ground decals (ComfyUI, see
// tools/tile-assets/README.md) drawn by tileart.ts / renderer.ts in place of the procedural art. Everything without an
// image here keeps the detailed procedural drawing, so a theme can be painted bit by bit.
//
// Files are found by name (Vite glob), in painted/<folder>/:
//   tex-<surface>.webp         seamless texture: exterior (asphalt), sidewalk, floor, carpet, water, walltop, door, shutter;
//                              stairs and elevator are drawn once per flight / cabin, not repeated
//   prop-<kind>-<n>.webp       sprite, cut out, long props lying left to right: crate, barrel, trash, dumpster, car, van,
//                              bike; machine (1 cell) and rack (long) for `m`; pillar and lamp (outdoors) for `o`;
//                              table (1 cell), desk (long, 1 wide), conference (long, 2+ wide) for `T`; bed, sofa
//                              (backrest at the top), armchair for `b`; counter for `=` indoors
//   decal-<kind>-<n>.webp      ground mark, cut out: oil, tyre, crack, grime (dark marks), manhole, drain, litter, puddle
//   glow-<kind>-<n>.webp       light on black, added to the map: electric, fire, toxic (hazards), holo, neon (ground),
//                              lane (kerbs), spotlight and laser (on carpet: a club's dance floor)
// A theme reads the files of its folders in order, later folders overriding a key of earlier ones (variants replace),
// except vehicles, which add up (a street keeps its older cars next to the newer ones).

/** Textured surfaces. */
export type PaintedSurface = 'exterior' | 'sidewalk' | 'floor' | 'carpet' | 'water' | 'walltop' | 'door' | 'shutter' | 'stairs' | 'elevator';
/** Ground surfaces (tileart's ground pass). */
export type PaintedGround = 'exterior' | 'sidewalk' | 'floor' | 'carpet' | 'water';
export type PaintedProp =
  | 'crate' | 'barrel' | 'trash' | 'dumpster' | 'car' | 'van' | 'bike' | 'machine' | 'rack' | 'pillar' | 'lamp'
  | 'table' | 'desk' | 'conference' | 'bed' | 'sofa' | 'armchair' | 'counter';
export type PaintedDecal = 'oil' | 'tyre' | 'crack' | 'grime' | 'manhole' | 'drain' | 'litter' | 'puddle';
export type PaintedGlow = 'electric' | 'fire' | 'toxic' | 'holo' | 'neon' | 'lane' | 'spotlight' | 'laser';

export interface PaintedTexture {
  img: HTMLImageElement;
  /** Cells covered by one repeat of the texture. */
  span: number;
}
/** A loaded tile set for one theme. */
export interface PaintedSet {
  tex: Partial<Record<PaintedSurface, PaintedTexture>>;
  props: Partial<Record<PaintedProp, HTMLImageElement[]>>;
  decals: Partial<Record<PaintedDecal, HTMLImageElement[]>>;
  /** Light on black: draw with globalCompositeOperation 'lighter'. */
  glows: Partial<Record<PaintedGlow, HTMLImageElement[]>>;
}

/** Cells per texture repeat. */
const SPAN: Record<PaintedSurface, number> = { exterior: 6, sidewalk: 4, floor: 6, carpet: 4, water: 4, walltop: 3, door: 1, shutter: 1, stairs: 1, elevator: 1 };
/** Theme → folders under painted/ (base first). */
const THEME_FOLDERS: Record<string, string[]> = {
  street: ['street', 'tech'],
  industrial: ['street', 'tech', 'industrial'],
  corp: ['corp'],
  lab: ['corp', 'lab'],
  residential: ['residential'],
  bar: ['bar'],
  club: ['club'],
};
/** Prop kinds whose variants add up across a theme's folders instead of being replaced. */
const ADD_UP = new Set(['car', 'van', 'bike']);
export const PAINTED_THEMES = Object.keys(THEME_FOLDERS);

const FILES = import.meta.glob('./painted/*/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

interface SetSource {
  tex: Partial<Record<PaintedSurface, string>>;
  props: Partial<Record<PaintedProp, string[]>>;
  decals: Partial<Record<PaintedDecal, string[]>>;
  glows: Partial<Record<PaintedGlow, string[]>>;
}
function sourceFor(theme: string): SetSource | null {
  const folders = THEME_FOLDERS[theme];
  if (!folders) return null;
  const src: SetSource = { tex: {}, props: {}, decals: {}, glows: {} };
  for (const folder of folders) {
    const lists: { props: Record<string, string[]>; decals: Record<string, string[]>; glows: Record<string, string[]> } = { props: {}, decals: {}, glows: {} };
    for (const [path, url] of Object.entries(FILES).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))) {
      const m = /^\.\/painted\/([^/]+)\/(tex|prop|decal|glow)-([a-z]+)(?:-\d+)?\.webp$/.exec(path);
      if (!m || m[1] !== folder) continue;
      const [, , kind, key] = m;
      if (kind === 'tex') src.tex[key as PaintedSurface] = url;
      else (lists[kind === 'prop' ? 'props' : kind === 'decal' ? 'decals' : 'glows'][key] ??= []).push(url);
    }
    for (const [k, list] of Object.entries(lists.props)) src.props[k as PaintedProp] = ADD_UP.has(k) ? [...(src.props[k as PaintedProp] ?? []), ...list] : list;
    Object.assign(src.decals, lists.decals);
    Object.assign(src.glows, lists.glows);
  }
  return src;
}

const loaded = new Map<string, PaintedSet | 'loading' | 'failed'>();
const waiters = new Set<() => void>();

function load(theme: string, src: SetSource): void {
  loaded.set(theme, 'loading');
  const urls = [...new Set([...Object.values(src.tex), ...Object.values(src.props).flat(), ...Object.values(src.decals).flat(), ...Object.values(src.glows).flat()] as string[])];
  const imgs = new Map<string, HTMLImageElement>();
  let left = urls.length;
  const done = () => {
    if (--left > 0) return;
    if ([...imgs.values()].some((i) => !i.naturalWidth)) {
      loaded.set(theme, 'failed');
      console.warn('[map] painted tile set failed to load', theme);
    } else {
      const set: PaintedSet = { tex: {}, props: {}, decals: {}, glows: {} };
      for (const [k, url] of Object.entries(src.tex)) set.tex[k as PaintedSurface] = { img: imgs.get(url!)!, span: SPAN[k as PaintedSurface] };
      for (const [k, list] of Object.entries(src.props)) set.props[k as PaintedProp] = (list as string[]).map((u) => imgs.get(u)!);
      for (const [k, list] of Object.entries(src.decals)) set.decals[k as PaintedDecal] = (list as string[]).map((u) => imgs.get(u)!);
      for (const [k, list] of Object.entries(src.glows)) set.glows[k as PaintedGlow] = (list as string[]).map((u) => imgs.get(u)!);
      loaded.set(theme, set);
    }
    for (const f of waiters) f();
    waiters.clear();
  };
  if (!left) {
    left = 1;
    done();
    return;
  }
  for (const url of urls) {
    const img = new Image();
    img.decoding = 'async';
    img.onload = img.onerror = done;
    img.src = url;
    imgs.set(url, img);
  }
}

/**
 * The painted set of a theme once all its images are loaded; null while loading (or for a theme without one, or on
 * failure): draw the detailed art then. onReady runs once when a set that was loading arrives.
 */
export function paintedSet(theme: string, onReady?: () => void): PaintedSet | null {
  const st = loaded.get(theme);
  if (st && typeof st === 'object') return st;
  if (st === 'failed') return null;
  const src = st ? null : sourceFor(theme);
  if (!st && !src) return null;
  if (onReady) waiters.add(onReady);
  if (!st) load(theme, src!);
  return null;
}

/** Repeating pattern of a texture, anchored to cell (0, 0) in a context whose unit is one cell. Cached per context. */
const patterns = new WeakMap<CanvasRenderingContext2D, Map<HTMLImageElement, CanvasPattern | null>>();
export function texturePattern(ctx: CanvasRenderingContext2D, tex: PaintedTexture): CanvasPattern | null {
  let m = patterns.get(ctx);
  if (!m) patterns.set(ctx, (m = new Map()));
  if (!m.has(tex.img)) {
    const pat = ctx.createPattern(tex.img, 'repeat');
    pat?.setTransform(new DOMMatrix().scale(tex.span / tex.img.width));
    m.set(tex.img, pat);
  }
  return m.get(tex.img)!;
}
