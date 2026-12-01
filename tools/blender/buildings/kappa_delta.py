"""Kappa Delta (ΚΔ), 800 (street not tagged); OSM way/422242496 (built 1932 per OSM start_date,
height 7.1 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/kappa_delta/refs/notes.json.
"""

import housekit as hk

h = hk.House('kappa_delta', 'way/422242496', hk.SPANISH, letters='ΚΔ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
