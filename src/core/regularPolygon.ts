import {
  BOARD_BOUNDS,
  boundingBox,
  boundsCenter,
  centroid,
  distance,
  lerpPoint,
  midpoint,
  REFERENCE_RADIUS,
  clearancesFor,
  regularMeasures,
  vertexAverage,
  type Bounds,
  type Point,
  type ValidityContext,
  type Vertex,
} from "./geometry";

export const MIN_POINTS = 3;
export const MAX_POINTS = 100;

const SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Names for vertices, enough for MAX_POINTS at once: A to Z, then A₁ to Z₁,
 * A₂ to Z₂ and so on, the way geometry names many points.
 */
export const VERTEX_IDS: readonly string[] = Array.from({ length: MAX_POINTS }, (_, k) => {
  const round = Math.floor(k / LETTERS.length);
  const sub = round ? [...String(round)].map((d) => SUBSCRIPTS[Number(d)]).join("") : "";
  return LETTERS[k % LETTERS.length]! + sub;
});

/**
 * Circumradius of the starting triangle, in viewBox units: the largest that
 * lets the hexagon it doubles into keep the triangle's corners and still fit
 * the region (its bottom point lands on the region's lower edge).
 */
export const INITIAL_RADIUS = REFERENCE_RADIUS;

/** Clearance a regular target keeps beyond the drag rules, in screen pixels. */
const TARGET_MARGIN_PX = 6;

// ------------------------------------------------------------------ regular shapes

/**
 * Vertex angles (radians, y down) for an upright regular n-gon: flat along the
 * bottom, listed clockwise from the top. Odd counts have a point at the top;
 * even counts start at the right end of a flat top.
 */
export function uprightAngles(n: number): number[] {
  const first = -Math.PI / 2 + (n % 2 === 0 ? Math.PI / n : 0);
  return Array.from({ length: n }, (_, k) => first + (2 * Math.PI * k) / n);
}

export function regularSlots(n: number, center: Point, radius: number): Point[] {
  return uprightAngles(n).map((a) => ({
    x: center.x + radius * Math.cos(a),
    y: center.y + radius * Math.sin(a),
  }));
}

/** Bounding box of the upright n-gon with radius 1 centered on the origin. */
export function unitExtent(n: number): Bounds {
  return boundingBox(regularSlots(n, { x: 0, y: 0 }, 1));
}

/**
 * Smallest radius at which a regular n-gon keeps every clearance comfortably:
 * TARGET_MARGIN_PX to spare, or less when the clearances themselves are small.
 * Every measurement of a regular shape grows in step with its radius, so this
 * is exact, with no search.
 */
export function minimumRadius(n: number, ctx: ValidityContext, ceiling = Infinity): number {
  const m = regularMeasures(n);
  const c = clearancesFor(n, ctx.pxPerUnit);
  const triangle = n === 3;
  const spare = Math.min(TARGET_MARGIN_PX, 0.75 * Math.min(c.neighbor, triangle ? c.turn : c.edge));
  const s = ctx.pxPerUnit;
  const r = Math.max(
    (c.neighbor + spare) / (m.side * s),
    triangle ? (c.turn + spare) / (m.turn * s) : (c.edge + spare) / (m.edge * s),
    (c.area + spare) / (m.rootArea * s),
  );
  return Math.min(ceiling, r * (1 + 1e-9));
}

/**
 * Center and radius for a regular n-gon that keeps the requested size where it
 * can, sits with its bounding box centered on `boxCenter`, and fits inside the
 * drawing region with every clearance intact.
 */
export function fitRegular(
  n: number,
  boxCenter: Point,
  desiredRadius: number,
  ctx: ValidityContext,
): { center: Point; radius: number } {
  const b = ctx.bounds;
  const ext = unitExtent(n);
  const maxRadius =
    Math.min((b.maxX - b.minX) / (ext.maxX - ext.minX), (b.maxY - b.minY) / (ext.maxY - ext.minY)) *
    (1 - 1e-9);
  const minRadius = Math.min(maxRadius, minimumRadius(n, ctx, maxRadius));
  const radius = Math.min(maxRadius, Math.max(minRadius, desiredRadius));

  const offset = boundsCenter(ext);
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const center = {
    x: clamp(boxCenter.x - radius * offset.x, b.minX - radius * ext.minX, b.maxX - radius * ext.maxX),
    y: clamp(boxCenter.y - radius * offset.y, b.minY - radius * ext.minY, b.maxY - radius * ext.maxY),
  };
  return { center, radius };
}

