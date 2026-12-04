"""Export picked ComfyUI outputs into the app's painted tile set (client/modules/map/painted/<folder>/), named the way
painted.ts finds them: tex-<surface>.webp, prop-<kind>-<n>.webp, decal-<kind>-<n>.webp, glow-<kind>-<n>.webp.

Textures: already tileable (seamless.py), resized to 1024 px, WebP.
Props: image + BiRefNet mask (<stem>_mask.png) -> RGBA, cropped to the object, longest side 512 px, a little brighter
       and more saturated than generated (they must stand out from the ground), WebP with alpha.
Decals: cut out like props (puddle, manhole, drain, litter), or for flat dark marks (oil, tyre, crack, grime — listed
        in "luma") keyed by darkness: generated on white, alpha = how dark a pixel is.
Glows: light on black, cropped to the light, no alpha (the map adds them: black adds nothing).
Long props must already lie lengthwise left to right. Exporting a kind replaces its earlier variants.

Usage: python export.py <work dir> <folder> <picks.json>
picks.json: { "textures": { "exterior": stem }, "props": { "car": [stems] }, "decals": { "oil": [stems] }, "luma": ["oil"],
              "glows": { "fire": [stems] } }
"""
import json, sys, pathlib
import numpy as np
from PIL import Image, ImageEnhance

work, folder, spec_path = pathlib.Path(sys.argv[1]), sys.argv[2], pathlib.Path(sys.argv[3])
spec = json.loads(spec_path.read_text(encoding='utf-8'))
out = pathlib.Path(__file__).resolve().parents[2] / 'client' / 'modules' / 'map' / 'painted' / folder
out.mkdir(parents=True, exist_ok=True)
luma = set(spec.get('luma', []))


def cutout(stem):
    im = Image.open(work / f'{stem}.png').convert('RGB')
    mask = Image.open(work / f'{stem}_mask.png').convert('L').resize(im.size)
    im.putalpha(mask)
    return im.crop(mask.point(lambda v: 255 if v > 40 else 0).getbbox())


def luma_key(stem):
    """Dark marks on white: colour = the mark, alpha = darkness (white paper becomes transparent)."""
    a = np.asarray(Image.open(work / f'{stem}.png').convert('RGB')).astype(np.float32)
    lum = a.mean(axis=2)
    alpha = np.clip((235 - lum) / 200, 0, 1) ** 0.8
    rgb = np.clip(a * 0.6, 0, 255)  # darker than the paper shows it, so marks read on asphalt
    im = Image.fromarray(np.dstack([rgb, alpha * 255]).astype(np.uint8), 'RGBA')
    return im.crop(Image.fromarray((alpha > 0.06).astype(np.uint8) * 255).getbbox())


def save(im, name, q=86):
    im.thumbnail((512, 512), Image.LANCZOS)
    dest = out / name
    im.save(dest, 'WEBP', quality=q, method=6)
    print(dest.name, im.size, dest.stat().st_size // 1024, 'KB')


def clear(prefix):
    for old in out.glob(f'{prefix}-*.webp'):
        old.unlink()


for name, stem in spec.get('textures', {}).items():
    im = Image.open(work / f'{stem}.png').convert('RGB').resize((1024, 1024), Image.LANCZOS)
    im.save(out / f'tex-{name}.webp', 'WEBP', quality=82, method=6)
    print(f'tex-{name}.webp', (out / f'tex-{name}.webp').stat().st_size // 1024, 'KB')

for kind, stems in spec.get('props', {}).items():
    clear(f'prop-{kind}')
    for i, stem in enumerate(stems):
        im = cutout(stem)
        rgb = ImageEnhance.Color(ImageEnhance.Brightness(im.convert('RGB')).enhance(1.12)).enhance(1.15)
        rgb.putalpha(im.getchannel('A'))
        save(rgb, f'prop-{kind}-{i + 1}.webp')

for kind, stems in spec.get('decals', {}).items():
    clear(f'decal-{kind}')
    for i, stem in enumerate(stems):
        save(luma_key(stem) if kind in luma else cutout(stem), f'decal-{kind}-{i + 1}.webp', q=80)

for kind, stems in spec.get('glows', {}).items():
    clear(f'glow-{kind}')
    for i, stem in enumerate(stems):
        # the models' "black" is a little lifted (dark brown behind fire): clip it, or the map shows a lit square
        a = np.asarray(Image.open(work / f'{stem}.png').convert('RGB')).astype(np.float32)
        a = np.clip((a - 28) * (255 / 227), 0, 255).astype(np.uint8)
        im = Image.fromarray(a)
        lit = Image.fromarray((a.max(axis=2) > 6).astype(np.uint8) * 255)
        save(im.crop(lit.getbbox()), f'glow-{kind}-{i + 1}.webp', q=82)
