// ackermanInterior feature: the walk-in Ackerman Union (way/422876518), client/src/landmarks/ackermanInterior.ts.
//   - An InteriorProvider claims Ackerman Union: its street doors (the exterior scene's "Enter" prompts; the building
//     is enterable through shared/importance.ts FEATURE_INTERIOR_BUILDINGS) open the three-floor union interior.
//     The Westwood Plaza door (the easternmost entrance) comes in on the 1st Floor, every other door (the Bruin Plaza
//     stair plaza in front of the UCLA Store first) on the A-Level.
//   - Floors: stairs at the north-east core (E) and the floor picker (F). Exits: Bruin Plaza (A-Level) and Westwood
//     Plaza (1st Floor) put the player outside that door (world/doorSill.ts leaveSpot / doorApproach).
//   - The building's generic interior (Grand Ballroom floors, its registrar classroom) stays reachable through the
//     1st Floor "Upper floors" door; it has a door back to the union.
//   - Map directory (M): one entry per shop, eatery and the esports lounge; picking one sets a waypoint to the Bruin
//     Plaza door with the shop as indoor target (guidance then leads up or down the stairs to it).
import type { Building, XZ } from '../../../../shared/types.ts';
import type { Guide, InteractEvent, Waypoint } from '../../core/events.ts';
import type { AltInterior, InteriorProvider } from '../../interior/index.ts';
import { exitSpot } from '../../interior/doorKeys.ts';
import {
  ACKERMAN_BUILDING_ID, ACKERMAN_TITLE, ACK_ENTRY_FLOOR, ACK_EXITS, ACK_FLOORS, ACK_SHOPS, ACK_STAIRS, AckermanInteriorScene,
  BLACK_EXPERIENCE_MURAL, ESPORTS_LOUNGE, directoryLines, floorById, nextFlight, shopById, shopSpot, streetEntrances,
  type AckExit, type AckFloorId,
} from '../../landmarks/ackermanInterior.ts';
import ackermanManifest from '../../world/landmarks/ackerman_union.json';
import { ExteriorScene } from '../../world/exteriorScene.ts';
import { leaveSpot } from '../../world/doorSill.ts';
import type { AppContext } from '../context.ts';

