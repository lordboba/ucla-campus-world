"""UCLA School of Law: the 1951 Law Building with its later wings and the Hugh & Hazel Darling Law
Library (Barton Myers Associates; Wikipedia gives the new library as 2001, the assignment 1998).
OSM way/422876640 (one 47-vertex footprint for the whole complex).

What makes it recognisable (Commons photos, data/arch/school_of_law/refs/notes.json):
- the old Law Building: orange-red brick, three storeys, low hipped Mission-tile roofs with a wide
  stone-coloured eave; on the south lawn front a deep recessed portico of three tall, two-storey
  openings framed in cast stone, reached by a broad flight of steps between low cast-stone walls; a
  moulded stone band under the top storey and two thin stone stripes through it; lower two-storey
  wings each side;
- the Darling Law Library at the south-east corner, on Charles E. Young Drive East: red brick laid
  with irregular horizontal cast-stone stripes (Barton Myers's take on the campus's banded brick), a
  cast-stone ground storey, paired multi-pane windows in stone surrounds, and the stepped library
  TOWER on the street corner: a square shaft, then two setback stages with tall many-paned windows
  and a flat projecting stone cap.

Heights from the LIDAR (data/procgen/massing/school_of_law.json, above median ground ~ game base):
old ranges eave 12.2-13.4 with hip ridges 14.6-16.0 (north range, west range, south range); low
central/western/eastern blocks 6.5-9.0; library south block 17.0, north block 12.8; tower top 25.7
(the street on the south is ~2.5 m lower, so ~28 m from the pavement). The footprint's small notches
at (553, 162) and (562, 171) are the tower's corners.

Estimated: storey heights, window counts and sizes away from the photographed south and south-east
fronts (north, west and courtyard facades are not in any reference photo; punched windows assumed),
the low blocks' roofs (flat with parapets), the tower's exact setbacks.
"""

import math

import numpy as np

from ucla_arch import *
from ucla_arch import geom, materials, textures
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism, box
import modernkit as mk

b = Building('school_of_law', osm='way/422876640')
mk.setup()
B, G = b.B, b.G
FOOT = mk.osm_poly(b)
Z0 = mk.ground_drop(b)


# ----------------------------------------------------------------------------------------------
# materials: Barton Myers's striped brick, its cast-stone base storey, multi-pane window glass
# ----------------------------------------------------------------------------------------------
BRICK_TONES = [(0.62, 0.32, 0.26), (0.66, 0.36, 0.29), (0.57, 0.29, 0.24), (0.69, 0.40, 0.32), (0.60, 0.34, 0.29)]
STONE = np.array((0.83, 0.75, 0.60))


def _striped(bands, seed, stone_frac=None):
    """Brick tile 2.032 x 3.886 m (51 courses) with cast-stone stripes at (first course, n courses)."""
    def make():
        course, blen, nbx, nby = 0.0762, 0.2032, 10, 51
        W, H = 256, 1024
        U, V = textures.uv_grid(W, H, blen * nbx, course * nby)
        row = np.floor(V / course).astype(int)
        off = (row % 2) * blen / 2
        ci = np.floor((U + off) / blen).astype(int)
        r = np.random.default_rng(seed)
        T = np.array(BRICK_TONES)
        pick = r.integers(0, len(T), size=(nby + 1, nbx + 2))
        c = T[pick[row % (nby + 1), ci % (nbx + 2)]]
        n = textures.vnoise(W, H, 30, 60, 3, seed + 1)
        c = c * (0.9 + 0.2 * n)[..., None]
        mortar = (((U + off) % blen) < 0.009) | ((V % course) < 0.009)
        c = np.where(mortar[..., None], np.array((0.66, 0.60, 0.53)), c)
        hgt = np.where(mortar, 0.0, 1.0)
        st = np.zeros_like(V, dtype=bool)
        for k0, nk in bands:
            st |= (row >= k0) & (row < k0 + nk)
        sc = STONE[None, None, :] * (0.94 + 0.1 * n)[..., None]
        sj = (V % (course * 2) < 0.006) | (U % 1.016 < 0.006)
        sc = np.where(sj[..., None], sc * 0.8, sc)
        c = np.where(st[..., None], sc, c)
        hgt = np.where(st, 0.7, hgt)
        return {'color': np.clip(c, 0, 1), 'normal': textures.normal_from_height(hgt, 3.0)}
    return make


