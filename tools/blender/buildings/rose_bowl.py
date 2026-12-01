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
materials.define('seat_red', texture=_noise_tex((0.24, 0.05, 0.08), 0.08, 40, 9), tile=(2.0, 0.5), rough=0.6)
materials.define('bench', texture=_bench_tex, tile=(2.0, 0.6), metal=0.3, rough=0.45)
materials.define('pad', color=(0.07, 0.20, 0.13), rough=0.7)
materials.define('sign_green', color=(0.06, 0.30, 0.17), rough=0.45)
materials.define('neon_gold', color=(0.95, 0.78, 0.35), emit=((1.0, 0.8, 0.4), 0.6), rough=0.3)
materials.define('neon_red', color=(0.80, 0.07, 0.08), emit=((1.0, 0.1, 0.1), 0.5), rough=0.35)
materials.define('leaf', color=(0.12, 0.35, 0.14), emit=((0.2, 0.6, 0.25), 0.15), rough=0.4)
materials.define('screen', color=(0.03, 0.04, 0.06), emit=((0.25, 0.35, 0.55), 0.25), rough=0.25)
materials.define('bronze', color=(0.22, 0.15, 0.08), metal=0.6, rough=0.45)
materials.define('goal', color=(0.95, 0.80, 0.10), rough=0.5)
materials.define('alu', color=(0.74, 0.75, 0.76), metal=0.7, rough=0.38)
materials.define('ezone', texture=_noise_tex((0.11, 0.25, 0.09), 0.08, 32, 14), tile=(3.0, 3.0), rough=0.9)
materials.define('asphalt', texture=_noise_tex((0.34, 0.33, 0.32), 0.10, 40, 15), tile=(4.0, 4.0), rough=0.95)
materials.define('pennant', color=(0.80, 0.12, 0.14), rough=0.8)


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
SLOT_W = [3.0, None, 1.2, None]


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


def seat_mat(th0, th1):
    u, v = cuv(0.5, (th0 + th1) / 2)
    return 'seat_red' if abs(v) < 70.0 else 'bench'     # maroon sides wrap into the corners (2018 aerials)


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
for (t0, t1, kind, bay) in SLOTS:
    smat = seat_mat(t0, t1)
    tm = (t0 + t1) / 2
    for k in range(NR):
        s0, s1 = S[k], S[k + 1]
        z = zr(k)
        zp = FIELD_Z if k == 0 else zr(k - 1)
        want_in = inward(s0, s1, tm)
        if kind == 'T' and k in cut_rows:
            continue
        if kind == 'T' and k == PR + 1 + PC:
            zp = TUN_H                 # lintel over the tunnel mouth
        if kind in ('A', 'T') and k not in (PR, 0) and not (kind == 'T' and k == PR + 1 + PC):
            sm = (s0 + s1) / 2
            zh = (zp + z) / 2
            quad(B, P3(s0, t0, zp), P3(s0, t1, zp), P3(s0, t1, zh), P3(s0, t0, zh), 'concrete', want_in, 0.85)
            quad(B, P3(s0, t0, zh), P3(s0, t1, zh), P3(sm, t1, zh), P3(sm, t0, zh), 'concrete', UP)
            quad(B, P3(sm, t0, zh), P3(sm, t1, zh), P3(sm, t1, z), P3(sm, t0, z), 'concrete', want_in, 0.85)
            quad(B, P3(sm, t0, z), P3(sm, t1, z), P3(s1, t1, z), P3(s1, t0, z), 'concrete', UP)
            continue
        quad(B, P3(s0, t0, zp), P3(s0, t1, zp), P3(s0, t1, z), P3(s0, t0, z), 'pad' if k == 0 else 'concrete', want_in, 0.85)
        quad(B, P3(s0, t0, z), P3(s0, t1, z), P3(s1, t1, z), P3(s1, t0, z), 'concrete', UP)
        if kind == 'S' and k != PR:
            sa, sb = s0 + 0.42 * (s1 - s0), s1 - 0.06 * (s1 - s0)
            zs = z + 0.44
            quad(B, P3(sa, t0, z), P3(sa, t1, z), P3(sa, t1, zs), P3(sa, t0, zs), smat, want_in, 0.75)
            quad(B, P3(sa, t0, zs), P3(sa, t1, zs), P3(sb, t1, zs + 0.06), P3(sb, t0, zs + 0.06), smat, UP)
            if smat == 'seat_red':     # chair backs
                quad(B, P3(sb, t0, zs + 0.06), P3(sb, t1, zs + 0.06), P3(sb, t1, zs + 0.42), P3(sb, t0, zs + 0.42), smat, want_in, 0.9)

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
    # rail across the back of the well, on the lintel
    tm = (t0 + t1) / 2
    beam(B, P3(sp1, t0, zr(PR + 1 + PC) + 0.95), P3(sp1, t1, zr(PR + 1 + PC) + 0.95), 0.06, 0.06, 'metal')
    # tunnel: floor, walls, ceiling from the portal to the inner wall
    si = S[IW]
    quad(B, P3(sp0, t0, 0.02), P3(sp0, t1, 0.02), P3(si, t1, 0.02), P3(si, t0, 0.02), 'concrete', UP)
    quad(B, P3(sp1, t0, TUN_H), P3(sp1, t1, TUN_H), P3(si, t1, TUN_H), P3(si, t0, TUN_H), 'board', DN, 0.5)
    for th, oth in ((t0, t1), (t1, t0)):
        a_, c_ = cpt(sp1, th), cpt(sp1, oth)
        quad(B, P3(sp1, th, 0), P3(si, th, 0), P3(si, th, TUN_H), P3(sp1, th, TUN_H), 'board', (c_[0] - a_[0], c_[1] - a_[1], 0), 0.6)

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
        quad(B, P3(S[ka], t0, za), P3(S[ka], t1, za), P3(S[kb], t1, za), P3(S[kb], t0, za), 'concrete', DN, 0.55)
        if kb < NR:
            zb_ = zr(kb) - SLAB
            quad(B, P3(S[kb], t0, za), P3(S[kb], t1, za), P3(S[kb], t1, zb_), P3(S[kb], t0, zb_), 'concrete', out, 0.6)