export function register(ctx: AppContext): void {
  const { game, campus, interiors } = ctx;
  const s = game.state;
  const toast = (text: string, ms = 3200): void => game.bus.emit('ui:toast', { text, ms });
  const building = (): Building | undefined => campus.buildingById.get(ACKERMAN_BUILDING_ID);
  const doors = (b: Building): { bruinPlaza: number; westwoodPlaza: number } => streetEntrances(b.entrances as XZ[], ackermanManifest.ramps);

  class AckermanAlt implements AltInterior {
    readonly scene: AckermanInteriorScene;
    readonly title = ACKERMAN_TITLE;
    private readonly start: AckExit;
    constructor(readonly b: Building, entranceIndex: number) {
      const westwood = doors(b).westwoodPlaza === entranceIndex;
      this.start = ACK_EXITS.find((e) => e.id === (westwood ? 'westwood-plaza' : 'bruin-plaza'))!;
      this.scene = new AckermanInteriorScene(game.interactions, this.start.floor);
    }
    spawn(): { x: number; z: number; y: number; yaw: number } { const p = this.start.spawn; return { x: p.x, z: p.z, y: 0, yaw: p.yaw }; }
    floor(): number { return this.scene.floor; }
    floors(): number[] { return ACK_FLOORS.map((f) => f.floor); }
    floorLabel(): string { return floorById(this.scene.floor)!.label; }
    setFloor(floor: number): boolean {
      if (floor === this.scene.floor) return !!floorById(floor);
      if (!this.scene.setFloor(floor)) return false;
      // arrive at the stair core of the new floor
      const at = ACK_STAIRS[0]!.arrive;
      game.player.groundY = 0;
      game.player.teleport(at.x, at.z, this.scene.collider, 0);
      game.player.face(at.yaw);
      return true;
    }
    roomKey(): string { return `#ackerman:${this.scene.floor}`; }
    where(): string { return ''; }
    chipSub(): string { return `${this.floorLabel()} · ${floorById(this.scene.floor)!.note}`; }
    describe(): Record<string, unknown> {
      return {
        type: 'ackerman', floor: this.scene.floor, label: this.floorLabel(), spots: this.scene.currentSpots().map((x) => x.id),
        ...this.scene.stats(),
      };
    }
    guide(w: Waypoint): Guide | null {
      const here = w.buildingId === ACKERMAN_BUILDING_ID, f = this.scene.floor, p = s.pos;
      const towards = (target: number, why: string): Guide | null => {
        const fl = nextFlight(f, target);
        return fl ? { text: `Take the stairs ${fl.dir} to the ${floorById(fl.to)!.label} ${why}`, x: fl.spot[0], y: 0, z: fl.spot[1], arrived: false } : null;
      };
      if (here && w.classroomId) {
        const up = ACK_EXITS.find((e) => e.id === 'upper-floors')!;
        if (f !== up.floor) return towards(up.floor, `for the upper floors door`);
        return { text: `Upper floors door, then ${w.label}`, x: up.spot[0], y: 0, z: up.spot[1], arrived: false };
      }
      const shop = here && w.room ? shopById(w.room) : undefined;
      if (shop) {
        if (shop.floor !== f) return towards(shop.floor, `for ${shop.name}`);
        const [x, z] = shopSpot(shop);
        return { text: shop.name, x, y: 0, z, arrived: Math.hypot(p[0] - x, p[2] - z) < 2.5 };
      }
      if (here) return { text: `You are in ${ACKERMAN_TITLE}`, x: p[0], y: 0, z: p[2], arrived: true };
      const exit = ACK_EXITS.find((e) => e.kind === 'street' && e.floor === f);
      if (!exit) return towards(ACK_ENTRY_FLOOR, 'to exit');
      return { text: exit.prompt, x: exit.spot[0], y: 0, z: exit.spot[1], arrived: false };
    }
    openFloorPicker(): boolean {
      const w = s.waypoint, shop = w?.buildingId === ACKERMAN_BUILDING_ID && w.room ? shopById(w.room) : undefined;
      interiors.picker.show({
        title: ACKERMAN_TITLE, entryFloor: ACK_ENTRY_FLOOR,
        floors: ACK_FLOORS.map((f) => ({ floor: f.floor, label: f.label, note: f.note })),
        footnote: 'Approximate layout based on published descriptions of the real building, not its floor plan.',
      }, this.scene.floor, shop ? shop.floor : null, (f) => { interiors.setFloor(f); });
      return true;
    }
    handleInteract(ev: InteractEvent): void {
      const a = this.scene.actionOf(ev.target);
      if (!a) return;
      ev.handled = true;
      if (a.type === 'shop') toast(a.shop.toast);
      else if (a.type === 'stairs') interiors.setFloor(a.to, a.dir === 'up' ? 'stairs-up' : 'stairs-down');
      else if (a.type === 'exit') this.useExit(a.exit);
      else if (a.type === 'pc') toast(`You log in at one of the ${ESPORTS_LOUNGE.pcs} Alienware gaming PCs and queue up for a match with other Bruins.`);
      else if (a.type === 'console') toast(`Console stations: ${ESPORTS_LOUNGE.consoles.join(', ')}. You grab a controller for a round of Smash.`);
      else if (a.type === 'mural') toast(BLACK_EXPERIENCE_MURAL.text, 9000);
      else toast(directoryLines().join('. ') + '.', 9000);
    }
    frame(): void { if (game.scenes.current === this.scene) game.player.groundY = 0; }

    private useExit(e: AckExit): void {
      const b = this.b;
      if (e.kind === 'upper') { interiors.enterBuilding(b, interiors.currentEntrance, { generic: true }); return; }
      const want = e.id === 'westwood-plaza' ? doors(b).westwoodPlaza : doors(b).bruinPlaza;
      const came = interiors.currentEntrance;
      interiors.exitBuilding();
      if (want === came) return;
      // leaving by the other street door: stand where somebody walking up to that door stands
      const ext = game.scenes.current;
      if (!(ext instanceof ExteriorScene) || ext.sealedDoors.has(`${b.id}:${want}`) || !b.entrances[want]) return;
      const probe = (x: number, z: number, fromY?: number): number => ext.groundAt?.(x, z, fromY ?? Infinity) ?? 0;
      let at: { x: number; z: number; y: number } | null = null;
      try { at = leaveSpot(b, want, probe, ext.collider ?? null); } catch { at = null; }
      const spot = exitSpot(b, want, ext.collider, (x, z) => probe(x, z, Infinity));
      const x = at?.x ?? spot.x, z = at?.z ?? spot.z, y = at ? at.y : interiors.exteriorGround(x, z);
      game.player.groundY = y;
      game.player.teleport(x, z, ext.collider, y);
      game.player.face(Math.atan2(-spot.nx, -spot.nz));
    }
  }

  const provider: InteriorProvider = {
    claims: (b) => b.id === ACKERMAN_BUILDING_ID,
    enter: (b, entranceIndex) => new AckermanAlt(b, entranceIndex),
  };
  interiors.providers.unshift(provider);
  // the generic interior (upper floors, the classroom) leads back down to the union
  interiors.addPortal(ACKERMAN_BUILDING_ID, {
    id: 'ackerman:union', floor: 'entry', style: 'door', label: 'Ackerman Union', lines: ['UCLA Store · Esports Lounge · Food Court'],
    prompt: 'Ackerman Union shops and food court', onUse: () => { interiors.enterBuilding(ACKERMAN_BUILDING_ID, interiors.currentEntrance); },
  });

  /** Waypoint to a shop: outdoors to the Bruin Plaza door, indoors (via guide) to its floor and storefront. */
  const goToShop = (id: string): boolean => {
    const b = building(), shop = shopById(id);
    if (!b || !shop) return false;
    const door = b.entrances[doors(b).bruinPlaza] ?? b.centroid;
    game.setWaypoint({ x: door[0], z: door[1], label: `${shop.name} (Ackerman ${floorById(shop.floor)!.label})`, zone: 'ucla', buildingId: b.id, room: shop.id, floor: shop.floor });
    return true;
  };

  campus.addDirectoryEntries(ACK_SHOPS.map((shop) => ({
    kind: 'place' as const,
    category: shop.kind === 'food' ? 'Dining' : 'Landmarks',
    badge: shop.kind === 'food' ? 'Dining' : shop.kind === 'esports' ? 'Gaming' : 'Shop',
    id: `ackerman:${shop.id}`,
    title: `${shop.name} (Ackerman ${floorById(shop.floor)!.label})`,
    sub: `Ackerman Union · ${floorById(shop.floor)!.label}`,
    hay: `ackerman union ${floorById(shop.floor)!.label} ${shop.name} ${shop.hay}`,
    buildingId: ACKERMAN_BUILDING_ID,
    action: () => { goToShop(shop.id); },
  })));

  const current = (): AckermanAlt | null => { const a = interiors.currentAlt; return a instanceof AckermanAlt ? a : null; };
  Object.assign(ctx.testApi, {
    ackerman: {
      shops: () => ACK_SHOPS.map((x) => ({ id: x.id, name: x.name, floor: x.floor })),
      enter: (door: 'bruin-plaza' | 'westwood-plaza' = 'bruin-plaza') => {
        const b = building();
        if (!b) return false;
        const d = doors(b);
        return interiors.enterBuilding(b, door === 'westwood-plaza' ? d.westwoodPlaza : d.bruinPlaza);
      },
      setFloor: (f: AckFloorId) => interiors.setFloor(f),
      goToShop,
      describe: () => current()?.describe() ?? null,
    },
  });
}
