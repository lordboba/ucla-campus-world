"""Shared helpers for the bike-facility prop kit (buildings/bike_*.py).

Every prop is authored at the origin, ground at z = 0, its footprint centred on the origin and its
ACCESS SIDE facing +Y (Blender north = game -z). Rows of racks run along X. The game places a prop
at a position with a compass heading (degrees clockwise from north) that +Y is turned to; in three.js
that is `object.rotation.y = -heading * PI / 180` (see data/arch/bike/inventory.md).

Props are instanced scenery, not landmarks: after `arch build ... --export` the GLB is moved to
client/public/models/props/bike/ and the landmark manifest is deleted (_bike_export.sh does both).

  setup()                   site materials + the bike kit's own plain-colour materials (bk_*)
  torus(acc, ...)           a ring of round section about a horizontal axis (tyres, wheels)
  bar(acc, p, q, r, mat)    a straight round bar (tube() with 6 sides, no caps by default)
  bicycle(acc, ...)         a simple parked bicycle (diamond frame, two wheels) along Y
  scooter(acc, ...)         a stand-up e-scooter along Y
  rot(x, y, deg), put(...)  local placement helpers
"""

import math

from ucla_arch import geom, materials
import sitekit as sk

GALV = 'bk_galv'


def setup():
    """Define the site materials and the kit's plain-colour ones. Plain colours keep the GLBs small
    (no textures besides the AO map)."""
    sk.define_site_materials()
    d = materials.define
    d('bk_galv', color=(0.74, 0.75, 0.74), metal=0.45, rough=0.45)       # hot-dip galvanised steel
    d('bk_galv_dark', color=(0.42, 0.43, 0.43), metal=0.7, rough=0.5)    # weathered galvanised plates / bolts
    d('bk_black', color=(0.05, 0.05, 0.05), metal=0.2, rough=0.55)       # powder-coated black
    d('bk_rubber', color=(0.035, 0.035, 0.035), rough=0.85)              # tyres, grips
    d('bk_saddle', color=(0.07, 0.065, 0.06), rough=0.6)
    d('bk_chrome', color=(0.78, 0.78, 0.77), metal=1.0, rough=0.25)      # rims, bars, cranks
    d('bk_spokes', color=(0.55, 0.55, 0.55), metal=0.6, rough=0.4)       # spoke blur disc (translucent)
    d('bk_red', color=(0.62, 0.08, 0.06), metal=0.35, rough=0.38)
    d('bk_blue', color=(0.10, 0.27, 0.58), metal=0.35, rough=0.38)
    d('bk_teal', color=(0.10, 0.45, 0.42), metal=0.35, rough=0.38)
    d('bk_green', color=(0.18, 0.42, 0.20), metal=0.3, rough=0.45)
    d('bk_white', color=(0.86, 0.86, 0.84), metal=0.1, rough=0.45)
    d('bk_grey', color=(0.30, 0.31, 0.32), metal=0.3, rough=0.5)
    d('bk_tan', color=(0.70, 0.64, 0.52), metal=0.2, rough=0.55)          # locker body (powder coat)
    d('bk_paint_white', color=(0.90, 0.90, 0.88), rough=0.7)             # road paint
    d('bk_paint_green', color=(0.22, 0.55, 0.30), rough=0.75)
    d('bk_panel', color=(0.12, 0.14, 0.16), rough=0.3)                   # kiosk screen / map panel
    d('bk_roof', color=(0.55, 0.57, 0.58), metal=0.6, rough=0.4)         # standing-seam metal roof
    d('bk_concrete', color=(0.66, 0.64, 0.60), rough=0.9)
    sk.translucent('bk_spokes', 0.28)
    sk.smooth('bk_rubber', 'bk_chrome', 'bk_galv')


# ---------------------------------------------------------------------------------------- placement


def rot(x, y, deg):
    """Rotate a local XY offset by `deg` clockwise (compass sense) about the origin."""
    a = math.radians(deg)
    return (x * math.cos(a) + y * math.sin(a), -x * math.sin(a) + y * math.cos(a))


