// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "./app";

/** Runs the app with motion reduced, so every transition completes at once. */
function mount(): HTMLElement {
  localStorage.setItem("angledrag.prefs.v1", JSON.stringify({ reducedMotion: true }));
  document.body.innerHTML = `
    <div id="app"></div>
    <div id="live-polite" aria-live="polite"></div>
    <div id="live-assertive" aria-live="assertive"></div>`;
  const root = document.getElementById("app")!;
  new App(root).start();
  return root;
}

/** Lets the next animation frame draw (and announcements land). */
const tick = () => new Promise((r) => setTimeout(r, 40));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const count = () => document.querySelector(".count")!.textContent;
const status = () => document.querySelector(".status")!.textContent;
const handles = () => [...document.querySelectorAll<SVGGElement>(".handle")];
const ids = () => handles().map((h) => h.getAttribute("data-id")).join("");
const handle = (id: string) => document.querySelector<SVGGElement>(`.handle[data-id="${id}"]`)!;
/** Every point's angle, read from its accessible name. */
const angles = () =>
  handles().map((h) => parseFloat(/interior angle ([\d.]+) degrees/.exec(h.getAttribute("aria-label") ?? "")![1]!));
const readout = () => {
  const g = document.querySelector(".readout")!;
  return g.classList.contains("is-shown")
    ? `${g.querySelector(".readout__name")!.textContent} ${g.querySelector(".readout__value")!.textContent}`
    : null;
};
const button = (name: RegExp) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => name.test(b.textContent ?? ""))!;
const live = () => document.getElementById("live-polite")!.textContent;
const key = (el: Element, k: string, opts: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...opts }));
const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);

