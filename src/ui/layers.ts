import { formatAngle, isRightAngle } from "../core/format";
import {
  BOARD_HALF,
  clearancesFor,
  distance,
  midpoint,
  normalize,
  sub,
  type Bounds,
  type Point,
  type Vertex,
} from "../core/geometry";
import { placeReadout } from "../core/readout";

const SVG_NS = "http://www.w3.org/2000/svg";

/** On-screen sizes, in CSS pixels. */
const HANDLE_MAX = 12;
/** Handles shrink as points crowd together, down to this. */
const HANDLE_MIN = 3;
/** A handle this big or bigger has room for its letter. */
const LETTER_MIN_RADIUS = 10;
const HIT_RADIUS = 22;
const ARC_RADIUS = 36;
const ARC_RADIUS_COMPACT = 31;
const TICK_HALF = 6;
/** Equal-side ticks only while every side is at least this long. */
const TICK_MIN_SIDE = 40;
/** Readout text sizes; keep in step with .readout__value and .readout__name in styles.css. */
const READOUT = { value: 22, name: 15, height: 38, pad: 11, gap: 7 };
const READOUT_COMPACT = { value: 19, name: 14, height: 34, pad: 10, gap: 6 };
/**
 * Room kept round the drawing region for handles and focus rings: 34px,
 * trimmed on small boards so the shape keeps its share.
 */
const viewPad = (sizePx: number) => Math.min(34, Math.max(26, sizePx * 0.1));
/** How far the visible board extends past the region vertices can reach. */
const BOARD_OVERHANG_PX = HANDLE_MAX + 9;
const GRID_STEP = 50;

/** The angle readout: which point it is for, and whether a finger is on it. */
export interface Readout {
  id: string;
  touch: boolean;
}

export interface DrawState {
  vertices: readonly Vertex[];
  angles: readonly number[];
  /** The shape is exactly regular: whole-degree values and equal-side ticks. */
  exact: boolean;
  selected: string | null;
  /** The point being dragged. */
  active: string | null;
  /** The points Remove or Halve would take, while the learner is about to press it. */
  doomed: ReadonlySet<string>;
  leaving: ReadonlySet<string>;
  entering: ReadonlySet<string>;
  /** Where a blocked drag wants to be, drawn as a dashed tether. */
  tether: { from: Point; to: Point } | null;
  readout: Readout | null;
}

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  cls?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (cls) node.setAttribute("class", cls);
  return node;
}

const f = (v: number) => (Math.round(v * 100) / 100).toString();

interface HandleView {
  g: SVGGElement;
  letter: SVGTextElement;
  circles: { hit: SVGCircleElement; focus: SVGCircleElement; ring: SVGCircleElement; dot: SVGCircleElement };
}

/**
 * The board's SVG, in separate layers so the fill never hides an outline,
 * readout or handle. Geometry is in viewBox units; anything sized for the eye
 * (handles, the readout, strokes) is drawn in CSS pixels by scaling it by
 * 1 / pxPerUnit, so it stays the same size on any screen.
 */
export class Layers {
  readonly svg: SVGSVGElement;
  private board: SVGRectElement;
  private boardGrid: SVGRectElement;
  private gridDot: SVGCircleElement;
  private fill: SVGPathElement;
  private clipPath: SVGPathElement;
  private arc: SVGPathElement;
  private outline: SVGPathElement;
  private ticks: SVGPathElement;
  private tether: SVGGElement;
  private tetherLine: SVGLineElement;
  private tetherEnd: SVGCircleElement;
  private readout: SVGGElement;
  private readoutBg: SVGRectElement;
  private readoutName: SVGTextElement;
  private readoutValue: SVGTextElement;
  private handles: SVGGElement;

  private handleViews = new Map<string, HandleView>();
  private handleOrder = "";
  private tabStop: string | null = null;
  private handleR = HANDLE_MAX;
  private count = 0;

  private pxPerUnit = 0.5;
  private viewHalf = 600;
  private compact = false;

