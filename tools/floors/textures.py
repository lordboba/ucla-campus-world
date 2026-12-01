"""UCLA floor materials: seamless procedural PBR tiles for the campus's hard surfaces.

    python tools/floors/textures.py                # all materials
    python tools/floors/textures.py brick_running  # one or more ids
    python tools/floors/textures.py --check        # seam / moire report only (reads the written maps)

Writes client/public/textures/floors/<id>_albedo.webp, _normal.webp, _rough.webp, _ao.webp and
manifest.json. What each surface is, and why, is in data/floors/RESEARCH.md; the conventions (tile
size, tint, normal convention) are in tools/floors/README.md.

Every material is a function that returns linear albedo, height (m), roughness and optional AO for
an S x S metre tile at N x N pixels. They are built from tools/floors/texlib.py, whose pieces are
all periodic, so tiles are seamless by construction; `--check` measures it anyway.
"""

import argparse
import json
import math
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import texlib as T  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(REPO, 'client', 'public', 'textures', 'floors')
IN = 0.0254  # metres per inch

MATERIALS = {}


def material(id, S, N, places, description, **meta):
    def deco(fn):
        MATERIALS[id] = dict(fn=fn, S=S, N=N, places=places, description=description, **meta)
        return fn
    return deco


# ================================================================================ colours (RESEARCH.md)

# UCLA 4-Color Blend (Pacific Clay), the campus standard for paving and walls (Architectural
# Guidelines 2023 p. 1.01): Imperial Peach 40 %, #190 24 %, Rose Tan 20 %, #590 Light 16 %, #590 Dark
# accents. Swatch colours from the Guidelines' photos; paving in the sun reads ~15 % duller (#A86A55),
# hence the 0.72 linear gain.
UCLA_BLEND = [('#ca6f54', 40), ('#9e7d6f', 24), ('#c6846f', 20), ('#b36b52', 16), ('#8a5644', 3)]
UCLA_GAIN = 0.72
# 1929-era brick (Janss Steps treads, Royce arcade): darker red-brown with flashed units (photos).
HISTORIC = [('#8e5a48', 4), ('#9a6450', 3), ('#7c4a3c', 2), ('#a8705a', 1), ('#5f3a30', 1)]
MED_160 = [('#8a5a4a', 3), ('#7d5143', 1)]      # "Pacific Clay UCLA Blend #160" medallion pieces (colour inferred)
PEACH = [('#ca6f54', 1)]                         # Imperial Peach medallion centre
MIAMI_BUFF = '#b9ab8f'                           # Davis Colors Miami Buff integral-colour concrete, weathered
GREY_CONCRETE = '#a9a59d'                        # uncoloured street sidewalk
FT = 12 * IN


# ================================================================================ unit pavers

def paver_field(N, S, rng, lay, *, joint, bevel, joint_depth, palette, tone_sd, hue_sd,
                joint_rgb, lippage=0.0006, tilt=0.0015, grain_px=3.0, grain_amp=0.06,
                speck=0.0, speck_rgb='#3a2a24', dirt=0.18, rough=(0.82, 0.95),
                surface_m=0.0003, chip=0.0, gain=1.0, palettes=None):
    """Shared look of brick / concrete / stone unit pavers laid in `lay` (texlib.lattice_units or a
    hand-built dict with the same keys).

    joint: joint width (m), centred on each unit's nominal edge; bevel: chamfer width (m);
    palette: [(hex sRGB, weight)], one pick per unit, then tone (log sd) and hue jitter; `palettes`
    (list) gives a palette per unit kind instead; gain scales the linear colour;
    lippage/tilt: per-unit height offset sd (m) and slope sd (m per m); chip: chance per unit of a
    chipped corner. Returns albedo (linear), height (m), roughness, face mask."""
    d = lay['d'] - joint / 2                      # > 0 on the unit's visible face
    key = lay['key']; n = int(key.max()) + 1
    kind_of = np.zeros(n, int); kind_of[key.ravel()] = lay['kind'].ravel()
    ucol = np.zeros((n, 3))
    for k, pal in enumerate(palettes or [palette]):
        sel = (kind_of == k) if palettes else np.ones(n, bool)
        cols = np.stack([T.hexlin(h) for h, _ in pal]); w = np.array([p for _, p in pal], float)
        ucol[sel] = cols[rng.choice(len(pal), int(sel.sum()), p=w / w.sum())]
    tone = np.exp(rng.normal(0, tone_sd, n))
    hue = rng.normal(0, hue_sd, (n, 3)); hue -= hue.mean(1, keepdims=True)
    ucol = ucol * tone[:, None] * np.exp(hue) * gain
    alb = ucol[key].astype(np.float32)
    # face: clay/cement grain + specks, darker towards the worn chamfers (dirt in the edges)
    alb *= (1 + grain_amp * T.fbm(N, grain_px, rng, octaves=3))[..., None]
    if speck > 0:
        sp = T.noise(N, 1.5, rng) > (3.2 - speck)
        alb[sp] = alb[sp] * 0.4 + T.hexlin(speck_rgb) * gain * 0.6
    edge = T.smoothstep(0, bevel * 2.5 + 1e-4, d)
    alb *= (1 - dirt * (1 - edge))[..., None]
    # joint: sand / mortar
    jcol = T.hexlin(joint_rgb) * (1 + 0.18 * T.fbm(N, 2.0, rng, octaves=2))[..., None]
    jm = T.smoothstep(-joint * 0.15, joint * 0.15, d)          # soft edge, avoids 1-px aliasing
    alb = alb * jm[..., None] + jcol * (1 - jm[..., None])
    # height: unit top + lippage + tilt, chamfer, joint fill
    lip = T.per_unit(key, rng, lambda r, k: r.normal(0, lippage, k))
    tx = T.per_unit(key, rng, lambda r, k: r.normal(0, tilt, k))
    ty = T.per_unit(key, rng, lambda r, k: r.normal(0, tilt, k))
    h = lip + tx * lay['lu'] + ty * lay['lv']
    h = h - np.clip(bevel - d, 0, None) * 0.7 * (1 - T.smoothstep(bevel, bevel * 1.6, d))
    h = h + surface_m * T.fbm(N, grain_px * 1.5, rng, octaves=3)
    if chip > 0:
        ch = T.per_unit(key, rng, lambda r, k: r.random(k) < chip)
        corner = np.abs(lay['lu']) + np.abs(lay['lv'])
        cmax = T.per_unit(key, rng, lambda r, k: r.random(k))
        near = ch & (corner > np.percentile(corner, 99.0) * (0.92 + 0.05 * cmax))
        h = np.where(near, h - 0.002, h)
        alb = np.where(near[..., None], alb * 0.8, alb)
    hj = -joint_depth + 0.0008 * T.noise(N, 1.5, rng)
    h = np.where(d > 0, h, np.maximum(hj, h - (bevel + 0.002) * 0.7 - 0.001))
    h = (h * jm + hj * (1 - jm)).astype(np.float32)
    r = np.where(d > 0, rough[0], rough[1]) + 0.04 * T.noise(N, 6, rng)
    r = r * jm + rough[1] * (1 - jm)
    return alb, h, r.astype(np.float32), d > 0


