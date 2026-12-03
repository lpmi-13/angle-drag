/**
 * Pure polygon geometry: vectors, area, angles, and the validity rules that
 * keep a dragged polygon simple (no sides touching or crossing) with visible
 * clearances. Corners may dent inward past 180°; a triangle, which cannot
 * dent, stays clear of going flat.
 *
 * Coordinates are SVG viewBox units with y growing downward. A polygon whose
 * vertices run clockwise on screen has a positive signed area here, and that is
 * the winding every polygon in the app keeps.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Vertex extends Point {
  /** Stable identity, also the letter drawn on the point (A, B, C …). */
  readonly id: string;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Half the side of the square region every vertex must stay inside. */
export const BOARD_HALF = 500;
export const BOARD_BOUNDS: Bounds = {
  minX: -BOARD_HALF,
  minY: -BOARD_HALF,
  maxX: BOARD_HALF,
  maxY: BOARD_HALF,
};

/**
 * Circumradius of the starting triangle, in viewBox units. Clearances for
 * shapes with many points are measured against the regular shape of this size.
 */
export const REFERENCE_RADIUS = 400;

/**
 * On-screen clearances, in CSS pixels, for shapes with few points (see
 * clearancesFor for many). They are converted to viewBox units at the board's
 * current scale, so a stop feels the same on a phone and a desktop.
 */
export const CLEARANCE_PX = {
  /** Neighboring points stay far enough apart to be grabbed separately. */
  neighbor: 28,
  /** A triangle's corner stays this far from the line joining the other two. */
  turn: 8,
  /** Edges that don't share a point stay this far apart. */
  edge: 8,
  /**
   * The square root of the smallest allowed area. Kept below what the turn and
   * neighbor rules already imply, so it only catches a collapse into a line.
   */
  area: 12,
} as const;

export interface Clearances {
  neighbor: number;
  turn: number;
  edge: number;
  area: number;
}

/** Measurements of the regular n-gon with circumradius 1. */
export interface RegularMeasures {
  side: number;
  /** A corner's distance from the line through its two neighbors. */
  turn: number;
  /** The gap between the nearest two sides that share no point (Infinity for a triangle). */
  edge: number;
  /** The square root of the area. */
  rootArea: number;
}

export function regularMeasures(n: number): RegularMeasures {
  const v = (k: number) => ({ x: Math.cos((2 * Math.PI * k) / n), y: Math.sin((2 * Math.PI * k) / n) });
  return {
    side: 2 * Math.sin(Math.PI / n),
    turn: 1 - Math.cos((2 * Math.PI) / n),
    edge: n >= 4 ? segmentDistance(v(0), v(1), v(2), v(3)) : Infinity,
    rootArea: Math.sqrt((n / 2) * Math.sin((2 * Math.PI) / n)),
  };
}

const clearanceCache = new Map<string, Clearances>();

/**
 * The clearances for a shape with `n` points on a board drawn at `pxPerUnit`.
 * Up to about ten points they are CLEARANCE_PX. Past that, the regular shape
 * itself has shorter sides and flatter corners than those allow, so each rule
 * eases to a share of what the regular shape at the starting size has: that
 * shape stays comfortably valid, and a dragged point still stops well short of
 * a flat corner, a neighbor or another side.
 */
export function clearancesFor(n: number, pxPerUnit: number): Clearances {
  const key = `${n}:${pxPerUnit}`;
  let c = clearanceCache.get(key);
  if (!c) {
    const m = regularMeasures(n);
    const ref = REFERENCE_RADIUS * pxPerUnit;
    c = {
      neighbor: Math.min(CLEARANCE_PX.neighbor, 0.6 * m.side * ref),
      turn: Math.min(CLEARANCE_PX.turn, 0.5 * m.turn * ref),
      edge: Math.min(CLEARANCE_PX.edge, 0.5 * m.edge * ref),
      area: CLEARANCE_PX.area,
    };
    if (clearanceCache.size > 400) clearanceCache.clear();
    clearanceCache.set(key, c);
  }
  return c;
}

export interface ValidityContext {
  bounds: Bounds;
  /** CSS pixels per viewBox unit. */
  pxPerUnit: number;
  /** Sign of the area every valid polygon keeps. Defaults to 1 (clockwise on screen). */
  winding?: 1 | -1;
}

// ------------------------------------------------------------------ vectors

export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;
export const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;
export const length = (a: Point): number => Math.hypot(a.x, a.y);
export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerpPoint = (a: Point, b: Point, t: number): Point => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
});
export const midpoint = (a: Point, b: Point): Point => lerpPoint(a, b, 0.5);

export function normalize(a: Point): Point {
  const len = length(a);
  return len > 1e-12 ? { x: a.x / len, y: a.y / len } : { x: 0, y: 0 };
}

