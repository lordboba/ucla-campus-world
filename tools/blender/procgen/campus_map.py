"""The printed campus map (UCLA "Seeing UCLA", 1984) as a walk-network reference, in game coordinates.

    python procgen/campus_map.py            # -> data/procgen/ortho/map1984_walks.npy (+ preview png)

The map draws every walk as a white strip on green lawn, roads in orange, buildings in grey: a clean
statement of which walks are designed walks, where OSM also has informal desire lines and the aerial
loses walks under trees. It is not survey-accurate (about 2.2 m per pixel, buildings drawn in
oblique view), so it is used only as evidence that a walk exists, never for its geometry.

Fit: an affine from building control points (map label -> zone footprint centroid), then refined
by ECC (homography) between the map's line work (walks + roads) and the OSM walks + roads.
Output on the NAIP grid (data/procgen/ortho/naip_2024.json): 1 where the map shows a walk,
0 where it shows something else, 255 outside the map's campus.
The map image itself stays local (data/procgen/maps/, git-ignored).
"""

import json
import os

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
DATA = os.path.join(REPO, 'data', 'procgen')
ORTHO = os.path.join(DATA, 'ortho')
MAP = os.path.join(DATA, 'maps', 'ucla_1984.png')
WORLD = os.path.join(REPO, 'client', 'public', 'world')

# map pixel (label on the roof) -> building name in the zone (footprint centroid)
CONTROL = [
    ((577, 303), 'Royce Hall'), ((579, 366), 'Powell Library'), ((613, 313), 'Haines Hall'),
    ((386, 423), 'Edwin W. Pauley Pavilion'), ((318, 343), 'Drake Stadium'), ((483, 417), 'Ackerman Union'),
    ((710, 366), 'Murphy Hall'), ((607, 197), 'Charles E. Young Research Library'), ((693, 299), 'Dodd Hall'),
    ((608, 264), 'Campbell Hall'),
]
CAMPUS_BOX = (25, 70, 790, 790)   # the campus plan (legend, inset and title excluded)
GRID = 1.0                         # metres per pixel for the ECC fit


def zone_centroids():
    z = json.load(open(os.path.join(WORLD, 'ucla.json')))
    return z, {b['name']: b['centroid'] for b in z['buildings'] if b.get('name')}