def running_bond(N, S, L, W, offset=None):
    o = L / 2 if offset is None else offset
    return T.lattice_units(N, S, (L, 0), (o, W), [(-L / 2, -W / 2, L / 2, W / 2)])


def herringbone(N, S, W):
    """90-degree herringbone of 2W x W units: a staircase of (horizontal, vertical) pairs stepping
    (W, W); the next staircase is (2W, -2W) away (cell area 2LW = 4W^2)."""
    L = 2 * W
    return T.lattice_units(N, S, (W, W), (2 * W, -2 * W), [(0, 0, L, W), (0, W, W, W + L)])


@material('brick_running', S=6 * FT, N=1024,
          places=['brick-paved plazas and courts (Murphy Sculpture Garden formal plaza, Sproul court)',
                  'header-course bands framing precast pavers'],
          description='UCLA 4-Color Blend Norman brick laid flat (3 1/2 x 11 1/2 in face), running bond, '
                      '1/4 in joints. The campus standard brick (Guidelines p. 1.01).',
          unit_m=[0.089, 0.292], joint_m=0.0064, pattern='running bond (half lap)')
def brick_running(N, S, rng):
    lay = running_bond(N, S, FT, 4 * IN)
    alb, h, r, _ = paver_field(N, S, rng, lay, joint=0.0064, bevel=0.003, joint_depth=0.004,
                               palette=UCLA_BLEND, gain=UCLA_GAIN, tone_sd=0.08, hue_sd=0.03,
                               joint_rgb='#9c968b', speck=0.3, chip=0.06, grain_px=2.0, grain_amp=0.09)
    return dict(albedo=alb, height=h, rough=r)


@material('brick_rowlock', S=3 * FT, N=512,
          places=['12 in brick bands and edging strips laid as geometry (walk borders, Inverted Fountain rim)'],
          description='UCLA Blend Norman brick set on edge (rowlock, 2 3/16 x 11 1/2 in face), stack bond, '
                      'long axis along u: one 12 in band per 1/3 of the tile in u (HSK-02).',
          unit_m=[0.056, 0.292], joint_m=0.0064, pattern='rowlock stack, 3 bands of 12 in')
def brick_rowlock(N, S, rng):
    pitch = S / 15
    lay = T.lattice_units(N, S, (FT, 0), (0, pitch), [(-FT / 2, -pitch / 2, FT / 2, pitch / 2)])
    alb, h, r, _ = paver_field(N, S, rng, lay, joint=0.0064, bevel=0.002, joint_depth=0.004,
                               palette=UCLA_BLEND, gain=UCLA_GAIN, tone_sd=0.08, hue_sd=0.03,
                               joint_rgb='#9c968b', speck=0.3, chip=0.04, grain_px=2.0, grain_amp=0.09,
                               tilt=0.003)
    return dict(albedo=alb, height=h, rough=r)


@material('brick_historic', S=2.032, N=1024,
          places=['Janss Steps treads and risers', 'Powell Library entry steps', '1920s-30s brick walks'],
          description='Older (1929-era) red-brown clay brick with flashed units, 4 x 8 in, running bond, '
                      '3/8 in grey mortar joints.',
          unit_m=[0.092, 0.194], joint_m=0.0095, pattern='running bond (half lap)', stair=True)
def brick_historic(N, S, rng):
    lay = running_bond(N, S, 8 * IN, 4 * IN)
    alb, h, r, _ = paver_field(N, S, rng, lay, joint=0.0095, bevel=0.004, joint_depth=0.004,
                               palette=HISTORIC, gain=0.85, tone_sd=0.12, hue_sd=0.04, joint_rgb='#a39c90',
                               speck=0.25, chip=0.12, lippage=0.0012, tilt=0.003)
    return dict(albedo=alb, height=h, rough=r)


@material('brick_herringbone', S=2.032, N=1024,
          places=['Royce Hall arcade (loggia) floor', 'historic brick courts'],
          description='Older red-brown clay brick 4 x 8 in, 90-degree herringbone, 3/8 in light grey mortar.',
          unit_m=[0.092, 0.194], joint_m=0.0095, pattern='herringbone 90')
def brick_herringbone(N, S, rng):
    lay = herringbone(N, S, 4 * IN)
    alb, h, r, _ = paver_field(N, S, rng, lay, joint=0.0095, bevel=0.004, joint_depth=0.004,
                               palette=HISTORIC, gain=0.85, tone_sd=0.11, hue_sd=0.04, joint_rgb='#a8a195',
                               speck=0.25, chip=0.08)
    return dict(albedo=alb, height=h, rough=r)


@material('paver_maroon', S=2.032, N=1024,
          places=['Bruin Plaza and the Ackerman Union frontage (1984 interlocking pavers)'],
          description='Maroon interlocking concrete pavers 4 x 8 in with chamfered edges, 90-degree herringbone, '
                      'sand-swept joints (1984 Bruin Walk rebuild; pattern inferred).',
          unit_m=[0.098, 0.2], joint_m=0.003, pattern='herringbone 90')
