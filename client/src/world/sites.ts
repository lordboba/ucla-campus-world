// Sports grounds, pools, surface car parks and zebra crossings (world/<zone>.sites.json, from
// OpenStreetMap by tools/blender/procgen/site_features.py), painted on the ground the way they look
// from above: tennis / basketball courts with their lines, turf fields with mowing stripes and
// markings, the running track's lanes, pools with lane ropes, car parks' stall rows, zebra bars.
//
// Each feature is a mesh draped on the terrain (its outline triangulated, then split to <= 4 m edges
// and lifted 3 cm), in the feature's own frame: the long axis of its minimum-area rectangle, so
// every pattern is computed in the shader from (u, v) metres and the rectangle's size. The layer is
// unlit like the ground (ground.ts: display colour x ground tint x slope light), drawn right after
// the terrain without writing depth, so the shadow catcher still darkens it and grass carpets,
// stairs and trees still draw over it.

import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { COVERED_GLSL, MODEL_FLOOR_GLSL, coveredUniforms, modelFloorUniforms } from './covered.ts';
import { terrainShade } from './ground.ts';
import { groundTint } from './sky.ts';
import type { Terrain } from './terrain.ts';

interface Feature { kind: 'pitch' | 'track' | 'pool' | 'lot' | 'crossing'; ring?: XZ[]; line?: XZ[]; sport?: string; surface?: string }

/** Pattern codes (the shader's `kind`). */
const K = { tennis: 1, basketball: 2, field: 3, sand: 4, track: 5, pool: 6, lot: 7, crossing: 8, hard: 9 } as const;
const MAX_EDGE = 4;
const LIFT = 0.03;

function kindOf(f: Feature): number {
  if (f.kind === 'track') return K.track;
  if (f.kind === 'pool') return K.pool;
  if (f.kind === 'lot') return K.lot;
  if (f.kind === 'crossing') return K.crossing;
  const s = f.sport ?? '', surf = f.surface ?? '';
  if (s === 'tennis') return K.tennis;
  if (s === 'basketball') return K.basketball;
  if (s === 'volleyball' || s === 'beachvolleyball' || surf === 'sand') return K.sand;
  if (surf === 'asphalt' || surf === 'concrete' || surf === 'paved') return K.hard;
  return K.field;
}

/** Minimum-area enclosing rectangle over the hull's edge directions: centre, unit axis (long side), length, width. */
function frame(ring: XZ[]): { c: XZ; ax: XZ; L: number; W: number } {
  let best = { area: Infinity, c: [0, 0] as XZ, ax: [1, 0] as XZ, L: 0, W: 0 };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of ring) {
      const u = p[0] * ux + p[1] * uz, v = -p[0] * uz + p[1] * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      const c: XZ = [cu * ux - cv * uz, cu * uz + cv * ux];
      best = u1 - u0 >= v1 - v0
        ? { area, c, ax: [ux, uz], L: u1 - u0, W: v1 - v0 }
        : { area, c, ax: [-uz, ux], L: v1 - v0, W: u1 - u0 };
    }
  }
  return best;
}

/** Courts in a bank: which local axis is a court's length (0 = u, 1 = v) and how many courts across. */
function courtLayout(L: number, W: number, cl: number, cw: number): [number, number] {
  const nA = Math.max(1, Math.round(W / cw)), eA = Math.abs(L - cl) / cl + Math.abs(W / nA - cw) / cw;
  const nB = Math.max(1, Math.round(L / cw)), eB = Math.abs(W - cl) / cl + Math.abs(L / nB - cw) / cw;
  return eA <= eB ? [0, nA] : [1, nB];
}

class Builder {
  pos: number[] = []; col: number[] = []; loc: number[] = []; info: number[] = []; idx: number[] = [];
  private shade = [0, 0, 0];
  constructor(private terrain: Terrain) {}

