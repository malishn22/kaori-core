import type { ArrowRoute, StrokeElement } from './types.js';

export const ARROW_ROUTES: ArrowRoute[] = ['straight', 'elbow'];

// Corner radius for elbow bends, in scene units. Softens the right angles the way
// Excalidraw does — a hard 90° corner reads as a UI chrome line rather than a drawn one.
export const ELBOW_CORNER_RADIUS = 10;

// Routes two endpoints through right angles. The bend splits the dominant axis in half
// (an S/Z shape rather than a single L), which keeps the arrow symmetric between its two
// ends however they're arranged — an L-route visibly favors one endpoint.
//
// Every routed point stays inside the endpoints' bounding rectangle, so an element's
// stored x/y/w/h remain correct with no recompute when the route changes.
export function elbowPoints(points: number[]): number[] {
  if (points.length < 4) return points;
  const x0 = points[0];
  const y0 = points[1];
  const x1 = points[points.length - 2];
  const y1 = points[points.length - 1];

  const dx = x1 - x0;
  const dy = y1 - y0;
  // Already axis-aligned: a bend would be a zero-length segment, which would also leave
  // the arrowhead without a direction to point in.
  if (dx === 0 || dy === 0) return [x0, y0, x1, y1];

  if (Math.abs(dx) >= Math.abs(dy)) {
    const mx = (x0 + x1) / 2;
    return [x0, y0, mx, y0, mx, y1, x1, y1];
  }
  const my = (y0 + y1) / 2;
  return [x0, y0, x0, my, x1, my, x1, y1];
}

// The points a stroke is actually drawn and hit-tested along. Straight arrows, lines, and
// freehand return their stored points unchanged; elbow arrows get their routed path.
// Used by both the renderer and hit-testing so a click follows the visible corner rather
// than the straight line between the endpoints.
export function routedPointsOf(el: StrokeElement): number[] {
  return el.kind === 'arrow' && el.route === 'elbow' ? elbowPoints(el.points) : el.points;
}
