"""Massing parameters from the lidar height map: parts with their own eave, roof kind and pitch.

    python procgen/derive_params.py --massing data/procgen/massing --out data/procgen/params SLUG [SLUG ...]

Reads <slug>.json + <slug>_ndsm.npy written by lidar_massing.py and writes params/<slug>.json:
    {"osm": id, "name", "style": null, "parts": [{"name", "poly", "eave", "roof", "pitch", "ridge",
     "kind": "block" | "tower", "evidence": {...}}], "source": {...}}
`style` is left for styles.json / a person to set; the spec builder (auto_spec.py) reads both.

How the parts are found (all on the 0.5 m grid, heights above local ground):
1. A grey opening of the roof heights with a 10 m disc, inside the footprint only, removes ridges
   and other things narrower than the disc, leaving each wing's eave level (the "base").
2. Base heights are clustered (1.2 m tolerance) and split into connected regions; regions under
   40 m2 are merged into their neighbour. Each region is a part.
3. Compact blobs standing > 5 m above the base with steep sides are towers.
4. Per part: eave = median height just inside the outer wall (falls back to the base), roof = hip
   or gable when > 40 % of it slopes 12-50 deg (gable when the slopes face only two ways), else
   flat; pitch = tan(median slope); ridge = 98th percentile height.
5. Regions are traced, simplified to 0.75 m, snapped to the footprint's own x / y lines, clipped
   to the footprint; the largest part gets whatever the others don't cover, so parts tile it.
"""

import argparse
import importlib.util
import json
import math
import os

