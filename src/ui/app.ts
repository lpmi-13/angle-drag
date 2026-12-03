import { announce } from "../announce";
import { listIds, spokenAngle } from "../core/format";
import { angleSum } from "../core/geometry";
import {
  HALVE_FROM,
  MAX_POINTS,
  MIN_POINTS,
  canDoubleCount,
  canHalveCount,
  halvedCount,
} from "../core/regularPolygon";
import { loadPreferences, savePreferences, type Preferences } from "../preferences";
import { h } from "./dom";
import { Menu } from "./menu";
import { PolygonBoard, type BoardEvent, type Preview } from "./polygon";

const HELP_ID = "board-help";

const MAX_MESSAGE = `The shape can have at most ${MAX_POINTS} points.`;
const MIN_MESSAGE = `A shape needs at least ${MIN_POINTS} points.`;
const HALVE_MESSAGE = `Halve needs at least ${HALVE_FROM} points.`;
const doubleLimit = (n: number) =>
  `Doubling ${n} points would make ${n * 2}, and the shape can have at most ${MAX_POINTS}.`;

/** Thousands separated, so a hundred points' 17,640° reads at a glance. */
const degrees = (n: number) => n.toLocaleString("en-US");

/**
 * The one screen: the point count and a status line up top, the board in the
 * middle, and the controls underneath. A point's angle shows on the board when
 * it is pressed.
 */
export class App {
  private root: HTMLElement;
  private prefs: Preferences;

