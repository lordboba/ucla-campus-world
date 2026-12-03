// Bus network: stop-to-stop rides inside a zone and rides between zones ('ucla', 'rosebowl', 'jrs').
//
//   const travel = registerBusTravel(game);      // once, right after `new Game(canvas)`
//
// What it does (no changes to core/world files needed):
//   * relabels the exterior scene's bus-stop interactables ("Take the bus — <stop>");
//   * runs a bus for the stop nearest to the player (within STOP_RANGE): it pulls up along the adjacent
//     road, waits with open doors and leaves again (bus/schedule.ts, bus/path.ts);
//   * E at a stop ('interact' on kind 'busStop') calls the bus (it pulls up within RIDE_TIMES.maxBusWait) and
//     opens the destination picker (bus/picker.ts): every other stop of the zone grouped by route line, the
//     stop closest to the active waypoint, the other zones. The full map (M) shows the stops as selectable
//     while the player stands at one (MapOverlay);
//   * the ride (bus/timing.ts): bus pulls up → fade → seated in BusRideScene (anim 'bus', banner,
//     state.interior = RIDE_INTERIOR) → fade → the player stands at the destination stop on free ground,
//     facing away from the road (bus/landing.ts). ~2 s inside a zone, ~3 s between zones; any key / tap
//     skips the rest; the "Instant bus travel" setting skips all of it.
//
// Multiplayer: the ride is reported as PlayerState.interior = RIDE_INTERIOR, so other players see the rider
// vanish at the origin and appear at the destination, and the server accepts the jump as the change of space
// it is (server/src/hub.ts: zone/interior changes are exempt from the speed check, rate limited to one per
// second) — no new teleport rule. A ride never starts within a second of the previous change of space, so the
// server never drops the "boarded" report.

import type { BusStop, Zone, ZoneId } from '../../../shared/types.ts';
import type { Game } from '../core/game.ts';
import { hashString } from '../core/math.ts';
import type { MapOverlay } from '../ui/fullmap.ts';
import type { BusStopData } from '../world/exteriorScene.ts';
import { exteriorSceneId } from '../world/exteriorScene.ts';
import { loadZone } from '../world/loader.ts';
import { loadZoneTerrain } from '../world/zoneTerrain.ts';
import { BUS_FLOOR_Y, BUS_SEATS, buildBus, type BusMesh } from './busMesh.ts';
import { arrivalCameraYaw, chooseLanding, clearFacing, freeSpotTest, scatterSpot, type Landing } from './landing.ts';
import { compareRoutes, formatDistance, insideSoftBounds, reachableStops, stopDistance } from './network.ts';
import { BUS_BAYS, buildBusPath, samplePath, type BusPath } from './path.ts';
import { BusPicker, type PickerChoice } from './picker.ts';
import { BusRideScene, RIDE_INTERIOR, RIDE_SCENE_ID } from './rideScene.ts';
import { BusSchedule, type BusPhase } from './schedule.ts';
import { loadInstantSetting, mountInstantSetting, saveInstantSetting } from './settings.ts';
import { HURRIED_APPROACH, RIDE_TIMES, type RideKind } from './timing.ts';
import { findFastestRoadRoute, roadGraphFor, sampleRoadRoute, type RoadRoute } from './roadRouter.ts';
import { formatTimetableChip, STOP_ARRIVAL_WAIT_S } from './timetable.ts';

const STOP_RANGE = 70;       // a bus serves the nearest stop within this distance of the player
const STOP_KEEP = 95;        // ...and keeps serving it until the player is this far away
const AT_STOP = 8;           // "standing at a stop" (map overlay, test helpers)
const APPROACH = 60, DEPART = 70;
/** The server ignores a second change of space within 1 s (server.ts spaceChangeMinMs); keep clear of it (+ jitter). */
const SPACE_CHANGE_GAP_MS = 1150;
const ZONES: readonly ZoneId[] = ['ucla', 'rosebowl', 'jrs'];

export interface BusTravelOptions {
  /** Seconds seated on the bus between zones (default RIDE_TIMES.zoneRide; `?ride=` in main.ts). */
  rideSeconds?: number;
  /** Preferred UCLA stop when returning without having boarded at one (default: UCLA Gateway Plaza). */
  homeStop?: RegExp;
}

export interface RideOptions {
  /** Skip the ride sequence (default: the "Instant bus travel" setting). */
  instant?: boolean;
  /** Stop the ride starts from (remembered as the return stop when it is a UCLA stop). */
  from?: BusStop;
  /** Destination stop id; default: the stop nearest the destination's spawn / the remembered UCLA stop. */
  toStopId?: string;
}

/** Timing of the last ride (window.__game.busTiming()). Wall-clock milliseconds. */
export interface RideTiming {
  kind: RideKind; from: string | null; to: string; toZone: ZoneId; instant: boolean; skipped: boolean;
  /** waiting for the bus to pull up */
  busWaitMs: number;
  /** loading / switching to the destination scene and stepping off (zone build on a first visit) */
  landMs: number;
  /** destination chosen → standing at the destination (screen may still be fading in) */
  totalMs: number;
  /** … until the fade-in finished */
  visibleMs: number;
  landing: { x: number; y: number; z: number; free: boolean; groundY: number } | null;
}

