"""Powell Library and its forecourt, built procedurally in Blender for UCLA Campus World.

Run it inside Blender, either through BlenderMCP (execute_code, with OUT_GLB / TEX_DIR set in
the namespace first) or headless:

    blender -b -P tools/blender/powell.py -- --out client/public/models/powell.glb

Coordinates: Blender X = game x (east), Blender Y = -game z (north), Z = up, metres. The glTF
exporter's +Y-up conversion maps that straight back onto the game's x/y/z, so the GLB is placed
at the world origin with no transform.

Massing follows the OSM footprint of way/422876626. Heights and facade details were measured
from Google Street View panoramas of the north facade (2011), the north-west corner (2011)
and the Royce Quad promenade (2011):
  * banded cream-stone / red-brick base, stone string courses, a small-arch arcade band,
    tall round-arched upper windows with alternating brick/stone voussoirs, star medallions,
    an arched corbel table under a stone cornice, low-pitched Mission-tile gable roofs
  * the central entrance pavilion: steep gable with rose window, triple arched window
    between stone colonnettes, terracotta ornament band, projecting portal with pediment,
    flanked by two banded towers topped by open belvederes and conical stone spires
  * the two-stage octagonal rotunda tower with a tiled pyramid roof (top at 38.8 m)
  * gabled east/west ends with triple windows and oculi, rear wings, the lower stack block
  * forecourt: brick stair with cheek walls and handrails, hedges along the facade,
    brick-banded concrete paving on the forecourt and the promenade to Royce Hall, lamps
"""

import math
import os
import sys
import time

import bpy
import bmesh
import numpy as np
from mathutils import Vector, geometry

T_START = time.time()


def _cli_arg(flag):
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return argv[argv.index(flag) + 1] if flag in argv else None


OUT_GLB = globals().get('OUT_GLB') or _cli_arg('--out')
TEX_DIR = globals().get('TEX_DIR') or _cli_arg('--tex') or os.path.join(bpy.app.tempdir or '/tmp', 'powell_tex')
os.makedirs(TEX_DIR, exist_ok=True)

# ----------------------------------------------------------------------------------------------
# scene reset: remove our data blocks only, so add-ons such as BlenderMCP keep running
# ----------------------------------------------------------------------------------------------
for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
    for item in list(coll):
        coll.remove(item)
for img in list(bpy.data.images):
    if img.type == 'IMAGE':
        bpy.data.images.remove(img)

# ----------------------------------------------------------------------------------------------
# procedural textures (numpy, tileable). Arrays are (rows, cols, 3) with row 0 at the bottom.
# ----------------------------------------------------------------------------------------------


def uv_grid(w, h, wm, hm):
    u = (np.arange(w) + 0.5) * wm / w
    v = (np.arange(h) + 0.5) * hm / h
    return np.meshgrid(u, v)


def vnoise(w, h, cw, ch, octaves=4, seed=0):
    """Tileable value noise in [0,1]."""
    r = np.random.default_rng(seed)
    out = np.zeros((h, w))
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        gx, gy = cw * 2 ** o, ch * 2 ** o
        g = r.random((gy, gx))
        xs = np.arange(w) * gx / w
        ys = np.arange(h) * gy / h
        x0 = np.floor(xs).astype(int); y0 = np.floor(ys).astype(int)
        fx = xs - x0; fy = ys - y0
        fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
        x1 = (x0 + 1) % gx; y1 = (y0 + 1) % gy
        a = g[y0][:, x0]; b = g[y0][:, x1]; c = g[y1][:, x0]; d = g[y1][:, x1]
        fx = fx[None, :]; fy = fy[:, None]
        out += amp * ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy)
        tot += amp
        amp *= 0.5
    return out / tot


BRICK_TONES = np.array([(0.64, 0.33, 0.23), (0.58, 0.28, 0.19), (0.70, 0.38, 0.26), (0.53, 0.26, 0.18),
                        (0.62, 0.35, 0.26), (0.67, 0.31, 0.21)])
MORTAR = np.array((0.71, 0.67, 0.61))
STONE = np.array((0.80, 0.72, 0.585))


def brick_field(U, V, course, blen, nbx, mortar=0.010, seed=1, dark=0.07, tones=BRICK_TONES):
    """Running-bond bricks. Returns colour, height (1 brick face, 0 mortar)."""
    r = np.random.default_rng(seed)
    c = np.floor(V / course).astype(int)
    uu = U + (c % 2) * blen * 0.5
    b = np.floor(uu / blen).astype(int)
    fv = V / course - c
    fu = uu / blen - b
    d = np.minimum(np.minimum(fv, 1 - fv) * course, np.minimum(fu, 1 - fu) * blen)
    t = np.clip((d - mortar * 0.5) / 0.007, 0, 1)
    height = t * t * (3 - 2 * t)  # rounded arris instead of a hard step
    ncourse = int(np.abs(c).max()) + 1
    nb = ncourse * nbx
    pick = r.integers(0, len(tones), nb)
    table = tones[pick] * (0.93 + 0.14 * r.random((nb, 1)))
    darks = r.random(nb) < dark
    table[darks] = np.array((0.42, 0.22, 0.17)) * (0.9 + 0.2 * r.random((darks.sum(), 1)))
    key = (c * nbx + (b % nbx)) % nb
    col = table[key]
    return col, height


def stone_field(U, V, course, blen, nbx, joint=0.006, seed=2, base=STONE, var=0.04):
    r = np.random.default_rng(seed)
    c = np.floor(V / course).astype(int)
    uu = U + (c % 2) * blen * 0.5
    b = np.floor(uu / blen).astype(int)
    fv = V / course - c
    fu = uu / blen - b
    d = np.minimum(np.minimum(fv, 1 - fv) * course, np.minimum(fu, 1 - fu) * blen)
    height = np.clip((d - joint * 0.5) / 0.003, 0, 1)
    nb = (int(np.abs(c).max()) + 1) * nbx
    tone = 1 - var + 2 * var * r.random(nb)
    key = (c * nbx + (b % nbx)) % nb
    col = base[None, None, :] * tone[key][..., None]
    return col, height