class Put:
    """An Acc wrapper that moves everything written through it: local +Y turned to compass
    `heading`, then offset by (ox, oy, oz). Lets the bicycle()/scooter() builders be reused at a
    dock or corral."""

    def __init__(self, acc, ox=0.0, oy=0.0, oz=0.0, heading=0.0, lean=0.0):
        self.acc, self.o, self.h, self.lean = acc, (ox, oy, oz), heading, math.radians(lean)

    def _t(self, p):
        x, y, z = p
        if self.lean:  # roll about the local Y axis (a bike or scooter leaning on its stand)
            c, s = math.cos(self.lean), math.sin(self.lean)
            x, z = x * c + z * s, -x * s + z * c
        x, y = rot(x, y, self.h)
        return (x + self.o[0], y + self.o[1], z + self.o[2])

    def oface(self, pts, mat, want, ao=1.0, uv=None):
        w = self._t(tuple(want)); o = self._t((0.0, 0.0, 0.0))
        self.acc.oface([self._t(tuple(p)) for p in pts], mat, (w[0] - o[0], w[1] - o[1], w[2] - o[2]), ao)

    def face(self, pts, mat, ao=1.0, uv=None):
        self.acc.face([self._t(tuple(p)) for p in pts], mat, ao)


# ---------------------------------------------------------------------------------------- primitives


def bar(acc, p, q, r, mat, seg=6, caps=False):
    sk.tube(acc, [p, q], r, mat, seg=seg, caps=caps)


def poly(acc, pts, r, mat, seg=6, caps=True):
    sk.tube(acc, pts, r, mat, seg=seg, caps=caps)


def torus(acc, c, R, r, mat, n=20, m=5, axis='x'):
    """A ring of radius R and round section r in the plane normal to `axis` ('x': the YZ plane)."""
    cx, cy, cz = c
    def P(i, j):
        a = 2 * math.pi * i / n; b = 2 * math.pi * j / m
        rr = R + r * math.cos(b)
        u, v, w = rr * math.cos(a), rr * math.sin(a), r * math.sin(b)
        if axis == 'x':
            return (cx + w, cy + u, cz + v)
        return (cx + u, cy + w, cz + v)
    for i in range(n):
        for j in range(m):
            q = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)]
            a = 2 * math.pi * (i + 0.5) / n
            if axis == 'x':
                ctr = (cx, cy + R * math.cos(a), cz + R * math.sin(a))
            else:
                ctr = (cx + R * math.cos(a), cy, cz + R * math.sin(a))
            mid = [sum(p[k] for p in q) / 4 for k in range(3)]
            acc.oface(q, mat, (mid[0] - ctr[0], mid[1] - ctr[1], mid[2] - ctr[2]))


def disc_x(acc, c, r, mat, seg=14, both=True):
    """A flat disc in the YZ plane (wheel spoke blur), facing +X and (both=True) -X."""
    cx, cy, cz = c
    pts = [(cx, cy + r * math.cos(2 * math.pi * k / seg), cz + r * math.sin(2 * math.pi * k / seg)) for k in range(seg)]
    acc.oface(pts, mat, (1, 0, 0))
    if both:
        acc.oface([(x - 0.002, y, z) for x, y, z in pts], mat, (-1, 0, 0))


def box(acc, x0, x1, y0, y1, z0, z1, mat, bottom=False, top=True):
    geom.box(acc, x0, x1, y0, y1, z0, z1, mat, bottom=bottom, top=top)


def slab(acc, pts, z0, z1, mat, bottom=False):
    """A vertical prism over a CCW XY polygon."""
    geom.prism(acc, pts, z0, z1, mat, top=True, bottom=bottom)


# ---------------------------------------------------------------------------------------- bicycle

WHEELBASE = 1.04   # a typical commuter / hybrid bike (700c wheels)
WHEEL_R = 0.345     # outer tyre radius (700x32c is ~0.34 m)


