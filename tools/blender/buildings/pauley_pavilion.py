"""Edwin W. Pauley Pavilion (Welton Becket 1965; NBBJ renovation 2012): the EXTERIOR, with the John Wooden
statue on the north plaza. ucla_arch spec, OSM way/422876622 (footprint 128.5 x 110.3 m).

Research, sources, photo list and what is an estimate: data/arch/pauley_pavilion/refs/notes.json.

What the photos and the lidar show, and what is built here
  * 1965 arena: a 115 x 85 m low hipped roof (Becket's steel space frame) whose edge is carried on white steel
    V-trusses over a recessed dark clerestory. USGS lidar (data/procgen/massing/edwin_w_pauley_pavilion.json):
    roof edge +16.2 m at x -315..-201, y -114.5..-30.5, apex +19.9 m at the centre.
  * 2012 wrap ("terracotta and glass", UCLA Magazine): a lower concourse ring under its own flat roof at
    +10..11 m (lidar), 15 m deep on the north, 6 m on the south and east, 4.6 m on the west - the published
    ">40 ft / 20 ft / 20 ft / 9 ft" - with a glazed ground storey all round;
      NORTH (the front): a glass wall LEANING BACK with slim white fins, a deep thin-edged canopy over the doors and
        the name "EDWIN W. PAULEY PAVILION" in bronze letters standing on the canopy edge; tan terracotta
        panel walls leaning back on both sides, over a pale channel-glass ground storey;
      SOUTH-EAST corner ("EAST" entrance): a full-height glass prow under the pointed, overhanging roof
        corner, doors on both faces, the name over the east doors; the east wall is vertical pleated light
        panels over glass;
      SOUTH: tan terracotta blocks alternating with finned glass slots (the "South Entrance" photo);
      WEST: no post-2012 photo reachable: plain terracotta over a mostly solid base (ESTIMATE);
      NORTH-WEST corner: the students' "Bruin Den" entrance (documented; its form is an ESTIMATE).
  * JOHN WOODEN STATUE (Blair Buswell, bronze, 8 ft, dedicated 26 Oct 2012, "on the arena's north plaza" /
    "at the north entrance"): an ORIGINAL simplified standing figure in the documented pose - suit, arms
    folded, a rolled-up programme in the left hand under the right elbow - 2.44 m tall on a granite plinth
    with a plain name plaque. Not a likeness. Its exact spot is an ESTIMATE (see STATUE below).

Game contract
  * EXTERIOR ONLY. The manifest has NO ramps (0 < STRUCTURAL_RAMPS = 8), so the landmark is not 'structural':
    the game keeps the solid OSM footprint prism; the plaza paving lies on the level ground (z = 0.05) and
    needs no walk surface. One extra solid: the statue with its plinth.
  * Blender X = game x (east), Blender Y = -game z, Z = 0 at the terrain base of way/422876622
    (game y = -1.42). The lidar terrain around the footprint is level within 0.2 m of the base.
  * Checks: python3 tools/blender/buildings/_pauley_check.py (entrances, statue, plaza level, not structural).
  * Optional manifest fields (sitekit.manifest_extras; the generic loader keeps `apron`, ignores the rest):
      apron      [[x,z],...]   the paved plaza + footprint that must be level with the model's ground
      entrances  [{name, x, z, facing:[dx,dz], doors, basis}]  every modelled door group, game x/z, facing out
      statue     {name, x, z, y, height, facing:[dx,dz], heading, sculptor, year, basis}  for a fact plaque / stamp
"""

import math

import bpy
from mathutils import Vector, geometry

from ucla_arch import *
from ucla_arch import geom, materials
from ucla_arch.geom import Frame, box, beam, prism, shape, fbox, rect_pts
import modernkit as mk
import sitekit as sk

mk.setup()
sk.export_compat()

d = materials.define
d('tc_tan', texture=mk._panel_tex((0.76, 0.69, 0.56), 0.035, 0.6, 1.5, joint=0.012, joint_dark=0.62, seed=41), tile=(0.6, 1.5), rough=0.8, nstrength=0.7)
d('channel_glass', texture=mk._panel_tex((0.72, 0.78, 0.79), 0.02, 0.4, 3.6, joint=0.02, joint_dark=0.8, seed=42), tile=(0.4, 3.6), rough=0.3, nstrength=0.5)
d('pleat', color=(0.87, 0.85, 0.79), rough=0.55)
d('pleat_shade', color=(0.70, 0.69, 0.65), rough=0.55)
d('letter_bronze', color=(0.66, 0.44, 0.31), metal=0.85, rough=0.32)
d('canopy_dark', color=(0.27, 0.26, 0.25), metal=0.5, rough=0.45)
d('roof_edge', color=(0.62, 0.63, 0.63), metal=0.6, rough=0.4)
d('plinth_granite', texture=sk._granite((0.30, 0.30, 0.31), seed=64), tile=(1.2, 1.2), rough=0.45)
d('bronze', color=(0.27, 0.20, 0.135), metal=0.6, rough=0.5)
d('truss_white', color=(0.90, 0.89, 0.85), rough=0.5)
sk.smooth('bronze')

b = Building('pauley_pavilion', osm='way/422876622')
B, G = b.B, b.G

GF = 4.4          # top of the glazed ground storey / canopy level
EAVE = 10.2       # soffit of the concourse ring roof (lidar: ring roof +9.9..11.1)
RING_TOP = 10.9   # top of its fascia
LEAN = 2.7        # the north walls lean back from the footprint line to the ring roof edge (lidar: y = -18.4)
OV = 2.0          # ring roof overhang on the east and south (lidar: x -192.4, y -122.4)
AX0, AX1, AY0, AY1 = -315.5, -200.5, -115.0, -30.0   # the 1965 roof edge (lidar)
A_EAVE, A_FAS, APEX = 16.0, 0.6, 19.9                 # its soffit, fascia depth and apex (lidar)
STRIP = EAVE