def finish_color(col, height, w, h, seed, mortar=MORTAR, grain=0.07):
    n1 = vnoise(w, h, 64, 64 * h // w or 1, 3, seed)
    n2 = vnoise(w, h, 8, max(1, 8 * h // w), 3, seed + 7)
    shade = (1 - grain) + 2 * grain * n1
    shade *= 0.94 + 0.12 * n2
    out = col * shade[..., None]
    m = height[..., None]
    # cavity: recessed mortar and the brick arrises next to it stay darker even in flat light
    cav = (0.78 + 0.22 * np.clip(height * 1.6, 0, 1))[..., None]
    mort = mortar[None, None, :] * (0.80 + 0.12 * n1[..., None])
    return (out * m + mort * (1 - m)) * cav


def relief(height, w, h, seed, pit=0.12):
    """Height field for the normal map: recessed joints plus a pitted, uneven brick face."""
    n = vnoise(w, h, 128, max(1, 128 * h // w), 2, seed + 3)
    return height * (1 - pit + pit * n)


def normal_from_height(hgt, strength):
    dx = np.roll(hgt, -1, axis=1) - np.roll(hgt, 1, axis=1)
    dy = np.roll(hgt, -1, axis=0) - np.roll(hgt, 1, axis=0)
    n = np.dstack((-dx * strength, -dy * strength, np.ones_like(hgt)))
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return n * 0.5 + 0.5


def make_image(name, arr, noncolor=False):
    h, w, _ = arr.shape
    img = bpy.data.images.new(name, w, h, alpha=False)
    if noncolor:
        img.colorspace_settings.name = 'Non-Color'
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = np.clip(arr, 0, 1)
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = os.path.join(TEX_DIR, name + '.png')
    img.file_format = 'PNG'
    img.save()
    return img


def tex_brick():
    W, H = 1024, 512
    U, V = uv_grid(W, H, 2.0, 1.0)
    col, hgt = brick_field(U, V, 1 / 16, 0.2, 10, seed=11)
    col = finish_color(col, hgt, W, H, 12)
    return col, hgt


def tex_layers(spec, wm, hm, W, H, seed):
    """Stacked horizontal bands: spec = [('brick', height, courses) | ('stone', height, block_len)]."""
    U, V = uv_grid(W, H, wm, hm)
    period = sum(s[1] for s in spec)
    band = np.floor(V / period).astype(int)
    Vb = V - band * period
    col = np.zeros(U.shape + (3,)); hgt = np.zeros(U.shape)
    y = 0.0
    for i, (kind, sh, arg) in enumerate(spec):
        mask = (Vb >= y) & (Vb < y + sh)
        local = Vb - y
        if kind == 'brick':
            cv = local + band * sh
            c, h = brick_field(U, cv, sh / arg, 0.2, int(round(wm / 0.2)), seed=seed + i)
        else:
            c, h = stone_field(U + band * arg * 0.37, local, sh, arg, int(round(wm / arg)), seed=seed + 10 + i)
            # thin dark shadow line under each stone course
            h = h * np.clip(local / 0.012, 0.35, 1)
        col[mask] = c[mask]; hgt[mask] = h[mask]
        y += sh
    col = finish_color(col, hgt, W, H, seed + 50)
    return col, hgt


def tex_stone():
    W = H = 512
    U, V = uv_grid(W, H, 2.0, 2.0)
    col, hgt = stone_field(U, V, 0.5, 1.0, 2, seed=31)
    n = vnoise(W, H, 16, 16, 4, 33)
    col = col * (0.9 + 0.18 * n)[..., None]
    col = col * hgt[..., None] + MORTAR * 0.95 * (1 - hgt[..., None])
    return col, hgt


def tex_roof():
    W = H = 512
    U, V = uv_grid(W, H, 2.0, 2.0)
    cw, rh = 0.25, 0.40
    ci = np.floor(U / cw).astype(int); fu = U / cw - ci
    ri = np.floor((V + (ci % 2) * rh * 0.5) / rh).astype(int)
    fv = (V + (ci % 2) * rh * 0.5) / rh - ri
    prof = np.sin(np.pi * np.clip(fu, 0, 1))
    r = np.random.default_rng(41)
    tones = np.array([(0.66, 0.33, 0.20), (0.60, 0.29, 0.18), (0.72, 0.39, 0.24), (0.55, 0.27, 0.19), (0.68, 0.36, 0.25)])
    key = (ci % 8) * 7 + (ri % 5)
    table = tones[r.integers(0, len(tones), 56)] * (0.9 + 0.2 * r.random((56, 1)))
    col = table[key]
    lip = np.clip(fv / 0.12, 0, 1)  # shadow cast by the tile above
    n = vnoise(W, H, 32, 32, 3, 42)
    shade = (0.62 + 0.38 * prof) * (0.7 + 0.3 * lip) * (0.92 + 0.12 * n)
    hgt = prof * 0.8 + lip * 0.2
    return col * shade[..., None], hgt


def tex_glass():
    N = 128
    U, V = uv_grid(N, N, 1.0, 1.0)
    frame = (np.minimum(np.minimum(U, 1 - U), np.minimum(V, 1 - V)) < 0.075)
    n = vnoise(N, N, 4, 4, 3, 51)
    glass = np.dstack((0.10 + 0.10 * V + 0.04 * n, 0.13 + 0.11 * V + 0.04 * n, 0.16 + 0.12 * V + 0.05 * n))
    mull = np.array((0.16, 0.16, 0.15))
    return np.where(frame[..., None], mull, glass)


def tex_ornament():
    """Terracotta band under the triple window: blind arcade of red panels with cream lozenges."""
    W, H = 512, 538
    U, V = uv_grid(W, H, 2.0, 2.1)
    col = np.broadcast_to(STONE * 0.98, U.shape + (3,)).copy()
    hgt = np.ones(U.shape)
    red = np.array((0.62, 0.33, 0.24))
    pu = (U % 0.5) - 0.25
    # arched panels 0.34 wide from 0.35 to 1.75 with round tops
    inside = (np.abs(pu) < 0.17) & (V > 0.35) & (V < 1.58)
    top = (V >= 1.58) & ((pu ** 2 + (V - 1.58) ** 2) < 0.17 ** 2)
    panel = inside | top
    col[panel] = red
    hgt[panel] = 0.4
    diamond = (np.abs(pu) / 0.11 + np.abs(V - 1.0) / 0.3) < 1
    col[diamond] = STONE * 1.02
    hgt[diamond] = 0.8
    dot = (pu ** 2 + (V - 1.0) ** 2) < 0.035 ** 2
    col[dot] = red * 0.8
    # dentil courses top and bottom
    dent = ((V < 0.22) | (V > 1.92)) & (((U % 0.12) < 0.07))
    col[dent] = col[dent] * 0.86
    hgt[dent] = 0.7
    n = vnoise(W, H, 16, 16, 3, 61)
    return col * (0.9 + 0.15 * n)[..., None], hgt


def tex_paving():
    W = H = 1024
    U, V = uv_grid(W, H, 3.0, 3.0)
    p, bw = 1.5, 0.30
    hb = (V % p) < bw
    vb = (U % p) < bw
    r = np.random.default_rng(71)
    # concrete panels, each split once by a saw cut
    pi_ = np.floor(U / p).astype(int) * 7 + np.floor(V / p).astype(int)
    tone = 0.95 + 0.08 * r.random(64)
    n = vnoise(W, H, 48, 48, 4, 72)
    conc = np.array((0.73, 0.70, 0.65))[None, None, :] * (tone[pi_ % 64] * (0.9 + 0.14 * n))[..., None]
    cut = np.abs((U % p) - (bw + (p - bw) / 2)) < 0.006
    hgt = np.where(cut, 0.0, 1.0)
    col = conc.copy()
    # brick bands: soldier courses running along the band
    bc_h, bh_h = brick_field(U, V % p, 0.1, 0.2, 15, seed=73)
    bc_v, bh_v = brick_field(V, U % p, 0.1, 0.2, 15, seed=74)
    brick = np.where(hb[..., None], bc_h, bc_v)
    bh = np.where(hb, bh_h, bh_v)
    mask = (hb | vb)
    col[mask] = brick[mask] * 0.92
    hgt[mask] = bh[mask]
    col = col * hgt[..., None] + MORTAR * 0.85 * (1 - hgt[..., None])
    edge = np.minimum(np.abs((U % p) - bw), np.abs((V % p) - bw))
    col *= np.clip(0.75 + edge / 0.02 * 0.25, 0.75, 1)[..., None]
    return col, hgt


def tex_hedge():
    W = H = 512
    n1 = vnoise(W, H, 48, 48, 4, 81)
    n2 = vnoise(W, H, 10, 10, 3, 82)
    leaf = np.clip((n1 - 0.35) * 2.2, 0, 1)
    base = np.array((0.16, 0.27, 0.10))
    hi = np.array((0.33, 0.47, 0.18))
    col = base + (hi - base) * (leaf * (0.6 + 0.4 * n2))[..., None]
    return col, n1 * 0.6 + n2 * 0.4


def tex_door():
    W, H = 256, 512
    U, V = uv_grid(W, H, 1.0, 1.0)
    wood = np.array((0.24, 0.14, 0.08))
    n = vnoise(W, H, 4, 64, 4, 91)
    col = wood[None, None, :] * (0.8 + 0.35 * n)[..., None]
    split = np.abs(U - 0.5) < 0.008
    boards = (np.abs(((U * 2) % 1) - 0.5) < 0.48) & ((((U * 10) % 1) < 0.06))
    rails = (np.abs(V - 0.33) < 0.02) | (np.abs(V - 0.7) < 0.02)
    col[boards | rails] *= 0.7
    col[split] = (0.05, 0.03, 0.02)
    studs = ((((U * 10) % 1) - 0.5) ** 2 / 0.01 + (((V * 14) % 1) - 0.5) ** 2 / 0.02 < 0.5) & ((V > 0.05) & (V < 0.95))
    col[studs] = (0.12, 0.10, 0.07)
    kick = V < 0.06
    col[kick] = (0.30, 0.24, 0.12)
    return col


def tex_flatroof():
    W = H = 256
    n = vnoise(W, H, 32, 32, 4, 101)
    return np.dstack((0.50 + 0.12 * n, 0.49 + 0.12 * n, 0.47 + 0.11 * n))


print('textures...')
IMG = {}
c, h = tex_brick(); IMG['brick'] = make_image('powell_brick', c); IMG['brick_n'] = make_image('powell_brick_n', normal_from_height(relief(h, 1024, 512, 13), 7.0), True)
c, h = tex_layers([('brick', 0.15, 2), ('stone', 0.40, 1.0)], 2.0, 1.1, 1024, 576, 21)
IMG['banded'] = make_image('powell_banded', c); IMG['banded_n'] = make_image('powell_banded_n', normal_from_height(relief(h, 1024, 576, 23, 0.06), 6.0), True)
c, h = tex_layers([('brick', 0.40, 6), ('stone', 0.20, 1.0)], 2.0, 1.2, 1024, 624, 25)
IMG['tower'] = make_image('powell_tower', c); IMG['tower_n'] = make_image('powell_tower_n', normal_from_height(relief(h, 1024, 624, 27, 0.08), 6.0), True)
c, h = tex_stone(); IMG['stone'] = make_image('powell_stone', c)
c, h = tex_roof(); IMG['roof'] = make_image('powell_roof', c); IMG['roof_n'] = make_image('powell_roof_n', normal_from_height(h, 6.0), True)
IMG['glass'] = make_image('powell_glass', tex_glass())
c, h = tex_ornament(); IMG['ornament'] = make_image('powell_ornament', c)
c, h = tex_paving(); IMG['paving'] = make_image('powell_paving', c); IMG['paving_n'] = make_image('powell_paving_n', normal_from_height(h, 1.5), True)
c, h = tex_hedge(); IMG['hedge'] = make_image('powell_hedge', c); IMG['hedge_n'] = make_image('powell_hedge_n', normal_from_height(h, 8.0), True)
IMG['door'] = make_image('powell_door', tex_door())
IMG['flatroof'] = make_image('powell_flatroof', tex_flatroof())
print('textures done %.1fs' % (time.time() - T_START))

# ----------------------------------------------------------------------------------------------
# materials
# ----------------------------------------------------------------------------------------------


def srgb_to_lin(c):
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


MAT = {}
# name -> (world-space tile size in metres for automatic UVs)
TILE = {'brick': (2.0, 1.0), 'banded': (2.0, 1.1), 'tower': (2.0, 1.2), 'stone': (2.0, 2.0), 'roof': (2.0, 2.0),
        'paving': (3.0, 3.0), 'hedge': (2.0, 2.0), 'flatroof': (2.0, 2.0), 'ornament': (2.0, 2.1),
        'glass': (0.38, 0.45), 'door': (1.0, 1.0)}


def make_mat(name, img=None, color=None, normal=None, rough=0.85, metal=0.0, emit=None, nstrength=1.0):
    m = bpy.data.materials.new('powell_' + name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    if img is not None:
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = img; t.location = (-500, 250)
        nt.links.new(t.outputs['Color'], bsdf.inputs['Base Color'])
    elif color is not None:
        bsdf.inputs['Base Color'].default_value = (*srgb_to_lin(color), 1.0)
    if normal is not None:
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = normal; tn.location = (-700, -200)
        nm = nt.nodes.new('ShaderNodeNormalMap'); nm.location = (-300, -200); nm.inputs['Strength'].default_value = nstrength
        nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if emit is not None:
        bsdf.inputs['Emission Color'].default_value = (*srgb_to_lin(emit[0]), 1.0)
        bsdf.inputs['Emission Strength'].default_value = emit[1]
    MAT[name] = m
    return m


make_mat('brick', IMG['brick'], normal=IMG['brick_n'], rough=0.9, nstrength=1.6)
make_mat('banded', IMG['banded'], normal=IMG['banded_n'], rough=0.88, nstrength=1.4)
make_mat('tower', IMG['tower'], normal=IMG['tower_n'], rough=0.88, nstrength=1.4)
make_mat('stone', IMG['stone'], rough=0.82)
make_mat('roof', IMG['roof'], normal=IMG['roof_n'], rough=0.75)
make_mat('glass', IMG['glass'], rough=0.15)
make_mat('ornament', IMG['ornament'], rough=0.8)
make_mat('paving', IMG['paving'], normal=IMG['paving_n'], rough=0.9)
make_mat('hedge', IMG['hedge'], normal=IMG['hedge_n'], rough=0.95)
make_mat('door', IMG['door'], rough=0.6)
make_mat('flatroof', IMG['flatroof'], rough=0.95)
make_mat('dark', color=(0.055, 0.05, 0.045), rough=0.95)
make_mat('metal', color=(0.09, 0.09, 0.085), metal=0.4, rough=0.45)
make_mat('lamp', color=(0.95, 0.9, 0.78), emit=((1.0, 0.92, 0.75), 1.2), rough=0.3)

# ----------------------------------------------------------------------------------------------
# geometry accumulation
# ----------------------------------------------------------------------------------------------
AO_REVEAL, AO_SOFFIT, AO_SIDE, AO_RECESS = 0.62, 0.55, 0.88, 0.5


class Acc:
    def __init__(self, name):
        self.name = name
        self.V, self.F, self.M, self.AO = [], [], [], []
        self.UV = {}

    def face(self, pts, mat, ao=1.0, uv=None):
        if len(pts) < 3:
            return
        p = [Vector(x) for x in pts]
        n = newell(p)
        if n.length < 1e-9:
            return
        base = len(self.V)
        self.V.extend(tuple(x) for x in p)
        self.F.append(tuple(range(base, base + len(p))))
        self.M.append(mat)
        self.AO.append(list(ao) if isinstance(ao, (list, tuple)) else [ao] * len(p))
        if uv is not None:
            self.UV[len(self.F) - 1] = uv

    def oface(self, pts, mat, want, ao=1.0, uv=None):
        """Face oriented so its normal points along `want`."""
        p = [Vector(x) for x in pts]
        if newell(p).dot(Vector(want)) < 0:
            p.reverse()
            if uv is not None:
                uv = list(reversed(uv))
            if isinstance(ao, (list, tuple)):
                ao = list(reversed(ao))
        self.face(p, mat, ao, uv)


def newell(p):
    n = Vector((0.0, 0.0, 0.0))
    for i in range(len(p)):
        a, b = p[i], p[(i + 1) % len(p)]
        n.x += (a.y - b.y) * (a.z + b.z)
        n.y += (a.z - b.z) * (a.x + b.x)
        n.z += (a.x - b.x) * (a.y + b.y)
    return n


def area2(pts):
    return sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts))) / 2


def ccw(pts):
    return list(pts) if area2(pts) > 0 else list(reversed(pts))


def cw(pts):
    return list(pts) if area2(pts) < 0 else list(reversed(pts))


class Frame:
    """Wall frame: u along p0->p1, v = height, w = offset along the outward normal (right of p0->p1)."""

    def __init__(self, p0, p1):
        self.o = Vector((p0[0], p0[1], 0.0))
        d = Vector((p1[0] - p0[0], p1[1] - p0[1], 0.0))
        self.L = d.length
        self.d = d.normalized()
        self.n = Vector((self.d.y, -self.d.x, 0.0))

    def P(self, u, v, w=0.0):
        return self.o + self.d * u + self.n * w + Vector((0.0, 0.0, v))


def shape(acc, fr, outer, holes=(), w0=0.0, w1=None, mat='brick', side_mat=None, outer_sides=False,
          hole_sides=True, ao=1.0, side_ao=AO_SIDE, hole_ao=AO_REVEAL, bottom_ao=AO_SOFFIT, uvfn=None, back=False):
    """Front face of a 2D (u,v) shape at offset w0 (normal +n), optionally extruded back to w1."""
    outer = ccw(outer)
    holes = [cw(h) for h in holes]
    loops = [outer] + holes
    flat = [Vector((p[0], p[1], 0.0)) for L in loops for p in L]
    tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0.0)) for p in L] for L in loops])
    for t in tris:
        a, b, c = flat[t[0]], flat[t[1]], flat[t[2]]
        if (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0:
            a, c = c, a
        uv = [uvfn(q.x, q.y) for q in (a, b, c)] if uvfn else None
        acc.face([fr.P(q.x, q.y, w0) for q in (a, b, c)], mat, ao, uv)
        if back and w1 is not None:
            acc.face([fr.P(q.x, q.y, w1) for q in (c, b, a)], mat, ao)
    if w1 is None:
        return
    sm = side_mat or mat
    for li, L in enumerate(loops):
        if (li == 0 and not outer_sides) or (li > 0 and not hole_sides):
            continue
        for i in range(len(L)):
            a, b = L[i], L[(i + 1) % len(L)]
            tu, tv = b[0] - a[0], b[1] - a[1]
            ln = math.hypot(tu, tv)
            if ln < 1e-6:
                continue
            down = (-tu / ln) < -0.7  # right-hand normal (tv,-tu) points down
            s_ao = hole_ao if li > 0 else side_ao
            if down:
                s_ao = min(s_ao, bottom_ao)
            q = [fr.P(a[0], a[1], w0), fr.P(a[0], a[1], w1), fr.P(b[0], b[1], w1), fr.P(b[0], b[1], w0)]
            if w0 < w1:
                q.reverse()
            acc.face(q, sm, s_ao)


def fbox(acc, fr, u0, u1, v0, v1, w0, w1, mat, top_ao=1.0):
    """Box in frame coordinates; front at w0 (outermost), back face omitted."""
    shape(acc, fr, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], w0=w0, w1=w1, mat=mat, outer_sides=True)


