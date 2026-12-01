"""Low-level geometry for procedural architecture (extracted from powell.py).

Everything is accumulated into an `Acc` (vertices, faces, material names, per-corner AO) and turned
into a Blender mesh by `pipeline.build_mesh`. Coordinates are Blender world metres: X = game x
(east), Y = -game z (north), Z = up.

Wall work happens in a `Frame`: u runs along the wall from p0 to p1, v is height, w is the offset
along the outward normal (to the right of p0->p1, so walk a counter-clockwise footprint).
"""

import math

from mathutils import Vector, geometry

from . import materials

AO_REVEAL, AO_SOFFIT, AO_SIDE, AO_RECESS = 0.62, 0.55, 0.88, 0.5


class Acc:
    def __init__(self, name):
        self.name = name
        self.V, self.F, self.M, self.AO = [], [], [], []
        self.UV = {}

    def face(self, pts, mat, ao=1.0, uv=None):
        if len(pts) < 3:
            return
        p = [Vector(x) for x in pts]
        n = newell(p)
        if n.length < 1e-9:
            return
        base = len(self.V)
        self.V.extend(tuple(x) for x in p)
        self.F.append(tuple(range(base, base + len(p))))
        self.M.append(mat)
        self.AO.append(list(ao) if isinstance(ao, (list, tuple)) else [ao] * len(p))
        if uv is not None:
            self.UV[len(self.F) - 1] = uv

    def oface(self, pts, mat, want, ao=1.0, uv=None):
        """Face oriented so its normal points along `want`."""
        p = [Vector(x) for x in pts]
        if newell(p).dot(Vector(want)) < 0:
            p.reverse()
            if uv is not None:
                uv = list(reversed(uv))
            if isinstance(ao, (list, tuple)):
                ao = list(reversed(ao))
        self.face(p, mat, ao, uv)


def newell(p):
    n = Vector((0.0, 0.0, 0.0))
    for i in range(len(p)):
        a, b = p[i], p[(i + 1) % len(p)]
        n.x += (a.y - b.y) * (a.z + b.z)
        n.y += (a.z - b.z) * (a.x + b.x)
        n.z += (a.x - b.x) * (a.y + b.y)
    return n


def area2(pts):
    return sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts))) / 2


def ccw(pts):
    return list(pts) if area2(pts) > 0 else list(reversed(pts))


def cw(pts):
    return list(pts) if area2(pts) < 0 else list(reversed(pts))


class Frame:
    """Wall frame: u along p0->p1, v = height, w = offset along the outward normal (right of p0->p1)."""

    def __init__(self, p0, p1):
        self.o = Vector((p0[0], p0[1], 0.0))
        d = Vector((p1[0] - p0[0], p1[1] - p0[1], 0.0))
        self.L = d.length
        self.d = d.normalized()
        self.n = Vector((self.d.y, -self.d.x, 0.0))

    def P(self, u, v, w=0.0):
        return self.o + self.d * u + self.n * w + Vector((0.0, 0.0, v))


def shape(acc, fr, outer, holes=(), w0=0.0, w1=None, mat='brick', side_mat=None, outer_sides=False,
          hole_sides=True, ao=1.0, side_ao=AO_SIDE, hole_ao=AO_REVEAL, bottom_ao=AO_SOFFIT, uvfn=None, back=False):
    """Front face of a 2D (u,v) shape at offset w0 (normal +n), optionally extruded back to w1."""
    outer = ccw(outer)
    holes = [cw(h) for h in holes]
    loops = [outer] + holes
    flat = [Vector((p[0], p[1], 0.0)) for L in loops for p in L]
    tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0.0)) for p in L] for L in loops])
    for t in tris:
        a, b, c = flat[t[0]], flat[t[1]], flat[t[2]]
        if (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0:
            a, c = c, a
        uv = [uvfn(q.x, q.y) for q in (a, b, c)] if uvfn else None
        acc.face([fr.P(q.x, q.y, w0) for q in (a, b, c)], mat, ao, uv)
        if back and w1 is not None:
            acc.face([fr.P(q.x, q.y, w1) for q in (c, b, a)], mat, ao)
    if w1 is None:
        return
    sm = side_mat or mat
    for li, L in enumerate(loops):
        if (li == 0 and not outer_sides) or (li > 0 and not hole_sides):
            continue
        for i in range(len(L)):
            a, b = L[i], L[(i + 1) % len(L)]
            tu, tv = b[0] - a[0], b[1] - a[1]
            ln = math.hypot(tu, tv)
            if ln < 1e-6:
                continue
            down = (-tu / ln) < -0.7  # right-hand normal (tv,-tu) points down
            s_ao = hole_ao if li > 0 else side_ao
            if down:
                s_ao = min(s_ao, bottom_ao)
            q = [fr.P(a[0], a[1], w0), fr.P(a[0], a[1], w1), fr.P(b[0], b[1], w1), fr.P(b[0], b[1], w0)]
            if w0 < w1:
                q.reverse()
            acc.face(q, sm, s_ao)


def fbox(acc, fr, u0, u1, v0, v1, w0, w1, mat, top_ao=1.0):
    """Box in frame coordinates; front at w0 (outermost), back face omitted."""
    shape(acc, fr, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], w0=w0, w1=w1, mat=mat, outer_sides=True)