def wheel(acc, cy, lod=1):
    """A wheel at (0, cy, WHEEL_R): tyre (black torus), rim (thin chrome ring at full lod), a
    translucent spoke disc, a hub and three spoke bars at full lod."""
    z = WHEEL_R
    tr = 0.016
    if lod >= 1:
        torus(acc, (0, cy, z), WHEEL_R - tr, tr, 'bk_rubber', n=18, m=5)
        disc_x(acc, (0, cy, z), WHEEL_R - 2 * tr, 'bk_spokes', seg=14)
        for k in range(3):
            a = math.pi * k / 3
            dy, dz = (WHEEL_R - 2 * tr) * math.cos(a), (WHEEL_R - 2 * tr) * math.sin(a)
            bar(acc, (0, cy - dy, z - dz), (0, cy + dy, z + dz), 0.004, 'bk_chrome', seg=3)
    else:
        torus(acc, (0, cy, z), WHEEL_R - tr, tr, 'bk_rubber', n=12, m=3)
        disc_x(acc, (0, cy, z), WHEEL_R - 2 * tr, 'bk_spokes', seg=8)
        return
    bar(acc, (-0.05, cy, z), (0.05, cy, z), 0.022, 'bk_chrome', seg=6, caps=True)


def bicycle(acc, frame='bk_red', lod=1, basket=False, fenders=False, step_through=False):
    """A parked bicycle along Y (front wheel at +Y), both wheels on z = 0, centred on the origin.
    ~1.75 m long, handlebar ~0.6 m wide, saddle ~0.95 m. lod=0 is a lighter version for bikes that
    are part of a bigger prop (bike-share docks)."""
    s = 6 if lod >= 1 else 4
    ry, fy = -WHEELBASE / 2, WHEELBASE / 2
    z = WHEEL_R
    RA = (0, ry, z); FA = (0, fy, z)
    BB = (0, -0.07, 0.275)
    ST = (0, -0.21, 0.80)        # seat-tube top (seat cluster)
    HT = (0, 0.37, 0.79)         # head-tube top
    HB = (0, 0.41, 0.63)         # head-tube bottom (fork crown)
    r = 0.021
    wheel(acc, ry, lod); wheel(acc, fy, lod)
    # main triangle
    if step_through:
        poly(acc, [HB, (0, 0.18, 0.40), BB], 0.022, frame, seg=s, caps=False)
    else:
        bar(acc, ST, HT, r, frame, seg=s)
        bar(acc, HB, BB, 0.025, frame, seg=s)
    bar(acc, BB, (0, ST[1] + 0.01, ST[2] + 0.03), r, frame, seg=s)
    bar(acc, HB, (0, HT[1] - 0.005, HT[2] + 0.03), 0.022, frame, seg=s)   # head tube
    # rear triangle: chain- and seat-stays as single centre tubes (reads the same at game distance)
    bar(acc, BB, RA, 0.014, frame, seg=s)
    bar(acc, ST, RA, 0.013, frame, seg=s)
    # fork: two blades to the hub ends
    for x in ((-0.045, 0.045) if lod >= 1 else (0.0,)):
        bar(acc, (x * 0.6, HB[1], HB[2]), (x, fy, z), 0.012 if lod >= 1 else 0.016, frame, seg=4)
    # seatpost + saddle
    SP = (0, -0.255, 0.93)
    bar(acc, ST, SP, 0.013, 'bk_chrome', seg=s)
    sad = [(-0.075, -0.33), (0.075, -0.33), (0.07, -0.22), (0.02, -0.10), (-0.02, -0.10), (-0.07, -0.22)]
    slab(acc, [(x, y + 0.03) for x, y in sad], SP[2], SP[2] + 0.055, 'bk_saddle', bottom=True)
    # stem + flat handlebar with grips
    SM = (0, 0.36, 0.97)
    bar(acc, HT, SM, 0.014, 'bk_chrome', seg=s)
    bar(acc, (-0.22, SM[1] - 0.02, SM[2]), (0.22, SM[1] - 0.02, SM[2]), 0.012, 'bk_chrome', seg=s, caps=False)
    for sg in (-1, 1):
        bar(acc, (sg * 0.22, SM[1] - 0.02, SM[2]), (sg * 0.31, SM[1] - 0.035, SM[2]), 0.017, 'bk_rubber', seg=s, caps=lod >= 1)
    # drivetrain: chainring disc on the right (+X), cranks and pedals
    disc_x(acc, (0.055, BB[1], BB[2]), 0.10, 'bk_chrome', seg=10 if lod >= 1 else 7, both=lod >= 1)
    if lod >= 1:
        bar(acc, (0.06, BB[1], BB[2]), (0.08, BB[1] + 0.10, BB[2] + 0.13), 0.010, 'bk_chrome', seg=4)
        bar(acc, (-0.06, BB[1], BB[2]), (-0.08, BB[1] - 0.10, BB[2] - 0.13), 0.010, 'bk_chrome', seg=4)
        box(acc, 0.085, 0.18, BB[1] + 0.075, BB[1] + 0.125, BB[2] + 0.115, BB[2] + 0.14, 'bk_black', bottom=True)
        box(acc, -0.18, -0.085, BB[1] - 0.125, BB[1] - 0.075, BB[2] - 0.145, BB[2] - 0.12, 'bk_black', bottom=True)
    if fenders:
        # short arcs over each wheel, as a 3-segment bent bar
        for cy, a0, a1 in ((ry, 0.35, 1.9), (fy, 1.2, 2.6)):
            pts = [(0, cy + (WHEEL_R + 0.03) * math.cos(a0 + (a1 - a0) * k / 4), z + (WHEEL_R + 0.03) * math.sin(a0 + (a1 - a0) * k / 4)) for k in range(5)]
            poly(acc, pts, 0.025, frame if frame != 'bk_black' else 'bk_grey', seg=4 if lod >= 1 else 3, caps=False)
    if basket:
        # front basket on the head tube: an open box of four sides
        y0, y1, z0, z1 = 0.47, 0.75, 0.86, 1.08
        for (a, b) in (((-0.17, y0), (0.17, y0)), ((0.17, y0), (0.17, y1)), ((0.17, y1), (-0.17, y1)), ((-0.17, y1), (-0.17, y0))):
            mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            acc.oface([(a[0], a[1], z0), (b[0], b[1], z0), (b[0], b[1], z1), (a[0], a[1], z1)], 'bk_black', (mx, my - 0.61, 0))
            acc.oface([(b[0], b[1], z0), (a[0], a[1], z0), (a[0], a[1], z1), (b[0], b[1], z1)], 'bk_black', (-mx, -(my - 0.61), 0))
        acc.oface([(-0.17, y0, z0), (0.17, y0, z0), (0.17, y1, z0), (-0.17, y1, z0)], 'bk_black', (0, 0, 1))


