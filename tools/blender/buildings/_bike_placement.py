#!/usr/bin/env python3
"""Bike-facility inventory and placement for the UCLA zone (pure Python, no Blender).

  python3 tools/blender/buildings/_bike_placement.py            # inventory + client/public/world/bike.json
  python3 tools/blender/buildings/_bike_placement.py --extract  # first re-read the raw OSM tiles

--extract reads data/raw/osm/t*.osm (git-ignored; fetched from api.openstreetmap.org) and writes the
bike-related OSM features to data/arch/bike/osm_bike.json (committed, so the rest runs without the
tiles). Then, with client/public/world/ucla.json (bounds, buildings, paths, roads), it writes
  data/arch/bike/inventory.json   counts by type, capacities, covered, in-bounds, notes per feature
  client/public/world/bike.json   free-standing instanced props for the game

Frames: game x = east, z = south (metres from the zone origin, lat 34.071 lon -118.444, the same
projection as ucla.json). `heading` is the compass bearing (degrees clockwise from north = game -z)
that a prop's local +Y (its access side, Blender north) is turned to; in three.js
`obj.rotation.y = -heading * Math.PI / 180`. A local offset (lx, ly) of a prop maps to the game as
  x = px + lx*cos(h) + ly*sin(h),   z = pz + lx*sin(h) - ly*cos(h).

Layout rules (also written into bike.json `rules`):
  * OSM type -> prop: stands / unspecified / safe_loops -> rack_u (2 bikes each); covered=yes ->
    shelter(s) with rack_u under them (6 racks = 12 bikes per 6 m shelter); rack / wall_loops ->
    rack_wave (5 bikes each); two-tier -> rack_two_tier (8 each); lockers -> lockers (4 per bank);
    bicycle_repair_station -> repair_stand; bicycle_rental with the Metro Bike Share network ->
    share_dock sections (6 docks, 4 bikes) + one share_kiosk; escooter_rental / kick-scooter_parking ->
    scooter_corral.
  * Units = ceil(capacity / per-unit); missing capacity -> the type's default (stands 4, lockers 4,
    docks 12, rack 10). Units stand in rows along the prop's local X (rack_u 1.0 m apart, wave 3.2 m,
    lockers 3.1 m, two-tier 1.9 m, docks 4.5 m), at most 12 / 4 / 4 / 6 / 4 per row; further rows
    stack away from the path (-Y) 3.0 m apart. The OSM point is the centre of the block.
  * Heading: +Y faces the nearest point of the nearest ucla.json path or road (within 40 m), so rows
    run along the walk. If the block would overlap that path, its centre is pushed away from the
    path (at most 4 m; recorded as `shift`), unless that would put it inside a building.
  * A point inside a building footprint is moved just outside if it is within 2.5 m of the wall
    (mapping slop), otherwise it is treated as indoor parking and not placed.
  * If units of that block fall inside a building footprint, other arrangements are tried in turn
    (rows twice / half as long, block turned 90 / 270 / 180 deg) and the one with the fewest units
    inside buildings is kept (`arrangement`); units still inside are dropped (`droppedUnits`); a
    covered row that still runs into a building keeps only its outside racks (no shelter: the
    building's overhang is taken to be the cover).
  * Only features inside ucla.json bounds are placed. Bruin Bike Share / Bike Share Connect hubs are
    not placed (the program was replaced by Metro Bike Share; see inventory.md). Shops, counters
    and motorcycle parking are inventoried only.
  * Parked bikes: every bike slot of rack_u / rack_wave (also under shelters) is occupied when a
    hash of (feature id, slot) falls below OCCUPANCY (40 %); colour variant from the same hash.
"""

import glob
import hashlib
import json
import math
import os
import sys
import xml.etree.ElementTree as ET

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
OSM_DIR = os.path.join(REPO, 'data', 'raw', 'osm')
OUT_DIR = os.path.join(REPO, 'data', 'arch', 'bike')
SNAPSHOT = os.path.join(OUT_DIR, 'osm_bike.json')
WORLD = os.path.join(REPO, 'client', 'public', 'world', 'ucla.json')
BIKE_JSON = os.path.join(REPO, 'client', 'public', 'world', 'bike.json')

