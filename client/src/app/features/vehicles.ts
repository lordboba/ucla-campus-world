// vehicles feature — rideable campus bicycles (tap Shift to pedal) and e-scooters (Eco 10 / Sport 15 / Sport+ 18 m/s).
//   * PICKUPS: walk near any parked bicycle rack / Metro Bike Share dock (world/bike.json) or parked e-scooter hub
//     and press E to hop on. Press C anytime to dismount.
//   * CONTROLS:
//       - Bicycle: W A S D steer/coast (~5.5 m/s), tap Shift rapidly to pump pedals up to 15.5 m/s, Space bunny-hop, F bell.
//       - E-Scooter: W A S D electric drive, V or Shift cycles ECO (10 m/s) -> SPORT (15 m/s) -> SPORT+ (18 m/s),
//         Space curb hop, F horn chime. Full speed everywhere (no slow zones).
//   * PEDESTRIAN KNOCKDOWNS: hitting NPC students above 4.5 m/s knocks them backward onto the ground with a dust puff,
//     bump sound, and overhead reaction bubble.
//   * MULTIPLAYER: encodes bike (4..6) and e-scooter (7..9) in PlayerState.m (shared/mount.ts) and renders remote riders.
import * as THREE from 'three';
import type { PlayerState, ZoneId } from '../../../../shared/types.ts';
import { decodeVehicle, encodeVehicle } from '../../../../shared/mount.ts';
import type { MoveIntent, MoverResult, PlayerController, PlayerMover } from '../../player/controller.ts';
import { isTyping } from '../../player/input.ts';
import { ExteriorScene } from '../../world/exteriorScene.ts';
import { applyPose, findRig } from '../../social/rig.ts';
import { createPose } from '../../social/pose.ts';
import { DustPuffs } from '../../mount/props.ts';
import { BIKE, SCOOTER } from '../../mount/tuning.ts';
import type { MountWorld } from '../../mount/physics.ts';
import {
  BIKE_VARIANTS, BikeModel, SCOOTER_VARIANTS, ScooterModel,
  type BikeVariant, type ScooterMode, type ScooterVariant,
} from '../../mount/vehicleModels.ts';
import {
  COMBO_WINDOW_SEC, checkBusHit, comboTitle, createComboState, createVehicleState, downshiftV8, nextScooterMode,
  placeVehicle, registerComboHits, scooterTopSpeed, stepCombo, stepVehicle, upshiftV8,
  type ScooterEngine, type VehicleState,
} from '../../mount/vehiclePhysics.ts';
import { bikeRiderPose, releaseRiderPose, RIDER_HIP, scooterRiderPose, type RiderCue } from '../../mount/riderPose.ts';
import { buildParkedScooters, type ParkedScooterGroup } from '../../mount/scooterSpots.ts';
import { roadGraphFor, sampleRoadRoute } from '../../bus/roadRouter.ts';
import { hedrickGridSlot, projectOnTrack, HEDRICK_RACE_START, HedrickStreetRace } from '../../mount/streetRace.ts';
import {
  ENGINE_LABEL, RACE_JOIN_CODE, RaceBanner, gatherLine, inviteLine, inviteNote, isLobbyCleared, resultsLine, saneRaceFrame, secondsLeft,
} from '../../mount/raceJoin.ts';
import type { HedrickRaceState, RaceEngine } from '../../../../shared/quests.ts';
import { NpcScooterRiders } from '../../mount/npcScooters.ts';
import { VehicleSounds } from '../../mount/vehicleSounds.ts';
import type { EngineLike } from '../../mount/sounds.ts';
import type { AppContext } from '../context.ts';
import { ambientService } from './ambient.ts';
import { audioService } from './audio.ts';
import type { BikeSceneryService } from './bikes.ts';
import { minigamesService } from './minigames.ts';
import { mountService } from './mount.ts';
import { socialService } from './social.ts';
import { traversalService } from './traversal.ts';

const PICKUP_OWNER = 'vehicles:pickups';
const KNOCKDOWN_MIN_SPEED = 4.5;

export interface VehiclesService {
  riding(): boolean;
  kind(): 'bike' | 'scooter' | null;
  scooterMode(): ScooterMode;
  dismount(): void;
  unlockHyper(): void;
  rideHyperScooter(x: number, z: number, yaw?: number): void;
}

