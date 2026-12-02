"""Rose Bowl Stadium (Myron Hunt, 1922; south end closed 1928; Terry Donahue Pavilion 2013), Pasadena.

Zone 'rosebowl' (origin 34.1613, -118.1676), OSM relation/1640891. Blender XY = (game x, -game z).

The bowl is a family of concentric rounded ellipses in a local frame (u across the field, v along it
toward the north end) centred on the mapped pitch (way/119369552) and turned 7.3 deg west of north:
row 1 follows the OSM inner ring (a rounded rectangle round the field), the rim follows the outer
ring (an ellipse). 77 rows; the field is sunk ~7.9 m below the surrounding grade, so the tunnels
(vomitories) enter level from the outside concourse and open onto a cross-aisle about a third of the
way up the bowl. The upper rows are carried out over the perimeter concourse on raking beams and a
ring of round columns; a white fascia and parapet run round the rim. See
data/arch/rose_bowl/refs/notes.json for sources and measurements.

The kit is a Romanesque facade vocabulary, so nearly everything here is hand-built with
ucla_arch.geom primitives.

Build / export (distro Blender 4.0: no OpenImageDenoise). The asset uses vertex-colour shading, NOT a baked AO map:
the bake itself runs (2048 px, 16 samples: seconds), but the kit's smart-project lightmap cuts the stepped bowl into
tens of thousands of islands of 1-3 texels, so the atlas is mostly background and the model samples it as near black.
  ARCH_DENOISE=0 ./arch build buildings/rose_bowl.py --engine cycles --export --no-ao
  node draco_glb.cjs ../../client/public/models/rose_bowl.glb
  python3 ../../data/arch/rose_bowl/check_manifest.py        (from the repository root; geometric checks of the manifest)

MANIFEST (client/src/world/landmarks/rose_bowl.json). All coordinates are GAME zone coordinates
(x east, z south = -Blender Y), heights in metres above the stadium's ground (y 0; the field is at -8.4).
`solids` (axis-aligned boxes) and `ramps` (one walkable height per point) are the kit's two fields and stay valid
for loaders that know nothing else: tunnel-wall / parapet / fence boxes are bounding boxes of diagonal runs (fat),
only the 42 near-axis fence runs are boxed, the pavilion has none.
`ramps` is the LOWER walkable layer: the field, the 13 field-access flights (`access`), rows 1-39, the cross-aisle,
the 28 tunnel corridors and the
ground-level CONCOURSE under the upper rows (at grade from the inner wall under row 41 out to the rim; beyond the
rim the level ground carries on). A 1 m raster of tiles, 0.25 m beside the open wells and the players' tunnel cut
(where the floor ends on the centre line of the cheek wall); no tile bridges a drop. The rows carried over the
corridors and the concourse (34-77) are `decks`. Everything below is OPTIONAL and describes the same model exactly;
a loader that reads it should drop the legacy boxes of the same kind (tops 3.4 = tunnel walls, 17.3 = parapet,
2.4 = fence):
  frame    {note, zone, centre:[x,z], u:[x,z], v:[x,z], ground, field, rim, parapet, crossAisle, tunnelClear,
           concourse, concourseClear, headRoom}: the bowl's local frame (u across the field ~east, v along it
           ~north, 7.3 deg west of north) and its levels; concourseClear = lowest soffit over the concourse,
           headRoom = clear height over the top row under the pavilion's levels.
  walls    [{a:[x,z], b:[x,z], thickness, base, top, kind}]: a straight wall run a->b, `thickness` centred on
           the line, solid from `base` to `top`. kind 'tunnel' (cheek walls of the portal well, the side walls of
           the roofed tunnel, and at the south end the tunnels' walls on to the court wall), 'headwall' (parapet
           over the tunnel mouth, at the back of the well), 'parapet' (rim; continuous, base = fascia foot so the
           concourse passes beneath it), 'fence' (all 98 perimeter runs + 2 returns onto the pavilion's entry
           tower), 'fieldtunnel' (cheeks and lintel of the players' tunnel cut), 'door' (the closed doors under that lintel: the cut's end), 'rail' (the Field Club's glass rail behind
           its last row, in the seat slots only: the aisles are the way in), 'concourse' (the concourse's
           inner wall under row 41; over each tunnel a lintel from the tunnel's clear height), 'court' (the Court
           of Champions wall across the south concourse under row 65: a lintel over the tunnels and, from 4.4 m, over
           the main portal). The main tunnel (id 0) has no walls from the inner wall to the court wall: the two
           'tunnel' walls there are the vestibule's, splayed from the tunnel's mouth to the portal's jambs.
  blocks   [{ring:[[x,z],...], base, top, kind:'pavilion', name}]: solids of any outline (the Terry Donahue
           Pavilion: piers, cores, entry tower from the ground; the block behind the rim over the arcade, in three
           pieces; the levels over the west stand from `base` 18.75 = 2.4 m over the top row).
  decks    [{ring:[[x,z] x4], y:[h x4], under}]: the SECOND walkable layer, as sloping quads: y[i] = height at
           ring[i] (two triangles 0-1-2 and 0-2-3). Stand on it when at / above it less a step; `under` = clear
           height beneath. 28 quads carry rows 34-38 over the roofed tunnels (each reaches 1.6 m over the rows on
           both sides of its slot), and a ring of 3 x 112 quads carries rows 38-77 over the concourse (each slot's
           own quads, as built; they start 3 rows inside the inner wall). Decks OVERLAP the row ramps beside them
           and each other, at the same height to a few cm: where both answer take the higher. So every ramp tile
           at grade that is not under a deck is on a floor one can reach, or under a wall (check_manifest.py 7).
  tunnels  [{id, gate, a:[x,z], b:[x,z], width, open, note}]: `gate` = the number on its medallions (id + 1,
           counter-clockwise from the south; an estimate of the real numbering). Centre line of each of the 28 gate tunnels from the
           cross-aisle (a) to the rim (b); width = clear width between the wall faces at its narrowest (the well's
           cross-aisle end); it is walled only as far as the inner wall, then opens into the concourse.
           `open` false = deliberately closed (none here).
  gates    [{name, a:[x,z], b:[x,z]}]: the open gaps of the perimeter fence (south = Gate A, east, north).
           There is no west gate: the pavilion's entry tower stands in the fence line there.
  apron    [[x,z],...]: polygon of the ground that must be level with the model's ground (y 0): everything
           inside the fence plus 3 m, and the south plaza plus 3 m.
  access   [{kind, id, a:[x,z], b:[x,z], width, ...}]: ways between the field and the stands (all in `ramps` /
           `walls` already; listed for markers and tests). kind 'steps' {rise, steps}: a flight in front of the
           field wall from the field (a) up to row 1 (b) at the foot of tunnel aisle `id` (13: every second bay;
           slope 1:1, climbable under player/climbRule.ts; ESTIMATE of where the real field gates are).
           kind 'door' {open:false}: the players' tunnel on the south axis, a cut at field level from the field
           (a) to closed doors (b): a dead end by design, nothing walkable behind it.
  places   [{id, name, kind, pos:[x,z], y, ring:[[x,z],...], rows, gates, note}]: named places players look for:
           'student-section' (kind 'section': the UCLA student section, east lower bowl), 'field-club' (kind 'club':
           the south end zone's premium rows), 'mascot-spot' (kind 'sideline': a clear spot on the east apron, no
           ring). pos = a walkable spot on row rows[1] // 2 + 1 at height y; ring = the seats' plan from the field
           wall to the front of the row after the last. client/src/rosebowl/places.ts lists them on the map and in
           the directory and names them in the HUD; check_manifest.py 13 walks to them.
  approach {from:[x,z], a:[x,z], b:[x,z], height, tunnel}: the main way in. `from` = centre of the south plaza;
           a-b = the main portal (Gate A) in the court wall, `height` clear; behind it a vestibule funnels into
           tunnel `tunnel`. A walker heading due north from `from` or from the shuttle stop gets to the
           cross-aisle turning at most ~27 deg (check_manifest.py 12).
MATERIALS: 'soffit', 'concrete_sh' and 'seat_red_sh' are EMISSIVE on purpose (faces in permanent shade; the game's
hemisphere light alone made them olive / black). A loader must keep the emissive factor.
"""

import math
import os

import numpy as np
from mathutils import Vector, geometry

from ucla_arch import *
from ucla_arch import geom, materials, textures
from ucla_arch.geom import box, beam, prism

b = Building('rose_bowl', osm='relation/1640891', zone='rosebowl', name='Rose Bowl Stadium')
B, G = b.B, b.G
UP = (0, 0, 1)
DN = (0, 0, -1)


# --- materials --------------------------------------------------------------------------------------
def _noise_tex(base, var, cells=24, seed=1, size=256):
    def make():
        n = textures.vnoise(size, size, cells, cells, 4, seed)
        col = (np.array(base)[None, None, :] * (1.0 - var + 2 * var * n)[..., None])
        return textures._set(col)
    return make


def _bench_tex():
    """Aluminium bench planks: light grey with darker gaps (tiles along the row)."""
    W, H = 32, 256
    n = textures.vnoise(W, H, 4, 32, 3, 11)
    v = (np.arange(H) + 0.5) / H
    gap = ((v * 8) % 1.0 < 0.08).astype(float)[:, None]
    col = np.array((0.80, 0.80, 0.78)) * (0.92 + 0.12 * n)[..., None]
    col = col * (1.0 - 0.45 * gap[..., None])
    return textures._set(col)


materials.define('concrete', texture=_noise_tex((0.70, 0.68, 0.64), 0.06, 20, 6), tile=(3.0, 3.0), rough=0.9)
materials.define('stucco', texture=_noise_tex((0.90, 0.88, 0.83), 0.04, 32, 12), tile=(2.0, 2.0), rough=0.85)
materials.define('board', texture=_noise_tex((0.70, 0.68, 0.63), 0.08, 12, 13), tile=(4.0, 1.0), rough=0.9)
materials.define('turf', texture=_noise_tex((0.20, 0.40, 0.11), 0.10, 48, 7), tile=(3.0, 3.0), rough=0.95)
materials.define('turf2', texture=_noise_tex((0.15, 0.32, 0.08), 0.10, 48, 8), tile=(3.0, 3.0), rough=0.95)
materials.define('line', color=(0.93, 0.93, 0.9), rough=0.8)
materials.define('seat_red', texture=_noise_tex((0.33, 0.07, 0.10), 0.08, 40, 9), tile=(2.0, 0.5), rough=0.6)
materials.define('bench', texture=_bench_tex, tile=(2.0, 0.6), metal=0.3, rough=0.45)
materials.define('pad', color=(0.07, 0.20, 0.13), rough=0.7)
materials.define('sign_green', color=(0.06, 0.30, 0.17), rough=0.45)
materials.define('neon_gold', color=(0.95, 0.78, 0.35), emit=((1.0, 0.8, 0.4), 0.6), rough=0.3)
materials.define('neon_red', color=(0.80, 0.07, 0.08), emit=((1.0, 0.1, 0.1), 0.5), rough=0.35)
materials.define('leaf', color=(0.12, 0.35, 0.14), emit=((0.2, 0.6, 0.25), 0.15), rough=0.4)
materials.define('screen', color=(0.03, 0.04, 0.06), emit=((0.25, 0.35, 0.55), 0.25), rough=0.25)
materials.define('bronze', color=(0.50, 0.36, 0.18), metal=0.5, rough=0.45)     # (plaques: light enough not to read as openings)
materials.define('goal', color=(0.95, 0.80, 0.10), rough=0.5)
materials.define('alu', color=(0.74, 0.75, 0.76), metal=0.7, rough=0.38)
materials.define('ezone', texture=_noise_tex((0.11, 0.25, 0.09), 0.08, 32, 14), tile=(3.0, 3.0), rough=0.9)
materials.define('asphalt', texture=_noise_tex((0.34, 0.33, 0.32), 0.10, 40, 15), tile=(4.0, 4.0), rough=0.95)
materials.define('pennant', color=(0.80, 0.12, 0.14), rough=0.8)
# Faces the sun never reaches. The game lights them with its hemisphere light alone, whose ground colour is khaki
# (0.25, 0.23, 0.14): a concrete soffit came out olive, and the rows under the pavilion's overhanging levels nearly
# black. These variants carry a little emission (independent of the lighting) so they read as shaded concrete /
# seating: 'soffit' for everything that faces down under the stands, '*_sh' for the west rows under the pavilion.
materials.define('soffit', texture=_noise_tex((0.50, 0.50, 0.50), 0.05, 20, 16), tile=(3.0, 3.0), rough=0.9,
                 emit=((0.55, 0.55, 0.56), 0.30))
materials.define('concrete_sh', texture=_noise_tex((0.70, 0.68, 0.64), 0.06, 20, 6), tile=(3.0, 3.0), rough=0.9,
                 emit=((0.62, 0.61, 0.58), 0.20))
materials.define('seat_red_sh', texture=_noise_tex((0.33, 0.07, 0.10), 0.08, 40, 9), tile=(2.0, 0.5), rough=0.6,
                 emit=((0.55, 0.12, 0.16), 0.18))
materials.define('seat_blue', texture=_noise_tex((0.09, 0.27, 0.52), 0.07, 40, 18), tile=(2.0, 0.5), rough=0.6)    # UCLA blue
materials.define('seat_gold', texture=_noise_tex((0.95, 0.72, 0.05), 0.06, 40, 19), tile=(2.0, 0.5), rough=0.55)   # UCLA gold
materials.define('club_seat', texture=_noise_tex((0.13, 0.19, 0.38), 0.05, 40, 20), tile=(1.0, 0.5), rough=0.45)   # padded navy leather
materials.define('club_deck', texture=_noise_tex((0.42, 0.38, 0.34), 0.05, 24, 21), tile=(2.0, 2.0), rough=0.8)    # composite deck
materials.define('den_blue', color=(0.10, 0.30, 0.56), rough=0.7)
materials.define('ucla_gold', color=(1.0, 0.78, 0.0), emit=((1.0, 0.8, 0.1), 0.12), rough=0.5)
materials.define('club_glass', color=(0.55, 0.68, 0.72), metal=0.2, rough=0.1)
materials.define('walk', texture=_noise_tex((0.82, 0.77, 0.66), 0.05, 24, 17), tile=(3.0, 3.0), rough=0.9)   # light paving stripes to the portals


# --- local frame and the bowl's contours ------------------------------------------------------------
CX, CY = -3.1, 2.65                      # pitch centre (Blender XY)
EU = (0.9919, 0.1268)                    # local +u (across the field, ~east)
EV = (-0.1268, 0.9919)                   # local +v (along the field, ~north; 7.3 deg west of north)


def W(u, v):
    return (CX + u * EU[0] + v * EV[0], CY + u * EU[1] + v * EV[1])


def Lc(x, y):
    dx, dy = x - CX, y - CY
    return (dx * EU[0] + dy * EU[1], dx * EV[0] + dy * EV[1])


AI, BI, NI = 49.0, 69.6, 3.4             # row 1 / field wall: rounded rectangle (OSM inner ring)
AO, BO, NO = 109.5, 134.8, 2.05          # rim: ellipse (OSM outer ring)


def params(s):
    sc = min(max(s, 0.0), 1.0)
    return (AI + (AO - AI) * s, BI + (BO - BI) * s, NI + (NO - NI) * sc ** 0.6,
            1.2 - 3.8 * s, 0.3 - 1.2 * s)


def cuv_raw(s, th):
    a, bb, n, uc, vc = params(s)
    c, sn = math.cos(th), math.sin(th)
    return (uc + a * math.copysign(abs(c) ** (2 / n), c), vc + bb * math.copysign(abs(sn) ** (2 / n), sn))


# Points on a contour are addressed by an arc-length angle psi = -pi/2 + 2*pi*(fraction of the contour's
# perimeter, counter-clockwise from the south axis), so a slot of constant psi keeps its share of the
# perimeter from the field wall to the rim (the superellipse angle would squeeze slots on the axes).
_NT = 2048
_TH = np.linspace(-math.pi / 2, 3 * math.pi / 2, _NT + 1)
_FRAC = {}


def _frac_row(s):
    a, bb, n, uc, vc = params(s)
    c, sn = np.cos(_TH), np.sin(_TH)
    u = uc + a * np.sign(c) * np.abs(c) ** (2 / n); v = vc + bb * np.sign(sn) * np.abs(sn) ** (2 / n)
    d = np.hypot(np.diff(u), np.diff(v))
    cum = np.concatenate([[0.0], np.cumsum(d)])
    return cum / cum[-1]


def th_of_psi(s, psi):
    key = round(s, 6)
    F = _FRAC.get(key)
    if F is None:
        F = _FRAC[key] = _frac_row(s)
    turns = math.floor((psi + math.pi / 2) / (2 * math.pi))
    f = (psi + math.pi / 2) / (2 * math.pi) - turns
    return float(np.interp(f, F, _TH)) + 2 * math.pi * turns


def cuv(s, psi):
    return cuv_raw(s, th_of_psi(s, psi))


