"""Theta Xi (ΘΞ), 629 Gayley Avenue; OSM way/230058826, built 1939 per OSM ("one of the first
houses built on this campus ... built around a large oak tree", 1940 yearbook).

GRADE B: a 1938 yearbook patio photo (PDF p.388, public domain; identification low confidence):
smooth light stucco, two pairs of tall glazed French doors in dark-stained frames set in deep
reveals, a small multi-pane casement window. Reproduced: light stucco, dark-framed multi-pane
casements, French doors onto the rear (campus-facing) side. Roof form/material and the street
front are approximations (Mediterranean clay tile assumed).
References: data/arch/theta_xi/refs/notes.json.
"""

import housekit as hk

S = hk.SPANISH.replace(wall_color=(0.91, 0.88, 0.81), win='c3x2', win_frame=(0.24, 0.17, 0.11), door_arch=False)
h = hk.House('theta_xi', 'way/230058826', S, letters='ΘΞ', storeys=2)
h.roof()
h.door()
back = max((e for e in h.E if e['length'] > 8 and e['i'] != h.front),
           key=lambda e: -(h.edge(e['i']).n.x * h.edge(h.front).n.x + h.edge(e['i']).n.y * h.edge(h.front).n.y))['i']
fb = h.edge(back)
fd = hk.door_mat((0.24, 0.17, 0.11), 'glazed')
for uc in (fb.L * 0.35, fb.L * 0.65):
    h.door(back, u=uc, w=1.5, h=2.4, mat=fd, double=False, surround='none', steps=False)
h.letters_default()
h.finish()