materials.define('law_banded', texture=_striped([(0, 3), (8, 1), (13, 2), (21, 1), (26, 4), (35, 1), (41, 2), (47, 1)], 41),
                 tile=(2.032, 3.886), rough=0.85, nstrength=1.0)
materials.define('law_base', texture=_striped([(0, 9), (10, 8), (19, 9), (29, 7), (37, 14)], 42),
                 tile=(2.032, 3.886), rough=0.85, nstrength=1.0)
# the old building's upper storey: brick with two thin stone stripes
materials.define('law_brick', texture=mk._brick_tex([(0.66, 0.33, 0.22), (0.70, 0.37, 0.25), (0.62, 0.30, 0.20), (0.72, 0.41, 0.28), (0.60, 0.31, 0.22)], seed=9),
                 tile=(2.032, 1.2192), rough=0.88, nstrength=1.2)


def _panes(pw=0.42, ph=0.5, bar=0.035):
    def make():
        W, H = 128, int(128 * ph / pw)
        U, V = textures.uv_grid(W, H, pw, ph)
        g = 0.14 + 0.16 * V / ph
        col = np.dstack([g * 0.9, g * 0.98, g * 1.1])
        fr = (U < bar) | (V < bar)
        col = np.where(fr[..., None], np.array((0.86, 0.85, 0.80)), col)
        return {'color': np.clip(col, 0, 1), 'normal': None}
    return make


materials.define('law_glass', texture=_panes(), tile=(0.42, 0.5), rough=0.12, metal=0.2)
materials.define('law_stone', texture=mk._panel_tex(tuple(STONE), 0.04, 1.2, 0.6, seed=43), tile=(1.2, 0.6), rough=0.8, nstrength=0.7)

BRICK_OLD = 'law_brick'

# ----------------------------------------------------------------------------------------------
# massing: parts of the OSM footprint (Blender XY) with LIDAR heights
# ----------------------------------------------------------------------------------------------
NW_END = [(437.0, 243.0), (450.0, 243.0), (449.9, 255.3), (450.0, 274.0), (447.7, 274.0), (447.7, 269.4),
          (441.7, 269.4), (441.7, 262.1), (436.9, 262.1)]
N_BLOCK = [(449.9, 255.3), (526.6, 255.5), (526.6, 260.1), (531.0, 260.1), (531.0, 274.2), (483.3, 274.0),
           (483.3, 271.2), (481.6, 271.2), (481.6, 274.0), (450.0, 274.0)]
W_RANGE = mk.rect(480.4, 493.0, 213.9, 255.4)
S_RANGE = mk.rect(493.0, 528.0, 185.3, 206.0)
SW_LOW = [(471.1, 179.7), (498.0, 179.7), (498.0, 185.3), (493.0, 185.3), (493.0, 213.9), (471.1, 213.9)]
SW_LOW2 = mk.rect(480.4, 493.0, 206.0, 213.9)      # (part of SW_LOW's roof level, north of the S range)
C_LOW = mk.rect(493.0, 511.0, 222.0, 255.4)
C_MID = [(493.0, 206.0), (528.0, 206.0), (528.0, 255.5), (511.0, 255.5), (511.0, 222.0), (493.0, 222.0)]
E_LOW1 = [(528.0, 213.0), (553.8, 213.0), (548.1, 235.9), (541.9, 235.9), (541.9, 233.0), (528.0, 233.0)]
E_LOW2 = [(528.0, 233.0), (541.9, 233.0), (541.9, 235.9), (542.3, 255.5), (528.0, 255.5)]
LIB_N = [(528.0, 186.8), (556.5, 186.8), (559.7, 186.6), (558.6, 198.8), (557.4, 206.6), (552.3, 205.7),
         (551.1, 212.4), (553.8, 213.0), (528.0, 213.0)]
LIB_SW = [(525.0, 185.3), (525.0, 167.8), (521.0, 167.7), (521.0, 161.6), (533.0, 161.6), (533.0, 185.3)]
LIB_S = [(533.0, 161.6), (552.6, 161.6), (552.6, 163.2), (553.8, 163.2), (553.8, 161.8), (562.8, 162.0),
         (562.6, 170.8), (561.3, 170.8), (561.3, 172.1), (562.5, 172.1), (562.5, 178.8), (556.5, 179.1),
         (556.5, 186.8), (528.0, 186.8), (528.0, 185.3), (533.0, 185.3)]
