# Angle Drag

A single-screen geometry playground. It opens on a regular triangle with three
60° corners. Drag any corner and watch every angle change, while the total
stays the same. **Add point** turns the triangle into a square, and on up to ten
points; **Remove point** goes back the other way.

## Using it

- **Drag a point** with a mouse, finger or pen. The shape stays convex: a point
  stops just before it would flatten a corner or cross a side. A dashed tether
  shows where you are pulling when that happens.
- **Add point** splits the longest side and morphs to the regular shape with one
  more point. **Remove point** flattens the selected point (or the newest one)
  into its neighbors, then morphs to the regular shape with one fewer. Hover or
  focus Remove to see which point it will take.
- **Keyboard:** Tab to a point, use the arrow keys to move it (Shift for bigger
  steps), Enter to select it for Remove, Delete to remove it, Escape to deselect.
- Angles are marked the way a geometry book marks them: an arc in each corner,
  a square for a right angle, and a tick across each side when all sides are
  equal. Every angle is also listed beside or below the shape.
- Settings (top right) has **Reduced motion**, which follows your system setting
  until you change it. That is the only thing remembered between visits.

## Local dev

```sh
npm install
npm run dev      # local server
npm test         # geometry, motion, label and UI tests
npm run build    # type-check and build static files into dist/
```

`dist/` is plain HTML, CSS and JavaScript with no backend, so it can go on any
static host. `netlify.toml` publishes it on Netlify.

## How it fits together

```text
src/
  core/geometry.ts        angles, area, intersections, and the drag validity rules
  core/drag.ts            stepped, boundary-sliding moves that can't skip a rule
  core/regularPolygon.ts  regular targets, insertion and removal, reset plans
  core/morph.ts           polar-angle morph that keeps one continuous fill
  core/labels.ts          angle-label placement (inside, further in, outside)
  core/easing.ts          cubic Bézier easing
  core/format.ts          display rounding and spoken values
  ui/polygon.ts           the board: state, pointer and keyboard input, transitions
  ui/layers.ts            SVG layers: fill, angle marks, outline, labels, points
  ui/app.ts               count, status line, angle list, controls, announcements
```

Geometry is in fixed SVG viewBox units, so resizing the window never changes the
shape. The clearances (28px between neighbors, 8px from a corner to its
neighbors' line and between sides) are in screen pixels and converted at the
board's current scale.