def rect_pts(u0, u1, v0, v1):
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def arch_pts(u0, u1, v0, v1, seg=10):
    r = (u1 - u0) / 2
    uc = (u0 + u1) / 2
    s = v1 - r
    pts = [(u0, v0), (u1, v0), (u1, s)]
    for i in range(1, seg):
        t = math.pi * i / seg
        pts.append((uc + r * math.cos(t), s + r * math.sin(t)))
    pts.append((u0, s))
    return pts


def circle_pts(uc, vc, r, seg=16):
    return [(uc + r * math.cos(2 * math.pi * i / seg), vc + r * math.sin(2 * math.pi * i / seg)) for i in range(seg)]


def op_poly(o):
    k = o['k']
    if k == 'rect':
        return rect_pts(o['u0'], o['u1'], o['v0'], o['v1'])
    if k == 'arch':
        return arch_pts(o['u0'], o['u1'], o['v0'], o['v1'], o.get('seg', 10))
    if k == 'circle':
        return circle_pts(o['uc'], o['vc'], o['r'], o.get('seg', 16))
    raise ValueError(k)


def glass_uv(o):
    if o['k'] == 'circle':
        u0, v0 = o['uc'] - o['r'], o['vc'] - o['r']
        w = h = 2 * o['r']
    else:
        u0, v0, w, h = o['u0'], o['v0'], o['u1'] - o['u0'], o['v1'] - o['v0']
    nu = max(1, round(w / 0.38)); nv = max(1, round(h / 0.45))
    pw, ph = w / nu, h / nv
    return lambda u, v: ((u - u0) / pw, (v - v0) / ph)


def fan(acc, fr, pts, w, mat, uvfn=None, ao=1.0):
    pts = ccw(pts)
    cu = sum(p[0] for p in pts) / len(pts); cv = sum(p[1] for p in pts) / len(pts)
    for i in range(len(pts)):
        a, b = pts[i], pts[(i + 1) % len(pts)]
        tri = [(cu, cv), a, b]
        acc.face([fr.P(p[0], p[1], w) for p in tri], mat, ao, [uvfn(*p) for p in tri] if uvfn else None)


def fill(acc, fr, o, poly, w):
    f = o.get('fill', 'glass')
    if f == 'glass':
        fan(acc, fr, poly, w, 'glass', glass_uv(o))
    elif f == 'dark':
        fan(acc, fr, poly, w, 'dark')
    elif f == 'recess':
        fan(acc, fr, poly, w, o.get('rmat', 'brick'), ao=AO_RECESS + 0.15)
    elif f == 'door':
        u0, u1, v0 = o['u0'], o['u1'], o['v0']
        vs = o.get('door_h', 3.2) + v0
        top = poly_above(poly, vs)
        door = rect_pts(u0, u1, v0, vs)
        fan(acc, fr, door, w, 'door', lambda u, v: ((u - u0) / (u1 - u0), (v - v0) / (vs - v0)))
        if top:
            oo = dict(o); oo['v0'] = vs
            fan(acc, fr, top, w, 'glass', glass_uv(oo))
            fbox(acc, fr, u0, u1, vs - 0.06, vs + 0.06, w + 0.08, w, 'stone')  # transom bar