def cpt(s, th):
    return W(*cuv(s, th))


def s_of(u, v):
    """Contour parameter s of a local point (bisection; s<0 on the field, s>1 outside the rim)."""
    def f(s):
        a, bb, n, uc, vc = params(s)
        return (abs(u - uc) / a) ** n + (abs(v - vc) / bb) ** n - 1.0
    lo, hi = -0.8, 1.6
    if f(lo) < 0:
        return lo
    if f(hi) > 0:
        return hi
    for _ in range(40):
        m = (lo + hi) / 2
        if f(m) > 0:      # outside contour m: s is larger
            lo = m
        else:
            hi = m
    return (lo + hi) / 2


def th_of(u, v, s):
    """Angle parameter of a local point on contour s (inverse of cuv)."""
    a, bb, n, uc, vc = params(s)
    cu = max(-1.0, min(1.0, (u - uc) / a)); cv = max(-1.0, min(1.0, (v - vc) / bb))
    c = math.copysign(abs(cu) ** (n / 2), cu); sn = math.copysign(abs(cv) ** (n / 2), cv)
    th = math.atan2(sn, c)
    if th < -math.pi / 2:
        th += 2 * math.pi
    key = round(s, 6)
    F = _FRAC.get(key)
    if F is None:
        F = _FRAC[key] = _frac_row(s)
    return -math.pi / 2 + 2 * math.pi * float(np.interp(th, _TH, F))


# --- rows -------------------------------------------------------------------------------------------
NR = 77
R = 0.30                    # rise per row
Z0 = -6.6                   # row 1 tread
FIELD_Z = -8.4                # playing surface (grade = 0): a ~1.8 m padded field wall below row 1 (rb_16)
PR = 22                     # cross-aisle row: at grade, tunnels open onto it
PR_UNITS = 3.4              # its depth in row treads
PC = 10                     # rows cut away above the cross-aisle for each tunnel portal
TUN_H = 3.1                 # tunnel clear height
HEAD_H = 1.05               # head wall (parapet) over each tunnel mouth, above the row it stands on
IW = 40                     # the inner (fill) wall of the concourse stands under this row
COLROW = 71                 # the outer column ring stands under this row
SLAB = 0.6                  # slab thickness under the upper rows
units = [PR_UNITS if k == PR else 1.0 for k in range(NR)]
TOT = sum(units)
S = [sum(units[:k]) / TOT for k in range(NR + 1)]     # S[k] = front of row k, S[NR] = rim = 1


def zr(k):
    return Z0 + k * R


Z_RIM = zr(NR - 1)          # 16.2
PARA = Z_RIM + 1.1          # parapet top
FASCIA0 = Z_RIM - 2.4       # fascia bottom

# --- angular slots: 28 bays, each [tunnel/aisle, seats, aisle, seats] ---------------------------------
NBAY = 28
SLOT_W = [3.5, None, 1.2, None]     # tunnel slot 3.5 m at mid depth: 2.4 m clear between the cheek walls at its narrowest (was 3.0 / 2.15)


def _arc_table(s, n=8000):
    ths = [-math.pi / 2 + 2 * math.pi * i / n for i in range(n + 1)]
    pts = [cuv(s, t) for t in ths]
    cum = [0.0]
    for p, q in zip(pts, pts[1:]):
        cum.append(cum[-1] + math.hypot(q[0] - p[0], q[1] - p[1]))
    return ths, cum


_ths, _cum = _arc_table(0.45, 2000)
PER = _cum[-1]
BAY = PER / NBAY


def th_at(length):
    return -math.pi / 2 + 2 * math.pi * length / PER


SW_ = (BAY - SLOT_W[0] - SLOT_W[2]) / 2
widths = [SLOT_W[0], SW_, SLOT_W[2], SW_]
SLOTS = []                  # (th0, th1, kind, bay)
for j in range(NBAY):
    a = j * BAY - SLOT_W[0] / 2          # bay 0's tunnel is centred on the south axis
    for w_, kind in zip(widths, ('T', 'S', 'A', 'S')):
        t0, t1 = th_at(a), th_at(a + w_)
        SLOTS.append((t0, t1, kind, j))
        a += w_


# SEAT COLOURS go by whole SECTION (bay j = the seats from tunnel j to tunnel j + 1), the same on all four quarters:
# maroon chairs on both sidelines wrapping into the corners, aluminium benches in the ends (2018 aerials). The line
# between them is the tunnel nearest |v| = 70 m at mid depth, so no section is split between the two and the
# change stands at the same tunnel in every corner (it used to follow |v| < 70 slot by slot: a staircase).
def _bay_v(j):
    return abs(cuv(0.5, th_at(j * BAY))[1])


RB0 = min(range(1, 7), key=lambda j: abs(_bay_v(j) - 70.0))
RED_BAYS = set(range(RB0, 14 - RB0)) | set(range(14 + RB0, 28 - RB0))
# THE UCLA STUDENT SECTION ("The Den"): the lower bowl of the EAST stand, behind the visitors' bench, from the
# south-east corner to midfield (UCLA Athletics 2021 / 2024: student seating on the visiting team's sideline,
# sections 2-8; the home bench is on the west, press-box side). Rows 1 to the cross-aisle, blue chairs with gold
# front and back rows, Den banners on the field wall and on its tunnels' head walls. ESTIMATE of the exact sections:
# the real bowl's section numbers were not matched to this model's tunnels.
STUDENT_BAYS = (3, 4, 5, 6)
STUDENT_ROWS = PR                       # rows 1..22 (k 0..21), everything below the cross-aisle
# THE FIELD CLUB: field-level premium seats in the first rows of the SOUTH end zone, directly behind the end zone
# (the Rose Bowl's South End Zone Field Club, new for UCLA's 2026 season: ~1,000 seats in the first rows, the front
# three rows "Club Plus"). Padded navy chairs on a deck floor, a glass rail behind row 9 with gaps at the aisles,
# FIELD CLUB banners. Reached down the aisles from the cross-aisle, i.e. from the south portal (Gate A) and tunnel 1.
CLUB_BAYS = (26, 27, 0, 1)
CLUB_ROWS = 9                           # rows 1..9 (k 0..8)


def seat_mat(bay, k=None):
    if k is not None and bay in STUDENT_BAYS and k < STUDENT_ROWS:
        return 'seat_gold' if k in (0, STUDENT_ROWS - 1) else 'seat_blue'
    if k is not None and bay in CLUB_BAYS and k < CLUB_ROWS:
        return 'club_seat'
    return 'seat_red' if bay in RED_BAYS else 'bench'


def quad(acc, a, b_, c, d, mat, want, ao=1.0):
    acc.oface([a, b_, c, d], mat, want, ao)


def P3(s, th, z):
    x, y = cpt(s, th)
    return (x, y, z)


def inward(s0, s1, th):
    p, q = cpt(s0, th), cpt(s1, th)
    return (p[0] - q[0], p[1] - q[1], 0.0)


# --- the field ----------------------------------------------------------------------------------------
YD = 0.9144
FL, FWID = 120 * YD / 2, (160 / 3) * YD / 2     # half length (incl. end zones), half width


def lrect(u0, u1, v0, v1, z, mat, acc=G):
    acc.oface([(*W(u0, v0), z), (*W(u1, v0), z), (*W(u1, v1), z), (*W(u0, v1), z)], mat, UP)


ring_field = [cpt(0.0, -math.pi + 2 * math.pi * i / 160) for i in range(160)]
for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in ring_field]]):
    G.oface([(*ring_field[k], FIELD_Z) for k in t], 'turf2', UP)
# mowing stripes (5 yd) over the field of play, end zones, lines
for i in range(20):
    v0 = -50 * YD + i * 5 * YD
    lrect(-FWID - 3.0, FWID + 3.0, v0, v0 + 5 * YD, FIELD_Z + 0.01, 'turf' if i % 2 == 0 else 'turf2')
for s_ in (-1, 1):
    lrect(-FWID, FWID, s_ * 50 * YD, s_ * FL, FIELD_Z + 0.015, 'ezone')
    lrect(-FWID - 3.0, FWID + 3.0, s_ * FL, s_ * (FL + 4.0), FIELD_Z + 0.01, 'turf2')
LW = 0.1
ZL = FIELD_Z + 0.025
for s_ in (-1, 1):
    lrect(s_ * FWID - LW, s_ * FWID + LW, -FL - LW, FL + LW, ZL, 'line')     # sidelines
    lrect(-FWID, FWID, s_ * FL - LW, s_ * FL + LW, ZL, 'line')               # end lines
for i in range(21):                                                          # yard lines (goal lines included)
    v = -50 * YD + i * 5 * YD
    lrect(-FWID, FWID, v - (0.1 if i % 20 == 0 else 0.05), v + (0.1 if i % 20 == 0 else 0.05), ZL, 'line')
for i in range(1, 100):                                                      # hash marks + side ticks
    if i % 5 == 0:
        continue
    v = -50 * YD + i * YD
    for uu in (-FWID + 0.1, -9.25 / 2 * 1 - 0.3, 9.25 / 2 * 1 - 0.3, FWID - 0.7):
        lrect(uu, uu + 0.6, v - 0.05, v + 0.05, ZL, 'line')
# midfield: an original stylised rose emblem (red bloom on a white disc)
for r_, ph, mat in ((3.3, 0.0, 'seat_red'), (2.2, 0.3, 'neon_red'), (1.1, 0.7, 'seat_red')):
    pet = [W(r_ * (0.82 + 0.18 * math.cos(5 * (2 * math.pi * i / 40) + ph)) * math.cos(2 * math.pi * i / 40),
             r_ * (0.82 + 0.18 * math.cos(5 * (2 * math.pi * i / 40) + ph)) * math.sin(2 * math.pi * i / 40)) for i in range(40)]
    zz = ZL + 0.003 * (4 - r_)
    for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in pet]]):
        G.oface([(*pet[k], zz) for k in t], mat, UP)
# goal posts: yellow slingshot posts on the end lines
for s_ in (-1, 1):
    vb = s_ * (FL + 1.8)
    base, top = W(0, vb), W(0, s_ * FL)
    prism(G, ngon(*base, 0.22, 10), FIELD_Z, FIELD_Z + 3.05, 'goal')
    beam(G, (*base, FIELD_Z + 2.9), (*top, FIELD_Z + 3.05), 0.22, 0.22, 'goal')
    beam(G, (*W(-2.82, s_ * FL), FIELD_Z + 3.05), (*W(2.82, s_ * FL), FIELD_Z + 3.05), 0.18, 0.18, 'goal')
    for uu in (-2.82, 2.82):
        prism(G, ngon(*W(uu, s_ * FL), 0.07, 8), FIELD_Z + 3.05, FIELD_Z + 12.2, 'goal')
    b.solid(*sorted((base[0] - 0.3, base[0] + 0.3)), *sorted((base[1] - 0.3, base[1] + 0.3)), FIELD_Z + 3.0)

# --- seating bowl ---------------------------------------------------------------------------------------
cut_rows = set(range(PR + 1, PR + 1 + PC))
PT_BAY, PT_ROWS, PT_H = 0, 3, 2.4      # players' tunnel at field level on the south axis: rows cut, door height
# rows under the pavilion's overhanging levels (local u, v; asserted against LEVELS / PV0 / PV1 below): shade materials
SH_U, SH_V0, SH_V1 = -98.7, -66.5, 64.7
# FIELD ACCESS (ESTIMATE: no reference shows the real field-level gates; real bowls have a few gated steps in the
# field wall). At the foot of the wide tunnel aisle of every second bay (not the players' tunnel's): GATE_N risers of
# GATE_RISE from the field up to row 1, projecting GATE_L onto the field apron between low white cheeks.
ACCESS_BAYS = [j for j in range(NBAY) if j % 2 == 0 and j != PT_BAY]
GATE_N, GATE_RISE = 6, 0.30
GATE_L = 1.8
GATE_S = GATE_L / 62.0                 # its depth as a contour parameter (s < 0 = on the field)
assert abs(GATE_N * GATE_RISE - (Z0 - FIELD_Z)) < 1e-6
CHAIRS = ('seat_red', 'seat_blue', 'seat_gold', 'club_seat')       # seat-backed chairs (the ends have benches)
for (t0, t1, kind, bay) in SLOTS:
    tm = (t0 + t1) / 2
    for k in range(NR):
        smat0 = seat_mat(bay, k)
        club = smat0 == 'club_seat'
        s0, s1 = S[k], S[k + 1]
        z = zr(k)
        _su, _sv = cuv((s0 + s1) / 2, tm)
        _sh = _su < SH_U and SH_V0 < _sv < SH_V1
        CONC = 'concrete_sh' if _sh else 'concrete'
        smat = 'seat_red_sh' if _sh and smat0 == 'seat_red' else smat0
        zp = FIELD_Z if k == 0 else zr(k - 1)
        want_in = inward(s0, s1, tm)
        if kind == 'T' and k in cut_rows:
            continue
        if kind == 'T' and bay == PT_BAY and k < PT_ROWS:
            continue                   # players' tunnel: open cut through the front rows
        if kind == 'T' and k == PR + 1 + PC:
            zp = TUN_H                 # lintel over the tunnel mouth
        if kind == 'T' and bay == PT_BAY and k == PT_ROWS:
            zp = FIELD_Z + PT_H        # lintel over the players' tunnel mouth
        over = kind == 'T' and k > PR + 1 + PC      # the seating carries on over the roofed tunnel
        if kind in ('A', 'T') and k not in (PR, 0) and not (kind == 'T' and k == PR + 1 + PC) and not over:
            sm = (s0 + s1) / 2
            zh = (zp + z) / 2
            quad(B, P3(s0, t0, zp), P3(s0, t1, zp), P3(s0, t1, zh), P3(s0, t0, zh), CONC, want_in, 0.85)
            quad(B, P3(s0, t0, zh), P3(s0, t1, zh), P3(sm, t1, zh), P3(sm, t0, zh), CONC, UP)
            quad(B, P3(sm, t0, zh), P3(sm, t1, zh), P3(sm, t1, z), P3(sm, t0, z), CONC, want_in, 0.85)
            quad(B, P3(sm, t0, z), P3(sm, t1, z), P3(s1, t1, z), P3(s1, t0, z), CONC, UP)
            continue
        quad(B, P3(s0, t0, zp), P3(s0, t1, zp), P3(s0, t1, z), P3(s0, t0, z), 'pad' if k == 0 else CONC, want_in, 0.95)
        quad(B, P3(s0, t0, z), P3(s0, t1, z), P3(s1, t1, z), P3(s1, t0, z), 'club_deck' if club and kind == 'S' else CONC, UP)
        if (kind == 'S' or over) and k != PR:
            # one chair profile everywhere (seat front 0.42 of the tread back, 0.44 m seat, 0.42 m back); the club's
            # padded chairs sit deeper and higher, with a taller back
            sa, sb = s0 + (0.36 if club else 0.42) * (s1 - s0), s1 - 0.06 * (s1 - s0)
            zs = z + (0.48 if club else 0.44)
            quad(B, P3(sa, t0, z), P3(sa, t1, z), P3(sa, t1, zs), P3(sa, t0, zs), smat, want_in, 0.92)
            quad(B, P3(sa, t0, zs), P3(sa, t1, zs), P3(sb, t1, zs + 0.06), P3(sb, t0, zs + 0.06), smat, UP)
            if smat0 in CHAIRS:         # chair backs
                quad(B, P3(sb, t0, zs + 0.06), P3(sb, t1, zs + 0.06), P3(sb, t1, zs + (0.62 if club else 0.42)), P3(sb, t0, zs + (0.62 if club else 0.42)), smat, want_in, 0.9)