def rect_pts(u0, u1, v0, v1):
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def arch_pts(u0, u1, v0, v1, seg=10):
    r = (u1 - u0) / 2
    uc = (u0 + u1) / 2
    s = v1 - r
    pts = [(u0, v0), (u1, v0), (u1, s)]
    for i in range(1, seg):
        t = math.pi * i / seg
        pts.append((uc + r * math.cos(t), s + r * math.sin(t)))
    pts.append((u0, s))
    return pts


def circle_pts(uc, vc, r, seg=16):
    return [(uc + r * math.cos(2 * math.pi * i / seg), vc + r * math.sin(2 * math.pi * i / seg)) for i in range(seg)]


def op_poly(o):
    k = o['k']
    if k == 'rect':
        return rect_pts(o['u0'], o['u1'], o['v0'], o['v1'])
    if k == 'arch':
        return arch_pts(o['u0'], o['u1'], o['v0'], o['v1'], o.get('seg', 10))
    if k == 'circle':
        return circle_pts(o['uc'], o['vc'], o['r'], o.get('seg', 16))
    raise ValueError(k)


def glass_uv(o):
    if o['k'] == 'circle':
        u0, v0 = o['uc'] - o['r'], o['vc'] - o['r']
        w = h = 2 * o['r']
    else:
        u0, v0, w, h = o['u0'], o['v0'], o['u1'] - o['u0'], o['v1'] - o['v0']
    nu = max(1, round(w / 0.38)); nv = max(1, round(h / 0.45))
    pw, ph = w / nu, h / nv
    return lambda u, v: ((u - u0) / pw, (v - v0) / ph)


def fan(acc, fr, pts, w, mat, uvfn=None, ao=1.0):
    pts = ccw(pts)
    cu = sum(p[0] for p in pts) / len(pts); cv = sum(p[1] for p in pts) / len(pts)
    for i in range(len(pts)):
        a, b = pts[i], pts[(i + 1) % len(pts)]
        tri = [(cu, cv), a, b]
        acc.face([fr.P(p[0], p[1], w) for p in tri], mat, ao, [uvfn(*p) for p in tri] if uvfn else None)


def fill(acc, fr, o, poly, w):
    f = o.get('fill', 'glass')
    if f == 'glass':
        fan(acc, fr, poly, w, 'glass', glass_uv(o))
    elif f == 'dark':
        fan(acc, fr, poly, w, 'dark')
    elif f == 'recess':
        fan(acc, fr, poly, w, o.get('rmat', 'brick'), ao=AO_RECESS + 0.15)
    elif f == 'door':
        u0, u1, v0 = o['u0'], o['u1'], o['v0']
        vs = o.get('door_h', 3.2) + v0
        top = poly_above(poly, vs)
        door = rect_pts(u0, u1, v0, vs)
        fan(acc, fr, door, w, 'door', lambda u, v: ((u - u0) / (u1 - u0), (v - v0) / (vs - v0)))
        if top:
            oo = dict(o); oo['v0'] = vs
            fan(acc, fr, top, w, 'glass', glass_uv(oo))
            fbox(acc, fr, u0, u1, vs - 0.06, vs + 0.06, w + 0.08, w, 'stone')  # transom bar


def poly_above(poly, vs):
    """Part of a convex opening polygon above height vs (for door transoms)."""
    out = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        if a[1] >= vs:
            out.append(a)
        if (a[1] - vs) * (b[1] - vs) < 0:
            t = (vs - a[1]) / (b[1] - a[1])
            out.append((a[0] + t * (b[0] - a[0]), vs))
    return out if len(out) >= 3 else None


def hood(acc, fr, o, width=0.32, proj=0.07, seg=11):
    """Alternating brick / stone voussoirs around an arched opening."""
    r = (o['u1'] - o['u0']) / 2
    uc = (o['u0'] + o['u1']) / 2
    s = o['v1'] - r
    ri, ro = r + 0.02, r + 0.02 + width
    for i in range(seg):
        t0, t1 = math.pi * i / seg, math.pi * (i + 1) / seg
        pts = [(uc + ri * math.cos(t0), s + ri * math.sin(t0)), (uc + ro * math.cos(t0), s + ro * math.sin(t0)),
               (uc + ro * math.cos(t1), s + ro * math.sin(t1)), (uc + ri * math.cos(t1), s + ri * math.sin(t1))]
        shape(acc, fr, pts, w0=proj, w1=0.0, mat='stone' if i % 2 == 0 else o.get('hood_mat', 'brick'), outer_sides=True)


