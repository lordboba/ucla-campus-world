"""Clean, sharp ground surfaces: turn the photo's per-pixel classes into straight-edged shapes.

    python procgen/ground_classes.py

Input: data/procgen/ortho/ground_classes.npy (raw classes from ground_texture.py: 0 asphalt,
1 paving, 2 lawn, 3 planting), ground_2024.npy (ground colours), naip_2024.json (grid),
client/public/world/ucla.json (OSM paths and roads).
Output: client/public/world/ucla.groundsdf.webp (signed distance to each class's edge) and
ucla.groundcol.webp (per-class colour fields), registered in ucla.ground.json.

  1. each class is cleaned (1 m closing + opening, islands under 8 m2 dropped), traced as polygons
     and simplified (0.4 m), so edges run straight instead of following photo speckle;
  2. every mapped footpath and road becomes a clean strip of its measured width: twice the median
     distance from its centreline to the nearest non-paved pixel in the photo (the OSM width where
     the photo can't see it, e.g. under trees);
  3. classes are painted in order planting < lawn < paving < asphalt < path strips < road strips at
     0.25 m and their signed distance fields computed there, then downsampled to the texture.
"""

import json
import math
import os

import numpy as np
from PIL import Image
from rasterio import features
from rasterio.transform import Affine
from scipy import ndimage
from shapely.geometry import LineString, Polygon, shape
from shapely.ops import unary_union

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
ORTHO = os.path.join(REPO, 'data', 'procgen', 'ortho')
WORLD = os.path.join(REPO, 'client', 'public', 'world')
CLASSES = ['asphalt', 'paving', 'lawn', 'planting']
SDF_CLIP = 3.0
MAX_TEX = 4096
UP = 2                          # paint and measure edges at res / UP


def disk(r):
    y, x = np.ogrid[-r:r + 1, -r:r + 1]
    return x * x + y * y <= r * r


def clean(m, res):
    r = max(1, int(round(1.0 / res)))
    m = ndimage.binary_opening(ndimage.binary_closing(m, disk(r)), disk(r))
    lab, n = ndimage.label(m)
    if n:
        size = ndimage.sum(np.ones_like(lab), lab, np.arange(1, n + 1))
        m = np.isin(lab, 1 + np.nonzero(size * res * res >= 8)[0])
    return m


def stair_footprints(meta, res):
    """Outdoor stair flights (world/ucla.stairs.json, tools/floors) as pixel-space polygons. Flights
    that overlap a hand-built landmark's own stairs (its ramps) are marked `skip` in the file: the
    landmark draws those. Returns the union of the flights the game draws."""
    sp = os.path.join(WORLD, 'ucla.stairs.json')
    if not os.path.exists(sp):
        return None
    S = json.load(open(sp))
    ramps = []
    import glob
    for f in glob.glob(os.path.join(REPO, 'client', 'src', 'world', 'landmarks', '*.json')):
        for r in json.load(open(f)).get('ramps', []):
            ramps.append(Polygon([(r['x0'] - 1, r['z0'] - 1), (r['x1'] + 1, r['z0'] - 1), (r['x1'] + 1, r['z1'] + 1), (r['x0'] - 1, r['z1'] + 1)]))
    ramp_u = unary_union(ramps) if ramps else None
    px = lambda p: ((p[0] - meta['x0']) / res, (p[1] - meta['z0']) / res)
    keep, skipped = [], 0
    for st in S['stairs']:
        for fl in st['flights']:
            a, b = fl['line'][0], fl['line'][-1]
            world = LineString([a, b]).buffer(fl['width'] / 2, cap_style=2, join_style=2)
            fl['skip'] = bool(ramp_u is not None and world.intersects(ramp_u))
            if fl['skip']:
                skipped += 1
                continue
            keep.append(LineString([px(a), px(b)]).buffer(fl['width'] / 2 / res, cap_style=2, join_style=2))
    S.setdefault('conventions', {})
    if isinstance(S['conventions'], dict):
        S['conventions']['skip'] = 'flight overlaps a hand-built landmark\'s own stairs; the landmark draws it (procgen/ground_classes.py)'
    json.dump(S, open(sp, 'w'), indent=1)
    print('stairs: %d flights drawn, %d left to landmarks' % (len(keep), skipped))
    return unary_union(keep) if keep else None


