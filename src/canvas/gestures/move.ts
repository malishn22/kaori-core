import type { CanvasElement, Point } from '../types.js';
import { isBoundText } from '../types.js';
import { hitTestTopmost } from '../geometry.js';
import { pushHistory } from '../history.js';
import type { Drag, PointerAction, SceneState } from '../state.js';
import { tolerance } from '../state.js';

// Dragging elements around. This is also the select tool's fallback: pressing on
// something selects it and starts moving it, so a click and a drag are the same gesture
// differing only in whether the pointer moved.

export function beginMove(state: SceneState, action: PointerAction): SceneState | null {
  const hit = hitTestTopmost(state.elements, action.point, tolerance(state.viewport));
  if (!hit) return null;

  let selectedIds: string[];
  if (action.additive) {
    selectedIds = state.selectedIds.includes(hit.id)
      ? state.selectedIds.filter((id) => id !== hit.id)
      : [...state.selectedIds, hit.id];
  } else {
    selectedIds = state.selectedIds.includes(hit.id) ? state.selectedIds : [hit.id];
  }

  return {
    ...state,
    selectedIds,
    drag: {
      kind: 'move',
      start: action.point,
      origin: originsFor(state.elements, selectedIds),
      before: state.elements,
      moved: false,
    },
  };
}

export function moveMove(
  state: SceneState,
  drag: Extract<Drag, { kind: 'move' }>,
  action: PointerAction,
): SceneState {
  const dx = action.point.x - drag.start.x;
  const dy = action.point.y - drag.start.y;
  if (dx === 0 && dy === 0) return state;

  const moved = state.elements.map((el) => {
    const from = drag.origin[el.id];
    return from ? { ...el, x: from.x + dx, y: from.y + dy } : el;
  });
  return {
    ...state,
    elements: unbindDraggedArrows(moved, drag.origin),
    drag: { ...drag, moved: true },
  };
}

export function endMove(state: SceneState, drag: Extract<Drag, { kind: 'move' }>): SceneState {
  if (!drag.moved) return { ...state, drag: null };
  const stamp = Date.now();
  const stamped = state.elements.map((el) =>
    drag.origin[el.id] ? { ...el, updatedAt: stamp } : el,
  );
  return { ...state, elements: stamped, drag: null, history: pushHistory(state.history, drag.before) };
}

// What travels with the selection. A shape's label and a frame's contents move with their
// owner even though neither is selected itself — otherwise dragging a labelled box leaves
// its text behind, and dragging a frame empties it.
function originsFor(elements: CanvasElement[], selectedIds: string[]): Record<string, Point> {
  const origin: Record<string, Point> = {};
  for (const el of elements) {
    const dragged =
      selectedIds.includes(el.id) ||
      (isBoundText(el) && !!el.containerId && selectedIds.includes(el.containerId)) ||
      (!!el.frameId && selectedIds.includes(el.frameId));
    if (dragged) origin[el.id] = { x: el.x, y: el.y };
  }
  return origin;
}

// Dragging an arrow bodily detaches it. Without this the reconcile pass would pull its
// ends straight back to the shapes and the arrow would appear stuck — except when the
// shape is being dragged along with it, which is the case where staying attached is
// exactly right.
function unbindDraggedArrows(
  elements: CanvasElement[],
  movedIds: Record<string, unknown>,
): CanvasElement[] {
  let changed = false;
  const next = elements.map((el) => {
    if (el.kind !== 'arrow' || !(el.id in movedIds)) return el;
    const keepStart = el.startBinding && el.startBinding.elementId in movedIds;
    const keepEnd = el.endBinding && el.endBinding.elementId in movedIds;
    if ((el.startBinding ? keepStart : true) && (el.endBinding ? keepEnd : true)) return el;
    changed = true;
    return {
      ...el,
      startBinding: keepStart ? el.startBinding : null,
      endBinding: keepEnd ? el.endBinding : null,
    };
  });
  return changed ? next : elements;
}