def ring(acc, fr, uc, vc, ri, ro, w0, w1, mat='stone', seg=16, a0=0.0, a1=2 * math.pi):
    for i in range(seg):
        t0 = a0 + (a1 - a0) * i / seg; t1 = a0 + (a1 - a0) * (i + 1) / seg
        pts = [(uc + ri * math.cos(t0), vc + ri * math.sin(t0)), (uc + ro * math.cos(t0), vc + ro * math.sin(t0)),
               (uc + ro * math.cos(t1), vc + ro * math.sin(t1)), (uc + ri * math.cos(t1), vc + ri * math.sin(t1))]
        shape(acc, fr, pts, w0=w0, w1=w1, mat=mat, outer_sides=True)


# stone courses of the banded materials, as (period, stone start, stone end) in world height;
# these are built as real projecting courses so raking light casts shadow lines on them
RUSTICATION = {'banded': (0.55, 0.15, 0.55), 'tower': (0.6, 0.4, 0.6)}
RUST_PROJ = 0.035


def op_bounds(o):
    """(u0, u1, v0, v1) blocked by an opening, including its arch hood and sill."""
    if o['k'] == 'circle':
        r = o['r'] + 0.25
        return o['uc'] - r, o['uc'] + r, o['vc'] - r, o['vc'] + r
    pad = 0.38 if o.get('hood') else 0.03
    return o['u0'] - pad, o['u1'] + pad, o['v0'] - (0.18 if o.get('sill') else 0.03), o['v1'] + pad


def rustication(acc, fr, outline, ops, mat, ext=0.0):
    period, s0, s1 = RUSTICATION[mat]
    us = [p[0] for p in outline]; vs = [p[1] for p in outline]
    u0, u1, v0, v1 = min(us) - ext, max(us) + ext, min(vs), max(vs)
    blocks = [op_bounds(o) for o in ops]
    k = math.floor(v0 / period)
    while k * period < v1:
        b0, b1 = max(v0, k * period + s0), min(v1, k * period + s1)
        k += 1
        if b1 - b0 < 0.04:
            continue
        cuts = sorted((a, b) for (a, b, c, d) in blocks if c < b1 and d > b0)
        cur = u0
        for a, b in cuts + [(u1, u1)]:
            if a - cur > 0.06:
                fbox(acc, fr, cur, min(a, u1), b0, b1, RUST_PROJ, 0.0, mat)
            cur = max(cur, b)


def mullions(acc, fr, o, w):
    """Steel mullions and transoms standing just in front of the glass."""
    if o['k'] == 'circle':
        return
    u0, u1, v0, v1 = o['u0'], o['u1'], o['v0'], o['v1']
    width = u1 - u0
    if width < 0.6 or v1 - v0 < 1.2:
        return
    top = v1 - width / 2 if o['k'] == 'arch' else v1
    if o.get('fill') == 'door':
        v0 = v0 + o.get('door_h', 3.0)
    wm = w + 0.06
    nv = max(1, round(width / 0.7))
    for i in range(1, nv):
        u = u0 + width * i / nv
        vt = v1 - width / 2 + math.sqrt(max(0.0, (width / 2) ** 2 - (u - (u0 + u1) / 2) ** 2)) if o['k'] == 'arch' else v1
        beam(acc, fr.P(u, v0, wm), fr.P(u, vt - 0.02, wm), 0.07, 0.08, 'metal')
    nh = max(1, round((top - v0) / 1.15))
    for j in range(1, nh + (1 if o['k'] == 'arch' else 0)):
        v = v0 + (top - v0) * j / nh
        beam(acc, fr.P(u0 + 0.02, v, wm), fr.P(u1 - 0.02, v, wm), 0.08, 0.07, 'metal')


def wall(acc, fr, outline, ops=(), mat='brick', uvfn=None, ext=0.0):
    """A wall zone: front face with openings, reveals, fills, hoods and sills."""
    polys = [op_poly(o) for o in ops]
    shape(acc, fr, outline, polys, w0=0.0, mat=mat, uvfn=uvfn)
    if mat in RUSTICATION:
        rustication(acc, fr, outline, ops, mat, ext)
    for o, poly in zip(ops, polys):
        d = o.get('d', 0.28)
        # reveals: inward-facing sides of the hole
        h = cw(poly)
        for i in range(len(h)):
            a, b = h[i], h[(i + 1) % len(h)]
            q = [fr.P(a[0], a[1], 0.0), fr.P(a[0], a[1], -d), fr.P(b[0], b[1], -d), fr.P(b[0], b[1], 0.0)]
            acc.face(q, o.get('rmat', mat if mat not in ('ornament',) else 'stone'), AO_REVEAL)
        fill(acc, fr, o, poly, -d)
        if o.get('fill', 'glass') in ('glass', 'door'):
            mullions(acc, fr, o, -d)
        if o.get('hood'):
            hood(acc, fr, o)
        if o.get('sill'):
            fbox(acc, fr, o['u0'] - 0.1, o['u1'] + 0.1, o['v0'] - 0.16, o['v0'], 0.1, 0.0, 'stone')


def corbel_strip(acc, fr, a, b, drop=0.5, bay=0.55, w=0.14, mat='stone', rise=0.27):
    """Romanesque arched corbel table hanging below the line a-b (u,v)."""
    L = math.hypot(b[0] - a[0], b[1] - a[1])
    n = max(1, round(L / bay))
    ts = [0.0, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 1.0]
    bottom = []
    for i in range(n - 1, -1, -1):
        for j, t in enumerate(ts):
            if i != n - 1 and j == 0:
                continue
            tt = (i + 1 - t) / n  # walk from b towards a
            pu = a[0] + (b[0] - a[0]) * tt; pv = a[1] + (b[1] - a[1]) * tt
            dep = drop if (t <= 0.15 or t >= 0.85) else drop - rise * math.sin(math.pi * (t - 0.15) / 0.7)
            bottom.append((pu, pv - dep))
    poly = [a, b] + bottom
    # remove consecutive duplicates
    clean = []
    for p in poly:
        if not clean or math.hypot(p[0] - clean[-1][0], p[1] - clean[-1][1]) > 1e-6:
            clean.append(p)
    if math.hypot(clean[0][0] - clean[-1][0], clean[0][1] - clean[-1][1]) < 1e-6:
        clean.pop()
    shape(acc, fr, clean, w0=w, w1=0.0, mat=mat, outer_sides=True, side_ao=0.7)


def star(acc, fr, uc, vc, r, w=0.06, mat='stone', points=8):
    pts = []
    for i in range(points * 2):
        rr = r if i % 2 == 0 else r * 0.45
        t = math.pi * i / points + math.pi / 2
        pts.append((uc + rr * math.cos(t), vc + rr * math.sin(t)))
    shape(acc, fr, pts, w0=w, w1=0.0, mat=mat, outer_sides=True)


def chevron(acc, fr, L, z_eave, apex, thick=0.4, proj=0.35, over=0.15, mat='stone'):
    """Raking cornice along both slopes of a gable of width L."""
    mid = L / 2
    pts = [(-over, z_eave), (mid, apex), (L + over, z_eave), (L + over, z_eave - thick), (mid, apex - thick), (-over, z_eave - thick)]
    shape(acc, fr, pts, w0=proj, w1=0.0, mat=mat, outer_sides=True)
    s = (apex - z_eave) / mid
    a = (0.45, z_eave - thick + 0.45 * s)
    b = (mid - 0.35, apex - thick - 0.35 * s)
    corbel_strip(acc, fr, a, b, drop=0.42, bay=0.5, w=0.12)
    a2 = (mid + 0.35, apex - thick - 0.35 * s)
    b2 = (L - 0.45, z_eave - thick + 0.45 * s)
    corbel_strip(acc, fr, a2, b2, drop=0.42, bay=0.5, w=0.12)


def box(acc, x0, x1, y0, y1, z0, z1, mat, bottom=False, top=True, ao_bottom=AO_SOFFIT):
    X = (x0, x1); Y = (y0, y1)
    if top:
        acc.oface([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], mat, (0, 0, 1))
    if bottom:
        acc.oface([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0)], mat, (0, 0, -1), ao_bottom)
    acc.oface([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], mat, (0, -1, 0))
    acc.oface([(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)], mat, (0, 1, 0))
    acc.oface([(x0, y0, z0), (x0, y1, z0), (x0, y1, z1), (x0, y0, z1)], mat, (-1, 0, 0))
    acc.oface([(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], mat, (1, 0, 0))


def extrude_profile_x(acc, prof, x0, x1, mat, side_mat=None, skip_bottom=True):
    """Extrude a (y, z) profile along x from x0 to x1."""
    prof = ccw(prof)
    for x, sgn in ((x0, -1), (x1, 1)):
        for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in prof]]):
            acc.oface([(x, prof[k][0], prof[k][1]) for k in t], side_mat or mat, (sgn, 0, 0))
    for i in range(len(prof)):
        a, b = prof[i], prof[(i + 1) % len(prof)]
        ny, nz = b[1] - a[1], -(b[0] - a[0])  # right of the edge = outside for a ccw profile
        ln = math.hypot(ny, nz)
        if ln < 1e-9 or (skip_bottom and nz / ln < -0.9):
            continue
        acc.oface([(x0, a[0], a[1]), (x1, a[0], a[1]), (x1, b[0], b[1]), (x0, b[0], b[1])], mat, (0, ny, nz))


def ngon(cx, cy, a, sides=8, rot=None):
    """Regular polygon with apothem a; by default one edge faces north (+Y)."""
    R = a / math.cos(math.pi / sides)
    off = (math.pi / 2 - math.pi / sides) if rot is None else rot
    return [(cx + R * math.cos(off + 2 * math.pi * k / sides), cy + R * math.sin(off + 2 * math.pi * k / sides)) for k in range(sides)]


