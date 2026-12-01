"""Outdoor stairs for the game: every flight we can find, fitted to the lidar.

    python tools/floors/stairs.py [--dtm CACHE.npz] [--naip naip_2024.npy] [--dsm campus_dsm.npz]
                                  [--osm-tags osm_steps_tags.json] [--review DIR]

Writes client/public/world/ucla.stairs.json. Inputs (the first three are not in git):
  --dtm       0.5 m ground grid in the game frame from the raw 3DEP lidar (tools/floors/stairs_dtm.py)
  --naip      0.5 m NAIP 2024 RGB+NIR on the same grid (tools/blender/procgen/naip_fetch.py), for NDVI
  --dsm       1 m surface model (highest return; tools/blender/procgen/campus_dsm.py), for low walls
  --osm-tags  Overpass dump of highway=steps tags (step_count, handrail, surface...), default
              data/floors/osm_steps_tags.json (ODbL, fetched 2026-11-30)
plus client/public/world/ucla.json (OSM steps, paths, footprints) and ucla.terrain.json/.bin.

Method (see tools/floors/README.md, "Stairs"):
  1. OSM `steps` ways are chained into stairs through shared ends and short (<= 22 m) connecting
     footways (OSM draws Janss Steps as steps-footway-steps-footway-steps). Branching groups are kept
     as separate stairs.
  2. Each chain is sampled on the 0.5 m lidar ground grid (lateral mean over +-0.5 m, every 0.25 m,
     extended 4 m past both ends). Steep runs (slope > 0.2) are flights; each flight's bottom and top
     are refined by a continuous 3-piece linear fit (walk / flight / walk) with free breakpoints.
     Gentle runs between flights are landings (they may slope; the rise is recorded).
  3. Step count = round(rise / RISER) with RISER = 0.14 m (calibrated on OSM step_count tags);
     riser = rise / count; run = horizontal length / (count - 1) (the flight runs from the first
     riser's foot to the top riser's edge; the top tread is the landing or the walk above). The lidar
     cannot resolve single steps (~6 ground points per m2, tested: no staircase signal on Janss
     Steps); counts come from the rise, or from OSM step_count / RESEARCH.md (PLACES) when known.
     PLACES also sets materials, cheek walls and rails for the flights the research covers.
  4. Width and lateral position from cross-sections: the band whose along-flight slope is at least
     half the flight's, not vegetation (NAIP NDVI) and not inside a building footprint.
  5. Sides (left/right relative to walking up): the ground just outside the band against the stair
     surface: higher -> retaining cheek wall, lower -> drop (guard wall or rail), a building, or a
     0.3-1.5 m object in the surface model with no vegetation -> free-standing cheek wall.
  6. Flights OSM misses (written to `candidates`, not `stairs`: unverified): steep runs on OSM
     footways, and steep (0.3-0.85), paved, open-sky, non-building bands near UCLA buildings away
     from the OSM steps, fitted the same way and kept only if stair-like (rise >= 0.45 m, slope
     0.25-0.75, level walks above and below, lidar returns on >= 60 % of the flight).
"""

import argparse
import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
WORLD = os.path.join(REPO, 'client', 'public', 'world')
PROCGEN = os.environ.get('PROCGEN_DATA', os.path.join(REPO, 'data', 'procgen'))

RISER = 0.14             # target riser (m): median of the 18 OSM step_count-tagged single flights
                         # (rise / count; IQR 0.131-0.150); Janss Steps 0.138, Covel Steps 0.158
STEEP_SEED, STEEP_EXT = 0.22, 0.14
CONNECT_MAX = 22.0       # max connecting footway between two steps ways of one stair
SHIFT = (1.0, -0.5)      # lidar frame = game frame (Blender XY) + SHIFT

DEFAULT_MAT = {'tread': 'stair_tread_concrete', 'riser': 'stair_riser_concrete',
               'nosing': 'stair_nosing_concrete', 'cheek': 'wall_concrete', 'landing': None}
# What we know about particular flights (data/floors/RESEARCH.md, "Stairs"). `match` is an OSM name
# or ('near', building OSM id, metres from its footprint). Keys left out keep the generic value.
#   steps: risers per flight, bottom -> top (only used when the flight count matches)
PLACES = [
    dict(match='Janss Steps', basis='sourced',
         materials={'tread': 'brick_historic', 'riser': 'brick_historic', 'nosing': 'brick_historic',
                    'cheek': 'cast_stone', 'landing': 'concrete_banded'},
         steps=[33, 27, 27], cheekWalls='both',
         rails={'sides': 'none', 'basis': 'no handrails in 2004-2012 photos (RESEARCH.md)'},
         note='87 steps in 3 flights, 33 + 27 + 27 (UCLA Newsroom; order inferred, matches the lidar '
              'rises at 0.137-0.140 m per riser); brick treads, risers and nosings; sloped buff cast-stone '
              'cheek walls ending in pedestals at each landing; landings concrete with brick bands '
              '(RESEARCH.md)'),
    dict(match='Covel Steps', basis='inferred',
         materials={'cheek': 'wall_concrete'}, steps=[23, 23],
         rails={'sides': 'both', 'centre': True, 'basis': 'photos: steel pipe rails at both sides and centre (RESEARCH.md)'},
         note='Covel Commons "Awkward Steps": long concrete flights with very deep treads (lidar run ~0.8 m); '
              'smooth buff plaster cheek walls (RESEARCH.md). OSM step_count=46 sits on one of the two ways, '
              'read as the total (riser 0.158 m)'),
    dict(match=('osm', 'way/810616295'), basis='inferred',            # Powell Library north entry
         materials={'tread': 'brick_historic', 'riser': 'brick_historic', 'nosing': 'brick_historic',
                    'cheek': 'wall_brick'},
         rails={'sides': 'both', 'intermediate': 'likely', 'basis': 'inferred (RESEARCH.md)'},
         note='Powell Library entry: brick steps (OSM surface=paving_stones), brick cheek blocks with '
              'cast-stone caps (RESEARCH.md says ~6-7 risers; the lidar rise of 1.4 m gives 9-10)'),
    dict(match=('near', 'way/422876632', 6.0), basis='inferred', maxRise=1.0,   # Royce Hall arcade
         materials={'tread': 'cast_stone', 'riser': 'cast_stone', 'nosing': 'cast_stone'},
         note='Royce Hall arcade: short cast-stone steps at level changes (RESEARCH.md)'),
    dict(match=('near', 'way/422876660', 15.0), basis='inferred',      # Engineering V
         materials={'tread': 'concrete_banded', 'nosing': 'concrete_banded', 'cheek': 'wall_brick'},
         rails={'sides': 'both', 'intermediate': 'several lanes', 'basis': 'photos: black steel pipe rails in lanes (RESEARCH.md)'},
         note='Engineering V/VI stepped walk: buff concrete treads with double brick bands, brick cheek/'
              'planter walls with precast caps (RESEARCH.md)'),
    dict(match=('near', 'way/184444681', 15.0), basis='inferred',      # Engineering VI
         materials={'tread': 'concrete_banded', 'nosing': 'concrete_banded', 'cheek': 'wall_brick'},
         rails={'sides': 'both', 'intermediate': 'several lanes', 'basis': 'photos: black steel pipe rails in lanes (RESEARCH.md)'},
         note='Engineering V/VI stepped walk (RESEARCH.md)'),
    dict(match=('near', 'way/422876643', 25.0), basis='inferred',      # Sproul Landing
         materials={'cheek': 'wall_brick'},
         rails={'sides': 'both', 'centre': True, 'basis': 'photos: pipe rails at sides and centre (RESEARCH.md)'},
         note='Sproul Landing: concrete stairs, brick planter cheek walls (RESEARCH.md)'),
    dict(match=('near', 'way/422876581', 25.0), basis='inferred',      # Kerckhoff Hall
         materials={'cheek': 'wall_concrete'},
         note='Kerckhoff: concrete steps down the lawn slope, low concrete cheeks (RESEARCH.md)'),
    dict(match='Bruin Walk', basis='inferred', materials={},
         note='Bruin Walk (1984 rebuild added steps and ramps): broad concrete flights with metal rails (RESEARCH.md)'),
]
RAIL_NOTE = ('UCLA rails: round tube 1.5-1.9 in OD, dark bronze/black ("UCLA CEY Brown"); exterior stairs '
             'risers 4-7 in, treads >= 11 in (RESEARCH.md)')


