"""UCLA Meyer and Renee Luskin Conference Center (opened 2016), the campus hotel and conference centre on
the old Lot 6 site at the north end of Westwood Plaza, as a ucla_arch spec.

Research: data/arch/luskin_conference_center/refs/notes.json. Verified (UCLA Newsroom, 2016-17): seven
storeys, 295,000 sq ft, 254 guest rooms, 25,000 sq ft of conference space with a grand ballroom,
Plateia restaurant, 125-car underground garage, locally made brick dominating the exterior (chosen to
echo Royce Hall and Powell Library), LEED Platinum. The entry photo (newsroom 'luskin-ready') shows
the gated east forecourt: buff cast-stone ashlar with thin red-brick bands, tall dark-framed windows,
a flat dark steel canopy over the doors, ashlar gate walls with brick bands. The UCLA Magazine
exterior shows the brick hotel floors: salmon-red brick, cast-stone floor bands and window
surrounds, a cast-stone corner pilaster and a flat metal canopy over a ground-floor arcade.

A Sept 2025 UCLA Newsroom photo of the east side from the Westwood Plaza bus stop (critique.md) shows
three height tiers: a 2-storey ashlar entry pavilion, a 4-storey brick wing with its own overhanging
flat eave (the south arm's east end here), and the 7-storey hotel behind with one window per bay in
heavy cast-stone frames, vertical stone strips, thin light brick courses, a light ribbed-metal top
storey and a thin flat roof overhanging ~1.5 m; along the street a brick planter wall with a stone
coping, Italian cypresses and three benches.

NOT verified (no plans or aerial photos reachable): which arms are low (south from the photo, north
kept tall), the hotel U / podium split, storey heights (~26.4 m to the roof slab), the roof-terrace
courtyard over the podium, penthouses.
The architect is not confirmed (the 2012 concept sketch is credited to Hornberger + Worstell).

Footprint OSM way/407528998 (OSM 10 m / 3 levels is wrong: the building has seven storeys).
Placement: model y = 0 at the building's terrain base (game y = -1.97). Blender X = game x (east),
Blender Y = -game z. Footprint bbox Blender XY x -199.3..-125.2, y -231.3..-144.4
(game x -199.3..-125.2, z 144.4..231.3).
"""

import numpy as np

from ucla_arch import *
from ucla_arch import geom, materials, textures
import sitekit as sk

sk.define_site_materials()
b = Building('luskin_conference_center', osm='way/407528998')
B, G = b.B, b.G

# ----------------------------------------------------------------------------------------------
# materials (colours sampled from the UCLA Newsroom photos)
# ----------------------------------------------------------------------------------------------
LCC_BRICK = np.array([(0.79, 0.49, 0.38), (0.74, 0.44, 0.33), (0.83, 0.54, 0.42), (0.71, 0.42, 0.32),
                      (0.78, 0.52, 0.41), (0.69, 0.39, 0.30), (0.81, 0.47, 0.35), (0.76, 0.50, 0.43)])
CAST = np.array((0.85, 0.78, 0.65))


def _ashlar():
    """Buff cast-stone ashlar (0.63 m courses, 1.2 m blocks) with a three-course red brick band every
    2.1 m, as on the forecourt walls and the entry facade."""
    W, H = 512, 448
    U, V = textures.uv_grid(W, H, 2.4, 2.1)
    band = V < 0.21
    cb, hb = textures.brick_field(U, V, 0.07, 0.2, 12, seed=301, tones=LCC_BRICK)
    Vs = V - 0.21
    cs, hs = textures.stone_field(U, Vs, 0.63, 1.2, 2, joint=0.007, seed=302, base=CAST, var=0.035)
    col = np.where(band[..., None], cb, cs)
    hgt = np.where(band, hb, hs)
    col = textures.finish_color(col, hgt, W, H, 303, mortar=np.array((0.78, 0.74, 0.67)), grain=0.05)
    return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(textures.relief(hgt, W, H, 304, pit=0.05), 3.0)}


def _brick_bands(every, seed):
    """Light salmon-orange brick, varied tones, pale mortar, with a lighter single course every
    `every` courses (the thin horizontal brick courses of the photo)."""
    def make():
        W = H = 512
        U, V = textures.uv_grid(W, H, 2.03, 2.03)
        c, h = textures.brick_field(U, V, 0.0677, 0.203, 10, mortar=0.009, seed=seed, dark=0.03, tones=LCC_BRICK)
        row = np.floor(V / 0.0677).astype(int)
        band = (row % every) == 0
        c = np.where(band[..., None], np.array((0.88, 0.74, 0.62)) * (0.95 + 0.1 * textures.vnoise(W, H, 32, 32, 2, seed + 4))[..., None], c)
        col = textures.finish_color(c, h, W, H, seed + 1, mortar=np.array((0.84, 0.81, 0.76)))
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(textures.relief(h, W, H, seed + 2), 5.0)}
    return make


