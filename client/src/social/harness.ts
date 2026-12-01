// Standalone dev harness for the social module: /harness/social.html
// A small plaza with the REAL Avatar class (imported read-only): the local player, two "remote" players driven by a
// loop-back SocialRoom (the pure server reducer), a bench with two seats, the emote wheel (hold T or the Emote
// button), quick-chat row, chat bubbles, ping beacons, the appearance editor, photo mode and the people list.
// URL options (used for screenshots): ?emote=<id>&t=<seconds>  freeze an emote mid-pose
//   ?outfits=1  six varied outfits in a row      ?bubbles=1  bubbles over three avatars     ?wheel=1  open the wheel
//   ?editor=1   open the appearance editor       ?photo=1    enter photo mode               ?sit=1    sit on the bench
//   ?cam=close|game|wide                         ?filter=<id>&grid=<kind>&soft=1 (photo mode settings)
import * as THREE from 'three';
import { Avatar } from '../player/avatar.ts';
import type { PlayerState } from '../../../shared/types.ts';
import {
  AppearanceEditor, BubbleRenderer, DEFAULT_APPEARANCE, EMOTES, Favourites, FriendsPanel, MeetUp, PhotoMode, PingMarkers, QUICK_CHATS, RadialWheel,
  SocialRoom, SocialSystem, applyAppearance, applyPose, bindWheelHoldKey, bindWheelPress, createPose, encodeAppearance, ensureSocialStyles, findRig, friendMarkers,
  isEmoteId, loadAppearance, nearestLandmark, parseC2SSocial, quickChatTakesArg, randomAppearance, rng32, sampleEmote, seatedTransform, sitCameraHint,
  standUpPosition, HAT_IDS, isRewardPiece,
  type Appearance, type EmoteId, type GridKind, type NamedPlace, type QuickChatId, type S2CSocial, type Seat,
} from './index.ts';

const params = new URLSearchParams(location.search);
ensureSocialStyles();
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc4e8);
scene.fog = new THREE.Fog(0x9fc4e8, 60, 220);
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 400);
scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x6b6250, 1.3));
const sun = new THREE.DirectionalLight(0xfff2dd, 2.4); sun.position.set(-3, 6, -4); scene.add(sun);

// ---- a little plaza ---------------------------------------------------------------------------------------------
const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x8fae7a }));
scene.add(ground);
const paving = new THREE.Mesh(new THREE.CircleGeometry(11, 40).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0xc9c2b2 }));
paving.position.y = 0.01; scene.add(paving);
const brick = new THREE.MeshLambertMaterial({ color: 0xb5714e }), stone = new THREE.MeshLambertMaterial({ color: 0xd8cfbb }), wood = new THREE.MeshLambertMaterial({ color: 0x8a5a36 });
const hall = new THREE.Mesh(new THREE.BoxGeometry(34, 12, 10), brick); hall.position.set(0, 6, -26); scene.add(hall);
for (const x of [-12, 12]) { const tower = new THREE.Mesh(new THREE.BoxGeometry(5, 20, 5), brick); tower.position.set(x, 10, -22); scene.add(tower); }
const steps = new THREE.Mesh(new THREE.BoxGeometry(14, 0.6, 3), stone); steps.position.set(0, 0.3, -19.5); scene.add(steps);
for (let i = 0; i < 9; i++) {
  const a = (i / 9) * Math.PI * 2 + 0.4, r = 16 + (i % 3) * 3;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 2.4, 7), wood); trunk.position.set(Math.sin(a) * r, 1.2, Math.cos(a) * r + 4);
  const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.9, 1), new THREE.MeshLambertMaterial({ color: 0x4f8a4a })); crown.position.set(trunk.position.x, 3.6, trunk.position.z);
  scene.add(trunk, crown);
}
// bench at (3.2, 0, 1.2), sitters face south-west-ish (towards the plaza centre)
const BENCH = { x: 3.4, z: 1.0, yaw: Math.PI * 0.5 };
const bench = new THREE.Group();
const seatSlab = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.5), wood); seatSlab.position.y = 0.42;
const back = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.5, 0.07), wood); back.position.set(0, 0.78, 0.27);
for (const x of [-0.75, 0.75]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.46), stone); leg.position.set(x, 0.21, 0); bench.add(leg); }
bench.add(seatSlab, back); bench.position.set(BENCH.x, 0, BENCH.z); bench.rotation.y = BENCH.yaw; scene.add(bench);
const seatAt = (id: string, right: number): Seat => {
  const s = Math.sin(BENCH.yaw), c = Math.cos(BENCH.yaw), fwd = 0.3;
  return { id, pos: [BENCH.x + right * c - fwd * s, 0, BENCH.z - right * s - fwd * c], facing: BENCH.yaw, kind: 'bench', height: 0.46, label: 'bench' };
};
const SEATS: Seat[] = [seatAt('bench:l', -0.42), seatAt('bench:r', 0.42)];
const PLACES: NamedPlace[] = [{ name: 'Harness Hall', zone: 'ucla', x: 0, z: -26, landmark: true, ref: 'l:harness-hall' }, { name: 'The Bench', zone: 'ucla', x: BENCH.x, z: BENCH.z, ref: 'p:bench' }];

