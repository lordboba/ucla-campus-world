"""Sigma Chi (ΣΧ), 459 [Gayley Ave] (OSM housenumber; street untagged); OSM way/231967303, opened 1959.

GRADE A: one exterior photograph - the Southern Campus yearbook 1960, PDF page 409 (public domain;
data/arch/sigma_chi/refs/notes.json) - shows the whole street front from Gayley Avenue below.
Reproduced from it: a mid-century modern house of two long flat-roofed storeys with thin
projecting slab eaves; an upper ribbon of windows behind a projecting solid balcony band; a
recessed, fully glazed lower storey behind a low solid parapet band; a taller plain block at the
left (south-east) end with a narrow vertical window strip; a straight concrete stair with solid
cheek walls up from the street to the entry. Smooth light walls, dark metal window frames.
Not in the photo, so generic: the rear and side elevations (plain modern windows), the exact
pane rhythm, and the colours (the photo is black and white). The lidar shows the street only
~1.2 m below the house front, so the bank is lower than the 1960 photo's low viewpoint suggests.
The chapter's letters are on a plain board (no letters are legible in the photo).
"""

import math
import housekit as hk
from ucla_arch.geom import Frame

S = hk.MODERN.replace(wall_color=(0.88, 0.87, 0.83), win_frame=(0.16, 0.16, 0.16), trim_color=(0.93, 0.93, 0.91),
                      storey=3.0, win='grid 1x2', win_w=1.6, win_h=1.5)
F0, F1, TOP = 1.0, 4.0, 7.3
h = hk.House('sigma_chi', 'way/231967303', S, letters='ΣΧ', floor0=F0, storeys=2, eave=TOP, front=3)
h.mass(None, TOP, roof='slab', over=0.6)

# --- tower at the south-east (left) end of the street front
C = (-766.7, -78.5)
d1 = (-0.853, 0.523)      # along edge 1 (street front, NE-facing)
d0 = (-0.526, -0.851)     # along edge 0 reversed (SE side)
T = 4.6
tw = [C, (C[0] + T * d1[0], C[1] + T * d1[1]), (C[0] + T * (d1[0] + d0[0]), C[1] + T * (d1[1] + d0[1])), (C[0] + T * d0[0], C[1] + T * d0[1])]
ftw = Frame(C, (C[0] + T * d1[0], C[1] + T * d1[1]))
h.tower(tw, TOP + 1.9, strip=(ftw, T / 2, F0 + 0.6, TOP + 0.9, 0.55))

# --- street front: edges 1, 3 (main front, NE-facing) and 5 (right wing beyond the jog)
for i in (1, 3, 5):
    h.cfg(i, skip=True)
dark = hk.paint((0.42, 0.42, 0.40), name='hk_sigchi_dark')
h.cfg(5, skip=True, wall=dark)
UP0, UP1 = F1 + 1.25, TOP - 0.35            # upper ribbon ~1.4 m over a ~1.2 m solid band
h.ribbon(1, UP0, UP1, u0=T + 0.4, mullion_mat=h.trim)
h.ribbon(3, UP0, UP1, mullion_mat=h.trim)
h.ribbon(5, UP0, UP1, u0=4.6, mullion_mat=h.trim)
h.ribbon(1, F0 + 0.15, F1 - 0.4, u0=T + 0.4)
h.ribbon(3, F0 + 0.15, F1 - 0.4, u1=13.2)
h.door(3, u=14.3, w=1.6, h=2.4, double=True, surround='none', steps=False)
# deep solid spandrel band along the main front (casts the lower storey into shadow)
for i, u0, u1 in ((1, T, h.edge(1).L), (3, 0.0, h.edge(3).L)):
    h.balcony(i, u0, u1, F1, depth=1.8, rail='solid', rail_h=1.2, brackets=False)
for i in (1, 3):   # panel joints every ~3 m on the band
    fr = h.edge(i)
    u = 3.0
    while u < fr.L - 0.5:
        hk.fbox(h.B, fr, u - 0.03, u + 0.03, F1 + 0.05, F1 + 1.15, 1.83, 1.78, dark)
        u += 3.0
# closed box projecting at the junction of the main front and the right wing
f5 = h.edge(5)
hk.fbox(h.B, f5, 0.0, 3.6, F1 - 0.2, TOP - 0.3, 2.6, 0.0, h.wall)
# smooth flat-topped plinth at the building line: light under the left part, dark under the glazing
for i, u0, u1, m in ((1, T, h.edge(1).L, h.wall), (3, 0.0, 6.0, h.wall), (3, 6.0, h.edge(3).L, dark), (5, 4.2, f5.L, dark)):
    fr = h.edge(i)
    hk.fbox(h.G, fr, u0, u1, -1.5, F0 + 0.1, 0.25, 0.0, m)
# straight flight parallel to the front, rising left to right to the entry, raking solid side wall
h.side_stair(3, 14.3, 0.3, 1.9, F0, direction=-1)

# --- letters on the tower face, above the window strip
h.letter_board(1, T / 2, TOP + 1.35, size=0.55, board=None)
h.finish()
