// A QR code drawn in the browser as SVG (qrcode-generator, no network, no eval: fits the strict CSP).
// Dark modules on a white square with the 4-module quiet zone scanners need, whatever the app's theme.
import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

/** One SVG path of the dark modules of `text` (error correction M), and its size in modules with the quiet zone. */
export function qrPath(text: string): { d: string; size: number } {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const q = 4;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      // Runs of dark modules on a row become one rectangle: a much shorter path.
      let len = 1;
      while (c + len < n && qr.isDark(r, c + len)) len++;
      d += `M${c + q} ${r + q}h${len}v1h-${len}z`;
      c += len - 1;
    }
  }
  return { d, size: n + 2 * q };
}

export function QrCode({ text, size = 280, title }: { text: string; size?: number; title?: string }) {
  const { d, size: n } = useMemo(() => qrPath(text), [text]);
  return (
    <svg className="inv-qr" width={size} height={size} viewBox={`0 0 ${n} ${n}`} role="img" aria-label={title} shapeRendering="crispEdges">
      {title && <title>{title}</title>}
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
