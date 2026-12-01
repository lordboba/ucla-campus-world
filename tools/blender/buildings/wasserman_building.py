"""Edie & Lew Wasserman Building (UCLA Stein Eye Institute clinical building, 2014; Richard Meier &
Partners), west of the Jules Stein Eye Institute. OSM way/422876545 "Wasserman Building".

KNOWN (lidar data/procgen/massing/wasserman_building.json, heights above the base): a long bar with
its main roof at 23.5 m, a set-back top storey over its middle (x -86..-40) to 26.9 m, two small
stair / lift towers at the ends to 28.1 m, and a low south wing at 14.7 m. Date (2014) from Wikidata
Q105771343; architect and the white-panel / glass / horizontal-fin vocabulary from the brief and the
firm's well-known style.
ESTIMATED (no photograph could be fetched - Commons has none of this building): which facades are
glazed (curtain wall with a white mullion grid on the long north front and the wing's south front),
white square metal panels on the ends and solid bays, horizontal sunshade blades on the south
(sunny) faces of the bar above the wing, storey heights (4.5 m ground, then 3.9 m), the entry
canopy at the game's entrance point (north-east re-entrant corner).
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox
import modernkit as mk
import mk_medsouth as ms

b = Building('wasserman_building', osm='way/422876545')
ms.setup()

z0 = mk.ground_drop(b)
LV = [0.0, 4.5, 8.4, 12.3, 16.2, 20.1]

BAR = [(-98.7, -620.6), (-98.8, -629.0), (-96.7, -629.2), (-96.8, -628.6), (-94.8, -628.6), (-94.8, -637.3),
       (-91.4, -637.3), (-91.4, -639.6), (-93.5, -639.6), (-93.5, -640.6), (-84.4, -640.6), (-84.4, -641.2),
       (-68.2, -641.2), (-27.0, -641.2), (-27.0, -639.2), (-27.0, -637.3), (-24.9, -637.3), (-24.9, -627.8),
       (-27.2, -627.8), (-27.2, -625.6), (-33.7, -625.9), (-33.7, -623.0), (-31.8, -622.9), (-31.8, -622.0),
       (-47.9, -621.9), (-47.9, -622.4), (-54.6, -622.4), (-54.5, -620.4)]
WING = [(-68.2, -641.2), (-68.2, -642.3), (-70.2, -642.3), (-70.2, -646.1), (-68.1, -646.1), (-68.1, -648.1),
        (-75.1, -648.1), (-75.0, -651.6), (-27.1, -651.5), (-27.1, -647.7), (-33.6, -647.7), (-33.6, -646.5),
        (-16.8, -646.4), (-16.8, -640.3), (-14.2, -640.3), (-14.2, -639.2), (-27.0, -639.2), (-27.0, -641.2)]
TOP = mk.rect(-86.0, -40.0, -637.6, -624.0)
TOWER_E = mk.rect(-33.5, -26.0, -637.0, -628.5)
TOWER_W = mk.rect(-93.8, -90.5, -637.0, -628.6)

curtain = mk.curtain(glass='glass_curtain', frame='alum_white', mull=1.5, floor=3.9, z_floor0=LV[1], mw=0.09, md=0.22,
                     spandrel='panel_white', spandrel_h=0.9)
panels = mk.punched('panel_white', [(z + 1.0, z + 3.0) for z in LV], bay=3.0, win_w=1.5, glass='glass_curtain',
                    recess=0.15)
base = mk.storefront(glass='glass_curtain', frame='alum_white', mull=1.5, wall='panel_white')


def skin_for(zi, fr, kind):
    L = fr.L
    n = fr.n
    if zi >= 2:                                   # top storey and towers: white panels
        return 'panel_white' if zi >= 3 else mk.ribbon('panel_white', [(23.5 + 0.6, 23.5 + 2.7)], glass='glass_curtain', mull=1.5)
    if L < 6.0:                                   # jogs and returns: plain white panels
        return 'panel_white'
    if zi == 0 and n.y > 0.9:                     # long north front: glazed with a white grid, white end bays
        body = mk.split([(6.0, panels), (-6.0, curtain), (L, panels)]) if L > 20 else curtain
        return mk.stack([(LV[1], base), (99, body)])
    if zi == 0 and n.y < -0.9:                    # bar's south face above the wing: glass + sunshade blades
        return mk.with_louvers(curtain, [z + 3.0 for z in LV[1:]], depth=1.1, t=0.08, mat='alum_white', blades=2, gap=0.35)
    if zi == 1 and n.y < -0.9:                    # wing's south front
        return mk.stack([(LV[1], base), (99, mk.with_louvers(curtain, [z + 3.0 for z in LV[1:3]], depth=1.0, t=0.08,
                                                               mat='alum_white', blades=2, gap=0.35))])
    return panels


ms.zoned(b, [(BAR, 23.5, 0.4), (WING, 14.7, 0.4), (TOP, 26.9, 0.3), (TOWER_E, 28.1, 0.0), (TOWER_W, 28.1, 0.0)],
         z0, skin_for, parapet_mat='panel_white', coping='alum_white')

# entry canopy at the north-east re-entrant corner (game entrance -33.7, -624.3)
mk.canopy(b.B, Frame((-31.8, -622.0), (-47.9, -621.9)), 0.5, 14.0, LV[1] - 0.3, 3.2, t=0.4, mat='panel_white',
          posts=[3.0, 8.0, 13.0])
