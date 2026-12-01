"""Where each floor material goes: client/public/world/ucla.floors.json + ucla.floors.webp.

    PROCGEN_DATA=<.../data/procgen> python tools/floors/placement.py [--debug OUT_DIR]

A 1 m class raster on the ground image's grid (ucla.ground.json) with two channels:
  R  material index (legend in ucla.floors.json; 0 = not a hard surface: buildings, lawn, planting,
     water, sports surfaces)
  G  pattern angle theta, 0..179 degrees as round(theta / 180 * 256) % 256 (see README: uv rotation)

How a cell is classified (inputs from tools/floors/features.py):
  1. hard surface:   visible ground (lidar canopy/structure height < 2 m) with NAIP NDVI < 0.12 and a
                     lidar ground intensity typical of paving, or any cell inside an OSM road / path /
                     parking / plaza buffer that is not clearly vegetated; under canopy, cells with
                     paving-like lidar intensity next to visible paving. Buildings, water, pitches,
                     tracks and sand are never paved here.
  2. material:       OSM roads -> asphalt_road; OSM parking -> asphalt_parking; otherwise NAIP colour:
                     red-orange -> brick, dark neutral with low intensity -> asphalt_parking, light
                     tan -> decomposed_granite, else concrete (concrete_plaza where the paved area is
                     wider than ~10 m or OSM says plaza, concrete_walk elsewhere). Cells under canopy
                     take the class of the nearest visible paved cell (or concrete_walk).
  3. named places:   tools/floors/places.json (from data/floors/RESEARCH.md) remaps classes inside a
                     polygon (e.g. brick -> brick_herringbone, concrete -> concrete_paver).
  4. angle:          on walks/roads up to 5 m wide, the direction of the nearest OSM path/road segment
                     (within 6 m); on plazas and wider paving, the nearest building edge (the grid).
"""

import argparse
import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import features as F  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
WORLD = os.path.join(REPO, 'client', 'public', 'world')
TEX = os.path.join(REPO, 'client', 'public', 'textures', 'floors')

LEGEND = ['none', 'concrete_walk', 'concrete_sidewalk', 'concrete_plaza', 'concrete_banded', 'concrete_banded_small',
          'concrete_paver', 'exposed_aggregate', 'stone_ashlar', 'brick_running', 'brick_historic', 'brick_herringbone',
          'paver_maroon', 'decomposed_granite', 'asphalt_road', 'asphalt_parking']
IDX = {k: i for i, k in enumerate(LEGEND)}
COLORS = {  # debug colours
    'none': (0, 0, 0), 'concrete_walk': (215, 195, 150), 'concrete_sidewalk': (185, 185, 185),
    'concrete_plaza': (235, 235, 245), 'concrete_banded': (255, 150, 60), 'concrete_banded_small': (255, 200, 90),
    'concrete_paver': (90, 160, 230), 'exposed_aggregate': (150, 120, 80), 'stone_ashlar': (160, 140, 200),
    'brick_running': (210, 50, 40), 'brick_historic': (140, 30, 30), 'brick_herringbone': (190, 60, 120),
    'paver_maroon': (120, 30, 80), 'decomposed_granite': (240, 220, 110), 'asphalt_road': (50, 50, 55),
    'asphalt_parking': (100, 80, 140)}
# colour classes and their default materials (places.json remaps them by place)
BASE = {'red': 'brick_running', 'buff': 'concrete_walk', 'grey': 'concrete_sidewalk', 'dg': 'decomposed_granite'}


def heading_theta(a, b):
    """theta (deg, 0..180) that lays the texture's v axis along segment a->b (see README)."""
    phi = math.degrees(math.atan2(-(b[1] - a[1]), b[0] - a[0]))
    return (phi - 90.0) % 180.0


def draw_lines(G, lines):
    """Rasterise polylines [(points, width m, value)] as round-capped buffers; returns an int32 image."""
    c = G['cell']
    im = Image.new('I', (G['W'], G['H']), 0)
    dr = ImageDraw.Draw(im)
    for pts, w, v in lines:
        P = [((x - G['x0']) / c, (z - G['z0']) / c) for x, z in pts]
        wpx = max(1, int(round(w / c)))
        dr.line(P, fill=int(v), width=wpx)
        if wpx > 2:
            r = wpx / 2
            for x, y in P:
                dr.ellipse([x - r, y - r, x + r, y + r], fill=int(v))
    return np.asarray(im)


