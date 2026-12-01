"""Facades as stacks of registers: the campus Romanesque elevation, declaratively.

A facade is a wall Frame, a bay rhythm and a bottom-to-top list of registers:

    facade(b, b.edge(20), bays=6, registers=[
        Wall(0, 7.0, 'banded', per_bay=[Win(1.4, 3.2, 5.5, kind='rect', sill=True)], extra=[Door(u=12.3)]),
        Course(7.0, 7.3),
        Arcade(7.3, 9.0),
        Course(9.0, 9.3),
        Wall(9.3, 17.95, 'brick', per_bay=[Win(2.0, 9.6, 14.95, hood=True, sill=True, d=0.32)]),
        Medallions(15.75),
        Cornice(17.95, 18.4),
    ])

Geometry conventions:
- Everything goes into the building accumulator (b.B) unless facade(acc=...) says otherwise.
- u is metres along the frame from p0, v is height above ground, and w is the offset outwards
  (w = 0 is the wall face).
- A facade builds only its own face plane plus what projects from it: trims, sills and hoods. It
  builds no wall thickness, no roof and no return walls. The next facade round the corner supplies
  its own face.

Corners. Each facade end is classified as 'convex' (outside corner), 'concave' (inside corner,
where a wing meets the block), 'straight' (the wall continues in line) or 'free' (nothing joins).
Facades on OSM edges, or on frames whose ends touch the footprint or an earlier facade, find this
out automatically. Override it with facade(..., ends=('convex', 'free')). Projecting trims
(Course, Cornice, Parapet coping, banded rustication) are mitred to match, so adjoining walls'
trims meet once, cleanly, without poking into each other.
"""

from . import geom
from .geom import rect_pts, trim


def bay_centers(u0, u1, n):
    p = (u1 - u0) / n
    return [u0 + p * (i + 0.5) for i in range(n)]


# ----------------------------------------------------------------------------------------------
# openings
# ----------------------------------------------------------------------------------------------


