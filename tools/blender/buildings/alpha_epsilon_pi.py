"""Alpha Epsilon Pi (ΑΕΠ, per the OSM name tag), 645 [Landfair Ave]; OSM way/113902574 (housenumber 645,
street untagged; Landfair is its nearest street, Roebling Ave the other side of the corner), built 1941.

GRADE A: the Southern Campus yearbook 1950, PDF page 367 (public domain;
data/arch/alpha_epsilon_pi/refs/notes.json) photographs "645 Landfair ... a large corner lot",
then the house of a different chapter (Phi Sigma Delta). The building is what is reproduced; the
letter board carries the chapter OSM names today. Reproduced from the photo, seen from the corner:
a white house with low-pitched hipped roofs; at the left a two-storey block with a plain chimney at
its far end, multi-pane windows and a flight of steps up to the entrance, with letters mounted on
the wall between the two floors; at the right a one-storey wing with a bowed multi-pane bay window
and shuttered windows; clipped hedges in front.
Generic (not in the photo): the rear and north elevations, roof colour (photo is B/W), the bay
is canted rather than curved (low-poly), cypresses and the palm (planting is the game's).
"""

import housekit as hk

S = hk.COLONIAL.replace(wall=hk.stucco((0.93, 0.92, 0.89)), win='c3x2', win_w=1.1, win_h=1.6, storey=2.9,
                        shutters=(0.20, 0.22, 0.21), pitch=0.35, roof_mat=hk.shingle((0.52, 0.51, 0.49)))
F0 = 1.2
WEST = [(-447.1, -530.7), (-451.9, -532.4), (-450.2, -537.3), (-455.2, -539.1), (-457.8, -532.3), (-465.2, -535.0),
        (-461.9, -544.2), (-447.1, -545.7)]
EAST = [(-447.1, -545.7), (-438.8, -542.4), (-439.0, -542.0), (-434.9, -540.4), (-436.0, -537.8), (-429.9, -535.4),
        (-431.6, -531.0), (-432.8, -531.4), (-435.0, -525.7), (-442.8, -528.7), (-442.6, -529.1), (-447.1, -530.7)]
E2 = F0 + 2 * 2.9 + 0.35
E1 = F0 + 2.9 + 0.35
h = hk.House('alpha_epsilon_pi', 'way/113902574', S, letters='ΑΕΠ', floor0=F0, storeys=2, eave=E2, front=4)
h.mass(WEST, E2, roof='hip', pitch=0.35)
h.mass(EAST, E1, roof='hip', pitch=0.35, adjoining=[WEST])
h.cfg(5, storeys=[0], bays=2)
h.cfg(7, storeys=[0])
h.cfg(9, storeys=[0])
for i in (8, 10, 11, 12, 13):
    h.cfg(i, storeys=[0])
h.cfg(15, storeys=[0, 1])

h.door(4, u=10.5, w=1.1, h=2.3, surround='casing', landing=1.3)
h.letter_board(4, 5.2, F0 + 2.9 - 0.25, size=0.5, board=None, color='blue')
h.bay(5, 4.4, w=3.4, depth=0.9, z0=F0, z1=F0 + 2.55)
h.chimney(-462.4, -539.2, w=1.0, d=0.7, top=E2 + 2.6)
# clipped hedges along the front lawn
f4, f5 = h.edge(4), h.edge(5)
a, b = f4.P(0.5, 0, 3.0), f4.P(9.4, 0, 3.0)
h.hedge([(a[0], a[1]), (b[0], b[1])], h=1.0, t=0.7)
a, b = f5.P(1.0, 0, 3.2), f5.P(8.5, 0, 3.2)
h.hedge([(a[0], a[1]), (b[0], b[1])], h=1.0, t=0.7)
h.finish()
