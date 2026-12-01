"""Eli and Edythe Broad Art Center, UCLA (Richard Meier & Partners, 2006; a seismic rebuild and
re-skin of the 1960s Dickson Art Center tower and its low wings). OSM relation/12967372.

What makes it recognisable, from the Commons photos (data/arch/broad_art_center/refs/notes.json):
- a long east-west slab (about 8 storeys over the plaza) whose SOUTH face is a stack of open
  galleries: slab-edge balconies with thin metal railings and, hung in front of each storey, a band
  of horizontal wooden sunscreen slats; glazing with white frames behind;
- white enamel-panel solids framing it: a full-height white blade at the west end, a thin white
  roof brim above the top, a stack of projecting white panel boxes (one per floor, rounded,
  staggered) at the east end of the galleries, then a tall light-concrete core with a glazed
  white-framed slot;
- the low two-storey wing west of the plaza clad in red-brown panels, with an upper-level gallery
  walk under a row of white-framed glazed sawtooth canopies on slender white columns and an open
  stair down to the plaza;
- the plaza south-east of the tower (Serra's T.E.U.C.L.A. is modelled by sculpture_garden.py).

Heights: LIDAR (data/procgen/massing/broad_art_center.json): tower roof ~34.6, brim ~37.7, east
mech/core tops 38.9-40.9, west stair tower 39.6; low wings 9.55, north-west part 7.5, north-east
part 4.5-7. Storey heights are estimated (podium 9.6 = two floors, then six ~4.15 m storeys).
Estimated / not seen in any photo: the north face of the tower, the south and west faces of the low
south wing, both north wings (white panels with ribbon windows assumed), the exact count of
sunscreen slats, box stagger.
"""

import math

from ucla_arch import *
from ucla_arch import geom, materials
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism, box, beam, ngon
import modernkit as mk

b = Building('broad_art_center', osm='relation/12967372')
mk.setup()
B, G = b.B, b.G

materials.define('panel_rust', texture=mk._panel_tex((0.40, 0.21, 0.15), 0.04, 1.2, 2.4, joint=0.008, joint_dark=0.55, seed=31),
                 tile=(1.2, 2.4), rough=0.6, nstrength=0.6)
materials.define('wood_louver', color=(0.40, 0.22, 0.12), rough=0.7)
materials.define('rail', color=(0.62, 0.63, 0.64), metal=0.6, rough=0.4)

Z0 = mk.ground_drop(b)
POD = 9.6                                        # podium / low-wing roof
STORY = 4.15
SLABS = [POD + STORY * k for k in range(1, 6)]   # balcony slabs 13.75 .. 30.35
ROOF = POD + STORY * 6                           # 34.5
WALL_Y = 546.0                                   # tower south (glazed) wall
BAL_W = 3.0                                      # balcony depth
XW, XE = 257.7, 310.5                            # tower main box
XG0, XG1 = 259.2, 303.5                          # gallery run (after the west blade, before the boxes)

white = 'panel_white'


# --------------------------------------------------------------------------------------- helpers
def railing(acc, fr, u0, u1, z, w, h=1.07, post=2.0):
    """Thin metal railing: top rail, two mid rails, posts every `post` m."""
    for zz, t in ((z + h - 0.05, 0.05), (z + 0.7, 0.025), (z + 0.35, 0.025)):
        fbox(acc, fr, u0, u1, zz, zz + t, w + 0.03, w - 0.03, 'rail')
    n = max(1, int(round((u1 - u0) / post)))
    for k in range(n + 1):
        u = u0 + (u1 - u0) * k / n
        fbox(acc, fr, u - 0.03, u + 0.03, z, z + h, w + 0.03, w - 0.03, 'rail')


def louvre_band(acc, fr, u0, u1, ztop, h=2.3, pitch=0.26, w=BAL_W + 0.12):
    """Horizontal wooden sunscreen slats hung in front of a storey, below the slab at ztop."""
    z = ztop - 0.4
    while z > ztop - 0.4 - h:
        fbox(acc, fr, u0, u1, z - 0.06, z, w + 0.2, w, 'wood_louver')
        z -= pitch
    # hangers
    n = max(1, int(round((u1 - u0) / 6.0)))
    for k in range(n + 1):
        u = u0 + (u1 - u0) * k / n
        fbox(acc, fr, u - 0.03, u + 0.03, ztop - 0.4 - h, ztop, w + 0.24, w + 0.18, 'alum')


