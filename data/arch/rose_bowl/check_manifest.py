#!/usr/bin/env python3
"""Geometric checks of the Rose Bowl landmark manifest (client/src/world/landmarks/rose_bowl.json), from the
manifest alone (plus, optionally, the un-Draco'd GLB for the pavilion footprint):

  python3 data/arch/rose_bowl/check_manifest.py [manifest.json] [--glb raw_export.glb]

  1. tunnels   each of the 28 is a continuous walkable corridor at grade from the cross-aisle to the rim with no
               wall / block / solid in it and a way on to a fence gate without using the cross-aisle (or is
               declared closed and is solid at both ends)
  2. decks     the rows over each tunnel are covered from the head wall to the rim, continuous along the tunnel
               and with the rows beside it; head wall and rim parapet stand across the slot
  3. fence     walls + gates + pavilion blocks close the perimeter: nothing gets in with the gates shut
  4. pavilion  every pavilion vertex of the model lies in a `blocks` solid (needs --glb)
  5. apron     the polygon contains the fence, the gates and the south plaza
  6. seams     share of 0.3 m steps over the ramps that rise 0.45-1.2 m (a seam between tiles, not a wall)
  7. row walk  the whole bowl above the cross-aisle on a 0.2 m grid, both layers, with the game's layer rule (a deck
               carries feet at or above it less 0.6 m): no step to a neighbouring sample drops more than 0.45 m
               unless a wall stands there for a player of radius 0.4 (cheek walls, head walls, rim parapet). This is
               the test for corridor-level tiles sticking out from under a deck edge or past a wall.
  8. concourse the ground level under the upper rows is reached at grade from the south gate under every deck,
               with >= 2.2 m clear; the cross-aisle is NOT reached with the tunnels shut (the inner wall closes it)
  9. head room >= 2.2 m between every row / deck sample and any block above it (the pavilion over the west stand)
 10. field    `access` steps: every side of the field has >= 2 flights a walker climbs with the game's climb rule
               (player/climbRule.ts: <= 0.9 m over the last 0.5 m of a move; and here <= 0.45 m per 0.25 m step); from
               16 points round the field's edge row 1 is reached on foot; from the field the cross-aisle end of every
               tunnel is reached on foot
 11. players' tunnel: level and free from the field to its documented end, which is a closed door (a wall from the
               floor up, no field-level floor behind it, `open` false)
 12. approach a walker heading due north from the south plaza's centre (`approach.from`) and from the shuttle stop
               reaches the cross-aisle through the main portal, its vestibule and tunnel 0, never turning more than
               30 degrees off north (it slides along what it meets)
 13. places   the student section and the Field Club (`places`) are walked to from midfield and from the cross-aisle
               at the main tunnel with the club's glass rail (walls 'rail') in the way of the seat slots, their spots
               lie on a row at the listed height, the rail blocks a walker crossing it; the mascots' sideline spot is
               level field with nothing standing within 2 m
Exit code 1 when a check fails.
"""
import json
import math
import struct
import sys
from collections import deque

import numpy as np

args = [a for a in sys.argv[1:] if not a.startswith('--')]
glb = sys.argv[sys.argv.index('--glb') + 1] if '--glb' in sys.argv else None
if glb in args:
    args.remove(glb)
path = args[0] if args else 'client/src/world/landmarks/rose_bowl.json'
M = json.load(open(path))
FAIL = []
R_PLAYER, HEAD = 0.4, 1.8
LEGACY_WALL_TOPS = (3.4, 17.3, 2.4)      # legacy boxes that `walls` replace (tunnel, parapet, fence)


def ok(cond, msg):
    print(('  ok   ' if cond else '  FAIL ') + msg)
    if not cond:
        FAIL.append(msg)


def finite(o):
    if isinstance(o, float):
        return math.isfinite(o)
    if isinstance(o, dict):
        return all(finite(v) for v in o.values())
    if isinstance(o, list):
        return all(finite(v) for v in o)
    return True


print('manifest %s: %.2f MB, %d solids, %d ramps, fields %s' % (path, len(open(path).read()) / 1e6, len(M['solids']), len(M['ramps']), ', '.join(M)))
ok(finite(M), 'all numbers finite')
if 'walls' not in M:
    print('  (no oriented fields: legacy manifest, only the seam statistic is computed)')

# ---- rasters -----------------------------------------------------------------------------------------------
CELL = 0.25
xs0 = min(r['x0'] for r in M['ramps']) - 70
xs1 = max(r['x1'] for r in M['ramps']) + 70
zs0 = min(r['z0'] for r in M['ramps']) - 90
zs1 = max(r['z1'] for r in M['ramps']) + 90
NX, NZ = int((xs1 - xs0) / CELL), int((zs1 - zs0) / CELL)
GX = xs0 + (np.arange(NX) + 0.5) * CELL
GZ = zs0 + (np.arange(NZ) + 0.5) * CELL


def ij(x, z):
    return int((x - xs0) / CELL), int((z - zs0) / CELL)


def ramp_raster(ramps):
    H = np.full((NZ, NX), np.nan)
    for r in ramps:
        i0, i1 = max(0, int(math.ceil((r['x0'] - xs0) / CELL - 0.5))), min(NX - 1, int(math.floor((r['x1'] - xs0) / CELL - 0.5)))
        j0, j1 = max(0, int(math.ceil((r['z0'] - zs0) / CELL - 0.5))), min(NZ - 1, int(math.floor((r['z1'] - zs0) / CELL - 0.5)))
        if i1 < i0 or j1 < j0:
            continue
        a = GX[i0:i1 + 1][None, :] if r['axis'] == 'x' else GZ[j0:j1 + 1][:, None]
        t = np.ones_like(a) if r['a1'] == r['a0'] else np.clip((a - r['a0']) / (r['a1'] - r['a0']), 0, 1)
        h = np.broadcast_to(r['h0'] + (r['h1'] - r['h0']) * t, (j1 - j0 + 1, i1 - i0 + 1))
        H[j0:j1 + 1, i0:i1 + 1] = np.fmax(H[j0:j1 + 1, i0:i1 + 1], h)
    return H


H = ramp_raster(M['ramps'])


def seam_share(H, n):
    """Steps of n cells between two seat points (not at grade, not the front row / field) that rise 0.45-1.2 m."""
    tot = bad = 0
    for d, lo in ((H[:, n:] - H[:, :-n], np.minimum(H[:, n:], H[:, :-n])), (H[n:, :] - H[:-n, :], np.minimum(H[n:, :], H[:-n, :]))):
        sel = np.isfinite(d) & (lo > -6.3) & (np.abs(lo) > 0.2)
        d = np.abs(d[sel])
        tot += d.size
        bad += int(((d > 0.45) & (d < 1.2)).sum())
    return bad, tot


for n in (1, 2):
    bad, tot = seam_share(H, n)
    print('6. seams: %d of %d seat steps of %.2f m rise 0.45-1.2 m (%.3f %%)' % (bad, tot, CELL * n, 100.0 * bad / tot))
if 'walls' not in M:
    sys.exit(0)

