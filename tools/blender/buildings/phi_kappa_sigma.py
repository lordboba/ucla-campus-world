"""Phi Kappa Sigma (ΦΚΣ), 10938 Strathmore Drive; OSM way/230058822 (built 1929 per OSM start_date,
height 13.2 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/phi_kappa_sigma/refs/notes.json.
"""

import housekit as hk

h = hk.House('phi_kappa_sigma', 'way/230058822', hk.SPANISH, letters='ΦΚΣ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