SH_S = mk.rect(546.4, 552.6, 161.6, 168.0)        # shoulder pavilions beside the tower
SH_E = mk.rect(556.5, 562.5, 172.1, 178.8)
TOWER = [(553.8, 162.0), (562.8, 162.0), (562.6, 170.8), (553.8, 170.8)]

EAVE_N, EAVE_S, PITCH = 12.7, 12.2, 0.30
H = dict(NW_END=11.0, N_BLOCK=EAVE_N, W_RANGE=EAVE_N, S_RANGE=EAVE_S, SW_LOW=7.3, SW_LOW2=7.3, C_LOW=7.4,
         C_MID=9.0, E_LOW1=7.4, E_LOW2=6.6, LIB_N=12.8, LIB_SW=13.1, LIB_S=17.0)
POLYS = dict(NW_END=NW_END, N_BLOCK=N_BLOCK, W_RANGE=W_RANGE, S_RANGE=S_RANGE, SW_LOW=SW_LOW, SW_LOW2=SW_LOW2,
             C_LOW=C_LOW, C_MID=C_MID, E_LOW1=E_LOW1, E_LOW2=E_LOW2, LIB_N=LIB_N, LIB_SW=LIB_SW, LIB_S=LIB_S)
PITCHED = {'N_BLOCK', 'W_RANGE', 'S_RANGE'}


def _inside(poly, x, y):
    c = False
    n = len(poly)
    for i in range(n):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            c = not c
    return c


def neighbour_h(me, x, y):
    """Height of the part on the outside of a wall at (x, y); None outside the footprint."""
    best = None
    if me != 'TOWER' and _inside(TOWER, x, y):
        return 99.0
    for k, p in POLYS.items():
        if k != me and _inside(p, x, y):
            hh = H[k] + (2.5 if k in PITCHED else 0.0)
            best = hh if best is None else max(best, hh)
    if best is None and _inside(FOOT, x, y):
        best = 0.0
    return best


def sided(me, skin):
    """Wrap a skin: on walls whose outside is another part, build only what shows above its roof."""
    def wrapped(acc, fr, u0, u1, v0, v1):
        L = u1 - u0
        hs = []
        for t in (0.1, 0.5, 0.9):
            p = fr.P(u0 + L * t, 0, 0.6)
            hs.append(neighbour_h(me, p.x, p.y))
        if all(h is None for h in hs):
            skin(acc, fr, u0, u1, v0, v1)
            return
        hn = max(h for h in hs if h is not None)
        if hn >= v1 - 0.05:
            return
        skin(acc, fr, u0, u1, max(v0, hn - 0.3), v1)
    return wrapped


# ----------------------------------------------------------------------------------------------
# the 1951 Law Building: brick, punched windows, stone band under the top storey
# ----------------------------------------------------------------------------------------------
OLD_FLOORS = [(0.9, 2.9), (4.9, 7.0), (9.4, 11.2)]


def old_skin(top):
    fl = [f for f in OLD_FLOORS if f[1] < top - 0.4]
    base = mk.punched(BRICK_OLD, fl, bay=3.7, win_w=1.5, margin=1.6, glass='law_glass', recess=0.2, sill_mat='law_stone')

    def skin(acc, fr, u0, u1, v0, v1):
        base(acc, fr, u0, u1, v0, v1)
        if v0 < 8.4 < v1:
            mk.band(acc, fr, u0, u1, 8.25, 8.6, 0.12, 'law_stone')        # moulded band under the top storey
        if v1 > 6.5 and top <= 9.5:
            mk.band(acc, fr, u0, u1, top - 0.45, top, 0.18, 'law_stone')  # low wings' cornice
    return skin


for k in ('NW_END', 'N_BLOCK', 'W_RANGE', 'SW_LOW', 'SW_LOW2', 'C_LOW', 'C_MID', 'E_LOW1', 'E_LOW2'):
    flat = k not in PITCHED
    mk.volume(b, POLYS[k], Z0, H[k], skin=sided(k, old_skin(H[k])), roof=flat, parapet=0.6 if flat else 0.0,
              parapet_mat=BRICK_OLD, coping='law_stone')

# hipped Mission-tile roofs over the old ranges (north block + west range joined; south range apart)
b.roof(EAVE_N, PITCH, kind='hip', poly=[mk.rect(450.0, 531.0, 255.4, 274.1), W_RANGE], over=0.7,
       adjoining=[NW_END])