# field access gates: steps from the field up to row 1 at the foot of the tunnel aisle
ACC_SLOTS = [(t0, t1) for (t0, t1, kind, bay) in SLOTS if kind == 'T' and bay in ACCESS_BAYS]
ACCESS = []                 # manifest: (bay, foot centre, top centre, width)
for (t0, t1, kind, bay) in SLOTS:
    if kind != 'T' or bay not in ACCESS_BAYS:
        continue
    tm = (t0 + t1) / 2
    win_ = inward(S[0], S[1], tm)
    for i in range(GATE_N):
        sa, sb = -GATE_S * (1 - i / GATE_N), -GATE_S * (1 - (i + 1) / GATE_N)
        za, zb = FIELD_Z + i * GATE_RISE, FIELD_Z + (i + 1) * GATE_RISE
        quad(B, P3(sa, t0, za), P3(sa, t1, za), P3(sa, t1, zb), P3(sa, t0, zb), 'stucco' if i % 2 == 0 else 'concrete', win_, 0.9)
        quad(B, P3(sa, t0, zb), P3(sa, t1, zb), P3(sb, t1, zb), P3(sb, t0, zb), 'concrete', UP)
        for th, oth in ((t0, t1), (t1, t0)):                    # the flight's two sides
            a_, c_ = cpt(sa, th), cpt(sa, oth)
            quad(B, P3(sa, th, FIELD_Z), P3(sb, th, FIELD_Z), P3(sb, th, zb), P3(sa, th, zb), 'stucco',
                 (a_[0] - c_[0], a_[1] - c_[1], 0), 0.95)
    dth_ = 0.45 / 68.0
    for ta_, tb_, th in ((t0 - dth_, t0, t0), (t1, t1 + dth_, t1)):
        # white jambs on the green field wall, and a handrail down each side of the flight
        quad(B, P3(-0.003, ta_, FIELD_Z), P3(-0.003, tb_, FIELD_Z), P3(-0.003, tb_, zr(0) + 0.02), P3(-0.003, ta_, zr(0) + 0.02), 'stucco', win_, 1.0)
        beam(B, P3(-GATE_S, th, FIELD_Z + 0.95), P3(0.0, th, Z0 + 0.95), 0.06, 0.06, 'metal')
        beam(B, P3(-GATE_S, th, FIELD_Z), P3(-GATE_S, th, FIELD_Z + 0.95), 0.06, 0.06, 'metal')
        beam(B, P3(0.0, th, Z0), P3(0.0, th, Z0 + 0.95), 0.06, 0.06, 'metal')
    pa_, pb_ = cpt(0.0, t0), cpt(0.0, t1)
    ACCESS.append((bay, cpt(-GATE_S, tm), cpt(0.0, tm), math.hypot(pb_[0] - pa_[0], pb_[1] - pa_[1])))

# section ends: the concrete faces where seat rows meet the aisle are hidden by the aisle steps,
# but the bowl's two sides of every tunnel portal get a white cheek wall with a pipe rail.
def radial_frame(th, s0, s1, side):
    """Frame along a constant-th line; +w points toward th + side*epsilon (into the neighbour slot)."""
    p, q = cpt(s0, th), cpt(s1, th)
    fr = Frame(p, q)
    probe = cpt((s0 + s1) / 2, th + side * 0.003)
    mid = fr.P(fr.L / 2, 0, 0)
    flip = (Vector((probe[0] - mid.x, probe[1] - mid.y, 0)).dot(fr.n) < 0)
    return fr, flip


sp0, sp1 = S[PR + 1], S[PR + 1 + PC]
for (t0, t1, kind, bay) in SLOTS:
    if kind != 'T':
        continue
    for th, side in ((t0, -1), (t1, 1)):
        fr, flip = radial_frame(th, sp0, sp1, side)
        L_ = fr.L
        prof = [(0.0, 0.0), (L_, 0.0), (L_, zr(PR + PC) + 1.0), (0.0, zr(PR + 1) + 1.0)]
        w0, w1 = (0.0, -0.3) if not flip else (0.0, 0.3)
        geom.shape(B, fr, prof, w0=w0, w1=w1, mat='stucco', outer_sides=True, back=True)
        geom.beam(B, fr.P(0.1, zr(PR + 1) + 1.05, w1 / 2), fr.P(L_, zr(PR + PC) + 1.05, w1 / 2), 0.06, 0.06, 'metal')
    # head wall: a parapet across the back of the well, on the lintel over the tunnel mouth
    fr_h = Frame(cpt(sp1, t0), cpt(sp1, t1))
    geom.shape(B, fr_h, geom.rect_pts(-0.3, fr_h.L + 0.3, zr(PR + 1 + PC) - 0.02, zr(PR + 1 + PC) + HEAD_H),
               w0=0.1, w1=-0.1, mat='stucco', outer_sides=True, back=True)
    # tunnel: floor, walls, ceiling from the portal to the inner wall
    si = S[IW]
    quad(B, P3(sp0, t0, 0.02), P3(sp0, t1, 0.02), P3(si, t1, 0.02), P3(si, t0, 0.02), 'concrete', UP)
    quad(B, P3(sp1, t0, TUN_H), P3(sp1, t1, TUN_H), P3(si, t1, TUN_H), P3(si, t0, TUN_H), 'soffit', DN, 0.8)
    for th, oth in ((t0, t1), (t1, t0)):
        a_, c_ = cpt(sp1, th), cpt(sp1, oth)
        quad(B, P3(sp1, th, 0), P3(si, th, 0), P3(si, th, TUN_H), P3(sp1, th, TUN_H), 'board', (c_[0] - a_[0], c_[1] - a_[1], 0), 0.6)

# players' tunnel (south axis): an open cut through rows 1-3 at field level that ends at a pair of CLOSED doors
# under row 4 (ESTIMATE: the real tunnel leads on to the locker rooms under the south stand, which are not modelled;
# there used to be an open, unlit 6 m run behind the mouth that a walker could not enter). White cheeks, jambs and
# lintel so the mouth reads from midfield; the doors are dark green with a white frame, push bars and kick plates.
for (t0, t1, kind, bay) in SLOTS:
    if kind != 'T' or bay != PT_BAY:
        continue
    sm_ = S[PT_ROWS]
    zf, zc = FIELD_Z + 0.012, FIELD_Z + PT_H
    quad(B, P3(-0.004, t0, zf), P3(-0.004, t1, zf), P3(sm_, t1, zf), P3(sm_, t0, zf), 'concrete', UP)
    for th, oth in ((t0, t1), (t1, t0)):
        a_, c_ = cpt(sm_, th), cpt(sm_, oth)
        into = (c_[0] - a_[0], c_[1] - a_[1], 0)
        for k in range(PT_ROWS):
            quad(B, P3(S[k], th, FIELD_Z), P3(S[k + 1], th, FIELD_Z), P3(S[k + 1], th, zr(k)), P3(S[k], th, zr(k)), 'stucco', into, 1.0)
    win_ = inward(S[0], S[1], (t0 + t1) / 2)
    fr_p = Frame(cpt(sm_, t0), cpt(sm_, t1))
    if Vector(win_).dot(fr_p.n) < 0:
        fr_p = Frame(cpt(sm_, t1), cpt(sm_, t0))            # +n faces the field
    Lp = fr_p.L
    geom.shape(B, fr_p, geom.rect_pts(-0.45, Lp + 0.45, zc, zr(PT_ROWS) + 1.0), w0=0.14, w1=-0.14, mat='stucco', outer_sides=True, back=True)
    geom.shape(B, fr_p, geom.rect_pts(0.0, Lp, FIELD_Z, zc), w0=0.0, mat='stucco')                      # wall behind the doors
    geom.fbox(B, fr_p, 0.0, 0.16, FIELD_Z, zc, 0.10, 0.0, 'stucco')                                    # door frame
    geom.fbox(B, fr_p, Lp - 0.16, Lp, FIELD_Z, zc, 0.10, 0.0, 'stucco')
    geom.fbox(B, fr_p, 0.16, Lp - 0.16, zc - 0.16, zc, 0.10, 0.0, 'stucco')
    for (ua, ub) in ((0.16, Lp / 2 - 0.02), (Lp / 2 + 0.02, Lp - 0.16)):                               # two leaves
        geom.fbox(B, fr_p, ua, ub, FIELD_Z + 0.02, zc - 0.16, 0.05, 0.0, 'sign_green')
        geom.fbox(B, fr_p, ua + 0.08, ub - 0.08, FIELD_Z + 0.04, FIELD_Z + 0.30, 0.065, 0.05, 'alu')      # kick plate
        geom.fbox(B, fr_p, ua + 0.10, ub - 0.10, FIELD_Z + 0.98, FIELD_Z + 1.08, 0.11, 0.05, 'alu')       # push bar
    geom.fbox(B, fr_p, Lp / 2 - 0.02, Lp / 2 + 0.02, FIELD_Z, zc - 0.16, 0.02, 0.0, 'dark')            # the meeting gap
    dth_ = 0.55 / 62.0
    for ta_, tb_ in ((t0 - dth_, t0), (t1, t1 + dth_)):
        quad(B, P3(-0.003, ta_, FIELD_Z), P3(-0.003, tb_, FIELD_Z), P3(-0.003, tb_, zr(0) + 0.02), P3(-0.003, ta_, zr(0) + 0.02), 'stucco', win_, 1.0)
    PT_DOOR = (cpt(sm_, t0), cpt(sm_, t1))

# cross-aisle front rail
for (t0, t1, kind, bay) in SLOTS:
    if kind == 'S':
        beam(B, P3(S[PR] + 0.001, t0, 0.95), P3(S[PR] + 0.001, t1, 0.95), 0.05, 0.05, 'metal')

def in_tunnel_th(th, s_):
    for (t0, t1, kind, bay) in SLOTS:
        if kind == 'T':
            for off in (0.0, 2 * math.pi, -2 * math.pi):
                if t0 - 0.01 <= th + off <= t1 + 0.01:
                    return True
    return False


def text_on(acc, fr, txt, uc, v0, size, w, depth, mat, offset=0.0, font=None, shear=0.0, sx=1.0, res=None):
    """Raised letters centred at u=uc, baseline v0, front at w (+n side), extruded `depth` back;
    sx stretches them horizontally (the sign's script is wide and flowing); `res` = curve resolution (Blender's
    default 12 is far finer than a block capital read from across the bowl needs: 3 keeps the shapes at a quarter
    of the triangles)."""
    import bpy
    cu = bpy.data.curves.new('lbl', 'FONT')
    cu.body = txt; cu.size = size; cu.extrude = depth / 2; cu.align_x = 'CENTER'; cu.offset = offset
    cu.shear = shear
    if res:
        cu.resolution_u = res
    if font and os.path.exists(font):
        cu.font = bpy.data.fonts.load(font)
    ob = bpy.data.objects.new('lbl', cu)
    bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = ob.evaluated_get(dg).to_mesh()
    vs = [v.co.copy() for v in me.vertices]
    n = 0
    for poly in me.polygons:
        pts = [fr.P(uc + sx * vs[i][0], v0 + vs[i][1], w - depth / 2 + vs[i][2]) for i in poly.vertices]
        if depth > 0:
            acc.face(pts, mat)
        else:
            acc.oface(pts, mat, tuple(fr.n))      # flat lettering: one layer of faces, facing +n
        n += 1
    ob.evaluated_get(dg).to_mesh_clear()
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu)
    return n


FONT_N = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'


def numeral(fr, txt, uc, vc, size, w, mat='neon_gold'):
    """Plain flat numerals centred on (uc, vc) of the frame, at offset w."""
    return text_on(B, fr, txt, uc, vc - 0.365 * size, size, w, 0.0, mat, font=FONT_N, res=3)


def out_frame(s_, ta, tb):
    """Frame along the chord of contour s_ from ta to tb whose +n points out of the bowl (u runs left -> right for
    somebody outside looking in)."""
    p, q = cpt(s_, ta), cpt(s_, tb)
    fr = Frame(p, q)
    return fr if Vector(inward(1.0, 0.5, (ta + tb) / 2)).dot(fr.n) > 0 else Frame(q, p)


# GATE NUMBERS (ESTIMATE: the real bowl numbers its 28 tunnels; which is which was not verified): tunnel id + 1,
# counter-clockwise from the south axis (1 = south main portal, 8 = east, 15 = north, 22 = west).
def gate_no(bay):
    return str(bay + 1)


def portal_frame(s_, t0, t1, h, mat, bay, disc=True):
    """Cue at a tunnel mouth in the wall on contour s_: a frame in a colour that stands out from the wall (jambs
    beside the opening, a lintel over it) and the gate number on a green medallion above."""
    fr = out_frame(s_, t0, t1)
    L_ = fr.L
    geom.fbox(B, fr, -0.42, 0.0, 0.0, h + 0.45, 0.16, 0.0, mat)
    geom.fbox(B, fr, L_, L_ + 0.42, 0.0, h + 0.45, 0.16, 0.0, mat)
    geom.fbox(B, fr, 0.0, L_, h, h + 0.45, 0.16, 0.0, mat)
    if disc:
        geom.shape(B, fr, geom.circle_pts(L_ / 2, h + 1.02, 0.5, 12), w0=0.2, w1=0.0, mat='sign_green', outer_sides=True)
        numeral(fr, gate_no(bay), L_ / 2, h + 1.02, 0.66, 0.215)


# --- the UCLA student section and the Field Club: banners, signs, the club's rail -------------------------------
materials.define('club_navy', color=(0.05, 0.09, 0.20), rough=0.6)


def field_wall_frame(t0, t1, s_=-0.004):
    """Frame on the field face of the field wall over [t0, t1]: +n toward the field, u left -> right for somebody on
    the field looking at the stand."""
    p, q = cpt(s_, t0), cpt(s_, t1)
    fr = Frame(p, q)
    return fr if Vector(inward(S[0], S[1], (t0 + t1) / 2)).dot(fr.n) > 0 else Frame(q, p)


def lettering(fr, txt, uc, vc, width, height, w, mat='ucla_gold'):
    """Flat block capitals centred on (uc, vc) of the frame, as large as fit `width` x `height`."""
    size = min(height / 0.73, width / (0.74 * max(1, len(txt))))
    return text_on(B, fr, txt, uc, vc - 0.365 * size, size, w, 0.0, mat, font=FONT_N, res=3)


def banners(bays, rows_mat, texts, tmat, slot_kinds=('S', 'A')):
    """A fabric banner over the field face of the field wall in every `slot_kinds` slot of `bays`, lettered in the
    S slots with `texts` in turn, read left to right from the field."""
    slots = sorted([sl for sl in SLOTS if sl[3] in bays and sl[2] in slot_kinds], key=lambda sl: -sl[0])
    i = 0
    for (t0, t1, kind, bay) in slots:
        fr = field_wall_frame(t0, t1)
        L_ = fr.L
        geom.fbox(B, fr, 0.06, L_ - 0.06, FIELD_Z + 0.22, Z0 - 0.12, 0.035, 0.0, rows_mat)
        geom.fbox(B, fr, 0.06, L_ - 0.06, Z0 - 0.22, Z0 - 0.12, 0.045, 0.0, tmat)           # gold hem
        if kind == 'S' and texts[i % len(texts)]:
            lettering(fr, texts[i % len(texts)], L_ / 2, (FIELD_Z + Z0 - 0.34) / 2, L_ - 0.7, 0.85, 0.05, tmat)
        if kind == 'S':
            i += 1


def headwall_plaque(bays, txt, panel, tmat):
    """A lettered panel on the field face of the head wall over each tunnel mouth of `bays`."""
    for (t0, t1, kind, bay) in SLOTS:
        if kind != 'T' or bay not in bays:
            continue
        p, q = cpt(sp1, t0), cpt(sp1, t1)
        fr = Frame(p, q)
        if Vector(inward(S[0], S[1], (t0 + t1) / 2)).dot(fr.n) < 0:
            fr = Frame(q, p)
        z0_ = zr(PR + 1 + PC)
        geom.fbox(B, fr, 0.1, fr.L - 0.1, z0_ + 0.08, z0_ + HEAD_H - 0.08, 0.14, 0.1, panel)
        lettering(fr, txt, fr.L / 2, z0_ + HEAD_H / 2, fr.L - 0.5, 0.5, 0.145, tmat)


banners(STUDENT_BAYS, 'den_blue', ['THE DEN', 'UCLA', 'STUDENT', 'SECTION'], 'ucla_gold')
headwall_plaque(STUDENT_BAYS, 'THE DEN', 'den_blue', 'ucla_gold')
banners(CLUB_BAYS, 'club_navy', ['FIELD CLUB', ''], 'ucla_gold')
headwall_plaque(CLUB_BAYS, 'FIELD CLUB', 'club_navy', 'ucla_gold')

# the club's rail: glass panels with an aluminium cap along the back of row CLUB_ROWS in the seat slots (the
# aisles stay open: that is the way in), and a collision wall along each panel (walls 'rail')
RAILS = []
ZRAIL = zr(CLUB_ROWS - 1)
for (t0, t1, kind, bay) in SLOTS:
    if kind != 'S' or bay not in CLUB_BAYS:
        continue
    sr = S[CLUB_ROWS] - 0.02 / TOT
    fr = Frame(cpt(sr, t0), cpt(sr, t1))
    geom.fbox(B, fr, 0.05, fr.L - 0.05, ZRAIL + 0.08, ZRAIL + 1.0, 0.02, -0.02, 'club_glass')
    beam(B, P3(sr, t0, ZRAIL + 1.03), P3(sr, t1, ZRAIL + 1.03), 0.07, 0.07, 'alu')
    for th in (t0, t1):
        beam(B, P3(sr, th, ZRAIL), P3(sr, th, ZRAIL + 1.03), 0.06, 0.06, 'alu')
    RAILS.append((cpt(sr, t0), cpt(sr, t1)))

