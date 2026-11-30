"""Plan Street View reference frames for campus buildings: one view per main wall.

    python procgen/streetview/sv_plan.py points OUT.json [--slugs a,b]   # crawl points for sv_browser.js svCrawl
    python procgen/streetview/sv_plan.py choose META.json OUT_DIR        # pick a panorama per wall -> views_<slug>.json
    python procgen/streetview/sv_plan.py finish OUT_DIR                  # after sv_frame.py: poses in the model frame

Walls = footprint edge runs facing the same way (8-direction), >= 8 m, longest four per building.
A panorama qualifies for a wall when it is 10-70 m in front of it and the lidar surface (roofs,
trees: data/procgen/campus_dsm.npz) leaves >= 55 % of the wall's sample points in clear sight.
Score: visibility x squareness x distance preference (~30 m). Street View poses (Google SfM) are
accurate to about a metre, so the visibility test is reliable, unlike the phone-GPS Mapillary ones.

Google imagery: reference only, on this machine. data/procgen/streetview/ is git-ignored; never
commit or ship it.
"""

import argparse
import importlib.util
import json
import math
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
PROCGEN = os.path.dirname(HERE)
TOOLS = os.path.dirname(PROCGEN)
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')
_s = importlib.util.spec_from_file_location('site_data', os.path.join(TOOLS, 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)
sys.path.insert(0, PROCGEN)
from photo_compare import _sample, dsm  # noqa: E402


def walls(slug):
    """Main walls in the TRUE (lidar) frame: [(mid(x, y), normal, length, edge points)]."""
    P = json.load(open(os.path.join(DATA, 'params', slug + '.json')))
    sx, sy = P.get('shift', [0, 0])
    b = site_data.find_building(P['osm'])
    es = site_data.edges(b)
    groups = []
    for e in es:
        (ax, ay), (bx, by) = e['p0'], e['p1']
        L = e['length']
        if L < 1:
            continue
        n = ((by - ay) / L, -(bx - ax) / L)
        g = next((g for g in groups if g['facing'] == e['facing'] and math.hypot(g['mx'] - (ax + bx) / 2, g['my'] - (ay + by) / 2) < 40), None)
        if g is None:
            g = dict(facing=e['facing'], segs=[], L=0.0, mx=(ax + bx) / 2, my=(ay + by) / 2)
            groups.append(g)
        g['segs'].append(((ax + sx, ay + sy), (bx + sx, by + sy), n, L))
        g['L'] += L
    out = []
    for g in sorted(groups, key=lambda g: -g['L'])[:4]:
        if g['L'] < 8:
            continue
        seg = max(g['segs'], key=lambda s: s[3])
        (ax, ay), (bx, by), n, L = seg
        out.append(dict(facing=g['facing'], mid=((ax + bx) / 2, (ay + by) / 2), n=n, L=g['L'], segs=g['segs']))
    eave = max([float(p['eave']) for p in P['parts']] or [8.0])
    return out, P['source']['ground']['median'], eave, (sx, sy)


def cmd_points(out, slugs):
    sel = json.load(open(os.path.join(DATA, 'campus.json')))
    pts = {}
    for s in sel:
        if slugs and s['slug'] not in slugs:
            continue
        if not os.path.exists(os.path.join(DATA, 'params', s['slug'] + '.json')):
            continue
        ws, _, _, _ = walls(s['slug'])
        for w in ws:
            X, Y = w['mid'][0] + w['n'][0] * 22, w['mid'][1] + w['n'][1] * 22
            lat, lon = site_data.game_to_geo(X, -Y)
            pts[(round(lat, 4), round(lon, 4))] = 1
    json.dump([list(k) for k in pts], open(out, 'w'))
    print(len(pts), 'crawl points ->', out)


def vis_to_wall(cam, cz, w, ground, eave):
    D = dsm()
    pts = []
    for (a, b, n, L) in w['segs']:
        for t in np.arange(1.0, L, 2.5):
            px, py = a[0] + (b[0] - a[0]) * t / L + n[0] * 0.3, a[1] + (b[1] - a[1]) * t / L + n[1] * 0.3
            if (cam[0] - px) * n[0] + (cam[1] - py) * n[1] <= 2:
                continue
            pts.append((px, py, ground + min(0.55 * eave, 12)))
    if len(pts) < 3:
        return 0.0
    ok = 0
    for p in pts:
        dist = math.hypot(p[0] - cam[0], p[1] - cam[1])
        ts = np.arange(1.0, max(1.1, dist - 1.5), 0.75) / dist
        sx = cam[0] + (p[0] - cam[0]) * ts; sy = cam[1] + (p[1] - cam[1]) * ts; sz = cz + (p[2] - cz) * ts
        ok += not np.any(_sample(D['dsm'], sx, sy) > sz + 0.4)
    return ok / len(pts)


MAXD, MINV = float(os.environ.get("SV_MAXD", 70)), float(os.environ.get("SV_MINV", 0.55))


def cmd_choose(meta_path, out_dir):
    metas = json.load(open(meta_path))
    if isinstance(metas, dict):
        metas = list(metas.values())
    for m in metas:
        m['X'], m['Y'] = site_data.geo_to_blender(m['lat'], m['lon'])
    PX = np.array([m['X'] for m in metas]); PY = np.array([m['Y'] for m in metas])
    sel = json.load(open(os.path.join(DATA, 'campus.json')))
    D = dsm()
    os.makedirs(out_dir, exist_ok=True)
    plan, used = {}, set()
    for s in sel:
        if not os.path.exists(os.path.join(DATA, 'params', s['slug'] + '.json')):
            continue
        ws, ground, eave, _ = walls(s['slug'])
        views = []
        for k, w in enumerate(ws):
            d = np.hypot(PX - w['mid'][0], PY - w['mid'][1])
            best = None
            for i in np.where((d > 10) & (d < MAXD))[0]:
                m = metas[i]
                front = (m['X'] - w['mid'][0]) * w['n'][0] + (m['Y'] - w['mid'][1]) * w['n'][1]
                if front < 6:
                    continue
                cz = float(_sample(D['dtm'], np.array([m['X']]), np.array([m['Y']]))[0]) + 2.5
                v = vis_to_wall((m['X'], m['Y']), cz, w, ground, eave)
                if v < MINV:
                    continue
                square = front / d[i]
                score = v * square / (1 + abs(d[i] - 30) / 30)
                if best is None or score > best[0]:
                    best = (score, m, d[i], v, cz)
            if best is None:
                continue
            score, m, dist, v, cz = best
            # aim at the wall centre, frame its length (capped) and height
            tx, ty = w['mid']
            gx, gz = tx - 0.0, -ty
            half = min(w['L'], 60) / 2 + 3
            fov = max(45.0, min(95.0, math.degrees(2 * math.atan(half / dist))))
            pitch = max(0.0, min(30.0, math.degrees(math.atan((ground + eave * 0.5 - cz) / dist))))
            views.append(dict(name='%s_%s' % (s['slug'], w['facing']), pano=m['id'], target=[round(tx, 2), round(-ty, 2)],
                              pitch=round(pitch, 1), fov=round(fov, 1), w=1280, h=900, height=round(cz - ground, 2),
                              note='%s wall, %.0f m, %.0f%% clear, pano %s' % (w['facing'], dist, v * 100, m.get('date', '?'))))
            used.add(m['id'])
        if views:
            json.dump(views, open(os.path.join(out_dir, 'views_%s.json' % s['slug']), 'w'), indent=1)
        plan[s['slug']] = len(views)
    json.dump(sorted(used), open(os.path.join(out_dir, 'panos_needed.json'), 'w'))
    have = sum(1 for v in plan.values() if v)
    print('views for %d of %d buildings (%d views), %d panoramas to fetch' % (have, len(plan), sum(plan.values()), len(used)))


def cmd_finish(out_dir):
    """sv_frame poses are at the panorama's true position; the models are in the OSM frame
    (offset by the building's lidar shift), so move each camera by -shift for the renders."""
    n = 0
    for slug in os.listdir(out_dir):
        pj = os.path.join(out_dir, slug, 'poses.json')
        if not os.path.isfile(pj):
            continue
        P = json.load(open(os.path.join(DATA, 'params', slug + '.json')))
        sx, sy = P.get('shift', [0, 0])
        poses = json.load(open(pj))
        for p in poses:
            X, Y = site_data.geo_to_blender(p.get('true_lat', p['lat']), p.get('true_lon', p['lon']))
            p.setdefault('true_lat', p['lat']); p.setdefault('true_lon', p['lon'])
            p['lat'], p['lon'] = site_data.game_to_geo(X - sx, -(Y - sy))
            n += 1
        json.dump(poses, open(pj, 'w'), indent=1)
    print('finished', n, 'poses')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['points', 'choose', 'finish'])
    ap.add_argument('a')
    ap.add_argument('b', nargs='?')
    ap.add_argument('--slugs', default=None)
    a = ap.parse_args()
    if a.cmd == 'points':
        cmd_points(a.a, set(a.slugs.split(',')) if a.slugs else None)
    elif a.cmd == 'choose':
        cmd_choose(a.a, a.b)
    else:
        cmd_finish(a.a)


if __name__ == '__main__':
    main()
