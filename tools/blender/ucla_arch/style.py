"""Measured proportions of the campus Romanesque elevation (from Powell Library's north facade,
Street View 2011), as defaults that a building overrides with its own measurements:

    S = ROMANESQUE.replace(eave=16.2, frieze=15.6, cornice_top=16.0, up_win=(9.0, 13.4))
"""

from dataclasses import dataclass, replace

from .facade import Arcade, Cornice, Course, Medallions, Wall, Win


@dataclass(frozen=True)
class Style:
    band_top: float = 7.0          # top of the banded (brick + stone) base
    arc0: float = 7.3              # arcade band
    arc1: float = 9.0
    up0: float = 9.3               # start of the upper (piano nobile) brick wall
    frieze: float = 17.95          # underside of the cornice / top of the corbel table
    cornice_top: float = 18.4
    eave: float = 18.6             # roof slab starts here on the wall plane
    pitch: float = 0.5095          # 27 degree tile roofs
    base_win: tuple = (1.4, 3.2, 5.5)       # rect window in the base: width, v0, v1
    basement_win: tuple = (1.1, 0.45, 1.3)  # low window under it (None to omit)
    up_win: tuple = (2.0, 9.6, 14.95)       # tall arched upper window: width, v0, v1 (arch top)
    arcade_w: float = 0.62
    arcade_pitch: float = 0.95
    star_v: float = 15.75          # medallion height between upper windows (None to omit)
    star_r: float = 0.33
    margin: float = 1.3            # bay layout margin at each end of a facade

    def replace(self, **kw):
        return replace(self, **kw)


ROMANESQUE = Style()


def romanesque_registers(S=ROMANESQUE, door=None, base_mat='banded', arcade=True, medallions=True, base_extra=(),
                         upper_extra=(), up_win=None):
    """The standard elevation, bottom to top: banded base with windows (and an optional Door),
    stone course, arcade band, stone course, brick upper wall with tall arched windows, star
    medallions, corbel table + cornice.  With arcade=False the upper wall starts at arc0."""
    bw, bv0, bv1 = S.base_win
    per_base = [Win(bw, bv0, bv1, kind='rect', sill=True)]
    if S.basement_win:
        w, v0, v1 = S.basement_win
        per_base.append(Win(w, v0, v1, kind='rect', d=0.2))
    extra = list(base_extra) + ([door] if door else [])
    uw, uv0, uv1 = up_win or S.up_win
    regs = [Wall(0, S.band_top, base_mat, per_bay=per_base, extra=extra)]
    if arcade:
        regs += [Course(S.band_top, S.arc0), Arcade(S.arc0, S.arc1, w=S.arcade_w, pitch=S.arcade_pitch),
                 Course(S.arc1, S.up0)]
        up_start = S.up0
    else:
        regs += [Course(S.band_top, S.arc0)]
        up_start = S.arc0
    regs.append(Wall(up_start, S.frieze, 'brick', per_bay=[Win(uw, uv0, uv1, hood=True, sill=True, d=0.32)],
                     extra=list(upper_extra)))
    if medallions and S.star_v:
        regs.append(Medallions(S.star_v, S.star_r))
    regs.append(Cornice(S.frieze, S.cornice_top))
    return regs
