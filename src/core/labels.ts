import { cross, distance, dot, normalize, sub, type Bounds, type Point } from "./geometry";

/**
 * Angle-label placement. Everything here is in screen pixels (viewBox units
 * times the board's scale), because legibility is a screen-size question.
 */

export interface LabelSize {
  width: number;
  height: number;
}

export interface LabelPlacement {
  /** Center of the label. */
  x: number;
  y: number;
  /** True when the label sits outside the shape, past the point. */
  outside: boolean;
  /** A short line from the corner to a label that had to move away from it. */
  leader: { x1: number; y1: number; x2: number; y2: number } | null;
}

export interface PlacementOptions {
  /** Radius of each point's handle. */
  handleRadius: number;
  /** Radius of each corner's angle arc (0 when none is drawn). */
  arcRadii: readonly number[];
  /** Where labels may go (the SVG's visible box). */
  bounds: Bounds;
  /** Breathing room between a label and anything else. */
  gap?: number;
}

const DEFAULT_GAP = 3;

interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const rectAt = (c: Point, s: LabelSize): Rect => ({
  minX: c.x - s.width / 2,
  minY: c.y - s.height / 2,
  maxX: c.x + s.width / 2,
  maxY: c.y + s.height / 2,
});

const corners = (r: Rect): Point[] => [
  { x: r.minX, y: r.minY },
  { x: r.maxX, y: r.minY },
  { x: r.maxX, y: r.maxY },
  { x: r.minX, y: r.maxY },
];

const rectsOverlap = (a: Rect, b: Rect, gap: number) =>
  a.minX < b.maxX + gap && b.minX < a.maxX + gap && a.minY < b.maxY + gap && b.minY < a.maxY + gap;

function rectCircleDistance(r: Rect, c: Point): number {
  const dx = Math.max(r.minX - c.x, 0, c.x - r.maxX);
  const dy = Math.max(r.minY - c.y, 0, c.y - r.maxY);
  return Math.hypot(dx, dy);
}

/** Unit normal of edge a→b pointing into a clockwise-on-screen polygon. */
function inwardNormal(a: Point, b: Point): Point {
  const e = sub(b, a);
  return normalize({ x: -e.y, y: e.x });
}

/** Every corner of r is inside the polygon, at least `gap` from each edge line. */
function rectInside(r: Rect, pts: readonly Point[], gap: number): boolean {
  const cs = corners(r);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const n = inwardNormal(a, pts[(i + 1) % pts.length]!);
    for (const q of cs) if (dot(n, sub(q, a)) < gap) return false;
  }
  return true;
}

/** r clears the polygon by `gap` (separating-axis test for a convex polygon). */
function rectOutside(r: Rect, pts: readonly Point[], gap: number): boolean {
  const cs = corners(r);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const n = inwardNormal(a, pts[(i + 1) % pts.length]!);
    if (cs.every((q) => dot(n, sub(q, a)) <= -gap)) return true;
  }
  if (pts.every((p) => p.x <= r.minX - gap)) return true;
  if (pts.every((p) => p.x >= r.maxX + gap)) return true;
  if (pts.every((p) => p.y <= r.minY - gap)) return true;
  if (pts.every((p) => p.y >= r.maxY + gap)) return true;
  return false;
}

/** Half the rect's extent along unit direction u. */
const support = (s: LabelSize, u: Point) => (s.width / 2) * Math.abs(u.x) + (s.height / 2) * Math.abs(u.y);

/** Unit vector splitting the interior angle at vertex i, pointing into the shape. */
export function inwardBisector(pts: readonly Point[], i: number): Point {
  const n = pts.length;
  const v = pts[i]!;
  const prev = pts[(i - 1 + n) % n]!;
  const next = pts[(i + 1) % n]!;
  const u1 = normalize(sub(prev, v));
  const u2 = normalize(sub(next, v));
  const sum = { x: u1.x + u2.x, y: u1.y + u2.y };
  if (Math.hypot(sum.x, sum.y) < 1e-6) return inwardNormal(v, next); // a straight angle
  const b = normalize(sum);
  // At a reflex corner the two edge directions point out of the shape.
  return cross(sub(v, prev), sub(next, v)) < 0 ? { x: -b.x, y: -b.y } : b;
}

