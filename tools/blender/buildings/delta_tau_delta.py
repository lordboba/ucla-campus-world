"""Delta Tau Delta (ΔΤΔ), address not published in OSM; OSM way/230372383 (built 1939 per OSM start_date,
height 12.0 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The colonial style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/delta_tau_delta/refs/notes.json.
"""

import housekit as hk

h = hk.House('delta_tau_delta', 'way/230372383', hk.COLONIAL, letters='ΔΤΔ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
