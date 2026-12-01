"""Zeta Beta Tau (ΖΒΤ), 10924 Strathmore Drive; OSM way/230058828 (built 1938 per OSM start_date,
height 13.5 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The colonial style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/zeta_beta_tau/refs/notes.json.
"""

import housekit as hk

h = hk.House('zeta_beta_tau', 'way/230058828', hk.COLONIAL, letters='ΖΒΤ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
