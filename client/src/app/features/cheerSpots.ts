import { SOCIAL_PRESETS_ENABLED } from '../../../../shared/social.ts';
import type { RoseBowlHandle } from '../../rosebowl/index.ts';
import { roseBowlCheerSpot } from '../../rosebowl/eightClap.ts';
import { buildCheerFans, FAN_SPOTS, type FanSpot } from '../../social/cheerFans.ts';
import { h, setText } from '../../ui/dom.ts';
import type { AppContext } from '../context.ts';
import { socialService } from './social.ts';

export function register(ctx: AppContext): void {
  if (!SOCIAL_PRESETS_ENABLED) return;
  const { game } = ctx;
  const social = socialService(ctx);
  if (!social) return;
  const label = h('span');
  const button = h('button', { type: 'button', class: 'prompt hidden', id: 'cheer-prompt', 'aria-keyshortcuts': '8',
    onclick: () => social.eightClap() }, h('kbd', {}, game.ui.touch ? 'Tap' : '8'), label);
  game.ui.hud.prompts.append(button);
  const fans = new Map<FanSpot, ReturnType<typeof buildCheerFans>>();
  const reach = { x: 0, y: 0, z: 0, radius: 0 };
  let groundTimer = 0;

  game.bus.on('scene:changed', () => { button.classList.add('hidden'); groundTimer = 0; });
  game.addSystem((dt) => {
    const s = game.state, exterior = game.exterior(s.zone);
    if (!s.started || !exterior || game.scenes.current !== exterior) {
      button.classList.add('hidden');
      return;
    }
    const [x, y, z] = s.pos;
    groundTimer -= dt;
    const place = groundTimer <= 0;
    if (place) groundTimer = 1;
    let prompt = '';
    for (const spot of FAN_SPOTS) {
      if (spot.zone !== s.zone) continue;
      const distance = (x - spot.x) ** 2 + (z - spot.z) ** 2;
      let pair = fans.get(spot);
      if (distance > 55 ** 2) { if (pair) pair.mesh.visible = false; continue; }
      if (!pair) {
        pair = buildCheerFans(spot, (fx, fz) => exterior.groundAt(fx, fz));
        fans.set(spot, pair);
      }
      if (pair.mesh.parent !== exterior.scene) exterior.scene.add(pair.mesh);
      if (place) pair.place();  // The terrain and stadium surfaces stream in after a teleport.
      pair.mesh.visible = true;
      reach.x = spot.x; reach.z = spot.z; reach.y = pair.mesh.position.y; reach.radius = spot.radius;
      pair.update(social.system.nearbyEightClapTime(reach));
      if (distance <= spot.radius ** 2 && Math.abs(y - reach.y) <= 3) prompt = spot.prompt;
    }
    if (s.zone === 'rosebowl') {
      const stadium = (ctx.services.get('rosebowl') as RoseBowlHandle | undefined)?.stadium;
      if (stadium) prompt = roseBowlCheerSpot(x, z, stadium.model)?.prompt ?? '';
    }
    if (!prompt && game.interactions.focus?.kind === 'life') {
      const life = ctx.services.get('campusLife') as { hasCheerPartner(): boolean } | undefined;
      if (life?.hasCheerPartner()) prompt = 'Eight Clap with nearby Bruins';
    }
    const show = !!prompt && game.input.enabled && !social.photo.active && social.system.sit.phase === 'standing'
      && social.system.emote.id !== 'eight-clap';
    button.classList.toggle('hidden', !show);
    if (show) setText(label, prompt);
  });
}
