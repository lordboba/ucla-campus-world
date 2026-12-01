"""Shared pieces for the two Evelyn and Mo Ostin Music Center buildings (Kevin Daly Architects,
completed 2014-15): the red horizontal timber-plank rainscreen and the white-framed racks of cream
sunscreen blades on the glazed corner. Used by buildings/ostin_music_center_a.py and _b.py."""

import math

import numpy as np

from ucla_arch import materials, textures
from ucla_arch.geom import fbox

TILE = (4.8, 2.4)


def _planks(seed=91):
    """Random-length horizontal boards (0.3 m courses) in mixed red-cedar tones with thin dark gaps."""
    def make():
        W, H = 1024, 512
        U, V = textures.uv_grid(W, H, *TILE)
        rows = 8
        rh = TILE[1] / rows
        r = np.random.default_rng(seed)
        tones = np.array([(0.55, 0.22, 0.13), (0.62, 0.27, 0.16), (0.50, 0.19, 0.12), (0.66, 0.31, 0.19),
                          (0.58, 0.24, 0.15), (0.47, 0.18, 0.11)])
        col = np.zeros((H, W, 3)); hgt = np.ones((H, W))
        row = np.minimum((V / rh).astype(int), rows - 1)
        for k in range(rows):
            cuts = [0.0]
            while cuts[-1] < TILE[0]:
                cuts.append(cuts[-1] + r.uniform(1.3, 3.6))
            cuts[-1] = TILE[0]
            m = row == k
            for i in range(len(cuts) - 1):
                sel = m & (U >= cuts[i]) & (U < cuts[i + 1])
                col[sel] = tones[r.integers(len(tones))] * r.uniform(0.92, 1.08)
                hgt[sel] = r.uniform(0.6, 1.0)
                gap = sel & (U < cuts[i] + 0.012)
                col[gap] *= 0.6; hgt[gap] = 0.0
        gap = (V % rh) < 0.012
        col[gap] *= 0.6; hgt[gap] = 0.0
        n = textures.vnoise(W, H, 80, 8, 3, seed + 1)
        col = col * (0.9 + 0.2 * n)[..., None]
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(hgt, 2.5)}
    return make


def setup():
    materials.define('wood_planks', texture=_planks(), tile=TILE, rough=0.7, nstrength=0.8)
    materials.define('blade_cream', color=(0.86, 0.76, 0.52), rough=0.6)
    materials.define('frame_white', color=(0.88, 0.87, 0.83), metal=0.2, rough=0.45)


def louver_racks(acc, fr, u0, u1, z0, z1, w=1.1, pitch=1.5, rack_w=1.0, blade_h=0.24, blade_pitch=0.36, angle=40.0):
    """Racks of tilted sunscreen blades standing w out from a wall (frame fr, +w outside): one rack
    every `pitch` metres along u; each rack is a white ladder frame (rack_w deep, perpendicular to the
    wall) holding a vertical stack of cream blades turned `angle` degrees about the vertical."""
    n = max(1, int(round((u1 - u0) / pitch)))
    a = math.radians(angle)
    du, dw = math.cos(a) * rack_w / 2, math.sin(a) * rack_w / 2
    for k in range(n + 1):
        u = u0 + (u1 - u0) * k / n
        # ladder: two verticals (front/back) + base outrigger
        for ww in (w - rack_w / 2, w + rack_w / 2):
            fbox(acc, fr, u - 0.03, u + 0.03, z0, z1, ww + 0.03, ww - 0.03, 'frame_white')
        fbox(acc, fr, u - 0.03, u + 0.03, z0 - 0.08, z0, w + rack_w / 2, 0.0, 'frame_white')
        z = z0 + 0.15
        while z + blade_h < z1:
            p = [fr.P(u - du, z, w - dw), fr.P(u + du, z, w + dw), fr.P(u + du, z + blade_h, w + dw),
                 fr.P(u - du, z + blade_h, w - dw)]
            acc.oface([tuple(q) for q in p], 'blade_cream', tuple(fr.n * 1.0), 1.0)
            acc.oface([tuple(q) for q in reversed(p)], 'blade_cream', tuple(-fr.n * 1.0), 0.9)
            z += blade_pitch
    # top and bottom rails tying the racks together
    for zz in (z0, z1 - 0.06):
        fbox(acc, fr, u0, u1, zz, zz + 0.06, w + rack_w / 2 + 0.03, w + rack_w / 2 - 0.03, 'frame_white')