  private board!: PolygonBoard;
  private countValue!: HTMLElement;
  private status!: HTMLElement;
  private addBtn!: HTMLButtonElement;
  private removeBtn!: HTMLButtonElement;
  private halveBtn!: HTMLButtonElement;
  private doubleBtn!: HTMLButtonElement;
  private resetBtn!: HTMLButtonElement;
  private removeHint!: HTMLElement;
  private halveHint!: HTMLElement;
  private doubleHint!: HTMLElement;
  /** Hover and focus on the buttons that take points, latest last. */
  private previewing = new Map<string, Exclude<Preview, null>>();
  private shownCount = 3;
  /** How far the learner has got: the status hint moves on with them. */
  private seenAngle = false;
  private movedOnce = false;
  /** The point the keyboard is on, for a hint in the status line. */
  private keyboardPoint: string | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.prefs = loadPreferences();
  }

  start(): void {
    new Menu(this.root, { prefs: this.prefs, onChange: (p) => this.applyPreferences(p) }).mount();
    document.documentElement.classList.toggle("reduced-motion", this.prefs.reducedMotion);

    this.board = new PolygonBoard({
      helpId: HELP_ID,
      reducedMotion: this.prefs.reducedMotion,
      onKeyboardFocus: (id) => {
        if (id === this.keyboardPoint) return;
        this.keyboardPoint = id;
        this.renderStatus();
      },
      onReadout: () => {
        if (this.seenAngle) return;
        this.seenAngle = true;
        this.renderStatus();
      },
      onCount: (n) => this.renderCount(n),
      onStatus: () => this.renderControls(),
      onFirstMove: () => {
        this.movedOnce = true;
        this.renderStatus();
      },
      onEvent: (e) => this.onBoardEvent(e),
    });

    this.countValue = h("span", { class: "count__value", text: String(this.board.count) });
    this.status = h("p", { class: "status" });

    this.removeBtn = this.countButton("−", "Remove", " point", () => this.board.remove());
    this.addBtn = this.countButton("+", "Add", " point", () => this.board.add());
    this.halveBtn = this.countButton("÷2", "Halve", " points", () => this.board.halve());
    this.doubleBtn = this.countButton("×2", "Double", " points", () => this.board.double());
    this.resetBtn = h("button", {
      class: "btn btn--quiet",
      type: "button",
      text: "Reset to triangle",
      on: { click: () => this.onReset() },
    }) as HTMLButtonElement;
    this.removeHint = this.describe(this.removeBtn, "remove-hint");
    this.halveHint = this.describe(this.halveBtn, "halve-hint");
    this.doubleHint = this.describe(this.doubleBtn, "double-hint");
    this.bindPreview(this.removeBtn, "remove");
    this.bindPreview(this.halveBtn, "halve");

    const screen = h("main", { class: "screen", attrs: { id: "main" } }, [
      h("header", { class: "top" }, [
        h("h1", { class: "brand" }, [this.brandMark(), h("span", { class: "brand__name", text: "Angle Drag" })]),
        h("p", { class: "count" }, [this.countValue, h("span", { class: "count__unit", text: " points" })]),
        this.status,
      ]),
      h("div", { class: "workspace" }, [
        h("div", { class: "stage" }, [this.board.el]),
        h("div", { class: "controls" }, [
          // Fewer on the left, more on the right; one point, then twice or half as many.
          h("div", { class: "controls__count" }, [this.removeBtn, this.addBtn, this.halveBtn, this.doubleBtn]),
          this.resetBtn,
          this.removeHint,
          this.halveHint,
          this.doubleHint,
        ]),
      ]),
      h("p", {
        class: "sr-only",
        attrs: { id: HELP_ID },
        text:
          "Each point's name gives its angle; pressing a point shows the angle on the board for a few seconds. " +
          "Drag a point, or use the arrow keys, to move it; hold Shift to move further. " +
          "Press ] for the next point and [ for the previous one. " +
          "Press Enter to select a point for Remove point, or Delete to remove it straight away.",
      }),
    ]);
    this.root.append(screen);

    this.board.start();
    this.renderCount(this.board.count);
    this.renderStatus();
    this.renderControls();
  }

  // ------------------------------------------------------------ rendering

  private countButton(icon: string, verb: string, noun: string, action: () => void): HTMLButtonElement {
    const btn = h("button", { class: "btn btn--count", type: "button" }, [
      h("span", {
        class: icon.length > 1 ? "btn__icon btn__icon--factor" : "btn__icon",
        text: icon,
        attrs: { "aria-hidden": "true" },
      }),
      // The noun may be hidden on the narrowest screens, but is always in the name.
      h("span", {}, [verb, h("span", { class: "btn__noun", text: noun })]),
    ]) as HTMLButtonElement;
    btn.addEventListener("click", () => {
      if (btn.getAttribute("aria-disabled") === "true") {
        this.explainDisabled(btn);
        return;
      }
      action();
    });
    return btn;
  }

  /** A screen-reader description for a button, kept up to date by renderControls. */
  private describe(btn: HTMLButtonElement, id: string): HTMLElement {
    btn.setAttribute("aria-describedby", id);
    return h("span", { class: "sr-only", attrs: { id } });
  }

  /** While a button that takes points is hovered or focused, mark those points on the board. */
  private bindPreview(btn: HTMLButtonElement, which: Exclude<Preview, null>): void {
    const set = (source: string, on: boolean) => {
      const key = `${which}:${source}`;
      this.previewing.delete(key);
      if (on) this.previewing.set(key, which);
      this.board.preview(this.activePreview());
    };
    btn.addEventListener("pointerenter", () => set("pointer", true));
    btn.addEventListener("pointerleave", () => set("pointer", false));
    btn.addEventListener("focus", () => set("focus", true));
    btn.addEventListener("blur", () => set("focus", false));
  }

  private activePreview(): Preview {
    return [...this.previewing.values()].pop() ?? null;
  }

  private brandMark(): SVGSVGElement {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "brand__mark");
    svg.setAttribute("aria-hidden", "true");
    const shape = "M4 19 L20 19 L11 5 Z";
    svg.innerHTML =
      `<path class="brand__fill" d="${shape}"/>` +
      '<path class="brand__arc" d="M4 19 L10.2 19 A6.2 6.2 0 0 0 6.77 13.46 Z"/>' +
      `<path class="brand__line" d="${shape}"/>`;
    return svg;
  }

  private renderCount(n: number): void {
    if (n !== this.shownCount) {
      this.shownCount = n;
      this.countValue.textContent = String(n);
      // Replay a small nudge on the number so the change is noticed.
      this.countValue.classList.remove("is-changing");
      void this.countValue.offsetWidth;
      this.countValue.classList.add("is-changing");
    }
    this.renderStatus();
  }

  /**
   * A hint that moves on with the learner (press a point, then drag one), then
   * the total that never changes as the angles do. While the keyboard is on a
   * point, the keys that work there.
   */
  private renderStatus(): void {
    const kbd = (text: string) => h("kbd", { class: "key", text });
    if (this.keyboardPoint) {
      this.status.replaceChildren(
        "Arrow keys move ",
        h("strong", { class: "status__sum", text: this.keyboardPoint }),
        ". ",
        kbd("["),
        " ",
        kbd("]"),
        " change point.",
      );
    } else if (this.movedOnce) {
      this.status.replaceChildren(
        "The angles add up to ",
        h("strong", { class: "status__sum", text: `${degrees(angleSum(this.shownCount))}°` }),
        ".",
      );
    } else {
      this.status.textContent = this.seenAngle
        ? "Drag a point to change its angle."
        : "Press a point to see its angle.";
    }
  }

  private renderControls(): void {
    const b = this.board;
    const n = b.count;
    this.setDisabled(this.addBtn, !b.canAdd());
    this.setDisabled(this.removeBtn, !b.canRemove());
    this.setDisabled(this.halveBtn, !b.canHalve());
    this.setDisabled(this.doubleBtn, !b.canDouble());
    this.setDisabled(this.resetBtn, b.isPristine);
    const candidate = n > MIN_POINTS ? b.removalCandidate() : null;
    this.removeHint.textContent = candidate
      ? `Removes point ${candidate}${b.selectedId === candidate ? ", the selected point" : ", the newest point"}.`
      : MIN_MESSAGE;
    const going = canHalveCount(n) ? b.halvingCandidates() : [];
    this.halveHint.textContent = going.length
      ? `Removes points ${listIds(going)}, leaving ${halvedCount(n)}.`
      : HALVE_MESSAGE;
    this.doubleHint.textContent = canDoubleCount(n)
      ? `Adds a point in the middle of every side, making ${n * 2}.`
      : doubleLimit(n);
    this.board.preview(this.activePreview());
  }

  private setDisabled(btn: HTMLButtonElement, disabled: boolean): void {
    // aria-disabled keeps the button focusable, so focus is never dropped.
    btn.setAttribute("aria-disabled", String(disabled));
  }

  // ------------------------------------------------------------ actions

  private onReset(): void {
    if (this.resetBtn.getAttribute("aria-disabled") === "true") {
      announce("This is already the starting triangle.");
      return;
    }
    this.board.reset();
  }

  private explainDisabled(btn: HTMLButtonElement): void {
    if (this.board.busy) return; // a transition is finishing; it re-enables shortly
    if (btn === this.addBtn) announce(MAX_MESSAGE);
    else if (btn === this.removeBtn) announce(MIN_MESSAGE);
    else if (btn === this.halveBtn) announce(HALVE_MESSAGE);
    else if (btn === this.doubleBtn) announce(doubleLimit(this.board.count));
  }

  // ------------------------------------------------------------ announcements

  private onBoardEvent(e: BoardEvent): void {
    const b = this.board;
    switch (e.kind) {
      case "moved": {
        const exact = b.isExact;
        const [self, ...neighbors] = b.neighborhood(e.id);
        if (!self) return;
        const rest = neighbors.map((c) => `${c.id}, ${spokenAngle(c.angle, exact)}`).join(". ");
        announce(`Point ${self.id}, ${spokenAngle(self.angle, exact)}. ${rest}.`);
        break;
      }
      case "blocked":
        announce(`Point ${e.id} can't move any further that way.`);
        break;
      case "selected":
        announce(e.id ? `Point ${e.id} selected. Remove point will remove it.` : "No point selected.");
        break;
      case "minimum":
        announce(MIN_MESSAGE);
        break;
      case "added":
      case "removed":
      case "doubled":
      case "halved":
      case "reset": {
        const n = b.count;
        const each = spokenAngle(angleSum(n) / n, true);
        const lead = e.kind === "reset" ? "Back to the starting triangle. " : "";
        announce(`${lead}${n} points. Each angle is ${each}, ${degrees(angleSum(n))} degrees in total.`);
        break;
      }
    }
  }

  private applyPreferences(prefs: Preferences): void {
    this.prefs = prefs;
    savePreferences(prefs);
    this.board.setReducedMotion(prefs.reducedMotion);
    document.documentElement.classList.toggle("reduced-motion", prefs.reducedMotion);
  }
}
