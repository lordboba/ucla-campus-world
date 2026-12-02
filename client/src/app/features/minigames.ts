// Feature wiring: the six OPT-IN minigames (client/src/minigames on shared/minigames.ts + shared/replay.ts).
// Free roam stays the default: nothing here runs until the player picks an activity on the quest board's
// "Activities" section or at one of the in-world posts; every round can be left at any moment (Leave / Esc /
// Menu > Leave activity) and only ever hands out COSMETICS through the quests wardrobe (one cosmetics system).
//
//   free-throw      Pauley Free-Throw Shootout: its own small arena scene (stand-in court; Pauley has no interior court)
//   home-run-derby  at the real home plate of Jackie Robinson Stadium (world/jrs-site.json, the landmark model is the backdrop)
//   field-goal      at the real south goal posts of the Rose Bowl, wind from the zone's live weather. The Game Day
//                   quest's kicks are presented by the SAME minigame (questKick(): quest mode, verdicts fed to the quest)
//   swing-trial     ghost races on the quest generator's time-trial courses, fed by the real player (traversal or on foot)
//   scavenger-hunt  daily clue chain over the real facts.json, solved at the real fact markers
//   tunnel-dash     inside the real TunnelScene (imagined layout), fog-of-war map, glow sticks, lights-out, ghost
//
// Leaderboards: C2SMini / S2CMini (server/src/minigames). A timed run is cancelled when the player relocates
// (map teleport, bus ride, door) - the server checks the same on its side.
// Test helpers: window.__game.minigames (bottom of this file). Service: ctx.services 'minigames'.
import * as THREE from 'three';
import { EVENT_SOUNDS } from '../../audio/events.ts';
import type { OneShotName } from '../../audio/recipes.ts';
import { loadFactsData } from '../../facts/index.ts';
import { BASEBALL } from '../../landmarks/jackieRobinson.ts';
import {
  ACTIVITIES, attachDomInput, BestRunStore, buildTunnelGraph, courseFromTrialObjective, courseFromWire, courseToWire, dailySeed, derbyYaw, encodeGhost,
  formatRunTime, generateDash, getActivity, laDateString, launchMinigame, MiniProgress, routePolyline, YD_TO_M,
} from '../../minigames/index.ts';
import type {
  ActivityId, AvatarFactory, BallparkSite, C2SMini, FieldGoalGame, GhostFrame, MiniBoardEntry, MiniCourseWire, MinigameHost, MinigameSession, MiniInput, MiniResult,
  S2CMini, ScavengerApi, SfxName, SwingTrialApi, TrialCourse, TunnelDashApi, TunnelGraph,
} from '../../minigames/index.ts';
import { Avatar } from '../../player/avatar.ts';
import type { PlayerMover } from '../../player/controller.ts';
import type { BoardActivityCard } from '../../quests/index.ts';
import type { Collider } from '../../world/collision.ts';
import { CollisionGrid } from '../../world/collision.ts';
import { makeTextSprite } from '../../world/textSprite.ts';
import { getReward, roofHeightAt, solveKick } from '../../../../shared/quests.ts';
import type { XZ, ZoneId } from '../../../../shared/types.ts';
import type { BusTravel } from '../../bus/travel.ts';
import type { GameScene } from '../../core/sceneManager.ts';
import type { AppContext } from '../context.ts';
import { discoverQuietly } from './interiorsPlus.ts';
import { questsService } from './quests.ts';
import { stadiumReturnService } from './stadiumReturn.ts';
import { timedTravelRefusal } from '../../quests/models.ts';
import { TUNNELS_INTERIOR, tunnelsService } from './tunnels.ts';
import { loadJson } from '../../data/json.ts';

const OWNER = 'minigames';
const ARENA_ID = 'arena:free-throw';
const PAULEY_ID = 'way/422876622';
const BLOCK = 'minigame';

export interface StartOptions {
  /** Round seed (default: the clock; the daily seed for hunts / dashes / featured trial courses). */
  seed?: number;
  /** swing-trial: who to race ('own' best, the board's 'top' ghost, the built-in 'pace' ghost, 'none'); default: own > top > pace. */
  race?: 'own' | 'top' | 'pace' | 'none';
  /** swing-trial: course seed of the quest generator (default: the featured course to Royce Hall). */
  course?: number;
  /** scavenger-hunt: 5, 10 or 20 places (default 5); daily = false for a random hunt. */
  length?: number; daily?: boolean;
  /** tunnel-dash */
  variant?: 'normal' | 'lights-out';
  /** Skip the rules card (scripts). */
  skipIntro?: boolean;
  /** Use the instant bus when the activity is in another zone (tests). */
  instantTravel?: boolean;
  /** field-goal: present the Game Day quest's kicks (set by questKick()). */
  quest?: boolean;
}

/** What other features get from ctx.services.get('minigames'). */
export interface MinigamesService {
  /** True while an activity is open (rules card, play or results). */
  active(): ActivityId | null;
  start(id: ActivityId, opts?: StartOptions): Promise<{ ok: boolean; reason?: string }>;
  abandon(): void;
  /** Quest board "Activities" section. */
  boardCards(): BoardActivityCard[];
  /** Game Day: present the quest's kicks with the field-goal minigame. False = cannot right now (the quest overlay opens). */
  questKick(): boolean;
}
export const minigamesService = (ctx: AppContext): MinigamesService | undefined => ctx.services.get('minigames') as MinigamesService | undefined;

/** minigame sfx name -> [audio recipe, gain, pitch] (EVENT_SOUNDS where the audio module names the event). */
const E = EVENT_SOUNDS;
const SFX: Record<SfxName, [OneShotName, number?, number?]> = {
  'ui-tap': [E['ui:tick']], 'ui-open': [E['ui:open']], 'ui-close': [E['ui:close']], countdown: [E['ui:countdown']], go: [E['ui:countdown:go']],
  buzzer: [E['ui:error'], 1, 0.7], 'score-pop': [E['ui:confirm']], 'streak-up': [E['grapple:combo']], 'streak-lost': [E['ui:error'], 0.6],
  'medal-gold': [E['medal:gold']], 'medal-silver': [E['medal:silver']], 'medal-bronze': [E['medal:bronze']], 'personal-best': [E['quest:complete']],
  'crowd-cheer': [E['crowd:cheer']], 'crowd-groan': [E['homerun:ooh'], 1, 0.8], 'crowd-murmur': [E['homerun:ooh'], 0.5],
  'ball-release': [E['player:jump'], 0.6, 1.3], swish: [E['freethrow:swish']], rim: [E['freethrow:rim']], backboard: [E['freethrow:rim'], 1, 0.8], 'ball-bounce': [E['freethrow:bounce']],
  'pitch-release': [E['grapple:fire'], 0.6], 'bat-swing': [E['grapple:release'], 0.7], 'bat-crack': [E['homerun:hit']], 'bat-tick': [E['homerun:hit'], 0.4, 1.5],
  'ball-land': [E['player:land:soft']], 'wall-thud': [E['player:land:hard']],
  'meter-tick': [E['ui:tick']], 'kick-thump': [E['fieldgoal:kick']], doink: [E['fieldgoal:doink']], whistle: [E['ui:confirm'], 1, 1.4],
  checkpoint: [E['quest:objective']], 'split-ahead': [E['ui:confirm'], 0.8, 1.2], 'split-behind': [E['ui:error'], 0.5], 'ghost-pass': [E['grapple:boost']],
  'clue-open': [E['ui:open']], hint: [E['fact:discovered']], warmer: [E['ui:tick'], 1, 1.3], colder: [E['ui:tick'], 1, 0.7], 'plaque-read': [E['fact:stamp']],
  'glow-stick': [E['ui:confirm'], 0.7, 1.5], stamp: [E['fact:stamp']], 'tunnel-reveal': [E['ui:tick'], 0.6, 0.6],
};

const ACCENT: Record<ActivityId, string> = { 'free-throw': '#f2a33a', 'home-run-derby': '#e4572e', 'field-goal': '#5fbf7a', 'swing-trial': '#6fd0e0', 'scavenger-hunt': '#f2c14e', 'tunnel-dash': '#7dffb0' };
const GLYPH: Record<ActivityId, string> = { 'free-throw': 'FT', 'home-run-derby': 'HR', 'field-goal': 'FG', 'swing-trial': 'TT', 'scavenger-hunt': '?', 'tunnel-dash': 'TD' };
/** Activities driven by the real player (they never take the camera). */
const REAL: readonly ActivityId[] = ['swing-trial', 'scavenger-hunt', 'tunnel-dash'];

