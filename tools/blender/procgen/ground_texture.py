"""The game's ground colours from the NAIP aerial photo, with trees, cars and shadows taken out.

    python procgen/ground_texture.py [--year 2024]

Input: data/procgen/ortho/naip_<year>.npy (procgen/naip_fetch.py), data/procgen/campus_dsm.npz
(procgen/campus_dsm.py), client/public/world/ucla.json (+ .terrain.json for the frame and extent).
Output: client/public/world/ucla.ground.webp + ucla.ground.json (game-frame rectangle), a preview
and a debug layer stack in data/procgen/ortho/.

  1. lidar heights (DSM - DTM) on the photo's grid: anything standing > 2 m (trees, roofs) or
     non-green and > 1 m (cars, kiosks, walls) is not ground and is removed.
  2. sun direction at capture time fitted from the lidar: cast shadows of the DSM vs dark pixels.
     Shadowed ground is relit by the lit/shadow ratio measured along shadow edges (green and
     non-green surfaces separately).
  3. removed pixels and building footprints filled from the surrounding ground (normalised
     convolution, finest scale first); OSM footpaths and roads that run under tree canopy are
     painted back with the photo's own path / asphalt colour.
  4. colours mapped to the game's palette: lit lawn -> ground.ts grass, lit paving -> footway,
     per channel, so the ground keeps the look of the rest of the game.
"""

import argparse
import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
DATA = os.path.join(REPO, 'data', 'procgen')
ORTHO = os.path.join(DATA, 'ortho')
WORLD = os.path.join(REPO, 'client', 'public', 'world')
VEG_NDVI = 0.10
MAX_TEX = 4096


def srgb_to_lin(c):
    c = np.asarray(c, np.float32) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055) * 255.0


def hexrgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32)


def heights(meta, res):
    """DSM and DTM (lidar frame) resampled onto the photo grid (game frame)."""
    d = np.load(os.path.join(DATA, 'campus_dsm.npz'))
    sx, sy = meta['shift']
    xs = meta['x0'] + (np.arange(meta['w']) + 0.5) * res
    zs = meta['z0'] + (np.arange(meta['h']) + 0.5) * res
    GX, GZ = np.meshgrid(xs, zs)
    col = GX + sx - float(d['x0']) - 0.5; row = (-GZ + sy) - float(d['y0']) - 0.5
    return (ndimage.map_coordinates(d['dsm'], [row, col], order=1).astype(np.float32),
            ndimage.map_coordinates(d['dtm'], [row, col], order=1).astype(np.float32))


def cast_shadow(S, cell, az, el, maxd=90.0):
    """Cells of surface S (grid step `cell` m, rows = +z south) shadowed for a sun at az/el."""
    H, W = S.shape
    dx = math.sin(math.radians(az)); dz = -math.cos(math.radians(az)); t = math.tan(math.radians(el))
    sh = np.zeros(S.shape, bool)
    for k in range(1, int(maxd / cell)):
        ox = int(round(dx * k)); oz = int(round(dz * k))
        if ox == 0 and oz == 0:
            continue
        sh_ = np.full(S.shape, -1e9, np.float32)
        ys = slice(max(0, -oz), H - max(0, oz)); yd = slice(max(0, oz), H - max(0, -oz))
        xs = slice(max(0, -ox), W - max(0, ox)); xd = slice(max(0, ox), W - max(0, -ox))
        sh_[ys, xs] = S[yd, xd]
        sh |= sh_ > S + math.hypot(ox, oz) * cell * t + 0.3
    return sh