P = mk.osm_poly(b)            # counter-clockwise from the north-east corner, see `arch footprint`
E = lambda i: (P[i], P[(i + 1) % len(P)])
ENTRANCES = []


def note_entrance(name, fr, u, doors, basis, w=0.0):
    p = fr.P(u, 0, w)
    ENTRANCES.append(dict(name=name, x=round(p.x, 2), z=round(-p.y, 2), facing=[round(fr.n.x, 3), round(-fr.n.y, 3)], doors=doors, basis=basis))


class SFrame:
    """A wall frame leaning back: u along p0->p1 at height z0, v up the slope, w out of the sloped plane."""

    def __init__(self, p0, p1, z0, z1, lean):
        f = Frame(p0, p1)
        self.o = Vector((p0[0], p0[1], z0)); self.d = f.d; self.L = f.L
        s = Vector((-f.n.x * lean, -f.n.y * lean, z1 - z0))
        self.H = s.length
        self.s = s.normalized()
        self.n = self.d.cross(self.s) * -1.0
        if self.n.dot(f.n) < 0:
            self.n = -self.n

    def P(self, u, v, w=0.0):
        return self.o + self.d * u + self.s * v + self.n * w


# ----------------------------------------------------------------------------------------------- skins
GLASS, FRAME = 'glass_curtain', 'alum'
ground = mk.storefront(glass=GLASS, frame=FRAME, mull=1.6, head=GF - 0.35, wall=FRAME)
ground_channel = mk.stack([(GF - 0.35, 'channel_glass'), (GF, FRAME)])


def doors(n, glass=GLASS, h=2.55, head=GF - 0.35, pair_w=2.0):
    """Skin: n pairs of glazed aluminium doors side by side (0.1 m posts between), glass above the 2.55 m heads."""
    def skin(acc, fr, u0, u1, v0, v1):
        hd = min(v1, v0 + head)
        shape(acc, fr, rect_pts(u0, u1, v0, hd), w0=0.0, mat=glass)
        if hd < v1 - 0.01:
            shape(acc, fr, rect_pts(u0, u1, hd, v1), w0=0.0, mat=FRAME)
        w = (u1 - u0) / n
        for k in range(n):
            a = u0 + k * w
            for ua, ub in ((a, a + 0.09), (a + w - 0.09, a + w), (a + w / 2 - 0.05, a + w / 2 + 0.05)):   # posts + meeting stiles
                fbox(acc, fr, ua, ub, v0, v0 + h, 0.09, 0.0, FRAME)
            fbox(acc, fr, a, a + w, v0 + h, v0 + h + 0.12, 0.1, 0.0, FRAME)                     # head / transom bar
            fbox(acc, fr, a + 0.09, a + w - 0.09, v0, v0 + 0.22, 0.07, 0.0, FRAME)              # bottom rails
            for s in (-1, 1):                                                                  # pull handles
                uc = a + w / 2 + s * 0.16
                fbox(acc, fr, uc - 0.02, uc + 0.02, v0 + 0.85, v0 + 1.35, 0.16, 0.09, 'letter_bronze')
        fbox(acc, fr, u0, u0 + 0.09, v0 + h, hd, 0.09, 0.0, FRAME)
        fbox(acc, fr, u1 - 0.09, u1, v0 + h, hd, 0.09, 0.0, FRAME)
    return skin


def pleats(pitch=1.6, depth=0.5, w0=0.05):
    """Skin: vertical folded panels (a sawtooth in plan): the east wall of the 2012 corner photo."""
    def skin(acc, fr, u0, u1, v0, v1):
        n = max(1, int(round((u1 - u0) / pitch)))
        for k in range(n):
            a = u0 + (u1 - u0) * k / n; c = u0 + (u1 - u0) * (k + 1) / n
            p = [fr.P(a, v0, w0), fr.P(c, v0, w0 + depth), fr.P(c, v1, w0 + depth), fr.P(a, v1, w0)]
            acc.oface(p, 'pleat', fr.n)
            q = [fr.P(c, v0, w0 + depth), fr.P(c, v0, w0), fr.P(c, v1, w0), fr.P(c, v1, w0 + depth)]
            acc.oface(q, 'pleat_shade', fr.d, 0.75)
            acc.oface([fr.P(a, v0, w0), fr.P(c, v0, w0 + depth), fr.P(c, v0, w0)], 'pleat_shade', (0, 0, -1), 0.6)
        shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=0.0, mat='pleat_shade')
    return skin


def tc_block(proj=0.4):
    """Skin: a tan terracotta panel block standing proud of the wall plane."""
    def skin(acc, fr, u0, u1, v0, v1):
        shape(acc, fr, rect_pts(u0, u1, v0, v1), w0=proj, w1=0.0, mat='tc_tan', outer_sides=True)
    return skin


def finned_glass(pitch=1.0, depth=0.30, floor=3.2, top_over=0.25):
    """Skin: glass slot with deep white vertical fins (South Entrance photo)."""
    cw = mk.curtain(GLASS, 'alum_white', mull=pitch, floor=floor, z_floor0=GF - floor, mw=0.06, md=0.1)

    def skin(acc, fr, u0, u1, v0, v1):
        cw(acc, fr, u0, u1, v0, v1)
        mk.fins(acc, fr, u0, u1, v0, v1 + top_over, pitch, depth, 0.05, 'alum_white')
    return skin


def wall(i, skin, z0=0.0, z1=EAVE):
    p0, p1 = E(i)
    fr = Frame(p0, p1)
    mk._as_skin(skin)(B, fr, 0.0, fr.L, z0, z1)
    b._note_frame(fr)
    return fr


def text_on(acc, fr, txt, uc, v0, size, w, mat='letter_bronze', depth=0.1, space=1.0):
    """Raised letters (Blender's built-in font) centred at u=uc, baseline v0, standing on the frame plane at w."""
    cu = bpy.data.curves.new('lbl', 'FONT')
    cu.body = txt; cu.size = size; cu.space_character = space; cu.extrude = depth / 2; cu.align_x = 'CENTER'
    ob = bpy.data.objects.new('lbl', cu)
    bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = ob.evaluated_get(dg).to_mesh()
    vs = [v.co.copy() for v in me.vertices]
    for poly in me.polygons:
        acc.face([fr.P(uc + vs[i][0], v0 + vs[i][1], w + vs[i][2] + depth / 2) for i in poly.vertices], mat)
    ob.evaluated_get(dg).to_mesh_clear()
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu)


