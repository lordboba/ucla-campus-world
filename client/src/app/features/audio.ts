// audio feature — wires the procedural WebAudio layer (client/src/audio) into the real game.
//   * ONE AudioKit (engine + ambience director + footsteps + wind rush), recreated when the graphics preset
//     changes (voice / loop budgets are per preset). The AudioContext is only created inside a user gesture
//     (engine.installUnlock) and the engine suspends itself while the tab is hidden; where WebAudio is missing
//     every call is a silent no-op.
//   * per frame: listener from the camera, wind rush from the player's real speed (scaled down indoors),
//     the ambience director fed with the REAL state — zone, indoor kind (from the active scene), sun elevation
//     and live weather from the sky service, nearest fountain POI, speed, height above ground, distance to the
//     zone edge, stadium crowd while a Game Day quest runs.
//   * footsteps / jump / landing: derived from the controller (surface from audio/groundSurface.ts outdoors,
//     wood indoors, concrete echo in the tunnels, wet overlay from the sky's wetness). GAME-FEEL ADAPTER: when
//     the traversal stage emits bus events 'player:step' { surface?, intensity? }, 'player:jump',
//     'player:land' { speed }, 'player:roll', 'traversal:fire' | 'traversal:attach' | 'traversal:release'
//     { boost? } | 'traversal:combo' { count } (core/events.ts; app/features/traversal.ts emits them OUTDOORS),
//     the first event of a kind switches the derived version of that kind off outdoors, so nothing plays twice;
//     indoors (interiors, tunnels) the derived version keeps running.
//   * UI: panel open / close (bus 'ui:panel' from Game.blockInput), button ticks, waypoint confirm, net error;
//     fact discovered / stamp collected (facts service), quest start / objective / complete / medal, field-goal
//     kicks, countdown beeps of the multiplayer activities, Class Rush round start (quests service); bus doors.
//   * positional emitters inside the loop budget: sprinklers (while the ambient feature runs them), street
//     lamp hum at night (thinned to one lamp per 36 m cell), the ambient buses' idle. Fountains go through the
//     director's nearest-water bed (the module header allows either).
//   * Powell Library bells: the cupola chimes every hour from 7 am to 10 pm LA time (the sky's clock), heard across
//     campus from the cupola (positional, rolls off over ~700 m); never on load, only when an hour turns.
//   * recorded takes (audio/samples.ts) replace their recipes once downloaded; state().samples says which.
//   * menu: Settings › Sound (master / effects / ambience / interface sliders + mute, persisted in "ucw.audio").
// Test hooks: window.__game.audio { state(), levels(ms), play(name), setCrowdForTest(v) }.
import type { ZoneId } from '../../../../shared/types.ts';
import type { QualityPreset } from '../../../../shared/protocol-ext.ts';
import {
  AUDIO_BUDGET, BEDS, createAudio, createAudioSettings, isSoundName, landingFor, dayness, RECIPES,
  type AmbienceState, type AudioKit, type AudioSettingsWidget, type IndoorKind, type LoopHandle, type OneShotName, type PlayOpts,
  type SoundName, type Surface,
} from '../../audio/index.ts';
import { GroundSurfaceIndex, indoorKindOf } from '../../audio/groundSurface.ts';
import { laClock } from '../../ambient/state.ts';
import { LANDMARKS } from '../../world/landmarks.ts';
import type { AppContext } from '../context.ts';
import { ambientService, stadiumEventActive } from './ambient.ts';
import { factsService } from './facts.ts';
import { poisService } from './pois.ts';
import { questsService } from './quests.ts';
import { skyService } from './sky.ts';

export interface AudioLevels {
  /** RMS / peak of the master output (post limiter) over the measuring window, linear 0..1, and the RMS in dBFS. */
  rms: number; peak: number; db: number; samples: number;
  /** Target level of every ambience bed that is not silent. */
  beds: Record<string, number>;
}

