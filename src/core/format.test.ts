import { describe, expect, it } from "vitest";
import { cubicBezier, easeInOut } from "./easing";
import { formatAngle, isRightAngle, spokenAngle } from "./format";

describe("formatAngle", () => {
  it("shows whole degrees for exact regular shapes", () => {
    expect(formatAngle(60, true)).toBe("60°");
    expect(formatAngle(90.0000000001, true)).toBe("90°");
    expect(formatAngle(144, true)).toBe("144°");
  });

  it("keeps a tenth when a regular angle isn't whole", () => {
    expect(formatAngle(900 / 7, true)).toBe("128.6°");
  });

  it("shows tenths while distorted, even on a whole value", () => {
    expect(formatAngle(74.26, false)).toBe("74.3°");
    expect(formatAngle(90, false)).toBe("90.0°");
    expect(formatAngle(179.96, false)).toBe("180.0°");
  });

  it("speaks the same value", () => {
    expect(spokenAngle(74.26, false)).toBe("74.3 degrees");
    expect(spokenAngle(60, true)).toBe("60 degrees");
  });

  it("knows a right angle at display precision", () => {
    expect(isRightAngle(90.04)).toBe(true);
    expect(isRightAngle(90.06)).toBe(false);
  });
});

describe("easing", () => {
  it("runs from 0 to 1, symmetric about the middle, never backwards", () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 5);
    expect(easeInOut(0.25) + easeInOut(0.75)).toBeCloseTo(1, 5);
    let prev = 0;
    for (let k = 1; k <= 100; k++) {
      const v = easeInOut(k / 100);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it("is the identity for a linear curve", () => {
    const linear = cubicBezier(0.25, 0.25, 0.75, 0.75);
    expect(linear(0.3)).toBeCloseTo(0.3, 5);
  });
});
