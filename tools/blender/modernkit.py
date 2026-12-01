"""Modern-architecture vocabulary for ucla_arch specs (medical, research and professional-school
buildings: 1950s-2010s). The kit (ucla_arch) speaks Romanesque; this module adds what the postwar
campus is made of, written straight into a Building's accumulators with ucla_arch.geom primitives.
It does not modify the kit.

    import modernkit as mk
    b = Building('geffen_hall', osm='relation/12978307')
    mk.setup()                                    # export fixes + site + modern materials
    poly = mk.osm_poly(b)                         # Blender-XY footprint, counter-clockwise
    z0 = mk.ground_drop(b)                        # lowest ground under the walls (<= 0)
    mk.volume(b, poly, z0, 18.0, skin=mk.ribbon('precast', floors=mk.floors(0, 4.2, 4)),
              parapet=1.0)

Coordinates: Blender X = east (game x), Y = north (game -z), Z = up, metres; Z = 0 is the game's
base height for the building (client terrain `bases[buildingId]`).

SKINS. A skin is a function skin(acc, fr, u0, u1, v0, v1) that builds one wall face between u0..u1
(along a geom.Frame) and v0..v1 (height), outer surface at w = 0 (+w is outside). Factories:
  plain(mat)                         blank wall
  punched(mat, floors, bay, win_w)   wall with a grid of recessed windows (reveals, glass, sill)
  ribbon(mat, floors, mull)          continuous horizontal window strips between solid spandrels
  curtain(glass, frame, mull, floor) glazed curtain wall with a projecting mullion/transom grid
  grid(mat, floors, bay)             deep precast frame: piers + spandrels with recessed glass
  storefront(...)                    ground-floor glazing with a frame (entries, lobbies)
  stack([(v_top, skin), ...])        different skins one above another (base / shaft / top)
  split([(u_end, skin), ...])        different skins side by side along the wall
  with_fins / with_louvers(skin, ..) a skin plus vertical fins / horizontal sunshades
A skin may be a plain material name string, meaning plain(mat).

MASSING. volume(b, poly, z0, z1, skin) builds every wall of a footprint polygon with a skin (a dict
{edge index: skin} or a function(i, fr) -> skin overrides per edge), its flat roof (in the kit's
'flatroof' material, so the kit's roof checks see it) and an optional parapet with coping. It
records every wall frame with the Building so the kit's coverage/corner checks know about them.
Also: penthouse, skylight, bridge, pilotis, canopy, fins, louvers, band, parapet_ring.

FOOTPRINTS. osm_poly(b | id), rect, orect (rotated rectangle), offset (inset/outset a polygon),
principal_angle, area, centroid, lidar(slug) (the other contributor's lidar massing stats, read only).
"""

import json
import math
import os

import numpy as np
from mathutils import Vector, geometry

from ucla_arch import geom, materials, site_data, textures
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism, box, beam

AO_REVEAL, AO_SOFFIT = geom.AO_REVEAL, geom.AO_SOFFIT
REPO = site_data.REPO

# ============================================================================================ setup


def _panel_tex(base, var, pw, ph, joint=0.012, joint_dark=0.55, seed=0, size=512, vein=0.0, travertine=False):
    """Stone / precast / metal panel texture: a tile of exactly one panel (pw x ph metres) with a dark
    recessed joint on its left and bottom edges, gentle mottling, optional horizontal veining."""
    def make():
        W = size; H = max(16, int(size * ph / pw))
        U, V = textures.uv_grid(W, H, pw, ph)
        n1 = textures.vnoise(W, H, 12, max(2, int(12 * ph / pw)), 4, seed)
        n2 = textures.vnoise(W, H, 3, 3, 2, seed + 3)
        col = np.array(base)[None, None, :] * (1 - var + 2 * var * n1)[..., None] * (0.95 + 0.1 * n2)[..., None]
        if vein > 0:
            s = textures.vnoise(W, H, 4, 60, 3, seed + 7)
            col = col * (1 - vein * np.clip(s - 0.45, 0, 1) * 2)[..., None]
        if travertine:  # small dark pores
            r = np.random.default_rng(seed)
            pores = (r.random((H, W)) > 0.996).astype(float)
            col = col * (1 - 0.25 * pores)[..., None]
        jt = (U < joint) | (V < joint)
        col = np.where(jt[..., None], col * joint_dark, col)
        hgt = np.where(jt, 0.0, 1.0) * 0.8 + 0.2 * n1
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(hgt, 2.0)}
    return make


def _brick_tex(tones, course=0.0762, blen=0.2032, nbx=10, mortar=0.009, seed=5, mortar_col=(0.62, 0.58, 0.52)):
    def make():
        W, H = 512, 256
        tile_w = blen * nbx; nby = 16; tile_h = course * nby
        U, V = textures.uv_grid(W, H, tile_w, tile_h)
        row = np.floor(V / course)
        off = (row % 2) * blen / 2
        col_i = np.floor((U + off) / blen)
        r = np.random.default_rng(seed)
        T = np.array(tones)
        pick = r.integers(0, len(T), size=(nby + 1, nbx + 2))
        c = T[pick[row.astype(int) % (nby + 1), col_i.astype(int) % (nbx + 2)]]
        n = textures.vnoise(W, H, 40, 20, 3, seed + 1)
        c = c * (0.9 + 0.2 * n)[..., None]
        mu = ((U + off) % blen) < mortar; mv = (V % course) < mortar
        m = mu | mv
        c = np.where(m[..., None], np.array(mortar_col), c)
        hgt = np.where(m, 0.0, 1.0)
        return {'color': np.clip(c, 0, 1), 'normal': textures.normal_from_height(hgt, 3.0)}
    return make


def _glass_tex(top, bottom, seed=11):
    """Curtain glass: a vertical gradient (sky reflection) with faint streaks; tile = one floor."""
    def make():
        N = 128
        U, V = textures.uv_grid(N, N, 1.0, 1.0)
        n = textures.vnoise(N, N, 3, 12, 3, seed)
        t = np.array(top); bt = np.array(bottom)
        col = bt[None, None, :] + (t - bt)[None, None, :] * V[..., None]
        col = col * (0.93 + 0.12 * n)[..., None]
        return {'color': np.clip(col, 0, 1), 'normal': None}
    return make


