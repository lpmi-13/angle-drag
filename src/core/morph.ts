import { centroid, lerp, lerpPoint, type Point } from "./geometry";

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
 * `startCenter` overrides the start shape's center, for a morph that begins
 * from a frame of an interrupted one (which is star-shaped about that morph's
 * center, though not always about its own centroid).
 */
export function polarMorph(start: readonly Point[], end: readonly Point[], startCenter?: Point): Morph {
  const c0 = startCenter ?? centroid(start);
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
