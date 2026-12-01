// Minigame leaderboards through the Hub (server/src/minigames): point boards, ghost-checked time boards,
// the course wire of swing trials, relocation rule, frame size. Integration coverage: client/e2e/minigames.cjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { courseFromWire, courseToWire, courseWireId, FREE_THROW_MAX_SCORE, type MiniCourseWire, type TrialCourse } from '../../shared/minigames.ts';
import { encodeGhost, type GhostFrame } from '../../shared/replay.ts';
import type { S2C } from '../../shared/types.ts';
import { Hub } from '../src/hub.ts';

function setup() {
  const ctx = { t: 5_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [] });
  const client = (name: string) => {
    const out: S2C[] = [];
    const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
    const send = (m: unknown) => hub.message(conn, JSON.stringify(m));
    send({ t: 'join', name, color: '#2774ae' });
    send({ t: 'state', zone: 'ucla', interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' });
    const mini = () => out.splice(0).filter((m) => m.t.startsWith('mini:') || m.t === 'error') as Array<Record<string, unknown>>;
    return { conn, send, mini };
  };
  return { ctx, hub, client };
}

/** A straight 300 m course of four rings and a ghost that flies it at `speed` m/s (10 Hz samples). */
function courseAndGhost(speed: number): { wire: MiniCourseWire; course: TrialCourse; ghost: string; ms: number } {
  const wire = courseToWire({ checkpoints: [0, 100, 200, 300].map((x) => ({ pos: [x, 10, 0] as [number, number, number], radius: 8 })), medals: { goldMs: 20_000, silverMs: 30_000, bronzeMs: 60_000 } });
  const course = courseFromWire(wire)!;
  const ms = Math.round((300 / speed) * 1000), frames: GhostFrame[] = [];
  for (let i = 0; i <= Math.ceil(ms / 100); i++) frames.push({ pos: [Math.min(300, (i / 10) * speed), 10, 0], yaw: 0, anim: 'swing', grapple: null });
  return { wire, course, ghost: encodeGhost(frames, ms), ms };
}

test('mini: point boards accept plausible scores, keep the best per name and answer mini:top', () => {
  const { ctx, client } = setup();
  const a = client('Ann'), b = client('Bob');
  a.send({ t: 'mini:submit', boardId: 'free-throw', score: 80 });
  assert.deepEqual(a.mini(), [{ t: 'mini:submitted', boardId: 'free-throw', accepted: true, rank: 1, best: 80 }]);
  a.send({ t: 'mini:submit', boardId: 'free-throw', score: 90 });           // inside the 3 s cooldown
  assert.equal(a.mini()[0]!.reason, 'too many submissions');
  ctx.t += 4000;
  a.send({ t: 'mini:submit', boardId: 'free-throw', score: FREE_THROW_MAX_SCORE + 1 });
  assert.equal(a.mini()[0]!.accepted, false);                               // more than the rules allow
  b.send({ t: 'mini:submit', boardId: 'free-throw', score: 120 });
  b.mini();
  b.send({ t: 'mini:top', boardId: 'free-throw', n: 5 });
  const top = b.mini()[0] as { entries: { name: string; score: number; medal?: string }[]; you?: { rank: number } };
  assert.deepEqual(top.entries.map((e) => [e.name, e.score, e.medal]), [['Bob', 120, 'gold'], ['Ann', 80, 'silver']]);
  assert.equal(top.you?.rank, 1);
  a.send({ t: 'mini:submit', boardId: 'free-throw:x', score: 5 });          // point boards have no sub-boards
  assert.equal(a.mini()[0]!.accepted, false);
});

test('mini: a swing-trial run needs its course (hash-bound to the board) and a ghost that flies it', () => {
  const { ctx, client } = setup();
  const a = client('Ann'), b = client('Bob');
  const { wire, ghost, ms } = courseAndGhost(20);
  const boardId = `swing-trial:${courseWireId(wire)}`;
  ctx.t += 60_000;                                                           // the first state report (a "relocation") is long ago
  a.send({ t: 'mini:submit', boardId, score: ms, course: wire });
  assert.match(String(a.mini()[0]!.reason), /ghost is required/);
  ctx.t += 4000;
  a.send({ t: 'mini:submit', boardId: 'swing-trial:cother', score: ms, ghost, course: wire });
  assert.match(String(a.mini()[0]!.reason), /does not match/);
  ctx.t += 4000;
  a.send({ t: 'mini:submit', boardId, score: 3000, ghost, course: wire });   // 300 m in 3 s
  assert.equal(a.mini()[0]!.accepted, false);
  ctx.t += 4000;
  const frame = JSON.stringify({ t: 'mini:submit', boardId, score: ms, ghost, course: wire });
  a.send(JSON.parse(frame));
  assert.deepEqual(a.mini(), [{ t: 'mini:submitted', boardId, accepted: true, rank: 1, best: ms }]);
  b.send({ t: 'mini:top', boardId });
  const top = b.mini()[0] as { scoreKind: string; entries: { name: string; score: number; hasGhost?: boolean; medal?: string }[] };
  assert.equal(top.scoreKind, 'time');
  assert.deepEqual(top.entries.map((e) => [e.name, e.score, e.hasGhost, e.medal]), [['Ann', ms, true, 'gold']]);
  b.send({ t: 'mini:ghost', boardId, name: 'Ann' });
  assert.equal(b.mini()[0]!.ghost, ghost);
  b.send({ t: 'mini:ghost', boardId, name: 'Nobody' });
  assert.equal(b.mini()[0]!.ghost, null);
});

test('mini: a run with a relocation inside it is not eligible; big ghost frames pass, other big frames do not', () => {
  const { ctx, client } = setup();
  const a = client('Ann');
  const { wire, ghost, ms } = courseAndGhost(20);
  const boardId = `swing-trial:${courseWireId(wire)}`;
  ctx.t += 60_000;
  // a bus ride (interior change) 5 s ago, during the 15 s run
  a.send({ t: 'state', zone: 'ucla', interior: 'bus:ride', room: null, p: [0, 0, 0], yaw: 0, anim: 'bus' });
  ctx.t += 5000;
  a.send({ t: 'mini:submit', boardId, score: ms, ghost, course: wire });
  assert.match(String(a.mini()[0]!.reason), /not eligible/);
  ctx.t += 60_000;
  // a position jump the hub refuses as a teleport counts as well
  a.send({ t: 'state', zone: 'ucla', interior: 'bus:ride', room: null, p: [4000, 0, 0], yaw: 0, anim: 'idle' });
  ctx.t += 4000;
  a.send({ t: 'mini:submit', boardId, score: ms, ghost, course: wire });
  assert.match(String(a.mini()[0]!.reason), /not eligible/);
  ctx.t += 60_000;
  const big = `${ghost}${'A'.repeat(6000)}`;                                 // > 4096 bytes: only mini frames may be this large
  a.send({ t: 'mini:submit', boardId, score: ms, ghost: big, course: wire });
  assert.equal(a.mini()[0]!.t, 'mini:submitted');                           // parsed and judged (the padded ghost is refused), not "message too large"
  a.send({ t: 'join', name: 'x'.repeat(6000), color: '' });
  assert.equal(a.mini()[0]!.message, 'message too large');
});
