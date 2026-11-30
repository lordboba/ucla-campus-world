"""Cut the planned Street View frames and add them to each building's photo set.

    python procgen/streetview/sv_cut.py

For every data/procgen/streetview/plan/views_<slug>.json whose panoramas are downloaded
(streetview/panos/pano_<id>_z3.jpg), cut a level pinhole frame aimed at the wall (sv_frame.render,
which also removes the car's tilt) into data/procgen/photos/<slug>/sv_<facing>.jpg and add a pose
to photos/<slug>/poses.json (source 'streetview', camera moved into the model's OSM frame like the
Mapillary ones). Existing Mapillary entries are kept. Google imagery: reference only, never
committed (data/procgen/photos and streetview are git-ignored).
"""

import glob
import importlib.util
import json
import math
import os

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(os.path.dirname(HERE))
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')
SV = os.path.join(DATA, 'streetview')
_s = importlib.util.spec_from_file_location('site_data', os.path.join(TOOLS, 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)
_f = importlib.util.spec_from_file_location('sv_frame', os.path.join(HERE, 'sv_frame.py'))
sv_frame = importlib.util.module_from_spec(_f); _f.loader.exec_module(sv_frame)


def main():
    meta = json.load(open(os.path.join(SV, 'sv_meta_campus.json')))
    cache = {}
    nb = nv = 0
    for vf in sorted(glob.glob(os.path.join(SV, 'plan', 'views_*.json'))):
        slug = os.path.basename(vf)[6:-5]
        views = json.load(open(vf))
        P = json.load(open(os.path.join(DATA, 'params', slug + '.json')))
        sx, sy = P.get('shift', [0.0, 0.0])
        d = os.path.join(DATA, 'photos', slug)
        os.makedirs(d, exist_ok=True)
        pj = os.path.join(d, 'poses.json')
        poses = [p for p in (json.load(open(pj)) if os.path.exists(pj) else []) if p.get('source') != 'streetview']
        added = 0
        for v in views:
            pf = os.path.join(SV, 'panos', 'pano_%s_z3.jpg' % v['pano'])
            if not os.path.exists(pf):
                continue
            if v['pano'] not in cache:
                cache.clear()
                cache[v['pano']] = np.asarray(Image.open(pf).convert('RGB')).astype(np.float32)
            m = meta[v['pano']]
            X, Y = site_data.geo_to_blender(m['lat'], m['lon'])          # true frame
            tx, tz = v['target']
            heading = math.degrees(math.atan2(tx - X, -tz - Y)) % 360
            img = sv_frame.render(cache[v['pano']], m, heading, v['pitch'], v['fov'], v['w'], v['h'])
            name = 'sv_%s.jpg' % v['name'][len(slug) + 1:]
            k = 2
            while any(q['file'] == name for q in poses):   # two walls facing the same way
                name = 'sv_%s_%d.jpg' % (v['name'][len(slug) + 1:], k)
                k += 1
            Image.fromarray(img).save(os.path.join(d, name), quality=88)
            # fov: sv_frame's fov is horizontal over w; the kit's camera angle is the long side (w)
            mlat, mlon = site_data.game_to_geo(X - sx, -(Y - sy))
            poses.append(dict(file=name, lat=mlat, lon=mlon, true_lat=m['lat'], true_lon=m['lon'], heading=round(heading, 2),
                              # models stand on flat ground: a downhill pano would put the camera underground (black render)
                              pitch=v['pitch'], fov=v['fov'], height=max(1.6, v['height']), source='streetview', pano=v['pano'],
                              captured_at=m.get('date'), creator='Google Street View', note=v.get('note', '')))
            added += 1
        json.dump(poses, open(pj, 'w'), indent=1)
        nb += bool(added); nv += added
    print('street view frames: %d for %d buildings' % (nv, nb))


if __name__ == '__main__':
    main()
