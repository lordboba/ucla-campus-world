"""Real photo next to our render from the same camera, for every campus building.

    MLY_TOKEN_FILE=... python procgen/photo_compare.py pick   [--per 3]   # choose Mapillary photos, save + poses
    python procgen/photo_compare.py render [--jobs 8]                     # render each model from each photo pose
    python procgen/photo_compare.py pairs  OUT_DIR                        # [photo | render] images + index.json

Photos are Mapillary (CC BY-SA 4.0; credit the contributor and Mapillary when shown). A photo is
used for a building when the camera is 8-80 m from it, the building's centre is inside the frame,
and it is a normal (non-panorama) camera. Up to --per photos per building, spread out (different
sides / > 15 m apart), best first: squarer view, 15-45 m away. Pose = Mapillary's computed
position and rotation (phone GPS refined by their SfM; typically within a few metres), camera
1.6 m above the ground.
"""

import argparse
import concurrent.futures as cf
import importlib.util
import json
import math
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')
PHOTOS = os.path.join(DATA, 'photos')
_s = importlib.util.spec_from_file_location('site_data', os.path.join(TOOLS, 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)

FIELDS = ('id,computed_geometry,geometry,computed_compass_angle,compass_angle,computed_rotation,camera_type,'
          'camera_parameters,width,height,captured_at,creator,thumb_1024_url,is_pano')


def token():
    return open(os.environ['MLY_TOKEN_FILE']).read().strip()


def api(path, **params):
    params['access_token'] = token()
    with urllib.request.urlopen('https://graph.mapillary.com' + path + '?' + urllib.parse.urlencode(params), timeout=60) as r:
        return json.load(r)


def rodrigues(r):
    r = np.asarray(r, float)
    th = np.linalg.norm(r)
    if th < 1e-12:
        return np.eye(3)
    k = r / th
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + math.sin(th) * K + (1 - math.cos(th)) * K @ K


def pose_of(im):
    """heading (deg from north), pitch (deg, up +), fov of the long side (deg) from Mapillary fields."""
    heading = im.get('computed_compass_angle', im.get('compass_angle'))
    pitch = 0.0
    if im.get('computed_rotation'):
        R = rodrigues(im['computed_rotation'])        # world (E, N, U) -> camera (right, down, forward)
        f = R.T @ np.array([0.0, 0.0, 1.0])
        pitch = math.degrees(math.asin(max(-1.0, min(1.0, f[2]))))
        heading = math.degrees(math.atan2(f[0], f[1])) % 360
    cp = im.get('camera_parameters') or [0.8]
    fov = math.degrees(2 * math.atan(0.5 / cp[0]))
    return heading, pitch, fov


_DSM = None


def dsm():
    global _DSM
    if _DSM is None:
        _DSM = dict(np.load(os.path.join(DATA, 'campus_dsm.npz')))
    return _DSM


def _sample(grid, X, Y):
    D = dsm()
    ix = np.clip(((X - D['x0']) / D['cell']).astype(int), 0, grid.shape[1] - 1)
    iy = np.clip(((Y - D['y0']) / D['cell']).astype(int), 0, grid.shape[0] - 1)
    return grid[iy, ix]


def visibility(cam, heading, pitch, fov, w, h, fp_true, ground, eave, occlude=True):
    """(share of in-frame wall points with a clear line of sight, share of the frame the visible
    walls span, number of in-frame points). Wall points every 2 m along the walls facing the camera,
    at 3 m and at 60 % of the eave; a ray is blocked where the lidar surface (roofs, trees) rises
    above it before it reaches the wall."""
    D = dsm()
    cx, cy = cam
    cz = float(_sample(D['dtm'], np.array([cx]), np.array([cy]))[0]) + 1.6
    hr, pr = math.radians(heading), math.radians(pitch)
    f = np.array([math.sin(hr) * math.cos(pr), math.cos(hr) * math.cos(pr), math.sin(pr)])
    r = np.array([math.cos(hr), -math.sin(hr), 0.0])
    u = np.cross(r, f)
    hf = math.radians(fov) if w >= h else 2 * math.atan(math.tan(math.radians(fov) / 2) * w / h)
    vf = 2 * math.atan(math.tan(hf / 2) * h / w)
    pts = []
    n = len(fp_true)
    for i in range(n):
        (ax, ay), (bx, by) = fp_true[i], fp_true[(i + 1) % n]
        L = math.hypot(bx - ax, by - ay)
        if L < 1:
            continue
        nxo, nyo = (by - ay) / L, -(bx - ax) / L          # outward normal (footprint is counter-clockwise)
        for t in np.arange(1.0, L, 2.0):
            px, py = ax + (bx - ax) * t / L, ay + (by - ay) * t / L
            if (cx - px) * nxo + (cy - py) * nyo <= 0:
                continue
            for hz in (3.0, 0.6 * eave):
                pts.append((px + nxo * 0.3, py + nyo * 0.3, ground + hz))
    if not pts:
        return 0.0, 0.0, 0
    P = np.array(pts)
    d = P - np.array([cx, cy, cz])
    zc = d @ f
    xn = (d @ r) / np.maximum(zc, 1e-6) / math.tan(hf / 2)
    yn = (d @ u) / np.maximum(zc, 1e-6) / math.tan(vf / 2)
    inf = (zc > 1) & (np.abs(xn) < 1) & (np.abs(yn) < 1)
    if inf.sum() < 6:
        return 0.0, 0.0, int(inf.sum())
    vis = []
    for p in (P[inf] if occlude else []):
        dist = math.hypot(p[0] - cx, p[1] - cy)
        ts = np.arange(0.5, max(0.6, dist - 1.5), 0.75) / dist
        sx = cx + (p[0] - cx) * ts; sy = cy + (p[1] - cy) * ts; sz = cz + (p[2] - cz) * ts
        vis.append(not np.any(_sample(D['dsm'], sx, sy) > sz + 0.3))
    vis = np.array(vis) if occlude else np.ones(int(inf.sum()), bool)
    if not vis.any():
        return 0.0, 0.0, int(inf.sum())
    xv, yv = xn[inf][vis], yn[inf][vis]
    cover = (xv.max() - xv.min()) * (yv.max() - yv.min()) / 4.0
    return float(vis.mean()), float(cover), int(inf.sum())


def pick_for(s, per):
    b = site_data.find_building(s['id'])
    fp = site_data.footprint(b)
    pp = os.path.join(DATA, 'params', s['slug'] + '.json')
    Pm = json.load(open(pp)) if os.path.exists(pp) else None
    if Pm is None:
        return s['slug'], [], 'no params'
    sh = Pm.get('shift', [0.0, 0.0])
    fp_true = [(x + sh[0], y + sh[1]) for x, y in fp]
    ground = Pm['source']['ground']['median']
    eave = max([float(p['eave']) for p in Pm['parts']] or [8.0])
    xs = [p[0] for p in fp]; ys = [p[1] for p in fp]
    lat0, lon0 = site_data.game_to_geo(min(xs) - 80, -(min(ys) - 80))
    lat1, lon1 = site_data.game_to_geo(max(xs) + 80, -(max(ys) + 80))
    bbox = '%.6f,%.6f,%.6f,%.6f' % (min(lon0, lon1), min(lat0, lat1), max(lon0, lon1), max(lat0, lat1))
    try:
        data = api('/images', fields=FIELDS, bbox=bbox, limit=2000).get('data', [])
    except Exception as e:  # noqa: BLE001
        return s['slug'], [], 'api error %s' % e
    cx, cy = sum(xs) / len(xs), sum(ys) / len(ys)
    cands = []
    for im in data:
        if im.get('is_pano') or im.get('camera_type') not in (None, 'perspective', 'brown') or not im.get('thumb_1024_url'):
            continue
        lon, lat = (im.get('computed_geometry') or im['geometry'])['coordinates']
        X, Y = site_data.geo_to_blender(lat, lon)
        # distance to the footprint (inside = no)
        dmin = min(_seg_dist((X, Y), fp[i], fp[(i + 1) % len(fp)]) for i in range(len(fp)))
        if _inside((X, Y), fp) or not (8 <= dmin <= 80):
            continue
        heading, pitch, fov = pose_of(im)
        if heading is None:
            continue
        w, h = im.get('width') or 4, im.get('height') or 3
        hfov = fov if w >= h else math.degrees(2 * math.atan(math.tan(math.radians(fov) / 2) * w / h))
        bear = math.degrees(math.atan2(cx - X, cy - Y)) % 360
        off = abs((heading - bear + 180) % 360 - 180)
        if off > hfov / 2 - 5:
            continue
        # Mapillary positions here can be several metres off (some put the camera inside a
        # building), so the render camera is AIMED: same heading, pitch, lens and distance as the
        # photo, placed so the building's centre is straight ahead. Fair for judging shape, height
        # and style; not a pixel overlay.
        tcx, tcy = cx + sh[0], cy + sh[1]
        D = math.hypot(tcx - X, tcy - Y)
        hr = math.radians(heading)
        AX, AY = tcx - math.sin(hr) * D, tcy - math.cos(hr) * D
        vis, cover, npts = visibility((AX, AY), heading, pitch, fov, w, h, fp_true, ground, eave, occlude=False)
        if cover < 0.06:
            continue
        score = -min(cover, 0.5) + off / 200
        # the models are in the OSM frame (offset by `shift` from the true / lidar frame)
        mlat, mlon = site_data.game_to_geo(AX - sh[0], -(AY - sh[1]))
        cands.append(dict(vis=round(vis, 2), cover=round(cover, 2), id=im['id'], lat=mlat, lon=mlon, true_lat=lat, true_lon=lon, X=X, Y=Y, heading=round(heading, 2), pitch=round(pitch, 2),
                          fov=round(fov, 2), height=1.6, dist=round(dmin, 1), off=round(off, 1), score=score,
                          url=im['thumb_1024_url'], captured_at=im.get('captured_at'),
                          creator=(im.get('creator') or {}).get('username')))
    cands.sort(key=lambda c: c['score'])
    chosen = []
    for c in cands:
        if all(math.hypot(c['X'] - o['X'], c['Y'] - o['Y']) > 15 or abs((c['heading'] - o['heading'] + 180) % 360 - 180) > 40 for o in chosen):
            chosen.append(c)
        if len(chosen) >= per:
            break
    d = os.path.join(PHOTOS, s['slug'])
    os.makedirs(d, exist_ok=True)
    poses = []
    for c in chosen:
        f = os.path.join(d, '%s.jpg' % c['id'])
        if not os.path.exists(f):
            urllib.request.urlretrieve(c.pop('url'), f)
        else:
            c.pop('url')
        poses.append(dict(file='%s.jpg' % c['id'], **{k: c[k] for k in ('lat', 'lon', 'heading', 'pitch', 'fov', 'height', 'dist', 'off', 'vis', 'cover', 'captured_at', 'creator')}))
    with open(os.path.join(d, 'poses.json'), 'w') as fh:
        json.dump(poses, fh, indent=1)
    return s['slug'], poses, '%d candidates' % len(cands)


def _seg_dist(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy or 1)))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)


