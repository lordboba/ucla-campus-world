import { describe, expect, it } from 'vitest';
import {
  boardActivity, boardSnippet, buildTunnelGraph, constrainToTunnels, courseFromTrialObjective, DASH, dashBot, dashCourse, dashMedals, FogOfWar, FREE_THROW_MAX_SCORE, generateDash,
  insertMiniEntry, MINI_LIMITS, minPlausibleMs, mulberry32, parseC2SMini, routePolyline, shortestTunnelPath, TRIAL_LIMITS, tunnelDistances, TunnelDash, validateRun, validateSubmission,
  type MiniBoardEntry, type TrialCourse,
} from '../../../shared/minigames.ts';
import { questDataFromFiles } from '../../../shared/quests/data.ts';
import { generateSwingTrial } from '../../../shared/quests/generators.ts';
import { decodeGhost, encodeGhost, GhostRecorder, type GhostFrame } from '../../../shared/replay.ts';
import type { ClassroomFile, FactFile, PoiFile, TunnelFile, Zone } from '../../../shared/types.ts';
import { Glider, gliderBot } from '../../src/minigames/glider.ts';
import { world } from './_data.ts';

const file = world<TunnelFile>('tunnels.json');
const g = buildTunnelGraph(file);

describe('tunnel graph (real tunnels.json)', () => {
  it('indexes every node and segment in short pieces; shortest paths: connected, symmetric, optimal against brute-force relaxation', () => {
    expect(g.nodes.size).toBe(file.nodes.length); expect(g.lines.length).toBe(file.segments.length);
    for (const p of g.pieces) expect(Math.hypot(p.bx - p.ax, p.bz - p.az)).toBeLessThanOrEqual(8.01);
    expect(g.pieces.reduce((s, p) => s + Math.hypot(p.bx - p.ax, p.bz - p.az), 0)).toBeCloseTo(file.segments.reduce((s, x) => s + x.length, 0), -1);
    const ids = [...g.nodes.keys()];
    const from = tunnelDistances(g, ids[0]!).dist;
    expect(from.size).toBe(ids.length);                                   // the graph is connected
    // Bellman-Ford as an independent reference
    const ref = new Map<string, number>(ids.map((id) => [id, Infinity])); ref.set(ids[0]!, 0);
    for (let pass = 0; pass < ids.length; pass++) for (const l of g.lines) { const a = ref.get(l.a)!, b = ref.get(l.b)!; if (a + l.length < b) ref.set(l.b, a + l.length); if (b + l.length < a) ref.set(l.a, b + l.length); }
    for (const id of ids) expect(from.get(id)!).toBeCloseTo(ref.get(id)!, 6);
    const a = ids[3]!, b = ids[ids.length - 4]!, c = ids[70]!;
    const ab = shortestTunnelPath(g, a, b)!, ba = shortestTunnelPath(g, b, a)!;
    expect(ab.length).toBeCloseTo(ba.length, 6);
    expect(ab.nodes[0]).toBe(a); expect(ab.nodes[ab.nodes.length - 1]).toBe(b);
    expect(shortestTunnelPath(g, a, c)!.length + shortestTunnelPath(g, c, b)!.length).toBeGreaterThanOrEqual(ab.length - 1e-6);
    const line = routePolyline(g, ab.nodes);
    let len = 0; for (let i = 1; i < line.length; i++) len += Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
    expect(len).toBeCloseTo(ab.length, 0);
    expect(shortestTunnelPath(g, a, 'nope')).toBeNull();
  });
  it('dashes: access -> stamp -> another access, par from the shortest route, deterministic', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = generateDash(g, seed)!;
      expect(g.nodes.get(p.startNode)!.kind).toBe('access');
      expect(p.legs.map((l) => l.kind)).toEqual(['stamp', 'exit']);
      expect(g.stamps.some((s) => s.nodeId === p.legs[0]!.targetNode)).toBe(true);
      expect(g.nodes.get(p.legs[1]!.targetNode)!.kind).toBe('access'); expect(p.legs[1]!.targetNode).not.toBe(p.startNode);
      expect(p.legs[0]!.pathM).toBeCloseTo(shortestTunnelPath(g, p.startNode, p.legs[0]!.targetNode)!.length, 6);
      expect(p.totalM).toBeCloseTo(p.legs[0]!.pathM + p.legs[1]!.pathM, 6);
      expect(p.totalM).toBeGreaterThan(150); expect(p.totalM).toBeLessThan(1000);
      expect(p.parMs).toBe(Math.round((p.totalM / 6.2 + 4) * 1000));
      expect(p.parMs).toBeGreaterThan((p.totalM / DASH.speed) * 1000);                // par is reachable at running speed...
      expect(p.parMs).toBeLessThan((p.totalM / DASH.speed) * 1000 * 1.35 + 4000);     // ...but only without wrong turns
      expect(p.medals.goldMs < p.medals.silverMs && p.medals.silverMs < p.medals.bronzeMs).toBe(true);
      expect(generateDash(g, seed)).toEqual(p);
      const dark = generateDash(g, seed, { variant: 'lights-out' })!;
      expect(dark.legs).toEqual(p.legs); expect(dark.parMs).toBeGreaterThan(p.parMs); expect(dark.courseId).not.toBe(p.courseId);
    }
    expect(dashMedals(620, 'normal').goldMs).toBe(104_000);
    expect(generateDash(buildTunnelGraph({ ...file, nodes: [], segments: [], stamps: [] }), 1)).toBeNull();
  });
  it('fog of war reveals only what is near; walls keep the runner in the tunnels', () => {
    const fog = new FogOfWar(g);
    const n = g.nodes.get(generateDash(g, 3)!.startNode)!;
    const first = fog.reveal(n.pos[0], n.pos[1], 30);
    expect(first).toBeGreaterThan(0); expect(fog.fraction).toBeLessThan(0.1);
    expect(fog.reveal(n.pos[0], n.pos[1], 30)).toBe(0);
    expect(new FogOfWar(g).reveal(n.pos[0], n.pos[1], 11)).toBeLessThan(first);
    const out = constrainToTunnels(g, [n.pos[0] + 40, n.pos[1] + 37]);
    let best = Infinity; for (const p of g.pieces) best = Math.min(best, Math.hypot((p.ax + p.bx) / 2 - out[0], (p.az + p.bz) / 2 - out[1]));
    expect(best).toBeLessThan(6);
  });
  it('a bot run finishes; its recorded ghost validates against the dash course; cheats do not', () => {
    const plan = generateDash(g, 12)!;
    const d = new TunnelDash(g, plan), rec = new GhostRecorder(), rng = mulberry32(1), st = { at: '', path: [] as [number, number][], visits: new Map<string, number>() };
    const kinds = new Set<string>();
    d.start();
    for (let i = 0; i < 60 * 600 && !d.done; i++) {
      const dir = dashBot(d, 1, rng, st);
      d.move(dir[0], dir[1], 1 / 60);
      for (const e of d.update(1 / 60)) kinds.add(e.kind);
      rec.push(d.ms, { pos: [d.pos[0], d.y + 1, d.pos[1]], yaw: d.yaw, anim: 'run' });
    }
    expect(d.done).toBe(true);
    expect([...kinds]).toEqual(expect.arrayContaining(['go', 'reveal', 'reached', 'finished']));
    expect(d.travelled).toBeGreaterThan(plan.totalM * 0.95); expect(d.travelled).toBeLessThan(plan.totalM * 1.1);
    expect(d.finishedMs!).toBeLessThan(plan.parMs);
    const course = dashCourse(g, plan), ghost = rec.finish(d.finishedMs!);
    expect(ghost.length).toBeLessThan((d.finishedMs! / 60_000) * 10_000 + 400);
    expect(validateRun(course, { ms: d.finishedMs!, ghost })).toBeNull();
    expect(validateRun(course, { ms: d.finishedMs! - 5000, ghost })).toMatch(/ghost (time|length) does not match/);
    expect(validateRun(course, { ms: (plan.totalM / 40) * 1000 })).toBe('faster than possible');
    expect(d.result(ghost)).toMatchObject({ completed: true, scoreKind: 'time', boardId: `tunnel-dash:${plan.courseId}` });
    expect(d.dropGlowStick()).toBe(false);                    // finished
    const fresh = new TunnelDash(g, plan); fresh.start();
    expect(fresh.dropGlowStick()).toBe(true); expect(fresh.dropGlowStick()).toBe(false); expect(fresh.glowLeft).toBe(DASH.glowSticks - 1);
  });
});

