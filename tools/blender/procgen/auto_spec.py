"""Generic building spec: builds any campus building from derived parameters + a style.

    PROCGEN=data/procgen/params/moore_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --views aerial

Layers (later wins):
  params/<slug>.json      lidar-derived massing (derive_params.py): footprint shift, parts, eaves, roofs
  styles.json             {slug: style name}; a style turns a part's height into a register stack
  overrides/<slug>.json   the per-building FORM (touch-ups as data; see procgen/FORM.md):
                          style, style_args (facade params for every wall), floors, walls {facing: params},
                          parts {name: {eave, roof, pitch} | null}, add_parts [...], kit [...].
                          Nothing here is edited by hand in Blender.
"""

import json
import math
import os

from ucla_arch import *
from ucla_arch import geom
from ucla_arch.parts import Part

PARAMS = os.environ['PROCGEN']
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(PARAMS)))   # data/procgen
P = json.load(open(PARAMS))
slug0 = P['slug']
O = {}
op = os.environ.get('PROCGEN_OVERRIDES') or os.path.join(ROOT, 'overrides', slug0 + '.json')   # pilot: per-agent form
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
        return 'modern_stucco'   # photo review: the medical buildings are stone/panel-clad, not curtain wall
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


PRESETS = {
    # post-war brick: ~4 m storeys, punched windows, a thin course at each floor
    'modern_brick': dict(mat='brick', floor_h=4.0, window='punched', win_w=2.2, win_frac=0.62, sill=True,
                         floor_course='stone'),
    # post-war concrete: ribbon windows between spandrels
    'modern_concrete': dict(mat='concrete', floor_h=4.2, window='ribbon', win_frac=0.55, parapet_mat='concrete'),
    # pale stucco / stone panels: residence halls, Campbell, Ackerman, medical offices
    'modern_stucco': dict(mat='stucco', floor_h=3.3, window='punched', win_w=1.6, win_frac=0.6, parapet_mat='stucco'),
    # glass curtain wall with a dark spandrel per floor
    'glass_curtain': dict(mat='glass', floor_h=4.0, window='none', spandrel='spandrel', parapet_mat='spandrel'),
}


def modern(eave, roof, F):
    """The parametric post-war facade every modern preset (and the per-wall form) goes through.
    F keys: mat, floor_h | floors, window (punched | ribbon | tall | none), win_w, win_frac, sill,
    base {mat, h}, bands {mat, h, every ('floor' | metres), offset}, ground ('glazed'), floor_course,
    spandrel, parapet_mat."""
    top = eave - (0.8 if roof == 'flat' else 0.3)
    n = int(F['floors']) if F.get('floors') else max(1, round(top / F.get('floor_h', 4.0)))
    fh = top / n
    bay = F.get('bay', 3.9)
    kind = F.get('window', 'punched')
    frac = F.get('win_frac', 0.6)
    wins = []
    first = 1 if F.get('ground') == 'glazed' else 0
    for i in range(first, n):
        h = fh * frac if kind != 'tall' else fh * 0.8
        v0 = i * fh + (fh - h) * 0.55
        if kind == 'punched' or kind == 'tall':
            wins.append(Win(min(F.get('win_w', 1.8), bay - 0.5), v0, v0 + h, kind='rect', sill=F.get('sill', False), d=0.2))
        elif kind == 'ribbon':
            wins.append(Win(bay - 0.35, v0, v0 + h, kind='rect', sill=False, d=0.22))
    base = F.get('base')
    regs = []
    z0 = 0.0
    if base:
        regs.append(Wall(0, base['h'], base.get('mat', 'stone')))
        z0 = base['h']
        wins = [w for w in wins if w['v0'] >= z0 + 0.1]
    if F.get('ground') == 'glazed':
        regs.append(Wall(z0, fh, 'glass'))
        z0 = fh
    regs.append(Wall(z0, top, F.get('mat', 'brick'), per_bay=wins))
    if F.get('spandrel'):
        for i in range(1, n):
            regs.append(Course(i * fh - 0.35, i * fh + 0.35, proj=0.04, mat=F['spandrel']))
    if F.get('floor_course'):
        for i in range(1, n):
            regs.append(Course(i * fh - 0.1, i * fh + 0.06, proj=0.04, mat=F['floor_course']))
    bands = F.get('bands')
    if bands:
        step = fh if bands.get('every', 'floor') == 'floor' else float(bands['every'])
        z = bands.get('offset', 0.0) + step
        while z < top - 0.3:
            regs.append(Course(z, z + bands.get('h', 0.25), proj=0.015, mat=bands.get('mat', 'brick'), over=0.0))
            z += step
    pm = F.get('parapet_mat', F.get('mat', 'brick'))
    regs.append(Parapet(top, eave, mat=pm, coping=0.1) if roof == 'flat' else Cornice(top, eave, corbels=False, proj=0.25, mat=pm if pm != 'glass' else 'spandrel'))
    return regs