def r2(v):
    return None if v is None else round(float(v), 2)


def pts2(a):
    return [[r2(p[0]), r2(p[1])] for p in a]


# ----------------------------------------------------------------------------------------- inputs

class Grid:
    """A raster over the game frame: row j at z0 + (j + 0.5) * cell, column i at x0 + (i + 0.5) * cell."""

    def __init__(self, a, x0, z0, cell):
        self.a, self.x0, self.z0, self.cell = a, x0, z0, cell

    def rc(self, x, z):
        return (np.asarray(z) - self.z0) / self.cell - 0.5, (np.asarray(x) - self.x0) / self.cell - 0.5

    def sample(self, x, z, order=1):
        r, c = self.rc(x, z)
        return ndimage.map_coordinates(self.a, [np.atleast_1d(r), np.atleast_1d(c)], order=order, mode='nearest')


def nconv_fill(a, known):
    out = np.where(known, a, 0.0).astype(np.float32)
    v = out.copy(); w = known.astype(np.float32); todo = ~known
    for s in (1, 2, 4, 8, 16, 32, 64):
        sv = ndimage.gaussian_filter(v, s, mode='nearest'); sw = ndimage.gaussian_filter(w, s, mode='nearest')
        ok = todo & (sw > 0.05)
        out[ok] = sv[ok] / sw[ok]
        todo &= ~ok
        if not todo.any():
            break
    return out


class GameTerrain:
    """The game's 3 m terrain (client/src/world/terrain.ts heightAt: triangles split along (i,j)-(i+1,j+1))."""

    def __init__(self):
        self.m = json.load(open(os.path.join(WORLD, 'ucla.terrain.json')))
        raw = np.fromfile(os.path.join(WORLD, self.m['file']), dtype='<i2')
        self.h = raw.reshape(self.m['nz'], self.m['nx']).astype(np.float64) * self.m['scale']

    def at(self, x, z):
        m = self.m; c = m['cell']
        fx = min(max((x - m['x0']) / c, 0), m['nx'] - 1); fz = min(max((z - m['z0']) / c, 0), m['nz'] - 1)
        i = min(int(fx), m['nx'] - 2); j = min(int(fz), m['nz'] - 2)
        u, v = fx - i, fz - j
        h = self.h
        h00, h10, h01, h11 = h[j, i], h[j, i + 1], h[j + 1, i], h[j + 1, i + 1]
        if u >= v:
            return h00 + u * (h10 - h00) + v * (h11 - h10)
        return h00 + v * (h01 - h00) + u * (h11 - h01)


def load(a):
    Z = json.load(open(os.path.join(WORLD, 'ucla.json')))
    tm = json.load(open(os.path.join(WORLD, 'ucla.terrain.json')))
    d = np.load(a.dtm)
    x0, z0, cell = float(d['x0']), float(d['z0']), float(d['cell'])
    mean = d['mean']; cnt = d['count']
    known = np.isfinite(mean)
    H = nconv_fill(np.where(known, mean, 0), known)
    Hs = ndimage.gaussian_filter(H, 0.7)
    # buildings (exclude open roofs/carports: steps under them are outdoor)
    img = Image.new('L', (mean.shape[1], mean.shape[0]), 0); dr = ImageDraw.Draw(img)
    for b in Z['buildings']:
        if b['kind'] in ('roof', 'carport') or len(b['footprint']) < 3:
            continue
        dr.polygon([((p[0] - x0) / cell, (p[1] - z0) / cell) for p in b['footprint']], fill=1)
        for hole in b.get('holes') or []:
            if len(hole) >= 3:
                dr.polygon([((p[0] - x0) / cell, (p[1] - z0) / cell) for p in hole], fill=0)
    bld = np.asarray(img, bool)
    nm = json.load(open(a.naip.replace('.npy', '.json')))
    assert abs(nm['x0'] - x0) < 1e-6 and abs(nm['z0'] - z0) < 1e-6 and abs(nm['res'] - cell) < 1e-6
    naip = np.load(a.naip, mmap_mode='r')
    r = naip[..., 0].astype(np.float32); nir = naip[..., 3].astype(np.float32)
    ndvi = (nir - r) / np.maximum(nir + r, 1)
    # 1 m surface model (lidar frame) resampled to the grid: height of objects above the ground
    obj = None
    if a.dsm and os.path.exists(a.dsm):
        ds = np.load(a.dsm)
        xs = x0 + (np.arange(mean.shape[1]) + 0.5) * cell; zs = z0 + (np.arange(mean.shape[0]) + 0.5) * cell
        rr = (-zs + SHIFT[1]) - float(ds['y0']) - 0.5; cc = xs + SHIFT[0] - float(ds['x0']) - 0.5
        RR, CC = np.meshgrid(rr, cc, indexing='ij')
        dsm = ndimage.map_coordinates(ds['dsm'], [RR, CC], order=1).astype(np.float32)
        obj = dsm - Hs
    tags = {}
    if a.osm_tags and os.path.exists(a.osm_tags):
        for e in json.load(open(a.osm_tags)).get('elements', []):
            tags['way/%d' % e['id']] = e.get('tags', {})
    return dict(Z=Z, h0=tm['h0'], H=Grid(Hs, x0, z0, cell), Hraw=mean, cnt=cnt, bld=Grid(bld, x0, z0, cell),
                ndvi=Grid(ndvi, x0, z0, cell), obj=None if obj is None else Grid(obj, x0, z0, cell),
                terrain=GameTerrain(), tags=tags)


# ------------------------------------------------------------------------------------------ chains

def plen(P):
    return sum(math.dist(a, b) for a, b in zip(P, P[1:]))


