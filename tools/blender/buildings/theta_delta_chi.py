"""Theta Delta Chi (ΘΔΧ), 547 Gayley Avenue (1950 yearbook); OSM way/231967244, built 1935.

GRADE B (text): the 1950 yearbook calls it a "large Spanish-style house" with a rear patio and pool.
Reproduced: Spanish Colonial Revival - stucco walls, clay barrel-tile roof, arched door, casements.
No photo: proportions, colours and all details are an approximation.
References: data/arch/theta_delta_chi/refs/notes.json.
"""

import housekit as hk

h = hk.House('theta_delta_chi', 'way/231967244', hk.SPANISH, letters='ΘΔΧ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