def paver_maroon(N, S, rng):
    lay = herringbone(N, S, 4 * IN)
    pal = [('#8a5a55', 4), ('#7d4f4b', 3), ('#946460', 2), ('#6f4644', 1)]
    alb, h, r, _ = paver_field(N, S, rng, lay, joint=0.003, bevel=0.005, joint_depth=0.005,
                               palette=pal, gain=0.85, tone_sd=0.06, hue_sd=0.02, joint_rgb='#8f877a',
                               grain_px=1.5, grain_amp=0.08, speck=0.5, speck_rgb='#4a3a38', dirt=0.15,
                               rough=(0.86, 0.95), chip=0.03)
    return dict(albedo=alb, height=h, rough=r)


@material('concrete_paver', S=8 * FT, N=1024,
          places=['precast-paver fields framed by brick header bands (e.g. north of Marion Anderson Hall)'],
          description='Precast concrete pavers 12 x 12 in, Miami Buff blend, stack bond, sand joints '
                      '(standard paving type 1; unit size inferred).',
          unit_m=[0.3, 0.3], joint_m=0.003, pattern='stack / grid')
def concrete_paver(N, S, rng):
    lay = T.lattice_units(N, S, (FT, 0), (0, FT), [(-FT / 2, -FT / 2, FT / 2, FT / 2)])
    pal = [('#bdb197', 3), ('#b2a68c', 2), ('#c6bba3', 1.5), ('#a89c84', 1)]
    alb, h, r, _ = paver_field(N, S, rng, lay, joint=0.003, bevel=0.004, joint_depth=0.004,
                               palette=pal, tone_sd=0.04, hue_sd=0.01, joint_rgb='#7d766b',
                               grain_px=2.0, grain_amp=0.07, speck=0.6, speck_rgb='#5c5750', dirt=0.12,
                               rough=(0.86, 0.95), lippage=0.0008, tilt=0.002)
    return dict(albedo=alb, height=h, rough=r)


def ashlar_layout(N, S, cell, rng, sizes):
    """Random-ashlar slabs on a periodic grid of `cell` m: greedy packing of rectangles (in cells)
    that may wrap round the tile, so the layout tiles. Returns a lattice_units-style dict."""
    n = int(round(S / cell))
    lab = -np.ones((n, n), int); rects = []
    for j in range(n):
        for i in range(n):
            if lab[j, i] >= 0:
                continue
            order = rng.permutation(len(sizes))
            for k in list(order) + [None]:
                w, h = sizes[k] if k is not None else (1, 1)
                cells = [((j + b) % n, (i + a) % n) for b in range(h) for a in range(w)]
                if all(lab[c] < 0 for c in cells):
                    for c in cells:
                        lab[c] = len(rects)
                    rects.append((i, j, w, h))
                    break
    px = S / N
    c = (np.arange(N) + 0.5) * px
    Y, X = np.meshgrid(c, c, indexing='ij')
    ci = np.minimum((X / cell).astype(int), n - 1); cj = np.minimum((Y / cell).astype(int), n - 1)
    key = lab[cj, ci]
    R = np.array(rects, float) * cell
    x0, y0, w, h = R[key, 0], R[key, 1], R[key, 2], R[key, 3]
    dx = np.mod(X - x0, S); dy = np.mod(Y - y0, S)
    d = np.minimum(np.minimum(dx, w - dx), np.minimum(dy, h - dy))
    return dict(d=d.astype(np.float32), key=key, kind=np.zeros_like(key, np.int16),
                lu=(dx - w / 2).astype(np.float32), lv=(dy - h / 2).astype(np.float32))


@material('stone_ashlar', S=12 * FT, N=1024,
          places=['Court of Sciences north ("massive paving area")'],
          description='Large rectangular slabs 1-4 ft in random ashlar, mixed grey / buff / mauve, narrow '
                      'joints (material unconfirmed: sandstone or coloured concrete slabs; inferred from the '
                      'Landscape Plan p. 91 photo).',
          unit_m=[0.6, 1.2], joint_m=0.006, pattern='random ashlar on a 1 ft grid')
def stone_ashlar(N, S, rng):
    sizes = [(4, 4), (4, 3), (3, 4), (3, 3), (4, 2), (2, 4), (3, 2), (2, 3), (2, 2), (2, 1), (1, 2)]
    lay = ashlar_layout(N, S, FT, rng, sizes)
    pal = [('#b8aea8', 3), ('#c2b49b', 2), ('#a99c9c', 2), ('#9c9893', 1.5), ('#c9bdb5', 1)]
    alb, h, r, _ = paver_field(N, S, rng, lay, joint=0.006, bevel=0.002, joint_depth=0.004,
                               palette=pal, tone_sd=0.05, hue_sd=0.015, joint_rgb='#857d74',
                               grain_px=2.5, grain_amp=0.06, speck=0.5, speck_rgb='#6e6660', dirt=0.08,
                               rough=(0.8, 0.92), lippage=0.0012, tilt=0.0012, surface_m=0.0004)
    # sandstone-like bedding streaks inside each slab
    alb *= (1 + 0.04 * T.noise(N, 6, rng, aniso=(0.15, 1.0)))[..., None]
    return dict(albedo=alb, height=h, rough=r)


# ================================================================================ poured concrete

def grid_dist(N, S, P, Py=None, off=0.0):
    """Distance (m) to the nearest line of a P x Py grid (lines at off + k P), and the panel key."""
    px = S / N
    c = (np.arange(N) + 0.5) * px
    Y, X = np.meshgrid(c, c, indexing='ij')
    Py = Py or P
    dx = np.abs(((X - off + P / 2) % P) - P / 2); dy = np.abs(((Y - off + Py / 2) % Py) - Py / 2)
    nx, ny = int(round(S / P)), int(round(S / Py))
    key = (np.floor((X - off) / P).astype(int) % nx) * ny + (np.floor((Y - off) / Py).astype(int) % ny)
    return np.minimum(dx, dy).astype(np.float32), key, X, Y


def joint_profile(dist, joint_w, depth, tool_r):
    """Height (m) of a tooled (rounded, radius tool_r) or saw-cut (tool_r ~ 0) joint at distance dist."""
    t = dist - joint_w / 2
    return np.where(t < 0, -depth,
                    -tool_r * (1 - np.sqrt(np.clip(1 - (np.clip(tool_r - t, 0, None) / max(tool_r, 1e-6)) ** 2, 0, 1)))
                    ).astype(np.float32)


