// softBounds feature — the soft world boundary of a zone (Zone.softBounds; UCLA: maxZ = 1000, just south of the
// Fox Westwood Village Theater). Free roam stays the rule: nothing is locked — the mapped data simply thins out
// beyond the line, so a player who walks past it is gently carried back (a push that grows with the overshoot,
// plus one toast), and there are no doors / interiors beyond it (their prompts are removed; Game.teleportTo
// already clamps map teleports to the same line).
import { onImportanceChanged } from '../../data/importance.ts';
import type { Zone } from '../../../../shared/types.ts';
import type { AppContext } from '../context.ts';

/** How far past the line a player can get before the push fully cancels walking / sprinting (m). */
export const SOFT_BAND = 10;

/** Pure: position after the push for one frame. `over` = metres beyond the line (> 0). */
export function softPush(over: number, dt: number): number {
  // exponential return with a rate that grows with the overshoot: unnoticeable at the line, firm at SOFT_BAND
  const rate = 1.5 + 6 * Math.min(1, over / SOFT_BAND);
  return Math.min(over * Math.exp(-rate * dt), SOFT_BAND);
}

type Axis = { key: 'x' | 'z'; sign: 1 | -1; limit: number; label: string };
function axes(sb: NonNullable<Zone['softBounds']>): Axis[] {
  const out: Axis[] = [];
  if (sb.maxZ !== undefined) out.push({ key: 'z', sign: 1, limit: sb.maxZ, label: 'south' });
  if (sb.minZ !== undefined) out.push({ key: 'z', sign: -1, limit: sb.minZ, label: 'north' });
  if (sb.maxX !== undefined) out.push({ key: 'x', sign: 1, limit: sb.maxX, label: 'east' });
  if (sb.minX !== undefined) out.push({ key: 'x', sign: -1, limit: sb.minX, label: 'west' });
  return out;
}

export function register(ctx: AppContext): void {
  const { game } = ctx;
  let toastAt = -1e9, time = 0, pushes = 0;
  const beyond = (zone: Zone, x: number, z: number): boolean => {
    const sb = zone.softBounds;
    return !!sb && axes(sb).some((a) => ((a.key === 'x' ? x : z) - a.limit) * a.sign > 0);
  };

  /** No doors beyond the line: drop the entrance prompts of doors that stand past it. */
  const pruneDoors = (): string[] => {
    const zone = game.currentZone(), ext = game.exterior();
    const removed: string[] = [];
    if (!zone?.softBounds || !ext || game.scenes.current !== ext) return removed;
    for (const d of ext.doors) {
      if (!beyond(zone, d.frame.x, d.frame.z)) continue;
      const id = `entrance:${d.building.id}:${d.entranceIndex}`;
      if (game.interactions.get(id)) { game.interactions.remove(id); removed.push(id); }
    }
    return removed;
  };
  game.bus.on('scene:changed', () => { pruneDoors(); });
  onImportanceChanged(() => { pruneDoors(); }); // the enterable rule changed: the exterior re-registered its door prompts
  pruneDoors();

  game.addSystem((dt) => {
    time += dt;
    const zone = game.currentZone(), ext = game.exterior();
    const sb = zone?.softBounds;
    if (!sb || !ext || game.scenes.current !== ext || game.state.interior) return;
    const p = game.player.position;
    for (const a of axes(sb)) {
      const over = ((a.key === 'x' ? p.x : p.z) - a.limit) * a.sign;
      if (over <= 0) continue;
      const next = a.limit + a.sign * softPush(over, Math.min(dt, 1));
      if (a.key === 'x') p.x = next; else p.z = next;
      pushes++;
      if (over > 1.5 && time - toastAt > 12) {
        toastAt = time;
        game.bus.emit('ui:toast', { text: `This is the ${a.label} edge of the mapped campus — turning you back toward UCLA.`, ms: 3200 });
      }
    }
  });

  Object.assign(ctx.testApi, {
    /** Soft boundary of the current zone: { softBounds, beyond (is the player past it), pushes (frames pushed so far), doorsBeyond }. */
    softBoundsInfo: () => {
      const zone = game.currentZone(), p = game.player.position;
      const doorsBeyond = zone ? (game.exterior()?.doors ?? []).filter((d) => beyond(zone, d.frame.x, d.frame.z)).map((d) => ({ buildingId: d.building.id, entranceIndex: d.entranceIndex, prompt: !!game.interactions.get(`entrance:${d.building.id}:${d.entranceIndex}`) })) : [];
      return { softBounds: zone?.softBounds ?? null, beyond: zone ? beyond(zone, p.x, p.z) : false, pushes, doorsBeyond };
    },
  });
}
