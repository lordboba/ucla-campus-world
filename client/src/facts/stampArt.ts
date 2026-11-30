// Original procedural stamp art for the Campus Explorer stamp book.
// `stampArt(def)` is PURE: it returns a deterministic list of draw commands in a unit coordinate system
// (centre 0,0; the stamp fits the circle of radius 1; y down). `paintStamp` replays them on any 2D canvas.
// Every stamp = border (4 styles) + per-category emblem + the place's initials + its name around the rim,
// in a category ink, tilted a few degrees and "worn" by a handful of ink gaps — all seeded by the stamp key.

import { hash32, initialsOf, seededRandom, type StampCategory } from './types.ts';

export type DrawCmd =
  | { op: 'circle'; x: number; y: number; r: number; stroke?: string; fill?: string; width?: number; dash?: number[] }
  | { op: 'poly'; pts: number[]; close: boolean; stroke?: string; fill?: string; width?: number }
  | { op: 'text'; x: number; y: number; text: string; size: number; fill: string; weight: number }
  | { op: 'arcText'; text: string; r: number; mid: number; size: number; fill: string; weight: number; bottom?: boolean };

export interface StampArt {
  key: string;
  /** Rotation of the whole stamp in radians (small). */
  tilt: number;
  ink: string;
  paper: string;
  locked: boolean;
  cmds: DrawCmd[];
}

/** Three inks per category; the stamp key picks one. */
export const STAMP_INKS: Record<StampCategory, [string, string, string]> = {
  fact: ['#b8860b', '#a0700a', '#c79a1e'],
  landmark: ['#1f5f9a', '#2774ae', '#184b7a'],
  building: ['#7a4a2a', '#8c5a34', '#6b3f22'],
  classroom: ['#2f6f4f', '#3a8060', '#255a40'],
  dorm: ['#a34d2e', '#b65c38', '#8f4126'],
  dining: ['#b23a48', '#c44d5a', '#9c2f3c'],
  library: ['#5a4a9c', '#6a5ab0', '#4b3d86'],
  sports: ['#1d7a74', '#259189', '#176660'],
  sculpture: ['#6f6a5c', '#837d6c', '#5c584c'],
  tunnel: ['#4a5560', '#5a6875', '#3d4750'],
};

const PAPER = '#f6efdc';
const LOCK_INK = '#9aa3ad';
const LOCK_PAPER = '#dfe3e8';

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

function ring(n: number, radius: (i: number) => number, rot = 0): number[] {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2, r = radius(i);
    pts.push(r3(Math.sin(a) * r), r3(-Math.cos(a) * r));
  }
  return pts;
}

function arc(cx: number, cy: number, r: number, a0: number, a1: number, n = 10): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    pts.push(r3(cx + Math.cos(a) * r), r3(cy + Math.sin(a) * r));
  }
  return pts;
}

function rect(x0: number, y0: number, x1: number, y1: number): number[] {
  return [x0, y0, x1, y0, x1, y1, x0, y1];
}