/** Radius for the angle arc at vertex i: a fixed size, shrunk to fit short sides. */
export function arcRadius(pts: readonly Point[], i: number, max: number): number {
  const n = pts.length;
  const v = pts[i]!;
  const shortest = Math.min(distance(v, pts[(i - 1 + n) % n]!), distance(v, pts[(i + 1) % n]!));
  return Math.min(max, shortest * 0.4);
}

/**
 * Places one label per corner. Each goes inside the shape along its angle's
 * bisector, as close to the corner as it can sit without touching the sides,
 * the arc, other labels or any point. A crowded corner moves its label further
 * in (with a leader line), then outside past the point. If nothing is clear,
 * the label still goes in the least-bad spot: no value is ever left out.
 * Sharper corners choose first, since they have the least room.
 */
export function placeAngleLabels(
  pts: readonly Point[],
  angles: readonly number[],
  sizes: readonly LabelSize[],
  opts: PlacementOptions,
): LabelPlacement[] {
  const n = pts.length;
  const gap = opts.gap ?? DEFAULT_GAP;
  const bounds = opts.bounds;
  const placed: Rect[] = [];
  const result: LabelPlacement[] = new Array(n);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => angles[a]! - angles[b]!);

  const withinBounds = (r: Rect) =>
    r.minX >= bounds.minX + 2 && r.maxX <= bounds.maxX - 2 && r.minY >= bounds.minY + 2 && r.maxY <= bounds.maxY - 2;

  const clearOfOthers = (r: Rect, self: number) => {
    if (placed.some((p) => rectsOverlap(p, r, gap + 1))) return false;
    for (let j = 0; j < n; j++) {
      const reach = j === self ? opts.handleRadius : Math.max(opts.handleRadius, opts.arcRadii[j] ?? 0);
      if (rectCircleDistance(r, pts[j]!) < reach + gap) return false;
    }
    return true;
  };

  for (const i of order) {
    const v = pts[i]!;
    const size = sizes[i]!;
    const b = inwardBisector(pts, i);
    const half = (Math.min(angles[i]!, 179.9) * Math.PI) / 360;
    const sinHalf = Math.max(Math.sin(half), 0.02);
    const prev = pts[(i - 1 + n) % n]!;
    const next = pts[(i + 1) % n]!;
    const n1 = inwardNormal(prev, v);
    const n2 = inwardNormal(v, next);
    const arc = opts.arcRadii[i] ?? 0;

    // Nearest spot on the bisector where the label clears both sides and the arc.
    const nearest = Math.max(
      (support(size, n1) + gap) / sinHalf,
      (support(size, n2) + gap) / sinHalf,
      Math.max(arc, opts.handleRadius) + gap + support(size, b),
    );
    const outsideNearest = opts.handleRadius + gap + 1 + support(size, b);

    type Candidate = { c: Point; outside: boolean; d: number };
    const candidates: Candidate[] = [];
    for (let k = 0; k < 10; k++) {
      const d = nearest + k * 5;
      candidates.push({ c: { x: v.x + b.x * d, y: v.y + b.y * d }, outside: false, d });
    }
    for (let k = 0; k < 5; k++) {
      const d = outsideNearest + k * 6;
      candidates.push({ c: { x: v.x - b.x * d, y: v.y - b.y * d }, outside: true, d });
    }

    let chosen: Candidate | null = null;
    for (const cand of candidates) {
      const r = rectAt(cand.c, size);
      if (!withinBounds(r)) continue;
      if (cand.outside ? !rectOutside(r, pts, gap) : !rectInside(r, pts, gap)) continue;
      if (!clearOfOthers(r, i)) continue;
      chosen = cand;
      break;
    }
    if (!chosen) {
      // Least-bad: the first spot that is at least on the right side of the outline.
      chosen =
        candidates.find((cand) => {
          const r = rectAt(cand.c, size);
          return withinBounds(r) && (cand.outside ? rectOutside(r, pts, gap) : rectInside(r, pts, 0));
        }) ?? candidates[0]!;
    }

    const rect = rectAt(chosen.c, size);
    placed.push(rect);
    let leader: LabelPlacement["leader"] = null;
    if (!chosen.outside && chosen.d > nearest + 9) {
      const from = Math.max(arc, opts.handleRadius) + 1;
      const to = chosen.d - support(size, b) - 2;
      if (to > from + 4) {
        leader = { x1: v.x + b.x * from, y1: v.y + b.y * from, x2: v.x + b.x * to, y2: v.y + b.y * to };
      }
    }
    result[i] = { x: chosen.c.x, y: chosen.c.y, outside: chosen.outside, leader };
  }
  return result;
}