// ---- players ----------------------------------------------------------------------------------------------------
interface Actor { id: string; name: string; avatar: Avatar; state: PlayerState; look: Appearance }
const mkActor = (id: string, name: string, x: number, z: number, yaw: number, look: Appearance): Actor => {
  const avatar = new Avatar(look.body);
  avatar.group.position.set(x, 0, z); avatar.group.rotation.y = yaw;
  scene.add(avatar.group);
  return { id, name, avatar, look, state: { id, name, color: look.body, zone: 'ucla', interior: null, room: null, p: [x, 0, z], yaw, anim: 'idle' } };
};
const unlocked = new Set<string>(params.get('unlock') === 'all' ? HAT_IDS.filter(isRewardPiece) : ['acc-foam-paw', 'acc-compass-beanie']);
const isUnlocked = (id: string): boolean => unlocked.has(id);
const myLook: Appearance = params.get('fresh') ? { ...DEFAULT_APPEARANCE } : loadAppearance(undefined, isUnlocked);
const me = mkActor('me', 'You', 0, 0, 0.35, myLook);
const alice = mkActor('alice', 'Alice', -2.4, -1.6, -0.6, { ...DEFAULT_APPEARANCE, body: '#e4572e', secondary: '#f4f1e8', top: 'hoodie', bottom: 'joggers', hat: 'beanie', pack: 'daypack', tone: 3, hair: 1 });
const bo = mkActor('bo', 'Bo', 2.3, -2.2, 0.9, { ...DEFAULT_APPEARANCE, body: '#2f8f6a', secondary: '#ffd100', top: 'varsity', bottom: 'shorts', hat: 'cap', glasses: 'shades', tone: 5, hair: 5 });
const remotes = new Map<string, Actor>([[alice.id, alice], [bo.id, bo]]);
const everyone = [me, alice, bo];

// ---- loop-back "server" -----------------------------------------------------------------------------------------
const room = new SocialRoom();
let frozen = false, frozenAt = 0;
const clock = (): number => (frozen ? frozenAt : Date.now());
const deliver = (frames: S2CSocial[]): void => { for (const f of frames) social.handleServer(JSON.parse(JSON.stringify(f)) as S2CSocial); };
const serverHandle = (from: Actor, raw: unknown): void => {
  const m = parseC2SSocial(JSON.parse(JSON.stringify(raw)));
  if (!m) { console.warn('[harness] invalid social frame', raw); return; }
  const out = room.handle(from.id, from.name, 'ucla', m, clock());
  deliver(out.broadcast); if (from === me) deliver(out.reply);
};
const social = new SocialSystem({
  send: (m) => serverHandle(me, m), serverNow: clock, localId: () => me.id,
  localAvatar: () => me.avatar.group, remoteAvatar: (id) => remotes.get(id)?.avatar.group ?? null,
  zone: () => 'ucla', interior: () => null, position: () => me.state.p,
  colorOf: (id) => everyone.find((a) => a.id === id)?.look.body, notify: (text) => toast(text),
});
social.setAppearance(me.look);
for (const r of remotes.values()) serverHandle(r, { t: 'social:appearance', a: encodeAppearance(r.look) });
social.onSat = (seat) => { const t = seatedTransform(seat); me.avatar.group.position.set(t.x, t.y, t.z); me.avatar.group.rotation.y = t.yaw; me.state.p = [t.x, t.y, t.z]; camYaw = sitCameraHint(seat).yaw; camDist = sitCameraHint(seat).distance; };
social.onStood = (seat) => { const p = standUpPosition(seat); me.avatar.group.position.set(p[0], p[1], p[2]); me.state.p = [p[0], p[1], p[2]]; camDist = 7; };

