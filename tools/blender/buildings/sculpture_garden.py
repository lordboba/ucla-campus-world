"""Franklin D. Murphy Sculpture Garden (1967; landscape by Ralph D. Cornell): lawns, curving concrete
paths, low walls, seating and sculptures on plinths, north campus between Bunche Hall and the Broad
Art Center.

The sculptures here are ORIGINAL abstract stand-ins of roughly the right size, material and
silhouette class: they are not reproductions of the artworks (which are copyrighted). Each one's
real title and artist are in WORKS below and in data/arch/sculpture_garden/refs/notes.json, for a
plaque in the game.

Authored in ABSOLUTE game heights (z = game y): the garden falls about 3 m across, so everything
stands on the lidar terrain. Place the model at y = 0. The game's own ground, lawn grass and lidar
trees cover the garden; this model adds the paths, walls, seating, plinths and sculptures (the
lawn surface is only drawn in review renders).
"""

import math
import random

from ucla_arch import *
from ucla_arch import geom
import sitekit as sk

sk.define_site_materials()
sk.smooth('lamp', 'bronze', 'plinth_round', 'bronze_green', 'bronze_light', 'steel_bright', 'marble', 'stone_round')
materials.define('bronze', texture=sk._noise_tex((0.20, 0.17, 0.14), 0.2, 20, 3, streak=0.25), tile=(1.5, 1.5), metal=0.55, rough=0.5)
materials.define('bronze_green', texture=sk._noise_tex((0.26, 0.29, 0.24), 0.2, 20, 5, streak=0.3), tile=(1.5, 1.5), metal=0.4, rough=0.55)
materials.define('steel_bright', color=(0.80, 0.80, 0.79), metal=1.0, rough=0.15)
materials.define('stone_round', texture='stone', tile=(2.0, 2.0), rough=0.82)
materials.define('plinth', texture=sk._noise_tex((0.66, 0.63, 0.58), 0.07, 30, 12), tile=(2.0, 2.0), rough=0.85)
materials.define('path', texture=sk._noise_tex((0.70, 0.68, 0.63), 0.04, 40, 13), tile=(3.0, 3.0), rough=0.9)

b = Building('sculpture_garden', name='Franklin D. Murphy Sculpture Garden')
B, G = b.B, b.G
T = sk.terrain_h

# OSM grass area way/443668571, Blender XY
AREA = [(329.7, 471.6), (329.7, 487.4), (384.2, 487.7), (384.3, 468.5), (437.5, 468.8), (437.7, 439.5),
        (419.8, 439.4), (420.0, 396.1), (288.4, 395.4), (288.0, 471.4)]


def inside(x, y, poly=AREA):
    c = False
    for i in range(len(poly)):
        (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % len(poly)]
        if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
            c = not c
    return c


def ribbon(pts, w, mat, dz=0.06, step=1.0, acc=None):
    """A path draped on the terrain: a strip of width w along a polyline (Blender XY)."""
    acc = acc or G
    P = []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        n = max(1, int(math.hypot(x1 - x0, y1 - y0) / step))
        P += [(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n) for k in range(n)]
    P.append(pts[-1])
    L, R = [], []
    for i, (x, y) in enumerate(P):
        a, c = P[max(i - 1, 0)], P[min(i + 1, len(P) - 1)]
        dx, dy = c[0] - a[0], c[1] - a[1]
        l = math.hypot(dx, dy) or 1
        nx, ny = -dy / l * w / 2, dx / l * w / 2
        L.append((x + nx, y + ny)); R.append((x - nx, y - ny))
    for i in range(len(P) - 1):
        q = [L[i], R[i], R[i + 1], L[i + 1]]
        acc.oface([(x, y, T(x, y) + dz) for x, y in q], mat, (0, 0, 1))
    return P