def prism(acc, poly, z0, z1, mat, top=True, bottom=False, top_mat=None, ao=1.0):
    poly = ccw(poly)
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        want = (b[1] - a[1], -(b[0] - a[0]), 0)
        acc.oface([(a[0], a[1], z0), (b[0], b[1], z0), (b[0], b[1], z1), (a[0], a[1], z1)], mat, want, ao)
    if top:
        tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in poly]])
        for t in tris:
            acc.oface([(poly[k][0], poly[k][1], z1) for k in t], top_mat or mat, (0, 0, 1))
    if bottom:
        tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in poly]])
        for t in tris:
            acc.oface([(poly[k][0], poly[k][1], z0) for k in t], mat, (0, 0, -1), AO_SOFFIT)


def pyramid(acc, poly, z0, apex, mat, ao_base=1.0):
    c = (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly), apex)
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        mid = ((a[0] + b[0]) / 2 - c[0], (a[1] + b[1]) / 2 - c[1], 0.3)
        acc.oface([(a[0], a[1], z0), (b[0], b[1], z0), c], mat, mid)


def frustum(acc, poly0, z0, poly1, z1, mat, ao=1.0):
    n = len(poly0)
    cx = sum(p[0] for p in poly0) / n; cy = sum(p[1] for p in poly0) / n
    for i in range(n):
        a0, b0 = poly0[i], poly0[(i + 1) % n]
        a1, b1 = poly1[i], poly1[(i + 1) % n]
        want = ((a0[0] + b0[0]) / 2 - cx, (a0[1] + b0[1]) / 2 - cy, 0.2)
        acc.oface([(a0[0], a0[1], z0), (b0[0], b0[1], z0), (b1[0], b1[1], z1), (a1[0], a1[1], z1)], mat, want, ao)


def oct_slab(acc, cx, cy, a_in, a_out, z0, z1, mat='stone', sides=8):
    """Projecting ring (cornice) around a polygonal tower."""
    po = ngon(cx, cy, a_out, sides)
    prism(acc, po, z0, z1, mat, top=False)
    pi_ = ngon(cx, cy, a_in, sides) if a_in > 0 else None
    for z, up in ((z1, True), (z0, False)):
        want = (0, 0, 1 if up else -1)
        ao = 1.0 if up else AO_SOFFIT
        if pi_ is None:
            for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in po]]):
                acc.oface([(po[k][0], po[k][1], z) for k in t], mat, want, ao)
        else:
            for i in range(sides):
                a, b = po[i], po[(i + 1) % sides]
                c, d = pi_[(i + 1) % sides], pi_[i]
                acc.oface([(a[0], a[1], z), (b[0], b[1], z), (c[0], c[1], z), (d[0], d[1], z)], mat, want, ao)


def beam(acc, p, q, w, h, mat):
    p = Vector(p); q = Vector(q)
    t = (q - p).normalized()
    side = t.cross(Vector((0, 0, 1)))
    if side.length < 1e-6:
        side = Vector((1, 0, 0))
    side.normalize()
    up = side.cross(t).normalized()
    hw, hh = side * (w / 2), up * (h / 2)
    c = [p - hw - hh, p + hw - hh, p + hw + hh, p - hw + hh, q - hw - hh, q + hw - hh, q + hw + hh, q - hw + hh]
    for idx, want in (((0, 1, 2, 3), -t), ((4, 5, 6, 7), t), ((0, 1, 5, 4), -up), ((3, 2, 6, 7), up), ((0, 3, 7, 4), -side), ((1, 2, 6, 5), side)):
        acc.oface([c[i] for i in idx], mat, want)


def column(acc, x, y, z0, z1, r, mat='stone', seg=10):
    prism(acc, ngon(x, y, r * 1.6, 4, math.pi / 4), z0, z0 + 0.22, mat)
    prism(acc, ngon(x, y, r, seg), z0 + 0.22, z1 - 0.3, mat, top=False)
    frustum(acc, ngon(x, y, r, 4, math.pi / 4), z1 - 0.3, ngon(x, y, r * 1.8, 4, math.pi / 4), z1 - 0.08, mat)
    prism(acc, ngon(x, y, r * 1.9, 4, math.pi / 4), z1 - 0.08, z1, mat, bottom=True)


def gable_roof(acc, x0, x1, y0, y1, axis, eave, pitch, over_eave=0.5, verge0=0.0, verge1=0.0, t=0.18):
    """Gable roof over a rectangle. axis='x': ridge runs along x."""
    if axis == 'x':
        a0, a1, b0, b1 = x0 - verge0, x1 + verge1, y0, y1
    else:
        a0, a1, b0, b1 = y0 - verge0, y1 + verge1, x0, x1
    mid = (b0 + b1) / 2
    zr = eave + (b1 - mid) * pitch
    ze = eave - over_eave * pitch

    def P(a, b, z):
        return (a, b, z) if axis == 'x' else (b, a, z)

    for side in (-1, 1):
        be = (b0 - over_eave) if side < 0 else (b1 + over_eave)
        dirv = P(0, side, 1.0 / max(pitch, 1e-3))
        top = [P(a0, mid, zr), P(a1, mid, zr), P(a1, be, ze), P(a0, be, ze)]
        acc.oface(top, 'roof', dirv)
        bot = [P(a0, mid, zr - t), P(a1, mid, zr - t), P(a1, be, ze - t), P(a0, be, ze - t)]
        acc.oface(bot, 'stone', P(0, -side * 0.2, -1), AO_SOFFIT)
        acc.oface([P(a0, be, ze), P(a1, be, ze), P(a1, be, ze - t), P(a0, be, ze - t)], 'stone', P(0, side, 0), 0.8)
        for a, sgn in ((a0, -1), (a1, 1)):
            acc.oface([P(a, mid, zr), P(a, be, ze), P(a, be, ze - t), P(a, mid, zr - t)], 'stone', P(sgn, 0, 0), 0.8)
    # ridge cap
    if axis == 'x':
        box(acc, a0, a1, mid - 0.18, mid + 0.18, zr - 0.05, zr + 0.16, 'roof')
    else:
        box(acc, mid - 0.18, mid + 0.18, a0, a1, zr - 0.05, zr + 0.16, 'roof')
    return zr


# ----------------------------------------------------------------------------------------------
# Powell Library
# ----------------------------------------------------------------------------------------------
B = Acc('Powell_Library')
G = Acc('Powell_Grounds')

# Heights measured from the 2011 Street View panorama on the promenade (camera 22-24 m from the
# north facade): base band top 7.0, arcade 7.3-9.0, upper windows 9.6-14.95, cornice top ~18.4.
BAND_TOP, ARC0, ARC1, UP0, FRIEZE, EAVE = 7.0, 7.3, 9.0, 9.3, 17.95, 18.6
CORNICE_TOP = 18.4  # stone cornice tucks under the roof slab, which starts at EAVE on the wall plane
PITCH = 0.5095  # 27 degrees
AX = 167.95     # entrance axis (x)


def bay_centers(u0, u1, n):
    p = (u1 - u0) / n
    return [u0 + p * (i + 0.5) for i in range(n)]