// ---- UI ---------------------------------------------------------------------------------------------------------
const statusEl = document.getElementById('status')!;
let toastText = '', toastUntil = 0;
function toast(text: string): void { toastText = text; toastUntil = performance.now() + 3000; }
const btnRow = document.getElementById('buttons')!;
const button = (label: string, fn: () => void, parent: HTMLElement = btnRow): HTMLButtonElement => {
  const b = document.createElement('button'); b.className = 'so-btn'; b.type = 'button'; b.textContent = label; b.addEventListener('click', fn); parent.appendChild(b); return b;
};
const wheel = new RadialWheel(document.body, { title: 'Emotes', items: EMOTES.map((e) => ({ id: e.id, label: e.label, glyph: e.glyph })), onPick: (id) => { if (isEmoteId(id)) social.playEmote(id); } });
bindWheelHoldKey(wheel, { code: 'KeyT', isBlocked: () => photo.active || editor !== null });
const touchRow = document.getElementById('touch')!;
const emoteBtn = document.createElement('button'); emoteBtn.className = 'so-btn so-round'; emoteBtn.type = 'button'; emoteBtn.textContent = 'Emote'; emoteBtn.style.width = emoteBtn.style.height = '64px'; touchRow.appendChild(emoteBtn);
bindWheelPress(emoteBtn, wheel);

const quick = document.getElementById('quick')!; quick.className = 'so-quick';
for (const q of QUICK_CHATS) button(q.label, () => sendQuick(q.id), quick);
function sendQuick(id: QuickChatId): void {
  const arg = quickChatTakesArg(id) ? nearestLandmark(PLACES, 'ucla', me.state.p[0], me.state.p[2])?.ref : undefined;
  if (!social.quickChat(id, arg)) toast(`Wait ${(social.pings.cooldownMs(clock()) / 1000).toFixed(1)} s`);
}

let editor: AppearanceEditor | null = null;
function openEditor(): void {
  if (editor) return;
  editor = new AppearanceEditor({
    parent: document.body, initial: social.appearance ?? DEFAULT_APPEARANCE, isUnlocked, makeAvatar: (c) => new Avatar(c),
    onChange: (a) => social.setAppearance(a, false),
    onClose: (saved) => { editor = null; if (saved) { social.setAppearance(saved); toast('Look saved'); } },
  });
}
button('Customise', openEditor);
button('Sit / stand', () => { if (social.sit.sitting) social.stand(); else if (!social.sitNearest(SEATS)) { me.avatar.group.position.set(2.4, 0, 1.0); me.state.p = [2.4, 0, 1.0]; if (!social.sitNearest(SEATS)) toast('No free seat nearby'); } });
button('Photo mode', () => photo.toggle());
button('Remote emotes', () => remoteShow());
button('Random look', () => social.setAppearance(randomAppearance(Math.random, isUnlocked)));

const bubbles = new BubbleRenderer(document.body, social.bubbles);
const markers = new PingMarkers(); scene.add(markers.group);
const favs = new Favourites(); const meet = new MeetUp();
const panel = new FriendsPanel({ parent: document.getElementById('side')!, following: () => meet.targetId,
  onMeet: (id) => { if (meet.targetId === id) { meet.stop(); waypoint = null; } else { const r = remotes.get(id); if (r) meet.start(r.state, Date.now()); } },
  onToggleFavourite: (name) => { favs.toggle(name); } });