def axis_field(zone, meta, res, tile=60.0):
    """Campus grid direction per 60 m tile: the length-weighted dominant direction (mod 90 deg) of
    the OSM building edges and path segments in and around the tile, in photo pixel space."""
    W, H = meta['w'], meta['h']
    nx, nz = int(W * res / tile) + 1, int(H * res / tile) + 1
    acc = np.zeros((nz, nx, 2))
    def add(a, b, wgt):
        ax, az = (a[0] - meta['x0']) / res, (a[1] - meta['z0']) / res
        bx, bz = (b[0] - meta['x0']) / res, (b[1] - meta['z0']) / res
        L = math.hypot(bx - ax, bz - az)
        if L < 1e-6:
            return
        t = 4 * math.atan2(bz - az, bx - ax)
        i = int(min(nx - 1, max(0, (ax + bx) / 2 * res / tile))); j = int(min(nz - 1, max(0, (az + bz) / 2 * res / tile)))
        acc[j, i] += wgt * L * np.array([math.cos(t), math.sin(t)])
    for b in zone['buildings']:
        fp = b['footprint']
        for k in range(len(fp)):
            add(fp[k], fp[(k + 1) % len(fp)], 1.0)
    for p in zone['paths'] + zone['roads']:
        for k in range(1, len(p['points'])):
            add(p['points'][k - 1], p['points'][k], 2.0)
    acc = np.stack([ndimage.gaussian_filter(acc[..., c], 0.8) for c in range(2)], -1)   # neighbours vote too
    return np.arctan2(acc[..., 1], acc[..., 0]) / 4, tile


def clean_floor_materials(floors, res, H, W, win=2.5, min_island=30.0):
    """One coherent material per paved area: majority vote over ~2.5 m, then material islands under
    30 m2 (brick specks inside a concrete walk, concrete specks in a plaza) take their surroundings."""
    R = floors[:H, :W, 0].copy()
    on = R > 0
    ids = [k for k in np.unique(R) if k > 0]
    if not ids:
        return
    size = max(3, int(round(win / res)) | 1)
    votes = np.stack([ndimage.uniform_filter((R == k).astype(np.float32), size) for k in ids])
    R2 = np.where(on, np.asarray(ids, np.uint8)[votes.argmax(0)], 0).astype(np.uint8)
    for _ in range(2):
        for k in ids:
            lab, n = ndimage.label(R2 == k)
            if not n:
                continue
            area = ndimage.sum(np.ones_like(lab), lab, np.arange(1, n + 1)) * res * res
            small = np.isin(lab, 1 + np.nonzero(area < min_island)[0])
            if not small.any():
                continue
            # the most common other material around each small island
            ring = ndimage.binary_dilation(small, iterations=2) & ~small & (R2 > 0) & (R2 != k)
            if ring.any():
                R2[small] = np.bincount(R2[ring]).argmax()
    changed = (R2 != R) & on
    floors[:H, :W, 0] = R2
    print('floor materials cleaned: %.1f%% of paved cells changed' % (100 * changed.sum() / max(1, on.sum())))


