"""Visual catalogue of the ucla_arch kit: renders every element in isolation, together with the exact
code that made it, to tools/blender/catalog/ (one JPEG per entry, plus index.md).

    tools/blender/arch catalog --render          (headless Blender, ~1 min)
"""

import os
import sys
import textwrap

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
OUT = os.path.join(HERE, 'catalog')

S_SMALL = ("S = ROMANESQUE.replace(band_top=3.5, arc0=3.7, arc1=4.9, up0=5.1, frieze=9.6, cornice_top=10.0, "
           "eave=10.2, up_win=(1.4, 5.6, 8.6), base_win=(1.1, 1.4, 2.9), basement_win=None, star_v=None)\n")

# name, what it shows, view bearing, elevation, code (runs with `from ucla_arch import *`)
ENTRIES = [
    ('facade_romanesque', 'romanesque_registers(S): the standard elevation (banded base, courses, arcade band, '
     'arched upper windows with voussoir hoods and sills, star medallions, corbel table + cornice). Free ends: '
     'trims run past the wall by `over`.', 165, 12, """
b = Building('facade_romanesque', name='demo')
facade(b, b.frame((0, 0), (16, 0)), romanesque_registers(ROMANESQUE), bays=4)
"""),
    ('openings', 'Opening types on one Wall: Door() arched, Door(kind="rect"), Win arch + hood + sill (glass with '
     'mullions), Win rect + sill, fill="dark", fill="recess", Oculus with stone ring.', 165, 8, """
b = Building('openings', name='demo')
facade(b, b.frame((0, 0), (18, 0)), [Wall(0, 7, 'brick', extra=[
    Door(2.0), Door(5.2, w=2.0, v1=3.1, kind='rect', door_h=2.5),
    Win(1.6, 1.0, 5.5, u=8.4, hood=True, sill=True), Win(1.4, 1.2, 4.2, u=11.0, kind='rect', sill=True),
    Win(1.2, 1.0, 4.5, u=13.2, fill='dark'), Win(1.2, 1.0, 4.5, u=15.0, fill='recess'), Oculus(17.0, 4.0, 0.6)])])
"""),
    ('bands', 'Band registers: Ornament (terracotta texture), Course, Arcade, Medallions, Cornice(corbels=True); '
     "'banded' wall material with real projecting stone courses.", 165, 10, """
b = Building('bands', name='demo')
facade(b, b.frame((0, 0), (12, 0)), bays=3, registers=[
    Wall(0, 2.0, 'banded'), Course(2.0, 2.2), Ornament(2.2, 3.8), Course(3.8, 4.0), Arcade(4.0, 5.4),
    Course(5.4, 5.6), Wall(5.6, 8.0, 'brick', per_bay=[Win(1.3, 5.9, 7.2, hood=True, sill=True)]),
    Medallions(7.55, 0.25), Cornice(8.0, 8.4)])
"""),
    ('corners_wrap_hip', 'b.wrap() on an L footprint + b.roof(kind="hip"): trims mitre at the outside corners and '
     'stop on the neighbour at the inside corner; the two roof rectangles meet in a valley.', 225, 28,
     "b = Building('corners', footprint=[(0, 0), (20, 0), (20, 8), (8, 8), (8, 18), (0, 18)], height=12)\n" + S_SMALL + """
b.wrap(romanesque_registers(S), bay=3.6)
b.roof(S.eave, kind='hip')
"""),
    ('roof_gable_T', 'b.roof(kind="gable") on a T footprint: brick gable triangles + raking cornice on the outside '
     'ends, the stem runs into the bar and meets it in a valley.', 200, 30,
     "b = Building('tee', footprint=[(0, 0), (30, 0), (30, 10), (19, 10), (19, 22), (11, 22), (11, 10), (0, 10)], height=12)\n" + S_SMALL + """
b.wrap(romanesque_registers(S), bay=3.6)
b.roof(S.eave, kind='gable')
"""),
    ('parts_two_heights', 'b.parts() with two Parts at different eaves: the taller part gets its upper wall over '
     'the lower roof (registers_above), the lower roof stops flush against it, each part has its own facades.', 210, 25,
     "b = Building('parts', footprint=[(0, 0), (14, 0), (14, -2), (26, -2), (26, 12), (14, 12), (14, 10), (0, 10)], height=16)\n" + S_SMALL + """
T = S.replace(frieze=13.6, cornice_top=14.0, eave=14.2, up_win=(1.4, 5.6, 12.4))
b.parts([Part('low', [(0, 0), (14, 0), (14, 10), (0, 10)], S.eave, romanesque_registers(S), bay=3.6),
         Part('high', [(14, -2), (26, -2), (26, 12), (14, 12)], T.eave, romanesque_registers(T), bay=3.6)])
"""),
    ('gable_register', 'Gable register (wall face up to the apex with triple window + oculus, raking corbelled '
     'cornice) under b.gable_roof(): the ridge must sit at the apex on the frame midline.', 160, 14, """
b = Building('gable', name='demo')
facade(b, b.frame((0, 0), (14, 0)), [Wall(0, 6, 'banded'), Course(6, 6.3),
    Gable(6.3, 10.0, 13.6, extra=[Win(1.6, 6.8, 9.6, u=c, hood=True, sill=True) for c in (4.6, 7, 9.4)] + [Oculus(7, 11.4, 0.6)])])
b.gable_roof(0, 14, -12, 0, 'y', 10.0, 3.6 / 7)
"""),
    ('parapet_flat_roof', 'Parapet register (outer face, inner face, mitred coping) on every edge + b.flat_roof().', 210, 30,
     """b = Building('flat', footprint=[(0, 0), (12, 0), (12, 8), (0, 8)], height=7)
b.wrap([Wall(0, 6, 'banded', per_bay=[Win(1.0, 1.5, 4.5, kind='rect', sill=True)]), Course(6, 6.25), Parapet(6.25, 7.1)], bay=3.0)
b.flat_roof(b.footprint, 6.6)
"""),
    ('tower_belvedere', 'b.square_tower() (rusticated shaft, openings per face, cap slab) + b.belvedere() (open '
     'lantern, stone spire, finial).', 200, 12, """
b = Building('tower', name='demo')
top = b.square_tower(0, 3.2, 0, 2.6, 19.6, openings={'S': [Win(0.48, v0, v1, u=1.6, d=0.22, seg=6) for v0, v1 in ((3.4, 5.4), (11.0, 13.4))]})
b.belvedere(1.6, 1.3, top, spire=(1.22, top + 4.4))
"""),
    ('octagon_stages', 'b.polygon_stage() twice (walls with openings, corbel table, slab) + geom.frustum roof '
     'between + b.pyramid_roof(ribs=True, finial=...): the Powell rotunda.', 200, 18, """
b = Building('octagon', name='demo')
z = b.polygon_stage(0, 0, 7.0, 18.0, 29.85, course=22.3, cornice=(0.1, 0.38, 0.4),
    ops_fn=lambda f: [Win(0.84, 25.0, 28.3, u=c, hood=True, sill=True, seg=8) for c in (f.L / 2 - 1.05, f.L / 2 + 1.05)])
geom.frustum(b.B, ngon(0, 0, 7.38), z, ngon(0, 0, 5.0), 31.05, 'roof')
z = b.polygon_stage(0, 0, 5.0, 30.6, 34.35, cornice=(0.1, 0.35, 0.35),
    ops_fn=lambda f: [Win(0.76, 31.3, 33.75, u=c, d=0.35, seg=8) for c in (f.L / 2 - 1.12, f.L / 2, f.L / 2 + 1.12)])
b.pyramid_roof(ngon(0, 0, 5.55), z, 38.8, ribs=True, finial=1.3)
"""),
    ('loggia_colonnade', 'b.colonnade(span_v=...) in front of a recessed wall: free-standing columns carrying an '
     'arcaded stone slab.', 165, 10, """
b = Building('loggia', name='demo')
fr = b.frame((0, 0), (14, 0))
facade(b, fr, [Wall(0, 6.2, 'brick', extra=[Door(7.0)]), Cornice(6.2, 6.6, corbels=False)])
b.colonnade(fr, [1.0 + 3.0 * i for i in range(5)], 0.0, 4.2, r=0.22, w=2.2, span_v=6.0)
"""),
    ('corner_pier', 'b.corner_pier() at the four corners of a wrapped box.', 210, 22,
     "b = Building('piers', footprint=[(0, 0), (12, 0), (12, 9), (0, 9)], height=12)\n" + S_SMALL + """
b.wrap(romanesque_registers(S), bay=3.6)
for x, y, sx, sy in ((0, 0, -1, -1), (12, 0, 1, -1), (12, 9, 1, 1), (0, 9, -1, 1)):
    b.corner_pier(x, y, sx, sy, S.eave - 0.45)
b.roof(S.eave, kind='hip')
"""),
    ('site', 'Site pieces (grounds): b.stair() with landing, cheek walls and rails; b.hedge(curb=...); b.lamp(); '
     'b.paving(). Stairs record walkable ramps, the rest colliders.', 215, 24, """
b = Building('site', name='demo')
b.paving([(-10, -16), (16, -16), (16, 0), (-10, 0)])
b.stair(x=(0, 6), foot=-7, top=-2, height=1.5, landing=0, steps=10, rails=(1.5, 4.5))
b.hedge(-9.5, -0.6, -4.5, 0, curb='S')
b.hedge(6.6, 15.5, -4.5, 0, curb='S')
b.lamp(-1.5, -12, (1, 0)); b.lamp(7.5, -12, (-1, 0))
facade(b, b.frame((-10, 0), (16, 0)), [Wall(0, 3, 'banded')], ends=('free', 'free'))
"""),
    ('materials', 'The shared materials, left to right: brick, banded, tower, stone, roof, glass, ornament, paving, '
     'hedge, door, flatroof, dark, metal, lamp.', 180, 20, """
b = Building('materials', name='demo')
for i, m in enumerate(['brick', 'banded', 'tower', 'stone', 'roof', 'glass', 'ornament', 'paving', 'hedge', 'door', 'flatroof', 'dark', 'metal', 'lamp']):
    box(b.B, i * 2.2, i * 2.2 + 1.8, 0, 1.8, 0, 2.4, m)
"""),
]