export interface AudioService {
  /** The live kit (replaced when the graphics preset changes — do not keep it). */
  kit(): AudioKit;
  /** One-shot by recipe name (UI / sport sounds of other features). -1 = not played (locked, muted context, unknown). */
  play(name: OneShotName, opts?: PlayOpts): number;
  /** Positional one-shot in zone coordinates. */
  playAt(name: OneShotName, x: number, y: number, z: number, opts?: PlayOpts): number;
  state(): Record<string, unknown>;
  levels(ms?: number): Promise<AudioLevels>;
}
export const audioService = (ctx: AppContext): AudioService | undefined => ctx.services.get('audio') as AudioService | undefined;

const STADIUM_ZONES: readonly ZoneId[] = ['rosebowl', 'jrs'];
const CLEAR = { condition: 'clear', precipMmH: 0, windSpeedMs: 0 as number | null };
const LAMP_CELL = 36, LAMP_MAX = 160;
const NODE_FACTORIES = ['createGain', 'createBiquadFilter', 'createBufferSource', 'createOscillator', 'createPanner', 'createStereoPanner',
  'createConvolver', 'createDynamicsCompressor', 'createWaveShaper', 'createDelay', 'createAnalyser'] as const;
/** Panels whose open / close is not a "panel" to the ear (camera hand-overs). */
const QUIET_PANELS = new Set(['minigame', 'look', 'photo']);

