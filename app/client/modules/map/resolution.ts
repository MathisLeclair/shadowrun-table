// Drawing resolution of the map canvases (renderer.ts). Pure: tested by tools/test-map-tools.ts.

/** Most pixels drawn per canvas while the view moves: every frame of a pan or zoom redraws the whole map. */
export const MOTION_PIXELS = 2.6e6;
/** Never below this many canvas pixels per CSS pixel while moving (large screens without display scaling). */
export const MOTION_MIN_DPR = 0.75;
/** The view counts as moving until it has been still this long (ms); the map is then redrawn at full resolution. */
export const MOTION_HOLD_MS = 180;

/** Canvas pixels per CSS pixel while the view moves, for a canvas of cssW × cssH shown at `dpr` when still. */
export function motionDpr(cssW: number, cssH: number, dpr: number): number {
  const budget = Math.sqrt(MOTION_PIXELS / Math.max(1, cssW * cssH));
  return Math.min(dpr, Math.max(MOTION_MIN_DPR, budget));
}
