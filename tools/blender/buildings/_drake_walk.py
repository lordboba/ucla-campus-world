#!/usr/bin/env python3
"""Walk check of the Drake Stadium manifest, with the game's own rules (plain Python + numpy, no Blender).

    python3 tools/blender/buildings/_drake_walk.py [manifest.json] [--png out.png]

Reproduces client/src/world/structuralAccess.ts on client/src/world/landmarks/drake_stadium.json:
  * ground probe = max(lidar terrain, highest manifest ramp + building base) (decks are not used by Drake)
  * a cell is free when a player circle (r 0.4 m) standing there touches no manifest solid higher than its feet
  * a step between 4-neighbours (0.5 m grid, 0.25 m sub-steps) obeys player/climbRule.ts canClimb
    (rise over the last 0.5 m <= 0.9 m; drops always allowed)
  * "entered" = forward flood from the SURROUNDINGS (the rim of a grid reaching FAR = 30 m beyond the footprint's
    bounding box; the game's check starts on every free cell outside the footprint within 3 m, which also counts a
    floor hanging in the air just outside the fence as "outside"), "escapes" = reverse flood
  * the manifest's `walls` are solid rectangles along their lines (world/landmarks.ts wallRunRing)
and then asks the venue's questions: is the model 'structural' (>= 8 ramps: no footprint prism)? are the gates
free? can a walker reach the track, the infield, every row of both stands and the top concourse, and get out
again? where does the lidar terrain stand ABOVE the model's walk surface (the walker is then on the terrain, not on
the model)? are the manifest's `seats` on ramps? It also applies the stricter owner-brief stair rule
(<= 0.45 m per 0.25 m step) along the aisle stairs.
"""
import json
import math
import os
import sys

import numpy as np

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
W = os.path.join(REPO, 'client', 'public', 'world')
R, STEP, SUB, MAX_CLIMB = 0.4, 0.5, 0.25, 0.9
FAR = 30.0     # the walker starts this far outside the footprint's bounding box (the game's own check: 3 m)


def load(manifest_path):
    m = json.load(open(manifest_path))
    tm = json.load(open(os.path.join(W, 'ucla.terrain.json')))
    th = np.fromfile(os.path.join(W, tm['file']), dtype='<i2').astype(float).reshape(tm['nz'], tm['nx']) * tm['scale']
    zone = json.load(open(os.path.join(W, 'ucla.json')))
    b = next(x for x in zone['buildings'] if x['id'] == m['buildingId'])
    return m, tm, th, b


def terrain(tm, th, x, z):
    c = tm['cell']
    fx = np.clip((x - tm['x0']) / c, 0, tm['nx'] - 1); fz = np.clip((z - tm['z0']) / c, 0, tm['nz'] - 1)
    i = np.minimum(np.floor(fx).astype(int), tm['nx'] - 2); j = np.minimum(np.floor(fz).astype(int), tm['nz'] - 2)
    u, v = fx - i, fz - j
    h00, h10, h01, h11 = th[j, i], th[j, i + 1], th[j + 1, i], th[j + 1, i + 1]
    return np.where(u >= v, h00 + u * (h10 - h00) + v * (h11 - h10), h00 + v * (h01 - h00) + u * (h11 - h01))


def in_ring(ring, x, z):
    inside = np.zeros(x.shape, bool)
    n = len(ring)
    for i in range(n):
        a, b = ring[i], ring[i - 1]
        if a[1] == b[1]:
            continue
        cond = ((a[1] > z) != (b[1] > z)) & (x < a[0] + (z - a[1]) / (b[1] - a[1]) * (b[0] - a[0]))
        inside ^= cond
    return inside


