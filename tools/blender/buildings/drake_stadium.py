"""Drake Stadium (1969): UCLA's track-and-field stadium, as a ucla_arch spec.

Betsy & Rafer Johnson Track (nine-lane 400 m), Marshall Field (soccer infield), the big concrete west
grandstand with its press box, low aluminium bleachers along the east straight, scoreboard, light
poles, perimeter fence and entry gates.

Measured from the OSM footprint way/665447306 and the mapped track (relation/7672317), pitch
(way/232480963) and jump pits (way/1350369637..46); see data/arch/drake_stadium/refs/notes.json.
The track's curves fit circles of outer radius ~51.4 m centred 71.4 m apart (a broad-curve 400 m
track): with 9 x 1.22 m lanes the inner radius is 40.4 m and the inside lap ~399 m.

The kit is a Romanesque facade vocabulary, so almost everything here is hand-built with
ucla_arch.geom primitives (tiered seating, track bands, line markings, bleachers, light towers).

Dec 2026 pass ("open with seats"; the track is BLUE). References: data/arch/drake_stadium/refs/notes.json.
  * track: light blue lanes, darker blue D-zones / north apron, white lane lines (2024 photo); finish line at the
    south end of the west (home) straight, 100 m / 110 m starts on the north chute, staggered 400 m and 200 m
    starts, 4 x 100 m exchange-zone marks (yellow), lane numbers at the finish and at the 100 m start.
  * west stand: 34 rows of backless cream bench planks on pedestals (as in the 2007 / 2008 / 2024 photos), seat
    marks every 0.46 m, 8 aisles with centre handrails, section number plates on the top panels (estimate).
  * east side: three aluminium bleacher units (2007 photo) with aisles, side and back guard rails.
  * the game seats the stadium on a pad 2.02 m up (terrain bases), ~2.5 m above the lidar ground east and south-east
    of the footprint, and leaves a trench in the terrain behind the stand's back wall. The model therefore brings:
    a paved terrace with a retaining wall under the east bleachers (they stand outside the OSM footprint), a skirt
    down the footprint's perimeter, a paved slab sloping down to the real ground outside each gate (walkable strips
    of the same plane), a shelf at concourse level behind the back wall out to where the hill reaches it, fences
    that climb the banks at the stand's ends, and its ground surfaces lifted GZ over the pad so the sports-sites
    paint of the ground layer stays hidden under them.
  * walking: floor strips clipped to the footprint (the old single rectangle hung in the air outside the fence),
    row treads per section so the aisle stairs answer in the aisles (the old whole-row treads made the first aisle
    step 0.95 m), aisle ramps through the half steps, fences / rails / back parapet as oriented `walls`.

Build / export (distro Blender 4.0, no OpenImageDenoise; from tools/blender):
  ARCH_DENOISE=0 ./arch build buildings/drake_stadium.py --engine cycles --export
  node draco_glb.cjs ../../client/public/models/drake_stadium.glb
  python3 buildings/_drake_walk.py          (walk check of the manifest with the game's rules)

MANIFEST (client/src/world/landmarks/drake_stadium.json). Game zone coordinates (x east, z south = -Blender Y),
heights in metres above the building's base (terrain bases: 2.02). `solids` and `ramps` are the kit's fields; with
>= 8 ramps the game treats the model as 'structural' (no footprint prism). Optional fields used:
  walls   [{a:[x,z], b:[x,z], thickness, base, top, kind}] read by the generic loader (world/landmarks.ts ->
          collider): kind 'fence' = every perimeter fence run (gates left open), 'rail' = bleacher side guards and
          the guard rails on the stepped ends of the west stand,
          'parapet' = the back wall of the top concourse along its real line (three openings onto the hill).
          NOTE: a landmark with `walls` is not put through world/structuralAccess.ts (no automatic sealing), so
          _drake_walk.py does that proof instead.
  gates   [{name, a:[x,z], b:[x,z]}] informational (the loader keeps them): the open gaps - 'main' (south-east,
          the OSM entrance), 'north', and three openings of the back parapet onto the hill ('hill-s/-m/-n').
  seats   [{a:[x,z], b:[x,z], n, y, h, facing:[x,z], yaw, stand, row, section}] NOT read by any loader yet (the
          integration session wires the sit interaction): one entry per bench segment (a row between two aisles).
          Seat k (0..n-1) is at a + (b - a) * (k + 0.5) / n, a point on the floor under the bench's FRONT edge
          (the convention of client/src/social/seats.ts Seat.pos); y = height of that floor (the row's tread) above
          the base, h = seat height above it; facing = unit vector towards the field, yaw = the same as a three.js
          rotation.y (0 = facing -z). 306 west + 72 east entries, ~12,500 seats (0.46 m each).
A side file data/arch/drake_stadium/walkcheck.json (regions / walk lines for _drake_walk.py) is written on export.
"""

import math

import numpy as np
from mathutils import Vector, geometry

from ucla_arch import *
from ucla_arch import geom, materials, textures
from ucla_arch.geom import box, beam, prism

b = Building('drake_stadium', osm='way/665447306')
B, G = b.B, b.G
UP = (0, 0, 1)


# --- materials (stadium-specific; brick/stone/paving/glass/metal come from the kit) ----------------
def _noise_tex(base, var, cells=24, seed=1, size=256):
    def make():
        n = textures.vnoise(size, size, cells, cells, 4, seed)
        col = (base[None, None, :] * (1.0 - var + 2 * var * n)[..., None])
        return textures._set(col)
    return make


def _turf_tex():
    W, H = 64, 512
    n = textures.vnoise(W, H, 8, 64, 4, 7)
    v = (np.arange(H) + 0.5) / H
    band = (v < 0.5).astype(float)[:, None]
    light = np.array((0.23, 0.42, 0.12)); dark = np.array((0.17, 0.33, 0.09))
    col = dark + (light - dark) * band[..., None]
    col = col * (0.9 + 0.2 * n)[..., None]
    return textures._set(col)


# Betsy & Rafer Johnson Track is BLUE (2024 photo: light blue lanes, darker blue D-zones, white lines)
materials.define('track', texture=_noise_tex(np.array((0.22, 0.44, 0.72)), 0.07, 64, 3), tile=(2.0, 2.0), rough=0.92)
materials.define('apron', texture=_noise_tex(np.array((0.15, 0.31, 0.57)), 0.07, 48, 4), tile=(2.0, 2.0), rough=0.92)
materials.define('turf', texture=_turf_tex, tile=(4.0, 18.0), rough=0.95)
materials.define('grass', texture=_noise_tex(np.array((0.20, 0.34, 0.11)), 0.18, 16, 5), tile=(6.0, 6.0), rough=0.95)
materials.define('concrete', texture=_noise_tex(np.array((0.76, 0.74, 0.69)), 0.07, 20, 6), tile=(3.0, 3.0), rough=0.9)
SEAT = 0.46                                # one seat on a bench (18 in)


def _bench_tex():
    """Cream bench plank seen from above: u across the plank (1 = front edge), v along it, 4 seats per repeat;
    a thin dark joint between seats and a small dark number plate at the front of each (the numerals themselves
    are below the texel size)."""
    W, H = 64, 512
    n = textures.vnoise(W, H, 8, 64, 3, 8)
    col = np.array((0.80, 0.76, 0.66))[None, None, :] * (0.93 + 0.14 * n)[..., None]
    grain = textures.vnoise(W, H, 32, 4, 2, 9)
    col = col * (0.96 + 0.08 * grain)[..., None]
    for k in range(4):
        v0 = k * H // 4
        col[v0:v0 + 3, :, :] *= 0.55                                  # joint / seat division
        c = v0 + H // 8
        col[c - 9:c + 9, W - 20:W - 6, :] = np.array((0.13, 0.20, 0.36))   # number plate
        col[c - 5:c + 5, W - 16:W - 10, :] = np.array((0.82, 0.82, 0.78))  # the numeral, as a pale blot
    return textures._set(col)


materials.define('bench', texture=_bench_tex, tile=(0.3, 4 * SEAT), rough=0.7)
materials.define('bench_edge', color=(0.70, 0.66, 0.56), rough=0.75)
materials.define('mark_y', color=(0.95, 0.80, 0.16), rough=0.8)
materials.define('line', color=(0.93, 0.93, 0.9), rough=0.8)
materials.define('alu', color=(0.74, 0.75, 0.76), metal=0.7, rough=0.38)
materials.define('sand', texture=_noise_tex(np.array((0.80, 0.69, 0.50)), 0.12, 32, 9), tile=(2.0, 2.0), rough=1.0)
materials.define('board', color=(0.08, 0.09, 0.1), rough=0.5)
materials.define('ucla_blue', color=(0.15, 0.41, 0.67), rough=0.6)
materials.define('ucla_gold', color=(0.95, 0.75, 0.15), rough=0.5)


def flat(acc, poly, z, mat):
    """Horizontal polygon (any winding) facing up."""
    poly = geom.ccw(poly)
    for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in poly]]):
        acc.oface([(poly[k][0], poly[k][1], z) for k in t], mat, UP)