def snap_floor_angles(floors, axes, res, H, W, tol=12.0):
    """Paving patterns line up across a whole quad: snap each cell's pattern angle (floors map G =
    angle / 180 * 256) to the local campus grid (axis + k * 90 deg) when within `tol` degrees, so
    neighbouring walks share one band grid; curving walks keep their own angle."""
    field, tile = axes
    zz, xx = np.mgrid[0:H, 0:W]
    ti = np.clip((zz * res / tile).astype(int), 0, field.shape[0] - 1)
    tj = np.clip((xx * res / tile).astype(int), 0, field.shape[1] - 1)
    # the floors map angle is measured from +x towards -z (its uv formula); the field is atan2 in
    # pixel space (x right, z down), i.e. the opposite sense
    axis = (-np.degrees(field[ti, tj])) % 90.0
    G = floors[:H, :W, 1].astype(np.float32) * 180.0 / 256.0
    on = floors[:H, :W, 0] > 0
    d = (G - axis + 45.0) % 90.0 - 45.0                    # signed distance to the nearest grid direction
    snap = on & (np.abs(d) < tol)
    G2 = np.where(snap, (G - d) % 180.0, G)
    floors[:H, :W, 1] = np.clip(np.round(G2 * 256.0 / 180.0), 0, 255).astype(np.uint8)
    Image.fromarray(floors, 'RGB').save(os.path.join(WORLD, 'ucla.floors.webp'), lossless=True, method=6)
    fl_path = os.path.join(WORLD, 'ucla.floors.json')
    fl = json.load(open(fl_path)); fl['angleSnapped'] = 'pattern angles within %g deg of the local campus grid snapped to it (procgen/ground_classes.py)' % tol
    json.dump(fl, open(fl_path, 'w'), indent=1)
    print('floor pattern angles snapped to the campus grid: %.0f%% of paved cells' % (100 * snap.sum() / max(1, on.sum())))


def orthogonalize(pts, ang, tol_deg=12.0):
    """Snap near-axis edges of an outline to the local grid's two axes (rotate, align the shared
    coordinate of each near-axis edge, rotate back); diagonal and curved edges are left alone."""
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
                mm = (a[1] + b[1]) / 2; a[1] = b[1] = mm
            elif abs(d - 90) < tol_deg:
                mm = (a[0] + b[0]) / 2; a[0] = b[0] = mm
    c, s_ = math.cos(ang), math.sin(ang)
    return [(x * c - y * s_, x * s_ + y * c) for x, y in q]


def polygons(m, res, axes=None, tol=0.8):
    """Mask (pixel grid) -> simplified, grid-squared shapely geometry (pixel units)."""
    out = []
    for g, v in features.shapes(m.astype(np.uint8), mask=m, connectivity=8):
        if v != 1:
            continue
        P = shape(g).simplify(tol / res, preserve_topology=True)
        if P.is_empty:
            continue
        if axes is not None:
            field, tile = axes
            cx, cz = P.centroid.x, P.centroid.y
            ang = field[int(min(field.shape[0] - 1, max(0, cz * res / tile))), int(min(field.shape[1] - 1, max(0, cx * res / tile)))]
            ext = orthogonalize(list(P.exterior.coords[:-1]), ang)
            holes = [orthogonalize(list(r.coords[:-1]), ang) for r in P.interiors]
            Q = Polygon(ext, [h for h in holes if len(h) >= 3]).buffer(0) if len(ext) >= 3 else P
            P = Q if not Q.is_empty else P
        # smooth: open + close by 0.7 m (drops spikes and notches, rounds corners slightly)
        r = 0.7 / res
        S = P.buffer(-r, join_style=2).buffer(2 * r, join_style=1).buffer(-r, join_style=2)
        P = S if not S.is_empty else P
        out.append(P)
    return unary_union(out) if out else None


def burn(geom, shape_hw, scale):
    if geom is None or geom.is_empty:
        return np.zeros(shape_hw, bool)
    return features.rasterize([(geom, 1)], out_shape=shape_hw, transform=Affine.scale(1 / scale), dtype=np.uint8).astype(bool)


