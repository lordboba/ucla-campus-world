"""Shared vocabulary for the UCLA Anderson School of Management complex (Pei Cobb Freed & Partners,
1995; Marion Anderson Hall added 2018-19): one spec per OSM building (buildings/anderson_*.py), all
built from these helpers so the halls read as one complex.

What the complex is made of (Commons photos, see data/arch/anderson_*/refs/notes.json):
  * rose-red brick walls striped with buff cast-stone bands: a deep band at every floor line and a
    thin one at window-head level; a buff stone plinth striped with thin brick courses;
  * small square punched windows (multi-pane, light frames) in a regular grid, set in the brick
    between the bands; taller paired windows on the outer fronts;
  * a top storey of continuous clerestory windows under a thin projecting grey-green metal roof
    whose low-pitched skirt runs up to a flat roof well (lidar: 2 m strips rising ~20 -> ~22 m);
  * small brick pyramids (hipped brick roofs ~6 m square) on the courtyard corners of the tall halls;
  * on the round central courtyard: concave curved walls standing on a ground-storey loggia of round
    brick columns (stone bases and capitals) under a stone lintel carrying the hall's name;
  * enclosed brick bridges over the walkways (Gold-Entrepreneurs over the south stairs,
    Cornell-Entrepreneurs over the east walk).

Heights. The halls share absolute levels (lidar, data/procgen/massing): the tall halls' (Gold,
Entrepreneurs, Cornell) roofs reach 146.6 m NAVD88, the lower ones' (Mullin, Rosenfeld, Collins)
142.4 m, although their game ground bases differ by up to 4.7 m. Levels here are absolute game heights
(A = elevation - 118.68) converted per building with lz(b, A).
"""

import math

from ucla_arch import geom, materials
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism
import modernkit as mk

# ---------------------------------------------------------------------------------------- levels (absolute game y)
A_GROUND = 6.0          # courtyard / street level around Gold, Entrepreneurs, Mullin, Collins (game terrain)
A_F1 = 10.6             # first upper floor (ground storey / loggia is the tall one)
FTF = 3.8               # upper floor to floor
A_TALL_EAVE = 25.9      # tall halls: metal roof eave (lidar strips at 20.0-20.3 above Gold's ground)
A_TALL_TOP = 27.9       # tall halls: flat roof well (lidar 21.9 above 124.6 m)
A_LOW_TOP = 23.7        # Mullin, Rosenfeld, Collins: parapet top (lidar 17-18 m above their ground)

BRICK = 'anderson_brick'
STONE = 'anderson_stone'
METAL = 'anderson_metal'   # lead-coated copper / zinc roof skirts (roof material: roof checks see it)
GLASS = 'glass_dark'
FRAME = 'anderson_frame'
BROOF = 'anderson_brick_roof'


def setup():
    mk.setup()
    tones = [(0.72, 0.42, 0.31), (0.76, 0.46, 0.34), (0.67, 0.38, 0.29), (0.78, 0.49, 0.36), (0.70, 0.40, 0.31)]
    materials.define(BRICK, texture=mk._brick_tex(tones, seed=31), tile=(2.032, 1.2192), rough=0.88, nstrength=1.1)
    materials.define(BROOF, texture=mk._brick_tex(tones, seed=33), tile=(2.032, 1.2192), rough=0.88, nstrength=1.1,
                     roof=True)
    materials.define(STONE, texture=mk._panel_tex((0.85, 0.79, 0.66), 0.04, 1.5, 0.6, seed=32), tile=(1.5, 0.6),
                     rough=0.8, nstrength=0.7)
    materials.define(METAL, texture=mk._panel_tex((0.50, 0.55, 0.52), 0.03, 0.45, 3.0, joint=0.02, seed=34),
                     tile=(0.45, 3.0), rough=0.5, metal=0.4, nstrength=0.8, roof=True)
    materials.define(FRAME, color=(0.86, 0.85, 0.80), metal=0.1, rough=0.5)


def lz(b, A):
    """Absolute game height A -> this building's local Z."""
    return A - mk._base(b)


def floor_lines(b, top_A, a0=A_GROUND, a1=A_F1, ftf=FTF):
    """Local floor levels: ground, first, then every ftf below top_A (exclusive)."""
    out = [lz(b, a0)]
    A = a1
    while A < top_A - 2.5:
        out.append(lz(b, A))
        A += ftf
    return out


