"""Shared helpers for the south-campus health-sciences group (Geffen Hall, the Stein eye institute
buildings, Semel / Reed / Brain Research Institute / Brain Mapping Center). Written on top of
modernkit; it does not change the kit or modernkit.

zoned(b, zones, z0, skin_for, ...)
    Stepped flat-roofed massing from lidar roof zones. Each zone is (poly, roof_z, parapet_h).
    Every zone edge is split where other zones' vertices lie on it; each piece is then classified
    by what lies just outside it:
      - outside every zone and every `neighbours` polygon -> full wall z0..roof
      - inside a LOWER zone  -> wall only from that zone's roof (+ its parapet) to this roof
      - inside an equal/higher zone, or inside a neighbour building -> no wall (avoids coincident,
        z-fighting walls between adjoining parts and buildings)
    neighbours: polygons, or (polygon, top_z in this building's frame) so that the wall shows above
    a lower neighbour's roof.
    skin_for(zone_index, Frame, kind) -> a modernkit skin; kind is 'ext' or 'step'.
    Parapets are built only on exterior / step edges.

fin_screen(...)
    Glass wall behind slab-edge bands and a screen of vertical fins at an irregular (seeded) pitch,
    two-tone (e.g. white and terracotta), the fins optionally starting above the ground storey.

tree(acc, x, y, z, ...)
    A broad mature shade tree (trunk + limbs + metaball canopy), for named courtyard trees only.
"""

import math
import random

from mathutils import Vector

import modernkit as mk
from ucla_arch import geom
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism


def setup():
    """modernkit.setup() plus this group's plain fin colours (smooth, untextured)."""
    from ucla_arch import materials
    mk.setup()
    materials.define('fin_white', color=(0.90, 0.89, 0.86), rough=0.45, metal=0.1)
    materials.define('fin_terra', color=(0.70, 0.38, 0.25), rough=0.6)
    materials.define('marble_rose', texture=mk._panel_tex((0.80, 0.60, 0.54), 0.08, 1.8, 1.2, joint=0.006, joint_dark=0.85,
                                                          seed=31, vein=0.45), tile=(1.8, 1.2), rough=0.35, nstrength=0.5)


def _pip(pt, poly):
    x, y = pt
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y):
            xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if xi > x:
                inside = not inside
    return inside


def _split_edge(p0, p1, pts, tol=0.06):
    d = Vector((p1[0] - p0[0], p1[1] - p0[1]))
    L = d.length
    if L < 1e-6:
        return []
    d /= L
    ts = [0.0, L]
    for q in pts:
        v = Vector((q[0] - p0[0], q[1] - p0[1]))
        t = v.dot(d)
        if 0.05 < t < L - 0.05 and abs(v.x * d.y - v.y * d.x) < tol:
            ts.append(t)
    ts = sorted(set(round(t, 4) for t in ts))
    return [((p0[0] + d.x * a, p0[1] + d.y * a), (p0[0] + d.x * c, p0[1] + d.y * c)) for a, c in zip(ts, ts[1:]) if c - a > 0.05]


def zoned(b, zones, z0, skin_for, neighbours=(), parapet_mat='panel_white', parapet_t=0.3, coping='alum',
          roof_mat='flatroof', acc=None, probe=0.35):
    acc = b.B if acc is None else acc
    Z = [(geom.ccw(p), h, ph) for (p, h, ph) in zones]
    NB = [(nb, None) if not (len(nb) == 2 and isinstance(nb[1], (int, float))) else nb for nb in neighbours]
    allpts = [q for (p, _, _) in Z for q in p] + [q for (nb, _) in NB for q in nb]
    for zi, (P, h, ph) in enumerate(Z):
        n = len(P)
        for i in range(n):
            for (a, c) in _split_edge(P[i], P[(i + 1) % n], allpts):
                fr = Frame(a, c)
                mid = fr.P(fr.L / 2, 0, probe)
                m = (mid.x, mid.y)
                lower = None; skip = False
                for nb, top in NB:
                    if _pip(m, nb):
                        if top is None or top >= h - 0.05:
                            skip = True
                        else:
                            lower = max(lower or -1e9, top)
                if skip:
                    b._note_frame(fr)
                    continue
                for zj, (Q, hq, phq) in enumerate(Z):
                    if zj != zi and _pip(m, Q):
                        if hq >= h - 0.05:
                            skip = True
                        else:
                            lower = max(lower or -1e9, hq + phq)
                if skip:
                    continue
                v0 = z0 if lower is None else lower
                kind = 'ext' if lower is None else 'step'
                if h - v0 > 0.05:
                    mk._as_skin(skin_for(zi, fr, kind))(acc, fr, 0.0, fr.L, v0, h)
                b._note_frame(fr)
                if ph > 0:
                    fbox(acc, fr, 0.0, fr.L, h, h + ph, 0.0, -parapet_t, parapet_mat)
                    fbox(acc, fr, -0.02, fr.L + 0.02, h + ph, h + ph + 0.06, 0.04, -parapet_t - 0.02, coping)
        if acc is b.B:
            b.flat_roof(P, h, mat=roof_mat)
        else:
            prism(acc, P, h - 0.01, h, roof_mat)


