import type { CanvasElement } from './types.js';
import { isContainer, isFrame } from './types.js';
import { createBoundText } from './factories.js';
import { boundTextOf, innerBoxOf } from './binding.js';
import { reconcileFrames } from './frames.js';
import { pruneBindings, resolveArrowBindings } from './arrowBinding.js';
import { reorder } from './layers.js';
import { pushHistory, redo, undo } from './history.js';
import { panByScreen, zoomAt } from './viewport.js';
import type { SceneAction, SceneState } from './state.js';
import { beginGesture, continueGesture, deleteElements, endGesture } from './gestures/index.js';
import { initialSceneState } from './state.js';

// The scene's state machine. Pointer gestures live in ./gestures — one module per drag
// kind — so this file holds the state shape's non-pointer actions and the reconcile
// boundary, and stays readable as the list of things a canvas can do.

export type {
  CanvasTool,
  Drag,
  SceneAction,
  SceneState,
} from './state.js';
export {
  HIT_TOLERANCE_PX,
  editingElement,
  hitToleranceAt,
  initialSceneState,
  sceneOf,
  selectedElements,
  visibleElements,
} from './state.js';
export { deleteElements } from './gestures/index.js';

// Derived relationships are reconciled after every action rather than at each site that
// could disturb them (drag, resize, rotate, undo, redo, silent reflow...). One pass at
// the boundary means no code path can leave an arrow attached to a stale position or an
// element in a frame it no longer sits in.
export function sceneReducer(state: SceneState, action: SceneAction): SceneState {
  const next = baseReducer(state, action);
  if (next === state) return state;
  const bound = resolveArrowBindings(pruneBindings(next.elements));
  // Arrow bindings resolve continuously — an attached arrow has to follow its shape as the
  // shape is dragged. Frame membership deliberately does not: it settles when the gesture
  // ends.
  //
  // Reconciling mid-drag means a frame dragged across the canvas captures whatever it
  // passes over, one POINTER_MOVE at a time. Those elements are not in the drag's `origin`
  // (that set is fixed when the gesture starts), so they don't travel with the frame — they
  // just become its children and get clipped to it, so the parts sticking out of the moving
  // frame disappear. Deferring to the end makes membership settle where you actually drop
  // things, which is also what the frame tests describe.
  const elements = next.drag ? bound : reconcileFrames(bound);
  return elements === next.elements ? next : { ...next, elements };
}