# ============================================================================ low south wing (Dickson)
SW = [(235.9, 490.5), (282.6, 490.5), (282.6, 493.2), (287.8, 493.2), (287.4, 540.0), (282.5, 540.5),
      (282.5, WALL_Y), (257.7, WALL_Y), (257.7, 542.5), (247.6, 542.4), (247.9, 518.8), (235.6, 518.7)]
F2 = 4.8                                         # upper floor / gallery level

wing_skin = mk.stack([(8.8, mk.ribbon('panel_rust', [(1.0, 3.6), (F2 + 0.9, F2 + 3.4)], glass='glass_dark', mull=1.8,
                                      mull_mat='alum_white', margin=1.5)),
                      (99, white)])


def plaza_wing(acc, fr, u0, u1, v0, v1):
    """East (plaza) face: brown panels, glazed doors below, gallery doors above, white fascia."""
    doors = []
    for k in range(6):
        c = u0 + 4.0 + k * 7.6
        if c + 1.6 < u1 - 0.5:
            doors.append((c - 1.6, c + 1.6, 0.0, 3.2))
            doors.append((c - 1.0, c + 1.0, F2, F2 + 2.7))
    mk._holes_wall(acc, fr, u0, u1, v0, 8.8, 'panel_rust', [(a, c, max(lo, v0 + 0.06), hi) for a, c, lo, hi in doors],
                   0.15, 'glass_dark', mull=1.0, mull_mat='alum_white')
    shape(acc, fr, rect_pts(u0, u1, 8.8, v1), w0=0.0, mat=white)


fr_sw = mk.volume(b, SW, Z0, POD, skin=wing_skin, overrides={3: plaza_wing, 6: white}, parapet=0.5, parapet_mat=white,
                  coping='alum_white')
FE = Frame((287.8, 493.2), (287.4, 540.0))       # plaza face, +w east
L_E = FE.L

# upper gallery walk + ground-floor colonnade
fbox(B, FE, 0.0, L_E, F2 - 0.35, F2, 2.7, 0.0, 'concrete')
fbox(B, FE, 0.0, L_E, F2 - 0.35, F2 - 0.05, 2.72, 2.68, white)
railing(B, FE, 0.3, L_E - 0.3, F2, 2.6)
# sawtooth glazed canopies on white columns
MOD = L_E / 6
CW = 7.2
for k in range(6):
    ua, ub = k * MOD, (k + 1) * MOD
    za, zb = 10.0, 11.7
    p = [FE.P(ua, za, 0.0), FE.P(ub, zb, 0.0), FE.P(ub, zb, CW), FE.P(ua, za, CW)]
    B.oface([tuple(q) for q in p], 'glass_curtain', (0, 0, 1))
    B.oface([tuple(q) for q in reversed(p)], 'glass_curtain', (0, 0, -1), 0.9)
    # rib at the high end (white fin closing the step), purlins, outer fascia
    fr_rib = Frame(FE.P(ub, 0, 0).to_2d(), FE.P(ub, 0, CW).to_2d())
    fbox(B, fr_rib, 0.0, CW, za - 0.45, zb + 0.15, 0.12, -0.12, white)
    for wv in (CW / 3, 2 * CW / 3):
        beam(B, tuple(FE.P(ua, za + 0.02, wv)), tuple(FE.P(ub, zb + 0.02, wv)), 0.08, 0.1, white)
    beam(B, tuple(FE.P(ua, za - 0.2, CW)), tuple(FE.P(ub, zb - 0.2, CW)), 0.25, 0.4, white)
    # column at each module end (outer edge), white steel
    for uu in ((ua,) if k == 0 else ()) + (ub,):
        c = FE.P(min(max(uu, 0.3), L_E - 0.3), 0, CW - 0.6)
        prism(B, ngon(c.x, c.y, 0.16, 10), Z0, za + (zb - za) * ((uu - ua) / MOD) - 0.2, 'steel_white', top=False)
        b.solid(c.x - 0.2, c.x + 0.2, c.y - 0.2, c.y + 0.2, 10.0)
    # gallery support column under the walk
    c = FE.P((ua + ub) / 2, 0, 2.3)
    prism(B, ngon(c.x, c.y, 0.14, 8), Z0, F2 - 0.35, 'steel_white', top=False)

