"""Moore Hall (George W. Kelham, built 1930; refurbished in the 1950s by Kemper Nomland and in 1993 by
Robert Englekirk & Associates), home of the School of Education & Information Studies. One of the
original Romanesque Revival buildings, directly south of Powell Library beside Bruin Walk, Kerckhoff
Hall and Ackerman Union (Wikipedia). OSM way/422876599; the OSM centroid (34.07042, -118.44268)
matches Wikidata's coordinates (34.07043, -118.44265) for Moore Hall, so the placement is right.

Plan (OSM): an E/comb plan: a north-south spine (18 m deep, 74 m long) on the east, two wings to the
west enclosing a courtyard ~2.4 m below the east grade, small lower pavilions at the wings' west
ends, a shallow central projection with the east entrance.

What makes it recognisable (Commons photos, data/arch/moore_hall/refs/notes.json): red brick; a
banded brick-and-stone ground storey; a terracotta ornament band; rectangular multi-pane second-floor
windows; round-arched third-floor windows with alternating brick and stone voussoirs; an arched corbel
table under the eaves cornice; low hipped Mission-tile roofs. The courtyard front: a broad brick stair
up to the central west door; the south wing's courtyard face carries a two-storey arched loggia.

Heights: LIDAR (data/procgen/massing/moore_hall.json): eave layer ~16.7, ridges 19.3-19.8, the
south-west pavilion 13.2. Register heights are estimated from the photos with the kit's proportions.
Not photographed: the east and north/south outer faces (the standard elevation is used).
"""

from ucla_arch import *
from ucla_arch import geom, materials
from ucla_arch.geom import Frame, fbox
import modernkit as mk

b = Building('moore_hall', osm='way/422876599')
mk.setup()
Z0 = mk.ground_drop(b)
materials.define('moore_banded', texture='banded', tile=(2.0, 1.1), rough=0.88, nstrength=1.4)

BAND, ORN0, ORN1, UP0 = 4.3, 4.45, 5.15, 5.35
FRIEZE, CORN, EAVE, PITCH = 15.5, 15.95, 16.1, 0.40
WIN2 = Win(1.6, 6.1, 8.7, kind='rect', sill=True, mullions=False)
WIN3 = Win(1.7, 9.9, 13.5, hood=True, sill=True, d=0.3, mullions=False, seg=6)
WIN1 = Win(1.6, 1.0, 3.5, kind='rect', sill=False, mullions=False)


def elev(door=None, upper_extra=(), up_per_bay=(WIN2, WIN3), base_per_bay=(WIN1,), cornice=True):
    regs = [Wall(Z0, BAND, 'moore_banded', per_bay=list(base_per_bay), extra=[door] if door else []),
            Course(BAND, ORN0, proj=0.1), Ornament(ORN0, ORN1), Course(ORN1, UP0, proj=0.1),
            Wall(UP0, FRIEZE - 0.75 if cornice else FRIEZE, 'brick', per_bay=list(up_per_bay), extra=list(upper_extra))]
    if cornice:
        # the arched corbel table as the kit's blind-arcade terracotta texture (geometry corbels cost
        # ~12k triangles here), under a plain stone cornice
        regs += [Ornament(FRIEZE - 0.75, FRIEZE), Cornice(FRIEZE, CORN, corbels=False)]
    return regs


# edges (see `arch footprint way/422876599`): 9 = spine's courtyard face (west), 10 = south wing's
# courtyard face (north), 8 = north wing's courtyard face (south), 21/22 = east projection,
# 3-7 / 11-15 = west pavilions
PAV = {4, 5, 6, 12, 13, 14}


def regs_for(e):
    i = e['i']
    if i == 9:       # spine courtyard face: central door at the head of the stair
        return elev(door=Door(e['length'] / 2, w=2.4, v1=3.9 + 0.0, kind='rect'))
    if i == 10:      # south wing courtyard face: two-storey arched loggia on the upper floors
        L = e['length']
        n = 5
        arches = [Win(2.6, UP0 + 0.7, 13.6, u=2.6 + (L - 5.2) * (k + 0.5) / n, fill='dark', d=1.6, hood=True)
                  for k in range(n)]
        return elev(up_per_bay=(), upper_extra=arches)
    if i == 21:      # east entrance projection
        return elev(door=Door(e['length'] - 1.6, w=2.4, kind='arch'))
    if i in PAV:
        return [Wall(Z0, BAND, 'banded', per_bay=[WIN1]), Course(BAND, ORN0, proj=0.1),
                Wall(ORN0, 12.0, 'brick', per_bay=[Win(1.5, 6.1, 10.4, hood=True, sill=True, d=0.3)]),
                Cornice(11.5, 11.95, corbels=False)]
    return elev()


b.wrap(regs_for, bay=4.3)
# the wings' west walls behind the lower pavilions, above the pavilion roofs
for p0, p1 in (((97.7, -38.1), (97.75, -45.1)), ((97.4, -82.8), (97.3, -89.5))):
    facade(b, b.frame(p0, p1), [Wall(11.3, FRIEZE - 0.75, 'brick'), Ornament(FRIEZE - 0.75, FRIEZE),
                                Cornice(FRIEZE, CORN, corbels=False)], ends=('concave', 'concave'))

# roofs: main E plan at one eave; the west pavilions lower
P = mk.osm_poly(b)
SPINE = mk.rect(120.5, 138.5, -100.85, -26.75)
NWING = mk.rect(97.7, 120.5, -50.55, -32.6)
SWING = mk.rect(97.3, 120.5, -95.0, -77.2)
EPROJ = mk.rect(138.5, 140.05, -71.4, -56.0)
NPAV = mk.rect(94.7, 97.7, -45.1, -38.1)
SPAV = mk.rect(94.45, 97.3, -89.5, -82.8)
b.roof(EAVE, PITCH, kind='hip', poly=[SPINE, NWING, SWING], over=0.45, adjoining=[EPROJ])
b.roof(EAVE, PITCH, kind='hip', poly=[EPROJ], over=0.45, adjoining=[SPINE])
for pv in (NPAV, SPAV):
    b.roof(11.95, PITCH, kind='hip', poly=[pv], over=0.35, adjoining=[NWING, SWING])

# loggia columns in front of the arch piers' line are implied by the arches; add slender columns
# inside each arch (paired-light look of the photo)
FR10 = Frame((120.7, -77.1), (97.4, -77.3))
L10 = FR10.L
for k in range(5):
    u = 2.6 + (L10 - 5.2) * (k + 0.5) / 5
    p = FR10.P(u, 0, -0.5)
    b.column(p.x, p.y, UP0 + 0.7, 11.6, r=0.17)

# courtyard stair up to the west door (courtyard ~ -2.4 below the east grade)
g_court = mk.ground_at(b, 110.0, -63.8)
FR9 = Frame((120.6, -50.5), (120.7, -77.1))      # +w west
mid = FR9.L / 2
mk.stair_steps(b, FR9, mid - 2.6, mid + 2.6, 0.0, 6.0, g_court, 0.0, mat='brick')
for s in (-1, 1):
    fbox(b.G, FR9, mid + s * 2.6 - 0.3, mid + s * 2.6 + 0.3, g_court - 0.3, 0.9, 6.0, 0.0, 'stone')
mk.plaza(b, mk.rect(98.0, 114.5, -76.0, -51.5), z=g_court + 0.03, mat='paving')

b.summary()
print('tris', mk.tri_count(b.B), mk.tri_count(b.G))