function baseReducer(state: SceneState, action: SceneAction): SceneState {
  switch (action.type) {
    case 'LOAD':
      return { ...initialSceneState(action.scene), tool: state.tool, style: state.style };

    case 'SET_TOOL':
      // Abandons any in-flight draft rather than committing it — switching tools mid-drag
      // is a cancel, not a finish.
      return { ...state, tool: action.tool, draft: null, drag: null, bindingHint: null };

    // Defaults for the next element only — restyling a selection goes through
    // UPDATE_ELEMENTS instead. The two are separate because a text element's font size or
    // alignment can't be changed without re-measuring and re-wrapping it, and measurement
    // is platform-specific: this reducer has no way to do it. The platform builds the
    // finished per-element patches and dispatches both, so one control change stays one
    // undo step.
    case 'SET_STYLE':
      return { ...state, style: { ...state.style, ...action.patch } };

    case 'ADD_ELEMENT':
      return {
        ...state,
        elements: [...state.elements, action.element],
        selectedIds: [action.element.id],
        tool: 'select',
        history: pushHistory(state.history, state.elements),
      };

    case 'UPDATE_ELEMENTS': {
      if (Object.keys(action.patches).length === 0) return state;
      const history = pushHistory(state.history, state.elements);
      const stamp = Date.now();
      const elements = state.elements.map((el) => {
        const patch = action.patches[el.id];
        return patch ? ({ ...el, ...patch, updatedAt: stamp } as CanvasElement) : el;
      });
      return { ...state, elements, history };
    }

    case 'UPDATE_ELEMENTS_SILENT': {
      if (Object.keys(action.patches).length === 0) return state;
      let changed = false;
      const elements = state.elements.map((el) => {
        const patch = action.patches[el.id];
        if (!patch) return el;
        // Identity check so a redundant dispatch can't drive a re-render loop: these fire
        // from effects that read the very state they write.
        if (Object.entries(patch).every(([k, v]) => (el as Record<string, unknown>)[k] === v)) {
          return el;
        }
        changed = true;
        return { ...el, ...patch } as CanvasElement;
      });
      return changed ? { ...state, elements } : state;
    }

    case 'POINTER_DOWN':
      return beginGesture(state, action);

    case 'POINTER_MOVE':
      return state.drag ? continueGesture(state, state.drag, action) : state;

    case 'POINTER_UP':
      return state.drag ? endGesture(state, state.drag) : state;

    case 'PAN_BY_SCREEN':
      return { ...state, viewport: panByScreen(state.viewport, action.dx, action.dy) };

    case 'ZOOM_AT':
      return { ...state, viewport: zoomAt(state.viewport, action.screen, action.factor) };

    case 'SET_VIEWPORT':
      return { ...state, viewport: action.viewport };

    case 'SELECT':
      return { ...state, selectedIds: withoutMissing(action.ids, state.elements) };

    case 'DELETE_SELECTED':
      if (state.selectedIds.length === 0) return state;
      return {
        ...state,
        elements: deleteElements(state.elements, state.selectedIds),
        selectedIds: [],
        history: pushHistory(state.history, state.elements),
      };

    case 'REORDER': {
      if (state.selectedIds.length === 0) return state;
      const elements = reorder(state.elements, state.selectedIds, action.mode);
      // Already at the requested end — don't burn an undo step on a no-op.
      if (elements.every((el, i) => el === state.elements[i])) return state;
      return { ...state, elements, history: pushHistory(state.history, state.elements) };
    }

    case 'RENAME_FRAME': {
      const target = state.elements.find((el) => el.id === action.id);
      if (!target || !isFrame(target) || target.name === action.name) return state;
      return {
        ...state,
        elements: state.elements.map((el) =>
          el.id === action.id ? { ...el, name: action.name } : el,
        ),
        history: pushHistory(state.history, state.elements),
      };
    }

    case 'BEGIN_CONTAINER_TEXT': {
      const container = state.elements.find((el) => el.id === action.containerId);
      if (!container || !isContainer(container)) return state;

      const existing = boundTextOf(state.elements, container.id);
      if (existing) {
        return {
          ...state,
          selectedIds: [container.id],
          textEdit: { id: existing.id, before: state.elements, isNew: false },
        };
      }

      const text = createBoundText(state.style, container.id, innerBoxOf(container));
      // Inserted directly after its container so the label draws on top of the shape.
      // layers.ts keeps the pair adjacent through every reorder.
      const index = state.elements.findIndex((el) => el.id === container.id);
      const elements = [...state.elements];
      elements.splice(index + 1, 0, text);
      elements[index] = { ...container, boundTextId: text.id };

      return {
        ...state,
        elements,
        selectedIds: [container.id],
        textEdit: { id: text.id, before: state.elements, isNew: true },
        draft: null,
        drag: null,
      };
    }

    case 'BEGIN_TEXT_EDIT': {
      const target = state.elements.find((el) => el.id === action.id);
      if (!target || target.kind !== 'text') return state;
      return {
        ...state,
        selectedIds: [target.id],
        textEdit: { id: target.id, before: state.elements, isNew: false },
      };
    }

    case 'COMMIT_TEXT': {
      const edit = state.textEdit;
      if (!edit) return state;

      // An empty commit deletes the element and rewinds to `before` — for a brand-new box
      // that means it never existed, and for an existing one it's a real delete.
      if (action.text.trim() === '') {
        const rewound = edit.before
          .filter((el) => el.id !== edit.id)
          // Emptying an existing label unbinds it from its shape; without this the
          // container keeps pointing at an element that no longer exists.
          .map((el) =>
            isContainer(el) && el.boundTextId === edit.id ? { ...el, boundTextId: null } : el,
          );
        return {
          ...state,
          elements: rewound,
          selectedIds: [],
          textEdit: null,
          tool: 'select',
          history: edit.isNew ? state.history : pushHistory(state.history, edit.before),
        };
      }

      const stamp = Date.now();
      const elements = state.elements.map((el) => {
        if (el.id === edit.id && el.kind === 'text') {
          return {
            ...el,
            text: action.text,
            lines: action.lines,
            w: action.w,
            h: action.h,
            // Bound text is repositioned by its vertical alignment; free text stays put.
            x: action.x ?? el.x,
            y: action.y ?? el.y,
            updatedAt: stamp,
          };
        }
        // The container grows to hold overflow, in the same commit as the text itself.
        if (action.container && el.id === action.container.id) {
          return { ...el, h: action.container.h, updatedAt: stamp };
        }
        return el;
      });
      return {
        ...state,
        elements,
        textEdit: null,
        // Back to select, same as after drawing a shape — otherwise the click that ends
        // one text box immediately opens the next.
        tool: 'select',
        history: pushHistory(state.history, edit.before),
      };
    }

    case 'CANCEL_TEXT': {
      const edit = state.textEdit;
      if (!edit) return state;
      return { ...state, elements: edit.before, selectedIds: [], textEdit: null, tool: 'select' };
    }

    case 'UNDO':
    case 'REDO': {
      const result =
        action.type === 'UNDO'
          ? undo(state.history, state.elements)
          : redo(state.history, state.elements);
      if (!result) return state;
      return {
        ...state,
        elements: result.elements,
        history: result.history,
        selectedIds: withoutMissing(state.selectedIds, result.elements),
        draft: null,
        drag: null,
        textEdit: null,
      };
    }

    default:
      return state;
  }
}

function withoutMissing(ids: string[], elements: CanvasElement[]): string[] {
  return ids.filter((id) => elements.some((el) => el.id === id));
}
