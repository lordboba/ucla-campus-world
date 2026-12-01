"""Builds data/arch/parking/inventory.json from the raw OSM tiles (data/raw/osm/t*.osm), the game zone
(client/public/world/ucla.json), its terrain bases and the LiDAR massing (data/procgen/massing).
Run from the repo root:  python3 data/arch/parking/tools/build_inventory.py
Game frame: x east, z SOUTH. Blender frame: X = x, Y = -z."""
import glob, json, math, os, xml.etree.ElementTree as ET

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
Z = json.load(open(os.path.join(REPO, 'client/public/world/ucla.json')))
TM = json.load(open(os.path.join(REPO, 'client/public/world/ucla.terrain.json')))
O = Z['origin']; KX = math.cos(math.radians(O['lat'])) * 111320
g = lambda la, lo: (round((lo - O['lon']) * KX, 2), round(-(la - O['lat']) * 110540, 2))
nodes, ways, rels = {}, {}, {}
for f in sorted(glob.glob(os.path.join(REPO, 'data/raw/osm/t*.osm'))):
    for e in ET.parse(f).getroot():
        t = {x.get('k'): x.get('v') for x in e.findall('tag')}
        if e.tag == 'node': nodes[e.get('id')] = (float(e.get('lat')), float(e.get('lon')), t)
        elif e.tag == 'way': ways[e.get('id')] = ([n.get('ref') for n in e.findall('nd')], t)
        elif e.tag == 'relation': rels[e.get('id')] = ([(m.get('type'), m.get('ref'), m.get('role')) for m in e.findall('member')], t)
B = {b['id']: b for b in Z['buildings']}


def pip(x, y, poly):
    c = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % len(poly)]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1: c = not c
    return c


def dpoly(x, y, poly):
    m = 1e9
    for i in range(len(poly)):
        (ax, ay), (bx, by) = poly[i], poly[(i + 1) % len(poly)]
        dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy or 1e-9
        t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / L)); m = min(m, math.hypot(ax + t * dx - x, ay + t * dy - y))
    return 0.0 if pip(x, y, poly) else m


def massing(osm):
    for f in glob.glob(os.path.join(REPO, 'data/procgen/massing/*.json')):
        d = json.load(open(f))
        if d.get('id') == osm:
            return dict(file=os.path.relpath(f, REPO), ground=d['ground'], height=d['height'],
                        parts=[dict(z=p['z'], area=round(p['area']), bbox_blender=[round(v, 1) for v in p['bbox']]) for p in sorted(d['parts'], key=lambda p: -p['area'])[:6]])
    return None


def keep(t):
    return {k: v for k, v in t.items() if not k.startswith(('lacounty', 'source', 'contact', 'tiger'))}


S = [  # (key, osm way/relation id, kind, note)
    ('parking_1', 'way/422876614', 'multi-storey', 'OSM name "Parking 1"; medical-centre district (Gayley Ave / Medical Plaza), customers.'),
    ('parking_2', 'way/422876615', 'multi-storey', 'Parking Structure 2, Charles E. Young Dr East at Bruin Walk (UCLA Newsroom pedestrian-improvements story).'),
    ('parking_3', 'way/422876616', 'multi-storey', 'Parking Structure 3, north campus off Charles E. Young Dr North.'),
    ('parking_8', 'way/422876617', 'multi-storey', 'Parking Structure 8, south of Strathmore Pl; Strathmore Place passes through a tunnel along its north side.'),
    ('parking_9', 'way/422876618', 'multi-storey', 'Parking Structure 9 (permit); the east third of the OSM outline lies under / is shared with the California NanoSystems Institute.'),
    ('parking_dd', 'way/422876619', 'multi-storey (hillside, mostly below upper grade)', 'Parking DD by Dykstra Hall / De Neve; LA County height 1.6 m above its tagged ele.'),
    ('parking_e', 'way/422876620', 'rooftop at grade over lower level(s)?', 'Parking E (Lot E pay station area); LA County height 0.4 m, LiDAR roof 0.6 m: effectively an at-grade deck.'),
    ('parking_rc', 'way/422876621', 'multi-storey (2 levels)', 'Parking RC by Sunset Canyon Recreation Center.'),
    ('parking_18', 'way/422876529', 'multi-storey (hillside)', 'Unnamed in OSM; on Le Conte Ave between the Doris Stein Eye Research Center and Geffen Hall, which is where UCLA Newsroom places Parking Structure 18 (identification inferred).'),
    ('gayley_1030', 'way/203316075', 'multi-storey', '1030 Gayley Ave public garage in Westwood Village (customers, fee); operator not tagged.'),
    ('broxton_garage', 'way/425181742', 'multi-storey', 'Westwood Village garage between Broxton Ave and Westwood Blvd (shops on the ground floor); operator not tagged.'),
    ('leconte_tiverton', 'way/810529342', 'multi-storey', 'Westwood Village garage near Le Conte / Tiverton Ave; operator not tagged.'),
    ('weyburn_hilgard', 'way/810654874', 'multi-storey', 'Garage near Weyburn / Hilgard Ave; operator not tagged.'),
    ('parking_32', 'way/425246943', 'multi-storey', 'Parking Structure 32 (operator UCLA) on Weyburn Pl / Kinross; FlyAway terminus (Wikipedia). Outside ucla.json bounds.'),
    ('courtside_sv', 'relation/6287584', 'underground (under a residence hall)', 'Courtside residence hall, parking=underground, parking:name=SV (Sunset Village).'),
    ('parking_5', 'way/30724960', 'underground (under the Anderson School)', 'OSM "Parking 5" outline = the Anderson School of Management complex (wikidata Q123456335 = Anderson School building); the game hosts Anderson there.'),
    ('p4_pavilion_vehicle', 'way/422876692', 'entry pavilion of underground Parking 4', 'building=parking 5x12 m next to the P4 vehicle entrance node 1991553942 (level -1, maxheight 8\'1").'),
    ('p4_pavilion_stair', 'way/422876698', 'entry pavilion of underground Parking 4', 'building=parking 7x7 m carrying node 9750742857 "Entrance to Parking 4" (stair/elevator kiosk).'),
    ('pavilion_royce_e', 'way/422876722', 'entry pavilion (underground parking?)', 'building=parking 7x10 m east of Royce Hall next to a bridge (way/422876484); which garage it serves is not tagged.'),
]
UG_NODES = [('parking_4', '1890835141'), ('parking_7', '566556395'), ('parking_mbmf', '1894113018')]

