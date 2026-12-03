import {
  clampToBounds,
  clearancesFor,
  distance,
  evaluatePolygon,
  evaluateVertex,
  type Point,
  type ValidityContext,
} from "./geometry";

/**
 * Longest step, in screen pixels, between validity checks along a drag; shorter
 * when the clearances are (shapes with many points), so no step can skip one.
 */
const WALK_STEP_PX = 4;
/** Step used while sliding along a boundary (no longer than the walk step). */
const SLIDE_STEP_PX = 2;
/** A drag event may slide at most this many steps along a boundary. */
const MAX_SLIDE_STEPS = 120;
/** Bisection rounds when pinning the exact stop between valid and invalid. */
const BISECT_ROUNDS = 12;
/**
 * Directions tried when sliding, as offsets in degrees from straight at the
 * target. Ordered by how much closer each gets, so the first valid one wins.
 */
const SLIDE_FAN = [0, 12, -12, 25, -25, 40, -40, 55, -55, 70, -70, 82, -82, 89, -89];

export interface MoveResult {
  /** The furthest valid position toward the target. */
  point: Point;
  /** True when the vertex had to stop short of the target. */
  blocked: boolean;
}

/**
 * The clearance floor for a gesture that starts from `pts`. Normally 0; if the
 * starting shape is already tighter than the clearances allow (the board shrank,
 * say), the gesture may continue as long as it gets no tighter.
 */
export function gestureFloor(pts: readonly Point[], ctx: ValidityContext): number {
  const e = evaluatePolygon(pts, ctx);
  return e.ok ? Math.min(0, e.margin) - 1e-9 : 0;
}

/**
 * Moves vertex `index` toward `target` without ever passing through an invalid
 * shape. The path is walked in small screen-pixel steps, so a fast pointer
 * cannot jump across a forbidden zone; the first invalid step is bisected to
 * stop exactly at the boundary. If the direct path is blocked, the vertex then
 * slides along the boundary toward the target so the stop feels firm rather
 * than sticky.
 */
export function constrainMove(
  pts: readonly Point[],
  index: number,
  target: Point,
  ctx: ValidityContext,
  floor = 0,
): MoveResult {
  const s = ctx.pxPerUnit;
  const trial = pts.slice();
  // Only this vertex moves, so only the checks that involve it can change.
  const valid = (p: Point): boolean => {
    trial[index] = p;
    const e = evaluateVertex(trial, index, ctx);
    return e.ok && e.margin >= floor;
  };
  const clear = clearancesFor(pts.length, s);
  const tightest = pts.length === 3 ? clear.turn : Math.min(clear.edge, clear.neighbor / 2);
  const walkPx = Math.min(WALK_STEP_PX, Math.max(0.5, tightest));
  const slidePx = Math.min(SLIDE_STEP_PX, walkPx);

  const start = pts[index]!;
  const goal = clampToBounds(target, ctx.bounds);
  const clamped = goal.x !== target.x || goal.y !== target.y;

  // 1. Walk straight toward the goal.
  const steps = Math.max(1, Math.ceil((distance(start, goal) * s) / walkPx));
  let current = start;
  let blocked = false;
  for (let k = 1; k <= steps; k++) {
    const t = k / steps;
    const p = { x: start.x + (goal.x - start.x) * t, y: start.y + (goal.y - start.y) * t };
    if (valid(p)) {
      current = p;
      continue;
    }
    let lo = current;
    let hi = p;
    for (let r = 0; r < BISECT_ROUNDS; r++) {
      const mid = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2 };
      if (valid(mid)) lo = mid;
      else hi = mid;
    }
    current = lo;
    blocked = true;
    break;
  }

  // 2. Slide along whatever stopped it.
  if (blocked) {
    for (let k = 0; k < MAX_SLIDE_STEPS; k++) {
      const remainingPx = distance(current, goal) * s;
      if (remainingPx < 0.25) break;
      const stepUnits = Math.min(slidePx, remainingPx) / s;
      const base = Math.atan2(goal.y - current.y, goal.x - current.x);
      const before = distance(current, goal);
      let next: Point | null = null;
      for (const deg of SLIDE_FAN) {
        const a = base + (deg * Math.PI) / 180;
        const p = { x: current.x + Math.cos(a) * stepUnits, y: current.y + Math.sin(a) * stepUnits };
        // Only accept real progress, so it can't creep sideways forever.
        if (distance(p, goal) < before - 0.02 / s && valid(p)) {
          next = p;
          break;
        }
      }
      if (!next) break;
      current = next;
    }
  }

  return { point: current, blocked: clamped || distance(current, goal) * s > 0.5 };
}
