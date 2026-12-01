"""Kerckhoff Hall (Allison & Allison, dedicated 1931), UCLA's original student union, as a ucla_arch spec.

Collegiate Gothic: dark red brick with buff cast-stone trim; a square entrance tower at the west end
of the north (lawn) front, with octagonal corner turrets ending in crocketed spires, a crenellated
parapet, a stone oriel and a triple pointed-arch porch; a long north range with stone buttresses
ending in pinnacles, gabled wall dormers, stone-mullioned windows and two-storey stone bay windows
with pointed lights; a lower flat-topped west wing; the east courtyard (Kerckhoff patio).

Footprint OSM way/422876581. Heights are estimated from Commons photos (see
data/arch/kerckhoff_hall/refs/notes.json): range wall top 13.8 m, tower 9 m wide with its parapet at
21 m and turret spires to ~28 m, west wing 8.4 m (two storeys), low-pitched (0.3) range roofs that do not
show above the copings from the lawn. OSM height 25.9 m copies Ackerman's and is not used.

The kit's vocabulary is Romanesque, so the Gothic pieces (pointed openings, stone mullions, label
moulds, buttresses, pinnacles, wall dormers, crenellations, octagonal spired turrets, oriels) are
built here with ucla_arch.geom primitives.
"""

import math

import numpy as np

from ucla_arch import *
from ucla_arch import geom, materials, textures
from ucla_arch.geom import Acc, Frame, fbox, shape, rect_pts, beam, prism, pyramid, ngon, box

b = Building('kerckhoff_hall', osm='way/422876581')
B = b.B


# ----------------------------------------------------------------------------------------------
# materials: slate roof (not in the kit) and a beige louvre for the rooftop plant screen
# ----------------------------------------------------------------------------------------------
def _slate():
    W = H = 512
    U, V = textures.uv_grid(W, H, 2.0, 2.0)
    col, hgt = textures.stone_field(U, V, 0.25, 0.4, 5, joint=0.012, seed=71, base=np.array((0.30, 0.31, 0.33)), var=0.10)
    lip = np.clip((V / 0.25 - np.floor(V / 0.25)) / 0.18, 0, 1)
    n = textures.vnoise(W, H, 32, 32, 3, 72)
    col = col * ((0.72 + 0.28 * lip) * (0.9 + 0.16 * n))[..., None]
    return dict(color=col, normal=textures.normal_from_height(hgt * 0.6 + lip * 0.4, 5.0))


materials.define('slate', texture=_slate, tile=(2.0, 2.0), rough=0.7, nstrength=1.2, roof=True)
materials.define('louvre', color=(0.78, 0.70, 0.55), rough=0.8)
materials.define('stucco', color=(0.86, 0.83, 0.76), rough=0.9)


# ----------------------------------------------------------------------------------------------
# Gothic openings: pointed arch outline patched into the kit's opening polygons
# ----------------------------------------------------------------------------------------------
def pointed_pts(u0, u1, v0, v1, seg=6, k=0.8):
    """Two-centred pointed arch, radius k*width; v1 is the apex."""
    w = u1 - u0; r = k * w; uc = (u0 + u1) / 2
    h = math.sqrt(r * r - (r - w / 2) ** 2)
    s = v1 - h
    pts = [(u0, v0), (u1, v0), (u1, s)]
    a_end = math.acos((r - w / 2) / r)
    for i in range(1, seg + 1):                     # right arc: centre (u1 - r, s)
        t = a_end * i / seg
        pts.append((u1 - r + r * math.cos(t), s + r * math.sin(t)))
    for i in range(seg - 1, 0, -1):                 # left arc: centre (u0 + r, s)
        t = a_end * i / seg
        pts.append((u0 + r - r * math.cos(t), s + r * math.sin(t)))
    pts.append((u0, s))
    # drop the duplicated apex
    out = []
    for p in pts:
        if not out or abs(out[-1][0] - p[0]) + abs(out[-1][1] - p[1]) > 1e-6:
            out.append(p)
    return out


def pointed_spring(o):
    w = o['u1'] - o['u0']; r = 0.8 * w
    return o['v1'] - math.sqrt(r * r - (r - w / 2) ** 2)


_kit_op_poly = geom.op_poly


def _op_poly(o):
    if o['k'] == 'pointed':
        return pointed_pts(o['u0'], o['u1'], o['v0'], o['v1'], o.get('seg', 6))
    return _kit_op_poly(o)


geom.op_poly = _op_poly


def TW(w, v0, v1, lights=2, transom=None, kind='rect', u=None, label=True, fill='glass', d=0.24):
    """Tudor/Gothic window: stone reveals, stone mullions (lights), optional transom, label mould."""
    o = Win(w, v0, v1, kind=kind, u=u, d=d, rmat='stone', mullions=False, sill=True, fill=fill)
    o['lights'], o['transom'], o['label'] = lights, transom, label
    return o


def _top_at(o, u):
    if o['k'] != 'pointed':
        return o['v1']
    poly = pointed_pts(o['u0'], o['u1'], o['v0'], o['v1'])
    best = o['v0']
    for a, c in zip(poly, poly[1:] + poly[:1]):
        if min(a[0], c[0]) - 1e-6 <= u <= max(a[0], c[0]) + 1e-6 and abs(c[0] - a[0]) > 1e-6:
            t = (u - a[0]) / (c[0] - a[0]); best = max(best, a[1] + t * (c[1] - a[1]))
    return best