# ---------------------------------------------------------------------------------------- ring bands
def ring_band(acc, poly, d, z0, z1, mat=STONE, edges=None):
    """A projecting band (string course / cornice) round a CCW polygon: outer face offset d, top and
    bottom ledges back to the wall line. Mitred at every corner by construction. edges: only these
    edge indices (default all)."""
    P = geom.ccw(poly)
    O = mk.offset(P, d)
    n = len(P)
    for i in range(n):
        if edges is not None and i not in edges:
            continue
        a, c = P[i], P[(i + 1) % n]
        oa, oc = O[i], O[(i + 1) % n]
        if math.hypot(c[0] - a[0], c[1] - a[1]) < 0.05:
            continue
        out = (c[1] - a[1], -(c[0] - a[0]), 0)
        acc.oface([(oa[0], oa[1], z0), (oc[0], oc[1], z0), (oc[0], oc[1], z1), (oa[0], oa[1], z1)], mat, out)
        if d > 0.04:
            acc.oface([(a[0], a[1], z1), (c[0], c[1], z1), (oc[0], oc[1], z1), (oa[0], oa[1], z1)], mat, (0, 0, 1))
            acc.oface([(a[0], a[1], z0), (c[0], c[1], z0), (oc[0], oc[1], z0), (oa[0], oa[1], z0)], mat, (0, 0, -1),
                      geom.AO_SOFFIT)


# ---------------------------------------------------------------------------------------- walls
def reveal(acc, fr, a, c, lo, hi, d, mat, left=True, right=True, top=True, bottom=True, ao=geom.AO_REVEAL):
    """Inward-facing jamb/head/sill faces of a rectangular opening from the wall line back to -d."""
    P = fr.P
    q = lambda pts: [tuple(x) for x in pts]
    if top:
        acc.oface(q([P(a, hi, 0), P(a, hi, -d), P(c, hi, -d), P(c, hi, 0)]), mat, (0, 0, -1), min(ao, geom.AO_SOFFIT))
    if bottom:
        acc.oface(q([P(a, lo, 0), P(c, lo, 0), P(c, lo, -d), P(a, lo, -d)]), mat, (0, 0, 1), ao)
    if left:
        acc.oface(q([P(a, lo, 0), P(a, lo, -d), P(a, hi, -d), P(a, hi, 0)]), mat, tuple(fr.d), ao)
    if right:
        acc.oface(q([P(c, lo, 0), P(c, hi, 0), P(c, hi, -d), P(c, lo, -d)]), mat, tuple(-fr.d), ao)


def _centres(u0, u1, bay, margin, minw):
    L = u1 - u0
    if L < minw + 2 * 0.5:
        return []
    n = max(1, int(round((L - 2 * margin) / bay)))
    p = (L - 2 * margin) / n
    return [u0 + margin + p * (k + 0.5) for k in range(n)]