def quad(acc, a, b_, c, d, mat, want, ao=1.0):
    acc.oface([a, b_, c, d], mat, want, ao)


# --- track geometry --------------------------------------------------------------------------------
CX, YS, YN = -393.0, 73.7, 145.1          # curve centres (south, north)
LANE, NL = 1.22, 9
RI = 40.4                                  # inside edge of lane 1
RO = RI + LANE * NL                        # 51.38
SEG = 48                                   # segments per half circle


def arc(cy, r, a0, a1, n=SEG):
    return [(CX + r * math.cos(a0 + (a1 - a0) * i / n), cy + r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


def band(acc, cy, r0, r1, a0, a1, z, mat, n=SEG):
    p0, p1 = arc(cy, r0, a0, a1, n), arc(cy, r1, a0, a1, n)
    for i in range(n):
        acc.oface([(*p0[i], z), (*p1[i], z), (*p1[i + 1], z), (*p0[i + 1], z)], mat, UP)


def rect(acc, x0, x1, y0, y1, z, mat):
    acc.oface([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], mat, UP)


# ground: the stadium bowl outside the track is grass
flat(G, b.footprint, 0.01, 'grass')

# infield turf (the whole inside of the oval), lanes, straights and their extensions (chutes)
inner = arc(YS, RI, math.pi, 2 * math.pi) + arc(YN, RI, 0, math.pi)
flat(G, inner, 0.02, 'turf')
band(G, YS, RI, RO, math.pi, 2 * math.pi, 0.03, 'track')
band(G, YN, RI, RO, 0, math.pi, 0.03, 'track')
rect(G, CX - RO, CX - RI, YS, YN, 0.03, 'track')
rect(G, CX + RI, CX + RO, YS, YN, 0.03, 'track')
WEST_CHUTE = (8.9, 199.4)                  # home straight runs on for the 100 m / 110 m hurdles starts
EAST_CHUTE = (37.8, 180.5)
rect(G, CX - RO, CX - RI, WEST_CHUTE[0], YS, 0.028, 'track')
rect(G, CX - RO, CX - RI, YN, WEST_CHUTE[1], 0.028, 'track')
rect(G, CX + RI, CX + RO, EAST_CHUTE[0], YS, 0.028, 'track')
rect(G, CX + RI, CX + RO, YN, EAST_CHUTE[1], 0.028, 'track')

# lane lines (10 lines, 5 cm), along the oval and the chutes; finish line + stagger ticks
LW = 0.05
for k in range(NL + 1):
    r = RI + k * LANE
    band(G, YS, r - LW, r + LW, math.pi, 2 * math.pi, 0.045, 'line')
    band(G, YN, r - LW, r + LW, 0, math.pi, 0.045, 'line')
    for x in (CX - r, CX + r):
        west = x < CX
        y0, y1 = (WEST_CHUTE if west else EAST_CHUTE)
        rect(G, x - LW, x + LW, y0, y1, 0.045, 'line')
# --- running lines. Runners go counter-clockwise (seen from above), so the west (home) straight is run
# southwards and the common finish is at its south end; 100 m / 110 m start on the north chute.
STRAIGHT = YN - YS


def lane_r(k):          # measure line of lane k (1 = inside)
    return RI + (k - 1) * LANE + (0.3 if k == 1 else 0.2)


def lane_len(k):
    return 2 * STRAIGHT + 2 * math.pi * lane_r(k)


def tick(k, d, mat='line', w=0.07, z=0.047):
    """A mark across lane k, d metres past the finish line along the lane's measure line."""
    rk = lane_r(k)
    d %= lane_len(k)
    r0, r1 = RI + (k - 1) * LANE + 0.05, RI + k * LANE - 0.05
    c1, c2 = math.pi * rk, math.pi * rk + STRAIGHT
    if d < c1 or c2 <= d < c2 + c1:
        cy, a = (YS, math.pi + d / rk) if d < c1 else (YN, (d - c2) / rk)
        da = w / 2 / rk
        G.oface([(CX + r * math.cos(t), cy + r * math.sin(t), z) for r, t in ((r0, a - da), (r1, a - da), (r1, a + da), (r0, a + da))], mat, UP)
    elif d < c2:
        y = YS + (d - c1)
        rect(G, CX + r0, CX + r1, y - w / 2, y + w / 2, z, mat)
    else:
        y = YN - (d - c2 - c1)
        rect(G, CX - r1, CX - r0, y - w / 2, y + w / 2, z, mat)


def flat_text(acc, txt, cx, cy, size, up, z, mat='line'):
    """Painted text lying on the ground, centred at (cx, cy); `up` = unit vector of the glyphs' top."""
    import bpy
    cu = bpy.data.curves.new('lbl', 'FONT')
    cu.body = txt; cu.size = size; cu.align_x = 'CENTER'; cu.fill_mode = 'FRONT'
    ob = bpy.data.objects.new('lbl', cu)
    bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = ob.evaluated_get(dg).to_mesh()
    vs = [v.co.copy() for v in me.vertices]
    rx, ry = up[1], -up[0]                       # glyph +x
    for poly in me.polygons:
        acc.oface([(cx + vs[i].x * rx + (vs[i].y - size * 0.35) * up[0], cy + vs[i].x * ry + (vs[i].y - size * 0.35) * up[1], z) for i in poly.vertices], mat, UP)
    ob.evaluated_get(dg).to_mesh_clear()
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu)


FINISH, START100, START110 = YS, YS + 100.0, YS + 110.0
for y, w in ((FINISH, 0.06), (START100, 0.05), (START110, 0.05)):
    rect(G, CX - RO, CX - RI, y - w, y + w, 0.047, 'line')
for k in range(1, NL + 1):
    xl = -(RI + (k - 0.5) * LANE)
    flat_text(G, str(k), CX + xl, FINISH + 2.2, 0.8, (0, -1), 0.048)          # read by the runner coming in
    flat_text(G, str(k), CX + xl, START100 + 1.3, 0.8, (0, -1), 0.048)        # behind the 100 m line
    stag = lane_len(k) - lane_len(1)
    tick(k, stag, w=0.1)                                                     # 400 m (one lap) staggered start
    tick(k, math.pi * lane_r(k) + STRAIGHT + math.pi * (lane_r(k) - lane_r(1)), w=0.1)   # 200 m start (north curve)
    for j in (1, 2, 3):                                                      # 4 x 100 m exchange zones (30 m)
        c = stag + j * lane_len(1) / 4
        tick(k, c - 20.0, 'mark_y', 0.09); tick(k, c + 10.0, 'mark_y', 0.09)

# D-zones: darker blue aprons for the jumps / throws inside the curves beyond the pitch
PX0, PX1, PY0, PY1 = -424.5, -361.8, 55.8, 162.3   # Marshall Field (OSM way/232480963)
for cy, ycut, lo in ((YS, PY0 - 3.0, True), (YN, PY1 + 3.0, False)):
    pts = [p for p in (arc(cy, RI - 0.05, math.pi, 2 * math.pi, 96) if lo else arc(cy, RI - 0.05, 0, math.pi, 96))
           if (p[1] < ycut if lo else p[1] > ycut)]
    flat(G, pts, 0.035, 'apron')

# north end: (darker blue) apron beyond the outer lane with two shot-put circles, discus / hammer cage in the D
band(G, YN, RO, RO + 9.0, math.radians(25), math.radians(155), 0.029, 'apron', 32)
for cx_ in (CX - 6.0, CX + 6.0):
    circ = geom.ngon(cx_, YN + RO + 4.5, 1.0675, 20)
    flat(G, circ, 0.04, 'concrete')
    line_c = geom.ngon(cx_, YN + RO + 4.5, 1.14, 20)
    for i in range(20):
        p, q = line_c[i], line_c[(i + 1) % 20]
        beam(G, (*p, 0.06), (*q, 0.06), 0.06, 0.04, 'line')
    beam(G, (cx_ - 0.6, YN + RO + 3.35, 0.06), (cx_ + 0.6, YN + RO + 3.35, 0.06), 0.11, 0.1, 'line')  # stop board
CAGE = (CX - 12.0, PY1 + 12.0)
flat(G, geom.ngon(*CAGE, 1.25, 20), 0.045, 'concrete')
cage_pts = [(CAGE[0] + 4.2 * math.cos(t), CAGE[1] + 4.2 * math.sin(t)) for t in
            [math.radians(a_) for a_ in (-60, -20, 20, 60, 100, 140, 180, 220, 260)]]
cage_pts = [(CAGE[0] + 4.2 * math.cos(math.radians(a_)), CAGE[1] + 4.2 * math.sin(math.radians(a_))) for a_ in range(-95, 240, 42)]
for (px, py) in cage_pts:
    prism(G, ngon(px, py, 0.08, 6), 0.0, 7.0, 'metal')
    b.solid(px - 0.1, px + 0.1, py - 0.1, py + 0.1, 7.0)
for p, q in zip(cage_pts, cage_pts[1:]):
    for zz in (0.3, 3.5, 7.0):
        beam(G, (*p, zz), (*q, zz), 0.03, 0.03, 'metal')
for (px, py), side in ((cage_pts[0], -1), (cage_pts[-1], 1)):   # tall swinging mouth gates
    beam(G, (px, py, 0.0), (px, py, 10.0), 0.14, 0.14, 'metal')
    beam(G, (px, py, 10.0), (px, py - 3.5, 9.0), 0.06, 0.06, 'metal')

# --- Marshall Field: pitch markings and goals -----------------------------------------------------
PCX, PCY = (PX0 + PX1) / 2, (PY0 + PY1) / 2


def line_rect(x0, x1, y0, y1, w=0.12, z=0.04):
    rect(G, x0 - w / 2, x1 + w / 2, y0 - w / 2, y0 + w / 2, z, 'line')
    rect(G, x0 - w / 2, x1 + w / 2, y1 - w / 2, y1 + w / 2, z, 'line')
    rect(G, x0 - w / 2, x0 + w / 2, y0, y1, z, 'line')
    rect(G, x1 - w / 2, x1 + w / 2, y0, y1, z, 'line')


def line_arc(cx, cy, r, a0, a1, n=40, w=0.12, z=0.04):
    for i in range(n):
        t0, t1 = a0 + (a1 - a0) * i / n, a0 + (a1 - a0) * (i + 1) / n
        pts = [(cx + (r - w / 2) * math.cos(t0), cy + (r - w / 2) * math.sin(t0)), (cx + (r + w / 2) * math.cos(t0), cy + (r + w / 2) * math.sin(t0)),
               (cx + (r + w / 2) * math.cos(t1), cy + (r + w / 2) * math.sin(t1)), (cx + (r - w / 2) * math.cos(t1), cy + (r - w / 2) * math.sin(t1))]
        G.oface([(*p, z) for p in pts], 'line', UP)


line_rect(PX0, PX1, PY0, PY1)
rect(G, PX0, PX1, PCY - 0.06, PCY + 0.06, 0.04, 'line')
line_arc(PCX, PCY, 9.15, 0, 2 * math.pi, 48)
for s, gy in ((1, PY0), (-1, PY1)):
    line_rect(PCX - 20.16, PCX + 20.16, min(gy, gy + s * 16.5), max(gy, gy + s * 16.5))
    line_rect(PCX - 9.16, PCX + 9.16, min(gy, gy + s * 5.5), max(gy, gy + s * 5.5))
    ang = math.acos(5.5 / 9.15)
    base = math.pi / 2 if s == 1 else -math.pi / 2
    line_arc(PCX, gy + s * 11.0, 9.15, base - ang, base + ang, 16)
    # goal: posts, crossbar, raked back frame (white)
    for gx in (PCX - 3.66, PCX + 3.66):
        prism(G, ngon(gx, gy - s * 0.06, 0.06, 8), 0.0, 2.44, 'line')
        beam(G, (gx, gy - s * 0.06, 2.44), (gx, gy - s * 2.0, 0.05), 0.05, 0.05, 'line')
        beam(G, (gx, gy - s * 2.0, 0.03), (gx, gy - s * 0.06, 0.03), 0.05, 0.05, 'line')
    beam(G, (PCX - 3.72, gy - s * 0.06, 2.41), (PCX + 3.72, gy - s * 0.06, 2.41), 0.12, 0.12, 'line')
    beam(G, (PCX - 3.66, gy - s * 2.0, 0.05), (PCX + 3.66, gy - s * 2.0, 0.05), 0.05, 0.05, 'line')
    b.solid(PCX - 3.72, PCX - 3.6, min(gy, gy - s * 2), max(gy, gy - s * 2), 2.44)
    b.solid(PCX + 3.6, PCX + 3.72, min(gy, gy - s * 2), max(gy, gy - s * 2), 2.44)

# --- field-event runways and sand pits (OSM way/1350369637..46) -------------------------------------
for x0, x1, y0, y1 in ((-429.6, -428.2, 77.0, 140.7), (-447.8, -446.2, 70.7, 130.2), (-450.6, -448.9, 70.7, 126.9),
                       (-356.4, -354.8, 83.7, 134.8)):
    rect(G, x0, x1, y0, y1, 0.032, 'track')
for x0, x1, y0, y1 in ((-451.5, -448.4, 126.9, 138.6), (-448.6, -445.5, 130.2, 141.9), (-431.1, -427.2, 140.7, 151.4),
                       (-430.7, -426.9, 66.4, 77.0), (-357.3, -354.1, 134.8, 144.6), (-357.1, -353.9, 74.0, 83.7)):
    box(G, x0 - 0.15, x1 + 0.15, y0 - 0.15, y1 + 0.15, 0.0, 0.08, 'concrete')
    rect(G, x0, x1, y0, y1, 0.085, 'sand')

# --- west grandstand -------------------------------------------------------------------------------
# Built into the slope below De Neve / Sunset Village: the lidar ground just west of the footprint is
# ~14.5 m above the track, so the top concourse is at hill grade and the back wall is a retaining wall.
XF = -453.0             # front of row 1 (the front wall)
T, R = 0.85, 0.42       # tread, riser
NR = 34                 # rows
Z0 = 0.95               # row 1 tread above the walkway
XB = XF - NR * T        # back of the top row
ZT = Z0 + (NR - 1) * R  # top tread / concourse level (14.8 m)
AISLE_W = 1.4


def south_end(x):       # OSM edge #5 (-456.5, 25.7)->(-483.6, 20.2), 1 m inside
    return 25.7 + (x + 456.5) * (5.5 / 27.1) + 1.0


def north_end(x):       # OSM edge #32 (-453.6, 190.1)->(-484.0, 196.7), 1 m inside
    return 190.1 - (x + 453.6) * (6.6 / 30.4) - 1.0


def zrow(k):
    return Z0 + k * R


def xrow(k):
    return XF - k * T


YA0, YB0 = south_end(XF), north_end(XF)
AISLES = [YA0 + (YB0 - YA0) * k / 9 for k in range(1, 9)]
YA = [south_end(xrow(k)) for k in range(NR)]   # each row runs a little further than the one below
YB = [north_end(xrow(k)) for k in range(NR)]
cuts = [y for a in AISLES for y in (a - AISLE_W / 2, a + AISLE_W / 2)]


def sections(k):
    e = [YA[k]] + cuts + [YB[k]]
    return [(e[i], e[i + 1]) for i in range(0, len(e), 2)]


SEATS = []              # manifest `seats` (see the header)
SEAT_H, PLANK_W = 0.43, 0.30


def bench(x0, y0, y1, z, row, sec):
    """One backless bench segment of the west stand: a cream plank (seat marks every SEAT m, explicit UVs so the
    marks sit on the plank) on a pedestal every 4 seats. Faces east. Records the segment's seats."""
    x1, zt = x0 + PLANK_W, z + SEAT_H
    n = max(1, int((y1 - y0) / SEAT))
    ya = (y0 + y1) / 2 - n * SEAT / 2            # the marked seats are centred on the plank
    v = lambda y: (y - ya) / (4 * SEAT)
    B.oface([(x0, y0, zt), (x1, y0, zt), (x1, y1, zt), (x0, y1, zt)], 'bench', UP, uv=[(0, v(y0)), (1, v(y0)), (1, v(y1)), (0, v(y1))])
    quad(B, (x1, y0, zt - 0.05), (x1, y1, zt - 0.05), (x1, y1, zt), (x1, y0, zt), 'bench_edge', (1, 0, 0), 0.9)
    quad(B, (x0, y0, zt - 0.05), (x0, y1, zt - 0.05), (x0, y1, zt), (x0, y0, zt), 'bench_edge', (-1, 0, 0), 0.8)
    for yy, sgn in ((y0, -1), (y1, 1)):
        quad(B, (x0, yy, zt - 0.05), (x1, yy, zt - 0.05), (x1, yy, zt), (x0, yy, zt), 'bench_edge', (0, sgn, 0), 0.85)
    m = max(2, int(round((y1 - y0 - 0.5) / (4 * SEAT))) + 1)
    for i in range(m):                            # pedestals: front and both sides only
        y = y0 + 0.25 + (y1 - y0 - 0.5) * i / (m - 1)
        xa_, xb_, ya_, yb_, z1 = x0 + 0.06, x0 + 0.24, y - 0.045, y + 0.045, zt - 0.05
        quad(B, (xb_, ya_, z), (xb_, yb_, z), (xb_, yb_, z1), (xb_, ya_, z1), 'metal', (1, 0, 0), 0.8)
        quad(B, (xa_, ya_, z), (xb_, ya_, z), (xb_, ya_, z1), (xa_, ya_, z1), 'metal', (0, -1, 0), 0.8)
        quad(B, (xa_, yb_, z), (xb_, yb_, z), (xb_, yb_, z1), (xa_, yb_, z1), 'metal', (0, 1, 0), 0.8)
    xs = round(x0 + PLANK_W, 2)                   # the plank's front edge (social/seats.ts: Seat.pos is the floor under it)
    SEATS.append(dict(a=[xs, round(-(ya + n * SEAT), 2)], b=[xs, round(-ya, 2)], n=n, y=round(z, 3), h=SEAT_H, facing=[1, 0], yaw=-1.5708,
                      stand='west', row=row + 1, section=sec + 1))


for k in range(NR):
    xa, xb, z = xrow(k), xrow(k + 1), zrow(k)
    zp = 0.0 if k == 0 else zrow(k - 1)
    for si, (y0, y1) in enumerate(sections(k)):
        quad(B, (xa, y0, zp), (xa, y1, zp), (xa, y1, z), (xa, y0, z), 'concrete', (1, 0, 0), 0.85)
        quad(B, (xa, y0, z), (xa, y1, z), (xb, y1, z), (xb, y0, z), 'concrete', UP)
        bench(xb + 0.10, y0 + 0.15, y1 - 0.15, z, k, si)
    # stepped ends: end face of this row, and its riser where the row below stops short
    for yy, s in ((YA[k], -1), (YB[k], 1)):
        B.oface([(xa, yy, 0), (xb, yy, 0), (xb, yy, z), (xa, yy, z)], 'concrete', (0, s, 0), 0.8)
    if k:
        quad(B, (xa, YA[k], 0), (xa, YA[k - 1], 0), (xa, YA[k - 1], zp), (xa, YA[k], zp), 'concrete', (1, 0, 0), 0.8)
        quad(B, (xa, YB[k - 1], 0), (xa, YB[k], 0), (xa, YB[k], zp), (xa, YB[k - 1], zp), 'concrete', (1, 0, 0), 0.8)
    # walkable tread of this row, section by section: in the aisles only the aisle stair answers (a tread
    # reaching across an aisle made its first step the 0.95 m face of row 1, which the walker cannot climb)
    for (y0, y1) in sections(k):
        b.ramp(xb, xa, y0, y1, 'x', xa, z, xb, z)

# section side walls along the aisles (staircase profile)
prof = [(XF, 0.0)]
for k in range(NR):
    prof += [(xrow(k), zrow(k)), (xrow(k + 1), zrow(k))]
prof += [(XB, 0.0)]
tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in prof]])
for y, s in [(c, (-1) ** i) for i, c in enumerate(cuts)]:
    for t in tris:
        B.oface([(prof[i][0], y, prof[i][1]) for i in t], 'concrete', (0, s, 0), 0.8)

