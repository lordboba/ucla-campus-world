// starship feature: Starship food delivery robots rolling along the campus sidewalks of the UCLA exterior
// (client/src/mount/starshipRobots.ts). Registered in app/index.ts AFTER 'ambient', whose walk graph it reuses
// (ambientService(ctx).life('ucla').walk.graph, the same sidewalk network the NPC students walk).
//   * 8 robots (4 on the 'phone' preset), 1.5 to 2.2 m/s; a robot farther than 150 m from the player respawns
//     on a graph node near them, so a few are always around;
//   * the player standing in front of a robot makes it stop with a two-note chime until the way is clear;
//   * E near a robot shows its delivery manifest (real venues of world/dining.json, real Hill halls of
//     world/dorms.json, deterministic per robot) and pops its lid;
//   * riding a bike / scooter into one bounces it harmlessly with a polite beep and a dust puff;
//   * built only in zone 'ucla', disposed when the player leaves the zone or the graphics preset changes.
// Test hooks: window.__game.starship { stats(), robots(), manifests(), placeNear(i, x, z) }.
import type { AppContext } from '../context.ts';
import type { Interactable } from '../../player/interaction.ts';
import type { EngineLike } from '../../mount/sounds.ts';
import { DustPuffs } from '../../mount/props.ts';
import {
  STARSHIP_COUNT, StarshipFleet, StarshipSounds, buildManifest, bumpCheck, bumpRobot, makeRobot, needsRespawn,
  pickRespawnNode, placeRobot, starshipLabel, starshipRng, stepRobot,
  type ManifestDorm, type ManifestVenue, type StarshipManifest, type StarshipRobot, type StepEvents,
} from '../../mount/starshipRobots.ts';
import { loadJson } from '../../data/json.ts';
import { ambientService } from './ambient.ts';
import { audioService } from './audio.ts';
import type { VehiclesService } from './vehicles.ts';