def _ribbed():
    """Light grey standing-seam / ribbed metal panel, ribs every 0.15 m (top storey)."""
    W = H = 256
    U, V = textures.uv_grid(W, H, 0.6, 0.6)
    f = (U / 0.15) % 1.0
    hgt = np.clip(1 - np.abs(f - 0.5) * 8, 0, 1)
    n = textures.vnoise(W, H, 8, 8, 2, 321)
    col = np.array((0.79, 0.78, 0.74))[None, None, :] * (0.9 + 0.08 * n + 0.08 * hgt)[..., None]
    return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(hgt, 2.0)}


materials.define('brick_lcc', texture=_brick_bands(6, 311), tile=(2.03, 2.03), rough=0.88, nstrength=1.4)
materials.define('brick_low', texture=_brick_bands(15, 331), tile=(2.03, 2.03), rough=0.88, nstrength=1.4)
materials.define('metal_panel', texture=_ribbed, tile=(0.6, 0.6), rough=0.45, metal=0.3)
materials.define('ashlar', texture=_ashlar, tile=(2.4, 2.1), rough=0.85, nstrength=1.0)
materials.define('caststone', texture=sk._noise_tex(tuple(CAST), 0.05, 30, 312), tile=(2.0, 2.0), rough=0.85)
materials.define('glass_lcc', color=(0.40, 0.50, 0.58), metal=0.3, rough=0.1)
materials.define('canopy', color=(0.21, 0.20, 0.19), metal=0.5, rough=0.4)
materials.define('fascia', color=(0.24, 0.23, 0.21), metal=0.4, rough=0.45)
materials.define('soffit', color=(0.85, 0.83, 0.80), rough=0.7)
materials.define('louvre_grey', color=(0.62, 0.62, 0.60), rough=0.7)
materials.define('asphalt', texture=sk._noise_tex((0.27, 0.27, 0.28), 0.08, 48, 341), tile=(3.0, 3.0), rough=0.92)
materials.define('teak', color=(0.62, 0.45, 0.28), rough=0.7)
materials.define('cypress', texture=sk._noise_tex((0.13, 0.22, 0.09), 0.35, 40, 351), tile=(1.5, 1.5), rough=0.95)
materials.define('olive', texture=sk._noise_tex((0.42, 0.47, 0.36), 0.3, 40, 352), tile=(1.5, 1.5), rough=0.95)

BASE = -1.97                              # game y of the building base (terrain bases['way/407528998'])


def T(x, y):
    """Terrain height relative to the model's z = 0."""
    return sk.terrain_h(x, y) - BASE


# ----------------------------------------------------------------------------------------------
# heights (storey heights estimated, not measured)
# ----------------------------------------------------------------------------------------------
L2 = 5.4                                  # ground floor (lobby, Plateia) 0 .. 5.4
POD = 11.0                                # podium roof (conference level 2 above the lobby)
FLOORS = [10.45, 13.55, 16.65, 19.75]     # brick hotel floors 3..6
ATTIC = 22.85                             # floor 7: light ribbed metal panels
TOP = 25.95                               # underside of the hotel roof slab
SLAB = (TOP, 26.35, 1.5)                  # hotel roof slab: bottom, top, overhang
LOW_TOP = 16.65                           # 4-storey wing: underside of its roof slab
LOW_SLAB = (LOW_TOP, 17.0, 1.0)

# ----------------------------------------------------------------------------------------------
# parts: the 7-storey hotel U (north, west, and south wing west of x = -150), a 4-storey brick wing
# at the east end of the south arm, and the 2-storey cast-stone podium / entry pavilion
# ----------------------------------------------------------------------------------------------
HOTEL = [(-199.1, -211.3), (-194.1, -211.3), (-194.1, -220.7), (-192.4, -220.7), (-192.4, -231.3), (-153.5, -231.2),
         (-153.5, -230.1), (-150.0, -230.08), (-150.0, -213.0), (-182.0, -213.0), (-182.0, -161.6),
         (-133.5, -161.6), (-133.5, -144.4), (-199.3, -144.6)]
LOW = [(-150.0, -230.08), (-134.0, -230.0), (-134.1, -225.9), (-134.1, -213.0), (-150.0, -213.0)]
PODIUM = [(-134.1, -225.9), (-132.3, -225.9), (-132.4, -221.1), (-130.8, -221.1), (-130.8, -213.0), (-125.2, -213.0),
          (-125.2, -205.4), (-147.4, -205.5), (-147.4, -189.6), (-143.3, -189.5), (-143.3, -185.4), (-147.3, -185.4),
          (-147.4, -169.6), (-125.6, -169.5), (-125.6, -161.6), (-131.2, -161.6), (-131.2, -153.1), (-133.5, -153.1),
          (-133.5, -161.6), (-182.0, -161.6), (-182.0, -213.0), (-134.1, -213.0)]
