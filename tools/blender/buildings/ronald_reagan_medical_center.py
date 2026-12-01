"""Ronald Reagan UCLA Medical Center (757 Westwood Plaza; opened 29 June 2008), as a ucla_arch spec.

Designed by C. C. "Didi" Pei (Pei Partnership Architects) with I. M. Pei. A ~1.05 million sq ft
hospital clad in cream, horizontally grained, honed Italian travertine panels hung on an aluminium
panel system (Wikipedia). Massing: five or six travertine slabs of ten storeys (main roofs ~43-45 m)
around a central link, each topped by a big dark-grey mechanical penthouse with sloped faces
(~49 m); lower five-storey wings (~19 m) on the north and on the south (a dark-grey stone
podium with the ambulance bays below a glass curtain-wall block); a curved south-west tower end; an
open entry court on the east between the south (Emergency) tower and the north wing, mouthed by
diagonal steel struts and lined with a glass curtain wall with stacked terraces; slim full-height
glass slots at the re-entrant corners; stacked fire-stair balcony columns on tower ends; the
facade is a grid of travertine panels with darker grey joint bands, paired deep-set square windows,
two storeys of large gridded windows above a glazed ground floor, cantilevered dark entry canopies
(main entrance, Mattel Children's Hospital, Saperstein Emergency Center).

Footprint OSM relation/2389785 (15 vertices). Heights from the other contributor's lidar summary
data/procgen/massing/ronald_reagan_ucla_medical_center.json (main roofs 43.4 / 44.9, penthouses
49.3, central core 52.6, low wings 19.3, open court ~0). Window rhythm, floor heights and
materials from five Commons photos (data/arch/ronald_reagan_medical_center/refs/notes.json).
Known: cladding, colours, penthouses, struts, slots, canopies, curved SW end, podium + glass block
on the south, approximate storey count (ground 5.5 m + 9 x 4.2 m). Estimated: exact window counts
per face, which faces carry gridded windows, the north and west elevations (no photo), canopy
sizes, the glass block's height (lidar says 24-43 m, sloping south), helipad details.
"""

import math

import numpy as np

from ucla_arch import *
from ucla_arch import geom, materials, textures
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism, frustum
from mathutils import Vector

import modernkit as mk

b = Building('ronald_reagan_medical_center', osm='relation/2389785')
mk.setup()
import sitekit
sitekit.export_compat()
B, G = b.B, b.G


# ============================================================================================ materials
def _trav_tex(base, var, seed, stripe_col):
    """Travertine panel grid, one storey per tile (1.4 x 4.2 m): six 0.7 m courses with fine light
    joints, horizontal grain, and two darker grey joint bands per storey (floor line and mid-floor),
    as on the building."""
    def make():
        W, H = 256, 768
        U, V = textures.uv_grid(W, H, 1.4, 4.2)
        n1 = textures.vnoise(W, H, 6, 40, 4, seed)
        n2 = textures.vnoise(W, H, 2, 6, 2, seed + 3)
        grain = textures.vnoise(W, H, 3, 160, 3, seed + 7)
        col = np.array(base)[None, None, :] * (1 - var + 2 * var * n1)[..., None] * (0.94 + 0.1 * n2)[..., None]
        col = col * (1 - 0.10 * np.clip(grain - 0.5, 0, 1) * 2)[..., None]
        # panel joints: vertical every 1.4 m (tile edge), courses every 0.7 m
        jv = (U < 0.012)
        jh = (np.mod(V, 0.7) < 0.012)
        col = np.where((jv | jh)[..., None], col * 0.62, col)
        # dark grey bands (floor line at tile v = 1.3 -> world z = 5.5 + 4.2k; mid band 2.1 m higher)
        band = (np.abs(V - 1.30) < 0.07) | (np.abs(V - 3.40) < 0.07)
        col = np.where(band[..., None], np.array(stripe_col)[None, None, :], col)
        hgt = np.where(jv | jh | band, 0.0, 1.0) * 0.8 + 0.2 * n1
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(hgt, 2.0)}
    return make


