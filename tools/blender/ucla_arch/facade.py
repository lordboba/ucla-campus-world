"""Facades as stacks of registers: the campus Romanesque elevation, declaratively.

A facade is a wall Frame, a bay rhythm and a bottom-to-top list of registers:

    facade(b, b.edge(20), bays=6, registers=[
        Wall(0, 7.0, 'banded', per_bay=[Win(1.4, 3.2, 5.5, kind='rect', sill=True),
                                        Win(1.1, 0.45, 1.3, kind='rect', d=0.2)],
             extra=[Door(u=12.3)]),
        Course(7.0, 7.3),
        Arcade(7.3, 9.0),
        Course(9.0, 9.3),
        Wall(9.3, 17.95, 'brick', per_bay=[Win(2.0, 9.6, 14.95, hood=True, sill=True, d=0.32)]),
        Medallions(15.75),
        Cornice(17.95, 18.4),
    ])

`u` positions are metres along the frame from p0. Per-bay openings are centred on the bay
(shifted by `du`) and are dropped automatically where they would collide with an `extra` opening
(doors, special windows) in the same register. Every register checks that its openings stay
inside it and reports a warning otherwise.
"""

import math

from . import geom
from .geom import fbox, rect_pts


def bay_centers(u0, u1, n):
    p = (u1 - u0) / n
    return [u0 + p * (i + 0.5) for i in range(n)]


# ----------------------------------------------------------------------------------------------
# openings
# ----------------------------------------------------------------------------------------------


def Win(w, v0, v1, kind='arch', du=0.0, u=None, d=0.28, hood=False, sill=False, fill='glass', seg=None,
        hood_mat='brick', rmat=None, mullions=True):
    """Window of width w from v0 to v1 (top of the arch for kind='arch').

    Per-bay: centred on the bay + du.  As an `extra`: give the absolute centre `u`.
    fill: 'glass' (with mullions), 'dark' (blind / louvre), 'recess' (blind arch in wall material),
    'door'.  hood: alternating brick/stone voussoirs (arches only).  sill: projecting stone sill.
    """
    o = dict(k=kind, w=w, v0=v0, v1=v1, du=du, d=d, fill=fill, hood_mat=hood_mat)
    if u is not None:
        o['u'] = u
    if hood:
        o['hood'] = True
    if sill:
        o['sill'] = True
    if seg:
        o['seg'] = seg
    if rmat:
        o['rmat'] = rmat
    if not mullions:
        o['no_mullions'] = True
    return o


def Door(u, w=2.2, v1=3.9, kind='arch', door_h=2.75, d=0.5, hood=True, hood_mat='banded', v0=0.02):
    """Entrance door (wood leaves below door_h, glazed transom above) centred at u."""
    o = Win(w, v0, v1, kind=kind, u=u, d=d, fill='door', hood=hood and kind == 'arch', hood_mat=hood_mat)
    o['door_h'] = door_h
    return o


def Oculus(uc, vc, r, d=0.25, seg=16, ring=0.24):
    """Round window centred at (uc, vc) with a stone surround ring."""
    return dict(k='circle', uc=uc, vc=vc, r=r, d=d, seg=seg, ring=ring)


def _place(o, c):
    """Resolve a Win spec to the geom op dict at bay centre c (ignored when o has 'u')."""
    o = dict(o)
    if o['k'] == 'circle':
        return o
    uc = o.pop('u', None)
    uc = (c + o.pop('du', 0.0)) if uc is None else uc + o.pop('du', 0.0)
    w = o.pop('w')
    o['u0'], o['u1'] = uc - w / 2, uc + w / 2
    return o


def _overlap(a, b, pad=0.1):
    a0, a1, av0, av1 = geom.op_bounds(a)
    b0, b1, bv0, bv1 = geom.op_bounds(b)
    return a0 < b1 + pad and b0 < a1 + pad and av0 < bv1 and bv0 < av1


# ----------------------------------------------------------------------------------------------
# registers
# ----------------------------------------------------------------------------------------------


class Register:
    v0 = v1 = 0.0

    def build(self, ctx):
        raise NotImplementedError