EAVES = {'podium': POD, 'wing_low': LOW_SLAB[1], 'hotel': SLAB[1]}


def near(p, q, tol=0.3):
    return abs(p[0] - q[0]) < tol and abs(p[1] - q[1]) < tol


def frames(w, v0, v1, b_=0.25, proj=0.08, clip=-99.0):
    """Heavy cast-stone window frames (b_ wide all round, proj proud, deeper sill) at every bay centre."""
    def fn(ctx):
        if v0 < clip + 0.1:
            return
        for c in ctx.centers:
            u0, u1 = c - w / 2, c + w / 2
            shape(ctx.acc, ctx.fr, rect_pts(u0 - b_, u1 + b_, v0 - b_, v1 + b_), [rect_pts(u0, u1, v0, v1)], w0=proj, w1=0.0,
                  mat='caststone', outer_sides=True)
            fbox(ctx.acc, ctx.fr, u0 - b_ - 0.05, u1 + b_ + 0.05, v0 - b_ - 0.06, v0 - b_ + 0.02, proj + 0.06, 0.0, 'caststone')
    return Custom(fn)


def strips(v0, v1, every=3, width=0.6, proj=0.06, clip=-99.0):
    """Vertical cast-stone strips between bay groups (every `every` bays)."""
    def fn(ctx):
        a = max(v0, clip + 0.02)
        if a >= v1:
            return
        c = ctx.centers
        for i in range(len(c) - 1):
            if i % every == every - 1:
                u = (c[i] + c[i + 1]) / 2
                fbox(ctx.acc, ctx.fr, u - width / 2, u + width / 2, a, v1, proj, 0.0, 'caststone')
    return Custom(fn)


def piers(v0, v1, width=0.7, proj=0.1):
    """Cast-stone piers between the ground-floor bays."""
    def fn(ctx):
        c = ctx.centers
        for i in range(len(c) - 1):
            u = (c[i] + c[i + 1]) / 2
            fbox(ctx.acc, ctx.fr, u - width / 2, u + width / 2, v0, v1, proj, 0.0, 'caststone')
    return Custom(fn)


def bars(specs, lights=3):
    """Dark mullions dividing big lobby openings into `lights` tall panes (no transoms). specs: (u or
    None for every bay, w, v0, v1, d)."""
    def fn(ctx):
        for (u, w, v0, v1, d) in specs:
            for c in ([u] if u is not None else ctx.centers):
                for k in range(1, lights):
                    uu = c - w / 2 + w * k / lights
                    fbox(ctx.acc, ctx.fr, uu - 0.04, uu + 0.04, v0, v1, -d + 0.1, -d + 0.02, 'metal')
    return Custom(fn)


def brick_floors(floors, mat, clip=-99.0, win_w=1.35):
    """One window per bay (1.35 x 2.05 m) in a heavy cast-stone frame; thin brick courses come from
    the brick texture."""
    regs = []
    for k, f in enumerate(floors):
        v0 = max(f, 10.6) if k == 0 else f
        top = f + 3.1
        regs += [Wall(v0, top, mat, per_bay=[Win(win_w, f + 0.75, f + 2.8, kind='rect', rmat='caststone', d=0.2, mullions=False)]),
                 frames(win_w, f + 0.75, f + 2.8, clip=clip)]
    return regs


def hotel_upper(clip=-99.0):
    """Hotel floors 3-6 brick, vertical stone strips, stone coping line, floor 7 in light ribbed metal
    with wider windows, ending under the roof slab."""
    return ([Course(10.45, 10.6, proj=0.08, mat='caststone')] + brick_floors(FLOORS, 'brick_lcc', clip)
            + [strips(10.6, ATTIC, clip=clip), Course(ATTIC, ATTIC + 0.15, proj=0.08, mat='caststone'),
               Wall(ATTIC + 0.15, TOP, 'metal_panel', per_bay=[Win(1.8, ATTIC + 0.5, ATTIC + 2.6, kind='rect', d=0.15, mullions=False)])])


def ground_brick(gwin, extra=()):
    """Hotel / wing ground floor away from the entry: brick over a cast-stone base course, stone
    piers between bays."""
    return [Wall(0, 0.9, 'caststone'), Wall(0.9, L2, 'brick_lcc', per_bay=[gwin], extra=list(extra)), piers(0.9, L2),
            bars([(None, gwin['w'], gwin['v0'], gwin['v1'], gwin['d'])])]