def concrete_base(N, S, rng, rgb, *, mottle=0.05, sand=0.05, speck_rgb=('#6b665e', '#d6d2c8'), speck=(0.4, 0.4)):
    alb = np.broadcast_to(T.hexlin(rgb), (N, N, 3)).astype(np.float32).copy()
    alb *= (1 + mottle * T.fbm(N, N / 16, rng, octaves=3))[..., None]
    alb *= (1 + sand * T.noise(N, 1.2, rng))[..., None]
    for col, amt in zip(speck_rgb, speck):
        if amt > 0:
            m = T.noise(N, 1.4, rng) > (3.0 - amt)
            alb[m] = alb[m] * 0.45 + T.hexlin(col) * 0.55
    return alb


def gum_spots(N, S, rng, per_m2, alb, rough, mask=None):
    """Flattened chewing gum: dark grey discs 1-3 cm (busy walks have plenty)."""
    px = S / N
    c = (np.arange(N) + 0.5) * px
    for _ in range(rng.poisson(per_m2 * S * S)):
        x, y = rng.random(2) * S; r = 0.006 + 0.012 * rng.random()
        dx = (c[None, :] - x + S / 2) % S - S / 2; dy = (c[:, None] - y + S / 2) % S - S / 2
        m = dx * dx + dy * dy < r * r
        if mask is not None:
            m &= mask
        alb[m] = alb[m] * 0.35 + T.hexlin('#4a4744') * 0.65 * (0.8 + 0.4 * rng.random())
        rough[m] = 0.6


def broom_concrete(N, S, rng, rgb, dist, key, *, joint_w=0.006, depth=0.008, tool_r=0.006, margin=(0.03, 0.045),
                   panel_sd=0.035, gum=1.0, broom_amp=0.00035):
    """Broom-finished concrete with tooled joints at distance `dist` and smooth trowelled margins.
    Broom streaks run along u (x)."""
    prof = joint_profile(dist, joint_w, depth, tool_r)
    alb = concrete_base(N, S, rng, rgb)
    n = int(key.max()) + 1
    alb *= np.exp(rng.normal(0, panel_sd, n))[key][..., None]
    mg = T.smoothstep(margin[0], margin[1], dist)
    broom = T.noise(N, 1.6, rng, aniso=(0.06, 1.0))
    h = prof + broom_amp * broom * mg + 0.0002 * T.fbm(N, 6, rng, octaves=3)
    alb *= (1 + 0.045 * broom * mg)[..., None]
    alb *= (1 + 0.04 * (1 - mg))[..., None]                     # trowelled margins a touch lighter
    rough = (0.9 - 0.12 * (1 - mg) + 0.03 * T.noise(N, 8, rng)).astype(np.float32)
    jm = T.smoothstep(joint_w * 0.3, joint_w, dist)
    alb *= (0.55 + 0.45 * jm)[..., None]
    if gum:
        gum_spots(N, S, rng, gum, alb, rough)
    return alb, h.astype(np.float32), rough


@material('concrete_walk', S=10 * FT, N=1024,
          places=['campus walks without bands (default for paved paths on campus)', 'ramps (flat parts)',
                  'Hill walks'],
          description='Miami Buff integral-colour concrete (the campus standard), broom finish across the walk, '
                      'tooled joints on a 5 ft grid with smooth trowelled margins; tile = 2 x 2 panels. '
                      'Broom streaks run along u: lay v along the walk.',
          joint_grid_m=1.524, joint_m=0.006, pattern='scored 5 x 5 ft')
def concrete_walk(N, S, rng):
    dist, key, _, _ = grid_dist(N, S, 5 * FT)
    alb, h, r = broom_concrete(N, S, rng, MIAMI_BUFF, dist, key)
    return dict(albedo=alb, height=h, rough=r)


@material('concrete_sidewalk', S=10 * FT, N=1024,
          places=['street sidewalks along Le Conte, Gayley, Hilgard, Sunset and the campus drives'],
          description='Uncoloured grey concrete sidewalk, broom finish, tooled joints on a 5 ft grid; tile = 2 x 2 '
                      'panels. Lay v along the street.',
          joint_grid_m=1.524, joint_m=0.006, pattern='scored 5 x 5 ft')
def concrete_sidewalk(N, S, rng):
    dist, key, _, _ = grid_dist(N, S, 5 * FT)
    alb, h, r = broom_concrete(N, S, rng, GREY_CONCRETE, dist, key, panel_sd=0.04, gum=0.8)
    return dict(albedo=alb, height=h, rough=r)


@material('concrete_plaza', S=12 * FT, N=1024,
          places=['Bruin Walk west segment (43 ft wide plain concrete)', 'large plain concrete plazas'],
          description='Plain light concrete, light broom, saw-cut joints on a 6 ft grid; tile = 2 x 2 panels.',
          joint_grid_m=1.8288, joint_m=0.004, pattern='saw-cut 6 x 6 ft')
def concrete_plaza(N, S, rng):
    dist, key, _, _ = grid_dist(N, S, 6 * FT)
    alb, h, r = broom_concrete(N, S, rng, '#b3ada2', dist, key, joint_w=0.004, depth=0.012, tool_r=0.0015,
                               margin=(0.0, 0.001), panel_sd=0.04, gum=0.6, broom_amp=0.00025)
    return dict(albedo=alb, height=h, rough=r)