describe('time-trial validation (course from the real quest generator)', () => {
  const data = questDataFromFiles({ ucla: world<Zone>('ucla.json'), classrooms: world<ClassroomFile>('classrooms.json'), facts: world<FactFile>('facts.json'), pois: world<PoiFile>('pois.json'), tunnels: file });
  const obj = generateSwingTrial(data, 7).quest!.objectives[0]!;
  if (obj.kind !== 'time-trial') throw new Error('expected a time trial');
  const course: TrialCourse = courseFromTrialObjective(obj, () => 0);

  function fly(skill: number): { ms: number; ghost: string } {
    const gl = new Glider(), rec = new GhostRecorder(), rng = mulberry32(3), st = { jx: 0, jy: 0, jz: 0, index: -1 };
    gl.placeAtStart(course);
    let next = 0, start = -1, t = 0;
    for (let i = 0; i < 60 * 400 && next < course.checkpoints.length; i++) {
      const o = gliderBot(gl, course.checkpoints[next]!.pos, skill, rng, st, next);
      gl.step(1 / 60, o[0], o[1], o[2] > 0); t += 1000 / 60;
      const c = course.checkpoints[next]!;
      if (Math.hypot(gl.pos[0] - c.pos[0], gl.pos[1] - c.pos[1], gl.pos[2] - c.pos[2]) <= c.radius) { if (next === 0) start = t; next++; }
      if (start >= 0) rec.push(t - start, { pos: gl.pos, yaw: gl.yaw, anim: 'swing' });
    }
    expect(next).toBe(course.checkpoints.length);
    return { ms: Math.round(t - start), ghost: rec.finish(t - start) };
  }

  it('the course mirrors the objective; an honest run validates with its ghost; a better pilot is faster', () => {
    expect(course.checkpoints).toHaveLength(obj.checkpoints.length);
    expect(course.lengthM).toBeCloseTo(obj.distance, -1);
    expect(course.medals).toEqual(obj.medals);
    expect(courseFromTrialObjective(obj, () => 100).checkpoints[0]!.pos[1]).toBe(course.checkpoints[0]!.pos[1] + 100);
    expect(courseFromTrialObjective(obj, () => 0).id).toBe(course.id);
    expect(minPlausibleMs(course)).toBeLessThan((course.lengthM / TRIAL_LIMITS.maxSpeed) * 1000);
    const good = fly(1), poor = fly(0.2);
    expect(validateRun(course, good)).toBeNull();
    expect(validateRun(course, poor)).toBeNull();
    expect(validateRun(course, { ms: good.ms })).toBeNull();
    expect(good.ms).toBeLessThan(poor.ms);
    expect(good.ms).toBeLessThan(course.medals.silverMs);
  });
  it('rejects impossible or doctored runs', () => {
    const run = fly(1);
    const g0 = decodeGhost(run.ghost)!;
    const frames = (map: (f: GhostFrame, i: number) => GhostFrame | null): string => {
      const out: GhostFrame[] = [];
      for (let i = 0; i < g0.count; i++) { const f = map({ pos: [g0.x[i]!, g0.y[i]!, g0.z[i]!], yaw: g0.yaw[i]! }, i); if (f) out.push(f); }
      return encodeGhost(out, run.ms);
    };
    expect(validateRun(course, { ms: minPlausibleMs(course) - 1 })).toBe('faster than possible');
    for (const ms of [0, NaN, '12000']) expect(validateRun(course, { ms })).toBe('bad time');
    for (const ms of [-1, Infinity, null]) expect(validateRun(course, { ms })).not.toBeNull();
    expect(validateRun(course, { ms: TRIAL_LIMITS.maxMs + 1 })).toBe('run too long');
    expect(validateRun(course, { ms: run.ms, ghost: 'AAAA' })).toBe('ghost does not decode');
    expect(validateRun(course, { ms: run.ms, ghost: 7 })).toBe('ghost too large');
    expect(validateRun(course, { ms: run.ms, ghost: 'A'.repeat(TRIAL_LIMITS.maxGhostChars + 4) })).toBe('ghost too large');
    // two of every three samples dropped = three times the speed
    expect(validateRun(course, { ms: Math.round(run.ms / 3), ghost: frames((f, i) => (i % 3 ? null : f)) })).toMatch(/faster than possible|ghost moves faster/);
    // claims a faster time than the ghost shows
    expect(validateRun(course, { ms: run.ms - 3000, ghost: run.ghost })).toMatch(/ghost (time|length) does not match/);
    expect(validateRun(course, { ms: run.ms + 3000, ghost: run.ghost })).not.toBeNull();
    expect(validateRun(course, { ms: run.ms, ghost: run.ghost.slice(0, -4) })).not.toBeNull();
    // dodges one ring (flies 60 m above it)
    const c3 = course.checkpoints[3]!.pos;
    expect(validateRun(course, { ms: run.ms, ghost: frames((f) => (Math.hypot(f.pos[0] - c3[0], f.pos[2] - c3[2]) < 30 ? { ...f, pos: [f.pos[0], f.pos[1] + 60, f.pos[2]] } : f)) })).toMatch(/misses checkpoint 4|teleports|faster/);
    // teleports from the middle to the end
    expect(validateRun(course, { ms: run.ms, ghost: frames((f, i) => (i > g0.count / 2 ? { ...f, pos: [g0.x[g0.count - 1]!, g0.y[g0.count - 1]!, g0.z[g0.count - 1]!] } : f)) })).toMatch(/teleports|faster|misses/);
    // rings in reverse order
    expect(validateRun({ ...course, checkpoints: course.checkpoints.slice().reverse() }, run)).toMatch(/misses checkpoint/);
  });
});