/**
 * Pairs each vertex with a slot of a regular target, keeping the vertices'
 * cyclic order and choosing the rotation that moves them least in total.
 * Returns the target position for each vertex, in the vertices' order.
 */
export function assignSlots(vertices: readonly Point[], slots: readonly Point[]): Point[] {
  const n = vertices.length;
  let bestShift = 0;
  let bestCost = Infinity;
  for (let shift = 0; shift < n; shift++) {
    let cost = 0;
    for (let i = 0; i < n; i++) {
      const d = distance(vertices[i]!, slots[(i + shift) % n]!);
      cost += d * d;
    }
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      bestShift = shift;
    }
  }
  return vertices.map((_, i) => slots[(i + bestShift) % n]!);
}

/**
 * The regular polygon `vertices` should become. `sizing` is the shape whose
 * size (mean distance from its centroid) and position (bounding-box center) it
 * inherits: the shape as it was before the count changed, so a regular shape
 * keeps its circumradius and repeated Add and Remove neither shrink nor drift it.
 */
export function regularTarget(
  vertices: readonly Point[],
  sizing: readonly Point[],
  ctx: ValidityContext,
): Point[] {
  const c = centroid(sizing);
  const radius = sizing.reduce((sum, p) => sum + distance(p, c), 0) / sizing.length;
  const { center, radius: r } = fitRegular(vertices.length, boundsCenter(boundingBox(sizing)), radius, ctx);
  return assignSlots(vertices, regularSlots(vertices.length, center, r));
}

/** The upright triangle every visit starts with: A at the top, then B and C clockwise. */
export function initialTriangle(): Vertex[] {
  const { center, radius } = fitRegular(3, { x: 0, y: 0 }, INITIAL_RADIUS, {
    bounds: BOARD_BOUNDS,
    pxPerUnit: 1,
  });
  return regularSlots(3, center, radius).map((p, i) => ({ id: VERTEX_IDS[i]!, x: p.x, y: p.y }));
}

// ------------------------------------------------------------------ add and remove

/**
 * The edge (from vertex i to i + 1) that receives a new point: the longest,
 * with near-ties going to the latest edge in order, starting from the closing
 * edge. From a regular shape that puts the new letter after the last one, so
 * the letters keep running in order round the shape.
 */
export function chooseInsertEdge(pts: readonly Point[]): number {
  const n = pts.length;
  let best = n - 1;
  let bestLen = -Infinity;
  for (let i = n - 1; i >= 0; i--) {
    const len = distance(pts[i]!, pts[(i + 1) % n]!);
    if (len > bestLen * (1 + 1e-6)) {
      best = i;
      bestLen = len;
    }
  }
  return best;
}

/** The first letter not already in use. */
export function nextVertexId(vertices: readonly Vertex[]): string {
  const used = new Set(vertices.map((v) => v.id));
  const id = VERTEX_IDS.find((l) => !used.has(l));
  if (!id) throw new Error("No vertex IDs left");
  return id;
}

export interface Insertion {
  /** The polygon with the new, collinear vertex in place. */
  vertices: Vertex[];
  index: number;
  id: string;
}

/** Inserts a new vertex at the midpoint of the chosen edge; the outline is unchanged. */
export function insertVertex(vertices: readonly Vertex[]): Insertion {
  const edge = chooseInsertEdge(vertices);
  const a = vertices[edge]!;
  const b = vertices[(edge + 1) % vertices.length]!;
  const id = nextVertexId(vertices);
  const m = midpoint(a, b);
  const index = edge + 1;
  const next = vertices.slice();
  next.splice(index, 0, { id, x: m.x, y: m.y });
  return { vertices: next, index, id };
}

/**
 * Which vertex Remove takes: the selected one, otherwise the most recently
 * added one still present (by `history`, oldest first), otherwise the last.
 */
export function chooseRemoval(
  vertices: readonly Vertex[],
  selectedId: string | null,
  history: readonly string[],
): string | null {
  if (vertices.length <= MIN_POINTS) return null;
  const present = new Set(vertices.map((v) => v.id));
  if (selectedId && present.has(selectedId)) return selectedId;
  for (let i = history.length - 1; i >= 0; i--) {
    if (present.has(history[i]!)) return history[i]!;
  }
  return vertices[vertices.length - 1]!.id;
}

/** Where a removed vertex flattens to: the midpoint of its two neighbors. */
export function flattenPoint(vertices: readonly Point[], index: number): Point {
  const n = vertices.length;
  return midpoint(vertices[(index - 1 + n) % n]!, vertices[(index + 1) % n]!);
}

// ------------------------------------------------------------------ reset

