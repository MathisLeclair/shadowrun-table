"""Export picked ComfyUI outputs into the app's painted tile set (client/modules/map/painted/<theme>/).

Textures: already tileable (seamfix.py + flatten.py), resized and saved as WebP.
Props: image + BiRefNet mask (<stem>_mask.png) -> RGBA, cropped to the object, longest side 512 px, WebP with alpha.
Cars and other long props must already lie lengthwise left to right.

Usage: python export.py <work dir> <theme> <spec.json>
spec.json: { "textures": { "asphalt": "flat_seamless_x", ... }, "props": { "crate": ["prop_crate_11", ...], ... } }
"""
import json, sys, pathlib
from PIL import Image

work, theme, spec_path = pathlib.Path(sys.argv[1]), sys.argv[2], pathlib.Path(sys.argv[3])
spec = json.loads(spec_path.read_text(encoding='utf-8'))
out = pathlib.Path(__file__).resolve().parents[2] / 'client' / 'modules' / 'map' / 'painted' / theme
out.mkdir(parents=True, exist_ok=True)

for name, stem in spec.get('textures', {}).items():
    im = Image.open(work / f'{stem}.png').convert('RGB').resize((1024, 1024), Image.LANCZOS)
    im.save(out / f'{name}.webp', 'WEBP', quality=82, method=6)
    print('texture', name, (out / f'{name}.webp').stat().st_size // 1024, 'KB')

for name, stems in spec.get('props', {}).items():
    for i, stem in enumerate(stems):
        im = Image.open(work / f'{stem}.png').convert('RGB')
        mask = Image.open(work / f'{stem}_mask.png').convert('L').resize(im.size)
        im.putalpha(mask)
        box = mask.point(lambda v: 255 if v > 40 else 0).getbbox()
        im = im.crop(box)
        im.thumbnail((512, 512), Image.LANCZOS)
        dest = out / f'{name}-{i + 1}.webp'
        im.save(dest, 'WEBP', quality=86, method=6)
        print('prop', dest.name, im.size, dest.stat().st_size // 1024, 'KB')