out = dict(note='Game frame: x east, z SOUTH (north = -z). Blender frame: X = x, Y = -z. Heights relative to the building base '
                '(client/public/world/ucla.terrain.json bases) unless "abs" (game y above h0 = %.2f m NAVD88).' % TM['h0'],
           structures=[], underground_nodes=[], entrances_unassigned=[])
ent_nodes = [(i, g(n[0], n[1]), n[2]) for i, n in nodes.items() if n[2].get('amenity') == 'parking_entrance' or 'Entrance to Parking' in n[2].get('description', '')]
lamp_nodes = [(i, g(n[0], n[1]), n[2]) for i, n in nodes.items() if n[2].get('highway') == 'street_lamp']
assigned = set()
for key, osm, kind, note in S:
    typ, oid = osm.split('/')
    tags = (ways if typ == 'way' else rels).get(oid, (None, {}))[1]
    b = B.get(osm)
    if b:
        fp = b['footprint']
    else:
        fp = [g(*nodes[n][:2]) for n in ways[oid][0] if n in nodes] if typ == 'way' else []
    xs = [p[0] for p in fp]; zs = [p[1] for p in fp]
    rec = dict(key=key, osm=osm, name=tags.get('name') or (b or {}).get('name'), kind=kind, note=note,
               in_ucla_json=bool(b), osm_tags=keep(tags),
               game_bbox=dict(x=[min(xs), max(xs)], z=[min(zs), max(zs)]) if fp else None,
               centroid_game=(b or {}).get('centroid'), ucla_json_height=(b or {}).get('height'), ucla_json_levels=(b or {}).get('levels'),
               base_abs=TM['bases'].get(osm), lidar=massing(osm), entrances=[], roof_lamps=[])
    for i, p, t in ent_nodes:
        if fp and dpoly(p[0], p[1], fp) < 12:
            rec['entrances'].append(dict(node=i, game=p, blender=[p[0], -p[1]], dist=round(dpoly(p[0], p[1], fp), 1), tags=keep(t)))
            assigned.add(i)
    for i, p, t in lamp_nodes:
        if fp and pip(p[0], p[1], fp):
            rec['roof_lamps'].append(dict(node=i, game=p, blender=[p[0], -p[1]]))
    out['structures'].append(rec)
for key, nid in UG_NODES:
    la, lo, t = nodes[nid]
    out['underground_nodes'].append(dict(key=key, node=nid, game=g(la, lo), tags=keep(t)))
for i, p, t in ent_nodes:
    if i not in assigned:
        near = sorted((math.hypot(b['centroid'][0] - p[0], b['centroid'][1] - p[1]), b.get('name') or b['id']) for b in Z['buildings'])[0]
        out['entrances_unassigned'].append(dict(node=i, game=p, tags=keep(t), nearest_building=near[1], dist=round(near[0])))
json.dump(out, open(os.path.join(REPO, 'data/arch/parking/inventory_osm.json'), 'w'), indent=1)
print(len(out['structures']), 'structures,', len(out['entrances_unassigned']), 'unassigned entrances')
for r in out['structures']:
    print(r['key'], r['osm'], r['in_ucla_json'], 'ents', [(e['blender'], e['tags'].get('level')) for e in r['entrances']], 'lamps', [l['blender'] for l in r['roof_lamps']])
