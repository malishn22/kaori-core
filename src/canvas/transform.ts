import type { ArrowElement, CanvasElement, LineElement, Point, StrokeElement } from './types.js';
import { isStrokeElement } from './types.js';
import { recomputeStrokeBounds } from './geometry.js';

// Resize and rotation. Both work in the element's *local* frame — the unrotated box with
// its origin at the top-left — so all the existing geometry (bounds, wrapping,
// hit-testing) keeps working on axis-aligned numbers, and rotation is applied as a
// transform at the very edge, in the renderer and in hit-testing.

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const RESIZE_HANDLES: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

// Corners scale both axes; edges scale one. Split out because a corner drag with shift
// preserves aspect ratio, and an edge drag can't.
export const CORNER_HANDLES: ResizeHandle[] = ['nw', 'ne', 'se', 'sw'];

// Below this an element can't be resized any further — a zero-extent shape is invisible
// and, worse, un-grabbable, so it could never be resized back.
export const MIN_SIZE = 8;

// Screen-space sizing for the handle furniture. Divided by zoom at the call site so
// handles stay a constant size on screen however far the canvas is zoomed.
export const HANDLE_SIZE_PX = 8;
export const HANDLE_HIT_PX = 10;
export const ROTATE_HANDLE_OFFSET_PX = 22;

// Rotation snaps to this increment while shift is held.
export const ROTATE_SNAP = Math.PI / 12; // 15°

// Lines and arrows are edited by their two ends, not by a bounding box. A box with eight
// handles and a rotate grip is the wrong instrument for something defined by two points:
// it can only scale the segment, where what you actually want is to move an end. Dragging
// an end is also what attaches an arrow to a shape, so the two features share one gesture.
export function isLinear(el: CanvasElement): el is LineElement | ArrowElement {
  return el.kind === 'line' || el.kind === 'arrow';
}

export function angleOf(el: CanvasElement): number {
  return el.angle ?? 0;
}

export function endpointPositions(el: LineElement | ArrowElement): { index: number; point: Point }[] {
  const last = el.points.length - 2;
  return [
    { index: 0, point: toWorldPoint(el, { x: el.x + el.points[0], y: el.y + el.points[1] }) },
    {
      index: 1,
      point: toWorldPoint(el, { x: el.x + el.points[last], y: el.y + el.points[last + 1] }),
    },
  ];
}

export function endpointAt(
  el: LineElement | ArrowElement,
  p: Point,
  tolScene: number,
): number | null {
  for (const { index, point } of endpointPositions(el)) {
    if (Math.hypot(p.x - point.x, p.y - point.y) <= tolScene) return index;
  }
  return null;
}

// Moves one end to `point`, leaving the other where it is.
export function moveEndpoint(
  el: LineElement | ArrowElement,
  index: number,
  point: Point,
): LineElement | ArrowElement {
  const ends = endpointPositions(el);
  const start = index === 0 ? point : ends[0].point;
  const end = index === 0 ? ends[1].point : point;
  return recomputeStrokeBounds({
    ...el,
    // An end-dragged line is defined purely by its two points; a leftover angle would
    // rotate the result on top of coordinates that already encode the direction.
    angle: 0,
    x: start.x,
    y: start.y,
    points: [0, 0, end.x - start.x, end.y - start.y],
    updatedAt: Date.now(),
  });
}

export function centerOf(el: CanvasElement): Point {
  return { x: el.x + el.w / 2, y: el.y + el.h / 2 };
}

export function rotatePoint(p: Point, origin: Point, angle: number): Point {
  if (angle === 0) return p;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  return {
    x: origin.x + dx * cos - dy * sin,
    y: origin.y + dx * sin + dy * cos,
  };
}

// World point -> the element's unrotated frame. Everything that reasons about an
// element's geometry runs through here, which is what lets hit-testing, resizing, and
// text layout stay ignorant of rotation.
export function toLocalPoint(el: CanvasElement, p: Point): Point {
  return rotatePoint(p, centerOf(el), -angleOf(el));
}

