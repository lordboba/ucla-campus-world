"""Beta Theta Pi (ΒΘΠ), 581 Gayley Avenue; OSM way/185084339, built 1930.

GRADE B: a 1938 yearbook detail photo (Southern Campus 1938, PDF p.366, public domain) of an upper
balcony "overlooking Gayley Avenue": smooth white stucco, a thin wrought-iron railing with large
scrolls, timber brackets, dark shutters. Reproduced: white stucco walls, dark shutters, an iron
balcony on brackets on the Gayley (east) front. Everything else - roof form and material
(Mediterranean clay tile assumed from the stucco-and-ironwork idiom), window pattern, massing
beyond the footprint - is a period approximation, not seen in any source.
References: data/arch/beta_theta_pi/refs/notes.json.
"""

import housekit as hk

S = hk.SPANISH.replace(wall_color=(0.94, 0.93, 0.90), shutters=(0.16, 0.13, 0.10), win='c3x2')
h = hk.House('beta_theta_pi', 'way/185084339', S, letters='ΒΘΠ', storeys=2, front=11)
h.roof()
h.door(11, u=5.0, w=1.2, h=2.4)
fr = h.edge(11)
h.balcony(11, 7.0, 11.0, h.floor(1), depth=1.0, rail='iron', mat=hk.paint((0.30, 0.20, 0.12)))
h.letters_default()
h.finish()
