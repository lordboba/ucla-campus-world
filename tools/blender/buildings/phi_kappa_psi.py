"""Phi Kappa Psi (ΦΚΨ), 613 Gayley Avenue; OSM way/230058821 (built 2013 per OSM start_date,
height 14.3 m, 4 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The modern style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/phi_kappa_psi/refs/notes.json.
"""

import housekit as hk

h = hk.House('phi_kappa_psi', 'way/230058821', hk.MODERN, letters='ΦΚΨ', storeys=4)
h.roof('flat')
h.door()
h.letters_default()
h.finish()
