import { centroid, cross, lerp, lerpPoint, signedArea, sub, type Point } from "./geometry";

const TAU = Math.PI * 2;

/** a mod 2π, in [0, 2π). */
const positiveAngle = (a: number) => ((a % TAU) + TAU) % TAU;
/** a wrapped to (−π, π]. */
const signedAngle = (a: number) => {
  const p = positiveAngle(a);
  return p > Math.PI ? p - TAU : p;
};

/** Polar angles round a center, unwrapped so they increase along the polygon. */
function increasingAngles(pts: readonly Point[], c: Point, first?: number): number[] {
  const out: number[] = [];
  pts.forEach((p, i) => {
    const raw = Math.atan2(p.y - c.y, p.x - c.x);
    if (i === 0) {
      out.push(first === undefined ? raw : first + signedAngle(raw - first));
    } else {
      out.push(out[i - 1]! + positiveAngle(raw - out[i - 1]!));
    }
  });
  return out;
}

/** How far inside every side's line a viewpoint must be, relative to the shape's size. */
const VIEW_SLACK = 1e-9;

/** True when every side of `pts` faces `c` from the inside: the whole shape can be seen from c. */
function seesAll(pts: readonly Point[], c: Point): boolean {
  const n = pts.length;
  let size = 0;
  for (const p of pts) size = Math.max(size, Math.abs(p.x - c.x), Math.abs(p.y - c.y));
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const e = sub(pts[(i + 1) % n]!, a);
    if (cross(e, sub(c, a)) <= VIEW_SLACK * size * Math.hypot(e.x, e.y)) return false;
  }
  return true;
}

/**
 * The region the whole of `pts` can be seen from (its kernel): every side's
 * inner half-plane, intersected. Empty for a shape dented too far round.
 */
function kernel(pts: readonly Point[]): Point[] {
  let big = 1;
  for (const p of pts) big = Math.max(big, Math.abs(p.x), Math.abs(p.y));
  big *= 4;
  let region: Point[] = [
    { x: -big, y: -big },
    { x: big, y: -big },
    { x: big, y: big },
    { x: -big, y: big },
  ];
  const n = pts.length;
  for (let i = 0; i < n && region.length; i++) {
    const a = pts[i]!;
    const e = sub(pts[(i + 1) % n]!, a);
    const side = (p: Point) => cross(e, sub(p, a));
    const next: Point[] = [];
    region.forEach((p, k) => {
      const q = region[(k + 1) % region.length]!;
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) next.push(p);
      if ((sp >= 0) !== (sq >= 0)) next.push(lerpPoint(p, q, sp / (sp - sq)));
    });
    region = next;
  }
  return region.length >= 3 && signedArea(region) > 0 ? region : [];
}

/**
 * A point the whole shape can be seen from, to morph round: the suggested one
 * or the centroid if they can, else the middle of the kernel. Null when no
 * point can see the whole shape.
 */
export function viewpoint(pts: readonly Point[], suggested?: Point): Point | null {
  if (suggested && seesAll(pts, suggested)) return suggested;
  const c = centroid(pts);
  if (seesAll(pts, c)) return c;
  const k = kernel(pts);
  if (!k.length) return null;
  const m = centroid(k);
  return seesAll(pts, m) ? m : null;
}

export interface Morph {
  /** Vertex positions at eased progress e in [0, 1]. */
  at(e: number): Point[];
  /** The center the frame at e is drawn round; always inside that frame. */
  center(e: number): Point;
}

/**
 * Morphs one polygon into another with the same number of vertices by
 * interpolating each vertex's radius and unwrapped polar angle round a center
 * that glides from inside the start shape to inside the end shape.
 *
 * Both shapes are star-shaped about their centers with angles increasing in
 * vertex order and every gap under π, so each frame is too: the fill stays one
 * continuous, simple region the whole way, with no crossed edges.
 *
 * `startCenter` suggests the start shape's center, for a morph that begins
 * from a frame of an interrupted one (which is star-shaped about that morph's
 * center, though not always about its own centroid).
 *
 * A dented shape may have no point it can all be seen from. Then each vertex
 * goes straight to its place instead: no turning round a center, which would
 * send some points the long way round.
 */
export function polarMorph(start: readonly Point[], end: readonly Point[], startCenter?: Point): Morph {
  const c0 = viewpoint(start, startCenter);
  if (!c0) return straightMorph(start, end);
  const c1 = centroid(end);
  const r0 = start.map((p) => Math.hypot(p.x - c0.x, p.y - c0.y));
  const r1 = end.map((p) => Math.hypot(p.x - c1.x, p.y - c1.y));
  const a0 = increasingAngles(start, c0);
  const a1 = increasingAngles(end, c1, a0[0]);

  return {
    at(e: number): Point[] {
      if (e <= 0) return start.map((p) => ({ x: p.x, y: p.y }));
      if (e >= 1) return end.map((p) => ({ x: p.x, y: p.y }));
      const c = lerpPoint(c0, c1, e);
      return start.map((_, i) => {
        const r = lerp(r0[i]!, r1[i]!, e);
        const a = lerp(a0[i]!, a1[i]!, e);
        return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
      });
    },
    center(e: number): Point {
      return lerpPoint(c0, c1, Math.min(1, Math.max(0, e)));
    },
  };
}

/** Every vertex straight to its place. */
function straightMorph(start: readonly Point[], end: readonly Point[]): Morph {
  const at = (e: number): Point[] =>
    e <= 0
      ? start.map((p) => ({ x: p.x, y: p.y }))
      : e >= 1
        ? end.map((p) => ({ x: p.x, y: p.y }))
        : start.map((p, i) => lerpPoint(p, end[i]!, e));
  return { at, center: (e) => centroid(at(Math.min(1, Math.max(0, e)))) };
}