# aisles: two half-risers per row (plain concrete, as in the photos), handrail down the middle
for a in AISLES:
    y0, y1 = a - AISLE_W / 2, a + AISLE_W / 2
    for k in range(NR):
        xa, xm, xb = xrow(k), xrow(k) - T / 2, xrow(k + 1)
        z = zrow(k)
        zp = 0.0 if k == 0 else zrow(k - 1)
        zh = (zp + z) / 2
        for (x_, x2, zl, zh_) in ((xa, xm, zp, zh), (xm, xb, zh, z)):
            quad(B, (x_, y0, zl), (x_, y1, zl), (x_, y1, zh_), (x_, y0, zh_), 'concrete', (1, 0, 0), 0.85)
            quad(B, (x_, y0, zh_), (x_, y1, zh_), (x2, y1, zh_), (x2, y0, zh_), 'concrete', UP)
    beam(B, (XF - 0.3, a, Z0 / 2 + 0.95), (XB + 0.3, a, ZT + 0.95), 0.05, 0.05, 'metal')
    for k in range(0, NR, 6):
        x = xrow(k) - T / 2
        beam(B, (x, a, zrow(k) - R / 2), (x, a, zrow(k) - R / 2 + 0.95), 0.05, 0.05, 'metal')
    # the aisle stair, walkable from the front walkway: the two tall first risers (0 -> 0.95 m over row 1), then
    # the line through the half steps, which stays within a quarter metre of every row's tread beside it
    b.ramp(xrow(1), XF, y0, y1, 'x', XF, 0.1, xrow(1), Z0)
    b.ramp(XB, xrow(1), y0, y1, 'x', xrow(1), Z0, XB, ZT)