def _inside(p, poly):
    c = False
    for i in range(len(poly)):
        (xa, ya), (xb, yb) = poly[i], poly[(i + 1) % len(poly)]
        if (ya > p[1]) != (yb > p[1]) and p[0] < xa + (p[1] - ya) * (xb - xa) / (yb - ya):
            c = not c
    return c


def cmd_pick(per, jobs):
    sel = json.load(open(os.path.join(DATA, 'campus.json')))
    with cf.ThreadPoolExecutor(jobs) as ex:
        res = list(ex.map(lambda s: pick_for(s, per), sel))
    have = 0
    for slug, poses, note in res:
        have += bool(poses)
        print('%-50s %d photos (%s)' % (slug, len(poses), note))
    print('photos for %d of %d buildings' % (have, len(sel)))


def render_one(slug):
    pj = os.path.join(PHOTOS, slug, 'poses.json')
    if not os.path.exists(pj) or not json.load(open(pj)):
        return slug, 'no photos'
    env = dict(os.environ, PROCGEN=os.path.join(DATA, 'params', slug + '.json'), PROCGEN_SLUG=slug)
    out = os.path.join(PHOTOS, slug, 'cmp')
    p = subprocess.run([os.path.join(TOOLS, 'arch'), 'build', os.path.join(HERE, 'auto_spec.py'), '--compare', pj,
                        '--out', out, '--res', '1024x768'], env=env, stdout=subprocess.PIPE,
                       stderr=subprocess.STDOUT, text=True, cwd=REPO)
    m = re.search(r'ARCH_RESULT (\{.*\})', p.stdout)
    return slug, ('%d compares' % len(json.loads(m.group(1))['compares'])) if m else 'render failed: ' + p.stdout[-300:]


