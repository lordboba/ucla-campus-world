"""California NanoSystems Institute (CNSI), UCLA (570 Westwood Plaza; Rafael Vinoly Architects,
opened 2007) as a ucla_arch spec. OSM relation/13007994.

The building stands over the top deck of a parking structure: two lab wings (west and east) of
grey metal-panel bands with continuous ribbon windows, a recessed louvred mechanical band between
the two office storeys, a ribbed metal plant screen on top, and red-brick stair towers at the
corners; the middle between the wings is an open court on the parking deck under elevated blocks
with a large flat cream panel soffit, crossed at several levels by steel bridges and stairs (dark
grey sides, rust-orange undersides). The west wing is lifted one storey above the deck between its
brick corner towers. Below the deck the parking structure shows precast frames with square-grid
concrete lattice screens.

Sources: Commons photos (data/arch/california_nanosystems_institute/refs/notes.json): the west
face from the parking deck (bands, brick end towers, lifted block), the court with the bridges
(three photos), the lattice screens and soffit, the east-side entry walk. Heights: lidar summary
data/procgen/massing/california_nanosystems_institute.json (wing roofs 19.2 m with screens to
22 m, middle blocks 18.4 m and 14.7 m, open court down to the deck at -0.6 m, brick towers 22-25 m)
and the game terrain (the parking structure falls ~11.7 m below the east plaza level).
Known: the parts listed above, their colours and band order (west face). Estimated: band heights
(scaled from one photo), the soffit height (9.5 m), bridge count and exact routes, the east and
north/south elevations (taken to match the west wing), the deck level, the lobby glazing.
"""

import math

import numpy as np
from mathutils import Vector

from ucla_arch import *
from ucla_arch import geom, materials, textures
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism
import modernkit as mk
import mk_medresearch as mr
from mk_medresearch import Cell, clip_rect

b = Building('california_nanosystems_institute', osm='relation/13007994')
mk.setup()
import sitekit
sitekit.export_compat()
B, G = b.B, b.G


# ------------------------------------------------------------------------------------ materials
def _lattice():
    """Square-grid concrete breeze-block screen: cream concrete, dark square openings (0.3 m)."""
    W = H = 256
    U, V = textures.uv_grid(W, H, 1.2, 1.2)
    n = textures.vnoise(W, H, 8, 8, 3, 61)
    fu, fv = np.mod(U, 0.3) / 0.3, np.mod(V, 0.3) / 0.3
    hole = (fu > 0.22) & (fu < 0.86) & (fv > 0.22) & (fv < 0.86)
    col = np.array((0.80, 0.77, 0.70))[None, None, :] * (0.92 + 0.12 * n)[..., None]
    col = np.where(hole[..., None], np.array((0.10, 0.10, 0.10))[None, None, :], col)
    return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(np.where(hole, 0.0, 1.0), 4.0)}


materials.define('cnsi_lattice', texture=_lattice, tile=(1.2, 1.2), rough=0.9, nstrength=1.0)
materials.define('cnsi_steel', color=(0.20, 0.21, 0.22), rough=0.5, metal=0.5)
materials.define('cnsi_rust', color=(0.62, 0.30, 0.13), rough=0.55, metal=0.2)
materials.define('cnsi_rail', color=(0.55, 0.56, 0.57), rough=0.4, metal=0.6)

P = mk.osm_poly(b)
Z0 = mk.ground_drop(b)
DECK = -0.6
print('CNSI ground_drop', Z0, 'E entry', round(mk.ground_at(b, 135.1, -319.2), 2),
      'court', round(mk.ground_at(b, 98, -326), 2), 'W', round(mk.ground_at(b, 56.7, -326), 2))

PANEL, GL, BRICK = 'panel_grey', 'glass_curtain', 'brick'


# ------------------------------------------------------------------------------------ skins
def recessed(mat, depth=0.6, lip='panel_grey'):
    """A band set back `depth` behind the wall line (the louvred mechanical floor)."""
    def skin(acc, fr, u0, u1, v0, v1):
        shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=-depth, mat=mat, ao=0.8)
        fbox(acc, fr, u0, u1, v0, v0 + 0.02, 0.0, -depth, lip)
        fbox(acc, fr, u0, u1, v1 - 0.02, v1, 0.0, -depth, lip)
    return skin