let waypoint: { x: number; z: number; label: string } | null = null;
const wpMesh = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 4).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xffd100 })); wpMesh.visible = false; scene.add(wpMesh);

const photo = new PhotoMode({
  renderer, camera, uiRoot: document.body, scene: () => scene,
  setHudVisible: (v) => { for (const id of ['hud', 'side', 'touch']) document.getElementById(id)!.style.display = v ? '' : 'none'; bubbles.root.style.display = v ? '' : 'none'; },
  setFrozen: (f) => { frozen = f; frozenAt = Date.now(); },
  anchor: () => [me.state.p[0], me.state.p[1] + 1.5, me.state.p[2]], groundAt: () => 0,
  placeName: () => 'Harness Plaza', now: clock,
});

function remoteShow(): void {
  const now = clock();
  serverHandle(alice, { t: 'social:emote', id: 'dance-shuffle', ts: now });
  serverHandle(bo, { t: 'social:emote', id: 'eight-clap', ts: now });
  social.bubbles.add(alice.id, 'Anyone heading to the game later?', clock());
  window.setTimeout(() => serverHandle(bo, { t: 'social:ping', phrase: 'go-bruins' }), 500);
  window.setTimeout(() => serverHandle(alice, { t: 'social:ping', phrase: 'over-here', p: [alice.state.p[0], 0, alice.state.p[2]] }), 900);
}

// ---- camera / movement ------------------------------------------------------------------------------------------
let camYaw = 0.35 + Math.PI * 0.9, camPitch = 0.32, camDist = 7;
if (params.get('cam') === 'close') { camDist = 3.6; camPitch = 0.12; }
if (params.get('cam') === 'wide') { camDist = 11; camPitch = 0.3; }
const keys = new Set<string>();
window.addEventListener('keydown', (e) => { if (!(e.target instanceof HTMLInputElement)) keys.add(e.code); });
window.addEventListener('keyup', (e) => keys.delete(e.code));
let dragId = -1, dragX = 0, dragY = 0;
canvas.addEventListener('pointerdown', (e) => { if (photo.active) return; dragId = e.pointerId; dragX = e.clientX; dragY = e.clientY; });
canvas.addEventListener('pointermove', (e) => { if (e.pointerId !== dragId || photo.active) return; camYaw -= (e.clientX - dragX) * 0.006; camPitch = Math.max(-0.2, Math.min(1.3, camPitch + (e.clientY - dragY) * 0.005)); dragX = e.clientX; dragY = e.clientY; });
window.addEventListener('pointerup', (e) => { if (e.pointerId === dragId) dragId = -1; });
canvas.addEventListener('wheel', (e) => { if (!photo.active) camDist = Math.max(2.2, Math.min(30, camDist * (1 + Math.sign(e.deltaY) * 0.12))); }, { passive: true });

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize); resize();

