"""MacDonald Medical Research Laboratories, UCLA (675 Charles E. Young Drive South; 1991;
Venturi, Rauch & Scott Brown per Wikidata Q107388055). OSM way/422876593.

MOSTLY HONEST MASSING. No photograph was found on Wikimedia Commons (text search and geosearch)
and there is no Wikipedia article. Labelled known / estimated:
- Known: footprint (a plain 30 x 63 m rectangle turned 2 degrees; entrance at the north-west
  corner per OSM); architect and year (Wikidata); lidar (data/procgen/massing/
  macdonald_medical_research_laboratory.json): the outer ring of the roof at 30.7 m (both ends
  ~8-10 m deep and a 3 m strip on the east), an inner roof at 33.4 m and a 20 x 38 m block at
  36.5 m along the west side, with a 39.7 m stack.
- Estimated: the campus red brick with precast string courses and a regular grid of punched lab
  windows (7 storeys: 4.6 m ground + six 4.3 m), a patterned (diaper) brick frieze below the
  parapet and patterned brick with louvres on the upper plant levels (Venturi Scott Brown's
  vocabulary, not verified for this building), a glazed north-west entrance.
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medresearch as mr
from mk_medresearch import Cell, clip_rect

b = Building('macdonald_medical_research_laboratory', osm='way/422876593')
mk.setup()
mr.define_brick_materials()
import sitekit
sitekit.export_compat()

P = mk.osm_poly(b)
Z0 = mk.ground_drop(b)
print('MACD ground_drop', Z0, 'NW entry', round(mk.ground_at(b, -26.0, -368.3), 2),
      'SE', round(mk.ground_at(b, 5.0, -429.0), 2))

GL = 'glass_dark'
FRIEZE = 26.9
LAB = mr.brick_lab('brick', 4.6, 4.3, 6, bay=3.3, win_w=2.0, sill=1.0, head=3.2, glass=GL,
                   ground=mk.punched('brick', [(0.9, 3.7)], bay=3.3, win_w=2.2, glass=GL, sill_mat='precast'))
LAB_N = mr.brick_lab('brick', 4.6, 4.3, 6, bay=3.3, win_w=2.0, sill=1.0, head=3.2, glass=GL,
                     ground=mk.split([(-10.0, mk.punched('brick', [(0.9, 3.7)], bay=3.3, win_w=2.2, glass=GL, sill_mat='precast')),
                                      (0, mk.storefront(glass='glass_curtain', frame='alum_dark', head=4.0, wall='precast'))]))
PLANT = mk.punched('mr_brick_diaper', [(31.6, 35.6)], bay=4.0, win_w=2.6, margin=1.5, glass='mech', recess=0.3)


def ring_skin(lab):
    return mk.stack([(FRIEZE, lab), (99, 'mr_brick_diaper')])


@mr.edgefn
def ring(i, fr, L):
    # the OSM entrance is at the west end of the north front
    return ring_skin(LAB_N) if mr.facing(fr) == 'N' else ring_skin(LAB)


@mr.edgefn
def upper(i, fr, L):
    return mk.stack([(FRIEZE, LAB), (30.7, 'mr_brick_diaper'), (99, PLANT)])


cells = [
    Cell('core', clip_rect(P, -30.0, -5.5, -419.0, -381.0), 36.5, skin=upper, parapet=0.8, pmat='brick', coping='precast'),
    Cell('mid_e', clip_rect(P, -5.5, 0.5, -422.0, -378.0), 33.4, skin=upper, parapet=0.8, pmat='brick', coping='precast'),
    Cell('mid_n', clip_rect(P, -30.0, -5.5, -381.0, -378.0), 33.4, skin=upper, parapet=0.8, pmat='brick', coping='precast'),
    Cell('mid_s', clip_rect(P, -30.0, -5.5, -422.0, -419.0), 33.4, skin=upper, parapet=0.8, pmat='brick', coping='precast'),
    Cell('ring_n', clip_rect(P, -30.0, 8.0, -378.0, -360.0), 30.7, skin=ring, parapet=1.0, pmat='mr_brick_diaper', coping='precast'),
    Cell('ring_s', clip_rect(P, -30.0, 8.0, -440.0, -422.0), 30.7, skin=ring, parapet=1.0, pmat='mr_brick_diaper', coping='precast'),
    Cell('ring_e', clip_rect(P, 0.5, 8.0, -422.0, -378.0), 30.7, skin=ring, parapet=1.0, pmat='mr_brick_diaper', coping='precast'),
]
mr.massing(b, cells, Z0)

# exhaust stack (39.7 m) and roof units
mk.penthouse(b, mk.rect(-11.5, -7.5, -411.8, -403.2), 36.5, 3.2, mat='mech')
for (x, y) in [(-12.0, -375.0), (-4.0, -374.0), (-14.0, -425.5), (-20.0, -425.5)]:
    mr.roof_unit(b, x, y, 3.0, 2.5, 30.7, h=1.6, mat='mech')

# entrance canopy + forecourt at the north-west corner
fr_n = Frame((3.2, -367.2), (-27.2, -368.3))
mk.canopy(b.B, fr_n, 20.5, 30.0, 4.0, 2.8, mat='precast', posts=[21.0])
mk.plaza(b, [(-28.0, -368.2), (-15.0, -367.8), (-15.0, -361.0), (-28.0, -361.4)])

mk.passages(b)
print(b.summary())
