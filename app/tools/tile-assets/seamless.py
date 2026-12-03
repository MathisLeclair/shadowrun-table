"""Make a texture tileable, then flatten its lighting. Writes flat_seamless_<stem>.png next to the input.
1. Roll the image by half: its edges meet in a central cross.
2. MOSS redraws that cross (masked img2img, denoise 0.92: lower keeps the seam step visible).
3. Paste the cross back with a feathered mask.
4. Flatten: subtract a wrap-around blur (removes a brighter side that shows as bands once tiled), keep the mean colour.
Usage: python seamless.py <work dir> <stem> "<short prompt>" [<stem> "<prompt>" ...]"""
import sys, pathlib
import numpy as np
from PIL import Image, ImageFilter
import comfy

BAND = 200
work = pathlib.Path(sys.argv[1])
pairs = list(zip(sys.argv[2::2], sys.argv[3::2]))
for stem, prompt in pairs:
    src = Image.open(work / f'{stem}.png').convert('RGB')
    W, H = src.size
    rolled = Image.fromarray(np.roll(np.roll(np.asarray(src), H // 2, 0), W // 2, 1))
    m = np.zeros((H, W), np.uint8)
    m[:, W // 2 - BAND // 2: W // 2 + BAND // 2] = 255
    m[H // 2 - BAND // 2: H // 2 + BAND // 2, :] = 255
    mask = Image.fromarray(m)
    names = (comfy.upload(rolled, f'srseam_{stem}.png'), comfy.upload(mask, f'srseam_{stem}_mask.png'))
    g = comfy.moss_graph(f'{prompt}, {comfy.STYLE_TEX}', W, H, 5, f'srmap/seam_{stem}',
                         negative='visible seam, straight line, border, perspective, blurry, low quality', inpaint=names, denoise=0.92)
    raw = comfy.fetch(comfy.run(g), work, f'_seamraw_{stem}')[0]
    fixed = Image.open(raw).convert('RGB').resize((W, H))
    tile = Image.composite(fixed, rolled, mask.filter(ImageFilter.GaussianBlur(BAND / 5)))
    a = np.asarray(tile).astype(np.float32)
    low = np.asarray(Image.fromarray(np.tile(a, (3, 3, 1)).astype(np.uint8)).filter(ImageFilter.GaussianBlur(W / 6))).astype(np.float32)[H:2 * H, W:2 * W]
    flat = np.clip(a - low + a.reshape(-1, 3).mean(0), 0, 255).astype(np.uint8)
    Image.fromarray(flat).save(work / f'flat_seamless_{stem}.png')
    print('flat_seamless', stem, flush=True)
