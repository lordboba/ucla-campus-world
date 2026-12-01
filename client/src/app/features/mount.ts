// mount feature — ride the mini Bruin Bear (client/src/mount). The game's signature way to get around.
//   * CONTROLS: C (or the touch BEAR button) summons / dismisses anywhere outdoors; at a "bear stop" (paw-print pad at
//     the Bruin Bear statue and a few landmark plazas) E does it too. While riding: WASD steer (camera relative),
//     Shift gallop, Space pounce, F (touch DASH) charge + roar on a cooldown, Q / right mouse throws the swing line
//     (the rider leaps off and swings; press C in the air and the bear meets you where you land). No stamina.
//   * MOVEMENT: wraps PlayerController.mover (the traversal mover). While the bear is out the mount's own physics
//     (mount/physics.ts) moves the player through the SAME world the walker uses: the scene's Collider, the
//     controller's groundProbe (terrain + stairs / ramps of ZoneWorld.groundAt), the shared climb rule and the scene
//     bounds (the softBounds feature pushes the player back as usual). Otherwise every call goes to the traversal mover.
//   * NEVER TRAPS: auto-dismount (instant) when the player is taken indoors / into a tunnel, onto the bus, sits down,
//     starts an on-foot activity or throws the swing line (mount/machine.ts). Indoors the built-in walker runs anyway.
//   * NETWORK: LocalState.m / PlayerState.m = 1 + variant while riding (display only); other players draw the bear
//     under the rider and its gait from the interpolated motion. The server caps a mounted player's speed.
//   * Settings: bear look (bronze / gold / blanket, localStorage 'ucw.bearVariant'). Reduced motion (traversal's
//     setting) turns the speed FOV / look-ahead off. Test hooks: window.__game.mount.
import * as THREE from 'three';
import type { PlayerState, ZoneId } from '../../../../shared/types.ts';
import type { MoveIntent, MoverResult, PlayerController, PlayerMover } from '../../player/controller.ts';
import { isTyping } from '../../player/input.ts';
import { ExteriorScene } from '../../world/exteriorScene.ts';
import { applyPose, findRig } from '../../social/rig.ts';
import { createPose } from '../../social/pose.ts';
import { BEAR, BODY, MOUNT_TIME } from '../../mount/tuning.ts';
import { createMountState, placeMount, stepMount, type MountEvent, type MountInput, type MountWorld } from '../../mount/physics.ts';
import { BLOCK_TEXT, MountMachine, type MachineEvent, type MountEnv } from '../../mount/machine.ts';
import { BEAR_VARIANTS, BearModel, VARIANT_LABEL, type BearVariant } from '../../mount/bearModel.ts';
import { riderPose, RIDER_HIP, type RiderCue } from '../../mount/riderPose.ts';
import { BearSounds, type EngineLike } from '../../mount/sounds.ts';
import { DustPuffs, makeStopPad } from '../../mount/props.ts';
import { decodeMount, encodeMount } from '../../../../shared/mount.ts';
import { showTip } from '../../intro/index.ts';
import type { AppContext } from '../context.ts';
import { traversalService } from './traversal.ts';
import { audioService } from './audio.ts';
import { minigamesService } from './minigames.ts';
import { socialService } from './social.ts';
import { introService } from './intro.ts';
import { siteLandmarksService } from './siteLandmarks.ts';

const VARIANT_KEY = 'ucw.bearVariant';
const TIP_KEY = 'ucw.bearTipSeen';
const STOP_OWNER = 'mount:stops';
const STOP_REACH = 2.6;
/** Activities that work on the bear (driven by the real player, no line needed). */
const BEAR_OK_ACTIVITIES = new Set(['scavenger-hunt']);

export interface MountService {
  riding(): boolean;
  phase(): string;
  toggle(): void;
  variant(): BearVariant;
  setVariant(v: BearVariant): void;
}
export const mountService = (ctx: AppContext): MountService | undefined => ctx.services.get('mount') as MountService | undefined;

interface Stop { id: string; name: string; x: number; z: number }
interface RemoteBear { bear: BearModel; lastX: number; lastZ: number; lastYaw: number; speed: number; yawRate: number; base: THREE.Vector3; written: number; seen: boolean; appear: number }