def dress(acc, fr, o):
    """Stone mullions, transom, a flush stone surround and a label (hood) mould for one opening."""
    u0, u1, v0, v1 = o['u0'], o['u1'], o['v0'], o['v1']
    d = o.get('d', 0.24)
    n = o.get('lights', 1)
    for i in range(1, n):
        u = u0 + (u1 - u0) * i / n
        fbox(acc, fr, u - 0.055, u + 0.055, v0, _top_at(o, u), -0.03, -d + 0.02, 'stone')
    if o.get('transom'):
        tv = o['transom']
        fbox(acc, fr, u0, u1, tv - 0.06, tv + 0.06, -0.03, -d + 0.02, 'stone')
    if o['k'] == 'pointed':
        outer = pointed_pts(u0 - 0.16, u1 + 0.16, v0, v1 + 0.2)
        shape(acc, fr, outer, [pointed_pts(u0, u1, v0, v1)], w0=0.05, w1=0.0, mat='stone', outer_sides=True)
        if o.get('label'):
            sp = pointed_spring(o)
            arc = [p for p in pointed_pts(u0 - 0.27, u1 + 0.27, v0, v1 + 0.3) if p[1] >= sp - 1e-6]
            arc = sorted(arc[2:], key=lambda p: (p[0] > (u0 + u1) / 2, p[1] if p[0] <= (u0 + u1) / 2 else -p[1]))
            arc = [(u0 - 0.27, sp - 0.3)] + arc + [(u1 + 0.27, sp - 0.3)]
            for p, q in zip(arc, arc[1:]):
                beam(acc, fr.P(p[0], p[1], 0.07), fr.P(q[0], q[1], 0.07), 0.14, 0.14, 'stone')
    else:
        shape(acc, fr, rect_pts(u0 - 0.16, u1 + 0.16, v0, v1 + 0.16), [rect_pts(u0, u1, v0, v1)], w0=0.05, w1=0.0,
              mat='stone', outer_sides=True)
        if o.get('label'):
            fbox(acc, fr, u0 - 0.32, u1 + 0.32, v1 + 0.16, v1 + 0.32, 0.14, 0.0, 'stone')
            for e in (u0 - 0.32, u1 + 0.18):
                fbox(acc, fr, e, e + 0.14, v1 - 0.28, v1 + 0.16, 0.14, 0.0, 'stone')


class GWall(Wall):
    """Wall register whose openings get Gothic dressing (dress())."""

    def build(self, ctx):
        super().build(ctx)
        for o in self.ops(ctx):
            if o.get('lights') is not None:
                dress(ctx.acc, ctx.fr, o)


# ----------------------------------------------------------------------------------------------
# profile extrusion in a wall frame, buttresses, pinnacles, dormers, crenellations
# ----------------------------------------------------------------------------------------------
def fext(acc, fr, u0, u1, prof, mat):
    """Extrude a (w, v) profile across u0..u1 of frame fr."""
    tmp = Acc('tmp')
    geom.extrude_profile_x(tmp, prof, u0, u1, mat, skip_bottom=True)
    for f, m, ao in zip(tmp.F, tmp.M, tmp.AO):
        pts = [fr.P(tmp.V[i][0], tmp.V[i][2], tmp.V[i][1]) for i in f]
        acc.face(list(reversed(pts)), m, list(reversed(ao)))


def pinnacle(acc, x, y, z0, a=0.36, shaft=1.3, cap=1.0, mat='stone'):
    prism(acc, ngon(x, y, a, 4, math.pi / 4), z0, z0 + shaft, mat)
    prism(acc, ngon(x, y, a + 0.06, 4, math.pi / 4), z0 + shaft, z0 + shaft + 0.12, mat)
    pyramid(acc, ngon(x, y, a + 0.02, 4, math.pi / 4), z0 + shaft + 0.12, z0 + shaft + 0.12 + cap, mat)


def buttress(fr, u, top, w=0.6, p0=0.5, p1=0.34, step=4.6, pin=True, acc=None):
    """Stone buttress at u: deeper below `step`, a weathered set-back, then up to `top`; a square
    pinnacle above the wall top."""
    acc = acc or B
    prof = [(0.0, 0.0), (p0, 0.0), (p0, step), (p1, step + 0.35), (p1, top - 0.3), (0.0, top)]
    fext(acc, fr, u - w / 2, u + w / 2, prof, 'stone')
    if pin:
        x, y = fr.P(u, 0, p1 / 2 - 0.05)[:2]
        pinnacle(acc, x, y, top - 0.3, a=w / 2 - 0.03, shaft=1.5, cap=0.9)


def gabled_outline(L, top, dormers, rise=1.0, apex_h=2.6):
    """Wall outline: flat top at `top` with wall dormers [(uc, w)] rising to a gable."""
    pts = [(0.0, 0.0), (L, 0.0), (L, top)]
    for uc, w in sorted(dormers, reverse=True):
        a, c = uc - w / 2, uc + w / 2
        pts += [(c, top), (c, top + rise), (uc, top + apex_h), (a, top + rise), (a, top)]
    pts.append((0.0, top))
    return pts


def dormer_dress(fr, uc, w, top, rise=1.0, apex_h=2.6, pitch=None, roof_eave=None, D=2.4):
    """Stone coping on a wall dormer's gable, a finial, and a short slate roof behind it (D deep),
    closed at the back by a small brick gable down to the main roof."""
    pitch = PITCH if pitch is None else pitch
    roof_eave = EAVE if roof_eave is None else roof_eave
    a, c = uc - w / 2, uc + w / 2
    sh, ap = top + rise, top + apex_h
    for p, q in (((a - 0.08, sh - 0.05), (uc, ap + 0.08)), ((c + 0.08, sh - 0.05), (uc, ap + 0.08))):
        beam(B, fr.P(p[0], p[1], 0.06), fr.P(q[0], q[1], 0.06), 0.42, 0.2, 'stone')
    for e in (a, c):
        fbox(B, fr, e - 0.18, e + 0.18, sh - 0.25, sh, 0.12, -0.1, 'stone')
    x, y = fr.P(uc, 0, -0.05)[:2]
    pinnacle(B, x, y, ap, a=0.16, shaft=0.4, cap=0.55)
    # short roof behind the gable (the main roofs are low-pitched and hidden behind the copings)
    rz = ap - 0.25
    zr = roof_eave + D * pitch          # main roof height at the dormer's back
    for e in (a - 0.12, c + 0.12):
        B.face([fr.P(e, sh - 0.05, 0.0), fr.P(e, sh - 0.05, -D), fr.P(uc, rz, -D), fr.P(uc, rz, 0.0)], 'slate')
    for e in (a, c):   # side cheeks down to the main roof
        quad = [fr.P(e, roof_eave, 0.0), fr.P(e, sh - 0.05, 0.0), fr.P(e, sh - 0.05, -D), fr.P(e, zr, -D)]
        B.oface(quad, 'brick', tuple(fr.d * (1 if e == c else -1)))
    back = [fr.P(a, zr, -D), fr.P(c, zr, -D), fr.P(c, sh - 0.05, -D), fr.P(uc, rz, -D), fr.P(a, sh - 0.05, -D)]
    B.oface(back, 'brick', tuple(-fr.n))


