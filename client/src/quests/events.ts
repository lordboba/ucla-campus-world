// connectQuestEvents: maps the game's event bus onto the QuestManager. Written against a minimal
// `on(type, fn)` interface so it works with core/events.ts EventBus (and with a fake bus in tests) without
// importing it. Existing events are consumed as they are; the NEW events listed in QuestBusEvents are the
// ones other feature modules emit (or the integrator emits on their behalf from their callbacks).
import type { GameState, PlayerState } from '../../../shared/types.ts';
import { stampKey, isStampCategory } from '../../../shared/quests.ts';
import type { QuestEvent, S2CQuest } from '../../../shared/quests.ts';
import type { QuestManager } from './manager.ts';

/** Anything with a typed-or-untyped `on`; the return value (an unsubscribe function) is used when present. */
export interface BusLike {
  // `any` on purpose: this must accept both the generic EventBus<GameEvents>.on and a plain (string, fn) emitter
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(type: any, fn: (payload: any) => void): unknown;
}

/**
 * New bus events understood by the adapter. Merge into GameEvents (core/events.ts) at integration time:
 *   interface GameEvents extends QuestBusEvents { ... }
 */
export interface QuestBusEvents {
  /** A ready-made QuestEvent from any module (escape hatch; everything below is sugar for this). */
  'quest:event': { event: QuestEvent };
  /** An S2CQuest frame from the socket (net layer: route every frame whose `t` it does not know here). */
  'quest:server': { msg: S2CQuest };
  /** Ask the quest UI to open / close / toggle the board (in-world quest boards, a HUD button elsewhere). */
  'quest:board': { open?: boolean };
  /** Interior scenes: the player walked into a building / classroom / dorm room. */
  'building:entered': { buildingId: string };
  'room:entered': { classroomId: string };
  'dorm:room-entered': { dormId: string; room: string | number };
  /** POI / Rose Bowl seat section reached (proximity or use). */
  'poi:reached': { poiId: string };
  'section:reached': { sectionId: string };
  /** Stamp book: a stamp was collected. Either the full key ("tunnel:ts-03") or category + id. */
  'stamp:collected': { key?: string; category?: string; id?: string };
  /** A plaque was read: fact place id (Building.id / "place/<slug>"), POI id or landmark id. */
  'plaque:read': { id: string };
  /** Traversal: a time-trial ring was flown through. */
  'traversal:checkpoint': { index: number };
  /** The move-in cart (or any quest prop) was used: id 'cart'. */
  'quest:use': { id: string };
}

export interface ConnectOptions {
  /** Opens the board for 'quest:board' events and for interactables of kind 'questBoard'. */
  ui?: { openBoard(): void; closeAll?(): void; toggleBoard?(): void };
  /**
   * Translate a scene id into quest events. Default: "exterior:<zone>" -> entered-zone,
   * "interior:<buildingId>" -> entered-building; anything else -> nothing.
   */
  mapScene?: (id: string, previous: string | null) => QuestEvent[] | null;
  /** Interactable kinds whose use should NOT be reported as { t: 'interacted' } (default: entrance, busStop). */
  ignoreKinds?: readonly string[];
  /**
   * Feed the legacy 'net:game' frame to the manager's own Class Rush tracker (default true). The integrated game
   * passes false: its base RushMode (game/rushMode.ts) stays the one Class Rush implementation (banner, waypoint,
   * claim, offline rounds) and the manager only holds the opt-in (board card + rush:opt).
   */
  legacyRush?: boolean;
}

const DEFAULT_IGNORED = ['entrance', 'busStop'];

export function defaultMapScene(id: string): QuestEvent[] {
  if (id.startsWith('exterior:')) {
    const zone = id.slice('exterior:'.length);
    return zone === 'ucla' || zone === 'rosebowl' || zone === 'jrs' ? [{ t: 'entered-zone', zone }] : [];
  }
  if (id.startsWith('interior:')) return [{ t: 'entered-building', buildingId: id.slice('interior:'.length) }];
  return [];
}

/** "fact:way/123" -> "way/123", "poi:node/5" -> "node/5", "plaque:royce-hall" -> "royce-hall"; other ids unchanged. */
export function interactTargetId(id: string): string {
  const m = /^(?:fact|poi|plaque|landmark|quest):(.+)$/.exec(id);
  return m ? m[1] : id;
}

/**
 * Subscribes the manager to the bus. Returns a function that removes every subscription.
 * Nothing here blocks or handles an 'interact' except for quest boards (kind 'questBoard'), so the game's
 * own handlers keep working unchanged.
 */