F = M['frame']
C, EU, EV = F['centre'], F['u'], F['v']


def local(x, z):
    return ((x - C[0]) * EU[0] + (z - C[1]) * EU[1], (x - C[0]) * EV[0] + (z - C[1]) * EV[1])


def world(u, v):
    return (C[0] + u * EU[0] + v * EV[0], C[1] + u * EU[1] + v * EV[1])


def seg_d(px, pz, a, b):
    ax, az = b[0] - a[0], b[1] - a[1]
    L2 = ax * ax + az * az or 1e-9
    t = np.clip(((px - a[0]) * ax + (pz - a[1]) * az) / L2, 0, 1)
    return np.hypot(px - a[0] - t * ax, pz - a[1] - t * az)


def in_poly(px, pz, ring):
    inside = np.zeros(np.shape(px), dtype=bool)
    n = len(ring)
    for i in range(n):
        (x0, z0), (x1, z1) = ring[i], ring[(i + 1) % n]
        if z0 == z1:
            continue
        cross = ((z0 > pz) != (z1 > pz)) & (px < (x1 - x0) * (pz - z0) / (z1 - z0) + x0)
        inside ^= cross
    return inside


def stamp(mask, x0, x1, z0, z1, fn):
    i0, j0 = ij(x0, z0)
    i1, j1 = ij(x1, z1)
    i0, j0, i1, j1 = max(i0, 0), max(j0, 0), min(i1, NX - 1), min(j1, NZ - 1)
    if i1 < i0 or j1 < j0:
        return
    px, pz = np.meshgrid(GX[i0:i1 + 1], GZ[j0:j1 + 1])
    mask[j0:j1 + 1, i0:i1 + 1] |= fn(px, pz)


def blockers(feet, grow=R_PLAYER, walls=True, kinds=None, extra=()):
    """Cells a player (disc of radius `grow`, feet at `feet`) cannot stand in."""
    B = np.zeros((NZ, NX), dtype=bool)
    lo, hi = feet + 0.3, feet + HEAD
    for w in list(M['walls']) + list(extra):
        if w['top'] <= lo or w['base'] >= hi or (kinds and w['kind'] not in kinds):
            continue
        r = w['thickness'] / 2 + grow
        a, b = w['a'], w['b']
        stamp(B, min(a[0], b[0]) - r, max(a[0], b[0]) + r, min(a[1], b[1]) - r, max(a[1], b[1]) + r,
              lambda px, pz, a=a, b=b, r=r: seg_d(px, pz, a, b) <= r)
    for bl in M['blocks']:
        if bl['top'] <= lo or bl['base'] >= hi:
            continue
        ring = bl['ring']
        xs_, zs_ = [p[0] for p in ring], [p[1] for p in ring]

        def fn(px, pz, ring=ring):
            m = in_poly(px, pz, ring)
            for i in range(len(ring)):
                m |= seg_d(px, pz, ring[i], ring[(i + 1) % len(ring)]) <= grow
            return m
        stamp(B, min(xs_) - grow, max(xs_) + grow, min(zs_) - grow, max(zs_) + grow, fn)
    for (x0, x1, z0, z1, top) in M['solids']:
        if any(abs(top - t) < 0.005 for t in LEGACY_WALL_TOPS) or top <= lo:
            continue
        stamp(B, x0 - grow, x1 + grow, z0 - grow, z1 + grow,
              lambda px, pz: (np.clip(px, x0, x1) - px) ** 2 + (np.clip(pz, z0, z1) - pz) ** 2 <= grow * grow)
    return B


def flood(free, start):
    seen = np.zeros_like(free)
    i, j = ij(*start)
    if not free[j, i]:
        return seen
    q = deque([(j, i)])
    seen[j, i] = True
    while q:
        j, i = q.popleft()
        for dj, di in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            a, c = j + dj, i + di
            if 0 <= a < NZ and 0 <= c < NX and free[a, c] and not seen[a, c]:
                seen[a, c] = True
                q.append((a, c))
    return seen


def h_at(x, z):
    i, j = ij(x, z)
    return H[j, i]


DECK_BB = [(min(p[0] for p in d['ring']), max(p[0] for p in d['ring']), min(p[1] for p in d['ring']), max(p[1] for p in d['ring'])) for d in M['decks']]


def deck_at(x, z):
    """Height of the deck layer at (x, z): barycentric over the quad's two triangles (0-1-2, 0-2-3)."""
    best = None
    for d, bb in zip(M['decks'], DECK_BB):
        if not (bb[0] - 0.01 <= x <= bb[1] + 0.01 and bb[2] - 0.01 <= z <= bb[3] + 0.01):
            continue
        r, y = d['ring'], d['y']
        for (i, j, k) in ((0, 1, 2), (0, 2, 3)):
            (x0, z0), (x1, z1), (x2, z2) = r[i], r[j], r[k]
            den = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2)
            a = ((z1 - z2) * (x - x2) + (x2 - x1) * (z - z2)) / den
            b = ((z2 - z0) * (x - x2) + (x0 - x2) * (z - z2)) / den
            if a >= -1e-6 and b >= -1e-6 and a + b <= 1 + 1e-6:
                h = a * y[i] + b * y[j] + (1 - a - b) * y[k]
                best = h if best is None else max(best, h)
    return best


# ---- 1. tunnels ----------------------------------------------------------------------------------------------
print('1. tunnels')
T = M['tunnels']
ok(len(T) == 28, '28 tunnels listed (%d), %d open' % (len(T), sum(1 for t in T if t['open'])))
BLK0 = blockers(0.0)
BLKW = blockers(0.0, grow=0.0)
grade = np.isnan(H) | (np.abs(H) < 0.06)            # terrain (level apron) or a ramp at grade
free0 = grade & ~BLK0
# shut the cross-aisle at every tunnel's inner end, so a tunnel is not "reached" through its neighbour
shut = np.zeros_like(free0)
for t in T:
    a = t['a']
    stamp(shut, a[0] - 4, a[0] + 4, a[1] - 4, a[1] + 4, lambda px, pz, a=a: np.hypot(px - a[0], pz - a[1]) <= 3.5)
gate_mid = {g['name']: ((g['a'][0] + g['b'][0]) / 2, (g['a'][1] + g['b'][1]) / 2) for g in M['gates']}
reach = flood(free0 & ~shut, gate_mid['south'])
bad_t, min_clear, min_at, min_col = [], 9.0, None, 9.0
STRICT = any(w['kind'] == 'concourse' for w in M['walls'])      # exports with the walkable concourse
TW = [w for w in M['walls'] if w['kind'] == 'tunnel']
KEPT = [sd for sd in M['solids'] if not any(abs(sd[4] - t_) < 0.005 for t_ in LEGACY_WALL_TOPS) and sd[4] > 0.3]


