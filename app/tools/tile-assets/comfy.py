"""Minimal ComfyUI API client + the two graphs used for painted tile assets (Z-Image Turbo, MOSS-Image base).
ComfyUI must run locally (default http://127.0.0.1:8188, override with COMFY_URL). Dev tool only: the app never
calls ComfyUI."""
import io, json, os, time, uuid, urllib.parse, urllib.request, pathlib

API = os.environ.get('COMFY_URL', 'http://127.0.0.1:8188')

STYLE_TEX = ('seamless tileable texture, orthographic top-down view looking straight down, flat even overcast lighting, '
             'no perspective, no horizon, no objects, fills the whole frame, gritty realistic, high detail, cyberpunk Seattle 2080')
STYLE_PROP = ('orthographic top-down view looking straight down from directly above, single object centred, '
              'game asset for a tabletop RPG battlemap, isolated on a plain flat light grey background, no cast shadow, '
              'even soft lighting, gritty realistic painted style, high detail, cyberpunk 2080')
STYLE_DECAL = ('orthographic top-down view looking straight down, isolated on a pure white background, flat, no shadow, '
               'no perspective, high detail, gritty realistic')
STYLE_GLOW = ('orthographic top-down view looking straight down, glowing emissive light effect isolated on a pure black '
              'background, nothing else in the frame, no perspective, high detail, cyberpunk 2080')
NEG_MOSS = 'perspective, three-quarter view, side view, isometric, horizon, cast shadow, text, watermark, blurry, low quality'


def _post(path, data):
    req = urllib.request.Request(API + path, data=json.dumps(data).encode(), headers={'Content-Type': 'application/json'})
    return json.load(urllib.request.urlopen(req))


def upload(img, name):
    """Upload a PIL image to ComfyUI's input folder; returns the stored name."""
    buf = io.BytesIO(); img.save(buf, 'PNG')
    b = uuid.uuid4().hex
    body = (f'--{b}\r\nContent-Disposition: form-data; name="image"; filename="{name}"\r\nContent-Type: image/png\r\n\r\n').encode() + buf.getvalue() + \
           f'\r\n--{b}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n--{b}--\r\n'.encode()
    req = urllib.request.Request(API + '/upload/image', data=body, headers={'Content-Type': f'multipart/form-data; boundary={b}'})
    return json.load(urllib.request.urlopen(req))['name']


def run(graph):
    """Queue a graph, wait for it, return its outputs."""
    pid = _post('/prompt', {'prompt': graph, 'client_id': 'sr-tile-assets'})['prompt_id']
    while True:
        time.sleep(1)
        h = json.load(urllib.request.urlopen(f'{API}/history/{pid}'))
        if pid in h:
            st = h[pid].get('status', {})
            if st.get('status_str') == 'error':
                raise RuntimeError(json.dumps(st)[:1500])
            if st.get('completed'):
                return h[pid]['outputs']


def fetch(outputs, out_dir: pathlib.Path, stem):
    """Download a run's images as <stem>.png (and <stem>_mask.png for the cut-out mask)."""
    paths = []
    for o in outputs.values():
        for im in o.get('images', []):
            q = urllib.parse.urlencode({'filename': im['filename'], 'subfolder': im['subfolder'], 'type': im['type']})
            p = out_dir / f"{stem}{'_mask' if '_mask' in im['filename'] else ''}.png"
            p.write_bytes(urllib.request.urlopen(f'{API}/view?{q}').read())
            paths.append(p)
    return paths


def _cutout(g, prefix):
    g['bgm'] = {'class_type': 'LoadBackgroundRemovalModel', 'inputs': {'bg_removal_name': 'birefnet.safetensors'}}
    g['rb'] = {'class_type': 'RemoveBackground', 'inputs': {'bg_removal_model': ['bgm', 0], 'image': ['dec', 0]}}
    g['m2i'] = {'class_type': 'MaskToImage', 'inputs': {'mask': ['rb', 0]}}
    g['savem'] = {'class_type': 'SaveImage', 'inputs': {'images': ['m2i', 0], 'filename_prefix': prefix + '_mask'}}