# front wall: a row of solid board-formed concrete parapet blocks (~1.35 m above the walkway, ~0.7 m
# thick) with gaps where the aisles come down, as in both photos; colliders per block
FW_TOP = 1.35
for (y0, y1) in sections(0):
    box(B, XF - 0.05, XF + 0.65, y0 + 0.3, y1 - 0.3, 0.0, FW_TOP, 'concrete')
    box(B, XF - 0.08, XF + 0.68, y0 + 0.27, y1 - 0.27, FW_TOP, FW_TOP + 0.06, 'concrete', bottom=True)
    b.solid(XF - 0.05, XF + 0.65, y0 + 0.3, y1 - 0.3, FW_TOP + 0.06)

# top concourse at hill grade, back retaining wall following the OSM west edge, parapet with gaps
BACK = [(-483.6, 20.2), (-490.6, 49.8), (-493.8, 78.0), (-494.8, 106.6), (-494.0, 136.9), (-490.8, 167.2), (-484.0, 196.7)]


def back_x(y):
    for (x0, y0), (x1, y1) in zip(BACK, BACK[1:]):
        if y0 <= y <= y1:
            return x0 + (x1 - x0) * (y - y0) / (y1 - y0)
    return BACK[-1][0]


CA, CB = YA[-1], YB[-1]
_SIGNS = []
ys_back = [CA] + [p[1] for p in BACK if CA < p[1] < CB] + [CB]
conc = [(XB, CA)] + [(back_x(y), y) for y in ys_back] + [(XB, CB)]
prism(B, conc, 0.0, ZT, 'concrete')
GAPS = [(48.0, 52.0), (105.0, 109.0), (162.0, 166.0)]   # paths in from the hillside
PARAPETS = []           # manifest walls of kind 'parapet' (Blender XY): the back wall runs along their real lines
for y0, y1 in zip(ys_back, ys_back[1:]):
    segs, a = [], y0
    for g0, g1 in GAPS:
        if g1 <= a or g0 >= y1:
            continue
        if g0 > a:
            segs.append((a, g0))
        a = max(a, g1)
    if a < y1:
        segs.append((a, y1))
    for s0, s1 in segs:
        p, q = (back_x(s0), s0), (back_x(s1), s1)
        beam(B, (p[0] + 0.15, p[1], ZT + 0.3), (q[0] + 0.15, q[1], ZT + 0.3), 0.3, 0.6, 'concrete')
        beam(B, (p[0] + 0.15, p[1], ZT + 1.25), (q[0] + 0.15, q[1], ZT + 1.25), 0.04, 1.3, 'metal')   # dark fence
        beam(B, (p[0] + 0.15, p[1], ZT + 1.92), (q[0] + 0.15, q[1], ZT + 1.92), 0.07, 0.07, 'metal')
        PARAPETS.append(((p[0] + 0.15, p[1]), (q[0] + 0.15, q[1]), ZT - 1.0, ZT + 1.95))
    L = math.hypot(back_x(y1) - back_x(y0), y1 - y0)
    for i in range(int(L / 6.0) + 1):     # counterfort ribs on the retaining wall
        y = y0 + (y1 - y0) * (i + 0.5) / (int(L / 6.0) + 1)
        x = back_x(y)
        box(B, x - 0.45, x + 0.05, y - 0.35, y + 0.35, 0.0, ZT - 0.05, 'concrete')
SHELF = 9.0             # the shelf at concourse level behind the back wall (see the hillside below)
_ns = int((CB - CA) / 3.0) + 1
for i in range(_ns):    # concourse + shelf, in 3 m strips that follow the curved back wall
    y0, y1 = CA + (CB - CA) * i / _ns, CA + (CB - CA) * (i + 1) / _ns
    xw = min(back_x(y0), back_x(y1)) - SHELF
    b.ramp(xw, XB, y0, y1, 'x', XB, ZT, XB - 1, ZT)
    b.ramp(xw - 4.0, xw, y0, y1, 'x', xw, ZT, xw - 4.0, ZT - 1.6)     # the shelf's edge falls away into the hill
# concourse edge behind the top row: light concrete panels, open at the aisle heads, with a dark pier
# either side of each opening (the 2008 photo)
for (y0, y1) in sections(NR - 1):
    box(B, XB - 0.25, XB + 0.02, y0, y1, ZT, ZT + 1.15, 'concrete')
    b.solid(XB - 0.25, XB + 0.02, y0, y1, ZT + 1.15)
for y in cuts:
    box(B, XB - 0.4, XB + 0.1, y - 0.25, y + 0.25, ZT, ZT + 1.5, 'dark')
# a section number plate on each top panel, facing the field (ESTIMATE: the real section signage is not in the photos)
for si, (y0, y1) in enumerate(sections(NR - 1)):
    ym = (y0 + y1) / 2
    _sf = Frame((XB + 0.02, ym - 0.6), (XB + 0.02, ym + 0.6))       # +w faces east
    geom.shape(B, _sf, geom.rect_pts(0.0, 1.2, ZT + 0.25, ZT + 0.95), w0=0.04, w1=0.0, mat='ucla_blue', outer_sides=True)
    _SIGNS.append((_sf, str(si + 1)))

