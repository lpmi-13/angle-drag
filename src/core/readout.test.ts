import { describe, expect, it } from "vitest";
import { distance, type Point } from "./geometry";
import { FINGER_CLEARANCE, inwardBisector, placeReadout, type ReadoutSize } from "./readout";
import { initialTriangle, regularSlots } from "./regularPolygon";

const size: ReadoutSize = { width: 80, height: 34 };
const bounds = { minX: -300, minY: -300, maxX: 300, maxY: 300 };
const toPx = (pts: readonly Point[], k: number) => pts.map((p) => ({ x: p.x * k, y: p.y * k }));

const inside = (c: Point) =>
  c.x - size.width / 2 >= bounds.minX &&
  c.x + size.width / 2 <= bounds.maxX &&
  c.y - size.height / 2 >= bounds.minY &&
  c.y + size.height / 2 <= bounds.maxY;

/** True when the readout's box keeps `gap` from point p. */
const clearOf = (c: Point, p: Point, gap: number) =>
  Math.hypot(
    Math.max(Math.abs(c.x - p.x) - size.width / 2, 0),
    Math.max(Math.abs(c.y - p.y) - size.height / 2, 0),
  ) >=
  gap - 1e-6;

describe("inwardBisector", () => {
  it("points into the shape at every corner, a dent included", () => {
    const tri = initialTriangle();
    const b = inwardBisector(tri, 0);
    expect(b.x).toBeCloseTo(0, 9);
    expect(b.y).toBeGreaterThan(0.99);
    // A square with its top side pushed in: the dent's bisector points down, into the shape.
    const dented: Point[] = [
      { x: -100, y: -100 },
      { x: 0, y: -40 },
      { x: 100, y: -100 },
      { x: 100, y: 100 },
      { x: -100, y: 100 },
    ];
    expect(inwardBisector(dented, 1).y).toBeGreaterThan(0.99);
  });
});

describe("placeReadout", () => {
  it("sits just outside its corner, clear of the point", () => {
    const tri = toPx(initialTriangle(), 0.5);
    tri.forEach((v, i) => {
      const c = placeReadout(tri, i, size, { clearance: 20, bounds, touch: false });
      expect(inside(c)).toBe(true);
      expect(clearOf(c, v, 20)).toBe(true);
      // Outside: further from the shape's middle than the corner is.
      expect(Math.hypot(c.x, c.y - 50)).toBeGreaterThan(Math.hypot(v.x, v.y - 50));
    });
  });

  it("keeps its gap from the point in every direction, and no more than it needs", () => {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      // A point whose outward direction is `a`: the tip of a thin wedge pointing that way.
      const tip = { x: Math.cos(a) * 100, y: Math.sin(a) * 100 };
      const side = { x: -Math.sin(a) * 10, y: Math.cos(a) * 10 };
      const pts = [tip, { x: side.x, y: side.y }, { x: -side.x, y: -side.y }];
      const c = placeReadout(pts, 0, size, { clearance: 20, bounds, touch: false });
      expect(clearOf(c, tip, 20)).toBe(true);
      expect(clearOf(c, tip, 21)).toBe(false);
    }
  });

  it("keeps off the shape at a corner too near the edge to go straight out", () => {
    // The starting triangle's bottom-left corner, 30px from the board's left edge.
    const tri = toPx(initialTriangle(), 0.5);
    const shift = bounds.minX + 30 - tri[2]!.x;
    const pts = tri.map((p) => ({ x: p.x + shift, y: p.y }));
    const c = placeReadout(pts, 2, size, { clearance: 20, bounds, touch: false });
    expect(inside(c)).toBe(true);
    // Every point of the readout's box lies outside the triangle.
    const insideTri = (p: Point) =>
      pts.every((a, k) => {
        const b = pts[(k + 1) % 3]!;
        return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0;
      });
    for (let u = 0; u <= 10; u++) {
      for (let w = 0; w <= 10; w++) {
        const p = { x: c.x + (u / 10 - 0.5) * size.width, y: c.y + (w / 10 - 0.5) * size.height };
        expect(insideTri(p)).toBe(false);
      }
    }
  });

  it("goes above the point while a finger covers it", () => {
    const tri = toPx(initialTriangle(), 0.5);
    const b = tri[1]!; // bottom right
    const c = placeReadout(tri, 1, size, { clearance: 20, bounds, touch: true });
    expect(c.y).toBeLessThan(b.y);
    expect(clearOf(c, b, 20 + FINGER_CLEARANCE)).toBe(true);
  });

  it("stays on the board at a corner near its edge", () => {
    const pts = toPx(regularSlots(4, { x: 0, y: 0 }, 580), 0.5); // corners about 14px from the edge
    pts.forEach((v, i) => {
      for (const touch of [false, true]) {
        const c = placeReadout(pts, i, size, { clearance: 20, bounds, touch });
        expect(inside(c)).toBe(true);
        expect(distance(c, v)).toBeGreaterThan(20);
      }
    });
  });

  it("still lands on a board too small to keep it clear", () => {
    const tiny = { minX: -40, minY: -40, maxX: 40, maxY: 40 };
    const pts = toPx(regularSlots(3, { x: 0, y: 0 }, 60), 0.5);
    const c = placeReadout(pts, 0, size, { clearance: 20, bounds: tiny, touch: false });
    expect(Number.isFinite(c.x) && Number.isFinite(c.y)).toBe(true);
  });
});