interface RemoteVehicle {
  kind: 'bike' | 'scooter';
  variant: number;
  model: BikeModel | ScooterModel;
  lastX: number; lastZ: number; lastYaw: number;
  speed: number; steer: number; pedalPhase: number;
  base: THREE.Vector3; written: number; seen: boolean;
}

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const player = game.player;
  const s = game.state as typeof game.state & { m?: number };

  const fxGroup = new THREE.Group();
  fxGroup.name = 'vehicles';
  const dust = new DustPuffs();
  fxGroup.add(dust.group);

  const sounds = new VehicleSounds(() => (audioService(ctx)?.kit().engine as unknown as EngineLike | undefined) ?? null);
  const inner: PlayerMover | null = player.mover;

  let activeKind: 'bike' | 'scooter' | null = null;
  let activeVariant = 0;
  let activeModel: BikeModel | ScooterModel | null = null;
  let vs: VehicleState = createVehicleState('scooter');
  let pedalTapQueued = false;
  let jumpWas = false;
  let riderPosed = false;
  let parkedScooters: ParkedScooterGroup | null = null;
  let streetRace: HedrickStreetRace | null = null;
  const npcScooters = new NpcScooterRiders();
  let pickupsSynced = false;
  let knockCooldown = 0;
  let busHitCooldown = 0;
  let dirAdded = false;
  let blackMarketHyper = false;
  let wipeout: {
    x: number; y: number; z: number;
    vx: number; vy: number; vz: number;
    yaw: number; spin: number; t: number; landed: boolean;
  } | null = null;

  const v3 = new THREE.Vector3();
  const ridePose = createPose();
  const cue: RiderCue & { pedalPhase: number } = { speed: 0, air: false, dash: false, skid: false, lean: 0, bob: 0, time: 0, pedalPhase: 0 };

  // ---- HUD pill (bottom center, shown only while riding a bike or e-scooter)
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:22;display:none;align-items:center;gap:10px;padding:7px 14px;border-radius:999px;background:rgba(16,22,30,0.82);backdrop-filter:blur(8px);color:#f3f6fa;font:600 13px/1.2 system-ui,-apple-system,sans-serif;border:1px solid rgba(255,255,255,0.14);pointer-events:none;white-space:nowrap;';
  document.body.appendChild(hud);

  // ---- Live Hedrick Grand Prix Minimap Radar (bottom-right, shown during active race)
  const raceRadar = document.createElement('canvas');
  raceRadar.width = 168;
  raceRadar.height = 168;
  raceRadar.style.cssText = 'position:fixed;right:18px;bottom:22px;z-index:26;display:none;width:168px;height:168px;border-radius:14px;background:rgba(12,15,24,0.86);border:2px solid rgba(0,229,255,0.55);box-shadow:0 12px 32px rgba(0,0,0,0.55);pointer-events:none;';
  document.body.appendChild(raceRadar);

  const drawRaceRadar = (): void => {
    if (!streetRace || streetRace.phase === 'idle' || !exterior()) {
      raceRadar.style.display = 'none';
      return;
    }
    raceRadar.style.display = 'block';
    const g = raceRadar.getContext('2d');
    if (!g) return;
    const W = raceRadar.width, H = raceRadar.height;
    g.clearRect(0, 0, W, H);

    // Map Hedrick circuit world bounds (x: -910..-445, z: -560..20) into canvas with padding
    const minX = -915, maxX = -445, minZ = -565, maxZ = 25;
    const pad = 14;
    const sx = (x: number): number => pad + ((x - minX) / (maxX - minX)) * (W - pad * 2);
    const sz = (z: number): number => pad + ((z - minZ) / (maxZ - minZ)) * (H - pad * 2);

    // Track loop outline
    g.strokeStyle = 'rgba(255,255,255,0.38)';
    g.lineWidth = 3.5;
    g.beginPath();
    const line = streetRace.track.points;
    g.moveTo(sx(line[0]![0]), sz(line[0]![1]));
    for (const p of line) g.lineTo(sx(p[0]), sz(p[1]));
    g.stroke();

    // Next checkpoint cyan ring
    const nextCp = streetRace.nextCheckpoint();
    if (nextCp) {
      g.strokeStyle = '#00e5ff';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(sx(nextCp.pos[0]), sz(nextCp.pos[1]), 6, 0, Math.PI * 2);
      g.stroke();
    }

    // All 5 AI opponents
    for (const r of streetRace.racerPositions()) {
      g.fillStyle = r.color;
      g.beginPath();
      g.arc(sx(r.x), sz(r.z), 4.2, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#0b0e16';
      g.lineWidth = 1.2;
      g.stroke();
    }

    // Other human racers (multiplayer join-in): white
    for (const r of streetRace.remoteRacerPositions()) {
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(sx(r.x), sz(r.z), 4.6, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#f038ff';
      g.lineWidth = 1.4;
      g.stroke();
    }

    // Player gold marker
    g.fillStyle = '#ffd100';
    g.beginPath();
    g.arc(sx(vs.x), sz(vs.z), 5.6, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1.8;
    g.stroke();

    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.font = 'bold 10px system-ui, sans-serif';
    const humans = streetRace.remoteRacerPositions().length;
    g.fillText(humans > 0 ? `YOU + ${humans} (WHITE) vs ${streetRace.racerPositions().length} AI` : `YOU (GOLD) vs ${streetRace.racerPositions().length} AI`, 10, H - 8);
  };

  // ---- The race rivals on the real minimap and the full map (coloured dots in their shirt colours)
  const raceDots = (): Array<{ x: number; z: number; color: string; name: string }> =>
    (streetRace && streetRace.phase !== 'idle' && game.state.zone === 'ucla' ? streetRace.racerPositions() : []);
  game.ui.minimap.overlays.push((g, project, dpr, radius) => {
    for (const r of raceDots()) {
      const [x, y] = project(r.x, r.z);
      if (Math.hypot(x - radius, y - radius) > radius - 5 * dpr) continue;
      g.beginPath(); g.arc(x, y, 4 * dpr, 0, Math.PI * 2);
      g.fillStyle = r.color; g.fill(); g.lineWidth = 1.4 * dpr; g.strokeStyle = '#0b0e16'; g.stroke();
    }
  });
  game.ui.fullmap.overlays.add({
    draw(g, toMap) {
      for (const r of raceDots()) {
        const [x, y] = toMap(r.x, r.z);
        g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2);
        g.fillStyle = r.color; g.fill(); g.lineWidth = 2; g.strokeStyle = '#0b0e16'; g.stroke();
      }
    },
    pick: () => false,
  });

  // ---- Pedestrian Knockdown Combo Banner (top-center, 5s countdown bar)
  const combo = createComboState();
  const comboHud = document.createElement('div');
  comboHud.style.cssText = 'position:fixed;left:50%;top:72px;transform:translateX(-50%);z-index:27;display:none;flex-direction:column;align-items:center;gap:4px;padding:8px 18px;border-radius:14px;background:rgba(16,14,26,0.86);backdrop-filter:blur(8px);border:2px solid rgba(255,209,0,0.65);box-shadow:0 10px 30px rgba(0,0,0,0.5);pointer-events:none;font-family:system-ui,-apple-system,sans-serif;';
  document.body.appendChild(comboHud);

  const refreshComboHud = (): void => {
    if (combo.count <= 0 || !exterior() || !s.started) {
      comboHud.style.display = 'none';
      return;
    }
    const pct = Math.max(0, Math.min(100, (combo.timer / COMBO_WINDOW_SEC) * 100));
    const title = comboTitle(combo.count);
    comboHud.style.display = 'flex';
    comboHud.innerHTML = `<div style="font-size:18px;font-weight:900;color:#ffd100;letter-spacing:0.4px;text-shadow:0 2px 8px rgba(0,0,0,0.6);">${title}</div><div style="font-size:12.5px;font-weight:700;color:#39ff7a;">+$${combo.earned} BruinBucks (${combo.timer.toFixed(1)}s)</div><div style="width:180px;height:5px;border-radius:3px;background:rgba(255,255,255,0.18);overflow:hidden;"><div style="height:100%;width:${pct}%;background:linear-gradient(90deg,#ff4d5e,#ffd100,#39ff7a);"></div></div>`;
  };

  const toast = (text: string, ms = 2400): void => game.bus.emit('ui:toast', { text, ms });
  const exterior = (): ExteriorScene | null => {
    const sc = game.scenes.current;
    return sc instanceof ExteriorScene && !s.interior ? sc : null;
  };
  const world: MountWorld = {
    probe: (x, z, fromY) => (player.groundProbe ? player.groundProbe(x, z, fromY) : 0),
    resolve: (p, r, y) => exterior()?.collider.resolveCircle(p, r, y) ?? false,
    bounds: null,
  };

  interface DroppedVehicle {
    id: string;
    kind: 'bike' | 'scooter';
    variant: number;
    engine: ScooterEngine;
    x: number; y: number; z: number; yaw: number;
    model: BikeModel | ScooterModel;
    /** Scooter mode it had when you got off (restored when you ride it again). */
    mode?: ScooterMode;
    /** Tipped over in a crash: offered as "Get back on" with a wider prompt. */
    crashed?: boolean;
    /** Still sliding after a crash (m/s, rad/s); cleared once it comes to rest. */
    slide?: { vx: number; vz: number; spin: number };
  }
  /** Friction (m/s^2) on a scooter / bicycle sliding along the ground on its side. */
  const SLIDE_FRICTION = 7;
  /** After a crash: the scooter you fell off, and whether a race is on (then you're put back on automatically). */
  let recover: { d: DroppedVehicle; race: boolean } | null = null;
  const droppedVehicles: DroppedVehicle[] = [];
  let droppedSeq = 0;

  const spawnDroppedScooter = (variantIdx: number, x: number, z: number, yaw: number, engine: ScooterEngine = 'electric', tipped = false): void => {
    const py = world.probe(x, z, player.position.y);
    const m = new ScooterModel(SCOOTER_VARIANTS[variantIdx] ?? 'ucla', engine);
    m.group.position.set(x, py, z);
    m.group.rotation.set(0, yaw, tipped ? 1.15 : 0);
    m.update(0, { speed: 0, steer: 0.35, lean: tipped ? 0 : 0.14, slope: 0, braking: false, pedalPhase: 0, mode: 'eco', appear: 1 });
    fxGroup.add(m.group);
    droppedVehicles.push({
      id: `dropped-${++droppedSeq}`,
      kind: 'scooter',
      variant: variantIdx,
      engine,
      x, y: py, z, yaw,
      model: m,
    });
    if (droppedVehicles.length > 10) {
      const old = droppedVehicles.shift()!;
      old.model.group.removeFromParent();
      old.model.dispose();
    }
    pickupsSynced = false;
  };

  const clearModel = (): void => {
    if (activeModel) {
      activeModel.group.removeFromParent();
      activeModel.dispose();
      activeModel = null;
    }
  };

  const dismount = (silent = false, crashed = false, keepRace = false): void => {
    if (!activeKind) return;
    if (!keepRace && streetRace && streetRace.phase !== 'idle') {
      streetRace.cancel();
      game.setWaypoint(null);
      leaveNetRace(); // quitting a multiplayer race mid-way is a DNF there
    }
    const prev = activeKind;
    activeKind = null;
    sounds.setV8Rumble(false, 0, 1, false);
    raceRadar.style.display = 'none';
    // Leave the scooter/bicycle parked right where you hopped off (or tipped over on a crash!)
    if (activeModel && exterior()) {
      const m = activeModel;
      activeModel = null;
      const py = world.probe(vs.x, vs.z, vs.y);
      m.group.position.set(vs.x, py, vs.z);
      m.group.rotation.set(0, vs.yaw, crashed ? 1.25 : 0);
      m.update(0, { speed: 0, steer: crashed ? 0.45 : 0.24, lean: crashed ? 0 : 0.14, slope: 0, braking: false, pedalPhase: vs.pedalPhase, mode: vs.scooterMode, appear: 1 });
      droppedVehicles.push({
        id: `dropped-${++droppedSeq}`,
        kind: prev,
        variant: activeVariant,
        engine: vs.engineType,
        x: vs.x, y: py, z: vs.z, yaw: vs.yaw,
        model: m,
        mode: vs.scooterMode,
        crashed,
        // a crashed ride keeps going: it slides on with the speed it had and comes to rest further on
        slide: crashed ? { vx: vs.vx * 0.85, vz: vs.vz * 0.85, spin: (Math.random() - 0.5) * 5 } : undefined,
      });
      if (droppedVehicles.length > 10) {
        const old = droppedVehicles.shift()!;
        old.model.group.removeFromParent();
        old.model.dispose();
      }
    } else {
      clearModel();
    }
    if (riderPosed) {
      const rig = findRig(player.avatar.group);
      if (rig) releaseRiderPose(rig);
      riderPosed = false;
    }
    const dec = decodeVehicle(s.m);
    if (dec && dec.kind !== 'bear') s.m = undefined;
    hud.style.display = 'none';
    pickupsSynced = false;
    if (!silent) toast(prev === 'scooter' ? 'Parked the scooter (walk back and press E to ride again)' : 'Parked the bicycle', 1800);
  };

  const startRide = (kind: 'bike' | 'scooter', variantIdx: number, x: number, z: number, heading?: number, engine: ScooterEngine = 'electric'): void => {
    if (!exterior() || !s.started) return;
    // Dismiss the mini Bruin Bear if currently riding it
    if (mountService(ctx)?.riding()) mountService(ctx)?.toggle();
    clearModel();
    activeKind = kind;
    activeVariant = variantIdx;
    vs = createVehicleState(kind, engine);
    const y = world.probe(x, z, player.position.y);
    placeVehicle(vs, x, y, z, heading ?? player.yaw);
    if (kind === 'bike') {
      activeModel = new BikeModel(BIKE_VARIANTS[variantIdx] ?? 'blue');
      toast('Riding bicycle. Tap Shift rapidly to pedal, F for bell, C to hop off.', 3200);
    } else {
      activeModel = new ScooterModel(SCOOTER_VARIANTS[variantIdx] ?? 'ucla', engine);
      vs.scooterMode = 'sport';
      sounds.modeBeep(1);
      if (engine === 'v8') {
        toast('Riding V8 Gas Scooter (6-Speed manual)! Shift to upshift near redline, Z to downshift, C to hop off.', 3600);
      } else {
        toast('Riding campus scooter (Sport 15 m/s). Press Shift to switch mode (Eco / Sport / Sport+), F for horn, C to hop off.', 3600);
      }
    }
    fxGroup.add(activeModel.group);
    s.m = encodeVehicle(kind, variantIdx);
    dust.puff(x, y, z, 6, 1.4);
    pickupsSynced = false;
  };

  /** Ride a parked / fallen vehicle again, keeping its engine and scooter mode. */
  const rideDropped = (d: DroppedVehicle, heading = d.yaw): void => {
    const idx = droppedVehicles.indexOf(d);
    if (idx >= 0) droppedVehicles.splice(idx, 1);
    d.model.group.removeFromParent();
    d.model.dispose();
    startRide(d.kind, d.variant, d.x, d.z, heading, d.engine);
    if (d.kind === 'scooter' && d.mode) vs.scooterMode = d.mode;
  };

  /** The crash tumble is over: in a race you're put straight back on (facing down the road); otherwise E gets you back on. */
  const afterCrash = (): void => {
    const r = recover;
    recover = null;
    if (!r || !droppedVehicles.includes(r.d)) return;
    if (r.race && streetRace && streetRace.phase === 'racing') {
      const t = streetRace.track;
      const along = projectOnTrack(t, r.d.x, r.d.z, 0, t.totalMeters);
      const yaw = sampleRoadRoute(t, along + 4).yaw;
      rideDropped(r.d, yaw);
      vs.scooterMode = 'hyper';
      toast('Back on the scooter! Keep racing!', 1800);
      return;
    }
    toast('You fell off! Walk to your scooter and press E to get back on.', 3000);
    pickupsSynced = false;
  };

  // ---- Mover wrapper (runs when riding a bike/e-scooter or mid-wipeout tumble, delegates otherwise)
  const mover: PlayerMover = {
    ready: () => (activeKind || wipeout ? !!exterior() : inner?.ready() ?? false),
    teleport(x, y, z, yaw) {
      wipeout = null;
      recover = null;
      if (activeKind) placeVehicle(vs, x, y, z, yaw);
      inner?.teleport(x, y, z, yaw);
    },
    update(dt: number, ctl: PlayerController, intent: MoveIntent, out: MoverResult): void {
      if (wipeout) {
        const ext = exterior();
        if (!ext) { wipeout = null; inner?.update(dt, ctl, intent, out); return; }
        const w = wipeout;
        const cdt = Math.min(0.05, Math.max(0, dt));
        w.t += cdt;
        w.vy -= 22 * cdt;
        const p = { x: w.x + w.vx * cdt, z: w.z + w.vz * cdt };
        ext.collider.resolveCircle(p, 0.42, w.y);
        w.x = p.x; w.z = p.z; w.y += w.vy * cdt;
        const g = world.probe(w.x, w.z, w.y);
        if (w.y <= g) {
          w.y = g;
          w.vy = 0;
          if (!w.landed) {
            w.landed = true;
            dust.puff(w.x, w.y, w.z, 8, 1.5);
            sounds.knockdownBump();
          }
          const drag = Math.exp(-7 * cdt);
          w.vx *= drag; w.vz *= drag;
        } else {
          w.spin += 7.5 * cdt;
        }
        ctl.position.set(w.x, w.y, w.z);
        ctl.yaw = w.yaw;
        ctl.groundY = g;
        out.anim = w.landed ? 'idle' : 'fall';
        out.speed = Math.hypot(w.vx, w.vz);
        out.height = 0;
        out.pose = null;
        if ((w.landed && out.speed < 0.6 && w.t > 0.75) || w.t > 1.9) {
          wipeout = null;
          player.avatar.group.rotation.x = 0;
          afterCrash();
        }
        return;
      }
      if (!activeKind) { inner?.update(dt, ctl, intent, out); return; }
      const ext = exterior();
      if (!ext || intent.grapple) {
        dismount(true);
        inner?.update(dt, ctl, intent, out);
        return;
      }
      world.bounds = ext.bounds ?? null;
      const sin = Math.sin(intent.camYaw), cos = Math.cos(intent.camYaw);
      const locked = !!streetRace && streetRace.phase === 'countdown';
      const dirX = locked ? 0 : intent.moveX * cos - intent.moveY * sin;
      const dirZ = locked ? 0 : -intent.moveX * sin - intent.moveY * cos;
      const jumpEdge = !locked && intent.jump && !jumpWas;
      jumpWas = intent.jump;
      const res = stepVehicle(vs, { dirX, dirZ, jump: jumpEdge, pedalTap: pedalTapQueued, throttle: locked ? 0 : Math.max(0, intent.moveY) }, world, dt);
      pedalTapQueued = false;
      const allowWipeout = res.crashCause === 'wall' || (!streetRace || streetRace.phase === 'idle');
      if (res.wipedOut && allowWipeout) {
        const fwdX = -Math.sin(vs.yaw), fwdZ = -Math.cos(vs.yaw);
        const launchSpd = Math.max(7.5, vs.groundSpeed * 0.85);
        const launchVx = res.crashCause === 'wall' ? fwdX * 6.5 : vs.vx * 0.85;
        const launchVz = res.crashCause === 'wall' ? fwdZ * 6.5 : vs.vz * 0.85;
        const lx = vs.x, ly = vs.y + 0.4, lz = vs.z, lyaw = vs.yaw;
        dust.puff(vs.x, vs.y + 0.25, vs.z, 12, 2.0);
        sounds.knockdownBump();
        const inRace = !!streetRace && streetRace.phase === 'racing';
        dismount(true, true, inRace);
        const fell = droppedVehicles[droppedVehicles.length - 1];
        recover = fell ? { d: fell, race: inRace } : null;
        wipeout = { x: lx, y: ly, z: lz, vx: launchVx, vy: Math.min(8.2, 5.8 + launchSpd * 0.12), vz: launchVz, yaw: lyaw, spin: 0, t: 0, landed: false };
        toast(res.crashCause === 'wall' ? 'CRASH! You slammed into an obstacle and flew off the scooter!' : 'Hit a bump too fast and flew off the scooter!', 2800);
        ctl.position.set(lx, ly, lz);
        out.anim = 'fall'; out.speed = Math.hypot(launchVx, launchVz); out.height = 0; out.pose = null;
        return;
      }
      if (res.jumped) dust.puff(vs.x, vs.y, vs.z, 5, 1.0);
      if (res.landed) dust.puff(vs.x, vs.y, vs.z, 4, 0.9);
      ctl.position.set(vs.x, vs.y, vs.z);
      ctl.yaw = vs.yaw;
      ctl.groundY = vs.groundY;
      out.anim = !vs.grounded ? 'fall' : vs.groundSpeed > 0.5 ? 'run' : 'idle';
      out.speed = vs.groundSpeed;
      out.height = 0;
      out.pose = null;
      s.g = null;

      // Subtle camera pullback & FOV kick (stronger in Sport+ and 40 m/s Hyper)
      const fx = ctl.camFx, reduced = traversalService(ctx)?.reducedMotion() ?? false;
      const top = activeKind === 'scooter' ? (vs.scooterMode === 'hyper' ? SCOOTER.SPEED_HYPER : SCOOTER.SPEED_SPORT_PLUS) : BIKE.TOP_SPEED;
      const frac = Math.min(1, vs.groundSpeed / top);
      const k = (r: number) => 1 - Math.exp(-r * dt);
      const wantFov = reduced ? 0 : activeKind === 'scooter' && vs.scooterMode === 'hyper' ? 16 * frac : activeKind === 'scooter' && vs.scooterMode === 'sport+' ? 11 * frac : 6.5 * frac;
      fx.fovAdd += (wantFov - fx.fovAdd) * k(5);
      fx.distScale += (1.08 + frac * 0.22 - fx.distScale) * k(4);
      const fwdX = -Math.sin(vs.yaw), fwdZ = -Math.cos(vs.yaw), la = reduced ? 0 : Math.min(1.4, vs.groundSpeed * 0.07);
      fx.lookX += (fwdX * la - fx.lookX) * k(4);
      fx.lookZ += (fwdZ * la - fx.lookZ) * k(4);
      fx.lookY += (0.72 - fx.lookY) * k(6);
      fx.lag = reduced ? 0 : 0.05;
    },
  };
  player.mover = mover;

  const cycleScooterMode = (): void => {
    const hyperOk = blackMarketHyper || (streetRace?.hasHyperUnlocked() ?? false) || (streetRace?.phase !== 'idle');
    vs.scooterMode = nextScooterMode(vs.scooterMode, hyperOk);
    const tier: 0 | 1 | 2 = vs.scooterMode === 'eco' ? 0 : vs.scooterMode === 'sport' ? 1 : 2;
    sounds.modeBeep(tier);
  };

  // ---- Pre-race Electric vs V8 Scooter Picker Modal
  let pickerOpen = false;
  const raceModal = document.createElement('div');
  raceModal.style.cssText = 'position:fixed;inset:0;z-index:46;display:none;align-items:center;justify-content:center;background:rgba(8,10,18,0.72);backdrop-filter:blur(6px);font-family:system-ui,-apple-system,sans-serif;color:#eef2f7;';
  document.body.appendChild(raceModal);

  const closeRacePicker = (): void => {
    if (!pickerOpen) return;
    pickerOpen = false;
    raceModal.style.display = 'none';
    game.input.enabled = true;
  };

  /** Put the player on the grid and start the race (solo: slot 0 against 5 AI rivals, 3 s countdown). */
  const beginRace = (engine: ScooterEngine, opts: { slot?: number; humans?: number; countdown?: number } = {}): boolean => {
    if (!exterior() || game.state.zone !== 'ucla' || !streetRace) return false;
    const grid = streetRace.start(engine, opts);
    if (opts.slot !== undefined) game.teleport(grid.x, grid.z); // multiplayer: onto your own slot (an explicit teleport for the server)
    startRide('scooter', engine === 'v8' ? 2 : 0, grid.x, grid.z, grid.yaw, engine);
    vs.scooterMode = 'hyper';
    const firstCp = streetRace.nextCheckpoint();
    if (firstCp) game.setWaypoint({ x: firstCp.pos[0], z: firstCp.pos[1], label: firstCp.name, zone: 'ucla' });
    const label = engine === 'v8'
      ? 'V8 6-Speed Scooter (Shift to upshift, Z to downshift)'
      : 'Electric Racing Scooter (25 m/s)';
    const n = streetRace.racerCount();
    toast(`Hedrick Grand Prix (${n} racers)! Riding ${label}. Hit boost pads & ? item boxes (Q to use)!`, 4200);
    return true;
  };

  // ---- Multiplayer join-in (server 'hedrick-race' lobby: shared/quests/hedrickRace.ts, mount/raceJoin.ts)
  //   host:   picks the engine -> lobby:create -> everybody else gets hr:invite (10 s, press Y / tap Join)
  //   grid:   when the window closes the server fixes the slots (join order) and GO (startAt, server clock);
  //           every racer is put on their slot on the host's engine and counts down to the same instant
  //   finish: each racer sends hr:finish (ms after GO); the server ranks the humans and sends the result.
  //   Offline (or no answer from the server) the host simply races the AI as before.
  interface NetRace {
    lobbyId: string | null;   // null until the server confirms the host's lobby:create
    host: boolean;
    engine: ScooterEngine;
    sentAt: number;           // performance.now() of the create / join request
    confirmed: boolean;
    state: HedrickRaceState | null;
    gridDone: boolean;
    finishSent: boolean;
  }
  let netRace: NetRace | null = null;
  let invite: { lobbyId: string; hostName: string; engine: RaceEngine; hostZone: ZoneId; closesAt: number } | null = null;
  const NET_ANSWER_MS = 3000;
  const nameOf = (id: string): string => game.state.players.get(id)?.name ?? 'Racer';
  const srvNow = (): number => game.net.serverNow();

  const banner = new RaceBanner((id) => {
    if (id === 'join') joinInvite();
    else if (id === 'dismiss') { invite = null; banner.hide(); }
    else if (id === 'start-now') { if (netRace?.host) game.net.send({ t: 'lobby:start' }); }
    else if (id === 'leave') { leaveNetRace(); banner.hide(); toast('Left the Grand Prix.', 1800); }
    else if (id === 'close') banner.hide();
  });

  const leaveNetRace = (): void => {
    const nr = netRace;
    if (!nr) return;
    netRace = null;
    if (nr.lobbyId !== null) game.net.send({ t: 'lobby:leave' });
    if (banner.mode === 'gather') banner.hide();
  };

  /** Get to the Hedrick start line from wherever the player is (another zone, indoors). False when that is not possible. */
  const bringToHedrick = async (slot: number): Promise<boolean> => {
    const g = hedrickGridSlot(slot);
    try {
      if (game.state.zone !== 'ucla') {
        game.net.markTeleport(4000);
        await game.setZone('ucla', { x: g.x, z: g.z });
      } else if (game.state.interior || game.state.room || !exterior()) {
        if (game.leaveInterior?.() !== true || !exterior()) return false;
        game.teleport(g.x, g.z);
      } else if (!activeKind && Math.hypot(player.position.x - g.x, player.position.z - g.z) > 30) {
        game.teleport(g.x, g.z);
      }
    } catch {
      return false;
    }
    return game.state.zone === 'ucla' && !!exterior();
  };

  const startHedrickRace = (engine: ScooterEngine = 'electric'): void => {
    closeRacePicker();
    if (!exterior() || game.state.zone !== 'ucla' || !streetRace || netRace) return;
    if (invite && secondsLeft(invite.closesAt, srvNow()) > 0) { joinInvite(); return; } // somebody's race is gathering: join it
    if (game.net.online && game.state.playerId) {
      netRace = { lobbyId: null, host: true, engine, sentAt: performance.now(), confirmed: false, state: null, gridDone: false, finishSent: false };
      game.net.send({ t: 'lobby:create', activity: 'hedrick-race', engine });
      banner.show('gather', 'Setting up your Grand Prix...', `${ENGINE_LABEL[engine]} scooters for everyone.`, []);
      return;
    }
    beginRace(engine);
  };

  const joinInvite = (): void => {
    const inv = invite;
    if (!inv || netRace || !game.net.online) return;
    if (secondsLeft(inv.closesAt, srvNow()) <= 0) { invite = null; banner.hide(); return; }
    if (streetRace && streetRace.phase !== 'idle') return;
    invite = null;
    netRace = { lobbyId: inv.lobbyId, host: false, engine: inv.engine, sentAt: performance.now(), confirmed: false, state: null, gridDone: false, finishSent: false };
    game.net.send({ t: 'lobby:join', lobbyId: inv.lobbyId });
    banner.show('gather', `Joining ${inv.hostName}'s Grand Prix...`, '', []);
  };

  /** The grid formed: everybody onto their slot on the host's engine; the countdown runs to GO on the server clock. */
  const applyGrid = (nr: NetRace, st: HedrickRaceState): void => {
    const me = game.state.playerId;
    const mine = st.players.find((p) => p.id === me);
    if (!mine || mine.slot < 0) return;
    nr.gridDone = true;
    banner.hide();
    invite = null;
    const humans = st.players.length;
    const go = (): void => {
      if (netRace !== nr) return;
      if (!beginRace(st.config.engine, { slot: mine.slot, humans, countdown: (st.startAt - srvNow()) / 1000 })) {
        toast('Could not get you onto the Grand Prix grid.', 3000);
        leaveNetRace();
      }
    };
    if (game.state.zone === 'ucla' && exterior() && !game.state.interior) { go(); return; }
    void bringToHedrick(mine.slot).then((ok) => { if (ok) go(); else if (netRace === nr) { toast('Could not get you to the start line in time.', 3000); leaveNetRace(); } });
  };

  const showResults = (st: HedrickRaceState): void => {
    const ranking = st.ranking ?? [];
    const me = game.state.playerId;
    const i = ranking.findIndex((r) => r.id === me);
    const title = ranking.length <= 1
      ? 'Grand Prix over'
      : i === 0 ? 'You won the Grand Prix!' : i > 0 && ranking[i]!.ms !== null ? `Grand Prix: you finished #${i + 1} of ${ranking.length} riders` : 'Grand Prix over';
    banner.show('result', title, resultsLine(ranking, nameOf, me), [{ id: 'close', label: 'OK' }], 12_000);
    if (i === 0 && ranking.length > 1) sounds.modeBeep(2);
  };

  const onRaceFrame = (raw: unknown): void => {
    const me = game.state.playerId;
    if (isLobbyCleared(raw)) {
      // out of the lobby: after the result (normal) or because it was called off
      const nr = netRace;
      if (!nr) return;
      if (nr.state?.phase === 'ended') { netRace = null; return; }
      if (!nr.confirmed) return; // the answer to a refused join / create comes as quest:error
      netRace = null;
      if (!nr.gridDone) { banner.hide(); toast('The Grand Prix was called off.', 2600); }
      return;
    }
    if (typeof raw === 'object' && raw !== null && (raw as { t?: unknown }).t === 'quest:error') {
      const nr = netRace;
      if (nr && !nr.confirmed) {
        netRace = null;
        banner.hide();
        if (nr.host) beginRace(nr.engine); // the server said no (cooldown, another race gathering ...): race the AI right here
      }
      return;
    }
    if (!saneRaceFrame(raw)) return;
    const msg = raw;
    switch (msg.t) {
      case 'hr:invite': {
        if (msg.hostId === me || netRace || (streetRace && streetRace.phase !== 'idle')) return;
        invite = { lobbyId: msg.lobbyId, hostName: msg.hostName, engine: msg.engine, hostZone: msg.hostZone, closesAt: msg.closesAt };
        sounds.modeBeep(1);
        refreshBanner();
        return;
      }
      case 'hr:invite-end':
        if (invite?.lobbyId === msg.lobbyId) { invite = null; if (banner.mode === 'invite') banner.hide(); }
        return;
      case 'hr:state': {
        const nr = netRace;
        // a race we gave up on (no answer in time) that the server set up after all: leave it, it would only wait for us
        if (!nr) { if (msg.state.phase !== 'ended' && msg.state.players.some((p) => p.id === me && !p.left)) game.net.send({ t: 'lobby:leave' }); return; }
        if (nr.lobbyId === null && nr.host && msg.state.hostId === me) nr.lobbyId = msg.lobbyId;
        if (nr.lobbyId !== msg.lobbyId) return;
        if (!nr.confirmed) {
          nr.confirmed = true;
          const idx = msg.state.players.findIndex((p) => p.id === me);
          if (!nr.host && idx >= 0 && msg.state.phase === 'lobby') {
            toast('Joined the Grand Prix! Heading to the Hedrick start line.', 2600);
            void bringToHedrick(idx); // load / walk out now, during the window, so the grid finds you ready
          }
        }
        nr.state = msg.state;
        if (msg.state.phase === 'racing' && !nr.gridDone) applyGrid(nr, msg.state);
        if (msg.state.phase === 'ended') {
          if (streetRace && streetRace.phase !== 'idle') { streetRace.cancel(); game.setWaypoint(null); pickupsSynced = false; }
          showResults(msg.state);
        }
        return;
      }
      case 'hr:event': {
        const nr = netRace;
        if (!nr || nr.lobbyId !== msg.lobbyId) return;
        const ev = msg.event;
        if (ev.t === 'joined' && ev.id !== me && nr.state?.phase !== 'racing') sounds.modeBeep(0);
        else if (ev.t === 'finished' && ev.id !== me) toast(`${nameOf(ev.id)} crossed the line (${(ev.ms / 1000).toFixed(1)} s)`, 2400);
        else if (ev.t === 'rejected' && ev.id === me) toast(`Grand Prix: ${ev.reason}`, 2600);
        return;
      }
    }
  };
  game.bus.on('quest:server', ({ msg }) => onRaceFrame(msg));
  game.bus.on('net:status', ({ status }) => {
    if (status === 'online') return;
    // the server forgets our lobby with the connection: a gathering race is off, a running one goes on against the AI
    invite = null;
    if (banner.mode !== 'result') banner.hide();
    const nr = netRace;
    netRace = null;
    if (nr && nr.host && !nr.confirmed) beginRace(nr.engine);
  });

  /** Per frame: banner countdowns, the server-clock countdown to GO, the other racers' progress, answer timeouts. */
  const stepNetRace = (): void => {
    const nr = netRace;
    if (nr && !nr.confirmed && performance.now() - nr.sentAt > NET_ANSWER_MS) {
      netRace = null;
      banner.hide();
      if (nr.host) beginRace(nr.engine); // no answer: race the AI as before
    }
    if (nr && nr.state && streetRace && streetRace.phase !== 'idle' && nr.state.phase === 'racing') {
      streetRace.setCountdown((nr.state.startAt - srvNow()) / 1000);
      const me = game.state.playerId;
      const list: Array<{ id: string; x: number; z: number; finished: boolean }> = [];
      for (const p of nr.state.players) {
        if (p.id === me || p.left) continue;
        const ps = game.state.players.get(p.id);
        if (!ps || ps.zone !== 'ucla' || ps.interior) continue;
        list.push({ id: p.id, x: ps.p[0], z: ps.p[2], finished: p.finishMs !== null });
      }
      streetRace.setRemoteRacers(list);
    }
    refreshBanner();
  };

  const refreshBanner = (): void => {
    const now = srvNow();
    if (invite && !netRace) {
      const secs = secondsLeft(invite.closesAt, now);
      if (secs <= 0) { invite = null; if (banner.mode === 'invite') banner.hide(); return; }
      if (banner.mode === 'result') return;
      banner.show('invite', inviteLine(invite.hostName, secs), inviteNote(invite.engine, game.state.zone, !!game.state.interior),
        [{ id: 'join', label: 'Join (Y)', primary: true }, { id: 'dismiss', label: 'Not now' }]);
      return;
    }
    const st = netRace?.state;
    if (netRace && st && st.phase === 'lobby') {
      const secs = secondsLeft(st.joinClosesAt, now);
      const others = st.players.filter((p) => p.id !== game.state.playerId).map((p) => nameOf(p.id));
      const note = others.length ? `Racing with ${others.slice(0, 4).join(', ')}. ${ENGINE_LABEL[st.config.engine]} scooters, AI rivals fill the grid to 6.` : `${ENGINE_LABEL[st.config.engine]} scooters. AI rivals fill the grid to 6.`;
      const buttons = netRace.host ? [{ id: 'start-now', label: 'Start now', primary: true }, { id: 'leave', label: 'Cancel' }] : [{ id: 'leave', label: 'Leave' }];
      banner.show('gather', gatherLine(st.players.length, secs, netRace.host), note, buttons);
    }
  };

  const openRacePicker = (): void => {
    if (pickerOpen) return;
    pickerOpen = true;
    game.input.enabled = false;
    raceModal.innerHTML = `<div style="width:min(470px,92vw);border-radius:16px;background:#111422;border:1px solid rgba(240,56,255,0.45);box-shadow:0 22px 60px rgba(0,0,0,0.68);padding:20px 22px;">
      <div style="font-size:19px;font-weight:900;color:#00e5ff;letter-spacing:0.3px;">HEDRICK GRAND PRIX (6 RACERS)</div>
      <div style="font-size:12.5px;color:#aeb7c6;margin:4px 0 14px;">Choose your scooter for the Hill circuit. Hit green boost pads & spinning ? item boxes (press Q to use items)!</div>
      <div style="display:flex;flex-direction:column;gap:10px;">
        <button data-engine="electric" style="text-align:left;padding:12px 14px;border-radius:11px;background:rgba(0,229,255,0.12);border:1px solid rgba(0,229,255,0.45);color:#fff;cursor:pointer;">
          <div style="font-weight:800;font-size:15px;color:#38e8ff;">Electric Racing Scooter (25 m/s)</div>
          <div style="font-size:12px;color:#c3cddb;margin-top:2px;">Quicker launch off the line, smooth single-speed drive through corners.</div>
        </button>
        <button data-engine="v8" style="text-align:left;padding:12px 14px;border-radius:11px;background:rgba(255,107,26,0.14);border:1px solid rgba(255,107,26,0.5);color:#fff;cursor:pointer;">
          <div style="font-weight:800;font-size:15px;color:#ff8a3d;">V8 6-Speed Manual Scooter (31.5 m/s)</div>
          <div style="font-size:12px;color:#c3cddb;margin-top:2px;">Loud V8 rumble, slower launch, higher top speed! <b>Shift</b> upshift / <b>Z</b> downshift. Dont shift too early or it bogs! 6th is tall overdrive.</div>
        </button>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:14px;">
        <button data-close="1" style="padding:7px 14px;border-radius:8px;background:rgba(255,255,255,0.1);color:#fff;border:1px solid rgba(255,255,255,0.16);cursor:pointer;font-weight:600;">Cancel (Esc)</button>
      </div>
    </div>`;
    raceModal.style.display = 'flex';
  };

  raceModal.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement | null)?.closest('[data-engine],[data-close]') as HTMLElement | null;
    if (!t) { if (e.target === raceModal) closeRacePicker(); return; }
    if (t.dataset.close) { closeRacePicker(); return; }
    const eng = t.dataset.engine as ScooterEngine | undefined;
    if (eng === 'electric' || eng === 'v8') startHedrickRace(eng);
  });

  // ---- Keyboard controls for Bike (tap Shift to pedal, F bell) & Scooter (V mode, Shift V8 upshift, Q item, F horn)
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && pickerOpen) { closeRacePicker(); e.preventDefault(); return; }
    if (e.repeat || isTyping(e.target) || !s.started || !game.input.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === RACE_JOIN_CODE && invite && !netRace) { joinInvite(); e.preventDefault(); return; } // Y: join the Grand Prix
    if (!activeKind) return;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      if (activeKind === 'bike') {
        pedalTapQueued = true;
        sounds.pedalClick();
      } else if (activeKind === 'scooter') {
        if (vs.engineType === 'v8') {
          const res = upshiftV8(vs);
          if (res !== 'max') {
            sounds.v8Shift(res === 'clean');
            if (res === 'early') {
              toast(`Shifted too early into G${vs.gear}! Engine bogging (press Z to downshift)`, 1500);
            }
          }
        } else {
          cycleScooterMode();
        }
      }
    } else if (e.code === 'KeyZ' && activeKind === 'scooter' && vs.engineType === 'v8') {
      if (downshiftV8(vs)) sounds.v8Shift(false);
      e.preventDefault();
    } else if (e.code === 'KeyQ' && activeKind === 'scooter' && streetRace && streetRace.phase === 'racing') {
      const used = streetRace.useItem(vs.x, vs.z, vs.yaw);
      if (used === 'mushroom') {
        vs.boostT = Math.max(vs.boostT, 2.0);
        sounds.boostPad();
        dust.puff(vs.x, vs.y + 0.2, vs.z, 9, 1.8);
        toast('TURBO MUSHROOM BOOST!', 1600);
      } else if (used === 'star') {
        vs.boostT = Math.max(vs.boostT, 3.6);
        sounds.boostPad();
        dust.puff(vs.x, vs.y + 0.2, vs.z, 12, 2.0);
        toast('STAR POWER BOOST!', 1800);
      } else if (used === 'banana') {
        sounds.modeBeep(1);
        toast('Dropped a Banana Peel trap behind you!', 1600);
      }
      e.preventDefault();
    } else if (e.code === 'KeyF') {
      if (activeKind === 'bike') sounds.bikeBell();
      else sounds.scooterHorn();
      e.preventDefault();
    }
  });

  // ---- Pickup interactions (bike racks from bike.json + parked e-scooter hubs + Hedrick Pink-Slip Ring)
  const syncPickups = (): void => {
    const ext = exterior();
    const inRace = !!streetRace && streetRace.phase !== 'idle';
    const want = !!ext && !inRace && !mountService(ctx)?.riding();
    const key = want ? (activeKind ? 'riding' : 'foot') : 'off';
    if ((key === 'off') === !pickupsSynced && !(want && activeKind && pickupsSynced)) {
      if (pickupsSynced && want && !activeKind) return;
    }
    pickupsSynced = want;
    game.interactions.removeByOwner(PICKUP_OWNER);
    if (!want) return;
    const zone = game.state.zone;
    if (zone === 'ucla' && streetRace) {
      const slips = streetRace.progress.slips;
      game.interactions.add({
        id: 'hedrick:pink-slip-race',
        kind: 'hedrickRace',
        owner: PICKUP_OWNER,
        x: HEDRICK_RACE_START[0],
        z: HEDRICK_RACE_START[1],
        radius: 6.0,
        prompt: slips > 0 ? `Hedrick Grand Prix (Electric / V8, ${slips} wins)` : 'Hedrick Grand Prix (Electric / V8 Scooter Race)',
      });
    }
    if (activeKind) return;
    const bikeSvc = ctx.services.get('bikeScenery') as BikeSceneryService | undefined;
    for (const sp of bikeSvc?.bikeSpots(zone) ?? []) {
      game.interactions.add({
        id: `bike:${sp.id}`,
        kind: 'rideBike',
        owner: PICKUP_OWNER,
        x: sp.x,
        z: sp.z,
        radius: 3.0,
        prompt: 'Ride bicycle',
        data: sp,
      });
    }
    if (zone === 'ucla' && parkedScooters) {
      for (const sp of parkedScooters.spots) {
        game.interactions.add({
          id: `scooter:${sp.id}`,
          kind: 'rideScooter',
          owner: PICKUP_OWNER,
          x: sp.x,
          z: sp.z,
          radius: 2.6,
          prompt: 'Ride e-scooter',
          data: sp,
        });
      }
    }
    for (const d of droppedVehicles) {
      const label = d.crashed ? `Get back on the ${d.kind === 'bike' ? 'bicycle' : 'scooter'}` : d.kind === 'bike'
        ? 'Ride parked bicycle'
        : d.engine === 'v8' ? 'Ride parked V8 scooter' : 'Ride parked scooter';
      game.interactions.add({
        id: `dropped:${d.id}`,
        kind: 'rideDropped',
        owner: PICKUP_OWNER,
        x: d.x,
        z: d.z,
        radius: d.crashed ? 4.5 : 2.8,
        prompt: label,
        data: d,
      });
    }
  };

  game.bus.on('interact', (ev) => {
    if (ev.handled) return;
    if (ev.target.kind === 'rideBike') {
      const d = ev.target.data as { x: number; z: number; variant: BikeVariant };
      const vi = Math.max(0, BIKE_VARIANTS.indexOf(d.variant));
      startRide('bike', vi, player.position.x, player.position.z);
      ev.handled = true;
    } else if (ev.target.kind === 'rideScooter') {
      const d = ev.target.data as { x: number; z: number; heading: number; variant: ScooterVariant };
      const vi = Math.max(0, SCOOTER_VARIANTS.indexOf(d.variant));
      startRide('scooter', vi, d.x, d.z, d.heading);
      ev.handled = true;
    } else if (ev.target.kind === 'rideDropped') {
      rideDropped(ev.target.data as DroppedVehicle);
      ev.handled = true;
    } else if (ev.target.kind === 'hijackNpcScooter') {
      const d = ev.target.data as { index: number; x: number; z: number; yaw: number; variantIdx: number };
      const knocked = npcScooters.knockOff(d.index);
      if (knocked) {
        sounds.knockdownBump();
        dust.puff(knocked.x, world.probe(knocked.x, knocked.z, player.position.y) + 0.3, knocked.z, 9, 1.6);
        startRide('scooter', knocked.variantIdx, knocked.x, knocked.z, knocked.yaw, 'electric');
        toast('Knocked the NPC off and took their scooter!', 2600);
        const heatSvc = ctx.services.get('campusHeat') as { reportOffense?(x: number, z: number, amount: number, label: string): void } | undefined;
        heatSvc?.reportOffense?.(knocked.x, knocked.z, 1.2, 'stealing an NPC scooter');
      }
      ev.handled = true;
    } else if (ev.target.kind === 'hedrickRace') {
      if (invite && !netRace) joinInvite(); // a race is gathering: E at the start line joins it
      else if (!netRace) openRacePicker();
      ev.handled = true;
    }
  });

  // ---- Scene lifecycle & parked e-scooter hubs
  const syncScene = (): void => {
    const sc = game.scenes.current;
    if (sc instanceof ExteriorScene) {
      sc.scene.add(fxGroup);
      if (game.state.zone === 'ucla' && !parkedScooters) {
        const w = ctx.world('ucla');
        parkedScooters = buildParkedScooters(
          (x, z) => w.groundAt(x, z, 'floor'),
          (p, r, y) => { sc.collider.resolveCircle(p, r, y); },
        );
      }
      if (game.state.zone === 'ucla' && !streetRace) {
        const w = ctx.world('ucla');
        streetRace = new HedrickStreetRace((x, z) => w.groundAt(x, z, 'street'), roadGraphFor(w.zone));
      }
      if (game.state.zone === 'ucla' && parkedScooters) sc.scene.add(parkedScooters.group);
      else parkedScooters?.group.removeFromParent();
      if (game.state.zone === 'ucla' && streetRace) sc.scene.add(streetRace.group);
      else streetRace?.group.removeFromParent();
      if (game.state.zone === 'ucla') sc.scene.add(npcScooters.group);
      else npcScooters.group.removeFromParent();
      if (!dirAdded && game.state.zone === 'ucla') {
        dirAdded = true;
        ctx.campus.addDirectoryEntries([{
          kind: 'place',
          category: 'Landmarks',
          badge: 'Race',
          id: 'landmark:hedrick-street-race',
          title: 'Hedrick Underground Scooter Racing',
          sub: 'The Hill (De Neve Dr) · 40 m/s Pink Slip Street Racing Ring',
          hay: 'hedrick underground scooter street racing pink slips hyper 40',
          buildingId: 'way/422876571',
          action: () => {
            game.setWaypoint({ x: HEDRICK_RACE_START[0], z: HEDRICK_RACE_START[1], label: 'Hedrick Underground Racing', zone: 'ucla' });
          },
        }]);
      }
    } else {
      dismount(true);
      fxGroup.removeFromParent();
      parkedScooters?.group.removeFromParent();
      streetRace?.group.removeFromParent();
      npcScooters.group.removeFromParent();
      game.interactions.removeByOwner(PICKUP_OWNER);
      pickupsSynced = false;
    }
  };
  game.bus.on('scene:changed', () => { pickupsSynced = false; syncScene(); });
  syncScene();

  // ---- Remote players on bikes & e-scooters
  const remotes = new Map<string, RemoteVehicle>();
  const updateRemotes = (dt: number): void => {
    for (const r of remotes.values()) r.seen = false;
    game.remotes.forEach((id, st: PlayerState, group, visible) => {
      const dec = decodeVehicle(st.m);
      if (!visible || !dec || dec.kind === 'bear' || st.interior || !exterior()) return;
      let r = remotes.get(id);
      if (!r || r.kind !== dec.kind || r.variant !== dec.variant) {
        if (r) { r.model.group.removeFromParent(); r.model.dispose(); }
        const model = dec.kind === 'bike'
          ? new BikeModel(BIKE_VARIANTS[dec.variant] ?? 'blue')
          : new ScooterModel(SCOOTER_VARIANTS[dec.variant] ?? 'ucla');
        r = {
          kind: dec.kind, variant: dec.variant, model,
          lastX: group.position.x, lastZ: group.position.z, lastYaw: group.rotation.y,
          speed: 0, steer: 0, pedalPhase: 0,
          base: new THREE.Vector3().copy(group.position), written: NaN, seen: true,
        };
        remotes.set(id, r);
        fxGroup.add(r.model.group);
      }
      r.seen = true;
      if (group.position.y !== r.written) r.base.copy(group.position);
      const base = r.base;
      const sp = dt > 0 ? Math.hypot(base.x - r.lastX, base.z - r.lastZ) / dt : 0;
      r.speed += (Math.min(25, sp) - r.speed) * (1 - Math.exp(-6 * dt));
      const dy = Math.atan2(Math.sin(group.rotation.y - r.lastYaw), Math.cos(group.rotation.y - r.lastYaw));
      const yr = dt > 0 ? dy / dt : 0;
      r.steer += (Math.max(-0.5, Math.min(0.5, yr * 0.25)) - r.steer) * (1 - Math.exp(-8 * dt));
      r.pedalPhase += r.speed * 0.85 * dt;
      r.lastX = base.x; r.lastZ = base.z; r.lastYaw = group.rotation.y;

      r.model.group.position.set(base.x, base.y, base.z);
      r.model.group.rotation.y = group.rotation.y;
      const lean = Math.max(-0.32, Math.min(0.32, -yr * r.speed * 0.03));
      r.model.update(dt, { speed: r.speed, steer: r.steer, lean, slope: 0, braking: false, pedalPhase: r.pedalPhase, mode: r.speed > 15.5 ? 'sport+' : r.speed > 10.5 ? 'sport' : 'eco', appear: 1 });

      const rig = findRig(group);
      if (r.kind === 'bike') {
        (r.model as BikeModel).saddleWorld(v3);
        group.position.set(v3.x, v3.y - RIDER_HIP + 0.08, v3.z);
        if (rig) {
          cue.speed = r.speed / BIKE.TOP_SPEED; cue.air = false; cue.skid = false; cue.lean = lean; cue.pedalPhase = r.pedalPhase;
          applyPose(rig, bikeRiderPose(ridePose, cue), 1);
        }
      } else {
        (r.model as ScooterModel).deckWorld(v3);
        group.position.set(v3.x, v3.y, v3.z);
        if (rig) {
          cue.speed = r.speed / SCOOTER.SPEED_SPORT_PLUS; cue.air = false; cue.skid = false; cue.lean = lean;
          applyPose(rig, scooterRiderPose(ridePose, cue), 1);
        }
      }
      r.written = group.position.y;
    });
    for (const [id, r] of remotes) {
      if (r.seen) continue;
      r.model.group.removeFromParent();
      r.model.dispose();
      remotes.delete(id);
    }
  };

  // ---- Per-frame update (registered after game starts so poses apply on top of base animations)
  const unStub = game.addSystem(() => { if (!s.started) return; unStub(); game.addSystem(frame); });
  /** Crashed rides slide along the ground (collision + ground following) until friction stops them. */
  const stepSliding = (dt: number): void => {
    const ext = exterior();
    for (const d of droppedVehicles) {
      const sl = d.slide;
      if (!sl) continue;
      const cdt = Math.min(0.05, dt);
      const sp = Math.hypot(sl.vx, sl.vz);
      if (sp < 0.25 || !ext) {
        d.slide = undefined;
        pickupsSynced = false; // the "Get back on" prompt moves to where it stopped
        continue;
      }
      const k = Math.max(0, sp - SLIDE_FRICTION * cdt) / sp;
      sl.vx *= k; sl.vz *= k;
      sl.spin *= Math.exp(-2.5 * cdt);
      const p = { x: d.x + sl.vx * cdt, z: d.z + sl.vz * cdt };
      if (ext.collider.resolveCircle(p, 0.4, d.y)) { sl.vx *= 0.4; sl.vz *= 0.4; }
      d.x = p.x; d.z = p.z;
      d.y = world.probe(d.x, d.z, d.y + 0.5);
      d.yaw += sl.spin * cdt;
      d.model.group.position.set(d.x, d.y, d.z);
      d.model.group.rotation.y = d.yaw;
    }
  };

  function frame(dt: number): void {
    stepSliding(dt);
    syncPickups();
    dust.update(dt);
    knockCooldown = Math.max(0, knockCooldown - dt);
    stepNetRace(); // Grand Prix banners, the countdown to GO, the other racers (also while tumbling after a crash)

    if (wipeout) {
      const av = player.avatar.group;
      av.position.set(wipeout.x, wipeout.y + (wipeout.landed ? 0.16 : 0.45), wipeout.z);
      av.rotation.y = wipeout.yaw;
      av.rotation.x = wipeout.landed ? -1.45 : -wipeout.spin;
      hud.style.display = 'none';
      updateRemotes(dt);
      return;
    }
    if (activeKind && activeModel) {
      // Auto-dismount if entering bus, grapple, sit, emote, or on-foot minigame
      const tr = traversalService(ctx)?.state();
      const onLine = (game.input.grappleHeld && game.input.enabled) || (!!tr && tr.active && tr.attached);
      const soc = socialService(ctx)?.system;
      const posed = (!!soc?.sit.phase && soc.sit.phase !== 'standing') || !!soc?.emote.active;
      const inMinigame = !!minigamesService(ctx)?.active();
      if (!exterior() || player.forcedAnim === 'bus' || onLine || posed || inMinigame) {
        dismount(true);
      } else {
        s.m = encodeVehicle(activeKind, activeVariant);
        activeModel.group.position.set(vs.x, vs.y, vs.z);
        activeModel.group.rotation.y = vs.yaw;
        activeModel.update(dt, {
          speed: vs.groundSpeed,
          steer: vs.steer,
          lean: vs.lean,
          slope: vs.slope,
          braking: vs.braking,
          pedalPhase: vs.pedalPhase,
          mode: vs.scooterMode,
          appear: 1,
        });

        const av = player.avatar.group;
        const rig = findRig(av);
        if (activeKind === 'bike') {
          (activeModel as BikeModel).saddleWorld(v3);
          av.position.set(v3.x, v3.y - RIDER_HIP + 0.08, v3.z);
          av.rotation.y = vs.yaw;
          if (rig) {
            cue.speed = vs.groundSpeed / BIKE.TOP_SPEED;
            cue.air = !vs.grounded;
            cue.skid = vs.braking;
            cue.lean = vs.lean;
            cue.pedalPhase = vs.pedalPhase;
            applyPose(rig, bikeRiderPose(ridePose, cue), 1);
            riderPosed = true;
          }
          hud.style.display = 'flex';
          hud.innerHTML = `<span style="color:#7dd3fc">BICYCLE</span><span>${vs.groundSpeed.toFixed(1)} m/s</span><span style="opacity:.75">Tap Shift to pedal | F Bell | C Dismount</span>`;
        } else {
          (activeModel as ScooterModel).deckWorld(v3);
          av.position.set(v3.x, v3.y, v3.z);
          av.rotation.y = vs.yaw;
          if (rig) {
            cue.speed = vs.groundSpeed / SCOOTER.SPEED_SPORT_PLUS;
            cue.air = !vs.grounded;
            cue.skid = vs.braking;
            cue.lean = vs.lean;
            applyPose(rig, scooterRiderPose(ridePose, cue), 1);
            riderPosed = true;
          }
          const modeColor = vs.engineType === 'v8' ? '#ff8a3d' : vs.scooterMode === 'hyper' ? '#f038ff' : vs.scooterMode === 'sport+' ? '#ff5c5c' : vs.scooterMode === 'sport' ? '#ffd100' : '#38bdf8';
          const modeLabel = vs.engineType === 'v8' ? `V8 G${vs.gear}` : vs.scooterMode.toUpperCase();
          const top = vs.engineType === 'v8' ? SCOOTER.V8_GEARS[vs.gear - 1]! : scooterTopSpeed(vs.scooterMode);
          const rpmPct = Math.round(vs.rpm * 100);
          const rpmColor = vs.rpm >= 0.78 ? '#39ff7a' : '#ff8a3d';
          const v8Gauge = vs.engineType === 'v8'
            ? `<span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:56px;height:7px;border-radius:4px;background:rgba(255,255,255,0.16);overflow:hidden;display:inline-block;"><span style="display:block;height:100%;width:${rpmPct}%;background:${rpmColor};"></span></span><span style="opacity:.8">Shift Up / Z Down</span></span>`
            : '';
          sounds.setV8Rumble(vs.engineType === 'v8', vs.rpm, vs.gear, vs.groundSpeed > 0.3 && !vs.braking);
          drawRaceRadar();
          hud.style.display = 'flex';
          if (streetRace && streetRace.phase === 'countdown') {
            hud.innerHTML = `<span style="color:#00e5ff;font-weight:800">HEDRICK GRAND PRIX</span><span style="color:#ffd100;font-size:15px">STARTING IN ${Math.max(1, Math.ceil(streetRace.countdown))}...</span><span style="opacity:.75">${streetRace.racerCount()} Racers</span>`;
          } else if (streetRace && streetRace.phase === 'racing') {
            const p = streetRace.playerPlace();
            const suf = p === 1 ? 'st' : p === 2 ? 'nd' : p === 3 ? 'rd' : 'th';
            const itemTxt = streetRace.heldItem
              ? `<span style="color:#ffe135;font-weight:800">[Q] ${streetRace.heldItem === 'mushroom' ? 'Turbo Boost' : streetRace.heldItem === 'banana' ? 'Banana Trap' : 'Star Boost'}</span>`
              : '';
            hud.innerHTML = `<span style="color:#ffd100;font-weight:800">${p}${suf}/${streetRace.racerCount()}</span><span>CP ${streetRace.cpIndex}/11</span>${itemTxt}<span style="color:${modeColor};font-weight:800">${modeLabel} ${vs.groundSpeed.toFixed(1)} m/s</span>${v8Gauge}`;
          } else {
            const slipTxt = streetRace && streetRace.progress.slips > 0 ? ` | Wins: ${streetRace.progress.slips}` : '';
            const hint = vs.engineType === 'v8'
              ? `${v8Gauge} | F Horn | C Dismount`
              : `<span style="opacity:.8">Press Shift to switch mode (Eco / Sport / Sport+) | F Horn | C Dismount${slipTxt}</span>`;
            hud.innerHTML = `<span style="color:${modeColor};font-weight:800">${modeLabel} (${top} m/s)</span><span>${vs.groundSpeed.toFixed(1)} m/s</span>${hint}`;
          }
        }

        // Step Hedrick Grand Prix if active
        if (streetRace && streetRace.phase !== 'idle') {
          const fin = streetRace.update(
            dt,
            vs.x,
            vs.z,
            (tier) => sounds.modeBeep(tier),
            (_idx, _tot, name) => {
              const next = streetRace?.nextCheckpoint();
              if (next) game.setWaypoint({ x: next.pos[0], z: next.pos[1], label: name, zone: 'ucla' });
            },
            () => {
              vs.boostT = Math.max(vs.boostT, 1.6);
              sounds.boostPad();
              dust.puff(vs.x, vs.y + 0.2, vs.z, 8, 1.6);
            },
            (item) => {
              sounds.itemBox();
              const nm = item === 'mushroom' ? 'Turbo Mushroom' : item === 'banana' ? 'Banana Peel Trap' : 'Star Boost';
              toast(`Picked up ${nm}! Press Q to use!`, 2200);
            },
          );
          if (fin && netRace?.state?.phase === 'racing') {
            // multiplayer: the server ranks the humans by the time after GO on its own clock
            if (fin.crossed && !netRace.finishSent) {
              netRace.finishSent = true;
              game.net.send({ t: 'hr:finish', ms: Math.max(0, Math.round(srvNow() - netRace.state.startAt)) });
            } else if (!fin.crossed) {
              leaveNetRace();
            }
          }
          if (fin) {
            game.setWaypoint(null);
            if (fin.won) {
              sounds.modeBeep(2);
              toast(`1st PLACE! Won the Hedrick Grand Prix in ${fin.time.toFixed(1)}s! 25 m/s HYPER mode permanently unlocked (${fin.slips} wins)!`, 6000);
            } else {
              toast(`Finished #${fin.place} of ${fin.totalRacers} (${fin.time.toFixed(1)}s). Head back to Hedrick for a rematch!`, 4200);
            }
            if (netRace?.finishSent) toast('Waiting for the other riders to finish...', 3000);
            pickupsSynced = false;
          }
        }

        // Pedestrian knockdowns when riding fast!
        if (vs.groundSpeed >= KNOCKDOWN_MIN_SPEED && knockCooldown <= 0) {
          const ambHits = ambientService(ctx)?.knockdown(vs.x, vs.z, vs.vx, vs.vz, 1.25) ?? 0;
          const lifeSvc = ctx.services.get('campusLifeKnockdown') as { knockdown(x: number, z: number, vx: number, vz: number, r?: number): number } | undefined;
          const lifeHits = lifeSvc?.knockdown(vs.x, vs.z, vs.vx, vs.vz, 1.25) ?? 0;
          const totalHits = ambHits + lifeHits;
          if (totalHits > 0) {
            knockCooldown = 0.16;
            sounds.knockdownBump();
            dust.puff(vs.x, vs.y + 0.3, vs.z, 7, 1.6);
            vs.vx *= 0.86; vs.vz *= 0.86; vs.groundSpeed *= 0.86;
            if (activeKind === 'scooter') {
              const cRes = registerComboHits(combo, totalHits);
              const bmSvc = ctx.services.get('blackMarket') as { addBucks?(n: number): number } | undefined;
              bmSvc?.addBucks?.(cRes.earned);
              sounds.modeBeep(Math.min(2, cRes.count - 1) as 0 | 1 | 2);
            }
            (ctx.services.get('campusHeat') as { reportOffense?(x: number, z: number, amount: number, label: string): void } | undefined)
              ?.reportOffense?.(vs.x, vs.z, 0.6, 'bowling over a pedestrian');
          }
        }
      }
    } else {
      if (hud.style.display !== 'none') hud.style.display = 'none';
      // Thrown off mid-race: the rivals keep racing while you tumble (you're put back on when it ends)
      if (streetRace && streetRace.phase === 'racing' && recover?.race) {
        streetRace.update(dt, player.position.x, player.position.z, () => {}, () => {});
      }
    }

    // Tick 5-second pedestrian knockdown combo timer & banner
    stepCombo(combo, dt);
    refreshComboHud();

    // Step ambient NPC Eco-scooter riders & moving BruinBus collisions around UCLA
    const ext = exterior();
    if (busHitCooldown > 0) busHitCooldown = Math.max(0, busHitCooldown - dt);
    if (ext && game.state.zone === 'ucla' && !wipeout && busHitCooldown <= 0 && player.forcedAnim !== 'bus') {
      const buses = ambientService(ctx)?.buses();
      if (buses && buses.length > 0) {
        const hit = checkBusHit(player.position.x, player.position.y, player.position.z, buses);
        if (hit) {
          busHitCooldown = 2.6;
          if (mountService(ctx)?.riding()) mountService(ctx)?.toggle();
          if (activeKind) dismount(true, true);
          const lx = player.position.x, ly = player.position.y + 0.45, lz = player.position.z;
          dust.puff(lx, ly, lz, 14, 2.4);
          sounds.scooterHorn();
          sounds.knockdownBump();
          wipeout = { x: lx, y: ly, z: lz, vx: hit.vx, vy: hit.vy, vz: hit.vz, yaw: player.yaw, spin: 0, t: 0, landed: false };
          toast('BOOM! You got hit by the BruinBus and went flying!', 3000);
        }
      }
    }
    if (ext && game.state.zone === 'ucla') {
      const ambLife = ambientService(ctx)?.life('ucla');
      const w = ctx.worlds.get('ucla');
      const gAt = (x: number, z: number): number => (w ? w.groundAt(x, z, 'street') : world.probe(x, z, player.position.y));
      const npcRes = npcScooters.update(dt, ambLife?.walk.graph ?? null, player.position.x, player.position.z, gAt);
      if (npcRes.horn) sounds.scooterHorn();
      if (npcRes.hit) {
        const hit = npcRes.hit;
        sounds.knockdownBump();
        dust.puff(hit.x, gAt(hit.x, hit.z) + 0.35, hit.z, 8, 1.5);
        const knocked = npcScooters.knockOff(hit.riderIdx);
        if (knocked) {
          spawnDroppedScooter(knocked.variantIdx, knocked.x, knocked.z, knocked.yaw, 'electric', true);
          const heatSvc = ctx.services.get('campusHeat') as { reportOffense?(x: number, z: number, amount: number, label: string): void } | undefined;
          heatSvc?.reportOffense?.(knocked.x, knocked.z, 1.1, 'knocking an NPC off their scooter');
        }
        if (activeKind) {
          vs.vx = vs.vx * 0.72 + hit.nx * 2.2;
          vs.vz = vs.vz * 0.72 + hit.nz * 2.2;
          vs.groundSpeed = Math.hypot(vs.vx, vs.vz);
          toast('Knocked an NPC off their scooter!', 2200);
        } else if (!mountService(ctx)?.riding()) {
          toast('Knocked the NPC off their scooter! Press E to take it!', 2600);
        }
      }
      // On-foot dynamic "Yoink NPC scooter" E prompt when close to a passing NPC scooter
      const nearNpc = !activeKind && !mountService(ctx)?.riding()
        ? npcScooters.nearestRider(player.position.x, player.position.z, 3.2)
        : null;
      game.interactions.removeByOwner('vehicles:npcHijack');
      if (nearNpc) {
        game.interactions.add({
          id: `npc-hijack:${nearNpc.index}`,
          kind: 'hijackNpcScooter',
          owner: 'vehicles:npcHijack',
          x: nearNpc.x,
          z: nearNpc.z,
          radius: 3.4,
          prompt: 'Knock NPC off & take scooter',
          data: nearNpc,
        });
      }
    }

    updateRemotes(dt);
  }

  const service: VehiclesService = {
    riding: () => activeKind !== null,
    kind: () => activeKind,
    scooterMode: () => vs.scooterMode,
    dismount: () => dismount(false),
    unlockHyper: () => { blackMarketHyper = true; },
    rideHyperScooter: (x: number, z: number, yaw?: number) => {
      blackMarketHyper = true;
      startRide('scooter', 2, x, z, yaw);
      vs.scooterMode = 'hyper';
    },
  };
  ctx.services.set('vehicles', service);

  Object.assign(ctx.testApi, {
    vehicles: {
      riding: () => activeKind,
      speed: () => (activeKind ? vs.groundSpeed : 0),
      scooterMode: () => vs.scooterMode,
      rideScooter: (mode: ScooterMode = 'sport') => {
        startRide('scooter', 0, player.position.x, player.position.z);
        vs.scooterMode = mode;
      },
      rideBike: (variant: BikeVariant = 'blue') => {
        startRide('bike', Math.max(0, BIKE_VARIANTS.indexOf(variant)), player.position.x, player.position.z);
      },
      /** Solo race against the AI right away (no server round trip). */
      startHedrickRace: (engine: ScooterEngine = 'electric') => { closeRacePicker(); beginRace(engine); },
      /** What picking an engine at Hedrick does: a multiplayer Grand Prix when online (others get the invitation). */
      startGrandPrix: startHedrickRace,
      /** Join the open Grand Prix invitation (like pressing Y). */
      joinGrandPrix: () => { joinInvite(); return netRace !== null; },
      grandPrix: () => ({
        invite: invite ? { ...invite, secondsLeft: secondsLeft(invite.closesAt, srvNow()) } : null,
        net: netRace ? { lobbyId: netRace.lobbyId, host: netRace.host, confirmed: netRace.confirmed, gridDone: netRace.gridDone, finishSent: netRace.finishSent, phase: netRace.state?.phase ?? null, startAt: netRace.state?.startAt ?? null, players: netRace.state?.players.map((p) => ({ ...p })) ?? [] } : null,
        race: streetRace ? { phase: streetRace.phase, countdown: streetRace.countdown, place: streetRace.phase === 'racing' ? streetRace.playerPlace() : null, racers: streetRace.racerCount() } : null,
        banner: banner.mode ? banner.el.textContent : null,
        serverNow: srvNow(),
      }),
      pinkSlips: () => streetRace?.progress.slips ?? 0,
      npcScooters: () => npcScooters.snapshot(),
      dismount: () => dismount(true),
    },
  });
}