def poly_above(poly, vs):
    """Part of a convex opening polygon above height vs (for door transoms)."""
    out = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        if a[1] >= vs:
            out.append(a)
        if (a[1] - vs) * (b[1] - vs) < 0:
            t = (vs - a[1]) / (b[1] - a[1])
            out.append((a[0] + t * (b[0] - a[0]), vs))
    return out if len(out) >= 3 else None


def hood(acc, fr, o, width=0.32, proj=0.07, seg=11):
    """Alternating brick / stone voussoirs around an arched opening."""
    r = (o['u1'] - o['u0']) / 2
    uc = (o['u0'] + o['u1']) / 2
    s = o['v1'] - r
    ri, ro = r + 0.02, r + 0.02 + width
    for i in range(seg):
        t0, t1 = math.pi * i / seg, math.pi * (i + 1) / seg
        pts = [(uc + ri * math.cos(t0), s + ri * math.sin(t0)), (uc + ro * math.cos(t0), s + ro * math.sin(t0)),
               (uc + ro * math.cos(t1), s + ro * math.sin(t1)), (uc + ri * math.cos(t1), s + ri * math.sin(t1))]
        shape(acc, fr, pts, w0=proj, w1=0.0, mat='stone' if i % 2 == 0 else o.get('hood_mat', 'brick'), outer_sides=True)


def ring(acc, fr, uc, vc, ri, ro, w0, w1, mat='stone', seg=16, a0=0.0, a1=2 * math.pi):
    for i in range(seg):
        t0 = a0 + (a1 - a0) * i / seg; t1 = a0 + (a1 - a0) * (i + 1) / seg
        pts = [(uc + ri * math.cos(t0), vc + ri * math.sin(t0)), (uc + ro * math.cos(t0), vc + ro * math.sin(t0)),
               (uc + ro * math.cos(t1), vc + ro * math.sin(t1)), (uc + ri * math.cos(t1), vc + ri * math.sin(t1))]
        shape(acc, fr, pts, w0=w0, w1=w1, mat=mat, outer_sides=True)


# stone courses of the banded materials (materials.SPECS[...]['rustication']) are built as real
# projecting courses so raking light casts shadow lines on them
RUST_PROJ = 0.035


def op_bounds(o):
    """(u0, u1, v0, v1) blocked by an opening, including its arch hood and sill."""
    if o['k'] == 'circle':
        r = o['r'] + 0.25
        return o['uc'] - r, o['uc'] + r, o['vc'] - r, o['vc'] + r
    pad = 0.38 if o.get('hood') else 0.03
    return o['u0'] - pad, o['u1'] + pad, o['v0'] - (0.18 if o.get('sill') else 0.03), o['v1'] + pad


def rustication(acc, fr, outline, ops, mat, ext=0.0):
    """Projecting stone courses (RUST_PROJ deep) over a banded wall. ext: extension past the wall's
    ends, a number or (start, end); negative shortens (used at inside corners)."""
    period, s0, s1 = materials.rustication(mat)
    e0, e1 = ext if isinstance(ext, (tuple, list)) else (ext, ext)
    us = [p[0] for p in outline]; vs = [p[1] for p in outline]
    u0, u1, v0, v1 = min(us) - e0, max(us) + e1, min(vs), max(vs)
    blocks = [op_bounds(o) for o in ops]
    k = math.floor(v0 / period)
    while k * period < v1:
        b0, b1 = max(v0, k * period + s0), min(v1, k * period + s1)
        k += 1
        if b1 - b0 < 0.04:
            continue
        cuts = sorted((a, b) for (a, b, c, d) in blocks if c < b1 and d > b0)
        cur = u0
        for a, b in cuts + [(u1, u1)]:
            if a - cur > 0.06:
                fbox(acc, fr, cur, min(a, u1), b0, b1, RUST_PROJ, 0.0, mat)
            cur = max(cur, b)


