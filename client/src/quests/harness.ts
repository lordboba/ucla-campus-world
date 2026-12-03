// Standalone dev harness for the quests module: http://localhost:<port>/harness/quests.html
// Real world files from /world (falls back to the fixture campus), a fake HUD, a small three.js scene with the
// world props, a fake game server for lobbies / Class Rush, and buttons + window.__quests to drive everything.
//   ?clean=1   hide the harness control panel (screenshots)      ?fixture=1   force the fixture campus
import * as THREE from 'three';
import type { ClassroomFile, DormFile, FactFile, GameState, PoiFile, TunnelFile, Zone } from '../../../shared/types.ts';
import {
  createTagState, currentObjective, generateBearTag, generateHideSeek, QUEST_DEFS, questDataFromFiles, ringSections, solveKick, stampKey,
  tagOutcomeFor, tagStep,
} from '../../../shared/quests.ts';
import type { C2SQuest, LobbyInfo, QuestData, QuestEvent, QuestId, QuestInstance, QuestTarget, S2CQuest, TagState } from '../../../shared/quests.ts';
import { makeFixtureQuestData } from './fixture.ts';
import { QuestManager, QuestUi, attachCarriedItem, createCarriedItem, createCheckpointRing, createObjectiveBeacon, createQuestBoardProp } from './index.ts';
import type { QuestProp } from './index.ts';

const params = new URLSearchParams(location.search);
if (params.get('clean') === '1') document.body.classList.add('clean');
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const status = $('harness-status');

// ---------------------------------------------------------------- data
async function getJson<T>(name: string): Promise<T | null> {
  try { const r = await fetch(`/world/${name}`); return r.ok ? (await r.json()) as T : null; } catch { return null; }
}
async function loadData(): Promise<{ data: QuestData; real: boolean }> {
  if (params.get('fixture') === '1') return { data: makeFixtureQuestData(), real: false };
  const [ucla, rosebowl, classrooms, dorms, facts, pois, tunnels] = await Promise.all([
    getJson<Zone>('ucla.json'), getJson<Zone>('rosebowl.json'), getJson<ClassroomFile>('classrooms.json'), getJson<DormFile>('dorms.json'),
    getJson<FactFile>('facts.json'), getJson<PoiFile>('pois.json'), getJson<TunnelFile>('tunnels.json'),
  ]);
  if (!ucla || !classrooms) return { data: makeFixtureQuestData(), real: false };
  const stadium = rosebowl?.buildings.find((b) => /rose bowl stadium/i.test(b.name ?? ''));
  return {
    data: questDataFromFiles({ ucla, rosebowl, classrooms, dorms, facts, pois, tunnels, ...(stadium ? { seatSections: ringSections(stadium.centroid, 110, 140, 28) } : {}) }),
    real: true,
  };
}

// ---------------------------------------------------------------- clock (skewable so timers can be fast-forwarded)
let skew = 0;
const now = (): number => Date.now() + skew;

// ---------------------------------------------------------------- three.js backdrop with the world props
const canvas = $<HTMLCanvasElement>('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(1);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#bcd6ea');
scene.fog = new THREE.Fog('#bcd6ea', 60, 190);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
camera.position.set(6.5, 4.2, -11.5);
camera.lookAt(0.5, 2.1, 2);
scene.add(new THREE.HemisphereLight('#ffffff', '#8a9a78', 1.25));
const sun = new THREE.DirectionalLight('#fff3d6', 1.6);
sun.position.set(-8, 14, -10);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshLambertMaterial({ color: '#8fb46f' }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
const plaza = new THREE.Mesh(new THREE.CircleGeometry(9, 40), new THREE.MeshLambertMaterial({ color: '#d9cfb8' }));
plaza.rotation.x = -Math.PI / 2; plaza.position.y = 0.02;
scene.add(plaza);
const props: QuestProp[] = [];
const board = createQuestBoardProp();
board.object.position.set(-1.6, 0, 3);
board.object.rotation.y = 0.25;
props.push(board);
// a stand-in avatar (capsule, facing -z) that carries whatever the quest says
const avatar = new THREE.Group();
const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.9, 4, 10), new THREE.MeshLambertMaterial({ color: '#2774ae' }));
body.position.y = 0.78;
const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 10), new THREE.MeshLambertMaterial({ color: '#f1c9a5' }));
head.position.y = 1.62;
avatar.add(body, head);
avatar.position.set(2.2, 0, 0.6);
avatar.rotation.y = 0.5;
scene.add(avatar);
const rings = [0, 1, 2].map((i) => {
  const r = createCheckpointRing(3.2, 'laptop');
  r.object.position.set(-6 - i * 6.5, 6.5 + i * 2.2, 15 + i * 15);
  r.setHeading(0.42);
  r.setState(i === 0 ? 'next' : 'upcoming');
  props.push(r);
  return r;
});
const beacon = createObjectiveBeacon({ radius: 3, height: 40 });
beacon.object.position.set(5.5, 0, 26);
beacon.object.visible = false;
props.push(beacon);
for (const p of props) scene.add(p.object);
let carried: { prop: QuestProp; detach: () => void } | null = null;

