"""UCLA Meyer and Renee Luskin Conference Center (opened 2016), the campus hotel and conference centre on
the old Lot 6 site at the north end of Westwood Plaza, as a ucla_arch spec.

Research: data/arch/luskin_conference_center/refs/notes.json. Verified (UCLA Newsroom, 2016-17): seven
storeys, 295,000 sq ft, 254 guest rooms, 25,000 sq ft of conference space with a grand ballroom,
Plateia restaurant, 125-car underground garage, locally made brick dominating the exterior (chosen to
echo Royce Hall and Powell Library), LEED Platinum. The entry photo (newsroom 'luskin-ready') shows
the gated east forecourt: buff cast-stone ashlar with thin red-brick bands, tall dark-framed windows,
a flat dark steel canopy over the doors, ashlar gate walls with brick bands. The UCLA Magazine
exterior shows the brick hotel floors: salmon-red brick, cast-stone floor bands and window
surrounds, a cast-stone corner pilaster and a flat metal canopy over a ground-floor arcade.

NOT verified (no plans or aerial photos reachable): the split of the footprint into a hotel U and a
two-storey conference podium, storey heights (7 storeys, ~27 m to the parapet, from 3.1 m hotel
floors over 5.4 m + 5.0 m public floors), the roof-terrace courtyard over the podium, penthouses.
The architect is not confirmed (the 2012 concept sketch is credited to Hornberger + Worstell).

Footprint OSM way/407528998 (OSM 10 m / 3 levels is wrong: the building has seven storeys).
Placement: model y = 0 at the building's terrain base (game y = -1.97). Blender X = game x (east),
Blender Y = -game z. Footprint bbox Blender XY x -199.3..-125.2, y -231.3..-144.4
(game x -199.3..-125.2, z 144.4..231.3).
"""

import numpy as np

from ucla_arch import *
from ucla_arch import geom, materials, textures
import sitekit as sk

sk.define_site_materials()
b = Building('luskin_conference_center', osm='way/407528998')
B, G = b.B, b.G

# ----------------------------------------------------------------------------------------------
# materials (colours sampled from the UCLA Newsroom photos)
# ----------------------------------------------------------------------------------------------
LCC_BRICK = np.array([(0.71, 0.38, 0.31), (0.66, 0.34, 0.27), (0.75, 0.43, 0.35), (0.62, 0.32, 0.26),
                      (0.69, 0.40, 0.33), (0.58, 0.30, 0.24)])
CAST = np.array((0.85, 0.78, 0.65))


def _ashlar():
    """Buff cast-stone ashlar (0.63 m courses, 1.2 m blocks) with a three-course red brick band every
    2.1 m, as on the forecourt walls and the entry facade."""
    W, H = 512, 448
    U, V = textures.uv_grid(W, H, 2.4, 2.1)
    band = V < 0.21
    cb, hb = textures.brick_field(U, V, 0.07, 0.2, 12, seed=301, tones=LCC_BRICK)
    Vs = V - 0.21
    cs, hs = textures.stone_field(U, Vs, 0.63, 1.2, 2, joint=0.007, seed=302, base=CAST, var=0.035)
    col = np.where(band[..., None], cb, cs)
    hgt = np.where(band, hb, hs)
    col = textures.finish_color(col, hgt, W, H, 303, mortar=np.array((0.78, 0.74, 0.67)), grain=0.05)
    return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(textures.relief(hgt, W, H, 304, pit=0.05), 3.0)}


materials.define('brick_lcc', texture=sk._brickset(LCC_BRICK, course=0.0677, blen=0.203, nbx=10, tile=2.03, seed=311),
                 tile=(2.03, 2.03), rough=0.88, nstrength=1.4)
materials.define('ashlar', texture=_ashlar, tile=(2.4, 2.1), rough=0.85, nstrength=1.0)
materials.define('caststone', texture=sk._noise_tex(tuple(CAST), 0.05, 30, 312), tile=(2.0, 2.0), rough=0.85)
materials.define('glass_lcc', color=(0.30, 0.37, 0.43), metal=0.3, rough=0.1)
materials.define('canopy', color=(0.21, 0.20, 0.19), metal=0.5, rough=0.4)
materials.define('louvre_grey', color=(0.62, 0.62, 0.60), rough=0.7)