def coping(fr, outline, z_skip=None, w=0.45, h=0.18):
    """Stone coping beams along the upper chain of an outline (horizontal runs only)."""
    for p, q in zip(outline, outline[1:] + outline[:1]):
        if abs(p[1] - q[1]) < 1e-6 and p[1] > 1.0 and abs(p[0] - q[0]) > 0.2:
            u0, u1 = sorted((p[0], q[0]))
            fbox(B, fr, u0 - 0.05, u1 + 0.05, p[1], p[1] + h, 0.1, 0.1 - w, 'stone')


def crenellate(fr, top, merlon=0.8, gap=0.6, h=0.75, back=0.35, u0=0.0, u1=None):
    u1 = fr.L if u1 is None else u1
    n = max(1, int((u1 - u0 + gap) / (merlon + gap)))
    span = n * merlon + (n - 1) * gap
    s = u0 + (u1 - u0 - span) / 2
    fbox(B, fr, u0, u1, top - 0.2, top, 0.12, -back, 'stone')
    for i in range(n):
        a = s + i * (merlon + gap)
        fbox(B, fr, a, a + merlon, top, top + h, 0.08, -back, 'stone')
        fbox(B, fr, a - 0.03, a + merlon + 0.03, top + h, top + h + 0.1, 0.11, -back - 0.03, 'stone')


# ----------------------------------------------------------------------------------------------
# heights
# ----------------------------------------------------------------------------------------------
BASE = 0.9          # cast-stone water table
TOP = 13.8          # range wall top (coping)
EAVE = 13.6         # range roof meets the wall just under the coping
PITCH = 0.3         # low pitch: from the lawn no main roof shows above the copings (photos)
WTOP = 8.4          # west wing parapet top: two storeys, about 0.4 x the tower parapet in the photos
TWR = 21.0          # tower parapet top (crenellations above); ~1.55 x the range coping in the photos
F2, F3, F4 = (5.2, 7.6), (8.6, 11.0), (12.0, 14.6)   # upper window bands (sill, head)


def plinth(fr, gaps=()):
    """Cast-stone plinth (proud of the brick) with a water-table moulding, broken at doors."""
    segs, cur = [], 0.0
    for a, c in sorted(gaps):
        if a > cur:
            segs.append((cur, a))
        cur = max(cur, c)
    if cur < fr.L:
        segs.append((cur, fr.L))
    for a, c in segs:
        fbox(B, fr, a, c, 0.0, BASE, 0.08, 0.0, 'stone')
        fbox(B, fr, a, c, BASE - 0.05, BASE + 0.12, 0.14, 0.0, 'stone')


def _door_gap(door):
    return [(door['u'] - door['w'] / 2 - 0.05, door['u'] + door['w'] / 2 + 0.05)] if door else []


def range_facade(fr, bays, dormer_at=(), bay_windows=(), door=None, top=TOP, buttresses=None, pins=True, ground=(1.4, 4.2)):
    """North-range style elevation: stone plinth, brick, Tudor windows per bay, wall dormers."""
    L = fr.L
    centers = bays
    dormers = [(c, 2.4) for c in dormer_at]
    regs_extra = [TW(2.0, F4[0], F4[1], lights=2, u=c) for c in dormer_at]
    per_ground = [TW(2.2, ground[0], ground[1], lights=3, transom=ground[0] + 2.0)]
    ex = list(regs_extra) + ([door] if door else [])
    facade(b, fr, centers=centers, registers=[
        GWall(0, top + 2.6 if dormers else top, 'brick', outline=gabled_outline(L, top, dormers) if dormers else None,
              per_bay=per_ground + [TW(1.9, F2[0], F2[1], lights=2), TW(1.9, F3[0], F3[1], lights=2)],
              extra=ex, bays=[c for c in centers if not any(abs(c - bw) < 0.1 for bw in bay_windows)]),
    ])
    plinth(fr, _door_gap(door))
    coping(fr, gabled_outline(L, top, dormers) if dormers else rect_pts(0, L, 0, top))
    for c, w in dormers:
        dormer_dress(fr, c, w, top)
    bs = buttresses if buttresses is not None else [(a + c) / 2 for a, c in zip(centers, centers[1:])]
    for u in bs:
        buttress(fr, u, top, pin=pins)
    return centers


def bay_window(fr, u0, u1, depth, v_top, z_rows=((1.2, 4.0), (4.7, 7.9)), parapet=True):
    """Two-storey canted stone bay with pointed lights: front face + two 45-degree cheeks."""
    c = depth  # cheek length along u equals depth for 45 degrees
    pts = [fr.P(u0, 0, 0)[:2], fr.P(u0 + c, 0, depth)[:2], fr.P(u1 - c, 0, depth)[:2], fr.P(u1, 0, 0)[:2]]
    faces = [Frame(pts[0], pts[1]), Frame(pts[1], pts[2]), Frame(pts[2], pts[3])]
    for k, f in enumerate(faces):
        L = f.L
        nl = 4 if k == 1 else 1
        lw = (L - 0.5) / nl
        ops = []
        for (va, vb) in z_rows:
            for i in range(nl):
                uc = 0.25 + lw * (i + 0.5)
                o = dict(k='pointed', u0=uc - lw / 2 + 0.07, u1=uc + lw / 2 - 0.07, v0=va, v1=vb, d=0.14, fill='glass', no_mullions=True)
                ops.append(o)
        geom.wall(B, f, rect_pts(0, L, 0, v_top), ops, 'stone')
        for (va, vb) in z_rows:
            fbox(B, f, 0, L, va - 0.15, va, 0.08, 0.0, 'stone')
            for i in range(1, nl):
                pass
        fbox(B, f, 0, L, v_top - 0.25, v_top, 0.1, 0.0, 'stone')
        if parapet:
            fbox(B, f, 0, L, v_top, v_top + 0.7, 0.0, -0.25, 'stone')
            fbox(B, f, -0.02, L + 0.02, v_top + 0.7, v_top + 0.82, 0.06, -0.3, 'stone')
    # roof of the bay (flat, behind its parapet)
    B.oface([(*pts[0], v_top), (*pts[1], v_top), (*pts[2], v_top), (*pts[3], v_top)], 'flatroof', (0, 0, 1))


