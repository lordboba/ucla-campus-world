"""Public Affairs Building (UCLA Luskin School of Public Affairs), 337 Charles E. Young Drive East.
Risley & Gould, 1958 (Wikidata Q105397154: 7 storeys). OSM way/422876627.

What makes it recognisable (Commons photo, data/arch/public_affairs_building/refs/notes.json):
- a long north-south slab of seven storeys with slender white concrete fins running the full height
  at a regular bay; between them each storey is a band of pale tan stack-bond brick (spandrel) and a
  band of dark metal sun-grilles (vertical bars) in front of the windows, two grille panels per bay;
- a lower two-storey south block in the same fins / tan brick / grilles;
- the entrance at the south end of the slab's east face, under a thick cantilevered concrete canopy
  (tapered fascia) with a glazed lobby behind;
- flat roof with a thin white fascia and a rooftop mechanical penthouse.

Heights from LIDAR (data/procgen/massing/public_affairs_building.json): slab roof 24.1 (fascia to
25.2), penthouse 27.8, north stair tower 24.0, south block 8.7-10.2. Estimated: storey heights
(ground 4.5 m, then six of ~3.3 m), fin spacing 4.6 m (from the photo), the west and south faces
(not photographed: assumed the same skin), the small west and north projections (stair/entry: tan
brick), the light-well the LIDAR shows at (446, 412) (not modelled).
"""

from ucla_arch import *
from ucla_arch import geom, materials, textures
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism, box
import numpy as np
import modernkit as mk

b = Building('public_affairs_building', osm='way/422876627')
mk.setup()
B, G = b.B, b.G
Z0 = mk.ground_drop(b)


def _grille():
    """Dark metal sun-grille: vertical bars 0.12 m apart over a dark void."""
    def make():
        W, H = 64, 64
        U, V = textures.uv_grid(W, H, 0.24, 0.24)
        bar = (U % 0.12) < 0.055
        col = np.where(bar[..., None], np.array((0.50, 0.51, 0.52)), np.array((0.10, 0.11, 0.12)))
        hgt = np.where(bar, 1.0, 0.0)
        return {'color': col, 'normal': textures.normal_from_height(hgt, 4.0)}
    return make


materials.define('pab_grille', texture=_grille(), tile=(0.24, 0.24), rough=0.5, metal=0.4, nstrength=1.0)
materials.define('pab_brick', texture=mk._brick_tex([(0.86, 0.75, 0.56), (0.82, 0.71, 0.52), (0.89, 0.78, 0.60), (0.80, 0.69, 0.51)],
                                                    seed=17, mortar_col=(0.78, 0.74, 0.66)), tile=(2.032, 1.2192), rough=0.9, nstrength=1.0)
FIN = 'precast'

SLAB = [(429.1, 362.6), (460.5, 362.6), (460.3, 437.5), (449.6, 437.5), (439.5, 437.5), (429.0, 437.4), (429.1, 404.5),
        (429.2, 389.2)]
SOUTH = [(420.3, 317.7), (433.7, 317.6), (433.7, 314.2), (440.5, 314.2), (440.5, 317.8), (466.1, 317.7), (466.0, 343.1),
         (472.4, 343.1), (472.4, 356.5), (452.8, 356.5), (452.8, 362.6), (433.2, 362.6), (433.2, 356.4), (420.3, 356.3)]
WEST_PROJ = mk.rect(421.4, 429.15, 389.2, 404.5)
NORTH_TWR = mk.rect(439.5, 449.6, 437.45, 445.9)
LOBBY = [(452.8, 356.5), (460.5, 356.5), (460.5, 362.6), (452.8, 362.6)]

ROOF, SOUTH_H = 24.1, 9.0
G0 = 4.5
SLAB_FLOORS = [G0 + 3.27 * k for k in range(7)]                 # 4.5 .. 24.1


