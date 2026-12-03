// Fake hub for the quests tests (server/test/quests-*.test.ts): fake clock, roster and an outbox. Not used at runtime.
import type { S2CQuest } from '../../../shared/quests.ts';
import type { PlayerState, ZoneId } from '../../../shared/types.ts';
import { ClassRush } from '../game.ts';
import { QuestServer, fixtureActivityConfigs, type ActivityConfigs, type QuestServerOptions } from './index.ts';

export const BUILDING = { id: 'way/100', name: 'Test Hall', classroomIds: ['TEST-101', 'TEST-102', 'TEST-201', 'TEST-202'] };

export interface Sent { to: string; msg: S2CQuest }

export function setup(opts: { configs?: ActivityConfigs; rush?: boolean; server?: Partial<QuestServerOptions>; roundMs?: number } = {}) {
  const ctx = { t: 1_000_000, r: 0 };
  const players = new Map<string, PlayerState>();
  const sent: Sent[] = [];
  const game = new ClassRush({
    now: () => ctx.t, random: () => ctx.r,
    classrooms: () => [{ id: 'A-1', osmBuildingId: 'way/1' }, { id: 'B-2', osmBuildingId: 'way/2' }],
    ...(opts.roundMs !== undefined ? { roundMs: opts.roundMs } : {}),
  });
  const qs = new QuestServer({
    host: {
      send: (to, msg) => { if (players.has(to)) sent.push({ to, msg: structuredClone(msg) }); },
      broadcast: (msg, filter) => { for (const id of players.keys()) if (!filter || filter(id)) sent.push({ to: id, msg: structuredClone(msg) }); },
      getPlayer: (id) => players.get(id) ?? null,
      playerCount: () => players.size,
      now: () => ctx.t,
      random: () => ctx.r,
    },
    configs: opts.configs ?? fixtureActivityConfigs({ bearPos: [0, 0], buildings: [BUILDING] }),
    ...(opts.rush === false ? {} : { rush: game }),
    ...opts.server,
  });
  const add = (id: string, name = id.toUpperCase()): PlayerState => {
    const p: PlayerState = { id, name, color: '#2774ae', zone: 'ucla', interior: null, room: null, p: [100, 0, 100], yaw: 0, anim: 'idle' };
    players.set(id, p);
    return p;
  };
  /** Mimics the hub's 'state' case: mutate the roster entry, then notify the quest server. */
  const move = (id: string, patch: Partial<Pick<PlayerState, 'zone' | 'interior' | 'room' | 'p'>>): void => {
    const p = players.get(id)!;
    Object.assign(p, patch);
    qs.onPlayerState(id, p);
  };
  const at = (id: string, x: number, z: number, zone: ZoneId = 'ucla'): void => move(id, { zone, interior: null, room: null, p: [x, 0, z] });
  const drop = (id: string): void => { qs.onLeave(id); players.delete(id); };
  /** Messages delivered since the last call (optionally only those for one player / of one type). */
  const take = (to?: string): S2CQuest[] => {
    const out = sent.filter((s) => to === undefined || s.to === to).map((s) => s.msg);
    if (to === undefined) sent.length = 0;
    else for (let i = sent.length - 1; i >= 0; i--) if (sent[i]!.to === to) sent.splice(i, 1);
    return out;
  };
  const clear = (): void => { sent.length = 0; };
  const of = <T extends S2CQuest['t']>(msgs: S2CQuest[], t: T): Extract<S2CQuest, { t: T }>[] =>
    msgs.filter((m): m is Extract<S2CQuest, { t: T }> => m.t === t);
  /** Advance the fake clock in 1 s steps, ticking the server like the hub would. */
  const run = (ms: number): void => {
    let left = ms;
    while (left > 0) { const d = Math.min(1_000, left); ctx.t += d; left -= d; qs.tick(ctx.t); }
  };
  return { ctx, players, sent, game, qs, add, move, at, drop, take, clear, of, run };
}
