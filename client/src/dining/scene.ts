// DiningScene: a GameScene showing one dining venue. Never imports Game: the engine reaches it through DiningSceneDeps.
// Scene id "room:dining:<venueId>" so the social feature offers its seats (layout.seats: chair centres + yaw).

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { DiningVenue } from '../../../shared/dining.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { Collider } from '../world/collision.ts';
import { CollisionGrid } from '../world/collision.ts';
import type { DiningLayout } from './types.ts';
import { buildDiningInterior, type DiningBuild } from './build.ts';
import { scheduleText, venueStatus, type VenueStatus } from './hours.ts';
import { grabTray, newPlate, returnTray, takeDish, type PlateState } from './plate.ts';
import { diningNpcHooks, type DiningNpcHooks } from './npc.ts';
import { disposeDiningPrototypes } from './protos.ts';

export interface DiningInteractable {
  id: string; kind: string; x: number; z: number; radius: number; prompt: string; owner: string;
  data: { type: 'exit' | 'side' | 'podium' | 'trays' | 'station' | 'dish-return' | 'back' | 'hours'; stationId?: string };
}
export interface DiningInteractionSink { add(item: DiningInteractable): void; removeByOwner(owner: string): void; }

export interface DiningSceneDeps {
  quality: QualityPreset;
  interactions?: DiningInteractionSink;
  emit?(type: 'ui:toast', payload: { text: string; ms?: number }): void;
  /** Server-synchronised real time (epoch ms). Default Date.now. */
  now?(): number;
  /** 0 = night .. 1 = day (the sky's real sun). Default from the LA clock. */
  daylight?(): number;
  /** Leave through the entry doors (outside, or back to the host dorm). */
  onExit?(scene: DiningScene): void;
  /** Exit label shown on the doors (e.g. "Back to Rieber Hall lobby"). */
  exitLabel?: string;
  /** Play an emote on the local avatar (cosmetic reward for a finished plate). */
  emote?(id: 'thumbs-up' | 'cheer'): void;
  /** Use the side door (own-building venues): go to the building's other floors (generic interior). */
  onSideDoor?(scene: DiningScene): void;
  /** The meal period changed (opened / closed): refresh HUD labels. */
  onStatus?(scene: DiningScene): void;
}

class StableCollider implements Collider {
  grid = new CollisionGrid(4);
  resolveCircle(pos: { x: number; z: number }, r: number, y: number): boolean { return this.grid.resolveCircle(pos, r, y); }
  segmentCast(ax: number, az: number, bx: number, bz: number, ay: number, by: number): number { return this.grid.segmentCast(ax, az, bx, bz, ay, by); }
}

let liveScenes = 0;

/** Rough daylight from the LA clock when the sky service is not available: 0 at night, 1 from 8 am to 5 pm. */
export function clockDaylight(ms: number): number {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: '2-digit', hourCycle: 'h23' }).format(new Date(ms)));
  if (h >= 8 && h < 17) return 1;
  if (h >= 6 && h < 8) return (h - 6) / 2;
  if (h >= 17 && h < 19) return 1 - (h - 17) / 2;
  return 0;
}

export class DiningScene implements GameScene {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly collider: Collider;
  readonly bounds: SceneBounds;
  readonly plate: PlateState = newPlate();
  private build: DiningBuild;
  private owner: string;
  private disposed = false;
  private statusAt = -1e9;
  private status: VenueStatus;
  private swiped = false;

  constructor(readonly venue: DiningVenue, readonly layout: DiningLayout, private deps: DiningSceneDeps) {
    this.id = `room:dining:${venue.id}`;
    this.owner = this.id;
    const sc = new StableCollider();
    this.collider = sc;
    const bb = layout.bounds;
    this.bounds = { minX: bb.x0 + 0.3, maxX: bb.x1 - 0.3, minZ: bb.z0 + 0.3, maxZ: bb.z1 - 0.3 };
    const now = this.now();
    this.status = venueStatus(venue.hours, now);
    this.build = buildDiningInterior(layout, venue, deps.quality, { open: this.status.open, daylight: this.daylight(now), statusLines: this.statusLines(now) });
    this.scene.add(this.build.group);
    this.scene.background = new THREE.Color(0x9fc0d8);
    this.build.colliders.forEach((b, i) => sc.grid.add([[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]], undefined, b.bottom, b.top, i));
    liveScenes++;
  }

  private now(): number { return this.deps.now?.() ?? Date.now(); }
  private daylight(ms: number): number { return this.deps.daylight?.() ?? clockDaylight(ms); }
  private statusLines(ms: number): string[] {
    const s = venueStatus(this.venue.hours, ms);
    return [s.open ? `OPEN · ${s.label}` : s.label, ...scheduleText(this.venue.hours, ms).split(' · '), this.venue.style === 'ayce' ? 'Meal swipe at the host stand' : 'Order at the counter'];
  }

  get current(): DiningBuild { return this.build; }
  get open(): boolean { return this.status.open; }
  get statusNow(): VenueStatus { return this.status; }
  get spawn(): { x: number; z: number; yaw: number } { return this.layout.spawn; }

  enter(_prev: string | null): void { this.register(); }
  exit(_next: string | null): void { this.deps.interactions?.removeByOwner(this.owner); }