# THE MASCOTS' SPOT (Joe and Josie Bruin, modelled elsewhere): kept clear on the east apron in front of the student
# section, between the visitors' bench area and the field wall, marked only by a thin gold outline on the turf
_sm = [sl for sl in SLOTS if sl[3] in STUDENT_BAYS]
TH_DEN = (_sm[0][0] + _sm[-1][1]) / 2                                        # the student section's middle
_du, _dv = cuv(0.0, TH_DEN)
MASCOT_UV = (FWID + 9.0, _dv * (FWID + 9.0) / max(_du, 1.0))                  # on the ray from the centre spot
for (a0, a1, b0, b1) in ((-2.0, 2.0, -2.0, -1.9), (-2.0, 2.0, 1.9, 2.0), (-2.0, -1.9, -2.0, 2.0), (1.9, 2.0, -2.0, 2.0)):
    lrect(MASCOT_UV[0] + a0, MASCOT_UV[0] + a1, MASCOT_UV[1] + b0, MASCOT_UV[1] + b1, ZL, 'ucla_gold')


# --- under the upper rows: inner wall, soffit, raking beams, columns ---------------------------------------
SI, SC = S[IW], S[COLROW]
ZI, ZC = zr(IW) - SLAB, zr(COLROW) - SLAB
for (t0, t1, kind, bay) in SLOTS:
    out = inward(1.0, 0.5, (t0 + t1) / 2)
    zb = TUN_H if kind == 'T' else 0.0
    quad(B, P3(SI, t0, zb), P3(SI, t1, zb), P3(SI, t1, ZI), P3(SI, t0, ZI), 'board', out, 0.7)
    # stepped soffit (folded-plate underside), 4 rows per step
    ks = list(range(IW, NR, 4)) + [NR]
    for ka, kb in zip(ks, ks[1:]):
        za = zr(ka) - SLAB
        quad(B, P3(S[ka], t0, za), P3(S[ka], t1, za), P3(S[kb], t1, za), P3(S[kb], t0, za), 'soffit', DN, 0.85)
        if kb < NR:
            zb_ = zr(kb) - SLAB
            quad(B, P3(S[kb], t0, za), P3(S[kb], t1, za), P3(S[kb], t1, zb_), P3(S[kb], t0, zb_), 'soffit', out, 0.9)
# every tunnel mouth in the concourse's inner wall: white frame + gate number, and a light paving stripe from the
# edge of the paved ring in to the mouth (the two tunnels beside the main portal are framed at the court wall)
for (t0, t1, kind, bay) in SLOTS:
    if kind != 'T':
        continue
    tm = (t0 + t1) / 2
    u_, v_ = cuv(S[64], tm)
    behind_court = not (v_ > 0 or abs(u_) > 31) and bay != 0
    if not behind_court:
        portal_frame(SI, t0, t1, TUN_H, 'stucco', bay, disc=bay != 0)    # (the main tunnel's mouth is inside the vestibule)
    if bay != 0:
        sa, sb = (S[64] if behind_court else SI), 1.0 + 14.0 / 62.0
        ss = np.linspace(sa, sb, 4)
        for s0_, s1_ in zip(ss, ss[1:]):
            d0, d1 = 0.8 / (70.0 + 53.0 * s0_), 0.8 / (70.0 + 53.0 * s1_)      # 1.6 m wide (metres per radian of psi)
            G.oface([P3(s0_, tm - d0, 0.045), P3(s0_, tm + d0, 0.045), P3(s1_, tm + d1, 0.045), P3(s1_, tm - d1, 0.045)], 'walk', UP)
# column ring and raking beams at every other slot boundary (~9 m)
# HABS rb_11/rb_12: plain round columns ~10.8 m tall (about 9 diameters) carry a ring girder; above it an
# open ~2.5 m zone of radial brackets rises outward to the fascia, under the stepped soffit of the stands.
NCOL = 92
COLS = []
COL_CLEAR = 2 * math.pi * 1.1 / _arc_table(S[COLROW], 400)[1][-1]     # 1.1 m along the column ring, as an angle


def clear_of_tunnels(th):
    """A column that would stand in a tunnel's corridor (the slot runs out to the rim) moves to 1.1 m beside it."""
    for (t0, t1, kind, bay) in SLOTS:
        if kind == 'T':
            for off in (0.0, 2 * math.pi, -2 * math.pi):
                if t0 - COL_CLEAR < th + off < t1 + COL_CLEAR:
                    return (t0 - COL_CLEAR if th + off < (t0 + t1) / 2 else t1 + COL_CLEAR) - off
    return th


ZCT = 10.8                      # column top
ZG = ZCT + 0.9                  # ring girder top
for i in range(NCOL):
    th = -math.pi / 2 + 2 * math.pi * (i + 0.5) / NCOL
    th = clear_of_tunnels(th)
    beam(B, P3(SI, th, ZI - 0.5), P3(1.0, th, zr(NR - 1) - SLAB - 0.5), 0.55, 1.0, 'soffit')
    x, y = cpt(SC, th)
    prism(B, ngon(x, y, 0.8, 4, th), 0.0, 0.5, 'concrete')
    prism(B, ngon(x, y, 0.6, 12), 0.5, ZCT - 0.35, 'stucco', top=False)
    geom.frustum(B, ngon(x, y, 0.6, 12), ZCT - 0.35, ngon(x, y, 0.72, 12), ZCT, 'stucco')
    # bracket: from the girder out and up to the foot of the fascia, and a post up to the raking beam
    beam(B, P3(SC, th, ZG - 0.2), P3(1.0 + 0.3 / 62, th, FASCIA0 + 0.25), 0.5, 0.7, 'concrete')
    beam(B, P3(SC, th, ZG - 0.3), P3(SC, th, ZC - 0.6), 0.5, 0.5, 'concrete')
    COLS.append((x, y))
# ring girder on the columns
for (t0, t1, kind, bay) in SLOTS:
    beam(B, P3(SC, t0, ZG - 0.45), P3(SC, t1, ZG - 0.45), 0.75, 0.9, 'concrete')

# --- rim: fascia, parapet, medallions, flagpoles --------------------------------------------------------
SO = 1.0 + 0.45 / 62.0
for (t0, t1, kind, bay) in SLOTS:
    out = inward(1.0, 0.5, (t0 + t1) / 2)
    inn = (-out[0], -out[1], 0)
    quad(B, P3(SO, t0, FASCIA0), P3(SO, t1, FASCIA0), P3(SO, t1, PARA), P3(SO, t0, PARA), 'stucco', out)
    quad(B, P3(1.0, t0, Z_RIM), P3(1.0, t1, Z_RIM), P3(1.0, t1, PARA), P3(1.0, t0, PARA), 'stucco', inn, 0.85)
    quad(B, P3(1.0, t0, PARA), P3(1.0, t1, PARA), P3(SO, t1, PARA), P3(SO, t0, PARA), 'concrete', UP)
    quad(B, P3(1.0, t0, FASCIA0), P3(1.0, t1, FASCIA0), P3(SO, t1, FASCIA0), P3(SO, t0, FASCIA0), 'soffit', DN, 1.0)
    quad(B, P3(S[NR - 1], t0, zr(NR - 1) - SLAB), P3(S[NR - 1], t1, zr(NR - 1) - SLAB),
         P3(1.0, t1, FASCIA0), P3(1.0, t0, FASCIA0), 'soffit', DN, 0.85)
    # cornice line on the fascia
    quad(B, P3(SO + 0.003, t0, PARA - 0.35), P3(SO + 0.003, t1, PARA - 0.35), P3(SO + 0.003, t1, PARA - 0.25),
         P3(SO + 0.003, t0, PARA - 0.25), 'concrete', out)
    if kind == 'T':                   # gate medallion (plain disc; the real ones carry gate numbers)
        tm = (t0 + t1) / 2
        p = cpt(SO, tm); q = cpt(SO, tm + 0.003)
        fr = Frame(p, q) if Vector((q[0] - p[0], q[1] - p[1], 0)).cross(Vector((0, 0, 1))).dot(Vector(out)) < 0 else Frame(q, p)
        geom.shape(B, fr, geom.circle_pts(0, FASCIA0 + 1.15, 0.75, 12), w0=0.12, w1=0.0, mat='neon_red', outer_sides=True)
        geom.shape(B, fr, geom.circle_pts(0, FASCIA0 + 1.15, 0.62, 12), w0=0.14, w1=0.12, mat='sign_green', outer_sides=False)
        numeral(fr, gate_no(bay), 0.0, FASCIA0 + 1.15, 0.86, 0.155)
    _fu, _fv = cuv(1.0, (t0 + t1) / 2)
    if kind == 'A' and bay % 2 == 0 and not (_fu < -90.0 and -75.0 < _fv < 73.0):  # flagpoles along the parapet (none under the pavilion)
        x, y = cpt(1.0 + 0.2 / 62, (t0 + t1) / 2)
        prism(B, ngon(x, y, 0.05, 6), PARA, PARA + 6.5, 'alu', top=True)
        d = Vector(inward(1.0, 0.5, (t0 + t1) / 2)).normalized()
        sideways = Vector((-d.y, d.x, 0))
        quad(B, (x, y, PARA + 6.4), (x + sideways.x * 1.4, y + sideways.y * 1.4, PARA + 6.0),
             (x + sideways.x * 1.4, y + sideways.y * 1.4, PARA + 5.6), (x, y, PARA + 5.3), 'pennant', d)
        quad(B, (x, y, PARA + 6.4), (x + sideways.x * 1.4, y + sideways.y * 1.4, PARA + 6.0),
             (x + sideways.x * 1.4, y + sideways.y * 1.4, PARA + 5.6), (x, y, PARA + 5.3), 'pennant', (-d.x, -d.y, 0))

# --- south end: Court of Champions wall behind the colonnade, the MAIN PORTAL (Gate A) and its vestibule ------
# The natural approach is straight north from the south plaza / the shuttle stop, but tunnel 1's mouth is a 4 m slot
# and the bowl's axis runs 7.3 deg west of north: a walker met the blank court wall 5-12 m beside it. The court wall
# now has one wide portal (local u PORT_U0..PORT_U1: from the shuttle stop's north line to the plaza centre's, with
# margin), PORT_H clear, under the 'Rose Bowl' sign; behind it a vestibule whose two walls splay in to the tunnel's
# mouth in the concourse's inner wall (ESTIMATE: the real Gate A is a row of gates in the perimeter fence; this
# funnel is the game's way in). A green header with 'GATE A' and the light paving of the plaza carried through.
SCW = S[64]
ZW = zr(64) - SLAB
PORT_U0, PORT_U1, PORT_H = -16.0, 8.0, 4.4


def _south_th(s_, uu):
    """psi on contour s_ (south side) where local u == uu."""
    lo, hi = -math.pi + 0.01, -0.01
    for _ in range(40):
        m = (lo + hi) / 2
        if cuv(s_, m)[0] < uu:
            lo = m
        else:
            hi = m
    return (lo + hi) / 2


def _near_south(t0, t1):
    """A slot's psi interval moved next to the south axis (-pi/2): the last bay's slots are listed near 3 pi / 2."""
    return (t0 - 2 * math.pi, t1 - 2 * math.pi) if t0 > math.pi / 2 else (t0, t1)


TH_PW, TH_PE = _south_th(SCW, PORT_U0), _south_th(SCW, PORT_U1)
PT0 = next((t0, t1) for (t0, t1, kind, bay) in SLOTS if kind == 'T' and bay == 0)      # the main tunnel's slot


def court_pieces(t0, t1):
    """[(ta, tb, in the portal?)] of a court-wall slot."""
    t0, t1 = _near_south(t0, t1)
    cuts = [t0] + [c for c in (TH_PW, TH_PE) if t0 < c < t1] + [t1]
    return [(a_, c_, TH_PW - 1e-9 <= a_ and c_ <= TH_PE + 1e-9) for a_, c_ in zip(cuts, cuts[1:])]


PORT_ARC = [TH_PW]
for (t0, t1, kind, bay) in SLOTS:
    u, v = cuv(SCW, (t0 + t1) / 2)
    if v > 0 or abs(u) > 31:
        continue
    out = inward(1.0, 0.5, (t0 + t1) / 2)
    for (ta, tb, port) in court_pieces(t0, t1):
        zb = PORT_H if port else 3.4 if kind == 'T' else 0.0
        quad(B, P3(SCW, ta, zb), P3(SCW, tb, zb), P3(SCW, tb, ZW), P3(SCW, ta, ZW), 'stucco', out, 0.9)
        if port:
            PORT_ARC.append(tb)
            fr = out_frame(SCW, ta, tb)                                  # green header over the portal
            geom.fbox(B, fr, 0.0, fr.L, PORT_H, PORT_H + 1.5, 0.25, 0.0, 'sign_green')
            geom.fbox(B, fr, 0.0, fr.L, PORT_H + 1.5, PORT_H + 1.62, 0.32, 0.0, 'stucco')
            quad(B, P3(SCW, ta, PORT_H), P3(SCW, tb, PORT_H), P3(SCW + 0.3 / 62, tb, PORT_H), P3(SCW + 0.3 / 62, ta, PORT_H), 'soffit', DN, 1.0)
    if kind == 'T' and bay != 0:
        t0n, t1n = _near_south(t0, t1)
        for th in (t0n, t1n):
            a_ = cpt(SCW, th)
            c_ = cpt(SCW, t1n if th == t0n else t0n)
            quad(B, P3(SCW, th, 0), P3(S[IW], th, 0), P3(S[IW], th, 3.4), P3(SCW, th, 3.4), 'stucco', (c_[0] - a_[0], c_[1] - a_[1], 0), 0.6)
        quad(B, P3(SCW, t0n, 3.4), P3(SCW, t1n, 3.4), P3(S[IW], t1n, 3.4), P3(S[IW], t0n, 3.4), 'soffit', DN, 0.9)
        portal_frame(SCW, t0n, t1n, 3.4, 'sign_green', bay)
PORT_ARC = sorted(set(round(t, 9) for t in PORT_ARC))
assert abs(PORT_ARC[0] - TH_PW) < 1e-6 and abs(PORT_ARC[-1] - TH_PE) < 1e-6
# vestibule: splayed walls from the portal's jambs to the tunnel mouth, flat ceiling, paved floor
VEST = [cpt(SCW, t) for t in PORT_ARC] + [cpt(SI, PT0[1]), cpt(SI, PT0[0])]          # west jamb -> east jamb -> mouth
_vc = (sum(p[0] for p in VEST) / len(VEST), sum(p[1] for p in VEST) / len(VEST))
SPLAY = [(cpt(SI, PT0[0]), cpt(SCW, TH_PW)), (cpt(SI, PT0[1]), cpt(SCW, TH_PE))]
for (p, q) in SPLAY:
    quad(B, (*p, 0.0), (*q, 0.0), (*q, PORT_H), (*p, PORT_H), 'stucco', (_vc[0] - (p[0] + q[0]) / 2, _vc[1] - (p[1] + q[1]) / 2, 0), 0.85)
for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in VEST]]):
    B.oface([(*VEST[k], PORT_H) for k in t], 'soffit', DN, 1.0)
    G.oface([(*VEST[k], 0.035) for k in t], 'paving', UP)
# a line of ceiling lights from the portal's middle to the tunnel mouth (they point the way and glow in the shade)
_pm, _mm = cpt(SCW, (TH_PW + TH_PE) / 2), cpt(SI, (PT0[0] + PT0[1]) / 2)
for f_ in (0.12, 0.3, 0.48, 0.66, 0.84):
    lx, ly = _pm[0] + (_mm[0] - _pm[0]) * f_, _pm[1] + (_mm[1] - _pm[1]) * f_
    prism(B, ngon(lx, ly, 0.55, 4, 0.2), PORT_H - 0.07, PORT_H, 'lamp', top=False)
    B.oface([(*p, PORT_H - 0.07) for p in ngon(lx, ly, 0.55, 4, 0.2)], 'lamp', DN)
# jamb piers and the header's lettering
for th in (TH_PW, TH_PE):
    uj, vj = cuv(SCW, th)
    prism(B, [W(uj - 0.3, vj - 0.5), W(uj + 0.3, vj - 0.5), W(uj + 0.3, vj + 0.15), W(uj - 0.3, vj + 0.15)], 0.0, PORT_H + 1.62, 'concrete')
_tc = _south_th(SCW, (PORT_U0 + PORT_U1) / 2)
fr_g = out_frame(SCW, _tc - 0.03, _tc + 0.03)
text_on(B, fr_g, 'GATE  A', fr_g.L / 2, PORT_H + 0.38, 1.05, 0.36, 0.0, 'neon_gold', font=FONT_N, res=3)
# the plaza's paving carried in between the columns to the portal
FORE = [cpt(SCW, t) for t in PORT_ARC[::-1]] + [W(-22.0, 0.3 - 1.2 - BO * SO - 0.12 - 14.0), W(14.0, 0.3 - 1.2 - BO * SO - 0.12 - 14.0)]
b.paving(FORE, z=0.035)
# bronze plaque panels on the court wall (no lettering)
for uu in (-25.6, -22.8, -20.0, 11.6, 14.4, 17.2):       # either side of the main portal
    s_ = SCW
    th = _south_th(s_, uu)
    p, q = cpt(s_, th - 0.012), cpt(s_, th + 0.012)
    fr = Frame(q, p)
    out = inward(1.0, 0.5, th)
    if Vector(out).dot(fr.n) < 0:
        fr = Frame(p, q)
    geom.fbox(B, fr, fr.L / 2 - 0.95, fr.L / 2 + 0.95, 2.6, 6.2, 0.08, 0.0, 'bronze')

