"""Wallis Annenberg Stadium (2018): UCLA's soccer stadium on the former North Athletic Field, as an OPEN
walk-in model (ucla_arch spec; OSM way/1350369662).

What is here (sources and what is an estimate: data/arch/wallis_annenberg_stadium/refs/notes.json):
  * the crowned natural-grass pitch with soccer markings, goals and corner flags;
  * the WEST grandstand: an elevated aluminium bleacher (15 rows x 72 m, ~2,100 bench seats; the two centre
    sections with blue chairbacks), elevated front walkway with four stairs, five aisles with half steps and
    centre rails, press box and camera platform at the top, guard fences;
  * the EAST bleachers (8 low aluminium rows x 49 m) in front of the brick-pier / stucco wall;
  * the brick entry gate with the "WALLIS ANNENBERG STADIUM" sign beam (south-east), a plain north gate,
    the black perimeter fence, blue pitch-side windscreen, scoreboard, four light masts, shed, NE block.

Levels (Blender Z = metres above the terrain base of the building id, 2.5 m game y): the stadium floor is
at ZF = 0.25 (the game terrain inside the footprint is 0..0.5 above the base), the pitch is crowned like the
lidar ground (0.25 at the grass edge, 0.86 on the long axis: 0.06 m or more above the terrain) so the game's terrain never shows through it.

Manifest: only `solids` and `ramps` carry collision and walking (the generic loader; no `walls`, so the
game's structural-access check runs on it). Optional, informational fields written by sitekit.manifest_extras:
  gates  [{name, a:[x,z], b:[x,z]}]            the two open gaps of the perimeter fence
  apron  [[x,z], ...]                          the fenced ground (the model's own floor covers it)
  seats  [{stand, kind, a:[x,z], b:[x,z], y, n, face:[dx,dz]}]
         one entry per bench-row segment between two aisles: `n` seats evenly spaced from a to b (game zone
         x/z), seat-top height y above the manifest base, facing `face` (unit, towards the pitch).
         kind 'bench' (aluminium plank) or 'chair' (blue chairback). Not read by the game yet.
"""

import math
import os

import numpy as np
from mathutils import Vector, geometry

from ucla_arch import *
from ucla_arch import geom, materials, textures
from ucla_arch.geom import box, beam, prism
import sitekit

sitekit.export_compat()

SLUG = 'wallis_annenberg_stadium'
b = Building(SLUG, osm='way/1350369662')
B, G = b.B, b.G
UP = (0, 0, 1)


# ------------------------------------------------------------------------------------------ materials
def _noise_tex(base, var, cells=24, seed=1, size=256):
    def make():
        n = textures.vnoise(size, size, cells, cells, 4, seed)
        return textures._set(np.array(base)[None, None, :] * (1.0 - var + 2 * var * n)[..., None])
    return make


def _turf_tex():
    W, H = 64, 512
    n = textures.vnoise(W, H, 8, 64, 4, 7)
    v = (np.arange(H) + 0.5) / H
    band = (v < 0.5).astype(float)[:, None]
    light = np.array((0.26, 0.45, 0.13)); dark = np.array((0.19, 0.36, 0.10))
    col = dark + (light - dark) * band[..., None]
    return textures._set(col * (0.9 + 0.2 * n)[..., None])


def _seat_tex(base, gap, mark):
    """One seat per tile along u: a narrow dark joint at the tile edge, optionally a small number tag."""
    def make():
        W, H = 64, 32
        col = np.tile(np.array(base, float)[None, None, :], (H, W, 1))
        n = textures.vnoise(W, H, 16, 8, 2, 3)
        col *= (0.93 + 0.14 * n)[..., None]
        g = max(1, int(W * gap))
        col[:, :g] *= 0.35
        if mark:
            col[int(H * 0.55):int(H * 0.9), int(W * 0.42):int(W * 0.58)] = (0.12, 0.13, 0.15)
        return textures._set(np.clip(col, 0, 1))
    return make


D = materials.define
D('turf', texture=_turf_tex, tile=(4.0, 11.0), rough=0.95)
D('concrete', texture=_noise_tex((0.72, 0.70, 0.66), 0.07, 20, 6), tile=(3.0, 3.0), rough=0.9)
D('alu', color=(0.74, 0.75, 0.76), metal=0.7, rough=0.38)
D('alu_deck', texture=_noise_tex((0.66, 0.67, 0.68), 0.06, 48, 9), tile=(1.0, 1.0), metal=0.5, rough=0.5)
D('alu_seat', texture=_seat_tex((0.78, 0.79, 0.80), 0.04, True), tile=(1.0, 1.0), metal=0.5, rough=0.42)
D('chair_blue', texture=_seat_tex((0.16, 0.38, 0.70), 0.10, False), tile=(1.0, 1.0), rough=0.55)
D('line', color=(0.93, 0.93, 0.9), rough=0.8)
D('banner_blue', color=(0.12, 0.36, 0.68), rough=0.7)
D('ucla_gold', color=(0.95, 0.75, 0.15), rough=0.5)
D('sign_dark', color=(0.07, 0.08, 0.09), rough=0.5)
D('fence_black', color=(0.04, 0.04, 0.045), metal=0.4, rough=0.5)
D('fence_panel', color=(0.05, 0.05, 0.055), rough=0.6)
D('mesh_grey', color=(0.45, 0.47, 0.48), rough=0.6)
D('stucco', texture=_noise_tex((0.80, 0.75, 0.64), 0.05, 30, 12), tile=(3.0, 3.0), rough=0.9)
D('boxgrey', texture=_noise_tex((0.70, 0.69, 0.64), 0.04, 30, 14), tile=(2.0, 2.0), rough=0.7)
D('board', color=(0.05, 0.06, 0.07), rough=0.4)
sitekit.translucent('fence_panel', 0.5)
sitekit.translucent('mesh_grey', 0.35)


# ------------------------------------------------------------------------------------------ helpers
def rect(acc, x0, x1, y0, y1, z, mat):
    acc.oface([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], mat, UP)


def vq(acc, p, q, z0, z1, mat, want, both=False):
    """Vertical quad over the XY segment p-q; z0 / z1 may be (at p, at q) pairs."""
    a0, a1 = z0 if isinstance(z0, tuple) else (z0, z0)
    c0, c1 = z1 if isinstance(z1, tuple) else (z1, z1)
    pts = [(p[0], p[1], a0), (q[0], q[1], a1), (q[0], q[1], c1), (p[0], p[1], c0)]
    acc.oface(pts, mat, want)
    if both:
        acc.oface(pts, mat, tuple(-w for w in want))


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
        acc.face(pts, mat)
    ob.evaluated_get(dg).to_mesh_clear()
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu)


