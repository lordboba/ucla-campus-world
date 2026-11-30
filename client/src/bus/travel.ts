// Bus travel between the zones ('ucla' <-> 'rosebowl').
//
//   const travel = registerBusTravel(game);      // once, right after `new Game(canvas)`
//
// What it does (no changes to core/world files needed):
//   * relabels the exterior scene's bus-stop interactables ("Bus to the Rose Bowl — <stop>");
//   * runs a bus for the stop nearest to the player (within STOP_RANGE): it pulls up along the
//     adjacent road, waits with open doors, and leaves again (bus/schedule.ts, bus/path.ts);
//   * handles 'interact' on kind 'busStop': boards when the bus is at the stop, otherwise calls
//     the bus and boards automatically when it arrives (if the player is still at the stop);
//   * the ride: fade → BusRideScene (player seated, anim 'bus', state.interior = RIDE_INTERIOR)
//     → fade → game.setZone(destination) next to the destination stop.
// A player can only start a ride at a bus stop; travel.rideTo() is the programmatic entry
// (used by tests / the integrator's __game helpers).

import type { BusStop, Zone, ZoneId } from '../../../shared/types.ts';
import type { Game } from '../core/game.ts';
import { hashString } from '../core/math.ts';
import type { BusStopData } from '../world/exteriorScene.ts';
import { exteriorSceneId } from '../world/exteriorScene.ts';
import { loadZone } from '../world/loader.ts';
import { BUS_FLOOR_Y, BUS_SEATS, buildBus, type BusMesh } from './busMesh.ts';
import { buildBusPath, samplePath, type BusPath } from './path.ts';
import { BusRideScene, RIDE_INTERIOR, RIDE_SCENE_ID } from './rideScene.ts';
import { BusSchedule, type BusPhase } from './schedule.ts';

export const STOP_RANGE = 70;       // a bus serves the nearest stop within this distance of the player
const STOP_KEEP = 95;               // ...and keeps serving it until the player is this far away
const BOARD_RADIUS = 9;             // auto-boarding needs the waiting player this close to the stop
const APPROACH = 60, DEPART = 70;

export interface BusTravelOptions {
  /** Length of the ride sequence in seconds (default 8). */
  rideSeconds?: number;
  /** Preferred UCLA stop when returning without having boarded at one (default: UCLA Gateway Plaza). */
  homeStop?: RegExp;
}

export interface RideOptions {
  /** Skip the ride sequence (tests). */
  instant?: boolean;
  /** Stop the ride starts from (remembered as the return stop when it is a UCLA stop). */
  from?: BusStop;
  /** Destination stop id; default: the stop nearest the destination's spawn / the remembered UCLA stop. */
  toStopId?: string;
}

const ZONE_LABEL: Record<ZoneId, string> = { ucla: 'UCLA', rosebowl: 'the Rose Bowl', jrs: 'Jackie Robinson Stadium' };
const otherZone = (z: ZoneId): ZoneId => (z === 'ucla' ? 'rosebowl' : 'ucla');

export class BusTravel {
  /** True from boarding until the player stands in the destination zone. */
  riding = false;
  /** Stop currently served by the visible bus (null when the player is not near any stop). */
  activeStop: BusStop | null = null;
  schedule: BusSchedule | null = null;
  /** Stop id the player is waiting at (auto-board on arrival). */
  waitingAt: string | null = null;
  /** UCLA stop the player last boarded at; the return ride ends there. */
  returnStopId: string | null = null;
  rideSeconds: number;

  private vehicle: BusMesh | null = null;
  private path: BusPath | null = null;
  private lastS = 0;
  private pose = { x: 0, z: 0, yaw: 0 };
  private scanTimer = 0;
  private rideScene: BusRideScene | null = null;
  private waits: { left: number; done: () => void }[] = [];
  private fade: HTMLElement;
  private chip: HTMLElement;
  private panel: HTMLElement;
  private panelBar: HTMLElement;
  private panelText: HTMLElement;
  private chipText = '';
  private homeStop: RegExp;