def _grid_glass_tex():
    """Large gridded window: dark glass in a tight aluminium grid (0.75 x 0.62 m panes)."""
    def make():
        W, H = 128, 128
        U, V = textures.uv_grid(W, H, 0.75, 0.62)
        n = textures.vnoise(W, H, 2, 2, 2, 5)
        col = np.array((0.13, 0.16, 0.18))[None, None, :] * (0.8 + 0.5 * n)[..., None] + 0 * U[..., None]
        fr = (U < 0.05) | (V < 0.05)
        col = np.where(fr[..., None], np.array((0.42, 0.43, 0.44))[None, None, :], col)
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(np.where(fr, 1.0, 0.0), 3.0)}
    return make


materials.define('rr_trav', texture=_trav_tex((0.87, 0.83, 0.75), 0.05, 31, (0.42, 0.41, 0.40)), tile=(1.4, 4.2),
                 rough=0.65, nstrength=0.7)
materials.define('rr_char', texture=_trav_tex((0.28, 0.28, 0.28), 0.06, 37, (0.20, 0.20, 0.21)), tile=(1.4, 4.2),
                 rough=0.6, nstrength=0.7)
materials.define('rr_gridglass', texture=_grid_glass_tex(), tile=(0.75, 0.62), rough=0.1, metal=0.3)
materials.define('rr_win', texture=mk._glass_tex((0.36, 0.46, 0.47), (0.14, 0.20, 0.21), seed=17), tile=(2.2, 4.2), rough=0.06, metal=0.35)
materials.define('rr_frame', color=(0.30, 0.31, 0.32), rough=0.45, metal=0.4)
materials.define('rr_pent3', texture=mk._panel_tex((0.32, 0.33, 0.35), 0.03, 1.5, 0.75, joint=0.01, joint_dark=0.7, seed=41),
                 tile=(1.5, 0.75), rough=0.45, metal=0.35, nstrength=0.5)

# ============================================================================================ footprint
FP = mk.osm_poly(b)


def _lerp_edge(p0, p1, axis, val):
    """Point on segment p0-p1 where coordinate `axis` (0=x, 1=y) equals val (extrapolated)."""
    t = (val - p0[axis]) / (p1[axis] - p0[axis])
    return (p0[0] + t * (p1[0] - p0[0]), p0[1] + t * (p1[1] - p0[1]))


SE_, NE0 = (-166.9, -551.6), (-167.5, -493.6)       # edge 0 (east face of the south wing)
E1b = (-132.2, -493.0)
NE_, NW_ = (-132.4, -452.2), (-263.8, -452.8)       # edge 3 (north)
W4b, W5b = (-263.0, -486.9), (-263.3, -510.4)       # edges 4/5 (west of north wing + link)
SWa = (-277.3, -552.6)                               # edge 14 (south) west end
CURVE = [(-300.0, -511.0), (-299.7, -529.7), (-298.3, -535.6), (-296.4, -539.5), (-291.7, -544.9),
         (-286.5, -549.1), (-282.6, -551.0)]


def S(x):  # y of the south wall
    return _lerp_edge(SWa, SE_, 0, x)[1]


def N(x):  # y of the north wall
    return _lerp_edge(NW_, NE_, 0, x)[1]


def E0(y):  # x of the east wall of the south wing
    return _lerp_edge(SE_, NE0, 1, y)[0]


def Wn(y):  # x of the west wall of the north wing / link
    return _lerp_edge(NW_, W4b, 1, y)[0] if y > W4b[1] else _lerp_edge(W4b, W5b, 1, y)[0]


YL = -510.4        # south wing / link line
YN = -493.6        # link / north wing line
R = lambda x0, x1, y0, y1: [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]

