"""Kaplan Hall (1929, formerly the Humanities Building), as a ucla_arch spec.

Measured from Street View (data/arch/kaplan_hall/: refs/ + measure/, measurements.md) and the OSM
footprint way/422876575. Flat roof behind a crenellated parapet, a cream-stone crenellated entrance
tower on the east front, a smaller crenellated tower at the NE corner, two tiers of giant arches.
The east front really stands 3.7 m above the street; the game ground is flat, so its stair is cut to 1.2 m.
"""

import os
import sys

from ucla_arch import *
from ucla_arch import geom, materials, textures

sys.path.insert(0, os.path.dirname(__file__))
from extras import crenellation, diamond_panels, door_notch, giant_arches, notched_band, pairs, zigzag  # noqa: E402

b = Building('kaplan_hall', osm='way/422876575')


def _kstone():  # cream stone with thin pink brick courses (the tower dressing)
    c, h = textures.tex_layers([('stone', 0.5, 1.2), ('brick', 0.09, 1)], 2.0, 1.18, 1024, 604, 31)
    return textures._set(c, h, 6.0, 0.06, 1024, 604, 33)


materials.define('kstone', texture=_kstone, tile=(2.0, 1.18), rough=0.84, nstrength=1.2)

# ---- measured registers (m above grade, east front) ---------------------------------------------
PLINTH, COURSE, FRIEZE, CORN, PARA, MERLON = 1.9, 10.7, 15.75, 16.85, 17.6, 18.25
GROUND, LOW, UP, TOPR = (2.1, 4.6), (6.3, 8.45), (11.1, 12.9), (11.0, 12.7)
WALL, LANDING = 'tower', 1.2   # brick with cream courses (the kit's 'tower' banding matches)


def elev(top='arch', simple=False, merlons=True, door=None, L=None, centers=None):
    """Kaplan elevation. simple=True: rect windows only (court, west and south sides)."""
    keep = [c for c in centers if abs(c - door['u']) > 1.6] if door else None
    lower = pairs('rect', 1.0, (6.5, 8.3), 1.5, sill=True) if simple else pairs('arch', 1.15, LOW, 1.6)
    regs = [Wall(0, PLINTH, 'stone', per_bay=pairs('rect', 0.9, (0.4, 1.1), 1.6, d=0.2), bays=keep,
                 outline=door_notch(L, door, PLINTH, LANDING)),
            Wall(PLINTH, COURSE, WALL, per_bay=pairs('rect', 1.1, GROUND, 1.6, sill=True) + lower, extra=[door] if door else [],
                 outline=notched_band(L, PLINTH, COURSE, door, LANDING))]
    if not simple:
        regs += [diamond_panels(4.85, 6.05, dus=(-0.75, 0.75), w=1.15, field='stone', skip=door['u'] if door else None),
                 giant_arches(7.6, 1.7, width=0.4, medallion=0.28, mats=('stone', 'kstone')), Custom(colonnettes(LOW))]
    upper = pairs('arch', 1.15, UP, 1.6) if top == 'arch' else pairs('rect', 1.0, TOPR, 1.5, sill=True)
    regs += [Course(COURSE, COURSE + 0.2, proj=0.14), Wall(COURSE + 0.2, FRIEZE, WALL, per_bay=upper)]
    if top == 'arch':
        regs += [giant_arches(12.7, 1.7, width=0.4, medallion=0.28, mats=('stone', 'kstone')), Custom(colonnettes(UP))]
    regs += [zigzag(FRIEZE, FRIEZE + 0.35), Cornice(16.55, CORN, proj=0.25, drop=0.45), Parapet(CORN, PARA)]
    return regs + ([crenellation(PARA + 0.15, MERLON)] if merlons else [])


def colonnettes(win):
    def fn(ctx):  # slender stone shaft between the two lights of each bifora
        for c in ctx.centers:
            geom.column(ctx.acc, *ctx.fr.P(c, 0, 0.1)[:2], win[0], win[1] - 0.55, 0.08, 'stone', 8)
    return fn


# ---- east front: two long walls either side of the entrance tower ---------------------------------
for i, n in ((8, 7), (11, 8)):
    fr = b.edge(i)
    facade(b, fr, elev(), bays=n, margin=0.5, name='east#%d' % i)

# ---- entrance tower (cream stone, crenellated) ---------------------------------------------------
T = b.edge(10)
mid, TT = T.L / 2, 19.3
portal = Door(mid, w=2.0, v1=LANDING + 3.7, kind='rect', door_h=2.9, d=0.7, v0=LANDING)
facade(b, T, [
    Wall(0, 17.5, 'kstone', extra=[portal] + [Win(0.55, 6.6, 8.6, u=mid + k * 0.75, d=0.3) for k in (-1, 0, 1)]
         + [Win(0.65, 10.9, 12.9, u=mid + k * 0.85, d=0.3) for k in (-1, 0, 1)]
         + [Win(0.7, v0, v1, u=u, kind='rect', sill=True) for u in (0.9, T.L - 0.9) for v0, v1 in ((6.6, 8.2), (10.9, 12.6))]
         + [Win(0.7, 2.4, 4.6, u=T.L - 1.0, kind='rect', fill='dark')]),
    giant_arches(12.55, 1.55, at=[mid], medallion=0, mats=('stone', 'brick')),
    Cornice(17.5, 17.75, proj=0.2, drop=0.6), Parapet(17.75, TT, mat='kstone'), crenellation(TT + 0.15, 20.3, merlon=1.0, crenel=0.5, mat='kstone')],
    name='tower_front')
