"""Shared vocabulary for the UCLA Anderson School of Management complex (Pei Cobb Freed & Partners,
1995; Marion Anderson Hall added 2018-19): one spec per OSM building (buildings/anderson_*.py), all
built from these helpers so the halls read as one complex.

What the complex is made of (Commons photos, see data/arch/anderson_*/refs/notes.json):
  * mostly blank rose-red brick walls striped with wide buff cast-stone bands: a deep band at every
    floor line and a thin one at window-head level; a 4 m plinth of alternating buff stone and brick
    stripes (~0.45 m stone at 0.7 m pitch);
  * few windows: isolated small square windows or groups of two at wide spacing on about half the
    storeys of the outer fronts; on the courtyard arcs one row of small squares under the clerestory;
  * stepped massing on Gold and Entrepreneurs (podium, middle block, set-back top storey);
  * a top storey of continuous clerestory windows under a thin, near-flat grey-green metal
    cantilever (skirt 3 m deep rising 1 m to the roof well);
  * brick pyramids (~9 m square, 4.5 m tall) right behind the courtyard crest of the tall halls;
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
A_TALL_EAVE = 26.0      # tall halls: metal roof eave (lidar strips at 20.0-20.3 above Gold's ground)
A_TALL_TOP = 27.0       # tall halls: roof well behind a thin near-flat metal cantilever (lidar max 21.9 m
                        # above 124.6 m = A 27.9 includes plant; photos show a thin skirt, so rise 1.0 m)
A_PODIUM = 14.6         # Gold / Entrepreneurs: top of the banded two-storey podium (2007 photo)
A_MIDDLE = 22.0         # Gold / Entrepreneurs: top of the middle block (top-storey floor line)
COURT_C = (32.25, 312.9)  # round central courtyard: every hall's arc vertices fit this circle
COURT_R = 16.7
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


def wall(b, fr, u0, u1, z0, z1, floors, bay=6.5, win_w=1.3, win_h=1.7, sill=1.0, paired=False,
         win_floors=None, centres=None, loggia=False, loggia_h=4.4, loggia_depth=3.0, clerestory=None,
         cl_cont=(False, False), entries=(), ground='windows', margin=2.0, recess=0.25, acc=None):
    """One Anderson wall face from z0 to z1 (local), u0..u1 along fr.
    floors: local floor levels (floors[0] = ground storey). Windows (win_w x win_h, sill above the
    floor line) on the upper floors whose index is in win_floors (None: all), at `centres` (u values)
    or one per `bay`; paired=True puts two lights 0.5 m apart at each centre.
    ground: 'windows' | 'plain' | 'glass' (shopfront glazing between brick piers) for floors[0], or
    loggia=(cont_start, cont_end): an opening loggia_h tall, loggia_depth deep to a glazed back wall,
    under a stone lintel (columns are placed by hall(), which knows the whole arc); cont_* = the
    loggia continues on the neighbouring edge (no end jamb). clerestory: (zlo, zhi) window strip,
    cl_cont as for the loggia. entries: u centres of 4 m deep-recessed glazed entries."""
    acc = b.B if acc is None else acc
    L = u1 - u0
    holes, fronts = [], []
    if centres is None:
        cs = _centres(u0, u1, bay, margin, win_w * (2.4 if paired else 1))
    else:
        cs = [c for c in centres if u0 + win_w / 2 + 0.2 < c < u1 - win_w / 2 - 0.2]
    f0 = floors[0]
    for j, f in enumerate(floors):
        if j == 0 or (win_floors is not None and j not in win_floors):
            continue
        lo, hi = f + sill, f + sill + win_h
        if lo < z0 + 0.3 or hi > z1 - 0.3 or (clerestory and hi > clerestory[0] - 0.2):
            continue
        for c in cs:
            if paired:
                for sg in (-1, 1):
                    m = c + sg * (win_w / 2 + 0.25)
                    holes.append((m - win_w / 2, m + win_w / 2, lo, hi))
            else:
                holes.append((c - win_w / 2, c + win_w / 2, lo, hi))
    g_lo = max(f0, z0 + 0.02)
    spans = []           # (a, c, lo, hi) wide openings that split the face into horizontal bands
    lg = None
    if loggia and L > 0.3 and f0 + loggia_h < z1 - 0.5 and f0 + loggia_h > z0 + 1.0:
        c0, c1 = loggia if isinstance(loggia, tuple) else (False, False)
        lg = (u0 + (0.0 if c0 else 0.7), u1 - (0.0 if c1 else 0.7), g_lo, f0 + loggia_h, c0, c1)
        spans.append(lg[:4])
    elif ground == 'windows' and len(floors) > 1 and (win_floors is None or 0 in win_floors or True):
        lo, hi = f0 + 1.0, min(floors[1] - 1.0, f0 + 3.4)
        if hi - lo > 0.8 and lo > z0 + 0.3 and hi < z1 - 0.3:
            for c in cs:
                if any(abs(c - e) < 3.0 for e in entries):
                    continue
                holes.append((c - win_w / 2, c + win_w / 2, lo, hi))
    elif ground == 'glass' and len(floors) > 1 and floors[1] - 0.9 < z1:
        for c in _centres(u0, u1, 3.4, 1.1, 1.0):
            fronts.append((c - 1.25, c + 1.25, g_lo, min(floors[1] - 0.9, f0 + 3.6), 0.3))
    if lg is None and f0 + 3.6 < z1 and f0 > z0 - 0.5:
        for e in entries:
            a, c = max(u0 + 0.4, e - 2.0), min(u1 - 0.4, e + 2.0)
            if c - a > 1.2:
                fronts = [fr_ for fr_ in fronts if fr_[1] < a or fr_[0] > c]
                fronts.append((a, c, g_lo, f0 + 3.6, 1.6))
    cl = None
    if clerestory and L > 0.3:
        cl = (u0 + (0.0 if cl_cont[0] else 0.35), u1 - (0.0 if cl_cont[1] else 0.35), clerestory[0], clerestory[1])
        if cl[1] - cl[0] > 0.2:
            spans.append(cl)
        else:
            cl = None

    def quad(a, c, lo, hi, w, mat, ao=1.0):
        shape(acc, fr, rect_pts(a, c, lo, hi), w0=w, mat=mat, ao=ao)

    # face: solid bands between the wide spans (with the punched holes), end pieces beside the spans
    small = holes + [f[:4] for f in fronts]
    cuts = sorted(spans, key=lambda t: t[2])
    zb = z0
    for (a, c, lo, hi) in cuts + [(None, None, z1, z1)]:
        if lo > zb + 1e-3:
            hs = [h for h in small if h[2] >= zb - 1e-6 and h[3] <= lo + 1e-6]
            shape(acc, fr, rect_pts(u0, u1, zb, lo), holes=[rect_pts(*h) for h in hs], w0=0.0, mat=BRICK)
        if a is not None:
            if a > u0 + 0.01:
                quad(u0, a, lo, hi, 0.0, BRICK)
            if c < u1 - 0.01:
                quad(c, u1, lo, hi, 0.0, BRICK)
            zb = hi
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
        reveal(acc, fr, a, c, lo, hi, recess + 0.2, STONE, left=not cl_cont[0], right=not cl_cont[1])
        quad(a, c, lo, hi, -recess - 0.2, GLASS, 0.85)
        n = max(1, int(round((c - a) / 1.25)))
        for k in range(0 if cl_cont[0] else 1, n):
            uu = a + (c - a) * k / n
            quad(uu - 0.06, uu + 0.06, lo, hi, -recess - 0.16, FRAME)
    if lg:
        a, c, lo, hi, c0, c1 = lg
        D = loggia_depth
        reveal(acc, fr, a, c, lo, hi, D, BRICK, left=not c0, right=not c1, bottom=False, ao=0.7)
        quad(a, c, lo, hi, -D, BRICK, 0.65)
        if c - a > 2.0:
            m = (a + c) / 2
            quad(m - 0.9, m + 0.9, lo, lo + 3.0, -D + 0.02, 'glass_curtain', 0.7)
        fbox(acc, fr, u0, u1, hi, hi + 0.9, 0.08, 0.0, STONE)     # stone lintel (lettered on the real halls)
    b._note_frame(fr)


# ---------------------------------------------------------------------------------------- courtyard / setbacks
def on_court(p, tol=0.5):
    return abs(math.hypot(p[0] - COURT_C[0], p[1] - COURT_C[1]) - COURT_R) < tol


def court_arc(poly, chord=2.2, tol=0.5):
    """Replace every run of >= 3 consecutive vertices lying on the courtyard circle by points on the
    circle at ~`chord` spacing (the OSM arcs are 4-5 m facets)."""
    P = geom.ccw(poly)
    n = len(P)
    on = [on_court(p, tol) for p in P]
    if sum(on) < 3 or all(on):
        return P
    k0 = next(i for i in range(n) if not on[i])
    order = [(k0 + i) % n for i in range(n)]
    out, run = [], []

    def flush():
        if len(run) >= 3:
            a0 = math.atan2(run[0][1] - COURT_C[1], run[0][0] - COURT_C[0])
            a1 = math.atan2(run[-1][1] - COURT_C[1], run[-1][0] - COURT_C[0])
            mid = math.atan2(run[len(run) // 2][1] - COURT_C[1], run[len(run) // 2][0] - COURT_C[0])
            da = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
            dm = (mid - a0 + math.pi) % (2 * math.pi) - math.pi
            if dm * da < 0:          # took the long way round
                da = da - math.copysign(2 * math.pi, da)
            m = max(2, int(round(abs(da) * COURT_R / chord)))
            out.append(run[0])
            for k in range(1, m):
                t = a0 + da * k / m
                out.append((COURT_C[0] + COURT_R * math.cos(t), COURT_C[1] + COURT_R * math.sin(t)))
            out.append(run[-1])
        else:
            out.extend(run)
        run.clear()

    for i in order:
        if on[i]:
            run.append(P[i])
        else:
            flush()
            out.append(P[i])
    flush()
    return geom.ccw(out)


def inset(poly, cuts):
    """Clip a CCW polygon by moving chosen walls inward: cuts = [(p0, p1, d), ...] where p0->p1 is the
    original wall (CCW, outside on the right) and d the setback in metres."""
    P = geom.ccw(poly)
    for (p0, p1, d) in cuts:
        dx, dy = p1[0] - p0[0], p1[1] - p0[1]
        Ln = math.hypot(dx, dy)
        nx, ny = dy / Ln, -dx / Ln
        P = clip_half(P, nx, ny, nx * p0[0] + ny * p0[1] - d)
    return P


# ---------------------------------------------------------------------------------------- whole hall
def _resolve(spec, i, p0, p1):
    if spec is None:
        return None
    if callable(spec):
        return spec(i, p0, p1)
    if isinstance(spec, dict):
        return spec.get(i)
    return i in spec


def _entry_us(entry_pts, p0, p1):
    """u positions on wall p0->p1 of the entry points lying within 1.2 m of it."""
    out = []
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dy)
    for (x, y) in entry_pts:
        u = ((x - p0[0]) * dx + (y - p0[1]) * dy) / L
        w = abs((x - p0[0]) * dy - (y - p0[1]) * dx) / L
        if -0.5 < u < L + 0.5 and w < 1.2:
            out.append(min(max(u, 2.4), L - 2.4))
    return out


def hall(b, poly, floors, z_eave, z_top=None, z0=None, loggia_edges=(), plain_edges=(), skip=(), entries=None,
         entry_pts=(), ground=None, paired=(), win_floors=(1, 3), bay=6.5, win_w=1.3, win_h=1.7, stripes=None,
         base_top=None, skirt=3.0, overhang=1.0, parapet=0.0, clerestory=True, court=True, columns=True,
         arc_win=True, arc_j=None, coping=True, acc=None):
    """One Anderson block over `poly` (CCW Blender XY) from z0 (default ground_drop) to z_eave; returns
    the CCW polygon. Call it several times on inset polygons for stepped massing (z0 = the block below's
    top: no plinth, stripes or loggia then).
    Walls (see wall()): windows on the upper floors in win_floors (indices into floors; None = every
    floor), one (or a pair, `paired` edges) per `bay`; courtyard-arc edges (court=True: both ends on
    the courtyard circle) get the loggia on the ground storey with paired round brick columns, blank
    banded storeys, and one row of small square windows on every second chord on the highest window
    floor below the clerestory (arc_win). Bands: striped buff stone / brick plinth (0.45 m stone at 0.7 m
    pitch to floors[0] + 4 m) on walls without openings at the ground (stripes=None: when z0 is at the
    ground), a deep stone band at each upper floor line and a thin one at window-head level. Top:
    skirt > 0: clerestory under a thin metal cantilever `overhang` out whose near-flat skirt rises to
    z_top over `skirt` metres; skirt = 0: brick parapet (`parapet` m, stone coping) round a flat roof.
    Edge selectors (loggia_edges, plain_edges, skip, paired, ground, entries) take index lists/dicts
    or functions (i, p0, p1) -> value; entry_pts: Blender XY points of entries (any wall within 1.2 m)."""
    acc = b.B if acc is None else acc
    P = geom.ccw(poly)
    zg = mk.ground_drop(b)
    z0 = zg if z0 is None else z0
    at_ground = z0 <= floors[0] + 0.5
    stripes = at_ground if stripes is None else stripes
    entries = entries or {}
    ground = ground or {}
    n = len(P)
    cl = (z_eave - 2.3, z_eave - 0.55) if (clerestory and skirt > 0) else None
    E = [(P[i], P[(i + 1) % n]) for i in range(n)]
    arc = [court and on_court(p0) and on_court(p1) and math.dist(p0, p1) < 3.5 for (p0, p1) in E]
    lg_e = [arc[i] or bool(_resolve(loggia_edges, i, *E[i])) for i in range(n)]
    # highest window floor below the clerestory
    top_j = arc_j if arc_j is not None else max(
        [j for j, f in enumerate(floors) if j > 0 and (cl is None or f + 1.0 + 1.1 < cl[0] - 0.2)] or [0])
    open_e, k_arc, ent_only = set(), 0, {}
    for i in range(n):
        p0, p1 = E[i]
        Ln = math.dist(p0, p1)
        if _resolve(skip, i, p0, p1) or Ln < 0.05:
            continue
        fr = Frame(p0, p1)
        ent = list(_resolve(entries, i, p0, p1) or []) if not callable(entries) or True else []
        ent += _entry_us(entry_pts, p0, p1)
        gk = _resolve(ground, i, p0, p1) or 'windows'
        if lg_e[i] or ent or gk == 'glass':
            open_e.add(i)
        if ent and not lg_e[i] and gk != 'glass':
            ent_only[i] = ent
            if stripes and gk == 'windows':
                gk = 'plain'
        if _resolve(plain_edges, i, p0, p1) or (Ln < 2.4 and not arc[i]):
            shape(acc, fr, rect_pts(0, Ln, z0, z_eave), w0=0.0, mat=BRICK)
            b._note_frame(fr)
            continue
        cont = (arc[(i - 1) % n], arc[(i + 1) % n]) if arc[i] else (False, False)
        lg = ((lg_e[(i - 1) % n], lg_e[(i + 1) % n]) if lg_e[i] else False)
        if stripes and i not in open_e and gk == 'windows':
            gk = 'plain'                       # striped plinth: blank ground storey
        if arc[i]:
            k_arc += 1
            wall(b, fr, 0.0, Ln, z0, z_eave, floors, loggia=lg, win_floors=(top_j,), win_w=1.1, win_h=1.1,
                 sill=1.3, centres=([Ln / 2] if (arc_win and k_arc % 2 == 0) else []), clerestory=cl,
                 cl_cont=cont, ground='plain', acc=acc)
        else:
            wall(b, fr, 0.0, Ln, z0, z_eave, floors, loggia=lg, entries=ent, ground=gk, win_floors=win_floors,
                 paired=bool(_resolve(paired, i, p0, p1)), bay=bay, win_w=win_w, win_h=win_h, clerestory=cl,
                 acc=acc)
    closed = [i for i in range(n) if i not in open_e and not _resolve(skip, i, *E[i])]
    if at_ground:
        if stripes:
            z = z0
            while z < floors[0] + 4.0 - 0.2:
                zt_ = min(z + 0.45, floors[0] + 4.0)
                ring_band(acc, P, 0.04, z, zt_, STONE, edges=closed)
                for i, ent in ent_only.items():       # stripes either side of the entries
                    fr = Frame(*E[i])
                    cuts = sorted((max(0.0, e - 2.4), min(fr.L, e + 2.4)) for e in ent)
                    a = 0.0
                    for (c0, c1) in cuts + [(fr.L, fr.L)]:
                        if c0 > a + 0.05:
                            fbox(acc, fr, a, c0, z, zt_, 0.04, 0.0, STONE)
                        a = max(a, c1)
                z += 0.7
        else:
            bt = floors[0] + 0.9 if base_top is None else base_top
            if bt > z0 + 0.1:
                ring_band(acc, P, 0.04, z0, bt, STONE, edges=closed)
        if floors[0] > z0 + 0.1:
            ring_band(acc, P, 0.04, z0, floors[0], STONE, edges=[i for i in open_e if i not in ent_only or not stripes])
        if columns:
            _arc_columns(acc, P, arc, floors[0], floors[0] + 4.4)
    for f in floors[1:]:
        if z0 + 0.3 < f < z_eave - 2.0 and (not stripes or f > floors[0] + 4.2):
            ring_band(acc, P, 0.06, f - 0.3, f + 0.45, STONE)
            if f + 2.95 < (cl[0] if cl else z_eave) - 0.3:
                ring_band(acc, P, 0.04, f + 2.8, f + 2.95, STONE)
    if skirt > 0:
        zt = z_top if z_top is not None else z_eave + 1.0
        eave = mk.offset(P, overhang)
        inner = mk.offset(P, -skirt)
        ring_band(acc, eave, 0.0, z_eave - 0.25, z_eave, METAL)   # fascia
        _soffit(acc, P, eave, z_eave - 0.25)
        geom.frustum(acc, eave, z_eave, inner, zt, METAL)
        b.flat_roof(inner, zt, mat='flatroof')
    else:
        if parapet > 0:
            for i in range(n):
                p0, p1 = E[i]
                if _resolve(skip, i, p0, p1) or math.dist(p0, p1) < 0.05:
                    continue
                fr = Frame(p0, p1)
                shape(acc, fr, rect_pts(0, fr.L, z_eave, z_eave + parapet), w0=0.0, mat=BRICK)
            mk.parapet_ring(acc, P, z_eave, parapet, 0.3, BRICK, STONE, 0.15, outer=False)
            ring_band(acc, P, 0.1, z_eave + parapet - 0.45, z_eave + parapet, STONE)
        elif coping:
            ring_band(acc, P, 0.1, z_eave - 0.45, z_eave, STONE)
        b.flat_roof(P, z_eave, mat='flatroof')
    return P


def _arc_columns(acc, P, arc, lo, hi, pitch=5.0, half=0.55, r=0.38, back=0.8):
    """Paired round brick columns (stone base and capital) in the courtyard loggias: pairs every `pitch`
    metres along each run of arc edges, +-`half` about each centre, `back` m inside the wall line."""
    n = len(P)
    runs, cur = [], []
    start = next((i for i in range(n) if not arc[i]), None)
    if start is None:
        return
    for k in range(1, n + 1):
        i = (start + k) % n
        if arc[i]:
            cur.append(i)
        elif cur:
            runs.append(cur); cur = []
    if cur:
        runs.append(cur)
    for run in runs:
        a0 = math.atan2(P[run[0]][1] - COURT_C[1], P[run[0]][0] - COURT_C[0])
        e = P[(run[-1] + 1) % n]
        a1 = math.atan2(e[1] - COURT_C[1], e[0] - COURT_C[0])
        da = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        length = abs(da) * COURT_R
        m = max(1, int(round((length - 2.0) / pitch)))
        step = (length - 2.0) / m
        Rc = COURT_R + back
        for k in range(m + 1):
            s = 1.0 + step * k
            for off in (-half, half):
                t = a0 + math.copysign((s + off) / COURT_R, da)
                x, y = COURT_C[0] + Rc * math.cos(t), COURT_C[1] + Rc * math.sin(t)
                prism(acc, geom.ngon(x, y, r, 10), lo, hi - 0.35, BRICK, top=False)
                prism(acc, geom.ngon(x, y, r + 0.08, 10), lo, lo + 0.45, STONE, top=True)
                prism(acc, geom.ngon(x, y, r + 0.1, 10), hi - 0.35, hi, STONE, top=False)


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


def crest_pyramid(b, cx, cy, z0, size=9.0, h=4.5, acc=None):
    """The brick pyramid right behind a hall's courtyard crest: `size` square, h tall, turned to face
    the courtyard centre, on the roof well at z0."""
    ang = math.degrees(math.atan2(cy - COURT_C[1], cx - COURT_C[0]))
    pyramid(b, mk.orect(cx, cy, size, size, ang), z0, h - 1.1, acc=acc)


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
