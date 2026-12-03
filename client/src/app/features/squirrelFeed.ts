// squirrelFeed feature: press E near any campus squirrel to enter a Pokemon-style
// first-person feeding cutscene (choose a snack, hold it out, watch it munch & celebrate).
import { ExteriorScene } from '../../world/exteriorScene.ts';
import {
  SquirrelFeedCutscene,
  loadSquirrelFeed,
  recordSquirrelFeed,
  type SquirrelFeedState,
} from '../../mount/squirrelFeed.ts';
import { VehicleSounds } from '../../mount/vehicleSounds.ts';
import type { EngineLike } from '../../mount/sounds.ts';
import type { AppContext } from '../context.ts';
import { ambientService } from './ambient.ts';
import { audioService } from './audio.ts';

const OWNER = 'squirrelFeed:prompt';
const FEED_RADIUS = 9.0;

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const s = game.state;
  const state: SquirrelFeedState = loadSquirrelFeed();
  const cutscene = new SquirrelFeedCutscene();
  const sounds = new VehicleSounds(() => (audioService(ctx)?.kit().engine as unknown as EngineLike | undefined) ?? null);

  let scanAcc = 0;
  let promptActive = false;

  const toast = (text: string, ms = 2600): void => game.bus.emit('ui:toast', { text, ms });
  const exterior = (): ExteriorScene | null => {
    const sc = game.scenes.current;
    return sc instanceof ExteriorScene && !s.interior ? sc : null;
  };

  const openCutscene = (): void => {
    if (cutscene.isOpen() || !s.started) return;
    game.input.enabled = false;
    cutscene.show(state, {
      onChime: (step) => {
        if (step === 'pick') sounds.modeBeep(1);
        else if (step === 'munch') sounds.pedalClick();
        else sounds.itemBox();
      },
      onComplete: (snack) => {
        recordSquirrelFeed(state);
        toast(`Fed the UCLA Squirrel a ${snack.name}! (Friendship Lv.${state.friendshipLevel}, total fed: ${state.fedCount})`, 3200);
      },
      onClose: () => {
        game.input.enabled = true;
      },
    });
  };

  window.addEventListener('keydown', (e) => {
    if (!cutscene.isOpen()) return;
    if (cutscene.handleKey(e.code)) {
      e.preventDefault();
      e.stopPropagation();
    }
  });

  game.bus.on('interact', (ev) => {
    if (ev.handled) return;
    if (ev.target.kind === 'feedSquirrel') {
      openCutscene();
      ev.handled = true;
    }
  });

  game.bus.on('scene:changed', () => {
    if (cutscene.isOpen()) cutscene.close();
    if (promptActive) {
      game.interactions.removeByOwner(OWNER);
      promptActive = false;
    }
  });

  game.addSystem((dt) => {
    if (!exterior() || !s.started || cutscene.isOpen()) {
      if (promptActive) {
        game.interactions.removeByOwner(OWNER);
        promptActive = false;
      }
      return;
    }
    scanAcc += dt;
    if (scanAcc < 0.2) return;
    scanAcc = 0;

    const sqSim = ambientService(ctx)?.life(s.zone)?.squirrels;
    if (!sqSim) return;
    const px = game.player.position.x, pz = game.player.position.z;
    let bestD2 = FEED_RADIUS * FEED_RADIUS;
    let bestX = 0, bestZ = 0;
    let found = false;
    for (let i = 0; i < sqSim.pool.length; i++) {
      if (!sqSim.isActive(i)) continue;
      const q = sqSim.pool[i]!;
      const dx = q.x - px, dz = q.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestX = q.x;
        bestZ = q.z;
        found = true;
      }
    }

    game.interactions.removeByOwner(OWNER);
    if (found) {
      promptActive = true;
      game.interactions.add({
        id: 'squirrel:feed',
        kind: 'feedSquirrel',
        owner: OWNER,
        x: bestX,
        z: bestZ,
        radius: FEED_RADIUS,
        prompt: 'Feed UCLA Squirrel',
      });
    } else {
      promptActive = false;
    }
  });

  Object.assign(ctx.testApi, {
    squirrelFeed: {
      state: () => ({ ...state }),
      open: openCutscene,
      isOpen: () => cutscene.isOpen(),
    },
  });
}