def cmd_render(jobs):
    sel = json.load(open(os.path.join(DATA, 'campus.json')))
    with cf.ThreadPoolExecutor(jobs) as ex:
        for slug, r in ex.map(render_one, [s['slug'] for s in sel]):
            print('%-50s %s' % (slug, r), flush=True)


def cmd_pairs(out):
    """[photo | render] from the kit's [photo | render | blend] strips, plus index.json for the gallery."""
    from PIL import Image
    sel = json.load(open(os.path.join(DATA, 'campus.json')))
    os.makedirs(out, exist_ok=True)
    index = []
    for s in sel:
        pj = os.path.join(PHOTOS, s['slug'], 'poses.json')
        poses = json.load(open(pj)) if os.path.exists(pj) else []
        items = []
        for p in poses:
            c = os.path.join(PHOTOS, s['slug'], 'cmp', 'cmp_%s.png' % os.path.splitext(p['file'])[0])
            if not os.path.exists(c):
                continue
            im = Image.open(c).convert('RGB')
            w3 = im.width // 3
            pair = im.crop((0, 0, 2 * w3, im.height))
            pair.thumbnail((1100, 1100))
            name = '%s__%s.jpg' % (s['slug'], os.path.splitext(p['file'])[0])
            pair.save(os.path.join(out, name), quality=78)
            items.append(dict(img=name, creator=p.get('creator'), captured_at=p.get('captured_at'), dist=p['dist'], off=p['off'],
                              mapillary='https://www.mapillary.com/app/?pKey=%s' % os.path.splitext(p['file'])[0]))
        index.append(dict(slug=s['slug'], name=s['name'], style=s.get('style'), within_1m=s.get('within_1m'), pairs=items))
    with open(os.path.join(out, 'index.json'), 'w') as f:
        json.dump(index, f, indent=1)
    print('%d buildings, %d with photos, %d pairs' % (len(index), sum(1 for i in index if i['pairs']), sum(len(i['pairs']) for i in index)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['pick', 'render', 'pairs'])
    ap.add_argument('out', nargs='?')
    ap.add_argument('--per', type=int, default=3)
    ap.add_argument('--jobs', type=int, default=8)
    a = ap.parse_args()
    if a.cmd == 'pick':
        cmd_pick(a.per, a.jobs)
    elif a.cmd == 'render':
        cmd_render(a.jobs)
    else:
        cmd_pairs(a.out)


if __name__ == '__main__':
    main()