def angle_field(G, z, width):
    """Per-cell theta (deg): along the nearest OSM path/road segment (within 6 m) on walks and roads up to
    5 m wide; on plazas and wider paving, the nearest building edge (the campus grid), so a plaza keeps one
    orientation instead of turning with every path that crosses it."""
    segs = []
    for coll in ('paths', 'roads'):
        for p in z[coll]:
            pts = p['points']
            for a, b in zip(pts[:-1], pts[1:]):
                if math.hypot(b[0] - a[0], b[1] - a[1]) > 0.5:
                    segs.append(([a, b], G['cell'], int(heading_theta(a, b) * 10) + 1))
    L = draw_lines(G, segs)
    edges = []
    for b in z['buildings']:
        r = b['footprint']
        for a, c in zip(r, r[1:] + r[:1]):
            if math.hypot(c[0] - a[0], c[1] - a[1]) > 4:
                edges.append(([a, c], G['cell'], int(heading_theta(a, c) * 10) + 1))
    B = draw_lines(G, edges)
    dL, iL = ndimage.distance_transform_edt(L == 0, return_indices=True)
    thL = L[iL[0], iL[1]]; del iL
    dB, iB = ndimage.distance_transform_edt(B == 0, return_indices=True)
    thB = B[iB[0], iB[1]]; del iB
    th = np.where((dL * G['cell'] <= 6) & (width <= 2.5), thL, thB).astype(np.float32)
    return (th - 1) / 10.0


