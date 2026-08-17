import type { CanvasElement } from '../types.js';
import { isFrame } from '../types.js';
import { createForTool, createFrame } from '../factories.js';
import { normalizeElement, recomputeStrokeBounds } from '../geometry.js';
import { epsilonForZoom, simplifyPoints } from '../simplify.js';
import { pushHistory } from '../history.js';
import { BIND_DISTANCE_PX, bindableAt, bindingDirFor } from '../arrowBinding.js';
import { endpointPositions } from '../transform.js';
import type { Drag, PointerAction, SceneState } from '../state.js';

// Drawing a new element by dragging. The draft lives outside `elements` until release, so
// an abandoned drag leaves nothing behind and the renderer can style it differently.

// Below this, a create-drag was really a click — drop the element instead of leaving an
// invisible zero-size shape behind. Freehand and text are exempt: a dot and an empty
// text box are both legitimate results of a click.
const MIN_CREATE_SIZE = 2;

export function beginCreate(state: SceneState, action: PointerAction): SceneState | null {
  if (state.tool === 'select') return null;

  const draft =
    state.tool === 'frame'
      ? createFrame(state.style, action.point, state.elements.filter(isFrame).length + 1)
      : createForTool(state.tool, state.style, action.point);
  if (!draft) return null;

  return {
    ...state,
    draft,
    drag: { kind: 'create', start: action.point, before: state.elements },
    selectedIds: [],
  };
}

export function moveCreate(
  state: SceneState,
  drag: Extract<Drag, { kind: 'create' }>,
  action: PointerAction,
): SceneState {
  if (!state.draft) return state;
  const draft = extendDraft(state.draft, drag.start, action.point);
  // Same snap feedback as dragging an existing end — an arrow drawn from scratch binds
  // on release exactly like one that was re-pointed, so it should say so while you're
  // still deciding where to let go.
  const hint =
    draft.kind === 'arrow'
      ? (bindableAt(state.elements, action.point, BIND_DISTANCE_PX / state.viewport.zoom)?.id ??
        null)
      : null;
  return { ...state, draft, bindingHint: hint };
}

export function endCreate(
  state: SceneState,
  drag: Extract<Drag, { kind: 'create' }>,
): SceneState {
  if (!state.draft) return { ...state, drag: null, bindingHint: null };

  const finished = finishDraft(state.draft, state.viewport.zoom);
  if (!finished) return { ...state, draft: null, drag: null, bindingHint: null };

  // Attach either end that was drawn near a shape. Done on release rather than mid-drag
  // so passing over a shape on the way somewhere else doesn't grab it.
  const bound = bindArrowEnds(finished, state.elements, state.viewport.zoom);
  return {
    ...state,
    elements: [...state.elements, bound],
    selectedIds: [finished.id],
    draft: null,
    drag: null,
    bindingHint: null,
    // Returning to the select tool after each shape matches every drawing app the muscle
    // memory comes from, and makes "draw one thing, then move it" one gesture each.
    tool: 'select',
    history: pushHistory(state.history, drag.before),
  };
}

// Applies the drag delta to a mid-create element. Rect/ellipse take the drag rectangle
// directly (possibly negative — normalized on commit); strokes accumulate points local to
// the element's own origin.
function extendDraft(
  draft: CanvasElement,
  start: { x: number; y: number },
  point: { x: number; y: number },
): CanvasElement {
  const dx = point.x - start.x;
  const dy = point.y - start.y;

  if (draft.kind === 'draw') {
    return { ...draft, points: [...draft.points, dx, dy], w: Math.abs(dx), h: Math.abs(dy) };
  }
  if (draft.kind === 'line' || draft.kind === 'arrow') {
    return { ...draft, points: [0, 0, dx, dy], w: Math.abs(dx), h: Math.abs(dy) };
  }
  return { ...draft, w: dx, h: dy };
}

function finishDraft(draft: CanvasElement, zoom: number): CanvasElement | null {
  if (draft.kind === 'draw') {
    const simplified = simplifyPoints(draft.points, epsilonForZoom(zoom));
    return recomputeStrokeBounds({ ...draft, points: simplified });
  }
  const normalized = normalizeElement(draft);
  if (normalized.w < MIN_CREATE_SIZE && normalized.h < MIN_CREATE_SIZE) return null;
  return normalized;
}

// Attaches whichever ends of a freshly drawn arrow landed on a shape.
function bindArrowEnds(el: CanvasElement, elements: CanvasElement[], zoom: number): CanvasElement {
  if (el.kind !== 'arrow') return el;
  const tol = BIND_DISTANCE_PX / zoom;
  const ends = endpointPositions(el);
  const start = bindableAt(elements, ends[0].point, tol, el.id);
  const end = bindableAt(elements, ends[1].point, tol, el.id);
  if (!start && !end) return el;
  return {
    ...el,
    startBinding: start ? { elementId: start.id, dir: bindingDirFor(start, ends[0].point) } : null,
    endBinding: end ? { elementId: end.id, dir: bindingDirFor(end, ends[1].point) } : null,
  };
}
