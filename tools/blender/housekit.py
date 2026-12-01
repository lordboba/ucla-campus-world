"""housekit: residential vocabulary for the Greek-row houses (fraternities on Gayley / Strathmore /
Landfair, sororities on Hilgard), built on the ucla_arch kit without changing it.

The kit speaks Romanesque brick; these are 1920s-50s period-revival houses (Spanish Colonial,
Colonial Revival, Tudor, French Norman, Monterey) and a few late-century apartment-style blocks. A
house is a short spec:

    import housekit as hk
    h = hk.House('beta_theta_pi', 'way/185084339', hk.COLONIAL.replace(wall=hk.brick('red')), letters='ΒΘΠ')
    h.roof('hip', pitch=0.55)
    h.portico(edge=8, u0=4.0, u1=9.0, depth=2.4, cols=4)
    h.chimney(-500.0, -270.0)
    h.finish()

Model frame: Blender X = game x (east), Y = -game z (north), Z = metres above the game's building
base (client/public/world/ucla.terrain.json `bases[id]`), which is where the game puts y = 0 of the
model. The real ground is h.gz(x, y) in the same frame (the streets slope several metres across a
lot), so walls start at 0, windows that would be below the local ground are left out, and front
steps and walks follow the terrain. The OSM footprint is kept exactly: every wall stands on an OSM
edge, so the game's collision, label and door markers line up.

Every builder says what it creates and in which accumulator (h.B building, h.G grounds). Budget:
about 6k triangles a house (h.finish() prints the count).
"""

import math
import json
import os

import numpy as np
from mathutils import Vector

from ucla_arch import geom, materials, site_data, textures
from ucla_arch.building import Building
from ucla_arch.geom import Frame, shape, rect_pts, fbox, box, prism, ngon
from ucla_arch import roofs as kit_roofs
import sitekit as sk

sk.export_compat()

# ================================================================================ materials


def _hex(c):
    return '%02x%02x%02x' % tuple(int(round(max(0, min(1, x)) * 255)) for x in c)


def _stucco_tex(color, seed):
    def make():
        S = 256
        n1 = textures.vnoise(S, S, 24, 24, 4, seed)
        n2 = textures.vnoise(S, S, 4, 4, 3, seed + 3)
        col = np.array(color)[None, None, :] * (0.95 + 0.08 * n1 + 0.05 * (n2 - 0.5))[..., None]
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(n1, 2.0)}
    return make


def stucco(color=(0.90, 0.86, 0.78), seed=11):
    """Smooth-trowelled painted stucco in `color` (sRGB 0..1). Returns the material name."""
    name = 'hk_stucco_' + _hex(color)
    materials.define(name, texture=_stucco_tex(color, seed), tile=(3.0, 3.0), rough=0.92, nstrength=0.2)
    return name


def clapboard(color=(0.93, 0.92, 0.88), exposure=0.2, seed=13):
    """Painted lap siding: horizontal boards `exposure` m apart with a shadow line under each lap."""
    name = 'hk_clap_' + _hex(color)

    def make():
        S = 256
        U, V = textures.uv_grid(S, S, 2.0, 2.0)
        f = (V / exposure) % 1.0
        hgt = f                               # board thickens toward its lower edge (lap)
        shade = 0.78 + 0.22 * np.clip(f / 0.12, 0, 1)
        n = textures.vnoise(S, S, 32, 4, 3, seed)
        col = np.array(color)[None, None, :] * (shade * (0.96 + 0.06 * n))[..., None]
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(hgt, 3.0)}
    materials.define(name, texture=make, tile=(2.0, 2.0), rough=0.8, nstrength=1.0)
    return name


BRICK_RED = [(0.60, 0.27, 0.19), (0.55, 0.24, 0.17), (0.66, 0.31, 0.21), (0.50, 0.23, 0.17), (0.63, 0.30, 0.22)]
BRICK_BROWN = [(0.50, 0.33, 0.24), (0.45, 0.29, 0.21), (0.55, 0.37, 0.27), (0.41, 0.27, 0.20), (0.52, 0.35, 0.26)]


def brick(kind='red', paint=None, seed=17):
    """Common brick in running bond ('red' or 'brown'); paint=(r, g, b) gives painted brick (the
    joints still read through the paint)."""
    tones = np.array(BRICK_RED if kind == 'red' else BRICK_BROWN)
    name = 'hk_brick_%s%s' % (kind, '_' + _hex(paint) if paint else '')

    def make():
        W = H = 256
        U, V = textures.uv_grid(W, H, 1.0, 1.0)
        c, h = textures.brick_field(U, V, 0.0714, 0.2, 5, mortar=0.012, seed=seed, tones=tones)
        col = textures.finish_color(c, h, W, H, seed + 1)
        if paint:
            col = np.array(paint)[None, None, :] * (0.88 + 0.12 * h)[..., None] * (0.97 + 0.03 * col.mean(axis=2, keepdims=True))
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(textures.relief(h, W, H, seed + 2), 4.0)}
    materials.define(name, texture=make, tile=(1.0, 1.0), rough=0.88, nstrength=1.2)
    return name


def stone_veneer(color=(0.62, 0.58, 0.52), seed=19):
    """Random ashlar / fieldstone veneer (chimneys, bases, garden walls)."""
    name = 'hk_stone_' + _hex(color)

    def make():
        W = H = 256
        U, V = textures.uv_grid(W, H, 2.0, 2.0)
        col, hgt = textures.stone_field(U, V, 0.25, 0.45, 4, joint=0.02, seed=seed, base=np.array(color), var=0.12)
        return {'color': col, 'normal': textures.normal_from_height(hgt, 3.0)}
    materials.define(name, texture=make, tile=(2.0, 2.0), rough=0.9, nstrength=1.2)
    return name


def shingle(color=(0.36, 0.35, 0.33), seed=23):
    """Asphalt / wood shingle roof in `color` (rows 0.14 m, tabs 0.33 m)."""
    name = 'hk_shingle_' + _hex(color)

    def make():
        S = 256
        U, V = textures.uv_grid(S, S, 2.0, 2.0)
        row = np.floor(V / 0.1428).astype(int)
        fv = V / 0.1428 - row
        uu = U + (row % 2) * 0.165
        tab = np.floor(uu / 0.333).astype(int)
        fu = uu / 0.333 - tab
        r = np.random.default_rng(seed)
        tone = 0.86 + 0.24 * r.random((64, 16))
        t = tone[row % 64, tab % 16]
        edge = np.clip(np.minimum(fu, 1 - fu) / 0.03, 0, 1)
        lip = np.clip(fv / 0.18, 0, 1)
        n = textures.vnoise(S, S, 48, 48, 3, seed + 1)
        shade = t * (0.62 + 0.38 * lip) * (0.75 + 0.25 * edge) * (0.92 + 0.1 * n)
        col = np.array(color)[None, None, :] * shade[..., None]
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(lip * 0.7 + edge * 0.3, 4.0)}
    materials.define(name, texture=make, tile=(2.0, 2.0), rough=0.85, nstrength=1.0, roof=True)
    return name


def tile_roof(color=None):
    """Clay barrel ('Spanish' / Mission) tile. Without a colour: the kit's campus Mission tile."""
    if color is None:
        return 'roof'
    name = 'hk_tile_' + _hex(color)

    def make():
        col, hgt = textures.tex_roof()
        col = col * (np.array(color) / np.array((0.66, 0.33, 0.20)))[None, None, :]
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(hgt, 4.0)}
    materials.define(name, texture=make, tile=(2.0, 2.0), rough=0.75, nstrength=1.2, roof=True)
    return name


def paint(color, rough=0.6, name=None):
    """Plain painted surface (trim, columns, shutters, doors, railings)."""
    name = name or 'hk_paint_' + _hex(color)
    materials.define(name, color=tuple(color), rough=rough)
    return name


def window_mat(pattern='6/6', frame=(0.93, 0.92, 0.88), seed=29):
    """Glazing with its frame and muntins painted into the texture (one window = UV 0..1).
    pattern: 'A/B' double-hung sash with A lights over B ('6/6', '1/1', '8/8', '4/1');
    'cRxC' casement pair, each leaf R rows by C columns ('c3x2'); 'fixed' one big pane;
    'grid RxC' a fixed light divided R by C."""
    name = 'hk_win_%s_%s' % (pattern.replace('/', 'o').replace(' ', ''), _hex(frame))

    def lights(n):  # n lights -> (cols, rows)
        return {1: (1, 1), 2: (2, 1), 4: (2, 2), 6: (3, 2), 8: (4, 2), 9: (3, 3), 12: (4, 3), 15: (5, 3)}.get(n, (n, 1))

    def make():
        W, H = 128, 256
        U, V = textures.uv_grid(W, H, 1.0, 1.0)
        n = textures.vnoise(W, H, 3, 6, 3, seed)
        sky = np.dstack((0.20 + 0.20 * V + 0.06 * n, 0.25 + 0.20 * V + 0.06 * n, 0.30 + 0.20 * V + 0.06 * n))
        inside = np.dstack((0.06 + 0.03 * n, 0.065 + 0.03 * n, 0.07 + 0.03 * n))
        refl = np.clip((U * 0.6 + V - 0.55) * 3.0, 0, 1)[..., None]
        col = inside * (1 - 0.65 * refl) + sky * 0.65 * refl
        fr = np.array(frame)
        bar = np.zeros_like(U, dtype=bool)
        bw = 0.06
        bar |= (U < bw) | (U > 1 - bw) | (V < bw * 0.6) | (V > 1 - bw * 0.6)

        def grid(u0, u1, v0, v1, c, r, t=0.018):
            m = np.zeros_like(bar)
            for k in range(1, c):
                m |= (np.abs(U - (u0 + (u1 - u0) * k / c)) < t) & (V > v0) & (V < v1)
            for k in range(1, r):
                m |= (np.abs(V - (v0 + (v1 - v0) * k / r)) < t * 0.5) & (U > u0) & (U < u1)
            return m
        if '/' in pattern:
            a, b = (int(x) for x in pattern.split('/'))
            bar |= np.abs(V - 0.5) < 0.025
            bar |= grid(bw, 1 - bw, 0.5, 1 - bw * 0.6, *lights(a))
            bar |= grid(bw, 1 - bw, bw * 0.6, 0.5, *lights(b))
        elif pattern.startswith('c'):
            r, c = (int(x) for x in pattern[1:].split('x'))
            bar |= np.abs(U - 0.5) < 0.035
            bar |= grid(bw, 0.5, bw * 0.6, 1 - bw * 0.6, c, r)
            bar |= grid(0.5, 1 - bw, bw * 0.6, 1 - bw * 0.6, c, r)
        elif pattern.startswith('grid'):
            r, c = (int(x) for x in pattern[4:].split('x'))
            bar |= grid(bw, 1 - bw, bw * 0.6, 1 - bw * 0.6, c, r)
        col = np.where(bar[..., None], fr[None, None, :] * (0.92 + 0.08 * n[..., None]), col)
        return {'color': np.clip(col, 0, 1)}
    materials.define(name, texture=make, tile=(1.0, 1.0), rough=0.2)
    return name