def hotel_regs(e):
    nb = e.get('neighbour')
    if nb:                          # walls rising over a lower part: registers_above() clips this
        return hotel_upper(clip=EAVES[nb])
    p0 = e['p0']
    extra = []
    gwin = Win(2.3, 1.1, 4.7, kind='rect', d=0.3, mullions=False)
    if near(p0, (-199.3, -144.6)):  # west face (Spaulding Field side)
        gwin = Win(1.8, 1.1, 4.6, kind='rect', d=0.3, mullions=False)
    elif near(p0, (-133.5, -153.1)):  # NE end: garage ramp portal (OSM parking_entrance at -129.4, -147.7)
        extra = [Win(5.6, 0.92, 3.9, kind='rect', fill='dark', d=3.0, u=4.4, mullions=False, rmat='caststone')]
    return ground_brick(gwin, extra) + [
        Course(L2, L2 + 0.3, proj=0.1, mat='caststone'),
        Wall(L2 + 0.3, 10.45, 'brick_lcc', per_bay=[Win(1.8, 6.4, 9.6, kind='rect', rmat='caststone', d=0.25, mullions=False)]),
        frames(1.8, 6.4, 9.6)] + hotel_upper()


def low_regs(e):
    """The 4-storey brick wing (south arm, east end): thin single light courses every metre, one
    framed window per bay, under its own 1 m flat eave."""
    nb = e.get('neighbour')
    clip = EAVES[nb] if nb else -99.0
    regs = [Course(10.45, 10.6, proj=0.08, mat='caststone')] + brick_floors([10.45, 13.55], 'brick_low', clip)
    if nb:
        return regs
    return ground_brick(Win(2.3, 1.1, 4.7, kind='rect', d=0.3, mullions=False)) + [
        Course(L2, L2 + 0.3, proj=0.1, mat='caststone'),
        Wall(L2 + 0.3, 10.45, 'brick_low', per_bay=[Win(1.6, 6.4, 9.6, kind='rect', rmat='caststone', d=0.25, mullions=False)]),
        frames(1.6, 6.4, 9.6)] + regs


def podium_regs(e):
    """Two public floors in ashlar (the entry pavilion): big dark-framed lobby glazing in 3 lights, a
    glazed vestibule, open arcades at the east ends of both arms (OSM covered footways), Plateia's
    windows, the SE garage portal."""
    p0 = e['p0']

    def stack(g1, g2, extra1=(), extra2=(), v_0=0.0):
        sp = [s_ for s_ in (g1, g2) if s_ and s_.get('fill', 'glass') == 'glass']
        sx = [s_ for s_ in list(extra1) + list(extra2) if s_.get('fill', 'glass') == 'glass']
        bspec = [(None, s_['w'], s_['v0'], s_['v1'], s_['d']) for s_ in sp] + [(s_['u'], s_['w'], s_['v0'], s_['v1'], s_['d']) for s_ in sx]
        return [Wall(v_0, L2, 'ashlar', per_bay=[g1] if g1 else [], extra=list(extra1)),
                Course(L2, L2 + 0.25, proj=0.08, mat='caststone'),
                Wall(L2 + 0.25, 10.4, 'ashlar', per_bay=[g2] if g2 else [], extra=list(extra2)),
                bars(bspec),
                Course(10.4, 10.7, proj=0.2, mat='caststone'),
                Parapet(10.7, 11.6, 'ashlar', coping=0.14, coping_proj=0.08)]
    W = lambda w, v0, v1, **k: Win(w, v0, v1, kind='rect', d=k.pop('d', 0.35), mullions=False, **k)
    if near(p0, (-143.3, -189.5)):                      # vestibule front: glass doors, canopy, tall window
        return stack(None, None, [W(2.6, 0.02, 4.0, d=0.45, u=2.05)], [W(2.6, 5.95, 10.1, d=0.45, u=2.05)])
    if any(near(p0, q) for q in ((-147.4, -205.5), (-147.3, -185.4))):   # lobby walls either side of the vestibule
        return stack(W(3.2, 0.3, 5.0), W(3.2, 5.95, 10.1))
    if any(near(p0, q) for q in ((-130.8, -213.0), (-125.2, -213.0), (-125.6, -169.5), (-125.6, -161.6))):
        arc = Win(3.0, 0.02, 4.3, kind='rect', d=3.2, rmat='ashlar', mullions=False)   # arcade, glazing at the back
        return stack(arc, W(2.4, 6.1, 9.9))
    if near(p0, (-132.3, -225.9)):                     # SE garage portal at drive level (lidar: sill ~ -0.9)
        return stack(None, None, [Win(3.4, -0.88, 3.0, kind='rect', fill='dark', d=2.5, u=2.4, mullions=False)], v_0=-0.9)
    if near(p0, (-131.2, -161.6)):                     # Plateia (restaurant node at -142.0, -156.1)
        return stack(W(2.8, 0.5, 4.8), W(2.4, 6.1, 9.9))
    return stack(W(2.6, 0.6, 4.8), W(2.4, 6.1, 9.9))


