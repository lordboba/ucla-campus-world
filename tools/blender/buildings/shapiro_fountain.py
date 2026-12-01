"""Shapiro Fountain (Class of 1989 gift, 'The Graduate'; named for Ralph and Shirley Shapiro): the
D-shaped basin with a single tall jet at the top of Janss Steps, on the Royce Hall / Powell Library
quad. Research: data/arch/shapiro_fountain/refs/notes.json.

Authored in ABSOLUTE game heights (z = game y), like janss_steps: place the model at y = 0. The quad
falls about 0.4 m eastward across the basin in the lidar, so the basin is level and its brick base
shows more on the east side (as in the photos, where the stone coping sits on brick).

Coordinates: Blender XY (X east, Y north) = game (x, -z). The basin's straight west edge runs along
X = 131.0 from Y 127.8 to 136.9 (game z -127.8..-136.9); the semicircle bulges east.
"""

import math

from ucla_arch import *
from ucla_arch import geom
import sitekit as sk

sk.define_site_materials()
sk.smooth('coping', 'waterfall', 'foam')
sk.translucent('water', 0.45)
sk.translucent('waterfall', 0.5)
sk.translucent('foam', 0.3)
materials.define('water', texture=sk._noise_tex((0.33, 0.44, 0.51), 0.03, 12, 23), tile=(2.5, 2.5), rough=0.05)
materials.define('waterline', color=(0.23, 0.21, 0.15), rough=0.6)
materials.define('paver_royce', texture=sk._brickset([(0.63, 0.37, 0.28), (0.58, 0.33, 0.25), (0.66, 0.40, 0.30)], seed=96), tile=(2.0, 2.0), rough=0.9, nstrength=1.2)
materials.define('foam', texture=sk._waterfall(seed=93, light=True), tile=(0.6, 2.0), rough=0.3)
materials.define('waterfall', texture=sk._waterfall(seed=97, light=True), tile=(0.5, 1.2), rough=0.3, emit=((0.9, 0.93, 0.95), 0.05))
materials.define('coping', texture=sk._noise_tex((0.86, 0.80, 0.74), 0.06, 30, 21), tile=(2.0, 2.0), rough=0.7)
materials.define('pool_blue', texture=sk._noise_tex((0.44, 0.62, 0.71), 0.05, 20, 22), tile=(2.0, 2.0), rough=0.4)
# the four original buildings' brick ("from the same quarry")
materials.define('brick_royce', texture=sk._brickset([(0.65, 0.38, 0.29), (0.60, 0.34, 0.26), (0.68, 0.41, 0.31), (0.56, 0.31, 0.24)],
                                                    course=0.075, blen=0.23, nbx=9, tile=2.07, seed=95), tile=(2.07, 2.07), rough=0.88, nstrength=1.4)

XS = 131.0                   # straight west edge of the basin (Blender X)
YC = 132.35                  # centre of the straight edge (Blender Y)
R = 4.6                      # radius of the semicircle (inside of the coping)
COP = 0.5                    # coping width
PL = 17.78                   # level of the paved apron round the basin (the lidar ground falls ~0.4 m east)
B0 = 17.75                   # basin floor
TOP = B0 + 0.45              # coping top: sitting height
WATER = B0 + 0.32
JET = 7.0                    # height of the single vertical jet

b = Building('shapiro_fountain', name='Shapiro Fountain')
B, G = b.B, b.G
T = sk.terrain_h


def low(x0, x1, y0, y1):
    return min(T(x, y) for x in (x0, x1) for y in (y0, y1)) - 0.3


A0, A1 = -math.pi / 2, math.pi / 2     # the semicircle faces east
# --- basin: floor, water, curved wall (brick base, rounded stone coping) ----------------------------
D = [(XS + R * math.cos(A0 + (A1 - A0) * k / 32), YC + R * math.sin(A0 + (A1 - A0) * k / 32)) for k in range(33)]
for z, m in ((B0, 'pool_blue'), (WATER, 'water')):
    B.oface([(x, y, z) for x, y in D], m, (0, 0, 1))
zb = low(XS, XS + R + COP, YC - R - COP, YC + R + COP)
sk.lathe(B, XS, YC, [(R + COP - 0.02, zb), (R + COP - 0.02, TOP - 0.25)], 'brick_royce', seg=32, a0=A0, a1=A1)
sk.lathe(B, XS, YC, [(R + COP - 0.02, TOP - 0.25), (R + COP, TOP - 0.18), (R + COP - 0.04, TOP - 0.04), (R + COP * 0.5, TOP),
                     (R + 0.06, TOP - 0.04), (R, TOP - 0.12), (R, WATER + 0.02), (R, WATER - 0.1), (R, B0)],
         'coping', seg=32, a0=A0, a1=A1, mats=['coping'] * 6 + ['waterline', 'coping'])
for k in range(1, 12):   # joints between the coping slabs (about every 1.3 m)
    t = A0 + (A1 - A0) * k / 12
    p, q = (XS + (R + 0.02) * math.cos(t), YC + (R + 0.02) * math.sin(t)), (XS + (R + COP + 0.01) * math.cos(t), YC + (R + COP + 0.01) * math.sin(t))
    geom.beam(B, (p[0], p[1], TOP + 0.002), (q[0], q[1], TOP - 0.17), 0.012, 0.012, 'waterline')