def clear_width(p, n):
    """Distance between the nearest wall faces left and right of p along +-n (None when a side has no wall within 5 m)."""
    side = [None, None]
    for w in TW:
        a_, b_ = np.array(w['a']), np.array(w['b'])
        if min(np.hypot(*(a_ - p)), np.hypot(*(b_ - p))) > 12:
            continue
        e = b_ - a_
        den = n[0] * e[1] - n[1] * e[0]
        if abs(den) < 1e-9:
            continue
        tt = ((a_[0] - p[0]) * e[1] - (a_[1] - p[1]) * e[0]) / den          # p + tt * n lies on the wall's line
        uu = ((a_[0] - p[0]) * n[1] - (a_[1] - p[1]) * n[0]) / den
        if not (-1e-6 <= uu <= 1 + 1e-6) or abs(tt) > 5:
            continue
        nw = np.array([-e[1], e[0]]) / np.hypot(*e)
        face = abs(tt) - (w['thickness'] / 2) / max(abs(float(nw @ n)), 0.2)
        k = 0 if tt < 0 else 1
        if side[k] is None or face < side[k]:
            side[k] = face
    return None if side[0] is None or side[1] is None else side[0] + side[1]


def column_clear(p):
    """Distance from p to the nearest kept solid (columns, ...)."""
    d = 9.0
    for (x0, x1, z0, z1, top) in KEPT:
        d = min(d, math.hypot(max(x0 - p[0], 0, p[0] - x1), max(z0 - p[1], 0, p[1] - z1)))
    return d


for t in T:
    a, b = np.array(t['a']), np.array(t['b'])
    L = float(np.hypot(*(b - a)))
    d = (b - a) / L
    n = np.array([-d[1], d[0]])
    problems = []
    if not t['open']:
        for end in (a + d * 1.0, b - d * 1.0):
            i, j = ij(*end)
            if not BLK0[j, i]:
                problems.append('declared closed but not solid at an end')
        if problems:
            bad_t.append((t['id'], problems))
        continue
    prev = None
    for sdist in np.arange(-1.5, L + 0.75, 0.25):
        p = a + d * sdist
        half = t['width'] / 2 - 0.1 if STRICT else R_PLAYER
        for off in (-half, -R_PLAYER, 0.0, R_PLAYER, half):
            q = p + n * off
            h = h_at(*q)
            i, j = ij(*q)
            # the floor is at grade to 6 cm from wall to wall (to 0.1 m of the declared width: no row tile inside
            # the corridor); a manifest of the first export (1 m raster, no refinement): on the centre line only
            if not (np.isfinite(h) and abs(h) < (0.06 if off == 0.0 or STRICT else 0.45)) and 0 <= sdist <= L:
                problems.append('no grade ramp at %.1f m, %.1f m off the centre line (h=%.2f)' % (sdist, off, h))
            if BLK0[j, i] and abs(off) <= R_PLAYER + 1e-9:
                problems.append('solid in the corridor at %.1f m' % sdist)
        # clear width between the faces of the corridor's walls, exactly (a ray across the corridor from the centre line)
        if 0 <= sdist <= L:
            w = clear_width(p, n)
            if w is not None and w < min_clear:
                min_clear, min_at = w, (t['id'], round(float(sdist), 2))
            col = column_clear(p)
            if col < min_col:
                min_col = col
    probe = a + d * (0.45 * L)
    i, j = ij(*probe)
    if not reach[j, i]:
        problems.append('no way from the corridor to the south gate without the cross-aisle')
    if problems:
        bad_t.append((t['id'], sorted(set(problems))[:4]))
ok(not bad_t, 'every open tunnel: grade ramps cross-aisle -> rim%s, nothing solid on its line, and a way out to the south gate %s' % (' from wall to wall' if STRICT else '', bad_t or ''))
declared = min(t['width'] for t in T)
print('       narrowest clear width between wall faces along the corridors: %.3f m at tunnel %s (declared %.2f); nearest column / solid to a centre line: %.2f m' % ((min_clear,) + (min_at or (None,))[:1] + (declared, min_col)))
ok(min_clear >= declared - 0.01 and declared >= 2.15, 'built width >= declared width >= 2.15 m in every corridor')
ok(min_col >= declared / 2, 'no column or other solid within half the declared width of a centre line')
under = [t['id'] for t in T if 'Pavilion' in t.get('note', '')]
print('       under the pavilion: tunnels %s' % under)

# ---- 2. decks over the tunnels ---------------------------------------------------------------------------------
print('2. rows over the tunnels')
holes, jumps, side, top_ok, head_ok = [], [], [], 0, 0
for t in T:
    a, b = np.array(t['a']), np.array(t['b'])
    L = float(np.hypot(*(b - a)))
    d = (b - a) / L
    n = np.array([-d[1], d[0]])
    first = None
    for off in (-0.9, 0.0, 0.9):
        prev, started = None, False
        for sdist in np.arange(0.25, L - 0.05, 0.25):
            q = a + d * sdist + n * off
            h = deck_at(float(q[0]), float(q[1]))
            if h is None:                      # the open well in front of the head wall: the corridor floor
                base = h_at(*(a + d * sdist))
                if off != 0.0 and sdist > L - 1.5:
                    continue                   # the rim cuts obliquely across the slot: off the centre line this is past it
                if started or not (np.isfinite(base) and abs(base) < 0.06):
                    holes.append((t['id'], round(float(sdist), 2)))
                continue
            started = True
            if off == 0.0 and first is None:
                first = sdist
            if prev is not None and abs(h - prev) > 0.2:
                jumps.append((t['id'], round(float(sdist), 2), round(h - prev, 2)))
            prev = h
    # parapet across the slot at the rim, head wall at the front of the deck
    pr = b + d * 0.25
    if any(w['kind'] == 'parapet' and w['base'] < F['rim'] < w['top'] and seg_d(pr[0], pr[1], w['a'], w['b']) <= w['thickness'] / 2 + 0.3 for w in M['walls']):
        top_ok += 1
    if first is not None:
        ph = a + d * first
        if any(w['kind'] == 'headwall' and seg_d(ph[0], ph[1], w['a'], w['b']) <= 0.6 and w['base'] >= HEAD for w in M['walls']):
            head_ok += 1
ok(not holes, 'no holes: deck or open well at every sample between cross-aisle and rim %s' % (holes[:6] or ''))
ok(not jumps, 'decks continuous along the tunnel (no step > 0.2 m per 0.25 m) %s' % (jumps[:6] or ''))
print('       (how the decks meet the rows beside them: check 7)')
ok(top_ok == 28, 'rim parapet across every tunnel slot (%d/28)' % top_ok)
ok(head_ok == 28, 'head wall over every tunnel mouth, clear of the corridor below (%d/28)' % head_ok)

