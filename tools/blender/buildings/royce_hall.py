"""Royce Hall (1929), as a ucla_arch spec.

Measured from 22 Google Street View panoramas (rectified onto the OSM wall planes, see
data/arch/royce_hall/measurements.md) and the OSM footprint way/422876632. Blender XY: X east,
Y north (= -game z).

  * south front: twin Lombard towers (W: 3-light belfry, E: 2-light) with stacked arched corbel
    tables, the stone entrance block with a triple open portal, an upper open loggia under a
    corbelled gable, and two one-storey arcaded loggias (columns grouped between piers) in front
    of set-back brick wings with tall arched windows under relieving arches
  * round end turrets, the flat-roofed auditorium, the tiled rear block, the east annex with
    bifora windows
"""

import math
import os

from ucla_arch import *
from ucla_arch import geom, site_data

b = Building('royce_hall', osm='way/422876632')

AX = 167.65                  # entrance axis
FRONT, LOG_F, UPW, WING_N = 164.1, 165.9, 171.5, 182.6   # tower/entrance front, loggia front, upper wing wall, wing back
LOG_TOP, EAVE_W = 6.6, 16.3
TW, TE, TY1 = (151.5, 160.7), (174.6, 183.8), 173.3      # towers (x ranges), tower back
TOWER_TOP = 32.4
WINGS = ((129.8, 151.5, 'W'), (183.8, 205.5, 'E'))

# ------------------------------------------------------------------------------------------------
# local elements (kit gaps, see the report)
# ------------------------------------------------------------------------------------------------


def relieving_arch(fr, uc, crown, w, t=0.2, proj=0.06, mat='brick'):
    """GAP: brick relieving arch standing proud of the wall around a window."""
    r = w / 2
    ring(b.B, fr, uc, crown - r, r - t, r, proj, 0.0, mat=mat, seg=12, a1=math.pi)


def lesenes(ctx, v0, v1, w=0.6, centre=False, mat='tower', proj=0.1):
    """GAP: Lombard pilaster strips (corners, optional centre) up a tower face."""
    us = [(0, w), (ctx.L - w, ctx.L)] + ([(ctx.L / 2 - w / 2, ctx.L / 2 + w / 2)] if centre else [])
    for a, c in us:
        fbox(b.B, ctx.fr, a, c, v0, v1, proj, 0.0, mat)


def stage_corbels(v, inset=0.6):
    """GAP: arched corbel table between the lesenes, with a thin stone course (no big cornice)."""
    return Cornice(v, v + 0.18, proj=0.14, over=-inset, drop=0.42, bay=0.6)


def arcade_groups(fr, groups, v0=1.0, col_top=3.75, crown=4.6, depth=0.6):
    """GAP: one-storey loggia front: groups of open arches on free-standing columns between solid
    piers. groups: [(u0, n_arches)] with a 1.5 m arch pitch. Returns the opening specs (for the
    wall) after placing the colonnades."""
    ops = []
    for u0, n in groups:
        u1 = u0 + 1.5 * n
        us = [u0 + 1.5 * k for k in range(n + 1)]
        ops.append(Win(u1 - u0, v0, crown, kind='rect', u=(u0 + u1) / 2, fill='open', d=depth))
        # kit colonnade(span_v=...) cuts its arch holes from the column base, below the slab: columns only
        b.colonnade(fr, us[1:-1], v0, col_top, r=0.16, w=-0.3, arches=False)
        for u in us[1:-1]:  # cushion capitals
            fbox(b.B, fr, u - 0.26, u + 0.26, col_top - 0.24, col_top, -0.04, -0.56, 'stone')
        for a, c in zip(us, us[1:]):  # spandrels with semicircular intrados springing at col_top
            r = (c - a) / 2 - 0.26
            m = (a + c) / 2
            arc = [(m + r * math.cos(math.pi * k / 10), col_top + r * math.sin(math.pi * k / 10)) for k in range(11)]
            shape(b.B, fr, [(m + r, col_top), (c, col_top), (c, crown), (a, crown), (a, col_top), (m - r, col_top)] + arc[1:10][::-1],
                  w0=0.0, w1=-0.56, mat='stone', outer_sides=True)
    return ops


