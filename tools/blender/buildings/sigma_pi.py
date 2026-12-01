"""Sigma Pi (ΣΠ), 612 Landfair Avenue (1950 yearbook); OSM way/230372388, built 1930.

GRADE B (text): the 1950 yearbook calls it a "southern mansion". Reproduced as a Southern Colonial
Revival house: white walls, a two-storey columned portico on the street front, shuttered sash
windows, hipped shingle roof. The portico is the one feature the description implies; its size,
column count and everything else are an approximation (no photo).
References: data/arch/sigma_pi/refs/notes.json.
"""

import housekit as hk

S = hk.COLONIAL.replace(wall=hk.brick('red', paint=(0.94, 0.93, 0.90)), roof_mat=hk.shingle((0.34, 0.34, 0.33)))
h = hk.House('sigma_pi', 'way/230372388', S, letters='ΣΠ', storeys=2)
h.roof()
fr = h.edge(h.front)
u = h.door(steps=False, surround='casing')
W = min(9.0, fr.L - 2.0)
u0 = min(max(u - W / 2, 0.6), fr.L - 0.6 - W)
h.portico(h.front, u0, u0 + W, 2.6, cols=4, top=h.eave - 0.05, col_r=0.24, roof='pediment', pitch=0.35)
h.letter_board(h.front, u0 + W / 2, h.eave - 0.05 - 0.22, size=0.3, board=None, color='blue', out=2.6, proud=0.02)
h.finish()
