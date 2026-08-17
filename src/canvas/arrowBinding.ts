import type { ArrowElement, CanvasElement, ContainerElement, Point } from './types.js';
import { isContainer } from './types.js';
import { centerOf, rotatePoint, toLocalPoint } from './transform.js';
import { recomputeStrokeBounds } from './geometry.js';

// Arrows attached to shapes. The arrow stores only *which* shape each end is bound to;
// the endpoint itself is derived from that shape's live geometry every time the scene
// changes. Deriving rather than storing is what makes an attachment impossible to break:
// move, resize, or rotate the shape and the arrow has already followed, with no update
// path that could be missed.

// How far short of the shape's border an arrow stops. Enough to read as "pointing at"
// rather than "touching", and scaled by stroke width so a thick arrow doesn't close it up.
export function bindingGap(arrow: ArrowElement): number {
  return 6 + arrow.strokeWidth;
}

// How close an endpoint must come to a shape for it to attach, in screen pixels. Generous
// on purpose — this is a snapping affordance, so it should catch a near miss.
export const BIND_DISTANCE_PX = 24;

// Anything nearer the center than this — as a fraction of the shape's half-extents — is
// treated as "just connect these", leaving the attachment free to chase the other end.
// Drop further out and you've picked a side, and it stays picked.
const CENTER_DEADZONE = 0.35;

// Where on the shape an end dropped at `point` should attach: a local-frame direction, or
// null for auto-aim. This is the whole of the "choose your own attachment" behavior — the
// direction is simply remembered from where you let go.
export function bindingDirFor(
  shape: ContainerElement,
  point: Point,
): { x: number; y: number } | null {
  const center = centerOf(shape);
  const local = toLocalPoint(shape, point);
  const dx = local.x - center.x;
  const dy = local.y - center.y;
  const halfW = Math.max(shape.w / 2, 0.001);
  const halfH = Math.max(shape.h / 2, 0.001);
  // Normalized against the half-extents so the deadzone is a consistent fraction of the
  // shape rather than a fixed distance that would swallow a small shape whole.
  if (Math.hypot(dx / halfW, dy / halfH) < CENTER_DEADZONE) return null;
  const len = Math.hypot(dx, dy);
  return len === 0 ? null : { x: dx / len, y: dy / len };
}

// The point on a shape's border along the direction of `from`, pushed out by `gap`.
export function edgePointToward(shape: ContainerElement, from: Point, gap: number): Point {
  const center = centerOf(shape);
  const local = toLocalPoint(shape, from);
  return edgePointAlong(shape, local.x - center.x, local.y - center.y, gap);
}

// The border point along a local-frame direction. Computed in the shape's own frame so
// rotation costs nothing extra: intersect an axis-aligned box or ellipse, rotate back.
export function edgePointAlong(
  shape: ContainerElement,
  dx: number,
  dy: number,
  gap: number,
): Point {
  const center = centerOf(shape);
  if (dx === 0 && dy === 0) return center;

  const halfW = Math.max(shape.w / 2, 0.001);
  const halfH = Math.max(shape.h / 2, 0.001);

  let t: number;
  if (shape.kind === 'ellipse') {
    t = 1 / Math.hypot(dx / halfW, dy / halfH);
  } else {
    // Rectangle: the border is hit on whichever axis runs out first.
    t = Math.min(halfW / Math.abs(dx || 1e-9), halfH / Math.abs(dy || 1e-9));
  }

  const len = Math.hypot(dx, dy);
  const withGap = t + gap / len;
  const edgeLocal = { x: center.x + dx * withGap, y: center.y + dy * withGap };
  return rotatePoint(edgeLocal, center, shape.angle ?? 0);
}

// The shape an arrow endpoint would attach to, or null. Skips the arrow itself so it
// can't bind to something it's part of.
export function bindableAt(
  elements: CanvasElement[],
  point: Point,
  tolerance: number,
  excludeId?: string,
): ContainerElement | null {
  // Topmost first, matching what the pointer visually lands on.
  for (let i = elements.length - 1; i >= 0; i -= 1) {
    const el = elements[i];
    if (!isContainer(el) || el.id === excludeId) continue;
    const local = toLocalPoint(el, point);
    if (
      local.x >= el.x - tolerance &&
      local.x <= el.x + el.w + tolerance &&
      local.y >= el.y - tolerance &&
      local.y <= el.y + el.h + tolerance
    ) {
      return el;
    }
  }
  return null;
}

