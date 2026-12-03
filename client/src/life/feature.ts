// campusLife feature: the deterministic campus-life crowd (roles, schedules, activities), overheard chatter by
// academic area, and the club easter eggs, in the UCLA exterior. Registered in app/index.ts (one line) AFTER
// 'ambient', whose walk graph it reuses (ambientService(ctx).life('ucla').walk) - nothing in client/src/ambient is
// modified. Services used: 'ambient' (walk graph, bus timetable), 'social' (local emote -> NPCs wave back), 'sky'
// (live weather), 'pois' (POI file). Facts/almanac has no API to register a new stamp category, so club stickers
// are kept by this feature (localStorage 'ucw.life.stickers') and announced with toasts.
//
// Test hooks: window.__game.life { stats(), sample(), setClockForTest(hour|null, weekday?, phase?), clubs(),
//   stickers(), chatter(on?), say(), bubbles(), bench(n) }.

import * as THREE from 'three';
import type { ZoneId } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { AppContext, ZoneWorld } from '../app/context.ts';
import { ambientService } from '../app/features/ambient.ts';
import { poisService } from '../app/features/pois.ts';
import { skyService } from '../app/features/sky.ts';
import { socialService } from '../app/features/social.ts';
import { rainAmount } from '../ambient/state.ts';
import { addHudButton } from '../ui/hudButtons.ts';
import { h } from '../ui/dom.ts';
import { LifeBubbles } from './bubbles.ts';
import { Chatter, type ChatterContext } from './chatter.ts';
import { CLUBS } from './clubs.ts';
import { ClubsView, boothOpen, clubExtras, placeClubs, type ClubPlace } from './clubsView.ts';
import { HURRIED, LIFE_BUDGETS, LifeCrowd, type CrowdClock, type Npc } from './crowd.ts';
import { buildPlaces, type PlaceData, type Places } from './places.ts';
import { laTime, termPhase, type TermPhase } from './schedule.ts';
import { LifeView } from './view.ts';
import { requireJson } from '../data/json.ts';

const ZONE: ZoneId = 'ucla';
const OWNER = 'campus-life';
const LS_CHATTER = 'ucw.life.chatter', LS_STICKERS = 'ucw.life.stickers';