# ----------------------------------------------------------------------------------------------
# heights (7 storeys; storey heights estimated, not measured)
# ----------------------------------------------------------------------------------------------
L2 = 5.4                                  # ground floor (lobby, Plateia) 0 .. 5.4
POD = 11.0                                # podium roof (conference level 2 above the lobby)
FLOORS = [10.45, 13.55, 16.65, 19.75, 22.85]   # hotel floors 3..7
TOP = 25.95                               # top of the 7th floor wall
ROOF = 26.7                               # hotel flat roof (inside the parapet)
PAR = (26.35, 27.2)

# ----------------------------------------------------------------------------------------------
# parts: a seven-storey hotel U (north, west and south wings, 17-18 m deep) round a two-storey
# podium (lobby, conference rooms, ballroom) whose roof is the courtyard terrace
# ----------------------------------------------------------------------------------------------
HOTEL = [(-199.1, -211.3), (-194.1, -211.3), (-194.1, -220.7), (-192.4, -220.7), (-192.4, -231.3), (-153.5, -231.2),
         (-153.5, -230.1), (-134.0, -230.0), (-134.1, -225.9), (-134.1, -213.0), (-182.0, -213.0), (-182.0, -161.6),
         (-133.5, -161.6), (-133.5, -153.1), (-133.5, -144.4), (-199.3, -144.6)]
PODIUM = [(-134.1, -225.9), (-132.3, -225.9), (-132.4, -221.1), (-130.8, -221.1), (-130.8, -213.0), (-125.2, -213.0),
          (-125.2, -205.4), (-147.4, -205.5), (-147.4, -189.6), (-143.3, -189.5), (-143.3, -185.4), (-147.3, -185.4),
          (-147.4, -169.6), (-125.6, -169.5), (-125.6, -161.6), (-131.2, -161.6), (-131.2, -153.1), (-133.5, -153.1),
          (-133.5, -161.6), (-182.0, -161.6), (-182.0, -213.0), (-134.1, -213.0)]


def near(p, q, tol=0.3):
    return abs(p[0] - q[0]) < tol and abs(p[1] - q[1]) < tol


def upper_floors():
    """Hotel floors 3-7: salmon-red brick, cast-stone bands at every floor line and at sill level, a
    pair of windows per room bay with cast-stone reveals (the stone 'surrounds' of the photos), a
    stone cornice band and a brick parapet with stone coping."""
    regs = []
    for f in FLOORS:
        top = f + 3.1 if f != FLOORS[-1] else TOP
        win = [Win(1.15, f + 1.0, f + 2.75, kind='rect', rmat='caststone', d=0.24, mullions=False, du=s * 0.85) for s in (-1, 1)]
        regs += [Course(f, f + 0.16, proj=0.06, mat='caststone'),
                 Wall(f + 0.16, f + 0.82, 'brick_lcc'),
                 Course(f + 0.82, f + 0.97, proj=0.05, mat='caststone'),
                 Wall(f + 0.97, top, 'brick_lcc', per_bay=win)]
    regs += [Course(TOP, PAR[0], proj=0.32, mat='caststone'), Parapet(PAR[0], PAR[1], 'brick_lcc', coping=0.16, coping_proj=0.1)]
    return regs