# ----------------------------------------------------------------------------------------------- EAST + SOUTH-EAST PROW
# edge 14: east wall (68 m), edge 13: east wall running out to the prow (37 m), edge 12: the prow's short south
# face (4.9 m), edge 11: south wall next to the prow (23.5 m), edge 15: the north-east chamfer.
upper_e = pleats()
wall(14, mk.stack([(GF, ground), (EAVE, upper_e)]))
PROW_E = 14.0                                           # glass on the east face, measured from the prow tip
prow_glass = mk.curtain(GLASS, FRAME, mull=1.55, floor=3.2, z_floor0=GF - 3.2, mw=0.08, md=0.16)
f13 = wall(13, mk.split([(PROW_E, mk.stack([(GF, mk.split([(1.4, prow_glass), (1.4 + 6.2, doors(3, head=GF)), (99, prow_glass)])), (EAVE, prow_glass)])),
                         (99, mk.stack([(GF, ground), (EAVE, upper_e)]))]))
note_entrance('East entrance (south-east corner, east face)', f13, 1.4 + 3.1, 3, 'OSM entrance node + 2012 photo (doors, EAST label)')
text_on(B, f13, 'EDWIN W. PAULEY PAVILION', 1.4 + 3.1 + 2.2, GF + 0.2, 0.42, 0.18, depth=0.05)
f12 = wall(12, mk.stack([(GF, mk.split([(0.45, prow_glass), (4.45, doors(2, head=GF)), (99, prow_glass)])), (EAVE, prow_glass)]))
note_entrance('East entrance (south-east corner, south face)', f12, 2.45, 2, 'OSM entrance node + 2012 photo')
wall(11, mk.stack([(GF, ground), (EAVE, upper_e)]))
wall(15, 'tc_tan')

# ----------------------------------------------------------------------------------------------- SOUTH
# edge 10 (92.1 m, u from the west): terracotta blocks 11 m / finned glass slots 6 m; the South Entrance in the
# middle slot; a service door in the first block (the truck tunnel is documented on the south side; position ESTIMATE)
f10 = Frame(*E(10))
b._note_frame(f10)
u = 0.0
for k in range(6):
    w_tc = 11.0 if k < 5 else f10.L - u
    if k == 0:
        mk.split([(2.5, 'precast_warm'), (8.0, 'alum_dark'), (99, 'precast_warm')])(B, f10, u, u + w_tc, 0.0, GF)
    else:
        ground(B, f10, u, u + w_tc, 0.0, GF)
    tc_block()(B, f10, u, u + w_tc, GF, EAVE)
    u += w_tc
    if k < 5:
        if k == 2:
            doors(3, head=GF)(B, f10, u, u + 6.0, 0.0, GF)
            mk.canopy(B, f10, u - 0.6, u + 6.6, 3.0, 2.2, t=0.35, mat='canopy_dark')
            note_entrance('South entrance', f10, u + 3.0, 3, 'UCLA Magazine photo "South Entrance" (glass slot between terracotta blocks); position on the face ESTIMATED (centre)')
            S_ENT = f10.P(u + 3.0, 0, 0)
        else:
            ground(B, f10, u, u + 6.0, 0.0, GF)
        finned_glass()(B, f10, u, u + 6.0, GF, EAVE)
        u += 6.0
wall(9, 'tc_tan')

# ----------------------------------------------------------------------------------------------- WEST (ESTIMATE)
# edges 6 (north end of the west ring), 7 (west face, 91 m), 8 (its south end)
f8 = wall(8, mk.stack([(GF, mk.split([(1.9, ground), (1.9 + 4.2, doors(2, head=GF)), (99, ground)])), (STRIP, 'tc_tan')]), z1=STRIP)
note_entrance('West entrance (south-west corner, south face)', f8, 4.0, 2, 'OSM entrance node; form ESTIMATED')
f7 = Frame(*E(7))
b._note_frame(f7)
L7 = f7.L
mk.split([(8.0, ground), (-12.0, 'precast_warm'), (-6.3, ground), (-2.1, doors(2, head=GF)), (99, ground)])(B, f7, 0.0, L7, 0.0, GF)
shape(B, f7, rect_pts(0.0, L7, GF, STRIP), w0=0.0, mat='tc_tan')
note_entrance('West entrance (south-west corner, west face)', f7, L7 - 4.2, 2, 'OSM entrance node; form ESTIMATED')
mk.canopy(B, f7, L7 - 7.0, L7 - 1.4, 3.0, 1.8, t=0.3, mat='canopy_dark')
wall(6, mk.stack([(GF, ground), (STRIP, 'tc_tan')]), z1=STRIP)
# edge 5: the main west wall's north end = the Bruin Den entrance (north-west corner)
f5 = wall(5, mk.stack([(GF, mk.split([(2.2, ground), (2.2 + 6.2, doors(3, head=GF)), (99, ground)])), (EAVE, 'tc_tan')]))
mk.canopy(B, f5, 1.4, 9.2, 3.0, 2.0, t=0.35, mat='canopy_dark')
note_entrance('Bruin Den student entrance (north-west corner)', f5, 5.3, 3, 'UCLA Magazine 2012: student entrance at the north-west corner; form ESTIMATED')
# blue-and-gold band over the students' door (colours only, no logo)
fbox(B, f5, 1.4, 9.2, GF + 0.15, GF + 0.95, 0.5, 0.42, 'steel_blue')
fbox(B, f5, 1.4, 9.2, GF + 0.02, GF + 0.15, 0.5, 0.42, 'steel_yellow')

