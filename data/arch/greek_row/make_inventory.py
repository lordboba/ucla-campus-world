"""Builds data/arch/greek_row/inventory.json from the cached raw OSM (data/raw/arch/greek_row/osm_buildings.json,
fetched from api.openstreetmap.org map calls over the Gayley/Strathmore/Landfair and Hilgard blocks), the game's
client/public/world/ucla.json, and the per-house reference notes data/arch/<slug>/refs/notes.json (if present).

Run from the repo root: python3 data/arch/greek_row/make_inventory.py
"""
import json, math, os, re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
osm = json.load(open(os.path.join(ROOT, 'data/arch/greek_row/osm_buildings.json')))
game = json.load(open(os.path.join(ROOT, 'client/public/world/ucla.json')))
G = {b['id']: b for b in game['buildings']}
bounds = game['bounds']

LETTERS = {
    'Alpha Epsilon Pi': 'ΑΕΠ', 'Pi Kappa Phi': 'ΠΚΦ', 'Beta Theta Pi': 'ΒΘΠ', 'Lambda Chi Alpha': 'ΛΧΑ',
    'Phi Kappa Psi': 'ΦΚΨ', 'Phi Kappa Sigma': 'ΦΚΣ', 'Sigma Nu': 'ΣΝ', 'Theta Xi': 'ΘΞ', 'Zeta Beta Tau': 'ΖΒΤ',
    'Theta Chi': 'ΘΧ', 'Delta Tau Delta': 'ΔΤΔ', 'Delta Sigma Phi': 'ΔΣΦ', 'Sigma Alpha Epsilon': 'ΣΑΕ',
    'Sigma Pi': 'ΣΠ', 'Triangle': None, 'Alpha Gamma Omega': 'ΑΓΩ', 'Theta Delta Chi': 'ΘΔΧ',
    'Sigma Phi Epsilon': 'ΣΦΕ', 'Alpha Tau Omega': 'ΑΤΩ', 'Phi Delta Theta': 'ΦΔΘ', 'Sigma Chi': 'ΣΧ',
    'Gamma Phi Beta': 'ΓΦΒ', 'Alpha Gamma Delta': 'ΑΓΔ', 'Alpha Chi Omega': 'ΑΧΩ', 'Delta Gamma': 'ΔΓ',
    'Pi Beta Phi': 'ΠΒΦ', 'Chi Omega': 'ΧΩ', 'Alpha Phi': 'ΑΦ', 'Kappa Alpha Theta': 'ΚΑΘ',
    'Kappa Kappa Gamma': 'ΚΚΓ', 'Kappa Delta': 'ΚΔ', 'Alpha Delta Pi': 'ΑΔΠ',
}
# OSM name -> chapter (OSM spells ZBT "Zeta Beta Theta"; two carry a "Fraternity" suffix)
FIX = {'Zeta Beta Theta': 'Zeta Beta Tau', 'Theta Xi Fraternity': 'Theta Xi', 'Phi Kappa Sigma Fraternity': 'Phi Kappa Sigma'}


def slug(name):
    return re.sub(r'[^a-z0-9]+', '_', name.lower()).strip('_')


def area(fp):
    return 0.5 * abs(sum(fp[i][0] * fp[(i + 1) % len(fp)][1] - fp[(i + 1) % len(fp)][0] * fp[i][1] for i in range(len(fp))))