const ZONE = 'ucla';
const OWNER = 'starship';
const FOCUS_ID = 'starship:focus';
const REACH = 3.2;
const CHIME_COOLDOWN = 4;

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const s = game.state, player = game.player;
  const sounds = new StarshipSounds(() => (audioService(ctx)?.kit().engine as unknown as EngineLike | undefined) ?? null);
  const dust = new DustPuffs(16);
  const rand = starshipRng(0x5a2b);
  const events: StepEvents = { startedWaiting: false };
  const toast = (text: string, ms = 3600): void => game.bus.emit('ui:toast', { text, ms });
  const vehicles = (): VehiclesService | undefined => ctx.services.get('vehicles') as VehiclesService | undefined;

  let fleet: StarshipFleet | null = null;
  let robots: StarshipRobot[] = [];
  let chimeCd: number[] = [];
  let manifests: StarshipManifest[] | null = null;
  let loading = false;
  let time = 0, bumps = 0, yields = 0;
  let lastX = NaN, lastZ = NaN, pvx = 0, pvz = 0;
  let focus: { robot: number; x: number; z: number; item: Interactable } | null = null;

  const loadManifests = async (): Promise<void> => {
    if (manifests || loading) return;
    loading = true;
    const [dining, dorms] = await Promise.all([
      loadJson<{ venues?: ManifestVenue[] }>('world/dining.json'),
      loadJson<{ dorms?: ManifestDorm[] }>('world/dorms.json'),
    ]);
    const out: StarshipManifest[] = [];
    for (let i = 0; i < STARSHIP_COUNT; i++) {
      const m = buildManifest(i, dining?.venues ?? [], dorms?.dorms ?? []);
      if (m) out.push(m);
    }
    manifests = out;
    for (const r of robots) r.manifest = manifests[r.index] ?? null;
    loading = false;
  };

  const clearFocus = (): void => {
    if (focus) game.interactions.remove(FOCUS_ID);
    focus = null;
  };
  const teardown = (): void => {
    clearFocus();
    fleet?.dispose();
    fleet = null;
    robots = [];
    dust.group.removeFromParent();
  };

  game.bus.on('quality:changed', ({ settings, previous }) => { if (settings.preset !== previous.preset) teardown(); });
  game.bus.on('scene:changed', () => { clearFocus(); if (s.zone !== ZONE) teardown(); });

  game.bus.on('interact', (ev) => {
    if (ev.handled || ev.target.kind !== 'starship') return;
    const r = robots[(ev.target.data as { robot: number }).robot];
    if (!r) return;
    ev.handled = true;
    r.lidOpenT = 5;
    sounds.chime();
    toast(r.manifest?.text ?? `Starship ${starshipLabel(r.index)}: Out on a delivery run. Beep boop!`, 4200);
  });

  game.addSystem((dtRaw) => {
    const ext = game.exterior(ZONE);
    if (s.zone !== ZONE) { if (fleet) teardown(); return; }
    if (!ext || game.scenes.current !== ext || s.interior) { clearFocus(); return; }
    const graph = ambientService(ctx)?.life(ZONE)?.walk.graph;
    if (!graph || graph.nodeCount < 2) return;
    void loadManifests();
    const dt = Math.min(dtRaw, 0.1);
    time += dt;

    if (!fleet) {
      const count = ctx.quality === 'phone' ? Math.ceil(STARSHIP_COUNT / 2) : STARSHIP_COUNT;
      fleet = new StarshipFleet(count);
      robots = Array.from({ length: count }, (_, i) => makeRobot(i, manifests?.[i] ?? null));
      chimeCd = robots.map(() => 0);
    }
    if (fleet.group.parent !== ext.scene) ext.scene.add(fleet.group);
    if (dust.group.parent !== ext.scene) ext.scene.add(dust.group);

    // the player's ground velocity (from movement, so it covers walking, bikes and scooters alike)
    const px = player.position.x, pz = player.position.z;
    if (Number.isFinite(lastX) && dt > 0) {
      const k = Math.min(1, dt * 12);
      pvx += ((px - lastX) / dt - pvx) * k; pvz += ((pz - lastZ) / dt - pvz) * k;
      if (Math.hypot(px - lastX, pz - lastZ) > 8) pvx = pvz = 0;   // teleport
    }
    lastX = px; lastZ = pz;
    const riding = vehicles()?.riding() ?? false;

    const world = ctx.worlds.get(ZONE);
    const groundAt = (x: number, z: number): number => (world ? world.groundAt(x, z, 'street') : player.position.y);
    let near = -1, nearD = REACH;
    for (const r of robots) {
      if (!r.active || needsRespawn(r.x, r.z, px, pz)) {
        const node = pickRespawnNode(graph, px, pz, rand, { taken: robots.filter((o) => o !== r && o.active) });
        if (node < 0 || !placeRobot(r, graph, node, rand)) continue;
      }
      stepRobot(r, graph, dt, px, pz, groundAt, rand, events);
      chimeCd[r.index] = Math.max(0, chimeCd[r.index] - dt);
      if (events.startedWaiting) {
        yields++;
        if (chimeCd[r.index] <= 0 && Math.hypot(r.x - px, r.z - pz) < 6) { sounds.chime(); chimeCd[r.index] = CHIME_COOLDOWN; }
      }
      if (riding && r.stun <= 0) {
        const hit = bumpCheck(r.x, r.z, px, pz, pvx, pvz);
        if (hit) {
          bumpRobot(r, hit);
          bumps++;
          sounds.beep();
          dust.puff(r.x, r.y + 0.1, r.z, 6, 1.2);
        }
      }
      const d = Math.hypot(r.x - px, r.z - pz);
      if (d < nearD) { nearD = d; near = r.index; }
    }
    fleet.sync(robots, time);
    dust.update(dt);

    // one E prompt for the nearest robot that follows it as it rolls. Re-adding the interactable every frame would
    // flicker the prompt (add() drops the focus), so its position is updated in place and it is only re-registered
    // once the robot left the spatial cell it was filed under by a few metres (InteractionSystem searches the
    // neighbouring cells, so the moved item is still found until then).
    if (near < 0) clearFocus();
    else {
      const r = robots[near];
      if (!focus || focus.robot !== near || Math.hypot(focus.x - r.x, focus.z - r.z) > 6) {
        focus = { robot: near, x: r.x, z: r.z, item: {
          id: FOCUS_ID, kind: 'starship', owner: OWNER, x: r.x, z: r.z, radius: REACH,
          prompt: `Read Starship ${starshipLabel(near)} delivery manifest`, data: { robot: near },
        } };
        game.interactions.add(focus.item);
      } else { focus.item.x = r.x; focus.item.z = r.z; }
    }
  });

  const round = (v: number): number => Math.round(v * 100) / 100;
  ctx.testApi.starship = {
    stats: () => ({ built: !!fleet, robots: robots.length, active: robots.filter((r) => r.active).length, waiting: robots.filter((r) => r.waiting).length, bumps, yields, chimes: sounds.played, manifests: manifests?.length ?? 0 }),
    robots: () => robots.map((r) => ({ index: r.index, active: r.active, x: round(r.x), y: round(r.y), z: round(r.z), yaw: round(r.yaw), speed: round(r.speed), waiting: r.waiting, stun: round(r.stun) })),
    manifests: () => (manifests ?? []).map((m) => m.text),
    /** TEST ONLY: move robot i onto the walk-graph node nearest (x, z). */
    placeNear: (i: number, x: number, z: number) => {
      const graph = ambientService(ctx)?.life(ZONE)?.walk.graph, r = robots[i];
      if (!graph || !r) return false;
      const node = graph.nearest(x, z, 30);
      return node >= 0 && placeRobot(r, graph, node, rand);
    },
  };
}
