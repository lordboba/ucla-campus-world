// propCull feature: on the phone preset, hide small far-away props (parked scooters, NPC riders, UCPD carts,
// Hill storefronts, the black-market stall, quest boards, minigame posts) past 150-250 m to save draw calls.
// The rules, the hysteresis and the owner-safe visibility live in perf/propCull.ts (unit tested).
// Laptop / desktop: the system returns at once (no camera read) and no object is touched. After a switch away
// from phone it ticks once more to hand every prop back. Interiors: nothing is culled.
//   tests: window.__game.propCull() -> { enabled, units, culled, passes }
import * as THREE from 'three';
import { PropCuller } from '../../perf/propCull.ts';
import { ExteriorScene } from '../../world/exteriorScene.ts';
import type { AppContext } from '../context.ts';

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const culler = new PropCuller();
  const cam = new THREE.Vector3();
  game.addSystem((dt) => {
    const phone = game.perf.settings.preset === 'phone';
    if (!phone && !culler.active) return;
    const sc = game.scenes.current;
    const ext = sc instanceof ExteriorScene ? sc.scene : null;
    game.camera.getWorldPosition(cam);
    culler.tick(dt, ext, cam, phone);
  });
  ctx.testApi.propCull = () => culler.stats();
}
