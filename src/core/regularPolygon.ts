import {
  BOARD_BOUNDS,
  boundingBox,
  boundsCenter,
  centroid,
  distance,
  evaluatePolygon,
  lerpPoint,
  midpoint,
  type Bounds,
  type Point,
  type ValidityContext,
  type Vertex,
} from "./geometry";

export const MIN_POINTS = 3;
export const MAX_POINTS = 10;

/** Letters for vertex IDs; there are never more than MAX_POINTS at once. */
export const VERTEX_IDS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"] as const;

/** Circumradius of the starting triangle, in viewBox units. */
export const INITIAL_RADIUS = 420;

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

/** Smallest radius at which a regular n-gon keeps every clearance comfortably. */
function minimumRadius(n: number, ctx: ValidityContext, ceiling: number): number {
  const loose: ValidityContext = {
    ...ctx,
    bounds: { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity },
  };
  const fits = (r: number) => {
    const e = evaluatePolygon(regularSlots(n, { x: 0, y: 0 }, r), loose);
    return e.ok && e.margin >= TARGET_MARGIN_PX;
  };
  if (fits(1e-3)) return 0;
  if (!fits(ceiling)) return ceiling;
  let lo = 1e-3;
  let hi = ceiling;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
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
  let best: { picks: number[]; shift: number; cost: number } | null = null;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        const picks = [i, j, k];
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