# ----------------------------------------------------------------------------------------------
# NORTH RANGE (lawn front east of the tower), x 41.4 .. 65.5
# ----------------------------------------------------------------------------------------------
YN = -37.9
frN = b.frame((65.5, YN), (46.9, YN))            # u from east end
#   bay centres (u): 0=east corner.  bays at x 63.0, 58.0(bay window), 53.4, 48.9(bay window)
cN = [65.5 - x for x in (62.8, 58.1, 53.5, 48.9)]
range_facade(frN, cN, dormer_at=[cN[0], cN[2]], bay_windows=(cN[1], cN[3]), buttresses=[65.5 - x for x in (60.6, 55.8, 51.2)])
bay_window(frN, 65.5 - 60.2, 65.5 - 56.0, 0.85, 8.6)
bay_window(frN, 65.5 - 51.0, 65.5 - 46.9, 0.85, 8.6)
frN2 = b.frame((46.9, -38.9), (41.4, -38.9))
range_facade(frN2, [2.75], dormer_at=[2.75])

# ----------------------------------------------------------------------------------------------
# NE block: east front (Westwood Plaza side) and south front onto the patio
# ----------------------------------------------------------------------------------------------
def gable_end(fr, apex, wins, door=None, low=TOP):
    L = fr.L
    facade(b, fr, [GWall(0, low, 'brick', extra=wins + ([door] if door else [])),
                   Gable(low, low, apex, extra=[TW(1.0, low + 0.3, apex - 0.85, kind='pointed', lights=1, u=L / 2)], chevron=False)],
           ends=('convex', 'convex'))
    plinth(fr, _door_gap(door))
    for p, q in (((-0.25, low - 0.1), (L / 2, apex + 0.15)), ((L + 0.25, low - 0.1), (L / 2, apex + 0.15))):
        beam(B, fr.P(p[0], p[1], 0.1), fr.P(q[0], q[1], 0.1), 0.55, 0.25, 'stone')
    x, y = fr.P(L / 2, 0, -0.1)[:2]
    pinnacle(B, x, y, apex, a=0.22, shaft=0.6, cap=0.8)


frE = b.frame((65.2, -54.4), (65.5, -37.8))
NR_APEX0 = EAVE + (54.4 - 37.9) / 2 * PITCH + 0.2
gable_end(frE, NR_APEX0, [TW(2.2, 1.4, 4.2, lights=3, transom=3.3, u=c) for c in (6.0, 10.4, 14.6)] +
          [TW(2.0, v[0], v[1], lights=2, u=c) for c in (2.0, 6.0, 10.4, 14.6) for v in (F2, F3)],
          door=Win(2.2, 0.02, 3.6, kind='pointed', u=2.0, d=0.5, fill='door'))
for u in (4.0, 8.2, 12.5):
    buttress(frE, u, TOP, pin=False)
frP1 = b.frame((47.7, -54.5), (65.2, -54.4))     # patio north wall (faces south)
range_facade(frP1, [2.2, 6.0, 9.8, 13.6], dormer_at=[6.0, 13.6],
             door=Win(2.4, 0.02, 3.8, kind='pointed', u=9.8, d=0.5, fill='door'))

# ----------------------------------------------------------------------------------------------
# TOWER: 9 m wide (turret to turret) centred on the OSM porch bump (x 32.8..37.4), north face
# y -37.4, assumed 11 m deep. The photos give tower width ~2x a north bay window (4.1 m) and a
# parapet ~2.6x the width; OSM's 12.2 m front (x 29.1..41.3) includes a strip either side, built
# below at range height (east) and wing height (west).
# ----------------------------------------------------------------------------------------------
TX0, TX1, TY1, TY0 = 30.6, 39.6, -37.4, -48.4
TCX = (TX0 + TX1) / 2
frT = b.frame((TX1, TY1), (TX0, TY1))
LT = frT.L
mid = LT / 2
PS, PW = 2.3, 2.0      # porch arch spacing and width: the three arches fill the face between the turrets
porch_w = [Win(PW, 0.0, 4.3, kind='pointed', u=mid + s * PS, d=2.0, fill='dark', rmat='stone', mullions=False) for s in (-1, 0, 1)]
porch = [dict(k='pointed', u0=mid + s * PS - PW / 2, u1=mid + s * PS + PW / 2, v0=0.0, v1=4.3) for s in (-1, 0, 1)]
side = lambda w, v0, v1, n=1: [TW(w, v0, v1, lights=n, u=1.55), TW(w, v0, v1, lights=n, u=LT - 1.55)]
facade(b, frT, [
    Wall(0, 5.4, 'stone', extra=porch_w),
    GWall(5.4, TWR, 'brick', extra=side(0.75, 6.4, 7.8) + side(0.75, 8.8, 10.6) + side(0.75, 12.0, 13.8) + side(0.75, 17.2, 19.4)
          + [TW(1.9, 17.0, 19.6, lights=2, u=mid)]),
], ends=('convex', 'convex'))
# porch arcade: moulded archivolts, doors at the back of the porch
for o in porch:
    shape(B, frT, pointed_pts(o['u0'] - 0.25, o['u1'] + 0.25, 0.0, o['v1'] + 0.25), [pointed_pts(o['u0'], o['u1'], 0.0, o['v1'])],
          w0=0.16, w1=0.0, mat='stone', outer_sides=True)
    geom.fan(B, frT, rect_pts(o['u0'] + 0.2, o['u1'] - 0.2, 0.0, 2.8), -1.98, 'door')
