import type { StrokeElement } from './types.js';
import { ELBOW_CORNER_RADIUS, routedPointsOf } from './routing.js';

// SVG path `d` builders. This module is the reason freehand looks identical on both
// platforms: react-native-svg's <Path d> and the DOM's <path d> accept byte-identical
// strings, so the curve fitting happens once, here, instead of twice in two renderers.
// Coordinates produced are *local* to the element's x/y — renderers translate.

function n(v: number): string {
  // Two decimals is well below a device pixel at max zoom and keeps `d` strings short.
  return (Math.round(v * 100) / 100).toString();
}

// Catmull-Rom through every point, converted to cubic beziers. Chosen over raw polyline
// because a hand-drawn stroke rendered as line segments shows visible faceting on the
// curves, and over quadratic smoothing because that visibly cuts corners.
export function strokeToPathD(points: number[]): string {
  const count = points.length / 2;
  if (count === 0) return '';
  if (count === 1) {
    // A tap with no movement: emit a zero-length line so a round linecap renders it as
    // a dot rather than nothing at all.
    return `M ${n(points[0])} ${n(points[1])} L ${n(points[0])} ${n(points[1])}`;
  }

  const px = (i: number) => points[Math.min(Math.max(i, 0), count - 1) * 2];
  const py = (i: number) => points[Math.min(Math.max(i, 0), count - 1) * 2 + 1];

  let d = `M ${n(px(0))} ${n(py(0))}`;
  for (let i = 0; i < count - 1; i += 1) {
    const c1x = px(i) + (px(i + 1) - px(i - 1)) / 6;
    const c1y = py(i) + (py(i + 1) - py(i - 1)) / 6;
    const c2x = px(i + 1) - (px(i + 2) - px(i)) / 6;
    const c2y = py(i + 1) - (py(i + 2) - py(i)) / 6;
    d += ` C ${n(c1x)} ${n(c1y)}, ${n(c2x)} ${n(c2y)}, ${n(px(i + 1))} ${n(py(i + 1))}`;
  }
  return d;
}

// Straight polyline — lines and arrows keep their corners, only freehand gets smoothed.
export function polylineToPathD(points: number[]): string {
  const count = points.length / 2;
  if (count === 0) return '';
  let d = `M ${n(points[0])} ${n(points[1])}`;
  for (let i = 1; i < count; i += 1) {
    d += ` L ${n(points[i * 2])} ${n(points[i * 2 + 1])}`;
  }
  return d;
}

// Polyline with softened corners: each bend is trimmed back by `radius` on both sides and
// bridged with a quadratic through the original corner point. Radius is clamped to half
// the shorter adjacent segment so short segments degrade to a sharp corner instead of
// overshooting into the next one.
export function roundedPolylineToPathD(points: number[], radius: number): string {
  const count = points.length / 2;
  if (count < 3) return polylineToPathD(points);

  const px = (i: number) => points[i * 2];
  const py = (i: number) => points[i * 2 + 1];

  let d = `M ${n(px(0))} ${n(py(0))}`;
  for (let i = 1; i < count - 1; i += 1) {
    const inLen = Math.hypot(px(i) - px(i - 1), py(i) - py(i - 1));
    const outLen = Math.hypot(px(i + 1) - px(i), py(i + 1) - py(i));
    const r = Math.min(radius, inLen / 2, outLen / 2);
    if (r <= 0) {
      d += ` L ${n(px(i))} ${n(py(i))}`;
      continue;
    }
    const inT = r / inLen;
    const outT = r / outLen;
    const ax = px(i) + (px(i - 1) - px(i)) * inT;
    const ay = py(i) + (py(i - 1) - py(i)) * inT;
    const bx = px(i) + (px(i + 1) - px(i)) * outT;
    const by = py(i) + (py(i + 1) - py(i)) * outT;
    d += ` L ${n(ax)} ${n(ay)} Q ${n(px(i))} ${n(py(i))}, ${n(bx)} ${n(by)}`;
  }
  d += ` L ${n(px(count - 1))} ${n(py(count - 1))}`;
  return d;
}

export function pathDFor(el: StrokeElement): string {
  if (el.kind === 'draw') return strokeToPathD(el.points);
  const points = routedPointsOf(el);
  if (el.kind === 'arrow' && el.route === 'elbow') {
    return roundedPolylineToPathD(points, ELBOW_CORNER_RADIUS);
  }
  return polylineToPathD(points);
}

// The arrowhead for an element, aimed along its *routed* last segment — an elbow's head
// points along the final axis-aligned run, not at the straight line from its origin.
export function arrowHeadFor(el: StrokeElement): string {
  if (el.kind !== 'arrow') return '';
  return arrowHeadPathD(routedPointsOf(el), el.head, el.strokeWidth);
}

function headAt(
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  size: number,
): string {
  const angle = Math.atan2(tipY - fromY, tipX - fromX);
  const spread = Math.PI / 7;
  const ax = tipX - size * Math.cos(angle - spread);
  const ay = tipY - size * Math.sin(angle - spread);
  const bx = tipX - size * Math.cos(angle + spread);
  const by = tipY - size * Math.sin(angle + spread);
  return `M ${n(ax)} ${n(ay)} L ${n(tipX)} ${n(tipY)} L ${n(bx)} ${n(by)}`;
}

// Arrowheads as an open two-stroke path rather than a filled triangle — it keeps the
// hand-drawn feel and means the head inherits the same stroke width as the shaft.
export function arrowHeadPathD(points: number[], head: 'end' | 'both', strokeWidth: number): string {
  const count = points.length / 2;
  if (count < 2) return '';
  const size = Math.max(10, strokeWidth * 4);
  const lastX = points[(count - 1) * 2];
  const lastY = points[(count - 1) * 2 + 1];
  const prevX = points[(count - 2) * 2];
  const prevY = points[(count - 2) * 2 + 1];
  if (lastX === prevX && lastY === prevY) return '';

  let d = headAt(lastX, lastY, prevX, prevY, size);
  if (head === 'both') {
    d += ` ${headAt(points[0], points[1], points[2], points[3], size)}`;
  }
  return d;
}