/** Emblem drawn around (0, cy) within roughly ±0.3. */
function emblem(category: StampCategory, ink: string, cy: number, variant: number): DrawCmd[] {
  const w = 0.045;
  const line = (pts: number[], close = false): DrawCmd => ({ op: 'poly', pts: pts.map((v, i) => r3(i % 2 ? v + cy : v)), close, stroke: ink, width: w });
  const solid = (pts: number[]): DrawCmd => ({ op: 'poly', pts: pts.map((v, i) => r3(i % 2 ? v + cy : v)), close: true, fill: ink });
  switch (category) {
    case 'building': { // pediment on columns
      const cols = 3 + (variant % 2);
      const out: DrawCmd[] = [solid([-0.32, -0.1, 0, -0.3, 0.32, -0.1]), solid(rect(-0.32, 0.2, 0.32, 0.27))];
      for (let i = 0; i < cols; i++) {
        const x = -0.25 + (0.5 * i) / (cols - 1);
        out.push(solid(rect(x - 0.035, -0.06, x + 0.035, 0.17)));
      }
      return out;
    }
    case 'classroom': // mortarboard with tassel
      return [
        solid([-0.34, -0.08, 0, -0.24, 0.34, -0.08, 0, 0.08]),
        line([-0.19, 0.02, -0.19, 0.18, 0, 0.27, 0.19, 0.18, 0.19, 0.02]),
        line([0.34, -0.08, 0.34, 0.16]),
        { op: 'circle', x: 0.34, y: r3(cy + 0.2), r: 0.04, fill: ink },
      ];
    case 'dorm': // little house with a lit window
      return [
        line([-0.3, -0.02, 0, -0.28, 0.3, -0.02], false),
        line(rect(-0.23, -0.02, 0.23, 0.27), true),
        solid(rect(-0.14, 0.06, -0.02, 0.17)),
        solid(rect(0.06, 0.1, 0.16, 0.27)),
      ];
    case 'fact': { // four-point sparkle with two small companions
      const big = ring(8, (i) => (i % 2 ? 0.09 : 0.3));
      const small = ring(8, (i) => (i % 2 ? 0.035 : 0.11));
      return [
        solid(big),
        { op: 'poly', pts: small.map((v, i) => r3(i % 2 ? v + cy - 0.2 : v + 0.27)), close: true, fill: ink },
        { op: 'poly', pts: small.map((v, i) => r3(i % 2 ? v + cy + 0.2 : v - 0.27)), close: true, fill: ink },
      ];
    }
    case 'landmark': // twin towers joined by an arcade
      return [
        solid([-0.3, 0.27, -0.3, -0.12, -0.21, -0.3, -0.12, -0.12, -0.12, 0.27]),
        solid([0.12, 0.27, 0.12, -0.12, 0.21, -0.3, 0.3, -0.12, 0.3, 0.27]),
        line([-0.12, 0.02, 0.12, 0.02]),
        line(arc(0, 0.27, 0.09, Math.PI, Math.PI * 2, 8)),
        line([-0.34, 0.27, 0.34, 0.27]),
      ];
    case 'dining': // plate, fork and knife
      return [
        { op: 'circle', x: 0, y: r3(cy), r: 0.17, stroke: ink, width: w },
        { op: 'circle', x: 0, y: r3(cy), r: 0.08, stroke: ink, width: w * 0.6 },
        line([-0.3, -0.26, -0.3, 0.28]), line([-0.36, -0.26, -0.36, -0.1, -0.24, -0.1, -0.24, -0.26]),
        line([0.3, 0.28, 0.3, -0.26, 0.36, -0.14, 0.36, 0.0, 0.3, 0.04]),
      ];
    case 'library': // open book
      return [
        line([0, -0.16, -0.1, -0.22, -0.32, -0.2, -0.32, 0.2, -0.1, 0.18, 0, 0.24, 0.1, 0.18, 0.32, 0.2, 0.32, -0.2, 0.1, -0.22, 0, -0.16], true),
        line([0, -0.16, 0, 0.24]),
        line([-0.24, -0.08, -0.08, -0.1]), line([-0.24, 0.03, -0.08, 0.01]),
        line([0.08, -0.1, 0.24, -0.08]), line([0.08, 0.01, 0.24, 0.03]),
      ];
    case 'sports': // ball with seams over a laurel sprig
      return [
        { op: 'circle', x: 0, y: r3(cy - 0.02), r: 0.22, stroke: ink, width: w },
        line(arc(-0.32, -0.02, 0.24, -0.75, 0.75, 8)),
        line(arc(0.32, -0.02, 0.24, Math.PI - 0.75, Math.PI + 0.75, 8)),
        line([-0.22, -0.02, 0.22, -0.02]),
      ];
    case 'sculpture': { // abstract form on a plinth
      const tri = variant % 2 ? [-0.2, 0.14, 0, -0.3, 0.06, 0.14] : [-0.06, 0.14, 0.02, -0.3, 0.22, 0.14];
      return [
        solid(rect(-0.26, 0.18, 0.26, 0.28)),
        line(tri, true),
        { op: 'circle', x: variant % 2 ? 0.15 : -0.14, y: r3(cy - 0.04), r: 0.11, stroke: ink, width: w },
      ];
    }
    case 'tunnel': // arched portal with converging rails
      return [
        line([-0.3, 0.28, -0.3, -0.02, ...arc(0, -0.02, 0.3, Math.PI, Math.PI * 2, 10), 0.3, 0.28]),
        line([-0.18, 0.28, -0.18, 0.0, ...arc(0, 0.0, 0.18, Math.PI, Math.PI * 2, 8), 0.18, 0.28]),
        line([-0.1, 0.28, -0.03, 0.02]), line([0.1, 0.28, 0.03, 0.02]),
        line([-0.36, 0.28, 0.36, 0.28]),
      ];
  }
}

