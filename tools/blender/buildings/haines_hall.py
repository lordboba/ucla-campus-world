"""Haines Hall (1929), as a ucla_arch spec.

Measured from Street View (data/arch/haines_hall/: refs/ + measure/, measurements.md) and the OSM
footprint way/422876570. E-plan: a north-south spine with full-width south and north wings (gabled to
east and west), a one-storey arcaded porch block on the west, a two-storey loggia on the north front.
"""

import math
import os
import sys

from ucla_arch import *
from ucla_arch import geom

sys.path.insert(0, os.path.dirname(__file__))
from extras import diamond_panels, giant_arches, pairs, zigzag  # noqa: E402

b = Building('haines_hall', osm='way/422876570')

# ---- measured registers (m above grade) ---------------------------------------------------------
BANDED, DOOR_V0 = 'tower', 0.9  # Haines' banding is brick-dominant: the kit's 'tower' texture matches
PLINTH, BAND, STRING, FRIEZE, CORNICE, EAVE = 1.9, 8.75, 11.0, 15.2, 15.85, 15.9
APEX = 19.9
GROUND_WIN = (2.95, 4.75)
UP2_WIN = (6.6, 8.6)        # arched pairs under the giant arches
TOP_ARCH = (11.4, 13.7)     # wings: arched top-floor windows
TOP_RECT = (11.35, 13.15)   # spine: rect top-floor windows


# ---- NEW elements (kit gaps): giant arches, diamond panels, zig-zag frieze, pairs -> buildings/extras.py


# ---- elevations ---------------------------------------------------------------------------------
def notch(L, door, lower):
    """Register outline with a notch so a door can cut through the plinth / band boundary (kit gap)."""
    if not door or L is None:
        return None
    u0, u1 = door['u'] - door['w'] / 2, door['u'] + door['w'] / 2
    if lower:
        return [(0, 0), (L, 0), (L, PLINTH), (u1, PLINTH), (u1, DOOR_V0), (u0, DOOR_V0), (u0, PLINTH), (0, PLINTH)]
    return [(0, PLINTH), (u0, PLINTH), (u0, DOOR_V0), (u1, DOOR_V0), (u1, PLINTH), (L, PLINTH), (L, BAND), (0, BAND)]


def base(up2, extra=(), panels=True, L=None, door=None, centers=None):
    """Stone plinth, then the banded zone carrying the ground and 2nd-floor windows (up2)."""
    extra = list(extra) + ([door] if door else [])
    keep = [c for c in centers if abs(c - door['u']) > 1.6] if door else None  # no basement windows under the door
    regs = [Wall(0, PLINTH, 'stone', per_bay=[Win(0.9, 0.45, 1.35, kind='rect', d=0.2, du=s * 0.75) for s in (-1, 1)],
                 outline=notch(L, door, True), bays=keep),
            Wall(PLINTH, BAND, BANDED, per_bay=pairs('rect', 1.1, GROUND_WIN, 1.5, sill=True) + up2, extra=extra,
                 outline=notch(L, door, False))]
    return regs + ([diamond_panels(2.12, 2.75, skip=door['u'] if door else None)] if panels else [])


UP2_ARCH = pairs('arch', 1.0, UP2_WIN, 1.4, sill=True)
UP2_RECT = pairs('rect', 1.0, (6.75, 8.35), 1.5, sill=True)
TOP = [Course(STRING, STRING + 0.25, proj=0.16)], [zigzag(FRIEZE, FRIEZE + 0.3), Cornice(FRIEZE + 0.38, CORNICE, drop=0.75)]


def main_elev(r_arch=None, top='arch', door=None, upper_extra=(), L=None, top_extra=(), centers=None):
    """Wings: arched pairs under giant arches + spandrel diamonds. Spine (r_arch=None): rect windows, no arches."""
    top_win = pairs('arch', 1.0, TOP_ARCH, 1.5, hood=True, sill=True) if top == 'arch' else \
        [Win(0.95, *TOP_RECT, kind='rect', sill=True)]
    regs = base(UP2_ARCH if r_arch else UP2_RECT, extra=upper_extra, L=L, door=door, centers=centers)
    regs.append(Wall(BAND, STRING, 'brick'))
    if r_arch:
        regs += [giant_arches(UP2_WIN[1] - 0.95, r_arch, at=[c for c in centers if not door or abs(c - door['u']) > 1]),
                 diamond_panels(5.05, 5.75, dus=(-0.7, 0.7), w=1.0)]
    return regs + TOP[0] + [Wall(STRING + 0.25, FRIEZE, 'brick', per_bay=top_win, extra=list(top_extra))] + TOP[1]