def arcade_ops(u0, u1, w=0.62, pitch=0.95, v0=7.45, v1=8.85):
    n = int((u1 - u0) // pitch)
    cs = bay_centers(u0, u1, n)
    return [dict(k='arch', u0=c - w / 2, u1=c + w / 2, v0=v0, v1=v1, fill='dark', d=0.45, seg=6) for c in cs]


def courses(fr, u0, u1):
    fbox(B, fr, u0, u1, BAND_TOP, ARC0, 0.12, 0.0, 'stone')
    fbox(B, fr, u0, u1, ARC1, UP0, 0.12, 0.0, 'stone')


def eave_trim(fr, u0, u1, z=FRIEZE, proj=0.35, top=CORNICE_TOP):
    corbel_strip(B, fr, (u0, z), (u1, z), drop=0.5)
    fbox(B, fr, u0, u1, z, top, proj, 0.0, 'stone')


def main_facade(fr, n_bays, door_u=None, upper_kind='full'):
    """Front-wing style elevation: banded base, arcade band, tall arched windows, corbel cornice."""
    L = fr.L
    cs = bay_centers(1.3, L - 1.3, n_bays)
    base_ops = []
    for c in cs:
        if door_u is not None and abs(c - door_u) < 2.0:
            continue
        base_ops.append(dict(k='rect', u0=c - 0.7, u1=c + 0.7, v0=3.2, v1=5.5, sill=True))
        base_ops.append(dict(k='rect', u0=c - 0.55, u1=c + 0.55, v0=0.45, v1=1.3, d=0.2))
    if door_u is not None:
        base_ops.append(dict(k='arch', u0=door_u - 1.1, u1=door_u + 1.1, v0=0.02, v1=3.9, fill='door', door_h=2.75, d=0.5, hood=True, hood_mat='banded'))
    wall(B, fr, rect_pts(0, L, 0, BAND_TOP), base_ops, 'banded')
    courses(fr, -0.05, L + 0.05)
    wall(B, fr, rect_pts(0, L, ARC0, ARC1), arcade_ops(0.9, L - 0.9), 'stone')
    up_ops = [dict(k='arch', u0=c - 1.0, u1=c + 1.0, v0=9.6, v1=14.95, hood=True, sill=True, d=0.32) for c in cs]
    wall(B, fr, rect_pts(0, L, UP0, FRIEZE), up_ops, 'brick')
    for i in range(len(cs) - 1):
        star(B, fr, (cs[i] + cs[i + 1]) / 2, 15.75, 0.33)
    eave_trim(fr, -0.4, L + 0.4)


def side_facade(fr, n_bays, door=None, top=CORNICE_TOP, frieze=FRIEZE):
    """Rear-wing elevation: banded base, string course, tall arched windows."""
    L = fr.L
    cs = bay_centers(1.4, L - 1.4, n_bays)
    base_ops = []
    for c in cs:
        if door and abs(c - door[0]) < 2.0:
            continue
        base_ops.append(dict(k='rect', u0=c - 0.7, u1=c + 0.7, v0=3.2, v1=5.5, sill=True))
        base_ops.append(dict(k='rect', u0=c - 0.55, u1=c + 0.55, v0=0.45, v1=1.3, d=0.2))
    if door:
        u, kind = door
        if kind == 'arch':
            base_ops.append(dict(k='arch', u0=u - 1.1, u1=u + 1.1, v0=0.02, v1=3.9, fill='door', door_h=2.75, d=0.5, hood=True, hood_mat='banded'))
        else:
            base_ops.append(dict(k='rect', u0=u - 1.0, u1=u + 1.0, v0=0.02, v1=3.1, fill='door', door_h=2.5, d=0.45))
    wall(B, fr, rect_pts(0, L, 0, BAND_TOP), base_ops, 'banded')
    fbox(B, fr, -0.05, L + 0.05, BAND_TOP, ARC0, 0.12, 0.0, 'stone')
    up_ops = [dict(k='arch', u0=c - 0.85, u1=c + 0.85, v0=9.6, v1=14.95, hood=True, sill=True) for c in cs]
    wall(B, fr, rect_pts(0, L, ARC0, frieze), up_ops, 'brick')
    eave_trim(fr, -0.4, L + 0.4, z=frieze, top=top)


def gable_end(fr, apex, triple_w=1.9, gap=2.4, oculus=0.7, arcade=True, win=(9.6, 14.95)):
    """Gable elevation with triple arched window, oculus and raking corbel cornice."""
    L = fr.L; mid = L / 2
    cs = [mid - gap, mid, mid + gap]
    base_ops = []
    for c in (mid - 4.4, mid, mid + 4.4):
        if 1.0 < c < L - 1.0:
            base_ops.append(dict(k='rect', u0=c - 0.7, u1=c + 0.7, v0=3.2, v1=5.5, sill=True))
            base_ops.append(dict(k='rect', u0=c - 0.55, u1=c + 0.55, v0=0.45, v1=1.3, d=0.2))
    wall(B, fr, rect_pts(0, L, 0, BAND_TOP), base_ops, 'banded')
    if arcade:
        courses(fr, -0.05, L + 0.05)
        wall(B, fr, rect_pts(0, L, ARC0, ARC1), arcade_ops(1.0, L - 1.0, w=0.9, pitch=1.3, v1=8.9), 'stone')
        z_up = UP0
    else:
        fbox(B, fr, -0.05, L + 0.05, BAND_TOP, ARC0, 0.12, 0.0, 'stone')
        z_up = ARC0
    ops = [dict(k='arch', u0=c - triple_w / 2, u1=c + triple_w / 2, v0=win[0], v1=win[1], hood=True, sill=True, d=0.35) for c in cs]
    ops.append(dict(k='circle', uc=mid, vc=EAVE + (apex - EAVE) * 0.38, r=oculus, d=0.25))
    wall(B, fr, [(0, z_up), (L, z_up), (L, EAVE), (mid, apex), (0, EAVE)], ops, 'brick')
    ring(B, fr, mid, EAVE + (apex - EAVE) * 0.38, oculus + 0.02, oculus + 0.24, 0.08, 0.0)
    for c in (mid - gap / 2, mid + gap / 2):
        column(B, *(fr.P(c, 0, 0.12)[:2]), win[0], win[1] - triple_w / 2, 0.14)
    fbox(B, fr, -0.05, L + 0.05, FRIEZE, FRIEZE + 0.22, 0.12, 0.0, 'stone')
    chevron(B, fr, L, EAVE, apex)


def corner_pier(x, y, sx, sy, z1=EAVE - 0.45, size=0.95, proj=0.13):
    xs = sorted((x - sx * size, x + sx * proj)); ys = sorted((y - sy * size, y + sy * proj))
    (x0, x1), (y0, y1) = xs, ys
    for p0, p1 in (((x1, y1), (x0, y1)), ((x0, y1), (x0, y0)), ((x0, y0), (x1, y0)), ((x1, y0), (x1, y1))):
        f = Frame(p0, p1)
        wall(B, f, rect_pts(0, f.L, 0, z1), (), 'tower', ext=RUST_PROJ)
    box(B, x0, x1, y0, y1, z1 - 0.01, z1, 'stone')


# --- front wing (x 134.2..201.6, n 80..99) ---------------------------------------------------
main_facade(Frame((158.8, 99.0), (134.2, 99.0)), 6)
main_facade(Frame((201.6, 99.0), (177.1, 99.0)), 6)
FW_APEX = EAVE + 9.5 * PITCH
gable_end(Frame((134.2, 99.0), (134.2, 79.9)), FW_APEX)
gable_end(Frame((201.6, 80.3), (201.6, 99.0)), FW_APEX)
for (x, y, sx, sy) in ((134.2, 99.0, -1, 1), (201.6, 99.0, 1, 1), (134.2, 79.9, -1, -1), (201.6, 80.3, 1, -1)):
    corner_pier(x, y, sx, sy)
# short return walls where the front wing projects past the rear wings
for p0, p1 in (((134.2, 79.9), (135.6, 79.9)), ((201.3, 80.3), (201.6, 80.3))):
    f = Frame(p0, p1)
    wall(B, f, rect_pts(0, f.L, 0, BAND_TOP), (), 'banded')
    wall(B, f, rect_pts(0, f.L, BAND_TOP, EAVE), (), 'brick')
# south wall of the front wing, visible above the stack block roof
f = Frame((150.5, 80.0), (186.4, 80.0))
wall(B, f, rect_pts(0, f.L, 15.9, FRIEZE), (), 'brick')
eave_trim(f, 0.0, f.L)
gable_roof(B, 134.2, 201.6, 80.0, 99.0, 'x', EAVE, PITCH, over_eave=0.55, verge0=0.45, verge1=0.45)

# --- entrance pavilion and towers -------------------------------------------------------------
PAV_APEX = 22.5  # measured: gable apex ~22.5 m, rose window centre ~18.65 m
fr = Frame((173.9, 100.6), (162.0, 100.6))
L = fr.L; mid = L / 2
portal = dict(k='arch', u0=mid - 1.5, u1=mid + 1.5, v0=1.5, v1=7.3, fill='door', door_h=3.7, d=1.1, rmat='stone')
pairs = []
for s in (-1, 1):
    for o in (-0.5, 0.5):
        c = mid + s * 3.9 + o
        pairs.append(dict(k='arch', u0=c - 0.34, u1=c + 0.34, v0=3.2, v1=5.6, d=0.25, seg=8))
wall(B, fr, rect_pts(0, L, 0, 7.25), [portal] + pairs, 'banded')
for s in (-1, 1):
    fbox(B, fr, mid + s * 3.9 - 0.95, mid + s * 3.9 + 0.95, 3.02, 3.2, 0.1, 0.0, 'stone')
    column(B, *(fr.P(mid + s * 3.9, 0, 0.05)[:2]), 3.2, 5.6 - 0.34, 0.1)
ORN0, ORN1 = 7.35, 9.1
wall(B, fr, rect_pts(0, L, ORN0, ORN1), (), 'ornament', uvfn=lambda u, v: (u / 2.0, (v - ORN0) / (ORN1 - ORN0)))
fbox(B, fr, -0.05, L + 0.05, 7.22, 7.37, 0.1, 0.0, 'stone')
fbox(B, fr, -0.05, L + 0.05, ORN1, ORN1 + 0.18, 0.12, 0.0, 'stone')
trip = [dict(k='arch', u0=c - 1.0, u1=c + 1.0, v0=9.45, v1=14.45, hood=True, sill=True, d=0.38) for c in (mid - 2.45, mid, mid + 2.45)]
ROSE_V, ROSE_R = 18.65, 0.82
rose = dict(k='circle', uc=mid, vc=ROSE_V, r=ROSE_R, d=0.28, seg=20)
wall(B, fr, [(0, ORN1 + 0.18), (L, ORN1 + 0.18), (L, EAVE), (mid, PAV_APEX), (0, EAVE)], trip + [rose], 'brick')
for c in (mid - 1.225, mid + 1.225):
    column(B, *(fr.P(c, 0, 0.14)[:2]), 9.45, 13.45, 0.16)
# rose window tracery
ring(B, fr, mid, ROSE_V, ROSE_R + 0.01, ROSE_R + 0.24, 0.1, 0.0, seg=20)
for k in range(8):
    t = math.pi * k / 4
    p = fr.P(mid + 0.18 * math.cos(t), ROSE_V + 0.18 * math.sin(t), -0.12)
    q = fr.P(mid + ROSE_R * math.cos(t), ROSE_V + ROSE_R * math.sin(t), -0.12)
    beam(B, p, q, 0.07, 0.07, 'stone')
shape(B, fr, circle_pts(mid, ROSE_V, 0.18, 10), w0=-0.08, w1=-0.28, mat='stone', outer_sides=True)
chevron(B, fr, L, EAVE, PAV_APEX, proj=0.4)
# portal: projecting stone frame with archivolt, colonnettes and pediment
frame_pts = rect_pts(mid - 2.55, mid + 2.55, 1.45, 8.35)
shape(B, fr, frame_pts, [op_poly(portal)], w0=0.6, w1=0.0, mat='stone', outer_sides=True)
ring(B, fr, mid, 7.3 - 1.5, 1.52, 2.05, 0.68, 0.6, seg=12, a1=math.pi)
for s in (-1, 1):
    column(B, *(fr.P(mid + s * 1.78, 0, 0.75)[:2]), 1.5, 5.8, 0.15)
shape(B, fr, [(mid - 2.8, 8.35), (mid + 2.8, 8.35), (mid, 9.25)], w0=0.66, w1=0.0, mat='stone', outer_sides=True)
fbox(B, fr, mid - 2.85, mid + 2.85, 8.22, 8.4, 0.75, 0.0, 'stone')
# pavilion roof (ridge north-south, steep)
gable_roof(B, 162.0, 173.9, 90.5, 100.6, 'y', EAVE, (PAV_APEX - EAVE) / mid, over_eave=0.25, verge1=0.38)

TOWERS = ((158.8, 162.0), (173.9, 177.1))
TY0, TY1, TTOP = 98.4, 101.0, 19.6  # measured: shaft ~19.9, belvedere to ~21.3, spire tip ~23.6-24
for x0, x1 in TOWERS:
    cx, cy = (x0 + x1) / 2, (TY0 + TY1) / 2
    for p0, p1 in (((x1, TY1), (x0, TY1)), ((x0, TY1), (x0, TY0)), ((x0, TY0), (x1, TY0)), ((x1, TY0), (x1, TY1))):
        f = Frame(p0, p1)
        ops = []
        if f.n.y > 0.5:
            ops = [dict(k='arch', u0=f.L / 2 - 0.24, u1=f.L / 2 + 0.24, v0=v0, v1=v1, d=0.22, seg=6) for v0, v1 in ((3.4, 5.4), (11.0, 13.4))]
        wall(B, f, rect_pts(0, f.L, 0, TTOP), ops, 'tower', ext=RUST_PROJ)
    box(B, x0 - 0.18, x1 + 0.18, TY0 - 0.18, TY1 + 0.18, TTOP, TTOP + 0.38, 'stone', bottom=True)
    z0 = TTOP + 0.38
    BELV = z0 + 1.45
    prism(B, ngon(cx, cy, 0.72), z0, BELV, 'dark', top=False)
    for k in range(8):
        a = math.pi / 8 + k * math.pi / 4
        px, py = cx + 1.12 * math.cos(a), cy + 1.12 * math.sin(a)
        prism(B, ngon(px, py, 0.11, 4, math.pi / 4), z0, BELV, 'stone', top=False)
    oct_slab(B, cx, cy, 0, 1.38, BELV, BELV + 0.28)
    pyramid(B, ngon(cx, cy, 1.22), BELV + 0.28, 24.0, 'stone')
    pyramid(B, ngon(cx, cy, 0.14), 23.9, 24.4, 'metal')

# --- octagonal rotunda tower --------------------------------------------------------------------
OC = (AX, 88.0)


def octagon_faces(a, z0, z1, ops_fn, mat='brick'):
    vs = ngon(OC[0], OC[1], a)
    out = []
    for k in range(8):
        f = Frame(vs[k], vs[(k + 1) % 8])
        wall(B, f, rect_pts(0, f.L, z0, z1), ops_fn(f), mat)
        out.append(f)
    return out


faces1 = octagon_faces(7.0, 18.0, 29.85, lambda f: [dict(k='arch', u0=c - 0.42, u1=c + 0.42, v0=25.0, v1=28.3, hood=True, sill=True, seg=8) for c in (f.L / 2 - 1.05, f.L / 2 + 1.05)])
for f in faces1:
    corbel_strip(B, f, (0.15, 29.85), (f.L - 0.15, 29.85), drop=0.48, bay=0.52)
    fbox(B, f, 0.1, f.L - 0.1, 22.3, 22.5, 0.1, 0.0, 'stone')
oct_slab(B, OC[0], OC[1], 6.9, 7.38, 29.85, 30.25)
frustum(B, ngon(OC[0], OC[1], 7.38), 30.25, ngon(OC[0], OC[1], 5.0), 31.05, 'roof')
faces2 = octagon_faces(5.0, 30.6, 34.35, lambda f: [dict(k='arch', u0=c - 0.38, u1=c + 0.38, v0=31.3, v1=33.75, d=0.35, seg=8) for c in (f.L / 2 - 1.12, f.L / 2, f.L / 2 + 1.12)])
for f in faces2:
    corbel_strip(B, f, (0.12, 34.35), (f.L - 0.12, 34.35), drop=0.42, bay=0.5)
    for c in (f.L / 2 - 0.56, f.L / 2 + 0.56):
        column(B, *(f.P(c, 0, 0.1)[:2]), 31.3, 33.75 - 0.38, 0.08, seg=6)
oct_slab(B, OC[0], OC[1], 4.9, 5.35, 34.35, 34.7)
pyr = ngon(OC[0], OC[1], 5.55)
pyramid(B, pyr, 34.7, 38.8, 'roof')
for p in pyr:
    beam(B, (p[0], p[1], 34.75), (OC[0], OC[1], 38.85), 0.2, 0.14, 'roof')
prism(B, ngon(OC[0], OC[1], 0.32), 38.6, 39.05, 'stone')
pyramid(B, ngon(OC[0], OC[1], 0.16), 39.05, 39.9, 'metal')

# --- rear wings ---------------------------------------------------------------------------------
WING_APEX = EAVE + 7.45 * PITCH
# west wing x 135.6..150.5, n 24.8..79.9
side_facade(Frame((135.6, 79.9), (135.6, 24.8)), 14)
gable_end(Frame((135.6, 24.8), (150.5, 24.8)), WING_APEX, triple_w=1.7, gap=2.2, oculus=0.6, arcade=False, win=(9.6, 14.95))
side_facade(Frame((150.5, 24.8), (150.5, 41.5)), 4)
f = Frame((150.5, 41.5), (150.5, 79.9)); wall(B, f, rect_pts(0, f.L, 15.9, FRIEZE), (), 'brick'); eave_trim(f, 0.0, f.L)
corner_pier(135.6, 24.8, -1, -1); corner_pier(150.5, 24.8, 1, -1)
gable_roof(B, 135.6, 150.5, 24.8, 80.0 + 7.45, 'y', EAVE, PITCH, over_eave=0.5, verge0=0.45)
# east wing x 186.4..201.3, n 24.7..80.3 (east entrance at n 72.5, courtyard entrance at n 29)
side_facade(Frame((201.3, 24.7), (201.3, 80.3)), 14, door=(72.5 - 24.7, 'arch'))
gable_end(Frame((186.4, 24.7), (201.3, 24.7)), WING_APEX, triple_w=1.7, gap=2.2, oculus=0.6, arcade=False, win=(9.6, 14.95))
side_facade(Frame((186.4, 41.3), (186.4, 24.7)), 4, door=(41.3 - 29.0, 'rect'))
f = Frame((186.4, 80.0), (186.4, 41.3)); wall(B, f, rect_pts(0, f.L, 15.9, FRIEZE), (), 'brick'); eave_trim(f, 0.0, f.L)
corner_pier(186.4, 24.7, -1, -1); corner_pier(201.3, 24.7, 1, -1)
gable_roof(B, 186.4, 201.3, 24.7, 80.0 + 7.45, 'y', EAVE, PITCH, over_eave=0.5, verge0=0.45)

# --- stack block between the wings (flat roof) ------------------------------------------------
STACK_TOP = 16.0
stack_walls = [((150.5, 41.5), (158.8, 41.5), None), ((158.8, 41.5), (158.8, 48.0), None), ((158.8, 48.0), (177.2, 48.0), None),
               ((177.2, 48.0), (177.2, 41.3), None), ((177.2, 41.3), (186.4, 41.3), 181.6 - 177.2)]
for p0, p1, door_u in stack_walls:
    f = Frame(p0, p1)
    L = f.L
    n = max(1, round((L - 1.2) / 2.6))
    cs = bay_centers(0.6, L - 0.6, n)
    base = []
    for c in cs:
        if door_u is not None and abs(c - door_u) < 1.6:
            continue
        base.append(dict(k='rect', u0=c - 0.45, u1=c + 0.45, v0=1.3, v1=3.3, sill=True))
    if door_u is not None:
        base.append(dict(k='rect', u0=door_u - 1.0, u1=door_u + 1.0, v0=0.02, v1=3.3, fill='door', door_h=2.6, d=0.45))
    wall(B, f, rect_pts(0, L, 0, 4.2), base, 'banded')
    fbox(B, f, -0.05, L + 0.05, 4.2, 4.45, 0.1, 0.0, 'stone')
    wall(B, f, rect_pts(0, L, 4.45, 15.6), [dict(k='rect', u0=c - 0.5, u1=c + 0.5, v0=5.4, v1=14.6, sill=True) for c in cs], 'brick')
    fbox(B, f, -0.2, L + 0.2, 15.6, 15.95, 0.28, 0.0, 'stone')
    wall(B, f, rect_pts(0, L, 15.95, 16.8), (), 'brick')
    fbox(B, f, -0.25, L + 0.25, 16.8, 16.95, 0.08, -0.4, 'stone')
stack_poly = [(150.5, 41.5), (158.8, 41.5), (158.8, 48.0), (177.2, 48.0), (177.2, 41.3), (186.4, 41.3), (186.4, 80.0), (150.5, 80.0)]
for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in stack_poly]]):
    B.oface([(stack_poly[k][0], stack_poly[k][1], STACK_TOP) for k in t], 'flatroof', (0, 0, 1))