def plank(acc, x0, x1, y0, y1, z0, z1, mat, pitch=0.46):
    """A seat plank along y with one texture tile per seat (explicit UVs on the top and both long faces)."""
    u0, u1 = 0.0, round((y1 - y0) / pitch)
    acc.oface([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], mat, UP, uv=[(u0, 0), (u0, 1), (u1, 1), (u1, 0)])
    for x, s in ((x0, -1), (x1, 1)):
        acc.oface([(x, y0, z0), (x, y1, z0), (x, y1, z1), (x, y0, z1)], mat, (s, 0, 0), uv=[(u0, 0), (u1, 0), (u1, 1), (u0, 1)])
    acc.oface([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0)], 'alu', (0, 0, -1), 0.6)
    for y, s in ((y0, -1), (y1, 1)):
        acc.oface([(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)], 'alu', (0, s, 0))


SEATS = []


def seat_row(stand, kind, x, y0, y1, z, face, pitch=0.46):
    n = int(round((y1 - y0) / pitch))
    h = (y1 - y0) / n / 2
    SEATS.append({'stand': stand, 'kind': kind, 'a': [round(x, 2), round(-(y0 + h), 2)], 'b': [round(x, 2), round(-(y1 - h), 2)],
                  'y': round(z, 2), 'n': n, 'face': [face, 0]})
    return n


# ------------------------------------------------------------------------------------------ levels, floor
ZF = 0.25                                           # stadium floor above the manifest base
GX0, GX1, GY0, GY1 = -168.0, -100.0, 121.7, 238.9   # the grass (OSM pitch way/44650306 = the footprint's hole)
CROWN = [(-168.0, 0.25), (-165.0, 0.45), (-160.0, 0.58), (-151.0, 0.69), (-142.5, 0.79), (-134.0, 0.86), (-125.5, 0.76), (-117.0, 0.64),
         (-108.0, 0.50), (-103.0, 0.40), (-100.0, 0.25)]


def gz(x):
    """Pitch surface height at x (crowned about the long axis)."""
    x = min(max(x, GX0), GX1)
    for (x0, z0), (x1, z1) in zip(CROWN, CROWN[1:]):
        if x0 <= x <= x1:
            return z0 + (z1 - z0) * (x - x0) / (x1 - x0)
    return ZF


ZN = 0.60                                           # floor at the north fence (the ground rises to the north)
FLAT = [(-188.2, -184.0, 142.9, 239.5), (-184.0, -168.0, 115.6, 239.5), (-168.0, -100.0, 115.6, 121.7),
        (-168.0, -100.0, 238.9, 239.5), (-100.0, -91.7, 115.6, 237.3), (-100.0, -96.8, 237.3, 239.5),
        (-91.7, -89.6, 115.6, 213.0), (-89.6, -86.6, 115.6, 124.9), (-89.6, -86.6, 136.9, 213.0)]
for (x0, x1, y0, y1) in FLAT:
    rect(G, x0, x1, y0, y1, ZF, 'concrete')
    b.ramp(x0, x1, y0, y1, 'x', x0, ZF, x1, ZF)
for (x0, x1, y0, y1, zt) in ((-188.2, -101.4, 239.5, 244.3, ZN), (-101.4, -96.8, 239.5, 242.0, ZF + (ZN - ZF) * 2.5 / 4.8)):
    G.oface([(x0, y0, ZF), (x1, y0, ZF), (x1, y1, zt), (x0, y1, zt)], 'concrete', UP)
    b.ramp(x0, x1, y0, y1, 'y', y0, ZF, y1, zt)

# pitch: crowned turf, mowing stripes across (5.5 m), one walkable tile per crown facet
for (x0, z0), (x1, z1) in zip(CROWN, CROWN[1:]):
    G.oface([(x0, GY0, z0), (x1, GY0, z1), (x1, GY1, z1), (x0, GY1, z0)], 'turf', UP)
    b.ramp(x0, x1, GY0, GY1, 'x', x0, z0, x1, z1)

# --- markings (estimate: 110 x 64 m, see notes.json), goals, corner flags
PX0, PX1, PY0, PY1 = -166.0, -102.0, 125.3, 235.3
PCX, PCY = (PX0 + PX1) / 2, (PY0 + PY1) / 2
LW, LZ = 0.12, 0.025
XN = [c[0] for c in CROWN]


def line_y(x, y0, y1):
    z = gz(x) + LZ
    rect(G, x - LW / 2, x + LW / 2, y0, y1, z, 'line')


def line_x(x0, x1, y):
    xs = [x0] + [x for x in XN if x0 < x < x1] + [x1]
    for a, c in zip(xs, xs[1:]):
        G.oface([(a, y - LW / 2, gz(a) + LZ), (c, y - LW / 2, gz(c) + LZ), (c, y + LW / 2, gz(c) + LZ), (a, y + LW / 2, gz(a) + LZ)], 'line', UP)


def line_arc(cx, cy, r, a0, a1, n=40):
    for i in range(n):
        t0, t1 = a0 + (a1 - a0) * i / n, a0 + (a1 - a0) * (i + 1) / n
        pts = []
        for t, rr in ((t0, r - LW / 2), (t0, r + LW / 2), (t1, r + LW / 2), (t1, r - LW / 2)):
            x, y = cx + rr * math.cos(t), cy + rr * math.sin(t)
            pts.append((x, y, gz(x) + LZ))
        G.oface(pts, 'line', UP)


def line_box(x0, x1, y0, y1):
    line_x(x0 - LW / 2, x1 + LW / 2, y0); line_x(x0 - LW / 2, x1 + LW / 2, y1); line_y(x0, y0, y1); line_y(x1, y0, y1)


