import { formatAngle, isRightAngle } from "../core/format";
import { BOARD_HALF, midpoint, normalize, sub, type Bounds, type Point, type Vertex } from "../core/geometry";
import { arcRadius, placeAngleLabels, type LabelSize } from "../core/labels";

const SVG_NS = "http://www.w3.org/2000/svg";

/** On-screen sizes, in CSS pixels. */
export const HANDLE_RADIUS = 12;
const HIT_RADIUS = 22;
const ARC_MAX = 28;
/** Smaller arcs on a small board leave the labels room inside the shape. */
const ARC_MAX_COMPACT = 22;
/** An arc smaller than this would hide under its handle, so it is left out. */
const ARC_MIN = HANDLE_RADIUS + 5;
const TICK_HALF = 6;
/**
 * Room kept round the drawing region for handles, focus rings and outside
 * labels: 34px, trimmed on small boards so the shape keeps its share.
 */
const viewPad = (sizePx: number) => Math.min(34, Math.max(26, sizePx * 0.1));
/** How far the visible board extends past the region vertices can reach. */
const BOARD_OVERHANG_PX = HANDLE_RADIUS + 9;
const GRID_STEP = 50;

export interface DrawState {
  vertices: readonly Vertex[];
  angles: readonly number[];
  /** The shape is exactly regular: whole-degree labels and equal-side ticks. */
  exact: boolean;
  selected: string | null;
  /** The point being dragged. */
  active: string | null;
  /** The point Remove would take, while the learner is about to press it. */
  doomed: string | null;
  leaving: ReadonlySet<string>;
  entering: ReadonlySet<string>;
  /** Where a blocked drag wants to be, drawn as a dashed tether. */
  tether: { from: Point; to: Point } | null;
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
}

interface LabelView {
  g: SVGGElement;
  rect: SVGRectElement;
  text: SVGTextElement;
  leader: SVGLineElement;
}

interface Corner {
  arc: SVGPathElement;
}

/**
 * The board's SVG, in separate layers so the fill never hides an outline,
 * label or handle. Geometry is in viewBox units; anything sized for the eye
 * (handles, labels, strokes) is drawn in CSS pixels by scaling it by
 * 1 / pxPerUnit, so it stays the same size on any screen.
 */
export class Layers {
  readonly svg: SVGSVGElement;
  private board: SVGRectElement;
  private boardGrid: SVGRectElement;
  private gridPattern: SVGPatternElement;
  private gridDot: SVGCircleElement;
  private fill: SVGPathElement;
  private clipPath: SVGPathElement;
  private arcs: SVGGElement;
  private outline: SVGPathElement;
  private ticks: SVGPathElement;
  private tether: SVGGElement;
  private tetherLine: SVGLineElement;
  private tetherEnd: SVGCircleElement;
  private leaders: SVGGElement;
  private labels: SVGGElement;
  private handles: SVGGElement;

  private handleViews = new Map<string, HandleView>();
  private labelViews = new Map<string, LabelView>();
  private cornerViews = new Map<string, Corner>();
  private handleOrder = "";

  private pxPerUnit = 0.5;
  private viewHalf = 600;
  private charWidths: { digit: number; dot: number; degree: number } | null = null;
  private compact = false;

