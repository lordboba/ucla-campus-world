// GLSL injected into MeshStandardMaterial / MeshLambertMaterial by campusMaterials.ts (onBeforeCompile).
// No three.js import: just strings. Compile-time switches (material.defines):
//   CAMPUS_FACADE     wall attributes + window grid (the `building` material)
//   CAMPUS_INTERIOR   ray-marched fake rooms behind the windows (otherwise flat windows)
//   CAMPUS_NORMAL     normal + roughness atlas bound (otherwise albedo only)
//   CAMPUS_TRIPLANAR  blended three-axis projection for world-projected surfaces (otherwise dominant axis)
//   CAMPUS_MACRO      large-scale brightness variation that hides tile repetition
//
// The window / room maths mirrors interiorMath.ts line for line (windowCell, windowSdf, intersectRoom,
// cellHash, litAmount); change both together.

import { WIN_EDGE, WIN_PARAPET } from './interiorMath.ts';

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`);

export const VERTEX_PARS = /* glsl */ `
attribute vec3 aSurf;
attribute vec3 aTint;
varying vec3 vWPos;
varying vec3 vWNrm;
varying vec4 vTintAO;
flat varying vec2 vTiles;
#ifdef CAMPUS_FACADE
attribute vec4 aUv;
attribute vec4 aWinA;
attribute vec4 aWinB;
varying vec4 vUvM;
flat varying vec4 vWinA;
flat varying vec4 vWinB;
#endif
`;

export const VERTEX_MAIN = /* glsl */ `
#ifdef USE_INSTANCING
  mat4 campusModel = modelMatrix * instanceMatrix;
#else
  mat4 campusModel = modelMatrix;
#endif
vWPos = (campusModel * vec4(transformed, 1.0)).xyz;
vWNrm = normalize(mat3(campusModel) * objectNormal);
vTintAO = vec4(aTint, aSurf.y);
vTiles = aSurf.xz;
#ifdef CAMPUS_FACADE
  vUvM = aUv;
  vWinA = aWinA;
  vWinB = aWinB;
