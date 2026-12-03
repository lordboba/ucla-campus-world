// diddyRiese feature: Diddy Riese Cookies storefront at 926 Broxton Ave in Westwood Village.
// Press E to grab a fresh cookie and earn $10 BruinBucks!
import { ExteriorScene } from '../../world/exteriorScene.ts';
import {
  COOKIE_FLAVORS,
  DIDDY_RIESE_BUILDING_ID,
  DIDDY_RIESE_PAYOUT,
  DIDDY_RIESE_POS,
  DIDDY_RIESE_YAW,
  buildDiddyRieseStorefront,
  type DiddyRieseStorefront,
} from '../../landmarks/diddyRiese.ts';
import { VehicleSounds } from '../../mount/vehicleSounds.ts';
import type { EngineLike } from '../../mount/sounds.ts';
import type { AppContext } from '../context.ts';
import { audioService } from './audio.ts';

const OWNER = 'diddyRiese:counter';

export function register(ctx: AppContext): void {
  const { game, campus } = ctx;
  const s = game.state;
  const sounds = new VehicleSounds(() => (audioService(ctx)?.kit().engine as unknown as EngineLike | undefined) ?? null);

  let storefront: DiddyRieseStorefront | null = null;
  let synced = false;
  let dirAdded = false;
  let cookiesGrabbed = 0;
  let cooldown = 0;

  const toast = (text: string, ms = 2600): void => game.bus.emit('ui:toast', { text, ms });
  const exterior = (): ExteriorScene | null => {
    const sc = game.scenes.current;
    return sc instanceof ExteriorScene && !s.interior ? sc : null;
  };
  const groundAt = (x: number, z: number): number => {
    const w = ctx.worlds.get('ucla');
    return w ? w.groundAt(x, z, 'floor') : 0;
  };

  const grabCookie = (): void => {
    if (cooldown > 0) return;
    cooldown = 1.2;
    const flavor = COOKIE_FLAVORS[cookiesGrabbed % COOKIE_FLAVORS.length]!;
    cookiesGrabbed += 1;
    const bm = ctx.services.get('blackMarket') as { addBucks?(n: number): number } | undefined;
    const total = bm?.addBucks?.(DIDDY_RIESE_PAYOUT);
    sounds.itemBox();
    const bal = total !== undefined ? ` (Total: $${total})` : '';
    toast(`Got a ${flavor} at Diddy Riese! +$${DIDDY_RIESE_PAYOUT} BruinBucks!${bal}`, 2800);
  };

  game.bus.on('interact', (ev) => {
    if (ev.handled) return;
    if (ev.target.kind === 'diddyRieseCookie') {
      grabCookie();
      ev.handled = true;
    }
  });

  game.bus.on('scene:changed', () => {
    synced = false;
  });

  game.addSystem((dt) => {
    if (cooldown > 0) cooldown = Math.max(0, cooldown - dt);
    const ext = exterior();
    if (!ext || s.zone !== 'ucla') {
      if (synced) {
        game.interactions.removeByOwner(OWNER);
        synced = false;
      }
      return;
    }
    if (!storefront) {
      storefront = buildDiddyRieseStorefront(groundAt);
      ext.scene.add(storefront.group);
    } else if (storefront.group.parent !== ext.scene) {
      ext.scene.add(storefront.group);
    }
    if (!dirAdded) {
      dirAdded = true;
      campus.addDirectoryEntries([{
        kind: 'place',
        category: 'Landmarks',
        badge: 'Cookies',
        id: 'landmark:diddy-riese',
        title: 'Diddy Riese Cookies (926 Broxton Ave)',
        sub: 'Westwood Village · Fresh cookies (+$10 BruinBucks each)',
        hay: 'diddy riese cookies westwood village broxton ice cream sandwich',
        buildingId: DIDDY_RIESE_BUILDING_ID,
        action: () => {
          game.setWaypoint({ x: DIDDY_RIESE_POS[0], z: DIDDY_RIESE_POS[1], label: 'Diddy Riese Cookies', zone: 'ucla' });
        },
      }]);
    }
    if (!synced) {
      synced = true;
      game.interactions.removeByOwner(OWNER);
      game.interactions.add({
        id: 'diddy-riese:grab-cookie',
        kind: 'diddyRieseCookie',
        owner: OWNER,
        x: DIDDY_RIESE_POS[0] + Math.sin(DIDDY_RIESE_YAW) * 2.0,
        z: DIDDY_RIESE_POS[1] + Math.cos(DIDDY_RIESE_YAW) * 2.0,
        radius: 3.8,
        prompt: `Get a Diddy Riese Cookie (+$${DIDDY_RIESE_PAYOUT})`,
      });
    }
  });

  Object.assign(ctx.testApi, {
    diddyRiese: {
      pos: () => [...DIDDY_RIESE_POS],
      grabCookie,
      cookiesGrabbed: () => cookiesGrabbed,
    },
  });
}
