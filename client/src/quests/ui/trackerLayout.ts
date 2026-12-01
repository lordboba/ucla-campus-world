// Where the quest tracker (the one-line pill, or the expanded card) goes on screen. Pure: the integrator measures
// the things the tracker must NEVER cover (location line, Menu / Activities, minimap, guide bar, indoor header, the
// interaction prompt, the touch joystick and buttons ...) and this picks the first free spot:
//   1. the left column, as high as possible below `startTop`;
//   2. the next column (right of the joystick - phone landscape, where the left column is 100 px tall);
//   3. nothing fits: the left column with its height capped to the free gap (the card scrolls inside).
// Phone landscape 844 x 390 was the blocker: the expanded card sat on the joystick and the player could not move.

export interface LayoutRect { left: number; top: number; right: number; bottom: number }

export interface TrackerLayoutInput {
  /** Viewport size (CSS px). */
  vw: number; vh: number;
  /** Natural size of the tracker as rendered now. */
  width: number; height: number;
  /** Left edge of the left column and the first y the tracker may use there. */
  left: number; startTop: number;
  /** Left edges of further columns to try, in order (e.g. right edge of the joystick + a gap). */
  columns?: readonly number[];
  /** Rectangles the tracker must not overlap. */
  obstacles: readonly LayoutRect[];
  /** Free space kept around obstacles and the screen edge (default 6). */
  gap?: number;
  /** Smallest useful capped height (default 44: the pill). */
  minHeight?: number;
}

export interface TrackerPlacement { left: number; top: number; /** null = natural height. */ maxHeight: number | null }

const overlaps = (a: LayoutRect, b: LayoutRect, gap: number): boolean =>
  a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;

/** First top >= `from` in the column at `left` where a box of the given size touches no obstacle; null when it runs off the screen. */
function firstFit(i: TrackerLayoutInput, left: number, from: number, height: number, gap: number): number | null {
  let top = from;
  for (let guard = 0; guard <= i.obstacles.length + 1; guard++) {
    if (top + height > i.vh - gap) return null;
    const box = { left, top, right: left + i.width, bottom: top + height };
    let pushed = top;
    for (const o of i.obstacles) if (overlaps(box, o, gap)) pushed = Math.max(pushed, o.bottom + gap);
    if (pushed === top) return top;
    top = pushed;
  }
  return null;
}

export function placeTracker(i: TrackerLayoutInput): TrackerPlacement {
  const gap = i.gap ?? 6, minH = i.minHeight ?? 44;
  const cols = [i.left, ...(i.columns ?? [])].filter((x) => x + i.width <= i.vw - gap || x === i.left);
  for (const left of cols) {
    const top = firstFit(i, left, left === i.left ? i.startTop : gap, i.height, gap);
    if (top !== null) return { left, top, maxHeight: null };
  }
  // nothing fits at full height: the tallest free gap of a column, capped
  let best: TrackerPlacement | null = null;
  for (const left of cols) {
    const from = left === i.left ? i.startTop : gap;
    const tops = [from, ...i.obstacles.map((o) => o.bottom + gap).filter((t) => t > from)].sort((a, b) => a - b);
    for (const top of tops) {
      if (i.obstacles.some((o) => overlaps({ left, top, right: left + i.width, bottom: top + 1 }, o, gap))) continue;
      let room = i.vh - gap - top;
      for (const o of i.obstacles) if (o.top >= top && o.left - gap < left + i.width && o.right + gap > left) room = Math.min(room, o.top - gap - top);
      if (room >= minH && (best === null || room > (best.maxHeight ?? 0))) best = { left, top, maxHeight: Math.floor(room) };
    }
    if (best) return best;
  }
  return { left: i.left, top: i.startTop, maxHeight: minH };
}