def lite(eave, roof, style, F):
    """Distant version: the same massing, roofs and storeys; dark window rows, no mouldings."""
    if style == 'glass_curtain' or F.get('mat') == 'glass':
        return modern(eave, roof, dict(F, window='none'))
    mat = F.get('mat') or {'modern_concrete': 'concrete', 'modern_stucco': 'stucco'}.get(style, 'brick')
    top = eave - (0.9 if roof == 'flat' else 0.3)
    n = int(F['floors']) if F.get('floors') else max(1, round(top / F.get('floor_h', 4.0)))
    fh = top / n
    wins = [Win(2.0, i * fh + 1.0, i * fh + fh - 0.6, kind='rect', fill='dark', d=0.12, mullions=False) for i in range(n)]
    regs = [Wall(0, top, mat, per_bay=wins)]
    regs.append(Parapet(top, eave, mat=mat) if roof == 'flat' else Cornice(top, eave, corbels=False, proj=0.25))
    return regs


CLASSIC = dict(romanesque=romanesque, collegiate_gothic=collegiate_gothic)
WALLS = O.get('walls', {})        # per-wall form: {"S": {"floors": 3, "window": "ribbon", ...}}


def facade_params(facing=None):
    F = dict(PRESETS.get(STYLE, PRESETS['modern_brick']))
    F.update({k: v for k, v in SARGS.items() if k not in ('tower_mat',)})
    if O.get('floors'):
        F['floors'] = O['floors']
    if facing and facing in WALLS:
        F.update(WALLS[facing])
    return F


def registers_for(eave, roof, facing=None):
    F = facade_params(facing)
    if LOD != 'near':
        return lite(eave, roof, STYLE, F)
    if STYLE in CLASSIC and not (facing and facing in WALLS):
        return CLASSIC[STYLE](eave, roof)
    return modern(eave, roof, F)


def _facing_fn(poly, eave, roof):
    """Part registers as a function of the edge, so each wall can follow its own form entry."""
    poly = geom.ccw([tuple(q) for q in poly])

    def regs(edge):
        i = edge['i']
        (ax, ay), (bx, by) = poly[i], poly[(i + 1) % len(poly)]
        L = math.hypot(bx - ax, by - ay) or 1.0
        label, _ = site_data.facing((by - ay) / L, -(bx - ax) / L)
        return registers_for(eave, roof, label)
    return regs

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
    regs = _facing_fn(p['poly'], eave, roof)
    parts.append(Part(p['name'], p['poly'], eave, regs, roof=roof,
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

# ---------------------------------------------------------------------------------------- kit
if O.get('kit') and LOD == 'near':
    from procgen import kit as _kit
    _by = {p['name']: p for p in P['parts'] + O.get('add_parts', [])}
    for _item in O['kit']:
        _kit.place(b, _item, _by)

print('PROCGEN style=%s lod=%s parts=%d towers=%d overrides=%s kit=%d' % (STYLE, LOD, len(parts), len(towers), bool(O), len(O.get('kit', []))))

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