import cv2
import numpy as np
from scipy import ndimage
from shapely.geometry import Polygon, MultiPolygon
from shapely.ops import unary_union

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('site_data', os.path.join(HERE, '..', 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(site_data)


def disc(r_cells):
    y, x = np.ogrid[-r_cells:r_cells + 1, -r_cells:r_cells + 1]
    return x * x + y * y <= r_cells * r_cells


def poly_mask(poly, g):
    xs = g['x0'] + (np.arange(g['nx']) + 0.5) * g['cell']; ys = g['y0'] + (np.arange(g['ny']) + 0.5) * g['cell']
    GX, GY = np.meshgrid(xs, ys)
    inside = np.zeros(GX.shape, bool)
    for i in range(len(poly)):
        (xa, ya), (xb, yb) = poly[i], poly[(i + 1) % len(poly)]
        if ya == yb:
            continue
        inside ^= ((ya > GY) != (yb > GY)) & (GX < xa + (GY - ya) * (xb - xa) / (yb - ya))
    return inside


def cluster_levels(vals, sep=1.5, min_share=0.02):
    """Roof levels = peaks of the height histogram (0.25 m bins, lightly smoothed). Chaining sorted
    values (single linkage) merged stepped roofs through the in-between edge cells, so: peaks, kept
    biggest first, at least `sep` apart and holding >= min_share of the cells."""
    vals = vals[vals > 0.5]
    if len(vals) == 0:
        return []
    bins = np.arange(0, vals.max() + 0.5, 0.25)
    hist, _ = np.histogram(vals, bins)
    hs = ndimage.gaussian_filter1d(hist.astype(float), 1.5)
    peaks = [i for i in range(1, len(hs) - 1) if hs[i] >= hs[i - 1] and hs[i] >= hs[i + 1]]
    peaks.sort(key=lambda i: -hs[i])
    levels = []
    for i in peaks:
        z = bins[i] + 0.125
        share = hist[max(0, i - 3):i + 4].sum() / len(vals)
        if share < min_share or any(abs(z - l) < sep for l in levels):
            continue
        levels.append(float(z))
    return sorted(levels)


def trace(mask, g, eps=0.75):
    m = mask.astype(np.uint8)
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    polys = []
    for c in cs:
        c = cv2.approxPolyDP(c, eps / g['cell'], True)
        if len(c) < 3:
            continue
        pts = [(g['x0'] + (p[0][0] + 0.5) * g['cell'], g['y0'] + (p[0][1] + 0.5) * g['cell']) for p in c]
        P = Polygon(pts).buffer(0)
        if P.area > 4:
            polys.append(P)
    return unary_union(polys) if polys else None


def snap_poly(P, xs, ys, tol=1.3):
    def s(v, lines):
        best = min(lines, key=lambda l: abs(l - v))
        return best if abs(best - v) < tol else round(v * 2) / 2
    out = []
    geoms = P.geoms if isinstance(P, MultiPolygon) else [P]
    for G in geoms:
        pts = [(s(x, xs), s(y, ys)) for x, y in G.exterior.coords[:-1]]
        Q = Polygon(pts).buffer(0)
        if Q.area > 4:
            out.append(Q)
    return unary_union(out) if out else None


def dominant_angle(poly):
    sx = sy = 0.0
    for i in range(len(poly)):
        (ax, ay), (bx, by) = poly[i], poly[(i + 1) % len(poly)]
        L = math.hypot(bx - ax, by - ay)
        if L > 1e-6:
            t = 4 * math.atan2(by - ay, bx - ax)
            sx += L * math.cos(t); sy += L * math.sin(t)
    return math.atan2(sy, sx) / 4


def orthogonalize(pts, ang, tol_deg=15.0):
    """Snap near-axis edges of a traced outline to the building's two axes (rotate, align the
    shared coordinate of each near-axis edge, rotate back); diagonal edges are left alone."""
    if len(pts) < 4:
        return pts
    c, s_ = math.cos(-ang), math.sin(-ang)
    q = [[x * c - y * s_, x * s_ + y * c] for x, y in pts]
    n = len(q)
    for _ in range(2):
        for i in range(n):
            a, b = q[i], q[(i + 1) % n]
            dx, dy = b[0] - a[0], b[1] - a[1]
            if abs(dx) + abs(dy) < 1e-6:
                continue
            d = abs(math.degrees(math.atan2(dy, dx))) % 180
            if min(d, 180 - d) < tol_deg:
                m = (a[1] + b[1]) / 2; a[1] = b[1] = m
            elif abs(d - 90) < tol_deg:
                m = (a[0] + b[0]) / 2; a[0] = b[0] = m
    c, s_ = math.cos(ang), math.sin(ang)
    return [(x * c - y * s_, x * s_ + y * c) for x, y in q]


AXIS = [0.0]   # set per building in derive()


def as_rings(P, min_area=8.0):
    geoms = P.geoms if isinstance(P, MultiPolygon) else [P]
    rings = []
    for G in geoms:
        if G.geom_type != 'Polygon' or G.area < min_area:
            continue
        G = G.simplify(0.75)
        o = orthogonalize(list(G.exterior.coords[:-1]), AXIS[0])
        G2 = Polygon(o).buffer(0) if len(o) >= 3 else G
        if G2.geom_type == 'Polygon' and G2.area > 0.8 * G.area:
            G = G2.simplify(0.2)
        pts = [(round(x, 2), round(y, 2)) for x, y in G.exterior.coords[:-1]]
        if Polygon(pts).exterior.is_ccw is False:
            pts.reverse()
        rings.append(pts)
    return rings


def derive(slug, massing_dir):
    M = json.load(open(os.path.join(massing_dir, slug + '.json')))
    h = np.load(os.path.join(massing_dir, slug + '_ndsm.npy')).astype(float)
    g = M['grid']
    b = site_data.find_building(M['id'])
    fp0 = site_data.footprint(b)
    cell = g['cell']
    # 0. register the OSM outline to the lidar: shift (<= 3 m) that best covers roof cells (> 2.5 m)
    #    and avoids ground cells; unknown (tree) cells count for nothing
    known = np.isfinite(h)
    score_map = np.where(known & (np.nan_to_num(h) > 2.5), 1.0, np.where(known, -1.0, 0.0))
    best = (-1e9, 0.0, 0.0)
    for dx in np.arange(-3.0, 3.01, 0.5):
        for dy in np.arange(-3.0, 3.01, 0.5):
            m = poly_mask([(x + dx, y + dy) for x, y in fp0], g)
            sc = float(score_map[m].sum()) - 4.0 * math.hypot(dx, dy)
            if sc > best[0]:
                best = (sc, float(dx), float(dy))
    shift = (best[1], best[2])
    fp = [(round(x + shift[0], 2), round(y + shift[1], 2)) for x, y in fp0]
    AXIS[0] = dominant_angle(fp)
    inside = poly_mask(fp, g)
    unknown = ~np.isfinite(h)            # vegetation (masked in lidar_massing) or no returns
    idx = ndimage.distance_transform_edt(unknown, return_distances=False, return_indices=True)
    hf = ndimage.median_filter(h[tuple(idx)], size=3)   # nearest known roof height under trees
    # slopes
    gy, gx = np.gradient(ndimage.gaussian_filter(hf, 1.0), cell)
    slope = np.degrees(np.arctan(np.hypot(gx, gy)))
    aspect = np.degrees(np.arctan2(-gx, -gy)) % 360  # downhill, clockwise from north (+Y)
    # 1. base = each cell's eave level: pitched roof areas (12-55 deg, closed over the ridge) take
    #    the low edge of their area (8th percentile); flat cells keep their own height. (A grey
    #    opening did this before, but it also deleted any block narrower than its disc.)
    # steps between levels (walls, parapets) also read as slope once smoothed: drop cells within
    # 1 m of a sharp step (> 1.2 m height range in a 1.5 m window), and thin strips
    rng = ndimage.maximum_filter(hf, size=3) - ndimage.minimum_filter(hf, size=3)
    near_step = ndimage.binary_dilation(rng > 1.2, iterations=2)
    smooth = np.abs(slope - ndimage.median_filter(slope, size=7)) < 8
    pitched = (slope > 12) & (slope < 45) & smooth & ~near_step & inside
    pitched = ndimage.binary_opening(pitched, iterations=2)
    pitched = ndimage.binary_closing(pitched, iterations=3) & inside
    lab0, n0 = ndimage.label(pitched)
    for k in range(1, n0 + 1):
        if (lab0 == k).sum() * cell * cell < 40:
            pitched[lab0 == k] = False
    base = np.where(inside, hf, np.nan)
    lab, n = ndimage.label(pitched)
    for k in range(1, n + 1):
        m = lab == k
        if m.sum() * cell * cell < 30:
            continue
        base[m] = float(np.percentile(hf[m], 8))
    # 3. towers: blobs standing > 4 m above their surroundings (a grey opening with a 9 m disc,
    #    footprint only, so it removes anything narrower than ~18 m) with steep sides
    big = np.where(inside, hf, 1e3)
    er = np.where(inside, ndimage.grey_erosion(big, footprint=disc(int(9 / cell))), -1e3)
    opened = ndimage.grey_dilation(er, footprint=disc(int(9 / cell)))
    resid = np.where(inside, hf - np.minimum(opened, hf), 0)
    resid = np.where(pitched, 0, resid)   # ridges of pitched roofs are not towers
    towers = []
    lab, n = ndimage.label(resid > 4.0)
    tower_mask = np.zeros_like(inside)
    for k in range(1, n + 1):
        m = lab == k
        area = m.sum() * cell * cell
        if not (12 <= area <= 500) or not ndimage.binary_erosion(m, iterations=int(1.5 / cell)).any():
            continue
        if float((~known[ndimage.binary_dilation(m, iterations=3)]).mean()) > 0.25:
            continue   # mostly ringed by tree cells: a tree, not a tower
        ring = ndimage.binary_dilation(m, iterations=2) & ~m & inside
        steep = float((slope[ndimage.binary_dilation(m, iterations=1) & ~ndimage.binary_erosion(m, iterations=1)] > 55).mean())
        if steep < 0.35:
            continue
        tower_mask |= ndimage.binary_dilation(m, iterations=1)
        top = hf[m]
        towers.append(dict(mask=ndimage.binary_dilation(m, iterations=1), top=float(np.percentile(top, 98)),
                           edge=float(np.median(hf[m & ~ndimage.binary_erosion(m, iterations=2)])),
                           base=float(np.median(base[ring])) if ring.any() else float(np.nanmedian(base[m])),
                           steep=steep, area=area))
    # 2. levels -> regions
    bv = base[inside & ~tower_mask & np.isfinite(base)]
    levels = cluster_levels(bv)
    q = np.full(inside.shape, -1)
    if levels:
        idx = np.argmin(np.abs(base[..., None] - np.array(levels)[None, None, :]), axis=-1)
        q = np.where(inside & ~tower_mask, idx, -1)
    regions = []
    for i, lv in enumerate(levels):
        for pt in (False, True):   # a part never mixes pitched and flat roof
            lab, n = ndimage.label((q == i) & (pitched == pt))
            for k in range(1, n + 1):
                m = lab == k
                regions.append(dict(mask=m, level=lv, area=m.sum() * cell * cell))
    # merge small regions into the neighbour with the closest level
    regions.sort(key=lambda r: r['area'])
    changed = True
    while changed:
        changed = False
        for r in list(regions):
            thin = not ndimage.binary_erosion(r['mask'], iterations=int(1.5 / cell)).any()
            if (r['area'] >= 40 and not thin and r['level'] > 2.5) or len(regions) == 1:
                continue
            ring = ndimage.binary_dilation(r['mask'], iterations=2) & ~r['mask']
            nb = [o for o in regions if o is not r and (o['mask'] & ring).any()]
            if not nb:
                continue
            o = max(nb, key=lambda o: o['area']) if (thin or r['level'] <= 2.5) else min(nb, key=lambda o: abs(o['level'] - r['level']))
            o['mask'] = o['mask'] | r['mask']; o['area'] += r['area']
            regions = [x for x in regions if x is not r]; changed = True
            break
    regions.sort(key=lambda r: -r['area'])
    edge_band = inside & ~ndimage.binary_erosion(inside, iterations=int(1.5 / cell))
    parts = []
    for j, r in enumerate(regions):
        m = r['mask']
        e = m & edge_band
        eave = float(np.median(hf[e])) if e.sum() > 20 else float(np.median(base[m]))
        pitched = (slope[m] > 12) & (slope[m] < 50)
        pf = float(pitched.mean())
        ring = ndimage.binary_dilation(m, iterations=3) & ~m
        outer = float((~inside[ring]).mean()) if ring.any() else 0.0
        if outer < 0.12:
            pf = 0.0   # does not reach the building's outer wall: rooftop structure, not a roof
        roof, pitch = 'flat', None
        if pf > 0.4:
            asp = aspect[m][pitched]
            hist = np.histogram(asp, bins=8, range=(0, 360))[0].astype(float)
            # fold opposite bins: two dominant opposite directions -> gable; four -> hip
            pair = hist[:4] + hist[4:]
            top2 = np.sort(pair)[::-1]
            roof = 'gable' if top2[1] < 0.15 * top2[0] else 'hip'
            pitch = round(math.tan(math.radians(float(np.median(slope[m][pitched])))), 3)
        ridge = float(np.percentile(hf[m], 98))
        interior = m & ~edge_band
        parapet = None
        if roof == 'flat':
            # flat: the roof is the part's own level; a parapet only if the outer edge stands a
            # little (0.25-1.5 m) above it. More than that is a neighbour's wall, not a parapet.
            roof_z = float(np.median(hf[interior])) if interior.sum() > 20 else float(r['level'])
            d = float(np.median(hf[e]) - roof_z) if e.sum() > 20 else 0.0
            parapet = round(d, 2) if 0.25 < d < 1.5 else None
            eave = roof_z + (parapet or 0.4)
        else:
            eave = min(max(eave, r['level'] - 1.0), r['level'] + 2.0)
        parts.append(dict(name='p%d' % j, kind='block', mask=m, eave=round(eave, 2), roof=roof, pitch=pitch,
                          ridge=round(ridge, 2), evidence=dict(area=round(r['area'], 1), base=round(r['level'], 2),
                                                               pitched_frac=round(pf, 2), parapet=parapet)))
    for k, t in enumerate(towers):
        apex = t['top'] - t['edge'] > 2.0
        parts.append(dict(name='tower%d' % k, kind='tower', mask=t['mask'], eave=round(t['edge'], 2),
                          roof='pyramid' if apex else 'flat', pitch=None, ridge=round(t['top'], 2),
                          evidence=dict(area=round(t['area'], 1), base=round(t['base'], 2), steep=round(t['steep'], 2))))
    # 5. polygons that tile the footprint
    FP = Polygon(fp).buffer(0)
    xs = sorted(set(round(p[0], 2) for p in fp)); ys = sorted(set(round(p[1], 2) for p in fp))
    main = max((p for p in parts if p['kind'] == 'block'), key=lambda p: p['evidence']['area'])
    taken = []
    for p in parts:
        if p is main:
            continue
        P = trace(p['mask'], g)
        P = snap_poly(P, xs, ys) if P is not None else None
        if P is None:
            p['poly'] = []
            continue
        P = P.intersection(FP)
        if taken:
            P = P.difference(unary_union(taken))
        p['poly'] = as_rings(P)
        # only what is actually kept leaves the main part (taking the traced shape left holes
        # wherever as_rings dropped a sliver or a whole tower)
        if p['poly']:
            taken.append(unary_union([Polygon(r).buffer(0) for r in p['poly']]))
    rest = FP.difference(unary_union(taken)) if taken else FP
    main['poly'] = as_rings(rest)
    # back to the OSM frame: the game's roads, paths and colliders all use the OSM outlines, so the
    # model must too (the lidar shift is a campus-wide offset of the OSM data, kept for scoring)
    sx, sy = shift
    for p in parts:
        p['poly'] = [[(round(x - sx, 2), round(y - sy, 2)) for x, y in ring] for ring in p['poly']]
    fp = fp0
    out = []
    for p in parts:
        rings = p.pop('poly'); p.pop('mask')
        for k, ring in enumerate(rings):
            q2 = dict(p); q2['poly'] = ring
            if len(rings) > 1:
                q2['name'] = '%s_%d' % (p['name'], k)
            out.append(q2)
    return dict(osm=M['id'], name=M['name'], slug=slug, style=None, parts=out, frame='osm',
                footprint=fp, shift=list(shift),
                source=dict(lidar='USGS 3DEP CA_LosAngeles_B23 (2023)', osm_height=M['osm_height'],
                            lidar_height=M['height'], ground=M['ground']))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--massing', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('slugs', nargs='+')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    for s in a.slugs:
        P = derive(s, a.massing)
        with open(os.path.join(a.out, s + '.json'), 'w') as f:
            json.dump(P, f, indent=1)
        print('%-44s' % P['name'] + 'shift %s | ' % P['shift'] + ' | '.join(
            '%s %s eave %.1f%s%s %d pts' % (p['name'], p['roof'], p['eave'],
                                           (' pitch %.2f' % p['pitch']) if p['pitch'] else '',
                                           (' top %.1f' % p['ridge']), len(p['poly'])) for p in P['parts']))


if __name__ == '__main__':
    main()