#endif
`;

export const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uAtlas;
#ifdef CAMPUS_NORMAL
uniform sampler2D uAtlasN;
#endif
uniform vec4 uAtlasInfo;      // x: cells per row, y: gutter / cell, z: interior / cell, w: interior size in px
uniform float uAtlasMaxLod;   // highest bleed-free mip level
uniform vec2 uTileSize[16];   // metres per repeat
uniform vec3 uTileAvg[16];    // mean linear albedo (far fade target)
uniform float uTileRough[16];
uniform float uWetness;
uniform float uNight;
uniform vec3 uSunDir;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform float uGroundAO;

varying vec3 vWPos;
varying vec3 vWNrm;
varying vec4 vTintAO;
flat varying vec2 vTiles;
#ifdef CAMPUS_FACADE
varying vec4 vUvM;
flat varying vec4 vWinA;
flat varying vec4 vWinB;
#endif

struct CampusSample { vec3 albedo; float height; vec2 nxy; float rough; };

// Integer hash -> [0,1). Bit-identical to noise.ts hashU32 / hash01.
float campusHash(float a, float b, float c, float d) {
  uint h = (uint(int(a)) * 0x9E3779B1u) ^ (uint(int(b)) * 0x85EBCA77u) ^ (uint(int(c)) * 0xC2B2AE3Du) ^ (uint(int(d)) * 0x27D4EB2Fu);
  h ^= h >> 15; h *= 0x2C1B3C6Du;
  h ^= h >> 12; h *= 0x297A2D39u;
  h ^= h >> 15;
  return float(h >> 8) * (1.0 / 16777216.0);
}

float campusVNoise(vec2 p) {
  vec2 i = floor(p), t = p - i;
  t = t * t * (3.0 - 2.0 * t);
  float a = campusHash(i.x, i.y, 17.0, 0.0), b = campusHash(i.x + 1.0, i.y, 17.0, 0.0);
  float c = campusHash(i.x, i.y + 1.0, 17.0, 0.0), d = campusHash(i.x + 1.0, i.y + 1.0, 17.0, 0.0);
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}

// Atlas lookup. uvM and its screen-space derivatives are in METRES and continuous (never fract()ed), so the
// gradients stay valid across tile wraps and across pixels that select different tiles. See atlas.ts.
CampusSample campusSample(float tile, vec2 uvM, vec2 dUdx, vec2 dUdy) {
  int ti = clamp(int(tile + 0.5), 0, 15);   // a bad tile id must never index outside the uniform arrays
  vec2 ts = uTileSize[ti];
  vec2 uvT = uvM / ts;
  vec2 gx = dUdx / ts, gy = dUdy / ts;
  float rho = max(length(gx), length(gy)) * uAtlasInfo.w + 1e-7;   // texels per pixel
  float lod = log2(rho);
  float k = min(1.0, exp2(uAtlasMaxLod) / rho) * uAtlasInfo.z / uAtlasInfo.x;
  vec2 cell = vec2(mod(float(ti), uAtlasInfo.x), floor(float(ti) / uAtlasInfo.x));
  vec2 uvA = (cell + uAtlasInfo.y + fract(uvT) * uAtlasInfo.z) / uAtlasInfo.x;
  float fade = smoothstep(uAtlasMaxLod - 2.0, uAtlasMaxLod, lod);
  CampusSample s;
  vec4 a = textureGrad(uAtlas, uvA, gx * k, gy * k);
  s.albedo = mix(a.rgb, uTileAvg[ti], fade);
  s.height = mix(a.a, 0.5, fade);
#ifdef CAMPUS_NORMAL
  vec4 n = textureGrad(uAtlasN, uvA, gx * k, gy * k);
  s.nxy = (n.rg * 2.0 - 1.0) * (1.0 - fade);
  s.rough = mix(n.b, uTileRough[ti], fade);
#else
  s.nxy = vec2(0.0);
  s.rough = uTileRough[ti];
#endif
  return s;
}

// Sky colour seen along a reflected ray (the scene has no environment map; glass and wet ground use this).
vec3 campusSky(vec3 R) {
  vec3 sky = R.y > 0.0 ? mix(uSkyHorizon, uSkyZenith, pow(R.y, 0.5)) : uSkyHorizon * mix(0.5, 0.22, min(1.0, -R.y * 3.0));
  return sky + uSkyHorizon * 0.7 * pow(max(dot(R, uSunDir), 0.0), 12.0) * (1.0 - uNight);
}

#ifdef CAMPUS_FACADE
// Signed distance (m) to a w x h opening measured from its lower-left corner; optional semicircular head.
float campusWinSdf(vec2 p, vec2 sz, bool arched) {
  float px = p.x - 0.5 * sz.x;
  float r = 0.5 * sz.x;
  if (arched && p.y > sz.y - r) return max(length(vec2(px, p.y - (sz.y - r))) - r, -p.y);
  return max(abs(px) - r, max(-p.y, p.y - sz.y));
}
#endif
`;

