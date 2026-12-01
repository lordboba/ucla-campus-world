// Feature wiring: the OPT-IN quests (client/src/quests on top of shared/quests.ts).
// Free roam stays the default: until the player opens the board (HUD button "Quests" / key J / an in-world
// quest board) nothing is shown, tracked or sent. Every run can be dropped instantly; rewards are cosmetic.
//
// All quest logic lives in the module; this file only connects it to the game:
//   - data: questDataFromFiles() from the loaded world files (zones ucla / rosebowl / jrs, classrooms, dorms, facts,
//     pois, tunnels) + Rose Bowl seat sections and goal posts from the stadium model + ctx.services 'landmarks'
//     + dorm room numbers from ctx.services 'dorms'. Services are looked up lazily; the data is rebuilt when a
//     zone / landmark arrives later, and a quest the data cannot generate says why on its card.
//   - events: scene / zone changes, building + classroom + dorm-room entries (polled from LocalState), ~4 Hz
//     position with height above ground, interactions / plaques, Rose Bowl sections, tunnel + Almanac stamps.
//   - effects: toasts, the waypoint through the BASE guidance (Waypoint.quest; indoor guidance works), beacon /
//     checkpoint rings / carried item / move-in cart / field-goal ball in the world, cosmetics on avatars
//     (title tag, hat, trail; PlayerState.cos so others see them; line colour for the traversal feature).
//   - Class Rush: ONE implementation (game/rushMode.ts: banner, waypoint, claim, offline rounds). The board
//     card, the menu button and key R all flip the same opt-in; the server only sends rounds to opted-in players
//     (rush:state), which is replayed to the base mode as 'net:game'.
//   - multiplayer: Bruin Bear Tag / Hide and Seek lobbies from the board; the tag and "found" claims are made
//     here (who is in reach is only known to the game).
//   - in-world quest boards (Bruin Plaza, the Hill, Court of Sciences, Rose Bowl) open the same panel.
//   - window.__game.quests test helpers (see the bottom of this file).
// Other features use ctx.services 'quests' through questsService(ctx).

import * as THREE from 'three';
import {
  currentObjective, generateSwingTrial, getQuestDef, getReward, QUEST_DEFS, questDataFromFiles, resolveLandmarks, roofHeightAt, solveKick,
  STAMP_CATEGORY_REWARD, STAMP_MILESTONES,
} from '../../../../shared/quests.ts';
import { importanceCtx } from '../../data/importance.ts';
import type {
  ActivityId, CosmeticSlot, LandmarkRef, QuestData, QuestEvent, QuestId, QuestInstance, QuestObjective, QuestPlace,
  QuestPlan, QuestTarget, S2CQuest, SeatSection, StampCategory,
} from '../../../../shared/quests.ts';
import type { ClassroomFile, XZ, Zone, ZoneId } from '../../../../shared/types.ts';
import type { BusTravel } from '../../bus/travel.ts';
import type { Waypoint } from '../../core/events.ts';
import { loadFactsData } from '../../facts/index.ts';
import { applyWaypoint } from '../../game/host.ts';
import { isTyping } from '../../player/input.ts';
import {
  attachCarriedItem, connectQuestEvents, createCarriedItem, createCheckpointRing, createObjectiveBeacon, createQuestBoardProp,
  QUEST_BOARD_INTERACT, QUEST_SAVE_KEY, QuestManager, QuestUi, sampleTrajectory,
} from '../../quests/index.ts';
import type { LayoutRect } from '../../quests/ui/trackerLayout.ts';
import type { TrackerSurroundings } from '../../quests/ui/questUi.ts';
import type { BoardActivityCard, CheckpointRing, ObjectiveBeacon, QuestManagerState, QuestProp, QuestWaypoint } from '../../quests/index.ts';
import { CosmeticsLayer, lineColorOf } from '../../quests/world/cosmetics.ts';
import { createCartProp, createKickStage, footTrialPlan, QUEST_CART_INTERACT, swingTrialPlan } from '../../quests/world/extras.ts';
import type { KickStage } from '../../quests/world/extras.ts';
import { FIELD_LEN, prepareStadiumZone, ROWS, rowHeight, rowT, SEAT_END, SEGMENTS, StadiumModel } from '../../rosebowl/index.ts';
import type { RoseBowlHandle } from '../../rosebowl/index.ts';
import type { RoseBowlExtras } from './landmarks.ts';
import { addHudButton } from '../../ui/hudButtons.ts';
import { loadZone } from '../../world/loader.ts';
import { makeTextSprite } from '../../world/textSprite.ts';
import { TAG_H, TAG_Y } from '../../net/remotePlayers.ts';
import type { AppContext } from '../context.ts';
import { dormsService } from './dorms.ts';
import { factsService } from './facts.ts';
import { discoverQuietly, infoCard, landmarkList } from './interiorsPlus.ts';
import { TUNNELS_INTERIOR, tunnelsService } from './tunnels.ts';

const OWNER = 'quests';            // in-world boards
const OBJ_OWNER = 'quests:obj';    // interactables of the current objective (plaque, cart, kicking tee)
/** Quest labels on other players: the title is a smaller line under the name (name tag: net/remotePlayers.ts). */
const TITLE_ACCENT = '#ffd100';    // quests/world/cosmetics.ts makes titles with this accent, role badges in red
const TITLE_H = 0.26, TITLE_LIFT = 0.3;
interface PlateLabel { sprite: THREE.Object3D; aspect: number; title: boolean }
const plateLabels = new Set<PlateLabel>();
const KNOWN_ZONES: readonly ZoneId[] = ['ucla', 'rosebowl', 'jrs'];
const SECTION_SEGMENTS = 8;        // rosebowl/model.ts describe(): "Section N" = 8 segments
const GOAL_POSTS = { width: 5.64, crossbarHeight: 3.05, uprightHeight: 9.2 } as const; // rosebowl/build.ts gooseneck posts

/** Where the in-world quest boards stand (nearest clear ground to the anchor). */
const BOARD_SITES: readonly { id: string; zone: ZoneId; anchor: XZ; label: string }[] = [
  { id: 'bruin-plaza', zone: 'ucla', anchor: [-80, -10], label: 'Bruin Plaza' },
  { id: 'the-hill', zone: 'ucla', anchor: [-566, 22], label: 'De Neve Plaza, the Hill' },
  { id: 'court-of-sciences', zone: 'ucla', anchor: [168, 268], label: 'Court of Sciences' },
  { id: 'rose-bowl', zone: 'rosebowl', anchor: [9, 152], label: 'Rose Bowl shuttle stop' },
];

/** What other features get from ctx.services.get('quests'). */
export interface QuestsService {
  readonly manager: QuestManager;
  readonly ui: QuestUi;
  /** Hex colour of the local player's equipped grapple-line cosmetic, or null (traversal: default line). */
  lineColor(): string | null;
  /** Same for a remote player's PlayerState.cos. */
  lineColorOf(cos: readonly string[] | undefined | null): string | null;
  /** True while a time trial is the current objective (traversal may emit bus 'traversal:checkpoint' { index }). */
  trialRings(): { index: number; rings: { x: number; y: number; z: number; radius: number }[] } | null;
  openBoard(): void;
  /**
   * The time-trial objective the Swing Time Trials quest would run for `seed` (hoops with the traversal feature,
   * a foot course without it), or null when the data cannot generate one. The minigames feature builds its
   * ghost-race courses from this, so quest and minigame share one course generator.
   */
  trialObjective(seed: number): Extract<QuestObjective, { kind: 'time-trial' }> | null;
  /** Rose Bowl kicking geometry (goal-line centre, kick direction, kicker's right), null until the stadium is known. */
  kickGeometry(): { goal: XZ; dir: XZ; right: XZ; spot: XZ } | null;
}
/** What the quest board / the Game Day kick ask of the minigames feature (ctx.services 'minigames'; looked up lazily). */
interface MinigamesForQuests { boardCards?(): BoardActivityCard[]; questKick?(): boolean }
export const questsService = (ctx: AppContext): QuestsService | undefined => ctx.services.get('quests') as QuestsService | undefined;

const r1 = (v: number): number => Math.round(v * 10) / 10 + 0;

/** Rose Bowl seat sections from the stadium model: ids "1".."24" exactly as StadiumModel.describe() names them. */
function stadiumSections(zone: Zone): { model: StadiumModel; sections: SeatSection[] } | null {
  const prep = prepareStadiumZone(zone);
  if (!prep) return null;
  const model = new StadiumModel(prep.frame);
  const sections: SeatSection[] = [];
  const row = 14, t = rowT(row) + (SEAT_END / ROWS) * 0.5;
  for (let n = 0; n < SEGMENTS / SECTION_SEGMENTS; n++) {
    const p = model.point(t, StadiumModel.centrePhi(n * SECTION_SEGMENTS + 2)); // segment 2 of 8: plain seats (aisles sit at 4, tunnels at 0)
    sections.push({ id: String(n + 1), label: `Section ${n + 1}`, pos: [r1(p[0]), r1(p[1])], y: r1(rowHeight(row)), radius: 8 });
  }
  return { model, sections };
}

