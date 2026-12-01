"""Parts kit for the procedural campus: recognisable pieces placed by parameters (overrides 'kit').

Every part is placed on a WALL of the building footprint: `wall` = compass facing ('N', 'SE', ...)
picks the longest footprint edge facing that way (or `edge` = an OSM edge index), `u` = position
along it as a fraction 0..1 (left to right seen from outside), and things project outwards (+w).
Heights are metres above the building's ground. All geometry goes into b.B.

  entrance_tower  glass box projecting from the wall, mullion grid, projecting flat cap
                  {u, width=8, depth=3, height=12, cap=1.2}
  canopy          roof on a row of columns in front of the wall, flat or gently curved (timber)
                  {u0, u1, depth=5, height=4.5, curved=true, spacing=5, z0=0 (stands on), w0=0 (start, - = set back)}
  stair           wide flight up to the wall (or a podium)
                  {u, width=10, rise=2.0, run=6}
  arcade          loggia: columns carrying arches in front of the wall, with a soffit slab
                  {u0, u1, height=5, depth=3, bays=null}
  storefront      glazed ground floor strip on the wall face
                  {u0, u1, height=4}
  terrace_rail    glass railing on the roof edge of a flat part (by part name)
                  {part, height=1.1}
"""

import math

from ucla_arch import geom, materials, site_data
from ucla_arch.geom import Frame, fbox

materials.define('timber', color=(0.56, 0.40, 0.24), rough=0.8)
materials.define('mullion', color=(0.18, 0.19, 0.2), metal=0.5, rough=0.4)


def wall_frame(b, wall=None, edge=None):
    es = site_data.edges(b.osm)
    if edge is not None:
        e = next(e for e in es if e['i'] == edge)
    else:
        cands = [e for e in es if e['facing'] == wall]
        if not cands:   # nearest facing
            order = site_data.COMPASS
            k = order.index(wall)
            cands = [e for e in es if e['facing'] in (order[(k + 1) % 8], order[(k - 1) % 8])]
        if not cands:
            raise ValueError('no wall facing %s' % wall)
        e = max(cands, key=lambda e: e['length'])
    return Frame(tuple(e['p0']), tuple(e['p1']))


def _u(fr, u):
    return u * fr.L if u <= 1.0 else u


def entrance_tower(b, fr, u, width=8.0, depth=3.0, height=12.0, cap=1.2, **_):
    uc = _u(fr, u)
    u0, u1 = uc - width / 2, uc + width / 2
    fbox(b.B, fr, u0, u1, 0.0, height, 0.0, depth, 'glass')
    # mullion grid on the three outer faces
    n = max(2, int(width / 1.5))
    for k in range(n + 1):
        uu = u0 + width * k / n
        fbox(b.B, fr, uu - 0.06, uu + 0.06, 0.0, height, depth, depth + 0.08, 'mullion')
    for z in [x * 3.5 for x in range(1, int(height / 3.5) + 1)]:
        fbox(b.B, fr, u0, u1, z - 0.08, z + 0.08, depth, depth + 0.1, 'mullion')
        for us in (u0, u1):
            fbox(b.B, fr, us - 0.05, us + 0.05, z - 0.08, z + 0.08, 0.0, depth, 'mullion')
    fbox(b.B, fr, u0 - cap, u1 + cap, height, height + 0.6, -0.3, depth + cap, 'concrete')