line_box(PX0, PX1, PY0, PY1)
line_x(PX0, PX1, PCY)
line_arc(PCX, PCY, 9.15, 0, 2 * math.pi, 48)
rect(G, PCX - 0.15, PCX + 0.15, PCY - 0.15, PCY + 0.15, gz(PCX) + LZ + 0.003, 'line')
for s, gy in ((1, PY0), (-1, PY1)):
    line_box(PCX - 20.16, PCX + 20.16, min(gy, gy + s * 16.5), max(gy, gy + s * 16.5))
    line_box(PCX - 9.16, PCX + 9.16, min(gy, gy + s * 5.5), max(gy, gy + s * 5.5))
    ang = math.acos(5.5 / 9.15)
    base = math.pi / 2 if s == 1 else -math.pi / 2
    line_arc(PCX, gy + s * 11.0, 9.15, base - ang, base + ang, 16)
    rect(G, PCX - 0.12, PCX + 0.12, gy + s * 11.0 - 0.12, gy + s * 11.0 + 0.12, gz(PCX) + LZ, 'line')
    z0 = gz(PCX)
    for gx in (PCX - 3.66, PCX + 3.66):       # goal: posts, crossbar, raked back frame, net as a light mesh
        prism(G, ngon(gx, gy - s * 0.06, 0.06, 8), z0, z0 + 2.44, 'line')
        beam(G, (gx, gy - s * 0.06, z0 + 2.44), (gx, gy - s * 2.0, z0 + 0.05), 0.05, 0.05, 'line')
        beam(G, (gx, gy - s * 2.0, z0 + 0.03), (gx, gy - s * 0.06, z0 + 0.03), 0.05, 0.05, 'line')
        G.oface([(gx, gy - s * 0.06, z0), (gx, gy - s * 2.0, z0), (gx, gy - s * 0.06, z0 + 2.44)], 'mesh_grey', (1, 0, 0))
        G.oface([(gx, gy - s * 0.06, z0), (gx, gy - s * 2.0, z0), (gx, gy - s * 0.06, z0 + 2.44)], 'mesh_grey', (-1, 0, 0))
        b.solid(gx - 0.08, gx + 0.08, min(gy, gy - s * 2), max(gy, gy - s * 2), z0 + 2.44)
    beam(G, (PCX - 3.72, gy - s * 0.06, z0 + 2.41), (PCX + 3.72, gy - s * 0.06, z0 + 2.41), 0.12, 0.12, 'line')
    beam(G, (PCX - 3.66, gy - s * 2.0, z0 + 0.05), (PCX + 3.66, gy - s * 2.0, z0 + 0.05), 0.05, 0.05, 'line')
    for want in ((0, -s, 1), (0, s, -1)):
        G.oface([(PCX - 3.66, gy - s * 0.06, z0 + 2.44), (PCX + 3.66, gy - s * 0.06, z0 + 2.44), (PCX + 3.66, gy - s * 2.0, z0 + 0.05),
                 (PCX - 3.66, gy - s * 2.0, z0 + 0.05)], 'mesh_grey', want)
    b.solid(PCX - 3.66, PCX + 3.66, gy - s * 2.0 - 0.08, gy - s * 2.0 + 0.08, z0 + 1.0)
for cx in (PX0, PX1):
    for cy in (PY0, PY1):
        line_arc(cx, cy, 1.0, 0, 2 * math.pi, 12)
        prism(G, ngon(cx, cy, 0.02, 4), gz(cx), gz(cx) + 1.5, 'line')
        fx = 0.4 if cx == PX0 else -0.4
        G.oface([(cx, cy, gz(cx) + 1.5), (cx + fx, cy, gz(cx) + 1.35), (cx, cy, gz(cx) + 1.2)], 'ucla_gold', (0, 1, 0))
        G.oface([(cx, cy, gz(cx) + 1.5), (cx + fx, cy, gz(cx) + 1.35), (cx, cy, gz(cx) + 1.2)], 'ucla_gold', (0, -1, 0))

# ------------------------------------------------------------------------------------------ west grandstand
SY0, SY1 = 148.4, 220.4            # lidar: tiers from y 148.4 to 220.4
XW = -172.7                        # back of the front walkway = riser of row 1
WALK = 1.70                        # elevated front walkway (lidar 1.72 above the base)
WX1, STX1 = -170.3, -169.0         # walkway front edge; outer edge of the stair strip in front of it
T, R, NR = 0.80, 0.37, 15
XB = XW - NR * T                   # back of the top row (-184.7)
ZT = WALK + NR * R                 # top row foot level (7.25)
AISLE = 1.3
NSEC = 6
AISLES = [SY0 + (SY1 - SY0) * k / NSEC for k in range(1, NSEC)]
SECT = [(SY0 + (SY1 - SY0) * i / NSEC + (AISLE / 2 if i else 0.0), SY0 + (SY1 - SY0) * (i + 1) / NSEC - (AISLE / 2 if i < NSEC - 1 else 0.0))
        for i in range(NSEC)]
CHAIR_SECT = (2, 3)                # the two centre sections have blue chairbacks (read from the 2021 photo)


def xr(k):                         # front (riser) x of row k = 1..NR
    return XW - (k - 1) * T


def zr(k):                         # foot level of row k (0 = the walkway)
    return WALK + k * R


# front walkway deck, its front fascia and underside
rect(B, XW, WX1, SY0, SY1, WALK, 'alu_deck')
vq(B, (WX1, SY0), (WX1, SY1), WALK - 0.25, WALK, 'alu', (1, 0, 0))
B.oface([(XW, SY0, WALK - 0.25), (WX1, SY0, WALK - 0.25), (WX1, SY1, WALK - 0.25), (XW, SY1, WALK - 0.25)], 'alu', (0, 0, -1), 0.5)
b.ramp(XW, WX1, SY0, SY1, 'x', XW, WALK, WX1, WALK)
west_seats = 0
for k in range(1, NR + 1):
    xa, xb_, z = xr(k), xr(k) - T, zr(k)
    vq(B, (xa, SY0), (xa, SY1), zr(k - 1), z, 'alu', (1, 0, 0))                 # closed riser
    rect(B, xb_, xa, SY0, SY1, z, 'alu_deck')                                   # footboard / tread
    b.ramp(xb_, xa, SY0, SY1, 'x', xb_, z, xa, z)
    for si, (y0, y1) in enumerate(SECT):
        chair = si in CHAIR_SECT
        sx0, sx1 = xb_ + 0.06, xb_ + 0.36
        if chair:
            plank(B, sx0, sx1 + 0.06, y0, y1, z + 0.40, z + 0.45, 'chair_blue', 0.5)
            plank(B, sx0 - 0.03, sx0 + 0.02, y0, y1, z + 0.45, z + 0.86, 'chair_blue', 0.5)   # backs
            west_seats += seat_row('west', 'chair', (sx0 + sx1) / 2, y0, y1, z + 0.45, 1, 0.5)
        else:
            plank(B, sx0, sx1, y0, y1, z + 0.40, z + 0.45, 'alu_seat')
            west_seats += seat_row('west', 'bench', (sx0 + sx1) / 2, y0, y1, z + 0.45, 1)
        n = max(2, int((y1 - y0) / 2.7))
        for i in range(n + 1):                                                    # seat brackets
            y = y0 + 0.2 + (y1 - y0 - 0.4) * i / n
            box(B, sx0 + 0.1, sx0 + 0.2, y - 0.03, y + 0.03, z, z + 0.40, 'alu', top=False)
    for a in AISLES:                                                              # aisle half step
        box(B, xa, xa + 0.36, a - AISLE / 2, a + AISLE / 2, zr(k - 1), zr(k - 1) + R / 2, 'alu_deck')
# stand ends (stepped profile closed with aluminium), sloping underside, back
prof = [(XW, WALK - 0.25)]
for k in range(1, NR + 1):
    prof += [(xr(k), zr(k)), (xr(k) - T, zr(k))]