# ----------------------------------------------------------------------------------------------- NORTH (the front)
def north_flank(i, layout):
    """Ground storey of pale channel glass, above it terracotta leaning back with one finned glass slot."""
    p0, p1 = E(i)
    fr = Frame(p0, p1)
    b._note_frame(fr)
    ground_channel(B, fr, 0.0, fr.L, 0.0, GF)
    fbox(B, fr, 0.0, fr.L, GF - 0.12, GF + 0.1, 0.3, 0.0, FRAME)          # ledge under the leaning panels
    sf = SFrame(p0, p1, GF, RING_TOP, LEAN)
    a0, a1 = layout
    shape(B, sf, rect_pts(0.0, a0, 0.0, sf.H), w0=0.0, mat='tc_tan')
    shape(B, sf, rect_pts(a1, sf.L, 0.0, sf.H), w0=0.0, mat='tc_tan')
    cw = mk.curtain(GLASS, 'alum_white', mull=1.0, floor=sf.H / 2, z_floor0=0.0, mw=0.06, md=0.1)
    cw(B, sf, a0, a1, 0.0, sf.H)
    mk.fins(B, sf, a0, a1, 0.0, sf.H + 0.25, 1.0, 0.28, 0.05, 'alum_white')
    return fr, sf


frNE, sfNE = north_flank(0, (20.0, 24.0))
frNW, sfNW = north_flank(4, (16.0, 20.0))
# end blades where the leaning wall meets the vertical corner walls
for (x, y), sgn in ((P[0], -1), (P[5], 1)):
    B.oface([(x, y, GF), (x, y, RING_TOP), (x, y - LEAN, RING_TOP)], 'alum_white', (sgn, 0, 0))

# vestibule: edges 1 (east cheek), 2 (the 28.8 m front), 3 (west cheek)
f2 = Frame(*E(2))
b._note_frame(f2); b._note_frame(Frame(*E(1))); b._note_frame(Frame(*E(3)))
DOOR_H = 3.3                                        # canopy soffit (doors 2.55 + transom light)
lay = [(1.3, None), (4.2, 2), (3.8, None), (4.2, 2), (1.8, None), (4.2, 2), (3.8, None), (4.2, 2), (1.3, None)]
u = 0.0
vest_glass = mk.storefront(glass=GLASS, frame=FRAME, mull=1.9, head=DOOR_H, wall=FRAME)
k_d = 0
for w_, n_ in lay:
    w_ = w_ * f2.L / 28.8
    if n_:
        doors(n_, head=DOOR_H)(B, f2, u, u + w_, 0.0, DOOR_H)
        k_d += 1
        note_entrance('North entrance (front door), door group %d of 4' % k_d, f2, u + w_ / 2, n_, '2012 photo of the north entrance (door pairs under the canopy); grouping ESTIMATED')
    else:
        vest_glass(B, f2, u, u + w_, 0.0, DOOR_H)
    u += w_
for i in (1, 3):                                    # cheeks, ground storey
    fr = Frame(*E(i))
    shape(B, fr, rect_pts(0.0, fr.L, 0.0, GF), w0=0.0, mat='alum_white')
# canopy: deep and THIN-EDGED (2012 photo): a wedge from the wall (soffit +3.3, top +4.4) out 3.0 m to a 0.22 m
# front edge at +3.73..3.95; the bronze letters stand on that edge, widely tracked. Depth, edge height: ESTIMATE.
CAN_D, CE0, CE1 = 3.0, 3.73, 3.95
ua, ub = -0.6, f2.L + 0.6
cq = lambda u_, v_, w_: tuple(f2.P(u_, v_, w_))
B.oface([cq(ua, GF, 0), cq(ub, GF, 0), cq(ub, CE1, CAN_D), cq(ua, CE1, CAN_D)], 'canopy_dark', (0, 0, 1))
B.oface([cq(ua, DOOR_H, 0), cq(ub, DOOR_H, 0), cq(ub, CE0, CAN_D), cq(ua, CE0, CAN_D)], 'soffit', (0, 0, -1), geom.AO_SOFFIT)
for uu, sg in ((ua, -1), (ub, 1)):
    B.oface([cq(uu, DOOR_H, 0), cq(uu, GF, 0), cq(uu, CE1, CAN_D), cq(uu, CE0, CAN_D)], 'canopy_dark', tuple(f2.d * sg))
fbox(B, f2, ua, ub, CE0, CE1, CAN_D + 0.03, CAN_D - 0.05, 'roof_edge')
text_on(B, f2, 'EDWIN W. PAULEY PAVILION', f2.L / 2, CE1 + 0.02, 1.05, CAN_D - 0.22, depth=0.1, space=1.32)
# leaning glass above the canopy (from the vestibule front back to the ring roof edge), white fins running past its top
YTOP = P[0][1] - LEAN
VLEAN = E(2)[0][1] - YTOP
sf2 = SFrame(E(2)[0], E(2)[1], GF, RING_TOP, VLEAN)
mk.curtain(GLASS, 'alum_white', mull=1.44, floor=sf2.H / 2, z_floor0=0.0, mw=0.06, md=0.1)(B, sf2, 0.0, sf2.L, 0.0, sf2.H)
# slim white blades on every mullion, running past the top of the glass (2012 photo; critic: were 0.55 x 0.09 slabs hiding the glass)
mk.fins(B, sf2, 0.0, sf2.L, 0.0, sf2.H + 0.45, 1.44, 0.34, 0.05, 'alum_white')
for i, sgn in ((1, 1), (3, -1)):                    # leaning cheeks of the vestibule
    (xa, ya), (xb, yb) = E(i)
    yo, yi = max(ya, yb), min(ya, yb)
    x = (xa + xb) / 2
    for dx, want in ((0.0, sgn), (-sgn * 0.01, -sgn)):
        B.oface([(x + dx, yo, GF), (x + dx, yi, GF), (x + dx, YTOP, RING_TOP)], 'alum_white', (want, 0, 0))

