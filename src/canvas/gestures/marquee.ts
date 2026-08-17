import type { CanvasElement, Point } from '../types.js';
import { isBoundText } from '../types.js';
import { elementsEnclosedBy, normalizeRect } from '../geometry.js';
import type { Drag, PointerAction, SceneState } from '../state.js';

// Rubber-band selection. The last thing tried on a press, so it only runs when nothing
// else claimed the gesture — which is exactly "you pressed empty canvas".

export function beginMarquee(state: SceneState, action: PointerAction): SceneState {
  // The old selection is dropped right away rather than on release, so it visibly clears
  // the instant you press — holding it on screen through the drag would suggest the band
  // is adding to it. Shift does mean exactly that, so it keeps the selection to union
  // with later.
  return {
    ...state,
    selectedIds: action.additive ? state.selectedIds : [],
    drag: {
      kind: 'marquee',
      start: action.point,
      current: action.point,
      additive: !!action.additive,
      base: action.additive ? state.selectedIds : [],
    },
  };
}

export function moveMarquee(
  state: SceneState,
  drag: Extract<Drag, { kind: 'marquee' }>,
  action: PointerAction,
): SceneState {
  // Selection updates as the band moves rather than only on release — otherwise you're
  // dragging blind and only find out what you caught once it's too late to adjust.
  const caught = caughtByBand(state.elements, drag.start, action.point);
  const ids = drag.additive ? [...new Set([...drag.base, ...caught])] : caught;
  return { ...state, selectedIds: ids, drag: { ...drag, current: action.point } };
}

export function endMarquee(state: SceneState): SceneState {
  // Nothing to compute: the move handler has been keeping the selection current, so
  // release only ends the gesture. A band that never moved leaves the selection cleared
  // by the press, which is what a plain click on empty canvas should do.
  return { ...state, drag: null };
}

// Everything a band currently *encloses*. Enclosure rather than overlap, so brushing past
// a long line or a wide text block doesn't sweep it up by accident.
//
// Bound text is dropped outright rather than resolved to its container. Resolving it would
// mean a band drawn *inside* a shape, around only its label, selects the shape — even
// though the shape is nowhere near enclosed. Nothing is lost: a shape's bounds contain its
// label, so any band enclosing the container catches that container directly.
function caughtByBand(elements: CanvasElement[], a: Point, b: Point): string[] {
  return elementsEnclosedBy(elements, normalizeRect(a, b))
    .filter((el) => !isBoundText(el))
    .map((el) => el.id);
}
