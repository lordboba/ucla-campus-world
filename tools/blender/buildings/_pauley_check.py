#!/usr/bin/env python3
"""Checks of the Pauley Pavilion landmark manifest against the game data (plain Python, no Blender):

  python3 tools/blender/buildings/_pauley_check.py        -> data/arch/pauley_pavilion/check.json, exit 1 on a failure

  * the landmark stays NON-structural (fewer ramps than landmarks.ts STRUCTURAL_RAMPS): the footprint prism stays solid;
  * every modelled entrance lies on the OSM footprint edge, faces outwards, and a walker can stand 0.6 .. 3 m in front of
    it: outside the footprint, clear of every manifest solid, on ground within 0.25 m of the model's ground;
  * each OSM entrance node of the building has a modelled door group within 2.5 m;
  * each entrance can be reached from the nearest campus path over ground that never steps more than 0.45 m per 0.25 m
    and never crosses the footprint or a solid (straight walk, then a detour grid search if that is blocked);
  * the statue: its solid is outside the footprint, at least 1.5 m clear of the wall behind it and of Bruin Walk's edge,
    and can be walked all round;
  * the plaza / apron: terrain within 0.25 m of the paving level everywhere (so the game ground does not bury it).
"""

import json
import math
import os
import sys
from collections import deque

import numpy as np

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
W = os.path.join(REPO, 'client', 'public', 'world')
M = json.load(open(os.path.join(REPO, 'client', 'src', 'world', 'landmarks', 'pauley_pavilion.json')))
Z = json.load(open(os.path.join(W, 'ucla.json')))
T = json.load(open(os.path.join(W, 'ucla.terrain.json')))
H = (np.fromfile(os.path.join(W, 'ucla.terrain.bin'), dtype='<i2').astype(float) * T['scale']).reshape(T['nz'], T['nx'])
BASE = T['bases'][M['buildingId']]
STRUCTURAL_RAMPS = 8
PAVING = 0.05
BLD = next(b for b in Z['buildings'] if b['id'] == M['buildingId'])
FP = BLD['footprint']


def ground(x, z):
    c = T['cell']
    fx = min(max((x - T['x0']) / c, 0), T['nx'] - 1.001); fz = min(max((z - T['z0']) / c, 0), T['nz'] - 1.001)
    i, j = int(fx), int(fz); u, v = fx - i, fz - j
    h00, h10, h01, h11 = H[j, i], H[j, i + 1], H[j + 1, i], H[j + 1, i + 1]
    return float(h00 + u * (h10 - h00) + v * (h11 - h10) if u >= v else h00 + v * (h01 - h00) + u * (h11 - h01)) - BASE


def inside(ring, x, z):
    r = False
    for i in range(len(ring)):
        a, b = ring[i], ring[i - 1]
        if (a[1] > z) != (b[1] > z) and x < a[0] + (z - a[1]) / (b[1] - a[1]) * (b[0] - a[0]):
            r = not r
    return r


def seg_dist(a, b, x, z):
    dx, dz = b[0] - a[0], b[1] - a[1]
    l2 = dx * dx + dz * dz
    t = 0 if l2 == 0 else min(1, max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / l2))
    return math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)


def edge_dist(ring, x, z):
    return min(seg_dist(ring[i - 1], ring[i], x, z) for i in range(len(ring)))


OTHERS = [b['footprint'] for b in Z['buildings'] if b['id'] != M['buildingId'] and min(p[0] for p in b['footprint']) < -150 and max(p[0] for p in b['footprint']) > -360
          and min(p[1] for p in b['footprint']) < 170 and max(p[1] for p in b['footprint']) > -40]


def blocked(x, z, r=0.3):
    if inside(FP, x, z) or edge_dist(FP, x, z) < r:
        return 'footprint'
    for s in M['solids']:
        if s[0] - r <= x <= s[1] + r and s[2] - r <= z <= s[3] + r:
            return 'solid'
    for w in M.get('walls', []) + M.get('blocks', []):
        return 'walls/blocks present (not expected)'
    for o in OTHERS:
        if inside(o, x, z):
            return 'other building'
    return None


fails, out = [], {}


def check(ok, msg):
    if not ok:
        fails.append(msg)
    return bool(ok)