const ZONE_LABEL: Record<ZoneId, string> = { ucla: 'UCLA', rosebowl: 'the Rose Bowl', jrs: 'Jackie Robinson Stadium' };
const ZONE_SHORT: Record<ZoneId, string> = { ucla: 'UCLA', rosebowl: 'Rose Bowl', jrs: 'Jackie Robinson' };
const ZONE_SIGN: Record<ZoneId, [string, string]> = { ucla: ['405 SOUTH', 'Westwood · UCLA'], rosebowl: ['134 EAST', 'Pasadena · Rose Bowl'], jrs: ['WILSHIRE BLVD', 'Jackie Robinson Stadium'] };

const now = (): number => performance.now();

export class BusTravel {
  /** True from choosing a destination until the player stands at it. */
  riding = false;
  /** Stop currently served by the visible bus (null when the player is not near any stop). */
  activeStop: BusStop | null = null;
  schedule: BusSchedule | null = null;
  /** UCLA stop the player last boarded at; a ride back to UCLA ends there. */
  returnStopId: string | null = null;
  /** Seconds seated on the bus between zones. */
  rideSeconds: number;
  /** "Instant bus travel" setting (persisted). */
  instant: boolean;
  /** Last ride's timing. */
  lastTiming: RideTiming | null = null;
  readonly picker: BusPicker;
  /** Map overlay: the zone's stops, selectable while the player stands at one. */
  readonly mapOverlay: MapOverlay;

  private vehicle: BusMesh | null = null;
  private path: BusPath | null = null;
  private lastS = 0;
  private pose = { x: 0, z: 0, yaw: 0 };
  private scanTimer = 0;
  private rideScene: BusRideScene | null = null;
  private fade: HTMLElement;
  private chip: HTMLElement;
  private panel: HTMLElement;
  private panelBar: HTMLElement;
  private panelText: HTMLElement;
  private panelHint: HTMLElement;
  private chipText = '';
  private homeStop: RegExp;
  private pickerStop: BusStop | null = null;
  private relock = false;
  private skipping = false;
  private waiters = new Set<() => void>();
  private spaceKey = '';
  private lastSpaceChangeAt = -Infinity;
  /** Earliest time the server accepts our next change of space (see ride()). */
  private spaceOkAt = -Infinity;
  private landingFlush: ReturnType<typeof setTimeout> | null = null;
  /** No "press E" chip until then (the arrival toast is showing). */
  private chipQuietUntil = 0;
  private mapWasOpen = false;
  /** Zone being built ahead of a ride (see preload()). */
  private preloadZone: ZoneId | null = null;
  private preloadTimer: ReturnType<typeof setTimeout> | null = null;
  private liveDrive: { route: RoadRoute; s: number; bus: BusMesh; done: boolean; destName: string; line: string } | null = null;
  private autoCalledStopId: string | null = null;