def door_mat(color=(0.30, 0.17, 0.10), kind='panel', seed=31):
    """A door leaf texture (UV 0..1 over the door): 'panel' six-panel, 'plank' boarded, 'glazed'
    French door with lights, 'double' a pair of panelled leaves."""
    name = 'hk_door_%s_%s' % (kind, _hex(color))

    def make():
        W, H = 128, 256
        U, V = textures.uv_grid(W, H, 1.0, 1.0)
        n = textures.vnoise(W, H, 4, 32, 3, seed)
        col = np.array(color)[None, None, :] * (0.9 + 0.15 * n)[..., None]
        hgt = np.zeros_like(U)
        if kind in ('panel', 'double'):
            leaves = [(0.0, 1.0)] if kind == 'panel' else [(0.0, 0.5), (0.5, 1.0)]
            for a, b in leaves:
                w = b - a
                for (v0, v1) in ((0.08, 0.38), (0.45, 0.70), (0.76, 0.93)):
                    for (u0, u1) in ((a + 0.12 * w, a + 0.46 * w), (a + 0.54 * w, a + 0.88 * w)):
                        m = (U > u0) & (U < u1) & (V > v0) & (V < v1)
                        e = (np.abs(U - u0) < 0.015) | (np.abs(U - u1) < 0.015) | (np.abs(V - v0) < 0.01) | (np.abs(V - v1) < 0.01)
                        col[m & e] *= 0.65
                        hgt[m] = 1.0
            if kind == 'double':
                col[np.abs(U - 0.5) < 0.008] = (0.05, 0.04, 0.03)
        elif kind == 'plank':
            col[((U * 6) % 1) < 0.05] *= 0.6
            col[(np.abs(V - 0.25) < 0.02) | (np.abs(V - 0.75) < 0.02)] *= 0.75
        elif kind == 'glazed':
            g = (U > 0.12) & (U < 0.88) & (V > 0.3) & (V < 0.92)
            mull = (np.abs(((U - 0.12) / 0.76 * 3) % 1 - 0.5) > 0.46) | (np.abs(((V - 0.3) / 0.62 * 5) % 1 - 0.5) > 0.46)
            col[g & ~mull] = (0.08, 0.09, 0.10)
        knob = ((U - 0.85) ** 2 / 0.0006 + (V - 0.48) ** 2 / 0.0002) < 1
        col[knob] = (0.55, 0.45, 0.2)
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(hgt, 2.0)}
    materials.define(name, texture=make, tile=(1.0, 1.0), rough=0.55, nstrength=0.8)
    return name


def define_common():
    materials.define('hk_concrete', texture=sk._noise_tex((0.72, 0.70, 0.66), 0.06, 40, 8), tile=(3.0, 3.0), rough=0.9)
    materials.define('hk_lawn', texture=sk._lawn(), tile=(4.0, 4.0), rough=0.95, nstrength=0.8)
    materials.define('hk_hedge', texture='hedge', tile=(2.0, 2.0), rough=0.95)
    materials.define('hk_iron', color=(0.06, 0.06, 0.06), metal=0.5, rough=0.5)
    materials.define('hk_brass', color=(0.62, 0.48, 0.22), metal=0.8, rough=0.35)
    materials.define('hk_letter_white', color=(0.94, 0.93, 0.90), rough=0.5)
    materials.define('hk_letter_gold', color=(0.80, 0.63, 0.28), metal=0.6, rough=0.35)
    materials.define('hk_letter_blue', color=(0.12, 0.20, 0.42), rough=0.5)
    materials.define('hk_flat', texture='flatroof', tile=(2.0, 2.0), rough=0.95)
    materials.define('hk_terracotta', texture=sk._brickset([(0.62, 0.33, 0.22), (0.58, 0.30, 0.20), (0.66, 0.36, 0.24)],
                                                          course=0.3, blen=0.3, nbx=6, seed=37), tile=(2.0, 2.0), rough=0.85)


# ================================================================================ styles


class Style(dict):
    """Defaults for a period style; every key can be overridden per house with .replace()."""
    __getattr__ = dict.get

    def replace(self, **kw):
        s = Style(self)
        s.update(kw)
        return s


SPANISH = Style(
    name='Spanish Colonial Revival', wall=None, wall_color=(0.92, 0.87, 0.78), roof_kind='hip', pitch=0.42,
    roof_mat=None, over=0.45, fascia='wood', trim_color=(0.30, 0.20, 0.13), storey=3.2, win='c3x2', win_w=1.0,
    win_h=1.55, win_frame=(0.25, 0.17, 0.11), shutters=None, casing=False, reveal=0.22, sill=False,
    door='plank', door_color=(0.32, 0.19, 0.10), door_arch=True, base_course=None)

COLONIAL = Style(
    name='Colonial Revival', wall=None, wall_color=(0.93, 0.92, 0.88), roof_kind='hip', pitch=0.55,
    roof_mat=None, over=0.4, fascia='paint', trim_color=(0.95, 0.94, 0.90), storey=3.1, win='6/6', win_w=0.95,
    win_h=1.65, win_frame=(0.95, 0.94, 0.90), shutters=(0.12, 0.16, 0.13), casing=True, reveal=0.10, sill=True,
    door='panel', door_color=(0.10, 0.11, 0.10), door_arch=False, base_course=None)

TUDOR = Style(
    name='Tudor Revival', wall=None, wall_color=(0.90, 0.86, 0.76), roof_kind='gable', pitch=1.0,
    roof_mat=None, over=0.35, fascia='paint', trim_color=(0.24, 0.17, 0.12), storey=3.0, win='c3x2', win_w=1.1,
    win_h=1.45, win_frame=(0.20, 0.15, 0.11), shutters=None, casing=True, reveal=0.10, sill=True,
    door='plank', door_color=(0.28, 0.17, 0.09), door_arch=True, base_course=None)

FRENCH = Style(
    name='French Provincial / Norman', wall=None, wall_color=(0.88, 0.84, 0.76), roof_kind='hip', pitch=1.1,
    roof_mat=None, over=0.3, fascia='paint', trim_color=(0.93, 0.92, 0.88), storey=3.1, win='c4x2', win_w=1.0,
    win_h=1.8, win_frame=(0.93, 0.92, 0.88), shutters=(0.30, 0.34, 0.33), casing=True, reveal=0.12, sill=True,
    door='panel', door_color=(0.16, 0.18, 0.17), door_arch=False, base_course=None)

MONTEREY = Style(  # two-storey stucco/brick with a cantilevered wooden balcony, low gable roof
    name='Monterey Colonial', wall=None, wall_color=(0.93, 0.91, 0.86), roof_kind='gable', pitch=0.45,
    roof_mat=None, over=0.45, fascia='paint', trim_color=(0.93, 0.92, 0.88), storey=3.0, win='6/6', win_w=0.95,
    win_h=1.55, win_frame=(0.93, 0.92, 0.88), shutters=(0.16, 0.20, 0.17), casing=True, reveal=0.10, sill=True,
    door='panel', door_color=(0.14, 0.16, 0.15), door_arch=False, base_course=None)

POSTWAR = Style(  # 1945-60 two-storey stucco house: low hipped shingle roof, plain 1/1 windows
    name='post-war stucco', wall=None, wall_color=(0.90, 0.88, 0.82), roof_kind='hip', pitch=0.4,
    roof_mat=None, over=0.6, fascia='paint', trim_color=(0.92, 0.91, 0.87), storey=3.0, win='1/1', win_w=1.2,
    win_h=1.4, win_frame=(0.85, 0.85, 0.82), shutters=None, casing=False, reveal=0.08, sill=True,
    door='panel', door_color=(0.35, 0.25, 0.16), door_arch=False, base_course=None)

MODERN = Style(  # post-war / late-century stucco block: flat or low roof, aluminium sliders
    name='late-20th-century stucco block', wall=None, wall_color=(0.90, 0.88, 0.83), roof_kind='flat', pitch=0.3,
    roof_mat=None, over=0.6, fascia='paint', trim_color=(0.85, 0.84, 0.80), storey=3.0, win='grid 1x2', win_w=1.6,
    win_h=1.4, win_frame=(0.70, 0.71, 0.70), shutters=None, casing=False, reveal=0.08, sill=False,
    door='glazed', door_color=(0.55, 0.56, 0.55), door_arch=False, base_course=None)


# ================================================================================ Greek letters

