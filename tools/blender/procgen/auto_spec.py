"""Generic building spec: builds any campus building from derived parameters + a style.

    PROCGEN=data/procgen/params/moore_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --views aerial

Layers (later wins):
  params/<slug>.json      lidar-derived massing (derive_params.py): footprint shift, parts, eaves, roofs
  styles.json             {slug: style name}; a style turns a part's height into a register stack
  overrides/<slug>.json   touch-ups as data: {"style": ..., "style_args": {...}, "slug": ...,
                          "parts": {"p0": {"eave": 18.6, "roof": "hip", "pitch": 0.51}, "tower1": null}}
                          (null drops a part). Nothing here is edited by hand in Blender.
"""

import json
import os

from ucla_arch import *
from ucla_arch import geom
from ucla_arch.parts import Part

PARAMS = os.environ['PROCGEN']
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(PARAMS)))   # data/procgen
P = json.load(open(PARAMS))
slug0 = P['slug']
O = {}
op = os.path.join(ROOT, 'overrides', slug0 + '.json')
if os.path.exists(op):
    O = json.load(open(op))
styles = json.load(open(os.path.join(ROOT, 'styles.json'))) if os.path.exists(os.path.join(ROOT, 'styles.json')) else {}
LOD = os.environ.get('PROCGEN_LOD', 'near')   # 'near' = full detail, 'far' = light distant version


def _area(poly):
    return abs(sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1]
                   for i in range(len(poly)))) / 2


import re as _re
_HOUSING = _re.compile(r'Residential|Rieber|Sproul|Hedrick|Dykstra|Hitch|Saxon|Delta Terrace|Courtside|Canyon Point|'
                       r'De Neve|Court\b|Covel|Cooperative|Southwest Campus|Bradley')
_PARKING = _re.compile(r'^Parking\b')
_MEDICAL = _re.compile(r'Medical Building|Medical Center|Health Center|Children')


def guess_style(P):
    """No photo-checked style. Rules from the photo review (2026-11-30, 26 buildings):
    pitched tile roofs -> the 1920s-30s brick revival; parking structures -> concrete; the hill and
    south-west residence halls -> pale stucco / panels; the south-campus medical towers -> glass;
    every other flat-roofed building -> post-war brick (UCLA's default; 'tall = concrete' was wrong
    for Math Sciences, Gonda, Terasaki, Boelter)."""
    blocks = [p for p in P['parts'] if p['kind'] == 'block' and len(p['poly']) >= 3]
    name = P.get('name') or ''
    if not blocks:
        return 'modern_brick'
    main = max(blocks, key=lambda p: _area(p['poly']))
    if main['roof'] in ('hip', 'gable'):
        return 'romanesque'
    if _PARKING.search(name):
        return 'modern_concrete'
    if _HOUSING.search(name):
        return 'modern_stucco'
    if _MEDICAL.search(name):
        return 'glass_curtain'
    return 'modern_brick'


STYLE = O.get('style') or P.get('style') or styles.get(slug0) or guess_style(P)
SARGS = O.get('style_args', {})

b = Building(O.get('slug', os.environ.get('PROCGEN_SLUG', slug0)), osm=P['osm'])
if P.get('frame') != 'osm':   # older params were in the lidar frame
    b.osm = dict(b.osm, footprint=[(x, -y) for x, y in P['footprint']])

# flat roofs: the kit's grey 'flatroof' reads blue under the game's sky light; warm tar-and-gravel
materials.define('flatroof', color=(0.50, 0.46, 0.40), rough=0.95)
materials.define('concrete', color=(0.74, 0.71, 0.66), rough=0.9)
materials.define('stucco', color=(0.87, 0.83, 0.75), rough=0.92)
materials.define('spandrel', color=(0.30, 0.33, 0.36), metal=0.3, rough=0.5)