def banded(N, S, rng, field, split):
    """The UCLA standard walk (HSK-02 / HSK-11): Miami Buff broom concrete fields framed by 12 in bands
    of UCLA Blend Norman brick on edge, laid across the band, with a 12 x 12 in medallion at each band
    crossing (four mitred #160 pieces round an Imperial Peach centre), 1/2 in sealant between brick and
    concrete, and tooled score lines splitting each field into `split` x `split` equal parts.

    One band module per tile: the bands run along the tile edges (half a band each side)."""
    BW = FT                                       # band width, to joint centres
    P = field + BW
    assert abs(P - S) < 1e-9
    px = S / N
    c = (np.arange(N) + 0.5) * px
    Y, X = np.meshgrid(c, c, indexing='ij')
    xm = ((X + P / 2) % P) - P / 2; ym = ((Y + P / 2) % P) - P / 2          # band centrelines at 0
    ax, ay = np.abs(xm), np.abs(ym)
    nb = int(round(field / (2.4375 * IN))); pitch = field / nb            # 2 3/16 in brick + 1/4 in joint
    d = np.full(X.shape, -1.0); key = np.zeros(X.shape, int); kind = np.zeros(X.shape, np.int16)
    lu = np.zeros(X.shape); lv = np.zeros(X.shape)
    # bands: along y at x = 0 (vertical) and along x at y = 0 (horizontal)
    for o, (a, s, aa) in enumerate(((xm, Y, ax), (ym, X, ay))):
        t = np.mod(s - BW / 2, P)                                   # along the band from the medallion edge
        k = np.floor(t / pitch).astype(int)
        loc = t - (k + 0.5) * pitch
        inb = (aa < BW / 2) & (t < field)
        dd = np.minimum(BW / 2 - aa, pitch / 2 - np.abs(loc))
        d = np.where(inb, dd, d); key = np.where(inb, 1 + o * nb + k, key)
        lu = np.where(inb, a, lu); lv = np.where(inb, loc, lv)
    med = (ax < BW / 2) & (ay < BW / 2)
    m = np.maximum(ax, ay); cs = 2 * IN                              # centre square half-size
    piece = np.where(ax >= ay, np.where(xm >= 0, 0, 1), np.where(ym >= 0, 2, 3))
    dm = np.where(m < cs, cs - m, np.minimum(np.minimum(BW / 2 - m, m - cs), np.abs(ax - ay) / math.sqrt(2)))
    d = np.where(med, dm, d)
    key = np.where(med, np.where(m < cs, 1 + 2 * nb, 2 + 2 * nb + piece), key)
    kind = np.where(med, np.where(m < cs, 2, 1), 0).astype(np.int16)
    lu = np.where(med, xm, lu); lv = np.where(med, ym, lv)
    brick = d > -0.5
    lay = dict(d=np.where(brick, d, -0.05).astype(np.float32), key=key, kind=kind,
               lu=lu.astype(np.float32), lv=lv.astype(np.float32))
    ba, bh, br, _ = paver_field(N, S, rng, lay, joint=0.0064, bevel=0.002, joint_depth=0.004,
                                palettes=[UCLA_BLEND, MED_160, PEACH], palette=None, gain=UCLA_GAIN,
                                tone_sd=0.08, hue_sd=0.03, joint_rgb='#9c968b', speck=0.3, chip=0.04,
                                grain_px=2.0, grain_amp=0.09, tilt=0.002)
    # concrete fields: score lines at the field's 1/split points, sealant joint at the brick edge
    fx = np.mod(X - BW / 2, P); fy = np.mod(Y - BW / 2, P)          # 0..field inside the field
    q = field / split
    sx = np.abs(((fx + q / 2) % q) - q / 2); sy = np.abs(((fy + q / 2) % q) - q / 2)
    edge = np.minimum(ax, ay) - BW / 2                              # distance from the band edge (m)
    sx_in = np.where((fx > 0.05) & (fx < field - 0.05), sx, np.inf)
    sy_in = np.where((fy > 0.05) & (fy < field - 0.05), sy, np.inf)
    dist = np.minimum(np.minimum(sx_in, sy_in), np.clip(edge, 0, None) + 0.0)
    pk = (np.floor(fx / q).astype(int) % split) * split + (np.floor(fy / q).astype(int) % split)
    ca, ch, cr = broom_concrete(N, S, rng, MIAMI_BUFF, dist.astype(np.float32), pk, margin=(0.03, 0.045), gum=0.8)
    # 1/2 in sealant strip on the concrete side of each band edge
    seal = (edge > 0) & (edge < 0.0127)
    ca[seal] = T.hexlin('#57534d') * (1 + 0.1 * rng.standard_normal((int(seal.sum()), 1)))
    ch = np.where(seal, -0.004, ch); cr = np.where(seal, 0.7, cr)
    inband = (np.minimum(ax, ay) < BW / 2)
    alb = np.where(inband[..., None], ba, ca); h = np.where(inband, bh, ch); r = np.where(inband, br, cr)
    return alb.astype(np.float32), h.astype(np.float32), r.astype(np.float32)


@material('concrete_banded', S=100 * IN, N=1536,
          places=['the UCLA standard walk: Royce / Powell walks (HSK-11 "North of Royce")', 'Janss Steps landings',
                  'Wilson Plaza axis walk', 'Bruin Walk Pauley segment', 'Covel / Hill walks with bands'],
          description='UCLA standard walk: Miami Buff broom concrete in 7 ft 4 in fields split in equal halves by '
                      'score lines, framed by 12 in bands of UCLA Blend Norman brick on edge, 12 x 12 in mitred '
                      'medallions at band crossings (HSK-02, HSK-11). Tile = one 8 ft 4 in band module; the bands '
                      'run along the tile edges.',
          joint_grid_m=2.54, joint_m=0.0064, pattern='12 in rowlock bands, 8 ft 4 in grid, small medallions')
def concrete_banded(N, S, rng):
    a, h, r = banded(N, S, rng, field=88 * IN, split=2)
    return dict(albedo=a, height=h, rough=r)


@material('concrete_banded_small', S=76 * IN, N=1024,
          places=['narrower banded walks: 5 ft 4 in fields (HSK-11)', 'Hill walks with bands'],
          description='As concrete_banded with 5 ft 4 in fields (split in halves of 2 ft 8 in): tile = one '
                      '6 ft 4 in band module.',
          joint_grid_m=1.9304, joint_m=0.0064, pattern='12 in rowlock bands, 6 ft 4 in grid, small medallions')
def concrete_banded_small(N, S, rng):
    a, h, r = banded(N, S, rng, field=64 * IN, split=2)
    return dict(albedo=a, height=h, rough=r)


@material('exposed_aggregate', S=5 * FT, N=1024,
          places=['Murphy Sculpture Garden curving paths (textured concrete, inferred)', '1960s-70s walks'],
          description='Exposed-aggregate concrete: rounded river pebbles 5-13 mm in a grey-buff matrix, tooled '
                      'joint at the tile edge (one 5 ft panel per tile).',
          joint_grid_m=1.524, joint_m=0.008, pattern='scored 5 x 5 ft')