def screen_skin(floor_lines, bay=4.6, spand=1.05, top=None):
    """Fins every `bay`; per storey a tan-brick spandrel band then a recessed grille band."""
    def skin(acc, fr, u0, u1, v0, v1):
        if u1 - u0 < 3.0:
            shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=0.0, mat='pab_brick')
            return
        # ground storey: tan brick with glazing between the fins
        g1 = min(v1, floor_lines[0])
        mk.ribbon('pab_brick', [(max(v0, 0.0) + 0.4, g1 - 0.7)], glass='glass_dark', recess=0.15, mull=1.15,
                  margin=0.3)(acc, fr, u0, u1, v0, g1)
        zs = [z for z in floor_lines if z < v1 - 0.3]
        for k, z in enumerate(zs):
            zt = zs[k + 1] if k + 1 < len(zs) else v1
            shape(acc, fr, rect_pts(u0, u1, z, z + spand), w0=0.0, mat='pab_brick')
            # grille plane slightly in front of dark glass
            shape(acc, fr, rect_pts(u0, u1, z + spand, zt), w0=-0.35, mat='glass_dark', ao=0.7)
            shape(acc, fr, rect_pts(u0, u1, z + spand, zt), w0=-0.12, mat='pab_grille')
            p = [fr.P(u0, zt, 0), fr.P(u1, zt, 0), fr.P(u1, zt, -0.35), fr.P(u0, zt, -0.35)]
            acc.oface([tuple(q) for q in p], 'pab_brick', (0, 0, -1), geom.AO_SOFFIT)
        mk.fins(acc, fr, u0 + 0.2, u1 - 0.2, v0, v1 + 0.45, bay, 0.55, 0.3, FIN, w0=-0.1)
        if len(zs):
            n = max(1, int(round((u1 - u0 - 0.4) / bay)))
            for k in range(n):                       # thin divider between the two grille panels of a bay
                uu = u0 + 0.2 + (u1 - u0 - 0.4) * (k + 0.5) / n
                fbox(acc, fr, uu - 0.04, uu + 0.04, zs[0], v1, -0.02, -0.14, 'alum')
    return skin


# the slab: fins + grilles on all four faces; the roof fascia
mk.volume(b, SLAB, Z0, ROOF, skin=screen_skin(SLAB_FLOORS), parapet=0.0, cap=(0.9, 0.35, 'panel_white'))
# south block: two storeys in the same skin
mk.volume(b, SOUTH, Z0, SOUTH_H, skin=screen_skin([G0]), parapet=0.0, cap=(0.7, 0.3, 'panel_white'))
# west entry projection and north stair tower: plain tan brick
mk.volume(b, WEST_PROJ, Z0, 4.8, skin=mk.storefront(glass='glass_curtain', head=3.4, wall='pab_brick'),
          parapet=0.0, cap=(0.4, 0.3, 'panel_white'))
mk.volume(b, NORTH_TWR, Z0, ROOF, skin='pab_brick', parapet=0.0, cap=(0.9, 0.2, 'panel_white'))
# glazed lobby under the canopy
mk.volume(b, LOBBY, Z0, G0, skin=mk.storefront(glass='glass_curtain', head=3.2, wall='pab_brick'),
          parapet=0.0)

# rooftop penthouse (LIDAR 27.8 at 444-449 x 393-405) and a smaller unit
mk.penthouse(b, mk.rect(443.5, 449.2, 392.5, 405.5), ROOF + 0.9, 2.8, mat='mech_tan')
mk.penthouse(b, mk.rect(436.0, 440.0, 415.0, 420.0), ROOF + 0.9, 1.6)

# the entrance canopy: thick cantilevered slab with a tapered fascia, off the slab's east face
FE = Frame((460.5, 356.0), (460.5, 372.0))       # +w east
L = FE.L
fbox(B, FE, 0.0, L, 3.9, 4.25, 8.5, 0.0, 'soffit')
fbox(B, FE, -0.2, L + 0.2, 4.25, 5.3, 8.7, 8.2, 'concrete')        # fascia
fbox(B, FE, -0.2, 0.2, 4.25, 5.3, 8.7, 0.0, 'concrete')
fbox(B, FE, L - 0.2, L + 0.2, 4.25, 5.3, 8.7, 0.0, 'concrete')
p = [FE.P(0, 5.3, 0), FE.P(L, 5.3, 0), FE.P(L, 5.3, 8.7), FE.P(0, 5.3, 8.7)]
B.oface([tuple(q) for q in p], 'flatroof', (0, 0, 1))
mk.pilotis(B, FE, [3.0], 0.0, 3.9, size=0.45, w=7.0, mat='concrete')
mk.plaza(b, mk.rect(460.5, 470.0, 356.0, 372.0), z=0.05, mat='concrete')
# low planter wall in front of the lobby
fbox(G, Frame((452.8, 356.0), (460.5, 356.0)), -6.0, 7.7, -0.3, 0.6, 2.5, 1.9, 'concrete')

b.summary()
print('tris', mk.tri_count(B), mk.tri_count(G))