  /** Add triangles (xz) split until every edge is <= MAX_EDGE, with per-vertex local coords. */
  add(tris: XZ[][], toLocal: (p: XZ) => [number, number], info: [number, number, number, number]): void {
    const out: XZ[][] = [];
    const split = (t: XZ[], depth: number): void => {
      const e = [0, 1, 2].map((i) => Math.hypot(t[(i + 1) % 3][0] - t[i][0], t[(i + 1) % 3][1] - t[i][1]));
      const m = e.indexOf(Math.max(...e));
      if (e[m] <= MAX_EDGE || depth > 14) { out.push(t); return; }
      const a = t[m], b = t[(m + 1) % 3], c = t[(m + 2) % 3];
      const mid: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      split([a, mid, c], depth + 1); split([mid, b, c], depth + 1);
    };
    for (const t of tris) split(t, 0);
    for (const t of out) {
      for (const p of t) {
        const n = this.pos.length / 3;
        this.pos.push(p[0], this.terrain.heightAt(p[0], p[1]) + LIFT, p[1]);
        terrainShade(this.terrain, p[0], p[1], this.shade);
        this.col.push(this.shade[0], this.shade[1], this.shade[2]);
        this.loc.push(...toLocal(p));
        this.info.push(...info);
        this.idx.push(n);
      }
    }
  }

  polygon(ring: XZ[], kind: number): void {
    if (ring.length < 3) return;
    const f = frame(ring);
    const toLocal = (p: XZ): [number, number] => {
      const dx = p[0] - f.c[0], dz = p[1] - f.c[1];
      return [dx * f.ax[0] + dz * f.ax[1], -dx * f.ax[1] + dz * f.ax[0]];
    };
    let extra = 0, count = 1;
    if (kind === K.tennis) [extra, count] = courtLayout(f.L, f.W, 36.6, 18.3);
    if (kind === K.basketball) [extra, count] = courtLayout(f.L, f.W, 32, 19);
    const pts = ring.map((p) => new THREE.Vector2(p[0], p[1]));
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const faces = THREE.ShapeUtils.triangulateShape(pts, []);
    this.add(faces.map((fc) => fc.map((i) => [pts[i].x, pts[i].y] as XZ)), toLocal, [kind, f.L, f.W, extra * 100 + count]);
  }

  /** A crossing: a 3 m wide band along the line, u along it. */
  crossing(line: XZ[]): void {
    let u0 = 0;
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i], b = line[i + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.3) continue;
      const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, hw = 1.5;
      const nx = -uz * hw, nz = ux * hw;
      const p0: XZ = [a[0] + nx, a[1] + nz], p1: XZ = [a[0] - nx, a[1] - nz], p2: XZ = [b[0] - nx, b[1] - nz], p3: XZ = [b[0] + nx, b[1] + nz];
      const base = u0;
      const toLocal = (p: XZ): [number, number] => {
        const dx = p[0] - a[0], dz = p[1] - a[1];
        return [base + dx * ux + dz * uz, -dx * uz + dz * ux];
      };
      this.add([[p0, p2, p1], [p0, p3, p2]], toLocal, [K.crossing, len, hw * 2, 0]);
      u0 += len;
    }
  }
}