def exposed_aggregate(N, S, rng):
    dist, _, _, _ = grid_dist(N, S, S)
    prof = joint_profile(dist, 0.008, 0.008, 0.008)
    H, ID, R = T.stones(N, S, rng, density=5200, rmin=0.0025, rmax=0.0065, aspect=1.4)
    pal = np.stack([T.hexlin(c) for c in ('#9a8f80', '#b8ae9c', '#7c7368', '#a78f78', '#cfc6b6', '#5f5a55')])
    w = np.array([3, 3, 2, 1.5, 1, 0.8]); w /= w.sum()
    scol = pal[rng.choice(len(pal), len(R), p=w)] * np.exp(rng.normal(0, 0.12, len(R)))[:, None]
    matrix = concrete_base(N, S, rng, '#958f84', mottle=0.04, sand=0.1, speck=(0.0, 0.0))
    st = ID >= 0
    top = np.clip(H / 0.004, 0, 1)
    alb = matrix.copy()
    alb[st] = scol[ID[st]] * (0.85 + 0.25 * top[st])[:, None]
    alb *= (1 + 0.05 * T.noise(N, 1.2, rng))[..., None]
    mg = T.smoothstep(0.035, 0.05, dist)
    hs = np.where(st, np.clip(H, 0, None) * 0.7 + 0.0005, 0.0)
    h = prof + hs * mg
    alb = alb * mg[..., None] + matrix * 1.08 * (1 - mg[..., None])
    rough = np.where(st, 0.62, 0.92) * mg + 0.86 * (1 - mg)
    jm = T.smoothstep(0.003, 0.008, dist)
    alb *= (0.55 + 0.45 * jm)[..., None]
    return dict(albedo=alb, height=h.astype(np.float32), rough=rough.astype(np.float32))


# ================================================================================ loose / bituminous

@material('decomposed_granite', S=2.0, N=1024,
          places=['stabilised DG garden paths (campus standard LSK-11)', 'tree wells'],
          description='Polymer-stabilised decomposed granite: compacted tan fines with 2-7 mm granite grit.',
          pattern='random')
def decomposed_granite(N, S, rng):
    alb = np.broadcast_to(T.hexlin('#b49c7b'), (N, N, 3)).astype(np.float32).copy()
    alb *= (1 + 0.07 * T.fbm(N, N / 8, rng, octaves=4))[..., None]
    alb *= (1 + 0.12 * T.noise(N, 1.0, rng))[..., None]
    H, ID, R = T.stones(N, S, rng, density=2600, rmin=0.0012, rmax=0.0035, aspect=1.5)
    pal = np.stack([T.hexlin(c) for c in ('#c7b496', '#d9ccb4', '#8c7a63', '#a8876a', '#4e4640', '#e6ddcc')])
    w = np.array([3, 2, 2, 1.5, 0.6, 0.8]); w /= w.sum()
    scol = pal[rng.choice(len(pal), len(R), p=w)]
    st = ID >= 0
    alb[st] = scol[ID[st]] * (0.85 + 0.3 * np.clip(H[st] / 0.002, 0, 1))[:, None]
    h = 0.0012 * T.fbm(N, 40, rng, octaves=4) + np.where(st, np.clip(H, 0, None) * 0.5, 0) \
        + 0.0003 * T.noise(N, 1.0, rng)
    rough = np.full((N, N), 0.96, np.float32)
    return dict(albedo=alb, height=h.astype(np.float32), rough=rough)


def asphalt(N, S, rng, binder, stones_pal, ox, rough_b):
    H, ID, R = T.stones(N, S, rng, density=9000, rmin=0.0015, rmax=0.0055, aspect=1.5)
    alb = np.broadcast_to(T.hexlin(binder), (N, N, 3)).astype(np.float32).copy()
    alb *= (1 + 0.05 * T.fbm(N, N / 12, rng, octaves=4))[..., None]
    alb *= (1 + 0.12 * T.noise(N, 1.0, rng))[..., None]
    pal = np.stack([T.hexlin(c) for c, _ in stones_pal]); w = np.array([p for _, p in stones_pal], float); w /= w.sum()
    scol = pal[rng.choice(len(pal), len(R), p=w)] * np.exp(rng.normal(0, 0.15, len(R)))[:, None]
    st = ID >= 0
    # binder still coats the lower parts of each stone; the worn tops show the stone colour
    expo = np.clip(H / 0.0025, 0, 1) ** 0.7 * ox
    a2 = alb.copy()
    a2[st] = alb[st] * (1 - expo[st, None]) + scol[ID[st]] * expo[st, None]
    h = np.where(st, np.clip(H, 0, None) * 0.55, 0.0) - 0.0006 + 0.0004 * T.fbm(N, 30, rng, octaves=3)
    rough = np.where(st, rough_b - 0.12 * expo, rough_b).astype(np.float32)
    return a2, h.astype(np.float32), rough


@material('asphalt_road', S=2.0, N=1024,
          places=['campus roads (Charles E Young Dr, Westwood Plaza, Strathmore, De Neve Dr)', 'service roads'],
          description='Aged dense-graded asphalt: grey oxidised binder, 3-11 mm aggregate showing at the surface.',
          pattern='random')
def asphalt_road(N, S, rng):
    alb, h, r = asphalt(N, S, rng, '#545350', [('#8f8a83', 3), ('#6f6a64', 2), ('#a59d92', 1), ('#5a5450', 1)],
                        ox=0.55, rough_b=0.92)
    return dict(albedo=alb, height=h, rough=r)


@material('asphalt_parking', S=2.0, N=1024,
          places=['surface parking lots', 'service yards and unidentified dark paving'],
          description='Older, raveled asphalt: light oxidised binder, more exposed aggregate, scattered oil drips.',
          pattern='random')
def asphalt_parking(N, S, rng):
    alb, h, r = asphalt(N, S, rng, '#5f5d59', [('#9a948b', 3), ('#7a746c', 2), ('#b0a89c', 1), ('#615a55', 1)],
                        ox=0.8, rough_b=0.94)
    oil = T.smoothstep(1.9, 2.6, T.fbm(N, 22, rng, octaves=3))
    alb *= (1 - 0.35 * oil)[..., None]
    r = r - 0.15 * oil
    return dict(albedo=alb, height=h, rough=r.astype(np.float32))


# ================================================================================ stairs and walls