def wall(b, fr, u0, u1, z0, z1, floors, bay=3.4, win_w=1.3, win_h=1.7, sill=1.0, paired=False,
         loggia=False, loggia_h=4.4, loggia_depth=3.0, col_r=0.42, col_bay=3.6, clerestory=None,
         entries=(), ground='windows', margin=1.1, recess=0.25, acc=None):
    """One Anderson wall face from z0 to z1 (local), u0..u1 along fr.
    floors: local floor levels (floors[0] = ground storey). Upper floors get punched windows (win_w x
    win_h from sill above the floor line; paired=True puts two lights 0.5 m apart per bay).
    ground: 'windows' | 'plain' | 'glass' (shopfront glazing between brick piers) for floors[0], or
    loggia=True: a colonnade of round brick columns in front of a glazed back wall loggia_depth deep,
    under a stone lintel. clerestory: (zlo, zhi) continuous window strip (top storey). entries: u
    centres of 4 m glazed entries cut into the ground storey."""
    acc = b.B if acc is None else acc
    L = u1 - u0
    holes, fronts = [], []
    cs = _centres(u0, u1, bay, margin, win_w * (2.4 if paired else 1))
    f0 = floors[0]
    for j, f in enumerate(floors):
        if j == 0:
            continue
        lo, hi = f + sill, f + sill + win_h
        if lo < z0 + 0.3 or hi > z1 - 0.3 or (clerestory and hi > clerestory[0] - 0.2):
            continue
        for c in cs:
            if paired:
                for s in (-1, 1):
                    m = c + s * (win_w / 2 + 0.25)
                    holes.append((m - win_w / 2, m + win_w / 2, lo, hi))
            else:
                holes.append((c - win_w / 2, c + win_w / 2, lo, hi))
    g_lo = max(f0, z0 + 0.02)
    lg = None
    if loggia and L > 1.5 and f0 + loggia_h < z1 - 0.5:
        c0, c1 = (loggia if isinstance(loggia, tuple) else (False, False))
        lg = (u0 + (0.0 if c0 else 0.7), u1 - (0.0 if c1 else 0.7), g_lo, f0 + loggia_h, c0, c1)
    elif ground == 'windows' and len(floors) > 1:
        lo, hi = f0 + 1.0, min(floors[1] - 1.0, f0 + 3.4)
        if hi - lo > 0.8 and lo > z0 + 0.3:
            for c in cs:
                if any(abs(c - e) < 3.0 for e in entries):
                    continue
                holes.append((c - win_w / 2, c + win_w / 2, lo, hi))
    elif ground == 'glass' and len(floors) > 1:
        for c in cs:
            fronts.append((c - bay / 2 + 0.45, c + bay / 2 - 0.45, g_lo, min(floors[1] - 0.9, f0 + 3.6), 0.3))
    if lg is None:
        for e in entries:
            a, c = max(u0 + 0.4, e - 2.0), min(u1 - 0.4, e + 2.0)
            if c - a > 1.2 and f0 + 3.6 < z1:
                fronts = [fr_ for fr_ in fronts if fr_[1] < a or fr_[0] > c]
                fronts.append((a, c, g_lo, f0 + 3.6, 1.6))
    cl = None
    if clerestory and L > 2.0:
        cl = (u0 + 0.35, u1 - 0.35, clerestory[0], clerestory[1])
    def quad(a, c, lo, hi, w, mat, ao=1.0):
        shape(acc, fr, rect_pts(a, c, lo, hi), w0=w, mat=mat, ao=ao)

    upper = holes + [f[:4] for f in fronts] + ([cl] if cl else [])
    if lg and (lg[4] or lg[5]):
        # loggia reaching the wall end(s): build the face around it in pieces (a hole may not touch the outline)
        la, lc, llo, lhi = lg[:4]
        if llo > z0 + 0.01:
            quad(u0, u1, z0, llo, 0.0, BRICK)
        if la > u0 + 0.01:
            quad(u0, la, llo, lhi, 0.0, BRICK)
        if lc < u1 - 0.01:
            quad(lc, u1, llo, lhi, 0.0, BRICK)
        shape(acc, fr, rect_pts(u0, u1, lhi, z1), holes=[rect_pts(*h) for h in upper if h[2] > lhi], w0=0.0, mat=BRICK)
    else:
        hole_rects = upper + ([lg[:4]] if lg else [])
        shape(acc, fr, rect_pts(u0, u1, z0, z1), holes=[rect_pts(*h) for h in hole_rects], w0=0.0, mat=BRICK)
    for (a, c, lo, hi) in holes:
        reveal(acc, fr, a, c, lo, hi, recess, BRICK)
        quad(a - 0.06, c + 0.06, lo - 0.1, lo, 0.05, STONE)                       # stone sill
        quad(a, c, lo, hi, -recess, GLASS, 0.9)
        m = (a + c) / 2
        quad(m - 0.04, m + 0.04, lo, hi, -recess + 0.04, FRAME)
        t = lo + (hi - lo) * 0.62
        quad(a, c, t - 0.04, t + 0.04, -recess + 0.05, FRAME)
    for (a, c, lo, hi, dd) in fronts:
        reveal(acc, fr, a, c, lo, hi, recess + dd, STONE, bottom=False)
        quad(a, c, lo, hi, -recess - dd, 'glass_curtain', 0.8)
        n = max(1, int(round((c - a) / 1.3)))
        for k in range(1, n):
            uu = a + (c - a) * k / n
            quad(uu - 0.05, uu + 0.05, lo, hi, -recess - dd + 0.04, FRAME)
        quad(a, c, lo + 2.6, lo + 2.7, -recess - dd + 0.05, FRAME)
        if dd > 1.0:   # entry: stone lintel over the recess (lettered on the real buildings; no text here)
            fbox(acc, fr, a - 0.3, c + 0.3, hi, hi + 0.9, 0.06, 0.0, STONE)
    if cl:
        a, c, lo, hi = cl
        reveal(acc, fr, a, c, lo, hi, recess + 0.2, STONE)
        quad(a, c, lo, hi, -recess - 0.2, GLASS, 0.85)
        n = max(1, int(round((c - a) / 1.25)))
        for k in range(1, n):
            uu = a + (c - a) * k / n
            quad(uu - 0.06, uu + 0.06, lo, hi, -recess - 0.16, FRAME)
    if lg:
        a, c, lo, hi, c0, c1 = lg
        D = loggia_depth
        reveal(acc, fr, a, c, lo, hi, D, BRICK, left=not c0, right=not c1, bottom=False, ao=0.7)
        shape(acc, fr, rect_pts(a, c, lo, hi), w0=-D, mat=BRICK, ao=0.65)
        for e in _centres(a, c, 4.2, 0.6, 2.2):
            shape(acc, fr, rect_pts(e - 1.1, e + 1.1, lo, lo + 3.0), w0=-D + 0.02, mat='glass_curtain', ao=0.7)
        # round brick columns standing in the opening, stone base and capital; one at a vertex shared with
        # the previous loggia edge
        nc = max(1, int(round((c - a) / col_bay)))
        us = [a + (c - a) * k / nc for k in range(1, nc)] + ([a] if c0 else [])
        for uu in us:
            p = fr.P(uu, 0, -0.8)
            prism(acc, geom.ngon(p.x, p.y, col_r, 10), lo, hi - 0.35, BRICK, top=False)
            prism(acc, geom.ngon(p.x, p.y, col_r + 0.08, 10), lo, lo + 0.45, STONE, top=True)
            prism(acc, geom.ngon(p.x, p.y, col_r + 0.1, 10), hi - 0.35, hi, STONE, top=False)
        # stone lintel (carries the hall's name on the real building; no lettering here)
        fbox(acc, fr, u0, u1, hi, hi + 0.9, 0.08, 0.0, STONE)
    b._note_frame(fr)


