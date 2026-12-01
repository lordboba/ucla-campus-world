"""Jules Stein Eye Institute (UCLA, opened 1966; Welton Becket and Associates - Wikidata Q6306029),
the original eye-institute building on Stein Plaza.

KNOWN: Commons photo 'Jules Stein Eye Institute.jpg' (DocFreeman24, CC BY-SA 4.0, May 2021) of the
east (plaza) front: a peristyle of tall, plain, square white travertine piers running the full
height and carrying a deep flat roof slab with a thick white fascia and a coffered soffit (beams at
and between the piers); behind it, rose / pink veined marble walls with groups of five or six tall
narrow windows per bay and floor; a travertine-framed glazed entrance; red-brick paving in a fan
pattern on the plaza. Lidar (data/procgen/massing/jules_stein_eye_institute.json): roof 15.1-16.4 m
above the plaza-level base over the main 35 x 66 m block; the footprint's southern ~28 m is a podium
whose deck is at plaza level (lidar -0.4 / -1.4 m); the ground falls ~7 m to the west and ~12 m to
the south-west, exposing lower storeys there.
ESTIMATED: the colonnade is taken to wrap all four sides (photo shows the east front and its north
corner); the wall line 3 m behind the piers; pier bay ~7.3 m; storey heights 3.8 m; the podium's
walls (travertine with punched windows) and the treatment of the lower storeys on the west side.
The lidar spike at the north edge (to 31.6 m) is read as a tree, not modelled.
"""

import math

from ucla_arch import *
from ucla_arch import geom
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism
import modernkit as mk
import mk_medsouth as ms

b = Building('jules_stein_eye_institute', osm='way/422876579')
ms.setup()
B, G = b.B, b.G

z0 = mk.ground_drop(b)
MAIN = [(30.9, -619.8), (-3.8, -619.9), (-3.6, -686.1), (31.1, -685.7)]
POD = [(-3.6, -686.1), (-1.9, -686.1), (-1.8, -710.5), (2.2, -710.5), (2.2, -710.0), (3.9, -710.0), (3.9, -714.8),
       (13.6, -714.8), (13.6, -713.9), (16.1, -713.9), (16.0, -701.5), (19.5, -701.5), (29.1, -691.9), (29.1, -685.7),
       (31.1, -685.7)]
SOFFIT, ROOF = 14.9, 16.3
INSET = 3.0
BAY = 7.3
LV = [-7.6, -3.8, 0.0, 3.8, 7.6, 11.3]
WIN = [(z + 0.8, z + 3.0) for z in LV]

# ---------------------------------------------------------------- marble box behind the colonnade
inner = mk.offset(MAIN, -INSET)


def grouped_centres(L, nb, per=5, w=0.85, gap=0.22):
    cs = []
    for k in range(nb):
        c = L * (k + 0.5) / nb
        span = per * w + (per - 1) * gap
        for j in range(per):
            cs.append(c - span / 2 + w / 2 + j * (w + gap))
    return cs


for i, fr, L in mk.edge_frames(inner):
    Lo = L + 2 * INSET
    nb = max(1, int(round(Lo / BAY)))
    # same bays as the piers outside: pier centres at u = INSET-1 + k*(Lo-2)/nb in the outer frame
    cs = [c - INSET for c in grouped_centres(Lo, nb)]
    cs = [c for c in cs if 0.6 < c < L - 0.6]
    east = abs(fr.n.x) > 0.9 and fr.n.x > 0
    if east:   # leave the middle bay for the entrance
        mid = L / 2
        cs = [c for c in cs if abs(c - mid) > 3.4]
    mk.punched('marble_rose', WIN, win_w=0.85, centers=cs, glass='glass_curtain', recess=0.18)(B, fr, 0.0, L, z0, SOFFIT)
    b._note_frame(fr)
    if east:
        mid = L / 2
        # travertine-framed glazed entrance: frame, lintel with the name band left blank, glass
        fbox(B, fr, mid - 3.2, mid + 3.2, 0.0, 5.0, 0.35, 0.0, 'marble')
        shape(B, fr, rect_pts(mid - 2.7, mid + 2.7, 0.0, 3.6), w0=0.36, mat='glass_curtain')
        fbox(B, fr, mid - 2.7, mid + 2.7, 2.6, 2.75, 0.45, 0.36, 'alum')
        for uu in (mid - 0.9, mid + 0.9):
            fbox(B, fr, uu - 0.04, uu + 0.04, 0.0, 3.6, 0.42, 0.36, 'alum')