# ---- 3. fence ---------------------------------------------------------------------------------------------------
print('3. fence')
fence = [w for w in M['walls'] if w['kind'] == 'fence']
length = sum(math.dist(w['a'], w['b']) for w in fence)
print('       %d fence runs, %.0f m; gates: %s' % (len(fence), length, ', '.join('%s %.1f m' % (g['name'], math.dist(g['a'], g['b'])) for g in M['gates'])))
ok(len(fence) >= 98, 'at least the 98 perimeter runs are walls')
gate_walls = [dict(a=g['a'], b=g['b'], thickness=0.1, base=0.0, top=2.4, kind='fence') for g in M['gates']]
BF = blockers(0.0, grow=0.3, extra=gate_walls)       # 0.3 > half a cell diagonal: a wall cannot leak through the raster
outside_pt = (xs0 + 2, zs0 + 2)
inside_pt = tuple(np.array(T[2]['b']) + (np.array(T[2]['b']) - np.array(T[2]['a'])) / math.dist(T[2]['a'], T[2]['b']) * 8)
fl = flood(~BF & grade, outside_pt)
i, j = ij(*inside_pt)
ok(not fl[j, i], 'with the gates shut nothing walks in from outside (fence + pavilion close the perimeter)')
BO = blockers(0.0, grow=R_PLAYER)
fl2 = flood(~BO & grade, outside_pt)
ok(bool(fl2[j, i]), 'with the gates open a player walks in')
for g in M['gates']:
    m = gate_mid[g['name']]
    i, j = ij(*m)
    ok(not BO[j, i], 'gate %s is free at its middle' % g['name'])
# no gap that looks open on the west: the fence returns end on a pavilion block
ends = [tuple(p) for w in fence for p in (w['a'], w['b'])]
loose = []
for p in ends:
    n_same = sum(1 for q in ends if math.dist(p, q) < 0.06)
    at_gate = any(math.dist(p, g[k]) < 0.06 for g in M['gates'] for k in ('a', 'b'))
    at_block = any(bool(in_poly(np.array(p[0]), np.array(p[1]), bl['ring'])) or min(float(seg_d(p[0], p[1], bl['ring'][k], bl['ring'][(k + 1) % len(bl['ring'])])) for k in range(len(bl['ring']))) < 0.1 for bl in M['blocks'])
    if n_same < 2 and not at_gate and not at_block:
        loose.append(p)
ok(not loose, 'every fence run ends on another run, a gate post or a pavilion block %s' % (loose[:4] or ''))

# ---- 4. pavilion footprint (from the model's own vertices) ------------------------------------------------------
print('4. pavilion')
blocks = M['blocks']
print('       %d blocks: %s' % (len(blocks), ', '.join(sorted(set(b_['name'] for b_ in blocks)))))
if glb:
    buf = open(glb, 'rb').read()
    jl = struct.unpack_from('<I', buf, 12)[0]
    J = json.loads(buf[20:20 + jl])
    bin0 = 20 + jl + 8
    ok('KHR_draco_mesh_compression' not in J.get('extensionsUsed', []), '--glb is the raw (un-Draco\'d) export')
    pts = []
    for node in J['nodes']:
        if 'mesh' not in node:
            continue
        for prim in J['meshes'][node['mesh']]['primitives']:
            mat = J['materials'][prim['material']]['name']
            acc = J['accessors'][prim['attributes']['POSITION']]
            bv = J['bufferViews'][acc['bufferView']]
            off = bin0 + bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
            stride = bv.get('byteStride', 12)
            v = np.frombuffer(buf, dtype=np.uint8, count=acc['count'] * stride, offset=off).reshape(acc['count'], stride)[:, :12].copy().view('<f4')
            pts.append((mat, v))        # glTF: x east, y up, z south = game coordinates
    tot = miss = 0
    worst = []
    for mat, v in pts:
        if not any(k in mat for k in ('stucco', 'glass', 'dark', 'concrete')):
            continue
        u, w = local(v[:, 0], v[:, 2])
        sel = (u < -99.5) & (w > -73) & (w < 71) & (v[:, 1] > 0.3) & (v[:, 1] < 36.5)
        # the bowl's own rim, fascia and columns pass through this box: only what is west of the rim line or above it
        if any(bl['name'] == 'levels over the stand' and bl['base'] < 16 for bl in blocks):    # the first export's pavilion
            sel &= (u < -117.5) | (v[:, 1] > 17.6) | ((u < -110.4) & (u > -116.1) & (v[:, 1] < 15.1) & (np.abs(u + 113.25) > 2.0))
        else:       # behind the rim (its fascia reaches u = -113.1 on the west axis, -110.2 at v = +-30), or above the loggia
            sel &= (u < -113.35) | ((np.abs(w) > 30.0) & (u < -110.45)) | (v[:, 1] > 18.7)
        for x, y, z in v[sel]:
            tot += 1
            hit = False
            for bl in blocks:
                if bl['base'] - 0.75 <= y <= bl['top'] + 4.5:
                    ring = bl['ring']
                    if bool(in_poly(np.array(x), np.array(z), ring)) or min(float(seg_d(x, z, ring[k], ring[(k + 1) % len(ring)])) for k in range(len(ring))) < 0.75:
                        hit = True
                        break
            if not hit:
                miss += 1
                if len(worst) < 6:
                    worst.append((mat, round(float(local(x, z)[0]), 1), round(float(local(x, z)[1]), 1), round(float(y), 1)))
    ok(tot > 500 and miss == 0, 'all %d pavilion vertices of the model lie in a block (%d outside) %s' % (tot, miss, worst or ''))
else:
    print('       (no --glb: footprint check against the model skipped)')
# ground level: what is solid there is exactly piers, cores and the tower
ground = [b_ for b_ in blocks if b_['base'] <= 0.01]
print('       solid from the ground: %s' % ', '.join('%d x %s' % (sum(1 for b_ in ground if b_['name'] == nm), nm) for nm in sorted(set(b_['name'] for b_ in ground))))

# ---- 5. apron -----------------------------------------------------------------------------------------------------
print('5. apron')
A = M['apron']
ax, az = np.array([p[0] for p in A]), np.array([p[1] for p in A])
area = 0.5 * abs(float(np.dot(ax, np.roll(az, -1)) - np.dot(az, np.roll(ax, -1))))
print('       %d points, %.0f m2' % (len(A), area))
pts = [p for w in fence for p in (w['a'], w['b'])] + [g[k] for g in M['gates'] for k in ('a', 'b')]
ok(all(bool(in_poly(np.array(p[0]), np.array(p[1]), A)) for p in pts), 'contains every fence run and gate post')
VS = 0.3 - 1.2 - 134.8 * (1 + 0.45 / 62) - 0.12          # south face of the sign (spec constant): plaza = u +-34, v VS-48 .. VS-14
plaza = [world(u, v) for u in (-34, -17, 0, 17, 34) for v in (VS - 48, VS - 31, VS - 14)]
ok(all(bool(in_poly(np.array(p[0]), np.array(p[1]), A)) for p in plaza), 'contains the south plaza')
ok(all(bool(in_poly(np.array(bl['ring'][k][0]), np.array(bl['ring'][k][1]), A)) for bl in blocks for k in range(len(bl['ring']))), 'contains the pavilion blocks')


