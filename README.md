# Angle Drag

A single-screen geometry playground. It opens on a regular triangle with three
60° corners. Press a point to see its angle, and drag it to watch that angle and
its neighbors' change while the total stays the same. **Add point** turns the
triangle into a square, and on up to a hundred points; **Remove point** goes back
the other way.

## Using it

- **Press a point** to see its angle: the value, large, just outside the corner,
  with an arc in the corner (a square for a right angle). It stays while you
  drag and fades about three seconds after you let go. Under a finger it sits
  above the point, clear of your hand. Only one angle shows at a time, so it
  stays legible at any number of points.
- **Drag a point** with a mouse, finger or pen. A point can be pushed inward
  past flat, making a dent with an angle over 180°, but sides never touch or
  cross: a point stops just short of that, and a dashed tether shows where you
  are pulling. A triangle can't dent, so its corners stop short of flat.
- **Add point** splits the longest side and morphs to the regular shape with one
  more point. **Remove point** flattens the selected point (or the newest one)
  into its neighbors, then morphs to the regular shape with one fewer. Hover or
  focus Remove to see which point it will take.
- **Double points** (up to 50 points) puts a new point in the middle of every
  side and morphs to the regular shape with twice as many. **Halve points**
  (from 6 points) folds every other corner flat and leaves the larger half: the
  selected point goes with them, otherwise the newest. From a regular shape the
  corners that stay don't move, so a triangle doubles into a hexagon round its
  own corners and halves straight back.
- Every change of count is animated with the same eased curve,
  `cubic-bezier(0.65, 0, 0.35, 1)`. From a dented shape, the points move round a
  spot they can all be seen from; if a dent leaves no such spot, each point goes
  straight to its place.
- Points are named A to Z, then A₁ to Z₁, and so on to V₃ at a hundred. The
  handles shrink as points crowd together, and drop their letters when there is
  no room; the angle readout always gives the name. A tick across each side marks
  a regular shape while the sides are long enough to carry one.
- **Keyboard:** the shape is one Tab stop. Arrow keys move the point (Shift for
  bigger steps), `]` and `[` go to the next and previous point, Enter selects it
  for Remove, Delete removes it, Escape deselects and puts the angle away. The
  status line shows these keys while a point has focus. Screen readers hear each
  point's angle in its name, and a summary once a move settles.
- Settings (top right) has **Reduced motion**, which follows your system setting
  until you change it. That is the only thing remembered between visits.

## Local dev

```sh
npm install
npm run dev      # local server
npm test         # geometry, dragging, doubling and halving, motion, readout and UI tests
npm run build    # type-check and build static files into dist/
```

`dist/` is plain HTML, CSS and JavaScript with no backend, so it can go on any
static host. `netlify.toml` publishes it on Netlify.

## How it fits together

```text
src/
  core/geometry.ts        angles, area, intersections, and the drag validity rules
  core/drag.ts            stepped, boundary-sliding moves that can't skip a rule
  core/regularPolygon.ts  regular targets, add/remove, double/halve, reset plans
  core/morph.ts           polar-angle morph round a point that sees the whole shape
  core/readout.ts         where the angle readout goes
  core/easing.ts          cubic Bézier easing
  core/format.ts          display rounding and spoken values
  ui/polygon.ts           the board: state, pointer and keyboard input, transitions
  ui/layers.ts            SVG layers: fill, angle mark, outline, points, readout
  ui/app.ts               count, status line, controls, announcements
```

Geometry is in fixed SVG viewBox units, so resizing the window never changes the
shape. The clearances (28px between neighbors, 8px between sides) are in screen
pixels and converted at the board's current scale. Past about ten points they
shrink with the regular shape's own spacing, so a hundred points still fit and
still move. Each step of a drag checks only the sides that touch the moving
point, which keeps a hundred-point drag to about a millisecond a move.
