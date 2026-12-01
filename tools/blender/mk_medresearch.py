"""Shared helpers for the south-campus medical / research group (UCLA Medical Plaza 100/200/300,
CNSI, Gonda, MacDonald, Neuroscience Research Building, Biomedical Sciences Research Building).

The idea: a building is a set of ground-up CELLS (disjoint polygons, usually the OSM footprint
clipped by axis-aligned rectangles, each with its own roof height from the lidar summary) plus
optional UPPER volumes standing on a roof (penthouses, upper floors set back). For each cell edge
the wall is built only where it is exposed: where the neighbouring cell is lower the wall starts at
the neighbour's roof, where it is taller (or equal) nothing is built. Parapets follow the same rule.

    import mk_medresearch as mr
    cells = [mr.Cell('main', mr.clip_rect(P, -190, -140, -640, -570), 30.0, skin=..., parapet=1.0), ...]
    mr.massing(b, cells, z0)
"""

import math

from ucla_arch import geom
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism

import modernkit as mk


# ------------------------------------------------------------------------------------------ polygons

def clip_half(poly, axis, val, keep_greater):
    out = []
    n = len(poly)
    for i in range(n):
        a, c = poly[i], poly[(i + 1) % n]
        ina = (a[axis] >= val) if keep_greater else (a[axis] <= val)
        inc = (c[axis] >= val) if keep_greater else (c[axis] <= val)
        if ina:
            out.append(a)
        if ina != inc:
            t = (val - a[axis]) / (c[axis] - a[axis])
            out.append((a[0] + t * (c[0] - a[0]), a[1] + t * (c[1] - a[1])))
    return out


def _dedupe(P, eps=0.05):
    out = []
    for p in P:
        if not out or math.dist(p, out[-1]) > eps:
            out.append((round(p[0], 3), round(p[1], 3)))
    if len(out) > 1 and math.dist(out[0], out[-1]) <= eps:
        out.pop()
    # drop collinear points
    k = 0
    while len(out) > 3 and k < len(out):
        a, p, c = out[k - 1], out[k], out[(k + 1) % len(out)]
        cr = (p[0] - a[0]) * (c[1] - p[1]) - (p[1] - a[1]) * (c[0] - p[0])
        if abs(cr) < 1e-3 * max(1.0, math.dist(a, c)):
            out.pop(k)
        else:
            k += 1
    return out


def clip_rect(poly, x0, x1, y0, y1):
    """The part of a polygon inside an axis-aligned rectangle (convex clip, Sutherland-Hodgman)."""
    P = list(poly)
    for axis, val, g in ((0, x0, True), (0, x1, False), (1, y0, True), (1, y1, False)):
        if not P:
            return []
        P = clip_half(P, axis, val, g)
    P = _dedupe(P)
    return geom.ccw(P) if len(P) >= 3 and abs(mk.area(P)) > 0.5 else []


def inside(poly, x, y):
    c = False
    n = len(poly)
    for i in range(n):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            c = not c
    return c


# ------------------------------------------------------------------------------------------ massing

class Cell:
    """A ground-up part: poly (Blender XY), roof top z, skin (a modernkit skin, or fn(i, fr, L) ->
    skin), parapet height above the roof (0 = none), parapet material, open=True for a void (no
    walls, no roof: courtyards, open-air plazas under a bridge)."""

    def __init__(self, name, poly, top, skin='precast', parapet=0.0, pmat=None, coping='alum',
                 roof_mat='flatroof', open=False, z0=None, cap=None):
        self.name, self.poly, self.top, self.skin = name, geom.ccw(poly) if poly else [], top, skin
        self.parapet, self.pmat, self.coping, self.roof_mat = parapet, pmat, coping, roof_mat
        self.open, self.z0, self.cap = open, z0, cap


def _neighbour_top(cells, me, x, y):
    for c in cells:
        if c is not me and c.poly and inside(c.poly, x, y):
            return -999.0 if c.open else c.top
    return None


def massing(b, cells, z0, acc=None, step=1.0, probe=0.3):
    """Build every cell: exposed walls (skins), flat roofs, parapets on exposed edges. Returns the
    list of (cell, i, Frame, u0, u1, v0) wall runs that were built."""
    acc = b.B if acc is None else acc
    runs = []
    for c in cells:
        if c.open or not c.poly:
            continue
        P = c.poly
        base = z0 if c.z0 is None else c.z0
        for i in range(len(P)):
            p0, p1 = P[i], P[(i + 1) % len(P)]
            L = math.dist(p0, p1)
            if L < 0.05:
                continue
            fr = Frame(p0, p1)
            n = max(1, int(round(L / step)))
            states = []
            for k in range(n):
                u = (k + 0.5) * L / n
                q = fr.P(u, 0, probe)
                nt = _neighbour_top(cells, c, q.x, q.y)
                if nt is None:
                    states.append(base)
                elif nt >= c.top - 0.05:
                    states.append(None)
                else:
                    states.append(max(base, nt))
            # group runs
            k = 0
            while k < n:
                s = states[k]
                j = k
                while j + 1 < n and states[j + 1] == s:
                    j += 1
                u0, u1 = k * L / n, (j + 1) * L / n
                if s is not None and c.top - s > 0.05:
                    sk = c.skin(i, fr, L) if callable(c.skin) and getattr(c.skin, '_edgefn', False) else c.skin
                    mk._as_skin(sk)(acc, fr, u0, u1, s, c.top)
                    if c.parapet > 0:
                        pm = c.pmat or (c.skin if isinstance(c.skin, str) else 'precast')
                        fbox(acc, fr, u0, u1, c.top, c.top + c.parapet, 0.0, -0.3, pm)
                        if c.coping:
                            fbox(acc, fr, u0, u1, c.top + c.parapet, c.top + c.parapet + 0.08, 0.05, -0.35, c.coping)
                    if c.cap:
                        h, proj, mat = c.cap
                        fbox(acc, fr, u0, u1, c.top, c.top + h, proj, -0.3, mat)
                    runs.append((c, i, fr, u0, u1, s))
                k = j + 1
            if acc is b.B:
                b._note_frame(fr)
        if acc is b.B:
            b.flat_roof(P, c.top, mat=c.roof_mat)
        else:
            prism(acc, P, c.top - 0.01, c.top, c.roof_mat)
    return runs


def edgefn(fn):
    """Mark fn(i, fr, L) -> skin as a per-edge skin chooser for Cell(skin=...)."""
    fn._edgefn = True
    return fn


def facing(fr):
    """'N' | 'E' | 'S' | 'W': the compass side the wall's outside faces."""
    nx, ny = fr.n.x, fr.n.y
    if abs(nx) > abs(ny):
        return 'E' if nx > 0 else 'W'
    return 'N' if ny > 0 else 'S'


def roof_unit(b, x, y, sx, sy, z, h=1.6, mat='mech', ang=0.0):
    """A rooftop AC unit / small plant box."""
    P = mk.orect(x, y, sx, sy, ang)
    prism(b.B, P, z, z + h, mat, top=True)


def office_skin(mat, glass, z_first, ftf, n, ground=None, mull=1.5, sill=0.95, head=None, recess=0.15, top_band=None):
    """Medical-office / lab elevation: an optional ground-floor skin up to z_first, then n storeys of
    continuous ribbon windows (sill..head above each floor) between solid spandrels of mat."""
    fl = mk.floors(z_first, ftf, n, sill=sill, head=(ftf - 0.9) if head is None else head)
    up = mk.ribbon(mat, fl, glass=glass, recess=recess, mull=mull, margin=0.5)
    if ground is None:
        return up
    return mk.stack([(z_first, ground), (999, up)])
