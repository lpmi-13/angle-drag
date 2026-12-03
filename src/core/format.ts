/**
 * Angle wording. Values keep full precision everywhere else and are rounded
 * only here, for display: whole degrees for an exactly regular shape (tenths
 * when its angle isn't whole, as for a heptagon), tenths while distorted.
 */

function rounded(deg: number, exact: boolean): string {
  const whole = Math.round(deg);
  if (exact && Math.abs(deg - whole) < 0.005) return String(whole);
  return (Math.round(deg * 10) / 10).toFixed(1);
}

/** "60°", "74.3°". */
export function formatAngle(deg: number, exact: boolean): string {
  return `${rounded(deg, exact)}°`;
}

/** "74.3 degrees", for screen readers. */
export function spokenAngle(deg: number, exact: boolean): string {
  const text = rounded(deg, exact);
  return `${text} ${text === "1" ? "degree" : "degrees"}`;
}

/** True when a corner reads as a right angle to display precision. */
export const isRightAngle = (deg: number): boolean => Math.abs(deg - 90) < 0.05;

export const pointsLabel = (n: number): string => `${n} ${n === 1 ? "point" : "points"}`;

/** "B", "B and D", "B, D and F". */
export function listIds(ids: readonly string[]): string {
  if (ids.length <= 1) return ids.join("");
  return `${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]}`;
}