prof += [(XB, ZT - 0.45)]
tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in prof]])
for y, s in ((SY0, -1), (SY1, 1)):
    for t in tris:
        B.oface([(prof[i][0], y, prof[i][1]) for i in t], 'alu', (0, s, 0), 0.85)
B.oface([(XW, SY0, WALK - 0.25), (XB, SY0, ZT - 0.45), (XB, SY1, ZT - 0.45), (XW, SY1, WALK - 0.25)], 'alu', (0.4, 0, -1), 0.45)
vq(B, (XB, SY0), (XB, SY1), ZT - 0.45, ZT, 'alu', (-1, 0, 0))
# steel frames under the stand every 6 m: back and mid columns, raked stringer, back X-bracing
NF = 12
for i in range(NF + 1):
    y = SY0 + 0.15 + (SY1 - SY0 - 0.3) * i / NF
    xm = (XW + XB) / 2
    for x, zt in ((XB + 0.15, ZT - 0.45), (xm, (WALK + ZT) / 2 - 0.35), (XW - 0.1, WALK - 0.25), (WX1 - 0.1, WALK - 0.25)):
        beam(B, (x, y, ZF), (x, y, zt), 0.14, 0.14, 'metal')
    beam(B, (XW - 0.1, y, WALK - 0.35), (XB + 0.15, y, ZT - 0.55), 0.12, 0.2, 'metal')
    if i < NF and i % 2 == 0:
        y2 = SY0 + 0.15 + (SY1 - SY0 - 0.3) * (i + 1) / NF
        beam(B, (XB + 0.15, y, ZF + 0.2), (XB + 0.15, y2, ZT - 0.7), 0.06, 0.06, 'metal')
        beam(B, (XB + 0.15, y2, ZF + 0.2), (XB + 0.15, y, ZT - 0.7), 0.06, 0.06, 'metal')
# aisle centre handrails (raked, on posts every three rows)
for a in AISLES:
    for k0 in range(1, NR, 3):
        k1 = min(k0 + 2, NR)
        p = (xr(k0) - 0.3, a, zr(k0) + 0.9); q = (xr(k1) - T + 0.2, a, zr(k1) + 0.9)
        beam(B, p, q, 0.05, 0.05, 'alu')
        beam(B, (p[0], a, zr(k0)), p, 0.05, 0.05, 'alu'); beam(B, (q[0], a, zr(k1)), q, 0.05, 0.05, 'alu')
# guards: back fence (chain link, 1.8 m), raked side guards, walkway front rail with gaps at the stair heads
GH = 1.1
vq(B, (XB, SY0), (XB, SY1), ZT, ZT + 1.8, 'mesh_grey', (1, 0, 0), both=True)
beam(B, (XB, SY0, ZT + 1.8), (XB, SY1, ZT + 1.8), 0.06, 0.06, 'alu')
for i in range(25):
    y = SY0 + (SY1 - SY0) * i / 24
    beam(B, (XB, y, ZT), (XB, y, ZT + 1.8), 0.06, 0.06, 'alu')
b.solid(XB - 0.2, XB + 0.05, SY0, SY1, ZT + 1.8)
for y, s in ((SY0, -1), (SY1, 1)):
    vq(B, (XW, y), (XB, y), (WALK, ZT), (WALK + GH, ZT + GH), 'mesh_grey', (0, s, 0), both=True)
    beam(B, (XW, y, WALK + GH), (XB, y, ZT + GH), 0.05, 0.05, 'alu')
    for k in range(0, NR + 1, 3):
        x = XW - k * T
        beam(B, (x, y, zr(k)), (x, y, zr(k) + GH), 0.05, 0.05, 'alu')
    b.solid(XB, XW, y - 0.1, y + 0.1, ZT + GH)

LAND = [(a - AISLE / 2, a + AISLE / 2) for a in (AISLES[1], AISLES[3])]   # stair-head landings on the front strip


def rail(acc, p, q, z0p, z0q, h=GH, mat='alu', posts=2.0, panel='mesh_grey'):
    """Guard rail p -> q on a base rising z0p -> z0q: top + mid rail, posts, light infill panel."""
    L = math.hypot(q[0] - p[0], q[1] - p[1])
    n = max(1, int(round(L / posts)))
    beam(acc, (p[0], p[1], z0p + h), (q[0], q[1], z0q + h), 0.05, 0.05, mat)
    beam(acc, (p[0], p[1], z0p + h * 0.5), (q[0], q[1], z0q + h * 0.5), 0.035, 0.035, mat)
    for i in range(n + 1):
        t = i / n
        x, y, z = p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, z0p + (z0q - z0p) * t
        beam(acc, (x, y, z), (x, y, z + h), 0.05, 0.05, mat)
    if panel:
        want = (-(q[1] - p[1]), q[0] - p[0], 0)
        vq(acc, p, q, (z0p + 0.08, z0q + 0.08), (z0p + h, z0q + h), panel, want, both=True)


cuts = [SY0] + [v for l in LAND for v in l] + [SY1]
for y0, y1 in zip(cuts[0::2], cuts[1::2]):
    rail(B, (WX1, y0), (WX1, y1), WALK, WALK)
    b.solid(WX1 - 0.1, WX1 + 0.1, y0, y1, WALK + GH)


def flight(x0, x1, yb, yt, zb, zt, n=10):
    """Aluminium stair along y from (yb, zb) up to (yt, zt): treads, closed risers, walkable ramp."""
    for i in range(n):
        ya, yc = yb + (yt - yb) * i / n, yb + (yt - yb) * (i + 1) / n
        z = zb + (zt - zb) * (i + 1) / n
        zp = zb + (zt - zb) * i / n
        rect(B, x0, x1, min(ya, yc), max(ya, yc), z, 'alu_deck')
        vq(B, (x0, ya), (x1, ya), zp, z, 'alu', (0, -1 if yt > yb else 1, 0))
    for x, s in ((x0, -1), (x1, 1)):
        B.oface([(x, yb, zb), (x, yt, zb), (x, yt, zt)], 'alu', (s, 0, 0), 0.8)
    b.ramp(x0, x1, min(yb, yt), max(yb, yt), 'y', yb, zb, yt, zt)


RUN = 4.4
# two front stairs: landing at the aisle head, flight down along the stand front (south one south, north one north)
for (l0, l1), s in zip(LAND, (-1, 1)):
    rect(B, WX1, STX1, l0, l1, WALK, 'alu_deck')
    B.oface([(WX1, l0, WALK - 0.2), (STX1, l0, WALK - 0.2), (STX1, l1, WALK - 0.2), (WX1, l1, WALK - 0.2)], 'alu', (0, 0, -1), 0.5)
    b.ramp(WX1, STX1, l0, l1, 'x', WX1, WALK, STX1, WALK)
    top = l0 if s < 0 else l1
    foot = top + s * RUN
    flight(WX1, STX1, foot, top, ZF, WALK)
    far = l1 if s < 0 else l0                                  # closed end of the landing
    rail(B, (WX1, far), (STX1, far), WALK, WALK, posts=1.3)
    b.solid(WX1, STX1, far - 0.1, far + 0.1, WALK + GH)
    rail(B, (STX1, far), (STX1, top), WALK, WALK, posts=1.3)
    rail(B, (STX1, top), (STX1, foot), WALK, ZF)
    b.solid(STX1 - 0.1, STX1 + 0.1, min(far, foot), max(far, foot), WALK + GH)
    for x in (WX1 - 0.1, STX1 - 0.1):
        beam(B, (x, far, ZF), (x, far, WALK - 0.2), 0.12, 0.12, 'metal')
