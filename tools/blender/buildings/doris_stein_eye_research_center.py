"""Doris Stein Eye Research Center (UCLA Stein Eye Institute research building, 1989; Welton Becket
and Associates per Wikidata Q105725136), south of the Wasserman Building. OSM way/422876543.

KNOWN: footprint 48 x 46 m (OSM); lidar (data/procgen/massing/doris_stein_eye_research_center.json)
a single flat roof at 19.25 m above the base (the low south / west grade), small rooftop plant at
20.8-21.9 m; the ground rises ~5 m towards the north-east corner, where the game puts the entrance.
Date and architect from Wikidata; position matches (34.06453, -118.44455).
ESTIMATED (no photograph could be fetched): four storeys; the facade - taken to echo the 1966 Jules
Stein building by the same firm: rose-coloured stone/precast spandrels with continuous window bands
and white bands at each floor, a glazed entrance at the north-east. Honest massing, facade guessed.
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox
import modernkit as mk
import mk_medsouth as ms

b = Building('doris_stein_eye_research_center', osm='way/422876543')
ms.setup()

z0 = mk.ground_drop(b)
LV = [0.0, 4.6, 9.2, 13.8]
P = mk.osm_poly(b)
ROOF = 18.3

body = mk.with_louvers(mk.ribbon('precast_pink', [(z + 1.0, z + 3.4) for z in LV], glass='glass_bronze', mull=1.6,
                                 margin=2.2), [z + 0.2 for z in LV[1:]] + [ROOF], depth=0.35, t=0.4, mat='travertine')


def skin_for(zi, fr, kind):
    return body


ms.zoned(b, [(P, ROOF, 0.95)], z0, skin_for, parapet_mat='precast_pink', coping='travertine')
mk.penthouse(b, mk.rect(-57.0, -51.0, -706.5, -700.5), ROOF, 3.5, mat='mech')
mk.penthouse(b, mk.rect(-52.0, -47.0, -720.0, -714.0), ROOF, 2.6, mat='mech')

# entrance on the east front near its north end (game entrance -28.9, -697.3), on the upper grade
fr = Frame((-29.1, -739.7), (-28.9, -693.4))
g = mk.ground_at(b, -28.0, -697.5)
fbox(b.B, fr, 39.0, 45.0, max(z0, g - 0.2), g + 3.6, 0.25, 0.0, 'glass_curtain')
mk.canopy(b.B, fr, 38.5, 45.5, g + 3.6, 2.5, t=0.4, mat='travertine')

# open the OSM building passages / arcades the game cuts through this footprint (modernkit.passage)
mk.passages(b)