# ---- structural rule
out['ramps'] = len(M['ramps']); out['structural'] = len(M['ramps']) >= STRUCTURAL_RAMPS
check(not out['structural'], 'landmark became structural (%d ramps): the building would be walk-through' % len(M['ramps']))
check(not M.get('walls') and not M.get('blocks') and not M.get('decks'), 'unexpected walls / blocks / decks')

# ---- paths near the building (for reachability)
PATHS = []
for p in Z['paths']:
    pts = p.get('points') or []
    if any(-345 < q[0] < -170 and -15 < q[1] < 150 for q in pts):
        PATHS.append(p)


def nearest_path_point(x, z):
    best = None
    for p in PATHS:
        pts = p['points']
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            dx, dz = b[0] - a[0], b[1] - a[1]
            l2 = dx * dx + dz * dz
            t = 0 if l2 == 0 else min(1, max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / l2))
            q = (a[0] + dx * t, a[1] + dz * t)
            d = math.hypot(q[0] - x, q[1] - z)
            if not blocked(*q) and (best is None or d < best[0]):
                best = (d, q, p['id'], p.get('name') or p.get('kind'))
    return best


def walk(a, b, step=0.25):
    """BFS on a 0.25 m grid from a to b: free cells, height steps <= 0.45 m. Returns (reached, path length, max step)."""
    x0, x1 = min(a[0], b[0]) - 12, max(a[0], b[0]) + 12
    z0, z1 = min(a[1], b[1]) - 12, max(a[1], b[1]) + 12
    nx, nz = int((x1 - x0) / step) + 1, int((z1 - z0) / step) + 1
    key = lambda p: (int(round((p[0] - x0) / step)), int(round((p[1] - z0) / step)))
    s, g = key(a), key(b)
    seen = {s: (None, 0.0)}
    dq = deque([s])
    hcache = {}

    def hh(c):
        if c not in hcache:
            x, z = x0 + c[0] * step, z0 + c[1] * step
            hcache[c] = None if blocked(x, z) else ground(x, z)
        return hcache[c]
    worst = 0.0
    while dq:
        c = dq.popleft()
        if c == g:
            n, k = 0, c
            while seen[k][0] is not None:
                worst = max(worst, seen[k][1]); k = seen[k][0]; n += 1
            return True, round(n * step, 1), round(worst, 3)
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            e = (c[0] + d[0], c[1] + d[1])
            if e in seen or not (0 <= e[0] < nx and 0 <= e[1] < nz):
                continue
            he, hc = hh(e), hh(c)
            if he is None or hc is None or abs(he - hc) > 0.45:
                continue
            seen[e] = (c, abs(he - hc))
            dq.append(e)
    return False, None, None


# ---- entrances
osm_nodes = BLD.get('entrances', [])
ents = []
for e in M['entrances']:
    x, z = e['x'], e['z']
    fx, fz = e['facing']
    r = dict(name=e['name'], x=x, z=z)
    r['edgeDistance'] = round(edge_dist(FP, x, z), 2)
    check(r['edgeDistance'] <= 0.6, '%s: %.2f m off the footprint edge' % (e['name'], r['edgeDistance']))
    check(not inside(FP, x + fx * 1.0, z + fz * 1.0), '%s: does not face outwards' % e['name'])
    stand = []
    for d in (0.6, 1.0, 1.5, 2.0, 3.0):
        px, pz = x + fx * d, z + fz * d
        bl = blocked(px, pz)
        g = ground(px, pz)
        stand.append(dict(d=d, blocked=bl, ground=round(g, 2)))
        check(bl is None, '%s: %s %.1f m in front of the doors' % (e['name'], bl, d))
        check(abs(g - PAVING) <= 0.25, '%s: ground %.2f m vs paving %.2f m, %.1f m in front' % (e['name'], g, PAVING, d))
    r['inFront'] = stand
    front = (x + fx * 1.0, z + fz * 1.0)
    np_ = nearest_path_point(*front)
    r['nearestPath'] = dict(id=np_[2], name=np_[3], distance=round(np_[0], 1))
    ok, ln, worst = walk(np_[1], front)
    r['reachable'] = dict(ok=ok, walk_m=ln, maxStep_m=worst)
    check(ok, '%s: not reachable from %s' % (e['name'], np_[2]))
    ents.append(r)
