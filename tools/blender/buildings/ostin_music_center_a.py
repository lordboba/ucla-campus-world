"""Evelyn and Mo Ostin Music Center, building A: the Ostin Ensemble Center (rehearsal hall), the
north building of the pair, built against the west wall of Schoenberg Hall. Kevin Daly of Daly
Genik Architects, completed 2014 (Commons description). OSM way/1026506167.

From the Commons photo OstinMusicEnsemble.jpg (south front, see
data/arch/ostin_music_center_a/refs/notes.json): two flat-topped boxes clad in red horizontal
random-length timber planks - a lower front box and the taller hall behind - with thin white
copings; the entrance at the south-east corner, a glazed storefront under a deep white flat canopy,
right against Schoenberg's brick; low light concrete planter walls and steps in front.
LIDAR (data/procgen/massing/ostin_music_center_a.json): hall 10.25 m (y -50..-35), front box 6.0 m
(y -56..-45). Estimated: north and west faces (plain planks; no photos), canopy depth.
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox, box
import modernkit as mk
import mk_ostin

b = Building('ostin_music_center_a', osm='way/1026506167')
mk.setup()
mk_ostin.setup()
B, G = b.B, b.G
Z0 = mk.ground_drop(b)
PL = 'wood_planks'

HALL = [(306.5, -47.6), (325.4, -47.6), (325.5, -34.7), (321.2, -33.1), (321.3, -31.6), (310.1, -30.7), (307.5, -43.1),
        (309.0, -44.0)]
FRONT = [(306.5, -47.6), (308.8, -57.2), (311.8, -56.5), (320.0, -56.4), (320.7, -53.6), (321.1, -57.9), (325.2, -56.9),
         (325.4, -47.6)]

entry = mk.stack([(4.3, mk.storefront('glass_curtain', 'frame_white', mull=1.3)), (99, PL)])


def pick(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if m.x > 320.3 and m.y < -53:        # south-east entry corner (incl. the notch walls)
        return entry
    return None


mk.volume(b, HALL, Z0, 10.25, skin=PL, parapet=0.3, parapet_mat=PL, coping='frame_white')
mk.volume(b, FRONT, Z0, 6.0, skin=PL, overrides=pick, parapet=0.3, parapet_mat=PL, coping='frame_white')

# deep white entry canopy reaching over to Schoenberg's wall
FE = Frame((321.1, -57.9), (325.2, -56.9))
mk.canopy(B, FE, -0.2, FE.L + 0.2, 4.3, 3.6, t=0.45, mat='frame_white')
for k in range(3):
    p = FE.P(0.8 + k * 1.3, 4.28, 1.8)
    box(B, p.x - 0.4, p.x + 0.4, p.y - 0.08, p.y + 0.08, 4.27, 4.29, 'lamp', top=False, bottom=True)

# planter walls in front of the low box
for (x0, x1, y0, y1) in ((308.5, 316.0, -61.5, -57.4), (316.5, 320.5, -60.0, -57.0)):
    box(G, x0, x1, y0, y1, Z0, 0.75, 'concrete')
    b.solid(x0, x1, y0, y1, 0.75)

print(b.summary())
