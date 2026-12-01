"""Campus terrain for the game: bare-earth heights from the USGS 3DEP lidar ground returns.

    python procgen/terrain.py --laz DIR [--cell 4]

Writes client/public/world/<zone>.terrain.bin (Int16 little-endian, centimetres above `h0`, row-major
z then x, game frame) and <zone>.terrain.json (grid, h0, and `bases`: the ground height each
building stands on, by OSM id).

How the heights are made (all on a 1 m grid in the lidar frame, NAVD88 metres):
  1. lowest ground-class (2) return per cell; cells with no ground return are unknown.
  2. building bases: median ground in a 1-10 m ring round the footprint (the rule the generated
     models' heights were measured from, procgen/lidar_massing.py); generated buildings use their
     massing value exactly, so the model's z=0 lands on the same ground.
  3. building pads: inside each footprint the ground is set to the building's base, so terrain
     never comes up through a floor.
  4. remaining holes (under trees, water) filled by normalised convolution, coarse to fine.
  5. box-filtered to the render cell and sampled at the game-frame grid nodes (the OSM footprints
     sit ~[1.0, -0.5] m off the lidar, the median shift of the 164 campus buildings).
"""

import argparse
import glob
import importlib.util
import json
import math
import os

import laspy
import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')
_s = importlib.util.spec_from_file_location('site_data', os.path.join(TOOLS, 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)

SHIFT = (1.0, -0.5)          # lidar frame = OSM/game frame (Blender XY) + SHIFT
MARGIN = 100.0               # terrain beyond the mapped rectangle
NO_PAD = {'roof', 'carport'}


def ground_grid(laz_dir, x0, y0, nx, ny):
    o = site_data.zone()['origin']
    k = math.cos(math.radians(o['lat'])) * 111320
    to_geo = Transformer.from_crs(26911, 4326, always_xy=True)
    g = np.full(nx * ny, np.inf)
    n = 0
    for f in sorted(glob.glob(os.path.join(laz_dir, '*.laz'))):
        with laspy.open(f) as r:
            for ch in r.chunk_iterator(4_000_000):
                c = np.asarray(ch.classification) == 2
                if not c.any():
                    continue
                lon, lat = to_geo.transform(np.asarray(ch.x)[c], np.asarray(ch.y)[c])
                X = (lon - o['lon']) * k; Y = (lat - o['lat']) * 110540
                ix = np.floor(X - x0).astype(int); iy = np.floor(Y - y0).astype(int)
                m = (ix >= 0) & (ix < nx) & (iy >= 0) & (iy < ny)
                np.minimum.at(g, iy[m] * nx + ix[m], np.asarray(ch.z)[c][m])
                n += int(m.sum())
        print('read', os.path.basename(f), flush=True)
    g = g.reshape(ny, nx)
    g[~np.isfinite(g)] = np.nan
    print('ground returns: %d, cells with ground: %.1f%%' % (n, 100 * np.isfinite(g).mean()))
    return g


def fill(a):
    """Fill NaNs with a normalised-convolution estimate, finest scale that has data wins."""
    known = np.isfinite(a)
    out = np.where(known, a, 0.0)
    todo = ~known
    v = np.where(known, a, 0.0); w = known.astype(float)
    for sigma in (1, 2, 4, 8, 16, 32, 64, 128):
        sv = ndimage.gaussian_filter(v, sigma, mode='nearest'); sw = ndimage.gaussian_filter(w, sigma, mode='nearest')
        ok = todo & (sw > 0.05)
        out[ok] = sv[ok] / sw[ok]
        todo &= ~ok
        if not todo.any():
            break
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--laz', required=True)
    ap.add_argument('--cell', type=float, default=4.0)
    ap.add_argument('--zone', default='ucla')
    a = ap.parse_args()
    Z = site_data.zone(a.zone)
    bd = Z['bounds']
    sx, sy = SHIFT
    # 1 m lidar-frame grid (Blender XY: X east, Y north) covering the game rectangle + margin
    x0 = math.floor(bd['minX'] - MARGIN - 8 + sx); x1 = math.ceil(bd['maxX'] + MARGIN + 8 + sx)
    y0 = math.floor(-bd['maxZ'] - MARGIN - 8 + sy); y1 = math.ceil(-bd['minZ'] + MARGIN + 8 + sy)
    nx, ny = x1 - x0, y1 - y0
    raw = ground_grid(a.laz, x0, y0, nx, ny)
    # single low outliers (multipath, pits): drop cells far below their 3x3 median
    valid = np.isfinite(raw)
    filled0 = fill(raw)
    m3 = ndimage.median_filter(filled0, size=3)
    spike = valid & (raw < m3 - 0.6)
    raw[spike] = np.nan
    valid = np.isfinite(raw)
    print('dropped %d low spikes' % spike.sum())

    # footprints (lidar frame) rasterised; ids index Z['buildings']
    def to_px(ring):
        return [(p[0] + sx - x0, (-p[1] + sy) - y0) for p in ring]      # game (x, z) -> lidar grid (col, row)
    lab = Image.new('I', (nx, ny), 0)
    dr = ImageDraw.Draw(lab)
    blds = Z['buildings']
    for i, b in enumerate(blds):
        if len(b['footprint']) >= 3:
            dr.polygon(to_px(b['footprint']), fill=i + 1)
            for h in b.get('holes') or []:
                if len(h) >= 3:
                    dr.polygon(to_px(h), fill=0)
    lab = np.asarray(lab, dtype=np.int32)
    inside_any = lab > 0
    massing = {}
    for f in glob.glob(os.path.join(DATA, 'massing', '*.json')):
        m = json.load(open(f))
        if m.get('id') and m.get('ground'):
            massing[m['id']] = m['ground']['median']

    objs = ndimage.find_objects(lab)
    base = {}
    for i, b in enumerate(blds):
        if b['id'] in massing:
            base[i] = massing[b['id']]; continue
        sl = objs[i] if i < len(objs) else None
        if sl is None:
            continue
        r0, r1 = max(0, sl[0].start - 12), min(ny, sl[0].stop + 12)
        c0, c1 = max(0, sl[1].start - 12), min(nx, sl[1].stop + 12)
        ins = lab[r0:r1, c0:c1] == i + 1
        ring = ndimage.binary_dilation(ins, iterations=10) & ~ndimage.binary_dilation(ins, iterations=1)
        vals = raw[r0:r1, c0:c1][ring & valid[r0:r1, c0:c1] & ~inside_any[r0:r1, c0:c1]]
        if vals.size < 8:
            vals = filled0[r0:r1, c0:c1][ring]
        if vals.size:
            base[i] = float(np.median(vals))

    # pads: building interiors at their base (lowest wins where footprints overlap)
    dtm = raw.copy()
    pad = np.full(raw.shape, np.inf)
    for i, b in enumerate(blds):
        if i not in base or b['kind'] in NO_PAD or (b.get('minHeight') or 0) > 0 or i >= len(objs) or objs[i] is None:
            continue
        sl = objs[i]
        m = lab[sl] == i + 1
        pad[sl][m] = np.minimum(pad[sl][m], base[i])
    has_pad = np.isfinite(pad)
    dtm[has_pad] = pad[has_pad]
    dtm = fill(dtm)

    # game-frame grid nodes
    c = a.cell
    gx0 = math.floor((bd['minX'] - MARGIN) / c) * c; gx1 = math.ceil((bd['maxX'] + MARGIN) / c) * c
    gz0 = math.floor((bd['minZ'] - MARGIN) / c) * c; gz1 = math.ceil((bd['maxZ'] + MARGIN) / c) * c
    gnx, gnz = int(round((gx1 - gx0) / c)) + 1, int(round((gz1 - gz0) / c)) + 1
    box = ndimage.uniform_filter(dtm, size=max(1, int(round(c))), mode='nearest') if c > 1.5 else dtm
    gx = gx0 + c * np.arange(gnx); gz = gz0 + c * np.arange(gnz)
    GX, GZ = np.meshgrid(gx, gz)
    col = GX + sx - x0 - 0.5; row = (-GZ + sy) - y0 - 0.5          # cell centres are at +0.5
    H = ndimage.map_coordinates(box, [row, col], order=1, mode='nearest')

    sp = Z['spawn']
    h0 = round(float(ndimage.map_coordinates(box, [[(-sp[1] + sy) - y0 - 0.5], [sp[0] + sx - x0 - 0.5]], order=1)[0]), 2)
    rel = np.round((H - h0) * 100)
    assert rel.min() > -32768 and rel.max() < 32767
    out_dir = os.path.join(REPO, 'client', 'public', 'world')
    rel.astype('<i2').tofile(os.path.join(out_dir, '%s.terrain.bin' % a.zone))

    # accuracy: the game surface (triangles over the grid, as terrain.ts interpolates) vs every
    # 1 m cell with a real ground return, outside footprints
    def surf(xs, zs):
        fx = (xs - gx0) / c; fz = (zs - gz0) / c
        i = np.clip(np.floor(fx).astype(int), 0, gnx - 2); j = np.clip(np.floor(fz).astype(int), 0, gnz - 2)
        u = fx - i; v = fz - j
        h00 = H[j, i]; h10 = H[j, i + 1]; h01 = H[j + 1, i]; h11 = H[j + 1, i + 1]
        lower = u >= v                                     # split along (i, j) -> (i+1, j+1)
        return np.where(lower, h00 + u * (h10 - h00) + v * (h11 - h10), h00 + v * (h01 - h00) + u * (h11 - h01))
    rr, cc = np.nonzero(valid & ~inside_any)
    X = x0 + cc + 0.5 - sx; Zg = -((y0 + rr + 0.5) - sy)
    inb = (X > bd['minX']) & (X < bd['maxX']) & (Zg > bd['minZ']) & (Zg < bd['maxZ'])
    err = surf(X[inb], Zg[inb]) - raw[rr[inb], cc[inb]]
    acc = dict(cells=int(inb.sum()), mae=round(float(np.abs(err).mean()), 3), rmse=round(float(np.sqrt((err ** 2).mean())), 3),
               p95=round(float(np.percentile(np.abs(err), 95)), 3), within_25cm=round(float((np.abs(err) < 0.25).mean()), 4),
               within_50cm=round(float((np.abs(err) < 0.5).mean()), 4))

    meta = dict(zone=a.zone, file='%s.terrain.bin' % a.zone, cell=c, x0=gx0, z0=gz0, nx=gnx, nz=gnz, h0=h0, scale=0.01,
                source='USGS 3DEP lidar CA_LosAngeles_B23 (2023), ground class; NAVD88 m; game y = elevation - h0',
                shift=list(SHIFT), accuracy=acc,
                bases={blds[i]['id']: round(base[i] - h0, 2) for i in sorted(base)})
    json.dump(meta, open(os.path.join(out_dir, '%s.terrain.json' % a.zone), 'w'), separators=(',', ':'))
    print('terrain %dx%d @ %.1f m, h0 %.2f, y %.1f..%.1f, bases %d' % (gnx, gnz, c, h0, rel.min() / 100, rel.max() / 100, len(base)))
    print('accuracy vs lidar ground:', acc)
    # quick look
    img = (H - H.min()) / (H.max() - H.min())
    gy, gx_ = np.gradient(H, c)
    shade = np.clip(0.6 + 0.4 * (-gx_ * 0.7 + gy * 0.7) / np.sqrt(1 + gx_ ** 2 + gy ** 2) * 3, 0, 1.2)
    rgb = np.stack([img * 0.9 + 0.1, img * 0.6 + 0.3, 1 - img * 0.7], -1) * shade[..., None]
    Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8)).save(os.path.join(DATA, 'terrain_preview.png'))


if __name__ == '__main__':
    main()