function shapeFor(elements: CanvasElement[], id: string | undefined): ContainerElement | null {
  if (!id) return null;
  const found = elements.find((el) => el.id === id);
  return found && isContainer(found) ? found : null;
}

// A pinned side wins; otherwise the attachment chases the other end. One place so the
// live preview during a drag and the committed result can't disagree.
export function anchorOn(
  shape: ContainerElement,
  dir: { x: number; y: number } | null | undefined,
  ref: Point,
  gap: number,
): Point {
  return dir ? edgePointAlong(shape, dir.x, dir.y, gap) : edgePointToward(shape, ref, gap);
}

function endpointsOf(arrow: ArrowElement): { start: Point; end: Point } {
  const pts = arrow.points;
  return {
    start: { x: arrow.x + pts[0], y: arrow.y + pts[1] },
    end: {
      x: arrow.x + pts[pts.length - 2],
      y: arrow.y + pts[pts.length - 1],
    },
  };
}

// Recomputes a bound arrow's endpoints. Returns the arrow unchanged when neither end is
// attached, so callers can run this over everything without checking first.
export function resolveArrowBinding(
  arrow: ArrowElement,
  elements: CanvasElement[],
): ArrowElement {
  const startShape = shapeFor(elements, arrow.startBinding?.elementId);
  const endShape = shapeFor(elements, arrow.endBinding?.elementId);
  if (!startShape && !endShape) return arrow;

  const current = endpointsOf(arrow);
  const gap = bindingGap(arrow);

  // Each end aims at the *other* end — or at the other shape's center when that end is
  // bound too, so a pair of attached shapes points along the line between their centers
  // rather than chasing whatever pixel the arrow happened to be drawn from.
  const startRef = endShape ? centerOf(endShape) : current.end;
  const endRef = startShape ? centerOf(startShape) : current.start;

  const start = startShape
    ? anchorOn(startShape, arrow.startBinding?.dir, startRef, gap)
    : current.start;
  const end = endShape ? anchorOn(endShape, arrow.endBinding?.dir, endRef, gap) : current.end;

  if (
    Math.abs(start.x - current.start.x) < 0.01 &&
    Math.abs(start.y - current.start.y) < 0.01 &&
    Math.abs(end.x - current.end.x) < 0.01 &&
    Math.abs(end.y - current.end.y) < 0.01
  ) {
    return arrow;
  }

  // A bound arrow is defined entirely by its endpoints, so any rotation it picked up is
  // meaningless here and would double-apply on top of the recomputed geometry.
  return recomputeStrokeBounds({
    ...arrow,
    angle: 0,
    x: start.x,
    y: start.y,
    points: [0, 0, end.x - start.x, end.y - start.y],
  });
}

// Applies resolveArrowBinding across a scene, returning the same array reference when
// nothing moved so React and the reducer can both skip the update cheaply.
export function resolveArrowBindings(elements: CanvasElement[]): CanvasElement[] {
  let changed = false;
  const next = elements.map((el) => {
    if (el.kind !== 'arrow') return el;
    const resolved = resolveArrowBinding(el, elements);
    if (resolved !== el) changed = true;
    return resolved;
  });
  return changed ? next : elements;
}

// Drops any binding pointing at an element that no longer exists — otherwise a deleted
// shape leaves arrows permanently anchored to a ghost.
export function pruneBindings(elements: CanvasElement[]): CanvasElement[] {
  const ids = new Set(elements.map((el) => el.id));
  let changed = false;
  const next = elements.map((el) => {
    if (el.kind !== 'arrow') return el;
    const startGone = el.startBinding && !ids.has(el.startBinding.elementId);
    const endGone = el.endBinding && !ids.has(el.endBinding.elementId);
    if (!startGone && !endGone) return el;
    changed = true;
    return {
      ...el,
      startBinding: startGone ? null : el.startBinding,
      endBinding: endGone ? null : el.endBinding,
    };
  });
  return changed ? next : elements;
}

export function unbindArrow(el: CanvasElement): CanvasElement {
  if (el.kind !== 'arrow') return el;
  if (!el.startBinding && !el.endBinding) return el;
  return { ...el, startBinding: null, endBinding: null };
}