def hotel_regs(e):
    """Base by facade: north (Gateway Plaza side) gets big ground-floor glazing, west (field side) and
    south (Strathmore side, garage entry) smaller openings; level 2 tall windows in brick."""
    p0 = e['p0']
    L = e['length']
    if e.get('neighbour'):          # walls rising over the podium roof: registers_above() clips this
        return upper_floors()
    extra = []
    gwin = Win(2.5, 0.6, 4.8, kind='rect', d=0.35)
    if near(p0, (-192.4, -231.3)):  # south face: underground garage entry (OSM parking_entrance at x -171.7)
        extra = [Win(6.5, 0.02, 3.6, kind='rect', fill='dark', d=2.5, u=20.7, mullions=False, rmat='caststone'),
                 Win(3.6, 0.02, 3.6, kind='rect', fill='dark', d=1.2, u=33.0, mullions=False, rmat='caststone')]
        gwin = Win(2.0, 1.0, 4.6, kind='rect', d=0.3)
    elif near(p0, (-199.3, -144.6)):  # west face (Spaulding Field side)
        gwin = Win(1.8, 1.0, 4.6, kind='rect', d=0.3)
    elif near(p0, (-133.5, -153.1)):  # NE end: garage ramp portal (OSM parking_entrance at -129.4, -147.7)
        extra = [Win(5.6, 0.02, 3.6, kind='rect', fill='dark', d=3.0, u=4.4, mullions=False, rmat='caststone')]
    return [Wall(0, L2, 'ashlar', per_bay=[gwin], extra=extra),
            Course(L2, L2 + 0.3, proj=0.1, mat='caststone'),
            Wall(L2 + 0.3, FLOORS[0], 'brick_lcc', per_bay=[Win(2.1, 6.3, 9.8, kind='rect', rmat='caststone', sill=True, d=0.3)])
            ] + upper_floors()


def podium_regs(e):
    """Two public floors in ashlar: lobby glazing on the forecourt, a glazed vestibule, open arcades
    at the east ends of both arms (OSM covered footways), Plateia's windows, the SE garage portal."""
    p0 = e['p0']

    def stack(g1, g2, extra1=(), extra2=()):
        return [Wall(0, L2, 'ashlar', per_bay=[g1] if g1 else [], extra=list(extra1)),
                Course(L2, L2 + 0.25, proj=0.08, mat='caststone'),
                Wall(L2 + 0.25, 10.4, 'ashlar', per_bay=[g2] if g2 else [], extra=list(extra2)),
                Course(10.4, 10.7, proj=0.2, mat='caststone'),
                Parapet(10.7, 11.6, 'ashlar', coping=0.14, coping_proj=0.08)]
    tall1 = Win(3.2, 0.3, 5.0, kind='rect', d=0.35)
    tall2 = Win(3.2, 5.95, 10.1, kind='rect', d=0.35)
    if near(p0, (-143.3, -189.5)):                      # vestibule front: glass doors, canopy, tall window
        return stack(None, None, [Win(2.6, 0.02, 4.0, kind='rect', d=0.45, u=2.05)], [Win(2.6, 5.95, 10.1, kind='rect', d=0.45, u=2.05)])
    if any(near(p0, q) for q in ((-147.4, -205.5), (-147.3, -185.4))):   # lobby walls either side of the vestibule
        return stack(tall1, tall2)
    if any(near(p0, q) for q in ((-130.8, -213.0), (-125.2, -213.0), (-125.6, -169.5), (-125.6, -161.6))):
        arc = Win(3.0, 0.02, 4.7, kind='rect', d=3.2, rmat='ashlar')   # deep arcade with glazing at the back
        return stack(arc, Win(2.4, 6.1, 9.9, kind='rect', d=0.35))
    if near(p0, (-132.3, -225.9)):                     # SE garage portal (OSM parking_entrance at -129.1, -226.1)
        return stack(None, None, [Win(3.4, 0.02, 3.5, kind='rect', fill='dark', d=2.5, u=2.4, mullions=False)])
    if near(p0, (-131.2, -161.6)):                     # Plateia (restaurant node at -142.0, -156.1)
        return stack(Win(2.8, 0.5, 4.8, kind='rect', d=0.35), Win(2.4, 6.1, 9.9, kind='rect', d=0.35))
    return stack(Win(2.6, 0.6, 4.8, kind='rect', d=0.35), Win(2.4, 6.1, 9.9, kind='rect', d=0.35))