type LooseBus = { on(type: string, fn: (payload: Record<string, unknown> | undefined) => void): () => void };

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const s = game.state, player = game.player;

  // ---- kit lifecycle -------------------------------------------------------------------------------
  /** AudioNodes created since the context exists, per factory (test statistics: CPU cost is node count). */
  const nodes: Record<string, number> = {};
  /** One-shots actually started, per recipe (test statistics). */
  const played: Record<string, number> = {};
  const Ctor = (globalThis as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext }).AudioContext
    ?? (globalThis as { webkitAudioContext?: new () => AudioContext }).webkitAudioContext;
  const contextFactory = Ctor ? (): BaseAudioContext => {
    const c = new Ctor() as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const k of Object.keys(nodes)) delete nodes[k];
    for (const f of NODE_FACTORIES) {
      const orig = c[f];
      if (typeof orig !== 'function') continue;
      c[f] = (...a: unknown[]) => { nodes[f] = (nodes[f] ?? 0) + 1; return orig.apply(c, a); };
    }
    return c as unknown as BaseAudioContext;
  } : undefined;

  let kit!: AudioKit;
  let widget: AudioSettingsWidget | null = null;
  let analyser: AnalyserNode | null = null;
  const slot = document.createElement('div');
  slot.id = 'set-audio';
  slot.className = 'gp-set-audio';
  const heading = document.createElement('h3');
  heading.textContent = 'Sound';
  heading.style.cssText = 'margin:14px 0 8px;font-size:15px;';
  slot.append(heading);

  const build = (preset: QualityPreset, unlockNow: boolean): void => {
    kit = createAudio({ preset, ...(contextFactory ? { contextFactory } : {}) });
    // statistics: count what really started (footsteps and the director call the engine directly)
    const e = kit.engine, play = e.play.bind(e), playAt = e.playAt.bind(e);
    e.play = (name, opts) => { const v = play(name, opts); if (v >= 0) played[name] = (played[name] ?? 0) + 1; return v; };
    e.playAt = (name, x, y, z, opts) => { const v = playAt(name, x, y, z, opts); if (v >= 0) played[name] = (played[name] ?? 0) + 1; return v; };
    e.installUnlock();
    if (unlockNow) e.unlock(); // the page already had its gesture (preset switched in the menu)
    analyser = null;
    widget?.dispose();
    widget = createAudioSettings(e);
    slot.append(widget.el);
  };
  build(ctx.quality, false);
  const graphics = document.getElementById('set-graphics');
  if (graphics?.parentElement) graphics.parentElement.insertBefore(slot, graphics);
  else console.warn('[audio] menu slot #set-graphics not found, so sound settings are not mounted');

  game.bus.on('quality:changed', ({ settings }) => {
    if (settings.preset === kit.engine.preset) return;
    const wasUnlocked = kit.engine.unlocked;
    dropEmitters();
    kit.dispose();
    build(settings.preset, wasUnlocked);
  });

  const play = (name: OneShotName, opts?: PlayOpts): number => kit.engine.play(name, opts);

  // ---- positional emitters ---------------------------------------------------------------------------
  const emitters: LoopHandle[] = [];
  const busLoops: LoopHandle[] = [];
  let emitterKey = '', lampCount = 0, sprinklerCount = 0;
  function dropEmitters(): void {
    for (const h of emitters) h.stop(0.3);
    emitters.length = 0; busLoops.length = 0; emitterKey = ''; lampCount = sprinklerCount = 0;
  }
  const lampsOf = new Map<ZoneId, [number, number][]>();
  const lamps = (zone: ZoneId): [number, number][] => {
    let list = lampsOf.get(zone);
    if (!list) {
      list = [];
      const seen = new Set<string>();
      for (const p of poisService(ctx)?.file.pois ?? []) {
        if (p.zone !== zone || p.kind !== 'street_lamp' || list.length >= LAMP_MAX) continue;
        const key = `${Math.floor(p.pos[0] / LAMP_CELL)},${Math.floor(p.pos[1] / LAMP_CELL)}`;
        if (seen.has(key)) continue;
        seen.add(key); list.push([p.pos[0], p.pos[1]]);
      }
      if (poisService(ctx)) lampsOf.set(zone, list);
    }
    return list;
  };
  const syncEmitters = (outdoor: boolean, night: boolean): void => {
    const e = kit.engine, amb = ambientService(ctx);
    const spr = outdoor ? amb?.sprinklers() : undefined, buses = outdoor ? amb?.buses() : undefined;
    const key = !e.unlocked || !outdoor ? '' : `${s.zone}|${night ? 1 : 0}|${spr?.on ? spr.spots.length : 0}|${buses?.length ?? 0}`;
    if (key === emitterKey) return;
    dropEmitters();
    emitterKey = key;
    if (!key) return;
    const w = ctx.world(s.zone);
    // first registered, first served inside the loop budget: buses, then sprinklers, then lamps
    for (const b of buses ?? []) { const h = e.startLoopAt('amb.busIdle', b.x, b.y + 1.2, b.z, { gain: 0.8 }); if (h) { emitters.push(h); busLoops.push(h); } }
    if (spr?.on) for (const p of spr.spots) { const h = e.startLoopAt('amb.sprinkler', p[0], w.terrainAt(p[0], p[1]) + 0.3, p[1]); if (h) { emitters.push(h); sprinklerCount++; } }
    if (night) for (const p of lamps(s.zone)) { const h = e.startLoopAt('amb.lampHum', p[0], w.terrainAt(p[0], p[1]) + 4, p[1]); if (h) { emitters.push(h); lampCount++; } }
  };

  // ---- world lookups (cached per zone) ---------------------------------------------------------------
  const surfaces = new Map<ZoneId, GroundSurfaceIndex>();
  const surfaceIndex = (zone: ZoneId): GroundSurfaceIndex | null => {
    let idx = surfaces.get(zone);
    if (!idx) {
      const data = game.zoneData(zone);
      if (!data) return null;
      idx = new GroundSurfaceIndex(data, zone === 'ucla' ? 'concrete' : 'grass');
      surfaces.set(zone, idx);
    }
    return idx;
  };
  const fountainsOf = new Map<ZoneId, { x: number; z: number; inverted: boolean }[]>();
  const fountains = (zone: ZoneId): { x: number; z: number; inverted: boolean }[] => {
    let list = fountainsOf.get(zone);
    if (!list) {
      list = (poisService(ctx)?.file.pois ?? []).filter((p) => p.zone === zone && p.kind === 'fountain')
        .map((p) => ({ x: p.pos[0], z: p.pos[1], inverted: /inverted/i.test(p.name ?? '') }));
      if (poisService(ctx)) fountainsOf.set(zone, list);
    }
    return list;
  };

  // ---- per frame -------------------------------------------------------------------------------------
  const amb: AmbienceState = {
    zone: s.zone, indoor: null, timeOfDay: 30, weather: CLEAR, nearWater: Infinity, waterKind: 'basin',
    speed: 0, heightAboveGround: 0, crowd: 0, edgeDistance: undefined,
  };
  const feel = { step: false, jump: false, land: false };
  const landing = { name: 'move.landSoft' as SoundName, gain: 1 };
  const landOpts: PlayOpts = { gain: 1 };
  let lastX = 0, lastY = 0, lastZ = 0, havePos = false, speed = 0, vy = 0, airTime = 0, wasGrounded = true;
  let slow = 1, surface: Surface = 'concrete', indoor: IndoorKind | null = null, crowdTest: number | null = null;
  let countdownLeft = -1, countdownPhase = '';
  const resetMotion = (): void => { havePos = false; speed = 0; vy = 0; airTime = 0; wasGrounded = true; kit.wind.setSpeed(0); };
  game.bus.on('scene:changed', ({ id, previous }) => {
    resetMotion();
    if (id === 'ride:bus' || previous === 'ride:bus') play('world.busDoor');
  });

  const everySlow = (): void => {
    const scene = game.scenes.current, outdoor = !!scene?.outdoor && scene.id !== 'ride:bus', x = s.pos[0], z = s.pos[2];
    const dormRoom = scene?.id.startsWith('dorm:') ? (scene as unknown as { roomAt?(x: number, z: number): { kind?: string } | null }).roomAt?.(x, z)?.kind : null;
    indoor = indoorKindOf(scene?.id ?? null, outdoor, dormRoom);
    const sky = skyService(ctx);
    amb.zone = s.zone; amb.indoor = indoor;
    amb.timeOfDay = sky?.state.sunElevationDeg ?? 30;
    amb.weather = sky?.weather() ?? ctx.weather.get(s.zone) ?? CLEAR;
    amb.nearWater = Infinity; amb.waterKind = 'basin';
    amb.edgeDistance = undefined;
    amb.crowd = crowdTest ?? (outdoor && STADIUM_ZONES.includes(s.zone) && stadiumEventActive(ctx) ? 0.8 : 0);
    if (outdoor) {
      for (const f of fountains(s.zone)) {
        const d = Math.hypot(f.x - x, f.z - z);
        if (d < amb.nearWater) { amb.nearWater = d; amb.waterKind = f.inverted ? 'inverted' : 'basin'; }
      }
      const b = game.zoneData(s.zone)?.bounds;
      if (b) amb.edgeDistance = Math.max(0, Math.min(x - b.minX, b.maxX - x, z - b.minZ, b.maxZ - z));
      surface = surfaceIndex(s.zone)?.at(x, z) ?? 'concrete';
      // on a landmark / POI surface above the bare terrain (steps, stands, bridges): hard ground — brick on campus
      if (surface !== 'brick' && player.groundY - ctx.world(s.zone).terrainAt(x, z) > 0.25) surface = s.zone === 'ucla' ? 'brick' : 'concrete';
    } else surface = indoor === 'tunnel' ? 'tunnel' : 'wood';
    kit.wind.scale = indoor === 'bus' ? 0 : indoor ? 0.3 : 1;
    kit.footsteps.wetness = outdoor ? sky?.wetness.value ?? 0 : 0;
    syncEmitters(outdoor, dayness(amb.timeOfDay) < 0.3);
    countdownBeeps();
    powellBells(outdoor);
  };

  /** Powell's cupola: over the middle of the library's own collision boxes (landmark manifest), ~30 m up. */
  const powell = LANDMARKS.find((l) => l.slug === 'powell_library');
  const powellAt = powell && powell.solids.length ? {
    x: (Math.min(...powell.solids.map((b) => b[0])) + Math.max(...powell.solids.map((b) => b[1]))) / 2,
    z: (Math.min(...powell.solids.map((b) => b[2])) + Math.max(...powell.solids.map((b) => b[3]))) / 2,
  } : null;
  let bellHour = -1;
  const BELLS_FIRST = 7, BELLS_LAST = 22;
  /** Ring the hour once when the LA clock of the sky turns it (7 am to 10 pm), outdoors on campus. */
  const powellBells = (outdoor: boolean): void => {
    const t = skyService(ctx)?.state.timeMs ?? Date.now();
    const hour = Math.floor(laClock(t).hourLA);
    if (hour === bellHour) return;
    const first = bellHour === -1;
    bellHour = hour;
    if (first || !powellAt || !outdoor || s.zone !== 'ucla' || hour < BELLS_FIRST || hour > BELLS_LAST) return;
    kit.engine.playAt('world.powellBells', powellAt.x, ctx.world('ucla').terrainAt(powellAt.x, powellAt.z) + 30, powellAt.z);
  };

  /** 3-2-1 beeps and the "go" of the multiplayer activities (Bruin Bear Tag countdown, Hide and Seek hiding phase). */
  const countdownBeeps = (): void => {
    const lobby = questsService(ctx)?.manager.getState().lobby;
    const tag = lobby?.tag, hs = lobby?.hs;
    const phase = tag ? `tag:${tag.phase}` : hs ? `hs:${hs.phase}` : '';
    const counting = tag?.phase === 'countdown' || hs?.phase === 'hiding';
    if (phase !== countdownPhase) {
      if (countdownPhase === 'tag:countdown' && phase === 'tag:playing') play('ui.countdownGo');
      if (countdownPhase === 'hs:hiding' && phase === 'hs:seeking') play('ui.countdownGo');
      countdownPhase = phase; countdownLeft = -1;
    }
    if (!counting || !lobby) return;
    const left = Math.ceil(((tag ?? hs)!.phaseEndsAt - (Date.now() + lobby.clockOffset)) / 1000);
    if (left !== countdownLeft && left >= 1 && left <= 3) play('ui.countdown');
    countdownLeft = left;
  };

  game.addSystem((dt) => {
    const e = kit.engine;
    e.setListenerFromCamera(game.camera);
    e.update(dt);
    if (!s.started || !(dt > 0)) return;
    slow += dt;
    if (slow >= 0.25) { slow = 0; everySlow(); }

    // motion from the controller's result (works for walking, falling, bus rides and, later, swinging)
    const px = s.pos[0], py = s.pos[1], pz = s.pos[2];
    const dx = px - lastX, dy = py - lastY, dz = pz - lastZ, dist = Math.hypot(dx, dy, dz);
    const jumped = !havePos || dist > Math.max(6, 70 * dt); // teleport / scene change, not movement
    lastX = px; lastY = py; lastZ = pz; havePos = true;
    if (jumped) { speed = 0; vy = 0; airTime = 0; wasGrounded = true; }
    else {
      speed += (dist / dt - speed) * Math.min(1, dt * 10);
      const height = py - player.groundY, grounded = height < 0.12;
      if (grounded) {
        if (!wasGrounded && airTime > 0.18 && !(feel.land && !indoor)) {
          landingFor(-vy, landing);
          landOpts.gain = landing.gain;
          play(landing.name as OneShotName, landOpts);
        }
        airTime = 0;
      } else {
        if (wasGrounded && dy / dt > 0.5 && !(feel.jump && !indoor)) play('move.jump');
        airTime += dt;
        vy = dy / dt;
      }
      wasGrounded = grounded;
      amb.heightAboveGround = indoor ? 0 : Math.max(0, height);
      if (!(feel.step && !indoor) && indoor !== 'bus') kit.footsteps.update(dt, player.speed, grounded, surface);
    }
    amb.speed = speed;
    kit.wind.setSpeed(speed);
    kit.director.update(amb, dt);

    // the ambient buses carry their idle loop around
    if (busLoops.length) {
      const buses = ambientService(ctx)?.buses();
      if (buses) for (let i = 0; i < busLoops.length && i < buses.length; i++) busLoops[i].setPosition(buses[i].x, buses[i].y + 1.2, buses[i].z);
    }
  });

  // ---- game-feel adapter (traversal stage) -------------------------------------------------------------
  const loose = game.bus as unknown as LooseBus;
  const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  loose.on('player:step', (p) => { feel.step = true; kit.footsteps.step(typeof p?.surface === 'string' && p.surface in { grass: 1, concrete: 1, brick: 1, wood: 1, tunnel: 1 } ? p.surface as Surface : surface, num(p?.intensity, 1)); });
  loose.on('player:jump', () => { feel.jump = true; play('move.jump'); });
  loose.on('player:land', (p) => { feel.land = true; landingFor(num(p?.speed, 3), landing); landOpts.gain = landing.gain; play(landing.name as OneShotName, landOpts); });
  loose.on('player:roll', () => { play('move.roll'); });
  loose.on('traversal:fire', () => { play('grapple.fire'); });
  loose.on('traversal:attach', () => { play('grapple.attach'); });
  loose.on('traversal:release', (p) => { play(p?.boost ? 'grapple.boost' : 'grapple.release'); });
  loose.on('traversal:combo', (p) => { const n = num(p?.count, 0); if (n >= 2) play('grapple.combo', { note: n - 1 }); }); // count 0 = the chain ended

  // ---- UI ----------------------------------------------------------------------------------------------
  game.bus.on('ui:panel', ({ reason, open }) => { if (!QUIET_PANELS.has(reason)) play(open ? 'ui.open' : 'ui.close'); });
  game.bus.on('waypoint:changed', ({ waypoint }) => { if (waypoint && !waypoint.quest && !waypoint.rush) play('ui.confirm'); });
  game.bus.on('net:error', () => { play('ui.error'); });
  document.addEventListener('click', (ev) => {
    const t = ev.target as Element | null;
    if (t?.closest?.('button, [role="button"], [role="tab"], summary, select, input[type="checkbox"], input[type="radio"]') && !t.closest('.audio-settings')) play('ui.tick');
  }, { capture: true, passive: true });

  // facts: card shown for a new fact, stamp collected (looked up now: the facts feature registers earlier)
  factsService(ctx)?.onChange((c) => { if (c.type === 'fact') play('ui.fact'); else if (c.type === 'stamp') play('ui.stamp'); });

  // quests: start / objective / complete + medal, field-goal kicks; Class Rush round start for players who opted in
  const quests = questsService(ctx);
  if (quests) {
    const snap = (): { startedAt: number; index: number; taken: number; good: number; result: number } => {
      const st = quests.manager.getState(), i = st.solo;
      return { startedAt: i?.startedAt ?? 0, index: i?.index ?? 0, taken: i?.progress.kicksTaken ?? 0, good: i?.progress.kicksGood ?? 0, result: st.lastResult?.at ?? 0 };
    };
    let prev = snap();
    quests.manager.subscribe((st) => {
      const cur = snap();
      if (cur.startedAt && cur.startedAt !== prev.startedAt) play('quest.start');
      else if (cur.startedAt && cur.index > prev.index && st.solo?.status === 'active') play('quest.objective');
      else if (cur.startedAt && cur.taken > prev.taken) {
        play('sport.kick');
        if (cur.good > prev.good) play('world.cheer', { delay: 1.4, gain: 0.8 }); else play('sport.doink', { delay: 1.2, gain: 0.7 });
      }
      if (cur.result && cur.result !== prev.result) {
        play('quest.complete');
        const medal = st.lastResult?.medal;
        if (medal === 'gold' || medal === 'silver' || medal === 'bronze') play(`medal.${medal}`, { delay: 1.1 });
      }
      prev = cur;
    });
    game.bus.on('net:game', ({ event }) => {
      if (!quests.manager.getState().rush.optedIn) return;
      if (event === 'round-start') play('ui.countdownGo'); else if (event === 'round-won') play('quest.objective');
    });
  }

  // ---- service + test hooks ------------------------------------------------------------------------------
  const tap = (): AnalyserNode | null => {
    const e = kit.engine, out = e.output, c = e.context;
    if (!out || !c) return null;
    if (!analyser) {
      analyser = c.createAnalyser();
      analyser.fftSize = 2048;
      out.connect(analyser);
    }
    return analyser;
  };
  const buf = new Float32Array(2048);
  const bedTargets = (): Record<string, number> => {
    const out: Record<string, number> = {};
    BEDS.forEach((b, i) => { const t = kit.director.targets[i]; if (t > 0.004) out[b] = Math.round(t * 1000) / 1000; });
    return out;
  };
  const levels = async (ms = 800): Promise<AudioLevels> => {
    const a = tap();
    let sum = 0, n = 0, peak = 0, samples = 0;
    const until = performance.now() + Math.max(0, ms);
    while (a) {
      a.getFloatTimeDomainData(buf);
      for (let i = 0; i < buf.length; i++) { const v = buf[i]; sum += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
      n += buf.length; samples++;
      if (performance.now() >= until) break;
      await new Promise((r) => setTimeout(r, 45)); // ~ one analyser window (2048 samples at 44.1 / 48 kHz)
    }
    const rms = n ? Math.sqrt(sum / n) : 0;
    return { rms, peak, db: rms > 0 ? 20 * Math.log10(rms) : -Infinity, samples, beds: bedTargets() };
  };
  const state = (): Record<string, unknown> => {
    const e = kit.engine;
    let total = 0;
    for (const k of Object.keys(nodes)) total += nodes[k];
    return {
      available: e.available, unlocked: e.unlocked, context: (e.context as AudioContext | null)?.state ?? null, sampleRate: e.context?.sampleRate ?? null,
      preset: e.preset, voices: e.activeVoices, voiceCap: e.voiceCap, loops: e.activeLoops, loopCap: AUDIO_BUDGET[e.preset].loops, registeredLoops: e.registeredLoops,
      zone: amb.zone, indoor: amb.indoor, surface, speed: Math.round(speed * 100) / 100, heightAboveGround: Math.round(amb.heightAboveGround * 100) / 100,
      sunElevation: Math.round(amb.timeOfDay * 10) / 10, weather: amb.weather.condition, nearWater: Number.isFinite(amb.nearWater) ? Math.round(amb.nearWater) : null, waterKind: amb.waterKind,
      edgeDistance: amb.edgeDistance === undefined ? null : Math.round(amb.edgeDistance), crowd: amb.crowd, wetness: kit.footsteps.wetness, windScale: kit.wind.scale,
      beds: bedTargets(), bedsPlaying: BEDS.filter((b) => kit.director.playing(b)),
      emitters: { lamps: lampCount, sprinklers: sprinklerCount, buses: busLoops.length },
      settings: { ...e.getSettings() }, played: { ...played }, feelEvents: { ...feel },
      /** AudioNodes created since the context was made (cumulative; one-shots and grains free theirs when they end). */
      nodesCreated: { total, ...nodes },
      settingsMounted: !!document.getElementById('set-audio')?.querySelector('.audio-settings'),
      /** Recorded takes: enabled, decoded ones, beds currently playing their take instead of the recipe. */
      samples: e.sampleState(),
      bells: { hour: bellHour, at: powellAt },
    };
  };
  const service: AudioService = {
    kit: () => kit,
    play,
    playAt: (name, x, y, z, opts) => kit.engine.playAt(name, x, y, z, opts),
    state, levels,
  };
  ctx.services.set('audio', service);

  ctx.testApi.audio = {
    state, levels,
    /** Play any one-shot recipe by name ("ui.confirm", "medal.gold" ...). Returns the voice index or -1. */
    play: (name: string, opts?: PlayOpts) => (isSoundName(name) && !RECIPES[name].loop ? play(name as OneShotName, opts) : -1),
    /** One-shot names (for the sweep). */
    names: () => Object.keys(RECIPES).filter((n) => !RECIPES[n as SoundName].loop),
    /** TEST ONLY: force the stadium crowd level (0..1; null = back to the real rule). */
    setCrowdForTest: (v: number | null) => { crowdTest = v === null ? null : Math.max(0, Math.min(1, Number(v) || 0)); slow = 1; },
  };
}
