"""Mapillary (CC BY-SA 4.0) street-level photos around campus buildings, with camera poses.

    MLY_TOKEN_FILE=/path/to/token python procgen/mapillary_fetch.py --out data/procgen/mapillary meta NAME [NAME ...]
    MLY_TOKEN_FILE=... python procgen/mapillary_fetch.py --out data/procgen/mapillary download ID [ID ...]

`meta` lists every image within 60 m of each footprint (pose = computed geometry + compass angle,
falling back to the raw GPS ones) into meta.json, sorted by how squarely each one looks at a wall.
`download` saves the 2048 px thumbnails as <id>.jpg. The token is read from a file, never printed.
"""

import argparse
import json
import math
import os
import sys
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
import importlib.util  # noqa: E402
_spec = importlib.util.spec_from_file_location('site_data', os.path.join(HERE, '..', 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(site_data)  # pure python, no bpy

API = 'https://graph.mapillary.com'
FIELDS = ('id,geometry,computed_geometry,compass_angle,computed_compass_angle,captured_at,camera_type,'
          'width,height,is_pano,sequence,camera_parameters,computed_altitude,altitude')


def token():
    with open(os.environ['MLY_TOKEN_FILE']) as f:
        return f.read().strip()


def get(path, **params):
    params['access_token'] = token()
    url = API + path + '?' + urllib.parse.urlencode(params)
    with urllib.request.urlopen(url, timeout=60) as r:
        return json.load(r)


def seg_dist(p, a, b):
    ax, ay = a; bx, by = b; px, py = p
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy or 1)))
    qx, qy = ax + t * dx, ay + t * dy
    return math.hypot(px - qx, py - qy), (qx, qy)


def meta(names, out):
    res = {}
    for n in names:
        b = site_data.find_building(n)
        fp = site_data.footprint(b)
        xs = [p[0] for p in fp]; ys = [p[1] for p in fp]
        lat0, lon0 = site_data.game_to_geo(min(xs) - 60, -(min(ys) - 60))
        lat1, lon1 = site_data.game_to_geo(max(xs) + 60, -(max(ys) + 60))
        bbox = '%.6f,%.6f,%.6f,%.6f' % (min(lon0, lon1), min(lat0, lat1), max(lon0, lon1), max(lat0, lat1))
        d = get('/images', fields=FIELDS, bbox=bbox, limit=2000)
        imgs = []
        for im in d.get('data', []):
            g = im.get('computed_geometry') or im['geometry']
            lon, lat = g['coordinates']
            X, Y = site_data.geo_to_blender(lat, lon)
            heading = im.get('computed_compass_angle', im.get('compass_angle'))
            # nearest wall and how squarely the camera faces it
            best = None
            for e in site_data.edges(b, 4.0):
                dist, q = seg_dist((X, Y), e['p0'], e['p1'])
                to_wall = math.degrees(math.atan2(q[0] - X, q[1] - Y)) % 360
                off = abs((heading - to_wall + 180) % 360 - 180) if heading is not None else 180
                score = dist + off * 0.5
                if best is None or score < best[0]:
                    best = (score, e['i'], e['facing'], round(dist, 1), round(off))
            if best[3] > 60:
                continue
            imgs.append(dict(id=im['id'], X=round(X, 2), Y=round(Y, 2), heading=heading,
                             raw_heading=im.get('compass_angle'), captured_at=im.get('captured_at'),
                             camera_type=im.get('camera_type'), is_pano=im.get('is_pano'),
                             w=im.get('width'), h=im.get('height'), cam=im.get('camera_parameters'),
                             alt=im.get('computed_altitude'), seq=im.get('sequence'),
                             edge=best[1], facing=best[2], wall_dist=best[3], off_axis=best[4]))
        imgs.sort(key=lambda r: (r['off_axis'] > 45, r['wall_dist']))
        res[b.get('name')] = imgs
        by_face = {}
        for r in imgs:
            if r['off_axis'] <= 45:
                by_face[r['facing']] = by_face.get(r['facing'], 0) + 1
        print('%-30s %4d images within 60 m | facing a wall (<=45 deg): %s | panos %d' % (
            b.get('name'), len(imgs), by_face, sum(1 for r in imgs if r['is_pano'])))
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, 'meta.json'), 'w') as f:
        json.dump(res, f, indent=1)


def download(ids, out):
    os.makedirs(out, exist_ok=True)
    for i in ids:
        p = os.path.join(out, '%s.jpg' % i)
        if os.path.exists(p):
            continue
        d = get('/%s' % i, fields='thumb_2048_url,thumb_original_url')
        url = d.get('thumb_original_url') or d['thumb_2048_url']
        urllib.request.urlretrieve(url, p)
        print('saved', p)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('cmd', choices=['meta', 'download'])
    ap.add_argument('args', nargs='+')
    a = ap.parse_args()
    (meta if a.cmd == 'meta' else download)(a.args, a.out)


if __name__ == '__main__':
    main()