def mullions(acc, fr, o, w):
    """Steel mullions and transoms standing just in front of the glass."""
    if o['k'] == 'circle':
        return
    u0, u1, v0, v1 = o['u0'], o['u1'], o['v0'], o['v1']
    width = u1 - u0
    if width < 0.6 or v1 - v0 < 1.2:
        return
    top = v1 - width / 2 if o['k'] == 'arch' else v1
    if o.get('fill') == 'door':
        v0 = v0 + o.get('door_h', 3.0)
    wm = w + 0.06
    nv = max(1, round(width / 0.7))
    for i in range(1, nv):
        u = u0 + width * i / nv
        vt = v1 - width / 2 + math.sqrt(max(0.0, (width / 2) ** 2 - (u - (u0 + u1) / 2) ** 2)) if o['k'] == 'arch' else v1
        beam(acc, fr.P(u, v0, wm), fr.P(u, vt - 0.02, wm), 0.07, 0.08, 'metal')
    nh = max(1, round((top - v0) / 1.15))
    for j in range(1, nh + (1 if o['k'] == 'arch' else 0)):
        v = v0 + (top - v0) * j / nh
        beam(acc, fr.P(u0 + 0.02, v, wm), fr.P(u1 - 0.02, v, wm), 0.08, 0.07, 'metal')


def wall(acc, fr, outline, ops=(), mat='brick', uvfn=None, ext=0.0):
    """A wall zone: front face with openings, reveals, fills, hoods and sills."""
    polys = [op_poly(o) for o in ops]
    shape(acc, fr, outline, polys, w0=0.0, mat=mat, uvfn=uvfn)
    if materials.rustication(mat):
        rustication(acc, fr, outline, ops, mat, ext)
    for o, poly in zip(ops, polys):
        d = o.get('d', 0.28)
        # reveals: inward-facing sides of the hole
        h = cw(poly)
        for i in range(len(h)):
            a, b = h[i], h[(i + 1) % len(h)]
            q = [fr.P(a[0], a[1], 0.0), fr.P(a[0], a[1], -d), fr.P(b[0], b[1], -d), fr.P(b[0], b[1], 0.0)]
            acc.face(q, o.get('rmat', mat if mat not in ('ornament',) else 'stone'), AO_REVEAL)
        fill(acc, fr, o, poly, -d)
        if o.get('fill', 'glass') in ('glass', 'door') and not o.get('no_mullions'):
            mullions(acc, fr, o, -d)
        if o.get('hood'):
            hood(acc, fr, o)
        if o.get('sill'):
            fbox(acc, fr, o['u0'] - 0.1, o['u1'] + 0.1, o['v0'] - 0.16, o['v0'], 0.1, 0.0, 'stone')


def corbel_strip(acc, fr, a, b, drop=0.5, bay=0.55, w=0.14, mat='stone', rise=0.27):
    """Romanesque arched corbel table hanging below the line a-b (u,v)."""
    L = math.hypot(b[0] - a[0], b[1] - a[1])
    n = max(1, round(L / bay))
    ts = [0.0, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 1.0]
    bottom = []
    for i in range(n - 1, -1, -1):
        for j, t in enumerate(ts):
            if i != n - 1 and j == 0:
                continue
            tt = (i + 1 - t) / n  # walk from b towards a
            pu = a[0] + (b[0] - a[0]) * tt; pv = a[1] + (b[1] - a[1]) * tt
            dep = drop if (t <= 0.15 or t >= 0.85) else drop - rise * math.sin(math.pi * (t - 0.15) / 0.7)
            bottom.append((pu, pv - dep))
    poly = [a, b] + bottom
    # remove consecutive duplicates
    clean = []
    for p in poly:
        if not clean or math.hypot(p[0] - clean[-1][0], p[1] - clean[-1][1]) > 1e-6:
            clean.append(p)
    if math.hypot(clean[0][0] - clean[-1][0], clean[0][1] - clean[-1][1]) < 1e-6:
        clean.pop()
    shape(acc, fr, clean, w0=w, w1=0.0, mat=mat, outer_sides=True, side_ao=0.7)


def star(acc, fr, uc, vc, r, w=0.06, mat='stone', points=8):
    pts = []
    for i in range(points * 2):
        rr = r if i % 2 == 0 else r * 0.45
        t = math.pi * i / points + math.pi / 2
        pts.append((uc + rr * math.cos(t), vc + rr * math.sin(t)))
    shape(acc, fr, pts, w0=w, w1=0.0, mat=mat, outer_sides=True)


