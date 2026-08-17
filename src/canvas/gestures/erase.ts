import type { CanvasElement } from '../types.js';
import { isBoundText, isContainer } from '../types.js';
import { hitTestTopmost } from '../geometry.js';
import { pushHistory } from '../history.js';
import type { Drag, PointerAction, SceneState } from '../state.js';
import { tolerance } from '../state.js';

// The eraser marks what it passes over and deletes on release, so a sweep is one undo
// step and you can see what you're about to lose before committing to it.

export function beginErase(state: SceneState, action: PointerAction): SceneState | null {
  if (state.tool !== 'eraser') return null;
  const hit = hitTestTopmost(state.elements, action.point, tolerance(state.viewport));
  return {
    ...state,
    selectedIds: [],
    drag: { kind: 'erase', ids: hit ? [hit.id] : [], before: state.elements },
  };
}

export function moveErase(
  state: SceneState,
  drag: Extract<Drag, { kind: 'erase' }>,
  action: PointerAction,
): SceneState {
  const hit = hitTestTopmost(state.elements, action.point, tolerance(state.viewport));
  if (!hit || drag.ids.includes(hit.id)) return state;
  return { ...state, drag: { ...drag, ids: [...drag.ids, hit.id] } };
}

export function endErase(state: SceneState, drag: Extract<Drag, { kind: 'erase' }>): SceneState {
  // A sweep that touched nothing shouldn't leave an undo step behind, same as any other
  // gesture that ended without changing anything.
  if (drag.ids.length === 0) return { ...state, drag: null };
  return {
    ...state,
    elements: deleteElements(state.elements, drag.ids),
    drag: null,
    history: pushHistory(state.history, drag.before),
  };
}

// Removes elements and repairs what pointed at them. Shared with the Delete key so the
// two can't drift apart on the fiddly parts.
export function deleteElements(elements: CanvasElement[], ids: string[]): CanvasElement[] {
  const doomed = new Set(ids);

  // A frame takes its contents with it — the region and what's in it read as one object,
  // so deleting the border and stranding the contents would surprise.
  for (const el of elements) {
    if (el.frameId && doomed.has(el.frameId)) doomed.add(el.id);
  }
  // A shape takes its label with it — a label with no container would be unselectable
  // (hit-testing resolves bound text to its container) and therefore unreachable forever.
  for (const el of elements) {
    if (isBoundText(el) && el.containerId && doomed.has(el.containerId)) doomed.add(el.id);
  }

  return (
    elements
      .filter((el) => !doomed.has(el.id))
      // The reverse case: a label deleted on its own leaves its container pointing at an
      // id that no longer exists.
      .map((el) =>
        isContainer(el) && el.boundTextId && doomed.has(el.boundTextId)
          ? { ...el, boundTextId: null }
          : el,
      )
  );
}
