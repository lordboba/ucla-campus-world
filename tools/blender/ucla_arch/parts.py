"""Buildings made of parts with different heights (main block, wings, a taller pavilion, ...).

    b.parts([
        Part('main',  main_poly,  eave=18.6, registers=romanesque_registers(S)),
        Part('wing',  wing_poly,  eave=14.2, registers=romanesque_registers(S2)),
        Part('stack', stack_poly, eave=16.0, registers=[...Parapet(...)], roof='flat'),
    ])

For every part, edge by edge, it creates:
  - outside wall (the edge isn't shared with another part): the part's full register stack, with
    bays at `bay` spacing (edges shorter than min_len get the stack without openings);
  - wall shared with a LOWER part: only the registers above that part's eave
    (facade.registers_above), so the taller part's wall face closes the gap over the lower roof;
  - wall shared with an equal or taller part: nothing.
Then the roofs: parts with the same eave, pitch and kind are roofed together (b.roof with several
polygons, so they meet in valleys), and against taller parts their roofs stop flush (adjoining).
roof='flat' gives a flat roof 0.4 m under the eave (use Parapet registers); roof=None leaves it to you.
Parts are Blender-XY polygons. They should tile the footprint without overlapping: shared walls
are found where edges of two parts run along each other (within `tol`).
"""

import math

from mathutils import Vector

from . import geom
from .facade import Custom, Gable, Medallions, Wall, facade, registers_above


def registers_below(registers, z):
    """The part of a register stack below height z (the complement of registers_above): walls are
    clipped to end at z, openings crossing z are dropped, and registers above z are dropped."""
    out = []

    def keep(ops):
        return [o for o in ops if (o['vc'] + o['r'] if o['k'] == 'circle' else o['v1'] + (0.38 if o.get('hood') else 0.03)) < z - 0.05]

    for r in registers:
        if isinstance(r, Custom):
            continue
        if isinstance(r, Medallions):
            if r.v0 + r.r < z - 0.05:
                out.append(r)
            continue
        if r.v1 <= z + 0.02:
            out.append(r)
        elif r.v0 < z - 0.02 and isinstance(r, Wall) and r.outline is None:
            out.append(Wall(r.v0, z, r.mat, per_bay=keep(r.per_bay), extra=keep(r.extra), bays=r.bays))
        elif r.v0 < z - 0.02 and isinstance(r, Gable):
            out.append(Wall(r.v0, min(z, r.eave), r.mat, extra=keep(r.extra), bays=[]))
    return out


class Part:
    def __init__(self, name, poly, eave, registers, roof='hip', pitch=0.5095, bay=3.9, min_len=4.0, over=0.5,
                 roof_axis_deg=None):
        self.name, self.poly, self.eave, self.registers = name, geom.ccw([tuple(p) for p in poly]), eave, registers
        self.roof, self.pitch, self.bay, self.min_len, self.over, self.roof_axis_deg = roof, pitch, bay, min_len, over, roof_axis_deg

    def regs(self, edge):
        return self.registers(edge) if callable(self.registers) else self.registers


def _edges(poly):
    for i in range(len(poly)):
        a, b = Vector(poly[i]), Vector(poly[(i + 1) % len(poly)])
        if (b - a).length > 1e-6:
            yield i, a, b


def _shared(P, parts, a, b, tol):
    """Intervals [t0, t1] along a->b shared with another part's edge running the other way."""
    d = (b - a).normalized()
    L = (b - a).length
    out = []
    for Q in parts:
        if Q is P:
            continue
        for _, c, e in _edges(Q.poly):
            f = (e - c).normalized()
            if d.dot(f) > -0.98:
                continue
            nrm = Vector((-d.y, d.x))
            if abs((c - a).dot(nrm)) > tol or abs((e - a).dot(nrm)) > tol:
                continue
            t0, t1 = sorted(((c - a).dot(d), (e - a).dot(d)))
            t0, t1 = max(0.0, t0), min(L, t1)
            if t1 - t0 > 0.05:
                out.append((t0, t1, Q))
    return sorted(out, key=lambda x: x[0])


def build_parts(b, parts, tol=0.35):
    for P in parts:
        for i, a, bb in _edges(P.poly):
            L = (bb - a).length
            d = (bb - a).normalized()
            shared = _shared(P, parts, a, bb, tol)
            # segments: (t0, t1, neighbour or None)
            segs, t = [], 0.0
            for (s0, s1, Q) in shared:
                if s0 > t + 0.05:
                    segs.append((t, s0, None))
                segs.append((max(t, s0), s1, Q))
                t = max(t, s1)
            if t < L - 0.05:
                segs.append((t, L, None))
            for k, (t0, t1, Q) in enumerate(segs):
                if t1 - t0 < 0.3:
                    continue
                fr = geom.Frame(tuple(a + d * t0), tuple(a + d * t1))
                edge = dict(part=P.name, i=i, length=fr.L, p0=tuple(fr.o)[:2], neighbour=Q.name if Q else None)
                name = '%s edge#%d%s' % (P.name, i, (' over %s' % Q.name) if Q else '')
                regs = P.regs(edge)
                if Q is not None:
                    if Q.eave >= P.eave - 0.02:
                        continue
                    regs = registers_above(regs, Q.eave)
                    ends = ('straight' if t0 > 0.01 else None, 'straight' if t1 < L - 0.01 else None)
                    facade(b, fr, regs, bays=max(1, round(fr.L / P.bay)) if fr.L >= P.min_len else None,
                           margin=min(1.3, fr.L / 2), name=name, ends=ends)
                    continue
                if fr.L < P.min_len:
                    regs = [Wall(r.v0, r.v1, r.mat) if isinstance(r, Wall) else r for r in regs]
                    n = None
                else:
                    n = max(1, round(fr.L / P.bay))
                m = min(1.3, fr.L / (2 * n)) if n else 1.3
                centers = None
                # where a lower neighbour starts mid-edge: lower registers turn the inside corner,
                # the ones above it run straight on over the neighbour's roof
                lower_at = [(segs[k - 1][2], 0) if k > 0 and segs[k - 1][2] is not None else None,
                            (segs[k + 1][2], 1) if k + 1 < len(segs) and segs[k + 1][2] is not None else None]
                lows = [x for x in lower_at if x and x[0].eave < P.eave - 0.02]
                if not lows:
                    facade(b, fr, regs, bays=n, margin=m, name=name)
                    continue
                z = min(x[0].eave for x in lows)
                from .facade import bay_centers
                centers = bay_centers(m, fr.L - m, n) if n else []
                above = registers_above(regs, z)
                below = registers_below(regs, z)
                facade(b, fr, below, centers=centers, name=name + ' (below %.1f)' % z)
                ends = [None, None]
                for (Q2, side) in lows:
                    ends[side] = 'straight'
                facade(b, fr, above, centers=centers, name=name + ' (above %.1f)' % z, ends=tuple(ends))
    # roofs: same eave/pitch/kind together, flush against taller parts
    groups = {}
    for P in parts:
        if P.roof in (None, 'none'):
            continue
        if P.roof == 'flat':
            b.flat_roof(P.poly, P.eave - 0.4)
            continue
        groups.setdefault((round(P.eave, 2), round(P.pitch, 4), P.roof, P.over, P.roof_axis_deg), []).append(P)
    for (eave, pitch, kind, over, axis), ps in groups.items():
        taller = [Q.poly for Q in parts if Q.eave > eave + 0.02]
        b.roof(eave, pitch, kind=kind, poly=[P.poly for P in ps], over=over, adjoining=taller, axis_deg=axis)