def chevron(acc, fr, L, z_eave, apex, thick=0.4, proj=0.35, over=0.15, mat='stone'):
    """Raking cornice along both slopes of a gable of width L."""
    mid = L / 2
    pts = [(-over, z_eave), (mid, apex), (L + over, z_eave), (L + over, z_eave - thick), (mid, apex - thick), (-over, z_eave - thick)]
    shape(acc, fr, pts, w0=proj, w1=0.0, mat=mat, outer_sides=True)
    s = (apex - z_eave) / mid
    a = (0.45, z_eave - thick + 0.45 * s)
    b = (mid - 0.35, apex - thick - 0.35 * s)
    corbel_strip(acc, fr, a, b, drop=0.42, bay=0.5, w=0.12)
    a2 = (mid + 0.35, apex - thick - 0.35 * s)
    b2 = (L - 0.45, z_eave - thick + 0.45 * s)
    corbel_strip(acc, fr, a2, b2, drop=0.42, bay=0.5, w=0.12)


def box(acc, x0, x1, y0, y1, z0, z1, mat, bottom=False, top=True, ao_bottom=AO_SOFFIT):
    X = (x0, x1); Y = (y0, y1)
    if top:
        acc.oface([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], mat, (0, 0, 1))
    if bottom:
        acc.oface([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0)], mat, (0, 0, -1), ao_bottom)
    acc.oface([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], mat, (0, -1, 0))
    acc.oface([(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)], mat, (0, 1, 0))
    acc.oface([(x0, y0, z0), (x0, y1, z0), (x0, y1, z1), (x0, y0, z1)], mat, (-1, 0, 0))
    acc.oface([(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], mat, (1, 0, 0))


def extrude_profile_x(acc, prof, x0, x1, mat, side_mat=None, skip_bottom=True):
    """Extrude a (y, z) profile along x from x0 to x1."""
    prof = ccw(prof)
    for x, sgn in ((x0, -1), (x1, 1)):
        for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in prof]]):
            acc.oface([(x, prof[k][0], prof[k][1]) for k in t], side_mat or mat, (sgn, 0, 0))
    for i in range(len(prof)):
        a, b = prof[i], prof[(i + 1) % len(prof)]
        ny, nz = b[1] - a[1], -(b[0] - a[0])  # right of the edge = outside for a ccw profile
        ln = math.hypot(ny, nz)
        if ln < 1e-9 or (skip_bottom and nz / ln < -0.9):
            continue
        acc.oface([(x0, a[0], a[1]), (x1, a[0], a[1]), (x1, b[0], b[1]), (x0, b[0], b[1])], mat, (0, ny, nz))


def ngon(cx, cy, a, sides=8, rot=None):
    """Regular polygon with apothem a; by default one edge faces north (+Y)."""
    R = a / math.cos(math.pi / sides)
    off = (math.pi / 2 - math.pi / sides) if rot is None else rot
    return [(cx + R * math.cos(off + 2 * math.pi * k / sides), cy + R * math.sin(off + 2 * math.pi * k / sides)) for k in range(sides)]


def prism(acc, poly, z0, z1, mat, top=True, bottom=False, top_mat=None, ao=1.0):
    poly = ccw(poly)
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        want = (b[1] - a[1], -(b[0] - a[0]), 0)
        acc.oface([(a[0], a[1], z0), (b[0], b[1], z0), (b[0], b[1], z1), (a[0], a[1], z1)], mat, want, ao)
    if top:
        tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in poly]])
        for t in tris:
            acc.oface([(poly[k][0], poly[k][1], z1) for k in t], top_mat or mat, (0, 0, 1))
    if bottom:
        tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in poly]])
        for t in tris:
            acc.oface([(poly[k][0], poly[k][1], z0) for k in t], mat, (0, 0, -1), AO_SOFFIT)


def pyramid(acc, poly, z0, apex, mat, ao_base=1.0):
    c = (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly), apex)
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        mid = ((a[0] + b[0]) / 2 - c[0], (a[1] + b[1]) / 2 - c[1], 0.3)
        acc.oface([(a[0], a[1], z0), (b[0], b[1], z0), c], mat, mid)