fbox(B, frT, 0.3, LT - 0.3, 5.25, 5.55, 0.25, 0.0, 'stone')                 # string course over the porch
# the oriel: canted stone bay over the porch, 6.0 .. 16.0
OR_V0, OR_V1 = 6.0, 16.0
o0, o1, od = mid - 2.0, mid + 2.0, 0.9
pts = [frT.P(o0, 0, 0)[:2], frT.P(o0 + od, 0, od)[:2], frT.P(o1 - od, 0, od)[:2], frT.P(o1, 0, 0)[:2]]
for k in range(3):
    f = Frame(pts[k], pts[k + 1])
    nl = 3 if k == 1 else 1
    lw = (f.L - 0.4) / nl
    ops = []
    for va, vb in ((6.8, 9.4), (10.6, 13.2), (14.0, 15.4)):
        for i in range(nl):
            uc = 0.2 + lw * (i + 0.5)
            ops.append(dict(k='rect', u0=uc - lw / 2 + 0.06, u1=uc + lw / 2 - 0.06, v0=va, v1=vb, d=0.12, fill='glass', no_mullions=True))
    geom.wall(B, f, rect_pts(0, f.L, OR_V0, OR_V1), ops, 'stone')
    for va in (6.8, 10.6, 14.0):
        fbox(B, f, -0.02, f.L + 0.02, va - 0.3, va, 0.08, 0.0, 'stone')
    fbox(B, f, -0.04, f.L + 0.04, OR_V1, OR_V1 + 0.3, 0.12, 0.0, 'stone')
# corbelled base of the oriel: stepped stone slabs
for i, (z, s) in enumerate(((OR_V0 - 0.0, 1.0), (OR_V0 - 0.35, 0.72), (OR_V0 - 0.7, 0.45))):
    q = [frT.P(o0 + (1 - s) * 0.5, 0, 0)[:2], frT.P(o0 + od * s + (1 - s) * 0.5, 0, od * s)[:2],
         frT.P(o1 - od * s - (1 - s) * 0.5, 0, od * s)[:2], frT.P(o1 - (1 - s) * 0.5, 0, 0)[:2]]
    prism(B, q, z - 0.35, z, 'stone', bottom=True)
prism(B, pts, OR_V1, OR_V1 + 0.3, 'stone', top=True)
# tower: other three faces (east face is visible above the range roof; west face above the west wing)
for p0, p1, z0 in (((TX0, TY1), (TX0, TY0), WTOP - 0.3), ((TX0, TY0), (TX1, TY0), 14.3), ((TX1, TY0), (TX1, TY1), TOP - 0.4)):
    f = b.frame(p0, p1)
    L = f.L
    facade(b, f, [GWall(z0, TWR, 'brick', extra=[TW(1.9, 17.0, 19.6, lights=2, u=L / 2), TW(1.3, 14.8, 16.0, lights=1, u=L / 2)]
                        + ([TW(1.3, 9.6, 11.6, lights=1, u=L / 2), TW(1.3, 12.4, 13.8, lights=1, u=L / 2)] if z0 < 9 else []))],
           ends=('convex', 'convex'))
# strips of the OSM front either side of the tower: range height east, wing height west
for p0, p1, top in (((41.3, -37.4), (TX1, -37.4), TOP), ((TX0, -37.5), (29.1, -37.5), WTOP),
                    ((41.3, -38.9), (41.3, -37.4), TOP)):
    f = b.frame(p0, p1)
    facade(b, f, [Wall(0, BASE, 'stone'), Wall(BASE, top, 'brick')], ends=('convex', 'convex'))
    fbox(B, f, -0.05, f.L + 0.05, top, top + 0.2, 0.12, -0.45, 'stone')
b.flat_roof([(TX1, -48.4), (41.4, -48.4), (41.4, -37.4), (TX1, -37.4)], TOP - 0.25)
b.flat_roof([(29.1, -48.4), (TX0, -48.4), (TX0, -37.5), (29.1, -37.5)], WTOP - 0.3)
# west gable end of the north range (seen over the strip east of the tower)
frG = b.frame((41.4, -38.9), (41.4, -54.4))
GL = frG.L
shape(B, frG, [(0, EAVE - 0.4), (GL, EAVE - 0.4), (GL, EAVE), (GL / 2, EAVE + GL / 2 * PITCH + 0.05), (0, EAVE)], w0=0.0, w1=-0.3,
      mat='brick', outer_sides=True)
# lounge block wall above the lowered west wing (x 29.1, faces west), crenellated like the patio side
frLW = b.frame((29.1, -48.4), (29.1, -74.3))
facade(b, frLW, centers=[2.4 + 4.2 * i for i in range(6)], registers=[
    Wall(0, WTOP, 'brick'),
    GWall(WTOP, 15.0, 'brick', per_bay=[TW(1.6, 10.2, 12.8, kind='pointed', lights=2)])], ends=('concave', 'convex'))
crenellate(frLW, 15.0, merlon=0.7, gap=0.5, h=0.6, back=0.3)
geom.wall(B, Frame((TX0, -48.4), (29.1, -48.4)), rect_pts(0, TX0 - 29.1, WTOP - 0.4, 15.0), [], 'brick')
# corner turrets: octagonal stone shafts, a corbel ring, open spirelets
TUR = [(TX0, TY1), (TX1, TY1), (TX0, TY0), (TX1, TY0)]
for k, (x, y) in enumerate(TUR):
    a = 0.8
    front = y == TY1
    zt = TWR + (2.6 if front else 1.8)
    prism(B, ngon(x, y, a), 0.0, zt, 'stone', top=False)
    for z in (5.4, 11.0, 16.4):
        geom.oct_slab(B, x, y, a - 0.05, a + 0.12, z - 0.18, z, 'stone')
    geom.oct_slab(B, x, y, 0, a + 0.22, zt, zt + 0.3, 'stone')
    # little gabled lights / blind arches around the top stage (dark slits)
    for j in range(8):
        f = Frame(ngon(x, y, a)[j], ngon(x, y, a)[(j + 1) % 8])
        shape(B, f, pointed_pts(f.L / 2 - 0.13, f.L / 2 + 0.13, zt - 2.0, zt - 0.6), w0=0.01, mat='dark')
    tip = zt + 0.3 + (4.2 if front else 3.0)
    pyramid(B, ngon(x, y, a - 0.05), zt + 0.3, tip, 'stone')
    for j, v in enumerate(ngon(x, y, a - 0.08)):     # crockets: small knobs up the spire ribs
        for t in (0.3, 0.6):
            px = v[0] + (x - v[0]) * t; py = v[1] + (y - v[1]) * t; pz = zt + 0.3 + (tip - zt - 0.3) * t
            box(B, px - 0.07, px + 0.07, py - 0.07, py + 0.07, pz - 0.07, pz + 0.07, 'stone')
    pyramid(B, ngon(x, y, 0.08), tip - 0.05, tip + 0.6, 'metal')
