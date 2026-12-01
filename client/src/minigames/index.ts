// minigames - opt-in, self-contained activities on top of the pure cores in shared/minigames.ts and
// shared/replay.ts. Nothing here is wired into main.ts, the core or the quest module; the integrator does
// that with the steps below. Every activity is optional, can be left at any moment (Leave / Esc), lasts
// 1-3 minutes, works solo and offline, and only ever hands out COSMETIC reward ids.
//
// PUBLIC API
//   ACTIVITIES                       catalogue for the quest board (id, title, blurb, rules, where, players, minutes)
//   launchMinigame(host, scene, id, options) -> MinigameSession
//                                    rules card -> countdown -> play -> results (score, medal, personal best,
//                                    leaderboard snippet, play again / leave). Drive it with update(dt) and
//                                    handleInput(MiniInput) (or attachDomInput). session.leave() ends it.
//   createFreeThrow / createDerby / createFieldGoal / createSwingTrial / createScavengerHunt / createTunnelDash
//                                    the bare minigames: create(opts) -> { group, hud, ui, prepare(), start(),
//                                    update(dt), handleInput(i), result, abandon(), autoplay(skill), debug(), dispose() }
//   MinigameHost                     what a minigame needs from the game: camera (+ acquire / release hooks),
//                                    hudRoot, quality, sfx(name, opts), reward(id), onExit(result),
//                                    optional leaderboard { submit, top, ghost }, playerName, storage
//   MiniInput, attachDomInput        device-independent input + the DOM adapter (mouse, touch, keyboard)
//   GhostPlayer, AvatarFactory       translucent ghost avatar + grapple line + route line for any decoded ghost
//   MiniHud, resultsModel, MiniProgress, SFX_NAMES, derbyYaw
//   Pure cores / protocol (re-exported from shared): see shared/minigames.ts and shared/replay.ts
//
// WIRING (after the core Game exists; `game` = window.__game.game, `ctx` = the app context)
//
//   1. Host (once):
//        const host: MinigameHost = {
//          camera: game.camera, hudRoot: game.ui.root, quality: game.quality.preset,
//          acquireCamera: () => game.blockInput('minigame', true),   // pause the player rig + camera controller
//          releaseCamera: () => game.blockInput('minigame', false),
//          sfx: (name, o) => audio.play(`mini/${name}`, o),            // SFX_NAMES lists every cue; ignore unknown ones
//          reward: (id) => cosmetics.unlock(id),                       // same store as the quest cosmetics
//          onExit: (result) => { session = null; questBoard.reopen(); },
//          leaderboard: netBoard,                                      // step 5; omit to stay local
//          playerName: game.state.name, storage: localStorage,
//        };
//   2. Quest board: list ACTIVITIES next to QUEST_DEFS (title, blurb, where.label, estMinutes, players).
//      Offer an activity when the player is at its place (where.zone / where.landmarkId) or anywhere for the
//      campus-wide ones. On pick:
//        session = launchMinigame(host, game.scene, 'free-throw', { placement: { position: [x, y, z], yaw } });
//      Placements (minigame local frames):
//        free-throw      hoop above the local origin, shooter at local +z. Needs a clear 22 x 17 m floor: put it on
//                        the Pauley Pavilion court (landmark model floor centre, yaw = court axis) with
//                        scenery: false to reuse the real court, or anywhere flat with scenery: true.
//        home-run-derby  position = [site.home[0], terrainY, site.home[1]], yaw = derbyYaw(site.facing),
//                        site = world/jrs-site.json (zone 'jrs'); scenery: false on the real ballpark model.
//        field-goal      position = base of the goal posts (Rose Bowl model: goalPosts), yaw = the kicker's yaw
//                        looking at the posts; pass kickYaw = that yaw and weather = ctx.weather for zone
//                        'rosebowl' ({ windSpeedMs, windDirDeg }); scenery: false inside the real stadium.
//        swing-trial     no placement (absolute course coordinates). course = courseFromTrialObjective(
//                        generateSwingTrial(questData, seed).quest.objectives[0], heightfield.heightAt.bind(heightfield)).
//                        Pass standIn: false and feed the real traversal state (step 4).
//        scavenger-hunt  no placement; facts = world/facts.json, daily: laDateString(Date.now()) for the shared
//                        daily hunt. standIn: false + step 4.
//        tunnel-dash     no placement; tunnels = world/tunnels.json. standIn: false + step 4 while the player is
//                        in the tunnel scene (teleport them to dash.plan.startNode's position first).
//   3. Every frame and on input, while a session is open:
//        game.addSystem((dt) => session?.update(dt));
//        const detach = attachDomInput(game.canvas, window, (i) => session?.handleInput(i));   // or map your own events
//   4. Real-player feeds (standIn: false). `session.game` is the running minigame:
//        swing-trial     (session.game as SwingTrialMinigameApi).feed({ pos: [x, y, z], yaw, anim, grapple })  each frame
//        scavenger-hunt  api.setPlayer(x, z) each frame; api.readPlaque(placeId) when the player uses the fact
//                        marker / plaque of a FactPlace (EventBus 'interact' on facts markers -> place id)
//        tunnel-dash     api.setPlayer(x, z, yaw) each frame from the tunnel scene
//   5. Leaderboard (optional). Merge C2SMini into C2S and S2CMini into S2C. Client:
//        submit: (r) => rpc({ t: 'mini:submit', boardId: r.boardId, score: r.score, seed: r.seed, ghost: r.ghost })
//        top:    (boardId, n) => rpc({ t: 'mini:top', boardId, n }).then((m) => m.entries)
//        ghost:  (boardId, name) => rpc({ t: 'mini:ghost', boardId, name }).then((m) => m.ghost)
//      Server (hub): if (isC2SMiniType(msg.t)) { const m = parseC2SMini(msg); ... }
//        mini:submit -> rate-limit with MINI_LIMITS.submitCooldownMs; const why = validateSubmission(m, course)
//                       (course: for 'swing-trial:<id>' regenerate / look up the TrialCourse; for
//                       'tunnel-dash:dash-<variant>-<seed36>' rebuild generateDash + dashCourse); if (why) reply
//                       { accepted: false, reason: why } else insertMiniEntry(board, { name, score, medal, at, hasGhost }, kind)
//                       and keep the ghost text for the top MINI_LIMITS.ghostsKept entries.
//        mini:top    -> { t: 'mini:top', boardId, scoreKind, entries: board.slice(0, n) }
//        mini:ghost  -> the stored ghost string or null. Race it with
//                       launchMinigame(host, scene, 'swing-trial', { course, race: 'shared', sharedGhost: { encoded, label: name, ms } }).
//   6. Ghost avatars: pass options.avatar = () => ({ object: buildAvatar(...), setAnim }) so ghosts look like
//      players; GhostPlayer clones the materials and makes them translucent.
//
// THINGS THE INTEGRATOR MUST GET RIGHT
//   * Call session.update(dt) even while the rules / results card is up (it keeps the scene alive), and stop
//     calling the game's own camera controller between acquireCamera() and releaseCamera().
//   * A minigame holds DOM + GPU resources: always end with session.leave() or session.dispose().
//   * Pointer input must be fractions of the canvas (x right, y down); attachDomInput does this.
//   * Derby: the group is mirrored (scale.z = -1) to match the sim's field frame; do not re-parent its children.
//   * Hunt text: only ScavengerHunt / buildClue output is shown; never add text about a place from elsewhere.
//   * host.onExit(result): finished MiniResult (left from the results card), a completed = false result (left
//     mid-round) or null (left from the rules card / countdown). The session is already disposed when it fires.
//     A bare create*() minigame used WITHOUT a session does not dispose itself on Leave: pass onLeave and call
//     dispose() there.
//   * Time boards: a result only carries `ghost` when the run passed validateRun locally; submit it as is. The
//     dash ghost's height is TunnelDash.y (node floor heights blended along each leg) + 1 m, the same datum
//     dashCourse() uses, so the server check needs nothing but the board id to rebuild the course.
//   * Point boards: validateSubmission bounds the score per game; hunt boards must keep the id shape
//     `scavenger-hunt:<YYYY-MM-DD|free>:<stops>` (the bound is stops * 1000, see huntBoardMaxScore).
//   * Cost (harness, measured): 5-30 draw calls and 0.7-12 k triangles per minigame, no textures, no leaks
//     (renderer.info.memory returns to baseline after leave()).
import type * as THREE from 'three';
import { getActivity, HUNT, type ActivityId } from '../../../shared/minigames.ts';
import type { BaseMinigame } from './base.ts';
import { createDerby, type DerbyOptions } from './derby.ts';
import { createFieldGoal, type FieldGoalOptions } from './fieldGoal.ts';
import { createFreeThrow, type FreeThrowOptions } from './freeThrow.ts';
import type { MinigameHost, MiniInput } from './host.ts';
import { createScavengerHunt, type ScavengerApi, type ScavengerOptions } from './scavenger.ts';
import { MinigameSession, type SessionOptions } from './session.ts';
import { createSwingTrial, type SwingTrialMinigameApi, type SwingTrialOptions } from './swingTrial.ts';
import { createTunnelDash, type TunnelDashApi, type TunnelDashOptions } from './tunnelDash.ts';