/**
 * Steam Tunnel Survey: the sheet lists its markers as a walkable chain (nearest first from where the player is),
 * so the waypoint - always the first unstamped marker - never sends them across campus and back. The starred
 * marker stays the starred one. Pure: returns a new plan.
 */
function nearestFirst(plan: QuestPlan, from: XZ): QuestPlan {
  return {
    ...plan,
    objectives: plan.objectives.map((o) => {
      if (o.kind !== 'tunnel-stamps') return o;
      const left = o.stampIds.slice(), order: string[] = [];
      let at = from;
      while (left.length) {
        let best = 0, bd = Infinity;
        left.forEach((id, i) => { const p = o.places[id]?.pos; const d = p ? Math.hypot(p[0] - at[0], p[1] - at[1]) : 1e9; if (d < bd) { bd = d; best = i; } });
        const id = left.splice(best, 1)[0]!;
        order.push(id);
        at = o.places[id]?.pos ?? at;
      }
      return { ...o, stampIds: order };
    }),
  };
}

/** Nearest spot to `anchor` that is not under / next to a roof (spiral search); the anchor itself when nothing is found. */
function clearSpot(zone: Zone, anchor: XZ, margin = 3): XZ {
  const ok = (p: XZ): boolean => roofHeightAt(zone, p, margin) === 0;
  if (ok(anchor)) return anchor;
  for (let r = 4; r <= 60; r += 4) for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2, p: XZ = [r1(anchor[0] + Math.sin(a) * r), r1(anchor[1] + Math.cos(a) * r)];
    if (ok(p)) return p;
  }
  return anchor;
}