def _louvre_tex(base, pitch=0.15, seed=21):
    def make():
        W, H = 64, 256
        U, V = textures.uv_grid(W, H, 1.0, 1.2)
        f = (V % pitch) / pitch
        shade = 0.55 + 0.45 * np.clip(f * 1.6, 0, 1)
        col = np.array(base)[None, None, :] * shade[..., None]
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(f, 3.0)}
    return make


MODERN_MATERIALS = {
    # stone and precast cladding (tile = one panel)
    'travertine':    dict(texture=_panel_tex((0.86, 0.81, 0.71), 0.05, 1.5, 0.75, seed=1, vein=0.25, travertine=True), tile=(1.5, 0.75), rough=0.7, nstrength=0.8),
    'travertine_lg': dict(texture=_panel_tex((0.86, 0.81, 0.71), 0.05, 1.5, 1.5, seed=2, vein=0.25, travertine=True), tile=(1.5, 1.5), rough=0.7, nstrength=0.8),
    'limestone':     dict(texture=_panel_tex((0.80, 0.76, 0.67), 0.04, 1.2, 0.6, seed=3, vein=0.1), tile=(1.2, 0.6), rough=0.75, nstrength=0.8),
    'precast':       dict(texture=_panel_tex((0.78, 0.76, 0.71), 0.05, 3.0, 1.5, seed=4), tile=(3.0, 1.5), rough=0.85, nstrength=0.8),
    'precast_warm':  dict(texture=_panel_tex((0.80, 0.73, 0.62), 0.05, 3.0, 1.5, seed=5), tile=(3.0, 1.5), rough=0.85, nstrength=0.8),
    'precast_pink':  dict(texture=_panel_tex((0.80, 0.68, 0.60), 0.05, 3.0, 1.5, seed=6), tile=(3.0, 1.5), rough=0.85, nstrength=0.8),
    'concrete_board': dict(texture=_panel_tex((0.66, 0.65, 0.61), 0.07, 1.2, 0.6, joint=0.006, joint_dark=0.8, seed=7), tile=(1.2, 0.6), rough=0.9, nstrength=0.6),
    'panel_white':   dict(texture=_panel_tex((0.92, 0.92, 0.90), 0.015, 1.5, 1.5, joint=0.01, joint_dark=0.6, seed=8), tile=(1.5, 1.5), rough=0.35, nstrength=0.6),
    'panel_grey':    dict(texture=_panel_tex((0.60, 0.61, 0.62), 0.02, 1.5, 0.75, joint=0.01, joint_dark=0.6, seed=9), tile=(1.5, 0.75), rough=0.4, metal=0.3, nstrength=0.6),
    'panel_copper':  dict(texture=_panel_tex((0.55, 0.35, 0.24), 0.08, 1.0, 0.5, joint=0.01, joint_dark=0.6, seed=10), tile=(1.0, 0.5), rough=0.5, metal=0.5, nstrength=0.6),
    'stucco_white':  dict(texture=_panel_tex((0.90, 0.89, 0.85), 0.03, 6.0, 4.0, joint=0.002, joint_dark=0.85, seed=11), tile=(6.0, 4.0), rough=0.92, nstrength=0.3),
    'stucco_cream':  dict(texture=_panel_tex((0.88, 0.83, 0.72), 0.03, 6.0, 4.0, joint=0.002, joint_dark=0.85, seed=12), tile=(6.0, 4.0), rough=0.92, nstrength=0.3),
    'stucco_sand':   dict(texture=_panel_tex((0.80, 0.71, 0.58), 0.04, 6.0, 4.0, joint=0.002, joint_dark=0.85, seed=13), tile=(6.0, 4.0), rough=0.92, nstrength=0.3),
    # brick (modulars, running bond); the kit's 'brick' is the Romanesque blend
    'brick_red':     dict(texture=_brick_tex([(0.55, 0.24, 0.17), (0.60, 0.28, 0.19), (0.50, 0.21, 0.15), (0.58, 0.30, 0.22), (0.47, 0.20, 0.15)]), tile=(2.032, 1.2192), rough=0.88, nstrength=1.2),
    'brick_rose':    dict(texture=_brick_tex([(0.66, 0.38, 0.30), (0.70, 0.42, 0.33), (0.62, 0.34, 0.27), (0.72, 0.46, 0.36)], seed=6), tile=(2.032, 1.2192), rough=0.88, nstrength=1.2),
    'brick_tan':     dict(texture=_brick_tex([(0.74, 0.60, 0.45), (0.70, 0.55, 0.41), (0.78, 0.64, 0.49), (0.66, 0.52, 0.40)], seed=7, mortar_col=(0.75, 0.71, 0.64)), tile=(2.032, 1.2192), rough=0.88, nstrength=1.2),
    'terracotta':    dict(texture=_panel_tex((0.72, 0.42, 0.30), 0.05, 1.2, 0.3, joint=0.02, seed=14), tile=(1.2, 0.3), rough=0.75, nstrength=0.8),
    # glass and metal
    'glass_curtain': dict(texture=_glass_tex((0.46, 0.55, 0.62), (0.20, 0.26, 0.31)), tile=(3.0, 4.0), rough=0.08, metal=0.35),
    'glass_blue':    dict(texture=_glass_tex((0.36, 0.50, 0.62), (0.13, 0.22, 0.32), seed=12), tile=(3.0, 4.0), rough=0.08, metal=0.35),
    'glass_green':   dict(texture=_glass_tex((0.42, 0.55, 0.52), (0.16, 0.25, 0.24), seed=13), tile=(3.0, 4.0), rough=0.08, metal=0.35),
    'glass_dark':    dict(texture=_glass_tex((0.20, 0.23, 0.26), (0.07, 0.08, 0.10), seed=14), tile=(3.0, 4.0), rough=0.06, metal=0.3),
    'glass_bronze':  dict(texture=_glass_tex((0.34, 0.29, 0.24), (0.12, 0.10, 0.08), seed=15), tile=(3.0, 4.0), rough=0.06, metal=0.3),
    'spandrel':      dict(color=(0.22, 0.25, 0.28), rough=0.2, metal=0.3),
    'alum':          dict(color=(0.70, 0.71, 0.72), metal=0.7, rough=0.35),
    'alum_dark':     dict(color=(0.16, 0.17, 0.18), metal=0.5, rough=0.4),
    'alum_white':    dict(color=(0.90, 0.90, 0.88), metal=0.1, rough=0.4),
    'mech':          dict(texture=_louvre_tex((0.66, 0.66, 0.64)), tile=(1.0, 1.2), rough=0.6, metal=0.3, nstrength=0.8),
    'mech_tan':      dict(texture=_louvre_tex((0.74, 0.68, 0.58), seed=22), tile=(1.0, 1.2), rough=0.6, metal=0.2, nstrength=0.8),
    'soffit':        dict(color=(0.80, 0.79, 0.76), rough=0.9),
}


