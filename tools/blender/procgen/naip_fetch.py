"""Overhead reference imagery for the ground: USGS NAIP (public domain, 0.6 m, R G B NIR).

    python procgen/naip_fetch.py [--year 2024] [--res 0.5]

Reads only the campus window of each NAIP tile (cloud-optimised GeoTIFFs on Microsoft Planetary
Computer, anonymous SAS token) and resamples it into the game frame (x east, z south, metres from
the zone origin; imagery is true geo, so it is moved by the same lidar->OSM shift as the terrain).
Writes data/procgen/ortho/naip_<year>.npy (H x W x 4 uint8, row 0 = min z) and naip_<year>.json.
"""

import argparse
import importlib.util
import json
import math
import os
import urllib.request

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.windows import from_bounds
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
OUT = os.path.join(REPO, 'data', 'procgen', 'ortho')
_s = importlib.util.spec_from_file_location('site_data', os.path.join(TOOLS, 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)
_t = importlib.util.spec_from_file_location('terrain', os.path.join(HERE, 'terrain.py'))
STAC = 'https://planetarycomputer.microsoft.com/api/stac/v1/search'
TOKEN = 'https://planetarycomputer.microsoft.com/api/sas/v1/token/naip'


def get_json(url, body=None):
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body else None,
                                 headers={'Content-Type': 'application/json', 'User-Agent': 'campus-terrain-tool'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--year', default='2024')
    ap.add_argument('--res', type=float, default=0.5)
    a = ap.parse_args()
    terr = json.load(open(os.path.join(REPO, 'client', 'public', 'world', 'ucla.terrain.json')))
    sx, sy = terr['shift']
    x0, z0 = terr['x0'], terr['z0']
    x1 = x0 + (terr['nx'] - 1) * terr['cell']; z1 = z0 + (terr['nz'] - 1) * terr['cell']
    o = site_data.zone()['origin']
    k = math.cos(math.radians(o['lat'])) * 111320

    def geo(x, z):            # game frame -> true lon, lat
        return o['lon'] + (x + sx) / k, o['lat'] + (-z + sy) / 110540
    lon0, lat1 = geo(x0, z0); lon1, lat0 = geo(x1, z1)
    items = get_json(STAC, {'collections': ['naip'], 'bbox': [lon0, lat0, lon1, lat1], 'limit': 50,
                            'datetime': '%s-01-01T00:00:00Z/%s-12-31T23:59:59Z' % (a.year, a.year)})['features']
    token = get_json(TOKEN)['token']
    print('%d NAIP tiles for %s' % (len(items), a.year))

    W = int(round((x1 - x0) / a.res)); H = int(round((z1 - z0) / a.res))
    xs = x0 + (np.arange(W) + 0.5) * a.res; zs = z0 + (np.arange(H) + 0.5) * a.res
    out = np.zeros((H, W, 4), np.uint8); have = np.zeros((H, W), bool)
    for it in items:
        href = it['assets']['image']['href'] + '?' + token
        with rasterio.open(href) as src:
            to_src = Transformer.from_crs(4326, src.crs, always_xy=True)
            # window in the tile's CRS covering our bbox
            cx, cy = to_src.transform([lon0, lon1, lon0, lon1], [lat0, lat0, lat1, lat1])
            win = from_bounds(min(cx) - 20, min(cy) - 20, max(cx) + 20, max(cy) + 20, src.transform)
            win = win.intersection(rasterio.windows.Window(0, 0, src.width, src.height))
            data = src.read(window=win)                               # bands x h x w
            tr = src.window_transform(win)
            print(' ', it['id'], data.shape, flush=True)
            for r0 in range(0, H, 512):                               # resample in row blocks
                r1 = min(H, r0 + 512)
                GX, GZ = np.meshgrid(xs, zs[r0:r1])
                lon, lat = geo(GX, GZ)
                ex, ny_ = to_src.transform(lon, lat)
                col, row = ~tr * (ex, ny_)
                ok = (col >= 0) & (row >= 0) & (col < data.shape[2] - 1) & (row < data.shape[1] - 1) & ~have[r0:r1]
                if not ok.any():
                    continue
                for b in range(4):
                    v = ndimage.map_coordinates(data[b].astype(np.float32), [row[ok] - 0.5, col[ok] - 0.5], order=1)
                    blk = out[r0:r1, :, b]; blk[ok] = np.clip(v, 0, 255).astype(np.uint8)
                have[r0:r1][ok] = True
    os.makedirs(OUT, exist_ok=True)
    np.save(os.path.join(OUT, 'naip_%s.npy' % a.year), out)
    json.dump(dict(year=a.year, res=a.res, x0=x0, z0=z0, w=W, h=H, bands='R,G,B,NIR', shift=[sx, sy],
                   tiles=[it['id'] for it in items], source='USGS NAIP via Microsoft Planetary Computer (public domain)'),
              open(os.path.join(OUT, 'naip_%s.json' % a.year), 'w'), indent=1)
    print('saved %dx%d, coverage %.1f%%' % (W, H, 100 * have.mean()))


if __name__ == '__main__':
    main()