const at = <T>(list: readonly T[], i: number): T => list[((i % list.length) + list.length) % list.length]!;

// ------------------------------------------------------------------ shape measures

/** Shoelace area; positive when the vertices run clockwise on screen. */
export function signedArea(pts: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = at(pts, i + 1);
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function vertexAverage(pts: readonly Point[]): Point {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p.x;
    y += p.y;
  }
  return { x: x / pts.length, y: y / pts.length };
}

/** Area centroid; always strictly inside a convex polygon. */
export function centroid(pts: readonly Point[]): Point {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = at(pts, i + 1);
    const f = p.x * q.y - q.x * p.y;
    area += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  if (Math.abs(area) < 1e-9) return vertexAverage(pts);
  return { x: cx / (3 * area), y: cy / (3 * area) };
}

export function boundingBox(pts: readonly Point[]): Bounds {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of pts) {
    b.minX = Math.min(b.minX, p.x);
    b.minY = Math.min(b.minY, p.y);
    b.maxX = Math.max(b.maxX, p.x);
    b.maxY = Math.max(b.maxY, p.y);
  }
  return b;
}

export const boundsCenter = (b: Bounds): Point => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });

export function clampToBounds(p: Point, b: Bounds): Point {
  return {
    x: Math.min(b.maxX, Math.max(b.minX, p.x)),
    y: Math.min(b.maxY, Math.max(b.minY, p.y)),
  };
}

/** The sum every n-sided polygon's interior angles share. */
export const angleSum = (n: number): number => (n - 2) * 180;

/**
 * Interior angle at every vertex, in degrees, at full precision. At B, with
 * neighbors A and C, this is atan2(|cross|, dot) of A − B and C − B. A corner
 * that turns against the polygon's winding (only possible in transitional
 * frames) is reflex, so it reads as 360° minus that.
 */
export function interiorAngles(pts: readonly Point[]): number[] {
  const winding = Math.sign(signedArea(pts)) || 1;
  return pts.map((b, i) => {
    const a = at(pts, i - 1);
    const c = at(pts, i + 1);
    const u = sub(a, b);
    const v = sub(c, b);
    const theta = (Math.atan2(Math.abs(cross(u, v)), dot(u, v)) * 180) / Math.PI;
    const turn = cross(sub(b, a), sub(c, b)) * winding;
    return turn < 0 ? 360 - theta : theta;
  });
}

// ------------------------------------------------------------------ segments

export function pointSegmentDistance(p: Point, a: Point, b: Point): number {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  if (len2 < 1e-18) return distance(p, a);
  const t = Math.min(1, Math.max(0, dot(sub(p, a), ab) / len2));
  return distance(p, { x: a.x + ab.x * t, y: a.y + ab.y * t });
}

const EPS = 1e-9;

function orientation(a: Point, b: Point, c: Point): number {
  const v = cross(sub(b, a), sub(c, a));
  return Math.abs(v) < EPS ? 0 : Math.sign(v);
}

function onSegment(a: Point, b: Point, p: Point): boolean {
  return (
    Math.min(a.x, b.x) - EPS <= p.x &&
    p.x <= Math.max(a.x, b.x) + EPS &&
    Math.min(a.y, b.y) - EPS <= p.y &&
    p.y <= Math.max(a.y, b.y) + EPS
  );
}

/** True when segments AB and CD cross or touch, including collinear overlap. */
export function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a, b, c)) return true;
  if (o2 === 0 && onSegment(a, b, d)) return true;
  if (o3 === 0 && onSegment(c, d, a)) return true;
  if (o4 === 0 && onSegment(c, d, b)) return true;
  return false;
}

export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return separatedDistance(a, b, c, d);
}

/** The gap between two segments already known not to touch. */
function separatedDistance(a: Point, b: Point, c: Point, d: Point): number {
  return Math.min(
    pointSegmentDistance(a, c, d),
    pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b),
    pointSegmentDistance(d, a, b),
  );
}

// ------------------------------------------------------------------ validity

export interface Evaluation {
  /** Hard rules hold: inside the region, same winding, strictly convex, simple. */
  ok: boolean;
  /**
   * The smallest clearance slack, in CSS pixels: how much room is left before
   * the nearest clearance rule is broken. Negative once one is broken.
   */
  margin: number;
}

const FAIL: Evaluation = { ok: false, margin: -Infinity };

/**
 * Checks a polygon against every drag rule. Hard rules (scale-free) decide
 * `ok`; clearance rules (in screen pixels, see clearancesFor) decide `margin`.
 *
 * 1. Every vertex stays inside the drawing region.
 * 2. Neighboring vertices stay `neighbor` apart.
 * 3. Edges that don't share a vertex never touch, and stay `edge` apart. With
 *    the area rule this keeps the polygon simple; corners may be reflex.
 * 4. The signed area keeps its sign and stays above a small threshold.
 * 5. A triangle's corners stay `turn` from the opposite side (a triangle has
 *    no other way to stay clear of going flat).
 */
