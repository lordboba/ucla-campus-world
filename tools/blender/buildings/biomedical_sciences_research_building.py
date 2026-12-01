"""Biomedical Sciences Research Building (BSRB), UCLA, 615 Charles E. Young Drive South.

In OSM this footprint is way/422876610, named "Orthopaedic Hospital Research Center" (alt/short
name OHRC; Wikidata Q105695287: 2007, Pelli Clarke Pelli Architects, 615 Charles E. Young Drive
South). No building is named "Biomedical Sciences Research Building" in client/public/world/
ucla.json; the BSRB's street address is 615 Charles E. Young Drive South, the same as this
footprint (the Orthopaedic Hospital Research Center is housed in it). The identification rests on
that shared address and is FAIR, not certain.

HONEST MASSING. No photograph was found on Wikimedia Commons (text search and a 150 m geosearch).
Labelled known / estimated:
- Known: footprint (a 120 x 47 m bar with a rounded west end and a long convex curve on the
  south-east; entrances on the north, the south and the west end per OSM); lidar
  (data/procgen/massing/orthopaedic_hospital_research_center.json): west half 24.7 m with a 28.5 m
  block and a ~32 m plant room, east half 23.7 m with a 19.8 m margin along the north and the
  curved south-east side, a single-storey (5 m) part at the south-west.
- Estimated: the campus red brick with precast string courses and punched lab windows; the curved
  south-east front as a glass curtain wall with grey spandrels (Pelli Clarke Pelli's lab buildings
  usually pair brick with curtain wall; not verified); storey heights (5.0 m ground + 4.6 m).
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medresearch as mr
from mk_medresearch import Cell, clip_rect

b = Building('biomedical_sciences_research_building', osm='way/422876610')
mk.setup()
import sitekit
sitekit.export_compat()

P = mk.osm_poly(b)
Z0 = mk.ground_drop(b)
print('BSRB ground_drop', Z0, 'N entry', round(mk.ground_at(b, 245.8, -384.3), 2), 'S entry',
      round(mk.ground_at(b, 245.7, -425.9), 2), 'W entry', round(mk.ground_at(b, 189.9, -400.4), 2))

GL = 'glass_dark'
PUNCH0 = mk.punched('brick', [(0.9, 4.0)], bay=3.4, win_w=2.4, glass=GL, sill_mat='precast')
STORE = mk.storefront(glass='glass_curtain', frame='alum_dark', head=4.4, wall='precast')
LAB = mr.brick_lab('brick', 5.0, 4.6, 5, bay=3.4, win_w=2.1, sill=1.0, head=3.5, glass=GL, ground=PUNCH0)
LAB_ENTRY = mr.brick_lab('brick', 5.0, 4.6, 5, bay=3.4, win_w=2.1, sill=1.0, head=3.5, glass=GL, ground=STORE)
CURTAIN = mk.stack([(5.0, STORE), (99, mk.curtain(glass='glass_curtain', frame='alum', mull=1.5, floor=4.6,
                                                    z_floor0=5.0, spandrel='panel_grey', spandrel_h=1.0))])
ENTRIES = [(245.8, -384.3), (245.7, -425.9), (189.9, -400.4)]


def _near(fr, L, pt):
    p0 = fr.P(0, 0, 0)
    t = ((pt[0] - p0.x) * fr.d.x + (pt[1] - p0.y) * fr.d.y)
    q = fr.P(t, 0, 0)
    return -0.5 < t < L + 0.5 and ((q.x - pt[0]) ** 2 + (q.y - pt[1]) ** 2) ** 0.5 < 1.0


@mr.edgefn
def skin(i, fr, L):
    p = fr.P(L / 2, 0, 0)
    if p.x > 255.0 and fr.n.y < -0.1 or (p.x > 296.0 and fr.n.x > 0.3):   # the curved south-east front
        return CURTAIN
    if any(_near(fr, L, e) for e in ENTRIES):
        return LAB_ENTRY
    return LAB


PM = dict(parapet=1.0, pmat='brick', coping='precast')
cells = [
    Cell('sw_low', clip_rect(P, 180.0, 221.3, -440.0, -401.6), 5.0, skin=skin, **PM),
    Cell('w_n', clip_rect(P, 180.0, 221.3, -401.6, -370.0), 24.7, skin=skin, **PM),
    Cell('w', clip_rect(P, 221.3, 252.0, -440.0, -370.0), 24.7, skin=skin, **PM),
    Cell('w_block', clip_rect(P, 221.0, 241.0, -417.0, -390.0), 28.5, skin=skin, **PM),
    Cell('e', clip_rect(P, 252.0, 320.0, -440.0, -370.0), 19.8, skin=skin, **PM),
    Cell('e_core', clip_rect(P, 252.0, 296.0, -422.0, -386.0), 23.7, skin=skin, **PM),
]
mr.massing(b, cells, Z0)

mk.penthouse(b, mk.rect(209.0, 221.0, -404.0, -393.0), 24.7, 7.7, mat='mech')
mk.penthouse(b, mk.rect(258.0, 268.0, -398.0, -389.0), 23.7, 2.0, mat='mech')

# entrance canopies (north and south) + forecourts
fr_n = Frame((250.0, -384.3), (241.2, -384.3))
mk.canopy(b.B, fr_n, 0.5, 8.3, 4.6, 3.0, mat='alum_white', posts=[1.0, 7.8])
mk.plaza(b, [(240.0, -384.3), (251.0, -384.3), (251.0, -377.0), (240.0, -377.0)])
fr_s = Frame((241.3, -425.9), (250.3, -425.8))
mk.canopy(b.B, fr_s, 0.5, 8.5, 4.6, 3.0, mat='alum_white', posts=[1.0, 8.0])

mk.passages(b)
print(b.summary())