# ----------------------------------------------------------------------------------------------- RING ROOF (2012)
XW, XE = P[6][0], P[0][0]
tip = P[13]
RO = [(P[15][0] + OV, YTOP), (P[5][0], YTOP), (P[5][0], P[6][1]), (P[7][0] - 0.3, P[6][1]), (P[7][0] - 0.3, P[8][1] - OV), (P[10][0], P[10][1] - OV),
      (P[11][0], P[11][1] - OV), (P[12][0] + 0.2, P[12][1] - OV), (tip[0] + OV + 1.6, tip[1] - OV - 1.5), (P[14][0] + OV, P[14][1])]
RO = geom.ccw(RO)
prism(B, RO, EAVE, RING_TOP, 'roof_edge', top=False)
for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in RO]]):
    B.oface([(RO[k][0], RO[k][1], RING_TOP) for k in t], 'flatroof', (0, 0, 1))
    B.oface([(RO[k][0], RO[k][1], EAVE) for k in t], 'soffit', (0, 0, -1), geom.AO_SOFFIT)
# soffit ribs under the overhang (the beams of the corner photo), east and south only
n = len(RO)
for i in range(n):
    a, c = Vector((RO[i][0], RO[i][1])), Vector((RO[(i + 1) % n][0], RO[(i + 1) % n][1]))
    L = (c - a).length
    t = (c - a) / L
    if not (t.x > 0.7 or t.y > 0.7) or a.x < P[9][0] - 1 and c.x < P[9][0] - 1:      # counter-clockwise: south runs east, east runs north
        continue
    inn = Vector((-t.y, t.x))
    m = max(1, int(L / 3.2))
    for k in range(1, m):
        p = a + t * (L * k / m)
        q = p + inn * (OV + 0.6)
        beam(B, (p.x + inn.x * 0.1, p.y + inn.y * 0.1, EAVE - 0.16), (q.x, q.y, EAVE - 0.16), 0.2, 0.32, 'soffit')

# ----------------------------------------------------------------------------------------------- 1965 ARENA ROOF
# recessed dark clerestory, white V-trusses at the roof edge, thin fascia, shallow hip
CL = 3.0                                            # clerestory wall behind the trusses
prism(B, mk.rect(AX0 + CL, AX1 - CL, AY0 + CL, AY1 - CL), RING_TOP, A_EAVE, 'alum_dark', top=False)
AR = geom.ccw(mk.rect(AX0, AX1, AY0, AY1))
prism(B, AR, A_EAVE, A_EAVE + A_FAS, 'truss_white', top=False)
for t in geometry.tessellate_polygon([[Vector((p[0], p[1], 0)) for p in AR]]):
    B.oface([(AR[k][0], AR[k][1], A_EAVE) for k in t], 'soffit', (0, 0, -1), geom.AO_SOFFIT)
xc, yc = (AX0 + AX1) / 2, (AY0 + AY1) / 2
half = ((AX1 - AX0) - (AY1 - AY0)) / 2
RW, RE = (xc - half, yc, APEX), (xc + half, yc, APEX)
for i in range(4):
    a, c = AR[i], AR[(i + 1) % 4]
    ra = RW if a[0] < xc else RE; rc = RW if c[0] < xc else RE
    pa, pc = (a[0], a[1], A_EAVE + A_FAS), (c[0], c[1], A_EAVE + A_FAS)
    want = (c[1] - a[1], -(c[0] - a[0]), 300.0)
    B.oface([pa, pc, ra] if ra is rc else [pa, pc, rc, ra], 'flatroof', want)
TI = 0.5                                            # truss plane inside the roof edge
for (p0, p1, nv) in (((AX0 + TI, AY0 + TI), (AX1 - TI, AY0 + TI), 14), ((AX1 - TI, AY0 + TI), (AX1 - TI, AY1 - TI), 10),
                     ((AX1 - TI, AY1 - TI), (AX0 + TI, AY1 - TI), 14), ((AX0 + TI, AY1 - TI), (AX0 + TI, AY0 + TI), 10)):
    fr = Frame(p0, p1)
    sp = fr.L / nv
    zb, zt = RING_TOP + 0.25, A_EAVE - 0.05
    beam(B, tuple(fr.P(0, zb, 0)), tuple(fr.P(fr.L, zb, 0)), 0.3, 0.3, 'truss_white')
    for k in range(nv):
        top0, bot, top1 = fr.P(k * sp, zt, 0), fr.P((k + 0.5) * sp, zb, 0), fr.P((k + 1) * sp, zt, 0)
        beam(B, tuple(top0), tuple(bot), 0.3, 0.3, 'truss_white')
        beam(B, tuple(bot), tuple(top1), 0.3, 0.3, 'truss_white')
        # raking strut back to the clerestory wall head (the W of the old photos)
        back = fr.P((k + 0.5) * sp, zt, -(CL - TI))
        beam(B, tuple(bot), tuple(back), 0.22, 0.22, 'truss_white')

# ----------------------------------------------------------------------------------------------- PLAZA (level ground, no walk surface needed)
PZ = 0.05
YW = -7.6                                           # south edge of Bruin Walk (OSM way/128137518, 5 m wide, centre y = -5)
b.paving([(XW - 4.0, P[0][1] + 0.3), (XE + 4.0, P[0][1] + 0.3), (XE + 4.0, YW), (XW - 4.0, YW)], z=PZ)
b.paving([(tip[0] - 9.0, tip[1] - 4.5), (tip[0] + 4.5, tip[1] - 4.5), (tip[0] + 4.5, tip[1] + 14.0), (tip[0] - 3.0 + 0.4, tip[1] + 14.0), (tip[0] - 3.4, tip[1] - 0.1), (tip[0] - 9.0, tip[1] + 0.9)], z=PZ)
b.paving([(P[7][0] - 4.5, P[8][1] - 4.5), (P[8][0] + 1.0, P[8][1] - 4.5), (P[8][0] + 1.0, P[8][1] - 0.02), (P[7][0] - 0.02, P[8][1] - 0.02), (P[7][0] - 0.02, P[8][1] + 11.0), (P[7][0] - 4.5, P[8][1] + 11.0)], z=PZ)
b.paving([(S_ENT.x - 7.0, S_ENT.y - 4.5), (S_ENT.x + 7.0, S_ENT.y - 4.5), (S_ENT.x + 7.0, S_ENT.y - 0.05), (S_ENT.x - 7.0, S_ENT.y - 0.05)], z=PZ)
b.paving([(P[6][0] - 5.0, P[6][1] + 0.02), (P[6][0] - 0.02, P[6][1] + 0.02), (P[6][0] - 0.02, P[5][1] + 0.3), (P[6][0] - 5.0, P[5][1] + 0.3)], z=PZ)

