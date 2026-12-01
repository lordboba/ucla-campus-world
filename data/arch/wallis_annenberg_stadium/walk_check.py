#!/usr/bin/env python3
"""Walk check of the Wallis Annenberg Stadium manifest (plain Python + numpy, run from the repo root):
    python3 data/arch/wallis_annenberg_stadium/walk_check.py
Ground = max(game terrain, base + highest ramp). A 0.25 m cell is free when a player circle (r 0.4 m) standing
there touches no manifest solid (or neighbouring OSM building prism) taller than its feet. Steps between
4-neighbours: rise <= 0.45 m per 0.25 m (stricter than the game's 0.9 m per 0.5 m); drops always allowed.
Forward flood from the rim of the grid (12 m outside the footprint) = "entered"; reverse flood = "can leave"."""
import json, math, sys
from collections import deque
import numpy as np

SLUG, BID = 'wallis_annenberg_stadium', 'way/1350369662'
m = json.load(open('client/src/world/landmarks/%s.json' % SLUG))
zone = json.load(open('client/public/world/ucla.json'))
tm = json.load(open('client/public/world/ucla.terrain.json'))
th = np.fromfile('client/public/world/' + tm['file'], dtype='<i2').astype(float).reshape(tm['nz'], tm['nx']) * tm['scale']
base = tm['bases'][BID]
bld = next(b for b in zone['buildings'] if b['id'] == BID)
fp = bld['footprint']
R, STEP, RISE = 0.4, 0.25, 0.45


def terrain(x, z):
    c = tm['cell']; fx = (x - tm['x0']) / c; fz = (z - tm['z0']) / c; i = int(fx); j = int(fz); u = fx - i; v = fz - j
    a, b_, c_, d = th[j, i], th[j, i + 1], th[j + 1, i], th[j + 1, i + 1]
    return a + u * (b_ - a) + v * (d - b_) if u >= v else a + v * (c_ - a) + u * (d - c_)


def ramp_at(x, z):
    best = None
    for r in m['ramps']:
        if r['x0'] <= x <= r['x1'] and r['z0'] <= z <= r['z1']:
            a = x if r['axis'] == 'x' else z
            t = 1.0 if r['a1'] == r['a0'] else min(1.0, max(0.0, (a - r['a0']) / (r['a1'] - r['a0'])))
            h = r['h0'] + (r['h1'] - r['h0']) * t
            if best is None or h > best:
                best = h
    return best


def in_ring(ring, x, z):
    ins = False
    for i in range(len(ring)):
        a, b_ = ring[i], ring[i - 1]
        if (a[1] > z) != (b_[1] > z) and x < a[0] + (z - a[1]) / (b_[1] - a[1]) * (b_[0] - a[0]):
            ins = not ins
    return ins


xs0 = min(p[0] for p in fp) - 12; xs1 = max(p[0] for p in fp) + 12; zs0 = min(p[1] for p in fp) - 12; zs1 = max(p[1] for p in fp) + 12
nx = int((xs1 - xs0) / STEP) + 1; nz = int((zs1 - zs0) / STEP) + 1
X = lambda i: xs0 + i * STEP
Z = lambda j: zs0 + j * STEP
H = np.zeros((nz, nx)); onr = np.zeros((nz, nx), bool); free = np.ones((nz, nx), bool); inside = np.zeros((nz, nx), bool)
for j in range(nz):
    for i in range(nx):
        x, z = X(i), Z(j)
        t = terrain(x, z); s = ramp_at(x, z)
        onr[j, i] = s is not None and s + base > t
        H[j, i] = s + base if onr[j, i] else t
        inside[j, i] = in_ring(fp, x, z)
# solids of the manifest (blocking when taller than the feet)
for (x0, x1, z0, z1, top) in m['solids']:
    i0 = max(0, int(math.floor((x0 - R - xs0) / STEP))); i1 = min(nx - 1, int(math.ceil((x1 + R - xs0) / STEP)))
    j0 = max(0, int(math.floor((z0 - R - zs0) / STEP))); j1 = min(nz - 1, int(math.ceil((z1 + R - zs0) / STEP)))
    for j in range(j0, j1 + 1):
        for i in range(i0, i1 + 1):
            x, z = X(i), Z(j)
            dx = max(x0 - x, 0, x - x1); dz = max(z0 - z, 0, z - z1)
            if dx * dx + dz * dz < R * R and H[j, i] < base + top:
                free[j, i] = False
# neighbouring OSM buildings are solid prisms (not this one: >= 8 ramps makes it 'structural')
others = [b for b in zone['buildings'] if b['id'] != BID and max(p[0] for p in b['footprint']) > xs0 and min(p[0] for p in b['footprint']) < xs1
          and max(p[1] for p in b['footprint']) > zs0 and min(p[1] for p in b['footprint']) < zs1]
for ob in others:
    r = ob['footprint']
    for j in range(nz):
        for i in range(nx):
            x, z = X(i), Z(j)
            if min(p[0] for p in r) - R <= x <= max(p[0] for p in r) + R and min(p[1] for p in r) - R <= z <= max(p[1] for p in r) + R:
                if in_ring(r, x, z) or any(in_ring(r, x + ox, z + oz) for ox, oz in ((R, 0), (-R, 0), (0, R), (0, -R))):
                    free[j, i] = False