# end stairs in line with the walkway
for top, s in ((SY0, -1), (SY1, 1)):
    foot = top + s * RUN
    flight(XW, WX1, foot, top, ZF, WALK)
    for x in (XW, WX1):
        rail(B, (x, top), (x, foot), WALK, ZF)
        b.solid(x - 0.1, x + 0.1, min(top, foot), max(top, foot), WALK + GH)

# press box: a grey modular unit on a steel platform behind the top rows (lidar: roof ~9.9 m, y 185..191)
BX0, BX1, BY0, BY1, BZ0, BZ1 = -188.0, -184.9, 183.4, 192.6, ZT + 0.15, ZT + 2.75
box(B, BX0, BX1, BY0, BY1, BZ0, BZ1, 'boxgrey', bottom=True)
box(B, BX0 - 0.1, BX1 + 0.25, BY0 - 0.1, BY1 + 0.1, BZ1, BZ1 + 0.1, 'alu', bottom=True)
fr = Frame((BX1, BY1), (BX1, BY0))                                       # east face (towards the pitch)
geom.shape(B, fr, geom.rect_pts(0.5, BY1 - BY0 - 0.5, BZ0 + 0.95, BZ0 + 1.95), w0=0.03, w1=0.0, mat='glass', outer_sides=True)
for u in (0.5, 2.55, 4.6, 6.65, BY1 - BY0 - 0.5):
    beam(B, fr.P(u, BZ0 + 0.95, 0.04), fr.P(u, BZ0 + 1.95, 0.04), 0.06, 0.04, 'alu')
for (x, y) in ((BX0 + 0.2, BY0 + 0.2), (BX0 + 0.2, BY1 - 0.2), (BX1 - 0.2, BY0 + 0.2), (BX1 - 0.2, BY1 - 0.2), (BX0 + 0.2, (BY0 + BY1) / 2)):
    beam(B, (x, y, ZF), (x, y, BZ0), 0.16, 0.16, 'metal')
b.solid(BX0, BX1, BY0, BY1, BZ1)
# its door landing on the south side, two steps up from the top row
box(B, BX0 + 0.3, BX1, BY0 - 1.2, BY0, BZ0 - 0.08, BZ0, 'alu_deck', bottom=True)
geom.shape(B, Frame((BX0 + 0.6, BY0), (BX1 - 0.6, BY0)), geom.rect_pts(0.4, 1.3, BZ0, BZ0 + 2.05), w0=0.03, w1=0.0, mat='dark', outer_sides=True)
rail(B, (BX0 + 0.3, BY0 - 1.2), (BX1, BY0 - 1.2), BZ0, BZ0, posts=1.4)
# camera platform (scaffold deck) behind the top row towards the south end
CY0, CY1 = 154.0, 157.2
box(B, XB - 2.4, XB - 0.1, CY0, CY1, ZT + 1.25, ZT + 1.33, 'alu_deck', bottom=True)
for (x, y) in ((XB - 2.3, CY0 + 0.1), (XB - 2.3, CY1 - 0.1), (XB - 0.2, CY0 + 0.1), (XB - 0.2, CY1 - 0.1)):
    beam(B, (x, y, ZF), (x, y, ZT + 2.4), 0.07, 0.07, 'alu')
for p, q in (((XB - 2.3, CY0 + 0.1), (XB - 2.3, CY1 - 0.1)), ((XB - 2.3, CY0 + 0.1), (XB - 0.2, CY0 + 0.1)), ((XB - 2.3, CY1 - 0.1), (XB - 0.2, CY1 - 0.1)),
             ((XB - 0.2, CY0 + 0.1), (XB - 0.2, CY1 - 0.1))):
    for zz in (ZT + 1.85, ZT + 2.4):
        beam(B, (*p, zz), (*q, zz), 0.05, 0.05, 'alu')
beam(B, (XB - 2.3, CY0 + 0.1, ZF + 0.3), (XB - 2.3, CY1 - 0.1, ZT + 1.2), 0.04, 0.04, 'alu')
beam(B, (XB - 2.3, CY1 - 0.1, ZF + 0.3), (XB - 2.3, CY0 + 0.1, ZT + 1.2), 0.04, 0.04, 'alu')

# blue pitch-side windscreen on a low fence in front of the stand, open at three places
WSX = -168.45
ws = [146.0, 158.0, 160.4, 183.2, 185.6, 208.4, 210.8, 223.0]
for y0, y1 in zip(ws[0::2], ws[1::2]):
    box(G, WSX - 0.03, WSX + 0.03, y0, y1, ZF + 0.08, ZF + 1.15, 'banner_blue', bottom=True)
    n = int((y1 - y0) / 3.0)
    for i in range(n + 1):
        y = y0 + (y1 - y0) * i / n
        beam(G, (WSX - 0.06, y, ZF), (WSX - 0.06, y, ZF + 1.2), 0.06, 0.06, 'alu')
    b.solid(WSX - 0.15, WSX + 0.15, y0, y1, ZF + 1.15)
    ym = (y0 + y1) / 2
    text_on(G, Frame((WSX + 0.03, ym + 4), (WSX + 0.03, ym - 4)), 'UCLA', 4.0, ZF + 0.32, 0.6, 0.0, mat='line', depth=0.02)