b.parts([
    Part('hotel', HOTEL, SLAB[1], hotel_regs, roof=None, bay=4.0),
    Part('wing_low', LOW, LOW_SLAB[1], low_regs, roof=None, bay=4.0),
    Part('podium', PODIUM, POD, podium_regs, roof=None, bay=4.4),
])
b.flat_roof(PODIUM, POD)


def offset_poly(poly, ds):
    """Outline of poly (CCW) with edge i pushed outwards by ds[i] (mitred corners)."""
    n = len(poly)
    lines = []
    for i in range(n):
        a, c = poly[i], poly[(i + 1) % n]
        dx, dy = c[0] - a[0], c[1] - a[1]
        L = (dx * dx + dy * dy) ** 0.5
        nx, ny = dy / L, -dx / L
        lines.append(((a[0] + nx * ds[i], a[1] + ny * ds[i]), (dx / L, dy / L)))
    out = []
    for i in range(n):
        (p, d), (q, e) = lines[i - 1], lines[i]
        den = d[0] * e[1] - d[1] * e[0]
        if abs(den) < 1e-6:
            out.append(q)
            continue
        t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den
        out.append((p[0] + d[0] * t, p[1] + d[1] * t))
    return out


def roof_slab(poly, z0, z1, ds):
    """Thin flat roof slab overhanging the walls: roof top (flatroof), light soffit ring, dark fascia."""
    poly = geom.ccw(poly)
    outer = offset_poly(poly, ds)
    b.flat_roof(outer, z1)
    n = len(poly)
    for i in range(n):
        a, c, A, C = poly[i], poly[(i + 1) % n], outer[i], outer[(i + 1) % n]
        if ds[i] > 0.01 or ds[i - 1] > 0.01:
            B.oface([(a[0], a[1], z0), (c[0], c[1], z0), (C[0], C[1], z0), (A[0], A[1], z0)], 'soffit', (0, 0, -1), 0.8)
        dx, dy = C[0] - A[0], C[1] - A[1]
        B.oface([(A[0], A[1], z0), (C[0], C[1], z0), (C[0], C[1], z1), (A[0], A[1], z1)], 'fascia', (dy, -dx, 0))


HOTEL_SLAB = [p for p in HOTEL]
roof_slab(HOTEL_SLAB, SLAB[0], SLAB[1], [SLAB[2]] * len(HOTEL_SLAB))
LOW_S = [(-150.0, -230.08), (-134.05, -230.0), (-134.05, -213.0), (-150.0, -213.0)]
roof_slab(LOW_S, LOW_SLAB[0], LOW_SLAB[1], [1.0, 1.0, 1.0, 0.0])

# cast-stone pilasters on the hotel's main outside corners, up to the coping line under the metal storey
for (x, y, sx, sy) in ((-199.3, -144.6, -1, 1), (-133.5, -144.4, 1, 1), (-192.4, -231.3, -1, -1), (-199.1, -211.3, -1, -1)):
    b.corner_pier(x, y, sx, sy, ATTIC, size=1.0, proj=0.1, mat='caststone', cap='caststone')
b.corner_pier(-134.0, -230.0, 1, -1, LOW_TOP, size=1.0, proj=0.1, mat='caststone', cap='caststone')

# ----------------------------------------------------------------------------------------------
# base down to the real ground: the terrain falls 2-5 m along the south (Strathmore Place) side.
# Each footprint edge gets ashlar down to the lowest ground sampled just outside it; on the south
# face this is an exposed lower storey with a cast-stone water table and the garage door at the
# level of its drive (OSM way 965493686 / parking entrance at x -171.7, ground game y -6.15).
# ----------------------------------------------------------------------------------------------
from ucla_arch.facade import _place
FP = b.footprint
for i in range(len(FP)):
    p, q = FP[i], FP[(i + 1) % len(FP)]
    fr = Frame(p, q)
    zs = [T(*fr.P(fr.L * t, 0, w)[:2]) for t in (0.0, 0.25, 0.5, 0.75, 1.0) for w in (0.5, 1.5, 3.0)]
    zb = min(min(zs) - 0.3, -0.4)
    top = -0.9 if near(p, (-132.3, -225.9)) else 0.0
    ops = []
    if near(p, (-192.4, -231.3)):
        o = _place(Win(6.5, -4.2, -0.6, kind='rect', fill='dark', d=3.0, u=20.7, mullions=False, rmat='caststone'), 0.0)
        ops = [o]
    geom.wall(B, fr, rect_pts(0, fr.L, zb, top), ops, 'ashlar')
    for o in ops:   # 0.4 m cast-stone surround
        for (a0, a1, c0, c1) in ((o['u0'] - 0.4, o['u0'], -4.2, -0.2), (o['u1'], o['u1'] + 0.4, -4.2, -0.2), (o['u0'], o['u1'], -0.6, -0.2)):
            fbox(B, fr, a0, a1, c0, c1, 0.1, 0.0, 'caststone')
    if zb < -1.0 and top == 0.0:   # water table where a lower storey is exposed
        fbox(B, fr, 0.0, fr.L, -0.22, 0.02, 0.1, 0.0, 'caststone')

