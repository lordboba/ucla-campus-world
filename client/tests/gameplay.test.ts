// Gameplay slice: waypoints + guidance, Class Rush (helpers, offline fallback, controller), settings, directory.
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { Building, BusStop, Classroom, GameState, Zone } from '../../shared/types.ts';
import { EventBus, type GameEvents, type Waypoint } from '../src/core/events.ts';
import { createState } from '../src/core/state.ts';
import { Campus, searchDirectory } from '../src/data/campus.ts';
import { installImportance } from '../src/data/importance.ts';
import { Guidance } from '../src/game/guidance.ts';
import type { GameplayHost } from '../src/game/host.ts';
import { LOCAL_PLAYER_ID, LocalRush, formatCountdown, nextPhase, scoreRows } from '../src/game/rush.ts';
import { RushMode } from '../src/game/rushMode.ts';
import { bowlVia, buildingWaypoint, classroomWaypoint, formatDistance, insideBowl, nearerDoor, nearestBusStop, nearestEntrance, outdoorGuide, waypointReached } from '../src/game/waypoints.ts';
import { DEFAULT_SETTINGS, SETTINGS_KEY, SettingsStore, sanitizeSettings } from '../src/menu/settings.ts';
import { directoryCounts } from '../src/ui/directoryPanel.ts';

const bld = (id: string, name: string | undefined, x: number, z: number, entrances: [number, number][] = [[x - 10, z], [x + 10, z]]): Building => ({
  id, name, kind: 'university', footprint: [[x - 10, z - 10], [x + 10, z - 10], [x + 10, z + 10], [x - 10, z + 10]], height: 12, levels: 3, centroid: [x, z], entrances,
});
const room = (code: string, name: string, num: string, floor: number, osm?: string, extra: Partial<Classroom> = {}): Classroom => ({
  id: `${code}-${num}`, buildingCode: code, buildingName: name, room: num, floor, features: [], photos: [], generalAssignment: false, osmBuildingId: osm, ...extra,
});
const stops: BusStop[] = [{ id: 'n/1', name: 'Gateway Plaza', pos: [100, 0], routes: [] }, { id: 'n/2', name: 'Hilgard', pos: [-300, 50], routes: [] }];
const zone = (): Zone => ({
  id: 'ucla', name: 'UCLA', origin: { lat: 34, lon: -118 }, bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 }, spawn: [0, 0],
  buildings: [bld('way/1', 'Boelter Hall', 200, 200), bld('way/2', 'Royce Hall', -200, -200), bld('way/3', undefined, 50, -80)],
  roads: [], paths: [], areas: [], trees: [], busStops: stops, attribution: '',
});
const rooms = (): Classroom[] => [room('BOELTER', 'Boelter Hall', '3400', 3, 'way/1', { capacity: 174, type: 'Classroom' }), room('ROYCE', 'Royce Hall', '190', 1, 'way/2')];

// THE ENTERABLE RULE: the fixture's Boelter and Royce (fixture ids) stand in for signature interiors, so they open;
// the unnamed way/3 is exterior only
installImportance({ classrooms: rooms(), signature: ['way/1', 'way/2'] });

