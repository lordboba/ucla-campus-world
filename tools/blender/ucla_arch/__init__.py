"""ucla_arch: a kit for the campus Romanesque Revival buildings (Royce, Powell, Haines, Kaplan, ...).

Write a building as a short spec file in tools/blender/buildings/<slug>.py:

    from ucla_arch import *
    b = Building('haines_hall', osm='way/422876570')
    S = ROMANESQUE                      # measured register heights (override per building)
    facade(b, b.edge(3), bays=9, registers=romanesque_registers(S))
    b.gable_roof(...)

and run it headless (never in the shared live Blender):

    tools/blender/arch build buildings/haines_hall.py --views aerial,street:N --export

See tools/blender/README.md for the workflow and the element catalogue.
"""

from . import geom, materials, site_data
from .building import Building, current
from .facade import (Arcade, Course, Cornice, Custom, Door, Gable, Medallions, Oculus, Ornament, Parapet,
                     Register, Wall, Win, bay_centers, facade, registers_above)
from .parts import Part
from .geom import Acc, Frame, beam, box, circle_pts, column, fbox, ngon, prism, pyramid, rect_pts, ring, shape, star
from .style import ROMANESQUE, Style, romanesque_registers

__all__ = [
    'Building', 'current', 'facade', 'bay_centers', 'Register', 'Wall', 'Course', 'Arcade', 'Medallions', 'Cornice',
    'Parapet', 'Ornament', 'Gable', 'Custom', 'Win', 'Door', 'Oculus', 'Acc', 'Frame', 'beam', 'box', 'circle_pts',
    'column', 'fbox', 'ngon', 'prism', 'pyramid', 'rect_pts', 'ring', 'shape', 'star', 'ROMANESQUE', 'Style',
    'romanesque_registers', 'geom', 'materials', 'site_data', 'Part', 'registers_above',
]