export function toWorldPoint(el: CanvasElement, p: Point): Point {
  return rotatePoint(p, centerOf(el), angleOf(el));
}

// The four corners in world space, in nw, ne, se, sw order.
export function cornersOf(el: CanvasElement): Point[] {
  const c = centerOf(el);
  const a = angleOf(el);
  return [
    { x: el.x, y: el.y },
    { x: el.x + el.w, y: el.y },
    { x: el.x + el.w, y: el.y + el.h },
    { x: el.x, y: el.y + el.h },
  ].map((p) => rotatePoint(p, c, a));
}

// Handle positions in the element's *unrotated* frame. Renderers that already wrap their
// output in the element's rotation want these; hit-testing wants handlePositions below.
export function localHandlePositions(
  el: CanvasElement,
): { handle: ResizeHandle; point: Point }[] {
  return RESIZE_HANDLES.map((handle) => ({ handle, point: localHandlePoint(el, handle) }));
}

// The axis-aligned box an element actually occupies on screen. For a rotated element
// that's the box around its spun corners, which is bigger than its stored w/h — the
// stored box is in the element's own frame, not the world's.
export function worldBoundsOf(el: CanvasElement): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  if (!el.angle) return { x: el.x, y: el.y, w: el.w, h: el.h };
  const corners = cornersOf(el);
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
}

function localHandlePoint(el: CanvasElement, handle: ResizeHandle): Point {
  const midX = el.x + el.w / 2;
  const midY = el.y + el.h / 2;
  const right = el.x + el.w;
  const bottom = el.y + el.h;
  switch (handle) {
    case 'nw':
      return { x: el.x, y: el.y };
    case 'n':
      return { x: midX, y: el.y };
    case 'ne':
      return { x: right, y: el.y };
    case 'e':
      return { x: right, y: midY };
    case 'se':
      return { x: right, y: bottom };
    case 's':
      return { x: midX, y: bottom };
    case 'sw':
      return { x: el.x, y: bottom };
    case 'w':
      return { x: el.x, y: midY };
  }
}

export function handlePositions(el: CanvasElement): { handle: ResizeHandle; point: Point }[] {
  return RESIZE_HANDLES.map((handle) => ({
    handle,
    point: toWorldPoint(el, localHandlePoint(el, handle)),
  }));
}

// Sits above the top edge, in the element's own rotated frame, so it orbits the shape
// as it spins rather than staying stubbornly north.
export function rotateHandlePosition(el: CanvasElement, offsetScene: number): Point {
  return toWorldPoint(el, { x: el.x + el.w / 2, y: el.y - offsetScene });
}

// Which handle (if any) is under this point. Rotation-aware via toWorldPoint, and tested
// before element hit-testing at the call site since handles float above the drawing.
export function handleAt(
  el: CanvasElement,
  p: Point,
  tolScene: number,
): ResizeHandle | 'rotate' | null {
  const rotateAt = rotateHandlePosition(el, tolScene * (ROTATE_HANDLE_OFFSET_PX / HANDLE_HIT_PX));
  if (Math.hypot(p.x - rotateAt.x, p.y - rotateAt.y) <= tolScene) return 'rotate';
  for (const { handle, point } of handlePositions(el)) {
    if (Math.hypot(p.x - point.x, p.y - point.y) <= tolScene) return handle;
  }
  return null;
}

function scaleStrokePoints(el: StrokeElement, sx: number, sy: number): number[] {
  const out = new Array<number>(el.points.length);
  for (let i = 0; i < el.points.length; i += 2) {
    out[i] = el.points[i] * sx;
    out[i + 1] = el.points[i + 1] * sy;
  }
  return out;
}

