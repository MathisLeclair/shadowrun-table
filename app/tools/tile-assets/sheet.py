"""Contact sheet of generate.py output: one row per asset, one column per model × seed, labelled with the file stem.
Props are shown cut out (BiRefNet mask) on a dark checker, decals luminance-keyed, glows as rendered (on black),
textures tiled 2×2 (seams show).
Usage: python sheet.py <work dir> <out.jpg> [kind ...]   (kinds: tex prop decal glow; default all)"""
import re, sys, pathlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont

work, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
kinds = set(sys.argv[3:]) or {'tex', 'prop', 'decal', 'glow'}
TH = 220
try:
    font = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 13)
except OSError:
    font = ImageFont.load_default()

rows: dict[str, list[pathlib.Path]] = {}
for p in sorted(work.glob('*.png')):
    m = re.match(r'^(zimage|moss|proc)_(tex|prop|decal|glow)_(.+)_(\d+)$', p.stem)
    if m and m.group(2) in kinds:
        rows.setdefault(f'{m.group(2)}_{m.group(3)}', []).append(p)
cols = max((len(v) for v in rows.values()), default=1)


def checker(w, h):
    a = np.indices((h, w)).sum(axis=0) // 12 % 2
    return Image.fromarray(np.where(a[..., None], 34, 26).repeat(3, axis=2).astype(np.uint8))


def tile(p, kind):
    im = Image.open(p).convert('RGB')
    if kind == 'tex':
        t = im.resize((TH // 2, TH // 2), Image.LANCZOS)
        cell = Image.new('RGB', (TH, TH))
        for i in range(2):
            for j in range(2): cell.paste(t, (i * TH // 2, j * TH // 2))
        return cell
    if kind == 'glow':
        im.thumbnail((TH, TH))
        cell = Image.new('RGB', (TH, TH))
        cell.paste(im, ((TH - im.width) // 2, (TH - im.height) // 2))
        return cell
    if kind == 'decal':
        a = np.asarray(im).astype(np.float32)
        alpha = np.clip((235 - a.mean(axis=2)) / 200, 0, 1)
        rgba = Image.fromarray(np.dstack([a * 0.6, alpha * 255]).astype(np.uint8), 'RGBA')
    else:
        mask = Image.open(p.with_name(p.stem + '_mask.png')).convert('L').resize(im.size)
        rgba = im.copy(); rgba.putalpha(mask)
    rgba.thumbnail((TH - 8, TH - 8))
    bg = checker(TH, TH) if kind == 'prop' else Image.new('RGB', (TH, TH), (110, 112, 118))
    bg.paste(rgba, ((TH - rgba.width) // 2, (TH - rgba.height) // 2), rgba)
    return bg


sheet = Image.new('RGB', (cols * (TH + 6) + 6, len(rows) * (TH + 22) + 6), (18, 20, 24))
d = ImageDraw.Draw(sheet)
for r, (name, files) in enumerate(rows.items()):
    y = 6 + r * (TH + 22)
    for c, p in enumerate(files):
        x = 6 + c * (TH + 6)
        sheet.paste(tile(p, name.split('_')[0]), (x, y + 18))
        d.text((x, y + 1), p.stem, font=font, fill=(230, 210, 120))
sheet.save(out, quality=86)
print(out, sheet.size, len(rows), 'rows')