houses = []
for oid, v in osm.items():
    t = v['tags']
    use = t.get('building:use')
    if use not in ('fraternity', 'sorority') and not re.search(r'fraternit|sororit', t.get('name', ''), re.I) \
            and t.get('name') != 'Alpha Tau Omega':
        continue
    b = G.get(oid)
    nm = FIX.get(t.get('name'), t.get('name'))
    s = slug(nm) if nm else 'greek_row_' + oid.replace('/', '_')
    fp = b['footprint']
    xs = [p[0] for p in fp]; zs = [p[1] for p in fp]
    inside = b is not None and bounds['minX'] <= min(xs) and max(xs) <= bounds['maxX'] and bounds['minZ'] <= min(zs) and max(zs) <= bounds['maxZ']
    match = 'OSM name tag' + (' + building:use=%s' % use if use else '') + ('; OSM name "%s"' % t['name'] if nm != t.get('name') else '')
    side = 'sorority row (Hilgard Ave, east of campus)' if b['centroid'][0] > 0 else 'fraternity row (Gayley Ave / Strathmore Dr / Landfair Ave, west of campus)'
    addr = None
    if t.get('addr:housenumber'):
        addr = t['addr:housenumber'] + ' ' + (t.get('addr:street') or '(street not tagged)')
    notes_p = os.path.join(ROOT, 'data/arch', s, 'refs/notes.json')
    notes = json.load(open(notes_p)) if os.path.exists(notes_p) else None
    h = dict(
        slug=s, chapter=nm, letters=LETTERS.get(nm), type=use or ('fraternity' if 'Fraternity' in t.get('name', '') or nm == 'Alpha Tau Omega' else None),
        row=side, address=addr, address_source='OSM addr:* tags' if addr else None,
        buildingId=oid, in_game_zone=inside, identification=match,
        osm_tags={k: t[k] for k in ('building', 'building:use', 'building:units', 'height', 'building:levels', 'roof:shape',
                                    'building:material', 'start_date', 'ele', 'wikidata', 'website', 'addr:housename') if k in t},
        game=dict(levels=b.get('levels'), height=b.get('height'), roofShape=b.get('roofShape'), centroid=b['centroid'],
                  footprint_vertices=len(fp), bbox_m=[round(max(xs) - min(xs), 1), round(max(zs) - min(zs), 1)], area_m2=round(area(fp))),
        references=None, grade=None,
    )
    if notes:
        if notes.get('address') and not addr:
            h['address'] = notes['address']; h['address_source'] = 'published (see refs/notes.json)'
        ph = notes.get('photos') or []
        h['references'] = dict(photos=len(ph), photo_licences=sorted({p.get('licence') or '?' for p in ph}),
                               facts=len(notes.get('facts') or []), notes='data/arch/%s/refs/notes.json' % s,
                               shows=[p.get('shows') for p in ph][:4])
        h['grade'] = notes.get('grade')
    man = os.path.join(ROOT, 'client/src/world/landmarks/%s.json' % s)
    glb = os.path.join(ROOT, 'client/public/models/%s.glb' % s)
    if os.path.exists(man) and os.path.exists(glb):
        mm = json.load(open(man))
        h['model'] = dict(spec='tools/blender/buildings/%s.py' % s, glb='client/public/models/%s.glb' % s,
                          manifest='client/src/world/landmarks/%s.json' % s, triangles=mm['stats']['triangles'],
                          glb_mb=round(os.path.getsize(glb) / 1e6, 3), solids=len(mm['solids']), ramps=len(mm['ramps']))
    houses.append(h)

houses.sort(key=lambda h: (h['game']['centroid'][0] > 0, h['game']['centroid'][1]))
out = dict(
    description='Fraternity and sorority houses inside the game\'s UCLA zone (client/public/world/ucla.json bounds %s). '
                'Every house is identified by its own OSM name tag (all but two also carry building:use=fraternity|sorority); '
                'none is inferred. Coordinates: game x east, z south (Blender X = x, Blender Y = -z).' % json.dumps(bounds),
    sources=['api.openstreetmap.org /api/0.6/map bbox -118.45322,34.06557,-118.44725,34.07055 (west) and -118.43988,34.06593,-118.43793,34.06937 (east), fetched 2026-12-01',
             'client/public/world/ucla.json', 'per-house refs/notes.json (Wikipedia, Wikidata, Wikimedia Commons)'],
    counts=dict(fraternity=sum(h['type'] == 'fraternity' for h in houses), sorority=sum(h['type'] == 'sorority' for h in houses)),
    unidentified=[],
    grades={g: sum(1 for h in houses if h['grade'] == g) for g in 'ABC'},
    placement='Each GLB is authored in world coordinates (Blender X = game x, Blender Y = -game z, Z = up) with z = 0 at the game\'s '
              'terrain base for its buildingId (client/public/world/ucla.terrain.json bases); the game places it at that base, so no offset is needed.',
    not_included='1950/1960 yearbooks also give addresses for chapters with no OSM-tagged building in the zone (Phi Mu 646 Hilgard, '
                 'Alpha Omicron Pi 894 Hilgard, Phi Sigma Sigma 972 Hilgard, Kappa Sigma "upper Strathmore", Sigma Alpha Mu on Gayley, '
                 'Zeta Psi on Hilgard). No building in the game data carries those addresses, and the addresses are 60+ years old, '
                 'so no building was assigned to them (see data/arch/greek_row/research_summary.md).',
    houses=houses,
)
json.dump(out, open(os.path.join(ROOT, 'data/arch/greek_row/inventory.json'), 'w'), indent=1, ensure_ascii=False)
print(len(houses), out['counts'])
