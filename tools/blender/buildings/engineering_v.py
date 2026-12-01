"""Engineering V, UCLA Samueli School of Engineering (410 Westwood Plaza; houses Bioengineering and
Materials Science and Engineering, Wikipedia). OSM way/422876660.

Known from the Commons photo UCLA Engineering.JPG ("Engineering Five", the south entrance front,
address 410 Westwood Plaza over the doors): a projecting south entry bay between tall red-brick
piers banded with cast stone; four storeys of curtain glass behind a screen of light-grey horizontal
aluminium sunshade louvres on a framework of thin posts (solid louvre panels on the left, louvres
above the windows on the right), a deep louvred sunshade canopy at the roof line; a recessed glazed
ground-floor lobby with one round concrete column; a glazed corner to the right and a brick wing
with tall windows and cast-stone floor bands; brick and cast-stone benches on a paved forecourt with
brick bands. The brick west face toward Engineering VI is seen in the corner of Ucla-eng-vi.jpg
(plain banded brick, a lower ledge at its south end).
Heights from lidar (data/procgen/massing/engineering_v.json): east block 22.8 m, west block 19.0 m,
the south-west corner of the footprint at ~0 m (a deck over a lower storey: the ground falls ~5.7 m
to the south street). Estimated: storey heights (lobby 5.1 m on the low south side, then 4.7 m),
window counts on the faces without a photo (east, north, deck), the canopy depth, the lower storey
under the deck.
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism
import modernkit as mk
import mk_engineering as eng

b = Building('engineering_v', osm='way/422876660')
mk.setup()
eng.setup()
B, G = b.B, b.G
Z0 = mk.ground_drop(b)
BR = 'eng_brick_red'
LOBBY = -0.6                     # top of the south lobby storey (the south street is ~5.7 m lower)
FL = [LOBBY + 4.7 * k for k in range(5)]       # -0.6 4.1 8.8 13.5 18.2
ROOF_E, ROOF_W = 22.8, 19.0

EAST = [(15.9, -194.8), (36.9, -194.6), (36.9, -191.2), (41.3, -191.0), (39.9, -158.9), (42.6, -158.7),
        (44.2, -150.5), (17.0, -150.5), (17.0, -176.0), (15.9, -176.0)]
WEST = [(1.5, -176.0), (17.0, -176.0), (17.0, -150.5), (44.2, -150.5), (41.9, -149.2), (43.1, -143.4), (31.0, -143.4),
        (30.9, -137.1), (4.1, -137.2), (4.2, -143.7), (1.4, -143.7)]
DECK = [(1.6, -191.5), (15.9, -191.4), (15.9, -176.0), (1.5, -176.0)]


def noop(acc, fr, u0, u1, v0, v1):
    pass


wins = [(z + 0.9, z + 3.9) for z in FL]


def brick_tall(acc, fr, u0, u1, v0, v1):
    """Brick with one tall window per bay per storey and a cast-stone band at each floor line."""
    mk.punched(BR, [w for w in wins if w[0] > v0 + 0.5], bay=4.2, win_w=1.5, margin=1.2, glass='glass_blue',
               recess=0.25, sill_mat='eng_castst')(acc, fr, u0, u1, v0, v1)
    eng.bands(acc, fr, u0, u1, [z for z in FL if v0 + 0.5 < z < v1 - 0.5], h=0.35, proj=0.06)


def south_entry(acc, fr, u0, u1, v0, v1):
    """The photographed entry front: brick pier, louvre-screened curtain wall, glazed corner."""
    P0, P1, C0 = 2.2, 15.4, 15.4
    # brick pier (left), rising above the canopy
    fbox(acc, fr, 0.0, P0, v0, ROOF_E + 1.6, 0.5, 0.0, BR)
    for z in FL[1:]:
        fbox(acc, fr, -0.03, P0 + 0.03, z - 0.15, z + 0.15, 0.58, 0.0, 'eng_castst')
    shape(acc, fr, rect_pts(0.0, P0, v0, ROOF_E), w0=0.0, mat=BR)
    # lobby: recessed storefront, round column
    mk.storefront('glass_curtain', 'alum_dark', mull=1.9, head=LOBBY - v0, wall='alum_dark', recess=1.8)(
        acc, fr, P0, u1, v0, LOBBY)
    fbox(acc, fr, P0, u1, LOBBY - 0.6, LOBBY + 0.15, 0.15, -1.8, 'alum_white')
    mk.pilotis(acc, fr, [5.8], v0, LOBBY - 0.6, size=0.8, w=-0.6, mat='concrete', round_=True)
    # curtain wall behind the louvre screen
    mk.curtain('glass_blue', 'alum', mull=1.5, floor=4.7, z_floor0=LOBBY)(acc, fr, P0, P1, LOBBY, ROOF_E)
    # louvre screen 0.8 m out: solid on the left (u 2.2-6.2), above the windows on the right
    W = 0.8
    for k, z in enumerate(FL):
        top = min(z + 4.7, ROOF_E)
        shape(acc, fr, rect_pts(P0, 6.2, z + 0.4, top - 0.1), w0=W, mat='eng_louver')
        shape(acc, fr, rect_pts(6.2, P1, z + 2.9, top - 0.1), w0=W, mat='eng_louver')
        fbox(acc, fr, P0, P1, z - 0.06, z + 0.06, W + 0.05, 0.0, 'alum')
    for uu in [P0 + 0.1, 6.2, 8.5, 10.8, 13.1, P1 - 0.1]:
        fbox(acc, fr, uu - 0.05, uu + 0.05, LOBBY, ROOF_E, W + 0.1, 0.0, 'alum')
    # deep louvred sunshade canopy at the roof line
    fbox(acc, fr, P0, u1, ROOF_E - 0.35, ROOF_E, 2.2, 0.0, 'eng_louver')
    # glazed corner on the right
    mk.curtain('glass_blue', 'alum', mull=1.4, floor=4.7, z_floor0=LOBBY, spandrel='panel_white', spandrel_h=0.8)(
        acc, fr, C0, u1, LOBBY, ROOF_E)


def pick_e(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if fr.L < 5:
        return BR
    if m.y < -194 and fr.L > 15:
        return south_entry
    if abs(m.x - 17.0) < 0.1 or abs(m.x - 15.9) < 0.1:      # facing the deck / west block
        return mk.stack([(ROOF_W if abs(m.x - 17.0) < 0.1 else 0.4, noop), (99, brick_tall)])
    if abs(m.y + 150.5) < 0.1:                              # above the west block's roof
        return mk.stack([(ROOF_W, noop), (99, brick_tall)])
    return brick_tall


mk.volume(b, EAST, Z0, ROOF_E, skin=brick_tall, overrides=pick_e, cap=(0.4, 0.1, 'eng_castst'))


def pick_w(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if abs(m.x - 17.0) < 0.1 or abs(m.y + 150.5) < 0.1 and m.x > 17:
        return noop
    if fr.L < 5:
        return BR
    if abs(m.y + 143.4) < 0.1 and m.x > 30:                 # north-east entrance (OSM entrance 37.7, -143.4)
        return mk.stack([(FL[1], mk.storefront('glass_curtain', 'alum_dark', mull=1.8, head=4.0, wall=BR)),
                         (99, brick_tall)])
    if m.y < -175.5:                                        # facing the deck
        return mk.stack([(0.4, noop), (99, mk.stack([(LOBBY + 4.7 + 0.6, mk.storefront('glass_curtain', 'alum_dark',
                                                                                        mull=1.8, wall=BR)),
                                                    (99, brick_tall)]))])
    return brick_tall


mk.volume(b, WEST, Z0, ROOF_W, skin=brick_tall, overrides=pick_w, cap=(0.4, 0.1, 'eng_castst'))


# deck over a lower storey in the south-west corner (lidar ~0 m): brick base, ribbon windows, rail
def deck_face(acc, fr, u0, u1, v0, v1):
    mk.ribbon(BR, [(v0 + 1.2, -1.0)], glass='glass_dark', mull=1.8, margin=1.0)(acc, fr, u0, u1, v0, v1)


mk.volume(b, DECK, Z0, 0.4, skin=deck_face, overrides=lambda i, fr: noop if abs(fr.P(fr.L / 2, 0, 0).x - 15.9) < 0.1 or
          abs(fr.P(fr.L / 2, 0, 0).y + 176.0) < 0.1 else None, roof=True, roof_mat='paving')
mk.parapet_ring(B, mk.rect(1.6, 15.9, -191.45, -176.0), 0.4, 1.05, t=0.1, mat='glass_curtain', coping='alum')
mk.plaza(b, DECK, z=0.45)

# rooftop plant
mk.penthouse(b, mk.rect(22.0, 36.0, -185.0, -160.0), ROOF_E + 0.4, 2.4)
mk.penthouse(b, mk.rect(8.0, 26.0, -160.0, -145.0), ROOF_W + 0.4, 2.0)

# forecourt (photo): paving with brick-and-cast-stone benches
GZ = mk.ground_at(b, 26.0, -200.0)
mk.plaza(b, [(10.0, -206.0), (42.0, -206.0), (42.0, -195.0), (10.0, -195.0)], z=GZ + 0.04)
for (x0, x1) in ((17.0, 21.0), (27.0, 31.0)):
    b.solid(x0, x1, -200.2, -199.4, GZ + 0.55)
    prism(G, mk.rect(x0, x1, -200.2, -199.4), GZ - 0.3, GZ + 0.45, BR)
    prism(G, mk.rect(x0 - 0.05, x1 + 0.05, -200.25, -199.35), GZ + 0.45, GZ + 0.55, 'eng_castst')

print(b.summary())
print('tris', mk.tri_count(B), mk.tri_count(G))
