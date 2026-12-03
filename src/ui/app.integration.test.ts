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
const count = () => document.querySelector(".count")!.textContent;
const status = () => document.querySelector(".status")!.textContent;
const chips = () => [...document.querySelectorAll(".chip__text")].map((t) => t.textContent);
const listed = () => [...document.querySelectorAll(".angles__item")].map((li) => li.textContent);
const handles = () => [...document.querySelectorAll<SVGGElement>(".handle")];
const handle = (id: string) => document.querySelector<SVGGElement>(`.handle[data-id="${id}"]`)!;
const button = (name: RegExp) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => name.test(b.textContent ?? ""))!;
const live = () => document.getElementById("live-polite")!.textContent;
const key = (el: Element, k: string, opts: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...opts }));

describe("Angle Drag", () => {
  beforeEach(() => {
    mount();
  });
  afterEach(() => {
    localStorage.clear();
  });

  it("opens on an upright triangle: 3 points, three 60° corners, a hint", () => {
    expect(count()).toBe("3 points");
    expect(status()).toBe("Drag a point to change the angles.");
    expect(handles().map((h) => h.getAttribute("data-id"))).toEqual(["A", "B", "C"]);
    expect(chips()).toEqual(["60°", "60°", "60°"]);
    expect(listed()).toEqual(["A60°", "B60°", "C60°"]);
    expect(handle("A").getAttribute("aria-label")).toBe("Point A, interior angle 60 degrees");
    expect(button(/Remove/).getAttribute("aria-disabled")).toBe("true");
    expect(button(/Reset/).getAttribute("aria-disabled")).toBe("true");
  });

  it("turns the triangle into a square and back", async () => {
    button(/Add/).click();
    expect(count()).toBe("4 points");
    expect(chips()).toEqual(["90°", "90°", "90°", "90°"]);
    expect(document.querySelectorAll(".arc.is-right")).toHaveLength(4);
    await tick();
    expect(live()).toBe("4 points. Each angle is 90 degrees, 360 degrees in total.");

    button(/Remove/).click();
    expect(count()).toBe("3 points");
    expect(chips()).toEqual(["60°", "60°", "60°"]);
    expect(handles().map((h) => h.getAttribute("data-id"))).toEqual(["A", "B", "C"]);
  });

  it("keeps between 3 and 10 points", async () => {
    for (let i = 0; i < 9; i++) button(/Add/).click();
    expect(count()).toBe("10 points");
    expect(chips().every((c) => c === "144°")).toBe(true);
    expect(button(/Add/).getAttribute("aria-disabled")).toBe("true");
    await tick();
    expect(live()).toBe("The shape can have at most 10 points.");
    for (let i = 0; i < 9; i++) button(/Remove/).click();
    expect(count()).toBe("3 points");
    expect(button(/Remove/).getAttribute("aria-disabled")).toBe("true");
  });

  it("moves a point with the arrow keys, updating its angle and its neighbors'", async () => {
    const a = handle("A");
    a.focus();
    for (let i = 0; i < 6; i++) key(a, "ArrowDown", { shiftKey: true });
    await tick();
    const values = listed();
    expect(values[0]).toMatch(/^A\d+\.\d°$/);
    expect(values[0]).not.toBe("A60.0°");
    const sum = [...document.querySelectorAll(".angles__value")].reduce((s, el) => s + parseFloat(el.textContent!), 0);
    expect(sum).toBeCloseTo(180, 0);
    // The hint gives way to the total that never changes.
    expect(status()).toBe("The angles add up to 180°.");
    expect(button(/Reset/).getAttribute("aria-disabled")).toBe("false");
    await new Promise((r) => setTimeout(r, 760));
    expect(live()).toMatch(/^Point A, \d+\.\d degrees\. C, \d+\.\d degrees\. B, \d+\.\d degrees\.$/);
  });

  it("never lets the keyboard push a point through the opposite side", async () => {
    const a = handle("A");
    for (let i = 0; i < 200; i++) key(a, "ArrowDown", { shiftKey: true });
    await tick();
    const angles = [...document.querySelectorAll(".angles__value")].map((el) => parseFloat(el.textContent!));
    expect(angles[0]).toBeLessThan(180);
    expect(angles.reduce((s, v) => s + v, 0)).toBeCloseTo(180, 0);
    await tick();
    expect(live()).toBe("Point A can't move any further that way.");
  });

  it("removes the selected point, otherwise the newest", async () => {
    button(/Add/).click();
    button(/Add/).click();
    expect(handles().map((h) => h.getAttribute("data-id")).join("")).toBe("ABCDE");
    button(/Remove/).click();
    expect(handles().map((h) => h.getAttribute("data-id")).join("")).toBe("ABCD");

    key(handle("B"), "Enter");
    await tick();
    expect(handle("B").getAttribute("aria-pressed")).toBe("true");
    expect(document.getElementById("remove-hint")!.textContent).toBe("Removes point B, the selected point.");
    button(/Remove/).click();
    expect(handles().map((h) => h.getAttribute("data-id")).join("")).toBe("ACD");
  });

  it("removes a focused point with Delete and moves focus to its neighbor", () => {
    button(/Add/).click();
    const b = handle("B");
    b.focus();
    key(b, "Delete");
    expect(count()).toBe("3 points");
    expect(document.activeElement?.getAttribute("data-id")).toBe("C");
  });

  it("resets to the starting triangle from any shape", async () => {
    button(/Add/).click();
    button(/Add/).click();
    key(handle("C"), "ArrowLeft", { shiftKey: true });
    await tick();
    expect(button(/Reset/).getAttribute("aria-disabled")).toBe("false");
    button(/Reset/).click();
    expect(count()).toBe("3 points");
    expect(handles().map((h) => h.getAttribute("data-id"))).toEqual(["A", "B", "C"]);
    expect(chips()).toEqual(["60°", "60°", "60°"]);
    expect(button(/Reset/).getAttribute("aria-disabled")).toBe("true");
    await tick();
    expect(live()).toBe("Back to the starting triangle. 3 points. Each angle is 60 degrees, 180 degrees in total.");
  });

  it("names every point and control for assistive technology", () => {
    for (const h of handles()) {
      expect(h.getAttribute("tabindex")).toBe("0");
      expect(h.getAttribute("role")).toBe("button");
      expect(h.getAttribute("aria-label")).toMatch(/^Point [A-C], interior angle 60 degrees$/);
    }
    expect(button(/Add/).textContent).toBe("+Add point");
    expect(document.querySelector(".board__svg")!.getAttribute("aria-label")).toBe("Shape with 3 points");
  });
});