# --- no press box: the 2008 photo from the north shows the whole top of the stand (panels, piers, the
# back fence, trees) with nothing standing on the concourse, so the earlier guessed two-level box is gone.


# --- east bleachers: three aluminium units along the back straight (2007 photo), each with two aisles ------
# They stand east of the OSM footprint, where the game's ground is ~2.7 m below the stadium's pad: the paved
# terrace further down carries them.
EX = -341.0                                  # front edge, just behind the outer lane
ET, ER, ENR = 0.8, 0.4, 8
EAST_UNITS = [(65.5, 93.5), (95.0, 123.0), (124.5, 152.5)]      # ESTIMATE from the 2007 photo's sight lines
E_AISLE = 1.2
RAILS = []                                   # manifest walls of kind 'rail' (Blender XY)
for ui, (y0, y1) in enumerate(EAST_UNITS):
    L = y1 - y0
    acuts = [y0 + L * 0.17 - E_AISLE / 2, y0 + L * 0.17 + E_AISLE / 2, y0 + L * 0.83 - E_AISLE / 2, y0 + L * 0.83 + E_AISLE / 2]
    segs = [(y0, acuts[0]), (acuts[1], acuts[2]), (acuts[3], y1)]
    xe, ze = EX + ENR * ET, ENR * ER
    for k in range(ENR):
        xa = EX + k * ET
        z = (k + 1) * ER
        box(B, xa, xa + 0.42, y0, y1, z - 0.04, z, 'alu', bottom=True)                 # foot plank (the tread)
        for si, (s0, s1) in enumerate(segs):
            box(B, xa + 0.45, xa + 0.72, s0 + 0.05, s1 - 0.05, z + 0.38, z + 0.43, 'alu', bottom=True)   # seat plank
            n = max(1, int((s1 - s0 - 0.1) / SEAT))
            ym = (s0 + s1) / 2
            SEATS.append(dict(a=[round(xa + 0.45, 2), round(-(ym - n * SEAT / 2), 2)], b=[round(xa + 0.45, 2), round(-(ym + n * SEAT / 2), 2)], n=n,
                              y=round(z, 3), h=0.43, facing=[-1, 0], yaw=1.5708, stand='east', row=k + 1, section=ui * 3 + si + 1))
        for (s0, s1) in ((acuts[0], acuts[1]), (acuts[2], acuts[3])):                 # aisle: half step + a plank across the seat gap
            box(B, xa + 0.42, xa + ET, s0, s1, z - 0.04, z, 'alu', bottom=True)
            if k:
                box(B, xa - 0.34, xa, s0 + 0.05, s1 - 0.05, z - ER / 2 - 0.04, z - ER / 2, 'alu', bottom=True)
        b.ramp(xa, xa + ET, y0, y1, 'x', xa, z, xa + ET, z)
    for (s0, s1) in ((acuts[0], acuts[1]), (acuts[2], acuts[3])):                      # aisle handrail down the middle
        ym = (s0 + s1) / 2
        beam(B, (EX + 0.6, ym, ER + 0.9), (xe - 0.3, ym, ze + 0.9), 0.045, 0.045, 'alu')
        for xx, zz in ((EX + 0.6, ER), (EX + ENR * ET / 2, ze / 2 + ER / 2), (xe - 0.3, ze)):
            beam(B, (xx, ym, zz), (xx, ym, zz + 0.9), 0.045, 0.045, 'alu')
    for zz in (1.05, 0.55):                                                           # back guard rail
        beam(B, (xe, y0, ze + zz), (xe, y1, ze + zz), 0.05, 0.05, 'alu')
    for yy in (y0, y1):                                                               # raking side guards
        for zz in (1.05, 0.55):
            beam(B, (EX + 0.1, yy, ER + zz), (xe, yy, ze + zz), 0.05, 0.05, 'alu')
        for k in range(0, ENR + 1, 2):
            xx = min(EX + 0.1 + k * ET, xe)
            beam(B, (xx, yy, 0.0), (xx, yy, ER + k * ER * (ENR - 1) / ENR + 1.07), 0.05, 0.05, 'alu')
        RAILS.append(((EX, yy), (xe, yy), 0.0, ze + 1.1))
    nfr = int((y1 - y0) / 3.0)
    for i in range(nfr + 1):
        y = y0 + 0.2 + (y1 - y0 - 0.4) * i / nfr
        beam(B, (EX + 0.15, y, 0.0), (xe, y, ze), 0.09, 0.09, 'metal')               # raked stringer
        beam(B, (xe - 0.05, y, 0.0), (xe - 0.05, y, ze + 1.1), 0.08, 0.08, 'metal')  # rear post
        beam(B, (EX + ENR * ET / 2, y, 0.0), (EX + ENR * ET / 2, y, ze / 2), 0.07, 0.07, 'metal')
    b.solid(xe - 0.1, xe + 0.05, y0, y1, ze + 1.1)

DEEP = -4.0             # below the lidar ground outside the pad (it lies up to 3.4 m under the stadium's base)

# --- scoreboard (south end, a little east of the axis; blue frame as in the 2008 photo) -------------
SB_X, SB_Y = CX + 16.0, 6.5
sx0, sx1 = SB_X - 5.0, SB_X + 5.0
for x in (sx0 + 1.5, sx1 - 1.5):
    box(B, x - 0.25, x + 0.25, SB_Y - 0.25, SB_Y + 0.25, DEEP, 4.4, 'metal')
box(B, sx0, sx1, SB_Y - 0.35, SB_Y + 0.35, 4.4, 8.6, 'board', bottom=True)
for (a0, a1, z_a, z_b) in ((sx0 - 0.25, sx1 + 0.25, 8.6, 9.6), (sx0 - 0.25, sx1 + 0.25, 4.0, 4.4), (sx0 - 0.25, sx0, 4.4, 8.6), (sx1, sx1 + 0.25, 4.4, 8.6)):
    box(B, a0, a1, SB_Y - 0.45, SB_Y + 0.45, z_a, z_b, 'ucla_blue', bottom=True)
for (u0, u1, v0, v1) in ((-4.3, -0.4, 6.7, 8.2), (0.4, 4.3, 6.7, 8.2), (-4.3, 4.3, 4.8, 6.3)):
    quad(B, (SB_X + u0, SB_Y + 0.36, v0), (SB_X + u1, SB_Y + 0.36, v0), (SB_X + u1, SB_Y + 0.36, v1), (SB_X + u0, SB_Y + 0.36, v1), 'lamp', (0, 1, 0))
quad(B, (sx0 + 0.3, SB_Y + 0.46, 8.85), (sx1 - 0.3, SB_Y + 0.46, 8.85), (sx1 - 0.3, SB_Y + 0.46, 9.35), (sx0 + 0.3, SB_Y + 0.46, 9.35), 'ucla_gold', (0, 1, 0))
b.solid(sx0, sx1, SB_Y - 0.45, SB_Y + 0.45, 9.6)

# --- light poles (east side and both ends, as in the 2007/2008 photos) -------------------------------
POLES = [(-333.0, 45.0), (-333.0, 109.0), (-333.0, 173.0), (-372.0, 4.0), (-362.0, 197.0)]
for (x, y) in POLES:
    top = 27.0
    prism(B, ngon(x, y, 0.5, 8), DEEP, 0.6, 'concrete')    # down to the real ground outside the pad
    geom.frustum(B, ngon(x, y, 0.32, 8), 0.6, ngon(x, y, 0.2, 8), top, 'metal')
    d = Vector((CX - x, 109.4 - y, 0)).normalized()
    fr = Frame((x - d.y * 2.6, y + d.x * 2.6), (x + d.y * 2.6, y - d.x * 2.6))   # +w faces the field
    geom.shape(B, fr, geom.rect_pts(0, 5.2, top - 0.2, top + 2.6), w0=0.25, w1=-0.25, mat='metal', outer_sides=True, back=True)
    beam(B, fr.P(2.6, top - 0.2, 0), fr.P(2.6, top - 2.0, 0.0), 0.3, 0.3, 'metal')
    for r_ in range(3):
        for c in range(5):
            u = 0.4 + c * 1.1
            v = top + 0.2 + r_ * 0.8
            geom.shape(B, fr, geom.rect_pts(u, u + 0.8, v, v + 0.6), w0=0.32, w1=0.25, mat='lamp', outer_sides=True)
    b.solid(x - 0.5, x + 0.5, y - 0.5, y + 0.5, top)

# hillside / terrain: the USGS lidar grid the game uses (client/public/world/ucla.terrain.*)
import json, os  # noqa: E402
import sitekit  # noqa: E402
from ucla_arch import site_data  # noqa: E402
_tm = json.load(open(os.path.join(site_data.REPO, 'client', 'public', 'world', 'ucla.terrain.json')))
_th = np.fromfile(os.path.join(site_data.REPO, 'client', 'public', 'world', _tm['file']), dtype='<i2').reshape(_tm['nz'], _tm['nx'])
BASE = _tm['bases'].get('way/665447306', 0.0)