def setup():
    """Call once at the top of every spec: sitekit.export_compat() (AO bake without OIDN, glTF
    options of this Blender), the site materials (concrete, granite, lawn, steel_*, ...) and the
    modern materials above."""
    import sitekit
    sitekit.define_site_materials()
    for k, v in MODERN_MATERIALS.items():
        materials.define(k, **v)


# ============================================================================================ footprints


def osm_poly(b_or_id):
    """Blender-XY footprint (counter-clockwise) of a Building or of any campus building id/name."""
    if hasattr(b_or_id, 'osm'):
        rec = b_or_id.osm
    else:
        rec = site_data.find_building(b_or_id)
    return geom.ccw([tuple(p) for p in site_data.footprint(rec)])


def rect(x0, x1, y0, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def orect(cx, cy, length, width, ang_deg):
    """Rectangle centred at (cx, cy), `length` along the direction ang_deg (CCW from east)."""
    a = math.radians(ang_deg)
    d = (math.cos(a), math.sin(a)); n = (-d[1], d[0])
    hl, hw = length / 2, width / 2
    return [(cx + sx * hl * d[0] + sy * hw * n[0], cy + sx * hl * d[1] + sy * hw * n[1])
            for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]


def local(cx, cy, ang_deg):
    """A function (s, t) -> Blender XY for a local grid at (cx, cy) whose s axis points at ang_deg."""
    a = math.radians(ang_deg)
    c, s = math.cos(a), math.sin(a)
    return lambda u, v: (cx + u * c - v * s, cy + u * s + v * c)


def lrect(L, s0, s1, t0, t1):
    """Rectangle in a local() grid."""
    return [L(s0, t0), L(s1, t0), L(s1, t1), L(s0, t1)]


def offset(poly, d):
    """Polygon moved outwards by d (inwards for d < 0), mitred corners. Keeps the vertex count."""
    P = geom.ccw(poly)
    n = len(P)
    out = []
    for i in range(n):
        a, b, c = Vector(P[i - 1]), Vector(P[i]), Vector(P[(i + 1) % n])
        e1 = (b - a).normalized(); e2 = (c - b).normalized()
        n1 = Vector((e1.y, -e1.x)); n2 = Vector((e2.y, -e2.x))
        m = (n1 + n2)
        if m.length < 1e-6:
            m = n1
        m.normalize()
        k = d / max(0.25, m.dot(n1))
        out.append(tuple(b + m * k))
    return out


def principal_angle(poly):
    """Direction (deg CCW from east, 0..180) of the footprint's longest edge."""
    best, ang = 0, 0
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        if L > best:
            best, ang = L, math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])) % 180
    return ang


def area(poly):
    return abs(geom.area2(poly))


def centroid(poly):
    return (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly))


def lidar(slug):
    """The other contributor's lidar massing summary data/procgen/massing/<slug>.json (heights above
    the footprint's median ground: height.p50/p90/max, parts[...] with z/zmax/bbox). Read only."""
    p = os.path.join(REPO, 'data', 'procgen', 'massing', slug + '.json')
    return json.load(open(p)) if os.path.exists(p) else None


def ground_drop(b, pad=0.3):
    """Lowest terrain under the footprint's edges relative to the game's base for this building
    (<= 0), minus pad: start walls there so downhill sides do not float."""
    import sitekit
    base = _base(b)
    pts = osm_poly(b)
    lo = 0.0
    for i in range(len(pts)):
        a, c = pts[i], pts[(i + 1) % len(pts)]
        n = max(1, int(math.hypot(c[0] - a[0], c[1] - a[1]) / 3))
        for k in range(n):
            t = k / n
            lo = min(lo, sitekit.terrain_h(a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t) - base)
    return round(lo - pad, 2)


def ground_at(b, x, y):
    """Terrain height at Blender (x, y) relative to the building's base."""
    import sitekit
    return sitekit.terrain_h(x, y) - _base(b)


def _base(b):
    meta = json.load(open(os.path.join(REPO, 'client', 'public', 'world', 'ucla.terrain.json')))
    bid = b.osm.get('id') if b.osm else None
    if bid in meta.get('bases', {}):
        return meta['bases'][bid]
    import sitekit
    c = centroid(osm_poly(b))
    return sitekit.terrain_h(*c)


# ============================================================================================ skins

def floors(z_first, ftf, n, sill=0.9, head=None):
    """[(sill_z, head_z), ...] for n storeys: floor k at z_first + k*ftf, windows from +sill to +head
    (head defaults to ftf - 0.7)."""
    head = ftf - 0.7 if head is None else head
    return [(z_first + k * ftf + sill, z_first + k * ftf + head) for k in range(n)]


def _bays(u0, u1, bay, margin):
    L = u1 - u0 - 2 * margin
    if L <= 0.5:
        return []
    n = max(1, int(round(L / bay)))
    p = L / n
    return [u0 + margin + p * (k + 0.5) for k in range(n)], p


def plain(mat):
    def skin(acc, fr, u0, u1, v0, v1):
        if u1 - u0 > 1e-3 and v1 - v0 > 1e-3:
            shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=0.0, mat=mat)
    return skin


def _as_skin(s):
    return plain(s) if isinstance(s, str) else s


def _holes_wall(acc, fr, u0, u1, v0, v1, mat, holes, recess, glass, sill_mat=None, mull=None, mull_mat='alum_dark',
                head_mat=None):
    """Wall face with rectangular holes; reveals back to -recess, glass at -recess, optional sills and
    mullions (every `mull` metres)."""
    holes = [h for h in holes if h[1] - h[0] > 0.05 and h[3] - h[2] > 0.05]
    shape(acc, fr, rect_pts(u0, u1, v0, v1), holes=[rect_pts(*h) for h in holes], w0=0.0, w1=-recess, mat=mat)
    for (a, c, lo, hi) in holes:
        shape(acc, fr, rect_pts(a, c, lo, hi), w0=-recess, mat=glass, ao=0.9)
        if sill_mat:
            fbox(acc, fr, a - 0.05, c + 0.05, lo - 0.08, lo, 0.05, -recess, sill_mat)
        if mull and mull > 0:
            n = max(1, int(round((c - a) / mull)))
            for k in range(1, n):
                uu = a + (c - a) * k / n
                fbox(acc, fr, uu - 0.035, uu + 0.035, lo, hi, -recess + 0.06, -recess, mull_mat)


