"""Beta Theta Pi (ΒΘΠ), 581 Gayley Avenue; OSM way/185084339 (built 1930 per OSM start_date,
height 9.2 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/beta_theta_pi/refs/notes.json.
"""

import housekit as hk

h = hk.House('beta_theta_pi', 'way/185084339', hk.SPANISH, letters='ΒΘΠ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
