"""Boelter Hall (Engineering II and III), the main building of the UCLA Samueli School of Engineering,
named after its first dean, Llewellyn M. K. Boelter; room 3420 is where the first ARPANET message
was sent in 1969 (Wikipedia). OSM relation/6287582. 1960s.

Known from three Commons photos (UCLA Henry Samueli School of Engineering and Applied Science.jpg
and the Solar-eclipse photo, both the east front on the Court of Sciences; Boelter Hall, UCLA.jpg,
an entrance with steps): a long ring of wings round a central courtyard; the Court of Sciences
front shows ~5 storeys: thin white concrete columns at wide bays (~8 m), and per storey a red
brick spandrel band, a strip of dark windows and a light horizontal metal sunshade (louvred) above
the windows; a recessed glazed ground storey behind the columns; a white louvred screen rail round
the roof deck (people stand at it in the eclipse photo); both ends of that front are tall bays
faced in a square concrete screen-block grille. Entrance (photo 3): granite steps up to a recessed
glazed lobby under a brick-banded front with louvred sunshades, red-brick planter walls on a
fieldstone base.
Second-hand (the other contributor's Street View notes, data/procgen/overrides/boelter_hall.json):
the west front is a pale exposed concrete frame (columns + deep floor slabs) with recessed open
balcony walkways, mesh rails, dark glazing and red-brick infill; the ground floor recessed behind
the columns.
Heights from lidar (data/procgen/massing/boelter_hall.json): east wing roof 34.7 m (a 30.6 m strip
on its courtyard side); north, south and west wings ~26.3 m with 29.6-30.6 m plant; two towers on
the west wing to 34.6 m (the south one to ~40 m); a low 10.5 m block in the courtyard; courtyard
otherwise open with big trees. The ground rises ~12 m from the west street to the Court of
Sciences on the east (game terrain: -2.8 m west, +12 m east): the east wing's court-level storey is
put at +12 m with three storeys below it.
Estimated: storey heights, the bay rhythm on unseen faces (same vocabulary assumed), the courtyard
faces, the towers' form (taken as screen-block stair towers like the east ends), entrance positions
from the OSM entrances.
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism
import modernkit as mk
import mk_engineering as eng

b = Building('boelter_hall', osm='relation/6287582')
mk.setup()
eng.setup()
B, G = b.B, b.G
Z0 = mk.ground_drop(b)
BR = 'eng_brick_boelter'
WH = 'eng_white'
LV = 'eng_louver'

FL_WING = [0.0, 4.25, 8.5, 12.75, 17.0, 21.25]        # roof 25.5, parapet to 26.3
ROOF_W = 25.5
CL = 12.0                                              # Court of Sciences level on the east
FL_E = [0.0, 4.0, 8.0, CL, 16.5, 21.0, 25.5, 29.8]    # roof 34.2 (+ screen rail)
ROOF_E = 34.2
ROOF_EL = 30.6
BAY = 8.3


def noop(acc, fr, u0, u1, v0, v1):
    pass


def columns(acc, fr, u0, u1, v0, v1, bay=BAY, w=0.45, proj=0.35, mat=WH):
    n = max(1, int(round((u1 - u0) / bay)))
    for k in range(n + 1):
        uu = u0 + (u1 - u0) * k / n
        fbox(acc, fr, max(u0, uu - w / 2), min(u1, uu + w / 2), v0, v1, proj, -0.05, mat)


def sun(floors, top=None):
    """Boelter's sunshade front: per storey a dark window strip with a light louvred sunshade above it
    and a red-brick spandrel band; thin white columns every ~8 m."""
    def skin(acc, fr, u0, u1, v0, v1):
        rows = [(z + 0.7, z + 2.3) for z in floors if z + 0.7 >= v0 + 0.1 and z + 2.3 <= v1 - 0.1]
        mk.ribbon(BR, rows, glass='glass_dark', recess=0.15, mull=None, margin=0.3)(acc, fr, u0, u1, v0, v1)
        for (lo, hi) in rows:
            fbox(acc, fr, u0, u1, hi + 0.02, hi + 0.72, 0.9, -0.05, LV)
            fbox(acc, fr, u0, u1, lo - 0.12, lo, 0.12, -0.05, WH)
        columns(acc, fr, u0, u1, v0, v1)
    return skin


def lobby(recess=1.6):
    """Recessed glazed storey behind the column line (court level on the east, entrances)."""
    def skin(acc, fr, u0, u1, v0, v1):
        mk.storefront('glass_curtain', 'alum_dark', mull=2.0, head=v1 - v0 - 0.6, wall=BR, recess=recess)(
            acc, fr, u0, u1, v0, v1)
        fbox(acc, fr, u0, u1, v0, v0 + 0.25, 0.0, -recess, 'concrete')
        columns(acc, fr, u0, u1, v0, v1, w=0.5, proj=0.3)
    return skin


def balcony(floors):
    """West front (second-hand): pale concrete frame with deep slabs and columns, recessed open
    walkways with mesh rails, brick infill and dark glass behind."""
    D = 1.7

    def skin(acc, fr, u0, u1, v0, v1):
        rows = [(z + 0.9, z + 3.3) for z in floors if z + 0.9 >= v0 + 0.1 and z + 3.3 <= v1 - 0.1]
        # recessed wall: brick infill with dark glazing
        holes = []
        n = max(1, int(round((u1 - u0) / BAY)))
        for k in range(n):
            a = u0 + (u1 - u0) * k / n
            c = u0 + (u1 - u0) * (k + 1) / n
            for (lo, hi) in rows:
                holes.append((a + 1.2, c - 1.2, lo, hi))
        mk._holes_wall(acc, fr, u0, u1, v0, v1, BR, holes, 0.1, 'glass_dark')
        for (lo, hi) in rows:
            # walkway slab (concrete edge) and mesh rail at its outer edge
            fbox(acc, fr, u0, u1, lo - 1.15, lo - 0.75, D, 0.0, WH)
            fbox(acc, fr, u0, u1, lo - 0.75, lo + 0.25, D, D - 0.06, 'mech')
        fbox(acc, fr, u0, u1, v1 - 0.9, v1, D, 0.0, WH)
        columns(acc, fr, u0, u1, v0, v1, w=0.6, proj=D, mat=WH)
    return skin


def grille(floors, v_lo=None):
    """Concrete screen-block bay (the ends of the Court of Sciences front, the stair towers)."""
    def skin(acc, fr, u0, u1, v0, v1):
        lo = v0 if v_lo is None else max(v0, v_lo)
        if lo > v0:
            shape(acc, fr, rect_pts(u0, u1, v0, lo), w0=0.0, mat='concrete')
        shape(acc, fr, rect_pts(u0, u1, lo, v1), w0=-0.3, mat='glass_dark', ao=0.8)
        shape(acc, fr, rect_pts(u0, u1, lo, v1), w0=0.0, mat='eng_grille')
        for z in [f for f in floors if lo < f < v1]:
            fbox(acc, fr, u0, u1, z - 0.15, z + 0.15, 0.12, -0.3, WH)
        for uu in (u0, u1):
            fbox(acc, fr, max(u0, uu - 0.3), min(u1, uu + 0.3), v0, v1, 0.15, -0.3, WH)
    return skin


def on_x(fr, x, tol=0.12):
    a, c = fr.P(0, 0, 0), fr.P(fr.L, 0, 0)
    return abs(a.x - x) < tol and abs(c.x - x) < tol


def on_y(fr, y, tol=0.25):
    a, c = fr.P(0, 0, 0), fr.P(fr.L, 0, 0)
    return abs(a.y - y) < tol and abs(c.y - y) < tol


def along(fr, lo, hi, skin):
    """Apply skin only to the part of a frame whose y (or x) lies within [lo, hi] (axis = the frame's
    main direction); noop elsewhere."""
    a = fr.P(0, 0, 0)
    d = fr.d
    if abs(d.y) > abs(d.x):
        t0, t1 = (lo - a.y) / d.y, (hi - a.y) / d.y
    else:
        t0, t1 = (lo - a.x) / d.x, (hi - a.x) / d.x
    t0, t1 = sorted((t0, t1))
    t0, t1 = max(0.0, t0), min(fr.L, t1)
    return mk.split([(t0, noop), (t1, skin), (fr.L + 1, noop)])


# ============================================================================================ wings
YN_IN, YS_IN = -209.0, -261.0          # courtyard north / south walls
XW_IN, XE_IN = 77.0, 113.0             # courtyard west / east walls
XE_HI = 116.3

WEST = [(52.6, -190.6), (52.7, -280.0), (62.8, -280.4), (62.8, -281.1), (66.0, -281.4), (66.1, -280.4), (72.1, -280.4),
        (72.1, -278.8), (XW_IN, -278.79), (XW_IN, -190.5)]
SOUTH = [(XW_IN, -278.79), (XE_IN, -278.76), (XE_IN, YS_IN), (XW_IN, YS_IN)]
NORTH = [(XW_IN, YN_IN), (XE_IN, YN_IN), (XE_IN, -190.32), (XW_IN, -190.5)]
E_LO = [(XE_IN, -278.76), (XE_HI, -278.75), (XE_HI, -190.3), (XE_IN, -190.32)]
E_HI = [(XE_HI, -278.75), (133.9, -278.7), (133.8, -259.5), (131.7, -259.5), (131.5, -209.2), (133.6, -209.2),
        (133.5, -190.1), (131.4, -190.2), (XE_HI, -190.3)]

wing_sun = sun(FL_WING)


def wing_ext(fr):
    """Outer faces of the wings (north, south): sunshade front with entries on the south."""
    m = fr.P(fr.L / 2, 0, 0)
    if m.y < -278 and fr.L > 20:      # south: OSM entrances at x 90.3 and 106.4
        def south(acc, f, u0, u1, v0, v1):
            for (a, c) in ((86.0, 94.5), (102.0, 110.5)):
                ua, uc = a - f.P(0, 0, 0).x, c - f.P(0, 0, 0).x
                if u0 < ua < uc < u1:
                    lobby()(acc, f, ua, uc, v0, FL_WING[1])
            cuts = [u0]
            for (a, c) in ((86.0, 94.5), (102.0, 110.5)):
                ua, uc = a - f.P(0, 0, 0).x, c - f.P(0, 0, 0).x
                if u0 < ua < uc < u1:
                    wing_sun(acc, f, cuts[-1], ua, v0, v1)
                    wing_sun(acc, f, ua, uc, FL_WING[1], v1)
                    cuts.append(uc)
            wing_sun(acc, f, cuts[-1], u1, v0, v1)
        return south
    return wing_sun


def pick_west(i, fr):
    if fr.L < 3:
        return WH
    if on_x(fr, XW_IN):
        return along(fr, YS_IN, YN_IN, wing_sun)
    if on_x(fr, 52.65, 0.2):
        return balcony([-3.0] + FL_WING)
    return wing_sun


def pick_ns(i, fr):
    if on_x(fr, XW_IN) or on_x(fr, XE_IN):
        return noop
    if on_y(fr, YN_IN) or on_y(fr, YS_IN):
        return wing_sun
    return wing_ext(fr)


for poly, pick in ((WEST, pick_west), (SOUTH, pick_ns), (NORTH, pick_ns)):
    mk.volume(b, poly, Z0, ROOF_W, skin=wing_sun, overrides=pick, parapet=0.8, parapet_mat=WH, coping='alum')

east_sun = sun(FL_E)


def pick_elo(i, fr):
    if on_x(fr, XE_HI):
        return noop
    if on_x(fr, XE_IN):
        return mk.stack([(ROOF_W + 0.8, along(fr, YS_IN, YN_IN, east_sun)), (99, east_sun)])
    return east_sun


mk.volume(b, E_LO, Z0, ROOF_EL, skin=east_sun, overrides=pick_elo, parapet=0.6, parapet_mat=WH, coping='alum')

court_front = mk.stack([(CL, 'concrete'), (FL_E[4], lobby()), (99, east_sun)])


def pick_ehi(i, fr):
    if on_x(fr, XE_HI):
        return mk.stack([(ROOF_EL + 0.6, noop), (99, east_sun)])
    if fr.L < 3:
        return grille(FL_E, CL)
    m = fr.P(fr.L / 2, 0, 0)
    if m.x > 133 and fr.L > 15:                 # the two screen-block end bays of the court front
        return grille(FL_E, CL)
    if m.x > 131 and fr.L > 40:                 # the centre of the court front
        return court_front
    return east_sun


mk.volume(b, E_HI, Z0, ROOF_E, skin=east_sun, overrides=pick_ehi, parapet=0.0)
# white louvred screen rail round the roof deck (eclipse photo)
mk.parapet_ring(B, E_HI, ROOF_E, 1.3, t=0.15, mat=LV, coping='alum_white')

# ============================================================================================ towers
for (x0, x1, y0, y1, top) in ((64.0, 76.0, -268.6, -260.0, 34.6), (64.0, 76.0, -210.1, -201.6, 34.6)):
    mk.volume(b, mk.rect(x0, x1, y0, y1), ROOF_W, top, skin=grille(FL_WING + [29.75]), note=False,
              cap=(0.4, 0.15, WH))
mk.penthouse(b, mk.rect(66.0, 74.0, -267.0, -262.0), 35.0, 4.5)      # lift overrun to ~40 m (lidar)

# rooftop plant (lidar 29.6-30.6 strips)
mk.penthouse(b, mk.rect(80.0, 98.0, -207.0, -194.0), ROOF_W, 3.6)
mk.penthouse(b, mk.rect(118.0, 130.0, -250.0, -220.0), ROOF_E, 1.2)

# ============================================================================================ courtyard
mk.volume(b, mk.rect(94.0, 112.5, -241.0, -229.0), Z0, 10.5, skin=sun([0.0, 4.6]), parapet=0.6, parapet_mat=WH,
          note=False)
mk.plaza(b, mk.rect(XW_IN, XE_IN, YS_IN, YN_IN), z=0.04, mat='paving')

# south entrance steps (photo 3) and the brick planter walls on a fieldstone base
for (a, c) in ((86.0, 94.5), (102.0, 110.5)):
    prism(G, mk.rect(a - 4.0, a - 0.3, -282.5, -279.2), mk.ground_at(b, a, -282) - 0.3, 0.9, BR)
    prism(G, mk.rect(c + 0.3, c + 4.0, -282.5, -279.2), mk.ground_at(b, c, -282) - 0.3, 0.9, BR)
    b.solid(a - 4.0, a - 0.3, -282.5, -279.2, 0.9)
    b.solid(c + 0.3, c + 4.0, -282.5, -279.2, 0.9)

mk.passages(b)
print(b.summary())
print('tris', mk.tri_count(B), mk.tri_count(G))

# courtyard open to the sky: tell the game collider (modernkit.manifest_extra)
mk.manifest_extra(b, holes=mk.osm_holes(b))