def classify(f, G, z, places):
    """Material index per cell (see module docstring) and a per-place report."""
    c = G['cell']
    m = lambda metres: max(1, int(round(metres / c)))          # metres -> cells
    rgb, ndvi, chm = f['rgb'], f['ndvi'], f['chm']
    inten = np.nan_to_num(f['inten'], nan=-1)
    S = rgb.sum(-1) + 1
    rg = (rgb[..., 0] - rgb[..., 1]) / S; gb = (rgb[..., 1] - rgb[..., 2]) / S
    lum = rgb.mean(-1)
    H, W = ndvi.shape

    # --- OSM layers
    road_core = draw_lines(G, [(r['points'], r['width'] * 0.8, 1) for r in z['roads']]) > 0
    road_zone = draw_lines(G, [(r['points'], r['width'] + 4, 1) for r in z['roads']]) > 0
    street = draw_lines(G, [(r['points'], r['width'] + 14, 1) for r in z['roads']
                            if r['kind'] not in ('service', 'living_street')]) > 0
    path = draw_lines(G, [(p['points'], max(p['width'], 1.5), 1) for p in z['paths']]) > 0
    unpaved_path = draw_lines(G, [(p['points'], max(p['width'], 1.5), 1) for p in z['paths']
                                  if p['kind'] in ('path', 'track')]) > 0
    area = {k: F.raster_polys(G, [(a['ring'], 1) for a in z['areas'] if a['kind'] == k]) > 0
            for k in ('parking', 'plaza', 'pitch', 'track', 'water', 'sand', 'grass')}
    named = F.raster_polys(G, [(r, 1) for pl in places for r in pl['rings']]) > 0
    never = f['bldg'] | area['water'] | area['pitch'] | area['track'] | area['sand']

    # --- hard surface
    vis = chm < 2.0
    sunlit = vis & (lum > 95)
    veg = ndvi > 0.12
    osm_hard = road_core | path | area['parking'] | area['plaza']
    # paving: low NDVI, and paving-like lidar intensity (< 50.5k) or bright in the photo (dry lawn is
    # darker, lum ~113, and returns brighter, ~54k; concrete ~160 / 45-49k, asphalt ~123 / 35k)
    int_pave = (inten > 0) & (inten < 50500)
    paved = vis & ~veg & (lum > 40) & (int_pave | (lum > 135))
    paved |= osm_hard & ~(vis & ((ndvi > 0.25) | ((ndvi > 0.08) & ~int_pave & (lum < 125))))
    near = ndimage.binary_dilation(paved, iterations=m(3))
    paved |= (~vis) & (inten > 0) & (inten < 47000) & near     # under canopy: paving-like lidar intensity
    paved &= ~never
    # OSM lawns and fields (Intramural Field, golf course) take paving only along OSM ways or inside a
    # named place (the Court of Sciences is mapped as grass but is mostly paved)
    paved &= ~area['grass'] | osm_hard | named
    paved = ndimage.binary_opening(paved, iterations=1) | (osm_hard & paved)
    lab, n = ndimage.label(paved)
    sizes = ndimage.sum(paved, lab, np.arange(1, n + 1))
    paved &= np.concatenate([[False], sizes * c * c >= 4.0])[lab]   # drop specks < 4 m2

    # --- colour classes on sunlit cells (NAIP hue: rg = (R-G)/sum, gb = (G-B)/sum)
    K = {'red': 1, 'buff': 2, 'grey': 3, 'asphalt': 4, 'dg': 5}
    base = np.zeros((H, W), np.uint8)
    known = paved & sunlit
    asph = (lum < 140) & (inten > 0) & (inten < 40000) & (np.abs(rg) < 0.02) & (gb < 0.03)
    red = (rg > 0.028) & (rg - gb > 0.003)
    buff = ~red & (rg + gb > 0.04) & (gb > 0.02)
    dg = unpaved_path & (rg > 0.02) & (gb > 0.05) & (lum > 140)
    base[known] = K['grey']
    base[known & buff] = K['buff']
    base[known & red] = K['red']
    base[known & dg] = K['dg']
    base[known & asph & ~red] = K['asphalt']
    base = majority(base, known)
    # shaded / under-canopy paving: nearest classified cell within 6 m, else by context
    unk = paved & (base == 0)
    d, (ii, jj) = ndimage.distance_transform_edt(base == 0, return_indices=True)
    fill = base[ii, jj]; del ii, jj
    ctx = np.where(street, K['grey'], K['buff']).astype(np.uint8)
    base[unk] = np.where(d[unk] * c <= 6, fill[unk], ctx[unk])
    base[~paved] = 0
    base[paved & road_core] = K['asphalt']

    # --- materials
    cls = np.zeros((H, W), np.uint8)
    for k, mat in BASE.items():
        cls[base == K[k]] = IDX[mat]
    width = ndimage.distance_transform_edt(paved) * c
    wide = ndimage.binary_dilation(width > 5, iterations=m(5)) & paved
    cls[(base == K['grey']) & ~street & (wide | area['plaza'])] = IDX['concrete_plaza']
    asp = base == K['asphalt']
    cls[asp] = IDX['asphalt_parking']
    cls[asp & road_zone] = IDX['asphalt_road']
    cls[asp & area['parking']] = IDX['asphalt_parking']

    report = []
    for pl in places:
        pm = F.raster_polys(G, [(r, 1) for r in pl['rings']]) > 0
        got = {}
        for src, dst in pl['remap'].items():
            sel = pm & ((base == K[src]) if src != 'any' else np.isin(base, [K['red'], K['buff'], K['grey'], K['dg']]))
            got[src] = round(float(sel.sum() * c * c))
            cls[sel] = IDX[dst]
        report.append(dict(name=pl['name'], m2=got, source=pl['source'], confidence=pl['confidence']))
    return cls, report, width


def majority(cls, known):
    out = cls.copy()
    vals = [v for v in np.unique(cls[known]) if v]
    if not vals:
        return out
    counts = np.stack([ndimage.uniform_filter((cls == v).astype(np.float32), 3) for v in vals])
    best = np.array(vals)[counts.argmax(0)]
    out[known] = best[known]
    return out


