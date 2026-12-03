import { constrainMove, gestureFloor } from "../core/drag";
import { easeInOut } from "../core/easing";
import { spokenAngle } from "../core/format";
import {
  BOARD_BOUNDS,
  distance,
  interiorAngles,
  lerpPoint,
  type Point,
  type ValidityContext,
  type Vertex,
} from "../core/geometry";
import { polarMorph } from "../core/morph";
import {
  MAX_POINTS,
  MIN_POINTS,
  canDoubleCount,
  canHalveCount,
  chooseHalving,
  chooseRemoval,
  doubleTarget,
  doubleVertices,
  flattenPoint,
  halveTarget,
  initialTriangle,
  insertVertex,
  planReset,
  regularTarget,
} from "../core/regularPolygon";
import { Layers, type Readout } from "./layers";

/** Motion timings, in milliseconds. */
const MORPH_MS = 600;
const FLATTEN_MS = 140;
/** Halving folds several corners in at once: the main event, so slower than one flatten (but quicker than an entrance). */
const FOLD_MS = 400;
/** Quiet time after the last arrow-key nudge before announcing the result. */
const SETTLE_MS = 700;
/** How long a point's angle stays on show after the press (or key) that showed it. */
const READOUT_MS = 3000;
/** Arrow keys move a point this many screen pixels (with Shift: the larger). */
const NUDGE_PX = 1;
const NUDGE_BIG_PX = 10;

export type BoardEvent =
  /** A drag or a run of arrow-key nudges came to rest. */
  | { kind: "moved"; id: string }
  /** An arrow key couldn't move the point any further that way. */
  | { kind: "blocked"; id: string }
  | { kind: "selected"; id: string | null }
  /** Remove was asked for with only three points left. */
  | { kind: "minimum" }
  /** A count change or reset finished. */
  | { kind: "added" | "removed" | "doubled" | "halved" | "reset" };

/** Which button's effect is being previewed on the board. */
export type Preview = "remove" | "halve" | null;

const NONE: ReadonlySet<string> = new Set();

export interface BoardOptions {
  helpId: string;
  reducedMotion: boolean;
  /** A point gained keyboard focus (its ID), or the keyboard left the shape (null). */
  onKeyboardFocus(id: string | null): void;
  /** A point's angle went on show. */
  onReadout(id: string): void;
  /** The number of points changed. */
  onCount(n: number): void;
  /** Busy, pristine or selection state changed; refresh the controls. */
  onStatus(): void;
  /** The first time any point is moved. */
  onFirstMove(): void;
  onEvent(event: BoardEvent): void;
}

interface Phase {
  ids: string[];
  durationMs: number;
  at(e: number): Point[];
  /** The point the frame is drawn round, so an interrupting reset can morph from it. */
  center?(e: number): Point;
  /** Runs when the phase finishes. */
  end?(): void;
}

interface Timeline {
  phases: Phase[];
  index: number;
  startedAt: number;
  center: Point | null;
  done: () => void;
}

interface Drag {
  pointerId: number;
  id: string;
  /** Vertex position minus pointer position at grab time, so the point doesn't jump. */
  offset: Point;
  floor: number;
  moved: boolean;
}

const withPositions = (ids: readonly string[], pts: readonly Point[]): Vertex[] =>
  ids.map((id, i) => ({ id, x: pts[i]!.x, y: pts[i]!.y }));

/**
 * The drawing and everything done to it: dragging and nudging points, and the
 * Add, Remove and Reset transitions. The committed polygon is the one source of
 * truth; a running transition draws its own frames without touching it.
 */
export class PolygonBoard {
  readonly el: HTMLElement;
  private layers: Layers;
  private opts: BoardOptions;
  private reducedMotion: boolean;