class Wall(Register):
    """A band of wall in one material with openings: per_bay (repeated) and extra (absolute u)."""

    def __init__(self, v0, v1, mat='brick', per_bay=(), extra=(), bays=None, ext=0.0, uvfn=None, outline=None):
        self.v0, self.v1, self.mat = v0, v1, mat
        self.per_bay, self.extra, self.bays, self.ext, self.uvfn = list(per_bay), list(extra), bays, ext, uvfn
        self.outline = outline

    def ops(self, ctx):
        extra = [_place(o, 0.0) for o in self.extra]
        out = list(extra)
        for c in (self.bays if self.bays is not None else ctx.centers):
            for spec in self.per_bay:
                o = _place(spec, c)
                if not any(_overlap(o, e) for e in extra):
                    out.append(o)
        return out

    def build(self, ctx):
        outline = self.outline or rect_pts(0, ctx.L, self.v0, self.v1)
        ops = self.ops(ctx)
        ctx.check(ops, outline, type(self).__name__)
        geom.wall(ctx.acc, ctx.fr, outline, ops, self.mat, uvfn=self.uvfn, ext=self.ext)
        for o in ops:
            if o['k'] == 'circle' and o.get('ring'):
                geom.ring(ctx.acc, ctx.fr, o['uc'], o['vc'], o['r'] + 0.02, o['r'] + o['ring'], 0.08, 0.0)


class Course(Register):
    """Projecting stone string course / belt course."""

    def __init__(self, v0, v1, proj=0.12, mat='stone', over=0.05):
        self.v0, self.v1, self.proj, self.mat, self.over = v0, v1, proj, mat, over

    def build(self, ctx):
        fbox(ctx.acc, ctx.fr, -self.over, ctx.L + self.over, self.v0, self.v1, self.proj, 0.0, self.mat)