def lidar(x, y):
    gx, gz = (x - _tm['x0']) / _tm['cell'], (-y - _tm['z0']) / _tm['cell']
    i, j = int(gx), int(gz); fx, fz = gx - i, gz - j
    v = [[_th[j + a, i + c] * _tm['scale'] for c in (0, 1)] for a in (0, 1)]
    return (v[0][0] * (1 - fx) * (1 - fz) + v[0][1] * fx * (1 - fz) + v[1][0] * (1 - fx) * fz + v[1][1] * fx * fz) - BASE



# --- perimeter fence and entry gates -------------------------------------------------------------------
FP = b.footprint
FENCES, GATES = [], []       # manifest walls (kind 'fence') and gates, Blender XY
GZ = 0.07               # every ground surface is lifted this much at the end (see the bottom of the file)


def fence(p, q, h=2.4, gaps=()):
    """Black steel fence p -> q with open `gaps` (metres along it). It stands on the pad, or on the game's ground
    where that is higher (the banks at the stand's ends): posts every <= 3 m, rails from post to post. Each run is
    also a manifest wall (kind 'fence'); level runs are merged into one."""
    L = math.hypot(q[0] - p[0], q[1] - p[1])
    if L < 0.5:
        return
    d = ((q[0] - p[0]) / L, (q[1] - p[1]) / L)
    cuts = [0.0]
    for g0, g1 in gaps:
        cuts += [g0, g1]
    cuts.append(L)
    for a0, a1 in zip(cuts[0::2], cuts[1::2]):
        if a1 - a0 < 0.2:
            continue
        n = max(1, int(math.ceil((a1 - a0) / 3.0)))
        pts = [(p[0] + d[0] * (a0 + (a1 - a0) * i / n), p[1] + d[1] * (a0 + (a1 - a0) * i / n)) for i in range(n + 1)]
        zb = [max(0.0, lidar(x, y) + 0.02) for (x, y) in pts]
        for i in range(n):
            for zz in (0.15, 1.25, h):
                beam(G, (*pts[i], zb[i] + zz), (*pts[i + 1], zb[i + 1] + zz), 0.05, 0.05, 'metal')
        for i in range(n + 1):
            beam(G, (*pts[i], zb[i]), (*pts[i], zb[i] + h + 0.05), 0.07, 0.07, 'metal')
        i = 0
        while i < n:
            j = i + 1
            if zb[i] < 0.05 and zb[j] < 0.05:
                while j < n and zb[j + 1] < 0.05:
                    j += 1
            FENCES.append((pts[i], pts[j], max(zb[i:j + 1]) + h))
            i = j


def text_on(acc, fr, txt, uc, v0, size, w, flip=False, mat='line', depth=0.025):
    """Raised letters (Blender's built-in font) centred at u=uc, baseline v0, on the frame plane at w."""
    import bpy
    cu = bpy.data.curves.new('lbl', 'FONT')
    cu.body = txt; cu.size = size; cu.extrude = depth / 2; cu.align_x = 'CENTER'
    ob = bpy.data.objects.new('lbl', cu)
    bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = ob.evaluated_get(dg).to_mesh()
    vs = [v.co.copy() for v in me.vertices]
    for poly in me.polygons:
        pts = []
        for i in poly.vertices:
            x, y, z = vs[i]
            u = uc - x if flip else uc + x
            pts.append(fr.P(u, v0 + y, w + (-1 if flip else 1) * (z + depth / 2)))
        acc.face(pts if not flip else pts, mat)
    ob.evaluated_get(dg).to_mesh_clear()
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu)


def gate(p, q, u0, u1, name='gate', slope=0.2, run=12.0, name_board=True):
    """Brick gate piers with stone caps, an overhead steel beam with a blue name board, open leaves."""
    fr = Frame(p, q)
    for ua, ub in ((u0 - 1.3, u0), (u1, u1 + 1.3)):
        prism(B, [fr.P(ua, 0, -0.65)[:2], fr.P(ub, 0, -0.65)[:2], fr.P(ub, 0, 0.65)[:2], fr.P(ua, 0, 0.65)[:2]], 0.0, 4.6, 'brick')
        prism(B, [fr.P(ua - 0.12, 0, -0.77)[:2], fr.P(ub + 0.12, 0, -0.77)[:2], fr.P(ub + 0.12, 0, 0.77)[:2], fr.P(ua - 0.12, 0, 0.77)[:2]], 4.6, 4.9, 'stone', bottom=True)
        prism(B, [fr.P(ua - 0.06, 0, -0.71)[:2], fr.P(ub + 0.06, 0, -0.71)[:2], fr.P(ub + 0.06, 0, 0.71)[:2], fr.P(ua - 0.06, 0, 0.71)[:2]], 0.0, 0.5, 'stone')
        for v in (1.6, 3.0):
            prism(B, [fr.P(ua - 0.04, 0, -0.69)[:2], fr.P(ub + 0.04, 0, -0.69)[:2], fr.P(ub + 0.04, 0, 0.69)[:2], fr.P(ua - 0.04, 0, 0.69)[:2]], v, v + 0.16, 'stone', top=True)
        xs = [fr.P(ua, 0, -0.65)[0], fr.P(ub, 0, 0.65)[0], fr.P(ua, 0, 0.65)[0], fr.P(ub, 0, -0.65)[0]]
        ys = [fr.P(ua, 0, -0.65)[1], fr.P(ub, 0, 0.65)[1], fr.P(ua, 0, 0.65)[1], fr.P(ub, 0, -0.65)[1]]
        b.solid(min(xs), max(xs), min(ys), max(ys), 4.9)
    beam(B, fr.P(u0 - 0.6, 5.6, 0), fr.P(u1 + 0.6, 5.6, 0), 0.35, 0.5, 'metal')
    for ua in (u0 - 0.65, u1 + 0.65):
        beam(B, fr.P(ua, 4.9, 0), fr.P(ua, 5.6, 0), 0.25, 0.25, 'metal')
    if name_board:
        um = (u0 + u1) / 2
        geom.shape(B, fr, geom.rect_pts(um - 3.4, um + 3.4, 5.85, 7.15), w0=0.12, w1=-0.12, mat='ucla_blue', outer_sides=True, back=True)
        geom.shape(B, fr, geom.rect_pts(um - 3.2, um + 3.2, 5.97, 6.05), w0=0.13, w1=0.12, mat='ucla_gold', outer_sides=True)
        for w_, flip in ((0.12, False), (-0.12, True)):   # the stadium's name, both faces
            text_on(B, fr, 'DRAKE STADIUM', um, 6.22, 0.62, w_, flip)
    # open gate leaves folded back along the fence line
    for ua, s in ((u0, 1), (u1, -1)):
        for zz in (0.2, 1.2, 2.2):
            beam(G, fr.P(ua, zz, -0.2), fr.P(ua, zz, -0.2 - (u1 - u0) / 2 * 0.95), 0.05, 0.05, 'metal')
        for t in (0.0, 0.5, 0.95):
            w = -0.2 - (u1 - u0) / 2 * t
            beam(G, fr.P(ua, 0.1, w), fr.P(ua, 2.3, w), 0.06, 0.06, 'metal')
    # paving: flat inside the gate line. Outside it the game's ground falls away from the pad (up to 3 m at the main
    # gate), so the approach is a paved slab sloping down from the gate (`slope`, `run` metres) with walkable strips of
    # the same plane; where the terrain is higher than the slab the terrain covers it and carries the walker.
    b.paving([fr.P(u0 - 1.3, 0, 0.7)[:2], fr.P(u1 + 1.3, 0, 0.7)[:2], fr.P(u1 + 1.3, 0, -3.0)[:2], fr.P(u0 - 1.3, 0, -3.0)[:2]], z=0.05)
    top = 0.03 + GZ
    hz = lambda w: top - slope * max(0.0, w - 0.7)
    ua, ub = u0 - 1.0, u1 + 1.0
    ring = [fr.P(ua, 0, 0.7), fr.P(ub, 0, 0.7), fr.P(ub + 1.5, 0, run), fr.P(ua - 1.5, 0, run)]
    P = [(q[0], q[1], hz(w)) for q, w in zip(ring, (0.7, 0.7, run, run))]
    B.oface(P, 'paving', UP)
    cxy = (sum(q[0] for q in P) / 4, sum(q[1] for q in P) / 4)
    for i, j in ((1, 2), (2, 3), (3, 0)):          # skirts down to below the real ground
        B.oface([(P[i][0], P[i][1], DEEP - 1.0), (P[j][0], P[j][1], DEEP - 1.0), P[j], P[i]], 'concrete',
                ((P[i][0] + P[j][0]) / 2 - cxy[0], (P[i][1] + P[j][1]) / 2 - cxy[1], 0), 0.8)
    r2 = [fr.P(ua, 0, -2.5)[:2], fr.P(ub, 0, -2.5)[:2], (ring[2][0], ring[2][1]), (ring[3][0], ring[3][1])]   # walkable from inside the gate
    nx, ny = fr.P(0, 0, 1)[0] - fr.P(0, 0, 0)[0], fr.P(0, 0, 1)[1] - fr.P(0, 0, 0)[1]      # outward unit normal
    o = fr.P(0, 0, 0)
    y_lo, y_hi = min(q[1] for q in r2), max(q[1] for q in r2)
    yy = y_lo
    while yy < y_hi - 1e-6:                          # 1 m strips in y, each sloping along x on the slab's plane
        ya_, yb_ = yy, min(yy + 1.0, y_hi)
        xs_ = []
        for t in (ya_ + 0.02, (ya_ + yb_) / 2, yb_ - 0.02):
            cr = []
            for i in range(4):
                (x0, y0), (x1, y1) = r2[i], r2[i - 1]
                if (y0 > t) != (y1 > t):
                    cr.append(x0 + (t - y0) / (y1 - y0) * (x1 - x0))
            xs_.append((min(cr), max(cr)) if len(cr) >= 2 else None)
        if all(xs_):
            xl, xr = max(q[0] for q in xs_), min(q[1] for q in xs_)
            if xr - xl > 0.4:
                ym = (ya_ + yb_) / 2
                wl, wr = (xl - o[0]) * nx + (ym - o[1]) * ny, (xr - o[0]) * nx + (ym - o[1]) * ny
                b.ramp(xl, xr, ya_, yb_, 'x', xl, round(hz(wl), 3), xr, round(hz(wr), 3))
        yy = yb_
    GATES.append((name, fr.P(u0, 0, 0)[:2], fr.P(u1, 0, 0)[:2]))