# ---------------------------------------------------------------------------------------- e-scooter


def scooter(acc, body='bk_grey', accent='bk_teal'):
    """A stand-up e-scooter along Y (front +Y), 1.1 m long, bars at 1.15 m, on its wheels (lean it
    with Put(lean=...) to stand it on the kickstand). Generic: no branding."""
    wr = 0.125
    for cy in (-0.47, 0.47):
        torus(acc, (0, cy, wr), wr - 0.03, 0.03, 'bk_rubber', n=12, m=4)
        disc_x(acc, (0, cy, wr), wr - 0.05, 'bk_black', seg=8)
    # deck
    box(acc, -0.085, 0.085, -0.40, 0.36, 0.085, 0.14, body, bottom=True)
    box(acc, -0.07, 0.07, -0.36, 0.30, 0.14, 0.145, 'bk_rubber')               # grip tape
    # rear mudguard
    poly(acc, [(0, -0.38, 0.14), (0, -0.50, 0.26), (0, -0.60, 0.20)], 0.03, body, seg=4)
    # front fork + stem (raked) + bars
    poly(acc, [(0, 0.47, wr), (0, 0.42, 0.33), (0, 0.33, 1.10)], 0.025, body, seg=6, caps=True)
    bar(acc, (0, 0.36, 0.14), (0, 0.40, 0.33), 0.03, body, seg=4)              # neck from the deck
    bar(acc, (-0.24, 0.33, 1.11), (0.24, 0.33, 1.11), 0.013, 'bk_black', seg=5, caps=True)
    for sg in (-1, 1):
        bar(acc, (sg * 0.20, 0.33, 1.11), (sg * 0.27, 0.33, 1.11), 0.018, 'bk_rubber', seg=5, caps=True)
    box(acc, -0.05, 0.05, 0.28, 0.36, 1.06, 1.12, accent, bottom=True)          # display / light pod
    box(acc, -0.05, 0.05, 0.36, 0.40, 0.58, 0.68, accent, bottom=True)          # headlight band on the stem