# inner face of the parapet
for p0, p1, _ in stack_walls:
    f = Frame(p1, p0)
    shape(B, f, rect_pts(0, f.L, STACK_TOP, 16.8), w0=0.4, mat='brick', ao=0.8)

# ----------------------------------------------------------------------------------------------
# forecourt and promenade
# ----------------------------------------------------------------------------------------------
Z_PAVE = 0.03
G.oface([(128.5, 101.0, Z_PAVE), (208.5, 101.0, Z_PAVE), (208.5, 112.6, Z_PAVE), (128.5, 112.6, Z_PAVE)], 'paving', (0, 0, 1))
G.oface([(158.3, 112.6, Z_PAVE), (177.0, 112.6, Z_PAVE), (177.0, 152.6, Z_PAVE), (158.3, 152.6, Z_PAVE)], 'paving', (0, 0, 1))

# entrance stair: 10 brick risers of 0.15 m from n 108.5 up to the landing at n 103.5 (+1.5 m)
SX0, SX1 = 160.5, 175.4
STEP_BOTTOM, STEP_TOP, LANDING_Z, NSTEPS = 108.5, 103.5, 1.5, 10
run = (STEP_BOTTOM - STEP_TOP) / NSTEPS
for k in range(NSTEPS):
    z1 = LANDING_Z * (k + 1) / NSTEPS
    y_front = STEP_BOTTOM - run * k
    box(G, SX0, SX1, STEP_TOP, y_front, z1 - LANDING_Z / NSTEPS, z1, 'brick')
    box(G, SX0, SX1, y_front - 0.1, y_front, z1 - 0.025, z1 + 0.005, 'stone')