# ---------------------------------------------------------------------------------------- styles
def romanesque(eave, roof):
    """Powell's elevation scaled to the part's eave (Powell: 18.6 m). Low parts get base + cornice."""
    k = eave / ROMANESQUE.eave
    if eave < 9.0:
        return [Wall(0, eave - 0.6, 'banded', per_bay=[Win(1.4, 1.0, min(3.0, eave - 1.6), kind='rect', sill=True)]),
                Cornice(eave - 0.6, eave - 0.2, corbels=False)] if roof != 'flat' else \
               [Wall(0, eave - 1.0, 'banded', per_bay=[Win(1.4, 1.0, min(3.0, eave - 2.0), kind='rect', sill=True)]),
                Parapet(eave - 1.0, eave)]
    S = ROMANESQUE
    sc = lambda v: round(v * k, 3)
    S = S.replace(band_top=sc(S.band_top), arc0=sc(S.arc0), arc1=sc(S.arc1), up0=sc(S.up0), frieze=sc(S.frieze),
                  cornice_top=sc(S.cornice_top), eave=eave, star_v=sc(S.star_v),
                  base_win=(S.base_win[0], sc(S.base_win[1]), sc(S.base_win[2])),
                  basement_win=(S.basement_win[0], sc(S.basement_win[1]), sc(S.basement_win[2])),
                  up_win=(S.up_win[0], sc(S.up_win[1]), sc(S.up_win[2])), **SARGS)
    regs = romanesque_registers(S)
    if roof == 'flat':   # flat-roofed Romanesque part: swap the cornice for a parapet
        regs = regs[:-1] + [Cornice(S.frieze, S.cornice_top), Parapet(S.cornice_top, eave + 0.6)]
    return regs


def modern_brick(eave, roof, floor_h=None, win_w=None):
    """Post-war brick: storeys of ~4 m, a band of rect windows per storey, flat roof + parapet."""
    floor_h = floor_h or SARGS.get('floor_h', 4.0)
    win_w = win_w or SARGS.get('win_w', 2.2)
    top = eave - (0.9 if roof == 'flat' else 0.3)
    n = max(1, round(top / floor_h))
    fh = top / n
    wins = [Win(win_w, i * fh + 0.95, i * fh + fh - 0.55, kind='rect', sill=True, d=0.22) for i in range(n)]
    regs = [Wall(0, top, 'brick', per_bay=wins)]
    for i in range(1, n):
        regs.append(Course(i * fh - 0.12, i * fh + 0.06, proj=0.05))
    regs.append(Parapet(top, eave) if roof == 'flat' else Cornice(top, eave, corbels=False, proj=0.25))
    return regs


def tower(eave, roof, roof_z=None):
    if roof_z is not None and roof_z < eave - 0.3:   # flat roof behind a parapet
        return [Wall(0, roof_z, STYLE_TOWER_MAT), Course(roof_z - 0.3, roof_z), Parapet(roof_z, eave)]
    return [Wall(0, eave - 0.6, STYLE_TOWER_MAT), Cornice(eave - 0.6, eave - 0.2, corbels=True)]


STYLE_TOWER_MAT = SARGS.get('tower_mat', 'tower')


def collegiate_gothic(eave, roof):
    """1920s-30s Collegiate Gothic (Moore, Kerckhoff): brick walls on a stone base, tall
    stone-framed rectangular windows per storey, a stone course over the ground floor, plain stone
    coping or eave."""
    top = eave - (0.9 if roof == 'flat' else 0.35)
    n = max(1, round(top / 4.2))
    fh = top / n
    wins = [Win(1.7, i * fh + 1.3, i * fh + fh - 0.6, kind='rect', sill=True, d=0.3, rmat='stone') for i in range(n)]
    regs = [Wall(0, 1.1, 'stone'), Wall(1.1, top, 'brick', per_bay=wins)]
    if n > 1:
        regs.append(Course(fh - 0.1, fh + 0.15, proj=0.1))
    regs.append(Parapet(top, eave, mat='brick', coping=0.25) if roof == 'flat' else Cornice(top, eave, corbels=False, proj=0.3))
    return regs


def modern_concrete(eave, roof):
    """Post-war concrete (Bunche, Boelter, Math Sciences): ribbon windows per storey between
    concrete spandrels, flat roof + parapet."""
    top = eave - 1.0
    n = max(1, round(top / 4.2))
    fh = top / n
    wins = [Win(3.2, i * fh + 1.0, i * fh + fh - 0.7, kind='rect', sill=False, d=0.25) for i in range(n)]
    return [Wall(0, top, 'concrete', per_bay=wins), Parapet(top, eave, mat='concrete', coping=0.1)]


def modern_stucco(eave, roof):
    """Pale stucco / panel walls (the residence halls, Campbell, Ackerman, Reagan): punched
    rectangular windows per 3.3 m storey, a thin parapet."""
    top = eave - (0.7 if roof == 'flat' else 0.3)
    n = max(1, round(top / 3.3))
    fh = top / n
    wins = [Win(1.6, i * fh + 0.9, i * fh + fh - 0.6, kind='rect', sill=False, d=0.18) for i in range(n)]
    regs = [Wall(0, top, 'stucco', per_bay=wins)]
    regs.append(Parapet(top, eave, mat='stucco', coping=0.08) if roof == 'flat' else Cornice(top, eave, corbels=False, proj=0.2, mat='stucco'))
    return regs