# Cells: (name, polygon, top or None for open court, kind)
T1, T2, LOW = 43.4, 44.9, 19.3
CELLS = [
    ('sw_tower', [(-286.5, -545.0), (-253.0, -545.0), (-253.0, YL), W5b] + CURVE[:5], T1, 'tower'),
    ('podium_sw', [(-291.7, -544.9), (-286.5, -549.1), (-282.6, -551.0), SWa, (-253.0, S(-253.0)), (-253.0, -545.0), (-286.5, -545.0)], LOW, 'podium'),
    ('s_mid', R(-253.0, -198.0, -527.0, YL), T1, 'tower'),
    ('podium_w', [(-253.0, S(-253.0)), (-247.0, S(-247.0)), (-247.0, -527.0), (-253.0, -527.0)], LOW, 'podium'),
    ('podium_c', [(-247.0, S(-247.0)), (-214.0, S(-214.0)), (-214.0, -548.0), (-247.0, -548.0)], LOW, 'podium'),
    ('podium_e', [(-214.0, S(-214.0)), (-198.0, S(-198.0)), (-198.0, -527.0), (-214.0, -527.0)], LOW, 'podium'),
    ('glass_blk', R(-247.0, -214.0, -548.0, -527.0), 42.0, 'glass'),
    ('se_tower', [(-198.0, S(-198.0)), SE_, (E0(YL), YL), (-198.0, YL)], T1, 'tower'),
    ('link', [W5b, (-200.0, YL), (-200.0, YN), (Wn(YN), YN)], T1, 'tower'),
    ('court', [(-200.0, YL), (E0(YL), YL), NE0, (-200.0, YN)], None, 'court'),
    ('ne_tower', [NE0, E1b, NE_, (-167.5, N(-167.5))], T1, 'tower'),
    ('n_e_tall', R(-201.0, -167.5, YN, -479.0), T1, 'tower'),
    ('n_e_low', [(-201.0, -479.0), (-167.5, -479.0), (-167.5, N(-167.5)), (-201.0, N(-201.0))], LOW, 'low'),
    ('n_mid_tall', [(-213.0, YN), (-201.0, YN), (-201.0, N(-201.0)), (-213.0, N(-213.0))], T1, 'tower'),
    ('n_w_tall', R(-252.0, -213.0, YN, -464.0), T2, 'tower'),
    ('n_w_low', [(-252.0, -464.0), (-213.0, -464.0), (-213.0, N(-213.0)), (-252.0, N(-252.0))], LOW, 'low'),
    ('nw_tower', [(Wn(YN), YN), (-252.0, YN), (-252.0, N(-252.0)), NW_, W4b], T2, 'tower'),
]

Z0 = mk.ground_drop(b)
print('RR ground_drop', Z0, 'ground at corners', [round(mk.ground_at(b, *p), 2) for p in (SE_, NE_, NW_, SWa, CURVE[0])])


def _inside(poly, x, y):
    c = False
    n = len(poly)
    for i in range(n):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            c = not c
    return c


def neighbour_top(x, y, me):
    for nm, poly, top, kind in CELLS:
        if nm != me and _inside(poly, x, y):
            return -99.0 if top is None else top
    return None  # outside the footprint


# ============================================================================================ facade skin
REC = 0.32       # window recess
PAIR, PITCH, WW = 3.8, 9.6, 2.2


def upper_rows(z_first, n, ftf=4.2):
    return [(z_first + k * ftf + 0.85, z_first + k * ftf + 3.0, 'pair') for k in range(n)]


ROWS = {
    'tower': [(0.5, 4.7, 'store'), (6.4, 8.9, 'grid'), (10.6, 13.1, 'grid')] + upper_rows(13.9, 7),
    'low': [(0.5, 4.7, 'store'), (6.5, 8.4, 'pair'), (10.7, 12.6, 'pair'), (14.9, 16.8, 'pair')],
    'podium': [(0.0, 4.6, 'bay'), (6.4, 8.9, 'grid'), (10.6, 13.1, 'grid'), (14.8, 17.3, 'grid')],
}


def pair_centres(L, margin=2.4):
    n = max(1, int(round((L - 2 * margin) / PITCH)))
    p = (L - 2 * margin) / n
    return [margin + p * (k + 0.5) for k in range(n)]