export * from '../../../shared/minigames.ts';
export {
  BEST_RUN_KEY, BestRunStore, decodeGhost, encodeGhost, formatDelta, formatRunTime, GHOST_ANIMS, GHOST_HZ, GHOST_LIMITS, ghostCheckpointTimes, GhostRecorder,
  RunTimer, sampleGhost, startOwnGhostRace, startSharedGhostRace,
} from '../../../shared/replay.ts';
export type { Checkpoint3, Ghost, GhostFrame, GhostPose, GhostRace, KeyValueStore, SplitInfo, StoredRun } from '../../../shared/replay.ts';
export { BaseMinigame, type CommonOptions } from './base.ts';
export { createDerby, derbyYaw, type DerbyOptions } from './derby.ts';
export { createFieldGoal, type FieldGoalOptions } from './fieldGoal.ts';
export { createFreeThrow, type FreeThrowOptions } from './freeThrow.ts';
export { GhostPlayer, type AvatarFactory, type GhostAvatar, type GhostPlayerOptions } from './ghostPlayer.ts';
export { Glider, gliderBot, GLIDER } from './glider.ts';
export { SFX_NAMES, type LeaderboardReply, type Minigame, type MinigameHost, type MiniInput, type Placement, type SfxName, type SfxOpts } from './host.ts';
export { MiniHud, type Meter, type Tone } from './hud.ts';
export * from './hudModels.ts';
export { createScavengerHunt, type ScavengerApi, type ScavengerOptions } from './scavenger.ts';
export { MinigameSession, type SessionOptions, type SessionState } from './session.ts';
export { MINI_STORE_KEY, MiniProgress } from './storage.ts';
export { createSwingTrial, type SwingTrialMinigameApi, type SwingTrialOptions } from './swingTrial.ts';
export { createTunnelDash, type TunnelDashApi, type TunnelDashOptions } from './tunnelDash.ts';

