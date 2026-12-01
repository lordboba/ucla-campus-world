"""Lambda Chi Alpha (ΛΧΑ), 10918 Strathmore Drive; OSM way/230058820, built 1950.

GRADE A (from a drawing): the Southern Campus yearbook 1950, PDF page 355 (public domain;
data/arch/lambda_chi_alpha/refs/notes.json), prints the architect's rendering of the then-new
house from a front corner. Reproduced from it: an International-Style flat-roofed box with a thin
coping; ribbons of identical windows; deep projecting horizontal balcony/sunshade bands across the
street front between the floors; a recessed, fully glazed ground floor; the entry at the right
(west) end under a flat canopy on posts, with the letters ΛΧΑ on the wall beside it.
Departures, stated: the rendering shows two storeys, but the lidar height (OSM 11.3 m) needs three,
so a third storey in the same vocabulary is added (the house was probably extended; no source says
when). Rear and sides are not in the rendering (plain modern windows). Colours are a guess (light
stucco, dark frames). The rendering's separate low wing at the left is not modelled: the footprint
has no separate block there.
"""

import housekit as hk

S = hk.MODERN.replace(wall_color=(0.90, 0.89, 0.85), win_frame=(0.18, 0.18, 0.17), trim_color=(0.95, 0.95, 0.93),
                      storey=3.3, win='grid 1x2', win_w=1.4, win_h=1.5)
F0 = 0.3
F1, F2 = F0 + 3.3, F0 + 6.6
TOP = F0 + 9.9 + 0.6
h = hk.House('lambda_chi_alpha', 'way/230058820', S, letters='ΛΧΑ', floor0=F0, storeys=3, eave=TOP, front=2)
h.mass(None, TOP, roof='slab', over=0.3)

FR = 2                      # street front on Strathmore Drive (north-east facing)
fr = h.edge(FR)
h.cfg(FR, skip=True)
DOOR = 10.6
h.ribbon(FR, F0 + 0.1, F1 - 0.45, u0=0.6, u1=DOOR - 1.2, pane=1.6)          # recessed, fully glazed ground floor
h.ribbon(FR, F1 + 0.75, F2 - 0.35, u0=0.6, pane=1.15)                        # upper ribbons of identical windows
h.ribbon(FR, F2 + 0.75, TOP - 0.6, u0=0.6, pane=1.15)
h.door(FR, u=DOOR, w=1.8, h=2.4, double=True, surround='none', steps=True, landing=2.2)
h.balcony(FR, 0.0, fr.L, F1, depth=1.5, rail='solid', brackets=False)       # projecting bands between floors
h.balcony(FR, 0.0, fr.L, F2, depth=1.5, rail='solid', brackets=False)
h.portico(FR, DOOR - 1.4, fr.L - 0.2, 2.2, cols=2, order='square', col_r=0.1, top=F0 + 2.9, roof='flat', steps=False)
h.letter_board(FR, DOOR + 1.0 + 0.95, F0 + 1.55, size=0.45, board=None, color='blue')
h.finish()
