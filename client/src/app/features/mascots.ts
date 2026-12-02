// mascots feature: Joe Bruin and Josie Bruin, the costumed bear mascots, tour campus and the Rose Bowl
// (client/src/life/mascots.ts: Bruin Plaza by the Bruin Bear -> Royce Quad -> Pauley north plaza -> on the field at the
// Rose Bowl). Where they are is a pure function of the shared server clock and the world data, so every client sees
// them in the same place doing the same scheduled act; reactions to a player are local to that player.
//   * Walk up: the nearer one greets you in a speech bubble (life/data/lines/mascots.ts) and waves.
//   * E: they take turns of wave -> high five -> 8-clap (the 8-clap starts yours too, so you clap together).
//   * Photo mode: the ones in front of the camera turn to it and pose.
//   * Minimap and full map: a blue-and-gold paw marker for each; clicking it on the full map sets a waypoint.
// Registered in app/index.ts after 'campusLife' (it reuses the ambient walk graph the campus crowd walks on).
// Test hook: window.__game.mascots { state(), plan(), setTourForTest(stop | null), interact(id), bubbles(), focus() }.

import * as THREE from 'three';
import type { XZ, ZoneId } from '../../../../shared/types.ts';
import type { AppContext } from '../context.ts';
import type { RoseBowlHandle } from '../../rosebowl/index.ts';
import { FIELD_WID } from '../../rosebowl/model.ts';
import { frameAxes, gltfLoader } from '../../world/landmarks.ts';
import { LifeBubbles } from '../../life/bubbles.ts';
import { solidAt } from '../../life/feature.ts';
import { MASCOT_LINES } from '../../life/data/lines/mascots.ts';
import {
  ACT_SECONDS, MASCOTS, STOP_LABEL, mascotAt, mascotStops, planTour, routeBetween, roseBowlStop, tourTime, untilStop,
  type MascotAct, type MascotDef, type MascotId, type MascotPlan, type MascotState, type StopId,
} from '../../life/mascots.ts';
import { MascotFigure, partsOf, type MascotParts } from '../../life/mascotView.ts';
import { Avatar } from '../../player/avatar.ts';
import { ambientService } from './ambient.ts';
import { poisService } from './pois.ts';
import { socialService } from './social.ts';

const OWNER = 'mascots';
const REACH = 3;          // E range (m)
const GREET_IN = 7, GREET_OUT = 14;
const DRAW_RANGE = 160;
const KEY: Record<MascotId, number> = { joe: 0x7b000001, josie: 0x7b000002 };
const REACTIONS = ['wave', 'high-five', 'eight-clap'] as const;
type Reaction = typeof REACTIONS[number];
const PROMPT: Record<Reaction, string> = { wave: 'Wave to', 'high-five': 'High-five', 'eight-clap': 'Do the 8-clap with' };

