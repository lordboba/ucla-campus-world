"""200 UCLA Medical Plaza: the Peter Morton Medical Building (OSM way/422876623, addr:housenumber 200,
alt_name "Medical Plaza 200"; UCLA Health outpatient clinics and physicians' offices, west of
100 Medical Plaza across the plaza drive).

HONEST MASSING. No photograph of this building was found on Wikimedia Commons (text search and
150 m geosearch) and no Wikipedia article covers it. The elevation is a generic medical-office
skin, labelled as such:
- Known (OSM footprint + data/procgen/massing/peter_morton_medical_building.json): a long north-south
  slab (41 x 127 m) whose east side steps and is serrated by a row of angled bays between
  y -644 and -596; main roof 26.5 m with a ~1.2 m parapet; three rooftop masses (north 31.4 m,
  south-centre 31.4 m and 34.4 m: plant rooms / screens); entrance on the south face (OSM entrance).
- Estimated: storey heights (ground 4.5 m + five 4.2 m storeys), ribbon windows in warm precast
  spandrels with green-tinted glass, glazed ground floor at the entrance, rooftop plant as louvred
  boxes.
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medresearch as mr
from mk_medresearch import Cell, clip_rect

b = Building('ucla_medical_plaza_200', osm='way/422876623')
mk.setup()
import sitekit
sitekit.export_compat()

P = mk.osm_poly(b)
Z0 = mk.ground_drop(b)
print('MP200 ground_drop', Z0, 'S entry', round(mk.ground_at(b, -246.5, -701.0), 2),
      'N', round(mk.ground_at(b, -230, -577), 2))

MAT, GL = 'precast_warm', 'glass_green'
GROUND = mk.storefront(glass=GL, frame='alum_dark', mull=2.0, head=3.6, wall=MAT)
PUNCH0 = mk.punched(MAT, [(0.9, 3.6)], bay=4.2, win_w=2.6, glass=GL)


@mr.edgefn
def skin(i, fr, L):
    f = mr.facing(fr)
    if L < 4.2 and abs(fr.n.x) > 0.25 and abs(fr.n.y) > 0.25:      # angled bays: glass to the floor line
        return mr.office_skin(MAT, GL, 4.5, 4.2, 5, ground=PUNCH0, sill=0.6, head=3.6)
    if f == 'S':
        return mr.office_skin(MAT, GL, 4.5, 4.2, 5, ground=GROUND)
    return mr.office_skin(MAT, GL, 4.5, 4.2, 5, ground=PUNCH0)


mr.massing(b, [Cell('slab', P, 26.5, skin=skin, parapet=1.2, pmat=MAT)], Z0)

# rooftop masses from lidar
mk.penthouse(b, mk.rect(-244.0, -216.5, -596.5, -583.0), 26.5, 4.9, mat='mech_tan')
mk.penthouse(b, mk.rect(-235.0, -218.0, -669.5, -650.5), 26.5, 4.9, mat='mech_tan')
mk.penthouse(b, mk.rect(-245.0, -238.0, -667.5, -654.0), 26.5, 7.9, mat='mech_tan')
mk.penthouse(b, mk.rect(-246.0, -236.0, -630.0, -620.0), 26.5, 2.0, mat='mech')

# south entrance canopy + forecourt
fr_s = Frame((-247.4, -701.0), (-230.8, -701.2))
mk.canopy(b.B, fr_s, 0.0, 7.0, 3.8, 3.2, mat='alum_white', posts=[0.6, 6.4])
mk.plaza(b, [(-252.0, -709.0), (-226.0, -709.0), (-226.0, -701.3), (-252.0, -701.3)])

print(b.summary())
