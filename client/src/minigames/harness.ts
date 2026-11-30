// Dev harness for the minigames: /harness/minigames.html. A selector per minigame, a plain stand-in scene,
// playable with mouse / keys / touch and scriptable through window.__mini (see the MiniApi interface below).
// URL: ?game=<id>&skill=<0..1>&seed=<n>&variant=lights-out&length=10&daily=1&bar=0&intro=0
import * as THREE from 'three';
import { questDataFromFiles } from '../../../shared/quests/data.ts';
import { generateSwingTrial } from '../../../shared/quests/generators.ts';
import type { ClassroomFile, FactFile, PoiFile, TunnelFile, Zone } from '../../../shared/types.ts';
import {
  ACTIVITIES, attachDomInput, courseFromTrialObjective, derbyYaw, insertMiniEntry, laDateString, launchMinigame, validateSubmission,
  type ActivityId, type BallparkSite, type C2SMini, type LaunchExtras, type MiniBoardEntry, type MinigameHost, type MinigameSession, type MiniInput,
  type MiniResult, type TrialCourse,
} from './index.ts';

interface OpenOptions { seed?: number; skill?: number | null; intro?: boolean; countdown?: boolean; variant?: 'normal' | 'lights-out'; length?: number; daily?: boolean; race?: 'none' | 'own-best' | 'shared'; wind?: { x: number; z: number } }
interface MiniApi {
  ready: Promise<void>;
  list(): string[];
  /** Opens a minigame (closing the current one). */
  open(id: ActivityId, opts?: OpenOptions): Record<string, unknown>;
  close(): void;
  /** Presses the primary button of the open card (Start / Play again). */
  start(): boolean;
  input(i: MiniInput): void;
  action(name: string, x?: number, y?: number): void;
  /** Bot plays at this skill (0..1); null hands control back. */
  autoplay(skill: number | null): void;
  /** Advances the simulation by `seconds` without waiting for real time (fixed 1/60 steps, no rendering). */
  fast(seconds: number): Record<string, unknown>;
  /** Bot + fast-forward until the results screen (or `maxSeconds`). Returns the result. */
  playToEnd(skill: number, maxSeconds?: number): MiniResult | null;
  state(): Record<string, unknown>;
  result(): MiniResult | null;
  results(): unknown;
  sfxLog: string[];
  rewards: string[];
  errors: string[];
  board(boardId: string): MiniBoardEntry[];
  /** Renderer cost of the last frame and live GPU resource counts (leak checks: open, close, compare). */
  info(): { calls: number; triangles: number; points: number; lines: number; geometries: number; textures: number; programs: number };
}
declare global { interface Window { __mini: MiniApi } }

const canvas = document.getElementById('game') as HTMLCanvasElement;
const hudRoot = document.getElementById('mini-hud') as HTMLDivElement;
const stage = document.getElementById('stage') as HTMLDivElement;
const logEl = document.getElementById('log') as HTMLSpanElement;
const pick = document.getElementById('pick') as HTMLSelectElement;
const skillSel = document.getElementById('skill') as HTMLSelectElement;
const params = new URLSearchParams(location.search);
if (params.get('bar') === '0') document.body.classList.add('nobar');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fd0ee);
scene.add(new THREE.HemisphereLight(0xffffff, 0x4a5a48, 1.15));
const sun = new THREE.DirectionalLight(0xfff2d6, 1.5);
sun.position.set(30, 60, 40);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 2500);
camera.position.set(0, 6, 14);
camera.lookAt(0, 2, 0);