const SITES_GLSL = /* glsl */ `
  varying vec2 vLoc; varying vec4 vInfo;
  uniform vec3 uTint;
  float lineAt( float x, float at, float w ) { return 1.0 - smoothstep( w * 0.5, w * 0.5 + fwidth( x ) * 1.2, abs( x - at ) ); }
  vec3 site() {
    float kind = floor( vInfo.x + 0.5 );
    float L = vInfo.y, W = vInfo.z;
    vec2 p = vLoc;
    vec3 white = vec3( 0.86, 0.86, 0.84 );
    vec3 col = vec3( 0.5 );
    if ( kind == 1.0 || kind == 2.0 ) {
      // courts in a bank: s along each court's length, t across it, centred on that court
      float axis = floor( vInfo.w / 100.0 ), n = vInfo.w - axis * 100.0;
      float s = axis < 0.5 ? p.x : p.y, acr = axis < 0.5 ? p.y : p.x, span = axis < 0.5 ? W : L;
      float cw = span / n;
      float t = mod( acr + span * 0.5, cw ) - cw * 0.5;
      float ln = 0.0;
      if ( kind == 1.0 ) {
        col = vec3( 0.26, 0.42, 0.33 );                                   // green surround
        bool inCourt = abs( s ) < 11.885 && abs( t ) < 5.485;
        if ( inCourt ) col = vec3( 0.22, 0.38, 0.52 );                    // blue court
        if ( abs( t ) < 5.55 ) ln = max( ln, lineAt( abs( s ), 11.885, 0.08 ) );
        if ( abs( s ) < 11.95 ) ln = max( ln, max( lineAt( abs( t ), 5.485, 0.08 ), lineAt( abs( t ), 4.115, 0.06 ) ) );
        if ( abs( t ) < 4.115 ) ln = max( ln, lineAt( abs( s ), 6.40, 0.06 ) );
        if ( abs( s ) < 6.40 ) ln = max( ln, lineAt( t, 0.0, 0.06 ) );
        col = mix( col, white, ln );
        if ( abs( t ) < 6.4 ) col = mix( col, vec3( 0.12 ), lineAt( s, 0.0, 0.06 ) );   // net
      } else {
        col = vec3( 0.50, 0.50, 0.49 );
        float hl = 14.0, hw = 7.5;
        if ( abs( t ) < hw + 0.05 ) ln = max( ln, lineAt( abs( s ), hl, 0.06 ) );
        if ( abs( s ) < hl + 0.05 ) ln = max( ln, lineAt( abs( t ), hw, 0.06 ) );
        if ( abs( t ) < hw ) ln = max( ln, lineAt( s, 0.0, 0.06 ) );
        ln = max( ln, lineAt( length( vec2( s, t ) ), 1.8, 0.06 ) );
        vec2 hoop = vec2( hl - 1.6, 0.0 );
        float r3 = length( vec2( abs( s ), t ) - hoop );
        if ( abs( s ) < hl - 1.6 || abs( t ) > 6.6 ) {} else ln = max( ln, lineAt( r3, 6.75, 0.06 ) );
        if ( abs( s ) > hl - 5.8 && abs( s ) < hl ) { if ( abs( t ) < 2.45 ) col = vec3( 0.55, 0.35, 0.28 ); ln = max( ln, lineAt( abs( t ), 2.45, 0.06 ) ); }
        col = mix( col, white, ln );
      }
    } else if ( kind == 3.0 ) {
      // turf / grass field: mowing stripes across the length, an inset touchline box, halfway line, circle
      float st = step( 0.5, fract( p.x / 10.0 ) );
      col = mix( vec3( 0.29, 0.45, 0.20 ), vec3( 0.33, 0.51, 0.23 ), st );
      float bx = L * 0.5 - 2.5, by = W * 0.5 - 2.5;
      float ln = 0.0;
      if ( bx > 15.0 && by > 10.0 ) {
        if ( abs( p.y ) < by + 0.06 ) ln = max( ln, lineAt( abs( p.x ), bx, 0.12 ) );
        if ( abs( p.x ) < bx + 0.06 ) ln = max( ln, lineAt( abs( p.y ), by, 0.12 ) );
        if ( abs( p.y ) < by ) ln = max( ln, lineAt( p.x, 0.0, 0.12 ) );
        ln = max( ln, lineAt( length( p ), min( 9.15, by * 0.5 ), 0.12 ) );
      }
      col = mix( col, white, ln );
    } else if ( kind == 4.0 ) {
      col = vec3( 0.80, 0.72, 0.56 );
    } else if ( kind == 9.0 ) {
      col = vec3( 0.55, 0.55, 0.53 );
    } else if ( kind == 5.0 ) {
      // track: a stadium shape (straights + semicircles), lanes 1.22 m from the outside in
      float r = W * 0.5, straight = max( L * 0.5 - r, 0.0 );
      float d = r - length( vec2( max( abs( p.x ) - straight, 0.0 ), p.y ) );   // depth inside from the outer edge
      col = vec3( 0.20, 0.36, 0.60 );
      float lane = d / 1.22;
      if ( d > 0.0 && d < 9.9 ) col = mix( col, white, lineAt( fract( lane + 0.5 ), 0.5, 0.05 / 1.22 ) * 0.9 );
      if ( d < 0.0 || d > 10.0 ) discard;                                // the infield is the pitch / lawn below
    } else if ( kind == 6.0 ) {
      // pool: blue water, dark lane lines along the length every 2.5 m, a pale coping
      float edge = min( L * 0.5 - abs( p.x ), W * 0.5 - abs( p.y ) );
      col = vec3( 0.36, 0.66, 0.80 );
      if ( W > 7.0 && abs( p.x ) < L * 0.5 - 1.8 ) col = mix( col, vec3( 0.12, 0.30, 0.52 ), lineAt( fract( ( p.y + W * 0.5 ) / 2.5 ), 0.5, 0.12 ) );
      col = mix( col, vec3( 0.82, 0.80, 0.75 ), 1.0 - smoothstep( 0.35, 0.45, edge ) );
    } else if ( kind == 7.0 ) {
      // surface lot: only the stall lines (the asphalt below keeps the aerial's tone): double rows
      // of 5.5 m stalls, a line every 2.6 m, facing 7 m aisles
      float ln = 0.0;
      if ( L * W > 300.0 ) {
        float y = mod( p.y + W * 0.5, 18.0 );
        bool stall = y < 5.5 || y > 12.5;
        if ( stall && abs( p.x ) < L * 0.5 - 1.0 ) ln = lineAt( fract( p.x / 2.6 ), 0.5, 0.12 / 2.6 );
      }
      if ( ln < 0.5 ) discard;
      col = vec3( 0.80, 0.80, 0.76 );
    } else if ( kind == 8.0 ) {
      // zebra: 0.6 m bars, 0.6 m gaps, along the crossing; across the band
      col = vec3( 0.86, 0.86, 0.83 );
    }
    return col;
  }`;