LAT0, LON0 = 34.071, -118.444
KX = math.cos(math.radians(LAT0)) * 111320.0
KZ = 110540.0
OCCUPANCY = 0.40

MODELS = {
    'rack_u': 'models/props/bike/rack_u.glb',
    'rack_wave': 'models/props/bike/rack_wave.glb',
    'rack_two_tier': 'models/props/bike/rack_two_tier.glb',
    'shelter': 'models/props/bike/shelter.glb',
    'lockers': 'models/props/bike/lockers.glb',
    'repair_stand': 'models/props/bike/repair_stand.glb',
    'share_dock': 'models/props/bike/share_dock.glb',
    'share_kiosk': 'models/props/bike/share_kiosk.glb',
    'scooter_corral': 'models/props/bike/scooter_corral.glb',
    'bicycle_red': 'models/props/bike/bicycle_red.glb',
    'bicycle_blue': 'models/props/bike/bicycle_blue.glb',
    'bicycle_black': 'models/props/bike/bicycle_black.glb',
}
BIKES = ('bicycle_red', 'bicycle_blue', 'bicycle_black')

# per-unit capacity, spacing along X, units per row, block depth of one row (m, along Y)
UNIT = {
    'rack_u': dict(cap=2, pitch=1.0, per_row=12, depth=1.8),
    'rack_wave': dict(cap=5, pitch=3.2, per_row=4, depth=2.0),
    'rack_two_tier': dict(cap=8, pitch=1.9, per_row=6, depth=2.0),
    'lockers': dict(cap=4, pitch=3.1, per_row=4, depth=2.0),
    'share_dock': dict(cap=6, pitch=4.5, per_row=4, depth=2.0),
    'shelter': dict(cap=12, pitch=6.0, per_row=4, depth=2.8),
    'repair_stand': dict(cap=0, pitch=1.0, per_row=1, depth=0.6),
    'scooter_corral': dict(cap=0, pitch=3.4, per_row=1, depth=1.6),
}
ROW_PITCH = 3.0
DEFAULT_CAP = {'rack_u': 4, 'lockers': 4, 'share_dock': 12, 'rack_wave': 10, 'rack_two_tier': 8, 'shelter': 4}


def g(lat, lon):
    return (round((lon - LON0) * KX, 2), round(-(lat - LAT0) * KZ, 2))


# ------------------------------------------------------------------------------------------- extract


def is_bike(t):
    a = t.get('amenity', '')
    if a in ('bicycle_parking', 'bicycle_repair_station', 'bicycle_rental', 'escooter_rental',
             'kick-scooter_parking', 'small_electric_vehicle_parking', 'motorcycle_parking'):
        return True
    if t.get('shop') == 'bicycle' or t.get('monitoring:bicycle') == 'yes':
        return True
    return any(k.startswith('service:bicycle') for k in t)


def extract():
    files = sorted(glob.glob(os.path.join(OSM_DIR, 't*.osm')))
    if not files:
        sys.exit('no OSM tiles in %s' % OSM_DIR)
    nodes, ways = {}, {}
    for f in files:
        for e in ET.parse(f).getroot():
            tags = {t.get('k'): t.get('v') for t in e.findall('tag')}
            if e.tag == 'node':
                nodes[e.get('id')] = (float(e.get('lat')), float(e.get('lon')), tags)
            elif e.tag == 'way':
                ways[e.get('id')] = ([n.get('ref') for n in e.findall('nd')], tags)
    feats = []
    for i, (la, lo, t) in nodes.items():
        if is_bike(t):
            feats.append(dict(id='node/' + i, lat=la, lon=lo, pos=g(la, lo), tags=t))
    for i, (nd, t) in ways.items():
        if is_bike(t):
            pts = [nodes[n][:2] for n in nd if n in nodes]
            ring = [g(*p) for p in pts]
            if len(ring) > 1 and ring[0] == ring[-1]:
                ring = ring[:-1]
            cx = sum(p[0] for p in ring) / len(ring); cz = sum(p[1] for p in ring) / len(ring)
            feats.append(dict(id='way/' + i, pos=(round(cx, 2), round(cz, 2)), ring=ring, tags=t))
    feats.sort(key=lambda f: (f['id'].split('/')[0], int(f['id'].split('/')[1])))
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(SNAPSHOT, 'w') as f:
        json.dump(dict(source='OpenStreetMap (ODbL), tiles data/raw/osm/t1..t9.osm (api.openstreetmap.org map calls)',
                       origin=dict(lat=LAT0, lon=LON0), features=feats), f, indent=1)
    print('extracted %d features -> %s' % (len(feats), os.path.relpath(SNAPSHOT, REPO)))


