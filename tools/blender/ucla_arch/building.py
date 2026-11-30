"""Building: the object a spec file drives.

    from ucla_arch import *
    b = Building('powell_library', osm='way/422876626')
    b.edges()                       # print the OSM wall edges with facing + ready-made Frames
    facade(b, b.edge(20), bays=6, registers=[...])
    b.gable_roof(134.2, 201.6, 80.0, 99.0, 'x', eave=18.6, pitch=0.51)
    b.stair(x=(160.5, 175.4), foot=108.5, top=103.5, height=1.5, landing=100.4)

Geometry goes into two accumulators: `b.B` (the building) and `b.G` (grounds: paving, stairs,
hedges, lamps). Site pieces also record what the game needs: `solids` (axis-aligned colliders)
and `ramps` (walkable height fields for stairs and landings), both converted to game coordinates
in the manifest the pipeline writes.
"""

import math

from mathutils import Vector, geometry

from . import geom, site_data
from .geom import Acc, Frame, beam, box, ngon, prism, pyramid, rect_pts

_CURRENT = []


class Building:
    def __init__(self, slug, osm=None, zone='ucla', name=None):
        self.slug = slug
        self.zone = zone
        self.osm = site_data.find_building(osm, zone) if osm else None
        self.name = name or (self.osm.get('name') if self.osm else slug)
        self.B = Acc(slug + '_building')
        self.G = Acc(slug + '_grounds')
        self.solids = []   # game coords: [minX, maxX, minZ, maxZ, top]
        self.ramps = []    # game coords: dict(x0, x1, z0, z1, axis, a0, a1, h0, h1)
        self.warnings = []
        self.frames = []
        _CURRENT.append(self)

    # ------------------------------------------------------------------ footprint
    @property
    def footprint(self):
        return site_data.footprint(self.osm)

    def edges(self, min_len=0.0, show=True):
        es = site_data.edges(self.osm, min_len)
        if show:
            print(site_data.describe(self.osm['id'], self.zone))
        return es

    def edge(self, i, reverse=False, trim=(0.0, 0.0)):
        """Frame on OSM footprint edge i (outside = +w). trim shortens it at each end (m)."""
        es = site_data.edges(self.osm)
        e = next(e for e in es if e['i'] == i)
        p0, p1 = (e['p1'], e['p0']) if reverse else (e['p0'], e['p1'])
        d = Vector((p1[0] - p0[0], p1[1] - p0[1])).normalized()
        a = Vector(p0) + d * trim[0]
        c = Vector(p1) - d * trim[1]
        return Frame(tuple(a), tuple(c))

    def frame(self, p0, p1):
        """Frame from p0 to p1 (Blender XY). Walk counter-clockwise around the building so +w is outside."""
        return Frame(p0, p1)

    def _note_frame(self, fr):
        self.frames.append((fr.o.x, fr.o.y, fr.o.x + fr.d.x * fr.L, fr.o.y + fr.d.y * fr.L))

    def warn(self, msg):
        self.warnings.append(msg)

    def coverage(self, min_len=3.0, tol=1.2):
        """OSM edges (>= min_len) with no facade built along them: usually a forgotten wall."""
        missing = []
        for e in site_data.edges(self.osm, min_len):
            a, c = Vector(e['p0']), Vector(e['p1'])
            covered = 0.0
            for (x0, y0, x1, y1) in self.frames:
                p, q = Vector((x0, y0)), Vector((x1, y1))
                d = (c - a).normalized()
                if abs((q - p).normalized().dot(d)) < 0.97:
                    continue
                nrm = Vector((-d.y, d.x))
                if abs((p - a).dot(nrm)) > tol:
                    continue
                s0, s1 = sorted(((p - a).dot(d), (q - a).dot(d)))
                covered += max(0.0, min(s1, e['length']) - max(s0, 0.0))
            if covered < 0.5 * e['length']:
                missing.append(e)
        return missing

    # ------------------------------------------------------------------ whole-building helpers
    def wrap(self, registers, bay=3.9, min_len=2.5, skip=(), only=None, plain=None, margin=None):
        """First pass for a new building: a facade on every OSM edge.

        registers: list of registers, or fn(edge_dict) -> list (edge has i, facing, length, p0, p1).
        Edges get round(length / bay) bays; edges shorter than min_len (returns, jogs) get `plain`
        registers (default: the same registers with their openings removed). skip / only: edge
        indices. Override individual edges afterwards by skipping them here and calling facade()."""
        from .facade import Wall, facade
        done = []
        for e in site_data.edges(self.osm):
            if e['i'] in skip or (only is not None and e['i'] not in only):
                continue
            fr = self.edge(e['i'])
            regs = registers(e) if callable(registers) else registers
            if e['length'] < min_len:
                regs = plain(e) if callable(plain) else (plain or [
                    Wall(r.v0, r.v1, r.mat) if isinstance(r, Wall) else r for r in regs])
                facade(self, fr, regs, name='edge#%d' % e['i'])
                continue
            n = max(1, round(e['length'] / bay))
            m = margin if margin is not None else min(1.3, e['length'] / (2 * n))
            facade(self, fr, regs, bays=n, margin=m, name='edge#%d' % e['i'])
            done.append(e['i'])
        return done

    def massing(self, height=None, mat='brick'):
        """Plain extrusion of the OSM footprint (placeholder while blocking out)."""
        h = height or self.osm['height']
        prism(self.B, self.footprint, 0.0, h, mat, top_mat='flatroof')

    # ------------------------------------------------------------------ generic walls
    def plain_wall(self, fr, v0, v1, mat='brick', ops=()):
        self._note_frame(fr)
        geom.wall(self.B, fr, rect_pts(0, fr.L, v0, v1), ops, mat)

    def corner_pier(self, x, y, sx, sy, z1, size=0.95, proj=0.13, mat='tower', cap='stone'):
        """Rusticated pier wrapping a building corner at (x, y); sx, sy = +-1 point outwards."""
        xs = sorted((x - sx * size, x + sx * proj)); ys = sorted((y - sy * size, y + sy * proj))
        (x0, x1), (y0, y1) = xs, ys
        for p0, p1 in (((x1, y1), (x0, y1)), ((x0, y1), (x0, y0)), ((x0, y0), (x1, y0)), ((x1, y0), (x1, y1))):
            f = Frame(p0, p1)
            geom.wall(self.B, f, rect_pts(0, f.L, 0, z1), (), mat, ext=geom.RUST_PROJ)
        box(self.B, x0, x1, y0, y1, z1 - 0.01, z1, cap)

    # ------------------------------------------------------------------ roofs
    def gable_roof(self, x0, x1, y0, y1, axis, eave, pitch, over_eave=0.5, verge0=0.0, verge1=0.0, t=0.18):
        """Tile gable roof over a rectangle; axis = ridge direction ('x' or 'y'). Returns ridge z.
        pitch is rise/run (0.5095 = 27 deg, the campus standard)."""
        return geom.gable_roof(self.B, x0, x1, y0, y1, axis, eave, pitch, over_eave, verge0, verge1, t)

    def hip_roof(self, x0, x1, y0, y1, eave, pitch, over=0.5, t=0.18, mat='roof'):
        """Hipped tile roof over a rectangle (all four sides slope). Returns ridge z."""
        X0, X1, Y0, Y1 = x0 - over, x1 + over, y0 - over, y1 + over
        ze = eave - over * pitch
        hw = min(X1 - X0, Y1 - Y0) / 2
        zr = ze + hw * pitch
        if X1 - X0 >= Y1 - Y0:
            r0, r1 = (X0 + hw, (Y0 + Y1) / 2), (X1 - hw, (Y0 + Y1) / 2)
        else:
            r0, r1 = ((X0 + X1) / 2, Y0 + hw), ((X0 + X1) / 2, Y1 - hw)
        A, Bq, C, D = (X0, Y0), (X1, Y0), (X1, Y1), (X0, Y1)
        R0, R1 = (*r0, zr), (*r1, zr)
        if X1 - X0 >= Y1 - Y0:
            faces = [((A, Bq), (R1, R0), (0, -1)), ((C, D), (R0, R1), (0, 1)), ((D, A), (R0,), (-1, 0)), ((Bq, C), (R1,), (1, 0))]
        else:
            faces = [((A, Bq), (R0,), (0, -1)), ((C, D), (R1,), (0, 1)), ((D, A), (R1, R0), (-1, 0)), ((Bq, C), (R0, R1), (1, 0))]
        for (p, q), tops, out in faces:
            pts = [(p[0], p[1], ze), (q[0], q[1], ze)] + list(tops)
            self.B.oface(pts, mat, (out[0], out[1], 1.0 / max(pitch, 1e-3)))
        # fascia + soffit
        ring = [A, Bq, C, D]
        for i in range(4):
            p, q = ring[i], ring[(i + 1) % 4]
            n = (q[1] - p[1], -(q[0] - p[0]), 0)
            self.B.oface([(p[0], p[1], ze), (q[0], q[1], ze), (q[0], q[1], ze - t), (p[0], p[1], ze - t)], 'stone', n, 0.8)
        self.B.oface([(X0, Y0, ze - t), (X1, Y0, ze - t), (X1, Y1, ze - t), (X0, Y1, ze - t)], 'stone', (0, 0, -1), geom.AO_SOFFIT)
        return zr

    def flat_roof(self, poly, z, mat='flatroof'):
        poly = geom.ccw(poly)
        for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in poly]]):
            self.B.oface([(poly[k][0], poly[k][1], z) for k in t], mat, (0, 0, 1))

    def pyramid_roof(self, poly, z0, apex, mat='roof', ribs=False, finial=None):
        pyramid(self.B, poly, z0, apex, mat)
        if ribs:
            c = (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly))
            for p in poly:
                beam(self.B, (p[0], p[1], z0 + 0.05), (c[0], c[1], apex + 0.05), 0.2, 0.14, mat)
        if finial:
            c = (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly))
            self.finial(c[0], c[1], apex - 0.2, finial)

    def finial(self, x, y, z, height=1.3):
        prism(self.B, ngon(x, y, 0.32), z, z + height * 0.35, 'stone')
        pyramid(self.B, ngon(x, y, 0.16), z + height * 0.35, z + height, 'metal')

    # ------------------------------------------------------------------ towers
    def square_tower(self, x0, x1, y0, y1, top, mat='tower', openings=None, cap_slab=0.38, cap_over=0.18):
        """Rusticated square tower shaft. openings: {facing ('N','E','S','W'): [Win(..., u=...)]}
        where u is measured along that face from its left end seen from outside. Returns cap top z."""
        from .facade import _place
        openings = openings or {}
        for p0, p1 in (((x1, y1), (x0, y1)), ((x0, y1), (x0, y0)), ((x0, y0), (x1, y0)), ((x1, y0), (x1, y1))):
            f = Frame(p0, p1)
            lab = site_data.facing(f.n.x, f.n.y)[0]
            ops = [_place(o, f.L / 2) for o in openings.get(lab, [])]
            geom.wall(self.B, f, rect_pts(0, f.L, 0, top), ops, mat, ext=geom.RUST_PROJ)
        if cap_slab:
            box(self.B, x0 - cap_over, x1 + cap_over, y0 - cap_over, y1 + cap_over, top, top + cap_slab, 'stone', bottom=True)
            return top + cap_slab
        return top

    def belvedere(self, cx, cy, z0, height=1.45, core=0.72, ring=1.12, posts=8, slab=1.38, spire=(1.22, 24.0), finial=0.5):
        """Open lantern: dark core, ring of stone posts, slab, conical stone spire, metal finial."""
        top = z0 + height
        prism(self.B, ngon(cx, cy, core), z0, top, 'dark', top=False)
        for k in range(posts):
            a = math.pi / posts + k * 2 * math.pi / posts
            prism(self.B, ngon(cx + ring * math.cos(a), cy + ring * math.sin(a), 0.11, 4, math.pi / 4), z0, top, 'stone', top=False)
        geom.oct_slab(self.B, cx, cy, 0, slab, top, top + 0.28)
        if spire:
            pyramid(self.B, ngon(cx, cy, spire[0]), top + 0.28, spire[1], 'stone')
            if finial:
                pyramid(self.B, ngon(cx, cy, 0.14), spire[1] - 0.1, spire[1] + finial - 0.1, 'metal')
        return top + 0.28

    def polygon_stage(self, cx, cy, apothem, z0, z1, ops_fn=lambda f: [], mat='brick', sides=8, corbels=True,
                      course=None, cornice=(0.1, 0.48, 0.4)):
        """One stage of a polygonal (default octagonal) tower: walls with openings from ops_fn(frame)
        (geom op dicts or Win specs with u), optional corbel table under z1 and a projecting slab
        (in, out offsets relative to the apothem, thickness). Returns the slab top."""
        from .facade import _place
        vs = ngon(cx, cy, apothem, sides)
        for k in range(sides):
            f = Frame(vs[k], vs[(k + 1) % sides])
            ops = [(_place(o, f.L / 2) if 'w' in o else o) for o in ops_fn(f)]
            geom.wall(self.B, f, rect_pts(0, f.L, z0, z1), ops, mat)
            if corbels:
                geom.corbel_strip(self.B, f, (0.15, z1), (f.L - 0.15, z1), drop=0.48, bay=0.52)
            if course is not None:
                geom.fbox(self.B, f, 0.1, f.L - 0.1, course, course + 0.2, 0.1, 0.0, 'stone')
        if cornice:
            di, do, t = cornice
            geom.oct_slab(self.B, cx, cy, apothem - di, apothem + do, z1, z1 + t, sides=sides)
            return z1 + t
        return z1

    def column(self, x, y, z0, z1, r=0.15, mat='stone', seg=10):
        geom.column(self.B, x, y, z0, z1, r, mat, seg)

    def colonnade(self, fr, us, v0, v1, r=0.16, w=0.2, mat='stone', arches=True, span_v=None):
        """Free-standing columns at positions us along fr (offset w in front), optionally with a
        stone arcade wall carried on them up to span_v."""
        for u in us:
            x, y = fr.P(u, 0, w)[:2]
            geom.column(self.B, x, y, v0, v1, r, mat)
        if arches and span_v and len(us) > 1:
            ops = [dict(k='arch', u0=a + r * 1.6, u1=b - r * 1.6, v0=v0 - 0.01, v1=v1 + (b - a) / 2 - r * 1.6, fill='dark', d=0.0)
                   for a, b in zip(us, us[1:])]
            geom.shape(self.B, fr, rect_pts(us[0] - r * 2, us[-1] + r * 2, v1, span_v), [geom.op_poly(o) for o in ops],
                       w0=w + r * 2, w1=w - r * 2, mat=mat, outer_sides=True)

    # ------------------------------------------------------------------ site
    def solid(self, x0, x1, y0, y1, top):
        """Collider in Blender XY (converted to game coords for the manifest)."""
        X0, X1 = sorted((x0, x1)); Y0, Y1 = sorted((y0, y1))
        self.solids.append([round(X0, 2), round(X1, 2), round(-Y1, 2), round(-Y0, 2), round(top, 2)])

    def ramp(self, x0, x1, y0, y1, axis, a0, h0, a1, h1):
        """Walkable height field over a Blender-XY rectangle: height goes h0 -> h1 as the `axis`
        coordinate ('x' or 'y') goes a0 -> a1 (clamped)."""
        X0, X1 = sorted((x0, x1)); Y0, Y1 = sorted((y0, y1))
        r = dict(x0=round(X0, 2), x1=round(X1, 2), z0=round(-Y1, 2), z1=round(-Y0, 2), axis='x' if axis == 'x' else 'z',
                 a0=round(a0 if axis == 'x' else -a0, 2), a1=round(a1 if axis == 'x' else -a1, 2), h0=h0, h1=h1)
        self.ramps.append(r)

    def paving(self, poly, z=0.03, mat='paving'):
        poly = geom.ccw(poly)
        for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in poly]]):
            self.G.oface([(poly[k][0], poly[k][1], z) for k in t], mat, (0, 0, 1))

    def stair(self, x, foot, top, height, landing=None, steps=None, axis='y', cheeks=True, cheek_w=0.6,
              rails=(), riser_mat='brick', nosing=True, landing_mat='paving'):
        """Straight flight. axis='y': the flight spans x=(a, b) across and climbs along y from `foot`
        to `top` (either direction); axis='x' swaps roles. `landing`: coordinate where a flat landing
        at `height` ends (towards the building). Records the walkable ramps and cheek-wall solids."""
        a0, a1 = sorted(x)
        n = steps or max(1, round(height / 0.15))
        sgn = 1 if top > foot else -1
        run = abs(top - foot) / n

        def bx(c0, c1, l0, l1, z0, z1, mat, bottom=False):
            (c0, c1), (l0, l1) = sorted((c0, c1)), sorted((l0, l1))
            if axis == 'y':
                box(self.G, c0, c1, l0, l1, z0, z1, mat, bottom=bottom)
            else:
                box(self.G, l0, l1, c0, c1, z0, z1, mat, bottom=bottom)

        end = landing if landing is not None else top
        for k in range(n):
            z1 = height * (k + 1) / n
            front = foot + sgn * run * k
            bx(a0, a1, front, top, z1 - height / n, z1, riser_mat)
            if nosing:
                bx(a0, a1, front, front + sgn * 0.1, z1 - 0.025, z1 + 0.005, 'stone')
        if landing is not None and abs(landing - top) > 0.01:
            bx(a0, a1, top, landing, 0.0, height, landing_mat)
        if axis == 'y':
            self.ramp(a0, a1, foot, top, 'y', foot, 0.0, top, height)
            if landing is not None:
                self.ramp(a0, a1, top, landing, 'y', top, height, landing, height)
        else:
            self.ramp(foot, top, a0, a1, 'x', foot, 0.0, top, height)
            if landing is not None:
                self.ramp(top, landing, a0, a1, 'x', top, height, landing, height)
        if cheeks:
            out = foot - sgn * 0.45
            hc = height + 0.6
            for c0, c1 in ((a0 - cheek_w, a0), (a1, a1 + cheek_w)):
                prof = [(out, 0.0), (end, 0.0), (end, hc), (top, hc), (out, 0.75)]
                self._extrude_along(prof, c0, c1, riser_mat, axis)
                mid = (c0 + c1) / 2
                p = (mid, foot - sgn * 0.5, 0.82); q = (mid, top, hc + 0.07)
                if axis == 'x':
                    p, q = (p[1], p[0], p[2]), (q[1], q[0], q[2])
                beam(self.G, p, q, cheek_w + 0.15, 0.14, 'stone')
                bx(c0 - 0.07, c1 + 0.07, top, end, hc, hc + 0.14, 'stone', bottom=True)
                if axis == 'y':
                    self.solid(c0, c1, out, end, hc + 0.15)
                else:
                    self.solid(out, end, c0, c1, hc + 0.15)
        for c in rails:
            p0 = (c, foot - sgn * 0.2, 0.95); p1 = (c, top, height + 0.95); p2 = (c, top + sgn * 1.3, height + 0.95)
            if axis == 'x':
                p0, p1, p2 = [(p[1], p[0], p[2]) for p in (p0, p1, p2)]
            beam(self.G, p0, p1, 0.06, 0.06, 'metal')
            beam(self.G, p1, p2, 0.06, 0.06, 'metal')
            for t in (0.0, 0.33, 0.66, 1.0):
                l = foot - sgn * 0.1 + (top - foot + sgn * 0.1) * t
                z = height * min(1.0, max(0.0, (l - foot) / (top - foot)))
                p = (c, l, z) if axis == 'y' else (l, c, z)
                beam(self.G, p, (p[0], p[1], z + 0.95), 0.05, 0.05, 'metal')

    def _extrude_along(self, prof, c0, c1, mat, axis):
        """Extrude a (along, z) profile across c0..c1."""
        if axis == 'y':
            geom.extrude_profile_x(self.G, prof, c0, c1, mat)
        else:
            tmp = Acc('tmp')
            geom.extrude_profile_x(tmp, prof, c0, c1, mat)
            for f, m, ao in zip(tmp.F, tmp.M, tmp.AO):
                pts = [(tmp.V[i][1], tmp.V[i][0], tmp.V[i][2]) for i in f]  # swap x/y = mirror: flip winding
                self.G.face(list(reversed(pts)), m, list(reversed(ao)))

    def hedge(self, x0, x1, y0, y1, h=1.28, curb=None, solid=True):
        """Clipped hedge block with a chamfered top edge; curb = 'N'/'S'/'E'/'W' adds a low brick curb
        with stone coping on that side."""
        X0, X1 = sorted((x0, x1)); Y0, Y1 = sorted((y0, y1))
        ch = min(0.35, (Y1 - Y0) / 3)
        geom.extrude_profile_x(self.G, [(Y0, 0.0), (Y1, 0.0), (Y1, h - 0.28), (Y1 - ch, h), (Y0 + ch, h), (Y0, h - 0.28)], X0, X1, 'hedge')
        if curb:
            if curb in ('N', 'S'):
                y = Y1 if curb == 'N' else Y0 - 0.25
                box(self.G, X0, X1, y, y + 0.25, 0.0, 0.32, 'brick'); box(self.G, X0, X1, y - 0.02, y + 0.27, 0.32, 0.38, 'stone')
            else:
                x = X1 if curb == 'E' else X0 - 0.25
                box(self.G, x, x + 0.25, Y0, Y1, 0.0, 0.32, 'brick'); box(self.G, x - 0.02, x + 0.27, Y0, Y1, 0.32, 0.38, 'stone')
        if solid:
            self.solid(X0, X1, Y0, Y1, h)

    def lamp(self, x, y, toward=(1, 0)):
        """Cast-iron campus lamp post with a crook arm and lantern pointing `toward`."""
        G = self.G
        prism(G, ngon(x, y, 0.2, 8), 0.0, 0.55, 'metal')
        prism(G, ngon(x, y, 0.08, 8), 0.55, 4.9, 'metal')
        ax, ay = x + toward[0] * 0.62, y + toward[1] * 0.62
        beam(G, (x, y, 4.75), (ax, ay, 4.75), 0.06, 0.06, 'metal')
        beam(G, (x, y, 4.35), (x + toward[0] * 0.3, y + toward[1] * 0.3, 4.72), 0.04, 0.04, 'metal')
        prism(G, ngon(ax, ay, 0.03, 4), 4.55, 4.75, 'metal', top=False)
        prism(G, ngon(ax, ay, 0.17, 6), 4.12, 4.55, 'lamp', top=False, bottom=True)
        pyramid(G, ngon(ax, ay, 0.22, 6), 4.55, 4.75, 'metal')
        self.solid(x - 0.2, x + 0.2, y - 0.2, y + 0.2, 4.9)

    # ------------------------------------------------------------------ report
    def summary(self):
        tri = lambda a: sum(len(f) - 2 for f in a.F)
        lines = ['%s: building %d tris, grounds %d tris, %d solids, %d ramps' % (
            self.slug, tri(self.B), tri(self.G), len(self.solids), len(self.ramps))]
        if self.osm:
            for e in self.coverage():
                lines.append('WARNING uncovered OSM edge #%d %s len %.1f %s->%s (no facade built along it)' % (
                    e['i'], e['facing'], e['length'], e['p0'], e['p1']))
        lines += ['WARNING ' + w for w in self.warnings]
        return '\n'.join(lines)


def current():
    return _CURRENT[-1] if _CURRENT else None