@material('stair_tread_concrete', S=1.0, N=512,
          places=['concrete stair treads and landings (Hill stairs, Bruin Walk steps)'],
          description='Miami Buff concrete tread: fine broom along u (lay u along the step), no joints.',
          pattern='random', stair=True)
def stair_tread_concrete(N, S, rng):
    alb = concrete_base(N, S, rng, MIAMI_BUFF)
    broom = T.noise(N, 1.4, rng, aniso=(0.08, 1.0))
    alb *= (1 + 0.05 * broom)[..., None]
    h = 0.0003 * broom + 0.0002 * T.fbm(N, 6, rng, octaves=3)
    rough = (0.88 + 0.03 * T.noise(N, 6, rng)).astype(np.float32)
    return dict(albedo=alb, height=h.astype(np.float32), rough=rough)


@material('stair_nosing_concrete', S=0.5, N=256,
          places=['nosing strip of concrete treads (first ~3 in of the tread)'],
          description='Dark grey abrasive nosing strip with grooves along u (contrasting strip; lay u along the '
                      'step edge).',
          pattern='parallel grooves', stair=True)
def stair_nosing_concrete(N, S, rng):
    px = S / N
    y = (np.arange(N) + 0.5) * px
    groove = 0.5 + 0.5 * np.cos(2 * math.pi * y / (S / 40))          # 12.5 mm pitch
    h = (-0.0012 * T.smoothstep(0.6, 0.95, groove))[:, None] * np.ones((1, N))
    alb = np.broadcast_to(T.hexlin('#55524e'), (N, N, 3)).astype(np.float32).copy()
    alb *= (1 + 0.15 * T.noise(N, 1.0, rng))[..., None]
    grit = T.noise(N, 1.0, rng) > 1.9
    alb[grit] = T.hexlin('#9b958c')
    alb *= (1 - 0.25 * T.smoothstep(0.6, 0.95, groove))[:, None, None]
    h = h + 0.0002 * T.noise(N, 1.0, rng)
    rough = np.full((N, N), 0.95, np.float32)
    return dict(albedo=alb, height=h.astype(np.float32), rough=rough)


@material('stair_riser_concrete', S=1.0, N=512,
          places=['concrete stair risers', 'curb faces'],
          description='Smooth form-finished buff concrete with scattered bug holes (air voids).',
          pattern='random', stair=True)
def stair_riser_concrete(N, S, rng):
    alb = concrete_base(N, S, rng, '#b2a58b', mottle=0.07, sand=0.03, speck=(0.2, 0.0))
    h = 0.0001 * T.fbm(N, 10, rng, octaves=3)
    rough = (0.72 + 0.05 * T.fbm(N, 20, rng, octaves=3)).astype(np.float32)
    H, ID, R = T.stones(N, S, rng, density=120, rmin=0.0008, rmax=0.003, aspect=1.2)
    hole = ID >= 0
    h = np.where(hole, h - np.clip(H, 0, None), h)
    alb[hole] *= 0.55
    rough[hole] = 0.95
    return dict(albedo=alb, height=h.astype(np.float32), rough=rough)


@material('cast_stone', S=1.0, N=512,
          places=['Janss Steps cheek walls and pedestals', 'wall caps, benches, thresholds (Royce arcade steps)'],
          description='Buff cast stone / precast: fine sand-blasted face with small pinholes and soft weathering.',
          pattern='random', stair=True, wall=True)
def cast_stone(N, S, rng):
    alb = concrete_base(N, S, rng, '#c4b694', mottle=0.06, sand=0.06, speck_rgb=('#8a7f6a', '#e2d8c2'),
                        speck=(0.5, 0.6))
    h = 0.00025 * T.noise(N, 1.2, rng) + 0.0002 * T.fbm(N, 14, rng, octaves=3)
    H, ID, R = T.stones(N, S, rng, density=300, rmin=0.0005, rmax=0.0015, aspect=1.1)
    hole = ID >= 0
    h = np.where(hole, h - np.clip(H, 0, None), h); alb[hole] *= 0.7
    streak = T.noise(N, 4, rng, aniso=(1.0, 0.05))
    alb *= (1 - 0.06 * np.clip(streak, 0, None))[..., None]
    rough = (0.86 + 0.03 * T.noise(N, 8, rng)).astype(np.float32)
    return dict(albedo=alb, height=h.astype(np.float32), rough=rough)


@material('wall_concrete', S=8 * FT, N=1024,
          places=['concrete and plastered stair cheek walls, retaining and seat walls (Bruin Walk west, Covel)'],
          description='Smooth plywood-form concrete in a buff-grey: form joints on a 4 x 2 ft grid, tie holes '
                      '2 ft apart, light run-off streaks (image down = down the wall).',
          pattern='form panels 4 x 2 ft', wall=True)
def wall_concrete(N, S, rng):
    px = S / N
    c = (np.arange(N) + 0.5) * px
    Y, X = np.meshgrid(c, c, indexing='ij')
    Pw, Ph = 4 * FT, 2 * FT
    dx = np.abs(((X + Pw / 2) % Pw) - Pw / 2); dy = np.abs(((Y + Ph / 2) % Ph) - Ph / 2)
    seam = np.minimum(dx, dy)
    alb = concrete_base(N, S, rng, '#aea590', mottle=0.06, sand=0.03, speck=(0.2, 0.0))
    panel = (np.floor(X / Pw).astype(int) % 2) * 4 + (np.floor(Y / Ph).astype(int) % 4)
    alb *= np.exp(rng.normal(0, 0.03, 8))[panel][..., None]
    h = 0.0001 * T.fbm(N, 12, rng, octaves=3) + 0.0006 * T.smoothstep(0.003, 0.0, seam)
    alb *= (1 - 0.15 * T.smoothstep(0.003, 0.0, seam))[..., None]
    tx = np.mod(X - FT, 2 * FT); tx = np.minimum(tx, 2 * FT - tx)
    ty = np.mod(Y - FT, 2 * FT); ty = np.minimum(ty, 2 * FT - ty)
    tie = np.hypot(tx, ty) < 0.011
    h = np.where(tie, h - 0.006, h)
    alb[tie] *= 0.5
    streak = T.noise(N, 3, rng, aniso=(1.0, 0.03))
    alb *= (1 - 0.05 * np.clip(streak, 0, None))[..., None]
    rough = (0.8 + 0.05 * T.fbm(N, 20, rng)).astype(np.float32)
    return dict(albedo=alb, height=h.astype(np.float32), rough=rough)