# ----------------------------------------------------------------------------------------------- JOHN WOODEN STATUE
# Position: "on the arena's north plaza" / "graces the north entrance" (UCLA Newsroom). The one close photo shows
# tan leaning terracotta right behind the figure and leaning glass a few metres to the photo's left, i.e. the figure
# stands in front of a terracotta flank beside the entrance glass. Which flank and the exact offsets are an ESTIMATE:
# west flank, 4.5 m west of the vestibule, 4.5 m in front of the wall, facing north across Bruin Walk.
# UPDATE: OpenStreetMap maps the statue itself (node/8039231557 'John R. Wooden', artwork_type=statue, bronze) at
# game x -223.5, z 10.3 on the north plaza, east of the vestibule. That mapped position replaces the estimate.
SX, SY = -223.5, -10.3
HEAD = 0.0                    # compass heading the figure faces (north)
FIG_H = 2.44                  # 8 ft (Wikipedia / UCLA Newsroom)
PL_H = 0.9                    # plinth height (ESTIMATE)
K = FIG_H / 1.80              # figure authored life-size (1.80 m), scaled to 8 ft
R = 1.9                       # metaball size per unit of real half extent (an isolated element meshes at 0.575 of its size)
xf = sk.place(SX, SY, PL_H - 0.01, HEAD, K)   # figure space (facing +x, y to its left, z up, life-size metres) -> world


def Eb(co, half, **kw):
    return dict(type='ELLIPSOID', co=co, r=1.0, size=tuple(h * R for h in half), **kw)


def loft(secs, seg=20, power=2.6, cap0=True, cap1=True, mat='bronze'):
    """Skin through horizontal super-elliptical sections (z, cx, cy, rx, ry): tailored cloth (jacket, trouser legs)."""
    rings = []
    for (z, cx, cy, rx, ry) in secs:
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            c, s_ = math.cos(a), math.sin(a)
            ring.append((cx + rx * math.copysign(abs(c) ** (2 / power), c), cy + ry * math.copysign(abs(s_) ** (2 / power), s_), z))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        (z0, cx0, cy0, _, _), (z1, cx1, cy1, _, _) = secs[i], secs[i + 1]
        for k in range(seg):
            j = (k + 1) % seg
            mid = ((r0[k][0] + r0[j][0]) / 2 - (cx0 + cx1) / 2, (r0[k][1] + r0[j][1]) / 2 - (cy0 + cy1) / 2, 0.0)
            B.oface([xf(*r0[k]), xf(*r0[j]), xf(*r1[j]), xf(*r1[k])], mat, _rot(mid))
    if cap0:
        B.oface([xf(*q) for q in rings[0]], mat, (0, 0, -1))
    if cap1:
        B.oface([xf(*q) for q in rings[-1]], mat, (0, 0, 1))


def _rot(v):
    """Direction in figure space -> world (heading only)."""
    o = xf(0, 0, 0); q = xf(*v)
    return (q[0] - o[0], q[1] - o[1], q[2] - o[2])


def limb(pts, radii, seg=10, mat='bronze'):
    """Round sleeve along a polyline with a radius per point."""
    Pv = [Vector(p) for p in pts]
    rings = []
    for i, p in enumerate(Pv):
        t = (Pv[min(i + 1, len(Pv) - 1)] - Pv[max(i - 1, 0)]).normalized()
        side = t.cross(Vector((0, 0, 1)))
        if side.length < 1e-6:
            side = Vector((0, 1, 0))
        side.normalize()
        up = side.cross(t).normalized()
        rings.append([p + (side * math.cos(2 * math.pi * k / seg) + up * math.sin(2 * math.pi * k / seg)) * radii[i] for k in range(seg)])
    for i in range(len(Pv) - 1):
        a_, b_ = rings[i], rings[i + 1]
        ctr = (Pv[i] + Pv[i + 1]) / 2
        for k in range(seg):
            j = (k + 1) % seg
            mid = (a_[k] + a_[j] + b_[k] + b_[j]) / 4 - ctr
            B.oface([xf(*a_[k]), xf(*a_[j]), xf(*b_[j]), xf(*b_[k])], mat, _rot(tuple(mid)))
    B.oface([xf(*q) for q in rings[0]], mat, _rot(tuple(Pv[0] - Pv[1])))
    B.oface([xf(*q) for q in rings[-1]], mat, _rot(tuple(Pv[-1] - Pv[-2])))


_v0 = len(B.V)
_f0 = len(B.F)
# Re-sculpted by the critic pass: the first figure read as a shop mannequin (0.75 m across the shoulders at life
# size, rod forearms, a blank egg head, no glasses). Proportions below are life-size metres for a stocky 1.80 m man.
# suit jacket: hem at mid thigh, slight waist, deep chest, sloping shoulders, collar; then the neck
loft([(0.775, 0.004, 0, 0.128, 0.214), (0.800, 0.004, 0, 0.130, 0.216), (0.920, 0.004, 0, 0.127, 0.206), (1.080, 0.004, 0, 0.122, 0.192),
      (1.230, 0.008, 0, 0.132, 0.200), (1.340, 0.010, 0, 0.136, 0.208), (1.405, 0.006, 0, 0.126, 0.208), (1.450, 0.002, 0, 0.108, 0.190),
      (1.490, 0.002, 0, 0.086, 0.138), (1.515, 0.006, 0, 0.070, 0.086), (1.535, 0.010, 0, 0.056, 0.058), (1.600, 0.016, 0, 0.052, 0.054)], seg=24, power=2.25)
