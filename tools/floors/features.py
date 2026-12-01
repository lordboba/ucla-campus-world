"""Input layers for the floor placement map (tools/floors/placement.py), cached.

All layers are on the NAIP grid, which covers the ground image's rectangle (client/public/world/
ucla.ground.json: x0 -1209, z0 -987, 1956 x 2304 m) in 0.5 m cells (3912 x 4608; row 0 at z0, x
fastest), game frame (x east, z south).

  rgb, nir   USGS NAIP 2024 (data/procgen/ortho/naip_2024.npy, 0.5 m, game frame)
  ndvi       (nir - r) / (nir + r)
  inten      USGS 3DEP lidar ground-return intensity (ortho/ground_intensity.npy), NaN where none
  chm        canopy / structure height above ground: lidar DSM - DTM (data/procgen/campus_dsm.npz,
             lidar frame, resampled with the campus-wide (1.0, -0.5) m OSM offset)
  dtm        ground elevation (m, NAVD88)
  bldg       OSM building footprints (ucla.json), rasterised
"""

import json
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
WORLD = os.path.join(REPO, 'client', 'public', 'world')
CELL = 0.5
DATA = os.environ.get('PROCGEN_DATA', os.path.join(REPO, 'data', 'procgen'))


def grid():
    g = json.load(open(os.path.join(WORLD, 'ucla.ground.json')))
    c = CELL
    return dict(x0=g['x0'], z0=g['z0'], W=int(round(g['w'] / c)), H=int(round(g['h'] / c)), cell=c)


def raster_polys(G, polys, scale=1):
    """Rasterise game-frame rings [(ring, value)] onto the grid (int32; later rings paint over earlier)."""
    im = Image.new('I', (G['W'] * scale, G['H'] * scale), 0)
    dr = ImageDraw.Draw(im)
    for ring, v in polys:
        pts = [((x - G['x0']) / G['cell'] * scale, (z - G['z0']) / G['cell'] * scale) for x, z in ring]
        if len(pts) >= 3:
            dr.polygon(pts, fill=int(v))
    return np.asarray(im)


def build(cache):
    if os.path.exists(cache):
        return dict(np.load(cache))
    G = grid()
    ortho = os.path.join(DATA, 'ortho')
    naip = np.load(os.path.join(ortho, 'naip_2024.npy'), mmap_mode='r')
    meta = json.load(open(os.path.join(ortho, 'naip_2024.json')))
    assert abs(meta['x0'] - G['x0']) < 1e-6 and abs(meta['z0'] - G['z0']) < 1e-6 and meta['res'] == 0.5
    n = np.asarray(naip, np.float32)
    rgb, nir = n[..., :3], n[..., 3]
    ndvi = (nir - rgb[..., 0]) / np.maximum(nir + rgb[..., 0], 1)
    inten = np.asarray(np.load(os.path.join(ortho, 'ground_intensity.npy'), mmap_mode='r'), np.float32)
    d = np.load(os.path.join(DATA, 'campus_dsm.npz'))
    sx, sy = meta['shift']
    xs = G['x0'] + (np.arange(G['W']) + 0.5) * G['cell']; zs = G['z0'] + (np.arange(G['H']) + 0.5) * G['cell']
    GX, GZ = np.meshgrid(xs, zs)
    col = GX + sx - float(d['x0']) - 0.5; row = (-GZ + sy) - float(d['y0']) - 0.5
    dsm = ndimage.map_coordinates(d['dsm'], [row, col], order=1)
    dtm = ndimage.map_coordinates(d['dtm'], [row, col], order=1)
    chm = (dsm - dtm).astype(np.float32)
    z = json.load(open(os.path.join(WORLD, 'ucla.json')))
    bldg = raster_polys(G, [(b['footprint'], 1) for b in z['buildings']]) > 0
    out = dict(rgb=rgb.astype(np.float32), nir=nir.astype(np.float32), ndvi=ndvi.astype(np.float32),
               inten=inten, chm=chm, dtm=dtm.astype(np.float32), bldg=bldg)
    np.savez_compressed(cache, **out)
    return out