function resize(): void {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (w === 0 || h === 0) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- stand-in services
const sfxLog: string[] = [];
const rewards: string[] = [];
const errors: string[] = [];
window.addEventListener('error', (e) => errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => errors.push(String((e as PromiseRejectionEvent).reason)));

// a local leaderboard with a few obviously-fake bot rows, run through the same validation the server would use
const boards = new Map<string, MiniBoardEntry[]>();
const BOT_ROWS: Record<string, [string, number][]> = {
  'free-throw': [['Bot Arcadia', 118], ['Bot Sepulveda', 71], ['Bot Mulholland', 34]],
  'home-run-derby': [['Bot Arcadia', 2400], ['Bot Sepulveda', 1150], ['Bot Mulholland', 420]],
  'field-goal': [['Bot Arcadia', 2040], ['Bot Sepulveda', 1320], ['Bot Mulholland', 560]],
};
function boardFor(boardId: string, kind: 'points' | 'time'): MiniBoardEntry[] {
  let b = boards.get(boardId);
  if (!b) {
    b = [];
    for (const [name, score] of BOT_ROWS[boardId.split(':')[0]!] ?? []) b = insertMiniEntry(b, { name, score, at: 1 }, kind).entries;
    boards.set(boardId, b);
  }
  return b;
}
const ghosts = new Map<string, string>();
let currentCourse: TrialCourse | null = null;

const host: MinigameHost = {
  camera, hudRoot, quality: /Mobi|Android/i.test(navigator.userAgent) || window.innerWidth < 600 ? 'phone' : 'laptop',
  sfx: (name) => { sfxLog.push(name); if (sfxLog.length > 400) sfxLog.splice(0, 200); logEl.textContent = `sfx: ${sfxLog.slice(-6).join(', ')}`; },
  reward: (id) => { rewards.push(id); },
  onExit: () => { session = null; scene.background = new THREE.Color(0x9fd0ee); },
  playerName: 'You',
  storage: (() => { try { return window.localStorage; } catch { return null; } })(),
  leaderboard: {
    submit: (r) => {
      const msg: Extract<C2SMini, { t: 'mini:submit' }> = { t: 'mini:submit', boardId: r.boardId, score: r.score, seed: r.seed };
      if (r.ghost) msg.ghost = r.ghost;
      const why = validateSubmission(msg, r.activityId === 'swing-trial' ? currentCourse : null);
      if (why) return Promise.resolve({ accepted: false, reason: why });
      const ins = insertMiniEntry(boardFor(r.boardId, r.scoreKind), { name: 'You', score: r.score, at: Date.now(), hasGhost: !!r.ghost, ...(r.medal ? { medal: r.medal } : {}) }, r.scoreKind);
      boards.set(r.boardId, ins.entries);
      if (r.ghost && ins.improved) ghosts.set(`${r.boardId}|You`, r.ghost);
      return Promise.resolve({ accepted: true, rank: ins.rank });
    },
    top: (boardId, n) => Promise.resolve(boardFor(boardId, boardId.startsWith('swing-trial') || boardId.startsWith('tunnel-dash') ? 'time' : 'points').slice(0, n)),
    ghost: (boardId, name) => Promise.resolve(ghosts.get(`${boardId}|${name}`) ?? null),
  },
};

// ---------------------------------------------------------------- data
const getJson = async <T>(name: string): Promise<T | null> => { try { const r = await fetch(`/world/${name}`); return r.ok ? ((await r.json()) as T) : null; } catch { return null; } };
let facts: FactFile | null = null, tunnels: TunnelFile | null = null, site: BallparkSite | null = null, realCourse: TrialCourse | null = null;

/** A slalom of rings for when the real course cannot be generated. */
function fixtureCourse(): TrialCourse {
  const checkpoints = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ pos: [Math.round(Math.sin(i * 0.9) * 28), -i * 70] as [number, number], y: 12 + (i % 3) * 5, radius: i === 0 || i === 7 ? 10 : 9 }));
  const obj = { label: 'Fixture slalom (8 rings)', zone: 'ucla' as const, medals: { goldMs: 24_000, silverMs: 30_000, bronzeMs: 42_000 }, checkpoints };
  return courseFromTrialObjective(obj, () => 0, 'fixture-slalom');
}

const ready = (async (): Promise<void> => {
  [facts, tunnels, site] = await Promise.all([getJson<FactFile>('facts.json'), getJson<TunnelFile>('tunnels.json'), getJson<BallparkSite>('jrs-site.json')]);
  const [ucla, classrooms, pois] = await Promise.all([getJson<Zone>('ucla.json'), getJson<ClassroomFile>('classrooms.json'), getJson<PoiFile>('pois.json')]);
  if (ucla && classrooms) {
    try {
      const data = questDataFromFiles({ ucla, classrooms, facts, pois, tunnels });
      const g = generateSwingTrial(data, 7);
      const obj = g.quest?.objectives.find((o) => o.kind === 'time-trial');
      // flat stand-in ground (y = 0): the harness has no terrain, ring heights are metres above it
      if (obj && obj.kind === 'time-trial') realCourse = courseFromTrialObjective(obj, () => 0);
    } catch (e) { errors.push(`swing trial generator: ${String(e)}`); }
  }
})();

// ---------------------------------------------------------------- session
let session: MinigameSession | null = null;
const BACKGROUND: Record<ActivityId, number> = { 'free-throw': 0x10233a, 'home-run-derby': 0x9fd0ee, 'field-goal': 0xa9d6f0, 'swing-trial': 0xbfe0f5, 'scavenger-hunt': 0xbfe0f5, 'tunnel-dash': 0x070b12 };