def punched(mat, floors, bay=3.0, win_w=1.6, margin=1.2, glass='glass_dark', recess=0.22, sill_mat=None,
            mull=None, centers=None, skip=()):
    """Wall of mat with a regular grid of windows: one per bay per storey (floors from floors()).
    centers: explicit window centres (u from the frame start) instead of bays. skip: bay indices
    (or (bay, floor) pairs) to leave solid."""
    def skin(acc, fr, u0, u1, v0, v1):
        holes = []
        if u1 - u0 > win_w + 2 * 0.4:
            cs = centers if centers is not None else (_bays(u0, u1, bay, margin) or ([],))[0]
            for i, c in enumerate(cs):
                if i in skip or not (u0 + 0.3 < c - win_w / 2 and c + win_w / 2 < u1 - 0.3):
                    continue
                for j, (lo, hi) in enumerate(floors):
                    if (i, j) in skip or lo < v0 + 0.1 or hi > v1 - 0.1:
                        continue
                    holes.append((c - win_w / 2, c + win_w / 2, lo, hi))
        _holes_wall(acc, fr, u0, u1, v0, v1, mat, holes, recess, glass, sill_mat, mull)
    return skin


def ribbon(mat, floors, glass='glass_dark', recess=0.12, mull=1.5, mull_mat='alum_dark', margin=0.6, end_margin=None):
    """Horizontal strip windows (one continuous ribbon per storey) between solid spandrels of mat."""
    def skin(acc, fr, u0, u1, v0, v1):
        m = margin if end_margin is None else end_margin
        holes = []
        if u1 - u0 > 2 * m + 1.0:
            for lo, hi in floors:
                if lo >= v0 + 0.1 and hi <= v1 - 0.1:
                    holes.append((u0 + m, u1 - m, lo, hi))
        _holes_wall(acc, fr, u0, u1, v0, v1, mat, holes, recess, glass, None, mull, mull_mat)
    return skin


def curtain(glass='glass_curtain', frame='alum', mull=1.5, floor=4.0, z_floor0=0.0, mw=0.07, md=0.14,
            spandrel=None, spandrel_h=1.1, transom=True):
    """Curtain wall: a glass plane at w=0 with a mullion grid projecting md (every `mull` m) and
    transoms at each floor line (z_floor0 + k*floor). spandrel: material of an opaque band below each
    floor line (spandrel_h tall), e.g. 'spandrel' or 'panel_grey'."""
    def skin(acc, fr, u0, u1, v0, v1):
        if u1 - u0 < 0.05 or v1 - v0 < 0.05:
            return
        shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=0.0, mat=glass)
        n = max(1, int(round((u1 - u0) / mull)))
        for k in range(n + 1):
            uu = u0 + (u1 - u0) * k / n
            a, c = max(u0, uu - mw / 2), min(u1, uu + mw / 2)
            fbox(acc, fr, a, c, v0, v1, md, 0.0, frame)
        if floor:
            k0 = math.ceil((v0 - z_floor0) / floor)
            z = z_floor0 + k0 * floor
            while z < v1 - 0.2:
                if spandrel and z - spandrel_h > v0:
                    shape(acc, fr, rect_pts(u0, u1, z - spandrel_h, z), w0=0.01, mat=spandrel)
                if transom and z > v0 + 0.2:
                    fbox(acc, fr, u0, u1, z - 0.06, z + 0.06, md * 0.8, 0.0, frame)
                z += floor
    return skin


def grid(mat, floors_z, bay=3.0, pier=0.45, spandrel=1.1, depth=0.45, glass='glass_dark', margin=0.0,
         glass_mull=None, pier_mat=None, spandrel_mat=None):
    """Deep precast frame (1960s-70s medical/research look): glass set back `depth` behind a grid of
    vertical piers (width pier, every `bay`) and horizontal spandrel beams (height spandrel, at the
    top of each storey: floors_z is the list of floor levels)."""
    pm = pier_mat or mat; sm = spandrel_mat or mat

    def skin(acc, fr, u0, u1, v0, v1):
        if u1 - u0 < 0.05:
            return
        shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=-depth, mat=glass, ao=0.85)
        n = max(1, int(round((u1 - u0 - 2 * margin) / bay)))
        us = [u0 + margin + (u1 - u0 - 2 * margin) * k / n for k in range(n + 1)]
        if margin > 0:
            fbox(acc, fr, u0, u0 + margin, v0, v1, 0.0, -depth, pm)
            fbox(acc, fr, u1 - margin, u1, v0, v1, 0.0, -depth, pm)
        for uu in us:
            a, c = max(u0, uu - pier / 2), min(u1, uu + pier / 2)
            fbox(acc, fr, a, c, v0, v1, 0.0, -depth, pm)
        for z in floors_z:
            lo, hi = max(v0, z - spandrel), min(v1, z)
            if hi - lo > 0.05:
                fbox(acc, fr, u0, u1, lo, hi, 0.02, -depth, sm)
        if glass_mull:
            for k in range(len(us) - 1):
                a, c = us[k] + pier / 2, us[k + 1] - pier / 2
                m = max(1, int(round((c - a) / glass_mull)))
                for j in range(1, m):
                    uu = a + (c - a) * j / m
                    fbox(acc, fr, uu - 0.03, uu + 0.03, v0, v1, -depth + 0.05, -depth, 'alum_dark')
    return skin


def storefront(glass='glass_curtain', frame='alum_dark', mull=1.8, head=None, wall='alum_dark', recess=0.0):
    """Ground-floor glazing (lobby / entry): glass from v0 to head (default v1) with a mullion every
    `mull`, a transom at 2.7 m and a solid fascia of `wall` above the head."""
    def skin(acc, fr, u0, u1, v0, v1):
        h = v1 if head is None else min(v1, v0 + head)
        shape(acc, fr, rect_pts(u0, u1, v0, h), w0=-recess, mat=glass)
        n = max(1, int(round((u1 - u0) / mull)))
        for k in range(n + 1):
            uu = u0 + (u1 - u0) * k / n
            fbox(acc, fr, max(u0, uu - 0.05), min(u1, uu + 0.05), v0, h, -recess + 0.1, -recess, frame)
        if h - v0 > 3.2:
            fbox(acc, fr, u0, u1, v0 + 2.65, v0 + 2.75, -recess + 0.1, -recess, frame)
        if h < v1 - 0.01:
            shape(acc, fr, rect_pts(u0, u1, h, v1), w0=0.0, mat=wall)
        if recess > 0:
            shape(acc, fr, rect_pts(u0, u1, h - 0.001, h), w0=0.0, w1=-recess, mat=wall, outer_sides=True)
    return skin


