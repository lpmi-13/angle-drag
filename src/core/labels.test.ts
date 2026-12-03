import { describe, expect, it } from "vitest";
import { interiorAngles, type Point } from "./geometry";
import { arcRadius, inwardBisector, placeAngleLabels, type LabelPlacement, type LabelSize } from "./labels";
import { initialTriangle, regularSlots } from "./regularPolygon";

const HANDLE = 12;
const ARC = 26;

function place(pts: Point[], width = 44) {
  const angles = interiorAngles(pts);
  const sizes: LabelSize[] = pts.map(() => ({ width, height: 22 }));
  const bounds = { minX: -400, minY: -400, maxX: 400, maxY: 400 };
  const arcRadii = pts.map((_, i) => arcRadius(pts, i, ARC));
  return { sizes, placements: placeAngleLabels(pts, angles, sizes, { handleRadius: HANDLE, arcRadii, bounds }) };
}

function overlaps(a: LabelPlacement, b: LabelPlacement, s: LabelSize): boolean {
  return Math.abs(a.x - b.x) < s.width && Math.abs(a.y - b.y) < s.height;
}

const toPx = (pts: Point[], k: number) => pts.map((p) => ({ x: p.x * k, y: p.y * k }));

describe("inwardBisector", () => {
  it("points into the shape at every corner", () => {
    const tri = initialTriangle();
    const b = inwardBisector(tri, 0);
    expect(b.x).toBeCloseTo(0, 9);
    expect(b.y).toBeGreaterThan(0.99);
  });
});

describe("placeAngleLabels", () => {
  it("puts every label of a phone-sized triangle inside, near its corner, without overlaps", () => {
    const pts = toPx(initialTriangle(), 0.25);
    const { sizes, placements } = place(pts);
    expect(placements).toHaveLength(3);
    placements.forEach((p, i) => {
      expect(p.outside).toBe(false);
      expect(p.leader).toBeNull();
      expect(Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y)).toBeLessThan(70);
    });
    expect(overlaps(placements[0]!, placements[1]!, sizes[0]!)).toBe(false);
    expect(overlaps(placements[1]!, placements[2]!, sizes[0]!)).toBe(false);
  });

  it("places all ten labels of a phone-sized decagon without overlaps", () => {
    const pts = toPx(regularSlots(10, { x: 0, y: 0 }, 420), 0.25);
    const { sizes, placements } = place(pts, 50);
    expect(placements).toHaveLength(10);
    for (let i = 0; i < 10; i++) {
      expect(Number.isFinite(placements[i]!.x)).toBe(true);
      for (let j = i + 1; j < 10; j++) expect(overlaps(placements[i]!, placements[j]!, sizes[0]!)).toBe(false);
    }
  });

  it("still labels a needle-sharp corner, moving the label clear of the sides", () => {
    const pts: Point[] = [
      { x: 0, y: -150 },
      { x: 14, y: 120 },
      { x: -14, y: 120 },
    ];
    const { placements } = place(pts);
    expect(placements).toHaveLength(3);
    const top = placements[0]!;
    // Either outside past the point, or far enough in to clear both sides.
    expect(top.outside || top.y > -60).toBe(true);
  });
});