  constructor(helpId: string) {
    this.svg = el("svg", { class: "board__svg", role: "group", "aria-describedby": helpId });

    const defs = el("defs");
    const gridPattern = el("pattern", {
      id: "board-grid",
      patternUnits: "userSpaceOnUse",
      x: -GRID_STEP / 2,
      y: -GRID_STEP / 2,
      width: GRID_STEP,
      height: GRID_STEP,
    });
    this.gridDot = el("circle", { cx: GRID_STEP / 2, cy: GRID_STEP / 2, r: 2 }, "board__dot");
    gridPattern.append(this.gridDot);
    // The angle mark never spills past the outline, however the shape bends.
    const clip = el("clipPath", { id: "shape-clip" });
    this.clipPath = el("path");
    clip.append(this.clipPath);
    defs.append(gridPattern, clip);

    this.board = el("rect", {}, "board__surface");
    this.boardGrid = el("rect", { fill: "url(#board-grid)" }, "board__grid");
    this.fill = el("path", {}, "shape__fill");
    const arcs = el("g", { "clip-path": "url(#shape-clip)" }, "arcs");
    this.arc = el("path", {}, "arc");
    arcs.append(this.arc);
    this.outline = el("path", {}, "shape__outline");
    this.ticks = el("path", {}, "ticks");
    this.tether = el("g", {}, "tether");
    this.tetherLine = el("line", {}, "tether__line");
    this.tetherEnd = el("circle", { r: 7 }, "tether__end");
    this.tether.append(this.tetherLine, this.tetherEnd);
    this.handles = el("g", {}, "handles");
    // Drawn over the handles, so it is never hidden; screen readers get the
    // same value from each point's name instead.
    this.readout = el("g", { "aria-hidden": "true" }, "readout");
    this.readoutBg = el("rect", {}, "readout__bg");
    this.readoutName = el("text", { dy: "0.36em", "text-anchor": "start" }, "readout__name");
    this.readoutValue = el("text", { dy: "0.36em", "text-anchor": "end" }, "readout__value");
    this.readout.append(this.readoutBg, this.readoutName, this.readoutValue);

    this.svg.append(
      defs,
      this.board,
      this.boardGrid,
      this.fill,
      arcs,
      this.outline,
      this.ticks,
      this.tether,
      this.handles,
      this.readout,
    );
    this.layout(480);
  }

  /** CSS pixels per viewBox unit. */
  get scale(): number {
    return this.pxPerUnit;
  }

  /** The visible SVG box, in viewBox units. */
  get viewBounds(): Bounds {
    return { minX: -this.viewHalf, minY: -this.viewHalf, maxX: this.viewHalf, maxY: this.viewHalf };
  }

  /**
   * Fits the fixed drawing region into an SVG `sizePx` wide, keeping a constant
   * margin in screen pixels round it. The geometry never changes; only the
   * viewBox does.
   */
  layout(sizePx: number): void {
    const size = Math.max(160, sizePx);
    this.viewHalf = BOARD_HALF / (1 - (2 * viewPad(size)) / size);
    this.pxPerUnit = size / (2 * this.viewHalf);
    this.compact = size < 440;
    this.svg.setAttribute(
      "viewBox",
      `${f(-this.viewHalf)} ${f(-this.viewHalf)} ${f(2 * this.viewHalf)} ${f(2 * this.viewHalf)}`,
    );
    this.svg.classList.toggle("is-compact", this.compact);
    const k = 1 / this.pxPerUnit;
    const reach = BOARD_HALF + BOARD_OVERHANG_PX * k;
    for (const rect of [this.board, this.boardGrid]) {
      rect.setAttribute("x", f(-reach));
      rect.setAttribute("y", f(-reach));
      rect.setAttribute("width", f(2 * reach));
      rect.setAttribute("height", f(2 * reach));
      rect.setAttribute("rx", f(18 * k));
    }
    this.gridDot.setAttribute("r", f(1.25 * k));
    if (this.count) this.sizeHandles(this.count);
  }

