"""Every tree on campus from the lidar: position, height and crown size, plus species where known.

    python procgen/trees.py [--year 2024]

Needs data/procgen/ortho/naip_<year>.npy (+ .json) for the grid and NDVI, data/procgen/campus_dsm.npz,
client/public/world/ucla.json, and data/greenery/ (species.json, sources/campus_plants.csv,
sources/la_street_trees.csv: the UCLA botanical database pins and the LA street-tree inventory).
Writes client/public/world/ucla.trees.json.

  1. canopy height = DSM - DTM on a 1 m grid; green (NAIP NDVI) or not under an OSM roof, > 3 m.
  2. tree tops = local maxima of the lightly smoothed canopy, window growing with height
     (bigger trees suppress nearby smaller peaks).
  3. crowns = watershed of the canopy from the tops; crown radius from the crown's area.
  4. species: nearest catalogued campus tree within 8 m, else nearest LA street tree within 5 m,
     else unknown. Each species maps to a modelled growth form; unknown trees go by shape (tall
     and narrow -> pine, otherwise broadleaf).
"""

import argparse
import csv
import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
DATA = os.path.join(REPO, 'data')
ORTHO = os.path.join(DATA, 'procgen', 'ortho')
WORLD = os.path.join(REPO, 'client', 'public', 'world')
import importlib.util  # noqa: E402
_g = importlib.util.spec_from_file_location('ground_texture', os.path.join(HERE, 'ground_texture.py'))
gt = importlib.util.module_from_spec(_g); _g.loader.exec_module(gt)

# growth form -> model in client/public/models/greenery (only these three are built so far)
FORM_MODEL = {'fig': 'moreton_bay_fig', 'pine': 'canary_island_pine', 'conifer': 'canary_island_pine',
              'palm': 'canary_island_pine', 'sycamore': 'california_sycamore', 'broadleaf': 'california_sycamore',
              'eucalyptus': 'california_sycamore'}
MODELS = ['moreton_bay_fig', 'canary_island_pine', 'california_sycamore']