# --- paths (OSM footways through the garden, game z negated) --------------------------------------
PATHS = [
    [(297.7, 465.9), (297.5, 394.5)],
    [(373.3, 439), (358.9, 448.4), (354, 453), (350.1, 459.9), (347.1, 462.7), (342.2, 465.6), (336.5, 467.8), (329.7, 471.6)],
    [(354, 453), (353.1, 446.9), (350.8, 441.9), (346.2, 437.7), (338.1, 435.1), (331.6, 434.8), (324.3, 437), (297.7, 451.5)],
    [(359.5, 424.5), (346.2, 437.7)],
    [(324.3, 437), (327.2, 429.5), (327.2, 424.1), (324.3, 418.2), (320.6, 413.2)],
    [(329.2, 474.8), (347.4, 477), (348.2, 461.8)],
    [(310.6, 407), (322, 405.9), (327.4, 407.9)],
    [(384.8, 418.4), (381, 413), (371, 409.2), (367.5, 407)],
    [(297.5, 398), (301.4, 401.2), (320.6, 413.2), (344.3, 421.8), (359.5, 424.5), (372.1, 421.9), (384.8, 418.4), (400.9, 417.6)],
    [(359.5, 424.5), (371.3, 435.9), (373.3, 439), (376.3, 446.7), (381.9, 454.6), (382.6, 456.9)],
    [(400.9, 417.6), (409.3, 418.8), (413.9, 421.2), (417.3, 425.5), (419.7, 467.1)],
]
for pts in PATHS:
    ribbon(pts, 2.6, 'path')

# --- review-only lawn over the garden (the game draws its own ground and grass) -------------------
if not sk.exporting():
    sk.terrain_drape(G, 280, 445, 390, 495, 'lawn', dz=0.0, skip=lambda x, y: not inside(x, y))


# --- sculpture stand-ins ---------------------------------------------------------------------------
# Each is an original, simplified form of the work's silhouette class; never a copy of the artwork.

def plinth(x, y, sx, sy, h, rot=0.0):
    """Concrete plinth; returns the z of its top."""
    z = T(x, y)
    ca, sa = math.cos(rot), math.sin(rot)
    poly = [(x + u * ca - v * sa, y + u * sa + v * ca) for u, v in ((-sx / 2, -sy / 2), (sx / 2, -sy / 2), (sx / 2, sy / 2), (-sx / 2, sy / 2))]
    geom.prism(B, poly, z - 0.4, z + h, 'plinth')
    r = math.hypot(sx, sy) / 2
    b.solid(x - r * 0.8, x + r * 0.8, y - r * 0.8, y + r * 0.8, z + h + 1.0)
    return z + h


def blobs(balls, mat, x, y, z, heading=0.0, res=0.05, ratio=0.4, threshold=0.4):
    sk.organic(B, balls, mat, res=res, ratio=ratio, threshold=threshold, xform=sk.place(x, y, z, heading))


def E(co, size, r=1.0, rot=None, neg=False):
    d = dict(type='ELLIPSOID', co=co, r=r, size=size, neg=neg)
    if rot:
        d['rot'] = rot
    return d


def reclining(x, y, heading):
    """Low, two-part reclining mass (Moore class): two smooth lumps with a gap."""
    z = plinth(x, y, 3.2, 1.7, 0.35, math.radians(90 - heading))
    blobs([E((-0.7, 0, 0.35), (0.75, 0.5, 0.38)), E((-1.05, 0.05, 0.75), (0.35, 0.3, 0.45), rot=(0, -0.4, 0)),
           E((-0.45, 0, 0.45), (0.3, 0.25, 0.3), neg=True),
           E((0.75, 0, 0.3), (0.6, 0.45, 0.33)), E((1.0, -0.05, 0.6), (0.3, 0.3, 0.38), rot=(0, 0.5, 0))],
          'bronze_green', x, y, z, heading)


def column_on_drum(x, y):
    """Tall vertical bronze (Lipchitz class): a drum base, a shaft and a knotted, lobed crown."""
    z = plinth(x, y, 1.4, 1.4, 0.3)
    sk.lathe(B, x, y, [(0.55, z), (0.58, z + 0.6), (0.5, z + 1.6), (0.42, z + 2.2)], 'bronze', seg=20)
    blobs([E((0, 0, 2.45), (0.5, 0.45, 0.45)), E((0.35, 0.1, 2.9), (0.25, 0.22, 0.4)), E((-0.3, -0.1, 2.95), (0.25, 0.25, 0.4)),
           E((0.05, 0.3, 3.15), (0.22, 0.2, 0.35)), E((0.0, -0.25, 3.25), (0.2, 0.2, 0.3)), dict(co=(0, 0, 3.4), r=0.25)],
          'bronze', x, y, z, 0.0, res=0.04)