type Own<T> = Omit<T, 'host' | 'onLeave' | 'seed'>;
/** Per-activity options of launchMinigame (the minigame's own options minus what the session supplies). */
export interface LaunchOptions {
  'free-throw': Own<FreeThrowOptions>;
  'home-run-derby': Own<DerbyOptions>;
  'field-goal': Own<FieldGoalOptions>;
  'swing-trial': Own<SwingTrialOptions>;
  'scavenger-hunt': Own<ScavengerOptions>;
  'tunnel-dash': Own<TunnelDashOptions>;
}
export type LaunchExtras = Pick<SessionOptions, 'seed' | 'skipIntro' | 'countdown' | 'progress' | 'reseed'>;

/**
 * Opens an activity: builds the minigame, adds its group to `scene` and shows the rules card.
 * Keep calling session.update(dt) and session.handleInput(i); host.onExit fires when the player leaves.
 */
export function launchMinigame<K extends ActivityId>(host: MinigameHost, scene: THREE.Object3D, id: K, options: LaunchOptions[K], extras: LaunchExtras = {}): MinigameSession {
  const info = getActivity(id);
  const common = { host, scene, activity: id, ...extras };
  const o = options as LaunchOptions[ActivityId];
  switch (id) {
    case 'free-throw': return new MinigameSession({ ...common, create: (seed, onLeave) => createFreeThrow({ ...(o as LaunchOptions['free-throw']), host, seed, onLeave }) });
    case 'home-run-derby': return new MinigameSession({ ...common, create: (seed, onLeave) => createDerby({ ...(o as LaunchOptions['home-run-derby']), host, seed, onLeave }) });
    case 'field-goal': return new MinigameSession({ ...common, create: (seed, onLeave) => createFieldGoal({ ...(o as LaunchOptions['field-goal']), host, seed, onLeave }) });
    case 'swing-trial': {
      const t = o as LaunchOptions['swing-trial'];
      return new MinigameSession({ ...common, meta: t.course.name, medalTimes: () => t.course.medals, create: (seed, onLeave) => createSwingTrial({ ...t, host, seed, onLeave }) });
    }
    case 'scavenger-hunt': {
      const h = o as LaunchOptions['scavenger-hunt'];
      const frac = info.medalPoints!;
      return new MinigameSession({
        ...common, reseed: extras.reseed ?? (h.daily ? 'same' : 'new'), meta: h.daily ? `Daily hunt ${h.daily}` : `${h.length ?? HUNT.lengths[0]} places`,
        medalPoints: (g) => { const max = (g as BaseMinigame & ScavengerApi).hunt.maxScore; return { gold: max * frac.gold, silver: max * frac.silver, bronze: max * frac.bronze }; },
        create: (seed, onLeave) => createScavengerHunt({ ...h, host, seed, onLeave }),
      });
    }
    case 'tunnel-dash': {
      const d = o as LaunchOptions['tunnel-dash'];
      return new MinigameSession({
        ...common, reseed: extras.reseed ?? 'same', meta: d.variant === 'lights-out' ? 'Lights Out' : 'Imagined tunnels, not the real layout',
        medalTimes: (g) => (g as BaseMinigame & TunnelDashApi).dash.plan.medals,
        create: (seed, onLeave) => createTunnelDash({ ...d, host, seed, onLeave }),
      });
    }
    default: throw new Error(`unknown activity ${String(id)}`);
  }
}

