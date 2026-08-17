import { pushHistory } from '../history.js';
import { BIND_DISTANCE_PX, bindableAt, bindingDirFor } from '../arrowBinding.js';
import { endpointPositions, isLinear, moveEndpoint } from '../transform.js';
import type { Drag, PointerAction, SceneState } from '../state.js';

// Dragging one end of a line or arrow. For an arrow this is also the attach/detach
// gesture: the end was released from its shape when the drag began (see beginEndpoint),
// and re-attaches to whatever it is dropped on.

export function moveEndpointDrag(
  state: SceneState,
  drag: Extract<Drag, { kind: 'endpoint' }>,
  action: PointerAction,
): SceneState {
  const target = state.elements.find((el) => el.id === drag.id);
  if (!target || !isLinear(target)) return state;

  const hint = bindableAt(
    state.elements,
    action.point,
    BIND_DISTANCE_PX / state.viewport.zoom,
    drag.id,
  );
  return {
    ...state,
    drag: { ...drag, moved: true },
    // Live feedback for what this end would attach to if released here.
    bindingHint: hint?.id ?? null,
    elements: state.elements.map((el) =>
      el.id === drag.id ? moveEndpoint(target, drag.index, action.point) : el,
    ),
  };
}

export function endEndpointDrag(
  state: SceneState,
  drag: Extract<Drag, { kind: 'endpoint' }>,
): SceneState {
  if (!drag.moved) return { ...state, drag: null, bindingHint: null };

  // Attach or detach on release: the end binds to whatever shape it was dropped on, and
  // clears when dropped on empty canvas. Dragging an end away from a shape is therefore
  // how you detach — no separate gesture to learn.
  const elements = state.elements.map((el) => {
    if (el.id !== drag.id || el.kind !== 'arrow') return el;
    const ends = endpointPositions(el);
    const target = bindableAt(
      state.elements,
      ends[drag.index].point,
      BIND_DISTANCE_PX / state.viewport.zoom,
      el.id,
    );
    // The drop position picks the side: drop near an edge and the arrow pins there; drop
    // near the middle and it stays free to chase the other end.
    const binding = target
      ? { elementId: target.id, dir: bindingDirFor(target, ends[drag.index].point) }
      : null;
    return drag.index === 0 ? { ...el, startBinding: binding } : { ...el, endBinding: binding };
  });

  return {
    ...state,
    elements,
    drag: null,
    bindingHint: null,
    history: pushHistory(state.history, drag.before),
  };
}