# ------------------------------------------------------------------------------------------- geometry


def inside(x, z, poly):
    c = False
    n = len(poly)
    for i in range(n):
        (x0, z0), (x1, z1) = poly[i], poly[(i + 1) % n]
        if (z0 > z) != (z1 > z) and x < x0 + (z - z0) * (x1 - x0) / (z1 - z0):
            c = not c
    return c


def seg_closest(px, pz, a, b):
    dx, dz = b[0] - a[0], b[1] - a[1]
    l2 = dx * dx + dz * dz
    t = 0.0 if l2 == 0 else max(0.0, min(1.0, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2))
    cx, cz = a[0] + t * dx, a[1] + t * dz
    return math.hypot(px - cx, pz - cz), (cx, cz), (dx, dz)


def bearing(dx, dz):
    """Compass bearing of a game-frame direction (x east, z south)."""
    return math.degrees(math.atan2(dx, -dz)) % 360.0


def local_to_game(px, pz, h, lx, ly):
    a = math.radians(h)
    return (px + lx * math.cos(a) + ly * math.sin(a), pz + lx * math.sin(a) - ly * math.cos(a))


def hval(*parts):
    return int(hashlib.sha1('|'.join(str(p) for p in parts).encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


class World:
    def __init__(self):
        with open(WORLD) as f:
            w = json.load(f)
        self.bounds = w['bounds']
        self.buildings = w['buildings']
        self.lines = [(p['id'], p['kind'], p.get('width', 2.0), p['points']) for p in w['paths']]
        self.lines += [(r['id'], r['kind'], r.get('width', 6.0), r['points']) for r in w['roads'] if r['kind'] != 'motorway']

    def in_bounds(self, x, z):
        b = self.bounds
        return b['minX'] <= x <= b['maxX'] and b['minZ'] <= z <= b['maxZ']

    def building_at(self, x, z):
        if not hasattr(self, '_bb'):
            self._bb = [(min(p[0] for p in b['footprint']), max(p[0] for p in b['footprint']),
                         min(p[1] for p in b['footprint']), max(p[1] for p in b['footprint'])) for b in self.buildings]
        for b, (x0, x1, z0, z1) in zip(self.buildings, self._bb):
            if x0 <= x <= x1 and z0 <= z <= z1 and inside(x, z, b['footprint']) and not any(inside(x, z, h) for h in b.get('holes', [])):
                return b
        return None

    def nearest_line(self, x, z, maxd=40.0):
        best = None
        for lid, kind, width, pts in self.lines:
            for a, b in zip(pts, pts[1:]):
                if min(a[0], b[0]) - maxd > x or max(a[0], b[0]) + maxd < x or min(a[1], b[1]) - maxd > z or max(a[1], b[1]) + maxd < z:
                    continue
                d, c, dirn = seg_closest(x, z, a, b)
                if d <= maxd and (best is None or d < best[0]):
                    best = (d, c, dirn, lid, kind, width)
        return best

    def wall_exit(self, x, z, b, clear):
        """Nearest point on b's outline and the outward normal there; the point `clear` m outside."""
        fp = b['footprint']
        best = None
        for i in range(len(fp)):
            d, c, dirn = seg_closest(x, z, fp[i], fp[(i + 1) % len(fp)])
            if best is None or d < best[0]:
                best = (d, c, dirn)
        d, c, (dx, dz) = best
        l = math.hypot(dx, dz) or 1.0
        for s in (1, -1):
            nx, nz = s * dz / l, -s * dx / l
            q = (c[0] + nx * clear, c[1] + nz * clear)
            if not inside(q[0], q[1], fp):
                return d, q
        return d, None


# ------------------------------------------------------------------------------------------- classify

KEEP_TAGS = ('amenity', 'bicycle_parking', 'capacity', 'covered', 'access', 'fee', 'operator', 'network', 'name',
             'ref', 'bicycle_rental', 'brand', 'service:bicycle:pump', 'service:bicycle:tools', 'service:bicycle:stand',
             'service:bicycle:diy', 'note', 'indoor', 'level', 'check_date', 'shop', 'website')


def classify(t):
    """-> (category for the inventory, prop type to place or None, reason when None)."""
    a = t.get('amenity')
    if a == 'bicycle_parking':
        bp = t.get('bicycle_parking', '')
        if bp == 'lockers':
            return 'parking:lockers', 'lockers', None
        if bp == 'two-tier':
            return 'parking:two-tier', 'rack_two_tier', None
        if bp in ('rack', 'wall_loops'):
            return 'parking:' + bp, 'rack_wave', None
        if t.get('covered') == 'yes':
            return 'parking:%s covered' % (bp or 'unspecified'), 'shelter', None
        return 'parking:' + (bp or 'unspecified'), 'rack_u', None
    if a == 'bicycle_repair_station':
        return 'repair_station', 'repair_stand', None
    if a == 'bicycle_rental':
        net = t.get('network', '')
        if 'Metro' in net:
            return 'bike_share:Metro Bike Share', 'share_dock', None
        return 'bike_share:%s' % (t.get('operator') or net or 'unknown'), None, 'Bruin Bike Share / Bike Share Connect hub: program superseded by Metro Bike Share (not placed)'
    if a in ('escooter_rental', 'kick-scooter_parking', 'small_electric_vehicle_parking'):
        return 'scooter:' + a, 'scooter_corral', None
    if a == 'motorcycle_parking':
        return 'motorcycle_parking', None, 'not a bike facility'
    if t.get('shop') == 'bicycle':
        return 'shop:bicycle', None, 'shop (inventory only)'
    if t.get('monitoring:bicycle') == 'yes':
        return 'bike_counter', None, 'counter display (inventory only)'
    return 'other:' + (t.get('office') or t.get('amenity') or '?'), None, 'office / other (inventory only)'


def capacity_of(t, prop, ring=None):
    try:
        return int(t['capacity']), False
    except (KeyError, ValueError):
        pass
    if ring is not None and prop in ('rack_u', 'shelter'):
        # an area without capacity: racks along its longest edge, rows across its width
        long_e, short_e = ring_dims(ring)
        n = max(1, int(long_e / UNIT['rack_u']['pitch']))
        rows = max(1, int(short_e / ROW_PITCH))
        return min(n, UNIT['rack_u']['per_row']) * rows * 2, True
    return DEFAULT_CAP.get(prop, 0), True


def ring_dims(ring):
    """Longest edge length and the extent across it (oriented bounding box along that edge)."""
    best = max(range(len(ring)), key=lambda i: math.dist(ring[i], ring[(i + 1) % len(ring)]))
    a, b = ring[best], ring[(best + 1) % len(ring)]
    ux, uz = b[0] - a[0], b[1] - a[1]
    l = math.hypot(ux, uz)
    ux, uz = ux / l, uz / l
    along = [(p[0] - a[0]) * ux + (p[1] - a[1]) * uz for p in ring]
    across = [-(p[0] - a[0]) * uz + (p[1] - a[1]) * ux for p in ring]
    return max(along) - min(along), max(across) - min(across)


def ring_axis(ring):
    best = max(range(len(ring)), key=lambda i: math.dist(ring[i], ring[(i + 1) % len(ring)]))
    a, b = ring[best], ring[(best + 1) % len(ring)]
    return (b[0] - a[0], b[1] - a[1])


# ------------------------------------------------------------------------------------------- layout


def layout(fid, prop, cap, px, pz, h):
    """-> list of parts [model, x, z, heading] and the number of parked bikes."""
    parts = []
    bikes = 0
    U = UNIT[prop]
    if prop in ('repair_stand', 'scooter_corral'):
        return [[prop, round(px, 2), round(pz, 2), round(h, 1)]], 0
    if prop == 'shelter':
        racks = max(1, math.ceil(cap / 2))
        n_sh = math.ceil(racks / 6)
        for s in range(n_sh):
            sx = (s - (n_sh - 1) / 2) * U['pitch']
            x, z = local_to_game(px, pz, h, sx, 0.0)
            parts.append(['shelter', round(x, 2), round(z, 2), round(h, 1)])
            k = min(6, racks - 6 * s)
            for r in range(k):
                lx = sx + (r - (k - 1) / 2) * 1.0
                b, n = rack_u_with_bikes(fid, '%d.%d' % (s, r), px, pz, h, lx, 0.1)
                parts += b
                bikes += n
        return parts, bikes
    n = max(1, math.ceil(cap / U['cap']))
    rows = math.ceil(n / U['per_row'])
    for i in range(n):
        row, col = divmod(i, U['per_row'])
        in_row = min(U['per_row'], n - row * U['per_row'])
        lx = (col - (in_row - 1) / 2) * U['pitch']
        ly = ((rows - 1) / 2 - row) * ROW_PITCH
        if prop == 'rack_u':
            b, k = rack_u_with_bikes(fid, i, px, pz, h, lx, ly)
            parts += b
            bikes += k
            continue
        x, z = local_to_game(px, pz, h, lx, ly)
        parts.append([prop, round(x, 2), round(z, 2), round(h, 1)])
        if prop == 'rack_wave':
            for s in range(5):                       # one bike per loop, alternating sides
                if hval(fid, i, s) < OCCUPANCY:
                    side = 1 if s % 2 == 0 else -1
                    bx, bz = local_to_game(px, pz, h, lx - 1.04 + s * 0.52, ly - side * 0.45)
                    parts.append([BIKES[int(hval(fid, i, s, 'c') * 3) % 3], round(bx, 2), round(bz, 2), round((h + (0 if side > 0 else 180)) % 360, 1)])
                    bikes += 1
    if prop == 'share_dock':
        lx = -(min(n, U['per_row']) * U['pitch']) / 2 - 0.6
        x, z = local_to_game(px, pz, h, lx, ((rows - 1) / 2) * ROW_PITCH - 0.6)
        parts.append(['share_kiosk', round(x, 2), round(z, 2), round(h, 1)])
    return parts, bikes


def rack_u_with_bikes(fid, i, px, pz, h, lx, ly):
    x, z = local_to_game(px, pz, h, lx, ly)
    parts = [['rack_u', round(x, 2), round(z, 2), round(h, 1)]]
    n = 0
    for s, side in ((0, 1), (1, -1)):
        if hval(fid, i, s) < OCCUPANCY:
            # beside the hoop (0.22 m off it); +X side faces +Y, -X side faces -Y so neighbours' bars
            # end up at opposite ends; shifted 0.2 m forward so the bars clear the hoop
            bx, bz = local_to_game(px, pz, h, lx + side * 0.22, ly + side * 0.2)
            parts.append([BIKES[int(hval(fid, i, s, 'c') * 3) % 3], round(bx, 2), round(bz, 2), round((h + (0 if side > 0 else 180)) % 360, 1)])
            n += 1
    return parts, n


def block_depth(prop, cap):
    U = UNIT[prop]
    if prop == 'shelter':
        return U['depth']
    n = max(1, math.ceil(cap / U['cap'])) if U['cap'] else 1
    rows = math.ceil(n / U['per_row'])
    return (rows - 1) * ROW_PITCH + U['depth']


# ------------------------------------------------------------------------------------------- main


def main():
    if '--extract' in sys.argv or not os.path.exists(SNAPSHOT):
        extract()
    with open(SNAPSHOT) as f:
        feats = json.load(f)['features']
    W = World()
    inv = []
    items = []
    for ft in feats:
        t = ft['tags']
        x, z = ft['pos']
        cat, prop, why = classify(t)
        rec = dict(id=ft['id'], category=cat, prop=prop, pos=[x, z], inBounds=W.in_bounds(x, z),
                   tags={k: v for k, v in t.items() if k in KEEP_TAGS})
        if 'capacity' in t:
            rec['capacity'] = int(t['capacity']) if t['capacity'].isdigit() else t['capacity']
        rec['covered'] = t.get('covered')
        bld = W.building_at(x, z)
        if bld is not None:
            rec['inBuilding'] = dict(id=bld['id'], name=bld.get('name'), kind=bld['kind'])
        inv.append(rec)
        if prop is None:
            rec['placed'] = False
            rec['why'] = why
            continue
        if not rec['inBounds']:
            rec['placed'] = False
            rec['why'] = 'outside ucla.json bounds'
            continue
        cap, est = capacity_of(t, prop, ft.get('ring'))
        depth = block_depth(prop, cap)
        moved = None
        if bld is not None:
            d, q = W.wall_exit(x, z, bld, depth / 2 + 0.4)
            if d > 2.5 or q is None:
                rec['placed'] = False
                rec['why'] = 'inside building %s (%s), %.1f m from its outline: indoor parking' % (bld.get('name') or bld['id'], bld['kind'], d)
                continue
            moved = [round(q[0] - x, 2), round(q[1] - z, 2)]
            x, z = q
        near = W.nearest_line(x, z)
        if near is None:
            h, pb, pd, shift = 0.0, None, None, None
        else:
            d, c, (dx, dz), lid, kind, width = near
            pb = round(bearing(dx, dz) % 180.0, 1)
            if d > 0.3:
                h = bearing(c[0] - x, c[1] - z)
            else:
                h = (pb + 90.0) % 360.0
            if 'ring' in ft:
                # an area: rows along its longest edge, +Y the side facing the path
                ax, az = ring_axis(ft['ring'])
                hb = (bearing(ax, az) + 90.0) % 360.0
                h = hb if math.cos(math.radians(hb - h)) >= 0 else (hb + 180.0) % 360.0
            pd = round(d, 2)
            need = width / 2 + depth / 2 + 0.3
            shift = None
            if d < need and 'ring' not in ft:
                s = min(4.0, need - d)
                nx, nz = local_to_game(x, z, h, 0.0, -s)
                if W.building_at(nx, nz) is None:
                    shift = round(s, 2)
                    x, z = nx, nz
        # try a few arrangements and keep the one with the fewest parts inside buildings
        best = None
        per0 = UNIT[prop]['per_row']
        for k, (dh, per) in enumerate(((0, per0), (0, per0 * 2), (0, max(1, per0 // 2)), (90, per0), (270, per0), (180, per0))):
            UNIT[prop]['per_row'] = per
            ps, bk = layout(ft['id'], prop, cap, x, z, (h + dh) % 360.0)
            UNIT[prop]['per_row'] = per0
            bad = sum(1 for q in ps if W.building_at(q[1], q[2]) is not None)
            if best is None or bad < best[0]:
                best = (bad, k, ps, (h + dh) % 360.0)
            if bad == 0:
                break
        bad, variant, parts, h = best
        dropped = 0
        if bad:
            # drop the units still inside a building, with the bikes parked at them
            keep, skip = [], False
            for q in parts:
                if q[0] not in BIKES:
                    skip = W.building_at(q[1], q[2]) is not None
                    dropped += skip
                if not skip:
                    keep.append(q)
            if prop == 'shelter':
                # a covered rack row that runs into a building is under that building's overhang:
                # keep the racks outside, no free-standing shelter
                dropped += sum(1 for q in keep if q[0] == 'shelter')
                keep = [q for q in keep if q[0] != 'shelter']
            parts = keep
        bikes = sum(1 for q in parts if q[0] in BIKES)
        item = dict(id=ft['id'], type=prop, capacity=cap, capacityEstimated=est, covered=t.get('covered') == 'yes',
                    pos=[round(x, 2), round(z, 2)], heading=round(h, 1), pathBearing=pb, pathDist=pd,
                    units=sum(1 for p in parts if p[0] == prop or (prop == 'shelter' and p[0] == 'rack_u')),
                    bikes=bikes, osmTags=rec['tags'], parts=parts)
        if shift:
            item['shift'] = shift
        if variant:
            item['arrangement'] = ['default', 'long rows', 'short rows', 'rows across the path (+90)', 'rows across the path (-90)', 'facing away from the path'][variant]
        if dropped:
            item['droppedUnits'] = dropped
        if moved:
            item['movedOutOfBuilding'] = moved
        items.append(item)
        rec['placed'] = True
        rec['type'] = prop
        rec['capacityUsed'] = cap
    # ---- outputs
    doc = dict(
        frame='game metres: x east, z south, origin lat %.3f lon %.3f (as ucla.json)' % (LAT0, LON0),
        heading='compass bearing (deg clockwise from north = game -z) that the prop\'s local +Y (access side) faces; three.js rotation.y = -heading*PI/180',
        ground='each part stands on the terrain at its own (x, z): y = terrain heightAt(x, z); props are authored with their base at y = 0',
        parts='[model, x, z, heading] per instance; every item lists its own parts (racks, shelters, kiosks, parked bikes)',
        rules=__doc__.split('Layout rules (also written into bike.json `rules`):')[1].split('"""')[0].strip())
    counts = {}
    for it in items:
        for p in it['parts']:
            counts[p[0]] = counts.get(p[0], 0) + 1
    out = dict(version=1, zone='ucla', generator='tools/blender/buildings/_bike_placement.py', doc=doc, models=MODELS,
               attribution='Positions and tags: (c) OpenStreetMap contributors (ODbL)',
               summary=dict(items=len(items), instances=counts, bikes=sum(it['bikes'] for it in items),
                            capacity=sum(it['capacity'] for it in items)),
               items=items)
    with open(BIKE_JSON, 'w') as f:
        f.write('{\n')
        keys = list(out)
        for k in keys:
            if k == 'items':
                f.write('  "items": [\n' + ',\n'.join('    ' + json.dumps(it, separators=(',', ':')) for it in items) + '\n  ]')
            else:
                f.write('  %s: %s' % (json.dumps(k), json.dumps(out[k], indent=None)))
            f.write(',\n' if k != keys[-1] else '\n')
        f.write('}\n')
    write_inventory(inv, items)
    print('bike.json: %d items, instances %s' % (len(items), counts))


def write_inventory(inv, items):
    def agg(recs):
        a = {}
        for r in recs:
            c = a.setdefault(r['category'], dict(count=0, withCapacity=0, capacity=0, covered=0, inBounds=0,
                                                 inBoundsCapacity=0, placed=0))
            c['count'] += 1
            cap = r.get('capacity')
            if isinstance(cap, int):
                c['withCapacity'] += 1
                c['capacity'] += cap
                if r['inBounds']:
                    c['inBoundsCapacity'] += cap
            c['covered'] += r.get('covered') == 'yes'
            c['inBounds'] += r['inBounds']
            c['placed'] += bool(r.get('placed'))
        return dict(sorted(a.items()))
    by = agg(inv)
    tot = dict(features=len(inv), inBounds=sum(r['inBounds'] for r in inv), placed=len(items),
               parkingFeatures=sum(1 for r in inv if r['category'].startswith('parking')),
               parkingCapacityTagged=sum(r['capacity'] for r in inv if r['category'].startswith('parking') and isinstance(r.get('capacity'), int)),
               parkingCapacityTaggedInBounds=sum(r['capacity'] for r in inv if r['category'].startswith('parking') and r['inBounds'] and isinstance(r.get('capacity'), int)),
               parkingCovered=sum(1 for r in inv if r['category'].startswith('parking') and r.get('covered') == 'yes'),
               placedCapacity=sum(it['capacity'] for it in items), placedBikes=sum(it['bikes'] for it in items))
    with open(os.path.join(OUT_DIR, 'inventory.json'), 'w') as f:
        json.dump(dict(source='data/arch/bike/osm_bike.json (OpenStreetMap, ODbL)', totals=tot, byCategory=by, features=inv), f, indent=1)
    print(json.dumps(tot))
    for k, v in by.items():
        print('%-36s %s' % (k, v))


if __name__ == '__main__':
    main()
