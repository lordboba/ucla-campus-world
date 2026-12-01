"""Sigma Nu (ΣΝ), 601 Gayley Avenue; OSM way/230058825, built 1940.

GRADE B (text): yearbooks describe an English Tudor house begun in February 1940, by 1960 nicknamed
"The Castle". Reproduced: Tudor Revival massing - steep roofs (hipped here: the footprint's narrow jogs make spiky gables), multi-pane casements, a
round-arched plank door; two storeys with the upper rooms partly in the steep roof, to fit the lidar
height (OSM 12.1 m). Half-timbering is NOT added: no source shows it. No photo; walls, colours
and details are an approximation.
References: data/arch/sigma_nu/refs/notes.json.
"""

import housekit as hk

S = hk.TUDOR.replace(wall=hk.stucco((0.86, 0.82, 0.73)), roof_mat=hk.shingle((0.30, 0.29, 0.28)))
h = hk.House('sigma_nu', 'way/230058825', S, letters='ΣΝ', storeys=2)
h.roof('hip', pitch=1.0, snap=1.6)
h.door()
h.letters_default()
h.finish()