describe('waypoints', () => {
  const b = bld('way/1', 'Boelter Hall', 200, 200);
  it('uses the entrance nearest to the player, the centroid when there is none', () => {
    expect(nearestEntrance(b, 0, 200)).toEqual([190, 200]);
    expect(nearestEntrance(b, 400, 200)).toEqual([210, 200]);
    expect(nearestEntrance({ entrances: [], centroid: [5, 6] }, 0, 0)).toEqual([5, 6]);
  });
  it('builds building and classroom waypoints', () => {
    expect(buildingWaypoint(b, 'Boelter Hall', { x: 0, z: 0 })).toEqual({ x: 190, z: 200, label: 'Boelter Hall', zone: 'ucla', buildingId: 'way/1' });
    const w = classroomWaypoint(rooms()[0], b, { x: 999, z: 0 }, 4);
    expect(w).toMatchObject({ x: 210, z: 200, label: 'Boelter Hall 3400', buildingId: 'way/1', classroomId: 'BOELTER-3400', floor: 4, room: '3400' });
    expect(classroomWaypoint(rooms()[0], b, { x: 0, z: 0 }).floor).toBe(3);
  });
  it('guides to the waypoint outdoors, to a bus stop for another zone', () => {
    const w: Waypoint = { x: 190, z: 200, label: 'Boelter Hall 3400', zone: 'ucla', buildingId: 'way/1', classroomId: 'BOELTER-3400', floor: 3, room: '3400' };
    const far = outdoorGuide(w, 0, 0, 'ucla', stops);
    expect(far).toMatchObject({ x: 190, z: 200, arrived: false, text: 'Boelter Hall 3400' });
    const near = outdoorGuide(w, 188, 200, 'ucla', stops);
    expect(near.text).toMatch(/Enter here \(E\), then floor 3, room 3400/);
    const other = outdoorGuide(w, 90, 0, 'rosebowl', stops);
    expect(other).toMatchObject({ x: 100, z: 0, arrived: false });
    expect(other.text).toMatch(/Bus to UCLA, nearest stop: Gateway Plaza/);
    expect(outdoorGuide(w, 99, 0, 'rosebowl', stops).text).toMatch(/Ride the bus to UCLA/);
    expect(outdoorGuide(w, 0, 0, 'rosebowl', []).text).toMatch(/Take a bus/);
    expect(nearestBusStop(stops, -250, 0)?.name).toBe('Hilgard');
  });
  it('plain waypoints arrive within 5 m; buildings and rooms only once inside', () => {
    const plain: Waypoint = { x: 10, z: 10, label: 'Waypoint', zone: 'ucla' };
    expect(outdoorGuide(plain, 8, 10, 'ucla', stops).arrived).toBe(true);
    expect(waypointReached(plain, { zone: 'ucla', interior: null, room: null, x: 8, z: 10 })).toBe(true);
    expect(waypointReached(plain, { zone: 'rosebowl', interior: null, room: null, x: 8, z: 10 })).toBe(false);
    const bw: Waypoint = { ...plain, buildingId: 'way/1' };
    expect(waypointReached(bw, { zone: 'ucla', interior: null, room: null, x: 10, z: 10 })).toBe(false);
    expect(waypointReached(bw, { zone: 'ucla', interior: 'way/1', room: null, x: 0, z: 0 })).toBe(true);
    const cw: Waypoint = { ...bw, classroomId: 'BOELTER-3400' };
    expect(waypointReached(cw, { zone: 'ucla', interior: 'way/1', room: null, x: 0, z: 0 })).toBe(false);
    expect(waypointReached(cw, { zone: 'ucla', interior: 'way/1', room: 'BOELTER-3400', x: 0, z: 0 })).toBe(true);
  });
  it('formats distances', () => {
    expect(formatDistance(12.4)).toBe('12 m'); expect(formatDistance(1234)).toBe('1.2 km'); expect(formatDistance(NaN)).toBe('');
  });
});

describe('class rush helpers', () => {
  it('formats the countdown', () => {
    expect(formatCountdown(125000)).toBe('2:05'); expect(formatCountdown(8001)).toBe('0:09'); expect(formatCountdown(-5)).toBe('0:00');
  });
  it('derives the phase from events', () => {
    const g: GameState = { round: 1, targetClassroomId: 'A-1', endsAt: 0, scores: {} };
    expect(nextPhase('idle', g)).toBe('active');
    expect(nextPhase('active', g, 'round-won')).toBe('intermission');
    expect(nextPhase('intermission', g)).toBe('intermission');
    expect(nextPhase('intermission', g, 'round-start')).toBe('active');
    expect(nextPhase('active', { ...g, targetClassroomId: null })).toBe('idle');
  });
  it('builds a ranked score table including players without points', () => {
    const players = [
      { id: 'a', name: 'Ann', color: '#f00', zone: 'ucla' as const, interior: null, room: null },
      { id: 'b', name: 'Bob', color: '#0f0', zone: 'rosebowl' as const, interior: null, room: null },
      { id: 'c', name: 'Cy', color: '#00f', zone: 'ucla' as const, interior: null, room: null },
    ];
    const rows = scoreRows({ a: 25, b: 100, gone: 25 }, players, 'a', (p) => p.zone);
    expect(rows.map((r) => [r.id, r.rank, r.score])).toEqual([['b', 1, 100], ['a', 2, 25], ['gone', 2, 25], ['c', 4, 0]]);
    expect(rows[1].me).toBe(true); expect(rows[0].where).toBe('rosebowl');
  });
});