  handle(id: string): SVGGElement | undefined {
    return this.handleViews.get(id)?.g;
  }

  /** Makes `id` the shape's one Tab stop (the rest are reached with [ and ]). */
  setTabStop(id: string): void {
    if (id === this.tabStop || !this.handleViews.has(id)) return;
    if (this.tabStop) this.handleViews.get(this.tabStop)?.g.setAttribute("tabindex", "-1");
    this.tabStop = id;
    this.handleViews.get(id)!.g.setAttribute("tabindex", "0");
  }

  /** The vertex whose handle is nearest `p`, if within reach of a fingertip. */
  hitTest(vertices: readonly Vertex[], p: Point, coarse: boolean): string | null {
    const reach = (coarse ? HIT_RADIUS + 6 : HIT_RADIUS) / this.pxPerUnit;
    let best: string | null = null;
    let bestD = reach;
    for (const v of vertices) {
      const d = Math.hypot(v.x - p.x, v.y - p.y);
      if (d <= bestD) {
        best = v.id;
        bestD = d;
      }
    }
    return best;
  }

  draw(state: DrawState): void {
    const { vertices } = state;
    const k = 1 / this.pxPerUnit;
    const path = vertices.map((v, i) => `${i ? "L" : "M"}${f(v.x)} ${f(v.y)}`).join("") + "Z";
    this.fill.setAttribute("d", path);
    this.clipPath.setAttribute("d", path);
    this.outline.setAttribute("d", path);

    if (vertices.length !== this.count) this.sizeHandles(vertices.length);
    this.drawTicks(state.exact ? vertices : [], k);
    this.drawTether(state.tether, k);
    this.drawHandles(state, k);
    this.drawReadout(state, k);
  }

  // ------------------------------------------------------------ marks

  /** One tick across the middle of every side: the mark for "all sides equal". */
  private drawTicks(vertices: readonly Vertex[], k: number): void {
    const n = vertices.length;
    const roomy = n > 0 && distance(vertices[0]!, vertices[1 % n]!) * this.pxPerUnit >= TICK_MIN_SIDE;
    let d = "";
    if (roomy) {
      for (let i = 0; i < n; i++) {
        const a = vertices[i]!;
        const b = vertices[(i + 1) % n]!;
        const m = midpoint(a, b);
        const t = normalize(sub(b, a));
        const nx = -t.y * TICK_HALF * k;
        const ny = t.x * TICK_HALF * k;
        d += `M${f(m.x - nx)} ${f(m.y - ny)}L${f(m.x + nx)} ${f(m.y + ny)}`;
      }
    }
    this.ticks.setAttribute("d", d);
    this.ticks.classList.toggle("is-shown", roomy);
  }

  private drawTether(tether: DrawState["tether"], k: number): void {
    this.tether.classList.toggle("is-shown", tether !== null);
    if (!tether) return;
    const { from, to } = tether;
    this.tetherLine.setAttribute("x1", f(from.x));
    this.tetherLine.setAttribute("y1", f(from.y));
    this.tetherLine.setAttribute("x2", f(to.x));
    this.tetherLine.setAttribute("y2", f(to.y));
    this.tetherEnd.setAttribute("cx", f(to.x));
    this.tetherEnd.setAttribute("cy", f(to.y));
    this.tetherEnd.setAttribute("r", f(7 * k));
  }

  // ------------------------------------------------------------ readout