export type { SwingTrialMinigameApi as SwingTrialApi };

/**
 * DOM adapter: turns pointer events on `canvas` and key events on `keyTarget` into MiniInput. Returns a
 * function that removes the listeners. Keys typed into inputs / textareas are ignored.
 */
export function attachDomInput(canvas: HTMLElement, keyTarget: Window | HTMLElement, sink: (input: MiniInput) => void): () => void {
  const frac = (e: PointerEvent): { x: number; y: number } => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / Math.max(1, r.width), y: (e.clientY - r.top) / Math.max(1, r.height) };
  };
  const pointer = (phase: 'down' | 'move' | 'up' | 'cancel') => (ev: Event): void => {
    const e = ev as PointerEvent;
    const p = frac(e);
    if (phase === 'down') { try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events have no capture */ } }
    sink({ type: 'pointer', phase, x: p.x, y: p.y, id: e.pointerId, touch: e.pointerType === 'touch' || e.pointerType === 'pen' });
    if (e.pointerType === 'touch') e.preventDefault();
  };
  const down = pointer('down'), move = pointer('move'), up = pointer('up'), cancel = pointer('cancel');
  const GAME_KEYS = new Set(['Space', 'Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyG', 'KeyH']);
  const key = (phase: 'down' | 'up') => (ev: Event): void => {
    const e = ev as KeyboardEvent;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (!GAME_KEYS.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    sink({ type: 'key', phase, code: e.code, repeat: e.repeat });
  };
  const kd = key('down'), ku = key('up');
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  keyTarget.addEventListener('keydown', kd);
  keyTarget.addEventListener('keyup', ku);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    keyTarget.removeEventListener('keydown', kd);
    keyTarget.removeEventListener('keyup', ku);
  };
}
