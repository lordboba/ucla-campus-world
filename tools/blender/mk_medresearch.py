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
    """A part: poly (Blender XY), roof top z, skin (a modernkit skin, or an @edgefn fn(i, fr, L) ->
    skin), parapet height above the roof (0 = none), parapet material, open=True for a void.
    z0: bottom of the walls (default: the massing's z0, i.e. ground-up); a cell with z0 well above
    the ground is LIFTED (a bridge / block on piers) and gets a soffit (mat `soffit`) underneath.
    Cells may overlap in plan (e.g. a plinth under a lifted block): walls are built only where no
    other cell occupies the space just outside them."""

    def __init__(self, name, poly, top, skin='precast', parapet=0.0, pmat=None, coping='alum',
                 roof_mat='flatroof', open=False, z0=None, cap=None, soffit='soffit', roof=True):
        self.name, self.poly, self.top, self.skin = name, geom.ccw(poly) if poly else [], top, skin
        self.parapet, self.pmat, self.coping, self.roof_mat = parapet, pmat, coping, roof_mat
        self.open, self.z0, self.cap, self.soffit, self.roof = open, z0, cap, soffit, roof


def _subtract(iv, a, b):
    out = []
    for (lo, hi) in iv:
        if b <= lo + 0.05 or a >= hi - 0.05:
            out.append((lo, hi))
            continue
        if a > lo + 0.05:
            out.append((lo, a))
        if b < hi - 0.05:
            out.append((b, hi))
    return out


def _exposed(cells, me, base, x, y, z0):
    iv = [(base, me.top)]
    for c in cells:
        if c is me or c.open or not c.poly or not inside(c.poly, x, y):
            continue
        cz0 = z0 if c.z0 is None else c.z0
        iv = _subtract(iv, cz0, c.top)
    return tuple((round(a, 3), round(b, 3)) for a, b in iv)


def massing(b, cells, z0, acc=None, step=1.0, probe=0.3):
    """Build every cell: exposed wall intervals (skins), flat roofs, parapets where the wall top is
    exposed, soffits under lifted cells. Returns the list of (cell, i, Frame, u0, u1, v0, v1) runs."""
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
                q = fr.P((k + 0.5) * L / n, 0, probe)
                states.append(_exposed(cells, c, base, q.x, q.y, z0))
            k = 0
            while k < n:
                s = states[k]
                j = k
                while j + 1 < n and states[j + 1] == s:
                    j += 1
                u0, u1 = k * L / n, (j + 1) * L / n
                sk = c.skin(i, fr, L) if callable(c.skin) and getattr(c.skin, '_edgefn', False) else c.skin
                for (lo, hi) in s:
                    if hi - lo < 0.05:
                        continue
                    mk._as_skin(sk)(acc, fr, u0, u1, lo, hi)
                    runs.append((c, i, fr, u0, u1, lo, hi))
                    if abs(hi - c.top) < 0.01:
                        if c.parapet > 0:
                            pm = c.pmat or (c.skin if isinstance(c.skin, str) else 'precast')
                            fbox(acc, fr, u0, u1, c.top, c.top + c.parapet, 0.0, -0.3, pm)
                            if c.coping:
                                fbox(acc, fr, u0, u1, c.top + c.parapet, c.top + c.parapet + 0.08, 0.05, -0.35, c.coping)
                        if c.cap:
                            h, proj, mat = c.cap
                            fbox(acc, fr, u0, u1, c.top, c.top + h, proj, -0.3, mat)
                k = j + 1
            if acc is b.B:
                b._note_frame(fr)
        if c.roof:
            if acc is b.B:
                b.flat_roof(P, c.top, mat=c.roof_mat)
            else:
                prism(acc, P, c.top - 0.01, c.top, c.roof_mat)
        if c.z0 is not None and c.z0 > z0 + 0.5 and c.soffit:
            from mathutils import Vector, geometry
            for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in P]]):
                acc.oface([(P[k][0], P[k][1], c.z0) for k in t], c.soffit, (0, 0, -1), mk.AO_SOFFIT)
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


# ------------------------------------------------------------------------------------------ brick labs

def define_brick_materials():
    """mr_brick_diaper: the campus red brick with a diamond (diaper) pattern of lighter bricks, one
    diamond per 2.03 x 1.22 m tile (for the patterned bands of the Venturi Scott Brown labs)."""
    import numpy as np
    from ucla_arch import materials
    base = mk._brick_tex([(0.55, 0.24, 0.17), (0.60, 0.28, 0.19), (0.50, 0.21, 0.15), (0.58, 0.30, 0.22)], seed=9)

    def make():
        d = base()
        col = d['color']
        H, W = col.shape[:2]
        yy, xx = np.mgrid[0:H, 0:W]
        u = xx / W; v = yy / H
        dia = np.abs(u - 0.5) * 2 + np.abs(v - 0.5) * 2
        ring = (np.abs(dia - 0.75) < 0.09) | (dia < 0.12)
        light = np.array((0.80, 0.70, 0.55))
        col = np.where(ring[..., None], col * 0.35 + light[None, None, :] * 0.65, col)
        d['color'] = np.clip(col, 0, 1)
        return d
    materials.define('mr_brick_diaper', texture=make, tile=(2.032, 1.2192), rough=0.88, nstrength=1.2)


def brick_lab(mat, z_first, ftf, n, bay=3.2, win_w=1.9, sill=0.9, head=None, glass='glass_dark', ground=None,
              band='precast', band_h=0.35, margin=1.0, mull=None):
    """Brick lab elevation: punched windows (one per bay per storey) with precast sills, a
    projecting precast string course at every floor line, optional ground-floor skin."""
    fl = mk.floors(z_first, ftf, n, sill=sill, head=(ftf - 1.0) if head is None else head)
    wall = mk.punched(mat, fl, bay=bay, win_w=win_w, margin=margin, glass=glass, recess=0.25, sill_mat='precast',
                      mull=mull)

    def skin(acc, fr, u0, u1, v0, v1):
        if ground is not None and v0 < z_first - 0.05:
            mk._as_skin(ground)(acc, fr, u0, u1, v0, min(v1, z_first))
            v0 = min(v1, z_first)
        if v1 - v0 < 0.05:
            return
        wall(acc, fr, u0, u1, v0, v1)
        for k in range(n + 1):
            z = z_first + k * ftf
            if v0 + 0.1 < z < v1 - 0.1 and band:
                fbox(acc, fr, u0, u1, z - band_h / 2, z + band_h / 2, 0.08, 0.0, band)
    return skin


def clip_plane(poly, nx, ny, c, keep_le=True):
    """The part of a polygon where nx*x + ny*y <= c (or >= c with keep_le=False)."""
    s = 1.0 if keep_le else -1.0
    out = []
    P = list(poly)
    for i in range(len(P)):
        a, q = P[i], P[(i + 1) % len(P)]
        fa = s * (nx * a[0] + ny * a[1] - c); fq = s * (nx * q[0] + ny * q[1] - c)
        if fa <= 0:
            out.append(a)
        if (fa <= 0) != (fq <= 0):
            t = fa / (fa - fq)
            out.append((a[0] + t * (q[0] - a[0]), a[1] + t * (q[1] - a[1])))
    out = _dedupe(out)
    return geom.ccw(out) if len(out) >= 3 and abs(mk.area(out)) > 0.5 else []