# garage apron on the south drive, sloping with the ground into the door
GX0, GX1 = -175.3, -168.1
G.oface([(GX0, -231.3, -4.17), (GX1, -231.3, -4.17), (GX1, -235.8, T(GX1, -235.8) + 0.05), (GX0, -235.8, T(GX0, -235.8) + 0.05)],
        'asphalt', (0, 0, 1))

# south-west corner: stepped walk beside the Strathmore underpass with a concrete parapet (OSM 956996140-142)
xs = [-207.0 + 3.0 * k for k in range(14)] + [-166.5]
for xa, xb in zip(xs, xs[1:]):
    za, zb_ = T(xa, -236.0) + 0.04, T(xb, -236.0) + 0.04
    G.oface([(xa, -234.7, za), (xb, -234.7, zb_), (xb, -237.3, zb_), (xa, -237.3, za)], 'concrete', (0, 0, 1))
    if xb <= -171.0:
        geom.box(G, xa, xb, -237.65, -237.35, min(za, zb_) - 0.5, max(za, zb_) + 0.95, 'concrete')
        b.solid(xa, xb, -237.65, -237.35, max(za, zb_) + 0.95)

# ----------------------------------------------------------------------------------------------
# canopies: entry (thin dark steel slab on the vestibule, photo), long thin canopies 4 m deep over the
# arcades at the east ends of both arms (OSM covered footways; UCLA Magazine photo)
# ----------------------------------------------------------------------------------------------
def canopy(x0, x1, y0, y1, z, t=0.32):
    geom.box(B, x0, x1, y0, y1, z, z + t, 'canopy', bottom=True)


canopy(-143.3, -139.6, -191.2, -183.6, 4.2, 0.38)
canopy(-125.6, -121.6, -169.5, -161.6, 4.6, 0.25)
canopy(-125.2, -121.2, -213.0, -205.4, 4.6, 0.25)

# ----------------------------------------------------------------------------------------------
# rooftop plant (generic), set back >= 6 m from every eave so it is hidden from the street
# ----------------------------------------------------------------------------------------------
for (x0, x1, y0, y1, h) in ((-193.0, -188.3, -195.0, -175.0, 2.6), (-175.0, -160.0, -150.8, -155.4, 2.4)):
    geom.box(B, x0, x1, y0, y1, SLAB[1], SLAB[1] + h, 'louvre_grey')

# ----------------------------------------------------------------------------------------------
# courtyard terrace on the podium roof (generic: pavers, planters with low planting)
# ----------------------------------------------------------------------------------------------
CY = (-181.6, -147.8, -212.6, -162.0)
b.paving([(CY[0], CY[2]), (CY[1], CY[2]), (CY[1], CY[3]), (CY[0], CY[3])], z=POD + 0.03, mat='paving')
for (x0, x1, y0, y1) in ((-178.0, -170.0, -205.0, -199.0), (-162.0, -154.0, -205.0, -199.0), (-178.0, -170.0, -176.0, -170.0),
                         (-162.0, -154.0, -176.0, -170.0), (-168.5, -163.5, -191.5, -183.5)):
    geom.box(B, x0, x1, y0, y1, POD, POD + 0.6, 'caststone')
    geom.box(B, x0 + 0.25, x1 - 0.25, y0 + 0.25, y1 - 0.25, POD + 0.5, POD + 0.62, 'lawn', bottom=False)
    for k in range(2):
        cx = x0 + (x1 - x0) * (0.3 + 0.4 * k); cy = (y0 + y1) / 2
        sk.lathe(B, cx, cy, [(0.0, POD + 0.6), (1.1, POD + 0.65), (0.9, POD + 1.5), (0.0, POD + 1.75)], 'foliage', seg=8)