/** Replaces `#include <map_fragment>`: computes every campus* local used by the later replacements. */
export const FRAGMENT_SURFACE = /* glsl */ `
vec3 cN = normalize(vWNrm);
vec3 cDPx = dFdx(vWPos), cDPy = dFdy(vWPos);
vec3 cV = normalize(vWPos - cameraPosition);
vec3 cAn = abs(cN);
float cTile = vTiles.x;
float cAO = vTintAO.a;
float cStyle = -1.0;
vec3 cT = vec3(1.0, 0.0, 0.0);
vec3 cB = vec3(0.0, 0.0, -1.0);
vec2 cUv, cDUx, cDUy;
#ifdef CAMPUS_FACADE
  cStyle = vWinB.w;
  vec2 cFUx = dFdx(vUvM.xy), cFUy = dFdy(vUvM.xy);
#endif
if (cStyle < -0.5) {
  // world projection along the dominant axis; T x B = N so relief keeps its handedness on every side
  if (cAn.y < max(cAn.x, cAn.z)) {
    cT = cAn.x > cAn.z ? vec3(0.0, 0.0, cN.x > 0.0 ? -1.0 : 1.0) : vec3(cN.z > 0.0 ? 1.0 : -1.0, 0.0, 0.0);
    cB = vec3(0.0, 1.0, 0.0);
  }
  cUv = vec2(dot(cT, vWPos), dot(cB, vWPos));
  cDUx = vec2(dot(cT, cDPx), dot(cB, cDPx));
  cDUy = vec2(dot(cT, cDPy), dot(cB, cDPy));
}
#ifdef CAMPUS_FACADE
else {
  cT = normalize(vec3(cN.z, 0.0, -cN.x) + vec3(1e-6, 0.0, 0.0));
  cB = cross(cN, cT);
  cUv = vUvM.xy; cDUx = cFUx; cDUy = cFUy;
}
#endif

float wMask = 0.0;
vec3 wDiff = vec3(0.0);
vec3 wEmit = vec3(0.0);
float wRough = 0.06;

#ifdef CAMPUS_FACADE
if (cStyle > -0.5) {
  float fv = vUvM.y, fH = vWinA.z, trim = vTiles.y;
  if (trim > -0.5) {
    if (fv < 0.8 || fv > fH - 0.5) cTile = trim;                      // base course + cornice
    else cAO *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.3, fH - 0.5 - fv)); // shadow under the cornice
  }
  cAO *= 1.0 - uGroundAO * exp(-fv / 1.3);
  if (cStyle > 0.5) {
    float bay = vWinA.x, flH = vWinA.y, seed = vWinA.w, segL = vUvM.w;
    float nb = floor((segL - ${f(2 * WIN_EDGE)}) / bay + 1e-3);
    float nf = floor((fH - ${f(WIN_PARAPET)}) / flH + 1e-3);
    float xs = (vUvM.z - 0.5 * (segL - nb * bay)) / bay, ys = fv / flH;
    float col = floor(xs), row = floor(ys);
    if (nb >= 1.0 && col >= 0.0 && col < nb && row >= 0.0 && row < nf) {
      vec2 cm = vec2(xs - col, ys - row) * vec2(bay, flH);          // metres inside the cell
      vec2 wsz = vec2(bay * vWinB.x, flH * vWinB.y);
      vec2 wmin = vec2(0.5 * (bay - wsz.x), flH * vWinB.z);
      bool arched = cStyle > 1.5 && cStyle < 2.5;
      bool ribbon = cStyle > 2.5 && cStyle < 3.5;
      bool curtain = cStyle > 3.5;
      float pw = max(max(length(cFUx), length(cFUy)), 1e-4);         // metres per pixel
      vec2 wp = cm - wmin;
      float sd = campusWinSdf(wp, wsz, arched);
      float wMin = min(wsz.x, wsz.y);
      float wFar = smoothstep(0.3, 1.1, pw / wMin);                   // window detail -> average
      float wFar2 = smoothstep(1.2, 2.5, pw / wMin);                  // window shape -> area coverage
      wMask = mix(clamp(0.5 - sd / pw, 0.0, 1.0), vWinB.x * vWinB.y, wFar2);
      if (!curtain) {
        vec2 sp = wp + vec2(0.09, 0.13);                             // sill block under the opening
        bool sillX = sp.x > 0.0 && sp.x < wsz.x + 0.18;
        if (sillX && sp.y > 0.0 && sp.y < 0.13) { if (trim > -0.5) cTile = trim; cAO *= 1.06; }
        else if (sillX && sp.y <= 0.0) cAO *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.14, -sp.y));
        else cAO *= 1.0 - 0.14 * (1.0 - smoothstep(0.0, 0.1, max(sd, 0.0)));
      }
      if (wMask > 0.0) {
        vec3 d = vec3(dot(cV, cT), dot(cV, cB), -dot(cV, cN));       // wall-space ray, z into the building
        d.z = max(d.z, 0.03);
        float bSeed = floor(seed / 256.0);
        float hFrame = campusHash(bSeed, 3.0, 0.0, 99.0);
        vec3 frameCol = (curtain || ribbon) ? vec3(0.06, 0.065, 0.07) : (hFrame < 0.55 ? vec3(0.6, 0.58, 0.52) : vec3(0.08, 0.065, 0.055));
        float hLit = campusHash(col, row, seed, 1.0);
        float hTone = campusHash(col, row, seed, 9.0);
        float hBlindOn = campusHash(col, row, seed, 7.0);
        float hBlindH = campusHash(col, row, seed, 8.0);
        float hTx = campusHash(col, row, seed, 10.0);
        float lit = smoothstep(hLit * 0.85, hLit * 0.85 + 0.1, uNight * 0.62);
        vec3 lightC = hTone < 0.3 ? vec3(0.8, 0.9, 1.0) : mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.8, 0.52), hTone);
        float fw = curtain ? 0.03 : 0.055;
        float blindFrac = (!curtain && hBlindOn < 0.5) ? 0.15 + 0.75 * hBlindH : 0.0;
#ifdef CAMPUS_INTERIOR
        float inset = curtain ? 0.05 : 0.16;                         // glass sits back in the wall
        vec2 q = cm + d.xy * (inset / d.z);
        vec2 wq = q - wmin;
        float sdq = campusWinSdf(wq, wsz, arched);
        if (sdq > 0.0) {
          // the ray hit the reveal (jamb / head / sill) before reaching the glass
          float shade = wq.y < 0.0 ? 1.0 : ((wq.y > wsz.y || (arched && wq.y > wsz.y - 0.5 * wsz.x)) ? 0.38 : 0.62);
          wDiff = uTileAvg[clamp(int((trim > -0.5 ? trim : vTiles.x) + 0.5), 0, 15)] * vTintAO.rgb * shade;
          wRough = 0.85;
        } else {
          float thin = clamp(2.0 - pw / 0.03, 0.0, 1.0);             // fade sub-pixel bars instead of aliasing
          bool bar = sdq > -fw;
          float hb = 0.022;
          if (ribbon) {
            float m = wsz.x / max(1.0, floor(wsz.x / 1.25 + 0.5));
            bar = bar || abs(fract(wq.x / m + 0.5) - 0.5) * m < hb;
          } else {
            bar = bar || abs(wq.x - 0.5 * wsz.x) < hb;
            if (!curtain) bar = bar || abs(wq.y - (arched ? wsz.y - 0.5 * wsz.x : 0.6 * wsz.y)) < hb;
          }
          // --- interior mapping: room box [0,bay] x [0,flH] x [0,D] behind the cell
          float D = mix(3.2, 6.0, campusHash(col, row, seed, 2.0));
          vec3 dd = vec3(abs(d.x) < 1e-4 ? 1e-4 : d.x, abs(d.y) < 1e-4 ? 1e-4 : d.y, d.z);
          vec3 lim = vec3(dd.x > 0.0 ? bay : 0.0, dd.y > 0.0 ? flH : 0.0, D);
          vec3 tt = (lim - vec3(q, 0.0)) / dd;
          float t = min(tt.z, min(tt.x, tt.y));
          vec3 hp = vec3(q, 0.0) + dd * t;
          float hWall = campusHash(col, row, seed, 3.0);
          float hBack = campusHash(col, row, seed, 5.0);
          float hFurn = campusHash(col, row, seed, 6.0);
          vec3 wallC = mix(mix(vec3(0.8, 0.76, 0.68), vec3(0.62, 0.7, 0.74), smoothstep(0.35, 0.5, hWall)), vec3(0.76, 0.64, 0.5), smoothstep(0.72, 0.85, hWall));
          vec3 rc;
          float glow = 0.0;
          if (tt.z <= t) {
            rc = wallC;
            vec2 bp = hp.xy / vec2(bay, flH);
            if (hBack < 0.33) {                                      // a door
              if (bp.x > 0.58 && bp.x < 0.84 && bp.y < 0.7) rc = vec3(0.36, 0.23, 0.13) * ((bp.x > 0.6 && bp.x < 0.82 && bp.y < 0.68) ? 1.0 : 0.55);
            } else if (hBack < 0.66) {                               // whiteboard or a picture
              if (abs(bp.x - 0.42) < 0.2 && abs(bp.y - 0.58) < 0.13) rc = hBack < 0.5 ? vec3(0.92) : 0.5 + 0.4 * cos(6.2832 * (hBack * 7.0 + vec3(0.0, 0.33, 0.67)));
            } else if (bp.y < 0.68 && bp.x > 0.1 && bp.x < 0.9) {    // shelving with book spines
              rc = fract(bp.y * 6.0) < 0.14 ? vec3(0.26, 0.17, 0.1) : 0.36 + 0.3 * cos(6.2832 * (floor(bp.x * 24.0) * 0.37 + hBack + vec3(0.0, 0.33, 0.67)));
            }
            float e = min(min(bp.x, 1.0 - bp.x) * bay, min(bp.y, 1.0 - bp.y) * flH);
            rc *= 0.7 + 0.3 * smoothstep(0.0, 0.7, e);
          } else if (tt.x <= t) {
            // side wall: skirting board, dado rail, panel joints and a side door give the parallax something to slide past
            rc = wallC * 0.74;
            float sz = hp.z / D;
            if (hp.y < 0.12) rc *= 0.45;
            else if (sz > 0.42 && sz < 0.7 && hp.y < flH * 0.62) rc = vec3(0.32, 0.21, 0.12) * ((sz > 0.44 && sz < 0.68 && hp.y < flH * 0.6) ? 1.0 : 0.5);
            else rc *= (0.86 + 0.14 * step(0.07, fract(hp.z / 0.75))) * (abs(hp.y - 0.95) < 0.035 ? 0.7 : 1.0);   // panel joints, dado rail
            rc *= 0.78 + 0.22 * smoothstep(0.0, 0.7, min(hp.y, flH - hp.y));
          } else if (dd.y > 0.0) {
            rc = vec3(0.52) * (0.88 + 0.12 * step(0.08, fract(hp.z / 0.6)) * step(0.08, fract(hp.x / 0.6)));
            vec2 cp = vec2(hp.x / bay, hp.z / D);
            if (abs(cp.x - 0.5) < 0.24 && abs(cp.y - 0.5) < 0.1) glow = 1.0;   // ceiling light panel
          } else {
            rc = campusHash(col, row, seed, 4.0) < 0.5 ? vec3(0.34, 0.23, 0.14) : vec3(0.27, 0.28, 0.3);
            rc *= 0.88 + 0.12 * step(0.5, fract(hp.x * 3.0));
          }
          // a plane of furniture silhouettes part-way into the room
          float zf = D * 0.42, tf = zf / dd.z;
          if (hFurn < 0.8 && tf < t) {
            vec2 fp = (q + dd.xy * tf) / vec2(bay, flH);
            if (hTx > 0.5) fp.x = 1.0 - fp.x;
            bool hit;
            if (hFurn < 0.3) {                                       // desk, monitor
              hit = (abs(fp.x - 0.45) < 0.3 && fp.y > 0.2 && fp.y < 0.235) || (abs(abs(fp.x - 0.45) - 0.28) < 0.014 && fp.y < 0.21)
                 || (abs(fp.x - 0.4) < 0.09 && fp.y > 0.275 && fp.y < 0.42) || (abs(fp.x - 0.4) < 0.012 && fp.y > 0.23 && fp.y < 0.28);
            } else if (hFurn < 0.55) {                               // potted plant
              vec2 pp = (fp - vec2(0.72, 0.36)) * vec2(bay, flH);
              float ang = atan(pp.y, pp.x);
              hit = (abs(fp.x - 0.72) < 0.05 && fp.y < 0.14) || (abs(fp.x - 0.72) < 0.01 && fp.y < 0.3) || length(pp) < 0.34 + 0.12 * sin(ang * 7.0 + hFurn * 40.0);
            } else {                                                 // tall bookcase / cabinet
              hit = fp.x > 0.07 && fp.x < 0.3 && fp.y < 0.62;
            }
            if (hit) { rc = wallC * vec3(0.16, 0.14, 0.13); hp.z = zf; glow = 0.0; }
          }
          float dz01 = hp.z / D;
          vec3 inter = rc * (mix(uSkyHorizon, vec3(dot(uSkyHorizon, vec3(0.3, 0.5, 0.2))), 0.6) * 0.36 * mix(1.0, 0.2, dz01) + lit * lightC * (0.95 - 0.4 * dz01) * mix(0.6, 1.0, clamp(hp.y / flH, 0.0, 1.0))) + glow * lit * lightC * 2.2;
          wDiff = vec3(0.012);
          if (wq.y > wsz.y * (1.0 - blindFrac)) {                    // blinds: lit from outside, glow when the room is lit
            float slat = 1.0 - 0.16 * step(0.5, fract(wq.y / 0.07)) * clamp(1.5 - pw / 0.025, 0.0, 1.0);
            vec3 blindC = vec3(0.8, 0.78, 0.72) * slat;
            inter = blindC * lit * lightC * 0.6;
            wDiff = blindC * 0.5;
          }
          // glass: Fresnel reflection of the sky, each pane tilted a hair so panes do not match
          float F = 0.04 + 0.96 * pow(1.0 - min(d.z, 1.0), 5.0);
          vec3 R = reflect(cV, cN);
          R = normalize(R + cT * (hTx - 0.5) * 0.09 + cB * (campusHash(col, row, seed, 11.0) - 0.5) * 0.06);
          vec3 sky = campusSky(R);
          // curtain-wall glazing is tinted and coated: less see-through, more mirror
          wEmit = inter * (1.0 - F) * vec3(0.86, 0.93, 0.9) * (curtain ? 0.5 : 1.0) + sky * (F + (curtain ? 0.12 : 0.035));
          wRough = 0.06;
          if (bar) { wDiff = mix(wDiff, frameCol, thin); wEmit *= 1.0 - thin; wRough = mix(wRough, 0.5, thin); }
        }
#else
        // flat fallback: no parallax, a tinted pane with a frame, lit by hash at night
        if (sd > -fw) { wDiff = frameCol; wRough = 0.5; }
        else {
          bool blind = wp.y > wsz.y * (1.0 - blindFrac);
          bool bar = abs(wp.x - 0.5 * wsz.x) < 0.03 && pw < 0.04;
          wDiff = bar ? frameCol : (blind ? vec3(0.4, 0.39, 0.36) : vec3(0.02, 0.03, 0.04));
          float grad = 0.55 + 0.6 * clamp(wp.y / wsz.y, 0.0, 1.0);          // brighter sky toward the top of the pane
          wEmit = bar ? vec3(0.0) : mix(uSkyHorizon, uSkyZenith, 0.35) * (0.14 + 0.12 * hTx) * grad + lit * lightC * (blind ? 0.5 : 0.85);
        }
#endif
        float litFrac = min(1.0, uNight * 0.73);
        wEmit = mix(wEmit, uSkyHorizon * 0.2 + litFrac * vec3(1.0, 0.78, 0.5) * 0.42, wFar);
        wDiff = mix(wDiff, vec3(0.03), wFar);
        wRough = mix(wRough, 0.3, wFar);
      }
    }
  }
}
#endif

vec3 cAlb;
float cRough;
float cHeight;
vec3 cPert;   // world-space normal perturbation
#if defined(CAMPUS_TRIPLANAR) && !defined(CAMPUS_FACADE)
{
  vec3 w = cAn * cAn; w *= w; w /= (w.x + w.y + w.z);
  vec3 tX = vec3(0.0, 0.0, cN.x > 0.0 ? -1.0 : 1.0), tZ = vec3(cN.z > 0.0 ? 1.0 : -1.0, 0.0, 0.0);
  const vec3 up = vec3(0.0, 1.0, 0.0), tY = vec3(1.0, 0.0, 0.0), bY = vec3(0.0, 0.0, -1.0);
  cAlb = vec3(0.0); cRough = 0.0; cHeight = 0.0; cPert = vec3(0.0);
  if (w.x > 0.01) {
    CampusSample s = campusSample(cTile, vec2(dot(tX, vWPos), vWPos.y), vec2(dot(tX, cDPx), cDPx.y), vec2(dot(tX, cDPy), cDPy.y));
    cAlb += s.albedo * w.x; cRough += s.rough * w.x; cHeight += s.height * w.x; cPert += (s.nxy.x * tX + s.nxy.y * up) * w.x;
  }
  if (w.y > 0.01) {
    CampusSample s = campusSample(cTile, vec2(vWPos.x, -vWPos.z), vec2(cDPx.x, -cDPx.z), vec2(cDPy.x, -cDPy.z));
    cAlb += s.albedo * w.y; cRough += s.rough * w.y; cHeight += s.height * w.y; cPert += (s.nxy.x * tY + s.nxy.y * bY) * w.y;
  }
  if (w.z > 0.01) {
    CampusSample s = campusSample(cTile, vec2(dot(tZ, vWPos), vWPos.y), vec2(dot(tZ, cDPx), cDPx.y), vec2(dot(tZ, cDPy), cDPy.y));
    cAlb += s.albedo * w.z; cRough += s.rough * w.z; cHeight += s.height * w.z; cPert += (s.nxy.x * tZ + s.nxy.y * up) * w.z;
  }
  float wsum = (w.x > 0.01 ? w.x : 0.0) + (w.y > 0.01 ? w.y : 0.0) + (w.z > 0.01 ? w.z : 0.0);
  cAlb /= wsum; cRough /= wsum; cHeight /= wsum; cPert /= wsum;
}
#else
{
  CampusSample s = campusSample(cTile, cUv, cDUx, cDUy);
  cAlb = s.albedo; cRough = s.rough; cHeight = s.height;
  cPert = s.nxy.x * cT + s.nxy.y * cB;
}
#endif
cAlb *= vTintAO.rgb;
#ifdef CAMPUS_MACRO
  cAlb *= 0.9 + 0.13 * campusVNoise(cUv * 0.21) + 0.07 * campusVNoise(cUv * 0.057 + 31.0);
#endif
// wetness: darker, glossier, puddles fill the low parts of up-facing surfaces
float cUp = clamp(cN.y, 0.0, 1.0);
float cWet = uWetness * mix(0.5, 1.0, cUp);
float cPool = smoothstep(0.6, 0.25, cHeight) * cUp;
cAlb *= mix(1.0, 0.58, cWet);
cRough = mix(cRough, mix(0.4, 0.07, cPool), cWet * 0.9);
cPert *= 1.0 - 0.7 * cWet * cPool;
cAlb *= cAO;

diffuseColor.rgb *= mix(cAlb, wDiff, wMask);
cRough = mix(cRough, wRough, wMask);
vec3 cEmit = wEmit * wMask;
vec3 cWorldN = normalize(cN + cPert * (1.0 - wMask));
#ifdef CAMPUS_NORMAL
if (cWet > 0.001) {
  // wet sheen: a film of water mirrors the sky at grazing angles (strongest in puddles on the ground)
  float wF = 0.02 + 0.98 * pow(1.0 - clamp(-dot(cV, cWorldN), 0.0, 1.0), 5.0);
  cEmit += campusSky(reflect(cV, cWorldN)) * wF * cWet * mix(0.35, 1.0, cPool) * (1.0 - wMask);
}
#endif
`;

export const FRAGMENT_ROUGHNESS = /* glsl */ `
float roughnessFactor = clamp(cRough, 0.04, 1.0);
`;

export const FRAGMENT_NORMAL = /* glsl */ `
normal = normalize((viewMatrix * vec4(cWorldN, 0.0)).xyz);
`;

export const FRAGMENT_EMISSIVE = /* glsl */ `
totalEmissiveRadiance += cEmit;
`;