# crenellated parapet between the turrets, mid-face pinnacles, flat roof
for p0, p1 in (((TX1, TY1), (TX0, TY1)), ((TX0, TY1), (TX0, TY0)), ((TX0, TY0), (TX1, TY0)), ((TX1, TY0), (TX1, TY1))):
    f = Frame(p0, p1)
    crenellate(f, TWR, u0=0.9, u1=f.L - 0.9)
    geom.corbel_strip(B, f, (1.0, TWR - 0.2), (f.L - 1.0, TWR - 0.2), drop=0.55, bay=0.6, w=0.12)
    fbox(B, f, 0.8, f.L - 0.8, TWR - 1.3, TWR - 1.1, 0.1, 0.0, 'stone')
    x, y = f.P(f.L / 2, 0, 0.1)[:2]
    pinnacle(B, x, y, TWR, a=0.22, shaft=1.6, cap=1.2)
b.flat_roof([(TX0, TY0), (TX1, TY0), (TX1, TY1), (TX0, TY1)], TWR - 0.5)

# ----------------------------------------------------------------------------------------------
# WEST WING x ~17..29, flat-topped behind a stone-coped parapet (lower block west of the tower)
# ----------------------------------------------------------------------------------------------
WF2 = (5.0, 7.2)     # the wing's upper-floor windows


def wing_facade(fr, bays, door=None, top=WTOP, butt=True):
    facade(b, fr, centers=bays, registers=[
        Wall(0, BASE, 'stone'),
        GWall(BASE, top, 'brick', per_bay=[TW(2.0, 1.4, 4.2, lights=3, transom=3.3), TW(1.8, WF2[0], WF2[1], lights=2)],
              extra=[door] if door else []),
    ])
    fbox(B, fr, 0, fr.L, BASE - 0.05, BASE + 0.12, 0.12, 0.0, 'stone')
    fbox(B, fr, -0.1, fr.L + 0.1, top, top + 0.22, 0.12, -0.45, 'stone')
    if butt:
        for u in [(a + c) / 2 for a, c in zip(bays, bays[1:])]:
            buttress(fr, u, top, w=0.7, p0=0.5, p1=0.35, pin=False)


frW_N = b.frame((29.1, -33.6), (19.5, -33.7))
wing_facade(frW_N, [2.4, 4.8, 7.2])
# north gable-front on the wing: stepped stone-coped gable rising over the parapet
shape(B, frW_N, [(1.2, WTOP), (8.4, WTOP), (8.4, WTOP + 0.8), (4.8, WTOP + 2.6), (1.2, WTOP + 0.8)], w0=0.0, w1=-0.45, mat='brick', outer_sides=True)
for p, q in (((1.1, WTOP + 0.75), (4.8, WTOP + 2.7)), ((8.5, WTOP + 0.75), (4.8, WTOP + 2.7))):
    beam(B, frW_N.P(p[0], p[1], 0.05), frW_N.P(q[0], q[1], 0.05), 0.5, 0.2, 'stone')
xg, yg = frW_N.P(4.8, 0, -0.2)[:2]
pinnacle(B, xg, yg, WTOP + 2.6, a=0.2, shaft=0.5, cap=0.7)
frW_E = b.frame((29.1, -37.5), (29.1, -33.6))
facade(b, frW_E, [Wall(0, BASE, 'stone'), GWall(BASE, WTOP, 'brick', extra=[TW(1.6, WF2[0], WF2[1], lights=2, u=2.0)])])
fbox(B, frW_E, -0.1, frW_E.L + 0.1, WTOP, WTOP + 0.22, 0.12, -0.45, 'stone')
frW_W = b.frame((19.1, -33.7), (19.2, -65.9))    # u = 0 at the north end
wing_facade(frW_W, [2.0, 5.9, 10.0, 14.0, 18.0, 22.0, 26.0, 30.2])
for y0, y1 in ((-53.9, -49.6), (-62.2, -58.1), (-45.9, -41.9)):
    f = b.frame((19.2, y1), (19.2, y0))
    bay_window(f, 0.0, f.L, 0.85, 7.2, z_rows=((1.2, 3.6), (4.3, 6.7)))
frW_S = b.frame((16.8, -65.9), (16.8, -86.8))
wing_facade(frW_S, [2.0, 6.2, 10.4, 14.6, 18.8])
frW_j = b.frame((19.3, -65.9), (16.8, -65.9))
facade(b, frW_j, [Wall(0, BASE, 'stone'), Wall(BASE, WTOP, 'brick')])
fbox(B, frW_j, -0.1, frW_j.L + 0.1, WTOP, WTOP + 0.22, 0.12, -0.45, 'stone')
b.flat_roof([(16.8, -86.8), (29.1, -86.8), (29.1, -33.6), (19.2, -33.6), (19.2, -65.9), (16.8, -65.9)], WTOP - 0.4)

