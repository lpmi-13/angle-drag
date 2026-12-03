import { describe, expect, it } from "vitest";
import { easeInOut } from "./easing";
import {
  BOARD_BOUNDS,
  angleSum,
  distance,
  evaluatePolygon,
  interiorAngles,
  isValidPolygon,
  segmentsIntersect,
  signedArea,
  type Point,
  type ValidityContext,
  type Vertex,
} from "./geometry";
import { polarMorph } from "./morph";
import {
  HALVE_FROM,
  MAX_POINTS,
  canDoubleCount,
  canHalveCount,
  chooseHalving,
  doubleTarget,
  doubleVertices,
  flattenPoint,
  halveTarget,
  halvedCount,
  initialTriangle,
  insertVertex,
  nearestRegular,
  placeRegular,
  regularAt,
  regularTarget,
} from "./regularPolygon";

const phone: ValidityContext = { bounds: BOARD_BOUNDS, pxPerUnit: 0.22 };
const ids = (vs: readonly Vertex[]) => vs.map((v) => v.id).join("");
const withPositions = (vs: readonly Vertex[], ps: readonly Point[]): Vertex[] =>
  vs.map((v, i) => ({ id: v.id, x: ps[i]!.x, y: ps[i]!.y }));

/** Add, settled, as the app does it. */
function add(vs: Vertex[]): Vertex[] {
  const ins = insertVertex(vs);
  return withPositions(ins.vertices, regularTarget(ins.vertices, vs, phone));
}

/** Double, settled. */
function double(vs: Vertex[]): Vertex[] {
  const d = doubleVertices(vs);
  return withPositions(d.vertices, doubleTarget(vs, phone));
}

/** Halve, settled. */
function halve(vs: Vertex[], history: string[], selected: string | null = null): Vertex[] {
  const going = new Set(chooseHalving(vs, selected, history));
  const kept = vs.filter((v) => !going.has(v.id));
  return withPositions(kept, halveTarget(kept, phone));
}

function expectRegular(pts: readonly Point[]) {
  const n = pts.length;
  for (const a of interiorAngles(pts)) expect(a).toBeCloseTo(angleSum(n) / n, 6);
  const side = distance(pts[0]!, pts[1]!);
  pts.forEach((p, i) => expect(distance(p, pts[(i + 1) % n]!)).toBeCloseTo(side, 6));
  expect(isValidPolygon(pts, phone)).toBe(true);
}

function expectSamePlaces(a: readonly Point[], b: readonly Point[]) {
  expect(a).toHaveLength(b.length);
  a.forEach((p, i) => {
    expect(p.x).toBeCloseTo(b[i]!.x, 6);
    expect(p.y).toBeCloseTo(b[i]!.y, 6);
  });
}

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

/** A random valid convex shape, made by jostling a regular one. */
function randomShape(random: () => number, n: number): Vertex[] {
  for (;;) {
    const c = { x: (random() - 0.5) * 300, y: (random() - 0.5) * 300 };
    const r = 150 + random() * 200;
    const pts = regularAt(n, c, r, random() * Math.PI * 2).map((p) => ({
      x: p.x + (random() - 0.5) * r * 0.5,
      y: p.y + (random() - 0.5) * r * 0.5,
    }));
    if (isValidPolygon(pts, phone)) return pts.map((p, i) => ({ id: "ABCDEFGHIJ"[i]!, ...p }));
  }
}

describe("when Double and Halve are offered", () => {
  it("doubles up to 50 points and halves from 6", () => {
    const counts = Array.from({ length: MAX_POINTS - 2 }, (_, i) => i + 3);
    expect(counts.filter(canDoubleCount)).toEqual(counts.filter((n) => n <= 50));
    expect(counts.filter(canHalveCount)).toEqual(counts.filter((n) => n >= 6));
    expect(HALVE_FROM).toBe(6);
  });

  it("keeps the larger half of an odd count", () => {
    expect([6, 7, 8, 9, 10, 99, 100].map(halvedCount)).toEqual([3, 4, 4, 5, 5, 50, 50]);
  });
});

describe("nearestRegular", () => {
  it("finds a regular polygon exactly, wherever it starts", () => {
    for (let n = 3; n <= 10; n++) {
      const pts = regularAt(n, { x: 40, y: -25 }, 310, 0.7);
      const fit = nearestRegular(pts);
      expectSamePlaces(regularAt(n, fit.center, fit.radius, fit.phase), pts);
    }
  });
});

describe("placeRegular", () => {
  it("slides a shape the shortest way into the region, keeping its size", () => {
    const pts = placeRegular(4, { x: 480, y: 0 }, 200, 0, phone);
    expect(Math.max(...pts.map((p) => p.x))).toBeCloseTo(500, 4);
    expect(distance(pts[0]!, pts[2]!)).toBeCloseTo(400, 6);
    expect(pts[1]!.y).toBeCloseTo(200, 6);
  });

  it("shrinks a shape only when it can't fit", () => {
    const pts = placeRegular(4, { x: 0, y: 0 }, 900, Math.PI / 4, phone);
    expect(isValidPolygon(pts, phone)).toBe(true);
    expect(Math.max(...pts.map((p) => p.x))).toBeLessThanOrEqual(500);
  });
});