def self_x(A):
    def cc(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    n = len(A)
    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            p, q, r, s = A[i], A[(i + 1) % n], A[j], A[(j + 1) % n]
            if cc(p, q, r) * cc(p, q, s) < 0 and cc(r, s, p) * cc(r, s, q) < 0:
                return True
    return False


ok(not self_x(A), 'is a simple polygon')

# ---- 7. row walk (fine grid, both layers) -----------------------------------------------------------------------
print('7. row walk')
FC = 0.2
fx0, fx1 = min(r['x0'] for r in M['ramps']) - 2, max(r['x1'] for r in M['ramps']) + 2
fz0, fz1 = min(r['z0'] for r in M['ramps']) - 2, max(r['z1'] for r in M['ramps']) + 2
FNX, FNZ = int((fx1 - fx0) / FC), int((fz1 - fz0) / FC)
FX = fx0 + (np.arange(FNX) + 0.5) * FC
FZ = fz0 + (np.arange(FNZ) + 0.5) * FC


def fwin(x0, x1, z0, z1):
    i0, i1 = max(0, int(math.ceil((x0 - fx0) / FC - 0.5))), min(FNX - 1, int(math.floor((x1 - fx0) / FC - 0.5)))
    j0, j1 = max(0, int(math.ceil((z0 - fz0) / FC - 0.5))), min(FNZ - 1, int(math.floor((z1 - fz0) / FC - 0.5)))
    return i0, i1, j0, j1


LOW = np.full((FNZ, FNX), np.nan)                 # the ramps, evaluated exactly at every sample
for r in M['ramps']:
    i0, i1, j0, j1 = fwin(r['x0'], r['x1'], r['z0'], r['z1'])
    if i1 < i0 or j1 < j0:
        continue
    a_ = FX[i0:i1 + 1][None, :] if r['axis'] == 'x' else FZ[j0:j1 + 1][:, None]
    t_ = np.ones_like(a_) if r['a1'] == r['a0'] else np.clip((a_ - r['a0']) / (r['a1'] - r['a0']), 0, 1)
    h_ = np.broadcast_to(r['h0'] + (r['h1'] - r['h0']) * t_, (j1 - j0 + 1, i1 - i0 + 1))
    LOW[j0:j1 + 1, i0:i1 + 1] = np.fmax(LOW[j0:j1 + 1, i0:i1 + 1], h_)
DECK = np.full((FNZ, FNX), np.nan)                # the decks (highest at every sample)
for d_ in M['decks']:
    rg, y_ = d_['ring'], d_['y']
    i0, i1, j0, j1 = fwin(min(p_[0] for p_ in rg), max(p_[0] for p_ in rg), min(p_[1] for p_ in rg), max(p_[1] for p_ in rg))
    if i1 < i0 or j1 < j0:
        continue
    px, pz = np.meshgrid(FX[i0:i1 + 1], FZ[j0:j1 + 1])
    for (i_, j_, k_) in ((0, 1, 2), (0, 2, 3)):
        (x0, z0), (x1, z1), (x2, z2) = rg[i_], rg[j_], rg[k_]
        den = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2)
        if abs(den) < 1e-9:
            continue
        wa = ((z1 - z2) * (px - x2) + (x2 - x1) * (pz - z2)) / den
        wb = ((z2 - z0) * (px - x2) + (x0 - x2) * (pz - z2)) / den
        ins = (wa >= -1e-6) & (wb >= -1e-6) & (wa + wb <= 1 + 1e-6)
        hh = np.where(ins, wa * y_[i_] + wb * y_[j_] + (1 - wa - wb) * y_[k_], np.nan)
        DECK[j0:j1 + 1, i0:i1 + 1] = np.fmax(DECK[j0:j1 + 1, i0:i1 + 1], hh)
WBASE = np.full((FNZ, FNX), np.inf)               # walls within a player's radius of the sample: lowest base, highest top
WTOP = np.full((FNZ, FNX), -np.inf)
for w in M['walls']:
    if w['kind'] == 'fence':
        continue
    rr = w['thickness'] / 2 + R_PLAYER
    a_, b_ = w['a'], w['b']
    i0, i1, j0, j1 = fwin(min(a_[0], b_[0]) - rr, max(a_[0], b_[0]) + rr, min(a_[1], b_[1]) - rr, max(a_[1], b_[1]) + rr)
    if i1 < i0 or j1 < j0:
        continue
    px, pz = np.meshgrid(FX[i0:i1 + 1], FZ[j0:j1 + 1])
    near = seg_d(px, pz, a_, b_) <= rr
    WBASE[j0:j1 + 1, i0:i1 + 1] = np.where(near, np.minimum(WBASE[j0:j1 + 1, i0:i1 + 1], w['base']), WBASE[j0:j1 + 1, i0:i1 + 1])
    WTOP[j0:j1 + 1, i0:i1 + 1] = np.where(near, np.maximum(WTOP[j0:j1 + 1, i0:i1 + 1], w['top']), WTOP[j0:j1 + 1, i0:i1 + 1])
DECK_REACH, DROP = 0.6, 0.45


def shifted(A, dj, di, fill):
    out = np.full_like(A, fill)
    src = A[max(dj, 0):FNZ + min(dj, 0), max(di, 0):FNX + min(di, 0)]
    out[max(-dj, 0):FNZ + min(-dj, 0), max(-di, 0):FNX + min(-di, 0)] = src
    return out


viol = np.zeros((FNZ, FNX), dtype=bool)
worst = np.zeros((FNZ, FNX))
walked = 0
with np.errstate(invalid='ignore'):
    for layer in (LOW, DECK):
        hp = layer
        stand = np.isfinite(hp) & (hp > 0.2) & ~((WBASE < hp + HEAD) & (WTOP > hp + 0.3))
        if layer is LOW:                             # under a deck that would carry these feet: the walker is on the deck
            stand &= ~(np.isfinite(DECK) & (DECK > LOW) & (DECK <= LOW + DECK_REACH))
        walked += int(stand.sum())
        for dj, di in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            lq, dq = shifted(LOW, dj, di, np.nan), shifted(DECK, dj, di, np.nan)
            wbq, wtq = shifted(WBASE, dj, di, np.inf), shifted(WTOP, dj, di, -np.inf)
            on_deck = np.isfinite(dq) & (dq <= hp + DECK_REACH) & (~np.isfinite(lq) | (dq > lq))
            g = np.where(on_deck, dq, np.where(np.isfinite(lq), lq, 0.0))       # off the ramps: the level ground
            wall_q = (wbq < hp + HEAD) & (wtq > hp + 0.3)
            bad = stand & (hp - g > DROP) & ~wall_q
            viol |= bad
            worst = np.where(bad, np.maximum(worst, hp - g), worst)
nv = int(viol.sum())
ex = []
if nv:
    jj, ii = np.nonzero(viol)
    order = np.argsort(-worst[jj, ii])[:8]
    for k_ in order:
        x_, z_ = float(FX[ii[k_]]), float(FZ[jj[k_]])
        tn = min(T, key=lambda t: float(seg_d(x_, z_, t['a'], t['b'])))
        ex.append('(%.1f,%.1f) h %.2f drop %.2f near tunnel %s' % (x_, z_, max(LOW[jj[k_], ii[k_]] if np.isfinite(LOW[jj[k_], ii[k_]]) else -9, DECK[jj[k_], ii[k_]] if np.isfinite(DECK[jj[k_], ii[k_]]) else -9), worst[jj[k_], ii[k_]], tn['id']))
    per_t = {}
    for x_, z_ in zip(FX[ii], FZ[jj]):
        tn = min(T, key=lambda t: float(seg_d(x_, z_, t['a'], t['b'])))['id'] if nv < 20000 else '?'
        per_t[tn] = per_t.get(tn, 0) + 1
    print('       samples with a drop, by nearest tunnel: %s' % dict(sorted(per_t.items(), key=lambda kv: str(kv[0]))))
