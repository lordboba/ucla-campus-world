"""The Inverted Fountain (between Franz/Pritzker Hall and Knudsen Hall): a circular bed of river
stones over which water flows inward from the rim and drops into an off-centre well.

Authored with z = 0 at the surrounding paving. Everything the player sees from above ground (rim,
gutter, stone bed, water sheet, the well's lip) is above z = 0; the well shaft goes 1.2 m below it,
so it only shows where the game's ground is cut out inside the well. Research:
data/arch/inverted_fountain/refs/notes.json.
"""

import math
import random

from ucla_arch import *
import sitekit as sk

sk.define_site_materials()
sk.smooth('stones', 'brick_buff', 'concrete', 'waterfall')
sk.translucent('water', 0.42)
materials.define('cobbles', texture=sk._pebbles(seed=35, size=512, tile=2.0, n=150, rmin=0.09, rvar=0.08, tones=[
    (0.72, 0.45, 0.24), (0.62, 0.36, 0.20), (0.78, 0.56, 0.33), (0.55, 0.40, 0.28), (0.68, 0.50, 0.36),
    (0.80, 0.66, 0.48), (0.50, 0.30, 0.18), (0.70, 0.60, 0.50)]), tile=(1.5, 1.5), rough=0.4, nstrength=1.4)

CX, CY = 297.0, -102.15     # centre of the OSM water area way/521857915 (Blender XY)
R_OUT = 7.95                # outside of the brick rim
R_IN = 7.5                  # inside of the brick rim
R_GUT = 7.12                # inner edge of the concrete gutter the water wells up in
RIM_H = 0.46                # brick coping top above the paving
GUT_Z = 0.30                # gutter floor
BED_EDGE = 0.22             # stone bed at the foot of the gutter lip
WELL = (CX + 2.0, CY + 1.5) # off-centre well, 2.5 m from the centre (its compass side is not verified)
WELL_R = 1.83               # 12 ft across (UCLA Magazine 2010)
WELL_LIP = 0.08             # bed height at the well's edge
WELL_DEPTH = -1.52           # 5 ft deep
SEG = 72

b = Building('inverted_fountain', name='Inverted Fountain')
B = b.B


def bed_point(a, t):
    """Bed surface: from the gutter lip (t=0) to the well edge (t=1) along the ray at angle a about
    the well centre (the bed falls toward the off-centre well from every side)."""
    ca, sa = math.cos(a), math.sin(a)
    dx, dy = WELL[0] - CX, WELL[1] - CY
    bq = dx * ca + dy * sa
    cq = dx * dx + dy * dy - R_GUT * R_GUT
    s = -bq + math.sqrt(bq * bq - cq)
    r = WELL_R + (s - WELL_R) * (1 - t)
    z = WELL_LIP + (BED_EDGE - WELL_LIP) * (1 - t ** 1.6)
    return (WELL[0] + r * ca, WELL[1] + r * sa, z)


# --- stone bed and the water sheet over it -------------------------------------------------------
NT = 8
for k in range(SEG):
    a0, a1 = 2 * math.pi * k / SEG, 2 * math.pi * (k + 1) / SEG
    for i in range(NT):
        t0, t1 = i / NT, (i + 1) / NT
        p = [bed_point(a0, t0), bed_point(a1, t0), bed_point(a1, t1), bed_point(a0, t1)]
        B.oface(p, 'cobbles', (0, 0, 1))
        B.oface([(x, y, z + 0.04) for x, y, z in p], 'water', (0, 0, 1))

# loose pale boulders standing out of the sheet (the bed itself is mortared cobbles: the texture)
rng = random.Random(7)
stones = []
for _ in range(48):
    a = rng.uniform(0, 2 * math.pi)
    t = rng.uniform(0.05, 0.9)
    x, y, z = bed_point(a, t)
    r = rng.uniform(0.16, 0.3)
    stones.append(dict(type='ELLIPSOID', co=(x, y, z), r=r,
                       size=(rng.uniform(1.0, 1.5), rng.uniform(0.75, 1.0), rng.uniform(0.4, 0.55)),
                       rot=(0, 0, rng.uniform(0, math.pi)), stiff=8.0))
sk.organic(B, stones, 'stones', res=0.05, threshold=0.6, ratio=0.3)
materials.define('stones', texture=sk._noise_tex((0.78, 0.70, 0.58), 0.15, 10, 37), tile=(0.6, 0.6), rough=0.35)

# --- the well: a water curtain down a round shaft --------------------------------------------------
sk.lathe(B, WELL[0], WELL[1], [(WELL_R + 0.12, WELL_LIP + 0.04), (WELL_R, WELL_LIP - 0.03), (WELL_R, WELL_DEPTH)],
         'waterfall', seg=48)
sk.disc(B, WELL[0], WELL[1], WELL_R, WELL_DEPTH + 0.05, 'dark', seg=48)

# --- gutter, lip and brick rim -------------------------------------------------------------------
sk.lathe(B, CX, CY, [(R_IN, GUT_Z), (R_GUT, GUT_Z + 0.04), (R_GUT - 0.02, BED_EDGE - 0.04)], 'concrete', seg=SEG)
sk.annulus(B, CX, CY, R_GUT, R_IN, GUT_Z + 0.03, 'water', seg=SEG)
sk.lathe(B, CX, CY, [(R_OUT, 0.0), (R_OUT, RIM_H - 0.075), (R_OUT + 0.012, RIM_H - 0.075), (R_OUT + 0.012, RIM_H),
                     (R_IN - 0.012, RIM_H), (R_IN - 0.012, RIM_H - 0.075), (R_IN, RIM_H - 0.075), (R_IN, GUT_Z)],
         'brick_buff', seg=SEG)

# --- paving and site ------------------------------------------------------------------------------
sk.annulus(b.G, CX, CY, R_OUT, 12.5, 0.02, 'paver_buff', seg=SEG)
# the bed is walkable (orientation / graduation walk-through): a flat walk height inside the rim
b.ramp(CX - R_GUT * 0.7, CX + R_GUT * 0.7, CY - R_GUT * 0.7, CY + R_GUT * 0.7, 'x', CX, 0.2, CX, 0.2)
