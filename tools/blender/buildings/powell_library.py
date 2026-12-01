"""Powell Library (1929) and its forecourt, as a ucla_arch spec.

Measured from Street View (north facade, NW corner, Royce Quad promenade, 2011) and the OSM
footprint way/422876626. See tools/blender/powell.py for the original hand-written generator.
"""

import math

from ucla_arch import *
from ucla_arch import geom

b = Building('powell_library', osm='way/422876626')
S = ROMANESQUE  # Powell is the reference the style was measured from
E = S.eave
AX = 167.95  # entrance axis


def front(fr, door_u=None):
    facade(b, fr, bays=6, margin=S.margin, registers=romanesque_registers(S, door=Door(door_u) if door_u else None))


def side(fr, bays, door=None):
    """Rear-wing elevation: banded base, one course, tall arched windows (no arcade/medallions)."""
    regs = romanesque_registers(S.replace(up_win=(1.7, 9.6, 14.95), margin=1.4), door=door, arcade=False, medallions=False)
    facade(b, fr, bays=bays, margin=1.4, registers=regs)


def gable_end(fr, apex, triple_w=1.9, gap=2.4, oculus=0.7, arcade=True):
    L = fr.L; mid = L / 2
    base = Wall(0, S.band_top, 'banded', bays=[c for c in (mid - 4.4, mid, mid + 4.4) if 1.0 < c < L - 1.0],
                per_bay=[Win(1.4, 3.2, 5.5, kind='rect', sill=True), Win(1.1, 0.45, 1.3, kind='rect', d=0.2)])
    regs = [base]
    if arcade:
        regs += [Course(S.band_top, S.arc0), Arcade(S.arc0, S.arc1, w=0.9, pitch=1.3, inset=1.0, op_v=(7.45, 8.9)), Course(S.arc1, S.up0)]
        z_up = S.up0
    else:
        regs += [Course(S.band_top, S.arc0)]
        z_up = S.arc0
    ov = E + (apex - E) * 0.38
    wins = [Win(triple_w, 9.6, 14.95, u=c, hood=True, sill=True, d=0.35) for c in (mid - gap, mid, mid + gap)]
    regs += [Gable(z_up, E, apex, extra=wins + [Oculus(mid, ov, oculus)]), Course(S.frieze, S.frieze + 0.22)]
    facade(b, fr, regs)
    for c in (mid - gap / 2, mid + gap / 2):
        b.column(*fr.P(c, 0, 0.12)[:2], 9.6, 14.95 - triple_w / 2, 0.14)


def cornice_only(fr, z0=15.9):
    facade(b, fr, [Wall(z0, S.frieze, 'brick'), Cornice(S.frieze, S.cornice_top, over=0.0)])


# --- front wing ---------------------------------------------------------------------------------
front(b.frame((158.8, 99.0), (134.2, 99.0)))
front(b.frame((201.6, 99.0), (177.1, 99.0)))
FW_APEX = E + 9.5 * S.pitch
gable_end(b.frame((134.2, 99.0), (134.2, 79.9)), FW_APEX)
gable_end(b.frame((201.6, 80.3), (201.6, 99.0)), FW_APEX)
for (x, y, sx, sy) in ((134.2, 99.0, -1, 1), (201.6, 99.0, 1, 1), (134.2, 79.9, -1, -1), (201.6, 80.3, 1, -1)):
    b.corner_pier(x, y, sx, sy, E - 0.45)
for p0, p1 in (((134.2, 79.9), (135.6, 79.9)), ((201.3, 80.3), (201.6, 80.3))):
    facade(b, b.frame(p0, p1), [Wall(0, S.band_top, 'banded'), Wall(S.band_top, E, 'brick')])
cornice_only(b.frame((150.5, 80.0), (186.4, 80.0)))
b.gable_roof(134.2, 201.6, 80.0, 99.0, 'x', E, S.pitch, over_eave=0.55, verge0=0.45, verge1=0.45)