  update(_dt: number, camera: THREE.PerspectiveCamera): void {
    this.build.ceiling.visible = camera.position.y < this.layout.ceiling - 0.02;
    const now = this.now();
    if (now - this.statusAt < 15000) return;
    this.statusAt = now;
    this.refreshStatus(now);
  }
  /** Re-evaluate the meal period (tests call it after pinning the clock). */
  refreshStatus(now = this.now()): void {
    const s = venueStatus(this.venue.hours, now);
    const changed = s.open !== this.status.open || s.period !== this.status.period || s.label !== this.status.label;
    this.status = s;
    this.build.setOpen(s.open);
    this.build.setDaylight(this.daylight(now));
    this.scene.background = (this.scene.background as THREE.Color).setRGB(0.62, 0.75, 0.85).multiplyScalar(0.2 + 0.8 * this.daylight(now));
    if (changed) { this.build.setStatusText(this.statusLines(now)); this.register(); this.deps.onStatus?.(this); }
  }
  groundAt(): number { return 0; }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.deps.interactions?.removeByOwner(this.owner);
    this.build.dispose();
    this.scene.clear();
    if (--liveScenes <= 0) { liveScenes = 0; disposeDiningPrototypes(); }
  }

  /** NPC hook data (seats, queue paths, staff spots, wander points, open state) for the campus-life NPC system. */
  npcHooks(): DiningNpcHooks { return diningNpcHooks(this.venue, this.layout, this.status); }

  // ------------------------------------------------------------------ interactions
  interactables(): DiningInteractable[] {
    const l = this.layout, o = this.owner, out: DiningInteractable[] = [];
    const exitPrompt = this.deps.exitLabel ?? 'Exit';
    out.push({ id: `${o}:exit`, kind: 'dining:exit', x: l.entry.x, z: l.entry.z - 0.5, radius: 1.3, prompt: exitPrompt, owner: o, data: { type: 'exit' } });
    if (l.sideDoor) out.push({ id: `${o}:side`, kind: 'door', x: l.sideDoor.x, z: l.sideDoor.z, radius: 1.1, prompt: `${this.venue.buildingName}: classrooms & meeting rooms`, owner: o, data: { type: 'side' } });
    const ayce = this.venue.style === 'ayce';
    out.push({ id: `${o}:podium`, kind: 'dining:podium', x: l.podium.x, z: l.podium.z, radius: 1.2, prompt: ayce ? 'Tap BruinCard (meal swipe)' : 'Order at the counter', owner: o, data: { type: 'podium' } });
    out.push({ id: `${o}:trays`, kind: 'dining:trays', x: l.trays.x, z: l.trays.z, radius: 1.1, prompt: ayce ? 'Grab a tray and plate' : 'Grab a take-out bag', owner: o, data: { type: 'trays' } });
    for (const s of l.stations) {
      out.push({ id: `${o}:st:${s.id}`, kind: 'dining:station', x: s.serve.x, z: s.serve.z, radius: 1.1, prompt: this.status.open ? `${s.name}${s.dishes.length ? ` — ${s.dishes.slice(0, 2).join(', ')}` : ''}` : `${s.name} (closed)`, owner: o, data: { type: 'station', stationId: s.id } });
    }
    out.push({ id: `${o}:return`, kind: 'dining:return', x: l.dishReturn.x, z: l.dishReturn.z, radius: 1.2, prompt: ayce ? 'Return tray (dish return)' : 'Recycling & compost', owner: o, data: { type: 'dish-return' } });
    return out;
  }
  private register(): void {
    const sink = this.deps.interactions;
    if (!sink || this.disposed) return;
    sink.removeByOwner(this.owner);
    for (const it of this.interactables()) sink.add(it);
  }

  /** Handle a used interactable of this scene; false when it is not ours. */
  handleInteract(t: { owner: string; data?: unknown }): boolean {
    if (this.disposed || t.owner !== this.owner) return false;
    const d = t.data as DiningInteractable['data'];
    const toast = (text: string, ms = 2600): void => this.deps.emit?.('ui:toast', { text, ms });
    switch (d.type) {
      case 'exit': this.deps.onExit?.(this); return true;
      case 'side': this.deps.onSideDoor?.(this); return true;
      case 'podium': {
        if (!this.status.open) { toast(`${this.venue.shortName}: ${this.status.label}. You are welcome to look around and sit.`, 4200); return true; }
        if (this.venue.style === 'ayce') {
          toast(this.swiped ? 'Already swiped in — enjoy your meal!' : `Swiped in for ${this.status.period === 'late-night' ? 'late night' : this.status.period}. Welcome to ${this.venue.shortName}! (cosmetic — no meal plan needed in the game)`, 4200);
          this.swiped = true;
        } else toast(`${this.venue.shortName}: order at the counter, pick up at the shelf. ${this.venue.swipe}`, 4200);
        return true;
      }
      case 'trays': toast(grabTray(this.plate).text); return true;
      case 'station': {
        const s = this.layout.stations.find((x) => x.id === d.stationId);
        if (!s) return true;
        toast(takeDish(this.plate, s, this.status.open).text);
        return true;
      }
      case 'dish-return': {
        const r = returnTray(this.plate);
        toast(r.text, 3200);
        if (r.ok && r.style && this.deps.emote) this.deps.emote(r.style.emote);
        return true;
      }
      default: return false;
    }
  }
}