describe('leaderboard protocol', () => {
  it('parses strictly', () => {
    expect(parseC2SMini({ t: 'mini:submit', boardId: 'free-throw', score: 40, junk: 1 })).toEqual({ t: 'mini:submit', boardId: 'free-throw', score: 40 });
    expect(parseC2SMini({ t: 'mini:top', boardId: 'swing-trial:trial-abc', n: 10 })).toEqual({ t: 'mini:top', boardId: 'swing-trial:trial-abc', n: 10 });
    expect(parseC2SMini({ t: 'mini:ghost', boardId: 'tunnel-dash:dash-normal-c', name: 'Ada' })).toEqual({ t: 'mini:ghost', boardId: 'tunnel-dash:dash-normal-c', name: 'Ada' });
    for (const bad of [null, 5, {}, { t: 'mini:submit', boardId: 'chess', score: 1 }, { t: 'mini:submit', boardId: 'free-throw', score: -1 }, { t: 'mini:submit', boardId: 'free-throw', score: NaN },
      { t: 'mini:submit', boardId: 'free-throw', score: 1, seed: 1.5 }, { t: 'mini:submit', boardId: 'free-throw', score: 1, ghost: 5 }, { t: 'mini:top', boardId: 'free-throw', n: 500 },
      { t: 'mini:top', boardId: 'free throw!' }, { t: 'mini:ghost', boardId: 'free-throw', name: '' }, { t: 'mini:submit', boardId: `free-throw:${'x'.repeat(90)}`, score: 1 }, { t: 'quest:done' },
      'x', [], { t: 'mini:submit' }, { t: 'mini:submit', boardId: 'free-throw' }, { t: 'mini:submit', boardId: 'free-throw\n', score: 1 }, { t: 'mini:submit', boardId: ['free-throw'], score: 1 },
      { t: 'mini:top', boardId: 'free-throw', n: 0 }, { t: 'mini:ghost', boardId: 'swing-trial:a' }, { t: 'constructor', boardId: 'free-throw' }, { t: '__proto__', boardId: 'free-throw' }]) expect(parseC2SMini(bad)).toBeNull();
    const clean = parseC2SMini({ t: 'mini:submit', boardId: 'free-throw', score: 12, extra: 'dropped', __proto__: { evil: 1 } })!;
    expect(Object.keys(clean).sort()).toEqual(['boardId', 'score', 't']);
    expect(boardActivity('scavenger-hunt:2026-11-30:5')).toBe('scavenger-hunt'); expect(boardActivity('nope')).toBeNull();
  });
  it('validates point scores against what the rules allow', () => {
    const HIGH = 'score higher than the rules allow';
    const cases: [string, number, string | undefined, string | null][] = [
      ['free-throw', 120, undefined, null], ['free-throw', FREE_THROW_MAX_SCORE + 1, undefined, HIGH], ['free-throw', 12.5, undefined, 'score must be a whole number'],
      ['field-goal', 2040, undefined, null], ['field-goal', 2041, undefined, HIGH], ['home-run-derby', 99_999, undefined, HIGH],
      // the hunt bound follows the chain length in the board id
      ['scavenger-hunt:free:5', 5000, undefined, null], ['scavenger-hunt:free:5', 5001, undefined, HIGH], ['scavenger-hunt:2026-11-30:20', 20_000, undefined, null],
      ['scavenger-hunt:2026-11-30:20', 20_001, undefined, HIGH], ['scavenger-hunt', 20_001, undefined, HIGH], ['scavenger-hunt:free:999', 21_000, undefined, HIGH],
      ['free-throw', 10, 'AAAA', 'this board takes no ghost'], ['swing-trial:x', 500, undefined, 'implausible time'],
      ['swing-trial:x', 20_000, 'AAAA', 'ghost does not decode'], ['swing-trial:x', 20_000, undefined, null],
      // regression (fun review r1): a zero-point field-goal round was submitted and shown as "1st"
      ['field-goal', 0, undefined, 'no points scored'], ['free-throw', 0, undefined, 'no points scored'],
    ];
    for (const [boardId, score, ghost, want] of cases) {
      const got = validateSubmission({ t: 'mini:submit', boardId, score, ...(ghost ? { ghost } : {}) });
      expect(got, `${boardId} ${score}`).toBe(want);
    }
  });
  it('boards: best first, one row per name, capped, ghosts only near the top', () => {
    let pts: MiniBoardEntry[] = [];
    for (const [name, score] of [['a', 10], ['b', 30], ['a', 5], ['a', 40], ['c', 30]] as const) pts = insertMiniEntry(pts, { name, score, at: pts.length }, 'points').entries;
    expect(pts.map((e) => `${e.name}:${e.score}`)).toEqual(['a:40', 'b:30', 'c:30']);
    expect(insertMiniEntry(pts, { name: 'b', score: 20, at: 9 }, 'points')).toMatchObject({ improved: false, rank: 2 });
    let time: MiniBoardEntry[] = [];
    for (let i = 0; i < 70; i++) time = insertMiniEntry(time, { name: `p${i}`, score: 100_000 - i * 10, at: i, hasGhost: true }, 'time').entries;
    expect(time).toHaveLength(MINI_LIMITS.boardSize);
    expect(time[0]!.name).toBe('p69');
    expect(time.filter((e) => e.hasGhost)).toHaveLength(MINI_LIMITS.ghostsKept);
    expect(insertMiniEntry(time, { name: 'slow', score: 9e6, at: 1 }, 'time').rank).toBe(0);
    const snip = boardSnippet(time, 'p30', 5);
    expect(snip).toHaveLength(6); expect(snip[5]).toMatchObject({ rank: 40, me: true });
    expect(boardSnippet(time, 'p69', 5)[0]).toMatchObject({ rank: 1, me: true });
    // fuzzed duplicate / over-long names never corrupt the order or the caps
    let list: MiniBoardEntry[] = [];
    const rng = mulberry32(3);
    for (let i = 0; i < 300; i++) list = insertMiniEntry(list, { name: `p${Math.floor(rng() * 80)}`.padEnd(Math.floor(rng() * 40), 'x'), score: Math.floor(rng() * 1000), at: i }, 'points').entries;
    expect(list.length).toBeLessThanOrEqual(MINI_LIMITS.boardSize);
    for (let i = 1; i < list.length; i++) expect(list[i - 1]!.score).toBeGreaterThanOrEqual(list[i]!.score);
    expect(new Set(list.map((e) => e.name)).size).toBe(list.length);
    for (const e of list) expect(e.name.length).toBeLessThanOrEqual(MINI_LIMITS.nameMaxLen);
  });
});

