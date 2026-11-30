"""Lidar -> massing for campus buildings (USGS 3DEP CA_LosAngeles_B23, public domain).

Runs outside Blender (needs numpy, scipy, laspy[lazrs], pyproj, pillow):
    python procgen/lidar_massing.py --laz DIR --out data/procgen/massing NAME [NAME ...]

For each building it writes <slug>.json (ground, heights, roof parts), <slug>_ndsm.png (roof
height map inside the OSM footprint, red = footprint outline) and <slug>_ndsm.npy. Coordinates are
the kit's: Blender X = east, Y = north, metres from the zone origin; heights above local ground.
"""

import argparse
import glob
import json
import math
import os
import sys

import laspy
import numpy as np
from PIL import Image
from pyproj import Transformer
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
import importlib.util  # noqa: E402
_spec = importlib.util.spec_from_file_location('site_data', os.path.join(HERE, '..', 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(site_data)  # pure python, no bpy

CELL = 0.5


def slugify(name):
    s = ''.join(c if c.isalnum() else '_' for c in name.lower())
    while '__' in s:
        s = s.replace('__', '_')
    return s.strip('_')


def load_points(laz_dir, bbox_xy, margin=25.0):
    """Points inside bbox (Blender XY) + margin: X, Y (Blender), Z (m, NAVD88), classification."""
    o = site_data.zone()['origin']
    to_utm = Transformer.from_crs(4326, 26911, always_xy=True)
    to_geo = Transformer.from_crs(26911, 4326, always_xy=True)
    x0, x1, y0, y1 = bbox_xy
    corners = []
    for X in (x0 - margin, x1 + margin):
        for Y in (y0 - margin, y1 + margin):
            lat, lon = site_data.game_to_geo(X, -Y)
            corners.append(to_utm.transform(lon, lat))
    e0 = min(c[0] for c in corners); e1 = max(c[0] for c in corners)
    n0 = min(c[1] for c in corners); n1 = max(c[1] for c in corners)
    parts = []
    for f in sorted(glob.glob(os.path.join(laz_dir, '*.laz'))):
        with laspy.open(f) as r:
            h = r.header
            if h.maxs[0] < e0 or h.mins[0] > e1 or h.maxs[1] < n0 or h.mins[1] > n1:
                continue
            for ch in r.chunk_iterator(5_000_000):
                x = np.asarray(ch.x); y = np.asarray(ch.y)
                m = (x >= e0) & (x <= e1) & (y >= n0) & (y <= n1)
                if m.any():
                    parts.append((x[m], y[m], np.asarray(ch.z)[m], np.asarray(ch.classification)[m],
                                  np.asarray(ch.number_of_returns)[m] > 1))
    if not parts:
        raise SystemExit('no lidar points in bbox')
    E, N, Z, C, MR = (np.concatenate([p[i] for p in parts]) for i in range(5))
    lon, lat = to_geo.transform(E, N)
    X = (lon - o['lon']) * math.cos(math.radians(o['lat'])) * 111320
    Y = (lat - o['lat']) * 110540
    return X, Y, Z, C, MR


def _flat(X, Y, x0, y0, nx, ny):
    ix = np.floor((X - x0) / CELL).astype(int); iy = np.floor((Y - y0) / CELL).astype(int)
    ok = (ix >= 0) & (ix < nx) & (iy >= 0) & (iy < ny)
    return np.where(ok, iy * nx + ix, nx * ny)


def grid(X, Y, V, x0, y0, nx, ny, how):
    ix = np.floor((X - x0) / CELL).astype(int); iy = np.floor((Y - y0) / CELL).astype(int)
    m = (ix >= 0) & (ix < nx) & (iy >= 0) & (iy < ny)
    flat = iy[m] * nx + ix[m]
    if how == 'max':
        out = np.full(nx * ny, -np.inf); np.maximum.at(out, flat, V[m])
    else:
        out = np.full(nx * ny, np.inf); np.minimum.at(out, flat, V[m])
    out[~np.isfinite(out)] = np.nan
    return out.reshape(ny, nx)


def poly_mask(poly, x0, y0, nx, ny):
    xs = x0 + (np.arange(nx) + 0.5) * CELL; ys = y0 + (np.arange(ny) + 0.5) * CELL
    GX, GY = np.meshgrid(xs, ys)
    inside = np.zeros(GX.shape, bool)
    n = len(poly)
    for i in range(n):
        (xa, ya), (xb, yb) = poly[i], poly[(i + 1) % n]
        if ya == yb:
            continue
        cond = (ya > GY) != (yb > GY)
        xint = xa + (GY - ya) * (xb - xa) / (yb - ya)
        inside ^= cond & (GX < xint)
    return inside, GX, GY


def fit_plane(xs, ys, zs):
    A = np.c_[xs, ys, np.ones_like(xs)]
    coef, *_ = np.linalg.lstsq(A, zs, rcond=None)
    res = zs - A @ coef
    return coef, float(np.sqrt(np.mean(res ** 2)))


def fill_nan(a):
    """Nearest-neighbour fill (for the ground grid under buildings)."""
    m = np.isnan(a)
    if not m.any():
        return a
    idx = ndimage.distance_transform_edt(m, return_distances=False, return_indices=True)
    return a[tuple(idx)]


def analyse(b, X, Y, Z, C, MR):
    fp = site_data.footprint(b)
    xs = [p[0] for p in fp]; ys = [p[1] for p in fp]
    pad = 12.0
    x0, y0 = min(xs) - pad, min(ys) - pad
    nx = int((max(xs) + pad - x0) / CELL) + 1; ny = int((max(ys) + pad - y0) / CELL) + 1
    gm = C == 2
    dsm = grid(X, Y, Z, x0, y0, nx, ny, 'max')
    dtm = grid(X[gm], Y[gm], Z[gm], x0, y0, nx, ny, 'min')
    # vegetation: cells where most non-ground hits are multi-return (leaves); roofs give single returns
    ng = ~gm
    cnt = np.bincount(_flat(X[ng], Y[ng], x0, y0, nx, ny), minlength=nx * ny + 1)[:-1]
    mr = np.bincount(_flat(X[ng], Y[ng], x0, y0, nx, ny), weights=MR[ng].astype(float), minlength=nx * ny + 1)[:-1]
    veg = (mr / np.maximum(cnt, 1)).reshape(ny, nx) > 0.35
    veg = ndimage.binary_opening(veg, iterations=1)
    veg = ndimage.binary_dilation(veg, iterations=1)
    dsm = np.where(veg, np.nan, dsm)
    inside, GX, GY = poly_mask(fp, x0, y0, nx, ny)
    ring = ndimage.binary_dilation(inside, iterations=int(10 / CELL)) & ~ndimage.binary_dilation(inside, iterations=int(1 / CELL))
    gvals = dtm[ring & np.isfinite(dtm)]
    g0 = float(np.median(gvals))
    core = ndimage.binary_erosion(inside, iterations=2)
    h = dsm - g0
    hv = h[core & np.isfinite(h)]
    # roof parts: 5x5 median-filtered heights, quantised to 1.5 m, connected regions >= 12 m2
    hf = ndimage.median_filter(np.where(np.isfinite(h), h, -99.0), size=5)
    lev = np.where(core, np.round(hf / 1.5) * 1.5, np.nan)
    parts = []
    for lv in np.unique(lev[np.isfinite(lev)]):
        lab, n = ndimage.label(lev == lv)
        for k in range(1, n + 1):
            m = lab == k
            area = m.sum() * CELL * CELL
            if area < 12:
                continue
            ok = m & np.isfinite(h)
            px, py, pz = GX[ok], GY[ok], h[ok]
            coef, rms = fit_plane(px, py, pz)
            slope = math.degrees(math.atan(math.hypot(coef[0], coef[1])))
            parts.append(dict(z=round(float(np.median(pz)), 2), zmax=round(float(np.percentile(pz, 98)), 2),
                              area=round(float(area), 1), cx=round(float(px.mean()), 1), cy=round(float(py.mean()), 1),
                              bbox=[round(float(px.min()), 1), round(float(px.max()), 1),
                                    round(float(py.min()), 1), round(float(py.max()), 1)],
                              slope_deg=round(slope, 1), rms=round(rms, 2),
                              downhill_deg=(round(math.degrees(math.atan2(-coef[0], -coef[1])) % 360) if slope > 3 else None)))
    parts.sort(key=lambda p: -p['area'])
    top = max(1.0, float(np.percentile(hv, 99.5)))
    img = np.nan_to_num(np.clip(h / top, 0, 1), nan=0.0)
    rgb = np.stack([img * 255] * 3, -1).astype(np.uint8)
    rgb[veg] = [40, 110, 40]
    rgb[inside ^ ndimage.binary_erosion(inside)] = [255, 60, 60]
    res = dict(
        id=b['id'], name=b.get('name'), osm_height=b.get('height'), osm_levels=b.get('levels'),
        ground=dict(median=round(g0, 2), p5=round(float(np.percentile(gvals, 5)), 2), p95=round(float(np.percentile(gvals, 95)), 2)),
        height=dict(p50=round(float(np.percentile(hv, 50)), 2), p90=round(float(np.percentile(hv, 90)), 2),
                    p99=round(float(np.percentile(hv, 99)), 2), max=round(float(hv.max()), 2)),
        roof_cover=round(float(np.isfinite(h[core]).mean()), 3),
        veg_share_in_footprint=round(float(veg[core].mean()), 3),
        building_class_share=round(float((C[(X > min(xs)) & (X < max(xs)) & (Y > min(ys)) & (Y < max(ys))] == 6).mean()), 3),
        parts=parts[:40],
        grid=dict(x0=round(x0, 3), y0=round(y0, 3), cell=CELL, nx=nx, ny=ny))
    return res, Image.fromarray(rgb[::-1]), h


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--laz', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('names', nargs='+')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    bs = [site_data.find_building(n) for n in a.names]
    fps = [p for b in bs for p in site_data.footprint(b)]
    X, Y, Z, C, MR = load_points(a.laz, (min(p[0] for p in fps), max(p[0] for p in fps), min(p[1] for p in fps), max(p[1] for p in fps)))
    u, c = np.unique(C, return_counts=True)
    print('points %d  classes %s' % (len(X), dict(zip(u.tolist(), c.tolist()))))
    for b in bs:
        res, img, h = analyse(b, X, Y, Z, C, MR)
        slug = slugify(b.get('name') or b['id'])
        with open(os.path.join(a.out, slug + '.json'), 'w') as f:
            json.dump(res, f, indent=1)
        img.resize((img.width * 2, img.height * 2), Image.NEAREST).save(os.path.join(a.out, slug + '_ndsm.png'))
        np.save(os.path.join(a.out, slug + '_ndsm.npy'), h.astype(np.float32))
        print('%-30s osm %5.1f | lidar p50 %5.1f p90 %5.1f p99 %5.1f max %5.1f | ground %.1f (%.1f..%.1f) | parts %d' % (
            res['name'], res['osm_height'], res['height']['p50'], res['height']['p90'], res['height']['p99'],
            res['height']['max'], res['ground']['median'], res['ground']['p5'], res['ground']['p95'], len(res['parts'])))


if __name__ == '__main__':
    main()
