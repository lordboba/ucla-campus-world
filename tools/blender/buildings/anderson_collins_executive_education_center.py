"""Collins Center for Executive Education, UCLA Anderson School of Management (Pei Cobb Freed &
Partners, 1995): the west building of the complex, OSM way/422876536.

Known (Commons photo 2008; lidar data/procgen/massing/collins_executive_education_center.json):
flat roof 18.0 m above its ground (142.4 m, like Mullin and Rosenfeld; OSM's 25.1 m is not used);
rose-red brick striped with buff stone bands; curved (drum-like) fronts on the north and south-east;
a recessed entry under a stone lintel lettered with the centre's name on the east side; a narrow
full-height glazed slot on a corner.
Critic round (silhouette from the 2008 photo): a lower three-storey curved drum over the whole OSM
outline (to A 17.0, lidar 9.6-10.7 m strip on the north), with the entry at its foot on the east,
and a sharp-cornered rectangular block (24 x 20 m, flat stone-coped parapet to A 23.7) rising behind
it, flush with the straight west front and inset from the curved faces; a 1.5 m full-height glazed
slot at the block's south-east corner on the entry front separates a narrow brick pier.
Estimated: the block's size and position (lidar main roof part 601 m2 at 18.0 m), which corner the
slot is on, storey heights, windows.
"""
from ucla_arch import *
import modernkit as mk
import mk_anderson as an
from ucla_arch.geom import Frame, shape, rect_pts, fbox

b = Building('anderson_collins_executive_education_center', osm='way/422876536')
an.setup()

P = mk.osm_poly(b)
floors = an.floor_lines(b, an.A_LOW_TOP - 0.2)
drum_top = an.lz(b, an.A_GROUND + 11.0)
an.hall(b, P, floors, drum_top, skirt=0, court=False, entry_pts=[(-25.45, 280.1)], paired=lambda i, p0, p1: True,
        bay=7.0)
blk = mk.orect(-45.4, 279.5, 24.0, 20.0, 78.9)
eave = an.lz(b, an.A_LOW_TOP) - 1.2
an.hall(b, blk, floors, eave, z0=drum_top, skirt=0, parapet=1.2, court=False, paired=lambda i, p0, p1: True,
        win_floors=None, bay=7.0)
# full-height glazed slot at the block's south-east corner (east = entry front), mullioned
fr = Frame(blk[0], blk[1])
shape(b.B, fr, rect_pts(1.2, 2.7, drum_top, eave + 1.2), w0=0.04, mat='glass_dark')
for v in range(1, int((eave + 1.2 - drum_top) / 1.9) + 1):
    fbox(b.B, fr, 1.2, 2.7, drum_top + v * 1.9 - 0.05, drum_top + v * 1.9 + 0.05, 0.1, 0.0, an.FRAME)
for u in (1.2, 2.7):
    fbox(b.B, fr, u - 0.05, u + 0.05, drum_top, eave + 1.2, 0.12, 0.0, an.FRAME)
print(b.summary())
