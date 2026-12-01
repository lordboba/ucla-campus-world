// Feature wiring: the FIRST MINUTE (client/src/intro) - spawn framing at the Bruin Bear, the ~30 s skippable
// learn-by-doing intro for first-time players, the "What next?" card and the one-time contextual tips.
// Nothing is ever locked: the step chips only watch what the player does (real game events), every step has a
// time-out, Skip (button / Backspace) is always there, and the base start screen stays as it is.
//
//   - spawn view: spawnShot(player position, [Bruin Bear, Royce Hall, Pauley Pavilion]) from the landmark
//     registry (ctx.services 'landmarks'), applied when the game starts at the campus spawn.
//   - steps: look, walk, sprint, jump, swing (only when ctx.services 'traversal' exists; otherwise the step is
//     passed over), open the map. Fed from the camera / position deltas, the game-feel bus events
//     ('player:jump', 'traversal:attach' / 'traversal:release') and 'ui:map'.
//   - "What next?": a ghost race to Royce Hall (minigames feature; the Swing Time Trials quest without it), the
//     Bruin Bear plaque (waypoint to the real fact marker), the bus to the Rose Bowl (waypoint to the nearest stop),
//     or "Just explore". The card is a dialog (input is held while it is up, like every panel of the game); it
//     waits for the map to close, leaves on Esc and by itself after 45 s.
//   - replay: Menu > "Replay intro"; the 'seen' flag is persisted by the module (localStorage 'ucw.intro.v1').
//   - tips: first quest board, first plaque, first time indoors, first rain (real weather) - one at a time, at
//     most one per 45 s, never during a quest / minigame / the intro, Menu > Settings > "Show tips".
//   - automated browsers (navigator.webdriver) do not get the automatic intro / tips unless the page is opened
//     with ?intro=1, so the other end-to-end suites keep their clean HUD; ?intro=0 switches both off for anybody.
// Test helpers: window.__game.intro (bottom of this file). Service: ctx.services 'intro'.
import * as THREE from 'three';
import {
  DEFAULT_SUGGESTIONS, IntroExperience, showTip, spawnShot, TIP_TEXT,
  type IntroEvent, type IntroSuggestion, type SpawnLandmark, type TipId,
} from '../../intro/index.ts';
import { INTRO_KEY as INTRO_KEY_NAME } from '../../intro/storage.ts';
import { createObjectiveBeacon } from '../../quests/index.ts';
import type { ObjectiveBeacon } from '../../quests/index.ts';
import type { BusTravel } from '../../bus/travel.ts';
import type { AppContext } from '../context.ts';
import { landmarkList } from './interiorsPlus.ts';
import { questsService } from './quests.ts';
import { TUNNELS_INTERIOR } from './tunnels.ts';

/** What other features get from ctx.services.get('intro'). */
export interface IntroService {
  readonly active: boolean;
  /** True while the step chips (look, walk, sprint, jump, swing, map) are running: other features hold their own prompts back. */
  readonly teaching: boolean;
  replay(): void;
  skip(): void;
}
export const introService = (ctx: AppContext): IntroService | undefined => ctx.services.get('intro') as IntroService | undefined;

