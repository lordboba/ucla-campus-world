"""Parametric parking structure for the ucla_arch kit (the leading underscore keeps it from being a spec).

    import _parking as pk
    g = pk.Garage('parking_8', 'way/422876617', roof=7.1, zones=[pk.zone((-244, -121, -345, -260), 9.0)])
    g.build()

What it creates, all in Blender XY (X = game x east, Y = -game z north, Z up; z = 0 is the building's
base ground = terrain.json `bases[osm]`, which the game puts the model on):

  decks        concrete slabs every floor (floor-to-floor ~3.3 m, worked out per roof zone so the top deck
               lands on the roof height you give, normally the LiDAR roof of data/procgen/massing), with a
               switch-back pair of sloped vehicle ramp bays cut through them where they fit
  facade       on every footprint edge: precast spandrel panels (or brick with cast-stone coping) at each
               deck from the slab edge to guard height, open strips between, the roof parapet, perimeter
               columns behind the panels; where the ground outside is higher than an opening (hillside),
               the opening is walled up to the ground (retaining wall)
  structure    interior columns and downstand beams on a 18 m stall module / 8 m bay grid
  cores        stair / elevator towers (auto: rectangular bump-outs of the footprint, else two corners),
               rising above the roof, with a glazed stair slot
  entries      vehicle openings where parking_entrance points meet the footprint, at the deck nearest the
               outside ground, with a height-limit bar
  roof         painted stall lines, light poles (OSM street_lamp points when given), parapet colliders,
               optional link ramps between split-level roof zones, optional turf field / solar canopies
  access       an exterior steel stair along one facade from the ground to the roof (gameplay access: the
               game's height field is single-valued, so the interior ramps cannot be walked)
  corridors    "bridged streets": road corridors (polyline + width) kept clear of columns, walls, slabs
               below the clearance, solids and walk records; `bridge()` spans a deck over one on girders

Walkability recorded for the game: the roof deck (flat cells merged into rectangles), link ramps and
the access stair (b.ramp), parapets / cores / poles (b.solid).
"""

import json
import math
import os

from mathutils import Vector, geometry

import sitekit as sk
from ucla_arch import Building, materials, site_data
from ucla_arch import geom
from ucla_arch.geom import Frame, beam, box, ngon, prism

SLAB = 0.32        # deck slab thickness
GUARD = 1.07       # spandrel / guard top above a deck
PARAPET = 1.1      # roof parapet above the roof deck
STALL_W = 2.65     # stall width
STALL_D = 5.4      # stall depth
AISLE = 7.2        # two-way aisle
MODULE = 2 * STALL_D + AISLE   # 18.0: stall | aisle | stall | (column line between back-to-back stalls)
BAY = 8.0          # column spacing along the module (3 stalls)


# ---------------------------------------------------------------------------------------------- materials


def define_materials():
    sk.define_site_materials()
    d = materials.define
    d('deck', texture=sk._noise_tex((0.50, 0.49, 0.46), 0.10, 48, 21), tile=(4.0, 4.0), rough=0.92)
    d('deck_top', texture=sk._noise_tex((0.44, 0.43, 0.41), 0.12, 60, 24), tile=(5.0, 5.0), rough=0.94)
    d('pcon', texture=sk._noise_tex((0.66, 0.62, 0.55), 0.06, 30, 22), tile=(3.0, 3.0), rough=0.88)
    d('pcon_dark', texture=sk._noise_tex((0.58, 0.57, 0.54), 0.07, 30, 25), tile=(3.0, 3.0), rough=0.9)
    d('stripe', color=(0.90, 0.90, 0.86), rough=0.6)
    d('stripe_y', color=(0.86, 0.66, 0.12), rough=0.6)
    d('asphalt', texture=sk._noise_tex((0.17, 0.17, 0.17), 0.12, 60, 23), tile=(4.0, 4.0), rough=0.95)
    d('turf', texture=sk._noise_tex((0.20, 0.38, 0.12), 0.12, 40, 26), tile=(3.0, 3.0), rough=0.95)
    d('solar', color=(0.05, 0.08, 0.17), metal=0.3, rough=0.25)
    d('pk_glass', color=(0.33, 0.42, 0.46), metal=0.4, rough=0.08)
    d('soffit_dark', texture=sk._noise_tex((0.33, 0.32, 0.30), 0.08, 30, 27), tile=(3.0, 3.0), rough=0.92)
    d('boardform', texture=sk._noise_tex((0.70, 0.64, 0.54), 0.07, 24, 28, streak=0.5), tile=(2.0, 0.6), rough=0.9)
    d('field_turf', texture=sk._noise_tex((0.16, 0.36, 0.14), 0.10, 40, 29), tile=(3.0, 3.0), rough=0.9)
    d('net', color=(0.05, 0.05, 0.05), rough=0.8)
    sk.translucent('net', 0.25)


# ---------------------------------------------------------------------------------------------- 2D helpers


def pip(x, y, poly):
    c = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def area(poly):
    return geom.area2(poly)


def clip_half(poly, a, b, c):
    """Part of convex poly where a*x + b*y + c >= 0."""
    out = []
    n = len(poly)
    for k in range(n):
        p, q = poly[k], poly[(k + 1) % n]
        dp, dq = a * p[0] + b * p[1] + c, a * q[0] + b * q[1] + c
        if dp >= 0:
            out.append(p)
        if (dp >= 0) != (dq >= 0):
            t = dp / (dp - dq)
            out.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
    return out


def _edges_left(conv):
    conv = geom.ccw(conv)
    out = []
    for k in range(len(conv)):
        p, q = conv[k], conv[(k + 1) % len(conv)]
        a, b = -(q[1] - p[1]), (q[0] - p[0])
        out.append((a, b, -(a * p[0] + b * p[1])))
    return out


def clip_convex(poly, conv):
    for a, b, c in _edges_left(conv):
        poly = clip_half(poly, a, b, c)
        if len(poly) < 3:
            return []
    return poly


def subtract_convex(poly, conv):
    """poly (convex) minus conv (convex): a list of convex pieces."""
    out, rest = [], poly
    for a, b, c in _edges_left(conv):
        outside = clip_half(rest, -a, -b, -c)
        if len(outside) >= 3 and abs(area(outside)) > 1e-4:
            out.append(outside)
        rest = clip_half(rest, a, b, c)
        if len(rest) < 3:
            break
    return out


def tessellate(poly):
    tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0.0)) for p in poly]])
    return [[poly[i] for i in t] for t in tris]


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0.0 if L < 1e-12 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L))
    return math.hypot(ax + dx * t - px, ay + dy * t - py)


def zone(rect, roof):
    """A roof zone: an axis-aligned Blender-XY rectangle (x0, x1, y0, y1) whose decks top out at `roof`."""
    x0, x1, y0, y1 = rect
    return dict(poly=[(x0, y0), (x1, y0), (x1, y1), (x0, y1)], roof=roof)


def link(rect, axis, h0, h1):
    """A roof link ramp between split-level zones: Blender-XY rect (x0, x1, y0, y1) rising h0 -> h1 along
    axis 'x' (from x0 to x1) or 'y' (from y0 to y1)."""
    x0, x1, y0, y1 = rect
    return dict(rect=rect, axis=axis, h0=h0, h1=h1, poly=[(x0, y0), (x1, y0), (x1, y1), (x0, y1)])


def corridor(pts, width, name='', clearance=None, margin=0.6):
    """A street that passes through / under the structure: Blender-XY polyline, full width (m)."""
    return dict(pts=[tuple(p) for p in pts], width=width, name=name, clearance=clearance, margin=margin)


def _seg_rect(a, b, half):
    dx, dy = b[0] - a[0], b[1] - a[1]
    L = math.hypot(dx, dy) or 1.0
    ux, uy = dx / L, dy / L
    nx, ny = -uy, ux
    a2 = (a[0] - ux * half, a[1] - uy * half); b2 = (b[0] + ux * half, b[1] + uy * half)
    return [(a2[0] + nx * half, a2[1] + ny * half), (a2[0] - nx * half, a2[1] - ny * half),
            (b2[0] - nx * half, b2[1] - ny * half), (b2[0] + nx * half, b2[1] + ny * half)]


# ---------------------------------------------------------------------------------------------- the garage