# --- the south sign: white stucco screen on the rim with the neon rose and the name -----------------------
VS = 0.3 - 1.2 - BO * SO - 0.12        # just proud of the fascia at the south axis (local v)
fr_sign = Frame(W(-13.5, VS), W(13.5, VS))          # +w faces south (outward), u runs west -> east
# Proportions from the 2006 photo (rb_17): the panel is ~4.2x as wide as it is tall (bottom on the fascia
# line, shoulders ~6 m up), the raised centre covers 27-74 % of the width and rises ~1.4 m more.
SGN_TOP, SGN_MID = FASCIA0 + 6.2, FASCIA0 + 7.8
RC0, RC1 = 7.3, 20.0
outline = [(0, FASCIA0), (27.0, FASCIA0), (27.0, SGN_TOP), (RC1, SGN_TOP), (RC1, SGN_MID), (RC0, SGN_MID), (RC0, SGN_TOP), (0, SGN_TOP)]
geom.shape(B, fr_sign, outline, w0=0.0, w1=-0.7, mat='stucco', outer_sides=True, back=True)
geom.fbox(B, fr_sign, -0.15, 27.15, SGN_TOP - 0.05, SGN_TOP + 0.25, 0.12, -0.82, 'stucco')
geom.fbox(B, fr_sign, RC0 - 0.15, RC1 + 0.15, SGN_MID - 0.05, SGN_MID + 0.25, 0.12, -0.82, 'stucco')
# low hipped Mission-tile cap over the centre, with a little vented gable in the middle
c0, c1, wf, wb = RC0 - 0.4, RC1 + 0.4, 0.45, -1.15
zr0, zr1 = SGN_MID + 0.25, SGN_MID + 1.05
pa, pb, pc, pd = fr_sign.P(c0, zr0, wf), fr_sign.P(c1, zr0, wf), fr_sign.P(c1, zr0, wb), fr_sign.P(c0, zr0, wb)
ra, rb_ = fr_sign.P(c0 + 0.9, zr1, (wf + wb) / 2), fr_sign.P(c1 - 0.9, zr1, (wf + wb) / 2)
for poly, want in (([pa, pb, rb_, ra], fr_sign.n + Vector((0, 0, 1))), ([pc, pd, ra, rb_], -fr_sign.n + Vector((0, 0, 1))),
                   ([pb, pc, rb_], fr_sign.d + Vector((0, 0, 1))), ([pd, pa, ra], -fr_sign.d + Vector((0, 0, 1)))):
    B.oface(poly, 'roof', tuple(want))
geom.shape(B, fr_sign, [(12.45, SGN_MID + 0.25), (14.85, SGN_MID + 0.25), (13.65, SGN_MID + 1.35)], w0=0.5, w1=0.0, mat='stucco', outer_sides=True)
geom.shape(B, fr_sign, [(13.25, SGN_MID + 0.5), (14.05, SGN_MID + 0.5), (14.05, SGN_MID + 0.8), (13.25, SGN_MID + 0.8)], w0=0.51, mat='dark')
# floodlights on the sign's shoulders
for uu in (2.0, 3.4, 4.8, 22.2, 23.6, 25.0):
    p = fr_sign.P(uu, SGN_TOP + 0.25, -0.2)
    prism(B, ngon(p.x, p.y, 0.22, 8), p.z, p.z + 0.45, 'lamp')


FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSerif-BoldItalic.ttf'
for word, uc in (('Rose', 6.4), ('Bowl', 20.2)):     # cap height ~3.9 m (half the panel), baseline 0.9 m up
    text_on(B, fr_sign, word, uc, FASCIA0 + 0.9, 5.4, 0.18, 0.16, 'neon_gold', offset=0.09, font=FONT, shear=0.2, res=6)
    text_on(B, fr_sign, word, uc, FASCIA0 + 0.9, 5.4, 0.40, 0.24, 'sign_green', font=FONT, shear=0.2, res=6)
# the rose: a long-stemmed bloom and a bud, leaves (original stylisation)
RW = 0.14
def blob(uc, vc, rx, ry, rot, w0, w1, mat, n=18, wob=0.0, k=5):
    pts = []
    for i in range(n):
        t = 2 * math.pi * i / n
        r_ = 1.0 + wob * math.cos(k * t)
        x, y = rx * r_ * math.cos(t), ry * r_ * math.sin(t)
        pts.append((uc + x * math.cos(rot) - y * math.sin(rot), vc + x * math.sin(rot) + y * math.cos(rot)))
    geom.shape(B, fr_sign, pts, w0=w0, w1=w1, mat=mat, outer_sides=True)


# Layout from rb_17: a long stem sweeps from above the 'e' of Rose to a large side-on bloom over the 'B',
# with a bud on a short side stem and five leaves; the bloom straddles the raised centre's shoulder line.
F_ = FASCIA0 + 0.35
STEM = [(8.0, F_ + 4.6), (10.0, F_ + 4.7), (12.0, F_ + 4.85), (13.6, F_ + 5.05), (14.8, F_ + 5.35), (15.4, F_ + 5.6)]
for (a0, a1) in zip(STEM, STEM[1:]):
    beam(B, fr_sign.P(a0[0], a0[1], RW + 0.12), fr_sign.P(a1[0], a1[1], RW + 0.12), 0.16, 0.16, 'leaf')
for (a0, a1) in (((11.9, F_ + 4.85), (12.25, F_ + 5.4)), ((12.25, F_ + 5.4), (12.45, F_ + 5.75))):
    beam(B, fr_sign.P(a0[0], a0[1], RW + 0.12), fr_sign.P(a1[0], a1[1], RW + 0.12), 0.12, 0.12, 'leaf')
for (uc, vc, rot) in ((11.3, F_ + 5.2, 0.9), (12.7, F_ + 4.4, -0.4), (14.1, F_ + 4.55, -0.25), (14.6, F_ + 5.75, 0.7), (13.2, F_ + 5.45, 0.45)):
    blob(uc, vc, 0.75, 0.3, rot, RW + 0.16, RW, 'leaf', n=10)
blob(16.2, F_ + 6.0, 1.65, 1.3, 0.35, RW + 0.18, RW, 'neon_red', n=22, wob=0.07, k=4)       # bloom
blob(16.0, F_ + 5.85, 1.05, 0.85, 0.35, RW + 0.3, RW + 0.18, 'pennant', n=16, wob=0.1, k=3)
blob(16.5, F_ + 6.4, 0.75, 0.45, 0.2, RW + 0.38, RW + 0.3, 'neon_red', n=12)               # turned-back petal
blob(15.2, F_ + 5.7, 0.55, 0.32, 0.6, RW + 0.32, RW + 0.18, 'leaf', n=8)                    # sepals
blob(12.55, F_ + 6.2, 0.42, 0.62, -0.25, RW + 0.2, RW, 'neon_red', n=14)                    # bud
blob(12.5, F_ + 5.8, 0.38, 0.22, 0.0, RW + 0.28, RW + 0.2, 'leaf', n=8)

# --- Terry Donahue Pavilion (west side): seven storeys of suites, loges, press and broadcast levels -------
# The pavilion BRIDGES the concourse: the 2018 aerials show the west stand's portal wells in use under it, so
# the west tunnels (19-23 here) must run out beneath it. Its block behind the rim therefore stands on two rows
# of piers over an open arcade (ARC_H clear) that the tunnels cross; the piers keep clear of the tunnel lines,
# the two stair / lift cores stand just outside tunnels 19 and 23, and the block is centred on midfield (tunnel
# 21). The entry tower (premium entrance, OSM bump) stands in the fence line: there is no public west gate, the
# fence returns onto the tower and its doors are on the outside.
PV0, PV1 = -65.0, 63.2          # local v extent (between the cores)
PU_BACK, PU_FRONT = -118.0, -110.5
# The block behind the rim must stand BEHIND it: the rim's fascia reaches u = -113.1 on the west axis, so between
# v = -30 and 30 the block's east face steps back to PU_MID (it used to run straight at -110.5 and poked 1.6 m
# through the fascia under the top rows there: the dark box over tunnel 21, and no way along the top rows).
PU_MID, PV_MID = -113.4, 30.0
ARC_H = 5.0                     # clear height of the arcade under the block
CORE_W = 7.0
# The levels that hang out over the west stand start ABOVE the rim: the top rows stay seating under them, in an
# open loggia with HEAD_ROOM clear over the highest point of the top row (16.35 at the parapet).
LEVELS = [(19.2, -100.2), (23.4, -101.2), (27.6, -102.2)]   # (floor z, glass front u)
Z_UNDER = LEVELS[0][0] - 0.45   # underside of the lowest level's slab = top of the block behind the rim
ROOF = 31.8
assert abs(SH_U - (LEVELS[0][1] + 1.5)) < 1e-6 and abs(SH_V0 - (PV0 - 1.5)) < 1e-6 and abs(SH_V1 - (PV1 + 1.5)) < 1e-6
TOWER = (-133.6, PU_BACK, -11.8, 10.8, 22.0)      # u0, u1, v0, v1, top
BLOCKS = []                     # oriented solids for the manifest: (name, [Blender xy ring], base, top)


def lprism(acc, u0, u1, v0, v1, z0, z1, mat, top=True, bottom=False):
    poly = [W(u0, v0), W(u1, v0), W(u1, v1), W(u0, v1)]
    prism(acc, poly, z0, z1, mat, top=top, bottom=False)
    if bottom:                                   # undersides: the shade material (see the materials)
        acc.oface([(p[0], p[1], z0) for p in poly], 'soffit', DN, 1.0)


def lblock(name, u0, u1, v0, v1, base, top):
    BLOCKS.append((name, [W(u0, v0), W(u1, v0), W(u1, v1), W(u0, v1)], base, top))


def _seg_dist(p, a, c):
    ax, ay = c[0] - a[0], c[1] - a[1]
    t = max(0.0, min(1.0, ((p[0] - a[0]) * ax + (p[1] - a[1]) * ay) / (ax * ax + ay * ay)))
    return math.hypot(p[0] - a[0] - t * ax, p[1] - a[1] - t * ay)


# tunnel centre lines in local (u, v) from the inner wall out past the rim (what must stay clear)
TUN_LINES = []
for (t0, t1, kind, bay) in SLOTS:
    if kind == 'T':
        tm = (t0 + t1) / 2
        TUN_LINES.append((cuv(S[IW], tm), cuv(1.0 + 26.0 / 62, tm)))
PIER = 1.2
PIERS = []
for v in np.arange(PV0 + 6.6, PV1 - 3.0, 8.6):
    for back in (True, False):
        if back and TOWER[2] - 1 < v < TOWER[3] + 1:
            continue                                  # carried by the entry tower's wall
        for dv in (0.0, 1.5, -1.5, 3.0, -3.0, 4.3, -4.3):
            vv = float(v + dv)
            u = PU_BACK + 0.7 if back else (PU_MID if abs(vv) < PV_MID else PU_FRONT) - 0.7
            if not back and abs(abs(vv) - PV_MID) < PIER / 2 + 0.1:
                continue                              # not astride the step in the block's east face
            if min(_seg_dist((u, vv), a_, c_) for a_, c_ in TUN_LINES) >= 3.6:
                PIERS.append((u, vv))
                break
for (u, v) in PIERS:
    lprism(B, u - PIER / 2, u + PIER / 2, v - PIER / 2, v + PIER / 2, 0.0, ARC_H, 'stucco', top=False)
    lblock('pier', u - PIER / 2, u + PIER / 2, v - PIER / 2, v + PIER / 2, 0.0, ARC_H)
for (uf_, v0_, v1_) in ((PU_FRONT, PV0, -PV_MID), (PU_MID, -PV_MID, PV_MID), (PU_FRONT, PV_MID, PV1)):
    lprism(B, PU_BACK, uf_, v0_, v1_, ARC_H, Z_UNDER, 'stucco', top=False, bottom=True)   # block behind the rim, over the arcade
    lprism(B, PU_BACK - 0.08, uf_ + 0.08, v0_, v1_, ARC_H, ARC_H + 0.7, 'concrete', top=False, bottom=True)   # arcade beam
    lblock('block over the arcade', PU_BACK, uf_, v0_ - (0.4 if v0_ == PV0 else 0.0), v1_ + (0.4 if v1_ == PV1 else 0.0), ARC_H, Z_UNDER)
lblock('levels over the stand', PU_BACK, LEVELS[0][1], PV0 - 0.4, PV1 + 0.4, Z_UNDER, ROOF + 0.4)
for i, (zf, uf) in enumerate(LEVELS):
    zt = LEVELS[i + 1][0] if i + 1 < len(LEVELS) else ROOF
    lprism(B, PU_BACK, uf - 0.9, PV0 - 0.4, PV1 + 0.4, zf - 0.45, zf, 'stucco', bottom=True)   # slab + balcony
    lprism(B, PU_BACK + 0.3, uf, PV0, PV1, zf, zt - 0.45, 'glass', top=False)                 # curtain wall
    lprism(B, PU_BACK + 0.3, uf - 0.25, PV0, PV1, zt - 1.25, zt - 0.45, 'stucco', top=False)  # spandrel
    nm = int((PV1 - PV0) / 2.4)
    for j in range(nm + 1):
        v = PV0 + (PV1 - PV0) * j / nm
        beam(B, (*W(uf + 0.05, v), zf), (*W(uf + 0.05, v), zt - 1.25), 0.12, 0.18, 'alu')
    a, c_ = W(uf - 0.85, PV0), W(uf - 0.85, PV1)
    beam(B, (*a, zf + 1.05), (*c_, zf + 1.05), 0.06, 0.06, 'metal')                         # balcony rail
lprism(B, PU_BACK, LEVELS[-1][1] - 0.9, PV0 - 0.6, PV1 + 0.6, ROOF - 0.45, ROOF + 0.4, 'stucco', bottom=True)
lprism(B, -114.0, -106.0, -34.0, 34.0, ROOF + 0.4, ROOF + 3.6, 'stucco')                    # rooftop broadcast level
lprism(B, -106.2, -105.9, -33.0, 33.0, ROOF + 1.0, ROOF + 3.0, 'glass', top=False)
CORES = ((PV0 - CORE_W, PV0), (PV1, PV1 + CORE_W))
for (v0, v1), nm_ in zip(CORES, ('south core', 'north core')):                              # stair / lift cores
    lprism(B, PU_BACK - 1.0, -103.0, v0, v1, 0.0, ROOF + 4.2, 'stucco')
    lprism(B, -103.1, -102.9, v0 + 1.5, v1 - 1.5, 14.0, ROOF + 2.0, 'glass', top=False)
    lblock(nm_, PU_BACK - 1.0, -103.0, v0, v1, 0.0, ROOF + 4.2)
# back (west) facade: ribbon windows on every level, louvres on the block over the arcade
for zf, _ in LEVELS:
    lprism(B, PU_BACK - 0.05, PU_BACK + 0.2, PV0 + 1.0, PV1 - 1.0, zf + 0.8, zf + 3.0, 'glass', top=False)
for zz in (7.4, 11.6):
    for (v0, v1) in ((PV0 + 2.0, -13.0), (12.0, PV1 - 2.0)):
        lprism(B, PU_BACK - 0.05, PU_BACK + 0.2, v0, v1, zz, zz + 1.4, 'dark', top=False)
for (v0, v1) in CORES:
    for zz in range(4, 34, 4):
        lprism(B, PU_BACK - 1.05, PU_BACK - 0.8, v0 + 2.6, v1 - 2.6, zz, zz + 2.4, 'glass', top=False)
tu0, tu1, tv0, tv1, tz1 = TOWER                                                             # entry tower (OSM bump)
lprism(B, tu0, tu1, tv0, tv1, 0.0, tz1, 'stucco')
lblock('entry tower', tu0, tu1, tv0, tv1, 0.0, tz1)
for zz in (4.0, 8.4, 12.8, 17.2):
    lprism(B, tu0 - 0.2, tu0 + 0.1, tv0 + 2.0, tv1 - 2.0, zz, zz + 2.6, 'glass', top=False)
lprism(B, tu0 - 0.15, tu0 + 0.1, -4.5, 3.5, 0.0, 3.0, 'glass', top=False)                   # premium entrance doors (closed)
lprism(B, tu0 - 3.2, tu0, -6.5, 5.5, 3.3, 3.6, 'stucco', bottom=True)                       # canopy over them
lblock('entry canopy', tu0 - 3.2, tu0, -6.5, 5.5, 3.3, 3.6)
for v in (-20.0, 0.0, 20.0):                                                               # antenna masts
    prism(B, ngon(*W(-110.0, v), 0.08, 6), ROOF + 3.6, ROOF + 9.0, 'metal')

