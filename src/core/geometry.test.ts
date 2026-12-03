import { describe, expect, it } from "vitest";
import {
  BOARD_BOUNDS,
  CLEARANCE_PX,
  angleSum,
  clearancesFor,
  evaluatePolygon,
  evaluateVertex,
  interiorAngles,
  isValidPolygon,
  segmentDistance,
  signedArea,
  type Point,
  type ValidityContext,
} from "./geometry";
import { MAX_POINTS, MIN_POINTS, initialTriangle, regularSlots } from "./regularPolygon";

const desktop: ValidityContext = { bounds: BOARD_BOUNDS, pxPerUnit: 0.5 };
const phone: ValidityContext = { bounds: BOARD_BOUNDS, pxPerUnit: 0.22 };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("interiorAngles", () => {
  it("reads 60° at every corner of the starting triangle", () => {
    for (const a of interiorAngles(initialTriangle())) expect(a).toBeCloseTo(60, 9);
  });

  it("reads 90° at every corner of a regular square", () => {
    for (const a of interiorAngles(regularSlots(4, { x: 0, y: 0 }, 300))) expect(a).toBeCloseTo(90, 9);
  });

  it("gives every regular n-gon (n − 2) × 180° in total, shared equally", () => {
    for (let n = MIN_POINTS; n <= MAX_POINTS; n++) {
      const angles = interiorAngles(regularSlots(n, { x: 12, y: -30 }, 350));
      expect(sum(angles)).toBeCloseTo(angleSum(n), 9);
      for (const a of angles) expect(a).toBeCloseTo(angleSum(n) / n, 9);
    }
  });

  it("changes only the dragged corner and its neighbors", () => {
    const square = regularSlots(4, { x: 0, y: 0 }, 300);
    const moved = square.slice();
    moved[0] = { x: moved[0]!.x + 60, y: moved[0]!.y - 40 };
    const before = interiorAngles(square);
    const after = interiorAngles(moved);
    expect(after).toHaveLength(4);
    expect(after[2]).toBeCloseTo(before[2]!, 9);
    expect(after[0]).not.toBeCloseTo(before[0]!, 3);
    expect(after[1]).not.toBeCloseTo(before[1]!, 3);
    expect(after[3]).not.toBeCloseTo(before[3]!, 3);
    expect(sum(after)).toBeCloseTo(360, 9);
  });

  it("reads a straight angle as 180° and a reflex corner as more than 180°", () => {
    const withMidpoint: Point[] = [
      { x: 0, y: -100 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
      { x: -100, y: 100 },
    ];
    expect(interiorAngles(withMidpoint)[2]).toBeCloseTo(180, 9);
    const dart: Point[] = [
      { x: 0, y: -100 },
      { x: 100, y: 100 },
      { x: 0, y: 40 },
      { x: -100, y: 100 },
    ];
    const angles = interiorAngles(dart);
    expect(angles[2]).toBeGreaterThan(180);
    expect(sum(angles)).toBeCloseTo(360, 9);
  });
});

describe("evaluatePolygon", () => {
  it("accepts every regular shape the app can make, on a phone", () => {
    expect(isValidPolygon(initialTriangle(), phone)).toBe(true);
    for (let n = MIN_POINTS; n <= MAX_POINTS; n++) {
      expect(isValidPolygon(regularSlots(n, { x: 0, y: 0 }, 420), phone)).toBe(true);
    }
  });

  it("stops a corner the turn clearance before the opposite side", () => {
    // Base from (−200, 100) to (200, 100); apex straight above it.
    const apexAt = (gapPx: number): Point[] => [
      { x: 0, y: 100 - gapPx / desktop.pxPerUnit },
      { x: 200, y: 100 },
      { x: -200, y: 100 },
    ];
    expect(isValidPolygon(apexAt(CLEARANCE_PX.turn + 0.05), desktop)).toBe(true);
    expect(isValidPolygon(apexAt(CLEARANCE_PX.turn - 0.05), desktop)).toBe(false);
    expect(isValidPolygon(apexAt(0), desktop)).toBe(false);
    // Past the base the winding reverses: a hard failure, whatever the clearance.
    expect(evaluatePolygon(apexAt(-40), desktop).ok).toBe(false);
  });

  it("lets a corner of four or more points go flat and on into a dent", () => {
    const s = desktop.pxPerUnit;
    const square = (bulgePx: number): Point[] => [
      { x: -200, y: -200 },
      { x: 0, y: -200 - bulgePx / s }, // between two top corners
      { x: 200, y: -200 },
      { x: 200, y: 200 },
      { x: -200, y: 200 },
    ];
    for (const bulge of [20, 0, -1e-7, -60]) expect(isValidPolygon(square(bulge), desktop)).toBe(true);
    const dent = interiorAngles(square(-60));
    expect(dent[1]).toBeGreaterThan(180);
    expect(dent.reduce((a, b) => a + b, 0)).toBeCloseTo(angleSum(5), 9);
  });

  it("stops a dent the edge clearance before it reaches the far side", () => {
    const s = desktop.pxPerUnit;
    // The top-middle point pushed down toward the bottom side.
    const dented = (gapPx: number): Point[] => [
      { x: -200, y: -200 },
      { x: 0, y: 200 - gapPx / s },
      { x: 200, y: -200 },
      { x: 200, y: 200 },
      { x: -200, y: 200 },
    ];
    expect(isValidPolygon(dented(CLEARANCE_PX.edge + 0.05), desktop)).toBe(true);
    expect(isValidPolygon(dented(CLEARANCE_PX.edge - 0.05), desktop)).toBe(false);
    expect(evaluatePolygon(dented(-10), desktop).ok).toBe(false);
  });

  it("keeps neighboring points far enough apart to grab separately", () => {
    const s = desktop.pxPerUnit;
    // A pentagon whose two top corners close in on each other.
    const shape = (apartPx: number): Point[] => {
      const dx = apartPx / s / 2;
      return [
        { x: -300, y: 100 },
        { x: -dx, y: -300 },
        { x: dx, y: -300 },
        { x: 300, y: 100 },
        { x: 0, y: 300 },
      ];
    };
    expect(isValidPolygon(shape(CLEARANCE_PX.neighbor + 0.5), desktop)).toBe(true);
    const close = evaluatePolygon(shape(CLEARANCE_PX.neighbor - 0.5), desktop);
    expect(close.ok).toBe(true);
    expect(close.margin).toBeCloseTo(-0.5, 6);
  });

  it("keeps opposite sides of a thin shape apart", () => {
    const s = desktop.pxPerUnit;
    const strip = (heightPx: number): Point[] => [
      { x: -300, y: -heightPx / s / 2 },
      { x: 300, y: -heightPx / s / 2 },
      { x: 300, y: heightPx / s / 2 },
      { x: -300, y: heightPx / s / 2 },
    ];
    expect(isValidPolygon(strip(40), desktop)).toBe(true);
    const thin = evaluatePolygon(strip(6), desktop);
    expect(thin.ok).toBe(true);
    expect(thin.margin).toBeLessThan(0);
  });

  it("measures the gap between edges that share no point", () => {
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 4 }, { x: 10, y: 4 })).toBeCloseTo(4, 9);
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(0);
  });

  it("rejects crossed edges, reversed winding and points outside the region", () => {
    const bowTie: Point[] = [
      { x: -100, y: -100 },
      { x: 100, y: 100 },
      { x: 100, y: -100 },
      { x: -100, y: 100 },
    ];
    expect(evaluatePolygon(bowTie, desktop).ok).toBe(false);
    const reversed = initialTriangle().slice().reverse();
    expect(signedArea(reversed)).toBeLessThan(0);
    expect(evaluatePolygon(reversed, desktop).ok).toBe(false);
    const outside = initialTriangle().map((p, i) => (i === 0 ? { ...p, y: -501 } : p));
    expect(evaluatePolygon(outside, desktop).ok).toBe(false);
  });

  it("measures clearances in screen pixels, so a smaller board is stricter", () => {
    const small: Point[] = regularSlots(10, { x: 0, y: 0 }, 140);
    expect(isValidPolygon(small, desktop)).toBe(true);
    expect(isValidPolygon(small, phone)).toBe(false);
  });

  it("allows a lowered floor for gestures that start out tight", () => {
    const small: Point[] = regularSlots(10, { x: 0, y: 0 }, 140);
    const { margin } = evaluatePolygon(small, phone);
    expect(isValidPolygon(small, phone, margin - 1e-9)).toBe(true);
  });
});