# --- entrance pavilion --------------------------------------------------------------------------
PAV_APEX, ROSE_V, ROSE_R = 22.5, 18.65, 0.82
fr = b.frame((173.9, 100.6), (162.0, 100.6))
L = fr.L; mid = L / 2
portal = Win(3.0, 1.5, 7.3, u=mid, fill='door', d=1.1, rmat='stone')
portal['door_h'] = 3.7
pairs = [Win(0.68, 3.2, 5.6, u=mid + s * 3.9 + o, d=0.25, seg=8) for s in (-1, 1) for o in (-0.5, 0.5)]
trip = [Win(2.0, 9.45, 14.45, u=c, hood=True, sill=True, d=0.38) for c in (mid - 2.45, mid, mid + 2.45)]
rose = Oculus(mid, ROSE_V, ROSE_R, d=0.28, seg=20, ring=0)
facade(b, fr, [
    Wall(0, 7.35, 'banded', extra=[portal] + pairs),
    Course(7.22, 7.37, proj=0.1), Ornament(7.35, 9.1), Course(9.1, 9.28),
    Gable(9.28, E, PAV_APEX, extra=trip + [rose], proj=0.4),
])
for s in (-1, 1):
    fbox(b.B, fr, mid + s * 3.9 - 0.95, mid + s * 3.9 + 0.95, 3.02, 3.2, 0.1, 0.0, 'stone')
    b.column(*fr.P(mid + s * 3.9, 0, 0.05)[:2], 3.2, 5.6 - 0.34, 0.1)
for c in (mid - 1.225, mid + 1.225):
    b.column(*fr.P(c, 0, 0.14)[:2], 9.45, 13.45, 0.16)
# rose window tracery
ring(b.B, fr, mid, ROSE_V, ROSE_R + 0.01, ROSE_R + 0.24, 0.1, 0.0, seg=20)
for k in range(8):
    t = math.pi * k / 4
    beam(b.B, fr.P(mid + 0.18 * math.cos(t), ROSE_V + 0.18 * math.sin(t), -0.12),
         fr.P(mid + ROSE_R * math.cos(t), ROSE_V + ROSE_R * math.sin(t), -0.12), 0.07, 0.07, 'stone')
shape(b.B, fr, circle_pts(mid, ROSE_V, 0.18, 10), w0=-0.08, w1=-0.28, mat='stone', outer_sides=True)
# portal: projecting stone frame with archivolt, colonnettes and pediment
shape(b.B, fr, rect_pts(mid - 2.55, mid + 2.55, 1.45, 8.35), [geom.arch_pts(mid - 1.5, mid + 1.5, 1.5, 7.3)],
      w0=0.6, w1=0.0, mat='stone', outer_sides=True)
ring(b.B, fr, mid, 7.3 - 1.5, 1.52, 2.05, 0.68, 0.6, seg=12, a1=math.pi)
for s in (-1, 1):
    b.column(*fr.P(mid + s * 1.78, 0, 0.75)[:2], 1.5, 5.8, 0.15)
shape(b.B, fr, [(mid - 2.8, 8.35), (mid + 2.8, 8.35), (mid, 9.25)], w0=0.66, w1=0.0, mat='stone', outer_sides=True)
fbox(b.B, fr, mid - 2.85, mid + 2.85, 8.22, 8.4, 0.75, 0.0, 'stone')
b.gable_roof(162.0, 173.9, 90.5, 100.6, 'y', E, (PAV_APEX - E) / mid, over_eave=0.25, verge1=0.38)

# --- flanking towers with belvederes --------------------------------------------------------------
for x0, x1 in ((158.8, 162.0), (173.9, 177.1)):
    top = b.square_tower(x0, x1, 98.4, 101.0, 19.6,
                         openings={'N': [Win(0.48, v0, v1, u=1.6, d=0.22, seg=6) for v0, v1 in ((3.4, 5.4), (11.0, 13.4))]})
    b.belvedere((x0 + x1) / 2, 99.7, top, spire=(1.22, 24.0))

# --- octagonal rotunda ----------------------------------------------------------------------------
OC = (AX, 88.0)
z = b.polygon_stage(*OC, 7.0, 18.0, 29.85, course=22.3, cornice=(0.1, 0.38, 0.4),
                    ops_fn=lambda f: [Win(0.84, 25.0, 28.3, u=c, hood=True, sill=True, seg=8) for c in (f.L / 2 - 1.05, f.L / 2 + 1.05)])
geom.frustum(b.B, ngon(*OC, 7.38), z, ngon(*OC, 5.0), 31.05, 'roof')
z = b.polygon_stage(*OC, 5.0, 30.6, 34.35, corbels=True, cornice=(0.1, 0.35, 0.35),
                    ops_fn=lambda f: [Win(0.76, 31.3, 33.75, u=c, d=0.35, seg=8) for c in (f.L / 2 - 1.12, f.L / 2, f.L / 2 + 1.12)])
