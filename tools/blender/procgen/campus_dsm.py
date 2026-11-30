"""Campus-wide 1 m surface (DSM: roofs + trees) and ground (DTM) grids from the lidar, for
line-of-sight tests (is the building actually visible from a photo's camera?).

    python procgen/campus_dsm.py --laz DIR --out data/procgen/campus_dsm.npz

Grids are in the lidar (true geo) frame, Blender XY, absolute elevations (NAVD88, m):
dsm = highest return per cell, dtm = lowest ground return (gaps filled from the nearest ground).
"""

import argparse
import glob
import importlib.util
import math
import os

import laspy
import numpy as np
from pyproj import Transformer
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
_s = importlib.util.spec_from_file_location('site_data', os.path.join(HERE, '..', 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)
CELL = 1.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--laz', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    z = site_data.zone()
    o, bd = z['origin'], z['bounds']
    x0, x1 = bd['minX'] - 100, bd['maxX'] + 100
    y0, y1 = -bd['maxZ'] - 100, -bd['minZ'] + 100
    nx, ny = int((x1 - x0) / CELL) + 1, int((y1 - y0) / CELL) + 1
    dsm = np.full(nx * ny, -np.inf); dtm = np.full(nx * ny, np.inf)
    to_geo = Transformer.from_crs(26911, 4326, always_xy=True)
    k = math.cos(math.radians(o['lat'])) * 111320
    for f in sorted(glob.glob(os.path.join(a.laz, '*.laz'))):
        with laspy.open(f) as r:
            for ch in r.chunk_iterator(4_000_000):
                lon, lat = to_geo.transform(np.asarray(ch.x), np.asarray(ch.y))
                X = (lon - o['lon']) * k; Y = (lat - o['lat']) * 110540
                ix = ((X - x0) / CELL).astype(int); iy = ((Y - y0) / CELL).astype(int)
                m = (ix >= 0) & (ix < nx) & (iy >= 0) & (iy < ny)
                flat = iy[m] * nx + ix[m]
                Z = np.asarray(ch.z)[m]
                np.maximum.at(dsm, flat, Z)
                g = np.asarray(ch.classification)[m] == 2
                np.minimum.at(dtm, flat[g], Z[g])
        print('read', os.path.basename(f), flush=True)
    dsm = dsm.reshape(ny, nx); dtm = dtm.reshape(ny, nx)
    for arr in (dtm, dsm):
        bad = ~np.isfinite(arr)
        idx = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True)
        arr[:] = arr[tuple(idx)]
    dsm = np.maximum(dsm, dtm)
    np.savez_compressed(a.out, dsm=dsm.astype(np.float32), dtm=dtm.astype(np.float32), x0=x0, y0=y0, cell=CELL)
    print('saved', a.out, dsm.shape)


if __name__ == '__main__':
    main()