class Walk:
    def __init__(self, manifest_path, game=False):
        """game=True: exactly what client/tests/world/structural-access.test.ts builds (solids only, no `walls`; the
        flood starts on every free cell outside the footprint, grid margin 3 m)."""
        self.game = game
        self.m, tm, th, self.b = load(manifest_path)
        m = self.m
        self.base = tm['bases'].get(m['buildingId'], 0.0)
        fp = self.b['footprint']
        xs = [p[0] for p in fp]; zs = [p[1] for p in fp]
        mg = (3.0 if game else FAR) + 1.0
        self.x0 = math.floor((min(xs) - mg) / STEP) * STEP; self.z0 = math.floor((min(zs) - mg) / STEP) * STEP
        # fine lattice (0.25 m): every point the game's flood probes lies on it
        self.nx = int(math.ceil((max(xs) + mg - self.x0) / SUB)) + 1; self.nz = int(math.ceil((max(zs) + mg - self.z0) / SUB)) + 1
        X = self.x0 + np.arange(self.nx) * SUB; Z = self.z0 + np.arange(self.nz) * SUB
        self.X, self.Z = np.meshgrid(X, Z)
        self.T = terrain(tm, th, self.X, self.Z)
        ramp = np.full(self.T.shape, -np.inf)
        for r in m['ramps']:
            i0 = max(0, int(math.ceil((r['x0'] - self.x0) / SUB - 1e-9))); i1 = min(self.nx - 1, int(math.floor((r['x1'] - self.x0) / SUB + 1e-9)))
            j0 = max(0, int(math.ceil((r['z0'] - self.z0) / SUB - 1e-9))); j1 = min(self.nz - 1, int(math.floor((r['z1'] - self.z0) / SUB + 1e-9)))
            if i1 < i0 or j1 < j0:
                continue
            a = (self.X if r['axis'] == 'x' else self.Z)[j0:j1 + 1, i0:i1 + 1]
            t = np.ones(a.shape) if r['a1'] == r['a0'] else np.clip((a - r['a0']) / (r['a1'] - r['a0']), 0, 1)
            ramp[j0:j1 + 1, i0:i1 + 1] = np.maximum(ramp[j0:j1 + 1, i0:i1 + 1], r['h0'] + (r['h1'] - r['h0']) * t)
        self.ramp = ramp                                   # above the base; -inf = no ramp
        self.H = np.maximum(self.T, ramp + self.base)      # the game's probe (world y)
        self.on_ramp = np.isfinite(ramp)
        self.model_on_top = self.on_ramp & (ramp + self.base >= self.T - 1e-6)
        self.inside = in_ring(fp, self.X, self.Z)
        free = np.ones(self.T.shape, bool)
        for (sx0, sx1, sz0, sz1, top) in m['solids']:
            i0 = max(0, int((sx0 - R - self.x0) / SUB) - 1); i1 = min(self.nx - 1, int((sx1 + R - self.x0) / SUB) + 2)
            j0 = max(0, int((sz0 - R - self.z0) / SUB) - 1); j1 = min(self.nz - 1, int((sz1 + R - self.z0) / SUB) + 2)
            xx, zz = self.X[j0:j1 + 1, i0:i1 + 1], self.Z[j0:j1 + 1, i0:i1 + 1]
            dx = np.maximum(np.maximum(sx0 - xx, xx - sx1), 0); dz = np.maximum(np.maximum(sz0 - zz, zz - sz1), 0)
            hit = (dx * dx + dz * dz < R * R) & (self.H[j0:j1 + 1, i0:i1 + 1] < self.base + top)
            free[j0:j1 + 1, i0:i1 + 1] &= ~hit
        # oriented collision of the manifest (world/landmarks.ts: wall runs as rectangles >= 0.4 m thick, 0.05 m longer
        # at both ends; blocks as they are). collision.ts: a solid stops feet at y when y < top and y + 1.8 > bottom.
        self.nwalls = 0
        for wl in ([] if game else m.get('walls', [])):
            (ax, az), (bx, bz) = wl['a'], wl['b']
            L = math.hypot(bx - ax, bz - az)
            if L <= 0:
                continue
            tx, tz = (bx - ax) / L, (bz - az) / L
            hw, hl = max(wl['thickness'], 0.4) / 2, L / 2 + 0.05
            cx, cz = (ax + bx) / 2, (az + bz) / 2
            ext = hl + hw + R + SUB
            i0 = max(0, int((cx - ext - self.x0) / SUB)); i1 = min(self.nx - 1, int((cx + ext - self.x0) / SUB) + 1)
            j0 = max(0, int((cz - ext - self.z0) / SUB)); j1 = min(self.nz - 1, int((cz + ext - self.z0) / SUB) + 1)
            if i1 < i0 or j1 < j0:
                continue
            xx, zz = self.X[j0:j1 + 1, i0:i1 + 1] - cx, self.Z[j0:j1 + 1, i0:i1 + 1] - cz
            u, v = xx * tx + zz * tz, -xx * tz + zz * tx
            du, dv = np.maximum(np.abs(u) - hl, 0), np.maximum(np.abs(v) - hw, 0)
            Hh = self.H[j0:j1 + 1, i0:i1 + 1]
            hit = (du * du + dv * dv < R * R) & (Hh < self.base + wl['top']) & (Hh + 1.8 > self.base + wl['base'])
            free[j0:j1 + 1, i0:i1 + 1] &= ~hit
            self.nwalls += 1
        self.free = free
        self._flood()

    # -- flood on the 0.5 m cells (every second lattice point), edges in 0.25 m sub-steps
    def _edge_ok(self, d):
        """ok[j, i]: a walker on coarse cell (j, i) may step to its neighbour in direction d (0:+x 1:-x 2:+z 3:-z)."""
        H = self.H
        dj, di = ((0, 1), (0, -1), (1, 0), (-1, 0))[d]
        pad = 4
        Hp = np.pad(H, pad, mode='edge')

        def sh(k):       # H at lattice offset k sub-steps along d
            return Hp[pad + dj * k: pad + dj * k + H.shape[0], pad + di * k: pad + di * k + H.shape[1]]
        h0, h1, h2 = sh(0), sh(1), sh(2)
        # sub-step 1: feet h0 -> point 1; slope run is 0.5 m behind point 1 = offset -1
        ok1 = (h1 <= h0) | (h1 - sh(-1) <= MAX_CLIMB)
        # sub-step 2: feet h1 (probe(x, z, feet) = ground there) -> point 2; 0.5 m behind = offset 0
        ok2 = (h2 <= h1) | (h2 - h0 <= MAX_CLIMB)
        fp = np.pad(self.free, pad, mode='constant', constant_values=False)
        f2 = fp[pad + dj * 2: pad + dj * 2 + H.shape[0], pad + di * 2: pad + di * 2 + H.shape[1]]
        return ok1 & ok2 & self.free & f2

    def _flood(self):
        from collections import deque
        ok = [self._edge_ok(d)[::2, ::2] for d in range(4)]
        self.okd = ok
        free = self.free[::2, ::2]; inside = self.inside[::2, ::2]
        nz, nx = free.shape
        D = ((0, 1), (0, -1), (1, 0), (-1, 0)); OPP = (1, 0, 3, 2)
        out = {}
        for reverse in (False, True):
            seen = np.zeros(free.shape, bool)
            seen[:2, :] = seen[-2:, :] = True; seen[:, :2] = seen[:, -2:] = True     # the surroundings, FAR away
            if self.game:
                seen[:] = True
            seen &= free & ~inside
            q = deque(zip(*np.nonzero(seen)))
            seen = seen.copy()
            while q:
                j, i = q.popleft()
                for d, (dj, di) in enumerate(D):
                    jj, ii = j + dj, i + di
                    if jj < 0 or ii < 0 or jj >= nz or ii >= nx or seen[jj, ii]:
                        continue
                    good = ok[OPP[d]][jj, ii] if reverse else ok[d][j, i]
                    if good:
                        seen[jj, ii] = True; q.append((jj, ii))
            out[reverse] = seen
        self.entered, self.escapes = out[False], out[True]
        self.cfree, self.cinside = free, inside
        self.cX, self.cZ = self.X[::2, ::2], self.Z[::2, ::2]
        self.cH = self.H[::2, ::2]; self.cramp = self.ramp[::2, ::2]; self.con_ramp = self.on_ramp[::2, ::2]
        self.cmodel = self.model_on_top[::2, ::2]
        self.ok = self.entered & self.escapes & free

    def region(self, x0, x1, z0, z1):
        return (self.cX >= x0) & (self.cX <= x1) & (self.cZ >= z0) & (self.cZ <= z1)

    def frac(self, mask, what=None):
        what = self.ok if what is None else what
        n = int(mask.sum())
        return (int((mask & what).sum()), n)