# portal: stepped archivolt on jambs, inscription panel, lamps
for r0, r1, w in ((1.6, 1.9, 0.45), (1.9, 2.2, 0.3)):
    geom.ring(b.B, T, mid, 7.7, r0, r1, w, 0.0, 'stone', seg=12, a1=3.14159)
    for s in (-1, 1):
        fbox(b.B, T, mid + s * r0 - (0 if s > 0 else r1 - r0), mid + s * r0 + (r1 - r0 if s > 0 else 0), LANDING, 7.7, w, 0.0, 'stone')
fbox(b.B, T, mid - 1.25, mid + 1.25, LANDING + 3.75, 6.35, 0.06, 0.0, 'stone')
facade(b, b.edge(9), [Wall(0, 17.5, 'kstone'), Cornice(17.5, 17.75, proj=0.2, drop=0.6), Parapet(17.75, TT, mat='kstone')], name='tower_return')
TOWER = [(268.7, 51.4), (275.0, 51.4), (275.0, 60.6), (268.7, 60.6)]
for p0, p1 in ((TOWER[0], TOWER[1]), (TOWER[2], TOWER[3]), (TOWER[3], TOWER[0])):
    facade(b, b.frame(p0, p1), [Wall(CORN, 17.5, 'kstone'), Cornice(17.5, 17.75, proj=0.2, drop=0.6), Parapet(17.75, TT, mat='kstone'),
                                crenellation(TT + 0.15, 20.3, merlon=1.0, crenel=0.5, mat='kstone')], name='tower_side')
b.flat_roof(TOWER, 17.75)

# ---- north front: NE corner tower (entrance, balcony) + five giant-arch bays ---------------------
NE = b.frame((268.2, 99.9), (261.2, 99.9))
ndoor = Door(3.3, w=1.6, v1=0.6 + 2.9, kind='rect', door_h=2.4, d=0.6, v0=0.6)
facade(b, NE, [Wall(0, PLINTH, 'stone', outline=door_notch(NE.L, ndoor, PLINTH, 0.6)),
               Wall(PLINTH, 16.55, 'kstone', extra=[ndoor, Win(1.3, 7.1, 9.4, u=3.3, hood=True, hood_mat='kstone', d=0.35),
                                                    Win(0.6, 11.0, 12.8, u=2.6), Win(0.6, 11.0, 12.8, u=4.0)],
                    outline=notched_band(NE.L, PLINTH, 16.55, ndoor, 0.6)),
               Cornice(16.55, CORN, proj=0.25, drop=0.45), Parapet(CORN, 18.0, mat='kstone'), crenellation(18.15, 19.0, merlon=1.1, crenel=0.5, mat='kstone')],
       name='ne_tower')
fbox(b.B, NE, 1.7, 4.9, 6.7, 6.95, 0.95, 0.0, 'stone')        # corbelled balcony: slab,
fbox(b.B, NE, 1.7, 4.9, 6.95, 7.85, 0.95, 0.8, 'stone')       # parapet,
for u in (1.9, 2.9, 3.7, 4.7):                                  # and stepped brackets
    fbox(b.B, NE, u - 0.13, u + 0.13, 6.2, 6.7, 0.8, 0.0, 'stone')
    fbox(b.B, NE, u - 0.13, u + 0.13, 5.8, 6.2, 0.45, 0.0, 'stone')
NE_T = [(261.2, 93.9), (268.2, 93.9), (268.2, 99.9), (261.2, 99.9)]
for p0, p1 in ((NE_T[3], NE_T[0]), (NE_T[0], NE_T[1]), (NE_T[1], NE_T[2])):
    facade(b, b.frame(p0, p1), [Wall(CORN, 18.0, 'kstone'), crenellation(18.15, 19.0, merlon=1.1, crenel=0.5, mat='kstone')], name='ne_tower_side')
N = b.frame((261.2, 99.9), (234.6, 99.8))
facade(b, N, elev(top='rect', merlons=False), bays=5, margin=0.6, name='north_front')
facade(b, b.edge(12), elev(top='rect'), bays=1, margin=0.6, name='north_east_end')

# ---- everything else: court, west and south sides -------------------------------------------------
b.wrap(lambda e: elev(top='rect', simple=True, merlons=False), bay=4.0, skip=(8, 9, 10, 11, 12, 14))
b.flat_roof(b.footprint, CORN)

# ---- site ------------------------------------------------------------------------------------------
yc = T.P(mid, 0)[1]
b.stair(x=(yc - 2.5, yc + 2.5), foot=281.0, top=276.9, height=LANDING, landing=275.0, steps=8, axis='x', rails=(yc - 0.9, yc + 0.9))
xn = NE.P(3.3, 0)[0]
b.stair(x=(xn - 1.6, xn + 1.6), foot=102.4, top=100.9, height=0.6, landing=99.9, steps=4)
b.hedge(236.0, xn - 2.2, 99.9, 101.4, h=1.0, curb='N')
for y0, y1 in ((16.0, yc - 3.1), (yc + 3.1, 98.5)):
    b.hedge(275.0, 276.6, y0, y1, h=1.0, curb='E')
b.paving([(276.9, yc - 2.5), (295.0, yc - 2.5), (295.0, yc + 2.5), (276.9, yc + 2.5)])