  constructor(private game: Game, opts: BusTravelOptions = {}) {
    this.rideSeconds = opts.rideSeconds ?? 8;
    this.homeStop = opts.homeStop ?? /gateway plaza/i;

    const el = (css: string, id: string): HTMLElement => { const d = document.createElement('div'); d.id = id; d.style.cssText = css; return d; };
    this.fade = el('position:fixed;inset:0;background:#05080c;opacity:0;pointer-events:none;transition:opacity .4s ease;z-index:40;display:flex;align-items:center;justify-content:center;color:#dbe6f1;font:600 18px system-ui,sans-serif;text-align:center;padding:24px', 'bus-fade');
    this.chip = el('position:fixed;left:50%;bottom:148px;transform:translateX(-50%);max-width:92vw;background:rgba(16,28,44,.86);color:#fff;border-left:4px solid #ffd100;border-radius:8px;padding:7px 12px;font:600 14px system-ui,sans-serif;pointer-events:none;z-index:15;display:none;text-align:center', 'bus-chip');
    this.panel = el('position:fixed;left:50%;top:14px;transform:translateX(-50%);width:min(520px,92vw);background:rgba(16,28,44,.88);color:#fff;border-radius:10px;padding:10px 14px;font:500 14px system-ui,sans-serif;pointer-events:none;z-index:41;display:none', 'bus-ride-panel');
    this.panelText = document.createElement('div');
    const track = el('height:6px;border-radius:3px;background:rgba(255,255,255,.2);margin-top:8px;overflow:hidden', 'bus-ride-track');
    this.panelBar = el('height:100%;width:0;background:#ffd100', 'bus-ride-bar');
    track.append(this.panelBar); this.panel.append(this.panelText, track);
    game.ui.root.append(this.chip, this.panel, this.fade);
    if (game.ui.root.classList.contains('touch-ui')) { // keep clear of the touch buttons / HUD box
      this.chip.style.bottom = 'auto'; this.chip.style.top = '200px';
      this.panel.style.top = '200px';
    }

    game.bus.on('interact', (ev) => {
      if (ev.target.kind !== 'busStop') return;
      ev.handled = true;
      this.useStop((ev.target.data as BusStopData).stop);
    });
    game.bus.on('scene:changed', ({ id }) => { this.dropBus(); if (id.startsWith('exterior:')) this.relabel(); });
    game.addSystem((dt) => this.update(dt));
    this.relabel();
  }

  // ------------------------------------------------------------------ queries
  /** Seconds until a bus has its doors open at the active stop (null: no stop in range). */
  eta(): number | null { return this.schedule ? this.schedule.eta() : null; }

  status(): { riding: boolean; activeStop: string | null; phase: BusPhase | null; eta: number | null; waitingAt: string | null; busVisible: boolean; returnStopId: string | null } {
    return {
      riding: this.riding, activeStop: this.activeStop?.id ?? null, phase: this.schedule?.phase ?? null, eta: this.eta(),
      waitingAt: this.waitingAt, busVisible: !!this.vehicle?.group.visible && !!this.vehicle.group.parent, returnStopId: this.returnStopId,
    };
  }

  /** Nearest stop of a zone to a point (optionally within maxDist). */
  static nearestStop(zone: Pick<Zone, 'busStops'>, x: number, z: number, maxDist = Infinity): BusStop | null {
    let best: BusStop | null = null, bestD = maxDist;
    for (const s of zone.busStops) { const d = Math.hypot(s.pos[0] - x, s.pos[1] - z); if (d <= bestD) { bestD = d; best = s; } }
    return best;
  }

