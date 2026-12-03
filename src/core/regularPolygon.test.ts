import { describe, expect, it } from "vitest";
import {
  BOARD_BOUNDS,
  boundingBox,
  boundsCenter,
  distance,
  interiorAngles,
  isValidPolygon,
  signedArea,
  type ValidityContext,
  type Vertex,
} from "./geometry";
import {
  INITIAL_RADIUS,
  MAX_POINTS,
  MIN_POINTS,
  VERTEX_IDS,
  assignSlots,
  chooseInsertEdge,
  chooseRemoval,
  flattenPoint,
  initialTriangle,
  insertVertex,
  planReset,
  regularSlots,
  regularTarget,
} from "./regularPolygon";

const ctx: ValidityContext = { bounds: BOARD_BOUNDS, pxPerUnit: 0.25 };
const ids = (vs: readonly Vertex[]) => vs.map((v) => v.id).join("");
const withPositions = (vs: readonly Vertex[], ps: readonly { x: number; y: number }[]): Vertex[] =>
  vs.map((v, i) => ({ id: v.id, x: ps[i]!.x, y: ps[i]!.y }));

function add(vs: Vertex[]): Vertex[] {
  const ins = insertVertex(vs);
  return withPositions(ins.vertices, regularTarget(ins.vertices, vs, ctx));
}

function remove(vs: Vertex[], id: string): Vertex[] {
  const rest = vs.filter((v) => v.id !== id);
  return withPositions(rest, regularTarget(rest, vs, ctx));
}

describe("initialTriangle", () => {
  it("is upright, lettered A B C clockwise from the top, and centered on the board", () => {
    const tri = initialTriangle();
    expect(ids(tri)).toBe("ABC");
    expect(tri[0]!.y).toBeLessThan(tri[1]!.y);
    expect(tri[0]!.x).toBeCloseTo(0, 9);
    expect(tri[1]!.y).toBeCloseTo(tri[2]!.y, 9);
    expect(tri[1]!.x).toBeGreaterThan(tri[2]!.x);
    expect(signedArea(tri)).toBeGreaterThan(0);
    const c = boundsCenter(boundingBox(tri));
    expect(c.x).toBeCloseTo(0, 9);
    expect(c.y).toBeCloseTo(0, 9);
  });

  it("is the same on every call", () => {
    expect(initialTriangle()).toEqual(initialTriangle());
  });
});

describe("adding a point", () => {
  it("splits the closing edge of a regular shape, so letters run in order", () => {
    const tri = initialTriangle();
    expect(chooseInsertEdge(tri)).toBe(2);
    const ins = insertVertex(tri);
    expect(ins.id).toBe("D");
    expect(ids(ins.vertices)).toBe("ABCD");
  });

  it("inserts on the longest edge of a distorted shape", () => {
    const tri = initialTriangle().map((v) => (v.id === "B" ? { ...v, x: v.x + 60, y: v.y + 40 } : v));
    // A–B is now the longest side.
    expect(chooseInsertEdge(tri)).toBe(0);
    expect(ids(insertVertex(tri).vertices)).toBe("ADBC");
  });

  it("leaves the outline unchanged at the moment of insertion", () => {
    const tri = initialTriangle();
    const ins = insertVertex(tri);
    expect(signedArea(ins.vertices)).toBeCloseTo(signedArea(tri), 6);
    expect(interiorAngles(ins.vertices)[ins.index]).toBeCloseTo(180, 9);
  });

  it("turns the triangle into an upright square, then on up to a hundred points", () => {
    let shape = initialTriangle();
    for (let n = MIN_POINTS + 1; n <= MAX_POINTS; n++) {
      shape = add(shape);
      expect(shape).toHaveLength(n);
      for (const a of interiorAngles(shape)) expect(a).toBeCloseTo(((n - 2) * 180) / n, 6);
      expect(isValidPolygon(shape, ctx)).toBe(true);
      // Same circumradius and visual center as the triangle it grew from.
      const c = boundsCenter(boundingBox(shape));
      expect(c.x).toBeCloseTo(0, 6);
      expect(c.y).toBeCloseTo(0, 6);
      if (n === 4) {
        // Axis-aligned: two points share each y.
        const ys = shape.map((v) => Math.round(v.y)).sort((a, b) => a - b);
        expect(ys[0]).toBe(ys[1]);
        expect(ys[2]).toBe(ys[3]);
      }
      if (n === 10) expect(ids(shape)).toBe("ABCDEFGHIJ");
    }
    // Letters keep running in order round the shape, into subscripts after Z.
    expect(ids(shape)).toBe(VERTEX_IDS.join(""));
  });

  it("names a hundred points without repeats: A to Z, then A₁ to Z₁, and on", () => {
    expect(VERTEX_IDS).toHaveLength(MAX_POINTS);
    expect(new Set(VERTEX_IDS).size).toBe(MAX_POINTS);
    expect(VERTEX_IDS.slice(0, 3)).toEqual(["A", "B", "C"]);
    expect(VERTEX_IDS.slice(25, 28)).toEqual(["Z", "A₁", "B₁"]);
    expect(VERTEX_IDS[MAX_POINTS - 1]).toBe("V₃");
  });

  it("keeps the starting size as the count climbs to a hundred", () => {
    let shape = initialTriangle();
    while (shape.length < MAX_POINTS) shape = add(shape);
    const c = boundsCenter(boundingBox(shape));
    for (const v of shape) expect(distance(v, c)).toBeCloseTo(INITIAL_RADIUS, 0);
  });
});