def wing_skin(zb):
    """West-face band order (bottom of block zb): panel, ribbon, panel, recessed louvres, panel,
    ribbon, panel up to the roof (19.2)."""
    return mk.stack([
        (zb + 6.0, mk.ribbon(PANEL, [(zb + 2.2, zb + 4.2)], glass=GL, recess=0.15, mull=1.8, margin=0.3)),
        (zb + 9.0, recessed('mech', 0.7)),
        (99, mk.ribbon(PANEL, [(zb + 10.6, zb + 12.6)], glass=GL, recess=0.15, mull=1.8, margin=0.3)),
    ])


WING = wing_skin(4.5)
EAST = mk.stack([(4.5, mk.storefront(glass=GL, frame='alum_dark', mull=1.8, recess=1.2, wall=PANEL)), (99, WING)])
MID = mk.ribbon(PANEL, [(11.4, 13.4), (15.2, 17.2)], glass=GL, recess=0.15, mull=1.8, margin=0.3)
MID_LOW = mk.ribbon(PANEL, [(11.4, 13.4)], glass=GL, recess=0.15, mull=1.8, margin=0.3)
PLINTH = mk.grid('concrete', [DECK, DECK - 3.0, DECK - 6.0, DECK - 9.0], bay=7.5, pier=0.6, spandrel=0.5,
                 depth=0.35, glass='cnsi_lattice')

TOWERS = [  # (name, x0, x1, y0, y1, top)
    ('t_nw', 55.0, 60.6, -296.4, -290.0, 22.5), ('t_sw', 55.0, 60.3, -363.0, -357.0, 22.5),
    ('t_ne', 131.1, 136.0, -296.8, -290.0, 22.5), ('t_se', 131.4, 136.0, -363.0, -355.5, 22.5),
    ('t_n1', 79.0, 85.0, -296.4, -290.0, 22.0), ('t_n2', 106.5, 112.2, -296.4, -290.0, 25.0),
    ('t_s1', 79.6, 85.0, -363.0, -357.0, 22.0), ('t_s2', 106.5, 112.2, -363.0, -356.9, 25.0),
]


@mr.edgefn
def plinth_skin(i, fr, L):
    q = fr.P(L / 2, 0, -0.5)
    for (_, x0, x1, y0, y1, _t) in TOWERS:
        if x0 <= q.x <= x1 and y0 <= q.y <= y1:
            return BRICK
    return PLINTH


cells = [Cell('plinth', P, DECK, skin=plinth_skin, roof_mat='concrete')]
for (nm, x0, x1, y0, y1, top) in TOWERS:
    cells.append(Cell(nm, clip_rect(P, x0, x1, y0, y1), top, skin=BRICK, z0=DECK, cap=(0.25, 0.1, 'precast'), soffit=None))
cells += [
    # west wing: lifted between its brick towers, a glass lobby set well back underneath
    Cell('w_wing', clip_rect(P, 55.0, 84.0, -357.0, -296.4), 19.2, skin=WING, z0=4.5, parapet=0.4, pmat=PANEL),
    Cell('w_lobby', mk.rect(66.0, 82.0, -349.0, -304.0), 4.45, skin=mk.storefront(glass=GL, frame='alum_dark', mull=2.0),
         z0=DECK, roof=False, soffit=None),
    # east wing on the plaza level, glazed ground floor under the block
    Cell('e_wing', clip_rect(P, 111.0, 136.0, -356.9, -296.0), 19.2, skin=EAST, z0=DECK, parapet=0.4, pmat=PANEL),
    # elevated blocks over the court (soffit 9.5 m)
    Cell('n_block', clip_rect(P, 84.0, 111.0, -313.0, -296.4), 18.4, skin=MID, z0=9.5, parapet=0.4, pmat=PANEL),
    Cell('n_bar', clip_rect(P, 84.0, 111.0, -318.0, -313.0), 14.7, skin=MID_LOW, z0=9.5, parapet=1.0, pmat=PANEL),
    Cell('s_block', clip_rect(P, 84.0, 111.0, -357.0, -346.0), 18.4, skin=MID, z0=9.5, parapet=0.4, pmat=PANEL),
    Cell('s_bar', clip_rect(P, 84.0, 111.0, -346.0, -335.0), 14.7, skin=MID_LOW, z0=9.5, parapet=1.0, pmat=PANEL),
    Cell('n_proj', clip_rect(P, 85.0, 106.5, -296.4, -290.0), 14.7, skin=MID_LOW, z0=9.5, parapet=0.6, pmat=PANEL),
    Cell('s_proj', clip_rect(P, 85.0, 106.5, -363.0, -357.0), 14.7, skin=MID_LOW, z0=9.5, parapet=0.6, pmat=PANEL),
]
runs = mr.massing(b, cells, Z0)