  /**
   * The one angle on show: a mark in the corner (an arc, or the square of a
   * right angle) and the value, large, just outside it. Hidden, it keeps its
   * last place so it can fade out where it was.
   */
  private drawReadout(state: DrawState, k: number): void {
    const r = state.readout;
    const i = r ? state.vertices.findIndex((v) => v.id === r.id) : -1;
    const shown = i >= 0;
    this.readout.classList.toggle("is-shown", shown);
    this.arc.classList.toggle("is-shown", shown);
    if (!r || !shown) return;

    const { vertices, angles } = state;
    const v = vertices[i]!;
    const angle = angles[i]!;
    const n = vertices.length;
    const t = this.compact ? READOUT_COMPACT : READOUT;
    const arcPx = this.compact ? ARC_RADIUS_COMPACT : ARC_RADIUS;

    // The corner mark.
    const ar = arcPx * k;
    const u1 = normalize(sub(vertices[(i - 1 + n) % n]!, v));
    const u2 = normalize(sub(vertices[(i + 1) % n]!, v));
    const right = isRightAngle(angle);
    this.arc.classList.toggle("is-right", right);
    if (right) {
      const s = ar * 0.62;
      const p1 = { x: v.x + u1.x * s, y: v.y + u1.y * s };
      const p2 = { x: v.x + u2.x * s, y: v.y + u2.y * s };
      const p3 = { x: p1.x + u2.x * s, y: p1.y + u2.y * s };
      this.arc.setAttribute(
        "d",
        `M${f(v.x)} ${f(v.y)}L${f(p1.x)} ${f(p1.y)}L${f(p3.x)} ${f(p3.y)}L${f(p2.x)} ${f(p2.y)}Z`,
      );
    } else {
      const a = { x: v.x + u1.x * ar, y: v.y + u1.y * ar };
      const b = { x: v.x + u2.x * ar, y: v.y + u2.y * ar };
      const large = angle > 180 ? 1 : 0;
      this.arc.setAttribute(
        "d",
        `M${f(v.x)} ${f(v.y)}L${f(a.x)} ${f(a.y)}A${f(ar)} ${f(ar)} 0 ${large} 0 ${f(b.x)} ${f(b.y)}Z`,
      );
    }

    // The value, measured as drawn so the box always fits it.
    const value = formatAngle(angle, state.exact);
    if (this.readoutName.textContent !== v.id) this.readoutName.textContent = v.id;
    if (this.readoutValue.textContent !== value) this.readoutValue.textContent = value;
    const nameW = this.textWidth(this.readoutName, [...v.id].length * 0.62 * t.name);
    const valueW = this.textWidth(this.readoutValue, value.length * 0.6 * t.value);
    const size = { width: t.pad * 2 + nameW + t.gap + valueW, height: t.height };

    const px = vertices.map((p) => ({ x: p.x * this.pxPerUnit, y: p.y * this.pxPerUnit }));
    const viewPx = this.viewHalf * this.pxPerUnit;
    const c = placeReadout(px, i, size, {
      // Clear of the handle, and of most of the corner mark so it stays visible.
      clearance: Math.max(this.handleR + 8, arcPx * 0.55),
      bounds: { minX: -viewPx, minY: -viewPx, maxX: viewPx, maxY: viewPx },
      touch: r.touch,
    });
    this.readout.setAttribute("transform", `translate(${f(c.x * k)} ${f(c.y * k)}) scale(${k})`);
    this.readoutBg.setAttribute("x", f(-size.width / 2));
    this.readoutBg.setAttribute("y", f(-size.height / 2));
    this.readoutBg.setAttribute("width", f(size.width));
    this.readoutBg.setAttribute("height", f(size.height));
    this.readoutBg.setAttribute("rx", f(size.height / 2));
    this.readoutName.setAttribute("x", f(-size.width / 2 + t.pad));
    this.readoutValue.setAttribute("x", f(size.width / 2 - t.pad));
  }

  private textWidth(text: SVGTextElement, estimate: number): number {
    try {
      const w = text.getComputedTextLength();
      return w > 0 ? w : estimate;
    } catch {
      return estimate; // no layout (tests): an estimate will do
    }
  }

  // ------------------------------------------------------------ handles

  /**
   * Handles as big as the spacing allows: full size up to about ten points,
   * then smaller as the neighbor clearance shrinks, so they never pile up.
   * Letters show only while there is room for them.
   */
  private sizeHandles(n: number): void {
    this.count = n;
    const room = clearancesFor(n, this.pxPerUnit).neighbor / 2 - 2;
    const r = Math.round(Math.min(HANDLE_MAX, Math.max(HANDLE_MIN, room)) * 2) / 2;
    this.svg.classList.toggle("has-letters", r >= LETTER_MIN_RADIUS);
    this.svg.classList.toggle("is-dense", r < 7);
    if (r === this.handleR) return;
    this.handleR = r;
    for (const view of this.handleViews.values()) this.sizeHandle(view);
  }

