"""In-place preview: what the floor materials look like laid by ucla.floors.json, top-down.

    python tools/floors/preview_place.py OUT_DIR [name x z size] ...

For each place renders a size x size m patch at 2.5 cm per pixel next to the game's aerial ground
image at the same scale. It follows the conventions the game is meant to use (README):
  - material and angle from ucla.floors.webp (R, G),
  - uv = rotate(x, z) by theta / tile, texture row = (1 - v) * N (three.js flips Y on upload),
  - albedo tinted to the aerial: albedo * (aerial / meanAlbedoLinear), aerial blurred over ~2 m,
  - lit by the game sun (az 303, el 13, sun colour and strength from sky.ts) through the normal map,
    plus a flat sky term, then a simple filmic curve. It is a check of the data, not of the renderer.
"""

import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
WORLD = os.path.join(REPO, 'client', 'public', 'world')
TEX = os.path.join(REPO, 'client', 'public', 'textures', 'floors')
sys.path.insert(0, HERE)
import texlib as T  # noqa: E402

PLACES = [
    ('bruin_plaza', -72, 2, 40), ('janss_top', 125, -132, 36), ('royce_walk', 232, -157, 24),
    ('court_of_sciences', 165, 215, 30), ('bruin_walk_pauley', -240, 3, 30), ('de_neve_plaza', -570, 28, 30),
    ('sculpture_garden', 370, -455, 30), ('charles_young_dr_south', -163, 443, 30),
]
RES = 0.025
SUN_AZ, SUN_EL, SUN_E, SUN_C = 303.0, 13.0, 11.0, np.array([1.0, 0.70, 0.45])
SKY = np.array([0.6929, 1.0733, 1.6273])  # sky irradiance on level ground (sky.ts LIGHTING.skyIrradiance)


def load():
    fl = json.load(open(os.path.join(WORLD, 'ucla.floors.json')))
    cls = np.asarray(Image.open(os.path.join(WORLD, fl['file'])).convert('RGB'))
    gr = json.load(open(os.path.join(WORLD, 'ucla.ground.json')))
    Image.MAX_IMAGE_PIXELS = None
    ground = T.srgb_to_lin(np.asarray(Image.open(os.path.join(WORLD, gr['file'])).convert('RGB')) / 255.0)
    man = json.load(open(os.path.join(TEX, 'manifest.json')))['materials']
    return fl, cls, gr, ground, man


TEXCACHE = {}


def tex(man, id):
    if id not in TEXCACHE:
        m = man[id]
        a = T.srgb_to_lin(np.asarray(Image.open(os.path.join(TEX, m['maps']['albedo'])).convert('RGB')) / 255.0)
        n = np.asarray(Image.open(os.path.join(TEX, m['maps']['normal'])).convert('RGB')) / 255.0 * 2 - 1
        TEXCACHE[id] = (a.astype(np.float32), n.astype(np.float32))
    return TEXCACHE[id]