# --- straight west side: cast-stone ledge (the edge slabs), raised blocks at the basin's ends --------
LY0, LY1 = 121.2, 143.7
LX0, LX1 = XS - 0.85, XS
geom.box(B, LX0, LX1, LY0, LY1, low(LX0, LX1, LY0, LY1), TOP - 0.12, 'brick_royce')
geom.box(B, LX0 - 0.05, LX1 + 0.05, LY0 - 0.05, LY1 + 0.05, TOP - 0.12, TOP, 'coping', bottom=True)
geom.box(B, XS - 0.02, XS + 0.02, YC - R, YC + R, B0, TOP - 0.12, 'coping')       # inner face toward the water
b.solid(LX0, LX1, LY0, LY1, TOP)
for y in (YC - R - 0.45, YC + R + 0.45):
    geom.box(B, LX0 - 0.1, LX1 + 0.9, y - 0.5, y + 0.5, low(LX0, LX1 + 0.9, y - 0.5, y + 0.5), TOP + 0.02, 'brick_royce')
    geom.box(B, LX0 - 0.15, LX1 + 0.95, y - 0.55, y + 0.55, TOP + 0.02, TOP + 0.27, 'coping', bottom=True)
    b.solid(LX0 - 0.15, LX1 + 0.95, y - 0.55, y + 0.55, TOP + 0.27)

# colliders along the curved wall (axis-aligned pieces); inside, the floor is walkable (graduates wade in)
for k in range(8):
    a, c = A0 + (A1 - A0) * k / 8, A0 + (A1 - A0) * (k + 1) / 8
    pts = [(XS + rr * math.cos(t), YC + rr * math.sin(t)) for rr in (R, R + COP) for t in (a, c)]
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    b.solid(min(xs), max(xs), min(ys), max(ys), TOP)
b.ramp(XS, XS + R * 0.7, YC - R * 0.7, YC + R * 0.7, 'x', XS, B0, XS + 1, B0)

# --- the jet: nozzle, a tapering column, the crown falling back as spray, splash on the water ----------
JX, JY = XS + 1.9, YC
sk.lathe(B, JX, JY, [(0.12, B0), (0.1, WATER + 0.06), (0.06, WATER + 0.1)], 'bronze_light', seg=10)
for k, (dx, dy, sc) in enumerate(((0.0, 0.0, 1.0), (0.05, -0.04, 0.8), (-0.04, 0.05, 1.15))):   # aerated column: 3 offset shells
    top = B0 + JET * (1.0 - 0.06 * k)
    sk.lathe(B, JX + dx, JY + dy, [(0.15 * sc, WATER + 0.1), (0.22 * sc, B0 + JET * 0.45), (0.35 * sc, top - 1.5),
                                   (0.55 * sc, top - 0.7), (0.45 * sc, top - 0.15), (0.0, top)], 'waterfall', seg=12)
sk.lathe(B, JX, JY, [(0.35, B0 + JET * 0.9), (0.5, B0 + JET * 0.65), (0.62, B0 + JET * 0.3), (0.7, WATER + 0.05)][::-1],
         'foam', seg=16)
sk.annulus(B, JX, JY, 0.15, 0.8, WATER + 0.02, 'foam', seg=20)

# --- quad paving around it: buff concrete squares with brick bands; level near the fountain (the lidar
#     ground falls ~0.4 m east), following the ground where it is higher, with a brick edge where raised
AX0, AX1, AY0, AY1, STEP = 124.0, 139.0, 119.0, 146.0, 0.5
nx, ny = int((AX1 - AX0) / STEP), int((AY1 - AY0) / STEP)
def PZ(x, y):
    """Level round the basin, then easing back down to the ground (8% grade) beyond a 1.5 m band."""
    d = max(math.hypot(max(x - XS, 0.0), y - YC) - (R + COP + 1.5), 0.0) if x > LX0 else max(LX0 - x - 1.5, 0.0)
    return max(T(x, y) + 0.03, PL - 0.08 * d)
in_basin = lambda x, y: x > LX0 and math.hypot(max(x - XS, 0), y - YC) < R + COP - 0.05 and abs(y - YC) < R + COP
for i_ in range(nx):
    for j_ in range(ny):
        x0, y0 = AX0 + i_ * STEP, AY0 + j_ * STEP
        x1, y1 = x0 + STEP, y0 + STEP
        if in_basin((x0 + x1) / 2, (y0 + y1) / 2):
            continue
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        near = (cx > LX0 - 1.2 and math.hypot(max(cx - XS, 0), cy - YC) < R + COP + 1.3) or (LX0 - 1.2 < cx < LX0 and LY0 - 1.2 < cy < LY1 + 1.2)
        G.oface([(x, y, PZ(x, y)) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))], 'paver_royce' if near else 'paving', (0, 0, 1))
for (xa, ya, xb, yb, n) in ((AX0, AY0, AX1, AY0, (0, -1)), (AX1, AY0, AX1, AY1, (1, 0)), (AX1, AY1, AX0, AY1, (0, 1)), (AX0, AY1, AX0, AY0, (-1, 0))):
    L = math.hypot(xb - xa, yb - ya); k = int(L / STEP)
    for t in range(k):
        p = (xa + (xb - xa) * t / k, ya + (yb - ya) * t / k); q = (xa + (xb - xa) * (t + 1) / k, ya + (yb - ya) * (t + 1) / k)
        if PZ(*p) - T(*p) > 0.05 or PZ(*q) - T(*q) > 0.05:
            G.oface([(p[0], p[1], T(*p) - 0.2), (q[0], q[1], T(*q) - 0.2), (q[0], q[1], PZ(*q)), (p[0], p[1], PZ(*p))], 'brick_royce', (n[0], n[1], 0))

# --- review-only lawn beyond the paving -------------------------------------------------------------
if not sk.exporting():
    sk.terrain_drape(G, 100.0, 165.0, 105.0, 160.0, 'lawn', dz=0.0,
                     skip=lambda x, y: AX0 < x < AX1 and AY0 < y < AY1)
