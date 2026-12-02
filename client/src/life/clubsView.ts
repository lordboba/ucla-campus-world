// Club easter eggs in the world: booth tables with a hand-lettered sign (canvas text, plain club name), the hidden
// extras (sticky note, foam glider, paper airplane), the RC aircraft that laps the Intramural Field / glides down Janss
// Steps, and the club members as crowd NPCs (LifeCrowd.extras). Only drawn near the player.

import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { yawOf } from '../ambient/rng.ts';
import { CLUBS, boothSpots, rcFlight, spotOf, type ClubDef } from './clubs.ts';
import { PROPS, type CrowdClock, type LifeCrowd } from './crowd.ts';
import type { Places } from './places.ts';
import { rcPlaneParts } from './view.ts';

export interface ClubPlace { club: ClubDef; booth: { x: number; z: number; yaw: number } | null; member: XZ | null; extra: XZ | null }

/** Resolve every club's booth / member / extra position (pure apart from the blocked() callback). */
export function placeClubs(places: Places, blocked: (x: number, z: number) => boolean, clubs: readonly ClubDef[] = CLUBS): ClubPlace[] {
  const n = Math.max(0, ...clubs.map((c) => c.booth)) + 1;
  const spots = boothSpots(places.bruinWalk, n, blocked, (places.spots.bear?.[0] ?? -95) + 12);
  const free = (p: XZ | null): XZ | null => {
    if (!p) return null;
    for (let r = 0; r <= 12; r += 1.5) for (let a = 0; a < 8; a++) {
      const x = p[0] + Math.cos(a * 0.785) * r, z = p[1] + Math.sin(a * 0.785) * r;
      if (!blocked(x, z) && !blocked(x + 0.8, z) && !blocked(x - 0.8, z) && !blocked(x, z + 0.8) && !blocked(x, z - 0.8)) return [x, z];
      if (r === 0) break;
    }
    return null;
  };
  return clubs.map((club) => ({
    club,
    booth: spots[club.booth] ?? null,
    member: free(spotOf(places.spots, club.member.spot, club.member.dx ?? 0, club.member.dz ?? 0)),
    extra: free(spotOf(places.spots, club.extra.spot, club.extra.dx, club.extra.dz)),
  }));
}

/** Clubs staff their booth 10 am - 3 pm on weekdays (stickers then); the table and sign stay up 8 am - 6 pm every day so it can be found. Members roam 10 am - 5 pm. */
export function boothOpen(hour: number, weekday = 3): boolean { return weekday > 0 && weekday < 6 && hour >= 10 && hour < 15; }
export function boothUp(hour: number): boolean { return hour >= 8 && hour < 18; }
export function memberOut(hour: number): boolean { return hour >= 10 && hour < 17; }

/** Crowd provider: two members per open booth + one member per club at its spot. Keys 0x60000000+. */
export function clubExtras(placed: readonly ClubPlace[]): (c: LifeCrowd, clock: CrowdClock, px: number, pz: number) => void {
  return (c, clock, px, pz) => {
    placed.forEach((p, ci) => {
      const people: Array<{ x: number; z: number; yaw: number; prop: number; k: number }> = [];
      if (p.booth && boothOpen(clock.hour, clock.weekday)) {
        const b = p.booth, rx = Math.cos(b.yaw), rz = -Math.sin(b.yaw);   // table's local +x in world
        const bx = Math.sin(b.yaw) * 0.9, bz = Math.cos(b.yaw) * 0.9;      // behind the table (local +z)
        people.push({ x: b.x - rx * 0.5 + bx, z: b.z - rz * 0.5 + bz, yaw: b.yaw, prop: PROPS.indexOf('flyers'), k: 0 });
        if (c.budget.cap > 24) people.push({ x: b.x + rx * 0.6 + bx, z: b.z + rz * 0.6 + bz, yaw: b.yaw, prop: 0, k: 1 });
      }
      if (p.member && memberOut(clock.hour)) people.push({ x: p.member[0], z: p.member[1], yaw: yawOf(px - p.member[0], pz - p.member[1]), prop: PROPS.indexOf(p.club.member.prop), k: 2 });
      for (const q of people) {
        const d = Math.hypot(q.x - px, q.z - pz);
        if (d > c.budget.radius) continue;
        const key = (0x60000000 + ci * 16 + q.k) | 0;
        const n = c.alloc(key, d);
        c.dress(n, 'tabler', 'tabling', 'general', q.prop, key);
        n.src = { kind: 'slot', x: q.x, z: q.z, yaw: q.yaw, sit: 0, t0: -1e12, t1: 1e12, motion: 0, cx: q.x, cz: q.z, r: 0, w: 0 };
        (n as typeof n & { club?: string; member?: boolean }).club = p.club.id;
        (n as typeof n & { club?: string; member?: boolean }).member = q.k === 2;
        c.offer(n);
      }
    });
  };
}

