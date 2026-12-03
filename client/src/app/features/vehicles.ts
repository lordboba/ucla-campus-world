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
import type { PlayerState } from '../../../../shared/types.ts';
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
  createVehicleState, nextScooterMode, placeVehicle, scooterTopSpeed, stepVehicle, type VehicleState,
} from '../../mount/vehiclePhysics.ts';
import { bikeRiderPose, releaseRiderPose, RIDER_HIP, scooterRiderPose, type RiderCue } from '../../mount/riderPose.ts';
import { buildParkedScooters, type ParkedScooterGroup } from '../../mount/scooterSpots.ts';
import { HEDRICK_RACE_START, HedrickStreetRace } from '../../mount/streetRace.ts';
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

  const clearModel = (): void => {
    if (activeModel) {
      activeModel.group.removeFromParent();
      activeModel.dispose();
      activeModel = null;
    }
  };

  const dismount = (silent = false): void => {
    if (!activeKind) return;
    if (streetRace && streetRace.phase !== 'idle') {
      streetRace.cancel();
      game.setWaypoint(null);
    }
    const prev = activeKind;
    activeKind = null;
    clearModel();
    if (riderPosed) {
      const rig = findRig(player.avatar.group);
      if (rig) releaseRiderPose(rig);
      riderPosed = false;
    }
    const dec = decodeVehicle(s.m);
    if (dec && dec.kind !== 'bear') s.m = undefined;
    hud.style.display = 'none';
    pickupsSynced = false;
    if (!silent) toast(prev === 'scooter' ? 'Parked the e-scooter' : 'Parked the bicycle', 1600);
  };

  const startRide = (kind: 'bike' | 'scooter', variantIdx: number, x: number, z: number, heading?: number): void => {
    if (!exterior() || !s.started) return;
    // Dismiss the mini Bruin Bear if currently riding it
    if (mountService(ctx)?.riding()) mountService(ctx)?.toggle();
    clearModel();
    activeKind = kind;
    activeVariant = variantIdx;
    vs = createVehicleState(kind);
    const y = world.probe(x, z, player.position.y);
    placeVehicle(vs, x, y, z, heading ?? player.yaw);
    if (kind === 'bike') {
      activeModel = new BikeModel(BIKE_VARIANTS[variantIdx] ?? 'blue');
      toast('Riding bicycle. Tap Shift rapidly to pedal, F for bell, C to hop off.', 3200);
    } else {
      activeModel = new ScooterModel(SCOOTER_VARIANTS[variantIdx] ?? 'ucla');
      vs.scooterMode = 'sport';
      sounds.modeBeep(1);
      toast('Riding e-scooter (Sport 15 m/s). Press V or Shift for Sport+ (18 m/s), F for horn, C to hop off.', 3400);
    }
    fxGroup.add(activeModel.group);
    s.m = encodeVehicle(kind, variantIdx);
    dust.puff(x, y, z, 6, 1.4);
    pickupsSynced = false;
  };

  // ---- Mover wrapper (runs when riding a bike/e-scooter or mid-wipeout tumble, delegates otherwise)
  const mover: PlayerMover = {
    ready: () => (activeKind || wipeout ? !!exterior() : inner?.ready() ?? false),
    teleport(x, y, z, yaw) {
      wipeout = null;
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
      const res = stepVehicle(vs, { dirX, dirZ, jump: jumpEdge, pedalTap: pedalTapQueued }, world, dt);
      pedalTapQueued = false;
      if (res.wipedOut && (!streetRace || streetRace.phase === 'idle')) {
        const launchVx = vs.vx * 0.85, launchVz = vs.vz * 0.85;
        const lx = vs.x, ly = vs.y + 0.35, lz = vs.z, lyaw = vs.yaw;
        dust.puff(vs.x, vs.y + 0.2, vs.z, 10, 1.8);
        sounds.knockdownBump();
        dismount(true);
        wipeout = { x: lx, y: ly, z: lz, vx: launchVx, vy: 6.4, vz: launchVz, yaw: lyaw, spin: 0, t: 0, landed: false };
        toast('Hit a bump too fast and flew off the scooter!', 2800);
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

  // ---- Keyboard controls for Bike (tap Shift to pedal, F bell) & Scooter (V/Shift cycle mode, F horn)
  window.addEventListener('keydown', (e) => {
    if (e.repeat || isTyping(e.target) || !s.started || !game.input.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!activeKind) return;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      if (activeKind === 'bike') {
        pedalTapQueued = true;
        sounds.pedalClick();
      } else if (activeKind === 'scooter') {
        cycleScooterMode();
      }
    } else if (e.code === 'KeyV' && activeKind === 'scooter') {
      cycleScooterMode();
      e.preventDefault();
    } else if (e.code === 'KeyF') {
      if (activeKind === 'bike') sounds.bikeBell();
      else sounds.scooterHorn();
      e.preventDefault();
    }
  });

  const startHedrickRace = (): void => {
    if (!exterior() || game.state.zone !== 'ucla' || !streetRace) return;
    const grid = streetRace.start();
    startRide('scooter', 0, grid.x, grid.z, grid.yaw);
    vs.scooterMode = 'hyper';
    const firstCp = streetRace.nextCheckpoint();
    if (firstCp) game.setWaypoint({ x: firstCp.pos[0], z: firstCp.pos[1], label: firstCp.name, zone: 'ucla' });
    toast(`Pink Slip Race vs ${grid.rival.name} (${grid.rival.scooterName})! 40 m/s HYPER unlocked for the run.`, 3600);
  };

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
        prompt: slips > 0 ? `Race for Pink Slips (40 m/s, ${slips} won)` : 'Race for Pink Slips (40 m/s Hyper-Scooter)',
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
    } else if (ev.target.kind === 'hedrickRace') {
      startHedrickRace();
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
        streetRace = new HedrickStreetRace((x, z) => w.groundAt(x, z, 'street'));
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
  function frame(dt: number): void {
    syncPickups();
    dust.update(dt);
    knockCooldown = Math.max(0, knockCooldown - dt);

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
          const modeColor = vs.scooterMode === 'hyper' ? '#f038ff' : vs.scooterMode === 'sport+' ? '#ff5c5c' : vs.scooterMode === 'sport' ? '#ffd100' : '#38bdf8';
          const modeLabel = vs.scooterMode.toUpperCase();
          const top = scooterTopSpeed(vs.scooterMode);
          hud.style.display = 'flex';
          if (streetRace && streetRace.phase === 'countdown') {
            hud.innerHTML = `<span style="color:#f038ff;font-weight:800">PINK SLIP RACE</span><span style="color:#ffd100;font-size:15px">STARTING IN ${Math.max(1, Math.ceil(streetRace.countdown))}...</span><span style="opacity:.75">vs ${streetRace.rival.name}</span>`;
          } else if (streetRace && streetRace.phase === 'racing') {
            const pos = streetRace.isPlayerAhead() ? '1st' : '2nd';
            hud.innerHTML = `<span style="color:#ffd100;font-weight:800">${pos}</span><span>CP ${streetRace.cpIndex}/${11}</span><span>${streetRace.elapsed.toFixed(1)}s</span><span style="color:${modeColor};font-weight:800">${modeLabel} ${vs.groundSpeed.toFixed(1)} m/s</span>`;
          } else {
            const slipTxt = streetRace && streetRace.progress.slips > 0 ? ` | Slips: ${streetRace.progress.slips}` : '';
            hud.innerHTML = `<span style="color:${modeColor};font-weight:800">${modeLabel} (${top} m/s)</span><span>${vs.groundSpeed.toFixed(1)} m/s</span><span style="opacity:.75">V/Shift Mode | F Horn | C Dismount${slipTxt}</span>`;
          }
        }

        // Step Hedrick Underground Pink Slip Race if active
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
          );
          if (fin) {
            game.setWaypoint(null);
            if (fin.won) {
              sounds.modeBeep(2);
              toast(`PINK SLIP WON! Beat ${fin.rival.name} in ${fin.time.toFixed(1)}s. 40 m/s HYPER mode permanently unlocked (${fin.slips} slips)!`, 6000);
            } else {
              toast(`${fin.rival.name} took the heat (${fin.time.toFixed(1)}s). Head back to Hedrick for a rematch!`, 4200);
            }
            pickupsSynced = false;
          }
        }

        // Pedestrian knockdowns when riding fast!
        if (vs.groundSpeed >= KNOCKDOWN_MIN_SPEED && knockCooldown <= 0) {
          const ambHits = ambientService(ctx)?.knockdown(vs.x, vs.z, vs.vx, vs.vz, 1.25) ?? 0;
          const lifeSvc = ctx.services.get('campusLifeKnockdown') as { knockdown(x: number, z: number, vx: number, vz: number, r?: number): number } | undefined;
          const lifeHits = lifeSvc?.knockdown(vs.x, vs.z, vs.vx, vs.vz, 1.25) ?? 0;
          if (ambHits + lifeHits > 0) {
            knockCooldown = 0.16;
            sounds.knockdownBump();
            dust.puff(vs.x, vs.y + 0.3, vs.z, 7, 1.6);
            vs.vx *= 0.86; vs.vz *= 0.86; vs.groundSpeed *= 0.86;
          }
        }
      }
    } else if (hud.style.display !== 'none') {
      hud.style.display = 'none';
    }

    // Step ambient NPC Eco-scooter riders around UCLA walkways
    const ext = exterior();
    if (ext && game.state.zone === 'ucla') {
      const ambLife = ambientService(ctx)?.life('ucla');
      const w = ctx.worlds.get('ucla');
      const gAt = (x: number, z: number): number => (w ? w.groundAt(x, z, 'street') : world.probe(x, z, player.position.y));
      const npcRes = npcScooters.update(dt, ambLife?.walk.graph ?? null, player.position.x, player.position.z, gAt);
      if (npcRes.horn) sounds.scooterHorn();
      if (npcRes.hit) {
        const hit = npcRes.hit;
        sounds.knockdownBump();
        dust.puff(hit.x, gAt(hit.x, hit.z) + 0.35, hit.z, 6, 1.3);
        if (activeKind) {
          vs.vx = vs.vx * 0.7 + hit.nx * 2.5;
          vs.vz = vs.vz * 0.7 + hit.nz * 2.5;
          vs.groundSpeed = Math.hypot(vs.vx, vs.vz);
          toast('Clipped an NPC cruising on an Eco scooter!', 2200);
        } else if (!mountService(ctx)?.riding()) {
          v3.set(player.position.x + hit.nx * 0.78, player.position.y, player.position.z + hit.nz * 0.78);
          ext.collider.resolveCircle(v3, 0.35, v3.y);
          player.position.x = v3.x;
          player.position.z = v3.z;
          toast('Watch out! Bruin on an Eco scooter clipped you!', 2400);
        }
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
      startHedrickRace,
      pinkSlips: () => streetRace?.progress.slips ?? 0,
      npcScooters: () => npcScooters.snapshot(),
      dismount: () => dismount(true),
    },
  });
}