# ----------------------------------------------------------------------------------------------
# south range with the entrance portico (south face, y = 185.3, x 498..525)
# ----------------------------------------------------------------------------------------------
PORT = (503.5, 519.5)                # portico: three openings between cast-stone piers
P_TOP = 8.2


def south_front(acc, fr, u0, u1, v0, v1):
    # fr runs east -> west? (S_RANGE edge 0 runs west->east with +w south)
    a, c = PORT[0] - 493.0, PORT[1] - 493.0
    old_skin(EAVE_S)(acc, fr, u0, a, v0, v1)
    old_skin(EAVE_S)(acc, fr, c, u1, v0, v1)
    # above the portico: brick with four small windows
    mk.punched(BRICK_OLD, [OLD_FLOORS[2]], bay=4.0, win_w=1.3, margin=1.2, glass='law_glass', recess=0.2,
               sill_mat='law_stone')(acc, fr, a, c, P_TOP, v1)
    mk.band(acc, fr, u0, u1, 8.25, 8.6, 0.14, 'law_stone')
    # the portico: three tall openings, 1.6 m piers, recessed porch 3 m deep with glazed back wall
    w_op = (c - a - 4 * 1.3) / 3
    ops = []
    for i in range(3):
        o0 = a + 1.3 + i * (w_op + 1.3)
        ops.append((o0, o0 + w_op))
    holes = [rect_pts(o0, o1, 0.0, 7.4) for o0, o1 in ops]
    shape(acc, fr, rect_pts(a, c, max(v0, 0.0), P_TOP), holes=holes, w0=0.0, w1=-0.1, mat='law_stone')
    if v0 < 0:
        shape(acc, fr, rect_pts(a, c, v0, 0.0), w0=0.0, mat='law_stone')
    for o0, o1 in ops:
        fbox(acc, fr, o0 - 0.25, o0, 0.0, 7.65, 0.18, 0.0, 'law_stone')   # surround reveals
        fbox(acc, fr, o1, o1 + 0.25, 0.0, 7.65, 0.18, 0.0, 'law_stone')
        fbox(acc, fr, o0 - 0.25, o1 + 0.25, 7.4, 7.65, 0.18, 0.0, 'law_stone')
    # porch: back wall (dark glass and doors in the two outer bays, brick in the east one), soffit, sides
    D = 3.0
    shape(acc, fr, rect_pts(a + 1.3, c - 1.3, 0.0, 7.4), w0=-D, mat='glass_dark', ao=0.6)
    fbox(acc, fr, ops[2][0], ops[2][1], 0.0, 7.4, -D + 0.05, -D, BRICK_OLD)
    for k in range(1, 6):
        uu = a + 1.3 + (c - a - 2.6) * k / 6
        fbox(acc, fr, uu - 0.05, uu + 0.05, 0.0, 7.4, -D + 0.12, -D, 'alum_dark')
    fbox(acc, fr, a + 1.3, c - 1.3, 2.9, 3.0, -D + 0.12, -D, 'alum_dark')
    p = [fr.P(a + 1.3, 7.4, 0), fr.P(c - 1.3, 7.4, 0), fr.P(c - 1.3, 7.4, -D), fr.P(a + 1.3, 7.4, -D)]
    acc.oface([tuple(q) for q in p], 'law_stone', (0, 0, -1), geom.AO_SOFFIT)
    p = [fr.P(a + 1.3, 0.02, 0), fr.P(c - 1.3, 0.02, 0), fr.P(c - 1.3, 0.02, -D), fr.P(a + 1.3, 0.02, -D)]
    acc.oface([tuple(q) for q in p], 'law_stone', (0, 0, 1))


mk.volume(b, S_RANGE, Z0, EAVE_S, skin=sided('S_RANGE', old_skin(EAVE_S)), roof=False,
          overrides={0: south_front})
b.roof(EAVE_S, 0.24, kind='hip', poly=[S_RANGE], over=0.7, adjoining=[LIB_N, LIB_SW])

# entrance steps from the lawn and the low cast-stone walls with the school's name panel
FS = Frame((493.0, 185.3), (528.0, 185.3))       # +w south
g_low = mk.ground_at(b, 511.0, 176.0)
mk.stair_steps(b, FS, PORT[0] - 493.0 + 1.0, PORT[1] - 493.0 - 1.0, 0.0, 6.5, g_low, 0.0, mat='law_stone')
for uu in (PORT[0] - 493.0 - 0.3, PORT[1] - 493.0 - 0.6):
    fbox(G, FS, uu, uu + 0.9, g_low - 0.3, 1.1, 7.0, 0.0, 'law_stone')