def flood(seeds, forward=True):
    seen = np.zeros((nz, nx), bool); q = deque()
    for s in seeds:
        if free[s] and not seen[s]:
            seen[s] = True; q.append(s)
    while q:
        j, i = q.popleft()
        for dj, di in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            a, c = j + dj, i + di
            if not (0 <= a < nz and 0 <= c < nx) or seen[a, c] or not free[a, c]:
                continue
            rise = (H[a, c] - H[j, i]) if forward else (H[j, i] - H[a, c])
            if rise <= RISE:
                seen[a, c] = True; q.append((a, c))
    return seen


rim = [(j, i) for j in range(nz) for i in range(nx) if j in (0, nz - 1) or i in (0, nx - 1)]
ent = flood(rim, True); out = flood(rim, False)
cell = lambda x, z: (int(round((z - zs0) / STEP)), int(round((x - xs0) / STEP)))
ok = True


def check(name, cond, extra=''):
    global ok
    ok = ok and bool(cond)
    print('%-4s %s %s' % ('ok' if cond else 'FAIL', name, extra))


print('structural (>= 8 ramps):', len(m['ramps']) >= 8, '| ramps', len(m['ramps']), 'solids', len(m['solids']), '| base', base)
for g in m['gates']:
    (ax, az), (bx, bz) = g['a'], g['b']
    run = best = 0.0
    N = 80
    for t in np.linspace(0, 1, N + 1):
        x, z = ax + (bx - ax) * t, az + (bz - az) * t
        c = cell(x, z)
        run = run + math.hypot(bx - ax, bz - az) / N if (free[c] and ent[c] and out[c]) else 0.0
        best = max(best, run)
    check('gate free and walked both ways: ' + g['name'], best >= 2.0, '(walkable width %.1f m of %.1f m between the posts)' % (best, math.hypot(bx - ax, bz - az)))
P = {'pitch centre': (-134.0, -180.3), 'west goal line': (-134.0, -126.0), 'west front walkway': (-171.5, -184.4), 'west row 1': (-173.1, -166.0),
     'west top row': (-184.1, -200.0), 'west top row by the press box': (-184.1, -188.0), 'east row 1': (-94.5, -175.0), 'east top row': (-90.3, -190.0),
     'behind west stand': (-186.5, -160.0), 'north strip': (-150.0, -241.0)}
for k, (x, z) in P.items():
    c = cell(x, z)
    check('reach and leave: ' + k, free[c] and ent[c] and out[c], 'h %.2f above base' % (H[c] - base))
# every seat: the tread in front of it is a ramp cell that is entered and left on foot
ns = bad = 0
badrows = set()
for s in m.get('seats', []):
    for t in np.linspace(0, 1, max(2, s['n'])):
        x = s['a'][0] + (s['b'][0] - s['a'][0]) * t + s['face'][0] * 0.35; z = s['a'][1] + (s['b'][1] - s['a'][1]) * t
        ns += 1
        good = False
        hr = ramp_at(x, z)                                   # exact tread height in front of the seat
        if hr is not None and 0.3 <= s['y'] - hr <= 0.6:
            for dz in (0.0, -0.25, 0.25, -0.5, 0.5):          # a walked cell of that same tread within reach
                for dx in (0.0, -0.25, 0.25):
                    c = cell(x + dx, z + dz)
                    if onr[c] and free[c] and ent[c] and out[c] and abs(H[c] - base - hr) < 0.02:
                        good = True
        if not good:
            bad += 1; badrows.add((s['stand'], s['y']))
check('seats on walkable ramps (foot 0.35 m in front, seat 0.3-0.6 m above the tread)', bad == 0, '%d seats in %d rows, %d bad %s' % (ns, len(m.get('seats', [])), bad, sorted(badrows)[:8]))
# the fence is closed apart from the gates: with both gates shut nobody reaches the pitch or the stands
keep = free.copy()
for g in m['gates']:
    (ax, az), (bx, bz) = g['a'], g['b']
    for j in range(nz):
        for i in range(nx):
            if min(ax, bx) - 0.6 <= X(i) <= max(ax, bx) + 0.6 and min(az, bz) - 0.6 <= Z(j) <= max(az, bz) + 0.6:
                free[j, i] = False
shut = flood(rim, True)
free = keep
check('perimeter closed when the gates are shut (pitch, west walkway, east rows not reached)',
      not shut[cell(-134.0, -180.3)] and not shut[cell(-171.5, -184.4)] and not shut[cell(-94.5, -175.0)])
ins_free = inside & free
trap = ins_free & ~out; unre = ins_free & ~ent
check('no enclosed walkable cell inside the footprint (cannot leave)', trap.sum() == 0, '%d cells' % trap.sum())
print('     inside cells: free %d, entered %d, never entered %d (islands nobody reaches are harmless)' % (ins_free.sum(), (ins_free & ent).sum(), unre.sum()))
for name, msk in (('trapped', trap), ('unreached', unre)):
    if msk.sum():
        js, is_ = np.nonzero(msk)
        print('     %s bbox x %.1f..%.1f z %.1f..%.1f' % (name, X(is_.min()), X(is_.max()), Z(js.min()), Z(js.max())))
above = inside & ~onr
print('     terrain above the model floor (walker stands on terrain) in %d of %d inside cells' % (above.sum(), inside.sum()))
print('RESULT', 'PASS' if ok else 'FAIL')
sys.exit(0 if ok else 1)
