import type { CanvasElement } from '../types.js';
import { isBoundText } from '../types.js';
import { pushHistory } from '../history.js';
import {
  HANDLE_HIT_PX,
  endpointAt,
  handleAt,
  initialGrabAngle,
  isLinear,
  resizeElement,
  rotationFor,
} from '../transform.js';
import type { Drag, PointerAction, SceneState } from '../state.js';

// The furniture around a single selected element: eight resize handles plus a rotate
// grip for shapes, two endpoint grips for lines and arrows.
//
// These are tried before element hit-testing, because several handles sit *inside* their
// own element's bounds — testing elements first would swallow the handle and start a move.

function handleTolerance(zoom: number): number {
  return HANDLE_HIT_PX / zoom;
}

// The single selected element, or null. Handles are a single-selection affordance:
// offering them for several at once would promise a transform that doesn't work.
function loneSelection(state: SceneState): CanvasElement | null {
  if (state.selectedIds.length !== 1) return null;
  const el = state.elements.find((e) => e.id === state.selectedIds[0]) ?? null;
  // Bound text is resized and rotated by its container, never on its own.
  return el && !isBoundText(el) ? el : null;
}

export function beginEndpoint(state: SceneState, action: PointerAction): SceneState | null {
  const lone = loneSelection(state);
  if (!lone || !isLinear(lone)) return null;

  const index = endpointAt(lone, action.point, handleTolerance(state.viewport.zoom));
  if (index === null) return null;

  // Detach the moment the end is grabbed. The reconcile pass runs after every action, so
  // an end that stayed bound would be dragged right back to its shape on the very next
  // pointer move — the drag would feel stuck. Releasing over a shape re-attaches it.
  const elements = state.elements.map((el) =>
    el.id === lone.id && el.kind === 'arrow'
      ? index === 0
        ? { ...el, startBinding: null }
        : { ...el, endBinding: null }
      : el,
  );

  return {
    ...state,
    elements,
    drag: {
      kind: 'endpoint',
      id: lone.id,
      index,
      // Snapshot from *before* the detach, so undo restores the attachment too.
      before: state.elements,
      moved: false,
    },
  };
}

export function beginResizeOrRotate(state: SceneState, action: PointerAction): SceneState | null {
  const lone = loneSelection(state);
  // Linear elements have endpoint grips instead — handled by beginEndpoint above.
  if (!lone || isLinear(lone)) return null;

  const grabbed = handleAt(lone, action.point, handleTolerance(state.viewport.zoom));
  if (!grabbed) return null;

  if (grabbed === 'rotate') {
    return {
      ...state,
      drag: {
        kind: 'rotate',
        id: lone.id,
        grabOffset: initialGrabAngle(lone, action.point),
        before: state.elements,
        moved: false,
      },
    };
  }
  return {
    ...state,
    drag: { kind: 'resize', id: lone.id, handle: grabbed, before: state.elements, moved: false },
  };
}

export function moveResize(
  state: SceneState,
  drag: Extract<Drag, { kind: 'resize' }>,
  action: PointerAction,
): SceneState {
  return {
    ...state,
    drag: { ...drag, moved: true },
    elements: state.elements.map((el) =>
      el.id === drag.id ? resizeElement(el, drag.handle, action.point, action.additive) : el,
    ),
  };
}

export function moveRotate(
  state: SceneState,
  drag: Extract<Drag, { kind: 'rotate' }>,
  action: PointerAction,
): SceneState {
  return {
    ...state,
    drag: { ...drag, moved: true },
    elements: state.elements.map((el) =>
      el.id === drag.id
        ? {
            ...el,
            angle: rotationFor(el, action.point, drag.grabOffset, action.additive),
            updatedAt: Date.now(),
          }
        : el,
    ),
  };
}

// Shared by resize and rotate: a click on a handle that never moved shouldn't leave an
// undo step behind.
export function endTransform(
  state: SceneState,
  drag: Extract<Drag, { kind: 'resize' | 'rotate' }>,
): SceneState {
  if (!drag.moved) return { ...state, drag: null };
  return { ...state, drag: null, history: pushHistory(state.history, drag.before) };
}