# --- north end video board (23 m x 9.1 m) -----------------------------------------------------------------
VN = 0.3 - 1.2 + BO + 2.6
fr_vb = Frame(W(-11.5, VN), W(11.5, VN))            # +w faces south (toward the field)
geom.fbox(B, fr_vb, -0.6, 23.6, 17.6, 27.9, 0.0, -1.6, 'metal')
geom.shape(B, fr_vb, geom.rect_pts(-0.6, 23.6, 17.6, 27.9), w0=-1.6, mat='metal', back=False)
geom.fbox(B, fr_vb, -0.6, 23.6, 17.6, 27.9, -1.6, -1.61, 'metal')
geom.shape(B, fr_vb, geom.rect_pts(0.0, 23.0, 18.2, 27.3), w0=0.02, mat='screen')
geom.fbox(B, fr_vb, 4.0, 19.0, 27.9, 29.6, -0.3, -1.3, 'stucco')                          # header panel
for uu in (5.0, 18.0):                                                                    # legs + braces
    p0 = fr_vb.P(uu, 0.0, -0.8); p1 = fr_vb.P(uu, 17.6, -0.8)
    prism(B, ngon(p0.x, p0.y, 0.45, 8), 0.0, 17.6, 'metal')
    beam(B, fr_vb.P(uu, 1.0, -4.5), fr_vb.P(uu, 14.0, -1.0), 0.25, 0.25, 'metal')
    b.solid(p0.x - 0.6, p0.x + 0.6, p0.y - 0.6, p0.y + 0.6, 17.6)

# --- light poles on the rim (east side and the corners) ----------------------------------------------------
for th in [math.radians(a_) for a_ in (-38, -14, 14, 38, 218, 142)]:
    x, y = cpt(1.0 + 0.2 / 62, th)
    prism(B, ngon(x, y, 0.35, 8), PARA, PARA + 0.5, 'concrete')
    geom.frustum(B, ngon(x, y, 0.3, 8), PARA + 0.5, ngon(x, y, 0.18, 8), PARA + 22.0, 'metal')
    d = Vector(inward(1.0, 0.5, th)).normalized()
    fr = Frame((x - d.y * 2.4, y + d.x * 2.4), (x + d.y * 2.4, y - d.x * 2.4))
    if Vector(d).dot(fr.n) < 0:
        fr = Frame((x + d.y * 2.4, y - d.x * 2.4), (x - d.y * 2.4, y + d.x * 2.4))
    zt = PARA + 22.0
    geom.shape(B, fr, geom.rect_pts(0, 4.8, zt - 0.2, zt + 2.2), w0=0.25, w1=-0.25, mat='metal', outer_sides=True, back=True)
    for r_ in range(2):
        for c in range(4):
            u_ = 0.3 + c * 1.12
            v_ = zt + 0.15 + r_ * 1.0
            geom.shape(B, fr, geom.rect_pts(u_, u_ + 0.9, v_, v_ + 0.8), w0=0.32, w1=0.25, mat='lamp', outer_sides=True)

# --- site: perimeter concourse paving, south plaza, fence -------------------------------------------------
NS = 168


def ring_pts(s, n=NS):
    return [cpt(s, -math.pi + 2 * math.pi * i / n) for i in range(n)]


inner = ring_pts(SI)
outer = ring_pts(1.0 + 14.0 / 62.0)
for i in range(NS):
    a, c_ = inner[i], inner[(i + 1) % NS]
    d_, e_ = outer[i], outer[(i + 1) % NS]
    G.oface([(*a, 0.02), (*c_, 0.02), (*e_, 0.02), (*d_, 0.02)], 'asphalt', UP)
# south plaza (Rose Plaza / Court of Champions forecourt)
b.paving([W(-34, VS - 14.0), W(34, VS - 14.0), W(34, VS - 48.0), W(-34, VS - 48.0)], z=0.03)
# perimeter fence with gates on the axes
FS = 1.0 + 22.0 / 62.0
fence_pts = ring_pts(FS, 112)
FENCE_RUNS, FENCE_GAP, GATES = [], [False] * 112, []
for i in range(112):
    p, q = fence_pts[i], fence_pts[(i + 1) % 112]
    mid = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
    u, v = Lc(*mid)
    if (abs(u) < 18 and abs(v) > 100) or (abs(v) < 8 and abs(u) > 80):
        FENCE_GAP[i] = True
        continue                          # gaps: south (Gate A), north, east; west = the pavilion's entry tower
    for zz in (0.1, 1.2, 2.3):
        beam(G, (*p, zz), (*q, zz), 0.05, 0.05, 'metal')
    beam(G, (*p, 0.0), (*p, 2.4), 0.08, 0.08, 'metal')
    FENCE_RUNS.append((p, q))
    # legacy axis-aligned boxes: only for the near-axis runs (a box round a diagonal run would be metres fat);
    # every run is in the manifest's oriented `walls`
    b.solid(min(p[0], q[0]) - 0.1, max(p[0], q[0]) + 0.1, min(p[1], q[1]) - 0.1, max(p[1], q[1]) + 0.1, 2.4) if abs(p[0] - q[0]) < 3 or abs(p[1] - q[1]) < 3 else None
# gates = the gaps; the west gap is the pavilion's entry tower: the fence returns onto its west face
i = 0
while i < 112:
    if not FENCE_GAP[i] or FENCE_GAP[i - 1]:
        i += 1
        continue
    j = i
    while FENCE_GAP[(j + 1) % 112]:
        j += 1
    ga, gb = fence_pts[i], fence_pts[(j + 1) % 112]
    gu, gv = Lc((ga[0] + gb[0]) / 2, (ga[1] + gb[1]) / 2)
    if gu < -80:
        for p in (ga, gb):
            q = W(TOWER[0], Lc(*p)[1])
            for zz in (0.1, 1.2, 2.3):
                beam(G, (*p, zz), (*q, zz), 0.05, 0.05, 'metal')
            beam(G, (*p, 0.0), (*p, 2.4), 0.08, 0.08, 'metal')
            FENCE_RUNS.append((p, q))
    else:
        GATES.append(('south' if gv < -100 else 'north' if gv > 100 else 'east', ga, gb))
        beam(G, (*gb, 0.0), (*gb, 2.4), 0.08, 0.08, 'metal')       # the post on the far side of the gap
    i = j + 1
# palms in the south plaza (Rose Bowl's signature Washingtonia), simple
for (uu, vv) in ((-24, VS - 6), (-17, VS - 9), (17, VS - 9), (24, VS - 6)):
    x, y = W(uu, vv)
    geom.frustum(G, ngon(x, y, 0.32, 8), 0.0, ngon(x, y, 0.2, 8), 17.0, 'board')
    for k in range(9):
        a_ = 2 * math.pi * k / 9
        tip = (x + 3.2 * math.cos(a_), y + 3.2 * math.sin(a_), 15.6)
        G.oface([(x, y, 17.2), (x + 1.2 * math.cos(a_ + 0.35), y + 1.2 * math.sin(a_ + 0.35), 16.9), tip,
                 (x + 1.2 * math.cos(a_ - 0.35), y + 1.2 * math.sin(a_ - 0.35), 16.9)], 'leaf', UP)
    b.solid(x - 0.35, x + 0.35, y - 0.35, y + 0.35, 17.0)


# --- walkability: one height field over the bowl, tiled into axis-aligned ramps -------------------------
# `ramps` is the LOWER layer: field, rows 1-39, cross-aisle, the tunnel corridors, and the ground-level concourse
# under the upper rows (everything from the inner wall under row 41 out to the rim is at grade). The rows carried
# over the corridors and over the concourse are the manifest's `decks`.
# Ramps are axis-aligned tiles of a 1 m raster and cannot follow a diagonal wall, so where a floor at grade meets
# rows there are two rules (data/arch/rose_bowl/check_manifest.py, check 7, walks every row over this):
#   * beside an OPEN well (rows 24-33, cheek walls) and the players' tunnel cut, the raster is refined to 0.25 m and
#     the floor ends on the wall's centre line: no tile sticks out of either face of the 0.3 m wall;
#   * where rows are carried OVER the floor (roofed tunnel, concourse), the floor tiles are the generous side (the
#     corridor is clear from wall to wall) and the deck above overlaps the rows beside it by DECK_FLANK (the ring of
#     upper decks starts DECK_LAP rows inside the inner wall), so every tile at grade outside a wall lies under a deck.
SP1 = S[PR + 1 + PC]                        # head wall over each tunnel mouth = front of the rows carried over it
DECK_FLANK = 1.6                            # m a tunnel's deck reaches over the rows on either side of its slot
DECK_LAP = 3                                # rows the ring of upper decks reaches inside the inner wall (row IW)
FLOOR_PAD = 0.75                            # m the roofed corridor's floor tiles may reach beyond the slot
S_WELL = SP1 + 0.35 / TOT                   # the exact (wall centre line) rule holds up to here
S_RING = S[IW] - 1.4 / TOT                  # the concourse floor starts here (1.4 rows inside the inner wall)
T_SLOTS = [(t0, t1) for (t0, t1, kind, bay) in SLOTS if kind == 'T']


def _in_slots(th, slots, pad):
    th = np.asarray(th)
    hit = np.zeros(th.shape, dtype=bool)
    for t0, t1 in slots:
        for off in (0.0, 2 * math.pi, -2 * math.pi):
            hit |= (th + off >= t0 + pad) & (th + off <= t1 - pad)
    return hit


def _params_v(s):
    sc = np.clip(s, 0.0, 1.0)
    return (AI + (AO - AI) * s, BI + (BO - BI) * s, NI + (NO - NI) * sc ** 0.6, 1.2 - 3.8 * s, 0.3 - 1.2 * s)


def _perim(s):
    """Perimeter of contour s (m)."""
    a, bb, n, uc, vc = params(s)
    c, sn = np.cos(_TH), np.sin(_TH)
    u = uc + a * np.sign(c) * np.abs(c) ** (2 / n); v = vc + bb * np.sign(sn) * np.abs(sn) ** (2 / n)
    return float(np.hypot(np.diff(u), np.diff(v)).sum())


_SG = np.linspace(-0.1, 1.1, 61)
_MPR = np.array([_perim(x) for x in _SG]) / (2 * math.pi)      # metres per radian of the arc-length angle psi


def mpr(s):
    return float(np.interp(s, _SG, _MPR))


PT_SLOT = [(t0, t1) for (t0, t1, kind, bay) in SLOTS if kind == 'T' and bay == PT_BAY]


def height_field(xs, ys):
    """Walking height on a grid (NaN = not on the stadium: outside the rim, use the terrain). One height per
    point: over a tunnel it is the corridor's floor (the rows above it are the manifest's `decks`)."""
    X, Y = np.meshgrid(xs, ys)
    dx, dy = X - CX, Y - CY
    U, V = dx * EU[0] + dy * EU[1], dx * EV[0] + dy * EV[1]
    lo, hi = np.full(U.shape, -0.8), np.full(U.shape, 1.6)
    for _ in range(34):
        m = (lo + hi) / 2
        a, bb, n, uc, vc = _params_v(m)
        f = (np.abs(U - uc) / a) ** n + (np.abs(V - vc) / bb) ** n - 1.0
        out = f > 0
        lo = np.where(out, m, lo); hi = np.where(out, hi, m)
    s = (lo + hi) / 2
    a, bb, n, uc, vc = _params_v(s)
    cu = np.clip((U - uc) / a, -1, 1); cv = np.clip((V - vc) / bb, -1, 1)
    th = np.arctan2(np.sign(cv) * np.abs(cv) ** (n / 2), np.sign(cu) * np.abs(cu) ** (n / 2))
    th = np.where(th < -math.pi / 2, th + 2 * math.pi, th)
    # raw superellipse angle -> arc-length angle psi (bilinear in a table over s)
    SG = np.linspace(-0.1, 1.1, 61); dS = SG[1] - SG[0]
    FT = np.stack([_frac_row(x) for x in SG])
    si = np.clip(((s - SG[0]) / dS).astype(int), 0, len(SG) - 2); ws = np.clip((s - SG[si]) / dS, 0, 1)
    jf = (th + math.pi / 2) / (2 * math.pi) * _NT
    j = np.clip(jf.astype(int), 0, _NT - 1); wt = jf - j
    f0 = FT[si, j] * (1 - wt) + FT[si, j + 1] * wt
    f1 = FT[si + 1, j] * (1 - wt) + FT[si + 1, j + 1] * wt
    th = -math.pi / 2 + 2 * math.pi * (f0 * (1 - ws) + f1 * ws)
    Sa = np.array(S)
    k = np.clip(np.searchsorted(Sa, s, side='right') - 1, 0, NR - 1)
    f = (s - Sa[k]) / (Sa[k + 1] - Sa[k])
    h = Z0 + k * R + R * (f - 0.5)
    h = np.where(k == PR, 0.0, h)
    h = np.where(k == PR + 1, np.minimum(h, Z0 + (PR + 1) * R), h)
    # row 1 is level in the aisles too, as drawn: the field wall (1.8 m, padded) stands in front of every slot. (The
    # walk height used to slope from the field up across row 1 of every aisle, under a level tread: walking along
    # row 1 one sank into it at each aisle and slid down to the field.) The way between field and stands is the
    # field-access flights.
    acc = _in_slots(th, ACC_SLOTS, 0.0)           # field access gates: row 1 is the landing, the flight stands on the field
    h = np.where(s < 0, FIELD_Z, h)
    stair = acc & (s >= -GATE_S) & (s < 0)
    h = np.where(stair, FIELD_Z + (Z0 - FIELD_Z) * (1.0 + s / GATE_S), h)
    m = np.interp(s, _SG, _MPR)
    well = _in_slots(th, T_SLOTS, 0.15 / m) & (s >= S[PR]) & (s < S_WELL)          # up to the cheek walls' centre lines
    roofed = _in_slots(th, T_SLOTS, -FLOOR_PAD / m) & (s >= S_WELL) & (s < S_RING)  # under the deck: wall to wall and a bit
    ring = (s >= S_RING) & (s < 1.0 + 0.6 / 62)                                     # the concourse under the upper rows
    h = np.where(well | roofed | ring, 0.0, h)
    h = np.where(s >= 1.0 + 0.6 / 62, np.nan, h)
    # players' tunnel: the cut through the front rows is at field level (rails on the slot's edges)
    h = np.where(_in_slots(th, PT_SLOT, 0.0) & (s >= 0) & (s < S[PT_ROWS]), FIELD_Z, h)
    # where the raster is refined: round the open wells and the players' tunnel cut
    near = (_in_slots(th, T_SLOTS, -1.3 / m) & (s >= S[PR]) & (s < SP1 + 2.0 / TOT)) | \
           (_in_slots(th, PT_SLOT, -1.3 / m) & (s > -1.5 / TOT) & (s < S[PT_ROWS] + 1.5 / TOT)) | \
           (_in_slots(th, ACC_SLOTS, -1.3 / m) & (s > -GATE_S - 1.5 / TOT) & (s < S[1]))
    return h, near, well, stair


TILE_ERR = 0.16
STAIR_ERR = 0.07            # on the field-access flights (slope 1: two tiles 0.16 off would make a 0.55 m step)