export interface StampArtInput {
  key: string;
  category: StampCategory;
  name: string;
}

/** Deterministic draw-command list for a collected stamp (or the greyed "not yet" tile when locked). */
export function stampArt(def: StampArtInput, locked = false): StampArt {
  if (locked) {
    return {
      key: def.key, tilt: 0, ink: LOCK_INK, paper: LOCK_PAPER, locked: true,
      cmds: [
        { op: 'circle', x: 0, y: 0, r: 0.9, stroke: LOCK_INK, width: 0.045, dash: [0.12, 0.1] },
        { op: 'text', x: 0, y: 0.04, text: '?', size: 0.85, fill: LOCK_INK, weight: 800 },
      ],
    };
  }
  const h = hash32(def.key);
  const rnd = seededRandom(`stamp:${def.key}`);
  const ink = STAMP_INKS[def.category][h % 3];
  const style = (h >>> 3) % 4;
  const variant = (h >>> 6) % 4;
  const tilt = r3((((h >>> 9) % 1000) / 1000 - 0.5) * 0.3);
  const cmds: DrawCmd[] = [];

  // paper disc + border
  if (style === 0) {
    cmds.push({ op: 'circle', x: 0, y: 0, r: 0.97, fill: PAPER });
    cmds.push({ op: 'circle', x: 0, y: 0, r: 0.94, stroke: ink, width: 0.055 });
    cmds.push({ op: 'circle', x: 0, y: 0, r: 0.85, stroke: ink, width: 0.02 });
  } else if (style === 1) {
    const n = 40;
    const pts = ring(n, (i) => (i % 2 ? 0.9 : 0.98));
    cmds.push({ op: 'poly', pts, close: true, fill: PAPER, stroke: ink, width: 0.04 });
    cmds.push({ op: 'circle', x: 0, y: 0, r: 0.83, stroke: ink, width: 0.02 });
  } else if (style === 2) {
    const pts = ring(8, () => 0.99, Math.PI / 8);
    cmds.push({ op: 'poly', pts, close: true, fill: PAPER, stroke: ink, width: 0.05 });
    cmds.push({ op: 'poly', pts: pts.map((v) => r3(v * 0.89)), close: true, stroke: ink, width: 0.02 });
  } else {
    cmds.push({ op: 'circle', x: 0, y: 0, r: 0.97, fill: PAPER });
    cmds.push({ op: 'circle', x: 0, y: 0, r: 0.94, stroke: ink, width: 0.035, dash: [0.09, 0.06] });
    cmds.push({ op: 'circle', x: 0, y: 0, r: 0.86, stroke: ink, width: 0.03 });
  }

  // name around the upper rim, category tick marks along the lower rim
  const label = rimLabel(def.name);
  const rimR = style === 2 ? 0.68 : 0.7;
  cmds.push({ op: 'arcText', text: label, r: rimR, mid: 0, size: label.length > 18 ? 0.13 : 0.155, fill: ink, weight: 700 });
  const dots = 5 + (variant % 3) * 2;
  for (let i = 0; i < dots; i++) {
    const a = Math.PI + (i - (dots - 1) / 2) * 0.19;
    cmds.push({ op: 'circle', x: r3(Math.sin(a) * 0.74), y: r3(-Math.cos(a) * 0.74), r: i === (dots - 1) / 2 ? 0.04 : 0.024, fill: ink });
  }

  // emblem + initials
  cmds.push(...emblem(def.category, ink, -0.1, variant));
  const initials = initialsOf(def.name);
  cmds.push({ op: 'text', x: 0, y: 0.43, text: initials, size: initials.length > 3 ? 0.22 : 0.27, fill: ink, weight: 800 });

  // wear: a few paper-coloured flecks so no two stamps look machine-made
  const flecks = 4 + Math.floor(rnd() * 5);
  for (let i = 0; i < flecks; i++) {
    const a = rnd() * Math.PI * 2, d = 0.25 + rnd() * 0.68;
    cmds.push({ op: 'circle', x: r3(Math.cos(a) * d), y: r3(Math.sin(a) * d), r: r3(0.012 + rnd() * 0.022), fill: PAPER });
  }
  return { key: def.key, tilt, ink, paper: PAPER, locked: false, cmds };
}