def windows_for(kind, L, row_kind, solid=()):
    """[(a, c, glassmat)] windows along a wall of length L for one row."""
    out = []
    if L < 4.0:
        return out
    if L < 9.0:  # short (curved) faces: one window centred
        c = L / 2
        if row_kind == 'few':
            return out
        w = WW if row_kind in ('pair', 'grid') else min(L - 1.2, 5.5)
        return [(c - w / 2, c + w / 2, 'rr_win' if row_kind != 'grid' else 'rr_gridglass')]
    cs = pair_centres(L)
    for k, c in enumerate(cs):
        if any(a <= c <= e for a, e in solid):
            continue
        if row_kind == 'pair' or (row_kind == 'grid' and k % 2 == 1 and kind != 'podium'):
            for d in (-PAIR / 2, PAIR / 2):
                out.append((c + d - WW / 2, c + d + WW / 2, 'rr_win'))
        elif row_kind == 'grid':
            out.append((c - 3.0, c + 3.0, 'rr_gridglass'))
        elif row_kind == 'store':
            out.append((c - 3.1, c + 3.1, 'glass_dark'))
        elif row_kind == 'few':
            if k % 3 == 1:
                out.append((c - 1.3, c + 1.3, 'rr_win'))
        elif row_kind == 'bay':
            out.append((c - 3.6, c + 3.6, 'bay'))
    return out


def rr_wall(acc, fr, L, u0, u1, v0, v1, mat, rows, kind, solid=()):
    """Travertine wall face u0..u1 x v0..v1 with deep-set windows in rows (absolute z), built as
    horizontal bands: spandrel quads, pier quads, a recessed glass strip per window, four reveals."""
    lo_prev = v0
    for (lo, hi, rk) in rows:
        if lo < v0 + 0.05 or hi > v1 - 0.05:
            continue
        wins = [(max(a, u0), min(c, u1), g) for a, c, g in windows_for(kind, L, rk, solid) if c > u0 + 0.3 and a < u1 - 0.3]
        wins = [w for w in wins if w[1] - w[0] > 0.8]
        if not wins:
            continue
        if lo > lo_prev + 1e-3:
            shape(acc, fr, rect_pts(u0, u1, lo_prev, lo), w0=0.0, mat=mat)
        a_prev = u0
        for a, c, g in wins:
            if a > a_prev + 1e-3:
                shape(acc, fr, rect_pts(a_prev, a, lo, hi), w0=0.0, mat=mat)
            rec = 1.6 if g == 'bay' else REC
            gm = 'alum_dark' if g == 'bay' else g
            shape(acc, fr, rect_pts(a, c, lo, hi), w0=-rec, mat=gm, ao=0.8)
            side = 'rr_char' if g == 'bay' else 'rr_frame'
            for (p, q) in (((a, lo), (a, hi)), ((c, hi), (c, lo)), ((a, hi), (c, hi)), ((c, lo), (a, lo))):
                P0, P1 = fr.P(p[0], p[1], 0), fr.P(q[0], q[1], 0)
                Q1, Q0 = fr.P(q[0], q[1], -rec), fr.P(p[0], p[1], -rec)
                cen = fr.P((a + c) / 2, (lo + hi) / 2, -rec)
                mid = (P0 + P1) / 2
                acc.oface([tuple(P0), tuple(P1), tuple(Q1), tuple(Q0)], side, tuple(cen - mid), geom.AO_REVEAL)
            a_prev = c
        if u1 > a_prev + 1e-3:
            shape(acc, fr, rect_pts(a_prev, u1, lo, hi), w0=0.0, mat=mat)
        lo_prev = hi
    if v1 > lo_prev + 1e-3:
        shape(acc, fr, rect_pts(u0, u1, lo_prev, v1), w0=0.0, mat=mat)


# per-wall overrides, keyed by (cell, outward compass) -> function(acc, fr, L, u0, u1, v0, v1) or None
def curtain_terraces(acc, fr, L, u0, u1, v0, v1):
    mk.curtain('glass_green', 'alum', mull=1.5, floor=4.2, z_floor0=1.3)(acc, fr, u0, u1, v0, v1)
    vs = [z for z in (5.5 + 4.2 * k for k in range(10)) if v0 + 1 < z < v1 - 1]
    for z in vs:
        fbox(acc, fr, u0 + 2.0, u1 - 2.0, z - 0.25, z, 1.8, 0.0, 'rr_trav')            # terrace slab
        fbox(acc, fr, u0 + 2.0, u1 - 2.0, z, z + 1.05, 1.8, 1.72, 'alum')               # glass rail (frame)
    shape(acc, fr, rect_pts(u0, u0 + 2.0, v0, v1), w0=0.05, mat='rr_trav')
    shape(acc, fr, rect_pts(u1 - 2.0, u1, v0, v1), w0=0.05, mat='rr_trav')


