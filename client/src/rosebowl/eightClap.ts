import * as THREE from 'three';
import { EIGHT_CLAP, EIGHT_CLAP_BEATS, lastEightClapBeat } from '../social/eightClap.ts';
import type { SocialSystem } from '../social/system.ts';
import type { InstalledStadium } from './index.ts';
import { FIELD_WID, RIM_H, StadiumModel } from './model.ts';

interface CheerSpot { id: string; prompt: string; label: string; x: number; z: number; radius: number }
const spotsByModel = new WeakMap<StadiumModel, CheerSpot[]>();

function spotsFor(model: StadiumModel): CheerSpot[] {
  let spots = spotsByModel.get(model);
  if (spots) return spots;
  spots = [];
  for (const [side, section, sign] of [['East', 6, 1], ['West', 18, -1]] as const) {
    // Midway along each sideline, just inside the team bench.
    const [sx, sz] = model.toWorld(0, sign * (FIELD_WID / 2 + 2));
    spots.push({ id: `rosebowl-sideline-${side.toLowerCase()}`, label: `${side} sideline`, prompt: `Lead the Eight Clap from the ${side.toLowerCase()} sideline`, x: sx, z: sz, radius: 10 });
    // Same section numbering and seat anchor as the Game Day quest (8 segments per section).
    const [x, z] = model.point(0.3, StadiumModel.centrePhi((section - 1) * 8 + 2));
    spots.push({ id: `rosebowl-section-${section}`, label: `Section ${section}`, prompt: `Lead Section ${section} in the Eight Clap`, x, z, radius: 10 });
  }
  spotsByModel.set(model, spots);
  return spots;
}

export function roseBowlCheerSpot(x: number, z: number, model: StadiumModel): CheerSpot | null {
  return spotsFor(model).find(spot => (spot.x - x) ** 2 + (spot.z - z) ** 2 <= spot.radius ** 2) ?? null;
}

/** The earliest performance drives the single video board. Equal starts resolve in venue order. */
export function stadiumCheer(model: StadiumModel, social: Pick<SocialSystem, 'nearbyEightClapTime'>) {
  let leader: CheerSpot | null = null, elapsed = -1;
  for (const spot of spotsFor(model)) {
    const time = social.nearbyEightClapTime(spot);
    if (time !== null && time > elapsed) { leader = spot; elapsed = time; }
  }
  return leader ? { spot: leader, elapsed } : null;
}

/** Count the opening eight. Hold each letter through the three answering claps. */
export function boardCall(index: number): string {
  if (index < 0) return '8-CLAP';
  if (index < EIGHT_CLAP.count) return String(index + 1);
  for (let i = index; i >= EIGHT_CLAP.count; i--) {
    const beat = EIGHT_CLAP_BEATS[i];
    if (beat?.kind === 'pump') return beat.call.toUpperCase();
  }
  return '8-CLAP';
}

/** A temporary face over the existing north-end video board. The idle stadium keeps its usual screen. */
export class StadiumCheerBoard {
  private readonly canvas = document.createElement('canvas');
  private readonly g = this.canvas.getContext('2d')!;
  private readonly texture = new THREE.CanvasTexture(this.canvas);
  readonly screen: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private lastBeat = -2;
  private lastSpot: CheerSpot | null = null;

  constructor(st: Pick<InstalledStadium, 'model' | 'landmark' | 'groundY' | 'baseY'>) {
    this.canvas.width = 768; this.canvas.height = 300;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const f = st.landmark?.frame, m = st.model;
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(f ? 23 : 26.6, f ? 9.1 : 9.9), new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false }));
    this.screen.name = 'rosebowl-eight-clap-screen';
    if (f) {
      // tools/blender/buildings/rose_bowl.py, north-end video board: screen centre 22.75 m above grade,
      // 136.5 m along the pitch's north axis. Sit just in front of the glass.
      this.screen.position.set(f.centre[0] + 136.38 * f.v[0], st.groundY + 22.75, f.centre[1] + 136.38 * f.v[1]);
      this.screen.rotation.y = Math.atan2(-f.v[0], -f.v[1]);
    } else {
      const [x, z] = m.toWorld(-m.a(0.93) + 0.75, 0);
      this.screen.position.set(x, st.baseY + RIM_H + 10, z);
      this.screen.rotation.y = Math.atan2(m.f.lx, m.f.lz);
    }
    this.screen.visible = false;
  }

  /** Returns true on a fresh opening clap or first "Fight!" so nearby fans can answer it. */
  update(cheer: ReturnType<typeof stadiumCheer>): boolean {
    this.screen.visible = cheer !== null;
    if (!cheer) { this.lastBeat = -2; this.lastSpot = null; return false; }
    const ms = cheer.elapsed * 1000, index = lastEightClapBeat(ms), { spot } = cheer;
    if (index === this.lastBeat && this.lastSpot === spot) return false;
    const beat = EIGHT_CLAP_BEATS[index], text = boardCall(index);
    this.lastBeat = index; this.lastSpot = spot;
    const g = this.g;
    g.fillStyle = '#06345b'; g.fillRect(0, 0, 768, 300);
    g.textBaseline = 'middle'; g.textAlign = 'center';
    g.font = 'bold 38px system-ui'; g.fillStyle = '#ffffff'; g.fillText(spot.label.toUpperCase(), 384, 43);
    g.font = '900 170px system-ui'; g.fillStyle = '#ffd100'; g.fillText(text, 384, 163, 728);
    for (let i = 0; i < EIGHT_CLAP.count; i++) {
      g.fillStyle = i <= index ? '#ffd100' : '#417198';
      g.fillRect(40 + 87 * i, 265, 79, 15);
    }
    this.texture.needsUpdate = true;
    return !!beat && ms - beat.ms < 180 && (index === 0 || (text === 'FIGHT!' && boardCall(index - 1) !== text));
  }

  dispose(): void {
    this.screen.removeFromParent();
    this.screen.geometry.dispose(); this.screen.material.dispose(); this.texture.dispose();
  }
}