  /** The committed polygon, in viewBox units, clockwise on screen. */
  private vertices: Vertex[] = initialTriangle();
  /** What is on screen: the committed polygon, or a transition's current frame. */
  private drawn: Vertex[] = this.vertices;
  /** IDs in the order they were added, oldest first (the starting three first). */
  private history: string[] = this.vertices.map((v) => v.id);
  private selected: string | null = null;
  /** The committed polygon is exactly regular (as built, not dragged). */
  private exact = true;
  /** The polygon is the untouched starting triangle. */
  private pristine = true;
  private everMoved = false;

  private timeline: Timeline | null = null;
  private frame = 0;
  private drawQueued = 0;
  private drag: Drag | null = null;
  private tether: { from: Point; to: Point } | null = null;
  private leaving = new Set<string>();
  private entering = new Set<string>();
  /** Points the previewed button would take, marked while the learner is about to press it. */
  private doomed: ReadonlySet<string> = NONE;
  private settleTimer: number | undefined;
  private blockedAt = -Infinity;
  /** The click that follows a press on a point belongs to that press, not to the board. */
  private swallowClick = false;
  /** The angle on show, for the point pressed (or reached by keyboard) last. */
  private readout: Readout | null = null;
  private readoutTimer: number | undefined;
  /** Set while a press moves focus to its point, so that focus isn't taken for the keyboard's. */
  private pointerFocusing = false;

