// gymInteriors feature: walk-in gyms (client/src/landmarks/gymInteriors.ts).
//   - John Wooden Center (way/422876578): its interior provider claims the building, so the mapped door opens the gym
//     too; a direct "E" door stands at the Bruin Plaza entry (the exterior model's colonnade and fascia sign).
//   - Bruin Fitness Center (BFit): street level of Carnesale Commons (way/1083630084) under Bruin Plate. The building is
//     also part of the Sproul Hall dorm, so its mapped door still opens the dorm; BFit gets its own storefront (glass
//     garage door + "BRUIN FITNESS CENTER" sign) and "E" door on the free street edge.
//   - Both are listed in the Places directory (M map) under Sports venues.
// Door stand spots come from world/doorSill.ts doorApproach() on the exterior scene's ground and collider.
import type { Building, XZ } from '../../../../shared/types.ts';
import type { Guide, InteractEvent, Waypoint } from '../../core/events.ts';
import type { AltInterior, InteriorProvider } from '../../interior/index.ts';
import {
  BFIT_BUILDING_ID,
  GYM_LAYOUTS,
  GymScene,
  WOODEN_BUILDING_ID,
  bfitStorefrontDoor,
  buildBfitStorefront,
  woodenPlazaDoor,
  zoneAt,
  type GymDoor,
  type GymId,
  type GymLayout,
  type StorefrontHandle,
} from '../../landmarks/gymInteriors.ts';
import { doorApproach } from '../../world/doorSill.ts';
import { ExteriorScene } from '../../world/exteriorScene.ts';
import type { AppContext } from '../context.ts';

const OWNER = 'gymInteriors:doors';

interface DoorSite {
  id: GymId;
  name: string;
  building: Building;
  door: GymDoor;
  /** Where somebody walking up to the door stands (doorApproach; computed once the exterior is loaded). */
  stand: { x: number; z: number; y: number } | null;
}

