"""Tile roofs over whole footprints, with wings joined by valleys (b.roof()).

The footprint (or any polygon you pass) is
1. turned to its dominant axis and made rectilinear: near-axis edges are snapped, and diagonal
   corners are squared off outwards, so the roof covers them;
2. split into rectangles, largest first (the main block, then the wings);
3. roofed one rectangle at a time:
   - A rectangle whose side is fully attached to a block at least as wide (a wing meeting the main
     block) runs into that block by its own width. Its roof meets the block's slope in a valley and
     its far end is hidden under the block's roof.
   - Sides on an outside wall get the eave overhang, a fascia and a soffit.
   - Sides against a polygon in `adjoining` (a taller mass you build separately) stop flush at the
     wall, with no overhang.

Each rectangle's surface is the lowest of its side planes, eave + pitch * (distance in from that
side's wall line), so the faces are planar and the hips and ridges fall where they should.
"""

import math

from mathutils import Vector

from . import geom


def _rot(p, c, a):
    x, y = p[0] - c[0], p[1] - c[1]
    ca, sa = math.cos(a), math.sin(a)
    return (c[0] + x * ca - y * sa, c[1] + x * sa + y * ca)


def dominant_angle(poly):
    sx = sy = 0.0
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy)
        if L < 1e-6:
            continue
        t = 4 * math.atan2(dy, dx)
        sx += L * math.cos(t); sy += L * math.sin(t)
    return math.atan2(sy, sx) / 4


def _inside(pt, poly):
    x, y = pt
    c = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % len(poly)]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def rectilinear(poly, snap=0.6, max_skew=20.0):
    """Axis-aligned approximation of an (already rotated) CCW polygon."""
    pts = []
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        pts.append(a)
        dx, dy = b[0] - a[0], b[1] - a[1]
        ang = abs(math.degrees(math.atan2(dy, dx))) % 90
        if min(ang, 90 - ang) > max_skew:
            k1, k2 = (b[0], a[1]), (a[0], b[1])
            # outside of a CCW polygon is to the right of a->b
            right = lambda k: (dx * (k[1] - a[1]) - dy * (k[0] - a[0])) < 0
            pts.append(k1 if right(k1) else k2)

    def clusters(vals):
        vals = sorted(vals)
        groups, cur = [], [vals[0]]
        for v in vals[1:]:
            if v - cur[-1] <= snap:
                cur.append(v)
            else:
                groups.append(cur); cur = [v]
        groups.append(cur)
        m = {}
        for g in groups:
            mean = sum(g) / len(g)
            for v in g:
                m[v] = mean
        return m

    mx, my = clusters([p[0] for p in pts]), clusters([p[1] for p in pts])
    out = []
    for p in pts:
        q = (mx[p[0]], my[p[1]])
        if not out or (abs(q[0] - out[-1][0]) > 1e-6 or abs(q[1] - out[-1][1]) > 1e-6):
            out.append(q)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < 1e-6 and abs(out[0][1] - out[-1][1]) < 1e-6:
        out.pop()
    # make every edge axis-aligned (a residual skew edge becomes an outward step)
    fixed = []
    for i in range(len(out)):
        a, b = out[i], out[(i + 1) % len(out)]
        fixed.append(a)
        if abs(a[0] - b[0]) > 1e-6 and abs(a[1] - b[1]) > 1e-6:
            k1, k2 = (b[0], a[1]), (a[0], b[1])
            dx, dy = b[0] - a[0], b[1] - a[1]
            fixed.append(k1 if (dx * (k1[1] - a[1]) - dy * (k1[0] - a[0])) < 0 else k2)
    return fixed