describe('offline class rush (same rules as the server)', () => {
  it('runs rounds, scores a win, times out and never repeats a target', () => {
    let now = 1000;
    const targets = [{ id: 'A-1', osmBuildingId: 'way/1' }, { id: 'B-2', osmBuildingId: 'way/2' }];
    const lr = new LocalRush({ targets: () => targets, now: () => now, random: () => 0, roundMs: 60000, intermissionMs: 5000 });
    const start = lr.start()!;
    expect(start.event).toBe('round-start');
    const t1 = start.game.targetClassroomId!;
    expect(lr.phase).toBe('active');
    expect(lr.claim(t1, { zone: 'ucla', room: null })).toBeNull();          // not in the room
    expect(lr.claim(t1, { zone: 'rosebowl', room: t1 })).toBeNull();        // wrong zone
    const win = lr.claim(t1, { zone: 'ucla', room: t1 })!;
    expect(win.event).toBe('round-won');
    expect(win.game.scores[LOCAL_PLAYER_ID]).toBe(100);
    expect(win.game.endsAt).toBe(now + 5000);
    expect(lr.claim(t1, { zone: 'ucla', room: t1 })).toBeNull();            // only once per round
    now += 5000;
    const next = lr.tick();
    expect(next.map((u) => u.event)).toEqual(['round-start']);
    expect(next[0].game.targetClassroomId).not.toBe(t1);
    now += 60000;
    expect(lr.tick().map((u) => u.event)).toEqual(['round-timeout', 'round-start']);
    expect(lr.snapshot().round).toBe(3);
    lr.stop();
    expect(lr.tick()).toEqual([]);
  });
});

// ---- controller tests with a fake host ----
function fakeHost(online = false) {
  const bus = new EventBus<GameEvents>();
  const state = createState();
  state.started = true;
  const systems: Array<(dt: number, now: number) => void> = [];
  const toasts: string[] = [], claims: string[] = [];
  bus.on('ui:toast', ({ text }) => toasts.push(text));
  const scene = { id: 'exterior:ucla', scene: new THREE.Scene() };
  const z = zone();
  const host = {
    bus, state, canvas: {} as HTMLCanvasElement, renderer: {} as THREE.WebGLRenderer, camera: new THREE.PerspectiveCamera(),
    scenes: { current: scene }, player: { sensitivity: 1 },
    input: { enabled: true, locked: false, requestLock() {}, releaseLock() {} },
    net: { online, serverNow: () => Date.now(), claim: (id: string) => { claims.push(id); return true; } },
    quality: { ratio: 1 }, ui: { root: {} as HTMLElement },
    addSystem(fn: (dt: number, now: number) => void) { systems.push(fn); return () => { systems.splice(systems.indexOf(fn), 1); }; },
    blockInput() {}, currentZone: () => z, zoneData: () => z, cameraYaw: () => 0,
  } satisfies GameplayHost;
  const campus = new Campus(z, { generatedAt: '', sources: [], classrooms: rooms() });
  return { host, campus, state, bus, toasts, claims, scene, step: (now = 0) => { for (const fn of [...systems]) fn(0.016, now); } };
}