  // ------------------------------------------------------------------ stop interaction
  private relabel(): void {
    const zone = this.game.currentZone();
    if (!zone || this.game.scenes.current?.id !== exteriorSceneId(zone.id)) return;
    const dest = ZONE_LABEL[otherZone(zone.id)];
    for (const s of zone.busStops) {
      const it = this.game.interactions.get(`bus:${s.id}`);
      if (it) it.prompt = `${zone.id === 'ucla' ? 'Bus to' : 'Bus back to'} ${dest} — ${s.name}`;
    }
  }

  /** E at a bus stop: board if the bus is there, else call it and wait. */
  useStop(stop: BusStop): void {
    if (this.riding) return;
    const zone = this.game.currentZone();
    if (!zone) return;
    if (this.activeStop !== stop) this.serve(stop, zone);
    const sch = this.schedule!;
    if (sch.phase === 'dwell') { void this.rideTo(otherZone(zone.id), { from: stop }); return; }
    this.waitingAt = stop.id;
    sch.hurry();
    const eta = Math.ceil(sch.eta());
    this.game.bus.emit('ui:toast', {
      text: sch.phase === 'departing' ? `You just missed it — the next bus to ${ZONE_LABEL[otherZone(zone.id)]} comes in ${eta} s. Wait at the stop.`
        : `Bus to ${ZONE_LABEL[otherZone(zone.id)]} arrives in ${eta} s — wait at the stop to board.`,
      ms: 3500,
    });
  }

  private serve(stop: BusStop, zone: Zone, dwellNow = false): void {
    this.dropBus();
    this.activeStop = stop;
    this.schedule = new BusSchedule();
    if (dwellNow) this.schedule.startDwell(6);
    this.path = buildBusPath(stop.pos, zone.roads, APPROACH, DEPART);
    this.vehicle ??= buildBus();
    this.vehicle.setDestination(zone.id === 'ucla' ? 'Rose Bowl' : 'UCLA');
    this.vehicle.setDoorsOpen(dwellNow);
    this.vehicle.group.visible = false;
    this.game.scenes.current?.scene.add(this.vehicle.group);
    this.lastS = this.path.stopS;
  }

  private dropBus(): void {
    this.vehicle?.group.removeFromParent();
    this.activeStop = null; this.schedule = null; this.path = null; this.waitingAt = null;
    this.setChip('');
  }

  private setChip(text: string): void {
    if (text === this.chipText) return;
    this.chipText = text;
    this.chip.textContent = text;
    this.chip.style.display = text ? 'block' : 'none';
  }

  // ------------------------------------------------------------------ per frame
  private update(dt: number): void {
    for (let i = this.waits.length - 1; i >= 0; i--) {
      const w = this.waits[i];
      w.left -= dt;
      if (w.left <= 0) { this.waits.splice(i, 1); w.done(); }
    }
    const game = this.game, s = game.state;
    const zone = game.currentZone();
    if (this.riding || !s.started || !zone || s.interior || game.scenes.current?.id !== exteriorSceneId(zone.id)) return;

    // which stop does the bus serve?
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = 0.4;
      const px = s.pos[0], pz = s.pos[2];
      const cur = this.activeStop;
      if (cur && Math.hypot(cur.pos[0] - px, cur.pos[1] - pz) > STOP_KEEP) this.dropBus();
      const near = BusTravel.nearestStop(zone, px, pz, STOP_RANGE);
      if (near && near !== this.activeStop && (!this.activeStop || !this.waitingAt)) {
        const curD = this.activeStop ? Math.hypot(this.activeStop.pos[0] - px, this.activeStop.pos[1] - pz) : Infinity;
        // switch only when clearly closer, so two neighbouring stops do not fight over the bus
        if (Math.hypot(near.pos[0] - px, near.pos[1] - pz) + 12 < curD) this.serve(near, zone);
      }
    }
    const sch = this.schedule, stop = this.activeStop, bus = this.vehicle, path = this.path;
    if (!sch || !stop || !bus || !path) return;