def walking_torso(x, y, heading):
    """Headless, armless striding figure: a torso mass on two long legs in a wide stride (Rodin class)."""
    z = plinth(x, y, 1.3, 0.8, 0.35, math.radians(90 - heading))
    chain = []
    for (p, q) in (((0.05, 0.12, 1.05), (0.5, 0.13, 0.08)), ((0.0, -0.12, 1.05), (-0.48, -0.13, 0.08))):
        for k in range(9):
            t = k / 8
            chain.append(dict(co=tuple(p[i] + (q[i] - p[i]) * t for i in range(3)), r=0.3 - 0.08 * t))
    blobs([E((0, 0, 1.45), (0.32, 0.38, 0.47), rot=(0, 0.12, 0)), E((0.02, 0, 1.05), (0.26, 0.32, 0.27)),
           E((0.6, 0.13, 0.06), (0.26, 0.12, 0.08)), E((-0.58, -0.13, 0.06), (0.26, 0.12, 0.08))] + chain,
          'bronze', x, y, z, heading, res=0.03, threshold=0.6)


def standing_figure(x, y, heading, h=2.2, mat='bronze', stride=0.0):
    """Abstracted standing figure: stacked smooth masses on a slab (Lachaise / Rodin class)."""
    z = plinth(x, y, 1.0, 1.0, 0.35)
    s = h / 2.2
    legs = [E((0.0, 0.14, 0.55), (0.22, 0.22, 0.7)), E((stride * 0.6, -0.14, 0.55), (0.22, 0.22, 0.7), rot=(0, -stride * 0.6, 0)),
            E((0.03, 0.15, 0.08), (0.2, 0.1, 0.08)), E((stride * 1.6, -0.15, 0.08), (0.2, 0.1, 0.08))]
    blobs([E((0, 0, 1.15), (0.33, 0.48, 0.38)), E((0, 0, 1.6), (0.28, 0.42, 0.33)), E((0, 0, 1.92), (0.12, 0.12, 0.15)),
           dict(co=(0.02, 0, 2.08), r=0.2), E((0, 0.42, 1.75), (0.14, 0.24, 0.2), rot=(0.6, 0, 0)),
           E((0, -0.42, 1.75), (0.14, 0.24, 0.2), rot=(-0.6, 0, 0))] + legs,
          mat, x, y, z, heading, res=0.03, threshold=0.4)


def hollow_form(x, y, h=1.4):
    """Open bronze shell cut away on one side so its pale painted interior shows (Hepworth class)."""
    z = plinth(x, y, 1.3, 1.3, 0.6)
    prof = [(0.2, z), (0.45, z + 0.2), (0.6, z + 0.6), (0.58, z + 1.0), (0.42, z + h)]
    sk.lathe(B, x, y, prof, 'bronze', seg=24, a0=0.9, a1=0.9 + 1.55 * math.pi)
    sk.lathe(B, x, y, [(r - 0.06, zz) for r, zz in prof][::-1], 'steel_white', seg=24, a0=0.9, a1=0.9 + 1.55 * math.pi)
    sk.disc(B, x, y, 0.2, z + 0.02, 'steel_white', seg=12)


def pierced_oval(x, y):
    """Smooth oval with a hole through it, on a stone block (Hepworth class)."""
    z = plinth(x, y, 0.6, 0.6, 1.2)
    blobs([E((0, 0, 0.5), (0.65, 0.4, 0.5)), E((0, 0, 0.5), (0.25, 0.8, 0.25), neg=True)], 'bronze', x, y, z - 0.22, 30.0, res=0.03)


