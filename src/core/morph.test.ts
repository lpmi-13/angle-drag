import { describe, expect, it } from "vitest";
import { easeInOut } from "./easing";
import {
  BOARD_BOUNDS,
  angleSum,
  distance,
  interiorAngles,
  segmentsIntersect,
  signedArea,
  type Point,
  type Vertex,
} from "./geometry";
import { polarMorph, viewpoint } from "./morph";
import { initialTriangle, insertVertex, planReset, regularTarget } from "./regularPolygon";

const ctx = { bounds: BOARD_BOUNDS, pxPerUnit: 0.3 };

/** No two edges that don't share a vertex touch. */
function isSimple(pts: readonly Point[]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsIntersect(pts[i]!, pts[(i + 1) % n]!, pts[j]!, pts[(j + 1) % n]!)) return false;
    }
  }
  return true;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A random convex polygon, clockwise on screen. */
function randomConvex(random: () => number, n: number): Point[] {
  const angles = Array.from({ length: n }, () => random() * Math.PI * 2).sort((a, b) => a - b);
  const cx = (random() - 0.5) * 300;
  const cy = (random() - 0.5) * 300;
  const rx = 80 + random() * 120;
  const ry = 80 + random() * 120;
  return angles.map((a) => ({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) }));
}

function expectContinuousFill(start: Point[], end: Point[], startCenter?: Point) {
  const morph = polarMorph(start, end, startCenter);
  for (let k = 0; k <= 60; k++) {
    const frame = morph.at(easeInOut(k / 60));
    expect(isSimple(frame)).toBe(true);
    expect(signedArea(frame)).toBeGreaterThan(0);
    // The angles of every frame still add up as they should.
    const total = interiorAngles(frame).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(angleSum(frame.length), 6);
  }
}

describe("polarMorph", () => {
  it("starts and ends exactly on its two shapes", () => {
    const ins = insertVertex(initialTriangle());
    const target = regularTarget(ins.vertices, initialTriangle(), ctx);
    const morph = polarMorph(ins.vertices, target);
    morph.at(0).forEach((p, i) => expect(p).toEqual({ x: ins.vertices[i]!.x, y: ins.vertices[i]!.y }));
    expect(morph.at(1)).toEqual(target);
  });

  it("keeps one continuous fill from triangle to square", () => {
    const tri = initialTriangle();
    const ins = insertVertex(tri);
    expectContinuousFill(ins.vertices, regularTarget(ins.vertices, tri, ctx));
  });

  it("keeps one continuous fill from random convex shapes to regular ones", () => {
    const random = rng(42);
    for (let trial = 0; trial < 60; trial++) {
      const n = 3 + Math.floor(random() * 8);
      const shape = randomConvex(random, n);
      expectContinuousFill(shape, regularTarget(shape, shape, ctx));
    }
  });

  it("keeps a reset that interrupts another morph continuous too", () => {
    const random = rng(9);
    for (let trial = 0; trial < 30; trial++) {
      const n = 4 + Math.floor(random() * 7);
      const shape = randomConvex(random, n);
      const first = polarMorph(shape, regularTarget(shape, shape, ctx));
      const e = random();
      const frame: Vertex[] = first.at(e).map((p, i) => ({ id: "ABCDEFGHIJ"[i]!, ...p }));
      const plan = planReset(frame);
      expectContinuousFill(frame, plan.targets, first.center(e));
    }
  });

  it("morphs a dented shape round a point it can all be seen from, not its centroid", () => {
    // A square with its top side pushed deep into it: the centroid sits in the
    // notch's shadow, but the bottom middle sees every side.
    const notched: Point[] = [
      { x: -200, y: -200 },
      { x: -40, y: -200 },
      { x: 0, y: 120 },
      { x: 40, y: -200 },
      { x: 200, y: -200 },
      { x: 200, y: 200 },
      { x: -200, y: 200 },
    ];
    const c = viewpoint(notched)!;
    expect(c).not.toBeNull();
    expect(c.y).toBeGreaterThan(120);
    expectContinuousFill(notched, regularTarget(notched, notched, ctx));
  });

  it("sends each point straight to its place when no point sees the whole shape", () => {
    // A hook: no point can see inside both of its arms.
    const hook: Point[] = [
      { x: -300, y: -300 },
      { x: 300, y: -300 },
      { x: 300, y: 300 },
      { x: -100, y: 300 },
      { x: -100, y: 100 },
      { x: 100, y: 100 },
      { x: 100, y: -100 },
      { x: -200, y: -100 },
      { x: -200, y: 300 },
      { x: -300, y: 300 },
    ];
    expect(viewpoint(hook)).toBeNull();
    const target = regularTarget(hook, hook, ctx);
    const morph = polarMorph(hook, target);
    // No point goes the long way round: each travels no further than straight there.
    hook.forEach((p, i) => {
      let travelled = 0;
      let prev = p;
      for (let k = 1; k <= 60; k++) {
        const q = morph.at(easeInOut(k / 60))[i]!;
        travelled += distance(prev, q);
        prev = q;
      }
      expect(travelled).toBeCloseTo(distance(p, target[i]!), 6);
    });
    expect(morph.at(1)).toEqual(target);
  });

  it("moves each vertex smoothly, with no jumps between frames", () => {
    const tri = initialTriangle();
    const ins = insertVertex(tri);
    const morph = polarMorph(ins.vertices, regularTarget(ins.vertices, tri, ctx));
    let prev = morph.at(0);
    for (let k = 1; k <= 100; k++) {
      const next = morph.at(easeInOut(k / 100));
      next.forEach((p, i) => expect(distance(p, prev[i]!)).toBeLessThan(25));
      prev = next;
    }
  });
});