def canopy(b, fr, u0, u1, depth=5.0, height=4.5, curved=True, spacing=5.0, z0=0.0, w0=0.0, **_):
    """z0: what it stands on (0 = ground, or a terrace height); w0: where it starts relative to the
    wall face (negative = set back over a roof terrace behind the wall)."""
    a, c = _u(fr, u0), _u(fr, u1)
    n = max(1, round((c - a) / spacing))
    for k in range(n + 1):
        x, y = fr.P(a + (c - a) * k / n, 0, w0 + depth - 0.4)[:2]
        geom.column(b.B, x, y, z0, z0 + height, 0.18, 'concrete')
    height = z0 + height
    segs = 6 if curved else 1
    rise = 0.9 if curved else 0.0
    pts = []
    for k in range(segs + 1):
        t = k / segs
        w = w0 - 0.2 + (depth + 0.6) * t
        v = height + rise * math.sin(math.pi * t)
        pts.append((w, v))
    for (w0, v0), (w1, v1) in zip(pts, pts[1:]):
        top = [fr.P(a, v0 + 0.25, w0), fr.P(c, v0 + 0.25, w0), fr.P(c, v1 + 0.25, w1), fr.P(a, v1 + 0.25, w1)]
        b.B.face([tuple(p) for p in top][::-1], 'roof' if not curved else 'timber')
        bot = [fr.P(a, v0, w0), fr.P(c, v0, w0), fr.P(c, v1, w1), fr.P(a, v1, w1)]
        b.B.face([tuple(p) for p in bot], 'timber')
    w_end, v_end = pts[-1]
    b.B.face([tuple(p) for p in (fr.P(a, v_end, w_end), fr.P(c, v_end, w_end), fr.P(c, v_end + 0.25, w_end), fr.P(a, v_end + 0.25, w_end))], 'timber')


def stair(b, fr, u, width=10.0, rise=2.0, run=6.0, **_):
    """Steps climb towards the wall: the top step meets the wall at `rise`."""
    uc = _u(fr, u)
    n = max(2, round(rise / 0.16))
    for i in range(n):
        fbox(b.B, fr, uc - width / 2, uc + width / 2, 0.0, rise * (i + 1) / n, 0.0, run * (n - i) / n, 'stone')


def arcade(b, fr, u0, u1, height=5.0, depth=3.0, bays=None, **_):
    a, c = _u(fr, u0), _u(fr, u1)
    n = bays or max(1, round((c - a) / 3.6))
    us = [a + (c - a) * k / n for k in range(n + 1)]
    b.colonnade(fr, us, 0.0, height, w=depth, span_v=height + 1.4)
    fbox(b.B, fr, a, c, height + 1.4, height + 1.7, 0.0, depth + 0.4, 'stone')


def storefront(b, fr, u0, u1, height=4.0, **_):
    a, c = _u(fr, u0), _u(fr, u1)
    fbox(b.B, fr, a, c, 0.0, height, -0.05, 0.12, 'glass')
    n = max(1, int((c - a) / 2.0))
    for k in range(n + 1):
        uu = a + (c - a) * k / n
        fbox(b.B, fr, uu - 0.05, uu + 0.05, 0.0, height, 0.12, 0.18, 'mullion')
    fbox(b.B, fr, a, c, height, height + 0.3, 0.0, 0.25, 'mullion')


def terrace_rail(b, poly, z, height=1.1, **_):
    poly = geom.ccw([tuple(p) for p in poly])
    for i in range(len(poly)):
        fr = Frame(poly[i], poly[(i + 1) % len(poly)])
        if fr.L < 0.5:
            continue
        fbox(b.B, fr, 0.0, fr.L, z, z + height, -0.35, -0.3, 'glass')
        fbox(b.B, fr, 0.0, fr.L, z + height, z + height + 0.06, -0.38, -0.27, 'mullion')


PARTS = dict(entrance_tower=entrance_tower, canopy=canopy, stair=stair, arcade=arcade, storefront=storefront)


def place(b, item, parts_by_name):
    t = item['type']
    if t == 'terrace_rail':
        p = parts_by_name[item['part']]
        z = float(p['eave']) - (0.9 if p.get('roof') == 'flat' else 0.0)
        return terrace_rail(b, p['poly'], z, **{k: v for k, v in item.items() if k not in ('type', 'part')})
    fr = wall_frame(b, item.get('wall'), item.get('edge'))
    args = {k: v for k, v in item.items() if k not in ('type', 'wall', 'edge', 'note')}
    return PARTS[t](b, fr, **args)