def deep_space(x0, x1, y0, y1, floor, ceil):
    """GAP: floor + soffit of an open loggia / vestibule behind open arches."""
    box(b.B, x0, x1, y0, y1, floor - 0.2, floor, 'paving')
    box(b.B, x0, x1, y0, y1, ceil, ceil + 0.25, 'stone', bottom=True, top=False)


def round_turret(cx, cy, r, z1, banded=6.6, wins=(), arcade=True):
    """GAP: round stair turret as a 16-sided polygon stage stack with a low tile cone."""
    stages = [(0.0, banded, 'banded', lambda f: [])]
    zz = z1 - (2.2 if arcade else 0.0)
    stages.append((banded, zz, 'brick', lambda f: [Win(0.45, v0, v1, kind='rect', u=f.L / 2, fill='dark', d=0.25, sill=True)
                                                    for (v0, v1) in wins] if f.n.y < 0.6 else []))
    if arcade:  # blind arcade ring at the top
        stages.append((zz, z1, 'brick', lambda f: [Win(0.55, zz + 0.3, z1 - 0.35, u=f.L / 2, fill='recess', d=0.15, seg=6)]))
    for z0, z1_, mat, fn in stages:
        b.polygon_stage(cx, cy, r, z0, z1_, ops_fn=fn, mat=mat, sides=12, corbels=(z1_ == z1), cornice=None)
    top = z1
    geom.oct_slab(b.B, cx, cy, 0, r + 0.25, top, top + 0.3, sides=12)
    geom.pyramid(b.B, ngon(cx, cy, r + 0.2, 12), top + 0.3, top + 1.6, 'roof')


# ------------------------------------------------------------------------------------------------
# front wing: loggias, set-back upper walls, end turrets, wing roofs
# ------------------------------------------------------------------------------------------------
# arch groups along the loggia, from the outer end (W wing) / from the tower (E wing), measured
W_GROUPS = [(1.5, 2), (5.5, 3), (11.0, 3), (16.5, 3)]
W_CENTRES = [2.25 + 0.75, 7.75, 13.25, 18.75]

for x0, x1, side in WINGS:
    L = x1 - x0
    groups = W_GROUPS if side == 'W' else [(L - u - 1.5 * n, n) for u, n in W_GROUPS]
    centres = W_CENTRES if side == 'W' else [L - c for c in W_CENTRES]
    fr = b.frame((x0, LOG_F), (x1, LOG_F))
    ops = arcade_groups(fr, groups)
    facade(b, fr, [
        Wall(0, 5.15, 'stone', extra=ops),
        Cornice(5.15, 5.3, proj=0.12, over=0.0, drop=0.38, bay=0.5),
        Wall(5.3, 6.3, 'stone'),
        Course(6.3, LOG_TOP, proj=0.2),
    ], name='loggia ' + side)
    deep_space(x0 + 0.3, x1 - 0.3, LOG_F + 0.6, UPW, 1.0, 4.6)
    # loggia end: stone end bay with one big open arch
    end = b.frame((x0, UPW), (x0, LOG_F)) if side == 'W' else b.frame((x1, LOG_F), (x1, UPW))
    facade(b, end, [Wall(0, 6.3, 'stone', extra=[Win(2.4, 1.0, 4.6, u=end.L / 2, fill='open', d=0.6)]),
                    Course(6.3, LOG_TOP, proj=0.2)], name='loggia end ' + side)
    # set-back wall: banded ground storey inside the loggia, mezzanine, ornament band, piano nobile
    back = b.frame((x0, UPW), (x1, UPW))
    facade(b, back, centers=centres, name='wing ' + side, registers=[
        Wall(0, LOG_TOP, 'banded', per_bay=[Win(1.5, 1.6, 4.0, sill=True)]),
        Wall(LOG_TOP, 8.4, 'brick', per_bay=[Win(0.5, 7.2, 7.9, kind='rect', du=s * 0.45, d=0.15) for s in (-1, 1)]),
        Ornament(8.4, 9.2), Course(9.2, 9.45),
        Wall(9.45, 15.9, 'brick', per_bay=[Win(1.3, 10.0, 13.6, hood=True, sill=True)]),
        Custom(lambda ctx: [relieving_arch(ctx.fr, c, 14.2, 2.4) for c in ctx.centers]),
        Cornice(15.9, EAVE_W, proj=0.3, over=0.0),
    ])
    # outer end wall of the wing above the loggia (the turret stands in front of it)
    ox = x0 if side == 'W' else x1
    endw = b.frame((ox, WING_N), (ox, UPW)) if side == 'W' else b.frame((ox, UPW), (ox, WING_N))
    facade(b, endw, [Wall(0, 15.9, 'brick'), Cornice(15.9, EAVE_W, proj=0.3, over=0.0)], name='wing end ' + side)
    b.finial(ox + (0.4 if side == 'W' else -0.4), LOG_F + 0.4, LOG_TOP, height=1.2)