def chains(Z):
    """Steps ways chained through shared ends and short connecting ways -> list of (polyline, labels, ways)."""
    steps = [p for p in Z['paths'] if p['kind'] == 'steps' and len(p['points']) >= 2]
    key = lambda p: (round(p[0], 1), round(p[1], 1))
    ends = {}
    for k, s in enumerate(steps):
        for e in (key(s['points'][0]), key(s['points'][-1])):
            ends.setdefault(e, []).append(('s', k))
    conns = []
    for p in Z['paths']:
        if p['kind'] == 'steps' or len(p['points']) < 2:
            continue
        a, b = key(p['points'][0]), key(p['points'][-1])
        if a in ends and b in ends and a != b and plen(p['points']) <= CONNECT_MAX:
            conns.append(p)
    for c, p in enumerate(conns):
        for e in (key(p['points'][0]), key(p['points'][-1])):
            ends[e].append(('c', c))
    # union-find over steps ways
    par = list(range(len(steps)))

    def f(i):
        while par[i] != i:
            par[i] = par[par[i]]; i = par[i]
        return i
    for e, lst in ends.items():
        ss = [k for t, k in lst if t == 's']
        for k in ss[1:]:
            par[f(k)] = f(ss[0])
    for p in conns:
        sa = [k for t, k in ends[key(p['points'][0])] if t == 's']
        sb = [k for t, k in ends[key(p['points'][-1])] if t == 's']
        if sa and sb:
            par[f(sa[0])] = f(sb[0])
    groups = {}
    for k in range(len(steps)):
        groups.setdefault(f(k), []).append(k)
    out = []
    for g in groups.values():
        # edges of this group: its steps ways + connectors joining two of its ends
        gends = set()
        for k in g:
            gends |= {key(steps[k]['points'][0]), key(steps[k]['points'][-1])}
        edges = [('s', steps[k]) for k in g]
        edges += [('c', p) for p in conns if key(p['points'][0]) in gends and key(p['points'][-1]) in gends]
        deg = {}
        for _, w in edges:
            for e in (key(w['points'][0]), key(w['points'][-1])):
                deg[e] = deg.get(e, 0) + 1
        simple = all(v <= 2 for v in deg.values()) and sum(1 for v in deg.values() if v == 1) == 2
        if not simple or len(edges) == 1:
            for t, w in edges:
                if t == 's':
                    out.append((w['points'], ['s'] * (len(w['points']) - 1), [w]))
            continue
        # walk the path from one end
        start = next(e for e, v in deg.items() if v == 1)
        left = list(edges); P = [list(start)]; lab = []; ways = []; cur = start
        while left:
            for i, (t, w) in enumerate(left):
                a, b = key(w['points'][0]), key(w['points'][-1])
                if cur in (a, b):
                    pts = w['points'] if a == cur else w['points'][::-1]
                    P += [list(p) for p in pts[1:]]; lab += [t] * (len(pts) - 1)
                    if t == 's':
                        ways.append(w)
                    cur = key(pts[-1]); left.pop(i)
                    break
            else:
                break
        out.append((P, lab, ways))
    return out


# --------------------------------------------------------------------------------------- profiles