box(G, SX0, SX1, 100.4, STEP_TOP, 0.0, LANDING_Z, 'paving')
# cheek walls with stone coping
for x0, x1 in ((159.9, SX0), (SX1, 176.0)):
    extrude_profile_x(G, [(100.4, 0.0), (108.95, 0.0), (108.95, 0.75), (STEP_TOP, 2.1), (100.4, 2.1)], x0, x1, 'brick')
    beam(G, ((x0 + x1) / 2, 109.0, 0.82), ((x0 + x1) / 2, STEP_TOP, 2.17), 0.75, 0.14, 'stone')
    box(G, x0 - 0.07, x1 + 0.07, 100.4, STEP_TOP, 2.1, 2.24, 'stone', bottom=True)
# handrails
for x in (164.2, 171.7):
    beam(G, (x, 108.7, 0.95), (x, STEP_TOP, LANDING_Z + 0.95), 0.06, 0.06, 'metal')
    beam(G, (x, STEP_TOP, LANDING_Z + 0.95), (x, 102.2, LANDING_Z + 0.95), 0.06, 0.06, 'metal')
    for t in (0.0, 0.33, 0.66, 1.0):
        y = 108.6 + (STEP_TOP - 108.6) * t
        z = LANDING_Z * min(1.0, (STEP_BOTTOM - y) / (STEP_BOTTOM - STEP_TOP))
        beam(G, (x, y, max(0.0, z)), (x, y, z + 0.95), 0.05, 0.05, 'metal')
# hedges along the facade, with a low brick curb
for x0, x1 in ((134.4, 159.9), (176.0, 201.4)):
    extrude_profile_x(G, [(99.0, 0.0), (103.6, 0.0), (103.6, 1.0), (103.25, 1.28), (99.0, 1.28)], x0, x1, 'hedge')
    box(G, x0, x1, 103.6, 103.85, 0.0, 0.32, 'brick')
    box(G, x0, x1, 103.58, 103.87, 0.32, 0.38, 'stone')


def lamp(x, y, toward):
    """Cast-iron lamp post with a shepherd's-crook arm and a lantern."""
    prism(G, ngon(x, y, 0.2, 8), 0.0, 0.55, 'metal')
    prism(G, ngon(x, y, 0.08, 8), 0.55, 4.9, 'metal')
    ax, ay = x + toward[0] * 0.62, y + toward[1] * 0.62
    beam(G, (x, y, 4.75), (ax, ay, 4.75), 0.06, 0.06, 'metal')
    beam(G, (x, y, 4.35), (x + toward[0] * 0.3, y + toward[1] * 0.3, 4.72), 0.04, 0.04, 'metal')
    prism(G, ngon(ax, ay, 0.03, 4), 4.55, 4.75, 'metal', top=False)
    prism(G, ngon(ax, ay, 0.17, 6), 4.12, 4.55, 'lamp', top=False, bottom=True)
    pyramid(G, ngon(ax, ay, 0.22, 6), 4.55, 4.75, 'metal')


for y in (118.0, 132.0, 146.0):
    lamp(158.9, y, (1, 0))
    lamp(176.4, y, (-1, 0))

# ----------------------------------------------------------------------------------------------
# meshes: UVs (per-face planar projection in metres), AO vertex colours, merge, export
# ----------------------------------------------------------------------------------------------
ZV = np.array((0.0, 0.0, 1.0))


def build(acc):
    me = bpy.data.meshes.new(acc.name)
    me.from_pydata(acc.V, [], acc.F)
    names = sorted(set(acc.M))
    for nme in names:
        me.materials.append(MAT[nme])
    idx = {m: i for i, m in enumerate(names)}
    me.polygons.foreach_set('material_index', [idx[m] for m in acc.M])
    V = np.array(acc.V)
    uvs = np.zeros((len(acc.V), 2))
    cols = np.ones((len(acc.V), 4))
    for fi, f in enumerate(acc.F):
        ids = list(f)
        cols[ids, :3] = np.array(acc.AO[fi])[:, None]
        if fi in acc.UV:
            uvs[ids] = np.array(acc.UV[fi])
            continue
        p = V[ids]
        n = np.array(newell([Vector(x) for x in p]))
        n /= np.linalg.norm(n)
        if abs(n[2]) > 0.97:
            u = np.array((1.0, 0.0, 0.0)); v = np.array((0.0, 1.0, 0.0))
        else:
            u = np.cross(ZV, n); u /= np.linalg.norm(u); v = np.cross(n, u)
        tu, tv = TILE.get(acc.M[fi], (2.0, 2.0))
        uvs[ids, 0] = p @ u / tu
        uvs[ids, 1] = p @ v / tv
    # loops were created in vertex order (every face owns its vertices)
    loop_v = np.zeros(len(me.loops), dtype=np.int32)
    me.loops.foreach_get('vertex_index', loop_v)
    uvl = me.uv_layers.new(name='UVMap')
    uvl.data.foreach_set('uv', uvs[loop_v].ravel())
    ca = me.color_attributes.new('AO', 'FLOAT_COLOR', 'CORNER')
    ca.data.foreach_set('color', cols[loop_v].ravel().astype(np.float32))
    me.color_attributes.active_color = ca
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new(acc.name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


objs = [build(B), build(G)]
tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)
print('geometry: %d faces -> %d triangles, %.1fs' % (len(B.F) + len(G.F), tris, time.time() - T_START))


# ----------------------------------------------------------------------------------------------
# ambient occlusion bake: lightmap UVs (TEXCOORD_1) + a Cycles AO atlas exported as the glTF
# occlusionTexture. The game has no GI, so this is what gives the shaded north facade its depth
# (three.js applies aoMap to the hemisphere/ambient light).
# ----------------------------------------------------------------------------------------------
BAKE_AO = globals().get('BAKE_AO', True)
AO_SIZE = globals().get('AO_SIZE', 4096)
AO_SAMPLES = globals().get('AO_SAMPLES', 96)


def bake_ao(objs):
    sc = bpy.context.scene
    vl = bpy.context.view_layer
    # ground plane so the base of the walls picks up contact occlusion
    gme = bpy.data.meshes.new('ao_ground')
    gme.from_pydata([(60, -60, -0.01), (280, -60, -0.01), (280, 220, -0.01), (60, 220, -0.01)], [], [(0, 1, 2, 3)])
    ground = bpy.data.objects.new('ao_ground', gme)
    sc.collection.objects.link(ground)
    for o in objs:
        lm = o.data.uv_layers.new(name='Lightmap')
        o.data.uv_layers['UVMap'].active_render = True
        o.data.uv_layers.active = lm
    for o in sc.objects:
        o.select_set(o in objs)
    vl.objects.active = objs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0015, area_weight=0.0,
                             correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    img = bpy.data.images.new('powell_ao', AO_SIZE, AO_SIZE, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    group = bpy.data.node_groups.get('glTF Material Output') or bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
    if 'Occlusion' not in [i.name for i in group.interface.items_tree]:
        group.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    used = {m for o in objs for m in o.data.materials}
    for m in used:
        nt = m.node_tree
        uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'Lightmap'; uvn.location = (-900, -500)
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = img; tn.location = (-700, -500)
        nt.links.new(uvn.outputs['UV'], tn.inputs['Vector'])
        sep = nt.nodes.new('ShaderNodeSeparateColor'); sep.location = (-450, -500)
        nt.links.new(tn.outputs['Color'], sep.inputs['Color'])
        gn = nt.nodes.new('ShaderNodeGroup'); gn.node_tree = group; gn.location = (-250, -500)
        nt.links.new(sep.outputs['Red'], gn.inputs['Occlusion'])
        nt.nodes.active = tn
    prev_engine = sc.render.engine
    sc.render.engine = 'CYCLES'
    try:
        cp = bpy.context.preferences.addons['cycles'].preferences
        cp.compute_device_type = 'METAL'
        cp.get_devices()
        for dev in cp.devices:
            dev.use = True
        sc.cycles.device = 'GPU'
    except Exception as e:
        print('cycles GPU unavailable, using CPU:', e)
    sc.cycles.samples = AO_SAMPLES
    sc.world.light_settings.distance = 4.0
    bpy.ops.object.bake(type='AO', margin=6, margin_type='EXTEND', target='IMAGE_TEXTURES')
    # light denoise: 3x3 blur inside the islands (the margin already extends edge texels)
    px = np.empty(AO_SIZE * AO_SIZE * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    a = px.reshape(AO_SIZE, AO_SIZE, 4)[..., 0]
    blur = sum(np.roll(np.roll(a, dy, 0), dx, 1) for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9.0
    a = np.clip(0.18 + 0.82 * blur, 0, 1)  # keep some ambient in the deepest recesses
    px4 = np.repeat(a[..., None], 4, axis=2); px4[..., 3] = 1.0
    img.pixels.foreach_set(px4.ravel())
    img.filepath_raw = os.path.join(TEX_DIR, 'powell_ao.png'); img.file_format = 'PNG'; img.save()
    sc.render.engine = prev_engine
    bpy.data.objects.remove(ground)
    print('ao baked %dpx, %.1fs' % (AO_SIZE, time.time() - T_START))


if BAKE_AO:
    bake_ao(objs)

if OUT_GLB:
    for o in bpy.context.scene.objects:
        o.select_set(o in objs)
    os.makedirs(os.path.dirname(os.path.abspath(OUT_GLB)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
        export_image_format='WEBP', export_image_quality=80,
        export_vertex_color=('NONE' if BAKE_AO else 'ACTIVE'), export_all_vertex_colors=False,
        export_materials='EXPORT', export_cameras=False, export_lights=False,
        # Draco: 16-bit positions/UVs keep ~3 mm precision across the site (UVs are world-space metres)
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
        export_draco_position_quantization=16, export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=16)
    print('exported %s (%.2f MB) in %.1fs' % (OUT_GLB, os.path.getsize(OUT_GLB) / 1e6, time.time() - T_START))