describe('Guidance', () => {
  it('goTo sets building / classroom waypoints and state.guide follows the player', () => {
    const f = fakeHost();
    const indoor = { guide: () => ({ text: 'Go to floor 3, room 3400 by elevator or stairs', x: 3, y: 0, z: 1, arrived: false }), locate: () => ({ buildingId: 'way/1', floor: 4, floorLabel: 'Floor 4', label: '3400' }) };
    const g = new Guidance(f.host, f.campus, indoor);
    expect(g.goTo('nope')).toBeNull();
    const w = g.goTo('BOELTER-3400')!;
    expect(w).toMatchObject({ buildingId: 'way/1', classroomId: 'BOELTER-3400', floor: 4, room: '3400', x: 190, z: 200 });
    expect(f.toasts.at(-1)).toMatch(/Waypoint: Boelter Hall 3400, floor 4, room 3400/);
    f.step();
    expect(f.state.guide).toMatchObject({ x: 190, z: 200, arrived: false });
    expect(g.marker.visible).toBe(false);                       // outdoors the exterior scene draws the beacon
    expect(g.marker.parent).toBe(f.scene.scene);
    // indoors: delegated to the interior system, marker shown
    f.state.interior = 'way/1'; f.host.scenes.current = { id: 'interior:way/1', scene: new THREE.Scene() };
    f.bus.emit('scene:changed', { id: 'interior:way/1', previous: 'exterior:ucla' });
    f.step(1000);
    expect(f.state.guide?.text).toMatch(/floor 3, room 3400/);
    expect(g.marker.visible).toBe(true);
    expect(g.marker.parent).toBe(f.host.scenes.current.scene);
    expect(g.marker.position.x).toBe(3);
    // reaching the room clears the waypoint
    f.state.room = 'BOELTER-3400';
    f.step(2000);
    expect(f.state.waypoint).toBeNull(); expect(f.state.guide).toBeNull(); expect(g.marker.visible).toBe(false);
    expect(f.toasts.at(-1)).toBe('Arrived: Boelter Hall 3400');
  });
  it('points at a bus stop from the other zone and upgrades map clicks on a building', () => {
    const f = fakeHost();
    const g = new Guidance(f.host, f.campus, null);
    g.goTo('way/2', { silent: true });
    f.state.zone = 'rosebowl'; f.host.scenes.current = { id: 'exterior:rosebowl', scene: new THREE.Scene() };
    f.bus.emit('scene:changed', { id: 'exterior:rosebowl', previous: null });
    f.state.pos = [0, 0, 0];
    f.step();
    expect(f.state.guide).toMatchObject({ x: 100, z: 0 });
    expect(g.marker.visible).toBe(true);
    // the full map sets { x, z, label } at entrances[0]; guidance turns that into a building waypoint
    const plain: Waypoint = { x: -210, z: -200, label: 'Royce Hall', zone: 'ucla' };
    f.state.waypoint = plain; f.bus.emit('waypoint:changed', { waypoint: plain });
    expect(plain.buildingId).toBe('way/2');
    g.clear();
    expect(f.state.waypoint).toBeNull();
  });
  it('dispose detaches the marker, stops updating and releases its GPU resources', () => {
    const f = fakeHost();
    const g = new Guidance(f.host, f.campus, null);
    const resources = new Set<THREE.BufferGeometry | THREE.Material>(), released = new Set<unknown>();
    g.marker.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) resources.add(m.geometry).add(m.material as THREE.Material); });
    for (const r of resources) r.addEventListener('dispose', () => { released.add(r); });
    g.goTo('way/2', { silent: true });
    g.dispose();
    expect(g.marker.parent).toBeNull();
    expect(resources.size).toBe(5);  // diamond, ring, pillar geometries + the gold and the translucent material
    expect(released.size).toBe(resources.size);
    f.step();
    expect(f.state.guide).toBeNull();
  });
});