  constructor(helpId: string) {
    this.svg = el("svg", { class: "board__svg", role: "group", "aria-describedby": helpId });

    const defs = el("defs");
    this.gridPattern = el("pattern", {
      id: "board-grid",
      patternUnits: "userSpaceOnUse",
      x: -GRID_STEP / 2,
      y: -GRID_STEP / 2,
      width: GRID_STEP,
      height: GRID_STEP,
    });
    this.gridDot = el("circle", { cx: GRID_STEP / 2, cy: GRID_STEP / 2, r: 2 }, "board__dot");
    this.gridPattern.append(this.gridDot);
    // Angle marks never spill past the outline, however flat the shape gets.
    const clip = el("clipPath", { id: "shape-clip" });
    this.clipPath = el("path");
    clip.append(this.clipPath);
    defs.append(this.gridPattern, clip);

    this.board = el("rect", {}, "board__surface");
    const grid = el("rect", { fill: "url(#board-grid)" }, "board__grid");
    this.fill = el("path", {}, "shape__fill");
    this.arcs = el("g", { "clip-path": "url(#shape-clip)" }, "arcs");
    this.outline = el("path", {}, "shape__outline");
    this.ticks = el("path", {}, "ticks");
    this.tether = el("g", {}, "tether");
    this.tetherLine = el("line", {}, "tether__line");
    this.tetherEnd = el("circle", { r: 7 }, "tether__end");
    this.tether.append(this.tetherLine, this.tetherEnd);
    this.leaders = el("g", {}, "leaders");
    this.labels = el("g", { "aria-hidden": "true" }, "labels");
    this.handles = el("g", {}, "handles");

    this.boardGrid = grid;
    this.svg.append(
      defs,
      this.board,
      grid,
      this.fill,
      this.arcs,
      this.outline,
      this.ticks,
      this.tether,
      this.leaders,
      this.labels,
      this.handles,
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
    this.charWidths = null;
  }

  handle(id: string): SVGGElement | undefined {
    return this.handleViews.get(id)?.g;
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

    const px = vertices.map((v) => ({ x: v.x * this.pxPerUnit, y: v.y * this.pxPerUnit }));
    const arcRadii = px.map((_, i) => {
      const r = arcRadius(px, i, this.compact ? ARC_MAX_COMPACT : ARC_MAX);
      return r >= ARC_MIN ? r : 0;
    });

    this.drawCorners(state, arcRadii);
    this.drawTicks(state.exact ? vertices : [], k);
    this.drawTether(state.tether, k);
    this.drawLabels(state, px, arcRadii, k);
    this.drawHandles(state, k);
  }

  // ------------------------------------------------------------ corners

  private drawCorners(state: DrawState, arcRadiiPx: number[]): void {
    const { vertices, angles } = state;
    const seen = new Set<string>();
    const n = vertices.length;
    vertices.forEach((v, i) => {
      seen.add(v.id);
      let view = this.cornerViews.get(v.id);
      if (!view) {
        view = { arc: el("path", {}, "arc") };
        this.cornerViews.set(v.id, view);
        this.arcs.append(view.arc);
      }
      const r = arcRadiiPx[i]! / this.pxPerUnit;
      const arc = view.arc;
      arc.classList.toggle("is-leaving", state.leaving.has(v.id));
      arc.classList.toggle("is-linked", v.id === (state.active ?? state.selected));
      if (r <= 0) {
        arc.setAttribute("d", "");
        return;
      }
      const u1 = normalize(sub(vertices[(i - 1 + n) % n]!, v));
      const u2 = normalize(sub(vertices[(i + 1) % n]!, v));
      const a = { x: v.x + u1.x * r, y: v.y + u1.y * r };
      const b = { x: v.x + u2.x * r, y: v.y + u2.y * r };
      const angle = angles[i]!;
      if (isRightAngle(angle)) {
        // The textbook square for a right angle.
        const s = r * 0.7;
        const p1 = { x: v.x + u1.x * s, y: v.y + u1.y * s };
        const p2 = { x: v.x + u2.x * s, y: v.y + u2.y * s };
        const p3 = { x: p1.x + u2.x * s, y: p1.y + u2.y * s };
        arc.setAttribute("d", `M${f(v.x)} ${f(v.y)}L${f(p1.x)} ${f(p1.y)}L${f(p3.x)} ${f(p3.y)}L${f(p2.x)} ${f(p2.y)}Z`);
        arc.classList.add("is-right");
      } else {
        const large = angle > 180 ? 1 : 0;
        arc.setAttribute(
          "d",
          `M${f(v.x)} ${f(v.y)}L${f(a.x)} ${f(a.y)}A${f(r)} ${f(r)} 0 ${large} 0 ${f(b.x)} ${f(b.y)}Z`,
        );
        arc.classList.remove("is-right");
      }
    });
    for (const [id, view] of this.cornerViews) {
      if (!seen.has(id)) {
        view.arc.remove();
        this.cornerViews.delete(id);
      }
    }
  }

  /** One tick across the middle of every side: the mark for "all sides equal". */
  private drawTicks(vertices: readonly Vertex[], k: number): void {
    const n = vertices.length;
    let d = "";
    for (let i = 0; i < n; i++) {
      const a = vertices[i]!;
      const b = vertices[(i + 1) % n]!;
      const m = midpoint(a, b);
      const t = normalize(sub(b, a));
      const nx = -t.y * TICK_HALF * k;
      const ny = t.x * TICK_HALF * k;
      d += `M${f(m.x - nx)} ${f(m.y - ny)}L${f(m.x + nx)} ${f(m.y + ny)}`;
    }
    this.ticks.setAttribute("d", d);
    this.ticks.classList.toggle("is-shown", n > 0);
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

  // ------------------------------------------------------------ labels

  private measure(): { digit: number; dot: number; degree: number } {
    if (this.charWidths) return this.charWidths;
    const fallback = { digit: 8.1, dot: 3.9, degree: 5.6 };
    let widths = fallback;
    // Measured in the label group's own units, which are screen pixels once scaled.
    const probe = el("text", { visibility: "hidden" }, "chip__text");
    this.labels.append(probe);
    try {
      const width = (s: string) => {
        probe.textContent = s;
        return probe.getComputedTextLength();
      };
      const digit = width("0000000000") / 10;
      if (digit > 0) widths = { digit, dot: width(".") || fallback.dot, degree: width("°") || fallback.degree };
    } catch {
      /* text measurement unavailable: estimates will do */
    } finally {
      probe.remove();
    }
    this.charWidths = widths;
    return widths;
  }

  private labelSize(text: string): LabelSize {
    const w = this.measure();
    let width = 0;
    for (const ch of text) width += ch === "." ? w.dot : ch === "°" ? w.degree : w.digit;
    return this.compact ? { width: width + 10, height: 20 } : { width: width + 12, height: 22 };
  }

  private drawLabels(state: DrawState, px: Point[], arcRadii: number[], k: number): void {
    const { vertices, angles, exact } = state;
    const texts = angles.map((a) => formatAngle(a, exact));
    const sizes = texts.map((t) => this.labelSize(t));
    const viewPx = this.viewHalf * this.pxPerUnit;
    const placements = placeAngleLabels(px, angles, sizes, {
      handleRadius: HANDLE_RADIUS,
      arcRadii: arcRadii.map((r) => r || HANDLE_RADIUS),
      bounds: { minX: -viewPx, minY: -viewPx, maxX: viewPx, maxY: viewPx },
    });

    const seen = new Set<string>();
    vertices.forEach((v, i) => {
      seen.add(v.id);
      let view = this.labelViews.get(v.id);
      if (!view) {
        const g = el("g", {}, "chip");
        const rect = el("rect", {}, "chip__bg");
        const text = el("text", { "text-anchor": "middle", dy: "0.35em" }, "chip__text");
        g.append(rect, text);
        const leader = el("line", {}, "leader");
        this.labels.append(g);
        this.leaders.append(leader);
        view = { g, rect, text, leader };
        this.labelViews.set(v.id, view);
      }
      const p = placements[i]!;
      const size = sizes[i]!;
      if (view.text.textContent !== texts[i]) view.text.textContent = texts[i]!;
      view.g.setAttribute("transform", `translate(${f(p.x * k)} ${f(p.y * k)}) scale(${k})`);
      view.rect.setAttribute("x", f(-size.width / 2));
      view.rect.setAttribute("y", f(-size.height / 2));
      view.rect.setAttribute("width", f(size.width));
      view.rect.setAttribute("height", f(size.height));
      view.rect.setAttribute("rx", f(size.height / 2));
      view.g.classList.toggle("is-leaving", state.leaving.has(v.id));
      view.g.classList.toggle("is-linked", v.id === (state.active ?? state.selected));
      view.g.classList.toggle("is-outside", p.outside);
      if (p.leader) {
        view.leader.setAttribute("x1", f(p.leader.x1 * k));
        view.leader.setAttribute("y1", f(p.leader.y1 * k));
        view.leader.setAttribute("x2", f(p.leader.x2 * k));
        view.leader.setAttribute("y2", f(p.leader.y2 * k));
        view.leader.classList.add("is-shown");
      } else {
        view.leader.classList.remove("is-shown");
      }
    });
    for (const [id, view] of this.labelViews) {
      if (!seen.has(id)) {
        view.g.remove();
        view.leader.remove();
        this.labelViews.delete(id);
      }
    }
  }

  // ------------------------------------------------------------ handles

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
      view.g.classList.toggle("is-doomed", state.doomed === v.id);
      view.g.classList.toggle("is-leaving", state.leaving.has(v.id));
      view.g.classList.toggle("is-entering", state.entering.has(v.id));
    }
    for (const [id, view] of this.handleViews) {
      if (!seen.has(id)) {
        view.g.remove();
        this.handleViews.delete(id);
      }
    }
    // Keep document order (and so Tab order) the same as the polygon's. Only
    // out-of-place handles move, since moving an element drops its focus.
    const order = vertices.map((v) => v.id).join("");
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
  }