def stacked_steel(x, y, heading):
    """Polished stainless boxes and cylinders balanced on a post (Cubi class)."""
    z = T(x, y)
    a = math.radians(90 - heading)
    f = sk.place(x, y, z, heading)
    def bx(u0, u1, v0, v1, w0, w1):
        pts = [f(u, v, w) for u in (u0, u1) for v in (v0, v1) for w in (w0, w1)]
        geom.prism(B, [(p[0], p[1]) for p in (pts[0], pts[4], pts[6], pts[2])], z + w0, z + w1, 'steel_bright')
    bx(-0.35, 0.35, -0.35, 0.35, -0.3, 0.25)
    bx(-0.2, 0.2, -0.2, 0.2, 0.25, 1.6)
    bx(-1.0, 0.9, -0.3, 0.3, 1.6, 2.15)
    bx(-0.9, -0.3, -0.25, 0.25, 2.15, 3.2)
    sk.lathe(B, *f(0.55, 0, 0)[:2], [(0.32, z + 2.15), (0.32, z + 2.75)], 'steel_bright', seg=20, close_top=True)
    b.solid(x - 1.0, x + 1.0, y - 1.0, y + 1.0, z + 3.2)


def plate_flower(x, y):
    """Painted-steel standing piece: a black stem and tilted coloured discs (Calder class)."""
    z = T(x, y)
    sk.tube(B, [(x, y, z), (x + 0.1, y, z + 1.2), (x - 0.15, y + 0.1, z + 2.0)], 0.06, 'steel_black')
    for (dx, dy, dz, r, m) in ((0.0, 0.0, 0.05, 0.55, 'steel_black'), (-0.15, 0.1, 2.05, 0.4, 'steel_red'),
                               (0.35, -0.1, 1.55, 0.28, 'steel_black'), (-0.4, 0.2, 1.75, 0.22, 'steel_red')):
        sk.lathe(B, x + dx, y + dy, [(r, z + dz), (r, z + dz + 0.04)], m, seg=18, close_top=True, close_bottom=True)
    b.solid(x - 0.5, x + 0.5, y - 0.5, y + 0.5, z + 2.3)


def branch_horse(x, y, heading):
    """Quadruped silhouette assembled from crooked branch-like bronze bars (Butterfield class)."""
    z = T(x, y) + 0.1
    sk.lathe(B, x, y, [(1.75, z - 0.3), (1.75, z)], 'plinth', seg=28, close_top=True)
    f = sk.place(x, y, z, heading)
    rng = random.Random(3)
    bars = [((-0.9, 0, 1.0), (0.8, 0, 1.15)), ((-0.9, 0.1, 1.05), (0.7, -0.1, 0.95)), ((0.8, 0, 1.15), (1.15, 0, 1.75)),
            ((1.15, 0, 1.75), (1.5, 0, 1.6)), ((0.7, 0.15, 1.0), (0.85, 0.2, 0.0)), ((0.6, -0.15, 1.0), (0.45, -0.2, 0.0)),
            ((-0.75, 0.15, 1.0), (-0.85, 0.2, 0.0)), ((-0.8, -0.15, 1.0), (-0.6, -0.2, 0.0)), ((-0.9, 0, 1.0), (-1.15, 0, 0.6))]
    for p, q in bars:
        m = tuple((p[i] + q[i]) / 2 + (rng.uniform(-0.08, 0.08) if i < 2 else 0) for i in range(3))
        sk.tube(B, [f(*p), f(*m), f(*q)], 0.07, 'bronze', seg=6)
    b.solid(x - 1.2, x + 1.2, y - 1.2, y + 1.2, z + 1.8)


def relief_wall(x0, y0, x1, y1):
    """Long concrete wall carrying four tall bronze relief panels (Matisse 'Backs' class)."""
    fr = Frame((x0, y0), (x1, y1))
    z = min(T(x0, y0), T(x1, y1))
    fbox(B, fr, 0, fr.L, z - 0.4, z + 2.6, 0.0, -0.35, 'plinth')
    for k in range(4):
        u = fr.L * (k + 0.5) / 4
        fbox(B, fr, u - 0.55, u + 0.55, z + 0.5, z + 2.4, 0.12, 0.0, 'bronze')
        sk.organic(B, [dict(co=fr.P(u, z + 1.7, 0.1), r=0.35), dict(co=fr.P(u, z + 1.2, 0.1), r=0.4),
                       dict(co=fr.P(u, z + 2.15, 0.1), r=0.22)], 'bronze', res=0.05, ratio=0.5)
    xs, ys = sorted((x0, x1)), sorted((y0, y1))
    b.solid(xs[0] - 0.2, xs[1] + 0.2, ys[0] - 0.2, ys[1] + 0.2, z + 2.6)


