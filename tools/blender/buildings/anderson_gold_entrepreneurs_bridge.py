"""Bridge between Gold Hall and Entrepreneurs Hall, UCLA Anderson School of Management (Pei Cobb
Freed & Partners, 1995): OSM building:part way/1152741100 (inside Entrepreneurs Hall's outline).

Known: the 2007 Commons photo from the south plaza shows a brick bridge with buff stone bands and a
row of tall windows spanning the broad stairs that climb from the plaza to the central courtyard;
lidar top ~13.5 m above the ground (entrepreneurs_hall massing, part at x 30-36). The game extrudes
the part as a 10 m block from the ground; this model is the bridge with the passage open below.
Estimated: deck height (5 m clear over the stairs' foot), two storeys of windows.
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an
from ucla_arch.geom import prism

b = Building('anderson_gold_entrepreneurs_bridge', osm='way/1152741100', name='Anderson Gold-Entrepreneurs Bridge')
an.setup()

deck, roof = an.lz(b, 11.0), an.lz(b, 19.6)
S0, S1 = (26.5, 283.4), (35.0, 283.3)      # south front (to the plaza)
N0, N1 = (35.0, 296.3), (28.9, 296.6)      # north front (to the courtyard)
an.bridge(b, [(S0, S1), (N0, N1)], deck, roof, floors=[deck + 2.2], win_h=4.2)
box = [S0, S1, N0, N1]
prism(b.B, box, deck - 0.8, deck - 0.79, an.STONE, top=False, bottom=True)   # soffit over the passage
b.flat_roof(box, roof, mat='flatroof')
mk.parapet_ring(b.B, box, roof, 0.5, 0.3, an.BRICK, an.STONE, 0.15)
# the OSM notch (29.1-32.1, 292.2-296.3) lies inside this box: covered by the deck, walls and roof, no hole
mk.manifest_extra(b, clearances=[mk.clearance_over(box, deck - 0.8)])   # walk under the bridge
print(b.summary())