    const changed = sch.update(dt);
    const dist = Math.hypot(stop.pos[0] - s.pos[0], stop.pos[1] - s.pos[2]);
    if (changed === 'dwell') {
      bus.setDoorsOpen(true);
      if (this.waitingAt === stop.id) {
        if (dist <= BOARD_RADIUS) { void this.rideTo(otherZone(zone.id), { from: stop }); return; }
        this.waitingAt = null;
      }
    } else if (changed === 'departing') bus.setDoorsOpen(false);

    const off = sch.offset(APPROACH, DEPART);
    if (off === null) { bus.group.visible = false; }
    else {
      const at = path.stopS + off;
      samplePath(path, at, this.pose);
      const g = bus.group;
      if (!g.visible) { g.visible = true; g.rotation.y = this.pose.yaw; this.lastS = at; }
      // wheels on the terrain (the kerb path is 2D); the body stays level — stops are on gentle ground
      g.position.set(this.pose.x, game.exterior(zone.id)?.terrainAt(this.pose.x, this.pose.z) ?? 0, this.pose.z);
      // ease the heading so polyline corners do not snap
      let d = this.pose.yaw - g.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      g.rotation.y += d * (1 - Math.exp(-8 * dt));
      bus.roll(at - this.lastS); this.lastS = at;
      bus.update(dt);
    }

