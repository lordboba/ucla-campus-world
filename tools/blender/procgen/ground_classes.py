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
import os

import numpy as np
from PIL import Image
from rasterio import features
from rasterio.transform import Affine
from scipy import ndimage
from shapely.geometry import LineString, shape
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


def polygons(m, res, tol=0.4):
    """Mask (pixel grid) -> simplified shapely geometry in pixel units of the fine grid."""
    geoms = [shape(g).simplify(tol / res, preserve_topology=True)
             for g, v in features.shapes(m.astype(np.uint8), mask=m, connectivity=8) if v == 1]
    return unary_union([g for g in geoms if not g.is_empty]) if geoms else None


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
    pix = lambda p: ((p[0] - meta['x0']) / res, (p[1] - meta['z0']) / res)

    # 1. cleaned, traced, simplified class shapes
    shapes = {}
    for k in (2, 1, 0):
        m = clean(lab == k, res)
        shapes[k] = polygons(m, res)
        print('%-8s %.1f%% after cleaning' % (CLASSES[k], 100 * m.mean()), flush=True)

    # 2. measured strips for mapped paths and roads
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
            w = float(np.clip(w, lo, hi))
            widths.append(w)
            geoms.append(ls.buffer(w / 2 / res, cap_style=2, join_style=2, mitre_limit=2.0))
        print('  %d strips, width p10/50/90 %s m' % (len(geoms), np.percentile(widths, [10, 50, 90]).round(1)), flush=True)
        return unary_union(geoms) if geoms else None
    path_geom = strips([p for p in zone['paths'] if p['kind'] in ('footway', 'pedestrian', 'path', 'steps', 'cycleway')], 1.2, 8.0, 1.6)
    road_geom = strips(zone['roads'], 3.0, 24.0, 3.0)

    # 3. paint at res / UP in priority order, then signed distances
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
    Image.fromarray(rgb, 'RGB').save(os.path.join(WORLD, 'ucla.groundsdf.webp'), lossless=True, method=6)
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
    s = np.zeros(lab.shape, np.uint8)
    s[plant & canopy] = 3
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
        fld = ndimage.gaussian_filter(fld, (1.5, 1.5, 0))
        fld = np.clip(fld, med * 0.82, med * 1.18)
        atlas[(k // 2) * ch:(k // 2 + 1) * ch, (k % 2) * cw:(k % 2 + 1) * cw] = fld
    Image.fromarray(np.clip(atlas, 0, 255).astype(np.uint8)).save(os.path.join(WORLD, 'ucla.groundcol.webp'), quality=90, method=6)
    print('wrote ucla.groundcol.webp %dx%d' % (cw * 2, ch * 2))


if __name__ == '__main__':
    main()