export function connectQuestEvents(bus: BusLike, manager: QuestManager, opts: ConnectOptions = {}): () => void {
  const offs: (() => void)[] = [];
  const on = <T>(type: string, fn: (p: T) => void): void => {
    const guarded = (p: T): void => { if (p !== null && typeof p === 'object') fn(p); };
    const off = (bus.on as unknown as (this: BusLike, t: string, f: (p: T) => void) => unknown).call(bus, type, guarded);
    if (typeof off === 'function') offs.push(off as () => void);
  };
  const ignored = opts.ignoreKinds ?? DEFAULT_IGNORED;
  const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

  // ---- existing bus events (core/events.ts)
  on<{ id: string; previous: string | null }>('scene:changed', (p) => {
    if (!str(p.id)) return;
    const evs = opts.mapScene ? opts.mapScene(p.id, p.previous ?? null) ?? defaultMapScene(p.id) : defaultMapScene(p.id);
    for (const ev of evs) manager.feed(ev);
  });
  on<{ target: { id: string; kind: string } | null; handled: boolean }>('interact', (p) => {
    const t = p.target;
    if (!t || !str(t.id)) return;
    if (t.kind === 'questBoard') { p.handled = true; opts.ui?.openBoard(); return; }
    if (ignored.includes(t.kind)) return;
    if (t.kind === 'poi') manager.feed({ t: 'reached-poi', poiId: interactTargetId(t.id) });
    manager.feedInteraction(interactTargetId(t.id));
  });
  on<{ status: string }>('net:status', (p) => { manager.setOnline(p.status === 'online'); });
  on<{ id: string; players: PlayerState[] }>('net:welcome', (p) => {
    if (str(p.id)) manager.setPlayerId(p.id);
    if (Array.isArray(p.players)) manager.setPlayers(p.players);
    manager.setOnline(true);
  });
  on<{ player: PlayerState }>('net:joined', (p) => { if (p.player && str(p.player.id)) manager.upsertPlayer(p.player.id, p.player.name); });
  on<{ players: PlayerState[] }>('net:snap', (p) => { if (Array.isArray(p.players)) manager.setPlayers(p.players); });
  if (opts.legacyRush !== false) on<{ game: GameState; event?: 'round-start' | 'round-won' | 'round-timeout' }>('net:game', (p) => { if (p.game) manager.handleLegacyGame(p.game, p.event); });

  // ---- new events (QuestBusEvents)
  on<QuestBusEvents['quest:event']>('quest:event', (p) => { if (p.event && str(p.event.t)) manager.feed(p.event); });
  on<QuestBusEvents['quest:server']>('quest:server', (p) => { if (p.msg) manager.handleServer(p.msg); });
  on<QuestBusEvents['quest:board']>('quest:board', (p) => {
    if (p.open === false) opts.ui?.closeAll?.();
    else if (p.open === undefined && opts.ui?.toggleBoard) opts.ui.toggleBoard();
    else opts.ui?.openBoard();
  });
  on<QuestBusEvents['building:entered']>('building:entered', (p) => { if (str(p.buildingId)) manager.feed({ t: 'entered-building', buildingId: p.buildingId }); });
  on<QuestBusEvents['room:entered']>('room:entered', (p) => { if (str(p.classroomId)) manager.feed({ t: 'entered-room', classroomId: p.classroomId }); });
  on<QuestBusEvents['dorm:room-entered']>('dorm:room-entered', (p) => {
    if (str(p.dormId) && (str(p.room) || typeof p.room === 'number')) manager.feed({ t: 'entered-dorm-room', dormId: p.dormId, room: String(p.room) });
  });
  on<QuestBusEvents['poi:reached']>('poi:reached', (p) => { if (str(p.poiId)) manager.feed({ t: 'reached-poi', poiId: p.poiId }); });
  on<QuestBusEvents['section:reached']>('section:reached', (p) => { if (str(p.sectionId)) manager.feed({ t: 'reached-section', sectionId: p.sectionId }); });
  on<QuestBusEvents['stamp:collected']>('stamp:collected', (p) => {
    const key = str(p.key) ? p.key : str(p.category) && str(p.id) && isStampCategory(p.category) ? stampKey(p.category, p.id) : null;
    if (key !== null) manager.feed({ t: 'collected', stampKey: key });
  });
  on<QuestBusEvents['plaque:read']>('plaque:read', (p) => { if (str(p.id)) manager.feedInteraction(interactTargetId(p.id)); });
  on<QuestBusEvents['traversal:checkpoint']>('traversal:checkpoint', (p) => {
    if (Number.isInteger(p.index) && p.index >= 0) manager.feed({ t: 'checkpoint', index: p.index });
  });
  on<QuestBusEvents['quest:use']>('quest:use', (p) => { if (str(p.id)) manager.feedInteraction(p.id); });

  return () => { for (const off of offs.splice(0)) off(); };
}

/**
 * Network half for hosts that expose the socket directly instead of the bus: `onMessage` must call the
 * given function with every decoded server frame (non-quest frames are ignored by the manager).
 */
export function connectQuestNet(net: { onMessage(fn: (msg: unknown) => void): unknown }, manager: QuestManager): () => void {
  const off = net.onMessage((msg) => {
    if (msg !== null && typeof msg === 'object' && typeof (msg as { t?: unknown }).t === 'string') manager.handleServer(msg as S2CQuest);
  });
  return typeof off === 'function' ? (off as () => void) : () => { /* nothing to undo */ };
}