# ---------------------------------------------------------------------------------------- whole hall
def hall(b, poly, floors, z_eave, z_top=None, z0=None, loggia_edges=(), plain_edges=(), skip=(), entries=None,
         ground=None, paired=(), base_top=None, skirt=1.6, overhang=1.0, parapet=0.0, bay=3.4, clerestory=True,
         acc=None):
    """A complete Anderson hall over `poly` (CCW Blender XY) and returns the CCW polygon:
    walls (see wall()) on every edge from z0 (default ground_drop) to z_eave; a striped stone plinth to
    base_top (default floors[0] + 0.9); at each upper floor line a deep stone band and a thin one at
    window-head level; then either (skirt > 0) a clerestory strip under a thin metal roof projecting
    `overhang` whose low-pitched skirt rises `skirt` metres inward to the flat roof well at z_top, or
    (skirt = 0) a brick parapet `parapet` high with a stone coping round a flat roof.
    loggia_edges / plain_edges / skip / paired: edge indices; entries {edge: [u...]}; ground {edge: kind}."""
    acc = b.B if acc is None else acc
    P = geom.ccw(poly)
    z0 = mk.ground_drop(b) if z0 is None else z0
    entries = entries or {}
    ground = ground or {}
    n = len(P)
    cl = (z_eave - 2.3, z_eave - 0.55) if (clerestory and skirt > 0) else None
    for i in range(n):
        if i in skip:
            continue
        p0, p1 = P[i], P[(i + 1) % n]
        Ln = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        if Ln < 0.05:
            continue
        fr = Frame(p0, p1)
        if i in plain_edges or Ln < 2.4:
            shape(acc, fr, rect_pts(0, Ln, z0, z_eave), w0=0.0, mat=BRICK)
            b._note_frame(fr)
            continue
        lg = ((i - 1) % n in loggia_edges, (i + 1) % n in loggia_edges) if i in loggia_edges else False
        wall(b, fr, 0.0, Ln, z0, z_eave, floors, loggia=lg, entries=entries.get(i, ()),
             ground=ground.get(i, 'windows'), paired=(i in paired), bay=bay, clerestory=cl, acc=acc)
    bt = floors[0] + 0.9 if base_top is None else base_top
    open_e = set(loggia_edges) | {i for i in entries if entries[i]} | {i for i, k in ground.items() if k == 'glass'}
    closed = [i for i in range(n) if i not in open_e and i not in skip]
    if bt > z0 + 0.1:
        ring_band(acc, P, 0.04, z0, bt, STONE, edges=closed)
    if floors[0] > z0 + 0.1:
        ring_band(acc, P, 0.04, z0, floors[0], STONE, edges=[i for i in open_e if i not in skip])
    for f in floors[1:]:
        if f < z_eave - 2.0:
            ring_band(acc, P, 0.06, f - 0.3, f + 0.45, STONE)
            if f + 2.95 < (cl[0] if cl else z_eave) - 0.3:
                ring_band(acc, P, 0.04, f + 2.8, f + 2.95, STONE)
    if skirt > 0:
        zt = z_top if z_top is not None else z_eave + 2.0
        eave = mk.offset(P, overhang)
        inner = mk.offset(P, -skirt)
        ring_band(acc, eave, 0.0, z_eave - 0.25, z_eave, METAL)   # fascia
        _soffit(acc, P, eave, z_eave - 0.25)
        geom.frustum(acc, eave, z_eave, inner, zt, METAL)
        b.flat_roof(inner, zt, mat='flatroof')
    else:
        if parapet > 0:
            for i in range(n):
                if i in skip:
                    continue
                p0, p1 = P[i], P[(i + 1) % n]
                if math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 0.05:
                    continue
                fr = Frame(p0, p1)
                shape(acc, fr, rect_pts(0, fr.L, z_eave, z_eave + parapet), w0=0.0, mat=BRICK)
            mk.parapet_ring(acc, P, z_eave, parapet, 0.3, BRICK, STONE, 0.15, outer=False)
            ring_band(acc, P, 0.1, z_eave + parapet - 0.45, z_eave + parapet, STONE)
        b.flat_roof(P, z_eave, mat='flatroof')
    return P


