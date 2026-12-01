"""Shared helpers for the Center for Health Sciences block (CHS, School of Dentistry, Factor, School
of Public Health, Clinical Research, Marion Davies): axis-aligned block massing that builds only the
exposed part of every wall, so wings of different heights (and neighbouring buildings modelled in
other specs) never get coplanar, z-fighting faces.

    import mk_chs as C
    C.blocks(b, [C.Blk('south_tower', 9, 98, -572, -556.5, 46.5, skin=...), ...], z0,
             others=[C.Occ(147.3, 216.5, -519, -497.2, 30.1)])

Blk(name, x0, x1, y0, y1, top, skin, parapet, roof, z0): a rectangular wing (Blender XY, axis
aligned), walls from z0 (default: the call's z0) to top. A wall segment is hidden up to the height of
whichever other block or occluder (Occ) lies directly outside it (touching or overlapping, within
`tol`), so a lower wing's wall is never built inside a taller one, and the taller one's wall starts at
the lower roof. Shared walls between equal heights are not built at all. Parapets follow the exposed
segments only.
"""

import math

from ucla_arch import geom
from ucla_arch.geom import Frame, fbox, shape, rect_pts

import modernkit as mk


class Blk:
    def __init__(self, name, x0, x1, y0, y1, top, skin='precast', parapet=0.0, parapet_mat=None, roof=True,
                 z0=None, skins=None, coping='alum', roof_mat='flatroof'):
        self.name = name
        self.x0, self.x1 = sorted((x0, x1))
        self.y0, self.y1 = sorted((y0, y1))
        self.top = top
        self.skin = skin
        self.skins = skins or {}          # {'N'|'S'|'E'|'W': skin}
        self.parapet = parapet
        self.parapet_mat = parapet_mat
        self.roof = roof
        self.z0 = z0
        self.coping = coping
        self.roof_mat = roof_mat

    @property
    def poly(self):
        return mk.rect(self.x0, self.x1, self.y0, self.y1)

    def sides(self):
        """(key, p0, p1) counter-clockwise: S, E, N, W."""
        x0, x1, y0, y1 = self.x0, self.x1, self.y0, self.y1
        return [('S', (x0, y0), (x1, y0)), ('E', (x1, y0), (x1, y1)), ('N', (x1, y1), (x0, y1)), ('W', (x0, y1), (x0, y0))]

    def contains(self, x, y, tx, ty):
        return self.x0 - tx <= x <= self.x1 + tx and self.y0 - ty <= y <= self.y1 + ty


class Occ(Blk):
    """An occluder only (a neighbouring building modelled elsewhere): hides walls, builds nothing."""
    def __init__(self, x0, x1, y0, y1, top, name='occ'):
        super().__init__(name, x0, x1, y0, y1, top)


def _occ_height(blocks, me, x, y, tx, ty):
    h = -1e9
    for o in blocks:
        if o is me:
            continue
        if o.contains(x, y, tx, ty):
            h = max(h, o.top)
    return h


