"""Ground-return intensity of the lidar on the NAIP grid: what the ground is made of under trees.

    python procgen/lidar_intensity.py --laz DIR [--year 2024]

At the lidar's 1064 nm, grass reflects strongly, concrete moderately and asphalt weakly, and the
ground returns reach the ground between leaves. Writes data/procgen/ortho/ground_intensity.npy
(float32 mean intensity of class-2 returns per photo pixel, NaN where none) and ground_count.npy.
"""

import argparse
import glob
import json
import math
import os

import laspy
import numpy as np
from pyproj import Transformer

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
ORTHO = os.path.join(REPO, 'data', 'procgen', 'ortho')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--laz', required=True)
    ap.add_argument('--year', default='2024')
    a = ap.parse_args()
    meta = json.load(open(os.path.join(ORTHO, 'naip_%s.json' % a.year)))
    zone = json.load(open(os.path.join(REPO, 'client', 'public', 'world', 'ucla.json')))
    o = zone['origin']; k = math.cos(math.radians(o['lat'])) * 111320
    sx, sy = meta['shift']; res = meta['res']; W, H = meta['w'], meta['h']
    to_geo = Transformer.from_crs(26911, 4326, always_xy=True)
    s = np.zeros(W * H); n = np.zeros(W * H)
    for f in sorted(glob.glob(os.path.join(a.laz, '*.laz'))):
        with laspy.open(f) as r:
            for ch in r.chunk_iterator(4_000_000):
                c = np.asarray(ch.classification) == 2
                if not c.any():
                    continue
                lon, lat = to_geo.transform(np.asarray(ch.x)[c], np.asarray(ch.y)[c])
                x = (lon - o['lon']) * k - sx; z = -((lat - o['lat']) * 110540 - sy)
                ix = np.floor((x - meta['x0']) / res).astype(int); iz = np.floor((z - meta['z0']) / res).astype(int)
                m = (ix >= 0) & (ix < W) & (iz >= 0) & (iz < H)
                flat = iz[m] * W + ix[m]
                np.add.at(s, flat, np.asarray(ch.intensity)[c][m].astype(float))
                np.add.at(n, flat, 1)
        print('read', os.path.basename(f), flush=True)
    I = np.where(n > 0, s / np.maximum(n, 1), np.nan).reshape(H, W).astype(np.float32)
    np.save(os.path.join(ORTHO, 'ground_intensity.npy'), I)
    np.save(os.path.join(ORTHO, 'ground_count.npy'), n.reshape(H, W).astype(np.uint16))
    print('pixels with ground returns: %.1f%%, intensity p5/50/95: %s' % (100 * np.isfinite(I).mean(), np.nanpercentile(I, [5, 50, 95])))


if __name__ == '__main__':
    main()