ok(nv == 0, '%d samples above the cross-aisle walked in 4 directions on a %.1f m grid: %d meet a drop > %.2f m with no wall there (%.2f m2) %s' % (walked, FC, nv, DROP, nv * FC * FC, ex or ''))

# ---- 8. concourse ---------------------------------------------------------------------------------------------------
print('8. concourse')
conc = [d_ for d_ in M['decks'] if d_.get('under', 0) > TUNNEL_CLEAR + 0.5] if (TUNNEL_CLEAR := F.get('tunnelClear', 3.1)) else []
if not conc:
    print('       (no decks over a concourse in this manifest: the upper rows are ramps, the ground under them is not walkable)')
    ok(False, 'the concourse under the upper rows is a walkable level (decks over grade ramps)')
else:
    got = low_ = blocked = sealed = 0
    court = [w for w in M['walls'] if w['kind'] == 'court']
    for d_ in conc:
        cx_, cz_ = sum(p_[0] for p_ in d_['ring']) / 4, sum(p_[1] for p_ in d_['ring']) / 4
        pts_ = [(cx_, cz_)] + [((cx_ + p_[0]) / 2, (cz_ + p_[1]) / 2) for p_ in d_['ring']]
        free_ = [q_ for q_ in pts_ if not BLK0[ij(*q_)[1], ij(*q_)[0]]]
        hd = deck_at(cx_, cz_)
        low_ += not (hd is not None and hd >= 2.2 + 0.6 and d_['under'] >= 2.2 and abs(h_at(cx_, cz_)) < 0.06)
        if not free_:
            blocked += 1
        elif any(reach[ij(*q_)[1], ij(*q_)[0]] for q_ in free_):
            got += 1
        elif court and min(float(seg_d(cx_, cz_, w['a'], w['b'])) for w in court) < 20:
            sealed += 1         # the closed rooms between the inner wall, the Court of Champions wall and two tunnels
    ok(got + sealed == len(conc) - blocked, 'the ground under %d of %d concourse decks is reached at grade from the south gate with the cross-aisle shut; %d more lie in the walled rooms behind the Court of Champions wall (%d decks stand wholly on walls / columns)' % (got, len(conc), sealed, blocked))
    ok(low_ == 0, 'every concourse deck lies over a grade ramp with >= 2.2 m clear (%d do not)' % low_)
    leak = tested = 0
    for t0_, t1_ in zip(T, T[1:] + T[:1]):
        mx, mz = (t0_['a'][0] + t1_['a'][0]) / 2, (t0_['a'][1] + t1_['a'][1]) / 2
        hm = h_at(mx, mz)
        if np.isfinite(hm) and abs(hm) < 0.06:
            tested += 1
            i, j = ij(mx, mz)
            leak += bool(reach[j, i])
    ok(tested >= 10 and leak == 0, 'the cross-aisle is not reached from the concourse except through the tunnels (%d points tested, %d reached)' % (tested, leak))
    under_low = int((np.isfinite(DECK) & np.isfinite(LOW) & (np.abs(LOW) < 0.06) & (DECK - LOW < 2.2) & ~((WBASE < HEAD) & (WTOP > 0.3))).sum())
    ok(under_low == 0, 'head room under every deck over a floor at grade >= 2.2 m (%d samples lower)' % under_low)

# ---- 9. head room under the blocks -----------------------------------------------------------------------------------
print('9. head room')
lowest, n_low, n_under = 99.0, 0, 0
for bl in M['blocks']:
    if bl['base'] <= 0.01:
        continue
    rg = bl['ring']
    i0, i1, j0, j1 = fwin(min(p_[0] for p_ in rg), max(p_[0] for p_ in rg), min(p_[1] for p_ in rg), max(p_[1] for p_ in rg))
    if i1 < i0 or j1 < j0:
        continue
    px, pz = np.meshgrid(FX[i0:i1 + 1], FZ[j0:j1 + 1])
    ins = in_poly(px, pz, rg)
    for layer in (LOW, DECK):
        hh = layer[j0:j1 + 1, i0:i1 + 1]
        with np.errstate(invalid='ignore'):
            sel = ins & np.isfinite(hh) & (hh > 0.2) & (hh < bl['top'])
        if sel.any():
            room = bl['base'] - hh[sel]
            n_under += int(sel.sum())
            n_low += int((room < 2.2).sum())
            lowest = min(lowest, float(room.min()))
ok(n_low == 0, '%d row / deck samples lie under a block; lowest head room %.2f m; %d with less than 2.2 m' % (n_under, lowest if n_under else float('nan'), n_low))

# ---- 10. field access ---------------------------------------------------------------------------------------
print('10. field access')
ACCESS = M.get('access', [])
STEPS = [a for a in ACCESS if a['kind'] == 'steps']
FIELD = F['field']
BLKF = blockers(FIELD)
MAX_CLIMB, STEP_RISE = 0.9, 0.45 + 0.02      # climbRule.ts over 0.5 m; the brief's per-0.25 m figure (+ rounding)
with np.errstate(invalid='ignore'):
    BLK_ANY = np.where(H < -1.9, BLKF, BLK0)  # walls for somebody standing on the lower layer there


def may_step(j, i, dj, di):
    """The game's climb rule for a move of one cell (0.25 m) from (j, i) on the lower layer."""
    a, c = j + dj, i + di
    if not (0 <= a < NZ and 0 <= c < NX):
        return False
    y, gb = H[j, i], H[a, c]
    if not np.isfinite(gb) or BLK_ANY[a, c]:
        return False
    if gb <= y:
        return True
    back = H[a - 2 * dj, c - 2 * di]
    back = y if not np.isfinite(back) else back
    return gb - back <= MAX_CLIMB and gb - y <= STEP_RISE


def climb_flood(start, stop=None, max_cells=4000000):
    """Breadth-first walk from `start`; returns (dist array in cells, first cell where stop(h) holds or None)."""
    dist = np.full((NZ, NX), -1, dtype=np.int32)
    i, j = ij(*start)
    dist[j, i] = 0
    q = deque([(j, i)])
    n = 0
    while q:
        j, i = q.popleft()
        if stop is not None and stop(H[j, i]):
            return dist, (j, i)
        n += 1
        if n > max_cells:
            break
        for dj, di in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            if dist[j + dj, i + di] < 0 and may_step(j, i, dj, di):
                dist[j + dj, i + di] = dist[j, i] + 1
                q.append((j + dj, i + di))
    return dist, None