export function evaluatePolygon(pts: readonly Point[], ctx: ValidityContext): Evaluation {
  const n = pts.length;
  if (n < 3) return FAIL;
  const s = ctx.pxPerUnit;
  const w = ctx.winding ?? 1;
  const clear = clearancesFor(n, s);

  for (const p of pts) if (!insideBounds(p, ctx.bounds)) return FAIL;

  const area = signedArea(pts) * w;
  if (!(area > 0)) return FAIL;
  let margin = Math.sqrt(area) * s - clear.area;

  for (let i = 0; i < n; i++) {
    margin = Math.min(margin, distance(pts[i]!, at(pts, i + 1)) * s - clear.neighbor);
    if (n === 3) {
      const t = turnSlack(pts, i, w, s, clear);
      if (t === null) return FAIL;
      margin = Math.min(margin, t);
    }
  }

  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // these two share vertex 0
      const g = edgeSlack(pts, i, j, s, clear);
      if (g === null) return FAIL;
      margin = Math.min(margin, g);
    }
  }

  return { ok: true, margin };
}

/**
 * The same checks as evaluatePolygon, limited to those that involve vertex `i`
 * (and the area, which every point affects). If only vertex i has moved since
 * the shape last passed with margin ≥ floor, every other check is unchanged,
 * so the shape passes with margin ≥ floor exactly when this does — at O(n)
 * cost instead of O(n²), which keeps dragging smooth with a hundred points.
 */
export function evaluateVertex(pts: readonly Point[], i: number, ctx: ValidityContext): Evaluation {
  const n = pts.length;
  if (n < 3) return FAIL;
  const s = ctx.pxPerUnit;
  const w = ctx.winding ?? 1;
  const clear = clearancesFor(n, s);
  const p = pts[i]!;
  if (!insideBounds(p, ctx.bounds)) return FAIL;

  const area = signedArea(pts) * w;
  if (!(area > 0)) return FAIL;
  let margin = Math.sqrt(area) * s - clear.area;
  margin = Math.min(
    margin,
    distance(at(pts, i - 1), p) * s - clear.neighbor,
    distance(p, at(pts, i + 1)) * s - clear.neighbor,
  );
  if (n === 3) {
    for (const k of [i - 1, i, i + 1]) {
      const t = turnSlack(pts, k, w, s, clear);
      if (t === null) return FAIL;
      margin = Math.min(margin, t);
    }
  }
  // The two sides that moved, against every side they share no point with.
  if (n >= 4) {
    for (const e of [i - 1, i]) {
      const edge = (e + n) % n;
      for (let j = 0; j < n; j++) {
        const apart = (j - edge + n) % n;
        if (apart === 0 || apart === 1 || apart === n - 1) continue;
        const g = edgeSlack(pts, edge, j, s, clear);
        if (g === null) return FAIL;
        margin = Math.min(margin, g);
      }
    }
  }
  return { ok: true, margin };
}

function insideBounds(p: Point, bounds: Bounds): boolean {
  const tol = 1e-6;
  return (
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    p.x >= bounds.minX - tol &&
    p.x <= bounds.maxX + tol &&
    p.y >= bounds.minY - tol &&
    p.y <= bounds.maxY + tol
  );
}

/** Slack of corner k's turn clearance in pixels, or null if the corner is flat or turns the wrong way. */
function turnSlack(pts: readonly Point[], k: number, w: number, s: number, clear: Clearances): number | null {
  const a = at(pts, k - 1);
  const b = at(pts, k);
  const c = at(pts, k + 1);
  const turn = cross(sub(b, a), sub(c, b)) * w;
  if (!(turn > 0)) return null;
  const span = distance(a, c);
  if (span < 1e-12) return null;
  // |cross(b − a, c − b)| / |c − a| is b's distance from the line a–c.
  return (turn / span) * s - clear.turn;
}

/** Slack between sides i and j in pixels, or null if they touch. */
function edgeSlack(pts: readonly Point[], i: number, j: number, s: number, clear: Clearances): number | null {
  const a = pts[i]!;
  const b = at(pts, i + 1);
  const c = pts[j]!;
  const d = at(pts, j + 1);
  if (segmentsIntersect(a, b, c, d)) return null;
  return separatedDistance(a, b, c, d) * s - clear.edge;
}

/**
 * True when the polygon obeys every rule. `floor` lowers the clearance bar:
 * a gesture that starts from an already-tight shape (say, after the window
 * shrank) may keep moving as long as it gets no tighter.
 */
export function isValidPolygon(pts: readonly Point[], ctx: ValidityContext, floor = 0): boolean {
  const e = evaluatePolygon(pts, ctx);
  return e.ok && e.margin >= floor;
}