# round turrets (centre x, y, apothem), shared by the turret stacks and the plinth below them
T_END_W, T_END_E = (127.4, 176.6, 2.7), (207.7, 177.1, 2.7)
T_NE, T_N, T_NW, T_NE_STAIR = (206.9, 254.4, 2.5), (152.3, 238.4, 2.7), (124.9, 231.8, 2.0), (179.6, 239.0, 2.2)
TURRETS = (T_END_W, T_END_E, T_NE, T_N, T_NW, T_NE_STAIR)
round_turret(*T_END_W, 16.6, wins=((8.0, 9.3), (11.5, 12.8)))
round_turret(*T_END_E, 16.6, wins=((8.0, 9.3), (11.5, 12.8)))

# ------------------------------------------------------------------------------------------------
# towers (Lombard: banded base, lesenes, stacked corbel tables; the two belfries differ)
# ------------------------------------------------------------------------------------------------
STAGES = (9.4, 15.2, 20.3, 25.4)
for (x0, x1), lights in ((TW, 3), (TE, 2)):
    for p0, p1 in (((x1, TY1), (x0, TY1)), ((x0, TY1), (x0, FRONT)), ((x0, FRONT), (x1, FRONT)), ((x1, FRONT), (x1, TY1))):
        f = b.frame(p0, p1)
        mid = f.L / 2
        bel = ([Win(0.8, 26.2, 29.4, u=mid + o, fill='dark', d=0.6, hood=True, seg=8) for o in (-1.65, 0, 1.65)] if lights == 3 else
               [Win(1.0, 26.0, 29.5, u=mid + o, fill='dark', d=0.6, hood=True, seg=8) for o in (-1.5, 1.5)])
        slits = [Win(0.38, v0, v0 + 1.3, u=mid, fill='dark', d=0.3, seg=6) for v0 in (11.0, 16.9, 21.9)]
        facade(b, f, centers=[], name='tower', registers=[
            Wall(0, 6.5, 'tower'), Course(6.5, 6.7, proj=0.1),
            Wall(6.7, 25.6, 'brick', extra=slits),
            Custom(lambda ctx: lesenes(ctx, 6.7, 25.6, centre=True)),
            *[stage_corbels(v) for v in STAGES],
            Wall(25.6, 31.6, 'tower', extra=bel),
            Cornice(31.6, 31.8, proj=0.14, over=0.0, drop=0.42, bay=0.6),
            Wall(31.8, TOWER_TOP, 'brick'),
            Cornice(TOWER_TOP, TOWER_TOP + 0.45, proj=0.3, over=0.2, corbels=False),
        ])
    b.pyramid_roof([(x0 - 0.45, FRONT - 0.45), (x1 + 0.45, FRONT - 0.45), (x1 + 0.45, TY1 + 0.45), (x0 - 0.45, TY1 + 0.45)],
                   TOWER_TOP + 0.45, 33.9, finial=0.9)