describe('swing-trial course wire (the course travels with the submission, the board id is its hash)', () => {
  it('round-trips, binds the id to the content and refuses malformed / degenerate courses', async () => {
    const { courseFromWire, courseToWire, courseWireId, parseCourseWire } = await import('../../../shared/minigames.ts');
    const wire = courseToWire({ checkpoints: [{ pos: [0, 8.004, 0], radius: 8 }, { pos: [90, 8, 10], radius: 8 }, { pos: [180, 9, 0], radius: 8 }], medals: { goldMs: 20000, silverMs: 30000, bronzeMs: 50000 } });
    expect(wire.cps[0]).toEqual([0, 8, 0, 8]);                                  // quantised to 0.01 m
    const parsed = parseCourseWire(JSON.parse(JSON.stringify(wire)))!;
    expect(courseWireId(parsed)).toBe(courseWireId(wire));
    const course = courseFromWire(parsed)!;
    expect(course.id).toBe(courseWireId(wire));
    expect(course.checkpoints).toHaveLength(3);
    const moved = { ...wire, cps: wire.cps.map((c, i) => (i === 1 ? [c[0] + 1, c[1], c[2], c[3]] : c)) as typeof wire.cps };
    expect(courseWireId(moved)).not.toBe(courseWireId(wire));
    expect(parseCourseWire({ cps: [[0, 0, 0, 8]], medals: [1, 2, 3] })).toBeNull();                         // one ring
    expect(parseCourseWire({ cps: [[0, 0, 0, 8], [NaN, 0, 0, 8]], medals: [1, 2, 3] })).toBeNull();
    expect(parseCourseWire({ cps: wire.cps, medals: [3, 2, 1] })).toBeNull();                               // medal times must rise
    expect(courseFromWire({ cps: [[0, 0, 0, 8], [5, 0, 0, 8]], medals: [1000, 2000, 3000] })).toBeNull();   // 5 m is not a race
    const sub = parseC2SMini({ t: 'mini:submit', boardId: `swing-trial:${courseWireId(wire)}`, score: 20000, course: wire, extra: 1 });
    expect(sub && sub.t === 'mini:submit' && sub.course).toEqual(parsed);
    expect(parseC2SMini({ t: 'mini:submit', boardId: 'swing-trial:x', score: 20000, course: { cps: 'no' } })).toBeNull();
  });
});