# ticket booth inside the main gate (brick, stone cap, window), then the gates themselves
_fr = Frame((-371.0, 10.1), (-358.9, 23.1))
_bp = [_fr.P(u, 0, w)[:2] for u, w in ((14.6, -3.0), (17.6, -3.0), (17.6, -6.0), (14.6, -6.0))]
prism(B, _bp, 0.0, 2.8, 'brick')
prism(B, [_fr.P(u, 0, w)[:2] for u, w in ((14.3, -2.7), (17.9, -2.7), (17.9, -6.3), (14.3, -6.3))], 2.8, 3.1, 'stone', bottom=True)
geom.shape(B, Frame(_bp[3], _bp[0]), geom.rect_pts(0.6, 2.4, 1.0, 2.1), w0=0.02, w1=0.0, mat='glass', outer_sides=True)
b.solid(min(p[0] for p in _bp), max(p[0] for p in _bp), min(p[1] for p in _bp), max(p[1] for p in _bp), 3.1)
# main gate on the south-east (OSM entrance node), north gate behind the north curve
gate((-371.0, 10.1), (-358.9, 23.1), 5.2, 12.6, 'main', slope=0.22, run=13.0)
gate((-402.2, 216.2), (-416.7, 218.5), 4.0, 10.6, 'north', slope=0.15, run=7.5)
# the stand's ends: the bank fence along the footprint's two end edges (on the game's ground, which climbs the
# hill there), a raking guard rail on the stepped row ends and a fence across each end of the top concourse
fence((-456.5, 25.7), (-483.6, 20.2)); fence((-453.6, 190.1), (-484.0, 196.7))
fence((-483.6, 20.2), (back_x(CA), CA)); fence((-484.0, 196.7), (back_x(CB), CB))     # round the corners to the back wall
# the slivers left between those fences and the concourse's end fences: solid, so nobody can be put into them
b.solid(-484.3, XB, 20.0, CA - 0.2, ZT + 2.0); b.solid(-484.6, XB, CB + 0.2, 197.0, ZT + 2.0)
for endf, C, sgn in ((south_end, CA, -1), (north_end, CB, 1)):
    ye0, ye1 = endf(XF) + sgn * 0.08, C + sgn * 0.08
    for zz in (1.05, 0.55):
        beam(B, (XF, ye0, Z0 + zz), (XB, ye1, ZT + zz), 0.05, 0.05, 'metal')
    for k in range(0, NR + 1, 3):
        x = max(XB, xrow(k)); t = (XF - x) / (XF - XB)
        beam(B, (x, ye0 + (ye1 - ye0) * t, zrow(max(0, min(NR - 1, k - 1))) if k else 0.0), (x, ye0 + (ye1 - ye0) * t, Z0 + (ZT - Z0) * t + 1.07), 0.05, 0.05, 'metal')
    RAILS.append(((XF + 0.3, ye0 + sgn * 0.27), (XB, ye1 + sgn * 0.27), -1.0, ZT + 1.1))   # clear of the end seats
    xw = back_x(C) + 0.15
    beam(B, (XB, ye1, ZT + 0.3), (xw, ye1, ZT + 0.3), 0.3, 0.6, 'concrete')
    beam(B, (XB, ye1, ZT + 1.25), (xw, ye1, ZT + 1.25), 0.04, 1.3, 'metal')
    beam(B, (XB, ye1, ZT + 1.92), (xw, ye1, ZT + 1.92), 0.07, 0.07, 'metal')
    PARAPETS.append(((XB, ye1), (xw, ye1), ZT - 1.0, ZT + 1.95))
south = [(-456.5, 25.7), (-450.9, 14.7), (-442.3, 4.4), (-431.9, -0.2), (-412.8, -3.7), (-392.3, -0.5), (-371.0, 10.1)]
for p, q in zip(south, south[1:]):
    fence(p, q)
fence((-371.0, 10.1), (-358.9, 23.1), gaps=[(5.2 - 1.3, 12.6 + 1.3)])
fence((-358.9, 23.1), (-352.4, 37.7))
fence((-352.4, 37.7), (-341.5, 37.8))        # the south-east corner up to the terrace
north = [(-341.9, 180.5), (-353.1, 180.5), (-357.5, 182.4), (-363.1, 187.2), (-372.9, 199.0), (-379.2, 204.6), (-385.6, 209.3),
         (-395.2, 214.1), (-402.2, 216.2)]
for p, q in zip(north, north[1:]):
    fence(p, q)
fence((-402.2, 216.2), (-416.7, 218.5), gaps=[(4.0 - 1.3, 10.6 + 1.3)])
for p, q in zip([(-416.7, 218.5), (-423.4, 218.5), (-428.7, 217.6), (-434.5, 215.6), (-447.7, 202.9), (-453.6, 190.1)],
                [(-423.4, 218.5), (-428.7, 217.6), (-434.5, 215.6), (-447.7, 202.9), (-453.6, 190.1), (-453.6, 190.1)]):
    fence(p, q)
EFX = -334.2
fence((EFX, 37.8), (EFX, 180.5))             # behind the east bleachers (Intramural Field side)
fence((-341.5, 37.8), (EFX, 37.8)); fence((EFX, 180.5), (-341.9, 180.5))

# walkway along the grandstand front, and the concourse paving at the gates
b.paving([(XF + 0.68, YA0), (XF + 3.0, YA0), (XF + 3.0, YB0), (XF + 0.68, YB0)], z=0.04)

# --- the pad's edges -------------------------------------------------------------------------------------
TX0, TX1, TY0, TY1 = -342.0, -332.4, 37.8, 180.5      # paved terrace under the east bleachers and light poles
rect(G, TX0, TX1, TY0, TY1, 0.0, 'concrete')
quad(G, (TX1, TY0, DEEP), (TX1, TY1, DEEP), (TX1, TY1, 0.0), (TX1, TY0, 0.0), 'concrete', (1, 0, 0), 0.85)
for yy, sgn in ((TY0, -1), (TY1, 1)):
    quad(G, (TX0, yy, DEEP), (TX1, yy, DEEP), (TX1, yy, 0.0), (TX0, yy, 0.0), 'concrete', (0, sgn, 0), 0.85)
box(G, TX1 - 0.3, TX1, TY0, TY1, 0.0, 0.25, 'concrete')                 # kerb along the wall top
# skirt: the pad stands up to 3 m proud of the ground outside the footprint on the south-east and north-east
prism(G, FP, DEEP, 0.0, 'concrete', top=False)

# the bowl floor (track, infield, aprons, terrace) is walkable at model level: 1 m strips clipped to the footprint,
# so no floor hangs in the air outside the fence where the ground is lower


def _span(y):
    """x-interval of the footprint (plus the terrace) at y, or None."""
    xs = []
    for i in range(len(FP)):
        (x0, y0), (x1, y1) = FP[i], FP[i - 1]
        if (y0 > y) != (y1 > y):
            xs.append(x0 + (y - y0) / (y1 - y0) * (x1 - x0))
    if len(xs) < 2:
        return None
    return (min(xs), TX1 if TY0 <= y <= TY1 else max(xs))


_fy0, _fy1 = min(q[1] for q in FP), max(q[1] for q in FP)
_y = _fy0
while _y < _fy1:
    _ya, _yb = _y, min(_y + 1.0, _fy1)
    sp = [_span((_ya + _yb) / 2)]
    if all(sp):
        xa_, xb_ = max(q[0] for q in sp), min(q[1] for q in sp)
        if xb_ - xa_ > 0.5:
            b.ramp(xa_, xb_, _ya, _yb, 'x', xa_, 0.03 + GZ, xb_, 0.03 + GZ)
    _y = _yb