def Win(w, v0, v1, kind='arch', du=0.0, u=None, d=0.28, hood=False, sill=False, fill='glass', seg=None,
        hood_mat='brick', rmat=None, mullions=True):
    """Window opening spec (a dict). Does not create anything until a Wall/Gable/tower builds it.

    Creates (when built): a hole w wide from v0 to v1 (v1 = top of the arch for kind='arch'), reveals
    d deep in the wall material (or rmat), and a fill at the back of the reveal:
      fill='glass'  glazing with steel mullions and transoms (mullions=False for plain glass)
      fill='dark'   a flat dark panel (louvre, blind opening, deep shadow)
      fill='recess' a blind niche in the wall material
      fill='door'   see Door()
    hood=True (arches only): a ring of alternating stone and hood_mat voussoirs, 0.32 wide, 0.07 proud.
    sill=True: a projecting stone sill under the opening.
    Per bay it is centred on the bay centre + du; as an `extra` give the absolute centre u.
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
    """Entrance opening centred at u. Creates: wooden door leaves from v0 up to door_h, a glazed
    transom with a stone transom bar above that, reveals d deep, and voussoirs if hood and kind='arch'.
    Not walkable: add b.stair() or steps for a raised entrance."""
    o = Win(w, v0, v1, kind=kind, u=u, d=d, fill='door', hood=hood and kind == 'arch', hood_mat=hood_mat)
    o['door_h'] = door_h
    return o


def Oculus(uc, vc, r, d=0.25, seg=16, ring=0.24, fill='glass'):
    """Round window centred at (uc, vc). Creates: the hole, reveals, the fill, and a projecting stone
    ring (from r + 0.02 to r + ring, 0.08 proud) unless ring=0."""
    return dict(k='circle', uc=uc, vc=vc, r=r, d=d, seg=seg, ring=ring, fill=fill)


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
    """A band of wall face in one material, from v0 to v1 across the whole frame.

    Creates: the face (w = 0) with holes for the openings, plus each opening's reveals, fill, hood and
    sill. For materials with rustication ('banded', 'tower'), it also creates the projecting stone
    courses (3.5 cm proud, mitred at corners).
    per_bay: openings repeated at every bay centre. They are dropped where they would collide with
    an `extra` opening.
    extra: openings at absolute u (doors, special windows).
    bays: explicit bay centres for this band only.
    outline: a custom (u, v) polygon instead of the rectangle.
    """

    def __init__(self, v0, v1, mat='brick', per_bay=(), extra=(), bays=None, ext=None, uvfn=None, outline=None):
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
        ext = self.ext if self.ext is not None else geom.rust_ext(ctx.ends)
        geom.wall(ctx.acc, ctx.fr, outline, ops, self.mat, uvfn=self.uvfn, ext=ext)
        for o in ops:
            if o['k'] == 'circle' and o.get('ring'):
                geom.ring(ctx.acc, ctx.fr, o['uc'], o['vc'], o['r'] + 0.02, o['r'] + o['ring'], 0.08, 0.0)
        ctx.top_line([(0, self.v1), (ctx.L, self.v1)] if not self.outline else _top_of(outline))
        ctx.openings(ops)


class Course(Register):
    """Stone string course or belt course. Creates: a solid trim from v0 to v1, proj deep, across the
    whole frame, mitred at corners. `over` is how far it runs past a 'free' end."""

    def __init__(self, v0, v1, proj=0.12, mat='stone', over=0.05):
        self.v0, self.v1, self.proj, self.mat, self.over = v0, v1, proj, mat, over

    def build(self, ctx):
        trim(ctx.acc, ctx.fr, 0.0, ctx.L, self.v0, self.v1, 0.0, self.proj, self.mat, ctx.ends, self.over)


class Arcade(Register):
    """Arcade band. Creates: a stone wall face from v0 to v1 with a row of small round-arched openings
    (w wide, `pitch` apart, kept `inset` from the ends), each filled dark (or `fill`) and d deep.
    Has no columns of its own. For a free-standing arcade use b.colonnade()."""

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
        ctx.top_line([(0, self.v1), (ctx.L, self.v1)])


class Medallions(Register):
    """Creates: flat 8-point stone stars (6 cm proud, radius r) centred at height v, midway between
    bay centres, or at the u positions given in `at`. Builds no wall, so put it over a Wall band."""

    def __init__(self, v, r=0.33, at=None, points=8):
        self.v0 = self.v1 = v
        self.r, self.at, self.points = r, at, points

    def build(self, ctx):
        us = self.at if self.at is not None else [(a + b) / 2 for a, b in zip(ctx.centers, ctx.centers[1:])]
        for u in us:
            geom.star(ctx.acc, ctx.fr, u, self.v0, self.r, points=self.points)


class Cornice(Register):
    """Eaves cornice. Creates: a solid stone cornice from v0 to v1, proj deep, mitred at corners. With
    corbels=True it also adds an arched corbel table hanging below v0 (`drop` deep, `bay` per arch,
    14 cm proud). It builds no wall face, so the Wall below must reach v0. It builds no roof either:
    the roof's eave (b.roof / gable_roof) should sit at or just above v1."""

    def __init__(self, v0, v1, proj=0.35, over=0.4, corbels=True, drop=0.5, bay=0.55, mat='stone'):
        self.v0, self.v1, self.proj, self.over, self.corbels, self.drop, self.bay, self.mat = v0, v1, proj, over, corbels, drop, bay, mat

    def build(self, ctx):
        k0, k1 = ctx.ends
        if self.corbels:
            a = {'concave': 0.15, 'free': -self.over}.get(k0, 0.0)
            b = ctx.L + {'convex': 0.14, 'free': self.over}.get(k1, 0.0)
            geom.corbel_strip(ctx.acc, ctx.fr, (a, self.v0), (b, self.v0), drop=self.drop, bay=self.bay)
        trim(ctx.acc, ctx.fr, 0.0, ctx.L, self.v0, self.v1, 0.0, self.proj, self.mat, ctx.ends, self.over)


