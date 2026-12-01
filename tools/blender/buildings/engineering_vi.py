"""Engineering VI, UCLA Samueli School of Engineering (420 Westwood Plaza). Phase I dedicated 19 March
2015, phase II completed 2018 (Wikipedia, UCLA Samueli School of Engineering); it replaced
Engineering I (demolished 2011). OSM way/184444681.

Known from the one Commons photo (Ucla-eng-vi.jpg, the east end seen from the walk between it and
Engineering V): orange-red brick with a deep recessed course every few rows; a cantilevered glass
bay at the south-east corner, four storeys of curtain glass wrapped by bands of grey horizontal
sunshade blades, standing on brick-clad round columns over a recessed ground floor; a glazed rooftop
box above it; a brick bay with one tall window per storey and a narrow slot window beside it; a
full-height glass slot at the corner where the wall turns (entrance at its foot); a set-back grey
metal-panel portion with punched windows to the north.
Second-hand (the other contributor's Street View notes, data/procgen/overrides/engineering_vi.json):
south face red brick with a punched window grid and a thin cream band at each floor; west face grey
/mauve panels with ribbon glazing and vertical sunshade fins in its middle, brick at its north end.
Heights from the lidar summary (data/procgen/massing/engineering_vi.json): south block 24.9 m with a
26.8-29.5 m raised middle (taken as rooftop plant), north block 30.3 m, its west end 24.6 m, a low
10.6 m link in the middle (around x -39..-26). The OSM 19 m / 5 levels is the phase I figure.
Estimated: storey heights (5.0 m ground, 4.5 m above), the north block's and the courtyard faces
(no photo: brick punched windows), window counts, the low link's glazing.
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism
import modernkit as mk
import mk_engineering as eng

b = Building('engineering_vi', osm='way/184444681')
mk.setup()
eng.setup()
B, G = b.B, b.G
Z0 = mk.ground_drop(b)
BR = 'eng_brick_orange'
GF = 5.0
FL_S = [GF + 4.5 * k for k in range(5)]          # 5.0 9.5 14 18.5 23 (roof 23.6, parapet to 24.9)
ROOF_S = 24.9
FL_N = [GF + 4.6 * k for k in range(6)]          # north block: six storeys, roof 30.3
ROOF_N = 30.3

# ------------------------------------------------------------------------------------------- volumes
S_HI = [(-59.5, -197.5), (-58.3, -200.5), (-52.9, -200.7), (-52.8, -199.1), (-44.0, -199.7), (-43.9, -200.8), (-5.1, -200.4), (-4.8, -187.2), (-3.2, -174.0), (-25.0, -171.8),
        (-40.6, -172.3), (-40.6, -161.5), (-43.8, -162.0), (-55.4, -163.1), (-56.1, -164.2)]
S_LOW = [(-40.6, -172.3), (-25.0, -171.8), (-26.5, -160.2), (-40.6, -161.5)]
LINK = [(-43.8, -162.0), (-40.6, -161.5), (-40.0, -157.2), (-43.4, -157.2)]
N_MAIN = [(-45.0, -157.3), (-40.0, -157.2), (-29.5, -157.0), (-29.2, -152.9), (-11.4, -152.7), (-11.4, -155.5),
          (-4.9, -155.4), (-5.0, -150.2), (-1.8, -150.3), (-1.8, -143.5), (-4.8, -143.5), (-4.9, -136.0),
          (-45.0, -136.4)]
N_WEST = [(-53.0, -158.4), (-46.6, -158.3), (-45.0, -157.3), (-45.0, -136.4), (-53.0, -136.1), (-54.5, -136.7)]

win_s = mk.floors(GF, 4.5, 4, sill=0.9, head=3.6)
win_n = mk.floors(GF, 4.6, 5, sill=0.9, head=3.7)
ground = mk.storefront('glass_curtain', 'alum_dark', mull=1.8, head=4.2, wall=BR)


def brick_grid(fl_z, wins, bay=3.7):
    """Brick with punched windows (one per bay per storey), sills, cream band at each floor line."""
    body = mk.punched(BR, wins, bay=bay, win_w=1.7, margin=1.0, glass='glass_blue', recess=0.25, sill_mat='eng_castst')

    def skin(acc, fr, u0, u1, v0, v1):
        mk.stack([(GF, mk.punched(BR, [(0.6, GF - 0.6)], bay=bay, win_w=2.4, margin=1.0, glass='glass_curtain',
                                  recess=0.2)), (99, body)])(acc, fr, u0, u1, v0, v1)
        eng.bands(acc, fr, u0, u1, [z for z in fl_z[1:] if v0 < z < v1 - 1], h=0.25, proj=0.05)
    return skin


def west_face(acc, fr, u0, u1, v0, v1):
    """West face (second-hand): brick at the north end, grey-mauve panels with ribbon glazing and
    vertical sunshade fins over the rest."""
    split_u = u0 + 7.0
    brick_grid(FL_S, win_s)(acc, fr, u0, split_u, v0, v1)
    rib = mk.stack([(GF, ground), (99, mk.ribbon('eng_mauve', win_s, glass='glass_blue', mull=1.6, margin=0.5))])
    rib(acc, fr, split_u, u1, v0, v1)
    mk.fins(acc, fr, split_u + 3.0, u1 - 3.0, GF + 0.3, ROOF_S - 0.6, 1.6, 0.7, 0.1, 'alum')


def east_south(acc, fr, u0, u1, v0, v1):
    """East face of the south block (photo): glass bay u 0-7.4 (built separately), brick bay with a tall
    window per storey and a slot window, then the full-height glass slot at the corner."""
    L = u1
    # ground floor under the cantilevered bay: recessed glazing
    mk.storefront('glass_curtain', 'alum_dark', mull=1.8, head=4.4, wall=BR, recess=1.2)(acc, fr, 0.0, 7.4, v0, GF)
    shape(acc, fr, rect_pts(0.0, 7.4, GF, v1), w0=0.0, mat=BR)                      # wall behind the glass bay
    holes = [(8.4, 10.1, z0, z1) for (z0, z1) in [(0.4, GF - 0.3)] + [(z + 0.3, z + 4.1) for z in FL_S[1:4]]]
    holes += [(11.2, 11.7, z + 1.2, z + 3.4) for z in FL_S[1:4]]
    mk._holes_wall(acc, fr, 7.4, 12.2, v0, v1, BR, holes, 0.3, 'glass_blue', mull=None)
    for (a, c, lo, hi) in holes:
        if c - a > 1:
            fbox(acc, fr, a, c, (lo + hi) / 2 - 0.04, (lo + hi) / 2 + 0.04, -0.22, -0.3, 'alum')
    mk.curtain('glass_blue', 'alum', mull=1.0, floor=4.5, z_floor0=GF)(acc, fr, 12.2, L, v0, v1)


def east_north(acc, fr, u0, u1, v0, v1):
    """Angled east face north of the slot: grey metal panels with punched windows over a brick base."""
    mk.curtain('glass_blue', 'alum', mull=1.0, floor=4.5, z_floor0=GF)(acc, fr, 0.0, 1.2, v0, v1)
    mk.stack([(GF, mk.punched(BR, [(0.5, 3.4)], centers=[4.0], win_w=1.6, glass='glass_dark')),
              (99, mk.punched('panel_grey', win_s, bay=3.0, win_w=2.0, margin=0.8, glass='glass_blue', recess=0.2))])(acc, fr, 1.2, u1, v0, v1)


def pick_s(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if fr.L < 2.5:
        return BR
    if abs(m.x + 4.95) < 0.6 and m.y < -187:
        return east_south
    if abs(m.x + 4.0) < 1.2 and -187.3 < m.y < -174:
        return east_north
    if m.x < -56 and fr.L > 20:
        return west_face
    return None


mk.volume(b, S_HI, Z0, ROOF_S - 1.3, skin=brick_grid(FL_S, win_s), overrides=pick_s, parapet=1.3, parapet_mat=BR,
          coping='eng_castst')
FE = Frame((-5.1, -200.4), (-4.8, -187.2))
# cantilevered glass bay with sunshade bands, on brick-clad round columns
eng.louvre_box(B, FE, 0.0, 7.4, GF, ROOF_S - 1.3, FL_S[1:4], depth=1.4, glass='glass_blue')
mk.pilotis(B, FE, [0.9, 6.5], Z0, GF, size=0.9, w=0.8, mat=BR, round_=True)
fbox(B, FE, 0.0, 7.4, GF - 0.6, GF, 1.5, 0.0, 'alum_white')                     # bay soffit edge
# glazed rooftop box over the glass bay
PB = [tuple(FE.P(0.3, 0, -6.0))[:2], tuple(FE.P(0.3, 0, 1.0))[:2], tuple(FE.P(7.2, 0, 1.0))[:2],
      tuple(FE.P(7.2, 0, -6.0))[:2]]
PB = [(p[0], p[1]) for p in PB]
mk.volume(b, PB, ROOF_S - 1.3, ROOF_S + 3.2, skin=mk.curtain('glass_curtain', 'alum', mull=1.2, floor=0),
          parapet=0, cap=(0.35, 0.3, 'alum_white'), note=False)
FB = Frame(PB[1], PB[2])
mk.louvers(B, FB, 0.0, FB.L, [ROOF_S + 0.2, ROOF_S + 0.6, ROOF_S + 1.0], 0.5, 0.08, 'eng_louver')

# low link (10.6 m): glazed atrium-like piece between the blocks
glassy = mk.stack([(GF, ground), (99, mk.curtain('glass_blue', 'alum', mull=1.5, floor=4.5, z_floor0=GF,
                                                 spandrel='panel_grey', spandrel_h=0.9))])
mk.volume(b, S_LOW, Z0, 10.6, skin=glassy, parapet=0.6, parapet_mat='panel_grey')
mk.volume(b, LINK, Z0, 10.6, skin=glassy, parapet=0.6, parapet_mat='panel_grey')


# north block: brick punched; its east end faces the walk opposite Engineering V
def pick_n(i, fr):
    if fr.L < 2.5:
        return BR
    m = fr.P(fr.L / 2, 0, 0)
    if m.y > -137 and fr.L > 30:   # long north face: grey-panel ribbon band over brick base (estimated)
        return mk.stack([(GF, ground), (99, mk.ribbon('eng_mauve', win_n, glass='glass_blue', mull=1.6, margin=1.5))])
    return None


mk.volume(b, N_MAIN, Z0, ROOF_N - 1.2, skin=brick_grid(FL_N, win_n), overrides=pick_n, parapet=1.2, parapet_mat=BR,
          coping='eng_castst')
mk.volume(b, N_WEST, Z0, 24.6 - 1.2, skin=brick_grid(FL_N, win_n), overrides=lambda i, fr: BR if fr.L < 2.5 else None,
          parapet=1.2, parapet_mat=BR, coping='eng_castst')

# rooftop plant (lidar 26.8-29.5 over the middle of the south block; ~31 over the north block)
mk.penthouse(b, mk.rect(-44.0, -12.0, -188.0, -176.0), ROOF_S - 1.3, 3.0)
mk.penthouse(b, mk.rect(-40.0, -26.0, -150.0, -141.0), ROOF_N - 1.2, 2.6)

# site: paving along the east walk and at the corner entrance
mk.plaza(b, mk.rect(-4.6, 1.2, -201.0, -150.0))

mk.passages(b)
print(b.summary())
print('tris', mk.tri_count(B), mk.tri_count(G))