def fin_screen(levels, glass='glass_curtain', slab='panel_white', slab_h=(0.45, 0.35), slab_proj=0.18,
               pitch=1.1, jitter=0.45, depth=0.6, t=0.14, mats=('fin_white', 'fin_terra'), mix=None,
               fin_from=None, fin_top_extra=0.0, seed=1, mull=1.5, margin=0.3, storefront_below=None):
    """levels: floor heights (absolute z in the building frame). Glass at w=0 with thin mullions every
    `mull`; a slab band (slab_h below/above each level) projecting slab_proj; fins projecting `depth`
    in front of the slab line at irregular centres (pitch +- jitter), from fin_from (default v0) to v1
    + fin_top_extra. mix(u_frac) -> probability of the second material (default 0.25 everywhere).
    storefront_below: height below which the glass gets a dark-framed storefront look (lobbies)."""
    def skin(acc, fr, u0, u1, v0, v1):
        if u1 - u0 < 0.05 or v1 - v0 < 0.05:
            return
        shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=0.0, mat=glass)
        nm = max(1, int(round((u1 - u0) / mull)))
        for k in range(1, nm):
            uu = u0 + (u1 - u0) * k / nm
            fbox(acc, fr, uu - 0.03, uu + 0.03, v0, v1, 0.06, 0.0, 'alum_dark' if storefront_below else 'alum')
        for z in levels:
            lo, hi = max(v0, z - slab_h[0]), min(v1, z + slab_h[1])
            if hi - lo > 0.05:
                fbox(acc, fr, u0, u1, lo, hi, slab_proj, 0.0, slab)
        if u1 - u0 < 1.2:
            return
        rnd = random.Random(seed * 1000 + int(abs(fr.o.x) * 7 + abs(fr.o.y) * 13))
        fa = v0 if fin_from is None else max(v0, fin_from)
        fb = v1 + fin_top_extra
        if fb - fa < 0.5:
            return
        u = u0 + margin
        while u < u1 - margin:
            frac = (u - u0) / max(1e-6, u1 - u0)
            p2 = 0.25 if mix is None else mix(frac)
            m = mats[1] if rnd.random() < p2 else mats[0]
            fbox(acc, fr, u - t / 2, u + t / 2, fa, fb, slab_proj + depth, slab_proj, m)
            u += pitch + rnd.uniform(-jitter, jitter)
    return skin


def tree(acc, x, y, z, height=14.0, spread=16.0, trunk_r=0.6, seed=3, ratio=0.12, mat='foliage', bark='bark'):
    """Broad mature tree: a trunk forking into 3-4 limbs and a wide, flattish canopy of metaballs."""
    import sitekit
    rnd = random.Random(seed)
    fork = z + height * 0.32
    sitekit.tube(acc, [(x, y, z - 0.3), (x, y, fork)], trunk_r, bark, seg=8)
    balls = []
    nl = 4
    for k in range(nl):
        a = 2 * math.pi * k / nl + rnd.uniform(-0.3, 0.3)
        r = spread * 0.28
        tip = (x + r * math.cos(a), y + r * math.sin(a), z + height * 0.62)
        sitekit.tube(acc, [(x, y, fork - 0.3), tip], trunk_r * 0.55, bark, seg=6, caps=False)
    for k in range(9):
        a = rnd.uniform(0, 2 * math.pi); r = rnd.uniform(0.0, spread * 0.32)
        balls.append(dict(co=(x + r * math.cos(a), y + r * math.sin(a), z + height * rnd.uniform(0.66, 0.8)),
                          r=spread * 0.26, type='ELLIPSOID', size=(1.0, 1.0, 0.55)))
    sitekit.organic(acc, balls, mat, res=0.6, threshold=0.6, ratio=ratio, min_z=z + height * 0.35)
