"""Writes data/arch/parking/inventory.json: inventory_osm.json + classification + what was modelled
(reads the build reports in tools/blender/.out/<slug>/parking_report.json and the exported manifests).
Run from the repo root after the exports:  python3 data/arch/parking/tools/merge_inventory.py"""
import json, os
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
osm = json.load(open(os.path.join(R, 'data/arch/parking/inventory_osm.json')))
CLS = {  # key -> (type, rooftop use, modelled slug or None, why / what)
    'parking_1': ('above-ground multi-storey', 'parking', 'parking_1', 'generic parametric; LiDAR roof 15.5 m; 3 stair towers placed at the LiDAR tower spots'),
    'parking_2': ('above-ground multi-storey', 'parking', 'parking_2', 'generic parametric; split-level LiDAR roof 13.0/14.6/13.0 m with link ramps; 3 stair towers from the footprint bump-outs'),
    'parking_3': ('above-ground multi-storey (hillside)', 'parking', 'parking_3', 'generic parametric; LiDAR plateaus 7.9/9.4/13.9/15.0 m as clip zones'),
    'parking_8': ('above-ground multi-storey', 'parking', 'parking_8', 'generic parametric + specific: split-level LiDAR roof 7.1/9.0/10.0 m, 2 stair towers at the north bump-outs, Strathmore Place underpass deck (bridged street corridor)'),
    'parking_9': ('above-ground multi-storey', 'parking', 'parking_9', 'generic parametric; LiDAR roof 9.4/11.1 m; outline trimmed at x 62.2 where CNSI stands over the east lobe; OSM roof lamps'),
    'parking_dd': ('above-ground / hillside (partly below upper grade)', 'parking', 'parking_dd', 'generic parametric; LiDAR plateaus 3.0/4.7/6.0 m; OSM roof lamps'),
    'parking_rc': ('above-ground multi-storey (2 levels)', 'parking', 'parking_rc', 'generic parametric; LiDAR roof 4.4 m, 7.0 m NW end; OSM roof lamps'),
    'parking_e': ('deck at grade (rooftop-surface)', 'parking (Lot E pay station area)', None, 'LiDAR roof 0.6 m above base: an at-grade deck; the game extrudes it to its 10 m default height (data issue, see report); not modelled'),
    'parking_18': ('above-ground / hillside (probably PS 18)', 'parking (4 OSM roof lamps)', None, 'no LiDAR massing for it and OSM height 0.6 m vs game default 10 m: deck heights unknown, not modelled'),
    'gayley_1030': ('above-ground multi-storey (Westwood Village)', 'unknown', None, 'not UCLA-tagged, no height data (game default 12 m); not modelled'),
    'broxton_garage': ('above-ground multi-storey (Westwood Village)', 'unknown', None, 'not UCLA-tagged; shops on the ground floor; not modelled'),
    'leconte_tiverton': ('above-ground multi-storey (Westwood Village)', 'unknown', None, 'not UCLA-tagged, no height data; not modelled'),
    'weyburn_hilgard': ('above-ground multi-storey (Westwood Village)', 'unknown', None, 'not UCLA-tagged, no height data; not modelled'),
    'parking_32': ('above-ground multi-storey', 'parking', None, 'outside the ucla.json bounds: nothing to replace'),
    'courtside_sv': ('underground (under the Courtside residence hall)', 'residence hall', None, 'the ucla.json building is the residence hall, not the garage'),
    'parking_5': ('underground (under the Anderson School)', 'Anderson School buildings', None, 'outline is the Anderson complex; the game hosts Anderson there'),
    'p4_pavilion_vehicle': ('entry pavilion of underground Parking 4', '-', None, 'small; left as the game block (judged not worth a model)'),
    'p4_pavilion_stair': ('entry pavilion of underground Parking 4', '-', None, 'small; left as the game block'),
    'pavilion_royce_e': ('entry pavilion (garage not tagged)', '-', None, 'left as the game block'),
}
UG = {'parking_4': ('underground', 'Wilson Plaza (UCLA Newsroom 2014)'), 'parking_7': ('underground', 'Intramural Field (Commons photo "7 PARKING")'),
      'parking_mbmf': ('underground', 'Medical Plaza (OSM node "Parking MB/MF")')}
out = dict(note=osm['note'], structures=[], underground_not_in_ucla_json=[], entrances_unassigned=osm['entrances_unassigned'])
for s in osm['structures']:
    typ, roof, slug, what = CLS[s['key']]
    rec = dict(s, type=typ, rooftop_use=roof, underground=typ.startswith('underground'), modelled=slug, model_note=what)
    rec['base_ground'] = dict(game_y=s['base_abs'], blender_z_offset=s['base_abs']) if s['base_abs'] is not None else None
    if slug:
        rep = json.load(open(os.path.join(R, 'tools/blender/.out', slug, 'parking_report.json')))
        man = json.load(open(os.path.join(R, 'client/src/world/landmarks', slug + '.json')))
        rec['model'] = dict(glb='client/public/models/%s.glb' % slug, manifest='client/src/world/landmarks/%s.json' % slug,
                            glb_mb=round(os.path.getsize(os.path.join(R, 'client/public/models', slug + '.glb')) / 1e6, 2),
                            triangles=man.get('stats', {}).get('triangles'), solids=len(man['solids']), ramps=len(man['ramps']),
                            decks=dict(default=rep['default'], zones=rep['zones']), cores=rep['cores'], vehicle_ramp_bay=rep.get('ramp_bay'),
                            entries=rep['entries'], light_poles=rep['light_poles'], access_stair=rep['access'], bridges=rep.get('bridges'),
                            generic_parametric=True)
    out['structures'].append(rec)
for u in osm['underground_nodes']:
    out['underground_not_in_ucla_json'].append(dict(u, type=UG[u['key']][0], under=UG[u['key']][1], modelled=None))
json.dump(out, open(os.path.join(R, 'data/arch/parking/inventory.json'), 'w'), indent=1)
from collections import Counter
print(Counter(r['type'].split(' (')[0] for r in out['structures']), len(out['underground_not_in_ucla_json']))