class Arcade(Register):
    """Band of small blind/dark round arches (the 'arcade band' under the piano nobile)."""

    def __init__(self, v0, v1, w=0.62, pitch=0.95, inset=0.9, op_v=None, fill='dark', d=0.45, mat='stone', seg=6):
        self.v0, self.v1, self.w, self.pitch, self.inset = v0, v1, w, pitch, inset
        self.op_v = op_v or (v0 + 0.15, v1 - 0.15)
        self.fill, self.d, self.mat, self.seg = fill, d, mat, seg

    def build(self, ctx):
        u0, u1 = self.inset, ctx.L - self.inset
        n = max(1, int((u1 - u0) // self.pitch))
        ops = [dict(k='arch', u0=c - self.w / 2, u1=c + self.w / 2, v0=self.op_v[0], v1=self.op_v[1], fill=self.fill,
                    d=self.d, seg=self.seg) for c in bay_centers(u0, u1, n)]
        geom.wall(ctx.acc, ctx.fr, rect_pts(0, ctx.L, self.v0, self.v1), ops, self.mat)


class Medallions(Register):
    """Stone star medallions between the bays (or at explicit u positions)."""

    def __init__(self, v, r=0.33, at=None, points=8):
        self.v0 = self.v1 = v
        self.r, self.at, self.points = r, at, points

    def build(self, ctx):
        us = self.at if self.at is not None else [(a + b) / 2 for a, b in zip(ctx.centers, ctx.centers[1:])]
        for u in us:
            geom.star(ctx.acc, ctx.fr, u, self.v0, self.r, points=self.points)


class Cornice(Register):
    """Arched corbel table hanging below v0 plus a projecting stone cornice from v0 to v1."""

    def __init__(self, v0, v1, proj=0.35, over=0.4, corbels=True, drop=0.5, bay=0.55, mat='stone'):
        self.v0, self.v1, self.proj, self.over, self.corbels, self.drop, self.bay, self.mat = v0, v1, proj, over, corbels, drop, bay, mat

    def build(self, ctx):
        a, b = -self.over, ctx.L + self.over
        if self.corbels:
            geom.corbel_strip(ctx.acc, ctx.fr, (a, self.v0), (b, self.v0), drop=self.drop, bay=self.bay)
        fbox(ctx.acc, ctx.fr, a, b, self.v0, self.v1, self.proj, 0.0, self.mat)


class Parapet(Register):
    """Plain wall band with a stone coping on top (flat-roofed blocks)."""

    def __init__(self, v0, v1, mat='brick', coping=0.15, coping_proj=0.08, back=0.4):
        self.v0, self.v1, self.mat, self.coping, self.coping_proj, self.back = v0, v1, mat, coping, coping_proj, back

    def build(self, ctx):
        geom.wall(ctx.acc, ctx.fr, rect_pts(0, ctx.L, self.v0, self.v1), (), self.mat)
        fbox(ctx.acc, ctx.fr, -0.25, ctx.L + 0.25, self.v1, self.v1 + self.coping, self.coping_proj, -self.back, 'stone')
        geom.shape(ctx.acc, geom.Frame(ctx.fr.P(ctx.L, 0)[:2], ctx.fr.P(0, 0)[:2]),
                   rect_pts(0, ctx.L, self.v0, self.v1), w0=self.back, mat=self.mat, ao=0.8)


class Ornament(Register):
    """Terracotta ornament band (textured, framed by thin stone courses)."""

    def __init__(self, v0, v1, mat='ornament'):
        self.v0, self.v1, self.mat = v0, v1, mat

    def build(self, ctx):
        v0, v1 = self.v0, self.v1
        geom.wall(ctx.acc, ctx.fr, rect_pts(0, ctx.L, v0, v1), (), self.mat,
                  uvfn=lambda u, v: (u / 2.0, (v - v0) / (v1 - v0)))


class Gable(Register):
    """Triangular gable wall from v0 up to the eave line and the apex, with openings and a raking
    corbelled cornice (chevron).  Openings are extras (absolute u); use bay=False facades."""

    def __init__(self, v0, eave, apex, mat='brick', extra=(), chevron=True, proj=0.35, thick=0.4):
        self.v0, self.v1, self.eave, self.apex, self.mat = v0, apex, eave, apex, mat
        self.extra, self.chevron, self.proj, self.thick = list(extra), chevron, proj, thick

    def build(self, ctx):
        L = ctx.L
        outline = [(0, self.v0), (L, self.v0), (L, self.eave), (L / 2, self.apex), (0, self.eave)]
        w = Wall(self.v0, self.apex, self.mat, extra=self.extra, bays=[], outline=outline)
        w.build(ctx)
        if self.chevron:
            geom.chevron(ctx.acc, ctx.fr, L, self.eave, self.apex, proj=self.proj, thick=self.thick)


class Custom(Register):
    """Escape hatch: fn(ctx) with ctx.acc, ctx.fr, ctx.L, ctx.centers."""

    def __init__(self, fn):
        self.fn = fn

    def build(self, ctx):
        self.fn(ctx)


# ----------------------------------------------------------------------------------------------


class FacadeCtx:
    def __init__(self, building, acc, fr, centers, name):
        self.b, self.acc, self.fr, self.L, self.centers, self.name = building, acc, fr, fr.L, centers, name

    def check(self, ops, outline, what):
        us = [p[0] for p in outline]; vs = [p[1] for p in outline]
        u0, u1, v0, v1 = min(us), max(us), min(vs), max(vs)
        for o in ops:
            a0, a1, b0, b1 = geom.op_bounds(o)
            if a0 < u0 - 1e-6 or a1 > u1 + 1e-6 or b0 < v0 - 0.2 or b1 > v1 + 0.02:
                self.b.warn('%s %s: opening %s (u %.2f..%.2f v %.2f..%.2f incl. hood/sill) leaves the band '
                            'u %.2f..%.2f v %.2f..%.2f' % (self.name, what, o['k'], a0, a1, b0, b1, u0, u1, v0, v1))


def facade(b, fr, registers, bays=None, margin=1.3, centers=None, name=None, acc=None):
    """Build a facade on Frame fr.  bays: number of equal bays between `margin` and L - margin
    (or pass explicit `centers`).  Returns the bay centres."""
    if centers is None:
        centers = bay_centers(margin, fr.L - margin, bays) if bays else []
    ctx = FacadeCtx(b, acc or b.B, fr, centers, name or 'facade@(%.1f,%.1f)' % (fr.o.x, fr.o.y))
    b._note_frame(fr)
    walls = (Wall, Arcade, Ornament, Parapet, Gable)
    last = None
    for r in registers:
        if isinstance(r, walls):
            if last is not None and r.v0 < last - 0.02:
                b.warn('%s: %s starts at %.2f, inside the wall band below it (top %.2f)' % (ctx.name, type(r).__name__, r.v0, last))
            last = r.eave if isinstance(r, Gable) else r.v1
        r.build(ctx)
    return centers