# ------------------------------------------------------------------------------------------------
# entrance block: triple open portal, upper open loggia, corbelled gable
# ------------------------------------------------------------------------------------------------
EX0, EX1, EY1 = TW[1], TE[0], TY1
GABLE_EAVE, GABLE_APEX = 18.9, 21.9
fr = b.frame((EX0, FRONT), (EX1, FRONT))
L = fr.L; mid = L / 2
lower = [Win(3.6, 1.2, 7.8, u=mid + k * 4.6, fill='open', d=1.0, hood=True, hood_mat='stone') for k in (-1, 0, 1)]
upper = [Win(3.8 if k == 0 else 3.6, 10.9, 18.3 if k == 0 else 16.3, u=mid + k * 4.6, fill='open', d=0.9, hood=True)
         for k in (-1, 0, 1)]
facade(b, fr, centers=[], name='entrance', registers=[
    Wall(0, 8.2, 'stone', extra=lower),
    Ornament(8.2, 9.0), Wall(9.0, 9.7, 'stone'),
    Cornice(9.7, 9.9, proj=0.15, over=0.0, drop=0.4, bay=0.5), Course(9.9, 10.6, proj=0.22),
    Gable(10.6, GABLE_EAVE, GABLE_APEX, extra=upper),
])
for k in (-0.5, 0.5):  # colonnettes on the piers between the arches, below and above
    for s in (-0.22, 0.22):
        b.column(*fr.P(mid + k * 4.6 + s, 0, 0.2)[:2], 1.2, 5.9, 0.15)
        b.column(*fr.P(mid + k * 4.6 + s, 0, 0.2)[:2], 10.6, 14.4, 0.14)
# vestibule and upper loggia behind the open arches
vest = b.frame((EX0, 168.6), (EX1, 168.6))
facade(b, vest, centers=[], name='vestibule', registers=[
    Wall(1.2, 7.8, 'banded', extra=[Door(mid + k * 4.6, w=2.0, v1=4.6, door_h=3.2, v0=1.22) for k in (-1, 0, 1)])])
deep_space(EX0, EX1, FRONT + 1.0, 168.6, 1.2, 7.8)
upl = b.frame((EX0, 167.6), (EX1, 167.6))
facade(b, upl, centers=[], name='upper loggia', registers=[
    Wall(10.6, 18.3, 'brick', extra=[Win(1.4, 11.4, 15.0, u=mid + k * 4.6, hood=True, sill=True) for k in (-1, 0, 1)])])
deep_space(EX0, EX1, FRONT + 0.9, 167.6, 10.6, 16.3)
b.gable_roof(EX0, EX1, FRONT, EY1, 'y', GABLE_EAVE, (GABLE_APEX - GABLE_EAVE) / mid, over_eave=0.3, verge0=0.35)

# ------------------------------------------------------------------------------------------------
# auditorium (flat roofs) and everything behind the front
# ------------------------------------------------------------------------------------------------


def rear_regs(e):
    mx, my = (e['p0'][0] + e['p1'][0]) / 2, (e['p0'][1] + e['p1'][1]) / 2
    if mx > 195.3 and my > 221.0:  # east annex: bifora windows under relieving arches, eave 9.7
        return [Wall(0, 5.0, 'banded', per_bay=[Win(1.0, 1.5, 3.8, kind='rect', sill=True)]), Course(5.0, 5.2),
                Wall(5.2, 9.2, 'brick', per_bay=[Win(0.55, 5.9, 8.6, du=s * 0.38, sill=True, seg=6) for s in (-1, 1)]),
                Custom(lambda ctx: [(relieving_arch(ctx.fr, c, 9.15, 2.1),
                                     b.column(*ctx.fr.P(c, 0, -0.1)[:2], 5.9, 8.3, 0.07, seg=6)) for c in ctx.centers]),
                Cornice(9.2, 9.7, proj=0.3, over=0.0)]
    return [Wall(0, 4.5, 'brick', per_bay=[Win(1.2, 1.4, 3.4, kind='rect', sill=True)]), Course(4.5, 4.7),
            Wall(4.7, 13.5, 'brick', per_bay=[Win(1.4, 6.0, 11.0, sill=True, seg=6)]),
            Cornice(13.5, 14.0, proj=0.3, over=0.0)]