def glass_wall(acc, fr, L, u0, u1, v0, v1):
    mk.curtain('glass_green', 'alum', mull=1.5, floor=4.2, z_floor0=1.3)(acc, fr, u0, u1, v0, v1)


def facing(fr):
    n = fr.n
    if abs(n.x) > abs(n.y):
        return 'E' if n.x > 0 else 'W'
    return 'N' if n.y > 0 else 'S'


SPECIAL = {
    ('link', 'E'): curtain_terraces,       # glass terraces on the court's west side (seen through the mouth)
    ('glass_blk', 'S'): glass_wall,
    ('glass_blk', 'E'): glass_wall,
    ('glass_blk', 'W'): glass_wall,
}

# glazed vertical slots (u-range measured from the frame start, metres) and solid bays
SLOT = {('se_tower', 'E'): 'end'}
STORE = {('se_tower', 'E'), ('se_tower', 'S'), ('ne_tower', 'S')}   # glazed ground floors (entrances)
SLOT_W = 3.0


def build_wall(cell, kind, fr, L, u0, u1, v0, v1):
    face = facing(fr)
    if v1 - v0 < 0.05:
        return
    fn = SPECIAL.get((cell, face))
    if fn:
        fn(B, fr, L, u0, u1, v0, v1)
        return
    mat = 'rr_char' if kind == 'podium' else 'rr_trav'
    if v1 - v0 < 3.0:  # thin strip above a lower neighbour
        shape(B, fr, rect_pts(u0, u1, v0, v1), w0=0.0, mat=mat)
        return
    rows = ROWS.get(kind, ROWS['tower'])
    if (cell, face) not in STORE:
        rows = [(lo, hi, 'few' if rk == 'store' else rk) for lo, hi, rk in rows]
    slot = SLOT.get((cell, face))
    if slot:
        s0, s1 = (L - SLOT_W, L) if slot == 'end' else (0.0, SLOT_W)
        zs = 9.7
        rr_wall(B, fr, L, u0, u1, v0, v1, mat, rows, kind, solid=[(s0 - 2.0, s1 + 2.0)])
        # projecting glass slot from zs to the roof
        fbox(B, fr, s0 + 0.2, s1 - 0.2, zs - 0.4, v1 + 0.3, 0.7, 0.0, 'rr_frame')
        f2 = Frame(fr.P(0, 0, 0.71), fr.P(L, 0, 0.71))
        mk.curtain('glass_green', 'alum', mull=0.9, floor=1.4, z_floor0=1.3)(B, f2, s0 + 0.35, s1 - 0.35, zs, v1 + 0.2)
        return
    rr_wall(B, fr, L, u0, u1, v0, v1, mat, rows, kind)


# ============================================================================================ massing
def edge_runs(cell, poly):
    """For each edge of poly: runs (u0, u1, neighbour_top or None) sampled every 0.5 m."""
    P = geom.ccw(poly)
    out = []
    for i in range(len(P)):
        p0, p1 = P[i], P[(i + 1) % len(P)]
        L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        if L < 0.05:
            continue
        fr = Frame(p0, p1)
        n = max(1, int(L / 0.5))
        runs = []
        for k in range(n):
            ua, ub = L * k / n, L * (k + 1) / n
            m = fr.P((ua + ub) / 2, 0, 0.35)
            t = neighbour_top(m.x, m.y, cell)
            if runs and runs[-1][2] == t:
                runs[-1][1] = ub
            else:
                runs.append([ua, ub, t])
        out.append((fr, L, runs))
    return out