export async function register(ctx: AppContext): Promise<void> {
  const { game, campus, interiors, gameplay } = ctx;
  const s = game.state;
  const travel = ctx.services.get('travel') as BusTravel | undefined;
  const roseBowl = ctx.services.get('rosebowl') as RoseBowlHandle | undefined;
  const exteriorActive = (): boolean => { const ext = game.exterior(); return !!ext && game.scenes.current === ext; };
  const terrainAt = (zone: ZoneId, x: number, z: number): number => { try { return ctx.world(zone).terrainAt(x, z); } catch { return 0; } };
  const groundAt = (zone: ZoneId, x: number, z: number): number => { try { return ctx.world(zone).groundAt(x, z, Infinity); } catch { return 0; } };

  // ------------------------------------------------------------------ data
  const files = await loadFactsData('world/'); // HTTP-cached: the facts feature fetched the same files
  const classrooms: ClassroomFile = files.classrooms ?? ({ generatedAt: '', sources: [], classrooms: campus.classrooms } as unknown as ClassroomFile);
  const zones = new Map<ZoneId, Zone>();
  zones.set('ucla', game.zoneData('ucla') ?? campus.zone);
  for (const id of KNOWN_ZONES) {
    if (zones.has(id)) continue;
    const z = game.zoneData(id) ?? (await loadZone(id).then((l) => (l.fixture ? undefined : l.zone), () => undefined));
    if (z) zones.set(id, z);
  }
  let stadium: ReturnType<typeof stadiumSections> = null;
  let dataKey = '';
  const dataSignature = (): string => [
    [...zones.keys()].join(','), landmarkList(ctx).map((l) => l.id).join(','), dormsService(ctx) ? 'd' : '', ctx.services.has('traversal') ? 't' : '',
  ].join('|');
  const buildData = (): QuestData => {
    dataKey = dataSignature();
    const rb = zones.get('rosebowl') ?? null;
    stadium = rb ? stadiumSections(rb) : null;
    const base = { ucla: zones.get('ucla')!, rosebowl: rb, jrs: zones.get('jrs') ?? null, classrooms, dorms: files.dorms, facts: files.facts, pois: files.pois, tunnels: files.tunnels };
    // landmark models / rooms registered by other features override the built-in matching (exact plaque positions);
    // what the built-in rule knew (roof height, building, POI) is kept when the entry does not say
    const builtIn = resolveLandmarks(questDataFromFiles(base));
    const landmarks: LandmarkRef[] = [];
    for (const l of landmarkList(ctx)) {
      if (!l || typeof l.id !== 'string' || !Array.isArray(l.pos) || !zones.has(l.zone)) continue;
      const known = builtIn.get(l.id);
      const ref: LandmarkRef = { ...(known ?? {}), id: l.id, name: known?.name ?? l.name, zone: l.zone, pos: [l.pos[0], l.pos[1]] };
      if (l.buildingId !== undefined) ref.buildingId = l.buildingId;
      if (l.poiId !== undefined) ref.poiId = l.poiId;
      if (l.classroomId !== undefined) ref.classroomId = l.classroomId;
      landmarks.push(ref);
    }
    const qd = questDataFromFiles({ ...base, ...(stadium ? { seatSections: stadium.sections, goalPosts: GOAL_POSTS } : {}), landmarks });
    qd.importance = importanceCtx(); // THE ENTERABLE RULE as installed (data/importance.ts): same doors, same building stamps
    return qd;
  };
  let data = buildData();

  /** The spot on the Rose Bowl field the kicking contest is held at (30 m in front of the +goal). */
  const kickGeometry = (): { goal: XZ; dir: XZ; right: XZ; spot: XZ } | null => {
    if (!stadium) return null;
    const f = stadium.model.f, half = FIELD_LEN / 2;
    const dir: XZ = [f.lx, f.lz], right: XZ = [-f.lz, f.lx], goal: XZ = [f.cx + f.lx * half, f.cz + f.lz * half];
    return { goal, dir, right, spot: [r1(goal[0] - dir[0] * 30), r1(goal[1] - dir[1] * 30)] };
  };
  const nearestStop = (zoneId: ZoneId, from: XZ): QuestPlace | undefined => {
    const stops = zones.get(zoneId)?.busStops ?? [];
    let best: (typeof stops)[number] | undefined, bd = Infinity;
    for (const st of stops) { const d = Math.hypot(st.pos[0] - from[0], st.pos[1] - from[1]); if (d < bd) { bd = d; best = st; } }
    return best ? { zone: zoneId, pos: [r1(best.pos[0]), r1(best.pos[1])], radius: 10, label: `Bus stop: ${best.name}` } : undefined;
  };

  // ------------------------------------------------------------------ manager + UI
  let ui: QuestUi | null = null;
  let ready = false;
  let questWp: { wp: QuestWaypoint; place: QuestPlace } | null = null;
  let wpDirty = false;
  let carried: { prop: QuestProp; detach: () => void } | null = null;
  const toast = (text: string, ms = 3200): void => game.bus.emit('ui:toast', { text, ms });

  const manager = new QuestManager({
    data,
    rushTracker: false, // game/rushMode.ts presents Class Rush (banner, waypoint, claim, offline rounds)
    genOptions: () => {
      const here: XZ | undefined = s.zone === 'ucla' && !s.interior ? [s.pos[0], s.pos[2]] : undefined;
      const kick = kickGeometry();
      const bus = nearestStop('ucla', here ?? zones.get('ucla')!.spawn);
      return {
        // clocks: the generators budget the avatar's WALK (5 m/s; it runs at 10.5). 2.2x the straight line never rang
        // a bell; 1.7x / 1.4x is comfortable at a steady walk and makes the "on time" / "time to spare" cosmetics a jog
        firstDay: { generosity: 1.7, ...(here ? { startPos: here } : {}) },
        delivery: { generosity: 1.4 },
        moveIn: { roomNumbers: (d) => dormsService(ctx)?.roomNumbers(d) ?? [] },
        gameDay: {
          ...(bus ? { busStopPlace: bus } : {}),
          ...(kick ? { kickSpot: { zone: 'rosebowl' as const, pos: kick.spot, radius: 9, label: 'Kicking tee on the field' } } : {}),
        },
        tour: { busLegs: true },
      };
    },
    // without the traversal feature the Swing Time Trial is run on foot: rings on open ground, medals for running
    transformPlan: (plan: QuestPlan) => {
      // ... with it: hoops over open ground at swing height, medal times from measured swing speeds (swingTrialPlan)
      if (plan.questId === 'swing-trials') return ctx.services.has('traversal') ? swingTrialPlan(plan, zones.get('ucla')!) : footTrialPlan(plan, zones.get('ucla')!);
      if (plan.questId === 'tunnel-survey') return nearestFirst(plan, s.zone === 'ucla' ? [s.pos[0], s.pos[2]] : zones.get('ucla')!.spawn);
      return plan;
    },
    host: {
      toast: (text, o) => { if (o?.action && ui) ui.toast(text, o); else toast(text, o?.ms ?? 3400); },
      // applied after the manager has published its new state (the subscriber below): the guidance needs the objective
      setWaypoint: (wp, place) => { questWp = wp && place ? { wp, place } : null; wpDirty = true; },
      giveReward: (reward, fresh) => {
        // a first cosmetic of a kind is put on right away, so a reward is something you SEE (wardrobe: change / take off)
        if (fresh && manager.getState().equipped[reward.slot] === undefined) queueMicrotask(() => { if (manager.getState().equipped[reward.slot] === undefined) manager.equip(reward.id); });
      },
      carry: {
        attach: (item, count) => {
          dropCarried();
          const prop = createCarriedItem(item.id, count);
          carried = { prop, detach: attachCarriedItem(game.player.avatar.group, prop) };
        },
        detach: () => dropCarried(),
      },
      applyCosmetics: (equipped) => { applyEquipped(Object.values(equipped).filter((v): v is string => typeof v === 'string')); },
      send: (msg) => { game.net.send(msg); },
      claimRush: (classroomId) => { game.net.claim(classroomId); },
      onKick: (kick) => { kickStage?.fly(sampleTrajectory(kick.flight, 40), Math.max(0.6, kick.flight.flightTime), kick.outcome === 'good'); kickFlewAt = performance.now(); kickFlightMs = kick.flight.flightTime * 1000; },
    },
  });
  function dropCarried(): void { if (carried) { carried.detach(); carried.prop.dispose(); carried = null; } }
  function applyEquipped(ids: string[]): void {
    if (ids.length) s.cos = ids.slice(0, 5); else delete s.cos;
    // grapple-line colour: the traversal feature may read questsService(ctx).lineColor(), or expose setLineColor()
    try { (ctx.services.get('traversal') as { setLineColor?(c: string | null): void } | undefined)?.setLineColor?.(lineColorOf(ids)); } catch { /* optional hook */ }
  }

  // The tracker never covers the HUD it shares the screen with (quests/ui/trackerLayout.ts picks the spot): the
  // location line + Menu / Activities, minimap, guide bar / rush banner, the indoor header, the interaction prompt,
  // the intro chip and - on touch - the joystick and every button. It is taken away while a panel / the map / a
  // radial wheel is open (they are full-screen or centred; the tracker used to draw over the map).
  const TRACKER_AVOID = '#hud-info, .hud-buttons > *, #touch-activities, .minimap, #guide-bar, .gp-rush, .int-chip, #prompt, .touch-stick, .touch-buttons, .touch-swing, #touch-bear, #touch-dash, .ucw-intro-chip, .ucw-tip, #trav-combo, .mg-hud';
  function trackerSurroundings(): TrackerSurroundings {
    const root = game.ui.root, obstacles: LayoutRect[] = [];
    // (the quest UI's own panels - board, lobby, viewer - are modal layers over the tracker: it stays where it is under them)
    const hidden = (!game.input.enabled && !ui?.isOpen) || !!document.querySelector('.so-wheel.so-open');
    if (hidden) return { hidden, left: 12, startTop: 0, obstacles };
    let hudBottom = 0, stickRight = 0;
    for (const el of root.querySelectorAll<HTMLElement>(TRACKER_AVOID)) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      obstacles.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      if (el.id === 'hud-info' || el.id === 'touch-activities' || el.parentElement?.classList.contains('hud-buttons')) hudBottom = Math.max(hudBottom, r.bottom);
      if (el.classList.contains('touch-stick')) stickRight = r.right;
    }
    // desktop keeps its place under the HUD's left column; touch layouts start right under Menu / Activities
    return { hidden, left: 12, startTop: Math.max(hudBottom + 6, game.ui.touch ? 0 : 148), columns: stickRight > 0 ? [Math.round(stickRight + 12)] : [], obstacles };
  }

  // (declared before the UI is built: with a run restored from the save the constructor already draws the tracker,
  // which asks guide.hidden() — a later `let` was still in its dead zone and the whole feature failed to register)
  let guideDismissed = false, clearingOwn = false;
  ui = new QuestUi({
    root: game.ui.root, manager,
    bindKeys: false, // J is bound below so the board respects the game's input blocking / start screen
    onOpenChange: (open) => { game.blockInput('quests', open); if (open) game.input.releaseLock(); },
    trackerLayout: trackerSurroundings,
    // the guide's "x" hides the quest's guidance: the tracker brings it back ("Show guide")
    guide: { hidden: () => guideDismissed && !s.waypoint && !!questTarget(), show: () => { guideDismissed = false; applyQuestWaypoint(); } },
    extras: () => { const t = factsService(ctx)?.totals().all; return t ? { stamps: { collected: t.have, total: t.total } } : {}; },
    onOpenStampBook: () => factsService(ctx)?.openAlmanac(),
    // one wardrobe: the social feature's look editor (colours, outfit, hats) is reached from here too
    onOpenLook: () => (ctx.services.get('social') as { openLook?: () => void } | undefined)?.openLook?.(),
    // minigames (app/features/minigames.ts registers later; looked up when the board is drawn): the "Activities" section,
    // and ONE kick implementation - the Game Day kicks are presented by the Rose Bowl Field Goal minigame when it is there
    activities: () => { try { return (ctx.services.get('minigames') as MinigamesForQuests | undefined)?.boardCards?.() ?? []; } catch { return []; } },
    onOpenKick: () => { try { return (ctx.services.get('minigames') as MinigamesForQuests | undefined)?.questKick?.() === true; } catch { return false; } },
  });
  const view = ui;

  // ------------------------------------------------------------------ waypoint through the base guidance
  let lastWp: Waypoint | null = s.waypoint;
  /**
   * The quest's current target. "Find your seats" is planned on the stand-in bowl (before the Rose Bowl is ever loaded);
   * once the stadium is installed the waypoint / beacon stand on a real seat of the same section of the INSTALLED
   * stadium (ctx.services 'rosebowl' sections(): a walkable row of the model), at the height of that row.
   */
  function questTarget(): typeof questWp {
    if (!questWp) return null;
    const obj = objectiveOf(manager.getState());
    if (obj?.kind !== 'reach-seat-section') return questWp;
    let seat: { id: string; pos: XZ } | undefined;
    try { seat = (roseBowl as Partial<RoseBowlExtras> | undefined)?.sections?.().find((x) => x.id === obj.sectionId); } catch { /* stadium not installed */ }
    if (!seat) return questWp;
    const { y: _planned, ...place } = questWp.place; // no planned height: the beacon stands on the row itself (groundAt)
    const pos: XZ = [r1(seat.pos[0]), r1(seat.pos[1])];
    return { wp: { ...questWp.wp, x: pos[0], z: pos[1] }, place: { ...place, pos } };
  }
  /** The player dismissed the quest's guidance; `clearingOwn`: the quest itself is taking its waypoint down. */
  function applyQuestWaypoint(): void {
    const target = questTarget();
    if (!target) { if (s.waypoint?.quest) { clearingOwn = true; try { applyWaypoint(game, null); } finally { clearingOwn = false; } } guideDismissed = false; return; }
    const { wp, place } = target;
    let w: Waypoint = { ...wp, quest: true };
    const obj = objectiveOf(manager.getState());
    if (wp.classroomId) {
      // nearest entrance + the generated floor of the room, like a directory pick (indoor guidance follows it)
      const g = gameplay.guidance.waypointFor(wp.classroomId);
      if (g) w = { ...g, label: wp.label, quest: true };
    } else if (obj?.kind === 'read-plaque') {
      const room = landmarkRoom(obj.landmarkId);
      const g = room ? gameplay.guidance.waypointFor(room) : null;
      if (g) w = { ...g, label: wp.label, quest: true };
    } else if (obj?.kind === 'tunnel-stamps' && s.interior !== TUNNELS_INTERIOR) {
      // above ground: lead to the nearest way down (outdoor stair / hatch / underpass portal)
      const nodes = tunnelsService(ctx)?.file.nodes ?? [];
      let best: (typeof nodes)[number] | undefined, bd = Infinity;
      for (const n of nodes) {
        if (n.kind !== 'access' || n.accessKind === 'basement-door') continue;
        const p = n.surfacePos ?? n.pos, d = Math.hypot(p[0] - place.pos[0], p[1] - place.pos[1]);
        if (d < bd) { bd = d; best = n; }
      }
      if (best) { const p = best.surfacePos ?? best.pos; w = { x: p[0], z: p[1], zone: 'ucla', label: `${place.label} — go down at ${(best.label ?? 'the tunnel entrance').replace(/^↑\s*/, '')}`, quest: true }; }
    }
    applyWaypoint(game, w);
  }
  /** Classroom key of a landmark that is a ROOM (Boelter 3420) when the game can lead the player into it. */
  function landmarkRoom(landmarkId: string): string | null {
    const id = resolveLandmarks(data).get(landmarkId)?.classroomId;
    return id !== undefined && (gameplay.guidance.extraTargets.has(id) || campus.hostOf.has(id)) ? id : null;
  }
  // underground the interior system has no plan to guide by: point straight at the marker (distance + direction;
  // the corridors are for the player to work out) and stand the base guide marker on it
  gameplay.guidance.extraGuides.push((w) => {
    if (!w.quest || s.interior !== TUNNELS_INTERIOR || !questWp || objectiveOf(manager.getState())?.kind !== 'tunnel-stamps') return null;
    const p = questWp.place, d = Math.hypot(p.pos[0] - s.pos[0], p.pos[1] - s.pos[2]);
    return { text: `Survey marker: ${p.label}`, x: p.pos[0], y: p.y ?? s.pos[1], z: p.pos[1], arrived: d < 2.5 };
  });
  // the player's own waypoint (map / directory) wins while it lasts; when it is cleared or reached the quest's returns
  game.bus.on('waypoint:changed', ({ waypoint }) => {
    const prev = lastWp;
    lastWp = waypoint;
    if (waypoint === null && questWp && prev && !prev.quest) queueMicrotask(() => { if (!s.waypoint) applyQuestWaypoint(); });
    // the player closed the QUEST's guide (the "x" on the guide bar / Clear waypoint): say where it went
    else if (waypoint === null && prev?.quest && !clearingOwn && questTarget()) {
      guideDismissed = true;
      toast(`Guide hidden — bring it back from the quest tracker (${game.ui.touch ? 'tap it, then ' : ''}Show guide)`, 3600);
    } else if (waypoint?.quest) guideDismissed = false;
  });

  const objectiveOf = (st: QuestManagerState): QuestObjective | null => (st.solo ? currentObjective(st.solo) : st.activity ? currentObjective(st.activity) : null);

  // ------------------------------------------------------------------ world props of the current objective
  const clock = (): number => performance.now() / 1000;
  let beacon: { prop: ObjectiveBeacon; radius: number; short: boolean } | null = null;
  const rings = new Map<number, CheckpointRing>();
  let ringsKey = '';
  let cart: { prop: QuestProp; x: number; z: number } | null = null;
  let kickStage: KickStage | null = null;
  let kickPlaced = -1, kickFlewAt = -Infinity, kickFlightMs = 0;
  let kickCam: { dist: number; pitch: number } | null = null;
  let plaqueAt: { id: string; x: number; z: number } | null = null;
  let propsKey = '';

  const sceneOf = (): THREE.Scene | null => game.scenes.current?.scene ?? null;
  const dropBeacon = (): void => { beacon?.prop.dispose(); beacon = null; };
  const dropRings = (): void => { for (const r of rings.values()) r.dispose(); rings.clear(); ringsKey = ''; };
  const dropCart = (): void => { if (cart) { cart.prop.object.removeFromParent(); cart.prop.dispose(); cart = null; } };
  const dropKick = (): void => {
    if (kickStage) { kickStage.object.removeFromParent(); kickStage.dispose(); kickStage = null; }
    kickPlaced = -1;
    view.el.classList.remove('qs-kick3d');
    if (kickCam) { game.player.camDist = kickCam.dist; game.player.camPitch = kickCam.pitch; kickCam = null; }
  };

  /** (Re)build beacon, rings, cart, plaque / tee interactables for the current objective and scene. */
  function syncProps(): void {
    const st = manager.getState();
    const obj = objectiveOf(st), inst = st.solo ?? st.activity;
    const scene = sceneOf(), ext = exteriorActive(), zone = s.zone;
    game.interactions.removeByOwner(OBJ_OWNER);
    plaqueAt = null;

    // ---- beacon at the waypoint place (outdoors in its zone; a short one at tunnel markers underground)
    const place = questTarget()?.place ?? null;
    const underground = s.interior === TUNNELS_INTERIOR && obj?.kind === 'tunnel-stamps';
    if (place && scene && place.zone === zone && (ext || underground)) {
      const radius = Math.max(2, Math.min(40, place.radius));
      if (!beacon || beacon.radius !== radius || beacon.short !== underground) {
        dropBeacon();
        beacon = { prop: createObjectiveBeacon({ radius: underground ? 1.2 : radius, height: underground ? 3 : 60, quality: ctx.quality }), radius, short: underground };
      }
      const y = underground ? place.y ?? 0 : obj?.kind === 'time-trial' || place.y === undefined ? groundAt(zone, place.pos[0], place.pos[1]) : terrainAt(zone, place.pos[0], place.pos[1]) + place.y;
      beacon.prop.object.position.set(place.pos[0], y, place.pos[1]);
      if (beacon.prop.object.parent !== scene) scene.add(beacon.prop.object);
    } else dropBeacon();

    // ---- checkpoint rings of a time trial (the next one, two ahead, one behind)
    if (obj?.kind === 'time-trial' && inst && scene && ext && obj.zone === zone) {
      const key = `${inst.startedAt}:${inst.index}`;
      if (key !== ringsKey) { dropRings(); ringsKey = key; }
      const next = inst.progress.checkpoint;
      for (const [i, r] of rings) if (i < next - 1 || i > next + 2) { r.dispose(); rings.delete(i); }
      for (let i = Math.max(0, next - 1); i <= Math.min(obj.checkpoints.length - 1, next + 2); i++) {
        const c = obj.checkpoints[i]!;
        let r = rings.get(i);
        if (!r) {
          r = createCheckpointRing(c.radius, ctx.quality);
          const to = obj.checkpoints[i + 1] ?? c, from = obj.checkpoints[i - 1] ?? c;
          r.setHeading(Math.atan2(to.pos[0] - from.pos[0], to.pos[1] - from.pos[1]));
          rings.set(i, r);
        }
        r.object.position.set(c.pos[0], terrainAt(zone, c.pos[0], c.pos[1]) + Math.max(0, c.y), c.pos[1]);
        r.setState(i < next ? 'passed' : i === next ? 'next' : 'upcoming');
        if (r.object.parent !== scene) scene.add(r.object);
      }
    } else dropRings();

    // ---- Dorm Move-In: the cart stands by the hall's door until it is taken
    if (obj?.kind === 'carry' && obj.cartAvailable === true && inst && !inst.progress.cart && scene && ext && zone === 'ucla' && obj.dropoff.place.buildingId) {
      const b = campus.buildingById.get(obj.dropoff.place.buildingId);
      const door = obj.dropoff.place.pos;
      const out: XZ = b ? [door[0] - b.centroid[0], door[1] - b.centroid[1]] : [0, 1];
      const len = Math.hypot(out[0], out[1]) || 1;
      const spot = clearSpot(zones.get('ucla')!, [r1(door[0] + (out[0] / len) * 7 - (out[1] / len) * 4), r1(door[1] + (out[1] / len) * 7 + (out[0] / len) * 4)], 1.5);
      if (!cart) cart = { prop: createCartProp(), x: spot[0], z: spot[1] };
      cart.x = spot[0]; cart.z = spot[1];
      cart.prop.object.position.set(spot[0], groundAt(zone, spot[0], spot[1]), spot[1]);
      cart.prop.object.rotation.y = Math.atan2(out[0], out[1]);
      if (cart.prop.object.parent !== scene) scene.add(cart.prop.object);
      game.interactions.add({ id: 'quest:cart', owner: OBJ_OWNER, x: spot[0], z: spot[1], ...QUEST_CART_INTERACT });
    } else dropCart();

    // ---- Landmark Tour: a plaque to read at the stop (rooms such as Boelter 3420 are "read" by walking in)
    if (obj?.kind === 'read-plaque' && ext && obj.place.zone === zone && !landmarkRoom(obj.landmarkId)) {
      const b = obj.place.buildingId ? zones.get(zone)?.buildings.find((x) => x.id === obj.place.buildingId) : undefined;
      let x = obj.place.pos[0], z = obj.place.pos[1];
      if (b) { const dx = x - b.centroid[0], dz = z - b.centroid[1], len = Math.hypot(dx, dz) || 1; x += (dx / len) * 3.5; z += (dz / len) * 3.5; }
      plaqueAt = { id: obj.landmarkId, x, z };
      game.interactions.add({ id: `plaque:${obj.landmarkId}`, kind: 'questPlaque', owner: OBJ_OWNER, x, z, radius: 6, prompt: `Read the tour plaque: ${obj.plaqueTitle}`, data: { landmarkId: obj.landmarkId } });
    }

    // ---- Game Day: the kicking tee on the field
    if (obj?.kind === 'kick-field-goal' && ext && zone === 'rosebowl') {
      const k = kickGeometry();
      if (k) game.interactions.add({ id: 'quest:kick-tee', kind: 'questKick', owner: OBJ_OWNER, x: k.spot[0], z: k.spot[1], radius: 9, prompt: 'Step up to the tee (halftime field goals)' });
    } else if (obj?.kind !== 'kick-field-goal' && performance.now() - kickFlewAt > kickFlightMs + 2500) dropKick();
  }

  /** Put the tee where the next kick is taken from, the player behind it, the camera down the field. */
  function stageKick(): void {
    const setup = manager.kickSetup(), k = kickGeometry(), scene = sceneOf();
    if (!setup || !k || !scene || !exteriorActive() || s.zone !== 'rosebowl') return;
    const g = setup.setup.goal;
    // the model's posts stay where they are: the tee moves so that they are `distance` ahead and `centerX` to the right
    const x = k.goal[0] - k.dir[0] * g.distance - k.right[0] * g.centerX, z = k.goal[1] - k.dir[1] * g.distance - k.right[1] * g.centerX;
    const y = (roseBowl?.stadium?.baseY ?? terrainAt('rosebowl', x, z)) + 0.02;
    if (!kickStage) kickStage = createKickStage();
    kickStage.reset();
    kickStage.object.position.set(x, y, z);
    kickStage.object.rotation.y = Math.atan2(k.dir[0], k.dir[1]);
    kickStage.object.scale.set(-1, 1, 1); // kicker frame is +x RIGHT when looking down +z; three.js has +x on the left there
    if (kickStage.object.parent !== scene) scene.add(kickStage.object);
    kickPlaced = setup.index;
    game.player.teleport(x - k.dir[0] * 1.6, z - k.dir[1] * 1.6, game.scenes.current?.collider);
    kickCam ??= { dist: game.player.camDist, pitch: game.player.camPitch };
    game.player.face(Math.atan2(-k.dir[0], -k.dir[1]));
    game.player.camPitch = 0.16; game.player.camDist = 7;
    view.el.classList.add('qs-kick3d');
  }

  // the 2D overlay docks to the side while the 3D ball is in play (wide screens; phones keep the full-screen overlay)
  const style = document.createElement('style');
  style.textContent = '@media (min-width: 701px) { .qs-root.qs-kick3d .qs-layer { background: none; backdrop-filter: none; justify-content: flex-end; align-items: center; padding: 1.5vh 1.5vw; } .qs-root.qs-kick3d .qs-panel { width: min(420px, 100%); max-height: 100%; } }';
  document.head.append(style);

  // ------------------------------------------------------------------ in-world quest boards
  const boards: Array<{ site: (typeof BOARD_SITES)[number]; prop: QuestProp; x: number; z: number; y: number; ix: number; iz: number }> = [];
  const syncBoards = (): void => {
    game.interactions.removeByOwner(OWNER);
    for (const site of BOARD_SITES) {
      const zone = zones.get(site.zone), ext = game.exterior(site.zone);
      if (!zone || !ext) continue;
      let b = boards.find((x) => x.site === site);
      if (!b) {
        const p = clearSpot(zone, site.anchor);
        const prop = createQuestBoardProp();
        // face the anchor side (people walk up from the plaza); the prop faces -z at rotation 0
        const dx = site.anchor[0] - p[0], dz = site.anchor[1] - p[1], len = Math.hypot(dx, dz);
        const fx = len > 0.5 ? dx / len : 0, fz = len > 0.5 ? dz / len : -1;
        prop.object.rotation.y = Math.atan2(-fx, -fz);
        b = { site, prop, x: p[0], z: p[1], y: 0, ix: p[0] + fx * 1.5, iz: p[1] + fz * 1.5 };
        boards.push(b);
      }
      b.y = groundAt(site.zone, b.x, b.z);
      b.prop.object.position.set(b.x, b.y, b.z);
      if (b.prop.object.parent !== ext.scene) ext.scene.add(b.prop.object);
      if (game.scenes.current === ext) game.interactions.add({ id: `questBoard:${site.id}`, owner: OWNER, x: b.ix, z: b.iz, ...QUEST_BOARD_INTERACT, prompt: 'Quest board (opt-in quests)' });
    }
  };

  // ------------------------------------------------------------------ events
  connectQuestEvents(game.bus, manager, {
    ui: view,
    legacyRush: false,
    // buildings / rooms are fed from LocalState below (dorm and special interiors have their own scene ids)
    mapScene: (id) => (id.startsWith('exterior:') && (KNOWN_ZONES as readonly string[]).includes(id.slice(9)) ? [{ t: 'entered-zone', zone: id.slice(9) as ZoneId }] : []),
  });
  game.bus.on('interact', (ev) => {
    const t = ev.target;
    if (t.owner !== OBJ_OWNER) return;
    if (t.kind === 'questCart') { ev.handled = true; } // connectQuestEvents feeds { interacted: 'cart' }; the reducer toasts
    else if (t.kind === 'questKick') { ev.handled = true; view.openKick(); }
    else if (t.kind === 'questPlaque') {
      ev.handled = true;
      const obj = objectiveOf(manager.getState());
      if (obj?.kind !== 'read-plaque') return;
      infoCard(ctx).show({
        title: obj.plaqueTitle, subtitle: 'Landmark Tour',
        body: [obj.plaqueText ?? 'A stop on the Landmark Tour. (No verified fact is on file for this plaque yet.)'],
        note: obj.factId ? 'The text is a verified fact from the Bruin Almanac.' : undefined,
      });
      if (obj.factId) discoverQuietly(ctx, [obj.factId]);
    }
  });
  // Class Rush: the server sends rounds only to opted-in players (rush:state); the base mode reads 'net:game'
  game.bus.on('quest:server', ({ msg }) => {
    const m = msg as S2CQuest;
    if (m?.t !== 'rush:state' || m.optedIn !== true || !m.game) return;
    s.game = m.game;
    game.bus.emit('net:game', { game: m.game, ...(m.event ? { event: m.event } : {}) });
  });
  game.bus.on('net:welcome', () => { manager.setServerOffset(game.net.serverNow() - Date.now()); });
  const rush = gameplay.rush;
  rush.onChange(() => { if (manager.getState().rush.optedIn !== rush.joined) manager.setRushOptIn(rush.joined); });
  const syncRush = (st: QuestManagerState): void => {
    if (!s.started || st.rush.optedIn === rush.joined) return;
    if (st.rush.optedIn) rush.join(); else rush.leave();
  };

  manager.subscribe((st) => { if (wpDirty) { wpDirty = false; applyQuestWaypoint(); } syncRush(st); syncProps(); });
  game.bus.on('scene:changed', () => { applyQuestWaypoint(); syncProps(); syncBoards(); });
  // a zone the game loads later (a dev fixture is never used) joins the quest data on the next slow tick
  game.bus.on('zone:loaded', ({ zone, fixture }) => { if (!fixture && !zones.has(zone.id)) zones.set(zone.id, zone); });
  ctx.onZone(() => { if (ready) syncBoards(); });

  // ---- Almanac stamps: quest progress (Steam Tunnel Survey) + the stamp-book cosmetics
  let factsHooked = false;
  const stampRewards = (quiet: boolean): void => {
    const totals = factsService(ctx)?.totals();
    if (!totals) return;
    const ids: string[] = [];
    for (const m of STAMP_MILESTONES) if ((totals.all?.have ?? 0) >= m.count) ids.push(m.rewardId);
    for (const [cat, id] of Object.entries(STAMP_CATEGORY_REWARD) as [StampCategory, string][]) { const t = totals[cat]; if (t && t.total > 0 && t.have >= t.total) ids.push(id); }
    for (const id of ids) {
      if (!manager.grantReward(id) || quiet) continue;
      const r = getReward(id), where = game.ui.touch ? 'Activities › Quests › Wardrobe' : 'Quests (J) › Wardrobe';
      // a title is what OTHER players read under your name: say so once, when it is earned
      toast(r?.slot === 'title' ? `New title: ${r.name} — others see it under your name · ${where}` : `New cosmetic: ${r?.name ?? id} — ${where}`, r?.slot === 'title' ? 5200 : 4200);
    }
  };
  const hookFacts = (): void => {
    const f = factsService(ctx);
    if (!f || factsHooked) return;
    factsHooked = true;
    f.onChange((c) => {
      if (c.type === 'stamp') manager.feed({ t: 'collected', stampKey: c.key });
      if (c.type !== 'fact') stampRewards(false);
    });
    stampRewards(true); // stamps collected before the quests existed: no toast storm on load
  };
  hookFacts();

  // ------------------------------------------------------------------ per frame
  const cosmetics = new CosmeticsLayer({
    trailParent: () => (game.remotes.group.parent ? game.remotes.group : null),
    makeLabel: (text, accent) => {
      const t = makeTextSprite(text, { fontPx: 26, accent, depthTest: true });
      t.sprite.scale.set(0.34 * t.aspect, 0.34, 1);
      // titles (gold) are a second, smaller line UNDER the player's name; role badges ("IT") stay above it
      const label: PlateLabel = { sprite: t.sprite, aspect: t.aspect, title: accent === TITLE_ACCENT };
      plateLabels.add(label);
      return { object: t.sprite, dispose: () => { plateLabels.delete(label); t.dispose(); } };
    },
  });
  /** Lay the quest labels out against the name tag of the remote avatar they hang on (net/remotePlayers.ts: tagK = its screen-size cap). */
  const layoutPlates = (): void => {
    for (const l of plateLabels) {
      const avatar = l.sprite.parent;
      if (!avatar || avatar === game.player.avatar.group) continue;
      const ud = avatar.userData as { tagK?: number; tagLift?: number; tagRaise?: number };
      const k = ud.tagK ?? 1, up = ud.tagRaise ?? 0;
      if (l.title) {
        ud.tagLift = TITLE_LIFT;
        l.sprite.scale.set(TITLE_H * l.aspect * k, TITLE_H * k, 1);
        l.sprite.position.y = TAG_Y + (TITLE_LIFT - TAG_H / 2 - TITLE_H / 2 - 0.02) * k + up;
      } else {
        l.sprite.scale.set(0.34 * l.aspect * k, 0.34 * k, 1);
        l.sprite.position.y = TAG_Y + ((ud.tagLift ?? 0) + TAG_H / 2 + 0.2) * k + up;
      }
    }
  };
  /** The own avatar never wears its title (two testers read it as another player / a rename): others see it. */
  let ownCosKey = '', ownCos: string[] = [];
  const ownCosmetics = (): string[] => {
    const cos = s.cos ?? [], key = cos.join('|');
    if (key !== ownCosKey) { ownCosKey = key; ownCos = cos.filter((id) => getReward(id)?.slot !== 'title'); }
    return ownCos;
  };
  const claimAt = new Map<string, number>();
  const mayClaim = (id: string, now: number, every: number): boolean => { if (now - (claimAt.get(id) ?? -Infinity) < every) return false; claimAt.set(id, now); return true; };
  let lastInterior: string | null = s.interior, lastRoom: string | null = s.room, lastDormRoom = '', lastSection = '';
  let slow = 0, mid = 0, lastView: string | null = null, itId: string | null = null;

  let simMs = 0; // simulation clock for time trials (group B, fun-fix r1): the frame steps the player is moved by
  game.addSystem((dt) => {
    simMs += Math.min(dt, 0.25) * 1000;
    const t = clock(), now = performance.now();
    const ext = s.started && !s.interior && exteriorActive()
      && (ctx.services.get('benchmark') as { running?: boolean } | undefined)?.running !== true; // the benchmark fly-through is not the player visiting places
    manager.update(ext ? { zone: s.zone, x: s.pos[0], z: s.pos[2], agl: s.pos[1] - terrainAt(s.zone, s.pos[0], s.pos[2]), sim: simMs } : null);

    // ---- where the player is -> quest events (cheap comparisons; the manager ignores them in free roam)
    if (s.interior !== lastInterior) {
      const was = lastInterior;
      lastInterior = s.interior;
      if (s.interior && s.interior !== TUNNELS_INTERIOR && !s.interior.startsWith('bus:')) manager.feed({ t: 'entered-building', buildingId: s.interior });
      if (s.interior === TUNNELS_INTERIOR || was === TUNNELS_INTERIOR) { applyQuestWaypoint(); syncProps(); }
    }
    if (s.room !== lastRoom) {
      lastRoom = s.room;
      if (s.room && !s.room.startsWith('#')) { manager.feed({ t: 'entered-room', classroomId: s.room }); manager.feedInteraction(s.room); } // landmark rooms (Boelter 3420) count as "plaque read"
    }
    if (!manager.isBusy()) { lastDormRoom = ''; lastSection = ''; }
    else {
      const alt = s.interior ? dormsService(ctx)?.current() : null;
      const dr = alt?.currentRoom();
      const dkey = alt && dr && dr.number !== undefined ? `${alt.dorm.id}:${dr.number}` : '';
      if (dkey !== lastDormRoom) { lastDormRoom = dkey; if (alt && dr && dr.number !== undefined) manager.feed({ t: 'entered-dorm-room', dormId: alt.dorm.id, room: String(dr.number) }); }
      let sec = '';
      if (ext && s.zone === 'rosebowl' && stadium) {
        const base = roseBowl?.stadium?.baseY ?? 0;
        // the INSTALLED stadium names the place (the same text as the HUD's "Section n · Row m"); the stand-in bowl only before that
        const m = /^Section (\d+)/.exec((roseBowl?.stadium?.model ?? stadium.model).describe(s.pos[0], s.pos[2], s.pos[1] - base) ?? '');
        if (m) sec = m[1]!;
      }
      if (sec !== lastSection) { lastSection = sec; if (sec) manager.feed({ t: 'reached-section', sectionId: sec }); }
    }

    // ---- props
    beacon?.prop.update(t);
    for (const r of rings.values()) r.update(t);
    carried?.prop.update(t);
    kickStage?.update(t);
    const v = view.openView;
    if (v !== lastView) {
      if (v === 'kick') stageKick();
      else if (lastView === 'kick') { view.el.classList.remove('qs-kick3d'); if (kickCam) { game.player.camDist = kickCam.dist; game.player.camPitch = kickCam.pitch; kickCam = null; } }
      lastView = v;
    }
    // next kick: tee back in place once the last ball has landed
    if (v === 'kick' && kickStage && now - kickFlewAt > kickFlightMs + 900) { const k = manager.kickSetup(); if (k && k.index !== kickPlaced) stageKick(); }
    // the contest is over (the overlay normally closes itself after the last verdict): never leave it up
    if (v === 'kick' && !manager.kickSetup() && now - kickFlewAt > kickFlightMs + 2600) view.closeAll();

    // ---- multiplayer claims + cosmetics on avatars (10 Hz for the claims)
    mid += dt;
    const lobby = manager.getState().lobby, me = s.playerId;
    if (mid >= 0.1) {
      mid = 0;
      itId = lobby.tag?.phase === 'playing' ? lobby.tag.itId : null;
      const serverNow = game.net.serverNow();
      if (me && lobby.tag?.phase === 'playing' && itId === me && serverNow >= lobby.tag.itFrozenUntil + 80 && !s.interior) {
        const reach = lobby.tag.config.tagRadius, tag = lobby.tag;
        game.remotes.forEach((id, st, avatar, visible) => {
          if (!visible || st.interior) return;
          const pl = tag.players.find((p) => p.id === id);
          if (!pl || pl.safeUntil > serverNow) return;
          const p = avatar.position;
          if (Math.hypot(p.x - s.pos[0], p.y - s.pos[1], p.z - s.pos[2]) <= reach && mayClaim(id, now, 450)) manager.claimTag(id);
        });
      }
      if (me && lobby.hs?.phase === 'seeking' && lobby.hs.seekerId === me && s.room && s.interior === lobby.hs.config.buildingId) {
        const hs = lobby.hs;
        game.remotes.forEach((id, st) => {
          const pl = hs.players.find((p) => p.id === id);
          // an unfound hider is only in our snapshot while we stand in their classroom (server/src/quests redactSnap)
          if (pl && pl.role === 'hider' && !pl.found && st.room === s.room && st.interior === s.interior && mayClaim(id, now, 700)) manager.claimFound(id);
        });
      }
    }
    cosmetics.apply('me', game.player.avatar.group, ownCosmetics(), true, dt, itId !== null && itId === me ? 'IT' : null, 2.3);
    // indoors the camera is pulled in behind the head: our own title would fill the screen
    if (cosmetics.has('me')) { const a = game.player.avatar.group.position, c = game.camera.position; cosmetics.setLabelsVisible('me', Math.hypot(c.x - a.x, c.y - a.y - 2.3, c.z - a.z) > 2.4); }
    game.remotes.forEach((id, st, avatar, visible) => { if (st.cos || itId === id || cosmetics.has(id)) cosmetics.apply(id, avatar, st.cos, visible, dt, itId === id ? 'IT' : null); });
    cosmetics.sweep();
    layoutPlates();

    // ---- slow: late services / zones / terrain, exterior rebuilds
    slow += dt;
    if (slow < 0.6) return;
    slow = 0;
    hookFacts();
    if (dataSignature() !== dataKey) { data = buildData(); manager.setData(data); applyQuestWaypoint(); }
    const key = `${game.scenes.current?.id ?? ''}|${ctx.quality}|${boards.map((b) => `${b.prop.object.parent ? 1 : 0}${Math.round(groundAt(b.site.zone, b.x, b.z) * 10)}`).join(',')}|${zones.size}`;
    if (key !== propsKey) { propsKey = key; syncBoards(); syncProps(); }
  });

  // ------------------------------------------------------------------ HUD button + keys (hidden until Play)
  const button = view.createHudButton();
  button.id = 'quests-toggle';
  if (!addHudButton(button, { narrow: 'more', root: game.ui.root })) game.ui.root.append(button);
  button.addEventListener('click', (e) => { if (!s.started) e.stopImmediatePropagation(); }, true);
  const showUi = (): void => { view.el.style.display = ''; button.style.display = ''; syncRush(manager.getState()); };
  if (s.started) showUi(); else { view.el.style.display = 'none'; button.style.display = 'none'; game.bus.once('game:started', showUi); }
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyJ' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || !s.started) return;
    if (view.openView === 'board') { e.preventDefault(); view.closeAll(); }
    else if (!view.isOpen && game.input.enabled) { e.preventDefault(); view.openBoard(); } // not over the menu / map / chat
  });

  // ---- friends: a lobby somebody in this zone opened is announced once (the lobby list is only sent on request, so it
  // is asked for every 12 s while the player is free), and the social tools are named once when a player is first near
  const seenLobbies = new Set<string>();
  let lobbyPoll = 8, lobbyToastAt = -Infinity, nearHintDone = false;
  try { nearHintDone = localStorage.getItem('ucw.hint.friends') === '1'; } catch { /* private mode */ }
  manager.subscribe((st) => {
    for (const l of st.lobby.lobbies) {
      if (seenLobbies.has(l.id)) continue;
      seenLobbies.add(l.id);
      if (l.phase !== 'lobby' || l.hostId === s.playerId || st.lobby.lobby || l.playerIds.length >= l.maxPlayers) continue;
      const host = game.remotes.states().find((p) => p.id === l.hostId);
      if (!host || host.zone !== s.zone || performance.now() - lobbyToastAt < 15000) continue;
      lobbyToastAt = performance.now();
      toast(`${host.name} opened a ${getQuestDef(l.activity)?.title ?? 'game'} lobby — ${game.ui.touch ? 'Activities › Quests' : 'J'} to join`, 6000);
    }
  });
  game.addSystem((dt) => {
    if (!s.started) return;
    lobbyPoll += dt;
    if (lobbyPoll >= 12) {
      lobbyPoll = 0;
      const st = manager.getState();
      if (st.online && !st.lobby.lobby && !view.isOpen && game.remotes.count > 0) manager.refreshLobbies();
      if (!nearHintDone && !s.interior && game.input.enabled) {
        let near = false;
        game.remotes.forEach((_id, _st, avatar, visible) => { if (visible && Math.hypot(avatar.position.x - s.pos[0], avatar.position.z - s.pos[2]) < 15) near = true; });
        if (near) {
          nearHintDone = true;
          try { localStorage.setItem('ucw.hint.friends', '1'); } catch { /* private mode */ }
          toast(game.ui.touch ? 'Someone is nearby: Activities › Emote or Social (quick chat, ping, Meet up)' : 'Someone is nearby: T emote · V quick chat · X ping · Menu › People to meet up', 7000);
        }
      }
    }
  });

  ready = true;
  applyEquipped(Object.values(manager.getState().equipped).filter((x): x is string => typeof x === 'string'));
  applyQuestWaypoint();
  syncBoards();
  syncProps();

  // ------------------------------------------------------------------ service
  const service: QuestsService = {
    manager, ui: view,
    lineColor: () => lineColorOf(s.cos),
    lineColorOf,
    trialRings: () => {
      const st = manager.getState(), obj = st.solo ? currentObjective(st.solo) : null;
      if (!st.solo || obj?.kind !== 'time-trial') return null;
      return { index: st.solo.progress.checkpoint, rings: obj.checkpoints.map((c) => ({ x: c.pos[0], y: terrainAt(obj.zone, c.pos[0], c.pos[1]) + Math.max(0, c.y), z: c.pos[1], radius: c.radius })) };
    },
    openBoard: () => { if (s.started) view.openBoard(); },
    trialObjective: (seed) => {
      const g = generateSwingTrial(data, seed >>> 0);
      if (!('quest' in g) || !g.quest) return null;
      const plan = ctx.services.has('traversal') ? swingTrialPlan(g.quest, zones.get('ucla')!) : footTrialPlan(g.quest, zones.get('ucla')!);
      const o = plan.objectives[0];
      return o && o.kind === 'time-trial' && o.checkpoints.length >= 2 ? o : null;
    },
    kickGeometry,
  };
  ctx.services.set('quests', service);

  // ------------------------------------------------------------------ test helpers (window.__game.quests)
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const progressKey = (): string => { const st = manager.getState(), i = st.solo; return i ? `${i.startedAt}:${i.index}:${JSON.stringify(i.progress)}` : `none:${st.lastResult?.at ?? 0}`; };
  /** Wait (real frames) until the running quest moved on; false after `ms`. */
  const settled = async (before: string, ms = 6000): Promise<boolean> => {
    const t0 = performance.now();
    while (performance.now() - t0 < ms) { if (progressKey() !== before) return true; await sleep(60); }
    return progressKey() !== before;
  };
  const goOutside = async (zone: ZoneId): Promise<boolean> => {
    if (s.interior === TUNNELS_INTERIOR) {
      const t = tunnelsService(ctx), n = t?.file.nodes.find((x) => x.kind === 'access' && x.accessKind !== 'basement-door');
      if (n) t!.exitVia(n.id);
    } else if (interiors.inside) { interiors.leaveRoom(); interiors.exitBuilding(); }
    if (s.zone !== zone || s.interior) { if (!travel) return false; await travel.rideTo(zone, { instant: true }); }
    return s.zone === zone && !s.interior;
  };
  const hitTarget = async (t: QuestTarget): Promise<string> => {
    switch (t.kind) {
      case 'classroom': if (s.zone !== 'ucla') await goOutside('ucla'); return interiors.enterRoom(t.classroomId) ? `enterRoom ${t.classroomId}` : `enterRoom ${t.classroomId} FAILED`;
      case 'building': if (s.zone !== t.place.zone) await goOutside(t.place.zone); return interiors.enterBuilding(t.buildingId) ? `enterBuilding ${t.buildingId}` : 'enterBuilding FAILED';
      case 'dorm-room': {
        if (s.zone !== 'ucla') await goOutside('ucla');
        const d = dormsService(ctx);
        if (!d) return 'dorms service is not available yet';
        return d.enterRoom(t.dormId, t.room, t.floor) ? `dorm ${t.dormId} room ${t.room}` : `dorm room ${t.room} FAILED`;
      }
      default: {
        if (!(await goOutside(t.place.zone))) return `could not get outside in ${t.place.zone}`;
        game.teleport(t.place.pos[0], t.place.pos[1]);
        return `teleport ${t.place.pos.join(',')}`;
      }
    }
  };
  /**
   * Test-only auto-advance: performs the CURRENT objective of the running solo quest through the real code paths
   * (teleport / enter the real room / ride the bus / use the real interactable / kick with solved meter values)
   * and waits until the quest moved on. Never edits quest state.
   */
  const completeObjective = async (): Promise<{ ok: boolean; kind: string | null; did: string; state: unknown }> => {
    const st = manager.getState(), inst = st.solo, obj = inst ? currentObjective(inst) : null;
    if (!inst || !obj) return { ok: false, kind: null, did: 'no solo quest is running', state: describe() };
    const before = progressKey();
    let did = '';
    switch (obj.kind) {
      case 'enter-classroom': case 'photo-identify': did = await hitTarget({ kind: 'classroom', classroomId: obj.classroomId, buildingId: obj.buildingId, place: obj.place }); break;
      case 'enter-building': did = await hitTarget({ kind: 'building', buildingId: obj.buildingId, place: obj.place }); break;
      case 'enter-dorm-room': did = await hitTarget({ kind: 'dorm-room', dormId: obj.dormId, buildingIds: obj.buildingIds, room: obj.room, floor: obj.floor, place: obj.place }); break;
      case 'go-to': case 'reach-poi': did = await hitTarget({ kind: 'point', id: obj.id, place: obj.place }); break;
      case 'reach-seat-section': {
        if (!(await goOutside(obj.place.zone))) { did = `could not get outside in ${obj.place.zone}`; break; }
        did = await hitTarget({ kind: 'point', id: obj.id, place: questTarget()?.place ?? obj.place }); // the seat the waypoint shows
        break;
      }
      case 'enter-zone': did = (await goOutside(obj.zone)) ? `bus to ${obj.zone}` : `bus to ${obj.zone} FAILED`; break;
      case 'carry': did = await hitTarget(inst.progress.carrying > 0 ? obj.dropoff : obj.pickup); break;
      case 'read-plaque': {
        const room = landmarkRoom(obj.landmarkId);
        if (room) { if (s.zone !== 'ucla') await goOutside('ucla'); did = interiors.enterRoom(room) ? `enterRoom ${room}` : `enterRoom ${room} FAILED`; break; }
        if (!(await goOutside(obj.place.zone))) { did = `could not reach zone ${obj.place.zone}`; break; }
        syncProps();
        const p = plaqueAt ?? { x: obj.place.pos[0], z: obj.place.pos[1] };
        game.teleport(p.x, p.z);
        const target = game.interactions.get(`plaque:${obj.landmarkId}`);
        if (target) { game.bus.emit('interact', { target, handled: false }); infoCard(ctx).close(); did = `read plaque ${obj.landmarkId}`; } else did = `plaque ${obj.landmarkId} is not in the world`;
        break;
      }
      case 'kick-field-goal': {
        if (!(await goOutside('rosebowl'))) { did = 'could not reach the Rose Bowl'; break; }
        const tee = game.interactions.get('quest:kick-tee');
        if (tee) { game.teleport(tee.x, tee.z); game.bus.emit('interact', { target: tee, handled: false }); } else view.openKick();
        await sleep(120);
        const k = manager.kickSetup(), sol = k ? solveKick(k.setup) : null;
        if (!k || !sol) { did = 'no kick could be solved'; break; }
        const res = manager.kick(sol.power, sol.angle, sol.aimX);
        did = `kick ${k.index + 1}/${k.total}: ${res?.outcome ?? 'none'}`;
        if (!manager.kickSetup()) view.closeAll();
        break;
      }
      case 'time-trial': {
        const c = obj.checkpoints[inst.progress.checkpoint];
        if (!c) { did = 'no checkpoint left'; break; }
        if (!(await goOutside(obj.zone))) { did = 'could not get outside'; break; }
        game.teleport(c.pos[0], c.pos[1]);
        // a ring in the air cannot be reached on foot: report it the way the traversal feature does
        if (c.y > Math.max(c.radius, 4)) { game.bus.emit('traversal:checkpoint', { index: inst.progress.checkpoint }); did = `ring ${inst.progress.checkpoint + 1} (checkpoint event, ring is ${c.y} m up)`; }
        else did = `ring ${inst.progress.checkpoint + 1} on foot`;
        break;
      }
      case 'tunnel-stamps': case 'collect-stamp': {
        const tun = tunnelsService(ctx);
        if (!tun) { did = 'tunnels service is not available yet'; break; }
        const id = obj.kind === 'tunnel-stamps' ? obj.stampIds.find((x) => !inst.progress.collected.includes(x)) : obj.stampKey.replace(/^tunnel:/, '');
        const stamp = tun.file.stamps.find((x) => x.id === id);
        if (!stamp) { did = 'no stamp left'; break; }
        if (s.zone !== 'ucla') await goOutside('ucla');
        did = tun.goToNode(stamp.nodeId) && (tun.collectStamp(stamp.id), true) ? `tunnel stamp ${stamp.id}` : `tunnel node ${stamp.nodeId} FAILED`;
        break;
      }
      default: did = `objective kind ${obj.kind} is played with other players (see lobby helpers)`;
    }
    const ok = await settled(before);
    return { ok, kind: obj.kind, did, state: describe() };
  };
  const brief = (i: QuestInstance | null): unknown => {
    if (!i) return null;
    const o = currentObjective(i);
    return { questId: i.questId, title: i.title, status: i.status, index: i.index, objectives: i.objectives.length, objective: o ? { kind: o.kind, label: o.label, optional: o.optional === true } : null, progress: i.progress, score: i.score, deadline: i.deadline ?? null, seed: i.seed };
  };
  function describe(): Record<string, unknown> {
    const st = manager.getState();
    return {
      ready: st.ready, online: st.online, playerId: st.playerId, busy: manager.isBusy(),
      solo: brief(st.solo), activity: brief(st.activity),
      rush: { optedIn: st.rush.optedIn, players: st.rush.players, joined: rush.joined },
      carry: st.carry ? { item: st.carry.item.id, count: st.carry.count } : null,
      undo: st.undo, lastResult: st.lastResult ? { questId: st.lastResult.questId, ms: st.lastResult.ms, score: st.lastResult.score, medal: st.lastResult.medal ?? null, mastery: st.lastResult.mastery, rewards: st.lastResult.rewards.map((r) => r.reward.id) } : null,
      rewards: [...st.rewards], equipped: { ...st.equipped }, records: st.records, unavailable: st.unavailable,
      lobby: { mine: st.lobby.lobby, open: st.lobby.lobbies, tag: st.lobby.tag ? { phase: st.lobby.tag.phase, itId: st.lobby.tag.itId, endsAt: st.lobby.tag.phaseEndsAt } : null, hs: st.lobby.hs ? { phase: st.lobby.hs.phase, seekerId: st.lobby.hs.seekerId, endsAt: st.lobby.hs.phaseEndsAt, players: st.lobby.hs.players } : null, result: st.lobby.result, error: st.lobby.error, feed: st.lobby.feed },
      view: view.openView, waypoint: s.waypoint, questWaypoint: questTarget()?.wp ?? null,
      props: {
        beacon: beacon ? { x: beacon.prop.object.position.x, y: beacon.prop.object.position.y, z: beacon.prop.object.position.z, inScene: beacon.prop.object.parent === sceneOf() } : null,
        rings: [...rings.keys()], cart: cart ? { x: cart.x, z: cart.z } : null, carried: !!carried && carried.prop.object.parent === game.player.avatar.group,
        kickStage: kickStage ? { x: kickStage.object.position.x, z: kickStage.object.position.z, flying: kickStage.flying, kick: kickPlaced } : null,
        plaque: plaqueAt, boards: boards.map((b) => ({ id: b.site.id, zone: b.site.zone, x: b.x, y: b.y, z: b.z, inScene: !!b.prop.object.parent })),
      },
      cosmetics: { me: cosmetics.describe('me'), sent: s.cos ?? [], lineColor: lineColorOf(s.cos), remotes: (() => { const out: Record<string, unknown> = {}; game.remotes.forEach((id) => { const d = cosmetics.describe(id); if (d) out[id] = d; }); return out; })() },
      traversal: ctx.services.has('traversal'),
    };
  }
  ctx.testApi.quests = {
    /** Every quest of the board: { id, title, kind, mode, minutes, available, reason }. */
    list: () => QUEST_DEFS.map((d) => ({ id: d.id, title: d.title, kind: d.kind, mode: d.mode, minutes: d.estimatedMinutes, available: manager.getState().unavailable[d.id] === undefined, reason: manager.getState().unavailable[d.id] ?? null })),
    /** Start a quest like its board card does (solo: generated with `seed`; class-rush: opt in; tag / hide-seek: create a lobby). */
    start: (id: QuestId, seed?: number) => { const r = manager.start(id, seed); return r.ok ? { ok: true, state: describe() } : { ok: false, reason: r.reason }; },
    /** Drop the running solo quest (no penalty; undo() within 8 s). */
    abandon: () => manager.abandon(),
    undo: () => manager.undoAbandon(),
    skip: () => manager.skipOptional(),
    state: describe,
    /** Feed a raw QuestEvent to the manager (what the game events do). */
    simulate: (ev: QuestEvent) => { manager.feed(ev); return describe(); },
    completeObjective,
    /** start(id, seed) (unless one is running) and completeObjective() until the run ends. Returns the result + the steps taken. */
    finish: async (id?: QuestId, seed?: number, maxSteps = 60) => {
      if (id) { const r = manager.start(id, seed); if (!r.ok) return { ok: false, reason: r.reason, steps: [] as string[] }; }
      const steps: string[] = [];
      for (let i = 0; i < maxSteps && manager.getState().solo; i++) {
        const r = await completeObjective();
        steps.push(`${r.kind}: ${r.did}${r.ok ? '' : ' (no progress)'}`);
        if (!r.ok && steps.slice(-3).every((x) => x.endsWith('(no progress)')) && steps.length >= 3) break;
      }
      const st = manager.getState();
      return { ok: st.solo === null && st.lastResult !== null && (!id || st.lastResult.questId === id), result: (describe().lastResult), steps };
    },
    openBoard: () => { view.openBoard(); return view.openView; },
    openWardrobe: () => { view.openWardrobe(); return view.openView; },
    openLobby: (activity?: ActivityId) => { view.openLobby(activity); return view.openView; },
    openPhoto: () => { view.openPhoto(); return view.openView; },
    openKick: () => { view.openKick(); return view.openView; },
    close: () => view.closeAll(),
    /** Kick with explicit meter values (power 0..1, angle degrees, aimX -1..1); null when no kick is up. */
    kick: (power: number, angle: number, aimX: number) => manager.kick(power, angle, aimX)?.outcome ?? null,
    /** Meter values that make the next kick (shared solver), or null. */
    solveKick: () => { const k = manager.kickSetup(); return k ? solveKick(k.setup) : null; },
    photo: () => manager.photo(),
    hint: () => manager.requestHint(),
    equip: (rewardId: string) => manager.equip(rewardId),
    unequip: (slot: CosmeticSlot) => manager.unequip(slot),
    /** Test-only: put a cosmetic into the wardrobe without earning it. */
    grant: (rewardId: string) => manager.grantReward(rewardId),
    setRush: (on: boolean) => { manager.setRushOptIn(on); return describe().rush; },
    /** In-world boards [{ id, zone, x, y, z }]; useBoard(id) teleports there and presses E. */
    boards: () => boards.map((b) => ({ id: b.site.id, zone: b.site.zone, label: b.site.label, x: b.x, y: b.y, z: b.z, ix: b.ix, iz: b.iz })),
    useBoard: (id: string) => {
      const b = boards.find((x) => x.site.id === id), it = game.interactions.get(`questBoard:${id}`);
      if (!b || !it) return false;
      game.teleport(b.ix, b.iz);
      game.bus.emit('interact', { target: it, handled: false });
      return view.openView === 'board';
    },
    lobby: {
      list: () => { manager.refreshLobbies(); return manager.getState().lobby.lobbies; },
      create: (activity: ActivityId, opts: { buildingId?: string; seed?: number } = {}) => manager.createLobby(activity, opts),
      join: (lobbyId: string) => manager.joinLobby(lobbyId),
      start: (seekerId?: string) => manager.startLobby(seekerId),
      leave: () => manager.leaveLobby(),
      again: () => manager.playAgain(),
      claimTag: (id: string) => manager.claimTag(id),
      claimFound: (id: string) => manager.claimFound(id),
      state: () => describe().lobby,
    },
    data: () => ({ zones: Object.keys(data.zones), classrooms: data.classrooms.length, dorms: data.dorms?.length ?? 0, seatSections: data.seatSections?.length ?? 0, landmarks: [...resolveLandmarks(data).keys()], tunnelStamps: data.tunnelStamps?.length ?? 0 }),
    /** Test-only: wipe the stored quest save (wardrobe, records, running quest). Reload afterwards. */
    resetSave: () => { try { localStorage.removeItem(QUEST_SAVE_KEY); return true; } catch { return false; } },
    def: (id: QuestId) => getQuestDef(id),
  };
}