b.flat_roof(inner, SOFFIT - 0.01)   # hidden ceiling plane; keeps the roof checks happy

# ---------------------------------------------------------------- roof slab, fascia, coffered soffit
prism(B, MAIN, ROOF - 1.4, ROOF, 'marble', top=False)
b.flat_roof(MAIN, ROOF)
P = geom.ccw(MAIN)
for i in range(len(P)):
    a, c = P[i], P[(i + 1) % len(P)]
    ia, ic = inner[i], inner[(i + 1) % len(P)]
    B.oface([(a[0], a[1], ROOF - 1.4), (c[0], c[1], ROOF - 1.4), (ic[0], ic[1], ROOF - 1.4), (ia[0], ia[1], ROOF - 1.4)],
            'soffit', (0, 0, -1), 0.7)
for i, fr, Lo in mk.edge_frames(MAIN):
    nb = max(1, int(round(Lo / BAY)))
    us = [1.0 + k * (Lo - 2.0) / nb for k in range(nb + 1)]
    for k, uu in enumerate(us):
        # piers: square travertine shafts from the ground to the soffit
        fbox(B, fr, uu - 0.65, uu + 0.65, z0, ROOF - 1.4, -0.25, -1.75, 'marble')
        # coffer beams at each pier and mid-bay
        for ub in ([uu] + ([(uu + us[k + 1]) / 2] if k < nb else [])):
            if 0.8 < ub < Lo - 0.8:
                fbox(B, fr, ub - 0.2, ub + 0.2, ROOF - 2.1, ROOF - 1.4, -0.3, -INSET, 'marble')
    # edge beam inside the fascia
    fbox(B, fr, 0.3, Lo - 0.3, ROOF - 2.1, ROOF - 1.4, -0.3, -0.75, 'marble')

# low rooftop units (lidar 16.8-18.1 m)
for (x0, x1, y0, y1) in ((12.4, 16.4, -671.0, -664.5), (11.4, 16.9, -674.5, -671.0), (12.9, 20.4, -639.0, -634.5),
                         (11.4, 16.4, -634.5, -631.5)):
    mk.penthouse(b, mk.rect(x0, x1, y0, y1), ROOF, 1.5, mat='mech')

# ---------------------------------------------------------------- south podium: deck at plaza level
PODZ = -0.4
for i, fr, L in mk.edge_frames(POD):
    mid = fr.P(L / 2, 0, 0.4)
    if ms._pip((mid.x, mid.y), MAIN):
        b._note_frame(fr)
        continue
    mk.punched('travertine', [(z + 0.9, z + 2.8) for z in LV[:2]], bay=3.6, win_w=1.4, glass='glass_dark')(B, fr, 0.0, L, z0, PODZ)
    fbox(B, fr, 0.0, L, PODZ, PODZ + 1.05, 0.0, -0.3, 'travertine')        # deck balustrade
    b._note_frame(fr)
b.flat_roof(POD, PODZ, mat='flatroof')
b.paving(POD, z=PODZ + 0.02, mat='bricktread')
xs = [p[0] for p in POD]; ys = [p[1] for p in POD]
b.ramp(min(xs), max(xs), min(ys), -686.2, 'x', min(xs), PODZ, max(xs), PODZ)

# ---------------------------------------------------------------- east entry plaza (red brick)
b.paving(mk.rect(31.1, 37.0, -664.0, -642.0), z=0.03, mat='bricktread')

# open the OSM building passages / arcades the game cuts through this footprint (modernkit.passage)
mk.passages(b)
