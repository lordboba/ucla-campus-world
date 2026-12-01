"""Gonda (Goldschmied) Neuroscience and Genetics Research Center, UCLA (695 Charles E. Young
Drive South; opened December 1998; architect Lee, Burkhart, Liu per Wikidata Q105534933, with
Venturi, Scott Brown and Associates as design architect per the architects' published work
lists, not verified here). OSM way/422876569 ("Gonda (Goldschmeid) Center").

MOSTLY HONEST MASSING. No photograph was found on Wikimedia Commons (text search and a 150 m
geosearch) and there is no Wikipedia article. Labelled known / estimated:
- Known: footprint (a 27 x 57 m slab turned 7 degrees off north, entrance on the east side per
  OSM); Wikidata: 7 storeys, 1998; lidar (data/procgen/massing/gonda_goldschmeid_center.json):
  the western two-thirds rise to 45.5 m (top 46.8), the eastern third to 35.3 m (parapet to ~41 m
  locally); ground falls ~2 m across the site.
- Estimated: the campus red brick with precast string courses at each floor and punched
  lab windows (UCLA's south-campus research buildings of the 1990s follow the campus brick rule);
  the patterned (diaper) brick band and the louvred plant floor in the taller part (Venturi Scott
  Brown's UCLA vocabulary, not verified for this building); 7 storeys of 5.0 m; the glazed
  entrance on the east side.
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medresearch as mr
from mk_medresearch import Cell

b = Building('gonda_neuroscience_and_genetics_research_center', osm='way/422876569')
mk.setup()
mr.define_brick_materials()
import sitekit
sitekit.export_compat()

P = mk.osm_poly(b)
Z0 = mk.ground_drop(b)
print('GONDA ground_drop', Z0, 'E entry', round(mk.ground_at(b, -53.0, -387.1), 2),
      'W', round(mk.ground_at(b, -82, -400), 2), 'S', round(mk.ground_at(b, -65, -432), 2))

NX, NY = 0.9926, -0.1215            # east-pointing normal of the long walls
WEST = mr.clip_plane(P, NX, NY, -15.95, keep_le=True)
EAST = mr.clip_plane(P, NX, NY, -15.95, keep_le=False)

GL = 'glass_dark'
GROUND_E = mk.storefront(glass='glass_curtain', frame='alum_dark', mull=2.0, head=4.2, wall='precast')
LAB = mr.brick_lab('brick', 5.0, 5.05, 6, bay=3.4, win_w=2.2, sill=1.0, head=3.6, glass=GL,
                   ground=mk.punched('brick', [(0.9, 3.9)], bay=3.4, win_w=2.4, glass=GL, sill_mat='precast'))
LAB_E = mr.brick_lab('brick', 5.0, 5.05, 6, bay=3.4, win_w=2.2, sill=1.0, head=3.6, glass=GL, ground=GROUND_E)
# taller part above the lab floors: diaper-patterned brick band with louvred plant openings
TOP = mk.stack([(37.6, 'mr_brick_diaper'),
                (99, mk.punched('brick', [(38.4, 44.0)], bay=4.0, win_w=2.8, margin=1.5, glass='mech', recess=0.3))])


@mr.edgefn
def west_skin(i, fr, L):
    return mk.stack([(35.3, LAB), (99, TOP)])


@mr.edgefn
def east_skin(i, fr, L):
    return LAB_E if mr.facing(fr) == 'E' else LAB


cells = [
    Cell('west', WEST, 45.5, skin=west_skin, parapet=1.2, pmat='brick', coping='precast'),
    Cell('east', EAST, 35.3, skin=east_skin, parapet=1.2, pmat='brick', coping='precast'),
]
mr.massing(b, cells, Z0)

# rooftop plant on the lower east roof (lidar 41-44 m spots) and stacks on the high roof
mk.penthouse(b, mk.orect(-62.0, -382.0, 6.0, 6.0, 97), 35.3, 6.0, mat='mech')
mk.penthouse(b, mk.orect(-64.0, -411.0, 8.0, 6.0, 97), 35.3, 5.5, mat='mech')
for (x, y) in [(-76.0, -380.0), (-74.0, -398.0), (-71.0, -416.0)]:
    mr.roof_unit(b, x, y, 3.0, 3.0, 45.5, h=1.3, mat='mech', ang=97)

# east entrance: canopy and forecourt
fr_e = Frame((-58.5, -432.3), (-51.6, -375.9))
u_door = 45.5
mk.canopy(b.B, fr_e, u_door - 6.0, u_door + 6.0, 4.4, 3.0, mat='precast', posts=[u_door - 5.5, u_door + 5.5])
c = fr_e.P(u_door, 0, 5.0)
mk.plaza(b, mk.orect(c.x, c.y, 16.0, 10.0, 97))

mk.passages(b)
print(b.summary())