  constructor(private game: Game, opts: BusTravelOptions = {}) {
    this.rideSeconds = opts.rideSeconds ?? RIDE_TIMES.zoneRide;
    // pressing Play: everybody is at the zone spawn — step to a spot of one's own (deterministic per player)
    game.bus.on('game:started', () => { const z = game.currentZone(); if (z) this.scatterFrom(z.spawn); });
    this.homeStop = opts.homeStop ?? /gateway plaza/i;
    this.instant = loadInstantSetting();

    const el = (css: string, id: string): HTMLElement => { const d = document.createElement('div'); d.id = id; d.style.cssText = css; return d; };
    this.fade = el(`position:fixed;inset:0;background:#05080c;opacity:0;pointer-events:none;transition:opacity ${RIDE_TIMES.fade}s ease;z-index:40;display:flex;align-items:center;justify-content:center;color:#dbe6f1;font:600 18px system-ui,sans-serif;text-align:center;padding:24px`, 'bus-fade');
    this.chip = el('position:fixed;left:50%;bottom:148px;transform:translateX(-50%);max-width:92vw;background:rgba(16,28,44,.86);color:#fff;border-left:4px solid #ffd100;border-radius:8px;padding:7px 12px;font:600 14px system-ui,sans-serif;pointer-events:none;z-index:15;display:none;text-align:center', 'bus-chip');
    this.panel = el('position:fixed;left:50%;top:14px;transform:translateX(-50%);width:min(520px,92vw);background:rgba(16,28,44,.9);color:#fff;border-radius:10px;border-left:4px solid #ffd100;padding:10px 14px;font:600 15px system-ui,sans-serif;pointer-events:none;z-index:41;display:none', 'bus-ride-panel');
    this.panelText = document.createElement('div');
    this.panelHint = el('font:500 12px system-ui,sans-serif;color:#a9bed3;margin-top:4px', 'bus-ride-hint');
    this.panelHint.textContent = 'Any key or tap skips the ride';
    const track = el('height:6px;border-radius:3px;background:rgba(255,255,255,.2);margin-top:8px;overflow:hidden', 'bus-ride-track');
    this.panelBar = el('height:100%;width:0;background:#ffd100', 'bus-ride-bar');
    track.append(this.panelBar); this.panel.append(this.panelText, this.panelHint, track);
    game.ui.root.append(this.chip, this.panel, this.fade);
    if (game.ui.root.classList.contains('touch-ui')) { // keep clear of the touch buttons / HUD box
      this.chip.style.bottom = 'auto'; this.chip.style.top = '200px';
      this.panel.style.top = '200px';
    }

    this.picker = new BusPicker(game.ui.root, {
      onPick: (c) => { this.closePicker(); void this.go(c); },
      onClose: () => this.closePicker(),
      onMap: () => { this.closePicker(); game.ui.fullmap.setOpen(true); },
      onIntent: (c) => this.preload(c && c.zone !== game.state.zone ? c.zone : null),
    });
    this.mapOverlay = this.createMapOverlay();
    game.ui.fullmap.overlays.add(this.mapOverlay);

    game.bus.on('interact', (ev) => {
      if (ev.target.kind !== 'busStop') return;
      ev.handled = true;
      this.useStop((ev.target.data as BusStopData).stop);
    });
    game.bus.on('scene:changed', ({ id }) => { this.dropBus(); if (this.picker.open) { this.picker.hide(); this.closePicker(); } if (id.startsWith('exterior:')) this.relabel(); });
    // skipping: any key / tap while riding
    const skip = (e: Event): void => {
      if (!this.riding) return;
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape' || /^F\d+$/.test(e.key)) return; // the menu / FPS keys keep working
        e.stopPropagation(); e.preventDefault();            // the skip key must not also jump / interact after landing
        if (e.repeat) return;
      }
      this.skip();
    };
    window.addEventListener('keydown', skip, true);
    window.addEventListener('pointerdown', skip, true);
    game.addSystem((dt) => this.update(dt));
    this.relabel();
  }

  // ------------------------------------------------------------------ settings / queries
  setInstant(on: boolean): void { this.instant = on; saveInstantSetting(on); }

  /** Put the "Instant bus travel" switch into the settings page (next to `anchor`, e.g. #set-graphics). */
  mountSettings(anchor: HTMLElement | null): void { mountInstantSetting(anchor, () => this.instant, (on) => this.setInstant(on)); }

  /** Seconds until a bus has its doors open at the active stop (null: no stop in range). */
  eta(): number | null { return this.schedule ? this.schedule.eta() : null; }

  status(): { riding: boolean; activeStop: string | null; phase: BusPhase | null; eta: number | null; waitingAt: string | null; busVisible: boolean; returnStopId: string | null; pickerOpen: boolean; instant: boolean } {
    return {
      riding: this.riding, activeStop: this.activeStop?.id ?? null, phase: this.schedule?.phase ?? null, eta: this.eta(),
      waitingAt: this.picker.open ? this.pickerStop?.id ?? null : null, busVisible: !!this.vehicle?.group.visible && !!this.vehicle.group.parent,
      returnStopId: this.returnStopId, pickerOpen: this.picker.open, instant: this.instant,
    };
  }

  /** Nearest stop of a zone to a point (optionally within maxDist). */
  static nearestStop(zone: Pick<Zone, 'busStops'>, x: number, z: number, maxDist = Infinity): BusStop | null {
    let best: BusStop | null = null, bestD = maxDist;
    for (const s of zone.busStops) { const d = Math.hypot(s.pos[0] - x, s.pos[1] - z); if (d <= bestD) { bestD = d; best = s; } }
    return best;
  }

  /** The stop the player stands at (outdoors, within AT_STOP m), else null. */
  stopAtPlayer(maxDist = AT_STOP): BusStop | null {
    const zone = this.game.currentZone(), s = this.game.state;
    if (!zone || s.interior || this.riding || this.game.scenes.current?.id !== exteriorSceneId(zone.id)) return null;
    return BusTravel.nearestStop(zone, s.pos[0], s.pos[2], maxDist);
  }

  /** Stops of the current zone with their distance from the player (window.__game.busStops()). */
  listStops(): { id: string; name: string; routes: string[]; pos: [number, number]; zone: ZoneId; dist: number }[] {
    const zone = this.game.currentZone(), p = this.game.state.pos;
    if (!zone) return [];
    return zone.busStops.map((s) => ({ id: s.id, name: s.name, routes: [...s.routes], pos: [s.pos[0], s.pos[1]] as [number, number], zone: zone.id, dist: Math.round(stopDistance(s.pos, [p[0], p[2]]) * 10) / 10 }))
      .sort((a, b) => a.dist - b.dist);
  }

  // ------------------------------------------------------------------ stop interaction
  private relabel(): void {
    const zone = this.game.currentZone();
    if (!zone || this.game.scenes.current?.id !== exteriorSceneId(zone.id)) return;
    for (const s of zone.busStops) {
      const it = this.game.interactions.get(`bus:${s.id}`);
      if (it) it.prompt = `Take the bus: ${s.name}`;
    }
  }

  /** E at a bus stop: call the bus and open the destination picker. */
  useStop(stop: BusStop): void {
    if (this.riding || this.picker.open) return;
    const zone = this.game.currentZone();
    if (!zone) return;
    if (this.activeStop !== stop) this.serve(stop, zone);
    if (!this.instant) this.schedule!.call(RIDE_TIMES.hurriedArrival); // it pulls up while the player chooses
    for (const z of ZONES) if (z !== zone.id) void loadZone(z).catch(() => undefined); // warm the fetch
    this.openPicker(stop, zone);
  }

  /** Open the destination picker for a stop of the current zone (also window.__game.openBusPicker()). */
  openPicker(stop: BusStop, zone: Zone = this.game.currentZone()!): void {
    if (!zone || this.riding) return;
    this.pickerStop = stop;
    this.relock = this.game.input.locked && !matchMedia('(pointer: coarse)').matches;
    this.game.blockInput('bus-picker', true);   // first: the menu must not take the lock loss for an Esc
    this.game.input.releaseLock();
    const ucla = zone.id !== 'ucla' ? this.game.zoneData('ucla') : null; // loaded: the game starts there
    this.picker.show({ zone, origin: stop, waypoint: this.game.state.waypoint, zones: ZONES, remote: ucla ? { zone: ucla, label: 'UCLA' } : null });
  }

  /**
   * The highlighted picker row points at another zone: build that zone's scene in idle time, so the ride does not
   * wait for it on arrival (a first Rose Bowl ride used to spend 3–4 s there). Cancelled when the highlight moves
   * on or the picker closes before the build started; a ride that starts meanwhile simply finds it done or does it.
   */
  private preload(zone: ZoneId | null): void {
    if (zone === this.preloadZone) return;
    this.preloadZone = zone;
    if (this.preloadTimer) { clearTimeout(this.preloadTimer); this.preloadTimer = null; }
    if (!zone || this.game.zoneData(zone)) return;
    const wanted = (): boolean => this.preloadZone === zone && (this.picker.open || this.riding);
    // after the highlight has rested a moment (typing in the search box moves it), then when the browser is idle
    this.preloadTimer = setTimeout(() => {
      this.preloadTimer = null;
      const run = (): void => { if (wanted()) void this.game.preloadZone(zone, () => !wanted()).catch(() => undefined); };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1200 }); else run();
    }, 450);
  }

  private closePicker(): void {
    this.preload(null);
    this.game.blockInput('bus-picker', false);
    if (this.relock) { this.relock = false; this.game.input.requestLock(); }
  }

  /** A choice from the picker or the map. */
  private go(c: PickerChoice): Promise<boolean> {
    const from = this.pickerStop ?? this.stopAtPlayer() ?? undefined;
    // moved away while the picker was open (a quest / map teleport): no ride from a stop we no longer stand at
    const p = this.game.state.pos;
    if (from && stopDistance(from.pos, [p[0], p[2]]) > STOP_KEEP) return Promise.resolve(false);
    if (c.kind === 'zone') return this.rideTo(c.zone, { from });
    return this.ride(c.zone, { from, toStopId: c.stop.id });
  }

  private serve(stop: BusStop, zone: Zone, dwellFor = 0): void {
    this.dropBus();
    this.activeStop = stop;
    this.schedule = new BusSchedule();
    if (dwellFor > 0) this.schedule.startDwell(dwellFor);
    this.path = buildBusPath(stop.pos, zone.roads, APPROACH, DEPART, undefined, BUS_BAYS[stop.id]); // (a stop with a marked bay: the bus stands in it)
    this.vehicle ??= buildBus();
    this.vehicle.setDestination(this.blind(stop, zone));
    this.vehicle.setDoorsOpen(dwellFor > 0);
    this.vehicle.group.visible = false;
    this.game.scenes.current?.scene.add(this.vehicle.group);
    this.lastS = this.path.stopS;
  }

  /** Destination blind of the bus serving a stop: its first line, or the other zone. */
  private blind(stop: BusStop, zone: Zone): string {
    const line = [...stop.routes].sort(compareRoutes)[0];
    if (line) return line.replace(/^Bruin Bus\s+/i, 'Bruin Bus ').toUpperCase();
    return zone.id === 'ucla' ? 'CAMPUS LOOP' : 'UCLA';
  }

  private dropBus(): void {
    this.vehicle?.group.removeFromParent();
    this.activeStop = null; this.schedule = null; this.path = null;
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
    const game = this.game, s = game.state;
    const key = `${s.zone}|${s.interior ?? ''}`;
    if (key !== this.spaceKey) { this.spaceKey = key; this.lastSpaceChangeAt = now(); }
    const zone = game.currentZone();
    if (!s.started || !zone || s.interior || game.scenes.current?.id !== exteriorSceneId(zone.id)) return;
    if (this.liveDrive) {
      this.stepLiveDrive(dt, zone);
      return;
    }
    if (this.riding) { this.animateBus(dt, zone); return; } // the bus pulling up for the rider

    // which stop does the bus serve?
    this.scanTimer -= dt;
    if (this.scanTimer <= 0 && !this.picker.open) {
      this.scanTimer = 0.4;
      const px = s.pos[0], pz = s.pos[2];
      const cur = this.activeStop;
      if (cur && Math.hypot(cur.pos[0] - px, cur.pos[1] - pz) > STOP_KEEP) this.dropBus();
      const near = BusTravel.nearestStop(zone, px, pz, STOP_RANGE);
      if (near && near !== this.activeStop) {
        const curD = this.activeStop ? Math.hypot(this.activeStop.pos[0] - px, this.activeStop.pos[1] - pz) : Infinity;
        // switch only when clearly closer, so two neighbouring stops do not fight over the bus
        if (Math.hypot(near.pos[0] - px, near.pos[1] - pz) + 12 < curD) this.serve(near, zone);
      }
    }
    this.animateBus(dt, zone);

    const stop = this.activeStop, sch = this.schedule;
    if (!stop || !sch) { this.setChip(''); return; }
    const dist = Math.hypot(stop.pos[0] - s.pos[0], stop.pos[1] - s.pos[2]);
    // full map opened at a stop: centre on the player, zoomed in enough to pick a neighbouring stop
    const mapOpen = game.ui.fullmap.open;
    if (mapOpen && !this.mapWasOpen && dist <= AT_STOP) {
      const fm = game.ui.fullmap, x = s.pos[0], z = s.pos[2];
      requestAnimationFrame(() => requestAnimationFrame(() => { if (fm.open) fm.centerOn(x, z, 0.25); }));
    }
    this.mapWasOpen = mapOpen;
    if (dist <= AT_STOP && game.input.enabled && now() > this.chipQuietUntil) {
      // Walking up to a stop automatically schedules the next bus to pull up in ~10 s
      if (this.autoCalledStopId !== stop.id && sch.phase === 'away' && sch.eta() > STOP_ARRIVAL_WAIT_S + 0.5) {
        this.autoCalledStopId = stop.id;
        sch.call(STOP_ARRIVAL_WAIT_S);
      }
      this.setChip(formatTimetableChip(stop, sch));
    } else {
      if (dist > AT_STOP + 4 && this.autoCalledStopId === stop.id) this.autoCalledStopId = null;
      this.setChip('');
    }
  }

  private stepLiveDrive(dt: number, zone: Zone): void {
    const ld = this.liveDrive;
    if (!ld) return;
    const speed = 18.5;
    const ds = speed * Math.min(0.05, Math.max(0, dt));
    ld.s = Math.min(ld.route.totalMeters, ld.s + ds);
    const sample = sampleRoadRoute(ld.route, ld.s);
    const y = this.game.exterior(zone.id)?.terrainAt(sample.x, sample.z) ?? 0;
    const g = ld.bus.group;
    g.position.set(sample.x, y, sample.z);
    let d = sample.yaw - g.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    g.rotation.y += d * (1 - Math.exp(-8 * dt));
    ld.bus.roll(ds);
    ld.bus.update(dt);

    // Chase camera riding smoothly with the live 3D bus through campus
    const player = this.game.player;
    player.teleport(sample.x, sample.z, undefined, y + 1.5);
    player.yaw = g.rotation.y;
    player.camYaw = g.rotation.y + 0.35;
    player.camPitch = 0.28;
    player.camDist = 14.5;

    const rem = Math.max(0, ld.route.totalMeters - ld.s);
    const eta = Math.max(1, Math.ceil(rem / speed));
    const via = ld.route.streets.length ? ` via ${ld.route.streets.slice(0, 2).join(', ')}` : '';
    this.panelText.textContent = `${ld.line} to ${ld.destName} (${formatDistance(rem)}, ETA ${eta}s${via})`;
    this.panelBar.style.width = `${Math.min(100, (ld.s / Math.max(1, ld.route.totalMeters)) * 100).toFixed(1)}%`;
    if (ld.s >= ld.route.totalMeters - 0.5) ld.done = true;
  }

  private animateBus(dt: number, zone: Zone): void {
    const sch = this.schedule, bus = this.vehicle, path = this.path;
    if (!sch || !bus || !path) return;
    const changed = sch.update(dt);
    if (changed === 'dwell') bus.setDoorsOpen(true);
    else if (changed === 'departing') bus.setDoorsOpen(false);
    const off = sch.offset(sch.hurried ? HURRIED_APPROACH : APPROACH, DEPART);
    if (off === null) { bus.group.visible = false; return; }
    const at = path.stopS + off;
    samplePath(path, at, this.pose);
    const g = bus.group;
    if (!g.visible) { g.visible = true; g.rotation.y = this.pose.yaw; this.lastS = at; }
    // wheels on the terrain (the kerb path is 2D); the body stays level — stops are on gentle ground
    g.position.set(this.pose.x, this.game.exterior(zone.id)?.terrainAt(this.pose.x, this.pose.z) ?? 0, this.pose.z);
    // ease the heading so polyline corners do not snap
    let d = this.pose.yaw - g.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    g.rotation.y += d * (1 - Math.exp(-8 * dt));
    bus.roll(at - this.lastS); this.lastS = at;
    bus.update(dt);
  }

  // ------------------------------------------------------------------ wall-clock waits (skippable)
  private wait(seconds: number): Promise<void> {
    if (this.skipping || seconds <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => { clearTimeout(t); this.waiters.delete(done); resolve(); };
      const t = setTimeout(done, seconds * 1000);
      this.waiters.add(done);
    });
  }

  /** Skip what remains of the current ride (any key / tap). */
  skip(): void {
    if (!this.riding || this.skipping) return;
    this.skipping = true;
    for (const w of [...this.waiters]) w();
  }

  // ------------------------------------------------------------------ the ride
  /** Pick the stop a ride to `zone` ends at. */
  destinationStop(zone: Zone, toStopId?: string): BusStop | null {
    if (!zone.busStops.length) return null;
    const byId = (id: string | null | undefined): BusStop | undefined => (id ? zone.busStops.find((s) => s.id === id) : undefined);
    const reachable = (st: BusStop | undefined): BusStop | undefined => (st && insideSoftBounds(zone, st.pos) ? st : undefined);
    if (zone.id === 'ucla') {
      return byId(toStopId) ?? reachable(byId(this.returnStopId)) ?? zone.busStops.find((s) => this.homeStop.test(s.name))
        ?? BusTravel.nearestStop(zone, zone.spawn[0], zone.spawn[1]);
    }
    return byId(toStopId) ?? BusTravel.nearestStop(zone, zone.spawn[0], zone.spawn[1]);
  }

  /** Ride to another zone (or, from inside a building, to a stop of this one). Public for tests / quests. */
  rideTo(dest: ZoneId = this.game.state.zone === 'ucla' ? 'rosebowl' : 'ucla', opts: RideOptions = {}): Promise<boolean> {
    if (dest === this.game.state.zone && !this.game.state.interior && !opts.toStopId) return Promise.resolve(false);
    return this.ride(dest, opts);
  }

  /** Ride to a stop by id: a stop of the current zone, or of another (loaded) zone. Test helper (window.__game.rideToStop). */
  rideToStop(stopId: string, opts: Omit<RideOptions, 'toStopId'> = {}): Promise<boolean> {
    const zone = ZONES.find((z) => this.game.zoneData(z)?.busStops.some((s) => s.id === stopId)) ?? (stopId.startsWith('synthetic/rosebowl') ? 'rosebowl' : null);
    if (!zone) return Promise.resolve(false);
    return this.ride(zone, { from: opts.from ?? this.stopAtPlayer(25) ?? undefined, ...opts, toStopId: stopId });
  }

  /**
   * The ride itself. Resolves true when the player stands at the destination. Normal play reaches this only
   * through a bus stop (picker / map); it is public for tests and quests.
   */
  async ride(dest: ZoneId, opts: RideOptions = {}): Promise<boolean> {
    const game = this.game, player = game.player, s = game.state;
    if (this.riding || !s.started) return false;
    // a timed run is on (Class Rush round, a started Hoop Dash): rides are refused, with the reason
    const refused = game.travelGuard?.('bus');
    if (refused) { if (this.picker.open) { this.picker.hide(); this.closePicker(); } game.bus.emit('ui:toast', { text: refused, ms: 3600 }); return false; }
    const origin = s.zone, originInterior = s.interior, originPos = { x: s.pos[0], z: s.pos[2] };
    const from = opts.from && game.currentZone()?.busStops.includes(opts.from) ? opts.from : null;
    const kind: RideKind = dest === origin && !originInterior ? 'local' : 'zone';
    if (kind === 'local' && (!opts.toStopId || opts.toStopId === from?.id)) return false;
    if (this.picker.open) { this.picker.hide(); this.closePicker(); }
    this.riding = true; this.skipping = false;
    // not from a stop (tests / quest helpers): the server takes boarding away from a stop only as an explicit teleport
    if (!from) game.net.markTeleport(4000);
    if (from && origin === 'ucla' && kind === 'zone') this.returnStopId = from.id;
    const instant = opts.instant ?? this.instant;
    const cam = { dist: player.camDist, pitch: player.camPitch };
    const t0 = now();
    let busWaitMs = 0;
    this.setChip('');
    player.canMove = false;
    game.interactions.enabled = false;
    const restore = (): void => {
      if (this.liveDrive) { this.liveDrive.bus.group.removeFromParent(); this.liveDrive.bus.dispose(); this.liveDrive = null; }
      player.avatar.group.visible = true;
      player.canMove = true; player.forcedAnim = null;
      player.camDist = cam.dist; player.camPitch = cam.pitch;
      game.interactions.enabled = true;
      s.indoorLabel = null;
      this.panel.style.display = 'none';
      this.fade.style.opacity = '0'; this.fade.textContent = '';
      this.riding = false; this.skipping = false;
    };
    try {
      // fetch the zone and its terrain while the bus comes and we ride (both cached; Game.setZone reuses them)
      const destLoad = loadZone(dest).then(async (l) => { if (!game.zoneData(dest)) await loadZoneTerrain(l.zone, l.fixture); return l; });
      const destZoneNow = game.zoneData(dest);
      const target = destZoneNow ? this.destinationStop(destZoneNow, opts.toStopId) : null;
      const destName = target?.name ?? ZONE_LABEL[dest];
      const line = this.lineBetween(from, target);
      // the server must see the "boarded" change of space: never within a second of the previous one
      if (s.netStatus === 'online') {
        const gap = Math.max(this.spaceOkAt, this.lastSpaceChangeAt + SPACE_CHANGE_GAP_MS) - now();
        if (gap > 0) await new Promise((r) => setTimeout(r, gap));
      }
      if (!instant) {
        // --- the bus pulls up (at most RIDE_TIMES.maxBusWait) ---
        this.showPanel(kind === 'local'
          ? `${line} → ${destName}${from && target ? ` · ${formatDistance(stopDistance(from.pos, target.pos))}` : ''}`
          : `${line} → ${dest === 'ucla' ? `UCLA · ${destName}` : destName}`, 0);
        if (from && this.activeStop !== from && game.currentZone()) this.serve(from, game.currentZone()!);
        const sch = from && this.activeStop === from ? this.schedule : null;
        if (sch && sch.phase !== 'dwell') {
          sch.call(RIDE_TIMES.hurriedArrival);
          const tw = now();
          const docked = (): boolean => sch.phase === 'dwell'; // advanced by update() → animateBus()
          while (!docked() && !this.skipping && now() - tw < RIDE_TIMES.maxBusWait * 1000) await this.wait(0.04);
          if (!docked()) { sch.startDwell(3); this.vehicle?.setDoorsOpen(true); }
          busWaitMs = now() - tw;
        }
        // --- board: fade, then seated on the bus ---
        this.fade.style.transition = `opacity ${RIDE_TIMES.fade}s ease`;
        this.fade.textContent = ''; this.fade.style.opacity = '1';
        await this.wait(RIDE_TIMES.fade);
      }
      this.dropBus();
      s.interior = RIDE_INTERIOR; s.room = null;
      s.indoorLabel = `${line} → ${destName}`;
      game.net.flush(); // report "on the bus" right now (others see us vanish; the server sees a change of space)
      const boardedAt = now();
      if (!instant && !this.skipping && kind === 'local' && from && target && destZoneNow) {
        // --- Live 3D bus driving the fastest A* road route right through campus! ---
        const route = findFastestRoadRoute(roadGraphFor(destZoneNow), from.pos, target.pos);
        const driveBus = buildBus(destName);
        const ext = game.exterior(origin);
        const startSample = sampleRoadRoute(route, 0);
        const startY = ext?.terrainAt(startSample.x, startSample.z) ?? 0;
        driveBus.group.position.set(startSample.x, startY, startSample.z);
        driveBus.group.rotation.y = startSample.yaw;
        driveBus.setDoorsOpen(false);
        ext?.scene.add(driveBus.group);
        player.avatar.group.visible = false;
        this.fade.style.opacity = '0';
        this.liveDrive = { route, s: 0, bus: driveBus, done: false, destName, line };
        while (!this.skipping && this.liveDrive && !this.liveDrive.done) {
          await this.wait(0.05);
        }
        driveBus.group.removeFromParent();
        driveBus.dispose();
        this.liveDrive = null;
        player.avatar.group.visible = true;
        this.fade.textContent = `Arriving at ${destName}...`;
        this.fade.style.opacity = '1';
        await this.wait(RIDE_TIMES.fade);
      } else if (!instant && !this.skipping) {
        if (!this.rideScene) { this.rideScene = new BusRideScene(); game.scenes.register(this.rideScene); }
        this.rideScene.setRoute(kind === 'local' ? [line.toUpperCase(), `Next stop · ${destName}`] : ZONE_SIGN[dest], kind === 'local' ? destName : ZONE_SHORT[dest]);
        game.scenes.switchTo(RIDE_SCENE_ID);
        const seat = BUS_SEATS[hashString(s.playerId ?? s.name) % BUS_SEATS.length];
        const bx = this.rideScene.bus.group.position.x;
        player.forcedAnim = 'bus';
        player.groundY = BUS_FLOOR_Y;
        player.teleport(bx + seat[0], seat[1], undefined, BUS_FLOOR_Y);
        player.groundY = BUS_FLOOR_Y;
        player.yaw = 0; player.camYaw = -0.95; player.camPitch = 0.2; player.camDist = 13;
        this.fade.style.opacity = '0';
        const total = Math.max(0.2, kind === 'local' ? RIDE_TIMES.localRide : this.rideSeconds);
        const tr = now();
        while (!this.skipping && now() - tr < total * 1000) {
          await this.wait(Math.min(0.05, total - (now() - tr) / 1000));
          this.panelBar.style.width = `${Math.min(100, ((now() - tr) / (total * 1000)) * 100).toFixed(1)}%`;
          if (player.groundY !== BUS_FLOOR_Y) player.groundY = BUS_FLOOR_Y;
        }
        this.fade.textContent = `Arriving at ${destName}…`;
        this.fade.style.opacity = '1';
        await this.wait(RIDE_TIMES.fade);
      } else if (!instant) {
        this.fade.textContent = `Arriving at ${destName}…`; this.fade.style.opacity = '1';
      }
      // --- step off ---
      const tLand = now();
      const { zone } = await destLoad;
      const stop = this.destinationStop(zone, opts.toStopId);
      await game.setZone(dest, stop ? { x: stop.pos[0], z: stop.pos[1] } : undefined);
      const landing = stop ? this.landAt(stop, zone) : null;
      const tStand = now(), skipped = this.skipping;
      this.chipQuietUntil = tStand + 3200;
      this.panel.style.display = 'none';
      this.fade.style.transition = `opacity ${RIDE_TIMES.fadeIn}s ease`;
      restore();
      if (landing) { player.face(landing.yaw); player.camYaw = landing.camYaw; }
      else this.scatterFrom(zone.spawn); // no stop to step off at: the zone spawn, each on a spot of their own
      if (stop && game.currentZone()) { this.serve(stop, game.currentZone()!, instant ? 0 : RIDE_TIMES.arrivalDwell); this.relabel(); }
      // report the landing as soon as the server takes the next change of space (a second after boarding);
      // until then it keeps us "on the bus", so nobody sees a half-done jump
      const landAt = Math.max(now(), boardedAt + SPACE_CHANGE_GAP_MS);
      this.spaceOkAt = landAt + SPACE_CHANGE_GAP_MS;
      if (this.landingFlush) clearTimeout(this.landingFlush);
      this.landingFlush = setTimeout(() => { this.landingFlush = null; if (!this.riding) game.net.flush(); }, landAt - now());
      const pos = s.pos;
      this.lastTiming = {
        kind, from: from?.id ?? null, to: stop?.id ?? dest, toZone: dest, instant, skipped,
        busWaitMs: Math.round(busWaitMs), landMs: Math.round(tStand - tLand), totalMs: Math.round(tStand - t0), visibleMs: Math.round(tStand - t0 + (instant ? 0 : RIDE_TIMES.fadeIn * 1000)),
        landing: landing ? { x: pos[0], y: pos[1], z: pos[2], free: landing.free, groundY: player.groundY } : null,
      };
      game.bus.emit('ui:toast', {
        text: stop ? `Arrived at ${stop.name}${dest === 'rosebowl' && kind === 'zone' ? '. The stadium is straight ahead; walk in through a gate.' : dest === 'jrs' && kind === 'zone' ? '. The way onto the field is a ramp and gate at the far end of either stand: walk to a gold light pillar and up the ramp (FIELD ENTRANCE sign).' : '.'}${dest !== 'ucla' && kind === 'zone' ? ' Back to campus: press E at any shuttle sign (one at every gate), or Menu › Back to campus.' : ''}` : `Arrived at ${ZONE_LABEL[dest]}.`,
        ms: dest === 'jrs' && kind === 'zone' ? 9000 : dest !== 'ucla' && kind === 'zone' ? 6500 : 3000,
      });
      return true;
    } catch (err) {
      console.error('[bus] ride failed', err);
      try { await game.setZone(origin, originPos); } catch { /* keep whatever scene is active */ }
      restore();
      game.bus.emit('ui:toast', { text: 'The bus broke down. You are back at the stop.' });
      return false;
    }
  }

  /** What tells this player's spawn / arrival spot from everybody else's: the server id once known, else the name. */
  private scatterKey(): string { const s = this.game.state; return s.playerId ?? s.name ?? ''; }
  /** Move the player from a shared point (zone spawn) to their own spot on a ring around it, when they still stand on it. */
  private scatterFrom(point: readonly [number, number]): void {
    const game = this.game, p = game.player.position, zone = game.state.zone, ext = game.exterior(zone), scene = game.scenes.current;
    if (!ext || scene !== ext || Math.hypot(p.x - point[0], p.z - point[1]) > 0.75) return;
    const [x, z] = scatterSpot([p.x, p.z], this.scatterKey(), freeSpotTest(scene.collider, (qx, qz) => ext.groundAt(qx, qz, Infinity)));
    if (x === p.x && z === p.z) return;
    game.net.markTeleport();
    game.player.teleport(x, z, scene.collider);
  }

  /** Stand the player next to `stop` on free ground (current scene = the stop's exterior). */
  private landAt(stop: BusStop, zone: Zone): Landing & { camYaw: number } {
    const game = this.game, ext = game.exterior(zone.id), scene = game.scenes.current;
    const toRoad = buildBusPath(stop.pos, zone.roads, 10, 10).toRoad;
    const ground = (x: number, z: number): number => (ext ? ext.groundAt(x, z, Infinity) : 0);
    const free = freeSpotTest(scene?.collider, ground);
    const landing = chooseLanding(stop.pos, toRoad, free);
    // everybody steps off at the same candidate: spread the riders on a small ring around it (never roadwards)
    if (landing.free) {
      const [sx, sz] = scatterSpot([landing.x, landing.z], this.scatterKey(), (x, z) => free(x, z) && (x - landing.x) * toRoad[0] + (z - landing.z) * toRoad[1] <= 0.4);
      landing.x = sx; landing.z = sz;
    }
    game.player.teleport(landing.x, landing.z, scene?.collider);
    // not nose to a wall: away from the road if clear, else along the pavement
    const col = scene?.collider;
    if (col) landing.yaw = clearFacing(landing.x, landing.z, [landing.yaw, landing.yaw + Math.PI / 2, landing.yaw - Math.PI / 2],
      (x, z) => col.resolveCircle({ x, z }, 0.3, ground(x, z) + 0.5));
    return { ...landing, camYaw: arrivalCameraYaw(toRoad) };
  }

  /** The line a ride uses: a route both stops share (campus shuttle first), else a generic name. */
  private lineBetween(a: BusStop | null, b: BusStop | null): string {
    const shared = a && b ? a.routes.filter((r) => b.routes.includes(r)).sort(compareRoutes) : [];
    if (shared[0]) return shared[0];
    return 'Bruin Bus';
  }

  private showPanel(text: string, progress: number): void {
    this.panelText.textContent = text;
    this.panelBar.style.width = `${(progress * 100).toFixed(1)}%`;
    this.panel.style.display = 'block';
  }

  // ------------------------------------------------------------------ full map (M)
  private createMapOverlay(): MapOverlay {
    return {
      draw: (g, toMap, scale) => {
        const zone = this.game.currentZone();
        const here = this.stopAtPlayer() ?? (this.picker.open ? this.pickerStop : null);
        if (!zone || !here) return;
        const hint = 'Bus stops: click a blue stop to ride there';
        g.save(); g.font = '600 12px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'top';
        const w = g.measureText(hint).width + 16;
        g.fillStyle = 'rgba(16,28,44,.88)'; g.fillRect(8, 8, w, 22); g.fillStyle = '#ffd100'; g.fillText(hint, 16, 13); g.restore();
        // choosing on the map counts as choosing: the bus is on its way
        if (!this.instant && this.activeStop === here && this.schedule && !this.schedule.hurried && this.schedule.phase !== 'dwell') this.schedule.call(RIDE_TIMES.hurriedArrival);
        g.save();
        g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
        for (const st of reachableStops(zone)) {
          const [x, y] = toMap(st.pos[0], st.pos[1]);
          const me = st.id === here.id;
          g.beginPath(); g.arc(x, y, me ? 7 : 5.5, 0, Math.PI * 2);
          g.fillStyle = me ? '#ffd100' : '#2774ae'; g.fill();
          g.lineWidth = 2; g.strokeStyle = '#ffffff'; g.stroke();
          if (scale > 0.9 || me) {
            g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.9)'; g.fillStyle = '#0f2a44';
            const label = me ? `${st.name} (you)` : st.name;
            g.strokeText(label, x + 9, y); g.fillText(label, x + 9, y);
          }
        }
        g.restore();
      },
      pick: (x, z, r) => {
        const zone = this.game.currentZone();
        const here = this.stopAtPlayer();
        if (!zone || !here) return false;
        let best: BusStop | null = null, bd = Math.max(r, 6);
        for (const st of reachableStops(zone)) { const d = stopDistance(st.pos, [x, z]); if (d < bd && st.id !== here.id) { bd = d; best = st; } }
        if (!best) return false;
        this.game.ui.fullmap.setOpen(false);
        if (this.activeStop !== here) this.serve(here, zone);
        void this.ride(zone.id, { from: here, toStopId: best.id });
        return true;
      },
    };
  }
}

export function registerBusTravel(game: Game, opts: BusTravelOptions = {}): BusTravel {
  return new BusTravel(game, opts);
}