class Garage:
    def __init__(self, slug, osm, roof, zones=(), poly=None, f2f=3.3, facing='concrete', name=None,
                 entries=(), lamps=None, cores='auto', corridors=(), links=(), access='auto', ramps=True,
                 field=None, solar=(), review_terrain=True, cover_ramp=False, no_stalls=()):
        define_materials()
        self.b = b = Building(slug, osm=osm, name=name)
        self.B, self.G = b.B, b.G
        self.fp = geom.ccw([tuple(p) for p in poly]) if poly else list(b.footprint)
        self.roof = roof
        self.zones = list(zones)
        self.f2f = f2f
        self.facing = facing
        self.entries = list(entries)
        self.lamps = lamps
        self.cores_spec = cores
        self.corridors = list(corridors)
        self.links = list(links)
        self.access = access
        self.want_ramps = ramps
        self.field = field
        self.solar = list(solar)
        self.review_terrain = review_terrain
        self.cover_ramp = cover_ramp
        self.no_stalls = [list(r) for r in no_stalls]
        tm = json.load(open(os.path.join(site_data.REPO, 'client', 'public', 'world', 'ucla.terrain.json')))
        cx = sum(p[0] for p in self.fp) / len(self.fp); cy = sum(p[1] for p in self.fp) / len(self.fp)
        self.base = tm['bases'].get(b.osm['id']) if b.osm and b.osm.get('id') else None
        if self.base is None:
            self.base = sk.terrain_h(cx, cy)
        self.cx, self.cy = cx, cy
        # local frame along the longest edge
        best = max(range(len(self.fp)), key=lambda i: math.dist(self.fp[i], self.fp[(i + 1) % len(self.fp)]))
        p, q = self.fp[best], self.fp[(best + 1) % len(self.fp)]
        th = math.atan2(q[1] - p[1], q[0] - p[0])
        th = (th + math.pi / 4) % (math.pi / 2) - math.pi / 4       # fold to [-45, 45) deg
        self.c, self.s = math.cos(th), math.sin(th)
        self.th = th
        L = [self.loc(*p) for p in self.fp]
        self.u0, self.u1 = min(p[0] for p in L), max(p[0] for p in L)
        self.v0, self.v1 = min(p[1] for p in L), max(p[1] for p in L)
        # corridor clearance polygons (convex rects)
        self.corr_rects = []
        for c in self.corridors:
            for a, bb in zip(c['pts'], c['pts'][1:]):
                self.corr_rects.append(_seg_rect(a, bb, c['width'] / 2 + c['margin']))
        self.excl = []          # walk-record exclusions (world convex polys)
        self.holes = {}         # level key -> list of world convex polys cut from that deck
        self.report = dict(slug=slug, osm=osm, base=round(self.base, 2))

    # ---------------------------------------------------------------- frames
    def loc(self, x, y):
        dx, dy = x - self.cx, y - self.cy
        return (dx * self.c + dy * self.s, -dx * self.s + dy * self.c)

    def wld(self, u, v):
        return (self.cx + u * self.c - v * self.s, self.cy + u * self.s + v * self.c)

    def lrect(self, u0, u1, v0, v1):
        return [self.wld(u0, v0), self.wld(u1, v0), self.wld(u1, v1), self.wld(u0, v1)]

    def ground(self, x, y):
        """Outside ground relative to the base (model z)."""
        return sk.terrain_h(x, y) - self.base

    def inside(self, x, y):
        return pip(x, y, self.fp)

    def in_corridor(self, x, y, pad=0.0):
        for c in self.corridors:
            for a, bb in zip(c['pts'], c['pts'][1:]):
                if seg_dist(x, y, a[0], a[1], bb[0], bb[1]) < c['width'] / 2 + c['margin'] + pad:
                    return True
        return False

    # ---------------------------------------------------------------- zones
    def zone_of(self, x, y):
        for i, z in enumerate(self.zones):
            if pip(x, y, z['poly']):
                return i
        return -1

    def roof_at(self, x, y):
        i = self.zone_of(x, y)
        return self.zones[i]['roof'] if i >= 0 else self.roof

    def levels(self, zi):
        """Deck heights (z of the deck top) of zone zi (-1 = default), ground excluded."""
        r = self.zones[zi]['roof'] if zi >= 0 else self.roof
        n = max(1, int(round(r / self.f2f)))
        if r / n < 2.6 and n > 1:
            n -= 1
        return [r * k / n for k in range(1, n + 1)]

    def pieces(self):
        """Footprint split into convex pieces tagged with their zone."""
        out = []
        for t in tessellate(self.fp):
            rest = [t]
            for zi, z in enumerate(self.zones):
                nxt = []
                for p in rest:
                    inn = clip_convex(p, z['poly'])
                    if len(inn) >= 3 and abs(area(inn)) > 1e-3:
                        out.append((inn, zi))
                    nxt += subtract_convex(p, z['poly'])
                rest = nxt
            out += [(p, -1) for p in rest if abs(area(p)) > 1e-3]
        return out

    # ---------------------------------------------------------------- build
    def build(self):
        b = self.b
        self._pieces = self.pieces()
        self._cores()
        self._ramp_bays()
        self._decks()
        self._facades()
        self._structure()
        self._core_towers()
        self._roof_furniture()
        self._access_stair()
        self._walk_records()
        if self.review_terrain and not sk.exporting():
            self._review_ground()
        self.report['zones'] = [dict(roof=z['roof'], levels=[round(v, 2) for v in self.levels(i)]) for i, z in enumerate(self.zones)]
        self.report['default'] = dict(roof=self.roof, levels=[round(v, 2) for v in self.levels(-1)])
        out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '.out', self.b.slug)
        os.makedirs(out, exist_ok=True)
        self._report_path = os.path.join(out, 'parking_report.json')
        self._dump()
        return b

    # ---------------------------------------------------------------- cores
    def _cores(self):
        fp = self.fp
        n = len(fp)
        cores = []
        if self.cores_spec == 'auto':
            for i in range(n):
                P = [fp[(i + k) % n] for k in range(4)]
                e = [(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1]) for k in range(3)]
                L = [math.hypot(*v) for v in e]
                if not (3.0 <= L[1] <= 10.0 and 3.5 <= L[0] <= 9.0 and 3.5 <= L[2] <= 9.0):
                    continue
                d0 = (e[0][0] / L[0], e[0][1] / L[0]); d2 = (e[2][0] / L[2], e[2][1] / L[2])
                d1 = (e[1][0] / L[1], e[1][1] / L[1])
                if d0[0] * d2[0] + d0[1] * d2[1] > -0.9 or abs(d0[0] * d1[0] + d0[1] * d1[1]) > 0.2:
                    continue
                cr = lambda a, c: a[0] * c[1] - a[1] * c[0]
                if cr(d0, d1) <= 0 or cr(d1, d2) <= 0:      # both bump corners convex (CCW footprint)
                    continue
                depth = L[0] + 3.0
                c = [P[1], P[2], (P[2][0] - d0[0] * depth, P[2][1] - d0[1] * depth),
                     (P[1][0] - d0[0] * depth, P[1][1] - d0[1] * depth)]
                cores.append(dict(poly=geom.ccw(c), bump=(i, (i + 1) % n, (i + 2) % n)))
            if not cores:
                # two diagonally opposite convex corners, inset 5.5 x 7 m
                cand = []
                for i in range(n):
                    a, p, c = fp[i - 1], fp[i], fp[(i + 1) % n]
                    v1 = (p[0] - a[0], p[1] - a[1]); v2 = (c[0] - p[0], c[1] - p[1])
                    if v1[0] * v2[1] - v1[1] * v2[0] > 0 and math.hypot(*v1) > 8 and math.hypot(*v2) > 8:
                        cand.append(p)
                if cand:
                    ks = [self.loc(*p) for p in cand]
                    i0 = min(range(len(cand)), key=lambda k: ks[k][0] + ks[k][1])
                    i1 = max(range(len(cand)), key=lambda k: ks[k][0] + ks[k][1])
                    for k in sorted({i0, i1}):
                        u, v = ks[k]
                        su = 1 if u < 0 else -1; sv = 1 if v < 0 else -1
                        ua, ub = sorted((u + su * 1.5, u + su * 8.5)); va, vb = sorted((v + sv * 1.5, v + sv * 7.0))
                        poly = self.lrect(ua, ub, va, vb)
                        if all(self.inside(*p) for p in poly):
                            cores.append(dict(poly=poly, bump=None))
        elif self.cores_spec:
            cores = [dict(c, poly=geom.ccw(list(c['poly'])), bump=None) if isinstance(c, dict) else dict(poly=geom.ccw(list(c)), bump=None)
                     for c in self.cores_spec]
        self.cores = [c for c in cores if not any(self.in_corridor(*p) for p in c['poly'])]
        self.core_edges = set()
        for c in self.cores:
            if c['bump']:
                self.core_edges.update(c['bump'])
            else:
                mx = sum(p[0] for p in c['poly']) / len(c['poly']); my = sum(p[1] for p in c['poly']) / len(c['poly'])
                grown = [(mx + (p[0] - mx) * 1.06 + math.copysign(0.2, p[0] - mx), my + (p[1] - my) * 1.06 + math.copysign(0.2, p[1] - my))
                         for p in c['poly']]
                for i in range(n):
                    a, q = fp[i], fp[(i + 1) % n]
                    if pip((a[0] + q[0]) / 2, (a[1] + q[1]) / 2, grown):
                        self.core_edges.add(i)
        self.excl += [c['poly'] for c in self.cores]
        self.report['cores'] = len(self.cores)

    # ---------------------------------------------------------------- vehicle ramp bays
    def _ramp_bays(self):
        self.bays = None
        if not self.want_ramps:
            return
        # the largest zone
        areas = {}
        for p, zi in self._pieces:
            areas[zi] = areas.get(zi, 0.0) + abs(area(p))
        zi = max(areas, key=areas.get)
        lv = self.levels(zi)
        f2f = lv[0]
        pts = [self.loc(*p) for poly, z in self._pieces if z == zi for p in poly]
        ua, ub = min(p[0] for p in pts), max(p[0] for p in pts)
        va, vb = min(p[1] for p in pts), max(p[1] for p in pts)
        Lr = min(max(f2f / 0.065, 16.0), 0.55 * (ub - ua))
        if f2f / Lr > 0.16 or vb - va < 26:
            return
        W = 6.0
        um = (ua + ub) / 2
        for vc in [va + 18.0 + W, (va + vb) / 2, vb - 18.0 - W, va + 6.6 + W, vb - 6.6 - W]:
            r = (um - Lr / 2, um + Lr / 2, vc - W, vc + W)
            ok = True
            for u in (r[0] - 1, (r[0] + r[1]) / 2, r[1] + 1):
                for v in (r[2] - 1, vc, r[3] + 1):
                    x, y = self.wld(u, v)
                    if not self.inside(x, y) or self.zone_of(x, y) != zi or self.in_corridor(x, y, 2.0) or \
                            any(pip(x, y, c['poly']) for c in self.cores):
                        ok = False
            if ok:
                self.bays = dict(zone=zi, u0=r[0], u1=r[1], vA=(vc - W, vc), vB=(vc, vc + W), levels=lv)
                break
        if self.bays:
            self.report['ramp_bay'] = dict(length=round(Lr, 1), slope=round(f2f / Lr, 3))

    def _bay_poly(self, which):
        bb = self.bays
        v = bb['vA'] if which == 'A' else bb['vB']
        return self.lrect(bb['u0'], bb['u1'], v[0], v[1])

    # ---------------------------------------------------------------- decks
    def _deck_holes(self, zi, k, n):
        """World convex holes in deck k (1..n) of zone zi."""
        holes = []
        bb = self.bays
        if bb and bb['zone'] == zi:
            if k < n:
                holes += [self._bay_poly('A'), self._bay_poly('B')]
            elif not self.cover_ramp:
                holes.append(self._bay_poly('A' if (n - 1) % 2 == 0 else 'B'))
        return holes

    def _decks(self):
        B = self.B
        for zi in sorted({z for _, z in self._pieces}):
            lv = self.levels(zi)
            n = len(lv)
            for k, z in enumerate(lv, 1):
                holes = self._deck_holes(zi, k, n)
                cut = list(holes)
                if z - SLAB < 6.0:
                    cut += self.corr_rects
                if k == n:
                    cut += [l['poly'] for l in self.links]
                top_mat = 'deck_top' if k == n else 'deck'
                for poly, pz in self._pieces:
                    if pz != zi:
                        continue
                    parts = [poly]
                    for h in cut:
                        parts = [q for p in parts for q in subtract_convex(p, h)]
                    for p in parts:
                        B.oface([(x, y, z) for x, y in p], top_mat, (0, 0, 1))
                        B.oface([(x, y, z - SLAB) for x, y in p], 'pcon', (0, 0, -1), geom.AO_SOFFIT)
                # hole rims (inside faces) + guard upstands round the roof hole
                for h in holes:
                    for a, c in zip(h, h[1:] + h[:1]):
                        mx, my = (a[0] + c[0]) / 2, (a[1] + c[1]) / 2
                        cxh = sum(p[0] for p in h) / 4; cyh = sum(p[1] for p in h) / 4
                        want = (cxh - mx, cyh - my, 0)
                        B.oface([(a[0], a[1], z - SLAB), (c[0], c[1], z - SLAB), (c[0], c[1], z), (a[0], a[1], z)], 'pcon', want)
                        if k == n:
                            self._wall_seg(a, c, z, z + 1.0, 0.2, 'pcon', want)
                if k == n:
                    self.excl += holes
            # ramps of this zone
            bb = self.bays
            if bb and bb['zone'] == zi:
                zs = [0.0] + lv
                for k in range(n):
                    which = 'A' if k % 2 == 0 else 'B'
                    va, vb = bb['vA'] if which == 'A' else bb['vB']
                    ua, ub = (bb['u0'], bb['u1']) if k % 2 == 0 else (bb['u1'], bb['u0'])
                    z0, z1 = zs[k], zs[k + 1]
                    P = lambda u, v, z: (*self.wld(u, v), z)
                    top = [P(ua, va, z0), P(ub, va, z1), P(ub, vb, z1), P(ua, vb, z0)]
                    B.oface(top, 'deck', (0, 0, 1))
                    if k > 0:
                        B.oface([(p[0], p[1], p[2] - SLAB) for p in top], 'pcon', (0, 0, -1), geom.AO_SOFFIT)
                        for v, s in ((va, -1), (vb, 1)):
                            wx, wy = -self.s * s, self.c * s
                            B.oface([P(ua, v, z0 - SLAB), P(ub, v, z1 - SLAB), P(ub, v, z1), P(ua, v, z0)], 'pcon', (wx, wy, 0))
                    # low curb between the two bays
                    vm = bb['vA'][1]
                    a, c = self.wld(ua, vm), self.wld(ub, vm)
                    self._sloped_wall(a, c, z0, z1, 0.9, 0.2, 'pcon')

    def _dump(self):
        self.report['solids'] = len(self.b.solids)
        self.report['ramps'] = len(self.b.ramps)
        with open(self._report_path, 'w') as f:
            json.dump(self.report, f, indent=1)

    def _wall_seg(self, a, c, z0, z1, t, mat, want=None):
        fr = Frame(a, c)
        geom.fbox(self.B, fr, 0, fr.L, z0, z1, -t / 2, t / 2, mat)

    def _sloped_wall(self, a, c, z0, z1, h, t, mat):
        fr = Frame(a, c)
        P = fr.P
        for w, s in ((-t / 2, -1), (t / 2, 1)):
            self.B.oface([P(0, z0, w), P(fr.L, z1, w), P(fr.L, z1 + h, w), P(0, z0 + h, w)], mat, tuple(fr.n * s))
        self.B.oface([P(0, z0 + h, -t / 2), P(fr.L, z1 + h, -t / 2), P(fr.L, z1 + h, t / 2), P(0, z0 + h, t / 2)], mat, (0, 0, 1))

    # ---------------------------------------------------------------- facades
    def _edge_segments(self, a, c):
        """Split edge a->c at roof-zone boundaries: [(u0, u1, zone)]."""
        fr = Frame(a, c)
        cuts = [0.0, fr.L]
        for z in self.zones:
            q = z['poly']
            for k in range(len(q)):
                p1, p2 = q[k], q[(k + 1) % len(q)]
                hit = geometry.intersect_line_line_2d(Vector(a), Vector(c), Vector(p1), Vector(p2))
                if hit is not None:
                    u = (Vector(hit) - Vector(a)).length
                    if 0.3 < u < fr.L - 0.3:
                        cuts.append(u)
        cuts = sorted(cuts)
        out = []
        for u0, u1 in zip(cuts, cuts[1:]):
            if u1 - u0 < 0.05:
                continue
            m = fr.P((u0 + u1) / 2, 0, -0.8)
            out.append((u0, u1, self.zone_of(m.x, m.y)))
        return out

    def _entry_at(self, fr, u0, u1, levels):
        """Entries on this edge span: list of (ua, ub, level index 0..n)."""
        out = []
        for e in self.entries:
            x, y = e[0], e[1]
            w = e[2] if len(e) > 2 else 7.5
            p = Vector((x, y, 0)) - fr.o
            u = p.dot(fr.d); d = abs(p.dot(fr.n))
            if d > 6.0 or u < u0 - 1 or u > u1 + 1:
                continue
            g = self.ground(*fr.P(u, 0, 2.5)[:2])
            zs = [0.0] + levels
            k = min(range(len(zs)), key=lambda i: abs(zs[i] - g))
            if len(e) > 3 and e[3] is not None:
                k = max(0, min(len(levels), e[3]))
            out.append((u - w / 2, u + w / 2, k))
        return out

    def _facades(self):
        fp = self.fp
        n = len(fp)
        B = self.B
        brick = self.facing == 'brick'
        pmat = 'brick' if brick else 'pcon'
        self.parapet_segs = []
        n_entries = 0
        for i in range(n):
            a, c = fp[i], fp[(i + 1) % n]
            fr = Frame(a, c)
            if fr.L < 0.3:
                continue
            self.b._note_frame(fr)
            if i in self.core_edges:
                continue
            for (s0, s1, zi) in self._edge_segments(a, c):
                lv = self.levels(zi)
                nl = len(lv)
                roof = lv[-1]
                L = s1 - s0
                nb = max(1, int(round(L / BAY)))
                bw = L / nb
                ents = self._entry_at(fr, s0, s1, lv)
                n_entries += len(ents)
                for j in range(nb):
                    ua, ub = s0 + j * bw, s0 + (j + 1) * bw
                    um = (ua + ub) / 2
                    mid = fr.P(um, 0, -0.6)
                    if self.in_corridor(mid.x, mid.y):
                        # bridged street: keep only what is above the clearance
                        continue
                    # outside ground along the bay (hillside fill)
                    gs = [self.ground(*fr.P(ua + (ub - ua) * t, 0, 1.5)[:2]) for t in (0.1, 0.5, 0.9)]
                    gmax = max(gs)
                    zs = [0.0] + lv
                    bands = []   # (v0, v1) of panel per level
                    for k, z in enumerate(zs):
                        if k == 0:
                            v0, v1 = 0.0, 0.9
                        elif k == nl:
                            v0, v1 = z - SLAB, z + PARAPET
                        else:
                            v0, v1 = z - SLAB, z + GUARD
                        bands.append((k, v0, v1))
                    for k, v0, v1 in bands:
                        spans = [(ua, ub)]
                        for ea, eb, ek in ents:
                            if ek != k:
                                continue
                            nxt = []
                            for sa, sb in spans:
                                if eb <= sa or ea >= sb:
                                    nxt.append((sa, sb)); continue
                                if ea > sa:
                                    nxt.append((sa, ea))
                                if eb < sb:
                                    nxt.append((eb, sb))
                                if k > 0:   # keep the slab edge across the opening
                                    geom.fbox(B, fr, max(sa, ea), min(sb, eb), zs[k] - SLAB, zs[k], -0.2, 0.0, 'pcon')
                            spans = nxt
                        for sa, sb in spans:
                            if sb - sa < 0.2:
                                continue
                            gap = 0.025 if not brick else 0.0
                            geom.fbox(B, fr, sa + gap, sb - gap, v0, v1, -0.2, 0.0, pmat)
                            if brick:
                                geom.fbox(B, fr, sa, sb, v1 - 0.12, v1, -0.26, 0.06, 'stone')
                            elif k == nl:
                                geom.fbox(B, fr, sa, sb, v1 - 0.06, v1, -0.24, 0.04, 'pcon_dark')
                    # retaining fill where the outside ground is above an opening
                    for (k0, a0, b0), (k1, a1, b1) in zip(bands, bands[1:]):
                        lo, hi = b0, a1
                        if gmax > lo + 0.15 and hi > lo:
                            top = min(hi, gmax + 0.25)
                            geom.fbox(B, fr, ua, ub, lo, top, -0.18, -0.04, 'pcon_dark')
                    if brick and j > 0:
                        geom.fbox(B, fr, ua - 0.35, ua + 0.35, 0.0, roof + PARAPET + 0.15, -0.05, 0.12, 'brick')
                        geom.fbox(B, fr, ua - 0.42, ua + 0.42, roof + PARAPET + 0.15, roof + PARAPET + 0.3, -0.1, 0.18, 'stone')
                    # perimeter column behind the panels
                    if j > 0 and fr.L > 6:
                        p = fr.P(ua, 0, -0.55)
                        if self.inside(p.x, p.y) and not self.in_corridor(p.x, p.y):
                            prism(B, self._sq(p.x, p.y, 0.27), 0.0, roof - SLAB, 'pcon', top=False)
                    # entry clearance bars
                    for ea, eb, ek in ents:
                        if ek < nl and ea < ub and eb > ua and ua <= (ea + eb) / 2 < ub:
                            zb = zs[ek] + 2.25
                            geom.fbox(B, fr, ea, eb, zb, zb + 0.16, 0.25, 0.4, 'stripe_y')
                            for u in (ea, eb):
                                geom.fbox(B, fr, u - 0.03, u + 0.03, zb + 0.16, zs[ek + 1] - SLAB, 0.3, 0.36, 'metal')
                self.parapet_segs.append((fr, s0, s1, roof))
        self.report['entries'] = n_entries

    def _sq(self, x, y, r):
        return [self.wld(*(lambda u, v: (u + du, v + dv))(*self.loc(x, y))) for du, dv in ((-r, -r), (r, -r), (r, r), (-r, r))]

    # ---------------------------------------------------------------- columns + beams
    def _structure(self):
        B = self.B
        lines = []
        v = self.v0 + MODULE
        while v < self.v1 - 4.0:
            lines.append(v)
            v += MODULE
        self.col_lines = lines
        nb = 0
        for v in lines:
            u = self.u0 + BAY
            while u < self.u1 - 1.0:
                x, y = self.wld(u, v)
                if self._clear_inside(x, y, 1.0):
                    roof = self.roof_at(x, y)
                    prism(B, self._sq(x, y, 0.3), 0.0, roof - SLAB, 'pcon', top=False)
                u += BAY
            # downstand beams under each deck, per run inside the footprint
            for zi in sorted({z for _, z in self._pieces}):
                for z in self.levels(zi):
                    run = None
                    u = self.u0
                    while u <= self.u1 + 1.0:
                        x, y = self.wld(u, v)
                        ok = self.inside(x, y) and self.zone_of(x, y) == zi and not self._in_bay(x, y) and \
                            not (z - SLAB < 6.0 and self.in_corridor(x, y))
                        if ok and run is None:
                            run = u
                        if not ok and run is not None:
                            if u - run > 2.0:
                                a, c = self.wld(run, v), self.wld(u - 1.0, v)
                                fr = Frame(a, c)
                                geom.fbox(B, fr, 0, fr.L, z - SLAB - 0.55, z - SLAB, -0.22, 0.22, 'pcon')
                                nb += 1
                            run = None
                        u += 1.0
        self.report['beams'] = nb

    def _in_bay(self, x, y):
        if not self.bays:
            return False
        return pip(x, y, self._bay_poly('A')) or pip(x, y, self._bay_poly('B'))

    def _clear_inside(self, x, y, m):
        if not self.inside(x, y) or self.in_corridor(x, y):
            return False
        for dx, dy in ((m, 0), (-m, 0), (0, m), (0, -m)):
            if not self.inside(x + dx, y + dy):
                return False
        if self._in_bay(x, y) or any(pip(x, y, c['poly']) for c in self.cores):
            return False
        return True

    # ---------------------------------------------------------------- cores
    def _core_towers(self):
        B = self.B
        brick = self.facing == 'brick'
        wmat = 'brick' if brick else 'pcon'
        for c in self.cores:
            poly = c['poly']
            mx = sum(p[0] for p in poly) / 4; my = sum(p[1] for p in poly) / 4
            roof = max(self.roof_at(*p) for p in [(mx, my)] + [((p[0] + mx) / 2, (p[1] + my) / 2) for p in poly])
            top = c.get('top', roof + 3.4)
            wmat = c.get('mat', 'brick' if brick else 'pcon')
            prism(B, poly, 0.0, top, wmat)
            prism(B, [((p[0] - mx) * 1.04 + mx, (p[1] - my) * 1.04 + my) for p in poly], top, top + 0.25, 'pcon_dark', bottom=True)
            half = [((p[0] - mx) * 0.45 + mx + (poly[0][0] - mx) * 0.2, (p[1] - my) * 0.45 + my + (poly[0][1] - my) * 0.2) for p in poly]
            prism(B, half, top + 0.25, top + 1.5, wmat)
            for k in range(4):
                a, q = poly[k], poly[(k + 1) % 4]
                fr = Frame(a, q)
                out = fr.P(fr.L / 2, 0, 1.2)
                if (self.inside(out.x, out.y) and not c.get('glass_all')) or fr.L < 3.0:
                    continue
                gw = min(2.4, fr.L * 0.45)
                u0 = fr.L / 2 - gw / 2
                geom.fbox(B, fr, u0, u0 + gw, 0.4, top - 0.6, 0.0, 0.05, 'pk_glass')
                for t in range(1, int((top - 1.0) / 3.3) + 1):
                    geom.fbox(B, fr, u0, u0 + gw, 0.4 + t * 3.3 - 0.08, 0.4 + t * 3.3 + 0.08, 0.0, 0.09, 'metal')
                geom.fbox(B, fr, u0 - 0.08, u0, 0.4, top - 0.6, 0.0, 0.1, 'metal')
                geom.fbox(B, fr, u0 + gw, u0 + gw + 0.08, 0.4, top - 0.6, 0.0, 0.1, 'metal')
            xs = [p[0] for p in poly]; ys = [p[1] for p in poly]
            self.b.solid(min(xs), max(xs), min(ys), max(ys), top + 0.25)

    # ---------------------------------------------------------------- roof
    def _roof_ok(self, x, y, m=0.7):
        if not self._clear_inside(x, y, m):
            return False
        return not any(pip(x, y, e) for e in self.excl) and not any(pip(x, y, l['poly']) for l in self.links)

    def _roof_furniture(self):
        B = self.B
        nlines = 0
        # stall rows on the module: | stall | aisle | stall | column line | ...
        v = self.v0
        rows = []
        while v + STALL_D < self.v1:
            rows.append((v + 0.2, v + STALL_D))
            v2 = v + STALL_D + AISLE
            if v2 + STALL_D < self.v1:
                rows.append((v2, v2 + STALL_D - 0.2))
            v = v2 + STALL_D
        for va, vb in rows:
            u = self.u0 + 0.8
            while u < self.u1 - 0.5:
                a, c = self.wld(u, va), self.wld(u, vb)
                skip = any(r[0] <= a[0] <= r[1] and r[2] <= a[1] <= r[3] for r in self.no_stalls)
                if not skip and self._roof_ok(*a, 0.5) and self._roof_ok(*c, 0.5) and self.zone_of(*a) == self.zone_of(*c):
                    z = self.roof_at(*a) + 0.012
                    q = [self.wld(u - 0.06, va), self.wld(u + 0.06, va), self.wld(u + 0.06, vb), self.wld(u - 0.06, vb)]
                    B.oface([(x, y, z) for x, y in q], 'stripe', (0, 0, 1))
                    nlines += 1
                u += STALL_W
        self.report['stall_lines'] = nlines
        # light poles
        poles = []
        if self.lamps is not None:
            poles = [tuple(p) for p in self.lamps]
        else:
            for v in getattr(self, 'col_lines', []):
                u = self.u0 + BAY * 2
                while u < self.u1 - BAY:
                    x, y = self.wld(u, v)
                    if self._roof_ok(x, y, 1.0):
                        poles.append((x, y))
                    u += BAY * 4
        for x, y in poles:
            z = self.roof_at(x, y)
            prism(B, ngon(x, y, 0.32, 8), z, z + 0.7, 'pcon')
            prism(B, ngon(x, y, 0.1, 6), z + 0.7, z + 8.0, 'metal')
            for s in (1, -1):
                hx, hy = self.wld(*(lambda u, v: (u + s * 0.9, v))(*self.loc(x, y)))
                beam(B, (x, y, z + 7.9), (hx, hy, z + 7.9), 0.08, 0.08, 'metal')
                box(B, hx - 0.3, hx + 0.3, hy - 0.2, hy + 0.2, z + 7.72, z + 7.9, 'metal', bottom=False)
                B.oface([(hx - 0.27, hy - 0.17, z + 7.71), (hx + 0.27, hy - 0.17, z + 7.71), (hx + 0.27, hy + 0.17, z + 7.71),
                         (hx - 0.27, hy + 0.17, z + 7.71)], 'lamp', (0, 0, -1))
            self.b.solid(x - 0.35, x + 0.35, y - 0.35, y + 0.35, z + 0.7)
        self.report['light_poles'] = len(poles)
        # parapet colliders
        for fr, s0, s1, roof in self.parapet_segs:
            p0, p1 = fr.P(s0, 0, -0.25), fr.P(s1, 0, -0.25)
            if abs(fr.d.x) > 0.999 or abs(fr.d.y) > 0.999:
                q0, q1 = fr.P(s0, 0, 0), fr.P(s1, 0, -0.3)
                if not (self.in_corridor(p0.x, p0.y) and self.in_corridor(p1.x, p1.y)):
                    self.b.solid(min(q0.x, q1.x), max(q0.x, q1.x), min(q0.y, q1.y), max(q0.y, q1.y), roof + PARAPET)
            else:
                u = s0
                while u < s1:
                    q = fr.P(min(u + 0.5, s1), 0, -0.25)
                    self.b.solid(q.x - 0.3, q.x + 0.3, q.y - 0.3, q.y + 0.3, roof + PARAPET)
                    u += 1.0
        # link ramps between roof zones
        for l in self.links:
            x0, x1, y0, y1 = l['rect']
            z0, z1 = l['h0'], l['h1']
            if l['axis'] == 'x':
                q = [(x0, y0, z0), (x1, y0, z1), (x1, y1, z1), (x0, y1, z0)]
                self.b.ramp(x0, x1, y0, y1, 'x', x0, z0, x1, z1)
            else:
                q = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z1), (x0, y1, z1)]
                self.b.ramp(x0, x1, y0, y1, 'y', y0, z0, y1, z1)
            B.oface(q, 'deck_top', (0, 0, 1))
            B.oface([(p[0], p[1], p[2] - SLAB) for p in q], 'pcon', (0, 0, -1), geom.AO_SOFFIT)
        # zone steps: vertical face + guard rail on the higher side
        self._zone_steps()
        if self.field:
            self._field(*self.field)
        for r in self.solar:
            self._solar(r)

    def _zone_steps(self):
        """Vertical face + guard wall where two roof zones meet (runs merged per zone edge)."""
        B = self.B
        for z in self.zones:
            q = z['poly']
            for k in range(len(q)):
                a, c = q[k], q[(k + 1) % len(q)]
                fr = Frame(a, c)
                runs, cur = [], None
                u = 0.0
                while u < fr.L - 0.01:
                    u1 = min(fr.L, u + 0.5)
                    m = fr.P((u + u1) / 2, 0, 0)
                    pin, pout = fr.P((u + u1) / 2, 0, -0.4), fr.P((u + u1) / 2, 0, 0.4)
                    key = None
                    if self.inside(pin.x, pin.y) and self.inside(pout.x, pout.y) and \
                            not any(pip(m.x, m.y, l['poly']) for l in self.links):
                        zi, zo = self.roof_at(pin.x, pin.y), self.roof_at(pout.x, pout.y)
                        if abs(zi - zo) > 0.05:
                            key = (zi, zo)
                    if cur and key != cur[2]:
                        runs.append(cur); cur = None
                    if key and cur is None:
                        cur = [u, u1, key]
                    elif key:
                        cur[1] = u1
                    u = u1
                if cur:
                    runs.append(cur)
                for u0, u1, (zi, zo) in runs:
                    lo, hi = sorted((zi, zo))
                    P0, P1 = fr.P(u0, 0, 0), fr.P(u1, 0, 0)
                    want = tuple(fr.n) if zo < zi else tuple(-fr.n)
                    B.oface([(P0.x, P0.y, lo - SLAB), (P1.x, P1.y, lo - SLAB), (P1.x, P1.y, hi), (P0.x, P0.y, hi)], 'pcon', want)
                    w = -0.1 if zi > zo else 0.1
                    geom.fbox(B, fr, u0, u1, hi, hi + 1.0, w - 0.1, w + 0.1, 'pcon')
                    geom.fbox(B, fr, u0, u1, hi + 1.0, hi + 1.06, w - 0.13, w + 0.13, 'pcon_dark')
                    a2, c2 = fr.P(u0, 0, w), fr.P(u1, 0, w)
                    if abs(fr.d.x) > 0.999 or abs(fr.d.y) > 0.999:
                        self.b.solid(min(a2.x, c2.x) - 0.1, max(a2.x, c2.x) + 0.1, min(a2.y, c2.y) - 0.1, max(a2.y, c2.y) + 0.1, hi + 1.0)
                    else:
                        uu = u0
                        while uu < u1:
                            mm = fr.P(min(uu + 0.5, u1), 0, w)
                            self.b.solid(mm.x - 0.3, mm.x + 0.3, mm.y - 0.3, mm.y + 0.3, hi + 1.0)
                            uu += 1.0

    def _field(self, u0, u1, v0, v1, fence=4.0):
        B = self.B
        q = self.lrect(u0, u1, v0, v1)
        z = self.roof_at(*self.wld((u0 + u1) / 2, (v0 + v1) / 2)) + 0.03
        B.oface([(x, y, z) for x, y in q], 'turf', (0, 0, 1))
        for k in range(4):
            a, c = q[k], q[(k + 1) % 4]
            fr = Frame(a, c)
            n = max(1, int(fr.L / 3.0))
            for j in range(n + 1):
                p = fr.P(fr.L * j / n, 0, 0)
                prism(B, ngon(p.x, p.y, 0.05, 6), z, z + fence, 'metal', top=True)
            geom.fbox(B, fr, 0, fr.L, z + fence - 0.06, z + fence, -0.03, 0.03, 'metal')
        self.excl.append(q)

    def _solar(self, r):
        B = self.B
        u0, u1, v0, v1 = r
        z = self.roof_at(*self.wld((u0 + u1) / 2, (v0 + v1) / 2))
        lo, hi = z + 3.0, z + 4.2
        P = lambda u, v, zz: (*self.wld(u, v), zz)
        B.oface([P(u0, v0, lo), P(u1, v0, lo), P(u1, v1, hi), P(u0, v1, hi)], 'solar', (0, 0, 1))
        B.oface([P(u0, v0, lo - 0.05), P(u1, v0, lo - 0.05), P(u1, v1, hi - 0.05), P(u0, v1, hi - 0.05)], 'metal', (0, 0, -1))
        u = u0 + 1.0
        while u < u1:
            vm = (v0 + v1) / 2
            x, y = self.wld(u, vm)
            prism(B, ngon(x, y, 0.12, 6), z, (lo + hi) / 2, 'steel_white')
            self.b.solid(x - 0.15, x + 0.15, y - 0.15, y + 0.15, (lo + hi) / 2)
            u += 9.0

    # ---------------------------------------------------------------- exterior access stair
    def _stair_fits(self, fr, ua, ub, W):
        z = site_data.zone(self.b.zone)
        for t in range(0, 21):
            u = ua + (ub - ua) * t / 20
            for w in (0.3, W / 2, W + 0.3):
                p = fr.P(u, 0, w)
                if self.inside(p.x, p.y) or self.in_corridor(p.x, p.y, 1.0):
                    return False
                gx, gz = p.x, -p.y
                for r in z['roads']:
                    pts = r['points']
                    for a, c in zip(pts, pts[1:]):
                        if seg_dist(gx, gz, a[0], a[1], c[0], c[1]) < r.get('width', 6) / 2 + 0.6:
                            return False
                for ob in z['buildings']:
                    if ob['id'] == self.b.osm['id']:
                        continue
                    xs = [q[0] for q in ob['footprint']]; zs = [q[1] for q in ob['footprint']]
                    if min(xs) - 1 < gx < max(xs) + 1 and min(zs) - 1 < gz < max(zs) + 1 and pip(gx, gz, ob['footprint']):
                        return False
        return True

    def _access_stair(self):
        if not self.access:
            self.report['access'] = None
            return
        W = 1.6
        RISE, RUN, PER, LAND = 0.18, 0.29, 12, 1.4
        fp = self.fp
        n = len(fp)
        cands = []
        if self.access == 'auto':
            order = sorted(range(n), key=lambda i: -math.dist(fp[i], fp[(i + 1) % n]))
        else:
            order = [self.access['edge']]
        for i in order:
            if i in self.core_edges:
                continue
            fr = Frame(fp[i], fp[(i + 1) % n])
            if fr.L < 12:
                continue
            for u_top in ([self.access['u']] if self.access != 'auto' and 'u' in self.access else
                          [fr.L * t for t in (0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9)]):
                for sgn in (1, -1):
                    top_pt = fr.P(u_top, 0, -1.0)
                    roof = self.roof_at(top_pt.x, top_pt.y)
                    if not self.inside(top_pt.x, top_pt.y) or self.in_corridor(top_pt.x, top_pt.y):
                        continue
                    # run length for the height from the ground at the foot (iterate once)
                    g = self.ground(*fr.P(u_top, 0, 1.0)[:2])
                    for _ in range(3):
                        h = roof - g
                        steps = max(1, int(math.ceil(h / RISE)))
                        nl = (steps - 1) // PER
                        R = steps * RUN + nl * LAND
                        u_foot = u_top - sgn * R
                        g = self.ground(*fr.P(u_foot, 0, 1.0)[:2])
                    ua, ub = sorted((u_foot, u_top))
                    if ua < 0.5 or ub > fr.L - 0.5:
                        continue
                    if self._stair_fits(fr, ua - sgn * 1.5 if sgn > 0 else ua, ub + (1.5 if sgn < 0 else 0), W + 0.3):
                        cands.append((fr, i, u_top, sgn, g, roof))
                        break
                if cands:
                    break
            if cands:
                break
        if not cands:
            self.report['access'] = None
            self.b.warn('parking: no room found for an exterior access stair (roof not reachable in game)')
            return
        fr, i, u_top, sgn, g, roof = cands[0]
        self._build_stair(fr, u_top, sgn, g, roof, W, RISE, RUN, PER, LAND)
        p = fr.P(u_top, 0, W / 2)
        self.report['access'] = dict(edge=i, top=(round(p.x, 1), round(p.y, 1)), foot_ground=round(g, 2), roof=round(roof, 2))

    def _build_stair(self, fr, u_top, sgn, g, roof, W, RISE, RUN, PER, LAND):
        G = self.G
        h = roof - g
        steps = max(1, int(math.ceil(h / RISE)))
        rise = h / steps
        w0, w1 = 0.25, 0.25 + W
        u = u_top - sgn * (steps * RUN + ((steps - 1) // PER) * LAND)
        z = g
        segs = []
        k = 0
        while k < steps:
            n = min(PER, steps - k)
            ua = u
            for j in range(n):
                z1 = z + rise
                u0, u1 = sorted((u, u + sgn * RUN))
                geom.fbox(G, fr, u0, u1, z1 - 0.05, z1, w0, w1, 'steel_black')
                geom.fbox(G, fr, u0, u1, z1 - 0.04, z1 + 0.005, w0 + 0.05, w1 - 0.05, 'pcon')
                u += sgn * RUN
                z = z1
            segs.append(('flight', ua, u, z - n * rise, z))
            k += n
            if k < steps:
                segs.append(('land', u, u + sgn * LAND, z, z))
                u0, u1 = sorted((u, u + sgn * LAND))
                geom.fbox(G, fr, u0, u1, z - 0.12, z, w0, w1, 'pcon')
                u += sgn * LAND
        # stringers, posts, rail, landing at the top through the parapet
        for w in (w0 + 0.04, w1 - 0.04):
            a = fr.P(u_top - sgn * (steps * RUN + ((steps - 1) // PER) * LAND), g - 0.1, w)
            c = fr.P(u_top, roof, w)
            beam(G, tuple(a), tuple(c), 0.1, 0.3, 'steel_black')
            for t in (0.2, 0.45, 0.7, 0.95):
                q = Vector(a).lerp(Vector(c), t)
                gq = self.ground(q.x, q.y)
                if q.z - gq > 0.5:
                    beam(G, (q.x, q.y, gq), (q.x, q.y, q.z - 0.15), 0.14, 0.14, 'steel_black')
        ra = fr.P(u_top - sgn * (steps * RUN + ((steps - 1) // PER) * LAND), g + 1.0, w1)
        rc = fr.P(u_top, roof + 1.0, w1)
        sk.tube(G, [tuple(ra), tuple(rc), tuple(fr.P(u_top + sgn * 1.0, roof + 1.0, w1))], 0.03, 'metal', seg=6)
        u0, u1 = sorted((u_top, u_top + sgn * 1.2))
        geom.fbox(G, fr, u0, u1, roof - 0.15, roof, -0.4, w1, 'pcon')
        # walk records (axis-aligned edges exact, otherwise approximated cell by cell)
        for kind, a, c, z0, z1 in segs + [('land', u_top, u_top + sgn * 1.2, roof, roof)]:
            self._ramp_frame(fr, a, c, w0 if kind != 'land' or a != u_top else -0.6, w1, z0, z1)
        # rail collider along the outer side
        pa, pc = fr.P(u_top - sgn * (steps * RUN + ((steps - 1) // PER) * LAND) + sgn * 1.5, 0, w1 + 0.05), fr.P(u_top, 0, w1 + 0.12)
        if abs(fr.d.x) > 0.999 or abs(fr.d.y) > 0.999:
            self.b.solid(min(pa.x, pc.x) - 0.06, max(pa.x, pc.x) + 0.06, min(pa.y, pc.y) - 0.06, max(pa.y, pc.y) + 0.06, g + 1.0)
        # gap in the parapet colliders at the stair head: remove solids overlapping the landing
        hx = fr.P(u_top + sgn * 0.6, 0, -0.3)
        keep = []
        for s in self.b.solids:
            x0, x1, z0, z1, top = s
            if x0 - 0.1 <= hx.x <= x1 + 0.1 and z0 - 0.1 <= -hx.y <= z1 + 0.1 and abs(top - (roof + PARAPET)) < 0.05:
                # split the parapet solid around the opening
                gx0, gx1 = sorted((fr.P(u_top - 0.2, 0, 0).x, fr.P(u_top + sgn * 1.4, 0, 0).x))
                gz0, gz1 = sorted((-fr.P(u_top - 0.2, 0, 0).y, -fr.P(u_top + sgn * 1.4, 0, 0).y))
                if x1 - x0 >= z1 - z0:
                    if gx0 > x0:
                        keep.append([x0, round(gx0, 2), z0, z1, top])
                    if gx1 < x1:
                        keep.append([round(gx1, 2), x1, z0, z1, top])
                else:
                    if gz0 > z0:
                        keep.append([x0, x1, z0, round(gz0, 2), top])
                    if gz1 < z1:
                        keep.append([x0, x1, round(gz1, 2), z1, top])
                continue
            keep.append(s)
        self.b.solids[:] = keep
        # parapet opening in the geometry: a gate gap is implied by the landing slab; add gate posts
        for uu in (u_top - 0.2, u_top + sgn * 1.4):
            p = fr.P(uu, 0, -0.1)
            prism(G, ngon(p.x, p.y, 0.06, 6), roof, roof + 1.3, 'steel_yellow')
        self.stair_gap = (fr, min(u_top - 0.2, u_top + sgn * 1.4), max(u_top - 0.2, u_top + sgn * 1.4))

    def _ramp_frame(self, fr, ua, ub, w0, w1, z0, z1):
        """Walk record for a frame-aligned rectangle rising z0 -> z1 from u=ua to u=ub."""
        if abs(fr.d.x) > 0.999 or abs(fr.d.y) > 0.999:
            a, c = fr.P(ua, 0, w0), fr.P(ub, 0, w1)
            x0, x1 = sorted((a.x, c.x)); y0, y1 = sorted((a.y, c.y))
            if abs(fr.d.x) > abs(fr.d.y):
                pa, pb = fr.P(ua, 0, 0).x, fr.P(ub, 0, 0).x
                self.b.ramp(x0, x1, y0, y1, 'x', pa, round(z0, 3), pb, round(z1, 3))
            else:
                pa, pb = fr.P(ua, 0, 0).y, fr.P(ub, 0, 0).y
                self.b.ramp(x0, x1, y0, y1, 'y', pa, round(z0, 3), pb, round(z1, 3))
            return
        # rotated: 0.5 m strips across the run, each rising along the dominant world axis
        L = abs(ub - ua)
        n = max(1, int(math.ceil(L / 0.5)))
        s = 1 if ub > ua else -1
        for k in range(n):
            u0 = ua + s * L * k / n; u1 = ua + s * L * (k + 1) / n
            za = z0 + (z1 - z0) * k / n; zb = z0 + (z1 - z0) * (k + 1) / n
            pts = [fr.P(u0, 0, w0), fr.P(u1, 0, w0), fr.P(u1, 0, w1), fr.P(u0, 0, w1)]
            xs = [p.x for p in pts]; ys = [p.y for p in pts]
            if abs(fr.d.x) >= abs(fr.d.y):
                pa, pb = fr.P(u0, 0, 0).x, fr.P(u1, 0, 0).x
                self.b.ramp(min(xs), max(xs), min(ys), max(ys), 'x', pa, round(za, 3), pb, round(zb, 3))
            else:
                pa, pb = fr.P(u0, 0, 0).y, fr.P(u1, 0, 0).y
                self.b.ramp(min(xs), max(xs), min(ys), max(ys), 'y', pa, round(za, 3), pb, round(zb, 3))

    # ---------------------------------------------------------------- walk records
    def _walk_records(self, cell=0.5):
        xs = [p[0] for p in self.fp]; ys = [p[1] for p in self.fp]
        x0, y0 = math.floor(min(xs)), math.floor(min(ys))
        nx = int(math.ceil((max(xs) - x0) / cell)); ny = int(math.ceil((max(ys) - y0) / cell))
        rows = []
        for j in range(ny):
            y = y0 + (j + 0.5) * cell
            runs, cur = [], None
            for i in range(nx + 1):
                x = x0 + (i + 0.5) * cell
                h = None
                if i < nx and all(self.inside(x + dx, y + dy) for dx in (-cell / 2, cell / 2) for dy in (-cell / 2, cell / 2)) \
                        and not self.in_corridor(x, y) and not any(pip(x, y, e) for e in self.excl) \
                        and not any(pip(x, y, l['poly']) for l in self.links):
                    h = round(self.roof_at(x, y), 3)
                if cur and (h is None or h != cur[2]):
                    runs.append(tuple(cur)); cur = None
                if h is not None and cur is None:
                    cur = [i, i + 1, h]
                elif h is not None:
                    cur[1] = i + 1
            rows.append(runs)
        open_ = {}
        rects = []
        for j, runs in enumerate(rows + [[]]):
            nxt = {}
            for r in runs:
                if r in open_:
                    nxt[r] = open_.pop(r)
                else:
                    nxt[r] = j
            for r, j0 in open_.items():
                rects.append((r, j0, j))
            open_ = nxt
        for (i0, i1, h), j0, j1 in rects:
            self.b.ramp(x0 + i0 * cell, x0 + i1 * cell, y0 + j0 * cell, y0 + j1 * cell, 'x', x0 + i0 * cell, h, x0 + i1 * cell, h)
        self.report['roof_records'] = len(rects)

    # ---------------------------------------------------------------- roof decals
    def decal(self, x0, x1, y0, y1, mat='stripe'):
        """Creates: a flat paint quad on the roof (no collider)."""
        z = self.roof_at((x0 + x1) / 2, (y0 + y1) / 2) + 0.014
        self.B.oface([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], mat, (0, 0, 1))

    def crosswalk(self, x, y, width=3.0, length=6.5, bar=0.45, gap=0.45):
        """Creates: zebra bars running north-south, centred on (x, y), for walking across an east-west aisle."""
        n = int((width + gap) / (bar + gap))
        x0 = x - (n * bar + (n - 1) * gap) / 2
        for k in range(n):
            xa = x0 + k * (bar + gap)
            self.decal(xa, xa + bar, y - length / 2, y + length / 2)

    # ---------------------------------------------------------------- bridges over corridors
    def bridge(self, rect, top, col_rows, x_span=None, girder=9.5, depth=0.9, rail_ends=True, mat='pcon'):
        """Creates: a deck over a bridged street. rect = Blender-XY (x0, x1, y0, y1), deck top at `top`
        (model z), on column rows at the given Y (columns every `girder` m along X, skipped inside any
        corridor), transverse girders every `girder` m and edge beams. No walk records, no solids in the
        street: the game's street runs underneath. Returns the soffit height of the girders."""
        B = self.B
        x0, x1, y0, y1 = rect
        B.oface([(x0, y0, top), (x1, y0, top), (x1, y1, top), (x0, y1, top)], 'deck_top', (0, 0, 1))
        B.oface([(x0, y0, top - SLAB), (x1, y0, top - SLAB), (x1, y1, top - SLAB), (x0, y1, top - SLAB)], 'pcon', (0, 0, -1), geom.AO_SOFFIT)
        # edge beams along the long sides (they meet the ground / the structure: no rail)
        for y in (y0, y1):
            box(B, x0, x1, y - 0.3 if y == y1 else y, y if y == y1 else y + 0.3, top - SLAB - depth, top, mat, bottom=True)
        for x in (x0, x1):
            box(B, x - 0.25 if x == x1 else x, x if x == x1 else x + 0.25, y0, y1, top - SLAB - depth, top, mat, bottom=True)
            if rail_ends:
                box(B, x - 0.2 if x == x1 else x, x if x == x1 else x + 0.2, y0, y1, top, top + 1.05, mat)
                # no solid: a collider here would stand in the street that runs under the portal
        # transverse girders and columns
        x = x0 + girder / 2
        n_cols = 0
        while x < x1 - 1.0:
            box(B, x - 0.3, x + 0.3, y0 + 0.3, y1 - 0.3, top - SLAB - depth, top - SLAB, mat, bottom=True, top=False)
            for yc in col_rows:
                if self.in_corridor(x, yc, 0.4):
                    continue
                gz = min(0.0, self.ground(x, yc))
                prism(B, self._sq(x, yc, 0.35), gz - 0.5, top - SLAB - depth, mat, top=False)
                n_cols += 1
                box(B, x - 0.5, x + 0.5, yc - 0.5, yc + 0.5, top - SLAB - depth - 0.35, top - SLAB - depth, mat, bottom=True)
            x += girder
        soffit = top - SLAB - depth
        self.report.setdefault('bridges', []).append(dict(rect=rect, top=top, soffit=round(soffit, 2), columns=n_cols))
        self._dump()
        return soffit

    # ---------------------------------------------------------------- enclosed street tunnel under a lid
    def tunnel(self, x0, x1, ys, yn, top, soffit, openings=(), lid=None, wall_n=(-234.6, -234.0), plate_y=None):
        """Creates: an enclosed tunnel for a street running along X from x0 to x1 between a south wall
        at ys and a north retaining wall (wall_n = its Y range): a lid slab from ys to yn with its top at
        `top` and a dark soffit at `soffit` (strip lights), board-formed portal headwalls at both ends
        with a yellow clearance diamond over the lane at plate_y, a south wall closed except the
        driveway `openings` [(x, half_width)] (columns at their sides). Solids only for the side walls
        (never in the street). lid(self) may dress the lid top. Returns the clearance soffit."""
        B = self.B
        zb = -1.0
        # lid slab (top dressed by `lid`, else paved)
        B.oface([(x0, ys, soffit), (x1, ys, soffit), (x1, yn, soffit), (x0, yn, soffit)], 'soffit_dark', (0, 0, -1), geom.AO_SOFFIT)
        if lid is None:
            B.oface([(x0, ys, top), (x1, ys, top), (x1, yn, top), (x0, yn, top)], 'paving', (0, 0, 1))
        else:
            lid(self)
        # portal headwalls
        for x, s in ((x0, -1), (x1, 1)):
            xa, xb = (x - 0.4, x) if s < 0 else (x, x + 0.4)
            box(B, xa, xb, ys, yn, soffit, top + 0.12, 'boardform', bottom=True)
            if plate_y is not None:
                xf = xa - 0.01 if s < 0 else xb + 0.01
                zc, r = soffit + 0.42, 0.42
                B.oface([(xf, plate_y - r, zc), (xf, plate_y, zc - r), (xf, plate_y + r, zc), (xf, plate_y, zc + r)], 'stripe_y', (s, 0, 0))
                B.oface([(xf + s * 0.005, plate_y - 0.18, zc - 0.03), (xf + s * 0.005, plate_y + 0.18, zc - 0.03),
                         (xf + s * 0.005, plate_y + 0.18, zc + 0.03), (xf + s * 0.005, plate_y - 0.18, zc + 0.03)], 'steel_black', (s, 0, 0))
        # north retaining wall
        wa, wb = wall_n
        box(B, x0, x1, wa, wb, zb, top, 'boardform', bottom=False, top=False)
        self.b.solid(x0, x1, wa, wb, top)
        # south wall with driveway openings
        cuts = sorted((x - h, x + h) for x, h in openings)
        xa = x0
        for ca, cb in cuts + [(x1, x1)]:
            if ca - xa > 0.3:
                box(B, xa, ca, ys, ys + 0.4, zb, soffit, 'pcon_dark', top=False)
                self.b.solid(xa, ca, ys, ys + 0.4, soffit)
            if cb > ca:
                for xc in (ca, cb):
                    prism(B, self._sq(xc, ys + 0.6, 0.35), zb, soffit, 'pcon', top=False)
            xa = cb
        # strip lights
        for yl in (-241.0, -251.0):
            x = x0 + 4.75
            while x < x1 - 2:
                B.oface([(x - 0.6, yl - 0.08, soffit - 0.03), (x + 0.6, yl - 0.08, soffit - 0.03),
                         (x + 0.6, yl + 0.08, soffit - 0.03), (x - 0.6, yl + 0.08, soffit - 0.03)], 'lamp', (0, 0, -1))
                x += 9.5
        self.report.setdefault('tunnels', []).append(dict(x=[x0, x1], y=[ys, yn], top=top, soffit=round(soffit, 2)))
        self._dump()
        return soffit

    def picket_rail(self, a, c, z, h=1.07, step=0.3):
        """Creates: a black steel picket railing from a to c (Blender XY) on z: posts, rails, pickets (no solid)."""
        G = self.B
        fr = Frame(a, c)
        geom.fbox(G, fr, 0, fr.L, z + h - 0.05, z + h, -0.03, 0.03, 'steel_black')
        geom.fbox(G, fr, 0, fr.L, z + 0.08, z + 0.12, -0.02, 0.02, 'steel_black')
        u = 0.0
        while u <= fr.L:
            if abs((u / 1.8) - round(u / 1.8)) < 0.09:
                geom.fbox(G, fr, u - 0.03, u + 0.03, z, z + h, -0.03, 0.03, 'steel_black')
            else:
                p, q = fr.P(u, z + 0.08, 0), fr.P(u, z + h - 0.05, 0)
                for want in (fr.n, -fr.n):
                    G.oface([tuple(p - fr.d * 0.009), tuple(p + fr.d * 0.009), tuple(q + fr.d * 0.009), tuple(q - fr.d * 0.009)],
                            'steel_black', tuple(want))
            u += step

    # ---------------------------------------------------------------- review ground
    def _review_ground(self):
        xs = [p[0] for p in self.fp]; ys = [p[1] for p in self.fp]
        pad = 25
        sk.terrain_drape(self.G, min(xs) - pad, max(xs) + pad, min(ys) - pad, max(ys) + pad, 'lawn', dz=-self.base,
                         skip=lambda x, y: self.inside(x, y))
        for c in self.corridors:
            for a, bb in zip(c['pts'], c['pts'][1:]):
                q = _seg_rect(a, bb, c['width'] / 2)
                fr = Frame(a, bb)
                n = max(1, int(fr.L / 3))
                for k in range(n):
                    ua, ub = fr.L * k / n, fr.L * (k + 1) / n
                    pts = [fr.P(ua, 0, -c['width'] / 2), fr.P(ub, 0, -c['width'] / 2), fr.P(ub, 0, c['width'] / 2), fr.P(ua, 0, c['width'] / 2)]
                    self.G.oface([(p.x, p.y, self.ground(p.x, p.y) + 0.06) for p in pts], 'asphalt', (0, 0, 1))
