// squirrelFeed feature: press E near any campus squirrel, then choose Feed or Fight.
// Feed: first-person feeding cutscene (choose a snack, hold it out, watch it munch & celebrate).
// Fight: a short first-person turn-based showdown (rules in mount/squirrelBattle.ts, scene in
// mount/squirrelFight.ts). A beaten squirrel sulks for a few minutes before it will fight again.
import { ExteriorScene } from '../../world/exteriorScene.ts';
import {
  SquirrelFeedCutscene,
  loadSquirrelFeed,
  recordSquirrelFeed,
  type SquirrelFeedState,
} from '../../mount/squirrelFeed.ts';
import {
  BATTLE_RULES,
  createBattle,
  grudgeLeft,
  loadSquirrelFight,
  lossPenalty,
  recordSquirrelFight,
  squirrelKey,
  winReward,
  type SquirrelFightRecord,
} from '../../mount/squirrelBattle.ts';
import { SquirrelFightCutscene } from '../../mount/squirrelFight.ts';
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
  const fight = new SquirrelFightCutscene();
  const record: SquirrelFightRecord = loadSquirrelFight();
  /** Home-tree key -> time (ms) the squirrel there stops sulking. */
  const grudges = new Map<string, number>();
  /** The squirrel the prompt points at (pool index + home tree). */
  let target = { index: -1, homeX: 0, homeZ: 0 };
  const sounds = new VehicleSounds(() => (audioService(ctx)?.kit().engine as unknown as EngineLike | undefined) ?? null);

  let scanAcc = 0;
  let promptActive = false;
  let promptX = 0, promptZ = 0;

  const toast = (text: string, ms = 2600): void => game.bus.emit('ui:toast', { text, ms });
  const exterior = (): ExteriorScene | null => {
    const sc = game.scenes.current;
    return sc instanceof ExteriorScene && !s.interior ? sc : null;
  };

  const busy = (): boolean => cutscene.isOpen() || fight.isOpen();

  const openCutscene = (): void => {
    if (busy() || !s.started) return;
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

  type BlackMarketLike = { addBucks?(n: number): number; spendBucks?(n: number): number; bucks?(): number };
  const market = (): BlackMarketLike | undefined => ctx.services.get('blackMarket') as BlackMarketLike | undefined;

  const openChoice = (): void => {
    if (busy() || !s.started) return;
    const key = squirrelKey(target.homeX, target.homeZ);
    const fought = { ...target };
    game.input.enabled = false;
    fight.show({
      friendshipLevel: state.friendshipLevel,
      fedCount: state.fedCount,
      record,
      grudgeMs: grudgeLeft(grudges, key, Date.now()),
    }, {
      onFeed: () => openCutscene(),
      onFightStart: () => {
        // a tiny bit of Campus Heat, and only if UCPD happens to be watching
        (ctx.services.get('campusHeat') as { reportOffense?(x: number, z: number, amount: number, label: string): void } | undefined)
          ?.reportOffense?.(game.player.position.x, game.player.position.z, 0.3, 'picking a fight with a squirrel');
        return createBattle((Date.now() ^ (fought.index * 2654435761)) >>> 0, state.friendshipLevel);
      },
      onCue: (cue) => {
        if (cue === 'pick') sounds.modeBeep(0);
        else if (cue === 'hit') sounds.pedalClick();
        else if (cue === 'buff' || cue === 'heal') sounds.modeBeep(1);
        else if (cue === 'won') sounds.itemBox();
        else if (cue === 'lost') sounds.knockdownBump();
      },
      onEnd: (outcome, st) => {
        recordSquirrelFight(record, outcome);
        if (outcome === 'won') {
          grudges.set(key, Date.now() + BATTLE_RULES.grudgeMs);
          const bm = market();
          const reward = winReward(st);
          if (bm?.addBucks) bm.addBucks(reward);
          // the real squirrel bolts for its tree once the scene closes
          const sim = ambientService(ctx)?.life(s.zone)?.squirrels;
          const q = sim && fought.index >= 0 ? sim.pool[fought.index] : undefined;
          if (q && q.homeX === fought.homeX && q.homeZ === fought.homeZ && q.h === 0) q.state = 'flee';
          return bm?.addBucks
            ? `You won! The squirrel zips up a tree and leaves behind ${reward} BruinBucks it had been hoarding. (Showdowns won: ${record.wins})`
            : `You won! The squirrel zips up a tree to sulk. (Showdowns won: ${record.wins})`;
        }
        if (outcome === 'lost') {
          const bm = market();
          const took = bm?.spendBucks ? bm.spendBucks(lossPenalty(st, bm.bucks?.() ?? 0)) : 0;
          return took > 0
            ? `You lie on the grass for a moment. The squirrel helps itself to ${took} BruinBucks and your trail mix.`
            : 'You lie on the grass for a moment. The squirrel helps itself to your trail mix and leaves you the bag.';
        }
        return 'You live to fight another day. The squirrel goes back to foraging like nothing happened.';
      },
      onClose: () => {
        game.input.enabled = true;
      },
    });
  };

  window.addEventListener('keydown', (e) => {
    const scene = fight.isOpen() ? fight : cutscene.isOpen() ? cutscene : null;
    if (!scene) return;
    if (scene.handleKey(e.code)) {
      e.preventDefault();
      e.stopPropagation();
    }
  });

  game.bus.on('interact', (ev) => {
    if (ev.handled) return;
    if (ev.target.kind === 'feedSquirrel') {
      openChoice();
      ev.handled = true;
    }
  });

  game.bus.on('scene:changed', () => {
    if (cutscene.isOpen()) cutscene.close();
    if (fight.isOpen()) fight.close();
    if (promptActive) {
      game.interactions.removeByOwner(OWNER);
      promptActive = false;
    }
  });

  game.addSystem((dt) => {
    if (!exterior() || !s.started || busy()) {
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
    let bestI = -1;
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
        bestI = i;
        found = true;
      }
    }

    // Keep the prompt when the same squirrel has barely moved: re-adding it clears the focus until the next
    // frame, and at low frame rates that made the E prompt blink off every scan.
    if (found && promptActive && bestI === target.index && Math.hypot(bestX - promptX, bestZ - promptZ) < 0.75) return;
    game.interactions.removeByOwner(OWNER);
    if (found) {
      const q = sqSim.pool[bestI]!;
      target = { index: bestI, homeX: q.homeX, homeZ: q.homeZ };
      promptActive = true;
      promptX = bestX;
      promptZ = bestZ;
      game.interactions.add({
        id: 'squirrel:feed',
        kind: 'feedSquirrel',
        owner: OWNER,
        x: bestX,
        z: bestZ,
        radius: FEED_RADIUS,
        prompt: 'Squirrel: Feed or Fight',
      });
      game.interactions.update(px, pz);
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
    squirrelFight: {
      /** Open the Feed-or-Fight chooser as if E was pressed at the nearest squirrel. */
      open: openChoice,
      isOpen: () => fight.isOpen(),
      choose: (what: Parameters<SquirrelFightCutscene['choose']>[0]) => fight.choose(what),
      skip: () => fight.skip(),
      snapshot: () => fight.snapshot(),
      record: () => ({ ...record }),
      inputEnabled: () => game.input.enabled,
      /** Read only: active squirrels of the zone (x, z, height on the trunk, state). */
      squirrels: () => {
        const sim = ambientService(ctx)?.life(s.zone)?.squirrels;
        if (!sim) return [];
        return sim.pool.filter((_, i) => sim.isActive(i)).map((q) => ({ x: q.x, z: q.z, h: q.h, state: q.state }));
      },
    },
  });
}