const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const player = game.player;
  const s = game.state as typeof game.state & { m?: number };

  // ------------------------------------------------------------------ state
  let variant: BearVariant = 'bronze';
  try { const v = localStorage.getItem(VARIANT_KEY) as BearVariant | null; if (v && BEAR_VARIANTS.includes(v)) variant = v; } catch { /* no storage */ }
  const machine = new MountMachine();
  const bs = createMountState();
  const bear = new BearModel(variant);
  const dust = new DustPuffs();
  const fxGroup = new THREE.Group(); fxGroup.name = 'mount';
  fxGroup.add(bear.group, dust.group);
  bear.group.visible = false;
  const sounds = new BearSounds(() => (audioService(ctx)?.kit().engine as unknown as EngineLike | undefined) ?? null);
  const inner: PlayerMover | null = player.mover;
  const stats = { mounts: 0, dismounts: 0, autoDismounts: {} as Record<string, number>, jumps: 0, dashes: 0, skids: 0, lands: 0, footfalls: 0, refused: 0, maxSpeed: 0, remoteBears: 0 };
  let started = false;            // the bear was placed under the player (first mover frame of a mount)
  let dashQueued = false;
  let jumpWas = false;
  let roar = 0;                   // 0..1 roar animation
  let huffStride = 0;
  let hopOff: [number, number, number] | null = null;
  const hopFrom = new THREE.Vector3();
  let lastSpeedSample = 0;
  const v3 = new THREE.Vector3();
  const ridePose = createPose();
  const cue: RiderCue = { speed: 0, air: false, dash: false, skid: false, lean: 0, bob: 0, time: 0 };

  const exterior = (): ExteriorScene | null => {
    const sc = game.scenes.current;
    return sc instanceof ExteriorScene && !s.interior ? sc : null;
  };
  const world: MountWorld = {
    probe: (x, z, fromY) => (player.groundProbe ? player.groundProbe(x, z, fromY) : 0),
    resolve: (p, r, y) => exterior()?.collider.resolveCircle(p, r, y) ?? false,
    bounds: null,
  };

  const env = (): MountEnv => {
    const out = !!exterior() && !!player.groundProbe;
    const tr = traversalService(ctx)?.state();
    const onLine = !!tr && tr.active && tr.attached;
    const groundedFoot = tr && tr.active ? tr.grounded && !tr.attached : player.position.y - player.groundY < 0.2;
    const act = minigamesService(ctx)?.active() ?? null;
    const soc = socialService(ctx)?.system;
    const sit = soc?.sit.phase;
    const emoting = !!soc?.emote.active;
    return {
      outdoors: out,
      grounded: machine.active ? bs.grounded : groundedFoot,
      bus: player.forcedAnim === 'bus' || s.anim === 'bus' && !machine.active,
      posed: (!!sit && sit !== 'standing') || emoting,
      minigame: !!act && !BEAR_OK_ACTIVITIES.has(act),
      grapple: (game.input.grappleHeld && game.input.enabled) || (!machine.active && onLine),
    };
  };

  // ------------------------------------------------------------------ events
  const toast = (text: string, ms = 2600): void => game.bus.emit('ui:toast', { text, ms });
  const emitLoose = (type: string, payload: Record<string, unknown>): void => { (game.bus as unknown as { emit(t: string, p: unknown): void }).emit(type, payload); };
  const onMachine = (evs: MachineEvent[]): void => {
    for (const e of evs) {
      switch (e.type) {
        case 'mount-start':
          started = false; stats.mounts++;
          dust.puff(player.position.x, player.position.y, player.position.z, 10, 2.2, variant === 'gold' ? 0xffd86a : 0xc9b48f);
          sounds.huff(1.2);
          hopFrom.copy(player.position);
          break;
        case 'mounted': break;
        case 'dismount-start': hopSide = 0; hopOff = computeHopOff(); break;
        case 'dismounted': {
          stats.dismounts++;
          if (e.instant) stats.autoDismounts[e.reason] = (stats.autoDismounts[e.reason] ?? 0) + 1;
          finishDismount(e.instant);
          if (e.instant && e.reason !== 'grapple' && e.reason !== 'indoors' && e.reason !== 'teleport' && e.reason !== 'posed') toast(BLOCK_TEXT[e.reason as keyof typeof BLOCK_TEXT] ?? 'The bear trots off');
          break;
        }
        case 'queued': toast('The bear is on its way — it meets you where you land', 2200); break;
        case 'unqueued': break;
        case 'refused': stats.refused++; toast(BLOCK_TEXT[e.reason]); break;
      }
    }
  };
  /**
   * Hop-off point beside the bear's CURRENT pose (the bear brakes during the dismount, so this is recomputed every
   * frame and at the end: no snap back): left of the bear, or the right when the left is blocked; the side is kept.
   */
  let hopSide = 0;
  const computeHopOff = (): [number, number, number] => {
    const yaw = bs.yaw, lx = -Math.cos(yaw), lz = Math.sin(yaw);
    const sides = hopSide ? [hopSide] : [1, -1];
    for (const side of sides) {
      const p = { x: bs.x + lx * 1.15 * side, z: bs.z + lz * 1.15 * side };
      exterior()?.collider.resolveCircle(p, 0.4, bs.y);
      const gy = world.probe(p.x, p.z, bs.y + 0.5);
      if (hopSide || Math.abs(gy - bs.y) < 0.8) { hopSide = side; return [p.x, Math.abs(gy - bs.y) < 0.8 ? gy : bs.groundY, p.z]; }
    }
    return [bs.x, bs.groundY, bs.z];
  };
  const finishDismount = (instant: boolean): void => {
    s.m = undefined;
    if (!instant && started) hopOff = computeHopOff();
    if (!instant && hopOff && exterior()) {
      player.position.set(hopOff[0], hopOff[1], hopOff[2]);
      player.groundY = hopOff[1];
    }
    dust.puff(bs.x, bs.y, bs.z, 8, 1.6);
    // the traversal simulation restarts where the player is, at rest (its stale pre-mount velocity must not kick in)
    if (exterior()) inner?.teleport(player.position.x, player.position.y, player.position.z, player.yaw);
    hopOff = null; started = false;
    player.camFx.lookY = 0;
  };
  const onMount = (e: MountEvent): void => {
    switch (e.type) {
      case 'jump': stats.jumps++; sounds.huff(1.3); emitLoose('player:jump', {}); break;
      case 'land':
        stats.lands++;
        if (e.impact > 3) { sounds.thud(Math.min(1.6, 0.6 + e.impact / 8)); emitLoose('player:step', { intensity: 1.4 }); }
        if (e.impact > BEAR.HARD_LAND) dust.puff(bs.x, bs.y, bs.z, 8, 2.5);
        break;
      case 'dash':
        stats.dashes++; roar = 1; sounds.roar();
        dust.puff(bs.x, bs.y, bs.z, 6, 3);
        break;
      case 'skid': stats.skids++; sounds.skid(e.speed / 12); dust.puff(bs.x, bs.y, bs.z, 5, 1.2); break;
      case 'bump': sounds.thud(1.2); break;
    }
  };

  // ------------------------------------------------------------------ movement (wraps the traversal mover)
  const inp: MountInput = { moveX: 0, moveY: 0, run: false, jump: false, dash: false, camYaw: 0 };
  // test hooks: scripted input for a while / an autopilot along waypoints (window.__game.mount.setInput / autopilot)
  let scripted: { input: Partial<MountInput>; until: number } | null = null;
  let pilot: { pts: [number, number][]; i: number; run: boolean; arrive: number; done: boolean } | null = null;
  const applyTestInput = (): void => {
    if (pilot && !pilot.done) {
      const t = pilot.pts[pilot.i];
      const d = Math.hypot(t[0] - bs.x, t[1] - bs.z);
      if (d < pilot.arrive) { if (++pilot.i >= pilot.pts.length) { pilot.done = true; inp.moveX = 0; inp.moveY = 0; return; } }
      const n = pilot.pts[pilot.i];
      inp.camYaw = Math.atan2(-(n[0] - bs.x), -(n[1] - bs.z)); inp.moveX = 0; inp.moveY = 1; inp.run = pilot.run;
    } else if (pilot?.done) { inp.moveX = 0; inp.moveY = 0; }
    else if (scripted) {
      if (bs.time >= scripted.until) scripted = null;
      else Object.assign(inp, scripted.input);
    }
  };
  const mover: PlayerMover = {
    ready: () => (machine.active ? !!exterior() : inner?.ready() ?? false),
    teleport(x, y, z, yaw) {
      if (machine.phase === 'dismounting') onMachine(machine.drop('teleport')); // keep the teleport, skip the hop
      if (machine.active) placeMount(bs, x, y, z, yaw);
      inner?.teleport(x, y, z, yaw);
    },
    update(dt: number, ctl: PlayerController, intent: MoveIntent, out: MoverResult): void {
      if (!machine.active) { inner?.update(dt, ctl, intent, out); return; }
      // the swing line takes over: the rider leaps off, the same press throws the line
      if (intent.grapple && machine.phase !== 'dismounting') {
        onMachine(machine.drop('grapple'));
        inner?.update(dt, ctl, intent, out);
        return;
      }
      const p = ctl.position;
      if (!started) {
        // mount at the player's speed (a running mount keeps its momentum)
        const tr = traversalService(ctx)?.state();
        const sp = tr && tr.active ? Math.hypot(tr.vx, tr.vz) : ctl.speed;
        placeMount(bs, p.x, p.y, p.z, ctl.yaw, Math.min(BEAR.LOPE, sp));
        started = true; jumpWas = intent.jump;
      } else if (Math.abs(p.x - bs.x) + Math.abs(p.z - bs.z) > 1e-4) {
        // somebody else moved the player (soft zone edge push): follow it
        const d = Math.hypot(p.x - bs.x, p.z - bs.z);
        if (d > 5) placeMount(bs, p.x, p.y, p.z, ctl.yaw); else { bs.x = p.x; bs.z = p.z; }
      }
      const sc = exterior();
      world.bounds = sc?.bounds ?? null;
      const free = machine.phase !== 'dismounting';
      inp.moveX = free ? intent.moveX : 0; inp.moveY = free ? intent.moveY : 0; inp.run = intent.run; inp.camYaw = intent.camYaw;
      inp.jump = free && intent.jump && !jumpWas; jumpWas = intent.jump;
      inp.dash = free && dashQueued; dashQueued = false;
      if (free) applyTestInput();
      else { bs.dashT = 0; bs.speed = Math.max(0, bs.speed - 45 * dt); } // getting off: the bear pulls up hard
      stepMount(bs, inp, dt, world, onMount);
      p.set(bs.x, bs.y, bs.z); ctl.yaw = bs.yaw; ctl.groundY = bs.groundY;
      const hs = bs.groundSpeed;
      if (hs > stats.maxSpeed) stats.maxSpeed = hs;
      out.anim = !bs.grounded ? 'fall' : hs > 0.5 ? 'run' : 'idle';
      out.speed = hs; out.height = 0; out.pose = null;
      s.g = null;
      s.m = machine.riding || machine.phase === 'dismounting' ? encodeMount(BEAR_VARIANTS.indexOf(variant)) : undefined;
      // ---- camera: pulled back and higher (the rider sits up there), wider with speed
      const fx = ctl.camFx, reduced = traversalService(ctx)?.reducedMotion() ?? false;
      const k = (rate: number): number => 1 - Math.exp(-rate * dt);
      const sp = Math.min(1.4, hs / BEAR.GALLOP);
      const fovT = reduced ? 0 : sp * 12 + (bs.dashT > 0 ? 6 : 0);
      fx.fovAdd += (fovT - fx.fovAdd) * k(4);
      fx.distScale += (1.12 + 0.26 * Math.min(1, sp) - fx.distScale) * k(3);
      const fwdX = -Math.sin(bs.yaw), fwdZ = -Math.cos(bs.yaw), la = reduced ? 0 : Math.min(1.6, hs * 0.08);
      fx.lookX += (fwdX * la - fx.lookX) * k(4); fx.lookZ += (fwdZ * la - fx.lookZ) * k(4);
      fx.lookY += (0.85 - fx.lookY) * k(6);
      fx.lag = reduced ? 0 : bs.grounded ? 0.06 : 0.09;
    },
  };
  player.mover = mover;

  // ------------------------------------------------------------------ input
  const toggle = (): void => {
    if (!s.started) return;
    onMachine(machine.toggle(env()));
  };
  window.addEventListener('keydown', (e) => {
    if (e.repeat || isTyping(e.target) || !s.started || !game.input.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyC') { toggle(); e.preventDefault(); }
    else if (e.code === 'KeyF' && machine.riding) { dashQueued = true; e.preventDefault(); }
  });

  // ------------------------------------------------------------------ bear stops
  let stops: Stop[] = [];
  const pads = new THREE.Group(); pads.name = 'mount:stops';
  /** Bear-stop prompts are for summoning: shown on foot only (C gets off anywhere). */
  let stopPrompts = false;
  const syncStopPrompts = (): void => {
    // held back while the intro teaches look / walk / sprint / jump / swing: two prompt bars competed at second 0
    const teaching = (ctx.services.get('intro') as { teaching?: boolean } | undefined)?.teaching === true;
    const want = stops.length > 0 && !machine.active && !!exterior() && !teaching;
    if (want === stopPrompts) return;
    stopPrompts = want;
    game.interactions.removeByOwner(STOP_OWNER);
    if (want) for (const st of stops) game.interactions.add({ id: `bearstop:${st.id}`, kind: 'bearStop', x: st.x, z: st.z, radius: STOP_REACH, prompt: 'Ride the mini Bruin Bear', owner: STOP_OWNER, data: st });
  };
  const buildStops = (zone: ZoneId): void => {
    if (zone !== 'ucla') return;
    const z = game.zoneData(zone);
    if (!z) return;
    const bld = (re: RegExp): [number, number] | null => { const b = z.buildings.find((x) => re.test(x.name ?? '')); return b ? [b.centroid[0], b.centroid[1]] : null; };
    const site = (slug: string): [number, number] | null => { const st = siteLandmarksService(ctx)?.sites(zone).find((x) => x.slug === slug); return st ? st.center : null; };
    const list: Stop[] = [];
    const bearAt = site('bruin_bear') ?? [-93.4, 6.5];
    const spawn = siteLandmarksService(ctx)?.spawnView(zone)?.spawn ?? [z.spawn?.[0] ?? bearAt[0] + 10, z.spawn?.[1] ?? bearAt[1]];
    const dx = spawn[0] - bearAt[0], dz = spawn[1] - bearAt[1], dl = Math.hypot(dx, dz) || 1;
    list.push({ id: 'bear-statue', name: 'Bruin Bear statue', x: bearAt[0] + (dx / dl) * 5.5, z: bearAt[1] + (dz / dl) * 5.5 });
    const royce = bld(/^Royce Hall$/), powell = bld(/^Powell Library$/);
    if (royce && powell) list.push({ id: 'royce-quad', name: 'Royce Quad', x: (royce[0] + powell[0]) / 2, z: (royce[1] + powell[1]) / 2 });
    const fountain = site('inverted_fountain');
    if (fountain) list.push({ id: 'inverted-fountain', name: 'Inverted Fountain', x: fountain[0] - 11, z: fountain[1] });
    const pauley = z.buildings.find((b) => /Pauley Pavilion/.test(b.name ?? ''));
    if (pauley?.entrances[0]) {
      const e = pauley.entrances[0], ox = e[0] - pauley.centroid[0], oz = e[1] - pauley.centroid[1], ol = Math.hypot(ox, oz) || 1;
      list.push({ id: 'pauley', name: 'Pauley Pavilion', x: e[0] + (ox / ol) * 9, z: e[1] + (oz / ol) * 9 });
    }
    const garden = site('sculpture_garden');
    if (garden) list.push({ id: 'sculpture-garden', name: 'Sculpture Garden', x: garden[0], z: garden[1] + 30 });
    // keep pads out of solids
    const sc = game.exterior(zone);
    for (const st of list) { const p = { x: st.x, z: st.z }; sc?.collider.resolveCircle(p, 1.3, ctx.world(zone).groundAt(p.x, p.z, 'top')); st.x = p.x; st.z = p.z; }
    stops = list;
    // (rebuilt on every return to the exterior: the old pads' geometry / material must be freed, not just unparented —
    // each enter + leave of a building left up to 5 circle geometries on the GPU; the paw texture is shared and stays)
    for (const m of pads.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    pads.clear();
    for (const st of stops) {
      const m = makeStopPad();
      m.position.set(st.x, ctx.world(zone).groundAt(st.x, st.z, 'top') + 0.06, st.z);
      pads.add(m);
    }
    stopPrompts = false; game.interactions.removeByOwner(STOP_OWNER);
    syncStopPrompts();
  };
  game.bus.on('interact', (ev) => {
    if (ev.target.kind !== 'bearStop') return;
    ev.handled = true;
    if (machine.active) onMachine(machine.dismiss('stop')); else toggle();
  });

  // ------------------------------------------------------------------ scene graph
  const parent = (): void => {
    const sc = game.scenes.current;
    if (sc instanceof ExteriorScene) {
      sc.scene.add(fxGroup, pads);
      if (!stops.length) buildStops(game.state.zone);
    } else {
      // indoors / bus / tunnels: no pads and no bear-stop prompts (interiors have their own coordinates)
      fxGroup.removeFromParent(); pads.removeFromParent();
      game.interactions.removeByOwner(STOP_OWNER); stops = []; stopPrompts = false;
    }
  };
  game.bus.on('scene:changed', () => { stops = []; parent(); });
  parent();

  // ------------------------------------------------------------------ per frame: machine, local bear + rider, remote bears
  const remotes = new Map<string, RemoteBear>();
  const hideShadow = (g: THREE.Object3D): void => { for (const c of g.children) if ((c as THREE.Mesh).isMesh) c.visible = false; };
  let tipTimer = 0;
  // runs LAST among the frame systems (after the social module's emote / seat poses and the quests' cosmetics), so
  // the rider pose and the raised avatars are what gets drawn: re-registered at the end once the game has started
  const unStub = game.addSystem(() => { if (!s.started) return; unStub(); game.addSystem(frame); });
  function frame(dt: number): void {
    const e = env();
    if (s.started) onMachine(machine.update(dt, e));
    syncStopPrompts();
    roar = Math.max(0, roar - dt * 1.4);
    // ---- local bear + rider
    const b = machine.blend, active = machine.active;
    if (active && started) {
      const appear = machine.phase === 'mounting' ? Math.min(1, machine.t / (MOUNT_TIME * 0.45)) : machine.phase === 'dismounting' ? Math.min(1, b * 2.2) : 1;
      bear.group.position.set(bs.x, bs.y, bs.z);
      bear.group.rotation.y = bs.yaw;
      const hs = bs.groundSpeed;
      bear.update(dt, { speed: hs, grounded: bs.grounded, vy: bs.vy, lean: bs.lean, slope: bs.slope, dash: bs.dashT > 0, skid: bs.skidT > 0, roar: Math.sin(Math.min(1, roar) * Math.PI * 0.5), appear },
        bs.y - bs.groundY, (leg) => {
          stats.footfalls++;
          const heavy = 0.5 + Math.min(1, hs / BEAR.GALLOP) * 0.7;
          sounds.thud(heavy * (leg >= 2 ? 1 : 0.8));
          if (leg === 0 || leg === 2) emitLoose('player:step', { intensity: Math.min(1.5, 0.6 + hs / 20) });
          if (leg === 2 && bear.gait.weights.gallop > 0.5 && ++huffStride % 2 === 0) sounds.huff(0.8);
        });
      // rider: from the ground onto the saddle (mount) / from the saddle to the hop-off point (dismount)
      const av = player.avatar.group;
      bear.saddleWorld(v3);
      const seatX = v3.x, seatY = v3.y - RIDER_HIP, seatZ = v3.z;
      const u = ease(b);
      let fromX = hopFrom.x, fromY = hopFrom.y, fromZ = hopFrom.z;
      if (machine.phase === 'dismounting') { hopOff = computeHopOff(); fromX = hopOff[0]; fromY = hopOff[1]; fromZ = hopOff[2]; }
      const arc = Math.sin(Math.PI * u) * 0.55 * (u < 1 ? 1 : 0);
      av.position.set(fromX + (seatX - fromX) * u, fromY + (seatY - fromY) * u + arc, fromZ + (seatZ - fromZ) * u);
      av.rotation.y = bs.yaw;
      const rig = findRig(av);
      if (rig) {
        cue.speed = hs / BEAR.GALLOP; cue.air = !bs.grounded; cue.dash = bs.dashT > 0; cue.skid = bs.skidT > 0;
        cue.lean = bear.bodyRoll; cue.bob = Math.sin(bear.gait.phase * Math.PI * 2); cue.time += dt;
        riderPose(ridePose, cue);
        ridePose.bodyRX += bear.bodyPitch * 0.6;
        applyPose(rig, ridePose, u);
      }
      if (u > 0.4) hideShadow(av);
      dust.update(dt);
      if (bs.skidT > 0 && Math.random() < dt * 20) dust.puff(bs.x, bs.y, bs.z, 1, 0.8);
      if (bs.dashT > 0 && Math.random() < dt * 25) dust.puff(bs.x, bs.y, bs.z, 1, 1.2);
    } else {
      bear.group.visible = false;
      dust.update(dt);
      if (!active && s.m !== undefined) s.m = undefined;
    }
    lastSpeedSample = active ? bs.groundSpeed : 0;
    updateHud(dt);
    updateRemotes(dt);
    // one-time tip about the bear: after the intro, once the player has moved about a little
    if (s.started && !tipShown) {
      tipTimer += dt;
      if (tipTimer > 25 && !(introService(ctx)?.active) && exterior()) showBearTip();
    }
  }

  // ---- remote players: a bear under every rider (PlayerState.m), gait from their interpolated motion
  const updateRemotes = (dt: number): void => {
    for (const r of remotes.values()) r.seen = false;
    let n = 0;
    game.remotes.forEach((id, st: PlayerState, group, visible) => {
      const m = decodeMount(st.m);
      if (!visible || m === null || st.interior || !exterior()) return;
      let r = remotes.get(id);
      if (!r) {
        r = { bear: new BearModel(BEAR_VARIANTS[m] ?? 'bronze'), lastX: group.position.x, lastZ: group.position.z, lastYaw: group.rotation.y, speed: 0, yawRate: 0, base: new THREE.Vector3().copy(group.position), written: NaN, seen: true, appear: 0 };
        remotes.set(id, r);
        fxGroup.add(r.bear.group);
        dust.puff(group.position.x, group.position.y, group.position.z, 6, 1.6);
      }
      r.seen = true; n++;
      if (r.bear.variant !== BEAR_VARIANTS[m]) r.bear.setVariant(BEAR_VARIANTS[m] ?? 'bronze');
      // the remote module re-sets the group position each frame it has a sample; otherwise it keeps ours
      if (group.position.y !== r.written) r.base.copy(group.position);
      const base = r.base;
      const sp = dt > 0 ? Math.hypot(base.x - r.lastX, base.z - r.lastZ) / dt : 0;
      r.speed += (Math.min(40, sp) - r.speed) * (1 - Math.exp(-6 * dt));
      let dy = group.rotation.y - r.lastYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      r.yawRate += ((dt > 0 ? dy / dt : 0) - r.yawRate) * (1 - Math.exp(-6 * dt));
      r.lastX = base.x; r.lastZ = base.z; r.lastYaw = group.rotation.y;
      const ground = ctx.world(st.zone).groundAt(base.x, base.z, base.y + 0.5);
      const h = Math.max(0, base.y - ground), grounded = h < 0.25 && st.anim !== 'fall';
      r.appear = Math.min(1, r.appear + dt / (MOUNT_TIME * 0.45));
      const bb = r.bear;
      bb.group.position.copy(base); bb.group.rotation.y = group.rotation.y;
      const lean = Math.max(-BEAR.LEAN_MAX, Math.min(BEAR.LEAN_MAX, -r.yawRate * r.speed * BEAR.LEAN_K));
      bb.update(dt, { speed: r.speed, grounded, vy: 0, lean, slope: 0, dash: r.speed > BEAR.GALLOP + 2, skid: false, roar: 0, appear: r.appear }, h);
      bb.saddleWorld(v3);
      group.position.set(v3.x, v3.y - RIDER_HIP, v3.z);
      r.written = group.position.y;
      const rig = findRig(group);
      if (rig) {
        cue.speed = r.speed / BEAR.GALLOP; cue.air = !grounded; cue.dash = r.speed > BEAR.GALLOP + 2; cue.skid = false; cue.lean = bb.bodyRoll; cue.bob = Math.sin(bb.gait.phase * Math.PI * 2);
        riderPose(ridePose, cue); ridePose.bodyRX += bb.bodyPitch * 0.6;
        applyPose(rig, ridePose, 1);
      }
      hideShadow(group);
    });
    stats.remoteBears = n;
    for (const [id, r] of remotes) {
      if (r.seen) continue;
      dust.puff(r.bear.group.position.x, r.bear.group.position.y, r.bear.group.position.z, 6, 1.6);
      r.bear.dispose(); remotes.delete(id);
      // the avatar's pose channels this module owns go back to neutral (the base animation rewrites the rest)
      const g = game.remotes.avatarGroup(id); const rig = g ? findRig(g) : null;
      if (rig) applyPose(rig, ridePose, 0);
    }
  };

  // ------------------------------------------------------------------ HUD: riding chip + touch buttons
  const chip = document.createElement('div');
  chip.className = 'mount-chip';
  chip.style.cssText = 'position:absolute;left:50%;bottom:22px;transform:translateX(-50%);padding:5px 12px;border-radius:14px;background:rgba(15,28,44,0.62);color:#fff;font:600 12px system-ui,sans-serif;pointer-events:none;display:none;white-space:nowrap;';
  game.ui.root.appendChild(chip);
  let touchBox: HTMLElement | null = null, dashBtn: HTMLButtonElement | null = null, bearBtn: HTMLButtonElement | null = null;
  const ensureTouch = (): void => {
    if (touchBox || !document.getElementById('touch-run')) return;
    const css = document.createElement('style');
    css.textContent = '.mount-touch{position:absolute;right:164px;bottom:60px;display:flex;flex-direction:column-reverse;gap:10px}'
      + '.mount-touch button{width:60px;height:60px;border-radius:50%;border:2px solid rgba(255,209,0,0.7);background:rgba(15,28,44,0.55);color:#ffd100;font-weight:800;font-size:12px;touch-action:none}'
      + '.mount-touch button.on{background:rgba(255,209,0,0.85);color:#0f1c2c}.mount-touch button.cd{opacity:0.45}'
      + '@media (max-height:460px){.mount-touch{right:262px;bottom:30px}}';
    document.head.appendChild(css);
    touchBox = document.createElement('div'); touchBox.className = 'mount-touch';
    bearBtn = document.createElement('button'); bearBtn.type = 'button'; bearBtn.id = 'touch-bear'; bearBtn.textContent = 'Bear'; bearBtn.setAttribute('aria-label', 'Ride the bear / get off');
    dashBtn = document.createElement('button'); dashBtn.type = 'button'; dashBtn.id = 'touch-dash'; dashBtn.textContent = 'Dash'; dashBtn.setAttribute('aria-label', 'Bear dash');
    bearBtn.addEventListener('pointerdown', (ev) => { ev.preventDefault(); toggle(); });
    dashBtn.addEventListener('pointerdown', (ev) => { ev.preventDefault(); if (machine.riding) dashQueued = true; });
    touchBox.append(bearBtn, dashBtn);
    document.getElementById('touch-run')?.closest('.touch')?.appendChild(touchBox);
  };
  let hudAcc = 0;
  function updateHud(dt: number): void {
    hudAcc += dt;
    if (hudAcc < 0.1) return;
    hudAcc = 0;
    ensureTouch();
    const riding = machine.riding && s.started;
    chip.style.display = riding || machine.phase === 'queued' ? 'block' : 'none';
    if (machine.phase === 'queued') chip.textContent = '🐻 Bear on its way — land to hop on';
    else if (riding) {
      const kmh = Math.round(bs.groundSpeed * 3.6);
      if (touchBox) chip.textContent = `🐻 ${kmh} km/h · ${bs.dashCd > 0 ? `dash ${bs.dashCd.toFixed(1)}s` : 'dash ready'}`;
      else chip.textContent = `🐻 ${kmh} km/h · Shift gallop · Space pounce · ${bs.dashCd > 0 ? `dash ${bs.dashCd.toFixed(1)}s` : 'F dash'} · C get off`;
    }
    if (bearBtn) bearBtn.classList.toggle('on', machine.active || machine.phase === 'queued');
    if (dashBtn) { dashBtn.style.display = machine.riding ? '' : 'none'; dashBtn.classList.toggle('cd', bs.dashCd > 0); }
  }

  // ------------------------------------------------------------------ help texts, settings, first-minute tip
  const addHelp = (): void => {
    const keys = document.getElementById('menu-controls');
    if (keys && !keys.querySelector('[data-mount]')) {
      const k = document.createElement('kbd'); k.textContent = 'C'; k.dataset.mount = '1';
      const w = document.createElement('span'); w.textContent = 'Ride the mini Bruin Bear (outdoors; again to get off) — Shift gallop, Space pounce, F dash + roar. Paw-print pads are bear stops (E). Touch: the Bear and Dash buttons.';
      const touchRows = keys.querySelector('[data-touch]');   // the touch rows stay last (menu/menu.ts TOUCH_ROW_ATTR)
      keys.insertBefore(k, touchRows); keys.insertBefore(w, touchRows);
    }
  };
  addHelp();
  game.bus.on('scene:changed', addHelp);
  const graphics = document.getElementById('set-graphics');
  if (graphics?.parentElement && !document.getElementById('set-bear-variant')) {
    const label = document.createElement('label');
    label.style.cssText = 'display:flex;gap:8px;align-items:center;margin:8px 0;font-size:13px;';
    const sel = document.createElement('select'); sel.id = 'set-bear-variant';
    for (const v of BEAR_VARIANTS) { const o = document.createElement('option'); o.value = v; o.textContent = VARIANT_LABEL[v]; sel.appendChild(o); }
    sel.value = variant;
    sel.addEventListener('change', () => setVariant(sel.value as BearVariant));
    label.append(document.createTextNode('Bruin Bear mount'), sel);
    graphics.parentElement.insertBefore(label, graphics);
  }
  const setVariant = (v: BearVariant): void => {
    if (!BEAR_VARIANTS.includes(v)) return;
    variant = v; bear.setVariant(v);
    try { localStorage.setItem(VARIANT_KEY, v); } catch { /* not persisted */ }
    const sel = document.getElementById('set-bear-variant') as HTMLSelectElement | null;
    if (sel) sel.value = v;
  };
  let tipShown = false;
  try { tipShown = localStorage.getItem(TIP_KEY) === '1' || navigator.webdriver === true; } catch { tipShown = true; }
  const showBearTip = (): void => {
    tipShown = true;
    try { localStorage.setItem(TIP_KEY, '1'); } catch { /* once per session then */ }
    if (machine.active || stats.mounts > 0) return;
    showTip(game.ui.root, { id: 'bear', text: ' Press C (or the Bear button) to ride the mini Bruin Bear — faster than sprinting. Shift gallops, F roars and dashes.' }, 9000);
  };

  // ------------------------------------------------------------------ service + test hooks
  const service: MountService = {
    riding: () => machine.riding,
    phase: () => machine.phase,
    toggle,
    variant: () => variant,
    setVariant,
  };
  ctx.services.set('mount', service);
  const snapshot = () => ({
    phase: machine.phase, riding: machine.riding, active: machine.active, blend: machine.blend, variant,
    x: bs.x, y: bs.y, z: bs.z, yaw: bs.yaw, speed: bs.groundSpeed, forward: bs.speed, vy: bs.vy, grounded: bs.grounded,
    dashCd: bs.dashCd, dashing: bs.dashT > 0, skidding: bs.skidT > 0, lean: bs.lean, slope: bs.slope,
    gait: { ...bear.gait.weights, phase: bear.gait.phase }, net: s.m ?? null,
  });
  const waitFor = async (cond: () => boolean, ms: number): Promise<boolean> => {
    const t0 = performance.now();
    while (!cond() && performance.now() - t0 < ms) await new Promise((r) => setTimeout(r, 30));
    return cond();
  };
  ctx.testApi.mount = {
    state: snapshot,
    stats: () => ({ ...stats, autoDismounts: { ...stats.autoDismounts }, sounds: sounds.played, stops: stops.length, remoteBearsDrawn: remotes.size, lastSpeed: lastSpeedSample }),
    /** Summon + wait until riding (or refused / timeout): resolves the phase. */
    mount: async (ms = 3000) => { if (!machine.active && machine.phase !== 'queued') toggle(); await waitFor(() => machine.phase === 'riding' || machine.phase === 'off', ms); return machine.phase; },
    dismount: async (ms = 3000) => { if (machine.active || machine.phase === 'queued') onMachine(machine.dismiss('key')); await waitFor(() => machine.phase === 'off', ms); return machine.phase; },
    toggle,
    dash: () => { dashQueued = true; },
    speed: () => bs.groundSpeed,
    setVariant,
    stops: () => stops.map((st) => ({ ...st })),
    /** Remote bears drawn right now: { id, variant, speed, x, y, z, riderY }. */
    remotes: () => [...remotes.entries()].map(([id, r]) => ({ id, variant: r.bear.variant, speed: r.speed, x: r.base.x, y: r.base.y, z: r.base.z, riderY: game.remotes.avatarGroup(id)?.position.y ?? null })),
    /** Local rider: avatar feet y vs bear feet y (the rider must sit on the bear, not float / clip). */
    rider: () => { const av = player.avatar.group; bear.saddleWorld(v3); return { avatarY: av.position.y, bearY: bs.y, saddleY: v3.y, hipY: av.position.y + RIDER_HIP, visible: bear.group.visible }; },
    body: () => ({ ...BODY }),
    /** Scripted ride input { moveX, moveY, run, jump, dash, camYaw } for `seconds` of bear time; null clears. */
    setInput: (partial: Partial<MountInput> | null, seconds = 1) => { pilot = null; scripted = partial ? { input: partial, until: bs.time + seconds } : null; },
    /** Ride along [x, z] waypoints (steering only: the same physics and world); null stops. */
    autopilot: (pts: [number, number][] | null, opts: { run?: boolean; arrive?: number } = {}) => { scripted = null; pilot = pts && pts.length ? { pts, i: 0, run: opts.run ?? true, arrive: opts.arrive ?? 3, done: false } : null; },
    autopilotState: () => (pilot ? { done: pilot.done, index: pilot.i, of: pilot.pts.length } : null),
    /**
     * Step the LIVE ride synchronously (no rendering) for `seconds` at 60 Hz with the scripted input / autopilot:
     * routes at full speed under software GL. Returns { time, dist, maxSpeed, events }.
     */
    advance: (seconds: number) => {
      if (!machine.riding || !started) return null;
      const ev: Record<string, number> = {};
      let dist = 0, maxSp = 0, t = 0;
      for (let i = 0; i < Math.round(seconds * 60); i++) {
        const x0 = bs.x, z0 = bs.z;
        inp.jump = false; inp.dash = false; applyTestInput();
        stepMount(bs, inp, 1 / 60, world, (e) => { ev[e.type] = (ev[e.type] ?? 0) + 1; onMount(e); });
        dist += Math.hypot(bs.x - x0, bs.z - z0); maxSp = Math.max(maxSp, bs.groundSpeed); t += 1 / 60;
        if (pilot?.done) break;
      }
      player.position.set(bs.x, bs.y, bs.z); player.yaw = bs.yaw; player.groundY = bs.groundY;
      s.pos[0] = bs.x; s.pos[1] = bs.y; s.pos[2] = bs.z;
      return { time: t, dist, maxSpeed: maxSp, events: ev, pos: [bs.x, bs.y, bs.z] };
    },
    /** On-foot sprint speed over flat ground for comparison (controller constant). */
    footSprint: 10.5,
  };
}