describe("Angle Drag", () => {
  beforeEach(() => {
    mount();
  });
  afterEach(() => {
    localStorage.clear();
  });

  it("opens on an upright triangle: 3 points, three 60° corners, a hint, no angle on show", async () => {
    expect(count()).toBe("3 points");
    expect(status()).toBe("Press a point to see its angle.");
    expect(ids()).toBe("ABC");
    expect(angles()).toEqual([60, 60, 60]);
    expect(handle("A").getAttribute("aria-label")).toBe("Point A, interior angle 60 degrees");
    await tick();
    expect(readout()).toBeNull();
    expect(button(/Remove/).getAttribute("aria-disabled")).toBe("true");
    expect(button(/Reset/).getAttribute("aria-disabled")).toBe("true");
  });

  it("shows a point's angle when the keyboard reaches it, then the next hint", async () => {
    handle("A").focus();
    await tick();
    expect(readout()).toBe("A 60°");
    expect(status()).toBe("Arrow keys move A. [ ] change point.");
    handle("A").blur();
    await tick();
    expect(status()).toBe("Drag a point to change its angle.");
  });

  it("puts the angle away about three seconds after it was shown", async () => {
    const a = handle("A");
    a.focus();
    key(a, "ArrowLeft");
    await tick();
    expect(readout()).toMatch(/^A \d+\.\d°$/);
    await wait(2600);
    expect(readout()).not.toBeNull();
    await wait(600);
    expect(readout()).toBeNull();
  }, 6000);

  it("makes the shape one Tab stop, with [ and ] going round its points", async () => {
    button(/Add/).click();
    const tabbable = () => handles().filter((h) => h.getAttribute("tabindex") === "0");
    expect(tabbable()).toHaveLength(1);
    const a = handle("A");
    a.focus();
    key(a, "]");
    expect(document.activeElement?.getAttribute("data-id")).toBe("B");
    expect(tabbable().map((h) => h.getAttribute("data-id"))).toEqual(["B"]);
    key(handle("B"), "[");
    key(handle("A"), "[");
    expect(document.activeElement?.getAttribute("data-id")).toBe("D");
    await tick();
    expect(readout()).toBe("D 90°");
    expect(status()).toBe("Arrow keys move D. [ ] change point.");
  });

  it("turns the triangle into a square and back", async () => {
    button(/Add/).click();
    expect(count()).toBe("4 points");
    expect(angles()).toEqual([90, 90, 90, 90]);
    await tick();
    expect(live()).toBe("4 points. Each angle is 90 degrees, 360 degrees in total.");

    handle("B").focus();
    await tick();
    expect(document.querySelector(".arc.is-right.is-shown")).not.toBeNull();

    button(/Remove/).click();
    expect(count()).toBe("3 points");
    expect(angles()).toEqual([60, 60, 60]);
    expect(ids()).toBe("ABC");
  });

  it("keeps between 3 and 100 points", async () => {
    for (let i = 0; i < 97; i++) button(/Add/).click();
    expect(count()).toBe("100 points");
    expect(handles()).toHaveLength(100);
    expect(angles().every((a) => a === 176.4)).toBe(true);
    expect(handles()[99]!.getAttribute("data-id")).toBe("V₃");
    expect(button(/Add/).getAttribute("aria-disabled")).toBe("true");
    await tick();
    expect(live()).toBe("100 points. Each angle is 176.4 degrees, 17,640 degrees in total.");
    button(/Add/).click();
    await tick();
    expect(live()).toBe("The shape can have at most 100 points.");
    for (let i = 0; i < 97; i++) button(/Remove/).click();
    expect(count()).toBe("3 points");
    expect(button(/Remove/).getAttribute("aria-disabled")).toBe("true");
  });

  it("moves a point with the arrow keys, updating its angle and its neighbors'", async () => {
    const a = handle("A");
    a.focus();
    for (let i = 0; i < 6; i++) key(a, "ArrowDown", { shiftKey: true });
    await tick();
    expect(readout()).toMatch(/^A \d+\.\d°$/);
    expect(readout()).not.toBe("A 60.0°");
    // The hint gives way to the total that never changes (once the keyboard moves on).
    a.blur();
    await tick();
    expect(status()).toBe("The angles add up to 180°.");
    expect(button(/Reset/).getAttribute("aria-disabled")).toBe("false");
    await wait(760);
    expect(sum(angles())).toBeCloseTo(180, 0);
    expect(angles()[0]).toBeGreaterThan(60);
    expect(live()).toMatch(/^Point A, \d+\.\d degrees\. C, \d+\.\d degrees\. B, \d+\.\d degrees\.$/);
  });

  it("lets a corner dent inward, but never lets the keyboard push it through a side", async () => {
    // A square's top-right corner, pushed in along the diagonal: it dents past 180°.
    button(/Add/).click();
    const a = handle("A");
    a.focus();
    for (let i = 0; i < 40; i++) {
      key(a, "ArrowDown", { shiftKey: true });
      key(a, "ArrowLeft", { shiftKey: true });
    }
    await wait(760);
    const dented = angles();
    expect(Math.max(...dented)).toBeGreaterThan(180);
    expect(sum(dented)).toBeCloseTo(360, 0);

    // A triangle can't dent: its corner stops short of the far side.
    button(/Reset/).click();
    const top = handle("A");
    top.focus();
    for (let i = 0; i < 200; i++) key(top, "ArrowDown", { shiftKey: true });
    await wait(760);
    expect(angles()[0]).toBeLessThan(180);
    expect(sum(angles())).toBeCloseTo(180, 0);
    expect(live()).toMatch(/^Point A, /);
  });

  it("removes the selected point, otherwise the newest", async () => {
    button(/Add/).click();
    button(/Add/).click();
    expect(ids()).toBe("ABCDE");
    button(/Remove/).click();
    expect(ids()).toBe("ABCD");

    key(handle("B"), "Enter");
    await tick();
    expect(handle("B").getAttribute("aria-pressed")).toBe("true");
    expect(document.getElementById("remove-hint")!.textContent).toBe("Removes point B, the selected point.");
    button(/Remove/).click();
    expect(ids()).toBe("ACD");
  });

  it("removes a focused point with Delete and moves focus to its neighbor", () => {
    button(/Add/).click();
    const b = handle("B");
    b.focus();
    key(b, "Delete");
    expect(count()).toBe("3 points");
    expect(document.activeElement?.getAttribute("data-id")).toBe("C");
    expect(handle("C").getAttribute("tabindex")).toBe("0");
  });

  it("resets to the starting triangle from any shape", async () => {
    button(/Add/).click();
    button(/Add/).click();
    key(handle("C"), "ArrowLeft", { shiftKey: true });
    await tick();
    expect(button(/Reset/).getAttribute("aria-disabled")).toBe("false");
    button(/Reset/).click();
    expect(count()).toBe("3 points");
    expect(ids()).toBe("ABC");
    expect(angles()).toEqual([60, 60, 60]);
    expect(button(/Reset/).getAttribute("aria-disabled")).toBe("true");
    await tick();
    expect(readout()).toBeNull();
    expect(live()).toBe("Back to the starting triangle. 3 points. Each angle is 60 degrees, 180 degrees in total.");
  });

  it("doubles the triangle into a hexagon and halves it back", async () => {
    expect(button(/Halve/).getAttribute("aria-disabled")).toBe("true");
    expect(button(/Double/).getAttribute("aria-disabled")).toBe("false");
    expect(document.getElementById("double-hint")!.textContent).toBe(
      "Adds a point in the middle of every side, making 6.",
    );
    button(/Double/).click();
    expect(count()).toBe("6 points");
    expect(ids()).toBe("ADBECF");
    expect(angles()).toEqual([120, 120, 120, 120, 120, 120]);
    expect(button(/Halve/).getAttribute("aria-disabled")).toBe("false");
    expect(document.getElementById("halve-hint")!.textContent).toBe("Removes points D, E and F, leaving 3.");
    await tick();
    expect(live()).toBe("6 points. Each angle is 120 degrees, 720 degrees in total.");

    button(/Halve/).click();
    expect(count()).toBe("3 points");
    expect(ids()).toBe("ABC");
    expect(angles()).toEqual([60, 60, 60]);
  });

  it("offers Double up to 50 points and Halve from 6, and says why otherwise", async () => {
    const offered = (re: RegExp) => button(re).getAttribute("aria-disabled") === "false";
    const seen: [number, boolean, boolean][] = [];
    for (;;) {
      const n = handles().length;
      seen.push([n, offered(/Double/), offered(/Halve/)]);
      if (!offered(/Double/)) break;
      button(/Double/).click();
    }
    expect(seen).toEqual([
      [3, true, false],
      [6, true, true],
      [12, true, true],
      [24, true, true],
      [48, true, true],
      [96, false, true],
    ]);
    button(/Double/).click();
    expect(count()).toBe("96 points");
    await tick();
    expect(live()).toBe("Doubling 96 points would make 192, and the shape can have at most 100.");
    button(/Halve/).click();
    expect(count()).toBe("48 points");
    button(/Add/).click();
    button(/Add/).click();
    expect(offered(/Double/)).toBe(true);
    button(/Double/).click();
    expect(count()).toBe("100 points");

    for (const n of [50, 25, 13, 7, 4]) {
      button(/Halve/).click();
      expect(count()).toBe(`${n} points`);
    }
    button(/Halve/).click();
    expect(count()).toBe("4 points");
    await tick();
    expect(live()).toBe("Halve needs at least 6 points.");
  });

  it("halves from the selected point, and keeps the larger half of an odd count", async () => {
    button(/Double/).click();
    key(handle("A"), "Enter");
    await tick();
    expect(document.getElementById("halve-hint")!.textContent).toBe("Removes points A, B and C, leaving 3.");
    button(/Halve/).click();
    expect(ids()).toBe("DEF");
    expect(document.querySelector('.handle[aria-pressed="true"]')).toBeNull();

    for (let i = 0; i < 4; i++) button(/Add/).click();
    expect(count()).toBe("7 points");
    button(/Halve/).click();
    expect(count()).toBe("4 points");
    expect(angles()).toEqual([90, 90, 90, 90]);
  });

  it("totals a hundred points' angles with a thousands separator", async () => {
    for (let i = 0; i < 97; i++) button(/Add/).click();
    const a = handle("A");
    a.focus();
    key(a, "ArrowUp");
    a.blur();
    await tick();
    expect(status()).toBe("The angles add up to 17,640°.");
  });

  it("names every point and control for assistive technology", () => {
    for (const h of handles()) {
      expect(h.getAttribute("role")).toBe("button");
      expect(h.getAttribute("aria-label")).toMatch(/^Point [A-C], interior angle 60 degrees$/);
    }
    expect(document.querySelector(".readout")!.getAttribute("aria-hidden")).toBe("true");
    expect(button(/Add/).textContent).toBe("+Add point");
    expect(button(/Double/).textContent).toBe("×2Double points");
    expect(button(/Halve/).getAttribute("aria-describedby")).toBe("halve-hint");
    expect(document.querySelector(".board__svg")!.getAttribute("aria-label")).toBe("Shape with 3 points");
    expect(document.getElementById("board-help")!.textContent).toMatch(/Press \] for the next point/);
  });
});