# ----------------------------------------------------------------------------------------------
# SOUTH RANGE (faces Ackerman Union) x 17 .. 67.2, y -87.6 .. -74; gabled slate roof
# ----------------------------------------------------------------------------------------------
frS1 = b.frame((17.1, -86.8), (29.4, -86.7))
wing_facade(frS1, [2.2, 6.2, 10.2])
frS2 = b.frame((29.4, -87.4), (38.8, -87.4))
range_facade(frS2, [2.4, 7.0], dormer_at=[2.4, 7.0])
# central canted bay of the main lounge, x 38.8 .. 47.7
frSB = b.frame((38.8, -88.5), (47.7, -88.5))
range_facade(frSB, [4.45], dormer_at=[4.45], buttresses=[])
bay_window(frSB, 1.8, 7.1, 2.1, 8.6)
frS3 = b.frame((47.7, -87.6), (67.2, -87.6))
cS3 = [1.9, 5.7, 9.6, 13.2, 17.4]
# the two shallow canted OSM bumps on this face (x 51.4..55.4, 59.2..62.6) as bay windows
range_facade(frS3, cS3, dormer_at=[1.9, 9.6, 17.4], bay_windows=(5.7, 13.2), buttresses=[16.0])
bay_window(frS3, 3.7, 7.7, 0.8, 8.6)
bay_window(frS3, 11.5, 14.9, 0.75, 8.6)
# east end of the south range (gable end towards Westwood Plaza)
frSE = b.frame((67.2, -87.6), (67.2, -74.3))
SE_L = frSE.L
facade(b, frSE, [Wall(0, BASE, 'stone'),
                 GWall(BASE, TOP, 'brick', extra=[TW(2.0, 1.4, 4.2, lights=3, transom=3.3, u=10.5),
                                                  TW(2.0, F2[0], F2[1], lights=2, u=10.5), TW(2.0, F3[0], F3[1], lights=2, u=10.5)]),
                 Gable(TOP, TOP, TOP + SE_L / 2 * PITCH, chevron=False)],
       ends=('convex', 'convex'))
fbox(B, frSE, 0, SE_L, BASE - 0.05, BASE + 0.12, 0.12, 0.0, 'stone')
for p, q in (((-0.25, TOP - 0.1), (SE_L / 2, TOP + SE_L / 2 * PITCH + 0.15)), ((SE_L + 0.25, TOP - 0.1), (SE_L / 2, TOP + SE_L / 2 * PITCH + 0.15))):
    beam(B, frSE.P(p[0], p[1], 0.1), frSE.P(q[0], q[1], 0.1), 0.55, 0.25, 'stone')
bay_window(frSE, 2.6, 7.6, 1.05, 8.6)            # OSM bump x 67.2..68.3, y -85..-80
xa, ya = frSE.P(SE_L / 2, 0, -0.1)[:2]
pinnacle(B, xa, ya, TOP + SE_L / 2 * PITCH, a=0.22, shaft=0.6, cap=0.8)
frSW = b.frame((29.1, -74.3), (29.1, -87.4))
facade(b, frSW, [Gable(WTOP, EAVE, EAVE + frSW.L / 2 * PITCH + 0.2, chevron=False)], ends=('free', 'free'))
for p, q in (((-0.25, EAVE - 0.1), (frSW.L / 2, EAVE + frSW.L / 2 * PITCH + 0.35)), ((frSW.L + 0.25, EAVE - 0.1), (frSW.L / 2, EAVE + frSW.L / 2 * PITCH + 0.35))):
    beam(B, frSW.P(p[0], p[1], 0.1), frSW.P(q[0], q[1], 0.1), 0.55, 0.25, 'stone')
# patio-side faces of the south range and the lounge block
frP2 = b.frame((66.2, -74.3), (52.1, -74.3))
range_facade(frP2, [1.7, 7.2, 12.2], dormer_at=[1.7, 12.2], bay_windows=(7.2,), buttresses=[],
             door=Win(2.2, 0.02, 3.8, kind='pointed', u=1.7, d=0.5, fill='door'))
bay_window(frP2, 3.4, 11.0, 0.95, 8.6)            # OSM bump x 55.2..62.8 on the patio side
frP3 = b.frame((52.1, -74.3), (52.1, -70.0))
facade(b, frP3, [Wall(0, BASE, 'stone'), GWall(BASE, 15.0, 'brick', extra=[TW(1.8, F2[0], F2[1], lights=2, u=2.15)])])
frP4 = b.frame((52.1, -70.0), (47.8, -70.0))
facade(b, frP4, [Wall(0, BASE, 'stone'), GWall(BASE, 15.0, 'brick', extra=[TW(1.8, F2[0], F2[1], lights=2, u=2.15)])])
frP5 = b.frame((47.8, -70.0), (47.7, -54.5))      # patio west wall: the lounge's tall traceried windows
facade(b, frP5, centers=[2.6, 7.75, 12.9], registers=[
    Wall(0, BASE, 'stone'),
    GWall(BASE, 15.0, 'brick', per_bay=[TW(2.6, 1.4, 9.6, kind='pointed', lights=3, transom=5.0)]),
])
fbox(B, frP5, 0, frP5.L, BASE - 0.05, BASE + 0.12, 0.12, 0.0, 'stone')
for u in (5.2, 10.3):
    buttress(frP5, u, 15.0, pin=True)
for f in (frP3, frP4, frP5):
    crenellate(f, 15.0, merlon=0.7, gap=0.5, h=0.6, back=0.3)

# ----------------------------------------------------------------------------------------------
# roofs
# ----------------------------------------------------------------------------------------------
# north range + NE block: ridge east-west, hipped towards the tower, gable end over the east front
b.gable_roof(46.9, 65.5, -54.4, -37.9, 'x', EAVE, PITCH, over_eave=0.0, verge0=0.0, verge1=0.0)
b.gable_roof(41.4, 46.9, -54.4, -38.9, 'x', EAVE, PITCH, over_eave=0.0, verge0=0.0, verge1=0.0)
NR_APEX = EAVE + (54.4 - 37.9) / 2 * PITCH
# south range: ridge east-west
b.gable_roof(29.1, 67.2, -87.66, -74.3, 'x', EAVE, PITCH, over_eave=0.0)   # 6 cm past the wall: covers the OSM edge samples
# central lounge block between tower, patio and south range: flat roof behind crenellations
b.flat_roof([(29.1, -74.3), (52.1, -74.3), (52.1, -70.0), (47.7, -70.0), (47.7, -54.4), (41.4, -54.4), (41.4, -48.4),
             (29.1, -48.4)], 14.6)