_OVAL = lambda cx, cy, rx, ry, n=10: [(cx + rx * math.cos(2 * math.pi * k / n + math.pi / 2), cy + ry * math.sin(2 * math.pi * k / n + math.pi / 2)) for k in range(n + 1)]
# plain block capitals as stroke polylines in a box 1 high; (advance width, [polyline, ...])
GLYPHS = {
    'Α': (0.72, [[(0, 0), (0.36, 1), (0.72, 0)], [(0.15, 0.38), (0.57, 0.38)]]),
    'Β': (0.62, [[(0, 0), (0, 1), (0.42, 1), (0.54, 0.9), (0.54, 0.64), (0.42, 0.53), (0, 0.53)],
                 [(0.42, 0.53), (0.6, 0.42), (0.6, 0.11), (0.47, 0), (0, 0)]]),
    'Γ': (0.55, [[(0, 0), (0, 1), (0.55, 1)]]),
    'Δ': (0.74, [[(0, 0), (0.37, 1), (0.74, 0), (0, 0)]]),
    'Ε': (0.56, [[(0.56, 0), (0, 0), (0, 1), (0.56, 1)], [(0, 0.52), (0.44, 0.52)]]),
    'Ζ': (0.6, [[(0, 1), (0.6, 1), (0, 0), (0.6, 0)]]),
    'Η': (0.62, [[(0, 0), (0, 1)], [(0.62, 0), (0.62, 1)], [(0, 0.52), (0.62, 0.52)]]),
    'Θ': (0.74, [_OVAL(0.37, 0.5, 0.37, 0.5, 12), [(0.18, 0.5), (0.56, 0.5)]]),
    'Ι': (0.1, [[(0.05, 0), (0.05, 1)]]),
    'Κ': (0.62, [[(0, 0), (0, 1)], [(0.62, 1), (0, 0.42)], [(0.2, 0.62), (0.64, 0)]]),
    'Λ': (0.72, [[(0, 0), (0.36, 1), (0.72, 0)]]),
    'Μ': (0.8, [[(0, 0), (0, 1), (0.4, 0.35), (0.8, 1), (0.8, 0)]]),
    'Ν': (0.64, [[(0, 0), (0, 1), (0.64, 0), (0.64, 1)]]),
    'Ξ': (0.6, [[(0, 1), (0.6, 1)], [(0.1, 0.52), (0.5, 0.52)], [(0, 0), (0.6, 0)]]),
    'Ο': (0.74, [_OVAL(0.37, 0.5, 0.37, 0.5, 12)]),
    'Π': (0.64, [[(0, 0), (0, 1), (0.64, 1), (0.64, 0)]]),
    'Ρ': (0.58, [[(0, 0), (0, 1), (0.44, 1), (0.58, 0.88), (0.58, 0.62), (0.44, 0.5), (0, 0.5)]]),
    'Σ': (0.6, [[(0.6, 1), (0, 1), (0.33, 0.5), (0, 0), (0.6, 0)]]),
    'Τ': (0.64, [[(0, 1), (0.64, 1)], [(0.32, 1), (0.32, 0)]]),
    'Υ': (0.66, [[(0, 1), (0.33, 0.5), (0.66, 1)], [(0.33, 0.5), (0.33, 0)]]),
    'Φ': (0.8, [[(0.4, 0), (0.4, 1)], _OVAL(0.4, 0.52, 0.4, 0.3, 12)]),
    'Χ': (0.66, [[(0, 0), (0.66, 1)], [(0, 1), (0.66, 0)]]),
    'Ψ': (0.76, [[(0.38, 0), (0.38, 1)], [(0, 1), (0, 0.62), (0.12, 0.44), (0.64, 0.44), (0.76, 0.62), (0.76, 1)]]),
    'Ω': (0.76, [[(0, 0), (0.24, 0), (0.24, 0.12), (0.07, 0.36), (0.07, 0.68), (0.22, 0.95), (0.54, 0.95), (0.69, 0.68),
                  (0.69, 0.36), (0.52, 0.12), (0.52, 0), (0.76, 0)]]),
}


def text_width(text, size, gap=0.28):
    return sum(GLYPHS[c][0] * size for c in text) + gap * size * (len(text) - 1)


def offset_poly(pts, d):
    """Outward offset of a counter-clockwise polygon by d (mitred; nearly straight corners just
    shift along the normal)."""
    n = len(pts)
    out = []
    for k in range(n):
        a, b_, c = pts[k - 1], pts[k], pts[(k + 1) % n]
        def nrm(p, q):
            L = math.hypot(q[0] - p[0], q[1] - p[1]) or 1.0
            return ((q[1] - p[1]) / L, -(q[0] - p[0]) / L)
        n1, n2 = nrm(a, b_), nrm(b_, c)
        bx, by = n1[0] + n2[0], n1[1] + n2[1]
        bl = math.hypot(bx, by)
        if bl < 1e-6:
            out.append((b_[0] + n1[0] * d, b_[1] + n1[1] * d)); continue
        bx, by = bx / bl, by / bl
        cosh = bx * n1[0] + by * n1[1]
        k_ = d / max(cosh, 0.35)
        out.append((b_[0] + bx * k_, b_[1] + by * k_))
    return out


# ================================================================================ the house


def _terrain_meta():
    p = os.path.join(site_data.REPO, 'client', 'public', 'world', 'ucla.terrain.json')
    with open(p) as f:
        return json.load(f)