  constructor(opts: BoardOptions) {
    this.opts = opts;
    this.reducedMotion = opts.reducedMotion;
    this.layers = new Layers(opts.helpId);
    this.el = document.createElement("div");
    this.el.className = "board";
    this.el.append(this.layers.svg);

    const svg = this.layers.svg;
    svg.addEventListener("pointerdown", this.onPointerDown);
    svg.addEventListener("pointermove", this.onPointerMove);
    svg.addEventListener("pointerup", this.onPointerEnd);
    svg.addEventListener("pointercancel", this.onPointerEnd);
    svg.addEventListener("lostpointercapture", this.onPointerEnd);
    // iOS ignores touch-action on SVG children: stop a drag from scrolling the page.
    svg.addEventListener("touchstart", this.onTouchStart, { passive: false });
    svg.addEventListener("click", this.onClick);
    svg.addEventListener("keydown", this.onKeyDown);
    svg.addEventListener("focusin", this.onFocusIn);
    svg.addEventListener("focusout", this.onFocusOut);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("blur", this.onWindowBlur);

    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => this.relayout()).observe(this.el);
    }
  }

  /** Call once the board is in the document. */
  start(): void {
    this.relayout();
    this.refreshLabels();
  }

  // ------------------------------------------------------------ queries

  get count(): number {
    return this.vertices.length;
  }

  get busy(): boolean {
    return this.timeline !== null;
  }

  get isPristine(): boolean {
    return this.pristine && !this.timeline;
  }

  get selectedId(): string | null {
    return this.selected;
  }

  canAdd(): boolean {
    return !this.busy && this.vertices.length < MAX_POINTS;
  }

  canRemove(): boolean {
    return !this.busy && this.vertices.length > MIN_POINTS;
  }

  canDouble(): boolean {
    return !this.busy && canDoubleCount(this.vertices.length);
  }

  canHalve(): boolean {
    return !this.busy && canHalveCount(this.vertices.length);
  }

  /** The points Halve would take right now, in order round the shape. */
  halvingCandidates(): string[] {
    return chooseHalving(this.vertices, this.selected, this.history);
  }

  /** The point Remove would take right now. */
  removalCandidate(): string | null {
    return chooseRemoval(this.vertices, this.selected, this.history);
  }

  /** IDs and angles of a point and its two neighbors — the corners a move changes. */
  neighborhood(id: string): { id: string; angle: number }[] {
    const n = this.vertices.length;
    const i = this.vertices.findIndex((v) => v.id === id);
    if (i < 0) return [];
    const angles = interiorAngles(this.vertices);
    return [i, (i - 1 + n) % n, (i + 1) % n].map((k) => ({ id: this.vertices[k]!.id, angle: angles[k]! }));
  }

  get isExact(): boolean {
    return this.exact;
  }

  // ------------------------------------------------------------ settings

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced && this.timeline) this.finishTimeline();
  }

  /** Mark the points a button would take, while the learner hovers or focuses it. */
  preview(which: Preview): void {
    let next: string[] = [];
    if (which === "remove" && this.canRemove()) next = [this.removalCandidate()!];
    else if (which === "halve" && this.canHalve()) next = this.halvingCandidates();
    if (next.length === this.doomed.size && next.every((id) => this.doomed.has(id))) return;
    this.doomed = next.length ? new Set(next) : NONE;
    this.requestDraw();
  }

  focusPoint(id: string): void {
    this.layers.setTabStop(id);
    this.layers.handle(id)?.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------ actions

  add(): void {
    if (!this.canAdd()) return;
    this.endDrag();
    const before = this.vertices;
    const ins = insertVertex(before);
    const ids = ins.vertices.map((v) => v.id);
    const target = regularTarget(ins.vertices, before, this.ctx());
    this.history.push(ins.id);
    this.vertices = ins.vertices;
    this.exact = false;
    this.pristine = false;
    this.doomed = NONE;
    this.entering = new Set([ins.id]);
    this.opts.onCount(ins.vertices.length);
    const morph = polarMorph(ins.vertices, target);
    this.run([{ ids, durationMs: MORPH_MS, at: morph.at, center: morph.center }], () => {
      this.vertices = withPositions(ids, target);
      this.exact = true;
      this.entering.clear();
      this.opts.onEvent({ kind: "added" });
    });
  }

  /**
   * Removes a point: the given one, else the selected one, else the newest.
   * The corner first flattens into the line between its neighbors, then the
   * rest settle into the regular shape with one point fewer.
   */
  remove(id: string | null = null, opts: { focusNeighbor?: boolean } = {}): void {
    if (this.busy) return;
    if (!this.canRemove()) {
      this.opts.onEvent({ kind: "minimum" });
      return;
    }
    const target = id ?? this.removalCandidate();
    const index = this.vertices.findIndex((v) => v.id === target);
    if (!target || index < 0) return;
    this.endDrag();

    const before = this.vertices;
    const beforeIds = before.map((v) => v.id);
    const flat = flattenPoint(before, index);
    const rest = before.filter((v) => v.id !== target);
    const restIds = rest.map((v) => v.id);
    const finalPts = regularTarget(rest, before, this.ctx());
    const neighbor = rest[index % rest.length]!.id;

    if (this.selected === target) this.selected = null;
    this.doomed = NONE;
    this.exact = false;
    this.pristine = false;
    this.leaving = new Set([target]);
    const morph = polarMorph(rest, finalPts);

    this.run(
      [
        {
          ids: beforeIds,
          durationMs: FLATTEN_MS,
          at: (e) => before.map((v, i) => (i === index ? lerpPoint(v, flat, e) : v)),
          end: () => {
            // The corner is now flat: drop it, and the count with it.
            this.leaving.clear();
            this.history = this.history.filter((h) => h !== target);
            this.vertices = rest;
            this.opts.onCount(rest.length);
          },
        },
        { ids: restIds, durationMs: MORPH_MS, at: morph.at, center: morph.center },
      ],
      () => {
        this.vertices = withPositions(restIds, finalPts);
        this.exact = true;
        this.opts.onEvent({ kind: "removed" });
        if (opts.focusNeighbor) this.focusPoint(neighbor);
      },
    );
  }

  /**
   * Twice the points: a new point appears in the middle of every side, then the
   * shape settles into the regular one with twice the corners. From a regular
   * shape the old corners stay where they are and only the new points move out.
   */
  double(): void {
    if (!this.canDouble()) return;
    this.endDrag();
    const before = this.vertices;
    const { vertices: doubled, added } = doubleVertices(before);
    const ids = doubled.map((v) => v.id);
    const target = doubleTarget(before, this.ctx());
    this.history.push(...added);
    this.vertices = doubled;
    this.exact = false;
    this.pristine = false;
    this.doomed = NONE;
    this.entering = new Set(added);
    this.opts.onCount(doubled.length);
    const morph = polarMorph(doubled, target);
    this.run([{ ids, durationMs: MORPH_MS, at: morph.at, center: morph.center }], () => {
      this.vertices = withPositions(ids, target);
      this.exact = true;
      this.entering.clear();
      this.opts.onEvent({ kind: "doubled" });
    });
  }

  /**
   * Half the points: every other corner folds flat into the side between its
   * neighbors and goes, then what is left settles into a regular shape (it
   * already is one when a regular shape with an even count is halved).
   */
  halve(): void {
    if (!this.canHalve()) return;
    const gone = new Set(this.halvingCandidates());
    this.endDrag();
    const before = this.vertices;
    const beforeIds = before.map((v) => v.id);
    const folded = before.map((v, i) => (gone.has(v.id) ? flattenPoint(before, i) : v));
    const rest = before.filter((v) => !gone.has(v.id));
    const restIds = rest.map((v) => v.id);
    const finalPts = halveTarget(rest, this.ctx());
    const settles = rest.some((v, i) => distance(v, finalPts[i]!) * this.layers.scale > 0.5);

    if (this.selected && gone.has(this.selected)) this.selected = null;
    this.doomed = NONE;
    this.exact = false;
    this.pristine = false;
    this.leaving = new Set(gone);

    const phases: Phase[] = [
      {
        ids: beforeIds,
        durationMs: FOLD_MS,
        at: (e) => before.map((v, i) => lerpPoint(v, folded[i]!, e)),
        end: () => {
          // The folded corners are flat now: drop them, and the count with them.
          this.leaving.clear();
          this.history = this.history.filter((h) => !gone.has(h));
          this.vertices = rest;
          this.opts.onCount(rest.length);
        },
      },
    ];
    if (settles) {
      const morph = polarMorph(rest, finalPts);
      phases.push({ ids: restIds, durationMs: MORPH_MS, at: morph.at, center: morph.center });
    }
    this.run(phases, () => {
      this.vertices = withPositions(restIds, finalPts);
      this.exact = true;
      this.opts.onEvent({ kind: "halved" });
    });
  }

  /** Back to the starting triangle, from whatever is drawn now — even mid-transition. */
  reset(): void {
    if (this.isPristine) return;
    this.endDrag();
    const center = this.timeline?.center ?? undefined;
    this.cancelTimeline();

    const from = this.drawn;
    const ids = from.map((v) => v.id);
    const plan = planReset(from);
    const morph = polarMorph(from, plan.targets, center);
    this.leaving = new Set(ids.filter((id) => !plan.survivors.includes(id)));
    this.entering.clear();
    this.selected = null;
    this.doomed = NONE;
    this.exact = false;

    this.run([{ ids, durationMs: MORPH_MS, at: morph.at, center: morph.center }], () => {
      this.relabelSurvivors(ids, plan);
      this.vertices = plan.final;
      this.history = plan.final.map((v) => v.id);
      this.exact = true;
      this.pristine = true;
      this.leaving.clear();
      this.opts.onCount(this.vertices.length);
      this.opts.onEvent({ kind: "reset" });
    });
  }

  /**
   * After a reset, three handles survive but may carry other letters (when an
   * original point had been removed). Rename their views to the letters of the
   * corners they landed on, so the triangle reads A, B, C again.
   */
  private relabelSurvivors(ids: readonly string[], plan: ReturnType<typeof planReset>): void {
    const renames: [string, string][] = [];
    ids.forEach((id, i) => {
      if (!plan.survivors.includes(id)) return;
      const corner = plan.final.find((v) => distance(v, plan.targets[i]!) < 1e-6);
      if (corner && corner.id !== id) renames.push([id, corner.id]);
    });
    // Go through temporary names so no rename clobbers a letter still in use.
    for (const [from, to] of renames) this.layers.relabel(from, `~${to}`);
    for (const [, to] of renames) this.layers.relabel(`~${to}`, to);
  }

  // ------------------------------------------------------------ timeline

  private run(phases: Phase[], done: () => void): void {
    this.cancelTimeline();
    // The transition announces its own outcome; drop any pending nudge summary,
    // and the angle on show, which is about to change.
    window.clearTimeout(this.settleTimer);
    this.hideReadout();
    this.timeline = { phases, index: 0, startedAt: performance.now(), center: null, done };
    this.opts.onStatus();
    if (this.reducedMotion) {
      this.finishTimeline();
      return;
    }
    this.showFrame(phases[0]!, 0);
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number) => {
    const tl = this.timeline;
    if (!tl) return;
    let phase = tl.phases[tl.index]!;
    let t = (now - tl.startedAt) / phase.durationMs;
    while (t >= 1) {
      if (tl.index === tl.phases.length - 1) {
        this.finishTimeline();
        return;
      }
      phase.end?.();
      tl.startedAt += phase.durationMs;
      tl.index += 1;
      phase = tl.phases[tl.index]!;
      t = (now - tl.startedAt) / phase.durationMs;
    }
    this.showFrame(phase, easeInOut(Math.max(0, t)));
    this.frame = requestAnimationFrame(this.tick);
  };

  private showFrame(phase: Phase, e: number): void {
    this.drawn = withPositions(phase.ids, phase.at(e));
    if (this.timeline) this.timeline.center = phase.center?.(e) ?? null;
    this.draw();
  }

  /** Jump to the end: run every remaining phase's ending, then the completion. */
  private finishTimeline(): void {
    const tl = this.timeline;
    if (!tl) return;
    cancelAnimationFrame(this.frame);
    for (let i = tl.index; i < tl.phases.length; i++) tl.phases[i]!.end?.();
    this.timeline = null;
    tl.done();
    this.drawn = this.vertices;
    this.draw();
    this.refreshLabels();
    this.opts.onStatus();
  }

  private cancelTimeline(): void {
    if (!this.timeline) return;
    cancelAnimationFrame(this.frame);
    this.timeline = null;
  }

  // ------------------------------------------------------------ geometry helpers

  private ctx(): ValidityContext {
    return { bounds: BOARD_BOUNDS, pxPerUnit: this.layers.scale };
  }

  private indexOf(id: string): number {
    return this.vertices.findIndex((v) => v.id === id);
  }

  private moveVertex(id: string, p: Point): void {
    const i = this.indexOf(id);
    const v = this.vertices[i]!;
    if (v.x === p.x && v.y === p.y) return;
    this.vertices = this.vertices.map((w, k) => (k === i ? { id: w.id, x: p.x, y: p.y } : w));
    this.drawn = this.vertices;
    this.exact = false;
    if (this.pristine) {
      this.pristine = false;
      this.opts.onStatus();
    }
    if (!this.everMoved) {
      this.everMoved = true;
      this.opts.onFirstMove();
    }
  }

  private toBoard(e: PointerEvent | MouseEvent): Point | null {
    const m = this.layers.svg.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  private relayout(): void {
    const size = this.layers.svg.getBoundingClientRect().width || this.el.clientWidth;
    this.layers.layout(size || 480);
    this.draw();
  }

  // ------------------------------------------------------------ pointer input

  private readonly onTouchStart = (e: TouchEvent) => {
    if (this.busy || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    const p = this.toBoard(t as unknown as MouseEvent);
    if (p && this.layers.hitTest(this.vertices, p, true)) e.preventDefault();
  };

  private readonly onPointerDown = (e: PointerEvent) => {
    // One drag at a time: a second finger can't take over.
    if (this.drag || this.busy) return;
    this.swallowClick = false;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const p = this.toBoard(e);
    if (!p) return;
    const id = this.layers.hitTest(this.vertices, p, e.pointerType !== "mouse");
    if (!id) return;
    e.preventDefault();
    this.swallowClick = true;
    const v = this.vertices[this.indexOf(id)]!;
    try {
      this.layers.svg.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer may already be gone */
    }
    this.drag = {
      pointerId: e.pointerId,
      id,
      offset: { x: v.x - p.x, y: v.y - p.y },
      floor: gestureFloor(this.vertices, this.ctx()),
      moved: false,
    };
    // Focus without a ring, so the arrow keys carry on from here.
    this.pointerFocusing = true;
    this.focusPoint(id);
    this.pointerFocusing = false;
    this.showReadout(id, e.pointerType !== "mouse");
    this.layers.svg.classList.add("is-dragging");
    if (this.selected !== id) {
      this.selected = id;
      this.opts.onStatus();
    }
    this.requestDraw();
  };

  private readonly onPointerMove = (e: PointerEvent) => {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const p = this.toBoard(e);
    if (!p) return;
    const target = { x: p.x + drag.offset.x, y: p.y + drag.offset.y };
    const i = this.indexOf(drag.id);
    const result = constrainMove(this.vertices, i, target, this.ctx(), drag.floor);
    if (distance(result.point, this.vertices[i]!) > 0) {
      drag.moved = true;
      this.moveVertex(drag.id, result.point);
    }
    this.tether = result.blocked ? { from: result.point, to: target } : null;
    this.requestDraw();
  };

  private readonly onPointerEnd = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return;
    this.endDrag();
  };

  /** Ends any drag cleanly, leaving the last valid shape. */
  private endDrag(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    this.tether = null;
    const svg = this.layers.svg;
    try {
      if (svg.hasPointerCapture(drag.pointerId)) svg.releasePointerCapture(drag.pointerId);
    } catch {
      /* already released */
    }
    svg.classList.remove("is-dragging");
    this.releaseReadout();
    this.requestDraw();
    if (drag.moved) {
      this.refreshLabels();
      this.opts.onEvent({ kind: "moved", id: drag.id });
    }
  }

  private readonly onClick = (e: MouseEvent) => {
    if (this.swallowClick) {
      this.swallowClick = false;
      return;
    }
    // A tap on empty board clears the selection and the angle on show.
    if (this.busy) return;
    const p = this.toBoard(e);
    if (p && this.layers.hitTest(this.vertices, p, true)) return;
    this.hideReadout();
    if (this.selected) this.select(null);
  };

  private readonly onVisibility = () => {
    if (document.visibilityState === "hidden") this.endDrag();
  };

  private readonly onWindowBlur = () => this.endDrag();

  // ------------------------------------------------------------ keyboard input

  private readonly onKeyDown = (e: KeyboardEvent) => {
    const g = (e.target as Element | null)?.closest?.(".handle");
    const id = g?.getAttribute("data-id");
    if (!id || this.indexOf(id) < 0) return;
    const step = e.shiftKey ? NUDGE_BIG_PX : NUDGE_PX;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[e.key];
    if (move || ["[", "]", "Enter", " ", "Delete", "Backspace"].includes(e.key)) {
      // Keys at work on a point that a press focused: the keyboard has it now.
      this.opts.onKeyboardFocus(id);
    }
    if (move) {
      e.preventDefault();
      if (!this.busy && !this.drag) {
        this.nudge(id, move[0], move[1]);
        this.showReadout(id, false);
        this.releaseReadout();
      }
      return;
    }
    if (e.key === "]" || e.key === "[") {
      // The shape is one Tab stop; these step round its points.
      e.preventDefault();
      const n = this.vertices.length;
      const next = this.vertices[(this.indexOf(id) + (e.key === "]" ? 1 : n - 1)) % n]!;
      this.focusPoint(next.id);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!this.busy && !e.repeat) {
        this.select(this.selected === id ? null : id);
        this.showReadout(id, false);
        this.releaseReadout();
      }
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      this.remove(id, { focusNeighbor: true });
    } else if (e.key === "Escape" && (this.selected || this.readout)) {
      e.preventDefault();
      this.hideReadout();
      if (this.selected) this.select(null);
    }
  };

  private readonly onFocusIn = (e: FocusEvent) => {
    const id = (e.target as Element | null)?.closest?.(".handle")?.getAttribute("data-id");
    if (!id) return;
    this.layers.setTabStop(id);
    if (this.pointerFocusing) return;
    // Reached by keyboard: show its angle, as a press would.
    if (!this.busy) {
      this.showReadout(id, false);
      this.releaseReadout();
    }
    this.opts.onKeyboardFocus(id);
  };

  private readonly onFocusOut = (e: FocusEvent) => {
    const next = e.relatedTarget as Element | null;
    if (!next?.closest?.(".handle")) this.opts.onKeyboardFocus(null);
  };

  /** Shows the angle at `id` until released (or another point takes over). */
  private showReadout(id: string, touch: boolean): void {
    window.clearTimeout(this.readoutTimer);
    this.readout = { id, touch };
    this.requestDraw();
    this.opts.onReadout(id);
  }

  /** The angle on show fades READOUT_MS after the press or key that showed it. */
  private releaseReadout(): void {
    window.clearTimeout(this.readoutTimer);
    if (!this.readout) return;
    this.readoutTimer = window.setTimeout(() => this.hideReadout(), READOUT_MS);
  }

  private hideReadout(): void {
    window.clearTimeout(this.readoutTimer);
    if (!this.readout) return;
    this.readout = null;
    this.requestDraw();
  }

  private nudge(id: string, dxPx: number, dyPx: number): void {
    const s = this.layers.scale;
    const i = this.indexOf(id);
    const v = this.vertices[i]!;
    const target = { x: v.x + dxPx / s, y: v.y + dyPx / s };
    const result = constrainMove(this.vertices, i, target, this.ctx(), gestureFloor(this.vertices, this.ctx()));
    if (distance(result.point, v) * s < 0.05) {
      // Say so (once in a while), since a keyboard user can't see the stop.
      // Any summary of the moves before it still comes once they settle.
      const now = performance.now();
      if (now - this.blockedAt > 1500) {
        this.blockedAt = now;
        this.opts.onEvent({ kind: "blocked", id });
      }
      return;
    }
    window.clearTimeout(this.settleTimer);
    this.moveVertex(id, result.point);
    this.requestDraw();
    this.settleTimer = window.setTimeout(() => {
      this.refreshLabels();
      this.opts.onEvent({ kind: "moved", id });
    }, SETTLE_MS);
  }

  private select(id: string | null): void {
    if (id === this.selected) return;
    this.selected = id;
    this.requestDraw();
    this.opts.onStatus();
    this.opts.onEvent({ kind: "selected", id });
  }

  // ------------------------------------------------------------ drawing

  private requestDraw(): void {
    if (this.drawQueued) return;
    if (typeof requestAnimationFrame === "undefined") {
      this.draw();
      return;
    }
    this.drawQueued = requestAnimationFrame(() => {
      this.drawQueued = 0;
      this.draw();
    });
  }

  private draw(): void {
    const vertices = this.timeline ? this.drawn : this.vertices;
    const angles = interiorAngles(vertices);
    const exact = this.exact && !this.timeline;
    this.layers.draw({
      vertices,
      angles,
      exact,
      selected: this.selected,
      active: this.drag?.id ?? null,
      doomed: this.timeline ? NONE : this.doomed,
      leaving: this.leaving,
      entering: this.entering,
      tether: this.tether,
      readout: this.timeline ? null : this.readout,
    });
    this.layers.svg.classList.toggle("is-busy", this.busy);
  }

  /**
   * Accessible names, updated only when things settle so screen readers aren't
   * fed a stream of changing numbers.
   */
  private refreshLabels(): void {
    const angles = interiorAngles(this.vertices);
    this.vertices.forEach((v, i) => {
      this.layers
        .handle(v.id)
        ?.setAttribute("aria-label", `Point ${v.id}, interior angle ${spokenAngle(angles[i]!, this.exact)}`);
    });
    this.layers.svg.setAttribute("aria-label", `Shape with ${this.vertices.length} points`);
  }
}
