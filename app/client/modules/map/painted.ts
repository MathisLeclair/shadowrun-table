// Painted tile set (« Painted » tile style): AI-generated textures and prop sprites (ComfyUI, see
// tools/tile-assets/README.md) drawn by tileart.ts in place of the procedural art. Everything without an image here
// keeps the detailed procedural drawing, so a theme can be painted bit by bit.
import streetAsphalt from './painted/street/asphalt.webp';
import streetConcrete from './painted/street/concrete.webp';
import streetSidewalk from './painted/street/sidewalk.webp';
import crate1 from './painted/street/crate-1.webp';
import crate2 from './painted/street/crate-2.webp';
import barrel1 from './painted/street/barrel-1.webp';
import barrel2 from './painted/street/barrel-2.webp';
import barrel3 from './painted/street/barrel-3.webp';
import trash1 from './painted/street/trash-1.webp';
import trash2 from './painted/street/trash-2.webp';
import dumpster1 from './painted/street/dumpster-1.webp';
import car1 from './painted/street/car-1.webp';
import car2 from './painted/street/car-2.webp';

/** Ground materials: `,` exterior (asphalt), the strip of `,` along buildings (sidewalk), `.` interior floor. */
export type PaintedGround = 'exterior' | 'sidewalk' | 'floor';
/** Props: crates / barrels / trash for `c` cells, dumpsters over two `c` cells outside, cars for 2-wide `v`. */
export type PaintedProp = 'crate' | 'barrel' | 'trash' | 'dumpster' | 'car';

export interface PaintedTexture {
  img: HTMLImageElement;
  /** Cells covered by one repeat of the texture. */
  span: number;
}
/** A loaded tile set for one theme. Props: variants, long props lie lengthwise left to right. */
export interface PaintedSet {
  ground: Partial<Record<PaintedGround, PaintedTexture>>;
  props: Partial<Record<PaintedProp, HTMLImageElement[]>>;
}

interface SetSource {
  ground: Partial<Record<PaintedGround, { url: string; span: number }>>;
  props: Partial<Record<PaintedProp, string[]>>;
}
const STREET: SetSource = {
  ground: {
    exterior: { url: streetAsphalt, span: 6 },
    sidewalk: { url: streetSidewalk, span: 4 },
    floor: { url: streetConcrete, span: 6 },
  },
  props: {
    crate: [crate1, crate2],
    barrel: [barrel1, barrel2, barrel3],
    trash: [trash1, trash2],
    dumpster: [dumpster1],
    car: [car1, car2],
  },
};
/** Themes with a painted set (others draw exactly like « Detailed »). */
const SOURCES: Record<string, SetSource> = { street: STREET, industrial: STREET };
export const PAINTED_THEMES = Object.keys(SOURCES);

const loaded = new Map<SetSource, PaintedSet | 'loading' | 'failed'>();
const waiters = new Set<() => void>();

function load(src: SetSource): void {
  loaded.set(src, 'loading');
  const urls = [...Object.values(src.ground).map((g) => g!.url), ...Object.values(src.props).flat() as string[]];
  const imgs = new Map<string, HTMLImageElement>();
  let left = urls.length;
  const done = () => {
    if (--left > 0) return;
    if ([...imgs.values()].some((i) => !i.naturalWidth)) {
      loaded.set(src, 'failed');
      console.warn('[map] painted tile set failed to load');
    } else {
      const set: PaintedSet = { ground: {}, props: {} };
      for (const [k, g] of Object.entries(src.ground)) set.ground[k as PaintedGround] = { img: imgs.get(g!.url)!, span: g!.span };
      for (const [k, list] of Object.entries(src.props)) set.props[k as PaintedProp] = (list as string[]).map((u) => imgs.get(u)!);
      loaded.set(src, set);
    }
    for (const f of waiters) f();
    waiters.clear();
  };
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
  const src = SOURCES[theme];
  if (!src) return null;
  const st = loaded.get(src);
  if (st && typeof st === 'object') return st;
  if (st === 'failed') return null;
  if (onReady) waiters.add(onReady);
  if (!st) load(src);
  return null;
}
