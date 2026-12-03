// hillVenues feature: real-world UCLA Hill storefronts, direct outdoor entrances for all Hill dining halls
// (FEAST at Rieber, Bruin Plate, Bruin Cafe, Rendezvous, Cafe 1919, The Study, The Drey, De Neve, Epicuria),
// plus walk-in 3D interiors for the Hill Top Shop (Sunset Village / Delta Terrace) and
// Eclipse Gaming & Dev Lounge (Rieber Hall RH145).
import type { Building } from '../../../../shared/types.ts';
import type { InteractEvent, Guide, Waypoint } from '../../core/events.ts';
import type { AltInterior, InteriorProvider } from '../../interior/index.ts';
import { ExteriorScene } from '../../world/exteriorScene.ts';
import {
  GamingLoungeScene,
  HILL_VENUES,
  HillShopScene,
  buildHillStorefronts,
  type HillRoomScene,
  type HillStorefrontsHandle,
  type HillVenueSpec,
} from '../../hill/venues.ts';
import type { AppContext } from '../context.ts';
import { diningService } from './dining.ts';

const OWNER = 'hillVenues:doors';

export function register(ctx: AppContext): void {
  const { game, campus, interiors } = ctx;
  const s = game.state;

  let storefronts: HillStorefrontsHandle | null = null;
  let doorsSynced = false;
  let dirAdded = false;
  let pendingRoom: 'shop' | 'gaming' | null = null;
  let activeAlt: HillVenueAlt | null = null;

  const toast = (text: string, ms = 2600): void => game.bus.emit('ui:toast', { text, ms });
  const exterior = (): ExteriorScene | null => {
    const sc = game.scenes.current;
    return sc instanceof ExteriorScene && !s.interior ? sc : null;
  };
  const groundAt = (x: number, z: number): number => {
    const w = ctx.worlds.get('ucla');
    return w ? w.groundAt(x, z, 'floor') : 0;
  };

  class HillVenueAlt implements AltInterior {
    readonly scene: HillRoomScene;
    readonly title: string;
    constructor(readonly kind: 'shop' | 'gaming', readonly venue: HillVenueSpec) {
      this.scene = kind === 'shop'
        ? new HillShopScene(game.interactions, () => this.leaveRoom(), (m) => toast(m, 2600))
        : new GamingLoungeScene(game.interactions, () => this.leaveRoom(), (m) => toast(m, 2600));
      this.title = this.scene.title;
      activeAlt = this;
    }
    spawn(): { x: number; z: number; y: number; yaw: number } {
      return { ...this.scene.spawn, y: 0 };
    }
    floor(): number { return 1; }
    floors(): number[] { return [1]; }
    floorLabel(): string { return this.kind === 'shop' ? 'UCLA Store' : 'RH145'; }
    setFloor(): boolean { return false; }
    roomKey(): string { return `#hill:${this.venue.id}`; }
    where(): string { return ''; }
    chipSub(): string { return this.kind === 'shop' ? 'Delta Terrace · UCLA Store' : 'Rieber Hall · Room RH145'; }
    describe(): Record<string, unknown> {
      return { type: 'hill-venue', id: this.venue.id, title: this.title };
    }
    guide(_w: Waypoint): Guide | null {
      return { text: `Exit ${this.venue.name}`, x: this.scene.spawn.x, y: 0, z: this.scene.spawn.z + 0.6, arrived: false };
    }
    handleInteract(ev: InteractEvent): void {
      if (this.scene.handleInteract(ev.target)) ev.handled = true;
    }
    frame(): void {
      if (game.scenes.current === this.scene) game.player.groundY = 0;
    }
    leave(): void {
      if (activeAlt === this) activeAlt = null;
    }
    leaveRoom(): void {
      const [vx, vz] = this.venue.pos;
      const ox = vx + Math.sin(this.venue.yaw) * 2.4;
      const oz = vz + Math.cos(this.venue.yaw) * 2.4;
      interiors.exitBuilding();
      const oy = groundAt(ox, oz);
      game.player.teleport(ox, oz, undefined, oy);
      game.player.yaw = this.venue.yaw;
    }
  }

  const provider: InteriorProvider = {
    claims: (b: Building) => {
      if (!pendingRoom) return false;
      const targetId = pendingRoom === 'shop' ? 'way/422876540' : 'way/422876628';
      return b.id === targetId;
    },
    enter: (_b: Building) => {
      if (!pendingRoom) return null;
      const kind = pendingRoom;
      pendingRoom = null;
      const spec = HILL_VENUES.find((v) => v.kind === kind);
      return spec ? new HillVenueAlt(kind, spec) : null;
    },
  };
  interiors.providers.unshift(provider);

  const enterCustomRoom = (kind: 'shop' | 'gaming'): boolean => {
    const spec = HILL_VENUES.find((v) => v.kind === kind);
    if (!spec) return false;
    if (interiors.currentAlt) interiors.exitBuilding();
    pendingRoom = kind;
    const ok = interiors.enterBuilding(spec.buildingId, 0, { silent: false });
    pendingRoom = null;
    return ok;
  };

  const syncExterior = (): void => {
    const ext = exterior();
    if (!ext || s.zone !== 'ucla') {
      if (doorsSynced) {
        game.interactions.removeByOwner(OWNER);
        doorsSynced = false;
      }
      return;
    }
    if (!storefronts) {
      storefronts = buildHillStorefronts(groundAt);
      ext.scene.add(storefronts.group);
    } else if (storefronts.group.parent !== ext.scene) {
      ext.scene.add(storefronts.group);
    }

    if (!dirAdded) {
      dirAdded = true;
      const shop = HILL_VENUES.find((v) => v.id === 'hill-top-shop')!;
      const gaming = HILL_VENUES.find((v) => v.id === 'gaming-lounge')!;
      const feast = HILL_VENUES.find((v) => v.id === 'feast-rieber')!;
      campus.addDirectoryEntries([
        {
          kind: 'place',
          category: 'Landmarks',
          badge: 'Shop',
          id: 'hill:hill-top-shop',
          title: 'Hill Top Shop (UCLA Store)',
          sub: 'Sunset Village / Delta Terrace · Snacks, drinks & Bruin gear',
          hay: 'hill top shop hilltop ucla store snacks drinks delta terrace sunset village',
          buildingId: shop.buildingId,
          action: () => {
            game.setWaypoint({ x: shop.pos[0], z: shop.pos[1], label: 'Hill Top Shop', zone: 'ucla' });
          },
        },
        {
          kind: 'place',
          category: 'Landmarks',
          badge: 'Gaming',
          id: 'hill:gaming-lounge',
          title: 'Eclipse Gaming & Dev Lounge (RH145)',
          sub: 'Rieber Hall 1st Floor · Custom PCs, PS5, Racing Sim & Arcade',
          hay: 'eclipse gaming lounge dev esports pc ps5 rieber hall rh145 hill arcade',
          buildingId: gaming.buildingId,
          action: () => {
            game.setWaypoint({ x: gaming.pos[0], z: gaming.pos[1], label: 'Eclipse Gaming Lounge', zone: 'ucla' });
          },
        },
        {
          kind: 'place',
          category: 'Dining',
          badge: 'Dining',
          id: 'hill:feast-rieber-exterior',
          title: 'FEAST at Rieber (Pan-Asian Dining Hall)',
          sub: 'Rieber Court · All-you-care-to-eat Pan-Asian restaurant',
          hay: 'feast at rieber pan asian dining hall rieber court hill food',
          buildingId: feast.buildingId,
          action: () => {
            game.setWaypoint({ x: feast.pos[0], z: feast.pos[1], label: 'FEAST at Rieber', zone: 'ucla' });
          },
        },
      ]);
    }

    if (!doorsSynced) {
      doorsSynced = true;
      game.interactions.removeByOwner(OWNER);
      for (const v of HILL_VENUES) {
        const dx = v.pos[0] + Math.sin(v.yaw) * 1.9;
        const dz = v.pos[1] + Math.cos(v.yaw) * 1.9;
        game.interactions.add({
          id: `hill-door:${v.id}`,
          kind: 'hillVenueDoor',
          owner: OWNER,
          x: dx,
          z: dz,
          radius: 3.4,
          prompt: `Enter ${v.name}`,
          data: v,
        });
      }
    }
  };

  game.bus.on('interact', (ev) => {
    if (ev.handled) return;
    if (ev.target.kind === 'hillVenueDoor') {
      const v = ev.target.data as HillVenueSpec;
      ev.handled = true;
      if (v.kind === 'shop' || v.kind === 'gaming') {
        enterCustomRoom(v.kind);
      } else if (v.diningId) {
        const ok = diningService(ctx)?.enter(v.diningId) ?? false;
        if (!ok) toast(`Opening ${v.name}...`, 1800);
      }
    }
  });

  game.bus.on('scene:changed', () => {
    doorsSynced = false;
  });

  game.addSystem(() => {
    syncExterior();
  });

  Object.assign(ctx.testApi, {
    hill: {
      venues: () => HILL_VENUES.map((v) => ({ id: v.id, name: v.name, kind: v.kind, pos: [...v.pos] })),
      enterShop: () => enterCustomRoom('shop'),
      enterGamingLounge: () => enterCustomRoom('gaming'),
      enterFeast: () => diningService(ctx)?.enter('feast-rieber') ?? false,
    },
  });
}
