"""0.5 m bare-earth grid in the GAME frame from the raw USGS 3DEP lidar ground returns (stairs.py input).

    python tools/floors/stairs_dtm.py --laz DIR --out CACHE.npz

Grid: x0 -1209, z0 -987 (same rectangle as world/ucla.ground.json), cell 0.5 m, rows = +z (south).
Per cell: mean and min elevation (NAVD88 m) of class-2 returns, and their count (NaN/0 where none).
The lidar frame is the game frame + SHIFT (1.0, -0.5) (tools/blender/procgen/terrain.py).
"""
import argparse, glob, importlib.util, math, os
import laspy
import numpy as np
from pyproj import Transformer

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
_s = importlib.util.spec_from_file_location('site_data', os.path.join(REPO, 'tools', 'blender', 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)

SHIFT = (1.0, -0.5)
X0, Z0, CELL, NX, NZ = -1209.0, -987.0, 0.5, 3912, 4608


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--laz', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    o = site_data.zone()['origin']
    k = math.cos(math.radians(o['lat'])) * 111320
    to_geo = Transformer.from_crs(26911, 4326, always_xy=True)
    N = NX * NZ
    s = np.zeros(N); n = np.zeros(N); mn = np.full(N, np.inf)
    for f in sorted(glob.glob(os.path.join(a.laz, '*.laz'))):
        with laspy.open(f) as r:
            for ch in r.chunk_iterator(5_000_000):
                c = np.asarray(ch.classification) == 2
                if not c.any():
                    continue
                lon, lat = to_geo.transform(np.asarray(ch.x)[c], np.asarray(ch.y)[c])
                gx = (lon - o['lon']) * k - SHIFT[0]
                gz = -((lat - o['lat']) * 110540 - SHIFT[1])
                ix = np.floor((gx - X0) / CELL).astype(np.int64); iz = np.floor((gz - Z0) / CELL).astype(np.int64)
                m = (ix >= 0) & (ix < NX) & (iz >= 0) & (iz < NZ)
                flat = iz[m] * NX + ix[m]; z = np.asarray(ch.z)[c][m]
                s += np.bincount(flat, z, N); n += np.bincount(flat, None, N)
                np.minimum.at(mn, flat, z)
        print('read', os.path.basename(f), int(n.sum()), flush=True)
    mean = np.where(n > 0, s / np.maximum(n, 1), np.nan).reshape(NZ, NX).astype(np.float32)
    mn = np.where(np.isfinite(mn), mn, np.nan).reshape(NZ, NX).astype(np.float32)
    np.savez_compressed(a.out, mean=mean, min=mn, count=n.reshape(NZ, NX).astype(np.uint16),
                        x0=X0, z0=Z0, cell=CELL)
    print('saved', a.out, 'coverage %.1f%%' % (100 * (n > 0).mean()))


if __name__ == '__main__':
    main()