// ---------------------------------------------------------------- meshes

function signTexture(text: string, color: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128;
  const g = cv.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#f7f3e8'; g.fillRect(0, 0, 512, 128);
  g.strokeStyle = '#' + color.toString(16).padStart(6, '0'); g.lineWidth = 10; g.strokeRect(8, 8, 496, 112);
  g.fillStyle = '#1d2733';
  let size = 58;
  g.font = `bold ${size}px "Comic Sans MS", "Marker Felt", "Segoe Print", cursive`;
  while (g.measureText(text).width > 470 && size > 20) { size -= 2; g.font = `bold ${size}px "Comic Sans MS", "Marker Felt", "Segoe Print", cursive`; }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

const mat = (color: number): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness: 0.85 });

export class ClubsView {
  readonly group = new THREE.Group();
  readonly placed: ClubPlace[];
  private readonly booths: Array<{ g: THREE.Group; x: number; z: number }> = [];
  private readonly extras: Array<{ g: THREE.Group; x: number; z: number }> = [];
  private readonly plane: THREE.Group;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly lap: { c: XZ; r: number } | null;
  private readonly glide: { a: XZ; b: XZ } | null;
  private groundAt: (x: number, z: number) => number;

  constructor(places: Places, placed: ClubPlace[], groundAt: (x: number, z: number) => number) {
    this.placed = placed; this.groundAt = groundAt;
    this.group.name = 'campus-life-clubs';
    const keep = <T extends { dispose(): void }>(d: T): T => { this.disposables.push(d); return d; };
    const boxG = (w: number, h: number, d: number): THREE.BoxGeometry => keep(new THREE.BoxGeometry(w, h, d));
    const white = keep(mat(0xf2f2ee)), dark = keep(mat(0x30323a)), yellow = keep(mat(0xffe066)), green = keep(mat(0x3f7f5f));
    for (const p of placed) {
      if (!p.booth) continue;
      const g = new THREE.Group();
      const skirt = keep(mat(p.club.color));
      const top = new THREE.Mesh(boxG(1.8, 0.05, 0.7), white); top.position.set(0, 0.74, 0);
      const sk = new THREE.Mesh(boxG(1.78, 0.62, 0.66), skirt); sk.position.set(0, 0.42, 0);
      const tex = signTexture(p.club.name, p.club.color);
      const signMat = keep(new THREE.MeshStandardMaterial({ map: tex ?? undefined, color: tex ? 0xffffff : 0xf7f3e8, roughness: 0.9 }));
      if (tex) keep(tex);
      const sign = new THREE.Mesh(keep(new THREE.PlaneGeometry(1.7, 0.42)), signMat); sign.position.set(0, 1.12, -0.36); sign.rotation.y = Math.PI;
      // the sign hangs on the walk side (local -z) facing the walk; a second face behind for people coming the other way
      const sign2 = new THREE.Mesh(sign.geometry, signMat); sign2.position.set(0, 1.12, -0.34);
      const poleL = new THREE.Mesh(boxG(0.04, 0.5, 0.04), dark); poleL.position.set(-0.82, 0.98, -0.35);
      const poleR = poleL.clone(); poleR.position.x = 0.82;
      g.add(top, sk, sign, sign2, poleL, poleR);
      g.position.set(p.booth.x, 0, p.booth.z); g.rotation.y = p.booth.yaw;
      g.name = `club-booth-${p.club.id}`;
      this.group.add(g); this.booths.push({ g, x: p.booth.x, z: p.booth.z });
    }
    for (const p of placed) {
      if (!p.extra) continue;
      const g = new THREE.Group(); g.name = `club-extra-${p.club.id}`;
      if (p.club.extra.kind === 'note') {
        const post = new THREE.Mesh(boxG(0.08, 1.2, 0.08), dark); post.position.y = 0.6;
        const note = new THREE.Mesh(boxG(0.12, 0.12, 0.01), yellow); note.position.set(0, 1.05, -0.05);
        g.add(post, note);
      } else if (p.club.extra.kind === 'glider') {
        for (const [, geo, m] of rcPlaneParts(0, 0.08, 0)) { const ms = new THREE.Mesh(keep(geo), white); ms.applyMatrix4(m); ms.scale.multiplyScalar(0.5); g.add(ms); }
        g.rotation.y = 0.7;
      } else {
        // a paper airplane folded from a flyer: two thin wing panels in a shallow V and a keel
        const wingL = new THREE.Mesh(boxG(0.13, 0.004, 0.3), white); wingL.position.set(-0.065, 0.03, 0); wingL.rotation.z = 0.25;
        const wingR = new THREE.Mesh(boxG(0.13, 0.004, 0.3), white); wingR.position.set(0.065, 0.03, 0); wingR.rotation.z = -0.25;
        const keel = new THREE.Mesh(boxG(0.004, 0.04, 0.28), white); keel.position.set(0, 0.015, 0.01);
        const stripe = new THREE.Mesh(boxG(0.1, 0.005, 0.04), green); stripe.position.set(0.06, 0.035, 0.08); stripe.rotation.z = -0.25;
        g.add(wingL, wingR, keel, stripe); g.rotation.y = 0.6;
      }
      g.position.set(p.extra[0], 0, p.extra[1]);
      this.group.add(g); this.extras.push({ g, x: p.extra[0], z: p.extra[1] });
    }
    // the flying RC plane
    this.plane = new THREE.Group(); this.plane.name = 'club-rc-plane';
    for (const [, geo, m, col] of rcPlaneParts(0, 0, 0)) { const ms = new THREE.Mesh(keep(geo), keep(mat(col))); ms.applyMatrix4(m); this.plane.add(ms); }
    this.plane.scale.setScalar(1.3); this.plane.visible = false;
    this.group.add(this.plane);
    const im = places.spots.imField, janss = places.spots.janss;
    this.lap = im ? { c: im, r: 34 } : null;
    // down Janss Steps: the flight runs east (top, x ~ +104) to west (bottom, x ~ +43) around the steps' centre
    this.glide = janss ? { a: [janss[0] + 34, janss[1]], b: [janss[0] - 44, janss[1]] } : null;
    this.reground();
  }