# column ring and raking beams at every other slot boundary (~9 m)
# HABS rb_11/rb_12: plain round columns ~10.8 m tall (about 9 diameters) carry a ring girder; above it an
# open ~2.5 m zone of radial brackets rises outward to the fascia, under the stepped soffit of the stands.
NCOL = 92
COLS = []
ZCT = 10.8                      # column top
ZG = ZCT + 0.9                  # ring girder top
for i in range(NCOL):
    th = -math.pi / 2 + 2 * math.pi * (i + 0.5) / NCOL
    if in_tunnel_th(th, S[COLROW]):
        th += 0.03
    beam(B, P3(SI, th, ZI - 0.5), P3(1.0, th, zr(NR - 1) - SLAB - 0.5), 0.55, 1.0, 'concrete')
    x, y = cpt(SC, th)
    prism(B, ngon(x, y, 0.8, 4, th), 0.0, 0.5, 'concrete')
    prism(B, ngon(x, y, 0.6, 14), 0.5, ZCT - 0.35, 'stucco', top=False)
    geom.frustum(B, ngon(x, y, 0.6, 14), ZCT - 0.35, ngon(x, y, 0.72, 14), ZCT, 'stucco')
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
    quad(B, P3(1.0, t0, FASCIA0), P3(1.0, t1, FASCIA0), P3(SO, t1, FASCIA0), P3(SO, t0, FASCIA0), 'stucco', DN, 0.5)
    quad(B, P3(S[NR - 1], t0, zr(NR - 1) - SLAB), P3(S[NR - 1], t1, zr(NR - 1) - SLAB),
         P3(1.0, t1, FASCIA0), P3(1.0, t0, FASCIA0), 'concrete', DN, 0.5)
    # cornice line on the fascia
    quad(B, P3(SO + 0.003, t0, PARA - 0.35), P3(SO + 0.003, t1, PARA - 0.35), P3(SO + 0.003, t1, PARA - 0.25),
         P3(SO + 0.003, t0, PARA - 0.25), 'concrete', out)
    if kind == 'T':                   # gate medallion (plain disc; the real ones carry gate numbers)
        tm = (t0 + t1) / 2
        p = cpt(SO, tm); q = cpt(SO, tm + 0.003)
        fr = Frame(p, q) if Vector((q[0] - p[0], q[1] - p[1], 0)).cross(Vector((0, 0, 1))).dot(Vector(out)) < 0 else Frame(q, p)
        geom.shape(B, fr, geom.circle_pts(0, FASCIA0 + 1.15, 0.75, 16), w0=0.12, w1=0.0, mat='neon_red', outer_sides=True)
        geom.shape(B, fr, geom.circle_pts(0, FASCIA0 + 1.15, 0.62, 16), w0=0.14, w1=0.12, mat='sign_green', outer_sides=False)
    if kind == 'A' and bay % 2 == 0:  # flagpoles along the parapet
        x, y = cpt(1.0 + 0.2 / 62, (t0 + t1) / 2)
        prism(B, ngon(x, y, 0.05, 6), PARA, PARA + 6.5, 'alu', top=True)
        d = Vector(inward(1.0, 0.5, (t0 + t1) / 2)).normalized()
        sideways = Vector((-d.y, d.x, 0))
        quad(B, (x, y, PARA + 6.4), (x + sideways.x * 1.4, y + sideways.y * 1.4, PARA + 6.0),
             (x + sideways.x * 1.4, y + sideways.y * 1.4, PARA + 5.6), (x, y, PARA + 5.3), 'pennant', d)
        quad(B, (x, y, PARA + 6.4), (x + sideways.x * 1.4, y + sideways.y * 1.4, PARA + 6.0),
             (x + sideways.x * 1.4, y + sideways.y * 1.4, PARA + 5.6), (x, y, PARA + 5.3), 'pennant', (-d.x, -d.y, 0))