# open stair from the plaza up to the gallery at the south end
def open_stair(x0, x1, y_foot, y_top, z_top, z_foot=0.0, riser=0.16):
    """Open steel stair along y: thin concrete treads on two white stringers, metal rails."""
    n = max(1, int(round((z_top - z_foot) / riser)))
    run = (y_top - y_foot) / n
    for k in range(n):
        ya, yb = y_foot + run * k, y_foot + run * (k + 1)
        z = z_foot + (z_top - z_foot) * (k + 1) / n
        box(G, x0 + 0.1, x1 - 0.1, min(ya, yb), max(ya, yb), z - 0.06, z, 'concrete', bottom=True)
    for x in (x0 + 0.06, x1 - 0.06):
        beam(G, (x, y_foot, z_foot - 0.1), (x, y_top, z_top - 0.05), 0.12, 0.35, 'steel_white')
        beam(G, (x, y_foot, z_foot + 1.0), (x, y_top, z_top + 1.0), 0.05, 0.05, 'rail')
        for t in (0.25, 0.5, 0.75):
            yy = y_foot + (y_top - y_foot) * t; zz = z_foot + (z_top - z_foot) * t
            beam(G, (x, yy, zz - 0.1), (x, yy, zz + 1.0), 0.04, 0.04, 'rail')
    b.ramp(x0, x1, min(y_foot, y_top), max(y_foot, y_top), 'y', y_foot, z_foot, y_top, z_top)


open_stair(291.0, 292.7, 509.5, 497.6, F2)
b.solid(290.9, 292.8, 493.6, 497.6, F2)
fbox(B, Frame((287.8, 493.2), (287.75, 497.6)), 0.0, 4.4, F2 - 0.35, F2, 5.0, 2.7, 'concrete')

# ============================================================================ tower
TOWER = mk.rect(XW, XE, WALL_Y, 563.5)


def tower_south(acc, fr, u0, u1, v0, v1):
    if v1 <= POD + 0.01:
        mk.plain(white)(acc, fr, u0, u1, v0, v1)
        return
    mk.plain(white)(acc, fr, u0, u1, v0, POD)
    # glazed wall behind the galleries: white mullions every 1.5, transoms at the floors
    mk.curtain('glass_blue', 'alum_white', mull=1.5, floor=STORY, z_floor0=POD, spandrel='panel_white',
               spandrel_h=0.9)(acc, fr, u0, u1, POD, ROOF)


def tower_north(acc, fr, u0, u1, v0, v1):
    fl = [(POD + STORY * k + 1.0, POD + STORY * k + 3.3) for k in range(6)]
    mk.stack([(POD, mk.punched(white, [(1.0, 3.6), (F2 + 1.0, F2 + 3.6)], bay=3.0, win_w=1.8)),
              (99, mk.ribbon(white, fl, glass='glass_blue', mull=1.5, mull_mat='alum_white', margin=1.0))])(acc, fr, u0, u1, v0, v1)


mk.volume(b, TOWER, Z0, ROOF, skin=white, overrides={0: tower_south, 2: tower_north}, parapet=1.0, parapet_mat=white,
          coping='alum_white')
FS = Frame((XW, WALL_Y), (XE, WALL_Y))            # tower south, +w south

# balcony slabs, railings, sunscreens
for z in SLABS:
    fbox(B, FS, XG0 - XW, XG1 - XW, z - 0.32, z, BAL_W, 0.0, 'concrete')
    fbox(B, FS, XG0 - XW, XG1 - XW, z - 0.32, z, BAL_W + 0.02, BAL_W - 0.02, white)
    railing(B, FS, XG0 - XW + 0.2, XG1 - XW - 0.2, z, BAL_W - 0.08)
