"""Top-down comparison of the game's ground with the NAIP aerial photo.

    python procgen/ground_compare.py [--layers client|<path.npy>] [--out DIR] [--views name:x:z:size ...]

Renders the game's flat ground layers (ucla.json areas, roads, paths with ground.ts's colours and
widths; building footprints outlined) on the NAIP grid and writes side-by-side crops
(aerial | ours | building outlines over aerial) for a few campus spots.
"""

import argparse
import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
DATA = os.path.join(REPO, 'data', 'procgen')

AREA = dict(grass='#7fae5b', forest='#5d8f4a', water='#5b9bd1', pitch='#5fb357', parking='#8f9296', plaza='#cdbfa6',
            sand='#e0cf9a', track='#b5593f')
ROAD = dict(motorway='#4a4d52', primary='#505359', secondary='#55585e', tertiary='#5a5d63', service='#6b6e73')
PATH = dict(footway='#d8cdb8', path='#c9b993', steps='#bdb6aa', pedestrian='#dfd5c2', cycleway='#b9c7b0', track='#b9a780')
GROUND = '#a9b08c'
VIEWS = ['royce_quad:210:-140:420', 'bruin_walk:-60:40:420', 'court_of_sciences:150:250:420', 'hill:-650:-120:460',
         'drake_pauley:-330:-20:460', 'north_campus:250:-330:460']


def ribbon(draw, pts, w, fill, px):
    if len(pts) < 2:
        return
    q = [px(p) for p in pts]
    draw.line(q, fill=fill, width=max(1, int(round(w / RES))), joint='curve')


def render_ours(zone, meta):
    W, H = meta['w'], meta['h']
    x0, z0 = meta['x0'], meta['z0']
    px = lambda p: ((p[0] - x0) / RES, (p[1] - z0) / RES)
    img = Image.new('RGB', (W, H), GROUND)
    d = ImageDraw.Draw(img)
    def boxa(r):
        xs = [p[0] for p in r]; zs = [p[1] for p in r]
        return (max(xs) - min(xs)) * (max(zs) - min(zs))
    for a in sorted(zone['areas'], key=lambda a: -boxa(a['ring'])):
        if len(a['ring']) >= 3:
            d.polygon([px(p) for p in a['ring']], fill=AREA.get(a['kind'], '#999999'))
    for r in sorted(zone['roads'], key=lambda r: r['width']):
        ribbon(d, r['points'], max(r['width'], 3), ROAD.get(r['kind'], '#62656a'), px)
    for p in sorted(zone['paths'], key=lambda p: p['width']):
        ribbon(d, p['points'], max(p['width'], 1.6), PATH.get(p['kind'], '#d8cdb8'), px)
    for b in zone['buildings']:
        if len(b['footprint']) >= 3:
            d.polygon([px(p) for p in b['footprint']], fill='#c9a27c', outline='#5a4636')
    return img


def outlines(base, zone, meta):
    img = base.copy()
    d = ImageDraw.Draw(img)
    px = lambda p: ((p[0] - meta['x0']) / RES, (p[1] - meta['z0']) / RES)
    for b in zone['buildings']:
        if len(b['footprint']) >= 3:
            d.line([px(p) for p in b['footprint'] + [b['footprint'][0]]], fill=(255, 40, 40), width=2)
    return img


def main():
    global RES
    ap = argparse.ArgumentParser()
    ap.add_argument('--year', default='2024')
    ap.add_argument('--layers', default=None, help='npy (H x W x 3) of our ground instead of rendering ucla.json')
    ap.add_argument('--out', default=os.path.join(DATA, 'ortho', 'compare'))
    ap.add_argument('--views', nargs='*', default=VIEWS)
    ap.add_argument('--tag', default='')
    a = ap.parse_args()
    meta = json.load(open(os.path.join(DATA, 'ortho', 'naip_%s.json' % a.year)))
    RES = meta['res']
    naip = np.load(os.path.join(DATA, 'ortho', 'naip_%s.npy' % a.year))
    zone = json.load(open(os.path.join(REPO, 'client', 'public', 'world', 'ucla.json')))
    aerial = Image.fromarray(naip[..., :3])
    if a.layers:   # a ground texture: put the building footprints on it, as the game does
        ours = Image.fromarray(np.load(a.layers))
        d = ImageDraw.Draw(ours)
        for b in zone['buildings']:
            if len(b['footprint']) >= 3:
                d.polygon([((p[0] - meta['x0']) / RES, (p[1] - meta['z0']) / RES) for p in b['footprint']], fill='#c9a27c', outline='#5a4636')
    else:
        ours = render_ours(zone, meta)
    over = outlines(aerial, zone, meta)
    os.makedirs(a.out, exist_ok=True)
    for v in a.views:
        name, x, z, size = v.split(':'); x, z, size = float(x), float(z), float(size)
        box = tuple(int(round(t)) for t in ((x - size / 2 - meta['x0']) / RES, (z - size / 2 - meta['z0']) / RES,
                                            (x + size / 2 - meta['x0']) / RES, (z + size / 2 - meta['z0']) / RES))
        tiles = [im.crop(box).resize((560, 560), Image.LANCZOS) for im in (aerial, ours, over)]
        sheet = Image.new('RGB', (560 * 3 + 20, 590), 'white')
        d = ImageDraw.Draw(sheet)
        for k, (t, lab) in enumerate(zip(tiles, ['NAIP 2024 aerial', 'game ground ' + a.tag, 'OSM footprints on aerial'])):
            sheet.paste(t, (k * 570, 30)); d.text((k * 570 + 6, 8), '%s  %s  (%d m)' % (name, lab, size), fill='black')
        sheet.save(os.path.join(a.out, '%s%s.jpg' % (name, ('_' + a.tag) if a.tag else '')), quality=88)
    print('wrote', len(a.views), 'sheets to', a.out)


RES = 0.5
if __name__ == '__main__':
    main()