def frustum(acc, poly0, z0, poly1, z1, mat, ao=1.0):
    n = len(poly0)
    cx = sum(p[0] for p in poly0) / n; cy = sum(p[1] for p in poly0) / n
    for i in range(n):
        a0, b0 = poly0[i], poly0[(i + 1) % n]
        a1, b1 = poly1[i], poly1[(i + 1) % n]
        want = ((a0[0] + b0[0]) / 2 - cx, (a0[1] + b0[1]) / 2 - cy, 0.2)
        acc.oface([(a0[0], a0[1], z0), (b0[0], b0[1], z0), (b1[0], b1[1], z1), (a1[0], a1[1], z1)], mat, want, ao)


def oct_slab(acc, cx, cy, a_in, a_out, z0, z1, mat='stone', sides=8):
    """Projecting ring (cornice) around a polygonal tower."""
    po = ngon(cx, cy, a_out, sides)
    prism(acc, po, z0, z1, mat, top=False)
    pi_ = ngon(cx, cy, a_in, sides) if a_in > 0 else None
    for z, up in ((z1, True), (z0, False)):
        want = (0, 0, 1 if up else -1)
        ao = 1.0 if up else AO_SOFFIT
        if pi_ is None:
            for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in po]]):
                acc.oface([(po[k][0], po[k][1], z) for k in t], mat, want, ao)
        else:
            for i in range(sides):
                a, b = po[i], po[(i + 1) % sides]
                c, d = pi_[(i + 1) % sides], pi_[i]
                acc.oface([(a[0], a[1], z), (b[0], b[1], z), (c[0], c[1], z), (d[0], d[1], z)], mat, want, ao)


def beam(acc, p, q, w, h, mat):
    p = Vector(p); q = Vector(q)
    t = (q - p).normalized()
    side = t.cross(Vector((0, 0, 1)))
    if side.length < 1e-6:
        side = Vector((1, 0, 0))
    side.normalize()
    up = side.cross(t).normalized()
    hw, hh = side * (w / 2), up * (h / 2)
    c = [p - hw - hh, p + hw - hh, p + hw + hh, p - hw + hh, q - hw - hh, q + hw - hh, q + hw + hh, q - hw + hh]
    for idx, want in (((0, 1, 2, 3), -t), ((4, 5, 6, 7), t), ((0, 1, 5, 4), -up), ((3, 2, 6, 7), up), ((0, 3, 7, 4), -side), ((1, 2, 6, 5), side)):
        acc.oface([c[i] for i in idx], mat, want)


def column(acc, x, y, z0, z1, r, mat='stone', seg=10):
    prism(acc, ngon(x, y, r * 1.6, 4, math.pi / 4), z0, z0 + 0.22, mat)
    prism(acc, ngon(x, y, r, seg), z0 + 0.22, z1 - 0.3, mat, top=False)
    frustum(acc, ngon(x, y, r, 4, math.pi / 4), z1 - 0.3, ngon(x, y, r * 1.8, 4, math.pi / 4), z1 - 0.08, mat)
    prism(acc, ngon(x, y, r * 1.9, 4, math.pi / 4), z1 - 0.08, z1, mat, bottom=True)