# ----------------------------------------------------------------------------------------------
# Westwood Plaza arrival frontage: OSM loop drive (way 495920257) and garage spurs (884947474-477),
# the transit island with its brick planter wall, stone coping and raised bed, Italian cypresses and
# three benches at the Gateway Plaza bus stop (UCLA Newsroom, Sept 2025)
# ----------------------------------------------------------------------------------------------
def drive(pts, w):
    for (a, c) in zip(pts, pts[1:]):
        dx, dy = c[0] - a[0], c[1] - a[1]
        L = (dx * dx + dy * dy) ** 0.5
        nx, ny = -dy / L * w / 2, dx / L * w / 2
        e = 0.35 / L   # overlap the joints a little
        a2 = (a[0] - dx * e, a[1] - dy * e); c2 = (c[0] + dx * e, c[1] + dy * e)
        q = [(a2[0] + nx, a2[1] + ny), (a2[0] - nx, a2[1] - ny), (c2[0] - nx, c2[1] - ny), (c2[0] + nx, c2[1] + ny)]
        G.oface([(x, y, T(x, y) + 0.06) for x, y in q], 'asphalt', (0, 0, 1))


drive([(-105.0, -169.5), (-117.5, -172.5), (-122.8, -175.7), (-124.9, -183.1), (-124.7, -193.5), (-122.4, -199.4),
       (-120.4, -210.0), (-120.0, -216.0), (-121.0, -220.0), (-123.0, -223.0), (-126.0, -225.0), (-129.1, -226.0)], 6.0)
drive([(-122.4, -199.4), (-115.0, -203.0), (-104.8, -203.9)], 5.0)
drive([(-129.4, -147.7), (-126.0, -148.0), (-123.0, -150.0), (-121.0, -152.0), (-121.0, -162.0), (-121.0, -168.0),
       (-122.8, -175.7)], 5.0)

IX0, IX1, IY0, IY1 = -121.6, -116.6, -201.0, -174.0      # transit island (raised bed in a brick wall)
zi = T(-116.6, -187.5)
geom.box(G, IX0, IX1, IY0, IY1, zi - 0.4, zi + 1.3, 'brick_low', top=False)
for (a, c, d_) in (((IX0 + 0.45, IY0 + 0.45), (IX1 - 0.45, IY0 + 0.45), (0, 1, 0)), ((IX1 - 0.45, IY0 + 0.45), (IX1 - 0.45, IY1 - 0.45), (-1, 0, 0)),
                   ((IX1 - 0.45, IY1 - 0.45), (IX0 + 0.45, IY1 - 0.45), (0, -1, 0)), ((IX0 + 0.45, IY1 - 0.45), (IX0 + 0.45, IY0 + 0.45), (1, 0, 0))):
    G.oface([(a[0], a[1], zi + 1.1), (c[0], c[1], zi + 1.1), (c[0], c[1], zi + 1.3), (a[0], a[1], zi + 1.3)], 'brick_low', d_)
G.oface([(IX0 + 0.45, IY0 + 0.45, zi + 1.1), (IX1 - 0.45, IY0 + 0.45, zi + 1.1), (IX1 - 0.45, IY1 - 0.45, zi + 1.1),
         (IX0 + 0.45, IY1 - 0.45, zi + 1.1)], 'lawn', (0, 0, 1))
for (x0, x1, y0, y1) in ((IX0 - 0.05, IX1 + 0.05, IY0 - 0.05, IY0 + 0.5), (IX0 - 0.05, IX1 + 0.05, IY1 - 0.5, IY1 + 0.05),
                         (IX0 - 0.05, IX0 + 0.5, IY0 + 0.5, IY1 - 0.5), (IX1 - 0.5, IX1 + 0.05, IY0 + 0.5, IY1 - 0.5)):
    geom.box(G, x0, x1, y0, y1, zi + 1.3, zi + 1.4, 'caststone', bottom=True)
b.solid(IX0, IX1, IY0, IY1, zi + 1.4)
for k, y in enumerate((-177.5, -182.0, -186.5, -191.0, -195.5, -199.0)):   # olives and low shrubs on the bed
    sk.lathe(G, -119.1, y, [(0.0, zi + 1.1), (0.8, zi + 1.15), (1.0, zi + 1.9), (0.5, zi + 2.6), (0.0, zi + 2.75)], 'olive', seg=7)
for y in (-175.5, -180.0, -184.0, -191.0, -195.5, -200.0):                  # Italian cypresses, ~12 m
    z0 = T(-115.7, y)
    sk.lathe(G, -115.7, y, [(0.25, z0), (0.48, z0 + 1.5), (0.55, z0 + 4.0), (0.45, z0 + 8.0), (0.22, z0 + 10.8), (0.0, z0 + 12.2)],
             'cypress', seg=8)
    b.solid(-116.1, -115.3, y - 0.4, y + 0.4, z0 + 3.0)