COURT = base(UP2_RECT, panels=False) + [Wall(BAND, STRING, 'brick')] + TOP[0] + [
    Wall(STRING + 0.25, FRIEZE, 'brick', per_bay=[Win(1.0, *TOP_RECT, kind='rect', sill=True)])] + TOP[1]


def gable_end(fr, n):
    L = fr.L
    cs = [L / 2 + (k - (n - 1) / 2) * (L - 3.0) / n for k in range(n)]
    tops = [Win(1.0, *TOP_ARCH, kind='arch', u=c, hood=True, sill=True) for c in cs]
    regs = base(pairs('arch', 0.95, UP2_WIN, 1.3, sill=True)) + [
        Wall(BAND, STRING, 'brick'),
        giant_arches(UP2_WIN[1] - 0.95, (L - 3.0) / n / 2 - 0.45),
        Course(STRING, STRING + 0.25, proj=0.16),
        Gable(STRING + 0.25, EAVE, APEX, extra=tops + [Oculus(L / 2, 16.35, 0.7, ring=0.22)], proj=0.4)]
    facade(b, fr, regs, centers=cs, name='gable_end')
    rv, rr = 16.35, 0.7  # rose window tracery: hub + 8 spokes (Powell's, reused)
    for k in range(8):
        t = math.pi * k / 4
        geom.beam(b.B, fr.P(L / 2 + 0.15 * math.cos(t), rv + 0.15 * math.sin(t), -0.1),
                  fr.P(L / 2 + rr * math.cos(t), rv + rr * math.sin(t), -0.1), 0.06, 0.06, 'stone')
    geom.shape(b.B, fr, circle_pts(L / 2, rv, 0.15, 10), w0=-0.06, w1=-0.25, mat='stone', outer_sides=True)


# east front (spine) with the entrance aedicule in the centre bay
SPINE = b.edge(2)
mid = 24.7
E_CS = [2.245 + 4.49 * k for k in range(11)]
facade(b, SPINE, main_elev(None, top='rect', L=SPINE.L, centers=E_CS, door=Door(mid, w=1.9, v1=5.0, kind='rect', door_h=3.0, d=0.6, v0=DOOR_V0),
                           upper_extra=[Win(0.5, 6.8, 8.1, u=mid + s * 1.45, d=0.25) for s in (-1, 1)],
                           top_extra=[Win(0.75, *TOP_RECT, kind='rect', u=mid + k * 0.95, sill=True) for k in (-1, 0, 1)]),
       centers=E_CS, name='east_front')
facade(b, SPINE, [giant_arches(8.1, 2.0, at=[mid], width=0.5, medallion=0.62)], name='entrance_arch')
# the aedicule: pilasters, entablature, pediment, in a stone frame
for s in (-1, 1):
    fbox(b.B, SPINE, mid + s * 1.35 - 0.22, mid + s * 1.35 + 0.22, DOOR_V0, 6.6, 0.22, 0.0, 'stone')
fbox(b.B, SPINE, mid - 1.75, mid + 1.75, 6.6, 7.0, 0.3, 0.0, 'stone')
geom.shape(b.B, SPINE, [(mid - 1.9, 7.0), (mid + 1.9, 7.0), (mid, 7.95)], w0=0.3, mat='stone', outer_sides=True)

# south front on Dickson Plaza: 7 giant-arch bays, entrance under the 5th
S = b.edge(27)
s_cs = [2.4 + 5.0 * (k + 0.5) for k in range(7)]
facade(b, S, main_elev(1.75, L=S.L, centers=s_cs, door=Door(s_cs[4], w=1.8, v1=4.4, kind='rect', door_h=2.6, d=0.6, v0=DOOR_V0)), centers=s_cs, name='south_front')
c = s_cs[4]
geom.shape(b.B, S, rect_pts(c - 1.5, c + 1.5, DOOR_V0, 6.3), [rect_pts(c - 0.9, c + 0.9, DOOR_V0, 4.4)], w0=0.2, mat='stone',
           outer_sides=True)

