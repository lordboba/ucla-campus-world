"""Building blocks for the seamless floor textures (tools/floors/textures.py).

Everything here is periodic over the tile, so the maps tile with no seam by construction:
  - noise comes from filtered white noise in the Fourier domain (periodic by definition),
  - unit pavers come from a lattice (the bond's repeat vectors) that the tile is a whole multiple of,
  - stones/grains come from points placed in the tile and found with a periodic KD-tree,
  - every blur/derivative wraps (mode='wrap' / np.roll).

Units: the tile is S x S metres sampled at N x N pixels; image row 0 is the top (v = 1 in three.js,
which flips Y on upload), x = column (u), y = row (-v). Heights are in metres; colours are linear RGB.
"""

import math

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree


# ---------------------------------------------------------------------------------------------- noise

def noise(N, feature_px, rng, aniso=(1.0, 1.0)):
    """Periodic gaussian noise with structures about `feature_px` pixels across, zero mean, unit std.

    aniso=(ax, ay) stretches the features along x / y (e.g. (8, 1) for broom streaks along x)."""
    w = rng.standard_normal((N, N)).astype(np.float32)
    f = np.fft.fftfreq(N)
    fy, fx = np.meshgrid(f, f, indexing='ij')
    s = feature_px / 2.0
    filt = np.exp(-((fx * s * aniso[0]) ** 2 + (fy * s * aniso[1]) ** 2) * (2 * math.pi ** 2) / 4)
    out = np.real(np.fft.ifft2(np.fft.fft2(w) * filt)).astype(np.float32)
    out -= out.mean()
    sd = out.std()
    return out / sd if sd > 0 else out


def fbm(N, feature_px, rng, octaves=4, gain=0.5, aniso=(1.0, 1.0)):
    out = np.zeros((N, N), np.float32); amp = 1.0; tot = 0.0; fp = feature_px
    for _ in range(octaves):
        if fp < 1.0:
            break
        out += amp * noise(N, fp, rng, aniso); tot += amp
        amp *= gain; fp /= 2.0
    out /= tot
    return out / out.std()


def blur(a, sigma_px):
    if a.ndim == 3:
        return np.stack([ndimage.gaussian_filter(a[..., c], sigma_px, mode='wrap') for c in range(a.shape[2])], -1)
    return ndimage.gaussian_filter(a, sigma_px, mode='wrap')


# ---------------------------------------------------------------------------------------------- units

def lattice_units(N, S, a, b, units, rot_deg=0.0):
    """Rasterise a lattice of rectangular units (pavers, bricks) over an S-metre tile.

    a, b: the bond's repeat vectors (m) in pattern coordinates; units: rectangles (x0, y0, x1, y1)
    of one lattice cell (pattern coords, m, nominal size incl. half the joint each side);
    rot_deg rotates the pattern on the tile (45 for diagonal herringbone). The tile has to be a
    whole number of repeats along x and y after rotation, which the caller checks (check_period).

    Returns dict:
      d     signed distance (m) to the nearest edge of the unit the pixel lies in (>0 inside; the
            joint is wherever d < joint/2, which the caller applies),
      key   int id per unit, periodic (same unit across the tile edge gets the same id),
      kind  index of the rectangle in `units` (orientation for herringbone/basketweave),
      lu,lv pixel position inside its unit (m, pattern coords, from the unit's centre).
    """
    px = S / N
    c = (np.arange(N, dtype=np.float64) + 0.5) * px
    Y, X = np.meshgrid(c, c, indexing='ij')
    r = math.radians(rot_deg); cr, sr = math.cos(r), math.sin(r)
    U = cr * X + sr * Y; V = -sr * X + cr * Y
    M = np.array([[a[0], b[0]], [a[1], b[1]]], np.float64); Mi = np.linalg.inv(M)
    fi = Mi[0, 0] * U + Mi[0, 1] * V; fj = Mi[1, 0] * U + Mi[1, 1] * V
    i0 = np.floor(fi); j0 = np.floor(fj)
    best = np.full(U.shape, -1e9); cu = np.zeros(U.shape); cv = np.zeros(U.shape)
    kind = np.zeros(U.shape, np.int16)
    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            ou = (i0 + di) * a[0] + (j0 + dj) * b[0]; ov = (i0 + di) * a[1] + (j0 + dj) * b[1]
            lu = U - ou; lv = V - ov
            for k, (x0, y0, x1, y1) in enumerate(units):
                d = np.minimum(np.minimum(lu - x0, x1 - lu), np.minimum(lv - y0, y1 - lv))
                m = d > best
                best[m] = d[m]; kind[m] = k
                cu[m] = (ou + (x0 + x1) / 2)[m]; cv[m] = (ov + (y0 + y1) / 2)[m]
    lu = U - cu; lv = V - cv
    # unit centre back on the tile, wrapped, to a stable integer key (mm grid)
    cx = cr * cu - sr * cv; cy = sr * cu + cr * cv
    Smm = int(round(S * 1000))
    kx = np.mod(np.round(cx * 1000).astype(np.int64), Smm); ky = np.mod(np.round(cy * 1000).astype(np.int64), Smm)
    key = kx * Smm + ky
    _, key = np.unique(key, return_inverse=True)
    return dict(d=best.astype(np.float32), key=key.reshape(N, N), kind=kind,
                lu=lu.astype(np.float32), lv=lv.astype(np.float32))