  /** Re-seat on the ground (call when the terrain / surfaces change). */
  reground(groundAt = this.groundAt): void {
    this.groundAt = groundAt;
    for (const b of [...this.booths, ...this.extras]) b.g.position.y = groundAt(b.x, b.z);
  }

  /** Visibility near the player + the RC flight. Returns how many club objects are drawn. */
  update(tSec: number, hour: number, px: number, pz: number): number {
    let n = 0;
    for (const b of this.booths) { b.g.visible = boothUp(hour) && Math.hypot(b.x - px, b.z - pz) < 110; if (b.g.visible) n++; }
    for (const e of this.extras) { e.g.visible = Math.hypot(e.x - px, e.z - pz) < 60; if (e.g.visible) n++; }
    const f = rcFlight(tSec, hour);
    this.plane.visible = false;
    if (f.kind === 'lap' && this.lap) {
      const a = f.u * Math.PI * 2 * 7, c = this.lap.c;   // seven laps in three minutes (~9 m/s)
      const x = c[0] + Math.cos(a) * this.lap.r, z = c[1] + Math.sin(a) * this.lap.r * 0.7;
      const y = this.groundAt(c[0], c[1]) + 14 + Math.sin(a * 2) * 2;
      this.plane.position.set(x, y, z);
      // nose (-z of the model) along the velocity d/da (cos a, 0.7 sin a) = (-sin a, 0.7 cos a); bank into the turn
      this.plane.rotation.set(0, yawOf(-Math.sin(a), 0.7 * Math.cos(a)), 0, 'YXZ');
      this.plane.rotateZ(0.45);
      this.plane.visible = Math.hypot(x - px, z - pz) < 260;
    } else if (f.kind === 'glide' && this.glide) {
      const { a, b } = this.glide, u = Math.min(1, f.u * 3);   // a one-minute glide, then it has landed (and is gone)
      if (u < 1) {
        const x = a[0] + (b[0] - a[0]) * u, z = a[1] + (b[1] - a[1]) * u;
        const y = this.groundAt(x, z) + 4 * (1 - u) + 0.8;
        this.plane.position.set(x, y, z);
        this.plane.rotation.set(-0.12, yawOf(b[0] - a[0], b[1] - a[1]), 0);
        this.plane.visible = Math.hypot(x - px, z - pz) < 200;
      }
    }
    if (this.plane.visible) n++;
    return n;
  }

  dispose(): void { this.group.removeFromParent(); for (const d of this.disposables) d.dispose(); }
}