def main():
    png = sys.argv[sys.argv.index('--png') + 1] if '--png' in sys.argv else None
    args = [a for a in sys.argv[1:] if not a.startswith('--') and a != png]
    path = args[0] if args else os.path.join(REPO, 'client', 'src', 'world', 'landmarks', 'drake_stadium.json')
    game = '--game' in sys.argv
    w = Walk(path, game)
    if game:
        print('MODE --game: solids only, flood from every free cell within 3 m outside the footprint (structural-access.test.ts)')
    m = w.m
    fails = []
    print('manifest %s: %d solids, %d ramps, %.1f kB; base %.2f; structural (>= 8 ramps): %s; walls: %d (the game runs structuralAccess sealing: %s)' % (
        os.path.basename(path), len(m['solids']), len(m['ramps']), os.path.getsize(path) / 1e3, w.base, len(m['ramps']) >= 8,
        len(m.get('walls', [])), not m.get('walls')))
    ins = w.cinside & w.cfree
    trapped = ins & ~w.escapes
    walked = ins & w.ok & w.con_ramp
    print('cells inside the footprint: %d free, %d trapped (cannot walk out), %d ramp cells entered and left on foot -> walkable=%s' % (
        ins.sum(), trapped.sum(), walked.sum(), bool(walked.sum())))
    if trapped.sum():
        js, is_ = np.nonzero(trapped)
        print('  trapped bbox x %.1f..%.1f z %.1f..%.1f' % (w.cX[js, is_].min(), w.cX[js, is_].max(), w.cZ[js, is_].min(), w.cZ[js, is_].max()))
        fails.append('%d trapped cells' % trapped.sum())
    # terrain against the model's walk surface
    d = (w.T - (w.ramp + w.base))[w.on_ramp & w.inside]
    print('lidar terrain minus model walk surface over the ramps inside the footprint: min %.2f  p50 %.2f  p95 %.2f  max %.2f m; terrain above the model on %.1f%% of ramp area (> 0.3 m: %.1f%%)' % (
        d.min(), np.percentile(d, 50), np.percentile(d, 95), d.max(), 100 * (d > 0.02).mean(), 100 * (d > 0.3).mean()))
    if game:        # the small grid of the game's check: only the trapped-cell question is asked
        print('RESULT (--game):', 'OK: no seals needed' if not fails else 'FAIL: ' + '; '.join(fails))
        return w
    wc = os.path.join(REPO, 'data', 'arch', m['slug'], 'walkcheck.json')
    notes = json.load(open(wc)) if os.path.exists(wc) else {}
    if trapped.sum():
        js, is_ = np.nonzero(trapped)
        print('  trapped cells (x, z):', [(float(w.cX[j, i]), float(w.cZ[j, i])) for j, i in list(zip(js, is_))[:12]])
    # where does a walker actually step across the footprint's outline (outside cell -> inside cell, by the climb rule)?
    D = ((0, 1), (0, -1), (1, 0), (-1, 0))
    cross = []
    for d, (dj, di) in enumerate(D):
        src = w.entered & w.cfree & ~w.cinside & w.okd[d]
        dst = np.zeros_like(src)
        if dj == 1: dst[1:, :] = src[:-1, :]
        elif dj == -1: dst[:-1, :] = src[1:, :]
        elif di == 1: dst[:, 1:] = src[:, :-1]
        else: dst[:, :-1] = src[:, 1:]
        js, is_ = np.nonzero(dst & w.cinside)
        cross += [(float(w.cX[j, i]), float(w.cZ[j, i])) for j, i in zip(js, is_)]
    cross = sorted(set(cross))
    groups = []
    for c in cross:                                   # cluster within 3 m
        for g in groups:
            if any(math.hypot(c[0] - q[0], c[1] - q[1]) <= 3.0 for q in g):
                g.append(c); break
        else:
            groups.append([c])
    merged = True
    while merged:
        merged = False
        for a_ in range(len(groups)):
            for b2 in range(a_ + 1, len(groups)):
                if any(math.hypot(p_[0] - q[0], p_[1] - q[1]) <= 3.0 for p_ in groups[a_] for q in groups[b2]):
                    groups[a_] += groups.pop(b2); merged = True; break
            if merged:
                break
    print('ways in on foot (crossings of the footprint outline): %d cells in %d places' % (len(cross), len(groups)))
    for g in groups:
        xs = [q[0] for q in g]; zs = [q[1] for q in g]
        print('   x %.1f..%.1f  z %.1f..%.1f  (%d cells)' % (min(xs), max(xs), min(zs), max(zs), len(g)))
    for name, (x0, x1, z0, z1) in notes.get('regions', {}).items():
        reg = w.region(x0, x1, z0, z1)
        a, n = w.frac(reg & w.cfree)
        onm = int((reg & w.cmodel).sum())
        print('  %-22s reachable+leavable %5d / %5d free cells (%.0f%%), model surface on top in %d of %d cells' % (name, a, n, 100 * a / max(n, 1), onm, int(reg.sum())))
        if n == 0 or a / n < notes.get('min', 0.9):
            fails.append('region %s only %d/%d walkable' % (name, a, n))
    for g in m.get('gates', []):
        (ax, az), (bx, bz) = g['a'], g['b']
        n = max(2, int(math.hypot(bx - ax, bz - az) / 0.25))
        run = best = 0; blocked = 0
        for k in range(n + 1):
            x = ax + (bx - ax) * k / n; z = az + (bz - az) * k / n
            j = int(round((z - w.z0) / STEP)); i = int(round((x - w.x0) / STEP))
            jf = int(round((z - w.z0) / SUB)); i_f = int(round((x - w.x0) / SUB))
            good = bool(w.free[jf, i_f]) and bool(w.ok[j, i])
            blocked += 0 if w.free[jf, i_f] else 1
            run = run + 1 if good else 0
            best = max(best, run)
        print('  gate %-8s %.1f m between its posts: clear walkable width for a 0.8 m wide walker %.2f m (%d of %d samples within 0.4 m of a post / wall)' % (
            g['name'], math.hypot(bx - ax, bz - az), best * 0.25, blocked, n + 1))
        if best * 0.25 < 1.5:
            fails.append('gate %s blocked' % g['name'])
    # the owner brief's stair rule along each declared walk line: <= 0.45 m per 0.25 m step
    for ln in notes.get('lines', []):
        pts = ln['pts']; hs = []; L = 0.0
        for (ax, az), (bx, bz) in zip(pts, pts[1:]):
            l = math.hypot(bx - ax, bz - az); n = max(1, int(l / 0.25)); L += l
            for k in range(n + 1):
                x = ax + (bx - ax) * k / n; z = az + (bz - az) * k / n
                jf = int(round((z - w.z0) / SUB)); i_f = int(round((x - w.x0) / SUB))
                hs.append(w.H[jf, i_f] if w.free[jf, i_f] else float('nan'))
        hs = np.array(hs); st = np.diff(hs)
        bad = int(np.isnan(hs).sum())
        print('  line %-44s %3.0f m, height %6.2f -> %6.2f, largest step up %.2f m / down %.2f m per 0.25 m, blocked samples %d' % (
            ln['name'], L, hs[0] - w.base, hs[-1] - w.base, np.nanmax(st), -np.nanmin(st), bad))
        if bad or np.nanmax(np.abs(st)) > 0.45:
            fails.append('line %s' % ln['name'])
    seats = m.get('seats', [])
    if seats:
        tot = 0; off = 0; unreach = 0
        for s in seats:
            (ax, az), (bx, bz), n = s['a'], s['b'], s['n']
            for k in range(n):
                t = (k + 0.5) / n
                x = ax + (bx - ax) * t; z = az + (bz - az) * t
                jf = int(round((z - w.z0) / SUB)); i_f = int(round((x - w.x0) / SUB))
                tot += 1
                fx, fz = s.get('facing', [0, 0])
                xs_, zs_ = x + 0.45 * fx, z + 0.45 * fz          # where one stands in front of the seat
                if not w.on_ramp[jf, i_f] or abs(w.ramp[jf, i_f] - s['y']) > 0.05:
                    off += 1
                elif not any(w.ok[int(round((z + q * fz - w.z0) / STEP)), int(round((x + q * fx - w.x0) / STEP))] for q in (0.0, 0.25, 0.45)):
                    unreach += 1
        print('seats: %d bench segments, %d seats; %d not on a ramp at their row height, %d whose place (the seat or up to 0.45 m in front of it) a walker cannot reach' % (len(seats), tot, off, unreach))
        if off:
            fails.append('%d seats off ramps' % off)
        if unreach > tot * 0.02:
            fails.append('%d seats unreachable' % unreach)
    if png:
        out = png
        img = np.zeros(w.cfree.shape + (3,), np.uint8)
        img[...] = (40, 40, 40)
        img[w.cinside] = (70, 70, 70)
        img[w.ok & w.cinside] = (60, 150, 60)
        img[w.ok & w.cinside & w.cmodel] = (80, 200, 220)
        img[~w.cfree] = (0, 0, 0)
        img[trapped] = (255, 0, 0)
        img[w.cinside & w.cfree & ~w.entered & w.escapes] = (255, 160, 0)
        try:
            from PIL import Image
            Image.fromarray(np.repeat(np.repeat(img, 2, 0), 2, 1)).save(out)
            print('map:', out, '(north up; cyan = walkable on the model, green = walkable on terrain, orange = cannot be reached, red = trapped, black = solid)')
        except Exception as e:  # noqa: BLE001
            print('no png:', e)
    print('RESULT:', 'OK' if not fails else 'FAIL: ' + '; '.join(fails))
    return w


if __name__ == '__main__':
    main()