    // status chip while the player stands at the stop
    if (dist <= 6) {
      const dest = ZONE_LABEL[otherZone(zone.id)];
      this.setChip(sch.phase === 'dwell' ? `Bus to ${dest} is here — press E to board (leaves in ${Math.ceil(sch.left)} s)`
        : this.waitingAt === stop.id ? `Waiting for the bus to ${dest} — ${Math.ceil(sch.eta())} s`
          : `Next bus to ${dest} in ${Math.ceil(sch.eta())} s — press E to wait for it`);
    } else this.setChip('');
  }

  private wait(seconds: number): Promise<void> {
    return new Promise((done) => { this.waits.push({ left: seconds, done }); });
  }

  // ------------------------------------------------------------------ the ride
  /** Pick the stop a ride to `zone` ends at. */
  destinationStop(zone: Zone, toStopId?: string): BusStop | null {
    if (!zone.busStops.length) return null;
    const byId = (id: string | null | undefined): BusStop | undefined => (id ? zone.busStops.find((s) => s.id === id) : undefined);
    if (zone.id === 'ucla') {
      return byId(toStopId) ?? byId(this.returnStopId) ?? zone.busStops.find((s) => this.homeStop.test(s.name))
        ?? BusTravel.nearestStop(zone, zone.spawn[0], zone.spawn[1]);
    }
    return byId(toStopId) ?? BusTravel.nearestStop(zone, zone.spawn[0], zone.spawn[1]);
  }

  /**
   * Ride the bus to another zone. Resolves when the player stands at the destination stop.
   * Normal play reaches this only through a bus stop (useStop); it is public for tests/tools.
   */
  async rideTo(dest: ZoneId = otherZone(this.game.state.zone), opts: RideOptions = {}): Promise<boolean> {
    const game = this.game, player = game.player, s = game.state;
    if (this.riding || !s.started) return false;
    if (dest === s.zone && !s.interior) return false;
    this.riding = true;
    const origin = s.zone, originPos = { x: s.pos[0], z: s.pos[2] };
    if (opts.from && origin === 'ucla') this.returnStopId = opts.from.id;
    const cam = { dist: player.camDist, pitch: player.camPitch };
    const instant = !!opts.instant;
    this.setChip('');
    player.canMove = false; player.forcedAnim = 'bus';
    game.interactions.enabled = false;
    const restore = (): void => {
      player.canMove = true; player.forcedAnim = null;
      player.camDist = cam.dist; player.camPitch = cam.pitch;
      game.interactions.enabled = true;
      s.indoorLabel = null;
      this.panel.style.display = 'none';
      this.fade.style.opacity = '0'; this.fade.textContent = '';
      this.riding = false;
    };
    try {
      const destLoad = loadZone(dest); // starts fetching while we ride
      if (!instant) {
        this.fade.textContent = ''; this.fade.style.opacity = '1';
        await this.wait(0.45);
        // --- on the bus ---
        this.dropBus();
        if (!this.rideScene) { this.rideScene = new BusRideScene(); game.scenes.register(this.rideScene); }
        this.rideScene.setRoute(dest === 'rosebowl' ? ['134 EAST', 'Pasadena · Rose Bowl'] : ['405 SOUTH', 'Westwood · UCLA'], dest === 'rosebowl' ? 'Rose Bowl' : 'UCLA');
        s.interior = RIDE_INTERIOR; s.room = null;
        s.indoorLabel = `Bruin Bus → ${dest === 'rosebowl' ? 'Rose Bowl Stadium' : 'UCLA'}`;
        game.scenes.switchTo(RIDE_SCENE_ID);
        const seat = BUS_SEATS[hashString(s.playerId ?? s.name) % BUS_SEATS.length];
        const bx = this.rideScene.bus.group.position.x;
        player.groundY = BUS_FLOOR_Y;
        player.teleport(bx + seat[0], seat[1], undefined, BUS_FLOOR_Y);
        player.yaw = 0; player.camYaw = -0.95; player.camPitch = 0.2; player.camDist = 13;
        this.panelText.textContent = dest === 'rosebowl'
          ? 'Bruin Bus · UCLA → Rose Bowl Stadium, Pasadena (about 26 miles; the real ride takes ~45 min)'
          : 'Bruin Bus · Rose Bowl Stadium → UCLA, Westwood';
        this.panelBar.style.width = '0';
        this.panel.style.display = 'block';
        this.fade.style.opacity = '0';
        const total = Math.max(0.5, this.rideSeconds);
        for (let t = 0; t < total; t += 0.1) {
          await this.wait(Math.min(0.1, total - t));
          this.panelBar.style.width = `${Math.min(100, ((t + 0.1) / total) * 100).toFixed(1)}%`;
          if (player.groundY !== BUS_FLOOR_Y) player.groundY = BUS_FLOOR_Y;
        }
        this.panel.style.display = 'none';
        this.fade.textContent = `Arriving at ${dest === 'rosebowl' ? 'the Rose Bowl' : 'UCLA'}…`;
        this.fade.style.opacity = '1';
        await this.wait(0.45);
      }
      const { zone } = await destLoad;
      const stop = this.destinationStop(zone, opts.toStopId);
      let at = { x: zone.spawn[0], z: zone.spawn[1] }, faceYaw: number | null = null;
      if (stop) {
        const p = buildBusPath(stop.pos, zone.roads, 10, 10);
        // step off next to the shelter (on the side without the sign pole), looking away from the road
        at = { x: stop.pos[0] - p.toRoad[1] * 3 - p.toRoad[0] * 0.3, z: stop.pos[1] + p.toRoad[0] * 3 - p.toRoad[1] * 0.3 };
        faceYaw = Math.atan2(p.toRoad[0], p.toRoad[1]);
      }
      await game.setZone(dest, at);
      restore();
      if (faceYaw !== null) player.face(faceYaw);
      if (stop && game.currentZone()) { this.serve(stop, game.currentZone()!, true); this.relabel(); }
      game.bus.emit('ui:toast', { text: stop ? `Arrived at ${stop.name}${dest === 'rosebowl' ? ' — the stadium is straight ahead; walk in through a tunnel.' : '.'}` : `Arrived at ${ZONE_LABEL[dest]}.`, ms: 4200 });
      return true;
    } catch (err) {
      console.error('[bus] ride failed', err);
      try { await game.setZone(origin, originPos); } catch { /* keep whatever scene is active */ }
      restore();
      game.bus.emit('ui:toast', { text: 'The bus broke down — you are back at the stop.' });
      return false;
    }
  }
}

export function registerBusTravel(game: Game, opts: BusTravelOptions = {}): BusTravel {
  return new BusTravel(game, opts);
}