# --- south end: Court of Champions wall behind the colonnade -------------------------------------------
SCW = S[64]
ZW = zr(64) - SLAB
for (t0, t1, kind, bay) in SLOTS:
    u, v = cuv(SCW, (t0 + t1) / 2)
    if v > 0 or abs(u) > 31:
        continue
    out = inward(1.0, 0.5, (t0 + t1) / 2)
    zb = 3.4 if kind == 'T' else 0.0
    quad(B, P3(SCW, t0, zb), P3(SCW, t1, zb), P3(SCW, t1, ZW), P3(SCW, t0, ZW), 'stucco', out, 0.9)
    if kind == 'T':
        for th in (t0, t1):
            a_ = cpt(SCW, th)
            c_ = cpt(SCW, t1 if th == t0 else t0)
            quad(B, P3(SCW, th, 0), P3(S[IW], th, 0), P3(S[IW], th, 3.4), P3(SCW, th, 3.4), 'stucco', (c_[0] - a_[0], c_[1] - a_[1], 0), 0.6)
        quad(B, P3(SCW, t0, 3.4), P3(SCW, t1, 3.4), P3(S[IW], t1, 3.4), P3(S[IW], t0, 3.4), 'stucco', DN, 0.5)
# bronze plaque panels on the court wall (no lettering)
for uu in (-9.0, -6.2, -3.4, 3.4, 6.2, 9.0):
    th = th_of(uu, -999, SCW) if False else None
    s_ = SCW
    tt = math.atan2(-1.0, uu / 40.0)
    # find th on contour with local u == uu (south side)
    lo, hi = -math.pi + 0.01, -0.01
    for _ in range(40):
        m = (lo + hi) / 2
        if cuv(s_, m)[0] < uu:
            hi = m
        else:
            lo = m
    th = (lo + hi) / 2
    p, q = cpt(s_, th - 0.012), cpt(s_, th + 0.012)
    fr = Frame(q, p)
    out = inward(1.0, 0.5, th)
    if Vector(out).dot(fr.n) < 0:
        fr = Frame(p, q)
    geom.fbox(B, fr, fr.L / 2 - 0.95, fr.L / 2 + 0.95, 2.2, 8.2, 0.08, 0.0, 'bronze')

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


def text_on(acc, fr, txt, uc, v0, size, w, depth, mat, offset=0.0, font=None, shear=0.0, sx=1.0):
    """Raised letters centred at u=uc, baseline v0, front at w (+n side), extruded `depth` back;
    sx stretches them horizontally (the sign's script is wide and flowing)."""
    import bpy
    cu = bpy.data.curves.new('lbl', 'FONT')
    cu.body = txt; cu.size = size; cu.extrude = depth / 2; cu.align_x = 'CENTER'; cu.offset = offset
    cu.shear = shear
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
        acc.face(pts, mat)
        n += 1
    ob.evaluated_get(dg).to_mesh_clear()
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu)
    return n


FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSerif-BoldItalic.ttf'
for word, uc in (('Rose', 6.4), ('Bowl', 20.2)):     # cap height ~3.9 m (half the panel), baseline 0.9 m up
    text_on(B, fr_sign, word, uc, FASCIA0 + 0.9, 5.4, 0.18, 0.16, 'neon_gold', offset=0.09, font=FONT, shear=0.2)
    text_on(B, fr_sign, word, uc, FASCIA0 + 0.9, 5.4, 0.40, 0.24, 'sign_green', font=FONT, shear=0.2)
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
PV0, PV1 = -62.0, 52.0          # local v extent
PU_BACK = -116.0
LEVELS = [(15.0, -99.0), (19.2, -100.2), (23.4, -101.2), (27.6, -102.2)]   # (floor z, glass front u)
ROOF = 31.8


def lprism(acc, u0, u1, v0, v1, z0, z1, mat, top=True, bottom=False):
    prism(acc, [W(u0, v0), W(u1, v0), W(u1, v1), W(u0, v1)], z0, z1, mat, top=top, bottom=bottom)


lprism(B, PU_BACK, -110.5, PV0, PV1, 0.0, LEVELS[0][0], 'stucco')       # service block behind the rim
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
for (v0, v1) in ((PV0 - 7.0, PV0), (PV1, PV1 + 7.0)):                                       # stair / lift cores
    lprism(B, PU_BACK - 1.0, -103.0, v0, v1, 0.0, ROOF + 4.2, 'stucco')
    lprism(B, -103.1, -102.9, v0 + 1.5, v1 - 1.5, 14.0, ROOF + 2.0, 'glass', top=False)
