"""Alpha Epsilon Pi (ΑΕΠ), 645 (street not tagged); OSM way/113902574 (built 1941 per OSM start_date,
height 8.3 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The colonial style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/alpha_epsilon_pi/refs/notes.json.
"""

import housekit as hk

h = hk.House('alpha_epsilon_pi', 'way/113902574', hk.COLONIAL, letters='ΑΕΠ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