# OSM walls of the rear, west side and annex (the front wing, towers, entrance and turrets are above;
# #62, the auditorium strip's east face, comes from its Part)
TURRET_EDGES = set(range(0, 6)) | set(range(9, 13)) | set(range(17, 22)) | set(range(23, 30))  # OSM arcs: round turrets below
b.wrap(rear_regs, bay=4.8, skip=set(range(38, 63)) | TURRET_EDGES)


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def flat_top(z, windows=False):
    """auditorium / side-strip stack: plain brick up to a corbel cornice and a parapet"""
    up = [Win(1.4, 8.0, 13.5, hood=True, sill=True)] if windows else []
    return [Wall(0, 5.0, 'banded'), Course(5.0, 5.2), Wall(5.2, z - 1.0, 'brick', per_bay=up),
            Cornice(z - 1.0, z - 0.7, proj=0.2, over=0.0), Parapet(z - 0.7, z + 0.3)]


WEST = [(129.5, WING_N), (140.2, WING_N), (140.2, 237.5), (126.7, 237.3), (126.8, 228.2), (126.8, 221.7), (123.8, 221.7),
        (123.8, 215.6), (121.1, 215.6), (121.1, 192.2), (123.9, 192.3), (123.9, 186.8), (129.5, 186.8)]
ANNEX = [(195.1, 220.7), (212.8, 221.5), (212.4, 254.0), (201.2, 253.9), (201.2, 225.0), (195.1, 225.0)]
b.parts([
    # hand-built pieces: registers=[] (their facades are above); parts gives them joined roofs and
    # lets the taller parts close their walls above them
    Part('loggia W', rect(129.8, LOG_F, 151.5, UPW), LOG_TOP + 0.4, [], roof='flat'),
    Part('loggia E', rect(183.8, LOG_F, 205.5, UPW), LOG_TOP + 0.4, [], roof='flat'),
    Part('wing W', rect(129.8, UPW, 151.5, WING_N), EAVE_W, [], pitch=0.47, over=0.45),
    Part('wing E', rect(183.8, UPW, 205.5, WING_N), EAVE_W, [], pitch=0.47, over=0.45),
    Part('tower W', rect(TW[0], FRONT, TW[1], TY1), TOWER_TOP, [], roof=None),
    Part('tower E', rect(TE[0], FRONT, TE[1], TY1), TOWER_TOP, [], roof=None),
    Part('entrance', rect(EX0, FRONT, EX1, TY1), GABLE_EAVE, [], roof=None),
    # auditorium: between the towers' outer faces (symmetric about the axis), flat roof, lower side strips
    Part('auditorium', rect(TW[0], TY1, TE[1], 225.0), 22.4, flat_top(22.4), roof='flat'),
    Part('strip W', rect(140.2, WING_N, TW[0], 225.0), 17.6, flat_top(17.6), roof='flat'),
    Part('strip E', rect(TE[1], WING_N, 195.1, 225.0), 17.6, flat_top(17.6, windows=True), roof='flat', bay=5.5),
    Part('west block', WEST, 13.9, [], roof='flat'),
    Part('rear block', rect(140.2, 225.0, 201.2, 237.8), 14.0, [], pitch=0.47, over=0.45),
    Part('stage bay', rect(156.4, 237.8, 176.7, 245.7), 13.9, [], roof='flat'),
    Part('annex', ANNEX, 9.7, [], roof='gable', pitch=0.47, over=0.45),
])
# the rear block's east wall above the annex roof (rear has no register stack of its own)
facade(b, b.frame((201.2, 225.0), (201.2, 237.8)), [Wall(9.7, 13.5, 'brick'), Cornice(13.5, 14.0, proj=0.3, over=0.0)])
round_turret(*T_NE, 10.2, banded=1.0, wins=((4.0, 5.6),))                       # NE apse turret, blind-arcade top
round_turret(*T_N, 18.8, banded=4.5, wins=((6.5, 7.8), (10.5, 11.8), (14.5, 15.8)))  # N stair turret
geom.pyramid(b.B, ngon(T_N[0], T_N[1], 1.3, 12), 20.4, 22.6, 'stone')           # its domed lantern, as a stone cone
round_turret(*T_NW, 14.6, banded=4.5, wins=((6.0, 7.2), (9.5, 10.7)), arcade=False)          # NW stair turret
round_turret(*T_NE_STAIR, 14.6, banded=4.5, wins=((6.0, 7.2), (9.5, 10.7)), arcade=False)    # N-E stair turret