# roof-edge slab (the top storey's sunshade) and the podium terrace railing
fbox(B, FS, XG0 - XW, XG1 - XW, ROOF - 0.5, ROOF + 0.05, BAL_W, 0.0, white)
LOUV_END = XG1 - XW - 6.5
for z in SLABS + [ROOF - 0.5]:
    louvre_band(B, FS, XG0 - XW + 0.3, LOUV_END, z)
# thin posts carrying the balcony edges
for x in (262.5, 270.0, 277.5, 285.0, 292.5, 300.0):
    fbox(B, FS, x - XW - 0.06, x - XW + 0.06, POD, ROOF - 0.5, BAL_W - 0.15, BAL_W - 0.27, 'alum')
# west end blade: full-height white wall framing the galleries
fbox(B, FS, 0.0, XG0 - XW, POD, ROOF + 1.0, BAL_W + 0.4, 0.0, white)

# the white roof brim floating over the top
BR = Frame((XW + 1.0, 550.6), (XG1 + 1.0, 550.6))
fbox(B, BR, 0.0, BR.L, 37.3, 37.65, 550.6 - 542.6, 0.0, white)
for x in (262.0, 272.0, 282.0, 292.0, 302.0):
    for y in (544.0, 549.5):
        box(B, x - 0.1, x + 0.1, y - 0.1, y + 0.1, ROOF, 37.3, 'steel_white')

# ---------------------------------------------------------------- plaza base under the east part
BASE = [(282.5, 542.2), (298.8, 542.3), (304.1, 541.6), (305.7, 543.0), (305.4, 545.6), (XE, 545.6), (XE, WALL_Y),
        (282.5, WALL_Y)]
base_front = mk.stack([(4.6, mk.storefront('glass_curtain', 'alum_white', mull=1.6, head=4.0, wall=white)),
                       (99, mk.punched(white, [(5.3, 8.9)], bay=3.3, win_w=2.7, margin=0.9, glass='glass_blue', mull=0.9,
                                       recess=0.3))])
mk.volume(b, BASE, Z0, POD, skin=white, overrides={0: base_front, 1: base_front}, parapet=0.0)
railing(B, Frame((282.5, 542.2), (298.8, 542.3)), 0.2, 16.1, POD, 0.1)
railing(B, Frame((298.8, 542.3), (304.1, 541.6)), 0.1, 5.2, POD, 0.1)
# white entry terrace and its stair beside the canopy wing
box(B, 292.0, 300.0, 537.0, 542.25, Z0, 3.2, white)
box(B, 292.0, 300.0, 537.0, 542.25, 3.2, 3.3, 'alum_white')
b.solid(292.0, 300.0, 537.0, 542.25, 3.3)
b.stair(x=(288.4, 291.8), foot=531.6, top=540.5, height=3.0, landing=542.1, axis='y', cheeks=False,
        rails=(288.5, 291.7), riser_mat='concrete', landing_mat='concrete')

# ---------------------------------------------------------------- east end: staggered white boxes + concrete core
FB = Frame((305.4, 545.6), (XE, 545.6))
shape(B, FB, rect_pts(0.0, FB.L, POD, ROOF + 1.0), w0=0.0, mat='glass_dark')
FB2 = Frame((303.5, WALL_Y), (305.4, WALL_Y))
for k in range(6):
    z = POD + STORY * k
    off = 0.0 if k % 2 == 0 else 1.2
    fbox(B, Frame((302.6 + off, WALL_Y), (310.2, WALL_Y)), 0.0, 7.6 - off, z + 0.55, z + STORY - 0.25, 2.9, -0.3, white)
    fbox(B, Frame((302.6 + off, WALL_Y), (310.2, WALL_Y)), 0.1, 7.5 - off, z + 0.25, z + 0.55, 2.6, -0.3, 'alum_dark')
# vertical white mast beside the boxes
fbox(B, Frame((302.3, WALL_Y), (302.6, WALL_Y)), 0.0, 0.3, 3.0, ROOF + 2.0, 3.2, 0.0, white)

CORE = mk.rect(XE, 317.2, 545.6, 562.0)
CONC = 'concrete_board'
core_s = mk.split([(2.6, mk.stack([(3.0, CONC), (37.0, mk.curtain('glass_curtain', 'alum_white', mull=0.9, floor=STORY,
                                                                     z_floor0=POD)), (99, CONC)])),
                   (99, CONC)])
