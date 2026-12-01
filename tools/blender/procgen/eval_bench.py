"""Benchmark for "does the game look like UCLA": real views and their game re-renders, side by side.

    python procgen/eval_bench.py list               # data/procgen/eval/bench.json (views + tiles)
    python procgen/eval_bench.py pairs ROUND        # sheets from data/procgen/eval/<ROUND>/frames

Views: every posed reference photo of a campus building (data/procgen/photos/<slug>/poses.json:
Google Street View frames and Mapillary photos, local only, never committed) re-rendered in the
game from the same camera (window.__game.view). Tiles: 160 m squares over the campus, the 2024
NAIP aerial (public domain) next to the game's straight-down render (window.__game.topDown).
Each sheet is [real | game]; reviewers score them (procgen/EVAL.md).
"""

import argparse
import glob
import importlib.util
import json
import os

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')
EVAL = os.path.join(DATA, 'eval')
_s = importlib.util.spec_from_file_location('site_data', os.path.join(TOOLS, 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)
TILE = 160.0


def bench_list():
    views = []
    for f in sorted(glob.glob(os.path.join(DATA, 'photos', '*', 'poses.json'))):
        slug = os.path.basename(os.path.dirname(f))
        for p in json.load(open(f)):
            if not os.path.exists(os.path.join(os.path.dirname(f), p['file'])):
                continue
            x, z = site_data.geo_to_game(p['lat'], p['lon'])
            sv = p.get('source') == 'streetview'
            views.append(dict(id='%s__%s' % (slug, os.path.splitext(p['file'])[0]), slug=slug, photo=os.path.join(os.path.dirname(f), p['file']),
                              x=round(x, 2), z=round(z, 2), height=2.5 if sv else 1.6, heading=p['heading'], pitch=p['pitch'], fov=p['fov']))
    # tiles: 160 m squares that contain a generated or modelled campus building
    camp = json.load(open(os.path.join(DATA, 'campus.json')))
    zone = site_data.zone()
    ids = {c['id'] if isinstance(c, dict) else c for c in camp} if isinstance(camp, list) else set()
    cents = [b['centroid'] for b in zone['buildings'] if b['id'] in ids] or [b['centroid'] for b in zone['buildings'] if b.get('name')]
    keys = sorted({(int(np.floor(c[0] / TILE)), int(np.floor(c[1] / TILE))) for c in cents})
    tiles = [dict(id='tile_%d_%d' % k, x=(k[0] + 0.5) * TILE, z=(k[1] + 0.5) * TILE, size=TILE) for k in keys]
    os.makedirs(EVAL, exist_ok=True)
    json.dump(dict(views=views, tiles=tiles), open(os.path.join(EVAL, 'bench.json'), 'w'), indent=1)
    print('%d views, %d tiles' % (len(views), len(tiles)))


def naip_crop(x, z, size, px):
    meta = json.load(open(os.path.join(DATA, 'ortho', 'naip_2024.json')))
    if not hasattr(naip_crop, 'img'):
        naip_crop.img = Image.fromarray(np.load(os.path.join(DATA, 'ortho', 'naip_2024.npy'))[..., :3])
    r = meta['res']
    box = tuple(int(round(v)) for v in ((x - size / 2 - meta['x0']) / r, (z - size / 2 - meta['z0']) / r, (x + size / 2 - meta['x0']) / r, (z + size / 2 - meta['z0']) / r))
    return naip_crop.img.crop(box).resize((px, px), Image.LANCZOS)


def pairs(rnd):
    bench = json.load(open(os.path.join(EVAL, 'bench.json')))
    fdir = os.path.join(EVAL, rnd, 'frames'); odir = os.path.join(EVAL, rnd, 'pairs')
    os.makedirs(odir, exist_ok=True)
    n = 0
    for v in bench['views']:
        g = os.path.join(fdir, v['id'] + '.png')
        if not os.path.exists(g):
            continue
        a = Image.open(v['photo']).convert('RGB').resize((640, 480)); b = Image.open(g).convert('RGB').resize((640, 480))
        sheet(a, b, '%s  real photo' % v['id'], 'game, same camera', os.path.join(odir, v['id'] + '.jpg')); n += 1
    for t in bench['tiles']:
        g = os.path.join(fdir, t['id'] + '.png')
        if not os.path.exists(g):
            continue
        sheet(naip_crop(t['x'], t['z'], t['size'], 560), Image.open(g).convert('RGB').resize((560, 560)),
              '%s  NAIP 2024 aerial (%d m)' % (t['id'], t['size']), 'game, straight down', os.path.join(odir, t['id'] + '.jpg')); n += 1
    print('%d sheets in %s' % (n, odir))


def sheet(a, b, la, lb, out):
    W, H = a.size
    s = Image.new('RGB', (W * 2 + 10, H + 24), 'white')
    s.paste(a, (0, 24)); s.paste(b, (W + 10, 24))
    d = ImageDraw.Draw(s); d.text((4, 6), la, fill='black'); d.text((W + 14, 6), lb, fill='black')
    s.save(out, quality=88)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['list', 'pairs'])
    ap.add_argument('round', nargs='?', default='r0')
    a = ap.parse_args()
    bench_list() if a.cmd == 'list' else pairs(a.round)