def gable_roof(acc, x0, x1, y0, y1, axis, eave, pitch, over_eave=0.5, verge0=0.0, verge1=0.0, t=0.18):
    """Gable roof over a rectangle. axis='x': ridge runs along x."""
    if axis == 'x':
        a0, a1, b0, b1 = x0 - verge0, x1 + verge1, y0, y1
    else:
        a0, a1, b0, b1 = y0 - verge0, y1 + verge1, x0, x1
    mid = (b0 + b1) / 2
    zr = eave + (b1 - mid) * pitch
    ze = eave - over_eave * pitch

    def P(a, b, z):
        return (a, b, z) if axis == 'x' else (b, a, z)

    for side in (-1, 1):
        be = (b0 - over_eave) if side < 0 else (b1 + over_eave)
        dirv = P(0, side, 1.0 / max(pitch, 1e-3))
        top = [P(a0, mid, zr), P(a1, mid, zr), P(a1, be, ze), P(a0, be, ze)]
        acc.oface(top, 'roof', dirv)
        bot = [P(a0, mid, zr - t), P(a1, mid, zr - t), P(a1, be, ze - t), P(a0, be, ze - t)]
        acc.oface(bot, 'stone', P(0, -side * 0.2, -1), AO_SOFFIT)
        acc.oface([P(a0, be, ze), P(a1, be, ze), P(a1, be, ze - t), P(a0, be, ze - t)], 'stone', P(0, side, 0), 0.8)
        for a, sgn in ((a0, -1), (a1, 1)):
            acc.oface([P(a, mid, zr), P(a, be, ze), P(a, be, ze - t), P(a, mid, zr - t)], 'stone', P(sgn, 0, 0), 0.8)
    # ridge cap
    if axis == 'x':
        box(acc, a0, a1, mid - 0.18, mid + 0.18, zr - 0.05, zr + 0.16, 'roof')
    else:
        box(acc, mid - 0.18, mid + 0.18, a0, a1, zr - 0.05, zr + 0.16, 'roof')
    return zr


# ----------------------------------------------------------------------------------------------
# corner-aware trims
# ----------------------------------------------------------------------------------------------
# A wall end is one of:
#   'convex'   outside corner of the building: trims are mitred at 45 deg and meet the next wall's
#   'concave'  inside corner (a wing meets the main block): trims stop on the neighbour's face, mitred
#   'straight' the wall continues in line: trims end flush
#   'free'     nothing adjoins (a freestanding wall end): trims run on by `over`
END_KINDS = ('convex', 'concave', 'straight', 'free')


def end_u(kind, start, u, w, over=0.0):
    """u where a trim at offset w ends, for an end of `kind` at frame position u."""
    s = -1.0 if start else 1.0
    if kind == 'convex':
        return u + s * w
    if kind == 'concave':
        return u - s * w
    if kind == 'straight':
        return u
    return u + s * over


def trim(acc, fr, u0, u1, v0, v1, w_in, w_out, mat, ends=('free', 'free'), over=0.0, soffit_ao=AO_SOFFIT):
    """Horizontal trim (course, cornice, coping) from u0 to u1, v0 to v1, between offsets w_in and
    w_out (w_out > w_in; w_in < 0 for a coping straddling the wall). Its ends are mitred according
    to `ends` (see END_KINDS) so trims of adjoining walls meet without overlapping. The face against
    the wall (w_in = 0) is omitted."""
    k0, k1 = ends
    us = lambda w: end_u(k0, True, u0, w, over)
    ue = lambda w: end_u(k1, False, u1, w, over)
    A, B = (us(w_in), w_in), (ue(w_in), w_in)
    C, D = (ue(w_out), w_out), (us(w_out), w_out)
    if B[0] - A[0] < 0.02 or C[0] - D[0] < 0.02:
        return
    P = lambda q, v: fr.P(q[0], v, q[1])
    n, d, up = fr.n, fr.d, Vector((0, 0, 1))
    acc.oface([P(D, v0), P(C, v0), P(C, v1), P(D, v1)], mat, n)
    if w_in < -0.01:
        acc.oface([P(A, v0), P(B, v0), P(B, v1), P(A, v1)], mat, -n, 0.85)
    acc.oface([P(A, v1), P(B, v1), P(C, v1), P(D, v1)], mat, up)
    acc.oface([P(A, v0), P(B, v0), P(C, v0), P(D, v0)], mat, -up, soffit_ao)
    for (a, b), sgn in (((A, D), -1), ((B, C), 1)):
        tu, tw = b[0] - a[0], b[1] - a[1]
        nu, nw = tw, -tu
        if nu * sgn < 0:
            nu, nw = -nu, -nw
        acc.oface([P(a, v0), P(b, v0), P(b, v1), P(a, v1)], mat, d * nu + n * nw, 0.9)


def rust_ext(ends):
    """Rustication extension per end so the projecting courses of adjoining walls meet once."""
    k0, k1 = ends
    return ({'concave': -RUST_PROJ}.get(k0, 0.0), {'convex': RUST_PROJ}.get(k1, 0.0))