# ribbed metal plant screens on the wing roofs (lidar 21-22 m)
mk.penthouse(b, clip_rect(P, 56.7, 72.0, -357.0, -296.4), 19.2, 2.8, mat='mech')
mk.penthouse(b, mk.rect(125.0, 135.2, -355.5, -296.8), 19.2, 2.8, mat='mech')
mk.penthouse(b, mk.rect(111.0, 117.5, -347.0, -306.0), 19.2, 2.8, mat='mech')
mk.penthouse(b, mk.rect(76.0, 82.0, -340.0, -312.0), 19.2, 2.0, mat='mech')


# ------------------------------------------------------------------------------------ bridges
def bridge_beam(p0, p1, w=2.4, d=1.1, rail=1.1):
    """A steel bridge / ramp girder from p0 to p1 (deck centreline points, xyz): dark side
    girders, rust-orange underside, aluminium handrails, walkable deck recorded."""
    a, c = Vector(p0), Vector(p1)
    t = Vector((c.x - a.x, c.y - a.y, 0)).normalized()
    s = Vector((-t.y, t.x, 0)) * (w / 2)
    dz = Vector((0, 0, d))
    corners = [a - s, a + s, c + s, c - s]
    top = [tuple(q) for q in corners]
    bot = [tuple(q - dz) for q in corners]
    B.oface(top, 'concrete', (0, 0, 1))
    B.oface(bot, 'cnsi_rust', (0, 0, -1), mk.AO_SOFFIT)
    # long sides
    for (q0, q1, sgn) in ((corners[0], corners[3], -1), (corners[1], corners[2], 1)):
        n = (s.normalized() * sgn)
        B.oface([tuple(q0 - dz), tuple(q1 - dz), tuple(q1 + Vector((0, 0, 0.25))), tuple(q0 + Vector((0, 0, 0.25)))],
                'cnsi_steel', tuple(n))
        B.oface([tuple(q0 + Vector((0, 0, rail))), tuple(q1 + Vector((0, 0, rail))),
                 tuple(q1 + Vector((0, 0, rail - 0.06))), tuple(q0 + Vector((0, 0, rail - 0.06)))], 'cnsi_rail', tuple(n))
        B.oface([tuple(q0 + Vector((0, 0, rail))), tuple(q1 + Vector((0, 0, rail))),
                 tuple(q1 + Vector((0, 0, rail - 0.06))), tuple(q0 + Vector((0, 0, rail - 0.06)))], 'cnsi_rail', tuple(-n))
    xs = [q.x for q in corners]; ys = [q.y for q in corners]
    axis = 'x' if abs(t.x) >= abs(t.y) else 'y'
    b.ramp(min(xs), max(xs), min(ys), max(ys), axis, a.x if axis == 'x' else a.y, a.z,
           c.x if axis == 'x' else c.y, c.z)


XW, XE = 84.0, 111.0
for (p0, p1) in [
        ((XW, -333.0, 4.5), (XE, -321.0, 9.0)),      # crossing ramps between the wings
        ((XW, -320.0, 9.0), (XE, -332.5, 4.5)),
        ((XW, -327.0, 13.5), (XE, -326.0, 13.5)),    # top-level straight bridge
        ((XW, -341.0, 4.5), (XE, -339.0, 4.5)),      # first-floor link under the south block
        ((XW, -301.0, 4.5), (XE, -309.0, 4.5)),      # under the north block
        ((92.0, -334.0, DECK + 0.05), (104.0, -320.0, 4.5)),   # stair up from the deck
]:
    bridge_beam(p0, p1)

# slim steel columns under the lifted blocks and the west wing
for (x, y) in [(90.0, -312.0), (105.0, -312.0), (90.0, -346.5), (105.0, -346.5), (97.5, -297.0), (97.5, -356.0)]:
    prism(B, geom.ngon(x, y, 0.25, 8), DECK, 9.5, 'cnsi_steel', top=False)
fr_w = Frame((56.7, -297.0), (56.7, -361.9))
mk.pilotis(B, fr_w, [16.0, 32.0, 48.0], DECK, 4.5, size=0.7, w=-1.5, mat='concrete')

# east forecourt on Westwood Plaza level
mk.plaza(b, [(135.3, -352.0), (142.0, -352.0), (142.0, -300.0), (135.3, -300.0)])
b.ramp(84.0, 111.0, -357.0, -296.4, 'x', 84.0, DECK, 111.0, DECK)   # the court deck

print(b.summary())

# courtyard open to the sky: tell the game collider (modernkit.manifest_extra)
mk.manifest_extra(b, holes=mk.osm_holes(b))