# ------------------------------------------------------------------------------------------ east side
# wall behind the bleachers: big brick end piers with stone caps, small brick piers, stucco panels (2023 photo)
EWX0, EWX1 = -89.9, -89.4
EY0, EY1 = 158.6, 209.4                    # end pier centres
WT = ZF + 3.0
NP = 8
for i in range(NP + 1):
    y = EY0 + (EY1 - EY0) * i / NP
    end = i in (0, NP)
    hw, top = (0.8, ZF + 4.1) if end else (0.38, WT + 0.12)
    cx = (EWX0 + EWX1) / 2
    box(B, cx - hw, cx + hw, y - hw, y + hw, ZF, top, 'brick')
    if end:
        box(B, cx - hw - 0.06, cx + hw + 0.06, y - hw - 0.06, y + hw + 0.06, ZF, ZF + 0.5, 'stone')
        box(B, cx - hw - 0.04, cx + hw + 0.04, y - hw - 0.04, y + hw + 0.04, top - 0.75, top - 0.6, 'stone')
        box(B, cx - hw - 0.1, cx + hw + 0.1, y - hw - 0.1, y + hw + 0.1, top, top + 0.22, 'stone', bottom=True)
        geom.pyramid(B, [(cx - hw, y - hw), (cx + hw, y - hw), (cx + hw, y + hw), (cx - hw, y + hw)], top + 0.22, top + 0.5, 'stone')
        b.solid(cx - hw, cx + hw, y - hw, y + hw, top + 0.3)
    if i < NP:
        y2 = EY0 + (EY1 - EY0) * (i + 1) / NP
        box(B, EWX0 + 0.08, EWX1 - 0.08, y, y2, ZF, WT - 0.25, 'stucco')
        box(B, EWX0, EWX1, y, y2, WT - 0.25, WT, 'brick', bottom=True)
        box(B, EWX0 + 0.04, EWX1 - 0.04, y, y2, ZF, ZF + 0.3, 'brick')
b.solid(EWX0, EWX1, EY0, EY1, WT)

# east bleachers: 8 low aluminium rows on an open frame, front guard rail with four aisle gaps
XE = -94.8
ET, ER, ENR = 0.61, 0.20, 8
EBY0, EBY1 = EY0 + 0.9, EY1 - 0.9
ENS = 5
EAISLE = 1.2
EA = [EBY0 + (EBY1 - EBY0) * k / ENS for k in range(1, ENS)]
ESECT = [(EBY0 + (EBY1 - EBY0) * i / ENS + (EAISLE / 2 if i else 0.0), EBY0 + (EBY1 - EBY0) * (i + 1) / ENS - (EAISLE / 2 if i < ENS - 1 else 0.0))
         for i in range(ENS)]
east_seats = 0
for k in range(1, ENR + 1):
    xa, z = XE + (k - 1) * ET, ZF + k * ER
    box(B, xa, xa + ET - 0.05, EBY0, EBY1, z - 0.04, z, 'alu_deck', bottom=True)          # foot plank
    vq(B, (xa, EBY0), (xa, EBY1), z - ER, z - 0.04, 'alu', (-1, 0, 0))                      # riser board
    b.ramp(xa, xa + ET, EBY0, EBY1, 'x', xa, z, xa + ET, z)
    for (y0, y1) in ESECT:
        plank(B, xa + ET - 0.33, xa + ET - 0.05, y0, y1, z + 0.38, z + 0.43, 'alu_seat')
        east_seats += seat_row('east', 'bench', xa + ET - 0.19, y0, y1, z + 0.43, -1)
XEB, ZET = XE + ENR * ET, ZF + ENR * ER
nfr = 16
for i in range(nfr + 1):
    y = EBY0 + 0.1 + (EBY1 - EBY0 - 0.2) * i / nfr
    beam(B, (XE + 0.1, y, ZF + 0.1), (XEB - 0.05, y, ZET - 0.08), 0.08, 0.08, 'metal')
    beam(B, (XEB - 0.05, y, ZF), (XEB - 0.05, y, ZET), 0.07, 0.07, 'metal')
    beam(B, (XE + 2.4, y, ZF), (XE + 2.4, y, ZF + 0.75), 0.07, 0.07, 'metal')
ecuts = [EBY0] + [v for a in EA for v in (a - EAISLE / 2, a + EAISLE / 2)] + [EBY1]
for y0, y1 in zip(ecuts[0::2], ecuts[1::2]):
    rail(B, (XE - 0.12, y0), (XE - 0.12, y1), ZF, ZF, h=1.05, posts=1.6, panel=None)
    b.solid(XE - 0.22, XE - 0.02, y0, y1, ZF + 1.05)
for y, s in ((EBY0, -1), (EBY1, 1)):
    rail(B, (XE - 0.12, y), (XEB, y), ZF, ZET, h=1.05, posts=1.25)
    b.solid(XE - 0.12, XEB, y - 0.1, y + 0.1, ZET + 1.05)
rect(G, XE - 1.4, XEB, EBY0, EBY1, ZF + 0.01, 'concrete')

# small prefab shed at the north end of the bleachers (2023 photo)
SX0, SX1, SYA, SYB = -94.6, -91.6, 210.7, 213.9
box(B, SX0, SX1, SYA, SYB, ZF, ZF + 2.2, 'stucco')
B.oface([(SX0 - 0.15, SYA - 0.1, ZF + 2.2), (SX0 - 0.15, SYB + 0.1, ZF + 2.2), ((SX0 + SX1) / 2, SYB + 0.1, ZF + 2.75), ((SX0 + SX1) / 2, SYA - 0.1, ZF + 2.75)], 'alu_deck', (-0.3, 0, 1))
B.oface([(SX1 + 0.15, SYA - 0.1, ZF + 2.2), (SX1 + 0.15, SYB + 0.1, ZF + 2.2), ((SX0 + SX1) / 2, SYB + 0.1, ZF + 2.75), ((SX0 + SX1) / 2, SYA - 0.1, ZF + 2.75)], 'alu_deck', (0.3, 0, 1))
for y, s in ((SYA, -1), (SYB, 1)):
    B.oface([(SX0, y, ZF + 2.2), (SX1, y, ZF + 2.2), ((SX0 + SX1) / 2, y, ZF + 2.75)], 'stucco', (0, s, 0))
geom.shape(B, Frame((SX0, SYB - 0.7), (SX0, SYA + 0.7)), geom.rect_pts(0.0, SYB - SYA - 1.4, ZF + 0.05, ZF + 1.95), w0=0.03, w1=0.0, mat='stucco', outer_sides=True)
beam(B, (SX0 - 0.04, (SYA + SYB) / 2, ZF + 0.05), (SX0 - 0.04, (SYA + SYB) / 2, ZF + 1.95), 0.03, 0.03, 'metal')
b.solid(SX0, SX1, SYA, SYB, ZF + 2.75)
# NE corner: a low single-storey block the lidar shows (roof ~4.3 m above the base). ESTIMATE: plain massing.
NX0, NX1, NY0, NY1, NZ = -95.2, -91.9, 216.0, 231.0, 4.3
box(B, NX0, NX1, NY0, NY1, ZF, NZ - 0.2, 'stucco')
box(B, NX0 - 0.03, NX1 + 0.03, NY0 - 0.03, NY1 + 0.03, ZF, ZF + 0.9, 'brick')
box(B, NX0 - 0.12, NX1 + 0.12, NY0 - 0.12, NY1 + 0.12, NZ - 0.2, NZ, 'stone', bottom=True)
b.solid(NX0, NX1, NY0, NY1, NZ)


