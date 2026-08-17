import { createForTool } from '../factories.js';
import type { Drag, PointerAction, SceneState } from '../state.js';
import { beginCreate, endCreate, moveCreate } from './create.js';
import { beginErase, endErase, moveErase } from './erase.js';
import { endEndpointDrag, moveEndpointDrag } from './endpoint.js';
import { beginMarquee, endMarquee, moveMarquee } from './marquee.js';
import { beginMove, endMove, moveMove } from './move.js';
import {
  beginEndpoint,
  beginResizeOrRotate,
  endTransform,
  moveResize,
  moveRotate,
} from './transformHandles.js';

// Which gesture a press starts. Tried in order; the first to return a state claims it,
// and null means "not mine, try the next".
//
// THIS ORDER IS THE PRECEDENCE RULE. It used to be 157 lines of nested ifs where the
// ordering was only legible by reading all of them — the point of the list is that the
// rule is now the thing you read.
const BEGINNERS: ((state: SceneState, action: PointerAction) => SceneState | null)[] = [
  // The hand tool claims the press and does nothing: panning is driven by screen deltas
  // from the platform, not by scene-space pointer actions (see PAN_BY_SCREEN).
  (state) => (state.tool === 'hand' ? state : null),
  beginErase,
  beginText,
  // Any other non-select tool draws something.
  beginCreate,
  // Handles float above the drawing, and several sit inside their own element's bounds —
  // so they must be tested before element hit-testing, which would otherwise swallow them.
  beginEndpoint,
  beginResizeOrRotate,
  // Pressing on an element selects and starts moving it.
  beginMove,
  // Nothing else claimed it, so the press was on empty canvas.
  beginMarquee,
];

export function beginGesture(state: SceneState, action: PointerAction): SceneState {
  for (const begin of BEGINNERS) {
    const next = begin(state, action);
    if (next) return next;
  }
  return state;
}

export function continueGesture(
  state: SceneState,
  drag: Drag,
  action: PointerAction,
): SceneState {
  // A switch rather than a lookup table: it is what narrows `drag` to the variant each
  // handler expects, which a Record keyed by kind cannot do.
  switch (drag.kind) {
    case 'create':
      return moveCreate(state, drag, action);
    case 'move':
      return moveMove(state, drag, action);
    case 'resize':
      return moveResize(state, drag, action);
    case 'rotate':
      return moveRotate(state, drag, action);
    case 'endpoint':
      return moveEndpointDrag(state, drag, action);
    case 'marquee':
      return moveMarquee(state, drag, action);
    case 'erase':
      return moveErase(state, drag, action);
  }
}

export function endGesture(state: SceneState, drag: Drag): SceneState {
  switch (drag.kind) {
    case 'create':
      return endCreate(state, drag);
    case 'move':
      return endMove(state, drag);
    case 'resize':
    case 'rotate':
      return endTransform(state, drag);
    case 'endpoint':
      return endEndpointDrag(state, drag);
    case 'marquee':
      return endMarquee(state);
    case 'erase':
      return endErase(state, drag);
  }
}

// Text is the one tool that opens an edit instead of starting a drag — there is nothing
// to drag until something has been typed.
function beginText(state: SceneState, action: PointerAction): SceneState | null {
  if (state.tool !== 'text') return null;
  const el = createForTool('text', state.style, action.point);
  if (!el) return null;
  return {
    ...state,
    elements: [...state.elements, el],
    selectedIds: [el.id],
    textEdit: { id: el.id, before: state.elements, isNew: true },
    draft: null,
    drag: null,
  };
}

export { deleteElements } from './erase.js';