  private createHandle(id: string): HandleView {
    const g = el("g", { "data-id": id, tabindex: 0, role: "button", "aria-pressed": "false" }, "handle");
    const letter = el("text", { "text-anchor": "middle", dy: "0.36em", "aria-hidden": "true" }, "handle__letter");
    letter.textContent = id;
    const body = el("g", {}, "handle__body");
    body.append(el("circle", { r: HANDLE_RADIUS }, "handle__dot"), letter);
    g.append(
      el("circle", { r: HIT_RADIUS }, "handle__hit"),
      el("circle", { r: HANDLE_RADIUS + 9 }, "handle__focus"),
      el("circle", { r: HANDLE_RADIUS + 5 }, "handle__ring"),
      body,
    );
    const view = { g, letter };
    this.handleViews.set(id, view);
    this.handles.append(g);
    return view;
  }

  /** Renames a handle in place (used when Reset hands a survivor a new letter). */
  relabel(from: string, to: string): void {
    const view = this.handleViews.get(from);
    if (!view || from === to) return;
    // A leaving point may still hold the letter; its views go now.
    this.handleViews.get(to)?.g.remove();
    const stale = this.labelViews.get(to);
    stale?.g.remove();
    stale?.leader.remove();
    this.cornerViews.get(to)?.arc.remove();
    this.handleViews.delete(from);
    view.g.setAttribute("data-id", to);
    view.letter.textContent = to;
    this.handleViews.set(to, view);
    for (const map of [this.labelViews, this.cornerViews] as Map<string, unknown>[]) {
      const item = map.get(from);
      if (item) {
        map.delete(from);
        map.set(to, item);
      }
    }
  }
}