def _soffit(acc, P, O, z):
    n = len(P)
    for i in range(n):
        a, c = P[i], P[(i + 1) % n]
        oa, oc = O[i], O[(i + 1) % n]
        acc.oface([(a[0], a[1], z), (c[0], c[1], z), (oc[0], oc[1], z), (oa[0], oa[1], z)], 'soffit', (0, 0, -1),
                  geom.AO_SOFFIT)


def pyramid(b, poly, z0, h, acc=None):
    """A small brick pyramid roof (the halls' courtyard-corner lanterns): brick walls from z0 - 0.1 to
    z0 + 0.8, a stone cap course, then a brick-clad pyramid h tall."""
    acc = b.B if acc is None else acc
    P = geom.ccw(poly)
    prism(acc, P, z0 - 0.3, z0 + 0.8, BRICK, top=False)
    ring_band(acc, P, 0.12, z0 + 0.8, z0 + 1.1, STONE)
    geom.pyramid(acc, P, z0 + 1.1, z0 + 1.1 + h, BROOF)


def bridge(b, edges, z_deck, z_roof, floors=(), bay=2.4, win_h=2.4, acc=None):
    """Enclosed brick bridge over a walkway: the long walls (edges as (p0, p1) pairs, outside to the
    right) in brick with tall paired windows per storey (floors: local floor levels on the bridge), a
    deep stone band at the deck and a stone coping; the soffit over the passage in stone."""
    acc = b.B if acc is None else acc
    for (p0, p1) in edges:
        fr = Frame(p0, p1)
        wall(b, fr, 0.0, fr.L, z_deck, z_roof, [z_deck] + list(floors), bay=bay, win_w=1.2, win_h=win_h, sill=0.9,
             ground='plain', margin=0.5, acc=acc)
        fbox(acc, fr, 0.0, fr.L, z_deck - 0.8, z_deck + 0.4, 0.1, 0.0, STONE)
        fbox(acc, fr, 0.0, fr.L, z_roof - 0.5, z_roof, 0.15, 0.0, STONE)


def clip_half(poly, a, b_, c):
    """The part of a polygon where a*x + b_*y <= c (Sutherland-Hodgman, one half-plane); CCW kept."""
    out = []
    n = len(poly)
    f = lambda p: a * p[0] + b_ * p[1] - c
    for i in range(n):
        p, q = poly[i], poly[(i + 1) % n]
        fp, fq = f(p), f(q)
        if fp <= 0:
            out.append(tuple(p))
        if (fp < 0 < fq) or (fq < 0 < fp):
            t = fp / (fp - fq)
            out.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
    return geom.ccw(out)