for k, v in enumerate(ngon(*OC, 5.0)):  # colonnettes between the upper stage's triple openings
    f = Frame(v, ngon(*OC, 5.0)[(k + 1) % 8])
    for c in (f.L / 2 - 0.56, f.L / 2 + 0.56):
        b.column(*f.P(c, 0, 0.1)[:2], 31.3, 33.75 - 0.38, 0.08, seg=6)
b.pyramid_roof(ngon(*OC, 5.55), z, 38.8, ribs=True, finial=1.3)

# --- rear wings -----------------------------------------------------------------------------------
WING_APEX = E + 7.45 * S.pitch
for (x0, x1, y0, outer, inner_end, door_out, door_in) in (
        (135.6, 150.5, 24.8, 'W', 41.5, None, None),
        (186.4, 201.3, 24.7, 'E', 41.3, Door(72.5 - 24.7), Door(41.3 - 29.0, w=2.0, v1=3.1, kind='rect', door_h=2.5, d=0.45))):
    if outer == 'W':
        side(b.frame((x0, 79.9), (x0, y0)), 14)
        side(b.frame((x1, y0), (x1, inner_end)), 4)
        cornice_only(b.frame((x1, inner_end), (x1, 79.9)))
    else:
        side(b.frame((x1, y0), (x1, 80.3)), 14, door=door_out)
        side(b.frame((x0, inner_end), (x0, y0)), 4, door=door_in)
        cornice_only(b.frame((x0, 80.0), (x0, inner_end)))
    gable_end(b.frame((x0, y0), (x1, y0)), WING_APEX, triple_w=1.7, gap=2.2, oculus=0.6, arcade=False)
    b.corner_pier(x0, y0, -1, -1, E - 0.45); b.corner_pier(x1, y0, 1, -1, E - 0.45)
    b.gable_roof(x0, x1, y0, 80.0 + 7.45, 'y', E, S.pitch, over_eave=0.5, verge0=0.45)

# --- stack block between the wings (flat roof, parapet) -------------------------------------------
STACK = [(150.5, 41.5), (158.8, 41.5), (158.8, 48.0), (177.2, 48.0), (177.2, 41.3), (186.4, 41.3)]
for i, (p0, p1) in enumerate(zip(STACK, STACK[1:])):
    fr = b.frame(p0, p1)
    door = Door(181.6 - 177.2, w=2.0, v1=3.3, kind='rect', door_h=2.6, d=0.45) if i == 4 else None
    n = max(1, round((fr.L - 1.2) / 2.6))
    facade(b, fr, bays=n, margin=0.6, registers=[
        Wall(0, 4.2, 'banded', per_bay=[Win(0.9, 1.3, 3.3, kind='rect', sill=True)], extra=[door] if door else []),
        Course(4.2, 4.45, proj=0.1),
        Wall(4.45, 15.6, 'brick', per_bay=[Win(1.0, 5.4, 14.6, kind='rect', sill=True)]),
        Course(15.6, 15.95, proj=0.28, over=0.2),
        Parapet(15.95, 16.8),
    ])
b.flat_roof(STACK + [(186.4, 80.0), (150.5, 80.0)], 16.0)

# --- forecourt and promenade ----------------------------------------------------------------------
b.paving([(128.5, 101.0), (208.5, 101.0), (208.5, 112.6), (128.5, 112.6)])
b.paving([(158.3, 112.6), (177.0, 112.6), (177.0, 152.6), (158.3, 152.6)])
b.stair(x=(160.5, 175.4), foot=108.5, top=103.5, height=1.5, landing=100.4, steps=10, rails=(164.2, 171.7))
for x0, x1 in ((134.4, 159.9), (176.0, 201.4)):
    b.hedge(x0, x1, 99.0, 103.6, curb='N')
b.solid(165.4, 166.45, 100.4, 101.2, 9.0)  # portal piers
b.solid(169.45, 170.5, 100.4, 101.2, 9.0)
for y in (118.0, 132.0, 146.0):
    b.lamp(158.9, y, (1, 0))
    b.lamp(176.4, y, (-1, 0))