const LANDMARK_HEIGHT: Record<string, number> = { 'bruin-bear': 3, 'royce-hall': 40, 'pauley-pavilion': 22 };
const BLOCK = 'intro-card';

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const s = game.state;
  const query = new URLSearchParams(location.search);
  const flag = query.get('intro');
  // automation keeps a clean HUD unless it asks for the intro (see the header)
  const auto = flag === '1' || (flag !== '0' && !(navigator as { webdriver?: boolean }).webdriver);
  const hasTraversal = (): boolean => ctx.services.has('traversal');
  const traversal = (): { reducedMotion?(): boolean; world?(z?: string): { anchors: ReadonlyArray<{ x: number; y: number; z: number }> } | undefined } | undefined =>
    ctx.services.get('traversal') as ReturnType<typeof traversal>;
  const minigames = (): { start?(id: string, opts?: Record<string, unknown>): Promise<{ ok: boolean }>; active?(): string | null } | undefined =>
    ctx.services.get('minigames') as ReturnType<typeof minigames>;
  const audio = (name: string): void => { try { (ctx.services.get('audio') as { play?(n: string): number } | undefined)?.play?.(name); } catch { /* optional */ } };
  const travel = ctx.services.get('travel') as BusTravel | undefined;

  // ------------------------------------------------------------------ suggestions (wording follows what the game has)
  const suggestions: IntroSuggestion[] = DEFAULT_SUGGESTIONS.map((x) => (x.id === 'royce-race' && !hasTraversal()
    ? { ...x, title: 'Race to Royce Hall', blurb: 'An on-foot time trial through the rings against a ghost. Beat it if you can.' } : { ...x }));

  let beacon: ObjectiveBeacon | null = null;
  let beaconPos: { x: number; y: number; z: number } | null = null;
  let cardUp = false, cardHeld = false;
  /** Panels / menus that are open right now (Game.blockInput reasons, without the intro's own card): the intro hides and waits. */
  const panels = new Set<string>();
  let paused = false;
  let lastShot: { yaw: number; pitch: number; inView: string[] } | null = null;
  let lastSuggestion: string | null = null;

  const intro = new IntroExperience({
    root: game.ui.root,
    suggestions,
    director: { ...(hasTraversal() ? {} : { skipSteps: ['swing'] as const }) },
    reducedMotion: (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) || traversal()?.reducedMotion?.() === true,
    hooks: {
      sfx: (id) => audio(id === 'ui-confirm' ? 'ui.confirm' : id === 'ui-open' ? 'ui.open' : 'ui.close'),
      beacon: (pos) => {
        beaconPos = pos ? { x: pos.x, y: pos.y, z: pos.z } : null;
        if (!pos) { beacon?.dispose(); beacon = null; syncMark(); return; }
        const ext = game.exterior('ucla');
        if (!ext) return;
        // a tall, wide light beam that starts AT the anchor (its bright end) and rises over the roofs into the sky
        beacon ??= createObjectiveBeacon({ radius: 5, height: 80, quality: ctx.quality });
        beacon.object.position.set(pos.x, pos.y, pos.z);
        ext.scene.add(beacon.object);
      },
      // the HUD has no Map button: the minimap (a click opens the map) and the touch Map button pulse
      pulseMapButton: (on) => { for (const el of [game.ui.minimap.el.querySelector('.minimap'), document.getElementById('touch-map')]) el?.classList.toggle('ucw-map-pulse', on); },
      onCard: () => { cardUp = true; syncCard(); },
      onSuggestion: (id) => { lastSuggestion = id; queueMicrotask(() => suggest(id)); },
      onDone: () => { cardUp = false; syncCard(); beacon?.dispose(); beacon = null; },
    },
  });
  // On-screen marker of the swing anchor: a ring + "Swing here" on the anchor while it is in view, an arrow on the
  // screen edge pointing to it while it is not (the beam alone was missed by the playtesters).
  const mark = document.createElement('div');
  mark.className = 'ucw-anchor-mark'; mark.hidden = true; mark.setAttribute('aria-hidden', 'true');
  const markArrow = document.createElement('i'), markText = document.createElement('span');
  markText.textContent = 'Swing here';
  mark.append(markArrow, markText);
  game.ui.root.append(mark);
  const markV = new THREE.Vector3();
  function syncMark(): void {
    const pos = beaconPos;
    if (!pos || paused || !intro.active || s.interior) { mark.hidden = true; return; }
    const w = window.innerWidth, h = window.innerHeight;
    markV.set(pos.x, pos.y, pos.z).project(game.camera);
    const behind = markV.z > 1;
    let x = (markV.x * 0.5 + 0.5) * w, y = (-markV.y * 0.5 + 0.5) * h;
    if (behind) { x = w - x; y = h / 2; } // behind the camera: point to the side to turn to, level
    const mx = 44, top = 64, bottom = h - (game.ui.touch ? 150 : 110);
    const off = behind || x < mx || x > w - mx || y < top || y > bottom;
    if (off) {
      // slide the point along the ray from the screen centre until it meets the safe box
      let dx = x - w / 2, dy = y - h / 2;
      if (Math.hypot(dx, dy) < 1) { dx = 0; dy = 1; } // straight behind: point down (turn around)
      const k = Math.min(dx !== 0 ? (w / 2 - mx) / Math.abs(dx) : Infinity, dy !== 0 ? (dy > 0 ? bottom - h / 2 : h / 2 - top) / Math.abs(dy) : Infinity);
      x = w / 2 + dx * k; y = h / 2 + dy * k;
      markArrow.style.transform = `rotate(${Math.atan2(dy, dx) + Math.PI / 2}rad)`;
    }
    mark.classList.toggle('off', off);
    mark.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    mark.hidden = false;
  }

  const style = document.createElement('style');
  style.textContent = '#ui.ucw-paused .ucw-intro, #ui.ucw-paused .ucw-next, #ui.ucw-paused .ucw-anchor-mark { display: none !important; } '
    + '.ucw-anchor-mark { position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 2; pointer-events: none !important; } .ucw-anchor-mark[hidden] { display: none; } '
    + '.ucw-anchor-mark i { position: absolute; left: -22px; top: -22px; width: 44px; height: 44px; border-radius: 50%; border: 4px solid #ffd100; box-shadow: 0 0 0 2px rgba(15,28,44,.75), 0 0 16px rgba(255,209,0,.8); animation: ucw-anchor 1s ease-in-out infinite; } '
    + '.ucw-anchor-mark span { position: absolute; left: 0; top: 28px; transform: translateX(-50%); white-space: nowrap; background: rgba(15,28,44,.88); color: #ffd100; font-weight: 800; font-size: 13px; padding: 3px 9px; border-radius: 999px; border: 1px solid rgba(255,209,0,.6); } '
    + '.ucw-anchor-mark.off i { border: 0; border-radius: 0; box-shadow: none; left: -20px; top: -20px; width: 40px; height: 40px; background: #ffd100; clip-path: polygon(50% 0, 100% 100%, 50% 72%, 0 100%); filter: drop-shadow(0 0 3px #0f1c2c); animation: none; } '
    + '.ucw-anchor-mark.off span { top: 24px; } '
    + '@keyframes ucw-anchor { 50% { transform: scale(1.25); } } @media (prefers-reduced-motion: reduce) { .ucw-anchor-mark i { animation: none; } } '
    + '.ucw-map-pulse { animation: ucw-map-pulse 1.1s ease-in-out infinite; } @keyframes ucw-map-pulse { 50% { box-shadow: 0 0 0 6px rgba(255, 209, 0, .55); } } @media (prefers-reduced-motion: reduce) { .ucw-map-pulse { animation: none; outline: 3px solid #ffd100; } } @media (max-width: 700px) { #ui .ucw-intro { bottom: 306px; } }'; // phones: the chip sits above the real touch cluster (Swing button)
  document.head.append(style);

  /** The card is a dialog: hold the game input while it is up (and free the mouse), but never over the open map. */
  function syncCard(): void {
    const hold = cardUp && !paused; // #ui.ucw-paused hides the card (and the step chip) while another panel is open
    if (hold !== cardHeld) { cardHeld = hold; game.blockInput(BLOCK, hold); if (hold) game.input.releaseLock(); }
  }

  // ------------------------------------------------------------------ "What next?" -> the real features
  function suggest(id: string): void {
    if (id === 'royce-race') {
      const mg = minigames();
      if (mg?.start) { void mg.start('swing-trial', {}); return; }
      const r = questsService(ctx)?.manager.start('swing-trials');
      if (!r?.ok) game.bus.emit('ui:toast', { text: game.ui.touch ? 'Time trials are on the quest board (Activities › Quests).' : 'Time trials are on the quest board (J).', ms: 3200 });
    } else if (id === 'bear-plaque') {
      const bear = landmarkList(ctx).find((l) => l.id === 'bruin-bear');
      const pos = bearPlaque ?? (bear ? bear.pos : null);
      if (pos) game.setWaypoint({ x: pos[0], z: pos[1], zone: 'ucla', label: 'Bruin Bear plaque: walk up and press E' });
    } else if (id === 'rose-bowl-bus') {
      const stop = (() => { try { return travel?.listStops()[0] ?? null; } catch { return null; } })();
      if (stop) game.setWaypoint({ x: stop.pos[0], z: stop.pos[1], zone: stop.zone, label: `Bus stop ${stop.name}: ride to the Rose Bowl` });
      else game.bus.emit('ui:toast', { text: game.ui.touch ? 'Find a bus stop on the map to ride to the Rose Bowl.' : 'Find a bus stop on the map (M) to ride to the Rose Bowl.', ms: 3600 });
    }
  }
  // the real fact marker of the Bruin Bear (world/facts.json place/bruin-bear)
  let bearPlaque: [number, number] | null = null;
  void fetch('./world/facts.json').then((r) => (r.ok ? r.json() : null)).then((f: { places?: Array<{ id: string; pos?: [number, number] }> } | null) => {
    const p = f?.places?.find((x) => x.id === 'place/bruin-bear');
    if (p?.pos) bearPlaque = p.pos;
  }).catch(() => { /* the landmark position is used instead */ });

  // ------------------------------------------------------------------ spawn view
  function frameSpawn(): void {
    const zone = game.zoneData('ucla');
    if (!zone || s.zone !== 'ucla' || s.interior) return;
    // only when the player really is at the spawn (a returning player could be anywhere later on)
    if (Math.hypot(s.pos[0] - zone.spawn[0], s.pos[2] - zone.spawn[1]) > 12) return;
    const list = landmarkList(ctx), marks: SpawnLandmark[] = [];
    for (const [id, weight] of [['bruin-bear', 1], ['royce-hall', 1.4], ['pauley-pavilion', 1]] as const) {
      const l = list.find((x) => x.id === id && x.zone === 'ucla');
      if (l) marks.push({ name: id, x: l.pos[0], z: l.pos[1], height: LANDMARK_HEIGHT[id] ?? 10, weight });
    }
    if (marks[0]?.name !== 'bruin-bear') { if (bearPlaque) marks.unshift({ name: 'bruin-bear', x: bearPlaque[0], z: bearPlaque[1], height: 3 }); else return; }
    const shot = spawnShot([s.pos[0], s.pos[2]], marks, { aspect: game.camera.aspect, camDist: game.player.camDist });
    game.player.face(shot.yaw);
    game.player.camPitch = shot.pitch;
    lastShot = shot;
  }

  // ------------------------------------------------------------------ events
  const feed = (ev: IntroEvent): void => { if (intro.active) intro.feed(ev); };
  game.bus.on('player:jump', () => feed({ type: 'jumped' }));
  game.bus.on('traversal:attach', () => feed({ type: 'grappleAttached' }));
  game.bus.on('traversal:release', () => feed({ type: 'swingReleased' }));
  // the map reports itself through Game.blockInput('map', open) whichever way it was opened (M, the HUD / touch button, the menu)
  // Any panel (menu, map, Almanac, quest board, scoreboard ...) pauses the intro: the chip / card are hidden and the
  // step timers stop until it closes - the intro no longer draws over a menu or runs out behind it.
  game.bus.on('ui:panel', ({ reason, open }) => {
    if (reason === BLOCK) return;
    if (open) panels.add(reason); else panels.delete(reason);
    paused = panels.size > 0;
    game.ui.root.classList.toggle('ucw-paused', paused);
    if (reason === 'map' && open) feed({ type: 'mapOpened' });
    syncCard(); syncMark();
  });
  // the player went off to do something (a door, the bus, a plaque, a quest board): bow out quietly
  game.bus.on('interact', () => feed({ type: 'interacted' }));
  intro.director.onSignal((sig) => {
    if (sig.type !== 'step' || sig.step !== 'swing') return;
    // an easy anchor in front of the player for the beacon: 10 - 40 m away, 6 - 28 m up
    const anchors = (() => { try { return traversal()?.world?.('ucla')?.anchors ?? []; } catch { return []; } })();
    const fx = -Math.sin(game.player.camYaw), fz = -Math.cos(game.player.camYaw);
    let best: { x: number; y: number; z: number } | null = null, bs = Infinity;
    for (const a of anchors) {
      const dx = a.x - s.pos[0], dz = a.z - s.pos[2], d = Math.hypot(dx, dz), up = a.y - s.pos[1];
      if (d < 10 || d > 40 || up < 6 || up > 28) continue;
      const score = d - ((dx * fx + dz * fz) / d) * 14;
      if (score < bs) { bs = score; best = a; }
    }
    intro.setAnchorHint(best ? { x: best.x, y: best.y, z: best.z } : null);
  });

  let pYaw = game.player.camYaw, pPitch = game.player.camPitch, px = s.pos[0], pz = s.pos[2], air = false;
  let slow = 0, lastInterior: string | null = s.interior;
  game.addSystem((dt) => {
    if (intro.active && !paused) {
      const p = game.player;
      let dyaw = Math.abs(p.camYaw - pYaw);
      if (dyaw > Math.PI) dyaw = Math.PI * 2 - dyaw;
      const look = dyaw + Math.abs(p.camPitch - pPitch);
      if (look > 1e-4 && look < 3) intro.feed({ type: 'looked', radians: look });
      const moved = Math.hypot(s.pos[0] - px, s.pos[2] - pz);
      if (moved > 1e-3 && moved < 6 && (s.anim === 'walk' || s.anim === 'run')) intro.feed({ type: 'moved', metres: moved });
      if (s.anim === 'run' && moved > 1e-3) intro.feed({ type: 'sprinted', seconds: dt });
      // without the traversal feature nothing emits 'player:jump': a rise off the floor is a jump
      if (!hasTraversal()) { const up = p.position.y - p.groundY > 0.35; if (up && !air) intro.feed({ type: 'jumped' }); air = up; }
      beacon?.update(performance.now() / 1000);
      intro.update(dt);
      syncMark();
    } else if (!mark.hidden) syncMark();
    pYaw = game.player.camYaw; pPitch = game.player.camPitch; px = s.pos[0]; pz = s.pos[2];
    // ---- tips (cheap, ~2 Hz)
    slow += dt;
    if (slow < 0.5) return;
    slow = 0;
    if (!tipsAuto || !s.started) return;
    if (s.interior !== lastInterior) { lastInterior = s.interior; indoorsPending = !!s.interior && s.interior !== TUNNELS_INTERIOR && !s.interior.startsWith('bus:'); }
    // one transient message at a time: a tip waits for the toast that is up (the fact cards wait for both)
    const quiet = !game.ui.root.querySelector('.toast');
    if (indoorsPending && s.interior) { if (quiet && offer('indoors')) indoorsPending = false; } else if (!s.interior) indoorsPending = false;
    if (focusTip) { if (quiet && offer(focusTip)) focusTip = null; }
    const w = ctx.weather.get('ucla');
    if (s.zone === 'ucla' && !s.interior && w && w.source !== 'fallback' && (w.precipMmH > 0 || /rain|drizzle|shower|thunder/i.test(`${w.condition} ${w.description}`)) && quiet) offer('rain');
  });

  // ------------------------------------------------------------------ tips
  const tipsAuto = auto;
  let indoorsPending = false;
  let focusTip: TipId | null = null;
  let lastTip: { id: string; text: string; at: number } | null = null;
  const busyNow = (): { inQuest: boolean; busy: boolean } => ({
    inQuest: (questsService(ctx)?.manager.isBusy() ?? false) || ctx.gameplay.rush.joined || !!minigames()?.active?.(),
    busy: intro.active || !game.input.enabled,
  });
  /** Offer a tip through the module's rules (once ever, one per 45 s, never in a quest / minigame / the intro). */
  function offer(id: TipId): boolean {
    const tip = intro.tips.offer(id, { nowS: performance.now() / 1000, ...busyNow() });
    if (!tip) return false;
    lastTip = { id: tip.id, text: tip.text, at: Date.now() };
    showTip(game.ui.root, tip);
    return true;
  }
  game.bus.on('interact:focus', ({ target }) => {
    if (!tipsAuto || !target) { focusTip = null; return; }
    focusTip = target.kind === 'questBoard' ? 'quest-board' : target.kind === 'fact' ? 'fact-plaque' : null;
    if (focusTip && offer(focusTip)) focusTip = null;
  });

  // ------------------------------------------------------------------ start / replay
  const begin = (): void => {
    // the features finish registering right after this one: frame the shot once the landmark registry is settled
    setTimeout(() => { frameSpawn(); pYaw = game.player.camYaw; pPitch = game.player.camPitch; /* the framing is not the player looking around */ if (auto && s.zone === 'ucla' && !s.interior) intro.maybeStart(); }, 0);
  };
  if (s.started) begin(); else game.bus.once('game:started', begin);

  const menu = ctx.gameplay.menu;
  const page = menu.el.querySelector<HTMLElement>('.gp-menu-page');
  if (page) {
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'menu-replay-intro'; b.className = 'gp-btn'; b.textContent = 'Replay intro';
    b.addEventListener('click', () => { menu.setOpen(false, true); intro.replay(); });
    page.insertBefore(b, page.querySelector('#menu-status'));
  }
  const graphics = document.getElementById('set-graphics');
  if (graphics?.parentElement) {
    const label = document.createElement('label');
    label.className = 'gp-set-tips'; label.style.cssText = 'display:flex;align-items:center;gap:8px;margin:8px 0;font-size:13px';
    const box = document.createElement('input');
    box.type = 'checkbox'; box.id = 'set-tips'; box.checked = intro.tips.enabled;
    box.addEventListener('change', () => intro.tips.setEnabled(box.checked));
    label.append(box, 'Show tips (one-time hints while exploring)');
    graphics.parentElement.insertBefore(label, graphics);
  }

  ctx.services.set('intro', { get active() { return intro.active; }, get teaching() { return intro.director.phase === 'step' || intro.director.phase === 'celebrate'; }, replay: () => intro.replay(), skip: () => intro.skip() } satisfies IntroService);

  // ------------------------------------------------------------------ test helpers (window.__game.intro)
  const visible = (sel: string): boolean => { const el = game.ui.root.querySelector<HTMLElement>(sel); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const state = (): Record<string, unknown> => ({
    active: intro.active, auto, phase: intro.director.phase, step: intro.director.step, index: intro.director.index, progress: intro.director.progress,
    outcomes: { ...intro.director.outcomes }, doneReason: intro.director.doneReason, seen: intro.seen, device: intro.device.device,
    paused, panels: [...panels], anchorMark: mark.hidden ? null : { off: mark.classList.contains('off'), transform: mark.style.transform }, traversal: hasTraversal(), chipVisible: visible('.ucw-intro-chip'), chipTitle: game.ui.root.querySelector('.ucw-intro-title')?.textContent ?? null,
    chipHint: game.ui.root.querySelector('.ucw-intro-hint')?.textContent ?? null, glyphs: [...game.ui.root.querySelectorAll('.ucw-intro-glyphs > *')].map((e) => e.textContent || e.getAttribute('class') || ''),
    cardVisible: visible('.ucw-next'), cardHeld, suggestions: suggestions.map((x) => ({ id: x.id, title: x.title })), lastSuggestion,
    beacon: beacon ? { x: beacon.object.position.x, y: beacon.object.position.y + 26, z: beacon.object.position.z } : null,
    mapPulse: !!document.querySelector('.ucw-map-pulse'), spawnShot: lastShot, camera: { yaw: game.player.camYaw, pitch: game.player.camPitch },
    waypoint: s.waypoint, inputEnabled: game.input.enabled,
  });
  ctx.testApi.intro = {
    state,
    /** Start (or restart) the intro from the first step, like Menu > Replay intro. */
    start: () => { intro.replay(); return state(); },
    skip: () => { intro.skip(); return state(); },
    /** Feed an IntroEvent ({ type: 'looked', radians } | 'moved' | 'sprinted' | 'jumped' | 'grappleAttached' | 'swingReleased' | 'mapOpened' | 'interacted'). */
    simulate: (ev: IntroEvent) => { intro.feed(ev); return state(); },
    /** Pick a card entry by id ('royce-race' | 'bear-plaque' | 'rose-bowl-bus') or 'explore'. */
    choose: (id: string) => { if (id === 'explore') intro.director.closeCard(); else intro.director.choose(id); return state(); },
    /** Forget the persisted 'seen' flag (a reload then shows the intro again to a non-automated browser / with ?intro=1). */
    resetSeen: () => { try { localStorage.removeItem(INTRO_KEY_NAME); return true; } catch { return false; } },
    /** Re-apply the spawn framing (when standing at the campus spawn). */
    frameSpawn: () => { frameSpawn(); return lastShot; },
    tips: {
      /** Offer a tip through the real rules; returns its text, or null with the reason it was held back. */
      fire: (id: TipId) => {
        const before = { enabled: intro.tips.enabled, seen: intro.tips.hasSeen(id), cooldown: intro.tips.cooldown(performance.now() / 1000), ...busyNow() };
        return offer(id) ? { shown: true, text: lastTip?.text ?? null } : { shown: false, why: !before.enabled ? 'disabled' : before.seen ? 'seen' : before.inQuest ? 'in a quest / minigame' : before.busy ? 'busy (intro / panel)' : before.cooldown > 0 ? `rate limit (${Math.ceil(before.cooldown)} s)` : 'unknown tip' };
      },
      state: () => ({ enabled: intro.tips.enabled, auto: tipsAuto, seen: Object.fromEntries((Object.keys(TIP_TEXT) as TipId[]).map((k) => [k, intro.tips.hasSeen(k)])), cooldown: intro.tips.cooldown(performance.now() / 1000), last: lastTip, toast: game.ui.root.querySelector('.ucw-tip')?.textContent ?? null, minGapS: intro.tips.minGapS }),
      setEnabled: (on: boolean) => { intro.tips.setEnabled(on); const box = document.getElementById('set-tips') as HTMLInputElement | null; if (box) box.checked = on; return intro.tips.enabled; },
      reset: () => { intro.tips.reset(); return true; },
    },
  };
}