def stack(layers):
    """[(v_top, skin), ...] bottom to top: each skin from the previous top (or v0) to v_top; the last
    one runs to v1 whatever its v_top."""
    def skin(acc, fr, u0, u1, v0, v1):
        lo = v0
        for i, (top, s) in enumerate(layers):
            hi = v1 if i == len(layers) - 1 else min(v1, top)
            if hi > lo + 1e-3:
                _as_skin(s)(acc, fr, u0, u1, lo, hi)
            lo = max(lo, hi)
    return skin


def split(pieces):
    """[(u_end, skin), ...] along the wall: u_end measured from the wall start; negative u_end means
    measured back from the wall end; the last piece runs to u1."""
    def skin(acc, fr, u0, u1, v0, v1):
        a = u0
        for i, (ue, s) in enumerate(pieces):
            e = u1 if i == len(pieces) - 1 else (u0 + ue if ue >= 0 else u1 + ue)
            e = min(u1, e)
            if e > a + 1e-3:
                _as_skin(s)(acc, fr, a, e, v0, v1)
            a = max(a, e)
    return skin


def with_fins(base, pitch=1.5, depth=0.6, t=0.12, mat='alum', margin=0.0, z0=None, z1=None):
    """base skin plus vertical fins (brise-soleil) every `pitch`, projecting `depth`."""
    base = _as_skin(base)

    def skin(acc, fr, u0, u1, v0, v1):
        base(acc, fr, u0, u1, v0, v1)
        fins(acc, fr, u0 + margin, u1 - margin, v0 if z0 is None else z0, v1 if z1 is None else z1, pitch, depth, t, mat)
    return skin


def with_louvers(base, vs, depth=0.9, t=0.1, mat='alum', margin=0.0, blades=1, gap=0.3):
    """base skin plus horizontal sunshades at heights vs (blades per shade, gap apart)."""
    base = _as_skin(base)

    def skin(acc, fr, u0, u1, v0, v1):
        base(acc, fr, u0, u1, v0, v1)
        hs = [v + k * gap for v in vs for k in range(blades) if v0 < v < v1]
        louvers(acc, fr, u0 + margin, u1 - margin, hs, depth, t, mat)
    return skin


# ============================================================================================ elements


def fins(acc, fr, u0, u1, v0, v1, pitch, depth, t, mat, w0=0.0):
    """Vertical fins every `pitch` along u0..u1 (including both ends), projecting depth from w0."""
    n = max(1, int(round((u1 - u0) / pitch)))
    for k in range(n + 1):
        uu = u0 + (u1 - u0) * k / n
        fbox(acc, fr, uu - t / 2, uu + t / 2, v0, v1, w0 + depth, w0, mat)


def louvers(acc, fr, u0, u1, vs, depth, t, mat, w0=0.0):
    """Horizontal blades (sunshades / ledges) at each height in vs, projecting depth from w0."""
    for v in vs:
        fbox(acc, fr, u0, u1, v - t / 2, v + t / 2, w0 + depth, w0, mat)


def band(acc, fr, u0, u1, v0, v1, proj, mat, w0=0.0):
    """A projecting horizontal or vertical band (cornice, floor slab edge, pilaster)."""
    fbox(acc, fr, u0, u1, v0, v1, w0 + proj, w0, mat)


def pilotis(acc, fr, us, v0, v1, size=0.7, w=1.5, mat='concrete', round_=False):
    """Free-standing columns at positions us along a frame, centred w out from the wall line."""
    for uu in us:
        p = fr.P(uu, 0, w)
        if round_:
            prism(acc, geom.ngon(p.x, p.y, size / 2, 12), v0, v1, mat, top=False)
        else:
            fbox(acc, fr, uu - size / 2, uu + size / 2, v0, v1, w + size / 2, w - size / 2, mat)


def canopy(acc, fr, u0, u1, v, depth, t=0.35, mat='alum_white', posts=None, post_mat='steel_white', post_r=0.12,
           soffit=None):
    """Flat entry canopy along a wall: slab u0..u1 at underside height v, projecting depth; posts at
    the outer edge at positions `posts` (u values)."""
    shape(acc, fr, rect_pts(u0, u1, v, v + t), w0=depth, w1=0.0, mat=mat, outer_sides=True)
    a, c, d = fr.P(u0, v + t, 0), fr.P(u1, v + t, 0), fr.P(u1, v + t, depth)
    e = fr.P(u0, v + t, depth)
    acc.oface([tuple(a), tuple(c), tuple(d), tuple(e)], mat, (0, 0, 1))
    a, c, d, e = fr.P(u0, v, 0), fr.P(u1, v, 0), fr.P(u1, v, depth), fr.P(u0, v, depth)
    acc.oface([tuple(a), tuple(c), tuple(d), tuple(e)], soffit or mat, (0, 0, -1), AO_SOFFIT)
    for uu in posts or ():
        p = fr.P(uu, 0, depth - 0.3)
        prism(acc, geom.ngon(p.x, p.y, post_r, 8), 0.0, v, post_mat, top=False)


def parapet_ring(acc, poly, z, h, t=0.3, mat='precast', coping='alum', coping_h=0.08, outer=True):
    """Parapet around a roof: outer face (optional, when the wall skin stops at z), inner face, top."""
    P = geom.ccw(poly)
    inner = offset(P, -t)
    if outer:
        prism(acc, P, z, z + h, mat, top=False)
    n = len(P)
    for i in range(n):
        a, c = inner[i], inner[(i + 1) % n]
        want = (-(c[1] - a[1]), c[0] - a[0], 0)  # inwards
        acc.oface([(a[0], a[1], z), (c[0], c[1], z), (c[0], c[1], z + h), (a[0], a[1], z + h)], mat, want, 0.8)
        o0, o1 = P[i], P[(i + 1) % n]
        acc.oface([(o0[0], o0[1], z + h + coping_h), (o1[0], o1[1], z + h + coping_h), (c[0], c[1], z + h + coping_h),
                   (a[0], a[1], z + h + coping_h)], coping, (0, 0, 1))
        if coping_h > 0:
            acc.oface([(o0[0], o0[1], z + h), (o1[0], o1[1], z + h), (o1[0], o1[1], z + h + coping_h),
                       (o0[0], o0[1], z + h + coping_h)], coping, (o1[1] - o0[1], -(o1[0] - o0[0]), 0))


