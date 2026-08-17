import type { CanvasElement } from './types.js';
import { isBoundText } from './types.js';
import { angleOf, centerOf } from './transform.js';

// The rotation an element should be *drawn* in. Almost always its own — except for text
// bound inside a shape, which has no angle of its own and instead inherits its
// container's, pivoting about the container's center rather than its own.
//
// Storing the rotation on the container alone keeps the pair consistent for free: resize
// it, rotate it, drag it, and the label follows without any syncing code that could drift.
export type RotationFrame = { angle: number; cx: number; cy: number };

export function rotationFrameOf(
  el: CanvasElement,
  elements: CanvasElement[],
): RotationFrame | null {
  if (isBoundText(el)) {
    const container = elements.find((c) => c.id === el.containerId);
    if (!container || !container.angle) return null;
    const c = centerOf(container);
    return { angle: container.angle, cx: c.x, cy: c.y };
  }
  const angle = angleOf(el);
  if (!angle) return null;
  const c = centerOf(el);
  return { angle, cx: c.x, cy: c.y };
}