def per_unit(key, rng, fn):
    """Draw one value per unit with fn(rng, n) and spread it to the pixels."""
    n = int(key.max()) + 1
    return np.asarray(fn(rng, n))[key]


def check_period(S, a, b, rot_deg, tol=1e-6):
    """True if the tile S x S is a whole number of lattice repeats along x and y."""
    r = math.radians(rot_deg); cr, sr = math.cos(r), math.sin(r)
    M = np.array([[a[0], b[0]], [a[1], b[1]]]); Mi = np.linalg.inv(M)
    ok = True
    for (x, y) in ((S, 0.0), (0.0, S)):
        u = cr * x + sr * y; v = -sr * x + cr * y
        ij = Mi @ np.array([u, v])
        ok &= bool(np.all(np.abs(ij - np.round(ij)) < tol))
    return ok


# ---------------------------------------------------------------------------------------------- grains

def scatter(N, S, count, rng):
    """Uniform random points in the tile (m) and a periodic KD-tree over them."""
    p = rng.random((count, 2)) * S
    return p, cKDTree(p, boxsize=S)


def worley(N, S, pts, tree, k=2):
    """Distances (m) from each pixel to the k nearest points (periodic) and the nearest point index."""
    c = (np.arange(N) + 0.5) * S / N
    Y, X = np.meshgrid(c, c, indexing='ij')
    q = np.stack([X.ravel(), Y.ravel()], 1)
    d, i = tree.query(q, k=k)
    return d.reshape(N, N, k).astype(np.float32), i[:, 0].reshape(N, N)


def stones(N, S, rng, density, rmin, rmax, aspect=1.6):
    """Rounded stones (aggregate, gravel) as an exact periodic raster.

    Each stone is an ellipse with random radius/orientation; returns (height bump per pixel in m,
    stone id map with -1 for matrix, stone radius map). Overlaps keep the higher stone."""
    px = S / N
    n = int(density * S * S)
    P = rng.random((n, 2)) * S
    R = rmin + (rmax - rmin) * rng.random(n) ** 2
    A = 1 + (aspect - 1) * rng.random(n)
    TH = rng.random(n) * math.pi
    H = np.full((N, N), -1.0, np.float32); ID = np.full((N, N), -1, np.int32)
    for k in range(n):
        r = R[k] * max(A[k], 1.0)
        rp = int(math.ceil(r / px)) + 1
        cx, cy = P[k] / px - 0.5
        ix = np.arange(int(cx) - rp, int(cx) + rp + 2); iy = np.arange(int(cy) - rp, int(cy) + rp + 2)
        YY, XX = np.meshgrid(iy, ix, indexing='ij')
        dx = (XX - cx) * px; dy = (YY - cy) * px
        c, s = math.cos(TH[k]), math.sin(TH[k])
        u = (c * dx + s * dy) / (R[k] * A[k]); v = (-s * dx + c * dy) / (R[k] / A[k] ** 0.3)
        q = 1 - (u * u + v * v)
        m = q > 0
        if not m.any():
            continue
        h = np.sqrt(np.clip(q, 0, 1)) * R[k] * 0.6
        yy = YY[m] % N; xx = XX[m] % N; hv = h[m]
        upd = hv > H[yy, xx]
        H[yy[upd], xx[upd]] = hv[upd]; ID[yy[upd], xx[upd]] = k
    return H, ID, R


# ---------------------------------------------------------------------------------------------- maps

def normal_map(h, S, strength=1.0):
    """Tangent-space normal (OpenGL / three.js convention: +X = +u, +Y = +v = image up) from height (m)."""
    N = h.shape[0]; px = S / N
    hx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * px) * strength
    hy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * px) * strength   # d/d(row) = -d/dv
    n = np.stack([-hx, hy, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n


def ao_map(h, S, radius_m=(0.01, 0.04), k=40.0):
    """Cavity AO from height: how far a pixel lies below its blurred neighbourhood."""
    N = h.shape[0]; px = S / N
    occ = np.zeros_like(h)
    for r in radius_m:
        occ += np.clip(blur(h, max(r / px, 0.5)) - h, 0, None)
    return np.clip(1 - k * occ, 0.35, 1).astype(np.float32)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def srgb_to_lin(c):
    c = np.asarray(c, np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def hexlin(h):
    """'#rrggbb' (sRGB) -> linear RGB array."""
    return srgb_to_lin(np.array([int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5)], np.float32))


def seam_score(img):
    """Seam check: mean |difference| across the wrap edge, relative to the largest value of the same
    measure over every interior column/row. A pattern whose joints fall on the tile edge scores ~1
    (the edge looks like any joint line); a real seam stands out above every interior line (> 1.3)."""
    a = img.astype(np.float32)
    if a.ndim == 3:
        a = a.mean(-1)
    col = np.abs(np.diff(a, axis=1)).mean(0); row = np.abs(np.diff(a, axis=0)).mean(1)
    wrap_x = np.abs(a[:, 0] - a[:, -1]).mean(); wrap_y = np.abs(a[0] - a[-1]).mean()
    return float(max(wrap_x / max(col.max(), 1e-9), wrap_y / max(row.max(), 1e-9)))