def abstract_figure(x, y):
    """Lumpy upright bronze figure with a round head and stub arms, on a tall pedestal (Miro class)."""
    z = plinth(x, y, 0.6, 0.6, 1.2)
    sk.lathe(B, x, y, [(0.22, z), (0.42, z + 0.25), (0.45, z + 0.6), (0.3, z + 0.9), (0.38, z + 1.15), (0.33, z + 1.4),
                       (0.18, z + 1.55), (0.33, z + 1.7), (0.36, z + 1.9), (0.22, z + 2.08), (0.0, z + 2.12)], 'bronze', seg=18)
    sk.tube(B, [(x, y - 0.2, z + 1.2), (x + 0.05, y - 0.55, z + 1.32), (x + 0.1, y - 0.62, z + 1.55)], 0.08, 'bronze', seg=8)
    sk.tube(B, [(x, y + 0.2, z + 1.25), (x - 0.05, y + 0.6, z + 1.2)], 0.08, 'bronze', seg=8)


def curved_plates(x, y, heading):
    """Two tall curved weathering-steel plates leaning toward each other (Serra class)."""
    z = T(x, y)
    a0 = math.radians(90 - heading)
    for k, (cx, cy, r, a, b_) in enumerate(((0, 2.2, 4.0, -0.55, 0.55), (0, -2.2, 4.0, math.pi - 0.55, math.pi + 0.55))):
        cxw = x + cx * math.cos(a0) - cy * math.sin(a0)
        cyw = y + cx * math.sin(a0) + cy * math.cos(a0)
        sk.lathe(B, cxw, cyw, [(r - 0.05, z - 0.2), (r - 0.05, z + 3.6)], 'steel_rust', seg=12, a0=a0 + a, a1=a0 + b_)
        sk.lathe(B, cxw, cyw, [(r + 0.05, z + 3.6), (r + 0.05, z - 0.2)], 'steel_rust', seg=12, a0=a0 + a, a1=a0 + b_)
    b.solid(x - 2.2, x + 2.2, y - 2.2, y + 2.2, z + 3.6)


def twin_columns(x, y):
    """Two slender bronze columns (Graham 'Dance Columns' class)."""
    for dx in (-0.6, 0.6):
        z = plinth(x + dx, y, 0.5, 0.5, 0.2)
        sk.lathe(B, x + dx, y, [(0.2, z), (0.17, z + 1.0), (0.2, z + 1.6), (0.16, z + 2.4), (0.2, z + 2.5)], 'bronze_light', seg=16,
                 close_top=True)


# real title / artist for the game's plaques; positions are approximate unless noted (see notes.json)
WORKS = [
    ('Two Piece Reclining Figure No. 3', 'Henry Moore', (304.4, 464.0), lambda x, y: reclining(x, y, 60)),   # Wikidata coordinates
    ('Song of the Vowels', 'Jacques Lipchitz', (372.0, 406.5), column_on_drum),
    ('Standing Woman', 'Gaston Lachaise', (348.0, 402.5), lambda x, y: standing_figure(x, y, 180)),
    ('Elegy III', 'Barbara Hepworth', (318.0, 425.0), hollow_form),
    ('Oval Form (Trezion)', 'Barbara Hepworth', (362.0, 441.0), pierced_oval),
    ('Cubi XX', 'David Smith', (396.0, 442.0), lambda x, y: stacked_steel(x, y, 200)),
    ('Button Flower', 'Alexander Calder', (409.0, 432.0), plate_flower),
    ('Pensive', 'Deborah Butterfield', (316.0, 456.0), lambda x, y: branch_horse(x, y, 100)),
    ('The Walking Man', 'Auguste Rodin', (338.0, 449.0), lambda x, y: walking_torso(x, y, 120)),
    ('Mère Ubu', 'Joan Miró', (366.0, 470.0), abstract_figure),
    ('T.E.U.C.L.A.', 'Richard Serra', (322.0, 487.0), lambda x, y: curved_plates(x, y, 90)),
    ('Dance Columns I and II', 'Robert Graham', (392.0, 462.0), twin_columns),
]
for title, artist, (x, y), fn in WORKS:
    fn(x, y)
