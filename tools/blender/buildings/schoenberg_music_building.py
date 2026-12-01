"""Schoenberg Music Building (Schoenberg Hall), UCLA Herb Alpert School of Music (Welton Becket and
Associates, 1955). OSM way/422876611.

Known (Commons photo from the Sunken Garden / Dickson Court South, 2007 - see
data/arch/schoenberg_music_building/refs/notes.json): a flat-roofed red-brick block with a thin light
coping; the north entrance is a five-bay portico of tall slender cream piers carrying a flat cream
fascia, with full-height glazing set back between them and a brick-infilled end bay, raised a few
steps above the garden walk.
LIDAR (data/procgen/massing/schoenberg_music_building.json): main roof 8.7 m (parapet to ~9.5),
a raised roof 10.9 m at x 329-344 y -20..-7, a 5.1 m low roof at x 342-360 y -35..-22, a 5.5 m east
annex (x 380-387 y -15..1) and a 3.8 m strip along the east wall (read as a canopy), small 12.3-12.6 m
plant boxes.
Estimated: the other facades are shown as plain brick (no photos of them were found); the entries
on the west and south-east are simple storefronts at the OSM entrance nodes.
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox, shape, rect_pts, box
import modernkit as mk

b = Building('schoenberg_music_building', osm='way/422876611')
mk.setup()
B, G = b.B, b.G
Z0 = mk.ground_drop(b)
ROOF = 8.7
BRICK = 'brick_red'
TRIM = 'precast'

MAIN = [(343.5, -64.3), (343.0, -63.9), (340.7, -63.8), (340.1, -64.4), (340.1, -65.3), (338.0, -63.0), (333.7, -62.9),
        (333.7, -63.8), (333.0, -63.8), (331.7, -65.2), (331.7, -70.6), (333.3, -72.2), (333.9, -72.2), (333.9, -73.0),
        (332.3, -73.0), (331.9, -95.0), (376.5, -94.9), (376.5, -67.7), (378.9, -64.1), (385.4, -64.0), (385.3, -52.2),
        (377.5, -52.2), (377.5, -41.1), (378.4, -41.1), (378.4, 1.4), (387.5, 1.4), (387.2, 23.0), (354.4, 22.8),
        (354.2, 26.6), (337.2, 26.2), (337.4, 3.7), (317.7, 3.6), (317.8, -21.1), (341.2, -20.9), (360.0, -20.9),
        (360.0, -34.95), (341.3, -34.9), (325.5, -34.7), (325.1, -55.2), (364.1, -54.9), (364.2, -71.9), (343.4, -72.2)]
P_PORTICO = 29          # edge (354.2, 26.6) -> (337.2, 26.2), north front
P_WEST = 30             # edge (337.2, 26.2) -> (337.4, 3.7): entrance at y 5.8
P_SE = 16               # edge (376.5, -94.9) -> (376.5, -67.7): entrance at its north end


def west_entry(acc, fr, u0, u1, v0, v1):
    mk.split([(17.0, BRICK), (21.5, mk.stack([(3.4, mk.storefront('glass_dark', 'alum_dark', mull=1.5)), (99, BRICK)])),
              (99, BRICK)])(acc, fr, u0, u1, v0, v1)


def se_entry(acc, fr, u0, u1, v0, v1):
    mk.split([(-5.0, BRICK), (-0.6, mk.stack([(3.4, mk.storefront('glass_dark', 'alum_dark', mull=1.5)), (99, BRICK)])),
              (99, BRICK)])(acc, fr, u0, u1, v0, v1)


def portico(acc, fr, u0, u1, v0, v1):
    """Five bays of tall slender cream piers, glazing set back 1.4 m, flat cream fascia."""
    L = u1 - u0
    D = 1.4
    piers = [u0 + 0.6 + (L - 1.2) * k / 5 for k in range(6)]
    # glass wall (and the brick-infilled west end bay) set back
    gfr = fr
    for k in range(5):
        a, c = piers[k] + 0.3, piers[k + 1] - 0.3
        west_end = (k == 4) if fr.d.x > 0 else (k == 0)
        east_end = (k == 0) if fr.d.x > 0 else (k == 4)
        if west_end:    # west end bay: brick infill
            shape(acc, gfr, rect_pts(a, c, v0, 7.4), w0=-D, mat=BRICK)
            continue
        if east_end:    # east end bay: close-set cream fins in front of the glass
            for j in range(1, 8):
                uu = a + (c - a) * j / 8
                fbox(acc, fr, uu - 0.07, uu + 0.07, v0, 7.4, -D + 0.7, -D + 0.05, TRIM)
        if True:
            mk.curtain('glass_curtain', 'alum_dark', mull=1.15, floor=3.6, z_floor0=0.0)(acc, Frame(fr.P(0, 0, -D).to_2d(),
                                                                                                fr.P(L, 0, -D).to_2d()),
                                                                                      a, c, v0, 7.4)
    # clerestory band (dark glass) and soffit
    shape(acc, fr, rect_pts(u0, u1, 7.4, 8.2), w0=-D, mat='glass_dark')
    fbox(acc, fr, u0, u1, 8.2, ROOF + 0.8, 0.15, -D, TRIM)            # fascia / entablature
    # reveal ends (brick returns)
    fbox(acc, fr, u0, u0 + 0.3, v0, 8.2, 0.0, -D, BRICK)
    fbox(acc, fr, u1 - 0.3, u1, v0, 8.2, 0.0, -D, BRICK)
    for u in piers:
        fbox(acc, fr, u - 0.28, u + 0.28, v0, 8.2, 0.12, -D + 0.05, TRIM)
    # soffit under the fascia
    a, c, d, e = fr.P(u0, 8.2, -D), fr.P(u1, 8.2, -D), fr.P(u1, 8.2, 0.15), fr.P(u0, 8.2, 0.15)
    acc.oface([tuple(a), tuple(e), tuple(d), tuple(c)], TRIM, (0, 0, -1), 0.7)


def pick(i, fr):
    """Choose the skin by the wall's midpoint (robust to the polygon's vertex order)."""
    m = fr.P(fr.L / 2, 0, 0)
    if abs(m.y - 26.4) < 0.5 and 340 < m.x < 352:
        return portico
    if abs(m.x - 337.3) < 0.5 and 5 < m.y < 25:
        return west_entry
    if abs(m.x - 376.5) < 0.5 and -95 < m.y < -67:
        return se_entry
    return None


mk.volume(b, MAIN, Z0, ROOF, skin=BRICK, overrides=pick,
          parapet=0.8, parapet_mat=BRICK, coping=TRIM)

# low roofs and raised roofs from the lidar
mk.volume(b, mk.rect(341.3, 360.0, -34.95, -20.9), Z0, 5.1, skin=BRICK, parapet=0.4, parapet_mat=BRICK, coping=TRIM)
mk.volume(b, mk.rect(378.4, 388.6, -16.15, 1.4), Z0, 5.5, skin=mk.stack([(4.0, mk.storefront('glass_dark', 'alum_dark', mull=1.6,
                                                                                           head=3.2, wall=BRICK)),
                                                                          (99, BRICK)]),
          parapet=0.4, parapet_mat=BRICK, coping=TRIM)
mk.volume(b, mk.rect(329.0, 344.0, -20.0, -7.0), ROOF, 10.9, skin=BRICK, parapet=0.3, parapet_mat=BRICK, coping=TRIM)
mk.penthouse(b, mk.rect(352.0, 357.9, -48.8, -41.8), ROOF, 3.6)
mk.penthouse(b, mk.rect(340.0, 344.4, -7.2, -1.2), ROOF, 3.9)
# canopy along the east wall (lidar 3.8 m strip)
FEW = Frame((378.4, -41.1), (378.4, -16.15))
mk.canopy(B, FEW, 0.0, FEW.L, 3.6, 2.0, t=0.3, mat=TRIM, posts=[2.0, 8.0, 14.0, 20.0], post_mat='steel_white')

# raised entry terrace in front of the portico, with steps down to the garden walk
FP = Frame((354.2, 26.6), (337.2, 26.2))
fbox(G, FP, -0.8, FP.L + 0.8, Z0, 0.45, 2.6, 0.0, 'concrete')
b.solid(336.4, 355.0, 26.4, 29.2, 0.45)
mk.stair_steps(b, FP, 4.5, FP.L - 4.5, 2.6, 3.8, 0.0, 0.45, mat='concrete')

print(b.summary())