for s in (-1, 1):                                    # trouser legs: tapered, breaking over the shoes
    loft([(0.060, 0.016, s * 0.112, 0.104, 0.082), (0.105, 0.010, s * 0.112, 0.094, 0.080), (0.300, 0.004, s * 0.108, 0.086, 0.082),
          (0.520, 0.006, s * 0.104, 0.090, 0.090), (0.800, 0.002, s * 0.100, 0.104, 0.104)], seg=14, power=2.1, cap1=False)
    limb([(0.014, s * 0.112, 0.118), (0.014, s * 0.112, 0.100)], [0.103, 0.103], seg=12)                     # trouser cuff
# right arm (y < 0): down to the elbow, forearm across the chest ON TOP, hand resting on the left upper arm
limb([(0.000, -0.130, 1.422), (0.000, -0.185, 1.416), (0.002, -0.226, 1.390), (0.010, -0.250, 1.335), (0.040, -0.268, 1.262), (0.078, -0.275, 1.195),
      (0.168, -0.120, 1.236), (0.196, 0.050, 1.264), (0.168, 0.150, 1.282)],
     [0.050, 0.062, 0.070, 0.072, 0.068, 0.066, 0.060, 0.053, 0.049], seg=12)
limb([(0.192, 0.020, 1.259), (0.196, 0.050, 1.264)], [0.058, 0.058], seg=12)                                   # jacket cuff
# left arm (y > 0): forearm underneath, hand coming out under the right elbow with the rolled programme
limb([(0.000, 0.130, 1.422), (0.000, 0.185, 1.416), (0.002, 0.226, 1.390), (0.010, 0.250, 1.335), (0.040, 0.268, 1.260), (0.078, 0.275, 1.178),
      (0.166, 0.120, 1.158), (0.180, -0.060, 1.142), (0.172, -0.150, 1.130)],
     [0.050, 0.062, 0.070, 0.072, 0.068, 0.066, 0.060, 0.053, 0.049], seg=12)
limb([(0.180, -0.035, 1.144), (0.180, -0.065, 1.141)], [0.058, 0.058], seg=12)
for kb in range(3):                                  # sleeve buttons on the upper (right) cuff
    limb([(0.236, -0.020 + kb * 0.022, 1.250 + kb * 0.003), (0.247, -0.020 + kb * 0.022, 1.250 + kb * 0.003)], [0.008, 0.008], seg=6)
# shirt collar, tie knot and tie, lapels on the chest above the folded arms
for s in (-1, 1):
    B.oface([xf(0.074, s * 0.004, 1.520), xf(0.066, s * 0.062, 1.545), xf(0.080, s * 0.070, 1.500), xf(0.100, s * 0.022, 1.478)], 'bronze', _rot((1, 0, 0.5)))
    B.oface([xf(0.086, s * 0.070, 1.505), xf(0.094, s * 0.122, 1.455), xf(0.150, s * 0.100, 1.330), xf(0.150, s * 0.022, 1.300), xf(0.118, s * 0.034, 1.440)], 'bronze', _rot((1, 0, 0.3)))
    B.oface([xf(0.094, s * 0.122, 1.455), xf(0.078, s * 0.126, 1.455), xf(0.136, s * 0.104, 1.330), xf(0.150, s * 0.100, 1.330)], 'bronze', _rot((0, s, 0)))
limb([(0.100, 0, 1.492), (0.108, 0, 1.462)], [0.020, 0.026], seg=8)                                             # tie knot
B.oface([xf(0.108, -0.020, 1.470), xf(0.108, 0.020, 1.470), xf(0.146, 0.030, 1.305), xf(0.146, -0.030, 1.305)], 'bronze', _rot((1, 0, 0.3)))
# the open jacket below the arms: a front edge standing proud, one button, flap pockets on both hips
B.oface([xf(0.134, 0.012, 1.110), xf(0.134, 0.034, 1.110), xf(0.142, 0.060, 0.790), xf(0.142, 0.030, 0.790)], 'bronze', _rot((1, 0, 0)))
B.oface([xf(0.134, 0.012, 1.110), xf(0.142, 0.030, 0.790), xf(0.128, 0.030, 0.790), xf(0.122, 0.012, 1.110)], 'bronze', _rot((0, -1, 0)))
limb([(0.128, 0.040, 1.040), (0.143, 0.040, 1.040)], [0.013, 0.013], seg=8)
for s in (-1, 1):
    B.oface([xf(0.124, s * 0.085, 0.960), xf(0.094, s * 0.172, 0.955), xf(0.096, s * 0.174, 0.900), xf(0.128, s * 0.085, 0.905)], 'bronze', _rot((1, s * 0.4, 0)))
    B.oface([xf(0.128, s * 0.085, 0.905), xf(0.096, s * 0.174, 0.900), xf(0.084, s * 0.170, 0.900), xf(0.116, s * 0.083, 0.905)], 'bronze', _rot((0, 0, -1)))
# hands and shoes: rounded forms (metaballs)
balls = [
    Eb((0.150, 0.200, 1.292), (0.034, 0.058, 0.028)),    # right hand lying on the left upper arm
    Eb((0.118, 0.238, 1.262), (0.030, 0.022, 0.040)),    # its fingers wrapping the sleeve
    Eb((0.176, -0.196, 1.122), (0.042, 0.042, 0.040)),   # left hand, a fist round the programme
]
for s in (-1, 1):
    balls.append(Eb((0.082, s * 0.114, 0.046), (0.150, 0.056, 0.046)))                      # shoes