class House:
    """One Greek-row house on its OSM footprint.

    slug: model name (client/public/models/<slug>.glb); osm: the OSM id the model replaces;
    style: a Style; letters: the chapter's Greek letters for the letter board (only for houses
    identified from OSM tags or a published address; None otherwise).
    floor0: ground-floor level above the model base (default: the ground at the main entrance, so
    houses on the uphill side of a street get a lower storey toward the downhill side);
    storeys: storeys above floor0 (default from OSM levels); eave: wall top (default
    floor0 + storeys * storey + 0.35)."""

    def __init__(self, slug, osm, style, letters=None, name=None, floor0=None, storeys=None, eave=None, front=None):
        define_common()
        self.b = Building(slug, osm=osm, name=name)
        self.B, self.G = self.b.B, self.b.G
        self.S = style
        self.letters = letters
        tm = _terrain_meta()
        self.base = tm['bases'].get(self.b.osm['id'], 0.0)
        self.fp = site_data.footprint(self.b.osm)
        self.E = site_data.edges(self.b.osm)
        self.n = len(self.fp)
        self.c = (sum(p[0] for p in self.fp) / self.n, sum(p[1] for p in self.fp) / self.n)
        self.ang = kit_roofs.dominant_angle(self.fp)
        # materials
        self.wall = style.wall or stucco(style.wall_color)
        self.trim = paint(style.trim_color)
        self.win = window_mat(style.win, style.win_frame)
        self.door_m = door_mat(style.door_color, style.door)
        self.shutter = paint(style.shutters) if style.shutters else None
        self.roof_mat = style.roof_mat or (tile_roof() if style is SPANISH or style.get('name', '').startswith('Spanish') else shingle())
        # entrances (game xz -> Blender XY) and the front edge
        self.entrances = [site_data.game_to_blender(*e) for e in self.b.osm.get('entrances', [])]
        if front is None or front == 'street':
            front = self.street_edge()
        if front is None:
            front = self.nearest_edge(*self.entrances[0])[0] if self.entrances else max(self.E, key=lambda e: e['length'])['i']
        self.front = front
        fe = self.edge(self.front)
        if floor0 is None:
            # ground floor a step or two above the ground in front of the street side
            g = sorted(self.edge_ground(fe, fe.L * k / 4, 1.5) for k in (1, 2, 3))[1]
            floor0 = max(0.0, min(3.6, g + 0.45))
        self.floor0 = round(floor0, 2)
        lv = self.b.osm.get('levels') or 2
        if storeys is None:
            storeys = lv if self.floor0 < 1.6 else max(1, lv - 1)
        self.storeys = storeys
        if eave is None:
            sh = style.storey
            if style.roof_kind != 'flat':
                # fit the storeys under the OSM (lidar) height, leaving at least 1.6 m of roof
                room = self.osm_ridge() - 1.6 - self.floor0 - 0.35
                if room < storeys * sh:
                    sh = max(2.75, room / storeys)
                    self.S = style = style.replace(storey=round(sh, 2))
            eave = round(self.floor0 + storeys * sh + 0.35, 2)
        self.eave = eave
        self.masses = []          # (poly, eave)
        self.ops = {e['i']: [] for e in self.E}   # per edge: opening dicts
        self.edge_cfg = {}
        self.blockers = {}        # per edge: (u0, u1, v0, v1) where no automatic window goes
        self.doors = []
        self.roofed = False
        self.extra_notes = []
        self._windowed = set()
        self.budget = 5700
        self.extra_tris = 0

    # ------------------------------------------------------------------ frames and terrain
    def gz(self, x, y):
        """Real ground height at Blender (x, y), in the model frame (0 = the game's building base)."""
        return sk.terrain_h(x, y) - self.base

    def edge(self, i, reverse=False):
        e = next(e for e in self.E if e['i'] == i)
        p0, p1 = (e['p1'], e['p0']) if reverse else (e['p0'], e['p1'])
        return Frame(p0, p1)

    def nearest_edge(self, x, y):
        best = None
        for e in self.E:
            f = Frame(e['p0'], e['p1'])
            t = (Vector((x, y, 0)) - f.o).dot(f.d)
            t = min(max(t, 0), f.L)
            d = (f.o + f.d * t - Vector((x, y, 0))).length
            if best is None or d < best[2]:
                best = (e['i'], t, d)
        return best

    def local(self, a, w):
        """Point at (a, w) in the house's own axes (a along the dominant wall direction, w across),
        origin at the footprint centroid. For masses, porches and the like that are square to the house."""
        ca, sa = math.cos(self.ang), math.sin(self.ang)
        return (self.c[0] + a * ca - w * sa, self.c[1] + a * sa + w * ca)

    def lrect(self, a0, a1, w0, w1):
        return [self.local(a0, w0), self.local(a1, w0), self.local(a1, w1), self.local(a0, w1)]

    def edge_ground(self, fr, u, out=0.4):
        p = fr.P(u, 0, out)
        return self.gz(p[0], p[1])

    # ------------------------------------------------------------------ configuration
    def mass(self, poly, eave, roof='hip', pitch=None, over=None, roof_mat=None, adjoining=(), axis_deg=None, max_ridge=None):
        """Declares a roofed mass: walls on footprint edges inside poly rise to `eave`, and the
        roof over poly is built by the kit's roof planner (valleys between wings). Declare the main
        block first; a lower wing passes adjoining=[main poly] so its roof stops against the wall."""
        self.masses.append(dict(poly=poly, eave=eave, roof=roof, pitch=pitch or self.S.pitch,
                                over=self.S.over if over is None else over, mat=roof_mat or self.roof_mat,
                                adjoining=adjoining, axis_deg=axis_deg, max_ridge=max_ridge))

    def roof(self, kind=None, pitch=None, over=None, mat=None, axis_deg=None, snap=0.8, max_ridge='osm'):
        """Shortcut for one mass over the whole footprint at the house eave."""
        self.masses.append(dict(poly=None, eave=self.eave, roof=kind or self.S.roof_kind, pitch=pitch or self.S.pitch,
                                over=self.S.over if over is None else over, mat=mat or self.roof_mat, adjoining=(),
                                axis_deg=axis_deg, snap=snap, max_ridge=max_ridge))

    def cfg(self, i, **kw):
        """Per-edge overrides: bays=n | us=[u...] (window centres), storeys=[k...] (which storeys get
        windows; -1 is the lower storey on a sloping lot), win=material, win_w, win_h, shutters=bool,
        skip=True (plain wall), wall=material, top=eave override."""
        self.edge_cfg.setdefault(i, {}).update(kw)

    def opening(self, i, u, v0, w, h, mat=None, kind='rect', depth=None, casing=None, shutters=None, sill=None, uv=None):
        """Adds a window opening to edge i at u (centre), from v0 to v0 + h (model z)."""
        self.ops[i].append(dict(k=kind, u0=u - w / 2, u1=u + w / 2, v0=v0, v1=v0 + h, mat=mat or self.win,
                                d=self.S.reveal if depth is None else depth, casing=self.S.casing if casing is None else casing,
                                shutters=(self.shutter is not None) if shutters is None else shutters,
                                sill=self.S.sill if sill is None else sill, manual=True))

    def floor(self, k):
        """Floor level of storey k (0 = ground floor at floor0; -1 = the lower storey on a slope)."""
        return self.floor0 + k * self.S.storey

    # ------------------------------------------------------------------ doors and steps
    def door(self, i=None, u=None, w=1.0, h=2.2, z=None, mat=None, arch=None, surround='casing', steps=True,
             landing=1.2, walk_to='street', double=False, transom=False, hood=None):
        """Creates: a door opening in edge i (default the front, at the OSM entrance) with its leaf,
        a surround ('casing' plain trim, 'pediment' trim with a pediment, 'fanlight' an arched light
        over it, 'none'), and - when the sill is above the ground - a stoop with steps down to the
        ground in front (grounds; recorded as walkable ramps), plus a paved walk to walk_to=(x, y).
        hood=depth adds a small gabled hood on brackets over the door."""
        if i is None:
            i = self.front
        fr = self.edge(i)
        if u is None:
            u = fr.L / 2
            if self.entrances:
                ex, ey = self.entrances[0]
                t = (Vector((ex, ey, 0)) - fr.o).dot(fr.d)
                if 0.8 < t < fr.L - 0.8 and abs((Vector((ex, ey, 0)) - fr.o).dot(fr.n)) < 3.0:
                    u = t
        u = min(max(u, w / 2 + 0.3), fr.L - w / 2 - 0.3)
        if z is None:
            z = self.floor0
        arch = self.S.door_arch if arch is None else arch
        dm = mat or (door_mat(self.S.door_color, 'double') if double else self.door_m)
        self.ops[i].append(dict(k='door', u0=u - w / 2, u1=u + w / 2, v0=z, v1=z + h, mat=dm, arch=arch,
                                d=max(self.S.reveal, 0.15), surround=surround, transom=transom))
        self.doors.append((i, u, z, w))
        if hood:
            self._door_hood(fr, u, w, z + h, hood)
        if steps:
            self.stoop(i, u, w + 0.8, z, landing=landing, walk_to=walk_to)
        return u

    def stoop(self, i, u, w, z, landing=1.2, tread=0.32, rise=0.17, walk_to=None, mat='hk_concrete', cheeks=True):
        """Creates: a landing in front of edge i at u (width w) at height z and steps down to the
        ground in front (grounds). Records ramps for walking and solids for the cheek walls."""
        fr = self.edge(i)
        g = self.edge_ground(fr, u, landing + 1.0)
        drop = z - g
        n = max(0, int(math.ceil(drop / rise - 0.25))) if drop > 0.12 else 0
        run = n * tread
        u0, u1 = u - w / 2, u + w / 2
        gmin = min(self.edge_ground(fr, uu, ww) for uu in (u0, u1) for ww in (0.2, landing + run)) - 0.3
        fbox(self.G, fr, u0, u1, gmin, z, landing, 0.0, mat)
        r = drop / n if n else 0
        for k in range(n):
            top = z - (k + 1) * r
            fbox(self.G, fr, u0 + 0.0, u1 - 0.0, gmin, top, landing + (k + 1) * tread, landing + k * tread, mat)
        if cheeks and n >= 3:
            # raking cheek walls: in a vertical plane along the flight (perpendicular to the wall),
            # level beside the landing, then sloping down with the steps to the ground at the foot
            cm = self.trim if self.S is not SPANISH else self.wall
            L = landing + run
            for uc in (u0 - 0.125, u1 + 0.125):
                a, b_ = fr.P(uc, 0, 0.0), fr.P(uc, 0, L)
                cf = Frame((a[0], a[1]), (b_[0], b_[1]))
                shape(self.G, cf, [(0.0, gmin), (L, gmin), (L, g + 0.6), (landing, z + 0.6), (0.0, z + 0.6)],
                      w0=0.125, w1=-0.125, mat=cm, outer_sides=True, back=True)
                xs = (a[0], b_[0]); ys = (a[1], b_[1])
                self.b.solid(min(xs) - 0.125, max(xs) + 0.125, min(ys) - 0.125, max(ys) + 0.125, z + 0.6)
        # walkable: landing flat at z, steps as a slope down to the ground
        self._ramp_frame(fr, u0, u1, 0.0, landing, z, z)
        if n:
            self._ramp_frame(fr, u0, u1, landing, landing + run, z, g)
        if walk_to is not None:
            p = fr.P(u, 0, landing + run)
            if walk_to == 'street':
                walk_to = self.street_point(p, fr.n)
            if walk_to is not None:
                self.walk([(p[0], p[1]), walk_to], w=min(w, 1.5))

    def street_edge(self, min_len=4.5):
        """The footprint edge that faces the street: the longest-weighted edge whose outward normal
        from its middle reaches a street soonest."""
        best = None
        for e in self.E:
            if e['length'] < min_len:
                continue
            fr = Frame(e['p0'], e['p1'])
            hit = self._street_hit(fr.P(fr.L / 2, 0, 0.1), fr.n)
            if hit is None:
                continue
            score = hit[0] - 0.35 * e['length']
            if best is None or score < best[0]:
                best = (score, e['i'])
        return best[1] if best else None

    def _street_hit(self, p, n, reach=45.0, kinds=('residential', 'tertiary', 'secondary', 'unclassified', 'primary', 'living_street')):
        best = None
        ox, oy, dx, dy = p[0], p[1], n.x, n.y
        for r in site_data.zone('ucla')['roads']:
            if r.get('kind') not in kinds:
                continue
            pts = [site_data.game_to_blender(*q) for q in r['points']]
            for a, b_ in zip(pts, pts[1:]):
                ex, ey = b_[0] - a[0], b_[1] - a[1]
                den = dx * ey - dy * ex
                if abs(den) < 1e-9:
                    continue
                t = ((a[0] - ox) * ey - (a[1] - oy) * ex) / den
                s_ = ((a[0] - ox) * dy - (a[1] - oy) * dx) / den
                if 0 <= s_ <= 1 and 0 < t < reach and (best is None or t < best[0]):
                    best = (t, float(r.get('width') or 6.0), r.get('name'))
        return best

    def street_point(self, p, n, reach=45.0):
        """Where a straight walk from p along direction n (Blender XY) meets the nearest street's
        kerb (centreline minus half its width), or None if no street is within `reach`."""
        best = self._street_hit(p, n, reach)
        if best is None:
            return None
        t = best[0] - best[1] / 2 - 0.3
        return (p[0] + n.x * t, p[1] + n.y * t) if t > 0.5 else None

    def side_stair(self, i, u_top, w0, w1, z, rise=0.17, tread=0.32, direction=-1, mat='hk_concrete', walls=True, landing=1.4):
        """Creates: a straight flight running parallel to edge i, in the strip w0..w1 in front of it,
        climbing toward u_top where a landing at height z meets the door (grounds). It starts where
        the steps reach the ground; direction=-1 means it rises with increasing u. Raking solid side
        walls; walkable ramps for flight and landing."""
        fr = self.edge(i)
        ua, ub = u_top - landing / 2, u_top + landing / 2
        g = min(self.edge_ground(fr, u_top, (w0 + w1) / 2), z)
        n = max(1, int(math.ceil((z - g) / rise)))
        gb = g - 0.4
        fbox(self.G, fr, ua, ub, gb, z, w1, 0.0, mat)
        self._ramp_frame(fr, ua, ub, 0.0, w1, z, z)
        r = (z - g) / n
        u_end = ua - n * tread if direction < 0 else ub + n * tread
        for k in range(n):
            top = z - (k + 1) * r
            if direction < 0:
                a_, b_ = ua - (k + 1) * tread, ua - k * tread
            else:
                a_, b_ = ub + k * tread, ub + (k + 1) * tread
            g_k = min(self.edge_ground(fr, (a_ + b_) / 2, (w0 + w1) / 2) - 0.3, top - 0.2)
            fbox(self.G, fr, a_, b_, g_k, top, w1, w0, mat)
        lo, hi = sorted((u_end, ua if direction < 0 else ub))
        pa, pb = fr.P(lo, 0, (w0 + w1) / 2), fr.P(hi, 0, (w0 + w1) / 2)
        hz = (g, z) if direction < 0 else (z, g)
        xs = [fr.P(u, 0, w)[0] for u in (lo, hi) for w in (w0, w1)]; ys = [fr.P(u, 0, w)[1] for u in (lo, hi) for w in (w0, w1)]
        ax = 'x' if abs(fr.d.x) >= abs(fr.d.y) else 'y'
        self.b.ramp(min(xs), max(xs), min(ys), max(ys), ax, pa[0] if ax == 'x' else pa[1], round(hz[0], 3), pb[0] if ax == 'x' else pb[1], round(hz[1], 3))
        if walls:
            wm = self.trim
            t = 0.2
            for (wa, wb) in ((w1, w1 + t),):
                a_, b_ = (u_end, ua) if direction < 0 else (ub, u_end)
                za, zb = (g + 0.9, z + 0.9) if direction < 0 else (z + 0.9, g + 0.9)
                shape(self.G, fr, [(a_, gb), (b_, gb), (b_, zb), (a_, za)], w0=wb, w1=wa, mat=wm, outer_sides=True, back=True)
                p0, p1 = fr.P(a_, 0, wa), fr.P(b_, 0, wb)
                self.b.solid(min(p0[0], p1[0]), max(p0[0], p1[0]), min(p0[1], p1[1]), max(p0[1], p1[1]), max(za, zb))
        return u_end

    def _ramp_frame(self, fr, u0, u1, w0, w1, h0, h1):
        """A walkable ramp over a rectangle given in frame coords (axis-aligned bbox in game coords)."""
        pts = [fr.P(u, 0, w) for u in (u0, u1) for w in (w0, w1)]
        xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
        a = fr.n  # direction of increasing w (outward)
        if abs(a.x) >= abs(a.y):
            p0, p1 = fr.P((u0 + u1) / 2, 0, w0), fr.P((u0 + u1) / 2, 0, w1)
            self.b.ramp(min(xs), max(xs), min(ys), max(ys), 'x', p0[0], round(h0, 3), p1[0], round(h1, 3))
        else:
            p0, p1 = fr.P((u0 + u1) / 2, 0, w0), fr.P((u0 + u1) / 2, 0, w1)
            self.b.ramp(min(xs), max(xs), min(ys), max(ys), 'y', p0[1], round(h0, 3), p1[1], round(h1, 3))

    def walk(self, pts, w=1.3, mat='hk_concrete', step=1.0):
        """Creates: a paved walk along the polyline pts (Blender XY), draped on the real ground
        (grounds). The game's terrain is walkable already, so no ramps are recorded."""
        for a, b_ in zip(pts, pts[1:]):
            A, Bv = Vector((a[0], a[1], 0)), Vector((b_[0], b_[1], 0))
            L = (Bv - A).length
            if L < 0.1:
                continue
            d = (Bv - A) / L
            s = Vector((-d.y, d.x, 0)) * (w / 2)
            n = max(1, int(math.ceil(L / step)))
            prev = None
            for k in range(n + 1):
                c = A + d * (L * k / n)
                l, r = c + s, c - s
                cur = ((l.x, l.y, self.gz(l.x, l.y) + 0.04), (r.x, r.y, self.gz(r.x, r.y) + 0.04))
                if prev:
                    self.G.oface([prev[0], prev[1], cur[1], cur[0]], mat, (0, 0, 1))
                prev = cur

    def _door_hood(self, fr, u, w, z, depth):
        W = w + 0.8
        rise = 0.45
        shape(self.B, fr, [(u - W / 2, z + 0.15), (u + W / 2, z + 0.15), (u, z + 0.15 + rise)], w0=depth, w1=0.0, mat=self.trim, outer_sides=True)
        for s in (-1, 1):
            a, b_ = (u + s * W / 2, z + 0.12), (u, z + 0.2 + rise)
            q = [fr.P(a[0], a[1], depth + 0.1), fr.P(b_[0], b_[1], depth + 0.1), fr.P(b_[0], b_[1], -0.05), fr.P(a[0], a[1], -0.05)]
            self.B.oface(q, self.roof_mat, (fr.n.x * 0.0, fr.n.y * 0.0, 1.0))
            fbox(self.B, fr, u + s * (W / 2 - 0.15) - 0.06, u + s * (W / 2 - 0.15) + 0.06, z - 0.35, z + 0.15, depth * 0.8, 0.0, self.trim)

    # ------------------------------------------------------------------ porches
    def portico(self, i, u0, u1, depth, cols=4, z=None, top=None, col_r=0.2, roof='pediment', pitch=0.4,
                order='round', mat=None, rail=False, steps=True, deck_mat='hk_concrete', walk_to='street'):
        """Creates: a porch or portico in front of edge i between u0 and u1, `depth` m out: a deck at
        z (default the ground floor), `cols` columns ('round' tapered with base and capital, or
        'square' posts) up to `top` (default one storey; pass the eave for a full-height portico),
        an entablature and a roof ('pediment' gable facing out, 'hip', 'flat' with a low parapet,
        'shed' sloping to the wall), and steps down to the ground in front of its centre.
        Records solids for the columns and walkable ramps for the deck and the steps."""
        fr = self.edge(i)
        z = self.floor0 if z is None else z
        top = (z + self.S.storey - 0.1) if top is None else top
        m = mat or self.trim
        gmin = min(self.edge_ground(fr, u, w) for u in (u0, u1) for w in (0.2, depth)) - 0.3
        if z - gmin > 0.15:
            fbox(self.G, fr, u0, u1, gmin, z, depth, 0.0, deck_mat)
        self._ramp_frame(fr, u0, u1, 0.0, depth, z, z)
        us = [u0 + 0.35 + (u1 - u0 - 0.7) * k / max(1, cols - 1) for k in range(cols)] if cols > 1 else [(u0 + u1) / 2]
        cw = depth - 0.4
        ent = 0.45
        for u in us:
            p = fr.P(u, 0, cw)
            if order == 'round':
                r = col_r
                sk.lathe(self.B, p[0], p[1], [(r * 1.35, z), (r * 1.35, z + 0.22), (r * 1.05, z + 0.3), (r * 0.86, top - ent - 0.28),
                                              (r * 1.25, top - ent - 0.1), (r * 1.4, top - ent)], m, seg=8, close_top=True)
            else:
                fbox(self.B, fr, u - col_r, u + col_r, z, top - ent, cw + col_r, cw - col_r, m)
            self.b.solid(p[0] - col_r, p[0] + col_r, p[1] - col_r, p[1] + col_r, top)
        # entablature (beam along the front, returns to the wall)
        fbox(self.B, fr, u0, u1, top - ent, top, depth, 0.0, m)
        if roof == 'pediment':
            rise = (u1 - u0) / 2 * pitch
            uc = (u0 + u1) / 2
            shape(self.B, fr, [(u0, top), (u1, top), (uc, top + rise)], w0=depth, w1=-0.3, mat=m, outer_sides=False)
            for s in (-1, 1):
                ua = u0 - 0.15 if s < 0 else u1 + 0.15
                a = fr.P(ua, top - 0.05, depth + 0.15); b_ = fr.P(uc, top + rise + 0.12, depth + 0.15)
                c_ = fr.P(uc, top + rise + 0.12, -0.3); d_ = fr.P(ua, top - 0.05, -0.3)
                self.B.oface([a, b_, c_, d_], self.roof_mat, (0, 0, 1))
                self.B.oface([fr.P(ua, top - 0.05, depth + 0.15), fr.P(ua, top - 0.05, -0.3), fr.P(uc, top + rise - 0.05, -0.3),
                              fr.P(uc, top + rise - 0.05, depth + 0.15)], m, (0, 0, -1), geom.AO_SOFFIT)
        elif roof == 'hip' or roof == 'shed':
            rise = depth * pitch
            a, b_ = fr.P(u0 - 0.2, top, depth + 0.2), fr.P(u1 + 0.2, top, depth + 0.2)
            c_, d_ = fr.P(u1 + 0.2, top + rise, 0.0), fr.P(u0 - 0.2, top + rise, 0.0)
            self.B.oface([a, b_, c_, d_], self.roof_mat, (fr.n.x, fr.n.y, 2.0))
            if roof == 'hip':
                for uu, ue in ((u0 - 0.2, u0 - 0.2 + depth * 0.6), (u1 + 0.2, u1 + 0.2 - depth * 0.6)):
                    pass  # hip ends read as shed at game distance; kept simple
            fbox(self.B, fr, u0 - 0.2, u1 + 0.2, top - 0.15, top, depth + 0.2, 0.0, self.trim)
        else:  # flat with a low parapet / balustrade cap
            fbox(self.B, fr, u0, u1, top, top + 0.5, depth, 0.0, m)
        if steps:
            uc = (u0 + u1) / 2
            g = self.edge_ground(fr, uc, depth + 1.0)
            drop = z - g
            n = max(0, int(math.ceil(drop / 0.17 - 0.25))) if drop > 0.12 else 0
            sw = min(u1 - u0, max(1.8, (u1 - u0) * 0.5))
            if n:
                r = drop / n
                for k in range(n):
                    fbox(self.G, fr, uc - sw / 2, uc + sw / 2, gmin, z - (k + 1) * r, depth + (k + 1) * 0.32, depth + k * 0.32, deck_mat)
                self._ramp_frame(fr, uc - sw / 2, uc + sw / 2, depth, depth + n * 0.32, z, g)
            if walk_to is not None:
                p = fr.P(uc, 0, depth + n * 0.32)
                if walk_to == 'street':
                    walk_to = self.street_point(p, fr.n)
                if walk_to is not None:
                    self.walk([(p[0], p[1]), walk_to], w=1.5)

    def balcony(self, i, u0, u1, z, depth=1.0, rail='iron', mat=None, brackets=True, rail_h=1.0):
        """Creates: a balcony slab on edge i (u0..u1) at floor height z, `depth` m out, with an
        'iron' railing (posts + top rail), a 'solid' parapet or a 'wood' Monterey railing, and
        brackets under it."""
        fr = self.edge(i)
        m = mat or self.trim
        fbox(self.B, fr, u0, u1, z - 0.15, z, depth, 0.0, m)
        if rail == 'solid':
            fbox(self.B, fr, u0, u1, z, z + rail_h, depth, depth - 0.15, m)
            for uu in (u0, u1 - 0.15):
                fbox(self.B, fr, uu, uu + 0.15, z, z + rail_h, depth - 0.15, 0.0, m)
        else:
            rm = 'hk_iron' if rail == 'iron' else m
            n = max(2, int((u1 - u0) / (0.45 if rail == 'iron' else 0.25)))
            for k in range(n + 1):
                uu = u0 + 0.05 + (u1 - u0 - 0.1) * k / n
                p, q = fr.P(uu, z, depth - 0.06), fr.P(uu, z + 1.0, depth - 0.06)
                geom.beam(self.B, p, q, 0.035 if rail == 'iron' else 0.07, 0.035 if rail == 'iron' else 0.07, rm)
            for ww in (0.06,):
                geom.beam(self.B, fr.P(u0, z + 1.0, depth - ww), fr.P(u1, z + 1.0, depth - ww), 0.06, 0.05, rm)
                for uu in (u0 + 0.03, u1 - 0.03):
                    geom.beam(self.B, fr.P(uu, z + 1.0, depth - 0.06), fr.P(uu, z + 1.0, 0.0), 0.05, 0.05, rm)
        if brackets:
            for uu in (u0 + 0.2, u1 - 0.2):
                shape(self.B, fr, [(uu - 0.06, z - 0.15), (uu + 0.06, z - 0.15), (uu + 0.06, z - 0.5)], w0=depth * 0.8, w1=0.0, mat=m)
                fbox(self.B, fr, uu - 0.06, uu + 0.06, z - 0.6, z - 0.15, 0.18, 0.0, m)

    # ------------------------------------------------------------------ roofscape
    def chimney(self, x, y, w=0.9, d=0.6, top=None, mat=None, angle=None, cap=True):
        """Creates: a chimney stack centred at Blender (x, y), w x d, from below the eave to `top`
        (default 1.0 m above the house's highest ridge), with a projecting cap and a flue."""
        top = top if top is not None else self.ridge_top() + 1.0
        a = self.ang if angle is None else math.radians(angle)
        ca, sa = math.cos(a), math.sin(a)
        poly = lambda hw, hd: [(x + u * ca - v * sa, y + u * sa + v * ca) for u, v in ((-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd))]
        m = mat or self.wall
        prism(self.B, poly(w / 2, d / 2), self.eave - 1.0, top - 0.15, m, top=False)
        if cap:
            prism(self.B, poly(w / 2 + 0.07, d / 2 + 0.07), top - 0.15, top, m)
            prism(self.B, poly(0.13, 0.13), top, top + 0.35, 'hk_terracotta')

    def ridge_top(self):
        best = self.eave
        for pl in self.b.roof_plans:
            for p in pl['parts']:
                best = max(best, p['ridge_z'])
        return best

    def dormer(self, i, u, w=1.3, setback=0.6, h=1.5, roof='gable', pitch=None, win=None, mat=None, depth=None, eave=None):
        """Creates: a dormer on the roof slope above edge i at u: front wall (with a window) set back
        `setback` from the wall line, cheek walls, and a small 'gable', 'hip' or 'shed' roof. It runs
        back into the main roof far enough to bury its back end."""
        fr = self.edge(i)
        e = self.eave if eave is None else eave
        pitch_main = self.masses[0]['pitch'] if self.masses else self.S.pitch
        zb = e + setback * pitch_main - 0.05
        zt = zb + h + 0.3
        dep = depth if depth is not None else (zt + 0.6 - zb) / pitch_main + 0.4
        m = mat or self.wall
        w0, w1 = -setback, -setback - dep
        shape(self.B, fr, [(u - w / 2, zb - 0.3), (u + w / 2, zb - 0.3), (u + w / 2, zt), (u - w / 2, zt)],
              holes=[rect_pts(u - w / 2 + 0.2, u + w / 2 - 0.2, zb + 0.15, zt - 0.2)], w0=w0, w1=w1, mat=m, outer_sides=True, hole_sides=False)
        gw = w - 0.4
        q = [fr.P(u - gw / 2, zb + 0.15, w0 - 0.1), fr.P(u + gw / 2, zb + 0.15, w0 - 0.1), fr.P(u + gw / 2, zt - 0.2, w0 - 0.1), fr.P(u - gw / 2, zt - 0.2, w0 - 0.1)]
        self.B.oface(q, win or self.win, fr.n, uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
        for s in (-1, 1):
            uu = u + s * (w / 2 - 0.1)
            self.B.oface([fr.P(uu, zb + 0.15, w0), fr.P(uu, zt - 0.2, w0), fr.P(uu, zt - 0.2, w0 - 0.1), fr.P(uu, zb + 0.15, w0 - 0.1)], self.trim, (0, 0, 0) if False else fr.d * (-s))
        p2 = pitch or 0.8
        if roof == 'shed':
            a, b_ = fr.P(u - w / 2 - 0.15, zt, w0 + 0.25), fr.P(u + w / 2 + 0.15, zt, w0 + 0.25)
            c_, d_ = fr.P(u + w / 2 + 0.15, zt + 0.25, w1), fr.P(u - w / 2 - 0.15, zt + 0.25, w1)
            self.B.oface([a, b_, c_, d_], self.roof_mat, (0, 0, 1))
        else:
            rise = (w / 2 + 0.15) * p2
            shape(self.B, fr, [(u - w / 2, zt), (u + w / 2, zt), (u, zt + rise - 0.1)], w0=w0, mat=m)
            for s in (-1, 1):
                ua = u + s * (w / 2 + 0.15)
                pts = [fr.P(ua, zt - 0.08, w0 + 0.25), fr.P(u, zt + rise, w0 + 0.25), fr.P(u, zt + rise, w1), fr.P(ua, zt - 0.08, w1)]
                self.B.oface(pts, self.roof_mat, (0, 0, 1))

    def bay(self, i, u, w=2.6, depth=0.9, z0=None, z1=None, roof='hip', win=None):
        """Creates: a canted bay window on edge i centred at u: a front face and two 45-degree sides
        with windows, from z0 (default the ground floor) to z1, with a small roof."""
        fr = self.edge(i)
        z0 = self.floor0 if z0 is None else z0
        z1 = (z0 + self.S.storey - 0.4) if z1 is None else z1
        g = min(self.edge_ground(fr, u + s * w / 2, 0.3) for s in (-1, 1))
        zb = min(z0, g - 0.2)
        a0, a1 = u - w / 2, u + w / 2
        f0, f1 = a0 + depth, a1 - depth
        pts = [(a0, 0.0), (f0, depth), (f1, depth), (a1, 0.0)]
        P = lambda q, z: fr.P(q[0], z, q[1])
        wm = win or self.win
        for (pa, pb) in zip(pts, pts[1:]):
            self.B.oface([P(pa, zb), P(pb, zb), P(pb, z1), P(pa, z1)], self.wall, fr.n + (fr.d * (pb[1] - pa[1]) * -1 if False else Vector((0, 0, 0))))
            # inset window across the face
            ins = 0.18
            ga = (pa[0] + (pb[0] - pa[0]) * ins, pa[1] + (pb[1] - pa[1]) * ins + 0.02)
            gb = (pb[0] - (pb[0] - pa[0]) * ins, pb[1] - (pb[1] - pa[1]) * ins + 0.02)
            out = Vector((P(pb, 0) - P(pa, 0)).cross(Vector((0, 0, 1))))
            self.B.oface([P(ga, z0 + 0.75), P(gb, z0 + 0.75), P(gb, z1 - 0.35), P(ga, z1 - 0.35)], wm, out,
                         uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
        for (pa, pb) in zip(pts, pts[1:]):   # fix normals of the bay walls (outward)
            pass
        # roof: hipped lid from z1
        apex = z1 + 0.6
        mid = [(a0 + 0.4, 0.0), (a1 - 0.4, 0.0)]
        lid = [(a0 - 0.1, -0.05), (f0 - 0.05, depth + 0.12), (f1 + 0.05, depth + 0.12), (a1 + 0.1, -0.05)]
        for k in range(3):
            pa, pb = lid[k], lid[k + 1]
            self.B.oface([P(pa, z1), P(pb, z1), P(mid[1], apex) if k == 2 else P(mid[0] if k == 0 else mid[1], apex),
                          P(mid[0], apex)], self.roof_mat, (0, 0, 1))
        self.B.oface([P(q, z1) for q in lid], self.trim, (0, 0, -1), geom.AO_SOFFIT)

    def half_timber(self, i, v0, v1, spacing=0.9, u0=None, u1=None, mat=None, braces=True):
        """Creates: dark timber framing on edge i between heights v0..v1 (studs every `spacing`,
        a sill and head plate, diagonal braces at the ends) laid 3 cm proud of the wall."""
        fr = self.edge(i)
        m = mat or paint((0.20, 0.14, 0.10), name='hk_timber')
        a, b_ = (0.15 if u0 is None else u0), (fr.L - 0.15 if u1 is None else u1)
        for vv in (v0, v1 - 0.18):
            fbox(self.B, fr, a, b_, vv, vv + 0.18, 0.04, 0.0, m)
        n = max(1, int((b_ - a) / spacing))
        for k in range(n + 1):
            uu = a + (b_ - a) * k / n
            fbox(self.B, fr, uu - 0.08, uu + 0.08, v0 + 0.18, v1 - 0.18, 0.04, 0.0, m)
        if braces and n >= 2:
            for (ua, ub) in ((a, a + (b_ - a) / n), (b_, b_ - (b_ - a) / n)):
                geom.beam(self.B, fr.P(ua, v0 + 0.2, 0.02), fr.P(ub, v1 - 0.2, 0.02), 0.15, 0.04, m)

    def gable_timber(self, i, eave, apex, mat=None):
        """Creates: half-timbering in a gable end over edge i (from eave to apex): king post and
        two struts, laid proud of the gable wall."""
        fr = self.edge(i)
        m = mat or paint((0.20, 0.14, 0.10), name='hk_timber')
        L = fr.L
        fbox(self.B, fr, 0.2, L - 0.2, eave, eave + 0.2, 0.05, 0.0, m)
        fbox(self.B, fr, L / 2 - 0.09, L / 2 + 0.09, eave + 0.2, apex - 0.4, 0.05, 0.0, m)
        for s in (-1, 1):
            geom.beam(self.B, fr.P(L / 2 + s * L * 0.3, eave + 0.2, 0.025), fr.P(L / 2 + s * 0.1, eave + (apex - eave) * 0.6, 0.025), 0.16, 0.05, m)

    def letter_board(self, i, u, v, size=0.5, text=None, board=(0.14, 0.12, 0.10), color='white', pad=0.18, proud=0.06, out=0.0):
        """Creates: the chapter's Greek letters as plain raised block capitals on a board fixed to
        edge i, centred at (u, v). Only for chapters identified from OSM / a published address."""
        text = text or self.letters
        if not text:
            return
        fr = self.edge(i)
        W = text_width(text, size)
        bm = paint(board, name='hk_board_' + _hex(board)) if board else None
        proud += out
        if bm:
            fbox(self.B, fr, u - W / 2 - pad, u + W / 2 + pad, v - size / 2 - pad, v + size / 2 + pad, proud, out, bm)
        lm = {'white': 'hk_letter_white', 'gold': 'hk_letter_gold', 'blue': 'hk_letter_blue'}.get(color, color)
        x = u - W / 2
        sw = size * 0.13
        w0 = proud + 0.03
        for ch in text:
            adv, strokes = GLYPHS[ch]
            for pl in strokes:
                for p, q in zip(pl, pl[1:]):
                    a = (x + p[0] * size, v - size / 2 + p[1] * size)
                    c = (x + q[0] * size, v - size / 2 + q[1] * size)
                    du, dv = c[0] - a[0], c[1] - a[1]
                    L = math.hypot(du, dv)
                    if L < 1e-4:
                        continue
                    nu, nv = -dv / L * sw / 2, du / L * sw / 2
                    eu, ev = du / L * sw / 2, dv / L * sw / 2   # extend so joints close
                    quad = [(a[0] + nu - eu, a[1] + nv - ev), (a[0] - nu - eu, a[1] - nv - ev), (c[0] - nu + eu, c[1] - nv + ev), (c[0] + nu + eu, c[1] + nv + ev)]
                    shape(self.B, fr, quad, w0=w0, w1=proud, mat=lm, outer_sides=True)
            x += (adv + 0.28) * size

    def letters_default(self, size=0.5, **kw):
        """The letter board on the front wall, centred over the main door, in the band between the
        top storey's window heads and the eave. Windows that would sit behind it are left out."""
        if not self.letters:
            return
        i, u = (self.doors[0][0], self.doors[0][1]) if self.doors else (self.front, self.edge(self.front).L / 2)
        fr = self.edge(i)
        W = text_width(self.letters, size) + 0.36
        u = min(max(u, W / 2 + 0.4), fr.L - W / 2 - 0.4)
        top = self._top_at(i, fr)
        v = top - 0.25 - size / 2 - 0.18
        self.blockers.setdefault(i, []).append((u - W / 2 - 0.2, u + W / 2 + 0.2, v - size / 2 - 0.3, v + size / 2 + 0.3))
        self.letter_board(i, u, v, size=size, **kw)

    # ------------------------------------------------------------------ site
    def low_wall(self, pts, h=0.6, t=0.3, mat=None, cap=True):
        """Creates: a low garden wall along the polyline pts (Blender XY), following the ground,
        with a coping (grounds). Records solids in 1.5 m pieces."""
        m = mat or self.wall
        for a, b_ in zip(pts, pts[1:]):
            A, Bv = Vector((a[0], a[1], 0)), Vector((b_[0], b_[1], 0))
            L = (Bv - A).length
            n = max(1, int(math.ceil(L / 1.5)))
            d = (Bv - A) / L
            for k in range(n):
                p, q = A + d * (L * k / n), A + d * (L * (k + 1) / n)
                fr = Frame((p.x, p.y), (q.x, q.y))
                g0, g1 = self.gz(p.x, p.y), self.gz(q.x, q.y)
                gb = min(g0, g1) - 0.3
                shape(self.G, fr, [(0, gb), (fr.L, gb), (fr.L, g1 + h), (0, g0 + h)], w0=t / 2, w1=-t / 2, mat=m, outer_sides=True, back=True)
                if cap:
                    geom.beam(self.G, fr.P(0, g0 + h + 0.04, 0), fr.P(fr.L, g1 + h + 0.04, 0), t + 0.08, 0.08, self.trim if m != self.wall else m)
                xs = (p.x, q.x); ys = (p.y, q.y)
                self.b.solid(min(xs) - t / 2, max(xs) + t / 2, min(ys) - t / 2, max(ys) + t / 2, max(g0, g1) + h)

    def hedge(self, pts, h=1.1, t=0.8):
        """Creates: a clipped hedge along the polyline pts, following the ground (grounds)."""
        for a, b_ in zip(pts, pts[1:]):
            fr = Frame(a, b_)
            n = max(1, int(math.ceil(fr.L / 2.0)))
            for k in range(n):
                u0, u1 = fr.L * k / n, fr.L * (k + 1) / n
                p, q = fr.P(u0, 0), fr.P(u1, 0)
                g0, g1 = self.gz(p[0], p[1]), self.gz(q[0], q[1])
                gb = min(g0, g1) - 0.2
                shape(self.G, fr, [(u0, gb), (u1, gb), (u1, g1 + h), (u0, g0 + h)], w0=t / 2, w1=-t / 2, mat='hk_hedge', outer_sides=True, back=True)
                xs = (p[0], q[0]); ys = (p[1], q[1])
                self.b.solid(min(xs) - t / 2, max(xs) + t / 2, min(ys) - t / 2, max(ys) + t / 2, max(g0, g1) + h)

    def lamp_post(self, x, y, h=2.2):
        z = self.gz(x, y)
        sk.lathe(self.G, x, y, [(0.08, z - 0.1), (0.05, z + h), (0.0, z + h)], 'hk_iron', seg=6)
        geom.prism(self.G, ngon(x, y, 0.16, 4, math.pi / 4), z + h, z + h + 0.4, 'lamp')
        self.b.solid(x - 0.1, x + 0.1, y - 0.1, y + 0.1, z + h)

    # ------------------------------------------------------------------ build
    def _mass_of(self, x, y):
        for m in self.masses:
            if m['poly'] is not None and kit_roofs._inside((x, y), m['poly']):
                return m
        return self.masses[0] if self.masses else None

    def _top_at(self, i, fr):
        c = self.edge_cfg.get(i, {})
        if 'top' in c:
            return c['top']
        p = fr.P(fr.L / 2, 0, -0.3)
        m = self._mass_of(p[0], p[1])
        return m['eave'] if m else self.eave

    def _auto_windows(self, i, fr, top):
        c = self.edge_cfg.get(i, {})
        if c.get('skip'):
            return
        L = fr.L
        ww = c.get('win_w', self.S.win_w)
        wh = c.get('win_h', self.S.win_h)
        bay = c.get('bay', 2.9)
        if 'us' in c:
            us = c['us']
        else:
            if L < max(2.2, ww + 1.0):
                return
            n = c.get('bays') or max(1, int(round((L - 1.4) / bay)))
            us = [L * (k + 0.5) / n for k in range(n)]
        ks = c.get('storeys', list(range(-1, self.storeys + 1)))
        for k in ks:
            fl = self.floor(k)
            v0 = fl + c.get('sill', 0.85)
            v1 = v0 + wh
            if v1 > top - 0.3:
                # attic storey: allowed only in gable walls handled by cfg; otherwise none
                continue
            for u in us:
                if u - ww / 2 < 0.45 or u + ww / 2 > L - 0.45:
                    continue
                g = max(self.edge_ground(fr, u - ww / 2, 0.3), self.edge_ground(fr, u + ww / 2, 0.3))
                if v0 < g + 0.35 or v0 < 0.3:
                    continue
                if any(o['k'] == 'door' and o['u0'] - 0.5 < u + ww / 2 and u - ww / 2 < o['u1'] + 0.5 and o['v0'] - 0.3 < v1 and v0 < o['v1'] + 0.3
                       for o in self.ops[i]):
                    continue
                if any(b0 < u + ww / 2 and u - ww / 2 < b1 and c0 < v1 and v0 < c1 for b0, b1, c0, c1 in self.blockers.get(i, [])):
                    continue
                if any(o.get('manual') and o['u0'] - 0.2 < u + ww / 2 and u - ww / 2 < o['u1'] + 0.2 and o['v0'] < v1 and v0 < o['v1']
                       for o in self.ops[i]):
                    continue
                self.ops[i].append(dict(k=c.get('kind', 'rect'), u0=u - ww / 2, u1=u + ww / 2, v0=v0, v1=v1, mat=c.get('win', self.win),
                                        d=self.S.reveal, casing=c.get('casing', self.S.casing),
                                        shutters=c.get('shutters', self.shutter is not None), sill=c.get('sill_trim', self.S.sill)))

    def _build_wall(self, i):
        fr = self.edge(i)
        c = self.edge_cfg.get(i, {})
        top = self._top_at(i, fr)
        if i not in self._windowed:
            self._auto_windows(i, fr, top)
        ops = self.ops[i]
        holes = []
        for o in ops:
            if o['k'] == 'door' and o.get('arch'):
                holes.append(geom.arch_pts(o['u0'], o['u1'], o['v0'], o['v1'], 6))
            elif o['k'] == 'arch':
                holes.append(geom.arch_pts(o['u0'], o['u1'], o['v0'], o['v1'], 6))
            else:
                holes.append(rect_pts(o['u0'], o['u1'], o['v0'], o['v1']))
        wm = c.get('wall', self.wall)
        shape(self.B, fr, rect_pts(0, fr.L, -0.05, top), holes, w0=0.0, mat=wm)
        if self.S.base_course:
            g = max(0.0, min(self.edge_ground(fr, u, 0.2) for u in (0.2, fr.L / 2, fr.L - 0.2)))
            fbox(self.B, fr, 0, fr.L, -0.05, g + self.S.base_course[0], 0.04, 0.0, self.S.base_course[1])
        self.b._note_frame(fr)
        for o, hp in zip(ops, holes):
            d = o['d']
            h = geom.cw(hp)
            for k in range(len(h)):
                a, b_ = h[k], h[(k + 1) % len(h)]
                self.B.face([fr.P(a[0], a[1], 0.0), fr.P(a[0], a[1], -d), fr.P(b_[0], b_[1], -d), fr.P(b_[0], b_[1], 0.0)], wm, geom.AO_REVEAL)
            u0, u1, v0, v1 = o['u0'], o['u1'], o['v0'], o['v1']
            uvf = lambda q: ((q[0] - u0) / (u1 - u0), (q[1] - v0) / (v1 - v0))
            if o['k'] == 'door':
                pts = geom.ccw(hp)
                geom.fan(self.B, fr, pts, -d, o['mat'], uvfn=lambda uu, vv: ((uu - u0) / (u1 - u0), (vv - v0) / (v1 - v0)))
                s = o.get('surround', 'casing')
                if s in ('casing', 'pediment', 'fanlight'):
                    cw_ = 0.14
                    if o.get('arch'):
                        fbox(self.B, fr, u0 - cw_, u0, v0, v1 - (u1 - u0) / 2, 0.05, 0.0, self.trim)
                        fbox(self.B, fr, u1, u1 + cw_, v0, v1 - (u1 - u0) / 2, 0.05, 0.0, self.trim)
                    else:
                        shape(self.B, fr, rect_pts(u0 - cw_, u1 + cw_, v0, v1 + cw_), [rect_pts(u0, u1, v0 - 0.01, v1)], w0=0.05, w1=0.0,
                              mat=self.trim, outer_sides=True, hole_sides=False)
                if s == 'pediment':
                    uc = (u0 + u1) / 2; W2 = (u1 - u0) / 2 + 0.35
                    fbox(self.B, fr, uc - W2, uc + W2, v1 + 0.14, v1 + 0.3, 0.16, 0.0, self.trim)
                    shape(self.B, fr, [(uc - W2, v1 + 0.3), (uc + W2, v1 + 0.3), (uc, v1 + 0.3 + W2 * 0.4)], w0=0.16, w1=0.0, mat=self.trim, outer_sides=True)
                    for uu in (u0 - 0.28, u1 + 0.14):
                        fbox(self.B, fr, uu, uu + 0.14, v0, v1 + 0.14, 0.1, 0.0, self.trim)
                continue
            q = [fr.P(x, y, -d) for x, y in ((u0, v0), (u1, v0), (u1, v1), (u0, v1))] if o['k'] == 'rect' else None
            if q:
                r = o.get('rep', 1)
                self.B.face(q, o['mat'], 1.0, [(0, 0), (r, 0), (r, 1), (0, 1)])
                for k in range(1, int(o.get('mullions', 0))):   # real mullions between ribbon panes
                    um = u0 + (u1 - u0) * k / o['mullions']
                    fbox(self.B, fr, um - 0.04, um + 0.04, v0, v1, -d + 0.06, -d, o.get('mullion_mat', 'hk_iron'))
            else:
                geom.fan(self.B, fr, geom.ccw(hp), -d, o['mat'], uvfn=lambda uu, vv: ((uu - u0) / (u1 - u0), (vv - v0) / (v1 - v0)))
            if o.get('casing'):
                cw_ = 0.11
                outer = rect_pts(u0 - cw_, u1 + cw_, v0 - (0.0 if o.get('sill') else cw_), v1 + cw_)
                shape(self.B, fr, outer, [rect_pts(u0, u1, v0 - 0.02, v1)], w0=0.04, w1=0.0, mat=self.trim, outer_sides=True, hole_sides=False)
            if o.get('sill'):
                fbox(self.B, fr, u0 - 0.16, u1 + 0.16, v0 - 0.1, v0, 0.09, 0.0, self.trim)
            if o.get('shutters') and self.shutter and o['k'] == 'rect':
                sw = (u1 - u0) / 2 * 0.95
                for (a, b_) in ((u0 - 0.13 - sw, u0 - 0.13), (u1 + 0.13, u1 + 0.13 + sw)):
                    if a < 0.05 or b_ > fr.L - 0.05:
                        continue
                    fbox(self.B, fr, a, b_, v0 + 0.02, v1 - 0.02, 0.05, 0.0, self.shutter)

    def _build_roofs(self):
        for m in self.masses:
            k0 = len(self.B.M)
            if m['roof'] == 'slab':
                self._slab_roof(m['poly'] or self.fp, m['eave'], m['over'], m.get('t', 0.3))
                continue
            if m['roof'] == 'flat':
                poly = m['poly'] or self.fp
                self.b.flat_roof(poly, m['eave'] - 0.6, 'hk_flat')
                # parapet coping on top of the walls (the walls rise to the eave)
                pts = geom.ccw(poly)
                for a, b_ in zip(pts, pts[1:] + pts[:1]):
                    fr = Frame(a, b_)
                    geom.beam(self.B, fr.P(-0.05, m['eave'] + 0.04, 0.0), fr.P(fr.L + 0.05, m['eave'] + 0.04, 0.0), 0.36, 0.08, self.trim)
                    shape(self.B, fr, rect_pts(0, fr.L, m['eave'] - 0.6, m['eave']), w0=-0.25, mat=self.wall, back=False)
                    self.B.M[-1] = self.B.M[-1]
                continue
            gw = self.wall
            mr = m.get('max_ridge', 'osm' if m['poly'] is None else None)
            if mr == 'osm':
                mr = self.osm_ridge()
            if mr is not None:
                rz = self._trial_ridge(m)
                if rz > mr + 0.05:
                    newp = max(0.22, m['pitch'] * max(0.0, mr - m['eave']) / max(rz - m['eave'], 0.1))
                    self.extra_notes.append('pitch %.2f -> %.2f to keep the ridge near the OSM height (%.1f)' % (m['pitch'], newp, mr))
                    m['pitch'] = newp
            self.b.roof(m['eave'], m['pitch'], kind=m['roof'], poly=m['poly'] or self.fp, over=m['over'], adjoining=m['adjoining'],
                        snap=m.get('snap', 0.8), gable_wall=gw, chevron=False, mat=m['mat'], axis_deg=m['axis_deg'], t=0.14)
            fascia = self.trim
            for k in range(k0, len(self.B.M)):
                if self.B.M[k] == 'stone':
                    self.B.M[k] = fascia

    def _slab_roof(self, poly, z, over, t, mat=None):
        """Creates: a modern flat roof - the roof surface at z over poly, a slab that projects `over`
        beyond the walls with a fascia `t` deep and a soffit underneath."""
        pts = geom.ccw(list(poly))
        out = offset_poly(pts, over)
        self.b.flat_roof(pts, z, 'hk_flat')
        fm = mat or self.trim
        n = len(pts)
        for k in range(n):
            a, b_ = pts[k], pts[(k + 1) % n]
            A, B_ = out[k], out[(k + 1) % n]
            self.B.oface([(a[0], a[1], z), (b_[0], b_[1], z), (B_[0], B_[1], z), (A[0], A[1], z)], 'hk_flat', (0, 0, 1))
            self.B.oface([(a[0], a[1], z - t), (b_[0], b_[1], z - t), (B_[0], B_[1], z - t), (A[0], A[1], z - t)], fm, (0, 0, -1), geom.AO_SOFFIT)
            nx, ny = (B_[1] - A[1]), -(B_[0] - A[0])
            self.B.oface([(A[0], A[1], z - t), (B_[0], B_[1], z - t), (B_[0], B_[1], z + 0.08), (A[0], A[1], z + 0.08)], fm, (nx, ny, 0))
        self.b.roof_plans.append(dict(eave=z, pitch=0.0, kind='slab', angle_deg=0.0, parts=[dict(rect=(0, 0, 0, 0), sides={}, ridge='-', ridge_z=z + 0.08, vertical=[])]))

    def ribbon(self, i, v0, v1, u0=0.5, u1=None, pane=1.25, mat=None, depth=0.12, mullions=True, mullion_mat='hk_iron'):
        """Adds a ribbon window to edge i: one continuous glazed band from u0 to u1 (default the
        whole edge less 0.5 m), v0..v1, in panes about `pane` m wide (texture repeat + mullions)."""
        fr = self.edge(i)
        u1 = fr.L - 0.5 if u1 is None else u1
        n = max(1, int(round((u1 - u0) / pane)))
        mat = mat or window_mat('grid 1x1', self.S.win_frame)
        self.ops[i].append(dict(k='rect', u0=u0, u1=u1, v0=v0, v1=v1, mat=mat, d=depth, casing=False, shutters=False, sill=False,
                                manual=True, rep=n, mullions=n if mullions else 0, mullion_mat=mullion_mat))

    def tower(self, poly, top, mat=None, over=0.3, strip=None):
        """Creates: a taller flat-topped block (stair tower) over poly from the ground to `top`, with a
        thin slab cap; strip=(Frame, u_centre, v0, v1, width) adds a vertical window strip on that face."""
        pts = geom.ccw(list(poly))
        m = mat or self.wall
        gmin = min(self.gz(*p) for p in pts) - 0.3
        prism(self.B, pts, min(0.0, gmin), top, m, top=False)
        self._slab_roof(pts, top, over, 0.25)
        if strip:
            fr, uc, v0, v1, w = strip
            self.B.face([fr.P(uc - w / 2, v0, 0.02), fr.P(uc + w / 2, v0, 0.02), fr.P(uc + w / 2, v1, 0.02), fr.P(uc - w / 2, v1, 0.02)],
                        window_mat('grid 6x1', self.S.win_frame), 1.0, [(0, 0), (1, 0), (1, 1), (0, 1)])

    def osm_ridge(self):
        """Highest roof point implied by the OSM height (LA County lidar), in the model frame: the
        height above the mean ground along the footprint."""
        g = sum(self.gz(*p) for p in self.fp) / self.n
        return max(0.0, g) + float(self.b.osm.get('height') or 0)

    def _trial_ridge(self, m):
        from ucla_arch import building as bmod
        s = bmod.Building('_trial', footprint=self.fp, name='_trial')
        bmod._CURRENT.remove(s)
        plan = kit_roofs.build_roof(s, m['poly'] or self.fp, m['eave'], m['pitch'], kind=m['roof'], over=m['over'],
                                    adjoining=m['adjoining'], snap=m.get('snap', 0.8), chevron=False, mat=m['mat'], axis_deg=m['axis_deg'])
        return max(p['ridge_z'] for p in plan)

    def finish(self, site=True, review_terrain=True):
        """Builds the walls (with every opening declared so far plus automatic windows), the roofs,
        the default front door when none was declared, and (review renders only) the real terrain
        around the house. Prints the triangle count."""
        if not self.masses:
            self.roof()
        if not self.doors:
            self.door()
        self._build_roofs()
        # automatic windows first, then keep the house inside its triangle budget
        for e in self.E:
            if e['length'] >= 0.05:
                self._auto_windows(e['i'], self.edge(e['i']), self._top_at(e['i'], self.edge(e['i'])))
                self._windowed.add(e['i'])
        wins = [o for ops in self.ops.values() for o in ops if o['k'] != 'door']
        est = lambda: sum(len(f) - 2 for f in self.B.F) + 8 * len(self.E) + sum(
            22 + (16 if o.get('casing') else 0) + (10 if o.get('sill') else 0) + (20 if o.get('shutters') else 0) for o in wins)
        for key, label in (('shutters', 'shutters'), ('casing', 'window casings'), ('sill', 'sills')):
            if est() <= self.budget:
                break
            for o in wins:
                o[key] = False
            self.extra_notes.append('dropped %s to stay within %d triangles' % (label, self.budget))
        for e in self.E:
            if e['length'] < 0.05:
                continue
            self._build_wall(e['i'])
        tris = lambda acc: sum(len(f) - 2 for f in acc.F)
        self.b.warn(('(info) housekit %s: front edge #' + str(self.front) + ', base %.2f, floor0 %.2f, storeys %d, eave %.2f, ridge %.2f (OSM height %.1f); building %d tris, grounds %d tris')
              % (self.b.slug, self.base, self.floor0, self.storeys, self.eave, self.ridge_top(), self.b.osm.get('height', 0),
                 tris(self.B), tris(self.G)))
        if self.extra_notes:
            self.b.warn('(info) ' + '; '.join(self.extra_notes))
        if review_terrain and not sk.exporting():
            xs = [p[0] for p in self.fp]; ys = [p[1] for p in self.fp]
            pad = 14
            fp = self.fp
            sk.terrain_drape(self.G, min(xs) - pad, max(xs) + pad, min(ys) - pad, max(ys) + pad, 'hk_lawn', dz=-self.base - 0.02,
                             skip=lambda x, y: kit_roofs._inside((x, y), fp))