describe('tunnel dash over many seeds', () => {
  it('24 seeds, both variants, 0-3 stamps: a plan with distinct nodes and positive legs every time', () => {
    for (let seed = 1; seed <= 24; seed++) {
      const plan = generateDash(g, seed * 104729, { variant: seed % 2 ? 'normal' : 'lights-out', stamps: seed % 4 })!;
      expect(plan).not.toBeNull();
      expect(plan.legs.length).toBe((seed % 4) + 1);
      const ids = [plan.startNode, ...plan.legs.map((l) => l.targetNode)];
      expect(new Set(ids).size).toBe(ids.length);
      for (const l of plan.legs) expect(l.pathM).toBeGreaterThan(0);
    }
  });
  it('wild movement never takes the runner out of the tunnels', () => {
    const d = new TunnelDash(g, generateDash(g, 5)!); d.start();
    const rng = mulberry32(8);
    for (let i = 0; i < 3000; i++) {
      d.move((rng() - 0.5) * 1e6, (rng() - 0.5) * 4, i % 7 === 0 ? 1e6 : 1 / 30);
      d.update(1 / 30);
      expect(Number.isFinite(d.pos[0] + d.pos[1] + d.ms + d.travelled + d.y)).toBe(true);
    }
    let best = Infinity;
    for (const p of g.pieces) { const dx = p.bx - p.ax, dz = p.bz - p.az, l2 = dx * dx + dz * dz; let k = l2 > 0 ? ((d.pos[0] - p.ax) * dx + (d.pos[1] - p.az) * dz) / l2 : 0; k = Math.max(0, Math.min(1, k)); best = Math.min(best, Math.hypot(d.pos[0] - p.ax - dx * k, d.pos[1] - p.az - dz * k)); }
    expect(best).toBeLessThan(4);
  });
});