export function register(ctx: AppContext): void {
  const { game, campus, interiors } = ctx;
  const s = game.state;

  const toast = (text: string, ms = 2600): void => game.bus.emit('ui:toast', { text, ms });
  const exterior = (): ExteriorScene | null => {
    const sc = game.scenes.current;
    return sc instanceof ExteriorScene && !s.interior ? sc : null;
  };

  // ---------------------------------------------------------------- doors from the map data
  const sites: DoorSite[] = [];
  const wooden = campus.buildingById.get(WOODEN_BUILDING_ID);
  const bfit = campus.buildingById.get(BFIT_BUILDING_ID);
  if (wooden) {
    const door = woodenPlazaDoor(wooden);
    if (door) sites.push({ id: 'wooden', name: 'John Wooden Center', building: wooden, door, stand: null });
  }
  if (bfit) {
    const door = bfitStorefrontDoor(bfit, [...campus.buildingById.values()]);
    if (door) sites.push({ id: 'bfit', name: 'Bruin Fitness Center', building: bfit, door, stand: null });
  }
  const siteOf = (id: GymId): DoorSite | undefined => sites.find((x) => x.id === id);
  const standOf = (site: DoorSite, ext: ExteriorScene | null): { x: number; z: number; y: number } | null => {
    if (site.stand) return site.stand;
    if (!ext) return null;
    const { door } = site;
    const probe = (x: number, z: number, fromY?: number): number => ext.groundAt(x, z, fromY);
    try {
      const a = doorApproach({ footprint: site.building.footprint, holes: site.building.holes, entrances: [[door.x, door.z] as XZ] }, 0, probe, ext.collider);
      site.stand = { x: a.x, z: a.z, y: a.y };
    } catch {
      const x = door.x + door.nx * 1.2, z = door.z + door.nz * 1.2;
      site.stand = { x, z, y: ext.groundAt(x, z, Infinity) };
    }
    return site.stand;
  };
  /** A waypoint target before the exterior is up: 2 m outside the door. */
  const doorTarget = (site: DoorSite): { x: number; z: number } => site.stand ?? { x: site.door.x + site.door.nx * 2, z: site.door.z + site.door.nz * 2 };

  // ---------------------------------------------------------------- the interiors
  let pending: GymId | null = null;
  let active: GymAlt | null = null;
  /** The door the player came in by (the gym's own street door: face away from it on the way out). */
  let cameByDoor: GymId | null = null;

  class GymAlt implements AltInterior {
    readonly scene: GymScene;
    readonly title: string;
    private zoneId: string | null = null;
    constructor(readonly layout: GymLayout) {
      this.scene = new GymScene(layout, game.interactions, () => this.leaveGym(), (m) => toast(m, 2800));
      this.title = layout.title;
      active = this;
    }
    spawn(): { x: number; z: number; y: number; yaw: number } {
      return { x: this.layout.spawn.x, z: this.layout.spawn.z, y: 0, yaw: this.layout.spawn.yaw };
    }
    floor(): number { return 1; }
    floors(): number[] { return [1]; }
    floorLabel(): string { return this.layout.floorLabel; }
    setFloor(): boolean { return false; }
    roomKey(): string { return `#gym:${this.layout.id}`; }
    where(): string { return zoneAt(this.layout, s.pos[0], s.pos[2])?.name ?? ''; }
    chipSub(): string { return this.layout.sub; }
    describe(): Record<string, unknown> {
      return {
        type: 'gym', id: this.layout.id, title: this.title, zone: this.zoneId,
        zones: this.layout.zones.map((z) => z.id), equipment: this.layout.equipment.length,
        meshes: this.scene.stats.meshes, instances: this.scene.stats.instances,
      };
    }
    guide(_w: Waypoint): Guide | null {
      const e = this.layout.exits[0]!;
      return { text: e.label, x: e.x, y: 0, z: e.z - 0.8, arrived: false };
    }
    handleInteract(ev: InteractEvent): void {
      if (this.scene.handleInteract(ev.target)) ev.handled = true;
    }
    frame(): void {
      if (game.scenes.current !== this.scene) return;
      game.player.groundY = 0;
      const z = zoneAt(this.layout, s.pos[0], s.pos[2])?.id ?? null;
      if (z !== this.zoneId) {
        this.zoneId = z;
        interiors.refresh();
      }
    }
    leave(): void {
      if (active === this) active = null;
    }
    leaveGym(): void {
      const site = cameByDoor ? siteOf(cameByDoor) : undefined;
      cameByDoor = null;
      interiors.exitBuilding();
      if (site) game.player.face(Math.atan2(-site.door.nx, -site.door.nz));
    }
  }

  const provider: InteriorProvider = {
    claims: (b: Building) => b.id === WOODEN_BUILDING_ID || (pending === 'bfit' && b.id === BFIT_BUILDING_ID),
    enter: (b: Building) => {
      const via = pending;
      pending = null;
      // not through enterGym (the Wooden Center's mapped door): leaving goes back out that door
      if (via === null) cameByDoor = null;
      const id: GymId | null = b.id === WOODEN_BUILDING_ID ? 'wooden' : via === 'bfit' && b.id === BFIT_BUILDING_ID ? 'bfit' : null;
      return id ? new GymAlt(GYM_LAYOUTS[id]) : null;
    },
  };
  interiors.providers.unshift(provider);

  /** Enter a gym through its own street door (returning there on the way out). */
  const enterGym = (id: GymId): boolean => {
    const site = siteOf(id);
    const stand = site ? standOf(site, exterior()) : null;
    pending = id;
    cameByDoor = stand ? id : null;
    const ok = interiors.enterBuilding(GYM_LAYOUTS[id].buildingId, 0, stand ? { returnPos: { x: stand.x, z: stand.z } } : {});
    pending = null;
    if (!ok) cameByDoor = null;
    return ok;
  };

  // ---------------------------------------------------------------- directory (M map)
  const dirEntry = (id: GymId, title: string, sub: string, hay: string): void => {
    const site = siteOf(id);
    if (!site) return;
    campus.addDirectoryEntries([{
      kind: 'place',
      category: 'Sports venues',
      badge: 'Gym',
      id: `gym:${id}`,
      title,
      sub,
      hay,
      buildingId: site.building.id,
      action: () => {
        const t = doorTarget(site);
        game.setWaypoint({ x: t.x, z: t.z, label: site.name, zone: 'ucla' });
      },
    }]);
  };
  dirEntry('wooden', 'John Wooden Center (walk-in gym)', 'Bruin Plaza · Collins Court, Rock Wall, weight & cardio rooms',
    'john wooden center gym recreation collins court rock wall climbing weight room cardio pardee gym blue gold studio bruin plaza basketball');
  dirEntry('bfit', 'Bruin Fitness Center (BFit)', 'Carnesale Commons, under Bruin Plate · Cardio, strength & FitWell',
    'bruin fitness center bfit gym hill carnesale commons bruin plate fitwell cardio strength free weights squat rack treadmill');

  // ---------------------------------------------------------------- exterior: BFit storefront + the E doors
  let storefront: StorefrontHandle | null = null;
  let doorsSynced = false;
  const syncExterior = (): void => {
    const ext = exterior();
    if (!ext || s.zone !== 'ucla') {
      if (doorsSynced) {
        game.interactions.removeByOwner(OWNER);
        doorsSynced = false;
      }
      return;
    }
    const bfitSite = siteOf('bfit');
    if (bfitSite && !storefront) {
      const w = ctx.worlds.get('ucla');
      const { door } = bfitSite;
      const y = w ? w.groundAt(door.x + door.nx * 0.6, door.z + door.nz * 0.6, 'street') : (standOf(bfitSite, ext)?.y ?? 0);
      storefront = buildBfitStorefront(door, y);
    }
    if (storefront && storefront.group.parent !== ext.scene) ext.scene.add(storefront.group);
    if (doorsSynced) return;
    doorsSynced = true;
    game.interactions.removeByOwner(OWNER);
    for (const site of sites) {
      const st = standOf(site, ext);
      if (!st) continue;
      game.interactions.add({
        id: `gym-door:${site.id}`,
        kind: 'gymDoor',
        owner: OWNER,
        x: st.x,
        z: st.z,
        radius: 3.2,
        prompt: `Enter ${site.name}`,
        data: { id: site.id },
      });
    }
  };

  game.bus.on('interact', (ev) => {
    if (ev.handled || ev.target.kind !== 'gymDoor') return;
    ev.handled = true;
    const id = (ev.target.data as { id: GymId }).id;
    if (!enterGym(id)) toast(`${GYM_LAYOUTS[id].title} is closed right now.`, 1800);
  });
  game.bus.on('scene:changed', () => { doorsSynced = false; });
  game.addSystem(() => { syncExterior(); });

  Object.assign(ctx.testApi, {
    gyms: {
      doors: () => sites.map((x) => ({ id: x.id, building: x.building.id, door: [x.door.x, x.door.z], stand: x.stand ? [x.stand.x, x.stand.z, x.stand.y] : null })),
      enter: (id: GymId) => enterGym(id),
      current: () => (active ? active.describe() : null),
    },
  });
}