for y in (-185.7, -187.6, -189.5):                                          # three teak benches facing the street
    z0 = T(-115.0, y)
    y0, y1 = y - 0.8, y + 0.8
    geom.box(G, -115.25, -114.75, y0, y1, z0 + 0.42, z0 + 0.48, 'teak', bottom=True)
    geom.box(G, -115.3, -115.22, y0, y1, z0 + 0.5, z0 + 0.9, 'teak')
    for yy in (y0 + 0.05, y1 - 0.11):
        geom.box(G, -115.3, -114.75, yy, yy + 0.06, z0, z0 + 0.65, 'teak', top=True)
    b.solid(-115.3, -114.75, y0, y1, z0 + 0.9)


# ----------------------------------------------------------------------------------------------
# east forecourt (the recess in the footprint): concrete walk with red-brick borders from the drive
# to the vestibule, ashlar gate walls with brick bands, a black steel gate, planting beds
# ----------------------------------------------------------------------------------------------
YE = -187.45                      # entry axis (OSM main entrance at -143.3, -187.3)
XF0, XF1 = -147.4, -125.4         # forecourt back wall .. mouth on the drive
YF0, YF1 = -205.4, -169.6
b.paving([(XF0, YF0), (XF1, YF0), (XF1, YF1), (XF0, YF1)], z=0.02, mat='paving')
b.paving([(-143.3, YE - 1.5), (XF1, YE - 1.5), (XF1, YE + 1.5), (-143.3, YE + 1.5)], z=0.04, mat='concrete')
for s in (-1, 1):
    y0, y1 = sorted((YE + s * 1.5, YE + s * 2.4))
    b.paving([(-143.3, y0), (XF1, y0), (XF1, y1), (-143.3, y1)], z=0.04, mat='bricktread')
b.ramp(-143.3, XF1, YE - 2.4, YE + 2.4, 'x', -143.3, 0.04, XF1, 0.04)

XG = -134.0                       # gate line
GW = 2.3                          # half the gate opening
for s in (-1, 1):
    ya, yb = sorted((YE + s * GW, YE + s * (GW + 6.6)))
    geom.box(G, XG - 0.3, XG + 0.3, ya, yb, -0.3, 2.45, 'ashlar')
    geom.box(G, XG - 0.38, XG + 0.38, ya - 0.05, yb + 0.05, 2.45, 2.62, 'caststone', bottom=True)
    b.solid(XG - 0.3, XG + 0.3, ya, yb, 2.62)
    # stone gate posts and the black steel gate leaves, swung open into the forecourt (vertical bars on a frame)
    yh = YE + s * GW
    ya_, yb_ = sorted((yh, yh + s * 0.7))
    geom.box(G, XG - 0.4, XG + 0.4, ya_, yb_, -0.3, 2.9, 'caststone')
    geom.box(G, XG - 0.46, XG + 0.46, ya_ - 0.05, yb_ + 0.05, 2.9, 3.05, 'caststone', bottom=True)
    b.solid(XG - 0.4, XG + 0.4, ya_, yb_, 3.05)
    yl = yh - s * 0.05
    for z in (0.12, 2.55):
        geom.box(G, XG - 2.3, XG - 0.4, yl - 0.03, yl + 0.03, z, z + 0.07, 'steel_black')
    for k in range(0, 9):
        xx = XG - 0.45 - 1.85 * k / 8
        geom.box(G, xx - 0.025, xx + 0.025, yl - 0.025, yl + 0.025, 0.12, 2.62, 'steel_black')
    # planting beds in front of and behind the walls
    for (xa, xb) in ((XG + 0.8, XF1 - 0.6), (XF0 + 1.0, XG - 1.0)):
        yA, yB = sorted((YE + s * 3.4, YE + s * 15.5))
        geom.box(G, xa, xb, yA, yB, -0.1, 0.3, 'caststone', top=False)
        geom.box(G, xa + 0.15, xb - 0.15, yA + 0.15, yB - 0.15, 0.28, 0.4, 'lawn')
        b.solid(xa, xb, yA, yB, 0.4)
        for k in range(3):   # low shrub mounds
            cx = xa + (xb - xa) * (0.25 + 0.25 * k); cy = (yA + yB) / 2 + (k - 1) * 2.5
            sk.lathe(G, cx, cy, [(0.0, 0.4), (0.9, 0.45), (0.75, 0.95), (0.0, 1.1)], 'foliage', seg=8)

# ----------------------------------------------------------------------------------------------
# glass: the kit's 'glass' is small-paned (muntins in the texture); use plain reflective glazing
# ----------------------------------------------------------------------------------------------
for acc in (B, G):
    acc.M[:] = ['glass_lcc' if m == 'glass' else m for m in acc.M]