relief_wall(314.0, 404.0, 302.0, 404.0)   # 'Bas-Relief I-IV' (The Backs), Henri Matisse


# --- site pieces ------------------------------------------------------------------------------------
materials.define('wood', texture='door', tile=(0.6, 0.6), rough=0.7)


def bench(x, y, heading):
    """Wooden slatted bench on two dark metal frames, facing `heading`."""
    z = T(x, y)
    f = sk.place(x, y, z, heading)
    for k in range(4):   # seat slats (across = local y, length along local x... bench runs along local y)
        u0 = -0.25 + k * 0.13
        q = [f(u0, -0.9, 0.44), f(u0 + 0.1, -0.9, 0.44), f(u0 + 0.1, 0.9, 0.44), f(u0, 0.9, 0.44)]
        geom.prism(B, [(p[0], p[1]) for p in q], z + 0.41, z + 0.45, 'wood')
    for k in range(2):   # back slats
        u = -0.3; v0 = 0.6 + k * 0.17
        q = [f(u - 0.04, -0.9, 0), f(u, -0.9, 0), f(u, 0.9, 0), f(u - 0.04, 0.9, 0)]
        geom.prism(B, [(p[0], p[1]) for p in q], z + v0, z + v0 + 0.11, 'wood')
    for v in (-0.75, 0.75):
        q = [f(-0.32, v - 0.03, 0), f(0.25, v - 0.03, 0), f(0.25, v + 0.03, 0), f(-0.32, v + 0.03, 0)]
        geom.prism(B, [(p[0], p[1]) for p in q], z - 0.1, z + 0.41, 'metal')
    c = f(0, 0, 0)
    b.solid(c[0] - 0.8, c[0] + 0.8, c[1] - 0.8, c[1] + 0.8, z + 0.85)


def hedge_line(pts, w=1.2, h=1.1):
    """A clipped hedge along a polyline, standing on the terrain."""
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        L = math.hypot(x1 - x0, y1 - y0)
        n = max(1, int(L / 4))
        for k in range(n):
            a = (x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n)
            c = (x0 + (x1 - x0) * (k + 1) / n, y0 + (y1 - y0) * (k + 1) / n)
            fr = Frame(a, c)
            z = min(T(*a), T(*c))
            fbox(G, fr, 0, fr.L, z - 0.3, z + h, w / 2, -w / 2, 'hedge')
            xs, ys = sorted((a[0], c[0])), sorted((a[1], c[1]))
            b.solid(xs[0] - w / 2, xs[1] + w / 2, ys[0] - w / 2, ys[1] + w / 2, z + h)


def seat_wall(x0, x1, y, h=0.5, t=0.5):
    """Low brick-faced wall with a concrete cap along y (north plaza edge)."""
    n = max(1, int((x1 - x0) / 3))
    for k in range(n):
        a, c = x0 + (x1 - x0) * k / n, x0 + (x1 - x0) * (k + 1) / n
        z = min(T(a, y), T(c, y))
        geom.box(G, a, c, y - t / 2, y + t / 2, z - 0.4, z + h - 0.08, 'brick')
        geom.box(G, a, c, y - t / 2 - 0.04, y + t / 2 + 0.04, z + h - 0.08, z + h, 'plinth', bottom=True)
    b.solid(x0, x1, y - t / 2, y + t / 2, max(T(x0, y), T(x1, y)) + h)


def post_lamp(x, y):
    z = T(x, y)
    geom.prism(G, ngon(x, y, 0.14, 8), z - 0.2, z + 0.4, 'metal')
    sk.lathe(G, x, y, [(0.14, z + 0.4), (0.06, z + 0.6), (0.05, z + 3.4)], 'metal', seg=8)
    sk.lathe(G, x, y, [(0.0, z + 3.4), (0.08, z + 3.43), (0.13, z + 3.52), (0.14, z + 3.62), (0.12, z + 3.72), (0.07, z + 3.79), (0.0, z + 3.81)], 'lamp', seg=16)
    b.solid(x - 0.15, x + 0.15, y - 0.15, y + 0.15, z + 3.4)