describe("removing a point", () => {
  it("removes the selected point, otherwise the newest", () => {
    const square = add(initialTriangle());
    expect(chooseRemoval(square, "B", ["A", "B", "C", "D"])).toBe("B");
    expect(chooseRemoval(square, null, ["A", "B", "C", "D"])).toBe("D");
    expect(chooseRemoval(square, "Z", ["A", "B", "C", "D", "E"])).toBe("D");
    expect(chooseRemoval(initialTriangle(), "A", ["A", "B", "C"])).toBeNull();
  });

  it("flattens a corner onto the midpoint of its neighbors", () => {
    const square = add(initialTriangle());
    const p = flattenPoint(square, 3);
    expect(distance(p, square[2]!)).toBeCloseTo(distance(p, square[0]!), 9);
  });

  it("brings a square back to the starting triangle without shrinking or drifting", () => {
    const square = add(initialTriangle());
    const back = remove(square, "D");
    expect(ids(back)).toBe("ABC");
    const tri = initialTriangle();
    back.forEach((v, i) => {
      expect(v.x).toBeCloseTo(tri[i]!.x, 6);
      expect(v.y).toBeCloseTo(tri[i]!.y, 6);
    });
  });

  it("survives many add and remove cycles at the same size", () => {
    let shape = initialTriangle();
    for (let cycle = 0; cycle < 20; cycle++) {
      shape = add(add(shape));
      shape = remove(remove(shape, shape[shape.length - 1]!.id), shape[shape.length - 2]!.id);
    }
    const c = boundsCenter(boundingBox(shape));
    expect(c.x).toBeCloseTo(0, 4);
    expect(c.y).toBeCloseTo(0, 4);
    for (const v of shape) expect(distance(v, { x: 0, y: INITIAL_RADIUS / 4 })).toBeCloseTo(INITIAL_RADIUS, 3);
  });
});

describe("regular targets", () => {
  it("keep cyclic order and pick the rotation that travels least", () => {
    const slots = regularSlots(5, { x: 0, y: 0 }, 300);
    // The same pentagon, listed starting from its third slot.
    const shifted = [2, 3, 4, 0, 1].map((k) => slots[k]!);
    const target = assignSlots(shifted, slots);
    target.forEach((p, i) => expect(distance(p, shifted[i]!)).toBeCloseTo(0, 9));
  });

  it("grow a tiny shape until every clearance holds, and shrink a huge one to fit", () => {
    const tiny = regularSlots(10, { x: 0, y: 0 }, 40);
    const grown = regularTarget(tiny, tiny, ctx);
    expect(isValidPolygon(grown, ctx)).toBe(true);
    const corner = regularSlots(10, { x: 400, y: 400 }, 480);
    const fitted = regularTarget(corner, corner, ctx);
    expect(isValidPolygon(fitted, ctx)).toBe(true);
  });
});

describe("planReset", () => {
  it("sends A, B and C home and lays every other point along a side", () => {
    let shape = initialTriangle();
    for (let i = 0; i < 4; i++) shape = add(shape);
    // Scramble it a little.
    shape = shape.map((v, i) => ({ ...v, x: v.x * 0.8 + i * 3, y: v.y * 0.7 - 20 }));
    const plan = planReset(shape);
    expect(plan.survivors.sort().join("")).toBe("ABC");
    expect(plan.final).toEqual(initialTriangle());
    const tri = initialTriangle();
    shape.forEach((v, i) => {
      const t = plan.targets[i]!;
      const home = tri.find((c) => c.id === v.id);
      if (home) {
        expect(distance(t, home)).toBeCloseTo(0, 9);
      } else {
        // On a side: the angle there is 180°.
        const onSide = tri.some((a, k) => {
          const b = tri[(k + 1) % 3]!;
          return Math.abs(distance(a, t) + distance(t, b) - distance(a, b)) < 1e-6;
        });
        expect(onSide).toBe(true);
      }
    });
  });

  it("still finds three corners when an original letter is gone", () => {
    let shape = add(initialTriangle());
    shape = remove(shape, "A");
    expect(ids(shape)).toBe("BCD");
    const plan = planReset(shape);
    expect(plan.final.map((v) => v.id).join("")).toBe("ABC");
    expect(plan.targets).toHaveLength(3);
  });
});