// ---- screenshot scenarios ---------------------------------------------------------------------------------------
const frozenEmote = params.get('emote'), frozenT = Number(params.get('t') ?? 1);
const posePose = createPose();
const extra: Avatar[] = [];
if (params.get('outfits')) {
  const looks: Appearance[] = [
    { ...DEFAULT_APPEARANCE, top: 'tee', bottom: 'shorts', hat: 'visor', pack: 'drawstring', tone: 1, hair: 3 },
    { ...DEFAULT_APPEARANCE, body: '#e4572e', secondary: '#f4f1e8', top: 'hoodie', bottom: 'joggers', hat: 'beanie', pack: 'daypack', tone: 3, hair: 1 },
    { ...DEFAULT_APPEARANCE, body: '#30343c', secondary: '#ffd100', top: 'jacket', bottom: 'pants', hat: 'headphones', glasses: 'round', pack: 'satchel', tone: 2, hair: 6 },
    { ...DEFAULT_APPEARANCE, body: '#005587', secondary: '#ffd100', top: 'varsity', bottom: 'pants', hat: 'grad-cap', glasses: 'square', tone: 4, hair: 0 },
    { ...DEFAULT_APPEARANCE, body: '#f4f1e8', secondary: '#6a4bb3', top: 'vest', bottom: 'shorts', hat: 'cap', glasses: 'shades', pack: 'roll-top', tone: 6, hair: 9 },
    { ...DEFAULT_APPEARANCE, body: '#e77fb0', secondary: '#2f8f6a', top: 'stripe-tee', bottom: 'joggers', hat: 'acc-foam-paw', tone: 8, hair: 7 },
  ];
  const rewards = params.get('outfits') === 'rewards';
  const list = rewards ? HAT_IDS.filter(isRewardPiece).map((hat, i) => ({ ...randomAppearance(rng32(i + 7)), hat, glasses: 'none' as const })) : looks;
  for (const a of everyone) a.avatar.group.visible = false;
  list.forEach((look, i) => {
    const av = new Avatar(look.body);
    av.group.position.set((i - (list.length - 1) / 2) * 1.25, 0, 0); av.group.rotation.y = params.get('back') ? Math.PI + 0.5 : 0.25;
    scene.add(av.group); applyAppearance(av.group, look); extra.push(av);
  });
  camYaw = Math.PI; camDist = Number(params.get('dist') ?? 7); camPitch = 0.32;
}
if (params.get('bubbles')) {
  window.setTimeout(() => {
    social.bubbles.add(me.id, 'Hi! Is this the line for the Bruin Bear photo?', clock());
    social.bubbles.add(alice.id, 'Yep — <b>meet</b> at Janss Steps after and we can all walk over together, it is not far at all', clock());
    social.bubbles.add(alice.id, 'bring snacks', clock());
    serverHandle(bo, { t: 'social:ping', phrase: 'go-bruins' });
    serverHandle(bo, { t: 'social:ping', phrase: 'over-here', p: [bo.state.p[0], 0, bo.state.p[2]] });
    serverHandle(alice, { t: 'social:emote', id: 'wave', ts: clock() });
  }, 300);
}
if (params.get('wheel')) window.setTimeout(() => { wheel.open(); wheel.pointerAt(window.innerWidth / 2 + 90, window.innerHeight / 2 - 60); }, 300);
if (params.get('editor')) window.setTimeout(openEditor, 300);
if (params.get('sit')) window.setTimeout(() => { me.avatar.group.position.set(2.6, 0, 1.0); me.state.p = [2.6, 0, 1.0]; social.sitNearest(SEATS); serverHandle(alice, { t: 'social:sit', seat: 'ucla#-#bench:r' }); const t = seatedTransform(SEATS[1]); alice.avatar.group.position.set(t.x, t.y, t.z); alice.avatar.group.rotation.y = t.yaw; }, 300);
if (params.get('photo')) window.setTimeout(() => {
  photo.enter();
  if (params.get('filter')) photo.set('filter', params.get('filter')!);
  if (params.get('grid')) photo.set('grid', params.get('grid') as GridKind);
  if (params.get('soft')) photo.set('tiltShift', true);
  photo.cam.roll = Number(params.get('roll') ?? 0); photo.setFov(Number(params.get('fov') ?? 50));
}, 400);