def masks(img):
    a = img.astype(np.int16)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    white = (r > 228) & (g > 228) & (b > 222) & (np.abs(r - g) < 14) & (np.abs(g - b) < 22)
    orange = (r > 200) & (g > 120) & (g < 200) & (b < 110)
    green = (g > 150) & (r < 170) & (b < 120) & (g - r > 30)
    inside = np.zeros(white.shape, bool)
    x0, y0, x1, y1 = CAMPUS_BOX
    inside[y0:y1, x0:x1] = True
    # the campus: green or orange anywhere near (the white page outside is not campus)
    k = np.ones((25, 25), np.uint8)
    campus = cv2.morphologyEx(((green | orange) & inside).astype(np.uint8), cv2.MORPH_CLOSE, k) > 0
    campus = cv2.erode(campus.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    return white & campus, orange & campus, campus


def raster_lines(zone, bbox, res, kinds_paths=True):
    x0, z0, x1, z1 = bbox
    W, H = int((x1 - x0) / res), int((z1 - z0) / res)
    m = np.zeros((H, W), np.uint8)
    lines = (zone['paths'] if kinds_paths else []) + zone['roads']
    for l in lines:
        pts = np.array([[(p[0] - x0) / res, (p[1] - z0) / res] for p in l['points']], np.int32)
        if len(pts) >= 2:
            w = max(1, int(round(min(l.get('width', 2), 12) / res)))
            cv2.polylines(m, [pts], False, 255, w)
    return m


def main():
    img = np.asarray(Image.open(MAP).convert('RGB'))
    walks, roads, campus = masks(img)
    zone, cent = zone_centroids()
    src = np.float32([p for p, n in CONTROL])
    dst = np.float32([cent[n] for p, n in CONTROL])
    A, inl = cv2.estimateAffine2D(src, dst, method=cv2.LMEDS)
    res_m = np.hypot(*(np.c_[src, np.ones(len(src))] @ A.T - dst).T)
    print('affine from %d points: %.2f m/px, residuals median %.1f m, max %.1f m' % (
        len(src), np.sqrt(abs(np.linalg.det(A[:, :2]))), np.median(res_m), res_m.max()))

    # ECC refine on a 1 m grid over the map's campus
    ys, xs = np.nonzero(campus)
    corners = np.c_[xs, ys, np.ones(len(xs))] @ A.T
    bbox = (corners[:, 0].min() - 20, corners[:, 1].min() - 20, corners[:, 0].max() + 20, corners[:, 1].max() + 20)
    W, H = int((bbox[2] - bbox[0]) / GRID), int((bbox[3] - bbox[1]) / GRID)
    # map px -> grid px
    S = np.array([[1 / GRID, 0, -bbox[0] / GRID], [0, 1 / GRID, -bbox[1] / GRID], [0, 0, 1]])
    M0 = S @ np.vstack([A, [0, 0, 1]])
    lw = ((walks | roads) * 255).astype(np.uint8)
    warped = cv2.warpPerspective(lw, M0, (W, H), flags=cv2.INTER_LINEAR)
    ref = raster_lines(zone, bbox, GRID)
    blur = lambda m: cv2.GaussianBlur(m.astype(np.float32) / 255, (0, 0), 3)
    Wm = np.eye(3, dtype=np.float32)
    try:
        cc, Wm = cv2.findTransformECC(blur(ref), blur(warped), Wm, cv2.MOTION_HOMOGRAPHY,
                                      (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-6), None, 5)
        print('ECC refine: correlation %.3f' % cc)
    except cv2.error as e:  # keep the affine
        print('ECC failed, affine only:', e)
    # warped(x) = map(M0^-1 x); ECC finds Wm with ref(x) ~ warped(Wm x)  ->  map px = M0^-1 Wm x
    Mgrid = np.linalg.inv(np.linalg.inv(M0) @ Wm.astype(np.float64))   # map px -> grid px
    shift = np.abs(Mgrid @ [400, 400, 1] / (Mgrid @ [400, 400, 1])[2] - M0 @ [400, 400, 1]).max() * GRID
    print('refine moved the map by up to ~%.1f m at its centre' % shift)

    # onto the NAIP grid: 1 walk, 0 other, 255 outside
    meta = json.load(open(os.path.join(ORTHO, 'naip_2024.json')))
    r = meta['res']
    N = np.array([[1 / r, 0, -meta['x0'] / r], [0, 1 / r, -meta['z0'] / r], [0, 0, 1]])
    Mn = N @ np.linalg.inv(S) @ Mgrid                     # map px -> NAIP px
    w_ = cv2.warpPerspective(walks.astype(np.uint8) * 255, Mn, (meta['w'], meta['h']), flags=cv2.INTER_LINEAR)
    c_ = cv2.warpPerspective(campus.astype(np.uint8) * 255, Mn, (meta['w'], meta['h']), flags=cv2.INTER_NEAREST)
    out = np.where(c_ > 127, (w_ > 100).astype(np.uint8), 255).astype(np.uint8)
    np.save(os.path.join(ORTHO, 'map1984_walks.npy'), out)
    json.dump(dict(map=os.path.relpath(MAP, REPO), map_to_naip_px=Mn.tolist(), control=CONTROL),
              open(os.path.join(ORTHO, 'map1984_fit.json'), 'w'), indent=1)
    # preview: NAIP with the map's walks in magenta
    naip = np.load(os.path.join(ORTHO, 'naip_2024.npy'))[..., :3].copy()
    naip[out == 1] = (255, 0, 255)
    Image.fromarray(naip).resize((meta['w'] // 3, meta['h'] // 3)).save(os.path.join(ORTHO, 'map1984_preview.jpg'), quality=85)
    print('walks on the map: %.0f m2 inside its campus (%.0f m2)' % ((out == 1).sum() * r * r, (out != 255).sum() * r * r))


if __name__ == '__main__':
    main()