type Stickers = Record<string, { sticker?: boolean; extra?: boolean }>;
const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string): void { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

interface Built { world: ZoneWorld; places: Places; crowd: LifeCrowd; view: LifeView; clubs: ClubsView; placed: ClubPlace[]; quality: QualityPreset }

export async function register(ctx: AppContext): Promise<void> {
  const { game } = ctx;
  const s = game.state;
  let built: Built | null = null, building = false;
  let data: Pick<PlaceData, 'classrooms' | 'dorms'> | null = null;
  const time = { value: 0 };
  const chatter = new Chatter((Date.now() & 0xffff) + 1);
  chatter.enabled = store.get(LS_CHATTER) !== 'off';
  const bubbles = typeof document !== 'undefined' ? new LifeBubbles() : null;
  let stickers: Stickers = {};
  try { stickers = JSON.parse(store.get(LS_STICKERS) ?? '{}') as Stickers; } catch { stickers = {}; }
  const toast = (text: string, ms = 2800): void => game.bus.emit('ui:toast', { text, ms });

  const loadData = async (): Promise<void> => {
    if (data) return;
    const get = <T>(f: string): Promise<T> => requireJson<T>(`world/${f}`); // shared with the other readers (data/json.ts)
    const [c, d] = await Promise.all([get<{ classrooms: PlaceData['classrooms'] }>('classrooms.json'), get<{ dorms: PlaceData['dorms'] }>('dorms.json')]);
    data = { classrooms: c.classrooms, dorms: d.dorms };
  };

  const build = async (): Promise<void> => {
    if (building) return;
    const world = ctx.worlds.get(ZONE), amb = ambientService(ctx)?.life(ZONE), ext = game.exterior(ZONE);
    if (!world || !amb || !ext) return;
    building = true;
    try {
      await loadData();
      const quality = ctx.quality;
      const prev = built;
      const places = prev?.places ?? buildPlaces({ zone: world.zone, pois: poisService(ctx)?.file.pois.filter((p) => p.zone === ZONE) ?? [], classrooms: data!.classrooms, dorms: data!.dorms }, amb.walk);
      const crowd = new LifeCrowd(amb.walk, places, {
        budget: { ...LIFE_BUDGETS[quality] },
        busSeconds: (id) => { const a = ambientService(ctx)?.life(ZONE)?.nextArrival(id, game.net.serverNow()); return a ? a.seconds : null; },
      });
      const stairs = (poisService(ctx)?.file.pois ?? []).filter((p) => p.zone === ZONE && p.kind === 'stairs').map((p) => p.pos);
      const blocked = (x: number, z: number): boolean => amb.walk.buildings.inside(x, z) || solidAt(world, x, z) || stairsNear(places, x, z)
        || stairs.some((p) => Math.abs(p[0] - x) < 3 && Math.abs(p[1] - z) < 3);
      const placed = prev?.placed ?? placeClubs(places, blocked);
      for (const p of placed) if (p.booth) crowd.removeSlotsNear(p.booth.x, p.booth.z, 8);
      crowd.extras.push(clubExtras(placed));
      const groundAt = (x: number, z: number): number => world.groundAt(x, z, 'street');
      const view = new LifeView(crowd.budget.cap + 8, time, quality === 'phone' ? 0 : 1);
      const clubs = new ClubsView(places, placed, groundAt);
      prev?.view.dispose(); prev?.clubs.dispose();
      ext.scene.add(view.group, clubs.group);
      built = { world, places, crowd, view, clubs, placed, quality };
      censusAcc = 1;
    } catch (err) { console.error('[campusLife] build failed', err); }
    finally { building = false; }
  };
  game.bus.on('quality:changed', ({ settings, previous }) => { if (settings.preset !== previous.preset && built) void build(); });

  // ---- clock (real LA time from the shared server clock; a test override pins the hour)
  let clockTest: { hour: number; weekday: number; phase: TermPhase | null; atMs: number } | null = null;
  const clock: CrowdClock = { t: 0, hour: 12, weekday: 3, phase: 'normal', rain: 0 };
  const chatCtx: ChatterContext = { hour: 12, weekday: 3, phase: 'normal', weather: { condition: 'clear', precipMmH: 0, tempC: 18, windSpeedMs: 2 } };
  const refreshClock = (nowMs: number): void => {
    const lt = laTime(nowMs);
    clock.t = nowMs / 1000;
    if (clockTest) {
      clock.hour = (clockTest.hour + (nowMs - clockTest.atMs) / 3.6e6) % 24; clock.weekday = clockTest.weekday;
      clock.phase = clockTest.phase ?? termPhase(lt.year, lt.month, lt.day);
    } else { clock.hour = lt.hour; clock.weekday = lt.weekday; clock.phase = termPhase(lt.year, lt.month, lt.day); }
    const w = skyService(ctx)?.weather() ?? ctx.weather.get(ZONE) ?? null;
    const aw = w ? { condition: w.condition, precipMmH: w.precipMmH, tempC: w.tempC, windSpeedMs: w.windSpeedMs } : chatCtx.weather;
    clock.rain = rainAmount({ condition: aw.condition, precipMmH: aw.precipMmH });
    chatCtx.hour = clock.hour; chatCtx.weekday = clock.weekday; chatCtx.phase = clock.phase; chatCtx.weather = aw;
  };

  // ---- interactions: talk to the nearest calm NPC, club booths, hidden extras
  let focusKey = -1, focusKind = '';
  const setFocus = (kind: string, key: number, x: number, z: number, prompt: string, data?: unknown): void => {
    if (focusKind === kind && focusKey === key) { const it = { id: 'life:focus', kind: 'life', x, z, radius: kind === 'npc' ? 3.4 : 2.4, prompt, owner: OWNER, data: { kind, key, data } }; game.interactions.add(it); return; }
    focusKind = kind; focusKey = key;
    game.interactions.removeByOwner(OWNER);
    if (kind) game.interactions.add({ id: 'life:focus', kind: 'life', x, z, radius: kind === 'npc' ? 3.4 : 2.4, prompt, owner: OWNER, data: { kind, key, data } });
  };
  const saveStickers = (): void => store.set(LS_STICKERS, JSON.stringify(stickers));
  const giveSticker = (club: string, extra: boolean): void => {
    const st = (stickers[club] ??= {});
    const name = CLUBS.find((c) => c.id === club)?.name ?? club;
    if (extra ? st.extra : st.sticker) return;
    if (extra) st.extra = true; else st.sticker = true;
    saveStickers();
    const have = Object.values(stickers).filter((v) => v.sticker).length, hidden = Object.values(stickers).filter((v) => v.extra).length;
    toast(extra ? `Hidden find: ${name} (${hidden}/${CLUBS.length} secrets)` : `Club sticker: ${name}! (${have}/${CLUBS.length} stickers)`);
  };
  const nowS = (): number => performance.now() / 1000;
  game.bus.on('interact', (ev) => {
    if (ev.target.owner !== OWNER || !built) return;
    ev.handled = true;
    const d = ev.target.data as { kind: string; key: number; data?: unknown };
    if (d.kind === 'npc') {
      const n = built.crowd.live.find((q) => q.key === d.key);
      if (!n) return;
      const club = (n as Npc & { club?: string; member?: boolean }).club;
      if (club) {
        const def = CLUBS.find((c) => c.id === club)!;
        const member = (n as Npc & { member?: boolean }).member;
        const lines = member ? def.member.lines : def.lines;
        bubbles?.say(n.key, lines[Math.floor(Math.random() * lines.length)], nowS());
        giveSticker(club, false);
        return;
      }
      const u = chatter.exchange(n);
      if (!u) return;
      n.glance = 1;
      bubbles?.say(n.key, u.text, nowS(), n.area === 'library');
      if (u.follow) { const f = u.follow, k = n.key; setTimeout(() => bubbles?.say(k, f, nowS(), n.area === 'library'), 2600); }
    } else if (d.kind === 'extra') {
      const p = built.placed[d.key];
      toast(p.club.extra.text, 5200);
      giveSticker(p.club.id, true);
    }
  });

  // ---- chatter toggle (Esc menu, Activities: ui/hudButtons.ts) + emote reaction
  if (typeof document !== 'undefined') {
    const btn = h('button', { type: 'button', id: 'life-chatter-toggle', title: 'Overheard NPC chatter on / off' }, chatter.enabled ? 'Chatter: on' : 'Chatter: off');
    btn.addEventListener('click', () => {
      chatter.enabled = !chatter.enabled; store.set(LS_CHATTER, chatter.enabled ? 'on' : 'off');
      btn.textContent = chatter.enabled ? 'Chatter: on' : 'Chatter: off';
      if (!chatter.enabled) bubbles?.clear();
    });
    const place = (): void => { try { addHudButton(btn, { keepMenuOpen: true }); } catch { /* no document (tests) */ } };
    if (s.started) place(); else game.bus.once('game:started', place);
  }
  let lastEmote: string | null = null;
  let enabledForTest = true;
  function cheerPartner(): Npc | undefined {
    if (!enabledForTest || !built || s.zone !== ZONE || game.scenes.current !== game.exterior(ZONE)) return;
    const [x, y, z] = s.pos;
    return built.crowd.live.find(n => n.fade > 0.6 && n.area !== 'library' && n.area !== 'medicine'
      && (n.activity === 'hangout' || n.activity === 'tabling' || n.activity === 'play' || n.activity === 'stroll')
      && Math.abs(n.y - y) < 2.5 && (n.x - x) ** 2 + (n.z - z) ** 2 < 6 ** 2);
  }
  const KNOCK_LINES = ['Watch it!', 'My coffee!', 'Whoa!', 'Hey, slow down!', 'Look out!'];
  game.bus.on('social:eight-clap', () => {
    const n = cheerPartner();
    if (!n) return;
    n.wave = 2; n.glance = 1;
    if (chatter.enabled) bubbles?.say(n.key, 'Go Bruins!', nowS());
  });
  ctx.services.set('campusLifeKnockdown', {
    knockdown: (x: number, z: number, vx: number, vz: number, radius = 1.2): number => {
      if (!built || s.zone !== ZONE) return 0;
      const keys = built.crowd.knockdown(x, z, vx, vz, radius);
      for (const key of keys) {
        if (chatter.enabled) bubbles?.say(key, KNOCK_LINES[key % KNOCK_LINES.length]!, nowS());
      }
      return keys.length;
    },
  });

  // ---- per frame
  let censusAcc = 1, clockAcc = 1, focusAcc = 0, retry = 0;
  const anchor = (key: number, out: THREE.Vector3): boolean => {
    const n = built?.crowd.live.find((q) => q.key === key);
    if (!n || n.fade < 0.2) return false;
    out.set(n.x, n.y + 2.05 * n.height - 0.4 * n.sit, n.z); return true;
  };
  game.addSystem((dt) => {
    const active = !!built && enabledForTest && game.scenes.current === game.exterior(ZONE) && s.zone === ZONE;
    if (!built) {
      retry -= dt;
      if (retry <= 0) { retry = 1; if (s.zone === ZONE) void build(); }
      return;
    }
    const b = built;
    b.view.group.visible = b.clubs.group.visible = active;
    if (!active) { if (focusKind) setFocus('', -1, 0, 0, ''); bubbles?.clear(); return; }
    const nowMs = game.net.serverNow();
    clockAcc += dt; censusAcc += dt; focusAcc += dt;
    if (clockAcc >= 1) { clockAcc = 0; refreshClock(nowMs); }
    clock.t = nowMs / 1000;
    const px = s.pos[0], pz = s.pos[2];
    if (!Number.isFinite(px) || !Number.isFinite(pz)) return;
    if (censusAcc >= 0.5) { censusAcc = 0; b.crowd.census(clock, px, pz); }
    time.value = (time.value + Math.min(dt, 0.1)) % 3600;
    b.crowd.pose(clock.t, Math.min(dt, 0.1), px, pz, game.player.speed, (x, z) => b.world.groundAt(x, z, 'street'));
    const night = clock.hour < 6.5 || clock.hour > 18.5 ? 1 : 0;
    b.view.sync(b.crowd.live, 0.3 * (1 - 0.7 * night));
    b.clubs.update(clock.t, clock.hour, px, pz);

    // wave back to the local player's emote (any emote that starts)
    const em = socialService(ctx)?.system.emote.id ?? null;
    if (em && em !== 'eight-clap' && em !== lastEmote) b.crowd.waveBack(px, pz);
    lastEmote = em;

    // chatter
    if (bubbles) {
      const u = chatter.update(dt, b.crowd.live, chatCtx);
      if (u) { const n = b.crowd.live.find((q) => q.key === u.key); bubbles.say(u.key, u.text, nowS(), n?.area === 'library'); }
      bubbles.update(nowS(), game.camera, anchor);
    }

    // E focus (4 Hz): club extra > nearest calm NPC within 2.2 m
    if (focusAcc >= 0.25) {
      focusAcc = 0;
      let done = false;
      b.placed.forEach((p, i) => {
        if (done || !p.extra) return;
        if (Math.hypot(p.extra[0] - px, p.extra[1] - pz) < 2.2) { setFocus('extra', i, p.extra[0], p.extra[1], 'Look closer'); done = true; }
      });
      // club booths: E works from anywhere around the table (the members stand behind it)
      if (!done) b.placed.forEach((p) => {
        if (done || !p.booth || !boothOpen(clock.hour, clock.weekday) || Math.hypot(p.booth.x - px, p.booth.z - pz) > 3.2) return;
        const m = b.crowd.live.find((q) => (q as Npc & { club?: string; member?: boolean }).club === p.club.id && !(q as Npc & { member?: boolean }).member);
        if (m) { setFocus('npc', m.key, p.booth.x, p.booth.z, `Chat: ${p.club.name}`); done = true; }
      });
      if (!done) {
        let best: Npc | null = null;
        for (const n of b.crowd.live) if (n.dist < 2.3 && n.fade > 0.8 && !HURRIED.has(n.activity) && (!best || n.dist < best.dist)) best = n;
        if (best) {
          const club = (best as Npc & { club?: string }).club;
          setFocus('npc', best.key, best.x, best.z, club ? `Chat: ${CLUBS.find((c) => c.id === club)?.name ?? 'club'}` : 'Chat');
          done = true;
        }
      }
      if (!done && focusKind) setFocus('', -1, 0, 0, '');
    }
  });
  game.bus.on('scene:changed', () => { bubbles?.clear(); if (focusKind) setFocus('', -1, 0, 0, ''); });

  // ---- service + test hooks
  const stats = (): Record<string, unknown> | null => {
    if (!built) return null;
    const c = built.crowd, acts: Record<string, number> = {}, roles: Record<string, number> = {};
    for (const n of c.live) { acts[n.activity] = (acts[n.activity] ?? 0) + 1; roles[n.role] = (roles[n.role] ?? 0) + 1; }
    return { quality: built.quality, cap: c.budget.cap, radius: c.budget.radius, ...c.stats, drawn: built.view.drawn, props: built.view.props,
      drawCalls: built.view.drawCalls, hour: Math.round(clock.hour * 100) / 100, weekday: clock.weekday, phase: clock.phase, clockOverride: !!clockTest,
      chatter: chatter.enabled, bubbles: bubbles?.count ?? 0, activities: acts, roles, streams: c.streams.length, slots: c.slots.length, anchors: built.places.anchors.length };
  };
  ctx.services.set('campusLife', { stats, crowd: () => built?.crowd ?? null, hasCheerPartner: () => !!cheerPartner() });
  ctx.testApi.life = {
    stats,
    /** Live NPCs: position, drawn y vs ground, inside a footprint?, facing vs movement. */
    sample: () => (built ? built.crowd.live.map((n) => ({ key: n.key, role: n.role, activity: n.activity, area: n.area, x: +n.x.toFixed(2), z: +n.z.toFixed(2), y: +n.y.toFixed(2),
      ground: +built!.world.groundAt(n.x, n.z, 'street').toFixed(2), inside: built!.crowd.insideBuilding(n.x, n.z), yaw: +n.yaw.toFixed(2), fade: +n.fade.toFixed(2), dist: +n.dist.toFixed(1) })) : []),
    /** TEST ONLY: pin the LA hour / weekday (0 Sun) / term phase of the crowd (null = real time). The sky is not affected. */
    setClockForTest: (hour: number | null, weekday = 3, phase: TermPhase | null = null) => {
      clockTest = hour === null || !Number.isFinite(hour) ? null : { hour: ((hour % 24) + 24) % 24, weekday, phase, atMs: game.net.serverNow() };
      clockAcc = 1; censusAcc = 1; return clockTest;
    },
    /** TEST ONLY: switch the whole feature off / on (to measure what it adds to a frame). */
    setEnabledForTest: (on: boolean) => { enabledForTest = !!on; return enabledForTest; },
    clubs: () => (built ? built.placed.map((p) => ({ id: p.club.id, name: p.club.name, booth: p.booth, member: p.member, extra: p.extra })) : []),
    stickers: () => ({ ...stickers }),
    chatter: (on?: boolean) => { if (on !== undefined) { chatter.enabled = on; if (!on) bubbles?.clear(); } return chatter.enabled; },
    /** Force the next chatter snippet now. */
    say: () => { (chatter as unknown as { next: number }).next = 0; return true; },
    bubbles: () => bubbles?.texts() ?? [],
    /** CPU cost of census + pose with `density`x streams at the player's spot (ms per call, median of `iters`). */
    bench: (density = 1, iters = 20) => {
      if (!built) return null;
      const amb = ambientService(ctx)?.life(ZONE);
      if (!amb) return null;
      const c = new LifeCrowd(amb.walk, built.places, { budget: { cap: 1e6, radius: 400 }, density });
      const cs: number[] = [], ps: number[] = [];
      const px = s.pos[0], pz = s.pos[2];
      for (let i = 0; i < iters; i++) {
        c.census(clock, px, pz); cs.push(c.stats.censusMs);
        c.pose(clock.t + i * 0.016, 0.016, px, pz, 0, () => 0); ps.push(c.stats.frameMs);
      }
      const med = (a: number[]): number => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
      return { density, simulated: c.stats.simulated, live: c.live.length, censusMs: med(cs), poseMs: med(ps) };
    },
  };
}

/** A landmark / POI solid covering (x, z) (ZoneWorld.solids rings), so booths and eggs never sit inside one. */
export function solidAt(world: Pick<ZoneWorld, 'solids'>, x: number, z: number): boolean {
  for (const so of world.solids) {
    const r = so.ring;
    let ins = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if ((r[i][1] > z) !== (r[j][1] > z) && x < ((r[j][0] - r[i][0]) * (z - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) ins = !ins;
    }
    if (ins) return true;
  }
  return false;
}
/** Keep booths / eggs off stairs and away from building doors. */
function stairsNear(places: Places, x: number, z: number): boolean {
  for (const k of ['door', 'dorm', 'dining', 'stop'] as const) for (const a of places.byKind.get(k) ?? []) if (Math.abs(a.x - x) < 3 && Math.abs(a.z - z) < 3) return true;
  return false;
}