// Resizes `el` so the grabbed handle follows `pointer`, keeping the opposite corner or
// edge pinned in *world* space — the part that makes a rotated shape resize the way it
// looks like it should, rather than drifting sideways as the box changes size.
export function resizeElement(
  el: CanvasElement,
  handle: ResizeHandle,
  pointer: Point,
  preserveAspect = false,
): CanvasElement {
  const angle = angleOf(el);
  const center = centerOf(el);

  // Pointer in local coordinates, expressed relative to the element's own top-left.
  const lp = rotatePoint(pointer, center, -angle);
  const localX = lp.x - el.x;
  const localY = lp.y - el.y;

  let left = 0;
  let top = 0;
  let right = el.w;
  let bottom = el.h;

  if (handle.includes('w')) left = Math.min(localX, right - MIN_SIZE);
  if (handle.includes('e')) right = Math.max(localX, left + MIN_SIZE);
  if (handle.includes('n')) top = Math.min(localY, bottom - MIN_SIZE);
  if (handle.includes('s')) bottom = Math.max(localY, top + MIN_SIZE);

  let newW = Math.max(right - left, MIN_SIZE);
  let newH = Math.max(bottom - top, MIN_SIZE);

  // An image is aspect-locked by default and shift *frees* it — the reverse of a shape,
  // where distorting is normal and locking is the exception. A stretched photo reads as
  // a mistake, not a choice.
  const lockAspect = el.kind === 'image' ? !preserveAspect : preserveAspect;

  if (lockAspect && el.w > 0 && el.h > 0 && CORNER_HANDLES.includes(handle)) {
    // Fit the dragged box to the original ratio by taking the larger scale, so the shape
    // tracks the pointer on its dominant axis rather than lagging on both.
    const ratio = el.w / el.h;
    if (newW / newH > ratio) newH = newW / ratio;
    else newW = newH * ratio;
    if (handle.includes('w')) left = right - newW;
    if (handle.includes('n')) top = bottom - newH;
  }

  // The pinned point: the corner opposite the grab, in the *old* local frame, converted
  // to world. It must land in exactly the same world position afterwards.
  const anchorLocal = {
    x: handle.includes('w') ? el.x + el.w : el.x,
    y: handle.includes('n') ? el.y + el.h : el.y,
  };
  const anchorWorld = rotatePoint(anchorLocal, center, angle);

  // Where that same anchor sits within the resized box, as an offset from its new center.
  const offsetFromCenter = {
    x: (handle.includes('w') ? newW : -newW) / 2,
    y: (handle.includes('n') ? newH : -newH) / 2,
  };
  const rotatedOffset = rotatePoint(offsetFromCenter, { x: 0, y: 0 }, angle);
  const newCenter = { x: anchorWorld.x - rotatedOffset.x, y: anchorWorld.y - rotatedOffset.y };

  const resized = {
    ...el,
    x: newCenter.x - newW / 2,
    y: newCenter.y - newH / 2,
    w: newW,
    h: newH,
    updatedAt: Date.now(),
  } as CanvasElement;

  if (isStrokeElement(el)) {
    // A stroke's geometry *is* its points, so they scale with the box. Guard the zero
    // case: a perfectly horizontal line has h === 0, and dividing by it would collapse
    // every point to NaN.
    const sx = el.w === 0 ? 1 : newW / el.w;
    const sy = el.h === 0 ? 1 : newH / el.h;
    return { ...(resized as StrokeElement), points: scaleStrokePoints(el, sx, sy) };
  }
  return resized;
}

// Angle from the element's center to the pointer, offset so grabbing the handle doesn't
// snap the shape to a new orientation on the first pixel of movement.
export function rotationFor(
  el: CanvasElement,
  pointer: Point,
  grabOffset: number,
  snap = false,
): number {
  const center = centerOf(el);
  // +PI/2 because the handle sits above the element, and atan2 measures from the +x axis.
  const raw = Math.atan2(pointer.y - center.y, pointer.x - center.x) + Math.PI / 2 - grabOffset;
  const wrapped = ((raw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return snap ? Math.round(wrapped / ROTATE_SNAP) * ROTATE_SNAP : wrapped;
}

export function initialGrabAngle(el: CanvasElement, pointer: Point): number {
  const center = centerOf(el);
  return (
    Math.atan2(pointer.y - center.y, pointer.x - center.x) + Math.PI / 2 - angleOf(el)
  );
}
