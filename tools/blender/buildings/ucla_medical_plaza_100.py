"""100 UCLA Medical Plaza: the Vatche and Tamar Manoukian Medical Building (OSM way/422876595,
addr:housenumber 100, street "UCLA Medical Plaza"; outpatient clinics / medical offices of UCLA Health,
south-west of Ronald Reagan UCLA Medical Center).

HONEST MASSING. No photograph of this building could be found on Wikimedia Commons (text search and
150 m geosearch) and no Wikipedia article covers it, so the elevation is generic and labelled as such:
- Known (OSM + the other contributor's lidar summary data/procgen/massing/
  vatche_and_tamar_manoukian_medical_building.json): footprint (an L: a wide north block and a
  narrower south leg, a rounded north-east corner, a low west wing); main roof 30.0 m with a ~1 m
  parapet; a full-height higher block over the north-east (roof 34.6 m); a small plant room to 38.5 m;
  the south end of the leg and the west wing are low (6-7 m, with a ~14 m step); entrance on the east
  side of the south leg (OSM entrance node).
- Estimated: storey heights (ground 4.5 m + six 4.0 m storeys), ribbon windows between warm precast
  spandrels, green-tinted glass, the glazed rounded corner, the ground-floor glazing.
"""

from ucla_arch import *
import modernkit as mk
import mk_medresearch as mr
from mk_medresearch import Cell, clip_rect

b = Building('ucla_medical_plaza_100', osm='way/422876595')
mk.setup()
import sitekit
sitekit.export_compat()

P = mk.osm_poly(b)
Z0 = mk.ground_drop(b)
print('MP100 ground_drop', Z0, 'ground at entry', round(mk.ground_at(b, -145.2, -637.8), 2),
      'NW', round(mk.ground_at(b, -199.9, -586.2), 2), 'S', round(mk.ground_at(b, -160, -647.7), 2))

MAT, GL = 'precast_warm', 'glass_green'
GROUND = mk.storefront(glass='glass_green', frame='alum_dark', mull=2.0, head=3.6, wall=MAT)
TOWER = mr.office_skin(MAT, GL, 4.5, 4.0, 7, ground=mk.punched(MAT, [(0.9, 3.6)], bay=4.0, win_w=2.6, glass=GL))


@mr.edgefn
def tower_skin(i, fr, L):
    # the rounded north-east corner (short diagonal facets) is a glass curtain wall
    if L < 5.5 and abs(fr.n.x) > 0.15 and abs(fr.n.y) > 0.15:
        return mk.curtain(glass=GL, frame='alum', mull=1.2, floor=4.0, z_floor0=0.5)
    if mr.facing(fr) == 'E':
        return mr.office_skin(MAT, GL, 4.5, 4.0, 7, ground=GROUND)
    return TOWER


@mr.edgefn
def low_skin(i, fr, L):
    if mr.facing(fr) in ('E', 'S'):
        return mk.stack([(4.5, GROUND), (99, mr.office_skin(MAT, GL, 4.5, 4.0, 3))])
    return mk.stack([(4.5, mk.punched(MAT, [(0.9, 3.6)], bay=4.0, win_w=2.6, glass=GL)),
                     (99, mr.office_skin(MAT, GL, 4.5, 4.0, 3))])


cells = [
    Cell('ne_high', clip_rect(P, -175.0, -140.0, -596.5, -570.0), 34.6, skin=tower_skin, parapet=1.2, pmat=MAT),
    Cell('n_west', clip_rect(P, -187.2, -175.0, -596.5, -570.0), 30.0, skin=tower_skin, parapet=1.0, pmat=MAT),
    Cell('leg', clip_rect(P, -187.2, -140.0, -633.0, -596.5), 30.0, skin=tower_skin, parapet=1.0, pmat=MAT),
    Cell('w_low', clip_rect(P, -205.0, -187.2, -600.0, -586.2), 6.5, skin=low_skin, parapet=0.6, pmat=MAT),
    Cell('w_mid', clip_rect(P, -205.0, -187.2, -586.2, -570.0), 14.0, skin=low_skin, parapet=0.8, pmat=MAT),
    Cell('s_mid', clip_rect(P, -170.0, -140.0, -639.0, -633.0), 14.0, skin=low_skin, parapet=0.8, pmat=MAT),
    Cell('s_low', clip_rect(P, -170.0, -140.0, -650.0, -639.0), 6.5, skin=low_skin, parapet=0.6, pmat=MAT),
]
mr.massing(b, cells, Z0)

# rooftop: plant room to 38.5 m on the high block, screened units on the main roof
mk.penthouse(b, mk.rect(-156.7, -151.2, -594.5, -589.0),
             34.6, 3.9, mat='mech_tan')
mk.penthouse(b, mk.rect(-170.0, -160.0, -588.0, -580.0), 34.6, 2.2, mat='mech_tan')
mk.penthouse(b, mk.rect(-158.0, -152.0, -612.0, -598.0), 30.0, 2.2, mat='mech_tan')
mk.penthouse(b, mk.rect(-183.0, -177.0, -588.0, -580.0), 30.0, 2.2, mat='mech_tan')

# entry: canopy over the east door of the south leg, paved forecourt
from ucla_arch.geom import Frame
fr_e = Frame((-145.2, -641.7), (-145.1, -583.6))
mk.canopy(b.B, fr_e, 0.5, 9.0, 3.8, 3.0, mat='alum_white', posts=[1.0, 8.5])
mk.plaza(b, [(-145.0, -646.0), (-138.0, -646.0), (-138.0, -628.0), (-145.0, -628.0)])

print(b.summary())