b.parts([
    Part('hotel', HOTEL, ROOF, hotel_regs, roof=None, bay=4.2),
    Part('podium', PODIUM, POD, podium_regs, roof=None, bay=4.4),
])
b.flat_roof(HOTEL, ROOF)
b.flat_roof(PODIUM, POD)

# cast-stone pilasters on the hotel's main outside corners (UCLA Magazine photo)
for (x, y, sx, sy) in ((-199.3, -144.6, -1, 1), (-133.5, -144.4, 1, 1), (-192.4, -231.3, -1, -1), (-134.0, -230.0, 1, -1),
                       (-199.1, -211.3, -1, -1)):
    b.corner_pier(x, y, sx, sy, TOP, size=1.0, proj=0.1, mat='caststone', cap='caststone')

# plinth skirt below grade, so the south side (terrain falls ~1.4 m towards Strathmore Place) never floats
FP = b.footprint
for i in range(len(FP)):
    p, q = FP[i], FP[(i + 1) % len(FP)]
    fr = Frame(p, q)
    B.oface([(p[0], p[1], -2.2), (q[0], q[1], -2.2), (q[0], q[1], 0.0), (p[0], p[1], 0.0)], 'ashlar', tuple(fr.n), 0.85)

# ----------------------------------------------------------------------------------------------
# canopies: entry (thin dark steel slab on the vestibule, photo), arcades of the east arms
# ----------------------------------------------------------------------------------------------
def canopy(x0, x1, y0, y1, z, t=0.32):
    geom.box(B, x0, x1, y0, y1, z, z + t, 'canopy', bottom=True)


canopy(-143.3, -139.6, -191.2, -183.6, 4.2, 0.38)
for (x0, x1, y0, y1) in ((-125.6, -123.2, -169.5, -161.6), (-125.2, -122.8, -213.0, -205.4)):
    canopy(x0, x1, y0, y1, 5.0, 0.28)

# ----------------------------------------------------------------------------------------------
# rooftop: mechanical penthouses (generic) on the hotel roof
# ----------------------------------------------------------------------------------------------
for (x0, x1, y0, y1, h) in ((-196.5, -186.0, -192.0, -172.0, 3.4), (-172.0, -158.0, -157.5, -149.0, 3.0),
                            (-180.0, -168.0, -226.5, -218.0, 2.6)):
    geom.box(B, x0, x1, y0, y1, ROOF, ROOF + h, 'louvre_grey')
    geom.box(B, x0 - 0.15, x1 + 0.15, y0 - 0.15, y1 + 0.15, ROOF + h, ROOF + h + 0.15, 'caststone', bottom=True)

# ----------------------------------------------------------------------------------------------
# courtyard terrace on the podium roof (generic: pavers, planters with low planting)
# ----------------------------------------------------------------------------------------------
CY = (-181.6, -147.8, -212.6, -162.0)
b.paving([(CY[0], CY[2]), (CY[1], CY[2]), (CY[1], CY[3]), (CY[0], CY[3])], z=POD + 0.03, mat='paving')
for (x0, x1, y0, y1) in ((-178.0, -170.0, -205.0, -199.0), (-162.0, -154.0, -205.0, -199.0), (-178.0, -170.0, -176.0, -170.0),
                         (-162.0, -154.0, -176.0, -170.0), (-168.5, -163.5, -191.5, -183.5)):
    geom.box(B, x0, x1, y0, y1, POD, POD + 0.6, 'caststone')
    geom.box(B, x0 + 0.25, x1 - 0.25, y0 + 0.25, y1 - 0.25, POD + 0.5, POD + 0.62, 'lawn', bottom=False)
    for k in range(2):
        cx = x0 + (x1 - x0) * (0.3 + 0.4 * k); cy = (y0 + y1) / 2
        sk.lathe(B, cx, cy, [(0.0, POD + 0.6), (1.1, POD + 0.65), (0.9, POD + 1.5), (0.0, POD + 1.75)], 'foliage', seg=8)

