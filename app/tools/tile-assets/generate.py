"""Generate candidate textures and props for one theme with both models and several seeds; pick the good ones by eye.
Usage: python generate.py <work dir> <jobs.json> [--models zimage,moss] [--seeds 11,42]
jobs.json: { "textures": { "asphalt": "dark wet asphalt, ..." }, "props": { "car": ["a compact sedan ...", 1024, 512] } }
Writes <model>_<kind>_<name>_<seed>.png (+ _mask.png for props) into the work dir."""
import argparse, json, pathlib, time
import comfy

ap = argparse.ArgumentParser()
ap.add_argument('work'); ap.add_argument('jobs')
ap.add_argument('--models', default='zimage,moss'); ap.add_argument('--seeds', default='11,42')
a = ap.parse_args()
work = pathlib.Path(a.work); work.mkdir(parents=True, exist_ok=True)
jobs = json.loads(pathlib.Path(a.jobs).read_text(encoding='utf-8'))
seeds = [int(s) for s in a.seeds.split(',')]

todo = [('tex', n, f'{d}, {comfy.STYLE_TEX}', 1024, 1024, False) for n, d in jobs.get('textures', {}).items()]
todo += [('prop', n, f'{d}, {comfy.STYLE_PROP}', w, h, True) for n, (d, w, h) in jobs.get('props', {}).items()]
for model in a.models.split(','):
    build = comfy.zimage_graph if model == 'zimage' else comfy.moss_graph
    for kind, name, prompt, w, h, cut in todo:
        for seed in seeds:
            stem = f'{model}_{kind}_{name}_{seed}'
            t0 = time.time()
            comfy.fetch(comfy.run(build(prompt, w, h, seed, f'srmap/{stem}', cut)), work, stem)
            print(stem, f'{time.time() - t0:.0f}s', flush=True)
