// campusHeat feature: lightweight 1-3 star Campus Heat meter + patrolling & chasing UCPD/CSO golf carts.
// Triggered when a UCPD officer witnesses you stealing an NPC scooter, swiping Quad students, or
// bowling over pedestrians. Shake the chase by ducking into any dorm/building/tunnel, taking off
// the Banana Man costume, or outrunning the carts!
import { ExteriorScene } from '../../world/exteriorScene.ts';
import {
  UcpdPatrolSystem,
  addHeat,
  clearHeat,
  createHeatState,
  dropHeatFromDisguise,
  heatStars,
  type CampusHeatState,
} from '../../mount/campusHeat.ts';
import { VehicleSounds } from '../../mount/vehicleSounds.ts';
import type { EngineLike } from '../../mount/sounds.ts';
import type { AppContext } from '../context.ts';
import { audioService } from './audio.ts';
import type { VehiclesService } from './vehicles.ts';

export interface CampusHeatService {
  /** Report a campus offense at (x, z); adds stars if a UCPD officer sees you or you already have heat. */
  reportOffense(x: number, z: number, amount: number, label: string, force?: boolean): number;
  /** Called when the player takes off the Banana Man costume to shed heat. */
  onDisguiseRemoved(): void;
  stars(): number;
  heat(): number;
  clear(): void;
}

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const s = game.state;
  const state: CampusHeatState = createHeatState();
  const patrol = new UcpdPatrolSystem();
  const sounds = new VehicleSounds(() => (audioService(ctx)?.kit().engine as unknown as EngineLike | undefined) ?? null);

  const toast = (text: string, ms = 2800): void => game.bus.emit('ui:toast', { text, ms });
  const exterior = (): ExteriorScene | null => {
    const sc = game.scenes.current;
    return sc instanceof ExteriorScene && !s.interior ? sc : null;
  };
  const groundAt = (x: number, z: number): number => {
    const w = ctx.worlds.get('ucla');
    return w ? w.groundAt(x, z, 'street') : 0;
  };
  const wearingBanana = (): boolean => {
    const bm = (ctx.testApi as { blackMarket?: { wearingBanana?(): boolean } }).blackMarket;
    return bm?.wearingBanana?.() ?? false;
  };

  // ---- Top-right Campus Heat star meter pill
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;right:16px;top:64px;z-index:26;display:none;align-items:center;gap:8px;padding:7px 14px;border-radius:999px;background:rgba(16,18,28,0.88);backdrop-filter:blur(8px);color:#f5f7fa;font:700 13px/1.2 system-ui,-apple-system,sans-serif;border:1px solid rgba(255,66,86,0.55);pointer-events:none;white-space:nowrap;';
  document.body.appendChild(hud);

  const refreshHud = (): void => {
    const st = heatStars(state);
    if (!s.started || !exterior() || s.zone !== 'ucla' || st <= 0) {
      hud.style.display = 'none';
      return;
    }
    const starsHtml = [1, 2, 3]
      .map((n) => `<span style="color:${n <= st ? '#ffd100' : 'rgba(255,255,255,0.22)'};font-size:15px;">★</span>`)
      .join('');
    const tag = st >= 3 ? 'CAMPUS ALERT' : st === 2 ? 'UCPD CART CHASE' : 'CSO PATROL';
    hud.style.display = 'flex';
    hud.innerHTML = `<span style="color:#ff4d5e;font-weight:900;">${tag}</span><span>${starsHtml}</span>`;
  };

  const service: CampusHeatService = {
    reportOffense(x: number, z: number, amount: number, label: string, force = false): number {
      const seen = force || state.heat > 0 || patrol.isWitnessed(x, z, 72);
      if (!seen) return heatStars(state);
      const prev = heatStars(state);
      const next = addHeat(state, amount, wearingBanana());
      if (next > prev) {
        patrol.dispatchNearest(game.player.position.x, game.player.position.z, groundAt);
        sounds.modeBeep(2);
        toast(`UCPD spotted you ${label}! Campus Heat: ${'★'.repeat(next)} (duck indoors to escape!)`, 3400);
      }
      refreshHud();
      return next;
    },
    onDisguiseRemoved(): void {
      if (dropHeatFromDisguise(state)) {
        sounds.modeBeep(0);
        toast('Ditched the Banana Man disguise! UCPD lost part of your trail!', 2600);
        refreshHud();
      }
    },
    stars: () => heatStars(state),
    heat: () => state.heat,
    clear: () => {
      clearHeat(state);
      refreshHud();
    },
  };
  ctx.services.set('campusHeat', service);

  // Ducking into any dorm, building interior, or underground tunnel immediately shakes UCPD!
  game.bus.on('scene:changed', () => {
    if (s.interior && state.heat > 0) {
      clearHeat(state);
      toast('Ducked indoors! UCPD lost your trail and cleared your Campus Heat.', 2800);
    }
    refreshHud();
  });

  game.addSystem((dt) => {
    const ext = exterior();
    if (!ext || s.zone !== 'ucla') {
      patrol.group.removeFromParent();
      refreshHud();
      return;
    }
    if (patrol.group.parent !== ext.scene) ext.scene.add(patrol.group);

    const stars = heatStars(state);
    const res = patrol.update(
      dt,
      stars,
      game.player.position.x,
      game.player.position.z,
      groundAt,
      (p, r, y) => ext.collider.resolveCircle(p, r, y),
    );
    if (res.siren) sounds.scooterHorn();

    if (stars > 0) {
      if (res.caught) {
        state.citations += 1;
        clearHeat(state);
        sounds.knockdownBump();
        (ctx.services.get('vehicles') as VehiclesService | undefined)?.dismount();
        toast('UCPD Citation! They stopped your ride and cleared your Campus Heat.', 3400);
      } else if (res.minDist > 45) {
        state.heat = Math.max(0, state.heat - dt * 0.16);
      }
    }

    refreshHud();
  });

  Object.assign(ctx.testApi, {
    campusHeat: {
      stars: () => heatStars(state),
      heat: () => state.heat,
      citations: () => state.citations,
      add: (n: number) => service.reportOffense(game.player.position.x, game.player.position.z, n, 'testing', true),
      clear: () => service.clear(),
    },
  });
}