export interface ResetPlan {
  /** Target for every drawn vertex: survivors to the triangle's corners, the rest onto its sides. */
  targets: Point[];
  /** IDs of the three drawn vertices that become the triangle's corners. */
  survivors: string[];
  /** The finished triangle, lettered A, B, C. */
  final: Vertex[];
}

/**
 * Morph targets that bring any drawn polygon back to the starting triangle.
 * Three vertices become its corners (A, B and C when they still exist, so each
 * letter returns home); every other vertex lands evenly along the side between
 * its surviving neighbors, flattening away like a removed point.
 */
export function planReset(drawn: readonly Vertex[]): ResetPlan {
  const final = initialTriangle();
  const n = drawn.length;
  // A wrong letter costs more than any amount of travel.
  const mismatch = 1e12;
  // With many points, only A, B and C and the few points nearest each corner
  // can win, so the search is limited to them.
  const pool = new Set<number>();
  if (n <= 12) drawn.forEach((_, i) => pool.add(i));
  else {
    drawn.forEach((v, i) => {
      if (final.some((c) => c.id === v.id)) pool.add(i);
    });
    for (const corner of final) {
      drawn
        .map((v, i) => ({ i, d: distance(v, corner) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 6)
        .forEach(({ i }) => pool.add(i));
    }
  }
  const order = [...pool].sort((a, b) => a - b);
  let best: { picks: number[]; shift: number; cost: number } | null = null;
  for (let ii = 0; ii < order.length; ii++) {
    for (let jj = ii + 1; jj < order.length; jj++) {
      for (let kk = jj + 1; kk < order.length; kk++) {
        const picks = [order[ii]!, order[jj]!, order[kk]!];
        for (let shift = 0; shift < 3; shift++) {
          let cost = 0;
          picks.forEach((p, m) => {
            const slot = final[(m + shift) % 3]!;
            const d = distance(drawn[p]!, slot);
            cost += d * d + (drawn[p]!.id === slot.id ? 0 : mismatch);
          });
          if (!best || cost < best.cost - 1e-6) best = { picks, shift, cost };
        }
      }
    }
  }
  const { picks, shift } = best!;
  const slotFor = (m: number) => final[(m + shift) % 3]!;

  const targets: Point[] = new Array(n);
  picks.forEach((p, m) => {
    targets[p] = slotFor(m);
  });
  // Spread the vertices between consecutive survivors along that side.
  for (let m = 0; m < 3; m++) {
    const from = picks[m]!;
    const to = picks[(m + 1) % 3]!;
    const between: number[] = [];
    for (let idx = (from + 1) % n; idx !== to; idx = (idx + 1) % n) between.push(idx);
    between.forEach((idx, q) => {
      targets[idx] = lerpPoint(slotFor(m), slotFor(m + 1), (q + 1) / (between.length + 1));
    });
  }

  // The survivors' corners in their drawn order, rotated to start at A.
  const corners = picks.map((_, m) => slotFor(m));
  const startAt = corners.findIndex((v) => v.id === final[0]!.id);
  return {
    targets,
    survivors: picks.map((p) => drawn[p]!.id),
    final: [...corners.slice(startAt), ...corners.slice(0, startAt)],
  };
}

// ------------------------------------------------------------------ double and halve

/** Halve needs at least this many points; Double works while twice the points fit. */
export const HALVE_FROM = 6;
export const canDoubleCount = (n: number): boolean => n * 2 <= MAX_POINTS;
export const canHalveCount = (n: number): boolean => n >= HALVE_FROM;
/** Halving takes every other point, so an odd count keeps the larger half: 7 → 4. */
export const halvedCount = (n: number): number => Math.ceil(n / 2);

/** A regular n-gon by center, circumradius and the angle (radians, y down) of its first vertex; clockwise. */
export function regularAt(n: number, center: Point, radius: number, phase: number): Point[] {
  return Array.from({ length: n }, (_, k) => {
    const a = phase + (2 * Math.PI * k) / n;
    return { x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) };
  });
}

/**
 * The regular polygon nearest to `points`, taken in their clockwise order:
 * the least-squares center and turn, sized by the mean distance from that
 * center. For points that are already regular it is the polygon itself.
 */
export function nearestRegular(points: readonly Point[]): { center: Point; radius: number; phase: number } {
  const n = points.length;
  const center = vertexAverage(points);
  // The first Fourier term of the points: r·e^(i·phase) for a regular polygon.
  let re = 0;
  let im = 0;
  points.forEach((p, k) => {
    const a = (2 * Math.PI * k) / n;
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    re += dx * Math.cos(a) + dy * Math.sin(a);
    im += dy * Math.cos(a) - dx * Math.sin(a);
  });
  const radius = points.reduce((sum, p) => sum + distance(p, center), 0) / n;
  const phase = Math.hypot(re, im) > 1e-9 * n * Math.max(radius, 1) ? Math.atan2(im, re) : uprightAngles(n)[0]!;
  return { center, radius, phase };
}

/**
 * A regular n-gon as close as it can be to the given center and size: grown to
 * the smallest comfortable size or shrunk to fit only when it must, then slid
 * the shortest way into the drawing region.
 */
export function placeRegular(
  n: number,
  center: Point,
  radius: number,
  phase: number,
  ctx: ValidityContext,
): Point[] {
  const b = ctx.bounds;
  const ext = boundingBox(regularAt(n, { x: 0, y: 0 }, 1, phase));
  const maxRadius =
    Math.min((b.maxX - b.minX) / (ext.maxX - ext.minX), (b.maxY - b.minY) / (ext.maxY - ext.minY)) *
    (1 - 1e-9);
  const minRadius = Math.min(maxRadius, minimumRadius(n, ctx, maxRadius));
  const r = Math.min(maxRadius, Math.max(minRadius, radius));
  const inset = 1e-7;
  const slide = (lo: number, hi: number, min: number, max: number) =>
    lo < min + inset ? min + inset - lo : hi > max - inset ? max - inset - hi : 0;
  const c = {
    x: center.x + slide(center.x + r * ext.minX, center.x + r * ext.maxX, b.minX, b.maxX),
    y: center.y + slide(center.y + r * ext.minY, center.y + r * ext.maxY, b.minY, b.maxY),
  };
  return regularAt(n, c, r, phase);
}

export interface Doubling {
  /** The polygon with a new, collinear vertex in the middle of every side. */
  vertices: Vertex[];
  /** The new vertices' IDs, in order round the shape. */
  added: string[];
}

/** Puts a new point in the middle of every side; the outline is unchanged. */
export function doubleVertices(vertices: readonly Vertex[]): Doubling {
  const n = vertices.length;
  const used = new Set(vertices.map((v) => v.id));
  const free = VERTEX_IDS.filter((l) => !used.has(l));
  if (free.length < n) throw new Error("No vertex IDs left");
  const out: Vertex[] = [];
  vertices.forEach((v, i) => {
    const m = midpoint(v, vertices[(i + 1) % n]!);
    out.push(v, { id: free[i]!, x: m.x, y: m.y });
  });
  return { vertices: out, added: free.slice(0, n) };
}

/**
 * Where a doubled shape settles: the regular polygon with twice the points
 * whose every other corner is the regular shape nearest the original. From a
 * regular shape the original corners stay put and only the new points move.
 */
export function doubleTarget(original: readonly Point[], ctx: ValidityContext): Point[] {
  const { center, radius, phase } = nearestRegular(original);
  return placeRegular(original.length * 2, center, radius, phase, ctx);
}

/**
 * The points Halve takes: every other point, so no two neighbors go together.
 * The selected point is always among them; past that, the newest points go
 * first (by `history`, oldest first), as with Remove.
 */
export function chooseHalving(
  vertices: readonly Vertex[],
  selectedId: string | null,
  history: readonly string[],
): string[] {
  const n = vertices.length;
  if (!canHalveCount(n)) return [];
  const take = n - halvedCount(n);
  const rank = new Map(history.map((id, i) => [id, i]));
  const selected = vertices.findIndex((v) => v.id === selectedId);
  // Compare by the newest point taken, then the next newest, and so on.
  const newer = (a: number[], b: number[]) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
    return false;
  };
  let best: number[] = [];
  let bestKey: number[] | null = null;
  for (let start = 0; start < n; start++) {
    const picks = Array.from({ length: take }, (_, j) => (start + 2 * j) % n);
    if (selected >= 0 && !picks.includes(selected)) continue;
    const key = picks.map((i) => rank.get(vertices[i]!.id) ?? -1).sort((a, b) => b - a);
    if (!bestKey || newer(key, bestKey)) {
      best = picks;
      bestKey = key;
    }
  }
  return best.sort((a, b) => a - b).map((i) => vertices[i]!.id);
}

/**
 * Where the points left after halving settle: the regular shape nearest them.
 * Halving a regular shape with an even count leaves a regular shape, which
 * stays exactly where it is.
 */
export function halveTarget(kept: readonly Point[], ctx: ValidityContext): Point[] {
  const { center, radius, phase } = nearestRegular(kept);
  return placeRegular(kept.length, center, radius, phase, ctx);
}