def _snap_all(polys, snap):
    """Snap the coordinates of several rectilinear polygons to shared clusters (so neighbours line up)."""
    def clusters(vals):
        vals = sorted(vals)
        groups, cur = [], [vals[0]]
        for v in vals[1:]:
            if v - cur[-1] <= snap:
                cur.append(v)
            else:
                groups.append(cur); cur = [v]
        groups.append(cur)
        return {v: sum(g) / len(g) for g in groups for v in g}
    mx = clusters([p[0] for pg in polys for p in pg]); my = clusters([p[1] for pg in polys for p in pg])
    return [[(mx[p[0]], my[p[1]]) for p in pg] for pg in polys]


def decompose(polys, min_size=0.8):
    """Greedy largest-first rectangles over the cells of rectilinear polygons (their union).
    Returns xs, ys, inside[i][j], rects [(i0, i1, j0, j1)] (cell index ranges, inclusive-exclusive)."""
    if polys and isinstance(polys[0][0], (int, float)):
        polys = [polys]
    xs = sorted({p[0] for pg in polys for p in pg}); ys = sorted({p[1] for pg in polys for p in pg})
    nx, ny = len(xs) - 1, len(ys) - 1
    inside = [[any(_inside(((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2), pg) for pg in polys)
               for j in range(ny)] for i in range(nx)]
    covered = [[False] * ny for _ in range(nx)]
    rects = []
    while True:
        best = None
        for i0 in range(nx):
            for j0 in range(ny):
                if not inside[i0][j0] or covered[i0][j0]:
                    continue
                jmax = ny
                for i1 in range(i0 + 1, nx + 1):
                    if not inside[i1 - 1][j0] or covered[i1 - 1][j0]:
                        break
                    j = j0
                    while j < jmax and inside[i1 - 1][j] and not covered[i1 - 1][j]:
                        j += 1
                    jmax = min(jmax, j)
                    w, h = xs[i1] - xs[i0], ys[jmax] - ys[j0]
                    area = w * h
                    if best is None or area > best[0] + 1e-9:
                        best = (area, (i0, i1, j0, jmax))
        if best is None:
            break
        i0, i1, j0, j1 = best[1]
        for i in range(i0, i1):
            for j in range(j0, j1):
                covered[i][j] = True
        rects.append(best[1])
    return xs, ys, inside, rects


def _clip(poly, f):
    """Keep the part of a convex polygon where f(x, y) <= 0 (f linear)."""
    out = []
    n = len(poly)
    for k in range(n):
        a, b = poly[k], poly[(k + 1) % n]
        fa, fb = f(*a), f(*b)
        if fa <= 1e-9:
            out.append(a)
        if (fa < -1e-9 < fb) or (fb < -1e-9 < fa):
            t = fa / (fa - fb)
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
    return out


def build_roof(b, poly, eave, pitch, kind='hip', over=0.5, t=0.18, adjoining=(), snap=0.6, caps=True,
               gable_wall='brick', chevron=True, mat='roof', axis_deg=None):
    polys = [poly] if isinstance(poly[0][0], (int, float)) else list(poly)
    polys = [geom.ccw(pg) for pg in polys]
    allp = [p for pg in polys for p in pg]
    c = (sum(p[0] for p in allp) / len(allp), sum(p[1] for p in allp) / len(allp))
    ang = math.radians(axis_deg) if axis_deg is not None else dominant_angle(max(polys, key=len))
    adj = [[_rot(p, c, -ang) for p in geom.ccw(a)] for a in adjoining]
    rls = _snap_all([rectilinear([_rot(p, c, -ang) for p in pg], snap) for pg in polys], snap)
    # adjoining polygons snap to the same grid so shared walls line up
    if adj:
        both = _snap_all(rls + [rectilinear(a, snap) for a in adj], snap)
        rls, adj = both[:len(rls)], both[len(rls):]
    xs, ys, inside, rects = decompose(rls)
    nx, ny = len(xs) - 1, len(ys) - 1
    W = lambda p: Vector((*_rot(p[:2], c, ang), p[2]))
    plan = []

    def cell_at(x, y):
        i = next((i for i in range(nx) if xs[i] <= x < xs[i + 1]), None)
        j = next((j for j in range(ny) if ys[j] <= y < ys[j + 1]), None)
        return i, j

    def side_info(r, side):
        """('exterior'|'interior'|'mixed'|'adjoining', depth of the attached block along the outward axis)."""
        i0, i1, j0, j1 = r
        eps = 1e-3
        if side in ('W', 'E'):
            x = xs[i0] - eps if side == 'W' else xs[i1] + eps
            samples = [(x, (ys[j] + ys[j + 1]) / 2) for j in range(j0, j1)]
        else:
            y = ys[j0] - eps if side == 'S' else ys[j1] + eps
            samples = [((xs[i] + xs[i + 1]) / 2, y) for i in range(i0, i1)]
        kinds, depth = [], float('inf')
        for (x, y) in samples:
            if any(_inside((x, y), a) for a in adj):
                kinds.append('adjoining'); continue
            ci, cj = cell_at(x, y)
            if ci is None or cj is None or not inside[ci][cj]:
                kinds.append('exterior'); continue
            kinds.append('interior')
            d = 0.0  # how far the attached block extends beyond this side
            ii, jj = ci, cj
            while 0 <= ii < nx and 0 <= jj < ny and inside[ii][jj]:
                d += (xs[ii + 1] - xs[ii]) if side in ('W', 'E') else (ys[jj + 1] - ys[jj])
                ii += {'W': -1, 'E': 1}.get(side, 0); jj += {'S': -1, 'N': 1}.get(side, 0)
            depth = min(depth, d)
        k = set(kinds)
        kind_ = k.pop() if len(k) == 1 else ('mixed' if 'exterior' in k else 'interior')
        return kind_, depth

    for r in rects:
        i0, i1, j0, j1 = r
        X0, X1, Y0, Y1 = xs[i0], xs[i1], ys[j0], ys[j1]
        info = {s: side_info(r, s) for s in 'WESN'}
        # wall lines (where the surface is at `eave`), extended into attached wider blocks
        wl = {'W': X0, 'E': X1, 'S': Y0, 'N': Y1}
        for s, (k, depth) in info.items():
            if k == 'interior':
                span = (Y1 - Y0) if s in 'WE' else (X1 - X0)
                e = min(span, depth)
                wl[s] += e if s in 'EN' else -e
        long_x = (wl['E'] - wl['W']) >= (wl['N'] - wl['S'])
        ends = ('W', 'E') if long_x else ('S', 'N')   # perpendicular to the ridge
        # vertical end planes: gable ends on outside walls, and flush ends against adjoining masses
        vertical = set()
        for s in ends:
            k = info[s][0]
            if (kind == 'gable' and k == 'exterior') or k == 'adjoining':
                vertical.add(s)
        for s in 'WESN':
            if info[s][0] == 'adjoining':
                vertical.add(s)
        # outer boundary: eave overhang on outside walls, flush elsewhere
        ob = dict(wl)
        for s, (k, _) in info.items():
            if k in ('exterior', 'mixed'):
                ob[s] += over if s in 'EN' else -over
        planes = {}
        for s in 'WESN':
            if s in vertical:
                continue
            sgn = 1 if s in 'WS' else -1   # inward direction along the axis
            if s in 'WE':
                planes[s] = (lambda x, y, s=s, sgn=sgn: eave + pitch * sgn * (x - wl[s]))
            else:
                planes[s] = (lambda x, y, s=s, sgn=sgn: eave + pitch * sgn * (y - wl[s]))
        rect = [(ob['W'], ob['S']), (ob['E'], ob['S']), (ob['E'], ob['N']), (ob['W'], ob['N'])]
        faces = {}
        for s, f in planes.items():
            pg = rect
            for s2, f2 in planes.items():
                if s2 != s:
                    pg = _clip(pg, lambda x, y, f=f, f2=f2: f(x, y) - f2(x, y))
                if len(pg) < 3:
                    break
            if len(pg) >= 3:
                faces[s] = pg
        normal_of = {'W': (-1, 0), 'E': (1, 0), 'S': (0, -1), 'N': (0, 1)}
        for s, pg in faces.items():
            f = planes[s]
            nxy = normal_of[s]
            pts = [W((x, y, f(x, y))) for x, y in pg]
            dn = W((nxy[0], nxy[1], 0.0)) - W((0.0, 0.0, 0.0))
            b.B.oface(pts, mat, (dn.x, dn.y, 1.0 / max(pitch, 1e-3)))
            # underside (soffit) and fascia along the outer boundary
            b.B.oface([p - Vector((0, 0, t)) for p in pts], 'stone', (-dn.x * 0.2, -dn.y * 0.2, -1), geom.AO_SOFFIT)
            for k in range(len(pg)):
                a2, b2 = pg[k], pg[(k + 1) % len(pg)]
                on = None
                for s3, val in (('W', ob['W']), ('E', ob['E'])):
                    if abs(a2[0] - val) < 1e-6 and abs(b2[0] - val) < 1e-6:
                        on = s3
                for s3, val in (('S', ob['S']), ('N', ob['N'])):
                    if abs(a2[1] - val) < 1e-6 and abs(b2[1] - val) < 1e-6:
                        on = s3
                if on is None or info[on][0] in ('interior', 'adjoining'):
                    continue
                pa, pb = W((a2[0], a2[1], f(*a2))), W((b2[0], b2[1], f(*b2)))
                o = normal_of[on]
                dn2 = W((o[0], o[1], 0.0)) - W((0.0, 0.0, 0.0))
                b.B.oface([pa, pb, pb - Vector((0, 0, t)), pa - Vector((0, 0, t))], 'stone', (dn2.x, dn2.y, 0), 0.8)
        # ridge and hip caps along the edges shared by two faces
        if caps:
            keys = list(faces)
            for ai in range(len(keys)):
                for bi in range(ai + 1, len(keys)):
                    fa, fb = planes[keys[ai]], planes[keys[bi]]
                    shared = [p for p in faces[keys[ai]] if any(abs(p[0] - q[0]) < 1e-5 and abs(p[1] - q[1]) < 1e-5 for q in faces[keys[bi]])]
                    if len(shared) >= 2:
                        p, q = shared[0], shared[-1]
                        if math.hypot(p[0] - q[0], p[1] - q[1]) < 0.2:
                            continue
                        geom.beam(b.B, W((p[0], p[1], fa(*p) + 0.06)), W((q[0], q[1], fa(*q) + 0.06)), 0.34, 0.16, mat)
        # gable walls on the vertical outside ends
        ridge_z = eave + pitch * ((wl['N'] - wl['S']) if long_x else (wl['E'] - wl['W'])) / 2
        for s in vertical:
            if info[s][0] != 'exterior':
                continue
            if s in 'WE':
                x = wl[s]; pa, pb = ((x, Y1), (x, Y0)) if s == 'W' else ((x, Y0), (x, Y1))
            else:
                y = wl[s]; pa, pb = ((X0, y), (X1, y)) if s == 'S' else ((X1, y), (X0, y))
            fr = geom.Frame(_rot(pa, c, ang), _rot(pb, c, ang))
            L = fr.L
            geom.shape(b.B, fr, [(0, eave - 0.6), (L, eave - 0.6), (L, eave), (L / 2, ridge_z), (0, eave)], w0=0.0, mat=gable_wall)
            if chevron:
                geom.chevron(b.B, fr, L, eave, ridge_z, proj=0.3, thick=0.35)
        plan.append(dict(rect=(round(X0, 2), round(X1, 2), round(Y0, 2), round(Y1, 2)),
                         sides={s: v[0] for s, v in info.items()}, ridge='x' if long_x else 'y',
                         ridge_z=round(ridge_z, 2), vertical=sorted(vertical)))
    b.roof_plans.append(dict(eave=eave, pitch=pitch, kind=kind, angle_deg=round(math.degrees(ang), 2), parts=plan))
    return plan
