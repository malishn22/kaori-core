// Freehand is the only part of a scene with real size risk: a one-second stroke arrives
// as 60-200 raw points, and unquantized doubles stringify to ~18 characters each
// ("123.45600000000002"). Simplify + quantize brings a typical stroke to ~400 bytes,
// visually lossless.

// Perpendicular distance from p to the line through a-b, in flat-array form.
function perpDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(px - ax, py - ay);
  return Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
}

// Ramer-Douglas-Peucker over a flat [x0,y0,x1,y1,…] array. Iterative rather than
// recursive: a long stroke recursing per point can blow the stack on the RN runtime.
export function simplifyPoints(points: number[], epsilon: number): number[] {
  const n = points.length / 2;
  if (n < 3 || epsilon <= 0) return points;

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    if (last <= first + 1) continue;
    let maxDist = 0;
    let index = first;
    for (let i = first + 1; i < last; i += 1) {
      const d = perpDistance(
        points[i * 2],
        points[i * 2 + 1],
        points[first * 2],
        points[first * 2 + 1],
        points[last * 2],
        points[last * 2 + 1],
      );
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > epsilon) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (keep[i]) out.push(points[i * 2], points[i * 2 + 1]);
  }
  return out;
}

export function quantize(value: number, step = 0.1): number {
  return Math.round(value / step) * step;
}

export function quantizePoints(points: number[], step = 0.1): number[] {
  // Rounding the *result* of the division again kills the float noise that
  // `Math.round(v/0.1)*0.1` reintroduces (e.g. 8.200000000000001).
  return points.map((v) => Math.round(Math.round(v / step) * step * 1000) / 1000);
}

// Screen-space simplification tolerance converted to scene units: at low zoom a wobble
// that's sub-pixel on screen should still be dropped, so epsilon grows as zoom shrinks.
export function epsilonForZoom(zoom: number): number {
  return 0.6 / Math.max(zoom, 0.01);
}