out['entrances'] = ents
out['osmEntranceNodes'] = []
for nx_, nz_ in osm_nodes:
    d = min(math.hypot(e['x'] - nx_, e['z'] - nz_) for e in M['entrances'])
    out['osmEntranceNodes'].append(dict(x=nx_, z=nz_, nearestModelledDoor_m=round(d, 2)))
    check(d <= 2.5, 'OSM entrance node (%.1f, %.1f): nearest modelled door %.1f m away' % (nx_, nz_, d))

# ---- statue
st = M['statue'][0]
sol = min(M['solids'], key=lambda s: abs((s[0] + s[1]) / 2 - st['x']) + abs((s[2] + s[3]) / 2 - st['z']))
corners = [(sol[0], sol[2]), (sol[1], sol[2]), (sol[1], sol[3]), (sol[0], sol[3])]
bw = next(p for p in Z['paths'] if p['id'] == 'way/128137518')
d_walk = min(seg_dist(bw['points'][i], bw['points'][i + 1], cx, cz) for i in range(len(bw['points']) - 1) for cx, cz in corners) - bw['width'] / 2
d_wall = min(edge_dist(FP, cx, cz) for cx, cz in corners)
out['statue'] = dict(x=st['x'], z=st['z'], feet_y=st['y'], top_y=round(st['y'] + st['height'], 2), solid=sol, ground=round(ground(st['x'], st['z']), 2),
                     clearToWall_m=round(d_wall, 2), clearToBruinWalkEdge_m=round(d_walk, 2), solidOutsideFootprint=not any(inside(FP, *c) for c in corners))
check(out['statue']['solidOutsideFootprint'], 'statue solid overlaps the footprint')
check(d_wall >= 1.5, 'statue: only %.2f m to the wall' % d_wall)
check(d_walk >= 1.5, 'statue: only %.2f m to the edge of Bruin Walk' % d_walk)
check(abs(sol[4] - (st['y'] + st['height'])) < 0.2, 'statue solid top %.2f vs figure top %.2f' % (sol[4], st['y'] + st['height']))
ring_ok = True
for k in range(48):                                  # walk all round it, 0.9 m off the plinth
    a = 2 * math.pi * k / 48
    px, pz = st['x'] + math.cos(a) * 1.75, st['z'] + math.sin(a) * 1.75
    if blocked(px, pz):
        ring_ok = False
out['statue']['walkAllRound'] = ring_ok
check(ring_ok, 'statue cannot be walked all round')
ok, ln, worst = walk(nearest_path_point(st['x'], st['z'] - 4)[1], (st['x'], sol[2] - 0.8))
out['statue']['reachableFromPath'] = dict(ok=ok, walk_m=ln, maxStep_m=worst)
check(ok, 'statue front not reachable from the path')

# ---- apron / plaza level
ap = M['apron']
xs = [p[0] for p in ap]; zs = [p[1] for p in ap]
dev = []
x = min(xs)
while x <= max(xs):
    z = min(zs)
    while z <= max(zs):
        if inside(ap, x, z) and not inside(FP, x, z):
            dev.append((ground(x, z), x, z))
        z += 1.0
    x += 1.0
lo, hi = min(dev), max(dev)
out['apron'] = dict(samples=len(dev), groundMin=dict(h=round(lo[0], 2), x=lo[1], z=lo[2]), groundMax=dict(h=round(hi[0], 2), x=hi[1], z=hi[2]), paving=PAVING,
                    buriedShare=round(sum(1 for d in dev if d[0] > PAVING) / len(dev), 3))
check(hi[0] - PAVING <= 0.25 and PAVING - lo[0] <= 0.25, 'apron ground %.2f..%.2f m vs paving %.2f m' % (lo[0], hi[0], PAVING))

out['base_game_y'] = BASE
out['failures'] = fails
dst = os.path.join(REPO, 'data', 'arch', 'pauley_pavilion', 'check.json')
json.dump(out, open(dst, 'w'), indent=1)
print(json.dumps({k: v for k, v in out.items() if k != 'entrances'}, indent=1))
for e in ents:
    print('%-52s edge %.2f  path %s %.1f m  reach %s' % (e['name'][:52], e['edgeDistance'], e['nearestPath']['id'], e['nearestPath']['distance'], e['reachable']))
print('FAILURES' if fails else 'ALL OK', *fails, sep='\n  ')
sys.exit(1 if fails else 0)
