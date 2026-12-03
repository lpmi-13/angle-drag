import { announce } from "../announce";
import { formatAngle, spokenAngle } from "../core/format";
import { angleSum } from "../core/geometry";
import { MAX_POINTS, MIN_POINTS } from "../core/regularPolygon";
import { loadPreferences, savePreferences, type Preferences } from "../preferences";
import { h } from "./dom";
import { Menu } from "./menu";
import { PolygonBoard, type BoardEvent, type FrameInfo } from "./polygon";

const HELP_ID = "board-help";

interface AngleRow {
  li: HTMLLIElement;
  value: HTMLSpanElement;
}

/**
 * The one screen: the point count and a status line up top, the board in the
 * middle, every angle listed beside or below it, and the controls underneath.
 */
export class App {
  private root: HTMLElement;
  private prefs: Preferences;

  private board!: PolygonBoard;
  private countValue!: HTMLElement;
  private status!: HTMLElement;
  private angleList!: HTMLOListElement;
  private rows = new Map<string, AngleRow>();
  private addBtn!: HTMLButtonElement;
  private removeBtn!: HTMLButtonElement;
  private resetBtn!: HTMLButtonElement;
  private removeHint!: HTMLElement;
  private previewing = new Set<string>();
  private shownCount = 3;
  private movedOnce = false;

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
      onFrame: (info) => this.renderAngles(info),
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
    this.angleList = h("ol", { class: "angles", attrs: { "aria-label": "Interior angles" } });

    this.removeBtn = this.countButton("−", "Remove", () => this.board.remove());
    this.addBtn = this.countButton("+", "Add", () => this.board.add());
    this.resetBtn = h("button", {
      class: "btn btn--quiet",
      type: "button",
      text: "Reset to triangle",
      on: { click: () => this.onReset() },
    }) as HTMLButtonElement;
    this.removeHint = h("span", { class: "sr-only", attrs: { id: "remove-hint" } });
    this.removeBtn.setAttribute("aria-describedby", "remove-hint");
    for (const ev of ["pointerenter", "focus"] as const) {
      this.removeBtn.addEventListener(ev, () => this.setPreview(ev, true));
    }
    this.removeBtn.addEventListener("pointerleave", () => this.setPreview("pointerenter", false));
    this.removeBtn.addEventListener("blur", () => this.setPreview("focus", false));

    const screen = h("main", { class: "screen", attrs: { id: "main" } }, [
      h("header", { class: "top" }, [
        h("h1", { class: "brand" }, [this.brandMark(), h("span", { class: "brand__name", text: "Angle Drag" })]),
        h("p", { class: "count" }, [this.countValue, h("span", { class: "count__unit", text: " points" })]),
        this.status,
      ]),
      h("div", { class: "workspace" }, [
        h("div", { class: "stage" }, [this.board.el]),
        this.angleList,
        h("div", { class: "controls" }, [
          h("div", { class: "controls__count" }, [this.removeBtn, this.addBtn]),
          this.resetBtn,
          this.removeHint,
        ]),
      ]),
      h("p", {
        class: "sr-only",
        attrs: { id: HELP_ID },
        text:
          "Drag a point, or focus it and use the arrow keys, to move it. Hold Shift to move further. " +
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

  private countButton(icon: string, verb: string, action: () => void): HTMLButtonElement {
    const btn = h("button", { class: "btn btn--count", type: "button" }, [
      h("span", { class: "btn__icon", text: icon, attrs: { "aria-hidden": "true" } }),
      // "point" may be hidden on the narrowest screens, but is always in the name.
      h("span", {}, [verb, h("span", { class: "btn__noun", text: " point" })]),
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

  /** Before the first drag, a hint; after it, the total that never changes as angles do. */
  private renderStatus(): void {
    if (!this.movedOnce) {
      this.status.textContent = "Drag a point to change the angles.";
      return;
    }
    this.status.replaceChildren(
      "The angles add up to ",
      h("strong", { class: "status__sum", text: `${angleSum(this.shownCount)}°` }),
      ".",
    );
  }

  private renderAngles(info: FrameInfo): void {
    const seen = new Set<string>();
    info.vertices.forEach((v, i) => {
      seen.add(v.id);
      let row = this.rows.get(v.id);
      if (!row) {
        const value = h("span", { class: "angles__value" });
        const li = h("li", { class: "angles__item" }, [h("span", { class: "angles__id", text: v.id }), value]);
        row = { li, value };
        this.rows.set(v.id, row);
      }
      const text = formatAngle(info.angles[i]!, info.exact);
      if (row.value.textContent !== text) row.value.textContent = text;
      row.li.classList.toggle("is-linked", v.id === info.highlighted);
    });
    for (const [id, row] of this.rows) {
      if (!seen.has(id)) {
        row.li.remove();
        this.rows.delete(id);
      }
    }
    // Keep the list in the shape's order.
    const order = info.vertices.map((v) => v.id).join("");
    if (this.angleList.dataset.order !== order) {
      this.angleList.dataset.order = order;
      this.angleList.replaceChildren(...info.vertices.map((v) => this.rows.get(v.id)!.li));
    }
  }

  private renderControls(): void {
    const b = this.board;
    this.setDisabled(this.addBtn, !b.canAdd());
    this.setDisabled(this.removeBtn, !b.canRemove());
    this.setDisabled(this.resetBtn, b.isPristine);
    const candidate = b.count > MIN_POINTS ? b.removalCandidate() : null;
    this.removeHint.textContent = candidate
      ? `Removes point ${candidate}${b.selectedId === candidate ? ", the selected point" : ", the newest point"}.`
      : "A shape needs at least 3 points.";
    this.board.previewRemoval(this.previewing.size > 0);
  }

  private setDisabled(btn: HTMLButtonElement, disabled: boolean): void {
    // aria-disabled keeps the button focusable, so focus is never dropped.
    btn.setAttribute("aria-disabled", String(disabled));
  }

  private setPreview(source: string, on: boolean): void {
    if (on) this.previewing.add(source);
    else this.previewing.delete(source);
    this.board.previewRemoval(this.previewing.size > 0);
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
    if (btn === this.addBtn) announce(`The shape can have at most ${MAX_POINTS} points.`);
    else announce(`A shape needs at least ${MIN_POINTS} points.`);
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
        announce(`A shape needs at least ${MIN_POINTS} points.`);
        break;
      case "added":
      case "removed":
      case "reset": {
        const n = b.count;
        const each = spokenAngle(angleSum(n) / n, true);
        const lead = e.kind === "reset" ? "Back to the starting triangle. " : "";
        announce(`${lead}${n} points. Each angle is ${each}, ${angleSum(n)} degrees in total.`);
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
