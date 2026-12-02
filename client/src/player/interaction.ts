// Interaction system: things the player can walk up to and "use" with E.
// Scenes register Interactables (entrances, bus stops; later: classroom doors,
// seats, the bus...). Each frame the nearest one in reach becomes the focus;
// focus changes emit 'interact:focus' (the HUD shows the prompt) and pressing E
// emits 'interact' with { target, handled:false } — whoever acts on it sets handled.

import type { GameBus } from '../core/events.ts';
import { cellKey } from '../core/math.ts';

export interface Interactable {
  /** Unique id, e.g. "entrance:way/123:0" or "bus:node/456". */
  id: string;
  /** 'entrance' | 'busStop' are produced by the exterior scene; add your own kinds freely. */
  kind: string;
  x: number; z: number;
  /** Reach in metres (horizontal). */
  radius: number;
  /** Shown as "E — <prompt>". */
  prompt: string;
  /** Group key for bulk removal, normally the scene id. */
  owner: string;
  /** Kind-specific payload (see EntranceData / BusStopData in world/exteriorScene.ts). */
  data?: unknown;
}

const CELL = 8;

/**
 * Head start (metres) of a kind when several interactables are in reach: the nearest wins, but transport and doors
 * count as this much nearer than they are — at a bus stop with a fact plaque next to the pole, E takes the bus unless
 * the player stands clearly closer to the plaque (which stays readable from its far side).
 */
export const KIND_BIAS: Readonly<Record<string, number>> = { busStop: 2.5, entrance: 1.5, 'tunnel-entrance': 1.5, door: 1, exit: 1, 'room:exit': 1 };

export class InteractionSystem {
  focus: Interactable | null = null;
  enabled = true;
  private cells = new Map<number, Interactable[]>();
  private byId = new Map<string, Interactable>();

  constructor(private bus: GameBus) {}

  // numeric keys: nearest() runs every frame and must not build strings
  private key(x: number, z: number): number { return cellKey(Math.floor(x / CELL), Math.floor(z / CELL)); }

  add(item: Interactable): void {
    if (this.byId.has(item.id)) this.remove(item.id);
    this.byId.set(item.id, item);
    const k = this.key(item.x, item.z);
    const list = this.cells.get(k);
    if (list) list.push(item); else this.cells.set(k, [item]);
  }

  remove(id: string): void {
    const item = this.byId.get(id);
    if (!item) return;
    this.byId.delete(id);
    const k = this.key(item.x, item.z);
    const list = this.cells.get(k);
    if (list) { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); if (!list.length) this.cells.delete(k); }
    if (this.focus === item) this.setFocus(null);
  }

  removeByOwner(owner: string): void {
    for (const item of [...this.byId.values()]) if (item.owner === owner) this.remove(item.id);
  }

  get count(): number { return this.byId.size; }
  get(id: string): Interactable | undefined { return this.byId.get(id); }
  all(): IterableIterator<Interactable> { return this.byId.values(); }

  /** Nearest interactable whose radius contains (x, z) — after the head start of its kind (KIND_BIAS) — or null. */
  /** Every registered interactable whose kind passes `test` (the indoor minimap marks exits, stairs and lifts). */
  filter(test: (kind: string) => boolean): Interactable[] {
    const out: Interactable[] = [];
    for (const it of this.byId.values()) if (test(it.kind)) out.push(it);
    return out;
  }

  nearest(x: number, z: number): Interactable | null {
    let best: Interactable | null = null, bestD = Infinity;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const list = this.cells.get(cellKey(ix, iz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const it = list[i];
          const d = Math.hypot(it.x - x, it.z - z);
          if (d > it.radius) continue;
          const score = d - (KIND_BIAS[it.kind] ?? 0);
          if (score < bestD) { bestD = score; best = it; }
        }
      }
    }
    return best;
  }

  /** Call once per frame with the player position. */
  update(x: number, z: number): void {
    this.setFocus(this.enabled ? this.nearest(x, z) : null);
  }

  /** Fire the focused interactable (E key / touch button). Returns true when something handled it. */
  trigger(): boolean {
    if (!this.focus) return false;
    const ev = { target: this.focus, handled: false };
    this.bus.emit('interact', ev);
    return ev.handled;
  }

  private setFocus(next: Interactable | null): void {
    if (next === this.focus) return;
    this.focus = next;
    this.bus.emit('interact:focus', { target: next });
  }
}