ok(len(STEPS) >= 8, '%d flights of steps listed in `access`' % len(STEPS))
SIDE = {'south': 0, 'east': 0, 'north': 0, 'west': 0}
bad_g, worst_rise = [], 0.0
for a in STEPS:
    pa, pb = np.array(a['a']), np.array(a['b'])
    d = (pb - pa) / np.hypot(*(pb - pa))
    u, v = local(*pb)
    side = 'south' if v < -45 else 'north' if v > 45 else 'east' if u > 0 else 'west'
    # straight up the middle from 1.5 m out on the field to 1 m onto row 1, and 0.6 m either side of the centre line
    good = True
    for off in (-0.6, 0.0, 0.6):
        p = pa - d * 1.5 + np.array([-d[1], d[0]]) * off
        y = h_at(*p)
        good &= abs(y - FIELD) < 0.02
        for _ in range(int((np.hypot(*(pb - pa)) + 2.5) / 0.25)):
            q_ = p + d * 0.25
            gb, back = h_at(*q_), h_at(*(q_ - d * 0.5))
            i_, j_ = ij(*q_)
            if not np.isfinite(gb) or BLK_ANY[j_, i_] or (gb > y and (gb - back > MAX_CLIMB or gb - y > STEP_RISE)):
                good = False
                print('       flight %s: stopped at (%.2f, %.2f) offset %.1f: from %.2f to %.2f (0.5 m back: %.2f)%s' % (a['id'], q_[0], q_[1], off, y, gb, back, ' wall' if np.isfinite(gb) and BLK_ANY[j_, i_] else ''))
                break
            worst_rise = max(worst_rise, gb - y)
            p, y = q_, gb
        good &= y > FIELD + a['rise'] - 0.35
    if good:
        SIDE[side] += 1
    else:
        bad_g.append(a['id'])
ok(not bad_g, 'every flight is climbed straight up its middle and 0.6 m either side (largest rise per 0.25 m: %.2f m) %s' % (worst_rise, bad_g or ''))
ok(min(SIDE.values()) >= 2, 'flights per side of the field: %s (>= 2 each)' % ', '.join('%s %d' % kv for kv in SIDE.items()))
# 16 points round the field's edge (1 m inside the wall on 16 bearings from the centre)
EDGE = []
for k in range(16):
    ang = 2 * math.pi * (k + 0.5) / 16
    r = 5.0
    while abs(h_at(*world(r * math.cos(ang), r * math.sin(ang))) - FIELD) < 0.02 and r < 120:
        r += 0.25
    EDGE.append(world((r - 1.25) * math.cos(ang), (r - 1.25) * math.sin(ang)))
far, stuck = 0.0, []
for p in EDGE:
    dist, hit = climb_flood(p, stop=lambda h: h > FIELD + 1.6)
    if hit is None:
        stuck.append([round(float(c), 1) for c in p])
    else:
        far = max(far, dist[hit] * CELL)
ok(not stuck, 'from 16 points round the field edge a walker reaches row 1 on foot; longest way %.0f m %s' % (far, stuck or ''))
dist, _ = climb_flood(world(0.0, 0.0))
unreached = [t['id'] for t in T if dist[ij(*t['a'])[1], ij(*t['a'])[0]] < 0 and
             dist[ij(*(np.array(t['a']) + (np.array(t['a']) - np.array(t['b'])) / np.hypot(*(np.array(t['a']) - np.array(t['b']))) * 1.2))[1],
                  ij(*(np.array(t['a']) + (np.array(t['a']) - np.array(t['b'])) / np.hypot(*(np.array(t['a']) - np.array(t['b']))) * 1.2))[0]] < 0]
ok(not unreached, 'from midfield the cross-aisle end of every tunnel is reached on foot (%d cells walked) %s' % (int((dist >= 0).sum()), unreached or ''))

# ---- 11. players' tunnel ------------------------------------------------------------------------------------
print("11. players' tunnel")
DOORS = [a for a in ACCESS if a['kind'] == 'door']
ok(len(DOORS) == 1 and DOORS[0].get('open') is False, "one players' tunnel listed, declared closed at its end")
for a in DOORS:
    pa, pb = np.array(a['a']), np.array(a['b'])
    L = float(np.hypot(*(pb - pa)))
    d = (pb - pa) / L
    n_ok, first_bad = 0, None
    for s_ in np.arange(-6.0, L - 0.8, 0.125):                # from 6 m out on the field to the door (less wall, player and a cell)
        p = pa + d * s_
        i_, j_ = ij(*p)
        if abs(H[j_, i_] - FIELD) > 0.02 or BLKF[j_, i_]:
            first_bad = first_bad or (round(float(p[0]), 1), round(float(p[1]), 1), round(float(H[j_, i_]), 2))
        n_ok += 1
    ok(first_bad is None, 'level and free from the field to the door (%.1f m walked) %s' % (n_ok * 0.125, first_bad or ''))
    door = [w for w in M['walls'] if w['kind'] == 'door' and w['base'] <= FIELD + 0.01 and w['top'] >= FIELD + 2.0 and
            float(seg_d(pb[0], pb[1], w['a'], w['b'])) < 0.3 and abs((w['b'][0] - w['a'][0]) * d[0] + (w['b'][1] - w['a'][1]) * d[1]) < 0.3 * math.hypot(w['b'][0] - w['a'][0], w['b'][1] - w['a'][1])]
    ok(len(door) == 1, "a wall of kind 'door' stands across its end from the floor up (the closed doors)")
    behind = [h_at(*(pb + d * s_)) for s_ in (0.6, 1.0, 2.0, 4.0)]
    ok(all(h > FIELD + 1.5 for h in behind), 'no field-level floor behind the doors (heights there: %s)' % ', '.join('%.2f' % h for h in behind))
    i_, j_ = ij(*(pb - d * 0.2))
    ok(bool(BLKF[j_, i_]), 'a player cannot stand in the doorway')