describe("clearances for many points", () => {
  it("are the fixed pixel clearances up to ten points, on a phone or a desktop", () => {
    for (const s of [0.22, 0.29, 0.5]) {
      for (let n = MIN_POINTS; n <= 10; n++) {
        const c = clearancesFor(n, s);
        expect(c.neighbor).toBe(CLEARANCE_PX.neighbor);
        expect(c.turn).toBe(CLEARANCE_PX.turn);
        expect(c.edge).toBe(CLEARANCE_PX.edge);
      }
    }
  });

  it("ease as points are added, so a regular shape with a hundred points is still valid", () => {
    let last = clearancesFor(10, 0.29);
    for (let n = 11; n <= MAX_POINTS; n++) {
      const c = clearancesFor(n, 0.29);
      expect(c.turn).toBeLessThanOrEqual(last.turn);
      expect(c.neighbor).toBeLessThanOrEqual(last.neighbor);
      expect(c.turn).toBeGreaterThan(0);
      last = c;
      expect(evaluatePolygon(regularSlots(n, { x: 0, y: 0 }, 400), { ...desktop, pxPerUnit: 0.29 }).margin).toBeGreaterThan(0);
    }
  });
});

describe("evaluateVertex", () => {
  it("agrees with the full check whenever only that vertex has moved", () => {
    let seed = 3;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (const n of [3, 4, 5, 8, 20, 60]) {
      const start = regularSlots(n, { x: 0, y: 0 }, 380);
      for (let trial = 0; trial < 300; trial++) {
        const i = Math.floor(random() * n);
        const reach = random() < 0.5 ? 60 : 900;
        const moved = start.slice();
        moved[i] = { x: start[i]!.x + (random() - 0.5) * reach, y: start[i]!.y + (random() - 0.5) * reach };
        const full = isValidPolygon(moved, phone);
        const local = evaluateVertex(moved, i, phone);
        expect(local.ok && local.margin >= 0).toBe(full);
      }
    }
  });
});