class Parapet(Register):
    """Parapet for a flat roof. Creates: a wall face from v0 to v1, an inner face `back` metres behind
    it (facing the roof), and a stone coping on top straddling both (coping_proj proud), mitred at
    corners. Pair it with b.flat_roof() at a height between v0 and v1."""

    def __init__(self, v0, v1, mat='brick', coping=0.15, coping_proj=0.08, back=0.4):
        self.v0, self.v1, self.mat, self.coping, self.coping_proj, self.back = v0, v1, mat, coping, coping_proj, back

    def build(self, ctx):
        geom.wall(ctx.acc, ctx.fr, rect_pts(0, ctx.L, self.v0, self.v1), (), self.mat, ext=geom.rust_ext(ctx.ends))
        k0, k1 = ctx.ends
        trim(ctx.acc, ctx.fr, 0.0, ctx.L, self.v1, self.v1 + self.coping, -self.back, self.coping_proj, 'stone', ctx.ends, 0.25)
        u0 = geom.end_u(k0, True, 0.0, -self.back, 0.0)
        u1 = geom.end_u(k1, False, ctx.L, -self.back, 0.0)
        fr = ctx.fr
        ctx.acc.oface([fr.P(u0, self.v0, -self.back), fr.P(u1, self.v0, -self.back), fr.P(u1, self.v1, -self.back),
                       fr.P(u0, self.v1, -self.back)], self.mat, -fr.n, 0.8)
        ctx.top_line([(0, self.v1 + self.coping), (ctx.L, self.v1 + self.coping)])


class Ornament(Register):
    """Creates: a flat wall face from v0 to v1 in the terracotta ornament texture (a blind arcade with
    lozenges, stretched to fit the band height). It's texture only. Frame it with Course()s."""

    def __init__(self, v0, v1, mat='ornament'):
        self.v0, self.v1, self.mat = v0, v1, mat

    def build(self, ctx):
        v0, v1 = self.v0, self.v1
        geom.wall(ctx.acc, ctx.fr, rect_pts(0, ctx.L, v0, v1), (), self.mat,
                  uvfn=lambda u, v: (u / 2.0, (v - v0) / (v1 - v0)))
        ctx.top_line([(0, v1), (ctx.L, v1)])


class Gable(Register):
    """Gable end. Creates: the wall face from v0 up to the eave line, rising to the apex at mid-frame
    (a pentagon, or a triangle if v0 = eave), with `extra` openings at absolute u. With chevron=True
    it also adds a raking stone cornice with corbel tables along both slopes. It builds no roof: the
    roof over it must have its ridge at `apex` along this frame's midline (gable_roof / b.roof(kind='gable')
    do that)."""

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
    """Escape hatch. Calls fn(ctx), where ctx has .acc, .fr (the Frame), .L, .centers (bay centres),
    .ends and .b (the Building). Use any geom primitive inside. It creates exactly what fn creates."""

    def __init__(self, fn):
        self.fn = fn

    def build(self, ctx):
        self.fn(ctx)


def _top_of(outline):
    """Upper chain of a (u, v) outline polygon, for roof-clash checks."""
    top = max(p[1] for p in outline)
    pts = sorted(p for p in outline if p[1] > min(q[1] for q in outline) + 1e-6)
    return pts or [(min(p[0] for p in outline), top), (max(p[0] for p in outline), top)]


# ----------------------------------------------------------------------------------------------


class FacadeCtx:
    def __init__(self, building, acc, fr, centers, name, ends):
        self.b, self.acc, self.fr, self.L, self.centers, self.name, self.ends = building, acc, fr, fr.L, centers, name, ends
        self.rec = dict(fr=fr, name=name, tops=[], openings=[])

    def check(self, ops, outline, what):
        us = [p[0] for p in outline]; vs = [p[1] for p in outline]
        u0, u1, v0, v1 = min(us), max(us), min(vs), max(vs)
        for o in ops:
            a0, a1, b0, b1 = geom.op_bounds(o)
            if a0 < u0 - 1e-6 or a1 > u1 + 1e-6 or b0 < v0 - 0.2 or b1 > v1 + 0.02:
                self.b.warn('%s %s: opening %s (u %.2f..%.2f v %.2f..%.2f incl. hood/sill) leaves the band '
                            'u %.2f..%.2f v %.2f..%.2f' % (self.name, what, o['k'], a0, a1, b0, b1, u0, u1, v0, v1))
            for e, k in zip((0.0, self.L), self.ends):
                if k == 'concave' and min(abs(a0 - e), abs(a1 - e)) < 0.45:
                    self.b.warn('%s: opening at u %.2f..%.2f is within 0.45 m of an inside corner (the '
                                'adjoining wall\'s trims project into it)' % (self.name, a0, a1))

    def top_line(self, pts):
        self.rec['tops'].append(pts)

    def openings(self, ops):
        for o in ops:
            a0, a1, b0, b1 = geom.op_bounds(o)
            self.rec['openings'].append(((a0 + a1) / 2, b1))


