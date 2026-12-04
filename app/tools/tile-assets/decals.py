"""Procedural ground marks, for the kinds the image models draw badly (they paint twigs for cracks, whole tyres for tyre
marks, ink splats for puddles): dark marks on white, like the generated decals, so export.py keys them by darkness ("luma").
Writes proc_decal_<kind>_<seed>.png into the work dir; contact-sheet them with sheet.py like the others.
Usage: python decals.py <work dir> [seed ...]"""
import sys, math, pathlib
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

work = pathlib.Path(sys.argv[1])
seeds = [int(s) for s in sys.argv[2:]] or [1, 2, 3]
N = 512


def noise(rng, size, scale):
    """Smooth value noise in 0..1."""
    small = rng.random((max(2, size // scale), max(2, size // scale)))
    im = Image.fromarray((small * 255).astype(np.uint8)).resize((size, size), Image.BICUBIC)
    return np.asarray(im.filter(ImageFilter.GaussianBlur(scale / 4))).astype(np.float32) / 255


def blob(rng, rx, ry, rough):
    """Soft irregular stain mask 0..1 centred in the canvas."""
    y, x = np.mgrid[0:N, 0:N].astype(np.float32)
    ang = np.arctan2(y - N / 2, x - N / 2)
    wob = sum(rng.uniform(0.03, 0.09) / (k - 1) ** 0.5 * np.sin(k * ang + rng.uniform(0, 6.3)) for k in range(2, 6))
    r = np.hypot((x - N / 2) / rx, (y - N / 2) / ry) * (1 - wob) + (noise(rng, N, 24) - 0.5) * rough
    return np.clip((1 - r) * 4, 0, 1)


def to_png(dark, tint=(40, 38, 36)):
    """dark 0..1 -> RGB on white."""
    d = np.clip(dark, 0, 1)[..., None]
    rgb = 255 * (1 - d) + np.array(tint, np.float32) * d
    return Image.fromarray(rgb.astype(np.uint8))


def oil(rng):
    m = blob(rng, rng.uniform(130, 190), rng.uniform(100, 170), 0.25)
    for _ in range(rng.integers(2, 6)):  # drips and satellite spots
        sub = blob(rng, rng.uniform(14, 45), rng.uniform(14, 45), 0.3)
        ang, dist = rng.uniform(0, 6.3), rng.uniform(140, 210)
        sub = np.roll(sub, (int(math.sin(ang) * dist), int(math.cos(ang) * dist)), (0, 1))
        m = np.maximum(m, sub)
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3))).astype(np.float32) / 255
    tex = 0.7 + 0.3 * noise(rng, N, 14)
    rim = np.clip(m * 4, 0, 1) - np.clip(m * 4 - 1, 0, 1) * 0.25  # darker rim, a little lighter where it dried
    return to_png(rim * tex * 0.95, (16, 14, 18))


def tyre(rng):
    im = Image.new('L', (N, N), 0)
    d = ImageDraw.Draw(im)
    bend = rng.uniform(-0.35, 0.35)
    gap = rng.uniform(150, 190)
    for side in (-1, 1):
        pts = []
        for i in range(41):
            t = i / 40
            x = 20 + t * (N - 40)
            y = N / 2 + side * gap / 2 + bend * 260 * (t - 0.5) ** 2 * 4
            pts.append((x, y))
        d.line(pts, fill=255, width=int(rng.uniform(36, 46)), joint='curve')
    m = np.asarray(im.filter(ImageFilter.GaussianBlur(5))).astype(np.float32) / 255
    x = np.arange(N, dtype=np.float32)
    tread = 0.85 + 0.15 * np.sin(x / rng.uniform(1.6, 2.4))[None, :]
    fade = np.clip(np.minimum(x, N - x) / 110, 0, 1)[None, :] * (0.6 + 0.4 * noise(rng, N, 40))
    return to_png(m * tread * fade, (18, 18, 20))


def crack(rng):
    im = Image.new('L', (N, N), 0)
    d = ImageDraw.Draw(im)

    def walk(x, y, a, length, w, depth):
        for _ in range(int(length)):
            a += rng.normal(0, 0.35)
            nx, ny = x + math.cos(a) * 9, y + math.sin(a) * 9
            d.line([(x, y), (nx, ny)], fill=255, width=max(1, int(w)))
            x, y, w = nx, ny, w * 0.985
            if depth < 3 and rng.random() < 0.07:
                walk(x, y, a + rng.choice([-1, 1]) * rng.uniform(0.6, 1.2), length * 0.45, w * 0.7, depth + 1)
            if not (8 < x < N - 8 and 8 < y < N - 8):
                return
    a0 = rng.uniform(0, 6.3)
    walk(N / 2, N / 2, a0, 30, 5, 0)
    walk(N / 2, N / 2, a0 + math.pi, 26, 5, 0)
    m = np.asarray(im.filter(ImageFilter.GaussianBlur(0.8))).astype(np.float32) / 255
    halo = np.asarray(im.filter(ImageFilter.GaussianBlur(7))).astype(np.float32) / 255
    return to_png(np.maximum(m * 0.95, halo * 0.35), (14, 13, 12))


def grime(rng):
    m = blob(rng, rng.uniform(170, 230), rng.uniform(150, 230), 0.9)
    m = np.clip(m, 0, 1) ** 1.5
    grain = noise(rng, N, 6) * 0.5 + noise(rng, N, 48) * 0.5
    return to_png(m * np.clip(grain * 1.6 - 0.3, 0, 1) * 0.9, (44, 40, 32))


def puddle(rng):
    """Wet patch: dark, blue-grey, soft edged, a little darker towards the deepest part."""
    m = blob(rng, rng.uniform(150, 220), rng.uniform(100, 170), 0.35)
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(10))).astype(np.float32) / 255
    depth = np.clip(m * 1.4, 0, 1) ** 1.6
    return to_png(depth * (0.75 + 0.25 * noise(rng, N, 30)) * 0.9, (14, 26, 40))


for seed in seeds:
    for kind, fn in (('oil', oil), ('tyre', tyre), ('crack', crack), ('grime', grime), ('puddle', puddle)):
        p = work / f'proc_decal_{kind}_{seed}.png'
        fn(np.random.default_rng(seed * 31 + len(kind))).save(p)
        print(p.name)