def resample(P, ds=0.25, ext=4.0):
    """Points every ds along polyline P extended by ext at both ends: (s, xy, tangent)."""
    P = np.asarray(P, float)
    d0 = P[0] - P[1]; d0 /= np.linalg.norm(d0) or 1
    d1 = P[-1] - P[-2]; d1 /= np.linalg.norm(d1) or 1
    Q = np.vstack([P[0] + d0 * ext, P, P[-1] + d1 * ext])
    seg = np.linalg.norm(np.diff(Q, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    s = np.arange(0, cum[-1] + 1e-9, ds)
    x = np.interp(s, cum, Q[:, 0]); z = np.interp(s, cum, Q[:, 1])
    tx = np.gradient(x); tz = np.gradient(z); n = np.hypot(tx, tz); n[n == 0] = 1
    return s - ext, np.stack([x, z], 1), np.stack([tx / n, tz / n], 1)


def profile(D, xy, t, half=0.5):
    """Lateral mean height across +-half m of the line."""
    nx, nz = -t[:, 1], t[:, 0]     # right of walking direction (see conventions)
    acc = 0
    offs = np.linspace(-half, half, 5)
    for o in offs:
        acc = acc + D['H'].sample(xy[:, 0] + nx * o, xy[:, 1] + nz * o)
    return acc / len(offs)


def local_slope(s, h, win=1.0):
    k = max(2, int(round(win / (s[1] - s[0]))))
    out = np.zeros_like(h)
    for i in range(len(h)):
        a, b = max(0, i - k // 2), min(len(h), i + k // 2 + 1)
        A = np.vstack([s[a:b], np.ones(b - a)]).T
        out[i] = np.linalg.lstsq(A, h[a:b], rcond=None)[0][0]
    return out


def steep_runs(s, sl, sign):
    """Hysteresis runs where sign*slope is steep: list of (i0, i1)."""
    v = sign * sl
    runs = []; i = 0; n = len(v)
    while i < n:
        if v[i] > STEEP_SEED:
            a = i
            while a > 0 and v[a - 1] > STEEP_EXT:
                a -= 1
            b = i
            while b < n - 1 and v[b + 1] > STEEP_EXT:
                b += 1
            runs.append([a, b]); i = b + 1
        else:
            i += 1
    merged = []
    for r in runs:
        if merged and s[r[0]] - s[merged[-1][1]] < 0.6:
            merged[-1][1] = r[1]
        else:
            merged.append(r)
    return merged


def hinge_fit(s, h, a, b, lo, hi):
    """Continuous walk-flight-walk fit on s in [lo, hi]; breakpoints searched near (a, b)."""
    m = (s >= lo) & (s <= hi)
    S, Hh = s[m], h[m]
    best = None
    for A in np.arange(max(lo, a - 1.5), a + 1.51, 0.125):
        for B in np.arange(max(A + 0.25, b - 1.5), min(hi, b + 1.5) + 1e-9, 0.125):
            X = np.vstack([np.ones_like(S), np.minimum(S, A) - A, np.clip(S, A, B) - A, np.maximum(S, B) - B]).T
            c, *_ = np.linalg.lstsq(X, Hh, rcond=None)
            r = Hh - X @ c
            e = float(r @ r)
            if best is None or e < best[0]:
                best = (e, A, B, c)
    e, A, B, c = best
    hA = c[0]; hB = c[0] + c[2] * (B - A)
    rms = math.sqrt(e / max(1, m.sum()))
    return A, B, hA, hB, rms, c


def point_at(s, xy, v):
    return np.array([np.interp(v, s, xy[:, 0]), np.interp(v, s, xy[:, 1])])


def line_between(s, xy, a, b):
    """The (resampled) centreline between s=a and s=b, simplified to its corners."""
    m = (s > a) & (s < b)
    pts = [point_at(s, xy, a)] + list(xy[m]) + [point_at(s, xy, b)]
    out = [pts[0]]
    for p, q in zip(pts[1:-1], pts[2:]):
        u = p - out[-1]; w = q - p
        if np.linalg.norm(u) > 1e-6 and np.linalg.norm(w) > 1e-6:
            c = (u @ w) / (np.linalg.norm(u) * np.linalg.norm(w))
            if c < 0.998:
                out.append(p)
    out.append(pts[-1])
    return np.array(out)


# --------------------------------------------------------------------------------- cross sections

def cross(D, line, slope_flight, hb, ht):
    """Width, lateral offset and side conditions of a flight with centreline `line` (bottom->top)."""
    L = plen(line)
    seg = np.linalg.norm(np.diff(line, axis=0), axis=1); cum = np.concatenate([[0], np.cumsum(seg)])
    st = np.arange(min(0.4, L / 2), max(L - 0.4, L / 2) + 1e-9, 0.5) if L > 0.8 else np.array([L / 2])
    lat = np.arange(-30, 30.01, 0.25)
    ls, rs, sides = [], [], {'L': [], 'R': []}
    for v in st:
        k = min(np.searchsorted(cum, v, side='right') - 1, len(line) - 2)
        t = line[k + 1] - line[k]; t = t / (np.linalg.norm(t) or 1)
        p = line[k] + t * (v - cum[k])
        n = np.array([-t[1], t[0]])       # right of walking up
        X = p[0] + n[0] * lat; Zz = p[1] + n[1] * lat
        # along-flight slope from the grid at +-0.5 m
        hp = D['H'].sample(X + t[0] * 0.5, Zz + t[1] * 0.5); hm = D['H'].sample(X - t[0] * 0.5, Zz - t[1] * 0.5)
        g = (hp - hm) / 1.0
        ok = (g > 0.5 * slope_flight) & (D['ndvi'].sample(X, Zz) < 0.2) & (D['bld'].sample(X, Zz, order=0) < 0.5)
        i0 = int(np.argmin(np.abs(lat)))
        cand = np.where(ok)[0]
        if len(cand) == 0:
            continue
        j = cand[np.argmin(np.abs(cand - i0))]
        if abs(lat[j]) > 3.0:
            continue
        a = j
        while a > 0 and ok[a - 1]:
            a -= 1
        b = j
        while b < len(lat) - 1 and ok[b + 1]:
            b += 1
        ls.append(lat[a] - 0.125); rs.append(lat[b] + 0.125)
        hs = hb + (ht - hb) * v / L        # stair surface (mean line) here
        for side, l in (('L', lat[a] - 0.125 - 0.9), ('R', lat[b] + 0.125 + 0.9)):
            x, z = p[0] + n[0] * l, p[1] + n[1] * l
            sides[side].append((float(D['H'].sample(x, z)[0]) - hs,
                                float(D['bld'].sample(x, z, order=0)[0]) > 0.5,
                                None if D['obj'] is None else float(D['obj'].sample(x, z)[0]),
                                float(D['ndvi'].sample(x, z)[0])))
    if not ls:
        return None
    l0, l1 = float(np.median(ls)), float(np.median(rs))
    out = {'width': l1 - l0, 'offset': (l0 + l1) / 2, 'stations': len(ls), 'sides': {}}
    for side, lst in sides.items():
        dh = float(np.median([q[0] for q in lst]))
        bfrac = np.mean([q[1] for q in lst])
        objs = [q[2] for q in lst if q[2] is not None and q[3] < 0.15]
        kind = 'none'
        if bfrac > 0.5:
            kind = 'building'
        elif dh > 0.35:
            kind = 'retaining'
        elif dh < -0.35:
            kind = 'drop'
        elif objs and 0.3 < float(np.median(objs)) < 1.6:
            kind = 'wall'
        out['sides']['left' if side == 'L' else 'right'] = {'kind': kind, 'dh': r2(dh)}
    return out


# ----------------------------------------------------------------------------------------- fitting

def fit_chain(D, P, lab, ways, source, notes0=()):
    s, xy, t = resample(P)
    h = profile(D, xy, t)
    if h[-1] < h[0]:                      # orient bottom -> top
        P = P[::-1]; lab = lab[::-1]
        s, xy, t = resample(P)
        h = profile(D, xy, t)
    total = plen(P)
    sl = local_slope(s, h)
    runs = steep_runs(s, sl, 1)
    # keep runs that touch the drawn line (s in [-1.5, total+1.5])
    runs = [r for r in runs if s[r[1]] > -1.5 and s[r[0]] < total + 1.5]
    flights = []; walls = []
    for k, (i0, i1) in enumerate(runs):
        lo = s[runs[k - 1][1]] if k > 0 else s[0]
        hi = s[runs[k + 1][0]] if k + 1 < len(runs) else s[-1]
        lo = max(lo, s[i0] - 3.0); hi = min(hi, s[i1] + 3.0)
        A, B, hA, hB, rms, c = hinge_fit(s, h, s[i0], s[i1], lo, hi)
        rise = hB - hA
        if rise < 0.12 or B - A < 0.2:
            continue
        if rise / (B - A) > 1.0:
            walls.append('%.1f m rise in %.1f m at s=%.1f' % (rise, B - A, A))   # a wall or building edge
            continue
        flights.append(dict(a=A, b=B, hA=hA, hB=hB, rms=rms, below=c[1], above=c[3]))
    notes = list(notes0)
    if walls:
        notes.append('ignored wall-like jumps along the line (steeper than 45 deg): ' + '; '.join(walls))
    conf = 'high'
    if not flights:
        # nothing steep: a step or two below the lidar's resolution, or not outdoor ground
        ha = float(np.median(h[(s >= -1.5) & (s <= -0.25)])) if np.any((s >= -1.5) & (s <= -0.25)) else h[0]
        hb = float(np.median(h[(s >= total + 0.25) & (s <= total + 1.5)])) if np.any(s >= total + 0.25) else h[-1]
        rise = hb - ha
        if rise < 0.1:
            return None, 'flat in lidar (rise %.2f m over the drawn steps)' % rise
        flights.append(dict(a=0.0, b=total, hA=ha, hB=hb, rms=None, below=None, above=None))
        notes.append('no steep run resolved; flight = OSM extent, rise from the walks either side')
        conf = 'low'
    # flights -> geometry
    F = []
    for f in flights:
        rise = f['hB'] - f['hA']
        n = max(1, int(round(rise / RISER)))
        line = line_between(s, xy, f['a'], f['b'])
        L = plen(line)
        slope = rise / max(L, 0.05)
        cr = cross(D, line, slope, f['hA'], f['hB']) if L > 0.3 else None
        width = 2.5; off = 0.0; sides = {'left': {'kind': 'unknown', 'dh': None}, 'right': {'kind': 'unknown', 'dh': None}}
        if cr and cr['width'] >= 0.75:
            width = min(max(cr['width'], 1.0), 60.0); sides = cr['sides']
            off = cr['offset'] if abs(cr['offset']) < max(1.5, width / 2) else 0.0
        else:
            notes.append('width not measurable at s=%.1f; OSM default 2.5 m' % f['a'])
            conf = 'low' if conf != 'high' else 'medium'
        if off:
            # shift the flight sideways onto the measured band
            seg = np.diff(line, axis=0); tt = seg / np.maximum(np.linalg.norm(seg, axis=1, keepdims=True), 1e-9)
            nn = np.vstack([np.array([-tt[0, 1], tt[0, 0]]), np.stack([-tt[:, 1], tt[:, 0]], 1)])
            line = line + nn * off
        F.append(dict(line=line, a=f['a'], b=f['b'], hA=f['hA'], hB=f['hB'], rise=rise, n=n, L=L,
                      width=width, off=off, sides=sides, rms=f['rms'], below=f['below'], above=f['above'],
                      cover=coverage(D, line, width)))
    return F, (s, h, P, notes, conf)


def coverage(D, line, width):
    """Fraction of the flight's 0.5 m cells that hold lidar ground returns (not interpolated)."""
    s, xy, t = resample(line, 0.5, 0.0)
    nx, nz = -t[:, 1], t[:, 0]
    G = D['H']; hit = []
    for o in np.arange(-width / 2 + 0.25, width / 2, 0.5):
        r, c = G.rc(xy[:, 0] + nx * o, xy[:, 1] + nz * o)
        r = np.clip(r.astype(int), 0, G.a.shape[0] - 1); c = np.clip(c.astype(int), 0, G.a.shape[1] - 1)
        hit.append(D['cnt'][r, c] > 0)
    return float(np.mean(np.concatenate(hit))) if hit else 0.0


def side_summary(F):
    kinds = {'left': [], 'right': []}
    for f in F:
        for k in kinds:
            kinds[k].append(f['sides'][k]['kind'])
    out = {}
    for k, v in kinds.items():
        vals = [x for x in v if x != 'unknown']
        out[k] = max(set(vals), key=vals.count) if vals else 'unknown'
    walls = {k for k, v in out.items() if v in ('retaining', 'wall')}
    cheek = 'both' if walls == {'left', 'right'} else (walls.pop() if len(walls) == 1 else 'none')
    return cheek, out


def find_place(D, name, C, rise, osm_ids=()):
    """The PLACES entry for a stair: by OSM name, or near a building (optionally only up to maxRise,
    and only on one side of the building's centroid: N = smaller z)."""
    from shapely.geometry import LineString, Polygon
    line = LineString(C) if len(C) > 1 else None
    for p in PLACES:
        m = p['match']
        if isinstance(m, str):
            if name == m:
                return p
        elif m[0] == 'osm':
            if m[1] in osm_ids:
                return p
        elif line is not None and name is None:
            b = next((b for b in D['Z']['buildings'] if b['id'] == m[1]), None)
            if not b or Polygon(b['footprint']).exterior.distance(line) > m[2]:
                continue
            if rise > p.get('maxRise', 1e9):
                continue
            mz = float(np.mean([q[1] for q in C]))
            if p.get('side') == 'N' and mz >= b['centroid'][1]:
                continue
            return p
    return None


def build_entry(D, idx, F, fitinfo, ways, source, name=None):
    s, h, P, notes, conf = fitinfo
    h0 = D['h0']
    flights = []; landings = []; centre = []
    tot = 0
    for k, f in enumerate(F):
        line = f['line']
        tb = D['terrain'].at(*line[0]); tt = D['terrain'].at(*line[-1])
        run = f['L'] / (f['n'] - 1) if f['n'] > 1 else None
        flights.append({'line': pts2(line), 'bottomY': r2(f['hA'] - h0), 'topY': r2(f['hB'] - h0),
                        'rise': r2(f['rise']), 'steps': f['n'], 'riser': r2(f['rise'] / f['n']),
                        'run': r2(run), 'length': r2(f['L']), 'width': r2(f['width']),
                        'terrainBottomY': r2(tb), 'terrainTopY': r2(tt),
                        'sides': f['sides'], 'fitRms': r2(f['rms']), 'lidarCover': r2(f['cover'])})
        if k > 0:
            p = F[k - 1]
            depth = math.dist(p['line'][-1], line[0])
            ld = {'after': k - 1, 'from': pts2([p['line'][-1]])[0], 'to': pts2([line[0]])[0],
                  'depth': r2(depth), 'y0': r2(p['hB'] - h0), 'y1': r2(f['hA'] - h0),
                  'grade': r2((f['hA'] - p['hB']) / depth) if depth > 0.05 else 0.0}
            lr = f['hA'] - p['hB']
            if abs(lr) >= 0.3 and depth > 0.05 and abs(lr) / depth > 0.04:
                # rises like a walk too steep to be flat: a sloped landing or widely spaced steps
                ld['possibleSteps'] = int(round(abs(lr) / RISER))
            landings.append(ld)
        centre += [list(q) for q in line]
        tot += f['n']
    # merge duplicate joints in the centreline
    C = [centre[0]]
    for q in centre[1:]:
        if math.dist(q, C[-1]) > 0.01:
            C.append(q)
    cov = min(f['cover'] for f in F)
    if cov < 0.3:
        notes.append('few lidar ground returns on it (%.0f %% of cells): covered, indoor or under a deck; '
                     'heights interpolated from the ground around it, step count unreliable' % (100 * cov))
        conf = 'low'
    for k, fl in enumerate(flights):
        if fl['run'] is not None and fl['run'] < 0.25:
            notes.append('flight %d: run %.2f m is too short for a stair; the lidar may have merged a wall '
                         'into it' % (k, fl['run']))
            conf = 'medium' if conf == 'high' else conf
        if fl['run'] is not None and fl['run'] > 1.2:
            notes.append('flight %d: run %.2f m: a stepped ramp, or flights the lidar merged' % (k, fl['run']))
    mis = max(max(abs(f['bottomY'] - f['terrainBottomY']), abs(f['topY'] - f['terrainTopY'])) for f in flights)
    if mis > 0.75:
        notes.append('game terrain differs from the lidar by up to %.1f m at the flight ends (3 m smoothing of '
                     'steep ground, a building pad, or a deck/podium the stair climbs onto)' % mis)
    cheek, sides = side_summary(F)
    tags = {}
    for w in ways:
        tags.update({k: v for k, v in D['tags'].get(w['id'], {}).items() if k != 'highway'})
    mats, mconf = dict(DEFAULT_MAT), 'default'
    surf = tags.get('surface')
    if surf in ('paving_stones', 'sett', 'bricks'):
        mats.update(tread='brick_running', riser='brick_running', nosing='brick_running')
        mconf = 'osm surface=%s (brick assumed: UCLA unit-paved steps are brick)' % surf
    elif surf == 'concrete':
        mconf = 'osm surface=concrete'
    elif surf in ('compacted', 'unpaved', 'dirt', 'wood'):
        notes.append('OSM surface=%s: an informal/landscape stair; concrete materials are a placeholder' % surf)
    place = find_place(D, name, C, F[-1]['hB'] - F[0]['hA'], [w['id'] for w in ways])
    if place:
        mats.update(place['materials']); mconf = place['basis']
    width = float(np.median([f['width'] for f in F]))
    sc = tags.get('step_count')
    if sc and sc.isdigit() and len(F) == 1:
        n_osm = int(sc)
        r = F[0]['rise'] / n_osm
        if 0.09 <= r <= 0.2:
            flights[0].update(steps=n_osm, riser=r2(r), run=r2(F[0]['L'] / (n_osm - 1)) if n_osm > 1 else None)
            notes.append('step count from OSM step_count=%d' % n_osm)
            tot = n_osm
        else:
            notes.append('OSM step_count=%s inconsistent with lidar rise %.2f m; kept rise/%.3f' % (sc, F[0]['rise'], RISER))
    if place and place.get('steps') and len(place['steps']) == len(F):
        for f, fl, n in zip(F, flights, place['steps']):
            fl.update(steps=n, riser=r2(f['rise'] / n), run=r2(f['L'] / (n - 1)) if n > 1 else None)
        tot = sum(place['steps'])
        notes.append('step counts per flight from RESEARCH.md')
    hr = tags.get('handrail')
    if hr in ('yes', 'no'):
        rails = {'sides': 'both' if hr == 'yes' else 'none', 'basis': 'OSM handrail=%s' % hr}
    elif any(tags.get('handrail:' + k) == 'yes' for k in ('left', 'right', 'center')):
        rails = {'sides': ','.join(k for k in ('left', 'right', 'center') if tags.get('handrail:' + k) == 'yes'),
                 'basis': 'OSM handrail:*'}
    else:
        rails = {'sides': 'both' if tot >= 2 else 'none',
                 'basis': 'inferred (CBC requires handrails both sides at 2+ risers; wide flights may '
                          'also have intermediate rails, not detectable in lidar)'}
    if width > 6 and 'OSM' not in rails['basis']:
        rails['intermediate'] = 'likely'
    if place and place.get('rails'):
        rails = dict(place['rails'])
    if place:
        notes.append(place['note'])
    if place and place.get('cheekWalls'):
        cheek = place['cheekWalls']
    e = {
        'id': 'st%03d' % idx if idx < 9000 else 'tmp%d' % idx, 'source': source, 'osm': [w['id'] for w in ways],
        'name': name, 'centreline': pts2(C), 'width': r2(width),
        'bottomY': flights[0]['bottomY'], 'topY': flights[-1]['topY'],
        'terrainBottomY': flights[0]['terrainBottomY'], 'terrainTopY': flights[-1]['terrainTopY'],
        'rise': r2(F[-1]['hB'] - F[0]['hA']), 'steps': tot,
        'riser': flights[0]['riser'] if len(F) == 1 else None,
        'run': flights[0]['run'] if len(F) == 1 else None,
        'flights': flights, 'landings': landings,
        'materials': mats, 'materialConfidence': mconf,
        'cheekWalls': cheek, 'sides': sides, 'rails': rails,
        'confidence': conf, 'notes': notes,
    }
    if tags:
        e['osmTags'] = tags
    if not e['name']:
        e.pop('name')
    return e


# ------------------------------------------------------------------------------- lidar detection

CAMPUS_KINDS = {'university', 'dormitory', 'school', 'college', 'stadium', 'hospital', 'auditorium'}


def campus_mask(D, pad=80.0):
    """Cells within `pad` m of a UCLA building (a building code or a campus kind in OSM)."""
    G = D['H']
    img = Image.new('L', (G.a.shape[1], G.a.shape[0]), 0); dr = ImageDraw.Draw(img)
    for b in D['Z']['buildings']:
        if (b.get('code') or b['kind'] in CAMPUS_KINDS) and len(b['footprint']) >= 3:
            dr.polygon([((p[0] - G.x0) / G.cell, (p[1] - G.z0) / G.cell) for p in b['footprint']], fill=1)
    m = np.asarray(img, bool)
    return ndimage.distance_transform_edt(~m) * G.cell <= pad


def steep_mask(D, covered_mask, campus):
    G = D['H']; c = G.cell
    gz, gx = np.gradient(ndimage.gaussian_filter(G.a, 1.0), c)
    slope = np.hypot(gx, gz)
    bld_d = ndimage.binary_dilation(D['bld'].a, iterations=3)        # 1.5 m off walls
    data = ndimage.uniform_filter((D['cnt'] > 0).astype(np.float32), 3) > 0.5
    m = (slope > 0.3) & (slope < 0.85) & (D['ndvi'].a < 0.12) & ~bld_d & ~covered_mask & data & campus
    if D['obj'] is not None:
        m &= D['obj'].a < 2.0                                  # open sky (no canopy, roof, bridge)
    return ndimage.binary_opening(m, iterations=1), gx, gz


def detect_on_paths(D, covered_mask, campus):
    """Footways and paths that climb like a stair (OSM drew a walk where there are steps)."""
    out = []
    G = D['H']
    for p in D['Z']['paths']:
        if p['kind'] not in ('footway', 'pedestrian', 'path') or len(p['points']) < 2:
            continue
        P = np.asarray(p['points'], float)
        r, c = G.rc(P[:, 0], P[:, 1])
        r = np.clip(r.astype(int), 0, G.a.shape[0] - 1); c = np.clip(c.astype(int), 0, G.a.shape[1] - 1)
        if not campus[r, c].any():
            continue
        s, xy, t = resample(P, ext=0.0)
        if len(s) < 4:
            continue
        h = profile(D, xy, t)
        sl = local_slope(s, h)
        for sign in (1, -1):
            for i0, i1 in steep_runs(s, sl, sign):
                seg = xy[i0:i1 + 1]
                rr, cc = G.rc(seg[:, 0], seg[:, 1])
                rr = np.clip(rr.astype(int), 0, G.a.shape[0] - 1); cc = np.clip(cc.astype(int), 0, G.a.shape[1] - 1)
                if covered_mask[rr, cc].mean() > 0.3 or not campus[rr, cc].all():
                    continue
                if np.median(D['ndvi'].a[rr, cc]) > 0.15 or D['bld'].a[rr, cc].mean() > 0.3:
                    continue
                if abs(h[i1] - h[i0]) < 0.3:
                    continue
                a0, b0 = max(0, i0 - 12), min(len(s) - 1, i1 + 12)     # +-3 m of walk around it
                out.append((xy[a0:b0 + 1].tolist(), 'steep run on OSM %s %s' % (p['kind'], p['id']), p['id']))
    return out


def detect_bands(D, mask, gx, gz):
    """Steep paved bands with one uphill direction -> (polyline bottom->top, note)."""
    G = D['H']; c = G.cell
    lab, n = ndimage.label(mask)
    out = []
    for k, sl in enumerate(ndimage.find_objects(lab), 1):
        cm = lab[sl] == k
        area = cm.sum() * c * c
        if area < 6.0:
            continue
        ux = gx[sl][cm]; uz = gz[sl][cm]
        u = np.array([ux.mean(), uz.mean()]); un = np.linalg.norm(u)
        if un / np.mean(np.hypot(ux, uz)) < 0.9:
            continue                                            # no single uphill direction
        u /= un
        rr, cc = np.nonzero(cm)
        X = G.x0 + (cc + sl[1].start + 0.5) * c; Zz = G.z0 + (rr + sl[0].start + 0.5) * c
        nrm = np.array([-u[1], u[0]])
        along = (X - X.mean()) * u[0] + (Zz - Zz.mean()) * u[1]
        across = (X - X.mean()) * nrm[0] + (Zz - Zz.mean()) * nrm[1]
        la, lb = np.percentile(along, [2, 98]); wa, wb = np.percentile(across, [2, 98])
        if lb - la < 0.8 or wb - wa < 1.5 or wb - wa > 40:
            continue
        # a band is a stair only if it fills its rectangle (not a ragged bank)
        if area / ((lb - la + 0.5) * (wb - wa + 0.5)) < 0.5:
            continue
        cx, cz = X.mean() + nrm[0] * (wa + wb) / 2, Zz.mean() + nrm[1] * (wa + wb) / 2
        P = [[cx + u[0] * (la - 3), cz + u[1] * (la - 3)], [cx + u[0] * (lb + 3), cz + u[1] * (lb + 3)]]
        out.append((P, 'steep paved band in the lidar (%.0f m2)' % area, None))
    return out


def network_mask(D, pad=4.0):
    """Cells within `pad` m of a mapped walk, road or plaza (where a stair has to land)."""
    G = D['H']; Z = D['Z']
    img = Image.new('L', (G.a.shape[1], G.a.shape[0]), 0); dr = ImageDraw.Draw(img)
    tp = lambda pts: [((p[0] - G.x0) / G.cell, (p[1] - G.z0) / G.cell) for p in pts]
    for w in Z['paths'] + Z['roads']:
        if len(w['points']) >= 2:
            dr.line(tp(w['points']), fill=1, width=max(1, int((w.get('width') or 2) / G.cell)))
    for ar in Z['areas']:
        if ar['kind'] in ('plaza', 'parking') and len(ar['ring']) >= 3:
            dr.polygon(tp(ar['ring']), fill=1)
    m = np.asarray(img, bool)
    return ndimage.distance_transform_edt(~m) * G.cell <= pad


def on_mask(D, m, q):
    r, c = D['H'].rc(q[0], q[1])
    return bool(m[int(np.clip(r, 0, m.shape[0] - 1)), int(np.clip(c, 0, m.shape[1] - 1))])


def covered(D, entries, pad=3.0):
    G = D['H']
    img = Image.new('L', (G.a.shape[1], G.a.shape[0]), 0); dr = ImageDraw.Draw(img)
    for e in entries:
        w = (e['width'] / 2 + pad) / G.cell
        pts = [((p[0] - G.x0) / G.cell, (p[1] - G.z0) / G.cell) for p in e['centreline']]
        dr.line(pts, fill=1, width=max(1, int(2 * w)))
        for q in pts:
            dr.ellipse([q[0] - w, q[1] - w, q[0] + w, q[1] + w], fill=1)
    return np.asarray(img, bool)


# ------------------------------------------------------------------------------------------ review

def review(D, entries, prof, out_dir):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    os.makedirs(out_dir, exist_ok=True)
    g = np.load(os.path.join(PROCGEN, 'ortho', 'ground_2024.npy'), mmap_mode='r')
    # campus map
    x0, z0, c = D['H'].x0, D['H'].z0, D['H'].cell
    xs = [p[0] for e in entries for p in e['centreline']]; zs = [p[1] for e in entries for p in e['centreline']]
    X0, X1 = max(min(xs) - 40, x0), max(xs) + 40; Z0, Z1 = max(min(zs) - 40, z0), max(zs) + 40
    sub = g[int((Z0 - z0) / c):int((Z1 - z0) / c):4, int((X0 - x0) / c):int((X1 - x0) / c):4]
    fig, ax = plt.subplots(figsize=(16, 16 * (Z1 - Z0) / (X1 - X0)))
    ax.imshow(sub, extent=[X0, X1, Z1, Z0])
    for e in entries:
        C = np.array(e['centreline'])
        k = '#ffd60a' if e['id'].startswith('cand') else ('#ff3b30' if e['source'] == 'osm' else '#00e5ff')
        ax.plot(C[:, 0], C[:, 1], '-', color=k, lw=1.4)
        ax.plot(C[-1, 0], C[-1, 1], 'o', color=k, ms=2.5)
    ax.set_title('Outdoor stairs (red: OSM steps fitted to lidar, cyan: steep runs on OSM walks, '
                 'yellow: unconfirmed lidar candidates; dot = top)')
    fig.tight_layout(); fig.savefig(os.path.join(out_dir, 'stairs_map.png'), dpi=110); plt.close(fig)
    # profiles
    pick = [e for e in entries if e.get('name')][:6] + sorted(entries, key=lambda e: -e['rise'])[:6]
    seen = set(); pick = [e for e in pick if not (e['id'] in seen or seen.add(e['id']))][:12]
    fig, axs = plt.subplots(len(pick), 1, figsize=(12, 2.6 * len(pick)))
    for ax, e in zip(np.atleast_1d(axs), pick):
        s, h, P = prof[e['id']]
        ax.plot(s, h - D['h0'], '.', ms=2, color='#888')
        # fitted stair geometry along s: map flights onto s by their start/end
        for f in e['flights']:
            fb = np.array(f['line'][0]); ft = np.array(f['line'][-1])
            sx, sxy, _ = resample(P, 0.25, 4.0)
            ia = np.argmin(np.linalg.norm(sxy - fb, axis=1)); ib = np.argmin(np.linalg.norm(sxy - ft, axis=1))
            sa, sb = sx[ia], sx[ib]
            n = f['steps']; rr = f['rise'] / n; run = (sb - sa) / max(n - 1, 1)
            xs_, ys_ = [sa], [f['bottomY']]
            for k in range(n):
                y = f['bottomY'] + rr * (k + 1); xx = sa + run * k
                xs_ += [xx, xx + (run if k < n - 1 else 0)]; ys_ += [y, y]
            ax.plot(xs_, ys_, '-', color='#d62728', lw=1)
            ax.plot([sa, sb], [f['terrainBottomY'], f['terrainTopY']], '--', color='#1f77b4', lw=0.8)
        ax.set_title('%s %s: %d steps, rise %.2f m, width %.1f m, sides %s/%s' % (
            e['id'], e.get('name', e['osm'][0] if e['osm'] else 'lidar'), e['steps'], e['rise'], e['width'],
            e['sides']['left'], e['sides']['right']), fontsize=9)
        ax.set_ylabel('y (m)')
    fig.tight_layout(); fig.savefig(os.path.join(out_dir, 'stairs_profiles.png'), dpi=90); plt.close(fig)


def overlap(D, cov, P):
    """Fraction of polyline P (sampled every 0.5 m) on the covered mask."""
    s, xy, t = resample(P, 0.5, 0.0)
    r, c = D['H'].rc(xy[:, 0], xy[:, 1])
    r = np.clip(r.astype(int), 0, cov.shape[0] - 1); c = np.clip(c.astype(int), 0, cov.shape[1] - 1)
    return float(cov[r, c].mean())


def add_detected(D, entries, prof, P, note, source, way_ids, max_width=30.0):
    """Fit a lidar candidate like an OSM chain; keep clean stair-like flights only: rise >= 0.45 m,
    slope 0.25-0.75, near-level walk (|grade| < 0.1) above and below, lidar returns on >= 60 % of it."""
    F, info = fit_chain(D, P, ['s'] * (len(P) - 1), [], source, [note])
    if F is None:
        return
    keep = []
    for f in F:
        slope = f['rise'] / max(f['L'], 0.1)
        walks = f['below'] is not None and abs(f['below']) < 0.1 and abs(f['above']) < 0.1
        if f['rise'] >= 0.45 and 0.25 <= slope <= 0.75 and f['L'] >= 0.9 and (f['rms'] or 1) < 0.06 \
                and 1.2 <= f['width'] <= max_width and f['cover'] >= 0.6 and walks \
                and all(f['sides'][k]['kind'] != 'building' for k in ('left', 'right')):
            keep.append(f)
    if not keep:
        return
    info = (info[0], info[1], info[2], info[3], 'low')
    e = build_entry(D, 9000 + len(entries) + 1, keep, info, [], source)
    e['osm'] = [w for w in way_ids if w]
    entries.append(e); prof[e['id']] = (info[0], info[1], info[2])
    # later candidates must not re-find this one
    return e


# -------------------------------------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dtm', required=True, help='0.5 m ground grid from stairs_dtm.py')
    ap.add_argument('--naip', default=os.path.join(PROCGEN, 'ortho', 'naip_2024.npy'))
    ap.add_argument('--dsm', default=os.path.join(PROCGEN, 'campus_dsm.npz'))
    ap.add_argument('--osm-tags', default=os.path.join(REPO, 'data', 'floors', 'osm_steps_tags.json'))
    ap.add_argument('--out', default=os.path.join(WORLD, 'ucla.stairs.json'))
    ap.add_argument('--review', default=None, help='directory for review PNGs')
    a = ap.parse_args()
    D = load(a)
    Z = D['Z']
    entries, dropped, prof = [], [], {}
    ch = chains(Z)
    n_ways = sum(len(w) for _, _, w in ch)
    for P, lab, ways in ch:
        name = next((w.get('name') for w in ways if w.get('name')), None)
        mid = np.asarray(P).mean(0)
        inb = D['bld'].sample([mid[0]], [mid[1]], order=0)[0] > 0.5
        F, info = fit_chain(D, P, lab, ways, 'osm')
        if F is None:
            dropped.append({'osm': [w['id'] for w in ways], 'reason': info + ('; inside a building footprint' if inb else '')})
            continue
        if inb and info[4] != 'high':
            dropped.append({'osm': [w['id'] for w in ways], 'reason': 'inside a building footprint (indoor)'})
            continue
        e = build_entry(D, len(entries) + 1, F, info, ways, 'osm', name)
        if inb:
            e['notes'].append('midpoint inside a building footprint (courtyard or podium?)')
        entries.append(e); prof[e['id']] = (info[0], info[1], info[2])
    n_osm = len(entries)
    campus = campus_mask(D)
    # Lidar-only detections are unreliable (banks under trees, road cuts, parking-lot edges look the
    # same at 0.5 m), so they go to `candidates` for review, not to `stairs`.
    candidates = []
    cov = covered(D, entries)
    for P, note, wid in detect_on_paths(D, cov, campus):
        if overlap(D, cov, P) > 0.3:
            continue                                   # two footways over one stair
        e = add_detected(D, candidates, prof, P, note, 'lidar', [wid])
        if e:
            old = e['id']; e['id'] = 'cand%03d' % len(candidates); prof[e['id']] = prof.pop(old)
            cov = covered(D, entries + candidates)
    n_path = len(candidates)
    # steep paved bands off the OSM network: both ends must reach a walk, road or plaza
    net = network_mask(D)
    mask, gx, gz = steep_mask(D, cov, campus)
    for P, note, wid in detect_bands(D, mask, gx, gz):
        if overlap(D, cov, P) > 0.3:
            continue
        e = add_detected(D, candidates, prof, P, note, 'lidar', [])
        if not e:
            continue
        ends = [e['flights'][0]['line'][0], e['flights'][-1]['line'][-1]]
        if not all(on_mask(D, net, q) for q in ends):
            candidates.pop(); continue
        old = e['id']; e['id'] = 'cand%03d' % len(candidates); prof[e['id']] = prof.pop(old)
        cov = covered(D, entries + candidates)
    doc = {
        'about': 'Outdoor stairs (flights) of the UCLA zone, fitted to the USGS 3DEP lidar. '
                 'Generated by tools/floors/stairs.py; see tools/floors/README.md (Stairs).',
        'frame': 'game: x east, z south (m from the zone origin in ucla.json); y up = NAVD88 elevation - h0',
        'h0': D['h0'],
        'conventions': {
            'centreline': 'polyline bottom -> top through every flight in order (landings are the gaps '
                          'between one flight\'s last point and the next flight\'s first point)',
            'flight.line': 'flight centreline from the foot of the first riser to the edge of the top riser',
            'steps': 'number of risers; riser = rise / steps; run (tread going) = length / (steps - 1); '
                     'the top tread is the landing or the walk above',
            'bottomY/topY': 'ground at the flight ends from the 0.5 m lidar grid (game y)',
            'terrainBottomY/terrainTopY': 'the game 3 m terrain (ucla.terrain.bin) at the same points: '
                                         'the generated stair must meet it',
            'left/right': 'relative to a person walking UP the stair',
            'sides.kind': 'retaining = ground beside is higher (cheek/retaining wall); drop = ground beside '
                          'is lower (guard wall or rail); wall = free-standing 0.3-1.5 m object in the '
                          'lidar surface; building = a footprint; none = flush with the ground; '
                          'unknown = no measurable cross-section',
            'cheekWalls': 'none | left | right | both (sides with kind retaining or wall)',
            'dh': 'median ground height beside the flight minus the stair surface (m)',
        },
        'sources': ['OpenStreetMap highway=steps (ODbL) via client/public/world/ucla.json and Overpass tags',
                    'USGS 3DEP lidar CA_LosAngeles_B23 (2023) ground returns, 0.5 m grid',
                    'USGS NAIP 2024 (NDVI)', 'UCLA material notes: data/floors/RESEARCH.md'],
        'counts': {'osmWays': n_ways, 'osmChains': len(ch), 'osm': n_osm,
                   'candidatesOnPaths': n_path, 'candidatesBands': len(candidates) - n_path,
                   'dropped': len(dropped)},
        'stairs': entries,
        'candidates': candidates,
        'dropped': dropped,
    }
    with open(a.out, 'w') as f:
        json.dump(doc, f, separators=(',', ':'))
    print('wrote', a.out, doc['counts'])
    if a.review:
        review(D, entries + candidates, prof, a.review)


if __name__ == '__main__':
    main()