def tile_ramps(xs, ys, h, tol=0.3, fine=None):
    """Quadtree over the raster: a cell becomes one ramp when a single-axis linear ramp fits it. Each ramp runs
    edge to edge of its tile (not sample centre to sample centre, flat beyond): neighbouring tiles then meet
    at their shared edge instead of leaving a riser of slope x 1 m plus both fitting errors between them."""
    out = []
    dh = (xs[1] - xs[0]) / 2

    def beyond(i0, i1, j0, j1, axis, side):
        """Mean of the samples one cell outside the tile on `side` (-1 / +1) of `axis`; NaN at the raster's edge or a hole."""
        if axis == 'x':
            i = i0 - 1 if side < 0 else i1 + 1
            return float(np.mean(h[j0:j1 + 1, i])) if 0 <= i < len(xs) else np.nan
        j = j0 - 1 if side < 0 else j1 + 1
        return float(np.mean(h[j, i0:i1 + 1])) if 0 <= j < len(ys) else np.nan

    def floor_(v):
        return abs(v) < 0.01 or abs(v - FIELD_Z) < 0.01

    def ends(i0, i1, j0, j1, axis, ic, sl):
        """Heights at the tile's two edges along `axis` (ic = fitted height at the first sample, sl = rise to the
        last). An edge takes the height half a cell further along the tile's own slope when the surface carries
        on beyond it (so both tiles get about the same height at the shared edge), and the tile's own end sample
        otherwise: next to a wall, the rim or a level floor (cross-aisle, corridor, field), and on such a floor
        itself, which stays level right up to its edge."""
        n = (i1 - i0) if axis == 'x' else (j1 - j0)
        lo, hi = beyond(i0, i1, j0, j1, axis, -1), beyond(i0, i1, j0, j1, axis, 1)
        if np.any(np.abs(h[j0:j1 + 1, i0:i1 + 1]) < 0.01) or np.any(np.abs(h[j0:j1 + 1, i0:i1 + 1] - FIELD_Z) < 0.01):
            return ic, ic + sl
        if n == 0:                                    # one cell: slope from its neighbours
            dl, dh_ = ic - lo, hi - ic
            okl = np.isfinite(dl) and abs(dl) < 0.45 and not floor_(lo)
            okh = np.isfinite(dh_) and abs(dh_) < 0.45 and not floor_(hi)
            m = (dl + dh_) / 2 if okl and okh else dl if okl else dh_ if okh else 0.0
            return (ic - m / 2 if okl else ic), (ic + m / 2 if okh else ic)
        m = sl / n                                    # rise per cell
        e0 = ic - m / 2 if np.isfinite(lo) and not floor_(lo) and abs(lo - (ic - m)) <= 0.3 else ic
        e1 = ic + sl + m / 2 if np.isfinite(hi) and not floor_(hi) and abs(hi - (ic + sl + m)) <= 0.3 else ic + sl
        return e0, e1

    def emit(i0, i1, j0, j1, axis, ic, sl):
        h0, h1 = ends(i0, i1, j0, j1, axis, ic, sl)
        a = (xs[i0], xs[i1]) if axis == 'x' else (ys[j0], ys[j1])
        # a ramp is flat outside a0..a1: an edge that keeps its end sample's height starts its slope at that sample
        a0 = a[0] - dh if h0 != ic or i0 == i1 and j0 == j1 else a[0]
        a1 = a[1] + dh if h1 != ic + sl or i0 == i1 and j0 == j1 else a[1]
        put((xs[i0] - dh, xs[i1] + dh, ys[j0] - dh, ys[j1] + dh, axis, a0, round(float(h0), 2), a1, round(float(h1), 2)), i0, i1, j0, j1)

    def put(t, i0, i1, j0, j1):
        """Keep tile t if it lies within TILE_ERR of the surface at every fine sample of its rows; else split it
        (a single cell: its own 0.25 m tiles). Seams between row tiles then stay well under a step."""
        if fine is not None:
            blk = fine[j0:j1 + 1, i0:i1 + 1]
            a = (xs[i0:i1 + 1][:, None] + _o[None, :] * STEP)[None, :, None, :] if t[4] == 'x' else (ys[j0:j1 + 1][:, None] + _o[None, :] * STEP)[:, None, :, None]
            tt = np.ones_like(a) if t[7] == t[5] else np.clip((a - t[5]) / (t[7] - t[5]), 0, 1)
            with np.errstate(invalid='ignore'):
                rows = np.isfinite(blk) & ~((np.abs(blk) < 0.01) | (np.abs(blk - FIELD_Z) < 0.01))
                err = np.abs(blk - (t[6] + (t[8] - t[6]) * tt))[rows]
            if err.size and float(err.max()) > (STAIR_ERR if STAIR4[j0:j1 + 1, i0:i1 + 1].any() else TILE_ERR) and not (abs(t[6]) < 0.01 and abs(t[8]) < 0.01) and not (abs(t[6] - FIELD_Z) < 0.01 and abs(t[8] - FIELD_Z) < 0.01):
                if max(i1 - i0, j1 - j0) > 0:
                    return split(i0, i1, j0, j1)
                return out.extend(fine_ramps(i0, j0))
        out.append(t)

    def fit(i0, i1, j0, j1):
        c = h[j0:j1 + 1, i0:i1 + 1]
        nan = np.isnan(c)
        if nan.all():
            return
        size = max(i1 - i0, j1 - j0)
        if nan.any():
            if size > 0:
                return split(i0, i1, j0, j1)
            if nan.sum() > c.size / 2:
                return
            c = np.where(nan, np.nanmean(c), c)
        # never one ramp across a drop: a tile holding both a level floor (corridor, concourse, field) and rows
        # well above / below it is split down to cells (a 2-cell tile would otherwise fit a 5 m slide exactly)
        fl = (np.abs(c) < 0.01) | (np.abs(c - FIELD_Z) < 0.01)
        if size > 0 and fl.any() and not fl.all() and float(c.max() - c.min()) > 0.45:
            return split(i0, i1, j0, j1)
        gx = np.mean(c[:, -1] - c[:, 0]) if i1 > i0 else 0.0
        gy = np.mean(c[-1, :] - c[0, :]) if j1 > j0 else 0.0
        if size == 0 and fine is not None:        # one cell: a 1 m ramp fitted to its own 4 x 4 fine samples
            cm, d = float(c.mean()), fine[j0, i0]
            x0_, y0_ = xs[i0] - dh, ys[j0] - dh
            if abs(cm) < 0.01 or abs(cm - FIELD_Z) < 0.01:
                # a floor cell that also holds part of the next row (one riser up or down, e.g. the back edge of the
                # cross-aisle): a gentle ramp over the cell instead of a level tile, so the row after it is one step
                # away, not two. Not round the wells (refined there), never across a real drop.
                fin = np.isfinite(d)
                dev = np.abs(d[fin] - cm)
                if fin.all() and 0.01 < float(dev.max()) <= 0.46 and not NEAR4[j0, i0].any():
                    best = None
                    for axis, ax_ in (('x', 0), ('y', 1)):
                        m_, c_ = np.polyfit(np.arange(d.shape[1 - ax_]), d.mean(axis=ax_), 1)
                        if best is None or abs(m_) > abs(best[1]):
                            best = (axis, float(m_), float(c_))
                    axis, m_, c_ = best
                    pr = c_ + m_ * np.arange(len(d))
                    if float(np.abs(d - (pr[None, :] if axis == 'x' else pr[:, None])).max()) <= 0.22:
                        e0 = x0_ if axis == 'x' else y0_
                        return out.append((x0_, x0_ + 2 * dh, y0_, y0_ + 2 * dh, axis, e0, round(c_ - 0.5 * m_, 2), e0 + 2 * dh, round(c_ + (len(d) - 0.5) * m_, 2)))
                return out.append((x0_, x0_ + 2 * dh, y0_, y0_ + 2 * dh, 'x', x0_, round(cm, 2), x0_ + 2 * dh, round(cm, 2)))
            with np.errstate(invalid='ignore'):
                good = np.isfinite(d) & ~((np.abs(d) < 0.01) | (np.abs(d - FIELD_Z) < 0.01)) & (np.abs(d - cm) < 0.6)
            best = None
            if good.sum() >= 4:
                dm = np.where(good, d, np.nan)
                for axis, ax_ in (('x', 0), ('y', 1)):
                    cnt = good.sum(axis=ax_)
                    idx = np.nonzero(cnt)[0]
                    if len(idx) >= 2:
                        prof = np.nansum(dm, axis=ax_)[idx] / cnt[idx]
                        m_, c_ = np.polyfit(idx, prof, 1)
                        if best is None or abs(m_) > abs(best[1]):
                            best = (axis, float(m_), float(c_))
            if best is None:
                best = ('x', 0.0, cm)
            axis, m_, c_ = best
            e0 = x0_ if axis == 'x' else y0_
            return put((x0_, x0_ + 2 * dh, y0_, y0_ + 2 * dh, axis, e0, round(c_ - 0.5 * m_, 2), e0 + 2 * dh, round(c_ + (len(d) - 0.5) * m_, 2)), i0, i1, j0, j1)
        if size == 0:                             # one cell: a 1 m ramp along its steeper direction
            cm = float(c.mean())
            rx, ry = ends(i0, i1, j0, j1, 'x', cm, 0.0), ends(i0, i1, j0, j1, 'y', cm, 0.0)
            return emit(i0, i1, j0, j1, 'x' if abs(rx[1] - rx[0]) >= abs(ry[1] - ry[0]) else 'y', cm, 0.0)
        if abs(gx) >= abs(gy):
            prof = c.mean(axis=0)
            if i1 > i0:
                A = np.vstack([np.linspace(0, 1, i1 - i0 + 1), np.ones(i1 - i0 + 1)]).T
                sl, ic = np.linalg.lstsq(A, prof, rcond=None)[0]
            else:
                sl, ic = 0.0, prof.mean()
            pred = ic + sl * np.linspace(0, 1, i1 - i0 + 1)[None, :]
            axis, a0, a1 = 'x', xs[i0], xs[i1]
        else:
            prof = c.mean(axis=1)
            A = np.vstack([np.linspace(0, 1, j1 - j0 + 1), np.ones(j1 - j0 + 1)]).T
            sl, ic = np.linalg.lstsq(A, prof, rcond=None)[0]
            pred = ic + sl * np.linspace(0, 1, j1 - j0 + 1)[:, None]
            axis, a0, a1 = 'y', ys[j0], ys[j1]
        err = np.abs(c - pred).max()
        if err > tol and size > 0:
            return split(i0, i1, j0, j1)
        emit(i0, i1, j0, j1, axis, float(ic), float(sl))

    def split(i0, i1, j0, j1):
        im, jm = (i0 + i1) // 2, (j0 + j1) // 2
        for a, c_ in ((i0, im), (im + 1, i1)):
            for e, g in ((j0, jm), (jm + 1, j1)):
                if a <= c_ and e <= g:
                    fit(a, c_, e, g)

    T = 16
    for j in range(0, len(ys), T):
        for i in range(0, len(xs), T):
            fit(i, min(i + T - 1, len(xs) - 1), j, min(j + T - 1, len(ys) - 1))
    return out


fp = [cpt(1.0, -math.pi + 2 * math.pi * i / 64) for i in range(64)]
STEP = 1.0
xs = np.arange(min(p[0] for p in fp) - 2, max(p[0] for p in fp) + 2, STEP)
ys = np.arange(min(p[1] for p in fp) - 2, max(p[1] for p in fp) + 2, STEP)
HF, _, _, _ = height_field(xs, ys)
# refined cells: 4 x 4 samples per 1 m cell; a cell near a well whose samples mix floor and rows is tiled at 0.25 m
SUB = 4
_o = (np.arange(SUB) + 0.5) / SUB - 0.5
HF4, NEAR4, WELL4, STAIR4 = height_field((xs[:, None] + _o[None, :] * STEP).ravel(), (ys[:, None] + _o[None, :] * STEP).ravel())
HF4 = HF4.reshape(len(ys), SUB, len(xs), SUB).transpose(0, 2, 1, 3)
NEAR4 = NEAR4.reshape(len(ys), SUB, len(xs), SUB).transpose(0, 2, 1, 3)
WELL4 = WELL4.reshape(len(ys), SUB, len(xs), SUB).transpose(0, 2, 1, 3)
STAIR4 = STAIR4.reshape(len(ys), SUB, len(xs), SUB).transpose(0, 2, 1, 3).any(axis=(2, 3))     # cells holding part of a field-access flight


def _floor4(c):
    return (np.abs(c) < 0.01) | (np.abs(c - FIELD_Z) < 0.01)


_fl = _floor4(HF4)
with np.errstate(invalid='ignore'):
    REFINE = NEAR4.any(axis=(2, 3)) & np.isfinite(HF4).all(axis=(2, 3)) & _fl.any(axis=(2, 3)) & ~_fl.all(axis=(2, 3)) & \
        (HF4.max(axis=(2, 3)) - HF4.min(axis=(2, 3)) > np.where((WELL4 & (HF4 > 0.01).any(axis=(2, 3))[..., None, None]).any(axis=(2, 3)) | STAIR4, 0.1, 0.45))
HF[REFINE] = np.nan                              # the 1 m tiling leaves these cells out


def fine_ramps(i, j):
    """Tiles of one refined cell (k-d split of its 4 x 4 samples): level floor rectangles and row pieces."""
    c, q = HF4[j, i], STEP / SUB
    x00, y00 = xs[i] - STEP / 2, ys[j] - STEP / 2
    out = []

    def put(i0, i1, j0, j1, axis, h0, h1):
        a = (x00 + (i0 + 0.5) * q, x00 + (i1 + 0.5) * q) if axis == 'x' else (y00 + (j0 + 0.5) * q, y00 + (j1 + 0.5) * q)
        out.append((x00 + i0 * q, x00 + (i1 + 1) * q, y00 + j0 * q, y00 + (j1 + 1) * q, axis, a[0], round(float(h0), 2), a[1], round(float(h1), 2)))

    def fit(i0, i1, j0, j1):
        d = c[j0:j1 + 1, i0:i1 + 1]
        fl = _floor4(d)
        if fl.all() and np.ptp(d) < 0.01:
            return put(i0, i1, j0, j1, 'x', d[0, 0], d[0, 0])
        if not fl.any():
            px, py = d.mean(axis=0), d.mean(axis=1)
            for axis, prof, pred in (('x', px, np.broadcast_to(px[None, :], d.shape)), ('y', py, np.broadcast_to(py[:, None], d.shape))):
                lin = np.linspace(prof[0], prof[-1], len(prof))
                pr = np.broadcast_to(lin[None, :] if axis == 'x' else lin[:, None], d.shape)
                if np.abs(d - pr).max() <= 0.08:
                    return put(i0, i1, j0, j1, axis, prof[0], prof[-1])
        if i1 - i0 >= j1 - j0:
            im = (i0 + i1) // 2
            fit(i0, im, j0, j1); fit(im + 1, i1, j0, j1)
        else:
            jm = (j0 + j1) // 2
            fit(i0, i1, j0, jm); fit(i0, i1, jm + 1, j1)
    fit(0, SUB - 1, 0, SUB - 1)
    return out


for r in tile_ramps(xs, ys, HF, tol=0.12, fine=HF4):
    b.ramp(*r)
_nc = len(b.ramps)
for j, i in zip(*np.nonzero(REFINE)):
    for r in fine_ramps(i, j):
        b.ramp(*r)
print('rose_bowl: %d ramps (%d of 1 m tiling, %d in %d refined cells)' % (len(b.ramps), _nc, len(b.ramps) - _nc, int(REFINE.sum())))

# colliders: parapet ring along the rim (gaps at the tunnel corridors), tunnel corridor walls up to the
# tunnel roof, the columns
for (t0, t1, kind, bay) in SLOTS:
    if kind == 'T':
        for th in (t0, t1):
            ss = np.linspace(S[PR + 1], 1.0, 7)
            for sa, sb in zip(ss, ss[1:]):
                p, q = cpt(sa, th), cpt(sb, th)
                b.solid(min(p[0], q[0]) - 0.15, max(p[0], q[0]) + 0.15, min(p[1], q[1]) - 0.15, max(p[1], q[1]) + 0.15, 3.4)
        continue
    ths = np.linspace(t0, t1, max(2, int((t1 - t0) / 0.03) + 1))
    for ta, tb in zip(ths, ths[1:]):
        p, q = cpt(1.0, ta), cpt(1.0, tb)
        b.solid(min(p[0], q[0]) - 0.2, max(p[0], q[0]) + 0.2, min(p[1], q[1]) - 0.2, max(p[1], q[1]) + 0.2, PARA)
for (x, y) in COLS:
    b.solid(x - 0.55, x + 0.55, y - 0.55, y + 0.55, ZC)


# --- oriented collision and the second walkable layer (optional manifest fields, see the header) -----------
def G2(p):
    """Blender XY -> game [x, z]."""
    return [round(p[0], 2), round(-p[1], 2)]


WALLS = []


def wall(kind, p, q, thickness, base, top):
    WALLS.append(dict(a=G2(p), b=G2(q), thickness=thickness, base=round(base, 2), top=round(top, 2), kind=kind))


def _off(p, q, toward, d):
    """Segment p-q moved d sideways, toward the point `toward`."""
    tx, ty = q[0] - p[0], q[1] - p[1]
    L_ = math.hypot(tx, ty)
    nx, ny = -ty / L_, tx / L_
    if (toward[0] - p[0]) * nx + (toward[1] - p[1]) * ny < 0:
        nx, ny = -nx, -ny
    return (p[0] + nx * d, p[1] + ny * d), (q[0] + nx * d, q[1] + ny * d)


TUNNELS, DECKS = [], []
DECK_RING = [IW - DECK_LAP, 52, 64, NR]      # the ring of upper rows over the concourse, as three stretches per slot
SP = 1.0 + 0.225 / 62.0                      # centre line of the rim parapet (inner face on s = 1, fascia outside)


def deck(ring, ha, hb, under):
    DECKS.append(dict(ring=[G2(p) for p in ring], y=[round(ha, 2), round(ha, 2), round(hb, 2), round(hb, 2)], under=round(under, 2)))


