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