PARA_H, PARA_T = 0.7, 0.3
for name, poly, top, kind in CELLS:
    if top is None:
        continue
    for fr, L, runs in edge_runs(name, poly):
        for u0, u1, t in runs:
            lo = Z0 if (t is None or t < 0) else t
            if lo >= top - 0.01:
                continue
            build_wall(name, kind, fr, L, u0, u1, lo, top)
            b._note_frame(Frame(fr.P(u0, 0, 0), fr.P(u1, 0, 0))) if (t is None) else None
            # parapet (travertine, aluminium coping)
            fbox(B, fr, u0, u1, top, top + PARA_H, 0.0, -PARA_T, 'rr_char' if kind == 'podium' else 'rr_trav')
            fbox(B, fr, u0, u1, top + PARA_H, top + PARA_H + 0.06, 0.04, -PARA_T - 0.02, 'alum')
    b.flat_roof(poly, top)

# open entry court: paving, plus the court's walls are built above as exterior walls of its neighbours
court = [c for c in CELLS if c[0] == 'court'][0][1]
b.flat_roof(court, 0.03, mat='concrete')
b.flat_roof(court, 0.03)  # coverage   # the kit's coverage check: the court is open to the sky

# ============================================================================================ rooftop
def penthouse(x0, x1, y0, y1, z0, z1, inset=2.2):
    base = mk.rect(x0, x1, y0, y1)
    topp = mk.rect(x0 + inset, x1 - inset, y0 + inset, y1 - inset)
    prism(B, base, z0, z0 + 1.2, 'rr_pent3', top=False)
    frustum(B, [(x, y) for x, y in base], z0 + 1.2, topp, z1, 'rr_pent3')
    b.flat_roof(topp, z1, mat='flatroof')


# round dark penthouse drum on the curved south-west tower, concentric with its curved end
_dc, _dr = (-279.0, -529.5), 14.5
_d0 = [(_dc[0] + _dr * math.cos(2 * math.pi * k / 24), _dc[1] + _dr * math.sin(2 * math.pi * k / 24)) for k in range(24)]
_d1 = [(_dc[0] + (_dr - 1.6) * math.cos(2 * math.pi * k / 24), _dc[1] + (_dr - 1.6) * math.sin(2 * math.pi * k / 24)) for k in range(24)]
prism(B, _d0, T1, T1 + 3.0, 'rr_pent3', top=False)
frustum(B, _d0, T1 + 3.0, _d1, 49.3, 'rr_pent3')
b.flat_roof(_d1, 49.3)
penthouse(-194.0, -171.0, -544.0, -517.0, T1, 49.3)
penthouse(-163.0, -136.0, -489.0, -460.0, T1, 49.3)
penthouse(-256.0, -210.0, -509.0, -495.5, T1, 49.3, inset=1.8)
# central lift / stair core rising above the link penthouse
prism(B, mk.rect(-237.0, -227.0, -503.4, -495.5), 49.3, 52.6, 'rr_trav', top=False)
b.flat_roof(mk.rect(-237.0, -227.0, -503.4, -495.5), 52.6)
# smaller mechanical screens on the lower travertine roofs
for (x0, x1, y0, y1, h) in ((-247.0, -232.0, -524.0, -514.0, 2.2), (-200.0, -186.0, -488.0, -482.0, 2.0)):
    mk.penthouse(b, mk.rect(x0, x1, y0, y1), T1, h, mat='mech')
# rooftop helipads on the north-west block (lidar: two dead-flat 13 m squares at 45.9 m)
for (cx, cy) in ((-212.5, -470.0), (-252.0, -470.0)):
    pad = mk.rect(cx - 6.5, cx + 6.5, cy - 6.5, cy + 6.5)
    prism(B, pad, T2, T2 + 1.0, 'steel_white', top=True, top_mat='concrete')
    for (a, c) in (((cx - 7.2, cy - 7.2), (cx + 7.2, cy + 7.2)),):
        pass
    # safety net frame
    prism(B, mk.rect(cx - 7.3, cx + 7.3, cy - 7.3, cy + 7.3), T2 + 0.85, T2 + 0.95, 'alum', top=False)

