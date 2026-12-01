"""Pi Kappa Phi (ΠΚΦ), 679 (street not tagged); OSM way/184948411 (built 1990 per OSM start_date,
height 12.3 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The modern style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/pi_kappa_phi/refs/notes.json.
"""

import housekit as hk

h = hk.House('pi_kappa_phi', 'way/184948411', hk.MODERN, letters='ΠΚΦ', storeys=3)
h.roof('flat')
h.door()
h.letters_default()
h.finish()