describe('RushMode', () => {
  it('is opt-in; offline it runs locally, sets the waypoint, auto-claims and scores', () => {
    const f = fakeHost(false);
    const g = new Guidance(f.host, f.campus, null);
    const rush = new RushMode(f.host, f.campus, g, { random: () => 0, roundMs: 60000, intermissionMs: 5000 });
    f.step();
    expect(rush.view()).toMatchObject({ joined: false, targetId: null });
    expect(f.state.waypoint).toBeNull();
    let changes = 0; rush.onChange(() => changes++);
    rush.join();
    expect(changes).toBe(1);
    const v = rush.view();
    expect(v).toMatchObject({ joined: true, online: false, phase: 'active', round: 1, myScore: 0, claimed: false });
    expect(v.targetId).toBeTruthy();
    expect(v.remainingMs).toBeGreaterThan(59000);
    expect(f.state.waypoint).toMatchObject({ rush: true, classroomId: v.targetId });
    expect(f.toasts.some((t) => /Class Rush · round 1: get to/.test(t))).toBe(true);
    if (v.targetId === 'BOELTER-3400') expect(v.targetSub).toBe('Floor 3 · 174 seats · Classroom');
    // walking into the target room wins the round
    f.state.interior = f.state.waypoint!.buildingId!; f.state.room = v.targetId;
    f.step();
    const won = rush.view();
    expect(won).toMatchObject({ phase: 'intermission', myScore: 100, claimed: true, inTarget: true, lastWinner: 'You' });
    expect(f.state.waypoint).toBeNull();
    expect(f.toasts.some((t) => /You won round 1! \+100 points/.test(t))).toBe(true);
    expect(rush.scores()).toEqual([expect.objectContaining({ id: LOCAL_PLAYER_ID, score: 100, me: true, rank: 1 })]);
    expect(f.claims).toEqual([]);                                // nothing sent to a server
    rush.leave();
    expect(rush.view().joined).toBe(false);
    expect(changes).toBe(2);
  });

  it('online it follows the server game, claims with a short dwell + retries, and reports results', () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date'] }); // the dwell / retry clocks (performance.now) advance instantly
    try { onlineRush(); } finally { vi.useRealTimers(); }
  });
  function onlineRush(): void {
    const sleep = (ms: number): void => { vi.advanceTimersByTime(ms); };
    const f = fakeHost(true);
    f.state.playerId = 'me'; f.state.netStatus = 'online';
    f.state.players.set('me', { id: 'me', name: 'Me', color: '#fff', zone: 'ucla', interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' });
    f.state.players.set('p2', { id: 'p2', name: 'Alice', color: '#f00', zone: 'ucla', interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' });
    const game = (over: Partial<GameState> = {}): GameState => ({ round: 4, targetClassroomId: 'ROYCE-190', endsAt: Date.now() + 90000, scores: { me: 0, p2: 0 }, ...over });
    f.state.game = game();
    const g = new Guidance(f.host, f.campus, null);
    const rush = new RushMode(f.host, f.campus, g);
    // not joined: server rounds are ignored
    f.bus.emit('net:game', { game: game(), event: 'round-start' });
    expect(f.state.waypoint).toBeNull();
    f.state.room = 'ROYCE-190'; f.step(); sleep(400); f.step();
    expect(f.claims).toEqual([]);
    f.state.room = null;

    rush.join();
    expect(rush.view()).toMatchObject({ joined: true, online: true, round: 4, targetTitle: 'Royce Hall 190', phase: 'active' });
    expect(f.state.waypoint).toMatchObject({ rush: true, classroomId: 'ROYCE-190', buildingId: 'way/2' });
    f.step();
    expect(f.claims).toEqual([]);
    f.state.room = 'ROYCE-190';
    f.step();
    expect(f.claims).toEqual([]);                                // dwell first so the server has seen our room
    sleep(400);
    f.step(); f.step();
    expect(f.claims).toEqual(['ROYCE-190']);                     // exactly one, retries are spaced out
    // server confirms the win
    const wonGame = game({ scores: { me: 100, p2: 0 }, lastWinner: 'me', endsAt: Date.now() + 8000 });
    f.state.game = wonGame; f.bus.emit('net:game', { game: wonGame, event: 'round-won' });
    expect(rush.view()).toMatchObject({ phase: 'intermission', myScore: 100, claimed: true, lastWinner: 'You' });
    expect(f.toasts.at(-1)).toMatch(/You won round 4! \+100 points/);
    sleep(30); f.step();
    expect(f.claims.length).toBe(1);
    // next round: somebody else wins, we arrive late
    f.state.room = null;
    const r5 = game({ round: 5, targetClassroomId: 'BOELTER-3400', scores: { me: 100, p2: 0 }, lastWinner: 'me' });
    f.state.game = r5; f.bus.emit('net:game', { game: r5, event: 'round-start' });
    expect(f.state.waypoint).toMatchObject({ classroomId: 'BOELTER-3400', rush: true });
    const r5won = { ...r5, scores: { me: 100, p2: 100 }, lastWinner: 'p2' };
    f.state.game = r5won; f.bus.emit('net:game', { game: r5won, event: 'round-won' });
    expect(f.toasts.at(-1)).toMatch(/Alice won round 5/);
    expect(f.state.waypoint?.rush).toBe(true);                   // still worth late points
    const r5late = { ...r5won, scores: { me: 125, p2: 100 } };
    f.state.game = r5late; f.bus.emit('net:game', { game: r5late });
    expect(f.toasts.at(-1)).toMatch(/\+25 points/);
    expect(rush.view()).toMatchObject({ myScore: 125, claimed: true });
    expect(rush.scores().map((r) => [r.name, r.score, r.rank])).toEqual([['Me', 125, 1], ['Alice', 100, 2]]);
    const to = { ...r5late, round: 6, targetClassroomId: 'ROYCE-190' };
    f.bus.emit('net:game', { game: to, event: 'round-start' });
    f.bus.emit('net:game', { game: to, event: 'round-timeout' });
    expect(f.toasts.at(-1)).toMatch(/Time's up. Nobody reached Royce Hall 190/);
    rush.leave();
    expect(f.state.waypoint).toBeNull();
  }
});

describe('settings', () => {
  it('sanitises stored values', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ sensitivity: 99, drawDistance: -5, quality: 'ultra' })).toEqual({ sensitivity: 3, drawDistance: 300, quality: 'high' });
    expect(sanitizeSettings({ sensitivity: '2', quality: 'low' })).toEqual({ sensitivity: 1, drawDistance: 1700, quality: 'low' });
  });
  it('persists, notifies with the changed keys only, and survives corrupt storage', () => {
    const mem = new Map<string, string>([[SETTINGS_KEY, '{not json']]);
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const store = new SettingsStore(storage);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    const seen: unknown[] = [];
    store.onChange((_s, changed) => seen.push(changed));
    store.set({ sensitivity: 1.5 }); store.set({ sensitivity: 1.5 }); store.set({ quality: 'low', drawDistance: 800 });
    expect(seen).toEqual([{ sensitivity: 1.5 }, { drawDistance: 800, quality: 'low' }]);
    expect(new SettingsStore(storage).get()).toEqual({ sensitivity: 1.5, drawDistance: 800, quality: 'low' });
    store.reset();
    expect(JSON.parse(mem.get(SETTINGS_KEY)!)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('directory', () => {
  it('lists every enterable building and every classroom, searchable by name, code and room', () => {
    const campus = new Campus(zone(), { generatedAt: '', sources: [], classrooms: rooms() });
    const dir = campus.directory();
    expect(directoryCounts(dir)).toEqual({ buildings: 2, namedBuildings: 2, classrooms: 2, places: 0 }); // the unnamed exterior-only way/3 is not listed
    expect(searchDirectory(dir, 'boelter').map((e) => e.id)).toEqual(['way/1', 'BOELTER-3400']);
    expect(searchDirectory(dir, '3400', 'classroom').map((e) => e.id)).toEqual(['BOELTER-3400']);
    expect(searchDirectory(dir, 'royce 190').map((e) => e.kind)).toEqual(['classroom']);
    expect(searchDirectory(dir, '', 'building').length).toBe(2);
  });

  it('opens with places you can enter, not with the alphabet of exterior-only houses (playtest r1)', () => {
    const e = (title: string, sub: string, badge?: string, kind: 'building' | 'classroom' | 'place' = 'building') => ({ kind, id: title, title, sub, hay: title.toLowerCase(), buildingId: title, ...(badge ? { badge } : {}) });
    const dir = [e('Acacia', 'exterior only', 'Exterior'), e('Alpha Phi', 'exterior only', 'Exterior'), e('Building #12', '2 floors'), e('Royce Hall', 'ROYCE · 9 classrooms'),
      e('Kerckhoff Hall', ''), e('Hedrick Hall', 'residence hall', 'Dorm'), e('Royce Hall 190', 'ROYCE · Lecture', undefined, 'classroom'), e('Bruin Bear', 'statue', 'Landmark', 'place')];
    expect(searchDirectory(dir, '').map((x) => x.title)).toEqual(['Hedrick Hall', 'Royce Hall', 'Kerckhoff Hall', 'Royce Hall 190', 'Acacia', 'Alpha Phi', 'Building #12', 'Bruin Bear']);
    expect(searchDirectory(dir, '', 'building').map((x) => x.title).slice(0, 3)).toEqual(['Hedrick Hall', 'Royce Hall', 'Kerckhoff Hall']);
  });
});

// regression (fun review r1): the outdoor guide kept pointing at the door picked when the waypoint was made
// (group B, appended): a building waypoint moves to a clearly nearer door, with a margin against flip-flopping
describe('building waypoints follow the walker to the nearest door', () => {
  it('nearerDoor: another entrance at least the margin nearer wins; near the middle nothing changes', () => {
    const b = { entrances: [[0, 0], [100, 0]] as [number, number][], centroid: [50, 10] as [number, number] };
    const w = { x: 0, z: 0 };
    expect(nearerDoor(b, w, 10, 5)).toBeNull();                 // already the nearest
    expect(nearerDoor(b, w, 52, 5)).toBeNull();                 // 2 m past half-way: within the margin
    expect(nearerDoor(b, w, 90, 5)).toEqual([100, 0]);          // round the far side: the other door
    expect(nearerDoor({ entrances: [[0, 0]], centroid: [0, 5] }, w, 90, 5)).toBeNull(); // one door only
  });
});

// regression (fun review r1): Rose Bowl quest guidance ran into the facade / left the player on the field
describe('stadium bowl guidance goes through a gate tunnel', () => {
  const tunnels = [{ a: [0, 80], b: [0, 130] }, { a: [80, 0], b: [110, 0] }, { a: [0, -80], b: [0, -130], open: false }] as { a: [number, number]; b: [number, number]; open?: boolean }[];
  it('outside -> a target inside: the nearest open tunnel mouth; inside -> a target outside: the inner end; same side: straight', () => {
    expect(insideBowl(tunnels, 0, 0)).toBe(true);
    expect(insideBowl(tunnels, 5, 170)).toBe(false);
    expect(bowlVia(tunnels, { x: 0, z: 20 }, 5, 170)).toEqual({ x: 0, z: 130, entering: true });
    expect(bowlVia(tunnels, { x: 0, z: 171 }, 3, 10)).toEqual({ x: 0, z: 80, entering: false });
    expect(bowlVia(tunnels, { x: 0, z: 171 }, 1, 79)).toEqual({ x: 0, z: 130, entering: false });   // at the inner end: on to the mouth
    expect(bowlVia(tunnels, { x: 0, z: 171 }, 1, 110)).toEqual({ x: 0, z: 130, entering: false });  // inside the tunnel
    expect(bowlVia(tunnels, { x: 0, z: 20 }, 10, -170)).not.toMatchObject({ z: -130 });   // the closed north tunnel is never offered
    expect(bowlVia(tunnels, { x: 0, z: 20 }, 3, 10)).toBeNull();
    expect(bowlVia(tunnels, { x: 0, z: 171 }, 40, 160)).toBeNull();
  });
});