/** The pattern colour is the display colour; the ground's tint and slope light turn it into radiance. */
function sitesMaterial(zone: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTint: { value: groundTint() } }, coveredUniforms(zone), modelFloorUniforms(zone)]),
    vertexShader: /* glsl */ `
      attribute vec2 aLoc; attribute vec4 aInfo;
      varying vec2 vLoc; varying vec4 vInfo; varying vec3 vShade; varying vec2 vXZ;
      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vLoc = aLoc; vInfo = aInfo; vShade = color; vXZ = position.xz;
        vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vShade; varying vec2 vXZ;
      #include <common>
      ${COVERED_GLSL}
      ${MODEL_FLOOR_GLSL}
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      ${SITES_GLSL}
      void main() {
        #include <logdepthbuf_fragment>
        if ( coveredGround( vXZ ) || modelFloor( vXZ ) ) discard;         // paint that belongs on a lid above this ground, or that a landmark model's own floor replaces (world/covered.ts)
        float kind = floor( vInfo.x + 0.5 );
        if ( kind == 8.0 && fract( vLoc.x / 1.2 ) > 0.5 ) discard;      // zebra gaps show the road
        vec3 c = site();
        gl_FragColor = vec4( pow( c, vec3( 2.2 ) ) * uTint * vShade, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    vertexColors: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    fog: true,
  });
}

export async function loadSites(zone: string, terrain: Terrain): Promise<THREE.Mesh | null> {
  const res = await fetch(`world/${zone}.sites.json`, { cache: 'no-cache' });
  if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null;
  const { features } = (await res.json()) as { features: Feature[] };
  const b = new Builder(terrain);
  // order: lots, pitches, tracks (round a field), pools, crossings
  const rank = (f: Feature) => ({ lot: 0, pitch: 1, track: 2, pool: 3, crossing: 4 })[f.kind];
  for (const f of [...features].sort((a, c) => rank(a) - rank(c))) {
    if (f.kind === 'crossing') { if (f.line && f.line.length >= 2) b.crossing(f.line); }
    else if (f.ring) b.polygon(f.ring, kindOf(f));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  g.setAttribute('aLoc', new THREE.Float32BufferAttribute(b.loc, 2));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(b.info, 4));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, sitesMaterial(zone));
  mesh.name = 'sites';
  mesh.renderOrder = 1;          // after the terrain (it writes no depth of its own)
  mesh.matrixAutoUpdate = false;
  return mesh;
}