# back (west) facade: ribbon windows on every level, service block with louvres and doors
for zf, _ in LEVELS:
    lprism(B, PU_BACK - 0.05, PU_BACK + 0.2, PV0 + 1.0, PV1 - 1.0, zf + 0.8, zf + 3.0, 'glass', top=False)
for zz in (3.2, 7.4, 11.6):
    for (v0, v1) in ((PV0 + 2.0, -13.0), (12.0, PV1 - 2.0)):
        lprism(B, PU_BACK - 0.05, PU_BACK + 0.2, v0, v1, zz, zz + 1.4, 'dark', top=False)
for (v0, v1) in ((PV0 - 7.0, PV0), (PV1, PV1 + 7.0)):
    for zz in range(4, 34, 4):
        lprism(B, PU_BACK - 1.05, PU_BACK - 0.8, v0 + 2.6, v1 - 2.6, zz, zz + 2.4, 'glass', top=False)
for (v0, v1, z0, z1) in ((-11.8, 10.8, 0.0, 22.0),):                                         # entry tower (OSM bump)
    lprism(B, -133.6, PU_BACK, v0, v1, z0, z1, 'stucco')
    for zz in (4.0, 8.4, 12.8, 17.2):
        lprism(B, -133.8, -133.5, v0 + 2.0, v1 - 2.0, zz, zz + 2.6, 'glass', top=False)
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
for i in range(112):
    p, q = fence_pts[i], fence_pts[(i + 1) % 112]
    mid = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
    u, v = Lc(*mid)
    if (abs(u) < 18 and abs(v) > 100) or (abs(v) < 8 and abs(u) > 80):
        continue                          # gates: south (Gate A), north, east, west
    for zz in (0.1, 1.2, 2.3):
        beam(G, (*p, zz), (*q, zz), 0.05, 0.05, 'metal')
    beam(G, (*p, 0.0), (*p, 2.4), 0.08, 0.08, 'metal')
    b.solid(min(p[0], q[0]) - 0.1, max(p[0], q[0]) + 0.1, min(p[1], q[1]) - 0.1, max(p[1], q[1]) + 0.1, 2.4) if abs(p[0] - q[0]) < 3 or abs(p[1] - q[1]) < 3 else None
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
# The game refuses climbs over 0.55 m, so the height field itself walls the tunnel corridors off from the
# stands and the field off from the front row except up the aisles. Corridors run at grade from the
# outer column line through the tunnels onto the cross-aisle.
T_SLOTS = [(t0, t1) for (t0, t1, kind, bay) in SLOTS if kind == 'T']
A_SLOTS = [(t0, t1) for (t0, t1, kind, bay) in SLOTS if kind in ('A', 'T')]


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


def height_field(xs, ys):
    """Walking height on a grid (NaN = not on the stadium: outside the rim, use the terrain)."""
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
    aisle = _in_slots(th, A_SLOTS, 0.001)
    # aisle steps come down onto the field
    front = (s >= 0) & (s < S[1])
    h = np.where(front & aisle, FIELD_Z + (Z0 - FIELD_Z) * (s / S[1]), h)
    h = np.where(s < 0, FIELD_Z, h)
    tun = _in_slots(th, T_SLOTS, 0.0015) & (s >= S[PR]) & (s < 1.0 + 0.6 / 62)
    h = np.where(tun, 0.0, h)
    h = np.where((s >= 1.0) & ~tun, np.nan, h)
    return h


def tile_ramps(xs, ys, h, tol=0.3):
    """Quadtree over the raster: a cell becomes one ramp when a single-axis linear ramp fits it."""
    out = []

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
        gx = np.mean(c[:, -1] - c[:, 0]) if i1 > i0 else 0.0
        gy = np.mean(c[-1, :] - c[0, :]) if j1 > j0 else 0.0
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
        d = (xs[1] - xs[0]) / 2
        out.append((xs[i0] - d, xs[i1] + d, ys[j0] - d, ys[j1] + d, axis, a0, round(float(ic), 2), a1, round(float(ic + sl), 2)))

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
HF = height_field(xs, ys)
for r in tile_ramps(xs, ys, HF, tol=0.12):
    b.ramp(*r)
print('rose_bowl: %d ramps' % len(b.ramps))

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
        if sc.world is None:
            sc.world = bpy.data.worlds.new('World')
        sc.world.light_settings.distance = distance
        bpy.ops.object.bake(type='AO', margin=6, margin_type='EXTEND', target='IMAGE_TEXTURES')
        px = np.empty(size * size * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        a = px.reshape(size, size, 4)[..., 0]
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