describe("doubling", () => {
  it("puts a new point in the middle of every side without changing the outline", () => {
    const tri = initialTriangle();
    const d = doubleVertices(tri);
    expect(ids(d.vertices)).toBe("ADBECF");
    expect(d.added).toEqual(["D", "E", "F"]);
    d.vertices.forEach((v, i) => {
      if (i % 2) expectSamePlaces([v], [flattenPoint(d.vertices, i)]);
    });
    expect(signedArea(d.vertices)).toBeCloseTo(signedArea(tri), 6);
  });

  it("turns the starting triangle into a hexagon round its own corners", () => {
    const tri = initialTriangle();
    const hex = double(tri);
    expectRegular(hex);
    expectSamePlaces(
      hex.filter((_, i) => i % 2 === 0),
      tri,
    );
    for (const a of interiorAngles(hex)) expect(a).toBeCloseTo(120, 6);
  });

  it("keeps the corners of a square and a pentagon as they double", () => {
    const square = add(initialTriangle());
    const pentagon = add(square);
    for (const shape of [square, pentagon]) {
      const doubled = double(shape);
      expectRegular(doubled);
      expectSamePlaces(
        doubled.filter((_, i) => i % 2 === 0),
        shape,
      );
    }
  });

  it("uses the lowest free letters", () => {
    const tri = initialTriangle();
    const d = doubleVertices([tri[0]!, { ...tri[1]!, id: "E" }, tri[2]!]);
    expect(ids(d.vertices)).toBe("ABEDCF");
  });

  it("settles any shape into a valid regular one, through a continuous fill", () => {
    const random = rng(11);
    for (let trial = 0; trial < 40; trial++) {
      const shape = randomShape(random, 3 + (trial % 3));
      const d = doubleVertices(shape);
      const target = doubleTarget(shape, phone);
      expectRegular(target);
      const morph = polarMorph(d.vertices, target);
      for (let k = 0; k <= 40; k++) {
        const frame = morph.at(easeInOut(k / 40));
        expect(isSimple(frame)).toBe(true);
        expect(signedArea(frame)).toBeGreaterThan(0);
      }
    }
  });
});

describe("many points", () => {
  it("doubles 3 → 6 → … → 96 and halves back down, every corner of the start kept", () => {
    let shape: Vertex[] = initialTriangle();
    const history = shape.map((v) => v.id);
    const steps: Vertex[][] = [shape];
    while (canDoubleCount(shape.length)) {
      const d = doubleVertices(shape);
      history.push(...d.added);
      shape = double(shape);
      expectRegular(shape);
      steps.push(shape);
    }
    expect(shape).toHaveLength(96);
    while (canHalveCount(shape.length)) {
      const going = new Set(chooseHalving(shape, null, history));
      shape = halve(shape, history);
      for (let i = history.length - 1; i >= 0; i--) if (going.has(history[i]!)) history.splice(i, 1);
      expectRegular(shape);
      expectSamePlaces(shape, steps.find((s) => s.length === shape.length)!);
    }
    expect(ids(shape)).toBe("ABC");
  });
});

describe("halving", () => {
  it("takes the newest half, never two neighbors", () => {
    let shape = initialTriangle();
    const history = ["A", "B", "C"];
    for (let n = 4; n <= 10; n++) {
      shape = add(shape);
      history.push(shape.find((v) => !history.includes(v.id))!.id);
      if (n < HALVE_FROM) continue;
      for (const selected of [null, ...shape.map((v) => v.id)]) {
        const going = chooseHalving(shape, selected, history);
        expect(going).toHaveLength(n - halvedCount(n));
        if (selected) expect(going).toContain(selected);
        const at = going.map((id) => shape.findIndex((v) => v.id === id));
        for (const i of at) expect(at).not.toContain((i + 1) % n);
      }
    }
  });

  it("brings a doubled triangle back to the very same triangle", () => {
    const tri = initialTriangle();
    const hex = double(tri);
    const history = ["A", "B", "C", "D", "E", "F"];
    expect(chooseHalving(hex, null, history)).toEqual(["D", "E", "F"]);
    const back = halve(hex, history);
    expect(ids(back)).toBe("ABC");
    expectSamePlaces(back, tri);
  });

  it("leaves the alternate corners of a regular hexagon exactly where they are", () => {
    let hex = initialTriangle();
    for (let i = 0; i < 3; i++) hex = add(hex);
    expect(ids(hex)).toBe("ABCDEF");
    const history = ["A", "B", "C", "D", "E", "F"];
    expect(chooseHalving(hex, null, history)).toEqual(["B", "D", "F"]);
    const tri = halve(hex, history);
    expect(ids(tri)).toBe("ACE");
    expectSamePlaces(tri, [hex[0]!, hex[2]!, hex[4]!]);
    expectRegular(tri);
  });

  it("takes the selected point and every other one from it", () => {
    let hex = initialTriangle();
    for (let i = 0; i < 3; i++) hex = add(hex);
    expect(chooseHalving(hex, "A", ["A", "B", "C", "D", "E", "F"])).toEqual(["A", "C", "E"]);
  });

  it("halves an odd count to the larger half, the newest point always going", () => {
    let shape = initialTriangle();
    for (let i = 0; i < 4; i++) shape = add(shape);
    expect(ids(shape)).toBe("ABCDEFG");
    const history = ["A", "B", "C", "D", "E", "F", "G"];
    expect(chooseHalving(shape, null, history)).toEqual(["C", "E", "G"]);
    const square = halve(shape, history);
    expect(ids(square)).toBe("ABDF");
    expectRegular(square);
  });

  it("settles any shape into a valid regular one", () => {
    const random = rng(5);
    for (let trial = 0; trial < 40; trial++) {
      const n = HALVE_FROM + (trial % 5);
      const shape = randomShape(random, n);
      const kept = shape.filter((_, i) => i % 2 === 0);
      // The points left are a valid convex shape before they settle…
      expect(evaluatePolygon(kept, { ...phone, pxPerUnit: 1e-3 }).ok).toBe(true);
      // …and a regular one after.
      expectRegular(halveTarget(kept, phone));
    }
  });
});
