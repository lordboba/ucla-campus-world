"""Shared pieces for the UCLA Samueli engineering complex (Engineering IV, V, VI, Boelter Hall):
materials seen on those buildings and a few facade helpers. Building-specific code stays in the specs.

    import mk_engineering as eng
    eng.setup()          # after mk.setup()
"""

import numpy as np

from ucla_arch import materials, textures
from ucla_arch.geom import fbox, shape, rect_pts
import modernkit as mk


def _banded_brick(tones, every=4, dark=0.62, light=None, seed=5, mortar_col=(0.62, 0.58, 0.52)):
    """Modular brick (mk._brick_tex) where every `every`-th course is a recessed (dark) course, or,
    with light=(r, g, b), a lighter cast-stone coloured course instead."""
    base = mk._brick_tex(tones, seed=seed, mortar_col=mortar_col)

    def make():
        d = base()
        course, tile_w, tile_h = 0.0762, 0.2032 * 10, 0.0762 * 16
        U, V = textures.uv_grid(512, 256, tile_w, tile_h)
        row = np.floor(V / course).astype(int)
        hit = (row % every) == (every - 1)
        c = d['color']
        if light is not None:
            c = np.where(hit[..., None], np.array(light)[None, None, :] * (0.95 + 0.05 * c[..., :1]), c)
            hgt = np.where(hit, 0.6, 1.0)
        else:
            c = np.where(hit[..., None], c * dark, c)
            hgt = np.where(hit, 0.0, 1.0)
        mv = (V % course) < 0.009
        hgt = np.where(mv, 0.0, hgt)
        return {'color': np.clip(c, 0, 1), 'normal': textures.normal_from_height(hgt, 3.0)}
    return make


def _grille_tex(base=(0.86, 0.83, 0.76), hole=(0.10, 0.10, 0.11), cell=0.5, web=0.09):
    """Concrete screen block (Boelter Hall's stair screens): a square grid of open cells, each
    `cell` m with a `web` m concrete web; the openings read dark."""
    def make():
        W = H = 256
        U, V = textures.uv_grid(W, H, cell * 2, cell * 2)
        n = textures.vnoise(W, H, 8, 8, 3, 3)
        fu = (U % cell) < web
        fv = (V % cell) < web
        solid = fu | fv
        c = np.where(solid[..., None], np.array(base)[None, None, :] * (0.94 + 0.1 * n)[..., None],
                     np.array(hole)[None, None, :])
        hgt = np.where(solid, 1.0, 0.0)
        return {'color': np.clip(c, 0, 1), 'normal': textures.normal_from_height(hgt, 4.0)}
    return make


ENG_MATERIALS = {
    # Engineering VI: orange-red modular brick with a deep recessed course every 4th row
    'eng_brick_orange': dict(texture=_banded_brick([(0.72, 0.38, 0.24), (0.76, 0.42, 0.27), (0.68, 0.35, 0.22),
                                                    (0.74, 0.44, 0.30)], every=4, dark=0.55, seed=31),
                             tile=(2.032, 1.2192), rough=0.88, nstrength=1.4),
    # Engineering IV / V: red brick with a pale cast-stone coloured course every 8th row
    'eng_brick_red': dict(texture=_banded_brick([(0.56, 0.25, 0.18), (0.60, 0.29, 0.20), (0.51, 0.22, 0.16),
                                                 (0.58, 0.31, 0.23)], every=8, light=(0.80, 0.66, 0.52), seed=32),
                          tile=(2.032, 1.2192), rough=0.88, nstrength=1.2),
    # Boelter Hall: plain 1960s red brick (spandrel panels, planters)
    'eng_brick_boelter': dict(texture=mk._brick_tex([(0.60, 0.27, 0.19), (0.64, 0.31, 0.22), (0.55, 0.24, 0.17),
                                                     (0.66, 0.35, 0.25)], seed=33, mortar_col=(0.70, 0.66, 0.60)),
                              tile=(2.032, 1.2192), rough=0.88, nstrength=1.2),
    'eng_grille': dict(texture=_grille_tex(), tile=(1.0, 1.0), rough=0.9, nstrength=1.0),
    'eng_castst': dict(texture=mk._panel_tex((0.84, 0.78, 0.66), 0.04, 1.2, 0.3, joint=0.01, seed=34),
                       tile=(1.2, 0.3), rough=0.8, nstrength=0.6),
    'eng_white': dict(texture=mk._panel_tex((0.90, 0.89, 0.85), 0.02, 3.0, 1.0, joint=0.006, joint_dark=0.7, seed=35),
                      tile=(3.0, 1.0), rough=0.8, nstrength=0.4),
    'eng_louver': dict(texture=mk._louvre_tex((0.74, 0.74, 0.72), pitch=0.12, seed=36), tile=(1.0, 1.2), rough=0.5,
                       metal=0.4, nstrength=0.8),
    'eng_salmon': dict(texture=mk._panel_tex((0.84, 0.56, 0.46), 0.03, 3.0, 0.7, joint=0.006, seed=38), tile=(3.0, 0.7),
                       rough=0.85, nstrength=0.4),
    'eng_mauve': dict(texture=mk._panel_tex((0.56, 0.53, 0.54), 0.02, 1.5, 0.75, joint=0.01, joint_dark=0.6, seed=37),
                      tile=(1.5, 0.75), rough=0.45, metal=0.25, nstrength=0.6),
}


def setup():
    for k, v in ENG_MATERIALS.items():
        materials.define(k, **v)


def bands(acc, fr, u0, u1, zs, h=0.3, proj=0.06, mat='eng_castst'):
    """Thin projecting horizontal bands (floor-line string courses) at heights zs."""
    for z in zs:
        fbox(acc, fr, u0, u1, z - h / 2, z + h / 2, proj, 0.0, mat)


def louvre_box(acc, fr, u0, u1, v0, v1, floor_zs, depth=1.0, glass='glass_curtain', frame='alum',
               blade='eng_louver', blades=((0.0, 0.9), (2.3, 0.5)), side=True, mull=1.6):
    """A glazed bay projecting `depth` from the wall (u0..u1, v0..v1): curtain glass on the front at
    w=depth, glass returns at both ends, a solid slab edge at every floor line, and bands of
    horizontal sunshade blades (each (offset above floor, band height)) in front of the glass."""
    from ucla_arch.geom import Frame
    shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=depth, mat=glass)
    if side:
        for a, c in ((fr.P(u0, 0, 0), fr.P(u0, 0, depth)), (fr.P(u1, 0, depth), fr.P(u1, 0, 0))):
            sf = Frame((a.x, a.y), (c.x, c.y))
            shape(acc, sf, rect_pts(0.0, sf.L, v0, v1), w0=0.0, mat=glass)
    n = max(1, int(round((u1 - u0) / mull)))
    for k in range(n + 1):
        uu = u0 + (u1 - u0) * k / n
        fbox(acc, fr, max(u0, uu - 0.04), min(u1, uu + 0.04), v0, v1, depth + 0.08, depth, frame)
    for z in list(floor_zs) + [v0, v1]:
        if v0 - 0.01 <= z <= v1 + 0.01:
            fbox(acc, fr, u0 - 0.05, u1 + 0.05, max(v0, z - 0.25), min(v1, z + 0.25), depth + 0.12, 0.0, frame)
    for z in floor_zs:
        for off, hh in blades:
            a = z + off + 0.25
            if a + hh <= v1 - 0.2 and a >= v0:
                fbox(acc, fr, u0, u1, a, a + hh, depth + 0.42, depth + 0.3, blade)