function open(id: ActivityId, o: OpenOptions = {}): Record<string, unknown> {
  session?.dispose();
  session = null;
  const extras: LaunchExtras = { seed: o.seed ?? 12345, skipIntro: o.intro === false, countdown: o.countdown };
  scene.background = new THREE.Color(BACKGROUND[id]);
  switch (id) {
    case 'free-throw': session = launchMinigame(host, scene, id, {}, extras); break;
    case 'home-run-derby': session = launchMinigame(host, scene, id, { site, placement: { yaw: derbyYaw(site?.facing ?? 0) } }, extras); break;
    case 'field-goal': session = launchMinigame(host, scene, id, o.wind ? { wind: o.wind } : { weather: { windSpeedMs: 4.5, windDirDeg: 250 }, kickYaw: 0 }, extras); break;
    case 'swing-trial': {
      currentCourse = realCourse ?? fixtureCourse();
      const shared = o.race === 'shared' ? ghosts.get(`swing-trial:${currentCourse.id}|You`) : undefined;
      session = launchMinigame(host, scene, id, { course: currentCourse, race: shared ? 'shared' : o.race ?? 'own-best', sharedGhost: shared ? { encoded: shared, label: 'Board #1' } : undefined }, extras);
      break;
    }
    case 'scavenger-hunt':
      if (!facts) throw new Error('facts.json is not available');
      session = launchMinigame(host, scene, id, { facts, length: o.length ?? 5, daily: o.daily ? laDateString(Date.now()) : undefined, walkSpeed: 22 }, extras);
      break;
    case 'tunnel-dash':
      if (!tunnels) throw new Error('tunnels.json is not available');
      session = launchMinigame(host, scene, id, { tunnels, variant: o.variant ?? 'normal' }, extras);
      break;
  }
  if (o.skill !== undefined && o.skill !== null) session?.autoplay(o.skill);
  return state();
}
const state = (): Record<string, unknown> => (session ? session.debug() : { state: 'closed' });

function fast(seconds: number): Record<string, unknown> {
  const steps = Math.ceil(seconds * 60);
  for (let i = 0; i < steps && session; i++) session.update(1 / 60);
  return state();
}

window.__mini = {
  ready,
  list: () => ACTIVITIES.map((a) => a.id),
  open,
  close: () => { session?.leave(); session = null; },
  start: () => session?.game.ui.pressCard('primary') ?? false,
  input: (i) => session?.handleInput(i),
  action: (name, x, y) => session?.handleInput({ type: 'action', name, x, y }),
  autoplay: (skill) => session?.autoplay(skill),
  fast,
  playToEnd: (skill, maxSeconds = 1200) => {
    if (!session) return null;
    session.autoplay(skill);
    if (session.state === 'intro' || session.state === 'results') session.game.ui.pressCard('primary');
    const s = session;
    for (let i = 0; i < maxSeconds * 60 && session === s && s.state !== 'results'; i++) s.update(1 / 60);
    return s.lastResult;
  },
  state,
  result: () => session?.lastResult ?? session?.game.result ?? null,
  results: () => session?.lastModel ?? null,
  sfxLog, rewards, errors,
  board: (boardId) => boards.get(boardId) ?? [],
  info: () => ({
    calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, points: renderer.info.render.points, lines: renderer.info.render.lines,
    geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, programs: renderer.info.programs?.length ?? 0,
  }),
};

// ---------------------------------------------------------------- UI + loop
for (const a of ACTIVITIES) { const opt = document.createElement('option'); opt.value = a.id; opt.textContent = a.title; pick.append(opt); }
const openFromBar = (): void => { open(pick.value as ActivityId, { skill: skillSel.value === '' ? null : Number(skillSel.value), seed: (Date.now() & 0xffff) + 1 }); };
document.getElementById('open')!.addEventListener('click', openFromBar);
document.getElementById('close')!.addEventListener('click', () => window.__mini.close());
skillSel.addEventListener('change', () => session?.autoplay(skillSel.value === '' ? null : Number(skillSel.value)));
attachDomInput(canvas, window, (i) => session?.handleInput(i));

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  try { session?.update(dt); } catch (e) { errors.push(String(e)); throw e; }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

void ready.then(() => {
  const g = params.get('game') as ActivityId | null;
  if (g && ACTIVITIES.some((a) => a.id === g)) {
    pick.value = g;
    open(g, {
      seed: params.has('seed') ? Number(params.get('seed')) : undefined, skill: params.has('skill') ? Number(params.get('skill')) : null,
      intro: params.get('intro') !== '0', variant: params.get('variant') === 'lights-out' ? 'lights-out' : 'normal',
      length: params.has('length') ? Number(params.get('length')) : undefined, daily: params.get('daily') === '1',
    });
  }
});