# hillside behind the stand: a shelf at concourse level (walkable: the concourse ramps reach over it), then the
# lidar hill sunk 0.15 m so the game's own terrain covers it
_nh = int((CB - CA) / 3.0)
HY = [CA + (CB - CA) * i / _nh for i in range(_nh + 1)]
HX = [0.0, 3.0, 6.0, 9.0, 13.0, 18.0, 24.0, 31.0, 40.0]


def hill(y, dx):
    """Hill height behind the stand; feathered down to the review ground at the far edge and the ends
    (all of it lies below the game's terrain, which is ~14 m up here)."""
    yc = min(max(y, CA), CB)
    x = back_x(yc) - dx
    # a shelf at concourse level for SHELF metres: the game's terrain is levelled to the pad inside the footprint and
    # climbs back to the hill over the first cells outside it, which would leave a trench behind the back wall
    z = (ZT - 0.05) if dx <= SHELF else min(ZT + 6, lidar(x, y) - 0.15)
    if dx > 24.0:
        z *= max(0.0, 1.0 - (dx - 24.0) / 16.0)
    t = max(0.0, 1.0 - max(CA - y, y - CB, 0.0) / 9.0)
    return (x, y, max(0.0, z * t))


grid = [[hill(y, dx) for dx in HX] for y in HY]
for r0, r1 in zip(grid, grid[1:]):
    for a0, a1, c0, c1 in zip(r0, r0[1:], r1, r1[1:]):
        G.oface([a0, a1, c1, c0], 'grass', UP)


# earth banks round both ends of the stand: the lidar just outside the OSM end edges is 6-14 m up (the
# hillside wraps the stand), so the end walls are banked, not free-standing. Each bank starts at the end
# wall (at most the wall's height there), falls at about 1:2 until it meets the lidar ground, and is
# feathered out 24-36 m from the wall. Outside the footprint it stays 0.15 m under the game's terrain.
ED = [0.0, 2.0, 4.0, 6.0, 9.0, 12.0, 16.0, 20.0, 24.0, 30.0, 36.0]
EXS = [XF + 3.0, XF + 1.5, XF] + [xrow(k) for k in range(3, NR - 1, 3)] + [xrow(NR - 1), XB]


def stand_top(x):
    """Height of the stand's end wall at x (the tread of the row over x; the concourse behind XB)."""
    if x >= XF:
        return 0.0
    k = min(NR - 1, int((XF - x) / T))
    return zrow(k)


def end_bank(sgn):
    """sgn -1: south end (bank runs towards -y), +1: north end."""
    endf, yc = (south_end, CA) if sgn < 0 else (north_end, CB)
    cols = []
    for x in EXS:
        y0 = (endf(x) if x > xrow(NR - 1) else yc) + sgn * 0.05
        cols.append((x, y0, stand_top(x) if x > XB else ZT - 0.05, 1.0))
    for dx in HX:
        hx, hy, hz = hill(yc, dx)
        cols.append((hx, yc, hz, max(0.0, 1.0 - (dx - 24.0) / 16.0) if dx > 24.0 else 1.0))   # same feather as hill()
    rows = []
    for d in ED:
        row = []
        for (x, y0, z0, f) in cols:
            y = y0 + sgn * d
            if d == 0.0:
                z = z0
            else:
                zl = lidar(x, y) - 0.15
                z = max(min(zl, ZT + 6) * f, z0 - 0.5 * d)
                if d > 24.0:
                    z *= max(0.0, 1.0 - (d - 24.0) / 12.0)
            row.append((x, y, max(-0.02, z)))
        rows.append(row)
    for r0, r1 in zip(rows, rows[1:]):
        for a0, a1, c0, c1 in zip(r0, r0[1:], r1, r1[1:]):
            G.oface([a0, a1, c1, c0], 'grass', UP)


end_bank(-1)
end_bank(1)


# section numbers on the plates (after everything else: text meshes are small)
for _sf, _txt in _SIGNS:
    text_on(B, _sf, _txt, 0.6, ZT + 0.38, 0.46, 0.04)

# paths through the three openings of the back parapet, across the shelf to the hill (ESTIMATE)
for g0, g1 in GAPS:
    xg = back_x((g0 + g1) / 2)
    rect(B, xg - SHELF, xg + 0.3, g0, g1, ZT + 0.02, 'paving')
    GATES.append(('hill-%s' % ('s' if g0 < 80 else 'm' if g0 < 140 else 'n'), (xg, g0), (xg, g1)))

# --- lift the ground surfaces GZ above the pad: the game's ground layer paints its own (flat) track and courts
# on the terrain 3 cm up (world/sites.ts), exactly where the model's track lay; 7 cm higher they stay underneath
G.V = [(x, y, z + GZ) if -0.001 <= z <= 0.2 else (x, y, z) for (x, y, z) in G.V]

# --- export: Blender 4.0 glTF options and the AO bake without OpenImageDenoise (tools/blender/sitekit.py)
sitekit.export_compat()


def _xz(q):
    return [round(q[0], 2), round(-q[1], 2)]


WALLS = [dict(a=_xz(p0), b=_xz(p1), thickness=0.1, base=DEEP - 1.0, top=round(h + 0.05, 2), kind='fence') for (p0, p1, h) in FENCES]
WALLS += [dict(a=_xz(p0), b=_xz(p1), thickness=0.1, base=z0, top=round(z1, 2), kind='rail') for (p0, p1, z0, z1) in RAILS]
WALLS += [dict(a=_xz(p0), b=_xz(p1), thickness=0.3, base=round(z0, 2), top=round(z1, 2), kind='parapet') for (p0, p1, z0, z1) in PARAPETS]
sitekit.manifest_extras(b, walls=WALLS, gates=[dict(name=n, a=_xz(p0), b=_xz(p1)) for (n, p0, p1) in GATES], seats=SEATS)
print('seats: %d bench segments, %d seats (west %d, east %d)' % (
    len(SEATS), sum(q['n'] for q in SEATS), sum(q['n'] for q in SEATS if q['stand'] == 'west'), sum(q['n'] for q in SEATS if q['stand'] == 'east')))

# regions and lines for buildings/_drake_walk.py (game coordinates: x, z = -y)
_AM = [AISLES[0], AISLES[3], AISLES[7]]
_gm, _gn = Frame((-371.0, 10.1), (-358.9, 23.1)), Frame((-402.2, 216.2), (-416.7, 218.5))
_ea = round(-(EAST_UNITS[1][0] + 28.0 * 0.17), 2)
_walk = dict(
    min=0.9,
    regions={
        'track+infield': [CX - RO, CX + RO, -(YN + RO), -(YS - RO)],
        'west stand rows': [XB + 0.2, XF - 0.2, -(YB0 - 2.0), -(YA0 + 2.0)],
        'top concourse': [XB - 3.0, XB - 0.6, -(CB - 2.0), -(CA + 2.0)],
        'east bleachers': [EX + 0.2, EX + ENR * ET - 0.4, -(EAST_UNITS[-1][1] - 0.3), -(EAST_UNITS[0][0] + 0.3)],
        'east terrace': [TX0 + 0.5, EFX - 0.8, -(TY1 - 1.0), -(TY0 + 1.0)],
    },
    lines=[dict(name='aisle %d (track to concourse)' % (AISLES.index(a_) + 1), pts=[[XF + 2.0, round(-a_, 2)], [XB - 1.5, round(-a_, 2)]]) for a_ in _AM]
    + [dict(name='main gate: outside -> track', pts=[_xz(_gm.P(8.9, 0, 16.0)[:2]), _xz(_gm.P(8.9, 0, -5.0)[:2]), [CX + 10.0, -40.0], [CX + 20.0, -60.0]]),
       dict(name='north gate: outside -> infield', pts=[_xz(_gn.P(7.3, 0, 10.0)[:2]), _xz(_gn.P(7.3, 0, -4.0)[:2]), [CX + 25.0, -185.0], [CX + 20.0, -150.0]]),
       dict(name='east bleacher aisle', pts=[[EX - 2.0, _ea], [EX + ENR * ET - 0.8, _ea]]),
       dict(name='track -> row 20 along the row', pts=[[XF + 2.0, round(-AISLES[2], 2)], [xrow(19) - 0.4, round(-AISLES[2], 2)], [xrow(19) - 0.4, round(-AISLES[2] - 8.0, 2)]])]
    + [dict(name='hill gap %d: hill -> concourse -> down aisle' % (i + 1), pts=[[round(back_x((g0 + g1) / 2) - SHELF - 8.0, 2), round(-(g0 + g1) / 2, 2)], [XB - 1.0, round(-(g0 + g1) / 2, 2)]])
       for i, (g0, g1) in enumerate(GAPS)],
)
if sitekit.exporting():
    _wp = os.path.join(site_data.REPO, 'data', 'arch', 'drake_stadium', 'walkcheck.json')
    with open(_wp, 'w') as _f:
        json.dump(_walk, _f, indent=1)
    print('walkcheck', _wp)