# ============================================================================================ stair-balcony columns
def stair_column(fr, uc, z_top, w=3.2, depth=1.6):
    """Dark grey fire-stair column standing proud of a facade, with a projecting slab at each floor."""
    fbox(B, fr, uc - w / 2, uc + w / 2, Z0, z_top, depth * 0.6, 0.0, 'rr_char')
    for k in range(10):
        z = 5.5 + 4.2 * k
        if z > z_top - 1:
            break
        fbox(B, fr, uc - w / 2 - 0.3, uc + w / 2 + 0.3, z - 0.3, z, depth + 0.5, depth * 0.6, 'rr_frame')
        fbox(B, fr, uc - w / 2 - 0.3, uc + w / 2 + 0.3, z, z + 1.0, depth + 0.5, depth + 0.45, 'alum')


fr_se_s = Frame((-198.0, S(-198.0)), SE_)                    # south face of the Emergency tower
stair_column(fr_se_s, 2.2, T1 + 0.7)
fr_ne_e = Frame(E1b, NE_)                                     # east face of the north-east tower
stair_column(fr_ne_e, fr_ne_e.L - 2.2, T1 + 0.7)
fr_sw_s = Frame((-286.5, -545.0), (-253.0, -545.0))         # south face of the SW tower, above the podium
stair_column(fr_sw_s, fr_sw_s.L - 2.2, T1 + 0.7)
fr_g_e = Frame((-214.0, -548.0), (-214.0, -527.0))            # glass block east end
stair_column(fr_g_e, 8.0, 42.0 + 0.7, w=2.6, depth=1.2)

# ============================================================================================ entry court mouth: steel struts
# three diagonal tubes spanning the court mouth from the Emergency tower to the north wing
# nearly level grey tubes from the top half of the glass slot, falling slightly to the north wing
for (za, zb) in ((30.0, 27.0), (33.0, 30.0), (36.0, 33.0)):
    p0 = Vector((-170.5, YL - 1.0, za)); p1 = Vector((-170.5, YN + 1.0, zb))
    geom.beam(B, p0, p1, 0.75, 0.75, 'rr_frame')
# lower court mouth bridged over the drive-through: a 2-storey travertine band (sign band) z 5.5-14
_br = [(-172.0, YL), (E0(YL), YL), (E0(YN), YN), (-172.0, YN)]
prism(B, _br, 5.5, 14.0, 'rr_trav', top=True, bottom=True)
_fb = Frame((E0(YL), YL), (E0(YN), YN))
shape(B, _fb, rect_pts(1.5, _fb.L - 1.5, 9.2, 12.4), w0=0.05, mat='rr_gridglass')

# ============================================================================================ canopies
fr_se_e = Frame(SE_, (E0(YL), YL))                            # Emergency tower east face (main entrance)
mk.canopy(B, fr_se_e, fr_se_e.L - 22.0, fr_se_e.L - 6.0, 4.6, 9.0, t=0.45, mat='rr_frame', soffit='alum',
          posts=[fr_se_e.L - 20.0, fr_se_e.L - 8.0], post_mat='rr_frame', post_r=0.2)
mk.canopy(B, fr_se_s, 8.0, 20.0, 4.4, 6.0, t=0.4, mat='rr_frame', soffit='alum')            # Emergency
fr_ne_s = Frame(NE0, E1b)
mk.canopy(B, fr_ne_s, 6.0, 20.0, 4.6, 7.0, t=0.45, mat='rr_frame', soffit='alum',
          posts=[8.0, 18.0], post_mat='rr_frame', post_r=0.2)                                   # Mattel entrance

# ============================================================================================ grounds
mk.plaza(b, [(-166.9, -551.6), (-140.0, -551.4), (-140.0, -493.2), (-167.5, -493.6)], z=0.03, mat='concrete')
# planter boxes with low walls (tan brick, as in front of the Emergency entrance)
for (x0, x1, y0, y1) in ((-160.0, -150.0, -546.0, -538.0), (-160.0, -150.0, -506.0, -498.0)):
    prism(G, mk.rect(x0, x1, y0, y1), 0.0, 1.0, 'brick_buff', top=True, top_mat='hedge')
    b.solid(x0, x1, y0, y1, 1.0)

print('RR tris B', mk.tri_count(B), 'G', mk.tri_count(G))


print(b.summary())