# ---- 12. the main approach ----------------------------------------------------------------------------------
print('12. approach from the south')
AP = M.get('approach')
ok(AP is not None, '`approach` listed')
SHUTTLE = (0.0, 171.3)       # game data: the zone's bus stop synthetic/rosebowl-shuttle
if AP:
    t0_ = next(t for t in T if t['id'] == AP['tunnel'])
    # exact collision for this walk (the rasters above are 0.25 m): a disc of the player's radius against the walls,
    # blocks and kept solids that stand between 0.3 and 1.8 m over the ground, within 60 m of the way in
    def _nearby(x, z):
        return abs(x - t0_['b'][0]) < 60 and abs(z - t0_['b'][1]) < 60
    W12 = [w for w in M['walls'] if w['top'] > 0.3 and w['base'] < HEAD and (_nearby(*w['a']) or _nearby(*w['b']))]
    B12 = [bl for bl in M['blocks'] if bl['top'] > 0.3 and bl['base'] < HEAD and any(_nearby(*p) for p in bl['ring'])]
    S12 = [sd for sd in KEPT if _nearby(sd[0], sd[2])]

    def free12(p):
        i_, j_ = ij(*p)
        if not grade[j_, i_]:
            return False
        for w in W12:
            if float(seg_d(p[0], p[1], w['a'], w['b'])) < w['thickness'] / 2 + R_PLAYER:
                return False
        for (x0, x1, z0, z1, top) in S12:
            if math.hypot(max(x0 - p[0], 0, p[0] - x1), max(z0 - p[1], 0, p[1] - z1)) < R_PLAYER:
                return False
        for bl in B12:
            r = bl['ring']
            if bool(in_poly(p[0], p[1], r)) or min(float(seg_d(p[0], p[1], r[k], r[(k + 1) % len(r)])) for k in range(len(r))) < R_PLAYER:
                return False
        return True

    def north_walk(start):
        """Push due north in 0.25 m steps; when that is blocked, the smallest turn (5 deg steps) that is free."""
        p = np.array(start, dtype=float)
        worst, path, where = 0.0, 0.0, None
        for _ in range(4000):
            if p[1] < t0_['a'][1] - 1.0:
                return True, worst, path, p, where
            for dev in [0] + [s_ * k for k in range(5, 65, 5) for s_ in (-1, 1)]:
                a_ = math.radians(dev)
                q_ = p + 0.25 * np.array([math.sin(a_), -math.cos(a_)])
                if free12(q_):
                    break
            else:
                return False, worst, path, p, where
            if abs(dev) > worst:
                worst, where = abs(dev), (round(float(p[0]), 1), round(float(p[1]), 1))
            path += 0.25
            p = q_
        return False, worst, path, p, where
    for nm, st in (('the plaza centre', AP['from']), ('the shuttle stop', SHUTTLE)):
        done, worst, path, end, where = north_walk(st)
        straight = st[1] - end[1]
        ok(done and worst <= 30, 'due north from %s (%.1f, %.1f): %s after %.0f m of walking for %.0f m of northing; largest turn off north %d deg (at %s)'
           % (nm, st[0], st[1], 'on the cross-aisle (%.1f, %.1f)' % tuple(end) if done else 'STOPPED at (%.1f, %.1f)' % tuple(end), path, straight, worst, where))
    pa_, pb_ = AP['a'], AP['b']
    lint = [w for w in M['walls'] if w['kind'] == 'court' and w['base'] >= AP['height'] - 0.01 and
            float(seg_d((w['a'][0] + w['b'][0]) / 2, (w['a'][1] + w['b'][1]) / 2, pa_, pb_)) < 1.5]
    ok(len(lint) >= 1 and math.hypot(pb_[0] - pa_[0], pb_[1] - pa_[1]) > 12, 'the portal is %.1f m wide and %.1f m clear under %d lintel runs' % (math.hypot(pb_[0] - pa_[0], pb_[1] - pa_[1]), AP['height'], len(lint)))

# ---- 13. named places: the UCLA student section, the Field Club, the mascots' sideline spot -------------------
PL = M.get('places')
if PL is not None:
    print('13. places')
    byid = {p_['id']: p_ for p_ in PL}
    ok(all(k in byid for k in ('student-section', 'field-club', 'mascot-spot')), 'student section, Field Club and mascot spot listed (%s)' % ', '.join(byid))
    # the club's rail: walls of kind 'rail' that stop a walker on the row behind it; the flood below honours them
    RAIL = [w for w in M['walls'] if w['kind'] == 'rail']
    if 'field-club' in byid:
        ok(len(RAIL) >= 4, "the Field Club's glass rail is %d collision runs" % len(RAIL))
    BLK_P = BLK_ANY.copy()
    for w in RAIL:
        bl_ = blockers(w['base'] + 0.3, kinds=['rail'], walls=True)
        BLK_P |= bl_ & (H > w['base'] - 0.5) & (H < w['top'])
    saved = BLK_ANY
    BLK_ANY = BLK_P

    def to_cross_aisle(t):
        a_, b_ = np.array(t['a']), np.array(t['b'])
        return a_ + (a_ - b_) / np.hypot(*(a_ - b_)) * 1.2
    dist_mid, _ = climb_flood(world(0.0, 0.0))
    dist_gate, _ = climb_flood(to_cross_aisle(min(T, key=lambda t: t['gate'])))   # tunnel 1: the main portal's
    for key in ('student-section', 'field-club'):
        p_ = byid.get(key)
        if not p_:
            continue
        x_, z_ = p_['pos']
        i_, j_ = ij(x_, z_)
        ok(abs(h_at(x_, z_) - p_['y']) < 0.2, '%s: its spot (%.1f, %.1f) is on a row at %.2f (manifest says %.2f)' % (p_['name'], x_, z_, h_at(x_, z_), p_['y']))
        ok(dist_mid[j_, i_] >= 0, '%s: walked to from midfield (%.0f m)' % (p_['name'], max(0, dist_mid[j_, i_]) * CELL))
        ok(dist_gate[j_, i_] >= 0, '%s: walked to from the cross-aisle at the main tunnel, i.e. from Gate A and the concourse (%.0f m)' % (p_['name'], max(0, dist_gate[j_, i_]) * CELL))
        ring = p_['ring']
        px_, pz_ = np.meshgrid(GX, GZ)
        inside = in_poly(px_, pz_, ring) & np.isfinite(H)
        ok(inside.sum() > 0 and (dist_mid[inside] >= 0).mean() > 0.5, '%s: %.0f %% of its %.0f m2 walked to from midfield' % (p_['name'], 100 * (dist_mid[inside] >= 0).mean(), inside.sum() * CELL * CELL))
    if RAIL and 'field-club' in byid:
        # straight up-bowl through the rail in a seat slot is blocked; down an aisle is open (the flood above)
        w = RAIL[len(RAIL) // 2]
        m_ = (np.array(w['a']) + np.array(w['b'])) / 2
        u_, v_ = local(*m_)
        out_ = np.array(world(u_ * 1.08, v_ * 1.08)) - m_
        out_ /= np.hypot(*out_)
        i0_, j0_ = ij(*(m_ - out_ * 0.3))
        i1_, j1_ = ij(*(m_ + out_ * 0.3))
        ok(BLK_ANY[j0_, i0_] and BLK_ANY[j1_, i1_], 'the rail stands in the way of a walker crossing it in a seat slot (at %.1f, %.1f)' % tuple(m_))
    BLK_ANY = saved
    ms = byid.get('mascot-spot')
    if ms:
        x_, z_ = ms['pos']
        i_, j_ = ij(x_, z_)
        clear = not BLK_ANY[max(0, j_ - 8):j_ + 9, max(0, i_ - 8):i_ + 9].any() and abs(h_at(x_, z_) - FIELD) < 0.02
        ok(clear and dist_mid[j_, i_] >= 0, "the mascots' spot (%.1f, %.1f) is level field, clear 2 m round and walked to from midfield" % (x_, z_))

print('\n%s' % ('ALL CHECKS PASSED' if not FAIL else '%d CHECK(S) FAILED:\n  ' % len(FAIL) + '\n  '.join(FAIL)))
sys.exit(1 if FAIL else 0)