# ------------------------------------------------------------------------------------------------
# the model's own outline, and the walls that close it
# ------------------------------------------------------------------------------------------------
# OSM traces the round turrets as wide arcs; the model stands them as 12-gons in front of straight walls. The
# model's outline (game x, z) is the OSM ring with each turret span replaced by the wall behind it: (kept vertex
# before the span, kept vertex after it, the model's points in between).
OUTLINE_SPANS = [
    ((129.8, -165.8), (129.5, -186.8), [(129.8, -WING_N), (129.5, -WING_N)]),    # W end turret: wing end wall
    ((195.1, -182.6), (205.5, -165.9), [(205.5, -WING_N), (205.5, -UPW)]),       # E end turret: wing end wall
    ((176.7, -245.6), (182.4, -237.8), [(176.5, -239.8), (176.5, -237.8)]),     # N-E stair turret
    ((148.8, -238.0), (156.5, -238.1), [(155.9, -238.1)]),                       # N stair turret
    ((126.8, -228.2), (126.7, -237.3), []),                                       # NW stair turret
    ((201.2, -253.9), (212.4, -254.0), [(203.8, -253.9)]),                        # NE turret
]


def model_outline():
    ring = [tuple(p) for p in b.osm['footprint']]
    near = lambda p, q: abs(p[0] - q[0]) < 0.15 and abs(p[1] - q[1]) < 0.15
    for p0, p1, mid in OUTLINE_SPANS:
        i = next(k for k, p in enumerate(ring) if near(p, p0))
        j = next(k for k, p in enumerate(ring) if near(p, p1))
        assert i < j, (p0, p1)
        ring = ring[:i + 1] + list(mid) + ring[j:]
    pts = [(x, -z) for x, z in ring]                      # Blender XY, counter-clockwise (outside = +w)
    return pts if site_data.signed_area(pts) > 0 else pts[::-1]


OUTLINE = model_outline()


def rear_wall(top=14.0):
    return [Wall(0, 4.5, 'brick'), Course(4.5, 4.7), Wall(4.7, top - 0.5, 'brick'), Cornice(top - 0.5, top, proj=0.3, over=0.0)]


# walls the OSM wrap skipped (turret arcs, the front wing's edges) where nothing else stands
for p0, p1, regs in [
    ((126.7, 237.3), (126.8, 228.2), rear_wall()),                       # behind the NW stair turret
    ((155.9, 238.1), (148.8, 238.0), rear_wall()),                       # behind the N stair turret
    ((182.4, 237.8), (176.5, 237.8), rear_wall()),                       # behind the N-E stair turret
    ((176.5, 237.8), (176.5, 239.8), rear_wall()),
    ((212.4, 254.0), (203.8, 253.9), [Wall(0, 5.0, 'banded'), Course(5.0, 5.2), Wall(5.2, 9.2, 'brick'),
                                      Cornice(9.2, 9.7, proj=0.3, over=0.0)]),       # annex end behind the NE turret
    ((129.5, 186.8), (129.5, WING_N), rear_wall(13.9)),                  # west block, beside the W end turret
    ((129.5, WING_N), (129.8, WING_N), [Wall(0, 13.9, 'brick')]),
    ((205.5, WING_N), (195.1, WING_N), [Wall(0, LOG_TOP, 'banded'), Course(LOG_TOP, LOG_TOP + 0.2),
                                        Wall(LOG_TOP + 0.2, 15.9, 'brick', per_bay=[Win(1.3, 10.0, 13.6, hood=True, sill=True)]),
                                        Cornice(15.9, EAVE_W, proj=0.3, over=0.0)]),  # east wing, north side
    ((140.2, WING_N), (129.8, WING_N), [Wall(13.9, 15.9, 'brick'), Cornice(15.9, EAVE_W, proj=0.3, over=0.0)]),  # W wing above the west block
]:
    facade(b, b.frame(p0, p1), regs, bays=2 if p0[0] == 205.5 else None, margin=2.5, name='closing wall')

