"""Kappa Kappa Gamma (ΚΚΓ), 741 (street not tagged); OSM way/422245517 (built 1933 per OSM start_date,
height 9.3 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/kappa_kappa_gamma/refs/notes.json.
"""

import housekit as hk

h = hk.House('kappa_kappa_gamma', 'way/422245517', hk.SPANISH, letters='ΚΚΓ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