  private sizeHandle(view: HandleView): void {
    const r = this.handleR;
    view.circles.dot.setAttribute("r", f(r));
    view.circles.ring.setAttribute("r", f(r + Math.max(3, r * 0.42)));
    view.circles.focus.setAttribute("r", f(r + Math.max(5, r * 0.75)));
    view.circles.hit.setAttribute("r", f(Math.max(r, HIT_RADIUS)));
  }

  private drawHandles(state: DrawState, k: number): void {
    const { vertices } = state;
    const seen = new Set<string>();
    for (const v of vertices) {
      seen.add(v.id);
      let view = this.handleViews.get(v.id);
      if (!view) view = this.createHandle(v.id);
      view.g.setAttribute("transform", `translate(${f(v.x)} ${f(v.y)}) scale(${k})`);
      const selected = state.selected === v.id;
      if (view.g.getAttribute("aria-pressed") !== String(selected)) {
        view.g.setAttribute("aria-pressed", String(selected));
      }
      view.g.classList.toggle("is-active", state.active === v.id);
      view.g.classList.toggle("is-doomed", state.doomed.has(v.id));
      view.g.classList.toggle("is-leaving", state.leaving.has(v.id));
      view.g.classList.toggle("is-entering", state.entering.has(v.id));
    }
    for (const [id, view] of this.handleViews) {
      if (!seen.has(id)) {
        view.g.remove();
        this.handleViews.delete(id);
        if (this.tabStop === id) this.tabStop = null;
      }
    }
    // Keep document order the same as the polygon's. Only out-of-place handles
    // move, since moving an element drops its focus.
    const order = vertices.map((v) => v.id).join("|");
    if (order !== this.handleOrder) {
      this.handleOrder = order;
      const focused = document.activeElement;
      vertices.forEach((v, i) => {
        const g = this.handleViews.get(v.id)!.g;
        const at = this.handles.children[i];
        if (at !== g) this.handles.insertBefore(g, at ?? null);
      });
      if (focused instanceof SVGElement && focused.isConnected && document.activeElement !== focused) {
        focused.focus({ preventScroll: true });
      }
    }
    if ((!this.tabStop || !this.handleViews.has(this.tabStop)) && vertices.length) {
      this.setTabStop(vertices[0]!.id);
    }
  }

  private createHandle(id: string): HandleView {
    const g = el("g", { "data-id": id, tabindex: -1, role: "button", "aria-pressed": "false" }, "handle");
    const letter = el("text", { "text-anchor": "middle", dy: "0.36em", "aria-hidden": "true" }, "handle__letter");
    letter.textContent = id;
    const circles = {
      hit: el("circle", {}, "handle__hit"),
      focus: el("circle", {}, "handle__focus"),
      ring: el("circle", {}, "handle__ring"),
      dot: el("circle", {}, "handle__dot"),
    };
    const body = el("g", {}, "handle__body");
    body.append(circles.dot, letter);
    g.append(circles.hit, circles.focus, circles.ring, body);
    const view = { g, letter, circles };
    this.sizeHandle(view);
    this.handleViews.set(id, view);
    this.handles.append(g);
    return view;
  }

  /** Renames a handle in place (used when Reset hands a survivor a new letter). */
  relabel(from: string, to: string): void {
    const view = this.handleViews.get(from);
    if (!view || from === to) return;
    // A leaving point may still hold the letter; its handle goes now.
    this.handleViews.get(to)?.g.remove();
    this.handleViews.delete(from);
    view.g.setAttribute("data-id", to);
    view.letter.textContent = to;
    this.handleViews.set(to, view);
    if (this.tabStop === from) this.tabStop = to;
  }
}