for i, n in ((0, 3), (4, 3), (10, 4), (26, 4)):
    gable_end(b.edge(i), n)

for i in (11, 12, 24, 25):
    fr = b.edge(i)
    facade(b, fr, COURT, bays=max(1, round(fr.L / 3.9)), margin=1.2, name='court#%d' % i)
facade(b, b.frame((251.3, 217.8), (251.3, 205.4)), [Wall(6.4, BAND, BANDED)] + COURT[2:], bays=3, name='spine_above_porch')
for i in (1, 3, 5, 9):
    facade(b, b.edge(i), [Wall(0, PLINTH, 'stone'), Wall(PLINTH, BAND, BANDED), Wall(BAND, FRIEZE, 'brick'),
                          zigzag(FRIEZE, FRIEZE + 0.3), Cornice(FRIEZE + 0.38, CORNICE, drop=0.75)], name='return#%d' % i)

# ---- north front: two-storey loggia in a 3 m projection, top floor set back above it ------------
LOG_TOP = STRING + 0.25
LB = 6.6  # the loggia keeps the measured 6.6 m storey line
lg = b.edge(7)
lcs = [1.4 + (lg.L - 2.8) / 6 * (k + 0.5) for k in range(6)]


def railings(ctx):
    for c in ctx.centers:
        for du in (-0.85, 0.85):
            u0, u1 = c + du - 0.6, c + du + 0.6
            fbox(ctx.acc, ctx.fr, u0, u1, 7.55, 7.62, 0.04, -0.02, 'metal')
            for k in range(9):
                u = u0 + 0.05 + k * (u1 - u0 - 0.1) / 8
                fbox(ctx.acc, ctx.fr, u - 0.012, u + 0.012, LB + 0.05, 7.55, 0.03, -0.01, 'metal')


facade(b, lg, [
    Wall(0, PLINTH, 'stone', per_bay=[Win(1.0, 0.45, 1.35, kind='rect', d=0.2, du=s * 1.0) for s in (-1, 1)]),
    Wall(PLINTH, LB, BANDED, per_bay=[Win(3.2, PLINTH + 0.1, 6.1, kind='rect', fill='recess', d=2.4, mullions=False)]),
    Wall(LB, STRING, 'brick', per_bay=pairs('arch', 1.2, (LB + 0.05, 10.2), 1.7, fill='recess', d=2.4, hood=True)),
    Custom(railings), Course(STRING, LOG_TOP, proj=0.16), Parapet(LOG_TOP, LOG_TOP + 0.9)], centers=lcs, name='north_loggia')
for c in lcs:  # loggia columns in the ground-floor openings
    b.column(*lg.P(c, 0, -0.35)[:2], PLINTH + 0.1, 6.1, 0.17)
for i in (6, 8):
    facade(b, b.edge(i), [Wall(0, PLINTH, 'stone'), Wall(PLINTH, LB, BANDED), Wall(LB, LOG_TOP, 'brick'),
                          Parapet(LOG_TOP, LOG_TOP + 0.9)], name='loggia_side')
b.flat_roof([(238.7, 250.9), (270.9, 250.9), (270.9, 253.9), (238.7, 253.7)], LOG_TOP)
nw = b.frame((270.9, 250.9), (238.7, 250.9))
facade(b, nw, [Wall(LOG_TOP, FRIEZE, 'brick', per_bay=[Win(0.9, 11.6, 13.3, kind='arch', hood=True, sill=True)]),
               zigzag(FRIEZE, FRIEZE + 0.3), Cornice(FRIEZE + 0.38, CORNICE, drop=0.75)], bays=10, name='north_upper')

# ---- west porch block: one storey, flat roof, three arches on columns ----------------------------
PORCH_TOP = 5.2