# brick-banded concrete plaza along Bunche Hall (the garden's south edge), edged by low seat walls with gaps for the paths
PLAZA = [(326.0, 396.5), (400.0, 396.5), (400.0, 409.0), (326.0, 409.0)]
for yy in (396.5, 399.0, 401.5, 404.0, 406.5):
    pass
for k in range(int((400 - 326) / 1.5)):
    xa, xb = 326 + 1.5 * k, 327.5 + 1.5 * k
    for j in range(8):
        ya, yb = 396.5 + j * 12.5 / 8, 396.5 + (j + 1) * 12.5 / 8
        G.oface([(x, y, T(x, y) + 0.08) for x, y in ((xa, ya), (xb, ya), (xb, yb), (xa, yb))], 'paving', (0, 0, 1))
seat_wall(326.0, 352.0, 409.3)
seat_wall(356.5, 380.0, 409.3)
seat_wall(384.0, 400.0, 409.3)
for x in (334.0, 342.0, 358.0, 366.0, 386.0, 394.0):
    bench(x, 398.2, 180)

# benches along the paths (facing the lawns)
for (x, y, hd) in ((300.0, 420.0, 90), (300.0, 440.0, 90), (334.0, 432.0, 0), (343.0, 440.0, 45), (352.0, 458.0, 270),
                   (370.0, 430.0, 315), (378.0, 448.0, 300), (390.0, 420.0, 0), (418.0, 440.0, 270), (418.0, 455.0, 270),
                   (340.0, 470.0, 340), (312.0, 446.0, 200)):
    bench(x, y, hd)

# hedges: along Public Affairs (east), the Coral Tree Walk edge (south) and the west walk
hedge_line([(437.0, 441.0), (437.0, 468.0)])
hedge_line([(386.0, 487.0), (436.0, 487.0)], w=1.0, h=0.9)
hedge_line([(289.5, 404.0), (289.5, 470.0)], w=1.0, h=0.9)

# entrance wall with the bronze bust bracket (the lettering is not reproduced), NW corner
fr = Frame((290.0, 397.5), (296.5, 397.5))
z0 = T(293.0, 397.5)
fbox(G, fr, 0, fr.L, z0 - 0.4, z0 + 2.3, 0.0, -0.4, 'brick')
fbox(G, fr, 0, fr.L, z0 + 2.3, z0 + 2.38, 0.03, -0.43, 'brick')
fbox(B, fr, 4.0, 4.7, z0 + 1.0, z0 + 1.06, 0.3, 0.0, 'dark')
sk.organic(B, [dict(co=fr.P(4.35, z0 + 1.55, 0.18), r=0.22), dict(type='ELLIPSOID', co=fr.P(4.35, z0 + 1.2, 0.15), r=1.0, size=(0.25, 0.15, 0.18))],
           'bronze', res=0.03, ratio=0.5)
fbox(B, fr, 0.4, 3.4, z0 + 1.2, z0 + 1.45, 0.015, 0.0, 'bronze_light')   # name plate (blank)
b.solid(290.0, 296.5, 397.1, 397.9, z0 + 2.4)

for (x, y) in ((299.5, 410), (299.5, 430), (299.5, 450), (322, 414.5), (346, 423.5), (372, 423.0), (397, 419.5),
               (330, 436), (356, 449), (376, 442), (420, 430), (421, 458), (346, 468)):
    post_lamp(x, y)

for (x, y) in ((338.0, 401.0), (362.0, 401.0), (390.0, 401.0)):   # slim lamps on the plaza
    post_lamp(x, y)