/** Upper-cased name shortened to fit the rim. */
export function rimLabel(name: string, max = 24): string {
  const s = name.replace(/\s+/g, ' ').trim().toUpperCase();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.5 ? cut.slice(0, sp) : cut).trim()}…`;
}

/** Subset of CanvasRenderingContext2D used by paintStamp (so tests can pass a recorder). */
export type StampCtx = Pick<CanvasRenderingContext2D,
  'save' | 'restore' | 'translate' | 'rotate' | 'scale' | 'beginPath' | 'arc' | 'moveTo' | 'lineTo' | 'closePath' |
  'fill' | 'stroke' | 'fillText' | 'setLineDash' | 'clearRect'> & {
    fillStyle: string | CanvasGradient | CanvasPattern;
    strokeStyle: string | CanvasGradient | CanvasPattern;
    lineWidth: number; font: string; textAlign: CanvasTextAlign; textBaseline: CanvasTextBaseline;
    lineJoin: CanvasLineJoin; lineCap: CanvasLineCap;
  };

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** Draws a stamp into a size x size square at (0, 0) of the context. */
export function paintStamp(ctx: StampCtx, art: StampArt, size: number): void {
  const s = (size / 2) * 0.96;
  ctx.save();
  ctx.clearRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2);
  ctx.rotate(art.tilt);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const c of art.cmds) {
    if (c.op === 'circle') {
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      if (c.fill) { ctx.fillStyle = c.fill; ctx.fill(); }
      if (c.stroke) { ctx.setLineDash(c.dash ?? []); ctx.strokeStyle = c.stroke; ctx.lineWidth = c.width ?? 0.03; ctx.stroke(); ctx.setLineDash([]); }
    } else if (c.op === 'poly') {
      ctx.beginPath();
      ctx.moveTo(c.pts[0], c.pts[1]);
      for (let i = 2; i < c.pts.length; i += 2) ctx.lineTo(c.pts[i], c.pts[i + 1]);
      if (c.close) ctx.closePath();
      if (c.fill) { ctx.fillStyle = c.fill; ctx.fill(); }
      if (c.stroke) { ctx.strokeStyle = c.stroke; ctx.lineWidth = c.width ?? 0.03; ctx.stroke(); }
    } else if (c.op === 'text') {
      // fonts are set in a 100 px design space: sub-pixel font sizes are unreliable across browsers
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(0.01, 0.01);
      ctx.font = `${c.weight} ${c.size * 100}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = c.fill;
      ctx.fillText(c.text, 0, 0);
      ctx.restore();
    } else {
      const chars = [...c.text];
      const step = Math.min(0.2, (Math.PI * 1.25) / Math.max(1, chars.length)) * (c.size / 0.155) ** 0.5;
      const start = c.mid - (step * (chars.length - 1)) / 2;
      for (let i = 0; i < chars.length; i++) {
        const a = start + i * step;
        ctx.save();
        ctx.rotate(a);
        ctx.translate(0, -c.r);
        ctx.scale(0.01, 0.01);
        ctx.font = `${c.weight} ${c.size * 100}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = c.fill;
        ctx.fillText(chars[i], 0, 0);
        ctx.restore();
      }
    }
  }
  ctx.restore();
}