# ------------------------------------------------------------------------------------------ perimeter
def fence(p, q, plinth=None, gaps=(), h=2.4, collide=True):
    """Black steel fence along the axis-aligned segment p -> q on a concrete plinth (the plinth's outer face
    goes down below the outside ground): posts every ~2.5 m, three rails, translucent picket panel."""
    L = math.hypot(q[0] - p[0], q[1] - p[1])
    d = ((q[0] - p[0]) / L, (q[1] - p[1]) / L)
    nrm = (-d[1], d[0], 0)
    zp0, zp1 = plinth if isinstance(plinth, tuple) else ((plinth, plinth) if plinth is not None else (ZF + 0.15, ZF + 0.15))
    P = lambda t: (p[0] + d[0] * t, p[1] + d[1] * t)
    zt = lambda t: zp0 + (zp1 - zp0) * t / L
    hw = 0.15
    c = [(p[0] - d[0] * hw + nrm[0] * hw, p[1] - d[1] * hw + nrm[1] * hw), (q[0] + d[0] * hw + nrm[0] * hw, q[1] + d[1] * hw + nrm[1] * hw),
         (q[0] + d[0] * hw - nrm[0] * hw, q[1] + d[1] * hw - nrm[1] * hw), (p[0] - d[0] * hw - nrm[0] * hw, p[1] - d[1] * hw - nrm[1] * hw)]
    zc = [zp0, zp1, zp1, zp0]
    G.oface([(c[i][0], c[i][1], zc[i]) for i in range(4)], 'concrete', UP)
    for i, j in ((0, 1), (1, 2), (2, 3), (3, 0)):
        mid = ((c[i][0] + c[j][0]) / 2 - (p[0] + q[0]) / 2, (c[i][1] + c[j][1]) / 2 - (p[1] + q[1]) / 2, 0)
        G.oface([(c[i][0], c[i][1], -2.4), (c[j][0], c[j][1], -2.4), (c[j][0], c[j][1], zc[j]), (c[i][0], c[i][1], zc[i])], 'concrete', mid, 0.9)
    cuts = [0.0]
    for g0, g1 in gaps:
        cuts += [g0, g1]
    cuts.append(L)
    for a0, a1 in zip(cuts[0::2], cuts[1::2]):
        if a1 - a0 < 0.3:
            continue
        P0, P1 = P(a0), P(a1)
        for f in (0.12, 0.55, 1.0):
            beam(G, (*P0, zt(a0) + h * f), (*P1, zt(a1) + h * f), 0.05, 0.05, 'fence_black')
        vq(G, P0, P1, (zt(a0) + 0.1, zt(a1) + 0.1), (zt(a0) + h, zt(a1) + h), 'fence_panel', nrm, both=True)
        n = max(1, int(round((a1 - a0) / 2.5)))
        for i in range(n + 1):
            t = a0 + (a1 - a0) * i / n
            beam(G, (*P(t), zt(t)), (*P(t), zt(t) + h + 0.08), 0.08, 0.08, 'fence_black')
        if collide:
            b.solid(min(P0[0], P1[0]) - 0.2, max(P0[0], P1[0]) + 0.2, min(P0[1], P1[1]) - 0.2, max(P0[1], P1[1]) + 0.2, max(zp0, zp1) + h)


GATES = []
# south and south-east
fence((-184.0, 115.6), (-86.6, 115.6))
fence((-86.6, 115.6), (-86.6, 124.9))
fence((-86.6, 124.9), (-89.6, 124.9))
# main entry on the recess of the east side (Levine / Leichtman Family Foundation Entry): brick piers, sign beam
GX = -89.6
PA, PB = (127.0, 128.8), (133.0, 134.8)                # the two piers along y; 4.2 m clear between them
fence((GX, 124.9), (GX, PA[0]))
fence((GX, PB[1]), (GX, 136.9))
PH = ZF + 5.8
for (y0, y1) in (PA, PB):
    cy, hw = (y0 + y1) / 2, 0.9
    oct_ = [(GX + hw * math.cos(math.radians(22.5 + 45 * i)) / math.cos(math.radians(22.5)), cy + hw * math.sin(math.radians(22.5 + 45 * i)) / math.cos(math.radians(22.5))) for i in range(8)]
    oct_ = [(GX + (x - GX) * 1.0, y) for x, y in oct_]
    sc = lambda f: [(GX + (x - GX) * f, cy + (y - cy) * f) for x, y in oct_]
    prism(B, oct_, ZF, PH - 0.25, 'brick')
    prism(B, sc(1.04), ZF, ZF + 0.35, 'stone')
    prism(B, sc(1.03), PH - 1.25, PH - 1.05, 'stone')
    prism(B, sc(1.06), PH - 0.25, PH, 'stone', bottom=True)
    b.solid(GX - 0.9, GX + 0.9, y0, y1, PH)
gf = Frame((GX, PB[0]), (GX, PA[1]))                  # u runs north -> south, +w = east (outside)
SB0, SB1 = ZF + 3.35, ZF + 3.95
geom.shape(B, gf, geom.rect_pts(-0.1, 4.3, SB0, SB1), w0=0.09, w1=-0.09, mat='sign_dark', outer_sides=True, back=True)
for w_, flip in ((0.09, False), (-0.09, True)):
    text_on(B, gf, 'WALLIS ANNENBERG STADIUM', 2.1, SB0 + 0.2, 0.26, w_, flip, mat='ucla_gold', depth=0.02)
for y, s in ((PA[1], 1), (PB[0], -1)):                  # open gate leaves swung in towards the pitch
    for zz in (ZF + 0.15, ZF + 1.4, ZF + 2.6):
        beam(G, (GX, y + s * 0.08, zz), (GX - 2.0, y + s * 0.08, zz), 0.05, 0.05, 'fence_black')
    for t in (0.0, 1.0, 2.0):
        beam(G, (GX - t, y + s * 0.08, ZF + 0.1), (GX - t, y + s * 0.08, ZF + 2.65), 0.06, 0.06, 'fence_black')
    vq(G, (GX, y + s * 0.08), (GX - 2.0, y + s * 0.08), ZF + 0.15, ZF + 2.6, 'fence_panel', (0, s, 0), both=True)
    b.solid(GX - 2.0, GX, y + s * 0.08 - 0.12, y + s * 0.08 + 0.12, ZF + 2.65)
G.oface([(GX - 0.3, PB[1] + 0.02, ZF + 0.0), (GX - 0.3, PA[0] - 0.02, ZF + 0.0), (GX + 0.3, PA[0] - 0.02, ZF), (GX + 0.3, PB[1] + 0.02, ZF)], 'paving', UP)
# forecourt: paved apron falling from the floor to the walk outside (the terrain takes over where it is higher)
AX1, AZ1 = -83.6, -0.25
G.oface([(GX, 124.9, ZF + 0.005), (AX1, 124.9, AZ1), (AX1, 136.9, AZ1), (GX, 136.9, ZF + 0.005)], 'paving', UP)
for y, s in ((124.9, -1), (136.9, 1)):
    G.oface([(GX, y, -1.5), (AX1, y, -1.5), (AX1, y, AZ1), (GX, y, ZF)], 'concrete', (0, s, 0))