def porch_trim(ctx):
    zigzag(PORCH_TOP + 0.25, PORCH_TOP + 0.6).build(ctx)
    for k in range(max(1, int(ctx.L / 1.15))):  # diamond lozenges in the frieze
        uc = (k + 0.5) * ctx.L / max(1, int(ctx.L / 1.15))
        geom.shape(ctx.acc, ctx.fr, [(uc, PORCH_TOP + 0.65), (uc + 0.18, PORCH_TOP + 0.83), (uc, PORCH_TOP + 1.0),
                                     (uc - 0.18, PORCH_TOP + 0.83)], w0=0.05, mat='stone', outer_sides=True)


porch = b.edge(18)
arches = [Win(2.3, 0.3, 4.3, u=porch.L / 2 + k * 2.85, fill='recess', d=2.6, rmat='brick', hood=True) for k in (-1, 0, 1)]
facade(b, porch, [Wall(0, 1.06 + PORCH_TOP, 'brick', extra=arches), Custom(porch_trim), Parapet(6.26, 6.4, mat='brick')], name='porch')
for k in (-0.5, 0.5):
    b.column(*porch.P(porch.L / 2 + k * 2.85, 0, -0.25)[:2], 0.3, 3.15, 0.19)
    fbox(b.B, porch, porch.L / 2 + k * 2.85 - 0.3, porch.L / 2 + k * 2.85 + 0.3, 3.0, 3.25, 0.05, -0.45, 'stone')
for u in (0.9, porch.L - 0.9):  # stone quoins on the end piers
    for j in range(7):
        fbox(b.B, porch, u - (0.45 if j % 2 else 0.3), u + (0.45 if j % 2 else 0.3), 0.3 + j * 0.55, 0.3 + j * 0.55 + 0.42, 0.04, 0.0, 'stone')
for i in (15, 16, 17, 19, 20, 21, 13, 14, 22, 23):
    fr = b.edge(i)
    n = round(fr.L / 3.5)
    facade(b, fr, [Wall(0, 1.06 + PORCH_TOP, 'brick', per_bay=[Win(1.0, 1.4, 3.6, kind='rect', sill=True)] if n else []),
                   Custom(porch_trim), Parapet(6.26, 6.4, mat='brick')], bays=n or None, margin=1.0, name='porch_block#%d' % i)
b.flat_roof([(251.3, 217.8), (248.9, 217.8), (248.9, 219.1), (233.6, 219.0), (230.9, 213.9), (227.7, 213.8), (227.8, 202.5),
             (231.0, 202.6), (233.6, 197.4), (249.0, 197.4), (249.0, 205.4), (251.3, 205.4)], 6.3)

# ---- roofs ---------------------------------------------------------------------------------------
b.gable_roof(235.1, 274.0, 165.8, 183.7, 'x', EAVE, (APEX - EAVE) / 8.95, over_eave=0.45, verge0=0.35, verge1=0.35)
b.gable_roof(235.4, 274.2, 233.0, 250.9, 'x', EAVE, (APEX - EAVE) / 8.95, over_eave=0.45, verge0=0.35, verge1=0.35)
b.gable_roof(251.3, 271.2, 174.75, 241.95, 'y', EAVE, (APEX - EAVE) / 9.95, over_eave=0.45)  # runs to the wing ridges: valleys

# ---- site: entrance stairs, hedges ---------------------------------------------------------------
y_e = SPINE.P(mid, 0)[1]
b.stair(x=(y_e - 2.3, y_e + 2.3), foot=275.0, top=272.7, height=0.9, landing=271.2, steps=6, axis='x')
x_s = S.P(s_cs[4], 0)[0]
b.stair(x=(x_s - 2.0, x_s + 2.0), foot=162.0, top=164.2, height=0.9, landing=165.8, steps=6)
for y0, y1 in ((185.0, y_e - 2.9), (y_e + 2.9, 232.0)):
    b.hedge(271.6, 273.4, y0, y1, h=1.0, curb='E')
for x0, x1 in ((236.0, x_s - 2.6), (x_s + 2.6, 272.5)):
    b.hedge(x0, x1, 164.0, 165.6, h=1.0, curb='S')
b.paving([(272.7, y_e - 2.3), (295.0, y_e - 2.3), (295.0, y_e + 2.3), (272.7, y_e + 2.3)])
