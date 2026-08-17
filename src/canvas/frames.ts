import type { CanvasElement, FrameElement, Point } from './types.js';
import { isBoundText, isFrame } from './types.js';
import { centerOf, toLocalPoint } from './transform.js';

// Frames: named regions that own what's inside them. Membership is *derived from
// position*, not assigned by hand — an element belongs to the frame its centre sits in.
// That's what makes dropping something into a frame feel like it just works, with no
// separate "add to frame" gesture and nothing to keep in sync.

// The frame containing a point, topmost first. Frames never nest, so the first hit wins.
export function frameAtPoint(elements: CanvasElement[], p: Point): FrameElement | null {
  for (let i = elements.length - 1; i >= 0; i -= 1) {
    const el = elements[i];
    if (!isFrame(el)) continue;
    // Tested in the frame's own frame, so a rotated frame still captures correctly.
    const local = el.angle ? toLocalPoint(el, p) : p;
    if (local.x >= el.x && local.x <= el.x + el.w && local.y >= el.y && local.y <= el.y + el.h) {
      return el;
    }
  }
  return null;
}

export function childrenOf(elements: CanvasElement[], frameId: string): CanvasElement[] {
  return elements.filter((el) => el.frameId === frameId);
}

export function frameOf(elements: CanvasElement[], el: CanvasElement): FrameElement | null {
  if (!el.frameId) return null;
  const found = elements.find((f) => f.id === el.frameId);
  return found && isFrame(found) ? found : null;
}

// Recomputes every element's membership from where it now sits. Run at the reducer
// boundary, so dropping something into a frame, dragging it out, or resizing the frame
// around it all update membership without each of those paths knowing frames exist.
export function reconcileFrames(elements: CanvasElement[]): CanvasElement[] {
  const frames = elements.filter(isFrame);
  let changed = false;

  const next = elements.map((el) => {
    // A frame is never a child — of itself or of another. Nesting would need a tree, and
    // the whole membership model here is deliberately one level deep.
    if (isFrame(el)) return el.frameId ? ((changed = true), { ...el, frameId: null }) : el;

    // A label goes wherever its shape goes, rather than being tested on its own: its
    // centre can sit outside a frame the shape is well inside.
    if (isBoundText(el) && el.containerId) {
      const owner = elements.find((c) => c.id === el.containerId);
      const inherited = owner?.frameId ?? null;
      if ((el.frameId ?? null) === inherited) return el;
      changed = true;
      return { ...el, frameId: inherited };
    }

    const centre = centerOf(el);
    let owner: FrameElement | null = null;
    for (let i = frames.length - 1; i >= 0; i -= 1) {
      const f = frames[i];
      const local = f.angle ? toLocalPoint(f, centre) : centre;
      if (local.x >= f.x && local.x <= f.x + f.w && local.y >= f.y && local.y <= f.y + f.h) {
        owner = f;
        break;
      }
    }
    const id = owner?.id ?? null;
    if ((el.frameId ?? null) === id) return el;
    changed = true;
    return { ...el, frameId: id };
  });

  return changed ? next : elements;
}

// A frame and everything it owns. Used when a frame is dragged (children come along) and
// when it's deleted (children go with it).
export function frameGroupIds(elements: CanvasElement[], frameId: string): string[] {
  return [frameId, ...childrenOf(elements, frameId).map((el) => el.id)];
}