# the name wall in front of the west bays
fbox(G, FS, PORT[0] - 493.0 - 6.0, PORT[0] - 493.0 - 0.3, g_low - 0.3, 0.9, 7.6, 6.8, 'law_stone')
b.solid(*sorted((FS.P(PORT[0] - 493.0 - 6.0, 0, 6.8).x, FS.P(PORT[0] - 493.0 - 0.3, 0, 7.6).x)),
        *sorted((FS.P(0, 0, 6.8).y, FS.P(0, 0, 7.6).y)), 0.9)

# ----------------------------------------------------------------------------------------------
# Darling Law Library: striped brick, cast-stone ground storey, paired windows in stone surrounds
# ----------------------------------------------------------------------------------------------
LF = [Z0 + 0.0, 1.4, 5.3, 9.2, 13.1]            # storey floors (street level is ~ -2.5 on the south)
LWIN = [(z + 0.9, z + 3.0) for z in LF[1:]]


def lib_skin(top):
    fl = [(max(Z0 + 0.8, -1.7), 0.7)] + [f for f in LWIN if f[1] < top - 0.5]

    def skin(acc, fr, u0, u1, v0, v1):
        L = u1 - u0
        if L < 3.0:
            shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=0.0, mat='law_banded')
            return
        n = max(1, int(round((L - 2.0) / 5.4)))
        pitch = (L - 2.0) / n
        holes = []
        for i in range(n):
            cu = u0 + 1.0 + pitch * (i + 0.5)
            for s in (-1, 1):
                w0_, w1_ = cu + s * 0.2, cu + s * 1.5
                for lo, hi in fl:
                    if lo >= v0 + 0.1 and hi <= v1 - 0.1:
                        holes.append((min(w0_, w1_), max(w0_, w1_), lo, hi))
        # wall: cast-stone base storey below 1.4, striped brick above
        zb = min(max(v0, 1.4), v1)
        for (m, a_, c_) in (('law_base', v0, zb), ('law_banded', zb, v1)):
            if c_ - a_ > 0.05:
                hs = [h for h in holes if h[2] >= a_ - 0.01 and h[3] <= c_ + 0.01]
                mk._holes_wall(acc, fr, u0, u1, a_, c_, m, hs, 0.25, 'law_glass')
        for (a_, c_, lo, hi) in holes:                  # stone surround: head and sill
            fbox(acc, fr, a_ - 0.18, c_ + 0.18, hi, hi + 0.3, 0.08, 0.0, 'law_stone')
            fbox(acc, fr, a_ - 0.12, c_ + 0.12, lo - 0.14, lo, 0.1, 0.0, 'law_stone')
    return skin


def _noop(acc, fr, u0, u1, v0, v1):
    pass


