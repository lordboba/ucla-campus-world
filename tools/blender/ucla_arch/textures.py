"""Procedural, tileable textures for the campus Romanesque look (extracted from powell.py).

All generators are pure numpy and return (colour, height) arrays, row 0 at the bottom. The
materials module turns them into Blender images once and caches the PNGs on disk
(tools/blender/.cache/textures/<TEX_VERSION>/), so a building build does not pay for them again.
Bump TEX_VERSION whenever a generator changes.
"""

import numpy as np

TEX_VERSION = 'v1'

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


# ----------------------------------------------------------------------------------------------
# registry: texture set name -> () -> {'color': rgb array, 'normal': rgb array or None}
# ----------------------------------------------------------------------------------------------


def _set(col, hgt=None, nstrength=None, pit=None, w=None, h=None, seed=0):
    out = {'color': col, 'normal': None}
    if nstrength is not None:
        hh = relief(hgt, w, h, seed, pit) if pit is not None else hgt
        out['normal'] = normal_from_height(hh, nstrength)
    return out


def _brick():
    c, h = tex_brick()
    return _set(c, h, 7.0, 0.12, 1024, 512, 13)


def _banded():
    c, h = tex_layers([('brick', 0.15, 2), ('stone', 0.40, 1.0)], 2.0, 1.1, 1024, 576, 21)
    return _set(c, h, 6.0, 0.06, 1024, 576, 23)


def _tower():
    c, h = tex_layers([('brick', 0.40, 6), ('stone', 0.20, 1.0)], 2.0, 1.2, 1024, 624, 25)
    return _set(c, h, 6.0, 0.08, 1024, 624, 27)


def _roof():
    c, h = tex_roof()
    return _set(c, h, 6.0)


def _paving():
    c, h = tex_paving()
    return _set(c, h, 1.5)


def _hedge():
    c, h = tex_hedge()
    return _set(c, h, 8.0)


TEXTURE_SETS = {
    'brick': _brick,
    'banded': _banded,
    'tower': _tower,
    'stone': lambda: _set(tex_stone()[0]),
    'roof': _roof,
    'glass': lambda: _set(tex_glass()),
    'ornament': lambda: _set(tex_ornament()[0]),
    'paving': _paving,
    'hedge': _hedge,
    'door': lambda: _set(tex_door()),
    'flatroof': lambda: _set(tex_flatroof()),
}
