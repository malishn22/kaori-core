import type { CanvasElement, Point, StrokeElement } from './types.js';
import { isBoundText, isStrokeElement } from './types.js';
import { routedPointsOf } from './routing.js';
import { toLocalPoint, worldBoundsOf } from './transform.js';

export type Bounds = { x: number; y: number; w: number; h: number };

export function normalizeRect(a: Point, b: Point): Bounds {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

export function boundsOf(el: CanvasElement): Bounds {
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}

export function boundsOfMany(elements: CanvasElement[]): Bounds | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + el.w);
    maxY = Math.max(maxY, el.y + el.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

// Re-anchors a stroke so its points stay local to x/y with a zero-based origin, and
// refreshes w/h. Called once at the end of a create-drag, never per pointer move —
// shifting every point on each move would make a long stroke quadratic.
export function recomputeStrokeBounds<T extends StrokeElement>(el: T): T {
  const pts = el.points;
  if (pts.length < 2) return el;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    minX = Math.min(minX, pts[i]);
    maxX = Math.max(maxX, pts[i]);
    minY = Math.min(minY, pts[i + 1]);
    maxY = Math.max(maxY, pts[i + 1]);
  }
  const shifted = new Array<number>(pts.length);
  for (let i = 0; i < pts.length; i += 2) {
    shifted[i] = pts[i] - minX;
    shifted[i + 1] = pts[i + 1] - minY;
  }
  return {
    ...el,
    x: el.x + minX,
    y: el.y + minY,
    w: maxX - minX,
    h: maxY - minY,
    points: shifted,
  };
}

// Collapses a mid-drag element with negative extents (dragged up and/or left) into a
// normalized one. Strokes go through recomputeStrokeBounds instead — their extents come
// from the points, not from the drag rectangle.
export function normalizeElement(el: CanvasElement): CanvasElement {
  if (isStrokeElement(el)) return recomputeStrokeBounds(el);
  if (el.w >= 0 && el.h >= 0) return el;
  return {
    ...el,
    x: el.w < 0 ? el.x + el.w : el.x,
    y: el.h < 0 ? el.y + el.h : el.y,
    w: Math.abs(el.w),
    h: Math.abs(el.h),
  };
}

export function translate<T extends CanvasElement>(el: T, dx: number, dy: number): T {
  return { ...el, x: el.x + dx, y: el.y + dy, updatedAt: Date.now() };
}

function pointInBounds(b: Bounds, p: Point, tol: number): boolean {
  return (
    p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol
  );
}

function distanceToSegment(p: Point, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  // Degenerate segment (a repeated point) — fall through to a plain point distance
  // rather than dividing by zero.
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(p.x - cx, p.y - cy);
}

function distanceToPolyline(el: StrokeElement, p: Point): number {
  // Routed, not stored: clicking an elbow arrow has to follow the visible corner rather
  // than the straight line between its endpoints.
  const pts = routedPointsOf(el);
  if (pts.length < 4) {
    return pts.length === 2 ? Math.hypot(p.x - (el.x + pts[0]), p.y - (el.y + pts[1])) : Infinity;
  }
  let best = Infinity;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    best = Math.min(
      best,
      distanceToSegment(p, el.x + pts[i], el.y + pts[i + 1], el.x + pts[i + 2], el.y + pts[i + 3]),
    );
  }
  return best;
}

// `tol` is in scene units and should already account for zoom — the caller divides its
// screen-space grab radius by viewport.zoom, so a thin line stays grabbable when zoomed out.
export function hitTest(el: CanvasElement, p: Point, tol: number): boolean {
  // Rotation is undone once, here, by moving the test point into the element's own frame.
  // Everything below can then keep reasoning about an axis-aligned box — the alternative
  // is teaching every shape's test about angles.
  if (el.angle) return hitTestLocal(el, toLocalPoint(el, p), tol);
  return hitTestLocal(el, p, tol);
}