# ------------------------------------------------------------------------------------------------
# lower storey and plinth: the walls run down to the ground on every side
# ------------------------------------------------------------------------------------------------
# The model's y = 0 is the quad floor (the building's base in ucla.terrain.json). West and north-west the ground
# falls to the service yard, 7-9 m lower (lidar; the NW and W panos stand at -8 and -6). Every wall of the model's
# outline therefore continues below 0 to under the game's terrain: a stone base course that follows the ground,
# banded brick above it up to a stone water table at the quad floor and, where the service storey is tall, its
# port-holes and louvres, with the yard's loading door and a personnel door. The manifest records how far down the
# model reaches along its outline (`footing`: the game draws no grey foundation wall under it, and the world sweep
# checks the ground against it) and refills the pad under the yard sector (`groundFill`), so the yard meets the wall
# at its own height instead of ramping up the last terrain cell to the quad floor.
import json  # noqa: E402

import sitekit  # noqa: E402

with open(os.path.join(site_data.REPO, 'client', 'public', 'world', 'ucla.terrain.json')) as _f:
    BASE = json.load(_f)['bases'][b.osm['id']]    # the model's y = 0 (the game's base for this building)


def ground(x, y):
    """the game's terrain at Blender (x, y), metres above the model's y = 0"""
    return sitekit.terrain_h(x, y) - BASE


def inside(x, y, ring=None):
    ring = ring or OUTLINE
    c = False
    for k in range(len(ring)):
        (x0, y0), (x1, y1) = ring[k - 1], ring[k]
        if (y0 > y) != (y1 > y) and x < (x1 - x0) * (y - y0) / (y1 - y0) + x0:
            c = not c
    return c


def ground_round(x, y, radii):
    """lowest ground outside the outline within `radii` of (x, y). The terrain grid mixes the building's flat pad into
    the cells along its walls, and on the yard side the game refills those (groundFill) from the ground further out:
    so the ground a wall meets is read round it, not only straight out from it."""
    pts = [(x + r * math.cos(a), y + r * math.sin(a)) for r in radii for a in [k * math.pi / 8 for k in range(16)]]
    return min(ground(px, py) for px, py in pts if not inside(px, py))


SEE = (1.5, 3.0, 4.5)            # the ground beside a wall: the lowest outside the outline this far round a point
REACH = (1.5, 3.0, 4.5, 6.0, 8.0)  # the plinth goes below the lowest ground outside the outline this far round
BURY = 0.8         # ... by this much
BASE_COURSE = 0.7  # stone base course: this high above the ground
FOOTING = []       # game [x, z, lowest model y] along the outline, for the manifest
# the service yard's doors: (wall from, to in Blender XY, u along it, kind)
YARD_DOORS = [((148.8, 238.0), (126.7, 237.3), 15.5, 'loading'),     # north face, west half: the stage dock
              ((121.1, 215.6), (121.1, 192.2), 4.5, 'service')]      # west face over the yard


def _door_at(p, q):
    near = lambda a, c: abs(a[0] - c[0]) < 0.15 and abs(a[1] - c[1]) < 0.15
    return next(((u, kind) for a, c, u, kind in YARD_DOORS if near(p, a) and near(q, c)), None)