interface Live { def: MascotDef; fig: MascotFigure | null; state: MascotState; y: number; reaction: { act: Reaction; t0: number } | null; next: number; greeted: boolean }

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const s = game.state;
  let plan: MascotPlan | null = null, planning = false, retry = 0;
  let parts: Record<MascotId, MascotParts | null> | null = null, loading = false;
  let scene: THREE.Scene | null = null;
  let tourOffset = 0;       // TEST ONLY: shifts the tour clock (setTourForTest)
  let focus: MascotId | null = null;
  const bubbles = typeof document !== 'undefined' ? new LifeBubbles() : null;
  const live: Live[] = MASCOTS.map((def) => ({ def, fig: null, state: {} as MascotState, y: 0, reaction: null, next: 0, greeted: false }));
  const nowS = (): number => performance.now() / 1000;
  const tourNow = (): number => game.net.serverNow() / 1000 + tourOffset;
  const pick = (lines: readonly string[]): string => lines[Math.floor(Math.random() * lines.length)];

  const stadium = () => (ctx.services.get('rosebowl') as RoseBowlHandle | undefined)?.stadium ?? null;

  const buildPlan = (): void => {
    const walk = ambientService(ctx)?.life('ucla')?.walk, world = ctx.worlds.get('ucla'), zone = game.zoneData('ucla');
    const pois = poisService(ctx)?.file.pois;
    if (!walk || !world || !zone || !pois || planning) return;
    planning = true;
    try {
      const stairs = pois.filter((p) => p.zone === 'ucla' && p.kind === 'stairs').map((p) => p.pos);
      const blocked = (x: number, z: number): boolean => walk.buildings.inside(x, z) || solidAt(world, x, z)
        || stairs.some((p) => Math.abs(p[0] - x) < 3 && Math.abs(p[1] - z) < 3);
      // the Rose Bowl stop needs the stadium frame, known once that zone is loaded (roseBowlStop() then); a
      // placeholder keeps the tour's timing, which does not depend on it
      const frame = { centre: [0, 0] as XZ, u: [1, 0] as XZ, v: [0, 1] as XZ };
      const stops = mascotStops({ pois: pois.filter((p) => p.zone === 'ucla'), buildings: zone.buildings, roseBowl: frame, fieldWidth: FIELD_WID }, blocked);
      if (!stops) { console.warn('[mascots] stops not found in the world data'); retry = 30; return; }
      plan = planTour(stops, (a, b) => routeBetween(walk, a, b));
      placeRoseBowl();
    } finally { planning = false; }
  };
  /** Put the Rose Bowl stop on the stadium's frame (the manifest's, else the procedural bowl's). */
  let roseFramed = false;
  const placeRoseBowl = (): void => {
    const st = stadium();
    if (!plan || !st || roseFramed) return;
    const mf = st.landmark?.frame, f = st.model.f;
    const frame = mf ? { centre: mf.centre, u: mf.u, v: mf.v } : { centre: [f.cx, f.cz] as XZ, u: [f.wx, f.wz] as XZ, v: [f.lx, f.lz] as XZ };
    // the stadium model's manifest names the student section (east lower bowl) and a clear, gold-outlined spot on the
    // apron in front of it for the mascots (rosebowl/places.ts): they stand there, facing the section
    const den = st.landmark?.places?.find((p) => p.id === 'student-section'), spot = st.landmark?.places?.find((p) => p.id === 'mascot-spot');
    const stop = roseBowlStop(frame, FIELD_WID, den ? frameAxes(frame).toLocal(den.pos[0], den.pos[1]) : null);
    plan.stops.rosebowl = spot ? { ...stop, x: spot.pos[0], z: spot.pos[1] } : stop;
    roseFramed = true;
  };

  const loadModels = (): void => {
    if (parts || loading) return;
    loading = true;
    Promise.all(MASCOTS.map((d) => gltfLoader().loadAsync(d.model).then((g) => partsOf(g.scene)).catch((err) => { console.warn('[mascots] model', d.model, err); return null; })))
      .then(([joe, josie]) => { parts = { joe, josie }; for (const l of live) { l.fig?.dispose(); l.fig = null; } })
      .finally(() => { loading = false; });
  };

  // ---- interaction (E): wave -> high five -> 8-clap, per mascot
  const react = (l: Live, act: Reaction): void => {
    const t = nowS();
    if (act === 'eight-clap') {
      // they clap together, and the player joins in
      for (const o of live) if (o.state.zone === s.zone) o.reaction = { act, t0: t };
      socialService(ctx)?.eightClap();
    } else l.reaction = { act, t0: t };
    bubbles?.say(KEY[l.def.id], pick(MASCOT_LINES[l.def.id].react[act]), t);
  };
  game.bus.on('interact', (ev) => {
    if (ev.target.owner !== OWNER) return;
    ev.handled = true;
    const l = live.find((q) => q.def.id === (ev.target.data as { id: MascotId }).id);
    if (!l) return;
    react(l, REACTIONS[l.next]);
    l.next = (l.next + 1) % REACTIONS.length;
  });
  let focusAt = { x: NaN, z: NaN, prompt: '' };
  const setFocus = (l: Live | null): void => {
    if (!l) { if (focus) { game.interactions.removeByOwner(OWNER); focus = null; } return; }
    const prompt = `${PROMPT[REACTIONS[l.next]]} ${l.def.name}`;
    // re-register only when it changes: removing the target clears the game's E focus until its next frame
    if (focus === l.def.id && focusAt.prompt === prompt && Math.hypot(focusAt.x - l.state.x, focusAt.z - l.state.z) < 0.75) return;
    focus = l.def.id; focusAt = { x: l.state.x, z: l.state.z, prompt };
    game.interactions.removeByOwner(OWNER);
    game.interactions.add({ id: `mascot:${l.def.id}`, kind: 'mascot', x: l.state.x, z: l.state.z, radius: REACH, prompt, owner: OWNER, data: { id: l.def.id } });
  };

  // ---- map markers: a blue disc with a gold ring and a paw for each mascot in the zone shown
  const paw = (g: CanvasRenderingContext2D, x: number, y: number, r: number): void => {
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = '#2774ae'; g.fill();
    g.lineWidth = Math.max(1.5, r * 0.3); g.strokeStyle = '#ffd100'; g.stroke();
    g.fillStyle = '#ffd100';
    g.beginPath(); g.ellipse(x, y + r * 0.2, r * 0.32, r * 0.26, 0, 0, Math.PI * 2); g.fill();
    for (const [dx, dy] of [[-0.38, -0.22], [-0.13, -0.45], [0.13, -0.45], [0.38, -0.22]]) { g.beginPath(); g.arc(x + dx * r, y + dy * r, r * 0.12, 0, Math.PI * 2); g.fill(); }
  };
  const onMap = (zoneId: string): Live[] => (plan ? live.filter((l) => l.state.zone === zoneId && Number.isFinite(l.state.x)) : []);
  game.ui.minimap.overlays.push((g, project, dpr, radius) => {
    for (const l of onMap(s.zone)) {
      const [x, y] = project(l.state.x, l.state.z);
      if (Math.hypot(x - radius, y - radius) > radius - 6 * dpr) continue;
      paw(g, x, y, 5 * dpr);
    }
  });
  let mapZone: ZoneId = 'ucla';
  game.ui.fullmap.overlays.add({
    draw(g, toMap, scale) {
      mapZone = s.zone;
      const shown = onMap(s.zone);
      shown.forEach((l, i) => {
        const [x, y] = toMap(l.state.x, l.state.z);
        paw(g, x + (i - 0.5) * 6, y, 7);
        if (scale > 0.35 && i === shown.length - 1) {
          const label = shown.length > 1 ? 'Joe and Josie Bruin' : l.def.name;
          g.font = '700 11px system-ui, sans-serif'; g.textAlign = 'center';
          g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 3; g.fillStyle = '#1d4f7a';
          g.strokeText(label, x, y + 20); g.fillText(label, x, y + 20);
        }
      });
    },
    pick(x, z, hit) {
      const l = onMap(mapZone).find((q) => Math.hypot(q.state.x - x, q.state.z - z) < hit);
      if (!l) return false;
      game.setWaypoint({ x: l.state.x, z: l.state.z, label: 'Joe and Josie Bruin', zone: l.state.zone });
      return true;
    },
  });

  // ---- per frame
  let focusAcc = 0;
  game.addSystem((dt) => {
    if (!plan) {
      retry -= dt;
      if (retry <= 0) { retry = 1; buildPlan(); }
      if (!plan) return;
    }
    placeRoseBowl();
    const t = tourNow();
    for (const l of live) mascotAt(plan, l.def, t, l.state);
    const ext = game.exterior(s.zone);
    const active = !!ext && game.scenes.current === ext && (s.zone === 'ucla' || (s.zone === 'rosebowl' && roseFramed));
    const [px, , pz] = s.pos;
    const anyNear = active && live.some((l) => l.state.zone === s.zone && Math.hypot(l.state.x - px, l.state.z - pz) < DRAW_RANGE);
    if (!anyNear) {
      for (const l of live) if (l.fig) l.fig.group.visible = false;
      setFocus(null);
      return;
    }
    loadModels();
    if (!parts && loading) return;   // a second or two: draw them dressed from the start
    if (scene !== ext!.scene) { scene = ext!.scene; for (const l of live) if (l.fig) scene.add(l.fig.group); }
    const photo = socialService(ctx)?.photo.active ?? false;
    const field = s.zone === 'rosebowl' ? stadium()?.baseY : undefined;
    const world = ctx.worlds.get(s.zone);
    const tNow = nowS();
    let nearest: Live | null = null, nearestD = Infinity;
    for (const l of live) {
      const st = l.state;
      const here = st.zone === s.zone, d = Math.hypot(st.x - px, st.z - pz);
      if (!l.fig) {
        l.fig = new MascotFigure(l.def, parts?.[l.def.id] ?? null);
        scene!.add(l.fig.group);
      }
      const fig = l.fig;
      fig.group.visible = here && d < DRAW_RANGE;
      if (!fig.group.visible) continue;
      if (Avatar.frozen) continue;
      // ground: the street level on campus; on the Rose Bowl field the layer at the field's height (a feet height)
      l.y = world ? (field !== undefined ? world.groundAt(st.x, st.z, field + 0.5) : world.groundAt(st.x, st.z, 'street')) : 0;
      let act: MascotAct = st.act, actT = st.actT, yaw = st.yaw;
      const atStop = st.stop !== null;
      if (l.reaction) {
        const rt = tNow - l.reaction.t0;
        if (rt < ACT_SECONDS[l.reaction.act]) { act = l.reaction.act; actT = rt; } else l.reaction = null;
      }
      // turn to a player close by (or to the camera in photo mode) while standing at a stop
      if (atStop && (l.reaction || d < 6)) yaw = Math.atan2(-(px - st.x), -(pz - st.z));
      if (photo && atStop && d < 15) {
        const c = game.camera.position;
        yaw = Math.atan2(-(c.x - st.x), -(c.z - st.z));
        if (!l.reaction) { act = 'wave'; actT = 1.0; }   // a held wave for the picture
      }
      fig.update(Math.min(dt, 0.1), st.x, l.y, st.z, yaw, st.speed, act, actT);
      // greeting when a player walks up (once per approach)
      if (d > GREET_OUT) l.greeted = false;
      if (d < nearestD) { nearest = l; nearestD = d; }
    }
    if (nearest && nearestD < GREET_IN && !nearest.greeted && Math.abs(s.pos[1] - nearest.y) < 3) {
      for (const l of live) l.greeted = true;
      const stop = nearest.state.stop ?? nearest.state.next;
      bubbles?.say(KEY[nearest.def.id], pick(MASCOT_LINES[nearest.def.id].greet[stop]), tNow);
      if (nearest.state.stop && !nearest.reaction && nearest.state.act === 'idle') nearest.reaction = { act: 'wave', t0: tNow };
    }
    if (bubbles) bubbles.update(tNow, game.camera, (key, out) => {
      const l = live.find((q) => KEY[q.def.id] === key);
      if (!l?.fig?.group.visible) return false;
      out.set(l.state.x, l.y + 2.35, l.state.z); return true;
    });
    focusAcc += dt;
    if (focusAcc >= 0.2) {
      focusAcc = 0;
      setFocus(nearest && nearestD < REACH + 0.5 && Math.abs(s.pos[1] - nearest.y) < 2.5 ? nearest : null);
    }
  });
  game.bus.on('scene:changed', () => { bubbles?.clear(); setFocus(null); });

  // ---- test hooks
  const stateOf = (l: Live) => ({
    id: l.def.id, name: l.def.name, zone: l.state.zone, x: +l.state.x.toFixed(2), z: +l.state.z.toFixed(2), y: +l.y.toFixed(2),
    stop: l.state.stop, next: l.state.next, act: l.reaction ? l.reaction.act : l.state.act, speed: l.state.speed,
    visible: !!l.fig?.group.visible, dressed: !!l.fig?.dressed, dist: +Math.hypot(l.state.x - s.pos[0], l.state.z - s.pos[2]).toFixed(1),
  });
  ctx.testApi.mascots = {
    state: () => live.map(stateOf),
    plan: () => (plan ? { period: plan.period, stops: plan.stops, untilStop: Object.fromEntries((['bear', 'royce', 'pauley', 'rosebowl'] as StopId[]).map((k) => [k, untilStop(plan!, k, tourNow())])), labels: STOP_LABEL } : null),
    /** TEST ONLY: shift the tour clock so they are `into` seconds into their visit of `stop` now (null = real time). */
    setTourForTest: (stop: StopId | null, into = 5) => {
      tourOffset = 0;
      if (!plan || stop === null) return 0;
      const leg = plan.legs.find((q) => q.kind === 'dwell' && q.stop === stop)!;
      tourOffset = leg.t0 + into - tourTime(plan, tourNow());
      return tourOffset;
    },
    interact: (id: MascotId) => { const l = live.find((q) => q.def.id === id); if (!l) return null; const act = REACTIONS[l.next]; react(l, act); l.next = (l.next + 1) % REACTIONS.length; return act; },
    bubbles: () => bubbles?.texts() ?? [],
    focus: () => focus,
  };
}