function hitTestLocal(el: CanvasElement, p: Point, tol: number): boolean {
  const grab = tol + el.strokeWidth / 2;

  if (isStrokeElement(el)) {
    // Cheap AABB reject before the per-segment scan.
    if (!pointInBounds(boundsOf(el), p, grab)) return false;
    return distanceToPolyline(el, p) <= grab;
  }

  if (el.kind === 'text' || el.kind === 'image') {
    // Solid to the pointer across the whole box. Both paint their entire area, so the
    // unfilled-shape rule below — where only the border responds, letting clicks pass
    // through to whatever is behind — would make them nearly ungrabbable. Images carry
    // `fill: null` (they have no fill of their own), so without this branch they fall
    // through to the rect case and become click-through in the middle.
    return pointInBounds(boundsOf(el), p, tol);
  }

  // A frame is the one thing whose interior stays click-through. It's a region drawn
  // *around* other work, so a click inside it has to reach that work — you grab a frame
  // by its border or its name.
  if (el.kind === 'frame') {
    if (!pointInBounds(boundsOf(el), p, grab)) return false;
    const insideX = p.x > el.x + grab && p.x < el.x + el.w - grab;
    const insideY = p.y > el.y + grab && p.y < el.y + el.h - grab;
    return !(insideX && insideY);
  }

  if (el.kind === 'ellipse') {
    const rx = el.w / 2;
    const ry = el.h / 2;
    if (rx <= 0 || ry <= 0) return pointInBounds(boundsOf(el), p, grab);
    const nx = (p.x - (el.x + rx)) / rx;
    const ny = (p.y - (el.y + ry)) / ry;
    // Solid regardless of fill. An unfilled shape used to be grabbable only on its ring,
    // so you could click "through" it — but a shape you can see and can't click reads as
    // broken far more often than the pass-through is useful.
    return nx * nx + ny * ny <= 1 + grab / Math.min(rx, ry);
  }

  // rect — likewise solid whether or not it carries a fill.
  return pointInBounds(boundsOf(el), p, grab);
}

// Topmost = last in the array, since array order is z-order.
//
// Text bound to a shape never selects itself — it resolves to its container. A label is
// part of the shape, not a separate object, and hitting it directly would make a labelled
// box unselectable since the text sits on top of it. Resolving (rather than skipping)
// matters for an unfilled shape, whose interior is deliberately click-through: skipping
// would mean clicking straight through visible text and selecting nothing at all.
export function hitTestTopmost(
  elements: CanvasElement[],
  p: Point,
  tol: number,
): CanvasElement | null {
  for (let i = elements.length - 1; i >= 0; i -= 1) {
    const el = elements[i];
    if (!isBoundText(el)) {
      if (hitTest(el, p, tol)) return el;
      continue;
    }
    // A label carries no angle of its own — it's drawn inside its container's rotation —
    // so the test point has to be moved into the *container's* frame, not the label's.
    const container = elements.find((c) => c.id === el.containerId);
    if (!container) continue;
    const local = container.angle ? toLocalPoint(container, p) : p;
    if (hitTest(el, local, tol)) return container;
  }
  return null;
}

// Anything the box overlaps at all. Not used for selection — see elementsEnclosedBy —
// but the right test for viewport culling, where a partly-visible element still has to
// be drawn.
export function elementsInBox(elements: CanvasElement[], box: Bounds): CanvasElement[] {
  return elements.filter((el) => {
    // World bounds, so a rotated element is measured where it's actually drawn rather
    // than where its unrotated box would sit.
    const b = worldBoundsOf(el);
    return (
      b.x + b.w >= box.x && b.x <= box.x + box.w && b.y + b.h >= box.y && b.y <= box.y + box.h
    );
  });
}

// Only elements the box *completely* contains. This is what selection uses: a band that
// grabbed everything it merely clipped would sweep up a long line or a wide text block
// you only crossed the edge of, and picking those back off is worse than having to
// enclose deliberately in the first place.
export function elementsEnclosedBy(elements: CanvasElement[], box: Bounds): CanvasElement[] {
  return elements.filter((el) => {
    const b = worldBoundsOf(el);
    return (
      b.x >= box.x &&
      b.y >= box.y &&
      b.x + b.w <= box.x + box.w &&
      b.y + b.h <= box.y + box.h
    );
  });
}
