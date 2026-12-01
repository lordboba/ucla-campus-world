"""Sports grounds, pools, surface car parks and crossings from OpenStreetMap -> client/public/world/ucla.sites.json

    python procgen/site_features.py          # Overpass query (cached in data/procgen/ortho/osm_sites.json)

The zone file only keeps an area's kind; the ground needs more to draw these the way they look from
above: a pitch's sport (tennis / basketball courts, football / soccer / baseball fields), a track's
oval, a pool, a surface lot's stall rows, and the zebra crossings. Each feature: kind, ring (game x/z),
plus the tags the client draws by.
"""

import json
import math
import os
import sys
import urllib.parse
import urllib.request
import importlib.util

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
CACHE = os.path.join(REPO, 'data', 'procgen', 'ortho', 'osm_sites.json')
OUT = os.path.join(REPO, 'client', 'public', 'world', 'ucla.sites.json')
_s = importlib.util.spec_from_file_location('site_data', os.path.join(TOOLS, 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)


def fetch():
    if os.path.exists(CACHE):
        return json.load(open(CACHE))
    b = site_data.zone()['bounds']
    s, w = site_data.game_to_geo(b['minX'], b['maxZ'])
    n, e = site_data.game_to_geo(b['maxX'], b['minZ'])
    bb = '%.6f,%.6f,%.6f,%.6f' % (s, w, n, e)
    q = '[out:json][timeout:90];(' + ''.join(f'{t}({bb});' for t in (
        'way["leisure"="pitch"]', 'relation["leisure"="pitch"]', 'way["leisure"="track"]', 'relation["leisure"="track"]',
        'way["leisure"="swimming_pool"]', 'way["amenity"="parking"]', 'way["footway"="crossing"]',
        'way["highway"="footway"]["crossing"]')) + ');out geom;'
    req = urllib.request.Request('https://overpass-api.de/api/interpreter', data=urllib.parse.urlencode({'data': q}).encode(),
                                 headers={'User-Agent': 'campus-world-builder/1.0'})
    d = json.load(urllib.request.urlopen(req, timeout=120))
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    json.dump(d, open(CACHE, 'w'))
    return d


def ring(geom):
    return [[round(v, 2) for v in site_data.geo_to_game(p['lat'], p['lon'])] for p in geom]


def main():
    d = fetch()
    feats = []
    for el in d['elements']:
        t = el.get('tags', {})
        g = el.get('geometry')
        if el['type'] == 'relation':
            outer = [m for m in el.get('members', []) if m.get('role') == 'outer' and m.get('geometry')]
            if not outer:
                continue
            g = [p for m in outer for p in m['geometry']]
        if not g or len(g) < 2:
            continue
        r = ring(g)
        closed = len(r) >= 4 and math.dist(r[0], r[-1]) < 0.5
        if t.get('footway') == 'crossing' or 'crossing' in t and t.get('highway') == 'footway':
            if t.get('crossing') in ('zebra', 'marked', 'uncontrolled', 'traffic_signals') or t.get('crossing:markings') not in (None, 'no'):
                feats.append(dict(kind='crossing', line=r))
            continue
        if not closed:
            continue
        r = r[:-1]
        if t.get('leisure') == 'swimming_pool':
            if t.get('indoor') == 'yes' or t.get('covered') == 'yes':
                continue
            feats.append(dict(kind='pool', ring=r))
        elif t.get('leisure') == 'track':
            feats.append(dict(kind='track', ring=r, surface=t.get('surface', '')))
        elif t.get('leisure') == 'pitch':
            if t.get('indoor') == 'yes':
                continue
            feats.append(dict(kind='pitch', ring=r, sport=t.get('sport', '').split(';')[0], surface=t.get('surface', '')))
        elif t.get('amenity') == 'parking':
            if t.get('parking', 'surface') != 'surface' or t.get('location') == 'underground':
                continue
            feats.append(dict(kind='lot', ring=r))
    order = {'lot': 0, 'pitch': 1, 'track': 2, 'pool': 3, 'crossing': 4}
    feats.sort(key=lambda f: order[f['kind']])
    json.dump(dict(source='OpenStreetMap contributors (ODbL)', features=feats), open(OUT, 'w'), separators=(',', ':'))
    from collections import Counter
    print('wrote', OUT, Counter(f['kind'] for f in feats), Counter(f.get('sport') for f in feats if f['kind'] == 'pitch'))


if __name__ == '__main__':
    sys.exit(main())