def vegetation_grid(laz_dir, meta, zone):
    """Per 1 m cell of the photo grid: highest return and share of returns from multi-echo pulses
    (leaves split a pulse into several echoes; roofs and paving give one). Cached."""
    import glob
    import laspy
    from pyproj import Transformer
    cache = os.path.join(ORTHO, 'veg_grid.npz')
    if os.path.exists(cache):
        d = np.load(cache)
        return d['top'], d['multi']
    o = zone['origin']; k = math.cos(math.radians(o['lat'])) * 111320
    sx, sy = meta['shift']; cell = meta['res'] * 2
    W, H = meta['w'] // 2, meta['h'] // 2
    to_geo = Transformer.from_crs(26911, 4326, always_xy=True)
    top = np.full(W * H, -np.inf); cnt = np.zeros(W * H); mul = np.zeros(W * H)
    for f in sorted(glob.glob(os.path.join(laz_dir, '*.laz'))):
        with laspy.open(f) as r:
            for ch in r.chunk_iterator(4_000_000):
                cl = np.asarray(ch.classification)
                keep = (cl == 1)
                if not keep.any():
                    continue
                lon, lat = to_geo.transform(np.asarray(ch.x)[keep], np.asarray(ch.y)[keep])
                x = (lon - o['lon']) * k - sx; z = -((lat - o['lat']) * 110540 - sy)
                ix = np.floor((x - meta['x0']) / cell).astype(int); iz = np.floor((z - meta['z0']) / cell).astype(int)
                m = (ix >= 0) & (ix < W) & (iz >= 0) & (iz < H)
                flat = iz[m] * W + ix[m]
                np.maximum.at(top, flat, np.asarray(ch.z)[keep][m])
                np.add.at(cnt, flat, 1)
                np.add.at(mul, flat, (np.asarray(ch.number_of_returns)[keep][m] > 1).astype(float))
        print('read', os.path.basename(f), flush=True)
    top = top.reshape(H, W).astype(np.float32); multi = (mul / np.maximum(cnt, 1)).reshape(H, W).astype(np.float32)
    np.savez_compressed(cache, top=top, multi=multi)
    return top, multi


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--year', default='2024')
    ap.add_argument('--laz', default=None, help='lidar tiles (first run only; the vegetation grid is cached)')
    a = ap.parse_args()
    meta = json.load(open(os.path.join(ORTHO, 'naip_%s.json' % a.year)))
    res = meta['res']
    nb = np.load(os.path.join(ORTHO, 'naip_%s.npy' % a.year)).astype(np.float32)
    zone = json.load(open(os.path.join(WORLD, 'ucla.json')))
    S, T = gt.heights(meta, res)
    H, W = S.shape
    ndvi = (nb[..., 3] - nb[..., 0]) / (nb[..., 3] + nb[..., 0] + 1e-3)
    px = lambda p: ((p[0] - meta['x0']) / res, (p[1] - meta['z0']) / res)
    bimg = Image.new('L', (W, H), 0); d = ImageDraw.Draw(bimg)
    for b in zone['buildings']:
        if len(b['footprint']) >= 3 and b['kind'] not in ('roof', 'carport'):
            d.polygon([px(p) for p in b['footprint']], fill=255)
    bldg = np.asarray(bimg) > 0

    # 1 m grid (2x2 blocks): max surface, min ground, mean NDVI, any-roof
    h2, w2 = H // 2, W // 2
    blk = lambda A, f: f(A[:h2 * 2, :w2 * 2].reshape(h2, 2, w2, 2), axis=(1, 3))
    vtop, multi = vegetation_grid(a.laz, meta, zone)
    gnd = blk(T, np.min)
    chm = np.where(np.isfinite(vtop[:h2, :w2]), vtop[:h2, :w2], -1e9) - gnd
    green = blk(ndvi, np.mean) > 0.04
    roof = blk(bldg.astype(np.uint8), np.max) > 0
    # foliage: most returns from multi-echo pulses (smoothed over 3 m), or green and off any roof
    leafy = ndimage.uniform_filter(multi[:h2, :w2], 3) > 0.3
    # tile roofs and towers echo like leaves: nothing on a building footprint is a tree top (trees
    # overhanging a roof have their top outside it)
    canopy = (chm > 3.0) & (leafy | green) & ~roof
    canopy = ndimage.binary_opening(canopy, iterations=1)
    c = np.where(canopy, chm, 0).astype(np.float32)
    cs = ndimage.gaussian_filter(c, 0.8)

    # tops: max within a window that grows with height (radius ~ 2 m at 5 m tall .. 5 m at 30 m)
    peaks = np.zeros(c.shape, bool)
    win = {3: ndimage.maximum_filter(cs, 3), 5: ndimage.maximum_filter(cs, 5), 7: ndimage.maximum_filter(cs, 7),
           9: ndimage.maximum_filter(cs, 9), 11: ndimage.maximum_filter(cs, 11)}
    size = np.clip(2 * np.round(1.5 + cs * 0.12) + 1, 3, 11).astype(int)
    for s_, mx in win.items():
        peaks |= (size == s_) & (cs >= mx - 1e-6) & (cs > 4.0) & canopy
    markers, n = ndimage.label(peaks)
    # crowns: watershed from the tops over the inverted canopy
    inv = (np.clip(cs.max() - cs, 0, None) * 100).astype(np.uint16)
    mk = markers.astype(np.int32); mk[~canopy] = -1
    seg = ndimage.watershed_ift(inv, mk)
    seg[~canopy] = 0
    idx = np.arange(1, n + 1)
    area = ndimage.sum(np.ones_like(c), seg, idx)
    top = ndimage.maximum(c, seg, idx)
    com = ndimage.center_of_mass(peaks, markers, idx)            # the peak (top), not the crown centre
    print('tree tops: %d' % n)

    # species pins
    sp = json.load(open(os.path.join(DATA, 'greenery', 'species.json')))['species']
    by_db, by_la = {}, {}
    for s_ in sp:
        if s_['category'] not in ('tree', 'palm'):
            continue
        for k in s_['match']['campusDb']:
            by_db[k] = s_
        for k in s_['match']['laStreet']:
            by_la[k.lower()] = s_
    o = zone['origin']; kx = math.cos(math.radians(o['lat'])) * 111320
    sx, sy = meta['shift']
    def game(lat, lon):     # catalogue pins are true geo; move into the OSM/game frame like the photo
        return (float(lon) - o['lon']) * kx - sx, -((float(lat) - o['lat']) * 110540 - sy)
    pins = []
    for r in csv.DictReader(open(os.path.join(DATA, 'greenery', 'sources', 'campus_plants.csv'))):
        s_ = by_db.get(r['species'])
        if s_:
            pins.append((*game(r['lat'], r['lon']), s_['id'], s_['form'], 8.0))
    for r in csv.DictReader(open(os.path.join(DATA, 'greenery', 'sources', 'la_street_trees.csv'))):
        s_ = by_la.get(r['tree_common'].lower())
        if s_:
            pins.append((*game(r['lat'], r['lon']), s_['id'], s_['form'], 5.0))
    P = np.array([(p[0], p[1]) for p in pins]) if pins else np.zeros((0, 2))
    print('species pins: %d' % len(pins))

    species = ['unknown']; sidx = {'unknown': 0}
    out, used = [], set()
    by_form = {}
    for k in range(n):
        if area[k] < 7:          # crowns under ~1.5 m radius: fragments, not trees
            continue
        r = math.sqrt(area[k] / math.pi)
        hgt = float(top[k])
        x = meta['x0'] + (com[k][1] + 0.5) * 2 * res
        z = meta['z0'] + (com[k][0] + 0.5) * 2 * res
        sid, form = 'unknown', None
        if len(P):
            dd = np.hypot(P[:, 0] - x, P[:, 1] - z)
            j = int(np.argmin(dd))
            if dd[j] <= pins[j][4]:
                sid, form = pins[j][2], pins[j][3]; used.add(j)
        if form is None:
            form = 'pine' if hgt > 3.5 * r and hgt > 12 else 'broadleaf'
        if sid not in sidx:
            sidx[sid] = len(species); species.append(sid)
        model = MODELS.index(FORM_MODEL.get(form, 'california_sycamore'))
        by_form[form] = by_form.get(form, 0) + 1
        out.append([round(x, 1), round(z, 1), round(hgt, 1), round(r, 1), sidx[sid], model])
    named = sum(1 for t in out if t[4] != 0)
    print('trees: %d (species from a catalogue pin: %d); forms %s' % (len(out), named, by_form))
    print('height p10/50/90 %s, crown radius p10/50/90 %s' % (np.percentile([t[2] for t in out], [10, 50, 90]).round(1),
                                                             np.percentile([t[3] for t in out], [10, 50, 90]).round(1)))
    json.dump(dict(source='USGS 3DEP lidar 2023 canopy (DSM - DTM), NAIP %s NDVI; species from the UCLA botanical '
                          'database and the LA street-tree inventory (data/greenery)' % a.year,
                   fields=['x', 'z', 'height', 'crownRadius', 'species', 'model'], models=MODELS, species=species, trees=out),
              open(os.path.join(WORLD, 'ucla.trees.json'), 'w'), separators=(',', ':'))
    # preview: crowns over the photo
    im = Image.fromarray(nb[::2, ::2, :3].astype(np.uint8)); dr = ImageDraw.Draw(im)
    for t in out:
        cx, cz = (t[0] - meta['x0']) / (2 * res), (t[1] - meta['z0']) / (2 * res)
        col = [(255, 80, 80), (80, 160, 255), (255, 230, 60)][t[5]]
        dr.ellipse([cx - t[3], cz - t[3], cx + t[3], cz + t[3]], outline=col)
    im.save(os.path.join(ORTHO, 'trees_preview.jpg'), quality=85)


if __name__ == '__main__':
    main()