mk.volume(b, CORE, Z0, 39.0, skin=CONC, overrides={0: core_s}, parapet=0.0)
mk.penthouse(b, mk.rect(311.5, 316.0, 547.0, 552.0), 39.0, 1.8, mat='mech')
# glazed slot frame
FCS = Frame((XE, 545.6), (317.2, 545.6))
for u in (0.0, 2.6):
    fbox(B, FCS, u - 0.12 if u else u, u + 0.12 if u == 0 else u, 3.0, 37.0, 0.35, 0.0, white)

# ---------------------------------------------------------------- west stair tower
STAIR = [(253.6, 546.5), (XW, 546.5), (XW, 564.4), (253.6, 564.4)]
mk.volume(b, STAIR, Z0, 39.7, skin=mk.split([(-2.2, white), (-1.2, mk.stack([(2.0, white), (37.0, 'glass_blue'), (99, white)])),
                                              (99, white)]), parapet=0.0)

# ============================================================================ north wings
NW_A = [(265.7, 563.5), (280.4, 563.5), (280.2, 593.1), (274.1, 593.2), (274.1, 587.0), (265.6, 587.05)]
NW_B = [(253.1, 568.7), (265.6, 568.8), (265.6, 587.05), (259.5, 587.1)]
NE_C = [(297.9, 563.5), (314.5, 563.5), (314.5, 581.0), (298.0, 580.9)]
NE_D = [(314.5, 562.0), (319.9, 562.0), (319.8, 587.5), (317.3, 587.8), (317.5, 593.2), (296.2, 593.3), (296.1, 580.9),
        (314.5, 581.0)]
north_skin = mk.stack([(8.8, mk.ribbon(white, [(1.0, 3.5), (F2 + 0.9, F2 + 3.3)], glass='glass_blue', mull=1.5,
                                       mull_mat='alum_white', margin=1.2)), (99, white)])
low_skin = mk.ribbon(white, [(1.0, 3.5)], glass='glass_blue', mull=1.5, mull_mat='alum_white', margin=1.2)
mk.volume(b, NW_A, Z0, POD, skin=north_skin, parapet=0.5, parapet_mat=white, coping='alum_white')
mk.volume(b, NW_B, Z0, 7.6, skin=mk.stack([(6.8, mk.ribbon(white, [(1.0, 3.5), (4.4, 6.2)], glass='glass_blue', mull=1.5,
                                                            mull_mat='alum_white', margin=1.2)), (99, white)]),
          parapet=0.5, parapet_mat=white, coping='alum_white')
mk.volume(b, NE_C, Z0, POD, skin=north_skin, parapet=0.5, parapet_mat=white, coping='alum_white')
east_entry = mk.split([(10.0, low_skin), (21.0, mk.storefront('glass_curtain', 'alum_white', mull=1.8, head=4.2, wall=white)),
                       (99, low_skin)])
mk.volume(b, NE_D, Z0, 6.0, skin=low_skin, overrides={1: mk.stack([(5.2, east_entry), (99, white)])}, parapet=0.5,
          parapet_mat=white, coping='alum_white')
mk.canopy(B, Frame((319.9, 562.0), (319.8, 587.5)), 11.0, 20.0, 4.4, 3.0, mat='alum_white', posts=None)

# rooftop plant on the low south wing (LIDAR 10.7-11.5)
mk.penthouse(b, mk.rect(244.8, 248.3, 501.8, 507.8), POD, 1.8)
mk.penthouse(b, mk.rect(267.4, 272.4, 532.8, 539.2), POD, 1.3)

# ============================================================================ plaza
b.paving([(288.0, 496.0), (318.0, 496.0), (318.0, 528.0), (304.0, 528.0), (304.0, 541.6), (298.8, 542.1), (288.0, 542.1)],
         z=0.03)
# lawn in front of the core with a low concrete seat wall (the name wall stands here; no lettering)
b.paving(mk.rect(304.0, 318.0, 528.0, 545.4), z=0.05, mat='lawn')
box(G, 305.0, 316.5, 528.0, 528.6, 0.0, 0.55, 'concrete')
b.solid(305.0, 316.5, 528.0, 528.6, 0.55)

print(b.summary())