interface Spot { id: string; activity: ActivityId; zone: ZoneId; where: 'exterior' | 'tunnels'; x: number; z: number; y?: number; label: string; opts?: StartOptions; prop?: THREE.Group; dispose?: () => void }
interface Pilot { target(): [number, number, number] | null; speed: number; air: boolean }
interface Current {
  id: ActivityId; session: MinigameSession; real: boolean; timed: boolean; quest: boolean; sceneId: string;
  cleanups: Array<() => void>; wire?: MiniCourseWire; course?: TrialCourse; graph?: TunnelGraph;
  lastX: number; lastZ: number; huntIndex: number; kicksFed: number; glowShown: number; prevState?: string;
}

class ArenaScene implements GameScene {
  readonly id = ARENA_ID;
  readonly scene = new THREE.Scene();
  readonly collider: Collider = new CollisionGrid();
  constructor() {
    this.scene.background = new THREE.Color(0x101a28);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6a7686, 1.5));
    const sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
    sun.position.set(6, 14, 8);
    this.scene.add(sun);
  }
  enter(): void { /* nothing to register: the minigame owns the arena */ }
  exit(): void { /* nothing */ }
  update(): void { /* the session is updated by the feature's system */ }
}

export async function register(ctx: AppContext): Promise<void> {
  const { game, interiors } = ctx;
  const s = game.state;
  const travel = ctx.services.get('travel') as BusTravel | undefined;
  const toast = (text: string, ms = 3200): void => game.bus.emit('ui:toast', { text, ms });
  const storage: Storage | null = (() => { try { localStorage.setItem('ucw.probe', '1'); localStorage.removeItem('ucw.probe'); return localStorage; } catch { return null; } })();
  const progress = new MiniProgress(storage);
  const bestRuns = new BestRunStore(storage);
  const terrainAt = (zone: ZoneId, x: number, z: number): number => { try { return ctx.world(zone).terrainAt(x, z); } catch { return 0; } };
  const groundAt = (zone: ZoneId, x: number, z: number): number => { try { return ctx.world(zone).groundAt(x, z, 'top'); } catch { return 0; } };
  const exteriorActive = (zone: ZoneId = s.zone): boolean => { const ext = game.exterior(zone); return !!ext && game.scenes.current === ext && !s.interior; };
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const laDate = (): string => laDateString(game.net.serverNow());
  let files: Awaited<ReturnType<typeof loadFactsData>> | null = null;
  const filesReady = loadFactsData('world/').then((f) => { files = f; }, () => { /* hunts report it */ });
  let jrsSite: (BallparkSite & { home: XZ; facing: number; centerField?: XZ }) | null = null;
  const siteReady = loadJson<BallparkSite & { home: XZ; facing: number; centerField?: XZ }>('world/jrs-site.json').then((j) => { if (j && Array.isArray(j.home)) jrsSite = j; }, () => { /* derby reports it */ });

  // ------------------------------------------------------------------ styles: hide the game HUD while a minigame owns the camera
  const style = document.createElement('style');
  style.textContent = [
    // camera minigames: only the minigame HUD (and quest toasts) is on screen
    '#ui.mg-focus > *:not(.mg-hud):not(.qs-root) { visibility: hidden !important; } #ui.mg-focus .qs-tracker, #ui.mg-focus .qs-hud-btn { visibility: hidden; } .mg-hud { z-index: 40; }',
    // the game makes every child of #ui clickable: the minigame HUD must let the pointer through to the canvas / touch controls (its buttons opt back in)
    '#ui > .mg-hud { pointer-events: none; }',
    // real-player minigames: the game HUD stays usable; its info text / compass / chips make room for the round's top row
    '#ui.mg-real #hud-info { display: none !important; } #ui.mg-real #compass, #ui.mg-real .help, #ui.mg-real .int-chip, #ui.mg-real #gp-top, #ui.mg-real #trav-combo { visibility: hidden !important; }',
    '#ui.mg-real .hud-left { top: 66px; } #ui.mg-real .minimap-wrap { transform: translateY(60px); } #ui.mg-real.mg-nomap .minimap-wrap { visibility: hidden !important; }',
    // (the round's top row sits BELOW the guide chip at the top centre — it used to cover the "Start ring" chip, fun review r1)
    '#ui.mg-real .mg-top { max-width: 620px; margin: 0 auto; top: calc(40px + env(safe-area-inset-top, 0px)); }',
    '#ui.mg-real .mg-leave { right: auto; left: 50%; transform: translateX(-50%); top: calc(116px + env(safe-area-inset-top, 0px)); }',
    '#ui.mg-real .mg-status { top: calc(104px + env(safe-area-inset-top, 0px)); padding: 0 12px; } #ui.mg-real .mg-clue { top: calc(132px + env(safe-area-inset-top, 0px)); } #ui.mg-real .mg-minimap { top: calc(112px + env(safe-area-inset-top, 0px)); }',
    '@media (max-width: 700px) { #ui.mg-real .minimap-wrap { visibility: hidden !important; } #ui.mg-real .mg-leave { left: auto; right: 10px; transform: none; } #ui.mg-real .mg-clue { top: calc(150px + env(safe-area-inset-top, 0px)); } #ui.mg-real .mg-minimap { top: calc(150px + env(safe-area-inset-top, 0px)); } #ui.mg-real .mg-heat { bottom: calc(372px + env(safe-area-inset-bottom, 0px)); } #ui.mg-real .mg-controls { bottom: calc(300px + env(safe-area-inset-bottom, 0px)); } #ui.mg-real .mg-hint { display: none; } }',
  ].join('\n');
  document.head.append(style);

  // ------------------------------------------------------------------ leaderboard RPC (mini:* frames)
  const waiting = new Map<string, Array<{ done: (m: S2CMini | null) => void; timer: number }>>();
  const rpc = (key: string, msg: C2SMini): Promise<S2CMini> => new Promise((resolve, reject) => {
    if (s.netStatus !== 'online' || !game.net.send(msg)) { reject(new Error('offline')); return; }
    const entry = { done: (m: S2CMini | null): void => { window.clearTimeout(entry.timer); if (m) resolve(m); else reject(new Error('timeout')); }, timer: 0 };
    entry.timer = window.setTimeout(() => { const l = waiting.get(key); if (l) { const i = l.indexOf(entry); if (i >= 0) l.splice(i, 1); } entry.done(null); }, 6000);
    const list = waiting.get(key); if (list) list.push(entry); else waiting.set(key, [entry]);
  });
  game.bus.on('net:mini', ({ msg }) => {
    const key = msg.t === 'mini:ghost' ? `${msg.t}:${msg.boardId}:${msg.name}` : `${msg.t}:${msg.boardId}`;
    waiting.get(key)?.shift()?.done(msg);
  });
  const board = {
    top: (boardId: string, n = 10): Promise<MiniBoardEntry[]> => rpc(`mini:top:${boardId}`, { t: 'mini:top', boardId, n }).then((m) => (m.t === 'mini:top' ? m.entries : [])),
    ghost: (boardId: string, name: string): Promise<string | null> => rpc(`mini:ghost:${boardId}:${name}`, { t: 'mini:ghost', boardId, name }).then((m) => (m.t === 'mini:ghost' ? m.ghost : null)),
    submit: (r: MiniResult): Promise<{ accepted: boolean; rank?: number; reason?: string }> => {
      if (r.scoreKind === 'time' && !r.ghost) { lastSubmit = { boardId: r.boardId, accepted: false, reason: 'no valid ghost (run not eligible for the board)' }; return Promise.resolve(lastSubmit); }
      const msg: C2SMini = { t: 'mini:submit', boardId: r.boardId, score: r.score, seed: r.seed >>> 0, ...(r.ghost ? { ghost: r.ghost } : {}), ...(r.activityId === 'swing-trial' && cur?.wire ? { course: cur.wire } : {}) };
      return rpc(`mini:submitted:${r.boardId}`, msg).then((m) => {
        const out = m.t === 'mini:submitted' ? { accepted: m.accepted, ...(m.rank !== undefined ? { rank: m.rank } : {}), ...(m.reason !== undefined ? { reason: m.reason } : {}) } : { accepted: false };
        lastSubmit = { boardId: r.boardId, ...out };
        if (!out.accepted && out.reason) toast(`Leaderboard: ${out.reason}`, 3600);
        return out;
      });
    },
  };
  let lastSubmit: { boardId: string; accepted: boolean; rank?: number; reason?: string } | null = null;

  // ------------------------------------------------------------------ host
  let cur: Current | null = null;
  let camHeld = false;
  let blocked = false;
  let last: { id: ActivityId; result: MiniResult | null; model: unknown } | null = null;
  const otherPanels = new Set<string>();
  game.bus.on('ui:panel', ({ reason, open }) => { if (reason === BLOCK) return; if (open) otherPanels.add(reason); else otherPanels.delete(reason); });

  const host: MinigameHost = {
    camera: game.camera, hudRoot: game.ui.root,
    get quality() { return ctx.quality; },
    acquireCamera: () => { camHeld = true; syncBlock(); },
    releaseCamera: () => { camHeld = false; syncBlock(); },
    sfx: (name, o) => {
      const m = SFX[name];
      if (!m) return;
      try { (ctx.services.get('audio') as { play?(n: OneShotName, o?: { gain?: number; pitch?: number }): number } | undefined)?.play?.(m[0], { gain: (m[1] ?? 1) * (o?.volume ?? 1), pitch: (m[2] ?? 1) * (o?.pitch ?? 1) }); } catch { /* audio is optional */ }
    },
    reward: (id) => {
      // ONE cosmetics system: the quests wardrobe (shared/quests/catalog.ts lists the mini-* rewards)
      try { if (questsService(ctx)?.manager.grantReward(id)) toast(`New cosmetic: ${getReward(id)?.name ?? id} (see ${game.ui.touch ? 'Activities › Quests' : 'Quests (J)'} › Wardrobe)`, 4200); } catch { /* quests feature not there */ }
    },
    onExit: (result) => { finish(result); },
    leaderboard: board,
    get playerName() { return s.name || 'You'; },
    storage,
  };

  function syncBlock(): void {
    // rules / countdown / results cards are modal; camera minigames own the input for the whole round
    const want = !!cur && (camHeld || cur.session.state !== 'playing');
    if (want !== blocked) { blocked = want; game.blockInput(BLOCK, want); if (want) game.input.releaseLock(); }
    const cl = game.ui.root.classList;
    cl.toggle('mg-focus', !!cur && (!cur.real || camHeld));
    cl.toggle('mg-real', !!cur && cur.real);
    cl.toggle('mg-nomap', !!cur && cur.id === 'tunnel-dash'); // the dash's fog-of-war map is the only map of the round
  }

  /** The session ended (left from a card, abandoned, or cancelled): put free roam back exactly as it was. */
  function finish(result: MiniResult | null): void {
    const c = cur;
    if (!c) return;
    last = { id: c.id, result, model: c.session.lastModel };
    cur = null;
    setPilot(null);
    for (const fn of c.cleanups.reverse()) { try { fn(); } catch (err) { console.error('[minigames] cleanup failed', err); } }
    camHeld = false;
    syncBlock();
    syncSpots();
    leaveBtn.style.display = 'none';
    if (result && !result.completed && !c.quest) toast(`${getActivity(c.id).title}: left early, back to free roam`, 2400);
    // left standing on a stadium field (field goal at the Rose Bowl, derby at Jackie Robinson): say how to get back
    // and point the guide at the nearest shuttle stop (through a gate tunnel / the field gate), unless a quest or
    // the player's own waypoint is already leading somewhere
    if (!c.quest && s.zone !== 'ucla' && !s.interior) {
      const stop = stadiumReturnService(ctx)?.nearestOnFoot();
      if (stop) {
        if (!s.waypoint) game.setWaypoint({ x: stop.pos[0], z: stop.pos[1], zone: s.zone, label: 'Shuttle back to campus' });
        setTimeout(() => toast('You are on the field. Way back: follow the guide off the field to the shuttle sign and press E, or use Menu › Back to campus (bus).', 6500), 2600);
      }
    }
  }

  const cancel = (why: string): void => { if (!cur) return; toast(why, 4200); cur.session.leave(); };

  // Timed runs outside this module get the same rule as the timed activities above, but as a refusal rather than a
  // forfeit: no map teleport / bus ride while a Class Rush round is being raced or a Hoop Dash clock is running.
  game.travelGuard = (how) => timedTravelRefusal(how, ctx.gameplay.rush.view(), questsService(ctx)?.manager.getState().solo ?? null);

  /**
   * Swing Ghost Race: stand the player a few metres before ring 1, facing it (first start, "Play again", G).
   * Outside a run (rules card / countdown / results), so the timed-run teleport rule never sees it.
   */
  function placeAtTrialStart(c: Current): boolean {
    if (c.id !== 'swing-trial' || !c.course || !exteriorActive('ucla')) return false;
    const a = c.course.checkpoints[0]!, b = c.course.checkpoints[1] ?? a;
    const dx = a.pos[0] - b.pos[0], dz = a.pos[2] - b.pos[2], l = Math.hypot(dx, dz) || 1;
    game.teleport(a.pos[0] + (dx / l) * (a.radius + 14), a.pos[2] + (dz / l) * (a.radius + 14));
    const p = game.player.position, yaw = Math.atan2(-(a.pos[0] - p.x), -(a.pos[2] - p.z));
    game.player.face(yaw); game.player.camYaw = yaw;
    c.lastX = s.pos[0] = p.x; c.lastZ = s.pos[2] = p.z;
    return true;
  }

  // ------------------------------------------------------------------ input (mouse / touch / keys -> MiniInput)
  attachDomInput(game.canvas, window, (i: MiniInput) => {
    const c = cur;
    if (!c || otherPanels.size > 0) return;
    const playing = c.session.state === 'playing';
    if (c.real && playing) {
      // the real player is being driven: movement keys, E, Esc and the pointer belong to the game
      if (i.type !== 'key' || !(i.code === 'KeyH' || i.code === 'KeyG' || i.code === 'Enter')) return;
      // Swing Ghost Race: G = restart the run from before ring 1 (no walking back from wherever the run went wrong)
      if (c.id === 'swing-trial' && i.code === 'KeyG') { if (i.phase === 'down' && !i.repeat) { c.session.retry(); toast('Restarted at ring 1', 1400); } return; }
    }
    c.session.handleInput(i);
  });

  // ------------------------------------------------------------------ ghosts wear the real avatar
  const ghostAvatars = new Set<{ avatar: Avatar; anim: string }>();
  const ghostAvatar: AvatarFactory = () => {
    const entry = { avatar: new Avatar('#8fd0ff'), anim: 'run' };
    ghostAvatars.add(entry);
    return { object: entry.avatar.group, setAnim: (a) => { entry.anim = a; }, dispose: () => { ghostAvatars.delete(entry); } };
  };

  // ------------------------------------------------------------------ pilot (test bot for the real-player activities)
  let pilot: Pilot | null = null;
  let prevMover: PlayerMover | null | undefined;
  const pilotMover: PlayerMover = {
    ready: () => true,
    teleport: () => { /* the pilot reads the controller's position every frame */ },
    update(dt, ctl, _intent, out) {
      const t = pilot?.target() ?? null, p = ctl.position;
      let moved = 0;
      if (t && pilot) {
        const dx = t[0] - p.x, dz = t[2] - p.z, dy = pilot.air ? t[1] - p.y : 0, d = Math.hypot(dx, dy, dz);
        if (d > 0.05) {
          const k = Math.min(1, (pilot.speed * Math.min(dt, 0.25)) / d); // the minigame clocks cap a frame at 0.25 s: keep the bot's speed honest at very low fps
          p.x += dx * k; p.z += dz * k; if (pilot.air) p.y += dy * k;
          moved = d * k;
          if (Math.hypot(dx, dz) > 0.2) ctl.yaw = Math.atan2(-dx, -dz);
        }
      }
      const g = groundAt(s.zone, p.x, p.z);
      ctl.groundY = g;
      if (!pilot?.air || p.y < g) p.y = g;
      out.anim = moved > 0 ? (pilot?.air && p.y - g > 1 ? 'swing' : 'run') : 'idle';
      out.speed = dt > 0 ? moved / dt : 0; out.height = p.y - g; out.pose = null;
    },
  };
  function setPilot(p: Pilot | null): void {
    if (p && !pilot) { prevMover = game.player.mover; }
    if (!p && pilot && prevMover !== undefined) {
      game.player.mover = prevMover; prevMover = undefined;
      if (game.player.groundProbe) game.player.teleport(game.player.position.x, game.player.position.z, game.scenes.current?.collider); // back on the ground; re-syncs the swing simulation
    }
    pilot = p;
  }

  // ------------------------------------------------------------------ getting to the place
  async function goOutside(zone: ZoneId, instant?: boolean): Promise<boolean> {
    if (s.interior === TUNNELS_INTERIOR) {
      const t = tunnelsService(ctx), n = t?.file.nodes.find((x) => x.kind === 'access' && x.accessKind !== 'basement-door');
      if (n) t!.exitVia(n.id);
    } else if (interiors.inside) { interiors.leaveRoom(); interiors.exitBuilding(); }
    if (s.zone !== zone || s.interior) {
      if (!travel || travel.riding) return false;
      await travel.rideTo(zone, instant === undefined ? {} : { instant });
    }
    return s.zone === zone && exteriorActive(zone);
  }

  // ------------------------------------------------------------------ swing-trial courses (quest generator -> wire -> TrialCourse)
  let featured: number | null = null;
  const featuredSeed = (): number => {
    if (featured !== null) return featured;
    const q = questsService(ctx);
    let fallback = 1, royce = -1;
    for (let seed = 1; seed <= 60 && q; seed++) {
      const o = q.trialObjective(seed);
      if (!o) continue;
      if (fallback === 1 && seed > 1) fallback = seed;
      if (/Pauley Pavilion to Royce Hall/.test(o.label)) { royce = seed; break; }
      if (royce < 0 && /to Royce Hall/.test(o.label)) royce = seed;
    }
    featured = royce > 0 ? royce : fallback;
    return featured;
  };
  function trialCourse(seed: number): { course: TrialCourse; wire: MiniCourseWire } | null {
    const o = questsService(ctx)?.trialObjective(seed);
    if (!o) return null;
    const raw = courseFromTrialObjective(o, (x, z) => terrainAt('ucla', x, z));
    const wire = courseToWire(raw);
    const course = courseFromWire(wire, o.label.replace(/^Time trial:\s*/, ''));
    return course ? { course, wire } : null;
  }
  /** A built-in pacer on the course's centre line at silver-medal pace (so a first run already has somebody to chase). */
  function paceGhost(course: TrialCourse): { encoded: string; label: string; ms: number } {
    const ms = course.medals.silverMs, cps = course.checkpoints, n = Math.max(2, Math.ceil(ms / 100) + 1);
    const frames: GhostFrame[] = [];
    for (let i = 0; i < n; i++) {
      let left = (Math.min(i, n - 1) / (n - 1)) * course.lengthM, k = 0;
      while (k < cps.length - 2) { const a = cps[k]!.pos, b = cps[k + 1]!.pos, l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); if (left <= l) break; left -= l; k++; }
      const a = cps[k]!.pos, b = cps[k + 1]!.pos, l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1, t = Math.min(1, left / l);
      frames.push({ pos: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], yaw: Math.atan2(-(b[0] - a[0]), -(b[2] - a[2])), anim: 'run', grapple: null });
    }
    return { encoded: encodeGhost(frames, ms), label: 'Pace ghost', ms };
  }

  // ------------------------------------------------------------------ arena (free throws)
  let arena: ArenaScene | null = null;
  const ensureArena = (): ArenaScene => { if (!arena) { arena = new ArenaScene(); game.scenes.register(arena); } return arena; };

  // ------------------------------------------------------------------ start
  let starting = false;
  async function start(id: ActivityId, opts: StartOptions = {}): Promise<{ ok: boolean; reason?: string }> {
    const fail = (reason: string): { ok: false; reason: string } => { toast(reason, 3600); return { ok: false, reason }; };
    if (!s.started) return { ok: false, reason: 'the game has not started' };
    if (cur || starting) return { ok: false, reason: 'another activity is already open' };
    if (travel?.riding) return fail('Finish the bus ride first.');
    starting = true;
    try {
      questsService(ctx)?.ui.closeAll();
      const instant = opts.instantTravel;
      const extras = { ...(opts.seed !== undefined ? { seed: opts.seed >>> 0 } : {}), ...(opts.skipIntro ? { skipIntro: true } : {}), progress };
      const cleanups: Array<() => void> = [];
      let session: MinigameSession;
      const base = { real: REAL.includes(id), timed: false, quest: false, lastX: 0, lastZ: 0, huntIndex: 0, kicksFed: 0, glowShown: 0 };
      let more: Partial<Current> = {};

      switch (id) {
        case 'free-throw': {
          // Pauley Pavilion has no modelled court: the shootout runs in its own small arena scene. The player stays
          // where they stand (outdoors); the court is placed far above them so nothing of the campus is in view.
          if (!(await goOutside(s.zone === 'ucla' ? 'ucla' : s.zone, instant))) return fail('Step outside first.');
          const back = game.scenes.current?.id ?? null;
          const a = ensureArena(), p = game.player.position;
          game.scenes.switchTo(ARENA_ID);
          cleanups.push(() => { if (back && game.scenes.has(back) && game.scenes.current?.id === ARENA_ID) game.scenes.switchTo(back); });
          session = launchMinigame(host, a.scene, id, { placement: { position: [p.x, p.y + 300, p.z], yaw: 0 }, scenery: true }, extras);
          break;
        }
        case 'home-run-derby': {
          await siteReady;
          const site = jrsSite;
          if (!site) return fail('The ballpark data (world/jrs-site.json) is not available.');
          if (!(await goOutside('jrs', instant))) return fail('Could not get to Jackie Robinson Stadium.');
          const lm = (ctx.services.get('landmarkModels') as { models?(z: ZoneId): ReadonlyArray<{ id: string; baseY: number }> } | undefined)?.models?.('jrs').find((m) => m.id === 'jackie-robinson-stadium');
          const y = (lm?.baseY ?? terrainAt('jrs', site.home[0], site.home[1])) + 0.03;
          game.teleport(site.home[0], site.home[1]);
          // scenery: false on the real ballpark model; without it (the landmark failed to build) the stand-in park is drawn
          session = launchMinigame(host, game.exterior('jrs')!.scene, id, { placement: { position: [site.home[0], y, site.home[1]], yaw: derbyYaw(site.facing) }, scenery: !lm, site, wallHeightM: BASEBALL.fenceHeight }, extras);
          break;
        }
        case 'field-goal': {
          if (!(await goOutside('rosebowl', instant))) return fail('Could not get to the Rose Bowl.');
          const g = goalGeometry();
          if (!g) return fail('The Rose Bowl field is not ready yet.');
          const yaw = Math.atan2(-g.dir[0], -g.dir[1]);
          const w = ctx.weather.get('rosebowl');
          const weather = { windSpeedMs: w?.windSpeedMs ?? null, windDirDeg: w?.windDirDeg ?? null };
          const qm = questsService(ctx)?.manager;
          let yards: number[] | undefined;
          if (opts.quest) {
            const k = qm?.kickSetup();
            const obj = qm ? (() => { const st = qm.getState().solo; const o = st ? st.objectives[st.index] : null; return o && o.kind === 'kick-field-goal' ? o : null; })() : null;
            if (!k || !obj) return { ok: false, reason: 'no kick is up' };
            yards = obj.kicks.slice(k.index).map((x) => Math.max(18, Math.min(60, Math.round(x.goal.distance / YD_TO_M))));
          }
          game.teleport(g.base[0] - g.dir[0] * 45, g.base[2] - g.dir[1] * 45);
          // quest mode: the round is the quest's own kicks; it never touches personal bests, rewards or the board
          const h: MinigameHost = opts.quest ? { camera: host.camera, hudRoot: host.hudRoot, quality: ctx.quality, acquireCamera: host.acquireCamera, releaseCamera: host.releaseCamera, sfx: host.sfx, reward: () => { /* the quest rewards */ }, onExit: host.onExit, playerName: s.name, storage: null } : host;
          session = launchMinigame(h, game.exterior('rosebowl')!.scene, id, { placement: { position: g.base, yaw }, kickYaw: yaw, weather, scenery: false, ...(yards ? { yards } : {}) }, opts.quest ? { ...extras, progress: new MiniProgress(null) } : extras);
          more = { quest: opts.quest === true };
          break;
        }
        case 'swing-trial': {
          if (!(await goOutside('ucla', instant))) return fail('The Swing Ghost Race is on the UCLA campus.');
          const built = trialCourse(opts.course ?? featuredSeed());
          if (!built) return fail('No time-trial course could be generated from the campus data.');
          const { course, wire } = built;
          const boardId = `swing-trial:${course.id}`;
          let race: 'none' | 'own-best' | 'shared' = 'none';
          let shared: { encoded: string; label: string; ms?: number } | undefined;
          const want = opts.race ?? (bestRuns.get(course.id)?.ghost ? 'own' : 'top');
          if (want === 'own' && bestRuns.get(course.id)?.ghost) race = 'own-best';
          else if (want === 'top' || (want === 'own' && opts.race === undefined)) {
            try {
              const top = (await board.top(boardId, 5)).find((e) => e.hasGhost);
              const g = top ? await board.ghost(boardId, top.name) : null;
              if (top && g) { race = 'shared'; shared = { encoded: g, label: top.name, ms: top.score }; }
            } catch { /* offline: the pace ghost below */ }
          }
          if (race === 'none' && want !== 'none') { race = 'shared'; shared = paceGhost(course); }
          session = launchMinigame(host, game.exterior('ucla')!.scene, id, { course, race, ...(shared ? { sharedGhost: shared } : {}), avatar: ghostAvatar, standIn: false, scenery: false, bestRuns }, extras);
          // the clock starts at the first ring: lead the player there (their own waypoint is put back afterwards)
          const before = s.waypoint, c0 = course.checkpoints[0]!.pos;
          game.setWaypoint({ x: c0[0], z: c0[2], zone: 'ucla', label: `Start ring: ${course.name}` });
          cleanups.push(() => { if (s.waypoint?.label.startsWith('Start ring:')) game.setWaypoint(before && !before.label.startsWith('Start ring:') ? before : null); });
          more = { timed: true, wire, course };
          break;
        }
        case 'scavenger-hunt': {
          await filesReady;
          if (!files?.facts) return fail('The fact file is not available.');
          if (!(await goOutside('ucla', instant))) return fail('The hunt is on the UCLA campus.');
          const daily = opts.daily === false ? undefined : laDate();
          session = launchMinigame(host, game.exterior('ucla')!.scene, id, { facts: files.facts, length: opts.length ?? 5, ...(daily ? { daily } : {}), standIn: false, scenery: false, startPos: [s.pos[0], s.pos[2]] }, extras);
          break;
        }
        case 'tunnel-dash': {
          const tun = tunnelsService(ctx);
          if (!tun) return fail('The tunnels are not available.');
          if (s.interior !== TUNNELS_INTERIOR && !(await goOutside('ucla', instant))) return fail('The tunnels are under the UCLA campus.');
          const graph = buildTunnelGraph(tun.file), variant = opts.variant ?? 'normal';
          const seed = (opts.seed ?? dailySeed(laDate(), 'ucw-dash')) >>> 0;
          const plan = generateDash(graph, seed, { variant });
          if (!plan) return fail('No dash route could be generated from the tunnel data.');
          // "dropped at a hatch": the round starts at the plan's access node, inside the real tunnel scene
          if (!(s.interior === TUNNELS_INTERIOR ? tun.goToNode(plan.startNode) : tun.enter(plan.startNode))) return fail('Could not get down to the start hatch.');
          const sc = tun.scene();
          if (!sc) return fail('The tunnel scene is not ready.');
          session = launchMinigame(host, sc.scene, id, { tunnels: tun.file, variant, standIn: false, avatar: ghostAvatar, bestRuns }, { ...extras, seed });
          const sticks = new THREE.Group(); sticks.name = 'minigame:glow-sticks';
          sc.scene.add(sticks);
          cleanups.push(() => { sticks.removeFromParent(); sticks.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); });
          if (variant === 'lights-out') {
            // lights out in the real corridors: a short black fog around the player for the round
            const fog = sc.scene.fog;
            sc.scene.fog = new THREE.Fog(0x000000, 1.5, 13);
            cleanups.push(() => { sc.scene.fog = fog; });
          }
          more = { timed: true, graph };
          break;
        }
        default: return { ok: false, reason: `unknown activity ${String(id)}` };
      }
      cur = { ...base, ...more, id, session, sceneId: game.scenes.current?.id ?? '', cleanups, lastX: s.pos[0], lastZ: s.pos[2] } as Current;
      syncBlock();
      syncSpots();
      leaveBtn.textContent = `Leave activity: ${getActivity(id).title}`;
      leaveBtn.style.display = '';
      return { ok: true };
    } catch (err) {
      console.error('[minigames] could not start', id, err);
      return { ok: false, reason: (err as Error).message };
    } finally { starting = false; }
  }

  /** Rose Bowl south goal: post base (absolute), kick direction (unit, towards the posts) from the stadium model. */
  function goalGeometry(): { base: [number, number, number]; dir: XZ } | null {
    const rb = ctx.services.get('rosebowl') as { goalPosts?(): Array<{ id: string; base: [number, number, number]; out: XZ }>; stadium?: { baseY: number } | null } | undefined;
    const post = (() => { try { return rb?.goalPosts?.().find((p) => p.id === 'south') ?? null; } catch { return null; } })();
    if (post) return { base: [post.base[0], post.base[1] + 0.02, post.base[2]], dir: post.out };
    const k = questsService(ctx)?.kickGeometry();
    if (!k) return null;
    return { base: [k.goal[0], (rb?.stadium?.baseY ?? terrainAt('rosebowl', k.goal[0], k.goal[1])) + 0.02, k.goal[1]], dir: k.dir };
  }

  // ------------------------------------------------------------------ per frame
  const glowGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.5, 6);
  game.addSystem((dt) => {
    for (const g of ghostAvatars) g.avatar.update(dt, (g.anim === 'jump' || g.anim === 'sit' ? 'idle' : g.anim) as Parameters<Avatar['update']>[1], g.anim === 'run' || g.anim === 'swing' ? 9 : g.anim === 'walk' ? 4 : 0, g.anim === 'swing' || g.anim === 'fall' ? 3 : 0);
    const c = cur;
    if (!c) return;
    const ses = c.session, playing = ses.state === 'playing';
    // the rules card's Start and the results card's "Play again" both lead into a countdown: begin it before ring 1
    if (ses.state !== c.prevState) {
      if (c.id === 'swing-trial' && ses.state === 'countdown' && pilot === null) placeAtTrialStart(c);
      c.prevState = ses.state;
    }
    if (!playing) {
      c.lastX = s.pos[0]; c.lastZ = s.pos[2];
      // rules card / countdown: the HUD's "Start ring · N m" reads from where the player stands
      if (c.id === 'swing-trial' && c.real && ses.state !== 'results' && exteriorActive('ucla')) { frame.pos[0] = s.pos[0]; frame.pos[1] = s.pos[1]; frame.pos[2] = s.pos[2]; frame.yaw = s.yaw; frame.anim = 'idle'; frame.grapple = null; (ses.game as unknown as SwingTrialApi).feed(frame); }
    }
    if (playing && c.real) {
      const sceneNow = game.scenes.current?.id ?? '';
      // a timed run does not survive a relocation (map teleport, bus, door): same rule as the server's
      if (c.timed) {
        const jump = Math.hypot(s.pos[0] - c.lastX, s.pos[2] - c.lastZ);
        if (sceneNow !== c.sceneId) { cancel('Run cancelled: leaving the area ends a timed run.'); return; }
        if (jump > 45 * Math.max(dt, 0.016) + 8) { cancel('Run cancelled: teleports and rides are not allowed in a timed run.'); return; }
      }
      c.lastX = s.pos[0]; c.lastZ = s.pos[2];
      if (c.id === 'swing-trial' && exteriorActive('ucla')) {
        const tr = (ctx.services.get('traversal') as { state?(): { attached: boolean; anchor: [number, number, number] | null } } | undefined)?.state?.();
        frame.pos[0] = s.pos[0]; frame.pos[1] = s.pos[1]; frame.pos[2] = s.pos[2]; frame.yaw = s.yaw;
        frame.anim = s.anim === 'bus' ? 'idle' : s.anim; frame.grapple = tr?.attached && tr.anchor ? tr.anchor : null;
        (ses.game as unknown as SwingTrialApi).feed(frame);
      } else if (c.id === 'scavenger-hunt') {
        const api = ses.game as unknown as ScavengerApi;
        if (exteriorActive('ucla')) api.setPlayer(s.pos[0], s.pos[2]);
        if (api.hunt.index !== c.huntIndex) {
          // solved (at the marker or with READ PLAQUE): the real fact joins the Almanac, quests hear a plaque was read
          for (let i = c.huntIndex; i < api.hunt.index; i++) { const st = api.hunt.plan.stops[i]; if (st) { discoverQuietly(ctx, [st.fact.id]); game.bus.emit('plaque:read', { id: st.placeId }); } }
          c.huntIndex = api.hunt.index;
        }
      } else if (c.id === 'tunnel-dash') {
        const api = ses.game as unknown as TunnelDashApi;
        api.setPlayer(s.pos[0], s.pos[2], s.yaw);
        const sticks = game.scenes.current?.scene.getObjectByName('minigame:glow-sticks');
        while (sticks && c.glowShown < api.dash.glow.length) {
          const g = api.dash.glow[c.glowShown++]!;
          const m = new THREE.Mesh(glowGeo.clone(), new THREE.MeshBasicMaterial({ color: 0x7dffb0, fog: false }));
          m.position.set(g[0], s.pos[1] + 0.12, g[1]); m.rotation.z = Math.PI / 2 - 0.2; m.rotation.y = c.glowShown * 1.3;
          sticks.add(m);
        }
      }
    }
    // Game Day kicks: every attempt of the minigame is one kick of the quest (same verdict)
    if (c.quest) {
      const qm = questsService(ctx)?.manager, fg = (ses.game as unknown as { game?: FieldGoalGame }).game;
      if (!qm?.kickSetup() && ses.state !== 'results') { ses.leave(); return; }
      while (qm && fg && c.kicksFed < fg.attempts.length) {
        const a = fg.attempts[c.kicksFed++]!, k = qm.kickSetup();
        if (!k) break;
        const sol = a.good ? solveKick(k.setup) : null;
        if (sol) qm.kick(sol.power, sol.angle, sol.aimX); else qm.kick(0.05, 30, 0);
      }
    }
    if (pilot && !game.player.groundProbe) {
      // indoors (tunnels) there is no mover hook: the pilot walks the avatar along the route directly
      const t = pilot.target(), p = game.player.position;
      if (t) {
        const dx = t[0] - p.x, dz = t[2] - p.z, d = Math.hypot(dx, dz);
        if (d > 0.05) { const k = Math.min(1, (pilot.speed * Math.min(dt, 0.25)) / d); p.x += dx * k; p.z += dz * k; game.player.yaw = Math.atan2(-dx, -dz); s.pos[0] = p.x; s.pos[2] = p.z; game.player.avatar.group.position.copy(p); }
      }
    } else if (pilot && game.player.mover !== pilotMover) game.player.mover = pilotMover;
    ses.update(dt);
    if (cur !== c) return; // left from inside the update
    if (camHeld) game.player.avatar.group.visible = false;
    syncBlock();
  });
  const frame: GhostFrame = { pos: [0, 0, 0], yaw: 0, anim: 'idle', grapple: null };

  // the real fact marker of the current clue solves it (E at the plaque: the facts feature shows its card as always)
  game.bus.on('interact', (ev) => {
    const c = cur;
    if (!c || c.id !== 'scavenger-hunt' || ev.target.kind !== 'fact') return;
    const placeId = ev.target.id.startsWith('fact:') ? ev.target.id.slice(5) : ev.target.id;
    queueMicrotask(() => { if (cur === c && c.session.state === 'playing') (c.session.game as unknown as ScavengerApi).readPlaque(placeId); });
  });

  // ------------------------------------------------------------------ in-world posts
  let ready = false;
  const spots: Spot[] = [];
  const clearSpot = (zone: ZoneId, anchor: XZ): XZ => {
    const z = game.zoneData(zone);
    if (!z) return anchor;
    const ok = (p: XZ): boolean => roofHeightAt(z, p, 3) === 0;
    if (ok(anchor)) return anchor;
    for (let r = 4; r <= 48; r += 4) for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2, p: XZ = [anchor[0] + Math.sin(a) * r, anchor[1] + Math.cos(a) * r]; if (ok(p)) return p; }
    return anchor;
  };
  const makePost = (label: string, color: string): { group: THREE.Group; dispose(): void } => {
    const group = new THREE.Group(); group.name = `minigame-post:${label}`;
    const mat = new THREE.MeshLambertMaterial({ color }), geo = new THREE.CylinderGeometry(0.07, 0.09, 1.5, 8), top = new THREE.SphereGeometry(0.22, 12, 8);
    const pole = new THREE.Mesh(geo, mat); pole.position.y = 0.75;
    const ball = new THREE.Mesh(top, mat); ball.position.y = 1.62;
    const t = makeTextSprite(label, { fontPx: 26, accent: color, depthTest: true });
    t.sprite.scale.set(0.42 * t.aspect, 0.42, 1); t.sprite.position.y = 2.2;
    group.add(pole, ball, t.sprite);
    return { group, dispose: () => { group.removeFromParent(); geo.dispose(); top.dispose(); mat.dispose(); t.dispose(); } };
  };
  const addSpot = (sp: Omit<Spot, 'prop' | 'dispose'>, post = true): void => {
    if (spots.some((x) => x.id === sp.id)) return;
    const spot: Spot = { ...sp };
    if (post) { const p = makePost(sp.label, ACCENT[sp.activity]); spot.prop = p.group; spot.dispose = p.dispose; }
    spots.push(spot);
  };
  function buildSpots(): void {
    const ucla = game.zoneData('ucla');
    if (ucla) {
      const pauley = ucla.buildings.find((b) => b.id === PAULEY_ID);
      if (pauley) {
        const e = pauley.entrances[0] ?? pauley.centroid, dx = e[0] - pauley.centroid[0], dz = e[1] - pauley.centroid[1], l = Math.hypot(dx, dz) || 1;
        const p = clearSpot('ucla', [e[0] + (dx / l) * 6 - (dz / l) * 5, e[1] + (dz / l) * 6 + (dx / l) * 5]);
        addSpot({ id: 'pauley', activity: 'free-throw', zone: 'ucla', where: 'exterior', x: p[0], z: p[1], label: 'Free-Throw Shootout' });
      }
      const gate = clearSpot('ucla', [ucla.spawn[0] + 14, ucla.spawn[1] + 9]);
      addSpot({ id: 'trial-gate', activity: 'swing-trial', zone: 'ucla', where: 'exterior', x: gate[0], z: gate[1], label: 'Swing Ghost Race' });
      const box = clearSpot('ucla', [ucla.spawn[0] + 17, ucla.spawn[1] + 13]);
      addSpot({ id: 'hunt-box', activity: 'scavenger-hunt', zone: 'ucla', where: 'exterior', x: box[0], z: box[1], label: 'Daily Scavenger Hunt' });
    }
    if (jrsSite && game.zoneData('jrs')) {
      const h = jrsSite.home, cf = jrsSite.centerField ?? [h[0], h[1] - 100], dx = cf[0] - h[0], dz = cf[1] - h[1], l = Math.hypot(dx, dz) || 1;
      addSpot({ id: 'home-plate', activity: 'home-run-derby', zone: 'jrs', where: 'exterior', x: h[0] - (dx / l) * 2.5, z: h[1] - (dz / l) * 2.5, label: 'Home-Run Derby' });
    }
    if (game.zoneData('rosebowl')) {
      // the goal posts are read from ctx.services 'rosebowl' every time (the stadium model may be replaced): the tee post follows
      const g = goalGeometry(), tee = spots.find((x) => x.id === 'rose-bowl-tee');
      if (g && tee) { tee.x = g.base[0] - g.dir[0] * 18; tee.z = g.base[2] - g.dir[1] * 18; tee.y = g.base[1]; }
      else if (g) addSpot({ id: 'rose-bowl-tee', activity: 'field-goal', zone: 'rosebowl', where: 'exterior', x: g.base[0] - g.dir[0] * 18, z: g.base[2] - g.dir[1] * 18, y: g.base[1], label: 'Field Goal Challenge' });
    }
    const tun = tunnelsService(ctx);
    if (tun && !spots.some((x) => x.id === 'dash-start')) {
      const n = tun.file.nodes.find((x) => x.kind === 'access' && x.accessKind === 'stair') ?? tun.file.nodes.find((x) => x.kind === 'access');
      const seg = n ? tun.file.segments.find((sg) => sg.a === n.id || sg.b === n.id) : undefined;
      const other = seg ? tun.file.nodes.find((x) => x.id === (seg.a === n!.id ? seg.b : seg.a)) : undefined;
      if (n && other) {
        const dx = other.pos[0] - n.pos[0], dz = other.pos[1] - n.pos[1], l = Math.hypot(dx, dz) || 1, d = Math.min(6, l * 0.4);
        addSpot({ id: 'dash-start', activity: 'tunnel-dash', zone: 'ucla', where: 'tunnels', x: n.pos[0] + (dx / l) * d, z: n.pos[1] + (dz / l) * d, y: n.y, label: 'Tunnel Maze Dash' });
      }
    }
  }
  function syncSpots(): void {
    game.interactions.removeByOwner(OWNER);
    buildSpots();
    const sceneNow = game.scenes.current;
    for (const sp of spots) {
      const sc = sp.where === 'tunnels' ? (s.interior === TUNNELS_INTERIOR ? tunnelsService(ctx)?.scene() ?? null : null) : game.exterior(sp.zone) ?? null;
      if (!sc) continue;
      if (sp.prop) {
        sp.prop.position.set(sp.x, sp.where === 'tunnels' ? sp.y ?? 0 : sp.y ?? groundAt(sp.zone, sp.x, sp.z), sp.z);
        // a camera activity played on the spot (the Rose Bowl tee is ON the kicking line): its own post steps aside while it runs
        sp.prop.visible = !(cur && !cur.real && cur.id === sp.activity);
        if (sp.prop.parent !== sc.scene) sc.scene.add(sp.prop);
      }
      const here = sc === sceneNow && (sp.where === 'tunnels' || !s.interior);
      if (here && !cur) game.interactions.add({ id: `minigame:${sp.id}`, kind: 'minigame', owner: OWNER, x: sp.x, z: sp.z, radius: 3.2, prompt: `${getActivity(sp.activity).title} (minigame)`, data: { spot: sp.id } });
    }
  }
  game.bus.on('interact', (ev) => {
    if (ev.target.owner !== OWNER) return;
    ev.handled = true;
    const sp = spots.find((x) => `minigame:${x.id}` === ev.target.id);
    if (sp) void start(sp.activity, sp.opts ?? {});
  });
  game.bus.on('scene:changed', () => syncSpots());
  ctx.onZone(() => { if (ready) syncSpots(); });
  let slow = 0, spotsKey = '';
  game.addSystem((dt) => {
    slow += dt;
    if (slow < 1) return;
    slow = 0;
    // late zones / services / terrain: (re)seat the posts
    const key = `${game.scenes.current?.id ?? ''}|${s.interior ?? ''}|${game.loadedZones().join(',')}|${jrsSite ? 1 : 0}|${ctx.services.has('tunnels') ? 1 : 0}|${spots.map((sp) => (sp.where === 'exterior' ? Math.round(groundAt(sp.zone, sp.x, sp.z) * 10) : 0)).join(',')}`;
    if (key !== spotsKey) { spotsKey = key; syncSpots(); }
  });

  // ------------------------------------------------------------------ quest board cards
  const rewardChips = (id: ActivityId): BoardActivityCard['rewards'] => {
    const owned = questsService(ctx)?.manager.getState().rewards ?? [];
    const a = getActivity(id), out: BoardActivityCard['rewards'] = [];
    for (const m of ['bronze', 'silver', 'gold'] as const) {
      const r = a.rewards[m] ? getReward(a.rewards[m]!) : undefined;
      if (r) out.push({ name: r.name, slot: r.slot, hint: `${m[0]!.toUpperCase()}${m.slice(1)} medal`, color: r.color ?? null, owned: owned.includes(r.id) });
    }
    return out;
  };
  const boardCards = (): BoardActivityCard[] => ACTIVITIES.map((a) => {
    const medal = progress.bestMedal(a.id), best = a.scoreKind === 'points' && a.id !== 'scavenger-hunt' ? progress.bestScore(a.id) : null;
    const elsewhere = a.where.zone !== s.zone;
    const go = (opts: StartOptions = {}) => (): void => { void start(a.id, opts); };
    let actions: BoardActivityCard['actions'];
    switch (a.id) {
      case 'swing-trial': actions = [{ id: 'top', label: 'Race the #1 ghost', run: go({ race: 'top' }) }, { id: 'play', label: 'Race your ghost', primary: true, run: go() }]; break;
      case 'scavenger-hunt': actions = [{ id: '20', label: '20', run: go({ length: 20 }) }, { id: '10', label: '10', run: go({ length: 10 }) }, { id: 'play', label: 'Daily hunt (5)', primary: true, run: go({ length: 5 }) }]; break;
      case 'tunnel-dash': actions = [{ id: 'dark', label: 'Lights Out', run: go({ variant: 'lights-out' }) }, { id: 'play', label: 'Dash', primary: true, run: go() }]; break;
      default: actions = [{ id: 'play', label: elsewhere && a.id !== 'free-throw' ? 'Ride the bus & play' : 'Play', primary: true, run: go() }];
    }
    return {
      id: a.id, title: a.title, blurb: a.blurb, accent: ACCENT[a.id], glyph: GLYPH[a.id],
      meta: [`${a.estMinutes[0]}-${a.estMinutes[1]} min`, a.where.label, a.players === 'solo' ? 'Solo' : 'Solo + ghosts'],
      rewards: rewardChips(a.id),
      bestText: [medal ? `Best medal: ${medal}` : '', best !== null ? `Best ${best}` : ''].filter(Boolean).join(' · '),
      note: a.id === 'tunnel-dash' ? 'The tunnel layout is imagined, not the real UCLA tunnels.' : a.id === 'scavenger-hunt' ? 'Every clue is built from verified Almanac facts. Same hunt for everybody today.' : a.id === 'swing-trial' ? 'Teleports and bus rides cancel a timed run.' : '',
      actions: actions.map((x) => ({ ...x, disabled: !!cur })),
    };
  });

  // ------------------------------------------------------------------ menu: leave the running activity (Esc opens the menu during real-player rounds)
  const leaveBtn = document.createElement('button');
  leaveBtn.type = 'button'; leaveBtn.id = 'menu-leave-activity'; leaveBtn.className = 'gp-btn'; leaveBtn.style.display = 'none';
  leaveBtn.addEventListener('click', () => { ctx.gameplay.menu.setOpen(false); cur?.session.leave(); });
  const page = ctx.gameplay.menu.el.querySelector<HTMLElement>('.gp-menu-page');
  if (page) page.insertBefore(leaveBtn, page.children[1] ?? null);

  await Promise.race([Promise.all([filesReady, siteReady]), sleep(4000)]);
  ready = true;
  syncSpots();

  // ------------------------------------------------------------------ service
  const service: MinigamesService = {
    active: () => cur?.id ?? null,
    start,
    abandon: () => { cur?.session.leave(); },
    boardCards,
    questKick: () => {
      if (cur) return cur.quest;
      if (starting || !exteriorActive('rosebowl') || !questsService(ctx)?.manager.kickSetup() || !goalGeometry()) return false;
      void start('field-goal', { quest: true });
      return true;
    },
  };
  ctx.services.set('minigames', service);

  // ------------------------------------------------------------------ test helpers (window.__game.minigames)
  const plain = (v: unknown): unknown => { try { return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'string' && x.length > 400 ? `${x.slice(0, 40)}…(${x.length})` : x))); } catch { return null; } };
  const describe = (): Record<string, unknown> => ({
    active: cur?.id ?? null, state: cur?.session.state ?? null, real: cur?.real ?? null, quest: cur?.quest ?? false, cameraHeld: camHeld, inputBlocked: blocked,
    pilot: !!pilot, scene: game.scenes.current?.id ?? null, zone: s.zone, interior: s.interior, hudFocus: game.ui.root.classList.contains('mg-focus'),
    debug: cur ? plain(cur.session.debug()) : null, course: cur?.course ? { id: cur.course.id, name: cur.course.name, rings: cur.course.checkpoints.length, lengthM: Math.round(cur.course.lengthM), medals: cur.course.medals } : null,
    lastSubmit, spots: spots.map((sp) => ({ id: sp.id, activity: sp.activity, zone: sp.zone, where: sp.where, x: sp.x, z: sp.z, inScene: !!sp.prop?.parent, interactable: !!game.interactions.get(`minigame:${sp.id}`) })),
    huds: document.querySelectorAll('.mg-hud').length,
  });
  /** Sets up the pilot for the running real-player activity (skill 0..1 scales its speed; `speed` overrides, m/s). */
  const pilotFor = (c: Current, skill: number, speed?: number): Pilot | null => {
    if (c.id === 'swing-trial' && c.course) {
      const cps = c.course.checkpoints;
      return { speed: speed ?? 12 + 14 * skill, air: true, target: () => { if (c.session.state !== 'playing') return null; const d = c.session.debug() as { next?: number; finished?: boolean }; const cp = d.finished ? null : cps[Math.min(d.next ?? 0, cps.length - 1)]; return cp ? [cp.pos[0], cp.pos[1] - 0.5, cp.pos[2]] : null; } };
    }
    if (c.id === 'scavenger-hunt') {
      const api = c.session.game as unknown as ScavengerApi;
      return { speed: speed ?? 6 + 4.5 * skill, air: false, target: () => { const st = (c.session.game as unknown as ScavengerApi).hunt.stop ?? api.hunt.stop; return st && c.session.state === 'playing' ? [st.pos[0], 0, st.pos[1]] : null; } };
    }
    if (c.id === 'tunnel-dash' && c.graph) {
      const g = c.graph;
      let leg = -1, pts: XZ[] = [], at = 0;
      return {
        speed: speed ?? 5 + 6 * skill, air: false,
        target: () => {
          const dash = (c.session.game as unknown as TunnelDashApi).dash;
          if (dash.done || c.session.state !== 'playing') return null;
          if (dash.legIndex !== leg) { leg = dash.legIndex; const l = dash.leg; pts = l ? routePolyline(g, l.route) : []; at = 0; }
          while (at < pts.length - 1 && Math.hypot(pts[at]![0] - s.pos[0], pts[at]![1] - s.pos[2]) < 0.6) at++;
          const p = pts[at];
          return p ? [p[0], 0, p[1]] : null;
        },
      };
    }
    return null;
  };
  ctx.testApi.minigames = {
    /** The catalogue: { id, title, zone, where, scoreKind, bestMedal, best }. */
    list: () => ACTIVITIES.map((a) => ({ id: a.id, title: a.title, zone: a.where.zone, where: a.where.label, scoreKind: a.scoreKind, real: REAL.includes(a.id), bestMedal: progress.bestMedal(a.id), best: progress.bestScore(a.id) })),
    /** Start like the board card does (travels to the place when needed; instantTravel skips the bus animation). */
    start: async (id: ActivityId, opts: StartOptions = {}) => ({ ...(await start(id, { instantTravel: true, ...opts })), state: describe() }),
    state: describe,
    /** A MiniInput for the running minigame, or 'primary' / 'secondary' for the card buttons (Start / Play again / Leave). */
    input: (i: MiniInput | 'primary' | 'secondary' | 'retry') => {
      if (!cur) return false;
      if (i === 'retry') { cur.session.retry(); return true; }
      if (i === 'primary' || i === 'secondary') return cur.session.game.ui.pressCard(i) !== false;
      cur.session.handleInput(i);
      return true;
    },
    /**
     * Let the bots play the running round through the REAL scene: the module's bot for the camera minigames; for
     * the real-player ones a pilot moves the real avatar (rings / clue places / tunnel route) at `speed` m/s.
     * Starts the round when the rules card is still up. null hands control back.
     */
    autoplay: async (skill: number | null, o: { speed?: number } = {}) => {
      const c = cur;
      if (!c) return { ok: false, reason: 'no activity is open' };
      if (skill === null) { c.session.autoplay(null); setPilot(null); return { ok: true, state: describe() }; }
      c.session.autoplay(skill);
      if (c.real) {
        if (c.id === 'swing-trial' && c.course && c.session.state === 'intro') {
          // stand before the start ring; give the server time to accept the relocation before the clock can start
          const a = c.course.checkpoints[0]!, b = c.course.checkpoints[1]!, dx = a.pos[0] - b.pos[0], dz = a.pos[2] - b.pos[2], l = Math.hypot(dx, dz) || 1;
          const sx = a.pos[0] + (dx / l) * (a.radius + 6), sz = a.pos[2] + (dz / l) * (a.radius + 6);
          const far = Math.hypot(sx - s.pos[0], sz - s.pos[2]);
          game.teleport(sx, sz);
          c.lastX = s.pos[0]; c.lastZ = s.pos[2];
          if (s.netStatus === 'online' && far > 8) await sleep(Math.min(20000, (far / 55 + 2.5) * 1000));
        }
        if (cur !== c) return { ok: false, reason: 'the activity was closed' };
        setPilot(pilotFor(c, skill, o.speed));
      }
      if (c.session.state === 'intro') c.session.game.ui.pressCard('primary'); // the rules card's Start button
      return { ok: true, state: describe() };
    },
    abandon: () => { const had = !!cur; cur?.session.leave(); return had; },
    /** Results of the open session's last round, else of the last closed session: { result, model }. */
    results: () => plain(cur?.session.lastResult ? { id: cur.id, open: true, result: cur.session.lastResult, model: cur.session.lastModel } : last ? { id: last.id, open: false, result: last.result, model: last.model } : null),
    /** Top of an online board (course id of a trial: state().course.id -> `swing-trial:<id>`). Rejects offline. */
    leaderboard: (boardId: string, n = 10) => board.top(boardId, n),
    ghost: (boardId: string, name: string) => board.ghost(boardId, name).then((g) => (g ? { length: g.length } : null)),
    /** In-world posts; useSpot(id) teleports there and presses E. */
    spots: () => describe().spots,
    useSpot: async (id: string) => {
      const sp = spots.find((x) => x.id === id);
      if (!sp) return false;
      if (sp.where === 'tunnels') { if (!tunnelsService(ctx)?.inside && !tunnelsService(ctx)?.enter()) return false; game.player.teleport(sp.x, sp.z, game.scenes.current?.collider, game.player.groundY); }
      else { if (!(await goOutside(sp.zone, true))) return false; game.teleport(sp.x, sp.z); }
      syncSpots();
      const it = game.interactions.get(`minigame:${sp.id}`);
      if (!it) return false;
      game.bus.emit('interact', { target: it, handled: false });
      for (let i = 0; i < 100 && !cur; i++) await sleep(50);
      return !!cur;
    },
    /** Stored personal bests (survive a reload). */
    bests: () => ({ points: Object.fromEntries(ACTIVITIES.map((a) => [a.id, progress.bestScore(a.id)])), medals: Object.fromEntries(ACTIVITIES.map((a) => [a.id, progress.bestMedal(a.id)])), raw: plain((() => { try { return JSON.parse(storage?.getItem('ucw.minigames.progress') ?? 'null'); } catch { return null; } })()), runs: (() => { try { return (JSON.parse(storage?.getItem('ucw.minigames.bestRuns') ?? '{"runs":[]}').runs as Array<{ courseId: string; ms: number }>).map((r) => ({ courseId: r.courseId, ms: r.ms })); } catch { return []; } })() }),
    boardCards: () => boardCards().map((c) => ({ id: c.id, title: c.title, best: c.bestText, rewards: c.rewards.length, actions: c.actions.map((a) => a.label) })),
    featuredCourse: () => { const b = trialCourse(featuredSeed()); return b ? { seed: featuredSeed(), id: b.course.id, name: b.course.name, boardId: `swing-trial:${b.course.id}`, rings: b.course.checkpoints.length, gold: formatRunTime(b.course.medals.goldMs) } : null; },
  };
}