def _is_tower_face(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    return (553.7 < m.x < 562.9 and abs(m.y - 161.9) < 0.3) or (abs(m.x - 562.7) < 0.3 and 162.0 < m.y < 170.8)


def stone_ledge(k, poly, z):
    for i, fr, L in mk.edge_frames(poly):
        p = fr.P(L / 2, 0, 0.6)
        if neighbour_h(k, p.x, p.y) is None and L > 1.0 and not _is_tower_face(i, fr):
            fbox(B, fr, -0.1, L + 0.1, z - 0.5, z + 0.1, 0.25, 0.0, 'law_stone')


for k in ('LIB_N', 'LIB_SW', 'LIB_S'):
    mk.volume(b, POLYS[k], Z0, H[k], skin=sided(k, lib_skin(H[k])), parapet=0.0 if k == 'LIB_S' else 0.5,
              parapet_mat='law_banded',
              coping='law_stone', overrides=(lambda i, fr: _noop if _is_tower_face(i, fr) else None))
    stone_ledge(k, POLYS[k], H[k])

# shoulder pavilions: rise 1.4 m above the south block, stone-capped
for sh in (SH_S, SH_E):
    mk.volume(b, sh, H['LIB_S'] - 0.6, 18.4, skin='law_banded', parapet=0.0, note=False)
    prism(B, mk.offset(sh, 0.2), 18.4, 18.75, 'law_stone', top=True, bottom=True)


# ----------------------------------------------------------------------------------------------
# the library tower on the corner: shaft with a tall two-storey window, two setback stages, cap
# ----------------------------------------------------------------------------------------------
def tall_window_skin(mat, win_w, lo, hi, ledge=True):
    def skin(acc, fr, u0, u1, v0, v1):
        c = (u0 + u1) / 2
        mk._holes_wall(acc, fr, u0, u1, v0, v1, mat, [(c - win_w / 2, c + win_w / 2, lo, hi)], 0.3, 'law_glass')
        fbox(acc, fr, c - win_w / 2 - 0.25, c + win_w / 2 + 0.25, lo - 0.3, lo, 0.14, 0.0, 'law_stone')
        fbox(acc, fr, c - win_w / 2 - 0.25, c + win_w / 2 + 0.25, hi, hi + 0.35, 0.1, 0.0, 'law_stone')
        if ledge:
            fbox(acc, fr, u0 - 0.15, u1 + 0.15, v1 - 0.4, v1, 0.22, 0.0, 'law_stone')
    return skin


T1, T2, T3, TCAP = 21.0, 23.4, 24.4, 24.9
WIN_LO = 13.9


def tower_face(acc, fr, u0, u1, v0, v1):
    lib_skin(WIN_LO - 0.3)(acc, fr, u0, u1, v0, WIN_LO - 0.4)
    tall_window_skin('law_banded', 4.2, WIN_LO, 20.3)(acc, fr, u0, u1, WIN_LO - 0.4, v1)


mk.volume(b, TOWER, Z0, T1, skin=sided('TOWER', tower_face), roof=True)
ST2 = mk.offset(TOWER, -0.9)
mk.volume(b, ST2, T1, T2, skin=tall_window_skin('law_banded', 3.0, 21.5, 23.0), roof=True, note=False)
ST3 = mk.offset(TOWER, -1.7)
mk.volume(b, ST3, T2, TCAP, skin=mk.ribbon('law_stone', [(T2 + 0.2, TCAP - 0.15)], glass='law_glass', mull=0.9,
                                             margin=0.5), roof=True, note=False)
prism(B, mk.offset(TOWER, -0.6), TCAP, TCAP + 0.3, 'law_stone', top=False, bottom=True)
prism(B, mk.offset(TOWER, -0.2), TCAP + 0.3, TCAP + 0.6, 'law_stone', top=True, bottom=True)
prism(B, mk.offset(TOWER, -2.2), TCAP + 0.6, 25.7, 'law_stone', top=True)
# corner piers: buttress-like on the shaft's three street corners, then on the second stage
for (cx, cy, sx, sy) in ((553.8, 162.0, 1, 1), (562.8, 162.0, -1, 1), (562.6, 170.8, -1, -1)):
    x0, x1 = sorted((cx - sx * 0.15, cx + sx * 1.3)); y0, y1 = sorted((cy - sy * 0.15, cy + sy * 1.3))
    box(B, x0, x1, y0, y1, 9.2, T1 + 0.7, 'law_banded')
    box(B, x0 - 0.08, x1 + 0.08, y0 - 0.08, y1 + 0.08, T1 + 0.4, T1 + 0.75, 'law_stone')
for (cx, cy, sx, sy) in ((553.8, 162.0, 1, 1), (562.8, 162.0, -1, 1), (562.6, 170.8, -1, -1), (553.8, 170.8, 1, -1)):
    c2x, c2y = cx + sx * 0.9, cy + sy * 0.9
    x0, x1 = sorted((c2x - sx * 0.12, c2x + sx * 1.0)); y0, y1 = sorted((c2y - sy * 0.12, c2y + sy * 1.0))
    box(B, x0, x1, y0, y1, T1, T2 + 0.5, 'law_banded')
    box(B, x0 - 0.06, x1 + 0.06, y0 - 0.06, y1 + 0.06, T2 + 0.25, T2 + 0.55, 'law_stone')

# ----------------------------------------------------------------------------------------------
# rooftop plant on the library and the old building's flat blocks
# ----------------------------------------------------------------------------------------------
for (x0, x1, y0, y1, z) in ((543.0, 548.0, 194.0, 200.0, 12.8), (550.0, 555.0, 181.0, 187.0, 12.8),
                            (538.0, 548.0, 168.0, 178.0, 17.0)):
    mk.penthouse(b, mk.rect(x0, x1, y0, y1), z, 1.4)

b.summary()
print('tris B', mk.tri_count(B), 'G', mk.tri_count(G))