# ----------------------------------------------------------------------------------------------
# east forecourt (the recess in the footprint): concrete walk with red-brick borders from the drive
# to the vestibule, ashlar gate walls with brick bands, a black steel gate, planting beds
# ----------------------------------------------------------------------------------------------
YE = -187.45                      # entry axis (OSM main entrance at -143.3, -187.3)
XF0, XF1 = -147.4, -125.4         # forecourt back wall .. mouth on the drive
YF0, YF1 = -205.4, -169.6
b.paving([(XF0, YF0), (XF1, YF0), (XF1, YF1), (XF0, YF1)], z=0.02, mat='paving')
b.paving([(-143.3, YE - 1.5), (XF1, YE - 1.5), (XF1, YE + 1.5), (-143.3, YE + 1.5)], z=0.04, mat='concrete')
for s in (-1, 1):
    y0, y1 = sorted((YE + s * 1.5, YE + s * 2.4))
    b.paving([(-143.3, y0), (XF1, y0), (XF1, y1), (-143.3, y1)], z=0.04, mat='bricktread')
b.ramp(-143.3, XF1, YE - 2.4, YE + 2.4, 'x', -143.3, 0.04, XF1, 0.04)

XG = -134.0                       # gate line
GW = 2.3                          # half the gate opening
for s in (-1, 1):
    ya, yb = sorted((YE + s * GW, YE + s * (GW + 6.6)))
    geom.box(G, XG - 0.3, XG + 0.3, ya, yb, -0.3, 2.45, 'ashlar')
    geom.box(G, XG - 0.38, XG + 0.38, ya - 0.05, yb + 0.05, 2.45, 2.62, 'caststone', bottom=True)
    b.solid(XG - 0.3, XG + 0.3, ya, yb, 2.62)
    # stone gate posts and the black steel gate leaves, swung open into the forecourt (vertical bars on a frame)
    yh = YE + s * GW
    ya_, yb_ = sorted((yh, yh + s * 0.7))
    geom.box(G, XG - 0.4, XG + 0.4, ya_, yb_, -0.3, 2.9, 'caststone')
    geom.box(G, XG - 0.46, XG + 0.46, ya_ - 0.05, yb_ + 0.05, 2.9, 3.05, 'caststone', bottom=True)
    b.solid(XG - 0.4, XG + 0.4, ya_, yb_, 3.05)
    yl = yh - s * 0.05
    for z in (0.12, 2.55):
        geom.box(G, XG - 2.3, XG - 0.4, yl - 0.03, yl + 0.03, z, z + 0.07, 'steel_black')
    for k in range(0, 9):
        xx = XG - 0.45 - 1.85 * k / 8
        geom.box(G, xx - 0.025, xx + 0.025, yl - 0.025, yl + 0.025, 0.12, 2.62, 'steel_black')
    # planting beds in front of and behind the walls
    for (xa, xb) in ((XG + 0.8, XF1 - 0.6), (XF0 + 1.0, XG - 1.0)):
        yA, yB = sorted((YE + s * 3.4, YE + s * 15.5))
        geom.box(G, xa, xb, yA, yB, -0.1, 0.3, 'caststone', top=False)
        geom.box(G, xa + 0.15, xb - 0.15, yA + 0.15, yB - 0.15, 0.28, 0.4, 'lawn')
        b.solid(xa, xb, yA, yB, 0.4)
        for k in range(3):   # low shrub mounds
            cx = xa + (xb - xa) * (0.25 + 0.25 * k); cy = (yA + yB) / 2 + (k - 1) * 2.5
            sk.lathe(G, cx, cy, [(0.0, 0.4), (0.9, 0.45), (0.75, 0.95), (0.0, 1.1)], 'foliage', seg=8)

# ----------------------------------------------------------------------------------------------
# glass: the kit's 'glass' is small-paned (muntins in the texture); use plain reflective glazing
# ----------------------------------------------------------------------------------------------
for acc in (B, G):
    acc.M[:] = ['glass_lcc' if m == 'glass' else m for m in acc.M]
