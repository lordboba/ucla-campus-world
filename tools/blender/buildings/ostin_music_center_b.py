"""Evelyn and Mo Ostin Music Center, building B (the taller, south building of the pair, beside the
Inverted Fountain), UCLA Herb Alpert School of Music. Kevin Daly of Daly Genik Architects, completed
2014 (Commons description). OSM way/1026506158.

From the Commons photos (data/arch/ostin_music_center_a/refs/notes.json, shared for both buildings):
red horizontal timber-plank rainscreen boxes with random-length boards; a glazed north-west corner
volume behind a field of white-framed racks of tilted cream sunscreen blades that rise above the
parapet; upper floors cantilever over a fully glazed ground floor; a lower red block to the south
with a glazed opening crossed by timber braces.
LIDAR (data/procgen/massing/ostin_music_center_b.json): north part 14.5 m (16.5 peak), a 15.7 m red
box at x 316-323 y -93..-86, south part 10.3 m. Which photo shows which side is inferred from the
footprint, the LIDAR steps and the Inverted Fountain in the foreground (photo o2, looking east).
Estimated: the east faces (plain planks), window counts on the north face.
"""

from ucla_arch import *
from ucla_arch import materials
from ucla_arch.geom import Frame, fbox, shape, rect_pts, beam
import modernkit as mk
import mk_ostin

b = Building('ostin_music_center_b', osm='way/1026506158')
mk.setup()
mk_ostin.setup()
materials.define('wood_louver', color=(0.45, 0.30, 0.18), rough=0.7)
B = b.B
Z0 = mk.ground_drop(b)
ROOF_N, ROOF_S, GF = 14.5, 10.3, 4.5
PL = 'wood_planks'

N = [(316.3, -95.5), (329.06, -95.5), (327.7, -89.4), (332.0, -88.5), (332.1, -85.0), (326.6, -86.2), (326.5, -69.4),
     (315.5, -69.6), (314.5, -73.2), (315.3, -85.8), (314.7, -94.4), (316.2, -94.4)]
S = [(316.3, -95.5), (317.3, -106.2), (319.5, -107.4), (326.2, -105.8), (326.2, -105.0), (331.1, -104.7), (329.06, -95.5)]

glass_up = mk.curtain('glass_curtain', 'frame_white', mull=1.5, floor=3.4, z_floor0=GF)
store = mk.storefront('glass_curtain', 'frame_white', mull=1.6)
glazed = mk.stack([(GF, store), (99, glass_up)])
planks_on_glass = mk.stack([(GF, store), (GF + 0.4, 'frame_white'), (99, PL)])


def north_face(acc, fr, u0, u1, v0, v1):
    mk.stack([(GF, store), (GF + 0.4, 'frame_white'),
              (99, mk.punched(PL, [(GF + 1.5, ROOF_N - 1.2)], centers=[3.5, 6.5], win_w=1.1, glass='glass_curtain',
                              recess=0.25))])(acc, fr, u0, u1, v0, v1)


def pick(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if m.x < 316.5 and -86 < m.y < -69:      # west glazed corner
        return glazed
    if m.y > -70 and fr.L > 5:               # north face
        return north_face
    if m.x < 316.5:                          # west face south of the corner
        return planks_on_glass
    return None


fr_n = mk.volume(b, N, Z0, ROOF_N, skin=PL, overrides=pick, parapet=0.5, parapet_mat=PL, coping='frame_white')
# the taller red box at the west of the north part
mk.volume(b, mk.rect(315.3, 323.0, -94.4, -86.0), ROOF_N, 15.8, skin=PL, parapet=0.0, note=False)

# sunscreen racks in front of the glazed west corner, rising above the parapet
FW = Frame((314.5, -73.2), (315.3, -85.8))
mk_ostin.louver_racks(B, FW, 0.4, FW.L - 0.2, GF + 0.2, ROOF_N + 1.6, w=1.3, pitch=1.4)
FNn = Frame((326.5, -69.4), (315.5, -69.6))
mk_ostin.louver_racks(B, FNn, FNn.L - 4.0, FNn.L - 0.3, GF + 0.2, ROOF_N + 1.6, w=1.3, pitch=1.4)
# cantilever soffit edge over the glazed ground floor (west + north)
for fr in (FW, FNn):
    fbox(B, fr, 0.0, fr.L, GF, GF + 0.4, 0.6, 0.0, 'frame_white')


# south block: planks, glazed opening with timber braces on the west
def south_west(acc, fr, u0, u1, v0, v1):
    L = u1 - u0
    a, c = u0 + 1.0, u1 - 1.0
    mk._holes_wall(acc, fr, u0, u1, v0, v1, PL, [(a, c, max(v0 + 0.05, 0.0), 6.5)], 0.6, 'glass_curtain', mull=1.6,
                   mull_mat='frame_white')
    for (p, q) in (((a, 0.0), ((a + c) / 2, 3.3)), ((c, 0.0), ((a + c) / 2, 3.3)), (((a + c) / 2, 3.3), ((a + c) / 2, 6.5)),
                   (((a + c) / 2, 3.3), (a, 6.5)), (((a + c) / 2, 3.3), (c, 6.5))):
        beam(acc, tuple(fr.P(p[0], p[1], -0.3)), tuple(fr.P(q[0], q[1], -0.3)), 0.25, 0.25, 'wood_louver')


mk.volume(b, S, Z0, ROOF_S, skin=PL, overrides=lambda i, fr: south_west if fr.P(fr.L / 2, 0, 0).x < 318 and fr.L > 8 else None,
          parapet=0.5, parapet_mat=PL, coping='frame_white')
mk.penthouse(b, mk.rect(320.0, 326.0, -84.0, -76.0), ROOF_N, 1.8)

print(b.summary())