def facade(b, fr, registers, bays=None, margin=1.3, centers=None, name=None, acc=None, ends=(None, None)):
    """Build a facade on Frame fr from a bottom-to-top list of registers.

    bays: number of equal bays between `margin` and L - margin (or explicit `centers`). These are the
    centres per_bay openings and Medallions use.
    ends: (start, end) corner kinds. None means auto-detect from the footprint and earlier facades.
    Creates whatever the registers create (see each class). Returns the bay centres."""
    if centers is None:
        centers = bay_centers(margin, fr.L - margin, bays) if bays else []
    p0 = (fr.o.x, fr.o.y)
    p1 = (fr.o.x + fr.d.x * fr.L, fr.o.y + fr.d.y * fr.L)
    auto = (b.corner_kind(p0, fr, start=True), b.corner_kind(p1, fr, start=False))
    ends = tuple(e if e is not None else a for e, a in zip(ends, auto))
    ctx = FacadeCtx(b, acc or b.B, fr, centers, name or 'facade@(%.1f,%.1f)' % p0, ends)
    walls = (Wall, Arcade, Ornament, Parapet, Gable)
    last = None
    for r in registers:
        if isinstance(r, walls):
            if last is not None and r.v0 < last - 0.02:
                b.warn('%s: %s starts at %.2f, inside the wall band below it (top %.2f)' % (ctx.name, type(r).__name__, r.v0, last))
            last = r.eave if isinstance(r, Gable) else r.v1
        r.build(ctx)
    b._note_facade(ctx.rec)
    return centers


def registers_above(registers, z, filler='brick'):
    """The part of a register stack above height z, for walls that rise over a lower neighbour's roof.
    Walls/gables are clipped to start at z, and openings that would cross z are dropped. Arcades,
    ornament bands and trims below z are dropped. A plain Wall fills any gap between z and the next
    register."""
    out = []

    def keep_ops(ops):
        return [o for o in ops if o['k'] == 'circle' and o['vc'] - o['r'] > z + 0.1
                or o['k'] != 'circle' and o['v0'] - (0.18 if o.get('sill') else 0.03) > z + 0.1]

    for r in registers:
        if isinstance(r, Custom):
            out.append(r)
            continue
        if r.v1 <= z + 0.02 and not isinstance(r, Medallions):
            continue
        if isinstance(r, Medallions):
            if r.v0 - r.r > z + 0.05:
                out.append(r)
            continue
        if r.v0 >= z - 0.02:
            out.append(r)
            continue
        if isinstance(r, Wall) and r.outline is None:
            out.append(Wall(z, r.v1, r.mat, per_bay=keep_ops(r.per_bay), extra=keep_ops(r.extra), bays=r.bays))
        elif isinstance(r, Gable):
            out.append(Gable(max(z, r.v0), r.eave, r.apex, r.mat, extra=keep_ops(r.extra), chevron=r.chevron,
                             proj=r.proj, thick=r.thick))
        # Arcade / Ornament / Parapet / Course / Cornice straddling z: dropped
    walls = [r for r in out if isinstance(r, (Wall, Arcade, Ornament, Parapet, Gable))]
    first = min((r.v0 for r in walls), default=None)
    if first is None or first > z + 0.02:
        top = first if first is not None else max((getattr(r, 'v1', z) for r in out), default=z + 0.5)
        if top > z + 0.02:
            out.insert(0, Wall(z, top, filler))
    return out