def fit_sun(S1, T1, bright1):
    """Sun direction whose DSM shadows best explain the dark ground pixels (balanced accuracy)."""
    ground = (S1 - T1) < 0.8
    H, W = S1.shape
    sub = (slice(H // 4, H // 4 + 1000), slice(W // 4, W // 4 + 1000))
    dark = bright1 < 85
    def score(az, el):
        s = cast_shadow(S1, 1.0, az, el)[sub]; g = ground[sub]; d = dark[sub]
        return ((s & d & g).sum() / max(1, (d & g).sum()) + (~s & ~d & g).sum() / max(1, (~d & g).sum())) / 2
    best = max(((score(az, el), az, el) for az in range(90, 271, 15) for el in range(30, 80, 5)))
    _, a0, e0 = best
    best = max(((score(az, el), az, el) for az in range(a0 - 12, a0 + 13, 3) for el in range(e0 - 6, e0 + 7, 2)))
    return best


def nconv_fill(img, known, scales=(1, 2, 4, 8, 16, 32, 64)):
    out = img.copy()
    todo = ~known
    w = known.astype(np.float32)
    for s in scales:
        sw = ndimage.gaussian_filter(w, s)
        ok = todo & (sw > 0.08)
        if ok.any():
            for c in range(img.shape[2]):
                sv = ndimage.gaussian_filter(img[..., c] * w, s)
                out[..., c][ok] = sv[ok] / sw[ok]
        todo &= ~ok
        if not todo.any():
            break
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--year', default='2024')
    a = ap.parse_args()
    meta = json.load(open(os.path.join(ORTHO, 'naip_%s.json' % a.year)))
    res = meta['res']
    nb = np.load(os.path.join(ORTHO, 'naip_%s.npy' % a.year)).astype(np.float32)
    rgb, nir = nb[..., :3], nb[..., 3]
    H, W = rgb.shape[:2]
    zone = json.load(open(os.path.join(WORLD, 'ucla.json')))
    px = lambda p: ((p[0] - meta['x0']) / res, (p[1] - meta['z0']) / res)

    S, T = heights(meta, res)
    h = S - T
    ndvi = (nir - rgb[..., 0]) / (nir + rgb[..., 0] + 1e-3)
    veg = ndvi > VEG_NDVI

    # buildings (OSM) and everything else standing off the ground
    bimg = Image.new('L', (W, H), 0); d = ImageDraw.Draw(bimg)
    for b in zone['buildings']:
        if len(b['footprint']) >= 3:
            d.polygon([px(p) for p in b['footprint']], fill=255)
            for hole in b.get('holes') or []:
                if len(hole) >= 3:
                    d.polygon([px(p) for p in hole], fill=0)
    bldg = ndimage.binary_dilation(np.asarray(bimg) > 0, iterations=2)
    standing = (h > 2.0) | ((h > 1.0) & ~veg)
    # canopy edges sit below 2 m in the 1 m DSM: take a 2 m margin round everything standing
    standing = ndimage.binary_dilation(ndimage.binary_opening(standing, iterations=1), iterations=4)
    # an OSM footprint only hides the ground where a roof is actually there (pools, courtyards and
    # terraces inside footprints keep the photo)
    bldg = bldg & (h > 2.0)
    remove = standing | bldg

    # sun and shadows (fitted on a 1 m version)
    S1, T1 = S[::2, ::2], T[::2, ::2]
    sc, az, el = fit_sun(S1, T1, rgb[::2, ::2].mean(-1))
    print('sun at capture: azimuth %d, elevation %d (balanced accuracy %.3f)' % (az, el, sc))
    sh1 = cast_shadow(S1, 1.0, az, el)
    shadow = np.repeat(np.repeat(sh1, 2, 0), 2, 1)[:H, :W]
    soft = ndimage.gaussian_filter(shadow.astype(np.float32), 1.0)

    # relight shadowed ground: lit/shadow ratio along shadow edges, per surface type and channel
    edge = ndimage.binary_dilation(shadow, iterations=6) & ~ndimage.binary_erosion(shadow, iterations=6)
    ground = ~remove
    gain = {}
    for name, m in (('veg', veg), ('bare', ~veg)):
        lit = ground & edge & m & ~shadow & (soft < 0.02)
        dk = ground & edge & m & shadow & (soft > 0.98)
        g = np.median(rgb[lit], 0) / np.maximum(np.median(rgb[dk], 0), 1)
        gain[name] = g
        print('shadow gain %-4s %s (lit %d px, shadow %d px)' % (name, np.round(g, 2), lit.sum(), dk.sum()))
    G = np.where(veg[..., None], gain['veg'][None, None], gain['bare'][None, None])
    rel = rgb * (1 + (G - 1) * soft[..., None])

    def ribbons(lines, minw):
        im = Image.new('L', (W, H), 0); dd = ImageDraw.Draw(im)
        for l in lines:
            if len(l['points']) >= 2:
                dd.line([px(p) for p in l['points']], fill=255, width=max(1, int(round(max(l['width'], minw) / res))))
        return np.asarray(im) > 0
    roads = ribbons(zone['roads'], 3); paths = ribbons(zone['paths'], 1.6) & ~roads
    lit_ok = ground & ~shadow

    # palette, per surface: lit lawn -> ground.ts grass, lit paving -> footway (per channel, linear light),
    # blended by how green the pixel is
    lawn = lit_ok & veg & (h < 0.4) & (ndvi > 0.18)
    pave = lit_ok & ~veg & paths
    lin = srgb_to_lin(rel)
    k_veg = srgb_to_lin(hexrgb('#7fae5b')) / np.median(lin[lawn], 0)
    # the photo's lawns are greyish: matching ground.ts's grass hue exactly needs a 3x green boost,
    # which turns every slightly green pixel neon; keep half of the hue shift
    k_veg = 0.5 * k_veg + 0.5 * k_veg.mean()
    k_bare = srgb_to_lin(hexrgb('#d8cdb8')) / np.median(lin[pave], 0)
    print('lawn %s -> gain %s; paving %s -> gain %s' % (np.round(np.median(rel[lawn], 0)), np.round(k_veg, 2),
                                                        np.round(np.median(rel[pave], 0)), np.round(k_bare, 2)))
    wv = np.clip((ndvi - 0.04) / 0.14, 0, 1)[..., None]
    mapped = lin_to_srgb(lin * (k_veg * wv + k_bare * (1 - wv)))

    # under trees: plants or paving, from the lidar's ground-return intensity (1064 nm: vegetation
    # bright, paving darker); each class takes the colour of the visible ground of that class nearby
    I = np.load(os.path.join(ORTHO, 'ground_intensity.npy'))
    canopy = standing & ~bldg
    Ik = np.isfinite(I)
    Is = np.where(Ik, I, 0).astype(np.float32)
    w = ndimage.gaussian_filter(Ik.astype(np.float32), 1.5)
    Iu = ndimage.gaussian_filter(Is, 1.5) / np.maximum(w, 1e-3)                 # ~1 m smoothed intensity
    has = w > 0.05
    samp = Iu[canopy & has]
    # two-class Otsu on the under-canopy intensities
    hist, edges = np.histogram(samp, 256)
    cdf = np.cumsum(hist); mids = (edges[:-1] + edges[1:]) / 2; cm = np.cumsum(hist * mids)
    wb = cdf / cdf[-1]; mb = cm / np.maximum(cdf, 1); mf = (cm[-1] - cm) / np.maximum(cdf[-1] - cdf, 1)
    thr = mids[np.argmax(wb * (1 - wb) * (mb - mf) ** 2)]
    under_veg = Iu > thr
    # gaps with no ground returns at all: majority of the classified neighbourhood
    vf = ndimage.gaussian_filter((under_veg & has).astype(np.float32), 4) / np.maximum(ndimage.gaussian_filter(has.astype(np.float32), 4), 1e-3)
    under_veg = np.where(has, under_veg, vf > 0.5)
    under_veg = ndimage.median_filter(under_veg.astype(np.uint8), size=5) > 0
    print('under-canopy intensity threshold %.0f: plants %.0f%%, paving %.0f%%' % (
        thr, 100 * (under_veg & canopy).sum() / canopy.sum(), 100 * (~under_veg & canopy).sum() / canopy.sum()))

    def local_colour(cls_mask, sigma=20):
        """Visible ground colour of one class, spread smoothly (normalised convolution, ~10 m)."""
        k = (cls_mask & ~remove).astype(np.float32)
        wk = ndimage.gaussian_filter(k, sigma)
        col = np.stack([ndimage.gaussian_filter(mapped[..., c] * k, sigma) for c in range(3)], -1) / np.maximum(wk, 1e-4)[..., None]
        glob_ = np.median(mapped[cls_mask & ~remove], 0)
        return np.where((wk > 0.02)[..., None], col, glob_)
    vis_veg = veg & (h < 1.5)
    veg_col = local_colour(vis_veg)
    vg = veg_col.mean(-1, keepdims=True)
    veg_col = (vg + 0.6 * (veg_col - vg)) * 0.82    # shaded groundcover / leaf-littered lawn: darker, duller
    pave_col = local_colour(~veg)
    # not green under trees is paving only near paving we can see (or a mapped path) and on gentle
    # ground; on wooded slopes and away from paths it is earth / mulch / leaf litter
    gz, gx = np.gradient(T, res)
    slope = np.degrees(np.arctan(np.hypot(gx, gz)))
    near_pave = ndimage.binary_dilation((~veg & ~remove) | paths | roads, iterations=int(6 / res))
    paved_under = ~under_veg & near_pave & (slope < 12)
    earth = np.array([150, 132, 104], np.float32)   # display colour, between ground.ts path and ground
    filled = mapped.copy()
    filled[canopy] = np.where(under_veg[canopy][:, None], veg_col[canopy],
                              np.where(paved_under[canopy][:, None], pave_col[canopy], earth))
    print('under canopy: plants %.0f%%, paving %.0f%%, earth %.0f%%' % (
        100 * under_veg[canopy].mean(), 100 * (paved_under & ~under_veg)[canopy].mean(), 100 * (~under_veg & ~paved_under)[canopy].mean()))
    # building footprints: nearest ground colour (hidden under the buildings; keeps edges clean)
    bonly = bldg & ~canopy
    idx = ndimage.distance_transform_edt(remove, return_distances=False, return_indices=True)
    filled[bonly] = filled[idx[0][bonly], idx[1][bonly]]

    # paths and roads under canopy: paint them back with the photo's own (mapped) colours
    for m, nm in ((paths, 'path'), (roads, 'road')):
        ref = m & lit_ok & ~veg
        col = np.median(mapped[ref], 0)
        under = m & standing & ~bldg
        filled[under] = col
        print('%s colour %s, painted under canopy: %d px' % (nm, np.round(col), under.sum()))

    # clean up photo noise, keep edges (3x3 median per channel)
    out = np.stack([ndimage.median_filter(filled[..., c], size=3) for c in range(3)], -1)

    # texture: whole terrain rectangle, longest side <= MAX_TEX
    f = min(1.0, MAX_TEX / max(W, H))
    tw, th = int(round(W * f)), int(round(H * f))
    tex = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).resize((tw, th), Image.LANCZOS)
    tex.save(os.path.join(WORLD, 'ucla.ground.webp'), quality=90, method=6)
    json.dump(dict(file='ucla.ground.webp', x0=meta['x0'], z0=meta['z0'], w=W * res, h=H * res, px=[tw, th],
                   source='USGS NAIP %s (public domain), trees/cars/roofs removed with USGS 3DEP lidar, shadows relit '
                          '(sun az %d el %d at capture)' % (a.year, az, el)),
              open(os.path.join(WORLD, 'ucla.ground.json'), 'w'), indent=1)
    np.save(os.path.join(ORTHO, 'ground_%s.npy' % a.year), np.clip(out, 0, 255).astype(np.uint8))

    # lawn mask (1 m cells, same rectangle) for the grass-blade instances: low green ground we can
    # see, specks removed and small holes (sprinkler heads, shadows of signs) closed
    # visible low green ground, plus ground under canopy the lidar says is plants (lawns run under
    # the trees; leaving those out punched a hole round every tree), minus mapped paths under trees
    lawn_m = (ground & veg & (h < 0.6) & (ndvi > 0.08)) | (canopy & under_veg & ~paths & ~roads)
    lawn_m &= ~bldg
    lawn_m = ndimage.binary_opening(ndimage.binary_closing(lawn_m, iterations=3), iterations=1)
    l1 = lawn_m[:H // 2 * 2, :W // 2 * 2].reshape(H // 2, 2, W // 2, 2).mean(axis=(1, 3)) > 0.5
    # soft coverage (grey 0..255, ~1 m blur): the game thresholds it smoothly, so lawn edges follow
    # curves instead of 1 m steps, and grass height tapers towards the edge
    soft = ndimage.gaussian_filter(l1.astype(np.float32), 1.0)
    Image.fromarray(np.clip(soft * 255, 0, 255).astype(np.uint8), 'L').save(os.path.join(WORLD, 'ucla.lawn.webp'), lossless=True, method=6)
    gj = json.load(open(os.path.join(WORLD, 'ucla.ground.json')))
    gj['lawn'] = dict(file='ucla.lawn.webp', cell=2 * res, px=[W // 2, H // 2])
    json.dump(gj, open(os.path.join(WORLD, 'ucla.ground.json'), 'w'), indent=1)
    print('lawn mask: %.1f%% of the area (%d m2)' % (100 * l1.mean(), l1.sum() * (2 * res) ** 2))
    surface_classes(out, veg, remove, bldg, canopy, under_veg, paved_under, paths, roads, lawn_m, meta, res)


CLASSES = ['asphalt', 'paving', 'lawn', 'planting']   # planting = everything else unbuilt (beds, earth, groundcover)
SDF_CLIP = 4.0                                        # metres either side of an edge


def surface_classes(out, veg, remove, bldg, canopy, under_veg, paved_under, paths, roads, lawn_m, meta, res):
    """Crisp ground: a class per pixel, stored as signed distance fields (sharp edges at any zoom in
    the shader) plus a smooth colour field per class (no colour bleeding across an edge).

    ucla.groundsdf.webp: R asphalt, G paving, B lawn (signed distance, 0.5 = edge, +-SDF_CLIP m);
    planting is where none of them is inside. ucla.groundcol.webp: 2x2 atlas of the four classes'
    colour fields (2 m cells, each spread beyond its class so the shader can sample it anywhere)."""
    H, W = out.shape[:2]
    lum = out.mean(-1)
    hard = (~veg & ~remove) | (canopy & ~under_veg & paved_under) | ((paths | roads) & canopy)
    hard &= ~lawn_m
    # asphalt: dark hard surfaces, or mapped roads (two-class split of the hard surfaces' brightness)
    hv = lum[hard & ~remove]
    hist, edges = np.histogram(hv, 128)
    cdf = np.cumsum(hist); mids = (edges[:-1] + edges[1:]) / 2; cm = np.cumsum(hist * mids)
    wb = cdf / cdf[-1]; mb = cm / np.maximum(cdf, 1); mf = (cm[-1] - cm) / np.maximum(cdf[-1] - cdf, 1)
    t = mids[np.argmax(wb * (1 - wb) * (mb - mf) ** 2)]
    dark = ndimage.uniform_filter(lum, 5) < t
    asphalt = hard & (dark | (roads & ~paths))
    paving = hard & ~asphalt
    lawn = lawn_m & ~bldg
    lab = np.full((H, W), 3, np.uint8)
    lab[asphalt] = 0; lab[paving] = 1; lab[lawn] = 2
    # clean: majority over 5x5 (1 m speckle), then drop islands under 2 m2
    votes = np.stack([ndimage.uniform_filter((lab == k).astype(np.float32), 5) for k in range(4)])
    lab = votes.argmax(0).astype(np.uint8)
    for k in range(4):
        m = lab == k
        small = ndimage.binary_opening(m, iterations=1) ^ m
        lab[small] = 3 if k != 3 else lab[small]
    print('classes: ' + ', '.join('%s %.1f%%' % (n, 100 * (lab == k).mean()) for k, n in enumerate(CLASSES)))

    f = min(1.0, MAX_TEX / max(W, H)); tw, th = int(round(W * f)), int(round(H * f))
    sdf = []
    for k in range(3):
        m = lab == k
        d = (ndimage.distance_transform_edt(m) - ndimage.distance_transform_edt(~m)) * res
        sdf.append(np.clip(0.5 + d / (2 * SDF_CLIP), 0, 1))
    rgba = np.stack(sdf + [np.ones_like(sdf[0])], -1)
    img = Image.fromarray((rgba * 255).astype(np.uint8), 'RGBA').resize((tw, th), Image.BILINEAR)
    img.save(os.path.join(WORLD, 'ucla.groundsdf.webp'), lossless=True, method=6)

    np.save(os.path.join(ORTHO, 'ground_classes.npy'), lab)
    colour_fields(out, lab, remove)


def colour_fields(out, lab, remove):
    """Each class's colour, averaged per 2 m cell over that class's own pixels (ground under trees
    included: its colour was filled from the lidar classes), spread smoothly to cells without it,
    and the class median wherever nothing is near. 2x2 atlas: asphalt, paving / lawn, planting."""
    H, W = lab.shape
    B = 4                                                  # 4 px = 2 m cells
    ch, cw = H // B, W // B
    blk = lambda a: a[:ch * B, :cw * B].reshape(ch, B, cw, B, *a.shape[2:]).sum(axis=(1, 3))
    atlas = np.zeros((ch * 2, cw * 2, 3), np.float32)
    for k in range(4):
        m = (lab == k)
        cnt = blk(m.astype(np.float32))
        col = blk(np.where(m[..., None], out, 0).astype(np.float32)) / np.maximum(cnt, 1)[..., None]
        known = cnt >= 2
        fld = nconv_fill(np.where(known[..., None], col, 0).astype(np.float32), known)
        never = ~known & (nconv_fill(known[..., None].astype(np.float32), known)[..., 0] < 0.5)
        fld[never] = np.median(out[m & ~remove] if (m & ~remove).sum() > 100 else out[m], 0)
        fld = ndimage.gaussian_filter(fld, (0.6, 0.6, 0))
        atlas[(k // 2) * ch:(k // 2 + 1) * ch, (k % 2) * cw:(k % 2 + 1) * cw] = fld
    Image.fromarray(atlas.astype(np.uint8)).save(os.path.join(WORLD, 'ucla.groundcol.webp'), quality=90, method=6)
    gj = json.load(open(os.path.join(WORLD, 'ucla.ground.json')))
    gj['classes'] = dict(names=CLASSES, sdf='ucla.groundsdf.webp', sdfClip=SDF_CLIP, colours='ucla.groundcol.webp',
                         atlas='2x2: asphalt paving / lawn planting, each covering the whole rectangle')
    json.dump(gj, open(os.path.join(WORLD, 'ucla.ground.json'), 'w'), indent=1)
    print('wrote ucla.groundcol.webp %dx%d (%.1f MB)' % (cw * 2, ch * 2, os.path.getsize(os.path.join(WORLD, 'ucla.groundcol.webp')) / 1e6))


def classes_only():
    """Redo the colour fields from the saved class map + ground colours (no lidar/photo rerun)."""
    lab = np.load(os.path.join(ORTHO, 'ground_classes.npy'))
    out = np.load(os.path.join(ORTHO, 'ground_2024.npy')).astype(np.float32)
    colour_fields(out, lab, np.zeros(lab.shape, bool))


if __name__ == '__main__':
    import sys
    classes_only() if '--colour-fields' in sys.argv else main()