function resize(): void {
  const w = window.innerWidth, hgt = window.innerHeight;
  renderer.setSize(w, hgt, false);
  camera.aspect = w / Math.max(1, hgt);
  camera.fov = w < hgt ? 68 : 50;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- fake HUD hooks
function hudToast(text: string): void {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  const box = $('harness-toasts');
  box.append(el);
  while (box.childElementCount > 3) box.firstElementChild?.remove();
  setTimeout(() => el.remove(), 3800);
}

// ---------------------------------------------------------------- fake game server (lobbies, tag rounds, Class Rush)
const ME = 'me';
const BOTS = [{ id: 'bot-1', name: 'Arjun' }, { id: 'bot-2', name: 'Lucía' }, { id: 'bot-3', name: 'Tomasz' }];
class FakeServer {
  deliver: (msg: S2CQuest) => void = () => undefined;
  private lobby: LobbyInfo | null = null;
  private tag: TagState | null = null;
  private timers: number[] = [];
  private rushIn = false;
  private rushRound = 0;
  constructor(private readonly data: () => QuestData) {}
  private later(ms: number, fn: () => void): void { this.timers.push(window.setTimeout(fn, ms)); }
  private clear(): void { for (const t of this.timers) window.clearTimeout(t); this.timers = []; }
  private openLobbies(): LobbyInfo[] {
    return [
      { id: 'L-arjun', activity: 'bear-tag', hostId: 'bot-1', playerIds: ['bot-1', 'bot-2'], maxPlayers: 16, phase: 'lobby' },
      { id: 'L-tomasz', activity: 'bear-tag', hostId: 'bot-3', playerIds: ['bot-3'], maxPlayers: 16, phase: 'running' },
      { id: 'L-lucia', activity: 'hide-seek', hostId: 'bot-2', playerIds: ['bot-2', 'bot-3'], maxPlayers: 12, phase: 'lobby', buildingId: 'x', buildingName: 'Boelter Hall' },
    ];
  }
  private pushLobby(): void { this.deliver({ t: 'lobby:state', lobby: this.lobby ? { ...this.lobby, playerIds: this.lobby.playerIds.slice() } : null }); }
  private pushTag(): void { if (this.lobby && this.tag) this.deliver({ t: 'tag:state', lobbyId: this.lobby.id, state: this.tag, serverTime: now() }); }
  private stepTag(input: Parameters<typeof tagStep>[1]): void {
    if (!this.tag || !this.lobby) return;
    const r = tagStep(this.tag, input, now());
    this.tag = r.state;
    for (const ev of r.events) this.deliver({ t: 'tag:event', lobbyId: this.lobby.id, event: ev });
    this.pushTag();
    if (r.events.some((e) => e.t === 'ended')) {
      this.lobby.phase = 'ended';
      this.pushLobby();
      const st = this.tag;
      this.deliver({
        t: 'activity:result', lobbyId: this.lobby.id, activity: 'bear-tag',
        ranking: (st.ranking ?? []).map((x) => ({ id: x.id, name: x.id === ME ? 'Maya' : BOTS.find((b) => b.id === x.id)?.name ?? x.id, ...tagOutcomeFor(st, x.id) })),
      });
      this.clear();
    }
  }
  send(msg: C2SQuest): void {
    switch (msg.t) {
      case 'lobby:list': this.deliver({ t: 'lobby:list', lobbies: this.openLobbies() }); break;
      case 'lobby:create': case 'lobby:join': {
        const joining = msg.t === 'lobby:join' ? this.openLobbies().find((l) => l.id === msg.lobbyId) : undefined;
        if (msg.t === 'lobby:join' && (!joining || joining.phase !== 'lobby')) { this.deliver({ t: 'quest:error', code: 'lobby-closed', message: 'That lobby is not open any more.' }); break; }
        const activity = joining?.activity ?? (msg.t === 'lobby:create' && msg.activity !== 'hedrick-race' ? msg.activity : 'bear-tag');
        this.clear();
        this.lobby = joining ? { ...joining, playerIds: [...joining.playerIds, ME] } : { id: 'L-mine', activity, hostId: ME, playerIds: [ME], maxPlayers: activity === 'bear-tag' ? 16 : 12, phase: 'lobby' };
        if (activity === 'hide-seek') {
          const g = generateHideSeek(this.data(), 7);
          if (g.quest) { this.lobby.buildingId = g.config.buildingId; this.lobby.buildingName = g.config.buildingName; }
        } else {
          const g = generateBearTag(this.data(), 7);
          if (g.quest) {
            // a short round so the harness can show a whole game: 3 s countdown, 40 s of play
            this.tag = createTagState({ ...g.config, countdownMs: 3000, durationMs: 40_000 });
            for (const id of this.lobby.playerIds) this.tag = tagStep(this.tag, { t: 'join', id }, now()).state;
          }
        }
        this.pushLobby();
        if (!joining) BOTS.slice(0, 2).forEach((b, i) => this.later(900 + i * 900, () => {
          if (!this.lobby || this.lobby.phase !== 'lobby') return;
          this.lobby.playerIds.push(b.id);
          this.pushLobby();
          if (this.tag) this.stepTag({ t: 'join', id: b.id });
        }));
        break;
      }
      case 'lobby:leave': this.clear(); this.lobby = null; this.tag = null; this.pushLobby(); break;
      case 'lobby:start': {
        if (!this.lobby) break;
        if (this.lobby.activity !== 'bear-tag' || !this.tag) { this.deliver({ t: 'quest:error', code: 'rejected', message: 'The harness server only plays Bruin Bear Tag rounds.' }); break; }
        this.lobby.phase = 'running';
        this.pushLobby();
        this.stepTag({ t: 'start', by: this.lobby.hostId });
        const tick = (): void => {
          if (!this.tag || this.tag.phase === 'ended' || this.tag.phase === 'lobby') return;
          this.stepTag({ t: 'tick' });
          // bots wander into each other: whoever is "it" tags somebody every few seconds
          const st = this.tag;
          if (st && st.phase === 'playing' && st.itId !== null && now() >= st.itFrozenUntil && Math.random() < 0.3) {
            const others = st.players.filter((p) => p.id !== st.itId);
            const target = others[Math.floor(Math.random() * others.length)];
            if (target) {
              const [bx, bz] = st.config.bearPos;
              this.stepTag({ t: 'move', id: st.itId, zone: 'ucla', p: [bx + 30, 0, bz + 30] });
              this.stepTag({ t: 'move', id: target.id, zone: 'ucla', p: [bx + 31, 0, bz + 30] });
              this.stepTag({ t: 'claim', by: st.itId, target: target.id });
            }
          }
          this.later(1000, tick);
        };
        this.later(1000, tick);
        break;
      }
      case 'lobby:again': {
        if (!this.lobby || !this.tag) break;
        this.tag = tagStep(this.tag, { t: 'reset', by: this.lobby.hostId }, now()).state;
        this.lobby.phase = 'lobby';
        this.pushLobby();
        this.pushTag();
        break;
      }
      case 'rush:opt':
        this.rushIn = msg.in;
        if (!msg.in) { this.deliver({ t: 'rush:state', optedIn: false, players: 0, game: null }); break; }
        this.deliver({ t: 'rush:state', optedIn: true, players: 6, game: null });
        this.later(1200, () => { this.rushRoundStart(); });
        break;
      case 'quest:board': this.deliver({ t: 'quest:board', questId: msg.questId, entries: [{ name: 'Lucía', ms: 41_200, medal: 'gold', at: now() }] }); break;
      default: break;
    }
  }
  rushRoundStart(): void {
    if (!this.rushIn) return;
    const rooms = this.data().classrooms.filter((c) => c.osmBuildingId !== undefined);
    const room = rooms[(this.rushRound * 37 + 11) % rooms.length];
    this.rushRound++;
    const game: GameState = { round: this.rushRound, targetClassroomId: room.id, endsAt: now() + 150_000, scores: { 'bot-1': 2, 'bot-2': 1 } };
    this.deliver({ t: 'rush:state', optedIn: true, players: 6, game, event: 'round-start' });
  }
  rushWin(): void {
    if (!this.rushIn) return;
    this.deliver({ t: 'rush:state', optedIn: true, players: 6, game: { round: this.rushRound, targetClassroomId: null, endsAt: now() + 8000, scores: { [ME]: 1 }, lastWinner: ME }, event: 'round-won' });
  }
}

// ---------------------------------------------------------------- an "honest player": the next event the current objective wants
function eventForTarget(t: QuestTarget): QuestEvent {
  switch (t.kind) {
    case 'point': return { t: 'reached-point', zone: t.place.zone, pos: t.place.pos };
    case 'building': return { t: 'entered-building', buildingId: t.buildingId };
    case 'classroom': return { t: 'entered-room', classroomId: t.classroomId };
    case 'dorm-room': return { t: 'entered-dorm-room', dormId: t.dormId, room: t.room };
    case 'poi': return { t: 'reached-poi', poiId: t.poiId };
  }
}
function nextEvent(inst: QuestInstance): QuestEvent | null {
  const o = currentObjective(inst);
  if (!o) return null;
  const p = inst.progress;
  switch (o.kind) {
    case 'go-to': return { t: 'reached-point', zone: o.place.zone, pos: o.place.pos };
    case 'enter-zone': return { t: 'entered-zone', zone: o.zone };
    case 'enter-building': return { t: 'entered-building', buildingId: o.buildingId };
    case 'enter-classroom': case 'photo-identify': return { t: 'entered-room', classroomId: o.classroomId };
    case 'enter-dorm-room': return { t: 'entered-dorm-room', dormId: o.dormId, room: o.room };
    case 'reach-poi': return { t: 'reached-poi', poiId: o.poiId };
    case 'collect-stamp': return { t: 'collected', stampKey: o.stampKey };
    case 'carry': return eventForTarget(p.carrying > 0 ? o.dropoff : o.pickup);
    case 'read-plaque': return { t: 'interacted', targetId: o.landmarkId };
    case 'reach-seat-section': return { t: 'reached-section', sectionId: o.sectionId };
    case 'time-trial': return { t: 'checkpoint', index: p.checkpoint };
    case 'tunnel-stamps': { const id = o.stampIds.find((x) => !p.collected.includes(x)); return id !== undefined ? { t: 'collected', stampKey: stampKey('tunnel', id) } : null; }
    case 'kick-field-goal': case 'tag-player': case 'hide-seek-role': return null;
  }
}

// ---------------------------------------------------------------- boot
const { data, real } = await loadData();
const server = new FakeServer(() => data);
let ui: QuestUi | null = null;
const manager = new QuestManager({
  data, now, playerId: ME,
  storageKey: 'ucla-campus-world:quests:harness',
  host: {
    toast: (text, o) => { if (o?.action && ui) ui.toast(text, o); else hudToast(text); },
    setWaypoint: (wp, place) => {
      $('harness-wp').textContent = wp ? `${wp.label}${wp.floor !== undefined ? ` · floor ${wp.floor}` : ''}` : 'no waypoint';
      beacon.object.visible = place !== null;
    },
    carry: {
      attach: (item, count) => { carried?.detach(); carried?.prop.dispose(); const prop = createCarriedItem(item.id, count); carried = { prop, detach: attachCarriedItem(avatar, prop) }; },
      detach: () => { carried?.detach(); carried?.prop.dispose(); carried = null; },
    },
    send: (msg) => { window.setTimeout(() => server.send(msg), 60); },
    claimRush: () => { window.setTimeout(() => server.rushWin(), 700); },
  },
});
server.deliver = (msg) => { manager.handleServer(msg); };
manager.setPlayers([{ id: ME, name: 'Maya' }, ...BOTS]);
manager.setOnline(true);
ui = new QuestUi({ root: $('ui'), manager, photoBase: '/', extras: () => ({ stamps: { collected: 37, total: 412 } }), onOpenStampBook: () => hudToast('(the facts module would open the stamp book here)') });
$('hud-buttons').append(ui.createHudButton());
status.textContent = `quests harness · ${real ? 'real world files' : 'fixture campus'}`;

const api = {
  manager, ui, server, data, real,
  /** For reviews: renderer.info, extra camera angles (three.view(x, y, z, lookX, lookY, lookZ)). */
  three: { scene, camera, renderer, view: (x: number, y: number, z: number, lx = 0, ly = 2, lz = 2): void => { camera.position.set(x, y, z); camera.lookAt(lx, ly, lz); renderer.render(scene, camera); } },
  start: (id: QuestId, seed?: number) => manager.start(id, seed),
  /** Feed the event(s) an honest player would produce next. */
  next: (n = 1): void => {
    for (let i = 0; i < n; i++) {
      const inst = manager.getState().solo;
      if (!inst) return;
      const kick = manager.kickSetup();
      if (kick) { const s = solveKick(kick.setup); manager.kick(s?.power ?? 0.7, s?.angle ?? 40, s?.aimX ?? 0); continue; }
      const ev = nextEvent(inst);
      if (ev) manager.feed(ev);
    }
  },
  /** Play the running solo quest to the end. */
  finish: (): void => { for (let i = 0; i < 300 && manager.getState().solo; i++) api.next(); },
  skipTime: (ms: number): void => { skew += ms; manager.update(null); },
  feed: (ev: QuestEvent) => manager.feed(ev),
  reset: (): void => { localStorage.removeItem('ucla-campus-world:quests:harness'); location.reload(); },
  rushRound: () => server.rushRoundStart(),
  rushWin: () => server.rushWin(),
  ringState: (i: number) => rings.forEach((r, k) => r.setState(k < i ? 'passed' : k === i ? 'next' : 'upcoming')),
};
(window as unknown as { __quests: typeof api }).__quests = api;

// control panel
const controls = $('harness-controls');
const row = (label: string, buttons: [string, () => void][]): void => {
  const lbl = document.createElement('div'); lbl.className = 'lbl'; lbl.textContent = label;
  const r = document.createElement('div'); r.className = 'row';
  for (const [text, fn] of buttons) { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.addEventListener('click', fn); r.append(b); }
  controls.append(lbl, r);
};
row('Start (same as the board)', QUEST_DEFS.filter((d) => d.mode === 'quest').map((d) => [d.title.replace(/ at the Rose Bowl| Schedule| Week/g, ''), () => { const r = api.start(d.id); if (!r.ok) hudToast(r.reason); }]));
row('Simulate the player', [['Next event', () => api.next()], ['Finish quest', () => api.finish()], ['+30 s', () => api.skipTime(30_000)], ['+5 min', () => api.skipTime(300_000)]]);
row('Panels', [['Board', () => ui?.openBoard()], ['Wardrobe', () => ui?.openWardrobe()], ['Tag lobby', () => ui?.openLobby('bear-tag')], ['Hide & seek lobby', () => ui?.openLobby('hide-seek')], ['Photo', () => ui?.openPhoto()], ['Kick', () => ui?.openKick()]]);
row('Class Rush (after opting in on the board)', [['New round', () => api.rushRound()], ['I win', () => api.rushWin()]]);
row('Misc', [['Offline', () => manager.setOnline(false)], ['Online', () => manager.setOnline(true)], ['Reset save', () => api.reset()]]);

// frame loop: quests are throttled inside manager.update; the scene is tiny
const clock = new THREE.Clock();
let acc = 0;
function frame(): void {
  requestAnimationFrame(frame);
  const dt = clock.getDelta();
  acc += dt;
  manager.update(null);
  const t = clock.elapsedTime;
  for (const p of props) p.update(t);
  carried?.prop.update(t);
  if (acc < 1 / 31) return;   // ~30 fps is plenty for a backdrop
  acc = 0;
  renderer.render(scene, camera);
}
frame();