sk.organic(B, balls, 'bronze', res=0.012, threshold=0.6, ratio=0.35, xform=xf)
# head: skull, jaw and chin, nose, brow ridge, ears, hair combed back with a side parting; shallow eye sockets
hb = [
    Eb((0.026, 0, 1.692), (0.102, 0.085, 0.112)),   # skull
    Eb((0.054, 0, 1.638), (0.068, 0.068, 0.060)),   # jaw
    Eb((0.100, 0, 1.610), (0.032, 0.038, 0.026)),   # chin
    Eb((0.126, 0, 1.633), (0.016, 0.030, 0.010)),   # lips
    Eb((0.116, 0, 1.724), (0.028, 0.072, 0.013)),   # brow
    Eb((-0.012, 0.004, 1.765), (0.100, 0.088, 0.058)),  # hair, combed back off the forehead
    Eb((0.132, 0.036, 1.698), (0.020, 0.024, 0.013), neg=True),   # eye sockets
    Eb((0.132, -0.036, 1.698), (0.020, 0.024, 0.013), neg=True),
]
for s in (-1, 1):
    hb.append(Eb((0.014, s * 0.101, 1.682), (0.020, 0.014, 0.032)))                         # ears
    hb.append(Eb((0.098, s * 0.048, 1.652), (0.026, 0.026, 0.022)))                         # cheeks
sk.organic(B, hb, 'bronze', res=0.007, threshold=0.6, ratio=0.5, xform=xf)
# nose: a crisp wedge (metaball noses vanish into the skull)
nb, nt, nu = (0.128, 0.0, 1.716), (0.182, 0.0, 1.662), (0.134, 0.0, 1.646)
for s in (-1, 1):
    nl = (0.128, s * 0.021, 1.654)
    B.oface([xf(*nb), xf(*nt), xf(*nl)], 'bronze', _rot((0.4, s, 0.2)))
    B.oface([xf(*nt), xf(*nu), xf(*nl)], 'bronze', _rot((0.2, s * 0.3, -1)))
# heavy-rimmed glasses (part of the bronze): two rounded rims, bridge, temples back to the ears
GX, GZ, GR = 0.152, 1.698, 0.0065 * K
for s in (-1, 1):
    rim = [xf(GX - (0.014 if s * math.cos(a_) > 0.5 else 0.0), s * 0.040 + 0.030 * math.cos(a_), GZ + 0.023 * math.sin(a_))
           for a_ in [2 * math.pi * k / 12 for k in range(13)]]
    sk.tube(B, rim, GR, 'bronze', seg=5, caps=False)
    sk.tube(B, [xf(GX - 0.014, s * 0.070, GZ + 0.006), xf(0.070, s * 0.092, GZ + 0.008), xf(0.014, s * 0.096, GZ + 0.004)], GR, 'bronze', seg=5)
sk.tube(B, [xf(GX, -0.010, GZ + 0.008), xf(GX + 0.004, 0.0, GZ + 0.011), xf(GX, 0.010, GZ + 0.008)], GR, 'bronze', seg=5)
# the rolled programme: a crisp tube through the left fist, pointing forward and down past the right elbow
sk.tube(B, [xf(0.118, -0.156, 1.158), xf(0.176, -0.196, 1.122), xf(0.282, -0.270, 1.050)], 0.024 * K, 'bronze', seg=10)
_vs = B.V[_v0:]
ntri = sum(len(f) - 2 for f in B.F[_f0:])
print('statue triangles', ntri)
print('statue bbox (m): wide %.2f deep %.2f, z %.2f..%.2f' % (max(v[0] for v in _vs) - min(v[0] for v in _vs), max(v[1] for v in _vs) - min(v[1] for v in _vs), min(v[2] for v in _vs), max(v[2] for v in _vs)))

# plinth: a dark granite block, slightly battered base course, plain bronze name plaque on the front (north)
a_ = math.radians(90.0 - HEAD)
fwd = (math.cos(a_), math.sin(a_))
rgt = (fwd[1], -fwd[0])
loc = lambda f, r_: (SX + fwd[0] * f + rgt[0] * r_, SY + fwd[1] * f + rgt[1] * r_)
prism(B, [loc(-0.8, -0.8), loc(0.8, -0.8), loc(0.8, 0.8), loc(-0.8, 0.8)], 0.0, 0.12, 'plinth_granite')
prism(B, [loc(-0.7, -0.7), loc(0.7, -0.7), loc(0.7, 0.7), loc(-0.7, 0.7)], 0.12, PL_H, 'plinth_granite')
pf = Frame(loc(0.7, -0.7), loc(0.7, 0.7))
if pf.n.dot(Vector((fwd[0], fwd[1], 0))) < 0:
    pf = Frame(loc(0.7, 0.7), loc(0.7, -0.7))
fbox(B, pf, 0.25, 1.15, 0.36, 0.66, 0.02, 0.0, 'bronze')
text_on(B, pf, 'JOHN WOODEN', 0.7, 0.47, 0.085, 0.02, mat='letter_bronze', depth=0.012)
b.solid(SX - 0.8, SX + 0.8, SY - 0.8, SY + 0.8, PL_H + FIG_H)
print('statue at Blender (%.2f, %.2f) = game x %.2f z %.2f, feet at %.2f, top %.2f' % (SX, SY, SX, -SY, PL_H, PL_H + FIG_H))

# ----------------------------------------------------------------------------------------------- manifest extras
apron = [(XW - 4.0, YW), (XE + 4.0, YW), (tip[0] + 4.5, tip[1] - 4.5), (P[7][0] - 4.5, P[8][1] - 4.5), (P[7][0] - 4.5, P[6][1] + 0.3), (XW - 4.0, P[6][1] + 0.3)]
sk.manifest_extras(
    b,
    apron=[[round(x, 2), round(-y, 2)] for x, y in apron],
    entrances=ENTRANCES,
    statue=[dict(name='John Wooden statue', x=round(SX, 2), z=round(-SY, 2), y=PL_H, height=FIG_H, facing=[round(fwd[0], 3), round(-fwd[1], 3)], heading=HEAD,
                 sculptor='Blair Buswell', year=2012, basis='position from OpenStreetMap node/8039231557; facing and plinth size ESTIMATED')],
)
for e in ENTRANCES:
    print('entrance', e)
