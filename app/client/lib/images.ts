// Imported images made reasonable before they reach the server: a runner file's images, a .chum5's portraits (mugshots).
// Phone photos and Chummer's raw portraits weigh several MB each; a runner carrying a few of them could no longer be
// exported in one runner file. Images larger than IMAGE_MAX_SIDE px, or heavier than IMAGE_LIGHT_BYTES, are scaled down
// and re-encoded in the browser: JPEG, or PNG when the image has transparency (Chummer reads both, not WebP: the
// portraits go back into .chum5 exports). Anything that fails to decode, animated GIFs and SVGs are kept as they are.

/** Longest side kept (px). */
export const IMAGE_MAX_SIDE = 2048;
/** Images at most this heavy and this large are kept untouched (bytes). */
export const IMAGE_LIGHT_BYTES = 1024 * 1024;
const JPEG_QUALITY = 0.85;

/** Size of an image scaled to fit IMAGE_MAX_SIDE (never enlarged). */
export function fitSize(w: number, h: number, max = IMAGE_MAX_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** The file name with the extension of `type` (« portrait.bmp » → « portrait.jpg »). */
export function renamed(name: string, type: string): string {
  const ext = type === 'image/png' ? '.png' : '.jpg';
  const base = (name || 'image').replace(/\.[a-z0-9]{2,5}$/i, '');
  return base + ext;
}

/**
 * The image, scaled down / re-encoded when it is too large or too heavy; the original when it is already light, is not a
 * raster image the browser decodes (SVG, animated GIF) or would not get smaller. `force`: re-encoded whatever its size (BMP).
 */
export async function shrinkImage(file: Blob, name = (file as File).name || 'image', force = false): Promise<{ blob: Blob; name: string; changed: boolean }> {
  const same = { blob: file, name, changed: false };
  if (/svg|gif/i.test(file.type) || /\.(svg|gif)$/i.test(name)) return same;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    return same;
  }
  try {
    if (!force && file.size <= IMAGE_LIGHT_BYTES && Math.max(bmp.width, bmp.height) <= IMAGE_MAX_SIDE) return same;
    const { w, h } = fitSize(bmp.width, bmp.height);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    if (!g) return same;
    g.drawImage(bmp, 0, 0, w, h);
    const type = hasAlpha(g, w, h) ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, JPEG_QUALITY));
    if (!blob || (!force && blob.size >= file.size)) return same;
    return { blob, name: renamed(name, type), changed: true };
  } finally {
    bmp.close();
  }
}

/** Any pixel not fully opaque? */
function hasAlpha(g: CanvasRenderingContext2D, w: number, h: number): boolean {
  const d = g.getImageData(0, 0, w, h).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
  return false;
}

const b64ToBytes = (b64: string): Uint8Array => Uint8Array.from(atob(b64.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
async function bytesToB64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The .chum5 text with each `<mugshot>` (base64 image) replaced by `fn(base64)` — pure, used by shrinkMugshots. */
export async function mapMugshots(xml: string, fn: (b64: string) => Promise<string>): Promise<string> {
  const re = /<mugshot>([^<]*)<\/mugshot>/g;
  const found = [...xml.matchAll(re)];
  if (!found.length) return xml;
  const out = await Promise.all(found.map((m) => fn(m[1]).catch(() => m[1])));
  let i = 0;
  return xml.replace(re, () => `<mugshot>${out[i++]}</mugshot>`);
}

/** A .chum5's portraits scaled down (shrinkImage); the text unchanged when it has none. */
export function shrinkMugshots(xml: string): Promise<string> {
  return mapMugshots(xml, async (b64) => {
    // A BMP (« Qk… »): the server stores PNG / JPEG / GIF / WebP portraits only, so it is re-encoded whatever its size.
    const bmp = /^\s*Qk/.test(b64);
    if (!bmp && b64.length <= IMAGE_LIGHT_BYTES * 1.37) return b64;
    const r = await shrinkImage(new Blob([b64ToBytes(b64) as BlobPart]), 'portrait', bmp);
    return r.changed ? bytesToB64(r.blob) : b64;
  });
}
