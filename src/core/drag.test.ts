import { describe, expect, it } from "vitest";
import { constrainMove, gestureFloor } from "./drag";
import {
  BOARD_BOUNDS,
  CLEARANCE_PX,
  distance,
  evaluatePolygon,
  isValidPolygon,
  pointSegmentDistance,
  type Point,
  type ValidityContext,
} from "./geometry";
import { initialTriangle, regularSlots } from "./regularPolygon";

const ctx: ValidityContext = { bounds: BOARD_BOUNDS, pxPerUnit: 0.4 };

/** A small deterministic PRNG so the fuzz tests are repeatable. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("constrainMove", () => {
  it("follows the pointer exactly while the shape stays valid", () => {
    const tri = initialTriangle();
    const target = { x: tri[0]!.x + 40, y: tri[0]!.y + 25 };
    const r = constrainMove(tri, 0, target, ctx);
    expect(r.blocked).toBe(false);
    expect(r.point).toEqual(target);
  });

  it("stops a slow drag toward the opposite side at the configured gap", () => {
    let pts: Point[] = initialTriangle();
    const base = [pts[1]!, pts[2]!] as const;
    for (let y = pts[0]!.y; y < 600; y += 3) {
      const r = constrainMove(pts, 0, { x: 0, y }, ctx);
      pts = pts.map((p, i) => (i === 0 ? r.point : p));
    }
    const gapPx = pointSegmentDistance(pts[0]!, base[0], base[1]) * ctx.pxPerUnit;
    expect(gapPx).toBeGreaterThanOrEqual(CLEARANCE_PX.turn - 1e-6);
    expect(gapPx).toBeLessThan(CLEARANCE_PX.turn + 0.5);
  });

  it("stops a fast jump at the same place instead of teleporting through", () => {
    const tri = initialTriangle();
    const r = constrainMove(tri, 0, { x: 0, y: 480 }, ctx);
    expect(r.blocked).toBe(true);
    const gapPx = pointSegmentDistance(r.point, tri[1]!, tri[2]!) * ctx.pxPerUnit;
    expect(gapPx).toBeGreaterThanOrEqual(CLEARANCE_PX.turn - 1e-6);
    expect(gapPx).toBeLessThan(CLEARANCE_PX.turn + 0.5);
    expect(r.point.y).toBeLessThan(tri[1]!.y);
  });

  it("slides along a boundary rather than sticking to it", () => {
    let pts: Point[] = initialTriangle();
    // Pin the apex against the base...
    pts[0] = constrainMove(pts, 0, { x: 0, y: 480 }, ctx).point;
    const pinned = pts[0]!;
    // ...then pull below the base and off to the side.
    const r = constrainMove(pts, 0, { x: 150, y: 480 }, ctx);
    expect(r.blocked).toBe(true);
    expect(r.point.x).toBeGreaterThan(pinned.x + 100);
    expect(isValidPolygon(pts.map((p, i) => (i === 0 ? r.point : p)), ctx)).toBe(true);
  });

  it("keeps the vertex inside the drawing region", () => {
    const tri = initialTriangle();
    const r = constrainMove(tri, 0, { x: -900, y: -900 }, ctx);
    expect(r.blocked).toBe(true);
    expect(r.point.x).toBeGreaterThanOrEqual(BOARD_BOUNDS.minX);
    expect(r.point.y).toBeGreaterThanOrEqual(BOARD_BOUNDS.minY);
  });

  it("never yields an invalid shape, however wild the pointer", () => {
    const random = rng(7);
    for (const n of [3, 4, 5, 7, 10]) {
      let pts: Point[] = regularSlots(n, { x: 0, y: 0 }, 380);
      for (let step = 0; step < 400; step++) {
        const i = Math.floor(random() * n);
        // Mix small moves with huge jumps across the board.
        const reach = random() < 0.3 ? 1200 : 60;
        const target = {
          x: pts[i]!.x + (random() - 0.5) * reach,
          y: pts[i]!.y + (random() - 0.5) * reach,
        };
        const r = constrainMove(pts, i, target, ctx);
        pts = pts.map((p, k) => (k === i ? r.point : p));
        expect(isValidPolygon(pts, ctx)).toBe(true);
      }
    }
  });

  it("lets a gesture that starts tight keep moving without getting tighter", () => {
    const phone: ValidityContext = { bounds: BOARD_BOUNDS, pxPerUnit: 0.15 };
    const pts: Point[] = regularSlots(10, { x: 0, y: 0 }, 150);
    const start = evaluatePolygon(pts, phone);
    expect(start.margin).toBeLessThan(0);
    const floor = gestureFloor(pts, phone);
    // Moving a point outward loosens things up, so it is allowed.
    const out = constrainMove(pts, 0, { x: pts[0]!.x * 1.4, y: pts[0]!.y * 1.4 }, phone, floor);
    expect(distance(out.point, pts[0]!)).toBeGreaterThan(10);
    const after = evaluatePolygon(
      pts.map((p, i) => (i === 0 ? out.point : p)),
      phone,
    );
    expect(after.ok).toBe(true);
    expect(after.margin).toBeGreaterThanOrEqual(floor);
  });
});