@material('wall_brick', S=6 * FT, N=1024,
          places=['brick cheek, planter and seat walls (Powell entry, Sproul Landing, Engineering V/VI)'],
          description='UCLA Blend Norman face brick (2 2/3 x 12 in modular) in running bond with a 4 in offset, '
                      'slightly concave tooled joints (Guidelines p. 1.01). Image up = up the wall.',
          unit_m=[0.057, 0.292], joint_m=0.0095, pattern='running bond, 1/3 offset', wall=True)
def wall_brick(N, S, rng):
    C = 8 * IN / 3
    lay = running_bond(N, S, FT, C, offset=4 * IN)
    alb, h, r, _ = paver_field(N, S, rng, lay, joint=0.0095, bevel=0.002, joint_depth=0.004,
                               palette=UCLA_BLEND, gain=UCLA_GAIN, tone_sd=0.08, hue_sd=0.04, joint_rgb='#b3ab9d',
                               speck=0.3, dirt=0.1, lippage=0.0012, tilt=0.002, chip=0.05, grain_px=2.0,
                               grain_amp=0.1)
    return dict(albedo=alb, height=h, rough=r)


# ================================================================================ output

def mean_albedo(alb):
    return [round(float(v), 4) for v in alb.reshape(-1, 3).mean(0)]


def save(id, maps, S, N):
    os.makedirs(OUT, exist_ok=True)
    alb = np.clip(maps['albedo'], 0, 1)
    a8 = (T.lin_to_srgb(alb) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(a8).save(os.path.join(OUT, f'{id}_albedo.webp'), quality=88, method=6)
    n = T.normal_map(maps['height'], S)
    n8 = ((n * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8)
    # lossy q90: ~4-5 deg mean error (webp's 4:2:0 chroma halves X/Y resolution), a quarter of lossless
    Image.fromarray(n8).save(os.path.join(OUT, f'{id}_normal.webp'), quality=90, method=6)
    r8 = (np.clip(maps['rough'], 0, 1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(r8).convert('RGB').save(os.path.join(OUT, f'{id}_rough.webp'), quality=85, method=6)
    ao = maps.get('ao')
    if ao is None:
        ao = T.ao_map(maps['height'], S)
    Image.fromarray((ao * 255 + 0.5).astype(np.uint8)).convert('RGB').save(
        os.path.join(OUT, f'{id}_ao.webp'), quality=85, method=6)
    seam = max(T.seam_score(alb), T.seam_score(n), T.seam_score(maps['rough']))
    return dict(meanAlbedoLinear=mean_albedo(alb), seam=round(seam, 3),
                meanAlbedoSRGB='#%02x%02x%02x' % tuple(int(v) for v in a8.reshape(-1, 3).mean(0)),
                roughness=round(float(maps['rough'].mean()), 3),
                ao=round(float(ao.mean()), 3))


def build(ids):
    man_path = os.path.join(OUT, 'manifest.json')
    man = json.load(open(man_path)) if os.path.exists(man_path) else {}
    mats = man.get('materials', {})
    for k, id in enumerate(ids):
        m = MATERIALS[id]
        rng = np.random.default_rng(sum(map(ord, id)) * 7919)
        maps = m['fn'](m['N'], m['S'], rng)
        info = save(id, maps, m['S'], m['N'])
        entry = dict(tile=m['S'], px=m['N'], pxPerM=round(m['N'] / m['S'], 1),
                     maps={k2: f'{id}_{k2}.webp' for k2 in ('albedo', 'normal', 'rough', 'ao')},
                     **info, description=m['description'], places=m['places'])
        for k2 in ('pattern', 'unit_m', 'joint_m', 'joint_grid_m', 'stair', 'wall'):
            if k2 in m:
                entry[{'unit_m': 'unitSize', 'joint_m': 'joint', 'joint_grid_m': 'jointGrid'}.get(k2, k2)] = m[k2]
        mats[id] = entry
        print(f'{id:24s} {m["S"]:.3f} m @ {m["N"]}  albedo {info["meanAlbedoLinear"]} {info["meanAlbedoSRGB"]}'
              f'  rough {info["roughness"]}  seam {info["seam"]}{"  <-- SEAM" if info["seam"] > 1.3 else ""}')
    man = dict(
        version=1,
        generator='tools/floors/textures.py',
        conventions=dict(
            tile='`tile` metres = one texture repeat, square; uv = world metres / tile (rotate per region, see '
                 'ucla.floors.json `angle`)',
            albedo='sRGB webp, true colour; meanAlbedoLinear is the tile mean in linear RGB. To match the aerial, '
                   'tint: albedo * (aerialLinear / meanAlbedoLinear) (keeps the pattern, takes the colour).',
            normal='tangent space, OpenGL / three.js convention (+X = +u, +Y = +v), lossless webp, linear data',
            rough='roughness in all channels (three.js reads G), linear data',
            ao='cavity AO from the height field (three.js aoMap reads R), linear data',
        ),
        materials={k: mats[k] for k in MATERIALS if k in mats},
    )
    json.dump(man, open(man_path, 'w'), indent=1)


def check():
    """Seam scores recorded at build time on the raw arrays (1.0 = the wrap edge differs no more than the
    sharpest interior line, e.g. a joint; > 1.3 = a seam). The decoded webp files are not a fair test:
    lossy chroma subsampling blurs interior joints more than ones on the image edge."""
    man = json.load(open(os.path.join(OUT, 'manifest.json')))['materials']
    bad = {k: m['seam'] for k, m in man.items() if m.get('seam', 9) > 1.3}
    for k, m in man.items():
        print('%-24s seam %.3f' % (k, m.get('seam', float('nan'))))
    print('seams:', bad or 'none')
    return not bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('ids', nargs='*')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    if a.check:
        sys.exit(0 if check() else 1)
    ids = a.ids or list(MATERIALS)
    for i in ids:
        if i not in MATERIALS:
            sys.exit(f'unknown material {i}; have {", ".join(MATERIALS)}')
    build(ids)


if __name__ == '__main__':
    main()