def volume(b, poly, z0, z1, skin='precast', roof=True, parapet=0.0, parapet_t=0.3, parapet_mat=None,
           coping='alum', roof_mat='flatroof', note=True, acc=None, overrides=None, roof_z=None, cap=None):
    """A prismatic building volume: every edge of poly gets `skin` from z0 to z1 (overrides: dict
    {edge index: skin} or function(i, fr) -> skin or None), a flat roof at roof_z (default z1) and
    an optional parapet (parapet = height above the roof; the wall skin stops at z1, the parapet's
    outer face is parapet_mat, default the skin's material when skin is a string, else 'precast').
    cap: (height, proj, mat) projecting roof slab / fascia instead of a parapet.
    Returns the list of (i, Frame) of the walls."""
    acc = b.B if acc is None else acc
    P = geom.ccw(poly)
    n = len(P)
    frames = []
    for i in range(n):
        p0, p1 = P[i], P[(i + 1) % n]
        if math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 0.05:
            continue
        fr = Frame(p0, p1)
        s = skin
        if overrides is not None:
            o = overrides(i, fr) if callable(overrides) else overrides.get(i)
            if o is not None:
                s = o
        _as_skin(s)(acc, fr, 0.0, fr.L, z0, z1)
        if note:
            b._note_frame(fr)
        frames.append((i, fr))
    rz = z1 if roof_z is None else roof_z
    if roof:
        if acc is b.B:
            b.flat_roof(P, rz, mat=roof_mat)
        else:
            for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in P]]):
                acc.oface([(P[k][0], P[k][1], rz) for k in t], roof_mat, (0, 0, 1))
    if parapet > 0:
        pm = parapet_mat or (skin if isinstance(skin, str) else 'precast')
        parapet_ring(acc, P, z1, parapet, parapet_t, pm, coping)
    if cap:
        h, proj, mat = cap
        O = offset(P, proj)
        prism(acc, O, z1, z1 + h, mat, top=True, bottom=True)
    return frames


def edge_frames(poly):
    """[(i, Frame, length)] for a counter-clockwise polygon."""
    P = geom.ccw(poly)
    out = []
    for i in range(len(P)):
        p0, p1 = P[i], P[(i + 1) % len(P)]
        L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        if L > 0.05:
            out.append((i, Frame(p0, p1), L))
    return out


def penthouse(b, poly, z0, h, mat='mech', roof_mat='flatroof', acc=None):
    """Rooftop mechanical penthouse / screen: louvred walls and a flat roof."""
    acc = b.B if acc is None else acc
    prism(acc, geom.ccw(poly), z0, z0 + h, mat, top=False)
    if acc is b.B:
        b.flat_roof(poly, z0 + h, mat=roof_mat)
    else:
        prism(acc, geom.ccw(poly), z0 + h - 0.01, z0 + h, roof_mat)


def skylight(acc, poly, z0, h, glass='glass_curtain', kind='pyramid', frame='alum', curb=0.4, curb_mat='alum'):
    """Glazed rooflight on a curb: 'pyramid' (hip to a point/ridge), 'ridge' (gable along the long
    side) or 'flat'."""
    P = geom.ccw(poly)
    prism(acc, P, z0, z0 + curb, curb_mat, top=(kind == 'flat'), top_mat=glass if kind == 'flat' else None)
    z = z0 + curb
    if kind == 'pyramid':
        c = centroid(P)
        for i in range(len(P)):
            a, d = P[i], P[(i + 1) % len(P)]
            acc.oface([(a[0], a[1], z), (d[0], d[1], z), (c[0], c[1], z + h)], glass,
                      ((a[0] + d[0]) / 2 - c[0], (a[1] + d[1]) / 2 - c[1], 0.5))
    elif kind == 'ridge':
        # assume a rectangle; ridge along its longer side
        e = [(P[i], P[(i + 1) % 4]) for i in range(4)]
        L = [math.dist(*x) for x in e]
        k = 0 if L[0] >= L[1] else 1
        a0, a1 = e[k]; b0, b1 = e[k + 2]
        m0 = ((a0[0] + b1[0]) / 2, (a0[1] + b1[1]) / 2); m1 = ((a1[0] + b0[0]) / 2, (a1[1] + b0[1]) / 2)
        c = centroid(P)
        for (p, q) in ((a0, a1), (b0, b1)):
            r0, r1 = (m0, m1) if (p, q) == (a0, a1) else (m1, m0)
            acc.oface([(p[0], p[1], z), (q[0], q[1], z), (r1[0], r1[1], z + h), (r0[0], r0[1], z + h)], glass,
                      ((p[0] + q[0]) / 2 - c[0], (p[1] + q[1]) / 2 - c[1], 0.5))
        for (p, q, r) in ((a1, b0, m1), (b1, a0, m0)):
            acc.oface([(p[0], p[1], z), (q[0], q[1], z), (r[0], r[1], z + h)], frame,
                      ((p[0] + q[0]) / 2 - c[0], (p[1] + q[1]) / 2 - c[1], 0.1))