def render(fl, cls, gr, ground, man, cx, cz, size):
    n = int(round(size / RES))
    c = (np.arange(n) + 0.5) * RES - size / 2
    Z, X = np.meshgrid(cz + c, cx + c, indexing='ij')
    # class + angle (nearest 0.5 m cell)
    ci = np.clip(((X - fl['x0']) / fl['cell']).astype(int), 0, cls.shape[1] - 1)
    cj = np.clip(((Z - fl['z0']) / fl['cell']).astype(int), 0, cls.shape[0] - 1)
    mat = cls[cj, ci, 0]; th = np.radians(cls[cj, ci, 1] / 256.0 * 180.0)
    # aerial colour, blurred ~2 m, bilinear
    gpx = gr['w'] / ground.shape[1]
    gx = (X - gr['x0']) / gpx - 0.5; gz = (Z - gr['z0']) / gpx - 0.5
    pad = int(6 / gpx)
    i0, i1 = int(gx.min()) - pad, int(gx.max()) + pad; j0, j1 = int(gz.min()) - pad, int(gz.max()) + pad
    gsub = ground[j0:j1, i0:i1]
    gblur = np.stack([ndimage.gaussian_filter(gsub[..., k], 2.0 / gpx) for k in range(3)], -1)
    aer = np.stack([ndimage.map_coordinates(gsub[..., k], [gz - j0, gx - i0], order=1) for k in range(3)], -1)
    aerb = np.stack([ndimage.map_coordinates(gblur[..., k], [gz - j0, gx - i0], order=1) for k in range(3)], -1)
    alb = aer.copy()
    nrm = np.zeros(X.shape + (3,), np.float32); nrm[..., 1] = 1
    for idx in np.unique(mat):
        if idx == 0:
            continue
        id = fl['legend'][idx]; m = man[id]; a, nm = tex(man, id)
        sel = mat == idx
        t = th[sel]; x = X[sel]; z = Z[sel]
        u = (x * np.cos(t) - z * np.sin(t)) / m['tile']; v = (-x * np.sin(t) - z * np.cos(t)) / m['tile']
        N = a.shape[0]
        col = (np.mod(u, 1) * N).astype(int) % N; row = (np.mod(1 - np.mod(v, 1), 1) * N).astype(int) % N
        tint = aerb[sel] / np.maximum(np.array(m['meanAlbedoLinear']), 1e-3)
        alb[sel] = a[row, col] * np.clip(tint, 0.3, 3.0)
        tn = nm[row, col]
        # tangent frame in the game frame (x, y up, z): u grows along (cos t, 0, -sin t), v along (-sin t, 0, -cos t)
        Tu = np.stack([np.cos(t), np.zeros_like(t), -np.sin(t)], -1)
        Tv = np.stack([-np.sin(t), np.zeros_like(t), -np.cos(t)], -1)
        w = tn[:, :1] * Tu + tn[:, 1:2] * Tv + tn[:, 2:3] * np.array([0, 1, 0])
        nrm[sel] = w / np.linalg.norm(w, axis=-1, keepdims=True)
    az, el = math.radians(SUN_AZ), math.radians(SUN_EL)
    L = np.array([math.sin(az) * math.cos(el), math.sin(el), -math.cos(az) * math.cos(el)])
    ndl = np.clip((nrm * L).sum(-1), 0, None)
    E = ndl[..., None] * SUN_E * SUN_C + SKY
    rad = alb * E / math.pi
    # unlit aerial outside paving (the game's ground layers are unlit and pre-tinted)
    flatE = L[1] * SUN_E * SUN_C + SKY
    rad = np.where((mat > 0)[..., None], rad, aer * flatE / math.pi)
    img = T.lin_to_srgb(1 - np.exp(-rad * 1.6))
    aer_img = T.lin_to_srgb(1 - np.exp(-aer * flatE / math.pi * 1.6))
    return (img * 255).astype(np.uint8), (aer_img * 255).astype(np.uint8)


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    args = sys.argv[2:]
    places = [(args[i], float(args[i + 1]), float(args[i + 2]), float(args[i + 3])) for i in range(0, len(args), 4)] or PLACES
    fl, cls, gr, ground, man = load()
    for name, x, z, s in places:
        a, b = render(fl, cls, gr, ground, man, x, z, s)
        im = Image.fromarray(np.concatenate([b, a], 1))
        d = ImageDraw.Draw(im)
        d.text((10, 10), f'{name}  ({x:.0f}, {z:.0f})  {s:.0f} m  aerial (game ground)', fill=(255, 255, 255))
        d.text((a.shape[1] + 10, 10), 'floor materials, tinted to the aerial, game sun', fill=(255, 255, 255))
        im.save(os.path.join(out, f'place_{name}.jpg'), quality=88)
        print('wrote', name)


if __name__ == '__main__':
    main()