def exposed(blocks, me, p0, p1, nrm, step=0.5, tol=0.35, eps=0.4):
    """Segments [(u0, u1, h_below)] along p0->p1 with the occluding height directly outside."""
    L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    n = max(1, int(round(L / step)))
    du = L / n
    d = ((p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L)
    samples = []
    for k in range(n):
        u = (k + 0.5) * du
        x = p0[0] + d[0] * u + nrm[0] * eps
        y = p0[1] + d[1] * u + nrm[1] * eps
        tx, ty = (tol, 0.0) if abs(nrm[0]) > 0.5 else (0.0, tol)
        samples.append(_occ_height(blocks, me, x, y, tx, ty))
    segs = []
    cur = None
    for k, h in enumerate(samples):
        if cur is None or abs(cur[2] - h) > 1e-6:
            if cur is not None:
                segs.append(cur)
            cur = [k * du, (k + 1) * du, h]
        else:
            cur[1] = (k + 1) * du
    if cur:
        segs.append(cur)
    # snap segment ends to the occluders' edges (sampling quantises them to `step`)
    out = []
    for u0, u1, h in segs:
        out.append((u0, u1, h))
    return _snap(out, blocks, me, p0, d, L)


def _snap(segs, blocks, me, p0, d, L):
    """Move internal segment boundaries onto the nearest occluder edge coordinate along the side."""
    axis = 0 if abs(d[0]) > 0.5 else 1
    coords = []
    for o in blocks:
        if o is me:
            continue
        coords += [o.x0, o.x1] if axis == 0 else [o.y0, o.y1]
    us = sorted(((c - p0[axis]) / d[axis]) for c in coords)
    res = []
    for i, (u0, u1, h) in enumerate(segs):
        res.append([u0, u1, h])
    for i in range(len(res) - 1):
        b_ = res[i][1]
        best = min(us, key=lambda c: abs(c - b_)) if us else b_
        if abs(best - b_) < 0.6:
            res[i][1] = best
            res[i + 1][0] = best
    res = [(max(0.0, a), min(L, c), h) for a, c, h in res if c - a > 0.02]
    return res


_N = {'S': (0, -1), 'E': (1, 0), 'N': (0, 1), 'W': (-1, 0)}


def blocks(b, blks, z0, others=(), parapet_t=0.3, min_h=0.15):
    """Build every Blk's exposed walls (its skin from max(z0, occluder top) to top), its roof and its
    parapet on exposed segments. `others`: Occ list (neighbour buildings). Returns {name: [(side, fr,
    segs)]} for adding detail afterwards."""
    allb = list(blks) + list(others)
    res = {}
    for k in blks:
        out = []
        kz0 = z0 if k.z0 is None else k.z0
        for side, p0, p1 in k.sides():
            fr = Frame(p0, p1)
            segs = exposed(allb, k, p0, p1, _N[side])
            skin = mk._as_skin(k.skins.get(side, k.skin))
            built = []
            for u0, u1, h in segs:
                lo = max(kz0, h)
                if k.top - lo < min_h:
                    continue
                skin(b.B, fr, u0, u1, lo, k.top)
                built.append((u0, u1, lo))
                if k.parapet > 0:
                    pm = k.parapet_mat or (k.skin if isinstance(k.skin, str) else 'precast')
                    ph = k.parapet
                    if h < k.top - 0.05:
                        fbox(b.B, fr, u0, u1, k.top, k.top + ph, 0.0, -parapet_t, pm)
                        fbox(b.B, fr, u0 - 0.0, u1, k.top + ph, k.top + ph + 0.08, 0.05, -parapet_t, k.coping)
            b._note_frame(fr)
            out.append((side, fr, built))
        if k.roof:
            b.flat_roof(k.poly, k.top, mat=k.roof_mat)
        res[k.name] = out
    return res


# ============================================================================================ CHS look
# Welton Becket's medical centre (1950s-60s): a cream concrete frame (piers + a deep roof beam)
# filled with red/buff blended brick spandrels; each window band is covered by a projecting screen of
# horizontal stainless-steel louvres; the ground floor is clad in weathered travertine.

def _setup_chs_materials():
    from ucla_arch import materials
    materials.define('chs_brick', texture=mk._brick_tex([(0.70, 0.36, 0.25), (0.74, 0.42, 0.30), (0.78, 0.50, 0.36),
                                                         (0.64, 0.32, 0.23), (0.80, 0.56, 0.41), (0.69, 0.39, 0.28)],
                                                        seed=31, mortar_col=(0.70, 0.64, 0.56)),
                     tile=(2.032, 1.2192), rough=0.88, nstrength=1.2)
    materials.define('chs_concrete', texture=mk._panel_tex((0.82, 0.74, 0.58), 0.04, 3.0, 1.5, joint=0.006,
                                                            joint_dark=0.8, seed=33), tile=(3.0, 1.5), rough=0.85, nstrength=0.5)
    materials.define('chs_louver', texture=mk._louvre_tex((0.80, 0.81, 0.82), pitch=0.15, seed=34), tile=(1.0, 1.2),
                     rough=0.35, metal=0.6, nstrength=1.0)
    materials.define('chs_travertine', texture=mk._panel_tex((0.83, 0.77, 0.66), 0.08, 1.2, 0.6, seed=35, vein=0.35,
                                                              travertine=True), tile=(1.2, 0.6), rough=0.85, nstrength=1.0)


def setup():
    mk.setup()
    _setup_chs_materials()
    _setup_factor()


def chs_skin(floor_z, bay=6.4, ground_top=4.6, sill=0.95, head=2.95, louver_proj=0.95, hood_h=1.15, pier_w=0.7, pier_proj=1.0,
             beam=0.8, brick='chs_brick', frame='chs_concrete', louver='chs_louver', glass='glass_dark',
             ground='chs_travertine', ground_win=True, piers=True, louvers=True, beam_on=True):
    """Becket CHS wall: travertine ground floor (to ground_top), brick spandrels with a glazed band per
    storey (floor levels floor_z, band from +sill to +head) screened by a projecting louvre box, cream
    concrete piers every ~bay and a deep cream roof beam at the top."""
    def skin(acc, fr, u0, u1, v0, v1):
        if u1 - u0 < 0.05 or v1 - v0 < 0.05:
            return
        gt = min(v1, ground_top)
        if v0 < gt - 0.05 and ground == 'storefront':
            mk.storefront('glass_curtain', head=gt - v0 - 1.0, wall=frame, mull=2.0)(acc, fr, u0, u1, v0, gt)
        elif v0 < gt - 0.05:
            if ground_win and u1 - u0 > 5.0:
                mk.punched(ground, [(0.9, gt - 0.7)], bay=bay / 2, win_w=bay / 2 - 1.4, glass='glass_dark', recess=0.3)(
                    acc, fr, u0, u1, v0, gt)
            else:
                shape(acc, fr, rect_pts(u0, u1, v0, gt), w0=0.0, mat=ground)
        lo = max(v0, gt)
        top = v1 - (beam if beam_on else 0.0)
        z = lo
        bands = []
        for f in floor_z:
            a, c = f + sill, f + head
            if a >= lo - 0.01 and c <= top + 0.01:
                bands.append((a, c))
        for a, c in bands:
            if a > z + 0.01:
                shape(acc, fr, rect_pts(u0, u1, z, a), w0=0.0, mat=brick)
            shape(acc, fr, rect_pts(u0, u1, a, c), w0=0.0, mat=glass, ao=0.8)
            if louvers and u1 - u0 > 1.5:
                # sunshade hood: a grille box over the upper part of the window, its face tilted out
                hb, ht = c - hood_h, c + 0.1
                fbox(acc, fr, u0 + 0.05, u1 - 0.05, ht - 0.08, ht, louver_proj, 0.0, frame)
                pa, pb = fr.P(u0 + 0.05, hb, louver_proj - 0.35), fr.P(u1 - 0.05, hb, louver_proj - 0.35)
                pc, pd = fr.P(u1 - 0.05, ht - 0.08, louver_proj), fr.P(u0 + 0.05, ht - 0.08, louver_proj)
                nn = fr.n
                acc.oface([tuple(pa), tuple(pb), tuple(pc), tuple(pd)], louver, (nn.x, nn.y, -0.3))
                qa, qb = fr.P(u0 + 0.05, hb, 0.0), fr.P(u1 - 0.05, hb, 0.0)
                acc.oface([tuple(qa), tuple(qb), tuple(pb), tuple(pa)], louver, (0, 0, -1), mk.AO_SOFFIT)
            z = c
        if top > z + 0.01:
            shape(acc, fr, rect_pts(u0, u1, z, top), w0=0.0, mat=brick)
        if beam_on and v1 - top > 0.01 and v1 - v0 > beam:
            fbox(acc, fr, u0 - 0.0, u1, top, v1, pier_proj, 0.0, frame)
        if piers and u1 - u0 > 2.0 and top - v0 > 1.0:
            n = max(1, int(round((u1 - u0) / bay)))
            for k in range(n + 1):
                uu = u0 + (u1 - u0) * k / n
                a_, c_ = max(u0, uu - pier_w / 2), min(u1, uu + pier_w / 2)
                fbox(acc, fr, a_, c_, v0, top, pier_proj, 0.0, frame)
    return skin


def factor_skin(floor_z, ground_top=5.0, slope_h=1.25, proj=0.75, glass='glass_dark', band='glass_dark',
                edge='alum_dark', base='factor_brick'):
    """Factor Building (1981) glazed faces: per storey a vertical dark-glass band above an inclined
    glass spandrel that leans out (sawtooth section), with a dark metal edge at each floor line; a
    recessed dark-glass ground floor."""
    def skin(acc, fr, u0, u1, v0, v1):
        if u1 - u0 < 0.05 or v1 - v0 < 0.05:
            return
        gt = min(v1, ground_top)
        if v0 < gt - 0.05:
            mk.storefront('glass_dark', head=gt - v0 - 0.6, wall=base, mull=2.4)(acc, fr, u0, u1, v0, gt)
        lo = max(v0, gt)
        if v1 > lo + 0.05:
            shape(acc, fr, rect_pts(u0, u1, lo, v1), w0=0.0, mat=glass)
        for f in floor_z:
            if f < lo - 0.01 or f + slope_h > v1 - 0.2:
                continue
            a0, a1 = fr.P(u0, f, 0.0), fr.P(u1, f, 0.0)
            b0, b1 = fr.P(u0, f + slope_h, proj), fr.P(u1, f + slope_h, proj)
            nn = fr.n
            acc.oface([tuple(a0), tuple(a1), tuple(b1), tuple(b0)], band, (nn.x * 0.85, nn.y * 0.85, -0.5))
            for uu, sg in ((u0, -1), (u1, 1)):
                acc.oface([tuple(fr.P(uu, f, 0.0)), tuple(fr.P(uu, f + slope_h, proj)), tuple(fr.P(uu, f + slope_h, 0.0))],
                          edge, (fr.d.x * sg, fr.d.y * sg, 0.0))
            fbox(acc, fr, u0, u1, f + slope_h, f + slope_h + 0.12, proj + 0.02, 0.0, edge)
    return skin


def _setup_factor():
    from ucla_arch import materials
    materials.define('factor_brick', texture=mk._brick_tex([(0.34, 0.17, 0.15), (0.40, 0.20, 0.17), (0.30, 0.16, 0.15),
                                                           (0.44, 0.24, 0.20), (0.37, 0.20, 0.19)], seed=41,
                                                          mortar_col=(0.50, 0.46, 0.42)),
                     tile=(2.032, 1.2192), rough=0.88, nstrength=1.2)
