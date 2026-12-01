"""Bridge between Cornell Hall and Entrepreneurs Hall, UCLA Anderson School of Management (Pei Cobb
Freed & Partners, 1995): OSM building:part way/1152240367 (inside Cornell Hall's outline).

Known: lidar top 8.7 m above Cornell's ground (cornell_hall massing, 76 m2 part at y 308-315), i.e.
~12 m above the east-west walk that passes under it between the courtyard and Briskin Family Plaza;
the complex's brick-and-stone bridges (2007 photo of the Gold-Entrepreneurs one). No photo of this
bridge was found: two storeys of paired windows on its courtyard (west) and east ends are estimated.
The game extrudes the part as a block from the ground; this model keeps the walk open below.
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an
from ucla_arch.geom import prism

b = Building('anderson_cornell_entrepreneurs_bridge', osm='way/1152240367', name='Anderson Cornell-Entrepreneurs Bridge')
an.setup()

deck, roof = an.lz(b, 11.6), an.lz(b, 19.3)
P = [(48.7, 310.2), (66.0, 306.9), (65.8, 316.0), (48.7, 316.0)]
# west end faces the courtyard, east end faces Briskin Family Plaza; the long sides abut the halls
an.bridge(b, [((48.7, 316.0), (48.7, 310.2)), ((66.0, 306.9), (65.8, 316.0))], deck, roof, floors=[deck + 2.0], win_h=3.9,
          bay=2.6)
prism(b.B, P, deck - 0.8, deck - 0.79, an.STONE, top=False, bottom=True)
b.flat_roof(P, roof, mat='flatroof')
mk.parapet_ring(b.B, P, roof, 0.5, 0.3, an.BRICK, an.STONE, 0.15)   # coping against the halls' taller walls
mk.manifest_extra(b, clearances=[mk.clearance_over(P, deck - 0.8)])   # walk under the bridge
print(b.summary())
