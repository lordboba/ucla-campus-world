"""Engineering IV, UCLA Samueli School of Engineering (on Westwood Plaza, by Parking Structure 9).
OSM way/422260003 (the assignment's way/422876003 does not exist in ucla.json; looked up by name).

Known from two Commons photos (Eng. IV.JPG looking up the road at the west front; Samueli UCLA.jpg,
the west front from the north-west): a long red-brick podium wall along the street (the school's
name in metal letters on it) with a low ribbon of windows; above it the west front steps back
floor by floor in white terraces, each with a continuous concrete planter box along its edge and a
ribbon of dark glass in aluminium mullions, grouped between thin white piers; a tall first glazed
storey over the podium terrace; a white parapet band; tall plain red-brick towers with paler
banding: the north-west wing is one (its south face, toward the terraces, is white with ribbon
windows), another stands at the back on the south.
Second-hand (the other contributor's Street View notes, data/procgen/overrides/engineering_iv.json):
north and east (service) faces beige concrete/stucco with a salmon-pink band each floor, sparse
two-pane windows ~2.4 m wide, about eight storeys, a plain concrete ground storey with roll-up doors
and a louvre band above it. The south face is not documented: given the same treatment.
Heights from lidar (data/procgen/massing/engineering_iv.json): main roof 31.2 m; terrace steps on
the west at 15.4 / 20.8 / 26.5 / 29.7 m stepping in from x -26.5 to -20.5; towers 34.3-37 m;
rooftop plant ~34 m. Estimated: podium height (7 m), the exact terrace levels (photo + lidar
compromise), window counts, the towers' plan sizes.
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism
import modernkit as mk
import mk_engineering as eng

b = Building('engineering_iv', osm='way/422260003')
mk.setup()
eng.setup()
B, G = b.B, b.G
Z0 = mk.ground_drop(b)
BR = 'eng_brick_red'
WH = 'eng_white'
ROOF = 31.2
YN, YS = -220.0, -273.05          # the terraced west front runs between these
XM = -20.5                        # main block's west wall above the terraces

NW_TOWER = [(-41.3, -209.9), (-41.3, -220.1), (-35.0, -220.08), (-35.0, -209.88)]
MAIN = [(-20.5, -273.05), (3.3, -272.9), (3.3, -281.9), (37.6, -281.8), (37.4, -262.9), (42.1, -262.8), (42.0, -247.0),
        (37.4, -247.1), (37.2, -216.0), (40.5, -214.0), (40.5, -209.7), (-35.0, -209.88), (-35.0, -220.08),
        (-20.5, -220.0)]
MAIN = MAIN[::-1] if False else MAIN

# terraces: (west wall x, top z) bottom to top; the podium first
STEPS = [(-27.5, 7.0), (-26.0, 13.0), (-24.5, 18.0), (-23.0, 23.5), (-21.6, 28.4)]


def noop(acc, fr, u0, u1, v0, v1):
    pass


def ribbon_white(z_lo, z_hi, piers=7.5):
    """White spandrel with one ribbon of dark glass from z_lo+0.9 to z_hi-0.6, thin white piers."""
    def skin(acc, fr, u0, u1, v0, v1):
        mk.ribbon(WH, [(z_lo + 0.9, z_hi - 0.7)], glass='glass_dark', mull=1.5, margin=0.4)(acc, fr, u0, u1, v0, v1)
        n = max(1, int(round((u1 - u0) / piers)))
        for k in range(1, n):
            uu = u0 + (u1 - u0) * k / n
            fbox(acc, fr, uu - 0.2, uu + 0.2, z_lo + 0.9, z_hi - 0.7, 0.05, -0.12, WH)
    return skin


def podium(acc, fr, u0, u1, v0, v1):
    mk.ribbon(BR, [(1.0, 3.2)], glass='glass_dark', mull=1.8, margin=1.0)(acc, fr, u0, u1, v0, v1)
    fbox(acc, fr, u0, u1, v1 - 0.25, v1, 0.12, -0.05, 'eng_castst')


def planter(x_edge, z, width=1.1, h=0.9):
    """Continuous white planter box along a terrace edge (west front), green top."""
    prism(B, mk.rect(x_edge, x_edge + width, YS + 0.3, YN - 0.3), z, z + h, WH, top=False)
    prism(B, mk.rect(x_edge + 0.12, x_edge + width - 0.12, YS + 0.4, YN - 0.4), z + h - 0.15, z + h - 0.05, 'hedge')


prev = None
for k, (x, top) in enumerate(STEPS):
    lo = Z0 if prev is None else prev
    if k == 0:
        west = podium
    elif k == 1:   # tall first glazed storey
        west = mk.stack([(lo, WH), (99, mk.curtain('glass_dark', 'alum', mull=1.5, floor=0, z_floor0=0))])
        west = mk.stack([(lo + 0.6, WH), (top - 1.2, mk.curtain('glass_dark', 'alum', mull=1.5, floor=0)), (99, WH)])
    else:
        west = mk.stack([(lo, WH), (99, ribbon_white(lo, top))])
    side = mk.stack([(lo, WH), (99, ribbon_white(lo, top))]) if k else podium

    def pick(i, fr, west=west, side=side):
        m = fr.P(fr.L / 2, 0, 0)
        if m.y > YN - 0.5 or abs(m.x - XM) < 0.05:
            return noop
        if m.y < YS + 0.5:
            return side
        return west
    poly = mk.rect(x, XM, YS, YN)
    mk.volume(b, poly, Z0 if k == 0 else Z0, top, skin=WH, overrides=pick, note=(k == 0))
    if k:
        planter(STEPS[k - 1][0], STEPS[k - 1][1])
    prev = top
planter(STEPS[-1][0], STEPS[-1][1], width=0.9)


# main block
def service(acc, fr, u0, u1, v0, v1):
    """Beige concrete, salmon band at each floor, sparse paired windows; concrete base, louvre band."""
    fz = [7.0 + 4.0 * j for j in range(7)]
    wins = [(z + 1.2, z + 3.0) for z in fz[:6]]
    mk.stack([(6.0, 'concrete'), (7.0, 'mech_tan'),
              (99, mk.punched('precast_warm', wins, bay=6.5, win_w=2.4, margin=2.0, glass='glass_dark', recess=0.2,
                              mull=1.2))])(acc, fr, u0, u1, v0, v1)
    eng.bands(acc, fr, u0, u1, [z + 0.4 for z in fz[1:6] if v0 < z < v1], h=0.7, proj=0.03, mat='precast_pink')


def pick_main(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if fr.L < 2.0:
        return 'precast_warm'
    if abs(m.y - YN) < 0.3 and m.x < XM + 1:            # NW wing's south face, above the terraces
        return mk.stack([(7.0, podium)] + [(STEPS[j][1] if j < 4 else 99,
                                            ribbon_white(STEPS[j - 1][1] if j else 7.0, STEPS[j][1]))
                                           for j in range(1, 5)] +
                        [(99, ribbon_white(STEPS[4][1], ROOF - 1.0))])
    if abs(m.x - XM) < 0.05:                            # top band over the last terrace
        return mk.stack([(STEPS[-1][1], noop), (99, WH)])
    return service


mk.volume(b, MAIN, Z0, ROOF, skin=service, overrides=pick_main, parapet=0.0)
mk.parapet_ring(B, MAIN, ROOF, 0.0001, t=0.01, mat=WH, coping='alum') if False else None

# brick towers (pale banding) – the north-west wing, a south stair tower, a north stair overrun
mk.volume(b, NW_TOWER, Z0, 34.4, skin=BR, cap=(0.3, 0.15, 'eng_castst'))
mk.volume(b, mk.rect(9.5, 18.5, -281.85, -264.6), ROOF, 34.3, skin=BR, cap=(0.3, 0.15, 'eng_castst'), note=False)
fr_ts = Frame((9.5, -281.86), (18.5, -281.86))
mk.volume(b, mk.rect(9.5, 18.5, -281.85, -264.6), Z0, ROOF, skin=BR, roof=False, note=False,
          overrides=lambda i, fr: noop if fr.P(fr.L / 2, 0, 0).y > -265 or fr.L < 10 and fr.P(0, 0, 0).y > -270 else None)
mk.volume(b, mk.rect(18.5, 23.5, -220.6, -212.0), ROOF, 37.0, skin=BR, cap=(0.3, 0.15, 'eng_castst'), note=False)
mk.penthouse(b, mk.rect(-14.5, -7.5, -229.6, -222.0), ROOF, 2.9)
mk.penthouse(b, mk.rect(5.0, 30.0, -255.0, -240.0), ROOF, 2.2)

# site: forecourt strip along the podium
mk.plaza(b, mk.rect(-31.0, -27.5, -273.0, -220.0))

print(b.summary())
print('tris', mk.tri_count(B), mk.tri_count(G))
