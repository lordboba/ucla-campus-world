"""Macgowan Hall, UCLA School of Theater, Film and Television (Charles Luckman Associates, 1963 -
Wikidata Q105732726). OSM relation/6287589 (outer way 422876487, inner courtyard way 422876507).
Houses the Freud Playhouse and the Little Theater; its south front faces the Murphy Sculpture Garden.

Massing from LIDAR (data/procgen/massing/macgowan_hall.json): a three-storey block with its roof at
~9.9 m over almost the whole footprint; the Freud Playhouse fly tower 24.2 m (x 395-426, y 530-549);
a second stage house 15.4 m (x 354-377, y 521-531); a lower west wing 6.6-7.9 m (x 341-350,
y 517-550); a small open court (OSM inner ring, x 380-389, y 512-521).
Facade from one Commons photo across the sculpture garden (Murphy_Sculpture_Garden.jpg, 2020): the
south front is tan brick, largely blank, with a precast coping and two full-height glazed bays of
dark glass behind close-set dark vertical fins framed by slender white piers (the playhouse lobby,
four wide bays, and a narrower bay further west), a raised brick terrace before the lobby; the fly
tower behind is smooth cream (not brick). The other faces were not seen: tan brick with punched
windows is an estimate.
"""

from mathutils import Vector, geometry

from ucla_arch import *
from ucla_arch.geom import Frame, fbox, shape, rect_pts, box
import modernkit as mk

b = Building('macgowan_hall', osm='relation/6287589')
mk.setup()
B, G = b.B, b.G
Z0 = mk.ground_drop(b)
BR = 'brick_tan'
TRIM = 'precast'
ROOF = 9.9
FL = mk.floors(0.0, 3.2, 3, sill=0.9, head=2.8)

MAIN = [(330.5, 506.4), (423.8, 506.8), (423.5, 531.0), (426.3, 531.0), (426.4, 549.3), (423.5, 549.3), (423.4, 573.5),
        (369.5, 573.3), (369.6, 531.5), (352.9, 531.5), (352.9, 516.6), (341.0, 516.6), (341.0, 550.6), (330.3, 550.6)]
WEST = [(341.0, 516.6), (350.7, 516.6), (350.4, 542.7), (349.9, 542.7), (349.9, 550.2), (350.5, 550.2), (350.6, 550.7),
        (341.0, 550.6)]
COURT = [(379.8, 512.0), (389.1, 512.0), (389.1, 521.3), (379.7, 521.3)]

wall = mk.stack([(ROOF - 0.5, mk.punched(BR, FL, bay=3.6, win_w=1.6, glass='glass_dark', recess=0.25)), (99, TRIM)])


def finned_glass(pier_pitch, fin_pitch=0.45):
    """Full-height dark glazing between slender white piers, close-set dark vertical metal fins."""
    def skin(acc, fr, u0, u1, v0, v1):
        shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=-0.6, mat='glass_dark', ao=0.85)
        fbox(acc, fr, u0, u1, v1 - 0.25, v1, 0.0, -0.6, TRIM)
        n = max(1, int(round((u1 - u0) / pier_pitch)))
        for k in range(n + 1):
            u = u0 + (u1 - u0) * k / n
            fbox(acc, fr, max(u0, u - 0.22), min(u1, u + 0.22), v0, v1, 0.1, -0.6, TRIM)
        fbox(acc, fr, u0, u1, 6.4, 6.65, 0.05, -0.6, TRIM)            # transom band
        m = int((u1 - u0) / fin_pitch)
        for k in range(1, m):
            u = u0 + (u1 - u0) * k / m
            fbox(acc, fr, u - 0.03, u + 0.03, v0 + 0.3, v1 - 0.25, -0.1, -0.55, 'alum_dark')
    return skin


GLAZED_X = [(336.0, 352.0, 2.7), (362.0, 394.0, 8.0)]   # finned bay (west) and the playhouse lobby (from the photo)


def front(acc, fr, u0, u1, v0, v1):
    ux = lambda x: (x - fr.o.x) / fr.d.x
    cuts = sorted([(min(ux(a), ux(c)), max(ux(a), ux(c)), pp) for a, c, pp in GLAZED_X])
    u = u0
    for a, c, pp in cuts:
        mk.stack([(ROOF - 0.5, BR), (99, TRIM)])(acc, fr, u, a, v0, v1)
        finned_glass(pp)(acc, fr, a, c, v0, ROOF - 0.5)
        fbox(acc, fr, a, c, ROOF - 0.5, v1, 0.0, -0.01, TRIM)
        u = c
    mk.stack([(ROOF - 0.5, BR), (99, TRIM)])(acc, fr, u, u1, v0, v1)


def pick(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if m.y < 507.5 and fr.L > 30:       # south front on the sculpture garden
        return front
    return None


mk.volume(b, MAIN, Z0, ROOF, skin=wall, overrides=pick, roof=False, parapet=0.6, parapet_mat=TRIM, coping='alum')
# roof with the open court cut out
outer = [Vector((p[0], p[1], 0)) for p in mk.geom.ccw(MAIN)]
hole = [Vector((p[0], p[1], 0)) for p in COURT]
allp = outer + hole
for t in geometry.tessellate_polygon([outer, hole]):
    B.oface([(allp[k].x, allp[k].y, ROOF) for k in t], 'flatroof', (0, 0, 1))
# court walls (facing in): walk the court clockwise so +w points into the court
CW = list(reversed(mk.geom.ccw(COURT)))
for i in range(4):
    fr = Frame(CW[i], CW[(i + 1) % 4])
    mk.punched(BR, FL, bay=3.0, win_w=1.6, glass='glass_dark')(B, fr, 0.0, fr.L, Z0, ROOF)
b.paving(COURT, z=0.03, mat='concrete')

mk.volume(b, WEST, Z0, 7.3, skin=mk.stack([(6.7, mk.punched(BR, FL[:2], bay=3.6, win_w=1.8, glass='glass_dark')), (99, TRIM)]),
          parapet=0.4, parapet_mat=TRIM, coping='alum')

# stage houses (plain brick, precast coping)
mk.volume(b, mk.rect(394.6, 426.35, 531.0, 549.3), ROOF, 24.4, skin='stucco_cream', parapet=0.4, parapet_mat=TRIM, coping='alum',
          note=False)
mk.volume(b, mk.rect(354.1, 376.6, 521.1, 531.1), ROOF, 15.5, skin='stucco_cream', parapet=0.3, parapet_mat=TRIM, coping='alum',
          note=False)
mk.penthouse(b, mk.rect(406.6, 410.1, 509.6, 517.6), ROOF, 2.0)
# raised brick terrace in front of the lobby
box(G, 360.0, 396.0, 501.0, 506.5, Z0, 0.9, BR)
box(G, 360.0, 396.0, 501.0, 506.5, 0.9, 0.95, TRIM)
b.solid(360.0, 396.0, 501.0, 506.5, 0.95)
mk.stair_steps(b, Frame((372.0, 501.0), (384.0, 501.0)), 0.0, 12.0, 0.0, 2.5, 0.0, 0.9, mat='concrete')

# entry canopy at the OSM entrance node on the west end (330.5, 513.4)
FWe = Frame((330.3, 550.6), (330.5, 506.4))
mk.canopy(B, FWe, FWe.L - 10.0, FWe.L - 4.0, 3.6, 2.5, mat=TRIM)

print(b.summary())

# courtyard open to the sky: tell the game collider (modernkit.manifest_extra)
mk.manifest_extra(b, holes=mk.osm_holes(b))
