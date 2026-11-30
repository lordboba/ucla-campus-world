"""Campus data for building specs: OSM footprints from the game's zone file, coordinate conversion,
and labelled wall edges. Pure Python (no bpy), so the CLI and MCP server can use it outside Blender.

Coordinate systems:
  game     x = east, z = south (north is -z), y = up, metres from the zone origin
  blender  X = game x, Y = -game z (north), Z = up   <- what specs are written in
  geo      lat / lon; x = (lon - lon0) * cos(lat0) * 111320, z = -(lat - lat0) * 110540
"""

import json
import math
import os

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
ZONE_FILE = os.path.join(REPO, 'client', 'public', 'world', '%s.json')
_ZONES = {}

COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']


def zone(name='ucla'):
    if name not in _ZONES:
        with open(ZONE_FILE % name) as f:
            _ZONES[name] = json.load(f)
    return _ZONES[name]


def find_building(key, zone_name='ucla'):
    """By OSM id ('way/422876626') or exact / case-insensitive name ('Powell Library')."""
    bs = zone(zone_name)['buildings']
    for b in bs:
        if b['id'] == key:
            return b
    low = key.lower()
    hits = [b for b in bs if (b.get('name') or '').lower() == low] or \
           [b for b in bs if low in (b.get('name') or '').lower()]
    if len(hits) == 1:
        return hits[0]
    if not hits:
        raise KeyError('no building %r in zone %s' % (key, zone_name))
    raise KeyError('%r is ambiguous: %s' % (key, ', '.join('%s (%s)' % (b.get('name'), b['id']) for b in hits)))


def game_to_blender(x, z):
    return (x, -z)


def blender_to_game(X, Y):
    return (X, -Y)


def geo_to_game(lat, lon, zone_name='ucla'):
    o = zone(zone_name)['origin']
    x = (lon - o['lon']) * math.cos(math.radians(o['lat'])) * 111320
    z = -(lat - o['lat']) * 110540
    return x, z


def geo_to_blender(lat, lon, zone_name='ucla'):
    return game_to_blender(*geo_to_game(lat, lon, zone_name))


def game_to_geo(x, z, zone_name='ucla'):
    o = zone(zone_name)['origin']
    lon = o['lon'] + x / (math.cos(math.radians(o['lat'])) * 111320)
    lat = o['lat'] - z / 110540
    return lat, lon


def signed_area(pts):
    return sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1]
               for i in range(len(pts))) / 2


def facing(dx, dy):
    """Compass label of an outward normal given in Blender XY (Y north)."""
    ang = math.degrees(math.atan2(dx, dy)) % 360  # clockwise from north
    return COMPASS[int((ang + 22.5) // 45) % 8], ang


def footprint(b):
    """Blender-space outer ring, counter-clockwise (so the right of each edge is outside)."""
    pts = [game_to_blender(*p) for p in b['footprint']]
    if signed_area(pts) < 0:
        pts.reverse()
    return [(round(x, 2), round(y, 2)) for x, y in pts]


def edges(b, min_len=0.0):
    """Wall edges of the footprint: index, p0, p1 (counter-clockwise), length, outward facing."""
    pts = footprint(b)
    out = []
    for i in range(len(pts)):
        p0, p1 = pts[i], pts[(i + 1) % len(pts)]
        dx, dy = p1[0] - p0[0], p1[1] - p0[1]
        L = math.hypot(dx, dy)
        if L < min_len:
            continue
        label, ang = facing(dy / L, -dx / L)
        out.append(dict(i=i, p0=p0, p1=p1, length=round(L, 2), facing=label, bearing=round(ang, 1)))
    return out


def bbox(pts):
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    return min(xs), max(xs), min(ys), max(ys)


def describe(key, zone_name='ucla', min_len=1.0):
    """Human/agent-readable summary used by `arch footprint` and the MCP tool."""
    b = key if isinstance(key, dict) else find_building(key, zone_name)
    fp = footprint(b)
    x0, x1, y0, y1 = bbox(fp)
    lines = ['%s  (%s)' % (b.get('name') or '?', b.get('id')),
             'OSM height %.1f m, levels %d, kind %s' % (b['height'], b['levels'], b['kind']),
             'bbox (Blender XY): x %.1f..%.1f  y %.1f..%.1f  (%.1f x %.1f m)' % (x0, x1, y0, y1, x1 - x0, y1 - y0),
             'centroid game xz %s  -> Blender XY (%.1f, %.1f)' % (b['centroid'], b['centroid'][0], -b['centroid'][1]),
             'entrances (Blender XY): %s' % [game_to_blender(*e) for e in b.get('entrances', [])],
             '',
             'edges (counter-clockwise; Frame(p0, p1) puts +w outside):']
    for e in edges(b, 0):
        flag = '' if e['length'] >= min_len else '   (short)'
        lines.append('  #%-2d %-2s %5.1f deg  len %6.2f   Frame((%.2f, %.2f), (%.2f, %.2f))%s' % (
            e['i'], e['facing'], e['bearing'], e['length'], e['p0'][0], e['p0'][1], e['p1'][0], e['p1'][1], flag))
    lat, lon = game_to_geo(*b['centroid'], zone_name)
    lines += ['', 'centroid lat/lon: %.6f, %.6f' % (lat, lon),
              'street view: https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=%.6f,%.6f' % (lat, lon)]
    return '\n'.join(lines)


def neighbours(key, radius=120.0, zone_name='ucla'):
    b = find_building(key, zone_name)
    cx, cz = b['centroid']
    out = []
    for o in zone(zone_name)['buildings']:
        if o is b or not o.get('name'):
            continue
        d = math.hypot(o['centroid'][0] - cx, o['centroid'][1] - cz)
        if d < radius:
            out.append((round(d, 1), o['name'], o['id']))
    return sorted(out)