def bridge(b, p0, p1, width, z0, z1, skin=None, mat='precast', glass='glass_curtain', acc=None):
    """Enclosed pedestrian bridge between two buildings: deck z0, roof z1, ribbon glazing between a
    solid upstand and fascia (or `skin` for both long sides)."""
    acc = b.B if acc is None else acc
    d = Vector((p1[0] - p0[0], p1[1] - p0[1]))
    L = d.length
    ang = math.degrees(math.atan2(d.y, d.x))
    poly = orect((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, L, width, ang)
    h = z1 - z0
    s = skin or ribbon(mat, [(z0 + 1.0, z1 - 0.8)], glass=glass, margin=0.0, mull=1.5)
    for i, fr, Ln in edge_frames(poly):
        if Ln > width + 0.1:
            _as_skin(s)(acc, fr, 0.0, Ln, z0, z1)
    prism(acc, geom.ccw(poly), z0 - 0.5, z0, mat, top=False, bottom=True)
    prism(acc, geom.ccw(poly), z1, z1 + 0.4, mat, top=True)
    return poly


def stair_steps(b, fr, u0, u1, w0, w1, z0, z1, mat='concrete', riser=0.16, acc=None, record=True):
    """A straight flight in a frame: from the wall line outward, climbing from z1 at w0 (top, next to
    the building) down to z0 at w1 (foot). Records a walkable ramp (axis-aligned bounding box)."""
    acc = b.G if acc is None else acc
    n = max(1, int(round(abs(z1 - z0) / riser)))
    for k in range(n):
        wa = w0 + (w1 - w0) * k / n; wb = w0 + (w1 - w0) * (k + 1) / n
        top = z1 - (z1 - z0) * k / n
        fbox(acc, fr, u0, u1, z0 - 0.3, top, wb, wa, mat)
        a, c, d, e = fr.P(u0, top, wa), fr.P(u1, top, wa), fr.P(u1, top, wb), fr.P(u0, top, wb)
        acc.oface([tuple(a), tuple(c), tuple(d), tuple(e)], mat, (0, 0, 1))
    if record:
        P = [fr.P(u, 0, w) for u in (u0, u1) for w in (w0, w1)]
        xs = [p.x for p in P]; ys = [p.y for p in P]
        axis = 'x' if abs(fr.n.x) > abs(fr.n.y) else 'y'
        top_pt = fr.P((u0 + u1) / 2, 0, w0); foot_pt = fr.P((u0 + u1) / 2, 0, w1)
        a0 = top_pt.x if axis == 'x' else top_pt.y
        a1 = foot_pt.x if axis == 'x' else foot_pt.y
        b.ramp(min(xs), max(xs), min(ys), max(ys), axis, a0, z1, a1, z0)


def plaza(b, poly, z=0.03, mat='concrete'):
    """Paved forecourt (grounds): a flat surface; walkable as ground already, so no ramp recorded
    unless z is above 0.3 m (then a flat ramp at that height over its bounding box)."""
    b.paving(poly, z=z, mat=mat)
    if z > 0.3:
        xs = [p[0] for p in poly]; ys = [p[1] for p in poly]
        b.ramp(min(xs), max(xs), min(ys), max(ys), 'x', min(xs), z, max(xs), z)


def tri_count(acc):
    return sum(len(f) - 2 for f in acc.F)


# ============================================================================================ passages


def _clip_plane(poly, attrs, n, d, keep_le):
    """Sutherland-Hodgman: keep the part of a convex polygon with n.p <= d (keep_le) or >= d."""
    out, oat = [], []
    m = len(poly)
    for i in range(m):
        a, b = poly[i], poly[(i + 1) % m]
        aa, ab = attrs[i], attrs[(i + 1) % m]
        da, db = n.dot(a) - d, n.dot(b) - d
        ina = da <= 1e-7 if keep_le else da >= -1e-7
        inb = db <= 1e-7 if keep_le else db >= -1e-7
        if ina:
            out.append(a); oat.append(aa)
        if ina != inb:
            t = da / (da - db)
            out.append(a + (b - a) * t)
            oat.append(tuple(x + (y - x) * t for x, y in zip(aa, ab)))
    return out, oat


def _subtract_box(acc, planes):
    """Remove from every face of acc the part inside the convex region {n.p <= d for all planes}."""
    V, F, M, AO, UV = acc.V, acc.F, acc.M, acc.AO, acc.UV
    acc.V, acc.F, acc.M, acc.AO, acc.UV = [], [], [], [], {}
    removed = 0
    for fi, f in enumerate(F):
        pts = [Vector(V[i]) for i in f]
        uv = UV.get(fi)
        attrs = [tuple(AO[fi][k:k + 1]) + (tuple(uv[k]) if uv is not None else ()) for k in range(len(f))]
        # quick reject: all vertices outside one plane
        if any(all(n.dot(p) - d >= -1e-6 for p in pts) for n, d in planes):
            _emit(acc, pts, attrs, M[fi], uv is not None)
            continue
        cur, cat = pts, attrs
        for n, d in planes:
            o, oa = _clip_plane(cur, cat, n, d, False)
            if len(o) >= 3:
                _emit(acc, o, oa, M[fi], uv is not None)
            cur, cat = _clip_plane(cur, cat, n, d, True)
            if len(cur) < 3:
                break
        removed += 1
    return removed


def _emit(acc, pts, attrs, mat, has_uv):
    n = geom.newell(pts)
    if n.length < 1e-7:
        return
    base = len(acc.V)
    acc.V.extend(tuple(p) for p in pts)
    acc.F.append(tuple(range(base, base + len(pts))))
    acc.M.append(mat)
    acc.AO.append([a[0] for a in attrs])
    if has_uv:
        acc.UV[len(acc.F) - 1] = [a[1:3] for a in attrs]


def _inside(poly, x, y):
    c = False
    n = len(poly)
    for i in range(n):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            c = not c
    return c


def _passage_file():
    for p in (os.path.join(REPO, 'client', 'public', 'world', 'passages.json'),
              os.path.join(REPO, 'data', 'arch', 'passages_snapshot.json')):
        if os.path.exists(p):
            return json.load(open(p))['passages']
    return []


def passage(b, line, width, clearance, mat='concrete', trim='precast', open_sides=True, z_floor=None, ext=0.6):
    """Opens a walk-through passage through the building's mass along `line` (GAME xz points, as in
    client/public/world/passages.json): removes every face of b.B inside the corridor (width x
    clearance above the ground) and lines it: side walls (where the side lies inside the footprint,
    so an arcade along an edge stays open to the street, with piers every 4 m), a soffit, and a trim
    frame at each mouth on the footprint edge. Removes manifest solids that overlap the corridor.
    Call it at the END of a spec (after all geometry). Returns the number of faces cut."""
    pts = [(x, -z) for x, z in line]
    fp = osm_poly(b)
    hw = width / 2.0
    gz = [ground_at(b, x, y) for x, y in pts]
    zf = min(gz) if z_floor is None else z_floor
    zt = (max(gz) if z_floor is None else z_floor) + clearance
    cut = 0
    rects = []
    for k in range(len(pts) - 1):
        p0, p1 = Vector(pts[k]), Vector(pts[k + 1])
        L = (p1 - p0).length
        if L < 0.05:
            continue
        dvec = (p1 - p0).normalized()
        nvec = Vector((dvec.y, -dvec.x))
        e0 = ext if k == 0 else hw
        e1 = ext if k == len(pts) - 2 else hw
        s0, s1 = -e0, L + e1
        D3 = Vector((dvec.x, dvec.y, 0)); N3 = Vector((nvec.x, nvec.y, 0)); Z3 = Vector((0, 0, 1))
        O = Vector((p0.x, p0.y, 0))
        planes = [(D3, D3.dot(O) + s1), (-D3, -(D3.dot(O) + s0)), (N3, N3.dot(O) + hw), (-N3, -(N3.dot(O) - hw)),
                  (Z3, zt), (-Z3, -(zf - 0.4))]
        cut += _subtract_box(b.B, planes)
        # lining, in 1 m slices
        fr = Frame(tuple(p0), tuple(p1))
        n_sl = max(1, int(math.ceil((s1 - s0) / 1.0)))
        for j in range(n_sl):
            a = s0 + (s1 - s0) * j / n_sl; c = s0 + (s1 - s0) * (j + 1) / n_sl
            mid = fr.P((a + c) / 2, 0, 0)
            if not _inside(fp, mid.x, mid.y):
                continue
            for side in (-1, 1):
                w = side * hw
                q = fr.P((a + c) / 2, 0, w + side * 0.3)
                if _inside(fp, q.x, q.y):
                    quad = [fr.P(a, zf - 0.4, w), fr.P(c, zf - 0.4, w), fr.P(c, zt, w), fr.P(a, zt, w)]
                    b.B.oface([tuple(v) for v in quad], mat, tuple(-N3 * side), geom.AO_REVEAL)
                elif open_sides and j % 4 == 0:
                    fbox(b.B, fr, a, min(c, a + 0.5), zf - 0.4, zt, w + side * 0.5, w, mat) if side > 0 else \
                        fbox(b.B, fr, a, min(c, a + 0.5), zf - 0.4, zt, w, w - 0.5, mat)
            quad = [fr.P(a, zt, -hw), fr.P(c, zt, -hw), fr.P(c, zt, hw), fr.P(a, zt, hw)]
            b.B.oface([tuple(v) for v in quad], 'soffit', (0, 0, -1), geom.AO_SOFFIT)
        # mouth trims where the line meets the footprint edge
        for end, s_end, sgn in ((p0, s0 + ext * (k == 0), -1), (p1, s1 - ext * (k == len(pts) - 2), 1)):
            inner = fr.P(s_end - sgn * 1.0, 0, 0); outer = fr.P(s_end + sgn * 1.0, 0, 0)
            if _inside(fp, inner.x, inner.y) and not _inside(fp, outer.x, outer.y):
                u = s_end
                for w0, w1 in ((-hw - 0.3, -hw), (hw, hw + 0.3)):
                    beam(b.B, fr.P(u, zf, (w0 + w1) / 2), fr.P(u, zt + 0.3, (w0 + w1) / 2), 0.3, 0.3, trim)
                beam(b.B, fr.P(u, zt + 0.15, -hw - 0.3), fr.P(u, zt + 0.15, hw + 0.3), 0.3, 0.3, trim)
        xs = [fr.P(s, 0, w).x for s in (s0, s1) for w in (-hw, hw)]
        ys = [fr.P(s, 0, w).y for s in (s0, s1) for w in (-hw, hw)]
        rects.append((min(xs), max(xs), -max(ys), -min(ys)))
    keep = []
    for s in b.solids:
        if any(s[0] < r[1] and s[1] > r[0] and s[2] < r[3] and s[3] > r[2] for r in rects):
            continue
        keep.append(s)
    b.solids[:] = keep
    return cut


def passages(b, skip=(), **kw):
    """Opens every passage that client/public/world/passages.json (or the snapshot
    data/arch/passages_snapshot.json) maps through this building: one line per spec,
    `mk.passages(b)` at the end. skip: OSM way ids to leave closed. kw: passage() options."""
    bid = b.osm.get('id') if b.osm else None
    out = []
    for p in _passage_file():
        if bid in p.get('buildingIds', ()) and p['id'] not in skip:
            n = passage(b, p['line'], p['width'], p['clearance'], **kw)
            out.append((p['id'], n))
    print('passages opened:', out)
    return out


# ============================================================================================ manifest extras

_EXTRA = {}


def manifest_extra(b, holes=None, clearances=None):
    """Adds optional collision fields to the exported manifest (client/src/world/landmarks/<slug>.json):
      holes:      [[[x, z], ...], ...] GAME-coordinate rings (open, any winding): parts of the OSM
                  footprint that are open to the sky and walkable at terrain height (courtyards).
      clearances: [{x0, x1, z0, z1, under}] GAME-coordinate boxes where the footprint collider starts
                  at `under` (m above the manifest base, the solids' datum) instead of the ground
                  (the passage under a bridge).
    Older loaders ignore both. Call anywhere in a spec; written on --export."""
    from ucla_arch import pipeline
    e = _EXTRA.setdefault(b.slug, {})
    if holes:
        e['holes'] = [[[round(float(x), 2), round(float(z), 2)] for x, z in ring] for ring in holes]
    if clearances:
        e['clearances'] = [{k: round(float(c[k]), 2) for k in ('x0', 'x1', 'z0', 'z1', 'under')} for c in clearances]
    if getattr(pipeline, '_mk_manifest_extra', False):
        return
    pipeline._mk_manifest_extra = True
    orig = pipeline.write_manifest

    def write_manifest(bb, glb_name, stats, _orig=orig):
        path = _orig(bb, glb_name, stats)
        ex = _EXTRA.get(bb.slug)
        if ex:
            lines = open(path).read().rstrip('\n').split('\n')
            k = next(i for i, l in enumerate(lines) if l.startswith('  "stats"'))
            add = []
            for key in ('holes', 'clearances'):
                if key in ex:
                    items = ',\n'.join('    ' + json.dumps(v, separators=(', ', ': ')) for v in ex[key])
                    add.append('  "%s": [\n%s\n  ],' % (key, items))
            lines[k:k] = add
            open(path, 'w').write('\n'.join(lines) + '\n')
        return path
    pipeline.write_manifest = write_manifest


def osm_holes(b):
    """The OSM inner rings of the building (GAME coordinates, as in ucla.json)."""
    return [[tuple(p) for p in ring] for ring in (b.osm.get('holes') or [])]


def clearance_over(poly_xy, under):
    """Clearance box (game coordinates) over a Blender-XY polygon's bounding box."""
    xs = [p[0] for p in poly_xy]; ys = [p[1] for p in poly_xy]
    return dict(x0=min(xs), x1=max(xs), z0=-max(ys), z1=-min(ys), under=under)