def plinth_wall(p, q):
    fr = b.frame(p, q)
    L = fr.L
    if L < 0.3:
        return
    door = _door_at(p, q)
    n = max(2, int(math.ceil(L / 1.5)))
    us = sorted(set([L * k / n for k in range(n + 1)] + ([door[0] + d for d in (-1.9, -1.8, 1.8, 1.9)] if door else [])))
    low = min(ground_round(*fr.P(u, 0, 0.05)[:2], REACH) for u in us)
    zb = min(low - BURY, -0.6)
    seen = [ground_round(*fr.P(u, 0, 0.05)[:2], SEE) for u in us]
    top = [min((g - 0.05) if door and abs(u - door[0]) <= 1.8 else (g + BASE_COURSE), -0.02) for u, g in zip(us, seen)]
    for u in us:
        x, y, _ = fr.P(u, 0, 0)
        FOOTING.append([round(x, 1), round(-y, 1), round(zb, 2)])
    lo = min(top)
    regs = [Wall(zb, lo, 'stone', outline=[(0, zb), (L, zb)] + list(zip(us, top))[::-1])]
    if lo < -0.1:
        ops = []
        if door:
            u, kind = door
            g = ground_round(*fr.P(u, 0, 0.05)[:2], SEE)
            if kind == 'loading':   # roll-up door
                ops.append(Win(3.4, g + 0.02, g + 4.0, kind='rect', u=u, fill='dark', d=0.35, mullions=False))
            else:
                ops.append(Door(u, w=1.8, v1=g + 2.9, kind='rect', door_h=2.4, v0=g + 0.02, hood=False))
        if L >= 4.0:   # the service storey: port-holes, and louvres where it is a full storey high
            for c in bay_centers(1.2, L - 1.2, max(1, int(round((L - 2.4) / 4.8)))):
                if door and abs(c - door[0]) < 3.2:
                    continue
                s = max(t for u, t in zip(us, top) if abs(u - c) < 1.6)
                if s < -2.7:
                    ops.append(Oculus(c, -1.45, 0.42, ring=0.18))
                if s < -5.4:
                    ops.append(Win(1.3, -4.6, -3.0, kind='rect', u=c, fill='dark', d=0.2, sill=True, mullions=False))
        regs.append(Wall(lo, 0.0, 'banded', outline=list(zip(us, top)) + [(L, 0.0), (0.0, 0.0)], extra=ops))
        if lo < -0.6:
            regs.append(Course(-0.22, 0.0, proj=0.1))   # water table at the quad floor
    facade(b, fr, regs, centers=[], name='plinth')


def in_turret(p, pad=0.3):
    return any(math.hypot(p[0] - t[0], p[1] - t[1]) < t[2] / math.cos(math.pi / 12) + pad for t in TURRETS)


for k in range(len(OUTLINE)):
    plinth_wall(OUTLINE[k], OUTLINE[(k + 1) % len(OUTLINE)])
for cx, cy, r in TURRETS:   # the round turrets: their banded stack continues below the lowest ground around them
    R = r / math.cos(math.pi / 12)
    low = min(ground_round(cx + R * math.cos(a), cy + R * math.sin(a), REACH) for a in [k * math.pi / 6 for k in range(12)])
    zb = min(low - BURY, -0.6)
    b.polygon_stage(cx, cy, r, zb, 0.0, mat='banded', sides=12, corbels=False, cornice=None)
    FOOTING.extend([round(x, 1), round(-y, 1), round(zb, 2)] for x, y in ngon(cx, cy, r, 12))

# the pad under the yard sector: the OSM ring from the west steps round to the stage bay, closed through the building
YARD = [p for p in b.osm['footprint'] if p[0] <= 156.6 and p[1] <= -186.7] + [[156.5, -186.8]]
sitekit.manifest_extras(b, footing=FOOTING, groundFill=[[round(x, 2), round(z, 2)] for x, z in YARD])

if not sitekit.exporting():
    # review renders only: the game's terrain round the building instead of the review plane at the quad floor (which
    # would hide the yard); the empty named 'review_ground' tells render.ensure_ground that a ground exists
    import bpy  # noqa: E402
    sitekit.define_site_materials()
    sitekit.terrain_drape(b.G, 60, 280, 110, 320, 'lawn', dz=-BASE - 0.02, skip=inside)
    bpy.context.scene.collection.objects.link(bpy.data.objects.new('review_ground', None))

# ------------------------------------------------------------------------------------------------
# forecourt: entrance steps, hedges, paving to the quad
# ------------------------------------------------------------------------------------------------
b.stair(x=(158.2, 177.1), foot=159.9, top=164.1, height=1.2, landing=168.6, steps=7, rails=())
b.paving([(126.0, 150.0), (209.0, 150.0), (209.0, 164.1), (126.0, 164.1)])
for x0, x1 in ((129.8, 157.8), (177.5, 205.5)):
    b.hedge(x0, x1, 161.4, 164.6, h=1.0)
for x in (150.0, 185.3):
    b.lamp(x, 157.0, (0, 1))
