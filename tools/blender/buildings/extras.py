"""Elements the campus buildings need that ucla_arch doesn't have yet (kit gaps, written spec-side so
they can be upstreamed as-is). Import from a spec with:

    import os, sys; sys.path.insert(0, os.path.dirname(__file__)); from extras import *
"""

import math

from ucla_arch import Custom, Win
from ucla_arch import geom
from ucla_arch.geom import circle_pts, fbox


def pairs(kind, w, v, gap, **kw):
    """Two windows per bay, `gap` apart centre to centre (bifora / paired sash)."""
    return [Win(w, v[0], v[1], kind=kind, du=s * gap / 2, **kw) for s in (-1, 1)]


def giant_arches(v_spring, r, width=0.42, medallion=0.34, at=None, mats=('stone', 'brick'), proj=0.09):
    """Relieving arch in relief over each bay (or at u in `at`): alternating voussoirs from
    v_spring, inner radius r, plus an optional round stone medallion with a star in the tympanum."""
    def fn(ctx):
        for c in (at if at is not None else ctx.centers):
            n = 13
            for k in range(n):
                geom.ring(ctx.acc, ctx.fr, c, v_spring, r, r + width, proj, 0.0, mat=mats[k % 2], seg=1,
                          a0=math.pi * k / n, a1=math.pi * (k + 1) / n)
            if medallion:
                vm = v_spring + r * 0.62
                geom.shape(ctx.acc, ctx.fr, circle_pts(c, vm, medallion, 20), w0=0.06, mat='stone', outer_sides=True)
                geom.ring(ctx.acc, ctx.fr, c, vm, medallion * 0.8, medallion, 0.11, 0.06, seg=20)
                geom.star(ctx.acc, ctx.fr, c, vm, medallion * 0.75, w=0.1)
    return Custom(fn)


def diamond_panels(v0, v1, dus=(-0.75, 0.75), w=1.1, skip=None, field='brick', mat='stone'):
    """A panel per window (bay centre + du) holding three lozenges in relief."""
    def fn(ctx):
        h = v1 - v0
        for c in ctx.centers:
            if skip is not None and abs(c - skip) < 1:
                continue
            for du in dus:
                u = c + du
                fbox(ctx.acc, ctx.fr, u - w / 2, u + w / 2, v0, v1, 0.02, 0.0, field)
                for k in (-1, 0, 1):
                    uc = u + k * w / 3
                    pts = [(uc, v0 + 0.06), (uc + w / 6 - 0.03, v0 + h / 2), (uc, v1 - 0.06), (uc - w / 6 + 0.03, v0 + h / 2)]
                    geom.shape(ctx.acc, ctx.fr, pts, w0=0.05, mat=mat, outer_sides=True)
    return Custom(fn)


def zigzag(v0, v1, tooth=0.4, mat='stone', proj=0.06):
    """Sawtooth (zig-zag) frieze in relief, with a fillet along its top."""
    def fn(ctx):
        n = max(1, int(ctx.L / tooth))
        t = ctx.L / n
        for k in range(n):
            geom.shape(ctx.acc, ctx.fr, [(k * t, v1), (k * t + t / 2, v0), ((k + 1) * t, v1)], w0=proj, mat=mat, outer_sides=True)
        fbox(ctx.acc, ctx.fr, 0, ctx.L, v1, v1 + 0.08, proj, 0.0, mat)
    return Custom(fn)


def crenellation(v0, v1, merlon=1.6, crenel=0.6, thick=0.45, mat='brick', cap='stone', u0=0.0, u1=None):
    """Merlons standing on a parapet top at v0, up to v1, with stone caps. Solid blocks, full
    thickness (front face on the wall plane, `thick` deep)."""
    def fn(ctx):
        a, z = u0, (ctx.L if u1 is None else u1)
        n = max(1, round((z - a + crenel) / (merlon + crenel)))
        m = (z - a + crenel) / n - crenel  # stretch merlons so both ends finish on one
        for k in range(n):
            s = a + k * (m + crenel)
            fbox(ctx.acc, ctx.fr, s, s + m, v0, v1 - 0.1, 0.0, -thick, mat)
            fbox(ctx.acc, ctx.fr, s - 0.04, s + m + 0.04, v1 - 0.1, v1, 0.05, -thick - 0.05, cap)
    return Custom(fn)


def door_notch(L, door, split, v_door):
    """Outline of the Wall below `split` (e.g. the plinth) with a notch from v_door up, so a door in
    the Wall above can run down through the boundary (pair with notched_band for the upper Wall)."""
    if not door or L is None:
        return None
    a, b = door['u'] - door['w'] / 2, door['u'] + door['w'] / 2
    return [(0, 0), (L, 0), (L, split), (b, split), (b, v_door), (a, v_door), (a, split), (0, split)]


def notched_band(L, v0, v1, door, v_door):
    """Outline of a band v0..v1 with a notch down to v_door under a door (pairs with door_notch)."""
    if not door or L is None:
        return None
    a, b = door['u'] - door['w'] / 2, door['u'] + door['w'] / 2
    return [(0, v0), (a, v0), (a, v_door), (b, v_door), (b, v0), (L, v0), (L, v1), (0, v1)]