def glass_curtain(eave, roof):
    """Glass curtain wall (south-campus medical towers, Pauley): glazing with a dark metal spandrel
    band at every 4 m floor, metal parapet."""
    top = eave - 0.8
    n = max(1, round(top / 4.0))
    fh = top / n
    regs = [Wall(0, top, 'glass')]
    for i in range(1, n):
        regs.append(Course(i * fh - 0.35, i * fh + 0.35, proj=0.04, mat='spandrel'))
    regs.append(Parapet(top, eave, mat='spandrel', coping=0.05))
    return regs


def lite(eave, roof, style):
    """Distant version: the same massing and roofs, flat dark window rows, no mouldings."""
    mat = {'modern_concrete': 'concrete', 'modern_stucco': 'stucco', 'glass_curtain': 'glass'}.get(style, 'brick')
    if style == 'glass_curtain':
        return glass_curtain(eave, roof)
    top = eave - (0.9 if roof == 'flat' else 0.3)
    n = max(1, round(top / 4.0))
    fh = top / n
    wins = [Win(2.0, i * fh + 1.0, i * fh + fh - 0.6, kind='rect', fill='dark', d=0.12, mullions=False) for i in range(n)]
    regs = [Wall(0, top, mat, per_bay=wins)]
    regs.append(Parapet(top, eave, mat=mat) if roof == 'flat' else Cornice(top, eave, corbels=False, proj=0.25))
    return regs


STYLES = dict(romanesque=romanesque, modern_brick=modern_brick, collegiate_gothic=collegiate_gothic,
              modern_concrete=modern_concrete, modern_stucco=modern_stucco, glass_curtain=glass_curtain)
style_fn = STYLES[STYLE] if LOD == 'near' else (lambda e, r: lite(e, r, STYLE))

# ---------------------------------------------------------------------------------------- parts
parts, towers = [], []
for p in P['parts'] + O.get('add_parts', []):
    ov = O.get('parts', {}).get(p['name'], {})
    if ov is None:
        continue
    p = dict(p, **ov)
    if len(p['poly']) < 3:
        continue
    if p['kind'] == 'tower':
        towers.append(p)
        continue
    roof = p['roof'] if p['roof'] in ('hip', 'gable', 'flat') else 'flat'
    eave = float(p['eave'])
    regs = style_fn(eave, roof)
    parts.append(Part(p['name'], p['poly'], eave if roof != 'flat' else eave, regs, roof=roof,
                      pitch=p.get('pitch') or 0.5095, bay=SARGS.get('bay', 3.9)))
b.parts(parts)

for t in towers:
    poly = geom.ccw([tuple(q) for q in t['poly']])
    top = float(t['eave'])
    for i in range(len(poly)):
        fr = b.frame(poly[i], poly[(i + 1) % len(poly)])
        if fr.L < 0.3:
            continue
        regs = tower(top, t['roof'], t.get('roof_z')) if LOD == 'near' else [Wall(0, top - 0.3, 'brick'), Cornice(top - 0.3, top, corbels=False)]
        facade(b, fr, regs, name='%s side %d' % (t['name'], i))
    if t['roof'] == 'pyramid' and t['ridge'] > top + 0.5:
        b.pyramid_roof(poly, top - 0.2, float(t['ridge']))
    else:
        b.flat_roof(poly, t.get('roof_z', top - 0.4))

print('PROCGEN style=%s lod=%s parts=%d towers=%d overrides=%s' % (STYLE, LOD, len(parts), len(towers), bool(O)))

# ---------------------------------------------------------------------------------------- patches
# Hand geometry made in the live Blender (procgen_patch/<slug>, saved by live.save_patches) joins
# the building mesh here, so headless builds / exports include it. Skipped in the live session,
# where the patch collection itself is in the scene.
_pp = os.path.join(ROOT, 'patches', slug0 + '.blend')
if os.path.exists(_pp) and not os.environ.get('PROCGEN_LIVE') and LOD == 'near':
    import bpy
    with bpy.data.libraries.load(_pp, link=False) as (_src, _dst):
        _dst.objects = list(_src.objects)
    _n = 0
    for _ob in _dst.objects:
        if _ob is None or _ob.type != 'MESH':
            continue
        _me = _ob.data
        for _p in _me.polygons:
            _pts = [tuple(_ob.matrix_world @ _me.vertices[i].co) for i in _p.vertices]
            _m = _me.materials[_p.material_index].name if _me.materials else 'stone'
            b.B.face(_pts, _m[5:] if _m.startswith('ucla_') else _m)
            _n += 1
        bpy.data.objects.remove(_ob)
    print('PROCGEN patches: %d faces from %s' % (_n, _pp))