def main():
    import bpy  # noqa: F401
    import ucla_arch
    from ucla_arch import building as building_mod, pipeline, render
    os.makedirs(OUT, exist_ok=True)
    only = None
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if argv:
        only = set(argv)
    index = ['# ucla_arch visual catalogue', '',
             'Generated by `tools/blender/arch catalog --render`. Each image is exactly what the code under it '
             'creates (run with `from ucla_arch import *`). Lighting is the golden-hour rig with the sun raking '
             'the side in view.', '']
    for name, what, bearing, elev, code in ENTRIES:
        if only and name not in only:
            continue
        pipeline.clear_scene()
        g = {'__name__': 'catalog'}
        exec('from ucla_arch import *\nfrom ucla_arch import geom\n', g)
        exec(textwrap.dedent(code), g)
        b = building_mod.current()
        summary = b.summary()
        objs = pipeline.build_objects(b)
        png = os.path.join(OUT, name + '.jpg')
        render.render(objs, png, 'fit:%d:%d' % (bearing, elev), (900, 560), 'eevee', sun_azimuth=(bearing + 35) % 360)
        warn = [l for l in summary.split('\n') if l.startswith('WARNING')]
        index += ['## %s' % name, '', what, '', '![%s](%s.jpg)' % (name, name), '', '```python', textwrap.dedent(code).strip(), '```', '']
        if warn:
            index += ['Checks reported:', ''] + ['- ' + w for w in warn] + ['']
        print('catalog', name, len(warn), 'warnings')
    if not only:
        with open(os.path.join(OUT, 'index.md'), 'w') as f:
            f.write('\n'.join(index))


if __name__ == '__main__':
    main()
