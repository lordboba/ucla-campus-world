import { it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as M from '../../../shared/minigames.ts';

const world = (f: string) => JSON.parse(readFileSync(new URL(`../../public/world/${f}`, import.meta.url).pathname as string, 'utf8'));
const stats = (a: number[]) => { const s = a.slice().sort((x, y) => x - y); return `mean ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(0)} p10 ${s[Math.floor(a.length * 0.1)]} p50 ${s[Math.floor(a.length / 2)]} p90 ${s[Math.floor(a.length * 0.9)]}`; };

it('probe', () => {
  // free throw windows
  const spot = { x: 0, z: 4.19 };
  let row = '';
  for (let p = 0.3; p <= 0.701; p += 0.02) { const s = M.simulateShot(spot, p, 0); row += s.made ? (s.swish ? 'S' : 'm') : '.'; }
  console.log('FT power sweep 0.30..0.70:', row);
  row = '';
  for (let a = -1; a <= 1.001; a += 0.1) { const s = M.simulateShot(spot, 0.5, a); row += s.made ? (s.swish ? 'S' : 'm') : '.'; }
  console.log('FT aim sweep:', row);
  for (const sp of [...M.FREE_THROW.spots, { x: 1.5, z: 4.6, vx: 1.6 }, { x: -2, z: 4.6, vx: -1 }]) { const id = M.idealShotInput(sp); const sim = M.simulateShot(sp, id.power, id.aim); let w = ''; for (let d = -0.12; d <= 0.121; d += 0.02) { const q = M.simulateShot(sp, id.power + d, id.aim); w += q.made ? (q.swish ? 'S' : 'm') : '.'; } console.log('spot', sp.x, sp.z, sp.vx ?? 0, 'ideal', id.power.toFixed(2), id.aim.toFixed(2), sim.made, sim.swish, w); }
  for (const skill of [0, 0.25, 0.5, 0.75, 1]) {
    const scores: number[] = []; const acc: number[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const g = new M.FreeThrowGame(seed); const rng = M.mulberry32(seed * 7 + 1); const st = { wait: 0.5 };
      g.start();
      for (let i = 0; i < 60 * 80 && !g.done; i++) { const inp = M.freeThrowBot(g, skill, rng, st, 1 / 60); if (inp) g.shoot(inp.power, inp.aim); g.update(1 / 60); }
      scores.push(g.score); acc.push(Math.round(g.accuracy * 100));
    }
    console.log(`FT skill ${skill}: score ${stats(scores)} | acc% ${stats(acc)}`);
  }
  // derby distances by quality
  console.log('derby q->ft:', [0.2, 0.4, 0.6, 0.7, 0.8, 0.9, 1].map((q) => `${q}:${Math.round(M.simulateBattedBall(M.contactFromQuality(q)).distanceFt)}/${M.simulateBattedBall(M.contactFromQuality(q)).kind}`).join(' '));
  console.log('derby angle@q1:', [10, 20, 27, 35, 45, 55].map((a) => { const c = M.contactFromQuality(1); c.launchDeg = a; const b = M.simulateBattedBall(c); return `${a}:${Math.round(b.distanceFt)} hang ${b.hangTime.toFixed(1)}`; }).join(' '));
  for (const skill of [0, 0.25, 0.5, 0.75, 1]) {
    const scores: number[] = []; const hrs: number[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const g = new M.DerbyGame(seed); const rng = M.mulberry32(seed * 13 + 5); const st = { planned: -1, swingAt: 0, ox: 0, oy: 0 };
      g.start();
      for (let i = 0; i < 60 * 300 && !g.done; i++) { M.derbyBot(g, skill, rng, st); g.update(1 / 60); }
      scores.push(g.score); hrs.push(g.homeRuns);
    }
    console.log(`HR skill ${skill}: score ${stats(scores)} | HRs ${stats(hrs)}`);
  }
  for (const wind of [{ x: 0, z: 0 }, { x: 5, z: -2 }]) for (const skill of [0, 0.25, 0.5, 0.75, 1]) {
    const scores: number[] = []; const made: number[] = []; let secs = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const g = new M.FieldGoalGame(seed, wind); const rng = M.mulberry32(seed * 3 + 9); const st = { planned: -1, power: 0, acc: 0, wait: 0 };
      g.start(); let i = 0;
      for (; i < 60 * 300 && !g.done; i++) { M.fieldGoalBot(g, skill, rng, st, 1 / 60); g.update(1 / 60); }
      scores.push(g.score); made.push(g.made); secs += i / 60;
    }
    console.log(`FG wind ${wind.x},${wind.z} skill ${skill}: score ${stats(scores)} | made ${stats(made)} | ${Math.round(secs / 40)}s; minPower ${new M.FieldGoalGame(1, wind).kicks.map((k) => k.minPower.toFixed(2)).join(',')}`);
  }
  // hunt
  const facts = world('facts.json');
  const places = new Map(facts.places.map((p: any) => [p.id, p]));
  let fb = 0; const samples: string[] = [];
  for (const f of facts.facts) { const c = M.buildClue(f, places.get(f.placeId) as any); if (c.fallback) fb++; if (samples.length < 400) samples.push(`[${(places.get(f.placeId) as any).name}] ${c.title} :: ${c.text}`); }
  console.log('fallback clues', fb, 'of', facts.facts.length);
  console.log(samples.filter((_, i) => i % 9 === 0).join('\n'));
  for (const n of [5, 10, 20]) { const h = M.generateHunt(facts, 42, { length: n })!; console.log('hunt', n, Math.round(h.totalM), h.stops.map((s) => `${s.name}(${Math.round(s.legM)})`).join(' > ')); }
  for (const skill of [0, 0.5, 1]) {
    const scores: number[] = []; const times: number[] = [];
    for (let seed = 1; seed <= 20; seed++) {
      const h = new M.ScavengerHunt(M.generateHunt(facts, seed, { length: 5 })!); const rng = M.mulberry32(seed); const st = { stop: -1, knowsAt: 0, hints: 0, wander: 0, dir: [1, 0] as [number, number] };
      const pos: [number, number] = [0, 0]; h.start();
      for (let i = 0; i < 20 * 3600 && !h.done; i++) { const d = M.huntBot(h, pos, skill, rng, st, 0.05); pos[0] += d[0] * 9 * 0.05; pos[1] += d[1] * 9 * 0.05; h.update(0.05, pos); }
      scores.push(h.score); times.push(Math.round(h.t));
    }
    console.log(`HUNT skill ${skill}: ${stats(scores)} | t ${stats(times)}`);
  }
  // tunnels
  const g = M.buildTunnelGraph(world('tunnels.json'));
  console.log('pieces', g.pieces.length, 'stamps', g.stamps.length);
  for (let seed = 1; seed <= 6; seed++) { const p = M.generateDash(g, seed)!; console.log('dash', seed, p.startLabel, '->', p.legs.map((l) => `${l.label} ${Math.round(l.pathM)}m`).join(' -> '), 'par', p.parMs, p.medals.silverMs, p.medals.bronzeMs); }
  for (const variant of ['normal', 'lights-out'] as const) for (const skill of [0, 0.5, 1]) {
    const times: number[] = []; const medals: Record<string, number> = {};
    for (let seed = 1; seed <= 30; seed++) {
      const d = new M.TunnelDash(g, M.generateDash(g, seed, { variant })!); const rng = M.mulberry32(seed + 77); const st = { at: '', path: [] as [number, number][], visits: new Map<string, number>() };
      d.start();
      for (let i = 0; i < 60 * 900 && !d.done; i++) { const dir = M.dashBot(d, skill, rng, st); d.move(dir[0], dir[1], 1 / 60); d.update(1 / 60); }
      times.push(Math.round((d.finishedMs ?? 900000) / 1000)); const m = d.done ? M.medalFor(d.finishedMs!, d.plan.medals) : 'dnf'; medals[m] = (medals[m] ?? 0) + 1;
    }
    console.log(`DASH ${variant} skill ${skill}: ${stats(times)} s`, JSON.stringify(medals));
  }
});