b.ramp(GX, AX1, 124.9, 136.9, 'x', GX, ZF, AX1, AZ1)
GATES.append({'name': 'Levine / Leichtman Family Foundation Entry (east)', 'a': [GX, -PA[1]], 'b': [GX, -PB[0]]})
fence((-89.6, 136.9), (-86.6, 136.9))
fence((-86.6, 136.9), (-86.6, 158.0))
fence((-86.6, 158.0), (-88.8, 158.0))
# (the wall behind the east bleachers is the boundary from y 158.6 to 209.4)
fence((-89.65, 210.25), (-89.65, 213.0))
fence((-89.65, 213.0), (-91.7, 213.0), plinth=(ZF + 0.15, 1.6))
fence((-91.7, 213.0), (-91.7, 237.3), plinth=(1.6, 2.3), h=1.8)          # the ground outside is ~2 m up here
fence((-91.7, 237.3), (-96.8, 237.3), plinth=2.3, h=1.8)
fence((-96.8, 237.3), (-96.8, 242.0), plinth=2.3, h=1.8)
fence((-96.8, 242.0), (-101.4, 242.0), plinth=2.2, h=1.8)
# north: between the two older buildings (their own OSM blocks close the corners), a plain gate. ESTIMATE.
NGX0, NGX1 = -139.8, -136.2
fence((-114.1, 244.3), (-160.0, 244.3), plinth=ZN + 0.1, gaps=[(-114.1 - NGX1, -114.1 - NGX0)])
for x in (NGX0, NGX1):
    box(G, x - 0.12, x + 0.12, 244.18, 244.42, ZN, ZN + 2.9, 'fence_black')
    b.solid(x - 0.14, x + 0.14, 244.1, 244.5, ZN + 2.9)
beam(G, (NGX0, 244.3, ZN + 2.8), (NGX1, 244.3, ZN + 2.8), 0.1, 0.1, 'fence_black')
G.oface([(NGX1, 244.0, ZN), (NGX0, 244.0, ZN), (NGX0, 246.3, ZN + 0.1), (NGX1, 246.3, ZN + 0.1)], 'concrete', UP)
GATES.append({'name': 'north gate', 'a': [NGX0, -244.3], 'b': [NGX1, -244.3]})
fence((-173.3, 244.4), (-188.2, 244.4), plinth=ZN + 0.1)
fence((-188.2, 244.4), (-188.2, 142.9))
fence((-188.2, 142.9), (-184.0, 142.9))
fence((-184.0, 142.9), (-184.0, 115.6))

# ------------------------------------------------------------------------------------------ scoreboard, lights
# Daktronics LED video board (Wikipedia). ESTIMATE: its place (north end, west of the gate) and size.
SBX, SBY = -151.0, 242.9
for x in (SBX - 2.8, SBX + 2.8):
    box(B, x - 0.22, x + 0.22, SBY - 0.22, SBY + 0.22, ZF, ZF + 3.6, 'metal')
    b.solid(x - 0.25, x + 0.25, SBY - 0.25, SBY + 0.25, ZF + 3.6)
box(B, SBX - 4.6, SBX + 4.6, SBY - 0.3, SBY + 0.3, ZF + 3.6, ZF + 8.4, 'banner_blue', bottom=True)
B.oface([(SBX - 4.3, SBY - 0.31, ZF + 3.9), (SBX + 4.3, SBY - 0.31, ZF + 3.9), (SBX + 4.3, SBY - 0.31, ZF + 7.4), (SBX - 4.3, SBY - 0.31, ZF + 7.4)], 'board', (0, -1, 0))
text_on(B, Frame((SBX - 4.6, SBY - 0.3), (SBX + 4.6, SBY - 0.3)), 'UCLA', 4.6, ZF + 7.62, 0.6, 0.0, mat='ucla_gold', depth=0.03)

# light masts (lidar: ~30 m; places estimated from the lidar parts and the 2021 photo)
POLES = [(-187.7, 174.0), (-187.7, 213.0), (-88.0, 150.0), (-87.4, 205.0)]   # (NE mast clear of the fence corner: no pocket)
for (x, y) in POLES:
    top = 28.0
    prism(B, ngon(x, y, 0.5, 8), ZF, ZF + 0.6, 'concrete')
    geom.frustum(B, ngon(x, y, 0.33, 8), ZF + 0.6, ngon(x, y, 0.18, 8), top, 'metal')
    d = Vector((PCX - x, PCY - y, 0)).normalized()
    for row, (half, nl) in enumerate(((3.3, 7), (2.4, 5))):
        zc = top + 1.3 - row * 1.25
        fr = Frame((x - d.y * half, y + d.x * half), (x + d.y * half, y - d.x * half))   # +w faces the pitch
        beam(B, fr.P(0, zc, 0), fr.P(2 * half, zc, 0), 0.14, 0.14, 'metal')
        for c in range(nl):
            u = 0.25 + c * (2 * half - 1.0) / (nl - 1)
            geom.shape(B, fr, geom.rect_pts(u, u + 0.55, zc - 0.5, zc + 0.1), w0=0.42, w1=0.12, mat='metal', outer_sides=True)
            geom.shape(B, fr, geom.rect_pts(u + 0.05, u + 0.5, zc - 0.45, zc + 0.05), w0=0.43, w1=0.42, mat='lamp', outer_sides=True)
    beam(B, (x, y, top), (x, y, top + 1.5), 0.2, 0.2, 'metal')
    b.solid(x - 0.45, x + 0.45, y - 0.45, y + 0.45, top)

# ------------------------------------------------------------------------------------------ checks, manifest
_cl = min(gz(x) - sitekit.terrain_h(x, y) + 2.5 for x in np.arange(GX0, GX1 + 0.01, 1.0) for y in np.arange(GY0, GY1 + 0.01, 1.0))
print('wallis: pitch clearance over the game terrain (min) %.2f m; west seats %d, east seats %d, seat rows %d'
      % (_cl, west_seats, east_seats, len(SEATS)))

APRON = [(-188.2, 244.4), (-188.2, 142.9), (-184.0, 142.9), (-184.0, 115.6), (-86.6, 115.6), (-86.6, 124.9), (-89.6, 124.9), (-89.6, 136.9),
         (-86.6, 136.9), (-86.6, 213.0), (-91.7, 213.0), (-91.7, 237.3), (-96.8, 237.3), (-96.8, 242.0), (-101.4, 242.0), (-101.4, 244.3)]
sitekit.manifest_extras(b, gates=GATES, apron=[[x, -y] for x, y in APRON], seats=SEATS)