def zimage_graph(prompt, w, h, seed, prefix, cutout=False, latent=None):
    """Z-Image Turbo, 8 steps. latent: optional (node id, nodes) replacing the empty latent (img2img)."""
    g = {
        'unet': {'class_type': 'UNETLoader', 'inputs': {'unet_name': 'z_image_turbo_bf16.safetensors', 'weight_dtype': 'default'}},
        'clip': {'class_type': 'CLIPLoader', 'inputs': {'clip_name': 'qwen_3_4b.safetensors', 'type': 'lumina2'}},
        'vae': {'class_type': 'VAELoader', 'inputs': {'vae_name': 'ae.safetensors'}},
        'ms': {'class_type': 'ModelSamplingAuraFlow', 'inputs': {'model': ['unet', 0], 'shift': 3.0}},
        'pos': {'class_type': 'CLIPTextEncode', 'inputs': {'clip': ['clip', 0], 'text': prompt}},
        'neg': {'class_type': 'ConditioningZeroOut', 'inputs': {'conditioning': ['pos', 0]}},
        'lat': {'class_type': 'EmptySD3LatentImage', 'inputs': {'width': w, 'height': h, 'batch_size': 1}},
        'ks': {'class_type': 'KSampler', 'inputs': {'model': ['ms', 0], 'positive': ['pos', 0], 'negative': ['neg', 0], 'latent_image': ['lat', 0],
                                                    'seed': seed, 'steps': 8, 'cfg': 1.0, 'sampler_name': 'res_multistep', 'scheduler': 'simple', 'denoise': 1.0}},
        'dec': {'class_type': 'VAEDecode', 'inputs': {'samples': ['ks', 0], 'vae': ['vae', 0]}},
        'save': {'class_type': 'SaveImage', 'inputs': {'images': ['dec', 0], 'filename_prefix': prefix}},
    }
    if cutout: _cutout(g, prefix)
    return g


def moss_graph(prompt, w, h, seed, prefix, cutout=False, negative=NEG_MOSS, inpaint=None, denoise=1.0):
    """MOSS-Image base with the « moss gen v1 » sampler settings (30 steps, cfg 3, er_sde/simple, skip-layer guidance
    on single layer 22 for the first half). inpaint: (uploaded image name, uploaded mask name) for a masked img2img."""
    g = {
        'unet': {'class_type': 'UNETLoader', 'inputs': {'unet_name': 'moss_image_base_int8_convrot.safetensors', 'weight_dtype': 'default'}},
        'slg': {'class_type': 'SkipLayerGuidanceDiTSimple', 'inputs': {'model': ['unet', 0], 'double_layers': '', 'single_layers': '22', 'start_percent': 0.0, 'end_percent': 0.5}},
        'clip': {'class_type': 'CLIPLoader', 'inputs': {'clip_name': 'qwen3.5_9b_int8_convrot.safetensors', 'type': 'moss_image', 'device': 'default'}},
        'vae': {'class_type': 'VAELoader', 'inputs': {'vae_name': 'flux2-vae.safetensors'}},
        'pos': {'class_type': 'CLIPTextEncode', 'inputs': {'clip': ['clip', 0], 'text': prompt}},
        'neg': {'class_type': 'CLIPTextEncode', 'inputs': {'clip': ['clip', 0], 'text': negative}},
        'lat': {'class_type': 'EmptyFlux2LatentImage', 'inputs': {'width': w, 'height': h, 'batch_size': 1}},
        'ks': {'class_type': 'KSampler', 'inputs': {'model': ['slg', 0], 'positive': ['pos', 0], 'negative': ['neg', 0], 'latent_image': ['lat', 0],
                                                    'seed': seed, 'steps': 30, 'cfg': 3.0, 'sampler_name': 'er_sde', 'scheduler': 'simple', 'denoise': denoise}},
        'dec': {'class_type': 'VAEDecode', 'inputs': {'samples': ['ks', 0], 'vae': ['vae', 0]}},
        'save': {'class_type': 'SaveImage', 'inputs': {'images': ['dec', 0], 'filename_prefix': prefix}},
    }
    if inpaint:
        img_name, mask_name = inpaint
        del g['lat']
        g['img'] = {'class_type': 'LoadImage', 'inputs': {'image': img_name}}
        g['msk'] = {'class_type': 'LoadImageMask', 'inputs': {'image': mask_name, 'channel': 'red'}}
        g['enc'] = {'class_type': 'VAEEncode', 'inputs': {'pixels': ['img', 0], 'vae': ['vae', 0]}}
        g['nm'] = {'class_type': 'SetLatentNoiseMask', 'inputs': {'samples': ['enc', 0], 'mask': ['msk', 0]}}
        g['ks']['inputs']['latent_image'] = ['nm', 0]
    if cutout: _cutout(g, prefix)
    return g
