import { cross, normalize, sub, type Bounds, type Point } from "./geometry";

/**
 * Where the angle readout goes. There is only ever one, for the point being
 * pressed (or just pressed), so it never competes with other labels: it sits
 * just outside its corner, or above the point while a finger covers it.
 * Everything here is in screen pixels.
 */

export interface ReadoutSize {
  width: number;
  height: number;
}

export interface ReadoutOptions {
  /** How far from the point the readout keeps clear: the handle and angle mark. */
  clearance: number;
  /** Where it may go: the board's visible box. */
  bounds: Bounds;
  /** A finger is on the point: go above it first, clear of the fingertip and hand. */
  touch: boolean;
}

/** Extra room kept for a fingertip when a finger is on the point. */
export const FINGER_CLEARANCE = 34;
/** Room kept between the readout and the board's edge. */
const EDGE_GAP = 6;

const UP: Point = { x: 0, y: -1 };
const DOWN: Point = { x: 0, y: 1 };

const rotate = (d: Point, deg: number): Point => {
  const a = (deg * Math.PI) / 180;
  return { x: d.x * Math.cos(a) - d.y * Math.sin(a), y: d.x * Math.sin(a) + d.y * Math.cos(a) };
};

/**
 * Directions fanning out from `d` (d, then 30° either side, then 60°, …), the
 * higher of each pair first: above reads more naturally, and clears the hand.
 */
function fan(d: Point, limitDeg: number): Point[] {
  const out = [d];
  for (let k = 30; k <= limitDeg; k += 30) {
    const pair = [rotate(d, k), rotate(d, -k)].sort((a, b) => a.y - b.y);
    out.push(...(k === 180 ? pair.slice(0, 1) : pair));
  }
  return out;
}

/** Unit vector at vertex i pointing into the shape, splitting its interior angle. */
export function inwardBisector(pts: readonly Point[], i: number): Point {
  const n = pts.length;
  const v = pts[i]!;
  const prev = pts[(i - 1 + n) % n]!;
  const next = pts[(i + 1) % n]!;
  const u1 = normalize(sub(prev, v));
  const u2 = normalize(sub(next, v));
  const sum = { x: u1.x + u2.x, y: u1.y + u2.y };
  if (Math.hypot(sum.x, sum.y) < 1e-6) {
    // A straight angle: the side's inward normal (clockwise on screen).
    const e = sub(next, prev);
    return normalize({ x: -e.y, y: e.x });
  }
  const b = normalize(sum);
  // At a reflex corner the two edge directions point out of the shape.
  return cross(sub(v, prev), sub(next, v)) < 0 ? { x: -b.x, y: -b.y } : b;
}

/**
 * How far along unit direction d the readout's center must go for its box to
 * keep `gap` from the point it starts at (a round clearance: the handle is round).
 */
function reach(size: ReadoutSize, d: Point, gap: number): number {
  const hw = size.width / 2;
  const hh = size.height / 2;
  const ax = Math.abs(d.x);
  const ay = Math.abs(d.y);
  const clearAt = (t: number) => Math.hypot(Math.max(ax * t - hw, 0), Math.max(ay * t - hh, 0)) >= gap;
  let lo = 0;
  let hi = Math.min(ax > 1e-9 ? (gap + hw) / ax : Infinity, ay > 1e-9 ? (gap + hh) / ay : Infinity);
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (clearAt(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** The center of the readout for corner `i` of `pts`. */
export function placeReadout(pts: readonly Point[], i: number, size: ReadoutSize, opts: ReadoutOptions): Point {
  const v = pts[i]!;
  const inward = inwardBisector(pts, i);
  const outward = { x: -inward.x, y: -inward.y };
  const b = opts.bounds;
  const fits = (c: Point) =>
    c.x - size.width / 2 >= b.minX + EDGE_GAP &&
    c.x + size.width / 2 <= b.maxX - EDGE_GAP &&
    c.y - size.height / 2 >= b.minY + EDGE_GAP &&
    c.y + size.height / 2 <= b.maxY - EDGE_GAP;
  const at = (d: Point, extra = 0): Point => {
    const r = reach(size, d, opts.clearance + extra);
    return { x: v.x + d.x * r, y: v.y + d.y * r };
  };

  // Under a finger: above it if possible, never below until nothing else fits.
  // Otherwise: straight out of the corner, or as near that as fits.
  const candidates: Point[] = opts.touch
    ? [...fan(UP, 90), outward, DOWN].map((d) => at(d, FINGER_CLEARANCE))
    : fan(outward, 180).map((d) => at(d));
  const chosen = candidates.find(fits);
  if (chosen) return chosen;
  // Nowhere fits cleanly (a tiny board): keep the first choice, pulled inside.
  const c = candidates[0]!;
  const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), Math.max(lo, hi));
  return {
    x: clamp(c.x, b.minX + EDGE_GAP + size.width / 2, b.maxX - EDGE_GAP - size.width / 2),
    y: clamp(c.y, b.minY + EDGE_GAP + size.height / 2, b.maxY - EDGE_GAP - size.height / 2),
  };
}