for (t0, t1, kind, bay) in SLOTS:
    if kind == 'T':
        tm = (t0 + t1) / 2
        for th in (t0, t1):
            for k in range(PR + 1, PR + 1 + PC, 2):                     # cheek walls of the open well (0.3 m, inside the slot)
                p, q = _off(cpt(S[k], th), cpt(S[k + 2], th), cpt(S[k + 1], tm), 0.15)
                wall('tunnel', p, q, 0.3, 0.0, zr(k + 1) + 1.0)
            wall('tunnel', cpt(sp1, th), cpt(S[IW], th), 0.3, 0.0, TUN_H)   # side walls of the roofed tunnel
        wall('headwall', cpt(sp1, t0), cpt(sp1, t1), 0.2, TUN_H, zr(PR + 1 + PC) + HEAD_H)
        a_, c_ = cpt(S[PR + 1], tm), cpt(1.0, tm)
        # clear width between the faces of the cheek walls at the corridor's narrowest (its cross-aisle end)
        ea, eb = cpt(S[PR + 1], t0), cpt(S[PR + 1], t1)
        ax_ = (c_[0] - a_[0], c_[1] - a_[1]); al_ = math.hypot(*ax_)
        clear = abs((eb[0] - ea[0]) * -ax_[1] + (eb[1] - ea[1]) * ax_[0]) / al_ - 0.6
        u_, v_ = cuv(1.0, tm)
        under = u_ < PU_FRONT + 8 and PV0 - CORE_W < v_ < PV1 + CORE_W
        TUNNELS.append(dict(id=bay, gate=int(gate_no(bay)), a=G2(a_), b=G2(c_), width=round(clear - 0.005, 2), open=True,
                            note='runs out under the Terry Donahue Pavilion (arcade %.1f m clear)' % ARC_H if under else ''))
        # the rows over the roofed tunnel, from the head wall to where the ring of upper decks takes over: one sloping
        # quad reaching DECK_FLANK over the rows on both sides of the slot
        # (one row past the ring's first row: the two chords at a shared row would leave a sliver of a gap between them)
        sa, sb = sp1, S[DECK_RING[0] + 1]
        fa, fb = DECK_FLANK / mpr(sa), DECK_FLANK / mpr(sb)
        deck([cpt(sa, t0 - fa), cpt(sa, t1 + fa), cpt(sb, t1 + fb), cpt(sb, t0 - fb)], zr(PR + 1 + PC) - R / 2, zr(DECK_RING[0] + 1) - R / 2, TUN_H)
    # the upper rows over the concourse (and, in a tunnel's slot, over the corridor): the slot's own quads, as built
    for ka, kb in zip(DECK_RING, DECK_RING[1:]):
        sa, sb = S[ka], S[kb]
        deck([cpt(sa, t0), cpt(sa, t1), cpt(sb, t1), cpt(sb, t0)], zr(ka) - R / 2, zr(kb) - R / 2,
             (TUN_H if kind == 'T' else ZI) if ka < IW else zr(ka) - SLAB)
    # the concourse's inner wall under row IW + 1 (a lintel over each tunnel)
    wall('concourse', cpt(SI, t0), cpt(SI, t1), 0.3, TUN_H if kind == 'T' else 0.0, ZI)
    # south end: the Court of Champions wall across the concourse, the tunnels walled through to it
    u_, v_ = cuv(SCW, (t0 + t1) / 2)
    if not (v_ > 0 or abs(u_) > 31):
        for (ta, tb, port) in court_pieces(t0, t1):                      # the main portal: a lintel from PORT_H
            wall('court', cpt(SCW, ta), cpt(SCW, tb), 0.3, PORT_H if port else 3.4 if kind == 'T' else 0.0, ZW)
        if kind == 'T' and bay != 0:
            for th in (t0, t1):
                wall('tunnel', cpt(S[IW], th), cpt(SCW, th), 0.3, 0.0, 3.4)
        elif kind == 'T':                                                # the vestibule's splayed walls
            for (p, q) in SPLAY:
                wall('tunnel', p, q, 0.3, 0.0, PORT_H)
    n_ = 2 if kind == 'T' else max(2, int((t1 - t0) / 0.03) + 1)
    ths = np.linspace(t0, t1, n_ + 1 if kind == 'T' else n_)
    for ta, tb in zip(ths, ths[1:]):                                     # rim parapet: continuous, the corridors pass beneath
        wall('parapet', cpt(SP, ta), cpt(SP, tb), 0.45, FASCIA0, PARA)
for (p, q) in FENCE_RUNS:
    wall('fence', p, q, 0.1, 0.0, 2.4)
for (t0, t1) in PT_SLOT:                                                 # players' tunnel: rails along the cut
    tm = (t0 + t1) / 2
    for th in (t0, t1):
        p, q = cpt(0.0, th), cpt(S[PT_ROWS], th)
        wall('fieldtunnel', p, q, 0.2, FIELD_Z, zr(PT_ROWS - 1) + 1.0)
        beam(B, (*p, zr(0) + 0.95), (*q, zr(PT_ROWS - 1) + 0.95), 0.06, 0.06, 'metal')
    wall('fieldtunnel', cpt(S[PT_ROWS], t0), cpt(S[PT_ROWS], t1), 0.2, FIELD_Z + PT_H, zr(PT_ROWS) + 1.0)     # the lintel
    wall('door', cpt(S[PT_ROWS], t0), cpt(S[PT_ROWS], t1), 0.2, FIELD_Z, FIELD_Z + PT_H)                     # the closed doors under it
    beam(B, P3(S[PT_ROWS], t0, zr(PT_ROWS) + 0.95), P3(S[PT_ROWS], t1, zr(PT_ROWS) + 0.95), 0.06, 0.06, 'metal')
for (p, q) in RAILS:                                                     # the Field Club's glass rail (aisles open)
    wall('rail', p, q, 0.1, ZRAIL - 0.3, ZRAIL + 1.05)


def _area(bays, rows):
    """Plan of the seats of `bays` from the field wall to the front of row `rows` + 1 (game [x, z] ring), the angle
    range it spans, and a walkable spot in a seat slot near its middle on row rows // 2 (x, z, height)."""
    sl = [x for x in SLOTS if x[3] in bays]
    ths = [(t0 - 2 * math.pi if t0 > math.pi else t0, t1 - 2 * math.pi if t1 > math.pi else t1) for (t0, t1, _k, _b) in sl]
    ta, tb = min(t for t, _ in ths), max(t for _, t in ths)
    n_ = 24
    ring = [cpt(0.0, ta + (tb - ta) * i / n_) for i in range(n_ + 1)] + [cpt(S[rows], tb - (tb - ta) * i / n_) for i in range(n_ + 1)]
    mid = (ta + tb) / 2
    seat = min((x for x in sl if x[2] == 'S'), key=lambda x: abs(((x[0] + x[1]) / 2 - (2 * math.pi if x[0] > math.pi else 0.0)) - mid))
    k = rows // 2
    th = (seat[0] + seat[1]) / 2
    return [G2(p) for p in ring], (ta, tb), G2(cpt((S[k] + S[k + 1]) / 2, th)), zr(k)


DEN_RING, DEN_TH, DEN_AT, DEN_Y = _area(STUDENT_BAYS, STUDENT_ROWS)
CLUB_RING, CLUB_TH, CLUB_AT, CLUB_Y = _area(CLUB_BAYS, CLUB_ROWS)
PLACES = [
    dict(id='student-section', name='UCLA Student Section', kind='section', pos=DEN_AT, y=round(DEN_Y, 2), ring=DEN_RING,
         rows=[1, STUDENT_ROWS], gates=[int(gate_no(j)) for j in STUDENT_BAYS] + [int(gate_no(STUDENT_BAYS[-1] + 1))],
         note='The Den: east lower bowl behind the visiting bench, rows 1 to %d. Blue and gold seats.' % STUDENT_ROWS),
    dict(id='field-club', name='Field Club', kind='club', pos=CLUB_AT, y=round(CLUB_Y, 2), ring=CLUB_RING,
         rows=[1, CLUB_ROWS], gates=sorted(int(gate_no(j)) for j in CLUB_BAYS),
         note='South end zone premium seats, rows 1 to %d, behind a glass rail. Reached down the aisles.' % CLUB_ROWS),
    dict(id='mascot-spot', name='Bruin mascots sideline spot', kind='sideline', pos=G2(W(*MASCOT_UV)), y=FIELD_Z, ring=[],
         note='Kept clear on the east apron in front of the student section (gold outline on the turf).'),
]


def _apron(margin=3.0):
    """Everything inside the fence, and the south plaza, each grown by `margin` (local u, v -> game)."""
    sf = FS + margin / 62.0
    ring = [cuv(sf, -math.pi + 2 * math.pi * i / 112) for i in range(112)]      # west -> south -> east -> north
    um, vb = 34.0 + margin, VS - 48.0 - margin

    def v_at(u):                              # the ring's south crossing of local u
        lo, hi = (-math.pi, -math.pi / 2) if u < 0 else (-math.pi / 2, 0.0)
        for _ in range(40):
            m = (lo + hi) / 2
            if cuv(sf, m)[0] < u:             # u grows along the ring on both sides of the south axis
                lo = m
            else:
                hi = m
        return cuv(sf, (lo + hi) / 2)[1]
    out, done = [], False
    for (u, v) in ring:
        if v < 0 and abs(u) < um:
            if not done:
                out += [(-um, v_at(-um)), (-um, vb), (um, vb), (um, v_at(um))]
                done = True
            continue
        out.append((u, v))
    return [G2(W(u, v)) for (u, v) in out]


EXTRAS = dict(
    frame=dict(note='game zone coordinates: x east, z south (Blender X, -Y); heights above the stadium ground (y 0). '
                    'Local frame: p = centre + u*U + v*V, u across the field (~east), v along it (~north, 7.3 deg west of north)',
               zone='rosebowl', centre=G2((CX, CY)), u=[EU[0], -EU[1]], v=[EV[0], -EV[1]], ground=0.0, field=FIELD_Z,
               rim=round(Z_RIM, 2), parapet=round(PARA, 2), crossAisle=0.0, tunnelClear=TUN_H, concourse=0.0,
               concourseClear=round(ZI, 2), headRoom=round(Z_UNDER - (zr(NR) - R / 2), 2)),
    walls=WALLS,
    blocks=[dict(ring=[G2(p) for p in ring], base=round(z0, 2), top=round(z1, 2), kind='pavilion', name=nm) for (nm, ring, z0, z1) in BLOCKS],
    decks=DECKS,
    tunnels=TUNNELS,
    gates=[dict(name=nm, a=G2(p), b=G2(q)) for (nm, p, q) in GATES],
    apron=_apron(),
    access=[dict(kind='steps', id=bay, a=G2(pa), b=G2(pb), width=round(w_, 2), rise=round(Z0 - FIELD_Z, 2), steps=GATE_N,
                 note='field access (estimate): %d risers of %.2f m from the field (a) up to row 1 (b)' % (GATE_N, GATE_RISE))
            for (bay, pa, pb, w_) in ACCESS] +
           [dict(kind='door', id=PT_BAY, a=G2(cpt(-0.02, (PT_SLOT[0][0] + PT_SLOT[0][1]) / 2)),
                 b=G2(cpt(S[PT_ROWS], (PT_SLOT[0][0] + PT_SLOT[0][1]) / 2)), width=round(math.hypot(PT_DOOR[1][0] - PT_DOOR[0][0], PT_DOOR[1][1] - PT_DOOR[0][1]), 2),
                 open=False, note="players' tunnel: a cut at field level from the field (a) to closed doors (b); no route beyond")],
    places=PLACES,
    approach=dict(note='main approach: straight north from the south plaza (from) / the shuttle stop through the portal '
                       '(a-b in the court wall, `height` clear) and its vestibule into tunnel `tunnel`, to the cross-aisle',
                  **{'from': G2(W(0.0, VS - 31.0))}, a=G2(cpt(SCW, TH_PW)), b=G2(cpt(SCW, TH_PE)), height=PORT_H, tunnel=0),
)
import sitekit  # noqa: E402
sitekit.manifest_extras(b, **EXTRAS)
print('rose_bowl: %d walls, %d blocks, %d decks, %d tunnels, %d gates, apron %d pts' % (
    len(WALLS), len(EXTRAS['blocks']), len(DECKS), len(TUNNELS), len(GATES), len(EXTRAS['apron'])))


# --- review renders and the AO bake need a ground with the bowl cut out of it -------------------------------
def _holed_ground(name, z, pad=420.0):
    import bpy
    ring = [cpt(S[IW] + 0.01, -math.pi + 2 * math.pi * i / 96) for i in range(96)]
    xs_ = [p[0] for p in ring]; ys_ = [p[1] for p in ring]
    sq = [(min(xs_) - pad, min(ys_) - pad), (max(xs_) + pad, min(ys_) - pad), (max(xs_) + pad, max(ys_) + pad), (min(xs_) - pad, max(ys_) + pad)]
    loops = [sq, ring[::-1]]
    verts = [(p[0], p[1], z) for L in loops for p in L]
    tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in L] for L in loops])
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], [tuple(t) for t in tris])
    for poly in me.polygons:
        if poly.normal.z < 0:
            poly.flip()
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _review_ground():
    import bpy
    ob = _holed_ground('review_ground', -0.02)
    m = bpy.data.materials.new('review_grass')
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (0.06, 0.11, 0.035, 1)
    bsdf.inputs['Roughness'].default_value = 0.95
    ob.data.materials.append(m)


_review_ground()


def _patch_bake_ao():
    """pipeline.bake_ao lays a full ground plane at z=0 for the bake, which would roof over the sunk bowl
    and darken it. Same bake, but the ground is the review ground above (the bowl cut out of it)."""
    import time
    import bpy
    from ucla_arch import pipeline

    def bake_ao(objs, name, size=4096, samples=96, distance=4.0):
        t0 = time.time()
        sc = bpy.context.scene
        vl = bpy.context.view_layer
        for o in objs:
            lm = o.data.uv_layers.new(name='Lightmap')
            o.data.uv_layers['UVMap'].active_render = True
            o.data.uv_layers.active = lm
        for o in sc.objects:
            o.select_set(o in objs)
        vl.objects.active = objs[0]
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0015, area_weight=0.0,
                                 correct_aspect=True, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        img = bpy.data.images.new(name + '_ao', size, size, alpha=False)
        img.colorspace_settings.name = 'Non-Color'
        group = bpy.data.node_groups.get('glTF Material Output') or bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        if 'Occlusion' not in [i.name for i in group.interface.items_tree]:
            group.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
        used = {m for o in objs for m in o.data.materials}
        for m in used:
            nt = m.node_tree
            uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'Lightmap'; uvn.location = (-900, -500)
            tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = img; tn.location = (-700, -500)
            nt.links.new(uvn.outputs['UV'], tn.inputs['Vector'])
            sep = nt.nodes.new('ShaderNodeSeparateColor'); sep.location = (-450, -500)
            nt.links.new(tn.outputs['Color'], sep.inputs['Color'])
            gn = nt.nodes.new('ShaderNodeGroup'); gn.node_tree = group; gn.location = (-250, -500)
            nt.links.new(sep.outputs['Red'], gn.inputs['Occlusion'])
            nt.nodes.active = tn
        prev_engine = sc.render.engine
        sc.render.engine = 'CYCLES'
        sc.cycles.device = 'CPU'
        sc.cycles.samples = samples
        if os.environ.get('ARCH_DENOISE', '1') == '0':
            sc.cycles.use_denoising = False       # distro Blender has no OpenImageDenoise: the bake would write nothing
        if sc.world is None:
            sc.world = bpy.data.worlds.new('World')
        sc.world.light_settings.distance = distance
        bpy.ops.object.bake(type='AO', margin=6, margin_type='EXTEND', target='IMAGE_TEXTURES')
        px = np.empty(size * size * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        a = px.reshape(size, size, 4)[..., 0]
        print('ao raw: min %.3f mean %.3f max %.3f std %.3f, %.1f %% of texels below 0.9' % (a.min(), a.mean(), a.max(), a.std(), 100.0 * float((a < 0.9).mean())))
        if float(a.std()) < 0.01:
            raise SystemExit('ao bake is blank (std %.4f): nothing was baked' % float(a.std()))
        blur = sum(np.roll(np.roll(a, dy, 0), dx, 1) for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9.0
        a = np.clip(0.18 + 0.82 * blur, 0, 1)
        px4 = np.repeat(a[..., None], 4, axis=2); px4[..., 3] = 1.0
        img.pixels.foreach_set(px4.ravel())
        img.filepath_raw = os.path.join(bpy.app.tempdir or '/tmp', name + '_ao.png'); img.file_format = 'PNG'; img.save()
        sc.render.engine = prev_engine
        print('ao baked %dpx in %.1fs (holed ground)' % (size, time.time() - t0))
    pipeline.bake_ao = bake_ao


_patch_bake_ao()


# --- Blender 4.0 compatibility for the export (as in drake_stadium.py) --------------------------------------
def _patch_export_for_blender_40():
    import bpy
    from ucla_arch import pipeline
    if bpy.app.version >= (4, 1, 0):
        return
    orig = bpy.ops.export_scene.gltf

    def export_glb(objs, path, baked_ao=True):
        import time
        t0 = time.time()
        for o in bpy.context.scene.objects:
            o.select_set(o in objs)
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        orig(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
             export_image_format='WEBP', export_image_quality=80, export_colors=not baked_ao,
             export_materials='EXPORT', export_cameras=False, export_lights=False,
             export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
             export_draco_position_quantization=16, export_draco_normal_quantization=10,
             export_draco_texcoord_quantization=16)
        mb = os.path.getsize(path) / 1e6
        print('exported %s (%.2f MB) in %.1fs' % (path, mb, time.time() - t0))
        return mb
    pipeline.export_glb = export_glb


_patch_export_for_blender_40()