// ---- frame loop -------------------------------------------------------------------------------------------------
const anchorFn = (id: string, out: THREE.Vector3): boolean => {
  const a = id === me.id || id === 'local' ? me : remotes.get(id);
  if (!a || !a.avatar.group.visible) return false;
  out.copy(a.avatar.group.position); out.y += 2.5; return true;
};
const vp = { width: 1, height: 1 };
let last = performance.now(), lastPanel = 0, speed = 0;
function frame(t: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  const now = clock();
  // local movement (WASD relative to the camera), disabled while seated / in photo mode / with a modal
  let mx = 0, mz = 0;
  if (!photo.active && !editor) { mx = Number(keys.has('KeyD')) - Number(keys.has('KeyA')); mz = Number(keys.has('KeyS')) - Number(keys.has('KeyW')); }
  const wants = mx !== 0 || mz !== 0;
  let anim: PlayerState['anim'] = 'idle';
  if (wants && !social.sit.sitting && social.sit.phase === 'standing') {
    const run = keys.has('ShiftLeft'), v = run ? 6 : 2.6, l = Math.hypot(mx, mz);
    const s = Math.sin(camYaw), c = Math.cos(camYaw);
    const dx = (mx * c + mz * s) / l, dz = (-mx * s + mz * c) / l;
    me.state.p = [me.state.p[0] + dx * v * dt, 0, me.state.p[2] + dz * v * dt];
    me.avatar.group.position.set(me.state.p[0], 0, me.state.p[2]);
    me.avatar.group.rotation.y = Math.atan2(-dx, -dz);
    anim = run ? 'run' : 'walk'; speed = v;
  } else speed = 0;
  me.state.anim = anim;
  const adt = frozen ? 0 : dt;
  me.avatar.update(adt, anim, speed);
  for (const r of remotes.values()) r.avatar.update(adt, 'idle', 0);
  for (const a of extra) a.update(adt, 'idle', 0);
  social.update(adt, { anim, speed, wantsToMove: wants });
  if (frozenEmote && isEmoteId(frozenEmote)) { const rig = findRig(me.avatar.group); if (rig) applyPose(rig, sampleEmote(frozenEmote as EmoteId, frozenT, posePose), 1); }

  if (photo.active) photo.update(dt);
  else {
    const cp = Math.cos(camPitch), sp = Math.sin(camPitch), tx = extra.length ? 0 : me.state.p[0], tz = extra.length ? 0 : me.state.p[2];
    const ty = 1.35 + (social.sit.blend > 0 && social.sit.seat ? sitCameraHint(social.sit.seat).targetYOffset * social.sit.blend : 0);
    camera.position.set(tx + Math.sin(camYaw) * cp * camDist, ty + sp * camDist, tz + Math.cos(camYaw) * cp * camDist);
    camera.lookAt(tx, ty, tz);
  }
  camera.updateMatrixWorld();
  vp.width = window.innerWidth; vp.height = window.innerHeight;
  bubbles.update(now, camera, vp, anchorFn);
  markers.update(now, social.pings.markers);

  if (t - lastPanel > 500) {
    lastPanel = t;
    const viewer = { zone: 'ucla' as const, interior: null, pos: me.state.p, playerId: me.id };
    panel.render(friendMarkers([...remotes.values()].map((r) => r.state), viewer, favs.has));
    const u = meet.update(Date.now(), (id) => remotes.get(id)?.state, viewer);
    if (u.waypoint !== undefined) waypoint = u.waypoint;
    if (u.text) toast(u.text);
    // Alice wanders so the meet-up waypoint has something to follow
    if (!social.occupancy.seatOf(alice.id) && !params.get('still')) { const a = t * 0.0002; alice.state.p = [-2.4 + Math.sin(a) * 1.5, 0, -1.6 + Math.cos(a) * 1.5]; alice.avatar.group.position.set(alice.state.p[0], 0, alice.state.p[2]); }
  }
  wpMesh.visible = waypoint !== null;
  if (waypoint) wpMesh.position.set(waypoint.x, 3.4 + Math.sin(t * 0.004) * 0.15, waypoint.z);
  statusEl.textContent = `Hold T (or the Emote button) for the wheel · WASD walk · drag to orbit\n` +
    `emote: ${social.currentEmoteLabel() ?? '-'}   seat: ${social.sit.phase}   bubbles: ${bubbles.visibleCount}   pings: ${social.pings.markers.length}` +
    (waypoint ? `\nwaypoint: ${waypoint.label}` : '') + (performance.now() < toastUntil ? `\n» ${toastText}` : '');
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// test handle
(window as unknown as { __social: unknown }).__social = { social, photo, wheel, room, me, remotes, openEditor, getEditor: () => editor, remoteShow, sendQuick, renderer,
  setCam: (yaw: number, pitch: number, dist: number) => { camYaw = yaw; camPitch = pitch; camDist = dist; } };