# Serra pad, Coral Tree Walk paving and the small pool by it (OSM water way/184708008)
ribbon([(305.0, 487.0), (339.0, 487.0)], 7.0, 'paving')
ribbon([(325.0, 493.0), (439.0, 493.5)], 6.0, 'path', dz=0.07)
PX0, PX1, PY0, PY1 = 400.5, 422.5, 482.2, 487.8
zp = min(T(PX0, PY0), T(PX1, PY1), T(PX0, PY1), T(PX1, PY0))
for (a0, a1, c0, c1) in ((PX0, PX1, PY0, PY0 + 0.35), (PX0, PX1, PY1 - 0.35, PY1), (PX0, PX0 + 0.35, PY0, PY1), (PX1 - 0.35, PX1, PY0, PY1)):
    geom.box(G, a0, a1, c0, c1, zp - 0.4, zp + 0.42, 'brick')
    geom.box(G, a0 - 0.03, a1 + 0.03, c0 - 0.03, c1 + 0.03, zp + 0.42, zp + 0.5, 'plinth', bottom=True)
geom.box(G, PX0 + 0.35, PX1 - 0.35, PY0 + 0.35, PY1 - 0.35, zp - 0.4, zp + 0.25, 'concrete')
G.oface([(PX0 + 0.35, PY0 + 0.35, zp + 0.3), (PX1 - 0.35, PY0 + 0.35, zp + 0.3), (PX1 - 0.35, PY1 - 0.35, zp + 0.3), (PX0 + 0.35, PY1 - 0.35, zp + 0.3)], 'water', (0, 0, 1))
b.solid(PX0, PX1, PY0, PY1, zp + 0.5)


# --- more works along the paths: unnamed generic stand-ins (the garden holds 70+ pieces) -----------
def crouched_lump(x, y):
    z = T(x, y) + 0.08
    sk.lathe(B, x, y, [(0.9, z - 0.3), (0.9, z)], 'plinth', seg=20, close_top=True)
    blobs([E((0, 0, 0.45), (0.6, 0.45, 0.45)), E((0.35, 0, 0.8), (0.3, 0.3, 0.3))], 'bronze', x, y, z, 45.0, res=0.04)
    b.solid(x - 0.9, x + 0.9, y - 0.9, y + 0.9, z + 1.1)


def small_upright(x, y):
    z = plinth(x, y, 0.5, 0.5, 1.0)
    blobs([E((0, 0, 0.45), (0.18, 0.2, 0.5)), E((0, 0, 1.0), (0.14, 0.14, 0.16))], 'bronze', x, y, z - 0.2, 0.0, res=0.03)


def slab_domes(x, y):
    z = T(x, y)
    geom.prism(B, rect_pts(x - 1.5, x + 1.5, y - 1.0, y + 1.0), z - 0.3, z + 0.18, 'granite_grey')
    for dx, dy, r in ((-0.8, -0.3, 0.35), (0.3, 0.4, 0.28), (0.9, -0.4, 0.22)):
        sk.lathe(B, x + dx, y + dy, [(r, z + 0.18), (r * 0.85, z + 0.18 + r * 0.5), (r * 0.45, z + 0.18 + r * 0.85), (0.0, z + 0.18 + r)], 'steel_black', seg=14)
    b.solid(x - 1.5, x + 1.5, y - 1.0, y + 1.0, z + 0.6)


def black_plate(x, y):
    z = T(x, y)
    for k, (dx, a) in enumerate(((0.0, 0.3), (0.5, 1.4))):
        c, s_ = math.cos(a), math.sin(a)
        geom.prism(B, [(x + dx + u * c - v * s_, y + u * s_ + v * c) for u, v in ((-0.6, -0.03), (0.6, -0.03), (0.6, 0.03), (-0.6, 0.03))],
                   z - 0.1, z + 1.6 + 0.4 * k, 'steel_black')
    b.solid(x - 0.8, x + 1.2, y - 0.8, y + 0.8, z + 2.0)


EXTRA = [crouched_lump, small_upright, slab_domes, black_plate]
for k, (x, y) in enumerate(((343.0, 431.0), (356.0, 441.0), (349.0, 461.0), (360.0, 452.0), (330.0, 441.0), (306.0, 433.0),
                            (306.0, 448.0), (318.0, 470.0), (310.0, 416.0), (336.0, 419.0), (368.0, 418.0), (382.0, 430.0),
                            (386.0, 462.0), (404.0, 452.0), (378.0, 474.0), (412.0, 468.0))):
    EXTRA[k % 4](x, y)