# rooftop plant screen (beige louvred box seen behind the north range)
PX0, PX1, PY0, PY1 = 40.2, 49.0, -57.5, -47.2    # just behind the range ridge so it shows over the copings
box(B, PX0, PX1, PY0, PY1, 14.6, 20.2, 'louvre')
# the plain stuccoed penthouse between the screen and the tower (white box in the lawn photos)
box(B, 33.0, 40.2, -53.5, -48.4, 14.6, 18.2, 'stucco')
box(B, 32.9, 40.3, -53.6, -48.3, 18.2, 18.35, 'stone')
for i in range(39):                                   # louvre slats on the long faces
    z = 15.0 + i * 0.13
    for yy, sg in ((PY0, -1), (PY1, 1)):
        beam(B, (PX0 - 0.03, yy + sg * 0.04, z), (PX1 + 0.03, yy + sg * 0.04, z), 0.03, 0.05, 'louvre')

# rear stair turret with spire (seen behind the range from the lawn)
STX, STY = 33.0, -57.5
prism(B, ngon(STX, STY, 1.2), 14.0, 21.5, 'stone', top=False)   # buff stone in kh_polk
for j in range(8):
    f = Frame(ngon(STX, STY, 1.2)[j], ngon(STX, STY, 1.2)[(j + 1) % 8])
    shape(B, f, pointed_pts(f.L / 2 - 0.17, f.L / 2 + 0.17, 18.6, 20.6), w0=0.01, mat='dark')
geom.oct_slab(B, STX, STY, 0, 1.45, 21.5, 21.85, 'stone')
pyramid(B, ngon(STX, STY, 1.1), 21.85, 27.5, 'stone')
pyramid(B, ngon(STX, STY, 0.08), 27.4, 28.0, 'metal')

# chimneys on the north range roof
for x in (44.0, 61.0):
    box(B, x - 0.6, x + 0.6, -47.0, -45.6, 15.0, 18.0, 'brick')
    box(B, x - 0.75, x + 0.75, -47.15, -45.45, 18.0, 18.25, 'stone')

# ----------------------------------------------------------------------------------------------
# SITE: lawn-front entrance steps, porch, patio paving, east entrance
# ----------------------------------------------------------------------------------------------
b.paving([(26.0, -37.2), (44.0, -37.2), (44.0, -33.9), (26.0, -33.9)])
b.stair(x=(31.5, 38.7), foot=-30.6, top=-33.9, height=0.6, steps=4, rails=(35.1,), cheeks=True, cheek_w=0.5)
b.ramp(29.6, 40.6, -37.4, -33.9, 'y', -33.9, 0.6, -37.4, 0.6)
b.paving([(29.6, -37.2), (40.6, -37.2), (40.6, -33.9), (29.6, -33.9)], z=0.6)
# patio (east courtyard between the NE block, the lounge and the south range)
b.paving([(47.8, -74.2), (69.0, -74.2), (69.0, -54.5), (47.8, -54.5)])
for x, y in ((51.0, -57.5), (51.0, -71.0), (62.0, -64.3)):
    b.lamp(x, y, (1, 0))
# low seat walls round the patio's open east side
for y0, y1 in ((-74.0, -67.0), (-61.8, -54.6)):
    box(b.G, 68.6, 69.1, y0, y1, 0.0, 0.5, 'brick')
    box(b.G, 68.5, 69.2, y0, y1, 0.5, 0.58, 'stone')
    b.solid(68.6, 69.1, y0, y1, 0.58)
b.paving([(65.2, -53.5), (81.0, -53.5), (81.0, -50.5), (65.2, -50.5)])
# clipped hedges along the lawn front of the north range (between the bay windows)
for x0, x1 in ((41.6, 46.6), (51.3, 55.7), (60.5, 65.3)):
    b.hedge(x0, x1, -36.9, -35.6, h=1.1)
b.paving([(41.0, -35.6), (67.0, -35.6), (67.0, -33.8), (41.0, -33.8)])

# east front: shallow projecting stair bay (OSM edge #48)
frEB = b.frame((66.9, -47.3), (66.9, -41.7))
facade(b, frEB, [GWall(0, TOP, 'brick', extra=[TW(1.4, v0, v1, lights=1, u=frEB.L / 2) for v0, v1 in ((1.6, 3.8), (5.4, 7.4), (8.8, 10.8))])],
       ends=('convex', 'convex'))
plinth(frEB)
for p0, p1 in (((65.5, -47.3), (66.9, -47.3)), ((66.9, -41.7), (65.5, -41.7))):
    f = Frame(p0, p1)
    geom.wall(B, f, rect_pts(0, f.L, 0, TOP), [], 'brick')
crenellate(frEB, TOP, merlon=0.6, gap=0.45, h=0.6, back=1.3)
b.flat_roof([(65.4, -47.3), (66.9, -47.3), (66.9, -41.7), (65.4, -41.7)], TOP - 0.1)
b.flat_roof([(38.8, -88.5), (47.7, -88.5), (47.7, -87.3), (38.8, -87.3)], EAVE)

# the kit's gable roofs are Mission tile; Kerckhoff's are slate
B.M[:] = ['slate' if m == 'roof' else m for m in B.M]

# Blender 4.0 compatibility: the kit's GLB export passes export_vertex_color (a Blender 4.2 glTF
# option). On older exporters, drop the options the operator does not know and map the vertex-colour
# choice to export_colors. No effect where the kit's call already works.
from ucla_arch import pipeline as _pipeline
import bpy as _bpy


def _compat_export_glb(objs, path, baked_ao=True, _kit=_pipeline.export_glb):
    props = set(_bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    if 'export_vertex_color' in props:
        return _kit(objs, path, baked_ao)
    real = _bpy.ops.export_scene.gltf

    def call(**kw):
        if 'export_vertex_color' in kw and 'export_colors' in props:
            kw['export_colors'] = kw['export_vertex_color'] != 'NONE'
        return real(**{k: v for k, v in kw.items() if k in props})

    class _Ops:
        gltf = staticmethod(call)
    try:
        _pipeline.bpy = type('bpy_shim', (), {'ops': type('o', (), {'export_scene': _Ops}), 'context': _bpy.context})
        return _kit(objs, path, baked_ao)
    finally:
        _pipeline.bpy = _bpy


_pipeline.export_glb = _compat_export_glb

print(b.summary())