def main():
    meta = json.load(open(os.path.join(ORTHO, 'naip_2024.json')))
    res = meta['res']
    lab = np.load(os.path.join(ORTHO, 'ground_classes.npy'))
    out = np.load(os.path.join(ORTHO, 'ground_2024.npy')).astype(np.float32)
    zone = json.load(open(os.path.join(WORLD, 'ucla.json')))
    H, W = lab.shape
    Hf, Wf = H * UP, W * UP

    # asphalt vs paving from the floors map (tools/floors: aerial + lidar intensity + OSM tell
    # asphalt from concrete much better than brightness, which also catches shade)
    floors_png = os.path.join(WORLD, 'ucla.floors.webp')
    floors = None
    if os.path.exists(floors_png):
        floors = np.asarray(Image.open(floors_png).convert('RGB')).copy()
        fl = json.load(open(os.path.join(WORLD, 'ucla.floors.json')))
        asph = [fl['legend'].index(n) for n in ('asphalt_road', 'asphalt_parking') if n in fl['legend']]
        fidx = floors[:H, :W, 0]
        hard = (lab == 0) | (lab == 1)
        is_asph = np.isin(fidx, asph)
        lab = lab.copy()
        lab[hard & is_asph] = 0
        lab[hard & ~is_asph & (fidx > 0)] = 1
        print('asphalt/paving from the floors map: asphalt %.1f%%, paving %.1f%%' % (100 * (lab == 0).mean(), 100 * (lab == 1).mean()))
    pix = lambda p: ((p[0] - meta['x0']) / res, (p[1] - meta['z0']) / res)

    # 1. measured strips for mapped paths and roads (straight OSM centrelines, constant width)
    hard = (lab == 0) | (lab == 1)
    dt = ndimage.distance_transform_edt(hard) * res              # metres to the nearest non-hard pixel
    def strips(lines, lo, hi, default_min):
        geoms, widths = [], []
        for l in lines:
            pts = [pix(p) for p in l['points']]
            if len(pts) < 2:
                continue
            ls = LineString(pts)
            n = max(2, int(ls.length * res / 2))
            samples = [ls.interpolate(t, normalized=True) for t in np.linspace(0, 1, n)]
            d = np.array([dt[min(H - 1, max(0, int(s.y))), min(W - 1, max(0, int(s.x)))] for s in samples])
            seen = d[d > 0.3]
            w = 2 * np.median(seen) if len(seen) >= max(2, n // 3) else max(l['width'], default_min)
            w = round(float(np.clip(w, lo, hi)) * 4) / 4          # quarter-metre widths, like built walks
            widths.append(w)
            geoms.append(ls.buffer(w / 2 / res, cap_style=2, join_style=2, mitre_limit=2.0))
        print('  %d strips, width p10/50/90 %s m' % (len(geoms), np.percentile(widths, [10, 50, 90]).round(1)), flush=True)
        return unary_union(geoms) if geoms else None
    path_geom = strips([p for p in zone['paths'] if p['kind'] in ('footway', 'pedestrian', 'path', 'steps', 'cycleway')], 1.2, 14.0, 1.6)
    road_geom = strips(zone['roads'], 3.0, 24.0, 3.0)

    # 2a. map data first. The photo's small shapes are noise (shade, worn grass, a parked car, a
    #     shrub), so it only contributes large, clear areas: hard surfaces of 150 m2+ (plazas,
    #     courts, lots) and planting of 250 m2+ (wooded slopes, big beds). Everything else that is
    #     not a walk, road or building is lawn; mapped areas (OSM lawns, pitches, lots, plazas,
    #     pools, woods) are taken as drawn; and a planting bed runs along every building wall.
    def big(mask, min_m2):
        lab_, n = ndimage.label(clean(mask, res))
        if not n:
            return np.zeros_like(mask)
        sz = ndimage.sum(np.ones_like(lab_), lab_, np.arange(1, n + 1)) * res * res
        return np.isin(lab_, 1 + np.nonzero(sz >= min_m2)[0])
    big_hard = big((lab == 0) | (lab == 1), 150)
    big_plant = big(lab == 3, 250)
    new = np.full((H, W), 2, np.uint8)
    new[big_plant] = 3
    new[big_hard & (lab == 0)] = 0
    new[big_hard & (lab == 1)] = 1
    AREA_CLASS = {'grass': 2, 'pitch': 2, 'forest': 3, 'parking': 0, 'plaza': 1, 'water': 1, 'track': 1, 'sand': 1}
    def ring_px(r):
        return [pix(p) for p in r]
    for kind in ('grass', 'pitch', 'forest', 'parking', 'plaza', 'track', 'sand', 'water'):   # later wins
        polys = [Polygon(ring_px(a['ring'])).buffer(0) for a in zone['areas'] if a['kind'] == kind and len(a['ring']) >= 3]
        if polys:
            new[burn(unary_union(polys), (H, W), 1)] = AREA_CLASS[kind]
    # courts, pools and the track (world/ucla.sites.json, procgen/site_features.py) are hard ground
    # under their painted layer (client sites.ts); grass fields stay lawn
    sf = os.path.join(WORLD, 'ucla.sites.json')
    if os.path.exists(sf):
        def hard_poly(f):   # a track is its 10 m band of lanes; the infield stays as mapped
            g = Polygon(ring_px(f['ring'])).buffer(0)
            return g.difference(g.buffer(-10.0 / res)) if f['kind'] == 'track' else g
        hard = [hard_poly(f) for f in json.load(open(sf))['features']
                if f.get('ring') and len(f['ring']) >= 3 and (f['kind'] in ('pool', 'track') or (
                    f['kind'] == 'pitch' and (f.get('sport') in ('tennis', 'basketball', 'volleyball')
                                              or f.get('surface') in ('asphalt', 'concrete', 'paved', 'sand'))))]
        if hard:
            new[burn(unary_union(hard), (H, W), 1)] = 1
        bpolys = [Polygon(ring_px(b['footprint'])).buffer(0) for b in zone['buildings'] if len(b['footprint']) >= 3]
    bmask = burn(unary_union(bpolys), (H, W), 1)
    band = (ndimage.distance_transform_edt(~bmask) * res < 1.4) & ~bmask & (new == 2)
    new[band] = 3
    print('map-first ground: lawn %.1f%%, planting %.1f%%, paving %.1f%%, asphalt %.1f%%' % tuple(
        100 * (new == k).mean() for k in (2, 3, 1, 0)))
    lab = new

    # 2. lawns run right up to the walks: the photo's lawn edge wanders in the last metre or so
    #    (shadows, worn grass, edging), so lawn takes the gap to a path strip, which then cuts it
    #    with its own straight edge
    strip_px = burn(path_geom, (H, W), 1)
    near_strip = ndimage.distance_transform_edt(~strip_px) * res < 1.6
    lawn0 = lab == 2
    near_lawn = ndimage.distance_transform_edt(~lawn0) * res < 1.6
    lab = lab.copy()
    lab[near_strip & near_lawn & (lab != 0) & ~strip_px] = 2
    # lawns run under their trees: holes in a lawn under 300 m2 (tree canopies read as litter,
    # specks of shade) are lawn; walks across lawns are cut back in by the path strips
    lawn1 = lab == 2
    holes, nh = ndimage.label(ndimage.binary_fill_holes(lawn1) & ~lawn1)
    if nh:
        size = ndimage.sum(np.ones_like(holes), holes, np.arange(1, nh + 1)) * res * res
        small = np.isin(holes, 1 + np.nonzero(size < 300)[0])
        lab[small & (lab != 0)] = 2
        print('lawn holes filled: %d (%.0f m2)' % (int((size < 300).sum()), small.sum() * res * res))

    # 3. cleaned, traced, simplified class shapes, squared to the local campus grid
    axes = axis_field(zone, meta, res)
    if floors is not None:
        clean_floor_materials(floors, res, H, W)
        snap_floor_angles(floors, axes, res, H, W)
    shapes = {}
    for k in (2, 1, 0):
        m = clean(lab == k, res)
        shapes[k] = polygons(m, res, axes)
        print('%-8s %.1f%% after cleaning' % (CLASSES[k], 100 * m.mean()), flush=True)

    # 4. paint at res / UP in priority order, then signed distances
    fine = np.full((Hf, Wf), 3, np.uint8)
    for k, g in ((2, shapes[2]), (1, shapes[1]), (0, shapes[0]), (1, path_geom), (0, road_geom)):
        fine[burn(g, (Hf, Wf), UP)] = k
    print('painted: ' + ', '.join('%s %.1f%%' % (n, 100 * (fine == k).mean()) for k, n in enumerate(CLASSES)), flush=True)
    f = min(1.0, MAX_TEX / max(Wf, Hf)); tw, th = int(round(Wf * f)), int(round(Hf * f))
    chans = []
    for k in range(3):
        m = fine == k
        d = (ndimage.distance_transform_edt(m).astype(np.float32) - ndimage.distance_transform_edt(~m).astype(np.float32)) * (res / UP)
        img = Image.fromarray(np.clip(0.5 + d / (2 * SDF_CLIP), 0, 1).astype(np.float32), 'F').resize((tw, th), Image.BILINEAR)
        chans.append(np.asarray(img))
        del d
    rgb = (np.stack(chans, -1) * 255 + 0.5).astype(np.uint8)
    # alpha: outdoor stair flights (the game cuts the terrain there; the steps are real geometry)
    stairs_geom = stair_footprints(meta, res)
    a = burn(stairs_geom, (Hf, Wf), UP).astype(np.float32) if stairs_geom is not None else np.zeros((Hf, Wf), np.float32)
    a = np.asarray(Image.fromarray(a, 'F').resize((tw, th), Image.BILINEAR))
    # alpha = 1 - stairs: transparent pixels lose their colour in image decoders, and inside a
    # flight the terrain is cut away anyway
    rgba = np.concatenate([rgb, ((1 - np.clip(a, 0, 1)) * 255 + 0.5).astype(np.uint8)[..., None]], -1)
    Image.fromarray(rgba, 'RGBA').save(os.path.join(WORLD, 'ucla.groundsdf.webp'), lossless=True, exact=True, method=6)
    print('wrote ucla.groundsdf.webp %dx%d (%.1f MB)' % (tw, th, os.path.getsize(os.path.join(WORLD, 'ucla.groundsdf.webp')) / 1e6))

    # colour fields from the cleaned classes (water excluded: pools would tint their surroundings)
    coarse = fine[::UP, ::UP][:H, :W]
    # water reflects almost no near-infrared: below red, and bluer than red, on the raw photo
    naip = np.load(os.path.join(ORTHO, 'naip_2024.npy')).astype(np.int16)
    water = (naip[..., 3] < naip[..., 0]) & (naip[..., 2] > naip[..., 0] + 8)
    water = ndimage.binary_dilation(water, iterations=3)
    print('water excluded from colours: %d m2' % (water.sum() * res * res))
    colour_fields(out, coarse, water)
    gj = json.load(open(os.path.join(WORLD, 'ucla.ground.json')))
    gj['classes'] = dict(names=CLASSES, sdf='ucla.groundsdf.webp', sdfClip=SDF_CLIP, colours='ucla.groundcol.webp',
                         atlas='2x2: asphalt paving / lawn planting, each covering the whole rectangle',
                         made='tools/blender/procgen/ground_classes.py')
    json.dump(gj, open(os.path.join(WORLD, 'ucla.ground.json'), 'w'), indent=1)
    planting_surfaces(coarse, meta, res, zone)


SURFACES = ['none', 'mulch', 'soil', 'litter', 'ivy', 'iceplant']     # index = value / 40 in ucla.planting.webp
SHRUBS = ['pittosporum_tobira', 'rosemary', 'lantana']


def planting_surfaces(lab, meta, res, zone):
    """What the planting class is made of (greenery surfaces), per 1 m cell, and where shrubs stand.

    Under tree canopy: leaf litter. Low green groundcover: ivy (ice plant on sunny slopes over 20
    degrees). Shrub beds (green, 0.6-2.5 m): mulch with shrubs standing on it. Bare: soil/DG where
    lighter than the planting's typical tone, mulch where darker."""
    import importlib.util
    spec = importlib.util.spec_from_file_location('ground_texture', os.path.join(HERE, 'ground_texture.py'))
    gt = importlib.util.module_from_spec(spec); spec.loader.exec_module(gt)
    nb = np.load(os.path.join(ORTHO, 'naip_2024.npy')).astype(np.float32)
    S, T = gt.heights(meta, res)
    h = S - T
    ndvi = (nb[..., 3] - nb[..., 0]) / (nb[..., 3] + nb[..., 0] + 1e-3)
    gz, gx = np.gradient(T, res)
    slope = np.degrees(np.arctan(np.hypot(gx, gz)))
    lum = nb[..., :3].mean(-1)
    plant = lab == 3
    canopy = h > 2.0
    veg = ndvi > 0.10
    low = veg & (h < 0.6) & ~canopy
    shrub = veg & (h >= 0.6) & (h < 2.5) & ~canopy
    bare = ~veg & ~canopy
    light = lum > np.median(lum[plant & bare]) if (plant & bare).any() else np.zeros_like(plant)
    # under canopy the photo sees leaves; the lidar's ground returns still say plants (bright at
    # 1064 nm) or bare earth (darker): split at the two-class threshold of those intensities
    I = np.load(os.path.join(ORTHO, 'ground_intensity.npy'))
    ok = np.isfinite(I); w_ = ndimage.gaussian_filter(ok.astype(np.float32), 1.5)
    Iu = ndimage.gaussian_filter(np.where(ok, I, 0).astype(np.float32), 1.5) / np.maximum(w_, 1e-3)
    samp = Iu[plant & canopy & (w_ > 0.05)]
    hist, edges = np.histogram(samp, 256)
    cdf = np.cumsum(hist); mids = (edges[:-1] + edges[1:]) / 2; cm = np.cumsum(hist * mids)
    wb = cdf / cdf[-1]; mb = cm / np.maximum(cdf, 1); mf = (cm[-1] - cm) / np.maximum(cdf[-1] - cdf, 1)
    thr = mids[np.argmax(wb * (1 - wb) * (mb - mf) ** 2)]
    under_plants = (Iu > thr) & (w_ > 0.05)
    # leaf litter only in big wooded planting (400 m2+); a bed under one tree is a mulched bed
    pl_lab, pn = ndimage.label(plant)
    pl_size = ndimage.sum(np.ones_like(pl_lab), pl_lab, np.arange(1, pn + 1)) * res * res if pn else np.zeros(0)
    wooded = np.isin(pl_lab, 1 + np.nonzero(pl_size >= 400)[0]) if pn else np.zeros_like(plant)
    s = np.zeros(lab.shape, np.uint8)
    s[plant & canopy] = 1
    s[plant & canopy & wooded] = 3
    s[plant & canopy & under_plants] = 4
    s[plant & low] = 4
    s[plant & low & (slope > 20)] = 5
    s[plant & shrub] = 1
    s[plant & bare & light] = 2
    s[plant & bare & ~light] = 1
    s[plant & (s == 0)] = 3
    # 1 m cells by majority, then a 3x3 majority to drop speckle
    H, W = s.shape
    h1, w1 = H // 2, W // 2
    votes = np.stack([(s[:h1 * 2, :w1 * 2] == k).reshape(h1, 2, w1, 2).sum(axis=(1, 3)) for k in range(6)])
    s1 = votes.argmax(0).astype(np.uint8)
    votes = np.stack([ndimage.uniform_filter((s1 == k).astype(np.float32), 3) for k in range(6)])
    keep_none = s1 == 0
    s1 = np.where(keep_none, 0, votes[1:].argmax(0) + 1).astype(np.uint8)
    Image.fromarray(s1 * 40, 'L').save(os.path.join(WORLD, 'ucla.planting.webp'), lossless=True, method=6)
    print('planting surfaces: ' + ', '.join('%s %.1f%%' % (SURFACES[k], 100 * (s1 == k).mean()) for k in range(1, 6)))

    # shrubs: tops of the shrub-height green blobs in planting beds, at least ~1.2 m apart
    hs = ndimage.gaussian_filter(np.where(plant & shrub, h, 0), 1.0)
    peaks = (hs == ndimage.maximum_filter(hs, size=int(1.2 / res) * 2 + 1)) & (hs > 0.45)
    pz, px = np.nonzero(peaks)
    rnd = np.random.default_rng(7)
    out = []
    for z, x in zip(pz, px):
        gx_ = meta['x0'] + (x + 0.5) * res; gz_ = meta['z0'] + (z + 0.5) * res
        hh = float(h[z, x]); m = int(rnd.choice(3, p=[0.5, 0.25, 0.25]))
        out.append([round(gx_, 1), round(gz_, 1), round(max(0.5, hh), 2), round(max(0.5, hh * 0.8), 2), 0, m])
    json.dump(dict(source='lidar shrub-height green blobs in planting beds (procgen/ground_classes.py)',
                   fields=['x', 'z', 'height', 'crownRadius', 'species', 'model'], models=SHRUBS, species=['bed shrub'], trees=out),
              open(os.path.join(WORLD, 'ucla.shrubs.json'), 'w'), separators=(',', ':'))
    gj = json.load(open(os.path.join(WORLD, 'ucla.ground.json')))
    gj['planting'] = dict(file='ucla.planting.webp', cell=2 * res, values='surface index x 40', surfaces=SURFACES)
    json.dump(gj, open(os.path.join(WORLD, 'ucla.ground.json'), 'w'), indent=1)
    print('shrubs: %d' % len(out))


def nconv_fill(img, known, scales=(1, 2, 4, 8, 16, 32, 64)):
    outp = img.copy(); todo = ~known; w = known.astype(np.float32)
    for s in scales:
        sw = ndimage.gaussian_filter(w, s); ok = todo & (sw > 0.08)
        if ok.any():
            for c in range(img.shape[2]):
                sv = ndimage.gaussian_filter(img[..., c] * w, s); outp[..., c][ok] = sv[ok] / sw[ok]
        todo &= ~ok
        if not todo.any():
            break
    return outp, todo


def colour_fields(out, lab, exclude):
    """Each class's colour averaged per 2 m cell over its own pixels, spread smoothly to cells without
    it, class median where nothing is near. 2x2 atlas: asphalt, paving / lawn, planting."""
    H, W = lab.shape
    B = 4
    ch, cw = H // B, W // B
    blk = lambda a: a[:ch * B, :cw * B].reshape(ch, B, cw, B, *a.shape[2:]).sum(axis=(1, 3))
    atlas = np.zeros((ch * 2, cw * 2, 3), np.float32)
    for k in range(4):
        m = (lab == k) & ~exclude
        cnt = blk(m.astype(np.float32))
        col = blk(np.where(m[..., None], out, 0).astype(np.float32)) / np.maximum(cnt, 1)[..., None]
        known = cnt >= 2
        fld, never = nconv_fill(np.where(known[..., None], col, 0).astype(np.float32), known)
        med = np.median(out[m], 0) if m.any() else np.full(3, 128.0)
        fld[never] = med
        # keep the photo's broad tone (a brick plaza is redder than a concrete walk) but not its
        # blotches: ~6 m smoothing, and at most +-18% away from the class's typical colour
        # (~12 m smoothing; the photo's tree shadows read as dark blobs on roads otherwise)
        fld = ndimage.gaussian_filter(fld, (3, 3, 0))
        span = {0: 0.06, 1: 0.12, 2: 0.08, 3: 0.12}[k]   # one even tone per class, not photo blotches
        fld = np.clip(fld, med * (1 - span), med * (1 + span))
        atlas[(k // 2) * ch:(k // 2 + 1) * ch, (k % 2) * cw:(k % 2 + 1) * cw] = fld
    Image.fromarray(np.clip(atlas, 0, 255).astype(np.uint8)).save(os.path.join(WORLD, 'ucla.groundcol.webp'), quality=90, method=6)
    print('wrote ucla.groundcol.webp %dx%d' % (cw * 2, ch * 2))


if __name__ == '__main__':
    main()