def load_places(z):
    spec = json.load(open(os.path.join(HERE, 'places.json')))
    byname = {}
    for a in z['areas']:
        if a.get('name'):
            byname.setdefault(a['name'], []).append(a['ring'])
    out = []
    for pl in spec['places']:
        rings = [r for nm in pl.get('osm', []) for r in byname.get(nm, [])]
        if 'box' in pl:
            x0, z0, x1, z1 = pl['box']
            rings.append([[x0, z0], [x1, z0], [x1, z1], [x0, z1]])
        out.append(dict(name=pl['name'], rings=rings, remap=pl['remap'], source=pl.get('source', ''),
                        confidence=pl.get('confidence', ''), box=pl.get('box'), osm=pl.get('osm', [])))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', default=os.path.join(os.environ.get('TMPDIR', '/tmp'), 'floors_features05.npz'))
    ap.add_argument('--debug')
    a = ap.parse_args()
    G = F.grid()
    f = F.build(a.cache)
    z = json.load(open(os.path.join(WORLD, 'ucla.json')))
    places = load_places(z)
    cls, report, width = classify(f, G, z, places)
    theta = angle_field(G, z, width)
    gch = (np.round(theta / 180.0 * 256) % 256).astype(np.uint8)
    gch[cls == 0] = 0
    img = np.stack([cls, gch, np.zeros_like(cls)], -1)
    Image.fromarray(img).save(os.path.join(WORLD, 'ucla.floors.webp'), lossless=True, quality=100, method=6)
    area_m2 = {LEGEND[i]: round(float((cls == i).sum() * G['cell'] ** 2)) for i in range(1, len(LEGEND))}
    out = dict(
        file='ucla.floors.webp', x0=G['x0'], z0=G['z0'], w=G['W'] * G['cell'], h=G['H'] * G['cell'],
        cell=G['cell'], px=[G['W'], G['H']],
        layout='row 0 at z0, x fastest (same rectangle as ucla.ground.json, 0.5 m cells, on the NAIP grid)',
        channels=dict(R='material index into `legend` (0 = not a hard surface: building, lawn, planting, water, '
                        'sports surface)',
                      G='pattern angle theta = G / 256 * 180 degrees (0 where R = 0). Texture coordinates: '
                        'u = (x cos(theta) - z sin(theta)) / tile, v = (-x sin(theta) - z cos(theta)) / tile, '
                        'which lays the texture\'s v axis along the nearest walk or road (or building edge)',
                      B='unused (0)'),
        legend=LEGEND,
        materials='../textures/floors/manifest.json',
        areaM2=area_m2,
        places=[dict(name=r['name'], box=p['box'], osm=p['osm'], remapped_m2=r['m2'], source=r['source'],
                     confidence=r['confidence']) for r, p in zip(report, places)],
        method='tools/floors/README.md (placement)',
        generator='tools/floors/placement.py',
        sources=['USGS NAIP 2024 (public domain)', 'USGS 3DEP lidar CA_LosAngeles_B23 2023 (public domain)',
                 '(c) OpenStreetMap contributors (ODbL)', 'data/floors/RESEARCH.md'],
    )
    json.dump(out, open(os.path.join(WORLD, 'ucla.floors.json'), 'w'), indent=1)
    print(json.dumps(area_m2))
    for r in report:
        print(r['name'], r['m2'])
    if a.debug:
        debug(a.debug, f, cls, G)


def debug(out, f, cls, G):
    os.makedirs(out, exist_ok=True)
    col = np.zeros(cls.shape + (3,), np.uint8)
    for k, c in COLORS.items():
        col[cls == IDX[k]] = c
    Image.fromarray(col).save(os.path.join(out, 'classes.png'))
    rgb = np.clip(f['rgb'], 0, 255).astype(np.uint8)
    blend = np.where((cls > 0)[..., None], (rgb * 0.35 + col * 0.65).astype(np.uint8), (rgb * 0.6).astype(np.uint8))
    Image.fromarray(blend).save(os.path.join(out, 'overlay.png'))
    for name, (x0, z0, x1, z1) in CROPS.items():
        c = G['cell']
        c0, r0 = int((x0 - G['x0']) / c), int((z0 - G['z0']) / c); c1, r1 = int((x1 - G['x0']) / c), int((z1 - G['z0']) / c)
        a = np.concatenate([rgb[r0:r1, c0:c1], blend[r0:r1, c0:c1]], 1)
        Image.fromarray(a).save(os.path.join(out, f'crop_{name}.png'))


CROPS = dict(royce=(40, -270, 340, -40), bruin_plaza=(-200, -60, 60, 60), bruin_walk=(-500, -40, -180, 60),
             court_of_sciences=(100, 150, 300, 420), hill=(-700, -280, -460, 120), sculpture=(280, -520, 470, -380),
             south=(100, 400, 450, 650), street=(-300, 200, 0, 400))


if __name__ == '__main__':
    main()
